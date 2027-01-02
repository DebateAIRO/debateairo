"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, TEAM_ALARM_SPANS, type TeamAlarmsPage } from "@debateai/contract";
import { createTeamAlarmsClient, type TeamAlarmsClient } from "../../lib/teamAlarmsApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { Failed, None, Select, Tags, Tray } from "./StaffParts";
import { formatCount } from "./aiCostWords";

const K = "staff.teamAlarms";
/** The span the group opens on. */
const FIRST_SPAN = 7;
/** The most alarms the server lists at once. */
const LISTED_AT_MOST = 500;

/**
 * Team alarms (migration 0258), on the AI problems tab: each time one of our own checks let paid work go on in a softer way, as the
 * runner and the API kept it beside its journal line, for today or the last 7, 30 or 90 days, newest first: when, the alarm's name, the
 * debate it names, which process wrote it and its facts as codes and ids. Below them, the alarms past a day's cap, counted. A member the
 * Owner allowed to read AI work sees no amount of money. The server is the only judge of who may read: a refused first read renders
 * nothing; a later read the server could not finish keeps the last answer and says so.
 */
export function TeamAlarmsPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: TeamAlarmsClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createTeamAlarmsClient(), [client]);
  const [days, setDays] = useState<number>(FIRST_SPAN);
  const [page, setPage] = useState<TeamAlarmsPage | null>(null);
  const [failed, setFailed] = useState(false);
  const reads = useRef(0);
  const daysNow = useRef(days);
  async function load(span: number) {
    const current = ++reads.current;
    try {
      const value = await api.read(span);
      if (current === reads.current) { setPage(value); setFailed(false); }
    } catch (failure) {
      if (current !== reads.current) return;
      const serverFault = failure instanceof ContractHttpError && (failure.status === 0 || failure.status >= 500);
      if (!serverFault) setPage(null);
      setFailed(serverFault);
    }
  }
  useEffect(() => {
    const authorityChanged = (event: Event) => {
      const capabilities = (event as CustomEvent<{ capabilities: string[] }>).detail.capabilities;
      if (capabilities.length === 0) { reads.current++; setPage(null); setFailed(false); } else countRead(event, load(daysNow.current));
    };
    window.addEventListener("debateai:staff-authority-changed", authorityChanged);
    if (!holdsNoStaffSession()) void load(daysNow.current);
    return () => { reads.current++; window.removeEventListener("debateai:staff-authority-changed", authorityChanged); api.cancel(); };
  }, [api]);
  if (page === null) return null;

  function choose(span: number) {
    daysNow.current = span;
    setDays(span);
    void load(span);
  }
  const time = (at: string) => formatDate(locale, at, { dateStyle: "medium", timeStyle: "medium", timeZone: "UTC" });
  const day = (value: string) => formatDate(locale, `${value}T00:00:00Z`, { dateStyle: "medium", timeZone: "UTC" });
  const spanWords = (span: number) => span === 1 ? t(catalog, `${K}.daysToday`) : t(catalog, `${K}.daysOption`, { days: span });
  const factWords = (facts: Readonly<Record<string, string | number | boolean | null>>) =>
    Object.entries(facts).map(([name, value]) => `${name}: ${value === null ? "-" : String(value)}`);

  return <Tray id="team-alarms" icon="warn" kind="tell" title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} attrs={{ "data-team-alarms": "" }}>
    <div className="panel stack g16">
      <div className="row g16">
        <Select label={t(catalog, `${K}.days`)} id="team-alarms-days" value={String(days)} onChange={(event) => choose(Number(event.target.value))}>
          {TEAM_ALARM_SPANS.map((span) => <option key={span} value={span}>{spanWords(span)}</option>)}
        </Select>
      </div>
      <div role="status" data-team-alarms-said>{failed ? <Failed>{t(catalog, `${K}.failed`)}</Failed> : null}</div>
      {page.alarms.length === 0
        ? <None data-team-alarms-empty="">{days === 1 ? t(catalog, `${K}.emptyToday`) : t(catalog, `${K}.empty`, { days })}</None>
        : <ul className="rows" data-team-alarms-list>
          {page.alarms.map((alarm, at) => <li key={`${alarm.at}:${alarm.alarm}:${String(at)}`} className="stack g4" data-team-alarm={alarm.alarm}>
            <p className="b sf-id">{alarm.alarm}</p>
            <p className="sm t2"><time dateTime={alarm.at}>{time(alarm.at)}</time>{" · "}{t(catalog, `${K}.source.${alarm.source}`)}
              {alarm.run_id === null ? null : <>{" · "}<span className="sf-id">{t(catalog, `${K}.run`, { run: alarm.run_id })}</span></>}</p>
            {Object.keys(alarm.facts).length === 0 ? null : <Tags items={factWords(alarm.facts)}/>}
          </li>)}
        </ul>}
      {page.alarms.length >= LISTED_AT_MOST ? <p className="sm t2" data-team-alarms-more>{t(catalog, `${K}.more`, { count: formatCount(locale, LISTED_AT_MOST) })}</p> : null}
      {page.counted.length === 0 ? null : <ul className="rows" data-team-alarms-counted>
        {page.counted.map((counted) => <li key={`${counted.day}:${counted.alarm}`} data-team-alarm-counted={counted.alarm}>
          <p className="sm"><time dateTime={counted.day}>{day(counted.day)}</time>{" · "}
            {t(catalog, `${K}.counted`, { count: formatCount(locale, counted.count), alarm: counted.alarm })}</p>
        </li>)}
      </ul>}
    </div>
  </Tray>;
}
