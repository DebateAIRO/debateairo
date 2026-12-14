// An answer our code cannot save (own-error-skip.ts, "An answer our code cannot save"): end to end, the REAL WalkingSkeletonRunner
// composed as main.ts composes it on the preview (tests/support/preview-debate-harness.ts), against the scripted gates, on a migrated
// embedded PostgreSQL. The AI answers, and then the database refuses to file the answer: a test trigger on the point's (or the
// review's) table raises the state a rule of our schema would raise, for one debate only. Integration suites are skipped by the CI
// gate: run this file by hand, alone.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { migrate } from "@debateai/db";
import { TEAM_ALARM_KIND } from "@debateai/kernel";
import { PREVIEW_PROVIDER_REF_MODELS } from "@debateai/providers";
import { seatBaseCallSiteKey } from "@debateai/serve";
import {
  DEEPSEEK, HAIKU, OWNER_CALL_CONCURRENCY, PANEL_REFS, previewDebateHarness, type AdmittedRun
} from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import type { ProviderCallRequest } from "@debateai/providers";
import { scriptedAnswers } from "../support/scripted-answers.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";
import { ONE_AI_SKIPPED_OWN_ERROR } from "../../apps/runner/src/own-error-skip.js";
import { OWN_ERROR_HALT_REASON } from "../../apps/runner/src/story-snapshot.js";
import { runFailureFactsOf } from "../../apps/runner/src/index.js";

let database: TestDatabase;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

/**
 * The seam: a point (`core.node`) or a review (`ledger.node_review`) of a debate listed here is refused with the listed state. `every`:
 * every point that is not a first answer; otherwise only the support reply to the first answer (root 0's first reply). `review`: the
 * review of that same reply. A definer, so the runner's own login needs no right on the list. The preview's gates keep their own
 * money, so a debate listed in `test_charged` gets one charge per answered or billed attempt, as the money guard records one.
 */
const SEAM = `
CREATE TABLE IF NOT EXISTS public.test_refuse_save (run_id uuid PRIMARY KEY, state text NOT NULL, target text NOT NULL);
CREATE OR REPLACE FUNCTION public.test_refuse_node() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_seam public.test_refuse_save%ROWTYPE;
BEGIN
  SELECT * INTO v_seam FROM public.test_refuse_save WHERE run_id = NEW.run_id;
  IF FOUND AND NEW.parent_node_id IS NOT NULL AND (v_seam.target = 'every' OR (v_seam.target = 'one' AND NEW.child_kind = 'support'
      AND NEW.sibling_ordinal = 1 AND NEW.parent_node_id = (SELECT n.node_id FROM core.node AS n WHERE n.run_id = NEW.run_id
        AND n.parent_node_id IS NULL AND n.generation_status <> 'stale' ORDER BY n.created_at_seq LIMIT 1))) THEN
    RAISE EXCEPTION USING ERRCODE = v_seam.state, MESSAGE = 'test-layer: the save is refused';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zzz_test_refuse_node ON core.node;
CREATE TRIGGER zzz_test_refuse_node BEFORE INSERT ON core.node FOR EACH ROW EXECUTE FUNCTION public.test_refuse_node();
CREATE OR REPLACE FUNCTION public.test_refuse_review() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_seam public.test_refuse_save%ROWTYPE;
BEGIN
  SELECT * INTO v_seam FROM public.test_refuse_save WHERE run_id = NEW.run_id;
  IF FOUND AND v_seam.target = 'review' AND NEW.node_id = (SELECT n.node_id FROM core.node AS n WHERE n.run_id = NEW.run_id
      AND n.child_kind = 'support' AND n.sibling_ordinal = 1 AND n.generation_status <> 'stale' AND n.parent_node_id = (SELECT r.node_id
        FROM core.node AS r WHERE r.run_id = NEW.run_id AND r.parent_node_id IS NULL AND r.generation_status <> 'stale'
        ORDER BY r.created_at_seq LIMIT 1) ORDER BY n.created_at_seq LIMIT 1) THEN
    RAISE EXCEPTION USING ERRCODE = v_seam.state, MESSAGE = 'test-layer: the save is refused';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zzz_test_refuse_review ON ledger.node_review;
CREATE TRIGGER zzz_test_refuse_review BEFORE INSERT ON ledger.node_review FOR EACH ROW EXECUTE FUNCTION public.test_refuse_review();
CREATE TABLE IF NOT EXISTS public.test_charged (run_id uuid PRIMARY KEY);
CREATE OR REPLACE FUNCTION public.test_charge_call() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.action_kind = 'MODEL_CALL' AND NEW.attempt_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.test_charged AS c WHERE c.run_id = NEW.run_id)
    AND NOT EXISTS (SELECT 1 FROM ledger.model_spend AS s WHERE s.attempt_id = NEW.attempt_id) THEN
    INSERT INTO ledger.model_spend (spend_id, spend_source, spend_phase, run_id, provider_ref, charged_on, charge_micros, input_tokens, output_tokens, attempt_id)
    VALUES (gen_random_uuid(), 'RUN', 'BODY', NEW.run_id, 'test-provider', (clock_timestamp() AT TIME ZONE 'UTC')::date, 1000, 1, 1, NEW.attempt_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zzz_test_charge_call ON ledger.ledger_entry;
CREATE TRIGGER zzz_test_charge_call AFTER INSERT ON ledger.ledger_entry FOR EACH ROW EXECUTE FUNCTION public.test_charge_call();
`;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  await database.pool.query(SEAM);
}, 600_000);
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(stubClosers.splice(0).map((close) => close()));
});
afterAll(async () => {
  await database?.stop();
});

const TWO_MAKERS = [
  PANEL_REFS.find((ref) => PREVIEW_PROVIDER_REF_MODELS[ref] === DEEPSEEK)!,
  PANEL_REFS.find((ref) => PREVIEW_PROVIDER_REF_MODELS[ref] === HAIKU)!
];
/** Root 0's support reply in round 1, the turn the seam refuses to save. */
const REPLY_SITE = "JUDGE:defender:root0:r1:p0";
/** The replies under it (round 2, under plan position 2). */
const UNDER_REPLY = /^JUDGE:(defender|critic):root0:r2:p2(:|$)/u;
const INTEGRITY = "23514";
const TRANSACTION_ROLLBACK = "40001";

const refuse = async (debate: AdmittedRun, state: string, target: "one" | "every" | "review") => {
  await database.pool.query("INSERT INTO public.test_refuse_save (run_id, state, target) VALUES ($1,$2,$3)", [debate.runId, state, target]);
  await database.pool.query("INSERT INTO public.test_charged (run_id) VALUES ($1) ON CONFLICT DO NOTHING", [debate.runId]);
};
const fix = (debate: AdmittedRun) => database.pool.query("DELETE FROM public.test_refuse_save WHERE run_id = $1", [debate.runId]);

const rows = <T extends Record<string, unknown>>(sql: string, values: readonly unknown[]) =>
  database.pool.query<T>(sql, [...values]).then((result) => result.rows);
const liveNodes = async (runId: string) =>
  (await rows<{ n: number }>(`SELECT count(*)::int AS n FROM core.node WHERE run_id=$1 AND generation_status <> 'stale'`, [runId]))[0]!.n;
const quietWarn = () => vi.spyOn(console, "warn").mockImplementation(() => undefined);
function alarmsOf(warn: { mock: { calls: readonly (readonly unknown[])[] } }) {
  return warn.mock.calls.flatMap(([line]) => {
    try {
      const parsed = JSON.parse(String(line)) as Record<string, unknown>;
      return parsed.kind === TEAM_ALARM_KIND && parsed.alarm === ONE_AI_SKIPPED_OWN_ERROR ? [parsed] : [];
    } catch {
      return [];
    }
  });
}
/** Every charge of the debate by the bare call site of its attempt, and whether the site took it over (0165's call waiver). */
const charges = (runId: string) => rows<{ key: string; micros: string; waived: boolean }>(
  `SELECT DISTINCT spend.spend_id, entry.call_site_key AS key, spend.charge_micros::text AS micros,
     EXISTS (SELECT 1 FROM ledger.model_spend_call_waiver AS waiver WHERE waiver.attempt_id = spend.attempt_id) AS waived
   FROM ledger.model_spend AS spend JOIN ledger.ledger_entry AS entry ON entry.run_id = spend.run_id AND entry.attempt_id = spend.attempt_id
   WHERE spend.run_id = $1 AND spend.spend_source = 'RUN' AND spend.charge_micros > 0 AND entry.action_kind = 'MODEL_CALL'`, [runId]);
/** What the person's month counts of the debate: its charges, less those the site took over (the month readers' own rule). */
const personPays = async (runId: string) =>
  (await charges(runId)).filter((charge) => !charge.waived).reduce((total, charge) => total + Number(charge.micros), 0);
/** Whether a charge's call site belongs to the turn at `site`: its seat keys, its structure repairs, its panel. */
const ofTurn = (site: string) => (key: string): boolean => {
  const bare = seatBaseCallSiteKey(key.replace(/^REPAIR:STRUCTURE:/u, ""));
  return bare === site || bare === `PANEL:${site}` || bare.startsWith(`PANEL:${site}:`);
};
const okCalls = (runId: string, after = 0) => rows<{ key: string; actor: string }>(`SELECT call_site_key AS key, actor_ref AS actor
  FROM ledger.ledger_entry WHERE run_id=$1 AND action_kind='MODEL_CALL' AND outcome='OK' AND sequence > $2`, [runId, after]);
const lastSequence = async (runId: string) => Number((await rows<{ s: string }>(
  `SELECT coalesce(max(sequence), 0)::text AS s FROM ledger.ledger_entry WHERE run_id=$1`, [runId]))[0]!.s);
const expireClaim = (debate: AdmittedRun) => database.pool.query(
  `UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`, [debate.workItemId]);
const turnSkips = (runId: string) => rows<{ step: string; cause: string; code: string; call_site_key: string; outcome: string }>(
  `SELECT step, cause, code, call_site_key, outcome FROM core.run_turn_skip WHERE run_id=$1 ORDER BY skip_no`, [runId]);
const failureRows = (runId: string) => rows<{ n: number }>(`SELECT count(*)::int AS n FROM core.run_failure WHERE run_id=$1`, [runId]);

describe("an answer the database refuses to file leaves out that one turn; the debate goes on", () => {
  it.each([
    ["one call at a time", undefined],
    ["calls together", OWNER_CALL_CONCURRENCY]
  ] as const)("%s: the reply is left out as a halted branch, the answer is served, the site carries its calls", async (label, row) => {
    const debate = await harness.admittedRun(`unsaved-reply-${label.replaceAll(" ", "-")}`, { panelRefs: TWO_MAKERS, depth: 2 });
    await refuse(debate, INTEGRITY, "one");
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const warn = quietWarn();
    const composed = await harness.previewRunner(gates, "resend", row === undefined ? {} : { callConcurrency: row });
    const result = await harness.completedRun(composed, debate, gates);
    // The AI answered (and was paid); the turn ends as a skipped one: one halt record, no hold, no wait.
    expect((await okCalls(debate.runId)).filter((call) => seatBaseCallSiteKey(call.key) === REPLY_SITE)).toHaveLength(1);
    expect(composed.holdWaits).toEqual([]);
    expect(composed.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE)).toEqual([
      expect.objectContaining({ kind: "ledger.could_not_do", state: "EXPANSION_HALTED", transportOutcome: "FAILED", holdUntil: null })
    ]);
    // Its branch is not on the map: 2 roots, root 0's attack reply and its 2 replies, root 1's 2 + 4, 2 cross-exchanges.
    expect(await liveNodes(debate.runId)).toBe(2 + 3 + 6 + 2);
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.condition_mark_records.filter((record) => record.mark === "UNAUTHORED-BRANCH-HALTED")
      .map((record) => [record.call_site_key, record.reason, record.terminal_transport_outcome]))
      .toEqual([[REPLY_SITE, OWN_ERROR_HALT_REASON, "FAILED"]]);
    // The team: one alarm naming the database's class and that the answer was not saved; one row "turn skipped"; no failure row.
    const alarms = alarmsOf(warn);
    expect(alarms).toEqual([expect.objectContaining({ code: "DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT", step: "EXPANSION",
      callSiteKey: REPLY_SITE, saved: false })]);
    expect(JSON.stringify(alarms)).not.toContain("test-layer");
    expect(await turnSkips(debate.runId)).toEqual([{ step: "EXPANSION", cause: "NOT_SAVED", code: "DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT",
      call_site_key: REPLY_SITE, outcome: "TURN_SKIPPED" }]);
    expect((await failureRows(debate.runId))[0]!.n).toBe(0);
    // The person's month: every charge of the debate but the left-out turn's (its author call and its panel) and the replies already
    // paid under it, which the site carries; those exist and are the only ones waived.
    const all = await charges(debate.runId);
    const turn = all.filter((charge) => ofTurn(REPLY_SITE)(charge.key));
    expect(turn.length).toBeGreaterThanOrEqual(2);
    expect(turn.every((charge) => charge.waived)).toBe(true);
    const underReply = (key: string): boolean => UNDER_REPLY.test(seatBaseCallSiteKey(key.replace(/^REPAIR:STRUCTURE:/u, "")).replace(/^PANEL:/u, ""));
    expect(all.filter((charge) => charge.waived && !ofTurn(REPLY_SITE)(charge.key) && !underReply(charge.key))).toEqual([]);
    const total = all.reduce((sum, charge) => sum + Number(charge.micros), 0);
    const carried = all.filter((charge) => charge.waived).reduce((sum, charge) => sum + Number(charge.micros), 0);
    expect(await personPays(debate.runId)).toBe(total - carried);
    expect(carried).toBeGreaterThan(0);
  }, 600_000);

  it("a review the database refuses to file: that point stays unreviewed, the answer is served, the review's call is the site's", async () => {
    const debate = await harness.admittedRun("unsaved-review", { panelRefs: TWO_MAKERS, depth: 2 });
    await refuse(debate, INTEGRITY, "review");
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const warn = quietWarn();
    const composed = await harness.previewRunner(gates, "resend", {});
    const result = await harness.completedRun(composed, debate, gates);
    const halted = composed.holdRecords.filter((record) => record.state === "REVIEW_HALTED");
    expect(halted).toHaveLength(1);
    const site = halted[0]!.callSiteKey;
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.condition_mark_records.filter((record) => record.call_site_key === site)
      .map((record) => [record.mark === "HIDDEN-UNJUDGEABLE" || record.mark === "DERIVED-STANDING-UNREVIEWED", record.terminal_transport_outcome]))
      .toEqual([[true, "FAILED"]]);
    expect(alarmsOf(warn)).toEqual([expect.objectContaining({ step: "REVIEW", callSiteKey: site, saved: false })]);
    expect((await turnSkips(debate.runId)).map((skip) => [skip.step, skip.cause, skip.call_site_key])).toEqual([["REVIEW", "NOT_SAVED", site]]);
    const reviewCharges = (await charges(debate.runId)).filter((charge) => seatBaseCallSiteKey(charge.key) === site);
    expect(reviewCharges.length).toBeGreaterThan(0);
    expect(reviewCharges.every((charge) => charge.waived)).toBe(true);
  }, 600_000);
});

describe("a passing cause keeps today's path; a fix lets the next copy file the answer, buying nothing again", () => {
  it("a transaction rolled back at the reply's save stops the debate under that cause, naming the turn; the next copy files the reply", async () => {
    const debate = await harness.admittedRun("unsaved-passing", { panelRefs: TWO_MAKERS, depth: 2 });
    await refuse(debate, TRANSACTION_ROLLBACK, "one");
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    const warn = quietWarn();
    const broken = await harness.previewRunner(gates, "resend", {});
    const failure = await broken.runner.executeWorkItem(debate.workItemId).then(() => null, (error: unknown) => error);
    // The debate stops as before (its general code), and its failure's row names the real cause, the turn and the place.
    expect((failure as { code?: unknown } | null)?.code).toBe("RUNNER_DISCLOSURE_PIPELINE_FAILED");
    const facts = runFailureFactsOf(failure);
    expect([facts.code, facts.callSiteKey]).toEqual(["DEPENDENCY_SQL_40_TRANSACTION_ROLLBACK", REPLY_SITE]);
    expect(facts.place.length).toBeGreaterThan(0);
    // Not left out: no halt, no alarm, no row "turn skipped", nothing waived.
    expect(broken.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE)).toEqual([]);
    expect(alarmsOf(warn)).toEqual([]);
    expect(await turnSkips(debate.runId)).toEqual([]);
    expect((await charges(debate.runId)).filter((charge) => charge.waived)).toEqual([]);
    const lostAt = await lastSequence(debate.runId);
    const paidBefore = new Set((await okCalls(debate.runId)).map((call) => `${call.key} ${call.actor}`));
    await fix(debate);
    await expireClaim(debate);
    const fixed = await harness.previewRunner(gates, "resend", {});
    await harness.completedRun(fixed, debate, gates);
    // Every point is filed, the reply among them, and nothing answered before was bought again.
    expect(await liveNodes(debate.runId)).toBe(2 + 4 + 8 + 2);
    expect((await okCalls(debate.runId, lostAt)).filter((call) => paidBefore.has(`${call.key} ${call.actor}`))).toEqual([]);
  }, 900_000);

  it("a copy that left the reply out and was then lost: after the fix, the next copy files the reply from the record and buys nothing again", async () => {
    const debate = await harness.admittedRun("unsaved-then-fixed", { panelRefs: TWO_MAKERS, depth: 2 });
    await refuse(debate, INTEGRITY, "one");
    const scripted = scriptedAnswers(debate.question);
    const abort = new AbortController();
    let first: Awaited<ReturnType<typeof harness.previewRunner>> | null = null;
    // The first copy is lost at the vendor's first answer after the reply was left out (the keep-alive refuses its next call).
    const gates = await harness.startGates({}, undefined, (request: GateRequest, chat: string): GateOverride | null => {
      if (request.kind !== "PROBE" && first?.holdRecords.some((record) => record.callSiteKey === REPLY_SITE) === true && !abort.signal.aborted) abort.abort();
      return scripted(request, chat);
    });
    quietWarn();
    first = await harness.previewRunner(gates, "resend", {});
    await expect(first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
      .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    const waivedBefore = (await charges(debate.runId)).filter((charge) => charge.waived);
    expect(waivedBefore.length).toBeGreaterThan(0);
    const lostAt = await lastSequence(debate.runId);
    const paidBefore = new Set((await okCalls(debate.runId)).map((call) => `${call.key} ${call.actor}`));
    await fix(debate);
    await expireClaim(debate);
    const second = await harness.previewRunner(gates, "resend", {});
    const result = await harness.completedRun(second, debate, gates);
    // The reply is filed this time (no halt), so its branch is argued: every point is on the map.
    expect(second.holdRecords.filter((record) => record.callSiteKey === REPLY_SITE)).toEqual([]);
    expect(await liveNodes(debate.runId)).toBe(2 + 4 + 8 + 2);
    const { answer } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.condition_mark_records.filter((record) => record.mark === "UNAUTHORED-BRANCH-HALTED")).toEqual([]);
    // The reply's own call was read from the record, never bought again; the waiver written by the first copy stays as it was, once.
    expect((await okCalls(debate.runId, lostAt)).filter((call) => paidBefore.has(`${call.key} ${call.actor}`))).toEqual([]);
    const waivedAfter = (await charges(debate.runId)).filter((charge) => charge.waived);
    expect(waivedAfter.filter((charge) => ofTurn(REPLY_SITE)(charge.key))).toEqual(waivedBefore.filter((charge) => ofTurn(REPLY_SITE)(charge.key)));
  }, 900_000);
});

describe("the same cause stops every reply of a step: the debate stops as failed under the real cause", () => {
  it.each([
    ["one call at a time", undefined],
    ["calls together", OWNER_CALL_CONCURRENCY]
  ] as const)("%s: every reply's save refused stops the debate early, under the database's state", async (label, row) => {
    const debate = await harness.admittedRun(`unsaved-every-${label.replaceAll(" ", "-")}`, { panelRefs: TWO_MAKERS, depth: 2 });
    await refuse(debate, INTEGRITY, "every");
    const gates = await harness.startGates({}, undefined, scriptedAnswers(debate.question));
    quietWarn();
    const composed = await harness.previewRunner(gates, "resend", row === undefined ? {} : { callConcurrency: row });
    const failure = await composed.runner.executeWorkItem(debate.workItemId).then(() => null, (error: unknown) => error);
    expect((failure as { code?: unknown } | null)?.code).toBe("RUNNER_DISCLOSURE_PIPELINE_FAILED");
    expect(runFailureFactsOf(failure).code).toBe("DEPENDENCY_SQL_23_INTEGRITY_CONSTRAINT");
    const skips = await turnSkips(debate.runId);
    expect(skips.length).toBeGreaterThanOrEqual(2);
    expect(skips.every((skip) => skip.step === "EXPANSION" && skip.cause === "NOT_SAVED")).toBe(true);
    // Every reply left out is the site's. A reply still in flight when the step stopped was never filed nor left out: as in any debate
    // that stops, it stays the person's one purchase, and a Continue after the fix replays it free of charge.
    const all = await charges(debate.runId);
    for (const skip of skips) {
      const turn = all.filter((charge) => ofTurn(skip.call_site_key)(charge.key));
      expect(turn.length, skip.call_site_key).toBeGreaterThan(0);
      expect(turn.every((charge) => charge.waived), skip.call_site_key).toBe(true);
    }
  }, 600_000);
});

describe("a turn skipped for an error of ours after its call was paid (the rule of the skipped turn) is the site's too", () => {
  it("the reply's usage counter is refused after the vendor billed it: the turn is skipped, its charge waived, its row written once", async () => {
    const debate = await harness.admittedRun("skipped-after-paid", { panelRefs: TWO_MAKERS, depth: 2 });
    await database.pool.query("INSERT INTO public.test_charged (run_id) VALUES ($1)", [debate.runId]);
    const scripted = scriptedAnswers(debate.question);
    // One call at a time: the request `reword` sees is the next one the gate answers; the reply's usage is one our gateway refuses.
    let nextIsTarget = false;
    const gates = await harness.startGates({}, undefined, (request: GateRequest, chat: string): GateOverride | null => scripted(request, chat),
      undefined, (request) => request.kind === "PROBE" || !nextIsTarget ? null : { input: -1, output: 50 });
    quietWarn();
    const composed = await harness.previewRunner(gates, "resend", { reword: (request: ProviderCallRequest): ProviderCallRequest => {
      nextIsTarget = seatBaseCallSiteKey(request.callSiteKey) === REPLY_SITE;
      return request;
    } });
    const before = await personPays(debate.runId);
    expect(before).toBe(0);
    await harness.completedRun(composed, debate, gates);
    const turn = (await charges(debate.runId)).filter((charge) => ofTurn(REPLY_SITE)(charge.key));
    expect(turn.length).toBeGreaterThan(0);
    expect(turn.every((charge) => charge.waived)).toBe(true);
    const total = (await charges(debate.runId)).reduce((sum, charge) => sum + Number(charge.micros), 0);
    // The person's month counts every charge of the debate but the skipped turn's.
    expect(await personPays(debate.runId)).toBe(total - turn.reduce((sum, charge) => sum + Number(charge.micros), 0));
    expect(await turnSkips(debate.runId)).toEqual([{ step: "EXPANSION", cause: "IN_TURN", code: "PROVIDER_USAGE_INVALID",
      call_site_key: REPLY_SITE, outcome: "TURN_SKIPPED" }]);
  }, 600_000);
});
