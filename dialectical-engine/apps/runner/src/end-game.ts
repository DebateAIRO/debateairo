import { randomBytes as cryptoRandomBytes } from "node:crypto";
import {
  END_GAME_LIMITS, EndGameSchema, EndGameSourceSchema, WEB_CONTRACT_LIMITS, endGamePlainFits, endGamePlainTexts, type EndGame, type EndGameSource, type Notebook,
  type NotebookEntry, type PathGapRound
} from "@debateai/contract";
import { runMayBeTriedAgain } from "@debateai/battery";
import {
  PostgresWebEvidenceRepository, WEB_EVIDENCE_CARRIERS, decryptLeasedContentForRun, prepareLeasedContentEncryptionForRun, withRunContentLease,
  type EndGameTurn, type PathResultsStore, type Pool, type WebEvidenceRead
} from "@debateai/db";
import { QUESTION_LANGUAGE_FIELD, READER_FIELD, TypedDomainError, cutOnWholeCharacters, replyLanguageCheckFor } from "@debateai/kernel";
import { buildFramedPrompt, type FramedMaterialField, type ProviderCallRequest } from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import type { ComposedSegment } from "@debateai/serve";
import {
  END_GAME_PROSE, endGameAttackKey, endGameContractsOf, endGameOrdinaryRefWordsOf, endGameText, gapSentenceOf, notebookForAi, writeEndGame,
  type EndGameCall, type EndGameDraft, type EndGameFinding, type EndGameMaterial, type EndGameStep, type LeftoverArgued, type StoryCheckerBackups, type StoryRoleMaker
} from "@debateai/story";
import { endGameGaps, finishEndGame, wouldChangeCountsOf, type EndGameStanding } from "./end-game-checks.js";
import { attackerSeats, oneCompanyAttackerSeats, oneCompanyLastAttacker } from "./end-game-seats.js";
import { endsThisCopy } from "./engine-judging.js";
import { engineContractHash } from "./engine-contracts.js";
import { closingRandomBytes } from "./investigation-close.js";
import { dossierFieldsWith, dossierRefsOf, investigationReportGuard, type Dossier, type DossierInput } from "./investigation-dossier.js";
import { examplePageIdsOf, exampleSourcesOf, leftoversOf, notebookOf, notebookWithArgued, packOfExample, withExamplesNotRead, type DigPack, type PageLinks } from "./notebook.js";
import { PATHS_MAIN_ANSWER_SUBJECT, pathsDossierInput, refToNodeOf, type PathsDossierPath, type PathsMainAnswerInput } from "./paths-main-answer.js";
import { passageRecordedPacket } from "./passage-record.js";
import { END_GAME_CONTRACT, notebookHashOf, type EndGameNow, type ReplayBook } from "./run-replay.js";
import { fitDossierToTokenLine } from "./token-line.js";
import { insideExamples, webPacksShown, type DebateWebPacks, type WebPack, type WebPackPage } from "./web-packs.js";

/**
 * THE RUN WRITES ONE ANSWER (design 2026-12-22, stage 1). When the person asked to be given a thing (a recipe, a plan, a letter), the main
 * answer IS that thing: written from the notebook by one AI, checked by code and by another AI, attacked on paid plans, repaired at most once
 * (packages/story `writeEndGame`), then finished by code (`finishEndGame`) and stored with its notebook, sealed, before anything is served.
 *
 * ITS CALLS are the debate's own answer calls: the writer's and the checker's keys and subject are the main answer's, the attackers' are
 * ENDGAME:ATTACK:<n>, all on the served lane, so they draw on the answer's own money and are never walled. A TURN is one attempt at the whole
 * answer, four rounds of keys: a debate that is run again because nobody could write it starts a new turn, so no key of a failed turn is
 * asked again, and the failed turns' calls become the site's once the new turn's writer answers (`waiveTurn`).
 *
 * WHAT A FAILURE LEAVES: nothing stored and nothing served. The debate stops with END_GAME_WRITE_FAILED, a stop of ours: it is tried again
 * by itself, and the person can carry it on. When no further try is possible (`endGameLastTryOf`), whatever failed, or when an earlier copy
 * already went on to it and got it answered, the run writes the ordinary main answer instead, which ends at worst in the paths' own lines. A
 * debate too wide for this writing, whatever is cut, is no failure: there is no end game, nobody was asked, and the run writes the ordinary main answer too. So a person always gets one. Logs ids, counts, sizes and codes only.
 */

export const END_GAME_WRITE_FAILED = "END_GAME_WRITE_FAILED" as const;
/** Logged when the material fits only without the room for code's gaps (`gapRoomBytes`), and when it does not fit even so: no end game. */
export const END_GAME_GAP_ROOM_GIVEN_UP = "END_GAME_GAP_ROOM_GIVEN_UP" as const;
export const END_GAME_MATERIAL_TOO_LARGE = "END_GAME_MATERIAL_TOO_LARGE" as const;
/** Logged when it failed and no further try is possible, or an earlier copy's ordinary main answer is on record: the run goes on to that one. */
export const END_GAME_LAST_TRY = "END_GAME_LAST_TRY" as const;
/** Logged before `END_GAME_LAST_TRY` when what failed is a fault of ours (its code or class only), not a writing nobody could do. */
export const END_GAME_UNEXPECTED_ERROR = "END_GAME_UNEXPECTED_ERROR" as const;
/** Logged when another copy stored its end game while this one wrote the ordinary main answer: the stored one is served. */
export const END_GAME_STORED_MEANWHILE = "END_GAME_STORED_MEANWHILE" as const;

/** The rounds one turn takes: the writer's two and a backup writer's two. */
const ROUNDS_PER_TURN = 4;
const STEPS: readonly EndGameStep[] = ["WRITE", "REPAIR", "CHECK", "CHECK_AGAIN"];
const ATTACKERS_MAX = 3;

/** One step's key at its turn (0 the first). `backup`: a writing step by a backup writer, a checking step by a backup checker. */
export function endGameCallSiteKey(step: EndGameStep, backup: boolean, turn: number): string {
  if (!Number.isSafeInteger(turn) || turn < 0) throw new RangeError("END_GAME_TURN_INVALID");
  const writes = step === "WRITE" || step === "REPAIR";
  const round = ROUNDS_PER_TURN * turn + (step === "WRITE" || step === "CHECK" ? 1 : 2) + (writes && backup ? 2 : 0);
  return writes ? `COMPOSER:SYNTHESIZER:${round === 1 ? "INITIAL" : "RETRY"}:${String(round)}`
    : `POST_COMPOSE_R9:EVALUATOR:${String(round)}${backup ? ":BACKUP" : ""}`;
}

/** Every key a turn may have asked. */
export function endGameKeysOfTurn(turn: number): readonly string[] {
  return [...STEPS.flatMap((step) => [endGameCallSiteKey(step, false, turn), endGameCallSiteKey(step, true, turn)]),
    ...Array.from({ length: ATTACKERS_MAX }, (_, at) => endGameAttackKey(at + 1, turn))];
}

/**
 * Who an earlier copy's record holds an end game's answer of, still to be handed back, at the keys `matches` accepts. `anyRelease`: also one of
 * an older release that may not stand, for the one question whether a writing still waits there (`ownRepairOnRecord`).
 */
export type AnsweredBy = (matches: (callSiteKey: string) => boolean, anyRelease?: boolean) => readonly string[];

/**
 * The end game's own calls on record that could be handed back to this copy, asked under `now`. An ordinary main answer of the same debate (its
 * other fallbacks) was asked at the same keys, its second round at the repair's: the contract each recorded prompt names tells them apart, so an
 * ordinary round is never read as a repair. An older release's answer that may not stand beside this copy's notebook is left out: it steers
 * neither the turn, nor who attacks, nor the first check.
 */
export function endGameAnsweredBy(book: Pick<ReplayBook, "answeredBy">, now: EndGameNow): AnsweredBy {
  return (matches, anyRelease = false) => book.answeredBy((callSiteKey, contractId) => contractId !== null && END_GAME_CONTRACT.test(contractId)
    && matches(callSiteKey), anyRelease ? undefined : now);
}
/** Whether an ordinary main answer's call is on record, answered and not read back yet. */
export const ordinaryAnswerOnRecord = (book: Pick<ReplayBook, "answeredBy">): boolean =>
  book.answeredBy((callSiteKey, contractId) => callSiteKey.startsWith("COMPOSER:SYNTHESIZER:") && contractId !== null && !END_GAME_CONTRACT.test(contractId)).length > 0;

/**
 * Why no further try of a writing that failed is possible, or null while one is: the run used every AI attempt its receipt allows, so no
 * writer may be asked now or later (`mayAsk`, the gate every call of the answer passes); or this is the last turn the debate gets by itself
 * or from its person (`runMayBeTriedAgain`: the automatic retry's and Continue's own rule).
 */
export async function endGameLastTryOf(began: EndGameTurn, mayAsk: () => Promise<void>): Promise<"ATTEMPT_CEILING" | "LAST_TURN" | null> {
  try {
    await mayAsk();
  } catch (error) {
    if (!(error instanceof TypedDomainError) || error.code !== "RUN_COST_ENVELOPE_EXHAUSTED") throw error;
    return "ATTEMPT_CEILING";
  }
  return runMayBeTriedAgain(began) ? null : "LAST_TURN";
}

/**
 * The turn this copy writes in: the newest one up to `now` whose writer already answered (that answer is paid: it is read back and the turn
 * goes on), else `now`, the debate's own count of its tries. Read before any call.
 */
export function endGameTurnOf(answeredBy: AnsweredBy, now: number): number {
  for (let turn = now; turn >= 0; turn -= 1) {
    const written = new Set([endGameCallSiteKey("WRITE", false, turn), endGameCallSiteKey("WRITE", true, turn)]);
    if (answeredBy((key) => written.has(key)).length > 0) return turn;
  }
  return now;
}

/**
 * THE REPAIR OF THIS VERY ANSWER: whether the answer `writerRef` just gave has its own repair on record. That repair is by the same AI, from the
 * seat it wrote from, and the writing it repaired has left the record: it was read back. One that still waits there was not: this answer was
 * asked anew, in other words or from another seat, and the repair is of another one. Asked once the answer is there; the first check
 * (`checkOnRecordOf`) and the attackers both go by it. Not seen: a recorded writing that could not be read when it was handed back has left
 * the record too, though this answer was then asked anew.
 */
function ownRepairOnRecord(answeredBy: AnsweredBy, turn: number, writerRef: string): boolean {
  const holds = (step: EndGameStep, backup: boolean, anyRelease = false): boolean =>
    answeredBy((key) => key === endGameCallSiteKey(step, backup, turn), anyRelease).includes(writerRef);
  return [false, true].some((backup) => holds("REPAIR", backup) && !holds("WRITE", backup, true));
}

/**
 * Who attacks the answer, once it is known who wrote it (`EndGameCall.attackersFor`): at most `count`, the plan's number the debate's receipt
 * holds, never the writer, and no AI that failed on this answer. An AI whose attack is already recorded at a seat of this turn keeps that
 * seat even when it failed since at another step: its paid answer is handed back at its own key, so no other AI is asked there. Once this
 * very answer's repair is recorded (`ownRepairOnRecord`), only the recorded attacks are asked: a new finding would change the repair's words and
 * buy it again. Any other answer gets all its attackers.
 */
export function endGameAttackersFor(input: Readonly<{ backups: StoryCheckerBackups; count: number; turn: number; answeredBy: AnsweredBy;
  oneCompany: boolean; modelOf: (providerRef: string) => string }>): EndGameCall["attackersFor"] {
  const recordedAt = (n: number): readonly string[] => input.answeredBy((key) => key === endGameAttackKey(n, input.turn));
  return (writerRef, failedRefs) => {
    const repairBought = ownRepairOnRecord(input.answeredBy, input.turn, writerRef);
    const recorded = new Set(Array.from({ length: input.count }, (_, at) => recordedAt(at + 1)).flat());
    const failed = new Set(failedRefs);
    const backups: StoryCheckerBackups = Object.freeze({ ...input.backups,
      candidates: Object.freeze(input.backups.candidates.filter(({ providerRef }) => !failed.has(providerRef) || recorded.has(providerRef))) });
    const seats = input.oneCompany ? oneCompanyAttackerSeats(backups, writerRef, input.count, input.modelOf, recordedAt)
      : attackerSeats(backups, writerRef, input.count, recordedAt);
    return repairBought ? seats.filter(({ n, seat }) => recordedAt(n).includes(seat.providerRef)) : seats;
  };
}

/**
 * The writer's own attack when none came back in a one-company debate (`EndGameCall.lastAttacker`), whatever it failed at before: nobody else is
 * left. Never once this very answer's repair is recorded (`ownRepairOnRecord`): a new finding would change the repair's words and buy it again.
 */
export function endGameLastAttackerFor(input: Readonly<{ backups: StoryCheckerBackups; count: number; turn: number; answeredBy: AnsweredBy;
  modelOf: (providerRef: string) => string }>): NonNullable<EndGameCall["lastAttacker"]> {
  return (writerRef, lost) => ownRepairOnRecord(input.answeredBy, input.turn, writerRef) ? null
    : oneCompanyLastAttacker(input.backups, writerRef, input.count, input.modelOf, lost);
}

/* ----------------------------------------------------------------- the material */

export type EndGameRunInput = PathsMainAnswerInput & Readonly<{
  /** What the person said the answer should give them (`resultBriefOf`), and the answer they chose, as stored. */
  brief: string;
  askedFor: string;
  /** Whether the question was marked as able to harm (`purposeLinesHarm`). */
  harm: boolean;
  /** The gap round; null: it had none. */
  gap: PathGapRound | null;
  /** The debate's packs; null: it kept no page. */
  packs: DebateWebPacks | null;
  /** The label of every page extract a saved point cites, the openings counted (`notebookOf`). */
  citedExtracts: ReadonlySet<string>;
  /** A page's address from its sealed row; null when it has none or it cannot be read. */
  pageLinkOf: (pageId: string) => Promise<string | null>;
  /** Each path's root statement as the root argued it, by path id: what a line that rests on the path may take an amount from. */
  rootStatements: ReadonlyMap<string, string>;
  /** The debate's own count of its tries: the turn, unless an earlier copy's record holds one to go on with. */
  turnNow: number;
  /** What the record says of this writing, asked once, when its notebook is known (`EndGameSteered`). */
  steer: (notebookHash: string | null) => EndGameSteered;
  /** Hands an earlier turn's calls at one key to the site; it never throws. Absent: nothing to hand over. */
  waiveTurn?: (callSiteKey: string) => Promise<void>;
  /** Hands an older release's open charges at this turn's keys to the site, once `request`, this turn's writing, is answered (./run-replay.ts
   * `waiveOlderEndGame`); it never throws. Absent: nothing to hand over. */
  waiveOlder?: (request: ProviderCallRequest, siteKeys: readonly string[]) => Promise<void>;
  /** The step that argues what the debate left over, before the writing. Absent: this run argues none of it. */
  leftovers?: EndGameLeftovers;
  store: Pick<PathResultsStore, "recordEndGame" | "readEndGame" | "readNotebook">;
  /** A stop that ends this copy: it leaves as it came. */
  endsCopy: (error: unknown) => boolean;
}>;

/** What the writing asks of the step that argues what the debate left over (./leftovers-run.ts makes it for one run). */
export type EndGameLeftovers = Readonly<{
  /** The most that may be argued: the places the held rounds left. */
  places: number;
  /** The room to leave free beside the material for what may be said of `count` of them, in bytes. */
  spareBytes: (count: number) => number;
  /** Whether a writing of this debate's end game is on record, of any release: from then on nothing new is argued. */
  writingBegan: () => boolean;
  /** What the two AIs said of each that was argued, by its ref. `onRecordOnly`: only what an earlier copy argued whole is read back. */
  argue: (input: Readonly<{ notebook: Notebook; places: number; onRecordOnly: boolean; exampleTextOf: (entry: NotebookEntry) => string | null;
    closing: readonly FramedMaterialField[] }>) => Promise<ReadonlyMap<string, LeftoverArgued>>;
  /** The answer is stored: the charges of the step's earlier calls that nothing used go to the site; it never throws. */
  waiveRest: () => Promise<void>;
}>;

/**
 * What an earlier copy's record settles before any call: the turn this copy writes in (`endGameTurnOf`), who it still holds an answer of that
 * may stand (`endGameAnsweredBy`), and who attacks (`endGameAttackersFor`, `endGameLastAttackerFor`). It follows from the notebook the calls will hold, so the material is
 * made first.
 */
export type EndGameSteered = Readonly<{ turn: number; answeredBy: AnsweredBy; attackersFor: EndGameCall["attackersFor"];
  lastAttacker?: EndGameCall["lastAttacker"] }>;

/**
 * The notebook of a writing, as the record will hold it in every call of it (`notebookHashOf`): the box alone, framed as the writer's call
 * frames it and put in the recorded form by the function every call is recorded by. Null: the material has no notebook.
 */
export function endGameNotebookHash(runId: string, material: Pick<EndGameMaterial, "shared">): string | null {
  const box = material.shared.filter((entry) => entry.name === "notebook");
  if (box.length === 0) return null;
  const { packet } = buildFramedPrompt({ contract: endGameContractsOf({ afterDig: false }).write, material: box });
  return notebookHashOf(passageRecordedPacket(runId, packet).messages);
}

/** What a ref of the material names a page by: a pack's page (its address is asked by its id) or a source of the dossier. */
export type AnswerSourceRef = Readonly<{ title: string | null; site: string; link: string | null } & ({ pageId: string } | { pageId?: undefined })>;

/** What was left out to stay under the size line, in this order. No entry of the notebook is ever among it. */
export type EndGameCut = "POINTS_SIX" | "NO_POINTS" | "PAGE_TEXTS" | "UNUSED_EXAMPLES";
/** The cuts that kept an argument or a page's words from the answer's writer. An example nobody used is said on its own entry instead (`withExamplesNotRead`). */
const SHORTENING: ReadonlySet<EndGameCut> = new Set(["POINTS_SIX", "NO_POINTS", "PAGE_TEXTS"]);
/** The answer's own mark that its writer did not get every argument and page quote (the contract's `shortened`); no member when it did. */
export const shortenedBy = (cuts: readonly EndGameCut[]): Pick<EndGame, "shortened"> => (cuts.some((cut) => SHORTENING.has(cut)) ? { shortened: true } : {});
export type EndGameMaterialBuilt = Readonly<{
  material: EndGameMaterial;
  notebook: Notebook;
  /** The texts behind every ref a line may rest on (the amounts check). */
  textsOfRef: ReadonlyMap<string, readonly string[]>;
  /** The run's nodes behind a ref: a path's root, a point, an entry's points; a page has none. */
  nodesOfRef: ReadonlyMap<string, readonly string[]>;
  /** Every ref that names a page. */
  sources: ReadonlyMap<string, AnswerSourceRef>;
  /** Whether the debate's pages were given. */
  pages: boolean;
  cuts: readonly EndGameCut[];
}>;

export const materialField = (name: string, content: string): FramedMaterialField => Object.freeze({ name, content });
const bytesOf = (text: string): number => Buffer.byteLength(JSON.stringify(text), "utf8");
export const said = (...texts: readonly (string | null | undefined)[]): string[] => texts.filter((text): text is string => typeof text === "string" && text.trim() !== "");

/** An example as `pages` may hold it: the page and the text to keep whole, and whether the debate cites it, or a path of it cites that page. `dig`: the pack of a dig that read it. */
export type EndGameExample = Readonly<{ pathId: string; pageId: string; quote: string; cited: boolean; dig?: DigPack }>;
/** How much of the pages goes: every text a pack shows and every example; the examples alone; the examples a path cites. */
type PageTexts = "ALL" | "EXAMPLES" | "CITED_EXAMPLES";

/** A quote of the dossier may end in an ellipsis (`cutQuoteAtWordEdge`). */
const quoteStart = (quote: string): string => quote.replace(/\s*…$/u, "");
/** Whether a path's points cite the page: by its site and title, or, with no title, by the words quoted from it. */
function citesPage(path: Pick<PathsDossierPath, "sources">, page: WebPackPage, pack: WebPack): boolean {
  return path.sources.some((source) => source.site === page.site && source.title === page.title && (page.title !== null
    || pack.extracts.some((extract) => extract.pageId === page.pageId && extract.quote.startsWith(quoteStart(source.quote)))));
}

/**
 * The pages, under the path whose pack holds them, each page one ref `W<n>` numbered from `firstRef`: what a pack shows within the packs'
 * shared size, and every example whole, also one that size left out. Of a dig's packs the examples alone, after its path's own pages: they take no
 * room from the first debate's, and what else a dig quotes stands beside its points. Null when no path kept a pack and no dig an example.
 */
function pagesOf(input: Readonly<{ paths: readonly Readonly<{ pathId: string }>[]; packs: DebateWebPacks | null; pathRefOf: ReadonlyMap<string, string>;
  firstRef: number; examples: readonly EndGameExample[]; texts: PageTexts }>)
  : Readonly<{ json: string; sources: ReadonlyMap<string, AnswerSourceRef>; textsOf: ReadonlyMap<string, readonly string[]> }> | null {
  const kept = input.paths.flatMap((path): { ref: string; pathId: string; pack: WebPack; dig?: DigPack }[] => {
    const pack = input.packs?.packOf(path.pathId);
    const ref = input.pathRefOf.get(path.pathId);
    if (ref === undefined) return [];
    const digs = new Set(input.examples.flatMap((example) => (example.dig !== undefined && example.pathId === path.pathId ? [example.dig] : [])));
    return [...(pack === undefined ? [] : [{ ref, pathId: path.pathId, pack }]), ...[...digs].map((dig) => ({ ref, pathId: path.pathId, pack: dig.pack, dig }))];
  });
  if (kept.length === 0) return null;
  const refOfPage = new Map<string, string>();
  const sources = new Map<string, AnswerSourceRef>();
  const textsOf = new Map<string, readonly string[]>();
  // A pack that shows nothing takes no share; its page stands here only when an example of it is handed on whole.
  const shownOf = new Map(webPacksShown(kept.filter(({ dig }) => dig === undefined)).map(({ read, shown }) => [read.pack, shown] as const));
  const entries: { path: string; pages: unknown[] }[] = [];
  for (const { ref: pathRef, pathId, pack, dig } of kept) {
    const shown = shownOf.get(pack) ?? { pages: [], extracts: [] };
    const shownPages = new Set(shown.pages.map((page) => page.page));
    const shownExtracts = new Set(shown.extracts.map((extract) => extract.id));
    const examples = input.examples.filter((example) => example.pathId === pathId && example.dig === dig);
    const pages = pack.pages.flatMap((page) => {
      const whole = examples.filter((example) => example.pageId === page.pageId);
      if (!shownPages.has(page.rank) && whole.length === 0) return [];
      // A quote inside an example that is handed on whole is read there, also when the pack's size left that example out.
      const inside = insideExamples(pack.extracts.filter((extract) => extract.example === true && whole.some(({ quote }) => quote === extract.quote)));
      const extracts = pack.extracts.filter((extract) => extract.pageId === page.pageId && (extract.example === true || !inside(extract))).filter((extract) => {
        const example = whole.find(({ quote }) => quote === extract.quote);
        return example === undefined ? input.texts === "ALL" && shownExtracts.has(extract.label) : input.texts !== "CITED_EXAMPLES" || example.cited;
      }).map((extract) => extract.quote);
      const ref = refOfPage.get(page.pageId) ?? `W${String(input.firstRef + refOfPage.size)}`;
      refOfPage.set(page.pageId, ref);
      sources.set(ref, Object.freeze({ pageId: page.pageId, title: page.title, site: page.site, link: dig?.links.get(page.pageId) ?? null }));
      textsOf.set(ref, [...new Set([...textsOf.get(ref) ?? said(page.title), ...extracts])]);
      return [{ ref, title: page.title, site: page.site, date: page.date, ...(extracts.length === 0 ? {} : { extracts }) }];
    });
    if (pages.length === 0 && !shownOf.has(pack)) continue;
    const before = entries.at(-1);
    if (before?.path === pathRef) before.pages.push(...pages);
    else entries.push({ path: pathRef, pages });
  }
  return entries.length === 0 ? null : Object.freeze({ json: JSON.stringify(entries), sources, textsOf });
}

/** A field's bytes in the packet, with room for its frame. */
const fieldBytes = (fields: readonly FramedMaterialField[]): number =>
  fields.reduce((sum, entry) => sum + Buffer.byteLength(entry.name, "utf8") + bytesOf(entry.content) + 256, 0);
/** What a gap that code finds adds to the repair beside its entry's text: its sentence and the names of its members. */
const GAP_ROOM_BYTES = 256;
/** Every box of an entry that holds words of the debate. */
const boxesOf = (entry: NotebookEntry): readonly string[] => said(entry.text, entry.other, entry.what, entry.reason, entry.argument, entry.reply);
/** Room for code's gaps, which only the repair reads: each may repeat a whole entry, every box of it. Code reports none about the brief or a GAP
 * (./end-game-checks.ts), so neither is counted. The answer and what the AIs found have the dossier's own room for a second round, always kept. */
const gapRoomBytes = (notebook: Notebook): number => notebook.entries.filter((entry) => entry.kind !== "BRIEF" && entry.kind !== "GAP")
  .reduce((sum, entry) => boxesOf(entry).reduce((own, box) => own + bytesOf(box), sum) + GAP_ROOM_BYTES, 0);
/** Room for the longest instruction, which may be longer than the one the dossier is fitted under. */
function instructionRoomBytes(afterDig: boolean): number {
  const { write, check, attack, repair } = endGameContractsOf({ afterDig });
  return Math.max(...[write, check, attack, repair].map((contract) => bytesOf(contract.instruction) + bytesOf(contract.answerForm)));
}

/**
 * The material's tries over the size line, in order: the pages cut further each time, with the room for code's gaps kept; then, once, the
 * furthest cut without that room. A repair that then does not fit is refused before it is sent, as any repair that fails: the first answer is
 * served with what was found; a second reading that does not fit leaves the repaired one, not read again.
 */
const MATERIAL_TRIES: readonly Readonly<{ texts: PageTexts; cut: EndGameCut | null; gapRoom: boolean }>[] = Object.freeze([
  { texts: "ALL", cut: null, gapRoom: true }, { texts: "EXAMPLES", cut: "PAGE_TEXTS", gapRoom: true },
  { texts: "CITED_EXAMPLES", cut: "UNUSED_EXAMPLES", gapRoom: true }, { texts: "CITED_EXAMPLES", cut: null, gapRoom: false }
]);

/** The fields every call ends with: the reader's and the locked language's. */
const CLOSING_FIELDS: ReadonlySet<string> = new Set([READER_FIELD, QUESTION_LANGUAGE_FIELD]);

/** How far the dossier's own ladder went with the points: to six a path or fewer, and to none at all. */
function pointCutsOf(built: Dossier, paths: DossierInput["first"]["paths"]): readonly EndGameCut[] {
  if (built.leftOut === 0) return [];
  const none = paths.some((path) => path.points.length > 0) && ![...built.material.index.refs].some((ref) => ref.startsWith("P"));
  return none ? ["POINTS_SIX", "NO_POINTS"] : ["POINTS_SIX"];
}

/** The run's nodes behind each ref a line may rest on. The refs come from the whole input, so a copy that reads the answer back gets the same. */
function nodesOfRefs(input: Pick<EndGameRunInput, "runId" | "question" | "paths" | "answerWords">, notebook: Notebook): ReadonlyMap<string, readonly string[]> {
  const nodes = refToNodeOf(pathsDossierInput(input), input.paths);
  return new Map<string, readonly string[]>([...[...nodes].map(([ref, node]) => [ref, [node]] as const), ...notebook.entries.map((entry) => [entry.ref, entry.node_ids] as const)]);
}

/** The notebook's own words behind an entry: what it says, its other side, what two AIs said of it, and, of a disagreement, both items it is about. */
export function entryTextsOf(entry: NotebookEntry, notebook: Notebook): readonly string[] {
  const about = (entry.about ?? []).flatMap((ref) => notebook.entries.filter((one) => one.ref === ref));
  return said(entry.text, entry.other, entry.argument, entry.reply, ...about.flatMap((one) => [one.text, one.other]));
}

/** The texts behind the refs of the dossier and of the notebook's entries. */
function textsOfRefs(input: EndGameRunInput, notebook: Notebook, exampleTexts: (entry: NotebookEntry) => readonly string[]): Map<string, readonly string[]> {
  const refs = dossierRefsOf(pathsDossierInput(input), []);
  const pointText = new Map(input.paths.flatMap((path) => path.points).map((point) => [point.id.toLowerCase(), point.text]));
  const texts = new Map<string, readonly string[]>();
  for (const path of input.paths) {
    const { outcome } = path;
    texts.set(refs.pathRef.get(path.pathId)!, said(path.title, path.question, ...path.ownWords, outcome?.text?.line, outcome?.text?.summary, outcome?.settled,
      input.rootStatements.get(path.pathId), ...path.points.map((point) => point.text)));
    for (const point of path.points) {
      const quotes = path.sources.filter((source) => source.pointId.toLowerCase() === point.id.toLowerCase()).map((source) => source.quote);
      texts.set(refs.pointRef.get(point.id.toLowerCase())!, [point.text, ...quotes]);
    }
  }
  refs.sources.forEach(({ source }, at) => texts.set(`W${String(at + 1)}`, said(source.title, source.quote, source.line)));
  for (const entry of notebook.entries) {
    // An attack's entry is the attack and its fix: the points that answer it hold the fix.
    const answers = entry.kind === "ATTACK" ? entry.node_ids.map((id) => pointText.get(id.toLowerCase())) : [];
    texts.set(entry.ref, said(...entryTextsOf(entry, notebook), ...answers, ...exampleTexts(entry)));
  }
  return texts;
}

/** The notebook's examples whose text the packs hold: the page of each, and whether it is used: a saved point cites it (its entry is no leftover), or a path cites its page. */
export function endGameExamplesOf(notebook: Notebook, packs: DebateWebPacks | null, linkOf: PageLinks, paths: readonly Pick<PathsDossierPath, "sources">[], digPacks: readonly DigPack[] = [])
  : Readonly<{ sourceOf: ReturnType<typeof exampleSourcesOf>; examples: readonly EndGameExample[] }> {
  const sourceOf = exampleSourcesOf(notebook, packs, linkOf, digPacks);
  return Object.freeze({ sourceOf, examples: notebook.entries.flatMap((entry): EndGameExample[] => {
    const source = sourceOf.get(entry.ref);
    const pack = entry.path_id === null ? undefined : entry.extract === undefined ? packs?.packOf(entry.path_id) : packOfExample(entry.extract, packs, digPacks);
    const dig = digPacks.find((one) => one.pack === pack);
    const page = pack?.pages.find((candidate) => candidate.pageId === source?.pageId);
    return source === undefined || pack === undefined || page === undefined ? []
      : [{ pathId: entry.path_id!, ...source, cited: (entry.extract !== undefined && entry.leftover !== "UNUSED_EXAMPLE") || paths.some((path) => citesPage(path, page, pack)),
        ...(dig === undefined ? {} : { dig }) }];
  }) });
}

/** What one writing's material is made of, the first answer's and one after a dig (./end-game-after-dig.ts). */
export type EndGameMaterialParts = Readonly<{
  afterDig: boolean;
  dossierInput: DossierInput;
  refs: ReturnType<typeof dossierRefsOf>;
  /** The notebook, whole, before an example whose text had to go is marked. */
  whole: Notebook;
  wanted: string;
  packs: DebateWebPacks | null;
  /** The paths whose packs `pages` may show. */
  pagePaths: readonly Readonly<{ pathId: string }>[];
  sourceOf: ReturnType<typeof exampleSourcesOf>;
  examples: readonly EndGameExample[];
  /** The fields after the pages; `lineNumbered`: those whose texts name the answer's lines, so their "L1" is no word of the debate. */
  told: readonly FramedMaterialField[];
  lineNumbered: readonly string[];
  textsOfRefs: (notebook: Notebook, exampleTexts: (entry: NotebookEntry) => readonly string[]) => Map<string, readonly string[]>;
  nodesOfRefs: (notebook: Notebook) => ReadonlyMap<string, readonly string[]>;
  /** Room to leave free beside the material's own fields, in bytes: what the caller may still add. None when absent. */
  spareBytes?: number;
  /** The notebook whose entries the room for code's gaps is counted from. Its own when absent. */
  gapRoomOf?: Notebook;
  tokenCount: EndGameRunInput["tokenCount"];
  log: EndGameRunInput["log"];
}>;

/** The material, the dossier as it was fitted, and whether the room for code's gaps was kept. */
export type EndGameMaterialFitted = EndGameMaterialBuilt & Readonly<{ dossier: Dossier; gapRoom: boolean }>;

/**
 * The parts within the size line. Over it they are cut (`EndGameCut`), the notebook never: an example whose text had to go is marked as not
 * read in full, so no example is said to be read that was not. Null when it is too large at every try (`MATERIAL_TRIES`), the sizes logged;
 * so whether the parts fit with room for something more is asked by `spareBytes`.
 */
export async function endGameMaterialWithin(input: EndGameMaterialParts): Promise<EndGameMaterialFitted | null> {
  const { dossierInput, refs, whole, sourceOf, examples } = input;
  let last: string | null = null;
  const pageCuts: EndGameCut[] = [];
  const counts = { paths: dossierInput.first.paths.length, entries: whole.entries.length };
  let sizes = { bodyBytes: 0, addedBytes: 0 };
  for (const { texts, cut, gapRoom } of MATERIAL_TRIES) {
    const pages = pagesOf({ paths: input.pagePaths, packs: input.packs, pathRefOf: refs.pathRef, firstRef: refs.sources.length + 1, examples, texts });
    // A cut that takes nothing away is none.
    if (cut !== null && (pages?.json ?? null) === last) continue;
    last = pages?.json ?? null;
    if (cut !== null) pageCuts.push(cut);
    const isGiven = ({ pageId, quote }: Readonly<{ pageId: string; quote: string }>): boolean => [...pages?.sources ?? []]
      .some(([ref, source]) => source.pageId === pageId && pages!.textsOf.get(ref)!.includes(quote));
    const notRead = whole.entries.filter((entry) => entry.kind === "EXAMPLE").map((entry) => entry.ref)
      .filter((ref) => { const source = sourceOf.get(ref); return source === undefined || !isGiven(source); });
    const notebook = withExamplesNotRead(whole, notRead);
    const extra = [materialField("wanted", input.wanted), materialField("notebook", notebookForAi(notebook)),
      ...(pages === null ? [] : [materialField("pages", pages.json)]), ...input.told];
    const addedBytes = fieldBytes(extra) + instructionRoomBytes(input.afterDig);
    const roomForGaps = gapRoomBytes(input.gapRoomOf === undefined ? notebook : withExamplesNotRead(input.gapRoomOf, notRead));
    const built = await fitDossierToTokenLine(dossierInput, input.tokenCount, input.log, addedBytes + (input.spareBytes ?? 0) + (gapRoom ? roomForGaps : 0));
    if (built.kind === "TOO_LARGE") {
      sizes = { bodyBytes: built.bodyBytes, addedBytes };
      continue;
    }
    if (!gapRoom) input.log(END_GAME_GAP_ROOM_GIVEN_UP, { ...counts, gapRoomBytes: roomForGaps });
    const length = built.material.answerWriter.filter((entry) => entry.name === "answer_length");
    const fields = dossierFieldsWith(dossierInput, built, [...extra, ...length]);
    const shared = fields.filter((entry) => !CLOSING_FIELDS.has(entry.name));
    // Two examples of one page read the same to the writer (the page's name), so an entry holds its own text, then the page's other ones.
    const given = notebook.entries.flatMap((entry) => { const source = sourceOf.get(entry.ref); return source !== undefined && isGiven(source) ? [source] : []; });
    const textsOfRef = input.textsOfRefs(notebook, (entry) => {
      const source = sourceOf.get(entry.ref);
      return source === undefined || !isGiven(source) ? []
        : [...new Set([source.quote, ...given.filter((other) => other.pageId === source.pageId).map((other) => other.quote)])];
    });
    for (const [ref, held] of pages?.textsOf ?? []) textsOfRef.set(ref, held);
    const sources = new Map<string, AnswerSourceRef>(refs.sources.map(({ source }, at) =>
      [`W${String(at + 1)}`, Object.freeze({ title: source.title, site: source.site, link: source.link })]));
    for (const [ref, source] of pages?.sources ?? []) sources.set(ref, source);
    for (const entry of notebook.entries) {
      const source = sourceOf.get(entry.ref);
      if (source !== undefined && entry.page !== null) sources.set(entry.ref, Object.freeze({ ...entry.page, pageId: source.pageId }));
    }
    return Object.freeze({
      material: Object.freeze({ shared, closing: fields.filter((entry) => CLOSING_FIELDS.has(entry.name)),
        refs: new Set([...built.material.index.refs, ...pages?.sources.keys() ?? [], ...notebook.entries.map((entry) => entry.ref)]),
        questionLine: dossierInput.question.line,
        ordinaryRefWords: endGameOrdinaryRefWordsOf(shared.filter((entry) => !input.lineNumbered.includes(entry.name)).map((entry) => entry.content)) }),
      notebook, textsOfRef, nodesOfRef: input.nodesOfRefs(notebook), sources, pages: pages !== null,
      cuts: Object.freeze([...pointCutsOf(built, dossierInput.first.paths), ...pageCuts]), dossier: built, gapRoom
    });
  }
  input.log(END_GAME_MATERIAL_TOO_LARGE, { ...counts, ...sizes });
  return null;
}

/** The first answer's notebook, before anything is cut, and the addresses its examples were told apart by. */
export async function endGameNotebookOf(input: EndGameRunInput): Promise<Readonly<{ notebook: Notebook; linkOf: PageLinks }>> {
  const linkOf: PageLinks = new Map(await Promise.all(examplePageIdsOf(input.paths, input.packs).map(async (pageId) =>
    [pageId, await input.pageLinkOf(pageId)] as const)));
  return Object.freeze({ notebook: notebookOf({ brief: input.brief, paths: input.paths, gap: input.gap, packs: input.packs, linkOf,
    citedExtracts: input.citedExtracts }), linkOf });
}

/** What the first answer's material is made of, from its notebook: the main answer's dossier, what the person asked for, the pages and the examples. */
export function endGamePartsOf(input: EndGameRunInput, notebook: Notebook, linkOf: PageLinks): EndGameMaterialParts {
  const dossierInput = pathsDossierInput(input);
  return Object.freeze({ afterDig: false, dossierInput, refs: dossierRefsOf(dossierInput, []), whole: notebook, wanted: input.brief, packs: input.packs,
    pagePaths: input.paths, ...endGameExamplesOf(notebook, input.packs, linkOf, input.paths), told: [], lineNumbered: [],
    textsOfRefs: (read, exampleTexts) => textsOfRefs(input, read, exampleTexts), nodesOfRefs: (read) => nodesOfRefs(input, read),
    tokenCount: input.tokenCount, log: input.log });
}

/**
 * What every call of the first answer reads: the main answer's dossier, what the person asked for, the notebook, the pages and the length
 * line, with the examples whole; cut and refused as `endGameMaterialWithin` says. Its three steps stand apart, since the notebook may be
 * asked about, and the room beside it measured, before the answer is written.
 */
export async function endGameMaterialOf(input: EndGameRunInput): Promise<EndGameMaterialBuilt | null> {
  const { notebook, linkOf } = await endGameNotebookOf(input);
  return endGameMaterialWithin(endGamePartsOf(input, notebook, linkOf));
}

/** Whether a material holds as much of the debate as `whole` does: no cut more, the points no shorter, the room for code's gaps still there. */
const holdsAsMuch = (built: EndGameMaterialFitted | null, whole: EndGameMaterialFitted): built is EndGameMaterialFitted =>
  built !== null && built.cuts.length <= whole.cuts.length && built.dossier.ladderAt <= whole.dossier.ladderAt && (built.gapRoom || !whole.gapRoom);

/** The most leftovers, up to `most`, that what is said of them may be added for while the material holds as much as `whole`. */
async function leftoversWithRoom(parts: EndGameMaterialParts, whole: EndGameMaterialFitted, most: number, spareBytes: EndGameLeftovers["spareBytes"]): Promise<number> {
  const fits = async (count: number): Promise<boolean> =>
    holdsAsMuch(await endGameMaterialWithin({ ...parts, spareBytes: spareBytes(count), log: () => undefined }), whole);
  let [room, tooMany] = [0, most + 1];
  for (let count = most; room < tooMany - 1; count = Math.floor((room + tooMany) / 2)) {
    if (await fits(count)) room = count;
    else tooMany = count;
  }
  return room;
}

/**
 * The material of a debate whose leftovers are argued first (design 2026-12-22, part 5). The room for what may be said is measured and only so many
 * are argued as cost the answer nothing it would have held without them; the material itself is then made of what was really said. The room for
 * code's gaps, which counts every box of an entry once more, gives way before anything the writer reads: it is then counted without what was argued.
 *
 * Once a writing of this debate is on record nothing new is argued: what an earlier copy argued whole is read back, so the notebook is again the
 * one that writing read. Null, asking nobody: the debate has no material without the step either.
 */
async function materialWithLeftovers(input: EndGameRunInput, step: EndGameLeftovers): Promise<EndGameMaterialBuilt | null> {
  const { notebook, linkOf } = await endGameNotebookOf(input);
  const parts = endGamePartsOf(input, notebook, linkOf);
  const whole = await endGameMaterialWithin(parts);
  if (whole === null) return null;
  const onRecordOnly = step.writingBegan();
  const found = leftoversOf(notebook).length;
  const most = Math.min(found, step.places);
  const places = onRecordOnly ? 0 : await leftoversWithRoom(parts, whole, most, step.spareBytes);
  if (!onRecordOnly && places < most) input.log("LEFTOVERS_ROOM", { found, places: step.places, room: places });
  const argued = await step.argue({ notebook, places, onRecordOnly, exampleTextOf: (entry) => parts.sourceOf.get(entry.ref)?.quote ?? null,
    closing: whole.material.closing });
  if (argued.size === 0) return whole;
  const after = endGamePartsOf(input, notebookWithArgued(notebook, argued), linkOf);
  const built = await endGameMaterialWithin({ ...after, log: () => undefined });
  return holdsAsMuch(built, whole) ? built : await endGameMaterialWithin({ ...after, gapRoomOf: notebook });
}

/* ----------------------------------------------------------------- the pages the answer names */

/** A page as an answer names it, cut to the contract's sizes; null when it has no site. */
export function resultSourceOf(source: Readonly<{ title: string | null; site: string; link: string | null }>): EndGameSource | null {
  const title = source.title === null ? "" : cutOnWholeCharacters(source.title.trim(), WEB_CONTRACT_LIMITS.titleMaxChars).trim();
  const site = cutOnWholeCharacters(source.site.trim(), WEB_CONTRACT_LIMITS.siteMaxChars).trim();
  const link = source.link !== null && EndGameSourceSchema.shape.link.safeParse(source.link).success ? source.link : null;
  const parsed = EndGameSourceSchema.safeParse({ title: title === "" ? null : title, site, link });
  return parsed.success ? parsed.data : null;
}

/**
 * The pages an answer rests on, as it names them, at most twelve; null when no page was given. Each page once: a pack's page by its id; and
 * one page named twice (a pack's page that is also a point's source, with and without its address, or the same address) by its site and
 * title, the entry that has an address kept, in the place the page was first named. `afterDig`: the earlier answer's pages come first.
 */
export async function buildsOnOf(restsOn: readonly string[], material: Readonly<{ pages: boolean; sources: ReadonlyMap<string, AnswerSourceRef>;
  afterDig?: Readonly<{ buildsOn: readonly EndGameSource[] | null }> }>, pageLinkOf: EndGameRunInput["pageLinkOf"]): Promise<EndGameSource[] | null> {
  const before = material.afterDig;
  if (!material.pages && before === undefined) return null;
  const named: EndGameSource[] = [...(before?.buildsOn ?? [])];
  const pageIds = new Set<string>();
  for (const ref of new Set(restsOn)) {
    const source = material.sources.get(ref);
    if (source === undefined) continue;
    if (source.pageId !== undefined) {
      if (pageIds.has(source.pageId)) continue;
      pageIds.add(source.pageId);
    }
    const link = source.pageId === undefined || source.link !== null ? source.link : await pageLinkOf(source.pageId);
    const entry = resultSourceOf({ title: source.title, site: source.site, link });
    if (entry === null) continue;
    const same = named.findIndex((kept) => kept.site === entry.site && kept.title === entry.title
      && (kept.link === entry.link || kept.link === null || entry.link === null));
    if (same >= 0) {
      if (named[same]!.link === null && entry.link !== null) named[same] = entry;
      continue;
    }
    if (named.length >= END_GAME_LIMITS.buildsOnMax) break;
    named.push(entry);
  }
  // Own knowledge before and no page now: still own knowledge.
  return before !== undefined && before.buildsOn === null && named.length === 0 ? null : named;
}

/**
 * A page's address as `pageLinkOf` reads it: the debate's web evidence read once (again after a read that failed), then the page's sealed row
 * opened under the debate's content lease (as investigation-close-sources.ts reads a source's link); null when the page is not there, has no
 * address or cannot be opened. `endsCopy`'s stops leave as they came.
 */
export function pageLinkReaderOf(pool: Pool, runId: string, endsCopy: (error: unknown) => boolean = endsThisCopy)
  : (pageId: string) => Promise<string | null> {
  let evidence: Promise<WebEvidenceRead | null> | null = null;
  return async (pageId) => {
    try {
      const reading = evidence ??= new PostgresWebEvidenceRepository(pool).read(runId);
      // A read that failed is not kept: the next page asked reads again.
      const read = await reading.catch((error: unknown) => {
        if (evidence === reading) evidence = null;
        throw error;
      });
      const page = read?.pages.find((candidate) => candidate.page_id === pageId);
      if (page === undefined) return null;
      return await withRunContentLease(pool, [runId], async () => {
        const cipher = await prepareLeasedContentEncryptionForRun(pool, runId);
        try {
          const about = decryptLeasedContentForRun<unknown>(cipher, WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content, null);
          await cipher.assertLive();
          const url = typeof about === "object" && about !== null ? (about as Readonly<{ url?: unknown }>).url : undefined;
          return typeof url === "string" && url !== "" ? url : null;
        } finally {
          await cipher.close();
        }
      });
    } catch (error) {
      if (endsCopy(error)) throw error;
      return null;
    }
  };
}

/* ----------------------------------------------------------------- the run */

/**
 * The debate's answer. `segments`: its two plain texts as the run serves them, `s1` the thing itself, load-bearing, with the nodes its lines
 * rest on, `s2` its reasons and lists, with every entry's nodes. `served`: the reply that was served, for the serve step.
 */
export type EndGameServed = Readonly<{ endGame: EndGame; segments: readonly ComposedSegment[];
  served: Readonly<{ artifactRef: string; attempt: number; checkRefs: readonly string[]; checked: boolean }> }>;

/** What a stored answer is read back with. */
type EndGameReadInput = Pick<EndGameRunInput, "runId" | "question" | "paths" | "answerWords" | "store">;

function servedOf(input: EndGameReadInput, endGame: EndGame, notebook: Notebook, written: NonNullable<Notebook["written"]>): EndGameServed {
  const nodesOfRef = nodesOfRefs(input, notebook);
  const nodesOf = (refs: readonly string[]): readonly string[] => Object.freeze([...new Set(refs.flatMap((ref) => nodesOfRef.get(ref) ?? []))]);
  const [answer, details] = endGamePlainTexts(endGame);
  const segment = (segmentId: string, text: string, loadBearing: boolean, refs: readonly string[]): ComposedSegment =>
    Object.freeze({ segmentId, text, loadBearing, assertedNodeRefs: nodesOf(refs), servedNumberRefs: Object.freeze([]) });
  return Object.freeze({
    endGame,
    segments: Object.freeze([segment("s1", answer, true, notebook.rests_on.flatMap((line) => line.refs)),
      segment("s2", details, false, notebook.entries.map((entry) => entry.ref))]),
    served: Object.freeze({ artifactRef: written.artifact_ref, attempt: written.attempt, checkRefs: Object.freeze([...written.check_refs]),
      checked: written.checked })
  });
}

/**
 * The first answer a copy already stored, or null: none is there, or the row does not read as one. `ours`: what this copy wrote, when another
 * copy stored first: the stored texts are the debate's answer, and what their notebook does not say (it does not read, or names no reply) is
 * said by this writing's.
 */
async function storedAnswer(input: EndGameReadInput, ours: Readonly<{ notebook: Notebook; written: NonNullable<Notebook["written"]> }> | null = null)
  : Promise<EndGameServed | null> {
  const endGame = await input.store.readEndGame(input.runId, "first");
  if (endGame === null) return null;
  const notebook = await input.store.readNotebook(input.runId, "first");
  if (notebook !== null && notebook.written !== null) return servedOf(input, endGame, notebook, notebook.written);
  return ours === null ? null : servedOf(input, endGame, ours.notebook, ours.written);
}

/**
 * The end game another copy stored while this one wrote the ordinary main answer, or null. It is the debate's answer: its two texts are served
 * and its structure told, never ordinary text beside it. A notebook that does not read, or names no reply, leaves its lines resting on the
 * paths' roots and its reply named by the ordinary answer's (`ordinary`), not checked.
 */
export async function endGameStoredMeanwhile(input: EndGameReadInput, ordinary: Readonly<{ artifactRef: string | null; attempt: number;
  checkRefs: readonly string[] }>): Promise<Readonly<{ endGame: EndGame; segments: readonly ComposedSegment[];
    served: Readonly<{ artifactRef: string | null; attempt: number; checkRefs: readonly string[]; checked: boolean }> }> | null> {
  const stored = await storedAnswer(input);
  if (stored !== null) return stored;
  const endGame = await input.store.readEndGame(input.runId, "first");
  if (endGame === null) return null;
  const roots = Object.freeze(input.paths.flatMap((path) => path.rootNodeId === null ? [] : [path.rootNodeId]));
  return Object.freeze({ endGame, segments: Object.freeze(endGamePlainTexts(endGame).map((text, at): ComposedSegment =>
    Object.freeze({ segmentId: `s${String(at + 1)}`, text, loadBearing: at === 0, assertedNodeRefs: roots, servedNumberRefs: Object.freeze([]) }))),
    served: Object.freeze({ artifactRef: ordinary.artifactRef, attempt: ordinary.attempt, checkRefs: ordinary.checkRefs, checked: false }) });
}

/** What code found, as the writer reads it: the entry's text, or the line's for an amount nothing holds. */
export function codeFindingsOf(draft: EndGameDraft, notebook: Notebook, sources: Pick<Parameters<typeof endGameGaps>[0], "textsOfRef" | "alwaysArgued">)
  : readonly EndGameFinding[] {
  const lines = draft.parts.flatMap((part) => part.lines);
  return endGameGaps({ draft, notebook, ...sources }).map(({ kind, entry, line }): EndGameFinding => {
    const text = entry === null ? lines[Number(line!.slice(1)) - 1]!.text : notebook.entries.find((candidate) => candidate.ref === entry)!.text;
    return Object.freeze({ by: "CODE", line, entry, found: gapSentenceOf(kind, text), why: null, change: null });
  });
}

/**
 * Whose first check is on record, once the repair of the answer `writerRef` wrote is too (`ownRepairOnRecord`): the planned checker's before a
 * backup's. Read when that answer is written (`EndGameCall.checkOnRecord`).
 */
const checkOnRecordOf = ({ turn, answeredBy }: EndGameSteered, planned: string): NonNullable<EndGameCall["checkOnRecord"]> => (writerRef) => {
  const at = (step: EndGameStep, backup: boolean): readonly string[] => answeredBy((key) => key === endGameCallSiteKey(step, backup, turn));
  if (!ownRepairOnRecord(answeredBy, turn, writerRef)) return null;
  return Object.freeze({ checkerRef: at("CHECK", false).includes(planned) ? planned : at("CHECK", true)[0] ?? null });
};

/** Says in the log how the writer's lines on what an open point would change went: how many code refused and, apart, how many points it named nowhere. */
export function logWouldChange(log: (event: string, detail: Record<string, unknown>) => void, draft: EndGameDraft, notebook: Notebook): void {
  const { refused, forgotten } = wouldChangeCountsOf(draft, notebook);
  if (refused > 0) log("WOULD_CHANGE_REFUSED", { entries: refused });
  if (forgotten > 0) log("WOULD_CHANGE_FORGOTTEN", { entries: forgotten });
}

/** What the checker and the attackers still object to, for a person: what was found and why, never the change it asked the writer for. */
export const standingOf = (findings: readonly EndGameFinding[]): readonly EndGameStanding[] => findings.filter((finding) => finding.by !== "CODE")
  .map(({ line, entry, found, why }) => Object.freeze({ line, entry, text: said(found, why).join(" ") }));

/**
 * The finished answer as its row will be read back: the contract takes the spaces off the edges of its texts, so what is served and stored
 * is said from this one, and the text of a version is always the text of its structure. One the contract refuses is left as it is: its
 * texts are served all the same.
 */
export function endGameAsReadBack(endGame: EndGame): EndGame {
  const read = EndGameSchema.safeParse(endGame);
  return read.success ? read.data : endGame;
}

/**
 * THE ANSWER IS WRITTEN, FINISHED AND STORED, once. An answer a copy already stored is read back and nobody is asked. Else the material is made,
 * the record is asked with its notebook which turn goes on (`steer`), and the loop writes it, its earlier turns' calls, and an older release's
 * in this turn that could not stand, going to the site as soon as this turn's writer answers; code finishes it; and it is stored with its notebook in
 * one write, before anything is served. When another copy stored first, that one is the debate's answer; when its row does not read, the one
 * just written is served and the row stays as it is.
 * Null: the debate is too wide for this writing (`endGameMaterialOf`). Nobody was asked and nothing is stored; the caller serves the ordinary
 * main answer. It follows from the debate's stored material, never from the turn, but for one thing: material that fits by its bytes is
 * counted in tokens near the line, and that count can fail, or differ, from copy to copy. So two copies may decide differently: the caller
 * looks for a stored end game once more after the ordinary answer (`endGameStoredMeanwhile`).
 */
export async function runEndGame(input: EndGameRunInput): Promise<EndGameServed | null> {
  const log: EndGameRunInput["log"] = (event, detail) => {
    try {
      input.log(event, { runId: input.runId, ...detail });
    } catch {
      // A failing log sink never costs the run its answer.
    }
  };
  const stored = await storedAnswer(input);
  if (stored !== null) return stored;
  const built = input.leftovers === undefined ? await endGameMaterialOf({ ...input, log }) : await materialWithLeftovers({ ...input, log }, input.leftovers);
  if (built === null) return null;
  const withoutSettled = input.paths.filter((path) => path.outcome !== null && path.outcome.state !== "FAILED" && path.outcome.settled === undefined).length;
  if (withoutSettled > 0) log("END_GAME_PATHS_WITHOUT_SETTLED", { paths: withoutSettled });
  const steered = input.steer(endGameNotebookHash(input.runId, built.material));
  const { turn } = steered;
  log("END_GAME_MATERIAL", { entries: built.notebook.entries.length, cuts: built.cuts, pages: built.pages, turn,
    ...(turn === input.turnNow ? {} : { turnNow: input.turnNow }) });

  const { question } = input;
  const { notebook, textsOfRef } = built;
  const alwaysArgued = said(question.line, question.place, question.time, question.purpose, input.askedFor, input.brief);
  const finish = (draft: EndGameDraft, standing: readonly EndGameStanding[], buildsOn: EndGame["builds_on"]) =>
    finishEndGame({ draft, notebook, standing, askedFor: input.askedFor, harm: input.harm, buildsOn, textsOfRef, alwaysArgued });
  const maker = (providerRef: string): StoryRoleMaker => Object.freeze({ provider: input.gateway, providerRef });
  const none: StoryCheckerBackups = Object.freeze({ candidates: Object.freeze([]) });
  let earlierWaived = false;
  const writeKeys = new Set([endGameCallSiteKey("WRITE", false, turn), endGameCallSiteKey("WRITE", true, turn)]);
  const send = async (caller: StoryRoleMaker, request: ProviderCallRequest) => {
    const answered = await caller.provider.call(request);
    if (!earlierWaived && writeKeys.has(request.callSiteKey)) {
      earlierWaived = true;
      if (input.waiveTurn !== undefined) {
        for (let earlier = 0; earlier < turn; earlier += 1) for (const key of endGameKeysOfTurn(earlier)) await input.waiveTurn(key);
      }
      // An older release's calls in this very turn that could not stand beside this notebook: this writing takes their place.
      await input.waiveOlder?.(request, endGameKeysOfTurn(turn));
    }
    return answered;
  };
  const written = await writeEndGame({
    runId: input.runId, subjectItemId: PATHS_MAIN_ANSWER_SUBJECT, contractHash: engineContractHash(), lane: "served",
    contracts: endGameContractsOf({ afterDig: false }), keyOf: (step, backup) => endGameCallSiteKey(step, backup, turn),
    attackKeyOf: (n) => endGameAttackKey(n, turn), writer: maker(input.seats.writer.providerRef), checker: maker(input.seats.checker.providerRef),
    writerBackups: input.writerBackups ?? none, checkerBackups: input.checkerBackups ?? none, attackersFor: steered.attackersFor,
    ...(steered.lastAttacker === undefined ? {} : { lastAttacker: steered.lastAttacker }),
    checkOnRecord: checkOnRecordOf(steered, input.seats.checker.providerRef), secondReading: !input.free, afterDig: false, material: built.material,
    codeGaps: (draft) => codeFindingsOf(draft, notebook, { textsOfRef, alwaysArgued }),
    fits: (draft) => endGamePlainFits(finish(draft, [], null).endGame), textOf: endGameText, send, guard: investigationReportGuard,
    languageCheck: replyLanguageCheckFor(question.line, question.language, END_GAME_PROSE), randomBytes: closingRandomBytes(cryptoRandomBytes(32)),
    writerBound: INVESTIGATION_REPORT_POLICY.answerBound, checkerBound: INVESTIGATION_REPORT_POLICY.firstDebateCheckerBound,
    endsCopy: input.endsCopy, log
  });
  if (written.outcome === "FAILED") throw new TypedDomainError(END_GAME_WRITE_FAILED, "No AI could write the answer");

  const { draft } = written;
  logWouldChange(log, draft, notebook);
  const restsOn = [...draft.parts.flatMap((part) => part.lines), ...draft.choices].flatMap((item) => item.rests_on);
  const finished = finish(draft, standingOf(written.standing), await buildsOnOf([...restsOn, ...draft.entries.filter((entry) => entry.used).map((entry) => entry.entry)],
    built, input.pageLinkOf));
  const writing = { artifact_ref: written.writerArtifactRef, attempt: written.attempt, check_refs: [...written.checkerArtifactRefs], checked: written.checked };
  const endGame = endGameAsReadBack({ ...finished.endGame, ...(written.checked ? {} : { unchecked: true as const }), ...shortenedBy(built.cuts) });
  const answer = servedOf(input, endGame, finished.notebook, writing);
  try {
    const recorded = await input.store.recordEndGame({ runId: input.runId, version: "first", endGame,
      notebook: { ...finished.notebook, written: writing } });
    if (recorded === "RECORDED") {
      await input.leftovers?.waiveRest();
      return answer;
    }
    log("END_GAME_NOT_RECORDED", { outcome: recorded });
    // An erased debate serves nothing: the serve step's own write is refused.
    return recorded === "ALREADY" ? await storedAnswer(input, { notebook: finished.notebook, written: writing }) ?? answer : answer;
  } catch (error) {
    if (!(error instanceof TypedDomainError) || error.code !== "END_GAME_PART_TOO_LARGE") throw error;
    log(END_GAME_WRITE_FAILED, { failureCode: error.code });
    throw new TypedDomainError(END_GAME_WRITE_FAILED, "The answer is larger than its row may be");
  }
}
