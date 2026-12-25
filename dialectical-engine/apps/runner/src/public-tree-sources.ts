import {
  StoryFateSchema, cutQuoteAtWordEdge, isPublicAddedPathRef, publicAddedPathPlaceOf, readingLevelOf, type PublicMaterial, type PublicMaterialPath, type StoryFate
} from "@debateai/contract";
import {
  MAIN_ANSWER_UPDATE_CARRIER, PATH_UPDATE_CARRIER, PostgresDigAttemptRunnerRepository, PostgresPathResultsRepository, PUBLIC_ANSWER_UPDATE_CARRIER, PUBLIC_DIG_INPUT_CARRIER, PostgresDigPicksRunnerRepository, PostgresPublicDebateRunnerRepository, PostgresPublicReviewRepository,
  PostgresPublicTreeRunnerRepository, PostgresTreeUpdateRunnerRepository, RunRepository, decryptContentForRun, encryptAttestedContentForRun, withRunContentLease,
  type MainAnswerTimeRead, type MainAnswerUpdateRead, type PathLineEntry, type Pool, type PublicContributionRead, type WebSealed
} from "@debateai/db";
import { TypedDomainError, questionLanguageOf, type QuestionLanguage, type ReadingLevel } from "@debateai/kernel";
import { NO_ROW_ID, isFromShown, pageKeepsPartsOf, saysNothing, versionsShownOf, withShownMark, withUnshownMark, withoutUnshownMark } from "@debateai/serve";
import { MAIN_ANSWER_PAGE_REVIEWED } from "./dig-retry.js";
import type { EndGameBasis, InvestigationCloseInput } from "./investigation-close.js";
import type { DossierDig, DossierInput, DossierPath, DossierSource, DossierText } from "./investigation-dossier.js";
import type { MainAnswerContent, TreeUpdatePorts } from "./path-climb.js";
import { childStatementOf, type PathRewriteDigPath, type PathRewriteExtract, type PathRewriteParentPath, type PathRewritePoint } from "./path-rewrite-material.js";
import type { PathRewriteContent, PathRewriteDig, PathRewriteSources } from "./path-rewrite.js";
import { asThePageShows, itemsOfRow, openPublicMaterial, postgresPathRewriteSources, storedDigPathsOf, storedResultDigPathsOf } from "./path-rewrite-sources.js";
import { readPublicDigChecked, readPublicDigSources } from "./public-dig-sources.js";
import {
  alsoSettledOf, noOwnPages, ownFindingsOf, pageTextTimeOf, publicEndGameBasisOf, publicItemsBeforeOf, publicPointDugOf, sealedPartsOf, settlesMemberOf, versionPartsOf, type EarlierAnswer,
  type StoredPathRewriteText, type VersionFound
} from "./public-end-game.js";
import { isUncheckedLevel, ownerOfRun, pageListsOf, pageTakesOf } from "./own-page-rows.js";
import { digEndGameOfAskContract } from "./result-debate.js";
import { readReplayBook, readTrySubjects, waiveRedoneCalls } from "./run-replay.js";

/**
 * THE PUBLIC TREE'S SOURCES (plan 2026-10-31-r22-owner-changes decisions 13 and 22; migration 0147). What a dig on a public debate reads, whoever it belongs to, whether or not the
 * first author is still here. The rule is short: THE PUBLIC COPY, AND NOTHING ELSE.
 *  - The API read the page under the publication's key and sealed it again under the dig's own run key (`identity.public_material`). Everything about the debate comes from that row:
 *    the question, the answer, the paths and their points. So a stranger's prompts cannot hold the author's private digs, their purpose lines, or another digger's refused dig, and a
 *    root whose key is gone costs nothing. The page's ids are all it names: never a run id.
 *  - The one thing newer than the copy: a contribution ALLOWED after the copy was made, on the path line 0138 keeps, opened under its digger's key. Only a row whose contribution is
 *    ALLOWED counts; the author's private rewrites on the same line, and a held or refused dig, never do. The newer of the two wins (`written_at`); a digger who erased their account
 *    leaves no row, and the page's copy of their text stands.
 *  - OF ANOTHER PERSON'S WORK, ONLY WHAT THE PAGE SHOWS (the owner's rule of 24 December 2026): a text or a version of theirs that still waits for the page's check is theirs alone, so it
 *    is not opened and the one the page shows stands. The debate's first author is another person to a visitor, and a visitor to them. The digger's own earlier public texts are read
 *    while they wait too. `rowsOn` holds the rule for the paths' texts, `pageCheckReader` for the versions of the answer.
 *  - What the dig made of itself (its picks, its stored paths) is its own, under its own key.
 * WHY THE LINE IS SAFE TO READ: 0147's identity.read_public_path_line lists every row of a path, private ones too, to the runner's login (a request connection gets only its own runs'
 * rows since 0171), and the runner holds every live key, so this is a rule of code, not a
 * key boundary. It holds in one place: `allowedRowsOf` is the only reader of those rows' text here, and it opens a row only when it is a PATH_UPDATE whose dig's contribution is ALLOWED. A 0134
 * rewrite of the author's is never opened; its id may stand as a turn's "based on", which is bookkeeping and carries no text. tests/integration/public-tree-flow.test.ts holds this.
 * THE MAIN ANSWER: while the root's key lives, 0138's row under the root's key, so its author's page shows it too. Once it is gone, 0147's row under the dig's key. Either way the API's
 * sweep copies it to the page, under the publication's key. That sweep checks it first: a version it did not let through is never opened for a later dig on the public page
 * (`pageCheckReader`). The first author's own page and private digs do not go through here: ./own-page-rows.ts says what of the public page they read.
 */

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const unread = (what: string): never => { throw new TypedDomainError("PUBLIC_TREE_SOURCE_UNREAD", what); };

/** The copy sealed for this dig or this report's carrier. It lives with the private dig's sources, which stop at a person's own public dig and read its copy too. */
export { openPublicMaterial };

/** A path's points as the writer reads them (also a private copy's). */
export const pointsOfPath = (path: PublicMaterialPath): readonly PathRewritePoint[] => Object.freeze(path.points.map((point) => Object.freeze({
  id: point.id, text: point.text, onId: point.on_id, side: point.side, trust: null, disputed: point.disputed })));
/** A path's sources as the report reads them: each by the point that cites it. */
const dossierSourcesOfPath = (path: PublicMaterialPath): readonly DossierSource[] => Object.freeze(path.extracts.map((extract) => Object.freeze({
  pointId: extract.point_id, site: extract.site, link: extract.link, title: extract.title, quote: cutQuoteAtWordEdge(extract.quote), line: extract.note,
  code: extract.label })));
/** A path's extracts as the writer reads them (also the private copy's). */
export const extractsOfPath = (path: PublicMaterialPath): readonly PathRewriteExtract[] => Object.freeze(path.extracts.map((extract) => Object.freeze({
  pointId: extract.point_id, label: extract.label, site: extract.site, title: extract.title, quote: extract.quote, ...(extract.note === null ? {} : { note: extract.note }) })));

/** The dig's own paths as its settled run stored them, with each cited extract read again by its label (decision 6: its own passages, right after it). */
export async function readPublicDigInput(pool: Pool, digRunId: string, extractsOf: PathRewriteSources["digExtractsOf"]): Promise<Readonly<{ workItemId: string; digPaths: readonly PathRewriteDigPath[] }> | null> {
  const row = await new PostgresPublicTreeRunnerRepository(pool).readDigInput(digRunId);
  if (row === null) return null;
  const opened = await withRunContentLease(pool, [digRunId], () => decryptContentForRun<unknown>(pool, digRunId, PUBLIC_DIG_INPUT_CARRIER, digRunId.toLowerCase(), row.content, null));
  const stored = storedDigPathsOf(opened);
  const extracts = extractsOf === undefined ? new Map() : await extractsOf(digRunId, stored.flatMap((path) => path.points.map((point) => point.id)));
  return Object.freeze({ workItemId: row.work_item_id, digPaths: storedDigPathsOf(opened, extracts) });
}

/** A path of the debate or of an allowed dig, by the map's id. */
export function publicPathOf(material: PublicMaterial, positionRef: string): PublicMaterialPath | null {
  const key = positionRef.toLowerCase();
  return material.paths.find((path) => path.ref.toLowerCase() === key)
    ?? material.digs.flatMap((dig) => dig.paths).find((path) => path.ref.toLowerCase() === key) ?? null;
}

/**
 * The card under the main question a path is added from, as the path its first dig starts from: the card's text as its line, no summary, no
 * points and no sources. Nothing weighed it as a path yet, so it has no fate: SET_ASIDE stands in only because the copy's shape and the
 * line's row need one. It is never sent to a writer (`publicParentPathOf` marks the path new, and the v4 writer's material gives a new path
 * no fate) and never shown: the page shows the dig's result word for an added path. The text is the one the API sealed into this dig's copy when it admitted the
 * dig (`card`: what would change the answer and an objection from the page, a path left out before Start from the debate's owner's own list); a
 * copy without it (sealed before copies carried it, or another dig's) falls back to what would change the answer as the copy holds it. Never the
 * dig's own picks: those are the person's words, whatever place they were sent for. Null for a reference that names no card and for a card whose
 * text is not found: nothing is made up. A dig of several linked cards starts from the words of them all, a line each, in the copy's order.
 */
export function addedCardPathOf(material: Pick<PublicMaterial, "answer" | "card">, positionRef: string): PublicMaterialPath | null {
  const place = publicAddedPathPlaceOf(positionRef);
  if (place === null) return null;
  const card = material.card?.place === place ? material.card : undefined;
  const text = [card?.text ?? (place === "w" ? material.answer?.change : undefined) ?? "", ...(card?.linked ?? []).map((one) => one.text)]
    .map((words) => words.trim()).filter((words) => words !== "").join("\n");
  return text === "" ? null
    : Object.freeze({ ref: positionRef, story_line: text, story_fate: "SET_ASIDE", line: text, summary: null, fate: "SET_ASIDE", written_at: null, points: [], extracts: [] });
}

/** The dig's own stored paths as a path of the copy's shape, for its own rewrite's first level and a climb through it. */
const ownPathOf = (paths: readonly PathRewriteDigPath[], positionRef: string): PublicMaterialPath | null => {
  const found = paths.find((path) => path.positionRef.toLowerCase() === positionRef.toLowerCase());
  return found === undefined ? null : { ref: found.positionRef, story_line: found.statement, story_fate: "SET_ASIDE", line: found.statement, summary: null, fate: "SET_ASIDE", written_at: null,
    points: found.points.map((point) => ({ id: point.id, text: point.text, on_id: point.onId, side: point.side, disputed: point.disputed })), extracts: [] };
};

/** What a path says now, as a dossier holds it. */
const textAloneOf = ({ written_at: _at, ...text }: RowText & Readonly<{ written_at: string }>): DossierText => Object.freeze(text);
/** A row's sealed text, with the items it settles when it names any (`itemsOfRow`). */
export type RowText = Readonly<{ line: string; summary: string; fate: StoryFate }> & Pick<DossierText, "items">;
export type NewerTexts = ReadonlyMap<string, RowText & Readonly<{ written_at: string }>>;

/**
 * The path's newest public text, whichever is newer: the copy's, or an allowed contribution's since. A path the copy and the dig's own paths
 * do not hold may be one a dig adds from a card under the main question (`addedCardPathOf`): its first dig starts from the card, and it is new
 * (`newPath`) unless an allowed contribution already wrote it. Anything else is unread. The dig's own paths are read only when the copy found
 * nothing.
 */
export async function publicParentPathOf(input: Readonly<{ material: PublicMaterial; positionRef: string; ownPaths: () => Promise<readonly PathRewriteDigPath[]>;
  newer: () => Promise<NewerTexts> }>): Promise<PathRewriteParentPath> {
  const { positionRef } = input;
  const known = publicPathOf(input.material, positionRef) ?? ownPathOf(await input.ownPaths(), positionRef);
  const path = known ?? (isPublicAddedPathRef(positionRef) ? addedCardPathOf(input.material, positionRef) : null) ?? unread("public path");
  const after = (await input.newer()).get(positionRef.toLowerCase());
  const useNewer = after !== undefined && (path.written_at === null || after.written_at > path.written_at);
  return Object.freeze({ positionRef, answerVersion: 1, line: useNewer ? after.line : path.line, summary: useNewer ? after.summary : path.summary, fate: useNewer ? after.fate : path.fate,
    points: pointsOfPath(path), extracts: extractsOfPath(path), ...(known === null && !useNewer ? { newPath: true as const } : {}),
    ...(known === null && !useNewer && input.material.card?.linked !== undefined ? { cardsTogether: true as const } : {}) });
}

/** The path a public dig rewrites as its copy holds it, else the card under the main question it adds a path from; null when neither is found. */
export function publicPathBeforeOf(material: PublicMaterial, positionRef: string): PublicMaterialPath | null {
  const path = publicPathOf(material, positionRef);
  if (path !== null || !isPublicAddedPathRef(positionRef)) return path;
  return addedCardPathOf(material, positionRef);
}

/** A row's sealed text (line, summary, fate, and its items), or null when it has none (also the private copy's rows). */
export const textOfContent = (value: unknown): RowText | null => {
  if (!isRecord(value) || !isRecord(value.text)) return null;
  const fate = StoryFateSchema.safeParse(value.text.fate);
  return typeof value.text.line === "string" && typeof value.text.summary === "string" && fate.success
    ? Object.freeze({ line: value.text.line, summary: value.text.summary, fate: fate.data, ...itemsOfRow(value) }) : null;
};

/**
 * A row of the line is a public text only when its dig's contribution is ALLOWED: the author's private rewrites and a held or refused dig never are. Nor is
 * a level above that came out unchanged (`isUncheckedLevel`): the text before it stands.
 */
type AllowedRow = Readonly<{ entry: PathLineEntry; content: unknown; text: RowText }>;
/**
 * A line's rows as one dig may read them, oldest first; `unsure`: those left out of which it cannot be told whether the page shows them, or what they
 * say; `gone`: the paths (lower case) whose text on the page has no row to read, so the page's copy says it.
 */
type LineRows = Readonly<{ rows: readonly AllowedRow[]; unsure: readonly PathLineEntry[]; gone: ReadonlySet<string> }>;
/** Of such rows, each path's newest text. */
const newestTextsOf = (rows: readonly AllowedRow[]): NewerTexts =>
  new Map(rows.map(({ entry, text }) => [entry.position_ref.toLowerCase(), { written_at: entry.recorded_at!, ...text }] as const));
/**
 * Every such row that `mayRead` lets the dig read, oldest first, with what it says and all its sealed text holds. No other is opened. `unopened` is told
 * of one that does not open now, but not of one whose private content was erased: that one is gone.
 */
async function allowedRowsOf(pool: Pool, line: readonly PathLineEntry[],
  mayRead: (entry: PathLineEntry, contribution: PublicContributionRead) => Promise<boolean>, unopened: (entry: PathLineEntry) => void): Promise<readonly AllowedRow[]> {
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const allowed = new Map<string, PublicContributionRead | null>();
  const rows: AllowedRow[] = [];
  for (const entry of line) {
    if (entry.source !== "PATH_UPDATE" || entry.held || entry.hidden || entry.entry_id === null || entry.content === null || entry.recorded_at === null
      || (entry.state !== "READY" && entry.state !== "READY_WITH_RESERVATION")) continue;
    const key = entry.run_id.toLowerCase();
    if (!allowed.has(key)) {
      const read = await contributions.readContribution(entry.run_id);
      allowed.set(key, read?.outcome === "ALLOWED" ? read : null);
    }
    const contribution = allowed.get(key) ?? null;
    if (contribution === null || isUncheckedLevel(entry) || !await mayRead(entry, contribution)) continue;
    const opened = await withRunContentLease(pool, [entry.run_id], () => decryptContentForRun<unknown>(pool, entry.run_id, PATH_UPDATE_CARRIER, entry.entry_id!, entry.content, null)).catch((error: unknown) => {
      if (!(error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED")) unopened(entry);
      return null;
    });
    const text = textOfContent(opened);
    if (text !== null) rows.push(Object.freeze({ entry, content: opened, text }));
  }
  return rows;
}

/** The dig's level, by walking its contributions up. */
async function levelOf(tree: PostgresPublicTreeRunnerRepository, runId: string): Promise<number> {
  let level = 0;
  let at: string | null = runId;
  while (at !== null && level < 12) {
    const next = await tree.readClimbNext(at);
    if (next === null) break;
    level += 1;
    at = next.parent_run_id;
  }
  return level;
}

/**
 * The dossier the report's own writer reads, from the copy alone (decisions 13 and 26). `newer`: paths written since the copy; `own`: the dig that triggered this version, not yet on
 * the page. Run ids never appear: the page's references name every dig.
 */
export function dossierFromMaterial(material: PublicMaterial, input: Readonly<{
  newer?: NewerTexts;
  own?: DossierDig;
  earlier: Readonly<{ version: number; segments: readonly string[] }> | null;
  /** The reading level the writer is told; absent: none (the copy holds none of its own). */
  readingLevel?: ReadingLevel | null;
  /** Only for a dig that writes the whole answer again (`endGameTreeOf`); absent: every member as before. */
  endGame?: EndGameTree;
}>): DossierInput {
  const { endGame } = input;
  const current = (path: PublicMaterialPath): DossierText | null => {
    const newer = input.newer?.get(path.ref.toLowerCase());
    if (newer !== undefined && (path.written_at === null || newer.written_at > path.written_at)) return textAloneOf(newer);
    return path.written_at === null ? null : Object.freeze({ line: path.line, summary: path.summary, fate: path.fate });
  };
  // A path a dig added from a card under the main question after the copy was made is one of the debate's own first-level paths, at its
  // newest text, with no published points: the main answer's writer weighs it beside the others. It starts as its card where the copy
  // holds the card's text, as the copy's own added paths do.
  const added: readonly DossierPath[] = [...(input.newer ?? new Map<string, never>())]
    .filter(([ref]) => isPublicAddedPathRef(ref) && !material.paths.some((path) => path.ref.toLowerCase() === ref))
    .map(([ref, text]) => {
      const card = addedCardPathOf(material, ref);
      return Object.freeze({ ref, storyLine: card?.story_line ?? text.line, storyFate: card?.story_fate ?? text.fate, points: Object.freeze([]), sources: Object.freeze([]),
        current: textAloneOf(text) });
    });
  const paths: readonly DossierPath[] = Object.freeze([...material.paths.map((path) => Object.freeze({
    ref: path.ref, storyLine: path.story_line, storyFate: path.story_fate, points: pointsOfPath(path),
    sources: dossierSourcesOfPath(path),
    current: current(path)
  })), ...added]);
  // The dig that added a path from a card under the main question (the copy's first on that reference under the main question) did not
  // rewrite a path: before it there was the card, whose text the copy holds for what would change the answer and for the card the copy's own
  // dig was admitted on, else nothing.
  const addingDigs = new Set(material.paths.filter((path) => isPublicAddedPathRef(path.ref))
    .map((path) => material.digs.find((dig) => dig.parent_ref === null && dig.position_ref === path.ref)?.ref));
  const digs: readonly DossierDig[] = Object.freeze(material.digs.map((dig) => {
    const card = addingDigs.has(dig.ref) ? addedCardPathOf(material, dig.position_ref) : undefined;
    const before = card === undefined ? publicPathOf(material, dig.position_ref) : null;
    // The card the adding dig took (its place from the path's reference), and what the dig gave back when its copy carries it.
    const place = addingDigs.has(dig.ref) ? publicAddedPathPlaceOf(dig.position_ref) : null;
    const digPaths: readonly PathRewriteDigPath[] = Object.freeze(dig.paths.map((path) => Object.freeze({ positionRef: path.ref, statement: path.line,
      points: pointsOfPath(path), extracts: extractsOfPath(path) })));
    return Object.freeze({
      runId: dig.ref, parentRunId: dig.parent_ref ?? material.publication_ref, positionRef: dig.position_ref, level: dig.level, finishedAt: dig.contributed_at, picks: Object.freeze([]),
      rewrite: Object.freeze({ rewriteId: dig.ref, recordedAt: dig.contributed_at, state: "READY" as const,
        // A path made from a card had no fate before: the dossier gives the card's words and marks the path new (the SET_ASIDE here is
        // the type's placeholder, never written into the material).
        before: card !== undefined ? Object.freeze({ line: card?.line ?? "", summary: null, fate: "SET_ASIDE" as const })
          : Object.freeze({ line: before?.story_line ?? dig.line, summary: null, fate: before?.story_fate ?? dig.fate }),
        ...(card !== undefined ? { beforeIsCard: true as const } : {}),
        after: Object.freeze({ line: dig.line, summary: dig.summary, fate: dig.fate }),
        whatChanged: Object.freeze([...dig.what_changed]), view: null,
        digPaths: Object.freeze(dig.paths.map((path) => Object.freeze({ positionRef: path.ref, line: path.line, fate: path.fate }))) }),
      // A dig's sources stay with its own paths' points (their ids name the dig), so its codes never meet another dig's.
      ownMaterial: Object.freeze({ answer: Object.freeze([]), paths: digPaths, sources: Object.freeze(dig.paths.flatMap(dossierSourcesOfPath)) }),
      ...(place === null || card === undefined || card === null ? {} : { card: Object.freeze({ place, text: card.line }) })
    });
  }));
  const tree = Object.freeze({
    question: Object.freeze({ line: material.question, place: null, time: null, purpose: null, readingLevel: input.readingLevel ?? null, language: publicLanguageOf(material) }),
    first: Object.freeze({ runId: material.publication_ref, answer: material.answer, paths }),
    digs: input.own === undefined ? digs : Object.freeze([...digs, input.own]),
    earlier: input.earlier
  });
  return endGame === undefined ? tree : endGameTreeOf(tree, material, endGame);
}

/** The first debate's run, by which a climb names where it ends, and what a card's digs say beside the path they made (`alsoSettledOf`). */
export type EndGameTree = Readonly<{ rootRunId: string; alsoSettled: ReadonlyMap<string, readonly string[]> }>;
/**
 * The tree as an end game's update reads it (./end-game-after-dig.ts), which finds the dug path by the run it was argued in and its id there:
 * the first debate stands under its run, as the climb names it, where every other reader has the page's reference; and a path a card made is
 * marked as one a dig added to it, one path a card whatever was dug from it. A path nobody wrote again says what it said (`current` left out);
 * null would say it has no answer, which a page never tells. Nothing of this is in the material any AI reads.
 */
function endGameTreeOf(tree: DossierInput, material: PublicMaterial, { rootRunId, alsoSettled }: EndGameTree): DossierInput {
  const paths = tree.first.paths.map((path): DossierPath => {
    const { current, ...said } = path;
    const place = publicAddedPathPlaceOf(path.ref);
    const card = addedCardPathOf(material, path.ref);
    const also = alsoSettled.get(path.ref) ?? [];
    return Object.freeze({ ...said, ...(current === null || current === undefined ? {} : { current }),
      ...(place === null ? {} : { added: Object.freeze({ runId: rootRunId, pathId: path.ref, name: path.ref, question: path.storyLine, places: Object.freeze([place]),
        ...(card === null ? {} : { card: Object.freeze({ place, text: card.line }) }), ...(also.length === 0 ? {} : { alsoSettled: also }) }) }) });
  });
  const under = (dig: DossierDig): DossierDig => (dig.parentRunId === material.publication_ref ? Object.freeze({ ...dig, parentRunId: rootRunId }) : dig);
  return Object.freeze({ ...tree, first: Object.freeze({ ...tree.first, runId: rootRunId, paths: Object.freeze(paths) }), digs: Object.freeze(tree.digs.map(under)) });
}

/** The dossier a public report's writer reads: the copy, its newest report as the earlier one, and the reading level the debate was asked at (none on a copy kept without it). */
export function publicReportDossierOf(material: PublicMaterial): DossierInput {
  return dossierFromMaterial(material, { earlier: material.earlier_report, readingLevel: material.reading_level ?? null });
}

/**
 * The debate's language as the copy names it ("ro", or "sr-Latn"), as the lock every writer of the debate's private copy is told, so a
 * public report or a public dig's update is written and checked in it. Null when the copy names none or a tag no lock is made from.
 */
export function publicLanguageOf(material: Pick<PublicMaterial, "language" | "question">): QuestionLanguage | null {
  const primary = material.language?.trim().split("-")[0];
  return primary === undefined || primary === "" ? null : questionLanguageOf(primary, material.question);
}

/** The dossier with the reading level its writer is told (the dig's own, as the dig's own rewrite is told it). */
export function withReadingLevel(input: DossierInput, readingLevel: ReadingLevel | null): DossierInput {
  return Object.freeze({ ...input, question: Object.freeze({ ...input.question, readingLevel }) });
}

/** A version's texts, from its sealed content; null when it does not read (also a private copy's). */
export const segmentsOf = (opened: unknown): readonly string[] | null => (isRecord(opened) && Array.isArray(opened.segments)
  && opened.segments.every((segment) => typeof segment === "string") ? opened.segments as readonly string[] : null);

/** Whether the root's key still lives: 0138's reader answers null once it does not. */
const rootLives = async (tree: PostgresTreeUpdateRunnerRepository, rootRunId: string): Promise<boolean> => (await tree.readMainAnswers(rootRunId)) !== null;

/** Task 56f review: 0147's newest finished version when it was written after `after` (0138's newest, from before a suspension); otherwise null. */
const goneVersionAfter = (rows: readonly MainAnswerUpdateRead[], after: string): MainAnswerUpdateRead | null => {
  const newest = rows.filter((row) => row.outcome === "READY" || row.outcome === "READY_WITH_RESERVATION").at(-1);
  return newest !== undefined && Date.parse(newest.recorded_at) > Date.parse(after) ? newest : null;
};

/** Task 56g: whether a finished version 0147 does not hold (0166's list: 0138's, or the page's copy of one an erasure took) was written after `after`. */
const keptVersionAfter = (times: readonly MainAnswerTimeRead[], after: string): boolean => times.some((time) => Date.parse(time.recorded_at) > Date.parse(after));

/** The answer the page shows, as an earlier answer, once a dig changed it; null: the first one still stands. */
export const pageAnswerOf = (page: PublicMaterial): EarlierAnswer | null =>
  page.main_answer === null ? null : Object.freeze({ version: page.main_answer.version, segments: page.main_answer.segments });

const same = (left: string, right: string): boolean => left.toLowerCase() === right.toLowerCase();

/** The path of the first debate a dig's work ends on, up a lane's own climb: the one it dug, or the one its climb reaches. */
export async function rootPathOf(readClimbNext: TreeUpdatePorts["tree"]["readClimbNext"], digRunId: string): Promise<string | null> {
  let reached: string | null = null;
  for (let next = await readClimbNext(digRunId), hops = 0; next !== null && hops < 12; hops += 1) {
    reached = next.position_ref;
    next = await readClimbNext(next.parent_run_id);
  }
  return reached;
}

/** This dig as a lane read it: `content` its own rewrite's sealed row, `rootPath` the debate's path its work ends on, `onRoot` whether it dug that one itself. */
export type OwnDigRead = Readonly<{ runId: string; rootPath: string | null; onRoot: boolean; level: number; finishedAt: string;
  picks: readonly Readonly<{ text: string; author: DossierDig["picks"][number]["by"] }>[]; digPaths: readonly PathRewriteDigPath[]; content: unknown; sources: readonly DossierSource[] }>;
/**
 * What the whole answer is written again from after a dig on a public page or a private copy (./public-end-game.ts has the rule): `rows` the
 * finished texts of the debate's own paths the lane may read, oldest first; `own` null when this dig's own rewrite is not there to read.
 */
export function publicEndGameInputOf(input: Readonly<{ page: PublicMaterial; again: Readonly<{ basis: EndGameBasis; earlier: EarlierAnswer | null }>; rootRunId: string;
  ask: Readonly<{ depthParams: Parameters<typeof readingLevelOf>[0]; planTier: string | null }>; rows: readonly (RowText & Readonly<{ ref: string; written_at: string }>)[]; own: OwnDigRead | null }>): InvestigationCloseInput {
  const { page, again, own } = input;
  const findings = own === null ? null : ownFindingsOf(own.content, own.digPaths);
  const dig: DossierDig | undefined = own === null ? undefined : Object.freeze({ runId: own.runId, parentRunId: page.publication_ref, positionRef: own.rootPath, level: own.level,
    finishedAt: own.finishedAt, picks: Object.freeze(own.picks.map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), rewrite: null,
    ownMaterial: Object.freeze({ answer: Object.freeze([]), paths: own.digPaths, sources: own.sources }), ...(findings?.result == null ? {} : { result: findings.result }) });
  const alsoSettled = alsoSettledOf(page, again.basis.notebook, input.rows,
    own === null || findings === null || !own.onRoot || own.rootPath === null ? null : { positionRef: own.rootPath, lines: findings.lines });
  const tree = dossierFromMaterial(page, { ...(dig === undefined ? {} : { own: dig }), endGame: { rootRunId: input.rootRunId, alsoSettled },
    newer: new Map(input.rows.map(({ ref, ...text }) => [ref.toLowerCase(), text] as const)),
    earlier: again.earlier ?? pageAnswerOf(page) });
  const point = own === null ? null : publicPointDugOf(page, again.basis, own, findings?.result?.settled ?? null);
  return Object.freeze({ input: withReadingLevel(tree, readingLevelOf(input.ask.depthParams)), free: input.ask.planTier === "free", questionLine: page.question,
    endGame: again.basis, ...(point === null ? {} : { point }) });
}

/** What the climb reads for one public dig (`climbFrom` and `writePublicDigLevel`'s ports). The copy is read once per dig. */
export function publicTreePortsOf(pool: Pool, digRunId: string, log?: (event: string, detail: Record<string, unknown>) => void): TreeUpdatePorts {
  const publicTree = new PostgresPublicTreeRunnerRepository(pool);
  const liveTree = new PostgresTreeUpdateRunnerRepository(pool);
  const contributions = new PostgresPublicDebateRunnerRepository(pool);
  const picks = new PostgresDigPicksRunnerRepository(pool);
  const runs = new RunRepository(pool);
  const own = postgresPathRewriteSources(pool);
  let copy: Promise<PublicMaterial | null> | null = null;
  const material = async (): Promise<PublicMaterial> => {
    copy ??= openPublicMaterial(pool, digRunId);
    return (await copy) ?? unread("copy");
  };
  /**
   * The rows read since this dig last sealed one whose words the page did not show at that moment: with any, the next row it seals is marked with them
   * (`withUnshownMark`), and is never copied to the page, nor lets the dig go public, with no check; with none it says so (`withShownMark`). They are
   * the newest text of a path, another dig's from a level above, that the page has not taken; a row of the dig's own that does not say that the page showed
   * all of it (it has the mark, or says nothing: a release from before the signs wrote it); and a version that waits. A dig's own rewrite, whoever's, was
   * read by the one check, or was written on shown words only; but one that says nothing may have been let through unread by a release from before the signs,
   * so it counts while the page has not taken it. Words written from an earlier reading than this one (`reused`) are marked with `NO_ROW_ID`, whatever was
   * read now: nobody can tell what they were written on.
   */
  const readUnshown = new Set<string>();
  const marked = <T extends object>(sealed: T, reused: boolean): T => {
    // Words of an earlier round bring the sign they were sealed with.
    const content = withoutUnshownMark(sealed) as T;
    const out = reused ? withUnshownMark(content, [NO_ROW_ID]) : readUnshown.size > 0 ? withUnshownMark(content, [...readUnshown]) : withShownMark(content);
    readUnshown.clear();
    return out;
  };
  const noteRead = async (lineRunId: string, rows: readonly AllowedRow[], onlyPath: string | null = null): Promise<void> => {
    const newest = new Map(rows.map((row) => [row.entry.position_ref.toLowerCase(), row] as const));
    const takes = pageTakesOf(pool, digRunId, pageListsOf(pool, digRunId, log), log);
    for (const [path, { entry, content }] of newest) {
      const ownRewrite = (entry.climb_step ?? 0) < 1;
      if ((onlyPath !== null && path !== onlyPath.toLowerCase()) || (ownRewrite && !saysNothing(content))) continue;
      const ownLevel = same(entry.run_id, digRunId) && !ownRewrite;
      const contribution = ownLevel ? null : await contributions.readContribution(entry.run_id);
      const unshown = ownLevel ? !isFromShown(content) : contribution === null || await takes.pathTakenAt(lineRunId, entry, contribution) === null;
      if (unshown) readUnshown.add(entry.entry_id!.toLowerCase());
    }
  };
  let digger: Promise<string | null> | null = null;
  /** Whether a dig is this one's person's own. One nobody owns any more is another person's. */
  const isOwn = async (runId: string): Promise<boolean> => {
    if (same(runId, digRunId)) return true;
    const mine = await (digger ??= ownerOfRun(pool, digRunId));
    return mine !== null && await ownerOfRun(pool, runId) === mine;
  };
  /**
   * The rows of a debate's paths this dig may read: its person's own, and of anybody else's only those the page shows now (`pageTakesOf`). It only
   * reads: whoever writes from what it gives notes it (`noteRead`), as `readRowsOn` does. `unsure`: the rows left out of which the page's lists do not
   * say that they wait for its check, and those that do not open now. The page may show them, so nobody may take an older row for what it shows
   * (`itemsBefore`). A path of the debate whose text on the page has no row here any more, or none that can be read, is read from the page's own copy:
   * the rows older than that text are none of this dig's (`pageTextTimeOf`), and `gone` names the path.
   */
  const rowsOn = async (lineRunId: string): Promise<LineRows> => {
    const lists = pageListsOf(pool, digRunId, log);
    const takes = pageTakesOf(pool, digRunId, lists, log);
    const unsure: PathLineEntry[] = [];
    const rows = await allowedRowsOf(pool, (await publicTree.readLine(lineRunId)) ?? [], async (entry, contribution) => {
      if (await isOwn(entry.run_id) || await takes.pathTakenAt(lineRunId, entry, contribution) !== null) return true;
      const waiting = await lists.waiting();
      if (!waiting.whole || !waiting.ids.has(entry.entry_id!.toLowerCase())) unsure.push(entry);
      return false;
    }, (entry) => { unsure.push(entry); });
    const gone = new Set<string>();
    const ofTheDebate = same(lineRunId, (await contributions.readContribution(digRunId))?.root_run_id ?? "");
    const copy = ofTheDebate ? await material() : null;
    for (const ref of Object.keys(copy?.end_game_base?.page_items ?? {})) {
      const at = pageTextTimeOf(copy!, ref);
      if (!rows.some(({ entry }) => same(entry.position_ref, ref) && Date.parse(entry.recorded_at!) === at)) gone.add(ref.toLowerCase());
    }
    const older = (entry: PathLineEntry): boolean => gone.has(entry.position_ref.toLowerCase()) && Date.parse(entry.recorded_at!) < pageTextTimeOf(copy!, entry.position_ref)!;
    return Object.freeze({ rows: gone.size === 0 ? rows : Object.freeze(rows.filter(({ entry }) => !older(entry))), unsure: Object.freeze(unsure.filter((entry) => !older(entry))), gone });
  };
  /** The same rows for a reader that writes from their texts, noted (`noteRead`): of `onlyPath` alone when it takes no other. */
  const readRowsOn = async (lineRunId: string, onlyPath: string | null = null): Promise<LineRows> => {
    const read = await rowsOn(lineRunId);
    await noteRead(lineRunId, read.rows, onlyPath);
    return read;
  };
  /** The newest such texts on a debate's paths, noted. */
  const textsOn = async (lineRunId: string): Promise<NewerTexts> => newestTextsOf((await readRowsOn(lineRunId)).rows);
  /**
   * What a path settles before this dig, for a dig that rewrites it in items (`publicItemsBeforeOf`): from the rows this dig may read (`rowsOn`), so
   * the person's own also while they wait, and of anybody else's only what the page shows. The one check read a dig's own rewrite whole before it was
   * allowed; a level above it is checked by the page's own sweep. The items handed on can be an older row's than the path's newest, so each row asked
   * for them is noted by itself, by the rule for the texts (`noteRead`); a row older than the one that has them is asked by nobody. A row over it of
   * which nobody can tell whether the page shows it (`unsure`) is LATER: what the page settles is not known now, so an older list never stands for it.
   * Of another person's row only the items are handed on, as its page shows them (`asThePageShows`). Where the row of the page's own text is gone
   * (`gone`), the items the page shows count, never an older row's.
   */
  const itemsBefore = async (lineRunId: string, positionRef: string, { rows, unsure, gone }: LineRows) => {
    const rewrites: StoredPathRewriteText[] = [];
    const unsureUntil = Math.max(...unsure.filter((entry) => same(entry.position_ref, positionRef)).map((entry) => Date.parse(entry.recorded_at!)));
    for (const row of rows.filter(({ entry }) => same(entry.position_ref, positionRef)).reverse()) {
      if (Date.parse(row.entry.recorded_at!) <= unsureUntil) break;
      if (!isRecord(row.content)) continue;
      await noteRead(lineRunId, [row]);
      rewrites.push(await isOwn(row.entry.run_id) ? row.content : asThePageShows(row.content));
      if (row.content.settles !== undefined) break;
    }
    // Asked only when no row over it has items.
    if (unsureUntil > -Infinity) rewrites.push("LATER");
    else if (gone.has(positionRef.toLowerCase())) rewrites.push("PAGE");
    return settlesMemberOf(publicItemsBeforeOf(await material(), positionRef, rewrites, same(lineRunId, (await contributions.readContribution(digRunId))?.root_run_id ?? "")));
  };
  /** The path's newest public text (`publicParentPathOf`), the card's text for a path a dig adds from it; with `items`, what it settles too. */
  const parentPathOf = async (parentRunId: string, positionRef: string, items?: true): Promise<PathRewriteParentPath> => {
    let read: Promise<LineRows> | null = null;
    const noted = (): Promise<LineRows> => read ??= readRowsOn(parentRunId, positionRef);
    const path = await publicParentPathOf({ material: await material(), positionRef, ownPaths, newer: async () => newestTextsOf((await noted()).rows) });
    return items !== true ? path : Object.freeze({ ...path, ...await itemsBefore(parentRunId, positionRef, await noted()) });
  };
  /** The dig's own stored paths, for its own rewrite's first level and a climb through it. */
  const storedInput = async (): Promise<Readonly<{ workItemId: string; digPaths: readonly PathRewriteDigPath[] }> | null> => readPublicDigInput(pool, digRunId, own.digExtractsOf);
  const ownPaths = async (): Promise<readonly PathRewriteDigPath[]> => (await storedInput())?.digPaths ?? [];
  /** The dig's own sources for the report, as its page lists them, each by the point that cites it; none when they cannot be read. */
  const ownDossierSources = async (paths: readonly PathRewriteDigPath[]): Promise<readonly DossierSource[]> => {
    const listed = await readPublicDigSources(pool, digRunId, paths).catch(() => new Map<string, never>());
    return Object.freeze(paths.flatMap((path) => (listed.get(path.positionRef) ?? []).flatMap((source) => source.cited_by.flatMap((place) => {
      const point = path.points[place - 1];
      return point === undefined ? [] : [Object.freeze({ pointId: point.id, site: source.site, link: source.link, title: source.title, quote: source.quote,
        line: source.explanation?.text ?? null, code: source.extract_id })];
    }))));
  };
  const sealUnder = (runId: string, carrier: string, id: string, content: unknown, failure: string): Promise<WebSealed> => withRunContentLease(pool, [runId], async () => {
    const sealed = await encryptAttestedContentForRun(pool, runId, carrier as never, id, content);
    if (sealed === null) throw new TypedDomainError(failure, "Kept only under its run's key");
    return sealed;
  });
  /**
   * Where the text of the dig's own turn stands on its path's line (its newest such turn, as `ownTurnOf` reads it). REVIEWED: staff acted on
   * the page after it was written, or took the dig out: 0150 then hands a finished row over without its content, and nothing else does (a row
   * the page's sweep skipped is hidden too, but keeps its content). NO_LINE: the page is not public now, so nobody can tell. STANDS: anything
   * else, a dig with no turn too.
   */
  const ownTextOf = async (parentRunId: string): Promise<"STANDS" | "REVIEWED" | "NO_LINE"> => {
    const line = await publicTree.readLine(parentRunId);
    if (line === null) return "NO_LINE";
    const own = line.filter((entry) => entry.source === "PATH_UPDATE" && entry.kind === "PUBLIC_DIG" && same(entry.run_id, digRunId)).at(-1);
    return own !== undefined && own.changed !== null && own.content === null ? "REVIEWED" : "STANDS";
  };
  /**
   * Whether staff acted on the page since what is about to be stored was begun. A page still hidden counts: whatever is stored while it is
   * hidden, 0150 closes when it is put back. The instant between this read and the store is the database's to close.
   */
  const reviewedMeanwhile = async (): Promise<boolean> => {
    const contribution = await contributions.readContribution(digRunId);
    if (contribution === null) return false;
    const own = await ownTextOf(contribution.parent_run_id);
    return own === "REVIEWED" || (own === "NO_LINE" && await new PostgresPublicReviewRepository(pool).isHeld(contribution.publication_ref));
  };
  /**
   * Whether this dig may go on from a version, as far as the page's own check goes: the page shows the main answer of the same dig, or it is this person's own and
   * still waits for that check. Any other was not let through (refused, or never checked, opened or read) or is still another person's alone, and nothing of it may be read for this dig. What waits is asked
   * first, so a version let through between the two reads is on the page by the second. A list that cannot be read is logged and shows nothing, and
   * a version waiting past the most one read lists counts as not let through. One of these is made for each reading of the answer, after its
   * rows were read, and asks each list once.
   * `holdsParts`: whether the page keeps the version's structure and notebook beside it. It may show a version as its plain text alone, its check never
   * having read the rest; of another person's version the rest is then not read either (`pageKeepsPartsOf`, which the author's private digs ask too).
   */
  const pageCheckReader = () => {
    const lists = pageListsOf(pool, digRunId, log);
    const waits = async (row: MainAnswerUpdateRead): Promise<boolean> => (await lists.waiting()).ids.has(row.update_id.toLowerCase());
    return Object.freeze({
      waits,
      mayOpen: async (row: MainAnswerUpdateRead, contribution: PublicContributionRead): Promise<boolean> => (await waits(row) && await isOwn(row.trigger_run_id))
        || (await versionsShownOf(lists, contribution)).length > 0,
      holdsParts: async (row: MainAnswerUpdateRead): Promise<boolean> => {
        if (await isOwn(row.trigger_run_id)) return true;
        const contribution = await contributions.readContribution(row.trigger_run_id);
        return contribution !== null && await pageKeepsPartsOf(pool, digRunId, lists, contribution, log);
      }
    });
  };
  type LetThrough = ReturnType<typeof pageCheckReader>;
  /** The number of the version `openMainAnswer` last gave the texts of in place of the one it was asked for; null: it gave that one. */
  let openedAs: number | null = null;
  /**
   * The version a public dig opens from `row`, with the run whose key it is under; null: the page's own answer stands; NOT_LET_THROUGH: the
   * page's own check did not let this one onto the page, so the one before it is asked. By `openMainAnswer`'s rules below, which every reader
   * of a version here goes through.
   */
  const openedVersion = async (rootRunId: string, row: MainAnswerUpdateRead, letThrough: LetThrough):
    Promise<Readonly<{ row: MainAnswerUpdateRead; under: string; opened: unknown }> | "NOT_LET_THROUGH" | null> => {
    /** Why a version may not be opened; null: it may. 0150: a row older than the debate's last review step has no content: the page's copy stands for it, corrected. */
    const closedBy = async (version: MainAnswerUpdateRead): Promise<"PAGE_STANDS" | "NOT_LET_THROUGH" | null> => {
      const contribution = version.content === null ? null : await contributions.readContribution(version.trigger_run_id);
      if (contribution?.outcome !== "ALLOWED") return "PAGE_STANDS";
      return await letThrough.mayOpen(version, contribution) ? null : "NOT_LET_THROUGH";
    };
    const lives = await rootLives(liveTree, rootRunId);
    // Task 56f review: a root whose owner was suspended and is back lives again, and 0138's newest (`row`) is from before; a version a public dig wrote meanwhile
    // (0147, under that dig's key) is newer, and the page shows it: the next version revises that one. Its dig's key gone since: the page's copy stands for it.
    // One the page did not let through is left out, and the one before it is asked, down to `row`.
    let gone = lives ? await publicTree.readGoneAnswers(rootRunId) : [];
    let meanwhile = goneVersionAfter(gone, row.recorded_at);
    let closed = await closedBy(meanwhile ?? row);
    while (meanwhile !== null && closed === "NOT_LET_THROUGH") {
      const refused = meanwhile;
      gone = gone.filter((one) => one !== refused);
      meanwhile = goneVersionAfter(gone, row.recorded_at);
      closed = await closedBy(meanwhile ?? row);
    }
    // Task 56g, the mirror: a root not live again (its owner suspended again, or erased after a suspension), and `row` is 0147's newest; a version
    // written under the root's key while she was back (0138), or the page's copy of it once her erasure took 0138's rows, is newer, and the page
    // shows it: the page's copy stands for it, so the next version revises that one.
    if (!lives && keptVersionAfter(await publicTree.readMainAnswerTimes(rootRunId), row.recorded_at)) return null;
    const found = meanwhile ?? row;
    if (closed !== null) return closed === "NOT_LET_THROUGH" ? closed : null;
    if (await letThrough.waits(found)) readUnshown.add(found.update_id.toLowerCase());
    const underRoot = lives && meanwhile === null;
    const under = underRoot ? rootRunId : found.trigger_run_id;
    const open = () => withRunContentLease(pool, [under], () => decryptContentForRun<unknown>(pool, under, underRoot ? MAIN_ANSWER_UPDATE_CARRIER : PUBLIC_ANSWER_UPDATE_CARRIER,
      found.update_id, found.content, null));
    return Object.freeze({ row: found, under, opened: meanwhile === null ? await open() : await open().catch(() => null) });
  };
  /**
   * The newest version an allowed public dig wrote, past any the owner's private digs wrote since and any the page did not let through: those
   * are never opened, nor their parts. Null: none, or the page's own answer stands for it.
   */
  const newestPublicVersion = async (rootRunId: string, letThrough: LetThrough = pageCheckReader()): Promise<VersionFound | null> => {
    const rows = ((await liveTree.readMainAnswers(rootRunId)) ?? await publicTree.readGoneAnswers(rootRunId))
      .filter((row) => row.outcome === "READY" || row.outcome === "READY_WITH_RESERVATION");
    for (const row of [...rows].reverse()) {
      if ((await contributions.readContribution(row.trigger_run_id))?.outcome !== "ALLOWED") continue;
      const found = await openedVersion(rootRunId, row, letThrough);
      if (found === "NOT_LET_THROUGH") continue;
      const segments = segmentsOf(found?.opened);
      return found === null || segments === null ? null
        : Object.freeze({ key: found.row.update_id, version: found.row.answer_seq, segments, parts: async () => await letThrough.holdsParts(found.row)
          ? versionPartsOf(pool, found.under, found.row.update_id) : Object.freeze({ endGame: null, notebook: null }) });
    }
    return null;
  };
  return Object.freeze({
    tree: Object.freeze({
      takeTurn: (input) => publicTree.takeTurn(input),
      readTurn: (updateId) => publicTree.readTurn(updateId),
      record: async (record) => {
        // A level above, written from this dig's copy of the page. The dig's own row needs no such look: hiding a page takes every unsettled dig off it (0150).
        const climbs = record.outcome !== "FAILED" && (await publicTree.readTurn(record.updateId))?.kind === "CLIMB";
        if (!climbs || !await reviewedMeanwhile()) return publicTree.record(record);
        const stored = await publicTree.record({ ...record, outcome: "FAILED", failureCode: MAIN_ANSWER_PAGE_REVIEWED, changed: null, fateAfter: null, writerLineage: null, checkerLineage: null, content: null, notChecked: null });
        // The row there is not the one the climb wrote: ALREADY has it read what the row says, so nothing above is written.
        return stored === "RECORDED" ? "ALREADY" : stored;
      },
      readLine: (runId) => publicTree.readLine(runId),
      readClimbNext: (runId) => publicTree.readClimbNext(runId),
      markDigSettled: (runId) => liveTree.markDigSettled(runId),
      readMainAnswers: async (runId) => (await liveTree.readMainAnswers(runId)) ?? publicTree.readGoneAnswers(runId),
      recordMainAnswer: async (written) => {
        const { endGameParts: _parts, ...bare } = written;
        const record = written.outcome === "FAILED" || !await reviewedMeanwhile() ? written
          : { ...bare, outcome: "FAILED" as const, failureCode: MAIN_ANSWER_PAGE_REVIEWED, writerLineage: null, checkerLineage: null, content: null };
        if (await rootLives(liveTree, record.rootRunId)) return liveTree.recordMainAnswer(record);
        const stored = await publicTree.recordGoneAnswer(record);
        return Object.freeze({ outcome: stored.outcome === "NOT_PUBLIC" ? "NOT_LIVE" as const : stored.outcome, answerSeq: stored.answerSeq });
      }
    }) satisfies TreeUpdatePorts["tree"],
    /**
     * Between the calls of a turn (./review-look.ts). A dig's own rewrite is written only while its contribution is unsettled, and hiding a page, which every
     * step of a review begins with, settles it at once (0150). A level above and the answer are asked as they are when they are stored.
     */
    reviewSeen: async (step) => {
      if (!(step === "OWN_REWRITE" ? ((await contributions.readContribution(digRunId))?.outcome ?? null) !== null : await reviewedMeanwhile())) return null;
      log?.("PUBLIC_DIG_PAGE_REVIEWED", { runId: digRunId });
      return Object.freeze({ kind: "ENDS" as const, failureCode: MAIN_ANSWER_PAGE_REVIEWED });
    },
    digOf: async (runId: string): Promise<PathRewriteDig | null> => {
      const contribution: PublicContributionRead | null = await contributions.readContribution(runId);
      if (contribution === null || contribution.position_ref === null) return null;
      const [ask, kept, page] = [await runs.readStoredAsk(runId), await picks.read(runId), await material()];
      if (ask === null) return unread("ask");
      return Object.freeze({ parentRunId: contribution.parent_run_id, positionRef: contribution.position_ref, level: await levelOf(publicTree, runId), free: ask.planTier === "free",
        question: Object.freeze({ line: page.question, place: null, time: null, purpose: null, readingLevel: readingLevelOf(ask.depthParams), language: publicLanguageOf(page) }),
        picks: Object.freeze((kept?.picks ?? []).map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), picksRead: kept !== null,
        // What the dig itself asked, with the lines it carried (a dig from its brief: the person's answers and the note for the debaters).
        digQuestion: ask.questionLine,
        // The end game, stage 2: the mark of a dig in a debate with an end game. Which entry of the page's notebook it was started from is not known here.
        ...(digEndGameOfAskContract(ask.askContract) === null ? {} : { endGame: Object.freeze({ dug: null }) }) });
    },
    ownRewriteOf: async () => null,
    parentPathOf: ({ parentRunId, positionRef, items }) => parentPathOf(parentRunId, positionRef, items),
    childOf: async (runId: string, items?: true) => {
      if (runId.toLowerCase() === digRunId.toLowerCase()) {
        const kept = await picks.read(runId);
        const stored = await storedInput();
        if (kept === null || stored === null) return null;
        // Stored with no path: rebuilt from the dig's stored result; still none while a path of it is answered is ours, for a later try (null).
        const rebuilt = stored.digPaths.length > 0 ? null : await storedResultDigPathsOf(pool, runId);
        if (rebuilt !== null && rebuilt.digPaths.length === 0 && rebuilt.answered) return null;
        return Object.freeze({ picks: Object.freeze(kept.picks.map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), digPaths: rebuilt?.digPaths ?? stored.digPaths });
      }
      // A debate above the dig: an allowed contribution's, or the first debate's, read from the copy; only its paths and points: its person's own words were checked as its rewrite.
      const page = await material();
      const read = await readRowsOn(runId);
      const line = newestTextsOf(read.rows);
      const atNew = async (path: PublicMaterialPath): Promise<PathRewriteDigPath> => {
        const newer = line.get(path.ref.toLowerCase());
        const { line: said, summary } = newer !== undefined && (path.written_at === null || newer.written_at > path.written_at) ? newer : path;
        const text = childStatementOf({ line: said, summary, ...(items === true ? await itemsBefore(runId, path.ref, read) : {}) });
        return Object.freeze({ positionRef: path.ref, statement: text, points: pointsOfPath(path), extracts: extractsOfPath(path) });
      };
      const candidates = [...line.keys()];
      const dig = page.digs.find((candidate) => candidate.paths.some((path) => candidates.includes(path.ref.toLowerCase())));
      const paths = dig?.paths ?? page.paths;
      return Object.freeze({ picks: Object.freeze([]), digPaths: Object.freeze(await Promise.all(paths.map(atNew))) });
    },
    digSourcesOf: (runId: string, digPaths: readonly PathRewriteDigPath[]) => readPublicDigSources(pool, runId, digPaths),
    digCheckedOf: (runId: string, free: boolean, digPaths: readonly PathRewriteDigPath[]) => readPublicDigChecked(pool, runId, free, digPaths),
    sealUpdate: (runId: string, updateId: string, content: PathRewriteContent, reused: boolean) => sealUnder(runId, PATH_UPDATE_CARRIER, updateId, marked(content, reused), "PATH_CLIMB_ENCRYPTION_REQUIRED"),
    sealMainAnswer: async (rootRunId: string, updateId: string, content: MainAnswerContent, reused: boolean) => {
      const kept = marked(content, reused);
      return await rootLives(liveTree, rootRunId) ? sealUnder(rootRunId, MAIN_ANSWER_UPDATE_CARRIER, updateId, kept, "MAIN_ANSWER_ENCRYPTION_REQUIRED")
        : sealUnder(digRunId, PUBLIC_ANSWER_UPDATE_CARRIER, updateId, kept, "MAIN_ANSWER_ENCRYPTION_REQUIRED");
    },
    // Only a version a public contribution caused is ever opened here. A version from the author's private digs (0138 lists them too, for the bookkeeping of "based on") stays
    // shut: no prompt holds it, and the page's own main answer stands in for it. For one the page did not let through, the newest it may open.
    openMainAnswer: async (rootRunId, row) => {
      const letThrough = pageCheckReader();
      const found = await openedVersion(rootRunId, row, letThrough);
      const before = found === "NOT_LET_THROUGH" ? await newestPublicVersion(rootRunId, letThrough) : null;
      openedAs = before?.version ?? null;
      return found === "NOT_LET_THROUGH" ? before?.segments ?? null : segmentsOf(found?.opened);
    },
    // The structure and the notebook of a version, each its own part, under the key and with the run its text is under (`sealMainAnswer`).
    sealEndGameParts: async (rootRunId, updateId, parts) => {
      const under = (await rootLives(liveTree, rootRunId)) ? rootRunId : digRunId;
      return sealedPartsOf(updateId, parts, (carrier, id, content) => sealUnder(under, carrier, id, content, "MAIN_ANSWER_ENCRYPTION_REQUIRED"));
    },
    pagesOf: noOwnPages,
    answerInputOf: async (rootRunId, earlier): Promise<InvestigationCloseInput | null> => {
      const page = await material();
      const contribution = await contributions.readContribution(digRunId);
      const ask = await runs.readStoredAsk(digRunId);
      if (contribution === null || ask === null) return null;
      // Staff acted on the page after this dig's material was made: the copy may hold what they took out, so nothing is written from it. While
      // the page is not public nobody can tell: an input not read, for a later pass.
      const own = await ownTextOf(contribution.parent_run_id);
      if (own === "NO_LINE") return null;
      if (own === "REVIEWED") {
        throw new TypedDomainError(MAIN_ANSWER_PAGE_REVIEWED, "Staff changed the page after this dig's own copy of it was made");
      }
      const again = await publicEndGameBasisOf({ material: page, hasEndGame: () => new PostgresPathResultsRepository(pool).readHasEndGame(rootRunId),
        newest: () => newestPublicVersion(rootRunId) });
      if (again !== null) {
        // The debate's own line alone says what its paths say now: a dig's paths share their names (b1, b2, …) with the debate's.
        const { rows } = await readRowsOn(rootRunId);
        const onRoot = same(contribution.parent_run_id, rootRunId);
        const parentRows = onRoot ? rows : (await rowsOn(contribution.parent_run_id)).rows;
        const ownRow = parentRows.filter(({ entry }) => same(entry.run_id, digRunId) && entry.climb_step === 0).at(-1);
        const stored = await storedInput();
        return publicEndGameInputOf({ page, again, ask, rootRunId, rows: rows.map(({ entry, text }) => ({ ref: entry.position_ref, written_at: entry.recorded_at!, ...text })),
          own: stored === null || ownRow === undefined ? null : { runId: digRunId, rootPath: await rootPathOf((runId) => publicTree.readClimbNext(runId), digRunId), onRoot,
            level: await levelOf(publicTree, digRunId), finishedAt: contribution.contributed_at, picks: (await picks.read(digRunId))?.picks ?? [], digPaths: stored.digPaths,
            content: ownRow.content, sources: await ownDossierSources(stored.digPaths) } });
      }
      // Everything written since the copy, on the dig's own line up to the first debate.
      const newer = new Map<string, RowText & Readonly<{ written_at: string }>>();
      for (let at: string | null = contribution.parent_run_id, hops = 0; at !== null && hops < 12; hops += 1) {
        for (const [ref, text] of await textsOn(at)) newer.set(ref, text);
        at = (await publicTree.readClimbNext(at))?.parent_run_id ?? null;
      }
      const stored = await storedInput();
      const kept = await picks.read(digRunId);
      const after = newer.get((contribution.position_ref ?? "").toLowerCase());
      const ownDig: DossierDig | undefined = stored === null || after === undefined ? undefined : Object.freeze({
        runId: digRunId, parentRunId: page.publication_ref, positionRef: contribution.position_ref, level: await levelOf(publicTree, digRunId), finishedAt: contribution.contributed_at,
        picks: Object.freeze((kept?.picks ?? []).map((pick) => Object.freeze({ text: pick.text, by: pick.author }))), rewrite: null,
        ownMaterial: Object.freeze({ answer: Object.freeze([]), paths: stored.digPaths, sources: await ownDossierSources(stored.digPaths) }) });
      const input = dossierFromMaterial(page, { newer, ...(ownDig === undefined ? {} : { own: ownDig }),
        // Named by its own number, not by that of the newer one it stands for: a version of somebody else's stored meanwhile then changes nothing in what the
        // writer is asked, and the calls already paid for answer it.
        earlier: earlier === null ? pageAnswerOf(page) : openedAs === null ? earlier : Object.freeze({ version: openedAs, segments: earlier.segments }) });
      // The debate never had an end game: the ordinary answer update writes its next version.
      return Object.freeze({ input: withReadingLevel(input, readingLevelOf(ask.depthParams)), free: ask.planTier === "free", questionLine: page.question,
        endGame: null });
    },
    payerOf: async (runId: string) => {
      const asker = (await runs.readStoredAsk(runId))?.askerId;
      return asker?.startsWith("owner:") === true ? asker.slice("owner:".length) : null;
    },
    answerSpentMicros: async (runId: string) => Number((await pool.query<{ spent: string | null }>(
      `SELECT COALESCE(sum(charge_micros), 0)::text AS spent FROM ledger.model_spend WHERE run_id = $1 AND spend_source = 'ANSWER_UPDATE'`, [runId])).rows[0]?.spent ?? 0),
    replayBookOf: (runId: string, subjectItemId: string | readonly string[]) => readReplayBook(pool, runId, subjectItemId),
    // A step bought again (a version refused meanwhile, or another release's words): the earlier paid call is the site's, so its digger pays once.
    failedLevelTriesStay: true as const,
    waiveCalls: (runId: string, attemptIds: readonly string[]) => waiveRedoneCalls(pool, runId, attemptIds).then(() => undefined),
    // A delayed step's later tries: their own subjects, each replaying what an earlier try was answered.
    trySubjectsOf: (runId: string, base: string) => readTrySubjects(pool, runId, base),
    // 0196: the dig's newest later attempt, with the roles the Owner chose for it; none: attempt 1.
    attemptOf: async (runId: string) => {
      const newest = (await new PostgresDigAttemptRunnerRepository(pool).read(runId)).at(-1);
      return newest === undefined ? Object.freeze({ attempt: 1, writerRef: null, checkerRef: null })
        : Object.freeze({ attempt: newest.attempt, writerRef: newest.writer_ref, checkerRef: newest.checker_ref });
    }
  });
}
