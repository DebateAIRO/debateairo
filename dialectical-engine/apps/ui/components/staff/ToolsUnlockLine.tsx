"use client";
import { useEffect, useMemo, useRef, useState, type JSX } from "react";
import { ContractHttpError, type ToolsUnlockState } from "@debateai/contract";
import { createToolsUnlockClient, type ToolsUnlockClient } from "../../lib/toolsUnlockApi.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { I, Note } from "@/components/ui/kit";
import { Btn } from "./StaffParts";

const K = "staff.toolsUnlock";
/** Read again this often while the hour is being started, and after an hour started by hand, whose end the page does not know. */
const UNLOCKING_POLL_MS = 5_000;
const BY_HAND_POLL_MS = 120_000;
/** A moment past the hour's end, when the lock is read again. */
const AFTER_END_MS = 5_000;

type View = Readonly<{ state: ToolsUnlockState; note: string | null }>;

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
export function ToolsUnlockLine({ client, catalog = staffEnglish, locale = "en", touches, onTouch, busy = false }: {
  client?: ToolsUnlockClient;
  catalog?: MessageCatalog;
  locale?: LocaleCode;
  touches: number;
  onTouch: () => void;
  busy?: boolean;
}): JSX.Element | null {
  const api = useMemo(() => client ?? createToolsUnlockClient(), [client]);
  const [view, setView] = useState<View | null>(null);
  const reads = useRef(0);
  useEffect(() => () => { reads.current++; api.cancel(); }, [api]);

  // A new key touch: read the lock; while it is locked and the day's limit is not reached, ask for the hour.
  useEffect(() => {
    if (touches === 0) return;
    const mine = ++reads.current;
    void (async () => {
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
  }, [api, touches]);

  // While the hour is being started, read again every few seconds; once it runs, read again when it ends.
  useEffect(() => {
    if (view === null) return;
    const { state } = view;
    const delay = state.state === "UNLOCKING" ? UNLOCKING_POLL_MS
      : state.state === "UNLOCKED" ? (state.until === null ? BY_HAND_POLL_MS : Math.max(1_000, Date.parse(state.until) - Date.now() + AFTER_END_MS))
        : null;
    if (delay === null) return;
    const mine = reads.current;
    const timer = setTimeout(() => {
      void api.read().then((next) => {
        if (mine !== reads.current) return;
        // Locked again: after an hour that ran, it ended; after one that was being started, it did not finish.
        const note = next.state !== "LOCKED" ? null : state.state === "UNLOCKED" ? `${K}.ended` : `${K}.notFinished`;
        setView({ state: next, note });
      }, () => undefined);
    }, Math.min(delay, 2_147_483_647));
    return () => clearTimeout(timer);
  }, [api, view]);

  if (view === null) return null;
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
