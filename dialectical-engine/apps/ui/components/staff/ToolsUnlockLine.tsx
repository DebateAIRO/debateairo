"use client";
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { ContractHttpError, type ToolsUnlockState } from "@debateai/contract";
import { createToolsUnlockClient, type ToolsUnlockClient } from "../../lib/toolsUnlockApi.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import type { CountRead } from "./staffReads.js";
import { I, Note } from "@/components/ui/kit";
import { Btn } from "./StaffParts";

const K = "staff.toolsUnlock";
/**
 * The only reads the line makes by itself, besides the read and the ask right after a key touch. Every staff read slides the team
 * session's 15-minute idle limit, so the line never reads on a schedule that could keep a forgotten page signed in: while the hour
 * is being started it reads every few seconds, for at most five minutes in all; at the end of an hour asked this way it reads once,
 * and, while the tools still answer unlocked with no end (the hour began a little after its ask, so it ends a little later), again
 * every half minute, at most six times. Then, and for an hour started by hand, it reads nothing until the next key touch.
 */
const UNLOCKING_POLL_MS = 5_000;
const UNLOCKING_LIMIT_MS = 5 * 60_000;
/** A moment past the hour's end, when the lock is read again. */
const AFTER_END_MS = 5_000;
const AFTER_END_REREAD_MS = 30_000;
const AFTER_END_REREADS = 6;

/** `afterEnd`: how many reads followed an hour's end that still answered unlocked with no end; absent outside that. */
type View = Readonly<{ state: ToolsUnlockState; note: string | null; afterEnd?: number }>;

/** The words of a refused ask, by the server's code; a 404 means this server cannot start the hour itself: nothing is shown. */
function refusalNote(failure: unknown): string | null | "OFF" {
  if (!(failure instanceof ContractHttpError)) return `${K}.refused`;
  if (failure.status === 404) return "OFF";
  if (failure.serverCode === "TOOLS_UNLOCK_TOUCH_STALE") return `${K}.stale`;
  if (failure.serverCode === "TOOLS_UNLOCK_DAY_LIMIT") return `${K}.dayLimit`;
  return `${K}.refused`;
}

/**
 * The team tools' lock, on the Team page under the key's own panel (migration 0245). Every change on the page needs the
 * independent security alert's fresh proof, which the server keeps for one hour at a time. Each key touch that opened the page
 * (`touches` counts them) reads the lock and, while it is locked, asks for the hour: "being unlocked, about a minute", then
 * "unlocked until HH:MM". When the hour ends the page says so and offers one more touch of the key (`onTouch`). At the day's
 * limit it says so, with no button. Where the server cannot start the hour itself the line is never shown.
 */
export function ToolsUnlockLine({ client, catalog = staffEnglish, locale = "en", touches, onTouch, busy = false, shown = true, onRead }: {
  client?: ToolsUnlockClient;
  catalog?: MessageCatalog;
  locale?: LocaleCode;
  touches: number;
  onTouch: () => void;
  busy?: boolean;
  /** False while the page has not opened yet: the lock is read, and its line shows with the rest of the page. */
  shown?: boolean;
  /** Takes the read that follows a key touch, so the page can open with the line already in its place. */
  onRead?: CountRead;
}): JSX.Element | null {
  const api = useMemo(() => client ?? createToolsUnlockClient(), [client]);
  const [view, setView] = useState<View | null>(null);
  const reads = useRef(0);
  /** When this touch's "being unlocked" began (the page's clock); null outside it. */
  const unlockingSince = useRef<number | null>(null);
  useEffect(() => () => { reads.current++; api.cancel(); }, [api]);

  // A new key touch: read the lock; while it is locked and the day's limit is not reached, ask for the hour.
  useEffect(() => {
    if (touches === 0) return;
    const mine = ++reads.current;
    unlockingSince.current = null;
    const read = (async () => {
      let state: ToolsUnlockState;
      try {
        state = await api.read();
      } catch {
        // Not offered here, or not readable now: nothing is shown rather than a guess.
        if (mine === reads.current) setView(null);
        return;
      }
      let note: string | null = null;
      if (state.state === "LOCKED" && state.used_today < state.day_limit) {
        try {
          state = await api.ask();
        } catch (failure) {
          const refused = refusalNote(failure);
          if (refused === "OFF") { if (mine === reads.current) setView(null); return; }
          note = refused;
        }
      }
      if (mine === reads.current) setView({ state, note });
    })();
    onRead?.(read);
  }, [api, touches]);

  // While the hour is being started, read again every few seconds, for at most five minutes; once an hour asked this way runs, read
  // once when it ends, then, while still unlocked with no end known, every half minute at most six times. Nothing else is read until
  // the next key touch.
  useEffect(() => {
    if (view === null) return;
    const { state } = view;
    if (state.state !== "UNLOCKING") unlockingSince.current = null;
    else unlockingSince.current ??= Date.now();
    let delay: number | null = null;
    if (state.state === "UNLOCKING") {
      // Still being started after five minutes: the hour did not come; the page stops asking and offers one more touch.
      if (Date.now() - unlockingSince.current! >= UNLOCKING_LIMIT_MS) {
        setView({ state: { ...state, state: "LOCKED", until: null }, note: `${K}.notFinished` });
        return;
      }
      delay = Math.min(UNLOCKING_POLL_MS, unlockingSince.current! + UNLOCKING_LIMIT_MS - Date.now());
    } else if (state.state === "UNLOCKED" && state.until !== null) {
      delay = Math.max(1_000, Date.parse(state.until) - Date.now() + AFTER_END_MS);
    } else if (state.state === "UNLOCKED" && view.afterEnd !== undefined && view.afterEnd < AFTER_END_REREADS) {
      delay = AFTER_END_REREAD_MS;
    }
    if (delay === null) return;
    const mine = reads.current;
    const timer = setTimeout(() => {
      void api.read().then((next) => {
        if (mine !== reads.current) return;
        // Locked again: after an hour that ran, it ended; after one that was being started, it did not finish.
        const note = next.state !== "LOCKED" ? null : state.state === "UNLOCKED" ? `${K}.ended` : `${K}.notFinished`;
        // After an hour's end, still unlocked with no end known: counted, so the reads after the end stop at their limit.
        const afterEnd = state.state === "UNLOCKED" && next.state === "UNLOCKED" && next.until === null ? (view.afterEnd ?? -1) + 1 : undefined;
        setView(afterEnd === undefined ? { state: next, note } : { state: next, note, afterEnd });
      }, () => {
        if (mine !== reads.current) return;
        // The read failed (the team session may have ended): the line never keeps saying what it can no longer know. At the end
        // of the hour it is known to be over, so the lock and one more touch are shown; while being unlocked nothing is shown.
        setView(state.state === "UNLOCKED" ? { state: { ...state, state: "LOCKED", until: null }, note: `${K}.ended` } : null);
      });
    }, Math.min(Math.max(delay, 0), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [api, view]);

  if (view === null || !shown) return null;
  const { state, note } = view;
  if (state.state === "UNLOCKING") {
    return <div role="status" data-tools-unlock="UNLOCKING"><Note kind="tell" icon="lock" title={t(catalog, `${K}.unlocking`)}/></div>;
  }
  if (state.state === "UNLOCKED") {
    const until = state.until === null ? null : formatDate(locale, state.until, { hour: "2-digit", minute: "2-digit" });
    return <div role="status" data-tools-unlock="UNLOCKED"><Note kind="quiet" icon="key" title={until === null ? t(catalog, `${K}.unlocked`) : t(catalog, `${K}.unlockedUntil`, { time: until })}/></div>;
  }
  const atLimit = state.used_today >= state.day_limit || note === `${K}.dayLimit`;
  return <div role="status" data-tools-unlock="LOCKED">
    <Note kind={note === null || note === `${K}.ended` ? "tell" : "bad"} icon="lock" title={t(catalog, `${K}.locked`)}>
      <div className="stack g8">
        {atLimit ? <p className="t2">{t(catalog, `${K}.dayLimit`, { count: state.day_limit })}</p> : note !== null ? <p className="t2">{t(catalog, note)}</p> : null}
        {atLimit ? null : <div><Btn cls="sm" disabled={busy} onClick={onTouch}><I.key/>{t(catalog, `${K}.again`)}</Btn></div>}
      </div>
    </Note>
  </div>;
}
