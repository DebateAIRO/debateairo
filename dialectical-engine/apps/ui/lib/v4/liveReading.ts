"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";

/*
 * Between "something changed" (`useLiveChanges`) and the page's own function that reads itself again and draws, or holds the new version
 * while someone is writing. That function decides what is drawn and when; here is only what it leaves open: one read of the news at a time,
 * another try when a read failed, and whether a new version is waiting that the person may ask for.
 */

/**
 * What such a function answers. DRAWN: on screen now. SAME: nothing on the screen is out of date, and nothing was drawn. HELD: read, and
 * drawn once nobody is writing, or at `showNow`. GONE: the debate left the page. NOT_DRAWN: the read failed; `again: false` when another
 * try cannot help (the session is over).
 */
export type LiveRedraw =
  | Readonly<{ kind: "DRAWN" | "SAME" | "GONE" }>
  | Readonly<{ kind: "HELD"; showNow: () => void }>
  | Readonly<{ kind: "NOT_DRAWN"; again?: boolean }>;

/** After a failed read, the next one: twice as long each time, up to a minute. */
export const READ_AGAIN_MS = 10_000;
export const READ_AGAIN_LONGEST_MS = 60_000;

/** `noted`: runs a read that something else asked for (a refused press), so that it and the news know of each other. */
export type Noted = <Answer extends LiveRedraw>(read: () => Promise<Answer>) => Promise<Answer>;
export type LiveReader = Readonly<{ again: () => void; noted: Noted; stop: () => void }>;

/**
 * News heard during a read brings one more read after it, and so does a second read beside the first: whichever ends last, the page ends
 * with the newest. Only a read of the news is tried again when it fails; a refused press says for itself what became of its read.
 */
export function createLiveReader(options: Readonly<{ readNews: () => Promise<LiveRedraw>; onHeld: (showNow: (() => void) | null) => void }>): LiveReader {
  let stopped = false;
  let running = 0;
  let more = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const whenShown = (): void => {
    if (document.visibilityState !== "hidden") again();
  };
  const clear = (): void => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", whenShown);
  };
  const tryLater = (): void => {
    clear();
    const wait = Math.min(READ_AGAIN_LONGEST_MS, READ_AGAIN_MS * 2 ** failures);
    failures += 1;
    timer = setTimeout(() => {
      if (document.visibilityState !== "hidden") return again();
      document.addEventListener("visibilitychange", whenShown);
    }, wait * (1 + Math.random() / 4));
  };

  const noted: Noted = async (read) => {
    if (running > 0) more = true;
    running += 1;
    try {
      const answer = await read();
      if (!stopped && answer.kind !== "NOT_DRAWN") {
        clear();
        failures = 0;
        options.onHeld(answer.kind === "HELD" ? answer.showNow : null);
      }
      return answer;
    } finally {
      running -= 1;
      if (running === 0 && more && !stopped) {
        more = false;
        again();
      }
    }
  };
  const readNews = async (): Promise<void> => {
    const answer = await noted(options.readNews).catch((): LiveRedraw => ({ kind: "NOT_DRAWN" }));
    // A read that is already on its way is the next try.
    if (answer.kind === "NOT_DRAWN" && answer.again !== false && running === 0 && !stopped) tryLater();
  };
  const again = (): void => {
    if (stopped) return;
    clear();
    if (running > 0) more = true;
    else void readNews();
  };
  return Object.freeze({
    again,
    noted,
    stop() {
      stopped = true;
      clear();
    }
  });
}

/**
 * For one page. `readNews`: the page's function, called as for news. `shown`: what the page shows of what that function draws, a new object
 * each time it draws; a held version draws itself when the box closes and tells nobody, and this is how it is known.
 *
 * `again` goes to `useLiveChanges`. `showNow` is null unless a new version is waiting behind something being written.
 */
export function useLiveReading(readNews: () => Promise<LiveRedraw>, shown: unknown): Readonly<{
  again: () => void; noted: Noted; showNow: (() => void) | null;
}> {
  const newest = useRef({ readNews, shown });
  useBrowserLayoutEffect(() => {
    newest.current = { readNews, shown };
  });
  const [held, setHeld] = useState<Readonly<{ showNow: () => void; over: unknown }> | null>(null);
  const reader = useRef<LiveReader | null>(null);
  useEffect(() => {
    const mine = createLiveReader({
      readNews: () => newest.current.readNews(),
      onHeld: (showNow) => setHeld(showNow === null ? null : { showNow, over: newest.current.shown })
    });
    reader.current = mine;
    return () => {
      reader.current = null;
      mine.stop();
    };
  }, []);
  const again = useCallback(() => reader.current?.again(), []);
  const noted = useCallback<Noted>((read) => reader.current?.noted(read) ?? read(), []);
  const showNow = useCallback(() => {
    setHeld(null);
    held?.showNow();
  }, [held]);
  return { again, noted, showNow: held !== null && Object.is(held.over, shown) ? showNow : null };
}
