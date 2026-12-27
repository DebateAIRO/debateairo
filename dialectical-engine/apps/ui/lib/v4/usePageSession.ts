"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ContractHttpError } from "@debateai/contract";
import { onConversationReset, onConversationWake } from "../../components/support/sessionChange.js";
import { heldSessionCookie } from "../contractClient.js";
import { loadPageForAnotherPerson } from "../loadPageAnew.js";
import { onceSignInDialogIsOver, signInDialogIsOpen } from "../signInMoment.js";
import { accountOfPage, pageCannotBeTold } from "../pageAccount.js";
import { dropAllDigs, type DigTypedWords } from "./digUndo.js";
import { liveLine } from "./liveLine.js";
import { resetPublicDigs } from "./publicDig.js";
import { SESSION_ANSWER_LATE_MS } from "./sessionDoubt.js";
import { onTabForgotten, tabIsOfRead } from "./tabKept.js";
import { wordsLostTo } from "./wordsInBoxes.js";

/*
 * Who is signed in on a page that stays open for hours. The page itself is the same for everyone and stays as it is; its parts for a
 * signed-in person follow the session: they go when it ends, in this tab or another, and are read afresh once the same person signs in again.
 * What they had typed in those parts is handed over first, to be shown to copy. For another person the parts go and the page is loaded anew:
 * an open page sends nothing for anybody but its own person (../pageAccount.ts).
 *
 * While the sign-in dialog is open it has the page, and everything typed on it stays: nothing here moves until it is closed.
 */

export type PageSession = Readonly<{
  /** Null while it is not known. */
  signedIn: boolean | null;
  /** Another number once the person on the page is not the one before: a part that holds what one person typed or ticked starts afresh. */
  turn: number;
  /**
   * True: this browser holds another session than the one the page shows, and the server has not said in time whose it is. Most often it is
   * the same person's, so what they typed stays where it is; what the server told of one person is not shown until it is known
   * (./sessionDoubt.ts tells the parts further down).
   */
  doubt: boolean;
}>;

/** In doubt the session is asked for again after this long, then after twice as long each time, */
export const SESSION_AGAIN_MS = 5_000;
/** up to this. */
export const SESSION_AGAIN_LONGEST_MS = 60_000;

const accountOf = (answer: unknown): string | null => {
  const account = typeof answer === "object" && answer !== null ? (answer as { asker_id?: unknown }).asker_id : null;
  return typeof account === "string" ? account : null;
};

/** What the page does with what is one person's, as the session moves. */
export type PageSessionHost = Readonly<{
  /** What they had typed in the parts that went as they signed out, to be shown to copy. */
  wordsLost?: (words: readonly DigTypedWords[]) => void;
  /** They signed out, and their parts are off the page. */
  signedOut?: () => void;
  /** Somebody else signed in: what the page kept of the last person's words goes, unseen. The page is loaded anew right after. */
  otherPerson?: () => void;
}>;

/**
 * `follow` false: the session is read once and never again. `look` compares the session this browser holds with the one the page shows, and
 * asks the server only when they differ; it is called when the tab is looked at, and by the page before it draws anything new.
 */
export function usePageSession(readSession: () => Promise<unknown>, follow: boolean, host: PageSessionHost):
  Readonly<{ session: PageSession; look: () => void }> {
  const [session, setSession] = useState<PageSession>({ signedIn: null, turn: 0, doubt: false });
  const latest = useRef(host);
  useEffect(() => { latest.current = host; });
  const looking = useRef<(() => void) | null>(null);
  useEffect(() => {
    let here = true;
    let reads = 0;
    let signedIn: boolean | null = null;
    /** The session the page shows; undefined: the server could not be asked, so the next look asks. */
    let held: string | null | undefined;
    /** Whose it was last; undefined: nobody signed in yet. */
    let account: string | null | undefined;
    /** The session the browser held as this look began to follow it; undefined: nothing was asked yet. */
    let opened: string | null | undefined;
    /** The session the server last said is theirs who is on the page. */
    let known: string | null = null;
    let late: ReturnType<typeof setTimeout> | undefined;
    let askAgain: ReturnType<typeof setTimeout> | undefined;
    let doubts = 0;
    let waitsForDialog = false;
    /** True while the sign-in dialog has the page; the session is then looked at once, when it is closed. */
    const dialogHasPage = (): boolean => {
      if (!signInDialogIsOpen()) return false;
      if (!waitsForDialog) {
        waitsForDialog = true;
        onceSignInDialogIsOver(() => {
          waitsForDialog = false;
          // A visitor's page that is still a visitor's has nothing to look at.
          if (here && !(signedIn === false && heldSessionCookie() === null)) changed();
        });
      }
      return true;
    };
    const answered = (): void => {
      clearTimeout(late);
      clearTimeout(askAgain);
      late = undefined;
      doubts = 0;
      setSession((now) => (now.doubt ? { ...now, doubt: false } : now));
    };
    const inDoubt = (): void => {
      clearTimeout(late);
      late = undefined;
      if (dialogHasPage()) return;
      setSession((now) => (now.doubt ? now : { ...now, doubt: true }));
      clearTimeout(askAgain);
      askAgain = setTimeout(() => {
        // A tab out of sight asks when it is looked at.
        if (document.visibilityState !== "hidden" && !dialogHasPage()) void read();
      }, Math.min(SESSION_AGAIN_LONGEST_MS, SESSION_AGAIN_MS * 2 ** doubts));
      doubts += 1;
    };

    const goes = (next: false | null): readonly DigTypedWords[] => {
      signedIn = next;
      return wordsLostTo(() => flushSync(() => setSession((now) => ({ ...now, signedIn: next, turn: now.turn + 1 }))));
    };
    /** The site's top bar hears of this tab's own sign-out by itself, and of nothing else. */
    const tellBar = (): void => { window.dispatchEvent(new Event("debateai:session-changed")); };
    /** `over` false: the page was opened and the server could not be asked, which is no sign-out. */
    const signedOut = (tell: boolean, over = true): void => {
      // A read on its way is of a session that is over.
      reads += 1;
      held = heldSessionCookie();
      if (signedIn === true) {
        // Their parts go also from a page that keeps no words.
        const lost = goes(false);
        latest.current.wordsLost?.(lost);
        if (tell) tellBar();
      } else {
        signedIn = false;
        setSession((now) => (now.signedIn === false ? now : { ...now, signedIn: false }));
      }
      // After their boxes went: a box still there would take the stopped dig's note over.
      if (over) latest.current.signedOut?.();
      answered();
    };
    let isAnothers = false;
    const anotherPerson = (): void => {
      reads += 1;
      if (isAnothers) return;
      isAnothers = true;
      // None of the last person's digs is sent or shown as the next one's.
      dropAllDigs();
      resetPublicDigs();
      // Their parts are off the page before anything else, and none is drawn for the next person before the load.
      goes(null);
      latest.current.otherPerson?.();
      void loadPageForAnotherPerson();
    };
    const signedInAs = (who: string | null): void => {
      const before = signedIn;
      // Another session than at the start, and this look never learned whose that was: another part of the page may have.
      const whose = account === undefined && known !== opened ? accountOfPage() ?? undefined : account;
      if (whose !== undefined && whose !== who) {
        anotherPerson();
        return;
      }
      if (before !== null && (before === false || account !== who)) tellBar();
      account = who;
      signedIn = true;
      setSession((now) => (now.signedIn === true ? now : { ...now, signedIn: true }));
    };
    const read = async (): Promise<void> => {
      const turn = (reads += 1);
      const asked = heldSessionCookie();
      const another = signedIn === true && asked !== known;
      if (another && follow) late ??= setTimeout(inDoubt, SESSION_ANSWER_LATE_MS);
      // The session the page shows is the browser's again, whatever was asked in between.
      else if (signedIn === true) answered();
      // Whose page this is, for what the tab keeps: the page's one read says that too.
      const tabIsOf = tabIsOfRead();
      if (opened === undefined) opened = asked;
      // Whose the page was is not known and never will be: whoever holds the session now is not taken for that person, and the answer is not needed.
      if (account === undefined && pageCannotBeTold()) anotherPerson();
      try {
        const who = accountOf(await readSession());
        if (!here || turn !== reads || dialogHasPage()) return;
        tabIsOf({ asker_id: who });
        // The tab knew of another person here before: the page is on its way to being theirs.
        if (turn !== reads) return;
        held = asked;
        known = asked;
        signedInAs(who);
        // Last: what was off the page in doubt comes back only once the page knows of another person.
        answered();
      } catch (failure) {
        if (!here || turn !== reads || dialogHasPage()) return;
        const over = failure instanceof ContractHttpError && failure.status === 401;
        // No answer says nothing of the session: who is on the page stays, and the next look asks again.
        if (over || signedIn === null) signedOut(true, over);
        if (over) return;
        held = undefined;
        if (another && follow) inDoubt();
      }
    };
    const look = (): void => {
      if (dialogHasPage()) return;
      const now = heldSessionCookie();
      if (now === null && held !== null && held !== undefined) signedOut(true);
      else if (now !== held && now !== null) void read();
    };
    /** Something said that the session changed: a browser that holds none any more needs no answer from the server. */
    const changed = (): void => {
      if (dialogHasPage()) return;
      if (heldSessionCookie() === null && typeof held === "string") signedOut(true);
      else void read();
    };

    void read();
    if (!follow) return () => { here = false; };
    looking.current = look;
    const seen = (): void => { if (document.visibilityState !== "hidden") look(); };
    const inThisTab = (event: Event): void => {
      if (event instanceof CustomEvent && (event.detail as { ended?: unknown } | null)?.ended === true && !dialogHasPage()) signedOut(false);
      else changed();
    };
    const stopHearing = [
      // Another tab of this browser signed out, or in.
      onConversationReset((reason) => { if (reason === "session-change") changed(); }),
      onConversationWake(look),
      // What the tab keeps was the last person's, which it may know where no read of this page's own was answered.
      onTabForgotten(({ next }) => { if (next !== null) anotherPerson(); }),
      // The line learns first of a session that ended by itself: it is refused, and the browser's cookie goes.
      liveLine().onOpenChange(() => queueMicrotask(() => { if (here) look(); }))
    ];
    window.addEventListener("debateai:staff-session-ended", inThisTab);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", seen);
    return () => {
      here = false;
      clearTimeout(late);
      clearTimeout(askAgain);
      looking.current = null;
      for (const stop of stopHearing) stop();
      window.removeEventListener("debateai:staff-session-ended", inThisTab);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [readSession, follow]);
  const look = useCallback((): void => looking.current?.(), []);
  return { session, look };
}
