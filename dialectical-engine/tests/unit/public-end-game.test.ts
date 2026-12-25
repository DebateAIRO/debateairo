// Stage 1 "one answer", Task 13: a published debate's page shows its end game. The structure is that of the text the page shows, read by its
// own name and never from the version in force (a private dig's); it goes through the publication check with the body, is never stored in the
// page's first copy (the release before parses that copy strictly), goes in rows of its own beside it right after the publish (migration
// 0281), and is merged into the page at each read. Once staff corrected any text of a page, the page serves none of the end game's texts that staff's
// page does not show: no structure, no settled line; the advice line outlives both a correction and the clean-up. Made-up data only.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AnswerSchema, CorrectedEndGameSchema, EndGameSchema, NotebookSchema, PublicAdvicePieceSchema, PublicBranchesSchema, PublicDebateSchema, PublicEndGamePieceSchema,
  endGamePlainTexts, publicAddedPathRefOf, publicAdvicePieceOf, publicNotebookOf, settledItemsOf, type Answer, type EndGame, type Notebook, type PathSettles, type PublicDebate, type SettledItem
} from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import { publicOpenPointPlaceOf } from "@debateai/serve";
import { z } from "zod";
import type { PostgresPublicationRepository, PublicPageUpdateRead, PublicReportCopyRead, PublicResultPieceRead } from "@debateai/db";
import { MemoryPublicationKeyStore, PublicationCipher, loadKek } from "../../packages/crypto/src/index.js";
import { createPublicationContentCheck, PublicationJudgeFailure } from "../../apps/api/src/publication-check/check.js";
import { CHECKED_TEXT_PATHS, extractCheckedText, packJudgeCalls } from "../../apps/api/src/publication-check/material.js";
import {
  checkedAnswerSnapshot, checkedPathSnapshot, correctedPiece, mergedPublicDebate, mergedPublicPage, pathCopyOf, publicAnswerCopyOf, publicDebateOfStoredCopy, publicEndGameOf,
  publicMaterialOf, publicPageCorrected, withoutOpenPlaces,
  storedPublicCopyOf, textPiecesOf, versionPieceFrom, type AddedPageUpdate, type PublicReviewOverlay
} from "../../apps/api/src/public-tree.js";
import {
  buildPublicDebate, buildPublicDebateBody, publicCopyDigestOf, PostgresPublicationApplication, PublicDebateUnavailableError, type PublicEndGameReader, type PublicPageReader
} from "../../apps/api/src/publications.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PUBLIC_REF_AUTHOR_GONE, PUBLIC_END_GAME, publicPageAfterCorrection, seedPublicDebates, writtenReport } from "../../tools/v4-mock-api/public-seed.js";
import { sweepPublicReviewPurge } from "../../apps/api/src/public-flag.js";
import { SETTLED_ITEMS_FIXTURE, SETTLES_MEMBERS, outcomeFixture, settlingOutcomeFixture } from "../support/branchesFixture.js";
import { PUBLIC_SETTLED, endGameAnswer, publicEndGame, textsOfEndGame } from "../support/public-end-game-fixture.js";
import { buildFairShapedAnswer } from "../support/v2uiFixtures.js";
import { buildApi, type AskApplication } from "@debateai/api";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication } from "../support/httpSession.js";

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
  corrections?: readonly Correction[]; hadEndGame?: boolean; openPlaces?: true }> = {}): PublicDebate =>
  mergedPublicDebate(snapshot, { updates: input.updates ?? [], reports: input.reports ?? [], open: (envelope) => envelope, ...(input.openPlaces === undefined ? {} : { openPlaces: true }),
    pieces: new Map(Object.entries(input.pieces ?? {})), ...(input.corrections === undefined ? {} : { overlay: overlayOf(input.corrections) }),
    ...(input.hadEndGame === undefined ? {} : { hadEndGame: input.hadEndGame }) });
const ALL = { first: pieceOf(GAME), advice: publicAdvicePieceOf(false) };
const HEALTH = publicEndGame({ harm: true });
const HEALTHY = { first: pieceOf(HEALTH), advice: publicAdvicePieceOf(true) };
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

  it("a path that settled its items goes public with those items, only as the page's check has read them; what one rests on or what was not taken is not built, and none is stored in the first copy", async () => {
    const answer = recipe();
    const settling = settlingOutcomeFixture();
    const { settles: _settles, ...outcome } = settling;
    const [first, ...others] = answer.branches!.paths;
    const settled = AnswerSchema.parse({ ...answer, branches: { ...answer.branches!, paths: [{ ...first!, outcome, settled_items: SETTLED_ITEMS_FIXTURE }, ...others] } });
    const built = await builtOf(settled);
    expect(built.body.branches!.paths[0]!.settled).toBe(settling.settled);
    expect(built.body.branches!.paths[0]!.settled_items).toEqual(SETTLED_ITEMS_FIXTURE);
    const checked = new Set(extractCheckedText(built.body as unknown as PublicDebate).map((one) => one.text));
    for (const text of SETTLED_ITEMS_FIXTURE.flatMap((one) => [one.text, ...(one.other === null ? [] : [one.other])])) expect(checked.has(text), text).toBe(true);
    const stored = JSON.stringify(storedPublicCopyOf(await pageOf(settled)));
    for (const text of [JSON.stringify(built.body), stored]) expect(text).not.toMatch(SETTLES_MEMBERS);
    expect(stored).not.toContain("settled_items");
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
    const notebook = publicNotebookOf(page, GAME, PUBLIC_SETTLED, {});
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
    const attack = publicNotebookOf(page, GAME, {}, {}).entries.find((one) => one.kind === "ATTACK");
    // The fixture's defeater is disputed by its reviewer.
    expect(attack).toMatchObject({ status: "OPEN", attack: "DISPUTED", path_id: "b1", path: "Path 1", text: "The defeater claim attacking the position.", node_ids: [ATTACK] });
    const cut = { ...page, answer: { ...page.answer, nodes: page.answer.nodes!.filter((node) => node.node_id !== POINT) } };
    expect(publicNotebookOf(cut, GAME, {}, {}).entries.filter((one) => one.kind === "ATTACK")).toEqual([]);
  });

  it("a settled line left out of the answer is not listed twice, and is an entry of its own when no public path holds it", async () => {
    const page = await body();
    const game = publicEndGame({ open: [{ text: "The flour is strong.", mark: "SETTLED_LEFT_OUT", would_change: null }] });
    expect(publicNotebookOf(page, game, PUBLIC_SETTLED, {}).entries.filter((one) => one.text === "The flour is strong.")).toHaveLength(1);
    expect(publicNotebookOf(page, game, {}, {}).entries.at(-1)).toMatchObject({ kind: "SETTLED", status: "SETTLED", path_id: null, text: "The flour is strong." });
  });

  it("from a corrected end game: the page's own question alone, no list, no settled line and not what was asked for, which staff do not see", async () => {
    const corrected = CorrectedEndGameSchema.parse({ harm: true, corrected: { answer: ["Corrected"], details: ["Words"] } });
    const page = await body();
    const entries = publicNotebookOf(page, corrected, PUBLIC_SETTLED, {}).entries;
    expect(entries.filter((one) => one.kind === "SETTLED" || one.kind === "GAP")).toEqual([]);
    expect(entries[0]).toMatchObject({ kind: "BRIEF", text: page.question });
    expect(JSON.stringify(entries)).not.toContain(GAME.asked_for);
  });
});

describe("what is read of a page: the AI that judges a report, and staff's pieces (stage 1 repairs, Task 7)", () => {
  const pointers = (value: unknown): string[] => textPiecesOf(value).map((piece) => piece.pointer);

  it("the AI that judges a report reads the names, sites and links of the pages the answer builds on", async () => {
    const pieces = textPiecesOf(merged(await firstCopy(), { pieces: ALL }));
    const [page] = GAME.builds_on!;
    expect(pieces.filter((piece) => piece.pointer.startsWith("/end_game/builds_on/"))).toEqual([
      { pointer: "/end_game/builds_on/0/title", text: page!.title }, { pointer: "/end_game/builds_on/0/site", text: page!.site },
      { pointer: "/end_game/builds_on/0/link", text: page!.link }]);
    // The reason is read once already, as the opening of the answer's second plain text: its own key stays out.
    expect(pieces.filter((piece) => piece.text.includes(GAME.reasons.why_this_version)).map((piece) => piece.pointer)).toEqual(["/answer/summary_segments/1/text"]);
  });

  it("staff's pieces of the stored copy, the update and the report are the same as before", async () => {
    const page = merged(await firstCopy(), { pieces: ALL });
    expect(pointers(storedPublicCopyOf(page))).toEqual([
      "/question", "/answer/terminal", "/answer/summary_segments/0/text", "/answer/summary_segments/1/text", "/answer/badges/0",
      "/answer/residual_objections/0", "/answer/reversal_point", "/answer/as_of", "/answer/nodes/0/claim", "/answer/nodes/0/way_of_knowing",
      "/answer/nodes/0/base_score/source", "/answer/nodes/0/base_score/producer", "/answer/nodes/0/base_score/replay_handle",
      "/answer/nodes/0/final_strength/source", "/answer/nodes/0/final_strength/producer", "/answer/nodes/0/final_strength/replay_handle",
      "/answer/nodes/0/review/reasons/0", "/answer/nodes/0/relevant_as_of", "/answer/nodes/1/claim", "/answer/nodes/1/way_of_knowing",
      "/answer/nodes/1/base_score/source", "/answer/nodes/1/base_score/producer", "/answer/nodes/1/base_score/replay_handle",
      "/answer/nodes/1/final_strength/source", "/answer/nodes/1/final_strength/producer", "/answer/nodes/1/final_strength/replay_handle",
      "/answer/nodes/1/review/reasons/0", "/answer/nodes/1/condition_marks/0", "/answer/nodes/1/relevant_as_of", "/answer/edges/0/strength/status",
      "/answer/edges/0/strength/number/source", "/answer/edges/0/strength/number/producer", "/answer/edges/0/strength/number/replay_handle",
      "/branches/source", "/branches/paths/0/title", "/branches/paths/0/question", "/branches/paths/0/author", "/branches/paths/0/viewpoints/0/title",
      "/branches/paths/0/viewpoints/0/question",
      // Repair 24: each path's short answer, and what changed in it.
      "/branches/paths/0/outcome/text/line", "/branches/paths/0/outcome/text/summary", "/branches/paths/0/outcome/what_changed/0",
      "/branches/paths/1/title", "/branches/paths/1/question", "/branches/paths/1/author",
      "/branches/paths/1/viewpoints/0/title", "/branches/paths/1/viewpoints/0/question",
      "/branches/paths/1/outcome/text/line", "/branches/paths/1/outcome/text/summary", "/branches/paths/1/outcome/what_changed/0", "/branches/main_trust"
    ]);
    expect(pointers(answerCopy())).toEqual(["/segments/0", "/segments/1"]);
    expect(pointers(pathRow(1, "node:position").content)).toEqual(["/line", "/summary", "/what_changed/0"]);
    expect(pointers(REPORT_COPY)).toEqual(["/answer/segments/0"]);
    expect(pointers({ depends_on: "x", contract_version: "y" })).toEqual([]);
  });

  it("a path's line, its summary and what changed are staff's pieces; its trust and any plain outcome are not", async () => {
    const outcome = outcomeFixture("READY", { settled: "The flour is strong.", what_changed: ["It was checked.", "The oven is cooler."] });
    expect(textPiecesOf({ branches: { paths: [{ outcome }] } })).toEqual([
      { pointer: "/branches/paths/0/outcome/text/line", text: outcome.text!.line }, { pointer: "/branches/paths/0/outcome/text/summary", text: outcome.text!.summary },
      { pointer: "/branches/paths/0/outcome/what_changed/0", text: "It was checked." }, { pointer: "/branches/paths/0/outcome/what_changed/1", text: "The oven is cooler." }]);
    // A path that failed has no text; an outcome that is a code, a list or nothing is no text either.
    for (const none of [outcomeFixture("FAILED"), "HELPED", ["HELPED"], null]) expect(pointers({ outcome: none, digs: [{ outcome: none }] }), JSON.stringify(none)).toEqual([]);
    // Each is a place the database takes.
    for (const pointer of pointers(storedPublicCopyOf(merged(await firstCopy())))) expect(pointer).toMatch(/^(\/[A-Za-z0-9_]{1,64}){1,12}$/u);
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

// Stage 2, Task 31b: what a dig writes for its owner stays with its owner, and what a path settled is served item by item.
describe("a public copy leaves out what is the owner's own, and shows what each path settled item by item (stage 2)", () => {
  /** The owner's own end game: lines a dig changed, points a dig can start from on both sides, no AI to check it, some of it never read. */
  const OWNERS = EndGameSchema.parse({ ...GAME, unchecked: true, shortened: true,
    parts: GAME.parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, changed: true })) })),
    open: GAME.open.map((item, at) => (item.mark === "SETTLED_LEFT_OUT" ? item : { ...item, dig: { ref: `N${String(at + 1)}`, path_id: at === 0 ? "b1" : null, ...(at === 1 ? { only_you: true } : {}) } })) });
  const MARKS = /"dig":|"changed":true|"only_you"/u;
  const PLACES = /dig_place|dig_lands_on/u;
  /** The page's first copy with its story, whose lines are the paths a page shows (`publicPathIndexOf`). */
  const withStory = async (): Promise<PublicDebate> => PublicDebateSchema.parse({ ...await firstCopy(), story_short: { headline: "H", summary: "S", confidence: "C", change: { text: "X", node_refs: [] }, reviewer_note: null,
    paths: ["b1", "b2"].map((position_ref) => ({ position_ref, fate: "HELD_UP", line: `Path ${position_ref} holds.`, node_refs: [] })) } });
  const placesOf = (page: PublicDebate) => (page.end_game as EndGame).open.map((item) => [item.dig_place, item.dig_lands_on]);
  const PLAIN = { ...GAME, unchecked: true as const, shortened: true as const };
  const ITEMS: readonly SettledItem[] = [{ text: "Butter: 180 g", open: true, other: "200 g" }, { text: "Strong flour: 250 g", open: false, other: null }];
  const SETTLES: PathSettles = { items: [{ item: "Butter: 190 g", rests_on: ["n1"], disputed: true, other: null }], not_taken: [{ point: "n2", what: "PRIVATE-REFUSAL", why: "PRIVATE-WHY", path_id: null }], nothing_settled: null };
  const withItems = (answer: Answer): Answer => ({ ...answer, branches: { ...answer.branches!, paths: answer.branches!.paths.map((path) => (path.path_id === "b1" ? { ...path, settled_items: ITEMS } : path)) } }) as Answer;
  const itemsOn = (page: PublicDebate) => page.branches!.paths.map((path) => path.settled_items);
  const WITH_ITEMS = { ...ALL, first: { ...pieceOf(GAME), settled_items: { b1: ITEMS } } };

  it("publicEndGameOf: without which lines a dig changed and where the owner's digs start; the other marks stay, and a corrected one is as it is", () => {
    expect(publicEndGameOf(OWNERS)).toEqual(PLAIN);
    expect(JSON.stringify(publicEndGameOf(OWNERS))).not.toMatch(MARKS);
    expect(JSON.stringify(publicEndGameOf(GAME))).toBe(JSON.stringify(GAME));
    const corrected = CorrectedEndGameSchema.parse({ harm: true, corrected: { answer: ["Corrected"], details: [] } });
    expect(publicEndGameOf(corrected)).toBe(corrected);
  });

  it("no mark reaches the page, its reports, or what is published, whatever is stored beside the page", async () => {
    const snapshot = await firstCopy();
    const updates = [updateRow(1, answerCopy(OWNERS))];
    const page = merged(snapshot, { updates, pieces: { ...ALL, [UPDATE_ID]: pieceOf(OWNERS, {}) }, reports: [reportRow(REPORT_COPY)] });
    expect(page.end_game).toEqual(PLAIN);
    expect(page.reports![0]!.end_game).toEqual(PLAIN);
    expect(JSON.stringify(page)).not.toMatch(MARKS);
    const built = await builtOf(recipe({ text: OWNERS, inForce: OWNERS }), partsOf(OWNERS));
    expect(built.body.end_game).toEqual(PLAIN);
    expect(JSON.stringify(built)).not.toMatch(MARKS);
  });

  it("a reader who is not signed in: the page's data holds no `changed` at all, on its first answer, on a later version, and in its reports", async () => {
    const snapshot = await firstCopy();
    const pages = { first: merged(snapshot, { pieces: { ...ALL, first: pieceOf(OWNERS) }, reports: [reportRow(REPORT_COPY)] }),
      later: merged(snapshot, { updates: [updateRow(1, answerCopy(OWNERS))], pieces: { ...ALL, first: pieceOf(OWNERS), [UPDATE_ID]: pieceOf(OWNERS, {}) }, reports: [reportRow(REPORT_COPY)] }) };
    for (const [name, page] of Object.entries(pages)) {
      const api = buildApi({ application: {} as AskApplication, sessions: testSessionApplication([testHttpIdentity("nobody-signed-in")]), allowedOrigin: TEST_APP_ORIGIN,
        publications: { readPublicDebate: async () => page } as never });
      const response = await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLICATION}` });
      expect(response.statusCode, name).toBe(200);
      expect(response.json().end_game, name).toEqual(PLAIN);
      expect(response.body, name).not.toMatch(/"changed"|"only_you"|"dig":/u);
      await api.close();
    }
  });

  it("a later version's piece keeps where a point is found, its entry and its path, never whose side it is on; nor what a dig changed, how it was written, or whose run read a page", () => {
    const notebook = NotebookSchema.parse({ v: 1, rests_on: [], written: { artifact_ref: "raw", attempt: 1, check_refs: [], checked: true }, entries: [{ ref: "N1", kind: "EXAMPLE", status: "FOUND",
      path_id: "b1", path: "Path 1", text: "A page's own words.", attack: null, page: null, reason: null, node_ids: [], extract: { dig: "PRIVATE-RUN", path_id: "b1", label: "S1-1" } }] });
    const piece = versionPieceFrom(OWNERS, notebook);
    expect(PublicEndGamePieceSchema.parse(piece)).toEqual(piece);
    expect(piece.end_game.open.map((item) => item.dig)).toEqual([{ ref: "N1", path_id: "b1" }, { ref: "N2", path_id: null }, { ref: "N3", path_id: null }, undefined]);
    expect(JSON.stringify(piece)).not.toMatch(/"only_you"|"changed":true|PRIVATE-RUN|"extract"/u);
    expect(piece.notebook.written).toBeNull();
    expect(piece.notebook.entries[0]).toMatchObject({ kind: "EXAMPLE", text: "A page's own words." });
  });

  it("the check before publishing reads every text of that notebook, and every item a dig's rewrite settled", () => {
    const entry = { path_id: "b1", path: "Path 1", attack: null, page: null, node_ids: [] };
    const notebook: Notebook = NotebookSchema.parse({ v: 1, rests_on: [], written: null, entries: [
      { ...entry, ref: "N1", kind: "GAP", status: "OPEN", text: "TEXT-ONE", reason: "REASON-ONE", other: "OTHER-SIDE", leftover: "UNTAKEN_FIX", argument: "ARGUMENT-TEXT", reply: "REPLY-TEXT" },
      { ...entry, ref: "N2", kind: "GAP", status: "SET_ASIDE", text: "TEXT-TWO", reason: "REASON-TWO", what: "WHAT-NOT-TAKEN" }] });
    const read = new Set(extractCheckedText(checkedAnswerSnapshot(["One."], undefined, versionPieceFrom(GAME, notebook))).map((one) => one.text));
    for (const text of ["TEXT-ONE", "REASON-ONE", "OTHER-SIDE", "ARGUMENT-TEXT", "REPLY-TEXT", "WHAT-NOT-TAKEN", "REASON-TWO"]) expect(read.has(text), text).toBe(true);
    const row = { v: 1, text: { line: "A line.", summary: "A summary.", fate: "HELD_UP" }, what_changed: [], settles: { ...SETTLES, items: [{ ...SETTLES.items[0]!, other: "OTHER-ITEM" }] } };
    const copy = pathCopyOf(row, { ownRewrite: true, writtenAt: AT, onRef: null, positionRef: "b1" })!;
    const texts = extractCheckedText(checkedPathSnapshot(copy, "b1")).map((one) => one.text);
    expect(texts).toEqual(expect.arrayContaining(["Butter: 190 g", "OTHER-ITEM"]));
  });

  it("of a level above a dig the check reads every text of what that rewrite settled, which a later dig there may read; never a point's id, and the page shows none of what was not taken", async () => {
    const levelOf = (settles: PathSettles) => pathCopyOf({ v: 1, text: { line: "A line.", summary: "A summary.", fate: "HELD_UP" }, what_changed: [], settles }, { ownRewrite: false, writtenAt: AT, onRef: null, positionRef: "b1" })!;
    const readOf = (settles: PathSettles) => extractCheckedText(checkedPathSnapshot(levelOf(settles), "b1")).map((one) => one.text);
    const settled: PathSettles = { items: [{ item: "LEVEL-ITEM", rests_on: ["ITEM-POINT-ID"], disputed: true, other: "LEVEL-OTHER" }],
      not_taken: [{ point: "REFUSED-POINT-ID", what: "LEVEL-WHAT", why: "LEVEL-WHY", path_id: "b2" }], nothing_settled: null };
    expect(readOf(settled)).toEqual(expect.arrayContaining(["LEVEL-ITEM", "LEVEL-OTHER"]));
    expect(JSON.stringify([levelOf(settled), checkedPathSnapshot(levelOf(settled), "b1")])).not.toMatch(/POINT-ID/u);
    const shown = JSON.stringify(merged(await firstCopy(), { updates: [pathRow(1, "b1", levelOf(settled))], pieces: WITH_ITEMS }));
    expect(shown).toContain("LEVEL-ITEM");
    expect(shown).not.toMatch(/LEVEL-WHAT|LEVEL-WHY/u);
    expect(readOf(settled)).toEqual(expect.arrayContaining(["LEVEL-WHAT", "LEVEL-WHY"]));
    expect(readOf({ items: [], not_taken: [], nothing_settled: "LEVEL-NOTHING" })).toContain("LEVEL-NOTHING");
    // Staff review reads and corrects the same texts of the copy.
    expect(textPiecesOf(levelOf(settled)).map((one) => one.text)).toEqual(expect.arrayContaining(["LEVEL-ITEM", "LEVEL-OTHER", "LEVEL-WHAT", "LEVEL-WHY"]));
  });

  it("what a path settled item by item: published with the debate and read by the check, beside the page's first copy and never in it", async () => {
    const page = await pageOf(withItems(recipe()));
    expect(itemsOn(page)).toEqual([ITEMS, undefined]);
    expect(extractCheckedText(page).map((one) => one.text)).toEqual(expect.arrayContaining(["Butter: 180 g", "200 g"]));
    const stored = storedPublicCopyOf(page);
    expect(JSON.stringify(stored)).toBe(JSON.stringify(storedPublicCopyOf(await pageOf(recipe()))));
    expect(itemsOn(merged(PublicDebateSchema.parse({ ...stored, author_pseudonym: "Quiet Heron" }), { pieces: WITH_ITEMS }))).toEqual([ITEMS, undefined]);
    // An answer that is no end game publishes none, as it publishes no settled line.
    expect(JSON.stringify((await builtOf(withItems(recipe({ adviceLine: true })), NO_PARTS)).body)).not.toContain("settled_items");
  });

  it("on a path a dig rewrote: that rewrite's own items, the newest one's, and none where it was written without them; never what was not taken", async () => {
    const snapshot = await firstCopy();
    const sealed = { v: 1, text: { line: "A line.", summary: "A summary.", fate: "HELD_UP" }, what_changed: [], settles: SETTLES };
    const copy = pathCopyOf(sealed, { ownRewrite: true, writtenAt: AT, onRef: null, positionRef: "b1" })!;
    expect(copy.settled_items).toEqual(settledItemsOf(SETTLES));
    expect(JSON.stringify(copy)).not.toMatch(/PRIVATE|"settles"|"rests_on"/u);
    const { settles: _settles, ...older } = sealed;
    expect(pathCopyOf(older, { ownRewrite: true, writtenAt: AT, onRef: null, positionRef: "b1" })).not.toHaveProperty("settled_items");
    const dug = pathRow(1, "b1", { settled_items: copy.settled_items });
    expect(itemsOn(merged(snapshot, { updates: [dug], pieces: WITH_ITEMS }))).toEqual([settledItemsOf(SETTLES), undefined]);
    expect(merged(snapshot, { updates: [dug], pieces: WITH_ITEMS }).branches!.paths[0]).not.toHaveProperty("settled");
    expect(itemsOn(merged(snapshot, { updates: [dug, pathRow(2, "b1")], pieces: WITH_ITEMS }))).toEqual([undefined, undefined]);
    // A dig under a dig changes that dig's own path, not the debate's.
    expect(itemsOn(merged(snapshot, { updates: [pathRow(1, "b2"), pathRow(2, "b1", { on_ref: UPDATE_ID, settled_items: ITEMS.slice(1) })], pieces: WITH_ITEMS }))).toEqual([ITEMS, undefined]);
  });

  // Task 31f: a reader digs an open point by its place in the page's own list.
  it("the page as a reader opens it gives each open point the place a dig starts from and the path it lands on; no report, no base of a dig and no other read has either", async () => {
    const snapshot = await withStory();
    const [first, second, third] = GAME.open.map((item) => publicAddedPathRefOf(publicOpenPointPlaceOf(item.text))!);
    const onFirst = { ...ALL, first: pieceOf({ ...GAME, open: GAME.open.map((item, at) => (at === 0 ? { ...item, dig: { ref: null, path_id: "b1" } } : item)) }) };
    const page = merged(snapshot, { pieces: onFirst, reports: [reportRow(REPORT_COPY)], openPlaces: true });
    expect(placesOf(page)).toEqual([["eg:first:0", "b1"], ["eg:first:1", second], ["eg:first:2", third], [undefined, undefined]]);
    expect({ ...page.end_game, open: null }).toEqual({ ...GAME, open: null });
    expect(JSON.stringify(page)).not.toMatch(MARKS);
    expect(JSON.stringify(page.reports)).not.toMatch(PLACES);
    // A page published before its points kept their path: each is dug as a path of its own.
    expect(placesOf(merged(snapshot, { pieces: ALL, openPlaces: true }))[0]).toEqual(["eg:first:0", first]);
    expect(JSON.stringify(merged(snapshot, { pieces: onFirst }))).not.toMatch(PLACES);
    const read = mergedPublicPage(snapshot, { updates: [], reports: [], open: (envelope) => envelope, pieces: new Map(Object.entries(onFirst)), openPlaces: true, forDig: { hadEndGame: true } });
    expect(read.endGameBase).not.toBeNull();
    expect(JSON.stringify([read.endGameBase, publicMaterialOf(read.debate, { now: new Date(AT), endGameBase: read.endGameBase ?? null })])).not.toMatch(PLACES);
    expect(JSON.stringify([publicEndGameOf(page.end_game as EndGame), versionPieceFrom(page.end_game as EndGame, { v: 1, entries: [], rests_on: [], written: null })])).not.toMatch(PLACES);
  });

  it("on a later version the place names that version; none on a corrected page, one without a structure, or on a point whose path the page does not show", async () => {
    const snapshot = await withStory();
    const later = publicEndGame({ title: "Overnight panettone", choices: [], open: [{ text: "The yolk count.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N3", path_id: "b2" } },
      { text: "On a path the page never had.", mark: "STILL_OPEN", would_change: null, dig: { ref: "N4", path_id: "b7" } }] });
    const updates = [updateRow(1, answerCopy(later))];
    const pieces = { ...ALL, [UPDATE_ID]: pieceOf(later, {}) };
    expect(placesOf(merged(snapshot, { updates, pieces, openPlaces: true }))).toEqual([[`eg:${UPDATE_ID}:0`, "b2"], [undefined, undefined]]);
    for (const page of [merged(snapshot, { updates, pieces: ALL, openPlaces: true }), merged(snapshot, { pieces: ALL, openPlaces: true, corrections: [{ pointer: FIRST_TEXT, text: "Corrected." }] }),
      merged(snapshot, { pieces: ALL, openPlaces: true, corrections: [{ pointer: "/question", text: "Corrected?" }] }), merged(snapshot, { openPlaces: true })]) expect(JSON.stringify(page)).not.toMatch(PLACES);
  });

  it("served only to a page that says it reads open points: any other gets the page exactly as before, so a page of an older release, which refuses a member it does not know, still reads it", async () => {
    const snapshot = await firstCopy();
    const debate = merged(snapshot, { pieces: ALL, openPlaces: true });
    const api = buildApi({ application: {} as AskApplication, sessions: testSessionApplication([testHttpIdentity("nobody-signed-in")]), allowedOrigin: TEST_APP_ORIGIN,
      publications: { readPublicDebate: async () => debate } as never });
    const read = async (query: string) => (await api.inject({ method: "GET", url: `/v1/public/debates/${PUBLICATION}${query}` })).json() as PublicDebate;
    const before = merged(snapshot, { pieces: ALL });
    for (const query of ["", "?reads_cards=1"]) expect((await read(query)).end_game, query).toEqual(before.end_game);
    for (const query of ["?reads_points=1", "?reads_cards=1&reads_points=1"]) expect((await read(query)).end_game, query).toEqual(debate.end_game);
    // The strict shape a page of the release before has: an open item without the two members.
    const older = EndGameSchema.extend({ open: z.array(EndGameSchema.shape.open.element.omit({ dig_place: true, dig_lands_on: true }).strict()) }).strict();
    expect(older.safeParse((await read("?reads_cards=1")).end_game).success).toBe(true);
    expect(older.safeParse((await read("?reads_cards=1&reads_points=1")).end_game).success).toBe(false);
    await api.close();
  });

  it("a debate as it is published keeps, beside its first copy, which path each open point belongs to: a name and no more; nothing of it in the body, the stored copy or what is checked", async () => {
    const cipher = keys();
    const calls: PageCalls = { recorded: [] };
    const answer = recipe({ text: OWNERS, inForce: OWNERS });
    expect(JSON.stringify((await builtOf(answer, partsOf(OWNERS))).body)).not.toMatch(MARKS);
    expect(await applicationOf(pageReader(calls), partsOf(OWNERS), cipher).publishFreeDebate({ runId: RUN, answer, owner: { ...OWNER }, purposeLines: null, source: SOURCE, contentCheck: allow, endCheck, lease: leaseOf(answer),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), refuse: async () => "RECORDED", publish: async () => "PUBLISHED" } })).toBe("PUBLISHED");
    const { publicationRef, first } = calls.recorded[0]!;
    const own = await cipher.open(publicationRef, RUN);
    const piece = PublicEndGamePieceSchema.parse(own.decrypt(first!));
    own.close();
    expect(piece.end_game.open.map((item) => item.dig)).toEqual([{ ref: null, path_id: "b1" }, undefined, undefined, undefined]);
    expect(piece.end_game).toEqual({ ...PLAIN, open: PLAIN.open.map((item, at) => (at === 0 ? { ...item, dig: { ref: null, path_id: "b1" } } : item)) });
    expect(JSON.stringify(piece)).not.toMatch(/only_you|"changed":true/u);
  });

  it("a piece stored before there were items reads as before, and one that has them is written whole", async () => {
    const snapshot = await firstCopy();
    expect(JSON.stringify(merged(snapshot, { pieces: ALL }))).not.toContain("settled_items");
    expect(PublicEndGamePieceSchema.parse(WITH_ITEMS.first)).toEqual(WITH_ITEMS.first);
  });

  it("once staff changed the page as one question decides it, no path has items: not the first copy's, not a rewrite's", async () => {
    const snapshot = await firstCopy();
    const dug = pathRow(1, "b1", { settled_items: ITEMS });
    const updates = [dug, updateRow(2, answerCopy())];
    const pieces = { ...WITH_ITEMS, "c6000000-0000-4000-8000-000000000002": pieceOf(LATER, {}) };
    for (const correction of [{ pointer: "/question", text: "Another question" }, { pointer: FIRST_TEXT, text: "Corrected" }, { kind: "UPDATE" as const, key: UPDATE_ID, pointer: "/line", text: "Corrected" }]) {
      const read = JSON.stringify(merged(snapshot, { updates, pieces, corrections: [correction] }));
      expect(read, correction.pointer).not.toMatch(/"settled_items"|"would_change"|"set_aside"|"shortened"/u);
    }
    // A dig taken off, and a later version shown: changed, and nothing corrected.
    const taken = mergedPublicDebate(snapshot, { updates, reports: [], open: (envelope) => envelope, pieces: new Map(Object.entries(pieces)), overlay: { changed: true, corrections: [] } });
    expect(JSON.stringify(taken)).not.toMatch(/"settled_items"|"would_change"/u);
  });
});

// Texts from before the end game stay as they were: staff's page does not show `story_short.confidence` or the short codes, and a visitor
// still reads them. Each path's `outcome.text.line` and `.summary` and its `outcome.what_changed[]` are staff's pieces since repair 24.
describe("after any correction by staff a visitor reads no text of the end game that staff's page does not show", () => {
  const paragraphs = (text: string) => text.split("\n\n");
  /** The page's first copy with its short story, as a debate with paths has one. */
  const storied = async (game: EndGame = GAME): Promise<PublicDebate> => PublicDebateSchema.parse({ ...await firstCopy(game), story_short: { headline: "Bake it in two doughs", summary: "The slow dough wins.",
    confidence: "Fairly sure.", change: { text: "A colder kitchen would change it.", node_refs: [] }, reviewer_note: null,
    paths: [{ position_ref: "b1", fate: "HELD_UP", line: "The long rise held up.", node_refs: [] }, { position_ref: "b2", fate: "HELD_UP", line: "The low oven held up.", node_refs: [] }] } });
  /** The pointer staff's page lists for a text of a stored copy: the only pointers a correction can name. */
  const pointerTo = (copy: unknown, text: string): string => {
    const found = textPiecesOf(copy).find((piece) => piece.text === text);
    if (found === undefined) throw new Error(`staff's page shows no such text: ${text}`);
    return found.pointer;
  };
  /** Every text of the structure staff's page does not show, and every settled line. */
  const HIDDEN = [...textsOfEndGame(GAME).filter((text) => !endGamePlainTexts(GAME).some((plain) => plain.includes(text))), ...Object.values(PUBLIC_SETTLED)];
  const servesNoHidden = (page: PublicDebate, what: string): void => {
    for (const text of HIDDEN) expect(JSON.stringify(page), `${what}: ${text}`).not.toContain(JSON.stringify(text).slice(1, -1));
    expect(page.branches!.paths.every((path) => !("settled" in path)), what).toBe(true);
    for (const shown of [page, ...(page.reports ?? [])]) expect(Object.keys(shown.end_game ?? {}).filter((key) => key !== "harm" && key !== "corrected"), what).toEqual([]);
  };
  const ADA = "Ada Lovelace";

  it("one question decides it: anything corrected, on whichever version; or the page changed without a correction, once a later version is shown", () => {
    const one = [{ pointer: FIRST_TEXT }];
    for (const [corrections, changed, shown, corrected] of [[[], false, "first", false], [[], false, UPDATE_ID, false], [[], true, "first", false], [[], true, UPDATE_ID, true],
      [one, true, "first", true], [one, true, UPDATE_ID, true], [one, false, "first", true]] as const) {
      expect(publicPageCorrected({ corrections, changed, shown }), JSON.stringify([corrections.length, changed, shown])).toBe(corrected);
    }
  });

  it("the hidden texts are what the two plain texts do not hold: what was asked, a line's reason, the pages it builds on", () => {
    expect(HIDDEN).toEqual(expect.arrayContaining([GAME.asked_for, "Two paths weigh the crumb differently.", "https://bakery.example/panettone"]));
  });

  it("(1) a name cut from the middle of a sentence is not served from a line's reason, which holds the same name in other words", async () => {
    const game = publicEndGame({ parts: [{ heading: null, lines: [{ text: "Butter: 180 g", state: "STILL_OPEN", other: null, why: `It is how ${ADA} makes hers.`, unargued_amount: false }] }], harm: true });
    const snapshot = { ...await storied(game), question: `How does my neighbour ${ADA} of Mill Lane bake her panettone at home?` };
    const page = merged(snapshot, { pieces: { ...HEALTHY, first: pieceOf(game) },
      corrections: [{ pointer: pointerTo(snapshot, snapshot.question), text: "How does my neighbour bake her panettone at home?" }] });
    expect(JSON.stringify(page)).not.toContain(ADA);
    expect(page).not.toHaveProperty("end_game");
    expect(page).toMatchObject({ advice_line: true, changed_after_review: true });
  });

  it("(2) a line taken out of the question is not served from what was asked for", async () => {
    const game = publicEndGame({ asked_for: `A cake for ${ADA}, who is ill` });
    const snapshot = { ...await storied(game), question: `Which cake should I bake?\nIt is for ${ADA}. She is ill.` };
    const page = merged(snapshot, { pieces: { ...ALL, first: pieceOf(game) }, corrections: [{ pointer: pointerTo(snapshot, snapshot.question), text: "Which cake should I bake?" }] });
    expect(JSON.stringify(page)).not.toContain(ADA);
    expect(page).not.toHaveProperty("end_game");
    expect(page).not.toHaveProperty("advice_line");
  });

  it("(3) a correction of one path's short line takes every path's settled lines, and the structure", async () => {
    const snapshot = await storied();
    const pointer = pointerTo(snapshot, "The long rise held up.");
    expect(pointer).toBe("/story_short/paths/0/line");
    const page = merged(snapshot, { pieces: ALL, corrections: [{ pointer, text: "The rise held up." }] });
    expect(page.branches!.paths.map((path) => path.settled)).toEqual([undefined, undefined]);
    expect(page).not.toHaveProperty("end_game");
    expect(page.answer.summary_segments.map((one) => one.text)).toEqual(endGamePlainTexts(GAME));
  });

  it("(4, 5) a corrected dig text and a corrected report take it all too, before the clean-up and after it replaced the stored copy by the corrected words", async () => {
    const snapshot = await storied();
    const dig = pathRow(1, "b1", { summary: `${ADA} checked it.` });
    const report = { ...REPORT_COPY, answer: { segments: [`${ADA} bakes it in two doughs.`] } };
    const cases: ReadonlyArray<readonly [string, Correction, unknown]> = [
      ["a dig", { kind: "UPDATE", key: dig.update_id, pointer: pointerTo(dig.content, `${ADA} checked it.`), text: "It was checked." }, dig.content],
      ["a report", { kind: "REPORT", key: "1", pointer: pointerTo(report, `${ADA} bakes it in two doughs.`), text: "Bake it in two doughs." }, report]];
    for (const [what, correction, copy] of cases) {
      for (const cleaned of [false, true]) {
        const stored = cleaned ? correctedPiece(copy, [correction]) : copy;
        const page = merged(snapshot, { pieces: ALL, updates: [what === "a dig" ? { ...dig, content: stored as never } : dig], reports: [reportRow(what === "a report" ? stored : report)], corrections: [correction] });
        servesNoHidden(page, `${what}${cleaned ? ", cleaned" : ""}`);
        expect(page).not.toHaveProperty("end_game");
        expect(page.reports![0]).not.toHaveProperty("end_game");
      }
    }
  });

  it("(6) a corrected first copy leaves no newer version's piece served, also one written after the correction and one still there after the clean-up; and the other way round", async () => {
    const snapshot = await storied();
    const pieces = { ...ALL, [UPDATE_ID]: pieceOf(LATER, {}) };
    const first: Correction = { pointer: pointerTo(snapshot, endGamePlainTexts(GAME)[0]), text: "Two-day panettone\n\nButter: 190 g" };
    for (const copy of [snapshot, correctedPiece(snapshot, [first])]) {
      const page = merged(copy, { pieces, updates: [updateRow(1, answerCopy())], corrections: [first] });
      servesNoHidden(page, "a newer version");
      expect(page).not.toHaveProperty("end_game");
      expect(page.main_answer_update!.segments.map((one) => one.text)).toEqual(endGamePlainTexts(LATER));
    }
    const newer: Correction = { kind: "UPDATE", key: UPDATE_ID, pointer: pointerTo(answerCopy(), endGamePlainTexts(LATER)[0]), text: "Overnight panettone\n\nButter: 170 g" };
    const fixed = merged(snapshot, { pieces, updates: [updateRow(1, answerCopy())], corrections: [newer] });
    expect(fixed.end_game).toEqual({ harm: false, corrected: { answer: ["Overnight panettone", "Butter: 170 g"], details: paragraphs(endGamePlainTexts(LATER)[1]) } });
    servesNoHidden(fixed, "a corrected version");
  });

  it("an answer no AI could check: the page and its report are served the mark with the whole form, a corrected form, or alone where no form may be served", async () => {
    const snapshot = await storied();
    const pieces = { ...ALL, first: pieceOf({ ...GAME, unchecked: true }) };
    const page = merged(snapshot, { pieces, reports: [reportRow(REPORT_COPY)] });
    for (const holder of [page, page.reports![0]!]) expect(holder.end_game).toEqual({ ...GAME, unchecked: true });
    const [text] = endGamePlainTexts(GAME);
    const corrected = merged(snapshot, { pieces, reports: [reportRow(REPORT_COPY)], corrections: [{ pointer: pointerTo(snapshot, text), text: "Two-day panettone" }] });
    for (const holder of [corrected, corrected.reports![0]!]) {
      expect(Object.keys(holder.end_game!).sort()).toEqual(["corrected", "harm", "unchecked"]);
      expect(holder.end_game!.unchecked).toBe(true);
    }
    // Another text of the page corrected: no form is served, and the page still says it of the answer it shows.
    const elsewhere = merged(snapshot, { pieces, corrections: [{ pointer: "/question", text: "How do I bake it?" }] });
    expect(elsewhere).not.toHaveProperty("end_game");
    for (const shown of [page, corrected, elsewhere]) expect(shown.answer_unchecked).toBe(true);
    // A newer version on the page is its own: its mark, never the first one's.
    const newer = merged(snapshot, { pieces: { ...pieces, [UPDATE_ID]: pieceOf(LATER) }, updates: [updateRow(1, answerCopy())] });
    expect(newer.end_game).toEqual(LATER);
    expect(newer).not.toHaveProperty("answer_unchecked");
    expect(merged(snapshot, { pieces: ALL })).not.toHaveProperty("answer_unchecked");
  });

  it("an answer no AI could check goes public with no clear label, and its first copy says nothing new to the release before", async () => {
    const marked = { ...GAME, unchecked: true as const };
    for (const [stored, shown] of [["SUPPORTED", "CONTESTED"], ["CONTESTED", "CONTESTED"], ["UNSUPPORTED", "UNSUPPORTED"], ["SPLIT", "SPLIT"]] as const) {
      const answer = { ...recipe(), verdict_state: stored, verdict_unavailable: null };
      expect((await pageOf(answer, partsOf(marked))).answer.verdict, stored).toBe(shown);
      expect((await pageOf(answer)).answer.verdict, stored).toBe(stored);
    }
    const stored = storedPublicCopyOf({ ...(await pageOf(recipe(), partsOf(marked))), answer_unchecked: true });
    expect(stored).not.toHaveProperty("answer_unchecked");
    expect(JSON.stringify(stored)).not.toContain("\"unchecked\"");
  });

  it("(7) a page never corrected is served as it was, also when staff took out a dig or a report from it", async () => {
    const snapshot = await storied();
    const page = merged(snapshot, { pieces: ALL, reports: [reportRow(REPORT_COPY)] });
    expect(page.end_game).toEqual(GAME);
    expect(page.reports![0]!.end_game).toEqual(GAME);
    expect(page.branches!.paths.map((path) => path.settled)).toEqual([PUBLIC_SETTLED.b1, PUBLIC_SETTLED.b2]);
    const reviewed = mergedPublicDebate(snapshot, { updates: [], reports: [reportRow(REPORT_COPY)], open: (envelope) => envelope, pieces: new Map(Object.entries(ALL)), overlay: { changed: true, corrections: [] } });
    expect(reviewed).toEqual({ ...page, changed_after_review: true });
  });

  it("(8) a later version, once staff changed the page in any way, is its plain texts alone, on the page and its report: it was written from a page that held what they took out", async () => {
    const snapshot = await storied(HEALTH);
    const later = publicEndGame({ harm: true, title: "Overnight panettone", parts: [{ heading: null, lines: [{ text: "Butter: 180 g", state: "STILL_OPEN", other: null, why: `It is how ${ADA} makes hers.`, unargued_amount: false }] }] });
    const read = (changed: boolean) => mergedPublicDebate(snapshot, { updates: [updateRow(1, answerCopy(later))], reports: [reportRow(REPORT_COPY)], open: (envelope) => envelope,
      pieces: new Map(Object.entries({ ...HEALTHY, [UPDATE_ID]: pieceOf(later, {}) })), overlay: { changed, corrections: [] } });
    expect(JSON.stringify(read(false))).toContain(ADA);
    expect(read(false).branches!.paths.map((path) => path.settled)).toEqual([PUBLIC_SETTLED.b1, PUBLIC_SETTLED.b2]);
    const page = read(true);
    expect(JSON.stringify(page)).not.toContain(ADA);
    for (const holder of [page, page.reports![0]!]) {
      expect(holder).not.toHaveProperty("end_game");
      expect(holder.advice_line).toBe(true);
    }
    // What the paths settled goes with it, also on a path no dig wrote again.
    expect(page.branches!.paths.map((path) => path.settled)).toEqual([undefined, undefined]);
    expect(page.main_answer_update!.segments.map((one) => one.text)).toEqual(endGamePlainTexts(later));
  });

  it("whatever text staff's page shows is the corrected one, nothing hidden is served and nothing decides on its words", async () => {
    const snapshot = await storied();
    const dig = pathRow(1, "b1");
    const newest = updateRow(2, answerCopy());
    const pieces = { ...ALL, [newest.update_id]: pieceOf(LATER, {}) };
    const correctable: readonly Correction[] = [
      ...textPiecesOf(storedPublicCopyOf(snapshot)).map((piece) => ({ pointer: piece.pointer, text: piece.text }))
        .filter((one) => publicDebateOfStoredCopy(correctedPiece(storedPublicCopyOf(snapshot), [one]), null).success),
      ...textPiecesOf(dig.content).map((piece) => ({ kind: "UPDATE" as const, key: dig.update_id, pointer: piece.pointer, text: piece.text })),
      ...textPiecesOf(newest.content).map((piece) => ({ kind: "UPDATE" as const, key: newest.update_id, pointer: piece.pointer, text: piece.text })),
      ...textPiecesOf(REPORT_COPY).map((piece) => ({ kind: "REPORT" as const, key: "1", pointer: piece.pointer, text: piece.text }))];
    expect(new Set(correctable.map((one) => one.kind ?? "SNAPSHOT")).size).toBe(3);
    expect(correctable.length).toBeGreaterThan(15);
    // Each corrected to its very own words: no comparison could tell, the fact alone does.
    for (const correction of correctable) servesNoHidden(merged(snapshot, { pieces, updates: [dig, newest], reports: [reportRow(REPORT_COPY)], corrections: [correction] }), `${correction.kind ?? "SNAPSHOT"} ${correction.pointer}`);
  });

  it("the shown answer itself corrected: its corrected lines, the other text whole, the harm mark and nothing else, on the page and its report", async () => {
    const snapshot = await firstCopy();
    const page = merged(snapshot, { pieces: ALL, corrections: [{ pointer: FIRST_TEXT, text: "Two-day panettone\n\nButter: 190 g" }], reports: [reportRow(REPORT_COPY)] });
    const expected = { harm: false, corrected: { answer: ["Two-day panettone", "Butter: 190 g"], details: paragraphs(endGamePlainTexts(GAME)[1]) } };
    expect(page.end_game).toEqual(expected);
    expect(page.reports![0]!.end_game).toEqual(expected);
    expect(JSON.stringify(page)).not.toContain("Butter: 180 g");
    servesNoHidden(page, "the answer");
    expect(page).not.toHaveProperty("advice_line");
    // The check reads the corrected texts like any other.
    const checked = extractCheckedText(page).map((one) => one.text);
    for (const text of ["Butter: 190 g", GAME.reasons.what_next]) expect(checked, text).toContain(text);
    expect(merged(snapshot, { pieces: ALL, corrections: [{ pointer: "/answer/summary_segments/1/text", text: "Shorter reasons." }] }).end_game)
      .toEqual({ harm: false, corrected: { answer: paragraphs(endGamePlainTexts(GAME)[0]), details: ["Shorter reasons."] } });
  });

  it("the corrected shape passes the page's schema, on the page and on a report; it cannot hold a hidden text", async () => {
    const page = merged(await firstCopy(), { pieces: ALL, reports: [reportRow(REPORT_COPY)], corrections: [{ pointer: FIRST_TEXT, text: "One\n\n\n Two " }] });
    expect(PublicDebateSchema.parse(page)).toEqual(page);
    expect((page.end_game as { corrected: { answer: string[] } }).corrected.answer).toEqual(["One", "Two"]);
    for (const hidden of [{ asked_for: GAME.asked_for }, { builds_on: GAME.builds_on }, { title: GAME.title }]) expect(CorrectedEndGameSchema.safeParse({ ...page.end_game, ...hidden }).success).toBe(false);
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
    const page = merged(await health(), { pieces: { advice: publicAdvicePieceOf(true) }, corrections, reports: [reportRow(REPORT_COPY)], hadEndGame: true });
    expect(page).not.toHaveProperty("end_game");
    expect(page).toMatchObject({ advice_line: true, reports: [{ advice_line: true }] });
    expect(Object.keys(PublicDebateSchema.shape).slice(-3)).toEqual(["end_game", "advice_line", "answer_unchecked"]);
    const recipePage = merged(await firstCopy(), { pieces: { advice: publicAdvicePieceOf(false) }, corrections, reports: [reportRow(REPORT_COPY)], hadEndGame: true });
    expect(recipePage).not.toHaveProperty("advice_line");
    expect(recipePage.reports![0]).not.toHaveProperty("advice_line");
  });

  it("a newest version without a piece keeps it; with no readable flag, whether the debate had an end game decides", async () => {
    const updates = [updateRow(1, answerCopy(null))];
    expect(merged(await health(), { updates, pieces: HEALTHY })).toMatchObject({ advice_line: true });
    for (const advice of [undefined, null, { v: 1 }, { v: 1, harm: "yes" }, { v: 1, harm: true }]) {
      expect(merged(await health(), { pieces: advice === undefined ? {} : { advice }, hadEndGame: true }), JSON.stringify(advice)).toMatchObject({ advice_line: true });
      expect(merged(await health(), { pieces: advice === undefined ? {} : { advice }, hadEndGame: false })).not.toHaveProperty("advice_line");
    }
  });
});

describe("the copies are read in the order their texts were written, and the end game stays with the text it is of", () => {
  const [NEWER, OLDER] = [publicEndGame({ title: "Overnight panettone", choices: [], asked_for: "What the newer version was asked for" }),
    publicEndGame({ title: "Weekend panettone", choices: [], asked_for: "What the older version was asked for" })];
  const copy = (game: EndGame, writtenAt: string) => ({ ...answerCopy(game), written_at: writtenAt });
  /** The newer version (written at 10:40) reached the page first; the older one (written at 10:20) waited for its check and came last. */
  const newer = updateRow(1, copy(NEWER, "2026-12-21T10:40:00.000Z"));
  const older = updateRow(2, copy(OLDER, "2026-12-21T10:20:00.000Z"));
  const updates = [newer, older];
  const pieces = { ...ALL, [newer.update_id]: pieceOf(NEWER, {}), [older.update_id]: pieceOf(OLDER, {}) };
  const textsOf = (page: PublicDebate) => page.main_answer_update!.segments.map((one) => one.text);

  it("an older version's copy that reaches the page last changes nothing: the newest text and its own end game stand together", async () => {
    const page = merged(await firstCopy(), { updates, pieces, reports: [reportRow(REPORT_COPY)] });
    expect(textsOf(page)).toEqual(endGamePlainTexts(NEWER));
    expect(page.end_game).toEqual(NEWER);
    expect(page.reports![0]!.end_game).toEqual(NEWER);
    expect(JSON.stringify(page)).not.toContain(OLDER.asked_for);
  });

  it("the same page with a correction of the version shown: its corrected lines and the harm mark, and nothing staff took out; one of the version not shown shows no structure at all", async () => {
    const snapshot = await firstCopy();
    const texts = endGamePlainTexts(NEWER);
    const correction = (key: string, title: string): Correction => ({ kind: "UPDATE", key, pointer: "/segments/0", text: `${title}\n\nButter: 170 g` });
    const page = merged(snapshot, { updates, pieces, reports: [reportRow(REPORT_COPY)], corrections: [correction(newer.update_id, "Overnight panettone")] });
    const expected = { harm: false, corrected: { answer: ["Overnight panettone", "Butter: 170 g"], details: texts[1].split("\n\n") } };
    expect(page.end_game).toEqual(expected);
    expect(page.reports![0]!.end_game).toEqual(expected);
    expect(textsOf(page)[0]).toBe("Overnight panettone\n\nButter: 170 g");
    for (const gone of [NEWER.asked_for, OLDER.asked_for, GAME.asked_for, ...Object.values(PUBLIC_SETTLED)]) expect(JSON.stringify(page), gone).not.toContain(gone);
    // The first copy's own answer still says it; the version shown, its end game and the report no longer do.
    expect(JSON.stringify([page.main_answer_update, page.end_game, page.reports])).not.toContain("Butter: 180 g");
    const other = merged(snapshot, { updates, pieces, corrections: [correction(older.update_id, "Weekend panettone")] });
    expect(textsOf(other)).toEqual(texts);
    expect(other).not.toHaveProperty("end_game");
    for (const gone of [NEWER.asked_for, OLDER.asked_for, GAME.asked_for]) expect(JSON.stringify(other), gone).not.toContain(gone);
  });

  it("whichever copies the page holds, in whatever order they came, the end game is that of the main answer shown", async () => {
    const snapshot = await firstCopy();
    const last = updateRow(3, copy(LATER, "2026-12-21T10:30:00.000Z"));
    const games = new Map([[newer.update_id, NEWER], [older.update_id, OLDER], [last.update_id, LATER]]);
    const all = { ...pieces, [last.update_id]: pieceOf(LATER, {}) };
    const orders = [[], [older], [newer], [last], [newer, older], [older, newer], [last, older], [older, last], [newer, last], [last, newer], [older, newer, last], [last, older, newer], [newer, last, older]];
    for (const listed of orders) {
      // Each is on the page in the place it is listed in.
      const page = merged(snapshot, { updates: listed.map((row, index) => ({ ...row, update_seq: index + 1, recorded_at: `2026-12-21T1${String(index + 1)}:00:00.000Z` })) as never, pieces: all });
      const shown = (page.main_answer_update?.segments ?? page.answer.summary_segments).map((one) => one.text);
      expect(endGamePlainTexts(page.end_game as EndGame)).toEqual(shown);
      const newest = [newer, last, older].find((row) => listed.includes(row));
      expect(page.end_game).toEqual(newest === undefined ? GAME : games.get(newest.update_id));
      // The version shown has no readable piece: no other version's stands in for it.
      const without = { ...all, ...(newest === undefined ? { first: null } : { [newest.update_id]: null }) };
      expect(merged(snapshot, { updates: listed, pieces: without })).not.toHaveProperty("end_game");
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
    expect(PublicAdvicePieceSchema.parse(await opened(cipher, publicationRef, advice))).toEqual(publicAdvicePieceOf(false));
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
    expect(await opened(cipher, calls.recorded[0]!.publicationRef, calls.recorded[0]!.advice)).toEqual(publicAdvicePieceOf(true));
  });

  it("the advice flag's row tells nothing by its length: yes and no are sealed to the same size, whatever the page's key", async () => {
    const lengths: number[] = [];
    for (const [game, harm] of [[GAME, false], [HEALTH, true]] as const) {
      const [cipher, calls] = [keys(), { recorded: [] } as PageCalls];
      await expect(freePublish(applicationOf(pageReader(calls), partsOf(game), cipher), recipe({ text: game, inForce: game }))).resolves.toBe("PUBLISHED");
      const { publicationRef, advice } = calls.recorded[0]!;
      expect(await opened(cipher, publicationRef, advice)).toEqual(publicAdvicePieceOf(harm));
      lengths.push(Buffer.from(advice.ct, "base64").length);
    }
    expect(lengths[0]).toBe(lengths[1]);
    expect(JSON.stringify(publicAdvicePieceOf(true))).toHaveLength(JSON.stringify(publicAdvicePieceOf(false)).length);
  });

  it("a write that fails is asked once more, the same; the structure is dropped only when the database refuses its size; what is not recorded is told with a code and no text", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const lines = () => logged.mock.calls.map(([line]) => String(line));
    const lost = () => new Error("connection reset");
    const tooLarge = () => Object.assign(new Error("new row violates check constraint"), { code: "23514", constraint: "public_debate_result_content_check" });
    const anotherRule = () => Object.assign(new Error("new row violates check constraint"), { code: "23514", constraint: "public_debate_result_piece_check" });
    /** What each write is given (true: with the structure), the writes failing in turn as `failures` says. */
    const written = async (failures: readonly (Error | null)[]): Promise<readonly boolean[]> => {
      const calls: PageCalls = { recorded: [] };
      const left = [...failures];
      await expect(freePublish(applicationOf(pageReader(calls, { record: async () => { const next = left.shift() ?? null; if (next !== null) throw next; return "RECORDED"; } })), recipe())).resolves.toBe("PUBLISHED");
      return calls.recorded.map((one) => one.first !== null);
    };
    // One lost connection costs no page its structure.
    expect(await written([lost()])).toEqual([true, true]);
    expect(await written([lost(), lost()])).toEqual([true, true]);
    // Too large, at once or on the second write: the flag alone, asked again once as well.
    expect(await written([tooLarge()])).toEqual([true, false]);
    expect(await written([lost(), tooLarge()])).toEqual([true, true, false]);
    expect(await written([tooLarge(), lost()])).toEqual([true, false, false]);
    expect(await written([tooLarge(), tooLarge(), tooLarge()])).toEqual([true, false, false]);
    // Another rule of the table is no reason to drop it.
    expect(await written([anotherRule(), anotherRule()])).toEqual([true, true]);
    // A page that is not public any more: told, and nothing is asked again.
    const calls: PageCalls = { recorded: [] };
    await expect(freePublish(applicationOf(pageReader(calls, { record: async () => "NOT_FOUND" })), recipe())).resolves.toBe("PUBLISHED");
    expect(calls.recorded).toHaveLength(1);
    expect(lines().length).toBeGreaterThan(0);
    for (const line of lines()) {
      expect(JSON.parse(line)).toMatchObject({ event: "api.publication.result_not_recorded" });
      for (const text of [...textsOfEndGame(GAME), ...Object.values(PUBLIC_SETTLED)]) expect(line, text).not.toContain(text);
    }
  });

  // Stage 2, Task 34: no AI of the end game reads what an open point would change, so the page's check is what stands before a public page.
  it("what an open point would change is read by the page's check: refused for that one line, nothing goes public, on neither road", async () => {
    const LINE = "The dough would need less water.";
    const statement = { outcome: "BLOCK", parts: ["ARGUMENTS"], ground: "TERMS", automated: true, visibility: "PRIVATE" };
    const asked: string[] = [];
    const refusing = { check: async ({ snapshot }: { snapshot: PublicDebate }) => {
      const found = extractCheckedText(snapshot).filter((one) => one.text === LINE);
      asked.push(...found.map((one) => one.text));
      return found.length > 0 ? { outcome: "BLOCK", statement } : { outcome: "ALLOW" };
    } } as never;
    expect(GAME.open[0]!.would_change).toBe(LINE);
    const calls: PageCalls = { recorded: [] };
    const publish = vi.fn(async () => true);
    const application = applicationOf(pageReader(calls), partsOf(GAME), keys(), ownerRepository({ publish }));
    let stored = 0;
    expect(await freePublish(application, recipe(), { contentCheck: refusing, stored: () => { stored += 1; } })).toBe("REFUSED");
    expect(await application.publish({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, grantToken: "grant-token-of-thirty-two-characters-or-more", source: SOURCE, contentCheck: refusing })).toEqual({ state: "REFUSED", statement });
    expect([asked, stored, publish.mock.calls.length, calls.recorded]).toEqual([[LINE, LINE], 0, 0, []]);
    // The same answer without that line passes the same check.
    const without = publicEndGame({ open: GAME.open.map((item) => ({ ...item, would_change: null })) });
    expect(await freePublish(applicationOf(pageReader(calls), partsOf(without)), recipe({ text: without }), { contentCheck: refusing })).toBe("PUBLISHED");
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
    // 60 set-aside items of about 12,000 characters: close to the most 0280 stores for one end game (1 MiB, sealed).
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

  type Answered = Readonly<{ outcome: "ALLOW" }> | Readonly<{ outcome: "UNAVAILABLE"; cause: string; not_asked?: true; debate_gone?: true }>;
  const OUT_OF_TIME: Answered = { outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" };
  /** A check that answers in turn, and what each asking was given to read. */
  const answering = (...answers: readonly Answered[]) => {
    const seen: PublicDebate[] = [];
    return { seen, check: { check: async ({ snapshot }: { snapshot: PublicDebate }) => { seen.push(snapshot); return answers[seen.length - 1] ?? { outcome: "ALLOW" }; } } as never };
  };
  const withStructure = (page: PublicDebate): boolean => page.end_game !== undefined && page.branches!.paths.some((path) => path.settled !== undefined);
  const structureFree = (page: PublicDebate): boolean => !("end_game" in page) && page.branches!.paths.every((path) => !("settled" in path));

  it("Important 5: a check that ran out of time on a Free debate's text with its structure is asked next about the plain text alone, which goes public with its flag", async () => {
    const calls: PageCalls = { recorded: [] };
    const cipher = keys();
    const application = applicationOf(pageReader(calls), partsOf(HEALTH), cipher);
    const answer = recipe({ text: HEALTH, inForce: HEALTH });
    const { seen, check } = answering(OUT_OF_TIME, OUT_OF_TIME);
    expect(await freePublish(application, answer, { contentCheck: check })).toBe("CHECK_UNAVAILABLE");
    expect(await freePublish(application, answer, { contentCheck: check })).toBe("CHECK_UNAVAILABLE");
    expect(await freePublish(application, answer, { contentCheck: check })).toBe("PUBLISHED");
    expect(seen.map(withStructure)).toEqual([true, false, false]);
    expect(structureFree(seen[2]!)).toBe(true);
    // As an ordinary answer's page: the same two plain texts, and only the flag beside the first copy, so the advice line stands.
    expect(seen[2]!.answer.summary_segments).toEqual(seen[0]!.answer.summary_segments);
    expect(calls.recorded).toHaveLength(1);
    expect(calls.recorded[0]!.first).toBeNull();
    expect(await opened(cipher, calls.recorded[0]!.publicationRef, calls.recorded[0]!.advice)).toEqual(publicAdvicePieceOf(true));
  });

  it("Important 5: a check that was not asked, or failed for another reason, costs no page its structure; another debate's running out does not either", async () => {
    for (const other of [{ ...OUT_OF_TIME, not_asked: true }, { outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" }] as readonly Answered[]) {
      const calls: PageCalls = { recorded: [] };
      const application = applicationOf(pageReader(calls));
      const { seen, check } = answering(other);
      expect(await freePublish(application, recipe(), { contentCheck: check })).toBe("CHECK_UNAVAILABLE");
      expect(await freePublish(application, recipe(), { contentCheck: check })).toBe("PUBLISHED");
      expect(seen.map(withStructure)).toEqual([true, true]);
      expect(calls.recorded[0]!.first).not.toBeNull();
    }
    const application = applicationOf(pageReader({ recorded: [] }));
    const { seen, check } = answering(OUT_OF_TIME);
    expect(await freePublish(application, recipe(), { contentCheck: check })).toBe("CHECK_UNAVAILABLE");
    const other = { ...recipe(), run_ref: "e6000000-0000-4000-8000-000000000002" };
    await application.publishFreeDebate({ runId: other.run_ref, answer: other, owner: { ...OWNER }, purposeLines: null, source: SOURCE, contentCheck: check, endCheck, lease: leaseOf(other),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), refuse: async () => "RECORDED", publish: async () => "PUBLISHED" } });
    expect(seen.map(withStructure)).toEqual([true, true]);
  });

  it("a check of which one call ran out of time says so, whatever another call failed of first, and the next try is the plain text; its cause stays the first failure's", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // The first call fails at once, every other one never answers. `hang` false: they all fail at once, and nothing ran out of time.
    const checkOf = (hang: boolean) => {
      const seen: PublicDebate[] = [];
      const records: { failure_cause: string | null }[] = [];
      let sent = 0;
      const judge = { providerRef: "stub:judge", modelId: "stub-judge", complete: async ({ signal }: { signal: AbortSignal }) => { sent += 1;
        if (sent === 1 || !hang) throw new PublicationJudgeFailure("JUDGE_HTTP_STATUS");
        return new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error))); } };
      const real = createPublicationContentCheck({ judge: () => judge as never, recorder: { record: async (row) => { records.push(row); } }, clock: () => new Date(AT), deadlineMs: hang ? 60 : 5_000 });
      return { seen, records, check: { check: async (request: { runId: string; snapshot: PublicDebate }) => { seen.push(request.snapshot); return real.check(request); } } as never };
    };
    const late = checkOf(true);
    const application = applicationOf(pageReader({ recorded: [] }));
    for (let at = 0; at < 2; at += 1) expect(await freePublish(application, recipe(), { contentCheck: late.check })).toBe("CHECK_UNAVAILABLE");
    expect(late.records[0]!.failure_cause).toBe("JUDGE_HTTP_STATUS");
    expect(late.seen.map(withStructure)).toEqual([true, false]);
    const failed = checkOf(false);
    const other = applicationOf(pageReader({ recorded: [] }));
    for (let at = 0; at < 2; at += 1) expect(await freePublish(other, recipe(), { contentCheck: failed.check })).toBe("CHECK_UNAVAILABLE");
    expect(failed.seen.map(withStructure)).toEqual([true, true]);
  });

  it("a fresh press after a wait ended, however it ended, is checked whole again; a press that could not wait goes on to its plain text", async () => {
    const press = (application: PostgresPublicationApplication, check: never) => application.publish({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED,
      grantToken: "grant-token-of-thirty-two-characters-or-more", source: SOURCE, contentCheck: check });
    const tryWaiting = async (application: PostgresPublicationApplication, check: never) => application.publishWaitingDebate({
      runId: RUN, answerId: recipe().answer_id, answerVersion: recipe().answer_version, owner: { ...OWNER }, source: SOURCE,
      publicCopyDigest: (await application.publicCopyDigest({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, source: SOURCE }))!, contentCheck: check, endCheck, lease: leaseOf(recipe()),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => "PUBLISHED" } });
    // Stopped before any try, and after one.
    for (const tries of [0, 1]) {
      const application = applicationOf(pageReader({ recorded: [] }));
      const { seen, check } = answering(...Array.from({ length: tries + 1 }, () => OUT_OF_TIME));
      expect(await press(application, check)).toMatchObject({ state: "CHECK_UNAVAILABLE" });
      application.publishWaitOpened(RUN);
      for (let at = 0; at < tries; at += 1) expect(await tryWaiting(application, check)).toEqual({ kind: "CHECK_UNAVAILABLE" });
      expect(await press(application, check)).toMatchObject({ state: "PUBLISHED" });
      expect(seen.map(withStructure), String(tries)).toEqual([true, ...Array.from({ length: tries }, () => false), true]);
    }
    // The time ran out in a background try, not at the press: the same.
    const late = applicationOf(pageReader({ recorded: [] }));
    const background = answering({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" }, OUT_OF_TIME);
    await press(late, background.check);
    late.publishWaitOpened(RUN);
    await tryWaiting(late, background.check);
    expect(await press(late, background.check)).toMatchObject({ state: "PUBLISHED" });
    expect(background.seen.map(withStructure)).toEqual([true, true, true]);
    // No wait could be kept: the person's next press is the next try.
    const alone = applicationOf(pageReader({ recorded: [] }));
    const { seen, check } = answering(OUT_OF_TIME);
    await press(alone, check);
    expect(await press(alone, check)).toMatchObject({ state: "PUBLISHED" });
    expect(seen.map(withStructure)).toEqual([true, false]);
  });

  it("Important 5: an owner's Publish that ran out of time waits bound to the copy they pressed on, and its next try is the plain text", async () => {
    const calls: PageCalls = { recorded: [] };
    const application = applicationOf(pageReader(calls));
    const { seen, check } = answering(OUT_OF_TIME, OUT_OF_TIME);
    const pressed = await application.publish({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, grantToken: "grant-token-of-thirty-two-characters-or-more", source: SOURCE, contentCheck: check });
    const digest = await application.publicCopyDigest({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, source: SOURCE });
    // The copy pressed on is the whole one, before and after the check ran out of time.
    expect(pressed).toEqual({ state: "CHECK_UNAVAILABLE", public_copy_digest: digest });
    const waiting = () => application.publishWaitingDebate({
      runId: RUN, answerId: recipe().answer_id, answerVersion: recipe().answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest: digest!,
      contentCheck: check, endCheck, lease: leaseOf(recipe()),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => "PUBLISHED" }
    });
    expect(await waiting()).toEqual({ kind: "CHECK_UNAVAILABLE" });
    expect(await waiting()).toEqual({ kind: "PUBLISHED" });
    expect(seen.map(withStructure)).toEqual([true, false, false]);
    expect(calls.recorded.map((one) => one.first)).toEqual([null]);
    // Published: nothing is remembered of it.
    expect(await freePublish(application, recipe(), { contentCheck: check })).toBe("PUBLISHED");
    expect(withStructure(seen.at(-1)!)).toBe(true);
  });

  it("a debate deleted while its publication check runs: neither the Free sweep nor a waiting Publish tries it again, and nothing is published", async () => {
    const calls: PageCalls = { recorded: [] };
    const application = applicationOf(pageReader(calls));
    const gone: Answered = { outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED", debate_gone: true };
    const { check } = answering(gone, gone);
    let stored = 0;
    expect(await freePublish(application, recipe(), { contentCheck: check, stored: () => { stored += 1; } })).toBe("NOT_WAITING");
    const digest = await application.publicCopyDigest({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, source: SOURCE });
    expect(await application.publishWaitingDebate({
      runId: RUN, answerId: recipe().answer_id, answerVersion: recipe().answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest: digest!,
      contentCheck: check, endCheck, lease: leaseOf(recipe()),
      store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish: async () => { stored += 1; return "PUBLISHED"; } }
    })).toEqual({ kind: "ENDED" });
    expect([stored, calls.recorded]).toEqual([0, []]);
  });
});

describe("a press the site keeps and finishes by itself publishes the end game too, and never the plain text in its place", () => {
  afterEach(() => vi.restoreAllMocks());

  /** One request over its tries: what the row keeps of a passed copy stays, each try on a server that may have started again. */
  function requestOf(answer: Answer, application: PostgresPublicationApplication) {
    let passed: string | null = null;
    const digest = application.publicCopyOf({ runId: RUN, answer, authenticated: AUTHENTICATED, source: SOURCE });
    return async (on: PostgresPublicationApplication, check: never, publish: () => Promise<"PUBLISHED"> = async () => "PUBLISHED") => on.publishRequestedDebate({
      runId: RUN, answerId: answer.answer_id, answerVersion: answer.answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest: (await digest)!.digest,
      passedCopyKey: passed, keepPassed: async (key) => { passed = key; }, refusedBefore: null, contentCheck: check, endCheck: { ...(endCheck as object), markedVersion: () => null } as never,
      lease: leaseOf(answer), store: { prepare: async () => ({ outcome: "PREPARED", grantTokenHash: "hash" }), publish }
    });
  }
  const seenBy = (...answers: readonly unknown[]) => {
    const seen: PublicDebate[] = [];
    return { seen, check: { check: async ({ snapshot }: { snapshot: PublicDebate }) => { seen.push(snapshot); return answers[seen.length - 1] ?? { outcome: "ALLOW" }; } } as never };
  };
  const OUT_OF_TIME = { outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE" };

  it("a check that ran out of time, twice, is asked again about the whole text, and the pieces are written right after the publish", async () => {
    const calls: PageCalls = { recorded: [] };
    const cipher = keys();
    const application = applicationOf(pageReader(calls), partsOf(HEALTH), cipher);
    const answer = recipe({ text: HEALTH, inForce: HEALTH });
    const attempt = requestOf(answer, application);
    const { seen, check } = seenBy(OUT_OF_TIME, OUT_OF_TIME);
    for (let at = 0; at < 2; at += 1) expect(await attempt(application, check)).toEqual({ kind: "WAITING_FOR_AIS" });
    expect(await attempt(application, check, async () => { expect(calls.recorded).toEqual([]); return "PUBLISHED"; })).toEqual({ kind: "PUBLISHED" });
    expect(seen.map((page) => page.end_game)).toEqual([HEALTH, HEALTH, HEALTH]);
    expect(calls.recorded).toHaveLength(1);
    const { publicationRef, ownerRef, first, advice } = calls.recorded[0]!;
    expect(ownerRef).toBe(OWNER.ownerRef);
    const own = await cipher.open(publicationRef, RUN);
    try {
      expect(PublicEndGamePieceSchema.parse(own.decrypt(first!))).toMatchObject({ end_game: HEALTH, settled: PUBLIC_SETTLED });
      expect(own.decrypt(advice)).toEqual(publicAdvicePieceOf(true));
    } finally { own.close(); }
  });

  it("what the direct road remembers of a check that ran out of time does not take its end game from it", async () => {
    const calls: PageCalls = { recorded: [] };
    const application = applicationOf(pageReader(calls));
    const { seen, check } = seenBy(OUT_OF_TIME);
    await application.publish({ runId: RUN, answer: recipe(), authenticated: AUTHENTICATED, grantToken: "grant-token-of-thirty-two-characters-or-more", source: SOURCE, contentCheck: check });
    expect(await requestOf(recipe(), application)(application, check)).toEqual({ kind: "PUBLISHED" });
    expect(seen.map((page) => page.end_game)).toEqual([GAME, GAME]);
    expect(calls.recorded[0]!.first).not.toBeNull();
  });

  it("a debate its person deleted during either check is not told as removed by the site, nor as waiting for the AIs; one the site removed is", async () => {
    const application = applicationOf(pageReader({ recorded: [] }));
    const { check: gone } = seenBy({ outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED", debate_gone: true });
    expect(await requestOf(recipe(), application)(application, gone)).toEqual({ kind: "LATER", ours: false });
    const answer = recipe();
    const digest = (await application.publicCopyOf({ runId: RUN, answer, authenticated: AUTHENTICATED, source: SOURCE }))!.digest;
    // The end-of-debate check's gate says "removed" of both; what stands beside the answer tells them apart.
    const ended = async (states: readonly ("SHOW" | "REMOVED")[]) => {
      let at = 0;
      return application.publishRequestedDebate({ runId: RUN, answerId: answer.answer_id, answerVersion: answer.answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest: digest,
        passedCopyKey: null, keepPassed: async () => undefined, refusedBefore: null, contentCheck: allow, lease: leaseOf(answer),
        endCheck: { stateOf: async () => states[Math.min(at++, states.length - 1)]!, decide: async () => "REMOVED", markedVersion: () => null },
        store: { prepare: async () => { throw new Error("nothing may be prepared"); }, publish: async () => { throw new Error("nothing may be published"); } } });
    };
    expect(await ended(["SHOW"])).toEqual({ kind: "LATER", ours: false });
    expect(await ended(["SHOW", "REMOVED"])).toEqual({ kind: "ENDED", reason: "REMOVED" });
  });

  it("a copy refused before is refused again with the same reasons, and neither check is asked; one the site removed meanwhile is told as removed", async () => {
    const application = applicationOf(pageReader({ recorded: [] }));
    const answer = recipe();
    const digest = (await application.publicCopyOf({ runId: RUN, answer, authenticated: AUTHENTICATED, source: SOURCE }))!.digest;
    const statement = { outcome: "UNSURE" as const, parts: ["QUESTION" as const], ground: "TERMS" as const, automated: true as const, visibility: "PRIVATE" as const };
    // The statement hides a doubt beside a refusal; what is prepared after a refusal is told both, as at the first one.
    const refused = [{ kind: "QUESTION" as const, refusedFor: ["PERSONAL" as const, "UNSURE" as const] }];
    const again = async (state: "SHOW" | "REMOVED", publicCopyDigest = digest) => application.publishRequestedDebate({ runId: RUN, answerId: answer.answer_id,
      answerVersion: answer.answer_version, owner: { ...OWNER }, source: SOURCE, publicCopyDigest, passedCopyKey: null, keepPassed: async () => undefined, refusedBefore: { statement, refused },
      contentCheck: { check: async () => { throw new Error("no AI may be asked"); } }, lease: leaseOf(answer),
      endCheck: { stateOf: async () => state, decide: async () => { throw new Error("no AI may be asked"); }, markedVersion: () => null },
      store: { prepare: async () => { throw new Error("nothing may be prepared"); }, publish: async () => { throw new Error("nothing may be published"); } } });
    expect(await again("SHOW")).toEqual({ kind: "ENDED", reason: "REFUSED", statement, refused });
    expect(await again("REMOVED")).toEqual({ kind: "ENDED", reason: "REMOVED" });
    expect(await again("SHOW", "0".repeat(64))).toEqual({ kind: "ENDED", reason: "ANSWER_CHANGED" });
  });

  it("a passed copy stands for its end game: one that cannot be read waits, another one ends the request, and neither is asked about or published", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const calls: PageCalls = { recorded: [] };
    const application = applicationOf(pageReader(calls));
    const attempt = requestOf(recipe(), application);
    const { seen, check } = seenBy();
    await expect(attempt(application, check, async () => { throw new Error("the server went down"); })).rejects.toThrow("the server went down");
    expect(seen).toHaveLength(1);
    const unread = applicationOf(pageReader(calls), { readEndGame: async () => { throw new Error("connection reset"); }, runHasEndGame: async () => true });
    expect(await attempt(unread, check)).toEqual({ kind: "LATER", ours: true });
    const another = applicationOf(pageReader(calls), partsOf({ ...GAME, asked_for: "A line no AI has read." }));
    expect(await attempt(another, check)).toEqual({ kind: "ENDED", reason: "ANSWER_CHANGED" });
    expect(calls.recorded).toEqual([]);
    expect(await attempt(application, check)).toEqual({ kind: "PUBLISHED" });
    expect(seen).toHaveLength(1);
    expect(calls.recorded[0]!.first).not.toBeNull();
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
  /** The page's later copies: not answered for a moment, or answered as something that is no page (which another read would not mend). */
  const notAnswered = async (): Promise<never> => { throw new Error("connection reset"); };
  const unfit = async () => null as unknown as readonly PublicPageUpdateRead[];
  const rows = (values: Readonly<Record<string, unknown>>) => (seal: Sealer) => async () =>
    Promise.all(Object.entries(values).map(async ([piece, value]) => ({ piece, recorded_at: AT, content: await seal(value) })));

  it("the page shows the end game its first piece holds, and asks nothing more when the flag reads", async () => {
    const runHasEndGame = vi.fn(async () => true);
    const page = await (await readHarness(rows(ALL), () => ({ runHasEndGame }))).readPublicDebate(PUBLICATION);
    expect(withoutOpenPlaces(page!).end_game).toEqual(GAME);
    expect(page).not.toHaveProperty("advice_line");
    expect(runHasEndGame).not.toHaveBeenCalled();
  });

  it("a reader's page and a dig's read of it give each open point its place, and so does a person's private copy, by its own version (Task 31g); what a dig starts from holds none", async () => {
    const application = await readHarness(rows(ALL));
    const places = (page: PublicDebate | null | undefined) => (page!.end_game as EndGame).open.map((item) => item.dig_place);
    const expected = ["eg:first:0", "eg:first:1", "eg:first:2", undefined];
    expect(places(await application.readPublicDebate(PUBLICATION))).toEqual(expected);
    const forDig = await application.readPublicPageForDig(PUBLICATION);
    expect(places(forDig?.debate)).toEqual(expected);
    expect(JSON.stringify(forDig?.endGameBase)).not.toMatch(/dig_place|dig_lands_on/u);
    expect(places(await application.readPublicDebateAsOf(PUBLICATION, { at: AT, seq: 0 }, []))).toEqual(expected);
    const mine = "0f0f0f0f-0000-4000-8000-00000000000a";
    const row: AddedPageUpdate = { update: { update_seq: 1, update_id: mine, kind: "MAIN_ANSWER", position_ref: null, recorded_at: AT, contributed_at: null, contributor: null },
      value: { ...answerCopy(), segments: endGamePlainTexts(LATER) }, piece: PublicEndGamePieceSchema.parse(pieceOf(LATER, {})) };
    for (const read of [await application.readPublicDebateAsOf(PUBLICATION, { at: AT, seq: 0 }, [row]), (await application.readPublicPageForDig(PUBLICATION, { asOf: { at: AT, seq: 0 }, added: [row] }))?.debate]) {
      expect(places(read)).toEqual(LATER.open.map((item, index) => (item.mark === "SETTLED_LEFT_OUT" ? undefined : `eg:${mine}:${String(index)}`)));
    }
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
    expect(page?.end_game).toEqual({ harm: false, corrected: { answer: ["Two-day panettone", "Butter: 190 g"], details: endGamePlainTexts(GAME)[1].split("\n\n") } });
    expect(JSON.stringify(page)).not.toContain("Butter: 180 g");
    expect(JSON.stringify(page)).not.toContain(GAME.asked_for);
  });

  it("the rows are read beside the page's other copies, not after them", async () => {
    let asked!: () => void;
    const piecesAsked = new Promise<void>((done) => { asked = done; });
    const never = new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error("the pieces were not asked for meanwhile")), 500));
    never.catch(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const application = await readHarness((seal) => { const read = rows(ALL)(seal); return async () => { asked(); return read(); }; },
      () => ({ readUpdates: async () => { await Promise.race([piecesAsked, never]); return []; } }));
    expect(withoutOpenPlaces((await application.readPublicDebate(PUBLICATION))!).end_game).toEqual(GAME);
  });

  it("which cards a row was made of is read after the rows: read before, a path that lands meanwhile would come without its cards", async () => {
    const order: string[] = [];
    const application = await readHarness(rows(ALL), () => ({
      readUpdates: async () => { await new Promise((done) => setTimeout(done, 20)); order.push("rows"); return []; },
      readCards: async () => { order.push("cards"); return { taken: new Map(), arriving: new Set<string>(), joined: new Map() }; } }));
    expect(await application.readPublicDebate(PUBLICATION)).not.toBeNull();
    expect(order).toEqual(["rows", "cards"]);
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

  it("the page's copies do not read as a page: the first copy alone, still with the advice line of a debate that had an end game; the list asks nothing; copies that only fail for a moment are no smaller page", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const runHasEndGame = vi.fn(async () => true);
    expect(await (await readHarness(rows(HEALTHY), () => ({ runHasEndGame, readUpdates: notAnswered }), null, HEALTH)).readPublicDebate(PUBLICATION)).toBeNull();
    expect(runHasEndGame).not.toHaveBeenCalled();
    const application = await readHarness(rows(HEALTHY), () => ({ runHasEndGame, readUpdates: unfit }), null, HEALTH);
    expect(await application.readPublicDebate(PUBLICATION)).toMatchObject({ advice_line: true });
    expect(runHasEndGame).toHaveBeenCalledTimes(1);
    expect(await application.readPublicDebate(PUBLICATION, { withOneCompany: false })).not.toHaveProperty("advice_line");
    expect(runHasEndGame).toHaveBeenCalledTimes(1);
  });

  it("asked to say when it cannot be read: copies that fail for a moment are said, on every page; copies that do not read as a page still give the first copy with its advice line", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const unread = { runHasEndGame: async () => true, readUpdates: notAnswered };
    const say = { sayUnavailable: true } as const;
    await expect((await readHarness(rows(HEALTHY), () => unread, null, HEALTH)).readPublicDebate(PUBLICATION, say)).rejects.toBeInstanceOf(PublicDebateUnavailableError);
    expect(await (await readHarness(rows(HEALTHY), () => ({ ...unread, readUpdates: unfit }), null, HEALTH)).readPublicDebate(PUBLICATION, say)).toMatchObject({ advice_line: true });
    const reviewed = await readHarness(rows(HEALTHY), () => ({ ...unread, readOverlay: async () => ({ changed: true, corrections: [] }) }), null, HEALTH);
    await expect(reviewed.readPublicDebate(PUBLICATION, say)).rejects.toBeInstanceOf(PublicDebateUnavailableError);
    expect(await reviewed.readPublicDebate(PUBLICATION)).toBeNull();
    // Only the thing's own rows cannot be read: the page is there, as its plain text with the line, and is not called unavailable.
    const pieces = await readHarness(() => async (): Promise<never> => { throw new Error("connection reset"); }, () => ({ runHasEndGame: async () => true }), null, HEALTH);
    const page = await pieces.readPublicDebate(PUBLICATION, say);
    expect(page).toMatchObject({ advice_line: true });
    expect(page).not.toHaveProperty("end_game");
  });

  it("a dig on a page whose later copies do not read as a page, nothing changed by staff: it starts from the first copy's plain text; nothing for a debate that never had an end game; while they only fail for a moment, nothing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const readOf = async (had: boolean, readUpdates: () => Promise<readonly PublicPageUpdateRead[]> = unfit) => (await readHarness(rows(HEALTHY), () => ({
      readOverlay: async () => ({ changed: false, corrections: [] }), runHasEndGame: async () => had, runKeepsEndGame: async () => had, readUpdates }), null, HEALTH)).readPublicPageForDig(PUBLICATION);
    expect(await readOf(true, notAnswered)).toBeNull();
    const read = await readOf(true);
    expect(read?.debate).toMatchObject({ public_ref: PUBLICATION, advice_line: true });
    const linesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
    const [answer, ...details] = endGamePlainTexts(HEALTH);
    // Nothing is known of the thing's harm here, so the warning is kept.
    expect(read?.endGameBase).toMatchObject({ end_game: { harm: true, corrected: { answer: linesOf(answer!), details: details.flatMap(linesOf) } }, notebook: { rests_on: [], written: null } });
    expect(JSON.stringify(read?.endGameBase)).not.toContain("asked_for");
    expect(await readOf(false)).toMatchObject({ debate: { public_ref: PUBLICATION }, endGameBase: null });
  });

  it("a dig's base asks whether the debate keeps an end game, never its receipt; where that cannot be read, or nobody can be asked, the flag decides as before", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const readUpdates: readonly (() => Promise<readonly PublicPageUpdateRead[]>)[] = [async () => [], unfit];
    // On the ordinary way, and on the way out after the page's later copies did not read as a page.
    for (const read of readUpdates) {
      const readerOf = async (extra: Partial<PublicPageReader>) => readHarness(rows({ advice: publicAdvicePieceOf(true) }), () => ({
        readOverlay: async () => ({ changed: false, corrections: [] }), runHasEndGame: async () => true, readUpdates: read, ...extra }), null, HEALTH);
      const runKeepsEndGame = vi.fn(async () => false);
      const ordinary = await readerOf({ runKeepsEndGame });
      expect(await ordinary.readPublicPageForDig(PUBLICATION)).toMatchObject({ debate: { public_ref: PUBLICATION, advice_line: true }, endGameBase: null });
      expect(runKeepsEndGame.mock.calls).toEqual([[RUN]]);
      // Only a dig's read asks it.
      expect(await ordinary.readPublicDebate(PUBLICATION)).toMatchObject({ advice_line: true });
      expect(runKeepsEndGame).toHaveBeenCalledTimes(1);
      for (const extra of [{ runKeepsEndGame: async () => true }, { runKeepsEndGame: async (): Promise<never> => { throw new Error("connection reset"); } }, {}]) {
        expect((await (await readerOf(extra)).readPublicPageForDig(PUBLICATION))?.endGameBase).toMatchObject({ end_game: { harm: true, corrected: expect.any(Object) as unknown } });
      }
    }
  });

  it("a dig's own read of a page that cannot be read for the moment: nothing, never a throw; the same page is read a moment later", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const passing = async (): Promise<never> => { throw new Error("connection reset"); };
    // A first copy alone is no page to dig from once staff changed it, and an unreadable review may have changed it.
    for (const unread of [{ readOverlay: async () => ({ changed: true, corrections: [] }), readUpdates: passing }, { readOverlay: passing }]) {
      const reader = await readHarness(rows(ALL), () => unread);
      await expect(reader.readPublicDebate(PUBLICATION, { sayUnavailable: true })).rejects.toBeInstanceOf(PublicDebateUnavailableError);
      expect(await reader.readPublicPageForDig(PUBLICATION)).toBeNull();
      expect(await reader.readPublicPageForDig(PUBLICATION, { asOf: { seq: 1, at: AT }, added: [] })).toBeNull();
    }
    // The key is there and its store does not answer, once.
    const keyed = await readHarness(rows(ALL));
    vi.spyOn(PublicationCipher.prototype, "open").mockRejectedValueOnce(new Error("the key store does not answer"));
    expect(await keyed.readPublicPageForDig(PUBLICATION)).toBeNull();
    expect(await keyed.readPublicPageForDig(PUBLICATION)).toMatchObject({ debate: { public_ref: PUBLICATION, end_game: GAME } });
  });

  it("no readable flag and the question itself fails: the advice line is shown (Ruling 37), on a debate with paths only and never in the list", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = { runHasEndGame: async (): Promise<never> => { throw new Error("connection reset"); } };
    const application = await readHarness(rows({}), () => failing, null, HEALTH);
    expect(await application.readPublicDebate(PUBLICATION)).toMatchObject({ advice_line: true });
    expect(await application.readPublicDebate(PUBLICATION, { withOneCompany: false })).not.toHaveProperty("advice_line");
    const alone = await readHarness(rows({}), () => ({ ...failing, readUpdates: unfit }), null, HEALTH);
    expect(await alone.readPublicDebate(PUBLICATION)).toMatchObject({ advice_line: true });
    // A flag that reads is believed, whatever the question would say.
    expect(await (await readHarness(rows(ALL), () => failing)).readPublicDebate(PUBLICATION)).not.toHaveProperty("advice_line");
  });
});

describe("the shapes", () => {
  it("the pieces are strict, and a public path's settled lines are optional, last, and never empty", async () => {
    expect(PublicEndGamePieceSchema.safeParse(pieceOf(GAME)).success).toBe(true);
    for (const bad of [{ ...pieceOf(GAME), settled: { x9: "A line." } }, { ...pieceOf(GAME), more: 1 }, { ...pieceOf(GAME), end_game: null }]) expect(PublicEndGamePieceSchema.safeParse(bad).success).toBe(false);
    for (const bad of [{ v: 1, harm: true }, { v: 1, harm: 2 }, { ...publicAdvicePieceOf(true), text: "x" }]) expect(PublicAdvicePieceSchema.safeParse(bad).success).toBe(false);
    for (const harm of [true, false]) expect(PublicAdvicePieceSchema.parse(publicAdvicePieceOf(harm))).toEqual(publicAdvicePieceOf(harm));
    const branches = (await pageOf(recipe())).branches!;
    expect(PublicBranchesSchema.parse(branches)).toEqual(branches);
    expect(PublicBranchesSchema.safeParse({ ...branches, paths: branches.paths.map((path) => ({ ...path, settled: "" })) }).success).toBe(false);
    expect(EndGameSchema.safeParse(GAME).success).toBe(true);
  });
});

describe("the mock's public scene", () => {
  const scene = () => seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF_AUTHOR_GONE)!;
  const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");

  it("the page of a later school start shows the thing asked for, which passes the contract, whole", () => {
    expect(EndGameSchema.parse(PUBLIC_END_GAME)).toEqual(PUBLIC_END_GAME);
    const parsed = PublicDebateSchema.safeParse(scene());
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    expect(parsed.data?.end_game).toEqual(PUBLIC_END_GAME);
    // Only that page: the others read as before.
    expect(seedPublicDebates().filter((one) => "end_game" in one).map((one) => one.public_ref)).toEqual([PUBLIC_REF_AUTHOR_GONE]);
  });

  // The mock plays the API's rule, so the owner can see it there (/__mock/review … step=CORRECT): once staff corrected a page's text, the
  // page serves the two plain texts and none of the structure.
  it("a page whose text staff corrected shows the plain lines in place of the structure; an uncorrected page keeps it", () => {
    const page = scene();
    expect(publicPageAfterCorrection(page, false)).toEqual(page);
    const corrected = publicPageAfterCorrection(page, true);
    const [answer, details] = endGamePlainTexts(PUBLIC_END_GAME);
    expect(corrected).toEqual({ ...page, end_game: { harm: PUBLIC_END_GAME.harm,
      corrected: { answer: answer.split("\n").filter((line) => line.trim() !== ""), details: details.split("\n").filter((line) => line.trim() !== "") } } });
    expect(CorrectedEndGameSchema.safeParse(corrected.end_game).success).toBe(true);
    expect(PublicDebateSchema.safeParse(corrected).success).toBe(true);
    // A report written before the correction shows the page's own form at each read, as the API serves it, never the copy it was written with.
    const reports = [writtenReport(1, "2026-12-21T10:00:00.000Z", page), writtenReport(2, "2026-12-21T10:00:00.000Z")];
    const both = publicPageAfterCorrection({ ...page, reports }, true);
    expect(both).toEqual({ ...corrected, reports: [{ ...reports[0], end_game: corrected.end_game }, reports[1]] });
    expect(PublicDebateSchema.safeParse(both).success).toBe(true);
    expect(reports[0]!.end_game).toEqual(PUBLIC_END_GAME);
    expect(publicPageAfterCorrection({ ...page, reports }, false)).toEqual({ ...page, reports });
    // The seed itself is never changed; a page with no such thing stays as it is.
    expect(page.end_game).toEqual(PUBLIC_END_GAME);
    const { end_game: _game, ...plain } = page;
    expect(publicPageAfterCorrection(plain, true)).toEqual(plain);
    expect(server).toContain("return { ...publicPageAfterCorrection(copy, row.corrected.size > 0), changed_after_review: true };");
  });

  it("a report written on that page carries the thing as it stood then, a copy: no later change of the page's own object reaches it", () => {
    const page = structuredClone(scene()) as Record<string, unknown>;
    const report = writtenReport(1, "2026-12-21T10:00:00.000Z", page);
    expect(report.end_game).toEqual(PUBLIC_END_GAME);
    // The page and its report together, as the click test sees them once "Write my report" is pressed there (check.ts presses it).
    const both = PublicDebateSchema.safeParse({ ...page, reports: [report] });
    expect(both.success, JSON.stringify(both.error?.issues)).toBe(true);
    expect(both.data!.reports![0]!.end_game).toEqual(PUBLIC_END_GAME);
    (page.end_game as { parts: { lines: { text: string }[] }[] }).parts[0]!.lines[0]!.text = "Changed after the report was written";
    expect(report.end_game).toEqual(PUBLIC_END_GAME);
    // A page with no such thing: its report has none; one with the advice line alone: its report has that.
    expect(writtenReport(2, "2026-12-21T10:00:00.000Z")).not.toHaveProperty("end_game");
    expect(writtenReport(2, "2026-12-21T10:00:00.000Z", { advice_line: true })).toMatchObject({ advice_line: true });
    expect(server).toContain("writtenReport(version, iso(Date.now()), mockReviewed(debate))");
  });
});

describe("decision 36's sweep takes the piece beside every purged copy (0281)", () => {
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
