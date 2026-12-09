/**
 * The mark of a debate's call on its way to the preview gate.
 *
 * Plain words: when the gate cannot hand an answer it paid for to the app (the runner stopped or crashed while the call
 * ran), the gate may keep that answer for an hour, so a later send of exactly the same bytes gets it without paying again.
 * Only a debate's calls are kept: the calls whose exact prompt the gateway recorded for their debate before sending
 * (`persistCallPrompt`, the runner's ledger-backed gateway), because a copy of that debate can read that record and send
 * the same bytes again. The API's own checks and the support chat record no prompt, so they never carry the mark.
 *
 * The mark rides on the fetch's own options as a symbol, so no vendor ever sees it; the preview's guarded fetch reads it.
 */
const KEEP_UNTAKEN: unique symbol = Symbol("debateai.preview.keep-untaken");

/** The same options, marked as a debate's call whose prompt is on record. */
export function withKeepUntakenMark(init: RequestInit): RequestInit {
  return Object.assign(init, { [KEEP_UNTAKEN]: true });
}

/** Whether these fetch options carry the mark. */
export function keepUntakenMarked(init: RequestInit | undefined): boolean {
  return init !== undefined && (init as Readonly<Record<symbol, unknown>>)[KEEP_UNTAKEN] === true;
}
