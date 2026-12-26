"use client";

import { useCallback, useState } from "react";
import { useWaitPolling } from "./v4/useWaitPolling";

/** How long the page waits before it reads once more, after one failed reading, two, three and so on. */
export const QUIET_REREAD_PAUSES_MS: readonly number[] = Object.freeze([2_000, 5_000, 10_000, 30_000, 60_000]);

/**
 * After a change the site has made, the page reads the account again to show what is true now. That reading can fail on
 * its own (the connection drops for a second), and that says nothing about the change: the page shows the change's result,
 * says nothing about the reading, and repeats it here by itself until it comes.
 *
 * Only a reading is ever given to this: a change is sent once, by the person's own press. `read` throws when it could not
 * read. `again` starts the readings (at once, then with growing pauses; rarely while the tab is hidden), `stop` ends
 * them, and so do a reading that came, the page going away, and a browser that no longer holds a session.
 */
export function useQuietReread(read: () => Promise<void>): Readonly<{ again: () => void; stop: () => void }> {
  // Every start has its own number, so one that follows a stop at once still begins afresh.
  const [reading, setReading] = useState({ on: false, start: 0 });
  useWaitPolling(async () => { await read(); return "DONE"; }, {
    everyMs: QUIET_REREAD_PAUSES_MS[0]!, afterFailureMs: QUIET_REREAD_PAUSES_MS, enabled: reading.on, restartKey: reading.start, needsSession: true
  });
  const again = useCallback(() => setReading((now) => ({ on: true, start: now.start + 1 })), []);
  const stop = useCallback(() => setReading((now) => (now.on ? { ...now, on: false } : now)), []);
  return { again, stop };
}
