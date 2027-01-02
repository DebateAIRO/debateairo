/*
 * A mailed link carries its secret after the "#". A page that reads it takes it out of the address at once, and out of
 * the two other places the router (Next.js) keeps the address in:
 *  - its own part of the history entry, whose tree names the page by the full address the visit began with. That part must
 *    stay (an entry without it is one Back cannot draw: the address changes and the screen does not), so only the secret
 *    is cut from it;
 *  - its memory of the address, which it writes back at its next change (a refresh), the secret with it.
 */

/** `value` with `spent` cut out of every text in it. */
function without(value: unknown, spent: string): unknown {
  if (typeof value === "string") return value.split(spent).join("");
  if (Array.isArray(value)) return value.map((part) => without(part, spent));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, part]) => [key, without(part, spent)]));
  return value;
}

/** Takes the address's fragment out of this history entry: the address, and what the router wrote beside it. */
export function dropFragment(target: Pick<Window, "location" | "history">): void {
  const { history, location } = target;
  history.replaceState(without(history.state ?? null, location.hash), "", `${location.pathname}${location.search}`);
}

/**
 * The router's memory, once dropFragment has run in the page's first effects. The router listens to history.replaceState
 * only after those effects, so this waits for the next turn: the same entry written again without the router's own mark is
 * then a change of address to it, and it takes the clean address and the clean tree for its own. Returns what stops the wait.
 */
export function tellRouterFragmentIsGone(): () => void {
  const timer = window.setTimeout(() => {
    const state: unknown = window.history.state;
    // Only an entry the router wrote: anywhere else there is no router to tell.
    if (state === null || typeof state !== "object" || !("__NA" in state)) return;
    window.history.replaceState(null, "", window.location.href);
  }, 0);
  return () => window.clearTimeout(timer);
}
