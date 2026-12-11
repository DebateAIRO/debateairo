import { randomUUID } from "node:crypto";
import { TypedDomainError, redactSupportText } from "@debateai/kernel";
import type { SupportLanguage } from "@debateai/support-kb/catalog";
import type { SupportContentContext, SupportKeyPort } from "./keys.js";
import { createSupportConversationCapability, hashSupportCapability } from "./session.js";

/**
 * The help chat's saved conversations (migration 0252). Each exchange the chat admitted is saved as two turns: what the person
 * wrote, with the passwords, codes and keys redactSupportText recognises masked, and what the helper showed. Both are sealed under
 * the conversation's own data key, which is stored only wrapped under the support master key. The plaintext, the data key and the
 * sealed copies are zero-filled once used. The route decides which replies are saved (never a reply with help numbers for a
 * message read as a crisis, nothing before the limiter admits the message); this module only saves what it is handed. A save for
 * an account that is not active (being closed, or gone) writes nothing and throws.
 */

/** How a saved exchange was answered: the outcomes 0252's turn table accepts. CRISIS (the help-numbers reply) is never among them. */
export const HELP_CHAT_SAVED_OUTCOMES = Object.freeze([
  "ANSWER_GROUNDED", "NO_SOURCE", "OFF_TOPIC", "THREAT", "REFUSE_SAFETY", "REFUSE_ZONE", "REFUSE_INJECTION",
  "ANSWER_INCIDENT", "NO_INCIDENT", "DEGRADED", "DISABLED", "RATE_LIMITED"
] as const);
export type HelpChatSavedOutcome = typeof HELP_CHAT_SAVED_OUTCOMES[number];
export function isHelpChatSavedOutcome(value: unknown): value is HelpChatSavedOutcome {
  return typeof value === "string" && (HELP_CHAT_SAVED_OUTCOMES as readonly string[]).includes(value);
}

/** What the helper showed: its text, the ids of the help articles and of the buttons it offered, and its one link if any. */
export type HelpChatShown = Readonly<{
  outcome: HelpChatSavedOutcome;
  text: string;
  sources: readonly string[];
  actions: readonly string[];
  link?: string;
}>;

/** The browser's handle on a saved conversation: the token to send back, and the reference a person can quote. */
export type HelpChatSaved = Readonly<{ conversation: string; reference: string }>;

export interface HelpChatRepositoryPort {
  resolve(tokenSha256: string, ownerRef: string | null): Promise<Readonly<{
    conversationId: string; wrappedKey: Uint8Array; turnCount: number;
  }> | null>;
  append(exchange: Readonly<{
    conversationId: string; tokenSha256: string; ownerRef: string | null; language: string; wrappedKey?: Uint8Array;
    outcome: string; personTurnId: string; personContent: Uint8Array; helperTurnId: string; helperContent: Uint8Array;
  }>): Promise<"STORED" | "START_NEW" | "OWNER_GONE">;
}

export interface HelpChatConversationPort {
  /**
   * Saves one exchange. `token` is the one the browser sent back (null: none); a token that names no conversation of this
   * account (or of nobody, when signed out), one past its 12 months, or one that is full silently starts a new conversation,
   * whose token is returned. Throws on any failure; the route answers anyway.
   */
  record(input: Readonly<{
    token: string | null;
    ownerRef: string | null;
    language: SupportLanguage;
    personText: string;
    shown: HelpChatShown;
  }>): Promise<HelpChatSaved>;
}

export class HelpChatConversationError extends TypedDomainError {
  constructor(code: string) {
    super(code, code);
    this.name = "HelpChatConversationError";
  }
}

/** The most turns a conversation holds (0252's CHECK); the exchange after that opens a new one. */
const HELP_CHAT_TURN_LIMIT = 400;

/** The reference shown beside a conversation: the first eight characters of its id, upper case. */
export function helpChatReference(conversationId: string): string {
  return conversationId.slice(0, 8).toUpperCase();
}

/** The authenticated data of one sealed turn: the conversation, the turn, who wrote it and how the message was answered. */
export function helpChatTurnContext(
  conversationId: string, turnId: string, role: "person" | "helper", outcome: string
): SupportContentContext {
  return Object.freeze({ kind: "conversation-turn", conversationId, turnId, role, outcome, purpose: "content" });
}

/** What a helper turn's plaintext holds, as sealed: the text (masked as the person's is), the article and button ids, the link. */
function helperPayload(shown: HelpChatShown): string {
  return JSON.stringify({
    text: redactSupportText(shown.text).text, sources: [...shown.sources], actions: [...shown.actions],
    ...(shown.link === undefined ? {} : { link: shown.link })
  });
}

export function createHelpChatConversations(input: Readonly<{
  keys: Pick<SupportKeyPort, "createDataKey" | "unwrapDataKey" | "sealContent">;
  repository: HelpChatRepositoryPort;
}>): HelpChatConversationPort {
  const { keys, repository } = input;

  /** Seals both turns under `dataKey` and saves them; the sealed copies are zero-filled whatever happens. */
  async function seal(
    dataKey: Uint8Array,
    exchange: Readonly<{ conversationId: string; tokenSha256: string; ownerRef: string | null; language: string; wrappedKey?: Uint8Array }>,
    personText: string,
    shown: HelpChatShown
  ): Promise<"STORED" | "START_NEW" | "OWNER_GONE"> {
    const personTurnId = randomUUID();
    const helperTurnId = randomUUID();
    const person = Buffer.from(redactSupportText(personText).text, "utf8");
    const helper = Buffer.from(helperPayload(shown), "utf8");
    let personContent: Buffer | undefined;
    let helperContent: Buffer | undefined;
    try {
      personContent = keys.sealContent(helpChatTurnContext(exchange.conversationId, personTurnId, "person", shown.outcome), dataKey, person);
      helperContent = keys.sealContent(helpChatTurnContext(exchange.conversationId, helperTurnId, "helper", shown.outcome), dataKey, helper);
      return await repository.append({
        ...exchange, outcome: shown.outcome, personTurnId, personContent, helperTurnId, helperContent
      });
    } finally {
      person.fill(0);
      helper.fill(0);
      personContent?.fill(0);
      helperContent?.fill(0);
    }
  }

  return Object.freeze({
    record: async (request: Parameters<HelpChatConversationPort["record"]>[0]): Promise<HelpChatSaved> => {
      if (!isHelpChatSavedOutcome(request.shown.outcome)) throw new HelpChatConversationError("HELP_CHAT_OUTCOME_NOT_SAVED");
      const tokenSha256 = request.token === null ? null : hashSupportCapability("support-conversation", request.token);
      const found = tokenSha256 === null ? null : await repository.resolve(tokenSha256, request.ownerRef);
      if (found !== null && tokenSha256 !== null && request.token !== null && found.turnCount + 2 <= HELP_CHAT_TURN_LIMIT) {
        const wrapped = Buffer.from(found.wrappedKey);
        let dataKey: Buffer | undefined;
        try {
          dataKey = await keys.unwrapDataKey({ kind: "conversation", ref: found.conversationId }, wrapped);
          const outcome = await seal(dataKey, {
            conversationId: found.conversationId, tokenSha256, ownerRef: request.ownerRef, language: request.language
          }, request.personText, request.shown);
          if (outcome === "STORED") {
            return Object.freeze({ conversation: request.token, reference: helpChatReference(found.conversationId) });
          }
          if (outcome === "OWNER_GONE") throw new HelpChatConversationError("HELP_CHAT_ACCOUNT_NOT_ACTIVE");
        } finally {
          wrapped.fill(0);
          dataKey?.fill(0);
          if (found.wrappedKey instanceof Uint8Array) found.wrappedKey.fill(0);
        }
      }
      // A new conversation: its own token, id and data key.
      const capability = createSupportConversationCapability();
      const lease = await keys.createDataKey({ kind: "conversation", ref: capability.conversationId });
      const wrapped = Buffer.from(lease.wrapped.bytes);
      try {
        const outcome = await seal(lease.dataKey, {
          conversationId: capability.conversationId, tokenSha256: capability.tokenSha256, ownerRef: request.ownerRef,
          language: request.language, wrappedKey: wrapped
        }, request.personText, request.shown);
        if (outcome === "OWNER_GONE") throw new HelpChatConversationError("HELP_CHAT_ACCOUNT_NOT_ACTIVE");
        if (outcome !== "STORED") throw new HelpChatConversationError("HELP_CHAT_NEW_CONVERSATION_REFUSED");
        return Object.freeze({ conversation: capability.token, reference: helpChatReference(capability.conversationId) });
      } finally {
        lease.close();
        wrapped.fill(0);
        lease.wrapped.bytes.fill(0);
      }
    }
  });
}

/** One sealed turn as 0252's readers hand it out (the content as hex). */
export type HelpChatSealedTurn = Readonly<{
  turn_id: string; seq: number; role: "person" | "helper"; outcome: string; at: string; content: string;
}>;

/** One turn opened: the person's text, or the helper's text with its article and button ids and its link. */
export type HelpChatOpenedTurn = Readonly<{
  turnId: string; seq: number; role: "person" | "helper"; outcome: string; at: string;
  text: string; sources: readonly string[]; actions: readonly string[]; link: string | null;
}>;

/**
 * Reads a turn's plaintext: the person's is the masked text itself; the helper's is the JSON sealed above. A helper payload that
 * is not that shape is refused rather than shown half.
 */
export function readHelpChatTurnText(role: "person" | "helper", plaintext: string): Readonly<{
  text: string; sources: readonly string[]; actions: readonly string[]; link: string | null;
}> {
  if (role === "person") return Object.freeze({ text: plaintext, sources: [], actions: [], link: null });
  let value: unknown;
  try { value = JSON.parse(plaintext); } catch { throw new HelpChatConversationError("HELP_CHAT_TURN_INVALID"); }
  const payload = value as { text?: unknown; sources?: unknown; actions?: unknown; link?: unknown } | null;
  const ids = (list: unknown): list is string[] => Array.isArray(list) && list.every((item) => typeof item === "string");
  if (payload === null || typeof payload !== "object" || typeof payload.text !== "string" || !ids(payload.sources)
    || !ids(payload.actions) || (payload.link !== undefined && typeof payload.link !== "string")) {
    throw new HelpChatConversationError("HELP_CHAT_TURN_INVALID");
  }
  return Object.freeze({ text: payload.text, sources: Object.freeze([...payload.sources]), actions: Object.freeze([...payload.actions]),
    link: payload.link ?? null });
}

/**
 * Opens a conversation's sealed turns, as the Team page's reading does once the database wrote the opening down: the wrapped key
 * (hex) is unwrapped under the support master key, each turn opened under its own authenticated data, and the key and each
 * plaintext zero-filled after.
 */
export async function openHelpChatTurns(
  keys: Pick<SupportKeyPort, "unwrapDataKey" | "openContent">,
  conversationId: string,
  wrappedKeyHex: string,
  turns: readonly HelpChatSealedTurn[]
): Promise<readonly HelpChatOpenedTurn[]> {
  const wrapped = Buffer.from(wrappedKeyHex, "hex");
  let dataKey: Buffer | undefined;
  try {
    dataKey = await keys.unwrapDataKey({ kind: "conversation", ref: conversationId }, wrapped);
    const opened: HelpChatOpenedTurn[] = [];
    for (const turn of turns) {
      const ciphertext = Buffer.from(turn.content, "hex");
      let plaintext: Buffer | undefined;
      try {
        plaintext = keys.openContent(helpChatTurnContext(conversationId, turn.turn_id, turn.role, turn.outcome), dataKey, ciphertext);
        opened.push(Object.freeze({ turnId: turn.turn_id, seq: turn.seq, role: turn.role, outcome: turn.outcome, at: turn.at,
          ...readHelpChatTurnText(turn.role, plaintext.toString("utf8")) }));
      } finally {
        ciphertext.fill(0);
        plaintext?.fill(0);
      }
    }
    return Object.freeze(opened);
  } finally {
    wrapped.fill(0);
    dataKey?.fill(0);
  }
}
