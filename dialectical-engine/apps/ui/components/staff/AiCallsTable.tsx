"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AI_CALLS_PAGE_ROWS, ContractHttpError, type AiCallRow, type AiCallsTab, type AiProblemRow } from "@debateai/contract";
import type { AiProblemsClient } from "../../lib/aiProblemsApi.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { Btn, Chk, Failed, None, Select } from "./StaffParts";
import { StepName } from "./StepName";
import { formatCost, formatCount, shortId } from "./aiCostWords";
import { NOTHING, stepName } from "./aiProblemsWords";
import { ReadReplyPanel, readableRow } from "./ReadReplyPanel";

const K = "staff.aiCalls";
/** What the table needs of a client: the calls of one debate, and "Read this reply". */
export type AiCallsClient = Pick<AiProblemsClient, "readCalls" | "readReply">;
/** A row a reply can be read from. */
type ReplyRow = Pick<AiProblemRow, "reply_ref">;
type Filters = Readonly<{ step: string; model: string }>;
const ALL: Filters = { step: "", model: "" };
/**
 * The columns of numbers run from the tokens' column to the one before Ids: tokens, the tokens written to the prompt cache, the
 * limit and, on the Owner's table, the charge.
 */
const TOKENS_AT = 7;
type Shown = Readonly<{ kind: "shown"; page: AiCallsTab; rows: readonly AiCallRow[]; more: "idle" | "busy" | "failed" }>;
type State = Readonly<{ kind: "busy" }> | Readonly<{ kind: "notFound" }> | Readonly<{ kind: "failed" }> | Shown;

/**
 * "Every AI call" of one debate (migration 0236): every call the debate and its digs made, good or failed, in the order they ended
 * (each is recorded when it ends, and the pages follow that record, so a debate still running loses none), read 500 at a time ("Show the next"), or its calls with a problem alone. Filters by step and AI look at the calls read so
 * far, and say so while more are left. A call with a stored reply has "Read this reply" in its first cell, so it is in reach
 * without scrolling the table sideways; the reading panel and its database rules are the AI problems tab's own. The Owner's page
 * has a Charged column; a member the Owner allowed to read AI work is sent no charge and has none.
 *
 * `reading` and `onRead` let the page hold one reading panel for all its lists; without them the table holds its own.
 */
export function AiCallsTable({ debateRef, client, catalog, locale, reading, onRead, siteLine = true }: {
  debateRef: string; client: AiCallsClient; catalog: MessageCatalog; locale: string;
  reading?: ReplyRow | null; onRead?: (row: ReplyRow | null) => void;
  /** The late repeats' "charged to the site" line (0242). False under the AI cost tab, whose "Paid by the site" already covers it. */
  siteLine?: boolean;
}) {
  const [problems, setProblems] = useState(false);
  const [state, setState] = useState<State>({ kind: "busy" });
  const [filters, setFilters] = useState<Filters>(ALL);
  const [ownReading, setOwnReading] = useState<ReplyRow | null>(null);
  const reads = useRef(0);
  const shownReading = onRead === undefined ? ownReading : reading ?? null;
  const read = (row: ReplyRow | null) => { if (onRead === undefined) setOwnReading(row); else onRead(row); };

  useEffect(() => {
    const current = ++reads.current;
    setState({ kind: "busy" });
    setFilters(ALL);
    void (async () => {
      try {
        const page = await client.readCalls(debateRef, { problems });
        if (current === reads.current) setState({ kind: "shown", page, rows: page.rows, more: "idle" });
      } catch (failure) {
        if (current !== reads.current) return;
        setState(failure instanceof ContractHttpError && failure.status === 404 ? { kind: "notFound" } : { kind: "failed" });
      }
    })();
    return () => { reads.current++; };
  }, [client, debateRef, problems]);

  async function next(shown: Shown) {
    if (shown.page.next === null || shown.more === "busy") return;
    const current = reads.current;
    setState({ ...shown, more: "busy" });
    try {
      const page = await client.readCalls(debateRef, { after: shown.page.next, problems });
      if (current === reads.current) setState((before) => before.kind === "shown" ? { kind: "shown", page, rows: [...before.rows, ...page.rows], more: "idle" } : before);
    } catch {
      // What was read stays; the line under the table says the next calls could not be read.
      if (current === reads.current) setState((before) => before.kind === "shown" ? { ...before, more: "failed" } : before);
    }
  }
  function only(value: boolean) {
    read(null);
    setProblems(value);
  }

  const time = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });
  const count = (value: number) => formatCount(locale, value);
  const controls = <Chk label={t(catalog, `${K}.onlyProblems`)} checked={problems} disabled={state.kind === "busy"} data-ai-calls-only=""
    onChange={(event) => only(event.target.checked)}/>;

  if (state.kind !== "shown") {
    return <div className="stack g12" data-ai-calls={debateRef} aria-busy={state.kind === "busy"}>
      {controls}
      <div role="status" data-ai-calls-said>
        {state.kind === "busy" ? <p className="sm t2">{t(catalog, `${K}.busy`)}</p> : null}
        {state.kind === "notFound" ? <Failed>{t(catalog, `${K}.notFound`)}</Failed> : null}
        {state.kind === "failed" ? <Failed>{t(catalog, `${K}.failed`)}</Failed> : null}
      </div>
    </div>;
  }

  const { page, rows } = state;
  const total = page.only_problems ? page.problems : page.calls;
  const partial = rows.length < total;
  // The debate's own run first, then its digs in the order they were asked, numbered from one.
  const parts = new Map(page.runs.map((run, at) => [run.run_id, at === 0 && run.run_id === page.root_run_id ? t(catalog, `${K}.part.debate`)
    : t(catalog, run.public_dig ? `${K}.part.publicDig` : `${K}.part.dig`, { number: count(at) })]));
  const models = [...new Set(rows.map((row) => row.model))].sort();
  const steps = [...new Map(rows.map((row) => [row.step, stepName(row)])).entries()].sort((left, right) => left[1].localeCompare(right[1]));
  const listed = rows.filter((row) => (filters.step === "" || row.step === filters.step) && (filters.model === "" || row.model === filters.model));
  const sentAs = (row: AiCallRow) => {
    const ways = [row.second_send ? t(catalog, `${K}.sent.secondSend`) : null, row.backup ? t(catalog, `${K}.sent.backup`) : null,
      row.repair ? t(catalog, `${K}.sent.repair`) : null].filter((way): way is string => way !== null);
    return ways.length === 0 ? NOTHING : ways.join(", ");
  };
  const ended = (row: AiCallRow) => row.kind === null ? t(catalog, `${K}.outcome.${row.outcome}`)
    : `${t(catalog, `${K}.outcome.${row.outcome}`)} · ${t(catalog, `staff.aiProblems.kind.${row.kind}`)}`;
  const tokens = (row: AiCallRow) => [row.input_tokens, row.output_tokens, row.thinking_tokens, row.cached_tokens]
    .map((value) => value === null ? NOTHING : count(value)).join(" / ");
  // Beside the tokens read from the vendor's prompt cache, the ones the call wrote to it (0238): a call that writes on every send
  // and never reads its cache back shows here.
  const written = (row: AiCallRow) => row.cache_write_tokens === null ? NOTHING : count(row.cache_write_tokens);
  /** A "Charged" cell, or nothing: a member the Owner allowed to read AI work is sent no charge, and their table has no such column. */
  const charged = (cell: ReactNode): ReactNode[] => page.money ? [cell] : [];
  const head = [t(catalog, `${K}.col.time`), t(catalog, `${K}.col.part`), t(catalog, `${K}.col.step`), t(catalog, `${K}.col.model`), t(catalog, `${K}.col.level`),
    t(catalog, `${K}.col.ended`), t(catalog, `${K}.col.sent`), t(catalog, `${K}.col.tokens`), t(catalog, `${K}.col.cacheWrites`), t(catalog, `${K}.col.limit`),
    ...charged(t(catalog, `${K}.col.charged`)), t(catalog, `${K}.col.more`)];

  return <div className="stack g12" data-ai-calls={debateRef}>
    <div className="row g16" data-ai-calls-filters>
      {controls}
      <Select label={t(catalog, `${K}.filterStep`)} id={`ai-calls-step-${debateRef}`} value={filters.step} onChange={(event) => setFilters({ ...filters, step: event.target.value })}>
        <option value="">{t(catalog, `${K}.all`)}</option>
        {steps.map(([step, name]) => <option key={step} value={step}>{name}</option>)}
      </Select>
      <Select label={t(catalog, `${K}.filterModel`)} id={`ai-calls-model-${debateRef}`} value={filters.model} onChange={(event) => setFilters({ ...filters, model: event.target.value })}>
        <option value="">{t(catalog, `${K}.all`)}</option>
        {models.map((model) => <option key={model} value={model}>{model}</option>)}
      </Select>
    </div>
    <p className="sm t2" data-ai-calls-count>{t(catalog, page.only_problems ? `${K}.shownProblems` : `${K}.shown`, { shown: count(rows.length), total: count(total) })}
      {partial ? ` ${t(catalog, `${K}.partial`)}` : ""}</p>
    {siteLine && page.money && page.site !== undefined && page.site.charges > 0 ? <p className="sm" data-ai-calls-site>{t(catalog, `${K}.site`, {
      count: count(page.site.charges), cost: formatCost(locale, page.site.charge_micros) })}</p> : null}
    {total === 0 ? <None data-ai-calls-none="">{t(catalog, page.only_problems ? `${K}.noProblems` : `${K}.none`)}</None>
      : listed.length === 0 ? <None data-ai-calls-none="">{t(catalog, `${K}.noMatch`)}</None>
        : <div className="tblWrap sf-audit"><table className="tbl" data-ai-calls-rows>
          <thead><tr>{head.map((cell, at) => <th scope="col" key={at}>{cell}</th>)}</tr></thead>
          <tbody>{listed.map((row) => <tr key={row.sequence} data-ai-calls-row={row.sequence}>{[
            page.reading && readableRow(row)
              ? <div key="time" className="stack g4">{time(row.started_at)}<Btn cls="out sm" data-ai-calls-read-open={row.reply_ref ?? ""}
                onClick={() => read(row)}>{t(catalog, "staff.aiProblems.read.button")}</Btn></div>
              : time(row.started_at),
            <span key="part">{parts.get(row.run_id) ?? t(catalog, `${K}.part.other`)}{row.run_id === page.root_run_id ? null
              : <>{" · "}<span className="sf-id">{shortId(row.run_id)}</span></>}</span>,
            <StepName key="step" name={row.name} words={row.words} code={row.step}/>, row.model, row.level ?? NOTHING,
            ended(row), sentAs(row), tokens(row), written(row), row.limit === null ? NOTHING : count(row.limit),
            ...charged(row.charge_micros === null ? NOTHING : formatCost(locale, row.charge_micros)),
            <details key="more" data-ai-calls-ids><summary className="sm">{t(catalog, "staff.aiProblems.latest.more")}</summary>
              {row.site === null ? null : <p className="sm t2 sf-id">{t(catalog, "staff.aiProblems.latest.site", { site: row.site })}</p>}
              <p className="sm t2 sf-id">{row.reply_ref === null ? t(catalog, "staff.aiProblems.latest.noReply") : t(catalog, "staff.aiProblems.latest.reply", { id: row.reply_ref })}</p>
            </details>
          ].map((cell, at) => <td key={at} className={at >= TOKENS_AT && at < head.length - 1 ? "num" : undefined}>{cell}</td>)}</tr>)}</tbody>
        </table></div>}
    {page.next === null ? null
      : <div className="row"><Btn cls="out" disabled={state.more === "busy"} data-ai-calls-next="" onClick={() => { void next(state); }}>
        {t(catalog, `${K}.next`, { count: count(Math.min(AI_CALLS_PAGE_ROWS, total - rows.length)) })}</Btn></div>}
    <div role="status" data-ai-calls-more-said>{state.more === "failed" ? <Failed>{t(catalog, `${K}.nextFailed`)}</Failed> : null}</div>
    {shownReading === null ? null
      : <ReadReplyPanel key={shownReading.reply_ref ?? ""} row={shownReading} client={client} catalog={catalog} locale={locale} onClose={() => read(null)}/>}
  </div>;
}
