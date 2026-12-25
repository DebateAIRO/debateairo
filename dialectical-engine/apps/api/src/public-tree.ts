import { createHash } from "node:crypto";
import { readRunReceiptOneCompany } from "./web-researched.js";
import { versionsCheckedElsewhere } from "./one-company-tree.js";
import {
  DIG_LEVEL_MAX, FREE_DIG_PICKS_MAX, isPublicAddedPathRef, publicAddedPathPlaceOf, publicAddedPathRefOf, fitsPublicMaterialText, PUBLIC_OPEN_POINT_PLACE, InvestigationReportAnswerSchema, InvestigationReportPathSchema, InvestigationReportSourceSchema, InvestigationReportStorySchema, PublicDebateSchema,
  PublicDigSourceSchema, PublicMaterialSchema, PublicReportVersionSchema, WEB_CONTRACT_LIMITS, publicDigCheckedPoints, type PublicDigCheckedPoint, type AnswerContribution, StoryFateSchema, cutQuoteAtWordEdge, type AskParent, type DigPick, type PublicContribution, type PublicDebate, type PublicDebatePage, type PublicBranches, type PublicDigParent, type PublicMainAnswer, type PublicMaterial,
  LINKED_PUBLIC_CARDS_MAX, LINKED_PUBLIC_CARDS_OFFERED, OwnerPublicChangesSchema, type OwnerPublicChanges, type PublicDigRefusalCause, type PublicDigSource, type PublicMaterialPath, type PublicMaterialPoint, type PublicReportVersion, type ReadingLevel, type StoryFate,
  DIG_RESULT_LIMITS, DigResultFields, DugCardSchema, OpenNowItemSchema, openNowOf, openPointPathOf, type DigResult, type DigResultBasis, type DigStillOpen, type DugCard,
  type OpenNow, DIG_CHECK_LIMITS, PublicDigTextEditSchema, type PublicDigTextEdit,
  CorrectedEndGameSchema, PublicAdvicePieceSchema, PublicEndGameBaseSchema, PublicEndGamePieceSchema, endGamePlainTexts, publicNotebookOf, type CorrectedEndGame, type EndGame, type PageEndGame,
  type Notebook, type PublicEndGameBase, type PublicEndGamePiece, PathSettlesSchema, SettledItemsSchema, endGamePlaceOf, parseEndGamePlace, settledItemsOf, type EndGamePlace, type PathSettles, type SettledItem
} from "@debateai/contract";
import type { CryptoEnvelope, PreparedPublicationCipher } from "@debateai/crypto";
import {
  DIG_PICK_CARRIER, PATH_UPDATE_CARRIER, PostgresDigAttemptRunnerRepository, type PostgresDigCheckRunnerRepository, PostgresPublicTreeRunnerRepository, PUBLIC_MATERIAL_CARRIER, PUBLIC_REPORT_CARRIER, PUBLIC_REPORT_CARRIER_MARK, crossAccount, type StartRunInput, decryptContentForRun, encryptAttestedContentForRun, withRunContentLease, type Pool,
  type PostgresPublicDebateRepository, type PostgresPublicDebateRunnerRepository, type PostgresPublicPageRepository, type PostgresPublicTreeRepository, type PublicCardTaken, type PublicCardsRead, type PublicPageMark, type PublicPageOwed, type PublicPageUpdateRead,
  type PublicReportCopyRead, type PublicReportOutcomeRead, type WebSealed
} from "@debateai/db";
import { exhaustive, parseReleaseKey } from "@debateai/kernel";
import { isFromShown, isOnOwnPage, locatorSourcesOf, publicOpenPointPlaceOf, saysNothing } from "@debateai/serve";
import type { PoolClient } from "pg";
import { digAnchorOf, digPathIndexOf, digPicksOnOnePath, namesOpenPoint, openTextsOf, type DigPathIndex, type DigPickAuthor, type OpenPoint } from "./dig-admission.js";
import { PUBLIC_DIG_UNMATCHED_SUGGESTION, type PublicDigPickKept } from "./question-check/typed-texts.js";
import { ranOutOfTime, type PublicationCheckRecorder, type PublicationCheckResult, type PublicationContentCheck } from "./publication-check/check.js";
import { digCallsOf, pageCountsCopyOf, pageCountsIn, pageTotalsOf, type PageCounts, type StoredPageCounts } from "./public-page-counts.js";

/**
 * THE PUBLIC TREE, THE API'S HALF (plan 2026-10-31-r22-owner-changes decisions 13, 16, 22; migration 0147). The API holds the publication's key and the runner does not, so three things are
 * here:
 *  - THE COPY: what a stranger's AI work may read is the page, `publicMaterialOf`, sealed again under the dig's (or the report's carrier's) own run key. Nothing else ever reaches them.
 *  - THE ADMISSION: a dig names a page (`public_ref`) and, under a contribution, its public reference (`dig_ref`), never a run id. A debate that is not public is the closed 404, whatever is guessed.
 *  - THE PAGE'S SWEEP: a contribution the one check allowed (0250) is copied under the publication's key, and so is whatever the climb and the main answer wrote, each after the
 *    publication check (HS-S02), unless nothing new came into the dig (0250's NOTHING_NEW: copied unchecked and recorded so) and the text was written on what the page showed. A contribution the check before 0250 passed goes
 *    through the publication check on the very strings that would go public first, as before. A text the publication check refuses never reaches the page: the older text stands.
 * `readPublicDebate` serves the first snapshot with these copies merged in (`mergedPublicDebate`); the snapshot itself never changes.
 */

/** A PATH update as the page keeps it, under the publication's key. */
export type PublicPathCopy = Readonly<{
  v: 1; line: string; summary: string; fate: StoryFate; what_changed: readonly string[]; own_rewrite: boolean; written_at: string; on_ref: string | null;
  dig_paths: readonly Readonly<{ position_ref: string; line: string; fate: StoryFate; points: readonly string[]; sources?: readonly PublicDigSource[] }>[];
  /**
   * Each dig path's checked points the page may draw (`publicDigCheckedPoints`: a place and the code of the listed page its locator names),
   * by the path's reference; a path with none is left out. Kept apart from `dig_paths`, whose entries the page parses strictly, so a release
   * that does not know the marks reads the copy as before. Absent: none, or a copy written before the marks were kept.
   */
  dig_checked?: readonly Readonly<{ position_ref: string; points: readonly PublicDigCheckedPoint[] }>[];
  /**
   * Its dig's counts for the page's totals line (./public-page-counts.ts `pageCountsCopyOf`), and the first debate's own searches kept
   * beside them, where the release before, which reads `counts_ref` strictly, never looks. Absent on a copy written before copies carried them.
   */
  counts_ref?: StoredPageCounts;
  first_searches?: number;
  /**
   * Written on a dig's own rewrite on an added path's reference (a card under the main question). Never read: a copy an older release
   * swept has no such mark, so the page works out which copy adds a path from the row itself (`mergedPublicDebate`).
   */
  added_path?: true;
  /**
   * What the dig gave back, on a dig's own rewrite whose sealed text carries it (path-rewrite.writer.v4): the result word code decided,
   * what it settled, the narrower point it left open. The page reads a copy member by member (`mergedPublicDebate`), so a release that
   * does not know them reads the copy as before.
   */
  result?: DigResult;
  basis?: DigResultBasis;
  settled?: string;
  still_open?: DigStillOpen;
  /** The end game, stage 2: what the rewrite settled for the thing the person asked for, item by item; absent on one written without items. */
  settled_items?: readonly SettledItem[];
  /**
   * On a level above a dig written in items: what it did not take and why, or its one line that nothing was settled (`textsNotShownOf`). The
   * page never shows them; they stand here because a later dig there goes on from that row, so the page's check reads them first. A dig's own
   * rewrite has none: its own check read them before it was allowed.
   */
  not_shown?: readonly string[];
  /**
   * 0250: on a dig's own rewrite, the texts its owner's version changed (`editedOfRow`). The page reads a copy member by member, so a
   * release that does not know it reads the copy as before.
   */
  edited?: readonly PublicDigTextEdit[];
  /**
   * Migration 0260: on a dig's own rewrite whose sealed text says it was served with no check (its second AI never asked). Kept in the copy
   * itself, unlike a report's marks, because the page reads a path copy member by member: a release that does not know it reads the copy as
   * before. Absent: checked, or a copy written before the mark.
   */
  not_checked?: true;
  /**
   * The dig this copy came from ran on the AIs of one company (its own receipt's `one_company` member, read when the copy is written). The
   * page reads a copy member by member, so a release that does not know it reads the copy as before. Absent: a dig of several companies,
   * or a copy written before the mark (no one-company debate existed then).
   */
  one_company?: true;
  /**
   * How many cards the dig put together, when several: after its person's account is deleted the page's read no longer gives
   * which cards; their rows stay, with no owner.
   * A release that does not know it reads the copy as before.
   */
  joined_count?: number;
}>;
/**
 * A main-answer version as the page keeps it; `moved`, what moved in the answer because of the dig (absent on one written before). Its end
 * game is no member: it is kept beside the copy, in a piece of its own (0281).
 * `one_company`, the dig that wrote it ran on one company (as on a path's copy); `other_company_checked`, beside it: another company's AI checked it.
 */
export type PublicAnswerCopy = Readonly<{ v: 1; segments: readonly string[]; written_at: string; counts_ref?: StoredPageCounts; first_searches?: number; moved?: string;
  one_company?: true; other_company_checked?: true }>;

/** 0250: a copy's marks of the texts its owner's version changed, each kept only when it reads as the contract's. */
function editedOfCopy(value: Readonly<Record<string, unknown>>): Readonly<{ edited?: readonly PublicDigTextEdit[] }> {
  if (!Array.isArray(value.edited)) return {};
  const edited = value.edited.flatMap((mark: unknown) => { const parsed = PublicDigTextEditSchema.safeParse(mark); return parsed.success ? [parsed.data] : []; })
    .slice(0, DIG_CHECK_LIMITS.textsMax);
  return edited.length === 0 ? {} : { edited };
}

/** What a sealed text or copy says the dig gave back: each member kept only when it reads as the contract's. */
export function digResultOfValue(value: Readonly<Record<string, unknown>>): Readonly<{ result?: DigResult; basis?: DigResultBasis; settled?: string; still_open?: DigStillOpen }> {
  const result = DigResultFields.result.safeParse(value.result);
  const basis = DigResultFields.basis.safeParse(value.basis);
  const settled = DigResultFields.settled.safeParse(value.settled);
  const stillOpen = DigResultFields.still_open.safeParse(value.still_open);
  return Object.freeze({ ...(result.success && result.data !== undefined ? { result: result.data } : {}),
    ...(result.success && result.data !== undefined && basis.success && basis.data !== undefined ? { basis: basis.data } : {}),
    ...(settled.success && settled.data !== undefined ? { settled: settled.data } : {}),
    ...(stillOpen.success && stillOpen.data !== undefined ? { still_open: stillOpen.data } : {}) });
}
/**
 * A copy's dig paths as the page serves them: each with its checked points (`dig_checked`) the page may draw, by the same rule the copy was
 * made with (`publicDigCheckedPoints`). A copy written before the marks were kept, or a path with none, serves no `checked`.
 */
function digPathsWithMarks(copy: Readonly<Record<string, unknown>>): unknown {
  if (!Array.isArray(copy.dig_paths)) return copy.dig_paths ?? [];
  const marks = Array.isArray(copy.dig_checked) ? copy.dig_checked : [];
  const basis = copy.own_rewrite === true ? digResultOfValue(copy).basis : undefined;
  return copy.dig_paths.map((path: unknown) => {
    if (!isRecord(path) || !Array.isArray(path.points)) return path;
    const mark: unknown = marks.find((entry: unknown) => isRecord(entry) && entry.position_ref === path.position_ref);
    const sources = Array.isArray(path.sources) ? path.sources.flatMap((source: unknown) => {
      const parsed = PublicDigSourceSchema.safeParse(source);
      return parsed.success ? [parsed.data] : [];
    }) : [];
    const checked = publicDigCheckedPoints({ points: path.points, sources, checked: isRecord(mark) && Array.isArray(mark.points) ? mark.points : [] }, basis);
    return checked.length === 0 ? path : { ...path, checked };
  });
}

/** What moved, as a version or its copy says it, when it reads as one sentence the page may show; else none. */
const movedOf = (value: Readonly<Record<string, unknown>>): string | undefined =>
  typeof value.moved === "string" && value.moved.trim() !== "" && Array.from(value.moved.trim()).length <= DIG_RESULT_LIMITS.movedMaxChars ? value.moved.trim() : undefined;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const dayOf = (at: string): string => new Date(at).toISOString().slice(0, 10);

/** Decision 33: what a review changed. A correction replaces one string of one piece; the piece itself never changes. `piece_key`: the page's own name for it. */
export type PublicReviewOverlay = Readonly<{ changed: boolean; corrections: readonly Readonly<{ piece_kind: "SNAPSHOT" | "UPDATE" | "REPORT"; piece_key: string; pointer: string; content: CryptoEnvelope }>[] }>;

/** Keys that hold words a person reads. An id, a code, a date, a model or a level (Task 75d's `reading_level`) is no piece of text. */
const NOT_TEXT = /(_ref|_refs|_id|_ids|_at|_on|_sha256|^v$|^kind$|state|fate|relation|outcome|verdict|language|confidence|band|lineage|model|provider|contract|version|mode|target|lane|^reading_level$)/iu;
/**
 * Keys that hold words though NOT_TEXT's endings would shut them out: `builds_on`, the end game's web pages, whose names, sites and links
 * the page shows. Asked first, by the whole name. The end game's `why_this_version` stays out: its text is read as the opening of the answer's
 * second plain text.
 */
const TEXT_KEYS: ReadonlySet<string> = new Set(["builds_on"]);
/** What a person reads in a path's `outcome`: its line, its summary and what changed in it. The rest of it is codes, numbers and trust. */
function outcomeTextOf(outcome: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const text = isRecord(outcome.text) ? { text: { line: outcome.text.line, summary: outcome.text.summary } } : {};
  return { ...text, ...(Array.isArray(outcome.what_changed) ? { what_changed: outcome.what_changed.map((change) => typeof change === "string" ? change : null) } : {}) };
}
/** Every string a person reads in a piece, by its pointer. Only these can be corrected. */
export function textPiecesOf(value: unknown, at = ""): readonly Readonly<{ pointer: string; text: string }>[] {
  if (typeof value === "string") return at === "" ? [] : [{ pointer: at, text: value }];
  if (Array.isArray(value)) return value.flatMap((item, index) => textPiecesOf(item, `${at}/${String(index)}`));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, item]) => key === "outcome" && isRecord(item) ? textPiecesOf(outcomeTextOf(item), `${at}/${key}`)
    : (!TEXT_KEYS.has(key) && NOT_TEXT.test(key)) || !/^[A-Za-z0-9_]{1,64}$/u.test(key) ? [] : textPiecesOf(item, `${at}/${key}`));
}
/** The piece with its corrections. A pointer that no longer lands on a string is an error: the caller fails shut. */
export function correctedPiece<T>(value: T, corrections: readonly Readonly<{ pointer: string; text: string }>[]): T {
  if (corrections.length === 0) return value;
  const copy = structuredClone(value) as unknown;
  for (const { pointer, text } of corrections) {
    const steps = pointer.split("/").slice(1);
    let at: unknown = copy;
    for (const step of steps.slice(0, -1)) at = isRecord(at) || Array.isArray(at) ? (at as Record<string, unknown>)[step] : undefined;
    const last = steps.at(-1)!;
    if ((!isRecord(at) && !Array.isArray(at)) || typeof (at as Record<string, unknown>)[last] !== "string") throw new Error("PUBLIC_REVIEW_POINTER_LOST");
    (at as Record<string, unknown>)[last] = text;
  }
  return copy as T;
}

/** What the page shows in place of the first author's pseudonym once their account is gone; the page says it in its own language (`author_name_gone`). */
const AUTHOR_GONE = "a contributor";

/**
 * What is stored for a public debate: the debate without its first author's name. The name is read from the account at each read
 * (`publicDebateOfStoredCopy`), as a contribution's and a report's are, so erasing the account leaves no name in any stored copy.
 * Nor its end game, what its paths settled for it, or the advice line: the release before parses this copy strictly, so they go in rows of
 * their own beside it (migration 0281) and the page merges them in (`mergedPublicPage`'s `pieces`).
 */
export function storedPublicCopyOf(debate: PublicDebate): Omit<PublicDebate, "author_pseudonym" | "author_name_gone" | "end_game" | "advice_line" | "answer_unchecked"> {
  const { author_pseudonym: _name, author_name_gone: _gone, end_game: _endGame, advice_line: _advice, answer_unchecked: _unchecked, ...stored } = debate;
  return stored.branches === undefined ? stored : { ...stored, branches: branchesSettledBy(stored.branches, () => ({})) };
}
/** The page's paths, each with what `settledOf` says it settled, as its text and item by item, last; none where it says nothing. */
function branchesSettledBy(branches: PublicBranches, settledOf: (pathId: string) => Readonly<{ settled?: string | undefined; items?: readonly SettledItem[] | undefined }>): PublicBranches {
  return { ...branches, paths: branches.paths.map(({ settled: _settled, settled_items: _items, ...path }) => {
    const { settled, items } = settledOf(path.path_id);
    return { ...path, ...(settled === undefined ? {} : { settled }), ...(items === undefined ? {} : { settled_items: items }) };
  }) };
}

/** An end game without the marks of its lines a dig changed. */
const withoutChanged = (endGame: EndGame): EndGame =>
  ({ ...endGame, parts: endGame.parts.map((part) => ({ ...part, lines: part.lines.map(({ changed: _changed, ...line }) => line) })) });
/** An open point without the place a reader's dig starts from: only a read of the page says it (`withOpenPlaces`), and nothing keeps it. */
const withoutPlace = <T extends PageEndGame["open"][number]>({ dig_place: _place, dig_lands_on: _lands, ...item }: T): Omit<T, "dig_place" | "dig_lands_on"> => item;
/**
 * An end game as it is sent out to anyone but its owner's own page: without which lines a dig changed, and without where a dig of its owner's
 * starts (an open point's `dig`). `unchecked` and `shortened` stay, and one staff corrected is served as it is. The one function for it, called
 * wherever an end game leaves: the public page and its reports (`servedEndGameOf`), the debate as it is published and as staff review it
 * (./publications.ts), and a debate's reports (./investigation-report.ts).
 */
export function publicEndGameOf(endGame: EndGame): EndGame;
export function publicEndGameOf(endGame: EndGame | CorrectedEndGame): EndGame | CorrectedEndGame;
export function publicEndGameOf(endGame: EndGame | CorrectedEndGame): EndGame | CorrectedEndGame {
  return "corrected" in endGame ? endGame : { ...withoutChanged(endGame), open: endGame.open.map(({ dig: _dig, ...item }) => withoutPlace(item)) };
}
/**
 * A later version's piece as it is kept beside a page's copy or a person's private copy. Of an open point's `dig` its entry and its path stay
 * (names, no text), for a later dig there to find the point by, never whose side it is on. Not which lines a dig changed, not how the answer was
 * written, and of a page's example not where it was read (`extract` names a run).
 */
export function versionPieceFrom(endGame: EndGame, notebook: Notebook): PublicEndGamePiece {
  return { v: 1, end_game: { ...withoutChanged(endGame), open: endGame.open.map((item) => (item.dig === undefined ? withoutPlace(item)
    : { ...withoutPlace(item), dig: { ref: item.dig.ref, path_id: item.dig.path_id } })) }, settled: {},
    notebook: { ...notebook, written: null, entries: notebook.entries.map(({ extract: _extract, ...entry }) => entry) } };
}

/**
 * The page with, on each open point of its answer a dig can start from, the place such a dig names and the path it lands on: the path the point
 * belongs to (`stored`, the piece's own end game, whose list the page's is), or for one of no path the path a dig on it adds, or has added.
 * None on a point the debate settled, on one whose path the page does not show, or on words no dig's copy can hold: a dig there is refused.
 */
function withOpenPlaces(debate: PublicDebate, version: string, stored: EndGame): PublicDebatePage {
  const endGame = debate.end_game;
  if (endGame === undefined || "corrected" in endGame) return debate;
  const shown = new Set((publicPathIndexOf(debate, null) ?? []).map((path) => path.pathId));
  return { ...debate, end_game: { ...endGame, open: endGame.open.map((item, index) => {
    if (item.mark === "SETTLED_LEFT_OUT" || !fitsPublicMaterialText(item.text)) return item;
    const pathId = stored.open[index]?.dig?.path_id ?? null;
    const landsOn = pathId ?? publicAddedPathRefOf(publicOpenPointPlaceOf(item.text));
    return landsOn === null || (pathId !== null && !shown.has(pathId)) ? item : { ...item, dig_place: endGamePlaceOf({ version, index }), dig_lands_on: landsOn };
  }) } };
}
/** The page without those places, for a page that does not say it knows open points (contract web.ts `READS_OPEN_POINTS_QUERY`). */
export function withoutOpenPlaces(debate: PublicDebatePage): PublicDebate {
  const endGame = debate.end_game;
  return endGame === undefined || "corrected" in endGame ? debate : { ...debate, end_game: { ...endGame, open: endGame.open.map(withoutPlace) } };
}

/**
 * The debate a stored copy reads as: the copy with its first author's name as the account holds it now, or "a contributor" when
 * the account is gone (`author` null). A copy stored before the name stopped being sealed still holds one; it is never read.
 */
export function publicDebateOfStoredCopy(stored: unknown, author: string | null) {
  const { author_name_gone: _gone, ...copy } = isRecord(stored) ? stored : {};
  return PublicDebateSchema.safeParse({ ...copy, author_pseudonym: author ?? AUTHOR_GONE, ...(author === null ? { author_name_gone: true } : {}) });
}

/**
 * A row put on top of the page after its own copies, already opened and in a page copy's shape (`pathCopyOf`, `publicAnswerCopyOf`): a row
 * of the person's own private copy of the debate, read only in their own request. Never sealed under the publication's key, never stored.
 */
export type AddedPageUpdate = Readonly<{ update: Omit<PublicPageUpdateRead, "content">; value: unknown;
  /** Only on a main-answer version: its end game and notebook in the shape a page's own piece has, served by the page's rules and no other. */
  piece?: PublicEndGamePiece }>;

/**
 * The page's copies, each opened, in the order their texts were WRITTEN (`written_at`, the database's own time of the version the copy was
 * made from), which is not always the order they reached the page (`update_seq`): a copy whose check could not run waits, and a newer one
 * passes it. Two of the same moment keep the order they reached the page, which is the order the sweep read them in, oldest first. A copy
 * that names no time counts from when it reached the page.
 */
export function inWrittenOrder<T extends Readonly<{ update: Pick<PublicPageUpdateRead, "update_seq" | "recorded_at">; opened: unknown }>>(copies: readonly T[]): readonly T[] {
  const writtenAt = ({ update, opened }: T): number => {
    const at = isRecord(opened) && typeof opened.written_at === "string" ? Date.parse(opened.written_at) : Number.NaN;
    return Number.isFinite(at) ? at : Date.parse(update.recorded_at);
  };
  return copies.map((copy) => ({ copy, at: writtenAt(copy) })).sort((a, b) => a.at - b.at || a.copy.update.update_seq - b.copy.update.update_seq).map(({ copy }) => copy);
}

/**
 * The page as it reads now: the first snapshot, then each copy in the order it was written (`inWrittenOrder`), each with its corrections, so
 * a path and the main answer read at their newest written text among the copies given. A copy a review took off is not among them
 * (0150's read leaves it out). A copy that does not open is left out, whatever it was.
 */
export function mergedPublicDebate(firstSnapshot: PublicDebate, input: MergedPublicPageInput): PublicDebate {
  return mergedPublicPage(firstSnapshot, input).debate;
}

type MergedPublicPageInput = Readonly<{
  updates: readonly PublicPageUpdateRead[]; reports: readonly PublicReportCopyRead[]; overlay?: PublicReviewOverlay; open: (envelope: CryptoEnvelope) => unknown;
  /** Rows read after the page's own copies, as they are (no correction names them). Absent: the page alone, as every public read is. */
  added?: readonly AddedPageUpdate[];
  /**
   * Migration 0206: the outcome the runner recorded for each report the page shows. A report's stored copy keeps no reservation (its shape is
   * the one the release before reads strictly), so its `state` comes from here, at read time: READY_WITH_RESERVATION draws the reservation line
   * on the report page and its PDF. A report with none here reads as the copy says (no line). Nothing of it is written into a copy.
   * Migrations 0259 and 0260: the same row also says whether the report's story and its answer were served not checked
   * (`story_not_checked`, `answer_not_checked`), which the page and its PDF then say; a row without them says nothing of them.
   */
  reportOutcomes?: readonly PublicReportOutcomeRead[];
  /** Migration 0297: by the row's reference, the cards of the dig that wrote it, where they were several, the one that names its path first. */
  joinedCards?: ReadonlyMap<string, readonly string[]>;
  /**
   * Migration 0281: the pieces beside the page's copies, opened, each by its name: "first" (the end game of the first copy's text, with what
   * its paths settled), "advice" (whether the page carries the advice line) and a later version's end game under that version's public
   * reference. One that does not read as the contract's is none.
   */
  pieces?: ReadonlyMap<string, unknown>;
  /** Whether the page's first debate had an end game: only where `pieces` holds no readable "advice", it decides the advice line. */
  hadEndGame?: boolean;
  /**
   * Only for the read a dig starts from: work out `endGameBase` too. `hadEndGame`: whether the first debate keeps an end game, where its first
   * piece does not say so. The advice flag alone says only that it asked for a thing, which may have got an ordinary answer. Nothing known is
   * false here (the runner then refuses to write over an answer it cannot read).
   */
  forDig?: Readonly<{ hadEndGame: boolean }>;
  /** Say of each open point of the answer where a dig on it starts (`withOpenPlaces`). Absent: nothing is said of it. */
  openPlaces?: true;
}>;

/** The page a read gives, with what a dig starts from when the read is a dig's. */
export type PublicPageRead = Readonly<{ debate: PublicDebate; severalCompanyDigShown: boolean; endGameBase?: PublicEndGameBase | null }>;
/** The page as a dig's material is built from it: `endGameBase` null when its first debate had no end game. */
export type PublicPageForDig = Readonly<{ debate: PublicDebate; endGameBase: PublicEndGameBase | null }>;

/* ----------------------------------------------------------------- the end game on the page (stage 1, Task 13) */

/** The version of the answer the page shows: its piece's name, its two texts as they were written, and as the page serves them. */
type ShownAnswer = Readonly<{ piece: string; written: readonly string[]; served: readonly string[]; corrected: boolean }>;
/** The first copy's answer texts, and an update's: the pointers a correction of the answer itself names. */
const FIRST_ANSWER_TEXT = /^\/answer\/summary_segments\/[0-9]+\/text$/u;
const UPDATE_ANSWER_TEXT = /^\/segments\/[0-9]+$/u;
const sameTexts = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((text, at) => text === b[at]);
const stringsIn = (value: unknown): readonly string[] => typeof value === "string" ? [value]
  : typeof value === "object" && value !== null ? Object.values(value).flatMap(stringsIn) : [];

/** The stored structure of the text the page shows, only when its two plain texts are the texts that were written; null otherwise. */
function structureOfText(piece: unknown, shown: ShownAnswer): EndGame | null {
  const parsed = PublicEndGamePieceSchema.safeParse(piece);
  return parsed.success && sameTexts(endGamePlainTexts(parsed.data.end_game), shown.written) ? parsed.data.end_game : null;
}

/**
 * Whether staff changed the page so that its plain texts alone may be served (`servedEndGameOf` says why): something was corrected, or the page
 * was changed (`changed`: also a dig taken off, a report hidden) and it shows a version after the first. `shown`: "first", or an update's id.
 */
export function publicPageCorrected(page: Readonly<{ corrections: readonly unknown[]; changed: boolean; shown: string }>): boolean {
  return page.corrections.length > 0 || (page.changed && page.shown !== "first");
}

/**
 * The structure of the answer the page shows, as the page may serve it. A version's structure is served only under its own text: its two
 * plain texts are the texts that were written, else it is none.
 *
 * ONCE STAFF CHANGED THE PAGE (`plainOnly`) no text of the end game that staff's page does not show is served. A structure holds such texts
 * (what was asked for, a line's reason, the pages it builds on), so none is served:
 *  - after any correction (of the question, an answer, a path's text, a dig's or a report), whichever version's it is and whenever it was
 *    written;
 *  - for a version after the first, after any change. Three actions of staff count as one (the overlay's `changed`, 0150): a correction, a
 *    dig taken out, a report hidden. Hiding the page and showing it again (HIDE, REPUBLISH) alone do not. The version was written from a
 *    page that may have held what staff took out, also when they read its plain texts and put it back. The first copy is older than every
 *    public dig, so a removal alone leaves its structure.
 * What decides is that the change was made, never a comparison of words: the clean-up after six months puts the corrected words in the stored
 * copy (0151), while each place's newest correction and the review's log stay for good. Where the shown answer itself was corrected, its two
 * texts as corrected are served, cut into their lines, with the harm mark and the one of an answer no AI could check.
 * Older than the end game, and as they were: staff's page does not show `story_short.confidence` or the short codes (`NOT_TEXT` above), and
 * a visitor still reads them.
 */
function servedEndGameOf(piece: unknown, shown: ShownAnswer, plainOnly: boolean): EndGame | CorrectedEndGame | null {
  const endGame = structureOfText(piece, shown);
  if (endGame === null) return null;
  if (!plainOnly) return publicEndGameOf(endGame);
  if (!shown.corrected) return null;
  const [answer, details] = shown.served.map((text) => text.split(/\n{2,}/u).map((line) => line.trim()).filter((line) => line !== ""));
  const served = CorrectedEndGameSchema.safeParse({ harm: endGame.harm, corrected: { answer, details },
    ...(endGame.unchecked === true ? { unchecked: true as const } : {}) });
  return served.success ? served.data : null;
}

const plainLinesOf = (text: string): readonly string[] => text.split(/\n{2,}/u).map((line) => line.trim()).filter((line) => line !== "");

/**
 * What a dig starts from when the page holds no structure it may hand on: the two plain texts of the answer the page shows, cut into their
 * lines, with the harm mark, and the page's own notebook built from the page as it reads now. Only what the page serves goes into either.
 */
function plainEndGameBaseOf(debate: PublicDebate, harm: boolean): PublicEndGameBase | null {
  const [answer = "", ...details] = (debate.main_answer_update?.segments ?? debate.answer.summary_segments).map((segment) => segment.text);
  const endGame: CorrectedEndGame = { harm, corrected: { answer: [...plainLinesOf(answer)], details: details.flatMap((text) => plainLinesOf(text)) } };
  const served = debate.end_game;
  const paths = debate.branches?.paths ?? [];
  const settled = Object.fromEntries(paths.flatMap((path) => (path.settled === undefined ? [] : [[path.path_id, path.settled]])));
  const items = Object.fromEntries(paths.flatMap((path) => (path.settled_items === undefined ? [] : [[path.path_id, path.settled_items]])));
  const base = PublicEndGameBaseSchema.safeParse({ end_game: endGame, notebook: publicNotebookOf(debate, served === undefined || "corrected" in served ? endGame : served, settled, items) });
  return base.success ? base.data : null;
}

/** An end game whose open points carry no `dig` that names a path and no entry. */
const withoutBarePaths = (endGame: EndGame): EndGame => ({ ...endGame, open: endGame.open.map((item) => {
  if (item.dig === undefined || item.dig.ref !== null) return item;
  const { dig: _dig, ...rest } = item;
  return rest;
}) });

/**
 * What a dig on this page writes the whole answer again from (`PublicEndGameBaseSchema`); null when its first debate had no end game. The
 * structure and the notebook stored beside the version the page shows, while staff changed nothing. Which entries a line rests on, and how
 * the answer was written, are left out of the notebook: the check before publishing reads neither. Once staff changed the page nothing stored
 * is handed on (`servedEndGameOf` says why), and neither is a piece that is gone, does not read or is not of the text shown: the plain texts.
 * The first version's open points go without a `dig` that names no entry of the notebook, only the path the page keeps for its own read: a dig's
 * copy says the path of its own point (`open_point`), and stage 1's runner, which can serve beside this one or after it, refuses the whole copy
 * for that member.
 * `rewrittenAt`: when each rewritten path's shown text was written, for `page_items`; their items are the page's own (none once staff changed it).
 */
function endGameBaseOf(debate: PublicDebate, input: Readonly<{ shown: ShownAnswer; piece: unknown; advice: boolean | null; changed: boolean; hadEndGame: boolean;
  rewrittenAt: ReadonlyMap<string, string | null> }>): PublicEndGameBase | null {
  if (!input.hadEndGame) return null;
  const itemsShown = new Map<string, readonly SettledItem[] | undefined>((debate.branches?.paths ?? []).map((path) => [path.path_id, path.settled_items]));
  const pageItems = Object.fromEntries([...input.rewrittenAt].flatMap(([ref, at]) => (at === null ? [] : [[ref, { written_at: at, items: itemsShown.get(ref) ?? null }]])));
  const withItems = (base: PublicEndGameBase | null): PublicEndGameBase | null => (base === null || Object.keys(pageItems).length === 0 ? base : { ...base, page_items: pageItems });
  const parsed = PublicEndGamePieceSchema.safeParse(input.piece);
  const piece = parsed.success && sameTexts(endGamePlainTexts(parsed.data.end_game), input.shown.written) ? parsed.data : null;
  return withItems(piece !== null && !input.changed ? { end_game: input.shown.piece === "first" ? withoutBarePaths(piece.end_game) : piece.end_game,
    notebook: { ...piece.notebook, rests_on: [], written: null } }
    : plainEndGameBaseOf(debate, piece?.end_game.harm ?? input.advice ?? true));
}

/** How many cards a path's copy says its dig put together; undefined for one card, or a number the contract does not carry. */
function joinedCountOf(copy: Readonly<Record<string, unknown>>): number | undefined {
  const count = PublicDebateSchema.shape.contributions.unwrap().element.shape.joined_count.safeParse(copy.joined_count);
  return count.success ? count.data : undefined;
}

/** The places of the cards a dig put together into the path at `positionRef`, as the contract carries them; undefined when it was on one card. */
function joinedPlacesOf(positionRef: string, cards: readonly string[] | undefined): string[] | undefined {
  const places = cards?.[0] === positionRef ? cards.flatMap((ref) => publicAddedPathPlaceOf(ref) ?? []) : [];
  return PublicDebateSchema.shape.contributions.unwrap().element.shape.joined_cards.safeParse(places).success ? places : undefined;
}

/**
 * The page as it reads now (`mergedPublicDebate`), and whether it shows a copy of a dig that ran on several companies
 * (`severalCompanyDigShown`: a shown copy without the `one_company` mark). A first debate on one company is shown as one company only
 * while it shows none (the owner's rule for later digs, "drop the notes": ./publications.ts). `endGameBase`: only when asked for (`forDig`),
 * what a dig on it writes the whole answer again from; never a member of the page.
 */
export function mergedPublicPage(firstSnapshot: PublicDebate, input: MergedPublicPageInput): PublicPageRead {
  let severalCompanyDigShown = false;
  const opened = (input.overlay?.corrections ?? []).map((correction) => {
    const text = input.open(correction.content);
    if (!isRecord(text) || typeof text.text !== "string") throw new Error("PUBLIC_REVIEW_CORRECTION_UNREAD");
    return { kind: correction.piece_kind, key: correction.piece_key, pointer: correction.pointer, text: text.text };
  });
  const correctionsOf = (kind: "SNAPSHOT" | "UPDATE" | "REPORT", key: string | null) => opened.filter((correction) => correction.kind === kind && (key === null || correction.key === key));
  const snapshot = PublicDebateSchema.parse(correctedPiece(firstSnapshot, correctionsOf("SNAPSHOT", null)));
  const contributions: PublicContribution[] = [];
  let main: PublicMainAnswer | null = null;
  // The version of the answer the page shows: the first copy's until a main-answer copy is shown. Its texts are read before any correction.
  let shownAnswer: ShownAnswer = { piece: "first", written: firstSnapshot.answer.summary_segments.map((segment) => segment.text),
    served: snapshot.answer.summary_segments.map((segment) => segment.text), corrected: opened.some((one) => one.kind === "SNAPSHOT" && FIRST_ANSWER_TEXT.test(one.pointer)) };
  // The counts of each copy the page shows (./public-page-counts.ts): every contribution, and the main answer it shows.
  const shownCounts: Array<PageCounts | null> = [];
  let mainCounts: Readonly<{ seq: number; counts: PageCounts | null }> | null = null;
  const contributionCounts: Array<Readonly<{ seq: number; counts: PageCounts | null }>> = [];
  // The added paths the page shows so far: only the first contribution on a card's reference adds its path; later ones change it.
  const addedRefs = new Set<string>();
  // What the newest rewrite of each path under the main question settled, item by item; undefined where it was written without items.
  const rewrittenItems = new Map<string, readonly SettledItem[] | undefined>();
  // And when that rewrite was written, as its copy names the instant; none where the copy names none.
  const rewrittenAt = new Map<string, string | null>();
  // When each change the page shows was recorded, for the reports' notice below.
  const shownAt: number[] = [];
  // The main answer's copies in the order their versions were written, each with its place in the order they reached the page.
  const answers: Array<Readonly<{ seq: number; recordedAt: number }>> = [];
  // `written`: a copy's texts before any correction, which say whose end game stands beside them; `opened`: the same as the page may show it.
  const copies = inWrittenOrder(input.updates.flatMap((update) => {
    const corrections = correctionsOf("UPDATE", update.update_id);
    try {
      const written = input.open(update.content);
      return [{ update, written, opened: correctedPiece(written, corrections), corrections }];
    } catch { return []; }
  }));
  const rows: ReadonlyArray<Readonly<{ update: Omit<PublicPageUpdateRead, "content">; written: unknown; opened: unknown; corrections: ReturnType<typeof correctionsOf> }>> = [
    ...copies, ...(input.added ?? []).map((added) => ({ update: added.update, written: added.value, opened: added.value, corrections: [] }))];
  for (const { update, written, opened, corrections } of rows) {
    if (!isRecord(opened)) continue;
    if (update.kind === "MAIN_ANSWER") {
      const moved = movedOf(opened);
      const parsed = PublicDebateSchema.shape.main_answer_update.safeParse({ updated_at: new Date(update.recorded_at).toISOString(),
        segments: Array.isArray(opened.segments) ? opened.segments.map((text) => ({ text })) : [], ...(moved === undefined ? {} : { moved }),
        ...(opened.one_company === true ? { one_company: true } : {}),
        ...(opened.one_company === true && opened.other_company_checked === true ? { other_company_checked: true } : {}) });
      if (parsed.success && parsed.data !== undefined) {
        main = parsed.data;
        const segmentsOf = (value: unknown): readonly string[] => isRecord(value) && Array.isArray(value.segments) ? value.segments.map(String) : [];
        shownAnswer = { piece: update.update_id, written: segmentsOf(written), served: segmentsOf(opened), corrected: corrections.some((one) => UPDATE_ANSWER_TEXT.test(one.pointer)) };
        if (opened.one_company !== true) severalCompanyDigShown = true;
        mainCounts = { seq: update.update_seq, counts: pageCountsIn(opened) };
        answers.push({ seq: update.update_seq, recordedAt: Date.parse(update.recorded_at) });
      }
      continue;
    }
    if (update.position_ref === null || update.contributed_at === null) continue;
    // The copy that adds a card's path: the first dig's own rewrite under the main question on that card's reference the page shows. Worked out
    // from the row, as the copy is made (`pathCopyOf`), never from a stored mark: a copy an older release swept carries none.
    const onCards = opened.own_rewrite === true && (opened.on_ref ?? null) === null && isPublicAddedPathRef(update.position_ref);
    const adds = onCards && !addedRefs.has(update.position_ref);
    // Of its own dig, never of the path: two digs that share only their first card can both land on it.
    const joinedCards = onCards ? joinedPlacesOf(update.position_ref, input.joinedCards?.get(update.update_id)) : undefined;
    const joinedCount = onCards ? joinedCards?.length ?? joinedCountOf(opened) : undefined;
    const parsed = PublicDebateSchema.shape.contributions.unwrap().element.safeParse({
      position_ref: update.position_ref, contributor: update.contributor, contributed_on: dayOf(update.contributed_at), line: opened.line, summary: opened.summary, fate: opened.fate,
      what_changed: opened.what_changed, update_ref: update.update_id, own_rewrite: opened.own_rewrite === true, on_ref: opened.on_ref ?? null,
      dig_paths: digPathsWithMarks(opened),
      ...(adds ? { added_path: true } : {}),
      ...(joinedCards === undefined ? {} : { joined_cards: joinedCards }),
      ...(joinedCount === undefined ? {} : { joined_count: joinedCount }),
      // What the dig gave back, on its own rewrite's copy when the copy carries it.
      ...(opened.own_rewrite === true ? digResultOfValue(opened) : {}),
      // 0250: which of its texts are not the AIs' word for word.
      ...(opened.own_rewrite === true ? editedOfCopy(opened) : {}),
      // 0260: a dig's own rewrite served with no check, as its copy says.
      ...(opened.own_rewrite === true && opened.not_checked === true ? { not_checked: true } : {}),
      // The dig ran on one company, as its copy says.
      ...(opened.one_company === true ? { one_company: true } : {}) });
    if (parsed.success) {
      contributions.push(parsed.data);
      if ((opened.on_ref ?? null) === null) {
        rewrittenItems.set(update.position_ref, SettledItemsSchema.safeParse(opened.settled_items).data);
        rewrittenAt.set(update.position_ref, typeof opened.written_at === "string" && Number.isFinite(Date.parse(opened.written_at)) ? new Date(opened.written_at).toISOString() : null);
      }
      if (opened.one_company !== true) severalCompanyDigShown = true;
      contributionCounts.push({ seq: update.update_seq, counts: pageCountsIn(opened) });
      shownAt.push(Date.parse(update.recorded_at));
      if (adds) addedRefs.add(update.position_ref);
    }
  }
  // A version that reached the page after a newer one changed nothing on it, so no report is older for it.
  for (const [at, answer] of answers.entries()) if (!answers.slice(at + 1).some((newer) => newer.seq < answer.seq)) shownAt.push(answer.recordedAt);
  for (const one of [...contributionCounts, ...(mainCounts === null ? [] : [mainCounts])].sort((a, b) => a.seq - b.seq)) shownCounts.push(one.counts);
  // The totals line counts the debate as published and every dig the page shows, as their copies counted them.
  const totals = pageTotalsOf(snapshot.calls?.totals, shownCounts);
  // Each contribution carries its dig's own calls, from the newest copy of that dig the page shows (the copies the totals add up).
  const digCalls = digCallsOf(shownCounts);
  contributionCounts.forEach((one, at) => {
    const calls = one.counts === null ? undefined : digCalls.get(one.counts.dig_ref);
    if (calls !== undefined) contributions[at] = { ...contributions[at]!, calls };
  });
  const { totals: _published, ...publishedCalls } = snapshot.calls ?? { paths: [] };
  const calls = totals === undefined ? (snapshot.calls === undefined ? undefined : publishedCalls) : { ...publishedCalls, totals };
  const pieceOfVersion = (version: string): unknown => input.added?.find((added) => added.update.update_id === version)?.piece ?? input.pieces?.get(version);
  // The end game of the version shown, never another version's; where none is served, the advice line of a debate that had one (Ruling 37).
  const plainOnly = publicPageCorrected({ corrections: opened, changed: input.overlay?.changed === true, shown: shownAnswer.piece });
  const endGame = servedEndGameOf(pieceOfVersion(shownAnswer.piece), shownAnswer, plainOnly);
  const advice = PublicAdvicePieceSchema.safeParse(input.pieces?.get("advice"));
  // No AI could check the text shown: said also where its end game may not be served (a correction elsewhere on the page checks nothing).
  const unchecked = structureOfText(pieceOfVersion(shownAnswer.piece), shownAnswer)?.unchecked === true;
  const answerMembers = endGame !== null ? { end_game: endGame }
    : (advice.success ? advice.data.harm === 1 : input.hadEndGame === true) ? { advice_line: true as const } : {};
  // What each path settled, which staff's page does not show either: none where the page serves its plain texts alone (`plainOnly`), and none
  // on a path a contribution under the main question rewrote, but for the items its newest rewrite settled.
  const firstPiece = PublicEndGamePieceSchema.safeParse(input.pieces?.get("first"));
  const of = <T>(byPath: Readonly<Partial<Record<string, T>>> | undefined, pathId: string): T | undefined => byPath?.[pathId];
  const branches = snapshot.branches === undefined ? undefined : branchesSettledBy(snapshot.branches, (pathId) => plainOnly ? {}
    : rewrittenItems.has(pathId) ? { items: rewrittenItems.get(pathId) }
    : { settled: of(firstPiece.data?.settled, pathId), items: of(firstPiece.data?.settled_items, pathId) });
  const reports: PublicReportVersion[] = [];
  let newestReport: PublicReportCopyRead | null = null;
  for (const report of input.reports) {
    let opened: unknown;
    try { opened = correctedPiece(input.open(report.content), correctionsOf("REPORT", String(report.report_version))); } catch { continue; }
    // Decision 9: a report shows the page's end game at this read, as corrected, or its advice line; never one stored in its copy.
    const { end_game: _endGame, advice_line: _advice, result: _stored, ...copy } = isRecord(opened) ? opened : {};
    const parsed = PublicReportVersionSchema.safeParse({ ...copy, report_version: report.report_version, written_at: new Date(report.recorded_at).toISOString(), writer: report.writer,
      ...answerMembers });
    if (parsed.success) {
      const row = input.reportOutcomes?.find((entry) => entry.report_version === report.report_version);
      const outcome = row?.outcome;
      const state = parsed.data.state ?? (outcome === "READY" || outcome === "READY_WITH_RESERVATION" ? outcome : undefined);
      // A story served not checked says so, read beside the copy (the copy itself never carries it); only a report with its story.
      const notChecked = row?.story_not_checked === true && parsed.data.story !== null ? { story_not_checked: true as const } : {};
      // An answer served not checked is READY_WITH_RESERVATION: only such a report says so.
      const answerNotChecked = row?.answer_not_checked === true && state === "READY_WITH_RESERVATION" ? { answer_not_checked: true as const } : {};
      reports.push(withWebChecked({ ...(state === undefined ? parsed.data : { ...parsed.data, state }), ...notChecked, ...answerNotChecked }));
      if (newestReport === null || report.report_version > newestReport.report_version) newestReport = report;
    }
  }
  // A report is written from the page as it stood when it was asked for, so a change recorded after that is not in it, also one that
  // landed while the report was being written. Any change counts, not only an added path.
  const reportAsked = newestReport === null ? Number.NaN : Date.parse(newestReport.requested_at);
  const reportOlder = shownAt.some((at) => at > reportAsked);
  const results = publicDigResultsOf(snapshot, contributions);
  const { end_game: _snapshotEndGame, advice_line: _snapshotAdvice, answer_unchecked: _snapshotUnchecked, ...shown } = snapshot;
  const debate = PublicDebateSchema.parse({ ...shown,
    ...(input.overlay?.changed === true ? { changed_after_review: true } : {}),
    ...results,
    // The author's name is the account's, never a correction's: a copy stored with a name in it may carry a correction on that name.
    author_pseudonym: firstSnapshot.author_pseudonym,
    ...(contributions.length === 0 ? {} : { contributions }),
    ...(main === null ? {} : { main_answer_update: main }),
    ...(reports.length === 0 ? {} : { reports }),
    ...(calls === undefined ? {} : { calls }),
    ...(reportOlder ? { report_older: true } : {}),
    ...(branches === undefined ? {} : { branches }),
    ...answerMembers,
    ...(unchecked ? { answer_unchecked: true as const } : {}) });
  // Last, on the page alone: nothing made from the page here, a report or what a dig starts from, holds a place.
  const placed = input.openPlaces === undefined ? null : structureOfText(pieceOfVersion(shownAnswer.piece), shownAnswer);
  return { severalCompanyDigShown, debate: placed === null ? debate : withOpenPlaces(debate, shownAnswer.piece, placed), ...(input.forDig === undefined ? {} : { endGameBase: endGameBaseOf(debate, { shown: shownAnswer, piece: pieceOfVersion(shownAnswer.piece),
    advice: advice.success ? advice.data.harm === 1 : null, changed: opened.length > 0 || input.overlay?.changed === true,
    hadEndGame: firstPiece.success || input.forDig.hadEndGame, rewrittenAt }) }) };
}

/** The places of the cards under the main question a contribution's dig took: of the path it added, and of every card it put together. */
const cardPlacesOf = (contribution: PublicContribution): readonly string[] => {
  const own = contribution.added_path === true ? publicAddedPathPlaceOf(contribution.position_ref) : null;
  return [...(own === null ? [] : [own]), ...(contribution.joined_cards ?? [])];
};

/**
 * What the page's digs gave back, from the contributions it shows: each card under the main question a dig took (its added path's first
 * contribution, with that dig's result word; and every card of each dig of several that landed there, first or later, with its own dig's word),
 * and what would change the answer now (each path's newest own rewrite that left a narrower point open, under that path; then the cards no dig took, the objections "o:<n>" and what would change the answer, "w"). Nothing until a
 * contribution carries a result or several cards: the page then reads as before. Pure over the page.
 */
export function publicDigResultsOf(debate: Pick<PublicDebate, "story_short" | "answer">, contributions: readonly PublicContribution[]):
  Readonly<{ dug_cards?: DugCard[]; open_now?: OpenNow }> {
  const own = contributions.filter((contribution) => contribution.own_rewrite === true);
  if (!own.some((contribution) => contribution.result !== undefined || contribution.joined_cards !== undefined)) return {};
  const dug = new Map<string, DugCard>();
  for (const contribution of own) {
    for (const place of cardPlacesOf(contribution)) {
      if (!dug.has(place)) dug.set(place, { place, position_ref: contribution.position_ref, ...(contribution.result === undefined ? {} : { result: contribution.result }) });
    }
  }
  // Each path's newest own rewrite that carries a result: its narrower point is what is open there now (a later dig that left none closes it).
  const newest = new Map<string, PublicContribution>();
  for (const contribution of own) if (contribution.result !== undefined) newest.set(contribution.position_ref, contribution);
  const stillOpen = [...newest.values()].flatMap((contribution) => contribution.still_open === undefined ? []
    : [{ under: contribution.position_ref, still_open: contribution.still_open }]);
  // The story's own line only: the page shows no such card without it (apps/ui/lib/v4/publicMap.ts).
  const change = debate.story_short?.change.text.trim() ?? "";
  const cards = [...debate.answer.residual_objections.map((text, index) => ({ place: `o:${String(index)}`, text })),
    ...(change === "" ? [] : [{ place: "w", text: change }])];
  // Each item kept only when it reads as the contract's, and the lists cut to their limits, so a page read never fails on them.
  const dugCards = [...dug.values()].filter((card) => DugCardSchema.safeParse(card).success).slice(0, DIG_RESULT_LIMITS.openNowMax);
  const openNow = openNowOf({ stillOpen, cards, dugPlaces: new Set(dug.keys()) }).filter((item) => OpenNowItemSchema.safeParse(item).success)
    .slice(0, DIG_RESULT_LIMITS.openNowMax);
  return Object.freeze({ ...(dugCards.length === 0 ? {} : { dug_cards: dugCards }), open_now: openNow });
}

/* ----------------------------------------------------------------- the owner's map of a public debate */

/**
 * What the owner's own map of a public debate takes from its page (GET /v1/runs/{id}/public-changes): each path a dig added from a card
 * under the main question, at the newest text the page shows for it, the day it was added and who added it, as the page's first
 * contribution on that card names them; and whether the page's newest report is older than a change it shows. Only the page as it
 * reads now, so only what the publication check passed and staff left on it. Pure over the page.
 */
/** A contribution's result members, those it has. */
const resultOf = (contribution: PublicContribution) => ({ ...(contribution.result === undefined ? {} : { result: contribution.result }),
  ...(contribution.basis === undefined ? {} : { basis: contribution.basis }),
  ...(contribution.settled === undefined ? {} : { settled: contribution.settled }), ...(contribution.still_open === undefined ? {} : { still_open: contribution.still_open }) });

/**
 * `stands`: the author's own page stands still (packages/serve own-page.ts). It then takes only what the page showed before that moment, each
 * path at its text of then (`recordedAt`: when the page took each contribution, by its `update_ref`) and only the cards those digs took, and
 * neither the page's open points nor its older report, which speak of the page as it is now.
 */
export function ownerPublicChangesOf(debate: PublicDebate, stands?: Readonly<{ since: string; recordedAt: ReadonlyMap<string, string> }>): OwnerPublicChanges {
  const added = new Map<string, OwnerPublicChanges["added_paths"][number]>();
  const shown = (debate.contributions ?? []).filter((contribution) => stands === undefined
    || isOnOwnPage({ publicSide: true, at: stands.recordedAt.get(contribution.update_ref ?? "") ?? null }, stands.since));
  for (const contribution of shown) {
    const known = added.get(contribution.position_ref);
    if (known === undefined) {
      if (contribution.added_path !== true || !isPublicAddedPathRef(contribution.position_ref)) continue;
      added.set(contribution.position_ref, { position_ref: contribution.position_ref, line: contribution.line, summary: contribution.summary,
        fate: contribution.fate, added_on: contribution.contributed_on, added_by: contribution.contributor,
        ...(contribution.joined_cards === undefined ? {} : { joined_cards: contribution.joined_cards }),
        ...(contribution.joined_count === undefined ? {} : { joined_count: contribution.joined_count }), ...resultOf(contribution),
        one_company: contribution.one_company });
      continue;
    }
    // A later contribution on the added path changes its text, as on any path of the page; a later dig of it gives the path its newer result,
    // and whether that dig ran on one company goes with the result.
    added.set(contribution.position_ref, { ...known, line: contribution.line, summary: contribution.summary, fate: contribution.fate,
      ...(contribution.own_rewrite === true && contribution.result !== undefined ? { result: contribution.result, basis: contribution.basis, settled: contribution.settled,
        still_open: contribution.still_open, one_company: contribution.one_company } : {}) });
  }
  const paths = [...added.values()].slice(0, WEB_CONTRACT_LIMITS.pathsMax)
    .map((path) => Object.fromEntries(Object.entries(path).filter(([, value]) => value !== undefined)) as typeof path);
  const dugCards = stands === undefined ? debate.dug_cards : publicDigResultsOf(debate, shown).dug_cards;
  return OwnerPublicChangesSchema.parse({ public_ref: debate.public_ref, added_paths: paths,
    ...(stands !== undefined || debate.report_older !== true ? {} : { report_older: true }),
    ...(dugCards === undefined ? {} : { dug_cards: dugCards }),
    ...(stands !== undefined || debate.open_now === undefined ? {} : { open_now: debate.open_now }) });
}

/**
 * The debate as the owner's read holds it for a page that does not say it knows open points as places (contract web.ts `READS_OPEN_POINTS_QUERY`):
 * without the paths dug from them, nor anything that names one. The very same debate when there is none.
 */
export function pageWithoutOpenPoints(debate: PublicDebate): PublicDebate {
  const { contributions = [], dug_cards: _dug, open_now: _open, ...page } = debate;
  const others = contributions.filter((one) => !PUBLIC_OPEN_POINT_PLACE.test(publicAddedPathPlaceOf(one.position_ref) ?? ""));
  return others.length === contributions.length ? debate : { ...page, contributions: others, ...publicDigResultsOf(debate, others) };
}

/**
 * The cards a page says are being dug (`held_cards`): every card that is not free and whose path the page as read here does not show, by its
 * place. The page is read first, so a card whose path landed on it before the states were read is not said to be both. Undefined: the states
 * could not be read, and nothing is claimed. `readsPoints`: the page knows open points of the answer as such places; to any other none is named,
 * and to it only one the page still shows open: a point the team took off the page is named there by nothing, its place included.
 */
export function heldCardsOf(debate: Pick<PublicDebate, "contributions" | "end_game">, cards: PublicCardsRead | null, readsPoints = false): string[] | undefined {
  if (cards === null) return undefined;
  const shown = new Set((debate.contributions ?? []).flatMap(cardPlacesOf));
  return [...cards.taken.keys()].filter((ref) => cards.taken.get(ref) === "DIGGING" || cards.arriving.has(ref))
    .flatMap((ref) => publicAddedPathPlaceOf(ref) ?? []).filter((place) => !shown.has(place) && (!PUBLIC_OPEN_POINT_PLACE.test(place) || (readsPoints && publicOpenPointOf(debate, { place }) !== null))).sort(byCardOrder).slice(0, DIG_RESULT_LIMITS.openNowMax);
}

/** A page's or an owner's read without the cards' members (contract web.ts `READS_CARDS_QUERY`), for a page that does not say it reads them. */
export function withoutCards<T extends PublicDebate | OwnerPublicChanges>(read: T): T {
  const bare = <P extends Readonly<{ joined_cards?: unknown; joined_count?: unknown }>>({ joined_cards: _joined, joined_count: _count, ...path }: P): Omit<P, "joined_cards" | "joined_count"> => path;
  const { held_cards: _held, cards_link: _link, ...rest } = read;
  return { ...rest, ...("contributions" in read && read.contributions !== undefined ? { contributions: read.contributions.map(bare) } : {}),
    ...("added_paths" in read ? { added_paths: read.added_paths.map(bare), dug_cards: undefined } : {}) } as T;
}

/* ----------------------------------------------------------------- the copy the runner reads */

const nodePoints = (debate: PublicDebate, ids: readonly string[]): readonly PublicMaterialPoint[] => {
  const here = new Set(ids);
  const nodes = debate.answer.nodes ?? [];
  const edges = debate.answer.edges ?? [];
  return ids.flatMap((id): PublicMaterialPoint[] => {
    const node = nodes.find((candidate) => candidate.node_id === id);
    if (node === undefined) return [];
    const edge = edges.find((candidate) => candidate.from_node_ref === id && candidate.target_kind === "NODE");
    return [{ id, text: node.claim, on_id: edge !== undefined && here.has(edge.target_ref) ? edge.target_ref : null,
      side: edge === undefined ? null : edge.relation === "support" ? "for" : "against", disputed: node.review?.outcome === "dispute" }];
  });
};

/** The page's paths, by the map's ids ("<ref>#2" for a position argued twice), at the first snapshot's text. */
function firstPaths(debate: PublicDebate): readonly PublicMaterialPath[] {
  const seen = new Map<string, number>();
  const nodes = debate.answer.nodes ?? [];
  return (debate.story_short?.paths ?? []).map((path, order) => {
    const times = (seen.get(path.position_ref) ?? 0) + 1;
    seen.set(path.position_ref, times);
    const ids = path.node_refs.filter((id) => id !== path.position_ref);
    const points = nodePoints(debate, ids);
    const extracts = points.flatMap((point) => {
      // What the runner's AIs read of a point is the pages it was argued from, not every page its words mention.
      const node = nodes.find((candidate) => candidate.node_id === point.id);
      const sources = node === undefined ? [] : locatorSourcesOf(node);
      return sources.map((source, at) => ({ point_id: point.id, label: `S${String(order + 1)}-${String(at + 1)}`, site: source.site, title: source.title ?? null, link: source.link ?? null,
        quote: cutQuoteAtWordEdge(source.quote), note: source.explanation?.text ?? null }));
    });
    return { ref: times === 1 ? path.position_ref : `${path.position_ref}#${String(times)}`, story_line: path.line, story_fate: path.fate, line: path.line, summary: null, fate: path.fate,
      written_at: null, points: [...points], extracts };
  });
}

/**
 * A dig path's sources as the runner reads them: one extract for each point that cites it, under the code the points write. They stay with their own
 * path, so the same code in another dig (each starts again at S1-1) never meets them.
 */
function digPathExtracts(sources: readonly PublicDigSource[], points: number, pointId: (place: number) => string): PublicMaterialPath["extracts"] {
  return sources.flatMap((source) => source.cited_by.filter((place) => place <= points).map((place) => ({ point_id: pointId(place), label: source.extract_id,
    site: source.site, title: source.title, link: source.link, quote: source.quote, note: source.explanation?.text ?? null })));
}

/**
 * What the runner may read of this debate: the page, as it reads now, in the copy's shape: each path at its newest text, each allowed dig with its own paths. Run ids are not in it: only the
 * page's own references. `written_at` of each text comes from the source's own time, so the runner can tell a newer contribution from what the copy holds.
 */
export function publicMaterialOf(debate: PublicDebate, input: Readonly<{ writtenAt?: (updateRef: string) => string | null; now: Date;
  /** Only for the copy of a dig on a card under the main question: the card's place and its text, as admission read them (`admitPublicDig`). */
  card?: PublicCard;
  /** Only for the copy of a dig on an open point of the page's answer that belongs to a path. */
  openPoint?: PublicMaterial["open_point"];
  /** Only for a dig's copy, on a page whose first debate had an end game (`PublicPageForDig`). */
  endGameBase?: PublicEndGameBase | null }>): PublicMaterial {
  const paths: PublicMaterialPath[] = firstPaths(debate).map((path) => ({ ...path }));
  const digs: PublicMaterial["digs"][number][] = [];
  const contributions = debate.contributions ?? [];
  const pathOf = (ref: string): PublicMaterialPath | null => paths.find((path) => path.ref === ref)
    ?? digs.flatMap((dig) => dig.paths).find((path) => path.ref === ref) ?? null;
  for (const contribution of contributions) {
    const at = input.writtenAt?.(contribution.update_ref ?? "") ?? new Date(`${contribution.contributed_on}T00:00:00.000Z`).toISOString();
    // A path a dig added from a card under the main question is one of the debate's own paths from then on, with no published points. It
    // starts as its card: what would change the answer is on the page, set aside as nothing weighed it as a path yet. The page holds no
    // objection's text and no left-out path's, so those start at the first dig's text, and the report's writer is told that dig had none before.
    // A path from several cards starts as all of them, a line each, where the page shows every one's text.
    if (contribution.added_path === true && !paths.some((path) => path.ref === contribution.position_ref)) {
      const change = debate.story_short?.change.text.trim() ?? "";
      const together = (contribution.joined_cards ?? []).map((place) => place === "w" ? change
        : place.startsWith("o:") ? debate.answer.residual_objections[Number(place.slice("o:".length))]?.trim() ?? "" : "");
      const card = together.length > 0 && together.every((text) => text !== "") ? together.join("\n")
        : publicAddedPathPlaceOf(contribution.position_ref) === "w" ? change : "";
      paths.push({ ref: contribution.position_ref, story_line: card === "" ? contribution.line : card, story_fate: card === "" ? contribution.fate : "SET_ASIDE",
        line: contribution.line, summary: null, fate: contribution.fate, written_at: null, points: [], extracts: [] });
    }
    // A dig's own rewrite opens a dig; a climb's row only moves a path's text.
    if (contribution.own_rewrite === true && contribution.update_ref !== undefined) {
      const parent = digs.find((dig) => dig.ref === contribution.on_ref);
      digs.push({ ref: contribution.update_ref, parent_ref: contribution.on_ref ?? null, position_ref: contribution.position_ref, level: Math.min((parent?.level ?? 0) + 1, DIG_LEVEL_MAX),
        contributed_at: at, line: contribution.line, summary: contribution.summary, fate: contribution.fate,
        // What the dig settled and the point it left open go to the writers as sentences of what it changed, never as members of their own:
        // the copy is read strictly (PublicMaterialSchema), and a runner of the release before them can still be handed a run admitted here
        // (a background lane maps a run whose settings it refuses to today's, apps/runner/src/run-settings.ts `runVersionMapper`), so a new
        // member would stop that runner on this copy. The page itself keeps them as members (`PublicPathCopy`).
        what_changed: [...contribution.what_changed, ...(contribution.settled === undefined ? [] : [contribution.settled]),
          ...(contribution.still_open === undefined ? [] : [contribution.still_open.text])],
        paths: (contribution.dig_paths ?? []).map((path, order) => {
          const pointId = (place: number): string => `${contribution.update_ref!}:${String(order + 1)}:${String(place)}`;
          return { ref: path.position_ref, story_line: path.line, story_fate: path.fate, line: path.line, summary: null, fate: path.fate, written_at: null,
            points: path.points.map((text, point) => ({ id: pointId(point + 1), text, on_id: null, side: null, disputed: false })),
            extracts: digPathExtracts(path.sources ?? [], path.points.length, pointId) };
        }) });
    }
    const path = pathOf(contribution.position_ref);
    if (path !== null) Object.assign(path, { line: contribution.line, summary: contribution.summary, fate: contribution.fate, written_at: at });
  }
  const main = debate.main_answer_update;
  const report = (debate.reports ?? []).at(-1);
  return PublicMaterialSchema.parse({ v: 1, publication_ref: debate.public_ref, as_of: input.now.toISOString(), question: debate.question, language: debate.language ?? null,
    answer: debate.story_short === undefined ? null : { headline: debate.story_short.headline, summary: debate.story_short.summary, change: debate.story_short.change.text, confidence: debate.story_short.confidence },
    main_answer: main === undefined ? null : { version: 1 + contributions.length, segments: main.segments.map((segment) => segment.text) }, paths, digs,
    earlier_report: report === undefined ? null : { version: report.report_version, segments: report.answer.segments },
    ...(debate.reading_level === undefined ? {} : { reading_level: debate.reading_level }),
    ...(input.card === undefined ? {} : { card: { place: input.card.place, text: input.card.text,
      ...(input.card.linked === undefined ? {} : { linked: input.card.linked }) } }),
    ...(input.openPoint === undefined ? {} : { open_point: input.openPoint }),
    ...(input.endGameBase === undefined || input.endGameBase === null ? {} : { end_game_base: input.endGameBase }) });
}

/** The most a dig's sealed copy may take as text in its table (0147, 0256 and 0265 refuse more), less what the table's own spacing adds. */
export const DIG_MATERIAL_ENVELOPE_MAX_BYTES = 4_194_304 - 1_024;

/**
 * A dig's copy of the page, sealed (Ruling 38: one guard for all four places that seal one). The structure and the notebook a page keeps can
 * make a long page's copy larger than its table takes: it is then sealed once more with the page's plain texts in their place
 * (`plainEndGameBaseOf`). Nothing is cut. `material` is the one that was sealed. Null: it could not be sealed.
 */
export async function sealedDigMaterial(input: Readonly<{ page: PublicPageForDig; now: Date; card?: PublicCard; openPoint?: PublicMaterial["open_point"];
  seal: (material: PublicMaterial) => Promise<WebSealed | null>; log?: (line: string) => void }>): Promise<Readonly<{ sealed: WebSealed; material: PublicMaterial }> | null> {
  const { debate, endGameBase } = input.page;
  const sealedWith = async (base: PublicEndGameBase | null) => {
    const material = publicMaterialOf(debate, { now: input.now, ...(input.card === undefined ? {} : { card: input.card }),
      ...(input.openPoint === undefined ? {} : { openPoint: input.openPoint }), endGameBase: base });
    const sealed = await input.seal(material);
    return sealed === null ? null : Object.freeze({ sealed, material });
  };
  const whole = await sealedWith(endGameBase);
  if (whole === null || endGameBase === null) return whole;
  const bytesOf = (sealed: WebSealed): number => Buffer.byteLength(JSON.stringify(sealed.envelope), "utf8");
  const bytes = bytesOf(whole.sealed);
  if (bytes <= DIG_MATERIAL_ENVELOPE_MAX_BYTES) return whole;
  const say = (code: string, size: number): void => { (input.log ?? ((line: string) => console.error(line)))(JSON.stringify({ kind: "DEBATEAI_PUBLIC_DIG", code, bytes: size })); };
  say("DIG_MATERIAL_TOO_LARGE", bytes);
  const plainBase = plainEndGameBaseOf(debate, endGameBase.end_game.harm);
  const plain = await sealedWith(plainBase === null || endGameBase.page_items === undefined ? plainBase : { ...plainBase, page_items: endGameBase.page_items });
  const plainBytes = plain === null ? 0 : bytesOf(plain.sealed);
  // Still too large: handed on as it is, and its table decides, as for a page that never had an end game.
  if (plainBytes > DIG_MATERIAL_ENVELOPE_MAX_BYTES) say("DIG_MATERIAL_STILL_TOO_LARGE", plainBytes);
  return plain;
}

/** The paths a dig may land on: the debate's, or those of the contribution it is dug under. Points' ids as the place rule reads them. */
export function publicPathIndexOf(debate: PublicDebate, digRef: string | null): DigPathIndex | null {
  if (digRef === null) {
    const paths = debate.story_short?.paths;
    // A path a dig added from a card under the main question is one of the debate's own, with no published points to place a pick on.
    const added = (debate.contributions ?? []).filter((contribution) => contribution.added_path === true)
      .map((contribution) => Object.freeze({ pathId: contribution.position_ref, nodeRefs: Object.freeze([]) }));
    if (paths === undefined && added.length === 0) return null;
    return Object.freeze([...digPathIndexOf((paths ?? []).map((path) => ({ position_ref: path.position_ref, node_refs: path.node_refs }))), ...added]);
  }
  const contribution = (debate.contributions ?? []).find((candidate) => candidate.update_ref === digRef);
  return contribution === undefined ? null : Object.freeze((contribution.dig_paths ?? []).map((path) => Object.freeze({ pathId: path.position_ref, nodeRefs: Object.freeze([]) })));
}

/**
 * A card under the main question a dig adds a path from: its place on the map ("w", "o:<n>", "more-<id>") and its text, read by the API.
 * `linked`: the others, when the person put several together; the path is named after the first and written from them all.
 */
export type PublicCard = Readonly<{ place: string; text: string; linked?: readonly Readonly<{ place: string; text: string }>[] }>;
/** Every card of a dig, the one that names its path first. */
export const cardsOfDig = (card: PublicCard): readonly Readonly<{ place: string; text: string }>[] => [{ place: card.place, text: card.text }, ...(card.linked ?? [])];
/** Their references on the public tree, in the same order. */
export const cardRefsOfDig = (card: PublicCard): readonly string[] => cardsOfDig(card).flatMap(({ place }) => publicAddedPathRefOf(place) ?? []);

/**
 * The one order of cards, whatever order a page names them in, so the same cards always give the same path: what would change the answer, the
 * objections by their number, then the paths left out before Start.
 */
function byCardOrder(a: string, b: string): number {
  const rank = (place: string): number => place === "w" ? -1 : place.startsWith("o:") ? Number(place.slice("o:".length)) : Number.POSITIVE_INFINITY;
  return rank(a) === rank(b) ? (a < b ? -1 : a > b ? 1 : 0) : rank(a) - rank(b);
}

export type PublicDigAdmission =
  | Readonly<{ kind: "ADMIT"; positionRef: string; parentRunId: string; publicationRef: string; picks: NonNullable<AskParent["picks"]>; places: readonly string[]; mode: "quick" | "thorough";
    /** The dig's level on the public tree, as the room read names it (the expected figure's climb); absent from an admission built without it. */
    level?: number;
    /** V4 start step, Task 75d: the level the page was asked at, as its public read says; absent on a page published without one. */
    readingLevel?: ReadingLevel;
    /** A dig on a card under the main question: the card it adds a path from (`positionRef` names it), its text sealed into the dig's copy. */
    card?: PublicCard;
    /** A dig on an open point of the page's answer that belongs to a path (`positionRef`): the point, sealed into the dig's copy. */
    openPoint?: NonNullable<PublicMaterial["open_point"]> }>
  /** `cause`: which of the three it is, when the server is sure; absent, nothing is claimed (a page that could not be read just now). */
  | Readonly<{ kind: "NOT_FOUND"; cause?: Extract<PublicDigRefusalCause, "PUBLIC_DIG_UNDER_REVIEW" | "PUBLIC_DIG_NOT_PUBLIC" | "PUBLIC_DIG_PARENT_GONE"> }>
  | Readonly<{ kind: "TOO_DEEP" }>
  /** `cause`: what the dig names went from the page, or its open question is another one now; absent, the dig names no one path or card. */
  | Readonly<{ kind: "NEEDS_A_PATH"; cause?: Extract<PublicDigRefusalCause, "PUBLIC_DIG_PARENT_GONE" | "PUBLIC_DIG_PLACE_GONE" | "PUBLIC_DIG_QUESTION_CHANGED"> }>
  /** One card adds one path: someone is digging it now (DIGGING), or its path is on the page, or about to be (DUG). `place`: which, of several. */
  | Readonly<{ kind: "CARD_TAKEN"; state: PublicCardTaken; place?: string }>
  | Readonly<{ kind: "MALFORMED"; reason: "FREE_PICKS_OVER" | "PICKS_NOT_ON_ONE_PATH"
    /** The open point of the owner's answer it names is not one the page shows, or shows on a path it no longer shows; or it is longer than a copy holds. */
    | "OPEN_POINT_GONE" }>;

/**
 * The text behind the card "w": the story's line, as the public page shows it (apps/ui/lib/v4/publicMap.ts), else the snapshot's reversal
 * point. Pages no longer show a card for the latter; it is still read so that a dig sent from a page opened before that, or already
 * started on that card, finds its words.
 */
function wouldChangeTextOf(debate: PublicDebate): string {
  const story = debate.story_short?.change.text.trim() ?? "";
  return story.length > 0 ? story : debate.answer.reversal_point.trim();
}

/**
 * The open point of the page's own answer with those very words, or whose place that is (`publicOpenPointPlaceOf`), in the page's words: one still open, not checked, or found and left out.
 * One the debate settled and the answer leaves out is no question to dig. Null: the page shows no such point, or it has no end game, or staff
 * corrected its answer, which then holds no single point.
 */
export function publicOpenPointOf(debate: Pick<PublicDebate, "end_game">, asked: Readonly<{ text: string }> | Readonly<{ place: string }>): string | null {
  return [...openTextsOf(debate.end_game)].find((text) => ("text" in asked ? text === asked.text : publicOpenPointPlaceOf(text) === asked.place)) ?? null;
}

/**
 * The open point of the page's own answer at that place, as the page says it to a reader (`dig_place`): its words, and the path of the page it
 * belongs to, null for one of none. Null: the page shows no such point there now, or its read says no places.
 */
export function publicOpenPointAt(debate: Pick<PublicDebatePage, "end_game">, place: EndGamePlace): OpenPoint | null {
  const endGame = debate.end_game;
  const item = endGame === undefined || "corrected" in endGame ? undefined : endGame.open.find((one) => one.dig_place === endGamePlaceOf(place));
  const landsOn = item?.dig_lands_on;
  return item === undefined || landsOn === undefined ? null
    : Object.freeze({ version: place.version, ref: null, pathId: isPublicAddedPathRef(landsOn) ? null : landsOn as OpenPoint["pathId"], text: item.text });
}

/** An open point on a path as the page shows it now, for a dig's copy; undefined: none was dug, or the page shows the point or its path no longer. */
export function openPointOnPage(debate: PublicDebate, point: PublicMaterial["open_point"]): PublicMaterial["open_point"] {
  return point !== undefined && publicOpenPointOf(debate, { text: point.text }) !== null
    && (publicPathIndexOf(debate, null) ?? []).some((path) => path.pathId === point.path_id) ? point : undefined;
}

/**
 * The text of the card a dig under the main question names, from a source the person cannot write: the page for what would change the answer
 * ("w") and an objection ("o:<n>", by its place in the page's whole list, as the page numbers them); the debate's owner's own list for a path
 * left out before Start ("more-<id>"), which only `leftOutText` reads, and only for the owner; and the page again for an open point that belongs
 * to no path ("op:<32 signs>"), found by its own words. Empty: the page does not show that card.
 */
export async function cardTextOf(debate: PublicDebate, place: string, leftOutText: ((place: string) => Promise<string | null>) | undefined): Promise<string> {
  if (place === "w") return wouldChangeTextOf(debate);
  if (place.startsWith("o:")) return debate.answer.residual_objections[Number(place.slice("o:".length))]?.trim() ?? "";
  if (PUBLIC_OPEN_POINT_PLACE.test(place)) return publicOpenPointOf(debate, { place })?.trim() ?? "";
  return (await leftOutText?.(place).catch(() => null))?.trim() ?? "";
}

/**
 * Why a dig finds no page to land on. A review is said first, as the page itself says it to everyone. A page the database holds as public but
 * that could not be read just now is neither: no cause is claimed for it, nor when the review check itself fails.
 */
export async function notFoundCause(parent: Pick<PublicDigParent, "public_ref" | "dig_ref">, ports: Readonly<{
  tree: Pick<PostgresPublicTreeRepository, "readDigParent">; isUnderReview?: (publicationRef: string) => Promise<boolean>;
}>): Promise<Extract<PublicDigAdmission, { kind: "NOT_FOUND" }>> {
  const unknown = Object.freeze({ kind: "NOT_FOUND" as const });
  if (ports.isUnderReview === undefined) return unknown;
  try {
    if (await ports.isUnderReview(parent.public_ref)) return Object.freeze({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_UNDER_REVIEW" });
    if (await ports.tree.readDigParent(parent.public_ref, null) === null) return Object.freeze({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_NOT_PUBLIC" });
    return parent.dig_ref !== undefined && await ports.tree.readDigParent(parent.public_ref, parent.dig_ref) === null
      ? Object.freeze({ kind: "NOT_FOUND", cause: "PUBLIC_DIG_PARENT_GONE" }) : unknown;
  } catch {
    return unknown;
  }
}

/**
 * A dig named by a public page, before anything is charged: is the page public, is the parent on it, one path, one the page shows. A dig whose
 * places hang under the main question is admitted only as a dig on one card there, or on two to four a person linked, which adds one path named
 * after the first (`publicAddedPathRefOf`, `byCardOrder`): no dig under a contribution, every place and every pick's place one of those cards, of
 * one of the three kinds, each a card the page shows with its text (`cardTextOf`), and one nobody is digging and whose added path the page does
 * not show (`readCards`). Two presses in the same instant may both pass here; Start's hold then lets one through (`holdCards`). A path left out
 * before Start is read only from the owner's own list: `leftOutText` is given only on a dig from the owner's own map, and reads nothing for
 * anyone else. `linkedCards`: whether several cards may be linked; absent, the site's one switch (LINKED_PUBLIC_CARDS_OFFERED).
 * An open point of the answer ("eg:<version>:<index>", Ruling 103) comes alone. From the public page, anybody's, the place counts the page's own
 * list (`pageOpenPoints`, `publicOpenPointAt`); from the owner's own map it counts theirs (`readOwnOpenPoint`), and the page must show a point of
 * those very words. It lands on its path, which the page must show too. Its place stays as it was sent.
 * Kept on the person's private copy (`readCopy`), a place the page has no point at counts the copy's own list: the version in it says whose list
 * it is. The point's words and its path are then the copy's, and nobody else digs there, so no card of the page is asked for.
 * One of no path is dug as a card is, one dig at a time, and adds a path named after its words (`publicOpenPointPlaceOf`, made here and taken
 * from nobody); once that path is on the page, any later dig on the point lands on it.
 */
export async function admitPublicDig(input: Readonly<{ parent: PublicDigParent; free: boolean }>, ports: Readonly<{
  readPublicDebate: (publicationRef: string) => Promise<PublicDebate | null>;
  tree: Pick<PostgresPublicTreeRepository, "readDigParent" | "readCards">;
  linkedCards?: boolean;
  /** The question of a path left out before Start, from the debate's owner's own stored list, read with the asking person's own access. */
  leftOutText?: (place: string) => Promise<string | null>;
  /** The open point of the debate's owner's own answer at that place, on a dig from their own map. */
  readOwnOpenPoint?: (place: EndGamePlace) => Promise<OpenPoint | null>;
  /** A dig from the public page: such a place counts the page's own open points, and nobody's own list is asked. With neither, every one is gone. */
  pageOpenPoints?: true;
  /** A dig from the public page that is kept private: the person's private copy as its own page reads it; null when there is none to dig on. */
  readCopy?: () => Promise<PublicDebate | null>;
  /** Whether the page is hidden while the team reviews it; absent, a page that is not there is refused with no cause. */
  isUnderReview?: (publicationRef: string) => Promise<boolean>;
}>): Promise<PublicDigAdmission> {
  const { parent } = input;
  if (input.free && (parent.picks?.length ?? 0) > FREE_DIG_PICKS_MAX) return Object.freeze({ kind: "MALFORMED", reason: "FREE_PICKS_OVER" });
  const read = await ports.tree.readDigParent(parent.public_ref, parent.dig_ref ?? null);
  if (read === null) return notFoundCause(parent, ports);
  if (read.level > DIG_LEVEL_MAX) return Object.freeze({ kind: "TOO_DEEP" });
  const debate = await ports.readPublicDebate(parent.public_ref);
  if (debate === null) return notFoundCause(parent, ports);
  const index = publicPathIndexOf(debate, parent.dig_ref ?? null);
  const shape = { parent_run_id: "00000000-0000-4000-8000-000000000000", places: parent.places, mode: parent.mode, ...(parent.picks === undefined ? {} : { picks: parent.picks }) } as AskParent;
  const admitted = (positionRef: string, card?: PublicCard, openPoint?: PublicMaterial["open_point"]): PublicDigAdmission => Object.freeze({ kind: "ADMIT", positionRef, parentRunId: read.parent_run_id,
    publicationRef: parent.public_ref, picks: parent.picks ?? [], places: parent.places, mode: parent.mode, level: read.level,
    ...(debate.reading_level === undefined ? {} : { readingLevel: debate.reading_level }), ...(card === undefined ? {} : { card }), ...(openPoint === undefined ? {} : { openPoint }) });
  if (namesOpenPoint(shape)) {
    if (shape.picks !== undefined || shape.places.length !== 1) return Object.freeze({ kind: "MALFORMED", reason: "PICKS_NOT_ON_ONE_PATH" });
    const place = parent.dig_ref === undefined ? parseEndGamePlace(shape.places[0]!) : null;
    const onPage = place === null ? null : ports.pageOpenPoints === true ? publicOpenPointAt(debate, place) : await ports.readOwnOpenPoint?.(place) ?? null;
    const copy = place === null || onPage !== null ? null : await ports.readCopy?.() ?? null;
    const point = copy === null ? onPage : publicOpenPointAt(copy, place!);
    const text = point === null ? null : publicOpenPointOf(copy ?? debate, { text: point.text });
    const gone = Object.freeze({ kind: "MALFORMED" as const, reason: "OPEN_POINT_GONE" as const });
    if (point === null || text === null || !fitsPublicMaterialText(text)) return gone;
    const paths = copy === null ? index : publicPathIndexOf(copy, null);
    const shows = (ref: string): boolean => (paths ?? []).some((path) => path.pathId === ref);
    if (point.pathId !== null) return shows(point.pathId) ? admitted(point.pathId, undefined, { text, path_id: point.pathId }) : gone;
    const pointPlace = publicOpenPointPlaceOf(text);
    const pointRef = publicAddedPathRefOf(pointPlace)!;
    if (shows(pointRef)) return admitted(pointRef);
    if (copy !== null) return admitted(pointRef, { place: pointPlace, text });
    const states = await ports.tree.readCards(parent.public_ref);
    if (states === null) return notFoundCause(parent, ports);
    const taken = states.taken.get(pointRef);
    return taken === undefined ? admitted(pointRef, { place: pointPlace, text }) : Object.freeze({ kind: "CARD_TAKEN", state: taken });
  }
  if (!digPicksOnOnePath(shape, index)) return Object.freeze({ kind: "MALFORMED", reason: "PICKS_NOT_ON_ONE_PATH" });
  const positionRef = digAnchorOf(shape, index);
  if (positionRef !== null) {
    // A place the page does not show (gone since the page was opened, or a guess) has no path to land on.
    if (!(index ?? []).some((path) => path.pathId === positionRef)) {
      // The database still holds the dig above but the page does not show it (a change after a review): it is that dig that is gone.
      const digGone = parent.dig_ref !== undefined && !(debate.contributions ?? []).some((one) => one.update_ref === parent.dig_ref);
      return Object.freeze({ kind: "NEEDS_A_PATH", cause: digGone ? "PUBLIC_DIG_PARENT_GONE" : "PUBLIC_DIG_PLACE_GONE" });
    }
    // A narrower point a dig left open ("open:<path>") is dug only while the page shows one open on that path: it lands on the path.
    const openPoint = parent.places.some((place) => openPointPathOf(place) !== null);
    if (openPoint && !(debate.open_now ?? []).some((item) => item.kind === "STILL_OPEN" && item.under === positionRef)) {
      return Object.freeze({ kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_QUESTION_CHANGED" });
    }
    return admitted(positionRef);
  }
  // Under the main question: one card, or several linked, named by the places and by every pick, on the debate itself.
  const places = new Set([...parent.places, ...(parent.picks ?? []).map((pick) => pick.place)]);
  if (places.size > 1 && (ports.linkedCards ?? LINKED_PUBLIC_CARDS_OFFERED)) return admitLinkedCards();
  const place = parent.places[0];
  // An open point's own name ("op:…") is worked out here, on the server, and never taken from outside: such a place is no card.
  const cardRef = place === undefined || places.size !== 1 || parent.dig_ref !== undefined || PUBLIC_OPEN_POINT_PLACE.test(place) ? null : publicAddedPathRefOf(place);
  if (place === undefined || cardRef === null) {
    // One checked point the page no longer holds went with its path; a point still there that no path cites only has no path to dig.
    const node = place !== undefined && places.size === 1 && place.startsWith("p:") ? place.slice("p:".length) : null;
    const gone = node !== null && parent.dig_ref === undefined && !(debate.answer.nodes ?? []).some((one) => one.node_id === node);
    return Object.freeze(gone ? { kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" } : { kind: "NEEDS_A_PATH" });
  }
  const text = await cardTextOf(debate, place, ports.leftOutText);
  // The owner's stored list of paths left out before Start never changes: an empty read of it is no proof that the card went.
  if (text.length === 0) return Object.freeze(place.startsWith("more-") ? { kind: "NEEDS_A_PATH" } : { kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
  const cards = await ports.tree.readCards(parent.public_ref);
  if (cards === null) return notFoundCause(parent, ports);
  const state = cards.taken.get(cardRef);
  if (state !== undefined) return Object.freeze({ kind: "CARD_TAKEN", state });
  return admitted(cardRef, { place, text });

  async function admitLinkedCards(): Promise<PublicDigAdmission> {
    const named = new Set(parent.places);
    // Several places of which one is no card (an open point's own name is none, as above), a pick on a card the dig does not name, or a dig
    // under a contribution: no one path to add.
    if (named.size < 2 || parent.dig_ref !== undefined || ![...places].every((one) => named.has(one) && !PUBLIC_OPEN_POINT_PLACE.test(one) && publicAddedPathRefOf(one) !== null)) {
      return Object.freeze({ kind: "NEEDS_A_PATH" });
    }
    if (named.size > LINKED_PUBLIC_CARDS_MAX) return Object.freeze({ kind: "NEEDS_A_PATH" });
    if (input.free && named.size > FREE_DIG_PICKS_MAX) return Object.freeze({ kind: "MALFORMED", reason: "FREE_PICKS_OVER" });
    const linked: Array<Readonly<{ place: string; text: string }>> = [];
    for (const one of [...named].sort(byCardOrder)) {
      const words = await cardTextOf(debate!, one, ports.leftOutText);
      if (words.length === 0) return Object.freeze(one.startsWith("more-") ? { kind: "NEEDS_A_PATH" } : { kind: "NEEDS_A_PATH", cause: "PUBLIC_DIG_PLACE_GONE" });
      linked.push(Object.freeze({ place: one, text: words }));
    }
    const now = await ports.tree.readCards(parent.public_ref);
    if (now === null) return notFoundCause(parent, ports);
    for (const { place: one } of linked) {
      const taken = now.taken.get(publicAddedPathRefOf(one)!);
      if (taken !== undefined) return Object.freeze({ kind: "CARD_TAKEN", state: taken, place: one });
    }
    const [first, ...others] = linked;
    return admitted(publicAddedPathRefOf(first!.place)!, { ...first!, linked: Object.freeze(others) });
  }
}

const sealFor = (pool: Pool, runId: string, carrier: typeof PUBLIC_MATERIAL_CARRIER, id: string, content: unknown): Promise<WebSealed | null> =>
  withRunContentLease(pool, [runId], () => encryptAttestedContentForRun(pool, runId, carrier, id, content));

/**
 * What Start decided about what the person typed in a dig on a public debate (question-check/typed-texts.ts `publicDigStartDecision`): for each
 * pick in order, whether it is a suggestion the public page offers as it is and the words and suggestion id to keep for it; and whether nothing
 * at all is the person's.
 */
export type PublicDigStartDecision = Readonly<{ picks: readonly PublicDigPickKept[]; nothingTyped: boolean }>;

/** One pick as the dig keeps it: its author, its words and its suggestion id, each by Start's decision. */
export type PublicDigPickStored = Readonly<{ author: DigPickAuthor; text: string; suggestionId: string | null }>;

/**
 * What a dig keeps of Start's decision, so the one check after it reads that decision and makes none of its own. A suggestion is the AI's only
 * where Start found the public page offers it as it is, and then its words are the page's. A decision that is missing, or does not name every
 * pick, makes every pick the person's and the dig typed (unsure is never nothing); its suggestion ids are then never kept as sent.
 */
export function publicDigStartKept(picks: readonly DigPick[], decision: PublicDigStartDecision | null | undefined):
  Readonly<{ picks: readonly PublicDigPickStored[]; nothingTyped: boolean }> {
  const whole = decision !== null && decision !== undefined && decision.picks.length === picks.length ? decision : null;
  const kept = picks.map((pick, at): PublicDigPickStored => {
    const decided = whole?.picks[at];
    if (pick.kind === "OWN_VIEW") return Object.freeze({ author: "PERSON_OWN_VIEW", text: pick.text, suggestionId: null });
    if (decided?.asOffered === true) return Object.freeze({ author: "AI_SUGGESTION", text: decided.text, suggestionId: decided.suggestionId ?? PUBLIC_DIG_UNMATCHED_SUGGESTION });
    return Object.freeze({ author: "PERSON_EDITED", text: pick.text, suggestionId: PUBLIC_DIG_UNMATCHED_SUGGESTION });
  });
  return Object.freeze({ picks: Object.freeze(kept), nothingTyped: whole !== null && whole.nothingTyped && kept.every((pick) => pick.author === "AI_SUGGESTION") });
}

/** The pauses before the join reads again a page that could not be read for the moment. */
const JOIN_PAGE_READ_PAUSES_MS = [200, 800] as const;
/** Past this long since the join's first read, the page is not read again. */
const JOIN_PAGE_READ_UNTIL_MS = 5_000;

/** The page as the admission of a dig read it, and its mark, read before it. */
export type PageAtAdmission = Readonly<{ page: PublicDebate; mark: PublicPageMark }>;

/** The digs' texts, the reports and the main answer a page as read shows, by the names its mark has for them (`PublicPageMark.pieces`). A text with no reference is in no mark. */
const piecesOn = (page: PublicDebate): readonly string[] => [...(page.contributions ?? []).map((text) => `UPDATE:${text.update_ref ?? ""}`),
  ...(page.reports ?? []).map((report) => `REPORT:${String(report.report_version)}`),
  ...(page.main_answer_update === undefined ? [] : [`ANSWER:${page.main_answer_update.updated_at}`])];

/**
 * Whether the page still shows all that it showed at the admission, word for word: nothing corrected and nothing taken off since. More may
 * be on it. Both the mark's pieces and the page's own are asked for: a text that landed after the mark was read and before the page was is
 * on the page alone, and a review can have taken it off again.
 */
const stillShows = ({ page, mark }: PageAtAdmission, now: PublicPageMark | null): boolean =>
  now !== null && now.corrections === mark.corrections && [...mark.pieces, ...piecesOn(page)].every((piece) => now.pieces.includes(piece));

/**
 * The page a dig that just joined is given: as it reads now; read again a few times when it cannot be read for the moment; and when it still
 * cannot, as the admission read it a moment before (`atAdmission`), as if the dig had joined then. Null: the read says that the debate is no
 * longer there to show (taken back, or hidden), which no earlier read stands in for.
 *
 * Words a review removed never travel on: the earlier read stands in only when the page still shows all of it (`readMark`, asked after the
 * dig joined), and not when that cannot be told. A review that begins after the join settles the dig off the page itself, for every step of a
 * review but the first needs the debate hidden, and hiding it settles each joined dig.
 *
 * The earlier read is the page as anyone sees it, so what the dig writes the whole answer again from is made of that alone: the page's plain
 * texts (`plainEndGameBaseOf`, with the harm mark the page shows by its end game or its advice line), and nothing where it shows neither: the
 * runner then leaves the answer of a debate that had an end game as it is.
 */
async function pageForJoin(read: () => Promise<PublicPageForDig | null>, atAdmission: PageAtAdmission | null, readMark: () => Promise<PublicPageMark | null>,
  pause: (ms: number) => Promise<void>, clock: () => number, say: (code: string) => string): Promise<PublicPageForDig | null> {
  const began = clock();
  for (let failed = 0; ; failed += 1) {
    try {
      return await read();
    } catch (error) {
      const wait = JOIN_PAGE_READ_PAUSES_MS[failed];
      if (wait !== undefined && clock() - began < JOIN_PAGE_READ_UNTIL_MS) {
        await pause(wait);
        continue;
      }
      if (atAdmission === null || !stillShows(atAdmission, await readMark().catch(() => null))) throw error;
      say("PUBLIC_DIG_PAGE_AS_ADMITTED");
      const { page } = atAdmission;
      const harm = page.end_game?.harm ?? (page.advice_line === true ? true : null);
      return Object.freeze({ debate: page, endGameBase: harm === null ? null : plainEndGameBaseOf(page, harm) });
    }
  }
}

/**
 * At start: the dig joins the public tree, keeps its copy of the page, and its picks, each under its own run key. Never throws: a dig that cannot join stays what it is, the person's own
 * private debate, and leaves the page alone (one code line, never a text). `startDecision`: what Start decided the person typed (`publicDigStartKept`);
 * absent or null, the dig counts as typed. `pageAtAdmission`: the page as the admission read it, for a read here that fails; it is
 * used only with `readPageMark` (`pageForJoin`). `pause` and `clock`: the time the repeats are held to.
 * `onPrivateCopy`: whether the run is a dig kept on someone's private copy of a public debate. Such a run never joins the public tree, and a
 * question that cannot be answered refuses the join too. The database's own join refuses such a run as well (0263: a dig of a copy, a stray,
 * or a run a reservation names), so this question is a second guard, asked first.
 */
export async function joinPublicDigAtStart(input: Readonly<{ ownerRef: string; childRunId: string; admission: Extract<PublicDigAdmission, { kind: "ADMIT" }>; now: Date; pool: Pool;
  tree: Pick<PostgresPublicTreeRepository, "join" | "joinCards" | "recordMaterial">; contributions: Pick<PostgresPublicDebateRepository, "recordPicks">;
  /** Throws when the debate cannot be read for the moment; null when it is not there to show. */
  readPublicPageForDig: (publicationRef: string, read: Readonly<{ sayUnavailable: true }>) => Promise<PublicPageForDig | null>;
  pageAtAdmission?: PageAtAdmission | null; readPageMark?: (publicationRef: string) => Promise<PublicPageMark | null>;
  pause?: (ms: number) => Promise<void>; clock?: () => number; log?: (line: string) => void; startDecision?: PublicDigStartDecision | null;
  onPrivateCopy?: (runId: string) => Promise<boolean> }>): Promise<string> {
  const log = input.log ?? ((line: string) => console.error(line));
  const say = (code: string): string => { log(JSON.stringify({ kind: "DEBATEAI_PUBLIC_DIG", code })); return code; };
  const { admission } = input;
  if (input.onPrivateCopy !== undefined) {
    const kept = await input.onPrivateCopy(input.childRunId).catch(() => null);
    if (kept !== false) return say(kept === null ? "PUBLIC_DIG_PRIVATE_COPY_UNREAD" : "PUBLIC_DIG_ON_PRIVATE_COPY");
  }
  try {
    // A dig on cards under the main question joins as any dig does, under the debate itself, on the first card's reference, with the others
    // recorded beside it in the same write. It joins by the hold Start made for this run; a run with none joins only while every card is free.
    const on = { ownerRef: input.ownerRef, publicationRef: admission.publicationRef, parentRunId: admission.parentRunId, childRunId: input.childRunId };
    const joined = admission.card === undefined ? await input.tree.join({ ...on, positionRef: admission.positionRef })
      : await input.tree.joinCards({ ...on, positionRefs: cardRefsOfDig(admission.card) });
    if (joined.outcome !== "JOINED" && joined.outcome !== "ALREADY") return say(`PUBLIC_DIG_${joined.outcome}`);
    const page = await pageForJoin(() => input.readPublicPageForDig(admission.publicationRef, { sayUnavailable: true }), input.pageAtAdmission ?? null,
      async () => await input.readPageMark?.(admission.publicationRef) ?? null, input.pause ?? ((ms) => new Promise((done) => { setTimeout(done, ms); })),
      input.clock ?? (() => performance.now()), say);
    if (page === null) return say("PUBLIC_DIG_PAGE_UNREAD");
    // The card's text goes into this dig's copy only: the runner writes the new path from it, never from what the dig sent. A card of the
    // page's own is read from the page the copy is made of, so a text corrected since the admission is copied as corrected.
    const cards = admission.card === undefined ? []
      : await Promise.all(cardsOfDig(admission.card).map(async (one) => ({ place: one.place, text: await cardTextOf(page.debate, one.place, async () => one.text) })));
    if (cards.some((one) => one.text === "")) return say("PUBLIC_DIG_CARD_GONE");
    const card = cards[0] === undefined ? undefined : { ...cards[0], ...(cards.length === 1 ? {} : { linked: cards.slice(1) }) };
    // An open point on a path goes in beside the path while the page still shows both; gone since the admission, the copy says nothing of it.
    const openPoint = openPointOnPage(page.debate, admission.openPoint);
    const copy = await sealedDigMaterial({ page, now: input.now, ...(card === undefined ? {} : { card }), ...(openPoint === undefined ? {} : { openPoint }), log,
      seal: (material) => sealFor(input.pool, input.childRunId, PUBLIC_MATERIAL_CARRIER, input.childRunId, material) });
    if (copy === null) return say("PUBLIC_DIG_NOT_SEALED");
    await input.tree.recordMaterial(input.childRunId, input.childRunId, admission.publicationRef, "DIG", copy.sealed);
    // Each pick keeps its author, words and suggestion id by Start's decision, and the decision that nothing was typed is stored with them,
    // in the same write (0255): the one fact the check after the dig reads, which the database requires for "nothing new".
    const kept = publicDigStartKept(admission.picks, input.startDecision);
    const picks = await withRunContentLease(input.pool, [input.childRunId], async () => {
      const sealedPicks = [];
      for (const [at, pick] of admission.picks.entries()) {
        const stored = kept.picks[at]!;
        const content = await encryptAttestedContentForRun(input.pool, input.childRunId, DIG_PICK_CARRIER, String(at + 1), { text: stored.text });
        if (content === null) return null;
        sealedPicks.push({ kind: pick.kind, suggestion_id: stored.suggestionId, place: pick.place, author: stored.author, content: content.envelope,
          attestation: content.attestation.toString("hex") });
      }
      return sealedPicks;
    });
    if (picks === null) return say("PUBLIC_DIG_NOT_SEALED");
    await input.contributions.recordPicks(input.ownerRef, input.childRunId, picks, kept.nothingTyped);
    return joined.outcome;
  } catch {
    return say("PUBLIC_DIG_NOT_JOINED");
  }
}

export type PublicReportPress =
  | Readonly<{ kind: "WRITING"; reportVersion: number }>
  | Readonly<{ kind: "ONGOING" }>
  | Readonly<{ kind: "NO_CARRIER" }>
  | Readonly<{ kind: "NOT_FOUND" }>;

/** Task 56h-port: the question line a report run keeps (sealed under its own key, as every run's): no person's words, and no ask it could match. */
export const PUBLIC_REPORT_RUN_QUESTION = "A report on a public debate";

/**
 * V4 start step, Task 56h-port (coordinator ruling of 8 Nov, option A; the owner's card: "The visitor's own report press keeps the material under the
 * visitor's run"): the port that gives a presser a run of their own to carry their report of a public debate nothing else can carry. Under the owner's
 * ask admission lease (one at a time per person): their report run of this debate if one is there (one a press that lost its race left unused, or the
 * one that carried their earlier report), else a new one, made through the one writer of encrypted runs on the presser's session. It is marked
 * (PUBLIC_REPORT_CARRIER_MARK, naming the debate) and has no battery row, so no work item is ever made for it and no debate ever runs on it: its envelope
 * basis is the mark alone, which no envelope parses from. Its settings version is the site's (the release key's number), so the runner charges its calls
 * to that version's guard. One per person and debate: one report at a time per debate, so two reports never share its spend.
 */
export function publicReportCarrierMaker(ports: Readonly<{
  readOwn: (ownerRef: string, publicationRef: string) => Promise<string | null>;
  startRun: (input: StartRunInput, admissionClient: PoolClient) => Promise<string>;
  withAdmissionLease: <T>(ownerRef: string, use: (admissionClient: PoolClient) => Promise<T>) => Promise<T>;
  site: Readonly<{ releaseKey: string; batteryVersion: string }>;
  now?: () => Date;
}>): (presser: Readonly<{ ownerRef: string; userId: string; sessionId: string; free: boolean }>, publicationRef: string) => Promise<string> {
  const registerVersion = parseReleaseKey(ports.site.releaseKey).siteVersion;
  return (presser, publicationRef) => ports.withAdmissionLease(presser.ownerRef, async (admissionClient) => {
    const kept = await ports.readOwn(presser.ownerRef, publicationRef);
    if (kept !== null) return kept;
    const mark = Object.freeze({ [PUBLIC_REPORT_CARRIER_MARK]: publicationRef });
    return ports.startRun({
      questionLine: PUBLIC_REPORT_RUN_QUESTION, principal: { kind: "server", userId: presser.userId, ownerRef: presser.ownerRef }, sessionId: presser.sessionId,
      callerScope: "ASKER", asOf: (ports.now ?? (() => new Date()))(), askerRiskTier: "casual", effectiveRiskTier: "casual", tierSource: "ASKER",
      tierProvenanceRef: "public-report-run", compositionBudgetTier: "low", depthParams: mark,
      // Budget spec §2.7: every production run start carries a plan tier: the presser's (the report row keeps its own free flag, 0147).
      planTier: presser.free ? "free" : "premium",
      // agent_count must be at least one; the run calls no maker of its own (the report's calls are the runner's public report lane's).
      discoveredPanel: [{ provider_ref: "public-report-run", maker: "none", model_id: "none", probe_evidence_ref: "00000000-0000-4000-8000-000000000000", probed_at: "1970-01-01T00:00:00.000Z" }],
      strangerSampleRate: 0, envelopeBasis: mark, registerVersion, releaseKey: ports.site.releaseKey, batteryVersion: ports.site.batteryVersion, batteryRows: [],
      askContract: mark
    }, admissionClient);
  });
}

/**
 * V4 start step, Task 56h: the copy holds nothing a report could be written from (no answer, no main answer, no path, no dig, no earlier report: a
 * debate published before its story was written). The owner, 7 Nov: "If nothing is investigated yet, then of course they need to spend money".
 */
export function nothingToWriteFrom(debate: PublicDebate, now: Date): boolean {
  const material = publicMaterialOf(debate, { now });
  return material.answer === null && material.main_answer === null && material.paths.length === 0 && material.digs.length === 0 && material.earlier_report === null;
}

/**
 * "Write a report" on a public debate: the writer's own press; the copy is sealed under the carrier so the runner can read it. A second press answers the same version.
 * V4 start step, Task 56h (owner, 7 Nov afternoon: "Yes, from what is there"): when no run of the debate's or of a dig's can carry it (its author left and nobody's dig
 * is here) and the copy holds something to write from, `ownCarrier` gives a run of the writer's own, made for this report; the database takes it only when it is
 * theirs, live, not the debate's, and no debate ever ran on it (0167). Absent, or nothing to write from: NO_CARRIER, as before.
 */
export async function pressPublicReport(input: Readonly<{ ownerRef: string; publicationRef: string; reportId: string; free: boolean; now: Date; pool: Pool;
  tree: Pick<PostgresPublicTreeRepository, "openReport" | "recordMaterial">; readPublicDebate: (publicationRef: string) => Promise<PublicDebate | null>;
  ownCarrier?: () => Promise<string | null> }>): Promise<PublicReportPress> {
  const debate = await input.readPublicDebate(input.publicationRef);
  if (debate === null) return Object.freeze({ kind: "NOT_FOUND" });
  const openWith = (ownRunId: string | null) => input.tree.openReport(input.ownerRef, input.publicationRef, input.reportId, input.free, ownRunId);
  let opened = await openWith(null);
  if (opened.outcome === "NO_CARRIER" && input.ownCarrier !== undefined && !nothingToWriteFrom(debate, input.now)) {
    const own = await input.ownCarrier();
    if (own !== null) opened = await openWith(own);
  }
  switch (opened.outcome) {
    case "NOT_PUBLIC": return Object.freeze({ kind: "NOT_FOUND" });
    case "ONGOING": return Object.freeze({ kind: "ONGOING" });
    case "NO_CARRIER": return Object.freeze({ kind: "NO_CARRIER" });
    case "WRITING": return Object.freeze({ kind: "WRITING", reportVersion: opened.reportVersion! });
    case "OPENED": {
      // Row-level security X29: a stranger's report of a public debate is sealed under the debate's own run key so the runner can read it, and that run is the
      // author's (or a digger's), which the runtime login does not see inside the stranger's request. The public check is open_public_report, above; only this seal
      // crosses. A carrier of the writer's own (Task 56h) needs no crossing; it takes the same one seal.
      const sealed = await crossAccount("X29", () => sealFor(input.pool, opened.carrierRunId!, PUBLIC_MATERIAL_CARRIER, opened.reportId!, publicMaterialOf(debate, { now: input.now })));
      if (sealed === null) return Object.freeze({ kind: "NO_CARRIER" });
      await input.tree.recordMaterial(opened.reportId!, opened.carrierRunId!, input.publicationRef, "REPORT", sealed);
      return Object.freeze({ kind: "WRITING", reportVersion: opened.reportVersion! });
    }
    default: return exhaustive(opened.outcome);
  }
}

/**
 * The digger's own page (decision 13): their rewrite of the path, as they alone see it, whatever the check said. Read from the parent's line, and only the row of this dig's own turn is opened, under this dig's own key: the first author's
 * private rewrites on the same line are never touched, and no run id leaves here. Null when it is not written, or when a review closed the row (the reader of the line gives no content then). A refused dig's row is hidden from others, not from its own digger. Never throws.
 */
export async function ownDigRewriteOf(pool: Pool, digRunId: string, parentRunId: string): Promise<NonNullable<AnswerContribution["rewrite"]> | null> {
  try {
    const line = await new PostgresPublicTreeRunnerRepository(pool).readLine(parentRunId);
    // 0196: the newest attempt's row is the dig's rewrite.
    const own = (line ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "PUBLIC_DIG" && entry.run_id.toLowerCase() === digRunId.toLowerCase()).at(-1);
    if (own === undefined || own.entry_id === null || own.content === null || (own.state !== "READY" && own.state !== "READY_WITH_RESERVATION")) return null;
    const opened = await openUnder(pool, digRunId, PATH_UPDATE_CARRIER, own.entry_id, own.content);
    const copy = pathCopyOf(opened, { ownRewrite: false, writtenAt: new Date(0).toISOString(), onRef: null });
    // The digger sees what their dig gave back on their own line, whatever the check said.
    return copy === null ? null : Object.freeze({ line: copy.line, summary: copy.summary, fate: copy.fate, what_changed: [...copy.what_changed],
      ...(isRecord(opened) ? digResultOfValue(opened) : {}),
      // 0260: served with no check, its second AI never asked, as the row's sealed text says.
      ...(isRecord(opened) && opened.not_checked === true ? { not_checked: true as const } : {}) });
  } catch {
    return null;
  }
}

/**
 * How the digger's own turn on the path stands, for their line (`contributionStateOf`): NONE (no turn yet), WRITING (a turn with no row: its rewrite being written, or
 * kept for a later try), READY (its rewrite stored), FAILED (stored as failed, for good); `since` when the turn was taken, or the row written. Read from the parent's
 * line, the dig's own turn only; nothing is opened. Never throws: NONE when unread.
 */
export type OwnDigStanding = Readonly<{
  state: "NONE" | "WRITING" | "READY" | "FAILED"; since: string | null;
  /** 0196: the newest turn's failure code, when it ended FAILED. */
  failureCode?: string | null;
  /** 0196: how many attempts the dig's last step had (1 when none was opened after the first), and whether the newest is still open. */
  attempts?: number;
  attemptOpen?: boolean;
}>;
export async function ownDigStandingOf(pool: Pool, digRunId: string, parentRunId: string): Promise<OwnDigStanding> {
  try {
    const line = await new PostgresPublicTreeRunnerRepository(pool).readLine(parentRunId);
    // 0196: the newest attempt's turn is the dig's; an earlier attempt's is history.
    const own = (line ?? []).filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "PUBLIC_DIG" && entry.run_id.toLowerCase() === digRunId.toLowerCase()).at(-1);
    const later = await new PostgresDigAttemptRunnerRepository(pool).read(digRunId).catch(() => []);
    const attempts = { attempts: 1 + later.length, attemptOpen: later.length > 0 };
    if (own === undefined) return Object.freeze({ state: "NONE", since: null, failureCode: null, ...attempts });
    if (own.state === "WRITING") return Object.freeze({ state: "WRITING", since: own.taken_at, failureCode: null, ...attempts });
    return Object.freeze({ state: own.state === "FAILED" ? "FAILED" : "READY", since: own.recorded_at ?? own.taken_at, failureCode: own.failure_code, ...attempts });
  } catch {
    return Object.freeze({ state: "NONE", since: null });
  }
}

/** What the page stores of a public report: the members the release before reads, and nothing else. */
export type PublicReportCopy = Omit<PublicReportVersion, "report_version" | "written_at" | "writer" | "state" | "web_checked" | "story_not_checked" | "answer_not_checked">;

/**
 * The page's copy of a public report, from what the runner sealed: its texts, its sources, its paths and whether it was shortened. The
 * release before reads a copy by parsing it whole against its own strict report, so the copy holds only those members: the reservation
 * (`state`) and the web flag (`web_checked`) the runner seals beside them stay in its sealed report, and the page works the web flag out
 * when it reads the copy (`withWebChecked`). Null: the sealed value does not open into a report.
 */
export function publicReportCopyOf(opened: unknown): PublicReportCopy | null {
  if (!isRecord(opened)) return null;
  const answer = InvestigationReportAnswerSchema.safeParse(opened.answer);
  const story = InvestigationReportStorySchema.nullable().safeParse(opened.story);
  const sources = InvestigationReportSourceSchema.array().safeParse(opened.sources);
  const paths = InvestigationReportPathSchema.array().optional().safeParse(opened.paths);
  if (!answer.success || !story.success || !sources.success || !paths.success) return null;
  return { answer: answer.data, story: story.data, sources: sources.data, ...(paths.data === undefined ? {} : { paths: paths.data }), shortened: opened.shortened === true };
}

/**
 * A report as the page serves it, with whether the debate it was written over rests on any page looked up on the web. A copy that says it
 * keeps its word. Otherwise the report's own sources decide: the runner calls a debate checked when its material held an extract, and the
 * report lists each such extract the contract accepts, so a listed source means a page was looked up. Two reports list none although a
 * page was looked up: one whose every extract the contract refused, and one too large to keep even its sources (`fittedReportContent`'s
 * last step). Both read as not checked: the page may say less than happened, never more.
 */
function withWebChecked(report: PublicReportVersion): PublicReportVersion {
  return report.web_checked === undefined ? { ...report, web_checked: report.sources.length > 0 } : report;
}

/* ----------------------------------------------------------------- the page's sweep */

export type PublicPageSweepDeps = Readonly<{
  pool: Pool;
  page: Pick<PostgresPublicPageRepository, "readChecksPassed" | "readPageOwed" | "readReportsOwed" | "recordReportCopy" | "recordSkip" | "readDigCardCount">;
  contributions: Pick<PostgresPublicDebateRunnerRepository, "settleCheck" | "recordPageUpdate">;
  tree: Pick<PostgresPublicTreeRepository, "readTreeOfRun">;
  contentCheck: PublicationContentCheck;
  /** The same check for a report, whose record names the report: `runId` here is the report's id (0149). */
  reportContentCheck: PublicationContentCheck;
  /** The publication's key, under its content lease, with the run its snapshot names. Null: it is not public now. */
  withPublicationKey: <T>(publicationRef: string, use: (cipher: PreparedPublicationCipher) => T) => Promise<T | null>;
  /**
   * The counts a copy of `digRunId`'s keeps for the page's totals line (./public-page-counts.ts readPageCounts, read on the sweep's
   * own login); null when the page is not public now. Absent: copies are written without counts.
   */
  pageCounts?: (input: Readonly<{ publicationRef: string; digRunId: string }>) => Promise<PageCounts | null>;
  /**
   * How long a publication check may stay unavailable: a contribution then stays private, a later text stays off the page. The digger paid for what waits, so it is
   * tried as long as a dig's own steps are (the runner's DIG_RESULT_RETRY), and their line says it is delayed meanwhile.
   */
  giveUpMs?: number;
  /** The same for a report: the writer waited and paid, so it is tried for longer. */
  reportGiveUpMs?: number;
  /**
   * 0250: the digs that went public with nothing new to check (the person typed nothing and the dig read no web page), and the record
   * of each of their texts copied with no check. Absent: every text above a dig's own rewrite is checked, as before.
   */
  digChecks?: Pick<PostgresDigCheckRunnerRepository, "readNothingNew" | "recordPageUnchecked">;
  /** The end game of a later version of the answer (`PublicEndGameSweep`). Absent: a version goes on the page as its plain text alone. */
  endGames?: PublicEndGameSweep;
  /** What the sweep remembers of a version's end game from pass to pass (`publicPageSweepMemory`); absent: nothing. */
  memory?: PublicPageSweepMemory;
  now?: () => Date;
  log?: (event: string, detail: Record<string, unknown>) => void;
}>;

/**
 * Stage 1, Task 13: what the sweep reads and writes for a later version's end game. `readEndGame` and `readNotebook`: the version's two parts,
 * by its own id, under the debate it is sealed under (0280); null when there is none, a throw when they cannot be read now. `recordPiece`: the
 * version's piece on the page (0281), before the version itself. `nodeIdsOf`: the points the page lists now; null when the page cannot be read
 * now, and the version then waits for the next pass. `changedByReview`: whether staff changed the page: no version's end game is served there
 * any more (`servedEndGameOf`), so none is read, checked or kept, and a version is never refused for a text no page would show.
 */
export type PublicEndGameSweep = Readonly<{
  changedByReview(publicationRef: string): Promise<boolean>;
  readEndGame(runId: string, version: string): Promise<EndGame | null>;
  readNotebook(runId: string, version: string): Promise<Notebook | null>;
  recordPiece(publicationRef: string, updateId: string, content: CryptoEnvelope): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND">;
  nodeIdsOf(publicationRef: string): Promise<readonly string[] | null>;
}>;

/**
 * What the sweep remembers of the versions still owed to a page, by their ids, from one pass to the next; a restart starts anew. `allowed`: a
 * version whose texts with its end game passed the check, by the digest of what was read, so a write that fails afterwards does not buy the
 * same check again. `plain`: a version whose check ran out of time with its end game; it is asked next, and goes on the page, as its plain
 * text. Ids and digests only; a version is forgotten once it is on the page, skipped or no longer owed.
 */
export type PublicPageSweepMemory = Readonly<{ allowed: Map<string, string>; plain: Set<string> }>;
export const publicPageSweepMemory = (): PublicPageSweepMemory => Object.freeze({ allowed: new Map<string, string>(), plain: new Set<string>() });
export const PUBLIC_PAGE_SWEEP_DEFAULTS = Object.freeze({ everyMs: 15_000, giveUpMs: 24 * 60 * 60_000, reportGiveUpMs: 24 * 60 * 60_000 });

/**
 * A judge that is down is no cost loop. Every sweep's check goes through this one: after an UNAVAILABLE (or a check that threw) no judge is called until a wait has passed, doubling from a minute
 * to an hour; the first answer the judge gives ends it. While the wait runs the sweeps read "unavailable" with no call, so each row's own give-up still comes by its age.
 */
export type BackedOffContentCheck = PublicationContentCheck & Readonly<{
  /** True while the wait runs: a check asked now calls no judge and reads "unavailable". */
  resting(): boolean;
}>;
/** What a sweep reads where no judge was called: the shared wait runs, or the item's turn has not come. */
const NOT_ASKED: PublicationCheckResult = Object.freeze({ outcome: "UNAVAILABLE", cause: "JUDGE_DEADLINE", not_asked: true });
export function backedOffContentCheck(check: PublicationContentCheck, input: Readonly<{ now?: () => number; firstWaitMs?: number; longestWaitMs?: number }> = {}): BackedOffContentCheck {
  const now = input.now ?? Date.now;
  const first = input.firstWaitMs ?? 60_000;
  const longest = input.longestWaitMs ?? 60 * 60_000;
  let wait = 0;
  let until = 0;
  const failed = (): void => { wait = wait === 0 ? first : Math.min(wait * 2, longest); until = now() + wait; };
  return { resting: () => now() < until, check: async (request) => {
    if (now() < until) return NOT_ASKED;
    let result: PublicationCheckResult;
    try {
      result = await check.check(request);
    } catch (error) {
      failed();
      throw error;
    }
    // A debate deleted while it was checked says nothing about the judge: the wait neither starts nor ends, and the others' checks go on.
    if (result.outcome === "UNAVAILABLE" && result.debate_gone === true) return result;
    if (result.outcome === "UNAVAILABLE") failed();
    else { wait = 0; until = 0; }
    return result;
  } };
}

const openUnder = (pool: Pool, runId: string, carrier: string, id: string, envelope: CryptoEnvelope | null): Promise<unknown> =>
  withRunContentLease(pool, [runId], () => decryptContentForRun<unknown>(pool, runId, carrier as never, id, envelope, null));

/** The strings a path's copy would put on the page, in the publication check's own lists. */
export function checkedPathSnapshot(copy: PublicPathCopy, positionRef: string): PublicDebate {
  return { contributions: [{ position_ref: positionRef, contributor: null, contributed_on: "2000-01-01", line: copy.line, summary: copy.summary, fate: copy.fate, what_changed: [...copy.what_changed],
    dig_paths: copy.dig_paths.map((path) => ({ ...path, points: [...path.points] })),
    // What the dig gave back goes public with its path, so the check reads it too.
    ...(copy.settled === undefined ? {} : { settled: copy.settled }), ...(copy.still_open === undefined ? {} : { still_open: copy.still_open }) }],
    // What it settled item by item is served on the path itself, so it stands in the paths' list.
    // The texts the page does not show have no list of their own, so they stand in the points' list, as a notebook's do.
    ...(copy.settled_items === undefined ? {} : { branches: { paths: [{ settled_items: copy.settled_items }],
      ...(copy.not_shown === undefined ? {} : { also_raised: copy.not_shown }) } }) } as unknown as PublicDebate;
}
/** The texts of what a path settles that its items do not say: each point not taken with its reason, never the point's id, and the line of a path that settled nothing. */
function textsNotShownOf(settles: PathSettles): readonly string[] {
  return [...new Set([...settles.not_taken.flatMap((one) => [one.what, one.why]), ...(settles.nothing_settled === null ? [] : [settles.nothing_settled])])];
}
/** The same for a version of the answer, with its piece. */
export function checkedAnswerSnapshot(segments: readonly string[], moved: string | undefined, piece: PublicEndGamePiece | null): PublicDebate {
  // The version's end game goes public with it, so the check reads it too (material.ts's `end_game` list), and so it reads every text of the
  // notebook kept beside it, which a dig on the page starts from: they have no list of their own, so they stand in the points' list.
  return { main_answer_update: { updated_at: "2000-01-01T00:00:00.000Z", segments: segments.map((text) => ({ text })), ...(moved === undefined ? {} : { moved }) },
    ...(piece === null ? {} : { end_game: piece.end_game, branches: { also_raised: notebookTextsOf(piece) } }) } as unknown as PublicDebate;
}
/** Every text of a piece's notebook, each once, without those its end game holds word for word (the check reads them there). */
function notebookTextsOf(piece: PublicEndGamePiece): readonly string[] {
  const read = new Set(stringsIn(piece.end_game));
  return [...new Set(piece.notebook.entries.flatMap((entry) => [entry.path, entry.text, entry.other, entry.what, entry.reason, entry.argument, entry.reply, entry.page?.title, entry.page?.site, entry.page?.link]))]
    .filter((text): text is string => typeof text === "string" && !read.has(text));
}
/**
 * A later version's piece: its own end game and the notebook it was written from (the page's own, or a visitor's dig on it: Ruling 36), without
 * how it was written and without a point the page does not list. Null: the version has no parts, or they are not of this very text. A read
 * that fails throws, and so does a page that cannot be read for its points: the row is written once, so never without them.
 */
async function endGamePieceOf(ports: PublicEndGameSweep, owed: PublicPageOwed, segments: readonly string[]): Promise<PublicEndGamePiece | null> {
  if (await ports.changedByReview(owed.publication_ref)) return null;
  const endGame = await ports.readEndGame(owed.sealed_run_id, owed.source_id);
  if (endGame === null || !sameTexts(endGamePlainTexts(endGame), segments)) return null;
  const notebook = await ports.readNotebook(owed.sealed_run_id, owed.source_id);
  if (notebook === null) return null;
  const nodeIds = await ports.nodeIdsOf(owed.publication_ref);
  if (nodeIds === null) throw new Error("PUBLIC_PAGE_UNREAD");
  const listed = new Set(nodeIds);
  const piece = versionPieceFrom(endGame, notebook);
  return PublicEndGamePieceSchema.parse({ ...piece,
    notebook: { ...piece.notebook, entries: piece.notebook.entries.map((entry) => ({ ...entry, node_ids: entry.node_ids.filter((id) => listed.has(id)) })) } });
}

/** A sealed rewrite or climb row as it goes on the page: only what the page shows, the person's verdict line and the suggestions left behind. */
export function pathCopyOf(value: unknown, input: Readonly<{ ownRewrite: boolean; writtenAt: string; onRef: string | null; positionRef?: string | null }>): PublicPathCopy | null {
  if (!isRecord(value) || !isRecord(value.text) || typeof value.text.line !== "string" || typeof value.text.summary !== "string" || !Array.isArray(value.what_changed)) return null;
  const fate = StoryFateSchema.safeParse(value.text.fate);
  if (!fate.success) return null;
  const points = (ref: unknown): readonly string[] => {
    const found = Array.isArray(value.public_points) ? value.public_points.find((entry: unknown) => isRecord(entry) && entry.position_ref === ref) as unknown : undefined;
    return isRecord(found) && Array.isArray(found.points) ? found.points.flatMap((point: unknown) => isRecord(point) && typeof point.text === "string" ? [point.text] : []) : [];
  };
  // The sources the runner listed beside a path's points (a row sealed before it listed them has none): each that keeps the page's shape, citing
  // only points the path has, as many as the page lists.
  const sources = (ref: unknown, count: number): readonly PublicDigSource[] => {
    const found = Array.isArray(value.public_points) ? value.public_points.find((entry: unknown) => isRecord(entry) && entry.position_ref === ref) as unknown : undefined;
    if (!isRecord(found) || !Array.isArray(found.sources)) return [];
    return found.sources.flatMap((source: unknown) => {
      const parsed = PublicDigSourceSchema.safeParse(source);
      return parsed.success && parsed.data.cited_by.every((place) => place <= count) ? [parsed.data] : [];
    }).slice(0, WEB_CONTRACT_LIMITS.publicDigPathSourcesMax);
  };
  // The points the runner found checked against the page their locator names (a row sealed before it kept them has none).
  const checkedOf = (ref: unknown): readonly unknown[] => {
    const found = Array.isArray(value.public_points) ? value.public_points.find((entry: unknown) => isRecord(entry) && entry.position_ref === ref) as unknown : undefined;
    return isRecord(found) && Array.isArray(found.checked) ? found.checked : [];
  };
  const result = input.ownRewrite ? digResultOfValue(value) : {};
  const settles = PathSettlesSchema.safeParse(value.settles);
  const digChecked: Array<Readonly<{ position_ref: string; points: readonly PublicDigCheckedPoint[] }>> = [];
  // Where each of the row's own paths stands among the copy's (a path the copy leaves out has no place), for the marks of edited texts.
  const placeOf = new Map<number, number>();
  const digPaths = !input.ownRewrite || !Array.isArray(value.dig_paths) ? [] : value.dig_paths.flatMap((path: unknown, at: number) => {
    if (!isRecord(path) || typeof path.position_ref !== "string" || typeof path.line !== "string") return [];
    const pathFate = StoryFateSchema.safeParse(path.fate);
    if (!pathFate.success) return [];
    placeOf.set(at, placeOf.size);
    const said = points(path.position_ref);
    const listed = sources(path.position_ref, said.length);
    // Only the marks the page may draw: each names a point and the listed page its locator names, which cites it; none where the result
    // rests on reasoning alone.
    const marks = publicDigCheckedPoints({ points: said, sources: listed, checked: checkedOf(path.position_ref) }, result.basis);
    if (marks.length > 0) digChecked.push({ position_ref: path.position_ref, points: marks });
    return [{ position_ref: path.position_ref, line: path.line, fate: pathFate.data, points: said, ...(listed.length === 0 ? {} : { sources: listed }) }];
  });
  return Object.freeze({ v: 1 as const, line: value.text.line, summary: value.text.summary, fate: fate.data, what_changed: value.what_changed.filter((sentence): sentence is string => typeof sentence === "string"),
    own_rewrite: input.ownRewrite, written_at: input.writtenAt, on_ref: input.onRef, dig_paths: digPaths, ...(digChecked.length === 0 ? {} : { dig_checked: digChecked }),
    // A dig's own rewrite under the main question on a card's reference. The page does not read this mark: it works out from the row which
    // copy adds the card's path, so a copy without it reads the same.
    ...(input.ownRewrite && input.onRef === null && isPublicAddedPathRef(input.positionRef ?? "") ? { added_path: true as const } : {}),
    // What the dig gave back, on its own rewrite: what the sealed text carries of it.
    ...result,
    // The end game, stage 2: what the path settles now, item by item, in the page's own shape; a row written without items has none.
    ...(settles.success ? { settled_items: settledItemsOf(settles.data) } : {}),
    ...(settles.success && !input.ownRewrite && textsNotShownOf(settles.data).length > 0 ? { not_shown: textsNotShownOf(settles.data) } : {}),
    // 0250: the texts its owner's version changed, named as the copy places them.
    ...(input.ownRewrite ? editedOfRow(value, placeOf) : {}),
    // 0260: a dig's own rewrite served with no check says so on the page; a climb's row never carries the mark.
    ...(input.ownRewrite && value.not_checked === true ? { not_checked: true as const } : {}) });
}

/**
 * 0250: the marks a row keeps of the texts its owner's version changed (`edited`, packages/judgement `applyDigVersion`), each named as the
 * page's copy places the text: a dig path's index is its place among the paths the copy keeps; a mark on a path the copy leaves out, or one
 * not in the contract's form, is dropped. Nothing when there is none.
 */
export function editedOfRow(value: Readonly<Record<string, unknown>>, placeOf: ReadonlyMap<number, number>): Readonly<{ edited?: readonly PublicDigTextEdit[] }> {
  if (!Array.isArray(value.edited)) return {};
  const edited = value.edited.flatMap((mark: unknown) => {
    if (!isRecord(mark) || typeof mark.pointer !== "string") return [];
    const parts = mark.pointer.split("/");
    const pointer = parts[0] !== "dig_paths" ? mark.pointer : (() => {
      const place = placeOf.get(Number.parseInt(parts[1] ?? "", 10));
      return place === undefined ? null : ["dig_paths", String(place), ...parts.slice(2)].join("/");
    })();
    const parsed = PublicDigTextEditSchema.safeParse({ pointer, by: mark.by });
    return parsed.success ? [parsed.data] : [];
  }).slice(0, DIG_CHECK_LIMITS.textsMax);
  return edited.length === 0 ? {} : { edited: Object.freeze(edited) };
}

/**
 * A sealed main-answer version as it goes on the page: its segments and what moved. Null: it holds no segments the page can show.
 */
export function publicAnswerCopyOf(value: unknown, writtenAt: string): PublicAnswerCopy | null {
  if (!isRecord(value) || !Array.isArray(value.segments) || !value.segments.every((segment) => typeof segment === "string")) return null;
  const moved = movedOf(value);
  return Object.freeze({ v: 1 as const, segments: value.segments as readonly string[], written_at: writtenAt, ...(moved === undefined ? {} : { moved }) });
}

/**
 * The publication check's recorder for a report on a public debate: its record names the report (0149's identity.public_report_check),
 * never a run, since 0081's record would name a debate whose owner wrote nothing.
 */
export function publicReportCheckRecorder(page: Pick<PostgresPublicPageRepository, "recordReportCheck">): PublicationCheckRecorder {
  return { record: (row) => page.recordReportCheck({ reportId: row.run_id, attemptedAt: row.attempted_at, outcome: row.outcome, failureCause: row.failure_cause,
    rules: row.rules, partKinds: row.part_kinds, ground: row.ground, judgeProviderRef: row.judge_provider_ref, judgeModelId: row.judge_model_id,
    policyVersion: row.policy_version, judgeCallCount: row.judge_call_count }) };
}

/** A page update's turn key (checksInTurn): the update's own id, apart from the run ids the other checks are keyed by. */
const PAGE_UPDATE_TURN_PREFIX = "page:";

/** A version's piece, sealed under the page's key and written; false when it could not be, told with a code and no text. */
async function pieceKept(deps: PublicPageSweepDeps, owed: PublicPageOwed, piece: PublicEndGamePiece, log: (event: string, detail: Record<string, unknown>) => void): Promise<boolean> {
  let code: string;
  try {
    const sealed = await deps.withPublicationKey(owed.publication_ref, (cipher) => cipher.encrypt(piece));
    const outcome = sealed === null ? "NOT_FOUND" : await deps.endGames!.recordPiece(owed.publication_ref, owed.source_id, sealed);
    if (outcome !== "NOT_FOUND") return true;
    code = outcome;
  } catch (error) {
    code = error instanceof Error ? error.name : "UNTYPED";
  }
  log("PUBLIC_PAGE_END_GAME_NOT_KEPT", { sourceId: owed.source_id, code });
  return false;
}

/** One pass. Never rejects; logs codes and ids only. */
export async function sweepPublicPage(deps: PublicPageSweepDeps): Promise<Readonly<{ settled: number; copied: number; reports: number; skipped: number }>> {
  const now = (deps.now ?? (() => new Date()))();
  const giveUp = deps.giveUpMs ?? PUBLIC_PAGE_SWEEP_DEFAULTS.giveUpMs;
  const reportGiveUp = deps.reportGiveUpMs ?? PUBLIC_PAGE_SWEEP_DEFAULTS.reportGiveUpMs;
  const tooOld = (at: string, limit: number): boolean => now.getTime() - Date.parse(at) >= limit;
  const log = (event: string, detail: Record<string, unknown>): void => { try { deps.log?.(event, detail); } catch { /* A failing log sink costs nothing. */ } };
  const refused = (result: PublicationCheckResult): boolean => result.outcome === "BLOCK" || result.outcome === "UNSURE";
  let settled = 0, copied = 0, reports = 0, skipped = 0;
  // 1. Passed by the check before 0250 (its mark): the publication check decides, on the very strings that would go public. The one check settles its own.
  for (const passed of await deps.page.readChecksPassed().catch(() => [])) {
    try {
      const opened = await openUnder(deps.pool, passed.dig_run_id, "identity.path_update", passed.update_id, passed.content);
      const copy = pathCopyOf(opened, { ownRewrite: true, writtenAt: now.toISOString(), onRef: null });
      if (copy === null) {
        await deps.contributions.settleCheck(passed.dig_run_id, "UNAVAILABLE", null);
        settled += 1;
        continue;
      }
      const result = await deps.contentCheck.check({ runId: passed.dig_run_id, snapshot: checkedPathSnapshot(copy, passed.position_ref ?? passed.update_id) });
      if (result.outcome === "ALLOW") await deps.contributions.settleCheck(passed.dig_run_id, "ALLOWED", null);
      else if (refused(result)) await deps.contributions.settleCheck(passed.dig_run_id, "REFUSED", null);
      else if (now.getTime() - Date.parse(passed.recorded_at) >= giveUp) await deps.contributions.settleCheck(passed.dig_run_id, "UNAVAILABLE", null);
      else continue;
      settled += 1;
    } catch (error) {
      log("PUBLIC_PAGE_CHECK_NOT_SETTLED", { runId: passed.dig_run_id, code: error instanceof Error ? error.name : "UNTYPED" });
    }
  }
  // 2. What allowed contributions wrote goes on the page, oldest first, each under the publication's key.
  const owedNow = await deps.page.readPageOwed().catch(() => null);
  const owedRows: readonly PublicPageOwed[] = owedNow ?? [];
  const memory = deps.memory ?? publicPageSweepMemory();
  const forget = (id: string): void => { memory.allowed.delete(id); memory.plain.delete(id); };
  if (owedNow !== null) {
    const stillOwed = new Set(owedNow.map((owed) => owed.source_id));
    for (const id of [...memory.allowed.keys(), ...memory.plain]) if (!stillOwed.has(id)) forget(id);
  }
  // 0250: a dig with nothing new to check goes public with no check, and so does what it changed above itself. Unread (null): all are checked.
  const nothingNewRead = deps.digChecks === undefined || owedRows.length === 0 ? new Set<string>()
    : await deps.digChecks.readNothingNew(owedRows.map((owed) => owed.dig_run_id)).catch(() => null);
  const nothingNew: ReadonlySet<string> = nothingNewRead ?? new Set<string>();
  for (const owed of owedRows) {
    try {
      let opened: unknown;
      try {
        opened = await openUnder(deps.pool, owed.sealed_run_id, owed.carrier, owed.source_id, owed.content);
      } catch {
        await deps.page.recordSkip(owed.source_id, owed.publication_ref, owed.kind, "KEY_GONE");
        skipped += 1;
        continue;
      }
      const writtenAt = new Date(owed.recorded_at).toISOString();
      let content: PublicPathCopy | PublicAnswerCopy | null;
      if (owed.kind === "PATH") {
        const on = owed.step === 0 ? await deps.tree.readTreeOfRun(await parentOfDig(deps.pool, owed.dig_run_id)) : null;
        content = pathCopyOf(opened, { ownRewrite: owed.step === 0, writtenAt, onRef: on?.dig_update_id ?? null, positionRef: owed.position_ref });
      } else {
        content = publicAnswerCopyOf(opened, writtenAt);
      }
      if (content === null) {
        await deps.page.recordSkip(owed.source_id, owed.publication_ref, owed.kind, "UNREADABLE");
        skipped += 1;
        continue;
      }
      // A version's end game goes on the page with it. Parts that cannot be read now wait for the next pass; past the give-up the version goes
      // without them, as its plain text; so does one whose check ran out of time with them.
      let piece: PublicEndGamePiece | null = null;
      if (owed.kind === "MAIN_ANSWER" && deps.endGames !== undefined && !memory.plain.has(owed.source_id)) {
        try {
          piece = await endGamePieceOf(deps.endGames, owed, (content as PublicAnswerCopy).segments);
        } catch (error) {
          log("PUBLIC_PAGE_END_GAME_UNREAD", { sourceId: owed.source_id, code: error instanceof Error ? error.name : "UNTYPED" });
          if (!tooOld(owed.recorded_at, giveUp)) continue;
        }
      }
      // A dig's own rewrite was checked before it was allowed; what the climb and the main answer wrote since has not been. But a release from before the
      // signs let one through as nothing new without asking whether the page showed what it was written on, and such a rewrite says nothing of it: it is
      // checked here. One of this release that names its rows was let through only once the page had taken them.
      // The record names the dig's run; the sweeps' turn is this update's own, so a failing update of a dig holds back no later one of it.
      // 0250: a dig allowed with nothing new to check has its texts above it copied with no check, each recorded as such first; never a version
      // with an end game, whose structure and notebook no check has read, nor a path in items (nobody read those when they were written), nor a text that
      // does not say the page showed all it was written on (`isFromShown`).
      const inItems = owed.kind === "PATH" && (content as PublicPathCopy).settled_items !== undefined;
      const ownRewrite = owed.kind === "PATH" && owed.step === 0;
      const judged = ownRewrite && !(saysNothing(opened) && (nothingNewRead === null || nothingNew.has(owed.dig_run_id.toLowerCase())));
      const unchecked = piece === null && !inItems && isFromShown(opened) && !ownRewrite && nothingNew.has(owed.dig_run_id.toLowerCase())
        && await deps.digChecks!.recordPageUnchecked(owed.source_id, owed.dig_run_id, owed.kind) !== "NOT_NOTHING_NEW";
      if (!judged && !unchecked) {
        const snapshot = owed.kind === "PATH" ? checkedPathSnapshot(content as PublicPathCopy, owed.position_ref ?? owed.source_id)
          : checkedAnswerSnapshot((content as PublicAnswerCopy).segments, (content as PublicAnswerCopy).moved, piece);
        // The very texts an earlier pass had allowed, before a write failed: that answer stands, and no judge is paid again.
        const digest = piece === null ? null : createHash("sha256").update(JSON.stringify(snapshot), "utf8").digest("hex");
        const result: PublicationCheckResult = digest !== null && memory.allowed.get(owed.source_id) === digest ? { outcome: "ALLOW" }
          : await deps.contentCheck.check({ runId: owed.dig_run_id, turnKey: `${PAGE_UPDATE_TURN_PREFIX}${owed.source_id}`, snapshot });
        if (refused(result)) {
          await deps.page.recordSkip(owed.source_id, owed.publication_ref, owed.kind, "REFUSED");
          forget(owed.source_id);
          skipped += 1;
          continue;
        }
        if (result.outcome !== "ALLOW") {
          if (piece !== null && ranOutOfTime(result)) memory.plain.add(owed.source_id);
          // A judge down this long: the page keeps its older text. What the person paid for stays in their own debate; the dig's page line says so beforehand.
          if (tooOld(owed.recorded_at, giveUp)) {
            await deps.page.recordSkip(owed.source_id, owed.publication_ref, owed.kind, "CHECK_UNAVAILABLE");
            forget(owed.source_id);
            skipped += 1;
          }
          continue;
        }
        if (digest !== null) memory.allowed.set(owed.source_id, digest);
      }
      // The totals line counts what the page shows: each copy keeps its dig's counts and those of the debate as published, read
      // now on this sweep's own login. A read that fails is tried on the next pass; past the give-up the copy goes without them
      // (the page then shows no totals line rather than one that leaves this dig out).
      let counts: PageCounts | null = null;
      if (deps.pageCounts !== undefined) {
        try {
          counts = await deps.pageCounts({ publicationRef: owed.publication_ref, digRunId: owed.dig_run_id });
        } catch (error) {
          log("PUBLIC_PAGE_COUNTS_UNREAD", { sourceId: owed.source_id, code: error instanceof Error ? error.name : "UNTYPED" });
          if (!tooOld(owed.recorded_at, giveUp)) continue;
        }
      }
      // Whether the dig this copy comes from ran on one company, from its own receipt, kept with the copy: the page's later-dig rule
      // reads it (a first debate's one-company notes drop once a several-company dig is on it). A read that fails waits for the next pass.
      // Beside it, for a main-answer version, whether another company's AI checked it.
      let oneCompany: boolean;
      let checkedElsewhere = false;
      try {
        oneCompany = await readRunReceiptOneCompany(deps.pool, owed.dig_run_id);
        checkedElsewhere = oneCompany && owed.kind === "MAIN_ANSWER"
          && (await versionsCheckedElsewhere(deps.pool, [{ update_id: owed.source_id, trigger_run_id: owed.dig_run_id }])).size > 0;
      } catch (error) {
        log("PUBLIC_PAGE_ONE_COMPANY_UNREAD", { sourceId: owed.source_id, code: error instanceof Error ? error.name : "UNTYPED" });
        continue;
      }
      // How many cards the dig that adds or changes a card's path was made of, kept with the copy. A read that fails is tried on the next
      // pass; past the give-up the copy goes without the number.
      let cards: number | null = null;
      if (owed.kind === "PATH" && owed.step === 0 && owed.position_ref !== null && isPublicAddedPathRef(owed.position_ref)) {
        try {
          cards = await deps.page.readDigCardCount(owed.dig_run_id);
        } catch (error) {
          log("PUBLIC_PAGE_CARDS_UNREAD", { sourceId: owed.source_id, code: error instanceof Error ? error.name : "UNTYPED" });
          if (!tooOld(owed.recorded_at, giveUp)) continue;
        }
      }
      // The piece first, then the version: the page never shows a version whose end game is still to come. One that cannot be written waits for
      // the next pass; past the give-up the version goes without it.
      if (piece !== null && !await pieceKept(deps, owed, piece, log) && !tooOld(owed.recorded_at, giveUp)) continue;
      const counted = counts === null ? content : { ...content, ...pageCountsCopyOf(counts) };
      const copy = { ...counted, ...(oneCompany ? { one_company: true as const, ...(checkedElsewhere ? { other_company_checked: true as const } : {}) } : {}),
        ...(cards !== null && cards > 1 ? { joined_count: cards } : {}) };
      const sealed = await deps.withPublicationKey(owed.publication_ref, (cipher) => cipher.encrypt(copy));
      if (sealed === null) continue;
      const stored = await deps.contributions.recordPageUpdate({ updateId: owed.source_id, publicationRef: owed.publication_ref, kind: owed.kind, positionRef: owed.position_ref, digRunId: owed.dig_run_id, content: sealed });
      if (stored.outcome === "RECORDED") { copied += 1; forget(owed.source_id); }
    } catch (error) {
      log("PUBLIC_PAGE_NOT_COPIED", { sourceId: owed.source_id, code: error instanceof Error ? error.name : "UNTYPED" });
    }
  }
  // 3. Reports: the same, under the publication's key.
  for (const owed of await deps.page.readReportsOwed().catch(() => [])) {
    try {
      let opened: unknown;
      try {
        opened = await openUnder(deps.pool, owed.carrier_run_id, PUBLIC_REPORT_CARRIER, owed.report_id, owed.content);
      } catch {
        await deps.page.recordSkip(owed.report_id, owed.publication_ref, "REPORT", "KEY_GONE");
        skipped += 1;
        continue;
      }
      const body = publicReportCopyOf(opened);
      if (body === null) {
        await deps.page.recordSkip(owed.report_id, owed.publication_ref, "REPORT", "UNREADABLE");
        skipped += 1;
        continue;
      }
      const result = await deps.reportContentCheck.check({ runId: owed.report_id, snapshot: { reports: [body] } as unknown as PublicDebate });
      if (refused(result)) {
        await deps.page.recordSkip(owed.report_id, owed.publication_ref, "REPORT", "REFUSED");
        skipped += 1;
        continue;
      }
      if (result.outcome !== "ALLOW") {
        // A judge down this long: this version never reaches the page, the debate is free again, and anyone may press once more.
        if (tooOld(owed.recorded_at, reportGiveUp)) {
          await deps.page.recordSkip(owed.report_id, owed.publication_ref, "REPORT", "CHECK_UNAVAILABLE");
          skipped += 1;
        }
        continue;
      }
      const sealed = await deps.withPublicationKey(owed.publication_ref, (cipher) => cipher.encrypt(body));
      if (sealed === null) continue;
      if (await deps.page.recordReportCopy(owed.publication_ref, owed.report_version, owed.report_id, sealed) === "RECORDED") reports += 1;
    } catch (error) {
      log("PUBLIC_REPORT_NOT_COPIED", { reportId: owed.report_id, code: error instanceof Error ? error.name : "UNTYPED" });
    }
  }
  return Object.freeze({ settled, copied, reports, skipped });
}

/**
 * THE SWEEPS' CHECKS IN TURN. Each sweep pass asks its checks list by list (sweepPublicPage's contributions, page updates and
 * AI-written reports, then sweepFreePublications' Free debates), each list oldest first, and all of them share one wait after
 * any failure (backedOffContentCheck). Alone, that lets one item whose own check always fails (an answer cut off or
 * unreadable each time) hold back every other: it is the first asked each time the wait ends, fails again and starts the
 * next wait, so nothing after it in any list is checked until it reaches its own give-up (24 h for a contribution, 24 h for
 * a report, none for a Free debate). So here:
 * - an item whose own check failed is not asked again until its own wait has passed, doubling from a minute to an hour as
 *   the shared wait does; an answer for it ends its wait;
 * - when the shared wait ends, the call goes first to the items the previous pass left unasked although they were due: one
 *   that never failed before one that failed, an older failure before a newer one. Once the judge has answered in a pass,
 *   every due item is asked in its list's order.
 * An item not asked reads "unavailable" and calls nothing, as during the shared wait, so each row's own give-up still comes
 * by its age. While the judge itself is down the shared wait still bounds the calls: one per wait, the items in turn.
 * Kept in memory and keyed by the row each check is for: its `turnKey` when it names one (a page update, whose run id is its
 * dig's, shared by every page update of that dig), else the run id it names (a report's carries its prefix, main.ts). An item
 * not asked in a whole round of the lists is forgotten (published, refused, given up or erased), and a restart starts again
 * from the lists' own order. A round is one pass, except while a list the sweeps read across passes has not come back to its
 * first row (`roundOpen`, the Free sweep's cursor): an item a pass did not ask may then lie further on, so it keeps its own
 * wait until the round ends.
 * The end-of-debate check a Free debate's gate runs itself, when no decision of that check is stored, goes before its
 * publication check, in the same turn and under the same key (`checkBefore`): when it cannot answer, the debate waits its
 * own doubling time as when the publication check cannot. A decision already stored is read outside the turns. Such a
 * check may take the whole background time (two minutes on the gate) before it fails, and the pass holds every other
 * sweep's work while it runs. So once one has failed in a pass, no other `checkBefore` is asked in that pass: those
 * debates are left owed, as during the shared wait, and are asked when the sweep reads them again (the next pass, or the
 * next round once more than a list's worth wait). A pass waits for at most one that fails.
 */
export type ChecksInTurn = Readonly<{
  /**
   * One pass of the sweeps: every check they ask through `check` belongs to it. `roundOpen`, read once the sweeps are done:
   * whether a list they read across passes has not yet come back to its first row; while it has not, no item's own wait is
   * forgotten. Without it, each pass is a round.
   */
  pass: <T>(sweeps: () => Promise<T>, roundOpen?: () => boolean) => Promise<T>;
  check: PublicationContentCheck;
  /**
   * Another check that goes before an item's publication check (the end-of-debate check a Free debate's gate runs itself,
   * synthesis-check/publish-gate.ts `ownCheckInTurn`), asked in the same turns under the same key. Null: the item's turn
   * has not come, or another such check already failed in this pass, and nothing was asked. An answer `failed` calls a failure starts or doubles the item's own wait, as an unavailable
   * publication check does. Any other answer changes nothing: only the publication check's own answer ends an item's wait
   * and tells the turns that the judge has answered.
   */
  checkBefore: <T>(key: string, check: () => Promise<T>, failed: (answer: T) => boolean) => Promise<T | null>;
}>;
export function checksInTurn(shared: BackedOffContentCheck, input: Readonly<{ now?: () => number; firstWaitMs?: number; longestWaitMs?: number }> = {}): ChecksInTurn {
  const now = input.now ?? Date.now;
  const first = input.firstWaitMs ?? 60_000;
  const longest = input.longestWaitMs ?? 60 * 60_000;
  /** Each item whose own check last failed: the turn of that failure, and its own wait. */
  const failed = new Map<string, Readonly<{ turn: number; wait: number; until: number }>>();
  let failures = 0;
  /** The earliest turn the previous pass left owed (0: an item that never failed; Infinity: none), and this pass's so far. */
  let owedBefore = Number.POSITIVE_INFINITY;
  let owed = Number.POSITIVE_INFINITY;
  let answered = false;
  /** Whether a `checkBefore` has failed in this pass: the pass then asks no other. */
  let beforeFailed = false;
  let asked = new Set<string>();
  /** Every item asked in the passes of this round so far. */
  let round = new Set<string>();
  const fail = (key: string): void => {
    const before = failed.get(key)?.wait;
    const wait = before === undefined ? first : Math.min(before * 2, longest);
    failures += 1;
    failed.set(key, Object.freeze({ turn: failures, wait, until: now() + wait }));
  };
  /** One check of an item, if its turn has come (null: not asked). `judge`: the publication check, whose answer ends the item's wait. */
  const inTurn = async <T>(rawKey: string, ask: () => Promise<T>, failedAnswer: (answer: T) => boolean, judge: boolean): Promise<T | null> => {
    const key = rawKey.toLowerCase();
    asked.add(key);
    const record = failed.get(key);
    if (record !== undefined && now() < record.until) return null;
    const turn = record?.turn ?? 0;
    if (shared.resting() || (!answered && turn > owedBefore) || (!judge && beforeFailed)) {
      owed = Math.min(owed, turn);
      return null;
    }
    let answer: T;
    try {
      answer = await ask();
    } catch (error) {
      fail(key);
      if (!judge) beforeFailed = true;
      throw error;
    }
    if (failedAnswer(answer)) {
      fail(key);
      if (!judge) beforeFailed = true;
    } else if (judge) {
      failed.delete(key);
      answered = true;
    }
    return answer;
  };
  return Object.freeze({
    pass: async <T>(sweeps: () => Promise<T>, roundOpen?: () => boolean): Promise<T> => {
      owed = Number.POSITIVE_INFINITY;
      answered = false;
      beforeFailed = false;
      asked = new Set();
      try {
        return await sweeps();
      } finally {
        owedBefore = owed;
        for (const key of asked) round.add(key);
        if (roundOpen?.() !== true) {
          for (const key of [...failed.keys()]) if (!round.has(key)) failed.delete(key);
          round = new Set();
        }
      }
    },
    check: Object.freeze({ check: async (request: Parameters<PublicationContentCheck["check"]>[0]): Promise<PublicationCheckResult> =>
      await inTurn(request.turnKey ?? request.runId, () => shared.check(request), (result) => result.outcome === "UNAVAILABLE", true)
        ?? NOT_ASKED }),
    checkBefore: <T>(key: string, check: () => Promise<T>, failedAnswer: (answer: T) => boolean): Promise<T | null> =>
      inTurn(key, check, failedAnswer, false)
  });
}

/**
 * THE FREE DEBATES' SWEEP: each finished Free debate whose ask carried the notice goes public after the end-of-debate check allows it, through the gate an owner's Publish passes,
 * and the publication check allows it, or stays private for good on the publication check's refusal (publishFreeDebate). While the end-of-debate check may still answer, cannot answer, or
 * flagged it with no staff approval, it keeps waiting; one it asks to delete is never published. An unavailable check records nothing: the next pass tries again, so a crash anywhere loses
 * nothing. It waits for the story for a while: a debate published a minute earlier would go out without its short answer.
 * Each pass reads the waiting debates from where the pass before stopped (`cursor`), as many as the database's list gives (FREE_PUBLICATIONS_LISTED), in the list's own order, and
 * starts again from the first once a read comes back short. So a debate flagged with no approval, or one whose deletion cannot finish yet, never keeps a newer one from being read:
 * every waiting debate is read once in each round of the list, and a flagged one a staff member approved meanwhile goes public on its next turn. A restart starts from the first.
 * The pass gives checksInTurn the cursor (`roundOpen`: not back at the first yet), so a debate whose own check keeps failing keeps its own wait while the cursor reads past it.
 */
const FREE_PUBLICATIONS_LISTED = 100;
/** Where the next pass of the Free sweep reads from: the last debate the pass before read, or null for the first. One per process. */
export type FreeSweepCursor = { after: Readonly<{ notice_at: string; run_id: string }> | null };
export const freeSweepCursor = (): FreeSweepCursor => ({ after: null });
export type FreeSweepDeps = Readonly<{
  contributions: Pick<PostgresPublicDebateRunnerRepository, "readFreeToPublishAfter" | "refuseFree">;
  cursor: FreeSweepCursor;
  publishOne: (waiting: Readonly<{ run_id: string; owner_ref: string; notice_at: string }>) => Promise<string>;
  log?: (event: string, detail: Record<string, unknown>) => void;
}>;
export async function sweepFreePublications(deps: FreeSweepDeps): Promise<Readonly<{ listed: number; published: number }>> {
  let published = 0;
  const waiting = await deps.contributions.readFreeToPublishAfter(FREE_PUBLICATIONS_LISTED, deps.cursor.after).catch(() => null);
  if (waiting === null) return Object.freeze({ listed: 0, published });
  const last = waiting.at(-1);
  deps.cursor.after = waiting.length < FREE_PUBLICATIONS_LISTED || last === undefined ? null : { notice_at: last.notice_at, run_id: last.run_id };
  for (const row of waiting) {
    try {
      const outcome = await deps.publishOne(row);
      if (outcome === "PUBLISHED") published += 1;
      deps.log?.("FREE_PUBLICATION", { runId: row.run_id, outcome });
    } catch (error) {
      deps.log?.("FREE_PUBLICATION_NOT_FINISHED", { runId: row.run_id, code: error instanceof Error ? error.name : "UNTYPED" });
    }
  }
  return Object.freeze({ listed: waiting.length, published });
}
export const FREE_PUBLICATION_STORY_WAIT_MS = 30 * 60_000;

/** The debate a dig was dug from: the contribution's parent. */
async function parentOfDig(pool: Pool, digRunId: string): Promise<string> {
  const next = (await pool.query<{ next: { parent_run_id: string } | null }>("SELECT identity.read_public_climb_next($1) AS next", [digRunId])).rows[0]?.next;
  return next?.parent_run_id ?? digRunId;
}
