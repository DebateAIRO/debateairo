// tests/integration/cleaned-version-publish.test.ts
// A cleaned version from the refusal to the public page, on real PostgreSQL: the owner's requests through the routes, the press, the tries, the
// preparing and the publish by the shipped code on the logins they run on. The AIs are stand-ins that read what they are sent: the check
// refuses every text with the made-up name in it, and the cleaner changes that name. The end-of-debate check's verdict is scripted.
import { randomBytes, randomUUID } from "node:crypto";
import { buildApi, CSRF_COOKIE_NAME, SESSION_COOKIE_NAME, type AskApplication } from "@debateai/api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CleanedVersionShownSchema, type Answer, type PublicDebate } from "@debateai/contract";
import { digCheckCallValue } from "@debateai/judgement";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { MemoryPublicationKeyStore, PublicationCipher, hashToken, loadKek, type AuditContextHasher, type CryptoEnvelope } from "../../packages/crypto/src/index.js";
import {
  configureContentEncryption, contentCipherFor, migrate, PostgresCleanedVersionRepository, PostgresDebateDeletionRepository, PostgresPathResultsRepository, PostgresPublicationCheckRecordRepository, PostgresPublicationRepository,
  PostgresPublicDebateRunnerRepository, PostgresPublicPageRepository, PostgresPublicTreeRepository, PostgresPublishRequestRepository, PostgresPublishWaitRepository, type Pool
} from "@debateai/db";
import { admitPublicDig } from "../../apps/api/src/public-tree.js";
import { cleanedVersionsOf } from "../../apps/api/src/cleaned-version/own.js";
import { cleanedVersionForPublish, cleanedVersionSweepOf } from "../../apps/api/src/cleaned-version/wiring.js";
import { PostgresPublicationApplication } from "../../apps/api/src/publications.js";
import { createPublicationContentCheck, type PublicationJudgePort } from "../../apps/api/src/publication-check/check.js";
import { PERSONAL_DETAILS_RULE_TOKEN } from "../../apps/api/src/publication-check/policy.js";
import { publishWaitsOf } from "../../apps/api/src/publish-wait.js";
import { createPublishRequestSweep, publishRequestsOf } from "../../apps/api/src/publish-request.js";
import { createPublishRequestTry, type PublishRequestTryDeps } from "../../apps/api/src/publish-request-try.js";
import type { AuthenticatedSession } from "../../apps/api/src/sessions.js";
import { standInReply } from "../../tools/clean-trial/stand-in.js";
import { bindJudgeAnswer, fieldsOf } from "../support/hs-s02-judge-stub.js";
import { inAccountRequest, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { endGameAnswer, publicEndGame } from "../support/public-end-game-fixture.js";
import { persistTerminalRun } from "../support/settledRun.js";
import { createEncryptedStoryRun, provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const HASHER = Object.freeze({ hashSourceIp: async () => "33".repeat(32), hashUserAgent: async () => "44".repeat(32) }) as unknown as AuditContextHasher;
const CIPHER = new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xb9))));
const NAME = "Ilinca Vrabiescu";
const LEAK = /Ilinca|Vrabiescu/iu;
const ANSWERS = { details: [{ reason: "PRIVATE_PERSON" as const, role: "TENANT" as const, forms: [NAME] }], edits: [{ words: NAME, role: "TENANT" as const, put: "the tenant" }] };
/** The name stands in the question, in the thing asked for, in a line of it and in a point. */
const GAME = publicEndGame({ harm: true, title: `A panettone for ${NAME}`, choices: [{ choice: "The longer rise", why: `It suits what ${NAME} asked for.` }] });

let database: TestDatabase;
let logins: RlsLogins;
/** The API's request login, with its system twin as target, as main.ts builds `pool`. */
let request: Pool;
let owner: StoryEncryptedOwner;
let ownerToken: string;
type Run = Readonly<{ runId: string; answer: Answer; sessionId: string }>;

function sessionOf(sessionId: string): AuthenticatedSession {
  return Object.freeze({
    session: Object.freeze({ asker_id: `owner:${owner.ownerRef}`, session_id: sessionId, caller_scope: "ASKER" as const,
      ownership_provenance: "server_session" as const, provisional_identity_model: false as const }),
    userId: owner.userId, ownerRef: owner.ownerRef, tokenHash: "sha256:fixture", csrfTokenHash: "sha256:fixture", authKind: "cookie" as const
  });
}

/** A live session of the owner's, as a sign-in makes one, for one press: its id. */
async function freshSession(): Promise<string> {
  const sessionId = randomUUID();
  await database.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,
      idle_expires_at,absolute_expires_at,last_mfa_at) VALUES ($1,$2,$3,$4,'{}'::jsonb,now(),now(),now()+interval '1 hour',now()+interval '2 hours',now())`,
  [sessionId, owner.userId, `sha256:${randomBytes(32).toString("hex")}`, `sha256:${randomBytes(32).toString("hex")}`]);
  return sessionId;
}

async function askedRun(label: string): Promise<Run> {
  const marker = `${label}-${randomUUID()}`;
  const runId = await createEncryptedStoryRun(database.pool, owner, `cleaned ${marker}`, { tag: "en", name: "English" }, { planTier: "premium" });
  const { answerId } = await persistTerminalRun({ pool: database.pool, runId, fixtureKey: marker,
    factBundle: { facts: [`fact-${marker}`], residualObjections: [], badges: [], conditionMarks: ["DEFECT"], reversalPoint: `reversal-${marker}`,
      buildsOnPrevious: { value: false, answerRef: null }, memoryDisclosure: null } });
  expect(await new PostgresPathResultsRepository(database.pool).recordEndGame({ runId, version: "first", endGame: GAME, notebook: { v: 1, entries: [], rests_on: [], written: null } })).toBe("RECORDED");
  const answer: Answer = { ...endGameAnswer({ runId, text: GAME }), answer_id: answerId, question_line: `How does ${NAME} bake a panettone at home?` };
  return { runId, answer, sessionId: await freshSession() };
}
/** A live PUBLISH step-up grant for `run` on its session, as the security check issues one; its raw token. */
async function grantFor(run: Run, action: "PUBLISH" | "DELETE_PRIVATE_DEBATE" = "PUBLISH"): Promise<string> {
  const grant = randomBytes(32).toString("base64url");
  await database.pool.query(`INSERT INTO identity.step_up_grant (step_up_grant_id,token_hash,session_id,user_id,action,target_run_id,issued_at,expires_at,consumed_at)
    VALUES ($1,$2,$3,$4,$8,$5,$6,$7,NULL)`,
  [randomUUID(), hashToken("step-up-grant", grant), run.sessionId, owner.userId, run.runId, new Date(Date.now() - 1_000), new Date(Date.now() + 120_000), action]);
  return grant;
}

const server = () => {
  const [updates, page] = [new PostgresPublicDebateRunnerRepository(request), new PostgresPublicPageRepository(request)];
  return new PostgresPublicationApplication(new PostgresPublicationRepository(request, HASHER), CIPHER, undefined, undefined, undefined, undefined, null, {
    readUpdates: (ref) => updates.readPageUpdates(ref), readReports: (ref) => page.readReports(ref), readReportOutcomes: (ref) => page.readReportOutcomes(ref),
    readResult: (ref) => page.readResult(ref), recordResult: (...given) => page.recordResult(...given), runHasEndGame: (runId) => page.runHasEndGame(runId)
  }, undefined, { readEndGame: (runId, version) => new PostgresPathResultsRepository(request).readEndGame(runId, version), runHasEndGame: (runId) => page.runHasEndGame(runId) });
};

const isCheck = (packet: PromptPacket): boolean => !readPromptFrame(packet).contractId.startsWith("publication.debate-clean");
/** One debate's site: its routes, its tries and the preparing, with everything any AI was sent. */
function site(run: Run, over: Readonly<{ allowsAll?: () => boolean; refuses?: (text: string) => boolean; /** Breaks a content rule, so it may be taken out whole. */ rude?: string; illegal?: () => boolean; whileAsked?: (check: boolean) => Promise<void> }> = {}) {
  const sent: Readonly<{ check: boolean; packet: PromptPacket }>[] = [];
  let answer = run.answer;
  const ai = (providerRef: string): PublicationJudgePort => ({ providerRef, modelId: `${providerRef}-model`, async complete({ packet }) {
    sent.push({ check: isCheck(packet), packet });
    await over.whileAsked?.(isCheck(packet));
    if (!isCheck(packet)) return { text: JSON.stringify({ call: digCheckCallValue(packet), ...standInReply(over.rude === undefined ? ANSWERS : { ...ANSWERS, take_out: [over.rude] }, packet, "en") }), usage: { input_tokens: 10, output_tokens: 5 } };
    const bad = over.allowsAll?.() === true ? [] : fieldsOf(packet).filter((field) => LEAK.test(field.content) || over.refuses?.(field.content) === true || (over.rude !== undefined && field.content.includes(over.rude))).map((field) => field.name);
    const rude = over.rude !== undefined && fieldsOf(packet).some((field) => field.content.includes(over.rude!));
    // Named for a content rule only when no name stands in it: the first refusal is for the name alone.
    const illegal = over.illegal?.() === true && !fieldsOf(packet).some((field) => LEAK.test(field.content));
    return { text: bindJudgeAnswer(JSON.stringify(bad.length === 0 ? { verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false }
      : { verdict: "BLOCK", rules: illegal || rude ? [1] : [PERSONAL_DETAILS_RULE_TOKEN], parts: [...new Set(bad)], possibly_illegal: illegal }), packet) };
  } });
  const judge = ai("one"), backups = [ai("two")];
  const requests = new PostgresPublishRequestRepository(request), publications = server();
  const contentCheck: PublishRequestTryDeps["contentCheck"] = (asked) => createPublicationContentCheck({ ...asked, recorder: new PostgresPublicationCheckRecordRepository(request), clock: () => new Date(), deadlineMs: 60_000 });
  const preparing = cleanedVersionSweepOf({ pool: request, publications, gates: null, judge: () => judge, backupJudges: backups, contentCheck, withContentLease: (_runId, use) => use(), readAnswer: async () => answer });
  const publishOne = createPublishRequestTry({
    publications, gates: null, judge: () => judge, backupJudges: backups, requests, contentCheck,
    cleanedVersion: cleanedVersionForPublish(request, () => undefined, () => undefined),
    endGate: { repository: { ownerRefOfRun: async () => owner.ownerRef, readInFlightAttempts: async () => [],
      readRecords: async () => [{ final: true, synthesisOriginVersion: 1, answerVersion: 1, checkedAt: new Date(), outcome: { verdict: "CLEAR", categories: [] } }],
      startPublishAttempt: async () => ({ attemptId: randomUUID() }), insertResult: async () => undefined } as unknown as PublishRequestTryDeps["endGate"]["repository"],
      readAnswerVersions: async () => new Map([[1, "The synthesis."]]), approvalCovers: async () => false,
      check: { port: () => null, deadlineMs: 60_000, recordSpend: async () => undefined, priceOf: () => null, clock: () => new Date(), log: () => undefined },
      deadlineMs: 60_000, inFlightWaitMs: 0, clock: () => new Date(), sleep: async () => undefined },
    stateOf: async () => "SHOW", withContentLease: (_runId, use) => use(), readAnswer: async () => answer
  });
  const pass = async (): Promise<readonly string[]> => {
    const outcomes: string[] = [];
    const sweep = createPublishRequestSweep({ tellTeam: () => undefined, requests: { settle: (limit) => requests.settle(limit), keepChecks: (...kept) => requests.keepChecks(...kept),
      holdTry: (...held) => requests.holdTry(...held), readDue: async (limit) => (await requests.readDue(limit)).filter((runId) => runId === run.runId), takeTry: (...taken) => requests.takeTry(...taken),
      record: (...recorded) => requests.record(...recorded) },
      publishOne: async (...asked) => { const outcome = await publishOne(...asked); outcomes.push(outcome.kind === "ENDED" ? `ENDED ${outcome.reason}` : outcome.kind); return outcome; } });
    sweep.wake();
    await sweep.idle();
    return outcomes;
  };
  const application = { withContentLease: async (_run: string, use: () => Promise<unknown>) => use(), readRunAnswer: async () => answer } as unknown as AskApplication;
  const ORIGIN = "https://app.debateai.test", CSRF = "c".repeat(43);
  const cleanedVersions = cleanedVersionsOf(request, new PostgresCleanedVersionRepository(request));
  const api = buildApi({ application, sessions: { authenticate: async () => sessionOf(run.sessionId), verifyCsrf: () => true } as never, publications,
    publishRequests: publishRequestsOf(requests, () => undefined), publishWaits: publishWaitsOf(new PostgresPublishWaitRepository(request), () => undefined), cleanedVersions, allowedOrigin: ORIGIN });
  const headers = { cookie: `${SESSION_COOKIE_NAME}=${ownerToken}; ${CSRF_COOKIE_NAME}=${CSRF}`, origin: ORIGIN, "x-csrf-token": CSRF };
  const call = (method: "GET" | "POST", what: string, payload?: Record<string, unknown>) => inAccountRequest(ownerToken, () => api.inject({ method, url: what, headers, ...(method === "POST" ? { payload: payload ?? {} } : {}) }));
  const read = async () => CleanedVersionShownSchema.parse((await call("GET", `/v1/runs/${run.runId}/cleaned-version`)).json());
  return {
    sent, cleanedVersions, pass, call, read,
    prepare: async () => { preparing.wake(); await preparing.idle(); },
    /** `version`: what the page says it presses for; "SHOWN": the version it shows; undefined: a page that knows of none. */
    press: async (version?: "SHOWN" | string | null) => {
      const shown = version === "SHOWN" ? await read() : null;
      const named = shown !== null && "proposal_id" in shown ? shown.proposal_id : version;
      return (await call("POST", `/v1/runs/${run.runId}/publish`, { step_up_grant: await grantFor(run), warning_acknowledged: true, ...(named === undefined ? {} : { cleaned_version: named }) })).statusCode;
    },
    say: async (said: "PUBLISH_THIS_VERSION" | "KEEP_IT_PRIVATE", proposalId?: string) => {
      const shown = await read();
      return (await call("POST", `/v1/runs/${run.runId}/cleaned-version/answer`, { proposal_id: proposalId ?? ("proposal_id" in shown ? shown.proposal_id : randomUUID()), answer: said })).json() as { state: string };
    },
    page: async (ref: string) => (await call("GET", `/v1/public/debates/${ref}`)).json() as PublicDebate,
    answers: (next: Answer) => { answer = next; }
  };
}
/** A change no code of the site makes, past the tables' own guards. */
async function forced(sql: string, values: readonly unknown[]): Promise<void> {
  const client = await database.pool.connect();
  try { await client.query("BEGIN"); await client.query("SET LOCAL session_replication_role = 'replica'"); await client.query(sql, [...values]); await client.query("COMMIT"); }
  catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
const refOf = async (runId: string): Promise<string | null> => (await database.pool.query<{ ref: string | null }>("SELECT core.current_publication_of_run($1) AS ref", [runId])).rows[0]!.ref;
/** Everything sealed under a page's key, opened: the copy, the result beside it, and the mark. */
async function sealedOf(runId: string, ref: string): Promise<readonly string[]> {
  const rows = (await database.pool.query<{ content: CryptoEnvelope }>(`SELECT content_ciphertext AS content FROM serve.publication_snapshot WHERE publication_ref=$1
    UNION ALL SELECT content_ciphertext FROM identity.public_debate_result WHERE publication_ref=$1 UNION ALL SELECT content_ciphertext FROM cleaned_version.public_mark WHERE publication_ref=$1`, [ref])).rows;
  const cipher = await CIPHER.open(ref, runId);
  try { return rows.map(({ content }) => JSON.stringify(cipher.decrypt(content))); } finally { cipher.close(); }
}
/** To where the version waits for its owner's answer. */
async function offered(label: string, over: Parameters<typeof site>[1] = {}, objections: readonly string[] = []) {
  const asked = await askedRun(label), run: Run = { ...asked, answer: { ...asked.answer, residual_objections: [...objections] } }, on = site(run, over);
  expect(await on.press()).toBe(202);
  expect(await on.pass()).toEqual(["ENDED REFUSED"]);
  await on.prepare();
  expect((await on.read()).state).toBe("OFFERED");
  return { run, on };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  logins = await provisionRlsLogins(database);
  request = logins.apiPools().runtime;
  owner = await provisionStoryEncryptedOwner(database.pool);
  configureContentEncryption(request, contentCipherFor(database.pool)!);
  ownerToken = await seedLiveSession(database.pool, owner.userId);
}, 600_000);
afterAll(async () => {
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

describe("a debate the check refused for a private person's name", () => {
  it("goes public as the version its owner said yes to: the name is in no packet of its last check, no sealed piece and no page, and the debate itself keeps it", async () => {
    const { run, on } = await offered("whole");
    const shown = await on.read();
    if (shown.state !== "OFFERED") throw new Error(shown.state);
    expect(shown.changes.length).toBeGreaterThan(2);
    expect(shown.changes.every(({ before, after }) => LEAK.test(before) && after !== null && !LEAK.test(after))).toBe(true);
    // A yes alone publishes nothing.
    expect(await on.say("PUBLISH_THIS_VERSION")).toEqual({ state: "SAID" });
    expect(await on.pass()).toEqual([]);
    expect(await refOf(run.runId)).toBeNull();
    const before = on.sent.length;
    expect(await on.press("SHOWN")).toBe(202);
    expect(await on.pass()).toEqual(["PUBLISHED"]);
    // Read whole again by the check of every public debate, and only the cleaned copy.
    const last = on.sent.slice(before);
    expect(last.length).toBeGreaterThan(0);
    expect(last.every(({ check, packet }) => check && !LEAK.test(JSON.stringify(packet)))).toBe(true);
    const ref = (await refOf(run.runId))!;
    const sealed = await sealedOf(run.runId, ref);
    expect(sealed).toHaveLength(4);
    for (const text of sealed) expect(text).not.toMatch(LEAK);
    expect(sealed.join()).toContain("the tenant");
    const page = await on.page(ref);
    expect(JSON.stringify(page)).not.toMatch(LEAK);
    expect(page.details_taken_out).toBe(true);
    expect(page.end_game).toBeDefined();
    expect(await on.read()).toEqual({ state: "NONE" });
    expect(JSON.stringify(run.answer)).toMatch(LEAK);
    // The person's quota pays for one proposing answer and one check of it; every other call of the preparing is written as the site's.
    const paid = async (source: string) => (await database.pool.query<{ n: number }>("SELECT count(*)::int AS n FROM ledger.model_spend WHERE run_id=$1 AND spend_source=$2", [run.runId, source])).rows[0]!.n;
    const cleaning = on.sent.filter(({ check }) => !check).length;
    expect(cleaning).toBeGreaterThan(2);
    expect([await paid("CONTRIBUTION_CHECK"), await paid("SYNTHESIS_CHECK")]).toEqual([2, cleaning - 2]);
  }, 300_000);

  it("an objection that breaks our content rules goes, and the others keep their numbers: a dig on the third is a dig on the third, and the last is still there", async () => {
    const rude = "The driver on line 4 should be thrown under his own bus.";
    const objections = ["Fares pay for repairs.", rude, "Buses fill up at rush hour.", "Night trains would help more."];
    const { run, on } = await offered("numbers", { rude }, objections);
    const shown = await on.read();
    expect(shown.state === "OFFERED" && shown.changes.filter(({ after }) => after === null).map(({ before }) => before)).toEqual([rude]);
    expect(await on.say("PUBLISH_THIS_VERSION")).toEqual({ state: "SAID" });
    expect(await on.press("SHOWN")).toBe(202);
    // The copy checked and published is the very one the yes was given to: a press is bound to its digest.
    expect(await on.pass()).toEqual(["PUBLISHED"]);
    const ref = (await refOf(run.runId))!, page = await on.page(ref);
    expect(page.answer.residual_objections).toEqual([objections[0], "", objections[2], objections[3]]);
    expect(page.details_taken_out).toBe(true);
    for (const text of await sealedOf(run.runId, ref)) expect(text).not.toContain(rude);
    const dig = (place: string) => inAccountRequest(ownerToken, () => admitPublicDig({ parent: { public_ref: ref, places: [place], mode: "quick" }, free: false },
      { readPublicDebate: async () => await on.page(ref), tree: new PostgresPublicTreeRepository(request) }));
    for (const at of [0, 2, 3]) expect(await dig(`o:${at}`)).toMatchObject({ kind: "ADMIT", positionRef: `added:o:${at}`, card: { place: `o:${at}`, text: run.answer.residual_objections[at] } });
    expect(await dig("o:1")).toEqual({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  }, 300_000);

  it("kept private: a press under way stops, nothing is public, and asked again the same version is offered with no new cleaning call", async () => {
    const { run, on } = await offered("private");
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    expect(await on.say("KEEP_IT_PRIVATE")).toEqual({ state: "SAID" });
    expect(await on.say("KEEP_IT_PRIVATE", (await new PostgresCleanedVersionRepository(request).readCurrent(run.runId))!.proposal_id)).toEqual({ state: "SAID" });
    expect(await on.pass()).toEqual([]);
    expect([await refOf(run.runId), await on.read()]).toEqual([null, { state: "NONE" }]);
    const cleaning = on.sent.filter(({ check }) => !check).length;
    expect(await on.press()).toBe(202);
    expect(await on.pass()).toEqual(["ENDED REFUSED"]);
    expect((await on.read()).state).toBe("OFFERED");
    expect(on.sent.filter(({ check }) => !check)).toHaveLength(cleaning);
  }, 300_000);
});

describe("the refused text pressed again", () => {
  it.each(["KEEP_IT_PRIVATE", "PUBLISH_THIS_VERSION"] as const)("after %s it is refused again with no AI asked, though the AIs would now allow it, and its version is offered again", async (said) => {
    let allowsAll = false;
    const { run, on } = await offered(`again-${said}`, { allowsAll: () => allowsAll });
    await on.say(said);
    allowsAll = true;
    const before = on.sent.length;
    await on.press(null);
    await on.pass();
    await on.prepare();
    expect([on.sent.length - before, await refOf(run.runId)]).toEqual([0, null]);
    // Both are shown with the button for it; a version kept private before is offered anew.
    expect((await on.read()).state).toBe(said === "KEEP_IT_PRIVATE" ? "OFFERED" : "ACCEPTED");
    // The version itself still goes public by a press for it.
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    expect(await on.pass()).toEqual(["PUBLISHED"]);
    expect(JSON.stringify(await on.page((await refOf(run.runId))!))).not.toMatch(LEAK);
  }, 300_000);
});

describe("no version could be made, and Make public is pressed again", () => {
  it("nobody is asked again, though the AIs would now allow the cleaned text they had refused as possibly illegal", async () => {
    let strict = true;
    const run = await askedRun("no-version"), on = site(run, { refuses: (text) => strict && text.includes("the tenant"), illegal: () => strict });
    await on.press(null);
    await on.pass();
    for (let round = 0; round < 3; round += 1) await on.prepare();
    expect((await on.read()).state).toBe("NOT_POSSIBLE");
    const rounds = (await database.pool.query("SELECT possibly_illegal, refused_digest IS NOT NULL AS refused FROM cleaned_version.proposal WHERE run_id=$1 ORDER BY round", [run.runId])).rows;
    // The first refusal was for the name alone; the cleaned texts were refused as possibly illegal.
    expect(rounds).toEqual([{ possibly_illegal: false, refused: true }, { possibly_illegal: true, refused: true }, { possibly_illegal: true, refused: false }]);
    strict = false;
    const before = on.sent.length;
    await on.press(null);
    expect(await on.pass()).toEqual(["ENDED REFUSED"]);
    for (let round = 0; round < 3; round += 1) await on.prepare();
    expect([on.sent.length - before, (await on.read()).state, await refOf(run.runId)]).toEqual([0, "NOT_POSSIBLE", null]);
  }, 300_000);
});

describe("nothing but what the person said yes to goes public", () => {
  it("a press for a version that no longer stands is not kept at all, and neither is one from a page that knows of no versions; one that names none is for the debate's own copy", async () => {
    const { run, on } = await offered("not-kept");
    await on.say("PUBLISH_THIS_VERSION");
    const { proposal_id: agreed, accepted_digest: digest, copy_digest: own } = (await new PostgresCleanedVersionRepository(request).readCurrent(run.runId))!;
    const bound = async () => (await database.pool.query<{ digest: string }>("SELECT public_copy_digest AS digest FROM identity.publish_request WHERE run_id=$1 AND ended_at IS NULL", [run.runId])).rows[0]?.digest;
    const stop = async () => { expect((await on.call("POST", `/v1/runs/${run.runId}/publish-wait/cancel`)).json()).toEqual({ state: "CANCELLED" }); };
    expect([await on.press(randomUUID()), await bound()]).toEqual([409, undefined]);
    expect([await on.press(agreed), await bound()]).toEqual([202, digest]);
    await stop();
    expect([await on.press(), await bound()]).toEqual([202, digest]);
    await stop();
    expect([await on.press(null), await bound()]).toEqual([202, own]);
    await stop();
    // The debate moved: what they said yes to is gone.
    await forced("UPDATE cleaned_version.proposal SET debate_stand=$2 WHERE run_id=$1", [run.runId, "f".repeat(64)]);
    expect([await on.press(agreed), await on.press(), await bound()]).toEqual([409, 409, undefined]);
  }, 300_000);

  it("a press for the version takes the place of an open one for the debate's own copy, which then never goes public; an open one for the version stays", async () => {
    const { run, on } = await offered("replaces");
    const bound = async () => (await database.pool.query<{ digest: string; asked: Date }>("SELECT public_copy_digest AS digest, asked_at AS asked FROM identity.publish_request WHERE run_id=$1 AND ended_at IS NULL", [run.runId])).rows[0];
    expect(await on.press(null)).toBe(202);
    await on.say("PUBLISH_THIS_VERSION");
    const { accepted_digest: digest, copy_digest: own } = (await new PostgresCleanedVersionRepository(request).readCurrent(run.runId))!;
    expect((await bound())?.digest).toBe(own);
    expect(await on.press("SHOWN")).toBe(202);
    const taken = await bound();
    expect(taken?.digest).toBe(digest);
    expect([await on.press("SHOWN"), await bound()]).toEqual([202, taken]);
    // One for a version that is not there stops nothing.
    expect([await on.press(randomUUID()), await bound()]).toEqual([409, taken]);
    expect(await on.pass()).toEqual(["PUBLISHED"]);
    expect(JSON.stringify(await on.page((await refOf(run.runId))!))).not.toMatch(LEAK);
  }, 300_000);

  it("a yes that no longer stands while the press waits ends the press: the debate's own copy is not checked and not published, though the AIs would now allow it", async () => {
    let allowsAll = false;
    const { run, on } = await offered("yes-gone", { allowsAll: () => allowsAll });
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    await forced("UPDATE cleaned_version.proposal SET state='KEPT_PRIVATE', accepted_digest=NULL WHERE run_id=$1 AND state='ACCEPTED'", [run.runId]);
    allowsAll = true;
    const before = on.sent.length;
    expect(await on.pass()).toEqual(["ENDED ANSWER_CHANGED"]);
    expect([on.sent.length - before, await refOf(run.runId)]).toEqual([0, null]);
  }, 300_000);

  it("a yes taken back between the check and the publish: the publish is undone with it, and the next look ends the press", async () => {
    const { run, on } = await offered("yes-late");
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    const real = PostgresPublishRequestRepository.prototype.prepare;
    PostgresPublishRequestRepository.prototype.prepare = async function (...asked) {
      await forced("UPDATE cleaned_version.proposal SET state='KEPT_PRIVATE', accepted_digest=NULL WHERE run_id=$1 AND state='ACCEPTED'", [run.runId]);
      return real.apply(this, asked);
    };
    try { expect(await on.pass()).toEqual(["LATER"]); } finally { PostgresPublishRequestRepository.prototype.prepare = real; }
    expect(await refOf(run.runId)).toBeNull();
    expect((await database.pool.query("SELECT 1 FROM serve.publication_snapshot WHERE run_id=$1", [run.runId])).rowCount).toBe(0);
    await database.pool.query("UPDATE identity.publish_request SET next_try_at=clock_timestamp()-interval '1 second', claimed_until=CASE WHEN claim_id IS NULL THEN NULL ELSE clock_timestamp()-interval '1 second' END WHERE run_id=$1", [run.runId]);
    expect(await on.pass()).toEqual(["ENDED ANSWER_CHANGED"]);
    expect(await refOf(run.runId)).toBeNull();
  }, 300_000);

  it("the check of the cleaned copy is kept as the cleaned copy's own: what it allowed never stands for the debate's own copy", async () => {
    const { run, on } = await offered("passed-key");
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    const real = PostgresPublishRequestRepository.prototype.prepare;
    PostgresPublishRequestRepository.prototype.prepare = async () => { throw new Error("the server went down"); };
    try { await on.pass(); } finally { PostgresPublishRequestRepository.prototype.prepare = real; }
    const kept = (await database.pool.query<{ key: string; digest: string }>("SELECT passed_copy_digest AS key, public_copy_digest AS digest FROM identity.publish_request WHERE run_id=$1", [run.runId])).rows[0]!;
    const { passedCopyKeyOf } = await import("../../apps/api/src/publication-check/check.js");
    const proposal = (await new PostgresCleanedVersionRepository(request).readCurrent(run.runId))!;
    expect([kept.digest, kept.key]).toEqual([proposal.accepted_digest, passedCopyKeyOf(proposal.accepted_digest!)]);
    expect(kept.digest).not.toBe(proposal.copy_digest);
  }, 300_000);

  it("a cleaned copy the check now refuses is not published, and another version is prepared from both refusals", async () => {
    let strict = false;
    const { run, on } = await offered("refused-again", { refuses: (text) => strict && text.includes("the tenant") });
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    strict = true;
    expect(await on.pass()).toEqual(["ENDED REFUSED"]);
    expect([await refOf(run.runId), await on.read()]).toEqual([null, { state: "PREPARING" }]);
  }, 300_000);

  it("a version that cannot be asked for changes nothing of how a refusal ends", async () => {
    const run = await askedRun("hook-fails"), on = site(run);
    const real = PostgresCleanedVersionRepository.prototype.begin;
    PostgresCleanedVersionRepository.prototype.begin = async () => { throw new Error("the database went away"); };
    try {
      expect(await on.press()).toBe(202);
      expect(await on.pass()).toEqual(["ENDED REFUSED"]);
    } finally { PostgresCleanedVersionRepository.prototype.begin = real; }
    expect(await on.read()).toEqual({ state: "NONE" });
  }, 300_000);

  it("a private text its page never had is used there only when it says none of what was taken out", async () => {
    const { run, on } = await offered("left-out");
    await on.say("PUBLISH_THIS_VERSION");
    await on.press("SHOWN");
    expect(await on.pass()).toEqual(["PUBLISHED"]);
    const ref = (await refOf(run.runId))!, asker = { ownerRef: owner.ownerRef, runId: run.runId };
    const may = (text: string, page = ref) => inAccountRequest(ownerToken, () => on.cleanedVersions.mayGoOnPage(asker, page, text));
    expect(await inAccountRequest(ownerToken, () => on.cleanedVersions.tookDetailsOut(ref))).toBe(true);
    expect([await may("What would the neighbours say?"), await may(`What would ${NAME} say?`), await may("What would Vrabiescu say?"), await may("What would the neighbours say?", randomUUID())])
      .toEqual([true, false, false, false]);
  }, 300_000);
});

describe("the person's Delete, from the press on", () => {
  const pressDelete = async (run: Run): Promise<string> => {
    const grantTokenHash = hashToken("step-up-grant", await grantFor(run, "DELETE_PRIVATE_DEBATE"));
    return new PostgresDebateDeletionRepository(logins.apiPools().erasure).press({ runId: run.runId, userId: owner.userId, ownerRef: owner.ownerRef, sessionId: run.sessionId, grantTokenHash }, 10_000);
  };
  /** Somebody still works on the debate, so a Delete can be written down and nothing of the debate be marked or erased yet. */
  async function atWork<T>(run: Run, use: () => Promise<T>): Promise<T> {
    const holder = await database.pool.connect(), lease = `debateai:run-content-lease:v1:${run.runId}`;
    try {
      await holder.query("SELECT pg_advisory_lock_shared(hashtextextended($1, 0))", [lease]);
      return await use();
    } finally { await holder.query("SELECT pg_advisory_unlock_shared(hashtextextended($1, 0))", [lease]); holder.release(); }
  }
  const standOf = async (run: Run) => (await database.pool.query(`SELECT core.run_private_content_is_live($1) AS live, debate_deletion.is_leaving($1) AS leaving,
    (SELECT count(*)::int FROM serve.publication_snapshot WHERE run_id=$1) AS copies, core.current_publication_of_run($1) AS page`, [run.runId])).rows[0];
  const LEAVING = { live: true, leaving: true, copies: 0, page: null };
  const states = async (run: Run) => (await database.pool.query<{ state: string }>("SELECT state FROM cleaned_version.proposal WHERE run_id=$1 ORDER BY round", [run.runId])).rows.map(({ state }) => state);
  const site0301 = () => new PostgresCleanedVersionRepository(request);

  it("while a version is being prepared: the call that is out is the last, its answer is not kept, no version is offered, and no later look takes it up", async () => {
    const run = await askedRun("deleted-while-prepared");
    let deleting = false, pressed: string | undefined;
    const on = site(run, { whileAsked: async (check) => { if (deleting && !check) pressed ??= await pressDelete(run); } });
    expect(await on.press()).toBe(202);
    expect(await on.pass()).toEqual(["ENDED REFUSED"]);
    const before = on.sent.length;
    deleting = true;
    await atWork(run, async () => {
      await on.prepare();
      expect(pressed).toBe("KEPT");
      expect(await standOf(run)).toEqual(LEAVING);
      const asked = on.sent.length - before;
      // What left together with the first call left before the press.
      expect(asked).toBeGreaterThan(0);
      expect((await database.pool.query("SELECT 1 FROM cleaned_version.part_answer WHERE run_id=$1", [run.runId])).rowCount).toBe(0);
      await database.pool.query("UPDATE cleaned_version.proposal SET next_try_at=clock_timestamp()-interval '1 second', try_until=NULL, try_id=NULL WHERE run_id=$1", [run.runId]);
      await on.prepare();
      expect([on.sent.length - before, await states(run)]).toEqual([asked, ["PREPARING"]]);
      expect([await site0301().readDue(100), await site0301().takeTry(run.runId, 60), await site0301().readStand(run.runId), await site0301().readCurrent(run.runId)])
        .toEqual([expect.not.arrayContaining([run.runId]), null, null, null]);
      expect(await on.read()).toEqual({ state: "NONE" });
    });
  }, 300_000);

  it("while a version is offered: it is there for nobody, no answer to it counts, a press keeps nothing, and a refusal opens no new one", async () => {
    const { run, on } = await offered("deleted-while-offered");
    const shown = await on.read() as Readonly<{ proposal_id: string }>;
    const stand = (await site0301().readStand(run.runId))!;
    const kept = (await site0301().readCurrent(run.runId))!;
    await atWork(run, async () => {
      expect(await pressDelete(run)).toBe("KEPT");
      expect(await standOf(run)).toEqual(LEAVING);
      expect(await on.read()).toEqual({ state: "NONE" });
      expect(await inAccountRequest(ownerToken, () => site0301().readOwnList(owner.ownerRef, [run.runId]))).toEqual([]);
      for (const said of ["PUBLISH_THIS_VERSION", "KEEP_IT_PRIVATE"] as const) expect((await on.say(said, shown.proposal_id)).state).not.toBe("SAID");
      // The database says so by itself too, to an answer that passed the read just before the press.
      for (const answer of [{ kind: "TAKEN", cleanedDigest: "b".repeat(64) }, { kind: "KEPT_PRIVATE" }] as const) {
        expect(await inAccountRequest(ownerToken, () => site0301().answerOwn({ ownerRef: owner.ownerRef, runId: run.runId, proposalId: shown.proposal_id, answerId: randomUUID(),
          copyDigest: kept.copy_digest, answer }))).toBe("NOT_OPEN");
      }
      expect(await on.press(shown.proposal_id)).not.toBe(202);
      expect(await on.press(null)).not.toBe(202);
      expect(await on.pass()).toEqual([]);
      expect(await site0301().begin({ runId: run.runId, newProposalId: randomUUID(), answerId: run.answer.answer_id, answerVersion: 1, copyDigest: "a".repeat(64), debateStand: stand,
        refused: [{ kind: "QUESTION", refusedFor: ["PERSONAL"] }], possiblyIllegal: false, madeWith: kept.made_with }))
        .toEqual({ outcome: "NOT_ALLOWED" });
      expect([await states(run), await standOf(run)]).toEqual([["OFFERED"], LEAVING]);
    });
  }, 300_000);

  it("in the instant of the yes: whichever comes first, nothing of the debate is public and no press for it is kept", async () => {
    for (const first of ["yes", "delete"] as const) {
      const { run, on } = await offered(`deleted-at-the-yes-${first}`);
      const shown = await on.read() as Readonly<{ proposal_id: string }>;
      await atWork(run, async () => {
        const yes = () => on.say("PUBLISH_THIS_VERSION", shown.proposal_id), gone = () => pressDelete(run);
        const [, deleted] = first === "yes" ? await Promise.all([yes(), gone()]) : (await Promise.all([gone(), yes()])).reverse();
        expect(deleted).toBe("KEPT");
        expect(await on.press(shown.proposal_id)).not.toBe(202);
        expect(await on.pass()).toEqual([]);
        expect([await on.read(), await standOf(run)]).toEqual([{ state: "NONE" }, LEAVING]);
        const accepted = (await database.pool.query<{ copy: string; digest: string }>("SELECT copy_digest AS copy, accepted_digest AS digest FROM cleaned_version.proposal WHERE run_id=$1 AND state='ACCEPTED'", [run.runId])).rows[0];
        // A yes that came just before stands on a debate that leaves: it lets nothing go public.
        if (accepted !== undefined) expect(await site0301().mayPublish(shown.proposal_id, accepted.copy, accepted.digest)).toBe(false);
      });
    }
  }, 300_000);

  it("after the yes and its press, between the check and the publish: the publish is not taken; in the publish itself, the Delete waits and finds the debate public", async () => {
    const late = await offered("deleted-at-the-publish");
    await late.on.say("PUBLISH_THIS_VERSION");
    expect(await late.on.press("SHOWN")).toBe(202);
    const { prepare } = PostgresPublishRequestRepository.prototype;
    await atWork(late.run, async () => {
      PostgresPublishRequestRepository.prototype.prepare = async function (...asked) {
        expect(await pressDelete(late.run)).toBe("KEPT");
        return prepare.apply(this, asked);
      };
      try { expect(await late.on.pass()).not.toContain("PUBLISHED"); } finally { PostgresPublishRequestRepository.prototype.prepare = prepare; }
      expect(await standOf(late.run)).toEqual(LEAVING);
    });
    const { run, on } = await offered("deleted-in-the-publish");
    await on.say("PUBLISH_THIS_VERSION");
    expect(await on.press("SHOWN")).toBe(202);
    const { markPublished } = PostgresCleanedVersionRepository.prototype;
    let deleted: Promise<string> | undefined, answered = false;
    PostgresCleanedVersionRepository.prototype.markPublished = async function (...marked) {
      // The publish holds the debate now: the press waits for it.
      deleted = pressDelete(run).then((outcome) => { answered = true; return outcome; });
      await new Promise((resolve) => { setTimeout(resolve, 500); });
      expect(answered).toBe(false);
      return markPublished.apply(this, marked);
    };
    try { expect(await on.pass()).toEqual(["PUBLISHED"]); } finally { PostgresCleanedVersionRepository.prototype.markPublished = markPublished; }
    expect(await deleted).toBe("PUBLISHED");
    expect(await states(run)).toEqual(["PUBLISHED"]);
    expect(JSON.stringify(await on.page((await refOf(run.runId))!))).not.toMatch(LEAK);
  }, 300_000);
});
