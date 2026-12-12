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
 * search words. This file opens those under the debate's own key, in memory only, and looks for the three shapes in them.
 *
 * What it can and cannot tell. A collision happened between whole passages; a shown quote that ends with "…" is only the start
 * of one. When both texts are whole (a passage still stored, or a shown quote that was not cut), the shape is checked exactly, up
 * to spacing, and then confirmed by building the smallest prompt that carries the two texts (the real frame builder), recording
 * it with the swap as it was before the fix, and asking the real check (`packetWithPageTexts`, and the frame's door): such a
 * candidate is "sure". When one of the two is only a start, the kept part can fit the shape while the lost part decides it: such
 * a candidate is "possible", and it is never put to the check. The AI's own points, replies and the question are not read here,
 * so a shape-1 collision with them cannot be found. Finding none does not show that none happened.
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
/** Another kept text of the web step: a page's title, site, link or date, a reader's note or leads, a search's words. */
export type OtherText = Readonly<{ name: string; ownerId: string; text: string }>;
export type KeptWebTexts = Readonly<{
  quotes: readonly HeldQuote[];
  others: readonly OtherText[];
  /** How many pages the step stored, quoted or not. */
  pagesStored: number;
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

/** Every text an opened value holds, each named by its place (`title`, `leads.2`), at most three levels down. */
function textsOf(value: unknown, name: string, depth = 0): readonly Readonly<{ name: string; text: string }>[] {
  if (typeof value === "string") return [{ name, text: value }];
  if (depth >= 3 || typeof value !== "object" || value === null) return [];
  const entries = Array.isArray(value) ? value.map((item, at) => [String(at + 1), item] as const) : Object.entries(value);
  return entries.flatMap(([key, item]) => textsOf(item, `${name}.${key}`, depth + 1));
}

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
      .map((text) => ({ ...text, ownerId: page.page_id }))),
    ...evidence.readings.flatMap((reading) => reading.content === null ? []
      : textsOf(open(WEB_EVIDENCE_CARRIERS.reading, reading.reading_id, reading.content), `reader${String(reading.reader)}`)
        .map((text) => ({ ...text, ownerId: reading.page_id }))),
    ...evidence.searches.flatMap((search) => search.content === null ? []
      : textsOf(open(WEB_EVIDENCE_CARRIERS.search, search.search_id, search.content), "search")
        .map((text) => ({ ...text, ownerId: search.search_id })))
  ];
  return Object.freeze({
    quotes: Object.freeze([...quotes.values()].sort((one, other) => compareLabels(one.label, other.label))),
    others: Object.freeze(others.filter((other) => other.text !== "").map((other) => Object.freeze(other))),
    pagesStored: evidence.pages.length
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
    out.push(`${String(number)}. Kind 1, ${certainty}: the ${other.name} of ${other.ownerId} ends with a straight quotation mark and ${quote.label}.`,
      `   ${other.name} of ${other.ownerId}: ${plural(characters(other.text), "character", "characters")}; the quotation mark at character ${String(characters(other.text.slice(0, at!)) + 1)}`,
      `   ${quoteLine(quote, null)}`,
      check === null ? `   Not put to the check: ${quote.label} is only the start of its passage.`
        : `   The swap before the fix: ${checkWords(check.quoteFirst)}. Today's swap: ${checkWords(check.today)}.`);
    texts.push(`   ${other.name} reads ${shownText(other.text)}`, `   ${quote.label} reads ${shownText(quote.text)}`);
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
      + `${String(empty)} empty | ${plural(kept.others.length, "other text", "other texts")} (${OTHER_WORDS})`,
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
  "Not kept, so not searched: a passage past its 120-character quote, the AI's own points and replies, and the question; a kind 1 "
    + "collision with them cannot be found here. Texts compare with their spaces made single, as the short quotes keep them.");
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
export type CollidedQuotesRead = Readonly<{ evidence: WebEvidenceRead | null; shown: readonly WebShownQuoteRead[] | null }>;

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
        await client.query("COMMIT");
        return Object.freeze({ evidence, shown });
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
      const kept = keptWebTextsOf(read.evidence, read.shown, (carrier, primaryKey, envelope) =>
        decryptLeasedContentForRun<unknown>(leased, carrier, primaryKey, envelope, null));
      await leased.assertLive();
      return kept;
    } finally {
      await leased.close();
    }
  };
}
