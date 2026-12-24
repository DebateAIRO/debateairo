"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AskRoom } from "@/lib/billing/room";

/*
 * What the ask page may offer (how wide, each share) can change
 * while it is open, with an upload or with new settings. The page reads the room again every 5 minutes, when the window gets focus and
 * when the tab becomes visible again, so the new widths reach the start step without a load. The same reads tell the page that
 * another version of the site serves; loading it is lib/v3/newVersionLoad.ts's. Nothing is kept in the browser.
 */

/** While the ask page is open, the room is read again this often, and on focus and on becoming visible. */
export const SITE_VERSION_POLL_MS = 300_000;

/**
 * `latestRoom`: the room as last read, handed to the start step so the new widths reach it; a read of this hook's own that fails keeps
 * the room before it there (the page's other reads are as they were), so a passing fault never takes step 2's card away. `readAgain`:
 * one such read now, for the page's restore (the restore's fresh room read that failed took the card away, and Start
 * then sent the line without the kept paths).
 */
export function useSiteVersion(input: Readonly<{ room: AskRoom | null; refresh: () => Promise<AskRoom | null> }>): Readonly<{
  latestRoom: AskRoom | null;
  readAgain(): void;
}> {
  const { room } = input;
  const refresh = useRef(input.refresh);
  refresh.current = input.refresh;
  const lastRead = useRef<AskRoom | null>(null);
  // The room before one of this hook's own reads failed; null once a read answers again.
  const [kept, setKept] = useState<AskRoom | null>(null);

  useEffect(() => {
    if (room === null) return;
    lastRead.current = room;
    setKept(null);
  }, [room]);

  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  const readAgain = useCallback((): void => {
    const before = lastRead.current;
    const failed = (): void => { if (alive.current) setKept(before); };
    void refresh.current().then((value) => {
      if (value === null) failed();
      else if (alive.current) lastRead.current = value;
    }, failed);
  }, []);

  useEffect(() => {
    const onVisible = (): void => {
      if (document.visibilityState === "visible") readAgain();
    };
    const timer = setInterval(readAgain, SITE_VERSION_POLL_MS);
    window.addEventListener("focus", readAgain);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", readAgain);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [readAgain]);

  return { latestRoom: room ?? kept, readAgain };
}
