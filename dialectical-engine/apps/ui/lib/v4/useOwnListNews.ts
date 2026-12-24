"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContractHttpError } from "@debateai/contract";
import { holdsNoSession } from "../contractClient.js";
import { boundedRead } from "./digPageChange.js";
import { NEVER_DRAWN, NOT_DRAWN } from "./pageRedraw.js";
import { useLiveReading, type LiveRedraw } from "./liveReading.js";
import { keepReadingPlace } from "./readingPlace.js";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";
import { useLiveChanges } from "./useLiveChanges.js";

/*
 * A part of a page that shows something of the person's own list (their questions, the ones not started yet, their private copies) follows
 * the changes made elsewhere: in another tab, on another device, by a debate that ends. The part keeps its own first read and what it draws;
 * here is only the quiet read again. Such a part holds cards and no box, so a new version is drawn at once, also while a question is typed
 * beside it: nothing that is typed belongs to it, and what the person reads or writes stays where it is on the screen.
 */

/** A list may take several requests to read; without an answer for this long the read is given up, and tried again later. */
const LIST_READ_LIMIT_MS = 30_000;

/** One read of the part, from the moment it was sent. */
export type SentRead = Readonly<{ turn: number; sentAt: number }>;

/**
 * `on` false: nothing is listened to and nothing read. `read` reads the part again; `same` says that the page already shows what came back;
 * `draw` puts it on the page.
 *
 * The part's own reads (its first, one the person asked for) are numbered here too: `sent()` as one goes out, and `stands(it)` once it is in,
 * false when a read sent after it is already on the page. `readAt`: when the newest read that is in was sent, also one that changed nothing.
 */
export function useOwnListNews<Read>(part: Readonly<{ on: boolean; read: () => Promise<Read>; same: (next: Read) => boolean; draw: (next: Read) => void }>):
  Readonly<{ sent: () => SentRead; stands: (read: SentRead) => boolean; readAt: number }> {
  const { on } = part;
  const latest = useRef(part);
  useBrowserLayoutEffect(() => { latest.current = part; });
  const order = useRef({ sent: 0, stands: 0 });
  const [readAt, setReadAt] = useState(0);
  // Before the first read is in, it counts as sent when the part was switched on.
  const switchedOn = useMemo(() => (on ? Date.now() : 0), [on]);
  const sent = useCallback((): SentRead => ({ turn: (order.current.sent += 1), sentAt: Date.now() }), []);
  const stands = useCallback((read: SentRead): boolean => {
    if (read.turn < order.current.stands) return false;
    order.current.stands = read.turn;
    setReadAt(read.sentAt);
    return true;
  }, []);
  const readNews = async (): Promise<LiveRedraw> => {
    // A read left over from before a sign-out is not sent.
    if (!latest.current.on || holdsNoSession()) return NEVER_DRAWN;
    const mine = sent();
    let next: Read;
    try {
      next = await boundedRead(latest.current.read(), LIST_READ_LIMIT_MS);
    } catch (failure) {
      return failure instanceof ContractHttpError && failure.status === 401 ? NEVER_DRAWN : NOT_DRAWN;
    }
    if (!latest.current.on || holdsNoSession() || !stands(mine) || latest.current.same(next)) return { kind: "SAME" };
    keepReadingPlace(() => flushSync(() => latest.current.draw(next)));
    return { kind: "DRAWN" };
  };
  const { again } = useLiveReading(readNews, null);
  useLiveChanges(on ? { list: true, readAt: Math.max(readAt, switchedOn) } : null, again);
  return { sent, stands, readAt };
}
