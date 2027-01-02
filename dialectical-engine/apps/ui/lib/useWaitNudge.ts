"use client";
import { useEffect, useReducer } from "react";

/** How often a waiting part asks React to look again (ms). */
export const WAIT_NUDGE_MS = 100;

/**
 * Keeps a wait on the router from outliving its answer. A page asked for inside a transition (`useTransition` round `router.push` or
 * `router.refresh`) is drawn once its data is in, but in about a third of the presses React was not woken when it came: the page was
 * there after a fifth of a second and the grey outline stayed for 3.5 to 9 seconds, until anything at all was drawn again (flicker check,
 * 2 Jan 2027). So while `waiting`, the part draws itself again every WAIT_NUDGE_MS, which makes React try the waiting page again.
 */
export function useWaitNudge(waiting: boolean): void {
  const [, nudge] = useReducer((times: number) => times + 1, 0);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = window.setInterval(nudge, WAIT_NUDGE_MS);
    return () => window.clearInterval(timer);
  }, [waiting]);
}
