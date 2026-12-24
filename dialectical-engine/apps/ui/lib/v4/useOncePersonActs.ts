"use client";

import { useEffect, useRef, useState } from "react";

/** Someone who used the page this recently is still in front of it. */
export const STILL_HERE_MS = 60_000;
/** Not `scroll`: the page scrolls by itself when it keeps the reading place. */
const ACTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchstart"] as const;

/**
 * `value`, given on only to a person who is there: at once when they used the page within the last minute, else when they next do. For what is
 * read with the person's session because the page changed by itself: a tab left open must not keep a session from running out.
 */
export function useOncePersonActs<Value>(value: Value): Value {
  const [given, setGiven] = useState<Readonly<{ value: Value }>>({ value });
  const actedAt = useRef<number | null>(null);
  useEffect(() => {
    // Opening the page is an act.
    actedAt.current ??= Date.now();
    if (Object.is(given.value, value)) return undefined;
    if (Date.now() - actedAt.current < STILL_HERE_MS) {
      setGiven({ value });
      return undefined;
    }
    const acted = (): void => setGiven({ value });
    for (const act of ACTS) window.addEventListener(act, acted, { passive: true });
    return () => { for (const act of ACTS) window.removeEventListener(act, acted); };
  }, [value, given]);
  useEffect(() => {
    const acted = (): void => { actedAt.current = Date.now(); };
    for (const act of ACTS) window.addEventListener(act, acted, { passive: true });
    return () => { for (const act of ACTS) window.removeEventListener(act, acted); };
  }, []);
  return given.value;
}
