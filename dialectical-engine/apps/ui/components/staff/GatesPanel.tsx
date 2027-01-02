"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, GateReopenRefusalSchema, type GateName, type GatesPage, type GateState } from "@debateai/contract";
import { createGatesClient, type GatesClient } from "../../lib/gatesApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { focusIsLost, isFocusParked } from "../../lib/focusGuard.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AskBox, Btn, Hd, None, Outcome, Plain, Tag, Tray } from "./StaffParts";
import { countLines, gateName, haltCheck, haltWhy, refusalLine } from "./gateWords";

const K = "staff.gates";
/** The API's other refusals of a re-open by name, each with its own plain sentence. Anything else is the general one. */
const FAILURES: Readonly<Record<string, string>> = Object.freeze({
  GATE_DID_NOT_ANSWER: `${K}.reopen.noAnswer`,
  STAFF_ALERT_UNAVAILABLE: `${K}.reopen.locked`
});
type Message = Readonly<{ gate: GateName; text: string; good: boolean }>;

/** What a failed re-open says, and whether the key was never touched (then nothing changed anywhere and nothing is read again). */
function failureOf(catalog: MessageCatalog, failure: unknown, dayLimit: number): Readonly<{ text: string; untouched: boolean }> {
  if (failure instanceof Error && failure.message.startsWith("STAFF_WEBAUTHN_")) return { text: t(catalog, `${K}.reopen.nothingChanged`), untouched: true };
  const code = failure instanceof ContractHttpError ? failure.serverCode : null;
  // The gate's own refusal, as the gate's /state names the same codes.
  const refusal = GateReopenRefusalSchema.safeParse(code);
  if (refusal.success) return { text: refusalLine(catalog, refusal.data, dayLimit), untouched: false };
  return { text: t(catalog, code !== null && FAILURES[code] !== undefined ? FAILURES[code] : `${K}.reopen.failed`), untouched: false };
}
const blockName = (gate: GateName) => `gate-${gate}`;

/**
 * The Owner's spending gates (the Team page's "Gates" tab): each gate the site has a socket for, as the gate itself answers.
 * On or stopped (said in words on a pill as well as in its colour), since when, why it stopped and what to check first, the
 * call the halt names, today's counts and the past halts. Where the gate allows it now, "Re-open this gate" asks for the key
 * and shows the gate's new state, or the gate's refusal in plain words; elsewhere a stopped gate shows why only root can open
 * it, and root's command to copy. The server is the only judge of who the Owner is: a refused read renders nothing at all.
 */
export function GatesPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: GatesClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createGatesClient(), [client]);
  const [page, setPage] = useState<GatesPage | null>(null);
  const [pending, setPending] = useState<GateName | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState<GateName | null>(null);
  const reads = useRef(0);
  const authority = useRef(0);

  const hide = () => {
    reads.current++;
    authority.current++;
    api.cancel();
    setPage(null); setPending(null); setMessage(null); setBusy(false);
  };
  async function load() {
    const current = ++reads.current;
    let value: GatesPage;
    try {
      value = await api.read();
    } catch (failure) {
      // A refusal is the server saying this is not the Owner: the tab goes. A read the server could not finish, or that never
      // reached it, keeps what is already shown (after a re-open the gates are read again, and that read may fail on its own).
      const serverFault = failure instanceof ContractHttpError && (failure.status === 0 || failure.status >= 500);
      if (current === reads.current && !serverFault) hide();
      return;
    }
    if (current === reads.current) setPage(value);
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) hide();
      else countRead(event, load());
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    // Before the team sign-in this browser holds no team cookie and the read could only be refused: wait for the sign-in.
    if (!holdsNoStaffSession()) void load();
    return () => {
      reads.current++;
      authority.current++;
      window.removeEventListener("debateai:staff-authority-changed", authorityChanged);
      api.cancel();
    };
  }, [api]);

  // As on the other Team page panels: asking opens the confirm, focus goes to Confirm, and Cancel gives focus back to the button pressed.
  const confirmButton = useRef<HTMLButtonElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  const backToAsker = useRef(false);
  useEffect(() => {
    if (pending === null) return;
    if (focusIsLost() || document.activeElement?.matches(":disabled")) confirmButton.current?.focus();
  }, [pending]);
  useEffect(() => {
    if (!backToAsker.current || pending !== null || busy) return;
    backToAsker.current = false;
    const back = asker.current;
    if (back?.isConnected && !back.matches(":disabled") && focusIsLost()) back.focus();
  });

  if (page === null) return null;

  function ask(gate: GateName) {
    if (busy || pending !== null) return;
    const focused = document.activeElement;
    asker.current = focused instanceof HTMLElement && focused !== document.body && !isFocusParked(focused) ? focused : null;
    setMessage(null);
    setPending(gate);
  }
  function cancel() {
    backToAsker.current = true;
    setPending(null);
  }
  async function go(row: GateState) {
    if (busy || row.halted_at === null || row.reason === null) return;
    const epoch = authority.current;
    setBusy(true);
    setMessage(null);
    try {
      const fresh = await api.reopen(row.gate, { haltedAt: row.halted_at, reason: row.reason });
      if (authority.current !== epoch) return;
      setPending(null);
      setPage((shown) => shown === null ? shown : { ...shown, gates: shown.gates.map((other) => other.gate === fresh.gate ? fresh : other) });
      setMessage({ gate: row.gate, text: t(catalog, fresh.state === "active" ? `${K}.reopen.done` : `${K}.reopen.doneNotOn`), good: fresh.state === "active" });
    } catch (failure) {
      if (authority.current !== epoch) return;
      const said = failureOf(catalog, failure, row.reopen.day_limit);
      setPending(null);
      setMessage({ gate: row.gate, text: said.text, good: false });
      // Anything but a key never touched may have changed the gate, or the page may be out of date: read every gate again.
      if (!said.untouched) await load();
    } finally {
      if (authority.current === epoch) setBusy(false);
    }
  }
  function copy(gate: GateName, command: string) {
    const failed = () => { /* Nothing was copied: the button stays as it was, and the command is still there to select. */ };
    try {
      void navigator.clipboard.writeText(command).then(() => setCopied(gate), failed);
    } catch {
      failed();
    }
  }

  const when = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeStyle: "short" });
  const stopped = page.gates.filter((row) => row.reachable && row.state === "halted").length;
  const locked = busy || pending !== null;

  return <Tray id="gates" icon="shield" kind={stopped > 0 ? "ask" : ""} count={stopped} title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} busy={busy}
    attrs={{ "data-gates-panel": "", ...(stopped > 0 ? { "data-tab-count-label": t(catalog, `${K}.stoppedCount.${stopped === 1 ? "one" : "other"}`, { count: stopped }) } : {}) }}>
    {page.gates.length === 0 ? <None data-gates-empty="">{t(catalog, `${K}.empty`)}</None> : <div className="sf-contents" data-gates-list>
      {page.waiting_off?.map((gate) => <p key={`waiting-off-${gate}`} data-gates-waiting-off={gate}>{t(catalog, `${K}.waitingOff`, { company: gateName(catalog, gate) })}</p>)}
      {page.gates.map((row) => {
        const name = gateName(catalog, row.gate);
        if (!row.reachable) {
          return <div className="panel stack g8" key={row.gate} data-gate={row.gate} data-gate-unreachable="">
            <Hd icon="warn" kind="bad"><h3 className="sf-h" id={blockName(row.gate)}>{name}</h3></Hd>
            <p>{t(catalog, `${K}.noAnswer`)}</p>
          </div>;
        }
        const halted = row.state === "halted";
        const entry = row.halt_entry;
        const said = message !== null && message.gate === row.gate ? message : null;
        return <div className="panel stack g16" key={row.gate} data-gate={row.gate} data-gate-state={row.state}>
          <Hd icon={halted ? "warn" : "shield"} kind={halted ? "ask" : row.state === "active" ? "done" : ""}>
            <div className="row g8">
              <h3 className="sf-h" id={blockName(row.gate)}>{name}</h3>
              <span data-gate-pill={row.state}><Tag kind={halted ? "ask" : row.state === "active" ? "tell" : "line"}>
                {t(catalog, halted ? `${K}.pill.stopped` : row.state === "active" ? `${K}.pill.on` : `${K}.pill.notOpened`)}</Tag></span>
            </div>
          </Hd>
          <div className="stack g4 sm t2">
            {halted && row.halted_at !== null ? <p data-gate-since>{t(catalog, `${K}.stoppedSince`, { date: when(row.halted_at) })}</p>
              : row.activated_at !== null ? <p data-gate-since>{t(catalog, `${K}.onSince`, { date: when(row.activated_at) })}</p> : null}
            {row.open_until_utc === null ? null : <p data-gate-until>{t(catalog, `${K}.openUntil`, { date: when(row.open_until_utc) })}</p>}
            {row.state === "active" && !row.window_open ? <p data-gate-shut>{t(catalog, `${K}.windowShut`)}</p> : null}
          </div>
          {halted && row.reason !== null ? <div className="stack g8" data-gate-halt={row.reason}>
            <div className="stack g4"><p className="b">{t(catalog, `${K}.why`)}</p><p data-gate-why>{haltWhy(catalog, row.reason)}</p></div>
            <div className="stack g4"><p className="b">{t(catalog, `${K}.checkFirst`)}</p><p data-gate-check>{row.next_try_at === undefined ? haltCheck(catalog, row.reason)
              : t(catalog, `${K}.triesItself`, { time: when(row.next_try_at) })}</p></div>
            {entry === null || (entry.model === null && entry.http_status === null && entry.invalid_reason === null) ? null
              : <dl className="sf-facts" data-gate-entry>
                {entry.model === null ? null : <div><dt>{t(catalog, `${K}.entry.model`)}</dt><dd className="sf-id">{entry.model}</dd></div>}
                {entry.http_status === null ? null : <div><dt>{t(catalog, `${K}.entry.status`)}</dt><dd>{entry.http_status}</dd></div>}
                {entry.invalid_reason === null ? null : <div><dt>{t(catalog, `${K}.entry.check`)}</dt><dd className="sf-id">{entry.invalid_reason}</dd></div>}
              </dl>}
          </div> : null}
          <ul className="stack g4 sm" data-gate-counts aria-label={t(catalog, `${K}.countsLabel`)}>
            {countLines(catalog, locale, row.counts).map(([key, line]) => <li key={key} data-gate-count={key}>{line}</li>)}
          </ul>
          {row.reopen.offered ? <p className="sm t2" data-gate-reopens-today>
            {t(catalog, `${K}.reopensToday`, { used: row.reopen.used_today, limit: row.reopen.day_limit })}</p> : null}
          {halted && row.reopen.allowed_now ? <>
            <div className="row g8">
              <Plain cls="sm" disabled={locked} aria-describedby={blockName(row.gate)} data-gate-reopen={row.gate} onClick={() => ask(row.gate)}>
                {t(catalog, `${K}.reopen.button`)}</Plain>
            </div>
            {pending === row.gate ? <AskBox attrs={{ "data-gate-confirm": row.gate }} line={t(catalog, `${K}.reopen.confirmLine`, { gate: name })}
              keyLine={t(catalog, `${K}.reopen.key`)} confirm={t(catalog, `${K}.reopen.confirm`)} cancel={t(catalog, `${K}.reopen.cancel`)}
              confirmRef={confirmButton} confirmDisabled={busy} cancelDisabled={busy} onConfirm={() => { void go(row); }} onCancel={cancel}/> : null}
          </> : null}
          {halted && !row.reopen.allowed_now ? <div className="stack g8" data-gate-root>
            <p data-gate-refusal>{refusalLine(catalog, row.reopen.offered ? row.reopen.refusal : "REOPEN_NOT_OFFERED", row.reopen.day_limit)}</p>
            <p className="sm t2">{t(catalog, `${K}.rootOnly`)}</p>
            <div className="sf-cmd" data-gate-command>
              <code className="sf-cmdT" dir="ltr">{row.server_command}</code>
              <Btn cls="out sm" data-gate-copy={row.gate} onClick={() => copy(row.gate, row.server_command)}>
                {t(catalog, copied === row.gate ? `${K}.copied` : `${K}.copy`)}</Btn>
            </div>
          </div> : null}
          {said === null ? null : <Outcome good={said.good} text={said.text} data-gate-said={row.gate}/>}
          {row.halts.length === 0 ? null : <details data-gate-halts>
            <summary className="sm">{t(catalog, `${K}.pastHalts`, { count: row.halts_total })}</summary>
            <ul className="stack g4 sm t2">
              {row.halts.map((halt, at) => <li key={`${halt.at}-${String(at)}`}>{t(catalog, `${K}.pastHalt`, { date: when(halt.at), why: haltWhy(catalog, halt.reason) })}</li>)}
            </ul>
          </details>}
          {row.reopens.length === 0 ? null : <details data-gate-reopens>
            <summary className="sm">{t(catalog, `${K}.pastReopens`, { count: row.reopens.length })}</summary>
            <ul className="stack g4 sm t2">
              {row.reopens.map((reopened, at) => <li key={`${reopened.at}-${String(at)}`}>{t(catalog, `${K}.pastReopen`, { date: when(reopened.at), why: haltWhy(catalog, reopened.reason) })}</li>)}
            </ul>
          </details>}
        </div>;
      })}
    </div>}
  </Tray>;
}
