import { z } from "zod";

/**
 * The line an open page keeps to the API, so that it learns at once that what it shows has changed. A frame says only that something
 * changed and never what: the page then reads again through its normal route, which checks the reader as always.
 *
 *   PAGE    the public page reads differently (or is gone, or back)
 *   CARDS   the state of a card on it differs
 *   DEBATE  the person's own debate on screen differs
 *   LIST    the person's own list differs
 */
export const LIVE_LINE_EVENTS = ["PAGE", "CARDS", "DEBATE", "LIST"] as const;
export type LiveLineEvent = (typeof LIVE_LINE_EVENTS)[number];

/**
 * The header a token travels in: on the public debate's read, on the line's opening and on `once`. The token stands for what was there to
 * read; it is compared and sent back (`last-event-id`), and means nothing to anyone but the API.
 */
export const LIVE_TOKEN_HEADER = "x-debateai-live";

/** A frame's data. `spread_ms`: the page waits a random part of this before it reads, so the readers of a crowded debate come one by one. */
export const LiveLineFrameSchema = z.strictObject({ spread_ms: z.number().int().min(0).max(30_000) });
/** The answer of `?once=1`: no line, the token as it is now. */
export const LiveLineLookSchema = z.strictObject({ token: z.string().min(1).max(200) });
export type LiveLineLook = z.infer<typeof LiveLineLookSchema>;
