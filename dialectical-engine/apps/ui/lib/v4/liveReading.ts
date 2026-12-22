"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ContractHttpError } from "@debateai/contract";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";

/*
 * What a page does when it hears that something changed (`useLiveChanges`), in two halves that know nothing of any one page:
 *
 * - `createReadFirst`: the new version is read in the browser before anything on the screen is touched. A server redraw of a debate that is
 *   gone would replace the whole page, and the words being typed with it.
 * - `createDrawGate`: a new version is not drawn under an open box. It is held, the page may say so (`waiting`), and it is drawn when the
 *   box closes or when the person asks for it (`showNow`).
 */

/** What a read found, beside what is on the screen. `GONE`: the debate is no longer there to be shown. */
export type LiveReading = Readonly<{ state: "SAME" }> | Readonly<{ state: "CHANGED"; draw: () => void }> | Readonly<{ state: "GONE" }>;

export type DrawGate = Readonly<{
  /** A box is open, or words are being typed: nothing is drawn until every hold is let go. Answers how to let this one go. */
  hold: () => () => void;
  isHeld: () => boolean;
  /** Draws now, or once nothing holds; a newer version takes the place of one still waiting. */
  offer: (draw: () => void) => void;
  /** Is a new version waiting behind a box? */
  isWaiting: () => boolean;
  showNow: () => void;
  /** Lets go of a waiting version without drawing it (the debate is gone). */
  forget: () => void;
  onChange: (heard: () => void) => () => void;
}>;

export function createDrawGate(): DrawGate {
  const holds = new Set<symbol>();
  const watchers = new Set<() => void>();
  let waiting: (() => void) | null = null;
  const set = (next: (() => void) | null): void => {
    const told = (waiting === null) !== (next === null);
    waiting = next;
    if (told) for (const heard of [...watchers]) heard();
  };
  const showNow = (): void => {
    const draw = waiting;
    set(null);
    draw?.();
  };
  return Object.freeze({
    hold() {
      const mine = Symbol("hold");
      holds.add(mine);
      return () => {
        if (holds.delete(mine) && holds.size === 0) showNow();
      };
    },
    isHeld: () => holds.size > 0,
    offer(draw: () => void) {
      if (holds.size > 0) return set(draw);
      set(null);
      draw();
    },
    isWaiting: () => waiting !== null,
    showNow,
    forget: () => set(null),
    onChange(heard: () => void) {
      watchers.add(heard);
      return () => {
        watchers.delete(heard);
      };
    }
  });
}

/** After a failed read, the next one: twice as long each time, up to a minute; longer when the server asks for it. */
export const READ_AGAIN_MS = 10_000;
export const READ_AGAIN_LONGEST_MS = 60_000;

export type ReadFirst = Readonly<{ again: () => void; stop: () => void }>;

/**
 * One read at a time. A change heard during a read brings one more after it, and a read that fails is tried again while the tab is on
 * screen, so a change is never lost to a bad moment; the page keeps what it shows meanwhile. Only an ended session stops the tries.
 */
export function createReadFirst(options: Readonly<{ read: () => Promise<LiveReading>; gate: DrawGate; onGone: (held: boolean) => void }>): ReadFirst {
  let stopped = false;
  let reading = false;
  let more = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const afterFailure = (failure: unknown): void => {
    if (failure instanceof ContractHttpError && failure.code === "SESSION_REQUIRED") return;
    const asked = failure instanceof ContractHttpError ? failure.retryAfterMs ?? 0 : 0;
    const wait = Math.min(READ_AGAIN_LONGEST_MS, READ_AGAIN_MS * 2 ** failures);
    failures += 1;
    timer = setTimeout(() => {
      if (document.visibilityState !== "hidden") return again();
      document.addEventListener("visibilitychange", whenShown);
    }, Math.max(asked, wait * (1 + Math.random() / 4)));
  };
  const whenShown = (): void => {
    if (document.visibilityState !== "hidden") again();
  };
  const clear = (): void => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", whenShown);
  };

  const run = async (): Promise<void> => {
    reading = true;
    let found: LiveReading | null = null;
    let failure: unknown = null;
    try {
      found = await options.read();
    } catch (caught) {
      failure = caught;
    }
    reading = false;
    if (stopped) return;
    if (found === null && !more) return afterFailure(failure);
    if (found !== null) {
      failures = 0;
      if (found.state === "GONE") {
        options.gate.forget();
        options.onGone(options.gate.isHeld());
      } else if (found.state === "CHANGED") options.gate.offer(found.draw);
      // The screen already shows what is there: a version still waiting behind a box is out of date.
      else options.gate.forget();
    }
    if (more && !stopped) {
      more = false;
      again();
    }
  };
  const again = (): void => {
    if (stopped) return;
    clear();
    if (reading) more = true;
    else void run();
  };
  return Object.freeze({
    again,
    stop() {
      stopped = true;
      clear();
    }
  });
}

/** The page's gate, one for all its boxes, and whether a new version is waiting behind one. */
export function useDrawGate(): Readonly<{ gate: DrawGate; waiting: boolean }> {
  const [gate] = useState(createDrawGate);
  const waiting = useSyncExternalStore(gate.onChange, gate.isWaiting, () => false);
  return { gate, waiting };
}

/** While `held` is true (this box is open, words are typed in this field) nothing new is drawn. */
export function useHoldWhile(gate: DrawGate, held: boolean): void {
  useBrowserLayoutEffect(() => (held ? gate.hold() : undefined), [gate, held]);
}

/**
 * "Read in the browser first, then redraw", for one page: answers the function to call when something changed, which a refused press may
 * call as well as `useLiveChanges`. `read` compares what it read with what is on the screen; `onGone` hears whether a box is open.
 */
export function useReadFirst(gate: DrawGate, read: () => Promise<LiveReading>, onGone: (held: boolean) => void): () => void {
  const newest = useRef({ read, onGone });
  useBrowserLayoutEffect(() => {
    newest.current = { read, onGone };
  });
  const reader = useRef<ReadFirst | null>(null);
  useEffect(() => {
    const mine = createReadFirst({ gate, read: () => newest.current.read(), onGone: (held) => newest.current.onGone(held) });
    reader.current = mine;
    return () => {
      reader.current = null;
      mine.stop();
    };
  }, [gate]);
  return useMemo(() => () => reader.current?.again(), []);
}
