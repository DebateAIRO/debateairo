// apps/runner/src/web-reader-all.ts
/**
 * WEB SEARCH: READER 1 AND THE TOP PICK (Perplexity plan 2026-10-30, task W2-4; the owner's answers of 2026-10-29/30,
 * "Perplexity design round" to the end, override the plan).
 *
 * Plain words: for one path (one answer of the map), reader 1 (Claude Haiku) reads EVERY page its searches found, whole.
 * The pages go in batches of at most 80K tokens, and every call stays under 100K input tokens, checked by code before it
 * is sent. For each page reader 1 gives a grade from 0 to 3, one line in the site's language on what it adds, and the
 * passages it copied word for word. Code keeps a passage only when the stored page holds it word for word (spaces and
 * quote marks evened out, nothing else: `@debateai/evidence` verbatim.ts, shared with readers 2 and 3). Then one short
 * call picks the top pages (3 on Quick look, 5 on Thorough), judged against each other from the grades and lines alone.
 * Every page outside the top is kept as an "other page". Both calls run at low thinking.
 *
 * - Where a page's text goes. The AI call record (`ledger.call_prompt`, replayed byte for byte) must never hold page
 *   text (0132, `packages/db/src/web-evidence.ts`): each request carries `packet`, whose pages name their text by
 *   `webPageTextRef(pageId, textDigest)`, and `vendorPacketOf`, which puts the texts in for the vendor only. Both are the
 *   one frame (`buildFramedPrompt`, built over the real texts, so the fence is checked against them), with the same
 *   fence and canary. The call port records `packet` and sends `vendorPacketOf(packet)`, for every attempt.
 * - The measure. A call's input tokens are counted by the window wall (`estimateWindowTokens`, UTF-8 bytes / 2), the
 *   project's one conservative count, on the packet as sent. It over-counts English about twice on purpose, so a batch
 *   of "80K" is about 40K real tokens of English and the 100K price line of Haiku is never crossed. A request is also
 *   kept within the call's body cap (the STANDARD tier's 256 KiB, less headroom).
 * - Slips (the owner's recovery order). Code salvages first: an entry naming a page not sent, a page named twice or a
 *   broken entry is dropped, and a non-text extract is dropped. A page a usable reply left out then gets ONE follow-up
 *   call carrying only the pages left out (the smallest follow-up). A reply with nothing usable is refused by the
 *   classifier, so the gateway's own follow-up runs. A pick naming unknown pages is completed by grade, in code.
 * - Nothing here fails the debate: an unavailable call leaves its pages unread, an unavailable pick falls back to the
 *   grades. The port returns UNAVAILABLE for a vendor failure and throws only what must stop the run.
 * - A reply cut off at its output room (Task 91j D, owner 9 Nov, after the paid Plus test lost 59 of 144 pages so): the port
 *   says so (`cutOff`). Code keeps the whole page entries written before the cut (`cutReplyWholeEntries`, the same rules,
 *   every passage still checked word for word), and the pages the reply did not reach go out again in the one follow-up
 *   round, on their own: split in two halves when nothing was kept (a one-page batch is not sent again). Every follow-up
 *   call, this one and the one for pages a usable reply left out, stays within the reader-1 calls the start estimate
 *   reserved for the pack (`callsMax`); a follow-up past that count is not sent and its pages stay unread.
 * - The output room (`readerOneRoundRoom`): a reading call may write up to the reading model's whole standard answer cap,
 *   so a reply that thinks long is not cut off and paid for twice; the room only guards against a runaway. A pack's
 *   reading calls together never ask for more output than the start estimate holds for them, so nothing is held or
 *   refused beyond what was counted before the debate started. The cut-off handling above stays as the last resort.
 *
 * The runner passes in the call, so this file holds the rules alone and is tested with scripted calls. Storing the
 * readings, extracts and picks (0132) is the web step's (W3-1), with the results this returns.
 */
import { WEB_CALL_ALLOWANCES } from "@debateai/budget";
import { webPageTextRef } from "@debateai/db";
import { checkVerbatimExtracts, type VerbatimFound } from "@debateai/evidence";
import {
  WEB_PICK_V2_PROMPT_CONTRACT, WEB_PROMPT_LIMITS, WEB_READ_ALL_V3_PROMPT_CONTRACT, WEB_REPLY_IDS_INCOMPLETE, webPickCallSiteKey, webPickV2MaterialFields,
  webReadAllCallSiteKey, webReadAllExampleMaterialFields, webReadAllMaterialFields, webReaderCopiesExamples, type WebPage, type WebTopCount
} from "@debateai/judgement";
import { TypedDomainError } from "@debateai/kernel";
import {
  PREVIEW_GLM_GENERATION_TOKEN_FLOOR, PREVIEW_REQUEST_BODY_MAX_BYTES, buildFramedPrompt, decodeModelJson, decodedRepairsOf, estimateWindowTokens,
  parsedWithRepairs, rememberingAcceptedReply, type ContentClassification, type FramedMaterialField, type ModelReplyFacts, type PromptContract,
  type PromptPacket
} from "@debateai/providers";

/** The owner's limits (2026-10-30): batches of at most 80K, every Haiku call under 100K; one follow-up round. */
export const WEB_READER_ONE_LIMITS = Object.freeze({
  batchTokensMax: 80_000,
  /** Exclusive: a call is sent only when its input counts fewer tokens than this. */
  callInputTokensBelow: 100_000,
  /** The STANDARD call's body cap less 8 KiB for the body's other members (model, bound, thinking). */
  requestBytesMax: PREVIEW_REQUEST_BODY_MAX_BYTES - 8 * 1024,
  followUpRounds: 1,
  /**
   * The most output a reader-1 call asks for: the reading model's whole standard answer cap, so a reply that thinks
   * long is not cut off and paid for twice. The output room only guards against a runaway reply.
   */
  callOutputTokensMax: 32_768
} as const);
/**
 * Reader 1 and the pick think at the low level: their steps are web_reader and web_pick, which the call policy sets low
 * unless the owner's thinking table names the step (packages/providers preview-thinking.ts PREVIEW_CODE_STEP_LEVELS).
 */
export const WEB_READER_ONE_THINKING = "low" as const;
export const WEB_READER_INPUT_OVER_LIMIT = "WEB_READER_INPUT_OVER_LIMIT" as const;

/** A stored page as reader 1 reads it: its text as stored, and the run's keyed digest of that text. */
export type ReaderOnePage = Readonly<{
  pageId: string; title: string; site: string; date: string | null; text: string; textDigest: Buffer;
}>;

/** One call, as the port sends it: record `packet`, send `vendorPacketOf(packet)` (and so for every repair packet). */
export type ReaderOneCallRequest = Readonly<{
  callSiteKey: string;
  contractId: string;
  packet: PromptPacket;
  /** The packet as sent: page texts put in, then the 100K guard; throws WEB_READER_INPUT_OVER_LIMIT. */
  vendorPacketOf: (packet: PromptPacket) => PromptPacket;
  /** The window count of `vendorPacketOf(packet)`. */
  inputTokens: number;
  /**
   * A reading call's output room in tokens (`readerOneRoundRoom`), which the port asks as the call's token ceiling, never below
   * the run's own bound. Absent on the pick, whose short list keeps the run's own bound.
   */
  outputRoom?: number;
  thinking: typeof WEB_READER_ONE_THINKING;
  classifyContent: (content: string, reply?: ModelReplyFacts) => ContentClassification;
}>;
export type ReaderOneCallOutcome =
  | Readonly<{ kind: "ANSWERED"; content: string; maker: string; rawArtifactRef: string }>
  /** `cutOff` (Task 91j D): the reply ended at its output room; who wrote it and its raw artifact, for the entries kept. */
  | Readonly<{ kind: "UNAVAILABLE"; cutOff?: Readonly<{ maker: string; rawArtifactRef: string }> }>;
export type ReaderOneCall = (request: ReaderOneCallRequest) => Promise<ReaderOneCallOutcome>;

export type ReaderOneGrade = 0 | 1 | 2 | 3;
export type ReaderOnePageRead = Readonly<{
  pageId: string; outcome: "READ"; grade: ReaderOneGrade; adds: string;
  /** Decision 8: its note on the page, up to three sentences in its own words; null when it wrote none. */
  note: string | null;
  /** The passages found word for word, as the PAGE writes them, each once. */
  extracts: readonly VerbatimFound[];
  /** How many copied passages the page does not hold word for word. */
  extractsDropped: number;
  /**
   * The complete examples of what the person asked for, as the READER copied them: not yet looked for on the page (`findExample`).
   * Only the wording of Task 27 (web.read-all.result.v2) asks for them; under any other, and for a reused reading, none.
   */
  examples: readonly string[];
  maker: string; rawArtifactRef: string; callSiteKey: string;
}>;
/** TOO_LARGE: alone it would pass a limit, so it was never sent. LEFT_OUT_OF_REPLY: sent twice, answered for neither time. */
export type ReaderOnePageNotRead = Readonly<{
  pageId: string; outcome: "NOT_READ"; reason: "TOO_LARGE" | "CALL_UNAVAILABLE" | "LEFT_OUT_OF_REPLY";
}>;
export type ReaderOnePageResult = ReaderOnePageRead | ReaderOnePageNotRead;
/** A page reader 1 read earlier in the investigation (W4-2): what it gave, reused as it is. */
export type ReaderOneKnownReading = Readonly<{ grade: ReaderOneGrade; adds: string; note: string | null; extracts: readonly string[]; maker: string }>;
/** The call-site key and raw artifact a reused reading names: no call was made for it. */
export const REUSED_READING = "REUSED" as const;
/**
 * How the top was chosen: PICK (the pick call, as it answered); PICK_COMPLETED_BY_GRADE (its usable ids, the rest by
 * grade); GRADE_ORDER (the pick call was unavailable); NO_PICK_NEEDED (top_count or fewer pages help: all of them).
 */
export type ReaderOneTopChosenBy = "PICK" | "PICK_COMPLETED_BY_GRADE" | "GRADE_ORDER" | "NO_PICK_NEEDED";
export type ReaderOneCallRecord = Readonly<{ callSiteKey: string; outcome: "ANSWERED" | "UNAVAILABLE"; pageIds: readonly string[] }>;
export type ReaderOnePathResult = Readonly<{
  answerIndex: number;
  /** One per page, in the order given (the search order). */
  pages: readonly ReaderOnePageResult[];
  /** The top pages, best first: what readers 2 and 3 read. */
  top: readonly string[];
  topChosenBy: ReaderOneTopChosenBy;
  /** Every other page, in the order given: read or not, kept with reader 1's line when it has one. */
  otherPageIds: readonly string[];
  calls: readonly ReaderOneCallRecord[];
  /** The pages read now whose entry left `examples` out though its wording asked for them: read as none, though the reader never said so. */
  examplesNotGiven: number;
}>;

/* ----------------------------------------------------------------- the packets */

type Sendable = Readonly<{ page: ReaderOnePage; promptId: string; ref: string }>;
type Batch = Readonly<{
  items: readonly Sendable[];
  packet: PromptPacket;
  vendorPacketOf: (packet: PromptPacket) => PromptPacket;
  inputTokens: number;
  requestBytes: number;
}>;

/** How a field's content stands inside the material block (`renderMaterialBlock` writes the fields as JSON). */
const asInBlock = (content: string): string => JSON.stringify(content).slice(1, -1);
const pagesField = (fields: readonly FramedMaterialField[]): string => fields.find((field) => field.name === "pages")!.content;

/** The packet with `from` replaced by `to` in its material block, which must hold `from` exactly once. */
function swapped(packet: PromptPacket, from: string, to: string): PromptPacket {
  const block = packet.messages[1];
  const at = block?.role === "user" ? block.content.indexOf(from) : -1;
  if (block === undefined || at < 0 || block.content.indexOf(from, at + 1) >= 0
    || packet.messages.some((message, index) => index !== 1 && message.content.includes(from))) {
    throw new TypedDomainError("WEB_READER_PACKET_NOT_OURS", "The packet does not carry this batch's pages once, in its material block");
  }
  const content = `${block.content.slice(0, at)}${to}${block.content.slice(at + from.length)}`;
  return Object.freeze({ messages: Object.freeze(packet.messages.map((message, index) =>
    index === 1 ? Object.freeze({ role: message.role, content }) : message)) });
}

/** The 100K guard, on a packet as it will be sent. */
function guarded(packet: PromptPacket): PromptPacket {
  if (estimateWindowTokens(packet.messages) >= WEB_READER_ONE_LIMITS.callInputTokensBelow) {
    throw new TypedDomainError(WEB_READER_INPUT_OVER_LIMIT, "A reader call is sent only under 100,000 input tokens");
  }
  return packet;
}

const requestBytesOf = (packet: PromptPacket): number => Buffer.byteLength(JSON.stringify(packet.messages), "utf8");

/** What every reading call of a path is asked: its contract (`readAllPages`' `contract`), and `wanted` when that contract copies examples. */
type Reading = Readonly<{ question: string; answer: string; siteLanguage: string; contract: PromptContract; wanted: string | null }>;

/** The batch's reading call, asked `input.contract`. */
function buildBatch(input: Reading, items: readonly Sendable[]): Batch {
  const asPage = (item: Sendable, text: string): WebPage =>
    ({ pageId: item.promptId, title: item.page.title, site: item.page.site, date: item.page.date, text });
  const common = { question: input.question, answer: input.answer, siteLanguage: input.siteLanguage };
  const fieldsOf = (pages: readonly WebPage[]) => input.wanted === null ? webReadAllMaterialFields({ ...common, pages })
    : webReadAllExampleMaterialFields({ ...common, pages, wanted: input.wanted });
  const withTexts = fieldsOf(items.map((item) => asPage(item, item.page.text)));
  const withRefs = fieldsOf(items.map((item) => asPage(item, item.ref)));
  const vendorPages = asInBlock(pagesField(withTexts));
  const recordedPages = asInBlock(pagesField(withRefs));
  const vendor = buildFramedPrompt({ contract: input.contract, material: withTexts }).packet;
  const packet = swapped(vendor, vendorPages, recordedPages);
  return Object.freeze({
    items: Object.freeze([...items]),
    packet,
    // A packet without this batch's pages (another call's, such as a structure repair) carries no page: sent as it is.
    vendorPacketOf: (sent: PromptPacket) =>
      guarded(sent.messages.some((message) => message.content.includes(recordedPages)) ? swapped(sent, recordedPages, vendorPages) : sent),
    inputTokens: estimateWindowTokens(vendor.messages),
    requestBytes: requestBytesOf(vendor)
  });
}

/**
 * The pages in batches, in the order given: a batch grows while it stays within 80K and the body cap; a page that alone
 * passes 80K (but not 100K) goes alone. `tooLarge` are the pages that alone pass 100K or the body cap: never sent.
 */
function planBatches(input: Reading & Readonly<{ requestBytesMax: number }>, items: readonly Sendable[]):
  Readonly<{ batches: readonly Batch[]; tooLarge: readonly Sendable[] }> {
  const batches: Batch[] = [];
  const tooLarge: Sendable[] = [];
  const within = (batch: Batch, tokens: number) => batch.inputTokens <= tokens && batch.requestBytes <= input.requestBytesMax;
  let current: Batch | null = null;
  for (const item of items) {
    if (current !== null) {
      const grown = buildBatch(input, [...current.items, item]);
      if (within(grown, WEB_READER_ONE_LIMITS.batchTokensMax)) { current = grown; continue; }
      batches.push(current);
      current = null;
    }
    const alone = buildBatch(input, [item]);
    if (within(alone, WEB_READER_ONE_LIMITS.batchTokensMax)) current = alone;
    else if (within(alone, WEB_READER_ONE_LIMITS.callInputTokensBelow - 1)) batches.push(alone);
    else tooLarge.push(item);
  }
  if (current !== null) batches.push(current);
  return Object.freeze({ batches: Object.freeze(batches), tooLarge: Object.freeze(tooLarge) });
}

/** Task 91j D: a cut-off batch's pages in two halves, in order, the first as near half the text as whole pages allow. */
function halves(items: readonly Sendable[]): readonly (readonly Sendable[])[] {
  const total = items.reduce((sum, item) => sum + item.page.text.length, 0);
  let at = 1;
  let filled = items[0]!.page.text.length;
  while (at < items.length - 1 && filled + items[at]!.page.text.length <= total / 2) {
    filled += items[at]!.page.text.length;
    at += 1;
  }
  return [items.slice(0, at), items.slice(at)];
}

/* ----------------------------------------------------------------- the output room */

/**
 * The output room of one round of reader-1 calls, in tokens: one figure for every call of the round, as they all start
 * together.
 *
 * Each call may ask up to `callOutputTokensMax`. The calls of one pack together never ask for more than the start
 * estimate holds for that pack's reader 1 (`roomLeft`: the estimate's output per reader-1 call, for each call it
 * reserved, less what earlier rounds asked), so the estimate, the gates' admission check and the person's room count
 * exactly what they counted before. A first round keeps, out of that, the preview's floor for each follow-up call the
 * reserve still allows (`callsAfter`), so a cut-off batch's pages can still be sent again. No call asks less than the
 * floor, the room every reader-1 call had before; only a first round already past the reserve may then ask, in all,
 * more than the estimate holds, as it did before. With no estimate behind the caller (`roomLeft` null) each call asks
 * the most.
 */
export function readerOneRoundRoom(input: Readonly<{ calls: number; roomLeft: number | null; callsAfter: number }>): number {
  const most = WEB_READER_ONE_LIMITS.callOutputTokensMax;
  if (input.roomLeft === null) return most;
  const share = Math.floor((input.roomLeft - input.callsAfter * PREVIEW_GLM_GENERATION_TOKEN_FLOOR) / Math.max(1, input.calls));
  return Math.min(most, Math.max(PREVIEW_GLM_GENERATION_TOKEN_FLOOR, share));
}

/* ----------------------------------------------------------------- the replies */

type ReadEntry = Readonly<{ grade: ReaderOneGrade; adds: string; note: string | null; extracts: readonly string[]; examples: readonly string[];
  /** The wording asked for examples and the entry has no such member. */
  examplesNotGiven: boolean }>;

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** One line: every run of spaces and line breaks becomes one space. */
const oneLine = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** The passages of a list as the reader wrote them; one that is no text, or blank, is left out. */
const passagesOf = (list: readonly unknown[] | undefined): readonly string[] =>
  Object.freeze((list ?? []).filter((passage): passage is string => typeof passage === "string" && passage.trim() !== ""));

/**
 * Reader 1's usable entries, by prompt id: the first whole entry of each page sent; anything else dropped (salvage). `examples` is read
 * only when the call's contract asked for it.
 */
function readEntries(value: unknown, promptIds: readonly string[], contract: PromptContract): ReadonlyMap<string, ReadEntry> {
  const entries = new Map<string, ReadEntry>();
  if (!isRecord(value) || !Array.isArray(value.pages)) return entries;
  const sent = new Set(promptIds);
  for (const entry of value.pages as readonly unknown[]) {
    if (!isRecord(entry) || typeof entry.page_id !== "string" || !sent.has(entry.page_id) || entries.has(entry.page_id)) continue;
    const { grade, adds, note, extracts } = entry;
    const asked = webReaderCopiesExamples(contract);
    const examples = asked ? entry.examples : undefined;
    if (typeof grade !== "number" || !Number.isInteger(grade) || grade < 0 || grade > WEB_PROMPT_LIMITS.gradeMax) continue;
    if (typeof adds !== "string" || oneLine(adds) === "") continue;
    if (extracts !== undefined && !Array.isArray(extracts) || examples !== undefined && !Array.isArray(examples)) continue;
    entries.set(entry.page_id, Object.freeze({
      grade: grade as ReaderOneGrade,
      adds: oneLine(adds),
      // A page with no note keeps its reading: the note is what people read, never a reason to send the page again.
      note: typeof note === "string" && oneLine(note) !== "" ? oneLine(note) : null,
      extracts: passagesOf(extracts),
      examples: passagesOf(examples),
      examplesNotGiven: asked && examples === undefined
    }));
  }
  return entries;
}

const refusedSchema = (path: string, code: typeof WEB_REPLY_IDS_INCOMPLETE): ContentClassification => Object.freeze({
  parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify([{ code: "custom", path: [path], message: code }])
});

/**
 * Reader 1's classifier: a reply with at least one usable entry passes (code salvages the rest); none is refused. `contract` is the one
 * the call asked; by default today's.
 */
export function classifyReadAllReply(content: string, promptIds: readonly string[], reply?: ModelReplyFacts,
  contract: PromptContract = WEB_READ_ALL_V3_PROMPT_CONTRACT): ContentClassification {
  const decoded = decodeModelJson(content, reply);
  if (!decoded.ok) return Object.freeze({ parseStatus: "PARSE_FAILED", parseError: "WEB_READ_ALL_REPLY_NOT_JSON" });
  if (readEntries(decoded.value, promptIds, contract).size === 0) return refusedSchema("pages", WEB_REPLY_IDS_INCOMPLETE);
  return parsedWithRepairs(decodedRepairsOf(decoded));
}

/** The pick's usable ids: each one shown, once, in reply order. */
function pickedIds(value: unknown, promptIds: readonly string[]): readonly string[] {
  if (!isRecord(value) || !Array.isArray(value.top)) return Object.freeze([]);
  const shown = new Set(promptIds);
  return Object.freeze([...new Set((value.top as readonly unknown[])
    .filter((id): id is string => typeof id === "string" && shown.has(id)))]);
}

/** The pick's classifier: a reply naming at least one page shown passes (code completes it); none is refused. */
export function classifyPickReply(content: string, promptIds: readonly string[], reply?: ModelReplyFacts): ContentClassification {
  const decoded = decodeModelJson(content, reply);
  if (!decoded.ok) return Object.freeze({ parseStatus: "PARSE_FAILED", parseError: "WEB_PICK_REPLY_NOT_JSON" });
  if (pickedIds(decoded.value, promptIds).length === 0) return refusedSchema("top", WEB_REPLY_IDS_INCOMPLETE);
  return parsedWithRepairs(decodedRepairsOf(decoded));
}

/** The normalised finish reason of a reply cut off at its output room (`PROVIDER_FINISH_REASON_LENGTH`). */
const CUT_OFF_FINISH_REASON = "length";

/**
 * Calls asked together, each awaited to its end before the first failure is thrown. A reader's answer is sealed with the web step's own
 * cipher as it lands, and the step closes that cipher when it ends: a call left behind by a refused one beside it (the month wall) would
 * be paid for, could not be saved, and would be bought again by the copy that goes on.
 */
export async function everyCallEnded<T>(calls: readonly Promise<T>[]): Promise<T[]> {
  const ended = await Promise.allSettled(calls);
  return ended.map((entry) => {
    if (entry.status === "rejected") throw entry.reason;
    return entry.value;
  });
}

/**
 * Task 91j D: the whole entries of the list under `listKey` in a reply cut off at its output room, each read strictly as
 * JSON, in reply order. The reply must open with its object (after one opening code fence at most); the list is the
 * root object's own member. An entry the cut reached, an entry that is not strict JSON and anything outside that list
 * are left out. One linear pass (model text is untrusted, CI-1b), then one strict parse per whole entry.
 */
export function cutReplyWholeEntries(content: string, listKey: string): readonly unknown[] {
  const found: unknown[] = [];
  let text = content.trimStart();
  if (text.startsWith("```")) {
    const line = text.indexOf("\n");
    text = line < 0 ? "" : text.slice(line + 1).trimStart();
  }
  if (!text.startsWith("{")) return Object.freeze(found);
  type Frame = { kind: "object" | "array"; expectKey: boolean };
  const stack: Frame[] = [];
  let rootKey: string | null = null;
  let rootValueKey: string | null = null;
  let listDepth = -1;
  let entryStart = -1;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index]!;
    const top = stack.at(-1);
    if (character === "\"") {
      let cursor = index + 1;
      for (let escaped = false; cursor < text.length; cursor += 1) {
        const inner = text[cursor]!;
        if (escaped) escaped = false;
        else if (inner === "\\") escaped = true;
        else if (inner === "\"") break;
      }
      if (cursor >= text.length) break;
      if (stack.length === 1 && top!.expectKey) rootKey = text.slice(index + 1, cursor);
      index = cursor;
      continue;
    }
    if (character === "{") {
      if (listDepth >= 0 && stack.length === listDepth) entryStart = index;
      stack.push({ kind: "object", expectKey: true });
    } else if (character === "[") {
      if (stack.length === 1 && listDepth < 0 && rootValueKey === listKey) listDepth = stack.length + 1;
      stack.push({ kind: "array", expectKey: false });
    } else if (character === "}" || character === "]") {
      stack.pop();
      if (listDepth >= 0 && stack.length === listDepth - 1) break;
      if (character === "}" && entryStart >= 0 && stack.length === listDepth) {
        try { found.push(JSON.parse(text.slice(entryStart, index + 1))); } catch { /* a broken entry is left out */ }
        entryStart = -1;
      }
    } else if (character === ":" && top?.kind === "object") {
      top.expectKey = false;
      if (stack.length === 1) rootValueKey = rootKey;
    } else if (character === "," && top?.kind === "object") {
      top.expectKey = true;
      if (stack.length === 1) rootValueKey = null;
    }
  }
  return Object.freeze(found);
}

type Asked =
  | Readonly<{ kind: "ANSWERED"; value: unknown; maker: string; rawArtifactRef: string }>
  /** Task 91j D: a reply cut off at its output room, its value the whole page entries written before the cut. */
  | Readonly<{ kind: "CUT_OFF"; value: unknown; maker: string; rawArtifactRef: string }>
  | Readonly<{ kind: "UNAVAILABLE" }>;

/**
 * One call through the port; on an answer, the value the classifier accepted, read as it read it. On a cut-off (the port's
 * `cutOff`), the whole entries of the last cut reply the classifier saw, as `{ pages }` (none when it saw none).
 */
async function ask(call: ReaderOneCall, request: Omit<ReaderOneCallRequest, "classifyContent" | "thinking">,
  classify: (content: string, reply: ModelReplyFacts | undefined) => ContentClassification): Promise<Asked> {
  const remembered = rememberingAcceptedReply(classify);
  let cutReply: string | null = null;
  const classifyContent = (content: string, reply?: ModelReplyFacts): ContentClassification => {
    if (reply?.finishReason === CUT_OFF_FINISH_REASON) cutReply = content;
    return remembered.classifyContent(content, reply);
  };
  const outcome = await call(Object.freeze({ ...request, thinking: WEB_READER_ONE_THINKING, classifyContent }));
  if (outcome.kind === "UNAVAILABLE") {
    if (outcome.cutOff === undefined) return Object.freeze({ kind: "UNAVAILABLE" });
    return Object.freeze({ kind: "CUT_OFF", value: { pages: cutReply === null ? [] : cutReplyWholeEntries(cutReply, "pages") },
      maker: outcome.cutOff.maker, rawArtifactRef: outcome.cutOff.rawArtifactRef });
  }
  const decoded = decodeModelJson(outcome.content, remembered.acceptedAs(outcome.content).reply);
  return Object.freeze({ kind: "ANSWERED", value: decoded.ok ? decoded.value : null, maker: outcome.maker, rawArtifactRef: outcome.rawArtifactRef });
}

/* ----------------------------------------------------------------- the step */

const byGrade = (pages: readonly ReaderOnePageRead[]): readonly ReaderOnePageRead[] =>
  pages.map((page, index) => ({ page, index })).sort((a, b) => b.page.grade - a.page.grade || a.index - b.index).map(({ page }) => page);

/** Reader 1 over one path's pages (in search order), then its top pick. */
export async function readAllPages(input: Readonly<{
  answerIndex: number;
  question: string;
  answer: string;
  /** The name of the language the site is shown in: reader 1 writes its lines in it (owner Q8). */
  siteLanguage: string;
  topCount: WebTopCount;
  pages: readonly ReaderOnePage[];
  call: ReaderOneCall;
  /**
   * W4-2 (a dig): pages reader 1 already read in this investigation, by page id: their grade, line, copied passages and
   * the reader's maker, reused and never sent again. They still join the pick, by their grade and line. Code checks the
   * passages again on the page text given here (a page fetched again after its text was wiped may have changed).
   */
  known?: ReadonlyMap<string, ReaderOneKnownReading>;
  /** The call's body cap, less headroom; the STANDARD tier's by default. */
  requestBytesMax?: number;
  /**
   * Task 91j D: the reader-1 calls the start estimate reserved for this pack (`webSitesOf`'s readerOneCallsPerPack): no
   * follow-up call is sent past it. Absent: no bound (a caller with no estimate behind it).
   */
  callsMax?: number;
  /**
   * Intent first, part 2: the reading calls' contract, a result debate's path step's web.read-all.result.v1 (wording G, v3's form), or
   * web.read-all.result.v2, which also asks for complete examples (Task 27). Absent: today's web.read-all.v3 (a first debate, a dig,
   * "Add to researched", every other path debate). The pick is always today's.
   */
  contract?: PromptContract;
  /** What the person asked for: given with the contract that copies examples, whose text names it, and with no other. */
  wanted?: string;
}>): Promise<ReaderOnePathResult> {
  if (new Set(input.pages.map((page) => page.pageId)).size !== input.pages.length
    || input.pages.some((page) => page.pageId.trim() === "")) {
    throw new TypedDomainError("WEB_READER_PAGES_INVALID", "Each page is given once, by its id");
  }
  const contract = input.contract ?? WEB_READ_ALL_V3_PROMPT_CONTRACT;
  if (webReaderCopiesExamples(contract) ? (input.wanted ?? "").trim() === "" : input.wanted !== undefined) {
    throw new TypedDomainError("WEB_READER_PAGES_INVALID",
      "A reader that copies complete examples is told what the person asked for, and no other reader is");
  }
  // Short prompt ids, by search order: the same on a follow-up and on a resumed run, so replies map back and replay.
  const allItems: readonly Sendable[] = input.pages.map((page, index) => Object.freeze({
    page, promptId: `p${String(index + 1)}`, ref: webPageTextRef(page.pageId, page.textDigest)
  }));
  const shape = { question: input.question, answer: input.answer, siteLanguage: input.siteLanguage, contract, wanted: input.wanted ?? null,
    requestBytesMax: input.requestBytesMax ?? WEB_READER_ONE_LIMITS.requestBytesMax };
  const results = new Map<string, ReaderOnePageResult>();
  const calls: ReaderOneCallRecord[] = [];
  for (const item of allItems) {
    const known = input.known?.get(item.page.pageId);
    if (known === undefined) continue;
    const checked = checkVerbatimExtracts(item.page.text, known.extracts);
    results.set(item.page.pageId, Object.freeze({ pageId: item.page.pageId, outcome: "READ", grade: known.grade, adds: known.adds, note: known.note,
      extracts: checked.kept, extractsDropped: checked.dropped.length, examples: Object.freeze([]), maker: known.maker,
      rawArtifactRef: REUSED_READING, callSiteKey: REUSED_READING }));
  }
  const items = allItems.filter((item) => !results.has(item.page.pageId));

  const notRead = (item: Sendable, reason: ReaderOnePageNotRead["reason"]) =>
    results.set(item.page.pageId, Object.freeze({ pageId: item.page.pageId, outcome: "NOT_READ", reason }));
  const first = planBatches(shape, items);
  for (const item of first.tooLarge) notRead(item, "TOO_LARGE");
  // Each batch with the reason its pages stay unread should a follow-up past the reserved calls not be sent.
  let planned: readonly Readonly<{ batch: Batch; unsent: "LEFT_OUT_OF_REPLY" | "CALL_UNAVAILABLE" }>[] =
    first.batches.map((batch) => Object.freeze({ batch, unsent: "LEFT_OUT_OF_REPLY" as const }));
  const order = new Map(items.map((item, index) => [item.page.pageId, index]));
  const inSearchOrder = (list: readonly Sendable[]) => [...list].sort((a, b) => order.get(a.page.pageId)! - order.get(b.page.pageId)!);
  let nextIndex = 0;
  let examplesNotGiven = 0;
  // The output the start estimate holds for this pack's reader-1 calls, less what was asked so far; null: no estimate.
  let roomLeft = input.callsMax === undefined ? null : input.callsMax * WEB_CALL_ALLOWANCES.readerOneOutputTokens;
  for (let round = 0; round <= WEB_READER_ONE_LIMITS.followUpRounds; round += 1) {
    // Task 91j D: a follow-up call is sent only within the reader-1 calls the start estimate reserved for the pack.
    if (round > 0 && input.callsMax !== undefined) {
      const room = Math.max(0, input.callsMax - nextIndex);
      for (const { batch, unsent } of planned.slice(room)) for (const item of batch.items) notRead(item, unsent);
      planned = planned.slice(0, room);
    }
    if (planned.length === 0) break;
    const lastRound = round === WEB_READER_ONE_LIMITS.followUpRounds;
    const callsAfter = lastRound || input.callsMax === undefined ? 0 : Math.max(0, input.callsMax - nextIndex - planned.length);
    const outputRoom = readerOneRoundRoom({ calls: planned.length, roomLeft, callsAfter });
    if (roomLeft !== null) roomLeft -= outputRoom * planned.length;
    const keyed = planned.map(({ batch }) => ({ batch, callSiteKey: webReadAllCallSiteKey(input.answerIndex, nextIndex++) }));
    const answers = await everyCallEnded(keyed.map(({ batch, callSiteKey }) => {
      const promptIds = batch.items.map((item) => item.promptId);
      return ask(input.call, { callSiteKey, contractId: contract.contractId, packet: batch.packet,
        vendorPacketOf: batch.vendorPacketOf, inputTokens: batch.inputTokens, outputRoom },
      (content, reply) => classifyReadAllReply(content, promptIds, reply, contract));
    }));
    const leftOut: Sendable[] = [];
    const cutRests: Array<Readonly<{ batch: Batch; rest: readonly Sendable[] }>> = [];
    keyed.forEach(({ batch, callSiteKey }, at) => {
      const answer = answers[at]!;
      calls.push(Object.freeze({ callSiteKey, outcome: answer.kind === "ANSWERED" ? "ANSWERED" : "UNAVAILABLE",
        pageIds: Object.freeze(batch.items.map((item) => item.page.pageId)) }));
      if (answer.kind === "UNAVAILABLE") {
        for (const item of batch.items) notRead(item, "CALL_UNAVAILABLE");
        return;
      }
      const cut = answer.kind === "CUT_OFF";
      const rest: Sendable[] = [];
      const entries = readEntries(answer.value, batch.items.map((item) => item.promptId), contract);
      for (const item of batch.items) {
        const entry = entries.get(item.promptId);
        if (entry === undefined) {
          if (lastRound) notRead(item, cut ? "CALL_UNAVAILABLE" : "LEFT_OUT_OF_REPLY");
          else (cut ? rest : leftOut).push(item);
          continue;
        }
        if (entry.examplesNotGiven) examplesNotGiven += 1;
        const checked = checkVerbatimExtracts(item.page.text, entry.extracts);
        results.set(item.page.pageId, Object.freeze({
          pageId: item.page.pageId, outcome: "READ", grade: entry.grade, adds: entry.adds, note: entry.note,
          extracts: checked.kept, extractsDropped: checked.dropped.length, examples: entry.examples,
          maker: answer.maker, rawArtifactRef: answer.rawArtifactRef, callSiteKey
        }));
      }
      if (rest.length > 0) cutRests.push(Object.freeze({ batch, rest }));
    });
    // A page left out is sent again in a follow-up carrying only the pages left out, in search order. Task 91j D: the pages
    // a cut-off reply did not reach go on their own: the batch in two halves when nothing was kept (a single page is not sent
    // again: the same page alone would be cut off again), else the rest as one smaller batch. Each piece is a part of a
    // batch already within every cap, so it is too.
    const again = planBatches(shape, inSearchOrder(leftOut));
    for (const item of again.tooLarge) notRead(item, "TOO_LARGE");
    const next: Array<Readonly<{ batch: Batch; unsent: "LEFT_OUT_OF_REPLY" | "CALL_UNAVAILABLE" }>> =
      again.batches.map((batch) => Object.freeze({ batch, unsent: "LEFT_OUT_OF_REPLY" as const }));
    for (const { batch, rest } of cutRests) {
      if (rest.length === batch.items.length && rest.length < 2) { for (const item of rest) notRead(item, "CALL_UNAVAILABLE"); continue; }
      const pieces = rest.length === batch.items.length ? halves(rest) : [rest];
      for (const piece of pieces) next.push(Object.freeze({ batch: buildBatch(shape, piece), unsent: "CALL_UNAVAILABLE" as const }));
    }
    planned = next.sort((a, b) => order.get(a.batch.items[0]!.page.pageId)! - order.get(b.batch.items[0]!.page.pageId)!);
  }

  const pages = Object.freeze(input.pages.map((page) => results.get(page.pageId)!));
  // Only a page that helps (grade 1 or more) can be a top page; readers 2 and 3 never spend on a grade 0.
  const helpful = pages.filter((page): page is ReaderOnePageRead => page.outcome === "READ" && page.grade > 0);
  let top: readonly string[];
  let topChosenBy: ReaderOneTopChosenBy;
  if (helpful.length <= input.topCount) {
    top = byGrade(helpful).map((page) => page.pageId);
    topChosenBy = "NO_PICK_NEEDED";
  } else {
    const promptIdOf = new Map(allItems.map((item) => [item.page.pageId, item.promptId]));
    const pageIdOf = new Map(allItems.map((item) => [item.promptId, item.page.pageId]));
    const shown = helpful.map((page) => promptIdOf.get(page.pageId)!);
    const titled = new Map(input.pages.map((page) => [page.pageId, page]));
    const material = webPickV2MaterialFields({ question: input.question, answer: input.answer, topCount: input.topCount,
      pages: helpful.map((page) => ({ pageId: promptIdOf.get(page.pageId)!, title: titled.get(page.pageId)!.title,
        site: titled.get(page.pageId)!.site, grade: page.grade, adds: page.adds })) });
    const packet = buildFramedPrompt({ contract: WEB_PICK_V2_PROMPT_CONTRACT, material }).packet;
    const callSiteKey = webPickCallSiteKey(input.answerIndex);
    const answer = await ask(input.call, { callSiteKey, contractId: WEB_PICK_V2_PROMPT_CONTRACT.contractId, packet,
      vendorPacketOf: (sent) => guarded(sent), inputTokens: estimateWindowTokens(packet.messages) },
    (content, reply) => classifyPickReply(content, shown, reply));
    calls.push(Object.freeze({ callSiteKey, outcome: answer.kind === "ANSWERED" ? "ANSWERED" : "UNAVAILABLE",
      pageIds: Object.freeze(helpful.map((page) => page.pageId)) }));
    const picked = answer.kind === "ANSWERED" ? pickedIds(answer.value, shown).slice(0, input.topCount).map((id) => pageIdOf.get(id)!) : [];
    const rest = byGrade(helpful).map((page) => page.pageId).filter((id) => !picked.includes(id));
    top = [...picked, ...rest].slice(0, input.topCount);
    topChosenBy = answer.kind !== "ANSWERED" ? "GRADE_ORDER" : picked.length === input.topCount ? "PICK" : "PICK_COMPLETED_BY_GRADE";
  }
  return Object.freeze({
    answerIndex: input.answerIndex,
    pages,
    top: Object.freeze([...top]),
    topChosenBy,
    otherPageIds: Object.freeze(input.pages.map((page) => page.pageId).filter((id) => !top.includes(id))),
    calls: Object.freeze(calls),
    examplesNotGiven
  });
}
