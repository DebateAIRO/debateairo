"use client";
import { Fragment, useEffect, useMemo, useRef, useState, type JSX, type MouseEvent, type ReactNode } from "react";
import { ContractHttpError, RIGHT_NOW_LIMITS, type RightNowPage, type RightNowStatus } from "@debateai/contract";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import { startOnScreenRefresh } from "../../lib/onScreenRefresh.js";
import { gapsOf, hintsOf, isUncounted, isUnused, lineRows, marksOf, verdictOf, type Verdict } from "../../lib/rightNow.js";
import { createRightNowClient, type RightNowClient } from "../../lib/rightNowApi.js";
import staffEnglish from "../../messages/en/staff.json";
import { Failed, Tray, withSlot } from "./StaffParts";
import { CompanyChart, LineChart } from "./RightNowCharts";
import { RIGHT_NOW as K, rightNowWords, type Named, type RightNowWords } from "./rightNowWords";

/** How often the tab reads again while it is on screen. */
export const RIGHT_NOW_EVERY_MS = 30_000;
/** With nobody at the page for this long the reads rest: the team session's own idle limit (onScreenRefresh.ts says why). */
export const RIGHT_NOW_REST_AFTER_MS = 15 * 60_000;

type Kind = "bad" | "warn" | "ok" | "none";
const ICONS: Readonly<Record<Kind, string>> = {
  bad: "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zM4.5 7h7v2h-7z",
  warn: "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm-1 3h2v3.6l2.4 2.4-1.4 1.4L7 8.4z",
  ok: "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zm-1 9.9L3.9 7.8l1.4-1.4L7 8.1l3.7-3.7 1.4 1.4z",
  none: "M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1zM4 7h2v2H4zm3 0h2v2H7zm3 0h2v2h-2z"
};
const ALERT = "M8 1.2 15.4 14H.6zM7.2 6v4h1.6V6zm0 5v1.6h1.6V11z";
const VERDICT_KIND: Readonly<Record<Verdict, Kind>> = { UNKNOWN: "none", BLOCKED: "bad", PARTLY: "warn", WAITING: "warn", WEAKER: "warn", WELL: "ok" };
const STATUS_KIND: Readonly<Record<RightNowStatus, Kind>> = { ANSWERING: "ok", NO_CALLS: "none", AT_LIMIT: "bad", TOO_SLOW: "warn", BUSY: "warn", FAILING: "bad", GATE_STOPPED: "bad", GATE_CLOSED: "bad", GATE_SILENT: "bad" };

/** A state in a word, with its own shape beside it: the colour is never the only sign. */
function StateTag({ kind, icon, children }: { kind: Kind; icon?: string; children: ReactNode }): JSX.Element {
  return <span className={`rn-tag ${kind}`}><svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={icon ?? ICONS[kind]}/></svg>{children}</span>;
}
/** A graph's numbers as a table, closed until asked for. */
function Numbers({ name, head, rows }: { name: string; head: readonly string[]; rows: readonly (readonly (string | number)[])[] }): JSX.Element {
  return <details className="rn-more" data-numbers="">
    <summary>{name}</summary>
    <div className="rn-tableWrap"><table className="rn-table" aria-label={name}>
      <thead><tr>{head.map((each) => <th key={each} scope="col">{each}</th>)}</tr></thead>
      <tbody>{rows.map((row) => <tr key={String(row[0])}>{row.map((cell, index) => index === 0 ? <th key={index} scope="row">{cell}</th> : <td key={index}>{cell}</td>)}</tr>)}</tbody>
    </table></div>
  </details>;
}

/** A link to the Gates tab, without leaving the page (a reload would ask for the key again); null where that tab is not listed. */
function GatesLink({ children, offered }: { children: ReactNode; offered: boolean }): JSX.Element {
  if (!offered) return <>{children}</>;
  const open = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const tab = document.getElementById("sf-tab-gates-tab");
    if (tab === null) return;
    event.preventDefault();
    tab.click();
    tab.focus();
  };
  return <a className="link" href="?tab=gates" onClick={open}>{children}</a>;
}

function Doing({ page, words, catalog, gatesTab }: { page: RightNowPage; words: RightNowWords; catalog: MessageCatalog; gatesTab: boolean }): JSX.Element {
  const verdict = verdictOf(page);
  const hints = hintsOf(page);
  return <section className="panel rn-stack" aria-labelledby="rn-do" data-right-now-do="">
    <h3 className="rn-h" id="rn-do">{words.say("do.title")}</h3>
    {verdict === "UNKNOWN" ? <p className="t2">{words.say("do.unknown")}</p> : verdict === "WELL" ? <p className="t2">{words.say("do.nothing")}</p> : null}
    {hints.length === 0 ? null : <ol className="rn-acts">
      {hints.map((hint) => {
        const { title, body, steps } = words.hint(page, hint);
        const aboutStop = hint.kind === "REOPEN_GATE" || hint.kind === "LOOK_AT_THE_STOP";
        return <li key={`${hint.kind}:${hint.company?.company ?? ""}`} data-hint={hint.kind}>
          <span className="rn-when">{words.say(`do.when.${hint.when}`)}</span>
          <h4 className="rn-act">{title}</h4>
          {body === "" ? null : <p className="sm t2">{body}</p>}
          {steps.length === 0 ? null : <details className="rn-more"><summary>{words.say("do.steps")}<span className="sr">: {title}</span></summary><ol className="rn-steps">{steps.map((step) => <li key={step}>{step}</li>)}</ol></details>}
          {aboutStop && gatesTab ? <p className="sm"><GatesLink offered>{words.say("do.gates")}</GatesLink></p> : null}
        </li>;
      })}
    </ol>}
    {page.gates_stopped === 0 && page.companies.length > 0 && verdict !== "UNKNOWN" ? <p className="sm t2" data-none-stopped="">
      {withSlot(catalog, `${K}.do.noneStopped`, "reopen", <GatesLink offered={gatesTab}>{words.say("do.noneStopped.reopen")}</GatesLink>)}</p> : null}
  </section>;
}

/**
 * The team session ended while the tab was open. The access card beside it does not know that yet and has no button to verify
 * the key with, so the link opens the Team page anew, which asks for the key and then shows this tab.
 */
function Ended({ words }: { words: RightNowWords }): JSX.Element {
  return <div className="stack g8"><p>{words.say("ended")}</p><p><a className="link" href="/admin/team?tab=right-now">{words.say("ended.again")}</a></p></div>;
}

/** The page itself, from one answer of the server. */
function Drawn({ page, words, catalog, gatesTab }: { page: RightNowPage; words: RightNowWords; catalog: MessageCatalog; gatesTab: boolean }): JSX.Element {
  const verdict = verdictOf(page);
  const marks = marksOf(page);
  const others = words.others(page);
  const early = page.companies[0]?.limit.early_percent ?? RIGHT_NOW_LIMITS.earlyPercent;
  const sentence = ({ key, company, vars }: Named): ReactNode => company === undefined ? words.say(key, vars) : withSlot(catalog, `${K}.${key}`, "company", <b>{company}</b>, vars);
  return <div className="rn-grid" data-right-now-verdict={verdict}>
    <section className="panel rn-stack rn-full" aria-labelledby="rn-verdict">
      {/* Only this state is announced when it changes: the counts below move too often to be read out each time. */}
      <div role="status"><StateTag kind={VERDICT_KIND[verdict]} {...(verdict === "BLOCKED" ? { icon: ALERT } : {})}>{words.say(`tag.${verdict}`)}</StateTag></div>
      <h3 className="rn-h rn-big" id="rn-verdict">{words.headline(page)}</h3>
      <p className="rn-why" data-right-now-why="">{words.why(page).map((each, index) => <Fragment key={`${each.key}:${each.company ?? String(index)}`}>{index === 0 ? null : " "}{sentence(each)}</Fragment>)}</p>
      {others === null ? null : <p className="sm t2" data-right-now-others="">{others}</p>}
      {verdict === "UNKNOWN" ? null : <dl className="rn-tiles">{words.tiles(page).map((tile) => <div key={tile.id} data-tile={tile.id}><dt>{tile.name}</dt><dd className="rn-v">{tile.value}</dd><dd className="rn-d">{tile.more}</dd></div>)}</dl>}
    </section>

    <Doing page={page} words={words} catalog={catalog} gatesTab={gatesTab}/>

    <section className="panel rn-stack" aria-labelledby="rn-line" data-right-now-line="">
      <h3 className="rn-h" id="rn-line">{words.say("line.title")}</h3>
      <p className="sm t2">{words.say("line.hint")}</p>
      <LineChart page={page} words={words}/>
      {marks.size === 0 ? null : <ul className="rn-legend" data-line-legend="">{[...marks].map(([change, number]) => <li key={number}><span className="rn-no-dot">{number}</span>{words.mark(page, change)}</li>)}</ul>}
      {gapsOf(page.line.points).map((gap) => <p className="sm t2" key={gap.from} data-line-gap-words="">{words.say("line.gap", { from: words.clock(gap.from), to: words.clock(gap.to) })}</p>)}
      <Numbers name={words.say("line.numbers")} head={[words.say("line.time"), words.say("line.waiting")]}
        rows={lineRows(page.line.points).map((point) => [words.clock(point.at), point.waiting ?? words.say("line.notCounted")])}/>
    </section>

    <section className="panel rn-stack rn-full" aria-labelledby="rn-who" data-right-now-who="">
      <h3 className="rn-h" id="rn-who">{words.say("who.title")}</h3>
      {page.companies.length === 0 ? <p className="t2">{words.say("who.empty")}</p> : <>
        <ul className="rn-legend"><li><i className="rn-key-yes"/>{words.say("who.answered")}</li><li><i className="rn-key-no"/>{words.say("who.notAnswered")}</li>{gapsOf(page.line.points).length === 0 ? null : <li><i className="rn-key-gap"/>{words.say("line.notCounted")}</li>}<li>{words.say("who.scale")}</li></ul>
        <ul className="rn-cos">{page.companies.map((company) => {
          const name = words.name(company.company);
          const says = words.companySays(page, company);
          const unused = isUnused(page, company);
          return <li className="rn-co" key={company.company} data-company={company.company} data-company-status={company.status}>
            <div className="rn-coT">
              <div className="rn-coN"><h4 className="rn-act">{name}</h4><StateTag kind={unused ? "none" : STATUS_KIND[company.status]}>{words.say(`status.${unused ? "UNUSED" : company.status}`)}</StateTag></div>
              {says === "" ? null : <p className="sm" data-company-says="">{says}</p>}
              <p className="sm t2" data-company-calls="">{words.companyCalls(company)}</p>
            </div>
            <CompanyChart page={page} company={company} words={words}/>
            <Numbers name={words.say("who.numbers", { company: name })} head={[words.say("who.from"), words.say("who.answered"), words.say("who.notAnswered")]}
              rows={company.bars.map((bar) => isUncounted(page, bar) ? [words.clock(bar.from), words.say("line.notCounted"), words.say("line.notCounted")] : [words.clock(bar.from), bar.answered, bar.not_answered])}/>
          </li>;
        })}</ul>
      </>}
    </section>

    {page.companies.length === 0 ? null : <section className="panel rn-stack" aria-labelledby="rn-limits" data-right-now-limits="">
      <h3 className="rn-h" id="rn-limits">{words.say("limits.title")}</h3>
      <p className="sm t2">{words.say("limits.hint", { percent: words.percent(early), time: words.clock(page.resets_at) })}</p>
      <ul className="rn-lims">{page.companies.map((company) => {
        const used = company.limit.used_percent;
        return <li key={company.company} data-limit={company.company}>
          <div className="rn-limT"><h4 className="rn-act">{words.name(company.company)}</h4><b>{used === null ? words.say("limits.notKnown") : words.percent(used)}</b></div>
          <div className="rn-bar" data-hot={used !== null && used >= company.limit.early_percent ? "" : undefined} aria-hidden="true">
            <span style={{ width: `${used ?? 0}%` }}/><i style={{ left: `${company.limit.early_percent}%` }}/></div>
          <p className="sm t2">{words.limitLine(page, company)}</p>
        </li>;
      })}</ul>
    </section>}

    <section className="panel rn-stack" aria-labelledby="rn-changes" data-right-now-changes="">
      <h3 className="rn-h" id="rn-changes">{words.say("changes.title")}</h3>
      {page.changes.length === 0 ? <p className="t2">{words.say("changes.empty")}</p> : <ol className="rn-log">{page.changes.map((change, index) => <li key={`${change.at}:${change.kind}:${String(index)}`} data-change={change.kind}>
        <time dateTime={change.at}>{words.clock(change.at)}</time><p>{marks.has(change) ? <span className="rn-no-dot">{marks.get(change)}</span> : null}{words.change(page, change)}</p>
      </li>)}</ol>}
    </section>
    <p className="sm t2 rn-full rn-foot">{words.say("foot")}</p>
  </div>;
}

/**
 * The Team page's "Right now" tab, for the whole team: what is wrong and since when, what to do about it, the waiting line and
 * each company's answers over the last hour, today's limits and what changed today. Counts, times and names of companies and
 * AIs only. It reads itself again every 30 seconds while it is on screen, and says what to do without doing it: nothing here
 * changes anything on the server. The server is the only judge of who may read: refused at the first read, the tab is not there
 * at all. A read the server could not finish keeps the last answer and says from when it is, since this is the page to look at
 * when something fails. A passing fault on the server can read as a refusal too, so a page that was already shown leaves only
 * when two reads in a row are refused.
 */
export function RightNowPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: RightNowClient; catalog?: MessageCatalog; locale?: LocaleCode }): JSX.Element | null {
  const api = useMemo(() => client ?? createRightNowClient(), [client]);
  const words = useMemo(() => rightNowWords(catalog, locale), [catalog, locale]);
  const [page, setPage] = useState<RightNowPage | null>(null);
  const [trouble, setTrouble] = useState<"FAILED" | "LOCKED" | "ENDED" | null>(null);
  const [resting, setResting] = useState(false);
  const [gatesTab, setGatesTab] = useState(false);
  const reads = useRef(0);
  const seen = useRef(false);
  const refusedLast = useRef(false);
  const box = useRef<HTMLDivElement>(null);
  async function load(): Promise<void> {
    const current = ++reads.current;
    try {
      const value = await api.read();
      if (current !== reads.current) return;
      seen.current = true;
      refusedLast.current = false;
      setPage(value);
      setTrouble(null);
    } catch (failure) {
      if (current !== reads.current) return;
      const locked = failure instanceof ContractHttpError && failure.serverCode === "STAFF_ALERT_UNAVAILABLE";
      const refused = failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500 && failure.status !== 429;
      const believed = refused && (!seen.current || refusedLast.current);
      refusedLast.current = refused;
      if (locked) { setPage(null); setTrouble("LOCKED"); }
      // A page that was being read and whose team session has ended says so; anyone else refused sees no tab.
      else if (believed) { setPage(null); setTrouble(failure.status === 401 && seen.current ? "ENDED" : null); }
      else setTrouble("FAILED");
    }
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; seen.current = false; refusedLast.current = false; setPage(null); setTrouble(null); } else void load();
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    if (!holdsNoStaffSession()) void load();
    return () => { reads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); api.cancel(); };
  }, [api]);

  const shown = page !== null || trouble !== null;
  const reading = shown && trouble !== "ENDED";
  useEffect(() => {
    if (!reading || box.current === null) return;
    setResting(false);
    return startOnScreenRefresh({ panel: box.current, read: load, everyMs: RIGHT_NOW_EVERY_MS, restAfterMs: RIGHT_NOW_REST_AFTER_MS, onRest: setResting });
  }, [api, reading]);
  // The Gates tab is the Owner's: its link is offered only to someone whose page lists that tab.
  useEffect(() => { setGatesTab((document.querySelector("[data-team-tab=gates]")?.childElementCount ?? 0) > 0); }, [page]);

  if (!shown) return null;
  const verdict = page === null ? null : verdictOf(page);
  const updates = resting ? words.say("resting") : words.say("updates");
  return <div ref={box} className="rn">
    <Tray id="right-now" icon={verdict === "BLOCKED" ? "warn" : "clock"} kind={verdict === "BLOCKED" ? "bad" : "tell"} title={words.say("title")} attrs={{ "data-right-now": "" }}
      hint={page === null || trouble === "ENDED" ? undefined : <><span data-as-of="">{words.asOf(page.as_of ?? page.read_at)}</span>{" "}<span data-updates="">{updates}</span></>}>
      <div role="status" className="sf-contents" data-right-now-said="">
        {trouble === null ? null : <div className="panel">{trouble === "LOCKED" ? <p>{words.say("locked")}</p> : trouble === "ENDED" ? <Ended words={words}/>
          : <Failed>{page === null ? words.say("failed") : words.say("failedKept", { time: words.clock(page.read_at) })}</Failed>}</div>}
      </div>
      {page === null ? null : <Drawn page={page} words={words} catalog={catalog} gatesTab={gatesTab}/>}
    </Tray>
  </div>;
}
