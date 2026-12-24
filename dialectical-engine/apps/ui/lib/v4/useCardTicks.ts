"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { contractClient } from "@/lib/contractClient";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { publicDigParentKey } from "./publicDig";
import { useDigUndo } from "./digUndo";
import { runningNow, severalFit } from "./severalDigs";

/*
 * The cards a person ticked under the main question of a public debate, for as long as the page is open: they stay ticked while another
 * place is read in the panel. A card whose dig started, or that another dig took, is unticked; one that did not start for any other
 * reason stays ticked, so the person can press again. Memory only, but for the while the tab is away for a sign-in (lib/signInTrip.ts).
 */

export type CardTicks = Readonly<{
  /** The ticked cards that are on the page now, in the order the page lists them. */
  ticked: readonly string[];
  toggle: (card: string, on: boolean) => void;
  clear: () => void;
}>;

export function useCardTicks(publicRef: string, cards: readonly string[]): CardTicks {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const entries = useDigUndo();
  const parent = publicDigParentKey(publicRef, null);
  // Each dig unticks its card once: the person may tick the same card again later.
  const counted = useRef(new Set<number>());
  useEffect(() => {
    const over = entries.filter((entry) => entry.parentRunId === parent && !counted.current.has(entry.id)
      && (entry.result?.kind === "STARTED" || (entry.result?.kind === "REFUSED" && entry.result.cardTaken !== undefined)));
    if (over.length === 0) return;
    for (const entry of over) counted.current.add(entry.id);
    const places = new Set(over.map((entry) => entry.targetKey.replace(/^(?:picks|path):/u, "")));
    setChosen((before) => new Set([...before].filter((card) => !places.has(card))));
  }, [entries, parent]);
  const toggle = useCallback((card: string, on: boolean): void => setChosen((before) => {
    const next = new Set(before);
    if (on) next.add(card);
    else next.delete(card);
    return next;
  }), []);
  const clear = useCallback((): void => setChosen(new Set()), []);
  useSignInTrip(`ticks:${publicRef}`, {
    carry: () => (chosen.size === 0 ? null : { for: null, data: [...chosen] }),
    ready: cards.length > 0,
    putBack: (data) => setChosen((now) => new Set([...now, ...data as readonly string[]]))
  });
  const ticked = useMemo(() => cards.filter((card) => chosen.has(card)), [cards, chosen]);
  return useMemo(() => ({ ticked, toggle, clear }), [ticked, toggle, clear]);
}

/** The newest rows of the person's own list: more debates than one person can have open at once. */
const OWN_ROWS = 30;

/** How often the count is read again while it is what keeps Start off. */
const FULL_READ_EVERY_MS = 10_000;

/** How long one read of the count may take: past it the count is not known, and the next read is free to go. */
const READ_LIMIT_MS = 8_000;

/**
 * How many debates and digs the person has running now, for a press of `ticked` cards; null until a read answers. Read once two cards are
 * ticked, again at each change of `round` and when the tab is shown again; and, while there is no room for the ticked ones, every few
 * seconds with the tab shown, so Start comes back by itself once enough of them have finished.
 */
export function useRunningNow(ticked: number, round: string): number | null {
  const [running, setRunning] = useState<number | null>(null);
  const wanted = ticked > 1;
  const full = wanted && !severalFit(running, ticked);
  const readNow = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
    let here = true;
    let reading = false;
    const read = async (): Promise<void> => {
      if (reading) return;
      reading = true;
      let limit: ReturnType<typeof setTimeout> | undefined;
      try {
        const index = await Promise.race([
          contractClient.readAnswerIndex(OWN_ROWS, 0),
          new Promise<never>((_resolve, reject) => {
            limit = setTimeout(() => reject(new Error("RUNNING_COUNT_READ_LATE")), READ_LIMIT_MS);
          })
        ]);
        if (here) setRunning(runningNow(index));
      } catch {
        // Not known: nothing is said of it, and the server alone decides.
        if (here) setRunning(null);
      } finally {
        clearTimeout(limit);
        reading = false;
      }
    };
    readNow.current = () => void read();
    const back = (): void => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    document.addEventListener("visibilitychange", back);
    return () => {
      here = false;
      readNow.current = null;
      document.removeEventListener("visibilitychange", back);
    };
  }, [wanted, round]);
  useEffect(() => {
    if (!full) return undefined;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") readNow.current?.();
    }, FULL_READ_EVERY_MS);
    return () => clearInterval(timer);
  }, [full]);
  return running;
}
