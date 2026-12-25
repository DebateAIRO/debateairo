// tests/unit/ai-problems.test.ts
// The Owner's AI problems page, without a database: each call site's step in plain words (the cost read-out's one mapping), the
// database's lines added together by step, AI and kind, the rates, how the problems ended, the worst lines first, the newest sends,
// and the answer held to the page's contract. Data is made up.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AI_PROBLEM_LINES_SHOWN, AI_PROBLEM_NO_CALL_SITE, AI_RESCUED_CODES_SHOWN, COST_STEP_NAMES, COST_STEP_WORDS, aiProblemStepOf, buildAiProblemsPage,
  type AiProblemsLineAnswer, type AiProblemsRowAnswer, type AiProblemsSpanAnswer, type AiRescuedAnswer
} from "@debateai/budget";
import * as contract from "@debateai/contract";
import { backupCheckerCallSiteKey } from "@debateai/kernel";

const ROOT = "d1000000-0000-4000-8000-000000000001";
const DIG = "d2000000-0000-4000-8000-000000000002";
const PAGE = "d3000000-0000-4000-8000-000000000003";
const REPLY = "d4000000-0000-4000-8000-000000000004";
const GLM = "preview:glm-test";
const DEEPSEEK = "preview:deepseek-test";
const QWEN = "preview:qwen-test";

/** The call-site keys tests/unit/backup-checker-keys.test.ts lists: every first checker's key, and the writers' and other calls' keys. */
function backupCheckerTestKeys(): Readonly<{ checkers: readonly string[]; others: readonly string[] }> {
  const source = readFileSync(resolve(import.meta.dirname, "backup-checker-keys.test.ts"), "utf8");
  const listOf = (name: string): string[] => {
    const start = source.indexOf(`const ${name}`);
    const body = source.slice(start, source.indexOf("]);", start));
    return [...body.matchAll(/key: "([^"]+)"/gu)].map((match) => match[1]!);
  };
  return { checkers: listOf("CHECKER_SITES"), others: listOf("OTHER_SITES") };
}

function line(overrides: Partial<AiProblemsLineAnswer> & Pick<AiProblemsLineAnswer, "site" | "model" | "kind">): AiProblemsLineAnswer {
  return { times: 1, asked_again: 0, repaired: 0, backup: 0, not_answered: 1, unknown: 0, backup_sends: 0, charge_micros: 11, levels: ["high"],
    limit_max: null, peak: null, issues: [], unrecorded: 0, ...overrides };
}

function row(overrides: Partial<AiProblemsRowAnswer> = {}): AiProblemsRowAnswer {
  return { at: "2026-12-07T21:30:00.000+00:00", run_id: ROOT, root_run_id: ROOT, started_at: "2026-12-07T20:00:00+00:00", plan_tier: "premium",
    publication_ref: null, site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, level: "high", kind: "FORM_REFUSED", backup: false,
    issues: ["too_big@problem"], input_tokens: 15_400, output_tokens: 2_200, thinking_tokens: 2_048, limit: 32_768, charge_micros: 33,
    ended: "NOT_ANSWERED", reply_ref: REPLY, ...overrides };
}

const NO_TASKS = { reports: { count: 0, newest: [] }, stories: { count: 0, newest: [] }, debates: { count: 0, newest: [] } };

function answer(overrides: Partial<AiProblemsSpanAnswer> = {}): AiProblemsSpanAnswer {
  return { from: "2026-12-01", to: "2026-12-07", sends: 40, problems: 9, calls: [], lines: [], rescued: [], latest: [], tasks: NO_TASKS, ...overrides };
}

describe("a call site's step in plain words", () => {
  it("every key the backup checker's test lists, and each first checker's backup twin, has its step's words", () => {
    const { checkers, others } = backupCheckerTestKeys();
    expect(checkers.length).toBeGreaterThan(10);
    expect(others.length).toBeGreaterThan(15);
    for (const key of [...checkers, ...checkers.map(backupCheckerCallSiteKey), ...others]) {
      const { step, name, words } = aiProblemStepOf(key);
      expect(words, `${key} -> ${step}`).toEqual(expect.any(String));
      expect(words, key).toBe(COST_STEP_WORDS[step]);
      // The backup twin keeps its step's short name too: the tab marks a backup in its own column.
      expect(name, key).toBe(COST_STEP_NAMES[step]);
    }
  });

  it("names a backup checker's step, a seat's step and a repair by the same family as the cost read-out", () => {
    expect(aiProblemStepOf("INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP")).toEqual({ step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check",
      words: "the final report: checking its answer" });
    expect(aiProblemStepOf("STORY:CHECKER:4")).toEqual({ step: "STORY:CHECKER", name: "Story: check", words: "checking the story" });
    expect(aiProblemStepOf("JUDGE:root:0:seat:runnerUp")).toEqual({ step: "JUDGE:root", name: "Debate: positions", words: "writing the positions" });
    expect(aiProblemStepOf("PATH_REWRITE:CHECKER:#")).toEqual({ step: "PATH_REWRITE:CHECKER", name: "Dig: rewrite check", words: "a dig: checking the rewrite" });
    expect(aiProblemStepOf("WEB:read1:0:3")).toEqual({ step: "WEB:read1", name: "Web: reader 1", words: "reading the pages found (reader 1)" });
    expect(aiProblemStepOf("REPAIR:STRUCTURE:STORY:CHECKER:1").step).toBe("REPAIR:STRUCTURE");
  });

  it("keeps a step it has no words for as its family's code, never drops it", () => {
    expect(aiProblemStepOf("NEW_STEP:THING:7")).toEqual({ step: "NEW_STEP:THING", name: null, words: null });
    expect(aiProblemStepOf("ODD")).toEqual({ step: "ODD", name: null, words: null });
    expect(aiProblemStepOf("")).toEqual({ step: AI_PROBLEM_NO_CALL_SITE, name: null, words: null });
  });
});

describe("the page's lines", () => {
  it("adds the call sites of one step together by AI and kind, with the step's sends by that AI as the rate's whole", () => {
    const page = buildAiProblemsPage(answer({
      calls: [
        { site: "STORY:CHECKER:1", model: GLM, sends: 5 }, { site: "STORY:CHECKER:2", model: GLM, sends: 2 },
        { site: "STORY:CHECKER:1:BACKUP", model: DEEPSEEK, sends: 3 }, { site: "STORY:CHECKER:1", model: DEEPSEEK, sends: 1 }
      ],
      lines: [
        line({ site: "STORY:CHECKER:1", model: GLM, kind: "CUT_OFF", times: 2, not_answered: 1, backup: 1, limit_max: 8_192,
          peak: { thinking_tokens: 4_096, limit: 8_192 }, levels: ["high"], charge_micros: 22 }),
        line({ site: "STORY:CHECKER:2", model: GLM, kind: "CUT_OFF", times: 1, not_answered: 0, asked_again: 1, limit_max: 16_384,
          peak: { thinking_tokens: 6_000, limit: 16_384 }, levels: ["low"], charge_micros: 11 }),
        line({ site: "STORY:CHECKER:1:BACKUP", model: DEEPSEEK, kind: "BACKUP_ASKED", times: 2, not_answered: 0, backup: 2, backup_sends: 2, levels: [] })
      ]
    }), 7);
    expect(page.lines).toHaveLength(2);
    expect(page.lines[0]).toEqual({
      step: "STORY:CHECKER", name: "Story: check", words: "checking the story", model: GLM, kind: "CUT_OFF", levels: ["high", "low"], count: 3, sends: 7,
      ended: { asked_again: 1, repaired: 0, backup: 1, not_answered: 1, unknown: 0 }, backup_sends: 0, charge_micros: 33,
      // The largest limit asked; the cut-off whose thinking took the largest share of its limit (4,096 of 8,192 over 6,000 of 16,384).
      cut_off: { limit: 16_384, most_thinking: { thinking_tokens: 4_096, limit: 8_192 } }, refused: null
    });
    expect(page.lines[1]).toMatchObject({ step: "STORY:CHECKER", model: DEEPSEEK, kind: "BACKUP_ASKED", count: 2, sends: 4, backup_sends: 2,
      ended: { backup: 2, not_answered: 0 }, cut_off: null, refused: null, levels: [] });
    expect(page.lines_total).toBe(2);
  });

  it("puts the worst first: the most never answered, then the most problems, then the most money", () => {
    const page = buildAiProblemsPage(answer({ lines: [
      line({ site: "WEB:read1:0:1", model: QWEN, kind: "NO_ANSWER", times: 9, not_answered: 0, asked_again: 9, charge_micros: 0 }),
      line({ site: "PANEL:root:provider:x", model: GLM, kind: "FORM_REFUSED", times: 2, not_answered: 2, charge_micros: 55 }),
      line({ site: "JUDGE:review:#", model: GLM, kind: "NO_ANSWER", times: 4, not_answered: 2, charge_micros: 11 }),
      line({ site: "WEB:pick:0", model: QWEN, kind: "CUT_OFF", times: 9, not_answered: 0, asked_again: 9, charge_micros: 99 })
    ] }), 7);
    expect(page.lines.map((entry) => [entry.step, entry.kind])).toEqual([
      ["JUDGE:review", "NO_ANSWER"], ["PANEL", "FORM_REFUSED"], ["WEB:pick", "CUT_OFF"], ["WEB:read1", "NO_ANSWER"]]);
  });

  it("at a step it has no words for, a send nothing later answered is not known to have ended so", () => {
    const page = buildAiProblemsPage(answer({ lines: [line({ site: "NEW_STEP:THING:1", model: QWEN, kind: "NO_ANSWER", times: 3, not_answered: 2, asked_again: 1 })],
      latest: [row({ site: "NEW_STEP:THING:1", kind: "NO_ANSWER", ended: "NOT_ANSWERED", issues: null })] }), 7);
    expect(page.lines[0]).toMatchObject({ step: "NEW_STEP:THING", words: null, ended: { asked_again: 1, not_answered: 0, unknown: 2 } });
    expect(page.latest[0]).toMatchObject({ step: "NEW_STEP:THING", words: null, ended: "UNKNOWN" });
  });

  it("a refused step's rules: added up across its call sites, read as the ledger reads them, the five most frequent, and how many have none on record", () => {
    const page = buildAiProblemsPage(answer({ lines: [
      line({ site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, kind: "FORM_REFUSED", times: 5, not_answered: 5, unrecorded: 1, issues: [
        { entry: "too_big@problem", times: 2 }, { entry: "invalid_type@satisfied", times: 1 }, { entry: "a word or two", times: 9 },
        { entry: "custom@?.0", times: 1 }, { entry: "PARSE_FAILED", times: 1 }] }),
      line({ site: "INVESTIGATION_REPORT:ANSWER_CHECK:2", model: GLM, kind: "FORM_REFUSED", times: 3, not_answered: 3, unrecorded: 2, issues: [
        { entry: "too_big@problem", times: 2 }, { entry: "TEXT_NOT_IN_QUESTION_LANGUAGE@problem", times: 1 }, { entry: "unrecognized_keys", times: 1 }] })
    ] }), 7);
    expect(page.lines).toHaveLength(1);
    expect(page.lines[0]!.refused).toEqual({ unrecorded: 3, issues: [
      { code: "too_big", path: "problem", count: 4 },
      { code: "PARSE_FAILED", path: null, count: 1 },
      { code: "TEXT_NOT_IN_QUESTION_LANGUAGE", path: "problem", count: 1 },
      { code: "custom", path: "?.0", count: 1 },
      { code: "invalid_type", path: "satisfied", count: 1 }
    ] });
    expect(JSON.stringify(page)).not.toContain("a word or two");
  });

  it("shows at most the worst lines the contract allows, and says how many there were", () => {
    const many = Array.from({ length: AI_PROBLEM_LINES_SHOWN + 5 }, (_, at) => line({ site: `STEP_${String(at)}:X:1`, model: QWEN, kind: "NO_ANSWER" }));
    const page = buildAiProblemsPage(answer({ lines: many }), 30);
    expect(page.lines).toHaveLength(AI_PROBLEM_LINES_SHOWN);
    expect(page.lines_total).toBe(AI_PROBLEM_LINES_SHOWN + 5);
    expect(contract.AiProblemsPageSchema.safeParse(page).success).toBe(true);
  });

  it("refuses an answer it cannot read: an unknown kind or ending, a count that is not a whole number", () => {
    const invalid = { code: "AI_PROBLEMS_ANSWER_INVALID" };
    expect(() => buildAiProblemsPage(answer({ lines: [line({ site: "STORY:CHECKER:1", model: GLM, kind: "LOST" })] }), 7)).toThrow(expect.objectContaining(invalid));
    expect(() => buildAiProblemsPage(answer({ lines: [line({ site: "STORY:CHECKER:1", model: GLM, kind: "CUT_OFF", times: -1 })] }), 7)).toThrow(expect.objectContaining(invalid));
    expect(() => buildAiProblemsPage(answer({ latest: [row({ ended: "MAYBE" })] }), 7)).toThrow(expect.objectContaining(invalid));
    expect(() => buildAiProblemsPage(answer({ sends: 1.5 }), 7)).toThrow(expect.objectContaining(invalid));
  });
});

describe("the replies the site put right", () => {
  const rescued = (overrides: Partial<AiRescuedAnswer> = {}): AiRescuedAnswer =>
    ({ site: "ENDGAME:ATTACK:1", model: GLM, times: 1, levels: ["high"], issues: [{ entry: "LINE_COPY_MATCHED", times: 1 }], ...overrides });

  it("one line for a step and an AI, the call sites added together, the most first, with the step's sends as the rate's whole; none is a problem", () => {
    const page = buildAiProblemsPage(answer({
      calls: [{ site: "ENDGAME:ATTACK:1", model: GLM, sends: 5 }, { site: "ENDGAME:ATTACK:2", model: GLM, sends: 2 }, { site: "STORY:CHECKER:1", model: QWEN, sends: 9 }],
      rescued: [
        rescued({ site: "STORY:CHECKER:1", model: QWEN, issues: [{ entry: "INNER_QUOTE", times: 1 }], levels: [] }),
        rescued({ times: 2, issues: [{ entry: "LINE_COPY_MATCHED", times: 1 }, { entry: "MARK_IN_TEXT_TOLD", times: 2 }] }),
        rescued({ site: "ENDGAME:ATTACK:2", levels: ["low", "high"] })
      ]
    }), 7);
    expect(page.rescued.map(({ step, model, kind, count, sends, levels, issues }) => [step, model, kind, count, sends, levels, issues])).toEqual([
      ["ENDGAME:ATTACK", GLM, "RESCUED", 3, 7, ["high", "low"], [{ code: "LINE_COPY_MATCHED", count: 2 }, { code: "MARK_IN_TEXT_TOLD", count: 2 }]],
      ["STORY:CHECKER", QWEN, "RESCUED", 1, 9, [], [{ code: "INNER_QUOTE", count: 1 }]]
    ]);
    expect(page.rescued[0]).toMatchObject({ name: COST_STEP_NAMES["ENDGAME:ATTACK"], words: COST_STEP_WORDS["ENDGAME:ATTACK"] });
    expect(page.rescued[0]!.name).toEqual(expect.any(String));
    expect([page.problems, page.lines, page.lines_total]).toEqual([9, [], 0]);
    expect(contract.AiProblemsPageSchema.parse(page)).toEqual(page);
  });

  it("the most frequent codes and the most lines the contract allows; a count that is no whole number is refused", () => {
    const codes = Array.from({ length: AI_RESCUED_CODES_SHOWN + 3 }, (_, at) => ({ entry: `CODE_${String.fromCharCode(65 + at)}`, times: at + 1 }));
    const page = buildAiProblemsPage(answer({ rescued: [rescued({ times: 20, issues: codes }),
      ...Array.from({ length: AI_PROBLEM_LINES_SHOWN }, (_, at) => rescued({ model: `preview:test-${String(at)}` }))] }), 7);
    expect(page.rescued).toHaveLength(AI_PROBLEM_LINES_SHOWN);
    expect(page.rescued[0]!.issues.map(({ count }) => count)).toEqual(codes.map(({ times }) => times).reverse().slice(0, AI_RESCUED_CODES_SHOWN));
    expect(() => contract.AiProblemsPageSchema.parse(page)).not.toThrow();
    for (const times of [-1, 1.5, "2" as unknown as number]) expect(() => buildAiProblemsPage(answer({ rescued: [rescued({ times })] }), 7), String(times)).toThrow();
  });

  it("the contract takes the page of a server of the release before, and a code only, never words", () => {
    const { rescued: _none, ...earlier } = answer();
    expect(buildAiProblemsPage(earlier, 7)).toEqual(buildAiProblemsPage(answer(), 7));
    const { rescued: _rescued, ...before } = buildAiProblemsPage(answer(), 7);
    expect(contract.AiProblemsPageSchema.parse(before)).toEqual(before);
    const page = buildAiProblemsPage(answer({ rescued: [rescued()] }), 7);
    expect(() => contract.AiProblemsPageSchema.parse({ ...page, rescued: [{ ...page.rescued[0]!, issues: [{ code: "the words of a reply", count: 1 }] }] })).toThrow();
  });
});

describe("the newest problem sends", () => {
  it("each with its step in words, its rules as the ledger reads them, and a long or empty site left out", () => {
    const page = buildAiProblemsPage(answer({ latest: [
      row(),
      row({ site: "PATH_REWRITE:WRITER:1", run_id: DIG, root_run_id: ROOT, kind: "CUT_OFF", issues: null, ended: "BACKUP", reply_ref: null }),
      row({ site: `PANEL:${"x".repeat(500)}`, issues: ["not a rule"], kind: "FORM_REFUSED", publication_ref: PAGE }),
      row({ site: "", run_id: null, root_run_id: null, started_at: null, plan_tier: null, kind: "NO_ANSWER", issues: null, ended: "UNKNOWN",
        input_tokens: null, output_tokens: null, thinking_tokens: null, limit: null, charge_micros: null, reply_ref: null })
    ] }), 7);
    expect(page.latest[0]).toEqual({ ...row(), step: "INVESTIGATION_REPORT:ANSWER_CHECK", name: "Report: answer check", words: "the final report: checking its answer",
      issues: [{ code: "too_big", path: "problem" }] });
    expect(page.latest[1]).toMatchObject({ step: "PATH_REWRITE:WRITER", run_id: DIG, root_run_id: ROOT, kind: "CUT_OFF", ended: "BACKUP", issues: null });
    expect(page.latest[2]).toMatchObject({ step: "PANEL", site: null, issues: null, publication_ref: PAGE });
    expect(page.latest[3]).toMatchObject({ step: AI_PROBLEM_NO_CALL_SITE, site: null, run_id: null, ended: "UNKNOWN" });
    expect(contract.AiProblemsPageSchema.parse(page).latest).toHaveLength(4);
  });
});

describe("the page's contract", () => {
  it("asks for today, the last 7 or the last 30 days, 7 when none is named, and nothing else", () => {
    expect(contract.AiProblemsQuerySchema.parse({})).toEqual({ days: 7 });
    for (const days of ["1", "7", "30"]) expect(contract.AiProblemsQuerySchema.parse({ days })).toEqual({ days: Number(days) });
    for (const query of [{ days: "0" }, { days: "14" }, { days: "31" }, { days: "x" }, { days: "7.5" }, { days: "7", limit: "5" }]) {
      expect(contract.AiProblemsQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(false);
    }
  });

  it("an arranged answer fits; a field the contract does not name, a reply's words in a rule, a bad id or a reason in words does not", () => {
    const tasks = {
      reports: { count: 1, newest: [{ report_id: REPLY, root_run_id: ROOT, version: 2, failure_code: "STORY_CHECK_UNAVAILABLE", at: "2026-12-07T21:00:00+00:00" }] },
      stories: { count: 1, newest: [{ story_id: PAGE, run_id: ROOT, failure_code: "STORY_CHECK_UNAVAILABLE", at: "2026-12-07T21:00:00+00:00" }] },
      debates: { count: 1, newest: [{ work_item_id: DIG, run_id: ROOT, reason: "RUNNER_EXECUTION_FAILED:PROVIDER", started_at: "2026-12-07T20:00:00+00:00" }] }
    };
    const page = buildAiProblemsPage(answer({ calls: [{ site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, sends: 7 }],
      lines: [line({ site: "INVESTIGATION_REPORT:ANSWER_CHECK:1", model: GLM, kind: "FORM_REFUSED", times: 3, issues: [{ entry: "too_big@problem", times: 3 }] })],
      latest: [row()], tasks }), 7);
    const parsed = contract.AiProblemsPageSchema.parse(page);
    expect(parsed.lines[0]).toMatchObject({ count: 3, sends: 7, refused: { issues: [{ code: "too_big", path: "problem", count: 3 }], unrecorded: 0 } });
    const refused = (value: unknown) => expect(contract.AiProblemsPageSchema.safeParse(value).success).toBe(false);
    refused({ ...page, raw_text: "words" });
    refused({ ...page, latest: [{ ...page.latest[0], raw_text: "words" }] });
    refused({ ...page, latest: [{ ...page.latest[0], issues: [{ code: "too big", path: null }] }] });
    refused({ ...page, latest: [{ ...page.latest[0], run_id: "not-an-id" }] });
    refused({ ...page, tasks: { ...tasks, debates: { count: 1, newest: [{ ...tasks.debates.newest[0], reason: "a reason in words" }] } } });
    refused({ ...page, days: 31 });
  });
});
