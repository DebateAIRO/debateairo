// tests/unit/run-words.test.ts
// The end game, stage 2, Task 23b: WHICH WORDS A DEBATE GOES ON IN, pure. Each recorded call names its instruction; the oldest one that tells
// decides for every later round, judge and gap round, and none that tells leaves it to the copy's own role. BRIEF and WISH are made-up lines.
import { describe, expect, it } from "vitest";
import { ANSWER_JUDGE_SEALED_CONTRACTS, ANSWER_LEG_SEALED_CONTRACTS, RESULT_LEG_SEALED_CONTRACTS } from "@debateai/judgement";
import { PATH_GAP_END_GAME_SEALED_CONTRACTS } from "@debateai/map";
import { ENGINE_SEALED_CONTRACT_IDS } from "../../apps/runner/src/engine-contracts.js";
import { openingOnRecord, runWordsOf, wordsOfContract } from "../../apps/runner/src/run-words.js";

const BRIEF = "A full panettone recipe with amounts, steps and times.";
const WISH = "What a flat costs in all, over ten years.";
const FIRST = { role: "FIRST", wanted: BRIEF } as const;
const DIG = { role: "DIG", wanted: WISH } as const;
const call = (contractId: string, wanted: string | null = null) => ({ callSiteKey: "JUDGE", contractId, wanted });

describe("what one recorded instruction says of the words", () => {
  it.each([
    ["judge.attack.answer.unknown.length.v1", "ANSWER", "ANSWER", "ANSWER"], ["judge.reply.answer.resolved.sources.v1", "ANSWER", "ANSWER", "ANSWER"],
    ["judge.attack.through.answer.unknown.length.v1", "ANSWER", "ANSWER", "ANSWER"], ["judge.review.answer.v1", "ANSWER", "ANSWER", "ANSWER"],
    ["judge.panel.path.answer.sources.v1", "ANSWER", "ANSWER", "ANSWER"], ["map.gap-paths.end-game.v1", "ANSWER", "ANSWER", "ANSWER"],
    ["judge.support.result.consideration.unknown.sources.v1", "STAGE_ONE", "STAGE_ONE", null], ["judge.attack.unknown.length.v1", "STAGE_ONE", "PLAIN", "PLAIN"],
    ["judge.review.length.v1", "STAGE_ONE", "PLAIN", null], ["judge.panel.path.length.v1", "STAGE_ONE", "PLAIN", null], ["map.gap-paths.v1", "STAGE_ONE", "PLAIN", null],
    ["judge.path-root.result.unknown.v1", null, null, "ANSWER"], ["judge.path-root.unknown.v2", "PLAIN", "PLAIN", "PLAIN"], ["web.read-all.result.v2", null, null, null]
  ] as const)("%s", (id, afterResult, afterPlain, other) => {
    expect(wordsOfContract(id, true, "RESULT")).toBe(afterResult);
    expect(wordsOfContract(id, true, "PLAIN")).toBe(afterPlain);
    expect(wordsOfContract(id, false, null)).toBe(other);
  });

  it("every sealed instruction that names the answer tells it, and stage 1's marked points tell stage 1: no new text is forgotten", () => {
    const named = [...ANSWER_LEG_SEALED_CONTRACTS, ...ANSWER_JUDGE_SEALED_CONTRACTS, ...PATH_GAP_END_GAME_SEALED_CONTRACTS].map((contract) => contract.contractId);
    expect(named.length).toBeGreaterThan(20);
    for (const id of named) for (const first of [true, false]) expect(wordsOfContract(id, first, null), id).toBe("ANSWER");
    const points = RESULT_LEG_SEALED_CONTRACTS.map((contract) => contract.contractId).filter((id) => !id.startsWith("judge.path-root."));
    expect(points.length).toBeGreaterThan(0);
    for (const id of points) expect(wordsOfContract(id, true, "RESULT"), id).toBe("STAGE_ONE");
    // They stand beside the engine's seal, never in it: none of the seal's own names is read as one of them.
    expect(ENGINE_SEALED_CONTRACT_IDS.filter((id) => wordsOfContract(id, true, "RESULT") === "ANSWER")).toEqual([]);
  });

  it("the gap round comes before the openings: alone it tells stage 1's words of a first debate", () => {
    expect(wordsOfContract("map.gap-paths.v1", true, null)).toBe("STAGE_ONE");
  });
});

describe("the words of a run", () => {
  it("nothing on record that tells: the copy's own role decides", () => {
    expect(runWordsOf({ own: FIRST, recorded: [] })).toEqual({ arguing: "ANSWER", wanted: BRIEF, from: "COPY" });
    expect(runWordsOf({ own: DIG, recorded: [] })).toEqual({ arguing: "ANSWER", wanted: WISH, from: "COPY" });
    expect(runWordsOf({ own: null, recorded: [] })).toEqual({ arguing: "PLAIN", wanted: null, from: "COPY" });
    // A first debate's opening has the same words in both stages, so it alone does not tell.
    expect(runWordsOf({ own: FIRST, recorded: [call("judge.path-root.result.unknown.v1")] })).toEqual({ arguing: "ANSWER", wanted: BRIEF, from: "COPY" });
  });

  it("a first debate that began in stage 1's words goes on in them; one that began in today's, as stage 3 may continue it, in today's", () => {
    expect(runWordsOf({ own: FIRST, recorded: [call("judge.path-root.result.unknown.v1"), call("judge.review.length.v1")] })).toEqual({ arguing: "STAGE_ONE", wanted: null, from: "RECORD" });
    expect(runWordsOf({ own: FIRST, recorded: [call("judge.path-root.unknown.v2"), call("judge.attack.unknown.length.v1"), call("judge.review.length.v1")] }))
      .toEqual({ arguing: "PLAIN", wanted: null, from: "RECORD" });
    // Stopped after stage 1's gap round, before any opening.
    expect(runWordsOf({ own: FIRST, recorded: [call("map.gap-paths.v1"), call("map.gap-paths.v1")] })).toEqual({ arguing: "STAGE_ONE", wanted: null, from: "RECORD" });
  });

  it("a dig goes on as it began, whatever this copy can read of its wish", () => {
    expect(runWordsOf({ own: DIG, recorded: [call("judge.path-root.unknown.v2")] })).toEqual({ arguing: "PLAIN", wanted: null, from: "RECORD" });
    expect(runWordsOf({ own: null, recorded: [call("judge.path-root.result.unknown.v1"), call("judge.review.answer.v1", WISH)] })).toEqual({ arguing: "ANSWER", wanted: WISH, from: "RECORD" });
    // Stopped before its first check, and its wish is lost: its judges keep today's text, and a third copy that reads the wish again does too.
    expect(runWordsOf({ own: null, recorded: [call("judge.path-root.result.unknown.v1")] })).toEqual({ arguing: "ANSWER", wanted: null, from: "RECORD" });
    expect(runWordsOf({ own: DIG, recorded: [call("judge.path-root.result.unknown.v1"), call("judge.review.length.v1")] })).toEqual({ arguing: "ANSWER", wanted: null, from: "RECORD" });
    expect(runWordsOf({ own: { role: "DIG", wanted: "Another wish." }, recorded: [call("judge.path-root.result.unknown.v1"), call("judge.panel.answer.v1", WISH)] }).wanted).toBe(WISH);
  });

  it("forward, back, forward: the oldest call that tells decides", () => {
    expect(runWordsOf({ own: FIRST, recorded: [call("judge.attack.answer.unknown.length.v1"), call("judge.attack.result.unknown.length.v1")] }).arguing).toBe("ANSWER");
    expect(runWordsOf({ own: FIRST, recorded: [call("judge.attack.result.unknown.length.v1"), call("judge.attack.answer.unknown.length.v1")] }).arguing).toBe("STAGE_ONE");
  });
});

describe("whether the web reading is over (Task 23b, second commit)", () => {
  const recorded = (...ids: readonly string[]) => ids.map((contractId) => ({ callSiteKey: "JUDGE", contractId, wanted: null }));
  it("an opening of a path on record says so, in any stage's words; the gap round before it, a judge or a point alone do not", () => {
    for (const id of ["judge.path-root.unknown.v2", "judge.path-root.resolved.sources.v2", "judge.path-root.result.unknown.sources.v1"]) expect(openingOnRecord(recorded(id)), id).toBe(true);
    expect(openingOnRecord([])).toBe(false);
    expect(openingOnRecord(recorded("map.gap-paths.v1", "judge.review.length.v1", "judge.attack.unknown.length.v1"))).toBe(false);
  });
});
