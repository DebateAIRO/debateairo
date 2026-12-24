"use client";

import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

/*
 * A page can come back as it was: the browser puts whole pages away and takes them out at Back or Forward, and the router keeps what the
 * server once drew. A person's own things on such a page may have been deleted meanwhile, or belong to somebody who has signed out. So what
 * was on the screen before is not shown again until it has been read again.
 */

/**
 * `away`: the browser has put this page away; what is the person's own is off it by then, since the browser may show the page before it runs
 * anything here. `times`: how often it was taken out again.
 */
export function usePutAway(): Readonly<{ away: boolean; times: number }> {
  const [state, setState] = useState({ away: false, times: 0 });
  useEffect(() => {
    const putAway = (event: PageTransitionEvent): boolean => {
      if (event.persisted) flushSync(() => setState((now) => (now.away ? now : { ...now, away: true })));
      return event.persisted;
    };
    const takenOut = (event: PageTransitionEvent): void => {
      if (putAway(event)) setState((now) => ({ away: false, times: now.times + 1 }));
    };
    window.addEventListener("pagehide", putAway);
    window.addEventListener("pageshow", takenOut);
    return () => {
      window.removeEventListener("pagehide", putAway);
      window.removeEventListener("pageshow", takenOut);
    };
  }, []);
  return state;
}

/** Names alone: nothing of what was drawn is held. */
const drawn = new Set<string>();

/**
 * Whether this drawing was on the screen of this tab before: the router kept it. The server names each one as it draws it, since what the
 * router hands over at Back may be another copy with the same old content.
 */
export function drawnBefore(name: string): boolean {
  return drawn.has(name);
}

export function rememberDrawn(name: string): void {
  drawn.add(name);
}
