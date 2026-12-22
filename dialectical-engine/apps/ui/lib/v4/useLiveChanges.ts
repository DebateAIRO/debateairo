"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { liveLine, type LiveChange, type LiveWatch } from "./liveLine.js";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";

export type { LiveChange, LiveWatch } from "./liveLine.js";

const never = (): boolean => false;
const subscribeOpen = (heard: () => void): (() => void) => liveLine().onOpenChange(heard);
const readOpen = (): boolean => liveLine().isOpen();

/**
 * "Tell me when this debate, or my list, changed." `onChange` is called in the browser only, never during a render, and at most every 10 s;
 * nothing is redrawn by it: what to read and when to draw is the caller's (`useLiveReading` in `liveReading.ts` is what goes between). `watch` null: not listening.
 * A part that wants a debate and the list calls it twice; the tab still holds one line.
 *
 * After a sign-out nothing more is told of the account's list and debates; when another account signs in, whoever shows them is told once to look.
 *
 * A change is told once. A caller whose read then fails tries it again itself, as `useLiveReading` does.
 */
export function useLiveChanges(watch: LiveWatch | null, onChange: (change: LiveChange) => void): void {
  const newest = useRef({ watch, onChange });
  const listening = useRef<ReturnType<ReturnType<typeof liveLine>["listen"]> | null>(null);
  useBrowserLayoutEffect(() => {
    newest.current = { watch, onChange };
    if (watch !== null) listening.current?.update(watch);
  });
  // What is watched, without how fresh it is: a new read of the same debate goes on listening.
  const what = watch === null ? null : "list" in watch ? "list" : "runId" in watch ? `run ${watch.runId}` : `public ${watch.publicRef}`;
  useEffect(() => {
    const now = newest.current.watch;
    if (what === null || now === null) return;
    const listener = liveLine().listen(now, (change) => newest.current.onChange(change));
    listening.current = listener;
    return () => {
      listening.current = null;
      listener.stop();
    };
  }, [what]);
}

/** True while the line is open and heard from: a part with a timer of its own may rest it. Redraws its caller when that changes. */
export function useLiveLineOpen(): boolean {
  return useSyncExternalStore(subscribeOpen, readOpen, never);
}
