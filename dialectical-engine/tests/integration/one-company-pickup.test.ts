// A path debate admitted with several companies (a v2 receipt without the one-company member) that has only ONE company's AIs left
// when the runner first picks it up is stopped before any AI is asked: FAILED RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP, with the
// OWNER_STOPPED waiver, so none of the person's quota is counted, the charges before Start included. It is never continued, not even
// where Continue would move it to a newer release: the person asks again. On real PostgreSQL, with the REAL runner composed as main.ts
// composes it on the preview and scripted gates, for one encrypted owner:
//  1. one member left, and two models of one company left (companies counted): set aside, no AI asked, the waiver and the whole quota;
//  2. never Continue, on its own release or where the hand-over would move it;
//  3. a debate with an AI call already on its record that is picked up with one company left, one member or two models of it, never ends
//     as that company's lone answer: it stops before any AI is asked, ONE_COMPANY_LEFT_LATER, a failure of ours: parked for its one
//     retry, then FAILED with Continue, nothing served, everything it saved kept (that Continue then finishes it:
//     one-company-later-continue.test.ts);
//  4. a debate without paths (the start step switched off) stops the same two ways;
//  5. where the release has the way back in line: the same debate goes back to its place, nothing failed and nothing used, unless its gates
//     leave their counts standing or an AI was asked already;
//  6. every member absent: unchanged (RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM).
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question is made up.
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { linkBeforeStartCalls, preStartSpendRef, readRunQuotaUsed, recordPreStartCharge } from "@debateai/budget";
import { PostgresDigModelRepository, RunWaitRepository, createPool, migrate, type Pool } from "@debateai/db";
import type { PreviewGateState } from "@debateai/providers";
import { continueFailedRun, failedRunContinueStoreOf, readFailedRunMark, type FailedRunContinuePort } from "../../apps/api/src/run-continue.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, QWEN, previewDebateHarness, type AdmittedRun } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { createBackInLine } from "../../apps/runner/src/back-in-line.js";
import { runHasRecordedAiCall } from "../../apps/runner/src/run-replay.js";
import { GONE, dispatchedUntilEnded, lostAfterSomeCalls, savedWork } from "../support/stopped-debate-harness.js";
import { asRequestOf, provisionRlsLogins, seedLiveSession, type RlsLogins } from "../support/rls-logins.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let logins: RlsLogins | undefined;
/** The API's login inside the person's own request, as main.ts's Continue store reads. */
let personal: Pool;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
const world = { harness, pool: () => database.pool, personal: () => personal };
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

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO_REF = "preview:mimo-v2-6-pro";
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
/** MiMo's claim probes all refused unbilled: absent at the claim. */
const MIMO_ABSENT = Object.freeze({ [MIMO]: ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] as const });

const rows = async (sql: string, id: string) => (await database.pool.query(sql, [id])).rows;
const options = (label: string, extra: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-one-company-pickup-${label}`, panelRefs: [DS, MIMO_REF], noRotation: true, ...extra });

/** A charge before Start (a path list), linked to the debate as Start links it. */
async function chargedBeforeStart(runId: string): Promise<void> {
  const tryRef = createHash("sha256").update(`try:${randomUUID()}`).digest("hex");
  await recordPreStartCharge(database.pool, { spendId: randomUUID(), ownerRef: owner!.ownerRef, grant: null, kind: "LIST",
    providerRef: preStartSpendRef("LIST", "deepinfra", MIMO), chargedOn: new Date().toISOString().slice(0, 10), chargeMicros: 44,
    inputTokens: 770, outputTokens: 99, tryRef });
  expect(await linkBeforeStartCalls(database.pool, { ownerRef: owner!.ownerRef, tryRef, runId })).toBe(1);
}

/** What the room writes with a start: the hold a run goes back in line with. */
const heldAsStarted = (runId: string) => database.pool.query("INSERT INTO ledger.model_spend_hold (hold_id, run_id, held_micros) VALUES (gen_random_uuid(), $1, 1000) ON CONFLICT DO NOTHING", [runId]);

/** The runner claims the work item once: the code it ended with, the work item, the waiver, the failure rows and every call. */
async function claimedOnce(debate: AdmittedRun, opts: PathsDebateOptions) {
  const { gates, composed } = await composedPathsRunner(harness, debate, opts);
  const code = await composed.runner.executeWorkItem(debate.workItemId).then(() => null, (error: unknown) => String((error as { code?: unknown }).code));
  const [item] = await rows("SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", debate.workItemId);
  return {
    code, item,
    waivers: await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId),
    failures: await rows("SELECT code, outcome FROM core.run_failure WHERE run_id=$1 ORDER BY failure_no", debate.runId),
    asked: gates.requests.filter((request) => request.kind !== "PROBE").length,
    calls: (await harness.modelCalls(debate.runId)).length
  };
}

const STOPPED = { state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", claimed_by: null };

describe("one company left at the first pickup: stopped before any AI is asked, its whole quota not counted", () => {
  it("one member left: set aside with the owner's-stop waiver, no AI asked, the charge before Start given back", async () => {
    const opts = options("one-left", { probeScripts: MIMO_ABSENT });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await chargedBeforeStart(debate.runId);
    expect(await readRunQuotaUsed(database.pool, { ownerRef: owner!.ownerRef, runId: debate.runId })).toBe("SOME");
    const claimed = await claimedOnce(debate, opts);
    // The task ends as a set-aside ends: nothing written over it, never retried.
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual(STOPPED);
    expect(claimed.waivers).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect(claimed.failures).toEqual([{ code: "RUN_SET_ASIDE:ONE_COMPANY_AT_PICKUP", outcome: "FAILED" }]);
    // No AI was asked: the gates saw probes only, and the ledger holds no call.
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
    // None of the person's quota is counted for it, the path list before Start included.
    expect(await readRunQuotaUsed(database.pool, { ownerRef: owner!.ownerRef, runId: debate.runId })).toBe("NONE");
  }, 900_000);

  it("two models of one company left (one company, counted in companies): set aside the same way", async () => {
    const opts = options("two-models-left", { panelRefs: [DS, DS_OLDER, MIMO_REF], probeScripts: MIMO_ABSENT, enabledModels: WITH_OLDER_DEEPSEEK });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.item).toEqual(STOPPED);
    expect(claimed.waivers).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("never continued: not on its own release, not where Continue would move it to a newer one", async () => {
    const opts = options("never-continue", { probeScripts: MIMO_ABSENT });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    expect((await claimedOnce(debate, opts)).item).toEqual(STOPPED);
    const store = (): FailedRunContinuePort => failedRunContinueStoreOf(new PostgresDigModelRepository(personal));
    const input = { ownerRef: owner!.ownerRef, runId: debate.runId };
    const moving = { destinationOf: async () => Object.freeze({ releaseKey: "r99-cccccccccccc", registerVersion: 99 }),
      resumeInRelease: async () => "RECORDED" as const };
    expect(await readFailedRunMark(input, { store: store() })).toBeNull();
    expect(await readFailedRunMark(input, { store: store(), handover: moving })).toBeNull();
    expect(await continueFailedRun({ ...input, now: new Date() }, { store: store(), handover: moving })).toEqual({ kind: "NOT_CONTINUABLE" });
    expect((await rows("SELECT state, terminal_reason, claimed_by FROM core.work_item WHERE work_item_id=$1", debate.workItemId))[0]).toEqual(STOPPED);
  }, 900_000);
});

/** The gates bring their own counts back, as the line needs of them, or not; and the line is the real one, on the real job. */
const backInLine = (clears = true) => createBackInLine({ gates: ["deepinfra"], line: new RunWaitRepository(database.pool),
  readGate: async () => ({ trials: clears ? { clearsFrom: 1 } : {} }) as unknown as PreviewGateState });
const placeOf = async (runId: string) => ({ job: (await rows("SELECT state FROM core.work_item WHERE run_id=$1", runId)).map((row) => row.state),
  waits: (await rows("SELECT core.run_waits_for_ais(run_id) AS waits FROM core.run_in_line_v WHERE run_id=$1", runId)).map((row) => row.waits) });

describe("too few companies' AIs at the first pickup, and the debate may wait: back in line, nothing failed", () => {
  const away = { [MIMO]: MIMO_ABSENT[MIMO], [DEEPSEEK]: ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] } as const;
  for (const [label, probeScripts] of [["one company left", MIMO_ABSENT], ["nobody left", away]] as const) {
    it(`${label}: no AI asked, no waiver, no failure row, its job gone, and it waits for AIs`, async () => {
      const opts = options(`back-${label.replaceAll(" ", "-")}`, { probeScripts, backInLine: backInLine() });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await heldAsStarted(debate.runId);
      const { gates, composed } = await composedPathsRunner(harness, debate, opts);
      expect(await composed.runner.executeWorkItem(debate.workItemId)).toEqual({ kind: "BACK_IN_LINE" });
      expect(await placeOf(debate.runId)).toEqual({ job: [], waits: ["BUSY"] });
      expect(gates.requests.filter((request) => request.kind !== "PROBE")).toEqual([]);
      expect(await rows("SELECT code FROM core.run_failure WHERE run_id=$1", debate.runId)).toEqual([]);
      expect(await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId)).toEqual([]);
    }, 900_000);
  }

  it("gates that leave their counts standing: stopped as before, its quota back", async () => {
    const opts = options("back-older-gates", { probeScripts: MIMO_ABSENT, backInLine: backInLine(false) });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await heldAsStarted(debate.runId);
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.item).toEqual(STOPPED);
    expect(claimed.waivers).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect(await placeOf(debate.runId)).toMatchObject({ waits: [] });
  }, 900_000);

  it("an AI this release has no address for is not one that comes back: stopped as before, not put in line for it", async () => {
    const opts = options("back-gone-ai", { backInLine: backInLine() });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await heldAsStarted(debate.runId);
    // The same debate as an earlier release admitted it, with an AI that this one does not have.
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query("UPDATE core.run SET discovered_panel = replace(discovered_panel::text, $2, 'preview:of-an-earlier-release')::jsonb WHERE run_id=$1", [debate.runId, MIMO_REF]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.item).toEqual(STOPPED);
    expect([claimed.asked, claimed.waivers]).toEqual([0, [{ reason: "OWNER_STOPPED" }]]);
    expect(await placeOf(debate.runId)).toMatchObject({ waits: [] });
  }, 900_000);

  it("a debate that asked an AI already never goes back: a failure of ours with Continue, as before", async () => {
    const opts: PathsDebateOptions = { label: "back-after-a-call", owner: owner!, question: "preview-one-company-pickup-back-after-a-call" };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await heldAsStarted(debate.runId);
    await lostAfterSomeCalls(world, debate, opts);
    const claimed = await claimedOnce(debate, { ...opts, backInLine: backInLine(), probeScripts: { [MIMO]: GONE, [QWEN]: GONE, [HAIKU]: GONE } });
    expect(claimed.code).toBe("ONE_COMPANY_LEFT_LATER");
    expect(await placeOf(debate.runId)).toMatchObject({ job: ["CLAIMED"], waits: [] });
  }, 900_000);
});

describe("one company left at a later pickup, and what is no such stop", () => {
  it("a debate with an AI call on its record is not set aside when it is left with one company: it stops as a failure of ours, no AI asked", async () => {
    // The four-company panel, its answer roles rotated among its own members (as admission picks them).
    const opts: PathsDebateOptions = { label: "after-a-call", owner: owner!, question: "preview-one-company-pickup-after-a-call" };
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts);
    const before = await savedWork(world, debate.runId);
    // The next copy finds every other company gone: one company left, but not at the first pickup.
    const claimed = await claimedOnce(debate, { ...opts, probeScripts: { [MIMO]: GONE, [QWEN]: GONE, [HAIKU]: GONE } });
    expect(claimed.code).toBe("ONE_COMPANY_LEFT_LATER");
    expect(claimed.item).toMatchObject({ state: "CLAIMED", terminal_reason: null });
    expect([claimed.asked, claimed.waivers]).toEqual([0, []]);
    expect(await savedWork(world, debate.runId)).toEqual(before);
  }, 900_000);

  /**
   * A path debate of several companies (no receipt member) left with ONE company at a later pickup, on the preview and off it, lost early
   * or after reviews, whether one member of that company is left or two of its models: a failure of ours, ONE_COMPANY_LEFT_LATER. Parked for
   * its one retry, then FAILED; no waiver; the path list it was charged for before Start is kept for its Continue (0165's rule for a path
   * debate built from its menu), so that part of the quota counts; the page offers Continue. Nothing is served and no AI is asked, and
   * everything an earlier copy saved is as it was. Run through the runner's own task, as Hatchet runs it.
   */
  const TWO_OF_ONE = { panelRefs: [DS, DS_OLDER, MIMO_REF, "preview:qwen-3-8-flash"], enabledModels: WITH_OLDER_DEEPSEEK } as const;
  const ONE_OF_THREE = { panelRefs: [DS, MIMO_REF, "preview:qwen-3-8-flash"] } as const;
  for (const [variant, panel, resilience, after] of [
    ["two models of it, off the preview, lost early", TWO_OF_ONE, false, 6],
    ["two models of it, on the preview, lost early", TWO_OF_ONE, true, 6],
    ["two models of it, off the preview, lost after reviews", TWO_OF_ONE, false, "PATH_OUTCOME_WRITER"],
    ["two models of it, on the preview, lost after reviews", TWO_OF_ONE, true, "PATH_OUTCOME_WRITER"],
    ["one member, on the preview, lost early", ONE_OF_THREE, true, 6],
    ["one member, off the preview, lost after reviews", ONE_OF_THREE, false, "PATH_OUTCOME_WRITER"]] as const) {
    it(`several companies, left later with one (${variant}): never its lone answer, a failure of ours with Continue`, async () => {
      const label = `one-left-later-${after === 6 ? "early" : "late"}-${String(resilience)}-${String(panel.panelRefs.length)}`;
      const opts: PathsDebateOptions = { label, owner: owner!, question: `preview-one-company-pickup-${label}`, ...panel, ...(resilience ? { resilience: true } : {}) };
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await chargedBeforeStart(debate.runId);
      await lostAfterSomeCalls(world, debate, opts, after);
      const before = await savedWork(world, debate.runId);
      if (after !== 6) expect(before.reviews.n, "reviews recorded before the loss").toBeGreaterThan(0);
      const ended = await dispatchedUntilEnded(world, debate, { ...opts, probeScripts: { [MIMO]: GONE, [QWEN]: GONE } });
      const code = "ONE_COMPANY_LEFT_LATER";
      expect(ended.answers).toEqual(["RETRY_PARKED", `FAILED ${code}`]);
      expect(ended.item).toEqual({ state: "FAILED", terminal_reason: `RUNNER_EXECUTION_FAILED:${code}` });
      expect(ended.failures).toEqual([{ code, outcome: "PARKED" }, { code, outcome: "FAILED" }]);
      // A failure of ours: no waiver of its own; the path list's charge kept for the Continue; Continue offered. Nothing is served.
      expect(ended.waivers).toEqual([]);
      expect(ended.quota).toBe("SOME");
      expect(ended.mark).toBe("CONTINUABLE");
      expect([ended.asked, ended.served]).toEqual([0, []]);
      // Nothing an earlier copy saved is dropped or set aside, and nothing is charged again.
      expect(await savedWork(world, debate.runId)).toEqual(before);
    }, 900_000);
  }

  it("a debate without paths (the start step switched off) stops the same two ways: set aside at its first pickup, a failure later", async () => {
    const opts = options("classic-one-left", { panelRefs: [DS, DS_OLDER, MIMO_REF], enabledModels: WITH_OLDER_DEEPSEEK, probeScripts: MIMO_ABSENT });
    const admission = { panelRefs: opts.panelRefs!, owner: owner!, depth: 1 } as const;
    const first = await harness.admittedRun("classic-one-left", admission);
    const claimed = await claimedOnce(first, opts);
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual(STOPPED);
    expect(claimed.waivers).toEqual([{ reason: "OWNER_STOPPED" }]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);

    const lost = await harness.admittedRun("classic-one-left-later", admission);
    await lostAfterSomeCalls(world, lost, { ...opts, probeScripts: {} });
    const before = await savedWork(world, lost.runId);
    const ended = await dispatchedUntilEnded(world, lost, opts);
    expect(ended.answers).toEqual(["RETRY_PARKED", "FAILED ONE_COMPANY_LEFT_LATER"]);
    expect(ended).toMatchObject({ asked: 0, mark: "CONTINUABLE", served: [], waivers: [] });
    expect(await savedWork(world, lost.runId)).toEqual(before);
  }, 900_000);

  it("a debate whose only record is a prompt sent and never answered (a lost copy) is not set aside: it stops as at a later pickup", async () => {
    const opts = options("prompt-only", { probeScripts: MIMO_ABSENT });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query("INSERT INTO ledger.call_prompt (attempt_id, run_id, prompt_text) VALUES (gen_random_uuid(), $1, 'a prompt sent')", [debate.runId]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    expect(await harness.modelCalls(debate.runId)).toEqual([]);
    expect(await runHasRecordedAiCall(database.pool, debate.runId)).toBe(true);
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.code).toBe("ONE_COMPANY_LEFT_LATER");
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
    expect(claimed.waivers).toEqual([]);
  }, 900_000);

  it("a receipt that says one company and that this release cannot read is set aside, never a stop of ours", async () => {
    const opts = options("one-company-unread");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    // The member beside the graders as minted: a receipt of several companies cannot also say one company, so the parse refuses it.
    const client = await database.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL session_replication_role = 'replica'");
      await client.query(`UPDATE core.run SET envelope_basis = envelope_basis || '{"one_company": true}'::jsonb WHERE run_id = $1`, [debate.runId]);
      await client.query("COMMIT");
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    const claimed = await claimedOnce(debate, opts);
    expect(claimed.code).toBe("SETTINGS_VERSION_UNSUPPORTED");
    expect(claimed.item).toEqual({ state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED", claimed_by: null });
    expect(claimed.waivers).toEqual([{ reason: "SETTINGS_VERSION_UNSUPPORTED" }]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("every member absent: unchanged, RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM, no waiver", async () => {
    const opts = options("all-absent", { probeScripts: { ...MIMO_ABSENT, [DEEPSEEK]: ["UNBILLED", "UNBILLED", "UNBILLED", "UNBILLED"] } });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const claimed = await claimedOnce(debate, opts);
    expect(String(claimed.item!.terminal_reason)).toMatch(/RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM$/u);
    expect(claimed.waivers).toEqual([]);
    expect([claimed.asked, claimed.calls]).toEqual([0, 0]);
  }, 900_000);

  it("a receipt that says one company is never stopped this way: one member is its whole panel, and it runs", async () => {
    const opts = options("one-company-receipt", { panelRefs: [DS], oneCompany: true });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    const { gates, composed } = await composedPathsRunner(harness, debate, opts);
    const result = await harness.completedRun(composed, debate, gates);
    expect(result.kind).toBe("COMPLETED");
    expect(await rows("SELECT reason FROM ledger.model_spend_waiver WHERE run_id=$1", debate.runId)).toEqual([]);
  }, 900_000);
});
