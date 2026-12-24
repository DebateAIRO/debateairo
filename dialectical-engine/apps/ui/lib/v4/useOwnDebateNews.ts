"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Answer, ContractClient } from "@debateai/contract";
import { contractClient, holdsNoSession } from "../contractClient.js";
import { boundedRead } from "./digPageChange.js";
import type { DigTypedWords } from "./digUndo.js";
import { useLiveReading, type LiveRedraw } from "./liveReading.js";
import { DIALOGS, goneByRead, NEVER_DRAWN, NOT_DRAWN, notDrawn, OWN_MAP_READ_GONE, useHeldDraw, useReadOrder, type PageRedraw, type ReadPageAgain }
  from "./pageRedraw.js";
import { keepReadingPlace } from "./readingPlace.js";
import { same } from "./same.js";
import { useBrowserLayoutEffect } from "./useBrowserLayoutEffect.js";
import { useLiveChanges } from "./useLiveChanges.js";
import { useWordsInBox, wordsLostTo } from "./wordsInBoxes.js";

/*
 * A person's own debate, open in a tab, follows what happens to it elsewhere: a dig that landed, a path or the main answer written again, a
 * press of "Make public" on another device, its delete. The tab's line only says that something changed; here the page reads what it shows
 * and draws it, or holds it while the person is writing.
 */

export type OwnDebatePage = Readonly<{
  /** The debate on screen; null: none, or the page has let go of it, and nothing is listened to. */
  runId: string | null;
  /** Its answer as the page shows it; null while the debate is not finished. */
  answer: Answer | null;
  draw: (next: Answer) => void;
  /** An unfinished debate: asks how it stands, where the page's own watch no longer does. */
  readRun: () => void;
  /** The digs: parts with reads of their own, which draw only what changed. */
  readDigs: () => Promise<unknown>;
  /** Whether it is private, public or waiting to be. */
  readStage: () => void;
  /** What its public page changed as the map shows it, and its own read; that read is null when the debate is not public. */
  publicChanges: unknown;
  readPublic: ReadPageAgain | null;
  /** The debate is not there any more: takes it off the page. */
  gone: () => void;
  /** What the person has typed on the map and not sent, asked for at that moment. */
  typed: () => readonly string[];
  /** What of it a drawing took away, to be shown to copy. */
  wordsLost: (words: readonly DigTypedWords[]) => void;
}>;

/** This tab's own Delete, or Make public, is on its way: its answer says what became of the debate, better than a read beside it can. */
const ANSWERS_FOR_ITSELF = '[data-delete-private-step="WORKING"], [data-make-public-step="CHECKING"]';

/** When the server read a debate that it handed over with the page: at the earliest, as the browser asked for the page. */
const pageAskedFor = (): number => (typeof performance === "undefined" ? 0 : performance.timeOrigin);

/** `handedOver`: the server handed the debate over with the page. `showNow` is null unless a new version waits behind something being written. */
export function useOwnDebateNews(page: OwnDebatePage, handedOver: boolean,
  client: Pick<ContractClient, "readRunAnswer"> = contractClient): Readonly<{ showNow: (() => void) | null }> {
  const latest = useRef(page);
  useBrowserLayoutEffect(() => { latest.current = page; });
  useWordsInBox(() => (page.runId === null ? [] : page.typed().map((text) => ({ of: "VIEW" as const, text }))));
  const [readAt] = useState(() => (handedOver ? pageAskedFor() : Date.now()));
  const { drawOrHold, letGo } = useHeldDraw();
  const rest = useHeldDraw();
  const order = useReadOrder();
  const show = useCallback((draw: () => void): void => {
    const lost = wordsLostTo(() => flushSync(draw));
    if (lost.length > 0) flushSync(() => latest.current.wordsLost(lost));
  }, []);
  /** An open dialog belongs to the debate as it was when it opened: what would change it is read once it is closed. */
  const besideDialogs = (read: () => void): void => {
    const now = (): PageRedraw => {
      read();
      return { kind: "DRAWN", openPlaces: [] };
    };
    rest.letGo();
    if (document.querySelector(DIALOGS) === null) now();
    else rest.drawOrHold(now, null);
  };

  const take = (next: Answer): PageRedraw => {
    const over = latest.current.answer;
    if (same(over, next)) {
      letGo();
      return { kind: "SAME", openPlaces: [] };
    }
    return drawOrHold(() => {
      // The page's own watch of a rewrite may have read a newer one while this waited.
      if (latest.current.answer !== over) again();
      else keepReadingPlace(() => show(() => latest.current.draw(next)));
      return { kind: "DRAWN", openPlaces: [] };
    }, null);
  };

  const readNews = async (): Promise<LiveRedraw> => {
    const { runId, answer } = latest.current;
    if (runId === null || holdsNoSession()) return NEVER_DRAWN;
    if (answer === null) {
      besideDialogs(() => latest.current.readRun());
      return { kind: "SAME" };
    }
    const turn = order.begin();
    let next: Answer;
    try {
      next = await boundedRead(client.readRunAnswer(runId));
    } catch (failure) {
      if (latest.current.runId !== runId || holdsNoSession()) return NEVER_DRAWN;
      if (goneByRead(failure, OWN_MAP_READ_GONE) !== "NOT_PUBLIC") return notDrawn(failure);
      if (document.querySelector(ANSWERS_FOR_ITSELF) !== null) return NOT_DRAWN;
      letGo();
      rest.letGo();
      show(() => latest.current.gone());
      return { kind: "GONE" };
    }
    if (latest.current.runId !== runId || holdsNoSession()) return NEVER_DRAWN;
    const own = order.newer(turn) ?? order.stand(turn, take(next));
    besideDialogs(() => latest.current.readStage());
    const [there] = await Promise.all([
      latest.current.readPublic?.({ cause: null }, null) ?? ({ kind: "SAME" } as const),
      latest.current.readDigs().catch(() => undefined)
    ]);
    if (own.kind === "HELD" || there.kind === "HELD") {
      return { kind: "HELD", showNow: () => {
        if (own.kind === "HELD") own.showNow();
        if (there.kind === "HELD") there.showNow();
      } };
    }
    return there.kind === "NOT_DRAWN" ? there : own.kind === "DRAWN" ? { kind: "DRAWN" } : there;
  };
  const { answer, publicChanges } = page;
  const { again, showNow } = useLiveReading(readNews, useMemo(() => ({ answer, publicChanges }), [answer, publicChanges]));
  useLiveChanges(page.runId === null ? null : { runId: page.runId, readAt }, again);
  return { showNow };
}
