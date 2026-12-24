import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { openQuestionPickOf, START_STEP_LIMITS, type DigSuggestion } from "../../packages/contract/src/index.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { digPathPlanOf, digStartPaths } from "../../apps/ui/lib/v4/digPathPlan.js";
import { digAgainTarget, rebuildDigTarget } from "../../apps/ui/lib/v4/digRetry.js";
import {
  askParentOf, digPathsOfTarget, digPickKeysOf, isPointDigTarget, openPick, ownViewPick, pathPicksOf, placesOf, pointDigTarget, suggestionPick
} from "../../apps/ui/lib/v4/suggestions.js";
import type { DigLink, DigTarget, DigView, V4DigPick, V4Map, V4OpenQuestion, V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * Each ticked card is a path of its own: open questions too, once two or more cards are ticked for one dig. They go as picks in the words
 * the server knows them by, so they are never taken for something the person typed. One open question alone is dug as itself, with its
 * brief, and a point dug from its own button with angles ticked stays the point the dig hangs under.
 */

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const RUN = "11111111-1111-4111-8111-111111111111";
const PATH = { id: "b1", line: "A path", isAnswer: false } as unknown as V4Path;
const question = (id: string, text: string, pathId: string | null = null): V4OpenQuestion => ({ id, text, kind: "OBJECTION", pathId } as unknown as V4OpenQuestion);
const CHANGE = question("w", "Cheap storage would change it.");
const OBJECTION = question("o:1", " The study counts only people who stayed. ");
const POINT = question("p:n-cost", "Costs fall.", "b1");
const ANGLE = { suggestion_id: "s1", kind: "UNDOCUMENTED", side: null, text: "Which plants ran over budget?", places: ["path:b1"], points: ["n-cost"] } as unknown as DigSuggestion;
const picks = (path: V4Path | null, ...list: readonly V4DigPick[]): DigTarget => ({ kind: "picks", path, picks: list });
const sent = (target: DigTarget) => askParentOf(RUN, target, "quick")!;

describe("open questions among the picks of one dig", () => {
  it("two open questions are two picks and two paths, in the order picked, in the words the server knows", () => {
    const target = picks(null, openPick(OBJECTION), openPick(CHANGE));
    expect(sent(target).picks).toStrictEqual([openQuestionPickOf({ place: "o:1", text: OBJECTION.text }), openQuestionPickOf({ place: "w", text: CHANGE.text })]);
    expect(sent(target).picks!.map((pick) => [pick.suggestion_id, pick.place, pick.text])).toStrictEqual([
      ["o-1", "o:1", "The study counts only people who stayed."], ["w", "w", "Cheap storage would change it."]]);
    // The dig's question names each of them once.
    const line = digQuestion(target, "Should we build it?", CATALOG, "en");
    for (const words of ["The study counts only people who stayed.", CHANGE.text]) expect(line.split(words)).toHaveLength(2);
    // Their places stay the dig's: the cards they are under know their dig.
    expect(placesOf(target)).toStrictEqual(["o:1", "w"]);
    expect(digPathsOfTarget(target)).toBe(2);
  });

  it("beside a suggestion or the person's own view it is a path as well", () => {
    const target = picks(PATH, openPick(POINT), suggestionPick("b1", ANGLE), ownViewPick("b1", "My view.", 0));
    expect(sent(target).picks!.map((pick) => pick.suggestion_id)).toStrictEqual(["p-n-cost", "s1", null]);
    expect(digPathsOfTarget(target)).toBe(3);
    expect(digPickKeysOf(target)).toStrictEqual(target.kind === "picks" ? target.picks.map((pick) => pick.key) : []);
  });

  it("alone it is no pick: the dig is of that question, one path, as from its own panel", () => {
    const target = picks(null, openPick(CHANGE));
    expect(sent(target)).toStrictEqual({ parent_run_id: RUN, places: ["w"], mode: "quick" });
    expect(digPathsOfTarget(target)).toBe(1);
    expect(digPickKeysOf(target)).toStrictEqual([]);
  });

  it("a narrower point a dig left open goes by the server's own place for it", () => {
    const narrower = { ...question("still:b1", "How long do they last?", "b1"), stillOpen: { place: "open:b1" } } as unknown as V4OpenQuestion;
    expect(sent(picks(PATH, openPick(narrower), openPick(POINT))).picks!.map((pick) => pick.suggestion_id)).toStrictEqual(["open-b1", "p-n-cost"]);
  });

  it("one the server has no pick for stays a place of the dig, and takes no number from the others", () => {
    const strange = openPick(question("x y", "No such place."));
    const list = [strange, openPick(CHANGE), openPick(OBJECTION)];
    expect(pathPicksOf(list).map((pick) => pick.key)).toStrictEqual(["open:w", "open:o:1"]);
    expect(sent(picks(null, ...list)).picks).toHaveLength(2);
  });

  it("a point dug from its own button with an angle ticked is not a path; the same two cards ticked one by one are two", () => {
    const fromPoint = pointDigTarget(POINT, PATH, [ANGLE], ["s1"]);
    expect(isPointDigTarget(fromPoint)).toBe(true);
    expect(sent(fromPoint).picks!.map((pick) => pick.suggestion_id)).toStrictEqual(["s1"]);
    expect(digPathsOfTarget(fromPoint)).toBe(1);
    const ticked = picks(PATH, openPick(POINT), suggestionPick("b1", ANGLE));
    expect(isPointDigTarget(ticked)).toBe(false);
    expect(digPathsOfTarget(ticked)).toBe(2);
  });
});

describe("their rows in the dig's list of paths", () => {
  it("each row names the n-th pick the ask sends, in that pick's own words, never marked as the person's", () => {
    const long = openPick(question("o:0", `${"Many words. ".repeat(120)}End.`));
    const list = [long, openPick(CHANGE), ownViewPick("b1", "My view.", 0)];
    const plan = digPathPlanOf(list, false);
    const paths = digStartPaths(plan).paths;
    const target = sent(picks(null, ...list.slice(0, 2)));
    expect(paths).toHaveLength(3);
    expect(paths.map((path) => path.members.map((member) => (member as { pick_no?: number }).pick_no))).toStrictEqual([[1], [2], [3]]);
    expect(plan.paths.map((path) => path.viewpoints[0]!.question).slice(0, 2)).toStrictEqual(target.picks!.map((pick) => pick.text));
    expect(plan.paths.map((path) => path.wording)).toStrictEqual(["AI", "AI", "PERSON"]);
    // A very long one goes cut as the server cuts its own copy: uncut, it would be taken for the person's own words, or refused.
    const [first] = target.picks!;
    expect(first!.text).toBe(openQuestionPickOf({ place: "o:0", text: `${"Many words. ".repeat(120)}End.` })!.text);
    expect(first!.text.length).toBeLessThanOrEqual(START_STEP_LIMITS.pathQuestionMaxChars);
  });

  it("an open question alone makes no row", () => {
    expect(digPathPlanOf([openPick(CHANGE)], false).paths).toHaveLength(0);
  });
});

describe("a dig from another visit, tried again", () => {
  const path = { ...PATH, open: [POINT], suggestions: [ANGLE] } as unknown as V4Path;
  const map = { paths: [path], open: [CHANGE, OBJECTION] } as unknown as V4Map;
  const again = (places: readonly string[], questions: readonly string[]): DigTarget =>
    rebuildDigTarget({ childRunId: "c", parentRunId: RUN, openQuestionIds: places, questions } as unknown as DigLink, map)!;

  it("several open questions are a path each, one is dug as itself", () => {
    expect(digPathsOfTarget(again(["w", "o:1"], [CHANGE.text, OBJECTION.text]))).toBe(2);
    expect(again(["w"], [CHANGE.text])).toStrictEqual({ kind: "open", questions: [CHANGE] });
  });

  it("a point with an angle resting on it is that point's own dig again; with another card beside them it is not", () => {
    const point = again(["path:b1", "p:n-cost"], [POINT.text, ANGLE.text]);
    expect([isPointDigTarget(point), digPathsOfTarget(point)]).toStrictEqual([true, 1]);
    const mixed = again(["path:b1", "p:n-cost"], [POINT.text, ANGLE.text, "My own view."]);
    expect([isPointDigTarget(mixed), digPathsOfTarget(mixed)]).toStrictEqual([false, 3]);
  });

  it("a finished dig of several cards, dug again, is a path for each; of more than one dig may look into, one path as it was", () => {
    const dig = { link: { childRunId: "c", openQuestionIds: ["w", "gone", "o:1"] }, state: "DONE" } as unknown as DigView;
    const of = (most: number): DigTarget => digAgainTarget(dig, [dig], map, false, most)!;
    expect(digPathsOfTarget(of(2))).toBe(2);
    expect(sent(of(2)).picks!.map((pick) => pick.suggestion_id)).toStrictEqual(["w", "o-1"]);
    expect(of(1)).toStrictEqual({ kind: "open", questions: [CHANGE, OBJECTION] });
    expect(sent(of(1))).toStrictEqual({ parent_run_id: RUN, places: ["w", "o:1"], mode: "quick" });
    const one = { ...dig, link: { ...dig.link, openQuestionIds: ["w"] } } as DigView;
    expect(digAgainTarget(one, [one], map, false, 7)).toStrictEqual({ kind: "open", questions: [CHANGE] });
  });
});
