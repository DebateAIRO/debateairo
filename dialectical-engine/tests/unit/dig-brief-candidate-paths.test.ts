/**
 * "How wide" in the dig brief: one path per candidate. The brief's route signs each candidate as a path of its own (the start step's
 * combined-question reference under the BRIEF context: the person, the debate the dig digs, the point, the brief's whole list), and Start
 * reads them back as the AI's suggestions. A forged or altered reference, a candidate of another brief, debate, point or person, a
 * candidate mixed with other members, and a wider dig than the plan allows are all refused; the dig is then priced for its paths.
 * Every question and candidate here is made up.
 */
import { describe, expect, it } from "vitest";
import { DigBriefResponseSchema, StartPathsSchema, type AskRequest, type DigBriefCandidatePath, type StartPaths } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import type { DebateShapeWidths } from "@debateai/register";
import { askStartShapeOf } from "../../apps/api/src/debate-shape-ask.js";
import { signBriefCandidatePaths, startOfAsk, verifyStartPathsAtAsk, type StartDig } from "../../apps/api/src/start-paths-at-ask.js";
import { newStartStepKey } from "../../apps/api/src/start-step/signing.js";
import { readableIn } from "../support/startReferences.js";

const KEY = newStartStepKey();
const OWNER = "owner:44444444-4444-4444-8444-444444444444";
const OTHER_OWNER = "owner:55555555-5555-4555-8555-555555555555";
const PARENT = "77777777-7777-4777-8777-777777777777";
const OTHER_PARENT = "88888888-8888-4888-8888-888888888888";
const WIDTHS: DebateShapeWidths = Object.freeze({ options: Object.freeze([3, 5, 7]), default: 5 });
const CANDIDATES = Object.freeze(["An orderly withdrawal from the occupied land", "A crisis of the regime in the capital", "The state's authority breaking apart"]);
const OTHER_BRIEF = Object.freeze(["A negotiated ceasefire on today's lines", "A frozen conflict for years", "A slow withdrawal under pressure"]);
const GOAL = "Which kinds of defeat are realistic, how likely is each, and what would follow from each?";

const signed = (over: Partial<Readonly<{ ownerScope: string; parentRunId: string; place: string }>> = {}, candidates: readonly string[] = CANDIDATES) =>
  signBriefCandidatePaths(KEY, { ownerScope: OWNER, parentRunId: PARENT, place: "w", ...over }, candidates);
const asPaths = (list: readonly DigBriefCandidatePath[], width = list.length): StartPaths => ({
  source: "DIG_PICKS", width, chosen_by: "PERSON",
  paths: list.map((path, at) => ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref }))
});
const ask = (startPaths: StartPaths): AskRequest => ({ question_line: GOAL, risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:brief",
  composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "brief candidates", as_of: "2026-12-03T00:00:00.000Z",
  steering_presets: [], plan_tier: "premium", steering_annotations: [], parent: { parent_run_id: PARENT, places: ["w"], mode: "quick" },
  start_paths: startPaths });
const DIG: StartDig = Object.freeze({ parentRunId: PARENT, picks: Object.freeze([]), pickAuthors: Object.freeze([]), place: "w" });
const verify = (startPaths: StartPaths, over: Partial<Parameters<typeof verifyStartPathsAtAsk>[0]> = {}) => verifyStartPathsAtAsk({ key: KEY,
  ownerScope: OWNER, ask: ask(startPaths), planKey: "premium", settingsVersion: 31, widths: WIDTHS, dig: DIG, now: new Date(), ...over });
const codeOf = (run: () => unknown): string => {
  try { run(); } catch (error) { return error instanceof TypedDomainError ? error.code : `UNTYPED:${String(error)}`; }
  return "NO_THROW";
};
const flipped = (ref: string): string => `${ref.slice(0, -2)}${ref.at(-2) === "A" ? "B" : "A"}${ref.at(-1)!}`;

describe("one path per candidate: signed by the brief, read back at Start as the AI's", () => {
  it("each candidate is one path, the AI's suggestion, with no word of the person's", () => {
    const list = signed();
    expect(list.map((path) => path.question)).toEqual([...CANDIDATES]);
    const verified = verify(asPaths(list));
    expect(verified).toMatchObject({ source: "DIG_PICKS", width: 3, ownWords: [], questionEdited: false, carryOnToReport: false });
    expect(verified.paths.map((path) => [path.pathId, path.author, path.question])).toEqual(CANDIDATES.map((text, at) => [`b${String(at + 1)}`, "AI_SUGGESTION", text]));
    for (const path of verified.paths) {
      expect(path.ownWords).toEqual([]);
      expect(path.viewpoints).toEqual([{ viewpointId: null, pickNo: null, title: null, question: path.question, own: false }]);
    }
    // The same brief signs the same references (a cached brief's page sends the very ones it was given).
    expect(signed()).toEqual(list);
  });

  it("a forged or altered reference, or words changed since they were signed, are refused", () => {
    const list = signed();
    expect(codeOf(() => verify(asPaths(list.map((path, at) => at === 1 ? { ...path, ref: flipped(path.ref) } : path))))).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(list.map((path, at) => at === 0 ? { ...path, question: `${path.question}, I think` } : path))))).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(list.map((path, at) => at === 2 ? { ...path, title: "My own title" } : path))))).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(list.map((path) => ({ ...path, ref: "e30.AAAA" })))))).toBe("START_PATHS_INVALID");
    // A path with no reference at all is no candidate.
    const bare = asPaths(list);
    expect(codeOf(() => verify({ ...bare, paths: bare.paths.map(({ combine_ref: _ref, ...path }) => path) }))).toBe("START_PATHS_INVALID");
  });

  it("a candidate of another brief, debate, point or person is refused", () => {
    const list = signed();
    const other = signed({}, OTHER_BRIEF);
    // One candidate of another brief of the same point: the list it was signed in is not this one.
    expect(codeOf(() => verify(asPaths([list[0]!, other[1]!, list[2]!])))).toBe("START_PATHS_INVALID");
    // Two of the brief's three: the list is not the one signed.
    expect(codeOf(() => verify(asPaths(list.slice(0, 2))))).toBe("START_PATHS_INVALID");
    // The order changed.
    expect(codeOf(() => verify(asPaths([list[1]!, list[0]!, list[2]!])))).toBe("START_PATHS_INVALID");
    // Another debate, another point, another person.
    expect(codeOf(() => verify(asPaths(signed({ parentRunId: OTHER_PARENT })))) ).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(list), { dig: { ...DIG, parentRunId: OTHER_PARENT } }))).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(signed({ place: "o:0" }))))).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(list), { dig: { ...DIG, place: "o:0" } }))).toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify(asPaths(list), { ownerScope: OTHER_OWNER }))).toBe("START_PATHS_INVALID");
    // A dig of several points has no one point its candidates were signed for.
    expect(codeOf(() => verify(asPaths(list), { dig: { ...DIG, place: null } }))).toBe("START_PATHS_INVALID");
  });

  it("whichever way the run was written, a reference starts the dig it was signed for and no other; keyed, it does not tell the debate", () => {
    const copy = { publicationRef: "99999999-9999-4999-8999-999999999999", copyId: "66666666-6666-4666-8666-666666666666", version: 1, restsOnSeq: 2, textRevision: 3 };
    for (const [of, dig] of [[{}, DIG], [{ copy }, { ...DIG, briefCopy: copy }]] as const) {
      const [inClear, keyed] = (["IN_CLEAR", "KEYED"] as const).map((writing) => {
        const list = signBriefCandidatePaths(KEY, { ownerScope: OWNER, parentRunId: PARENT, place: "w", ...of }, CANDIDATES, writing);
        expect(readableIn(JSON.stringify(list)).includes(PARENT)).toBe(writing === "IN_CLEAR");
        const sent = asPaths(list);
        expect(codeOf(() => verify(sent, { dig: { ...dig, parentRunId: OTHER_PARENT } }))).toBe("START_PATHS_INVALID");
        expect(codeOf(() => verify(sent, { dig: { ...dig, place: "o:0" } }))).toBe("START_PATHS_INVALID");
        expect(codeOf(() => verify(sent, { dig, ownerScope: OTHER_OWNER }))).toBe("START_PATHS_INVALID");
        expect(codeOf(() => verify(asPaths(list.map((path) => ({ ...path, ref: flipped(path.ref) }))), { dig }))).toBe("START_PATHS_INVALID");
        return verify(sent, { dig });
      });
      expect(inClear!.paths).toHaveLength(3);
      expect(keyed).toEqual(inClear);
    }
  });

  it("a candidate is a path alone: mixed with the person's words or another member, or numbered out of order, it is refused", () => {
    const list = signed();
    const sent = asPaths(list);
    expect(codeOf(() => verify({ ...sent, paths: [{ ...sent.paths[0]!, members: [{ candidate_no: 1 }, { own_text: "My own view." }] }, ...sent.paths.slice(1)] })))
      .toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify({ ...sent, paths: [...sent.paths, { title: "Mine", question: "My own view.", members: [{ own_text: "My own view." }] }], width: 4 })))
      .toBe("START_PATHS_INVALID");
    expect(codeOf(() => verify({ ...sent, paths: sent.paths.map((path, at) => at === 0 ? { ...path, members: [{ candidate_no: 2 }] } : path) })))
      .toBe("START_PATHS_INVALID");
    // On a menu the contract refuses a candidate outright.
    expect(StartPathsSchema.safeParse({ ...sent, source: "MENU" }).success).toBe(false);
  });

  it("never beside picks: a dig with the person's own view or a chosen suggestion argues one path, so candidates sent with one are refused", () => {
    const list = signed({ place: "path:b2" });
    const view = { kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:b2", text: "My own view on it." };
    const withView: StartDig = { parentRunId: PARENT, picks: [view], pickAuthors: ["PERSON_OWN_VIEW"], place: "path:b2" };
    expect(codeOf(() => verify(asPaths(list), { dig: withView }))).toBe("START_PATHS_INVALID");
    // The same candidates on the same point with no pick pass.
    expect(verify(asPaths(list), { dig: { ...withView, picks: [], pickAuthors: [] } }).paths).toHaveLength(3);
  });

  it("the limits hold: no wider than the plan's widest; the dig is then priced for its paths", () => {
    const list = signed();
    expect(codeOf(() => verify(asPaths(list), { widths: { options: [1, 2], default: 1 } }))).toBe("START_PATHS_TOO_MANY");
    // How wide is the number of candidates sent, as for any dig's paths.
    expect(codeOf(() => verify(asPaths(list, 2)))).toBe("START_PATHS_TOO_MANY");
    // Free keeps its cap of 3 paths, which three candidates fit.
    expect(verify(asPaths(list), { planKey: "free" }).paths).toHaveLength(3);
    const verified = verify(asPaths(list));
    expect(askStartShapeOf(WIDTHS, "premium", verified, true)).toEqual({ paths: 3, pathsSource: "DIG_PICKS" });
    const start = startOfAsk({ widths: WIDTHS, plan: "premium", registerVersion: 31, ask: ask(asPaths(list)),
      handOver: { binding: { planKey: "premium", settingsVersion: 31 }, verified, lock: null }, policy: null });
    expect(start?.shape).toEqual({ paths: 3, pathsSource: "DIG_PICKS" });
    // One path, the candidates argued against each other, sends no paths: one path of the dig's own.
    expect(askStartShapeOf(WIDTHS, "premium", null, true)).toMatchObject({ paths: 1, pathsSource: "RUN_BUILT" });
  });

  it("the brief's answer carries one signed path per candidate, in its order and words, or none", () => {
    const brief = { goal_question: GOAL, candidates: [...CANDIDATES], done_when: "One kind is shown the most likely.", already_found: [], questions: [],
      needs_facts: true, note_for_debaters: "Weigh the three candidates against each other." };
    expect(DigBriefResponseSchema.safeParse({ source: "AI", brief, candidate_paths: signed() }).success).toBe(true);
    expect(DigBriefResponseSchema.safeParse({ source: "AI", brief }).success).toBe(true);
    expect(DigBriefResponseSchema.safeParse({ source: "AI", brief, candidate_paths: signed({}, OTHER_BRIEF) }).success).toBe(false);
    expect(DigBriefResponseSchema.safeParse({ source: "AI", brief, candidate_paths: signed().slice(0, 2) }).success).toBe(false);
  });
});
