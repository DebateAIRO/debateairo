"use client";

import { useEffect, useState } from "react";
import type { ContractClient, ReplyReadingState } from "@debateai/contract";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { formatDate, t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import type { LocaleCode } from "@/lib/i18n/locales";
import { Note } from "@/components/ui/kit";
import { Sec } from "@/components/settings/SettingsFrame";

/** The section's id on the Settings page, and in its list of sections. */
export const REPLY_READING_SECTION = "fixproblems";

/** What the section shows: the whole switch while offered, or only a yes still on that can be taken back while not offered. */
type Shown = Extract<ReplyReadingState, { offered: true }> | Readonly<{ offered: false; on_since: string }>;
const shownOf = (read: ReplyReadingState): Shown | null =>
  read.offered ? read : read.on_since === undefined ? null : { offered: false, on_since: read.on_since };

/**
 * Settings → "Help us fix problems" (migration 0235): the person's own yes that our team may read what the AIs replied in one of
 * their debates when something went wrong there, to find the fault. Off unless they turn it on here; they can turn it off at any
 * time. Under it, how many times our team read a reply of their debates, and when last.
 *
 * While the server offers it, the whole switch. While it does not, the section is drawn only when the person's own earlier yes is
 * still on: one sentence that nothing is read now, and Turn off, so the yes cannot come back by itself when the server offers the
 * switch again. Otherwise (not offered and off, a failed read, no session) the section is not drawn at all, and `onShown(false)`
 * keeps it out of the page's list of sections.
 */
export function ReplyReadingCard({ catalog, locale, client = contractClient, onShown }: {
  catalog: MessageCatalog;
  locale: LocaleCode;
  client?: Pick<ContractClient, "readReplyReading" | "switchOnReplyReading" | "switchOffReplyReading">;
  onShown?: (shown: boolean) => void;
}) {
  const [state, setState] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (holdsNoSession()) { onShown?.(false); return () => { active = false; }; }
    // A client that cannot read it, a refusal or a failure all leave the section out.
    void Promise.resolve().then(() => client.readReplyReading()).then(
      (read) => { if (!active) return; const shown = shownOf(read); setState(shown); onShown?.(shown !== null); },
      () => { if (!active) return; setState(null); onShown?.(false); }
    );
    return () => { active = false; };
  }, [client, onShown]);

  if (state === null) return null;
  const on = !state.offered || state.state === "on";
  const change = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const shown = shownOf(on ? await client.switchOffReplyReading() : await client.switchOnReplyReading());
      setState(shown);
      if (shown === null) onShown?.(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const date = (value: string) => formatDate(locale, value, { dateStyle: "long" });
  const button = (
    <div className="row">
      {/* A button that says what it does, like the other switches of Settings; the heading and the state describe it. */}
      <button type="button" className={busy ? "btn out off" : "btn out"} aria-describedby="reply-reading-heading reply-reading-state"
        disabled={busy} onClick={() => { void change(); }}>
        {on ? t(catalog, "settings.replyReading.turnOff") : t(catalog, "settings.replyReading.turnOn")}
      </button>
    </div>
  );
  const failure = failed ? <Note kind="bad" role="status">{t(catalog, "settings.replyReading.failed")}</Note> : null;
  if (!state.offered) {
    return (
      <Sec id={REPLY_READING_SECTION} title={t(catalog, "settings.replyReading.title")} icon="help" kind="tell" headingId="reply-reading-heading">
        <p className="t2 read" role="status" id="reply-reading-state" data-reply-reading="paused">
          {t(catalog, "settings.replyReading.paused", { date: date(state.on_since) })}
        </p>
        {button}
        {failure}
      </Sec>
    );
  }
  return (
    <Sec id={REPLY_READING_SECTION} title={t(catalog, "settings.replyReading.title")} icon="help" kind="tell" headingId="reply-reading-heading">
      <p className="t2 read" id="reply-reading-text">{t(catalog, "settings.replyReading.text")}</p>
      <p className="t2" role="status" id="reply-reading-state" data-reply-reading={state.state}>
        {on && state.on_since !== null ? t(catalog, "settings.replyReading.onSince", { date: date(state.on_since) }) : t(catalog, "settings.replyReading.off")}
      </p>
      {button}
      {failure}
      <p className="sm t2" data-reply-reading-count={state.reads}>
        {state.reads === 0 || state.last_read_at === null
          ? t(catalog, "settings.replyReading.readsNone")
          : tPlural(catalog, "settings.replyReading.reads", state.reads, locale, { date: date(state.last_read_at) })}
      </p>
    </Sec>
  );
}
