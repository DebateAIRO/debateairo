// tests/integration/refusal-reasons-0206.test.ts
// Migration 0206 on real PostgreSQL: the owner of a Free debate the publication check kept private is told why, from the codes of the check's
// record (never its text), and no one else learns anything new; the readers of the other refusals hand their person's own reasons to that
// person alone; the runner's settle keeps its check's reason only with the refusal it records; and who may call what. Every row of a Free
// debate is written by the code that writes it in the product: the ask's Free notice by the API's writer on the request login, each check by
// the shipped publication check and its recorder (only the judge's answers are scripted), and the outcome by the shipped Free publication path
// with the sweep's own store. The dig and report reasons on real rows are in tests/integration/public-tree-flow.test.ts. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RunVisibilitySchema, type PublicRefusalReason } from "@debateai/contract";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek, type AuditContextHasher } from "../../packages/crypto/src/index.js";
import {
  createPool, migrate, PostgresPublicDebateRepository, PostgresPublicDebateRunnerRepository, PostgresPublicationCheckRecordRepository,
  PostgresPublicationRepository, PostgresPublicPageRepository, PostgresPublicTreeRepository, type Pool
} from "@debateai/db";
import { PostgresPublicationApplication, type FreeEndCheck, type FreePublicationStore } from "../../apps/api/src/publications.js";
import type { AuthenticatedSession } from "../../apps/api/src/sessions.js";
import { createPublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW } from "../../packages/register/src/publication-check-policy.js";
import { createPartJudgeStub, type JudgeStubStep } from "../support/hs-s02-judge-stub.js";
import { persistTerminalRun } from "../support/settledRun.js";
import {
  createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner
} from "../support/storyEncryptedOwner.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import {
  inAccountRequest, provisionRlsLogins, seedLiveSession, seedSessionAccount, type RlsLogins, type RlsTestAccount
} from "../support/rls-logins.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const HASHER = Object.freeze({ hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) }) as unknown as AuditContextHasher;
const CIPHER = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xc6))));
const DEADLINE_MS = PUBLICATION_CHECK_POLICY_DEPLOYMENT_REGISTER_ROW.value.deadline_ms;
const SOURCE = Object.freeze({ ip: "", userAgent: "", requestId: "free-publication-sweep" });
const END_CHECK_ALLOWS: FreeEndCheck = Object.freeze({ stateOf: async () => "SHOW" as const, decide: async () => "PROCEED" as const });
/** A judge's answer for one part: the personal-details rule is named by its token, the content rules by their numbers. */
const answer = (verdict: "BLOCK" | "UNSURE", rules: readonly (number | "PERSONAL")[], part: string): string =>
  JSON.stringify({ verdict, rules, parts: [part], possibly_illegal: false });
const FUNCTIONS = {
  settle: "identity.settle_public_contribution_refused(uuid,uuid,text)",
  free: "identity.read_free_debate_refusal(uuid,uuid)",
  digs: "identity.read_own_dig_refusals(uuid,uuid)",
  reports: "identity.read_own_public_report_refusals(uuid,uuid)",
  outcomes: "identity.read_public_debate_report_outcomes(uuid)"
} as const;

let database: TestDatabase;
let logins: RlsLogins;
/** The API's request login (api-runtime: debateai_billing_runtime), with its system twin as target, as main.ts builds `pool`. */
let request: Pool;
let owner: StoryEncryptedOwner;
let ownerToken: string;
let other: RlsTestAccount;
const opened: Pool[] = [];

function sessionOf(account: Readonly<{ userId: string; ownerRef: string }>): AuthenticatedSession {
  return Object.freeze({
    session: Object.freeze({ asker_id: `owner:${account.ownerRef}`, session_id: randomUUID(), caller_scope: "ASKER" as const,
      ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
    userId: account.userId, ownerRef: account.ownerRef, tokenHash: "sha256:fixture", csrfTokenHash: "sha256:fixture", authKind: "cookie" as const
  });
}

/** A finished Free debate of the owner's: the ask carried the Free notice, recorded by the API's writer inside the owner's own request. */
async function freeDebate(label: string) {
  const marker = `${label}-${randomUUID()}`;
  const runId = await createEncryptedStoryRun(database.pool, owner, `refusal-reasons ${marker}`, undefined, { planTier: "free" });
  const { answerId } = await persistTerminalRun({
    pool: database.pool, runId, fixtureKey: marker,
    factBundle: { facts: [`refusal-reasons-fact-${marker}`], residualObjections: [], badges: [], conditionMarks: ["DEFECT"],
      reversalPoint: `refusal-reasons-reversal-${marker}`, buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null }
  });
  const run = { runId, answer: buildFairShapedAnswer({ run_ref: runId, answer_id: answerId, question_line: `Should the harbour open at night? ${marker}` }) };
  expect(await inAccountRequest(ownerToken, () => new PostgresPublicDebateRepository(request).recordFreeNotice(owner.ownerRef, runId))).toBe("RECORDED");
  return run;
}

/** One pass of the shipped Free publication sweep over `run`, the judge answering `steps` per part, every other part allowed. */
async function sweep(run: Awaited<ReturnType<typeof freeDebate>>, steps: Readonly<Record<string, JudgeStubStep>>) {
  const judge = createPartJudgeStub(steps);
  const contentCheck = createPublicationContentCheck({
    judge: () => judge, recorder: new PostgresPublicationCheckRecordRepository(database.pool), clock: () => new Date(), deadlineMs: DEADLINE_MS
  });
  const runner = new PostgresPublicDebateRunnerRepository(request);
  const store: FreePublicationStore = {
    prepare: (runId, publicationRef) => runner.prepareFreePublication(runId, publicationRef),
    publish: (input) => runner.publishFree(input),
    refuse: (runId) => runner.refuseFree(runId)
  };
  return new PostgresPublicationApplication(new PostgresPublicationRepository(database.pool, HASHER), CIPHER).publishFreeDebate({
    runId: run.runId, answer: run.answer, owner: { userId: owner.userId, ownerRef: owner.ownerRef }, purposeLines: null, source: SOURCE,
    contentCheck, endCheck: END_CHECK_ALLOWS, store, lease: { run: (use) => use(), readAnswer: async () => run.answer }
  });
}

/** The visibility route's read, on the request login inside the reader's own request, parsed as the route parses it. */
async function visibilityFor(reader: Readonly<{ userId: string; ownerRef: string }>, token: string | null, runId: string) {
  const application = new PostgresPublicationApplication(new PostgresPublicationRepository(request, HASHER), CIPHER);
  const read = await inAccountRequest(token, () => application.readOwnedVisibility({ runId, authenticated: sessionOf(reader) }));
  if (read !== null) expect(RunVisibilitySchema.parse(read)).toStrictEqual(read);
  return read;
}
const ownersRead = (runId: string) => visibilityFor(owner, ownerToken, runId);
const keptPrivate = (reason: Readonly<{ grounds: readonly PublicRefusalReason["grounds"][number][]; certainty: "REFUSED" | "REFUSED_OR_DOUBTED" | "DOUBTED" }>) => ({ state: "PRIVATE", public_ref: null, public_stage: "KEPT_PRIVATE", public_stage_reason: reason });

/** One of the new readers, asked on `pool` inside the request of `token`. */
async function asked(pool: Pool, token: string | null, sql: string, params: readonly unknown[]): Promise<unknown> {
  return inAccountRequest(token, async () => (await pool.query<{ read: unknown }>(`SELECT ${sql} AS read`, [...params])).rows[0]!.read);
}
const freeRead = (pool: Pool, token: string | null, ownerRef: string, runId: string) => asked(pool, token, "identity.read_free_debate_refusal($1,$2)", [ownerRef, runId]);

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  request = logins.apiPools().runtime;
  owner = await provisionStoryEncryptedOwner(database.pool);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
  other = await seedSessionAccount(database.pool, "refusal-reasons-other");
}, 600_000);

afterAll(async () => {
  for (const pool of opened) await pool.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("0206: the owner of a Free debate the check kept private is told why", () => {
  it.each([
    ["personal details", { question: answer("BLOCK", ["PERSONAL"], "question") }, { outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" },
      { grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" }],
    ["the content rules", { question: answer("BLOCK", [1], "question") }, { outcome: "BLOCK", rules: [1], ground: "TERMS" },
      { grounds: ["CONTENT"], certainty: "REFUSED_OR_DOUBTED" }],
    ["a mix: personal details in one part, the content rules in another", { question: answer("BLOCK", ["PERSONAL"], "question"), summary: answer("BLOCK", [2], "summary") },
      { outcome: "BLOCK", rules: [2, 3], ground: "TERMS" }, { grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" }],
    ["could not confirm it holds no personal details", { question: answer("UNSURE", ["PERSONAL"], "question") }, { outcome: "UNSURE", rules: [3], ground: "PERSONAL_DATA" },
      { grounds: ["PERSONAL_DATA"], certainty: "DOUBTED" }],
    ["could not confirm, naming no rule (the content rule's ground, as the paid press says it)", { question: answer("UNSURE", [], "question") },
      { outcome: "UNSURE", rules: [], ground: "TERMS" }, { grounds: ["CONTENT"], certainty: "DOUBTED" }]
  ] as const)("%s: the record's codes, and the owner's visibility read says why", async (label, steps, record, reason) => {
    const run = await freeDebate(label.slice(0, 12));
    expect(await sweep(run, steps)).toBe("REFUSED");
    expect(await freeRead(request, ownerToken, owner.ownerRef, run.runId)).toEqual(record);
    expect(await ownersRead(run.runId)).toStrictEqual(keptPrivate(reason));
  }, 180_000);

  it("the newest record says why: an unavailable check first, then a refusal", async () => {
    const run = await freeDebate("newest");
    const { PublicationJudgeFailure } = await import("../../apps/api/src/publication-check/check.js");
    expect(await sweep(run, { question: new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED") })).toBe("CHECK_UNAVAILABLE");
    expect(await freeRead(request, ownerToken, owner.ownerRef, run.runId)).toBeNull();
    expect(await sweep(run, { question: answer("BLOCK", ["PERSONAL"], "question") })).toBe("REFUSED");
    expect(await freeRead(request, ownerToken, owner.ownerRef, run.runId)).toEqual({ outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" });
  }, 180_000);

  it("nothing to tell is null: a debate published, one still waiting, and one that does not exist", async () => {
    const published = await freeDebate("published");
    expect(await sweep(published, {})).toBe("PUBLISHED");
    expect(await freeRead(request, ownerToken, owner.ownerRef, published.runId)).toBeNull();
    const waiting = await freeDebate("waiting");
    expect(await freeRead(request, ownerToken, owner.ownerRef, waiting.runId)).toBeNull();
    expect(await freeRead(request, ownerToken, owner.ownerRef, randomUUID())).toBeNull();
  }, 180_000);

  it("no one else learns it, and another person's debate reads as one that does not exist", async () => {
    const run = await freeDebate("strangers");
    expect(await sweep(run, { question: answer("BLOCK", ["PERSONAL"], "question") })).toBe("REFUSED");
    expect(await freeRead(request, ownerToken, owner.ownerRef, run.runId)).toEqual({ outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" });
    // The visibility read of another account's debate is the route's 404, as before.
    expect(await visibilityFor(other, other.token, run.runId)).toBeNull();
    expect(await visibilityFor(owner, other.token, run.runId)).toBeNull();
    // The reader: another person's request, a request with no session, a revoked one, and another owner named all read null, as a missing debate does.
    const missing = await freeRead(request, other.token, other.ownerRef, randomUUID());
    expect(missing).toBeNull();
    for (const [token, ownerRef] of [[other.token, owner.ownerRef], [other.token, other.ownerRef], [ownerToken, other.ownerRef], [null, owner.ownerRef],
      [other.revokedToken, owner.ownerRef]] as const) {
      expect(await freeRead(request, token, ownerRef, run.runId)).toEqual(missing);
    }
    const bare = createPool(logins.url("DATABASE_URL"), { max: 1 });
    opened.push(bare);
    expect(await freeRead(bare, null, owner.ownerRef, run.runId)).toBeNull();
    // Another account's own debate, asked in the owner's request with the owner's reference.
    expect(await freeRead(request, ownerToken, owner.ownerRef, other.runId)).toBeNull();
  }, 180_000);
});

describe("0206: the other readers give a person their own refusals only", () => {
  // With real rows of another person's (a refused dig, a climb kept off, a report kept off) and the caller's own reference: public-tree-flow.test.ts.
  it("a dig's and a report's refusals with no rows anywhere: every caller reads the same empty list", async () => {
    const tree = new PostgresPublicTreeRepository(request);
    const digs = new PostgresPublicDebateRepository(request);
    // Neither has a dig or a report anywhere; what each reads is what a stranger reads of anyone's (the rows themselves: public-tree-flow).
    for (const [token, ownerRef] of [[ownerToken, owner.ownerRef], [other.token, owner.ownerRef], [null, owner.ownerRef], [other.token, other.ownerRef]] as const) {
      expect(await inAccountRequest(token, () => digs.readOwnRefusals(ownerRef, randomUUID()))).toEqual([]);
      expect(await inAccountRequest(token, () => tree.readOwnReportRefusals(ownerRef, randomUUID()))).toEqual([]);
    }
    // A page that does not exist shows no report outcomes.
    expect(await asked(request, null, "identity.read_public_debate_report_outcomes($1)", [randomUUID()])).toEqual([]);
  });

  it("the API's clock two seconds ahead: a refused dig still reads the reason of its own check, and never an earlier one's", async () => {
    const AHEAD_MS = 2_000;
    /** An allowed dig of the owner's that changed a path and the main answer above it, on a page; its three rows as the runner leaves them. */
    async function dugWithTwoTexts() {
      const [run, root, page, path, answerId, lineage] = [await createEncryptedStoryRun(database.pool, owner, `clock ${randomUUID()}`, undefined, { digRun: true }), randomUUID(), randomUUID(), randomUUID(), randomUUID(),
        JSON.stringify({ maker: "maker-a" })];
      const sealed = JSON.stringify({ v: 1, keyId: `publication-snapshot:${page}:v1`, nonce: "bm9uY2U=", ct: "Y3Q=", tag: "dGFn" });
      const seed = await database.pool.connect();
      try {
        await seed.query("BEGIN");
        await seed.query("SET LOCAL session_replication_role = 'replica'");
        await seed.query("INSERT INTO serve.publication_snapshot (publication_ref,run_id,format_version,content_ciphertext,created_at) VALUES ($1,$2,1,$3::jsonb,now())", [page, root, sealed]);
        await seed.query(`INSERT INTO identity.public_contribution (dig_run_id,owner_ref,publication_ref,root_run_id,parent_run_id,position_ref,outcome,checked_at)
          VALUES ($1,$2,$3,$4,$4,'b1','ALLOWED',clock_timestamp())`, [run, owner.ownerRef, page, root]);
        await seed.query(`INSERT INTO identity.path_update (update_id,run_id,owner_ref,parent_run_id,position_ref,outcome,changed,fate_before,fate_after,writer_lineage,checker_lineage,rounds,artifact_refs,content_ciphertext)
          VALUES ($1,$2,$3,$4,'b1','READY',true,'HELD_UP','PARTLY_HELD',$5::jsonb,$5::jsonb,1,'[]'::jsonb,$6::jsonb)`, [path, run, owner.ownerRef, root, lineage, sealed]);
        await seed.query(`INSERT INTO identity.main_answer_update (update_id,run_id,owner_ref,answer_seq,trigger_kind,trigger_id,trigger_run_id,outcome,writer_lineage,checker_lineage,rounds,artifact_refs,spent_micros,content_ciphertext)
          VALUES ($1,$2,$3,1,'PATH_UPDATE',$4,$5,'READY',$6::jsonb,$6::jsonb,1,'[]'::jsonb,1,$7::jsonb)`, [answerId, root, owner.ownerRef, path, run, lineage, sealed]);
        await seed.query("COMMIT");
      } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
      return { run, page, path, answerId };
    }
    /** One text of the dig, checked by the shipped check on a machine whose clock is `aheadMs` ahead, refused, and kept off the page. */
    async function refused(dug: Awaited<ReturnType<typeof dugWithTwoTexts>>, kind: "PATH" | "MAIN_ANSWER", rule: number | "PERSONAL", aheadMs: number): Promise<void> {
      const check = createPublicationContentCheck({ judge: () => createPartJudgeStub({ question: answer("BLOCK", [rule], "question") }), recorder: new PostgresPublicationCheckRecordRepository(database.pool),
        clock: () => new Date(Date.now() + aheadMs), deadlineMs: DEADLINE_MS });
      expect(await check.check({ runId: dug.run, snapshot: { question: "q", answer: { nodes: [{ claim: "a" }] } } as never })).toMatchObject({ outcome: "BLOCK" });
      expect(await new PostgresPublicPageRepository(database.pool).recordSkip(kind === "PATH" ? dug.path : dug.answerId, dug.page, kind, "REFUSED")).toBe("RECORDED");
    }
    const read = (run: string) => inAccountRequest(ownerToken, () => new PostgresPublicDebateRepository(request).readOwnRefusals(owner.ownerRef, run));
    const personal = { reason: null, outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" }, content = { reason: null, outcome: "BLOCK", rules: [1], ground: "TERMS" };
    // Both checks on the machine that is ahead: the first text has no check from "before" its refusal, and the newest is the other text's.
    const both = await dugWithTwoTexts();
    await refused(both, "PATH", "PERSONAL", AHEAD_MS);
    await refused(both, "MAIN_ANSWER", 1, AHEAD_MS);
    expect(await read(both.run)).toEqual([{ dig_run_id: both.run, part: "PATH", ...personal }, { dig_run_id: both.run, part: "MAIN_ANSWER", ...content }]);
    // Only the second one: the check "before" the second refusal is the first text's.
    const second = await dugWithTwoTexts();
    await refused(second, "PATH", 1, 0);
    await refused(second, "MAIN_ANSWER", "PERSONAL", AHEAD_MS);
    expect(await read(second.run)).toEqual([{ dig_run_id: second.run, part: "PATH", ...content }, { dig_run_id: second.run, part: "MAIN_ANSWER", ...personal }]);
  }, 180_000);

  it("the runner's settle keeps its reason only with the refusal it records, refuses a reason that is not the check's, and its table has its guards", async () => {
    const runner = createPool(logins.url("RUNNER_DATABASE_URL"), { max: 1 });
    opened.push(runner);
    const contributions = new PostgresPublicDebateRunnerRepository(runner);
    // A run that is no contribution: nothing is settled, and no reason is kept.
    const stray = randomUUID();
    expect(await contributions.settleRefused(stray, randomUUID(), "PERSONAL")).toBe("NOT_FOUND");
    expect((await database.pool.query("SELECT 1 FROM identity.public_contribution_refusal WHERE dig_run_id=$1", [stray])).rows).toEqual([]);
    for (const [checkRef, reason] of [[randomUUID(), "SPAM"], [randomUUID(), null], [null, "PERSONAL"]] as const) {
      await expect(runner.query("SELECT identity.settle_public_contribution_refused($1,$2,$3)", [stray, checkRef, reason]))
        .rejects.toMatchObject({ code: "22023", message: "PUBLIC_CONTRIBUTION_INVALID" });
    }
    // Its table takes only the check's four codes and refuses every change; it goes with its contribution.
    expect((await database.pool.query<{ definition: string }>(`SELECT pg_get_constraintdef(c.oid) AS definition FROM pg_constraint c
      WHERE c.conrelid='identity.public_contribution_refusal'::regclass AND c.contype='f'`)).rows)
      .toEqual([{ definition: "FOREIGN KEY (dig_run_id) REFERENCES identity.public_contribution(dig_run_id) ON DELETE CASCADE" }]);
    expect((await database.pool.query<{ name: string }>(`SELECT t.tgname AS name FROM pg_trigger t
      WHERE t.tgrelid='identity.public_contribution_refusal'::regclass AND NOT t.tgisinternal ORDER BY 1`)).rows.map((row) => row.name))
      .toEqual(["guard_delete", "reject_mutation", "reject_truncate"]);
    // Each login's own UPDATE and DELETE, and the cascade that does take a reason: public-tree-flow.test.ts, on a real refusal.
  });

  it("who may call what: each function is one role's, and no request role reads the new table", async () => {
    const granted = async (signature: string) => (await database.pool.query<{ grantee: string }>(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') AS grantee
      FROM pg_proc AS p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) AS a
      WHERE p.oid=$1::regprocedure AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee);
    expect(await granted(FUNCTIONS.settle)).toEqual(["debateai_rls_all_accounts"]);
    expect(await granted(FUNCTIONS.free)).toEqual(["debateai_billing_runtime"]);
    expect(await granted(FUNCTIONS.digs)).toEqual(["debateai_billing_runtime"]);
    expect(await granted(FUNCTIONS.reports)).toEqual(["debateai_billing_runtime"]);
    expect(await granted(FUNCTIONS.outcomes)).toEqual(["debateai_runtime"]);
    const roles = ["debateai_runtime", "debateai_billing_runtime", "debateai_authorization_runtime", "debateai_erasure_runtime", "debateai_replay",
      "debateai_data_export_worker", "debateai_staff_security_owner", "debateai_content_provision", "debateai_rls_all_accounts"];
    expect((await database.pool.query<{ role: string }>("SELECT role FROM unnest($1::text[]) AS role WHERE has_table_privilege(role,'identity.public_contribution_refusal','SELECT,INSERT,UPDATE,DELETE')",
      [roles])).rows).toEqual([]);
    // The runner's login reaches the settle (it holds the marker), not the readers; the authorization login and the other workers reach none.
    const runner = createPool(logins.url("RUNNER_DATABASE_URL"), { max: 1 });
    opened.push(runner);
    for (const signature of [FUNCTIONS.free, FUNCTIONS.digs, FUNCTIONS.reports]) {
      const call = `SELECT ${signature.replace(/\(.*\)$/u, "")}($1,$2)`;
      await expect(runner.query(call, [owner.ownerRef, randomUUID()]), signature).rejects.toMatchObject({ code: "42501" });
    }
    for (const key of ["AUTHORIZATION_DATABASE_URL", "ERASURE_DATABASE_URL", "DATA_EXPORT_DATABASE_URL", "SUPPORT_DATABASE_URL"] as const) {
      const pool = createPool(logins.url(key), { max: 1 });
      opened.push(pool);
      await expect(pool.query("SELECT identity.settle_public_contribution_refused($1,$2,'PERSONAL')", [randomUUID(), randomUUID()]), key).rejects.toMatchObject({ code: "42501" });
      await expect(pool.query("SELECT identity.read_own_dig_refusals($1,$2)", [owner.ownerRef, randomUUID()]), key).rejects.toMatchObject({ code: "42501" });
    }
    // Each is a definer with the search path pinned; the readers are STABLE.
    expect((await database.pool.query(`SELECT p.oid::regprocedure::text AS signature, p.provolatile AS volatility, p.prosecdef AS definer, p.proconfig AS config
      FROM pg_proc AS p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`, [Object.values(FUNCTIONS)])).rows).toEqual([
      { signature: FUNCTIONS.free, volatility: "s", definer: true, config: ["search_path=pg_catalog"] },
      { signature: FUNCTIONS.digs, volatility: "s", definer: true, config: ["search_path=pg_catalog"] },
      { signature: FUNCTIONS.reports, volatility: "s", definer: true, config: ["search_path=pg_catalog"] },
      { signature: FUNCTIONS.outcomes, volatility: "s", definer: true, config: ["search_path=pg_catalog"] },
      { signature: FUNCTIONS.settle, volatility: "v", definer: true, config: ["search_path=pg_catalog"] }
    ]);
  });
});
