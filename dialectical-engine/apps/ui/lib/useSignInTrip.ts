"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { carryOnSignInTrip, signInTripArrives, signInTripNotSent, takeSignInTripPart, type Carry } from "./signInTrip.js";

/**
 * A part of a page that can be put back after the trip. `carry` says what it holds now, `putBack` gives it back once, when `ready` and only to the
 * same account; `goes`: what was pressed is to be pressed again by itself.
 */
export function useSignInTrip(key: string, { carry, ready, putBack }: Readonly<{ carry: Carry; ready: boolean; putBack: (data: unknown, goes: boolean) => void }>): void {
  const latest = useRef({ carry, putBack });
  latest.current = { carry, putBack };
  const [came, setCame] = useState(false);
  useEffect(() => {
    return carryOnSignInTrip(key, () => latest.current.carry());
  }, [key]);
  useEffect(() => {
    let here = true;
    void signInTripArrives().then((back) => { if (here && back) setCame(true); });
    return () => { here = false; };
  }, [key]);
  const give = useCallback((): void => {
    const part = takeSignInTripPart(key);
    if (part === null) return;
    try {
      latest.current.putBack(part.data, part.goes);
    } catch {
      // Written by a page of another version: the person presses again.
      signInTripNotSent();
      return;
    }
    requestAnimationFrame(() => { if (part.scroll > 0 && window.scrollY === 0) window.scrollTo(0, part.scroll); });
  }, [key]);
  useEffect(() => { if (came && ready) give(); }, [came, ready, give]);
}
