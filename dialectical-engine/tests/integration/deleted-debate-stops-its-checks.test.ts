import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool as PgPool } from "pg";
import { buildApi, type AskApplication } from "@debateai/api";
import type { Answer } from "@debateai/contract";
import {
  ContentCipher, FileRunContentKeyStore, FileUserDekStore, MemoryPublicationKeyStore, PublicationCipher, generateDek, hashToken, loadKek, type AuditContextHasher
} from "@debateai/crypto";
import {
  DebateDeletionCoordinator, PostgresAccountErasureRepository, PostgresDebateDeletionRepository, PostgresOwnDeletionsRepository, PostgresPrivateRunErasureRepository, PostgresPublicationCheckRecordRepository, PostgresPublicationRepository,
  PostgresPublishWaitRepository, PrivateRunErasureCoordinator, configureContentEncryption, contentCipherFor, migrate, privateContentStays, runIsLeaving, withRunContentLease
} from "@debateai/db";
import { PreviewGateUnsent, ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { PostgresAccountErasureApplication } from "../../apps/api/src/account-erasure.js";
import { PostgresDebateDeletionApplication } from "../../apps/api/src/debate-deletion.js";
import { createPublicationContentCheck, PublicationJudgeFailure, type PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { publishWaitsOf } from "../../apps/api/src/publish-wait.js";
import { runSynthesisCheck } from "../../apps/api/src/synthesis-check/check.js";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { mayStillBeAsked } from "../../apps/runner/src/leaving-stop.js";
import { withOneMoreTry } from "../../apps/runner/src/other-company-once-more.js";
import { PROBES_FROM_UPTIME_MS, composeReturningCompanies } from "../../apps/runner/src/returning-companies.js";
import { TEST_APP_ORIGIN, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";
import { otherCompanyCheckersOf } from "../support/other-company-gates.js";
import { DEEPSEEK, OWNER_CALL_CONCURRENCY, PREVIEW, TARGETS, previewDebateHarness } from "../support/preview-debate-harness.js";
import { apiTestPools, provisionRlsLogins, runnerTestPool, type ApiTestPools } from "../support/rls-logins.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, createLegacyStoryRun } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

/**
 * A person presses Make public and deletes the debate while its check still waits for its first answers: not one more call may leave with
 * its text. Over embedded Postgres and the whole migration chain, with the product's own logins, routes, checks and deletion; only the AIs
 * are stand-ins, which count what they are sent and never answer well, so that without the question every second send and backup would go.
 * The runner's two calls for a company that is away are here too: the second try of a check, and the look whether the company is back.
 */
const SOURCE_HASHER = { hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) } as unknown as AuditContextHasher;
const DEADLINE_MS = 60_000;

let database: TestDatabase;
let pools: ApiTestPools;
let erasurePool: PgPool;
let secretRoot: string;
let keys: FileRunContentKeyStore;
let identity: TestHttpIdentity;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  secretRoot = await mkdtemp(join(tmpdir(), "debateai-deleted-check-"));
  const users = new FileUserDekStore(secretRoot, loadKek(generateDek()));
  const userId = randomUUID(), ownerRef = randomUUID(), sessionId = randomUUID();
  const rawSessionToken = randomBytes(32).toString("base64url"), rawCsrfToken = randomBytes(32).toString("base64url");
  await database.pool.query(
    `INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,phone_ciphertext,password_hash,pseudonym,
       audit_token,owner_ref,state,adult_affirmed_at,created_at)
     VALUES ($1,$2,'{}'::jsonb,'{}'::jsonb,NULL,'test-password-hash',$3,$4,$5,'active',now(),now())`,
    [userId, randomBytes(32), `deleted-check-${randomUUID()}`, randomUUID(), ownerRef]);
  await database.pool.query(
    `INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
     VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
    [sessionId, userId, hashToken("session", rawSessionToken), hashToken("csrf", rawCsrfToken)]);
  await users.store(userId, generateDek());
  keys = new FileRunContentKeyStore(secretRoot, users, async (candidate) => {
    if (candidate !== ownerRef) throw new Error("OWNER_REF_UNRESOLVED");
    return userId;
  });
  identity = Object.freeze({ rawSessionToken, rawCsrfToken, authenticated: Object.freeze({
    session: Object.freeze({ asker_id: `owner:${ownerRef}`, session_id: sessionId, caller_scope: "ASKER" as const,
      ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
    userId, ownerRef, tokenHash: hashToken("session", rawSessionToken), csrfTokenHash: hashToken("csrf", rawCsrfToken), authKind: "cookie" as const
  }) });
  configureContentEncryption(database.pool, new ContentCipher(keys));
  pools = await apiTestPools(database, import.meta.url);
  if (contentCipherFor(pools.runtime) === undefined) configureContentEncryption(pools.runtime, new ContentCipher(keys));
  erasurePool = pools.erasure !== database.pool ? pools.erasure
    : new PgPool({ connectionString: database.connectionString, max: 2, options: "-c role=debateai_erasure_runtime" });
}, 600_000);

afterAll(async () => {
  if (erasurePool !== undefined && erasurePool !== pools?.erasure) await erasurePool.end();
  if (database !== undefined && pools !== undefined && pools.runtime !== database.pool) await (await provisionRlsLogins(database)).end();
  await database?.stop();
  if (secretRoot !== undefined) await rm(secretRoot, { recursive: true, force: true });
});

async function finishedDebate(question: string): Promise<{ runId: string; answer: Answer }> {
  const { userId, ownerRef, session } = identity.authenticated;
  const runId = await createEncryptedStoryRun(database.pool, { userId, ownerRef: ownerRef!, sessionId: session.session_id, secretRoot, runKeys: keys }, question);
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId, fixtureKey: randomUUID(), factBundle: {
    facts: ["a fact"], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: "none",
    buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } });
  return { runId, answer: buildFairShapedAnswer({ run_ref: runId, answer_id: answerId, question_line: question }) };
}

async function confirmation(action: "PUBLISH" | "DELETE_PRIVATE_DEBATE", runId: string): Promise<string> {
  const raw = randomBytes(32).toString("base64url");
  await database.pool.query(
    `INSERT INTO identity.step_up_grant(step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,target_account_id,issued_at,expires_at,consumed_at)
     VALUES ($1,$2,$3,$4,$5,$6,NULL,now()-interval '1 second',now()+interval '10 minutes',NULL)`,
    [randomUUID(), hashToken("step-up-grant", raw), identity.authenticated.session.session_id, identity.authenticated.userId, action, runId]);
  return raw;
}

/** The site's own question before every call (apps/api/src/main.ts). */
const mayBeSent = async (runId: string): Promise<boolean> => await privateContentStays(pools.runtime, runId) && !await runIsLeaving(pools.runtime, runId);

/**
 * The site for one debate: the real publish and delete routes, publication check, waits and deletion, on the request login. `keepsDeletes`: a
 * Delete is kept as a request, as the site does it; without it the debate is deleted in the press alone, as the release before does.
 */
function site(debate: { runId: string; answer: Answer }, judge: PublicationJudgePort, backups: readonly PublicationJudgePort[], lines: unknown[], usage: unknown[],
  keepsDeletes = false) {
  const runtime = pools.runtime;
  const erasing = new PrivateRunErasureCoordinator(new PostgresPrivateRunErasureRepository(erasurePool, SOURCE_HASHER), keys);
  const application = {
    withContentLease: (runId: string, use: () => Promise<unknown>) => withRunContentLease(runtime, [runId], use),
    resolveRunRef: async (runId: string) => runId,
    readRun: async (runId: string) => ({ run_ref: runId }),
    readRunAnswer: async () => debate.answer
  } as unknown as AskApplication;
  return buildApi({
    application, sessions: testSessionApplication([identity]), allowedOrigin: TEST_APP_ORIGIN,
    publications: new PostgresPublicationApplication(new PostgresPublicationRepository(runtime, SOURCE_HASHER),
      new PublicationCipher(new MemoryPublicationKeyStore(loadKek(generateDek())))),
    publishWaits: publishWaitsOf(new PostgresPublishWaitRepository(runtime), () => undefined),
    accountErasure: new PostgresAccountErasureApplication(new PostgresAccountErasureRepository(erasurePool, SOURCE_HASHER),
      erasing),
    ...(keepsDeletes ? { debateDeletion: new PostgresDebateDeletionApplication(
      new DebateDeletionCoordinator(new PostgresDebateDeletionRepository(erasurePool), erasing), new PostgresOwnDeletionsRepository(runtime), runtime) } : {}),
    synthesisPublishGate: { decide: async () => "PROCEED" as const },
    publicationContentCheck: createPublicationContentCheck({ judge: () => judge, backups, recorder: new PostgresPublicationCheckRecordRepository(runtime),
      recordUsage: async (row) => { usage.push(row); }, clock: () => new Date(), deadlineMs: DEADLINE_MS, report: (line) => { lines.push(line); },
      mayStillSend: mayBeSent })
  });
}

const deleteIt = async (api: ReturnType<typeof site>, runId: string) => api.inject({ method: "DELETE", url: `/v1/debates/${runId}`,
  headers: testSessionHeaders(identity, true), payload: { step_up_grant: await confirmation("DELETE_PRIVATE_DEBATE", runId) } });
const count = async (table: string, runId: string): Promise<number> =>
  (await database.pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE run_id = $1`, [runId])).rows[0]!.n;

/** AIs that hold their first answers until `land`, then fail every call in the way that a second send and a backup may cure. */
function standIns() {
  const sent: string[] = [];
  let reach!: () => void, land!: () => void;
  const reached = new Promise<void>((resolve) => { reach = resolve; }), landed = new Promise<void>((resolve) => { land = resolve; });
  const judge = (name: string): PublicationJudgePort => ({ providerRef: `test:${name}`, modelId: name, complete: async () => {
    sent.push(name);
    reach();
    await landed;
    throw new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED");
  } });
  return { sent, reached, land, first: judge("first"), backups: [judge("backup1"), judge("backup2")] };
}

describe("a deleted debate's text goes to no AI any more", () => {
  it("Make public waits in its check, the person deletes the debate: no further call, 404, no wait, no record, and the calls already sent stay counted", async () => {
    const debate = await finishedDebate("Should the pier be longer?");
    const ais = standIns(), lines: { event?: string }[] = [], usage: { judge_call_count?: number }[] = [];
    const api = site(debate, ais.first, ais.backups, lines, usage);
    try {
      const publishing = api.inject({ method: "POST", url: `/v1/runs/${debate.runId}/publish`, headers: testSessionHeaders(identity, true),
        payload: { step_up_grant: await confirmation("PUBLISH", debate.runId), warning_acknowledged: true } });
      await Promise.race([ais.reached, publishing.then((early) => { throw new Error(`published before its check: ${early.statusCode} ${early.body}`); })]);
      const deleted = await deleteIt(api, debate.runId);
      expect([200, 202], deleted.body).toContain(deleted.statusCode);
      const before = ais.sent.length;
      expect(before).toBeGreaterThan(0);
      ais.land();
      const published = await publishing;
      expect(ais.sent.slice(before)).toEqual([]);
      expect([published.statusCode, published.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
      for (const table of ["serve.publication_check_record", "serve.publication_snapshot", "serve.publication_key_provision_intent", "identity.publish_wait"]) {
        expect(await count(table, debate.runId), table).toBe(0);
      }
      expect(lines.map((line) => line.event)).toEqual(["api.publication_check.stopped"]);
      expect(usage).toMatchObject([{ judge_call_count: before }]);
    } finally { ais.land(); await api.close(); }
  }, 120_000);

  it("a Delete the site keeps while the check still reads the debate: the debate is whole, and no further call goes all the same; 409 says it was deleted", async () => {
    const debate = await finishedDebate("Should the quay be wider?");
    const ais = standIns(), lines: { event?: string }[] = [], usage: { judge_call_count?: number }[] = [];
    const api = site(debate, ais.first, ais.backups, lines, usage, true);
    // Somebody reads the debate's text for as long as the check runs, so the press cannot mark it yet.
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    let reading!: Promise<void>;
    await new Promise<void>((begun) => { reading = withRunContentLease(pools.runtime, [debate.runId], async () => { begun(); await held; }); });
    try {
      const publishing = api.inject({ method: "POST", url: `/v1/runs/${debate.runId}/publish`, headers: testSessionHeaders(identity, true),
        payload: { step_up_grant: await confirmation("PUBLISH", debate.runId), warning_acknowledged: true } });
      await Promise.race([ais.reached, publishing.then((early) => { throw new Error(`published before its check: ${early.statusCode} ${early.body}`); })]);
      const deleted = await deleteIt(api, debate.runId);
      expect([deleted.statusCode, deleted.json()]).toEqual([202, { status: "PENDING" }]);
      expect(await privateContentStays(pools.runtime, debate.runId)).toBe(true);
      const before = ais.sent.length;
      expect(before).toBeGreaterThan(0);
      ais.land();
      const published = await publishing;
      expect(ais.sent.slice(before)).toEqual([]);
      expect([published.statusCode, published.json<{ error: string }>().error]).toEqual([409, "DEBATE_DELETED"]);
      for (const table of ["serve.publication_check_record", "serve.publication_snapshot", "serve.publication_key_provision_intent", "identity.publish_wait"]) {
        expect(await count(table, debate.runId), table).toBe(0);
      }
      expect(lines.map((line) => line.event)).toEqual(["api.publication_check.stopped"]);
      expect(usage).toMatchObject([{ judge_call_count: before }]);
    } finally { ais.land(); release(); await reading; await api.close(); }
  }, 120_000);

  it("the same press with nothing deleted: every second send and backup goes, and the debate waits for its checks", async () => {
    const debate = await finishedDebate("Should the harbour be deeper?");
    const ais = standIns();
    ais.land();
    const api = site(debate, ais.first, ais.backups, [], []);
    try {
      const published = await api.inject({ method: "POST", url: `/v1/runs/${debate.runId}/publish`, headers: testSessionHeaders(identity, true),
        payload: { step_up_grant: await confirmation("PUBLISH", debate.runId), warning_acknowledged: true } });
      expect(published.statusCode, published.body).toBe(202);
      const parts = ais.sent.filter((name) => name === "backup2").length;
      expect(parts).toBeGreaterThan(0);
      expect(ais.sent).toHaveLength(4 * parts);
      expect(await count("identity.publish_wait", debate.runId)).toBe(1);
      expect(await count("serve.publication_check_record", debate.runId)).toBe(1);
    } finally { await api.close(); }
  }, 120_000);

  it("the end-of-debate check stops too, and the question answers yes for a debate that is there and for one from before encryption", async () => {
    const debate = await finishedDebate("Should the bridge be wider?");
    const api = site(debate, standIns().first, [], [], []);
    try {
      expect(await privateContentStays(pools.runtime, debate.runId)).toBe(true);
      const sent: string[] = [];
      const port = (name: string) => ({ providerRef: "anthropic", modelId: name, complete: async () => {
        sent.push(name);
        if (sent.length === 1) expect([200, 202]).toContain((await deleteIt(api, debate.runId)).statusCode);
        return { text: "not json" };
      } });
      const checked = await runSynthesisCheck({ port: () => port("first"), backups: [port("backup")], deadlineMs: DEADLINE_MS, recordSpend: async () => {},
        priceOf: () => ({ inputUsdPerM: "0.10", outputUsdPerM: "0.50" }), clock: () => new Date(), log: () => {},
        mayStillSend: mayBeSent
      }, { runId: debate.runId, answerId: debate.answer.answer_id, answerVersion: 1, synthesisText: "The debate's conclusion", deadlineAt: new Date(Date.now() + DEADLINE_MS) });
      expect(sent).toEqual(["first"]);
      expect(checked).toMatchObject({ debateGone: true, callCount: 1 });
      expect(await privateContentStays(pools.runtime, debate.runId)).toBe(false);
      const old = await createLegacyStoryRun(database.pool, "An old question?", "legacy:deleted-check");
      expect(await privateContentStays(database.pool, old)).toBe(true);
      expect(await privateContentStays(pools.runtime, randomUUID())).toBe(false);
    } finally { await api.close(); }
  }, 120_000);
});

/** A debate held open by a reader while its person presses Delete: the Delete is kept and the content is still whole. */
async function heldOpen(question: string) {
  const debate = await finishedDebate(question);
  const api = site(debate, standIns().first, [], [], [], true);
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  let reading!: Promise<void>;
  await new Promise<void>((begun) => { reading = withRunContentLease(pools.runtime, [debate.runId], async () => { begun(); await held; }); });
  return {
    runId: debate.runId,
    pressDelete: async (): Promise<void> => {
      const deleted = await deleteIt(api, debate.runId);
      expect([deleted.statusCode, deleted.json()]).toEqual([202, { status: "PENDING" }]);
      expect(await privateContentStays(pools.runtime, debate.runId)).toBe(true);
    },
    end: async (): Promise<void> => { release(); await reading; await api.close(); }
  };
}

describe("a company that is away is asked nothing more for a deleted debate", () => {
  it.each([[true, 1], [false, 2]] as const)("a check it missed waits for its second try; deleted meanwhile: %s, calls sent: %i", async (deleted, calls) => {
    const runnerPool = await runnerTestPool(database) ?? database.pool;
    const debate = await heldOpen("Should the ferry run at night?");
    try {
      const ai = { providerRef: "preview:claude-haiku-5-5", maker: "another company", model: "claude-haiku-5-5" };
      let sent = 0;
      const provider: ProviderGateway = { call: async () => {
        sent += 1;
        if (sent === 1) throw new ProviderCallFailedError(new PreviewGateUnsent(), 1, "FAILED", "row");
        return { content: "{}" } as unknown as ProviderCallResult;
      } };
      const checkers = withOneMoreTry(otherCompanyCheckersOf(() => [ai]), { back: { droppedOut: () => undefined },
        stays: (runId) => mayStillBeAsked(runnerPool, runId), pause: async () => { if (deleted) await debate.pressDelete(); } });
      const request = { runId: debate.runId, subjectItemId: "item", callSiteKey: "JUDGE:review:one" } as unknown as ProviderCallRequest;
      const asked = checkers.guarded(debate.runId, ai.providerRef, provider).call(request);
      if (deleted) await expect(asked).rejects.toBeInstanceOf(ProviderCallFailedError);
      else await asked;
      expect(sent).toBe(calls);
    } finally { await debate.end(); }
  }, 120_000);

  it("nobody looks whether it is back", async () => {
    const runnerPool = await runnerTestPool(database) ?? database.pool;
    const closers: (() => Promise<void>)[] = [];
    const debate = await heldOpen("Should the lighthouse stay lit?");
    try {
      const gates = await previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers: closers }).startGates({}, { unbilled: [] });
      let clock = Date.now();
      const companies = composeReturningCompanies({ pool: runnerPool, targets: TARGETS,
        previewGate: { ...PREVIEW, budget_socket: gates.sockets.deepinfra!, anthropic_budget_socket: gates.sockets.anthropic! },
        seatedModelsOf: () => PREVIEW.premium_model_ids, scheduler: createCallScheduler({ policy: OWNER_CALL_CONCURRENCY }), fetch: gates.guardedFetch,
        now: () => clock, uptimeMs: () => PROBES_FROM_UPTIME_MS });
      const envelopeBasis = computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
        maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1,
        synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: 1, depth: 1, oneCompany: true,
        shapeV2: { ...resolveDebateShapeV2(debateShapePolicyStartValues(), "plus", { depthMode: "adaptive", scrutiny: "standard",
          answerLength: "standard", paths: 3, pathsSource: "MENU" }, 2), graders: 0, closeCallExtraGraders: 0 } });
      const look = (): Promise<void> => companies.pickup({ runId: debate.runId, envelopeBasis,
        panel: [{ maker: TARGETS.find((target) => target.model === DEEPSEEK)!.maker }] }).firstLook;
      await look();
      const asked = gates.requests.length;
      expect(asked).toBeGreaterThan(0);
      // Late enough that what the first look wrote down is too old to be read instead.
      clock += 60 * 60_000;
      await debate.pressDelete();
      await look();
      expect(gates.requests).toHaveLength(asked);
    } finally { await debate.end(); await Promise.all(closers.map((close) => close())); }
  }, 120_000);
});
