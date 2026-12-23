"use client";

import { useCallback } from "react";
import type { PublicDebate } from "@debateai/contract";
import { COMES_BACK_BY_ITSELF } from "./afterReview.js";
import { useLiveReading } from "./liveReading.js";
import type { DebateGone, ReadPageAgain } from "./pageRedraw.js";
import { useLiveChanges } from "./useLiveChanges.js";

/**
 * The public page follows the changes other people make: the tab's line says that something changed, and the page's own function reads it
 * again and draws it, or holds it while someone is writing. Nothing here draws. A debate that is no longer
 * public is not listened to; one under review is, where the page brings it back by itself.
 *
 * `token`: what the server's read of the page answered with (null: an API that sends none). `lookAtSession`: called before each read, so
 * that nothing new is drawn beside what belongs to somebody who has signed out meanwhile.
 *
 * `readAgain` is the page's function for everything else that asks for a read (a refused press), so that it and the news know of each other.
 * `showNow` is null unless a new version is waiting behind something being written.
 */
export function usePublicPageLive(page: Readonly<{ debate: PublicDebate; gone: DebateGone | null; readAgain: ReadPageAgain }>, token: string | null,
  lookAtSession: () => void): Readonly<{ readAgain: ReadPageAgain; showNow: (() => void) | null }> {
  const { debate, gone, readAgain: read } = page;
  const { again, noted, showNow } = useLiveReading(() => {
    lookAtSession();
    return read({ cause: null }, null);
  }, gone ?? debate);
  useLiveChanges(gone === null || (COMES_BACK_BY_ITSELF && gone === "UNDER_REVIEW") ? { publicRef: debate.public_ref, token } : null, again);
  const readAgain = useCallback<ReadPageAgain>((change, own) => noted(() => read(change, own)), [noted, read]);
  return { readAgain, showNow };
}
