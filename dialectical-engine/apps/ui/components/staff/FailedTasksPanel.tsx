"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, FailedTaskEndReasonSchema, type FailedTaskEndReason, type FailedTaskEndResponse, type FailedTaskItem, type FailedTaskReopenResponse,
  type FailedTasksPage } from "@debateai/contract";
import { createFailedTasksClient, type FailedTasksClient } from "../../lib/failedTasksApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AskBox, Outcome, Plain, Select, Tray } from "./StaffParts";
import { FailedTaskDoor } from "./FailedTaskDoor";
import type { FailedTaskDoorClient } from "../../lib/failedTaskDoorApi.js";

const K = "staff.failedTasks";
/** The spans the list offers: today, the last 7 and the last 30 UTC days. Whatever the span, every debate waiting is listed. */
const SPANS = [1, 7, 30] as const;
/** The API's refusals by name, each with its own plain sentence. Anything else is the general one. */
const REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  STAFF_ALERT_UNAVAILABLE: `${K}.locked`,
  STAFF_REQUEST_REFUSED: `${K}.ownerOnly`,
  STAFF_AUTHORITY_INVALID: `${K}.ownerOnly`,
  STAFF_INPUT_INVALID: `${K}.failed`
});
/** The refusals of an End press that name the press: the same codes, the End's own sentences. */
const END_REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  STAFF_ALERT_UNAVAILABLE: `${K}.endLocked`,
  STAFF_REQUEST_REFUSED: `${K}.endOwnerOnly`,
  STAFF_AUTHORITY_INVALID: `${K}.endOwnerOnly`,
  STAFF_INPUT_INVALID: `${K}.failed`
});
/**
 * The states whose work item may still be failed, so the door to what the task holds (migration 0258) may open. A debate that cannot be
 * continued is among them: one whose texts are still kept opens, and one whose texts, debate or account are gone answers its refusal.
 * Whether it opens (the stop ours, its 30 days, the person's "Help us improve") the door's own answer says.
 */
const FAILED_NOW: ReadonlySet<FailedTaskItem["state"]> = new Set(["CAN_CONTINUE", "WAITING_FOR_REOPEN", "WAITING_FOR_ROOM", "FAILED_AGAIN_AFTER_REOPEN",
  "NOT_CONTINUABLE", "ENDED"]);
/** The states that wait on a person of the team: failed and waiting for Reopen. */
const WAITS_ON_TEAM: ReadonlySet<FailedTaskItem["state"]> = new Set(["WAITING_FOR_REOPEN", "FAILED_AGAIN_AFTER_REOPEN"]);

/**
 * Failed debates and digs (migration 0257), in the AI problems tab above the stories and reports: "Debates and digs that did not finish".
 * One line per debate or dig that stopped on our side, newest failure first: which one (and the debate a dig belongs to), its newest
 * failure's code, step, path, call and place in our program, how many failures and how many of its person's Continues failed, its state,
 * until when its texts are kept, whether its person asked for an email, and the support email's state; its failures open underneath.
 * Reopen (whoever may read the list, as `may_press` says) makes it go on from where it stopped, as its person's Continue would; "Reopen
 * all with this code" does that for every debate waiting with the code, at most 20 a press. Ids and codes only, never the person's words.
 * Each line that may still be failed also has "Open what it holds" (migration 0258, `FailedTaskDoor`), under the same rule of who may read.
 * Migration 0261: on a line waiting for the team (a Reopen, or room), "End: cannot be continued", with one reason from the fixed list and
 * a confirmation that says it cannot be undone; an ended line says so, by whom (or by itself), when and why, with no Reopen, and its door
 * still opens within its 30 days. An ended line no longer counts as waiting. A line that failed before failure records were written says
 * so, with its stored code; it has no door (the door needs a failure record).
 * Migration 0268: after the list, "Turns skipped": one line per AI turn the runner skipped because our own code failed on it while its
 * debate went on (which debate, when, the step, the turn's key, the code, the cause, the place in our program on demand). A skipped turn
 * is not a failed debate: it offers no Reopen, no End and no door, and does not count as waiting.
 * The server is the only judge of who may read and press: any failed read renders nothing at all.
 */
export function FailedTasksPanel({ client, doorClient, catalog = staffEnglish, locale = "en" }: {
  client?: FailedTasksClient; doorClient?: FailedTaskDoorClient; catalog?: MessageCatalog; locale?: LocaleCode;
}) {
  const api = useMemo(() => client ?? createFailedTasksClient(), [client]);
  const [days, setDays] = useState<number>(7);
  const [page, setPage] = useState<FailedTasksPage | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [message, setMessage] = useState<Readonly<{ key: string; text: string; good: boolean }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [endReason, setEndReason] = useState<FailedTaskEndReason | "">("");
  const reads = useRef(0);
  const daysNow = useRef(days);
  async function load(span = daysNow.current) {
    const current = ++reads.current;
    try {
      const value = await api.read(span);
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

  const when = (at: string | null) => at === null ? "" : formatDate(locale, at, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const whyWords = (why: FailedTaskItem["why"]) => t(catalog, `${K}.why.${why ?? "NOT_CONTINUABLE"}`);
  const outcomeText = (answer: FailedTaskReopenResponse) => {
    switch (answer.outcome) {
      case "WAITING_FOR_ROOM": return answer.room_expected_at === null ? t(catalog, `${K}.outcome.WAITING_FOR_ROOM_UNKNOWN`)
        : t(catalog, `${K}.outcome.WAITING_FOR_ROOM`, { date: formatDate(locale, answer.room_expected_at, { dateStyle: "long", timeZone: "UTC" }) });
      case "NOT_CONTINUABLE": return t(catalog, `${K}.outcome.NOT_CONTINUABLE`, { why: whyWords(answer.why) });
      case "CHANGED": return t(catalog, `${K}.failed`);
      default: return t(catalog, `${K}.outcome.${answer.outcome}`);
    }
  };
  const endText = (answer: FailedTaskEndResponse) => {
    switch (answer.outcome) {
      case "NOT_CONTINUABLE": return t(catalog, `${K}.endOutcome.NOT_CONTINUABLE`, { why: whyWords(answer.why) });
      case "CHANGED": return t(catalog, `${K}.failed`);
      default: return t(catalog, `${K}.endOutcome.${answer.outcome}`);
    }
  };
  const refusal = (failure: unknown, refusals: Readonly<Record<string, string>> = REFUSALS) => t(catalog,
    failure instanceof ContractHttpError && failure.serverCode !== null ? refusals[failure.serverCode] ?? `${K}.failed` : `${K}.failed`);
  async function act(key: string, work: () => Promise<Readonly<{ text: string; good: boolean }>>, refusals: Readonly<Record<string, string>> = REFUSALS) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const said = await work();
      setPending(null);
      setMessage({ key, ...said });
      await load();
    } catch (failure) {
      setPending(null);
      setMessage({ key, text: refusal(failure, refusals), good: false });
    } finally {
      setBusy(false);
    }
  }
  const reopen = (item: FailedTaskItem) => act(item.run_id, async () => {
    const answer = await api.reopen(item.run_id);
    return { text: outcomeText(answer), good: answer.outcome === "STARTED" || answer.outcome === "WAITING_FOR_ROOM" || answer.outcome === "ALREADY_RUNNING" };
  });
  const end = (item: FailedTaskItem, reason: FailedTaskEndReason) => act(item.run_id, async () => {
    const answer = await api.end(item.run_id, reason);
    return { text: endText(answer), good: answer.outcome === "ENDED" || answer.outcome === "ALREADY_ENDED" };
  }, END_REFUSALS);
  const endedLine = (item: FailedTaskItem) => item.end == null ? null : item.end.ended_by === "TEAM" && item.end.staff_id !== null
    ? t(catalog, `${K}.endedByStaff`, { at: when(item.end.ended_at), staff: item.end.staff_id, reason: t(catalog, `${K}.endReason.${item.end.reason}`) })
    : t(catalog, `${K}.endedByItself`, { at: when(item.end.ended_at), reason: t(catalog, `${K}.endReason.${item.end.reason}`) });
  const reopenAll = (code: string) => act(`code:${code}`, async () => {
    const { results } = await api.reopenAll(code);
    const started = results.filter((result) => result.outcome === "STARTED").length;
    const waiting = results.filter((result) => result.outcome === "WAITING_FOR_ROOM").length;
    return { text: t(catalog, `${K}.reopenAllDone`, { started, waiting, other: results.length - started - waiting }), good: started + waiting > 0 };
  });
  const choose = (span: number) => {
    daysNow.current = span;
    setDays(span);
    void load(span);
  };
  const spanWords = (span: number) => span === 1 ? t(catalog, `${K}.daysToday`) : t(catalog, `${K}.daysOption`, { days: span });
  const mailWords = (failure: FailedTaskItem["failures"][number]) => failure.mail_state === null ? null
    : failure.mail_state === "SKIPPED" ? t(catalog, `${K}.mail.${failure.mail_skipped_reason ?? "NOT_OURS"}`) : t(catalog, `${K}.mail.${failure.mail_state}`);
  const waiting = page.items.filter((item) => WAITS_ON_TEAM.has(item.state)).length;
  return <Tray id="failed-tasks" icon="warn" kind={waiting > 0 ? "ask" : ""} count={waiting} title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)}
    busy={busy} attrs={{ "data-failed-tasks-panel": "" }}>
    <div className="panel stack g16">
      <div className="row g16">
        <Select label={t(catalog, `${K}.days`)} id="failed-tasks-days" value={String(days)} onChange={(event) => choose(Number(event.target.value))}>
          {SPANS.map((span) => <option key={span} value={span}>{spanWords(span)}</option>)}
        </Select>
      </div>
      {page.may_press && page.codes.length > 0 ? <div className="row g8" data-failed-tasks-codes>
        {page.codes.map(({ code, count }) => <div className="stack g8" key={code}>
          <Plain cls="sm" disabled={busy} data-failed-tasks-code={code} onClick={() => { setMessage(null); setPending(`code:${code}`); }}>
            {t(catalog, `${K}.reopenAll`, { count })} <code className="sf-id">{code}</code></Plain>
          {pending === `code:${code}` ? <AskBox attrs={{ "data-failed-tasks-confirm-code": code }}
            line={t(catalog, `${K}.reopenAllConfirm`, { count: Math.min(count, 20), code })} keyLine={t(catalog, `${K}.charge`)}
            confirm={t(catalog, `${K}.reopen`)} cancel={t(catalog, `${K}.cancel`)} confirmDisabled={busy}
            onConfirm={() => { void reopenAll(code); }} onCancel={() => setPending(null)}/> : null}
          {message !== null && message.key === `code:${code}` ? <Outcome good={message.good} text={message.text}/> : null}
        </div>)}
      </div> : null}
      {page.items.length === 0 ? <p className="t2" data-failed-tasks-empty>{t(catalog, `${K}.empty`, { days })}</p> : <ul className="rows" data-failed-tasks-list>
        {page.items.map((item) => {
          const newest = item.failures[0];
          const newestPress = item.reopens[0];
          return <li className="stack g8 sf-step" key={item.run_id} data-failed-task={item.run_id} data-failed-task-state={item.state}>
            <p className="b">{item.dig ? t(catalog, `${K}.kind.dig`, { dig: item.run_id, debate: item.debate_run_id }) : t(catalog, `${K}.kind.debate`, { debate: item.run_id })}</p>
            <p className="sm t2">{item.state === "NOT_CONTINUABLE" ? t(catalog, `${K}.state.NOT_CONTINUABLE`, { why: whyWords(item.why) })
              : item.state === "WAITING_FOR_ROOM" && newestPress !== undefined
                ? outcomeText({ outcome: "WAITING_FOR_ROOM", why: null, room_expected_at: newestPress.room_expected_at }) : t(catalog, `${K}.state.${item.state}`)}
              {" · "}{t(catalog, `${K}.continues`, { used: Math.min(item.failed_continues, 2) })}</p>
            {newest === undefined ? null : <dl className="sm t2 sf-facts">
              <dt>{t(catalog, `${K}.col.when`)}</dt><dd>{when(newest.failed_at)}</dd>
              <dt>{t(catalog, `${K}.col.code`)}</dt><dd><code className="sf-id">{newest.code}</code></dd>
              <dt>{t(catalog, `${K}.col.step`)}</dt><dd>{newest.step ?? "-"}</dd>
              <dt>{t(catalog, `${K}.col.path`)}</dt><dd>{newest.path_ref ?? "-"}</dd>
              <dt>{t(catalog, `${K}.col.call`)}</dt><dd>{newest.call_site_key ?? "-"}</dd>
              <dt>{t(catalog, `${K}.col.where`)}</dt><dd><code className="sf-id">{newest.place.split("\n")[0] || "-"}</code></dd>
              <dt>{t(catalog, `${K}.col.failures`)}</dt><dd>{item.failures.length}</dd>
              <dt>{t(catalog, `${K}.col.kept`)}</dt><dd>{when(item.texts_kept_until) || "-"}</dd>
              <dt>{t(catalog, `${K}.col.mail`)}</dt><dd>{mailWords(newest) ?? "-"}</dd>
            </dl>}
            {item.finished_mail ? <p className="sm t2" data-failed-task-email-asked>{t(catalog, `${K}.emailAsked`)}</p> : null}
            {item.end != null ? <p className="sm t2" data-failed-task-ended-by={item.end.ended_by}>{endedLine(item)}</p> : null}
            {item.failed_before_records === true ? <p className="sm t2" data-failed-task-before-records>{t(catalog, `${K}.failedBeforeRecords`)}
              {item.stored_code == null ? null : <>{" · "}{t(catalog, `${K}.storedCode`)} <code className="sf-id">{item.stored_code}</code></>}</p> : null}
            {newestPress !== undefined ? <p className="sm t2" data-failed-task-pressed-by={newestPress.staff_id}>
              {t(catalog, `${K}.pressedBy`, { at: when(newestPress.pressed_at), staff: newestPress.staff_id })}</p> : null}
            {item.failures.length > 0 ? <details className="sm t2" data-failed-task-failures>
              <summary>{t(catalog, `${K}.col.failures`)} ({item.failures.length})</summary>
              <ol className="stack g8">
                {item.failures.map((failure) => <li key={failure.failure_no} data-failed-task-failure={failure.failure_no}>
                  <p>{when(failure.failed_at)} · <code className="sf-id">{failure.code}</code> · {failure.outcome} · {failure.step ?? "-"} · {failure.path_ref ?? "-"}
                    {" · "}{failure.call_site_key ?? "-"}{mailWords(failure) === null ? null : <>{" · "}{mailWords(failure)}</>}</p>
                  {failure.place === "" ? null : <pre className="sf-id">{failure.place}</pre>}
                </li>)}
              </ol>
            </details> : null}
            {page.may_press && (item.may_reopen || item.may_end === true) ? <div className="row g8">
              {item.may_reopen ? <Plain cls="sm" disabled={busy} onClick={() => { setMessage(null); setPending(item.run_id); }}>{t(catalog, `${K}.reopen`)}</Plain> : null}
              {item.may_end === true ? <Plain cls="out sm" disabled={busy} data-failed-task-end={item.run_id}
                onClick={() => { setMessage(null); setEndReason(""); setPending(`end:${item.run_id}`); }}>{t(catalog, `${K}.end`)}</Plain> : null}
            </div> : null}
            {pending === `end:${item.run_id}` ? <AskBox attrs={{ "data-failed-task-end-confirm": item.run_id }}
              line={t(catalog, item.dig ? `${K}.endConfirmLineDig` : `${K}.endConfirmLine`)}
              keyLine={[item.finished_mail ? t(catalog, `${K}.endMail`) : null, item.state === "WAITING_FOR_ROOM" ? t(catalog, `${K}.endWaiting`) : null]
                .filter((line) => line !== null).join(" ")}
              inner={<Select label={t(catalog, `${K}.endWhy`)} id={`failed-task-end-why-${item.run_id}`} value={endReason}
                onChange={(event) => setEndReason(FailedTaskEndReasonSchema.safeParse(event.target.value).data ?? "")}>
                <option value="" />
                {FailedTaskEndReasonSchema.options.map((reason) => <option key={reason} value={reason}>{t(catalog, `${K}.endReason.${reason}`)}</option>)}
              </Select>}
              confirm={t(catalog, `${K}.endConfirm`)} cancel={t(catalog, `${K}.cancel`)} confirmDisabled={busy || endReason === ""}
              onConfirm={() => { if (endReason !== "") void end(item, endReason); }} onCancel={() => setPending(null)}/> : null}
            {pending === item.run_id ? <AskBox attrs={{ "data-failed-task-confirm": item.run_id }} line={t(catalog, `${K}.confirmLine`)} keyLine={t(catalog, `${K}.charge`)}
              confirm={t(catalog, `${K}.reopen`)} cancel={t(catalog, `${K}.cancel`)} confirmDisabled={busy}
              onConfirm={() => { void reopen(item); }} onCancel={() => setPending(null)}/> : null}
            {message !== null && message.key === item.run_id ? <Outcome good={message.good} text={message.text}/> : null}
            {FAILED_NOW.has(item.state) && item.failed_before_records !== true ? <FailedTaskDoor runId={item.run_id} client={doorClient} catalog={catalog} locale={locale}/> : null}
          </li>;
        })}
      </ul>}
      {page.skipped_turns === undefined ? null : <div className="stack g8" data-skipped-turns>
        <p className="b">{t(catalog, `${K}.skipped.title`)}</p>
        {page.skipped_turns.length === 0 ? <p className="t2" data-skipped-turns-empty>{t(catalog, `${K}.skipped.empty`)}</p> : <ul className="rows" data-skipped-turns-list>
          {page.skipped_turns.map((turn) => <li className="stack g8 sf-step" key={`${turn.run_id}:${turn.skip_no}`} data-skipped-turn={`${turn.run_id}:${turn.skip_no}`}
            data-skipped-turn-cause={turn.cause}>
            <p className="b">{t(catalog, `${K}.skipped.label`)}{" · "}{turn.dig === true && turn.debate_run_id !== undefined
              ? t(catalog, `${K}.kind.dig`, { dig: turn.run_id, debate: turn.debate_run_id }) : t(catalog, `${K}.kind.debate`, { debate: turn.run_id })}</p>
            <p className="sm t2">{t(catalog, `${K}.skipped.cause.${turn.cause}`)}</p>
            <dl className="sm t2 sf-facts">
              <dt>{t(catalog, `${K}.col.when`)}</dt><dd>{when(turn.skipped_at)}</dd>
              <dt>{t(catalog, `${K}.col.step`)}</dt><dd>{turn.step}</dd>
              <dt>{t(catalog, `${K}.col.call`)}</dt><dd>{turn.call_site_key}</dd>
              <dt>{t(catalog, `${K}.col.code`)}</dt><dd><code className="sf-id">{turn.code}</code></dd>
              <dt>{t(catalog, `${K}.col.path`)}</dt><dd>{turn.path_ref ?? "-"}</dd>
            </dl>
            {turn.place === "" ? null : <details className="sm t2" data-skipped-turn-place>
              <summary>{t(catalog, `${K}.col.where`)}</summary>
              <pre className="sf-id">{turn.place}</pre>
            </details>}
          </li>)}
        </ul>}
      </div>}
    </div>
  </Tray>;
}
