// tests/unit/public-dig-items.test.ts
// The end game, stage 2, Task 26c: a dig on a PUBLIC page, and one on a person's private copy of it, keep every item a path settled. Here: what a
// path settles before such a dig (the page's notebook, or the page's newest rewrite in items), the items inside the one check's texts, and what is
// left of them once the digger's version took a text out or changed it. On real PostgreSQL: tests/integration/public-dig-end-game.test.ts and
// tests/integration/path-rewrite-database.test.ts. Every debate, item and point here is made up.
import { describe, expect, it } from "vitest";
import { NotebookSchema, PUBLIC_DIG_TEXT_POINTER, PathSettlesSchema, publicNotebookOf, settledItemsOf, settledTextOf, type Notebook, type PathSettles, type PublicDebate, type PublicMaterial } from "@debateai/contract";
import { DIG_TEXT_POINTER, applyDigVersion, digCheckCallsOf, digPublicTextsOf, digTextMaxChars, isRemovablePointer, offerCheckCallsOf, type DigVersion } from "@debateai/judgement";
import { finishEndGame, itemsOfAVersion } from "../../apps/runner/src/end-game-checks.js";
import { leftoversOf, notebookOf, notebookWithArgued } from "../../apps/runner/src/notebook.js";
import { resultOfRewrite } from "../../apps/runner/src/path-change.js";
import { childStatementOf } from "../../apps/runner/src/path-rewrite-material.js";
import { pageTextTimeOf, publicItemsBeforeOf, settlesMemberOf } from "../../apps/runner/src/public-end-game.js";
import { debateWebPacks } from "../../apps/runner/src/web-packs.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";

type Item = PathSettles["items"][number];
const item = (text: string, over: Partial<Item> = {}): Item => ({ item: text, rests_on: [], disputed: false, other: null, ...over });
const settles = (items: readonly Item[], over: Partial<PathSettles> = {}): PathSettles =>
  PathSettlesSchema.parse({ items, not_taken: [], nothing_settled: items.length === 0 ? "Nothing the answer can use." : null, ...over });

/* ----------------------------------------------------------------- what a path settles before a public dig */

const entry = (ref: string, over: Partial<Notebook["entries"][number]>): Notebook["entries"][number] =>
  ({ ref, kind: "SETTLED", status: "SETTLED", path_id: "b1", path: "The dough", text: "Text", attack: null, page: null, reason: null, node_ids: [], ...over });
const LINE = "Two doughs keep the crumb open.";
const BOOK = [entry("N1", { text: "Flour: 500 g" }), entry("N2", { text: "Yeast: 7 g" }), entry("N3", { text: "Salt: 8 g" }),
  entry("N4", { path_id: "b2", path: "The oven", text: "Oven: 170 °C" }), entry("N5", { kind: "ATTACK", status: "OPEN", attack: "DISPUTED", text: "Yeast alone is enough." })];
/** What the API sealed for the dig: the page's answer with its notebook, its path and the digs on it. */
function pageWith(over: Readonly<{ entries?: readonly Notebook["entries"][number][]; corrected?: true; none?: true; digs?: readonly unknown[]; summary?: string | null }> = {}) {
  const notebook = NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: over.entries ?? BOOK });
  return { paths: [{ ref: "b1", fate: "HELD_UP", line: LINE, summary: over.summary ?? null, points: [], sources: [], written_at: null }], digs: over.digs ?? [],
    ...(over.none === true ? {} : { end_game_base: { end_game: over.corrected === true ? { harm: false, corrected: { answer: ["Corrected words"], details: [] } } : publicEndGame(), notebook } })
  } as unknown as Pick<PublicMaterial, "end_game_base" | "paths" | "digs">;
}
const FROM_THE_PAGE = { kind: "ITEMS", settles: settles([item("Flour: 500 g"), item("Yeast: 7 g"), item("Salt: 8 g")]) };
const row = (over: Readonly<Record<string, unknown>> = {}) => ({ text: { line: "A longer rise helps.", summary: "Two bakes showed it.", fate: "HELD_UP" }, ...over });
const FIRST = settles([item("Flour: 500 g"), item("Yeast: 5 g", { rests_on: ["p1"] })]);

describe("what a path of a public page settles before a dig", () => {
  // Stage 2, Task 33a: the debate's own notebook holds what was left over, the paths' reasons and what two AIs said of a point; the page's holds none of it.
  it("of what the debate left over, a page's notebook has the page's own texts alone: no kind, no reason, no place, nothing two AIs said", () => {
    const [one, two] = [settles([item("Butter: 180 g", { rests_on: ["p1"] })], { not_taken: [{ point: "p2", what: "Use margarine", why: "REASON of the path.", path_id: null },
      { point: "p3", what: "Rise longer", why: "REASON of the other.", path_id: "b2" }] }), settles([item("Butter: 200 g")])];
    const point = (id: string, text: string) => ({ id, text, onId: null, side: "against" as const, trust: null, disputed: false });
    const path = (pathId: "b1" | "b2", title: string, own: PathSettles, points: ReturnType<typeof point>[]) => ({ pathId, rootNodeId: `root-${pathId}`, title, question: `${title}?`, ownWords: [], sources: [], points,
      outcome: { state: "READY" as const, text: { line: LINE, summary: "Two bakes showed it.", fate: "HELD_UP" as const }, what_changed: [], view: null, trust: null, rests_on: [], settled: settledTextOf(own), settles: own } });
    const first = notebookOf({ brief: "A recipe.", gap: { points: [{ text: "How is it stored?", path_id: null }] }, citedExtracts: new Set(),
      packs: debateWebPacks([{ pathRef: "b1", pages: [{ pageId: "PAGE-ID", rank: 1, title: "A home panettone", site: "bakery.example", date: null, readDepth: "whole" }],
        extracts: [{ label: "S1-1", pageId: "PAGE-ID", quote: "The words of the example.", example: true }] }]),
      paths: [path("b1", "The dough", one, [point("p1", "Less butter."), point("p2", "Margarine keeps."), point("p3", "The rise is short."), point("p4", "Use 7 eggs.")]), path("b2", "The oven", two, [])] });
    const conflict = leftoversOf(first)[0]!;
    const book = notebookWithArgued(first, new Map([[conflict.ref, { argument: "ARGUMENT", reply: "REPLY", agrees: false, change: "CHANGE", answerNow: "NOW" }]]));
    expect(new Set(book.entries.map((held) => held.leftover))).toEqual(new Set([undefined, "CONFLICT", "MISPLACED", "UNTAKEN_FIX", "UNUSED_EXAMPLE", "MISSING_PART"]));
    // The answer says nothing of any of them, so the page lists each.
    const { endGame } = finishEndGame({ draft: { title: "Panettone", parts: [{ heading: null, lines: [{ text: "Bake it.", state: "NOT_ARGUED", other: null, why: null, rests_on: [] }] }], choices: [], entries: [],
      would_change: [], would_change_refused: [], why_this_version: "It holds up.", stands_against: "", what_next: "Bake it once.", checking_changed: null }, notebook: book, standing: [], askedFor: "A recipe", harm: false, buildsOn: null,
      textsOfRef: new Map(), alwaysArgued: [] });
    // That list, by hand: were it built wrong, the page's notebook, which is made from it, would agree with it all the same.
    expect(endGame.open.map((held) => [held.text, held.mark, held.dig?.path_id])).toEqual([["Butter: 180 g", "SETTLED_LEFT_OUT", undefined], ["Less butter.", "SETTLED_LEFT_OUT", undefined],
      ["The rise is short.", "NOT_CHECKED", "b2"], ["Use 7 eggs.", "NOT_CHECKED", "b1"], ["Butter: 200 g", "SETTLED_LEFT_OUT", undefined],
      ["\u2068The dough — Butter: 180 g\u2069 / \u2068The oven — Butter: 200 g\u2069 (CHANGE)", "STILL_OPEN", null], ["A home panettone", "FOUND_LEFT_OUT", "b1"], ["How is it stored?", "NOT_CHECKED", null]]);
    const page = { question: "Which panettone?", answer: {}, branches: { paths: [{ path_id: "b1", title: "The dough" }, { path_id: "b2", title: "The oven" }] } } as unknown as PublicDebate;
    const shown = publicNotebookOf(page, endGame, { b1: settledTextOf(one), b2: settledTextOf(two) }, { b1: settledItemsOf(one), b2: settledItemsOf(two) });
    expect(NotebookSchema.parse(shown)).toEqual(shown);
    const pageTexts = new Set(["A recipe", "Butter: 180 g", "Butter: 200 g", ...endGame.open.map((held) => held.text)]);
    for (const held of shown.entries) {
      expect(Object.keys(held).sort()).toEqual(["attack", "kind", "node_ids", "page", "path", "path_id", "reason", "ref", "status", "text"]);
      expect([held.reason, held.page, held.node_ids]).toEqual([null, null, []]);
      expect(pageTexts.has(held.text), held.text).toBe(true);
    }
    expect(shown.entries.some((held) => held.kind === "CONFLICT")).toBe(false);
    expect(JSON.stringify(shown)).not.toMatch(/REASON|ARGUMENT|REPLY|NOW|margarine|S1-1|PAGE-ID|The words of the example/u);
    // The other side of a point two AIs did not agree on is on the page as the open list writes one, in the page's own words.
    expect(shown.entries.filter((held) => held.text.includes("CHANGE")).map((held) => [held.kind, held.status, held.text])).toEqual([["GAP", "OPEN", `${conflict.text} (CHANGE)`]]);
  });

  it("the page's own notebook: every settled entry of that path, as an item that names no point", () => {
    expect(publicItemsBeforeOf(pageWith(), "b1", [], true)).toEqual(FROM_THE_PAGE);
    expect(publicItemsBeforeOf(pageWith(), "B1", [], true)).toEqual(FROM_THE_PAGE);
  });

  it("a disputed entry is never handed on as settled: with its other side, and with none (Rulings 91 and L34)", () => {
    const stored = settledTextOf(settles([item("Butter: 180 g", { disputed: true })]));
    const read = publicItemsBeforeOf(pageWith({ entries: [entry("N1", { text: "Butter: 180 g", other: "200 g", status: "OPEN" }), entry("N2", { text: stored }), entry("N3", { text: "Salt: 8 g", status: "OPEN" })] }), "b1", [], true);
    expect(read).toEqual({ kind: "ITEMS", settles: settles([item("Butter: 180 g", { disputed: true, other: "200 g" }), item("Butter: 180 g", { disputed: true }), item("Salt: 8 g", { disputed: true })]) });
  });

  it("what a debate's path left disputed, from its stored outcome to the start of the first dig on its page: open, with its other side, on every step; what it refused, and why, on none", () => {
    const stored = settles([item("Flour: 500 g"), item("Butter: 180 g", { disputed: true, other: "200 g" }), item("Yeast: 7 g", { disputed: true })],
      { not_taken: [{ point: "p9", what: "Use margarine", why: "It melts, Ana says.", path_id: null }] });
    const nothing = settles([]);
    const page = { question: "Which panettone?", answer: {}, branches: { paths: [{ path_id: "b1", title: "The dough" }, { path_id: "b2", title: "The oven" }] } } as unknown as PublicDebate;
    const texts = { b1: settledTextOf(stored), b2: settledTextOf(nothing) };
    const game = publicEndGame({ open: [{ text: "Butter: 180 g (200 g)", mark: "STILL_OPEN", would_change: null }, { text: "Nothing the answer can use.", mark: "NOT_CHECKED", would_change: null }] });
    const notebook = publicNotebookOf(page, game, texts, { b1: settledItemsOf(stored), b2: settledItemsOf(nothing) });
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    expect(notebook.entries.slice(1).map((one) => [one.kind, one.status, one.path_id, one.text, one.other ?? null])).toEqual([["SETTLED", "SETTLED", "b1", "Flour: 500 g", null],
      ["SETTLED", "OPEN", "b1", "Butter: 180 g", "200 g"], ["SETTLED", "OPEN", "b1", "Yeast: 7 g", null], ["GAP", "NOT_ARGUED", "b2", "Nothing the answer can use.", null]]);
    expect(JSON.stringify(notebook)).not.toMatch(/margarine|melts/u);
    const start = pageWith({ entries: notebook.entries });
    expect(publicItemsBeforeOf(start, "b1", [], true)).toEqual({ kind: "ITEMS", settles: { ...stored, not_taken: [] } });
    expect(publicItemsBeforeOf(start, "b2", [], true)).toEqual({ kind: "NONE" });
    // A page whose paths say what they settled in one text only: a line each, as before.
    expect(publicNotebookOf(page, game, { b1: "Flour: 500 g" }, {}).entries[1]).toMatchObject({ status: "SETTLED", text: "Flour: 500 g" });
  });

  // Final review of stage 2, F Important 2.
  it("where the row of the page's own text is gone, the items the page shows there count, and never an older row's; a page that shows none leaves a text only", () => {
    const shown = (items: unknown) => {
      const page = pageWith();
      return { ...page, end_game_base: { ...page.end_game_base!, page_items: { b1: { written_at: "2026-12-24T10:00:00.123Z", items } } } } as typeof page;
    };
    const page = shown([{ text: "Flour: 450 g", open: false, other: null }, { text: "Butter: 180 g", open: true, other: "200 g" }]);
    const ofThePage = { kind: "ITEMS", settles: settles([item("Flour: 450 g"), item("Butter: 180 g", { disputed: true, other: "200 g" })]) };
    expect(publicItemsBeforeOf(page, "b1", ["PAGE"], true)).toEqual(ofThePage);
    expect(publicItemsBeforeOf(page, "B1", [row()], true)).toEqual(ofThePage);
    // A newer row that says it in items counts first; a newer one nobody can tell of leaves a text only.
    expect(publicItemsBeforeOf(page, "b1", [row({ settles: FIRST })], true)).toEqual({ kind: "ITEMS", settles: FIRST });
    expect(publicItemsBeforeOf(page, "b1", ["LATER"], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(shown(null), "b1", ["PAGE"], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(shown([]), "b1", ["PAGE"], true)).toEqual({ kind: "NONE" });
    expect([pageTextTimeOf(page, "B1"), pageTextTimeOf(page, "b2"), pageTextTimeOf(pageWith(), "b1")]).toEqual([Date.parse("2026-12-24T10:00:00.123Z"), null, null]);
  });

  it("the page's newest rewrite in items; one without items is passed over; one the page does not show yet is read by nobody and leaves a text only", () => {
    const newest = settles([item("Flour: 450 g")]);
    expect(publicItemsBeforeOf(pageWith(), "b1", [row({ settles: newest }), row({ settles: FIRST })], true)).toEqual({ kind: "ITEMS", settles: newest });
    expect(publicItemsBeforeOf(pageWith(), "b1", [row(), row({ settles: FIRST })], true)).toEqual({ kind: "ITEMS", settles: FIRST });
    expect(publicItemsBeforeOf(pageWith(), "b1", ["LATER", row({ settles: FIRST })], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(pageWith(), "b1", [row({ settles: { items: "none" } }), row({ settles: FIRST })], true)).toEqual({ kind: "TEXT_ONLY" });
  });

  it("the notebook holds the path's own text, since a dig changed it without items: a text only, never the text as an item", () => {
    const [line, summary] = ["A longer rise helps.", "Two bakes showed it."];
    const changed = [entry("N1", { text: line }), entry("N2", { text: summary })];
    expect(publicItemsBeforeOf(pageWith({ entries: changed }), "b1", [row()], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(pageWith({ entries: changed, digs: [{ position_ref: "b1", line, summary }] }), "b1", [], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(pageWith({ entries: [entry("N1", { text: LINE })] }), "b1", [], true)).toEqual({ kind: "TEXT_ONLY" });
  });

  it("a page staff corrected, one without a notebook, and a list over the limits give no items; a path that settled nothing says so", () => {
    expect(publicItemsBeforeOf(pageWith({ corrected: true }), "b1", [row({ settles: FIRST })], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(pageWith({ none: true }), "b1", [], true)).toEqual({ kind: "TEXT_ONLY" });
    const many = Array.from({ length: 61 }, (_, at) => entry(`N${String(at + 1)}`, { text: `Step ${String(at)}: rest` }));
    expect(publicItemsBeforeOf(pageWith({ entries: many }), "b1", [], true)).toEqual({ kind: "TEXT_ONLY" });
    expect(publicItemsBeforeOf(pageWith(), "b3", [], true)).toEqual({ kind: "NONE" });
    // A dig's own path may bear the name of a path of the first debate: the page's notebook says nothing of it.
    expect(publicItemsBeforeOf(pageWith(), "b1", [], false)).toEqual({ kind: "NONE" });
  });

  it("goes with the path: the items, null for none, and no member at all for a text only; the level above reads them after the path's words", () => {
    expect(settlesMemberOf({ kind: "ITEMS", settles: FIRST })).toEqual({ settles: FIRST });
    expect(settlesMemberOf({ kind: "NONE" })).toEqual({ settles: null });
    expect(settlesMemberOf({ kind: "TEXT_ONLY" })).toEqual({});
    expect(childStatementOf({ line: "A.", summary: "B.", ...settlesMemberOf({ kind: "ITEMS", settles: FIRST }) })).toContain("Yeast: 5 g");
    expect(childStatementOf({ line: "A.", summary: null, ...settlesMemberOf({ kind: "TEXT_ONLY" }) })).toBe("A.");
  });
});

/* ----------------------------------------------------------------- the check's texts, and the digger's version */

const ALL_FIVE = ["items/0/item", "items/12/other", "not_taken/0/what", "not_taken/119/why", "nothing_settled"];
const NAMED = "Butter: 170 g, as Jane Roe weighs it";
const before180 = [item("Butter: 180 g", { rests_on: ["old"] }), item("Salt: 8 g")];
const AFTER = settles([item(NAMED, { rests_on: ["d1"], disputed: true, other: "200 g, says John Roe" }), item("Salt: 8 g"), item("Malt: 5 g", { rests_on: ["d2"] })],
  { not_taken: [{ point: "d3", what: "Use margarine", why: "It melts, says Ann Roe.", path_id: null }, { point: "d4", what: "Bake it colder", why: "It dries out.", path_id: null }] });
const ROW = Object.freeze({ ...row(), what_changed: ["The dig weighed the butter."], dig_paths: [{ position_ref: "d1", line: "Less butter holds.", fate: "HELD_UP" }],
  public_points: [], result: "SETTLED", settles: AFTER });
const version = (over: Partial<DigVersion> = {}): DigVersion => ({ texts: [], remove_texts: [], drop_sources: [], ...over });
const versionThatRemoves = (...pointers: string[]) => version({ remove_texts: pointers });
/** The runner's finder for a row: the earlier item that stands at a place of its items. `d1` and `d2` are the dig's points. */
const earlier = (items: readonly Item[], judged: Readonly<{ settles: PathSettles }> = ROW) => (at: number) => ofVersion(items, judged.settles, [`items/${String(at)}/item`]).before(at);
const ofVersion = (items: readonly Item[], judged: PathSettles, removed: readonly string[], refused: readonly string[] = []) =>
  itemsOfAVersion({ earlier: items, row: judged, removed, refused: (one) => refused.includes(one.item), digPoints: new Set(["d1", "d2"]), edited: [] });
/** The items as the runner leaves them once a version took texts out, and what it logs of them. */
const after = (items: readonly Item[], judged: PathSettles, removed: readonly string[], refused: readonly string[] = []) => {
  const found = ofVersion(items, judged, removed, refused);
  const applied = applyDigVersion({ ...ROW, settles: judged }, versionThatRemoves(...removed), [], undefined, found.before) as { settles?: PathSettles };
  const { settles: whole, back, left, gone } = found.whole(applied.settles ?? { items: [], not_taken: [], nothing_settled: null });
  return { items: whole.items, not_taken: whole.not_taken, back, left, gone };
};
const settlesOf = (applied: Readonly<Record<string, unknown>>) => applied.settles as PathSettles;
const runnersResultOf = (after: Readonly<Record<string, unknown>>): string => {
  const text = after.text as { line: string; summary: string; fate: "HELD_UP" };
  return resultOfRewrite({ ...text, settles: settles(before180) }, { ...text, ...(after.settles === undefined ? {} : { settles: after.settles as PathSettles }) });
};

describe("the one check reads a path's items", () => {
  it("five kinds of text, each with its own limit; every one but `nothing_settled` may be taken out", () => {
    expect(ALL_FIVE.map((pointer) => [isRemovablePointer(pointer), digTextMaxChars(pointer)])).toEqual([[true, 400], [true, 400], [true, 200], [true, 600], [false, 2_000]]);
    for (const pointer of ALL_FIVE) expect([DIG_TEXT_POINTER.test(pointer), PUBLIC_DIG_TEXT_POINTER.test(pointer)], pointer).toEqual([true, true]);
  });

  it("every item, its other side, every objection not taken and its reason are among the texts it reads; a row without items reads as before", () => {
    const { settles: _settles, ...without } = ROW;
    const read = digPublicTextsOf(ROW)!.texts;
    const plain = digPublicTextsOf(without)!.texts;
    expect(read.filter((one) => !plain.some((other) => other.pointer === one.pointer))).toEqual([
      { pointer: "items/0/item", text: NAMED }, { pointer: "items/0/other", text: "200 g, says John Roe" }, { pointer: "items/1/item", text: "Salt: 8 g" }, { pointer: "items/2/item", text: "Malt: 5 g" },
      { pointer: "not_taken/0/what", text: "Use margarine" }, { pointer: "not_taken/0/why", text: "It melts, says Ann Roe." },
      { pointer: "not_taken/1/what", text: "Bake it colder" }, { pointer: "not_taken/1/why", text: "It dries out." }]);
    expect(read.filter((one) => plain.some((other) => other.pointer === one.pointer))).toEqual(plain);
    expect(digPublicTextsOf({ ...without, settles: settles([]) })!.texts).toContainEqual({ pointer: "nothing_settled", text: "Nothing the answer can use." });
    // In the calls that judge the path's own texts, so a point's id is never sent.
    const sent = digCheckCallsOf(digPublicTextsOf(ROW)!).filter((call) => call.part === "REWRITTEN_PATH").flatMap((call) => call.texts.map((one) => one.pointer));
    expect(sent).toEqual(expect.arrayContaining(["items/0/item", "items/0/other", "not_taken/1/why"]));
    expect(JSON.stringify(digCheckCallsOf(digPublicTextsOf(ROW)!))).not.toContain('"d3"');
  });
});

describe("the digger's version of a row in items", () => {
  it("every item the page had stands after a text was taken out: one the digger had put in their own words, and one whose reason for going went", () => {
    const [step, salt] = [item("Bake 30 minutes at 230 °C", { rests_on: ["old"] }), item("Salt: 8 g")];
    const own = item("Leave it in for longer in a cooler oven", { rests_on: ["d1"] });
    expect(after([step, salt], settles([own, salt]), ["items/0/item"])).toEqual({ items: [step, salt], not_taken: [], back: 1, left: 0, gone: [] });
    // Nothing else is left: the items stand again, and the reasons that were not refused with them.
    const reason = { point: "d3", what: "Use margarine", why: "It melts.", path_id: null };
    expect(after([step], settles([own], { not_taken: [reason] }), ["items/0/item"])).toEqual({ items: [step], not_taken: [reason], back: 0, left: 0, gone: [] });
    // Its reason refused, whichever of the two texts was named; an item whose reason stands is not put back.
    const noStep = settles([salt], { not_taken: [{ ...reason, what: step.item }] });
    for (const removed of ["not_taken/0/what", "not_taken/0/why"]) expect(after([step, salt], noStep, [removed])).toEqual({ items: [step, salt], not_taken: [], back: 1, left: 0, gone: [] });
    expect(after([step, salt], settles([salt, own], { not_taken: [{ ...reason, what: step.item }] }), ["items/1/item"]))
      .toEqual({ items: [salt], not_taken: [{ ...reason, what: step.item }], back: 0, left: 0, gone: [{ place: 1, madeByTheDig: true }] });
    // Its own words refused: it does not come back, and is not told as the dig's.
    expect(after([step, salt], settles([own, salt]), ["items/0/item"], [step.item])).toEqual({ items: [salt], not_taken: [], back: 0, left: 1, gone: [{ place: 0, madeByTheDig: false }] });
    // A version that takes no item and no reason out changes nothing.
    expect(ofVersion([step, salt], settles([own, salt]), ["items/0/other", "summary"]).takesOut).toBe(false);
  });

  it("an item put back moves the ones after it, and the runner can say where each went", () => {
    const [flour, salt, malt] = [item("Flour: 500 g"), item("Salt: 8 g"), item("Malt: 5 g", { rests_on: ["d2"] })];
    const judged = settles([salt, malt], { not_taken: [{ point: "d3", what: flour.item, why: "Not now.", path_id: null }] });
    const whole = ofVersion([flour, salt], judged, ["not_taken/0/why"]).whole({ ...judged, not_taken: [] });
    expect(whole.settles.items).toEqual([flour, salt, malt]);
    expect([0, 1].map(whole.placeOf)).toEqual([1, 2]);
  });

  it("an item taken out goes back to what it was before the dig, in its place; the one the dig made goes; nothing of the removed text stays", () => {
    const back = applyDigVersion(ROW, versionThatRemoves("items/0/item", "items/2/item"), [], undefined, earlier(before180));
    expect(settlesOf(back).items).toEqual([before180[0], AFTER.items[1]]);
    expect(settlesOf(back).not_taken).toEqual(AFTER.not_taken);
    for (const checked of [back, applyDigVersion(ROW, versionThatRemoves("items/0/item", "items/2/item"), [])]) {
      for (const removed of [NAMED, "Jane Roe", "John Roe", "Malt"]) expect(JSON.stringify(checked), removed).not.toContain(removed);
    }
    // The same item as before the dig, refused: it does not come back; nor does one that stands there already.
    expect(settlesOf(applyDigVersion(ROW, versionThatRemoves("items/1/item"), [], undefined, earlier(before180))).items.map((one) => one.item)).toEqual([NAMED, "Malt: 5 g"]);
    const twice = { ...ROW, settles: settles([item("Butter: 180 g"), item("Butter: 170 g")]) };
    expect(settlesOf(applyDigVersion(twice, versionThatRemoves("items/1/item"), [], undefined, earlier(before180, twice))).items).toEqual([item("Butter: 180 g")]);
    expect(ROW.settles.items).toHaveLength(3);
  });

  it.each([["Bake 30 minutes at 230 °C", "Bake 45 minutes at 200 °C"], ["Butter: 180 g", "Butter: none"], ["Flour: 500 g", "Plain flour: 500 g"],
    ["Choose the small plan", "Choose the small plan for one year"], ["Butter: 180 g", "Butter: 170 g"]])("%s, which the dig made %s, goes back by its place", (was, now) => {
    const judged = { ...ROW, settles: settles([item("Salt: 8 g"), item(now, { rests_on: ["d1"] })]) };
    const held = [item(was, { rests_on: ["old"] }), item("Salt: 8 g")];
    expect(settlesOf(applyDigVersion(judged, versionThatRemoves("items/1/item"), [], undefined, earlier(held, judged))).items).toEqual([item("Salt: 8 g"), held[0]]);
  });

  it("without an other side the item stays disputed; without its objection or its reason the whole refusal goes", () => {
    const applied = settlesOf(applyDigVersion(ROW, versionThatRemoves("items/0/other", "not_taken/0/why"), []));
    expect(applied.items[0]).toEqual(item(NAMED, { rests_on: ["d1"], disputed: true }));
    expect(applied.not_taken).toEqual([AFTER.not_taken[1]]);
    expect(JSON.stringify(applied)).not.toMatch(/John Roe|Ann Roe|margarine/u);
    expect(settlesOf(applyDigVersion(ROW, versionThatRemoves("not_taken/1/what"), [])).not_taken).toEqual([AFTER.not_taken[0]]);
  });

  it("a reworded text is reworded where it is stored, on one line; the marks follow the texts", () => {
    const applied = applyDigVersion(ROW, version({ texts: [{ pointer: "items/2/item", text: "Malt:\n4 g" }, { pointer: "items/0/other", text: "200 g" },
      { pointer: "not_taken/1/why", text: "It dries." }], remove_texts: ["items/1/item", "not_taken/0/what"] }), [{ pointer: "items/0/other", by: "AUTHOR" }, { pointer: "not_taken/1/why", by: "CHECK" }]);
    expect(settlesOf(applied)).toEqual({ ...AFTER, items: [{ ...AFTER.items[0]!, other: "200 g" }, { ...AFTER.items[2]!, item: "Malt: 4 g" }], not_taken: [{ ...AFTER.not_taken[1]!, why: "It dries." }] });
    expect(PathSettlesSchema.safeParse(settlesOf(applied)).success).toBe(true);
    expect(applied.edited).toEqual([{ pointer: "items/0/other", by: "AUTHOR" }, { pointer: "not_taken/0/why", by: "CHECK" }]);
    const nothing = applyDigVersion({ ...ROW, settles: settles([]) }, version({ texts: [{ pointer: "nothing_settled", text: "Nothing yet." }] }), []);
    expect(settlesOf(nothing)).toEqual(settles([], { nothing_settled: "Nothing yet." }));
  });

  it("no item left: the path says nothing in items any more", () => {
    const one = { ...ROW, settles: settles([item("Malt: 5 g", { rests_on: ["d2"] })]) };
    expect(applyDigVersion(one, versionThatRemoves("items/0/item"), [])).not.toHaveProperty("settles");
    expect(applyDigVersion(one, versionThatRemoves("items/0/item"), [], undefined, earlier([], one))).not.toHaveProperty("settles");
  });

  it("the result word follows the items: a row whose only change was the item taken out moved nothing", () => {
    const only = { ...ROW, settles: settles([item("Butter: 170 g", { rests_on: ["d1"] }), item("Salt: 8 g")]) };
    expect(applyDigVersion(only, versionThatRemoves("items/0/item"), [], runnersResultOf, earlier(before180, only)).result).toBe("UNMOVED");
    expect(applyDigVersion(only, version({ texts: [{ pointer: "items/0/item", text: "Butter: 180 g" }] }), [], runnersResultOf, earlier(before180)).result).toBe("UNMOVED");
    // Not asked for the rule (the API's one use counts calls alone), and nothing of the items touched: the word stays.
    expect(applyDigVersion(only, versionThatRemoves("items/0/item"), []).result).toBe("SETTLED");
    expect(applyDigVersion(only, version({ texts: [{ pointer: "line", text: "It helps." }] }), [], () => "UNMOVED", earlier(before180)).result).toBe("SETTLED");
  });

  it("a row without items keeps every byte a version gave it before", () => {
    const { settles: _settles, ...without } = ROW;
    const change = version({ texts: [{ pointer: "summary", text: "One bake showed it." }], remove_texts: ["what_changed/0"] });
    const today = { ...without, text: { ...without.text, summary: "One bake showed it." }, what_changed: [], edited: [{ pointer: "summary", by: "CHECK" }] };
    for (const finder of [undefined, earlier(before180)]) {
      expect(JSON.stringify(applyDigVersion(without, change, [{ pointer: "summary", by: "CHECK" }], undefined, finder))).toBe(JSON.stringify(today));
    }
  });

  it("the API's count of the small check's calls is the runner's, which puts the earlier item back", () => {
    const offered = versionThatRemoves("items/0/item");
    const calls = [undefined, earlier(before180)].map((finder) => offerCheckCallsOf(digPublicTextsOf(applyDigVersion(ROW, offered, [], undefined, finder))!, offered)!.length);
    expect(calls).toEqual([1, 1]);
  });
});
