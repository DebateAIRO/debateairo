import { useEffect, useState } from "react";
import { ContractHttpError, type ContractClient } from "@debateai/contract";
import { onConversationReset, onConversationWake } from "../components/support/sessionChange.js";
import { heldSessionCookie } from "./contractClient.js";
import { onSessionForgotten } from "./sessionForgotten.js";
import { SESSION_ANSWER_LATE_MS } from "./v4/sessionDoubt.js";
import { tabIsOfRead } from "./v4/tabKept.js";

/*
 * Who the site's top bar shows. It is above every page, on computers that several people use: what was read for one person, their name and how
 * much of their quota is used, is never shown to the next. The bar compares the session the browser holds with the one it last asked about,
 * whenever the tab is looked at or hears of a sign-in. While the browser holds another session than the one the server last named, and the server
 * has not said within a second whose, the account stands there without a name or a figure.
 */

/** "CHECKING": not known, so neither the account nor "Log in" is drawn. */
export type SessionState = "CHECKING" | "IN" | "OUT";

export type BarSession = Readonly<{
  state: SessionState;
  /** Another number for another person: nothing that was read for one is shown for the next. */
  person: number;
  /** What was read for this person, their name and their quota, is still that of who is signed in, as far as anybody knows. */
  named: boolean;
}>;

/** `hint`: what the server saw as it drew the page (a session cookie or none); without one the bar waits for the first answer. `readSession` stays the same function. */
export function useBarSession(readSession: ContractClient["readSession"], hint?: "IN" | "OUT"): BarSession {
  const [shown, setShown] = useState<BarSession>({ state: hint ?? "CHECKING", person: 0, named: true });
  useEffect(() => {
    let active = true;
    let reads = 0;
    /** The session last asked about, by the browser's readable cookie; undefined: that brought no answer, so the next look asks. */
    let held: string | null | undefined = heldSessionCookie();
    /** Whom the server last named; null: nobody yet. */
    let known: Readonly<{ account: unknown }> | null = null;
    /** The session whose name may stand on the bar: the one the bar began with, then the one the server last named. */
    let namedFor = heldSessionCookie();
    let late: ReturnType<typeof setTimeout> | undefined;

    const out = (): void => {
      reads += 1;
      clearTimeout(late);
      held = namedFor = heldSessionCookie();
      known = null;
      setShown((now) => (now.state === "OUT" ? now : { state: "OUT", person: now.person + 1, named: true }));
    };
    /** While the browser holds another session than the name's, the name goes. */
    const unname = (): void => { if (heldSessionCookie() !== namedFor) setShown((now) => (now.named ? { ...now, named: false } : now)); };
    /** `asLooked`: only the tab was looked at, so a question that got no answer says nothing of the session, and the bar shows no name. */
    const check = (asLooked = false): void => {
      const mine = reads += 1;
      const cookie = held = heldSessionCookie();
      const isOf = tabIsOfRead();
      clearTimeout(late);
      if (cookie !== namedFor) late = setTimeout(unname, SESSION_ANSWER_LATE_MS);
      void Promise.resolve().then(() => readSession()).then((read) => {
        // Whose page this is, for what the tab keeps: the bar is above every page, so no page reads the session for that.
        isOf(read);
        if (!active || mine !== reads) return;
        // The answer is about a session that is not the browser's any more.
        if (heldSessionCookie() !== cookie) return check(asLooked);
        const account = read.asker_id;
        // Nobody was named yet, and the session is not the one the bar began with: what was read with that one may be somebody else's.
        const another = known === null ? cookie !== namedFor : known.account !== account;
        known = { account };
        namedFor = cookie;
        clearTimeout(late);
        setShown((before) => ({ state: "IN", named: true, person: before.person + (another ? 1 : 0) }));
      }, (failure: unknown) => {
        if (!active || mine !== reads) return;
        if (heldSessionCookie() !== cookie) return check(asLooked);
        if (!asLooked || (failure instanceof ContractHttpError && failure.status === 401)) return out();
        held = undefined;
        unname();
      });
    };
    /** Asks the server only when the browser holds another session than the one last asked about. */
    const look = (): void => {
      const now = heldSessionCookie();
      if (now === held) return;
      if (now === null) out();
      else check(true);
    };
    const seen = (): void => { if (document.visibilityState !== "hidden") look(); };
    const changed = (event: Event): void => {
      if (event instanceof CustomEvent && (event.detail as { ended?: unknown } | null)?.ended === true) out();
      else check();
    };
    const stopHearing = [
      onSessionForgotten(look),
      onConversationReset((reason) => { if (reason === "session-change") look(); }),
      onConversationWake(look)
    ];
    window.addEventListener("debateai:staff-session-ended", changed);
    window.addEventListener("debateai:session-changed", changed);
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", seen);
    check();
    return () => {
      active = false;
      clearTimeout(late);
      for (const end of stopHearing) end();
      window.removeEventListener("debateai:staff-session-ended", changed);
      window.removeEventListener("debateai:session-changed", changed);
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [readSession]);
  return shown;
}
