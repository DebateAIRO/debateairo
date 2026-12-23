"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { contractClient } from "@/lib/contractClient";
import { publicDigParentKey } from "./publicDig";
import { useDigUndo } from "./digUndo";
import { runningNow } from "./severalDigs";

/*
 * The cards a person ticked under the main question of a public debate, for as long as the page is open: they stay ticked while another
 * place is read in the panel. A card whose dig started, or that another dig took, is unticked; one that did not start for any other
 * reason stays ticked, so the person can press again. Memory only.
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
  const ticked = useMemo(() => cards.filter((card) => chosen.has(card)), [cards, chosen]);
  return useMemo(() => ({ ticked, toggle, clear }), [ticked, toggle, clear]);
}

/** The newest rows of the person's own list: more debates than one person can have open at once. */
const OWN_ROWS = 30;

/**
 * How many debates and digs the person has running now, read while `wanted`, again at each change of `round`, and when the tab is shown
 * again; null until a read answers.
 */
export function useRunningNow(wanted: boolean, round: string): number | null {
  const [running, setRunning] = useState<number | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
    let here = true;
    const read = async (): Promise<void> => {
      try {
        const index = await contractClient.readAnswerIndex(OWN_ROWS, 0);
        if (here) setRunning(runningNow(index));
      } catch {
        // Not known: nothing is said of it, and the server alone decides.
        if (here) setRunning(null);
      }
    };
    const back = (): void => {
      if (document.visibilityState === "visible") void read();
    };
    void read();
    document.addEventListener("visibilitychange", back);
    return () => {
      here = false;
      document.removeEventListener("visibilitychange", back);
    };
  }, [wanted, round]);
  return running;
}
