// A debate admitted on the AIs of one company (its receipt's `one_company` member) cannot run on this release, so the claim sets it
// aside before any call, the way a debate graded the older way is set aside. On real PostgreSQL, with the REAL runner composed as
// main.ts composes it on the preview and scripted gates, for a path debate admitted for one encrypted owner:
//  1. the claim: FAILED RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED, the run's SETTINGS_VERSION_UNSUPPORTED waiver and its failure row
//     on one transaction; no gate is asked anything, not even a probe; the site reads it as SET_ASIDE's plain sentence;
//  2. the member is read from the raw receipt before its parse: a receipt with the member that this release would not parse is set
//     aside the same way; a receipt with no grader and no member is refused by the parse, never set aside;
//  3. Continue: as any set-aside, not offered on the same release, offered where Continue moves it to a release that is current.
// Nothing writes the member yet: each receipt is rewritten by hand. Integration suites are skipped by the CI gate: run this file by
// hand, alone. Every question is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis } from "@debateai/budget";
import type { PurposeLines } from "@debateai/contract";
import { DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION } from "@debateai/register";
import { PostgresDigModelRepository, createPool, migrate, type Pool } from "@debateai/db";
import { failedRunContinueStoreOf, readFailedRunMark, type FailedRunContinuePort } from "../../apps/api/src/run-continue.js";
import { runFailureKind } from "../../apps/ui/lib/v3/runFailure.js";
import { previewDebateHarness } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's login inside the person's own request, as main.ts's Continue store reads (the door's test builds it the same way). */
let personal: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
  logins = await provisionRlsLogins(database);
  const token = await seedLiveSession(database.pool, owner.userId);
  personal = asRequestOf(createPool(logins.url("DATABASE_URL"), { crossAccount: createPool(logins.url("DATABASE_URL")) }), token);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  await personal?.end().catch(() => undefined);
  await logins?.end();
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

/** Writes a run's receipt past core.run's insert-only rule, as the database's own fixtures write a row. */
async function rewriteReceipt(runId: string, sql: string): Promise<void> {
  const client = await database.pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL session_replication_role = 'replica'");
    await client.query(`UPDATE core.run SET envelope_basis = ${sql} WHERE run_id = $1`, [runId]);
    await client.query("COMMIT");
  } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
}
/** The receipt with no grader, no close-call extra and no panel leg: what admission would write for one company. */
const NO_GRADER = `jsonb_set(jsonb_set(jsonb_set(envelope_basis, '{shape,graders}', '0'), '{shape,close_call_extra_graders}', '0'),
  '{call_sites,panel}', '0')`;
const WITH_MEMBER = (base: string) => `(${base}) || '{"${ONE_COMPANY_RECEIPT_MEMBER}": true}'::jsonb`;
const receiptOf = async (runId: string): Promise<unknown> => (await database.pool.query<{ basis: unknown }>(
  "SELECT envelope_basis AS basis FROM core.run WHERE run_id=$1", [runId])).rows[0]!.basis;

/** Admits a path debate, rewrites its receipt, and has the runner claim it once: the code it ended with, its row and its calls. */
async function claimedOnce(label: string, receipt: string | null, more: Partial<PathsDebateOptions> = {}) {
  const options: PathsDebateOptions = { label, owner: owner!, ...more };
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  if (receipt !== null) await rewriteReceipt(debate.runId, receipt);
  const { gates, composed } = await composedPathsRunner(harness, debate, options);
  const code = await composed.runner.executeWorkItem(debate.workItemId)
    .then(() => null, (error: unknown) => String((error as { code?: unknown }).code));
  const item = (await database.pool.query<{ state: string; terminal_reason: string | null; claimed_by: string | null }>(
    "SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", [debate.workItemId])).rows[0]!;
  const waivers = (await database.pool.query<{ reason: string }>("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1",
    [debate.runId])).rows;
  const failures = (await database.pool.query<{ code: string; outcome: string }>(
    "SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", [debate.runId])).rows;
  return { debate, code, item, waivers, failures, requests: gates.requests.length, calls: (await harness.modelCalls(debate.runId)).length };
}

/*
 * Integration step 3 (the one-company work joined with intent first): a debate whose person asked for a thing (its receipt has the
 * result's formula and members, its purpose lines an answer with `result` and a brief) admitted on one company is set aside the same
 * way, before any call: no RESULT: call is made, no result row is written. Its receipt, as admission would write it for one company (no
 * grader and no tester: a result's testers are AIs of other companies), parses under both features' rules; one with a tester is refused
 * by the parse and still set aside, the member being read first.
 */
describe("a one-company debate that asked for a thing: set aside before any call, no result built", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
    result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
  const resultCalls = async (runId: string) => (await database.pool.query<{ call_site_key: string }>(
    "SELECT call_site_key FROM ledger.ledger_entry WHERE run_id=$1 AND call_site_key LIKE 'RESULT:%'", [runId])).rows;
  const resultRows = async (runId: string) => (await database.pool.query<{ run_id: string }>(
    "SELECT run_id FROM core.path_result WHERE run_id=$1", [runId])).rows;

  it("its receipt (no grader, no tester, the result's formula and members) parses; the run is set aside; nothing is built or bought", async () => {
    const claimed = await claimedOnce("one-company-result", WITH_MEMBER(NO_GRADER), { resultTesters: 0, purposeLines: RESULT_LINES });
    const stored = await receiptOf(claimed.debate.runId) as Readonly<Record<string, unknown>> & { shape: Record<string, unknown> };
    expect(stored.formula_version).toBe(DEBATE_SHAPE_V2_RESULT_FORMULA_VERSION);
    const parsed = parseCostEnvelopeBasis(stored);
    expect(parsed.wire[ONE_COMPANY_RECEIPT_MEMBER]).toBe(true);
    expect([parsed.shapeV2?.graders, parsed.shapeV2?.resultTesters, stored.shape.result_sites]).toEqual([0, 0, 2]);
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual({ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", claimed_by: null });
    expect(claimed.waivers).toEqual([{ reason: "SETTINGS_VERSION_UNSUPPORTED" }]);
    expect(claimed.failures).toEqual([{ code: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", outcome: "FAILED" }]);
    // No gate request (so no RESULT:BUILD, no tester), no model call, no RESULT: entry, no result row.
    expect([claimed.requests, claimed.calls]).toEqual([0, 0]);
    expect(await resultCalls(claimed.debate.runId)).toEqual([]);
    expect(await resultRows(claimed.debate.runId)).toEqual([]);
  }, 900_000);

  it("one company with a tester: refused by the parse (testers are AIs of other companies), still set aside before any call", async () => {
    const claimed = await claimedOnce("one-company-result-tester", WITH_MEMBER(NO_GRADER), { resultTesters: 2, purposeLines: RESULT_LINES });
    const stored = await receiptOf(claimed.debate.runId);
    expect(() => parseCostEnvelopeBasis(stored)).toThrow("a one-company debate's result has no tester");
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item.terminal_reason).toBe("RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED");
    expect([claimed.requests, claimed.calls]).toEqual([0, 0]);
    expect(await resultCalls(claimed.debate.runId)).toEqual([]);
    expect(await resultRows(claimed.debate.runId)).toEqual([]);
  }, 900_000);
});

describe("the claim: a receipt that says one company is set aside before any call", () => {
  it("FAILED RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED, the SETTINGS_VERSION_UNSUPPORTED waiver and its failure row; no AI is asked", async () => {
    const claimed = await claimedOnce("one-company-claim", WITH_MEMBER(NO_GRADER));
    // The rewritten receipt is one this release reads: a path debate with no grader, which says one company.
    const parsed = parseCostEnvelopeBasis(await receiptOf(claimed.debate.runId));
    expect(parsed.shapeV2?.graders).toBe(0);
    expect(parsed.wire[ONE_COMPANY_RECEIPT_MEMBER]).toBe(true);
    // The task ends as a version this release cannot run ends: nothing written over the set-aside.
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual({ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", claimed_by: null });
    expect(claimed.waivers).toEqual([{ reason: "SETTINGS_VERSION_UNSUPPORTED" }]);
    expect(claimed.failures).toEqual([{ code: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", outcome: "FAILED" }]);
    // No model call: the gates saw nothing (not even a probe) and the ledger holds no call.
    expect([claimed.requests, claimed.calls]).toEqual([0, 0]);
    // The page reads it as a set-aside: the existing plain sentence, none of the person's quota used.
    expect(runFailureKind(claimed.item.terminal_reason)).toBe("SET_ASIDE");
  }, 900_000);

  it("read before the parse: a receipt with the member this release would not parse is set aside the same way", async () => {
    // The member beside the graders as minted: a receipt of several companies cannot also say one company, so the parse refuses it.
    const claimed = await claimedOnce("one-company-unparsed", WITH_MEMBER("envelope_basis"));
    const stored = await receiptOf(claimed.debate.runId);
    expect(() => parseCostEnvelopeBasis(stored)).toThrow("a one-company debate has no grader");
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item.terminal_reason).toBe("RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED");
    expect(claimed.waivers).toEqual([{ reason: "SETTINGS_VERSION_UNSUPPORTED" }]);
    expect([claimed.requests, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("control: no grader without the member is refused by the receipt's parse, never set aside, before any call", async () => {
    const claimed = await claimedOnce("one-company-no-member", NO_GRADER);
    const stored = await receiptOf(claimed.debate.runId);
    expect(() => parseCostEnvelopeBasis(stored)).toThrow("a debate of several companies has one grader at least");
    expect(claimed.code).toBe("RUN_ENVELOPE_BASIS_INVALID");
    expect(claimed.item.terminal_reason ?? "").not.toContain("RUN_SET_ASIDE");
    expect(claimed.waivers).toEqual([]);
    expect([claimed.requests, claimed.calls]).toEqual([0, 0]);
  }, 900_000);
});

describe("Continue: a debate set aside for one company is any set-aside", () => {
  /** The API's port exactly as main.ts builds it, on the person's own request. */
  const store = (): FailedRunContinuePort => failedRunContinueStoreOf(new PostgresDigModelRepository(personal));
  const destination = Object.freeze({ releaseKey: "r23-aaaaaaaaaaaa", registerVersion: 7 });

  it("not offered where Continue would leave it on this release; offered where Continue moves it to a release that is current", async () => {
    const claimed = await claimedOnce("one-company-continue", WITH_MEMBER(NO_GRADER));
    expect(claimed.item.terminal_reason).toBe("RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED");
    const input = { ownerRef: owner!.ownerRef, runId: claimed.debate.runId };
    // It has the engine member, so it is never read as a debate graded the older way.
    expect(await new PostgresDigModelRepository(personal).readRunGradedOlderWay(claimed.debate.runId)).toBe(false);
    expect(await readFailedRunMark(input, { store: store() })).toBeNull();
    expect(await readFailedRunMark(input, { store: store(), handover: { destinationOf: async () => null,
      resumeInRelease: async () => "RECORDED" as const } })).toBeNull();
    expect(await readFailedRunMark(input, { store: store(), handover: { destinationOf: async () => destination,
      resumeInRelease: async () => "RECORDED" as const } })).toBe("CONTINUABLE");
  }, 900_000);
});
