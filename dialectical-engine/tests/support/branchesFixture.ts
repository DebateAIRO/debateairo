/**
 * V4 start step, Task 16: a path debate's paths for tests (Answer.branches), parsed with their own schemas so a fixture
 * is always a legal answer. Made-up words only.
 */
import { AnswerBranchesSchema, AnswerBranchSchema, PathOutcomeSchema, PathSettlesSchema, pathIdOf, settledTextOf, type AnswerBranch,
  type AnswerBranches, type PathOutcome, type PathOutcomeState, type PathSettles } from "@debateai/contract";

/** An outcome in `state`: READY (and READY_WITH_RESERVATION) with its text and a trust word, FAILED with nothing. */
export function outcomeFixture(state: PathOutcomeState = "READY", extra: Partial<PathOutcome> = {}): PathOutcome {
  const base = state === "FAILED"
    ? { state, text: null, what_changed: [], view: null, trust: null, rests_on: [] }
    : { state, text: { line: "The costs come before the savings.", summary: "Building takes ten years; savings come later.", fate: "HELD_UP" },
      what_changed: ["The costs were checked against two sources."], view: null, trust: "SURE_FOR_CASE", rests_on: ["n1"] };
  return PathOutcomeSchema.parse({ ...base, ...extra });
}

/** What a path settled item by item: one item disputed with its other side, one disputed without one, one settled, one objection not taken. */
export const SETTLES_FIXTURE: PathSettles = PathSettlesSchema.parse({
  items: [{ item: "Butter: 180 g", rests_on: ["n1"], disputed: true, other: "200 g" }, { item: "Yeast: 7 g", rests_on: [], disputed: true, other: null },
    { item: "Salt: 8 g", rests_on: ["n1", "n2"], disputed: false, other: null }],
  not_taken: [{ point: "n3", what: "Bake it in a wood oven", why: "Nobody at home has one.", path_id: "b2" }], nothing_settled: null
});
/** Its items as a page shows them. */
export const SETTLED_ITEMS_FIXTURE = [{ text: "Butter: 180 g", open: true, other: "200 g" }, { text: "Yeast: 7 g", open: true, other: null },
  { text: "Salt: 8 g", open: false, other: null }];
/** An outcome with what the path settled, its text and its items. */
export const settlingOutcomeFixture = (settles: PathSettles = SETTLES_FIXTURE): PathOutcome =>
  outcomeFixture("READY", { settled: settledTextOf(settles), settles });
/** What only the debate's own AIs read of a path's items: no answer, public copy or story snapshot names one of these members. */
export const SETTLES_MEMBERS = /"not_taken"|"nothing_settled"|"settles"/u;

/** The `order`-th path (b<order>), argued with a READY outcome unless `extra` says otherwise. */
export function branchFixture(order: number, extra: Partial<AnswerBranch> = {}): AnswerBranch {
  return AnswerBranchSchema.parse({
    path_id: pathIdOf(order), order, title: `Path ${order}`, question: `What does path ${order} add to the main question?`,
    author: "AI_SUGGESTION", viewpoints: [{ title: `Viewpoint ${order}`, question: `Question ${order}?`, own: false }],
    state: "ARGUED", root_node_id: `node-root-${order}`, outcome: outcomeFixture(), ...extra
  });
}

/** A path debate of `paths` argued paths (or the paths given), chosen from a menu at the default width. */
export function branchesFixture(paths: number | readonly AnswerBranch[], extra: Partial<AnswerBranches> = {}): AnswerBranches {
  const list = typeof paths === "number" ? Array.from({ length: paths }, (_, index) => branchFixture(index + 1)) : paths;
  return AnswerBranchesSchema.parse({ source: "MENU", width: Math.max(5, list.length), paths: list, more: [], also_raised: [],
    main_trust: "SURE_FOR_CASE", carry_on_to_report: false, ...extra });
}
