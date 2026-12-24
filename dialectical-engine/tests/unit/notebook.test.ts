// tests/unit/notebook.test.ts
// The end game, stage 1, Task 2 (design 2026-12-22, part 4): THE NOTEBOOK OF A DEBATE, built by code from what the run stored. Its entries'
// order, kinds and statuses; no entry cut; an example once per page across the paths, named by the page's title; what counts as an example
// (Ruling 9); an example not read in full; and the notebook after a dig: the dug path's settled entries replaced, every other ref kept, no
// ref used again. Data made up.
import { describe, expect, it } from "vitest";
import { NotebookSchema, settledTextOf, type Notebook, type PathOutcome, type PathSettles } from "@debateai/contract";
import { notebookForAi } from "@debateai/story";
import type { PathId } from "@debateai/kernel";
import { examplePageIdsOf, exampleSourcesOf, isExampleExtract, notebookAfterDig, notebookOf, notebookWithPublicDig, withExamplesNotRead } from "../../apps/runner/src/notebook.js";
import type { PathRewritePoint } from "../../apps/runner/src/path-rewrite-material.js";
import type { PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import { debateWebPacks, type WebPack, type WebPackPage } from "../../apps/runner/src/web-packs.js";

type BookInput = Parameters<typeof notebookOf>[0];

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
      point("a-1", "The rise is too short; make it 12 hours."), point("r-1", "Twelve hours it is.", { onId: "A-1", side: "for" }),
      point("a-2", "Use 200 g of butter.", { disputed: true }), point("r-2", "180 g is enough.", { onId: "a-2" }),
      point("a-3", "The tin is too small.")
    ]
  }),
  path(2, { outcome: FAILED })
];
const BASE: BookInput = {
  brief: BRIEF, paths: PATHS, gap: { points: [{ text: "Nobody said how to store it.", path_id: null }] }, packs: packsOf(pack("b1", page("page-1")))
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
    const entries = notebookOf({ brief: BRIEF, gap: null, packs: null,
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

  it("an objection the path did not take has its reason beside it, and keeps how it ended", () => {
    const refused = own(SETTLES).entries.find((e) => e.text === "The tin is too small.")!;
    expect(refused).toMatchObject({ kind: "ATTACK", status: "NOT_ARGUED", attack: "UNANSWERED", what: "Use a larger tin", reason: "The tin holds one loaf of this size.", node_ids: ["a-3"] });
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

  it("refuses a dig that settles nothing, by a code", () => {
    expect(() => notebookAfterDig(book, { ...digOnPath1, settled: ["  "] })).toThrow(expect.objectContaining({ code: "END_GAME_DIG_SETTLES_NOTHING" }));
  });

  it("starts a new writing: the earlier answer's lines and writing stay with the earlier notebook", () => {
    const before = structuredClone(served);
    expect(notebookAfterDig(served, digOnPath1)).toMatchObject({ rests_on: [], written: null });
    expect(served).toEqual(before);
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

  it("takes away the path's missing answer when the visitor's dig gave it one", () => {
    const onFailed = notebookAfterDig(book, { pathId: "b2", path: "Path 2", settled: ["It holds after all."], stillOpen: null, nodeIds: [] });
    expect(notebookWithPublicDig(book, onFailed, "b2").entries.some((entry) => entry.kind === "PATH_FAILED")).toBe(false);
  });
});
