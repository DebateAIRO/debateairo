import { describe, expect, it } from "vitest";
import {
  combineMembersKey, pathPlanCanLink, pathPlanCombineMembers, pathPlanEmptyJoined, pathPlanFromMenu, pathPlanFromPicks, pathPlanOverlaps, pathPlanOwnWords, pathPlanReduce, pathPlanRows,
  pathPlanToStartPaths, pathPlanToWrite, pathPlanWidthFor, type JoinedPathWords, type PathPlan, type PathPlanAction, type PathPlanRow, type PlanPath
} from "../../apps/ui/lib/v4/pathPlan.js";
import { StartPathChoiceSchema } from "../../packages/contract/src/index.js";
import { NUCLEAR_MENU } from "../support/v4-start-menu.js";

/*
 * Ticking and linking paths: the plan's rules behind the ticked list. A tick puts a path on the list, linking makes one path of
 * two or more and remembers them, and taking them apart gives back exactly those. The words of a linked path are nobody's until
 * an AI is asked or the person writes them; they go out of date when the linked paths change, and the person's own are never
 * replaced by an AI's except at their own press. Every text is made up; nothing here asks anything of anyone.
 */

const START = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
const MENU_KEYS = NUCLEAR_MENU.paths.map((path) => path.path_ref);
const AI = { title: "Hard weeks and using less", question: "How would Romania get through its hardest weeks?", combineRef: "cmb.sig" };
const AI_2 = { title: "Weeks, use and designs", question: "Which plan carries Romania through its hardest weeks?", combineRef: "cmb.two" };
const MINE = { title: "My weeks", question: "Will my flat stay warm in a hard week?" };

const reduced = (plan: PathPlan, ...actions: PathPlanAction[]): PathPlan => actions.reduce((held, action) => pathPlanReduce(held, action).plan, plan);
const undone = (plan: PathPlan): PathPlan => pathPlanReduce(plan, { type: "UNDO" }).plan;
const linkedRow = (plan: PathPlan): Extract<PathPlanRow, { kind: "LINKED" }> => {
  const row = pathPlanRows(plan).find((one) => one.kind === "LINKED");
  if (row?.kind !== "LINKED") throw new Error("no linked row");
  return row;
};
const wordsOf = (plan: PathPlan): JoinedPathWords => linkedRow(plan).words;
const written = (plan: PathPlan): Extract<JoinedPathWords, { state: "WRITTEN" }> => {
  const words = wordsOf(plan);
  if (words.state !== "WRITTEN") throw new Error(`the words are ${words.state}`);
  return words;
};
/** The rows as a reader sees them: "1 kp01", "3 kp03+kp04", "- kp06". */
const shown = (plan: PathPlan): string[] => pathPlanRows(plan).map((row) =>
  `${row.n ?? "-"} ${row.kind === "LINKED" ? row.from.map((path) => path.key).join("+") : row.key}`);
/** kp02 and kp04 linked: `key` is the linked path's. */
const LINKED = reduced(START, { type: "LINK", key: "kp02", withKey: "kp04" });
const KEY = linkedRow(LINKED).key;
/** The same with the AI's words, and with the person's in their place. */
const WRITTEN = reduced(LINKED, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_WRITTEN", key: KEY, ...AI });
const EDITED = reduced(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, ...MINE });

describe("ticking", () => {
  it("the list is every path in the menu's order, the ticked ones numbered", () => {
    expect(shown(START)).toEqual(["1 kp01", "2 kp02", "3 kp03", "4 kp04", "5 kp05", "- kp06", "- kp07", "- kp08", "- kp09"]);
  });

  it("an unticked path keeps its row, and ticked again it has its place and number back", () => {
    const off = reduced(START, { type: "UNTICK", key: "kp02" });
    expect(shown(off)).toEqual(["1 kp01", "- kp02", "2 kp03", "3 kp04", "4 kp05", "- kp06", "- kp07", "- kp08", "- kp09"]);
    expect(off.paths.map((path) => path.key)).toEqual(["kp01", "kp03", "kp04", "kp05"]);
    const on = reduced(off, { type: "TICK", key: "kp02", max: 7 });
    expect(shown(on)).toEqual(shown(START));
    expect(on.paths).toEqual(START.paths);
  });

  it("a full plan refuses one more and changes nothing; a linked pair counts as one path, so there is room again", () => {
    const full = pathPlanReduce(START, { type: "TICK", key: "kp08", max: 5 });
    expect(full).toMatchObject({ refusal: "PATHS_FULL" });
    expect(full.plan).toBe(START);
    const after = pathPlanReduce(LINKED, { type: "TICK", key: "kp08", max: 5 });
    expect(after.refusal).toBeNull();
    expect(after.plan.paths).toHaveLength(5);
  });

  it("the last ticked path can be unticked, and none are left", () => {
    const none = reduced(START, ...["kp01", "kp02", "kp03", "kp04", "kp05"].map((key) => ({ type: "UNTICK", key } as const)));
    expect(none.paths).toEqual([]);
    expect(pathPlanRows(none).map((row) => row.key)).toEqual(MENU_KEYS);
  });

  it("the first 3 are the first three rows on screen, whatever was ticked; a linked path among them stays, one across the edge is taken apart", () => {
    expect(shown(reduced(START, { type: "UNTICK", key: "kp01" }, { type: "TICK_FIRST", count: 3 })).slice(0, 5)).toEqual(["1 kp01", "2 kp02", "3 kp03", "- kp04", "- kp05"]);
    const inside = reduced(START, { type: "LINK", key: "kp01", withKey: "kp02" }, { type: "TICK_FIRST", count: 3 });
    expect(shown(inside).slice(0, 3)).toEqual(["1 kp01+kp02", "2 kp03", "- kp04"]);
    expect(shown(reduced(LINKED, { type: "TICK_FIRST", count: 3 })).slice(0, 4)).toEqual(["1 kp01", "2 kp02", "3 kp03", "- kp04"]);
  });

  it("clear all leaves every path as it was, unticked, in its row", () => {
    const none = reduced(EDITED, { type: "UNTICK_ALL" });
    expect(none.paths).toEqual([]);
    expect(pathPlanRows(none).map((row) => row.key)).toEqual(MENU_KEYS);
    expect(none.more.map((path) => path.key).sort()).toEqual([...MENU_KEYS].sort());
  });

  it("the width sent is the smallest one offered that holds the ticked paths", () => {
    expect([1, 3, 4, 5, 6, 7].map((count) => pathPlanWidthFor(count))).toEqual([3, 3, 5, 5, 7, 7]);
    expect(pathPlanWidthFor(4, [3])).toBe(3);
    expect(LINKED.width).toBe(5);
    expect(reduced(START, { type: "UNTICK", key: "kp01" }, { type: "UNTICK", key: "kp02" }).width).toBe(3);
    expect(reduced(START, { type: "TICK", key: "kp06", max: 7 }).width).toBe(7);
  });
});

describe("linking", () => {
  it("two paths become one at the second one's place, with the points of both and no words asked", () => {
    expect(shown(LINKED)).toEqual(["1 kp01", "2 kp03", "3 kp02+kp04", "4 kp05", "- kp06", "- kp07", "- kp08", "- kp09"]);
    expect(linkedRow(LINKED).path.viewpoints.map((point) => point.key)).toEqual(["pt13", "pt21"]);
    expect(wordsOf(LINKED)).toEqual({ state: "NONE" });
    expect(linkedRow(LINKED).path.wording).toBe("FALLBACK");
  });

  it("a waiting path is ticked by linking it; two waiting ones cannot be linked, nor a path with itself", () => {
    expect(shown(reduced(START, { type: "LINK", key: "kp01", withKey: "kp08" }))).toEqual(
      ["1 kp02", "2 kp03", "3 kp04", "4 kp05", "- kp06", "- kp07", "5 kp01+kp08", "- kp09"]);
    expect(pathPlanReduce(START, { type: "LINK", key: "kp06", withKey: "kp07" }).plan).toBe(START);
    expect(pathPlanReduce(START, { type: "LINK", key: "kp01", withKey: "kp01" }).plan).toBe(START);
  });

  it("a link of a link is one flat link: nothing is nested, and the linked path keeps its key and place", () => {
    const three = reduced(LINKED, { type: "LINK", key: KEY, withKey: "kp01" });
    expect(linkedRow(three).key).toBe(KEY);
    expect(linkedRow(three).from.map((path) => path.key)).toEqual(["kp01", "kp02", "kp04"]);
    const both = reduced(three, { type: "LINK", key: "kp03", withKey: "kp05" });
    const other = pathPlanRows(both).filter((row) => row.kind === "LINKED").find((row) => row.key !== KEY)!;
    const all = reduced(both, { type: "LINK", key: KEY, withKey: other.key });
    expect(linkedRow(all).from.map((path) => path.key)).toEqual(["kp01", "kp02", "kp03", "kp04", "kp05"]);
    expect(linkedRow(all).from.every((path) => path.linked === undefined)).toBe(true);
    expect(all.paths).toHaveLength(1);
  });

  it("no number of the menu's paths is too many to link; a fifth of the person's own words is refused", () => {
    const every = MENU_KEYS.slice(1).reduce((plan, key) => reduced(plan, { type: "LINK", key: pathPlanRows(plan).find((row) => row.n !== null)!.key, withKey: key }), START);
    expect(linkedRow(every).from.map((path) => path.key)).toEqual(MENU_KEYS);
    let own = reduced(START, { type: "UNTICK_ALL" });
    for (const text of ["One", "Two", "Three", "Four", "Five"]) own = reduced(own, { type: "ADD_OWN_PATH", text, max: 7 });
    const keys = own.paths.map((path) => path.key);
    own = reduced(own, { type: "LINK", key: keys[0]!, withKey: keys[1]! });
    own = reduced(own, { type: "LINK", key: keys[2]!, withKey: linkedRow(own).key }, { type: "LINK", key: keys[3]!, withKey: linkedRow(own).key });
    expect(linkedRow(own).from).toHaveLength(4);
    const fifth = pathPlanReduce(own, { type: "LINK", key: keys[4]!, withKey: linkedRow(own).key });
    expect(fifth).toMatchObject({ refusal: "OWN_WORDS_FULL" });
    expect(fifth.plan).toBe(own);
  });

  it("a dig's cards link up to four", () => {
    const picks = pathPlanFromPicks([1, 2, 3, 4, 5].map((pickNo) => ({ pickNo, title: `Card ${pickNo}`, question: `What of card ${pickNo}?`, own: false })), false);
    let plan = reduced(picks, { type: "LINK", key: "p1", withKey: "p2" });
    for (const key of ["p3", "p4"]) plan = reduced(plan, { type: "LINK", key, withKey: linkedRow(plan).key });
    expect(linkedRow(plan).from).toHaveLength(4);
    expect(pathPlanReduce(plan, { type: "LINK", key: "p5", withKey: linkedRow(plan).key }).refusal).toBe("OWN_WORDS_FULL");
  });

  it("two paths that ask the very same are not linked: an AI would have nothing to join; nor is one linked with a link that holds its twin", () => {
    const own = reduced(START, { type: "ADD_OWN_PATH", text: "Fish in the Danube", max: 7 });
    const fish = own.paths.at(-1)!;
    const twins: PathPlan = { ...own, paths: [...own.paths, { ...fish, key: "twin", viewpoints: fish.viewpoints.map((point) => ({ ...point, key: "w9" })) }] };
    expect(pathPlanCanLink(twins, fish.key, "twin")).toBe(false);
    expect(pathPlanReduce(twins, { type: "LINK", key: fish.key, withKey: "twin" }).plan).toBe(twins);
    const held = reduced(twins, { type: "LINK", key: "kp01", withKey: fish.key });
    expect(pathPlanCanLink(held, linkedRow(held).key, "twin")).toBe(false);
    expect(pathPlanCanLink(held, linkedRow(held).key, "kp02")).toBe(true);
    expect([pathPlanCanLink(START, "kp06", "kp07"), pathPlanCanLink(START, "kp01", "kp01"), pathPlanCanLink(START, "kp01", "nope")]).toEqual([false, false, false]);
  });

  it("a point two linked paths share is sent once, and Start's choices pass the contract", () => {
    const kp06 = START.more.find((path) => path.key === "kp06")!;
    const shared: PathPlan = { ...START, paths: START.paths.map((path) => path.key === "kp05" ? { ...path, viewpoints: [...path.viewpoints, ...kp06.viewpoints] } : path) };
    const plan = reduced(shared, { type: "LINK", key: "kp05", withKey: "kp06" });
    expect(linkedRow(plan).path.viewpoints.map((point) => point.key)).toEqual(["pt22", "pt12"]);
    for (const each of [LINKED, WRITTEN, EDITED, plan]) {
      const sent = pathPlanToStartPaths(each);
      sent.forEach((choice) => expect(StartPathChoiceSchema.safeParse(choice).success).toBe(true));
      expect(JSON.stringify(sent)).not.toMatch(/linked|ownFor|"from"/u);
    }
  });

  it("a path the person rewrote brings what they wrote into the link, and comes out with it", () => {
    const rewritten = reduced(START, { type: "REWRITE", key: "kp04", title: "Less power", question: "Would my town manage with less power?" });
    const plan = reduced(rewritten, { type: "LINK", key: "kp02", withKey: "kp04" });
    expect(linkedRow(plan).path.viewpoints.map((point) => point.question)).toContain("Would my town manage with less power?");
    expect(reduced(plan, { type: "TAKE_APART", key: linkedRow(plan).key }).paths).toEqual(rewritten.paths);
  });
});

describe("taking apart and taking out", () => {
  it("taking apart gives back exactly the linked paths, in their places, whatever happened to the words", () => {
    for (const plan of [LINKED, WRITTEN, EDITED]) {
      const apart = reduced(plan, { type: "TAKE_APART", key: KEY });
      expect(apart.paths).toEqual(START.paths);
      expect(shown(apart)).toEqual(shown(START));
    }
  });

  it("one path out of three keeps the others linked; out of two, both are paths of their own again", () => {
    const three = reduced(LINKED, { type: "LINK", key: "kp01", withKey: KEY });
    const two = reduced(three, { type: "TAKE_OUT", key: "kp02" });
    expect(shown(two).slice(0, 5)).toEqual(["1 kp02", "2 kp03", "3 kp01+kp04", "4 kp05", "- kp06"]);
    expect(two.paths[0]).toEqual(START.paths[1]);
    expect(reduced(two, { type: "TAKE_OUT", key: "kp01" }).paths).toEqual(START.paths);
  });

  it("the path whose place a link held may leave it: the link stands at another of its own", () => {
    const three = reduced(LINKED, { type: "LINK", key: "kp01", withKey: KEY });
    expect(shown(reduced(three, { type: "TAKE_OUT", key: "kp04" })).slice(0, 5)).toEqual(["1 kp01+kp02", "2 kp03", "3 kp04", "4 kp05", "- kp06"]);
  });

  it("unticking a path inside a link takes it out and leaves it waiting in its row", () => {
    const plan = reduced(LINKED, { type: "UNTICK", key: "kp04" });
    expect(shown(plan).slice(0, 5)).toEqual(["1 kp01", "2 kp02", "3 kp03", "- kp04", "4 kp05"]);
    expect(plan.paths[1]).toEqual(START.paths[1]);
  });

  it("a kept plan never holds more ticked paths than it may: past eight, the last loosened ones wait unticked", () => {
    let plan = reduced(pathPlanFromMenu(NUCLEAR_MENU, 7, false), { type: "LINK", key: "kp01", withKey: "kp02" }, { type: "LINK", key: "kp03", withKey: "kp04" },
      { type: "TICK", key: "kp08", max: 7 }, { type: "TICK", key: "kp09", max: 7 });
    expect(plan.paths).toHaveLength(7);
    for (const row of pathPlanRows(plan).filter((one) => one.kind === "LINKED")) plan = reduced(plan, { type: "TAKE_APART", key: row.key });
    expect(plan.paths).toHaveLength(8);
    expect(shown(plan)).toEqual(["1 kp01", "2 kp02", "3 kp03", "- kp04", "4 kp05", "5 kp06", "6 kp07", "7 kp08", "8 kp09"]);
  });
});

describe("the joined words", () => {
  it("are written at the person's press for the paths linked then", () => {
    const writing = reduced(LINKED, { type: "WRITE_JOINED", key: KEY });
    expect(wordsOf(writing)).toEqual({ state: "WRITING" });
    expect(written(WRITTEN)).toEqual({ state: "WRITTEN", by: "AI", title: AI.title, question: AI.question, changed: null, hasAiWords: true, asAiWrote: true, failed: false });
    expect(linkedRow(WRITTEN).path).toMatchObject({ wording: "COMBINED", combineRef: AI.combineRef });
  });

  it("go out of date when a path is linked or taken out after them, and say which", () => {
    const more = reduced(WRITTEN, { type: "LINK", key: "kp05", withKey: KEY });
    expect(written(more)).toMatchObject({ by: "AI", title: AI.title, changed: { kind: "LINKED", title: "Unproven designs and risk" } });
    const swapped = reduced(more, { type: "TAKE_OUT", key: "kp04" });
    expect(written(swapped).changed).toEqual({ kind: "OTHER" });
    const wide = reduced(more, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_WRITTEN", key: KEY, ...AI_2 });
    expect(written(reduced(wide, { type: "TAKE_OUT", key: "kp04" })).changed).toEqual({ kind: "TAKEN_OUT", title: "Using less power first" });
    // Out-of-date words are never sent as the words of the paths linked now.
    expect(linkedRow(more).path).toMatchObject({ wording: "FALLBACK", combineRef: null });
  });

  it("are in date again when the linked paths are the same again: nothing is asked twice", () => {
    const back = reduced(WRITTEN, { type: "LINK", key: "kp05", withKey: KEY }, { type: "TAKE_OUT", key: "kp05" });
    expect(written(back)).toMatchObject({ title: AI.title, changed: null });
    const again = reduced(EDITED, { type: "TAKE_APART", key: KEY }, { type: "LINK", key: "kp04", withKey: "kp02" });
    expect(written(again)).toMatchObject({ by: "PERSON", ...MINE, changed: null });
  });

  it("Start asks for the ones never written, failed, or out of date in the AI's words; never for the person's or a writing already asked", () => {
    const failed = reduced(LINKED, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_FAILED", key: KEY });
    const old = reduced(WRITTEN, { type: "LINK", key: "kp05", withKey: KEY });
    const mineOld = reduced(EDITED, { type: "LINK", key: "kp05", withKey: KEY });
    for (const plan of [LINKED, failed, old]) expect(pathPlanToWrite(plan).map((path) => path.key)).toEqual([KEY]);
    for (const plan of [START, WRITTEN, EDITED, mineOld, reduced(LINKED, { type: "WRITE_JOINED", key: KEY })]) expect(pathPlanToWrite(plan)).toEqual([]);
    expect(pathPlanReduce(mineOld, { type: "WRITE_JOINED", key: KEY, atStart: true }).plan).toBe(mineOld);
    const asked = reduced(old, { type: "WRITE_JOINED", key: KEY, atStart: true });
    expect(wordsOf(asked)).toEqual({ state: "WRITING" });
    expect(asked.undo).toBe(old.undo);
  });

  it("the person's words stay theirs when the linked paths change; only their own press asks an AI, and theirs are back if none come", () => {
    const old = reduced(EDITED, { type: "LINK", key: "kp05", withKey: KEY });
    expect(written(old)).toMatchObject({ by: "PERSON", ...MINE, changed: { kind: "LINKED" } });
    const asked = reduced(old, { type: "WRITE_JOINED", key: KEY });
    expect(wordsOf(asked)).toEqual({ state: "WRITING" });
    expect(written(reduced(asked, { type: "COMBINE_FAILED", key: KEY }))).toMatchObject({ by: "PERSON", ...MINE, failed: true });
    expect(written(reduced(asked, { type: "COMBINE_FAILED", key: KEY, quiet: true }))).toMatchObject({ by: "PERSON", ...MINE, failed: false });
    expect(written(reduced(asked, { type: "COMBINE_WRITTEN", key: KEY, ...AI_2 }))).toMatchObject({ by: "AI", title: AI_2.title });
    expect(written(undone(reduced(asked, { type: "COMBINE_WRITTEN", key: KEY, ...AI_2 })))).toMatchObject({ by: "PERSON", ...MINE });
    // In date, their words are not for an AI to write over.
    expect(pathPlanReduce(EDITED, { type: "WRITE_JOINED", key: KEY }).plan).toBe(EDITED);
  });

  it("two links that both hold the person's words, linked: both are there, whichever row was pressed first", () => {
    const two = (question: string, title = "My costs"): PathPlan => {
      const plan = reduced(EDITED, { type: "LINK", key: "kp01", withKey: "kp03" });
      const other = pathPlanRows(plan).find((row) => row.kind === "LINKED" && row.key !== KEY)!.key;
      return reduced(plan, { type: "WRITE_JOINED", key: other }, { type: "COMBINE_WRITTEN", key: other, ...AI_2 }, { type: "SET_JOINED_WORDS", key: other, title, question });
    };
    const plan = two("What will I pay?");
    const other = pathPlanRows(plan).find((row) => row.kind === "LINKED" && row.key !== KEY)!.key;
    const all = reduced(plan, { type: "LINK", key: other, withKey: KEY });
    expect(written(all)).toMatchObject({ by: "PERSON", title: "My weeks + My costs", question: `${MINE.question}\nWhat will I pay?`, changed: null });
    expect(written(reduced(plan, { type: "LINK", key: KEY, withKey: other }))).toMatchObject({ title: "My costs + My weeks", question: `What will I pay?\n${MINE.question}` });
    expect(pathPlanRows(undone(all))).toEqual(pathPlanRows(plan));
    // The same words twice are there once.
    expect(written(reduced(two(MINE.question, MINE.title), { type: "LINK", key: other, withKey: KEY }))).toMatchObject(MINE);
    // No room for both titles in one: the second stands above its question.
    const long = two("What will I pay?", "x".repeat(115));
    expect(written(reduced(long, { type: "LINK", key: other, withKey: KEY }))).toMatchObject({ title: "My weeks", question: `${MINE.question}\n${"x".repeat(115)}\nWhat will I pay?` });
    // No room for both at all: nothing is linked, and nothing is lost.
    const full = two("y".repeat(990));
    expect(pathPlanReduce(full, { type: "LINK", key: other, withKey: KEY })).toMatchObject({ refusal: "TOO_LONG" });
    expect(pathPlanReduce(full, { type: "LINK", key: other, withKey: KEY }).plan).toBe(full);
    // An AI's words never take the place of the person's, from either side.
    const ai = reduced(plan, { type: "BACK_TO_AI_WORDS", key: other });
    for (const [key, withKey] of [[other, KEY], [KEY, other]] as const) expect(written(reduced(ai, { type: "LINK", key, withKey }))).toMatchObject({ by: "PERSON", ...MINE });
  });

  it("words the page already has land only where there are none for these paths, and are no Undo step", () => {
    const known = reduced(LINKED, { type: "JOINED_WORDS_KNOWN", key: KEY, ...AI });
    expect(written(known)).toMatchObject({ by: "AI", title: AI.title, changed: null });
    expect(known.undo).toBe(LINKED.undo);
    for (const plan of [EDITED, WRITTEN, reduced(EDITED, { type: "LINK", key: "kp05", withKey: KEY })]) {
      expect(pathPlanReduce(plan, { type: "JOINED_WORDS_KNOWN", key: KEY, ...AI_2 }).plan).toBe(plan);
    }
  });

  it("an answer for paths that were linked before cannot land on the paths linked now", () => {
    const writing = reduced(LINKED, { type: "WRITE_JOINED", key: KEY });
    const moved = reduced(writing, { type: "LINK", key: "kp05", withKey: KEY });
    expect(linkedRow(moved).key).not.toBe(KEY);
    expect(reduced(moved, { type: "COMBINE_WRITTEN", key: KEY, ...AI })).toEqual(moved);
    expect(combineMembersKey(pathPlanCombineMembers(linkedRow(moved).path))).not.toBe(combineMembersKey(pathPlanCombineMembers(linkedRow(writing).path)));
  });

  it("back to the AI's words, keep these words, write it myself", () => {
    expect(written(reduced(EDITED, { type: "BACK_TO_AI_WORDS", key: KEY }))).toMatchObject({ by: "AI", title: AI.title });
    const kept = reduced(WRITTEN, { type: "LINK", key: "kp05", withKey: KEY }, { type: "KEEP_JOINED_WORDS", key: KEY });
    expect(written(kept)).toMatchObject({ by: "PERSON", title: AI.title, changed: null, hasAiWords: true, asAiWrote: true });
    expect(written(reduced(kept, { type: "BACK_TO_AI_WORDS", key: KEY }))).toMatchObject({ by: "AI", changed: { kind: "LINKED" } });
    const failed = reduced(LINKED, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_FAILED", key: KEY });
    expect(wordsOf(failed)).toEqual({ state: "FAILED" });
    expect(written(reduced(failed, { type: "WRITE_MYSELF", key: KEY }))).toMatchObject({ by: "PERSON", changed: null, hasAiWords: false, asAiWrote: false });
  });

  it("words the person kept carry the AI's mark until a letter changes, and again once the text is what the AI wrote; they stay kept throughout", () => {
    const kept = reduced(WRITTEN, { type: "LINK", key: "kp05", withKey: KEY }, { type: "KEEP_JOINED_WORDS", key: KEY });
    const linked = kept.paths.find((path) => path.linked !== undefined)!.key;
    const type = (plan: PathPlan, title: string, question: string): PathPlan => reduced(plan, { type: "SET_JOINED_WORDS", key: linked, title, question });
    expect(written(kept)).toMatchObject({ asAiWrote: true, changed: null });
    for (const [title, question] of [[`${AI.title}.`, AI.question], [AI.title, `${AI.question} `]] as const) {
      const changed = type(kept, title, question);
      expect(written(changed)).toMatchObject({ asAiWrote: false, by: "PERSON", changed: null });
      const back = type(changed, AI.title, AI.question);
      expect(written(back)).toMatchObject({ asAiWrote: true, changed: null });
      expect(pathPlanToWrite(back)).toEqual([]);
    }
  });

  it("an empty box is kept as typed and named for Start; the AI's words typed back are the AI's; too long a text is refused", () => {
    const empty = reduced(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, title: AI.title, question: " " });
    expect(pathPlanEmptyJoined(empty)).toEqual({ key: KEY, field: "QUESTION" });
    expect(pathPlanEmptyJoined(reduced(empty, { type: "SET_JOINED_WORDS", key: KEY, title: "", question: "" }))).toEqual({ key: KEY, field: "TITLE" });
    expect(pathPlanEmptyJoined(EDITED)).toBeNull();
    expect(written(reduced(empty, { type: "SET_JOINED_WORDS", key: KEY, title: AI.title, question: AI.question })).by).toBe("AI");
    expect(pathPlanReduce(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, title: "x".repeat(121), question: "y" }).refusal).toBe("TOO_LONG");
    expect(pathPlanReduce(WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, title: "x", question: "y".repeat(1001) }).refusal).toBe("TOO_LONG");
  });
});

describe("the person's own path", () => {
  it("is ticked where there is room, waits where there is none, and can be removed", () => {
    const room = pathPlanReduce(START, { type: "ADD_OWN_PATH", text: "Fish in the Danube", max: 7 });
    expect(room.refusal).toBeNull();
    expect(shown(room.plan).at(-1)).toMatch(/^6 /u);
    const full = pathPlanReduce(START, { type: "ADD_OWN_PATH", text: "Fish in the Danube", max: 5 });
    expect(full.refusal).toBe("PATHS_FULL");
    const row = pathPlanRows(full.plan).at(-1)!;
    expect(row).toMatchObject({ kind: "PATH", n: null, own: true });
    expect(shown(reduced(full.plan, { type: "REMOVE_OWN_PATH", key: row.key }))).toEqual(shown(START));
    expect(pathPlanReduce(START, { type: "REMOVE_OWN_PATH", key: "kp06" }).plan).toBe(START);
    expect(pathPlanReduce(START, { type: "ADD_OWN_PATH", text: "  ", max: 7 }).refusal).toBe("EMPTY");
    // The same path twice adds nothing: ticked, waiting or linked, by its title or its question.
    for (const text of ["fish  in the DANUBE", "Falling prices", "Using less power first", START.paths[0]!.question]) {
      const plan = reduced(room.plan, { type: "LINK", key: "kp02", withKey: "kp04" });
      expect(pathPlanReduce(plan, { type: "ADD_OWN_PATH", text, max: 7 }).plan).toBe(plan);
    }
    // Words that are only a part of one are a path of their own.
    expect(shown(reduced(START, { type: "ADD_OWN_PATH", text: "Falling", max: 7 }))).toHaveLength(shown(START).length + 1);
  });
});

describe("another way to see it, on the ticked list", () => {
  const card = NUCLEAR_MENU.cards[0]!;

  it("its path is the last row, ticked where there is room; where there is none it waits unticked, and the answer says so; it is there once", () => {
    const added = pathPlanReduce(START, { type: "USE_CARD", cardId: card.card_id, intoPathKey: null, max: 7 });
    expect(added.refusal).toBeNull();
    const row = pathPlanRows(added.plan).at(-1)!;
    expect(row).toMatchObject({ kind: "PATH", n: 6, path: { title: card.new_path.title, question: card.new_path.question } });
    expect(shown(added.plan).slice(0, -1)).toEqual(shown(START));
    expect(pathPlanReduce(added.plan, { type: "USE_CARD", cardId: card.card_id, intoPathKey: null, max: 7 }).plan).toBe(added.plan);
    const full = pathPlanReduce(START, { type: "USE_CARD", cardId: card.card_id, intoPathKey: null, max: 5 });
    expect(full.refusal).toBe("PATHS_FULL");
    expect(pathPlanRows(full.plan).at(-1)).toMatchObject({ n: null });
    expect(full.plan.paths).toEqual(START.paths);
    // Pressed again once there is room, the same row is ticked.
    const again = reduced(full.plan, { type: "UNTICK", key: "kp05" }, { type: "USE_CARD", cardId: card.card_id, intoPathKey: null, max: 5 });
    expect(pathPlanRows(again).at(-1)).toMatchObject({ n: 5 });
    expect(shown(again)).toHaveLength(shown(START).length + 1);
  });

  it("made the question, the words asked first are the first row, ticked, and no other path is unticked; without room nothing changes", () => {
    const swapped = pathPlanReduce(START, { type: "MAKE_MY_QUESTION", cardId: card.card_id, originalQuestion: "Should they build it?", max: 7 });
    expect(swapped.refusal).toBeNull();
    expect(pathPlanRows(swapped.plan)[0]).toMatchObject({ n: 1, own: true, path: { question: "Should they build it?" } });
    expect(shown(swapped.plan).slice(1).map((row) => row.split(" ")[1])).toEqual(shown(START).map((row) => row.split(" ")[1]));
    expect(swapped.plan.paths).toHaveLength(6);
    expect(swapped.plan.questionSwap).toMatchObject({ cardId: card.card_id, original: "Should they build it?" });
    expect(undone(swapped.plan)).toMatchObject({ paths: START.paths, questionSwap: null });
    const full = pathPlanReduce(START, { type: "MAKE_MY_QUESTION", cardId: card.card_id, originalQuestion: "Should they build it?", max: 5 });
    expect(full).toMatchObject({ plan: START, refusal: "PATHS_FULL" });
  });
});

describe("the words Start reads as the person's own", () => {
  it("the joined words they wrote, also while an AI writes in their place; never an AI's, nor the joined ones", () => {
    expect(pathPlanOwnWords(LINKED)).toEqual([]);
    expect(pathPlanOwnWords(WRITTEN)).toEqual([]);
    expect(pathPlanOwnWords(EDITED)).toEqual([MINE.title, MINE.question]);
    const rewriting = reduced(EDITED, { type: "LINK", key: "kp05", withKey: KEY }, { type: "WRITE_JOINED", key: KEY });
    expect(linkedRow(rewriting).words.state).toBe("WRITING");
    expect(pathPlanOwnWords(rewriting)).toEqual([MINE.title, MINE.question]);
  });
});

describe("which paths overlap", () => {
  it("both rows of a pair name each other, until they are linked together", () => {
    expect([...pathPlanOverlaps(START)]).toEqual([["kp02", "kp04"], ["kp04", "kp02"]]);
    expect(pathPlanOverlaps(LINKED).size).toBe(0);
    expect([...pathPlanOverlaps(reduced(START, { type: "LINK", key: "kp01", withKey: "kp02" }))]).toEqual([["kp02", "kp04"], ["kp04", "kp02"]]);
  });
});

describe("Undo", () => {
  const old = reduced(EDITED, { type: "LINK", key: "kp05", withKey: KEY });
  const failed = reduced(LINKED, { type: "WRITE_JOINED", key: KEY }, { type: "COMBINE_FAILED", key: KEY });
  const own = reduced(START, { type: "ADD_OWN_PATH", text: "Fish", max: 5 });
  const steps: readonly (readonly [string, PathPlan, PathPlanAction])[] = [
    ["tick", START, { type: "TICK", key: "kp06", max: 7 }], ["untick", START, { type: "UNTICK", key: "kp02" }], ["untick inside a link", EDITED, { type: "UNTICK", key: "kp02" }],
    ["the first three", EDITED, { type: "TICK_FIRST", count: 3 }], ["clear all", EDITED, { type: "UNTICK_ALL" }], ["link", START, { type: "LINK", key: "kp01", withKey: "kp02" }],
    ["link one more", EDITED, { type: "LINK", key: "kp01", withKey: KEY }], ["take out", old, { type: "TAKE_OUT", key: "kp05" }], ["take apart", EDITED, { type: "TAKE_APART", key: KEY }],
    ["write", LINKED, { type: "WRITE_JOINED", key: KEY }], ["write over the person's", old, { type: "WRITE_JOINED", key: KEY }], ["type", WRITTEN, { type: "SET_JOINED_WORDS", key: KEY, ...MINE }],
    ["back to the AI's", EDITED, { type: "BACK_TO_AI_WORDS", key: KEY }], ["keep", old, { type: "KEEP_JOINED_WORDS", key: KEY }], ["write it myself", failed, { type: "WRITE_MYSELF", key: KEY }],
    ["add an own path", START, { type: "ADD_OWN_PATH", text: "Fish", max: 7 }], ["remove it", own, { type: "REMOVE_OWN_PATH", key: own.more.at(-1)!.key }]
  ];
  it.each(steps)("%s: one step back, the list and the words are what they were", (_name, plan, action) => {
    const after = pathPlanReduce(plan, action).plan;
    expect(after).not.toBe(plan);
    expect(after.undo).toHaveLength(plan.undo.length + 1);
    const back = undone(after);
    expect(pathPlanRows(back)).toEqual(pathPlanRows(plan));
    expect([back.paths, back.width, back.undo]).toEqual([plan.paths, plan.width, plan.undo]);
  });

  it("letters typed one after another are one step; another press between them starts a new one", () => {
    const typing = reduced(WRITTEN, ...["M", "My", "My w"].map((title) => ({ type: "SET_JOINED_WORDS", key: KEY, title, question: AI.question } as const)));
    expect(typing.undo).toHaveLength(WRITTEN.undo.length + 1);
    expect(written(undone(typing))).toMatchObject({ by: "AI", title: AI.title });
    const after = reduced(typing, { type: "UNTICK", key: "kp01" }, { type: "SET_JOINED_WORDS", key: KEY, title: "My we", question: AI.question });
    expect(after.undo).toHaveLength(typing.undo.length + 2);
  });
});

/** A small random source that gives the same numbers for the same seed, so a failing run can be read again. */
function source(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

describe("any order of presses", () => {
  it("keeps every path exactly once as it was, every row in its place, and the person's words until their own press", () => {
    const seen = { person: 0, startAsked: 0, linked: 0, apart: 0 };
    for (let seed = 1; seed <= 400; seed += 1) {
      const next = source(seed);
      let plan = pathPlanFromMenu(NUCLEAR_MENU, 5, seed % 5 === 0);
      const originals = new Map([...plan.paths, ...plan.more].map((path) => [path.key, path] as const));
      let texts = 0;
      for (let press = 0; press < 40; press += 1) {
        const rows = pathPlanRows(plan);
        const linked = rows.filter((row) => row.kind === "LINKED");
        const anyKey = (): string => rows[next(rows.length)]!.key;
        const inside = linked.flatMap((row) => row.from.map((path) => path.key));
        const joined = linked.length === 0 ? "none" : linked[next(linked.length)]!.key;
        texts += 1;
        const words = { title: `Title ${texts}`, question: `Question ${texts}?` };
        const ai = { title: `AI ${texts}`, question: `AI question ${texts}?`, combineRef: `cmb.${texts}` };
        const action = ([
          { type: "TICK", key: anyKey(), max: 7 }, { type: "UNTICK", key: next(2) === 0 || inside.length === 0 ? anyKey() : inside[next(inside.length)]! },
          { type: "TICK_FIRST", count: 1 + next(7) }, { type: "LINK", key: anyKey(), withKey: anyKey() }, { type: "LINK", key: anyKey(), withKey: joined },
          { type: "TAKE_OUT", key: inside.length === 0 ? "none" : inside[next(inside.length)]! }, { type: "TAKE_APART", key: joined }, { type: "WRITE_JOINED", key: joined },
          { type: "WRITE_JOINED", key: joined, atStart: true }, { type: "JOINED_WORDS_KNOWN", key: joined, ...ai }, { type: "COMBINE_WRITTEN", key: joined, ...ai },
          { type: "COMBINE_WRITTEN", key: joined, ...ai }, { type: "COMBINE_FAILED", key: joined }, { type: "SET_JOINED_WORDS", key: joined, ...words },
          { type: "SET_JOINED_WORDS", key: joined, ...words }, { type: "KEEP_JOINED_WORDS", key: joined }, { type: "WRITE_MYSELF", key: joined }, { type: "BACK_TO_AI_WORDS", key: joined }
        ] satisfies PathPlanAction[])[next(18)]!;
        const { plan: after } = pathPlanReduce(plan, action);
        const at = `seed ${seed}, press ${press}: ${JSON.stringify(action)}`;
        const now = pathPlanRows(after);
        // Every path is there once, exactly as it was, ticked or not, linked or not.
        const all: readonly PlanPath[] = now.flatMap((row) => row.kind === "LINKED" ? row.from : [row.path]);
        expect(all.map((path) => path.key).sort(), at).toEqual([...originals.keys()].sort());
        for (const path of all) expect({ ...path, isNew: false }, at).toEqual(originals.get(path.key));
        // The rows that are paths of their own keep the menu's order; the ticked are numbered 1, 2, 3 as they are sent.
        const alone = now.flatMap((row) => row.kind === "PATH" ? [row.key] : []);
        expect(alone, at).toEqual(MENU_KEYS.filter((key) => alone.includes(key)));
        expect(now.flatMap((row) => row.n === null ? [] : [row.key]), at).toEqual(after.paths.map((path) => path.key));
        expect(after.paths.length, at).toBeLessThanOrEqual(8);
        // Undo of any press gives back the list before it.
        if (after.undo.length === plan.undo.length + 1) expect(pathPlanRows(undone(after)), at).toEqual(rows);
        // The person's words: whatever is linked, taken out, answered or asked at Start, they are still there, letter for letter;
        // only a press on them (typing, Write it again, Back to the AI's words) changes them;
        // two links that both hold their words hold them together once linked.
        for (const row of linked) {
          if (row.words.state !== "WRITTEN" || row.words.by !== "PERSON") continue;
          seen.person += 1;
          const theirPress = action.type === "SET_JOINED_WORDS" || action.type === "BACK_TO_AI_WORDS" || (action.type === "WRITE_JOINED" && action.atStart === undefined);
          if (theirPress && action.key === row.key) continue;
          const same = now.find((one) => one.key === row.key && one.kind === "LINKED");
          if (action.type === "LINK" && after !== plan && [action.key, action.withKey].includes(row.key)) {
            const holds = now.find((one) => one.kind === "LINKED" && row.from.every((path) => one.from.some((other) => other.key === path.key)));
            const words = holds?.kind === "LINKED" && holds.words.state === "WRITTEN" && holds.words.by === "PERSON" ? `${holds.words.title}\n${holds.words.question}` : "";
            expect([words.includes(row.words.title), words.includes(row.words.question)], at).toEqual([true, true]);
            continue;
          }
          if (same === undefined) {
            expect(["TAKE_APART", "TAKE_OUT", "UNTICK", "TICK_FIRST"], at).toContain(action.type);
            continue;
          }
          expect(same.kind === "LINKED" && same.words, at).toMatchObject({ state: "WRITTEN", by: "PERSON", title: row.words.title, question: row.words.question });
        }
        for (const path of pathPlanToWrite(after)) expect(path.wording, at).toBe("FALLBACK");
        if (action.type === "WRITE_JOINED" && action.atStart === true && after !== plan) seen.startAsked += 1;
        if (action.type === "LINK" && after !== plan) seen.linked += 1;
        if (action.type === "TAKE_APART" && after !== plan) seen.apart += 1;
        plan = after;
      }
    }
    // The runs did meet what they are about.
    expect(Math.min(seen.person, seen.startAsked, seen.linked, seen.apart)).toBeGreaterThan(50);
  }, 60_000);
});

/** What every ticked row shows against what Start sends for it, once Start has asked for what is still to be written and got no words. */
function shownAndSent(plan: PathPlan): readonly (readonly [unknown, unknown])[] {
  const sent = pathPlanToStartPaths(plan);
  const toWrite = new Set(pathPlanToWrite(plan).map((path) => path.key));
  return pathPlanRows(plan).filter((row) => row.n !== null).flatMap((row) => {
    const choice = sent[row.n! - 1]!;
    if (row.kind === "PATH") return [[[row.path.title, row.path.question], [choice.title, choice.question]] as const];
    // Words an AI is still to write, or is writing, show no words that would be sent: Start says so instead.
    if (row.words.state !== "WRITTEN" || toWrite.has(row.key)) return [];
    return [[[row.words.title, row.words.question], [choice.title, choice.question]] as const];
  });
}

describe("what is shown is what is sent", () => {
  /** What a page of a release that knows no linking does as it opens a kept question: a writing that was under way has not come. */
  const openedByAnOlderRelease = (plan: PathPlan): PathPlan => ({
    ...plan, paths: plan.paths.map((path) => path.wording === "WRITING" ? { ...path, wording: "FALLBACK" as const, combineRef: null } : path)
  });

  it("the person's words, held while an AI wrote in their place, are theirs again after an older release opened the question", () => {
    const asked = reduced(EDITED, { type: "LINK", key: "kp05", withKey: KEY }, { type: "WRITE_JOINED", key: KEY });
    const back = openedByAnOlderRelease(asked);
    expect(written(back)).toMatchObject({ by: "PERSON", ...MINE });
    const place = linkedRow(back).n - 1;
    expect(pathPlanToStartPaths(back)[place]).toMatchObject(MINE);
    expect(pathPlanOwnWords(back)).toEqual(expect.arrayContaining([MINE.title, MINE.question]));
    expect(pathPlanToWrite(back)).toEqual([]);
    const emptied = openedByAnOlderRelease(reduced(asked, { type: "COMBINE_FAILED", key: KEY }, { type: "SET_JOINED_WORDS", key: KEY, title: MINE.title, question: "" }, { type: "WRITE_JOINED", key: KEY }));
    expect(pathPlanEmptyJoined(emptied)).toEqual({ key: KEY, field: "QUESTION" });
  });

  it("whatever was pressed here or in an older release, in any order, and after Start asked for the rest", () => {
    let compared = 0;
    for (let seed = 1; seed <= 400; seed += 1) {
      const next = source(seed * 7_919);
      let plan = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
      for (let press = 0; press < 40; press += 1) {
        const rows = pathPlanRows(plan);
        const linked = rows.filter((row) => row.kind === "LINKED");
        const anyKey = (): string => rows[next(rows.length)]!.key;
        const joined = linked.length === 0 ? "none" : linked[next(linked.length)]!.key;
        const path = plan.paths[next(Math.max(1, plan.paths.length))];
        const listed = path?.key ?? "none";
        const chip = path?.viewpoints[next(path.viewpoints.length)]?.key ?? "none";
        const text = `${seed}.${press}`;
        const ai = { title: `AI ${text}`, question: `AI question ${text}?`, combineRef: `cmb.${text}` };
        const actions = [
          { type: "TICK", key: anyKey(), max: 7 }, { type: "UNTICK", key: anyKey() }, { type: "LINK", key: anyKey(), withKey: anyKey() }, { type: "LINK", key: anyKey(), withKey: joined },
          { type: "LINK", key: joined, withKey: anyKey() }, { type: "TAKE_APART", key: joined }, { type: "WRITE_JOINED", key: joined }, { type: "WRITE_JOINED", key: joined },
          { type: "COMBINE_WRITTEN", key: joined, ...ai }, { type: "COMBINE_FAILED", key: joined }, { type: "SET_JOINED_WORDS", key: joined, title: `Mine ${text}`, question: `My question ${text}?` },
          { type: "SET_JOINED_WORDS", key: joined, title: `Mine ${text}`, question: `My question ${text}?` }, { type: "KEEP_JOINED_WORDS", key: joined }, { type: "BACK_TO_AI_WORDS", key: joined },
          { type: "ADD_OWN_PATH", text: `Own ${text}`, max: 7 }, { type: "UNDO" }, "OPENED THERE", "OPENED THERE",
          { type: "REWRITE", key: listed, title: `There ${text}`, question: `Written there ${text}?` }, { type: "SPLIT", key: listed }, { type: "MOVE_CHIP", chipKey: chip, toPathKey: next(2) === 0 ? "NEW" : anyKey() },
          { type: "MOVE", key: listed, to: next(5) }, { type: "KEEP_WORDING", key: listed }, { type: "REWORD", key: listed }, { type: "SET_WIDTH", width: 3 + next(5) }
        ] satisfies (PathPlanAction | "OPENED THERE")[];
        const action = actions[next(actions.length)]!;
        plan = action === "OPENED THERE" ? openedByAnOlderRelease(JSON.parse(JSON.stringify(plan)) as PathPlan) : pathPlanReduce(plan, action).plan;
        const asked = pathPlanToWrite(plan).reduce((held, one) => pathPlanReduce(held, { type: "WRITE_JOINED", key: one.key, atStart: true }).plan, plan);
        const started = pathPlanToWrite(plan).reduce((held, one, place) => pathPlanReduce(held, place % 2 === 0 ? { type: "COMBINE_FAILED", key: one.key } : { type: "COMBINE_WRITTEN", key: one.key, ...ai }).plan, asked);
        for (const now of [plan, started]) {
          const at = `seed ${seed}, press ${press}: ${JSON.stringify(action)}`;
          for (const [onScreen, sent] of shownAndSent(now)) {
            expect(sent, at).toEqual(onScreen);
            compared += 1;
          }
          // The personal details check reads every word of the person's that is on screen.
          const own = pathPlanOwnWords(now);
          for (const row of pathPlanRows(now)) {
            if (row.kind === "LINKED" && row.words.state === "WRITTEN" && row.words.by === "PERSON") expect(own, at).toEqual(expect.arrayContaining([row.words.title, row.words.question]));
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(50_000);
  }, 60_000);
});
