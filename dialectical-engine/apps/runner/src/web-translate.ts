// apps/runner/src/web-translate.ts
/**
 * WEB SEARCH: THE PACK'S PASSAGES IN THE DEBATE'S LANGUAGE.
 *
 * Plain words: readers copy passages word for word, so an English page gives English passages, and the debating AIs of a
 * Romanian debate quoted them as they were, English sentences inside Romanian points. After a pack's passages are chosen and
 * labelled, the passages a page wrote in another language than the debate's are translated in ONE call per pack (web.translate.v1),
 * on the cheapest helper seat the line-up holds, with a backup of another company. The original stays the evidence of record:
 * it is what was checked word for word on the page. The translation is kept beside it, with the original's language, and is
 * what the debating AIs read and quote.
 *
 * Code keeps a translation only when it looks like one: every figure of the original is in it, its length is near the
 * original's, it reads as the debate's language, and no word in it mixes Latin with Cyrillic or Greek letters. A passage whose
 * translation is not kept, or every passage when the call fails, stays as it was: the debate goes on as before, with a logged code.
 * The prompt records each passage by its name (`webExtractTextRef`), never its words, and the reply is kept apart, as readers'.
 *
 * The runner passes in the call, so this file holds the rules alone and is tested with scripted calls.
 */
import { webExtractTextRef } from "@debateai/db";
import {
  WEB_TRANSLATE_PROMPT_CONTRACT, webTranslateCallSiteKey, webTranslateMaterialFields, webTranslateReplySchema
} from "@debateai/judgement";
import {
  TypedDomainError, detectArgumentLanguage, lockedReplyLanguageExpectation, replyTextHasMixedScriptWord, replyTextLanguageVerdict,
  type QuestionLanguage
} from "@debateai/kernel";
import {
  buildFramedPrompt, decodeModelJson, decodedRepairsOf, packetWithPageTexts, packetWithPassageRefs, parsedWithRepairs, rememberingAcceptedReply,
  type ContentClassification, type ModelReplyFacts, type PromptPacket
} from "@debateai/providers";

/**
 * The helper seats a translation may take, cheapest first for a call whose reply is about as long as its prompt (the reviewed
 * per-token prices: Qwen, then Haiku, GLM, DeepSeek). With the run's own prices known, those decide; this order breaks ties
 * and is used when none is known. A debating model of the line-up is never asked.
 */
export const WEB_TRANSLATE_MODEL_ORDER = Object.freeze([
  "Qwen/Qwen3.8-Flash", "claude-haiku-5-5", "zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash"
] as const);

/** A seat's price per million tokens, as the runner's price map holds it (micros). */
export type WebTranslatePrice = Readonly<{ inputMicrosPerMillionTokens: number; outputMicrosPerMillionTokens: number }>;

/**
 * The translation's seat and its backup from the run's members: the helper models present, cheapest first by input and output
 * price together (a translation's reply is about as long as its prompt), then the next of another company.
 */
export function webTranslateSeats<T extends Readonly<{ model: string; maker: string; providerRef: string }>>(
  members: readonly T[], prices?: ReadonlyMap<string, WebTranslatePrice>
): readonly T[] {
  const order = WEB_TRANSLATE_MODEL_ORDER as readonly string[];
  const present = order.flatMap((model) => members.filter((member) => member.model === model).slice(0, 1));
  const cost = (member: T): number | null => {
    const price = prices?.get(member.providerRef);
    return price === undefined ? null : price.inputMicrosPerMillionTokens + price.outputMicrosPerMillionTokens;
  };
  const ranked = [...present].sort((a, b) => {
    const left = cost(a);
    const right = cost(b);
    if (left !== null && right !== null && left !== right) return left - right;
    if ((left === null) !== (right === null)) return left === null ? 1 : -1;
    return order.indexOf(a.model) - order.indexOf(b.model);
  });
  const main = ranked[0];
  if (main === undefined) return Object.freeze([]);
  const backup = ranked.find((member) => member.maker !== main.maker);
  return Object.freeze(backup === undefined ? [main] : [main, backup]);
}

const primaryOf = (code: string): string => (code.split("-")[0] ?? "").toLowerCase();

/**
 * The language a passage is in when it is not the debate's: its tag ("und" when the passage is clearly in another language
 * that the detector cannot name), or null when it is in the debate's language or too short to tell (it is then left as it is).
 */
export function passageForeignLanguage(quote: string, target: QuestionLanguage): string | null {
  const detected = detectArgumentLanguage(quote);
  if (detected.tag !== "und" && detected.tag !== primaryOf(target.code)) return detected.tag;
  return replyTextLanguageVerdict(lockedReplyLanguageExpectation(target, ""), quote) === "OTHER" ? detected.tag : null;
}

const figuresOf = (text: string): string => (text.match(/\p{N}+/gu) ?? []).sort().join(" ");
/** A translation may be shorter or longer than its original, within these shares of its length. */
const LENGTH_SHARE = Object.freeze({ least: 0.5, most: 2.5 });

/**
 * Whether code keeps a translation: not the original itself, every figure of the original in it and no other, a length near the
 * original's, in the debate's language (never clearly another), and no word of mixed Latin and Cyrillic or Greek letters.
 */
export function translationKept(original: string, translation: string, target: QuestionLanguage): boolean {
  const text = translation.trim();
  if (text === "" || text === original.trim()) return false;
  if (figuresOf(text) !== figuresOf(original)) return false;
  const share = [...text].length / Math.max(1, [...original.trim()].length);
  if (share < LENGTH_SHARE.least || share > LENGTH_SHARE.most) return false;
  if (replyTextLanguageVerdict(lockedReplyLanguageExpectation(target, ""), text) === "OTHER") return false;
  return !replyTextHasMixedScriptWord(text);
}

/** One passage of a pack: its label (S<path>-<n>), its extract row id (what the prompt records it by) and its words. */
export type WebTranslatePassageIn = Readonly<{ label: string; extractId: string; quote: string }>;
/** A kept translation: its words and the original's language. */
export type WebPassageTranslation = Readonly<{ text: string; from: string }>;

export type WebTranslateCallRequest = Readonly<{
  callSiteKey: string;
  providerRef: string;
  /** The packet as recorded: every passage by its name. */
  packet: PromptPacket;
  /** The packet as sent: the passages put back. */
  vendorPacketOf: (recorded: PromptPacket) => PromptPacket;
  classifyContent: (content: string, reply?: ModelReplyFacts) => ContentClassification;
}>;
export type WebTranslateCallOutcome = Readonly<{ kind: "ANSWERED"; content: string }> | Readonly<{ kind: "UNAVAILABLE" }>;
export type WebTranslateCall = (request: WebTranslateCallRequest) => Promise<WebTranslateCallOutcome>;

export type WebTranslateResult = Readonly<{
  /** By label, the translations code kept. */
  translations: ReadonlyMap<string, WebPassageTranslation>;
  /** How many passages were sent, and the calls made (0 when every passage is in the debate's language). */
  sent: number;
  calls: number;
  /** Why some or all passages stay as they were; null when every one sent was kept. */
  code: string | null;
}>;

export const WEB_TRANSLATE_NO_SEAT = "WEB_TRANSLATE_NO_SEAT" as const;
export const WEB_TRANSLATE_UNAVAILABLE = "WEB_TRANSLATE_UNAVAILABLE" as const;
export const WEB_TRANSLATE_PARTLY_KEPT = "WEB_TRANSLATE_PARTLY_KEPT" as const;

type Usable = ReadonlyMap<string, string>;

/** The reply's translations code keeps, by passage id: the first entry for each id sent, kept by `translationKept`. */
function usableTranslations(value: unknown, sent: ReadonlyMap<string, WebTranslatePassageIn>, target: QuestionLanguage): Usable {
  const kept = new Map<string, string>();
  const parsed = webTranslateReplySchema.safeParse(value);
  if (!parsed.success) return kept;
  for (const entry of parsed.data.translations) {
    const passage = sent.get(entry.id);
    if (passage === undefined || kept.has(entry.id)) continue;
    if (translationKept(passage.quote, entry.text, target)) kept.set(entry.id, entry.text.trim());
  }
  return kept;
}

/** Translates a pack's passages that are in another language than the debate's. Never throws for a vendor failure. */
export async function translatePackPassages(input: Readonly<{
  pathIndex: number;
  target: QuestionLanguage;
  passages: readonly WebTranslatePassageIn[];
  seats: readonly Readonly<{ providerRef: string }>[];
  call: WebTranslateCall;
}>): Promise<WebTranslateResult> {
  const foreign = input.passages.flatMap((passage) => {
    const from = passageForeignLanguage(passage.quote, input.target);
    return from === null ? [] : [Object.freeze({ passage, from })];
  });
  const none = (code: string | null, calls = 0): WebTranslateResult =>
    Object.freeze({ translations: new Map(), sent: foreign.length, calls, code });
  if (foreign.length === 0) return none(null);
  if (input.seats.length === 0) return none(WEB_TRANSLATE_NO_SEAT);
  if (new Set(foreign.map(({ passage }) => passage.label)).size !== foreign.length) {
    throw new TypedDomainError("WEB_TRANSLATE_PASSAGES_INVALID", "Each passage is given once, by its label");
  }
  const sent = new Map(foreign.map(({ passage }) => [passage.label, passage] as const));
  const material = webTranslateMaterialFields({ targetLanguage: input.target.name,
    passages: foreign.map(({ passage }) => ({ id: passage.label, text: passage.quote })) });
  const vendor = buildFramedPrompt({ contract: WEB_TRANSLATE_PROMPT_CONTRACT, material }).packet;
  const texts = new Map(foreign.map(({ passage }) => [webExtractTextRef(passage.extractId), passage.quote] as const));
  const packet = packetWithPassageRefs(vendor, texts);
  const vendorPacketOf = (recorded: PromptPacket): PromptPacket => packetWithPageTexts(recorded, texts);
  const classify = (content: string, reply: ModelReplyFacts | undefined): ContentClassification => {
    const decoded = decodeModelJson(content, reply);
    if (!decoded.ok) return Object.freeze({ parseStatus: "PARSE_FAILED", parseError: "WEB_TRANSLATE_REPLY_NOT_JSON" });
    if (usableTranslations(decoded.value, sent, input.target).size === 0) {
      return Object.freeze({ parseStatus: "SCHEMA_FAILED",
        parseError: JSON.stringify([{ code: "custom", path: ["translations"], message: "WEB_TRANSLATE_NOTHING_KEPT" }]) });
    }
    return parsedWithRepairs(decodedRepairsOf(decoded));
  };
  let calls = 0;
  for (const [at, seat] of input.seats.slice(0, 2).entries()) {
    const remembered = rememberingAcceptedReply(classify);
    calls += 1;
    const outcome = await input.call(Object.freeze({ callSiteKey: webTranslateCallSiteKey(input.pathIndex, at > 0), providerRef: seat.providerRef,
      packet, vendorPacketOf, classifyContent: remembered.classifyContent }));
    if (outcome.kind === "UNAVAILABLE") continue;
    const decoded = decodeModelJson(outcome.content, remembered.acceptedAs(outcome.content).reply);
    const kept = decoded.ok ? usableTranslations(decoded.value, sent, input.target) : new Map<string, string>();
    if (kept.size === 0) continue;
    const translations = new Map([...kept].map(([label, text]) => [label,
      Object.freeze({ text, from: foreign.find(({ passage }) => passage.label === label)!.from })] as const));
    return Object.freeze({ translations, sent: foreign.length, calls, code: kept.size === foreign.length ? null : WEB_TRANSLATE_PARTLY_KEPT });
  }
  return none(WEB_TRANSLATE_UNAVAILABLE, calls);
}
