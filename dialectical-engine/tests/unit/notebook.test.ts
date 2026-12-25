// tests/unit/notebook.test.ts
// The end game, stage 1, Task 2 (design 2026-12-22, part 4): THE NOTEBOOK OF A DEBATE, built by code from what the run stored. Its entries'
// order, kinds and statuses; no entry cut; an example once per page across the paths, named by the page's title; what counts as an example
// (Ruling 9); an example not read in full; and the notebook after a dig: the dug path's settled entries replaced, every other ref kept, no
// ref used again. Stage 2, Task 33a: what the debate left over, by its kind, and what the notebook says once it is argued. Task 33b: the notebook
// after a dig, item by item. Data made up.
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { END_GAME_LIMITS, EndGameSourceSchema, NotebookSchema, PathSettlesSchema, settledTextOf, wholeText, type Notebook, type NotebookEntry, type PathOutcome, type PathSettles } from "@debateai/contract";
import { notebookForAi, type LeftoverArgued } from "@debateai/story";
import type { PathId } from "@debateai/kernel";
import { examplePageIdsOf, exampleSourcesOf, isExampleExtract, leftoversOf, notebookAfterDig, notebookOf, notebookWithArgued, notebookWithLeftOpen, notebookWithPointClosed, notebookWithPublicDig, refsOfPoint, withExamplesNotRead, type DigForNotebook, type DigPack } from "../../apps/runner/src/notebook.js";
import type { PathRewritePoint } from "../../apps/runner/src/path-rewrite-material.js";
import type { PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import { debateWebPacks, type WebPack, type WebPackPage } from "../../apps/runner/src/web-packs.js";

type BookInput = Parameters<typeof notebookOf>[0];
/** No saved point cites a page. */
const NOTHING_CITED: ReadonlySet<string> = new Set();

const BRIEF = "A full recipe with amounts, steps and times for one large panettone.";
const FAILED: PathOutcome = { state: "FAILED", text: null, what_changed: [], view: null, trust: null, rests_on: [] };
const settling = (settled: string, restsOn: string[] = []): PathOutcome => ({
  state: "READY", text: { line: "A cold rise holds up.", summary: "The arguing showed why.", fate: "HELD_UP" }, what_changed: [], view: null,
  trust: "SURE", rests_on: restsOn, settled
});
const point = (id: string, text: string, over: Partial<PathRewritePoint> = {}): PathRewritePoint =>
  ({ id, text, onId: null, side: "against", trust: "SURE", disputed: false, ...over });
const path = (no: number, over: Partial<PathsDossierPath> = {}): PathsDossierPath => ({
  pathId: `b${String(no)}` as PathId, rootNodeId: `root-${String(no)}`, title: `Path ${String(no)}`, question: `What does path ${String(no)} ask?`,
  ownWords: [], outcome: settling(`Item of path ${String(no)}`), points: [], sources: [], ...over
});

/** `text` made exactly `chars` long with words that hold no digit. */
const padded = (text: string, chars: number): string => `${text} ${"rest ".repeat(chars)}`.slice(0, chars - 1) + ".";
const threeAmounts400Chars = padded("Flour 500 g, butter 180 g, 4 eggs.", 400);
const twoAmounts400Chars = padded("Flour 500 g, butter 180 g, some eggs.", 400);
const threeAmounts399Chars = padded("Flour 500 g, butter 180 g, 4 eggs.", 399);

const page = (pageId: string, over: Partial<WebPackPage> = {}): WebPackPage =>
  ({ pageId, rank: 1, title: "Example page", site: "bakery.example", date: null, readDepth: "whole", ...over });
const pack = (pathRef: string, held: WebPackPage, quote = threeAmounts400Chars): WebPack =>
  ({ pathRef, pages: [held], extracts: [{ label: `S${pathRef.slice(1)}-1`, pageId: held.pageId, quote }] });
const packsOf = (...packs: WebPack[]) => debateWebPacks(packs);

const PATHS: readonly PathsDossierPath[] = [
  path(1, {
    outcome: settling("Butter: 180 g\nCold rise: 12 hours", ["p-1"]),
    points: [
      point("p-1", "Butter in three additions.", { side: "for" }),
      point("a-1", "The rise is too short; make it 12 hours."), point("r-1", "Twelve hours it is.", { onId: "A-1" }),
      point("a-2", "Use 200 g of butter.", { disputed: true }), point("r-2", "180 g is enough.", { onId: "a-2" }),
      point("a-3", "The tin is too small.")
    ]
  }),
  path(2, { outcome: FAILED })
];
const BASE: BookInput = {
  brief: BRIEF, paths: PATHS, gap: { points: [{ text: "Nobody said how to store it.", path_id: null }] }, packs: packsOf(pack("b1", page("page-1"))), citedExtracts: NOTHING_CITED
};
const book = notebookOf(BASE);
/** The same notebook once its answer was written: its lines' refs and its writing filled. */
const served: Notebook = { ...book, rests_on: [{ part: 0, line: 0, refs: ["N2"] }],
  written: { artifact_ref: "artifact-1", attempt: 1, check_refs: ["check-1"], checked: true } };
const examplesOf = (packs: BookInput["packs"]) => notebookOf({ ...BASE, packs }).entries.filter((entry) => entry.kind === "EXAMPLE");

describe("notebookOf", () => {
  it("numbers what the debate found in the person's order, each entry with its kind and status", () => {
    expect(book.entries.map((e) => [e.ref, e.kind, e.status])).toEqual([["N1", "BRIEF", "FOUND"], ["N2", "SETTLED", "SETTLED"],
      ["N3", "SETTLED", "SETTLED"], ["N4", "ATTACK", "ARGUED"], ["N5", "ATTACK", "OPEN"], ["N6", "ATTACK", "NOT_ARGUED"],
      ["N7", "PATH_FAILED", "NOT_ARGUED"], ["N8", "EXAMPLE", "FOUND"], ["N9", "GAP", "NOT_ARGUED"]]);
    expect(book.entries.map((e) => [e.text, e.attack, e.path_id, e.path, e.node_ids])).toEqual([
      [BRIEF, null, null, null, []],
      ["Butter: 180 g", null, "b1", "Path 1", ["p-1"]],
      ["Cold rise: 12 hours", null, "b1", "Path 1", ["p-1"]],
      ["The rise is too short; make it 12 hours.", "ANSWERED", "b1", "Path 1", ["a-1", "r-1"]],
      ["Use 200 g of butter.", "DISPUTED", "b1", "Path 1", ["a-2", "r-2"]],
      ["The tin is too small.", "UNANSWERED", "b1", "Path 1", ["a-3"]],
      ["What does path 2 ask?", null, "b2", "Path 2", ["root-2"]],
      ["Example page", null, "b1", "Path 1", []],
      ["Nobody said how to store it.", null, null, null, []]
    ]);
    expect(book).toMatchObject({ v: 1, rests_on: [], written: null });
  });

  it("is a notebook as the contract stores it, unchanged by the contract's own reading", () => {
    expect(NotebookSchema.parse(book)).toEqual(book);
  });

  it("keeps the paths in the order given, a path with no outcome as one without an answer, its attacks kept", () => {
    const entries = notebookOf({ brief: BRIEF, gap: null, packs: null, citedExtracts: NOTHING_CITED,
      paths: [path(3, { outcome: null, points: [point("a-9", "It dries out.")] }), path(1)] }).entries;
    expect(entries.map((e) => [e.ref, e.kind, e.path_id, e.text])).toEqual([["N1", "BRIEF", null, BRIEF],
      ["N2", "PATH_FAILED", "b3", "What does path 3 ask?"], ["N3", "ATTACK", "b3", "It dries out."], ["N4", "SETTLED", "b1", "Item of path 1"]]);
  });

  it("names no point behind a path without an answer whose root dropped", () => {
    const entries = notebookOf({ ...BASE, paths: [path(1, { outcome: null, rootNodeId: null })] }).entries;
    expect(entries.find((e) => e.kind === "PATH_FAILED")!.node_ids).toEqual([]);
  });

  it("has neither a settled entry nor one without an answer for a path whose answer was stored with nothing on what it settled", () => {
    const { settled: _settled, ...withoutSettled } = settling("not stored");
    const entries = notebookOf({ ...BASE, paths: [path(1, { outcome: withoutSettled, points: [point("a-1", "It dries out.")] })] }).entries;
    expect(entries.filter((e) => e.path_id === "b1" && e.kind !== "EXAMPLE").map((e) => e.kind)).toEqual(["ATTACK"]);
  });

  it("makes one entry of each line a path settled, whatever the line break, and none of an empty line", () => {
    const entries = notebookOf({ ...BASE, paths: [path(1, { outcome: settling("One: 1 g\r\n\r\n  Two: 2 g \u2028Three: 3 g\n") })] }).entries;
    expect(entries.filter((e) => e.kind === "SETTLED").map((e) => e.text)).toEqual(["One: 1 g", "Two: 2 g", "Three: 3 g"]);
  });

  it("never cuts an entry", () => {
    const withAttackText = (text: string): BookInput => ({ ...BASE, paths: [path(1, { points: [point("a-1", text)] })] });
    expect(notebookOf(withAttackText("x".repeat(9_000))).entries.find((e) => e.kind === "ATTACK")!.text).toHaveLength(9_000);
  });

  it("marks a gap point a path took as found, with that path, and one of the whole question as not argued", () => {
    const entries = notebookOf({ ...BASE, gap: { points: [{ text: "Which tin?", path_id: "b2" }, { text: "How to store it?", path_id: null }] } }).entries;
    expect(entries.filter((e) => e.kind === "GAP").map((e) => [e.text, e.status, e.path_id, e.path])).toEqual([
      ["Which tin?", "FOUND", "b2", "Path 2"], ["How to store it?", "NOT_ARGUED", null, null]]);
  });
});

describe("notebookOf: a path that says item by item what it settled (stage 2)", () => {
  const inItems = (settles: PathSettles): PathOutcome => ({ ...settling(settledTextOf(settles), ["p-1", "a-2"]), settles });
  const SETTLES: PathSettles = { nothing_settled: null,
    items: [{ item: "Flour: 500 g", rests_on: ["p-1"], disputed: false, other: null }, { item: "Butter: 180 g", rests_on: ["a-2"], disputed: true, other: "200 g" },
      { item: "Yeast: 7 g", rests_on: [], disputed: true, other: null }],
    not_taken: [{ point: "A-3", what: "Use a larger tin", why: "The tin holds one loaf of this size.", path_id: null }] };
  const PATH = path(1, { outcome: inItems(SETTLES), points: PATHS[0]!.points });
  const own = (settles: PathSettles, points = PATHS[0]!.points) => notebookOf({ ...BASE, packs: null, gap: null, paths: [path(1, { outcome: inItems(settles), points })] });
  const settledOf = (notebook: Notebook) => notebook.entries.filter((e) => e.kind === "SETTLED").map((e) => [e.text, e.status, e.other ?? null, e.node_ids]);

  it("a disputed item is an open entry with its other side apart, or with none; it rests on its own points, else on the path's", () => {
    const notebook = notebookOf({ ...BASE, paths: [PATH] });
    expect(settledOf(notebook)).toEqual([["Flour: 500 g", "SETTLED", null, ["p-1"]], ["Butter: 180 g", "OPEN", "200 g", ["a-2"]], ["Yeast: 7 g", "OPEN", null, ["p-1", "a-2"]]]);
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    const told = JSON.parse(notebookForAi(notebook)) as readonly Readonly<Record<string, unknown>>[];
    expect(told.find((one) => one.text === "Butter: 180 g")).toMatchObject({ status: "still open", other: "200 g" });
    expect(told.find((one) => one.text === "Yeast: 7 g")).toMatchObject({ status: "still open" });
    expect(JSON.stringify(told)).not.toContain("(200 g)");
  });

  it("an objection the path did not take is set aside with its reason beside it, and keeps how the arguing on it ended", () => {
    const refused = own(SETTLES).entries.find((e) => e.text === "The tin is too small.")!;
    expect(refused).toMatchObject({ kind: "ATTACK", status: "SET_ASIDE", attack: "UNANSWERED", what: "Use a larger tin", reason: "The tin holds one loaf of this size.", node_ids: ["a-3"] });
    expect(own(SETTLES).entries.filter((e) => e.reason !== null)).toHaveLength(1);
    expect(notebookForAi(own(SETTLES))).toContain("The tin holds one loaf of this size.");
  });

  it("a refused point that does not stand on the path's own answer is an entry too, so its reason is not lost", () => {
    const entries = own({ ...SETTLES, not_taken: [{ point: "r-2", what: "Keep 180 g", why: "Two bakes say otherwise.", path_id: null }] },
      PATHS[0]!.points.map((one) => (one.id === "r-2" ? { ...one, side: "against" as const } : one))).entries;
    expect(entries.filter((e) => e.kind === "ATTACK").map((e) => [e.text, e.reason])).toEqual([["The rise is too short; make it 12 hours.", null], ["Use 200 g of butter.", null],
      ["180 g is enough.", "Two bakes say otherwise."], ["The tin is too small.", null]]);
  });

  it("a path that settled nothing says so as something missing, never as a settled line; a dig that settles something takes it away", () => {
    const notebook = own({ items: [], not_taken: [], nothing_settled: "Nothing the answer can use." });
    expect(settledOf(notebook)).toEqual([]);
    expect(notebook.entries.find((e) => e.text === "Nothing the answer can use.")).toMatchObject({ kind: "GAP", status: "NOT_ARGUED", path_id: "b1", path: "Path 1" });
    const after = notebookAfterDig(notebook, { pathId: "b1", path: "Path 1", settled: ["Butter: 200 g holds up."], stillOpen: null, nodeIds: [] });
    expect(after.entries.some((e) => e.text === "Nothing the answer can use.")).toBe(false);
  });
});

describe("the examples found on pages", () => {
  it("names an example by its page's title, by its site when it has none, and says where it was found", () => {
    expect(book.entries.find((e) => e.kind === "EXAMPLE")!.text).toBe("Example page");
    expect(book.entries.find((e) => e.kind === "EXAMPLE")!.page).toEqual({ title: "Example page", site: "bakery.example", link: null });
    expect(examplesOf(packsOf(pack("b1", page("page-1", { title: null })))).map((e) => [e.text, e.page])).toEqual([
      ["bakery.example", { title: null, site: "bakery.example", link: null }]]);
  });

  it("lists a page once across the paths, by its id or, found by two searches under two ids, by its site and title", () => {
    const samePageInTwoPacks: BookInput = { ...BASE, packs: packsOf(pack("b1", page("page-1")), pack("b2", page("page-1"))) };
    expect(notebookOf(samePageInTwoPacks).entries.filter((e) => e.kind === "EXAMPLE")).toHaveLength(1);
    expect(examplesOf(packsOf(pack("b1", page("page-1")), pack("b2", page("page-2")))).map((e) => e.path_id)).toEqual(["b1"]);
  });

  it("keeps two pages apart when their titles differ, or when neither has a title to tell them by", () => {
    expect(examplesOf(packsOf(pack("b1", page("page-1")), pack("b2", page("page-2", { title: "Another page" }))))).toHaveLength(2);
    expect(examplesOf(packsOf(pack("b1", page("page-1", { title: null })), pack("b2", page("page-2", { title: null }))))).toHaveLength(2);
  });

  it("keeps two pages of one site and title apart when their addresses differ, or, with an address not known, their dates", () => {
    const two = (links: readonly (string | null)[], dates: readonly (string | null)[] = [null, null]) => {
      const packs = packsOf(pack("b1", page("page-1", { date: dates[0]! })), pack("b2", page("page-2", { date: dates[1]! })));
      return notebookOf({ ...BASE, packs, linkOf: new Map([["page-1", links[0]!], ["page-2", links[1]!]]) }).entries.filter((e) => e.kind === "EXAMPLE");
    };
    expect(two(["https://a.example/1", "https://a.example/2"])).toHaveLength(2);
    expect(two(["https://a.example/1", "https://a.example/1"], ["2024-01-01", "2025-01-01"])).toHaveLength(1);
    expect(two([null, null], ["2024-01-01", "2025-01-01"])).toHaveLength(2);
    expect(two(["https://a.example/1", null], ["2024-01-01", "2024-01-01"])).toHaveLength(1);
    // An address the contract refuses is not known: the dates decide, and the entry names none.
    expect(two(["not an address", "https://a.example/2"], ["2024-01-01", "2025-01-01"]).map((e) => e.page!.link)).toEqual([null, "https://a.example/2"]);
  });

  it("finds an example's text again: its own page, each page for one entry, that page's longest extract that is an example", () => {
    const longer = padded("Flour 500 g, butter 180 g, 4 eggs, 7 g yeast.", 700);
    const onePack: WebPack = { pathRef: "b1", pages: [page("p1", { date: "2024-01-01" }), page("p1 again", { rank: 2, date: "2024-01-01" }), page("p2", { rank: 3, date: "2025-01-01" })],
      extracts: [["p1", threeAmounts400Chars], ["p1", longer], ["p1", "A fact."], ["p1 again", threeAmounts400Chars], ["p2", threeAmounts400Chars]]
        .map(([pageId, quote], at) => ({ label: `S1-${String(at + 1)}`, pageId: pageId!, quote: quote! })) };
    const packs = packsOf(onePack);
    const notebook = notebookOf({ ...BASE, packs, linkOf: new Map() });
    const sources = exampleSourcesOf(notebook, packs, new Map());
    expect([...sources].map(([ref, source]) => [ref, source.pageId])).toEqual([["N8", "p1"], ["N9", "p2"]]);
    expect(sources.get("N8")!.quote).toBe(longer);
    expect(exampleSourcesOf(notebook, null, new Map()).size).toBe(0);
    expect(examplePageIdsOf(PATHS, packs)).toEqual(["p1", "p1 again", "p2"]);
  });

  it("takes the page from the path whose extract is an example, and no page without one", () => {
    expect(examplesOf(packsOf(pack("b1", page("page-1"), twoAmounts400Chars), pack("b2", page("page-1")))).map((e) => e.path_id)).toEqual(["b2"]);
    expect(examplesOf(packsOf(pack("b1", page("page-1"), twoAmounts400Chars)))).toEqual([]);
    expect(examplesOf(null)).toEqual([]);
  });

  it("takes a page reader's own mark: a letter with no amounts is an example, and the beginning of a lost one is none", () => {
    const LETTER = `Dear Ms Rossi, I am leaving my post at the end of the month. ${"I thank you for the years. ".repeat(4)}`;
    const marked = (over: Record<string, unknown>, quote = LETTER) => ({ label: "S1-1", pageId: "page-1", quote, ...over });
    const packOf = (extracts: readonly Record<string, unknown>[], over: Partial<WebPackPage> = {}): BookInput["packs"] =>
      packsOf({ ...pack("b1", page("page-1", { title: "A letter", ...over })), extracts: extracts as never });
    const letter = packOf([marked({ example: true }), marked({ label: "S1-2" }, threeAmounts400Chars)]);
    const book = notebookOf({ ...BASE, packs: letter });
    const [entry] = book.entries.filter((one) => one.kind === "EXAMPLE");
    expect(entry).toMatchObject({ status: "FOUND", text: "A letter", path_id: "b1" });
    // The page's text is the one the reader marked, not a longer passage of it.
    expect(exampleSourcesOf(book, letter, new Map()).get(entry!.ref)).toEqual({ pageId: "page-1", quote: LETTER });
    expect(examplesOf(packOf([marked({})]))).toEqual([]);
    expect(examplesOf(packOf([marked({ examplePart: true }, threeAmounts400Chars)]))).toEqual([]);
  });

  it("a page whose only example was lost is an entry not read in full; one that another path kept is told by the kept one", () => {
    const lost = pack("b1", page("page-1", { exampleLost: true }), "A quote.");
    const alone = notebookOf({ ...BASE, packs: packsOf(lost) });
    const [entry] = alone.entries.filter((one) => one.kind === "EXAMPLE");
    expect(entry).toMatchObject({ status: "SET_ASIDE", text: "Example page", path_id: "b1", page: { site: "bakery.example" } });
    expect(exampleSourcesOf(alone, packsOf(lost), new Map()).size).toBe(0);
    expect(examplePageIdsOf(PATHS, packsOf(lost))).toEqual(["page-1"]);
    const both = packsOf(lost, pack("b2", page("page-2")));
    const kept = notebookOf({ ...BASE, packs: both });
    expect(kept.entries.filter((one) => one.kind === "EXAMPLE").map((one) => [one.path_id, one.status])).toEqual([["b2", "FOUND"]]);
    expect([...exampleSourcesOf(kept, both, new Map()).values()].map((source) => source.pageId)).toEqual(["page-2"]);
    // A page that kept one example and lost another is told by the one it kept.
    expect(examplesOf(packsOf(pack("b1", page("page-1", { exampleLost: true })))).map((one) => one.status)).toEqual(["FOUND"]);
  });

  it("counts an extract as an example from three amounts and 400 characters on", () => {
    expect([threeAmounts400Chars.length, twoAmounts400Chars.length, threeAmounts399Chars.length]).toEqual([400, 400, 399]);
    expect([isExampleExtract(threeAmounts400Chars), isExampleExtract(twoAmounts400Chars), isExampleExtract(threeAmounts399Chars)])
      .toEqual([true, false, false]);
  });

  it("sets aside the examples not read in full, and touches nothing else", () => {
    const before = structuredClone(book);
    const after = withExamplesNotRead(book, ["N8"]);
    expect(after.entries.map((e) => [e.ref, e.status])).toEqual(book.entries.map((e) => [e.ref, e.ref === "N8" ? "SET_ASIDE" : e.status]));
    expect(after.entries.map((e) => e.text)).toEqual(book.entries.map((e) => e.text));
    expect(withExamplesNotRead(book, ["N2"])).toEqual(book);   // not an example
    expect(book).toEqual(before);
  });

  it("keeps the answer's lines and its writing as given when it sets an example aside", () => {
    expect(withExamplesNotRead(served, ["N8"])).toMatchObject({ rests_on: served.rests_on, written: served.written });
  });
});

describe("what the debate left over (stage 2)", () => {
  const settles = (items: readonly (string | Partial<PathSettles["items"][number]>)[], over: Partial<PathSettles> = {}): PathSettles => PathSettlesSchema.parse({
    items: items.map((one) => ({ item: "", rests_on: [], disputed: false, other: null, ...(typeof one === "string" ? { item: one } : one) })), not_taken: [], nothing_settled: null, ...over });
  const inItems = (of: PathSettles): PathOutcome => ({ ...settling(settledTextOf(of), ["p-1"]), settles: of });
  const titled = (no: number, title: string, of: PathSettles, over: Partial<PathsDossierPath> = {}) => path(no, { title, outcome: inItems(of), ...over });
  const bookOf = (paths: readonly PathsDossierPath[], over: Partial<BookInput> = {}): Notebook => notebookOf({ ...BASE, gap: null, packs: null, paths, ...over });
  const ofKind = (notebook: Notebook, kind: NotebookEntry["kind"]) => notebook.entries.filter((entry) => entry.kind === kind);
  const withText = (notebook: Notebook, text: string): NotebookEntry => notebook.entries.find((entry) => entry.text === text)!;
  type Item = Parameters<typeof settles>[0][number];
  const twoPaths = (one: Item, other: Item): Notebook => bookOf([titled(1, "The formula", settles([one])), titled(2, "The schedule", settles([other]))]);
  const conflicts = (one: Item, other: Item) => ofKind(twoPaths(one, other), "CONFLICT");
  const plain = (text: string): string => text.replace(/[\u2068\u2069]/gu, "");

  describe("two paths that settled the same thing differently", () => {
    it("are one entry about both, with both paths' titles and items, each half keeping its own direction", () => {
      const notebook = twoPaths({ item: "Butter: 180 g", rests_on: ["p-1"] }, { item: "Butter: 200 g", rests_on: ["p-2"] });
      const [conflict, ...others] = ofKind(notebook, "CONFLICT");
      expect(others).toEqual([]);
      expect(conflict).toMatchObject({ ref: "N4", status: "NOT_ARGUED", leftover: "CONFLICT", about: ["N2", "N3"], path_id: null, path: null, attack: null, node_ids: ["p-1", "p-2"] });
      expect(conflict!.text).toBe("\u2068The formula — Butter: 180 g\u2069 / \u2068The schedule — Butter: 200 g\u2069");
      expect(plain(conflict!.text)).toBe("The formula — Butter: 180 g / The schedule — Butter: 200 g");
      expect(NotebookSchema.parse(notebook)).toEqual(notebook);
      expect((JSON.parse(notebookForAi(notebook)) as { kind: string }[]).at(-1)!.kind).toBe("two paths settled this differently");
    });

    it("are none when the amounts are the same however written, when the things differ, or when one side holds the other's amount already", () => {
      expect(conflicts("Butter: 180 g", "butter ..... ١٨٠ g")).toEqual([]);
      expect(conflicts("Rising time: 12 hours", "Baking time: 45 minutes")).toEqual([]);
      expect(conflicts({ item: "Butter: 180 g", disputed: true, other: "200 g" }, "Butter: 200 g")).toEqual([]);
      expect(conflicts("Butter: 200 g", { item: "Butter: 180 g", disputed: true, other: "200 g" })).toEqual([]);
      expect(conflicts({ item: "Butter: 180 g", disputed: true, other: "220 g" }, "Butter: 200 g")).toHaveLength(1);
      expect(conflicts("Use soft butter", "Use cold butter")).toEqual([]);
    });

    it("are none when one only adds a detail to the other's amount; numbers are read whole, so another amount stays a disagreement", () => {
      for (const [one, other] of [["Rise: 12 hours", "Rise: 12 hours at 4 °C"], ["Butter: 180 g", "Butter: 180 g (6.3 oz)"], ["Oven: 170 °C", "Oven: 170 °C for 45 minutes"]] as const) {
        expect(conflicts(one, other), other).toEqual([]);
        expect(conflicts(other, one), other).toEqual([]);
      }
      expect(conflicts("Flour: 1 kg", "Flour: 1.5 kg")).toHaveLength(1);
      expect(conflicts("Flour: 1.5 kg", "Flour: 1 kg")).toHaveLength(1);
      expect(conflicts("Flour: 1.5 kg", "Flour: 1,5 kg")).toEqual([]);
      expect(conflicts("Rise: 12 hours at 4 °C", "Rise: 12 hours at 26 °C")).toHaveLength(1);
      // Known and accepted: a second amount after a shared first one reads as a detail. Both items still stand in the notebook.
      expect(conflicts("Butter: 180 g", "Butter: 180 g plus 20 g")).toEqual([]);
    });

    it("the number that tells two things of one path apart is part of their name; one that counts a list is not", () => {
      const weeks = (first: string, second: string) => settles([`1. Woche: ${first}`, `2. Woche: ${second}`]);
      const of = (one: PathSettles, other: PathSettles) => ofKind(bookOf([titled(1, "A", one), titled(2, "B", other)]), "CONFLICT").map((entry) => plain(entry.text));
      expect(of(weeks("3 km", "5 km"), weeks("3 km", "5 km"))).toEqual([]);
      expect(of(weeks("3 km", "5 km"), weeks("3 km", "6 km"))).toEqual(["A — 2. Woche: 5 km / B — 2. Woche: 6 km"]);
      expect(of(settles(["1. Butter: 180 g"]), settles(["3. Butter: 180 g"]))).toEqual([]);
    });

    it("of three paths, one entry a differing pair of neighbours; a path that says the thing twice agrees when one of its two does", () => {
      const three = (...amounts: string[]) => ofKind(bookOf(amounts.map((amount, at) => titled(at + 1, `T${String(at + 1)}`, settles([`Butter: ${amount}`])))), "CONFLICT").map((entry) => entry.about);
      expect(three("180 g", "200 g", "220 g")).toEqual([["N2", "N3"], ["N3", "N4"]]);
      expect(three("180 g", "180 g", "220 g")).toEqual([["N3", "N4"]]);
      expect(ofKind(bookOf([titled(1, "A", settles(["Water: 100 g", "Water: 50 g"])), titled(2, "B", settles(["Water: 50 g"]))]), "CONFLICT")).toEqual([]);
    });

    it("stand after every path's entries and before the examples and the gap round's points", () => {
      const notebook = bookOf([titled(1, "A", settles(["Butter: 180 g"])), titled(2, "B", settles(["Butter: 200 g"]))], { packs: BASE.packs, gap: BASE.gap });
      expect(notebook.entries.map((entry) => entry.kind)).toEqual(["BRIEF", "SETTLED", "SETTLED", "CONFLICT", "EXAMPLE", "GAP"]);
      expect(notebook.entries.map((entry) => entry.ref)).toEqual(["N1", "N2", "N3", "N4", "N5", "N6"]);
    });
  });

  describe("an objection to a path's answer", () => {
    const POINTS = [point("taken", "Rest it longer."), point("refused", "The tin is wrong."), point("disputed", "The oven is too hot.", { disputed: true }),
      point("elsewhere", "The rise is too short."), point("silent", "It dries out.")];
    const notTaken = (id: string, pathId: PathId | null = null, over: Partial<PathSettles["not_taken"][number]> = {}) => ({ point: id, what: `What ${id} asks`, why: `Why not ${id}.`, path_id: pathId, ...over });
    const [B1, B2] = ["b1" as PathId, "b2" as PathId];
    const of = (points: readonly PathRewritePoint[], own: PathSettles) => bookOf([titled(1, "The formula", own, { points }), titled(2, "The schedule", settles(["Rise: cold"]))]);

    it("ends as its path said: taken is argued; refused is set aside, or open when the judges dispute it; another path's is misplaced; unnamed, as the arguing left it", () => {
      const notebook = of(POINTS, settles([{ item: "Rest: overnight", rests_on: ["TAKEN"] }], { not_taken: [notTaken("refused"), notTaken("disputed"), notTaken("elsewhere", B2)] }));
      expect(ofKind(notebook, "ATTACK").map((entry) => [entry.node_ids[0], entry.status, entry.leftover ?? null, entry.reason !== null, entry.belongs_to ?? null])).toEqual([
        ["taken", "ARGUED", null, false, null], ["refused", "SET_ASIDE", null, true, null], ["disputed", "OPEN", null, true, null],
        ["elsewhere", "NOT_ARGUED", "MISPLACED", true, "b2"], ["silent", "NOT_ARGUED", null, false, null]]);
      expect(ofKind(notebook, "ATTACK").map((entry) => entry.attack)).toEqual([null, "UNANSWERED", "DISPUTED", "UNANSWERED", "UNANSWERED"]);
      expect(ofKind(notebook, "ATTACK").map((entry) => entry.text)).toEqual(POINTS.map((one) => one.text));
      expect(NotebookSchema.parse(notebook)).toEqual(notebook);
      const told = JSON.parse(notebookForAi(notebook)) as Record<string, unknown>[];
      expect(told.find((one) => one.text === "The rise is too short.")).toMatchObject({ belongs_to: "The schedule", reason: "Why not elsewhere." });
    });

    it("taken by its path and still disputed by the judges, it stays open, told as disputed", () => {
      const notebook = of([point("both", "Bake it colder.", { disputed: true })], settles([{ item: "Oven: 160 °C", rests_on: ["both"] }]));
      expect(ofKind(notebook, "ATTACK").map((entry) => [entry.status, entry.attack, entry.leftover ?? null, entry.reason])).toEqual([["OPEN", "DISPUTED", null, null]]);
      expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    });

    it("named twice among the refusals it is one entry with both reasons; sent to its own path, or to one the debate does not have, it is only refused", () => {
      const twice = ofKind(of([POINTS[1]!], settles(["Rest: overnight"], { not_taken: [notTaken("refused"), notTaken("refused", null, { why: "And it is dear." })] })), "ATTACK");
      expect(twice).toMatchObject([{ status: "SET_ASIDE", reason: "Why not refused. And it is dear." }]);
      for (const pathId of [B1, "b8" as PathId]) {
        const [only] = ofKind(of([POINTS[1]!], settles(["Rest: overnight"], { not_taken: [notTaken("refused", pathId)] })), "ATTACK");
        expect(only).toMatchObject({ status: "SET_ASIDE" });
        expect(only).not.toHaveProperty("leftover");
      }
    });

    it("is answered only by a point that speaks against it; what stands on it for it is kept behind the entry all the same", () => {
      const ending = (side: PathRewritePoint["side"]) => ofKind(of([POINTS[4]!, point("on-it", "So it does.", { onId: "SILENT", side })], settles(["Rest: overnight"])), "ATTACK")
        .map((entry) => [entry.attack, entry.status, entry.node_ids]);
      expect(ending("for")).toEqual([["UNANSWERED", "NOT_ARGUED", ["silent", "on-it"]]]);
      expect(ending(null)).toEqual([["UNANSWERED", "NOT_ARGUED", ["silent", "on-it"]]]);
      expect(ending("against")).toEqual([["ANSWERED", "ARGUED", ["silent", "on-it"]]]);
    });

    it("unanswered, with an amount no item of its path holds, is a fix not taken, also when the path said why; one the path holds, answered, disputed or taken is none", () => {
      const fix = (text: string, over: Partial<PathRewritePoint> = {}, more: Partial<PathSettles> = {}, items: readonly Item[] = [{ item: "Butter: 180 g", disputed: true, other: "200 g" }]) =>
        ofKind(of([point("fix", text, over), point("reply", "No.", { onId: over.trust === null ? "fix" : "nothing" })], settles(items, more)), "ATTACK")[0]!.leftover;
      expect(fix("Use 170 g of butter.")).toBe("UNTAKEN_FIX");
      expect(fix("Use 170 g of butter.", {}, { not_taken: [notTaken("fix")] })).toBe("UNTAKEN_FIX");
      expect(fix("Use 170 g of butter.", {}, { not_taken: [notTaken("fix", B2)] })).toBe("MISPLACED");
      expect(fix("Use ١٨٠ g of butter.")).toBeUndefined();
      expect(fix("Use 200 g of butter.")).toBeUndefined();
      expect(fix("Use less butter.")).toBeUndefined();
      expect(fix("Use 170 g of butter.", { trust: null })).toBeUndefined();
      expect(fix("Use 170 g of butter.", { disputed: true })).toBeUndefined();
      expect(fix("Use 170 g of butter.", {}, {}, [{ item: "Butter: less", rests_on: ["fix"] }])).toBeUndefined();
    });

    it("is read so too in a debate whose paths were not written in items: its settled lines are what it holds", () => {
      const [short, held] = ofKind(bookOf([path(1, { outcome: settling("Cold rise: 12 hours"), points: [point("a", "Make it 14 hours."), point("b", "12 hours is long.")] })]), "ATTACK");
      expect([short!.leftover, held!.leftover]).toEqual(["UNTAKEN_FIX", undefined]);
    });
  });

  it("a part is missing where a path has no answer, where it settled nothing, and where nobody took a point of the whole question; their status stays", () => {
    const notebook = bookOf([path(1, { outcome: FAILED }), titled(2, "The schedule", settles([], { nothing_settled: "Nothing the answer can use." }))],
      { gap: { points: [{ text: "Which tin?", path_id: "b2" as PathId }, { text: "How to store it?", path_id: null }] } });
    expect(notebook.entries.slice(1).map((entry) => [entry.kind, entry.status, entry.leftover ?? null])).toEqual([["PATH_FAILED", "NOT_ARGUED", "MISSING_PART"],
      ["GAP", "NOT_ARGUED", "MISSING_PART"], ["GAP", "FOUND", null], ["GAP", "NOT_ARGUED", "MISSING_PART"]]);
  });

  describe("the examples of the pages", () => {
    type Kept = WebPack["extracts"][number];
    const extract = (label: string, quote: string, over: Partial<Kept> = {}): Kept => ({ label, pageId: "page-1", quote, example: true, ...over });
    const unmarked = (label: string, quote: string): Kept => ({ label, pageId: "page-1", quote });
    const LETTER = "Dear Ms Rossi, I am leaving my post at the end of the month.";
    const TWO_AMOUNTS = "Flour 500 g, butter 180 g, some eggs.";
    const SHORT = padded("Flour 500 g, butter 180 g, 4 eggs.", 300);
    const packOf = (pathRef: string, extracts: readonly Kept[], pages: readonly WebPackPage[] = [page("page-1")]): WebPack => ({ pathRef, pages, extracts });
    const withPacks = (packs: readonly WebPack[], cited: readonly string[] = []) => bookOf(PATHS, { packs: packsOf(...packs), citedExtracts: new Set(cited) });
    const textsIn = (notebook: Notebook, packs: readonly WebPack[]) => {
      const sources = exampleSourcesOf(notebook, packsOf(...packs), new Map());
      return ofKind(notebook, "EXAMPLE").map((entry) => sources.get(entry.ref)?.quote ?? null);
    };

    it("every one a reader marked has its own entry, with its place, whatever its length, its amounts and the others on its page", () => {
      for (const [packs, quotes] of [
        [[packOf("b1", [extract("S1-1", TWO_AMOUNTS)])], [TWO_AMOUNTS]], [[packOf("b1", [extract("S1-1", SHORT)])], [SHORT]],
        [[packOf("b1", [extract("S1-1", SHORT), extract("S1-2", LETTER), unmarked("S1-3", "A fact: 3, 4 and 5.")])], [SHORT, LETTER]],
        [[packOf("b1", [extract("S1-1", SHORT)]), packOf("b2", [extract("S2-1", LETTER)])], [SHORT, LETTER]]
      ] as const) {
        const notebook = withPacks(packs);
        expect(textsIn(notebook, packs)).toEqual(quotes);
        expect(ofKind(notebook, "EXAMPLE").map((entry) => [entry.status, entry.text, entry.leftover])).toEqual(quotes.map(() => ["FOUND", "Example page", "UNUSED_EXAMPLE"]));
        expect(NotebookSchema.parse(notebook)).toEqual(notebook);
      }
      const [first, second] = ofKind(withPacks([packOf("b1", [extract("S1-1", SHORT)]), packOf("b2", [extract("S2-1", LETTER)])]), "EXAMPLE");
      expect([first!.extract, second!.extract]).toEqual([{ dig: null, path_id: "b1", label: "S1-1" }, { dig: null, path_id: "b2", label: "S2-1" }]);
    });

    it("the same text is listed once, under the first path that keeps it; whichever of its places a point cites, it is used", () => {
      const packs = [packOf("b1", [extract("S1-1", LETTER)]), packOf("b2", [extract("S2-1", LETTER), extract("S2-2", SHORT)])];
      expect(ofKind(withPacks(packs), "EXAMPLE").map((entry) => entry.extract!.label)).toEqual(["S1-1", "S2-2"]);
      expect(ofKind(withPacks(packs, ["S2-1"]), "EXAMPLE").map((entry) => entry.leftover ?? null)).toEqual([null, "UNUSED_EXAMPLE"]);
      expect(ofKind(withPacks(packs, ["S1-1", "S2-2"]), "EXAMPLE").every((entry) => !("leftover" in entry))).toBe(true);
    });

    it("on a page no reader marked, the longest that reads as one stands for the page, with its place; cited, it is used", () => {
      const longer = padded("Flour 500 g, butter 180 g, 4 eggs, 7 g yeast.", 700);
      const packs = [packOf("b1", [unmarked("S1-1", threeAmounts400Chars), unmarked("S1-2", longer)])];
      expect(textsIn(withPacks(packs), packs)).toEqual([longer]);
      expect(ofKind(withPacks(packs), "EXAMPLE")).toMatchObject([{ extract: { dig: null, path_id: "b1", label: "S1-2" }, leftover: "UNUSED_EXAMPLE" }]);
      for (const label of ["S1-1", "S1-2"]) expect(ofKind(withPacks(packs, [label]), "EXAMPLE")[0]).not.toHaveProperty("leftover");
    });

    it("one that was lost is set aside, no text is ever given for it, and it is no leftover: there is nothing left to argue", () => {
      const packs = [packOf("b1", [], [page("page-1", { exampleLost: true })]), packOf("b2", [extract("S2-1", LETTER, { pageId: "page-2" })], [page("page-2", { title: "Another page" })])];
      const notebook = withPacks(packs);
      expect(ofKind(notebook, "EXAMPLE").map((entry) => [entry.text, entry.status, entry.leftover ?? null, entry.extract?.label ?? null])).toEqual([
        ["Another page", "FOUND", "UNUSED_EXAMPLE", "S2-1"], ["Example page", "SET_ASIDE", null, null]]);
      expect(textsIn(notebook, packs)).toEqual([LETTER, null]);
    });

    it("a notebook written before the places were kept finds its texts as it did; a place whose pack is gone, or that a dig read, gives none", () => {
      const packs = [packOf("b1", [extract("S1-1", SHORT)])];
      const notebook = withPacks(packs);
      const [entry] = ofKind(notebook, "EXAMPLE");
      const { extract: _place, leftover: _kind, ...older } = entry!;
      const having = (one: NotebookEntry): Notebook => ({ ...notebook, entries: [one] });
      expect(textsIn(having(older), packs)).toEqual([SHORT]);
      expect(exampleSourcesOf(notebook, null, new Map()).size).toBe(0);
      expect(textsIn(having({ ...entry!, extract: { ...entry!.extract!, dig: "a-dig" } }), packs)).toEqual([null]);
    });

    it("set aside for want of room, unless it was argued", () => {
      const notebook = withPacks([packOf("b1", [extract("S1-1", SHORT)])]);
      const { ref } = ofKind(notebook, "EXAMPLE")[0]!;
      const argued = notebookWithArgued(notebook, new Map([[ref, SAYS({ agrees: true })]]));
      expect(ofKind(withExamplesNotRead(notebook, [ref]), "EXAMPLE")[0]!.status).toBe("SET_ASIDE");
      expect(ofKind(withExamplesNotRead(argued, [ref]), "EXAMPLE")[0]!.status).toBe("ARGUED");
    });
  });

  const SAYS = (over: Partial<LeftoverArgued> = {}): LeftoverArgued => ({ argument: "The schedule is right.", reply: "Take 200 g.", agrees: false, change: null, answerNow: "Butter: 200 g", ...over });
  /** One leftover of every kind, two missing parts, and one of everything that is none. */
  const everything = bookOf([
    titled(1, "The formula", settles(["Butter: 180 g"], { not_taken: [{ point: "far", what: "A longer rise", why: "It is the schedule's.", path_id: "b2" as PathId }] }),
      { points: [point("far", "The rise is too short."), point("fix", "Use 7 eggs."), point("plain", "It dries out.")] }),
    titled(2, "The schedule", settles(["Butter: 200 g"])), path(3, { outcome: FAILED })],
  { packs: BASE.packs, gap: BASE.gap });

  it("are listed in the order they are argued, then in the notebook's own; what is argued already is no more among them", () => {
    expect(leftoversOf(everything).map((entry) => entry.leftover)).toEqual(["CONFLICT", "MISSING_PART", "MISSING_PART", "UNTAKEN_FIX", "UNUSED_EXAMPLE", "MISPLACED"]);
    expect(leftoversOf(everything).map((entry) => entry.kind)).toEqual(["CONFLICT", "PATH_FAILED", "GAP", "ATTACK", "EXAMPLE", "ATTACK"]);
    const [first, ...rest] = leftoversOf(everything);
    expect(leftoversOf(notebookWithArgued(everything, new Map([[first!.ref, SAYS()]])))).toEqual(rest);
    expect(leftoversOf(book).every((entry) => entry.leftover !== undefined)).toBe(true);
  });

  it("argued: what both AIs said stands beside it; agreed, it is argued; else open with the change, or what the answer should now hold", () => {
    const { ref } = leftoversOf(everything).find((entry) => entry.leftover === "UNTAKEN_FIX")!;
    const after = (over: Partial<LeftoverArgued>) => notebookWithArgued(everything, new Map([[ref, SAYS(over)]])).entries.find((entry) => entry.ref === ref)!;
    expect(after({ agrees: true })).toMatchObject({ status: "ARGUED", attack: null, argument: "The schedule is right.", reply: "Take 200 g.", leftover: "UNTAKEN_FIX" });
    expect(after({ agrees: true })).not.toHaveProperty("other");
    expect(after({ change: "Butter: 170 g" })).toMatchObject({ status: "OPEN", attack: null, other: "Butter: 170 g" });
    for (const change of [null, "", "  \n"]) expect(after({ change })).toMatchObject({ status: "OPEN", other: "Butter: 200 g" });
    expect(after({ change: "", answerNow: "x\n".repeat(500) }).other).toBe("x\n".repeat(500).trim());
    expect(after({ change: "", answerNow: "x\n".repeat(500) }).other).toHaveLength(999);
    const notebook = notebookWithArgued(everything, new Map([[ref, SAYS()], ["N999", SAYS()], ["N2", SAYS()]]));
    expect(notebook.entries.filter((entry, at) => entry !== everything.entries[at]).map((entry) => entry.ref)).toEqual([ref]);
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
  });

  it("argued already, what a path settled nothing of still goes once a dig settles something there", () => {
    const nothing = bookOf([titled(1, "The formula", settles([], { nothing_settled: "Nothing the answer can use." }))]);
    const argued = notebookWithArgued(nothing, new Map([["N2", SAYS()]]));
    const after = notebookAfterDig(argued, { pathId: "b1", path: "The formula", settled: ["Butter: 200 g holds up."], stillOpen: null, nodeIds: [] });
    expect(ofKind(after, "GAP")).toEqual([]);
  });

  it("every path has an entry with its title, so an objection sent to it can say where it belongs: at least its answer's own line", () => {
    const { settled: _settled, ...unknown } = settling("not stored");
    const notebook = bookOf([titled(1, "The formula", settles(["Butter: 180 g"], { not_taken: [{ point: "far", what: "A longer rise", why: "It is the schedule's.", path_id: "b2" as PathId }] }),
      { points: [point("far", "The rise is too short.")] }), path(2, { title: "The schedule", outcome: unknown })]);
    expect(notebook.entries.filter((entry) => entry.path_id === "b2")).toMatchObject([{ kind: "SETTLED", status: "SETTLED", text: "A cold rise holds up.", path: "The schedule" }]);
    expect(notebookForAi(notebook)).toContain(`"belongs_to":"The schedule"`);
  });

  it("over 300 generated debates: a notebook the contract takes, every conflict about two items, every path an objection belongs to told by its title", () => {
    let seed = 20_261_225;
    const next = (below: number): number => { seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
    const oneOf = <T,>(items: readonly T[]): T => items[next(items.length)]!;
    const seen = new Set<string>();
    for (let made = 0; made < 300; made += 1) {
      const count = 1 + next(4);
      const paths = Array.from({ length: count }, (_, at): PathsDossierPath => {
        const points = Array.from({ length: next(5) }, (__, no) => point(`p${String(at)}-${String(no)}`, `${oneOf(["Use 170 g", "Rest it", "Bake 45 minutes"])} (${String(at)})`,
          { side: oneOf(["for", "against", null] as const), disputed: next(3) === 0, onId: no > 0 && next(3) === 0 ? `p${String(at)}-0` : null }));
        const kept = points.map((one) => one.id);
        const free = kept.filter(() => next(2) === 0);
        const items = Array.from({ length: next(4) }, (): Item => { const disputed = next(3) === 0;
          return { item: `${oneOf(["Butter", "Sugar", "1. Woche", "2. Woche"])}: ${oneOf(["180", "200", "١٨٠"])} g`, rests_on: kept.filter((id) => !free.includes(id) && next(2) === 0), disputed,
            other: disputed && next(2) === 0 ? "200 g" : null }; });
        const own = settles(items, { nothing_settled: items.length === 0 ? "Nothing the answer can use." : null,
          not_taken: free.map((id) => ({ point: id, what: "A change", why: "It does not fit.", path_id: next(2) === 0 ? null : `b${String(1 + next(count))}` as PathId })) });
        const { settled: _settled, ...unknown } = settling("not stored");
        return titled(at + 1, `Title ${String(at + 1)}`, own, { points, ...(next(6) === 0 ? { outcome: FAILED } : next(6) === 0 ? { outcome: unknown } : {}) });
      });
      const notebook = bookOf(paths, { packs: next(2) === 0 ? BASE.packs : null, gap: next(2) === 0 ? BASE.gap : null });
      expect(NotebookSchema.parse(notebook)).toEqual(notebook);
      const titles = new Set(paths.map((one) => one.title));
      expect(new Set(notebook.entries.flatMap((entry) => (entry.path_id === null ? [] : [entry.path])))).toEqual(titles);
      const told = JSON.parse(notebookForAi(notebook)) as Record<string, unknown>[];
      notebook.entries.forEach((entry, at) => {
        seen.add(entry.leftover ?? "none");
        expect("belongs_to" in told[at]!, entry.ref).toBe(entry.belongs_to !== undefined);
        if (entry.belongs_to !== undefined) expect(titles).toContain(told[at]!.belongs_to);
        for (const ref of entry.about ?? []) expect(notebook.entries.find((one) => one.ref === ref)!.kind).toBe("SETTLED");
      });
    }
    expect([...seen].sort()).toEqual(["CONFLICT", "MISPLACED", "MISSING_PART", "UNTAKEN_FIX", "UNUSED_EXAMPLE", "none"].sort());
  });

  // Ruling 195. The form a notebook was read by before stage 2 (packages/contract/src/notebook.ts at 04abbd609b), copied: after a way back it reads what
  // this release stored. One it refuses is passed over for the newest it can read; when none reads, the dig ends with END_GAME_NOTEBOOK_UNREAD
  // (tests/integration/v2-paths-dig-run.test.ts holds both ends of that choice).
  it("the way back: stage 1's strict form reads a notebook with nothing left over, and refuses one that holds a conflict or any of the new members", () => {
    const id = z.string().min(1);
    const words = wholeText.max(END_GAME_LIMITS.entryTextMaxChars);
    const stageOne = z.object({ v: z.literal(1), entries: z.array(z.object({ ref: z.string().regex(/^N[1-9][0-9]*$/u),
      kind: z.enum(["BRIEF", "SETTLED", "ATTACK", "EXAMPLE", "GAP", "PATH_FAILED"]), status: z.enum(["FOUND", "ARGUED", "SETTLED", "OPEN", "SET_ASIDE", "NOT_ARGUED"]),
      path_id: id.nullable(), path: words.nullable(), text: wholeText, attack: z.enum(["ANSWERED", "DISPUTED", "UNANSWERED"]).nullable(), page: EndGameSourceSchema.nullable(),
      reason: words.nullable(), node_ids: z.array(id) }).strict()), rests_on: z.array(z.unknown()), written: z.null() }).strict();
    const reads = (notebook: Notebook): boolean => stageOne.safeParse(notebook).success;
    expect(reads(bookOf([path(1), path(2, { points: [point("a", "It dries out.")] })]))).toBe(true);
    expect(reads(twoPaths("Butter: 180 g", "Butter: 200 g"))).toBe(false);
    expect(leftoversOf(everything).map((entry) => reads({ ...everything, entries: [entry] }))).toEqual([false, false, false, false, false, false]);
  });
});

describe("notebookAfterDig", () => {
  const digOnPath1 = { pathId: "b1", path: "Path 1", settled: ["Butter: 200 g holds up.", "The arguing\nshowed why."],
    stillOpen: "Whether 200 g needs a longer rise.", nodeIds: ["d-1", "d-2"] } as const;

  it("replaces the dug path's settled entries by new ones numbered after the highest ref, and keeps every other", () => {
    const after = notebookAfterDig(book, digOnPath1);
    expect(after.entries.filter((e) => e.path_id === "b1" && e.kind === "SETTLED").map((e) => e.ref)).toEqual(["N10", "N11"]);
    expect(after.entries.filter((e) => e.kind === "SETTLED").map((e) => [e.text, e.status, e.path, e.node_ids])).toEqual([
      ["Butter: 200 g holds up.", "SETTLED", "Path 1", ["d-1", "d-2"]], ["The arguing\nshowed why.", "SETTLED", "Path 1", ["d-1", "d-2"]]]);
    expect(after.entries.some((e) => e.ref === "N4")).toBe(true);
    expect(after.entries.slice(0, -3)).toEqual(book.entries.filter((e) => e.ref !== "N2" && e.ref !== "N3"));
    expect(NotebookSchema.parse(after)).toEqual(after);
  });

  it("adds what the dig left open as an open gap, last, and none when it left nothing open", () => {
    expect(notebookAfterDig(book, digOnPath1).entries.at(-1)).toMatchObject({ kind: "GAP", status: "OPEN", text: digOnPath1.stillOpen });
    expect(notebookAfterDig(book, digOnPath1).entries.at(-1)).toMatchObject({ ref: "N12", path_id: "b1", path: "Path 1" });
    expect(notebookAfterDig(book, digOnPath1).entries.at(-1)!.node_ids).toEqual(digOnPath1.nodeIds);
    expect(notebookAfterDig(book, { ...digOnPath1, stillOpen: null }).entries.at(-1)).toMatchObject({ ref: "N11", kind: "SETTLED" });
  });

  it("never uses a ref again: a second dig counts on from the entries it removes", () => {
    const first = notebookAfterDig(book, { ...digOnPath1, stillOpen: null });
    const second = notebookAfterDig(first, { ...digOnPath1, stillOpen: null });
    expect(second.entries.filter((e) => e.kind === "SETTLED").map((e) => e.ref)).toEqual(["N12", "N13"]);
  });

  it("leaves another path's settled entries alone", () => {
    const after = notebookAfterDig(book, { ...digOnPath1, pathId: "b2", path: "Path 2" });
    expect(after.entries.filter((e) => e.kind === "SETTLED").map((e) => [e.ref, e.path_id])).toEqual([["N2", "b1"], ["N3", "b1"],
      ["N10", "b2"], ["N11", "b2"]]);
  });

  it("takes away the entry of a path without an answer once a dig brings one, and only that path's", () => {
    const onFailed = { pathId: "b2", path: "Path 2", settled: ["It holds after all."], stillOpen: null, nodeIds: ["d-2"] };
    const failedRef = book.entries.find((entry) => entry.kind === "PATH_FAILED")!.ref;
    expect(notebookAfterDig(book, onFailed).entries.some((entry) => entry.kind === "PATH_FAILED")).toBe(false);
    expect(notebookAfterDig(book, digOnPath1).entries.find((entry) => entry.kind === "PATH_FAILED")!.ref).toBe(failedRef);
  });

  it("keeps what each dig on one path left open, under refs used once", () => {
    const second = { ...digOnPath1, settled: ["Cold rise: 18 hours"], stillOpen: "Whether a warm rise does as well." };
    const once = notebookAfterDig(book, digOnPath1);
    const twice = notebookAfterDig(once, second);
    const refsOf = (notebook: Notebook) => notebook.entries.map((entry) => entry.ref);
    const newRefs = refsOf(twice).filter((ref) => !refsOf(once).includes(ref));
    expect(newRefs).toHaveLength(2);
    expect(newRefs.some((ref) => refsOf(book).includes(ref))).toBe(false);
    expect(twice.entries.filter((entry) => entry.kind === "GAP" && entry.status === "OPEN").map((entry) => entry.text)).toEqual([digOnPath1.stillOpen, second.stillOpen]);
  });

  it("a dig that settles nothing takes nothing away, so no ref is ever given twice", () => {
    expect(notebookAfterDig(book, { ...digOnPath1, settled: ["  "], stillOpen: null }).entries).toEqual(book.entries);
  });

  it("starts a new writing: the earlier answer's lines and writing stay with the earlier notebook", () => {
    const before = structuredClone(served);
    expect(notebookAfterDig(served, digOnPath1)).toMatchObject({ rests_on: [], written: null });
    expect(served).toEqual(before);
  });
});

describe("notebookAfterDig, item by item (stage 2, Task 33b)", () => {
  type Item = Partial<PathSettles["items"][number]>;
  const settles = (items: readonly (string | Item)[], over: Partial<PathSettles> = {}): PathSettles => PathSettlesSchema.parse({ not_taken: [], nothing_settled: items.length === 0 ? "Nothing the answer can use." : null, ...over,
    items: items.map((one) => ({ item: "", rests_on: [], disputed: false, other: null, ...(typeof one === "string" ? { item: one } : one) })) });
  const inItems = (no: number, title: string, of: PathSettles, over: Partial<PathsDossierPath> = {}) => path(no, { title, outcome: { ...settling(settledTextOf(of)), settles: of }, ...over });
  const OPEN_TEXT = "Whether a mixer is needed.";
  const bookOf = (one: PathSettles, other: PathSettles, over: Partial<BookInput> = {}): Notebook => notebookOf({ ...BASE, packs: null, paths: [inItems(1, "The formula", one, { points: [point("a-1", "The rise is too short; make it 14 hours.")] }),
    inItems(2, "The schedule", other)], gap: { points: [{ text: OPEN_TEXT, path_id: "b1" }, { text: "How is it stored?", path_id: null }] }, ...over });
  const before = bookOf(settles(["Butter: 180 g", "Salt: 5 g"]), settles(["Butter: 200 g", "Oven: 170 °C"]));
  const DIG_RUN = "77777777-7777-4777-8777-777777777777";
  const dig = (over: Partial<DigForNotebook> = {}): DigForNotebook => ({ pathId: "b1", path: "The formula", settled: ["200 g holds without a mixer."], settles: settles(["Butter: 200 g"]), objections: [], packs: [], dug: null,
    stillOpen: null, nodeIds: ["d-1"], ...over });
  const textsOf = (notebook: Notebook) => notebook.entries.map((entry) => entry.text);
  const ofKind = (notebook: Notebook, kind: NotebookEntry["kind"]) => notebook.entries.filter((entry) => entry.kind === kind);
  const itemsOn = (notebook: Notebook, pathId: string) => notebook.entries.filter((entry) => entry.kind === "SETTLED" && entry.path_id === pathId).map((entry) => entry.text);
  /** Refs that name one thing before and another after. */
  const reusedRefs = (one: Notebook, other: Notebook) => other.entries.filter((entry) => one.entries.some((held) => held.ref === entry.ref && held.text !== entry.text)).map((entry) => entry.ref);
  const SAYS: LeftoverArgued = { argument: "The schedule is right.", reply: "Take 200 g.", agrees: true, change: null, answerNow: "Butter: 200 g" };
  const argued = (notebook: Notebook) => notebookWithArgued(notebook, new Map([[ofKind(notebook, "CONFLICT")[0]!.ref, SAYS]]));
  const sound = (notebook: Notebook) => {
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    for (const conflict of ofKind(notebook, "CONFLICT")) for (const ref of conflict.about!) expect(notebook.entries.find((entry) => entry.ref === ref)?.kind).toBe("SETTLED");
  };

  it("the path's old items go and its new ones come, each with its own points; its words and what the dig settled in a text are no entry; every other entry keeps its ref", () => {
    const after = notebookAfterDig(before, dig({ settles: settles([{ item: "Butter: 200 g", rests_on: ["p-7"] }, { item: "Salt: 5 g", disputed: true, other: "6 g" }]) }));
    expect(after.entries.filter((entry) => entry.path_id === "b1" && entry.kind === "SETTLED").map((entry) => [entry.text, entry.status, entry.other ?? null, entry.node_ids, entry.path])).toEqual([
      ["Butter: 200 g", "SETTLED", null, ["p-7"], "The formula"], ["Salt: 5 g", "OPEN", "6 g", ["d-1"], "The formula"]]);
    expect(textsOf(after)).not.toContain("200 g holds without a mixer.");
    expect(reusedRefs(before, after)).toEqual([]);
    expect(after.entries.filter((entry) => entry.path_id === "b2")).toEqual(before.entries.filter((entry) => entry.path_id === "b2"));
    sound(after);
  });

  it("the point the dig was started from goes once the dig settled something, and only then (Ruling 68)", () => {
    const dug = { path_id: "b1", text: OPEN_TEXT };
    const after = notebookAfterDig(before, dig({ dug }));
    expect(textsOf(after)).not.toContain(OPEN_TEXT);
    expect(reusedRefs(before, after)).toEqual([]);
    for (const settled of [[], [""], ["  "]]) expect(textsOf(notebookAfterDig(before, dig({ settles: settles(["Butter: 180 g", "Salt: 5 g"]), settled, dug })))).toContain(OPEN_TEXT);
    expect(textsOf(notebookAfterDig(before, dig({ dug: { path_id: "b2", text: OPEN_TEXT } })))).toContain(OPEN_TEXT);
    // The very last entry gone, no later dig is given its ref.
    const last = notebookOf({ ...BASE, packs: null, paths: [inItems(1, "The formula", settles(["Salt: 5 g"]))], gap: { points: [{ text: OPEN_TEXT, path_id: "b1" }] } });
    const twice = notebookAfterDig(notebookAfterDig(last, dig({ dug })), dig({ settles: settles(["Butter: 210 g"]) }));
    expect(reusedRefs(last, twice)).toEqual([]);
  });

  describe("two paths that settled the same thing differently", () => {
    it("a dig that closes the disagreement takes its line away; one that opens one adds it, about the items as they stand now", () => {
      expect(ofKind(before, "CONFLICT")).toHaveLength(1);
      const closed = notebookAfterDig(before, dig());
      expect(ofKind(closed, "CONFLICT")).toEqual([]);
      const opened = notebookAfterDig(closed, dig({ settles: settles(["Butter: 200 g", "Oven: 190 °C"]) }));
      expect(ofKind(opened, "CONFLICT")).toMatchObject([{ status: "NOT_ARGUED", leftover: "CONFLICT", path_id: null }]);
      expect(ofKind(opened, "CONFLICT")[0]!.about!.map((ref) => opened.entries.find((entry) => entry.ref === ref)!.text)).toEqual(["Oven: 190 °C", "Oven: 170 °C"].sort().reverse());
      expect(reusedRefs(closed, opened)).toEqual([]);
      [closed, opened].forEach(sound);
    });

    it("keeps its status and what was argued of it when another path is dug, and when its items come back under new refs", () => {
      const old = ofKind(argued(before), "CONFLICT")[0]!;
      const elsewhere = notebookAfterDig(argued(before), dig({ pathId: "b3", path: "The tin", settles: settles(["Tin: 1 l"]) }));
      expect(ofKind(elsewhere, "CONFLICT")).toEqual([old]);
      const back = notebookAfterDig(argued(before), dig({ settles: settles(["Salt: 5 g", "Butter: 180 g"]) }));
      expect(ofKind(back, "CONFLICT")).toMatchObject([{ ref: old.ref, text: old.text, status: "ARGUED", argument: SAYS.argument, reply: SAYS.reply }]);
      expect(ofKind(back, "CONFLICT")[0]!.about).not.toEqual(old.about);
      expect(ofKind(back, "CONFLICT")[0]!.about!.map((ref) => back.entries.find((entry) => entry.ref === ref)!.text)).toEqual(["Butter: 180 g", "Butter: 200 g"]);
      [elsewhere, back].forEach(sound);
      // Another amount is another disagreement: nobody argued that one.
      expect(ofKind(notebookAfterDig(argued(before), dig({ settles: settles(["Butter: 160 g"]) })), "CONFLICT")).toMatchObject([{ status: "NOT_ARGUED" }]);
      expect(ofKind(notebookAfterDig(argued(before), dig({ settles: settles(["Butter: 160 g"]) })), "CONFLICT")[0]).not.toHaveProperty("argument");
    });

    it("neighbours are those of the person's order, not of the order the digs came in", () => {
      const three = notebookOf({ ...BASE, packs: null, gap: null, paths: ["180 g", "180 g", "220 g"].map((amount, at) => inItems(at + 1, `T${String(at + 1)}`, settles([`Butter: ${amount}`]))) });
      const after = notebookAfterDig(three, dig({ path: "T1", settles: settles(["Butter: 180 g", "Salt: 5 g"]), order: ["b1", "b2", "b3"] }));
      expect(ofKind(after, "CONFLICT")).toEqual(ofKind(three, "CONFLICT"));
    });

    it("read the other way round it is the same disagreement, and each half still names its own item", () => {
      const back = notebookAfterDig(argued(before), dig({ settles: settles(["Butter: 180 g"]), order: ["b2", "b1"] }));
      const [conflict] = ofKind(back, "CONFLICT");
      expect(conflict).toMatchObject({ status: "ARGUED", text: ofKind(before, "CONFLICT")[0]!.text });
      expect(conflict!.about!.map((ref) => back.entries.find((entry) => entry.ref === ref)!.text)).toEqual(["Butter: 180 g", "Butter: 200 g"]);
    });

    it("dug itself, it goes once that dig settled something, though the two items still differ", () => {
      const dug = { path_id: null, text: ofKind(before, "CONFLICT")[0]!.text };
      const same = settles(["Butter: 180 g", "Salt: 5 g"]);
      expect(ofKind(notebookAfterDig(before, dig({ settles: same, dug })), "CONFLICT")).toEqual([]);
      expect(ofKind(notebookAfterDig(before, dig({ settles: same, dug, settled: [] })), "CONFLICT")).toHaveLength(1);
    });
  });

  /* Stage 2, Task 36 (Ruling 132): the open point a dig settled when no path's items close it. */
  describe("an open point that a dig settled", () => {
    const SETTLED = "Two bakes side by side: 200 g holds.";
    const closed = (notebook: Notebook, point: Parameters<typeof refsOfPoint>[1], settled = SETTLED) => notebookWithPointClosed(notebook, new Set(refsOfPoint(notebook, point)), settled);
    const conflict = ofKind(before, "CONFLICT")[0]!;

    it("a disagreement is argued, with what settled it; the dig after it, on another path or on one of the two that keeps its amount, does not bring it back", () => {
      const settled = closed(before, { path_id: null, text: conflict.text });
      expect(settled.entries).toEqual(before.entries.map((entry) => (entry.ref === conflict.ref ? { ...entry, status: "ARGUED", argument: SETTLED } : entry)));
      sound(settled);
      const later = [dig({ pathId: "b3", path: "The tin", settles: settles(["Tin: 1 l"]) }), dig({ settles: settles(["Butter: 180 g", "Salt: 6 g"]) }), dig({ pathId: "b2", path: "The schedule", settles: settles(["Butter: 200 g"]) })]
        .reduce((notebook, next) => notebookAfterDig(notebook, next), settled);
      expect(ofKind(later, "CONFLICT")).toMatchObject([{ ref: conflict.ref, status: "ARGUED", argument: SETTLED }]);
      sound(later);
      // Taken out instead, it would be found again as new.
      const gone = { ...before, entries: before.entries.filter((entry) => entry !== conflict) };
      expect(ofKind(notebookAfterDig(gone, dig({ pathId: "b3", path: "The tin", settles: settles(["Tin: 1 l"]) })), "CONFLICT")).toMatchObject([{ status: "NOT_ARGUED" }]);
    });

    it("what an earlier step left between two AIs goes: the other side and the reply; a gap that is no leftover is argued without a reason", () => {
      const between = notebookWithArgued(before, new Map([[conflict.ref, { ...SAYS, agrees: false, change: "Take 190 g.", answerNow: "Butter: 190 g" }]]));
      const was = ofKind(between, "CONFLICT")[0]!;
      expect([was.status, was.reply === undefined, was.argument === undefined]).toEqual(["OPEN", false, false]);
      const settled = closed(between, { path_id: null, text: was.text });
      const now = ofKind(settled, "CONFLICT")[0]!;
      expect(now).toMatchObject({ status: "ARGUED", argument: SETTLED });
      expect([now.other, now.reply]).toEqual([undefined, undefined]);
      sound(settled);
      const gap = notebookWithLeftOpen(before, { pathId: "b1", text: "Does it freeze?", nodeIds: [], byForm: true });
      const answered = closed(gap, { path_id: "b1", text: " Does it freeze? " }).entries.at(-1)!;
      expect(answered).toMatchObject({ kind: "GAP", status: "ARGUED", text: "Does it freeze?" });
      expect(answered).not.toHaveProperty("argument");
      sound(closed(gap, { path_id: "b1", text: "Does it freeze?" }));
    });

    it("the point is found by its path and its words; from a page, by its words alone, with the other side beside them or not", () => {
      const gap = before.entries.find((entry) => entry.text === OPEN_TEXT)!;
      expect(refsOfPoint(before, { path_id: "b1", text: OPEN_TEXT })).toEqual([gap.ref]);
      expect(refsOfPoint(before, { path_id: null, text: OPEN_TEXT })).toEqual([]);
      expect(refsOfPoint(before, { text: OPEN_TEXT })).toEqual([gap.ref]);
      const disputed = bookOf(settles(["Salt: 5 g"]), settles([{ item: "Rise: 12 hours", disputed: true, other: "14 hours" }]));
      const { ref } = disputed.entries.find((entry) => entry.text === "Rise: 12 hours")!;
      for (const text of ["Rise: 12 hours", "Rise: 12 hours (14 hours)"]) expect(refsOfPoint(disputed, { text })).toEqual([ref]);
      expect(refsOfPoint(disputed, { path_id: null, text: "Rise: 12 hours (14 hours)" })).toEqual([ref]);
      expect(refsOfPoint(disputed, { path_id: "b1", text: "Rise: 12 hours" })).toEqual([]);
    });

    it("what is settled, argued or set aside already is no open point, nor is what the person asked for; no ref, or one the notebook does not hold, changes nothing", () => {
      for (const text of ["Butter: 180 g", BRIEF]) expect(refsOfPoint(before, { text })).toEqual([]);
      expect(refsOfPoint(argued(before), { text: conflict.text })).toEqual([]);
      expect(notebookWithPointClosed(before, new Set(), SETTLED)).toBe(before);
      expect(notebookWithPointClosed(before, new Set(["N999"]), SETTLED).entries).toEqual(before.entries);
      const settledRef = before.entries.find((entry) => entry.text === "Butter: 180 g")!.ref;
      expect(notebookWithPointClosed(before, new Set([settledRef]), SETTLED).entries).toEqual(before.entries);
    });
  });

  it("a text without items (Ruling 95): the path's items stay, and what the dig settled is one more settled entry", () => {
    const after = notebookAfterDig(before, dig({ settles: null }));
    expect(itemsOn(after, "b1")).toEqual(["Butter: 180 g", "Salt: 5 g", "200 g holds without a mixer."]);
    expect(notebookAfterDig(before, dig({ settles: null, settled: [] })).entries).toEqual(before.entries);
    expect(notebookAfterDig(after, dig({ settles: null })).entries).toEqual(after.entries);
  });

  it("a path that had no answer, or settled nothing, says so no more once a dig settled something there; one that settles nothing now says that", () => {
    const failed = notebookOf({ ...BASE, packs: null, gap: null, paths: [path(1, { outcome: FAILED })] });
    for (const over of [{}, { settles: null }]) expect(ofKind(notebookAfterDig(failed, dig(over)), "PATH_FAILED")).toEqual([]);
    expect(ofKind(notebookAfterDig(failed, dig({ settles: null, settled: [] })), "PATH_FAILED")).toHaveLength(1);
    const nothing = notebookAfterDig(before, dig({ settles: settles([]) }));
    expect(nothing.entries.filter((entry) => entry.path_id === "b1" && entry.leftover === "MISSING_PART").map((entry) => [entry.kind, entry.text])).toEqual([["GAP", "Nothing the answer can use."]]);
    expect(itemsOn(nothing, "b1")).toEqual([]);
    for (const over of [{}, { settles: null }]) expect(textsOf(notebookAfterDig(nothing, dig(over)))).not.toContain("Nothing the answer can use.");
  });

  it("the dig's own objections end as those of a first debate do, each once however often the dig is read", () => {
    const points = [point("d-9", "The dough gets too warm."), point("d-8", "Use 210 g."), point("d-7", "Chill the bowl.", { onId: "d-9" }), point("d-6", "The rise is too short.")];
    const own = dig({ objections: points, settles: settles([{ item: "Butter: 200 g", rests_on: ["p-1"] }], { not_taken: [{ point: "d-9", what: "A cooler dough", why: "It was measured.", path_id: null },
      { point: "d-6", what: "A longer rise", why: "It is the schedule's.", path_id: "b2" as PathId }] }) });
    const after = notebookAfterDig(before, own);
    const added = ofKind(after, "ATTACK").slice(1);
    expect(added.map((entry) => [entry.text, entry.status, entry.leftover ?? null, entry.reason, entry.belongs_to ?? null, entry.node_ids])).toEqual([
      ["The dough gets too warm.", "SET_ASIDE", null, "It was measured.", null, ["d-9", "d-7"]], ["Use 210 g.", "NOT_ARGUED", "UNTAKEN_FIX", null, null, ["d-8"]],
      ["The rise is too short.", "NOT_ARGUED", "MISPLACED", "It is the schedule's.", "b2", ["d-6"]]]);
    expect(ofKind(notebookAfterDig(after, own), "ATTACK")).toEqual(ofKind(after, "ATTACK"));
    sound(after);
  });

  it("what the dig left open comes last, and one open point is listed once, under the ref it had, however it is written", () => {
    const after = notebookAfterDig(before, dig({ stillOpen: "Whether 200 g needs a longer rise." }));
    expect(after.entries.at(-1)).toMatchObject({ kind: "GAP", status: "OPEN", path_id: "b1", text: "Whether 200 g needs a longer rise." });
    const again = notebookAfterDig(after, dig({ stillOpen: "whether 200 g  needs a longer rise." }));
    expect(ofKind(again, "GAP")).toEqual(ofKind(after, "GAP"));
    // Also against what the answer's own writing left open, whichever came first.
    const open = { pathId: "b1", text: "WHETHER 200 g needs a longer rise.", nodeIds: [], byForm: true };
    expect(notebookWithLeftOpen(after, open)).toEqual(after);
    const writers = notebookWithLeftOpen(notebookAfterDig(before, dig()), open);
    expect(ofKind(notebookAfterDig(writers, dig({ stillOpen: "Whether 200 g needs a longer rise." })), "GAP")).toEqual(ofKind(writers, "GAP"));
    // Without the digs' finds: letter for letter, as before.
    const { byForm: _byForm, ...plain } = open;
    expect(notebookWithLeftOpen(after, plain).entries).toHaveLength(after.entries.length + 1);
  });

  describe("the examples of a dig's pages", () => {
    const RECIPE = padded("Flour 500 g, butter 200 g, 4 eggs.", 500);
    const LETTER = "Dear Ms Rossi, I am leaving my post at the end of the month.";
    const own = (quote: string | null, over: Partial<WebPackPage> = {}, cited: readonly string[] = [], run = DIG_RUN): DigPack => ({ dig: run, links: new Map([["page-9", "https://bakery.example/no-mixer"]]), cited: new Set(cited),
      pack: { pathRef: "b2", pages: [page("page-9", { title: "Without a mixer", ...(quote === null ? { exampleLost: true as const } : {}), ...over })], extracts: quote === null ? [] : [{ label: "S2-1", pageId: "page-9", quote, example: true }] } });
    const examples = (notebook: Notebook) => ofKind(notebook, "EXAMPLE").map((entry) => [entry.text, entry.status, entry.leftover ?? null, entry.extract ?? null]);

    it("are entries of the path the dig changed, with the place in that dig's own pack; one no point cites is left over; its text is found there", () => {
      const after = notebookAfterDig(before, dig({ packs: [own(RECIPE)] }));
      const [entry] = ofKind(after, "EXAMPLE");
      expect(entry).toMatchObject({ path_id: "b1", path: "The formula", text: "Without a mixer", status: "FOUND", leftover: "UNUSED_EXAMPLE", extract: { dig: DIG_RUN, path_id: "b2", label: "S2-1" },
        page: { site: "bakery.example", link: "https://bakery.example/no-mixer" } });
      expect(exampleSourcesOf(after, null, new Map(), [own(RECIPE)]).get(entry!.ref)).toEqual({ pageId: "page-9", quote: RECIPE });
      for (const none of [[], [own(RECIPE, {}, [], "another-dig")]]) expect(exampleSourcesOf(after, null, new Map(), none).size).toBe(0);
      expect(ofKind(notebookAfterDig(before, dig({ packs: [own(RECIPE, {}, ["S2-1"])] })), "EXAMPLE")[0]).not.toHaveProperty("leftover");
      sound(after);
    });

    it("the same text, or the same place, is listed once, whichever debate read it first", () => {
      const first = packsOf({ pathRef: "b1", pages: [page("page-1", { title: "The old page" })], extracts: [{ label: "S1-1", pageId: "page-1", quote: RECIPE, example: true }] });
      const having = bookOf(settles(["Butter: 180 g"]), settles(["Butter: 200 g"]), { packs: first });
      const read = (notebook: Notebook, packs: readonly DigPack[]) => notebookAfterDig(notebook, dig({ packs, exampleTexts: exampleSourcesOf(notebook, first, new Map(), packs) }));
      expect(examples(read(having, [own(RECIPE)]))).toEqual(examples(having));
      const after = read(having, [own(LETTER)]);
      expect(examples(after).map(([text]) => text)).toEqual(["The old page", "Without a mixer"]);
      expect(examples(read(after, [own(LETTER)]))).toEqual(examples(after));
      // Both texts are found, each in its own debate's pack.
      expect([...exampleSourcesOf(after, first, new Map(), [own(LETTER)]).values()].map((one) => one.quote)).toEqual([RECIPE, LETTER]);
    });

    it("one the dig found and could not keep is set aside with no text, once a page, and is no leftover; a page that is listed already is not said to be lost", () => {
      const after = notebookAfterDig(before, dig({ packs: [own(null)] }));
      expect(examples(after)).toEqual([["Without a mixer", "SET_ASIDE", null, null]]);
      expect(exampleSourcesOf(after, null, new Map(), [own(null)]).size).toBe(0);
      expect(examples(notebookAfterDig(after, dig({ packs: [own(null)] })))).toEqual(examples(after));
      const found = notebookAfterDig(before, dig({ packs: [own(RECIPE)] }));
      expect(examples(notebookAfterDig(found, dig({ packs: [own(null, {}, [], "a-later-dig")] })))).toEqual(examples(found));
      sound(after);
    });

    it("one that was lost and that a later dig reads whole is said to be lost no more", () => {
      const lost = notebookAfterDig(before, dig({ packs: [own(null)] }));
      const after = notebookAfterDig(lost, dig({ packs: [own(RECIPE, {}, [], "a-later-dig")] }));
      expect(examples(after)).toEqual([["Without a mixer", "FOUND", "UNUSED_EXAMPLE", { dig: "a-later-dig", path_id: "b2", label: "S2-1" }]]);
      expect(reusedRefs(lost, after)).toEqual([]);
    });

    it("beside a notebook written before the places were kept, that one's own texts are still found", () => {
      const first = packsOf(pack("b1", page("page-1")));
      const { entries } = bookOf(settles(["Butter: 180 g"]), settles(["Butter: 200 g"]), { packs: first });
      const older: Notebook = { ...before, entries: entries.map(({ extract: _place, leftover: _kind, ...entry }) => entry) };
      const after = notebookAfterDig(older, dig({ packs: [own(LETTER)] }));
      expect([...exampleSourcesOf(after, first, new Map(), [own(LETTER)]).values()].map((one) => one.quote).sort()).toEqual([LETTER, threeAmounts400Chars].sort());
    });
  });

  it("on a notebook that holds a lost example and an argued disagreement, both stand after a dig on a third path; the lost one is not found by it", () => {
    const lost = packsOf({ pathRef: "b1", pages: [page("page-1", { title: "Lost page", exampleLost: true })], extracts: [] });
    const having = argued(bookOf(settles(["Butter: 180 g"]), settles(["Butter: 200 g"]), { packs: lost }));
    const after = notebookAfterDig(having, dig({ pathId: "b3", path: "The tin", settles: settles(["Tin: 1 l"]) }));
    expect(after.entries.slice(0, having.entries.length)).toEqual(having.entries);
    expect(ofKind(after, "EXAMPLE")).toMatchObject([{ text: "Lost page", status: "SET_ASIDE" }]);
    expect(ofKind(after, "CONFLICT")).toMatchObject([{ status: "ARGUED", argument: SAYS.argument }]);
  });

  /* The review of the whole, 25 Dec 2026 (A-I1): a disagreement is known by its item's name and its two amounts, never by the words of one pair of paths. */
  describe("a disagreement a dig settled stays settled", () => {
    const SETTLED = "Two bakes side by side: 180 g holds.";
    const threeOf = (...texts: readonly string[]): Notebook => notebookOf({ ...BASE, packs: null, gap: null, paths: texts.map((text, at) => inItems(at + 1, `T${String(at + 1)}`, settles([text]))) });
    const three = threeOf("Butter: 180 g", "Butter: 200 g", "Butter: 180 g");
    /** The first disagreement, closed as the version of a dig started from it closes it. */
    const closed = (notebook: Notebook): Notebook => notebookWithPointClosed(notebook, new Set(refsOfPoint(notebook, { path_id: null, text: ofKind(notebook, "CONFLICT")[0]!.text })), SETTLED);
    const ends = (notebook: Notebook) => ofKind(notebook, "CONFLICT").map((entry) => [entry.status, entry.argument ?? null]);
    const DONE = ["ARGUED", SETTLED];
    const NEW = ["NOT_ARGUED", null];
    const digOn = (no: number, ...items: readonly string[]) => dig({ pathId: `b${String(no)}`, path: `T${String(no)}`, settles: settles(items), order: ["b1", "b2", "b3"] });

    it("of three paths, 180, 200 and 180 g: the one question is closed whole, and no later dig brings either half of it back", () => {
      expect(ends(three)).toEqual([NEW, NEW]);
      const after = closed(three);
      expect(ends(after)).toEqual([DONE, DONE]);
      const later = [digOn(3, "Butter: 180 g", "Tin: 1 l"), digOn(1, "Butter: 180 g", "Salt: 5 g"), digOn(2, "Butter: 200 g")].reduce((notebook, next) => notebookAfterDig(notebook, next), after);
      expect(ends(later)).toEqual([DONE, DONE]);
      expect(ofKind(later, "CONFLICT").map((entry) => entry.ref)).toEqual(ofKind(three, "CONFLICT").map((entry) => entry.ref));
      [after, later].forEach(sound);
    });

    it("a third amount is another question: it stays open when the first is closed, and is a new one when a later dig brings it", () => {
      expect(ends(closed(threeOf("Butter: 180 g", "Butter: 200 g", "Butter: 220 g")))).toEqual([DONE, NEW]);
      expect(ends(closed(threeOf("Butter: 180 g", "Butter: 200 g", "Butter: 200 g")))).toEqual([DONE]);
      expect(ends(notebookAfterDig(closed(three), digOn(3, "Butter: 220 g")))).toEqual([DONE, NEW]);
      const both = notebookOf({ ...BASE, packs: null, gap: null, paths: [inItems(1, "T1", settles(["Butter: 180 g", "Sugar: 180 g"])), inItems(2, "T2", settles(["Butter: 200 g", "Sugar: 200 g"]))] });
      expect(ends(closed(both))).toEqual([DONE, NEW]);
    });

    it("a later dig that only says the item in other words does not open it again; its entry is told in the words of now", () => {
      const after = closed(before);
      const { ref } = ofKind(before, "CONFLICT")[0]!;
      for (const text of ["Butter: 180 g, cold", "Butter ..... 180 g", "BUTTER: 180g (soft)"]) {
        const reworded = notebookAfterDig(after, dig({ settles: settles([text]) }));
        expect(ends(reworded), text).toEqual([DONE]);
        expect(ofKind(reworded, "CONFLICT")[0]).toMatchObject({ ref, text: expect.stringContaining(text) });
        expect(ofKind(reworded, "CONFLICT")[0]!.about!.map((held) => reworded.entries.find((entry) => entry.ref === held)!.text)).toEqual([text, "Butter: 200 g"]);
        sound(reworded);
        // And once more, from those words to others.
        expect(ends(notebookAfterDig(reworded, dig({ settles: settles(["Butter: 180 g, in cubes"]) })))).toEqual([DONE]);
      }
      // One that nobody argued, or on which two AIs did not agree, stays as open as it was.
      expect(ends(notebookAfterDig(before, dig({ settles: settles(["Butter: 180 g, cold"]) })))).toEqual([NEW]);
      const between = notebookWithArgued(before, new Map([[ref, { ...SAYS, agrees: false, change: "Take 190 g." }]]));
      expect(ofKind(notebookAfterDig(between, dig({ settles: settles(["Butter: 180 g, cold"]) })), "CONFLICT")).toMatchObject([{ status: "OPEN", argument: SAYS.argument, reply: SAYS.reply, other: "Take 190 g." }]);
    });

    it("another amount, unit or sign is no other way to say it: the disagreement is open again", () => {
      for (const text of ["Butter: 160 g", "Butter: 180 kg", "Butter: <180 g", "Butter: 180 g and 20 g of oil", "Butter: 1.80 g"]) {
        expect(ends(notebookAfterDig(closed(before), dig({ settles: settles([text]) }))), text).toEqual([NEW]);
      }
    });

    it("a path that comes in later with one of the two amounts opens nothing; the number that tells two things of one path apart still does", () => {
      const joined = notebookAfterDig(closed(before), dig({ pathId: "b3", path: "The tin", settles: settles(["Butter: 180 g"]), order: ["b1", "b2", "b3"] }));
      expect(ends(joined)).toEqual([DONE, DONE]);
      sound(joined);
      const weeks = (first: string, second: string) => settles([`1. Woche: ${first}`, `2. Woche: ${second}`]);
      const running = closed(notebookOf({ ...BASE, packs: null, gap: null, paths: [inItems(1, "T1", weeks("5 km", "9 km")), inItems(2, "T2", weeks("6 km", "9 km"))] }));
      const later = notebookAfterDig(notebookAfterDig(running, digOn(1, "1. Woche: 5 km", "2. Woche: 5 km")), digOn(2, "1. Woche: 6 km", "2. Woche: 6 km"));
      expect(ends(later)).toEqual([DONE, NEW]);
    });
  });

  /* The review of the whole, 25 Dec 2026 (A-I2): an objection of the dug path that nobody argued is judged again against what the path settles now, by code alone. */
  describe("an earlier objection of the path, once a dig changed the path", () => {
    const FIX = "Use 200 g of butter, 180 is too dry.";
    const notTaken = (id: string, why: string, pathId: string | null = null) => ({ point: id, what: "More butter", why, path_id: pathId as PathId | null });
    const having = (text = FIX, over: Partial<PathSettles> = {}): Notebook => notebookOf({ ...BASE, packs: null, gap: null, paths: [
      inItems(1, "The formula", settles(["Butter: 180 g"], over), { points: [point("a-1", text)] }), inItems(2, "The schedule", settles(["Rise: 12 hours"]), { points: [point("a-2", text)] })] });
    const objections = (notebook: Notebook) => ofKind(notebook, "ATTACK").map((entry) => [entry.node_ids[0], entry.status, entry.leftover ?? null, entry.reason]);
    const OPEN = ["a-1", "NOT_ARGUED", "UNTAKEN_FIX", null];
    const TAKEN = ["a-1", "ARGUED", null, null];
    const ELSEWHERE = ["a-2", "NOT_ARGUED", "UNTAKEN_FIX", null];
    const now = (item: string | Item, over: Partial<DigForNotebook> = {}, more: Partial<PathSettles> = {}) => dig({ settles: settles([item], more), ...over });

    it("the path took it: an item rests on it, an item went for it, or the item it names has its amount now; it is argued, under its own number, and another path's stays", () => {
      const book = having();
      expect(objections(book)).toEqual([OPEN, ELSEWHERE]);
      const went = now("Butter: 200 g", {}, { not_taken: [{ point: "a-1", what: "Butter: 180 g", why: "Too dry.", path_id: null }] });
      for (const next of [now({ item: "Fat: plenty", rests_on: ["A-1"] }), went, now({ item: "Butter: 200 g", rests_on: ["d-1"] })]) {
        const after = notebookAfterDig(book, next);
        expect(objections(after).slice(0, 2)).toEqual([TAKEN, ELSEWHERE]);
        expect(ofKind(after, "ATTACK")[0]).toMatchObject({ ref: ofKind(book, "ATTACK")[0]!.ref, text: FIX, attack: null });
        sound(after);
        // A later dig on another path leaves it so.
        expect(objections(notebookAfterDig(after, dig({ pathId: "b3", path: "The tin", settles: settles(["Tin: 1 l"]) }))).slice(0, 2)).toEqual([TAKEN, ELSEWHERE]);
      }
    });

    it("one that does not name its item is taken when the dig was started on that very objection, and only with its amount in the path", () => {
      const book = having("Use 200 g, 180 is too dry.");
      const startedOn = ["Use 200 g, 180 is too dry."];
      expect(objections(notebookAfterDig(book, now("Butter: 200 g", { startedOn })))[0]).toEqual(TAKEN);
      expect(objections(notebookAfterDig(book, now("Butter: 180 g", { startedOn })))[0]).toEqual(OPEN);
      // Else the amount may be another thing's. It is then no fix the path lacks, as in a first debate, and still one nobody argued.
      expect(objections(notebookAfterDig(book, now("Flour: 200 g")))[0]).toEqual(["a-1", "NOT_ARGUED", null, null]);
    });

    // The re-review of 25 Dec 2026 (R-I1).
    it("the dig was started on that very objection and settled something: it is argued, whichever way it went, and only that one", () => {
      const book = having();
      const refused = { startedOn: [` ${FIX} `], didSettle: true };
      for (const next of [now("Butter: 180 g", refused), now("Salt: 5 g", refused), dig({ settles: null, ...refused })]) {
        const after = notebookAfterDig(book, next);
        expect(objections(after).slice(0, 2)).toEqual([TAKEN, ELSEWHERE]);
        expect(ofKind(after, "ATTACK")[0]).toMatchObject({ ref: ofKind(book, "ATTACK")[0]!.ref, text: FIX, attack: null });
        sound(after);
      }
      // Settled nothing, or started on other words, or on another path: as it was.
      for (const next of [now("Butter: 180 g", { startedOn: [FIX] }), now("Butter: 180 g", { startedOn: [FIX], didSettle: false }), now("Butter: 180 g", { startedOn: ["Is it enough butter?"], didSettle: true }),
        now("Tin: 1 l", { ...refused, pathId: "b3", path: "The tin" })]) expect(objections(notebookAfterDig(book, next)).slice(0, 2)).toEqual([OPEN, ELSEWHERE]);
      // A reason the path gives says more: it is set aside with it. One sent to another path is argued: the dig has just looked at it.
      expect(objections(notebookAfterDig(book, now("Butter: 180 g", refused, { not_taken: [notTaken("a-1", "It turned greasy.")] })))[0]).toEqual(["a-1", "SET_ASIDE", "UNTAKEN_FIX", "It turned greasy."]);
      expect(objections(notebookAfterDig(book, now("Butter: 180 g", refused, { not_taken: [notTaken("a-1", "It is enough.", "b2")] })))[0]).toEqual(TAKEN);
    });

    // The look at join step 4 (J-1).
    it("the dig was started on two of the path's objections: both are argued, or only the one its own path of the dig found something on; one of another path never is", () => {
      const SALT = "Use 12 g of salt.";
      const first = having();
      const book: Notebook = { ...first, entries: [...first.entries, { ...ofKind(first, "ATTACK")[0]!, ref: "N99", text: SALT, node_ids: ["a-9"] }] };
      const both = { startedOn: [FIX, SALT, ofKind(first, "ATTACK")[1]!.text], didSettle: true };
      const statusOf = (over: Partial<DigForNotebook>) => objections(notebookAfterDig(book, now("Butter: 180 g", { ...both, ...over })));
      const [one, other] = [TAKEN, ["a-9", "ARGUED", null, null]];
      expect(statusOf({})).toEqual([one, ELSEWHERE, other]);
      expect(statusOf({ foundOn: [SALT] })).toEqual([OPEN, ELSEWHERE, other]);
      expect(statusOf({ foundOn: [FIX] })).toEqual([one, ELSEWHERE, ["a-9", ...OPEN.slice(1)]]);
      expect(statusOf({ didSettle: false })).toEqual([OPEN, ELSEWHERE, ["a-9", ...OPEN.slice(1)]]);
    });

    // The last look at join step 4 (N-1).
    it("one the dig found nothing on is not taken by another thing's item of the same amount; one it found something on is, as when the dig was started on it alone", () => {
      const BAKE = "Bake 10 minutes longer.";
      const book = having(BAKE);
      const started = { startedOn: [BAKE, "Does the dough need a rest?"], didSettle: true };
      const rest = (over: Partial<DigForNotebook>) => objections(notebookAfterDig(book, now("Rest the dough: 10 minutes", { ...started, ...over })))[0]!;
      expect(rest({ foundOn: ["Does the dough need a rest?"] }).slice(0, 2)).toEqual(["a-1", "NOT_ARGUED"]);
      expect(rest({ foundOn: [BAKE] })).toEqual(TAKEN);
      expect(rest({})).toEqual(TAKEN);
      // An item of its own name has the amount: the path took it, whatever the dig found.
      expect(objections(notebookAfterDig(having(), now("Butter: 200 g", { startedOn: [FIX], didSettle: true, foundOn: [] })))[0]).toEqual(TAKEN);
    });

    it("the path did not take it: it stays as it was; with a reason of the path's own it is set aside with that, as in a first debate", () => {
      const book = having();
      for (const next of [now("Butter: 180 g"), now("Butter: 190 g"), now("Salt: 5 g"), dig({ settles: null }), now("Butter: 200 g", { pathId: "b3", path: "The tin" })]) {
        const after = notebookAfterDig(book, next);
        expect(after.entries.filter((entry) => entry.kind === "ATTACK")).toEqual(ofKind(book, "ATTACK"));
      }
      expect(objections(notebookAfterDig(book, now("Butter: 180 g", {}, { not_taken: [notTaken("a-1", "It turned greasy.")] })))[0]).toEqual(["a-1", "SET_ASIDE", "UNTAKEN_FIX", "It turned greasy."]);
      // Of two amounts one is not there: the fix is not taken.
      const two = having("Use 200 g of butter and 12 g of salt.");
      expect(objections(notebookAfterDig(two, now("Butter: 200 g")))[0]).toEqual(OPEN);
      // Left disputed, it is the item that is open, with both sides; the objection is not told as taken.
      expect(objections(notebookAfterDig(book, now({ item: "Butter: 180 g", disputed: true, other: "200 g" })))[0]).toEqual(["a-1", "NOT_ARGUED", null, null]);
    });

    it("one the path refused before, or sent to another path, loses that word once the path took it, and keeps it else", () => {
      for (const [pathId, was] of [[null, ["a-1", "SET_ASIDE", "UNTAKEN_FIX", "It is enough."]], ["b2", ["a-1", "NOT_ARGUED", "MISPLACED", "It is enough."]]] as const) {
        const book = having(FIX, { not_taken: [notTaken("a-1", "It is enough.", pathId)] });
        expect(objections(book)[0]).toEqual(was);
        expect(objections(notebookAfterDig(book, now("Salt: 5 g")))[0]).toEqual(was);
        const after = notebookAfterDig(book, now({ item: "Butter: 200 g", rests_on: ["a-1"] }));
        expect(objections(after)[0]).toEqual(TAKEN);
        expect(ofKind(after, "ATTACK")[0]).not.toHaveProperty("belongs_to");
        sound(after);
      }
    });

    it("one that was argued, answered or left disputed is not judged again", () => {
      const ended = notebookOf({ ...BASE, packs: null, gap: null, paths: [inItems(1, "The formula", settles(["Butter: 180 g"]), { points: [point("a-1", FIX), point("r-1", "No.", { onId: "a-1" }), point("a-3", FIX, { disputed: true })] })] });
      expect(objections(ended)).toEqual([["a-1", "ARGUED", null, null], ["a-3", "OPEN", null, null]]);
      expect(ofKind(notebookAfterDig(ended, now({ item: "Butter: 200 g", rests_on: ["a-1", "a-3"] })), "ATTACK")).toEqual(ofKind(ended, "ATTACK"));
      const book = having();
      const { ref } = ofKind(book, "ATTACK")[0]!;
      const argued = notebookWithArgued(book, new Map([[ref, { ...SAYS, agrees: false }]]));
      expect(ofKind(notebookAfterDig(argued, now("Butter: 200 g")), "ATTACK")).toEqual(ofKind(argued, "ATTACK"));
    });
  });
});

describe("notebookWithPublicDig", () => {
  const ownDig = { pathId: "b2", path: "Path 2", settled: ["The owner's own dig settled this."], stillOpen: "What the owner's dig left open.", nodeIds: ["o-1"] };
  const privateBook = notebookAfterDig(book, ownDig);
  // A visitor's notebook starts from the page's own, so its refs are the same names for other things.
  const visitorsBook = notebookAfterDig(book, { pathId: "b1", path: "Path 1", settled: ["The visitor's line.", "The visitor's summary."],
    stillOpen: "What the visitor left open.", nodeIds: ["v-1"] });
  const textsOf = (notebook: Notebook, pathId: string, kind: string) =>
    notebook.entries.filter((entry) => entry.path_id === pathId && entry.kind === kind && (kind !== "GAP" || entry.status === "OPEN")).map((entry) => entry.text);
  const joined = notebookWithPublicDig(privateBook, visitorsBook, "b1");

  it("puts the visitor's settled lines in place of that path's, and keeps the owner's own entries", () => {
    expect(textsOf(joined, "b1", "SETTLED")).toEqual(["The visitor's line.", "The visitor's summary."]);
    expect(textsOf(joined, "b2", "SETTLED")).toEqual(textsOf(privateBook, "b2", "SETTLED"));
    expect(joined.entries).toContainEqual(privateBook.entries.find((entry) => entry.text === ownDig.stillOpen));
    expect(NotebookSchema.safeParse(joined).success).toBe(true);
    expect(joined).toMatchObject({ rests_on: [], written: null });
    const highest = Math.max(...privateBook.entries.map((entry) => Number(entry.ref.slice(1))));
    const newRefs = [1, 2, 3].map((step) => `N${String(highest + step)}`);
    expect(joined.entries.slice(-3).map((entry) => entry.ref)).toEqual(newRefs);
  });

  it("adds a point the visitor left open once", () => {
    expect(textsOf(joined, "b1", "GAP")).toEqual(["What the visitor left open."]);
    expect(textsOf(notebookWithPublicDig(joined, visitorsBook, "b1"), "b1", "GAP")).toEqual(textsOf(joined, "b1", "GAP"));
  });

  it("takes nothing away when the visitor's notebook settles nothing on the path", () => {
    const nothing = { ...visitorsBook, entries: visitorsBook.entries.filter((entry) => entry.path_id !== "b1") };
    expect(notebookWithPublicDig(privateBook, nothing, "b1").entries).toEqual(privateBook.entries);
  });

  /* Stage 2, Task 36: what a visitor's notebook holds of the path beside what it settled, and the open point the visitor's dig closed. */
  const withMore = (notebook: Notebook, ...more: readonly Partial<NotebookEntry>[]): Notebook => NotebookSchema.parse({ ...notebook, entries: [...notebook.entries,
    ...more.map((over, at) => ({ ref: `N${String(900 + at)}`, kind: "GAP", status: "OPEN", path_id: "b1", path: "Path 1", text: "Text", attack: null, page: null, reason: null, node_ids: [], ...over }))] });

  it("takes the path's disputed items, its refused and misplaced objections and its examples too, each once; an example by its page, never by a place in the visitor's pack", () => {
    const found = { title: "A visitor's page", site: "loaf.example", link: "https://loaf.example/one" };
    const theirs = withMore(visitorsBook, { kind: "SETTLED", text: "Salt: 5 g", other: "6 g" }, { kind: "ATTACK", status: "SET_ASIDE", text: "It is too salty.", reason: "Nobody tasted it.", node_ids: ["v-7"] },
      { kind: "ATTACK", status: "OPEN", leftover: "MISPLACED", belongs_to: "b2", text: "The oven is too hot.", node_ids: ["v-8"] },
      { kind: "ATTACK", status: "SET_ASIDE", leftover: "MISPLACED", belongs_to: "b7", text: "Sent to nowhere we know.", node_ids: ["v-9"] },
      { kind: "EXAMPLE", status: "FOUND", text: found.title, page: found, extract: { dig: "77777777-7777-4777-8777-777777777777", path_id: "b1", label: "S1-1" } },
      { kind: "ATTACK", status: "OPEN", text: "An objection on another path.", path_id: "b2", node_ids: ["v-10"] });
    const both = notebookWithPublicDig(privateBook, theirs, "b1");
    const taken = both.entries.filter((entry) => !privateBook.entries.some((held) => held.ref === entry.ref));
    expect(taken.map((entry) => [entry.kind, entry.status, entry.text])).toEqual([["SETTLED", "SETTLED", "The visitor's line."], ["SETTLED", "SETTLED", "The visitor's summary."], ["GAP", "OPEN", "What the visitor left open."],
      ["SETTLED", "OPEN", "Salt: 5 g"], ["ATTACK", "SET_ASIDE", "It is too salty."], ["ATTACK", "OPEN", "The oven is too hot."], ["ATTACK", "SET_ASIDE", "Sent to nowhere we know."], ["EXAMPLE", "FOUND", found.title]]);
    expect(taken.find((entry) => entry.text === "The oven is too hot.")).toMatchObject({ belongs_to: "b2", leftover: "MISPLACED" });
    expect(taken.find((entry) => entry.text === "Sent to nowhere we know.")).not.toHaveProperty("belongs_to");
    expect(taken.at(-1)).toMatchObject({ page: found });
    expect(taken.at(-1)).not.toHaveProperty("extract");
    expect(NotebookSchema.parse(both)).toEqual(both);
    const twice = notebookWithPublicDig(both, theirs, "b1");
    expect(twice.entries.map((entry) => entry.text).sort()).toEqual(both.entries.map((entry) => entry.text).sort());
  });

  it("what two paths settle differently is looked for again: a new disagreement is there, one the visitor's dig ended is not, and no entry names an item that is gone", () => {
    const amounts = (one: string, other: string) => notebookOf({ ...BASE, packs: null, gap: null, paths: [path(1, { outcome: settling(one) }), path(2, { outcome: settling(other) })] });
    const items = (text: string) => ({ settled: [], settles: PathSettlesSchema.parse({ items: [{ item: text, rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null }) });
    const conflictsIn = (notebook: Notebook) => notebook.entries.filter((entry) => entry.kind === "CONFLICT");
    const withItems = (one: string, other: string): Notebook => notebookAfterDig(notebookAfterDig(amounts(one, other), { pathId: "b1", path: "Path 1", ...items(one), stillOpen: null, nodeIds: [] }), { pathId: "b2", path: "Path 2", ...items(other), stillOpen: null, nodeIds: [] });
    const [differ, agree] = [withItems("Butter: 180 g", "Butter: 200 g"), withItems("Butter: 200 g", "Butter: 200 g")];
    expect([conflictsIn(differ).length, conflictsIn(agree).length]).toEqual([1, 0]);
    expect(conflictsIn(notebookWithPublicDig(differ, agree, "b1"))).toEqual([]);
    const opened = notebookWithPublicDig(agree, differ, "b1");
    expect(conflictsIn(opened)).toMatchObject([{ status: "NOT_ARGUED", text: expect.stringMatching(/180 g.*200 g/u) }]);
    const kept = notebookWithPublicDig(differ, differ, "b1");
    for (const notebook of [opened, kept]) for (const ref of conflictsIn(notebook)[0]!.about!) expect(notebook.entries.find((entry) => entry.ref === ref)?.kind).toBe("SETTLED");
    expect(conflictsIn(kept).map((entry) => entry.ref)).toEqual(conflictsIn(differ).map((entry) => entry.ref));
    expect(new Set(opened.entries.map((entry) => entry.ref)).size).toBe(opened.entries.length);
  });

  it("closes the open point the visitor's dig closed: by its words, or by the entry the owner's own list names behind the words the page shows; one the visitor's notebook has open stays", () => {
    const POINT = "Nobody said how to store it.";
    const mine = notebookWithLeftOpen(privateBook, { pathId: "b2", text: "Does it freeze?", nodeIds: [] });
    const byWords = notebookWithPublicDig(mine, withMore(visitorsBook, { path_id: null, path: null, status: "ARGUED", text: POINT }), "added:op:0123456789abcdef0123456789abcdef");
    expect(mine.entries.find((entry) => entry.text === POINT)!.status).toBe("NOT_ARGUED");
    expect(byWords.entries.find((entry) => entry.text === POINT)!.status).toBe("ARGUED");
    const shown = "Does it freeze? — Nobody tried.";
    const theirs = withMore(visitorsBook, { path_id: null, path: null, status: "ARGUED", text: shown });
    const { ref } = mine.entries.find((entry) => entry.text === "Does it freeze?")!;
    const status = (notebook: Notebook) => notebook.entries.find((entry) => entry.ref === ref)!.status;
    expect(status(notebookWithPublicDig(mine, theirs, "b1", [{ text: shown, dig: { ref } }]))).toBe("ARGUED");
    expect(status(notebookWithPublicDig(mine, theirs, "b1"))).toBe("OPEN");
    expect(status(notebookWithPublicDig(mine, withMore(visitorsBook, { path_id: null, path: null, text: shown }), "b1", [{ text: shown, dig: { ref } }]))).toBe("OPEN");
  });

  it("a disagreement that is settled in the owner's notebook stays so when the visitor's dig only says its item in other words", () => {
    const items = (text: string) => ({ settled: [], settles: PathSettlesSchema.parse({ items: [{ item: text, rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null }), stillOpen: null, nodeIds: [] });
    const own = notebookOf({ ...BASE, packs: null, gap: null, paths: [path(1, { outcome: settling("Butter: 180 g") }), path(2, { outcome: settling("Butter: 200 g") })] });
    const conflict = own.entries.find((entry) => entry.kind === "CONFLICT")!;
    const done = notebookWithPointClosed(own, new Set([conflict.ref]), "180 g holds.");
    const visitors = notebookAfterDig(own, { pathId: "b1", path: "Path 1", ...items("Butter: 180 g, cold") });
    expect(notebookWithPublicDig(done, visitors, "b1").entries.filter((entry) => entry.kind === "CONFLICT")).toMatchObject([{ ref: conflict.ref, status: "ARGUED", argument: "180 g holds." }]);
  });

  it("takes away the path's missing answer when the visitor's dig gave it one", () => {
    const onFailed = notebookAfterDig(book, { pathId: "b2", path: "Path 2", settled: ["It holds after all."], stillOpen: null, nodeIds: [] });
    expect(notebookWithPublicDig(book, onFailed, "b2").entries.some((entry) => entry.kind === "PATH_FAILED")).toBe(false);
  });
});
