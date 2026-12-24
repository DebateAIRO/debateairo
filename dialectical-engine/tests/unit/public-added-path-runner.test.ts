// tests/unit/public-added-path-runner.test.ts
// A dig on a card under a public debate's main question adds one path, named after the card ("added:w", "added:o:<n>", "added:more-kp<nn>").
// What the runner does with it, by code alone: the path its writer starts from (the card's text, when the path is not on the page yet), that a
// new path's first text always counts as a change (so the main answer is always rewritten), and that the main answer's writer weighs a path added
// after the dig's copy of the page was made. The database side runs in tests/integration/public-tree-flow.test.ts. Every text here is made up.
import { describe, expect, it } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import { publicAddedPathRefOf, type PublicMaterial, type PublicMaterialPath, type StoryFate } from "@debateai/contract";
import { buildInvestigationDossier } from "../../apps/runner/src/investigation-dossier.js";
import { levelReallyChanged } from "../../apps/runner/src/path-climb.js";
import { dugPointOf, type PathRewriteDigPath } from "../../apps/runner/src/path-rewrite-material.js";
import { addedCardPathOf, dossierFromMaterial, publicParentPathOf, publicPathBeforeOf } from "../../apps/runner/src/public-tree-sources.js";

const AT = "2026-12-02T10:00:00.000Z";
const LATER = "2026-12-02T11:00:00.000Z";
const CHANGE = "If winter ridership fell by half, the answer would change.";
const LEFT_OUT = "Would a bridge serve the town better than a second pier?";
const ADDED_LINE = "Partly: a pier helps only while winter ridership holds.";

const path = (ref: string, line: string, extra: Partial<PublicMaterialPath> = {}): PublicMaterialPath => ({ ref, story_line: line, story_fate: "HELD_UP", line, summary: null,
  fate: "HELD_UP", written_at: null, points: [{ id: `${ref}-p1`, text: "Queues run long at rush hour.", on_id: null, side: "for", disputed: false }], extracts: [], ...extra });

const MATERIAL: PublicMaterial = Object.freeze({
  v: 1, publication_ref: "11111111-1111-4111-8111-111111111111", as_of: AT, question: "Should Harbour Town build a second ferry pier?", language: "en",
  answer: { headline: "Probably yes.", summary: "A second pier would cut the queues.", change: CHANGE, confidence: null },
  main_answer: null, paths: [path("b1", "Yes: a second pier would cut the queues.")], digs: [], earlier_report: null
});

type Newer = ReadonlyMap<string, Readonly<{ written_at: string; line: string; summary: string; fate: StoryFate }>>;
const NONE: Newer = new Map();

/** The path a level starts from, read as the runner reads it. */
function startOf(positionRef: string, input: Readonly<{ material?: PublicMaterial; newer?: Newer; own?: readonly PathRewriteDigPath[] }> = {}) {
  const parent = publicParentPathOf({ material: input.material ?? MATERIAL, positionRef, ownPaths: async () => input.own ?? [], newer: async () => input.newer ?? NONE });
  return { parent };
}
/** The dig's own copy, with the card the API sealed into it when it admitted the dig. */
const sealed = (place: string, text: string): PublicMaterial => ({ ...MATERIAL, card: { place, text } });
const unreadCode = async (parent: Promise<unknown>): Promise<string | null> => parent.then(() => null, (error: unknown) => error instanceof TypedDomainError ? error.code : "OTHER");

describe("the path a dig on a card under the main question starts from", () => {
  it("what would change the answer: the copy's own text, with no summary, no points and no sources, as a path that is new", async () => {
    const { parent } = startOf(publicAddedPathRefOf("w")!);
    expect(await parent).toEqual({ positionRef: "added:w", answerVersion: 1, line: CHANGE, summary: null, fate: "SET_ASIDE", points: [], extracts: [], newPath: true });
  });

  it("the card the API sealed into the dig's copy is preferred: a path left out before Start, an objection, and what would change the answer", async () => {
    expect(await startOf(publicAddedPathRefOf("more-kp07")!, { material: sealed("more-kp07", `  ${LEFT_OUT} `) }).parent)
      .toMatchObject({ positionRef: "added:more-kp07", line: LEFT_OUT, summary: null, fate: "SET_ASIDE", points: [], extracts: [], newPath: true });
    expect(await startOf(publicAddedPathRefOf("o:0")!, { material: sealed("o:0", "Winter storms close the pier.") }).parent)
      .toMatchObject({ positionRef: "added:o:0", line: "Winter storms close the pier.", newPath: true });
    expect(await startOf("added:w", { material: sealed("w", "The page's own words for it.") }).parent).toMatchObject({ line: "The page's own words for it." });
    // The sealed card is another card's: not this card's text, so nothing is made up (what would change the answer keeps the copy's own).
    expect(await unreadCode(startOf(publicAddedPathRefOf("more-kp08")!, { material: sealed("more-kp07", LEFT_OUT) }).parent)).toBe("PUBLIC_TREE_SOURCE_UNREAD");
    expect(await startOf("added:w", { material: sealed("o:0", "Winter storms close the pier.") }).parent).toMatchObject({ line: CHANGE });
  });

  it("several linked cards: the words of them all, a line each, as one new path that says it is of several; an allowed contribution's newer text stands instead", async () => {
    const together: PublicMaterial = { ...MATERIAL, card: { place: "w", text: ` ${CHANGE}`, linked: [{ place: "o:0", text: "Winter storms close the pier. " }] } };
    const both = `${CHANGE}\nWinter storms close the pier.`;
    const parent = await startOf("added:w", { material: together }).parent;
    expect(parent).toMatchObject({ positionRef: "added:w", line: both, newPath: true, cardsTogether: true });
    expect(dugPointOf({ positionRef: "added:w", parent, picks: [] })).toEqual({ kind: "CARDS_TOGETHER", text: both });
    // One card alone is as before.
    const alone = await startOf("added:w", { material: sealed("w", CHANGE) }).parent;
    expect(alone).not.toHaveProperty("cardsTogether");
    expect(dugPointOf({ positionRef: "added:w", parent: alone, picks: [] })).toEqual({ kind: "WOULD_CHANGE", text: CHANGE });
    const newer = await startOf("added:w", { material: together, newer: new Map([["added:w", { written_at: LATER, line: ADDED_LINE, summary: "S.", fate: "HELD_UP" }]]) }).parent;
    expect(newer).toMatchObject({ line: ADDED_LINE });
    for (const mark of ["newPath", "cardsTogether"]) expect(newer).not.toHaveProperty(mark);
  });

  it("without a sealed card, an objection and a path left out before Start have nothing to start from: the copy holds neither list", async () => {
    expect(await unreadCode(startOf(publicAddedPathRefOf("o:0")!).parent)).toBe("PUBLIC_TREE_SOURCE_UNREAD");
    expect(await unreadCode(startOf(publicAddedPathRefOf("more-kp07")!).parent)).toBe("PUBLIC_TREE_SOURCE_UNREAD");
  });

  it("a pick is never read as a card's text: none of the card's readers has a way to the dig's picks", () => {
    for (const reader of [publicParentPathOf, publicPathBeforeOf, addedCardPathOf]) expect(String(reader), reader.name).not.toMatch(/\bpicks?\b/u);
  });

  it("what would change the answer, on a copy with no answer or an empty line: nothing to start from", async () => {
    expect(await unreadCode(startOf("added:w", { material: { ...MATERIAL, answer: null } }).parent)).toBe("PUBLIC_TREE_SOURCE_UNREAD");
    expect(await unreadCode(startOf("added:w", { material: { ...MATERIAL, answer: { ...MATERIAL.answer!, change: "   " } } }).parent)).toBe("PUBLIC_TREE_SOURCE_UNREAD");
  });

  it("a reference that names no card and is not on the page stays unread, as before, whatever card the copy was sealed with", async () => {
    for (const ref of ["c9", "added:x", "added:o:01", "more-kp07"]) {
      expect(await unreadCode(startOf(ref, { material: sealed("more-kp07", LEFT_OUT) }).parent), ref).toBe("PUBLIC_TREE_SOURCE_UNREAD");
    }
  });

  it("an added path already on the page is read from the copy, as any path: a later dig rewrites it, not the card", async () => {
    const material = { ...MATERIAL, paths: [...MATERIAL.paths, path("added:w", ADDED_LINE, { summary: "Winter ridership decides it.", fate: "PARTLY_HELD", written_at: AT, points: [] })] };
    const { parent } = startOf("added:w", { material });
    expect(await parent).toEqual({ positionRef: "added:w", answerVersion: 1, line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD", points: [], extracts: [] });
  });

  it("an added path that landed after the copy was made is read at its newest text, as any path: not the card, and not new", async () => {
    const newer: Newer = new Map([["added:w", { written_at: LATER, line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD" as const }]]);
    const { parent } = startOf("added:w", { newer });
    expect(await parent).toEqual({ positionRef: "added:w", answerVersion: 1, line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD", points: [], extracts: [] });
  });

  it("a path of the page is read as before, at its newest text", async () => {
    const newer: Newer = new Map([["b1", { written_at: LATER, line: "Partly: only at rush hour.", summary: "Rush hour alone.", fate: "PARTLY_HELD" as const }]]);
    expect(await startOf("b1").parent).toMatchObject({ positionRef: "b1", line: "Yes: a second pier would cut the queues.", summary: null, fate: "HELD_UP", points: [{ id: "b1-p1" }] });
    expect(await startOf("b1", { newer }).parent).toMatchObject({ line: "Partly: only at rush hour.", summary: "Rush hour alone.", fate: "PARTLY_HELD" });
    expect("newPath" in await startOf("b1").parent).toBe(false);
  });
});

describe("a new path's first text is always a change", () => {
  const after = { line: CHANGE, summary: "The dig found nothing either way.", fate: "SET_ASIDE" as const };
  it("a path that was not there before: whatever its first text says, the climb and the main answer go on", () => {
    expect(levelReallyChanged({ line: CHANGE, summary: null, fate: "SET_ASIDE", newPath: true }, after)).toBe(true);
  });
  it("any other path: code's rule, as before (the same words and fate are no change)", () => {
    expect(levelReallyChanged({ line: CHANGE, summary: null, fate: "SET_ASIDE" }, after)).toBe(false);
    expect(levelReallyChanged({ line: CHANGE, summary: null, fate: "HELD_UP" }, after)).toBe(true);
  });
  it("what it settles, item by item, is compared only where both texts have it; a new path is a change either way", () => {
    const settles = { items: [{ item: "Butter: 180 g", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null };
    const other = { ...settles, items: [{ ...settles.items[0]!, item: "Butter: 170 g" }] };
    const before = { line: CHANGE, summary: null, fate: "SET_ASIDE" as const };
    expect(levelReallyChanged(before, { ...after, settles })).toBe(false);
    expect(levelReallyChanged({ ...before, settles }, { ...after, settles: other })).toBe(true);
    expect(levelReallyChanged({ ...before, settles, newPath: true }, { ...after, settles })).toBe(true);
  });
});

describe("the main answer's writer weighs a path added after the dig's copy was made", () => {
  const newer: Newer = new Map([
    ["added:w", { written_at: LATER, line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD" as const }],
    ["c9", { written_at: LATER, line: "A dig's own path, not one of the debate's.", summary: "Not a first-level path.", fate: "FELL" as const }]
  ]);

  it("a newer text on an added reference the copy does not hold is a first-level path, at that text, with no points", () => {
    const input = dossierFromMaterial(MATERIAL, { newer, earlier: null });
    expect(input.first.paths.map((one) => one.ref)).toEqual(["b1", "added:w"]);
    // It starts as its card, whose text the copy holds.
    expect(input.first.paths[1]).toEqual({ ref: "added:w", storyLine: CHANGE, storyFate: "SET_ASIDE", points: [], sources: [],
      current: { line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD" } });
    // The answer's material takes a path with no points: it is in the first debate's paths the writer reads.
    const built = buildInvestigationDossier(input);
    expect(built.kind).toBe("BUILT");
    const first = JSON.parse(built.kind === "BUILT" ? built.material.answerWriter.find((field) => field.name === "first_debate")!.content : "{}") as { paths: { line: string }[] };
    expect(first.paths.map((one) => one.line)).toEqual(["Yes: a second pier would cut the queues.", ADDED_LINE]);
  });

  it("an added path whose card's text the copy does not hold starts at its newest text", () => {
    const objection: Newer = new Map([["added:o:0", { written_at: LATER, line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD" as const }]]);
    expect(dossierFromMaterial(MATERIAL, { newer: objection, earlier: null }).first.paths[1]).toMatchObject({ ref: "added:o:0", storyLine: ADDED_LINE, storyFate: "PARTLY_HELD" });
  });

  it("an added path the copy already holds is not given twice; without a newer text nothing is added", () => {
    const material = { ...MATERIAL, paths: [...MATERIAL.paths, path("added:w", "Partly: an older text.", { written_at: AT, points: [] })] };
    const input = dossierFromMaterial(material, { newer, earlier: null });
    expect(input.first.paths.map((one) => one.ref)).toEqual(["b1", "added:w"]);
    expect(input.first.paths[1]!.current).toEqual({ line: ADDED_LINE, summary: "Winter ridership decides it.", fate: "PARTLY_HELD" });
    expect(dossierFromMaterial(MATERIAL, { earlier: null }).first.paths.map((one) => one.ref)).toEqual(["b1"]);
  });
});
