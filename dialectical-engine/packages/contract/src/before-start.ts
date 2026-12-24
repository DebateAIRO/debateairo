import { z } from "zod";

/**
 * WHICH QUESTION, OR WHICH DIG BOX, a small AI call before Start was made for: a random id the page makes the moment the question is made
 * (at Next) or a dig's box first opens. The page sends the same id with every such call and with Start, so what those calls took is tied to
 * the debate they were for and comes back when the site stops it. It is made of nothing the person wrote, and it lets nobody do anything:
 * the server mixes it with the person who sends it, so another person's id is only an unknown one.
 *
 * Always optional. A request without it (a page from before) counts as such a call always did. This file imports only zod, so every
 * request's file can use it.
 */
export const BeforeStartIdSchema = z.uuid();
export type BeforeStartId = z.infer<typeof BeforeStartIdSchema>;
