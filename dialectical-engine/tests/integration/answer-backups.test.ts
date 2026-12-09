// A classic debate's answer (one that does not argue paths) whose planned writer or checker gives nothing usable: the same AI
// is asked again inside its own call first (the gateway's second send); then an AI of another company from the run's own line-up
// writes or checks it, each in turn; with none left the round ends with nothing to serve, and the debate is served with its
// components. Never FAILED for a refused reply. A copy lost partway resumes to the same outcome. The Owner's AI problems read
// (migration 0234) reads a refused send that a backup then answered as ended by a backup.
//
// The REAL WalkingSkeletonRunner, composed as apps/runner/src/main.ts composes it on the preview
// (tests/support/preview-debate-harness.ts), argues a four-maker debate over the two preview gates' unix-socket doubles on a
// migrated embedded PostgreSQL. The run is rotated, as every admitted debate is: its pin names the answer writer and checker.
// The chosen models' answer replies are words no reader reads. Integration suites are skipped by the CI gate: run this file by
// hand. Data made up.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ServeDisclosureRepository, migrate } from "@debateai/db";
import { STORY_BACKUP_UNAVAILABLE, STORY_BACKUP_USED, STORY_CHECKER_BACKUP_UNAVAILABLE, STORY_CHECKER_BACKUP_USED } from "@debateai/story";
import { PREVIEW_PROVIDER_REF_MODELS } from "@debateai/providers";
import {
  DEEPSEEK, GLM, HAIKU, INCIDENT_PIN, PANEL_REFS, RUN_RESILIENCE, configured, previewDebateHarness, rotationPick, type AdmittedRun
} from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { cheapestFirst } from "../../apps/runner/src/cheapest-first.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });

beforeAll(async () => { database = await startTestDatabase(); await migrate(database.pool); }, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); vi.restoreAllMocks(); });
afterAll(async () => { await database?.stop(); });

const WRITER_SITE = "COMPOSER:SYNTHESIZER:INITIAL:1";
const CHECKER_SITE = "POST_COMPOSE_R9:EVALUATOR:1";
const NOT_A_COMPOSITION = "this is not a composition";
const NOT_A_VERDICT = "this is not a verdict";
const makerOf = (providerRef: string): string => configured(providerRef).maker;

/**
 * The run's planned writer and checker (its pin's), and each role's first backup by the rule: another company, cheapest first by the
 * reviewed rows (ties in the run's panel order).
 */
function rolesOf(debate: AdmittedRun) {
  const writer = debate.rotated.answerWriter;
  const checker = debate.rotated.answerChecker;
  expect(writer.maker).not.toBe(checker.maker);
  const others = cheapestFirst(PANEL_REFS.filter((ref) => makerOf(ref) !== writer.maker && makerOf(ref) !== checker.maker),
    (ref) => PREVIEW_PROVIDER_REF_MODELS[ref]);
  expect(others).toHaveLength(2);
  return { writer, checker, firstBackup: others[0]!, secondBackup: others[1]! };
}

/** The answer's owner-side disclosure row. */
async function disclosureOf(answerId: string) {
  return (await new ServeDisclosureRepository(database.pool).readLatestForOperator(answerId))?.row ?? null;
}

/** The answer calls of the run, in ledger order: [key, who, outcome]. */
async function answerCalls(runId: string) {
  return (await harness.modelCalls(runId)).filter((call) => call.call_site_key.startsWith("COMPOSER:") || call.call_site_key.startsWith("POST_COMPOSE_R9:"))
    .map((call) => [call.call_site_key, call.actor_ref, call.outcome]);
}

/**
 * How the Owner's AI problems read says each failed send of the run at `site` ended: [AI, ended], oldest first. The Team page reads
 * 0240's version (`ledger.read_ai_problems_v2`), whose backup rule knows more key forms; a classic debate's backups answer at the
 * planned key, so 0234's version (`ledger.read_ai_problems`, the release before's) must say the same.
 */
async function problemEndings(runId: string, site: string) {
  const endings = async (read: string) => (await database.pool.query<{ result: { latest: readonly { run_id: string | null; site: string; model: string; ended: string }[] } }>(
    `SELECT ${read}(1) AS result`)).rows[0]!.result.latest.filter((send) => send.run_id === runId && send.site === site).map((send) => [send.model, send.ended]).reverse();
  const now = await endings("ledger.read_ai_problems_v2");
  expect(now).toEqual(await endings("ledger.read_ai_problems"));
  return now;
}

/** Every DEBATEAI_SERVE_DISCLOSURE line the runner wrote while `run` ran, read off the console. */
async function disclosureLines<T>(run: () => Promise<T>): Promise<{ result: T; lines: readonly Record<string, unknown>[] }> {
  const lines: Record<string, unknown>[] = [];
  const warn = console.warn.bind(console);
  vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => {
    if (typeof args[0] === "string" && args[0].includes("\"DEBATEAI_SERVE_DISCLOSURE\"")) lines.push(JSON.parse(args[0]) as Record<string, unknown>);
    else warn(...args);
  });
  const result = await run();
  return { result, lines };
}

describe("a classic debate's answer writer whose reply stays refused", () => {
  it("a writer of another company than the writer's and the checker's writes it, the planned checker checks it, and the debate answers", async () => {
    const debate = await harness.admittedRun("answer-backup-writer", { panelRefs: PANEL_REFS, depth: 1 });
    const roles = rolesOf(debate);
    let refusedSends = 0;
    const gates = await harness.startGates({}, undefined, (request: GateRequest): GateOverride | null => {
      if (request.kind !== "COMPOSE" || request.model !== roles.writer.modelId) return null;
      refusedSends += 1;
      return { content: NOT_A_COMPOSITION };
    });
    const { result, lines } = await disclosureLines(async () => harness.completedRun(await harness.previewRunner(gates, "resend"), debate, gates));
    // The same AI was asked again inside its own call before any backup.
    expect(refusedSends).toBe(2);
    expect(await answerCalls(debate.runId)).toEqual([
      [WRITER_SITE, roles.writer.providerRef, "FAILED"], [WRITER_SITE, roles.writer.providerRef, "FAILED"],
      [WRITER_SITE, roles.firstBackup, "OK"], [CHECKER_SITE, roles.checker.providerRef, "OK"]]);
    const { answer, workItem } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.serve_state).toBe("COMPOSED");
    expect(answer!.composed_text.length).toBeGreaterThan(0);
    // Nothing new on what the person reads: no notice of the backup.
    expect(answer!.condition_marks).not.toContain("BACKUP-MODEL-USED");
    expect(answer!.condition_marks).not.toContain("DEFECT");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    // The owner's row: the backup is the round's planned writer, never a money fallback.
    expect(await disclosureOf(result.answerId)).toMatchObject({
      writerPlannedRef: roles.firstBackup, writerServedRef: roles.firstBackup, writerFallback: false,
      checkerPlannedRef: roles.checker.providerRef, checkerServedRef: roles.checker.providerRef, fallbackReason: null, serveStop: null
    });
    // What the team reads: the story's backup line, codes and refs only.
    expect(lines.filter((line) => line.event === STORY_BACKUP_USED)).toEqual([{ runId: debate.runId, step: "ANSWER_WRITER", round: 1,
      callSiteKey: WRITER_SITE, signal: "UNUSABLE", firstModel: roles.writer.providerRef, backupModel: roles.firstBackup,
      kind: "DEBATEAI_SERVE_DISCLOSURE", event: STORY_BACKUP_USED }]);
    // The Owner's AI problems read, on this rotated run: both refused sends ended by the backup, which answered at the same key.
    expect(await problemEndings(debate.runId, WRITER_SITE)).toEqual([[roles.writer.providerRef, "BACKUP"], [roles.writer.providerRef, "BACKUP"]]);
  }, 600_000);

  it("every writer's reply refused: the round ends with nothing to serve and the debate is served with its components, never FAILED", async () => {
    const debate = await harness.admittedRun("answer-backup-no-writer", { panelRefs: PANEL_REFS, depth: 1 });
    const roles = rolesOf(debate);
    const gates = await harness.startGates({}, undefined, (request: GateRequest): GateOverride | null =>
      request.kind === "COMPOSE" ? { content: NOT_A_COMPOSITION } : null);
    const { result, lines } = await disclosureLines(async () => harness.completedRun(await harness.previewRunner(gates, "resend"), debate, gates));
    // The planned writer twice, then each other company in panel order twice; the writer's other company and the checker's never.
    expect((await answerCalls(debate.runId)).map(([key, who]) => [key, who])).toEqual([
      ...Array.from({ length: 2 }, () => [WRITER_SITE, roles.writer.providerRef]),
      ...Array.from({ length: 2 }, () => [WRITER_SITE, roles.firstBackup]),
      ...Array.from({ length: 2 }, () => [WRITER_SITE, roles.secondBackup])]);
    const { answer, workItem } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.terminal).toBe("COMPONENTS_ONLY");
    expect(answer!.condition_marks).toContain("DEFECT");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    expect(await disclosureOf(result.answerId)).toMatchObject({ writerServedRef: null, checkerServedRef: null, serveStop: "NO_ARTIFACT",
      floorReason: "NO_ARTIFACT" });
    expect(lines.filter((line) => line.event === STORY_BACKUP_USED || line.event === STORY_BACKUP_UNAVAILABLE)
      .map((line) => [line.event, line.backupModel ?? null, line.failedModels ?? null])).toEqual([
      [STORY_BACKUP_USED, roles.firstBackup, null],
      [STORY_BACKUP_USED, roles.secondBackup, [roles.firstBackup]],
      [STORY_BACKUP_UNAVAILABLE, null, [roles.firstBackup, roles.secondBackup]]]);
  }, 600_000);
});

describe("a classic debate's answer checker whose verdict stays refused", () => {
  it("a checker of another company than the draft writer's and the checker's checks it, and the debate answers", async () => {
    const debate = await harness.admittedRun("answer-backup-checker", { panelRefs: PANEL_REFS, depth: 1 });
    const roles = rolesOf(debate);
    const gates = await harness.startGates({}, undefined, (request: GateRequest): GateOverride | null =>
      request.kind === "EVALUATOR" && request.model === roles.checker.modelId ? { content: NOT_A_VERDICT } : null);
    const { result, lines } = await disclosureLines(async () => harness.completedRun(await harness.previewRunner(gates, "resend"), debate, gates));
    expect(await answerCalls(debate.runId)).toEqual([
      [WRITER_SITE, roles.writer.providerRef, "OK"],
      [CHECKER_SITE, roles.checker.providerRef, "FAILED"], [CHECKER_SITE, roles.checker.providerRef, "FAILED"],
      [CHECKER_SITE, roles.firstBackup, "OK"]]);
    const { answer, workItem } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.serve_state).toBe("COMPOSED");
    expect(answer!.condition_marks).not.toContain("BACKUP-MODEL-USED");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    expect(await disclosureOf(result.answerId)).toMatchObject({
      writerPlannedRef: roles.writer.providerRef, writerServedRef: roles.writer.providerRef,
      checkerPlannedRef: roles.firstBackup, checkerServedRef: roles.firstBackup, checkerFallback: false, checkerSameAsWriter: false,
      fallbackReason: null, serveStop: null
    });
    expect(lines.filter((line) => line.event === STORY_CHECKER_BACKUP_USED)).toMatchObject([{ step: "ANSWER_CHECKER", round: 1,
      callSiteKey: CHECKER_SITE, signal: "UNUSABLE", firstModel: roles.checker.providerRef, backupModel: roles.firstBackup }]);
    expect(await problemEndings(debate.runId, CHECKER_SITE)).toEqual([[roles.checker.providerRef, "BACKUP"], [roles.checker.providerRef, "BACKUP"]]);
  }, 600_000);

  it("no checker left: the round ends with nothing to serve, as for an answer nobody could check, and the debate is served with its components", async () => {
    const debate = await harness.admittedRun("answer-backup-no-checker", { panelRefs: PANEL_REFS, depth: 1 });
    const roles = rolesOf(debate);
    const gates = await harness.startGates({}, undefined, (request: GateRequest): GateOverride | null =>
      request.kind === "EVALUATOR" ? { content: NOT_A_VERDICT } : null);
    const { result, lines } = await disclosureLines(async () => harness.completedRun(await harness.previewRunner(gates, "resend"), debate, gates));
    // Never the writer's company: the planned checker, then the two other companies.
    expect((await answerCalls(debate.runId)).filter(([key]) => key === CHECKER_SITE).map(([, who]) => who)).toEqual([
      roles.checker.providerRef, roles.checker.providerRef, roles.firstBackup, roles.firstBackup, roles.secondBackup, roles.secondBackup]);
    const { answer, workItem } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.terminal).toBe("COMPONENTS_ONLY");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    expect(await disclosureOf(result.answerId)).toMatchObject({ serveStop: "NO_ARTIFACT", floorReason: "NO_ARTIFACT" });
    expect(lines.at(-1)).toMatchObject({ event: STORY_CHECKER_BACKUP_UNAVAILABLE, reason: "NO_CANDIDATE" });
  }, 600_000);
});

describe("a draft whose only possible checker is of its own company", () => {
  // Two makers, DeepSeek and Haiku: DeepSeek writes and Haiku checks. DeepSeek's answer call is refused by its gate as a model it
  // no longer serves, so DeepSeek sits out the rest of the run and Haiku writes the draft in its place. No AI of another company
  // than Haiku's may check it now, so Haiku, the planned checker, checks it: one call, and the owner's row says the checker was of
  // the writer's company. A checked answer so marked is better than none; it is never used while another company could check.
  it("a two-maker panel whose other maker sat out after Start: the planned checker of the writer's company checks, once, and the owner's row says so", async () => {
    const DEEPSEEK_REF = "preview:deepseek-v4-1-flash-1017";
    const HAIKU_REF = "preview:claude-haiku-5-5";
    const pin = Object.freeze({ ...INCIDENT_PIN, answerWriter: rotationPick(DEEPSEEK_REF), answerChecker: rotationPick(HAIKU_REF),
      storyteller: rotationPick(DEEPSEEK_REF), storyChecker: rotationPick(HAIKU_REF), opener: rotationPick(DEEPSEEK_REF),
      eligibleModelIds: Object.freeze([DEEPSEEK, HAIKU]) });
    const debate = await harness.admittedRun("answer-last-resort-checker", { panelRefs: [DEEPSEEK_REF, HAIKU_REF], pin, depth: 1 });
    const gates = await harness.startGates({}, undefined, (request: GateRequest): GateOverride | null =>
      request.kind === "COMPOSE" && request.model === DEEPSEEK ? { gateRefuses: "MODEL_NOT_ALLOWED" } : null);
    const { result, lines } = await disclosureLines(async () =>
      harness.completedRun(await harness.previewRunner(gates, "resend", { resilience: RUN_RESILIENCE }), debate, gates));
    const calls = await answerCalls(debate.runId);
    expect(calls.filter(([key, , outcome]) => key === WRITER_SITE && outcome === "OK")).toEqual([[WRITER_SITE, HAIKU_REF, "OK"]]);
    // One check, by the planned checker: no AI of another company was eligible, so none was asked.
    expect(calls.filter(([key]) => key === CHECKER_SITE)).toEqual([[CHECKER_SITE, HAIKU_REF, "OK"]]);
    const { answer, workItem } = await harness.servedAnswer(debate, result.answerId);
    expect(answer!.serve_state).toBe("COMPOSED");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    expect(await disclosureOf(result.answerId)).toMatchObject({ writerServedRef: HAIKU_REF, checkerServedRef: HAIKU_REF,
      checkerSameAsWriter: true, serveStop: null });
    expect(lines.filter((line) => line.event === STORY_CHECKER_BACKUP_USED || line.event === STORY_CHECKER_BACKUP_UNAVAILABLE)).toEqual([]);
  }, 600_000);
});

describe("a draft checked, as the last resort, by another model of its writer's company", () => {
  // GLM's two refs and Haiku. GLM's first ref writes, Haiku checks; Haiku's gate refuses it from its first call on, so it sits out
  // the rest of the run. No AI of another company than GLM's may check the draft, so the checker site's own route checks it: its
  // planned checker sits out, and the cheaper maker it moves to is GLM's second ref. Two refs of one company: the owner's row says
  // the checker was not the writer (its rule is one ref) and is written; the disclosure line names both refs and the company.
  it("two refs of one company: the owner's row is written, and the run's disclosure line names both refs and their company", async () => {
    const GLM_A = "preview:fixture-a";
    const GLM_B = "preview:fixture-b";
    const HAIKU_REF = "preview:claude-haiku-5-5";
    const pin = Object.freeze({ ...INCIDENT_PIN, answerWriter: rotationPick(GLM_A), answerChecker: rotationPick(HAIKU_REF),
      storyteller: rotationPick(GLM_A), storyChecker: rotationPick(HAIKU_REF), opener: rotationPick(GLM_A),
      eligibleModelIds: Object.freeze([GLM, HAIKU]) });
    const debate = await harness.admittedRun("answer-last-resort-two-models", { panelRefs: [GLM_A, GLM_B, HAIKU_REF], pin, depth: 1 });
    // A debate script (no model busy) so GLM is answered; Haiku's every call after its claim check is refused by its gate.
    const gates = await harness.startGates({}, { unbilled: [] }, (request: GateRequest): GateOverride | null =>
      request.model === HAIKU && request.kind !== "PROBE" ? { gateRefuses: "MODEL_NOT_ALLOWED" } : null);
    const { result, lines } = await disclosureLines(async () =>
      harness.completedRun(await harness.previewRunner(gates, "resend", { resilience: RUN_RESILIENCE }), debate, gates));
    const calls = await answerCalls(debate.runId);
    expect(calls.filter(([key, , outcome]) => key === WRITER_SITE && outcome === "OK")).toEqual([[WRITER_SITE, GLM_A, "OK"]]);
    expect(calls.filter(([key, , outcome]) => key === CHECKER_SITE && outcome === "OK")).toEqual([[CHECKER_SITE, GLM_B, "OK"]]);
    expect(await disclosureOf(result.answerId)).toMatchObject({ writerServedRef: GLM_A, checkerServedRef: GLM_B, checkerSameAsWriter: false });
    expect(lines.filter((line) => line.event === "ANSWER_CHECKER_SAME_COMPANY")).toMatchObject([{ runId: debate.runId, round: 1,
      callSiteKey: CHECKER_SITE, writerModel: GLM_A, checkerModel: GLM_B, maker: configured(GLM_A).maker }]);
  }, 600_000);
});

describe("a copy lost partway resumes to the same outcome", () => {
  /**
   * Copy 1 runs until `loseAt` says so (that call is still answered; the keep-alive refuses the copy's next call, as a lost claim
   * does); its claim lapses; copy 2 claims the work item and runs to its end.
   */
  async function lostThenResumed(label: string, loseAt: (request: GateRequest, roles: ReturnType<typeof rolesOf>) => boolean) {
    const debate = await harness.admittedRun(label, { panelRefs: PANEL_REFS, depth: 1 });
    const roles = rolesOf(debate);
    const abort = new AbortController();
    const writerSends: string[] = [];
    const gates = await harness.startGates({}, undefined, (request: GateRequest): GateOverride | null => {
      if (request.kind === "COMPOSE") writerSends.push(`${abort.signal.aborted ? "copy 2" : "copy 1"} ${request.model}`);
      if (!abort.signal.aborted && loseAt(request, roles)) abort.abort();
      return request.kind === "COMPOSE" && request.model === roles.writer.modelId ? { content: NOT_A_COMPOSITION } : null;
    });
    const first = await harness.previewRunner(gates, "resend");
    await expect(first.runner.executeWorkItem(debate.workItemId, { executionLimitMs: 3_600_000, signal: abort.signal }))
      .rejects.toMatchObject({ code: "RUNNER_TIME_LIMIT_REACHED" });
    const lostAt = (await answerCalls(debate.runId)).length;
    await database.pool.query(`UPDATE core.work_item SET claim_deadline = clock_timestamp() - interval '1 second' WHERE work_item_id = $1`,
      [debate.workItemId]);
    const result = await harness.completedRun(await harness.previewRunner(gates, "resend"), debate, gates);
    return { debate, roles, result, writerSends, lostAt };
  }

  it("lost right after the planned writer's refusal: the resumed copy asks the planned writer once more, then the same backup writes, and the debate answers", async () => {
    let refusals = 0;
    const run = await lostThenResumed("answer-backup-lost-after-refusal", (request, roles) =>
      request.kind === "COMPOSE" && request.model === roles.writer.modelId && (refusals += 1) === 2);
    const { roles } = run;
    const [writer, backup] = [roles.writer.modelId, PREVIEW_PROVIDER_REF_MODELS[roles.firstBackup]!];
    // Copy 1 sent the planned writer's two refused tries and was lost before its backup was asked. Copy 2 asks the planned writer
    // once more (its call site's allowance has one try left), and its refusal goes to the same backup.
    expect(run.lostAt).toBe(2);
    expect(run.writerSends).toEqual([`copy 1 ${writer}`, `copy 1 ${writer}`, `copy 2 ${writer}`, `copy 2 ${backup}`]);
    const calls = await answerCalls(run.debate.runId);
    expect(calls.filter(([, who]) => who === roles.writer.providerRef).every(([, , outcome]) => outcome === "FAILED")).toBe(true);
    expect(calls.filter(([key, who, outcome]) => key === WRITER_SITE && who === roles.firstBackup && outcome === "OK")).toHaveLength(1);
    const { answer, workItem } = await harness.servedAnswer(run.debate, run.result.answerId);
    expect(answer!.serve_state).toBe("COMPOSED");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    expect(await disclosureOf(run.result.answerId)).toMatchObject({ writerPlannedRef: roles.firstBackup, writerServedRef: roles.firstBackup,
      writerFallback: false, serveStop: null });
  }, 900_000);

  it("lost right after the backup answered: the resumed copy reaches the same backup again, and the debate answers as it would have", async () => {
    const run = await lostThenResumed("answer-backup-lost-after-backup", (request, roles) =>
      request.kind === "COMPOSE" && request.model !== roles.writer.modelId);
    const { roles } = run;
    const [writer, backup] = [roles.writer.modelId, PREVIEW_PROVIDER_REF_MODELS[roles.firstBackup]!];
    // Copy 1: the planned writer twice, then the backup, whose answer was recorded before the copy was lost. Copy 2: the planned
    // writer's last try, then the same backup.
    expect(run.lostAt).toBe(3);
    expect(run.writerSends).toEqual([`copy 1 ${writer}`, `copy 1 ${writer}`, `copy 1 ${backup}`, `copy 2 ${writer}`, `copy 2 ${backup}`]);
    const calls = await answerCalls(run.debate.runId);
    // Copy 2 never hands the round to anyone but the same backup, and its checker checks it.
    expect(new Set(calls.filter(([key, , outcome]) => key === WRITER_SITE && outcome === "OK").map(([, who]) => who))).toEqual(new Set([roles.firstBackup]));
    expect(calls.at(-1)).toEqual([CHECKER_SITE, roles.checker.providerRef, "OK"]);
    const { answer, workItem } = await harness.servedAnswer(run.debate, run.result.answerId);
    expect(answer!.serve_state).toBe("COMPOSED");
    expect(workItem).toEqual({ state: "DONE", terminal_reason: null });
    expect(await disclosureOf(run.result.answerId)).toMatchObject({ writerPlannedRef: roles.firstBackup, writerServedRef: roles.firstBackup,
      writerFallback: false, serveStop: null });
  }, 900_000);
});
