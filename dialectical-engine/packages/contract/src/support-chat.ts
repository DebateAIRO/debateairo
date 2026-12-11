import { z } from "zod";

/**
 * The help chat's conversation token: 32 random bytes, base64url without padding (43 characters). The server issues it with the
 * first saved exchange and keeps only its digest; the browser sends it back in the message body, never in a header or a URL.
 */
export const SupportConversationTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
export type SupportConversationToken = z.infer<typeof SupportConversationTokenSchema>;

/** The reference shown under "This conversation": the first eight characters of the conversation's id, upper case. */
export const SupportConversationReferenceSchema = z.string().regex(/^[0-9A-F]{8}$/u);
export type SupportConversationReference = z.infer<typeof SupportConversationReferenceSchema>;

/**
 * POST /v1/support/messages: the language, the text and, once the server issued one, the conversation's token. No other key. The
 * route checks the language against the support locales and the text's length itself.
 */
export const SupportMessageRequestSchema = z.object({
  language: z.string(),
  text: z.string(),
  conversation: SupportConversationTokenSchema.optional()
}).strict();
export type SupportMessageRequest = z.infer<typeof SupportMessageRequestSchema>;

/**
 * What a reply adds when its exchange was saved: the token to send with the next message and the reference. A reply without them
 * (a crisis reply, a refusal before the chat admits the message, or a save that failed) leaves the browser holding what it held.
 */
export const SupportConversationFieldsSchema = z.object({
  conversation: SupportConversationTokenSchema,
  reference: SupportConversationReferenceSchema
});
export type SupportConversationFields = z.infer<typeof SupportConversationFieldsSchema>;
