/**
 * What a gate's client asks before it sends one request a second time.
 *
 * A gate that does not take a member of a request refuses it and stays active, and the same request then goes once more without that member,
 * inside the one fetch of the call. Whoever made the call may have been asked to end in between, and its own check stands before that fetch
 * only. So the call hands its check along, on the fetch's own options as a symbol: no vendor ever sees it.
 */
const BEFORE_SENDING_AGAIN: unique symbol = Symbol("debateai.preview.before-sending-again");

/** The same options with `ask`, which throws to keep the second send; what it throws leaves the fetch as it is. */
export function withAskBeforeSendingAgain(init: RequestInit, ask: () => void): RequestInit {
  return Object.assign(init, { [BEFORE_SENDING_AGAIN]: ask });
}

/** The check these options carry, or undefined: a second send of them is always made. */
export function askBeforeSendingAgainOf(init: RequestInit | undefined): (() => void) | undefined {
  return (init as Readonly<Record<symbol, (() => void) | undefined>> | undefined)?.[BEFORE_SENDING_AGAIN];
}
