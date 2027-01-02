"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ContractHttpError, type AiCostDebate, type AiCostExpected, type AiCostPage } from "@debateai/contract";
import { createAiCostClient, type AiCostClient } from "../../lib/aiCostApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AiCallsTable, type AiCallsClient } from "./AiCallsTable";
import { Btn, Failed, Field, Hd, None, Plain, Select, Tray } from "./StaffParts";
import { StepName } from "./StepName";
import { firstId, formatCost, formatCount, formatRatio, formatShare, listLine, planWords, shortId } from "./aiCostWords";

const K = "staff.aiCost";
/** The spans the Owner can choose, in days; the first is the one the tab opens on. */
const SPANS = [7, 30, 90] as const;
type Looked = Readonly<{ kind: "none" }> | Readonly<{ kind: "noId" }> | Readonly<{ kind: "busy"; ref: string }> | Readonly<{ kind: "notFound"; ref: string }>
  | Readonly<{ kind: "failed"; ref: string }> | Readonly<{ kind: "shown"; ref: string; debate: AiCostDebate }>;

/** What the site paid, or a dash where the server left the figure out (it was above its own total). */
const sitePaidShown = (cost: (micros: number) => string) => (micros: number | null): string => micros === null ? "—" : cost(micros);

/** A small table of the staff pages: named columns, then one row per line. */
function Table({ head, rows, attrs = {} }: { head: readonly ReactNode[]; rows: readonly (readonly [string, readonly ReactNode[]])[]; attrs?: Record<`data-${string}`, string> }) {
  return <div className="tblWrap sf-audit"><table className="tbl" {...attrs}>
    <thead><tr>{head.map((cell, at) => <th scope="col" key={at}>{cell}</th>)}</tr></thead>
    <tbody>{rows.map(([key, cells]) => <tr key={key}>{cells.map((cell, at) => <td key={at} className={at === 0 ? undefined : "num"}>{cell}</td>)}</tr>)}</tbody>
  </table></div>;
}

/**
 * The Owner's "AI cost": what debates really cost in AI money, to see what to improve and where the money goes. Four
 * groups: one debate taken apart (by part, by step, by model, then every AI call it made), the recent debates with the dearest
 * ones listed, what the debates of the last 30 days were expected to take beside what they took, and each vendor's charges by month. The server is the only judge of who the Owner is: a refused read of the recent debates
 * renders nothing at all. A later read the server could not finish keeps the last answer on the page and says so.
 */
export function AiCostPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: AiCostClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createAiCostClient(), [client]);
  const [days, setDays] = useState<number>(SPANS[0]);
  const [page, setPage] = useState<AiCostPage | null>(null);
  const [spanFailed, setSpanFailed] = useState(false);
  const [pasted, setPasted] = useState("");
  const [looked, setLooked] = useState<Looked>({ kind: "none" });
  const [expected, setExpected] = useState<AiCostExpected | null>(null);
  const [expectedFailed, setExpectedFailed] = useState(false);
  const reads = useRef(0);
  const looks = useRef(0);
  /** The comparison is always the last 30 days: read once the Owner is known, not again for each span chosen. */
  const expectedAsked = useRef(false);
  const expectedReads = useRef(0);
  const daysNow = useRef(days);
  async function load(span: number) {
    const current = ++reads.current;
    try {
      const value = await api.readSpan(span);
      if (current === reads.current) { setPage(value); setSpanFailed(false); if (!expectedAsked.current) { expectedAsked.current = true; void loadExpected(); } }
    } catch (failure) {
      if (current !== reads.current) return;
      // A read the server could not finish, or that never reached it, keeps what is already shown and says so. A refusal
      // is the server saying this is not the Owner: the tab goes, as it does when the first read is refused.
      const serverFault = failure instanceof ContractHttpError && (failure.status === 0 || failure.status >= 500);
      if (!serverFault) setPage(null);
      setSpanFailed(serverFault);
    }
  }
  /** The expected figures' comparison, read once the span says this is the Owner; a failed read says so. */
  async function loadExpected() {
    const current = ++expectedReads.current;
    try {
      const value = await api.readExpected();
      if (current === expectedReads.current) { setExpected(value); setExpectedFailed(false); }
    } catch {
      if (current === expectedReads.current) setExpectedFailed(true);
    }
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; looks.current++; setPage(null); setSpanFailed(false); setLooked({ kind: "none" }); expectedAsked.current = false; expectedReads.current++; setExpected(null); setExpectedFailed(false); } else countRead(event, load(daysNow.current));
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    if (!holdsNoStaffSession()) void load(daysNow.current);
    return () => { reads.current++; looks.current++; expectedReads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); api.cancel(); };
  }, [api]);
  if (page === null) return null;

  function choose(span: number) {
    daysNow.current = span;
    setDays(span);
    void load(span);
  }
  async function look(ref: string) {
    const current = ++looks.current;
    setLooked({ kind: "busy", ref });
    try {
      const debate = await api.readDebate(ref);
      if (current === looks.current) setLooked({ kind: "shown", ref, debate });
    } catch (failure) {
      if (current !== looks.current) return;
      setLooked(failure instanceof ContractHttpError && failure.status === 404 ? { kind: "notFound", ref } : { kind: "failed", ref });
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const ref = firstId(pasted);
    if (ref === null) { looks.current++; setLooked({ kind: "noId" }); return; }
    void look(ref);
  }
  function lookFromRow(ref: string) {
    setPasted(ref);
    void look(ref);
    // The row's debate is drawn in the first group, above: bring it into view.
    document.getElementById("sf-cost-debate")?.scrollIntoView?.({ block: "start" });
  }

  const cost = (micros: number) => formatCost(locale, micros);
  const paid = sitePaidShown(cost);
  const count = (value: number) => formatCount(locale, value);
  const day = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeZone: "UTC" });
  const when = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeStyle: "short" });
  const month = (value: string) => formatDate(locale, `${value}-01T00:00:00Z`, { month: "long", year: "numeric", timeZone: "UTC" });
  const busy = looked.kind === "busy";

  return <>
    <Tray id="cost-debate" icon="search" title={t(catalog, `${K}.debate.title`)} hint={t(catalog, `${K}.debate.hint`)} busy={busy} attrs={{ "data-ai-cost-debate": "" }}>
      <div className="panel stack g16">
        <form className="sf-contents" onSubmit={submit}><fieldset className="sf-fs sf-inline">
          <Field id="ai-cost-ref" name="ref" autoComplete="off" spellCheck={false} maxLength={2000} value={pasted} onChange={(event) => setPasted(event.target.value)}
            label={t(catalog, `${K}.debate.field`)} help={t(catalog, `${K}.debate.help`)}/>
          <Btn type="submit" cls="out" disabled={busy}>{t(catalog, `${K}.debate.look`)}</Btn>
        </fieldset></form>
        <div role="status" data-ai-cost-said>
          {looked.kind === "noId" ? <Failed>{t(catalog, `${K}.debate.noId`)}</Failed> : null}
          {looked.kind === "notFound" ? <Failed>{t(catalog, `${K}.debate.notFound`)}</Failed> : null}
          {looked.kind === "failed" ? <Failed>{t(catalog, `${K}.debate.failed`)}</Failed> : null}
        </div>
        {looked.kind === "shown" ? <DebateCost debate={looked.debate} catalog={catalog} locale={locale} cost={cost} count={count} when={when} calls={api}/> : null}
      </div>
    </Tray>

    <Tray id="cost-recent" icon="clock" kind="tell" title={t(catalog, `${K}.recent.title`)} hint={t(catalog, `${K}.recent.hint`)} attrs={{ "data-ai-cost-recent": "" }}>
      <div className="panel stack g16">
        <div className="row g16">
          <Select label={t(catalog, `${K}.recent.days`)} id="ai-cost-days" value={String(days)} onChange={(event) => choose(Number(event.target.value))}>
            {SPANS.map((span) => <option key={span} value={span}>{t(catalog, `${K}.recent.daysOption`, { days: span })}</option>)}
          </Select>
          <p className="sm t2" data-ai-cost-span>{t(catalog, `${K}.recent.span`, { from: day(page.from), to: day(page.to) })}</p>
        </div>
        <div role="status" data-ai-cost-span-said>
          {spanFailed ? <Failed>{t(catalog, `${K}.recent.failed`, { days })}</Failed> : null}
        </div>
        <dl className="sf-figs" data-ai-cost-figures>
          <div data-ai-cost-figure="total"><dt>{t(catalog, `${K}.recent.total`)}</dt><dd>{cost(page.total.charge_micros)}</dd></div>
          <div data-ai-cost-figure="sitePaid"><dt title={t(catalog, `${K}.sitePaidHint`)}>{t(catalog, `${K}.sitePaid`)}</dt><dd>{paid(page.total.site_paid_micros)}</dd></div>
          <div data-ai-cost-figure="charges"><dt>{t(catalog, `${K}.charges`)}</dt><dd>{count(page.total.charges)}</dd></div>
          <div data-ai-cost-figure="debates"><dt>{t(catalog, `${K}.recent.count`)}</dt><dd>{count(page.debates.count)}</dd></div>
          {page.debates.median_micros === null ? null : <div data-ai-cost-figure="usual"><dt>{t(catalog, `${K}.recent.usual`)}</dt><dd>{cost(page.debates.median_micros)}</dd></div>}
          {page.debates.ninetieth_micros === null ? null : <div data-ai-cost-figure="dear"><dt>{t(catalog, `${K}.recent.dear`)}</dt><dd>{cost(page.debates.ninetieth_micros)}</dd></div>}
        </dl>
        <p className="sm t2" data-ai-cost-site-paid-hint>{t(catalog, `${K}.sitePaidHint`)}</p>
        <Hd icon="doc"><h3 className="sf-h">{t(catalog, `${K}.recent.dearest`)}</h3></Hd>
        {page.debates.dearest.length === 0 ? <None data-ai-cost-dearest-none="">{t(catalog, `${K}.recent.none`)}</None>
          : <Table attrs={{ "data-ai-cost-dearest": "" }} head={[t(catalog, `${K}.recent.started`), t(catalog, `${K}.recent.debate`), t(catalog, `${K}.recent.plan`), t(catalog, `${K}.recent.digs`),
            t(catalog, `${K}.cost`),
            <span key="sitePaid" title={t(catalog, `${K}.sitePaidHint`)}>{t(catalog, `${K}.sitePaid`)}</span>, t(catalog, `${K}.chargesShort`), ""]}
            rows={page.debates.dearest.map((line) => [line.root_run_id, [
              line.started_at === null ? "" : day(line.started_at),
              <span className="sf-id" key="id">{shortId(line.root_run_id)}</span>,
              planWords(line.plan_tier, catalog) ?? "",
              count(line.digs), cost(line.charge_micros), paid(line.site_paid_micros), count(line.charges),
              <Plain key="open" cls="out sm" aria-label={t(catalog, `${K}.recent.openLabel`, { id: line.root_run_id })} data-ai-cost-open={line.root_run_id}
                onClick={() => lookFromRow(line.root_run_id)}>{t(catalog, `${K}.recent.open`)}</Plain>
            ]] as const)}/>}
        <Hd icon="user"><h3 className="sf-h">{t(catalog, `${K}.outside.title`)}</h3></Hd>
        <p className="sm t2">{t(catalog, `${K}.outside.hint`)}</p>
        {page.outside.length === 0 ? <None data-ai-cost-outside-none="">{t(catalog, `${K}.outside.none`)}</None>
          : <Table attrs={{ "data-ai-cost-outside": "" }} head={[t(catalog, `${K}.outside.what`), t(catalog, `${K}.cost`), t(catalog, `${K}.chargesShort`)]}
            rows={page.outside.map((line) => [line.source, [<StepName key="step" name={line.name} words={line.words} code={line.source}/>, cost(line.charge_micros), count(line.charges)]] as const)}/>}
      </div>
    </Tray>

    <Tray id="cost-expected" icon="eye" kind="tell" title={t(catalog, `${K}.expected.title`)} hint={t(catalog, `${K}.expected.hint`)} attrs={{ "data-ai-cost-expected": "" }}>
      <div className="panel stack g16">
        <div role="status" data-ai-cost-expected-said>
          {expectedFailed ? <Failed>{t(catalog, `${K}.expected.failed`)}</Failed> : null}
        </div>
        {expected === null ? null : <ExpectedRows expected={expected} catalog={catalog} locale={locale} cost={cost} day={day} open={lookFromRow}/>}
      </div>
    </Tray>

    <Tray id="cost-vendors" icon="card" kind="tell" title={t(catalog, `${K}.vendors.title`)} hint={t(catalog, `${K}.vendors.hint`)} attrs={{ "data-ai-cost-vendors": "" }}>
      <div className="panel stack g16">
        {page.vendors.length === 0 ? <None>{t(catalog, `${K}.vendors.none`)}</None>
          : <Table attrs={{ "data-ai-cost-vendor-table": "" }} head={[t(catalog, `${K}.vendors.month`), t(catalog, `${K}.vendors.vendor`), t(catalog, `${K}.cost`), t(catalog, `${K}.chargesShort`)]}
            rows={page.vendors.map((line) => [`${line.month} ${line.vendor}`, [month(line.month), line.vendor, cost(line.charge_micros), count(line.charges)]] as const)}/>}
      </div>
    </Tray>
  </>;
}

/**
 * What the debates of the last 30 days were expected to take before Start and what their own work took: one summary line over the
 * finished ones (how many, the median of taken over expected, how many went above the high figure, how many were first estimates),
 * then each debate, newest first, with the figure as stored (about its typical, up to its high; or a first estimate's range), what it
 * took and, once it finished, taken over expected (a debate still running or stopped shows a dash: its use so far is no ratio, and the
 * summary's median counts the finished ones alone).
 */
function ExpectedRows({ expected, catalog, locale, cost, day, open }: { expected: AiCostExpected; catalog: MessageCatalog; locale: string;
  cost: (micros: number) => string; day: (at: string) => string; open: (ref: string) => void }) {
  const summary = expected.summary;
  return <>
    <p className="sm" data-ai-cost-expected-summary>{summary.median_took_over_typical === null
      ? t(catalog, `${K}.expected.summaryNone`, { debates: formatCount(locale, expected.debates) })
      : t(catalog, `${K}.expected.summary`, { debates: formatCount(locale, expected.debates), finished: formatCount(locale, summary.finished),
        median: formatRatio(locale, summary.median_took_over_typical), above: formatCount(locale, summary.above_high), first: formatCount(locale, summary.first) })}</p>
    {expected.rows.length === 0 ? <None data-ai-cost-expected-none="">{t(catalog, `${K}.expected.none`)}</None>
      : <Table attrs={{ "data-ai-cost-expected-rows": "" }} head={[t(catalog, `${K}.expected.asked`), t(catalog, `${K}.expected.debate`),
        t(catalog, `${K}.expected.expected`), t(catalog, `${K}.expected.took`), t(catalog, `${K}.expected.ratio`), t(catalog, `${K}.expected.state`), ""]}
        rows={expected.rows.map((row) => [row.run_id, [
          day(row.recorded_at),
          <span className="sf-id" key="id">{shortId(row.run_id)}{row.dig ? ` · ${t(catalog, `${K}.expected.dig`)}` : ""}</span>,
          row.basis === "FIRST"
            ? t(catalog, `${K}.expected.firstRange`, { low: cost(row.low_micros), high: cost(row.high_micros) })
            : t(catalog, `${K}.expected.measured`, { typical: cost(row.typical_micros), high: cost(row.high_micros) }),
          cost(row.took_micros),
          row.state === "FINISHED" ? t(catalog, `${K}.expected.ratioValue`, { ratio: formatRatio(locale, row.took_micros / Math.max(1, row.typical_micros)) })
            : <span aria-label={t(catalog, `${K}.expected.stateName.${row.state}`)} key="ratio">—</span>,
          t(catalog, `${K}.expected.stateName.${row.state}`),
          <Plain key="open" cls="out sm" aria-label={t(catalog, `${K}.recent.openLabel`, { id: row.run_id })} data-ai-cost-expected-open={row.run_id}
            onClick={() => open(row.run_id)}>{t(catalog, `${K}.recent.open`)}</Plain>
        ]] as const)}/>}
  </>;
}

/**
 * One debate taken apart: what it is, its total, its list-price line, then by part, by step and by model, the cache and the calls
 * never answered; under the sums, every AI call it made (AiCallsTable), each with its stored reply's "Read this reply".
 */
function DebateCost({ debate, catalog, locale, cost, count, when, calls }: { debate: AiCostDebate; catalog: MessageCatalog; locale: string;
  cost: (micros: number) => string; count: (value: number) => string; when: (at: string) => string; calls: AiCallsClient }) {
  const paid = sitePaidShown(cost);
  const total = debate.total;
  const share = (micros: number) => formatShare(locale, micros, total.charge_micros) ?? "";
  const plan = planWords(debate.plan_tier, catalog);
  const list = listLine(locale, catalog, total);
  const partName = (part: AiCostDebate["parts"][number]) => part.kind === "DIG"
    ? t(catalog, part.public_dig ? `${K}.part.publicDig` : `${K}.part.ownDig`) : t(catalog, `${K}.part.${part.kind}`);
  return <div className="stack g16" data-ai-cost-shown={debate.root_run_id}>
    <Hd icon="doc"><h3 className="sf-h sf-id">{t(catalog, `${K}.debate.heading`, { id: debate.root_run_id })}</h3></Hd>
    <dl className="sf-figs">
      {debate.started_at === null ? null : <div><dt>{t(catalog, `${K}.debate.started`)}</dt><dd>{when(debate.started_at)}</dd></div>}
      {plan === null ? null : <div data-ai-cost-plan><dt>{t(catalog, `${K}.debate.plan`)}</dt><dd>{plan}</dd></div>}
      <div data-ai-cost-total><dt>{t(catalog, `${K}.debate.total`)}</dt><dd>{cost(total.charge_micros)}</dd></div>
      <div data-ai-cost-site-paid><dt title={t(catalog, `${K}.sitePaidHint`)}>{t(catalog, `${K}.sitePaid`)}</dt><dd>{paid(debate.site_paid?.charge_micros ?? null)}</dd></div>
      <div><dt>{t(catalog, `${K}.charges`)}</dt><dd>{count(total.charges)}</dd></div>
    </dl>
    {debate.publication_ref === null ? null
      : <p><a className="link" href={`/public/debate/${encodeURIComponent(debate.publication_ref)}`} data-ai-cost-public>{t(catalog, `${K}.debate.publicPage`)}</a></p>}
    {list === null ? null : <div className="stack g4 sm" data-ai-cost-list>
      <p>{list}</p>
      {total.listed_charges < total.charges ? <p className="t2">{t(catalog, `${K}.list.partial`, { listed: count(total.listed_charges), charges: count(total.charges) })}</p> : null}
      {total.fallback_charges > 0 ? <p className="t2">{t(catalog, `${K}.list.fallback`, { count: count(total.fallback_charges) })}</p> : null}
    </div>}
    <h4 className="b">{t(catalog, `${K}.parts.title`)}</h4>
    <Table attrs={{ "data-ai-cost-parts": "" }} head={[t(catalog, `${K}.parts.part`), t(catalog, `${K}.id`), t(catalog, `${K}.cost`), t(catalog, `${K}.chargesShort`), t(catalog, `${K}.share`)]}
      rows={debate.parts.map((part) => [part.run_id, [partName(part), <span className="sf-id" key="id">{shortId(part.run_id)}</span>,
        cost(part.charge_micros), count(part.charges), share(part.charge_micros)]] as const)}/>
    <h4 className="b">{t(catalog, `${K}.steps.title`)}</h4>
    <Table attrs={{ "data-ai-cost-steps": "" }} head={[t(catalog, `${K}.steps.step`), t(catalog, `${K}.cost`), t(catalog, `${K}.chargesShort`), t(catalog, `${K}.share`)]}
      rows={debate.steps.map((step) => [step.code, [<StepName key="step" name={step.name} words={step.words} code={step.code}/>, cost(step.charge_micros),
        count(step.charges), share(step.charge_micros)]] as const)}/>
    <h4 className="b">{t(catalog, `${K}.models.title`)}</h4>
    <Table attrs={{ "data-ai-cost-models": "" }} head={[t(catalog, `${K}.models.model`), t(catalog, `${K}.cost`), t(catalog, `${K}.chargesShort`), t(catalog, `${K}.share`)]}
      rows={debate.models.map((model) => [model.provider_ref, [model.provider_ref, cost(model.charge_micros), count(model.charges), share(model.charge_micros)]] as const)}/>
    {total.cached_reported_charges > 0 && total.input_tokens > 0 ? <p className="sm" data-ai-cost-cache>{t(catalog, `${K}.cache`, {
      share: formatShare(locale, total.cached_input_tokens, total.input_tokens)!, reported: count(total.cached_reported_charges), charges: count(total.charges) })}</p> : null}
    {debate.unanswered.charges > 0 ? <p className="sm" data-ai-cost-unanswered>{t(catalog, `${K}.unanswered`, {
      count: count(debate.unanswered.charges), cost: cost(debate.unanswered.charge_micros) })}</p> : null}
    <h4 className="b">{t(catalog, "staff.aiCalls.title")}</h4>
    <p className="sm t2">{t(catalog, "staff.aiCalls.hint")}</p>
    <AiCallsTable key={debate.root_run_id} debateRef={debate.root_run_id} client={calls} catalog={catalog} locale={locale} siteLine={false}/>
  </div>;
}
