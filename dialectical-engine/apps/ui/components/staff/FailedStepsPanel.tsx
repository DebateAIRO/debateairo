"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, type FailedDigStep, type FailedDigStepsPage } from "@debateai/contract";
import { createFailedStepsClient, type FailedStepsClient } from "../../lib/failedStepsApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AskBox, Plain, Outcome, Select, Tray } from "./StaffParts";
import { answerLine, chargedLine, checkerAfter, checkersFor, firstPair, levelLine, retryBlockedLine, writersOf } from "./failedStepWords";
import { ofOtherCompanies } from "../../lib/modelCompany.js";

const K = "staff.failedSteps";
/** The API's refusals by name, each with its own plain sentence. Anything else is the general one. */
const REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  STAFF_ALERT_UNAVAILABLE: `${K}.locked`,
  DIG_STEP_NOT_FAILED: `${K}.notFailed`,
  DIG_STEP_NOT_LISTED: `${K}.notFailed`,
  STAFF_INPUT_INVALID: `${K}.invalid`
});
const OUTCOMES: Readonly<Record<string, string>> = Object.freeze({ NO_ATTEMPT_LEFT: `${K}.noAttemptLeft`, NOT_FAILED: `${K}.notFailed`, NOT_FOUND: `${K}.notFailed` });
type Pending = Readonly<{ dig: string; writerRef: string | null; checkerRef: string | null; choose: boolean }>;
type Message = Readonly<{ dig: string; text: string; good: boolean }>;

/** What the row says the dig's last step is: ended with no check, standing still, or on the page with a step above it failed. */
function stateKey(step: FailedDigStep): string {
  if (step.outcome === "UNAVAILABLE") return `${K}.state.ended`;
  if (step.outcome === null) return `${K}.state.still`;
  // 0197: a private dig has no page; its rewrite is written and a step above it failed.
  return step.private === true ? `${K}.state.privateAbove` : `${K}.state.above`;
}

/**
 * The Owner's list of digs whose last step failed (migration 0196; private digs too since 0197, marked "Private dig"): which AI wrote, which checked and which failed, the failure
 * code, the last failed calls as the ledger keeps them and what the dig was charged, by ids and codes only. "Try again" opens the next
 * attempt with today's order of AIs; "Try again with…" chooses a writer and/or a checker from the dig's panel (never the same one for
 * both). The server is the only judge of who the Owner is: any failed read renders nothing at all.
 */
export function FailedStepsPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: FailedStepsClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createFailedStepsClient(), [client]);
  const [page, setPage] = useState<FailedDigStepsPage | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const reads = useRef(0);
  async function load() {
    const current = ++reads.current;
    try {
      const value = await api.read();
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

  async function go(choice: Pending) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const opened = await api.retry(choice.dig, { writerRef: choice.writerRef, checkerRef: choice.checkerRef });
      setPending(null);
      setMessage(opened.outcome === "OPENED" || opened.outcome === "ALREADY"
        ? { dig: choice.dig, text: t(catalog, `${K}.opened`, { attempt: String(opened.attempt ?? "") }), good: true }
        : { dig: choice.dig, text: t(catalog, OUTCOMES[opened.outcome] ?? `${K}.failed`), good: false });
      await load();
    } catch (failure) {
      setPending(null);
      const key = failure instanceof ContractHttpError && failure.serverCode !== null ? REFUSALS[failure.serverCode] ?? `${K}.failed` : `${K}.failed`;
      setMessage({ dig: choice.dig, text: t(catalog, key), good: false });
    } finally {
      setBusy(false);
    }
  }
  const when = (at: string | null) => at === null ? "" : formatDate(locale, at, { dateStyle: "medium", timeStyle: "short" });
  const model = (ref: string | null) => ref ?? t(catalog, `${K}.none`);

  // The Team page's tab says how many steps wait on the Owner: those that ended or stand still (a step above a written dig is not counted).
  const waiting = page.steps.filter((step) => step.outcome === "UNAVAILABLE" || step.outcome === null).length;
  return <Tray id="failed-steps" icon="warn" kind={waiting > 0 ? "ask" : ""} count={waiting} title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} busy={busy} attrs={{ "data-failed-steps-panel": "" }}>
    <div className="panel stack g16">
      {page.steps.length === 0 ? <p className="t2" data-failed-steps-empty>{t(catalog, `${K}.empty`)}</p> : <ul className="rows" data-failed-steps-list>
        {page.steps.map((step) => {
          const used = 1 + step.attempts.length;
          const choosing = pending?.dig === step.dig_run_id ? pending : null;
          // Neither try while an attempt of this dig is still open or none is left; "Try again with…" also needs two companies in the panel.
          const blocked = retryBlockedLine(step, catalog);
          const pair = firstPair(step);
          const why = blocked ?? (pair === null ? t(catalog, `${K}.noPair`) : null);
          const pairOk = choosing === null || !choosing.choose || (choosing.writerRef !== null && choosing.checkerRef !== null && ofOtherCompanies(choosing.writerRef, choosing.checkerRef));
          return <li className="stack g8 sf-step" key={step.dig_run_id} data-failed-step={step.dig_run_id}>
            <p className="b" {...(step.private === true ? { "data-failed-step-private": "" } : {})}>{t(catalog, step.private === true ? `${K}.digPrivate` : `${K}.dig`, { dig: step.dig_run_id, debate: step.debate_run_id })}</p>
            <p className="sm t2">{step.pseudonym === null ? t(catalog, `${K}.byGone`) : t(catalog, `${K}.by`, { name: step.pseudonym })}{" · "}{t(catalog, stateKey(step))}{" · "}
              {t(catalog, `${K}.attempts`, { used: String(used) })}{" · "}{when(step.checked_at ?? step.contributed_at)}</p>
            <ul className="sm" data-failed-step-levels>
              {step.levels.map((level) => <li key={level.update_id}>{levelLine(level, catalog, model, step.private === true)}</li>)}
              {step.answers.filter((answer) => answer.outcome === "FAILED").map((answer) => <li key={answer.update_id}>{answerLine(answer.failure_code, catalog)}</li>)}
            </ul>
            {step.failed_calls.length === 0 ? null : <details><summary className="sm">{t(catalog, `${K}.calls`)}</summary><ul className="sm t2" data-failed-step-calls>
              {step.failed_calls.map((call, at) => <li key={`${call.call_site_key}-${String(at)}`}>{t(catalog, `${K}.call`, { site: call.call_site_key, model: call.model,
                outcome: call.outcome, parse: call.parse_status ?? "—", reply: call.reply_ref ?? "—", at: when(call.finished_at) })}</li>)}
            </ul></details>}
            <p className="sm t2" data-failed-step-charged>{t(catalog, `${K}.charged`, { charged: chargedLine(step.charged, locale) })}</p>
            <div className="row g8">
              <Plain cls="sm" disabled={busy || blocked !== null} onClick={() => { setMessage(null); setPending({ dig: step.dig_run_id, writerRef: null, checkerRef: null, choose: false }); }}>{t(catalog, `${K}.retry`)}</Plain>
              <Plain cls="out sm" disabled={busy || why !== null} onClick={() => { setMessage(null); setPending({ dig: step.dig_run_id, writerRef: pair?.writerRef ?? null, checkerRef: pair?.checkerRef ?? null, choose: true }); }}>{t(catalog, `${K}.retryWith`)}</Plain>
            </div>
            {why === null ? null : <p className="sm t2" data-failed-step-why>{why}</p>}
            {choosing === null ? null : <AskBox attrs={{ "data-failed-step-confirm": step.dig_run_id }} line={t(catalog, `${K}.confirmLine`)} keyLine={t(catalog, `${K}.charge`)}
              confirm={t(catalog, `${K}.confirm`)} cancel={t(catalog, `${K}.cancel`)} confirmDisabled={busy || blocked !== null || !pairOk}
              onConfirm={() => { void go(choosing); }} onCancel={() => setPending(null)}
              inner={choosing.choose ? <div className="stack g8">
                {/* The checker list follows the writer: only models of another company; a writer change keeps a checker that still fits. */}
                <Select label={t(catalog, `${K}.writer`)} id={`failed-step-writer-${step.dig_run_id}`} value={choosing.writerRef ?? ""}
                  onChange={(event) => setPending({ ...choosing, writerRef: event.target.value, checkerRef: checkerAfter(step.panel, event.target.value, choosing.checkerRef) })}>
                  {writersOf(step.panel).map((ref) => <option key={ref} value={ref}>{ref}</option>)}</Select>
                <Select label={t(catalog, `${K}.checker`)} id={`failed-step-checker-${step.dig_run_id}`} value={choosing.checkerRef ?? ""}
                  onChange={(event) => setPending({ ...choosing, checkerRef: event.target.value })}>
                  {(choosing.writerRef === null ? [] : checkersFor(step.panel, choosing.writerRef)).map((ref) => <option key={ref} value={ref}>{ref}</option>)}</Select>
                <p className="help">{t(catalog, `${K}.otherCompany`)}</p>
                {blocked !== null || pairOk ? null : <p className="sm t2" data-failed-step-confirm-why>{t(catalog, `${K}.noPair`)}</p>}
              </div> : undefined}/>}
            {message !== null && message.dig === step.dig_run_id ? <Outcome good={message.good} text={message.text}/> : null}
          </li>;
        })}
      </ul>}
    </div>
  </Tray>;
}
