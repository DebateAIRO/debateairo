// apps/runner/src/web-step.ts
/**
 * WEB SEARCH: THE WEB STEP AT THE START OF A DEBATE (Perplexity plan 2026-10-30, task W3-1; design PERPLEXITY-DESIGN.md
 * v2 §3; the owner's answers of 2026-10-29/30, and the money rule of 31 Oct, override the plan).
 *
 * Plain words: once the map's answer check has fixed the paths, and before root 0 is argued, this step looks things up
 * on the web for the paths that need it: the planner (W2-3) decides per path and writes the searches, Perplexity runs
 * them (W2-1), reader 1 reads every page it found and picks the top pages (W2-4), readers 2 and 3 read those again
 * (W2-5), and code keeps each path's checked extracts as its PACK, which the arguing calls read (W4-1).
 *
 * The rules it keeps:
 * - Everything at once (owner, 31 Oct): every path, every search of a path and every reader call starts together; the
 *   debate's call lane holds them to its limits (3 at a time per AI). Never path by path.
 * - Free never searches, and the web setting can be off: then NO call is made, nothing is charged, and each path's
 *   decision (NOT_ON_PLAN, SWITCHED_OFF) is recorded. The planner's per-path decision (`webPlanPathStatuses`) is written
 *   once, before any search, through `recordPlanPathStatuses` (0134's identity.web_plan_path, W3-6). A planned map opens
 *   the run's key first, so each NO_SEARCH_PLANNED reason (model text) is sealed under it, never kept in the clear.
 * - Store first: a search's row is written as soon as it answers, and a path's pages (with their texts, sealed under the
 *   run's key) before any reader call of that path. A run claimed again finds its stored searches and pages, never
 *   searches again, reads the same pages in the same order and so sends byte-identical prompts, which the replay book
 *   answers for free (run-replay.ts): no reader is paid twice.
 * - Page texts never enter a call record (owner Q4, W3-0): every reader prompt names its pages by `webPageTextRef`, and
 *   only the vendor gets the texts (`vendorPacketOf`). A path read back from the store rebuilds the sent form from the
 *   store itself (`storedWebPageTextsSentForm`, the real decrypt under the run's lease, digests checked).
 * - Nothing here stops the debate: a gate that is down, a planner that plans none or fails, a search that fails, a
 *   reader that fails or a store write refused leave that path without the web, with its mark. Failed searches cost
 *   nothing. Only an error `abandon` names (the run must stop) passes through, after every path has settled.
 * - Money: no new wall. Searches are charged through W2-2's search seam, and every AI call through the run's own seam,
 *   each keeping root 0's room (`keepRoomMicros`).
 *
 * The step's ids (searches, pages, readings, extracts, packs) are worked out by code from the run's id and the frozen
 * plan, so a second copy of the run writes the same rows (ALREADY) instead of new ones.
 *
 * THE DIG (R22 decision 9; owner Q7 and the answers of 31 Oct: "always a pair"; "top 3 pages for each chosen path, truly like a
 * first debate"): a dig is a short follow-up debate on what the person chose on one path, and each chosen path (each pick) is
 * searched and read as a first debate's path is. Its web part:
 * - each pick has its own planner (`planDigWebSearches`, web.plan-dig.v4, all at once), told what the whole debate already
 *   investigated (`alreadyInvestigated`, AI text only), which writes none with its reason, or a pair, and a local pair in the
 *   question's language and country when it judges that worth it; code freezes them (`freezeDigQuerySet`: side `dig`, W1-2's
 *   guard); Free and the off switch make no call, as for a first debate;
 * - each pick is its own group, under its own path_ref (`digPickPathRef`): each search asks Perplexity for 5 results (mode DIG);
 *   reader 1 reads that pick's pages against that pick's words, and readers 2 and 3 its helpful ones, up to 3 on Quick look and 5
 *   on Thorough (the dig's own mode); its own pack, its own extract labels. One pick's pages can never take another's place;
 * - every path of the dig's own map reads every pick's pack, each under the words of the pick it belongs to (web-packs.ts): a map
 *   path is the dig's own answer, not a pick, so which pack bears on it is for the arguing AI to weigh;
 * - the same words from two picks are one search: sent and paid once, its answer handed to both, each pick's pair whole;
 * - a page already read in the investigation is reused, never read again (web-reuse.ts): its readings are carried, its
 *   text kept from the investigation, or, once wiped there, the one this dig's search just brought back (the fetch
 *   again, for that search's 0.1¢);
 * - a search that fails pays nothing for it, and no reader is called for it.
 * THE PATH DEBATE (V4 start step, Task 48; spec 2026-11-03 §4.3): each chosen path has its own planner (`planPathWebSearches`, the
 * dig planner word for word, at WEB:plan:<n>), all at once, under a cap that rises with the paths; each path that searches is its own
 * group under its own path_ref b<n>, serving itself (`pathsMode`); every leg reads every path's pack, labelled by its path's title
 * (web-packs.ts `pathsPackShares`). Without `pathsMode`, today's first debate and dig, byte for byte.
 * THE MONTH PAUSE (W3-8's money rule, wired here): a search refused at the month wall records the pause and stops this
 * copy (RUN_MONTH_PAUSED), for first debates and digs alike; the search is not stored, so the copy that resumes after
 * Continue sends it, and every stored search and replayed reader is never paid twice.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Pool } from "pg";
import {
  PostgresDigPicksRunnerRepository, PostgresInvestigationRunnerRepository, PostgresPassageRetentionRepository, PostgresWebEvidenceRepository, RunRepository,
  WEB_EVIDENCE_CARRIERS, WEB_PLAN_CARRIER, WEB_REPLY_TEXT_CARRIER, WEB_SHOWN_QUOTE_CARRIER, decryptLeasedContentForRun, webExtractTextRef, webReplyTextRef, encryptAttestedLeasedContentForRun,
  prepareLeasedContentEncryptionForRun, type CryptoEnvelope, type WebEvidenceRead, type WebPlanPathRecord, type WebSealed
} from "@debateai/db";
import { cutQuoteAtWordEdge, questionWithPurposeLines, type PurposeLines } from "@debateai/contract";
import {
  EXAMPLE_LIMITS, addressKey, digSearchSameAs, examplePage, findVerbatim, lookBackWindow, selectPathPages, siteOf
} from "@debateai/evidence";
import {
  WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT, WEB_PREPICK_PROMPT_CONTRACT, WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT, WEB_READ_ALL_RESULT_PROMPT_CONTRACT,
  WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT, WEB_READ_TOP_RESULT_PROMPT_CONTRACT,
  WEB_TOP_COUNT_BY_MODE, webPickCallSiteKey, webPrePickCallSiteKey, webPrePickMaterialFields, webPrePickReplySchema,
  type WebMode, type WebPlannerPoint
} from "@debateai/judgement";
import { TypedDomainError, questionLanguageOf, type QuestionLanguage } from "@debateai/kernel";
import {
  PROVIDER_CONTENT_LENGTH_EXCEEDED, ProviderContentUnacceptedError, buildFramedPrompt, decodeModelJson, decodedRepairsOf, packetWithPageTexts,
  packetWithPassageRefs, parsedWithRepairs, rememberingAcceptedReply, type CallBound, type ContentClassification, type ModelReplyFacts, type FramedMaterialField, type PerplexityPage,
  type PerplexitySearchMode, type PerplexitySearchPort, type PerplexitySearchRequest, type PromptContract, type PromptPacket,
  type ProviderGateway, type ProviderReplyRecord
} from "@debateai/providers";
import { WEB_CALL_ALLOWANCES, type WebSearchCostSeam } from "@debateai/budget";
import { WEB_SITES_LIMITS, webOriginOfPaths, webSearchCapForPaths, webSitesOf, type PlanId, type WebOrigin } from "@debateai/register";
import { laneSearchPort } from "./call-lane-gateway.js";
import { askedFirstThenCheapest, cheapestFirst } from "./cheapest-first.js";
import type { CallScheduler, CallSubject, DebateCallLane } from "./call-scheduler.js";
import { readAlreadyInvestigated } from "./investigation-digest.js";
import { isMonthPausedStop } from "./month-pause.js";
import type { AnswerRole } from "./result-debate.js";
import { callWaiverAlarm, waiveRedoneCalls } from "./run-replay.js";
import { runWebPageTextDigest, storedWebPageTextsSentForm, type WebPageTextDigestKey } from "./web-page-text-gateway.js";
import {
  planDigWebSearches, planPathWebSearches, planWebSearches, webPlannerSeats, webPlanPathStatuses, type WebDigPlannerInputPick,
  type WebPathsPlannerPath, type WebPlanOutcome, type WebPlanPathStatus
} from "./web-planner.js";
import {
  WEB_READER_INPUT_OVER_LIMIT, WEB_READER_ONE_LIMITS, everyCallEnded, readAllPages, type ReaderOneCall, type ReaderOnePage, type ReaderOnePageRead,
  type ReaderOnePageResult
} from "./web-reader-all.js";
import { runWebTopReaders, webMaterialWithPageTexts, type WebTopReaderCall, type WebTopReading, type WebTopReadersResult } from "./web-readers-top.js";
import {
  postgresWebReuseSource, reusedOfReadingContent, reusedReaderOneExtracts, reusedReadingContent, type WebReuseSource,
  type WebReusedPage
} from "./web-reuse.js";

/* ----------------------------------------------------------------- who reads */

/** Reader 1 (owner, 30 Oct): Claude Haiku, the cheapest reader and the best at copying word for word. */
export const WEB_READER_ONE_MODEL = "claude-haiku-5-5" as const;
/**
 * Reader 1's backups: small models of other companies behind the DeepInfra gate, on which the estimate before Start counts every
 * reader-1 call (the pick and the page choice included) once more (apps/api preview-budget-estimate.ts `previewWebGateShares`), so
 * a backup never asks for room nobody counted. Luna reads as reader 2 or 3, and Qwen is partner-served (never sent debate text),
 * so neither is here.
 */
export const WEB_READER_ONE_BACKUP_MODELS = Object.freeze(["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"] as const);

const sameMakerName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Whether a call-site key is one of reader 1's in a debate's web step: a reading, the pick, or the page choice. */
export function isWebReaderOneCallSiteKey(callSiteKey: string): boolean {
  return /^WEB:(?:read1|pick|prepick):/u.test(callSiteKey);
}

/**
 * Who reads as reader 1, in the order each reader-1 call asks them (the owner's rule for every AI call: the same AI is asked again
 * inside its own call first, then another): Claude Haiku, then the cheapest backup of another company. At most
 * one AI behind each gate the estimate counted reader 1's calls on, so no call goes out beyond what was counted before Start. With
 * Haiku missing from the server, or its gate halted, the backup reads every page; with neither, nobody does (the page then says the
 * part was not looked up). The same order for every call. A backup an earlier copy of the run already asked and got answered
 * (`answered`: the refs the run's record holds an answer of at reader 1's sites, in the order asked) stays the backup on a resumed
 * copy, so its recorded answers are handed back even after an upload changed a price row (`askedFirstThenCheapest`).
 */
export function webReaderOneLadder<T extends Readonly<{ model: string; maker: string; providerRef: string }>>(members: readonly T[],
  answered: readonly string[] = []): readonly T[] {
  const first = members.find((member) => member.model === WEB_READER_ONE_MODEL);
  const backups = askedFirstThenCheapest(WEB_READER_ONE_BACKUP_MODELS.flatMap((model) => members.filter((member) => member.model === model).slice(0, 1)),
    (member) => member.providerRef, (member) => member.model, answered);
  const backup = backups.find((member) => first === undefined || !sameMakerName(member.maker, first.maker));
  return Object.freeze([...(first === undefined ? [] : [first]), ...(backup === undefined ? [] : [backup])]);
}
/**
 * Readers 2 and 3, in order: DeepSeek and GPT-6 Luna at OpenAI, GLM as the other choice. They are
 * taken from every model the server has an address for, whether or not the line-up seats it, so Luna reads only where its
 * OpenAI address is set; without it DeepSeek and GLM read. GLM also reads in place of a reader whose call failed
 * (web-readers-top.ts). Qwen is not in the order: it is partner-served, and a backup must never send it debate text.
 */
export const WEB_TOP_READER_MODEL_ORDER = Object.freeze([
  "deepseek-ai/DeepSeek-V4.1-Flash-1017", "gpt-6-luna", "zai-org/GLM-5.3-Flash"
] as const);
/**
 * The model an earlier release read with in a place of the order, by the model that has that place now: GPT-6 Luna through
 * NanoGPT, before the site called it at OpenAI itself. Only a resumed copy of a run uses it (`webTopReaderCandidates`).
 */
const WEB_TOP_READER_EARLIER_MODEL: Readonly<Record<string, string>> = Object.freeze({ "gpt-6-luna": "openai/gpt-6-luna" });
/** Whether a call-site key is one of readers 2 and 3 in a debate's web step (their backups' included). */
export function isWebTopReaderCallSiteKey(callSiteKey: string): boolean {
  return callSiteKey.startsWith("WEB:read-top:");
}
/**
 * Readers 2 and 3's candidates, in WEB_TOP_READER_MODEL_ORDER, at most one member each. A copy of a run resumed after an upload
 * whose record holds an answer of the model an earlier release read with in a place (`answered`: the refs the run's record holds an
 * answer of at readers 2 and 3's sites) keeps that member in the place while the server still has its address, so its recorded
 * answers are handed back; otherwise the place's own model reads. Never both: one place, one member.
 */
export function webTopReaderCandidates<T extends Readonly<{ model: string; providerRef: string }>>(members: readonly T[],
  answered: readonly string[] = []): readonly T[] {
  return Object.freeze(WEB_TOP_READER_MODEL_ORDER.flatMap((model) => {
    const earlier = WEB_TOP_READER_EARLIER_MODEL[model];
    const resumed = earlier === undefined ? undefined
      : members.find((member) => member.model === earlier && answered.includes(member.providerRef));
    const member = resumed ?? members.find((candidate) => candidate.model === model);
    return member === undefined ? [] : [member];
  }));
}
/**
 * WHO PLANS AND READS IN ONE RUN'S WEB STEP. A run of several companies: today's three pickers over every member the runner
 * configures (`webPlannerSeats`, `webReaderOneLadder`, `webTopReaderCandidates`), unchanged. A run admitted on the AIs of ONE company
 * (`oneCompany`: its own panel members that passed the claim's probe, in panel order; null for every other run): only that company
 * plans and reads. Its models, one member each, cheapest first (the rule every rescue follows, `cheapestFirst`; Haiku is the cheapest
 * row, so an Anthropic debate reads with Haiku as today): the first plans and reads as reader 1 (the reading, the pick and the page
 * choice); the other model, where the panel holds one, is the backup of both, and a backup an earlier copy already asked and got
 * answered keeps its place (`askedFirstThenCheapest`, as reader 1's backup today). Readers 2 and 3 get no seat and are never asked
 * (`runWebTopReaders`' "not asked, no seat"): the database allows one reading per company on a page, so another model of the company
 * could not read a page again, and no AI of another company is asked anything.
 */
export function webStepSeatsOf<T extends Readonly<{ model: string; maker: string; providerRef: string }>>(input: Readonly<{
  members: readonly T[];
  oneCompany: readonly T[] | null;
  readerOneAnswered?: readonly string[];
  topReadersAnswered?: readonly string[];
}>): Readonly<{ planners: readonly T[]; readersOne: readonly T[]; topReaders: readonly T[] }> {
  if (input.oneCompany === null) {
    return Object.freeze({ planners: webPlannerSeats(input.members), readersOne: webReaderOneLadder(input.members, input.readerOneAnswered ?? []),
      topReaders: webTopReaderCandidates(input.members, input.topReadersAnswered ?? []) });
  }
  const company = input.oneCompany.filter((member, index, all) => all.findIndex((other) => other.model === member.model) === index);
  return Object.freeze({
    planners: Object.freeze(cheapestFirst(company, (member) => member.model).slice(0, 2)),
    readersOne: Object.freeze(askedFirstThenCheapest(company, (member) => member.providerRef, (member) => member.model, input.readerOneAnswered ?? []).slice(0, 2)),
    topReaders: Object.freeze([])
  });
}
/** The most extracts one pack names (0132's `extract_labels` limit). */
export const WEB_PACK_EXTRACTS_MAX = 64 as const;
/**
 * The most new pages reader 1 reads whole for one chosen path of a Quick look dig. A path of four searches finds up to 20, and
 * each long page is read whole in a call of its own. A path that found more first asks reader 1 to choose, from each page's
 * title, site and opening, the ones worth reading whole (`WEB:prepick:<path>`); when that call fails, the best-ranked pages of
 * every search are read, so each search keeps its own best. Pages reused from the investigation cost no reading and are not
 * counted. Five: the most a path read in the recorded dig when it was not flooded (2 to 5), above the 3 top pages, so the pick
 * still chooses.
 */
export const WEB_DIG_QUICK_PAGES_READ_MAX = 5 as const;
/** How much of a page's text the choice reads: its opening, cut at a word edge. */
export const WEB_PREPICK_OPENING_CHARS = 600 as const;
/**
 * 0132's room for one stored row, as its CHECK counts it (`octet_length(content_ciphertext::text)`): a quote's and a reading's 64 KiB, a
 * pack's 256 KiB. The readers are paid before these rows are written, so a row is cut to its room here (`sealedWithinRoom`) rather than
 * refused by the store, which would leave the path without its whole pack.
 */
export const WEB_STORED_ROW_ROOM = Object.freeze({ extract: 65_536, reading: 65_536, pack: 262_144 });
/** The spaces the database's text form adds after each colon and comma of an envelope's five fields, with room to spare. */
const WEB_STORED_ROW_TEXT_SLACK = 256 as const;

/** The size 0132's CHECK reads for a sealed row: its envelope as JSON, plus the database text form's spaces. */
export function webStoredRowBytes(sealed: WebSealed): number {
  return Buffer.byteLength(JSON.stringify(sealed.envelope), "utf8") + WEB_STORED_ROW_TEXT_SLACK;
}

/**
 * The most of `items`, from the first, whose row `make` seals within `room`: the sealed row and how many items it keeps; null when not even
 * none fit. The whole list is sealed first, so a row within its room is sealed once, as before.
 */
export function sealedWithinRoom<T>(items: readonly T[], room: number, make: (kept: readonly T[]) => WebSealed)
  : Readonly<{ sealed: WebSealed; kept: number }> | null {
  const whole = make(items);
  if (webStoredRowBytes(whole) <= room) return Object.freeze({ sealed: whole, kept: items.length });
  let low = 0;
  let high = items.length - 1;
  let best: Readonly<{ sealed: WebSealed; kept: number }> | null = null;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const sealed = make(items.slice(0, middle));
    if (webStoredRowBytes(sealed) <= room) {
      best = Object.freeze({ sealed, kept: middle });
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return best;
}

/* ----------------------------------------------------------------- the shapes */

/** One AI the run may call: its gateway (through the debate's lane), its ref, its maker and its model. */
export type WebStepMember = Readonly<{ provider: ProviderGateway; providerRef: string; maker: string; model: string }>;
/** One fixed path of the map: its ref (the map's answer id, what 0132's `path_ref` and the plan's `pathId` hold). */
export type WebStepPath = Readonly<{
  pathRef: string; answer: string; forPoints: readonly WebPlannerPoint[]; againstPoints: readonly WebPlannerPoint[];
}>;
/** 0132's writers and readers the step uses (`PostgresWebEvidenceRepository`). */
export type WebStepStore = Pick<PostgresWebEvidenceRepository,
  "recordSearch" | "recordPage" | "recordReading" | "recordExtract" | "recordPicks" | "recordPack" | "read" | "readPageTexts">;
type WebCarrier = typeof WEB_EVIDENCE_CARRIERS[keyof typeof WEB_EVIDENCE_CARRIERS] | typeof WEB_PLAN_CARRIER
  | typeof WEB_SHOWN_QUOTE_CARRIER | typeof WEB_REPLY_TEXT_CARRIER;
/** The run's key, as the step uses it: seal a value for a carrier and primary key, open one, and the digest secret. */
export type WebStepCipher = Readonly<{
  seal: (carrier: WebCarrier, primaryKey: string, value: unknown) => WebSealed;
  open: (carrier: WebCarrier, primaryKey: string, envelope: CryptoEnvelope) => unknown;
  lease: WebPageTextDigestKey;
}>;
/** What the step stores into, opened only once the planner planned a search (Free and the off switch touch nothing). */
export type WebStepPorts = Readonly<{
  store: WebStepStore; cipher: WebStepCipher; close: () => Promise<void>;
  /**
   * 0139's writers: the shown quote kept for good, a reader's reply kept apart from the call record; and its reader of the shown quotes,
   * which a resumed path whose pack our sweep took is carried from (`carriedReading`). Absent: scripted fixtures only.
   */
  retention?: Pick<PostgresPassageRetentionRepository, "recordShownQuote" | "recordReplyText">
    & Partial<Pick<PostgresPassageRetentionRepository, "readShownQuotes">>;
}>;
/**
 * The planner's per-path decision, stored so the page can say "no search planned, because …" (serve W3-3). Written once,
 * before any search; a run claimed again writes the same decision again, which the store answers as already there.
 * `cipher` is the run's key under the step's own lease (`prepare`), or null when none was opened (Free, the setting off,
 * a failed planner: no reason to seal) or it could not be (then a NO_SEARCH_PLANNED reason cannot be kept).
 */
export type RecordPlanPathStatuses = (runId: string, statuses: readonly WebPlanPathStatus[],
  cipher: Pick<WebStepCipher, "seal"> | null) => Promise<void>;

export type WebStepInput = Readonly<{
  runId: string;
  /**
   * V4 start step, Task 57p (0169; the owner's answer of 8 Nov, "On each piece's record"): the settings version the run's calls are charged
   * under (the claimed run's, from the runner's run → version map, index.ts); each reading notes it. Absent or null (none held: local mode,
   * tests): none (NULL).
   */
  settingsVersion?: number | null;
  /** The claimed work item: the replay book is read by it, so a re-claim of the same item replays these calls. */
  subjectItemId: string;
  /** The run's plan as billing pinned it; null when none is known (local mode, a team grant): no search. */
  planId: PlanId | null;
  webSwitchedOn: boolean;
  mode: WebMode;
  question: string;
  questionLanguage: QuestionLanguage | null;
  placeCountry: string | null;
  asOf: Date;
  /** The language reader 1 writes its lines in (owner Q8): its code (stored beside the line) and its name (the prompt). */
  siteLanguage: Readonly<{ code: string; name: string }>;
  paths: readonly WebStepPath[];
  members: readonly WebStepMember[];
  /**
   * A run admitted on the AIs of one company: its own panel members that passed the claim's probe, in panel order; only they plan and
   * read (`webStepSeatsOf`). Absent or null: every other run, today's seats over `members`.
   */
  oneCompanyMembers?: readonly WebStepMember[] | null;
  /** `engineContractHash()`, the seal that covers the web contracts. */
  contractHash: string;
  /** Decision 12: names a step's members to the run's replay book before they are asked (run-replay.ts). */
  openReplayStep?: (members: readonly Readonly<{ callSiteKey: string; providerRef: string }>[], contractHash: string) => void;
  bound: CallBound;
  /** Root 0's room, which no web call and no search may cut into. */
  keepRoomMicros?: number;
  /**
   * A dig's: root 0's room with every pick's packs at their cut (web-packs.ts); absent: `keepRoomMicros`. A path debate's too (Task 48):
   * every leg reads every path's pack, under the same cut.
   */
  digKeepRoomMicros?: number;
  search: PerplexitySearchPort;
  /** A fresh money seam for one search (W2-2), or null where nothing is charged (local mode). */
  searchSeam: (() => WebSearchCostSeam) | null;
  /**
   * Hands a search's charge to the site (0165's call waiver, by the attempt id its charge was written with): a search sent again only to
   * fetch the texts of pages this run already kept, whose texts our sweep took (`fetchKeptTextsAgain`). Absent: such a search is charged
   * as any other (fixtures, local mode).
   */
  waiveSiteSearches?: (attemptIds: readonly string[]) => Promise<void>;
  recordPlanPathStatuses: RecordPlanPathStatuses;
  prepare: () => Promise<WebStepPorts>;
  /** An error the run must stop for (rethrown once every path has settled). */
  abandon?: (error: unknown) => boolean;
  /** A planner error after which no backup is tried (a money stop). */
  stopsHere?: (error: unknown) => boolean;
  log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  /** W4-2: the run is a dig: its picks and its investigation's read pages. Absent or null: a first debate. */
  dig?: WebStepDig | null;
  /**
   * V4 start step, Task 48: the run is a path debate (spec 2026-11-03 §4.3): one planner per chosen path. When given, its paths are
   * the step's paths (`paths` above is not read) and `dig` is not read. Absent or null: today's first debate or dig, byte for byte.
   */
  pathsMode?: WebStepPathsMode | null;
  /**
   * Task 91k (owner 9 Nov, "Reserve 9 calls per path"): the reader-1 calls the run's OWN receipt reserved for one pack
   * (`envelope_basis.web`, read back by `webSitesOfReceipt`), so a debate started before the rise keeps its 7 and one started
   * after it gets 9. Absent or null (a run with no web member: local mode, fixtures): `webReaderOneCallsReserved`'s count for
   * the debate's kind.
   */
  readerOneCallsReserved?: number | null;
  /**
   * The members an earlier copy of the run asked at reader 1's sites (reading, pick, page choice) and got answered, in the order
   * asked (the run's record, `ReplayBook.answeredBy`): a backup among them stays reader 1's backup (`webReaderOneLadder`). Absent:
   * none (a first copy).
   */
  readerOneAnswered?: readonly string[];
  /**
   * The members an earlier copy of the run asked at readers 2 and 3's sites and got answered (the run's record,
   * `ReplayBook.answeredBy`): one of the model an earlier release read with keeps its place (`webTopReaderCandidates`). Absent:
   * none (a first copy).
   */
  topReadersAnswered?: readonly string[];
}>;

/**
 * A path debate's web input (V4 start step, Task 48): where it started (START: a first debate, 10 results a search; DIG: a dig of a
 * path debate, 5 results a search, its investigation's read pages reused), the search cap (it rises with the paths), each chosen path,
 * what the whole debate already investigated (empty at START), and the run's own stored step-2 lines (Task 53 reads them; a dig of a
 * v2 parent has its parent's copy, Task 35), or null when it has none. `result` (intent first, part 2): the person asked to be given a
 * thing, so every path's planner asks web.plan-dig.result.v1 (wording F) and its readers web.read-all.result.v1 and web.read-top.result.v1
 * (wording G), at START only (a DIG step keeps today's); absent or false, today's contracts, byte for byte. A resumed run passes the
 * same flag, so it never mixes wordings.
 * `role` and `wanted` (the end game, stage 2): the run's role in the person's answer and what they want of it, for a first debate that writes
 * one and for a dig in a debate that has one. The page readers follow them, at START and at DIG: they ask web.read-all.result.v2 and
 * web.read-top.result.v2, which copy each page's complete examples, and are sent `wanted` (`stepReadersOf`). The planner does not: it stays
 * with `result`. Absent, or a blank `wanted`: the readers `result` names.
 * `argued` (stage 2, Task 23b): the run goes on and an opening of it is on record, so the web reading is over (`carryArguedPaths`).
 */
export type WebStepPathsMode = Readonly<{ origin: "START" | "DIG"; cap: number; paths: readonly WebPathsPlannerPath[]; alreadyInvestigated: string;
  reuse: WebReuseSource | null; purposeLines: PurposeLines | null; result?: boolean;
  role?: AnswerRole; wanted?: string;
  /** An opening of this debate is on record (Ruling 169). */
  argued?: true }>;

/**
 * A dig's web input (W4-2, R22 decision 9): its picks in order (0135: a suggestion, the person's edit of one, or their own
 * view; `text` is the words as sealed there), what the whole debate already investigated (investigation-digest.ts: AI text
 * only, never a passage), and where its investigation's read pages are found (null: nothing to reuse).
 */
export type WebStepDig = Readonly<{ picks: readonly WebDigPlannerInputPick[]; alreadyInvestigated: string; reuse: WebReuseSource | null }>;

/** A path's web status, the contract's words (WEB_SEARCH_STATUSES). */
export type WebStepPathStatus = "SEARCHED" | "NO_SEARCH_PLANNED" | "FAILED" | "NOT_ON_PLAN" | "SWITCHED_OFF";
export type WebStepPathOutcome = Readonly<{
  pathRef: string;
  status: WebStepPathStatus;
  /** Why it failed, or what went missing on a path that searched (codes only); null when all went as planned. */
  code: string | null;
  /** The searches this path sent now (0 for a path read back from the store or one with nothing to send). */
  searchesSent: number;
  /** Its pages, in reading order (search order, then Perplexity's rank). */
  pageIds: readonly string[];
  /** Its top pages, best first. */
  top: readonly string[];
  /** Its pack's id and extract ids (`S<path>-<n>`), or null and none when it kept no pack. */
  packId: string | null;
  extractLabels: readonly string[];
  /** A dig's map path: every pick's pack it reads, in pick order, each with the pick's words; absent on a first debate. */
  digPacks?: readonly WebStepDigPack[];
}>;
/** One pick's pack as a dig's map paths read it. */
export type WebStepDigPack = Readonly<{ packId: string; chosen: string }>;
/** A dig's web part (W4-2): its picks, the searches it sent now, and the pages it reused or fetched again. */
export type WebStepDigSummary = Readonly<{
  picks: number;
  searchesSent: number;
  /** Pages already read in the investigation: no reader called for them. */
  reusedPageIds: readonly string[];
  /** Of those, the ones whose text was wiped there: this dig's own search brought them back (its 0.1¢, nothing more). */
  refetchedPageIds: readonly string[];
}>;
export type WebStepResult = Readonly<{
  plan: WebPlanOutcome["kind"] | "NO_PATHS";
  /** Each path's outcome; on a dig every map path names every pick's pack (`digPacks`). */
  paths: readonly WebStepPathOutcome[];
  /** A dig only. */
  dig?: WebStepDigSummary;
}>;

/* ----------------------------------------------------------------- ids, words and small helpers */

/**
 * A first debate's mode, from how deep it was asked (the V4 page's Quick look is depth 1, Thorough depth 2; a deeper debate reads
 * as much as Thorough). A dig's own mode comes from its investigation row, not from here.
 */
export function webModeOfDepth(depth: number): WebMode {
  return depth >= 2 ? "thorough" : "quick";
}

/** The mode a run's receipt priced its web part in (THOROUGH or QUICK); null when the receipt has no web part. */
export function webModeOfReceipt(web: Readonly<{ depth: "QUICK" | "THOROUGH" }> | null | undefined): WebMode | null {
  return web === null || web === undefined ? null : web.depth === "THOROUGH" ? "thorough" : "quick";
}

/**
 * What a path debate's web step searches with: the mode its receipt priced (the depth's only for a run whose receipt has no web part),
 * the origin by the one rule the price reads too (`webOriginOfPaths`), and the cap of searches that mode allows its paths. So a run
 * never searches more, or wider, than it was priced for, whatever depth its request named.
 */
export function pathsWebPlanOf(input: Readonly<{ web: Readonly<{ depth: "QUICK" | "THOROUGH" }> | null | undefined; expansionDepth: number;
  pathsSource: "MENU" | "RUN_BUILT" | "DIG_PICKS"; paths: number }>): Readonly<{ mode: WebMode; origin: WebOrigin; cap: number }> {
  const mode = webModeOfReceipt(input.web) ?? webModeOfDepth(input.expansionDepth);
  return Object.freeze({ mode, origin: webOriginOfPaths(input.pathsSource),
    cap: webSearchCapForPaths(input.paths, mode === "thorough" ? "THOROUGH" : "QUICK") });
}

/** A uuid worked out by code from the run and the row's own key, so every copy of the run names a row the same way. */
export function webStepRowId(runId: string, kind: string, ...parts: readonly string[]): string {
  const hex = createHash("sha256").update(["debateai:web-step:row-id:v1", runId, kind, ...parts].join("\0"), "utf8").digest("hex");
  const variant = ((Number.parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** 0132's maker shape (lower case letters, digits, dots and dashes): "Z.AI" is `z.ai`, "DeepSeek" is `deepseek`. */
export function webMakerSlug(maker: string): string {
  const slug = maker.toLowerCase().replace(/[^a-z0-9.-]+/gu, "-").replace(/^[^a-z0-9]+/u, "").slice(0, 40);
  return slug === "" ? "unknown" : slug;
}

const LOOK_BACK = Object.freeze({ FAST: "12m", NORMAL: "3y", SLOW: "none" } as const);
const STORED_DEPTH = Object.freeze({ WHOLE: "whole", PREVIEW_ONLY: "preview", ABSTRACT_ONLY: "abstract" } as const);
const codeOf = (error: unknown): string => error instanceof TypedDomainError ? error.code : "UNTYPED";
const defaultLog = (event: string, detail: Readonly<Record<string, unknown>>): void => {
  console.warn(JSON.stringify({ kind: "DEBATEAI_WEB_STEP", event, ...detail }));
};

/** A writer's answer: RECORDED and ALREADY go on; NOT_LIVE (the debate is gone) and any refusal end the path. */
function written(outcome: string): void {
  if (outcome === "RECORDED" || outcome === "ALREADY") return;
  throw new TypedDomainError(outcome === "NOT_LIVE" ? "WEB_EVIDENCE_NOT_LIVE" : `WEB_EVIDENCE_${outcome}`, "The web store refused a row");
}

/** How a field's content stands inside the material block (the block writes the fields as JSON). */
const asInBlock = (content: string): string => JSON.stringify(content).slice(1, -1);
const pagesField = (fields: readonly FramedMaterialField[]): string => fields.find((field) => field.name === "pages")!.content;

/**
 * Readers 2 and 3's recorded packet: framed over the real texts (so the fence is checked against them, as reader 1's
 * is), then the pages field put back to its references. Only the material block changes; the vendor's form is
 * `packetWithPageTexts(recorded, pageTexts)`, the same bytes as the frame built over the texts.
 */
export function webTopRecordedPacket(contract: PromptContract, material: readonly FramedMaterialField[],
  pageTexts: ReadonlyMap<string, string>): PromptPacket {
  const withTexts = webMaterialWithPageTexts(material, pageTexts);
  const vendor = buildFramedPrompt({ contract, material: withTexts }).packet;
  const from = asInBlock(pagesField(withTexts));
  const to = asInBlock(pagesField(material));
  const block = vendor.messages[1];
  const at = block?.role === "user" ? block.content.indexOf(from) : -1;
  if (block === undefined || at < 0 || block.content.indexOf(from, at + 1) >= 0) {
    throw new TypedDomainError("WEB_READER_PACKET_NOT_OURS", "The packet does not carry the pages once, in its material block");
  }
  const content = `${block.content.slice(0, at)}${to}${block.content.slice(at + from.length)}`;
  return Object.freeze({ messages: Object.freeze(vendor.messages.map((message, index) =>
    index === 1 ? Object.freeze({ role: message.role, content }) : message)) });
}

/* ----------------------------------------------------------------- one group's pages */

type StepPage = Readonly<{
  pageId: string; searchId: string; searchOrder: number; rank: number; url: string; site: string; title: string | null;
  date: string | null; readDepth: "whole" | "preview" | "abstract"; text: string; textDigest: Buffer;
}>;
type SearchDone = Readonly<{
  searchId: string; order: number; answered: boolean; failure: string | null; sent: boolean;
  /** Fresh pages (this copy's search), before the group's own page rules. */
  found: readonly PerplexityPage[];
}>;

/** A stored page's sealed `about`, read back (`{url, site, title, date}`, serve W3-3's shape). */
export function aboutOf(value: unknown): Readonly<{ url: string; site: string; title: string | null; date: string | null }> | null {
  if (typeof value !== "object" || value === null) return null;
  const about = value as Record<string, unknown>;
  if (typeof about.url !== "string" || typeof about.site !== "string") return null;
  return { url: about.url, site: about.site, title: typeof about.title === "string" ? about.title : null,
    date: typeof about.date === "string" ? about.date : null };
}

/* ----------------------------------------------------------------- the step */

/** One search as the step sends and stores it: a debate's (for or against, English or local) or a dig's (side `dig`). */
type StepSearch = Readonly<{
  /** The frozen set's id, which the row id is worked out from. */
  key: string;
  status: "SEND" | "HELD";
  text: string | null;
  side: "for" | "against" | "dig";
  scope: "ENGLISH" | "LOCAL";
  language: string | null;
  country: string | null;
  afterDate: string | null;
  lookBack: "12m" | "3y" | "none";
  /** A dig's search: what makes it the same request as another pick's, sent once (`digSearchSameAs`). */
  sameAs?: string | null;
  /** A search read back from its own row (`carryArguedPaths`): the row's id; absent, worked out from `key`. */
  storedId?: string;
}>;
const searchIdOf = (runId: string, search: StepSearch): string => search.storedId ?? webStepRowId(runId, "search", search.key);

/** One group of searches read together into one pack: a path of a first debate, or a pick of a dig (under its own path_ref). */
type StepGroup = Readonly<{
  pathRef: string;
  /** The call-site and extract-label index (S<index + 1>-<n>). */
  index: number;
  /** What the readers read the pages against. */
  answer: string;
  searches: readonly StepSearch[];
  searchMode: PerplexitySearchMode;
  /** W4-2: the investigation's read pages (a dig only). */
  reuse: WebReuseSource | null;
  /** The paths this group's pack serves: its own; none directly on a dig, whose map paths read every pick's. */
  serves: readonly string[];
  /** The chosen words a dig's pick is kept with in its pack (the arguing reads them); null on a first debate. */
  chosen: string | null;
  /** What this path's page readers are asked (`stepReadersOf`). Absent: today's contracts. */
  readers?: StepReaders;
  /** The path is being argued (`carryArguedPaths`): its pack as it stands, or its quotes after our sweep, or no pack. */
  argued?: true;
}>;

/** A path's page readers: reader 1's contract, readers 2 and 3's, and what the person asked for when the two copy complete examples of it. */
type StepReaders = Readonly<{ readAll: PromptContract; readTop: PromptContract; wanted?: string }>;
const RESULT_READERS: StepReaders = Object.freeze({
  readAll: WEB_READ_ALL_RESULT_PROMPT_CONTRACT, readTop: WEB_READ_TOP_RESULT_PROMPT_CONTRACT });

/** A wish as ONE line, as the page readers are told it ("a line saying what that is"): a line break or a run of spaces is one space, nothing else changes. */
const onOneLine = (wish: string): string => wish.replace(/[\s\u0085]{2,}|[\n\r\v\f\u0085\u2028\u2029]/gu, " ");

/**
 * Which page readers a path debate's step asks (the end game, stage 2, Task 27): a run with a role in the person's answer, a dig among them,
 * asks the readers that copy complete examples and sends them its wish as it is stored, on one line, the one thing they are told beside what every
 * reader reads. Without a role, or with a blank wish, a first debate that asked for a thing keeps its readers and every other run today's (null).
 */
function stepReadersOf(paths: WebStepPathsMode, result: boolean): StepReaders | null {
  if (paths.role !== undefined && paths.wanted !== undefined && paths.wanted.trim() !== "") {
    return Object.freeze({ readAll: WEB_READ_ALL_EXAMPLE_PROMPT_CONTRACT, readTop: WEB_READ_TOP_EXAMPLE_PROMPT_CONTRACT, wanted: onOneLine(paths.wanted) });
  }
  return result ? RESULT_READERS : null;
}

/** The members a call of a path's page readers carries: its contract, with the wish when that contract names it; none for today's readers. */
const readerAskOf = (group: StepGroup, which: "readAll" | "readTop"): Readonly<{ contract?: PromptContract; wanted?: string }> =>
  group.readers === undefined ? {} : { contract: group.readers[which], ...(group.readers.wanted === undefined ? {} : { wanted: group.readers.wanted }) };

/** What the planner decided, per branch: its kind, each path's decision, and the groups to search. */
type StepPlan = Readonly<{
  kind: WebPlanOutcome["kind"];
  failedCode: string | null;
  statuses: readonly WebPlanPathStatus[];
  groups: readonly StepGroup[];
  /** A path debate's (Task 48): each path that searches nothing for a failure of its own (its planners, or the cap), with its code. */
  pathFailures?: ReadonlyMap<string, string>;
}>;

/** A month-pause stop (W3-8) always stops the step, as the caller's own stops do. */
const stopperOf = (input: WebStepInput) => (error: unknown): boolean => isMonthPausedStop(error) || input.abandon?.(error) === true;

/** One run's web seats, from its input (`webStepSeatsOf`). */
const seatsOfStep = (input: WebStepInput) => webStepSeatsOf({ members: input.members, oneCompany: input.oneCompanyMembers ?? null,
  ...(input.readerOneAnswered === undefined ? {} : { readerOneAnswered: input.readerOneAnswered }),
  ...(input.topReadersAnswered === undefined ? {} : { topReadersAnswered: input.topReadersAnswered }) });

/** The step's paths, in order: a path debate's chosen paths (Task 48), else the map's. */
const stepPathRefsOf = (input: Readonly<{ paths: readonly WebStepPath[]; pathsMode?: WebStepPathsMode | null }>): readonly string[] =>
  input.pathsMode === undefined || input.pathsMode === null ? input.paths.map((path) => path.pathRef)
    : input.pathsMode.paths.map((path) => path.pathRef);

/** A first debate: the planner v2 per path, each planned path its own group. */
async function planFirstDebate(input: WebStepInput, keepRoom: Readonly<{ keepRoomMicros?: number }>): Promise<StepPlan> {
  const pathRefs = input.paths.map((path) => path.pathRef);
  const plan = await planWebSearches({
    planId: input.planId ?? "FREE", webSwitchedOn: input.webSwitchedOn, mode: input.mode, runId: input.runId,
    subjectItemId: input.subjectItemId, question: input.question, questionLanguage: input.questionLanguage,
    placeCountry: input.placeCountry, asOf: input.asOf,
    paths: input.paths.map((path) => ({ pathId: path.pathRef, answer: path.answer, forPoints: path.forPoints, againstPoints: path.againstPoints })),
    seats: seatsOfStep(input).planners, contractHash: input.contractHash, bound: input.bound, ...keepRoom,
    abandon: stopperOf(input), ...(input.stopsHere === undefined ? {} : { stopsHere: input.stopsHere })
  });
  const statuses = webPlanPathStatuses(plan, pathRefs);
  if (plan.kind !== "PLANNED") {
    return Object.freeze({ kind: plan.kind, failedCode: plan.kind === "FAILED" ? plan.code : null, statuses, groups: Object.freeze([]) });
  }
  const groups = input.paths.flatMap((path, index): StepGroup[] => {
    if (statuses[index]!.status !== "PLANNED") return [];
    const frozenPath = plan.querySet.paths.find((entry) => entry.pathId === path.pathRef)!;
    const lookBack = frozenPath.pace === null ? "none" as const : LOOK_BACK[frozenPath.pace];
    const searches = plan.querySet.searches.filter((search) => search.pathId === path.pathRef).map((search): StepSearch => Object.freeze({
      key: search.searchId, status: search.status, text: search.text, side: search.polarity === "SUPPORTING" ? "for" : "against",
      scope: search.scope, language: search.language, country: search.country, afterDate: search.afterDate, lookBack }));
    return [Object.freeze({ pathRef: path.pathRef, index, answer: path.answer, searches, searchMode: "START" as const, reuse: null,
      serves: Object.freeze([path.pathRef]), chosen: null })];
  });
  return Object.freeze({ kind: plan.kind, failedCode: null, statuses, groups: Object.freeze(groups) });
}

/**
 * A dig (R22 decision 9): every pick's planner, each pick that plans searches its own group under its own path_ref. Each path of
 * the dig's own map keeps a decision for the page: the first PLANNED with the dig's searches, the others PLANNED with none of their
 * own; with no search planned at all, every path NO_SEARCH_PLANNED, saying the first pick's reason.
 */
async function planDig(input: WebStepInput, dig: WebStepDig, keepRoom: Readonly<{ keepRoomMicros?: number }>): Promise<StepPlan> {
  const pathRefs = input.paths.map((path) => path.pathRef);
  const plan = await planDigWebSearches({
    planId: input.planId ?? "FREE", webSwitchedOn: input.webSwitchedOn, mode: input.mode, runId: input.runId,
    subjectItemId: input.subjectItemId, question: input.question, questionLanguage: input.questionLanguage,
    placeCountry: input.placeCountry, asOf: input.asOf, picks: dig.picks, alreadyInvestigated: dig.alreadyInvestigated,
    seats: seatsOfStep(input).planners, contractHash: input.contractHash, bound: input.bound,
    ...keepRoom, abandon: stopperOf(input), ...(input.stopsHere === undefined ? {} : { stopsHere: input.stopsHere })
  });
  if (plan.kind !== "PLANNED") {
    return Object.freeze({ kind: plan.kind, failedCode: plan.kind === "FAILED" ? plan.code : null, groups: Object.freeze([]),
      statuses: Object.freeze(pathRefs.map((pathId) => Object.freeze({ pathId, status: plan.kind, reason: null, searchesToSend: 0 }))) });
  }
  if (plan.querySet.searches.length === 0) {
    const reason = plan.picks.find((pick) => pick.reason !== null)?.reason ?? null;
    return Object.freeze({ kind: plan.kind, failedCode: null, groups: Object.freeze([]), statuses: Object.freeze(pathRefs.map((pathId) =>
      Object.freeze({ pathId, status: "NO_SEARCH_PLANNED" as const, reason, searchesToSend: 0 }))) });
  }
  const statuses = Object.freeze(pathRefs.map((pathId, index) => Object.freeze({ pathId, status: "PLANNED" as const, reason: null,
    searchesToSend: index === 0 ? plan.searchesToSend : 0 })));
  const groups = dig.picks.flatMap((pick, index): StepGroup[] => {
    const own = plan.querySet.searches.filter((search) => search.pickId === String(pick.pickNo));
    if (own.length === 0) return [];
    const searches = own.map((search): StepSearch => Object.freeze({
      key: search.searchId, status: search.status, text: search.text, side: "dig", scope: search.scope, language: search.language,
      country: search.country, afterDate: search.afterDate, lookBack: LOOK_BACK[search.pace], sameAs: digSearchSameAs(search) }));
    return [Object.freeze({ pathRef: own[0]!.pathId, index, answer: pick.text, searches, searchMode: "DIG" as const, reuse: dig.reuse,
      serves: Object.freeze([]), chosen: pick.text })];
  });
  return Object.freeze({ kind: plan.kind, failedCode: null, statuses, groups: Object.freeze(groups) });
}

/**
 * A path debate (V4 start step, Task 48; spec 2026-11-03 §4.3): every chosen path's planner (`planPathWebSearches`), each path its own
 * decision and, when it searches, its own group under its own path_ref b<n> serving itself, read against its own words. Each planner
 * reads the question with the run's stored lines it does not already say, the answers counted as said (read-d3: the page writes them
 * into the line as sentences, so none reaches a planner twice): the same text the question check reads (Task 36). START asks Perplexity
 * for 10 results a search; DIG for 5, reusing its investigation's read pages. The same words from two paths are one search, as in a dig.
 */
async function planPaths(input: WebStepInput, paths: WebStepPathsMode, keepRoom: Readonly<{ keepRoomMicros?: number }>): Promise<StepPlan> {
  // Two questions. The planner's result wording is a first debate's alone (START): a dig's planner keeps today's, whatever the flag says.
  // The page readers follow the run's role in the person's answer, which a dig may have too.
  const result = paths.result === true && paths.origin === "START";
  const readers = stepReadersOf(paths, result);
  const plan = await planPathWebSearches({
    planId: input.planId ?? "FREE", webSwitchedOn: input.webSwitchedOn, mode: input.mode, runId: input.runId,
    subjectItemId: input.subjectItemId, question: questionWithPurposeLines(input.question, paths.purposeLines, { answersSaid: true }),
    questionLanguage: input.questionLanguage, placeCountry: input.placeCountry, asOf: input.asOf, paths: paths.paths,
    alreadyInvestigated: paths.alreadyInvestigated, cap: paths.cap, seats: seatsOfStep(input).planners, contractHash: input.contractHash,
    bound: input.bound, ...keepRoom, abandon: stopperOf(input), ...(input.stopsHere === undefined ? {} : { stopsHere: input.stopsHere }),
    ...(result ? { plannerContract: WEB_DIG_PLANNER_RESULT_PROMPT_CONTRACT } : {})
  });
  if (plan.kind !== "PLANNED") {
    return Object.freeze({ kind: plan.kind, failedCode: plan.kind === "FAILED" ? plan.code : null, groups: Object.freeze([]),
      statuses: Object.freeze(paths.paths.map((path) => Object.freeze({ pathId: path.pathRef, status: plan.kind, reason: null, searchesToSend: 0 }))) });
  }
  const failures = new Map<string, string>();
  const groups: StepGroup[] = [];
  // A path counts the searches it sends: words an earlier path already sends are counted there (sent once, charged once).
  const counted = new Set<string>();
  const statuses = paths.paths.map((path, index): WebPlanPathStatus => {
    const decided = plan.picks.find((pick) => pick.pickNo === path.pathNo)!;
    if (decided.status === "FAILED") {
      failures.set(path.pathRef, decided.code ?? "WEB_PLANNER_NO_SEAT");
      return Object.freeze({ pathId: path.pathRef, status: "FAILED", reason: null, searchesToSend: 0 });
    }
    if (decided.status === "NO_SEARCH_PLANNED") {
      return Object.freeze({ pathId: path.pathRef, status: "NO_SEARCH_PLANNED", reason: decided.reason, searchesToSend: 0 });
    }
    const own = plan.querySet.searches.filter((search) => search.pickId === String(path.pathNo));
    const sends = own.flatMap((search) => {
      const same = search.status === "SEND" ? digSearchSameAs(search) : null;
      if (same === null || counted.has(same)) return [];
      counted.add(same);
      return [same];
    });
    if (own.length === 0) failures.set(path.pathRef, "WEB_PLAN_OVER_CAP");
    else {
      groups.push(Object.freeze({ pathRef: path.pathRef, index, answer: path.chosen,
        searches: own.map((search): StepSearch => Object.freeze({
          key: search.searchId, status: search.status, text: search.text, side: "dig", scope: search.scope, language: search.language,
          country: search.country, afterDate: search.afterDate, lookBack: LOOK_BACK[search.pace], sameAs: digSearchSameAs(search) })),
        searchMode: paths.origin, reuse: paths.origin === "DIG" ? paths.reuse : null, serves: Object.freeze([path.pathRef]), chosen: null,
        ...(readers === null ? {} : { readers }) }));
    }
    return Object.freeze({ pathId: path.pathRef, status: "PLANNED", reason: null, searchesToSend: sends.length });
  });
  return Object.freeze({ kind: plan.kind, failedCode: null, statuses: Object.freeze(statuses), groups: Object.freeze(groups), pathFailures: failures });
}

const pathWithoutPack = (pathRef: string, status: WebStepPathStatus, code: string | null): WebStepPathOutcome => Object.freeze({
  pathRef, status, code, searchesSent: 0, pageIds: Object.freeze([]), top: Object.freeze([]), packId: null, extractLabels: Object.freeze([])
});

/**
 * THE WEB READING IS OVER (the end game, stage 2, Task 23b, Rulings 169 and 177): a path debate that goes on with an opening on record. What
 * argues holds the packs, so another pack would have every round asked and paid again. No planner is asked, no decision is written and no page
 * is chosen or read anew: each path goes on from what an earlier copy stored (`runGroup`), its stored pack as it stands; after our sweep, its
 * stored picks and quotes (`carriedReading`, whose search for the text of a cut quote is the site's); with neither, no pack. A search that was
 * planned and never sent stays unsent. Its searches are read back from their own rows, the look-back date counted as for every resumed run.
 */
async function carryArguedPaths(input: WebStepInput, paths: WebStepPathsMode, keepRoom: Readonly<{ keepRoomMicros?: number }>): Promise<WebStepResult> {
  const log = input.log ?? defaultLog;
  const stops = stopperOf(input);
  const { runId } = input;
  const result = (outcomes: readonly WebStepPathOutcome[]): WebStepResult => Object.freeze({ plan: "PLANNED", paths: Object.freeze([...outcomes]) });
  const none = (code: string): WebStepResult => result(paths.paths.map((path) => pathWithoutPack(path.pathRef, "FAILED", code)));
  let ports: WebStepPorts;
  try {
    ports = await input.prepare();
  } catch (error) {
    if (stops(error)) throw error;
    log("WEB_STEP_UNAVAILABLE", { runId, code: codeOf(error) });
    return none(codeOf(error));
  }
  try {
    let stored: WebEvidenceRead | null;
    try {
      stored = await ports.store.read(runId);
    } catch (error) {
      if (stops(error)) throw error;
      log("WEB_EVIDENCE_UNREADABLE", { runId, code: codeOf(error) });
      return none("WEB_EVIDENCE_UNREADABLE");
    }
    if (stored === null) return none("WEB_EVIDENCE_NOT_LIVE");
    const evidence = stored;
    const readers = stepReadersOf(paths, paths.result === true && paths.origin === "START");
    const searchOf = (row: WebEvidenceRead["searches"][number]): StepSearch => {
      // The web switched off: no search is sent, not even for the text of a cut quote.
      const words: unknown = row.content === null || !input.webSwitchedOn ? null : ports.cipher.open(WEB_EVIDENCE_CARRIERS.search, row.search_id, row.content);
      const text = isObject(words) && typeof words.query === "string" ? words.query : null;
      const scope = row.language_kind === "english" ? "ENGLISH" as const : "LOCAL" as const;
      const pace = row.look_back === "12m" ? "FAST" as const : row.look_back === "3y" ? "NORMAL" as const : "SLOW" as const;
      const { afterDate } = lookBackWindow(pace, input.asOf);
      return Object.freeze({ key: row.search_id, storedId: row.search_id, status: "SEND", text, side: "dig", scope, language: row.language, country: row.country,
        afterDate, lookBack: LOOK_BACK[pace], sameAs: digSearchSameAs({ scope, country: row.country, text, afterDate }) });
    };
    const { readersOne, topReaders: topMembers } = seatsOfStep(input);
    const oneSearch = new Map<string, Promise<OneSearchAnswer>>();
    const settled = await Promise.allSettled(paths.paths.map(async (path, index): Promise<WebStepPathOutcome> => {
      const rows = evidence.searches.filter((row) => row.path_ref === path.pathRef);
      if (rows.length === 0) return pathWithoutPack(path.pathRef, "NO_SEARCH_PLANNED", null);
      const group: StepGroup = Object.freeze({ pathRef: path.pathRef, index, answer: path.chosen, searches: rows.map(searchOf), searchMode: paths.origin,
        reuse: null, serves: Object.freeze([path.pathRef]), chosen: null, argued: true, ...(readers === null ? {} : { readers }) });
      return (await runGroup({ input, ports, evidence, group, readersOne, topMembers, keepRoom, stops, log, oneSearch })).path;
    }));
    const abandoned = settled.find((entry): entry is PromiseRejectedResult => entry.status === "rejected" && stops(entry.reason));
    if (abandoned !== undefined) throw abandoned.reason;
    return result(settled.map((entry, index) => {
      if (entry.status === "fulfilled") return entry.value;
      log("WEB_PATH_FAILED", { runId, path: index, code: codeOf(entry.reason) });
      return pathWithoutPack(paths.paths[index]!.pathRef, "FAILED", codeOf(entry.reason));
    }));
  } finally {
    await ports.close().catch(() => undefined);
  }
}

/**
 * The web step. Never throws for anything a search, a reader or the store did: each path ends with its status. Throws
 * only an error `abandon` names, or the month pause's planned stop (after every path has settled), or a wiring defect in
 * its input.
 */
export async function runWebStep(input: WebStepInput): Promise<WebStepResult> {
  const log = input.log ?? defaultLog;
  const pathsMode = input.pathsMode ?? null;
  const stepRefs = stepPathRefsOf(input);
  if (stepRefs.length === 0) return Object.freeze({ plan: "NO_PATHS", paths: Object.freeze([]) });
  const dig = pathsMode === null && input.dig !== undefined && input.dig !== null && input.dig.picks.length > 0 ? input.dig : null;
  const roomMicros = dig === null && pathsMode === null ? input.keepRoomMicros : input.digKeepRoomMicros ?? input.keepRoomMicros;
  const keepRoom = roomMicros !== undefined && roomMicros > 0 ? { keepRoomMicros: roomMicros } : {};
  const stops = stopperOf(input);
  // Free never searched, so it holds nothing to go on from: today's way, which opens nothing.
  if (pathsMode?.argued === true && input.planId !== "FREE") return carryArguedPaths(input, pathsMode, keepRoom);

  const plan = pathsMode !== null ? await planPaths(input, pathsMode, keepRoom)
    : dig === null ? await planFirstDebate(input, keepRoom) : await planDig(input, dig, keepRoom);
  const statuses = plan.statuses;
  // A path debate's path that searches nothing for a failure of its own keeps FAILED with its code (Task 48); none on today's runs.
  const failedOwn = (pathRef: string): string | undefined => plan.pathFailures?.get(pathRef);
  // The decision, once, before any search. A failure to keep it (NOT_LIVE included, WEB_EVIDENCE_NOT_LIVE) is logged:
  // the debate goes on, the web too.
  const keepDecision = async (cipher: WebStepCipher | null): Promise<void> => {
    try {
      await input.recordPlanPathStatuses(input.runId, statuses, cipher);
    } catch (error) {
      if (stops(error)) throw error;
      log("WEB_PLAN_STATUS_NOT_RECORDED", { runId: input.runId, code: codeOf(error) });
    }
  };
  const bare = pathWithoutPack;
  const result = (paths: readonly WebStepPathOutcome[], digSummary?: WebStepDigSummary): WebStepResult => Object.freeze({
    plan: plan.kind, paths: Object.freeze([...paths]), ...(digSummary === undefined ? {} : { dig: digSummary }) });
  /** A path that sends no search of its own: FAILED with its own code when it failed by itself, else NO_SEARCH_PLANNED. */
  const unplanned = (pathRef: string): WebStepPathOutcome => {
    const own = failedOwn(pathRef);
    return own === undefined ? bare(pathRef, "NO_SEARCH_PLANNED", null) : bare(pathRef, "FAILED", own);
  };
  const unsearched = (code: string): WebStepResult => result(statuses.map((entry) =>
    entry.status === "PLANNED" && failedOwn(entry.pathId) === undefined ? bare(entry.pathId, "FAILED", code) : unplanned(entry.pathId)));
  if (plan.kind !== "PLANNED") {
    // Free, the setting off, or no planner answered: no reason to seal, so no key is opened.
    await keepDecision(null);
    log("WEB_STEP_NO_SEARCH", { runId: input.runId, plan: plan.kind, ...(plan.failedCode === null ? {} : { code: plan.failedCode }) });
    return result(statuses.map((entry) => bare(entry.pathId, entry.status === "PLANNED" ? "FAILED" : entry.status, plan.failedCode)));
  }

  // Only now is anything opened: the store, and the run's key under its lease (a reason to seal, or searches to send).
  let ports: WebStepPorts;
  try {
    ports = await input.prepare();
  } catch (error) {
    if (stops(error)) throw error;
    log("WEB_STEP_UNAVAILABLE", { runId: input.runId, code: codeOf(error) });
    // Without the key no reason can be sealed: a map with one keeps no decision (WEB_PLAN_REASON_UNSEALED, logged).
    await keepDecision(null);
    return unsearched(codeOf(error));
  }
  try {
    await keepDecision(ports.cipher);
    if (plan.groups.length === 0) {
      return result(statuses.map((entry) => unplanned(entry.pathId)), dig === null ? undefined
        : Object.freeze({ picks: dig.picks.length, searchesSent: 0, reusedPageIds: Object.freeze([]), refetchedPageIds: Object.freeze([]) }));
    }
    let stored: WebEvidenceRead | null;
    try {
      stored = await ports.store.read(input.runId);
    } catch (error) {
      if (stops(error)) throw error;
      log("WEB_EVIDENCE_UNREADABLE", { runId: input.runId, code: codeOf(error) });
      return unsearched("WEB_EVIDENCE_UNREADABLE");
    }
    if (stored === null) return unsearched("WEB_EVIDENCE_NOT_LIVE");
    const evidence = stored;
    const { readersOne, topReaders: topMembers } = seatsOfStep(input);
    // The same words from two picks are one search: the first to ask sends it, the other is handed its answer (R22).
    const oneSearch = new Map<string, Promise<OneSearchAnswer>>();
    const settled = await Promise.allSettled(plan.groups.map((group) =>
      runGroup({ input, ports, evidence, group, readersOne, topMembers, keepRoom, stops, log, oneSearch })));
    const abandoned = settled.find((entry): entry is PromiseRejectedResult => entry.status === "rejected" && stops(entry.reason));
    if (abandoned !== undefined) throw abandoned.reason;
    const outcomes = new Map<string, Readonly<{ group: StepGroup; outcome: GroupOutcome | null; code: string | null }>>();
    settled.forEach((entry, at) => {
      const group = plan.groups[at]!;
      if (entry.status === "rejected") log("WEB_PATH_FAILED", { runId: input.runId, path: group.index, code: codeOf(entry.reason) });
      const done = Object.freeze({ group, outcome: entry.status === "fulfilled" ? entry.value : null,
        code: entry.status === "fulfilled" ? null : codeOf(entry.reason) });
      for (const pathRef of group.serves) outcomes.set(pathRef, done);
    });
    if (dig === null) {
      // A first debate's paths, or a path debate's (each its own group, serving itself).
      return result(stepRefs.map((pathRef) => {
        const done = outcomes.get(pathRef);
        if (done === undefined) return unplanned(pathRef);
        if (done.outcome === null) return bare(pathRef, "FAILED", done.code);
        return Object.freeze({ ...done.outcome.path, pathRef });
      }));
    }
    // A dig: each map path names every pick's pack, in pick order. The searches are counted once, on the first path.
    const picked = settled.flatMap((entry, at) => entry.status === "fulfilled" ? [Object.freeze({ group: plan.groups[at]!, outcome: entry.value })] : []);
    const digPacks = Object.freeze(picked.flatMap(({ group, outcome }) => outcome.path.packId === null ? []
      : [Object.freeze({ packId: outcome.path.packId, chosen: group.chosen ?? "" })]));
    const allOf = <T>(of: (outcome: GroupOutcome) => readonly T[]): readonly T[] => Object.freeze(picked.flatMap(({ outcome }) => of(outcome)));
    const answered = picked.some(({ outcome }) => outcome.path.status === "SEARCHED");
    const firstCode = picked.find(({ outcome }) => outcome.path.code !== null)?.outcome.path.code
      ?? settled.flatMap((entry) => entry.status === "rejected" ? [codeOf(entry.reason)] : [])[0] ?? null;
    const searchesSent = picked.reduce((sum, { outcome }) => sum + outcome.path.searchesSent, 0);
    const paths = input.paths.map((path, at): WebStepPathOutcome => Object.freeze({ pathRef: path.pathRef, status: answered ? "SEARCHED" as const : "FAILED" as const,
      code: firstCode, searchesSent: at === 0 ? searchesSent : 0, pageIds: allOf((outcome) => outcome.path.pageIds), top: allOf((outcome) => outcome.path.top),
      packId: digPacks[0]?.packId ?? null, extractLabels: allOf((outcome) => outcome.path.extractLabels), digPacks }));
    return result(paths, Object.freeze({ picks: dig.picks.length, searchesSent, reusedPageIds: allOf((outcome) => outcome.reused),
      refetchedPageIds: allOf((outcome) => outcome.refetched) }));
  } finally {
    await ports.close().catch(() => undefined);
  }
}

/** One search's answer: what the search port said, or that money refused it before it was sent (not stored; nothing sent). */
type OneSearchAnswer = Readonly<{ refused: string } | { outcome: Awaited<ReturnType<PerplexitySearchPort["search"]>> }>;

type GroupContext = Readonly<{
  input: WebStepInput;
  oneSearch: Map<string, Promise<OneSearchAnswer>>;
  ports: WebStepPorts;
  evidence: WebEvidenceRead;
  group: StepGroup;
  /** Reader 1 and its backup, in the order each reader-1 call asks them (`webReaderOneLadder`); empty: nobody can read. */
  readersOne: readonly WebStepMember[];
  topMembers: readonly WebStepMember[];
  keepRoom: Readonly<{ keepRoomMicros?: number }>;
  stops: (error: unknown) => boolean;
  log: (event: string, detail: Readonly<Record<string, unknown>>) => void;
}>;
type GroupOutcome = Readonly<{
  path: WebStepPathOutcome;
  /** Its pages reused from the investigation (W4-2), and those of them whose text was wiped there (fetched again). */
  reused: readonly string[];
  refetched: readonly string[];
}>;

/** A reused page's carried reading of readers 2 and 3 (0132 keeps a line for every READ reading: no leads of its own). */
const CARRIED_TOP_LINE = Object.freeze({ leads: Object.freeze([]) });

/** Whether two readers of the top pages read a page and each found nothing in it for the question. */
const bothGradedZero = (readings: readonly Readonly<{ outcome: string; grade: number | null }>[]): boolean =>
  readings.filter((reading) => reading.outcome === "READ").length >= 2 && readings.every((reading) => reading.outcome !== "READ" || reading.grade === 0);

/** One group, from its searches to its pack. Throws only for what ends the group (the caller marks its paths FAILED). */
async function runGroup(context: GroupContext): Promise<GroupOutcome> {
  const { input, ports, evidence, group, log, stops } = context;
  const { store, cipher } = ports;
  const runId = input.runId;
  const index = group.index;
  const storedSearches = new Map(evidence.searches.map((search) => [search.search_id, search]));

  const searchRow = async (search: StepSearch, searchId: string, outcome: "FOUND" | "EMPTY" | "FAILED" | "REFUSED",
    chargeMicros: number, resultCount: number): Promise<boolean> => {
    // A local search that found no country to search in cannot be a row (0132: a local search names its country).
    if (search.language === null || (search.scope === "LOCAL" && search.country === null)) return false;
    written(await store.recordSearch({
      runId, searchId, pathRef: group.pathRef, side: search.side,
      languageKind: search.scope === "ENGLISH" ? "english" : "local", language: search.language, country: search.country,
      lookBack: search.lookBack, outcome, chargeMicros, resultCount: outcome === "FOUND" ? resultCount : 0,
      words: outcome === "REFUSED" || search.text === null ? null : cipher.seal(WEB_EVIDENCE_CARRIERS.search, searchId, { query: search.text })
    }));
    return true;
  };

  /** One search: read back when this run stored it already, else sent now (charged only when answered), then its row. */
  const searchOnce = async (search: StepSearch, order: number): Promise<SearchDone> => {
    const searchId = searchIdOf(runId, search);
    const kept = storedSearches.get(searchId);
    if (kept !== undefined) {
      const answered = kept.outcome === "FOUND" || kept.outcome === "EMPTY";
      return { searchId, order, answered, failure: answered ? null : `WEB_SEARCH_${kept.outcome}`, sent: false, found: [] };
    }
    if (search.status === "HELD") {
      await searchRow(search, searchId, "REFUSED", 0, 0);
      return { searchId, order, answered: false, failure: "WEB_SEARCH_HELD", sent: false, found: [] };
    }
    const sendIt = async (): Promise<OneSearchAnswer> => {
      const seam = input.searchSeam?.() ?? null;
      let admission: Awaited<ReturnType<WebSearchCostSeam["assertSearchAllowed"]>>;
      try {
        admission = await seam?.assertSearchAllowed(context.keepRoom);
      } catch (error) {
        seam?.releaseInFlight();
        // The month wall (W3-8): the pause is recorded, this copy stops; never sent and not stored, so the copy that
        // resumes after Continue sends it.
        if (stops(error)) throw error;
        // Refused before sending (money): never sent, costs nothing; not stored, so a later copy may still send it.
        return { refused: codeOf(error) };
      }
      const request: PerplexitySearchRequest = Object.freeze({
        query: search.text!, mode: group.searchMode, afterDate: search.afterDate, language: search.language, country: search.country
      });
      const outcome = await input.search.search(request);
      const answered = outcome.outcome === "FOUND" || outcome.outcome === "EMPTY";
      try {
        await seam?.recordSearch({ outcome: answered ? "SUCCEEDED" : "FAILED", ...(admission === undefined ? {} : { admission }) });
      } catch (error) {
        if (stops(error)) throw error;
        log("WEB_SEARCH_CHARGE_NOT_RECORDED", { runId, path: index, code: codeOf(error) });
      } finally {
        seam?.releaseInFlight();
      }
      return { outcome };
    };
    // The same words from another pick of this dig: that one search's answer, for no second charge (its own row says 0).
    const sameAs = search.sameAs ?? null;
    const asked = sameAs === null ? undefined : context.oneSearch.get(sameAs);
    const sending = asked ?? sendIt();
    if (sameAs !== null && asked === undefined) context.oneSearch.set(sameAs, sending);
    const answer = await sending;
    if ("refused" in answer) return { searchId, order, answered: false, failure: answer.refused, sent: false, found: [] };
    const { outcome } = answer;
    const answered = outcome.outcome === "FOUND" || outcome.outcome === "EMPTY";
    const sentHere = asked === undefined;
    await searchRow(search, searchId, outcome.outcome, sentHere ? outcome.chargeMicros : 0, outcome.resultCount);
    return {
      searchId, order, answered, sent: sentHere,
      failure: outcome.outcome === "FAILED" ? `WEB_SEARCH_${outcome.failure}` : outcome.outcome === "REFUSED" ? `WEB_SEARCH_${outcome.refusal}` : null,
      found: answered ? [...outcome.pages, ...outcome.reused] : []
    };
  };

  const done = await everyCallEnded(group.searches.map((search, order) => searchOnce(search, order)));
  const orderOf = new Map(done.map((entry) => [entry.searchId, entry.order]));

  // W4-2: the pages this group reuses from the investigation, by page id (a dig only), what each carries.
  const known = new Map<string, WebReusedPage>();
  // The pages stored by an earlier copy of this run, read back with their texts, in reading order.
  const keptPages = evidence.pages.filter((page) => orderOf.has(page.search_id));
  const resumed = keptPages.length > 0;
  const pages: StepPage[] = [];
  /** Texts this copy fetched again and holds in memory only (not in the store): the sent form takes them from here. */
  const heldTexts = new Map<string, string>();
  /** A resumed path already read, carried as it stands: from its stored pack, or from its shown quotes (decided before any text is fetched). */
  let asStored: ReturnType<typeof packAsStored> = null;
  let carried: CarriedReading | null = null;
  if (resumed) {
    const live = keptPages.filter((page) => page.text_state === "STORED").map((page) => page.page_id);
    const texts = new Map<string, Readonly<{ text: string; textDigest: Buffer }>>();
    for (let from = 0; from < live.length; from += 64) {
      for (const row of await store.readPageTexts(runId, live.slice(from, from + 64))) {
        const text = cipher.open(WEB_EVIDENCE_CARRIERS.pageText, row.pageId, row.envelope);
        if (typeof text === "string") texts.set(row.pageId, { text, textDigest: row.textDigest });
      }
    }
    const gone = keptPages.filter((page) => !texts.has(page.page_id) && page.text_state !== "NONE");
    // A resumed path whose pack is stored while texts it read are gone (an earlier copy carried it after our sweep and held the texts
    // in memory only) is carried from that pack as it stands: no reader is asked, nothing is picked, quoted or written again, and the
    // AIs read the pack that copy wrote, the same words under each label (`packAsStored`).
    // Stage 2, Task 28: a run that marks complete examples is carried from its stored pack also when every text is still there. Readers 2
    // and 3 asked again under a new release's wording would mark examples under labels the stored quotes already hold: the pack, and
    // every point argued from it, stay as they are. This holds for a path WITH a stored pack that opens. Readers 2 and 3 are still asked
    // for a path whose quotes a sweep cut (`carriedReading`, to find them whole), one that stopped before its first quote was stored, one
    // that finished without a pack (until an opening is on record), and, rarely, one whose stored pack or short quotes cannot be read.
    // Task 23b: a path that is being argued is always carried from its stored pack.
    asStored = gone.length > 0 || group.argued === true || group.readers?.wanted !== undefined ? packAsStored(context, keptPages, orderOf) : null;
    // A resumed path whose reading had reached its quotes before our sweep took the pack (its picks or its shown quotes are stored, its
    // pack is gone) is carried as it was read: its top pages, notes, leads and labels from the store, never read or picked again, so
    // what the page shows under each label is what the AIs are given under it (`carriedReading`).
    // Being argued with every text still there: our sweep took nothing, so a missing pack was never kept, and the path argued without one.
    const arguedWithout = group.argued === true && gone.length === 0;
    const fromQuotes = asStored === null && !arguedWithout ? await carriedReading(context, keptPages, orderOf) : null;
    carried = fromQuotes;
    // A kept page whose text is gone (our passage sweep took it from a debate that failed, or 0133's after 30 idle days) is fetched again
    // from the search that found it, at the site's cost, only where this copy reads it: every such page of a path read again; of a path
    // carried from its shown quotes, the pages readers 2 and 3 read again for a cut quote (`pagesToReadAgain`), no more than they read; of
    // one carried from its pack, none. A search whose pages are not needed is not sent again. Nothing is said on the page.
    const carriedRead = fromQuotes === null || context.topMembers.length === 0 ? null
      : new Set(pagesToReadAgain(fromQuotes).slice(0, WEB_TOP_COUNT_BY_MODE[input.mode]));
    const wanted = asStored !== null || fromQuotes === null && group.argued === true ? [] : fromQuotes === null ? gone : gone.filter((page) => carriedRead?.has(page.page_id) === true);
    if (wanted.length < gone.length) log("WEB_RESUME_TEXTS_LEFT", { runId, path: index, gone: gone.length, fetched: wanted.length });
    if (wanted.length > 0) {
      for (const [pageId, again] of await fetchKeptTextsAgain(context, wanted)) {
        texts.set(pageId, again);
        heldTexts.set(pageId, again.text);
      }
    }
    for (const page of keptPages) {
      const text = texts.get(page.page_id);
      const about = aboutOf(cipher.open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content));
      if (text === undefined || about === null) continue;
      pages.push(Object.freeze({ pageId: page.page_id, searchId: page.search_id, searchOrder: orderOf.get(page.search_id)!,
        rank: page.rank, ...about, readDepth: page.read_depth as StepPage["readDepth"], text: text.text, textDigest: text.textDigest }));
      // A dig's reused page: its reading was sealed with it, before any reader call; read back, it is reused again the
      // same way (a first debate reuses nothing, so opens no reading here).
      if (group.reuse === null) continue;
      const one = evidence.readings.find((reading) => reading.page_id === page.page_id && reading.reader === 1 && reading.outcome === "READ");
      const reusedReading = one === undefined || one.content === null ? null
        : reusedOfReadingContent(cipher.open(WEB_EVIDENCE_CARRIERS.reading, one.reading_id, one.content), one.grade, one.maker, text.text);
      if (reusedReading !== null) known.set(page.page_id, reusedReading);
    }
  }
  // The pages found now: the group's page rules across its searches (one page per site, each address once), then stored,
  // every one, before any reader call.
  const fresh = done.flatMap((entry) => entry.found.map((page) => ({ ...page, searchId: entry.searchId, order: entry.order })))
    .sort((a, b) => a.order - b.order || a.rank - b.rank);
  const takenSites = new Set(pages.map((page) => page.site));
  const chosen = selectPathPages(fresh, new Set()).read.filter((page) => { const site = siteOf(page.url); return site !== null && !takenSites.has(site); });
  // W4-2: which of them the investigation already read (looked up once, after the searches, before any reader call).
  let readBefore: ReadonlyMap<string, WebReusedPage> = new Map();
  if (group.reuse !== null && chosen.length > 0) {
    try {
      readBefore = await group.reuse.find(chosen.flatMap((page) => { const key = addressKey(page.url); return key === null ? [] : [key]; }));
    } catch (error) {
      if (stops(error)) throw error;
      log("WEB_REUSE_UNREAD", { runId, path: index, code: codeOf(error) });
    }
  }
  // A Quick look dig reads at most WEB_DIG_QUICK_PAGES_READ_MAX new pages whole per chosen path: reader 1's choice from titles
  // and openings, or, when that call fails, the best-ranked pages across its searches. The pages left out are not stored: no
  // reader reads them and nothing shows them.
  const reusedHere = (page: (typeof chosen)[number]): boolean => readBefore.has(addressKey(page.url) ?? "");
  const capped = group.searchMode === "DIG" && input.mode === "quick";
  const newPages = chosen.filter((page) => !reusedHere(page));
  let readNew = new Set(newPages);
  // The choice is one of reader 1's calls the estimate reserved for the pack: the reading calls get what is left of that reserve.
  let readerOneChoices = 0;
  if (capped && newPages.length > WEB_DIG_QUICK_PAGES_READ_MAX) {
    if (context.readersOne.length > 0) readerOneChoices = 1;
    const picked = await prePickedPages(context, newPages.map((page) => Object.freeze({ key: `${page.searchId}:${String(page.rank)}`, page })));
    readNew = new Set(picked ?? [...newPages].sort((a, b) => a.rank - b.rank || a.order - b.order).slice(0, WEB_DIG_QUICK_PAGES_READ_MAX));
    log(picked === null ? "WEB_DIG_PAGES_CAPPED_BY_RANK" : "WEB_DIG_PAGES_CHOSEN", { runId, path: index, found: newPages.length, kept: readNew.size });
  }
  const kept = chosen.filter((page) => reusedHere(page) || readNew.has(page));
  for (const page of kept) {
    const pageId = webStepRowId(runId, "page", page.searchId, String(page.rank));
    const site = siteOf(page.url)!;
    const reusedFrom = readBefore.get(addressKey(page.url) ?? "") ?? null;
    // A reused page keeps the text the investigation read while it is kept; once wiped there, this search brought it
    // back (the fetch again: its one search charge, no reader paid).
    const text = reusedFrom?.text ?? page.text;
    const textDigest = runWebPageTextDigest(cipher.lease, pageId, text);
    const about = { url: page.url, site, title: page.title, date: page.date };
    written(await store.recordPage({
      runId, pageId, searchId: page.searchId, rank: page.rank, readDepth: STORED_DEPTH[page.readDepth],
      about: cipher.seal(WEB_EVIDENCE_CARRIERS.page, pageId, about),
      text: { chars: text.length, digest: textDigest, sealed: cipher.seal(WEB_EVIDENCE_CARRIERS.pageText, pageId, text) }
    }));
    if (reusedFrom !== null) {
      const readingId = webStepRowId(runId, "reading", pageId, "1");
      written(await store.recordReading({ runId, readingId, pageId, reader: 1, maker: reusedFrom.readerOneMaker, outcome: "READ",
        settingsVersion: input.settingsVersion ?? null,
        grade: reusedFrom.grade, line: cipher.seal(WEB_EVIDENCE_CARRIERS.reading, readingId, reusedReadingContent(reusedFrom)) }));
      known.set(pageId, reusedFrom);
    }
    pages.push(Object.freeze({ pageId, searchId: page.searchId, searchOrder: page.order, rank: page.rank, ...about,
      readDepth: STORED_DEPTH[page.readDepth], text, textDigest }));
  }
  pages.sort((a, b) => a.searchOrder - b.searchOrder || a.rank - b.rank);

  const answeredAny = done.some((entry) => entry.answered);
  const searchesSent = done.filter((entry) => entry.sent).length;
  const firstFailure = done.find((entry) => entry.failure !== null)?.failure ?? null;
  const reused = Object.freeze(pages.filter((page) => known.has(page.pageId)).map((page) => page.pageId));
  // A reused page whose text was wiped there was fetched again by this group's own search (W4-2, owner Q4).
  const refetched = Object.freeze(reused.filter((pageId) => known.get(pageId)!.text === null));
  const outcome = (code: string | null, top: readonly string[] = [], packId: string | null = null, labels: readonly string[] = [],
    pageIds: readonly string[] = pages.map((page) => page.pageId)): GroupOutcome =>
    Object.freeze({ path: Object.freeze({ pathRef: group.pathRef, status: answeredAny ? "SEARCHED" as const : "FAILED" as const,
      code: answeredAny ? code : firstFailure ?? code, searchesSent, pageIds: Object.freeze([...pageIds]),
      top: Object.freeze([...top]), packId, extractLabels: Object.freeze([...labels]) }), reused, refetched });
  if (!answeredAny) return outcome(firstFailure);

  // A group read back from the store sends its texts as the store holds them (the real decrypt, the digests checked).
  // A text fetched again is held in memory only: the sent form takes it from there, its digest checked against the reference.
  const fromStore = resumed
    ? storedWebPageTextsSentForm({ runId, store, openText: (pageId, envelope) => {
      const text = cipher.open(WEB_EVIDENCE_CARRIERS.pageText, pageId, envelope);
      if (typeof text !== "string") throw new TypedDomainError("WEB_PAGE_TEXT_UNREADABLE", "A stored page text does not read");
      return text;
    }, lease: cipher.lease, ...(heldTexts.size === 0 ? {} : { held: heldTexts }) })
    : null;
  const call = callShape(input, context.keepRoom);
  // R22 (0139): a reader's reply copies passages, so its bytes go to their own store and the call record keeps only their name.
  const retention = ports.retention;
  const replyRecord: Readonly<{ replyRecord?: ProviderReplyRecord }> = retention === undefined ? {} : { replyRecord: Object.freeze({
    store: async (artifactId: string, rawText: string) => {
      await retention.recordReplyText(runId, artifactId, cipher.seal(WEB_REPLY_TEXT_CARRIER, artifactId, rawText));
      return webReplyTextRef(artifactId);
    },
    refOf: webReplyTextRef
  }) };
  // What readers 2 and 3 are asked, here and when a resumed run reads again.
  const topAsk = readerAskOf(group, "readTop");
  // Readers 2 and 3's one call each (`runWebTopReaders`), through the debate's lane.
  const topCall: WebTopReaderCall = async (request) => {
    const member = context.topMembers.find((entry) => entry.providerRef === request.seat.providerRef)!;
    try {
      const packet = webTopRecordedPacket(request.contract, request.material, request.pageTexts);
      const result = await member.provider.call({ ...call, callSiteKey: request.callSiteKey, providerRef: member.providerRef, packet,
        bound: withOutputRoom(call.bound, WEB_TOP_READER_OUTPUT_ROOM),
        vendorPacketOf: fromStore ?? ((recorded) => packetWithPageTexts(recorded, request.pageTexts)),
        classifyContent: request.classifyContent, ...replyRecord });
      return { kind: "ANSWERED", content: result.content, maker: result.maker };
    } catch (error) {
      if (stops(error)) throw error;
      log("WEB_READER_CALL_UNAVAILABLE", { runId, path: index, callSiteKey: request.callSiteKey, code: codeOf(error) });
      // A money stop: no other company is asked in this reader's place.
      const noBackup = input.stopsHere?.(error) === true ? { noBackup: true as const } : {};
      // Task 91j D: a reply cut off at its output room: the reader keeps its whole entries, with no extra call.
      return cutOffError(error) ? { kind: "UNAVAILABLE", cutOff: { maker: member.maker }, ...noBackup } : { kind: "UNAVAILABLE", ...noBackup };
    }
  };

  // A path carried from its stored pack, as it stands (decided above).
  if (asStored !== null) {
    log("WEB_RESUME_PACK_CARRIED", { runId, path: index, top: asStored.top.length, quotes: asStored.labels.length });
    return outcome(null, asStored.top, asStored.packId, asStored.labels, asStored.pageIds);
  }
  // A path carried from its shown quotes (decided above).
  if (carried !== null) {
    const pageOf = new Map(pages.map((page) => [page.pageId, page]));
    // A quote longer than its shown 120 characters lost its tail with the sweep: readers 2 and 3 read the top pages again (at the
    // site's cost) only to find it whole; a new quote takes a label only when it is that label's shown quote, whole.
    // A complete example cut the same way (Task 28) is looked for among what they mark as one, never among their passages: a part of it
    // is no example. They read only so many pages, and the top pages keep their places: one passed over is said in the log.
    const recover = carried.quotes.filter((quote) => quote.cut && pageOf.has(quote.pageId));
    const toReadAgain = pagesToReadAgain(carried);
    const targets = toReadAgain.filter((pageId) => pageOf.has(pageId)).slice(0, WEB_TOP_COUNT_BY_MODE[input.mode]);
    // Past their number, with its text held or not (a text that is gone is not fetched for a page passed over).
    const passedOver = toReadAgain.slice(WEB_TOP_COUNT_BY_MODE[input.mode]).filter((pageId) => !targets.includes(pageId)).length;
    if (passedOver > 0) log("WEB_RESUME_PAGES_NOT_READ_AGAIN", { runId, path: index, pages: passedOver });
    let found: readonly Readonly<{ pageId: string; quote: string }>[] = [];
    let markedPages: readonly Readonly<{ pageId: string } & PageExamples>[] = [];
    if (targets.length > 0 && context.topMembers.length > 0) {
      const readerOneMaker = context.readersOne[0]?.maker ?? "";
      const again = await runWebTopReaders({
        pathIndex: index, mode: input.mode, question: input.question, answer: group.answer, ...topAsk,
        pages: targets.map((pageId) => { const page = pageOf.get(pageId)!; return Object.freeze({ pageId, title: page.title ?? page.site,
          site: page.site, date: page.date, text: page.text, textDigest: page.textDigest }); }),
        readerOne: targets.map((pageId) => ({ pageId, grade: carried.gradeOf(pageId),
          extracts: carried.quotes.filter((quote) => quote.kind === "QUOTE" && quote.pageId === pageId && quote.foundBy.includes(1)).map((quote) => quote.quote) })),
        readerOneMaker,
        otherReaderOneMakers: context.topMembers.filter((member) => carried.readerOneMakerSlugs.has(webMakerSlug(member.maker))
          && !sameMakerName(member.maker, readerOneMaker)).map((member) => member.maker),
        candidates: context.topMembers.map((member) => Object.freeze({ maker: member.maker, providerRef: member.providerRef })),
        verbatim: (pageText, extract) => findVerbatim(pageText, extract) !== null,
        call: topCall,
        ...(input.openReplayStep === undefined ? {} : { openReplayStep: (members) => input.openReplayStep!(members, input.contractHash) })
      });
      found = again.extracts;
      markedPages = targets.map((pageId) => ({ pageId, ...examplesOfPage(pageOf.get(pageId)!.text, copiesOfPage(pageId, again.readings)) }));
    }
    const foundExamples = markedPages.flatMap(({ pageId, whole }) => whole.map(({ quote }) => ({ pageId, quote })));
    // These readers do not repeat among their passages what they mark as an example, so a cut passage may stand there. It is then a complete
    // example like any other, with its mark, and never the whole example as an ordinary quote: it takes one of the path's places. Where its
    // page already has that example under another label it only began at the same words, and stays the quote it was; past the path's
    // number it is the beginning of a lost example like any other, and its page has lost one. The places taken are those of the examples the
    // path still has: never cut, or found whole now. One just lost takes none.
    const beginsAt = (quote: CarriedQuote): string => `${quote.pageId} ${quote.shown}`;
    const held = new Set(carried.quotes.filter((quote) => quote.kind !== "QUOTE").map(beginsAt));
    const wholeIn = (among: typeof found, quote: CarriedQuote) => among.find((one) => one.pageId === quote.pageId && cutQuoteAtWordEdge(one.quote) === quote.shown);
    let room = EXAMPLE_LIMITS.perPath - carried.quotes.filter((quote) => quote.kind !== "QUOTE"
      && (quote.cut ? wholeIn(foundExamples, quote) !== undefined : quote.kind === "EXAMPLE")).length;
    const quotes = carried.quotes.map((quote): CarriedQuote => {
      if (!quote.cut) return quote;
      const passage = quote.kind === "QUOTE" ? wholeIn(found, quote) : undefined;
      if (passage !== undefined) return Object.freeze({ ...quote, quote: passage.quote, cut: false });
      const example = wholeIn(foundExamples, quote);
      if (example === undefined) return quote;
      if (quote.kind === "QUOTE") {
        if (held.has(beginsAt(quote))) return quote;
        if (room <= 0) return Object.freeze({ ...quote, kind: "PART" as const });
        held.add(beginsAt(quote));
        room -= 1;
      }
      return Object.freeze({ ...quote, kind: "EXAMPLE" as const, quote: example.quote, cut: false });
    });
    // An example not found whole again is no example any more: its beginning stays under its label as an ordinary quote, so what cites it
    // still names its page, and the page says that its example was not kept. Nobody who argues is shown that beginning (`example_part`).
    const isExample = (quote: CarriedQuote): boolean => quote.kind === "EXAMPLE" && !quote.cut;
    // What the readers marked on a page they read again and the path does not keep marks that page too, by the rule of a first reading
    // (`packExamplesOf`): one past the size, one found whole that no quote kept here holds, or a copy that could not be used where the page keeps no example.
    const unkept = new Set(markedPages.filter(({ pageId, whole, lost: pastSize, unused }) => {
      for (const { code, readers } of unused) log(code, { runId, path: index, pageId, readers });
      const here = quotes.filter((quote) => quote.pageId === pageId && quote.kind !== "PART" && !quote.cut);
      const isKept = ({ quote }: Readonly<{ quote: string }>): boolean => here.some((kept) => onOneLine(kept.quote).includes(onOneLine(quote)));
      return pastSize || !whole.every(isKept) || unused.length > 0 && !here.some(isExample);
    }).map(({ pageId }) => pageId));
    const examples = [...new Set([...quotes.filter((quote) => quote.kind !== "QUOTE").map((quote) => quote.pageId), ...unkept])].map((pageId): WebPackExamplePage => {
      const here = quotes.filter((quote) => quote.kind !== "QUOTE" && quote.pageId === pageId);
      return Object.freeze({ pageId, lost: unkept.has(pageId) || here.some((quote) => !isExample(quote)), examples: Object.freeze(here.filter(isExample)
        .map((quote) => Object.freeze({ quote: quote.quote, foundBy: quote.foundBy, label: quote.label }))) });
    });
    const lost = examples.filter((page) => page.lost).length;
    if (lost > 0) log("WEB_RESUME_EXAMPLE_LOST", { runId, path: index, pages: lost });
    // The marks of examples never kept stood only in the pack that is gone, and a stop in the middle of writing the quotes leaves no trace of
    // an example not yet written: nothing says now which pages had one (a page read again just now says so itself, above). DECIDED (24 December):
    // this line is enough. No row is kept that would outlive the pack for it, so in these two cases a person is not told that an example was lost.
    // The same holds for the beginning of an example past the most a path keeps, shown as a `PART`: a copy that stops between writing its quotes and
    // its pack leaves that beginning as an ordinary quote with no mark, and the next copy argues from it as from any other.
    if (group.readers?.wanted !== undefined) log("WEB_RESUME_EXAMPLE_MARKS_GONE", { runId, path: index });
    log("WEB_RESUME_READING_CARRIED", { runId, path: index, top: carried.keptTop.length, quotes: quotes.length,
      cut: recover.length, recovered: quotes.filter((quote, at) => carried.quotes[at]!.cut && !quote.cut).length });
    const stored = await storePack(context, { keptTop: carried.keptTop, pageOf: (pageId) => carried.pageOf.get(pageId)!, noteOf: carried.noteOf,
      quotes: quotes.filter((quote) => !isExample(quote)).map((quote) => quote.kind === "QUOTE" ? quote : { ...quote, part: true as const }),
      examples, leads: carried.leads, leadsLeftOut: 0 });
    return outcome(null, stored.packId === null ? [] : carried.keptTop, stored.packId, stored.labels, carried.pageIds);
  }
  // Task 23b: a path that is being argued and holds neither pack nor quotes argued without sources, and gets none halfway.
  if (group.argued === true || pages.length === 0) return outcome(null);
  if (context.readersOne.length === 0) {
    // Nobody can read the pages: the path goes on without them, and the page says it was not looked up (its pages have no reading).
    log("WEB_READER_ONE_NO_SEAT", { runId, path: index, pages: pages.length });
    return outcome("WEB_READER_ONE_NO_SEAT");
  }

  // Reader 1 and its pick (a reused page is not read again: its reading joins the pick as it was given). A reading call asks
  // its output room (web-reader-all.ts `readerOneRoundRoom`), never less than the run's own bound; the pick keeps the bound.
  // A call reader 1 cannot answer goes to its backup (`askReadersOne`).
  const readerOne = context.readersOne[0]!;
  const readerOneCall: ReaderOneCall = async (request) => {
    const asked = await askReadersOne({ readers: context.readersOne, stops, moneyStop: (error) => input.stopsHere?.(error) === true, log,
      detail: { runId, path: index, callSiteKey: request.callSiteKey } }, (member, backup) => member.provider.call({ ...call,
      callSiteKey: request.callSiteKey, providerRef: member.providerRef, ...(backup ? { attemptScope: "actor" as const } : {}),
      bound: withOutputRoom(call.bound, request.outputRoom),
      packet: request.packet, vendorPacketOf: fromStore ?? request.vendorPacketOf,
      sentInputTokensBelow: WEB_READER_ONE_LIMITS.callInputTokensBelow, classifyContent: request.classifyContent, ...replyRecord }));
    if (asked?.kind === "ANSWERED") {
      return { kind: "ANSWERED", content: asked.value.content, maker: asked.value.maker, rawArtifactRef: asked.value.rawArtifactRef };
    }
    // A reply cut off at its output room: reader 1 keeps its whole entries and sends the rest again.
    return asked !== null && cutOffError(asked.error)
      ? { kind: "UNAVAILABLE", cutOff: { maker: asked.member.maker, rawArtifactRef: asked.error.lastRawArtifactRef } }
      : { kind: "UNAVAILABLE" };
  };
  const asReaderPage = (page: StepPage): ReaderOnePage => Object.freeze({ pageId: page.pageId, title: page.title ?? page.site,
    site: page.site, date: page.date, text: page.text, textDigest: page.textDigest });
  const readerOneReserve = webReaderOneCallsReserved(input);
  const read = await readAllPages({ answerIndex: index, question: input.question, answer: group.answer,
    ...readerAskOf(group, "readAll"),
    siteLanguage: input.siteLanguage.name, topCount: WEB_TOP_COUNT_BY_MODE[input.mode], pages: pages.map(asReaderPage), call: readerOneCall,
    callsMax: Math.max(0, readerOneReserve - readerOneChoices),
    ...(known.size === 0 ? {} : { known: new Map([...known].map(([pageId, page]) => [pageId, Object.freeze({ grade: page.grade,
      adds: page.line, note: page.note, extracts: reusedReaderOneExtracts(page), maker: page.readerOneMaker })])) }) });
  // Task 91k: follow-ups never pass the reserve, so only a first round larger than it can; one line, never a stop. The pick
  // is its own call, counted apart (`pickCalls`), never against reader 1's reserve; the page choice is one of reader 1's.
  const readerOneSent = read.calls.filter((entry) => entry.callSiteKey !== webPickCallSiteKey(index)).length + readerOneChoices;
  if (readerOneSent > readerOneReserve) {
    log("WEB_READER_ONE_PAST_RESERVE", { runId, path: index, calls: readerOneSent, reserved: readerOneReserve });
  }
  // A reader asked for complete examples that left the member out did not say whether the page has one: counted, never a stop.
  if (read.examplesNotGiven > 0) log("WEB_READER_ONE_EXAMPLES_MISSING", { runId, path: index, pages: read.examplesNotGiven });
  const pageOf = new Map(pages.map((page) => [page.pageId, page]));

  // Readers 2 and 3 on the top pages they have not read in the investigation; a reused top page they read is carried.
  const carriedTop = new Set(read.top.filter((pageId) => (known.get(pageId)?.topReadings.length ?? 0) > 0));
  const toRead = read.top.filter((pageId) => !carriedTop.has(pageId));
  const readOf = new Map(read.pages.filter((page): page is ReaderOnePageRead => page.outcome === "READ").map((page) => [page.pageId, page]));
  const top: WebTopReadersResult = await runWebTopReaders({
    pathIndex: index, mode: input.mode, question: input.question, answer: group.answer, ...topAsk,
    pages: toRead.map((pageId) => { const page = pageOf.get(pageId)!; return Object.freeze({ pageId, title: page.title ?? page.site,
      site: page.site, date: page.date, text: page.text, textDigest: page.textDigest }); }),
    readerOne: toRead.flatMap((pageId) => { const got = readOf.get(pageId); return got === undefined ? []
      : [{ pageId, grade: got.grade, extracts: got.extracts.map((extract) => extract.text) }]; }),
    readerOneMaker: readerOne.maker,
    // A page reader 1's backup read: no reader 2 or 3 of the backup's company either (0132 keeps one reading per company and page).
    otherReaderOneMakers: [...new Set(toRead.flatMap((pageId) => { const got = readOf.get(pageId); return got === undefined ? [] : [got.maker]; }))]
      .filter((maker) => !sameMakerName(maker, readerOne.maker)),
    candidates: context.topMembers.map((member) => Object.freeze({ maker: member.maker, providerRef: member.providerRef })),
    verbatim: (pageText, extract) => findVerbatim(pageText, extract) !== null,
    call: topCall,
    ...(input.openReplayStep === undefined ? {} : { openReplayStep: (members) => input.openReplayStep!(members, input.contractHash) })
  });

  // The readings: reader 1 for every page it read now (its one line, in the site's language; a reused page's was kept
  // with it), readers 2 and 3 for the top pages they read now, and the carried readings of the reused top pages.
  const readings = [
    ...read.pages.filter((page) => !known.has(page.pageId)).map((page) => ({ pageId: page.pageId, reader: 1 as const,
      maker: webMakerSlug(page.outcome === "READ" ? page.maker : readerOne.maker), outcome: page.outcome === "READ" ? "READ" as const : "FAILED" as const,
      grade: page.outcome === "READ" ? page.grade : null,
      line: page.outcome === "READ" ? { line: page.adds, language: input.siteLanguage.code,
        ...(page.note === null ? {} : { note: page.note }) } as object : null })),
    ...top.readings.map((reading) => ({ pageId: reading.pageId, reader: reading.reader, maker: webMakerSlug(reading.maker),
      outcome: reading.outcome, grade: reading.grade,
      line: reading.outcome === "READ" ? { leads: top.leads.filter((lead) => lead.from.includes(reading.reader)).map((lead) => lead.text) } as object : null })),
    ...read.top.filter((pageId) => carriedTop.has(pageId)).flatMap((pageId) => known.get(pageId)!.topReadings.map((reading) => ({
      pageId, reader: reading.reader, maker: reading.maker, outcome: reading.outcome, grade: reading.grade,
      line: reading.outcome === "READ" ? CARRIED_TOP_LINE as object : null })))
  ];
  let leadsLeftOut = 0;
  for (const reading of readings) {
    const readingId = webStepRowId(runId, "reading", reading.pageId, String(reading.reader));
    let line: WebSealed | null = null;
    if (reading.line !== null) {
      // Readers 2 and 3's leads are cut to the reading's room, the later ones first; any other line is sealed as it is.
      const leads = (reading.line as { leads?: unknown }).leads;
      const fitted = Array.isArray(leads) && Object.keys(reading.line).length === 1
        ? sealedWithinRoom(leads, WEB_STORED_ROW_ROOM.reading, (kept) => cipher.seal(WEB_EVIDENCE_CARRIERS.reading, readingId, { leads: kept }))
        : null;
      if (fitted !== null && Array.isArray(leads)) leadsLeftOut += leads.length - fitted.kept;
      line = fitted?.sealed ?? cipher.seal(WEB_EVIDENCE_CARRIERS.reading, readingId, reading.line);
    }
    const answer = await store.recordReading({ runId, readingId, pageId: reading.pageId, reader: reading.reader, maker: reading.maker,
      settingsVersion: input.settingsVersion ?? null,
      outcome: reading.outcome, grade: reading.grade, line });
    // Two readers of one company on a page is refused by 0132; the reading is left out, the group goes on.
    if (answer === "SAME_MAKER") { log("WEB_READING_SAME_MAKER", { runId, path: index, reader: reading.reader }); continue; }
    written(answer);
  }

  // A top page both readers 2 and 3 graded 0 (now, or when a reused page was read in the investigation) is left out: reader 1
  // alone chose it, and two other companies found nothing in it for this question. Its readings stay on record.
  const offSubject = new Set([...top.offSubject,
    ...read.top.filter((pageId) => carriedTop.has(pageId) && bothGradedZero(known.get(pageId)!.topReadings))]);
  const keptTop = read.top.filter((pageId) => !offSubject.has(pageId));
  if (offSubject.size > 0) log("WEB_TOP_PAGES_OFF_SUBJECT", { runId, path: index, left: offSubject.size, kept: keptTop.length });
  const missing = read.calls.some((entry) => entry.outcome === "UNAVAILABLE") ? "WEB_READER_CALL_UNAVAILABLE"
    : top.readers.some((reader) => reader.outcome === "FAILED") ? "WEB_TOP_READER_FAILED" : firstFailure;
  // The path's complete examples (stage 2, Task 28), of its top pages and of every other page read now.
  const examples = packExamplesOf({ runId, path: index, keptTop, readerOne: read.pages, topReadings: top.readings,
    textOf: (pageId) => pageOf.get(pageId)!.text, log });
  // No page left: the path keeps no pack, as a search that found nothing, and its debate argues from what the AIs know. With no top page
  // but a page that holds a complete example, the pack holds that page alone, and no pick is recorded.
  if (keptTop.length === 0 && examples.length === 0) return outcome(missing);

  // The checked extracts of the top pages (merged across readers), in top order, labelled S<path>-<n>. A carried page's
  // extracts are checked again on the text the group holds (one fetched again may have changed since).
  const freshOf = new Map<string, WebTopReadersResult["extracts"][number][]>();
  for (const extract of top.extracts) freshOf.set(extract.pageId, [...(freshOf.get(extract.pageId) ?? []), extract]);
  const merged = keptTop.flatMap((pageId) => carriedTop.has(pageId)
    ? known.get(pageId)!.extracts.filter((extract) => findVerbatim(pageOf.get(pageId)!.text, extract.quote) !== null)
      .map((extract) => Object.freeze({ pageId, quote: extract.quote, foundBy: extract.foundBy }))
    : freshOf.get(pageId) ?? []);
  const stored = await storePack(context, { keptTop, pageOf: (pageId) => pageOf.get(pageId)!, noteOf: (pageId) => readOf.get(pageId)?.note ?? null,
    quotes: merged, examples, leads: top.leads.map((lead) => lead.text), leadsLeftOut });
  return stored.packId === null ? outcome(missing) : outcome(missing, keptTop, stored.packId, stored.labels);
}

/** One page of a path that holds complete examples of what the person asked for (stage 2, Task 28), as its pack keeps them. */
export type WebPackExamplePage = Readonly<{
  pageId: string;
  /** The ones kept: whole, in the PAGE's own words, each with its readers (and its stored label, on a path carried from its rows). */
  examples: readonly Readonly<{ quote: string; foundBy: readonly (1 | 2 | 3)[]; label?: string }>[];
  /** One was found on the page and not kept (too long, or the path had its number already), or a copy could not be used and the page keeps none. */
  lost: boolean;
}>;

type Reader = 1 | 2 | 3;
/** What the readers copied from one page as complete examples: each copy, and who made it. */
type ExampleCopies = ReadonlyMap<string, ReadonlySet<Reader>>;

/** A page's copies: reader 1's first, then readers 2 and 3's. */
function copiesOfPage(pageId: string, topReadings: readonly Pick<WebTopReading, "pageId" | "reader" | "examples">[], readerOne: readonly string[] = []): ExampleCopies {
  const copies = new Map<string, Set<Reader>>();
  const copied = (reader: Reader, texts: readonly string[]): void => {
    for (const copy of texts) copies.set(copy, (copies.get(copy) ?? new Set<Reader>()).add(reader));
  };
  copied(1, readerOne);
  for (const reading of topReadings.filter((one) => one.pageId === pageId).sort((a, b) => a.reader - b.reader)) copied(reading.reader, reading.examples);
  return copies;
}

/** One page's complete examples in its own words (`whole`, in the order they were copied), whether one was found and not kept, and the copies not used. */
type PageExamples = Readonly<{
  whole: readonly Readonly<{ quote: string; foundBy: readonly Reader[] }>[];
  lost: boolean;
  unused: readonly Readonly<{ code: "EXAMPLE_NOT_ON_PAGE" | "EXAMPLE_HOLDS_HIDDEN_SIGN"; readers: readonly Reader[] }>[];
}>;

/**
 * Each copy is looked for on the page, read once. The same passage copied by several readers is one example; copies that overlap (one with the
 * heading, one with the closing notes) are one too, from where the first begins to where the last ends; and one that lies inside a longer one
 * is part of it. Two that overlap and are together past the limit: the longer is kept, and the page has lost one.
 */
function examplesOfPage(pageText: string, copies: ExampleCopies): PageExamples {
  type Span = Readonly<{ start: number; end: number; readers: ReadonlySet<Reader>; order: number }>;
  const page = examplePage(pageText);
  const bytesOf = (start: number, end: number): number => Buffer.byteLength(pageText.slice(start, end), "utf8");
  const spans = new Map<string, Span>();
  const unused: PageExamples["unused"][number][] = [];
  let lost = false;
  for (const [copy, readers] of copies) {
    const place = page.place(copy);
    if (place.kind === "FOUND") {
      const key = `${String(place.start)}-${String(place.end)}`;
      const same = spans.get(key);
      spans.set(key, { start: place.start, end: place.end, readers: new Set([...(same?.readers ?? []), ...readers]), order: same?.order ?? spans.size });
    } else if (place.why === "TOO_LONG") lost = true;
    else unused.push(Object.freeze({ code: place.why === "HIDDEN_SIGN" ? "EXAMPLE_HOLDS_HIDDEN_SIGN" as const : "EXAMPLE_NOT_ON_PAGE" as const, readers: Object.freeze([...readers]) }));
  }
  const joined: Span[] = [];
  for (const span of [...spans.values()].sort((a, b) => a.start - b.start || b.end - a.end)) {
    const last = joined.at(-1);
    if (last === undefined || span.start >= last.end) joined.push(span);
    else if (span.end > last.end) {
      const together = bytesOf(last.start, span.end) <= EXAMPLE_LIMITS.maxBytes;
      lost ||= !together;
      joined[joined.length - 1] = together
        ? { start: last.start, end: span.end, readers: new Set([...last.readers, ...span.readers]), order: Math.min(last.order, span.order) }
        : bytesOf(span.start, span.end) > bytesOf(last.start, last.end) ? span : last;
    }
  }
  const found = joined.sort((a, b) => a.order - b.order).map((span) => Object.freeze({ quote: pageText.slice(span.start, span.end),
    foundBy: Object.freeze([...span.readers].sort((a, b) => a - b)) }));
  // The page may hold a part of a longer one at another place too: that same example. One that only looks so (`500 g` in `1'500 g`) is another.
  const whole = found.filter(({ quote }) => !found.some((other) => other.quote !== quote && other.quote.includes(quote)
    && examplePage(other.quote).find(quote).kind === "FOUND"));
  return Object.freeze({ whole: Object.freeze(whole), lost, unused: Object.freeze(unused) });
}

/**
 * THE PATH'S COMPLETE EXAMPLES (stage 2, Task 28), chosen from what the page readers copied: the path's kept top pages in their order, then
 * its other read pages by reader 1's grade, the search order between equals. Each copy is looked for on its own page, and what is
 * kept is the page's own words there (`examplesOfPage`). The path keeps the first EXAMPLE_LIMITS.perPath; a page with one more, or one too
 * long, says so (`lost`). A copy its page does not hold, or one whose words hold a hidden sign, is logged by its code (ids only) and shown
 * nowhere; a page that keeps no example beside it has lost one (24 December), for its example was not taken in whole. Where another copy of
 * the page is kept, a bad one says nothing. A page none of this touches is not listed.
 * A reading reused from the investigation carries no example (web-reader-all.ts), so a dig keeps only those of the pages it read itself.
 */
export function packExamplesOf(input: Readonly<{
  runId: string;
  path: number;
  keptTop: readonly string[];
  readerOne: readonly ReaderOnePageResult[];
  topReadings: readonly Pick<WebTopReading, "pageId" | "reader" | "examples">[];
  textOf: (pageId: string) => string;
  log: (event: string, detail: Readonly<Record<string, unknown>>) => void;
}>): readonly WebPackExamplePage[] {
  const read = new Map(input.readerOne.filter((page): page is ReaderOnePageRead => page.outcome === "READ").map((page) => [page.pageId, page]));
  const others = [...read.values()].filter((page) => !input.keptTop.includes(page.pageId)).sort((a, b) => b.grade - a.grade).map((page) => page.pageId);
  let room: number = EXAMPLE_LIMITS.perPath;
  return Object.freeze([...input.keptTop, ...others].flatMap((pageId): WebPackExamplePage[] => {
    const copies = copiesOfPage(pageId, input.topReadings, read.get(pageId)?.examples ?? []);
    if (copies.size === 0) return [];
    const { whole, lost: pastSize, unused } = examplesOfPage(input.textOf(pageId), copies);
    for (const { code, readers } of unused) input.log(code, { runId: input.runId, path: input.path, pageId, readers });
    const kept = whole.slice(0, room);
    room -= kept.length;
    const lost = pastSize || kept.length < whole.length || unused.length > 0 && kept.length === 0;
    return kept.length === 0 && !lost ? [] : [Object.freeze({ pageId, lost, examples: Object.freeze(kept) })];
  }));
}

/** What `storePack` needs of its path's group: the run, the path, the store under the run's key, and the log. */
type PackContext = Readonly<{
  input: Pick<WebStepInput, "runId">; group: Pick<StepGroup, "index" | "pathRef">; ports: Omit<WebStepPorts, "close">; log: GroupContext["log"];
}>;

/**
 * The path's quotes, picks and pack, written. Each quote is sealed for its own row, under its stored label when it has one (a carried
 * path) or the next label (S<path>-<n>) over the ones kept; one past a quote's room is left out, so a pack with no such quote is
 * labelled exactly as before. The pack keeps the quotes that fit its room, in order, and leaves out the ones past it; with not even
 * none fitting, the later leads go. Only the quotes the pack keeps are written as rows, each with its shown quote (kept as it was
 * where one is stored). Counts are logged. No pack id when not even an empty pack fits.
 * Stage 2, Task 28: the path's complete examples (`examples`, best page first) go before the other quotes, whole and marked: in the pack, in
 * the extract's own content and in its shown quote. An ordinary quote inside a kept example stays: `webPackShown` passes over it only where
 * that example is really shown, so a path whose example has no room there still reads its facts. A page of an example
 * that is not a top page joins the pack after them, and only the pack: the recorded picks stay the top pages (0132 takes one to five; a path
 * with none records none). A page whose example is not kept, for whatever reason, is marked `example_lost`; one that joined and holds nothing
 * else goes without its note, which no AI would read. A `part` is the beginning of an example a sweep cut and no reader found again: an
 * ordinary quote in its row, and marked in the pack, so that those who argue are not shown it. Without examples, every row is today's, byte
 * for byte.
 */
export async function storePack(context: PackContext, args: Readonly<{
  keptTop: readonly string[];
  pageOf: (pageId: string) => Readonly<{ title: string | null; site: string; url: string; date: string | null; readDepth: string }>;
  noteOf: (pageId: string) => string | null;
  quotes: readonly Readonly<{ pageId: string; quote: string; foundBy: readonly (1 | 2 | 3)[]; label?: string; part?: true }>[];
  examples?: readonly WebPackExamplePage[];
  leads: readonly string[];
  leadsLeftOut: number;
}>): Promise<Readonly<{ packId: string | null; labels: readonly string[] }>> {
  const { group, log } = context;
  const { store, cipher, retention } = context.ports;
  const runId = context.input.runId;
  const index = group.index;
  const examplePages = args.examples ?? [];
  let quotesLeftOut = 0;
  const sealedExtracts: Array<Readonly<{ pageId: string; quote: string; foundBy: readonly (1 | 2 | 3)[]; label: string; extractId: string; sealed: WebSealed;
    example: boolean; part: boolean }>> = [];
  const quotes = [
    ...examplePages.flatMap((page) => page.examples.map((example) => ({ ...example, pageId: page.pageId, example: true, part: false }))),
    ...args.quotes.map((quote) => ({ ...quote, example: false, part: quote.part === true }))
  ];
  const marked = (example: boolean): Readonly<{ example?: true }> => example ? { example: true } : {};
  for (const extract of quotes) {
    if (sealedExtracts.length >= WEB_PACK_EXTRACTS_MAX) break;
    const label = extract.label ?? `S${String(index + 1)}-${String(sealedExtracts.length + 1)}`;
    const extractId = webStepRowId(runId, "extract", label);
    const sealed = cipher.seal(WEB_EVIDENCE_CARRIERS.extract, extractId, { quote: extract.quote, ...marked(extract.example) });
    if (webStoredRowBytes(sealed) > WEB_STORED_ROW_ROOM.extract) { quotesLeftOut += 1; continue; }
    sealedExtracts.push(Object.freeze({ pageId: extract.pageId, quote: extract.quote, foundBy: extract.foundBy, label, extractId, sealed,
      example: extract.example, part: extract.part }));
  }
  // The pack the arguing calls read (W4-1): the top pages and their checked extracts, and the readers' leads.
  const packId = webStepRowId(runId, "pack", group.pathRef);
  const packPages = [...args.keptTop, ...examplePages.map((page) => page.pageId).filter((pageId) => !args.keptTop.includes(pageId))];
  const exampleLost = (pageId: string, kept: readonly (typeof sealedExtracts)[number][]): boolean => examplePages.some((page) => page.pageId === pageId
    && (page.lost || page.examples.some((example) => !kept.some((one) => one.example && one.pageId === pageId && one.quote === example.quote))));
  const packOf = (kept: readonly (typeof sealedExtracts)[number][], leads: readonly string[]): WebSealed => cipher.seal(WEB_EVIDENCE_CARRIERS.pack, packId, {
    path_ref: group.pathRef,
    pages: packPages.map((pageId, rank) => { const page = args.pageOf(pageId); return { page_id: pageId, rank: rank + 1,
      title: page.title, site: page.site, url: page.url, date: page.date, read_depth: page.readDepth,
      // Decision 8: reader 1's note, for every AI that reads this pack or an extract of it.
      note: args.keptTop.includes(pageId) || kept.some((extract) => extract.pageId === pageId) ? args.noteOf(pageId) : null, ...(exampleLost(pageId, kept) ? { example_lost: true } : {}) }; }),
    extracts: kept.map((extract) => ({ label: extract.label, page_id: extract.pageId, quote: extract.quote, found_by: extract.foundBy,
      ...marked(extract.example), ...(extract.part ? { example_part: true } : {}) })),
    leads
  });
  const byQuotes = sealedWithinRoom(sealedExtracts, WEB_STORED_ROW_ROOM.pack, (kept) => packOf(kept, args.leads));
  const byLeads = byQuotes !== null ? null : sealedWithinRoom(args.leads, WEB_STORED_ROW_ROOM.pack, (kept) => packOf([], kept));
  const packQuotesLeftOut = byQuotes !== null ? sealedExtracts.length - byQuotes.kept : byLeads !== null ? sealedExtracts.length : 0;
  const packLeadsLeftOut = byLeads === null ? 0 : args.leads.length - byLeads.kept;
  if (quotesLeftOut + packQuotesLeftOut + packLeadsLeftOut + args.leadsLeftOut > 0) {
    log("WEB_STORED_ROOM_CUT", { runId, path: index, quotes: quotesLeftOut, packQuotes: packQuotesLeftOut, packLeads: packLeadsLeftOut,
      readingLeads: args.leadsLeftOut });
  }
  const pack = byQuotes?.sealed ?? byLeads?.sealed ?? null;
  const extracts = sealedExtracts.slice(0, byQuotes?.kept ?? 0);
  for (const extract of extracts) {
    written(await store.recordExtract({ runId, extractId: extract.extractId, pageId: extract.pageId, label: extract.label,
      foundBy: extract.foundBy, quote: extract.sealed }));
    // R22 (0139): the 120-character quote people and every later AI read, kept apart: it outlives the passage.
    if (retention !== undefined) {
      written(await retention.recordShownQuote(runId, extract.extractId, cipher.seal(WEB_SHOWN_QUOTE_CARRIER, extract.extractId,
        { quote: cutQuoteAtWordEdge(extract.quote), ...marked(extract.example) })));
    }
  }
  if (args.keptTop.length > 0) written(await store.recordPicks(runId, group.pathRef, args.keptTop));
  // Not even an empty pack fits (its pages and notes alone are past the room): the path goes on without one, as before, with its line.
  // DECIDED (24 December): this line is enough here too. The mark of a lost example stands in the pack, and there is none; no other row is kept
  // for it, so in this case a person is not told that an example was lost.
  if (pack === null) {
    log("WEB_PACK_OVER_ROOM", { runId, path: index, pages: packPages.length });
    return Object.freeze({ packId: null, labels: Object.freeze([]) });
  }
  const labels = extracts.map((extract) => extract.label);
  written(await store.recordPack({ runId, packId, pathRef: group.pathRef, extractLabels: labels, pack }));
  return Object.freeze({ packId, labels: Object.freeze(labels) });
}

/** A page this run already kept, as 0132's reader gives it back. */
type KeptPage = WebEvidenceRead["pages"][number];

/** One quote of a carried path: its stored label, page and finders, the words the AIs are given, and the shown quote kept for it. */
type CarriedQuote = Readonly<{ label: string; pageId: string; quote: string; foundBy: readonly (1 | 2 | 3)[]; shown: string;
  /** Stage 2, Task 28: EXAMPLE, a complete example; PART, the beginning of one an earlier copy could no longer find whole; else a QUOTE. */
  kind: "QUOTE" | "EXAMPLE" | "PART";
  /** The shown quote is cut and no whole quote is stored: `quote` is its first 120 characters until readers find it whole again. */
  cut: boolean }>;
type CarriedReading = Readonly<{
  keptTop: readonly string[];
  /** Every page the path kept, in reading order, whether or not its text came back. */
  pageIds: readonly string[];
  pageOf: ReadonlyMap<string, Readonly<{ title: string | null; site: string; url: string; date: string | null; readDepth: string }>>;
  noteOf: (pageId: string) => string | null;
  gradeOf: (pageId: string) => 0 | 1 | 2 | 3;
  /** The companies (0132's maker words) that read the pages as reader 1: readers 2 and 3 are never of them. */
  readerOneMakerSlugs: ReadonlySet<string>;
  leads: readonly string[];
  quotes: readonly CarriedQuote[];
}>;
/**
 * The pages of a carried path that readers 2 and 3 are asked to read again for a quote a sweep cut: its top pages first, in their order, then
 * the other pages that hold a complete example. They read WEB_TOP_COUNT_BY_MODE pages at most, so an example takes no top page's place.
 */
const pagesToReadAgain = (carried: CarriedReading): readonly string[] => {
  const cut = new Set(carried.quotes.filter((quote) => quote.cut).map((quote) => quote.pageId));
  return [...carried.keptTop.filter((pageId) => cut.has(pageId)), ...[...cut].filter((pageId) => !carried.keptTop.includes(pageId))];
};
const CUT_MARK_AT_END = /\u2026$/u;
const isObject = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === "object" && value !== null && !Array.isArray(value);
const asGrade = (value: number | null): 0 | 1 | 2 | 3 => value === 0 || value === 1 || value === 2 || value === 3 ? value : 1;

/** Every page the path kept, in the order it read them (its searches' order, then each search's rank). */
function keptPageIdsInReadingOrder(keptPages: readonly KeptPage[], orderOf: ReadonlyMap<string, number>): readonly string[] {
  return Object.freeze([...keptPages].sort((a, b) => (orderOf.get(a.search_id) ?? 0) - (orderOf.get(b.search_id) ?? 0) || a.rank - b.rank)
    .map((page) => page.page_id));
}

/**
 * A resumed path's stored pack, as it stands: its id, its top pages in rank order, its labels and every page the path kept. A page that
 * stands in the pack for its example (no recorded pick, and a marked extract or the lost mark) is no top page. Read for a path some of
 * whose kept texts are gone, and for every one whose readers mark examples, so nothing is read, picked, quoted or written again and the AIs read the very pack an
 * earlier copy wrote. Null when the path has no stored pack, or its pack does not open (then the path goes on as before; logged
 * with a code).
 */
function packAsStored(context: GroupContext, keptPages: readonly KeptPage[], orderOf: ReadonlyMap<string, number>)
  : Readonly<{ packId: string; top: readonly string[]; labels: readonly string[]; pageIds: readonly string[] }> | null {
  const { input, ports, evidence, group, log, stops } = context;
  const pack = evidence.packs.find((row) => row.path_ref === group.pathRef);
  if (pack === undefined) return null;
  let opened: unknown;
  try {
    opened = ports.cipher.open(WEB_EVIDENCE_CARRIERS.pack, pack.pack_id, pack.content);
  } catch (error) {
    if (stops(error)) throw error;
    log("WEB_RESUME_PACK_UNREAD", { runId: input.runId, path: group.index, code: codeOf(error) });
    return null;
  }
  const pages = isObject(opened) && Array.isArray(opened.pages) ? opened.pages.filter(isObject) : null;
  if (pages === null || pages.some((page) => typeof page.page_id !== "string" || typeof page.rank !== "number")) {
    log("WEB_RESUME_PACK_UNREAD", { runId: input.runId, path: group.index, code: "WEB_PACK_SHAPE" });
    return null;
  }
  const picked = new Set(evidence.picks.filter((pick) => pick.path_ref === group.pathRef).map((pick) => pick.page_id));
  const holdExamples = new Set((isObject(opened) && Array.isArray(opened.extracts) ? opened.extracts.filter(isObject) : [])
    .filter((extract) => extract.example === true).map((extract) => extract.page_id));
  const top = pages.filter((page) => picked.has(page.page_id as string) || page.example_lost !== true && !holdExamples.has(page.page_id))
    .sort((a, b) => (a.rank as number) - (b.rank as number)).map((page) => page.page_id as string);
  return Object.freeze({ packId: pack.pack_id, top: Object.freeze(top), labels: Object.freeze([...pack.extract_labels]),
    pageIds: keptPageIdsInReadingOrder(keptPages, orderOf) });
}

/**
 * A resumed path whose reading reached its quotes before its pack was taken (its picks or its shown quotes are stored, its pack is
 * not), as it was read: its top pages (the stored picks; with none, the pages of its ordinary quotes, and of its complete examples those
 * readers 2 and 3 read and kept), the pages that stand there for a complete example (the sealed mark tells them), reader 1's notes and grades and
 * readers 2 and 3's leads from their stored readings, and each label with the page and finders it was shown with. A label's words
 * are its whole stored quote where the extract is still stored, else its shown quote without the cut mark (marked `cut` when it was
 * cut): never another reading's quote, so the page and the AIs read the same quote under the same label. Nothing is read or picked
 * again here, and nothing is written. Null for every other path (one never read so far, or one whose pack is stored), and when the
 * shown quotes cannot be read (then the path is read as before). Codes and counts only in its lines.
 */
async function carriedReading(context: GroupContext, keptPages: readonly KeptPage[], orderOf: ReadonlyMap<string, number>)
  : Promise<CarriedReading | null> {
  const { input, ports, evidence, group, log, stops } = context;
  const { cipher } = ports;
  const runId = input.runId;
  if (evidence.packs.some((pack) => pack.path_ref === group.pathRef)) return null;
  const retention = ports.retention;
  if (retention?.readShownQuotes === undefined) return null;
  const picks = evidence.picks.filter((pick) => pick.path_ref === group.pathRef).sort((a, b) => a.rank - b.rank).map((pick) => pick.page_id);
  let rows: Awaited<ReturnType<PostgresPassageRetentionRepository["readShownQuotes"]>>;
  try {
    rows = await retention.readShownQuotes(runId);
  } catch (error) {
    if (stops(error)) throw error;
    log("WEB_RESUME_SHOWN_QUOTES_UNREAD", { runId, path: group.index, code: codeOf(error) });
    return null;
  }
  const labelNo = (label: string): number => Number(label.slice(label.indexOf("-") + 1));
  const finders = (value: readonly number[]): readonly (1 | 2 | 3)[] =>
    Object.freeze(value.filter((reader): reader is 1 | 2 | 3 => reader === 1 || reader === 2 || reader === 3));
  const shown = (rows ?? []).filter((row) => row.path_ref === group.pathRef).flatMap((row) => {
    const opened = cipher.open(WEB_SHOWN_QUOTE_CARRIER, row.extract_id, row.content);
    return isObject(opened) && typeof opened.quote === "string"
      ? [Object.freeze({ label: row.label, pageId: row.page_id, foundBy: finders(row.found_by), shown: opened.quote, example: opened.example === true })] : [];
  }).sort((a, b) => labelNo(a.label) - labelNo(b.label));
  // A whole quote still stored (a pack lost while its quotes stayed) is used whole.
  const whole = new Map(evidence.extracts.filter((extract) => extract.path_ref === group.pathRef).flatMap((extract) => {
    const opened = cipher.open(WEB_EVIDENCE_CARRIERS.extract, extract.extract_id, extract.content);
    return isObject(opened) && typeof opened.quote === "string"
      ? [[extract.label, Object.freeze({ label: extract.label, pageId: extract.page_id, foundBy: finders(extract.found_by), quote: opened.quote,
        example: opened.example === true })] as const]
      : [];
  }));
  if (picks.length === 0 && shown.length === 0 && whole.size === 0) return null;
  const labelled: CarriedQuote[] = shown.length > 0
    ? shown.map(({ example, ...row }) => { const kept = whole.get(row.label);
      return Object.freeze({ ...row, quote: kept?.quote ?? row.shown.replace(CUT_MARK_AT_END, ""), cut: kept === undefined && CUT_MARK_AT_END.test(row.shown),
        // Shown as an example, and stored as an ordinary quote: the beginning of one that an earlier copy lost. The other way round, a quote an
        // earlier copy found again as an example: its short quote, written before, never got the mark.
        kind: kept?.example ?? example ? "EXAMPLE" as const : example ? "PART" as const : "QUOTE" as const }); })
    : [...whole.values()].sort((a, b) => labelNo(a.label) - labelNo(b.label))
      .map(({ example, ...row }) => Object.freeze({ ...row, shown: cutQuoteAtWordEdge(row.quote), cut: false, kind: example ? "EXAMPLE" as const : "QUOTE" as const }));
  const pageOf = new Map(keptPages.flatMap((page) => {
    const about = aboutOf(cipher.open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content));
    return about === null ? [] : [[page.page_id, Object.freeze({ ...about, readDepth: page.read_depth })] as const];
  }));
  /** Readers 2 and 3 are asked on the top pages alone: a page either read is one, unless both found nothing in it. */
  const readAsTop = (pageId: string): boolean => {
    const readings = evidence.readings.filter((reading) => reading.page_id === pageId && reading.reader !== 1 && reading.outcome === "READ");
    return readings.length > 0 && !bothGradedZero(readings);
  };
  const pagesOf = (rows: readonly CarriedQuote[]): readonly string[] => rows.map((quote) => quote.pageId);
  const forExample = labelled.filter((quote) => quote.kind !== "QUOTE" && pageOf.has(quote.pageId));
  const keptTop = (picks.length > 0 ? picks : [...new Set([...pagesOf(labelled.filter((quote) => quote.kind === "QUOTE")), ...pagesOf(forExample).filter(readAsTop)])])
    .filter((pageId) => pageOf.has(pageId));
  const quotes = labelled.filter((quote) => quote.kind === "QUOTE" ? keptTop.includes(quote.pageId) : pageOf.has(quote.pageId));
  const listed = new Set([...keptTop, ...pagesOf(forExample)]);
  const readingsOf = (readBy: (reader: number) => boolean, onPage: (pageId: string) => boolean) => evidence.readings.filter((reading) => readBy(reading.reader)
    && reading.outcome === "READ" && reading.content !== null && onPage(reading.page_id));
  const lineOf = (reading: (typeof evidence.readings)[number]): Readonly<Record<string, unknown>> | null => {
    const opened = cipher.open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content!);
    return isObject(opened) ? opened : null;
  };
  const notes = new Map<string, string>();
  const grades = new Map<string, 0 | 1 | 2 | 3>();
  for (const reading of readingsOf((reader) => reader === 1, (pageId) => listed.has(pageId))) {
    const line = lineOf(reading);
    if (typeof line?.note === "string") notes.set(reading.page_id, line.note);
    grades.set(reading.page_id, asGrade(reading.grade));
  }
  // Readers 2 and 3's leads, each once: reader 2's first, then reader 3's, each in the order its readings are stored. Each reading holds all
  // of its reader's, so with no top page kept any page of the path they read gives them.
  const leads: string[] = [];
  for (const reading of readingsOf((reader) => reader === 2 || reader === 3, (pageId) => keptTop.length > 0 ? keptTop.includes(pageId) : pageOf.has(pageId)).sort((a, b) => a.reader - b.reader)) {
    const found = lineOf(reading)?.leads;
    if (!Array.isArray(found)) continue;
    for (const lead of found) if (typeof lead === "string" && !leads.includes(lead)) leads.push(lead);
  }
  const pageIds = keptPageIdsInReadingOrder(keptPages, orderOf);
  if (quotes.length < labelled.length) log("WEB_RESUME_QUOTES_OFF_TOP", { runId, path: group.index, left: labelled.length - quotes.length });
  return Object.freeze({
    keptTop: Object.freeze(keptTop), pageIds: Object.freeze(pageIds), pageOf,
    noteOf: (pageId: string) => notes.get(pageId) ?? null,
    gradeOf: (pageId: string) => grades.get(pageId) ?? 1,
    readerOneMakerSlugs: new Set(evidence.readings.filter((reading) => reading.reader === 1).map((reading) => reading.maker)),
    leads: Object.freeze(leads), quotes: Object.freeze(quotes)
  });
}

/**
 * The texts of pages this run already kept whose texts are gone (our passage sweep took them from a debate that failed, or 0133's sweep
 * after 30 idle days), fetched again for a resumed copy, so it reads the same pages the debate read before. A page's text comes back only
 * with a search's answer: each search that found such a page is sent again with its own words and settings (its row stays as it is, and
 * no new page is taken from the answer), and each page is matched to the answer by its address. The search's charge is the site's
 * (`waiveSiteSearches`), and nothing is said on the person's page. A page the search no longer finds is left out, and the path goes on
 * with what can be read; a page whose text changed since is read as it is now (its reference names the new text). Each text comes back
 * with its keyed digest, and is held in memory only. Logs codes, ids and counts. Throws only what `stops` names.
 */
async function fetchKeptTextsAgain(context: GroupContext, gone: readonly KeptPage[])
  : Promise<ReadonlyMap<string, Readonly<{ text: string; textDigest: Buffer }>>> {
  const { input, ports, group, log, stops } = context;
  const { cipher } = ports;
  const runId = input.runId;
  const fetched = new Map<string, Readonly<{ text: string; textDigest: Buffer }>>();
  const searchOf = new Map(group.searches.map((search) => [searchIdOf(runId, search), search] as const));
  const bySearch = new Map<string, KeptPage[]>();
  for (const page of gone) bySearch.set(page.search_id, [...(bySearch.get(page.search_id) ?? []), page]);
  let sent = 0;
  let changed = 0;
  const codes = new Set<string>();
  /** One search sent again with its own words and settings, at the site's cost: admitted site-paid, charged under its own attempt, waived. */
  const sendAgain = async (search: StepSearch, searchId: string): Promise<OneSearchAnswer> => {
    const seam = input.searchSeam?.() ?? null;
    try {
      let admission: Awaited<ReturnType<WebSearchCostSeam["assertSearchAllowed"]>>;
      try {
        // The site pays for it: admitted outside the person's walls and the run's own ceiling (the month never pauses for it).
        admission = await seam?.assertSearchAllowed({ ...context.keepRoom, sitePaid: true });
      } catch (error) {
        if (stops(error)) throw error;
        return { refused: codeOf(error) };
      }
      const outcome = await input.search.search(Object.freeze({ query: search.text!, mode: group.searchMode, afterDate: search.afterDate,
        language: search.language, country: search.country }));
      sent += 1;
      const answered = outcome.outcome === "FOUND" || outcome.outcome === "EMPTY";
      // The charge is written with an attempt id of its own, so the site can take it over as it takes over a call made again.
      const attemptId = randomUUID();
      try {
        await seam?.recordSearch({ outcome: answered ? "SUCCEEDED" : "FAILED", attemptId, ...(admission === undefined ? {} : { admission }) });
      } catch (error) {
        if (stops(error)) throw error;
        log("WEB_RESUME_SEARCH_CHARGE_NOT_RECORDED", { runId, path: group.index, code: codeOf(error) });
        return { outcome };
      }
      if (answered && seam !== null && input.waiveSiteSearches !== undefined) {
        try {
          await input.waiveSiteSearches([attemptId]);
        } catch (error) {
          callWaiverAlarm("SEARCH_WAIVER_NOT_WRITTEN", { runId, subjectItemId: input.subjectItemId, searchId }, error, 1);
        }
      }
      return { outcome };
    } finally {
      seam?.releaseInFlight();
    }
  };
  await Promise.all([...bySearch].map(async ([searchId, pages]) => {
    const search = searchOf.get(searchId);
    if (search === undefined || search.text === null || search.language === null) {
      codes.add("WEB_RESUME_SEARCH_UNKNOWN");
      return;
    }
    // The same words from two picks of a dig were one search: sent again once, its answer handed to both (no second charge).
    const share = search.sameAs ?? null;
    const shared = share === null ? undefined : context.oneSearch.get(`fetch-again:${share}`);
    const sending = shared ?? sendAgain(search, searchId);
    if (share !== null && shared === undefined) context.oneSearch.set(`fetch-again:${share}`, sending);
    const answer = await sending;
    if ("refused" in answer) { codes.add(answer.refused); return; }
    const { outcome } = answer;
    if (outcome.outcome === "FAILED") { codes.add(`WEB_SEARCH_${outcome.failure}`); return; }
    if (outcome.outcome === "REFUSED") { codes.add(`WEB_SEARCH_${outcome.refusal}`); return; }
    const found: readonly PerplexityPage[] = [...outcome.pages, ...outcome.reused];
    for (const page of pages) {
      const about = aboutOf(cipher.open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content));
      const wanted = about === null ? null : addressKey(about.url);
      const match = wanted === null ? undefined : found.find((candidate) => addressKey(candidate.url) === wanted);
      if (match === undefined) continue;
      const textDigest = runWebPageTextDigest(cipher.lease, page.page_id, match.text);
      if (page.text_digest !== null && textDigest.toString("hex") !== page.text_digest) changed += 1;
      fetched.set(page.page_id, Object.freeze({ text: match.text, textDigest }));
    }
  }));
  const missing = gone.filter((page) => !fetched.has(page.page_id)).map((page) => page.page_id);
  log("WEB_RESUME_TEXTS_FETCHED", { runId, path: group.index, gone: gone.length, fetched: fetched.size, changed, searches: sent,
    ...(missing.length === 0 ? {} : { missingPageIds: missing }), ...(codes.size === 0 ? {} : { codes: [...codes] }) });
  return fetched;
}

/** The page choice's one content code: a reply that names no page id that was shown (it has its own follow-up sentence). */
export const WEB_PREPICK_IDS_UNKNOWN = "WEB_PREPICK_IDS_UNKNOWN" as const;

/**
 * Reader 1's choice of a Quick look dig path's pages to read whole, from each page's title, site and opening (one call), or null
 * when it cannot be had (no reader 1, the call failed): the caller then reads the best-ranked. An empty choice is a choice: no
 * page is worth reading. The openings are page text, so the call record names each by a reference, never its words.
 */
async function prePickedPages<T extends Readonly<{ title: string | null; url: string; date: string | null; text: string }>>(
  context: GroupContext, pages: readonly Readonly<{ key: string; page: T }>[]): Promise<readonly T[] | null> {
  const { input, log, stops, group } = context;
  if (context.readersOne.length === 0) return null;
  const promptIds = pages.map((_, at) => `p${String(at + 1)}`);
  const openings = pages.map(({ page }) => cutQuoteAtWordEdge(page.text, WEB_PREPICK_OPENING_CHARS));
  const material = webPrePickMaterialFields({ question: input.question, answer: group.answer, readMax: WEB_DIG_QUICK_PAGES_READ_MAX,
    pages: pages.map(({ page }, at) => ({ pageId: promptIds[at]!, title: page.title ?? siteOf(page.url) ?? "", site: siteOf(page.url) ?? "",
      date: page.date, opening: openings[at]! })) });
  const texts = new Map(pages.map(({ key }, at) => [webExtractTextRef(webStepRowId(input.runId, "page-opening", key)), openings[at]!] as const));
  const packet = packetWithPassageRefs(buildFramedPrompt({ contract: WEB_PREPICK_PROMPT_CONTRACT, material }).packet, texts);
  const chosenOf = (value: unknown): readonly number[] | null => {
    const parsed = webPrePickReplySchema.safeParse(value);
    if (!parsed.success) return null;
    const at = [...new Set(parsed.data.read)].map((id) => promptIds.indexOf(id)).filter((index) => index >= 0);
    return at.length === 0 && parsed.data.read.length > 0 ? null : at.slice(0, WEB_DIG_QUICK_PAGES_READ_MAX);
  };
  const classify = (content: string, reply: ModelReplyFacts | undefined): ContentClassification => {
    const decoded = decodeModelJson(content, reply);
    if (!decoded.ok) return Object.freeze({ parseStatus: "PARSE_FAILED", parseError: "WEB_PREPICK_REPLY_NOT_JSON" });
    if (chosenOf(decoded.value) === null) {
      return Object.freeze({ parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify([{ code: "custom", path: ["read"], message: WEB_PREPICK_IDS_UNKNOWN }]) });
    }
    return parsedWithRepairs(decodedRepairsOf(decoded));
  };
  const remembered = rememberingAcceptedReply(classify);
  const callSiteKey = webPrePickCallSiteKey(group.index);
  // Reader 1's choice, or its backup's when reader 1 cannot answer (`askReadersOne`).
  const asked = await askReadersOne({ readers: context.readersOne, stops, moneyStop: (error) => input.stopsHere?.(error) === true, log,
    detail: { runId: input.runId, path: group.index, callSiteKey } }, (member, backup) => member.provider.call({
    ...callShape(input, context.keepRoom), callSiteKey, providerRef: member.providerRef, ...(backup ? { attemptScope: "actor" as const } : {}),
    packet, vendorPacketOf: (recorded: PromptPacket) => packetWithPageTexts(recorded, texts), classifyContent: remembered.classifyContent }));
  if (asked?.kind !== "ANSWERED") {
    log("WEB_PREPICK_UNAVAILABLE", { runId: input.runId, path: group.index, code: asked === null ? "WEB_READER_ONE_NO_SEAT" : codeOf(asked.error) });
    return null;
  }
  const decoded = decodeModelJson(asked.value.content, remembered.acceptedAs(asked.value.content).reply);
  const chosen = decoded.ok ? chosenOf(decoded.value) : null;
  return chosen === null ? null : Object.freeze(chosen.map((at) => pages[at]!.page));
}

/** One reader-1 call's end, as `askReadersOne` gives it: the reply and who wrote it, or the last failure and whose it was. */
type ReaderOneAsked<T> = Readonly<{ kind: "ANSWERED"; value: T; member: WebStepMember }>
  | Readonly<{ kind: "FAILED"; error: unknown; member: WebStepMember }>;

/**
 * One reader-1 call (a reading, the pick, the page choice), asked of reader 1 and, when its call ends without a usable reply
 * after the same AI was asked again inside it or its gate cannot serve it, of its backup (`webReaderOneLadder`): the same request
 * at the same key, the backup's attempts counted as its own (`send`'s second argument). Never a backup after a stop (rethrown), a
 * money stop, a reply cut off at its output room (its whole entries are kept and the rest sent again, as before) or a packet too
 * large for any reader. Each failure and each backup is logged by codes and refs only. Null: nobody to ask.
 */
async function askReadersOne<T>(input: Readonly<{
  readers: readonly WebStepMember[];
  stops: (error: unknown) => boolean;
  moneyStop: (error: unknown) => boolean;
  log: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  detail: Readonly<Record<string, unknown>>;
}>, send: (member: WebStepMember, backup: boolean) => Promise<T>): Promise<ReaderOneAsked<T> | null> {
  let last: ReaderOneAsked<T> | null = null;
  for (const [at, member] of input.readers.entries()) {
    if (last !== null) {
      if (last.kind !== "FAILED" || input.moneyStop(last.error) || cutOffError(last.error) || codeOf(last.error) === WEB_READER_INPUT_OVER_LIMIT) break;
      input.log("WEB_READER_ONE_BACKUP_USED", { ...input.detail, firstModel: input.readers[0]!.providerRef, backupModel: member.providerRef,
        code: codeOf(last.error) });
    }
    try {
      return Object.freeze({ kind: "ANSWERED", value: await send(member, at > 0), member });
    } catch (error) {
      if (input.stops(error)) throw error;
      input.log("WEB_READER_CALL_UNAVAILABLE", { ...input.detail, code: codeOf(error) });
      last = Object.freeze({ kind: "FAILED", error, member });
    }
  }
  return last;
}

/** What every web reader call shares (the planner's shape): the run, the work item, the seal, the bound, root 0's room. */
function callShape(input: WebStepInput, keepRoom: Readonly<{ keepRoomMicros?: number }>) {
  return Object.freeze({ runId: input.runId, subjectItemId: input.subjectItemId, role: "JUDGE" as const, lane: "served" as const,
    bound: input.bound, contractHash: input.contractHash, ...keepRoom });
}

/**
 * Readers 2 and 3's output room: the output the start estimate holds for each of their calls (one per reader and pack, no
 * re-send). They share the run's bound with reader 1 and their replies were cut off at it too; a larger room would pass
 * what the estimate holds for them, which admission and the gates' check count.
 */
export const WEB_TOP_READER_OUTPUT_ROOM = WEB_CALL_ALLOWANCES.topReaderOutputTokens;

/** The run's bound with a reader call's output room as its token ceiling, never below the bound's own. Absent: the bound. */
function withOutputRoom(bound: CallBound, outputRoom: number | undefined): CallBound {
  return outputRoom === undefined || outputRoom <= bound.tokenCeiling ? bound : Object.freeze({ ...bound, tokenCeiling: outputRoom });
}

/** Task 91j D: whether a reader call ended refused as cut off at its output room (the gateway's LENGTH_EXCEEDED). */
const cutOffError = (error: unknown): error is ProviderContentUnacceptedError =>
  error instanceof ProviderContentUnacceptedError && error.lastParseStatus === PROVIDER_CONTENT_LENGTH_EXCEEDED;

/**
 * Task 91j D: the reader-1 calls the start estimate reserved for one pack. No reader-1 follow-up call is sent past it, so a
 * cut-off batch sent again never spends past what the estimate held. Task 91k: the run's own receipt's count when the runner
 * hands it in (`readerOneCallsReserved`); only without one (no web member: local mode, fixtures) today's `webSitesOf`
 * readerOneCallsPerPack, as the estimate counts this debate's kind: a path debate's PATHS, a dig's DIG with its picks, else a
 * first debate's START.
 */
export function webReaderOneCallsReserved(input: Pick<WebStepInput, "mode">
  & Partial<Pick<WebStepInput, "dig" | "pathsMode" | "readerOneCallsReserved">>): number {
  const reserved = input.readerOneCallsReserved;
  if (typeof reserved === "number" && Number.isSafeInteger(reserved) && reserved >= 0) return reserved;
  const depth = input.mode === "thorough" ? "THOROUGH" as const : "QUICK" as const;
  const within = (count: number, max: number) => Math.min(Math.max(count, 1), max);
  if (input.pathsMode !== undefined && input.pathsMode !== null) {
    return webSitesOf({ kind: "PATHS", depth, origin: input.pathsMode.origin,
      paths: within(input.pathsMode.paths.length, WEB_SITES_LIMITS.pathsKindMax) }).readerOneCallsPerPack;
  }
  if (input.dig !== undefined && input.dig !== null) {
    return webSitesOf({ kind: "DIG", depth, digPicks: within(input.dig.picks.length, WEB_SITES_LIMITS.digPicksMax) }).readerOneCallsPerPack;
  }
  return webSitesOf({ kind: "START", depth, paths: 1 }).readerOneCallsPerPack;
}

/* ----------------------------------------------------------------- the runner's wiring */

/**
 * The runner's web settings (run-settings.ts `runnerWebSearchSettings`; main.ts hands them in). `switchedOn` is the web
 * setting (owner Q16); `search` is null where this server has no search gate (the step is then SWITCHED_OFF).
 */
export type WebStepRunnerSettings = Readonly<{
  switchedOn: boolean;
  search: PerplexitySearchPort | null;
  searchSubject: CallSubject;
  searchSeamOf: ((runId: string) => WebSearchCostSeam) | null;
  readRunPlan: (runId: string) => Promise<PlanId | null>;
}>;

/**
 * 0134's rows for the planner's decision: each NO_SEARCH_PLANNED reason sealed under the run's key (carrier
 * WEB_PLAN_CARRIER, the path_ref as its key, `{ reason }` as serve W3-6 opens it); every other status keeps none. A
 * reason with no key to seal it is refused before anything is written (WEB_PLAN_REASON_UNSEALED): never in the clear.
 */
export function webPlanPathRecords(statuses: readonly WebPlanPathStatus[], cipher: Pick<WebStepCipher, "seal"> | null):
  readonly WebPlanPathRecord[] {
  return Object.freeze(statuses.map((entry): WebPlanPathRecord => {
    if (entry.status !== "NO_SEARCH_PLANNED") {
      return Object.freeze({ pathRef: entry.pathId, status: entry.status, searchesToSend: entry.searchesToSend, reason: null });
    }
    if (cipher === null) throw new TypedDomainError("WEB_PLAN_REASON_UNSEALED", "A path's reason is kept only under the run's key");
    return Object.freeze({ pathRef: entry.pathId, status: entry.status, searchesToSend: 0,
      reason: cipher.seal(WEB_PLAN_CARRIER, entry.pathId, { reason: entry.reason ?? "" }) });
  }));
}

/**
 * The real store of the planner's decision (0134, `recordPlanStatuses` on the runner's pool). ALREADY is success: a run
 * claimed again writes the same decision again and the first stays. NOT_LIVE (the debate is gone) is the step's own
 * WEB_EVIDENCE_NOT_LIVE, which the step logs; its paths go on.
 */
export function postgresWebPlanStatusRecorder(pool: Pick<Pool, "query">): RecordPlanPathStatuses {
  return async (runId, statuses, cipher) => {
    if (statuses.length === 0) return;
    const answer = await new PostgresWebEvidenceRepository(pool).recordPlanStatuses(runId, webPlanPathRecords(statuses, cipher));
    if (answer === "NOT_LIVE") throw new TypedDomainError("WEB_EVIDENCE_NOT_LIVE", "The web store refused the plan");
  };
}

/** The store and the run's key, under its own content lease (closed when the step ends). */
export async function postgresWebStepPorts(pool: Pool, runId: string): Promise<WebStepPorts> {
  const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
  const prepared = leased.prepared;
  if (prepared === null) {
    await leased.close();
    throw new TypedDomainError("WEB_EVIDENCE_ENCRYPTION_REQUIRED", "The web step keeps nothing without the run's content key");
  }
  const cipher: WebStepCipher = Object.freeze({
    seal: (carrier, primaryKey, value) => encryptAttestedLeasedContentForRun(leased, carrier, primaryKey, value)!,
    open: (carrier, primaryKey, envelope) => decryptLeasedContentForRun<unknown>(leased, carrier, primaryKey, envelope, null),
    lease: Object.freeze({ databaseAttestationSecret: () => prepared.databaseAttestationSecret() })
  });
  return Object.freeze({ store: new PostgresWebEvidenceRepository(pool), cipher, close: () => leased.close(),
    retention: new PostgresPassageRetentionRepository(pool) });
}

/**
 * What the runner reads about the run before the step (W4-2 and the site-language follow-up of W3-1), each from what the
 * run already keeps, no schema change:
 * - `siteLanguage`: the language the site was shown in when the person asked. The API keeps it in the run's stored ask
 *   (core.run's ask contract, sealed with the run's content: `question_language.site_language`, decider.ts), set for
 *   every shaped ask; null for an older or unshaped ask. When the client sent none, the API stored its own fallback, "en".
 * - `dig`: a dig's picks (0135, opened under the dig's key), its mode (0133's member row: Quick look or Thorough), what its
 *   investigation already investigated (investigation-digest.ts) and its read pages; null for a first debate (no pick set).
 *   The mode is null for a dig that is in no investigation of the person's: a dig on a public debate joins the public tree,
 *   never an investigation, so no member row holds its mode (the run's receipt does: `pricedMode`).
 */
export type WebStepRunReaders = Readonly<{
  siteLanguage: (runId: string) => Promise<Readonly<{ code: string; name: string }> | null>;
  dig: (runId: string) => Promise<Readonly<{ picks: readonly WebDigPlannerInputPick[]; alreadyInvestigated: string; mode: WebMode | null;
    reuse: WebReuseSource | null }> | null>;
}>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The site language as the ask stored it (`question_language.site_language`, a code), as reader 1's prompt names it. */
export function storedAskSiteLanguage(askContract: Readonly<Record<string, unknown>>): Readonly<{ code: string; name: string }> | null {
  const lock = askContract.question_language;
  const code = isRecord(lock) && typeof lock.site_language === "string" ? lock.site_language : null;
  const language = code === null ? null : questionLanguageOf(code);
  return language === null ? null : Object.freeze({ code: language.code, name: language.name });
}

/** The readers on the runner's pool (debateai_runtime). */
export function postgresWebStepRunReaders(pool: Pool): WebStepRunReaders {
  return Object.freeze({
    siteLanguage: async (runId: string) => {
      const ask = await new RunRepository(pool).readStoredAsk(runId);
      return ask === null ? null : storedAskSiteLanguage(ask.askContract);
    },
    dig: async (runId: string) => {
      const picks = await new PostgresDigPicksRunnerRepository(pool).read(runId);
      if (picks === null || picks.picks.length === 0) return null;
      const investigation = await new PostgresInvestigationRunnerRepository(pool).ofRun(runId);
      const member = investigation?.members.find((entry) => entry.run_id.toLowerCase() === runId.toLowerCase()) ?? null;
      return Object.freeze({
        picks: Object.freeze(picks.picks.map((pick) => Object.freeze({ pickNo: pick.pickNo, text: pick.text }))),
        alreadyInvestigated: await readAlreadyInvestigated(pool, runId, member?.joined_at ?? null),
        mode: member?.mode ?? null,
        reuse: postgresWebReuseSource(pool, runId)
      });
    }
  });
}

/**
 * The one call the runner makes (index.ts, after the map's answer check): the run's plan read, the searches through the
 * debate's lane, the store opened on the runner's pool, and the planner's decision kept in 0134's store on the same
 * pool, its reasons sealed under the step's one lease. Absent settings: nothing runs and nothing is recorded.
 * W4-2: on a run that can search, the run's own facts are read first (`readers`): reader 1 writes in the site's language
 * as the ask stored it (the given `siteLanguage`, the question's, only when none is stored), and a dig runs in dig mode
 * with its own mode (Quick look or Thorough) in place of the given one: the mode its receipt was priced in (`pricedMode`), else
 * its investigation member's, else the given one, so it never searches deeper than it was priced.
 */
export async function runRunnerWebStep(input: Omit<WebStepInput, "planId" | "webSwitchedOn" | "search" | "searchSeam"
  | "recordPlanPathStatuses" | "prepare" | "dig"> & Readonly<{
  pool: Pool;
  settings: WebStepRunnerSettings;
  lane: Readonly<{ lane: DebateCallLane; scheduler: CallScheduler }> | null;
  /** The run's facts; absent: read on the pool (`postgresWebStepRunReaders`). */
  readers?: WebStepRunReaders;
  /** The step's store and decision writer; absent: 0132 and 0134 on the pool (fixtures hand in their own). */
  stepPorts?: Readonly<{ prepare: WebStepInput["prepare"]; recordPlanPathStatuses: RecordPlanPathStatuses }>;
  /** The mode the run's receipt priced its web part in (`webModeOfReceipt`); null or absent: the receipt has none. */
  pricedMode?: WebMode | null;
}>): Promise<WebStepResult> {
  const { pool, settings, lane, readers, stepPorts, pricedMode, ...rest } = input;
  const stepRefs = stepPathRefsOf(rest);
  if (stepRefs.length === 0) return Object.freeze({ plan: "NO_PATHS", paths: Object.freeze([]) });
  const log = rest.log ?? defaultLog;
  const stops = (error: unknown): boolean => isMonthPausedStop(error) || rest.abandon?.(error) === true;
  let planId: PlanId | null = null;
  try {
    planId = await settings.readRunPlan(rest.runId);
  } catch (error) {
    if (stops(error)) throw error;
    log("WEB_RUN_PLAN_UNREAD", { runId: rest.runId, code: codeOf(error) });
  }
  const webSwitchedOn = settings.switchedOn && settings.search !== null;
  // Free, no plan and the off switch make no call and read nothing more: the step records their decision as it is. Nor does a debate that is
  // being argued (Task 23b): it plans nothing and its reader 1 is not asked, so neither fact is used, and one that cannot be read costs no pack.
  let siteLanguage = rest.siteLanguage;
  let mode = rest.mode;
  let dig: WebStepDig | null = null;
  if (webSwitchedOn && planId !== null && planId !== "FREE" && rest.pathsMode?.argued !== true) {
    const read = readers ?? postgresWebStepRunReaders(pool);
    try {
      siteLanguage = (await read.siteLanguage(rest.runId)) ?? rest.siteLanguage;
    } catch (error) {
      if (stops(error)) throw error;
      log("WEB_SITE_LANGUAGE_UNREAD", { runId: rest.runId, code: codeOf(error) });
    }
    try {
      const digged = await read.dig(rest.runId);
      if (digged !== null) {
        mode = pricedMode ?? digged.mode ?? rest.mode;
        dig = Object.freeze({ picks: digged.picks, alreadyInvestigated: digged.alreadyInvestigated, reuse: digged.reuse });
      }
    } catch (error) {
      if (stops(error)) throw error;
      // Whether the run is a dig is unknown: no search is planned on a guess; the debate goes on without the web.
      log("WEB_DIG_UNREAD", { runId: rest.runId, code: codeOf(error) });
      return Object.freeze({ plan: "FAILED", paths: Object.freeze(stepRefs.map((pathRef) => Object.freeze({ pathRef,
        status: "FAILED" as const, code: "WEB_DIG_UNREAD", searchesSent: 0, pageIds: Object.freeze([]), top: Object.freeze([]),
        packId: null, extractLabels: Object.freeze([]) }))) });
    }
  }
  const unconfigured: PerplexitySearchPort = Object.freeze({
    search: async () => Object.freeze({ outcome: "FAILED" as const, failure: "NOT_CONFIGURED" as const, chargeMicros: 0 as const, resultCount: 0 as const })
  });
  const port = settings.search ?? unconfigured;
  // Review of Task 53 (spec 2026-11-03 §4.4): a dig of a path debate is a dig. Its planners are told what its investigation already
  // looked into, and its read pages are reused, from the dig read above; the runner's path mode carries neither (it never reads the
  // dig). A first path debate reads no dig, and its mode is sent as given.
  const pathsMode = rest.pathsMode !== undefined && rest.pathsMode !== null && rest.pathsMode.origin === "DIG" && dig !== null
    ? Object.freeze({ ...rest.pathsMode, alreadyInvestigated: dig.alreadyInvestigated, reuse: dig.reuse }) : rest.pathsMode;
  return runWebStep({
    ...rest,
    ...(pathsMode === undefined ? {} : { pathsMode }),
    siteLanguage,
    mode,
    dig,
    planId,
    webSwitchedOn,
    search: lane === null ? port : laneSearchPort({ lane: lane.lane, scheduler: lane.scheduler, subject: settings.searchSubject, port }),
    searchSeam: settings.searchSeamOf === null ? null : () => settings.searchSeamOf!(rest.runId),
    waiveSiteSearches: rest.waiveSiteSearches ?? ((attemptIds) => waiveRedoneCalls(pool, rest.runId, attemptIds).then(() => undefined)),
    recordPlanPathStatuses: stepPorts?.recordPlanPathStatuses ?? postgresWebPlanStatusRecorder(pool),
    prepare: stepPorts?.prepare ?? (() => postgresWebStepPorts(pool, rest.runId))
  });
}
