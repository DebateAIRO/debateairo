/**
 * WHICH TWO TEXTS COLLIDED: one debate's kept web texts, searched for the shapes that made the passage swap refuse a prompt.
 *
 * Plain words. Before a prompt goes on record, each passage in it is swapped for its reference, and swapping back must give the
 * same bytes (packages/providers/src/sent-form.ts). Before the swap took only whole texts, three shapes made it refuse:
 * 1. a text in the prompt that ends with a straight quotation mark followed by a whole passage (`Sursa spune "<passage>`);
 * 2. a passage that ends with a straight quotation mark followed by another passage, when the other one was held first;
 * 3. a one-word passage equal to a word of the prompt's own envelope (`content`, `fields`, a field's name such as `sources`).
 * A debate's passages and page texts go once nothing runs on it; what stays is each passage's shown quote (its first 120
 * characters, spaces made single, cut at a word with "…"), the pages' link, site, title and date, the readers' notes, and the
 * search words. Beside them it reads the debate's own texts that later prompts are built from: the question, every point's
 * words (the positions the replies argue, the points the reviewer and the path answers read), the values of each saved reply,
 * and the start paths' words. This file opens those under the debate's own key, in memory only, and looks for the three shapes
 * in them.
 *
 * What it can and cannot tell. A collision happened between whole passages; a shown quote that ends with "…" is only the start
 * of one. When both texts are whole (a passage still stored, or a shown quote that was not cut), the shape is checked exactly, up
 * to spacing, and then confirmed by building the smallest prompt that carries the two texts (the real frame builder), recording
 * it with the swap as it was before the fix, and asking the real check (`packetWithPageTexts`, and the frame's door): such a
 * candidate is "sure". When one of the two is only a start, the kept part can fit the shape while the lost part decides it: such
 * a candidate is "possible", and it is never put to the check. A web reader's saved reply the sweep took, the map's chosen
 * words and the reviews' reasons are not read. Finding none does not show that none happened.
 *
 * It reads in one read-only transaction and writes nothing. Texts reach the terminal only when the operator asks
 * (`--show-texts`), each cut to 120 characters; otherwise only labels, ids, lengths, positions and codes. Every decision lives
 * in the exported functions, which tests/unit/collided-quotes.test.ts drives without a database; the real read and opening run
 * in tests/integration/collided-quotes-database.test.ts.
 */
import { WEB_CONTRACT_LIMITS } from "@debateai/contract";
import type { ContentCarrier, CryptoEnvelope } from "@debateai/crypto";
import {
  PostgresPassageRetentionRepository,
  PostgresWebEvidenceRepository,
  WEB_EVIDENCE_CARRIERS,
  WEB_SHOWN_QUOTE_CARRIER,
  decryptLeasedContentForRun,
  prepareLeasedContentEncryptionForRun,
  webExtractTextRef,
  type LeasedPreparedRunContentCipher,
  type Pool,
  type WebEvidenceRead,
  type WebShownQuoteRead
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import {
  PROVIDER_SENT_FORM_INVALID,
  assertFramedPrompt,
  buildFramedPrompt,
  packetWithPageTexts,
  packetWithPassageRefs,
  type PromptPacket
} from "@debateai/providers";
import type { PoolClient } from "pg";

/** How long one statement may run on the command's connections. */
export const COLLIDED_QUOTES_STATEMENT_TIMEOUT_MS = 30_000 as const;
/** How long the opening waits for the debate's content lease (only an erasure holds it against readers). */
export const COLLIDED_QUOTES_OPEN_WAIT_MS = 10_000 as const;
/** The most characters of one text the terminal shows, and only with `--show-texts`. */
export const COLLIDED_QUOTES_SHOWN_CHARS = WEB_CONTRACT_LIMITS.quoteMaxChars;
/** What a check that refused nothing answers. */
export const COLLIDED_QUOTES_PASSED = "PASSED" as const;
/** The codes that mean the debate's texts are gone: its key or its owner is gone, or it was erased. */
const GONE_CODES: ReadonlySet<string> = new Set(["RUN_CONTENT_KEY_UNRESOLVED", "PRIVATE_CONTENT_ERASED", "OWNER_REF_UNRESOLVED"]);

const MARK = "\"";
const CUT_MARK = "…";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const CODE = /^[A-Z][A-Z0-9_]{2,95}$/u;

export type CollidedQuotesRequest = Readonly<{ runId: string; showTexts: boolean; dryRun: boolean }>;

/**
 * The arguments as a request, or null when they cannot be read: one debate's run id (a uuid), and the flags `--show-texts`
 * (print the texts, each cut to 120 characters) and `--dry-run` (count the kept rows, open nothing), each at most once and not
 * both: a dry run opens no text to show.
 */
export function parseCollidedQuotesArgs(args: readonly string[]): CollidedQuotesRequest | null {
  let runId: string | null = null, showTexts = false, dryRun = false;
  for (const arg of args) {
    if (arg === "--show-texts") {
      if (showTexts) return null;
      showTexts = true;
    } else if (arg === "--dry-run") {
      if (dryRun) return null;
      dryRun = true;
    } else {
      if (runId !== null || !UUID.test(arg.toLowerCase())) return null;
      runId = arg.toLowerCase();
    }
  }
  if (runId === null || (showTexts && dryRun)) return null;
  return Object.freeze({ runId, showTexts, dryRun });
}

/* ----------------------------------------------------------------- the kept texts */

/** How much of its passage a held quote is: the passage itself (still stored), a shown quote that is all of it, or only its start. */
export type QuoteHolding = "PASSAGE" | "WHOLE" | "START";
export type HeldQuote = Readonly<{ label: string; extractId: string; pageId: string; text: string; holding: QuoteHolding }>;
/**
 * Another kept text that a prompt may carry: one of the web step (a page's title, site, link or date, a reader's note or leads,
 * a search's words), or one of the debate's own (its question, a point's words, a value of an AI's saved reply, a path's
 * title, question, viewpoint or own words). `about` names it without its words: what it is, its id, and for a point the
 * position it argues and the AI that wrote it.
 */
export type OtherTextKind = "WEB" | "QUESTION" | "POINT" | "REPLY" | "PATH";
export type OtherText = Readonly<{ kind: OtherTextKind; name: string; ownerId: string; text: string; about: string }>;
/** How many of the debate's own texts were read, and what was not there. */
export type DebateTextCounts = Readonly<{
  question: number;
  positions: number;
  points: number;
  /** Saved replies opened: the AIs' own, and the web readers' still in their store. */
  replies: number;
  /** Web readers' replies whose text the passage sweep took: only their reference is left. */
  repliesGone: number;
  /** Saved replies that hold no text to read (none kept, or not a text). */
  repliesUnread: number;
  paths: number;
}>;
export type KeptWebTexts = Readonly<{
  quotes: readonly HeldQuote[];
  others: readonly OtherText[];
  /** How many pages the step stored, quoted or not. */
  pagesStored: number;
  /** The debate's own texts read beside the web step's; null when they were not read. */
  debate?: DebateTextCounts | null;
}>;

/** A shown quote ending with the cut mark may be only the start of its passage; any other is all of it, spaces made single. */
export function holdingOfShownQuote(shown: string): QuoteHolding {
  return shown.endsWith(CUT_MARK) ? "START" : "WHOLE";
}

/** What is known of a quote's passage: all of it, or (for a start) the start without the cut mark. */
const knownOf = (quote: HeldQuote): string => quote.holding === "START" ? quote.text.slice(0, -CUT_MARK.length) : quote.text;
const isWhole = (quote: HeldQuote): boolean => quote.holding !== "START";

/** The order the packs hold their quotes in: path, then number (`S2-10` after `S2-9`); any other label after them, by text. */
export function compareLabels(left: string, right: string): number {
  const parts = (label: string): readonly number[] | null => {
    const match = /^S(\d{1,4})-(\d{1,4})$/u.exec(label);
    return match === null ? null : [Number(match[1]), Number(match[2])];
  };
  const [one, other] = [parts(left), parts(right)];
  if (one !== null && other !== null) return one[0]! - other[0]! || one[1]! - other[1]!;
  if (one !== null) return -1;
  if (other !== null) return 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Every text an opened value holds, each named by its place (`title`, `leads.2`), at most `deepest` levels down. */
function textsOf(value: unknown, name: string, depth = 0, deepest = 3): readonly Readonly<{ name: string; text: string }>[] {
  if (typeof value === "string") return [{ name, text: value }];
  if (depth >= deepest || typeof value !== "object" || value === null) return [];
  const entries = Array.isArray(value) ? value.map((item, at) => [String(at + 1), item] as const) : Object.entries(value);
  return entries.flatMap(([key, item]) => textsOf(item, `${name}.${key}`, depth + 1, deepest));
}
const webText = (text: Readonly<{ name: string; text: string }>, ownerId: string): OtherText =>
  Object.freeze({ kind: "WEB", name: text.name, ownerId, text: text.text, about: `the ${text.name} of ${ownerId}` });

const quoteOf = (opened: unknown): string | null => {
  const quote = typeof opened === "object" && opened !== null ? (opened as { quote?: unknown }).quote : undefined;
  return typeof quote === "string" ? quote : null;
};

/** Opens one sealed value of the debate (carrier, row id, envelope), or throws the opening's coded error. */
export type OpenSealed = (carrier: ContentCarrier, primaryKey: string, envelope: CryptoEnvelope | null) => unknown;

/**
 * The debate's kept texts, opened with `open`: each label's passage while it is stored, else its shown quote; and every other
 * text of its pages, readings and searches. A value that does not open to text is left out.
 */
export function keptWebTextsOf(evidence: WebEvidenceRead, shown: readonly WebShownQuoteRead[], open: OpenSealed): KeptWebTexts {
  const quotes = new Map<string, HeldQuote>();
  for (const extract of evidence.extracts) {
    const passage = quoteOf(open(WEB_EVIDENCE_CARRIERS.extract, extract.extract_id, extract.content));
    if (passage !== null) {
      quotes.set(extract.label, Object.freeze({ label: extract.label, extractId: extract.extract_id, pageId: extract.page_id,
        text: passage, holding: "PASSAGE" }));
    }
  }
  for (const row of shown) {
    if (quotes.has(row.label)) continue;
    const quote = quoteOf(open(WEB_SHOWN_QUOTE_CARRIER, row.extract_id, row.content));
    if (quote !== null) {
      quotes.set(row.label, Object.freeze({ label: row.label, extractId: row.extract_id, pageId: row.page_id, text: quote,
        holding: holdingOfShownQuote(quote) }));
    }
  }
  const others: OtherText[] = [
    ...evidence.pages.flatMap((page) => textsOf(open(WEB_EVIDENCE_CARRIERS.page, page.page_id, page.content), "page")
      .map((text) => webText(text, page.page_id))),
    ...evidence.readings.flatMap((reading) => reading.content === null ? []
      : textsOf(open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content), `reader${String(reading.reader)}`)
        .map((text) => webText(text, reading.page_id))),
    ...evidence.searches.flatMap((search) => search.content === null ? []
      : textsOf(open(WEB_EVIDENCE_CARRIERS.search, search.search_id, search.content), "search")
        .map((text) => webText(text, search.search_id)))
  ];
  return Object.freeze({
    quotes: Object.freeze([...quotes.values()].sort((one, other) => compareLabels(one.label, other.label))),
    others: Object.freeze(others.filter((other) => other.text !== "")),
    pagesStored: evidence.pages.length
  });
}

/* ----------------------------------------------------------------- the debate's own texts */

/** One point of the debate as core.node keeps it, with the AI that wrote it (its reply's maker). */
export type DebateNodeRow = Readonly<{
  node_id: string; claim_text: string | null; content_ciphertext: CryptoEnvelope | null; parent_node_id: string | null;
  child_kind: string | null; generation_status: string; maker: string | null;
}>;
/** One saved reply of the debate as ledger.raw_artifact keeps it. */
export type DebateReplyRow = Readonly<{ raw_artifact_id: string; raw_text: string | null; content_ciphertext: CryptoEnvelope | null; maker: string | null }>;
/** One path of the debate's start set (0159's reader), its words sealed. */
export type DebatePathRow = Readonly<{ path_id: string; content: CryptoEnvelope }>;
/** The debate's own sealed rows a later prompt is built from, read in the clear before anything is opened. */
export type DebateRows = Readonly<{
  question: Readonly<{ question_line: string | null; content_ciphertext: CryptoEnvelope | null }> | null;
  nodes: readonly DebateNodeRow[];
  replies: readonly DebateReplyRow[];
  /** The web readers' saved replies still in their store (0139), by the reply's artifact id. */
  webReplies: readonly Readonly<{ artifact_id: string; content: CryptoEnvelope }>[];
  paths: readonly DebatePathRow[];
}>;

const WEB_REPLY_REF = /^web-reply-text:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/u;
/** The deepest a reply's value is read: an answer's list of points, each with its fields, and a little more. */
const REPLY_DEPTH = 6;

/** A reply's text as values: its JSON's texts when it reads as JSON (whole, or between its first `{` and last `}`), else all of it. */
function replyValues(raw: string): readonly Readonly<{ name: string; text: string }>[] {
  for (const candidate of [raw, raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1)]) {
    if (candidate === "") continue;
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === "object" && parsed !== null) return textsOf(parsed, "reply", 0, REPLY_DEPTH);
    } catch {
      // Not JSON as it stands: the next candidate, or the whole text.
    }
  }
  return [{ name: "reply", text: raw }];
}

/**
 * The debate's own texts that later prompts are built from, opened with `open`: the question (core.run), every point's words
 * (core.node: the positions the replies argue, the points the reviewer reads, the points raised a path answer reads), the
 * values of every saved reply (ledger.raw_artifact; a web reader's reply from its own store while the sweep has not taken it),
 * and each start path's title, question, viewpoints and own words (0159). Each is named by what it is, never by its words.
 */
export function debateTextsOf(runId: string, rows: DebateRows, open: OpenSealed):
  Readonly<{ texts: readonly OtherText[]; counts: DebateTextCounts }> {
  const texts: OtherText[] = [];
  let question = 0, replies = 0, repliesGone = 0, repliesUnread = 0;
  if (rows.question !== null) {
    const opened = open("core.run", runId, rows.question.content_ciphertext) ?? { questionLine: rows.question.question_line };
    const line = typeof opened === "object" && opened !== null ? (opened as { questionLine?: unknown }).questionLine : undefined;
    if (typeof line === "string") {
      question = 1;
      texts.push(Object.freeze({ kind: "QUESTION", name: "question", ownerId: runId, text: line, about: "the question" }));
    }
  }
  const nodes = new Map(rows.nodes.map((node) => [node.node_id, node] as const));
  const rootOf = (node: DebateNodeRow): string => {
    let at = node;
    for (let step = 0; step < 64 && at.parent_node_id !== null; step += 1) {
      const parent = nodes.get(at.parent_node_id);
      if (parent === undefined) break;
      at = parent;
    }
    return at.node_id;
  };
  let positions = 0, points = 0;
  for (const node of rows.nodes) {
    const opened = node.content_ciphertext === null ? { claimText: node.claim_text } : open("core.node", node.node_id, node.content_ciphertext);
    const words = typeof opened === "object" && opened !== null ? (opened as { claimText?: unknown }).claimText : undefined;
    if (typeof words !== "string") continue;
    const by = node.maker === null ? "" : `, by ${node.maker}`;
    const stale = node.generation_status === "stale" ? ", stale" : "";
    if (node.parent_node_id === null) {
      positions += 1;
      texts.push(Object.freeze({ kind: "POINT", name: "position", ownerId: node.node_id, text: words,
        about: `the position ${node.node_id} (a root${by}${stale})` }));
    } else {
      points += 1;
      texts.push(Object.freeze({ kind: "POINT", name: "point", ownerId: node.node_id, text: words,
        about: `the point ${node.node_id} (${node.child_kind ?? "a point"} of ${node.parent_node_id}, under the position ${rootOf(node)}${by}${stale})` }));
    }
  }
  const stored = new Map(rows.webReplies.map((reply) => [reply.artifact_id, reply] as const));
  for (const reply of rows.replies) {
    const opened = reply.content_ciphertext === null ? { rawText: reply.raw_text } : open("ledger.raw_artifact", reply.raw_artifact_id, reply.content_ciphertext);
    let raw = typeof opened === "object" && opened !== null ? (opened as { rawText?: unknown }).rawText : undefined;
    const ref = typeof raw === "string" ? WEB_REPLY_REF.exec(raw) : null;
    if (ref !== null) {
      const kept = stored.get(ref[1]!);
      if (kept === undefined) {
        repliesGone += 1;
        continue;
      }
      raw = open("identity.web_reply_text", kept.artifact_id, kept.content);
    }
    if (typeof raw !== "string" || raw === "") {
      repliesUnread += 1;
      continue;
    }
    replies += 1;
    const by = reply.maker === null ? "" : ` (${reply.maker})`;
    for (const value of replyValues(raw)) {
      texts.push(Object.freeze({ kind: "REPLY", name: value.name, ownerId: reply.raw_artifact_id, text: value.text,
        about: `the reply ${reply.raw_artifact_id}${by}, its value ${value.name}` }));
    }
  }
  for (const path of rows.paths) {
    for (const value of textsOf(open("core.start_path", path.path_id, path.content), "path", 0, 4)) {
      texts.push(Object.freeze({ kind: "PATH", name: value.name, ownerId: path.path_id, text: value.text,
        about: `the path ${path.path_id}, its ${value.name.replace(/^path\./u, "")}` }));
    }
  }
  return Object.freeze({
    texts: Object.freeze(texts.filter((text) => text.text !== "")),
    counts: Object.freeze({ question, positions, points, replies, repliesGone, repliesUnread, paths: rows.paths.length })
  });
}

/* ----------------------------------------------------------------- the three shapes */

/**
 * Where `longer` ends with a straight quotation mark and then all of `quote`: the index of that mark, and whether it is sure.
 * Both are what is known of them; `longerWhole` and `quoteWhole` say whether that is all of the text or only its start.
 * - Both whole: `longer` ends with the mark and the quote, exactly. Sure (up to spacing, as the shown quotes keep it).
 * - `longer` whole, the quote only a start: what follows a mark in `longer` begins with that start and goes on: possible.
 * - `longer` only a start: what follows a mark in its kept part (at least one character) agrees with the quote as far as
 *   both go, and the quote, if whole, goes on past it (`longer` goes on past its kept part): possible.
 */
export function quoteAfterMark(longer: string, longerWhole: boolean, quote: string, quoteWhole: boolean):
  readonly Readonly<{ at: number; sure: boolean }>[] {
  if (quote === "" || longer === "") return [];
  if (longerWhole && quoteWhole) {
    return longer.endsWith(MARK + quote) ? [{ at: longer.length - quote.length - 1, sure: true }] : [];
  }
  const found: { at: number; sure: boolean }[] = [];
  for (let at = longer.indexOf(MARK); at >= 0; at = longer.indexOf(MARK, at + 1)) {
    const after = longer.slice(at + 1);
    const fits = longerWhole
      ? after.length > quote.length && after.startsWith(quote)
      : after !== "" && (quoteWhole ? quote.length > after.length && quote.startsWith(after) : quote.startsWith(after) || after.startsWith(quote));
    if (fits) found.push({ at, sure: false });
  }
  return found;
}

/** What the real check said of one candidate: `PASSED` or the refusal's code. */
export type CollisionCheck = Readonly<{
  /** The swap as it was before the fix, with the quote held first (kind 2), or held alone (kinds 1 and 3). */
  quoteFirst: string;
  /** Kind 2: the same with the longer quote held first. */
  endsFirst: string | null;
  /** Today's swap on the same prompt. */
  today: string;
}>;

export type QuoteCollision = Readonly<{
  kind: 1 | 2 | 3;
  sure: boolean;
  /** The text that ends with the mark and the quote: another quote (kind 2) or another kept text (kind 1); null for kind 3. */
  ends: Readonly<{ quote: HeldQuote }> | Readonly<{ other: OtherText }> | null;
  quote: HeldQuote;
  /** The index of the straight quotation mark in the text that ends with the quote; null for kind 3. */
  at: number | null;
  /** The real check's answers; null for a possible candidate, which is never put to it. */
  check: CollisionCheck | null;
}>;

export type CollisionSearch = Readonly<{
  collisions: readonly QuoteCollision[];
  /** All whole texts in one prompt, held in label order: the swap before the fix, and today's. */
  together: Readonly<{ quotes: number; others: number; before: string; today: string }>;
}>;

/* ----------------------------------------------------------------- the real check */

/** The contract of the prompts built here: any contract does, the swap reads only the material. */
const CHECK_CONTRACT = Object.freeze({ contractId: "ops.collided-quotes.v1", instruction: "Read the material.", answerForm: "Return JSON." });
/** The field a leg's packs stand in (packages/judgement, SOURCES_FIELD_NAME). */
const SOURCES_FIELD = "sources";

const codeOf = (error: unknown): string => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (typeof code === "string" && CODE.test(code)) return code;
  if (error instanceof Error && CODE.test(error.message)) return error.message;
  return "UNTYPED";
};

/**
 * The smallest prompt that carries `quotes` and `others` the way a leg reads a pack: one `sources` field holding a pack whose
 * pages carry the other texts as notes and whose extracts carry the quotes, built by the real frame builder; `extraField` adds
 * a field of that name. Throws the builder's own refusal (a name that is no field name).
 */
export function packPrompt(quotes: readonly Readonly<{ label: string; text: string }>[], others: readonly string[],
  extraField?: string): PromptPacket {
  const pack = [{ for: "own_position",
    pages: [{ page: 1, site: "example.org" }, ...others.map((note, at) => ({ page: at + 2, note }))],
    extracts: quotes.map((quote) => ({ id: quote.label, page: 1, quote: quote.text })) }];
  const material = [{ name: SOURCES_FIELD, content: JSON.stringify(pack) },
    ...(extraField === undefined ? [] : [{ name: extraField, content: "x" }])];
  return buildFramedPrompt({ contract: CHECK_CONTRACT, material }).packet;
}

const PASSAGE_ESCAPE_LEVELS_BEFORE = 4;
const escapedOnce = (text: string): string => JSON.stringify(text).slice(1, -1);
function escapedTimes(text: string, times: number): string {
  let escaped = text;
  for (let level = 0; level < times; level += 1) escaped = escapedOnce(escaped);
  return escaped;
}

/**
 * The recorded form as the swap wrote it before it took only whole texts: each held text, in the order held, replaced wherever
 * it stood as a JSON text at escape levels 3 down to 0, by plain search. It is kept here only to reproduce that swap's
 * refusals; the swap the product runs is `packetWithPassageRefs`. The swap back and the comparison are the real ones.
 */
export function recordedFormBeforeTheFix(packet: PromptPacket, texts: ReadonlyMap<string, string>): PromptPacket {
  let changed = false;
  const messages = packet.messages.map((message) => {
    if (message.role !== "user") return message;
    let content = message.content;
    for (const [ref, text] of texts) {
      for (let level = PASSAGE_ESCAPE_LEVELS_BEFORE - 1; level >= 0; level -= 1) {
        const whole = escapedTimes(JSON.stringify(text), level);
        if (content.includes(whole)) content = content.split(whole).join(escapedTimes(JSON.stringify(ref), level));
      }
    }
    if (content === message.content) return message;
    changed = true;
    return Object.freeze({ role: message.role, content });
  });
  if (!changed) return packet;
  const recorded: PromptPacket = Object.freeze({ messages: Object.freeze(messages) });
  const again = packetWithPageTexts(recorded, texts);
  if (again.messages.some((message, index) => message.content !== packet.messages[index]!.content)) {
    throw new TypedDomainError(PROVIDER_SENT_FORM_INVALID, "A recorded form must give back the packet it names");
  }
  return recorded;
}

/** The swap before the fix on `packet`, then the gateway's door on the recorded form: `PASSED` or the refusal's code. */
export function checkBeforeTheFix(packet: PromptPacket, texts: ReadonlyMap<string, string>): string {
  try {
    assertFramedPrompt(recordedFormBeforeTheFix(packet, texts));
    return COLLIDED_QUOTES_PASSED;
  } catch (error) {
    return codeOf(error);
  }
}

/** Today's swap on `packet`, then the door on the recorded form: `PASSED` or the refusal's code. */
export function checkToday(packet: PromptPacket, texts: ReadonlyMap<string, string>): string {
  try {
    assertFramedPrompt(packetWithPassageRefs(packet, texts));
    return COLLIDED_QUOTES_PASSED;
  } catch (error) {
    return codeOf(error);
  }
}

const refOf = (quote: HeldQuote): string => webExtractTextRef(quote.extractId);
const held = (...quotes: readonly HeldQuote[]): ReadonlyMap<string, string> => new Map(quotes.map((quote) => [refOf(quote), quote.text]));

/** A sure kind 1 or 2 put to the real check: the longer text in the pack (a quote, or a page's note), the quote held. */
function checkPair(ends: QuoteCollision["ends"], quote: HeldQuote): CollisionCheck {
  if (ends !== null && "quote" in ends) {
    const packet = packPrompt([ends.quote], []);
    return Object.freeze({ quoteFirst: checkBeforeTheFix(packet, held(quote, ends.quote)),
      endsFirst: checkBeforeTheFix(packet, held(ends.quote, quote)), today: checkToday(packet, held(quote, ends.quote)) });
  }
  const packet = packPrompt([], [ends === null ? "" : ends.other.text]);
  return Object.freeze({ quoteFirst: checkBeforeTheFix(packet, held(quote)), endsFirst: null, today: checkToday(packet, held(quote)) });
}

/**
 * Kind 3 for one whole quote, by the real check alone: sure when the smallest prompt carrying it in a pack is refused (it equals
 * a word of the envelope, or `sources`, the field every leg's pack stands in); possible when that passes but a prompt with a
 * field named like it is refused (it collided only if a prompt of the debate had such a field); else none.
 */
function envelopeWord(quote: HeldQuote): QuoteCollision | null {
  const texts = held(quote);
  const packet = packPrompt([quote], []);
  const alone = checkBeforeTheFix(packet, texts);
  if (alone !== COLLIDED_QUOTES_PASSED) {
    return Object.freeze({ kind: 3, sure: true, ends: null, quote, at: null,
      check: Object.freeze({ quoteFirst: alone, endsFirst: null, today: checkToday(packet, texts) }) });
  }
  let named: PromptPacket;
  try {
    named = packPrompt([quote], [], quote.text);
  } catch {
    return null;
  }
  if (checkBeforeTheFix(named, texts) === COLLIDED_QUOTES_PASSED) return null;
  return Object.freeze({ kind: 3, sure: false, ends: null, quote, at: null, check: null });
}

/**
 * Every candidate of the three kinds among the kept texts, in label order, and the whole texts' joint check. Kinds 1 and 2 are
 * found by shape (`quoteAfterMark`) and the sure ones are put to the real check; kind 3 is found by the real check itself.
 */
export function findQuoteCollisions(kept: KeptWebTexts): CollisionSearch {
  const quotes = kept.quotes.filter((quote) => quote.text !== "");
  const collisions: QuoteCollision[] = [];
  for (const quote of quotes) {
    for (const other of kept.others) {
      for (const { at, sure } of quoteAfterMark(other.text, true, knownOf(quote), isWhole(quote))) {
        const ends = Object.freeze({ other });
        collisions.push(Object.freeze({ kind: 1, sure, ends, quote, at, check: sure ? checkPair(ends, quote) : null }));
      }
    }
    for (const longer of quotes) {
      if (longer.label === quote.label) continue;
      for (const { at, sure } of quoteAfterMark(knownOf(longer), isWhole(longer), knownOf(quote), isWhole(quote))) {
        const ends = Object.freeze({ quote: longer });
        collisions.push(Object.freeze({ kind: 2, sure, ends, quote, at, check: sure ? checkPair(ends, quote) : null }));
      }
    }
    if (isWhole(quote)) {
      const word = envelopeWord(quote);
      if (word !== null) collisions.push(word);
    }
  }
  const whole = quotes.filter(isWhole);
  const together = whole.length === 0 ? null : packPrompt(whole, kept.others.map((other) => other.text));
  const texts = held(...whole);
  return Object.freeze({
    collisions: Object.freeze(collisions.sort((one, other) => one.kind - other.kind || Number(other.sure) - Number(one.sure))),
    together: Object.freeze({ quotes: whole.length, others: kept.others.length,
      before: together === null ? COLLIDED_QUOTES_PASSED : checkBeforeTheFix(together, texts),
      today: together === null ? COLLIDED_QUOTES_PASSED : checkToday(together, texts) })
  });
}

/* ----------------------------------------------------------------- the terminal */

const characters = (text: string): number => Array.from(text).length;
/** A text as the terminal shows it with `--show-texts`: its first 120 characters, written as JSON so marks and spaces read exactly. */
const shownText = (text: string): string => {
  const all = Array.from(text);
  return `${JSON.stringify(all.slice(0, COLLIDED_QUOTES_SHOWN_CHARS).join(""))}${all.length > COLLIDED_QUOTES_SHOWN_CHARS ? " (cut here)" : ""}`;
};
/**
 * A long text of the debate with `--show-texts`: at most 120 of its characters around the quotation mark at UTF-16 index `at`
 * (from up to 40 before it, so the quote after it shows), said plainly to be a cut when it is one.
 */
const shownAround = (text: string, at: number): string => {
  const all = Array.from(text);
  if (all.length <= COLLIDED_QUOTES_SHOWN_CHARS) return JSON.stringify(text);
  const mark = Array.from(text.slice(0, at)).length;
  const start = Math.max(0, Math.min(mark - 40, all.length - COLLIDED_QUOTES_SHOWN_CHARS));
  const end = Math.min(all.length, start + COLLIDED_QUOTES_SHOWN_CHARS);
  return `${JSON.stringify(all.slice(start, end).join(""))} (a cut: characters ${String(start + 1)} to ${String(end)} of ${String(all.length)}, around the quotation mark)`;
};
const KIND_OF_TEXT: Readonly<Record<OtherTextKind, string>> = Object.freeze({
  WEB: "the web step's text", QUESTION: "the question", POINT: "the point's words", REPLY: "the reply's value", PATH: "the path's words"
});
const HOLDING_WORDS: Readonly<Record<QuoteHolding, string>> = Object.freeze({
  PASSAGE: "the whole passage, still stored",
  WHOLE: "a short quote that is its whole passage",
  START: "a short quote that is only the start of its passage"
});
const plural = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`;
const KIND_WORDS: Readonly<Record<1 | 2 | 3, string>> = Object.freeze({
  1: "a kept text ends with a straight quotation mark and a whole quote",
  2: "a quote ends with a straight quotation mark and another quote",
  3: "a one-word quote breaks the prompt's envelope"
});
const checkWords = (code: string): string => code === COLLIDED_QUOTES_PASSED ? "passed" : `refused (${code})`;

function quoteLine(quote: HeldQuote, at: number | null): string {
  const mark = at === null ? "" : `; the quotation mark at character ${String(characters(quote.text.slice(0, at)) + 1)}`;
  return `${quote.label}: page ${quote.pageId}, ${plural(characters(quote.text), "character", "characters")}, ${HOLDING_WORDS[quote.holding]}${mark}`;
}

function candidateLines(collision: QuoteCollision, number: number, showTexts: boolean): readonly string[] {
  const { quote, ends, at, check } = collision;
  const certainty = collision.sure ? "sure" : "possible";
  const out: string[] = [];
  const texts: string[] = [];
  if (ends !== null && "quote" in ends) {
    out.push(`${String(number)}. Kind 2, ${certainty}: ${ends.quote.label} ends with a straight quotation mark and ${quote.label}.`,
      `   ${quoteLine(ends.quote, at)}`, `   ${quoteLine(quote, null)}`);
    const first = compareLabels(ends.quote.label, quote.label) < 0 ? ends.quote.label : quote.label;
    if (check !== null) {
      out.push(`   The swap before the fix: ${checkWords(check.quoteFirst)} with ${quote.label} held first; `
        + `${checkWords(check.endsFirst!)} with ${ends.quote.label} held first. In label order ${first} comes first.`,
      `   Today's swap: ${checkWords(check.today)}.`);
    } else {
      out.push(`   Not put to the check: ${ends.quote.holding === "START" ? ends.quote.label : quote.label} is only the start of its passage. In label order ${first} comes first.`);
    }
    texts.push(`   ${ends.quote.label} reads ${shownText(ends.quote.text)}`, `   ${quote.label} reads ${shownText(quote.text)}`);
  } else if (ends !== null) {
    const other = ends.other;
    out.push(`${String(number)}. Kind 1, ${certainty}: ${other.about} ends with a straight quotation mark and ${quote.label}.`,
      `   ${KIND_OF_TEXT[other.kind]}: ${plural(characters(other.text), "character", "characters")}; the quotation mark at character ${String(characters(other.text.slice(0, at!)) + 1)}`,
      `   ${quoteLine(quote, null)}`,
      check === null ? `   Not put to the check: ${quote.label} is only the start of its passage.`
        : `   The swap before the fix: ${checkWords(check.quoteFirst)}. Today's swap: ${checkWords(check.today)}.`);
    texts.push(`   ${other.kind === "WEB" ? `${other.name} reads ${shownText(other.text)}` : `${KIND_OF_TEXT[other.kind]} reads ${shownAround(other.text, at!)}`}`,
      `   ${quote.label} reads ${shownText(quote.text)}`);
  } else {
    out.push(collision.sure
      ? `${String(number)}. Kind 3, sure: ${quote.label} alone breaks the prompt it stands in.`
      : `${String(number)}. Kind 3, possible: ${quote.label} breaks a prompt only if that prompt has a field named like it.`,
    `   ${quoteLine(quote, null)}`);
    if (check !== null) out.push(`   The swap before the fix: ${checkWords(check.quoteFirst)}. Today's swap: ${checkWords(check.today)}.`);
    texts.push(`   ${quote.label} reads ${shownText(quote.text)}`);
  }
  return showTexts ? [...out, ...texts] : out;
}

const OTHER_WORDS = "page titles, sites, links and dates, the readers' notes and leads, search words";

/** The line of counts for the debate's own texts, or what was not read. */
function debateCountsLine(kept: KeptWebTexts): string {
  const counts = kept.debate;
  if (counts === undefined || counts === null) return "The debate's own texts: not read.";
  const of = (kind: OtherTextKind): number => kept.others.filter((other) => other.kind === kind).length;
  return `The debate's own texts: ${counts.question === 1 ? "the question" : "no question"} | `
    + `${plural(counts.positions, "position", "positions")} and ${plural(counts.points, "point", "points")} | `
    + `${plural(counts.replies, "saved reply", "saved replies")} read (${plural(of("REPLY"), "value", "values")}), `
    + `${String(counts.repliesGone)} web readers' replies not there (taken by the passage sweep), ${String(counts.repliesUnread)} with no text | `
    + `${plural(counts.paths, "start path", "start paths")} (${plural(of("PATH"), "text", "texts")}) | not read: the map's chosen words and the reviews' reasons`;
}

/**
 * The report of a real run: counts first (quotes, labels, pages, how much of each passage is known, other texts, candidates by
 * kind), the joint check, then each candidate with its labels, page ids, lengths and the mark's place, the check's answers, and
 * the texts only with `showTexts`; last, what the search cannot see.
 */
export function renderCollidedQuotes(request: CollidedQuotesRequest, kept: KeptWebTexts, search: CollisionSearch): string {
  const by = (holding: QuoteHolding): number => kept.quotes.filter((quote) => quote.holding === holding).length;
  const empty = kept.quotes.filter((quote) => quote.text === "").length;
  const pages = new Set(kept.quotes.map((quote) => quote.pageId)).size;
  const labels = new Set(kept.quotes.map((quote) => quote.label)).size;
  const ofKind = (kind: 1 | 2 | 3): number => search.collisions.filter((collision) => collision.kind === kind).length;
  const sure = search.collisions.filter((collision) => collision.sure).length;
  const out = [
    `Collided quotes for debate ${request.runId}: the kept texts of its web step that fit the shapes that made the passage swap refuse a prompt.`,
    `Kept: ${plural(kept.quotes.length, "quote", "quotes")} under ${plural(labels, "label", "labels")}, from ${plural(pages, "page", "pages")} `
      + `(${plural(kept.pagesStored, "page", "pages")} stored) | ${plural(by("PASSAGE"), "whole passage", "whole passages")} still stored, `
      + `${plural(by("WHOLE"), "short quote that is its whole passage", "short quotes that are their whole passage")}, `
      + `${plural(by("START"), "short quote that is only its start", "short quotes that are only their start")}, `
      + `${String(empty)} empty | ${plural(kept.others.filter((other) => other.kind === "WEB").length, "other text", "other texts")} of the web step (${OTHER_WORDS})`,
    debateCountsLine(kept),
    `Candidates: kind 1 (${KIND_WORDS[1]}): ${String(ofKind(1))} | kind 2 (${KIND_WORDS[2]}): ${String(ofKind(2))} | `
      + `kind 3 (${KIND_WORDS[3]}): ${String(ofKind(3))} | ${String(sure)} sure, ${String(search.collisions.length - sure)} possible`
  ];
  if (kept.quotes.length === 0) {
    out.push("", "This debate kept no quotes: there is nothing to compare.");
    return `${out.join("\n")}\n`;
  }
  out.push(`All ${plural(search.together.quotes, "whole quote", "whole quotes")} and ${plural(search.together.others, "other text", "other texts")} `
    + `in one prompt, held in label order: the swap before the fix ${checkWords(search.together.before)}; today's swap ${checkWords(search.together.today)}.`);
  search.collisions.forEach((collision, index) => { out.push("", ...candidateLines(collision, index + 1, request.showTexts)); });
  out.push("", search.collisions.length === 0
    ? "Found: none. No kept text fits the three shapes; the collision may lie in what is not kept, so this does not show that no two texts collided."
    : `Found: ${plural(search.collisions.length, "candidate", "candidates")}, ${String(sure)} sure and ${String(search.collisions.length - sure)} possible. `
      + "A sure candidate is two kept texts that trip the swap before the fix; nothing kept can show that it was the pair that stopped this debate. "
      + "A possible one fits only as far as the kept start of a text goes.",
  kept.debate === undefined || kept.debate === null
    ? "Not kept, so not searched: a passage past its 120-character quote, the AI's own points and replies, and the question; a kind 1 "
      + "collision with them cannot be found here. Texts compare with their spaces made single, as the short quotes keep them."
    : "Not kept, so not searched: a passage past its 120-character quote, the web readers' replies the sweep took, the map's chosen "
      + "words and the reviews' reasons. Texts compare with their spaces made single, as the short quotes keep them.");
  if (!request.showTexts) out.push("Texts are not shown; add --show-texts to print each, cut to 120 characters.");
  return `${out.join("\n")}\n`;
}

/** The report of a dry run: the debate's kept rows counted from the clear columns, nothing opened. */
export function renderCollidedQuotesDryRun(request: CollidedQuotesRequest, read: CollidedQuotesRead): string {
  if (read.evidence === null || read.shown === null) return `${goneLine(request.runId)}\n`;
  const pages = new Set(read.shown.map((quote) => quote.page_id)).size;
  return [
    `Collided quotes for debate ${request.runId}, dry run: nothing was opened.`,
    `Kept: ${plural(read.shown.length, "short quote", "short quotes")} under ${plural(new Set(read.shown.map((quote) => quote.label)).size, "label", "labels")}, `
      + `from ${plural(pages, "page", "pages")} | ${plural(read.evidence.extracts.length, "passage", "passages")} still stored | `
      + `${plural(read.evidence.pages.length, "page", "pages")}, ${plural(read.evidence.readings.length, "reading", "readings")}, `
      + `${plural(read.evidence.searches.length, "search", "searches")} stored`,
    ...(read.debate === undefined || read.debate === null ? [] : [`The debate's own rows: ${read.debate.question === null ? "no question" : "the question"} | `
      + `${plural(read.debate.nodes.length, "point", "points")} (positions included) | ${plural(read.debate.replies.length, "saved reply", "saved replies")}, `
      + `${String(read.debate.webReplies.length)} web readers' replies still in their store | ${plural(read.debate.paths.length, "start path", "start paths")}`]),
    ""
  ].join("\n");
}

/** The one line for a debate whose web texts cannot be read at all. */
export function goneLine(runId: string, code?: string): string {
  return code === undefined
    ? `Debate ${runId}: no web texts can be read. It was deleted, it is not a live private debate, or the id names no debate.`
    : `Debate ${runId}: its texts cannot be opened (${code}). Its key is gone or it was deleted, so nothing of it can be compared.`;
}

/** Whether an opening's failure means the debate's texts are gone, and its code. */
export function goneCodeOf(error: unknown): string | null {
  const code = codeOf(error);
  return GONE_CODES.has(code) ? code : null;
}

/* ----------------------------------------------------------------- the database */

/** What the read found in the clear, before anything is opened: null rows when the debate is not live. */
export type CollidedQuotesRead = Readonly<{
  evidence: WebEvidenceRead | null;
  shown: readonly WebShownQuoteRead[] | null;
  /** The debate's own rows, read in the same transaction when the debate is live; absent when not read. */
  debate?: DebateRows | null;
}>;

export interface CollidedQuotesSource {
  read(runId: string): Promise<CollidedQuotesRead>;
}

/** Opens the read's sealed values under the debate's key; throws a coded error when they cannot be. */
export type OpenKeptWebTexts = (runId: string, read: CollidedQuotesRead) => Promise<KeptWebTexts>;

/**
 * Starts the command's one transaction on `client`: read-only and seeing one moment, refused before any row is read when the
 * transaction does not say it is read-only. A write inside it is refused by PostgreSQL itself.
 */
export async function beginCollidedQuotesRead(client: Pick<PoolClient, "query">): Promise<void> {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  const mode = await client.query<{ read_only: string }>("SELECT pg_catalog.current_setting('transaction_read_only') AS read_only");
  if (mode.rows[0]?.read_only !== "on") {
    await client.query("ROLLBACK").catch(() => undefined);
    throw new TypeError("COLLIDED_QUOTES_CONNECTION_NOT_READ_ONLY");
  }
}

/** The read through the web store's own readers (0132's and 0139's), on one connection, in one read-only transaction. */
export class PostgresCollidedQuotesSource implements CollidedQuotesSource {
  constructor(private readonly pool: Pool) {}

  async read(runId: string): Promise<CollidedQuotesRead> {
    if (!UUID.test(runId)) throw new TypeError("COLLIDED_QUOTES_USAGE");
    const client = await this.pool.connect();
    try {
      await beginCollidedQuotesRead(client);
      try {
        const evidence = await new PostgresWebEvidenceRepository(client).read(runId);
        const shown = await new PostgresPassageRetentionRepository(client).readShownQuotes(runId);
        const debate = evidence === null || shown === null ? null : await readDebateRows(client, runId);
        await client.query("COMMIT");
        return Object.freeze({ evidence, shown, debate });
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      }
    } finally {
      client.release();
    }
  }
}

/**
 * The debate's own rows on the command's transaction, as the runner's readers read them: the run's sealed question
 * (RunRepository's read of core.run), every point's sealed words with its reply's maker (core.node, as the path rewrite's
 * `pointsOf` reads it, joined to ledger.raw_artifact as the graph's snapshot is), every saved reply (ledger.raw_artifact, as the
 * ledger's own reader reads it), the web readers' replies still stored (0139's `read_web_reply_texts`, the replay book's reader)
 * and the start paths (0159's `core.read_start_paths`, PostgresStartPathsStore's reader). Nothing is opened here.
 */
export async function readDebateRows(client: Pick<PoolClient, "query">, runId: string): Promise<DebateRows> {
  const question = (await client.query<{ question_line: string | null; content_ciphertext: CryptoEnvelope | null }>(
    "SELECT question_line, content_ciphertext FROM core.run WHERE run_id = $1", [runId])).rows[0] ?? null;
  const nodes = (await client.query<DebateNodeRow>(
    `SELECT node.node_id::text AS node_id, node.claim_text, node.content_ciphertext, node.parent_node_id::text AS parent_node_id,
            node.child_kind, node.generation_status, artifact.maker
       FROM core.node AS node
       LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = node.provenance_ref
      WHERE node.run_id = $1 ORDER BY node.created_at_seq`, [runId])).rows;
  const replies = (await client.query<DebateReplyRow>(
    `SELECT artifact.raw_artifact_id::text AS raw_artifact_id, artifact.raw_text, artifact.content_ciphertext, artifact.maker
       FROM ledger.raw_artifact AS artifact WHERE artifact.run_id = $1 ORDER BY artifact.at_seq`, [runId])).rows;
  const webReplies = replies.length === 0 ? [] : (await new PostgresPassageRetentionRepository(client)
    .readReplyTexts(runId, replies.map((reply) => reply.raw_artifact_id))) ?? [];
  const set = (await client.query<{ paths: { paths?: DebatePathRow[] } | null }>("SELECT core.read_start_paths($1) AS paths", [runId])).rows[0]?.paths ?? null;
  return Object.freeze({ question, nodes: Object.freeze(nodes), replies: Object.freeze(replies), webReplies: Object.freeze([...webReplies]),
    paths: Object.freeze([...(set?.paths ?? [])]) });
}

/**
 * Opens the kept texts under the debate's own key, inside its content lease, through the opening calls every reader of sealed
 * content uses (the tag is checked; a debate erased meanwhile refuses). The wait for the lease is bounded. The texts stay in
 * memory and go out of scope with the report.
 */
export function openKeptWebTextsOn(pool: Pool): OpenKeptWebTexts {
  return async (runId, read) => {
    if (read.evidence === null || read.shown === null) throw new TypedDomainError("PRIVATE_CONTENT_ERASED", "The debate is not live");
    const waited = new AbortController();
    const timer = setTimeout(() => { waited.abort(); }, COLLIDED_QUOTES_OPEN_WAIT_MS);
    let leased: LeasedPreparedRunContentCipher;
    try {
      leased = await prepareLeasedContentEncryptionForRun(pool, runId, waited.signal);
    } finally {
      clearTimeout(timer);
    }
    try {
      const open: OpenSealed = (carrier, primaryKey, envelope) => decryptLeasedContentForRun<unknown>(leased, carrier, primaryKey, envelope, null);
      const web = keptWebTextsOf(read.evidence, read.shown, open);
      const debate = read.debate === undefined || read.debate === null ? null : debateTextsOf(runId, read.debate, open);
      await leased.assertLive();
      return debate === null ? web
        : Object.freeze({ ...web, others: Object.freeze([...web.others, ...debate.texts]), debate: debate.counts });
    } finally {
      await leased.close();
    }
  };
}
