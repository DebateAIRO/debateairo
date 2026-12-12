"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from "react";
import { ContractHttpError, type FailedTaskContent, type FailedTaskItemKind, type FailedTaskOpened } from "@debateai/contract";
import { createFailedTaskDoorClient, type FailedTaskDoorClient } from "../../lib/failedTaskDoorApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { Btn, Failed, Field, Hd, None, Tray } from "./StaffParts";
import { firstId, formatCount } from "./aiCostWords";

const K = "staff.failedTaskDoor";
/** An id that names no task: asked once so the lookup below shows only to whom the server lets read the door. */
const NO_TASK = "00000000-0000-4000-8000-000000000000";

/** The plain words for why nothing was opened. */
function refusalWords(catalog: MessageCatalog, failure: unknown): string {
  const code = failure instanceof ContractHttpError ? failure.serverCode : null;
  switch (code) {
    case "FAILED_TASK_READ_NOT_OFFERED": return t(catalog, `${K}.notOffered`);
    case "FAILED_TASK_READ_NOT_FAILED": return t(catalog, `${K}.notFailed`);
    case "FAILED_TASK_READ_NOT_OURS": return t(catalog, `${K}.notOurs`);
    case "FAILED_TASK_READ_NOT_FOUND": return t(catalog, `${K}.notFound`);
    case "FAILED_TASK_READ_GONE": return t(catalog, `${K}.gone`);
    case "FAILED_TASK_READ_TURNED_OFF": return t(catalog, `${K}.turnedOff`);
    case "FAILED_TASK_READ_EXPIRED": return t(catalog, `${K}.expired`);
    case "STAFF_ALERT_UNAVAILABLE": return t(catalog, `${K}.locked`);
    default: return t(catalog, `${K}.failed`);
  }
}

/** The one sentence a task's state says when nothing in it can be opened; null when items may be opened. */
function stateWords(catalog: MessageCatalog, content: FailedTaskContent): string | null {
  if (content.state === "NOT_FAILED") return t(catalog, `${K}.notFailed`);
  if (content.state === "GONE") return t(catalog, `${K}.gone`);
  if (content.state === "NOT_OURS") return t(catalog, `${K}.notOurs`);
  if (content.state === "TURNED_OFF") return t(catalog, `${K}.turnedOff`);
  if (!content.offered) return t(catalog, `${K}.notOffered`);
  return null;
}

/**
 * THE ENTRY POINT of the door to a failed task's content (migration 0256), for a row of the list of failed tasks: give it the id of
 * the debate or dig (`runId`, the run that failed) and the page's staff words, and it draws the button "Open what it holds"; pressed,
 * the panel below it. `client` is for tests; `startOpen` draws the panel at once.
 *
 * The panel first lists what the task holds, by ids and kinds only (no audit row: nothing is opened): its calls (each with the message
 * sent to the AI and the AI's reply, when kept), the pages it read (each page's text with its quotes) and the messages our check
 * stopped. Then one item at a time is opened, each opening written in the team's audit trail before it is shown. The server is the only
 * judge: the Owner, or a member the Owner allowed to read AI work while the server offers the reading; a task still failed on our side,
 * in its 30 days; never when its person turned "Help us improve" off, and then nothing of what the task holds is listed either, only the
 * sentence that says so. What was opened lives in this panel's state only: closing it, or
 * opening another item, drops it.
 */
export function FailedTaskDoor({ runId, client, catalog = staffEnglish, locale = "en", startOpen = false }: {
  runId: string; client?: FailedTaskDoorClient; catalog?: MessageCatalog; locale?: LocaleCode; startOpen?: boolean;
}) {
  const [shown, setShown] = useState(startOpen);
  useEffect(() => { setShown(startOpen); }, [runId, startOpen]);
  return <div className="stack g8" data-failed-task-door={runId}>
    {shown
      ? <FailedTaskHoldings runId={runId} client={client} catalog={catalog} locale={locale} onClose={() => setShown(false)}/>
      : <div className="row"><Btn cls="out sm" onClick={() => setShown(true)}>{t(catalog, `${K}.button`)}</Btn></div>}
  </div>;
}

type Reading = Readonly<{ kind: FailedTaskItemKind; itemId: string }>;

function FailedTaskHoldings({ runId, client, catalog, locale, onClose }: {
  runId: string; client?: FailedTaskDoorClient; catalog: MessageCatalog; locale: LocaleCode; onClose: () => void;
}) {
  const api = useMemo(() => client ?? createFailedTaskDoorClient(), [client]);
  const [content, setContent] = useState<FailedTaskContent | null>(null);
  const [readFailed, setReadFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<Reading | null>(null);
  const [opened, setOpened] = useState<FailedTaskOpened | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const shownHeading = useRef<HTMLHeadingElement>(null);
  const reads = useRef(0);
  useEffect(() => {
    const current = ++reads.current;
    setContent(null); setReadFailed(null); setOpened(null); setRefused(null); setAsked(null);
    void (async () => {
      try {
        const value = await api.read(runId);
        if (current === reads.current) setContent(value);
      } catch (failure) {
        if (current === reads.current) setReadFailed(refusalWords(catalog, failure));
      }
    })();
    return () => { reads.current++; api.cancel(); };
  }, [api, runId, catalog]);
  useEffect(() => { if (opened !== null) shownHeading.current?.focus(); }, [opened]);

  async function open(kind: FailedTaskItemKind, itemId: string) {
    if (busy) return;
    setBusy(true);
    setRefused(null);
    setOpened(null);
    setAsked({ kind, itemId });
    try {
      setOpened(await api.open(runId, kind, itemId));
    } catch (failure) {
      setRefused(refusalWords(catalog, failure));
    } finally {
      setBusy(false);
    }
  }
  const time = (at: string | null) => at === null ? "" : formatDate(locale, at, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });
  const count = (value: number) => formatCount(locale, value);
  const kindWords = (kind: FailedTaskItemKind) => t(catalog, `${K}.kind.${kind}`);
  const said = content === null ? null : stateWords(catalog, content);
  const mayOpen = content !== null && said === null;
  const openButton = (kind: FailedTaskItemKind, itemId: string) => mayOpen
    ? <Btn cls="out sm" disabled={busy} data-failed-task-open={`${kind}:${itemId}`} onClick={() => { void open(kind, itemId); }}>{kindWords(kind)}</Btn> : null;
  const openedHere = (kind: FailedTaskItemKind, itemId: string) => asked !== null && asked.kind === kind && asked.itemId === itemId;
  const reading = (kind: FailedTaskItemKind, itemId: string) => !openedHere(kind, itemId) ? null
    : <div className="stack g8" data-failed-task-reading={`${kind}:${itemId}`}>
      <div role="status" data-failed-task-said>{refused === null ? null : <Failed>{refused}</Failed>}</div>
      {opened === null ? null : <OpenedItem opened={opened} catalog={catalog} time={time} headingRef={shownHeading}/>}
    </div>;

  return <section className="panel stack g12" aria-labelledby={`failed-task-door-${runId}`} data-failed-task-holdings={runId} aria-busy={busy}>
    <Hd icon="eye"><h3 className="sf-h" id={`failed-task-door-${runId}`}>{t(catalog, `${K}.title`)}</h3></Hd>
    {readFailed !== null ? <Failed>{readFailed}</Failed> : null}
    {content === null ? null : <>
      {content.state !== "TURNED_OFF" && content.failed_at !== null && content.holds_until !== null && content.stop_code !== null
        ? <p className="sm t2 sf-id" data-failed-task-facts>{t(catalog, `${K}.facts`, { at: time(content.failed_at), until: time(content.holds_until), code: content.stop_code })}</p>
        : null}
      {said === null ? null : <p className="sm" data-failed-task-state={content.state}>{said}</p>}
      {content.state !== "OPEN" ? null
        : content.calls.length === 0 && content.pages.length === 0 && content.refused_prompts.length === 0
          ? <None data-failed-task-empty="">{t(catalog, `${K}.empty`)}</None>
          : <>
            {content.calls.length === 0 ? null : <div className="stack g8" data-failed-task-calls>
              <h4 className="b">{t(catalog, `${K}.calls`)}</h4>
              {content.calls_total > content.calls.length
                ? <p className="sm t2">{t(catalog, `${K}.callsShown`, { shown: count(content.calls.length), total: count(content.calls_total) })}</p> : null}
              <ul className="rows">{content.calls.map((call) => <li key={call.attempt_id} className="stack g8" data-failed-task-call={call.attempt_id}>
                <p className="sm sf-id">{[time(call.at), call.site, call.model, call.outcome].filter((part) => part !== null && part !== "").join(" · ")}</p>
                <div className="row g8">{call.prompt ? openButton("PROMPT", call.attempt_id) : null}{call.reply_ref === null ? null : openButton("REPLY", call.reply_ref)}</div>
                {reading("PROMPT", call.attempt_id)}
                {call.reply_ref === null ? null : reading("REPLY", call.reply_ref)}
              </li>)}</ul>
            </div>}
            {content.pages.length === 0 ? null : <div className="stack g8" data-failed-task-pages>
              <h4 className="b">{t(catalog, `${K}.pages`)}</h4>
              <ul className="rows">{content.pages.map((page) => <li key={page.page_id} className="stack g8" data-failed-task-page={page.page_id}>
                <p className="sm sf-id">{t(catalog, `${K}.page`, { page: page.page_id, chars: page.chars === null ? "?" : count(page.chars), quotes: count(page.quotes) })}</p>
                <div className="row g8">{openButton("PAGE", page.page_id)}</div>
                {reading("PAGE", page.page_id)}
              </li>)}</ul>
            </div>}
            {content.refused_prompts.length === 0 ? null : <div className="stack g8" data-failed-task-refused>
              <h4 className="b">{t(catalog, `${K}.refused`)}</h4>
              <ul className="rows">{content.refused_prompts.map((refusedPrompt) => <li key={refusedPrompt.prompt_id} className="stack g8"
                data-failed-task-refused-prompt={refusedPrompt.prompt_id}>
                <p className="sm sf-id">{t(catalog, `${K}.refusedLine`, { code: refusedPrompt.code, site: refusedPrompt.site })}</p>
                {refusedPrompt.kept ? <div className="row g8">{openButton("REFUSED_PROMPT", refusedPrompt.prompt_id)}</div>
                  : <p className="sm t2">{t(catalog, `${K}.codeOnly`)}</p>}
                {reading("REFUSED_PROMPT", refusedPrompt.prompt_id)}
              </li>)}</ul>
            </div>}
          </>}
    </>}
    <div className="row"><Btn cls="out" onClick={onClose}>{t(catalog, `${K}.close`)}</Btn></div>
  </section>;
}

/** One opened item: its kind, when it was opened (written in the audit trail), its text, a refused reply's own words, a page's quotes, the facts. */
function OpenedItem({ opened, catalog, time, headingRef }: {
  opened: FailedTaskOpened; catalog: MessageCatalog; time: (at: string | null) => string; headingRef: RefObject<HTMLHeadingElement | null>;
}) {
  const facts: ReadonlyArray<readonly [string, string | null]> = [
    ["site", opened.facts.site], ["model", opened.facts.model], ["outcome", opened.facts.outcome], ["code", opened.facts.code],
    ["at", opened.facts.at === null ? null : time(opened.facts.at)], ["chars", opened.facts.chars === null ? null : String(opened.facts.chars)],
    ["parse", opened.facts.parse_status]
  ];
  return <div className="stack g8" data-failed-task-opened={opened.kind}>
    <h5 className="b" tabIndex={-1} ref={headingRef}>{t(catalog, `${K}.kind.${opened.kind}`)}</h5>
    <p className="sm t2">{t(catalog, `${K}.opened`, { at: time(opened.opened_at) })}</p>
    <pre className="sf-cmdT" data-failed-task-text>{opened.text}</pre>
    {opened.detail === null ? null : <><h5 className="b">{t(catalog, `${K}.detail`)}</h5><pre className="sf-cmdT" data-failed-task-detail>{opened.detail}</pre></>}
    {opened.quotes.length === 0 ? null : <>
      <h5 className="b">{t(catalog, `${K}.quotes`)}</h5>
      <ul className="rows" data-failed-task-quotes>{opened.quotes.map((quote) => <li key={quote.label}><p className="sm"><span className="b sf-id">{quote.label}</span>{" "}{quote.text}</p></li>)}</ul>
    </>}
    <dl className="sf-figs" data-failed-task-facts-opened>
      {facts.filter((fact): fact is readonly [string, string] => fact[1] !== null).map(([name, value]) =>
        <div key={name}><dt>{t(catalog, `${K}.fact.${name}`)}</dt><dd className="sf-id">{value}</dd></div>)}
    </dl>
  </div>;
}

/**
 * A field for the id of a debate or a dig that failed, which opens the door above for it. It stands on the AI problems tab until the
 * list of failed tasks names each task with its own button. It draws nothing unless the server lets this account read the door: one
 * read of an id that names no task is asked first.
 */
export function FailedTaskDoorLookup({ client, catalog = staffEnglish, locale = "en" }: { client?: FailedTaskDoorClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createFailedTaskDoorClient(), [client]);
  const [allowed, setAllowed] = useState(false);
  const [pasted, setPasted] = useState("");
  const [runId, setRunId] = useState<string | null>(null);
  const [noId, setNoId] = useState(false);
  const reads = useRef(0);
  useEffect(() => {
    async function probe() {
      const current = ++reads.current;
      try {
        await api.read(NO_TASK);
        if (current === reads.current) setAllowed(true);
      } catch {
        if (current === reads.current) setAllowed(false);
      }
    }
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; setAllowed(false); setRunId(null); } else void probe();
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    if (!holdsNoStaffSession()) void probe();
    return () => { reads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); };
  }, [api]);
  if (!allowed) return null;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = firstId(pasted);
    setNoId(id === null);
    setRunId(id);
  }
  return <Tray id="failed-task-door" icon="eye" title={t(catalog, `${K}.lookup.title`)} hint={t(catalog, `${K}.lookup.hint`)} attrs={{ "data-failed-task-lookup": "" }}>
    <div className="panel stack g16">
      <form className="sf-contents" onSubmit={submit}><fieldset className="sf-fs sf-inline">
        <Field id="failed-task-door-ref" name="ref" autoComplete="off" spellCheck={false} maxLength={2000} value={pasted}
          onChange={(event) => setPasted(event.target.value)} label={t(catalog, `${K}.lookup.field`)}/>
        <Btn type="submit" cls="out">{t(catalog, `${K}.button`)}</Btn>
      </fieldset></form>
      <div role="status">{noId ? <Failed>{t(catalog, `${K}.lookup.noId`)}</Failed> : null}</div>
      {runId === null ? null : <FailedTaskDoor key={runId} runId={runId} client={api} catalog={catalog} locale={locale} startOpen/>}
    </div>
  </Tray>;
}
