"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { SavedQuestionSummary } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { same } from "./pageRedraw.js";
import { useOwnListNews } from "./useOwnListNews.js";

/**
 * "Not started yet" on "My questions": the questions the account keeps, read as the page opens, and again by itself when one is kept,
 * started or deleted elsewhere. A read that fails shows nothing new. `gone`: a question deleted here leaves the list, and no read that was on
 * its way brings it back.
 */
export function useOwnSavedList(on: boolean): Readonly<{ list: readonly SavedQuestionSummary[]; gone: (id: string) => void }> {
  const [list, setList] = useState<readonly SavedQuestionSummary[]>([]);
  const deleted = useRef(new Set<string>());
  const read = async (): Promise<readonly SavedQuestionSummary[]> =>
    (await contractClient.listSavedQuestions()).questions.filter((one) => !deleted.current.has(one.id));
  const { sent, stands } = useOwnListNews({ on, read, same: (next) => same(list, next), draw: setList });
  const first = useRef(read);
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const mine = sent();
    void first.current().then((next) => { if (live && stands(mine)) setList(next); }, () => undefined);
    return () => { live = false; };
  }, [on, sent, stands]);
  const gone = useCallback((id: string): void => {
    deleted.current.add(id);
    setList((now) => now.filter((one) => one.id !== id));
  }, []);
  return { list, gone };
}
