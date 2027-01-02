"use client";
import { useCallback, useRef, useState } from "react";

/**
 * The one alert of a form, kept up while the next try runs. Taking it away at the press and putting it back with the
 * answer moved everything under it up and down again for a sentence that had not changed.
 *
 * `say` shows a sentence (and names the field it belongs to), or clears it with null. A request notes `since()` before
 * it starts and calls `settle` with it once its answer is in: if nothing was said meanwhile, the old sentence goes.
 * `first` is a sentence the form already opens with.
 * `round` changes with every `say`; AuthAlert redraws its line for it, so a screen reader hears the same sentence again.
 */
export function useHeldError<Field extends string = string>(first: () => string | null = () => null) {
  const [shown, setShown] = useState<Readonly<{ error: string | null; field: Field | null; round: number }>>(() => ({ error: first(), field: null, round: 0 }));
  const count = useRef(0);
  const say = useCallback((error: string | null, field: Field | null = null) => {
    count.current += 1;
    setShown({ error, field: error === null ? null : field, round: count.current });
  }, []);
  const since = useCallback(() => count.current, []);
  const settle = useCallback((noted: number) => {
    if (count.current === noted) setShown(now => now.error === null ? now : { error: null, field: null, round: now.round });
  }, []);
  return { ...shown, say, since, settle };
}
