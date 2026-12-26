"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AI_PROBLEM_SPANS, ContractHttpError, type AiProblemKind, type AiProblemRow, type AiProblemsTab } from "@debateai/contract";
import { createAiProblemsClient, type AiProblemsClient } from "../../lib/aiProblemsApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AiCallsTable } from "./AiCallsTable";
import { Btn, Failed, Hd, None, Plain, Select, Tray, withSlot } from "./StaffParts";
import { StepName } from "./StepName";
import { formatCost, formatCount, formatShare, planWords, shortId } from "./aiCostWords";
import { NOTHING, cutOffLine, endedLine, rateLine, refusedLine, rescuedLine, rowRules, stepName, tokensLine } from "./aiProblemsWords";
import { ReadReplyPanel, readableRow } from "./ReadReplyPanel";

const K = "staff.aiProblems";
/** The span the tab opens on. */
const FIRST_SPAN = 7;
const KINDS: readonly AiProblemKind[] = ["CUT_OFF", "FORM_REFUSED", "NO_ANSWER", "BACKUP_ASKED"];
type Filters = Readonly<{ kind: string; model: string; step: string }>;
/** The one reply being read, and which list it was opened from: the latest problems, or a debate's every AI call. */
type Reading = Readonly<{ from: "latest" | "calls"; row: Pick<AiProblemRow, "reply_ref"> }>;
const ALL: Filters = { kind: "", model: "", step: "" };
/** The columns of numbers of each table, with its Charged column (the Owner's page) and without it (a reader's). */
const LINE_NUMBERS: Readonly<Record<"money" | "none", readonly number[]>> = Object.freeze({ money: [5, 7], none: [5] });
const ROW_NUMBERS: Readonly<Record<"money" | "none", readonly number[]>> = Object.freeze({ money: [7, 8], none: [7] });

/** A table of the staff pages: named columns, then one row per line; `numeric` marks the columns of numbers. */
function Table({ head, rows, numeric, attrs = {} }: { head: readonly ReactNode[]; rows: readonly (readonly [string, readonly ReactNode[]])[];
  numeric: readonly number[]; attrs?: Record<`data-${string}`, string> }) {
  return <div className="tblWrap sf-audit"><table className="tbl" {...attrs}>
    <thead><tr>{head.map((cell, at) => <th scope="col" key={at}>{cell}</th>)}</tr></thead>
    <tbody>{rows.map(([key, cells]) => <tr key={key}>{cells.map((cell, at) => <td key={at} className={numeric.includes(at) ? "num" : undefined}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}

/**
 * The "AI problems": the AI calls of today, the last 7 or the last 30 days that were cut off at their output limit, refused by their
 * step's own check or never answered by the vendor, and the backups asked. Three groups: where it goes wrong (one line per step, AI
 * and kind, the worst first, with the rate, how they ended, the money, the limit and thinking of a cut-off, the rules of a
 * refusal; after them the replies the site put right and used, which are no problems and are counted in none of its figures), the latest
 * problem calls one by one with filters, and the tasks that ended failed. The server is the only judge of who
 * may see it (the Owner, and the members the Owner allowed to read AI work): a refused read renders nothing at all. A later read the
 * server could not finish keeps the last answer and says so. While the server offers it, a call's stored reply can be read from its
 * row ("Read this reply", 0235), from the row's first cell so it is in reach without scrolling the table sideways; what was read
 * stays in the reading panel and goes when it closes, or when the span or the page changes.
 *
 * Each latest problem names its debate, and "Every AI call" there opens that debate's calls, good or failed (0236), in a group of
 * their own below, where any call's stored reply can be read the same way. This is how a member the Owner allowed to read AI work
 * reaches a debate's calls: the AI cost tab, where the Owner sees them too, stays the Owner's alone. One reading panel is open at a
 * time, under the list it was opened from.
 */
export function AiProblemsPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: AiProblemsClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createAiProblemsClient(), [client]);
  const [days, setDays] = useState<number>(FIRST_SPAN);
  const [page, setPage] = useState<AiProblemsTab | null>(null);
  const [failed, setFailed] = useState(false);
  const [filters, setFilters] = useState<Filters>(ALL);
  const [reading, setReading] = useState<Reading | null>(null);
  /** The debate whose every AI call is shown, by its root's id; null while none is. */
  const [callsOf, setCallsOf] = useState<string | null>(null);
  const reads = useRef(0);
  const daysNow = useRef(days);
  useEffect(() => {
    // A debate's calls are drawn below the latest problems: bring them into view.
    if (callsOf !== null) document.getElementById("sf-ai-problems-calls")?.scrollIntoView?.({ block: "start" });
  }, [callsOf]);
  async function load(span: number) {
    const current = ++reads.current;
    try {
      const value = await api.readSpan(span);
      if (current === reads.current) { setPage(value); setFailed(false); setReading(null); }
    } catch (failure) {
      if (current !== reads.current) return;
      // A read the server could not finish, or that never reached it, keeps what is already shown and says so. A refusal is the
      // server saying this is not the Owner or a reader: the tab goes, as it does when the first read is refused.
      const serverFault = failure instanceof ContractHttpError && (failure.status === 0 || failure.status >= 500);
      if (!serverFault) { setPage(null); setReading(null); setCallsOf(null); }
      setFailed(serverFault);
    }
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; setPage(null); setFailed(false); setReading(null); setCallsOf(null); } else void load(daysNow.current);
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    if (!holdsNoStaffSession()) void load(daysNow.current);
    return () => { reads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); api.cancel(); };
  }, [api]);
  if (page === null) return null;

  function choose(span: number) {
    daysNow.current = span;
    setDays(span);
    setReading(null);
    void load(span);
  }
  function closeCalls() {
    setCallsOf(null);
    setReading((now) => now?.from === "calls" ? null : now);
  }
  const cost = (micros: number) => formatCost(locale, micros);
  const count = (value: number) => formatCount(locale, value);
  const day = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeZone: "UTC" });
  const time = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const kindWords = (kind: AiProblemKind) => t(catalog, `${K}.kind.${kind}`);
  /** A "Charged" cell, or nothing: a member the Owner allowed to read AI work is sent no charge, and their page has no such column. */
  const charged = (cell: ReactNode): ReactNode[] => page!.money ? [cell] : [];
  const spanWords = (span: number) => span === 1 ? t(catalog, `${K}.daysToday`) : t(catalog, `${K}.daysOption`, { days: span });
  const shown = page.latest.filter((row) => (filters.kind === "" || row.kind === filters.kind) && (filters.model === "" || row.model === filters.model)
    && (filters.step === "" || row.step === filters.step));
  const rescued = page.rescued ?? [];
  const models = [...new Set(page.latest.map((row) => row.model))].sort();
  const steps = [...new Map(page.latest.map((row) => [row.step, stepName(row)])).entries()].sort((left, right) => left[1].localeCompare(right[1]));

  return <>
    <Tray id="ai-problems" icon="warn" kind="tell" title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} attrs={{ "data-ai-problems": "" }}>
      <div className="panel stack g16">
        <div className="row g16">
          <Select label={t(catalog, `${K}.days`)} id="ai-problems-days" value={String(days)} onChange={(event) => choose(Number(event.target.value))}>
            {AI_PROBLEM_SPANS.map((span) => <option key={span} value={span}>{spanWords(span)}</option>)}
          </Select>
          <p className="sm t2" data-ai-problems-span>{t(catalog, `${K}.span`, { from: day(page.from), to: day(page.to) })}</p>
        </div>
        <div role="status" data-ai-problems-said>{failed ? <Failed>{t(catalog, `${K}.failed`)}</Failed> : null}</div>
        {page.problems === 0 && rescued.length === 0
          ? <None data-ai-problems-empty="">{page.days === 1 ? t(catalog, `${K}.emptyToday`) : t(catalog, `${K}.empty`, { days: page.days })}</None>
          : <>
            <dl className="sf-figs" data-ai-problems-figures>
              <div data-ai-problems-figure="problems"><dt>{t(catalog, `${K}.problems`)}</dt><dd>{count(page.problems)}</dd></div>
              <div data-ai-problems-figure="calls"><dt>{t(catalog, `${K}.calls`)}</dt><dd>{count(page.sends)}</dd></div>
              {page.sends > 0 ? <div data-ai-problems-figure="share"><dt>{t(catalog, `${K}.share`)}</dt><dd>{formatShare(locale, page.problems, page.sends)}</dd></div> : null}
            </dl>
            <Hd icon="doc"><h3 className="sf-h">{t(catalog, `${K}.where.title`)}</h3></Hd>
            <p className="sm t2">{t(catalog, `${K}.where.hint`)}</p>
            <Table attrs={{ "data-ai-problems-lines": "" }} numeric={page.money ? LINE_NUMBERS.money : LINE_NUMBERS.none}
              head={[t(catalog, `${K}.col.step`), t(catalog, `${K}.col.model`), t(catalog, `${K}.col.level`), t(catalog, `${K}.col.kind`),
                t(catalog, `${K}.col.ended`), t(catalog, `${K}.col.rate`), t(catalog, `${K}.col.detail`), ...charged(t(catalog, `${K}.col.charged`))]}
              rows={[...page.lines.map((line) => [`${line.step} ${line.model} ${line.kind}`, [
                <StepName key="step" name={line.name} words={line.words} code={line.step}/>, line.model, line.levels.length === 0 ? NOTHING : line.levels.join(", "),
                line.backup_sends > 0 && line.kind !== "BACKUP_ASKED"
                  ? `${kindWords(line.kind)} (${t(catalog, `${K}.backupSends`, { count: count(line.backup_sends) })})` : kindWords(line.kind),
                endedLine(locale, catalog, line.ended), rateLine(locale, catalog, line.count, line.sends),
                line.cut_off !== null ? cutOffLine(locale, catalog, line.cut_off) : line.refused !== null ? refusedLine(locale, catalog, line.refused) : NOTHING,
                ...charged(line.charge_micros === null ? NOTHING : cost(line.charge_micros))
              ]] as const), ...rescued.map((line) => [`${line.step} ${line.model} ${line.kind}`, [
                <StepName key="step" name={line.name} words={line.words} code={line.step}/>, line.model, line.levels.length === 0 ? NOTHING : line.levels.join(", "),
                t(catalog, `${K}.kind.RESCUED`), t(catalog, `${K}.rescuedEnded`), rateLine(locale, catalog, line.count, line.sends),
                rescuedLine(locale, catalog, line), ...charged(NOTHING)
              ]] as const)]}/>
            {page.lines_total > page.lines.length
              ? <p className="sm t2" data-ai-problems-more>{t(catalog, `${K}.more`, { shown: count(page.lines.length), total: count(page.lines_total) })}</p> : null}
            <div className="stack g4 sm t2" data-ai-problems-legend>
              <p>{t(catalog, `${K}.legend.kinds`)}</p>
              <p>{t(catalog, `${K}.legend.rescued`)}</p>
              <p>{t(catalog, `${K}.legend.ended`)}</p>
            </div>
          </>}
      </div>
    </Tray>

    {page.latest.length === 0 ? null
      : <Tray id="ai-problems-latest" icon="clock" kind="tell" title={t(catalog, `${K}.latest.title`)} hint={t(catalog, `${K}.latest.hint`)} attrs={{ "data-ai-problems-latest": "" }}>
        <div className="panel stack g16">
          <div className="row g16" data-ai-problems-filters>
            <Select label={t(catalog, `${K}.latest.filterKind`)} id="ai-problems-kind" value={filters.kind} onChange={(event) => setFilters({ ...filters, kind: event.target.value })}>
              <option value="">{t(catalog, `${K}.latest.all`)}</option>
              {KINDS.filter((kind) => page.latest.some((row) => row.kind === kind)).map((kind) => <option key={kind} value={kind}>{kindWords(kind)}</option>)}
            </Select>
            <Select label={t(catalog, `${K}.latest.filterModel`)} id="ai-problems-model" value={filters.model} onChange={(event) => setFilters({ ...filters, model: event.target.value })}>
              <option value="">{t(catalog, `${K}.latest.all`)}</option>
              {models.map((model) => <option key={model} value={model}>{model}</option>)}
            </Select>
            <Select label={t(catalog, `${K}.latest.filterStep`)} id="ai-problems-step" value={filters.step} onChange={(event) => setFilters({ ...filters, step: event.target.value })}>
              <option value="">{t(catalog, `${K}.latest.all`)}</option>
              {steps.map(([step, name]) => <option key={step} value={step}>{name}</option>)}
            </Select>
          </div>
          {shown.length === 0 ? <None data-ai-problems-latest-none="">{t(catalog, `${K}.latest.none`)}</None>
            : <Table attrs={{ "data-ai-problems-rows": "" }} numeric={page.money ? ROW_NUMBERS.money : ROW_NUMBERS.none}
              head={[t(catalog, `${K}.col.time`), t(catalog, `${K}.col.debate`), t(catalog, `${K}.col.step`), t(catalog, `${K}.col.model`),
                t(catalog, `${K}.col.level`), t(catalog, `${K}.col.kind`), t(catalog, `${K}.col.rules`), t(catalog, `${K}.col.tokens`),
                ...charged(t(catalog, `${K}.col.charged`)), t(catalog, `${K}.col.ended`), t(catalog, `${K}.col.more`)]}
              rows={shown.map((row, at) => [`${row.at} ${String(at)}`, [
                page.reading && readableRow(row)
                  ? <div key="time" className="stack g4">{time(row.at)}<Btn cls="out sm" data-ai-problems-read-open={row.reply_ref ?? ""} onClick={() => setReading({ from: "latest", row })}>{t(catalog, `${K}.read.button`)}</Btn></div>
                  : time(row.at), <Debate key="debate" row={row} catalog={catalog} day={day} onCalls={setCallsOf}/>,
                <StepName key="step" name={row.name} words={row.words} code={row.step}/>, row.model, row.level ?? NOTHING,
                row.backup ? `${kindWords(row.kind)} (${t(catalog, `${K}.asBackup`)})` : kindWords(row.kind),
                rowRules(catalog, row), tokensLine(locale, row), ...charged(row.charge_micros === null ? NOTHING : cost(row.charge_micros)),
                t(catalog, `${K}.endedOne.${row.ended}`),
                <details key="more" data-ai-problems-ids><summary className="sm">{t(catalog, `${K}.latest.more`)}</summary>
                  {row.site === null ? null : <p className="sm t2 sf-id">{t(catalog, `${K}.latest.site`, { site: row.site })}</p>}
                  <p className="sm t2 sf-id" data-ai-problems-reply>{row.reply_ref === null ? t(catalog, `${K}.latest.noReply`) : t(catalog, `${K}.latest.reply`, { id: row.reply_ref })}</p>
                </details>
              ]] as const)}/>}
          {reading === null || reading.from !== "latest" ? null
            : <ReadReplyPanel key={reading.row.reply_ref ?? ""} row={reading.row} client={api} catalog={catalog} locale={locale} onClose={() => setReading(null)}/>}
        </div>
      </Tray>}

    {callsOf === null ? null
      : <Tray id="ai-problems-calls" icon="search" kind="tell" title={t(catalog, "staff.aiCalls.title")} hint={t(catalog, "staff.aiCalls.hint")}
        fact={t(catalog, "staff.aiCalls.debate", { id: callsOf })} attrs={{ "data-ai-problems-calls": callsOf }}
        acts={<Btn cls="out sm" data-ai-problems-calls-close="" onClick={closeCalls}>{t(catalog, "staff.aiCalls.close")}</Btn>}>
        <div className="panel stack g16">
          <AiCallsTable key={callsOf} debateRef={callsOf} client={api} catalog={catalog} locale={locale} reading={reading?.from === "calls" ? reading.row : null}
            onRead={(row) => setReading((now) => row === null ? (now?.from === "calls" ? null : now) : { from: "calls", row })}/>
        </div>
      </Tray>}

    <Tray id="ai-problems-tasks" icon="doc" kind="tell" title={t(catalog, `${K}.tasks.title`)} hint={t(catalog, `${K}.tasks.hint`)} attrs={{ "data-ai-problems-tasks": "" }}>
      <div className="panel stack g16">
        <p className="sm" data-ai-problems-digs>{withSlot(catalog, `${K}.tasks.digs`, "tab",
          <a className="link" href="?tab=failed">{t(catalog, "staff.failedSteps.title")}</a>)}</p>
        <Hd icon="doc"><h3 className="sf-h">{t(catalog, `${K}.tasks.reports`)}</h3></Hd>
        <p className="sm" data-ai-problems-count="reports">{t(catalog, `${K}.tasks.reportsCount`, { count: count(page.tasks.reports.count) })}</p>
        {page.tasks.reports.newest.length === 0 ? <None>{t(catalog, `${K}.tasks.none`)}</None>
          : <Table attrs={{ "data-ai-problems-reports": "" }} numeric={[3]}
            head={[t(catalog, `${K}.col.when`), t(catalog, `${K}.col.report`), t(catalog, `${K}.col.debate`), t(catalog, `${K}.col.version`), t(catalog, `${K}.col.code`)]}
            rows={page.tasks.reports.newest.map((report) => [report.report_id, [time(report.at), <span className="sf-id" key="id">{shortId(report.report_id)}</span>,
              <span className="sf-id" key="debate">{shortId(report.root_run_id)}</span>, count(report.version), report.failure_code ?? t(catalog, `${K}.noCode`)]] as const)}/>}
        <Hd icon="doc"><h3 className="sf-h">{t(catalog, `${K}.tasks.stories`)}</h3></Hd>
        <p className="sm" data-ai-problems-count="stories">{t(catalog, `${K}.tasks.storiesCount`, { count: count(page.tasks.stories.count) })}</p>
        {page.tasks.stories.newest.length === 0 ? <None>{t(catalog, `${K}.tasks.none`)}</None>
          : <Table attrs={{ "data-ai-problems-stories": "" }} numeric={[]}
            head={[t(catalog, `${K}.col.when`), t(catalog, `${K}.col.story`), t(catalog, `${K}.col.debate`), t(catalog, `${K}.col.code`)]}
            rows={page.tasks.stories.newest.map((story) => [story.story_id, [time(story.at), <span className="sf-id" key="id">{shortId(story.story_id)}</span>,
              <span className="sf-id" key="debate">{shortId(story.run_id)}</span>, story.failure_code ?? t(catalog, `${K}.noCode`)]] as const)}/>}
        <Hd icon="doc"><h3 className="sf-h">{t(catalog, `${K}.tasks.debates`)}</h3></Hd>
        <p className="sm" data-ai-problems-count="debates">{t(catalog, `${K}.tasks.debatesCount`, { count: count(page.tasks.debates.count) })}</p>
        {page.tasks.debates.newest.length === 0 ? <None>{t(catalog, `${K}.tasks.none`)}</None>
          : <Table attrs={{ "data-ai-problems-debates": "" }} numeric={[]}
            head={[t(catalog, `${K}.col.asked`), t(catalog, `${K}.col.debate`), t(catalog, `${K}.col.reason`)]}
            rows={page.tasks.debates.newest.map((debate) => [debate.work_item_id, [debate.started_at === null ? NOTHING : time(debate.started_at),
              <span className="sf-id" key="debate">{shortId(debate.run_id)}</span>, debate.reason ?? t(catalog, `${K}.noCode`)]] as const)}/>}
      </div>
    </Tray>
  </>;
}

/**
 * A send's debate, as the AI cost tab names one: its short id, when it was asked and its plan; a link to its public page when it
 * has one; the dig the send was made for when it was a dig's. Never a title: a private debate's is the person's words. Under it,
 * "This debate's calls" opens every AI call of the debate (0236), its digs' included.
 */
function Debate({ row, catalog, day, onCalls }: { row: AiProblemRow; catalog: MessageCatalog; day: (at: string) => string; onCalls: (root: string) => void }) {
  if (row.run_id === null) return <span className="t2">{t(catalog, `${K}.latest.noDebate`)}</span>;
  const root = row.root_run_id ?? row.run_id;
  const plan = planWords(row.plan_tier, catalog);
  const parts = [row.started_at === null ? null : day(row.started_at), plan].filter((part): part is string => part !== null);
  return <div className="stack g4">
    <span data-ai-problems-debate={root}>
      <span className="sf-id">{shortId(root)}</span>
      {parts.length === 0 ? null : ` · ${parts.join(" · ")}`}
      {row.publication_ref === null ? null
        : <>{" · "}<a className="link" href={`/public/debate/${encodeURIComponent(row.publication_ref)}`} data-ai-problems-public>{t(catalog, `${K}.latest.publicPage`)}</a></>}
      {root === row.run_id ? null : <>{" · "}{withSlot(catalog, `${K}.latest.inDig`, "id", <span className="sf-id">{shortId(row.run_id)}</span>)}</>}
    </span>
    <Plain cls="out sm" data-ai-problems-calls-open={root} aria-label={t(catalog, `${K}.latest.callsLabel`, { id: root })}
      onClick={() => onCalls(root)}>{t(catalog, `${K}.latest.calls`)}</Plain>
  </div>;
}
