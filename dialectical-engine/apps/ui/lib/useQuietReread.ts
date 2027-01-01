"use client";

import { useCallback, useEffect, useState } from "react";
import { holdsNoSession } from "./contractClient";
import { useWaitPolling } from "./v4/useWaitPolling";

/** How long the page waits before it reads once more, after one failed reading, two, three and so on. */
export const QUIET_REREAD_PAUSES_MS: readonly number[] = Object.freeze([2_000, 5_000, 10_000, 30_000, 60_000]);
/**
 * How long one reading may take. A connection can swallow a request without an answer or an error; the page then reads
 * again. Longer than the time in which the site's client lets one reading join another (lib/contractClient.ts), so the
 * next one is a request of its own.
 */
const READING_GIVES_UP_MS = 20_000;
/** How often a page whose sign-in ended looks whether the browser holds one again. It looks at a cookie and sends nothing. */
const SIGNED_IN_LOOK_MS = 2_000;

/** The reading, or a failure once it has had no answer for too long. */
export function readingInTime<T>(reading: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("READING_HAD_NO_ANSWER")), READING_GIVES_UP_MS);
    reading.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** IDLE: nothing is being read again. TRYING: a reading failed, and the next ones come by themselves. SIGNED_OUT: they wait for a sign-in. */
export type QuietRereadState = "IDLE" | "TRYING" | "SIGNED_OUT";

/**
 * After a change the site has made, the page reads the account again to show what is true now. That reading can fail on
 * its own (the connection drops for a second), and that says nothing about the change: the page shows the change's result,
 * and repeats the reading here by itself until it comes.
 *
 * Only a reading is ever given to this: a change is sent once, by the person's own press. `read` throws when it could not
 * read. `again` starts the readings (at once, then with growing pauses; rarely while the tab is hidden), `stop` ends
 * them, and so do a reading that came and the page going away. A browser that holds no session sends none; they go on
 * once it holds one again.
 */
export function useQuietReread(read: () => Promise<void>): Readonly<{ again: () => void; stop: () => void; state: QuietRereadState }> {
  // Every start has its own number, so one that follows a stop at once still begins afresh.
  const [reading, setReading] = useState({ on: false, start: 0 });
  const [signedOut, setSignedOut] = useState(false);
  useWaitPolling(async (stillWanted) => {
    try {
      if (holdsNoSession()) throw new Error("NO_SESSION_TO_READ_WITH");
      await readingInTime(read());
    } catch (failure) {
      if (stillWanted()) setSignedOut(holdsNoSession());
      throw failure;
    }
    if (stillWanted()) setReading((now) => ({ ...now, on: false }));
    return "DONE";
  }, {
    everyMs: QUIET_REREAD_PAUSES_MS[0]!, afterFailureMs: QUIET_REREAD_PAUSES_MS, enabled: reading.on, restartKey: reading.start, needsSession: true
  });
  const again = useCallback(() => { setSignedOut(false); setReading((now) => ({ on: true, start: now.start + 1 })); }, []);
  const stop = useCallback(() => setReading((now) => (now.on ? { ...now, on: false } : now)), []);
  useEffect(() => {
    if (!reading.on || !signedOut) return;
    const timer = setInterval(() => { if (!holdsNoSession()) again(); }, SIGNED_IN_LOOK_MS);
    return () => clearInterval(timer);
  }, [reading.on, signedOut, again]);
  return { again, stop, state: !reading.on ? "IDLE" : signedOut ? "SIGNED_OUT" : "TRYING" };
}
