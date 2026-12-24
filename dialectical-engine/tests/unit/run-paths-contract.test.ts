/**
 * V4 start step, Task 57a (spec 2026-11-03 §2 items 7 and 8; items wait-d1, journey-f1, wait-f16): the run read's path progress and
 * the carry-on part. While a path debate runs, each path shows one step line and at most 6 quiet dots, then its findings once its own
 * checks are done; the carry-on line says which part is running. The server sends both, so they are the same after a reload and on
 * another device. Every new member is optional and rides only a path debate: an R22 run read and answer keep their bytes. Made-up words.
 */
import { describe, expect, it } from "vitest";
import {
  AnswerSchema, CARRY_ON_PARTS, RUN_ANSWER_STEPS, RUN_PATH_LIMITS, RUN_PATH_POINT_STATES, RUN_PATH_STEPS, RunPathFindingSchema, RunPathProgressSchema,
  RunProjectionSchema
} from "@debateai/contract";
import { branchFixture, branchesFixture } from "../support/branchesFixture.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const RUN = { run_ref: "11111111-1111-4111-8111-111111111111", question_line: "Should Romania build new nuclear plants?", state: "RUNNING",
  terminal_reason: null, hold_until: null };
const FINDING = { node_ref: "n-3", text: "Storage adds about a third to the cost.", trust: "SURE_FOR_CASE" };
const PROGRESS = [
  { path_id: "b1", step: "FINDING_SOURCES", points: [], findings: [] },
  { path_id: "b2", step: "ARGUING", points: ["PUT_FORWARD", "BEING_CHECKED", "CHECKED"], findings: [] },
  { path_id: "b3", step: null, points: [], findings: [FINDING] }
];
const looking = (order: number) => branchFixture(order, { state: "LOOKING", outcome: null });
/** b1 and b2 still being looked into, b3 argued with its outcome. */
const BRANCHES = branchesFixture([looking(1), looking(2), branchFixture(3)]);
const TICKED = branchesFixture([looking(1), looking(2), branchFixture(3)], { carry_on_to_report: true });

type Parser = { safeParse(value: unknown): { success: true } | { success: false; error: { issues: readonly { message: string }[] } } };
const messagesOf = (schema: Parser, value: unknown): readonly string[] => {
  const parsed = schema.safeParse(value);
  return parsed.success ? ["accepted"] : parsed.error.issues.map((issue) => issue.message);
};

describe("each path's progress", () => {
  it("names the limits, the steps, the dots' states and the carry-on parts", () => {
    expect(Object.isFrozen(RUN_PATH_LIMITS)).toBe(true);
    expect(RUN_PATH_LIMITS).toEqual({ pointsShownMax: 6, findingsMax: 40, nodeRefMaxChars: 160 });
    expect(RUN_PATH_STEPS).toEqual(["FINDING_SOURCES", "ARGUING", "CHECKING"]);
    expect(RUN_PATH_POINT_STATES).toEqual(["PUT_FORWARD", "BEING_CHECKED", "CHECKED"]);
    expect(CARRY_ON_PARTS).toEqual(["ANSWER", "DIGS", "REPORT"]);
    expect(RUN_ANSWER_STEPS).toEqual(["WRITING", "CHECKING"]);
  });

  it("is accepted beside three paths: two being looked into, one argued with its outcome", () => {
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: BRANCHES, path_progress: PROGRESS })).toEqual(["accepted"]);
    for (const entry of PROGRESS) expect(messagesOf(RunPathProgressSchema, entry)).toEqual(["accepted"]);
  });

  it("lists last, on a finished path only, the points its writer's own company agreed with: their words, no trust word; absent when there is none", () => {
    const agreed = { node_ref: "n-4", text: "Grid upgrades come on top of the plant." };
    const finished = { path_id: "b3", step: null, points: [], findings: [FINDING] };
    expect(RunPathProgressSchema.parse({ ...finished, same_company_agreed: [agreed] })).toEqual({ ...finished, same_company_agreed: [agreed] });
    expect(RunPathProgressSchema.safeParse({ ...finished, findings: [], same_company_agreed: [agreed] }).success).toBe(true);
    for (const bad of [{ same_company_agreed: [] }, { same_company_agreed: [{ ...agreed, trust: "SURE" }] }, { same_company_agreed: [agreed], step: "CHECKING" },
      { same_company_agreed: [agreed], findings: [], points: ["CHECKED"] }]) {
      expect(RunPathProgressSchema.safeParse({ ...finished, ...bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("refuses 7 dots and 41 findings", () => {
    const dots = RunPathProgressSchema.safeParse({ path_id: "b2", step: "ARGUING", points: Array(7).fill("PUT_FORWARD"), findings: [] });
    expect(dots.success).toBe(false);
    expect(dots.error?.issues.map((issue) => [issue.code, issue.path.join(".")])).toEqual([["too_big", "points"]]);
    const findings = RunPathProgressSchema.safeParse({ path_id: "b3", step: null, points: [],
      findings: Array.from({ length: 41 }, (_, index) => ({ ...FINDING, node_ref: `n-${index}` })) });
    expect(findings.success).toBe(false);
    expect(findings.error?.issues.map((issue) => [issue.code, issue.path.join(".")])).toEqual([["too_big", "findings"]]);
    expect(RunPathProgressSchema.safeParse({ path_id: "b2", step: "ARGUING", points: Array(6).fill("CHECKED"), findings: [] }).success).toBe(true);
    expect(RunPathProgressSchema.safeParse({ path_id: "b3", step: null, points: [],
      findings: Array.from({ length: 40 }, (_, index) => ({ ...FINDING, node_ref: `n-${index}` })) }).success).toBe(true);
  });

  it("refuses a step beside findings, and findings and points together", () => {
    expect(messagesOf(RunPathProgressSchema, { path_id: "b3", step: "CHECKING", points: [], findings: [FINDING] }))
      .toEqual(["a path still at work shows no findings"]);
    expect(messagesOf(RunPathProgressSchema, { path_id: "b3", step: null, points: ["CHECKED"], findings: [FINDING] }))
      .toEqual(["a path shows its findings or its points, never both"]);
  });

  it("holds a finding as the answer serves the point: its node, its words and its trust word, nothing else", () => {
    expect(RunPathFindingSchema.safeParse({ ...FINDING, node_ref: "n".repeat(160) }).success).toBe(true);
    expect(RunPathFindingSchema.safeParse({ ...FINDING, node_ref: "n".repeat(161) }).success).toBe(false);
    expect(RunPathFindingSchema.safeParse({ ...FINDING, node_ref: "" }).success).toBe(false);
    expect(RunPathFindingSchema.safeParse({ ...FINDING, text: "" }).success).toBe(false);
    expect(RunPathFindingSchema.safeParse({ ...FINDING, trust: "MAYBE" }).success).toBe(false);
    expect(RunPathFindingSchema.safeParse({ ...FINDING, score: 3 }).success).toBe(false);
    expect(RunPathProgressSchema.safeParse({ ...PROGRESS[0], path_id: "b9" }).success).toBe(false);
    expect(RunPathProgressSchema.safeParse({ ...PROGRESS[0], step: "WRITING" }).success).toBe(false);
    expect(RunPathProgressSchema.safeParse({ ...PROGRESS[0], points: ["UNCHECKED"] }).success).toBe(false);
    expect(RunPathProgressSchema.safeParse({ ...PROGRESS[0], extra: true }).success).toBe(false);
  });
});

describe("the run read's progress and paths", () => {
  it("shows no progress beside paths while the paths are still being chosen, and none without paths is accepted", () => {
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: BRANCHES, path_progress: [] }))
      .toContain("a path debate still choosing its paths has none to show");
    expect(messagesOf(RunProjectionSchema, { ...RUN, path_progress: [] })).toEqual(["accepted"]);
  });

  it("names the same paths in the same order", () => {
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: BRANCHES, path_progress: PROGRESS.slice(0, 2) }))
      .toEqual(["the paths and their progress name the same paths"]);
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: BRANCHES, path_progress: [PROGRESS[1], PROGRESS[0], PROGRESS[2]] }))
      .toEqual(["the paths and their progress name the same paths"]);
  });

  it("holds at most 8 paths' progress", () => {
    const nine = Array.from({ length: 9 }, () => PROGRESS[0]);
    expect(RunProjectionSchema.safeParse({ ...RUN, path_progress: nine }).success).toBe(false);
  });

  it("comes last, after the paths (Task 57c's quota_used of a failed run after it, then Task 57f's continuable and Task 57m's keeps_failing)", () => {
    // 0243: what the debate was expected to take, and what a running one used so far, after a finished run's share. 0257: the person's
    // "Email me when it has finished" tick (`finished_mail`) rides beside `keeps_failing`, so it follows it. 0261: `ended`, which replaces
    // both once the team ended the debate, follows them.
    // Finding 24: when a running one is usually ready (`ready_by`) is last. Whether only AIs from one company take part (`one_company`)
    // follows the paths' members, the end game's `answer_step` the last of them; that it takes part with a single model follows it.
    expect(Object.keys(RunProjectionSchema.shape).slice(-16))
      .toEqual(["branches", "path_progress", "carry_on_part", "answer_step", "one_company", "single_model", "quota_used", "continuable", "keeps_failing", "finished_mail", "ended",
        "quota_share_basis_points", "quota_expected", "quota_so_far_basis_points", "quota_own_work_basis_points", "ready_by"]);
  });
});

describe("the carry-on part", () => {
  it("rides only a path debate whose box is ticked", () => {
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: TICKED, carry_on_part: "ANSWER" }))
      .toEqual(["only a path debate carries the carry-on part"]);
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: BRANCHES, path_progress: PROGRESS, carry_on_part: "ANSWER" }))
      .toEqual(["the carry-on part needs the box ticked"]);
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: TICKED, path_progress: PROGRESS, carry_on_part: "ANSWER" })).toEqual(["accepted"]);
    expect(RunProjectionSchema.safeParse({ ...RUN, branches: TICKED, path_progress: PROGRESS, carry_on_part: "STORY" }).success).toBe(false);
  });

  it("rides the answer only when its paths say the box is ticked", () => {
    const answer = buildFairShapedAnswer();
    expect(messagesOf(AnswerSchema, { ...answer, branches: branchesFixture(3), carry_on_part: "DIGS" }))
      .toEqual(["the carry-on part needs the box ticked"]);
    expect(messagesOf(AnswerSchema, { ...answer, carry_on_part: "DIGS" })).toEqual(["the carry-on part needs the box ticked"]);
    expect(messagesOf(AnswerSchema, { ...answer, branches: branchesFixture(3, { carry_on_to_report: true }), carry_on_part: "DIGS" }))
      .toEqual(["accepted"]);
    // The end game, and the advice line right after it, come after them, last.
    expect(Object.keys(AnswerSchema.shape).slice(-4)).toEqual(["branches", "carry_on_part", "end_game", "advice_line"]);
  });
});

describe("the end game's members (stage 1)", () => {
  const DONE = branchesFixture(3);
  const DONE_PROGRESS = PROGRESS.map((entry) => ({ ...entry, step: null, points: [], findings: [] }));

  it("the answer's step rides only a debate that still runs and whose paths are all done", () => {
    for (const step of RUN_ANSWER_STEPS) {
      expect(messagesOf(RunProjectionSchema, { ...RUN, branches: DONE, path_progress: DONE_PROGRESS, answer_step: step })).toEqual(["accepted"]);
    }
    const refused = ["only a debate that still runs, its paths done, says its answer is written or checked"];
    expect(messagesOf(RunProjectionSchema, { ...RUN, answer_step: "WRITING" })).toEqual(refused);
    expect(messagesOf(RunProjectionSchema, { ...RUN, branches: BRANCHES, path_progress: PROGRESS, answer_step: "WRITING" })).toEqual(refused);
    expect(messagesOf(RunProjectionSchema, { ...RUN, state: "SETTLED", branches: DONE, path_progress: DONE_PROGRESS, answer_step: "CHECKING" })).toEqual(refused);
    expect(messagesOf(RunProjectionSchema, { ...RUN, state: "FAILED", terminal_reason: "X", branches: DONE, path_progress: DONE_PROGRESS, answer_step: "CHECKING" }))
      .toEqual(refused);
    expect(RunProjectionSchema.safeParse({ ...RUN, branches: DONE, path_progress: DONE_PROGRESS, answer_step: null }).success).toBe(false);
  });

  it("a single model is named only by a one-company debate whose answer is being checked", () => {
    const checking = { ...RUN, branches: DONE, path_progress: DONE_PROGRESS, answer_step: "CHECKING", one_company: true, single_model: true };
    expect(messagesOf(RunProjectionSchema, checking)).toEqual(["accepted"]);
    const refused = ["only a one-company debate whose answer is being checked says that one model takes part"];
    const { one_company: _company, ...several } = checking;
    expect(messagesOf(RunProjectionSchema, several)).toEqual(refused);
    expect(messagesOf(RunProjectionSchema, { ...checking, answer_step: "WRITING" })).toEqual(refused);
    expect(RunProjectionSchema.safeParse({ ...checking, single_model: false }).success).toBe(false);
  });

  it("the advice line is said or absent, never false or null", () => {
    const answer = buildFairShapedAnswer();
    expect(messagesOf(AnswerSchema, { ...answer, advice_line: true })).toEqual(["accepted"]);
    for (const wrong of [false, null]) expect(AnswerSchema.safeParse({ ...answer, advice_line: wrong }).success).toBe(false);
  });
});

/**
 * V4 start step, Task 57b (owner, 4 Nov, card "Carry-on", "Show it from the start"; wait-f16, wait-d1): a debate whose box is ticked
 * shows the carry-on line from the first second. While the AIs are still choosing its paths ("Just answer it", or a list that could not
 * be made) the run read has no paths of its own to show the box, so the server sends the part only for an ask whose box is ticked, and
 * before the paths are named that part is the answer.
 */
describe("the carry-on part while the paths are being chosen (Task 57b)", () => {
  it("rides a ticked debate still choosing its paths: the answer, beside no progress and no paths", () => {
    expect(messagesOf(RunProjectionSchema, { ...RUN, path_progress: [], carry_on_part: "ANSWER" })).toEqual(["accepted"]);
    expect(messagesOf(RunProjectionSchema, { ...RUN, state: "WAITING", waits_until: "2026-11-04T10:00:00.000Z", waits_for: null,
      path_progress: [], carry_on_part: "ANSWER" })).toEqual(["accepted"]);
  });

  it("before its paths are named, only the answer", () => {
    for (const part of ["DIGS", "REPORT"]) {
      expect(messagesOf(RunProjectionSchema, { ...RUN, path_progress: [], carry_on_part: part }))
        .toEqual(["before its paths are named, a carry-on debate is on its answer"]);
    }
    expect(messagesOf(RunProjectionSchema, { ...RUN, path_progress: PROGRESS, carry_on_part: "ANSWER" }))
      .toEqual(["before its paths are named, a carry-on debate is on its answer"]);
  });

  it("a part without progress is one refusal", () => {
    expect(messagesOf(RunProjectionSchema, { ...RUN, carry_on_part: "ANSWER" })).toEqual(["only a path debate carries the carry-on part"]);
  });
});

describe("R22's run reads and answers", () => {
  it("an R22 answer with its purpose lines parses unchanged and carries no carry-on part", () => {
    const answer = { ...buildFairShapedAnswer(), purpose_lines: { answers: [{ question: "Where?", answer: "Romania." }] } };
    const parsed = AnswerSchema.parse(answer);
    expect(parsed).toEqual(answer);
    expect(JSON.stringify(parsed)).toBe(JSON.stringify(answer));
    expect(Object.hasOwn(parsed, "carry_on_part")).toBe(false);
  });

  it("an R22 run read parses unchanged with none of the new keys", () => {
    for (const run of [RUN, { ...RUN, state: "WAITING", waits_until: "2026-11-04T10:00:00.000Z", waits_for: null }]) {
      const parsed = RunProjectionSchema.parse(run);
      expect(JSON.stringify(parsed)).toBe(JSON.stringify(run));
      expect(["path_progress", "carry_on_part"].filter((key) => Object.hasOwn(parsed, key))).toEqual([]);
    }
  });
});
