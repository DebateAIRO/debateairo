// tests/unit/public-dig-base.test.ts
// Stage 1 "one answer", Task 18: A DIG ON A PUBLIC PAGE, OR ON A PERSON'S PRIVATE COPY OF ONE, WRITES THE WHOLE ANSWER AGAIN. What the API puts in
// the dig's copy of the page (the served answer with the page's own notebook, or its plain texts once staff changed the page), the one guard on
// that copy's size, and what the runner's two lanes read of it: the run ids meet, every answered path of a card dig is kept, nothing private and
// nothing staff took out goes in, and a debate without an end game keeps every byte. Made-up data only.
import { describe, expect, it, vi } from "vitest";
import {
  NotebookSchema, PublicDebateSchema, PublicMaterialSchema, endGamePlainTexts, publicAdvicePieceOf, publicNotebookOf, type EndGame, type Notebook, type PublicDebate, type PublicMaterial
} from "@debateai/contract";
import type { PublicPageUpdateRead, WebSealed } from "@debateai/db";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import { mergedPublicDebate, mergedPublicPage, publicMaterialOf, sealedDigMaterial, type AddedPageUpdate, type PublicPageForDig } from "../../apps/api/src/public-tree.js";
import { dugPathOf, notebookOfDig } from "../../apps/runner/src/end-game-after-dig.js";
import type { PathRewriteDigPath } from "../../apps/runner/src/path-rewrite-material.js";
import { alsoSettledOf, ownFindingsOf, publicEndGameBasisOf, type VersionFound } from "../../apps/runner/src/public-end-game.js";
import { dossierFromMaterial, pageAnswerOf, publicEndGameInputOf, type OwnDigRead } from "../../apps/runner/src/public-tree-sources.js";
import { publicEndGame } from "../support/public-end-game-fixture.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

const NOW = new Date("2026-12-22T10:00:00.000Z");
const ROOT_RUN = "e8000000-0000-4000-8000-000000000001";
const DIG_RUN = "e8000000-0000-4000-8000-000000000002";
const UPDATE_ID = "c8000000-0000-4000-8000-000000000001";
const PATH_UPDATE_ID = "c8000000-0000-4000-8000-000000000002";
const CARD = "added:w";
const CARD_TEXT = "Would a colder oven keep the crumb open?";
const FIRST_TEXT = "/answer/summary_segments/0/text";

/* ----------------------------------------------------------------- the page */

const GAME = publicEndGame();
const LATER = publicEndGame({ title: "Overnight panettone", choices: [] });
const segmentsOf = (game: EndGame) => endGamePlainTexts(game).map((text) => ({ text }));
const seeded = PublicDebateSchema.parse(seedPublicDebates()[0]);
const { contributions: _c, main_answer_update: _m, reports: _r, ...firstCopy } = seeded;
/** A debate that had an end game, as its page's first copy holds it: the two plain texts, and no word of the structure. */
const SNAPSHOT = PublicDebateSchema.parse({ ...firstCopy, answer: { ...firstCopy.answer, summary_segments: segmentsOf(GAME) } });
const PATHS = SNAPSHOT.story_short!.paths.map((path) => path.position_ref);
const [DUG_PATH, OTHER_PATH] = [PATHS[0]!, PATHS[1]!];

const bookEntry = (ref: string, over: Partial<Notebook["entries"][number]>): Notebook["entries"][number] =>
  ({ ref, kind: "SETTLED", status: "SETTLED", path_id: null, path: null, text: "Text", attack: null, page: null, reason: null, node_ids: [], ...over });
const PAGE_BOOK: Notebook = NotebookSchema.parse({ v: 1, rests_on: [{ part: 0, line: 0, refs: ["N2"] }], written: { artifact_ref: "raw", attempt: 1, check_refs: [], checked: true }, entries: [
  bookEntry("N1", { kind: "BRIEF", status: "FOUND", text: "A panettone recipe I can bake at home" }),
  bookEntry("N2", { path_id: DUG_PATH, path: "The dough", text: "Butter: 180 g" }),
  bookEntry("N3", { path_id: OTHER_PATH, path: "The oven", text: "Oven: 170 °C" })] });
/** The page's own notebook as a dig reads it: which entries a line rests on, and how the answer was written, are nobody's to read. */
const READ_BOOK: Notebook = { ...PAGE_BOOK, rests_on: [], written: null };
const pieceOf = (game: EndGame, notebook: Notebook = PAGE_BOOK) => ({ v: 1 as const, end_game: game, settled: {}, notebook });
const PIECES = { first: pieceOf(GAME), advice: publicAdvicePieceOf(false) };

const updateRow = (seq: number, value: unknown, over: Partial<PublicPageUpdateRead> = {}): PublicPageUpdateRead => ({ update_id: UPDATE_ID, update_seq: seq, kind: "MAIN_ANSWER", position_ref: null,
  contributor: null, contributed_at: null, recorded_at: `2026-12-21T1${String(seq)}:00:00.000Z`, content: value as never, ...over } as unknown as PublicPageUpdateRead);
const answerRow = (game: EndGame = LATER) => updateRow(1, { v: 1, segments: [...endGamePlainTexts(game)], written_at: "2026-12-21T11:00:00.000Z" });
const pathRow = (positionRef: string, line = "A colder oven dries the crumb.") => updateRow(2, { v: 1, line, summary: "Two bakes showed it.", fate: "FELL", what_changed: [], own_rewrite: true, on_ref: null,
  dig_paths: [], written_at: "2026-12-21T12:00:00.000Z" }, { update_id: PATH_UPDATE_ID, kind: "PATH", position_ref: positionRef, contributed_at: "2026-12-21T12:00:00.000Z", contributor: "Ada" } as never);

type PageOver = Readonly<{ pieces?: Readonly<Record<string, unknown>>; updates?: readonly PublicPageUpdateRead[]; added?: readonly AddedPageUpdate[]; hadEndGame?: boolean;
  corrected?: Readonly<{ pointer: string; text: string }>; changed?: boolean; snapshot?: PublicDebate }>;
const inputOf = (over: PageOver): Parameters<typeof mergedPublicPage>[1] => ({ updates: over.updates ?? [], reports: [], open: (envelope) => envelope, pieces: new Map(Object.entries(over.pieces ?? PIECES)),
  ...(over.added === undefined ? {} : { added: over.added }),
  ...(over.corrected === undefined && over.changed !== true ? {} : { overlay: { changed: true, corrections: over.corrected === undefined ? [] : [{ piece_kind: "SNAPSHOT" as const,
    piece_key: SNAPSHOT.public_ref, pointer: over.corrected.pointer, content: { text: over.corrected.text } as never }] } }) });
/** The page as a dig reads it. */
function pageForDig(over: PageOver = {}): PublicPageForDig {
  const read = mergedPublicPage(over.snapshot ?? SNAPSHOT, { ...inputOf(over), forDig: { hadEndGame: over.hadEndGame ?? true } });
  return { debate: read.debate, endGameBase: read.endGameBase ?? null };
}
const materialOf = (over: PageOver & Readonly<{ card?: string }> = {}): PublicMaterial => {
  const page = pageForDig(over);
  return publicMaterialOf(page.debate, { now: NOW, endGameBase: page.endGameBase, ...(over.card === undefined ? {} : { card: { place: "w", text: over.card } }) });
};

describe("what the API puts in a dig's copy of a page that shows an end game", () => {
  it("the answer the page shows with that version's own notebook, last in the copy; which entries a line rests on is left out", () => {
    const material = materialOf();
    expect(material.end_game_base).toEqual({ end_game: GAME, notebook: READ_BOOK });
    expect(Object.keys(material).at(-1)).toBe("end_game_base");
    expect(PublicMaterialSchema.parse(JSON.parse(JSON.stringify(material)))).toEqual(material);
    // A newer version on the page is its own piece, never the first one's.
    const newer = { ...READ_BOOK, entries: [...READ_BOOK.entries, bookEntry("N4", { text: "The later version's own." })] };
    expect(materialOf({ updates: [answerRow()], pieces: { ...PIECES, [UPDATE_ID]: pieceOf(LATER, newer) } }).end_game_base).toEqual({ end_game: LATER, notebook: newer });
  });

  // Task 31f keeps, in a page's first piece, the path each open point belongs to. The page's read says it; a dig gets it from its own open point.
  it("the first version is handed on without the path the page keeps of an open point, so stage 1 reads the copy; a later version keeps its places in the notebook", () => {
    const keeping = (game: EndGame, dig: NonNullable<EndGame["open"][number]["dig"]>): EndGame => ({ ...game, open: game.open.map((item, at) => (at === 0 ? { ...item, dig } : item)) });
    const pieces = { ...PIECES, first: pieceOf(keeping(GAME, { ref: null, path_id: "b1" })) };
    expect(materialOf({ pieces }).end_game_base).toEqual({ end_game: GAME, notebook: READ_BOOK });
    const later = keeping(LATER, { ref: "N2", path_id: "b1" });
    expect(materialOf({ updates: [answerRow()], pieces: { ...pieces, [UPDATE_ID]: pieceOf(later) } }).end_game_base).toEqual({ end_game: later, notebook: READ_BOOK });
  });

  it("the page itself never carries it, and is the page every reader has", () => {
    const { debate } = pageForDig({ updates: [answerRow()] });
    expect(debate).toEqual(mergedPublicDebate(SNAPSHOT, inputOf({ updates: [answerRow()] })));
    expect(JSON.stringify(debate)).not.toContain("end_game_base");
  });

  it("a debate that never had an end game: no member, and every byte as before", () => {
    const page = pageForDig({ pieces: {}, hadEndGame: false });
    expect(page.endGameBase).toBeNull();
    const today = publicMaterialOf(mergedPublicDebate(SNAPSHOT, inputOf({ pieces: {} })), { now: NOW });
    expect(today).not.toHaveProperty("end_game_base");
    expect(JSON.stringify(publicMaterialOf(page.debate, { now: NOW, endGameBase: page.endGameBase }))).toBe(JSON.stringify(today));
  });

  it("a debate that asked for a thing and got an ordinary answer: its advice flag gives no base", () => {
    const page = pageForDig({ pieces: { advice: publicAdvicePieceOf(true) }, hadEndGame: false });
    expect(page.endGameBase).toBeNull();
    expect(page.debate.advice_line).toBe(true);
    // Its first piece still says by itself that the debate has one.
    expect(pageForDig({ hadEndGame: false }).endGameBase).toEqual({ end_game: GAME, notebook: READ_BOOK });
  });

  it("a piece that is gone, does not read, or is not of the text shown: the page's two plain texts and a notebook of the page; the advice line's flag, and true when none reads", () => {
    for (const first of [undefined, { v: 1 }, pieceOf(LATER)]) {
      const { end_game_base: base } = materialOf({ pieces: { ...(first === undefined ? {} : { first }), advice: publicAdvicePieceOf(false) } });
      expect(base!.end_game).toEqual({ harm: false, corrected: { answer: expect.arrayContaining(["Two-day panettone"]) as unknown, details: expect.any(Array) as unknown } });
      expect(base!.notebook).toEqual(publicNotebookOf(pageForDig({ pieces: {} }).debate, base!.end_game, {}, {}));
    }
    expect(materialOf({ pieces: { advice: publicAdvicePieceOf(true) } }).end_game_base!.end_game.harm).toBe(true);
    expect(materialOf({ pieces: {} }).end_game_base!.end_game.harm).toBe(true);
  });

  it("a private copy's own version on top is its own piece; without one the plain texts of that version", () => {
    const { content: _content, ...update } = answerRow();
    const added = { update, value: answerRow().content } as AddedPageUpdate;
    expect(materialOf({ added: [{ ...added, piece: pieceOf(LATER) }] }).end_game_base).toEqual({ end_game: LATER, notebook: READ_BOOK });
    const without = materialOf({ added: [added] }).end_game_base!;
    expect(without.end_game).toHaveProperty("corrected");
    expect(JSON.stringify(without.end_game)).toContain("Overnight panettone");
  });
});

describe("once staff changed the page, what they took out reaches no dig", () => {
  const corrected = { pointer: FIRST_TEXT, text: "Corrected words" };

  it("the corrected plain texts, the harm mark, and a notebook of the page as it reads now", () => {
    const material = materialOf({ corrected, updates: [pathRow(DUG_PATH)] });
    expect(material.end_game_base!.end_game).toMatchObject({ harm: false, corrected: { answer: ["Corrected words"] } });
    const text = JSON.stringify(material);
    for (const hidden of ["Butter: 180 g", "Two paths weigh the crumb differently.", "Oven: 170 °C", "bakery.example"]) expect(text, hidden).not.toContain(hidden);
    expect(material.end_game_base!.notebook).toMatchObject({ rests_on: [], written: null });
  });

  it("also where the correction is elsewhere on the page, or staff took out a report or a dig: nothing stored beside a version is handed on", () => {
    for (const over of [{ corrected: { pointer: "/question", text: "Corrected question?" } }, { changed: true }]) {
      const { end_game_base: base } = materialOf(over);
      expect(base!.end_game).toHaveProperty("corrected");
      expect(JSON.stringify(base)).not.toContain("Two paths weigh the crumb differently.");
      expect(JSON.stringify(base!.notebook)).not.toContain("Oven: 170 °C");
    }
    expect(materialOf({ corrected: { pointer: "/question", text: "Corrected question?" } }).end_game_base!.notebook.entries[0]).toMatchObject({ kind: "BRIEF", text: "Corrected question?" });
  });

  it("a version written after the change has no structure to hand on either, and neither has the page after the clean-up took the pieces", () => {
    const later = materialOf({ changed: true, updates: [answerRow()], pieces: { ...PIECES, [UPDATE_ID]: pieceOf(LATER) } }).end_game_base!;
    expect(later.end_game).toHaveProperty("corrected");
    const cleaned = materialOf({ corrected, pieces: { advice: publicAdvicePieceOf(true) } }).end_game_base!;
    expect(cleaned.end_game).toMatchObject({ harm: true, corrected: { answer: ["Corrected words"] } });
  });
});

describe("the one guard on the copy's size (Ruling 38)", () => {
  /** Sealed as the database keeps it: longer than what it holds. */
  const seal = vi.fn(async (material: PublicMaterial): Promise<WebSealed> => ({ envelope: { ciphertext: Buffer.from(JSON.stringify(material)).toString("base64") }, attestation: "00" }) as unknown as WebSealed);
  const sizeOf = (sealed: WebSealed): number => Buffer.byteLength(JSON.stringify(sealed.envelope), "utf8");
  const LONG = "The first dough rests overnight in a warm place. ".repeat(20).trim();
  const large = pageForDig({ pieces: { ...PIECES, first: pieceOf(GAME, { ...PAGE_BOOK, entries: [PAGE_BOOK.entries[0]!,
    ...Array.from({ length: 4_000 }, (_, at) => bookEntry(`N${String(at + 2)}`, { path_id: DUG_PATH, text: `${String(at)} ${LONG}` }))] }) } });

  it("a copy its table would refuse is sealed once more with the plain texts in the structure's place: nothing is cut, the size is logged, no text is", async () => {
    seal.mockClear();
    const logged: string[] = [];
    const kept = (await sealedDigMaterial({ page: large, now: NOW, seal, log: (line) => { logged.push(line); } }))!;
    expect(seal).toHaveBeenCalledTimes(2);
    expect(sizeOf(kept.sealed)).toBeLessThanOrEqual(4_194_304);
    expect(kept.material.end_game_base!.end_game).toMatchObject({ harm: false, corrected: { answer: expect.arrayContaining(["Strong flour: 250 g"]) as unknown } });
    expect(kept.material.end_game_base!.notebook).toMatchObject({ written: null });
    const { end_game_base: _base, ...rest } = kept.material;
    expect(rest).toEqual(publicMaterialOf(large.debate, { now: NOW }));
    expect(logged.map((line) => JSON.parse(line) as unknown)).toEqual([{ kind: "DEBATEAI_PUBLIC_DIG", code: "DIG_MATERIAL_TOO_LARGE", bytes: expect.any(Number) as unknown }]);
  });

  it("a page too long for the table even with the plain texts: that is logged too, under a code of its own, and the table decides", async () => {
    const logged: string[] = [];
    // Sealed, even the plain texts come out longer than the table takes (many long texts on the page, none of them the end game's).
    const kept = await sealedDigMaterial({ page: large, now: NOW, seal: async () => ({ envelope: { ciphertext: "A".repeat(4_200_000) }, attestation: "00" }) as unknown as WebSealed, log: (line) => { logged.push(line); } });
    expect(kept).not.toBeNull();
    expect(logged.map((line) => (JSON.parse(line) as { code: string }).code)).toEqual(["DIG_MATERIAL_TOO_LARGE", "DIG_MATERIAL_STILL_TOO_LARGE"]);
    expect(logged.join()).not.toContain("panettone");
  });

  it("any other copy is sealed once, whole; one that cannot be sealed is none", async () => {
    seal.mockClear();
    const page = pageForDig();
    expect((await sealedDigMaterial({ page, now: NOW, seal, card: { place: "w", text: CARD_TEXT } }))!.material)
      .toEqual(publicMaterialOf(page.debate, { now: NOW, endGameBase: page.endGameBase, card: { place: "w", text: CARD_TEXT } }));
    expect(seal).toHaveBeenCalledTimes(1);
    expect(await sealedDigMaterial({ page, now: NOW, seal: async () => null })).toBeNull();
  });
});

/* ----------------------------------------------------------------- the runner's two lanes */

const version = (over: Partial<VersionFound> = {}): VersionFound => ({ key: UPDATE_ID, version: 3, segments: endGamePlainTexts(LATER), parts: async () => ({ endGame: LATER, notebook: READ_BOOK }), ...over });
const basis = (material: Pick<PublicMaterial, "end_game_base">, found: VersionFound | null = null, had = true) =>
  publicEndGameBasisOf({ material, hasEndGame: async () => had, newest: async () => found });

describe("which answer a dig writes again", () => {
  it("the page's own, until an allowed dig wrote one since: then that version, its structure and its notebook", async () => {
    const material = materialOf();
    expect(await basis(material)).toEqual({ basis: { endGame: GAME, notebook: READ_BOOK, version: "first", ownersEndGame: null }, earlier: null });
    expect(await basis(material, version())).toEqual({ basis: { endGame: LATER, notebook: READ_BOOK, version: UPDATE_ID, ownersEndGame: null }, earlier: { version: 3, segments: endGamePlainTexts(LATER) } });
  });

  it("a version whose parts do not read goes on as its texts, over the page's own notebook", async () => {
    for (const parts of [{ endGame: null, notebook: READ_BOOK }, { endGame: LATER, notebook: null }]) {
      expect((await basis(materialOf(), version({ parts: async () => parts })))!.basis).toEqual({ endGame: null, notebook: READ_BOOK, version: UPDATE_ID, ownersEndGame: GAME });
    }
  });

  it("on a page staff changed no version's structure or notebook is even read: its texts alone go on, over the page's fresh notebook", async () => {
    const material = materialOf({ corrected: { pointer: FIRST_TEXT, text: "Corrected words" } });
    const parts = vi.fn(async () => ({ endGame: LATER, notebook: READ_BOOK }));
    const read = (await basis(material, version({ parts })))!;
    expect(parts).not.toHaveBeenCalled();
    expect(read.basis).toEqual({ endGame: null, notebook: material.end_game_base!.notebook, version: UPDATE_ID, ownersEndGame: material.end_game_base!.end_game });
  });

  it("a debate without an end game writes as before; a copy without its base, of a debate that had one, is refused: no prose is written over a recipe", async () => {
    expect(await basis({}, null, false)).toBeNull();
    await expect(basis({})).rejects.toMatchObject({ code: "MAIN_ANSWER_COPY_OUTDATED" });
  });
});

/* ----------------------------------------------------------------- the tree the update reads */

const digPath = (ref: string, over: Partial<PathRewriteDigPath> = {}): PathRewriteDigPath => ({ positionRef: ref, statement: `What ${ref} said.`,
  points: [{ id: `point-${ref}`, text: `A point of ${ref}.`, onId: null, side: "for", trust: null, disputed: false }], extracts: [], ...over });
const rewrite = (lines: Readonly<Record<string, string>>, over: Record<string, unknown> = {}) => ({ text: { line: "A colder oven: it fell.", summary: "Two bakes dried out.", fate: "FELL" }, what_changed: [],
  dig_paths: Object.entries(lines).map(([position_ref, line]) => ({ position_ref, line, fate: "HELD_UP" })), ...over });
const ownDig = (over: Partial<OwnDigRead> = {}): OwnDigRead => ({ runId: DIG_RUN, rootPath: CARD, onRoot: true, level: 1, finishedAt: "2026-12-22T09:00:00.000Z", picks: [{ text: "Is it colder ovens?", author: "PERSON" as never }],
  digPaths: [digPath("b1"), digPath("b2")], content: rewrite({ b1: "At 160 °C the crumb dries.", b2: "At 150 °C it stays raw." }), sources: [], ...over });
const newRow = (ref: string, line = "A colder oven: it fell.", at = "2026-12-22T09:30:00.000Z") => ({ ref, line, summary: "Two bakes dried out.", fate: "FELL" as const, written_at: at });
async function readOf(over: Readonly<{ page?: PageOver & Readonly<{ card?: string }>; own?: OwnDigRead | null; rows?: ReturnType<typeof newRow>[]; found?: VersionFound }> = {}) {
  const page = materialOf({ card: CARD_TEXT, ...over.page });
  const again = (await basis(page, over.found ?? null))!;
  const read = publicEndGameInputOf({ page, again, rootRunId: ROOT_RUN, ask: { depthParams: { depth: 1 }, planTier: "free" }, rows: over.rows ?? [newRow(CARD)], own: over.own === undefined ? ownDig() : over.own });
  return { page, again, read };
}
/** The notebook that dig's version is written from. */
const written = ({ read }: Awaited<ReturnType<typeof readOf>>, positionRef = CARD) => notebookOfDig({ runId: DIG_RUN, input: read.input, basis: read.endGame!, positionRef,
  thisDig: { addsPath: false, dug: null } })!;
const settledOn = (notebook: Notebook, pathId: string) => notebook.entries.filter((entry) => entry.path_id === pathId && entry.kind === "SETTLED").map((entry) => entry.text);

describe("the run ids meet (carried point 21): the climb names the debate by its run, a page by its reference", () => {
  it("a visitor's card dig: the pair the climb asks with is the very pair the added path carries", async () => {
    const { read, page } = await readOf();
    // What the climb hands over (path-climb.ts): the run the dig was dug from, and the path it dug there.
    const dug = { runId: ROOT_RUN, pathId: CARD };
    const path = dugPathOf(read.input, dug);
    expect([path?.added?.runId, path?.added?.pathId]).toEqual([dug.runId, dug.pathId]);
    expect(path).toMatchObject({ ref: CARD, storyLine: CARD_TEXT, added: { question: CARD_TEXT, places: ["w"], card: { place: "w", text: CARD_TEXT } } });
    expect(written({ read } as never)).not.toBeNull();
    // Every other reader of a page's tree still names the debate by its reference: with that tree the dig would find no path at all.
    const today = dossierFromMaterial(page, { earlier: null, newer: new Map([[CARD, newRow(CARD)]]) });
    expect(today.first.runId).toBe(page.publication_ref);
    expect(dugPathOf(today, dug)).toBeNull();
  });

  it("one of the debate's own paths too, dug or not; the page's digs hang on the run with it", async () => {
    const { read } = await readOf({ page: { updates: [pathRow(OTHER_PATH)] }, own: ownDig({ rootPath: DUG_PATH }), rows: [newRow(DUG_PATH)] });
    for (const pathId of PATHS) expect(dugPathOf(read.input, { runId: ROOT_RUN, pathId })?.ref).toBe(pathId);
    expect(read.input.digs.map((dig) => dig.parentRunId)).toEqual([ROOT_RUN, ROOT_RUN]);
  });

  it("a path nobody wrote again says what it said, and is never one without an answer", async () => {
    const { read } = await readOf();
    const other = read.input.first.paths.find((path) => path.ref === OTHER_PATH)!;
    expect(other).not.toHaveProperty("current");
    expect(written({ read } as never).entries.some((entry) => entry.kind === "PATH_FAILED")).toBe(false);
  });

  it("the reading level and the plan are the dig's own, and the question the page's", async () => {
    const { read } = await readOf();
    expect(read).toMatchObject({ free: true, questionLine: SNAPSHOT.question });
    // The older one result is not part of what a dig writes from, and neither is what only a report is told.
    for (const none of ["result", "answerEndGame"]) expect(read).not.toHaveProperty(none);
  });
});

describe("nothing a visitor's dig found is lost (carried points 3, 5 and 22)", () => {
  it("a card dig with two answered paths: what each of them says is settled on the card's path, beside the path's own text", async () => {
    expect(settledOn(written(await readOf()), CARD)).toEqual(["A colder oven: it fell.", "Two bakes dried out.", "At 160 °C the crumb dries.", "At 150 °C it stays raw."]);
  });

  it("a failed first path says nothing and settles nothing; the answered one is told", async () => {
    const digPaths = [digPath("b1", { question: "Would 160 °C do?" } as never), digPath("b2", { verdict: "HOLDS" } as never)];
    const after = written(await readOf({ own: ownDig({ digPaths }) }));
    expect(settledOn(after, CARD)).toEqual(["A colder oven: it fell.", "Two bakes dried out.", "At 150 °C it stays raw."]);
    expect(JSON.stringify(after)).not.toContain("At 160 °C the crumb dries.");
  });

  it("one path alone is the path's own text: it is not said twice", async () => {
    expect(settledOn(written(await readOf({ own: ownDig({ digPaths: [digPath("b1")] }) })), CARD)).toEqual(["A colder oven: it fell.", "Two bakes dried out."]);
  });

  it("what the dig left open is kept once, on the card's path", async () => {
    const content = rewrite({ b1: "At 160 °C the crumb dries.", b2: "At 150 °C it stays raw." }, { result: "NARROWED", basis: "REASONING", still_open: { text: "Whether steam helps.", would_settle: "One bake with steam." } });
    const open = written(await readOf({ own: ownDig({ content }) })).entries.filter((entry) => entry.kind === "GAP" && entry.path_id === CARD);
    expect(open.map((entry) => [entry.status, entry.text])).toEqual([["OPEN", "Whether steam helps."]]);
  });

  it("a card dug a second time: the first dig's paths stay settled, its replaced text does not, and there is one path for the card", async () => {
    const first = written(await readOf());
    // The second dig starts from the version the first one wrote, on a page that shows the first dig's path.
    const second = await readOf({ page: { updates: [pathRow(CARD, "A colder oven: it fell.")] }, found: version({ parts: async () => ({ endGame: LATER, notebook: first }) }),
      own: ownDig({ digPaths: [digPath("b1"), digPath("b2")], content: rewrite({ b1: "Steam saves it at 160 °C.", b2: "Foil does not." }) }),
      rows: [newRow(CARD), { ...newRow(CARD, "A colder oven with steam: it held.", "2026-12-22T11:00:00.000Z"), summary: "Steam did it." }] });
    expect(second.read.input.first.paths.filter((path) => path.ref === CARD)).toHaveLength(1);
    expect(settledOn(written(second), CARD)).toEqual(["A colder oven with steam: it held.", "Steam did it.", "At 160 °C the crumb dries.", "At 150 °C it stays raw.", "Steam saves it at 160 °C.", "Foil does not."]);
  });

  it("no path of a page's tree is ever told as failed, so no later dig there counts as newer than an owner's failed one: that entry stays as the notebook has it", async () => {
    const failed = bookEntry("N9", { kind: "PATH_FAILED", status: "NOT_ARGUED", path_id: "b1@an-owners-dig", path: CARD_TEXT, text: CARD_TEXT });
    const read = await readOf({ page: { pieces: { ...PIECES, first: pieceOf(GAME, { ...PAGE_BOOK, entries: [...PAGE_BOOK.entries, failed] }) } } });
    expect(written(read).entries.find((entry) => entry.ref === "N9")).toEqual(failed);
  });

  it("only what was said of the card's own path before is replaced: a line of this dig's rewrite that repeats it is not settled twice", () => {
    const book: Notebook = { ...READ_BOOK, entries: [...READ_BOOK.entries, bookEntry("N4", { path_id: CARD, text: "Old line." }), bookEntry("N5", { path_id: CARD, text: "A path's line." })] };
    const also = alsoSettledOf({ paths: [], digs: [] }, book, [{ ref: CARD, line: "Old line.", summary: "" }], { positionRef: CARD, lines: ["A path's line.", "Another."] });
    expect([...also]).toEqual([[CARD, ["A path's line.", "Another."]]]);
    // Only a path a card made: the debate's own path is what its newest text says, and no other.
    expect(alsoSettledOf({ paths: [], digs: [] }, READ_BOOK, [], { positionRef: DUG_PATH, lines: ["Not here."] }).size).toBe(0);
    expect(ownFindingsOf(null, [])).toEqual({ result: null, lines: [] });
  });
});

describe("what a later dig finds an open point by (stage 2, Task 31b)", () => {
  it("the version shown is handed on with each point's entry and path, as its piece keeps them; the page itself shows neither", () => {
    const game = publicEndGame({ open: GAME.open.map((item, at) => (item.mark === "SETTLED_LEFT_OUT" ? item : { ...item, dig: { ref: `N${String(at + 1)}`, path_id: null } })) });
    const page = pageForDig({ pieces: { ...PIECES, first: pieceOf(game) } });
    expect((page.endGameBase!.end_game as EndGame).open.map((item) => item.dig?.ref)).toEqual(["N1", "N2", "N3", undefined]);
    expect((page.debate.end_game as EndGame).open.every((item) => !("dig" in item))).toBe(true);
  });
});

/* Stage 2, Task 36 (Rulings 132 and 155): the open point of the page's answer such a dig closes, found in its own copy of the page. */
describe("the open point a dig on a page was started from", () => {
  const [POINT, OTHER] = ["Rye flour instead of wheat (spelt) — Nobody baked it.", "How long does it keep?"];
  const PLACE = publicOpenPointPlaceOf(POINT);
  const open = (text: string, ref: string | null, pathId: string | null = null) => ({ text, mark: "STILL_OPEN" as const, would_change: null, dig: { ref, path_id: pathId as never } });
  const LISTING = publicEndGame({ title: "Overnight panettone", choices: [], open: [open(POINT, "N4"), open(OTHER, "N5")] });
  const BOOK: Notebook = { ...READ_BOOK, entries: [...READ_BOOK.entries, bookEntry("N4", { status: "OPEN", path_id: DUG_PATH, path: "The dough", text: "Rye flour instead of wheat", other: "spelt" }),
    bookEntry("N5", { kind: "GAP", status: "NOT_ARGUED", text: OTHER })] };
  const SETTLED = "Rye holds with more water.";
  const content = (settled: string | null) => rewrite({ b1: "At 160 °C the crumb dries." }, { result: "SETTLED", ...(settled === null ? {} : { settled }) });
  type Asked = Readonly<{ copy?: Partial<PublicMaterial>; own?: Partial<OwnDigRead>; settled?: string | null; endGame?: EndGame | null; notebook?: Notebook }>;
  /** What the dig's version is told to close: `basis` is the version it is written from, `copy` what the dig's sealed copy says of its point. */
  const pointOf = ({ copy = {}, own = {}, settled = SETTLED, endGame = LISTING, notebook = BOOK }: Asked) => {
    const { card: _card, ...page } = materialOf({ pieces: { ...PIECES, first: pieceOf(GAME) } });
    const basisNow = { endGame, notebook, version: "first" as const, ownersEndGame: null };
    return publicEndGameInputOf({ page: { ...page, ...copy }, again: { basis: basisNow, earlier: null }, rootRunId: ROOT_RUN, ask: { depthParams: { depth: 1 }, planTier: "free" }, rows: [],
      own: ownDig({ rootPath: `added:${PLACE}`, digPaths: [digPath("b1")], content: content(settled), ...own }) }).point;
  };
  const card = { place: PLACE, text: POINT };
  const base = (endGame: EndGame) => ({ end_game: endGame, notebook: BOOK });

  it("a point of no path, one of a path, and the point a path was added for: each is found by the entry the list names, and closes by what the dig's own text settled", () => {
    expect(pointOf({ copy: { card } })).toEqual({ refs: ["N4"], settled: SETTLED });
    expect(pointOf({ copy: { open_point: { text: POINT, path_id: DUG_PATH } }, own: { rootPath: DUG_PATH } })).toEqual({ refs: ["N4"], settled: SETTLED });
    expect(pointOf({ copy: { end_game_base: base(LISTING) }, own: { picks: [] } })).toEqual({ refs: ["N4"], settled: SETTLED });
    expect(pointOf({ copy: { card }, settled: null })).toEqual({ refs: ["N4"], settled: null });
  });

  it("the first version's list names no entry, and a version whose parts do not read has none: the point is found by its words in the page's own notebook", () => {
    const bare = publicEndGame({ open: [{ text: OTHER, mark: "NOT_CHECKED", would_change: null }] });
    const words = { place: publicOpenPointPlaceOf(OTHER), text: OTHER };
    expect(pointOf({ copy: { card: words }, endGame: bare })).toEqual({ refs: ["N5"], settled: SETTLED });
    expect(pointOf({ copy: { card: words }, endGame: null })).toEqual({ refs: ["N5"], settled: SETTLED });
    const both = "Rye flour instead of wheat (spelt)";
    expect(pointOf({ copy: { card: { place: publicOpenPointPlaceOf(both), text: both } }, endGame: null })).toEqual({ refs: ["N4"], settled: SETTLED });
  });

  it("words the page does not list any more, and the notebook does not hold, close nothing, whatever the dig settled", () => {
    const gone = "Rye flour instead of wheat, said otherwise";
    expect(pointOf({ copy: { card: { place: publicOpenPointPlaceOf(gone), text: gone } } })).toEqual({ refs: [], settled: SETTLED });
  });

  it("a dig on another card, on a path, on a pick of that added path, on the path one level down, or with no text of its own to read is on no open point", () => {
    expect(pointOf({ copy: { card: { place: "w", text: CARD_TEXT } }, own: { rootPath: CARD } })).toBeUndefined();
    expect(pointOf({ own: { rootPath: DUG_PATH, picks: [] } })).toBeUndefined();
    expect(pointOf({ copy: { end_game_base: base(LISTING) } })).toBeUndefined();
    expect(pointOf({ copy: { end_game_base: base(LISTING) }, own: { picks: [], onRoot: false } })).toBeUndefined();
    expect(pointOf({ copy: { end_game_base: base(GAME) }, own: { picks: [] } })).toBeUndefined();
    const page = materialOf({ card: CARD_TEXT });
    expect(publicEndGameInputOf({ page: { ...page, card }, again: { basis: { endGame: LISTING, notebook: BOOK, version: "first", ownersEndGame: null }, earlier: null }, rootRunId: ROOT_RUN,
      ask: { depthParams: { depth: 1 }, planTier: "free" }, rows: [], own: null })).not.toHaveProperty("point");
  });
});

describe("a debate without an end game reads the very tree it did", () => {
  it("the same members, the debate named by its reference, no path marked as added", () => {
    const material = materialOf({ pieces: {}, hadEndGame: false, updates: [pathRow(CARD)], card: CARD_TEXT });
    const tree = dossierFromMaterial(material, { earlier: pageAnswerOf(material) });
    expect(tree.first.runId).toBe(material.publication_ref);
    expect(tree.first.paths.map((path) => ["added" in path, "current" in path])).toEqual(tree.first.paths.map(() => [false, true]));
    expect(tree.digs.map((dig) => dig.parentRunId)).toEqual([material.publication_ref]);
  });
});
