// Stage 1 "one answer", Task 13: a published debate's page shows its end game. The structure is that of the text the page shows, read by its
// own name and never from the version in force (a private dig's); it goes through the publication check with the body, is never stored in the
// page's first copy (the release before parses that copy strictly), goes in rows of its own beside it right after the publish (migration
// 0276), and is merged into the page at each read. A corrected text is served as corrected and nothing else of the structure is; the advice
// line outlives both a correction and the clean-up. Made-up data only.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CorrectedEndGameSchema, DebateResultSchema, EndGameSchema, NotebookSchema, PublicAdvicePieceSchema, PublicBranchesSchema, PublicDebateSchema, PublicEndGamePieceSchema,
  endGamePlainTexts, publicNotebookOf, type Answer, type EndGame, type PublicDebate
} from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import type { PostgresPublicationRepository, PublicPageUpdateRead, PublicReportCopyRead, PublicResultPieceRead } from "@debateai/db";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek } from "../../packages/crypto/src/index.js";
import { createPublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { CHECKED_TEXT_PATHS, extractCheckedText, packJudgeCalls } from "../../apps/api/src/publication-check/material.js";
import { mergedPublicDebate, publicAnswerCopyOf, storedPublicCopyOf, type PublicReviewOverlay } from "../../apps/api/src/public-tree.js";
import {
  buildPublicDebate, buildPublicDebateBody, publicCopyDigestOf, PostgresPublicationApplication, type PublicEndGameReader, type PublicPageReader
} from "../../apps/api/src/publications.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PUBLIC_REF_AUTHOR_GONE, PUBLIC_RESULT, publicPageAfterCorrection, seedPublicDebates, writtenReport } from "../../tools/v4-mock-api/public-seed.js";
import { sweepPublicReviewPurge } from "../../apps/api/src/public-flag.js";
import { PUBLIC_SETTLED, endGameAnswer, publicEndGame, textsOfEndGame } from "../support/public-end-game-fixture.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";

const GAME = publicEndGame();
/** What a private dig of the owner's found, in the version in force: nothing of it may go public under the first text. */
const PRIVATE_FIND = "Only my private dig found the malt trick";
const IN_FORCE = publicEndGame({ title: "Three-day panettone", choices: [{ choice: PRIVATE_FIND, why: "It browns better." }] });
const LATER = publicEndGame({ title: "Overnight panettone", choices: [] });

const RUN = "e6000000-0000-4000-8000-000000000001";
const PUBLICATION = "f6000000-0000-4000-8000-0000000000a1";
const OWNER = { userId: "a6000000-0000-4000-8000-000000000001", ownerRef: "b6000000-0000-4000-8000-000000000001" } as const;
const SOURCE = { requestId: "request-1" } as never;
const AT = "2026-12-21T10:00:00.000Z";

/** The debate's parts, as the API reads them by name: its first end game, and whether the debate had one. */
const partsOf = (first: EndGame | null, had = first !== null): PublicEndGameReader => ({ readEndGame: async (_runId, version) => { expect(version).toBe("first"); return first; },
  runHasEndGame: async () => had });
const NO_PARTS = partsOf(null);
const recipe = (change: Readonly<{ inForce?: EndGame; adviceLine?: boolean; text?: EndGame }> = {}): Answer =>
  endGameAnswer({ runId: RUN, text: change.text ?? GAME, inForce: change.inForce, adviceLine: change.adviceLine === true });

/** The readers an owner's Publish reads the body with: a debate with no story, floor or map view. */
const bodyReaders = {
  readArgumentLanguageTag: async () => "en", readAnswerFloor: async () => null, readRunReadingLevel: async () => "plain", readOwnRun: async () => null
};
const builtOf = (answer: Answer, endGames: PublicEndGameReader | null = partsOf(GAME)) => buildPublicDebate({ runId: RUN, answer, owner: { ...OWNER }, source: SOURCE,
  readers: { stories: { readStoryShort: async () => null } as never, repository: bodyReaders as never, mapViews: { readMapView: async () => null } as never,
    ...(endGames === null ? {} : { endGames }) } });
const pageOf = async (answer: Answer, endGames: PublicEndGameReader | null = partsOf(GAME)): Promise<PublicDebate> =>
  PublicDebateSchema.parse({ ...(await builtOf(answer, endGames)).body, public_ref: PUBLICATION, author_pseudonym: "Quiet Heron", published_at: AT });
/** The page's first copy as a read opens it: what is stored, with the author's name. */
const firstCopy = async (game: EndGame = GAME): Promise<PublicDebate> =>
  PublicDebateSchema.parse({ ...storedPublicCopyOf(await pageOf(recipe({ text: game }), partsOf(game))), author_pseudonym: "Quiet Heron" });

const UPDATE_ID = "c6000000-0000-4000-8000-000000000001";
const updateRow = (seq: number, value: unknown, extra: Partial<PublicPageUpdateRead> = {}): PublicPageUpdateRead => ({
  update_id: `c6000000-0000-4000-8000-00000000000${seq}`, update_seq: seq, kind: "MAIN_ANSWER", position_ref: null, contributor: null, contributed_at: null,
  recorded_at: `2026-12-21T1${seq}:00:00.000Z`, content: value as never, ...extra
} as unknown as PublicPageUpdateRead);
const answerCopy = (game: EndGame | null = LATER) => ({ v: 1, segments: game === null ? ["A plain newer answer."] : [...endGamePlainTexts(game)], written_at: "2026-12-21T11:00:00.000Z" });
const pathRow = (seq: number, position: string, extra: Record<string, unknown> = {}) => updateRow(seq, { v: 1, line: "A dig's line.", summary: "A dig's summary.", fate: "HELD_UP",
  what_changed: ["It was checked."], own_rewrite: true, on_ref: null, dig_paths: [], written_at: AT, ...extra }, { kind: "PATH", position_ref: position, contributed_at: AT, contributor: "Ada" } as never);
const reportRow = (content: unknown): PublicReportCopyRead => ({ report_version: 1, recorded_at: "2026-12-21T12:30:00.000Z",
  requested_at: "2026-12-21T12:00:00.000Z", writer: "Quiet Heron", content: content as never });
const REPORT_COPY = { answer: { segments: ["Bake it in two doughs."] }, story: null, sources: [], shortened: false };
const pieceOf = (game: EndGame, settled: Readonly<Record<string, string>> = PUBLIC_SETTLED) =>
  ({ v: 1, end_game: game, settled, notebook: { v: 1, entries: [], rests_on: [], written: null } });
type Correction = Readonly<{ kind?: "SNAPSHOT" | "UPDATE" | "REPORT"; key?: string; pointer: string; text: string }>;
const overlayOf = (corrections: readonly Correction[]): PublicReviewOverlay => ({ changed: corrections.length > 0, corrections: corrections.map((one) => ({
  piece_kind: one.kind ?? "SNAPSHOT", piece_key: one.key ?? PUBLICATION, pointer: one.pointer, content: { text: one.text } as never })) });
/** The page as it reads: `pieces` as the database names them, opened. */
const merged = (snapshot: PublicDebate, input: Readonly<{ pieces?: Readonly<Record<string, unknown>>; updates?: readonly PublicPageUpdateRead[]; reports?: readonly PublicReportCopyRead[];
  corrections?: readonly Correction[]; hadEndGame?: boolean }> = {}): PublicDebate =>
  mergedPublicDebate(snapshot, { updates: input.updates ?? [], reports: input.reports ?? [], open: (envelope) => envelope,
    pieces: new Map(Object.entries(input.pieces ?? {})), ...(input.corrections === undefined ? {} : { overlay: overlayOf(input.corrections) }),
    ...(input.hadEndGame === undefined ? {} : { hadEndGame: input.hadEndGame }) });
const ALL = { first: pieceOf(GAME), advice: { v: 1, harm: false } };
const HEALTH = publicEndGame({ harm: true });
const HEALTHY = { first: pieceOf(HEALTH), advice: { v: 1, harm: true } };
const FIRST_TEXT = "/answer/summary_segments/0/text";

describe("what goes public: the first text with the first structure, checked whole, and never into the stored first copy", () => {
  it("Review Focus 6: the structure is the first version's, read by its name; the one in force, a private dig's, is nowhere in what is built", async () => {
    const answer = recipe({ inForce: IN_FORCE });
    const built = await builtOf(answer);
    expect(built.body.end_game).toEqual(GAME);
    expect(built.body.answer.summary_segments.map((one) => one.text)).toEqual(endGamePlainTexts(GAME));
    expect(JSON.stringify(built)).not.toContain(PRIVATE_FIND);
    expect(built.body).not.toHaveProperty("result");
  });

  it("a structure that is not the first text's own is left out: the two are one reply's or there is no structure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const built = await builtOf(recipe({ inForce: IN_FORCE }), partsOf(IN_FORCE));
    expect(built.body).not.toHaveProperty("end_game");
    expect(JSON.stringify(built)).not.toContain(PRIVATE_FIND);
    expect(built.advice).toBe(false);
    expect(logged.mock.calls.map(([line]) => JSON.parse(String(line)) as unknown)).toEqual([{ event: "api.publication.end_game_not_published", requestId: "request-1", diagnostic: "NOT_THE_TEXT" }]);
    logged.mockRestore();
  });

  it("its settled lines go with it, last on each path; the check reads every text of both", async () => {
    const page = await pageOf(recipe());
    expect(page.branches!.paths.map((path) => path.settled)).toEqual([PUBLIC_SETTLED.b1, PUBLIC_SETTLED.b2]);
    expect(Object.keys(page.branches!.paths[0]!).at(-1)).toBe("settled");
    const checked = new Map(extractCheckedText(page).map((one) => [one.text, one.kind]));
    for (const text of textsOfEndGame(GAME)) expect(checked.has(text), text).toBe(true);
    for (const text of Object.values(PUBLIC_SETTLED)) expect(checked.get(text), text).toBe("STORY");
    expect(CHECKED_TEXT_PATHS.map((one) => one.path)).toEqual(expect.arrayContaining(["end_game.parts[].lines[].other", "end_game.set_aside[].what", "branches.paths[].settled",
      "end_game.corrected.answer[]", "end_game.corrected.details[]", "reports[].end_game.corrected.answer[]", "reports[].end_game.corrected.details[]"]));
    expect(new Set(CHECKED_TEXT_PATHS.map((one) => one.path)).size).toBe(CHECKED_TEXT_PATHS.length);
  });

  it("the stored first copy keeps today's members and bytes: no end game, no settled line, no advice line", async () => {
    const stored = storedPublicCopyOf(await pageOf(recipe({ inForce: IN_FORCE })));
    const today = storedPublicCopyOf(await pageOf(recipe(), null));
    expect(JSON.stringify(stored)).toBe(JSON.stringify(today));
    for (const key of ["end_game", "advice_line", "result"]) expect(stored).not.toHaveProperty(key);
    expect(JSON.stringify(stored)).not.toContain("\"settled\"");
    expect(stored.answer.summary_segments[0]!.text).toContain("Butter: 180 g");
  });

  it("the copy a person pressed Publish on covers the structure: another one is another copy", async () => {
    const digest = async (game: EndGame) => publicCopyDigestOf(await pageOf(recipe(), partsOf(game)), "Quiet Heron");
    expect(await digest(GAME)).toBe(await digest(publicEndGame()));
    // The same two plain texts with another line's reason: only the structure differs.
    const other = publicEndGame({ asked_for: "Another thing asked for" });
    expect(endGamePlainTexts(other)).toEqual(endGamePlainTexts(GAME));
    expect(await digest(other)).not.toBe(await digest(GAME));
  });

  it("the advice flag: written for every debate that had an end game, also one whose first structure does not read or was never written", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await builtOf(recipe({ text: HEALTH, inForce: HEALTH }), partsOf(HEALTH))).advice).toBe(true);
    // In force: a version without an end game, which carries the line (Task 10).
    expect((await builtOf(recipe({ adviceLine: true }), partsOf(null, true))).advice).toBe(true);
    // The ordinary answer of a debate that asked for a thing (its receipt says so, no part was stored): published as an ordinary one.
    const ordinary = await builtOf(recipe({ adviceLine: true }), NO_PARTS);
    expect(ordinary.advice).toBe(true);
    expect(ordinary.body).not.toHaveProperty("end_game");
    expect(JSON.stringify(ordinary.body)).not.toContain("\"settled\"");
    expect((await builtOf(recipe(), partsOf(null, true))).advice).toBe(false);
    // A part that cannot be read: no structure, the flag still from the version in force.
    const fails: PublicEndGameReader = { readEndGame: async () => { throw new Error("connection reset"); }, runHasEndGame: async () => true };
    const unread = await builtOf(recipe({ text: HEALTH, inForce: HEALTH }), fails);
    expect(unread.body).not.toHaveProperty("end_game");
    expect(unread.advice).toBe(true);
    vi.restoreAllMocks();
  });

  it("a judgement debate builds today's body: no member, no flag; and where the question fails no flag is made up", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const judgement = endGameAnswer({ runId: RUN, text: GAME });
    const built = await builtOf(judgement, NO_PARTS);
    expect(built.advice).toBeNull();
    expect(JSON.stringify(built.body)).toBe(JSON.stringify((await builtOf(judgement, null)).body));
    expect(JSON.stringify(await buildPublicDebateBody({ runId: RUN, answer: judgement, owner: { ...OWNER }, source: SOURCE,
      readers: { stories: { readStoryShort: async () => null } as never, repository: bodyReaders as never, mapViews: { readMapView: async () => null } as never } }))).toBe(JSON.stringify(built.body));
    expect((await builtOf(judgement, { readEndGame: async () => null, runHasEndGame: async () => { throw new Error("connection reset"); } })).advice).toBeNull();
    // A debate with no path never asks.
    const asks = vi.fn(async () => true);
    expect((await builtOf({ ...buildFairShapedAnswer(), run_ref: RUN }, { readEndGame: async () => { asks(); return null; }, runHasEndGame: asks })).advice).toBeNull();
    expect(asks).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe("the public notebook: only what the page itself holds", () => {
  const POINT = "node:position";
  const ATTACK = "node:defeater";
  /** The page of the recipe, its story naming the points of path b1. */
  const body = async (): Promise<PublicDebate> => {
    const page = await pageOf(recipe());
    return { ...page, story_short: { headline: "H", summary: "S", confidence: "C", change: { text: "X", node_refs: [] }, reviewer_note: null,
      paths: [{ position_ref: "b1", fate: "HELD_UP", line: "L", node_refs: [POINT, ATTACK] }] } } as unknown as PublicDebate;
  };

  it("what was asked, what each public path settled line by line, the page's own points, then the open list, each item by its mark", async () => {
    const page = await body();
    const notebook = publicNotebookOf(page, GAME, PUBLIC_SETTLED);
    expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    expect(notebook.written).toBeNull();
    expect(notebook.rests_on).toEqual([]);
    expect(notebook.entries.map((one) => one.ref)).toEqual(notebook.entries.map((_one, at) => `N${String(at + 1)}`));
    expect(notebook.entries[0]).toMatchObject({ kind: "BRIEF", status: "FOUND", text: GAME.asked_for, path_id: null, node_ids: [] });
    expect(notebook.entries.filter((one) => one.path_id !== null && one.kind === "SETTLED").map((one) => [one.path_id, one.path, one.text])).toEqual([
      ["b1", "Path 1", "The first dough rests overnight."], ["b1", "Path 1", "The flour is strong."], ["b2", "Path 2", "The oven stays at 170 °C."]]);
    expect(notebook.entries.slice(-4).map((one) => [one.kind, one.status, one.text])).toEqual([
      ["GAP", "OPEN", "The yolk count is still argued."], ["GAP", "NOT_ARGUED", "Nobody checked the salt."],
      ["GAP", "FOUND", "A page keeps the dough at 26 °C."], ["SETTLED", "SETTLED", "Candied peel goes in last."]]);
    const here = new Set(page.answer.nodes!.map((node) => node.node_id));
    for (const id of notebook.entries.flatMap((one) => one.node_ids)) expect(here.has(id), id).toBe(true);
    expect(notebook.entries.every((one) => one.page === null)).toBe(true);
  });

  it("a point against a path's own answer is an attack with how it ended; a point outside the page's tree is never named", async () => {
    const page = await body();
    const attack = publicNotebookOf(page, GAME, {}).entries.find((one) => one.kind === "ATTACK");
    // The fixture's defeater is disputed by its reviewer.
    expect(attack).toMatchObject({ status: "OPEN", attack: "DISPUTED", path_id: "b1", path: "Path 1", text: "The defeater claim attacking the position.", node_ids: [ATTACK] });
    const cut = { ...page, answer: { ...page.answer, nodes: page.answer.nodes!.filter((node) => node.node_id !== POINT) } };
    expect(publicNotebookOf(cut, GAME, {}).entries.filter((one) => one.kind === "ATTACK")).toEqual([]);
  });

  it("a settled line left out of the answer is not listed twice, and is an entry of its own when no public path holds it", async () => {
    const page = await body();
    const game = publicEndGame({ open: [{ text: "The flour is strong.", mark: "SETTLED_LEFT_OUT", would_change: null }] });
    expect(publicNotebookOf(page, game, PUBLIC_SETTLED).entries.filter((one) => one.text === "The flour is strong.")).toHaveLength(1);
    expect(publicNotebookOf(page, game, {}).entries.at(-1)).toMatchObject({ kind: "SETTLED", status: "SETTLED", path_id: null, text: "The flour is strong." });
  });

  it("from a corrected end game: what was asked alone, no list and no settled line", async () => {
    const corrected = CorrectedEndGameSchema.parse({ asked_for: GAME.asked_for, builds_on: null, harm: true, corrected: { answer: ["Corrected"], details: ["Words"] } });
    const entries = publicNotebookOf(await body(), corrected, PUBLIC_SETTLED).entries;
    expect(entries.filter((one) => one.kind === "SETTLED" || one.kind === "GAP")).toEqual([]);
    expect(entries[0]).toMatchObject({ kind: "BRIEF", text: GAME.asked_for });
  });
});

describe("mergedPublicDebate: the end game of the version whose text the page shows", () => {
  it("is the first piece's under the first text, with each path's settled lines; none without it, and a piece that is not one is none", async () => {
    const snapshot = await firstCopy();
    const page = merged(snapshot, { pieces: ALL });
    expect(page.end_game).toEqual(GAME);
    expect(page.branches!.paths.map((path) => path.settled)).toEqual([PUBLIC_SETTLED.b1, PUBLIC_SETTLED.b2]);
    expect(page).not.toHaveProperty("advice_line");
    expect(merged(snapshot)).toEqual(snapshot);
    for (const garbage of [null, "a recipe", { v: 1 }, { ...pieceOf(GAME), extra: 1 }, { ...pieceOf(GAME), v: 2 }]) {
      const shown = merged(snapshot, { pieces: { ...ALL, first: garbage } });
      expect(shown, JSON.stringify(garbage)).not.toHaveProperty("end_game");
      expect(shown.answer.summary_segments).toEqual(snapshot.answer.summary_segments);
    }
    // One reply's or none: a structure whose own plain texts are not the served ones is not shown.
    expect(merged(snapshot, { pieces: { ...ALL, first: pieceOf(LATER) } })).not.toHaveProperty("end_game");
  });

  it("under a newer main answer it is that version's own piece, never the first one's under a newer text", async () => {
    const snapshot = await firstCopy();
    const updates = [updateRow(1, answerCopy())];
    const page = merged(snapshot, { updates, pieces: { ...ALL, [UPDATE_ID]: pieceOf(LATER, {}) } });
    expect(page.end_game).toEqual(LATER);
    // The paths' settled lines stay the first debate's.
    expect(page.branches!.paths[1]!.settled).toBe(PUBLIC_SETTLED.b2);
    // A version without a piece (the release before wrote it): the plain text alone.
    expect(merged(snapshot, { updates, pieces: ALL })).not.toHaveProperty("end_game");
    expect(merged(snapshot, { updates: [...updates, updateRow(2, answerCopy(null))], pieces: { ...ALL, [UPDATE_ID]: pieceOf(LATER, {}) } })).not.toHaveProperty("end_game");
    expect(publicAnswerCopyOf({ v: 1, segments: ["A"], result: {}, end_game: LATER }, AT)).toEqual({ v: 1, segments: ["A"], written_at: AT });
  });

  it("a report shows the page's end game at this read, never one stored in its copy", async () => {
    const snapshot = await firstCopy();
    const report = (content: unknown, pieces: Readonly<Record<string, unknown>>) => merged(snapshot, { reports: [reportRow(content)], pieces }).reports![0]!;
    expect(report(REPORT_COPY, ALL).end_game).toEqual(GAME);
    const stored = { ...REPORT_COPY, end_game: LATER, advice_line: true };
    expect(report(stored, ALL).end_game).toEqual(GAME);
    expect(report(stored, {})).not.toHaveProperty("end_game");
    expect(report(stored, {})).not.toHaveProperty("advice_line");
  });

  it("a path a contribution on the page rewrote carries no settled line; a dig under a dig does not touch it", async () => {
    const snapshot = await firstCopy();
    const shown = merged(snapshot, { updates: [pathRow(1, "b1")], pieces: ALL });
    expect(shown.contributions).toHaveLength(1);
    expect(shown.branches!.paths[0]).not.toHaveProperty("settled");
    expect(shown.branches!.paths[1]!.settled).toBe(PUBLIC_SETTLED.b2);
    const under = merged(snapshot, { updates: [pathRow(1, "b2"), pathRow(2, "b1", { on_ref: UPDATE_ID })], pieces: ALL });
    expect(under.branches!.paths.map((path) => path.settled)).toEqual([PUBLIC_SETTLED.b1, undefined]);
  });
});

describe("a corrected answer: its text as corrected, and nothing else of the structure", () => {
  const paragraphs = (text: string) => text.split("\n\n");

  it("the first text corrected: the corrected lines, the second text whole, the harm mark; what staff took out is nowhere", async () => {
    const snapshot = await firstCopy();
    const page = merged(snapshot, { pieces: ALL, corrections: [{ pointer: FIRST_TEXT, text: "Two-day panettone\n\nButter: 190 g" }], reports: [reportRow(REPORT_COPY)] });
    const expected = { asked_for: GAME.asked_for, builds_on: GAME.builds_on, harm: false,
      corrected: { answer: ["Two-day panettone", "Butter: 190 g"], details: paragraphs(endGamePlainTexts(GAME)[1]) } };
    expect(page.end_game).toEqual(expected);
    expect(page.reports![0]!.end_game).toEqual(expected);
    expect(JSON.stringify(page)).not.toContain("Butter: 180 g");
    expect(page.branches!.paths.every((path) => !("settled" in path))).toBe(true);
    expect(page).not.toHaveProperty("advice_line");
    // The check reads the corrected texts like any other.
    const checked = extractCheckedText(page).map((one) => one.text);
    for (const text of ["Butter: 190 g", GAME.reasons.what_next]) expect(checked, text).toContain(text);
  });

  it("the second text corrected: the answer's own lines stay", async () => {
    const page = merged(await firstCopy(), { pieces: ALL, corrections: [{ pointer: "/answer/summary_segments/1/text", text: "Shorter reasons." }] });
    expect(page.end_game).toMatchObject({ corrected: { answer: paragraphs(endGamePlainTexts(GAME)[0]), details: ["Shorter reasons."] } });
  });

  it("an older version's correction leaves a newer version's structure whole, but no path carries a settled line; and the other way round", async () => {
    const snapshot = await firstCopy();
    const pieces = { ...ALL, [UPDATE_ID]: pieceOf(LATER, {}) };
    const newer = merged(snapshot, { pieces, updates: [updateRow(1, answerCopy())], corrections: [{ pointer: FIRST_TEXT, text: "Butter: 190 g" }] });
    expect(newer.end_game).toEqual(LATER);
    expect(newer.branches!.paths.every((path) => !("settled" in path))).toBe(true);
    const fixed = merged(snapshot, { pieces, updates: [updateRow(1, answerCopy())], corrections: [{ kind: "UPDATE", key: UPDATE_ID, pointer: "/segments/0", text: "Overnight panettone\n\nButter: 170 g" }] });
    expect(fixed.end_game).toMatchObject({ corrected: { answer: ["Overnight panettone", "Butter: 170 g"] } });
    expect(fixed.main_answer_update!.segments[0]!.text).toContain("Butter: 170 g");
    expect(JSON.stringify(fixed.end_game)).not.toContain("Butter: 180 g");
  });

  it("a correction of a path's own text takes that path's settled line alone; the answer keeps its structure", async () => {
    const page = merged(await firstCopy(), { pieces: ALL, corrections: [{ pointer: "/branches/paths/0/outcome/text/line", text: "A corrected line." }] });
    expect(page.end_game).toEqual(GAME);
    expect(page.branches!.paths[0]).not.toHaveProperty("settled");
    expect(page.branches!.paths[1]!.settled).toBe(PUBLIC_SETTLED.b2);
  });

  it("a text staff took out elsewhere is not left readable where staff cannot see it: a line's reason, a settled line, what was asked", async () => {
    const taken = "Ada Lovelace of Mill Lane bakes it.";
    const game = publicEndGame({ parts: [{ heading: null, lines: [{ text: "Butter: 180 g", state: "STILL_OPEN", other: null, why: taken, unargued_amount: false }] }], harm: true });
    const snapshot = { ...await firstCopy(game), question: taken };
    const page = merged(snapshot, { pieces: { first: pieceOf(game, { b1: taken, b2: PUBLIC_SETTLED.b2 }), advice: { v: 1, harm: true } }, corrections: [{ pointer: "/question", text: "Who bakes it?" }] });
    expect(JSON.stringify(page)).not.toContain(taken);
    expect(page).not.toHaveProperty("end_game");
    expect(page).toMatchObject({ advice_line: true });
    expect(page.branches!.paths.map((path) => path.settled)).toEqual([undefined, PUBLIC_SETTLED.b2]);
    const asked = publicEndGame({ asked_for: taken });
    const corrected = merged({ ...await firstCopy(asked), question: taken }, { pieces: { ...ALL, first: pieceOf(asked, {}) }, corrections: [{ pointer: "/question", text: "Who bakes it?" }, { pointer: FIRST_TEXT, text: "Corrected" }] });
    expect(JSON.stringify(corrected)).not.toContain(taken);
  });

  it("the corrected shape passes the page's schema, on the page and on a report", async () => {
    const page = merged(await firstCopy(), { pieces: ALL, reports: [reportRow(REPORT_COPY)], corrections: [{ pointer: FIRST_TEXT, text: "One\n\n\n Two " }] });
    expect(PublicDebateSchema.parse(page)).toEqual(page);
    expect((page.end_game as { corrected: { answer: string[] } }).corrected.answer).toEqual(["One", "Two"]);
  });
});

describe("the advice line, where no end game is served", () => {
  const health = () => firstCopy(HEALTH);

  it("rides in the end game when one is served, corrected or not, and never beside it", async () => {
    expect(merged(await health(), { pieces: HEALTHY })).not.toHaveProperty("advice_line");
    const corrected = merged(await health(), { pieces: HEALTHY, corrections: [{ pointer: FIRST_TEXT, text: "Corrected words" }] });
    expect(corrected.end_game).toMatchObject({ harm: true, corrected: { answer: ["Corrected words"] } });
    expect(corrected).not.toHaveProperty("advice_line");
  });

  it("after the clean-up only the flag is left: the line stays on a page that had it, with its report, and never comes to one that had not", async () => {
    const corrections = [{ pointer: FIRST_TEXT, text: "Corrected words" }];
    const page = merged(await health(), { pieces: { advice: { v: 1, harm: true } }, corrections, reports: [reportRow(REPORT_COPY)], hadEndGame: true });
    expect(page).not.toHaveProperty("end_game");
    expect(page).toMatchObject({ advice_line: true, reports: [{ advice_line: true }] });
    expect(Object.keys(PublicDebateSchema.shape).slice(-3)).toEqual(["end_game", "advice_line", "result"]);
    const recipePage = merged(await firstCopy(), { pieces: { advice: { v: 1, harm: false } }, corrections, reports: [reportRow(REPORT_COPY)], hadEndGame: true });
    expect(recipePage).not.toHaveProperty("advice_line");
    expect(recipePage.reports![0]).not.toHaveProperty("advice_line");
  });

  it("a newest version without a piece keeps it; with no readable flag, whether the debate had an end game decides", async () => {
    const updates = [updateRow(1, answerCopy(null))];
    expect(merged(await health(), { updates, pieces: HEALTHY })).toMatchObject({ advice_line: true });
    for (const advice of [undefined, null, { v: 1 }, { v: 1, harm: "yes" }]) {
      expect(merged(await health(), { pieces: advice === undefined ? {} : { advice }, hadEndGame: true }), JSON.stringify(advice)).toMatchObject({ advice_line: true });
      expect(merged(await health(), { pieces: advice === undefined ? {} : { advice }, hadEndGame: false })).not.toHaveProperty("advice_line");
    }
  });
});

/* ---------------------------------------------------------------- the application: written after each publish, read at each page read */

const keys = () => new PublicationCipher(new MemoryPublicationKeyStore(loadKek(Buffer.alloc(32, 0xd7))));
type PageCalls = { recorded: Array<Readonly<{ publicationRef: string; ownerRef: string; first: CryptoEnvelope | null; advice: CryptoEnvelope }>> };
type Outcome = "RECORDED" | "ALREADY" | "NOT_FOUND";

function pageReader(calls: PageCalls, behaviour: Readonly<{ record?: (first: CryptoEnvelope | null) => Promise<Outcome>; read?: (publicationRef: string) => Promise<readonly PublicResultPieceRead[]> }> = {}): PublicPageReader {
  return {
    readUpdates: async () => [], readReports: async () => [],
    recordResult: async (publicationRef, ownerRef, first, advice) => {
      calls.recorded.push({ publicationRef, ownerRef, first, advice });
      return behaviour.record === undefined ? "RECORDED" : behaviour.record(first);
    },
    readResult: behaviour.read ?? (async () => [])
  };
}

/** An owner's own debate, private and theirs, read through the readers an owner's Publish reads with. */
function ownerRepository(extra: Record<string, unknown> = {}) {
  return {
    ...bodyReaders,
    readAuthorPseudonym: async () => "Quiet Heron", readRunIsDig: async () => false, readOwnedVisibility: async () => ({ state: "PRIVATE" }),
    preflightGrant: async () => true, prepareKeyProvision: async () => true, publish: async () => true, abandonKeyProvision: async () => true,
    ...extra
  } as unknown as PostgresPublicationRepository;
}
const allow = { check: async () => ({ outcome: "ALLOW" }) } as never;
const endCheck = { stateOf: async () => "SHOW" as const, decide: async () => "PROCEED" as const } as never;
const leaseOf = (answer: Answer) => ({ run: <T>(use: () => Promise<T>) => use(), readAnswer: async () => answer });
const AUTHENTICATED = { userId: OWNER.userId, ownerRef: OWNER.ownerRef, session: { session_id: "c6000000-0000-4000-8000-000000000099" } } as never;
const applicationOf = (page: PublicPageReader, endGames: PublicEndGameReader = partsOf(GAME), cipher = keys(), repository = ownerRepository()) =>
  new PostgresPublicationApplication(repository, cipher, () => new Date(AT), undefined, undefined, undefined, null, page, undefined, endGames);

describe("the application writes the pieces beside the first copy right after each publish, and never fails the publish for them", () => {
  afterEach(() => vi.restoreAllMocks());

  const freePublish = (application: PostgresPublicationApplication, answer: Answer, change: Readonly<{ stored?: (content: CryptoEnvelope) => void; outcome?: "PUBLISHED" | "NOT_WAITING"; contentCheck?: never }> = {}) =>
    application.publishFreeDebate({
      runId: RUN, answer, owner: { ...OWNER }, purposeLines: null, source: SOURCE, contentCheck: change.contentCheck ?? allow, endCheck, lease: leaseOf(answer),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), refuse: async () => "RECORDED",
        publish: async (input) => { change.stored?.(input.content); return change.outcome ?? "PUBLISHED"; } }
    });
  const opened = async (cipher: PublicationCipher, ref: string, envelope: CryptoEnvelope): Promise<unknown> => {
    const own = await cipher.open(ref, RUN);
    try { return own.decrypt(envelope); } finally { own.close(); }
  };

  it("a Free debate: the end game with its settled lines and the page's notebook, and the advice flag, each under the page's own key; the stored copy has none", async () => {
    const cipher = keys();
    const calls: PageCalls = { recorded: [] };
    let stored: CryptoEnvelope | null = null;
    expect(await freePublish(applicationOf(pageReader(calls), partsOf(GAME), cipher), recipe({ inForce: IN_FORCE }), { stored: (content) => { stored = content; } })).toBe("PUBLISHED");
    expect(calls.recorded).toHaveLength(1);
    const { publicationRef, ownerRef, first, advice } = calls.recorded[0]!;
    // Named as the debate's owner: the database writes it only for that owner, in their own request or a publishing sweep.
    expect(ownerRef).toBe(OWNER.ownerRef);
    for (const envelope of [first!, advice]) expect(envelope.keyId).toBe(`publication-snapshot:${publicationRef}:v1`);
    const piece = PublicEndGamePieceSchema.parse(await opened(cipher, publicationRef, first!));
    expect(piece.end_game).toEqual(GAME);
    expect(piece.settled).toEqual(PUBLIC_SETTLED);
    expect(piece.notebook.written).toBeNull();
    expect(piece.notebook.entries[0]).toMatchObject({ kind: "BRIEF", text: GAME.asked_for });
    expect(JSON.stringify(piece)).not.toContain(PRIVATE_FIND);
    expect(PublicAdvicePieceSchema.parse(await opened(cipher, publicationRef, advice))).toEqual({ v: 1, harm: false });
    expect(await opened(cipher, publicationRef, stored!)).not.toHaveProperty("end_game");
  });

  it("nothing is recorded for a judgement debate, nor when the publish does not go through; an ordinary answer gets its flag alone", async () => {
    const calls: PageCalls = { recorded: [] };
    await expect(freePublish(applicationOf(pageReader(calls), NO_PARTS), recipe())).resolves.toBe("PUBLISHED");
    await expect(freePublish(applicationOf(pageReader(calls)), recipe(), { outcome: "NOT_WAITING" })).resolves.toBe("NOT_WAITING");
    expect(calls.recorded).toEqual([]);
    const cipher = keys();
    await expect(freePublish(applicationOf(pageReader(calls), NO_PARTS, cipher), recipe({ adviceLine: true }))).resolves.toBe("PUBLISHED");
    expect(calls.recorded).toHaveLength(1);
    expect(calls.recorded[0]!.first).toBeNull();
    expect(await opened(cipher, calls.recorded[0]!.publicationRef, calls.recorded[0]!.advice)).toEqual({ v: 1, harm: true });
  });

  it("a write that fails is tried once more with the flag alone; what is not recorded is told with a code and no text, and the publish stands", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lines = () => logged.mock.calls.map(([line]) => String(line));
    // The end game's row is refused (too large, say): the flag is still written.
    const refused: PageCalls = { recorded: [] };
    await expect(freePublish(applicationOf(pageReader(refused, { record: async (first) => { if (first !== null) throw new Error("connection reset"); return "RECORDED"; } })), recipe())).resolves.toBe("PUBLISHED");
    expect(refused.recorded.map((one) => one.first === null)).toEqual([false, true]);
    expect(lines()).toHaveLength(1);
    for (const record of [async (): Promise<never> => { throw new Error("connection reset"); }, async () => "NOT_FOUND" as const]) {
      const calls: PageCalls = { recorded: [] };
      await expect(freePublish(applicationOf(pageReader(calls, { record })), recipe())).resolves.toBe("PUBLISHED");
    }
    for (const line of lines()) {
      expect(JSON.parse(line)).toMatchObject({ event: "api.publication.result_not_recorded" });
      for (const text of [...textsOfEndGame(GAME), ...Object.values(PUBLIC_SETTLED)]) expect(line, text).not.toContain(text);
    }
  });

  it("an owner's Publish and a Publish that waited for its checks record them too, after the publish", async () => {
    const calls: PageCalls = { recorded: [] };
    const order: string[] = [];
    const repository = ownerRepository({ publish: async () => { order.push("publish"); return true; } });
    const page = pageReader(calls);
    const recordResult = page.recordResult!;
    const application = applicationOf({ ...page, recordResult: async (...given) => { order.push("pieces"); return recordResult(...given); } }, partsOf(GAME), keys(), repository);
    const owned = await application.publish({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, grantToken: "grant-token-of-thirty-two-characters-or-more", source: SOURCE, contentCheck: allow });
    expect(owned).toMatchObject({ state: "PUBLISHED" });
    expect(order).toEqual(["publish", "pieces"]);
    expect(calls.recorded.map((one) => [one.publicationRef, one.ownerRef])).toEqual([[(owned as { public_ref: string }).public_ref, OWNER.ownerRef]]);

    const digest = await application.publicCopyDigest({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, source: SOURCE });
    const waited = await application.publishWaitingDebate({
      runId: RUN, answerId: recipe().answer_id, answerVersion: recipe().answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest: digest!,
      contentCheck: allow, endCheck, lease: leaseOf(recipe()),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => "PUBLISHED" }
    });
    expect(waited).toEqual({ kind: "PUBLISHED" });
    expect(calls.recorded).toHaveLength(2);
    expect(calls.recorded[1]).toMatchObject({ ownerRef: OWNER.ownerRef });
    expect(calls.recorded[1]!.first).not.toBeNull();
  });

  // Carried point 4: the publishing check reads every text under one deadline.
  it("a very long end game: many calls, eight at a time, in one deadline; past it nothing is published and nothing written", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // 60 set-aside items of about 12,000 characters: close to the most 0275 stores for one end game (1 MiB, sealed).
    const long = publicEndGame({ set_aside: Array.from({ length: 60 }, (_, at) => ({ what: `${String(at)} ${"x".repeat(11_900)}`, why: "Not used.", reason: null })) });
    const answer = recipe({ text: long });
    const material = packJudgeCalls(extractCheckedText(await pageOf(answer, partsOf(long))));
    expect(material.length).toBeGreaterThan(60);
    let sent = 0;
    let atOnce = 0;
    let peak = 0;
    const judge = { providerRef: "stub:judge", modelId: "stub-judge", complete: ({ signal }: { signal: AbortSignal }) => { sent += 1; atOnce += 1; peak = Math.max(peak, atOnce);
      return new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => { atOnce -= 1; reject(signal.reason as Error); })); } };
    const check = createPublicationContentCheck({ judge: () => judge as never, recorder: { record: async () => undefined }, clock: () => new Date(AT), deadlineMs: 60 });
    const calls: PageCalls = { recorded: [] };
    let published = false;
    expect(await freePublish(applicationOf(pageReader(calls), partsOf(long)), answer, { contentCheck: check as never, stored: () => { published = true; } })).toBe("CHECK_UNAVAILABLE");
    expect(peak).toBe(8);
    expect(sent).toBeLessThan(material.length);
    expect(published).toBe(false);
    expect(calls.recorded).toEqual([]);
  });
});

describe("the public read merges the pieces in, and serves the page without them when a row cannot be read or opened", () => {
  afterEach(() => vi.restoreAllMocks());

  type Sealer = (value: unknown) => Promise<CryptoEnvelope>;
  /** The page over its stored first copy; `pieces` as the database hands them, each sealed by `seal` (the page's own key). */
  async function readHarness(pieces: (seal: Sealer) => () => Promise<readonly PublicResultPieceRead[]>, extra: (seal: Sealer) => Partial<PublicPageReader> = () => ({}),
    releases: ConstructorParameters<typeof PostgresPublicationApplication>[6] = null, game: EndGame = GAME) {
    const cipher = keys();
    const created = await cipher.create(PUBLICATION, RUN);
    const page = await pageOf(recipe({ text: game }), partsOf(game));
    const contentCiphertext = created.encrypt(storedPublicCopyOf(page));
    created.close();
    const seal: Sealer = async (value) => {
      const prepared = await cipher.open(PUBLICATION, RUN);
      try { return prepared.encrypt(value); } finally { prepared.close(); }
    };
    const repository = {
      withContentLease: async <T>(_ref: string, use: (client: unknown) => Promise<T>) => use(null),
      readPublic: async () => ({ runId: RUN, publicationRef: PUBLICATION, createdAt: new Date(page.published_at), authorPseudonym: "Quiet Heron", contentCiphertext }),
      revalidatePublic: async () => true
    } as unknown as PostgresPublicationRepository;
    return new PostgresPublicationApplication(repository, cipher, () => new Date(), repository, undefined, undefined, releases,
      { ...pageReader({ recorded: [] }, { read: pieces(seal) }), ...extra(seal) });
  }
  const rows = (values: Readonly<Record<string, unknown>>) => (seal: Sealer) => async () =>
    Promise.all(Object.entries(values).map(async ([piece, value]) => ({ piece, recorded_at: AT, content: await seal(value) })));

  it("the page shows the end game its first piece holds, and asks nothing more when the flag reads", async () => {
    const runHasEndGame = vi.fn(async () => true);
    const page = await (await readHarness(rows(ALL), () => ({ runHasEndGame }))).readPublicDebate(PUBLICATION);
    expect(page?.end_game).toEqual(GAME);
    expect(page).not.toHaveProperty("advice_line");
    expect(runHasEndGame).not.toHaveBeenCalled();
  });

  it("a newer main answer under its own public reference; the one-company fact keeps its own rule beside it", async () => {
    const releases = { ownReleaseKey: "r1-000000000000", readRunReleaseKey: async () => null, readRunOneCompany: async (runId: string) => runId === RUN };
    const withCopy = async (extra: Record<string, unknown>) => (await readHarness(rows({ ...ALL, [UPDATE_ID]: pieceOf(LATER, {}) }),
      (seal) => ({ readUpdates: async () => [updateRow(1, await seal({ ...answerCopy(), ...extra }))] }), releases)).readPublicDebate(PUBLICATION);
    expect(await withCopy({ one_company: true })).toMatchObject({ one_company: true, end_game: LATER });
    const several = await withCopy({});
    expect(several).toMatchObject({ end_game: LATER });
    expect(several).not.toHaveProperty("one_company");
  });

  it("a page staff corrected serves the corrected words at once, through the same read", async () => {
    const page = await (await readHarness(rows(ALL), (seal) => ({ readOverlay: async () => ({ changed: true,
      corrections: [{ piece_kind: "SNAPSHOT", piece_key: PUBLICATION, pointer: FIRST_TEXT, content: await seal({ text: "Two-day panettone\n\nButter: 190 g" }) }] }) }))).readPublicDebate(PUBLICATION);
    expect(page?.end_game).toMatchObject({ corrected: { answer: ["Two-day panettone", "Butter: 190 g"] } });
    expect(JSON.stringify(page)).not.toContain("Butter: 180 g");
  });

  it("the rows are read beside the page's other copies, not after them", async () => {
    let asked!: () => void;
    const piecesAsked = new Promise<void>((done) => { asked = done; });
    const never = new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("the pieces were not asked for meanwhile")), 500));
    never.catch(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const application = await readHarness((seal) => { const read = rows(ALL)(seal); return async () => { asked(); return read(); }; },
      () => ({ readUpdates: async () => { await Promise.race([piecesAsked, never]); return []; } }));
    expect((await application.readPublicDebate(PUBLICATION))?.end_game).toEqual(GAME);
  });

  it("rows that cannot be read, do not open, or are not pieces: the plain text, no throw, a code-only line; the debate's own mark keeps the advice line", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const other = keys();
    await (await other.create(PUBLICATION, RUN)).close();
    const foreign = async () => { const prepared = await other.open(PUBLICATION, RUN); try { return prepared.encrypt(pieceOf(HEALTH)); } finally { prepared.close(); } };
    const reads: ReadonlyArray<Parameters<typeof readHarness>[0]> = [
      () => async (): Promise<never> => { throw new Error("connection reset"); },
      () => async () => [{ piece: "first", recorded_at: AT, content: await foreign() }],
      rows({ first: { parts: [] } }),
      () => async () => []
    ];
    for (const read of reads) {
      for (const had of [true, false]) {
        const page = await (await readHarness(read, () => ({ runHasEndGame: async () => had }), null, HEALTH)).readPublicDebate(PUBLICATION);
        expect(page).not.toHaveProperty("end_game");
        expect(page!.answer.summary_segments.map((one) => one.text)).toEqual(endGamePlainTexts(HEALTH));
        expect("advice_line" in page!).toBe(had);
      }
    }
    const lines = logged.mock.calls.map(([line]) => JSON.parse(String(line)) as { event: string });
    expect(lines.map((line) => line.event)).toEqual(Array.from({ length: 4 }, () => "api.publication.result_unread"));
  });

  it("the page's copies cannot be read at all: the first copy alone, still with the advice line of a debate that had an end game; the list asks nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const runHasEndGame = vi.fn(async () => true);
    const application = await readHarness(rows(HEALTHY), () => ({ runHasEndGame, readUpdates: async () => { throw new Error("connection reset"); } }), null, HEALTH);
    expect(await application.readPublicDebate(PUBLICATION)).toMatchObject({ advice_line: true });
    expect(runHasEndGame).toHaveBeenCalledTimes(1);
    expect(await application.readPublicDebate(PUBLICATION, { withOneCompany: false })).not.toHaveProperty("advice_line");
    expect(runHasEndGame).toHaveBeenCalledTimes(1);
  });
});

describe("the shapes", () => {
  it("the pieces are strict, and a public path's settled lines are optional, last, and never empty", async () => {
    expect(PublicEndGamePieceSchema.safeParse(pieceOf(GAME)).success).toBe(true);
    for (const bad of [{ ...pieceOf(GAME), settled: { x9: "A line." } }, { ...pieceOf(GAME), more: 1 }, { ...pieceOf(GAME), end_game: null }]) expect(PublicEndGamePieceSchema.safeParse(bad).success).toBe(false);
    expect(PublicAdvicePieceSchema.safeParse({ v: 1, harm: true, text: "x" }).success).toBe(false);
    const branches = (await pageOf(recipe())).branches!;
    expect(PublicBranchesSchema.parse(branches)).toEqual(branches);
    expect(PublicBranchesSchema.safeParse({ ...branches, paths: branches.paths.map((path) => ({ ...path, settled: "" })) }).success).toBe(false);
    expect(EndGameSchema.safeParse(GAME).success).toBe(true);
  });
});

describe("the mock's public scene", () => {
  it("the page of a later school start shows a result that passes the contract, whole", () => {
    expect(DebateResultSchema.safeParse(PUBLIC_RESULT).success).toBe(true);
    const page = seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE);
    const parsed = PublicDebateSchema.safeParse(page);
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.result).toEqual(PUBLIC_RESULT);
    // Only that page: the others read as before.
    expect(seedPublicDebates().filter((one) => "result" in one).map((one) => one.public_ref)).toEqual([PUBLIC_REF_AUTHOR_GONE]);
  });

  // Task 5 (gate): the mock plays the API's rule of fix round 2, so the owner can see on the mock that a page whose first copy staff
  // corrected shows no result (/__mock/review … step=CORRECT). Every mock correction is a pointer into the first copy.
  it("a page whose first copy staff corrected shows no result; an uncorrected page keeps it", () => {
    const page = seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE)!;
    expect(publicPageAfterCorrection(page, false)).toEqual(page);
    const corrected = publicPageAfterCorrection(page, true);
    expect(corrected).not.toHaveProperty("result");
    expect(corrected).toEqual(Object.fromEntries(Object.entries(page).filter(([key]) => key !== "result")));
    expect(PublicDebateSchema.safeParse(corrected).success).toBe(true);
    // The seed itself is never changed.
    expect(page.result).toEqual(PUBLIC_RESULT);
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("return { ...publicPageAfterCorrection(copy, row.corrected.size > 0), changed_after_review: true };");
  });
});

describe("final review C-M5: the mock's public report freezes the page's result", () => {
  it("a report written on the page with a result carries that result, a copy; a later change of the page's result leaves it", () => {
    const page = structuredClone(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE)!) as Record<string, unknown>;
    const report = writtenReport(1, "2026-12-21T10:00:00.000Z", page.result);
    expect(report.result).toEqual(PUBLIC_RESULT);
    // The page and its report together, as the click test sees them once "Write my report" is pressed there (check.ts presses it).
    const both = PublicDebateSchema.safeParse({ ...page, reports: [report] });
    expect(both.success, JSON.stringify(both.error?.issues)).toBe(true);
    expect(both.data!.result).toEqual(PUBLIC_RESULT);
    expect((both.data!.reports![0] as { result?: unknown }).result).toEqual(PUBLIC_RESULT);
    (page.result as { parts: { lines: string[] }[] }).parts[0]!.lines[0] = "Changed after the report was written";
    expect(report.result).toEqual(PUBLIC_RESULT);
    // A page without a result: its report has none, as before.
    expect(writtenReport(2, "2026-12-21T10:00:00.000Z")).not.toHaveProperty("result");
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("writtenReport(version, iso(Date.now()), mockReviewed(debate).result)");
  });
});

describe("decision 36's sweep takes the piece beside every purged copy (0276)", () => {
  const REF = "e6000000-0000-4000-8000-0000000000a1";
  const cipher = keys();
  const withKey = async <T,>(publicationRef: string, runId: string, use: (cipher: Awaited<ReturnType<PublicationCipher["open"]>>) => T): Promise<T> => {
    const opened = await cipher.open(publicationRef, runId);
    try { return use(opened); } finally { opened.close(); }
  };

  it("runs right after the pass's pieces, after a first copy's purge; a failure is logged with its code and the next pass takes what is left", async () => {
    const prepared = await cipher.create(REF, RUN);
    const content = prepared.encrypt({ question: "Should the ferry keep running in winter?" });
    prepared.close();
    const calls: string[] = [];
    const logged: Array<readonly [string, Record<string, unknown>]> = [];
    let dues: unknown[] = [{ publication_ref: REF, run_id: RUN, piece_kind: "SNAPSHOT", piece_id: REF, mode: "BAKED", up_to_revision: 3, content, corrections: [] }];
    const results = [Object.assign(new Error("deadlock detected"), { code: "40P01" }), 1];
    const repository = {
      deleteWordsDue: async () => 0,
      readPurgeDue: async () => { const due = dues; dues = []; return due as never; },
      purge: async (input: Readonly<{ pieceKind: string }>) => { calls.push(`purge:${input.pieceKind}`); return "PURGED" as const; },
      purgeResults: async (limit: number) => {
        calls.push(`results:${limit}`);
        const next = results.shift();
        if (next instanceof Error) throw next;
        return next as number;
      }
    };
    const pass = () => sweepPublicReviewPurge({ repository, withKey, log: (event, detail) => logged.push([event, detail]) });
    expect(await pass()).toEqual({ purged: 1, words: 0, results: 0 });
    expect(calls).toEqual(["purge:SNAPSHOT", "results:50"]);
    expect(logged).toEqual([["PUBLIC_RESULT_NOT_PURGED", { code: "40P01" }]]);
    // The next pass has no piece due, and still takes the result the failed one left.
    expect(await pass()).toEqual({ purged: 0, words: 0, results: 1 });
    expect(calls).toEqual(["purge:SNAPSHOT", "results:50", "results:50"]);
    expect(logged).toHaveLength(1);
  });
});
