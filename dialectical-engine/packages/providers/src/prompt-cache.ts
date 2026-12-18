/**
 * The prompt-cache members of an OpenAI-compatible request (preview-models.ts `PreviewPromptCacheForm`).
 *
 * Plain words: a vendor bills less for the start of a prompt it already holds in its cache. Every call starts with its
 * step's instruction and the safety frame, which are the same bytes on every call of that step, then the call's own random
 * fence and canary, then the material. These members help the vendor keep and find that shared start:
 * - a cache key (DeepInfra): a hash of the instruction and frame, the same for every call of one step, so those calls go
 *   where that start is cached. It names no debate, person or run, and a changed instruction gives a new key;
 * - explicit mode (OpenAI's GPT-6 Luna, through NanoGPT or at OpenAI): the vendor writes to its cache only where the
 *   request marks a point, so with no mark it writes nothing and charges no write premium;
 * - explicit mode with one mark after the instruction and frame: the system message as two text parts, the shared start
 *   marked, the per-call fence and canary unmarked. The parts joined are the system text byte for byte.
 *
 * Nothing here changes what the model reads, the prompt's record, the request's fingerprint or what a call is charged:
 * the members ride beside the messages, and the split form only cuts the system text in two. Each form's one exact shape
 * is what the gate checks (preview_budget_helper.py, DeepInfraProfile, NanoGptProfile and OpenAiProfile body_valid;
 * tests/unit/fixtures/prompt-cache-bodies.json holds both sides to it).
 */
import { createHash } from "node:crypto";
import type { PromptPacket } from "./index.js";
import type { PreviewPromptCacheForm } from "./preview-models.js";
import { splitCacheablePrefix } from "./prompt-frame.js";

/** The cache key's length in lowercase hex digits (128 bits of SHA-256); the gate takes exactly this length. */
export const PROMPT_CACHE_KEY_HEX_CHARS = 32 as const;
/** What the hash is taken over before the shared start, so a later rule for the key can never give an old key. */
const PROMPT_CACHE_KEY_DOMAIN = "debateai.prompt-cache-key.v1\n" as const;
/** The one `prompt_cache_options` the gate takes, and the one breakpoint mark. */
export const PROMPT_CACHE_EXPLICIT_MODE = Object.freeze({ mode: "explicit" as const });

/** One OpenAI-compatible message as sent: a text, or (the split system message only) text parts. */
export type PromptCacheWireMessage = Readonly<{ role: string; content: string | readonly PromptCacheTextPart[] }>;
export type PromptCacheTextPart = Readonly<{ type: "text"; text: string; prompt_cache_breakpoint?: Readonly<{ mode: "explicit" }> }>;
/** The messages and the extra body members of one way to send a call. */
export type PromptCacheVariant = Readonly<{ messages: readonly PromptCacheWireMessage[]; members: Readonly<Record<string, unknown>> }>;

/** The shared start of a framed system message (its instruction and safety frame), or null when it has no per-call tail. */
function sharedStartOf(messages: PromptPacket["messages"] | readonly PromptCacheWireMessage[]): Readonly<{ prefix: string; tail: string }> | null {
  const first = messages[0];
  if (first === undefined || first.role !== "system" || typeof first.content !== "string") return null;
  const split = splitCacheablePrefix(first.content);
  return split === null || split.prefix.trim() === "" || split.tail.trim() === "" ? null : split;
}

/**
 * The cache key of a call: the first `PROMPT_CACHE_KEY_HEX_CHARS` lowercase hex digits of the SHA-256 of a fixed label and
 * the packet's shared start (its step's instruction and the safety frame, which names the step's contract and answer form).
 * Every call of one step gets the same key and a changed instruction a new one; the per-call fence and canary, the
 * material and anything about the debate, the person or the run are never part of it. Null for a packet whose system
 * message has no per-call tail (no framed start to name).
 */
export function promptCacheKeyOf(messages: PromptPacket["messages"]): string | null {
  const split = sharedStartOf(messages);
  if (split === null) return null;
  return createHash("sha256").update(`${PROMPT_CACHE_KEY_DOMAIN}${split.prefix}`, "utf8").digest("hex").slice(0, PROMPT_CACHE_KEY_HEX_CHARS);
}

/**
 * The wire messages with the first (system) message as two text parts: the shared start with the one breakpoint, then
 * the per-call tail. Every other message is unchanged. Null when the first message is not a framed system text (a call
 * that puts a fixed sentence first, `sharedFirstChatMessages`, or a packet with no per-call tail).
 */
export function promptCacheMarkedMessages(messages: readonly PromptCacheWireMessage[]): readonly PromptCacheWireMessage[] | null {
  const split = sharedStartOf(messages);
  if (split === null) return null;
  const parts: readonly PromptCacheTextPart[] = Object.freeze([
    Object.freeze({ type: "text" as const, text: split.prefix, prompt_cache_breakpoint: PROMPT_CACHE_EXPLICIT_MODE }),
    Object.freeze({ type: "text" as const, text: split.tail })
  ]);
  return Object.freeze([Object.freeze({ role: messages[0]!.role, content: parts }), ...messages.slice(1)]);
}

/**
 * A request body as it would be without its prompt-cache members: `prompt_cache_key` and `prompt_cache_options` left out,
 * and a split system message joined back into its one text. The other members keep their order, so the text
 * (JSON.stringify) is the body the gateway builds without a member, byte for byte. Null when the body carries none.
 */
export function promptCacheMembersRemoved(body: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> | null {
  const messages = Array.isArray(body.messages) ? body.messages as readonly unknown[] : null;
  const first = messages?.[0];
  const parts = typeof first === "object" && first !== null && Array.isArray((first as { content?: unknown }).content)
    ? (first as { content: readonly unknown[] }).content : null;
  if (!Object.hasOwn(body, "prompt_cache_key") && !Object.hasOwn(body, "prompt_cache_options") && parts === null) return null;
  const plain: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(body)) {
    if (name === "prompt_cache_key" || name === "prompt_cache_options") continue;
    plain[name] = name === "messages" && parts !== null && messages !== null
      ? [{ ...(first as Record<string, unknown>), content: parts.map((part) => (part as { text?: unknown }).text).join("") }, ...messages.slice(1)]
      : value;
  }
  return Object.freeze(plain);
}

/**
 * The ways to send one call with this form, most wanted first; today's body (no member) is always the caller's last
 * resort. "key" needs a key (`keySource`, the call's own packet); "explicit-after-frame" falls back to "explicit" for a call
 * whose system message cannot be split.
 */
export function promptCacheVariants(form: PreviewPromptCacheForm, wireMessages: readonly PromptCacheWireMessage[],
  keySource: PromptPacket["messages"]): readonly PromptCacheVariant[] {
  if (form === "key") {
    const key = promptCacheKeyOf(keySource);
    return key === null ? [] : [Object.freeze({ messages: wireMessages, members: Object.freeze({ prompt_cache_key: key }) })];
  }
  const explicit = Object.freeze({ messages: wireMessages, members: Object.freeze({ prompt_cache_options: PROMPT_CACHE_EXPLICIT_MODE }) });
  if (form === "explicit") return [explicit];
  const marked = promptCacheMarkedMessages(wireMessages);
  return marked === null ? [explicit]
    : [Object.freeze({ messages: marked, members: Object.freeze({ prompt_cache_options: PROMPT_CACHE_EXPLICIT_MODE }) }), explicit];
}
