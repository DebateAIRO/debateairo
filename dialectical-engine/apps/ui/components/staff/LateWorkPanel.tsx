"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, type LateWorkItem, type LateWorkPage } from "@debateai/contract";
import { createLateWorkClient, type LateWorkClient } from "../../lib/lateWorkApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AskBox, Plain, Outcome, Tray } from "./StaffParts";

const K = "staff.lateWork";
/** The API's refusals by name, each with its own plain sentence. Anything else is the general one. */
const REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  STAFF_ALERT_UNAVAILABLE: `${K}.locked`,
  STAFF_REQUEST_REFUSED: `${K}.ownerOnly`,
  STAFF_INPUT_INVALID: `${K}.failed`
});
const OUTCOMES: Readonly<Record<string, string>> = Object.freeze({
  PRESSED: `${K}.pressed`, ALREADY: `${K}.already`, NOT_FOUND: `${K}.notStuck`, NOT_LIVE: `${K}.notLive`, NOT_STUCK: `${K}.notStuck`,
  MATERIAL_GONE: `${K}.materialGone`, MONEY_USED: `${K}.moneyUsed`
});

/** Whether the Owner may press "Try again" on this item: a story whose day of tries is over (a report its person writes again). */
export function lateWorkPressable(item: LateWorkItem): boolean {
  // A story stopped because its money was used up cannot be tried again: another try could not make a call.
  return item.kind === "STORY" && item.state === "GIVEN_UP" && item.given_up_reason !== "FINAL";
}

/**
 * Late, not lost (migration 0242), in the AI problems tab: "Stories and reports that did not finish". Each story or report whose
 * writers all failed on our side, still late or changed in the last 30 days: which one, its debate, how many tries, the last failure's
 * code, when the next try may start and whether the team's email went out; ids and codes only, never the person's words. Its tries'
 * own calls are the debate's: open them under "Every AI call" with the debate's id. "Try again" (the Owner only) starts one more day
 * of tries of a story given up, from where it stopped: the Owner, or a member the Owner allowed to read AI work while it is offered, as
 * the list says (`may_press`); the list names who pressed last. The server is the only judge of who may read and press: any failed read renders
 * nothing at all.
 */
export function LateWorkPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: LateWorkClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createLateWorkClient(), [client]);
  const [page, setPage] = useState<LateWorkPage | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<Readonly<{ item: string; text: string; good: boolean }> | null>(null);
  const [busy, setBusy] = useState(false);
  const reads = useRef(0);
  async function load() {
    const current = ++reads.current;
    try {
      const value = await api.read(30);
      if (current === reads.current) setPage(value);
    } catch {
      if (current === reads.current) setPage(null);
    }
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; setPage(null); } else countRead(event, load());
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    if (!holdsNoStaffSession()) void load();
    return () => { reads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); api.cancel(); };
  }, [api]);
  if (page === null) return null;

  async function press(item: LateWorkItem) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const pressed = await api.retry(item.kind, item.item_id);
      setPending(null);
      setMessage({ item: item.item_id, text: t(catalog, OUTCOMES[pressed.outcome] ?? `${K}.failed`), good: pressed.outcome === "PRESSED" || pressed.outcome === "ALREADY" });
      await load();
    } catch (failure) {
      setPending(null);
      const key = failure instanceof ContractHttpError && failure.serverCode !== null ? REFUSALS[failure.serverCode] ?? `${K}.failed` : `${K}.failed`;
      setMessage({ item: item.item_id, text: t(catalog, key), good: false });
    } finally {
      setBusy(false);
    }
  }
  const when = (at: string | null) => at === null ? "" : formatDate(locale, at, { dateStyle: "medium", timeStyle: "short" });
  // The tab counts what waits on a person: the stories and reports whose day of tries is over.
  const waiting = page.items.filter((item) => item.state === "GIVEN_UP").length;
  return <Tray id="late-work" icon="clock" kind={waiting > 0 ? "ask" : ""} count={waiting} title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)}
    busy={busy} attrs={{ "data-late-work-panel": "" }}>
    <div className="panel stack g16">
      {page.items.length === 0 ? <p className="t2" data-late-work-empty>{t(catalog, `${K}.empty`)}</p> : <ul className="rows" data-late-work-list>
        {page.items.map((item) => {
          const pressable = page.may_press && lateWorkPressable(item);
          return <li className="stack g8 sf-step" key={`${item.kind}:${item.item_id}`} data-late-work={item.item_id} data-late-work-state={item.state}>
            <p className="b">{t(catalog, `${K}.kind.${item.kind}`, { item: item.item_id, debate: item.run_id })}</p>
            <p className="sm t2">{t(catalog, item.state === "GIVEN_UP" && item.given_up_reason !== null ? `${K}.stopped.${item.given_up_reason}`
              : item.state === "ENDED" && item.end_reason !== null ? `${K}.ended.${item.end_reason}` : `${K}.state.${item.state}`)}
              {" · "}{t(catalog, `${K}.tries`, { tries: String(item.tries), round: String(item.round) })}
              {" · "}{t(catalog, `${K}.lastCode`, { code: item.last_failure_code, step: item.last_failure_step })}</p>
            <p className="sm t2">{t(catalog, `${K}.times`, { first: when(item.first_failed_at), last: when(item.last_tried_at) })}
              {item.state === "RETRYING" ? <>{" · "}{t(catalog, `${K}.next`, { at: when(item.next_try_at) })}</> : null}
              {item.mail_state === null ? null : <>{" · "}{t(catalog, `${K}.mail.${item.mail_state}`)}</>}</p>
            {item.pressed_at !== null && item.pressed_by !== null ? <p className="sm t2" data-late-work-pressed-by={item.pressed_by}>
              {t(catalog, `${K}.pressedBy`, { at: when(item.pressed_at), staff: item.pressed_by })}</p> : null}
            {item.state === "GIVEN_UP" && item.kind !== "STORY" ? <p className="sm t2" data-late-work-report>{t(catalog, `${K}.reportAgain`)}</p> : null}
            {item.state === "GIVEN_UP" && item.kind === "STORY" && item.given_up_reason === "FINAL"
              ? <p className="sm t2" data-late-work-money-used>{t(catalog, `${K}.moneyUsedLine`)}</p> : null}
            {pressable ? <div className="row g8">
              <Plain cls="sm" disabled={busy} onClick={() => { setMessage(null); setPending(item.item_id); }}>{t(catalog, `${K}.retry`)}</Plain>
            </div> : null}
            {pending === item.item_id ? <AskBox attrs={{ "data-late-work-confirm": item.item_id }} line={t(catalog, `${K}.confirmLine`)} keyLine={t(catalog, `${K}.charge`)}
              confirm={t(catalog, `${K}.retry`)} cancel={t(catalog, `${K}.cancel`)} confirmDisabled={busy}
              onConfirm={() => { void press(item); }} onCancel={() => setPending(null)}/> : null}
            {message !== null && message.item === item.item_id ? <Outcome good={message.good} text={message.text}/> : null}
          </li>;
        })}
      </ul>}
    </div>
  </Tray>;
}
