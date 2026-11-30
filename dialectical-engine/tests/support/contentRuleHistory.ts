import { ADDRESS_FORM_SENTENCE } from "@debateai/kernel";
import { CONTENT_RULE_TEXT, CONTENT_RULE_V1_TEXT } from "@debateai/providers";

/*
 * Content rule version 2 is the one the frame sends, and every fingerprint folds the rule's bytes. A seal or a packet recorded
 * before version 2 was sent holds version 1's bytes in the same place: these two read one as the other, so a test pins what shipped
 * (history) with version 1 and what the code sends now with version 2, and nothing else in the bytes may differ.
 */

/** `text` (a fingerprint text or a packet's content) with the rule the frame sends replaced by version 1's: as it was sealed before. */
export function beforeContentRuleV2(text: string): string {
  if (!text.includes(CONTENT_RULE_TEXT)) throw new Error("beforeContentRuleV2: the text carries no content rule version 2");
  return text.split(CONTENT_RULE_TEXT).join(CONTENT_RULE_V1_TEXT);
}

/** A text recorded before version 2 was sent (version 1's rule in it), as the code sends it now. */
export function withContentRuleV2(text: string): string {
  if (!text.includes(CONTENT_RULE_V1_TEXT)) throw new Error("withContentRuleV2: the text carries no content rule version 1");
  return text.split(CONTENT_RULE_V1_TEXT).join(CONTENT_RULE_TEXT);
}

/**
 * Any text the code sends (a packet's message, a contract's instruction, a fingerprint text) as it was before the step that sent
 * content rule version 2 and added the form of address after the language sentence (`ADDRESS_FORM_SENTENCE`): version 1's rule where
 * the rule is, and no address sentence. A test that pins bytes from before that step reads today's through this, so nothing else may
 * have moved.
 */
export function beforeSealStep(text: string): string {
  const ruled = text.includes(CONTENT_RULE_TEXT) ? beforeContentRuleV2(text) : text;
  return ruled.split(` ${ADDRESS_FORM_SENTENCE}`).join("");
}

/** A packet (any object whose `messages` carry `content`) as the code sent it before that step (`beforeSealStep` on each message). */
export function packetBeforeContentRuleV2<T extends { readonly messages: readonly Readonly<{ content: string }>[] }>(packet: T): T {
  return { ...packet, messages: packet.messages.map((message) => ({ ...message, content: beforeSealStep(message.content) })) };
}
