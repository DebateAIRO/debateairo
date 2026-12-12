"use client";

import { useId, useState } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { saveFinishedMail } from "@/lib/v4/finishedMail";

/*
 * Migration 0255 (the owner's decisions of 12 Dec, 1 and 4): where Continue is no longer offered after two failed Continues, the debate
 * or dig waits for our team, and its page offers one tick: "Email me when it has finished". Ticked and saved, it says "We'll email you
 * when it has finished."; a save that did not go through says "We couldn't save that just now. Please try again." and the box goes back
 * to what is saved. The email goes once, when the debate or dig has finished; nothing is sent if it fails again.
 */
export function V4FinishedMailTick({ runId, initial, catalog, save = saveFinishedMail }: Readonly<{
  runId: string;
  /** Whether the run read says the email already waits (`finished_mail`). */
  initial: boolean;
  catalog: MessageCatalog;
  save?: (runId: string, on: boolean) => Promise<boolean | null>;
}>) {
  const id = useId();
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function change(next: boolean) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setOn(next);
    const saved = await save(runId, next);
    if (saved === null) {
      setOn(!next);
      setFailed(true);
    } else {
      setOn(saved);
    }
    setBusy(false);
  }
  return (
    <div className="stack g4 m4FinishedMail" data-finished-mail={on ? "on" : "off"}>
      <label className="row g8 m4FinishedMailTick" htmlFor={id}>
        <input id={id} type="checkbox" checked={on} disabled={busy} onChange={(event) => { void change(event.target.checked); }} />
        <span>{t(catalog, "v4.finishedMail.tick")}</span>
      </label>
      <p className="sm t2" role="status" aria-live="polite">
        {failed ? t(catalog, "v4.finishedMail.failed") : on ? t(catalog, "v4.finishedMail.ticked") : null}
      </p>
    </div>
  );
}
