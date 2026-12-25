import { randomBytes as cryptoRandomBytes } from "node:crypto";
import { PUBLIC_OPEN_POINT_PLACE, endGamePlainFits, endGamePlainTexts, parseEndGamePlace, type CorrectedEndGame, type EndGame, type Notebook, type NotebookEntry, type PathId, type PathSettles } from "@debateai/contract";
import { TypedDomainError, backupCheckerCallSiteKey, replyLanguageCheckFor } from "@debateai/kernel";
import type { FramedMaterialField, ProviderCallRequest, ProviderCallResult, TokenCounter } from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import {
  END_GAME_PROSE, answerUpdateCallSiteKey, answerUpdateDraftOf, endGameContractsOf,
  endGameText, writeEndGame, type AnswerUpdateFields, type EndGameDraft, type EndGameStep, type EndGameWritten, type ReportIndex,
  type StoryCheckerBackups, type StoryRoleMaker
} from "@debateai/story";
import {
  buildsOnOf, codeFindingsOf, endGameAsReadBack, endGameExamplesOf, endGameMaterialWithin, entryTextsOf, logWouldChange, materialField, said, shortenedBy, standingOf, type EndGameMaterialBuilt
} from "./end-game.js";
import { withChangedLines } from "./end-game-changes.js";
import { finishEndGame, isSaidBefore, type EndGameStanding } from "./end-game-checks.js";
import { endsThisCopy } from "./engine-judging.js";
import { closingRandomBytes, type EndGameBasis } from "./investigation-close.js";
import {
  digsInTreeOrder, dossierRefsOf, investigationReportGuard, thisDigField, withThisDig, type Dossier, type DossierDig, type DossierInput, type DossierPath,
  type DossierText, type ThisDig
} from "./investigation-dossier.js";
import {
  examplePageIdsOf, exampleSourcesOf, holdsItems, notebookAfterDig, notebookWithFailedPath, notebookWithLeftOpen, notebookWithPointClosed, refsClosedWith, settledTextsOn, type DigForNotebook, type DigPack, type PageLinks
} from "./notebook.js";
import { END_GAME_CONTRACT, replayHolds, type ReplayBook } from "./run-replay.js";
import type { DebateWebPacks } from "./web-packs.js";

/**
 * A DIG WRITES THE WHOLE ANSWER AGAIN (design 2026-12-22, stage 1). When the debate's answer is the thing its person asked for, a dig that
 * changed a path is no patch on it: the notebook takes in what the dig settled and left open, and one AI writes the answer from the whole
 * notebook, with the answer before beside it; code and another AI check it, its writer repairs it at most once, on paid plans it is read
 * once more, and code finishes it, exactly as the first answer (./end-game.ts). Nobody attacks it: the dig itself was the attack.
 *
 * ITS CALLS are the main-answer update's own: `ANSWER_UPDATE:ANSWER:1` and `ANSWER_CHECK:1`, the repair at `ANSWER:2`, the second reading at
 * `ANSWER_CHECK:2`, a backup writer's at `ANSWER:3` and `ANSWER:4`, a backup checker's under its checker's key; on the update's subject, on
 * the story lane, at most four that count. The record tells them from an ordinary update's by the contract they were asked under.
 *
 * WHAT IT LEAVES: this file stores nothing. WRITTEN is handed to the update (./path-climb.ts), which stores the version with its two parts in
 * one statement. ORDINARY: the material does not fit whatever is cut, or an earlier copy already went on to the ordinary update and got it
 * answered, so the update is written as for a debate without an end game. FAILED: the version before stays in force. Logs ids, counts and
 * codes only.
 */

/** Logged with what made it so, when the version is written as an ordinary main-answer update. */
export const END_GAME_AFTER_DIG_ORDINARY = "END_GAME_AFTER_DIG_ORDINARY" as const;
/** What an update ends with when the material holds no line for the dug path: nothing to write from, on this try and on every other. */
export const MAIN_ANSWER_INPUT_EMPTY = "MAIN_ANSWER_INPUT_EMPTY" as const;
/** Neither the version in force nor the owner's own holds a structure that reads, so what the person asked for is not known. */
export const END_GAME_EARLIER_ANSWER_UNREAD = "END_GAME_EARLIER_ANSWER_UNREAD" as const;

/**
 * What the digs found on one first-level path, from what is stored: its newest FINISHED rewrite or climb, whichever dig wrote it, a failed one passed over.
 *  - `runId`: that dig; `settles`: what the text settles, item by item, null when it says it in no items; `settled`: "What this dig settled",
 *    or, of a text with neither, the path's own line;
 *  - `packs`: the pages the path's digs read, each under the dig that read it; `dug`: the notebook's entry that dig was started from;
 *  - `privateDigs`: every finished dig on the path that is known to be a private one. No other gives the notebook an objection.
 * Of a path a dig added only `packs` is read: it has no items of its own, and its words come in as ever.
 */
export type PathDigFinds = Readonly<{ runId: string; settles: PathSettles | null; settled: string | null; packs: readonly DigPack[]; dug: NonNullable<DigForNotebook["dug"]> | null; privateDigs: readonly string[] }>;

export type EndGameAfterDigInput = Readonly<{
  /** The dig's run, which every call names. */
  runId: string;
  subjectItemId: string;
  contractHash: string;
  /** The dig's plan: on a paid one the checker reads a repaired answer once more. */
  free: boolean;
  /** The tree as the update reads it, the version in force as its earlier answer. */
  input: DossierInput;
  basis: EndGameBasis;
  /** The first-level path the dig changed, by its ref in the tree (`dugPathOf`). */
  positionRef: string;
  thisDig: Omit<ThisDig, "ref">;
  /** By a first-level path's ref. Absent: nobody read them, and the notebook takes in a path's words as stage 1 did. A path without an entry: the same for that path. */
  digs?: ReadonlyMap<string, PathDigFinds>;
  /**
   * Set when the answer is that of the person's own debate, written after their own dig: the lines the dig changed are marked in it. Absent: a version
   * for a public page or for a private copy, which marks none ("changed after your dig" is said on the person's own debate alone).
   */
  ownAnswer?: true;
  /**
   * The open point of the answer the dig was started from, when the notebook does not close it by the dug path's own items (`digs`). `refs`: its entries in
   * the basis's notebook, none when that does not hold it. `settled`: what the dig's own rewrite says it settled, null for nothing; absent for a dig that
   * added a path in the person's own debate, which has no rewrite: what this update's own reply says it settled. Settled so, the point is
   * argued in the notebook and this version lists it no more (Ruling 132); with nothing settled it stays as it was. Absent: started from no such point.
   */
  point?: DugOpenPoint;
  /** The first debate's pages; null: it kept none, or they are gone. */
  packs: DebateWebPacks | null;
  pageLinkOf: (pageId: string) => Promise<string | null>;
  writer: StoryRoleMaker;
  checker: StoryRoleMaker;
  writerBackups: StoryCheckerBackups;
  checkerBackups: StoryCheckerBackups;
  tokenCount: TokenCounter | undefined;
  book: Pick<ReplayBook, "answeredBy" | "holds"> | null;
  send: (maker: StoryRoleMaker, request: ProviderCallRequest) => Promise<ProviderCallResult>;
  log: (event: string, detail: Record<string, unknown>) => void;
}>;

export type DugOpenPoint = Readonly<{ refs: readonly string[]; settled?: string | null; /** On a page or a copy: whether the answer this is written from still has it open. */ open?: boolean }>;
/** Whether a dig settled the open point it was started from while the answer still has it open: that answer is written again, also when the path dug says what it said before. */
export const settlesOpenPoint = (point: DugOpenPoint | null | undefined): boolean => point?.open === true && (point.settled ?? "").trim() !== "";

type Written = Extract<EndGameWritten, { outcome: "WRITTEN" }>;
export type EndGameAfterDig =
  | Readonly<{ kind: "ORDINARY" }>
  | Readonly<{ kind: "FAILED"; failureCode: string }>
  | Readonly<{ kind: "WRITTEN"; endGame: EndGame; notebook: Notebook; update: AnswerUpdateFields;
    /** Whether the answer rests on something the dig looked up. */
    basis: "SOURCES" | "REASONING";
    /** Whether an AI's finding still stands: the answer says so itself, in what is open. */
    reserved: boolean;
    written: Pick<Written, "writerArtifactRef" | "checkerArtifactRefs" | "writerLineage" | "checkerLineage" | "repaired"> }>;

/* ----------------------------------------------------------------- the calls */

/** One step's key. `backup`: a writing step by a backup writer, a checking step by a backup checker. */
export function endGameAfterDigCallSiteKey(step: EndGameStep, backup: boolean): string {
  if (step === "WRITE" || step === "REPAIR") return answerUpdateCallSiteKey("ANSWER", (step === "WRITE" ? 1 : 2) + (backup ? 2 : 0));
  const key = answerUpdateCallSiteKey("ANSWER_CHECK", step === "CHECK" ? 1 : 2);
  return backup ? backupCheckerCallSiteKey(key) : key;
}

const WRITING_KEYS: ReadonlySet<string> = new Set((["WRITE", "REPAIR"] as const).flatMap((step) =>
  [endGameAfterDigCallSiteKey(step, false), endGameAfterDigCallSiteKey(step, true)]));

/**
 * Whether an earlier copy got the ordinary update's writing answered: that one is finished, never written a second time as an end game. Ordinary
 * is a writing whose instruction is known and is no end game's, of this release or of any other (`END_GAME_CONTRACT`).
 */
function ordinaryUpdateOnRecord(book: EndGameAfterDigInput["book"]): boolean {
  return (book?.answeredBy((key, contractId) => WRITING_KEYS.has(key) && contractId !== null && !END_GAME_CONTRACT.test(contractId)) ?? []).length > 0;
}

/* ----------------------------------------------------------------- the notebook after the dig */

const lower = (text: string): string => text.toLowerCase();
/** The digs of the first debate on the path, by the tree's own order. */
const digsOn = (input: DossierInput, positionRef: string): readonly DossierDig[] => digsInTreeOrder(input)
  .filter((dig) => lower(dig.parentRunId) === lower(input.first.runId) && dig.positionRef === positionRef);
/** The newest of them. */
const newestDigOn = (input: DossierInput, positionRef: string): DossierDig | null => digsOn(input, positionRef).at(-1) ?? null;
/** Every pack the digs' finds hold. */
const digPacksOf = (digs: EndGameAfterDigInput["digs"]): readonly DigPack[] => [...digs?.values() ?? []].flatMap((finds) => finds.packs);

/** What a first-level path says now, as the dossier says it; null when it has no answer (its `storyLine` is then its question). */
function textNowOf(input: DossierInput, path: DossierPath): DossierText | null {
  const text = path.current ?? newestDigOn(input, path.ref)?.rewrite?.after
    ?? (path.current === null ? null : { line: path.storyLine, summary: null, fate: path.storyFate });
  return text === null || text.line.trim() === "" ? null : text;
}
/**
 * Which path a dig changed: the run it was argued in (the first debate's, or a dig's under its main question) and its id there. `pathId` null:
 * the dig is that run and added its paths, so it is told by the first of them that has an answer.
 */
export type DugPath = Readonly<{ runId: string; pathId: string | null }>;
/** That path in the tree: by the run and the id alone, never by a name, which two digs of one item share. Null: the tree has none. */
export function dugPathOf(input: DossierInput, dug: DugPath): DossierPath | null {
  const placed = (path: DossierPath) => path.added ?? { runId: input.first.runId, pathId: path.ref };
  return input.first.paths.filter((path) => lower(placed(path).runId) === lower(dug.runId))
    .find((path) => (dug.pathId === null ? textNowOf(input, path) !== null : placed(path).pathId === dug.pathId)) ?? null;
}

/**
 * What a path was dug from, as two digs of the same thing name it alike: a left-out item, an objection or an open point of a public page's answer by its place, a
 * card by the very question asked, an open point of a person's own answer by its words: its place names a version, so it is another one after each update.
 * Null when it hangs on anything else, or on nothing known.
 */
function dugFromOf(path: DossierPath): readonly string[] | null {
  const { places = [], question = "", card } = path.added ?? {};
  const from = places.map((place) => (place === "w" ? `w ${question}` : parseEndGamePlace(place) !== null ? card !== undefined && `eg ${card.text}`
    : (PUBLIC_OPEN_POINT_PLACE.test(place) || /^(?:o:\d+$|more-)/u.test(place)) && place));
  return from.length === 0 || !from.every((one) => one !== false) ? null : from;
}
/**
 * The added paths without an answer whose every item, point or card a NEWER dig found an answer to: nothing is missing there any more.
 * Newer is what joined later, whichever answered first (the tree holds the digs' paths in the order the digs joined).
 */
function answeredSince(input: DossierInput): ReadonlySet<string> {
  const { paths } = input.first;
  return new Set(paths.flatMap((path, at) => {
    const from = textNowOf(input, path) === null ? dugFromOf(path) : null;
    const newer = paths.slice(at + 1).filter((other) => other.added !== undefined && lower(other.added.runId) !== lower(path.added?.runId ?? ""));
    const since = newer.flatMap((other) => (textNowOf(input, other) === null ? null : dugFromOf(other)) ?? []);
    return from !== null && from.every((one) => since.includes(one)) ? [path.ref] : [];
  }));
}

/** The path's entry in `digs`, when its notebook follows it item by item: never one of a path a dig added, whose words come in as ever. */
const findsOn = (digs: EndGameAfterDigInput["digs"], path: DossierPath): PathDigFinds | undefined => (path.added === undefined ? digs?.get(path.ref) : undefined);
/**
 * Whether the path's newest text says neither in items nor in a text what was settled, while the notebook still says that the path has no answer: its
 * words then come in as stage 1's, or nothing would say that it has one now.
 */
const answersInWordsAlone = (notebook: Notebook, path: DossierPath, finds: PathDigFinds): boolean => finds.settles === null && said(finds.settled).length === 0
  && settledTextsOn(notebook, path.ref).length === 0 && notebook.entries.some((entry) => entry.kind === "PATH_FAILED" && entry.path_id === path.ref);

/**
 * Whether the notebook lacks what a path says: an earlier dig changed the path (or made it) and that dig's own version was never written so;
 * or the path has no answer, and no entry says that yet. With `finds` it is told by what the path settles, since its words are no entry then (Ruling 131):
 * its items, when the notebook does not hold exactly them; else what the dig settled, when no entry holds that text; with neither, nothing is missing.
 */
function isMissing(notebook: Notebook, path: DossierPath, text: DossierText | null, finds?: PathDigFinds): boolean {
  const own = notebook.entries.filter((entry) => entry.path_id === path.ref);
  if (text === null) return path.current === null && path.storyLine.trim() !== "" && !own.some((entry) => entry.kind === "SETTLED" || entry.kind === "PATH_FAILED");
  if (finds !== undefined) {
    if (finds.settles !== null) return !holdsItems(notebook, path.ref, finds.settles);
    return said(finds.settled).some((settled) => !settledTextsOn(notebook, path.ref).includes(settled)) || answersInWordsAlone(notebook, path, finds);
  }
  const changed = path.current !== undefined && path.current !== null && (path.current.line !== path.storyLine || path.stored?.pathId === null
    || path.added !== undefined);
  return changed && !own.some((entry) => entry.kind === "SETTLED" && entry.text === text.line.trim());
}

/**
 * The notebook the version is written from: the earlier one with what the dug path settles now and what the dig left open; first, any path
 * the notebook does not hold yet: one an earlier dig changed or added whose version could not be written, and the other paths this dig added,
 * so nothing a dig found is missing from it. A path without an answer is said to have none, once, and never settles its question; the dig that
 * gives it an answer takes that entry away, and so does a newer dig of the same thing that found one. Null when the material has no line for
 * the dug path. With `digs` the notebook follows each path item by item (`notebookAfterDig`, its second shape); `packs`: the first debate's pages.
 */
export function notebookOfDig(input: Pick<EndGameAfterDigInput, "runId" | "input" | "basis" | "positionRef" | "thisDig" | "digs"> & Partial<Pick<EndGameAfterDigInput, "packs">>): Notebook | null {
  const { input: tree, basis, positionRef, digs } = input;
  const digPacks = digPacksOf(digs);
  const order = tree.first.paths.map((path) => path.ref);
  const dug = tree.first.paths.find((path) => path.ref === positionRef);
  if (dug === undefined || (textNowOf(tree, dug) === null && dug.current !== null)) return null;
  const withPath = (notebook: Notebook, path: DossierPath, dig: DossierDig | null): Notebook => {
    const text = textNowOf(tree, path);
    if (text === null) {
      return !isMissing(notebook, path, null) ? notebook
        : notebookWithFailedPath(notebook, { pathId: path.ref, question: path.storyLine, nodeIds: path.points.map((point) => point.id) });
    }
    const named = notebook.entries.find((entry) => entry.path_id === path.ref && entry.path !== null)?.path;
    const points = dig?.ownMaterial?.paths.flatMap((own) => own.points) ?? path.points;
    const nodeIds = points.map((point) => point.id);
    const finds = findsOn(digs, path);
    const inItems = finds !== undefined && !answersInWordsAlone(notebook, path, finds);
    // Without `digs` a dig always passes at least one settled text: the path's line is never empty here. So the refs keep growing, a removed ref is
    // never given to another entry by a later dig, and a path that had no answer loses the entry that said so.
    return notebookAfterDig(notebook, { pathId: path.ref, path: named ?? (path === dug ? input.thisDig.dug?.text : undefined) ?? text.line,
      ...(inItems ? { settled: said(finds.settled), settles: finds.settles, dug: finds.dug, objections: dig?.ownMaterial?.paths.flatMap((own) => own.points) ?? [],
        startedOn: dig?.picks.map((pick) => pick.text) ?? [], ...(dig?.foundOn === undefined ? {} : { foundOn: dig.foundOn }), didSettle: (dig?.result?.settled ?? "").trim() !== "" }
        : { settled: said(text.line, text.summary, ...path.added?.alsoSettled ?? []), ...(text.items === undefined ? {} : { items: text.items }) }),
      ...(digs === undefined ? {} : { order, packs: digs.get(path.ref)?.packs ?? [], exampleTexts: exampleSourcesOf(notebook, input.packs ?? null, new Map(), digPacks) }),
      stillOpen: dig?.result?.stillOpen?.text ?? null, nodeIds });
  };
  const since = answeredSince(tree);
  const missing = tree.first.paths.filter((path) => path !== dug && !since.has(path.ref) && isMissing(basis.notebook, path, textNowOf(tree, path), findsOn(digs, path)));
  /**
   * Whether a dig's own words (its objections, what it left open) may come into the notebook of a path that is read item by item: only a private dig's.
   * Of other people's work an AI is given what the public page shows, and that says none of these.
   */
  const isOwn = (finds: PathDigFinds, dig: DossierDig): boolean => [finds.runId, ...finds.privateDigs].some((runId) => lower(runId) === lower(dig.runId));
  /** The dig a path's newest text is from, when it dug that path itself; else the newest one that did, a private one where the path's finds are read. */
  const digOn = (path: DossierPath): DossierDig | null => {
    const finds = findsOn(digs, path);
    if (finds === undefined) return newestDigOn(tree, path.ref);
    const own = digsOn(tree, path.ref).filter((dig) => isOwn(finds, dig));
    return own.find((dig) => lower(dig.runId) === lower(finds.runId)) ?? own.at(-1) ?? null;
  };
  const whole = missing.reduce((notebook, path) => withPath(notebook, path, digOn(path)), basis.notebook);
  const dugFinds = findsOn(digs, dug);
  const running = tree.digs.find((dig) => lower(dig.runId) === lower(input.runId) && (dugFinds === undefined || isOwn(dugFinds, dig))) ?? null;
  const after = withPath(whole, dug, running);
  // Taken away last, once the dug path's entries are numbered: no later entry is ever given one of these refs.
  return { ...after, entries: after.entries.filter((entry) => !(entry.kind === "PATH_FAILED" && entry.path_id !== null && since.has(entry.path_id))) };
}

/* ----------------------------------------------------------------- the material */

/** The texts behind the refs of the update's dossier (its paths, their points, the digs, the sources) and of the notebook's entries. */
function textsOfRefs(input: DossierInput, notebook: Notebook, exampleTexts: (entry: NotebookEntry) => readonly string[]): Map<string, readonly string[]> {
  const cards = digsInTreeOrder(input);
  const refs = dossierRefsOf(input, cards);
  const texts = new Map<string, readonly string[]>();
  const pointText = new Map<string, string>();
  const ofPoints = (points: DossierPath["points"], sources: DossierPath["sources"]): void => {
    for (const point of points) {
      pointText.set(lower(point.id), point.text);
      const quotes = sources.filter((source) => lower(source.pointId) === lower(point.id)).map((source) => source.quote);
      texts.set(refs.pointRef.get(lower(point.id))!, [point.text, ...quotes]);
    }
  };
  for (const path of input.first.paths) {
    ofPoints(path.points, path.sources);
    const now = textNowOf(input, path);
    texts.set(refs.pathRef.get(path.ref)!, said(path.storyLine, now?.line, now?.summary, ...path.ownWords ?? [], ...path.points.map((point) => point.text)));
  }
  for (const dig of cards) {
    const own = dig.ownMaterial;
    for (const path of own?.paths ?? []) ofPoints(path.points, own!.sources);
    const after = dig.rewrite?.after;
    texts.set(refs.cardRef.get(lower(dig.runId))!, said(...dig.picks.map((pick) => pick.text), after?.line, after?.summary, ...dig.rewrite?.whatChanged ?? [],
      ...(dig.rewrite?.digPaths ?? []).map((path) => path.line), dig.result?.settled, dig.result?.stillOpen?.text, dig.result?.stillOpen?.would_settle,
      ...(own?.paths ?? []).flatMap((path) => [path.statement, ...path.points.map((point) => point.text)])));
  }
  refs.sources.forEach(({ source }, at) => texts.set(`W${String(at + 1)}`, said(source.title, source.quote, source.line)));
  for (const entry of notebook.entries) {
    // An attack's entry is the attack and its fix: the points that answer it hold the fix.
    const answers = entry.kind === "ATTACK" ? entry.node_ids.map((id) => pointText.get(lower(id))) : [];
    texts.set(entry.ref, said(...entryTextsOf(entry, notebook), ...answers, ...exampleTexts(entry)));
  }
  return texts;
}

/** The refs under a dig's own ref (`G2.D1`, one of the dig's paths) rest on what the dig's does. */
const textsWithDigPaths = (texts: Map<string, readonly string[]>, refs: Iterable<string>): Map<string, readonly string[]> => {
  for (const ref of refs) {
    const dig = /^(G\d+)\.D\d+$/u.exec(ref)?.[1];
    if (dig !== undefined && !texts.has(ref)) texts.set(ref, texts.get(dig) ?? []);
  }
  return texts;
};

type AfterDigMaterial = EndGameMaterialBuilt & Readonly<{ dossier: Dossier }>;
/**
 * What every call reads: the update's dossier, what the person asked for, the notebook, the text of its examples (from the first debate's own
 * pages, cut as the first answer's, and from the digs'), the answer before this one and which dig this version is for. The answer before stands in it once: as
 * the AIs read an answer (`earlier_answer`), not a second time as the dossier's plain texts. Null when it does not fit whatever is cut.
 */
async function materialOf(input: EndGameAfterDigInput, notebook: Notebook, earlierAnswer: string): Promise<AfterDigMaterial | null> {
  const brief = notebook.entries.find((entry) => entry.kind === "BRIEF")?.text ?? "";
  const tree: DossierInput = Object.freeze({ ...input.input, earlier: null });
  const pagePaths = tree.first.paths.map((path) => Object.freeze({ pathId: path.ref as PathId }));
  const linkOf: PageLinks = new Map(await Promise.all(examplePageIdsOf(pagePaths, input.packs).map(async (pageId) => [pageId, await input.pageLinkOf(pageId)] as const)));
  // An example set aside because its text did not fit an earlier answer is read again when it fits this one. One that was lost has no text
  // anywhere, so it is set aside again (`endGameMaterialWithin`).
  const whole: Notebook = { ...notebook, entries: notebook.entries.map((entry) =>
    (entry.kind === "EXAMPLE" && entry.status === "SET_ASIDE" ? { ...entry, status: "FOUND" } : entry)) };
  const cards = digsInTreeOrder(tree);
  const refs = dossierRefsOf(tree, cards);
  const { sourceOf, examples } = endGameExamplesOf(whole, input.packs, linkOf, tree.first.paths, digPacksOf(input.digs));
  const told: readonly FramedMaterialField[] = [materialField("earlier_answer", earlierAnswer),
    thisDigField({ ...input.thisDig, ref: refs.cardRef.get(lower(input.runId)) ?? null })];
  return endGameMaterialWithin({ afterDig: true, dossierInput: tree, refs, whole, wanted: brief, packs: input.packs, pagePaths, sourceOf, examples,
    told, lineNumbered: ["earlier_answer"],
    textsOfRefs: (read, exampleTexts) => textsOfRefs(tree, read, exampleTexts),
    nodesOfRefs: (read) => new Map(read.entries.map((entry) => [entry.ref, entry.node_ids] as const)),
    tokenCount: input.tokenCount, log: input.log });
}

/* ----------------------------------------------------------------- the writing */

/** The lines an earlier answer held as argued: an amount in one of them counts as argued, on every line. A corrected answer's lines have no states. */
const arguedLinesOf = (answer: EndGame | CorrectedEndGame | null): readonly string[] => (answer === null || "corrected" in answer ? []
  : answer.parts.flatMap((part) => part.lines).filter((line) => !line.unargued_amount && line.state !== "NOT_ARGUED").flatMap((line) => said(line.text, line.other)));

/** What the version before says of itself and the new one takes over. */
type AskedBefore = Pick<EndGame, "asked_for" | "builds_on" | "harm">;
/**
 * Of an answer staff corrected, only what their page shows goes on: its two texts and its advice mark. The page's own question stands for what
 * was asked, as in the public notebook (packages/contract publicNotebookOf), no page it built on is named, and the owner's own version is not
 * read at all: any of its texts may hold what staff took out.
 */
function askedBeforeOf(basis: EndGameBasis, question: string): Readonly<{ asked: AskedBefore | null; owners: EndGame | null }> {
  const before = basis.endGame ?? basis.ownersEndGame;
  if (before !== null && "corrected" in before) return { asked: { asked_for: question, builds_on: null, harm: before.harm }, owners: null };
  const owners = basis.ownersEndGame;
  return { asked: before, owners: owners !== null && "corrected" in owners ? null : owners };
}

/** What the reply says the dig changed, under the rules every update's parts are kept by: a part that breaks one is left out. */
const keptUpdateOf = (update: AnswerUpdateFields, index: ReportIndex): AnswerUpdateFields => {
  const { moved, settled, still_open } = answerUpdateDraftOf({ segments: [], ...update }, index);
  return Object.freeze({ moved, settled, still_open });
};

/** The parts as the checker reads them beside the answer, under the names the update's own check has for them. */
const updateFieldsOf = (update: AnswerUpdateFields): readonly FramedMaterialField[] => [
  ...(update.moved === "" ? [] : [materialField("moved", update.moved)]), ...(update.settled === "" ? [] : [materialField("settled", update.settled)]),
  ...(update.still_open === null ? [] : [materialField("still_open", JSON.stringify(update.still_open))])];

const NO_UPDATE: AnswerUpdateFields = Object.freeze({ moved: "", settled: "", still_open: null });

/** The objections of the path this dig dug that nobody had answered and that are argued now: the path took them, or the dig was started on them (`notebookAfterDig`). */
const objectionsCheckedBy = ({ basis, positionRef }: EndGameAfterDigInput, now: Notebook): readonly string[] => now.entries.filter((entry) => entry.kind === "ATTACK" && entry.path_id === positionRef
  && entry.status === "ARGUED" && basis.notebook.entries.some((one) => one.ref === entry.ref && one.attack === "UNANSWERED")).map((entry) => entry.ref);

/**
 * What this dig brought to the answer, or closed in it, by the names a line may rest on, for the marks of its person's own answer (./end-game-changes.ts):
 *  - the open point it settled, and the objections of its path it checked (`closed`);
 *  - what the notebook holds now of the path it dug, or of those it added, and did not say before, and each disagreement one of those entries is in. An
 *    item that stands as it did is none of them, though a dig numbers its path's items anew;
 *  - its own card, points and sources, and the paths it added. A path that stood before is none: a line that rests on it alone rests on nothing new.
 */
function broughtByDig({ runId, input: tree, basis, positionRef }: EndGameAfterDigInput, now: Notebook, closed: ReadonlySet<string>, names: Iterable<string>): ReadonlySet<string> {
  const isAdded = (path: DossierPath): boolean => path.added !== undefined && lower(path.added.runId) === lower(runId);
  const ownPaths = new Set([positionRef, ...tree.first.paths.filter(isAdded).map((path) => path.ref)]);
  const had = new Set(basis.notebook.entries.map((entry) => entry.ref));
  const isNew = (entry: NotebookEntry): boolean => entry.path_id !== null && ownPaths.has(entry.path_id) && !had.has(entry.ref) && !basis.notebook.entries.some((one) =>
    one.path_id === entry.path_id && one.kind === entry.kind && one.status === entry.status && isSaidBefore(entry.text, one.text) && isSaidBefore(entry.other ?? "", one.other ?? ""));
  const brought = new Set([...closed, ...now.entries.filter(isNew).map((entry) => entry.ref)]);
  for (const entry of now.entries) if (entry.kind === "CONFLICT" && entry.about?.some((ref) => brought.has(ref)) === true) brought.add(entry.ref);
  const cards = digsInTreeOrder(tree);
  const isOwn = (dig: DossierDig): boolean => lower(dig.runId) === lower(runId);
  const refsOf = (paths: readonly DossierPath[], digs: readonly DossierDig[]) => dossierRefsOf({ ...tree, first: { ...tree.first, paths } }, digs);
  const [all, own, others] = [dossierRefsOf(tree, cards), refsOf(tree.first.paths.filter(isAdded), cards.filter(isOwn)), refsOf(tree.first.paths.filter((path) => !isAdded(path)), cards.filter((dig) => !isOwn(dig)))];
  for (const kind of ["pathRef", "pointRef", "cardRef", "sourceRef"] as const) for (const key of own[kind].keys()) if (!others[kind].has(key)) brought.add(all[kind].get(key)!);
  const card = all.cardRef.get(lower(runId));
  // A dig's own paths are named under its card (`G2.D1`).
  if (card !== undefined) for (const name of names) if (name.startsWith(`${card}.`)) brought.add(name);
  return brought;
}

/** The version a dig writes, or what it ends in. A stop that ends this copy leaves as it came. */
export async function writeEndGameAfterDig(input: EndGameAfterDigInput): Promise<EndGameAfterDig> {
  const { basis, input: tree } = input;
  const ordinary = (reason: string): EndGameAfterDig => {
    input.log(END_GAME_AFTER_DIG_ORDINARY, { reason });
    return Object.freeze({ kind: "ORDINARY" });
  };
  if (ordinaryUpdateOnRecord(input.book)) return ordinary("ON_RECORD");
  const notebookNow = notebookOfDig(input);
  if (notebookNow === null) return Object.freeze({ kind: "FAILED", failureCode: MAIN_ANSWER_INPUT_EMPTY });
  const { asked, owners } = askedBeforeOf(basis, tree.question.line);
  const earlierAnswer = basis.endGame === null ? said(...tree.earlier?.segments ?? []).join("\n\n") : endGameText(basis.endGame);
  if (asked === null || earlierAnswer === "") throw new TypedDomainError(END_GAME_EARLIER_ANSWER_UNREAD, "The answer before this one does not read");
  const built = await materialOf(input, notebookNow, earlierAnswer);
  if (built === null) return ordinary("MATERIAL_TOO_LARGE");
  const { notebook, textsOfRef } = built;
  textsWithDigPaths(textsOfRef as Map<string, readonly string[]>, built.material.refs);
  input.log("END_GAME_MATERIAL", { entries: notebook.entries.length, cuts: built.cuts, pages: built.pages });

  const { question } = tree;
  const alwaysArgued = [...said(question.line, question.place, question.time, question.purpose, asked.asked_for, notebook.entries.find((entry) => entry.kind === "BRIEF")?.text),
    ...arguedLinesOf(basis.endGame), ...arguedLinesOf(owners)];
  const finish = (draft: EndGameDraft, standing: readonly EndGameStanding[], buildsOn: EndGame["builds_on"], book = notebook, closed: ReadonlySet<string> = new Set()) =>
    finishEndGame({ draft, notebook: book, standing, askedFor: asked.asked_for, harm: asked.harm, buildsOn, textsOfRef, alwaysArgued, closed });
  const index = withThisDig(built.dossier.material, { ...input.thisDig, ref: null }).index;
  const written = await writeEndGame({
    runId: input.runId, subjectItemId: input.subjectItemId, contractHash: input.contractHash, lane: "story", contracts: endGameContractsOf({ afterDig: true }),
    keyOf: endGameAfterDigCallSiteKey, attackKeyOf: () => { throw new TypedDomainError("END_GAME_ATTACK_CALL_SITE_INVALID", "Nobody attacks an answer after a dig"); },
    writer: input.writer, checker: input.checker, writerBackups: input.writerBackups, checkerBackups: input.checkerBackups, attackersFor: () => [],
    ...(input.book === null ? {} : { checkHeld: (request: ProviderCallRequest) => replayHolds(input.book!, request) }),
    secondReading: !input.free, afterDig: true, material: built.material,
    codeGaps: (draft) => codeFindingsOf(draft, notebook, { textsOfRef, alwaysArgued }),
    fits: (draft) => endGamePlainFits(finish(draft, [], null).endGame), textOf: endGameText,
    updateFields: (update) => updateFieldsOf(keptUpdateOf(update, index)),
    send: input.send, guard: investigationReportGuard, languageCheck: replyLanguageCheckFor(question.line, question.language, END_GAME_PROSE),
    randomBytes: closingRandomBytes(cryptoRandomBytes(32)), writerBound: INVESTIGATION_REPORT_POLICY.answerBound,
    checkerBound: INVESTIGATION_REPORT_POLICY.checkerBound, endsCopy: endsThisCopy, log: input.log
  });
  if (written.outcome === "FAILED") return Object.freeze({ kind: "FAILED", failureCode: written.failureCode });

  const { draft } = written;
  logWouldChange(input.log, draft, notebook);
  const named = [...[...draft.parts.flatMap((part) => part.lines), ...draft.choices].flatMap((item) => item.rests_on),
    ...draft.entries.filter((entry) => entry.used).map((entry) => entry.entry)];
  const buildsOn = await buildsOnOf(named, { ...built, afterDig: { buildsOn: asked.builds_on } }, input.pageLinkOf);
  // A finding on no line and no entry may be on what the reply says the dig changed, and nothing tells which part: none of them is kept. One
  // that was on a line the repair took away was on the answer.
  const objected = written.standing.some((finding) => finding.by === "CHECK" && finding.line === null && finding.entry === null && finding.wasLine === undefined);
  const update = objected || written.update === null ? NO_UPDATE : keptUpdateOf(written.update, index);
  const settled = input.point === undefined ? "" : (input.point.settled === undefined ? update.settled : input.point.settled ?? "").trim();
  const closed = new Set([...refsClosedWith(notebook, new Set(settled === "" ? [] : input.point!.refs)), ...objectionsCheckedBy(input, notebook)]);
  const finished = finish(draft, standingOf(written.standing), buildsOn, notebookWithPointClosed(notebook, closed, settled), closed);
  // What a dig that added a path left open is said by this writing alone: the next dig reads it from the notebook this version is kept with.
  const kept = update.still_open === null ? finished.notebook : notebookWithLeftOpen(finished.notebook, { pathId: input.positionRef, text: update.still_open.text,
    nodeIds: tree.first.paths.find((path) => path.ref === input.positionRef)!.points.map((point) => point.id), byForm: input.digs !== undefined });
  const sourced = built.dossier.digSourcedRefs.get(lower(input.runId)) ?? new Set<string>();
  const pointRef = dossierRefsOf(tree, digsInTreeOrder(tree)).pointRef;
  const restsOnSource = (ref: string): boolean => sourced.has(ref) || (built.nodesOfRef.get(ref) ?? []).some((id) => sourced.has(pointRef.get(lower(id)) ?? ""));
  const endGame = endGameAsReadBack({ ...finished.endGame, ...shortenedBy(built.cuts) });
  // What the dig settled, as its own check left it: said by this reply when it added a path, else by its own rewrite. With nothing settled no line is marked.
  const didSettle = settled !== "" || ((input.thisDig.addsPath ? update.settled : tree.digs.find((dig) => lower(dig.runId) === lower(input.runId))?.result?.settled) ?? "").trim() !== "";
  return Object.freeze({
    kind: "WRITTEN", endGame: input.ownAnswer !== true ? endGame : withChangedLines(endGame, basis.endGame, { rests_on: finished.notebook.rests_on,
      refs: didSettle ? broughtByDig(input, notebook, closed, built.material.refs) : new Set() }),
    notebook: { ...kept, written: { artifact_ref: written.writerArtifactRef, attempt: written.attempt, check_refs: [...written.checkerArtifactRefs],
      checked: written.checked } },
    update,
    basis: named.some(restsOnSource) ? "SOURCES" : "REASONING", reserved: written.standing.some((finding) => finding.by !== "CODE"), written
  });
}

/** The version's two plain texts, as every earlier release stores and reads an answer. */
export const endGameSegmentsOf = (endGame: EndGame): readonly string[] => Object.freeze([...endGamePlainTexts(endGame)]);
