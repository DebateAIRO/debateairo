"use client";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, type TeamAllowancePage } from "@debateai/contract";
import { createTeamAllowanceClient, type TeamAllowanceClient, type TeamAllowanceGift } from "../lib/teamAllowanceApi.js";
import { dollarsToMicros, formatDollars } from "../lib/teamLimitApi.js";
import { holdsNoStaffSession } from "../lib/contractClient.js";
import { countRead } from "./staff/staffReads.js";
import { formatDate, t, type MessageCatalog } from "../lib/i18n/translate.js";
import type { LocaleCode } from "../lib/i18n/locales.js";
import staffEnglish from "../messages/en/staff.json";
import { focusIsLost, isFocusParked } from "../lib/focusGuard.js";
import { AskBox, Btn, Failed, Field, Hd, LogPanel, LogRow, Outcome, Plain, Select, Tray } from "./staff/StaffParts";

type Member = TeamAllowancePage["members"][number];
type LogEntry = TeamAllowancePage["log"][number];
type Pending =
  | Readonly<{ kind: "give"; member: Member; gift: TeamAllowanceGift }>
  | Readonly<{ kind: "takeBack"; member: Member; grantId: string }>;
const DAY_MS = 86_400_000;
const staffName = (staffId: string) => `staff-${staffId.replaceAll("-", "")}`;

function failureKey(failure: unknown): string {
  if (failure instanceof Error && failure.message.startsWith("STAFF_WEBAUTHN_")) return "staff.teamAllowance.nothingChanged";
  if (failure instanceof ContractHttpError) {
    if (failure.status === 409 && failure.serverCode === "TEAM_ALLOWANCE_STALE") return "staff.teamAllowance.stale";
    if (failure.status === 409 && failure.serverCode === "TEAM_ALLOWANCE_EXISTS") return "staff.teamAllowance.exists";
    if (failure.status === 409 && failure.serverCode === "TEAM_ALLOWANCE_MEMBER_UNAVAILABLE") return "staff.teamAllowance.unavailable";
    if (failure.status === 422 && failure.serverCode === "TEAM_ALLOWANCE_INVALID") return "staff.teamAllowance.tooMuch";
    if (failure.status === 503 && failure.serverCode === "STAFF_ALERT_UNAVAILABLE") return "staff.teamAllowance.locked";
  }
  return "staff.teamAllowance.failed";
}

function logLine(entry: LogEntry, catalog: MessageCatalog, locale: string): string {
  const name = staffName(entry.subject_staff_id);
  const dollars = (micros: number | undefined) => formatDollars(locale, micros ?? 0);
  if (entry.kind === "GIVEN") return t(catalog, "staff.teamAllowance.log.given", { name, amount: dollars(entry.amount_micros), day: dollars(entry.day_micros), week: dollars(entry.week_micros) });
  if (entry.kind === "TAKEN_BACK") return t(catalog, "staff.teamAllowance.log.takenBack", { name });
  return t(catalog, `staff.teamAllowance.log.ended.${entry.cause ?? "STAFF_DISABLED"}`, { name });
}

/**
 * The Owner's allowances for team members (plan 2026-10-31-r22-owner-changes decision 32). The server is the only judge of who is the Owner: any
 * failed read renders nothing at all, so everyone else, the partner included, sees no hint that this panel exists.
 */
export function TeamAllowancePanel({ client, catalog = staffEnglish, locale = "en" }: { client?: TeamAllowanceClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createTeamAllowanceClient(), [client]);
  const [page, setPage] = useState<TeamAllowancePage | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<Readonly<{ key: string; good: boolean }> | null>(null);
  const [busy, setBusy] = useState(false);
  const [formGeneration, setFormGeneration] = useState(0);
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
    let value: TeamAllowancePage;
    try {
      value = await api.read();
    } catch {
      if (current === reads.current) hide();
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
    // Before the team sign-in this browser holds no team cookie, and the read could only be refused (401), which makes the
    // browser forget the site password. The panel loads when the team sign-in says so (debateai:staff-authority-changed).
    if (!holdsNoStaffSession()) void load();
    return () => {
      reads.current++;
      authority.current++;
      window.removeEventListener("debateai:staff-authority-changed", authorityChanged);
      api.cancel();
    };
  }, [api]);

  // Keyboard audit 2026-11-12: asking switches the form (or Take back) off under focus and opens the confirm away from
  // it: focus goes to Confirm. Cancel gives focus back to where the person asked from, once that is switched on again.
  // Where they asked from is read as they ask (`ask`), not here: by the time this effect runs a browser has already
  // taken focus from the switched-off control. Nothing focused then (a mouse press that focuses no button): no place is
  // kept, so Cancel never sends focus to the place of an earlier ask.
  const confirmButton = useRef<HTMLButtonElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  const backToAsker = useRef(false);
  function ask(change: Pending) {
    const focused = document.activeElement;
    asker.current = focused instanceof HTMLElement && focused !== document.body && !isFocusParked(focused) ? focused : null;
    setPending(change);
  }
  useEffect(() => {
    if (pending === null) return;
    // A confirmation opens only when the person has just asked for one, and the rest of the panel stays available
    // (design 60-staff.js), so Confirm takes the focus each time one opens.
    confirmButton.current?.focus();
  }, [pending]);
  useEffect(() => {
    if (!backToAsker.current || pending !== null || busy) return;
    backToAsker.current = false;
    const back = asker.current;
    if (back?.isConnected && !back.matches(":disabled") && focusIsLost()) back.focus();
  });

  if (page === null) return null;
  const { limits, members } = page;
  const dollars = (micros: number) => formatDollars(locale, micros);
  const maxDays = Math.floor(limits.maximum_lifetime_ms / DAY_MS);
  const nameOf = (member: Member) => member.is_owner ? t(catalog, "staff.teamAllowance.you", { name: member.pseudonym }) : member.pseudonym;

  async function go(change: Pending) {
    if (busy) return;
    const epoch = authority.current;
    setBusy(true);
    setMessage(null);
    try {
      if (change.kind === "give") await api.give(change.gift);
      else await api.takeBack(change.member.staff_id, change.grantId, change.member.revision);
      if (authority.current !== epoch) return;
      setPending(null);
      setFormGeneration(value => value + 1);
      setMessage({ key: "staff.teamAllowance.done", good: true });
      await load();
    } catch (failure) {
      if (authority.current !== epoch) return;
      const key = failureKey(failure);
      setPending(null);
      setMessage({ key, good: false });
      // A cancelled passkey changed nothing here or anywhere. Every other failure may mean the page is out of date, or the authority is gone.
      if (key !== "staff.teamAllowance.nothingChanged") await load();
    } finally {
      if (authority.current === epoch) setBusy(false);
    }
  }
  function refuse(key: string) {
    setPending(null);
    setMessage({ key, good: false });
  }
  function askGive(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const member = members.find(row => row.staff_id === String(data.get("person") ?? ""));
    if (member === undefined) return refuse("staff.teamAllowance.chooseFirst");
    const amountMicros = dollarsToMicros(String(data.get("amount") ?? "")), dayMicros = dollarsToMicros(String(data.get("day") ?? "")), weekMicros = dollarsToMicros(String(data.get("week") ?? ""));
    if (amountMicros === null || dayMicros === null || weekMicros === null || amountMicros === 0 || dayMicros === 0 || weekMicros === 0) return refuse("staff.teamAllowance.invalidAmount");
    if (dayMicros > weekMicros || weekMicros > amountMicros) return refuse("staff.teamAllowance.outOfOrder");
    if (amountMicros > limits.maximum_grant_micros || dayMicros > limits.maximum_day_micros || weekMicros > limits.maximum_week_micros) return refuse("staff.teamAllowance.tooMuch");
    const days = Number(String(data.get("days") ?? "").trim());
    if (!Number.isInteger(days) || days < 1 || days > maxDays) return refuse("staff.teamAllowance.invalidDays");
    setMessage(null);
    ask({ kind: "give", member, gift: { staffId: member.staff_id, revision: member.revision, amountMicros, dayMicros, weekMicros, days } });
  }
  function pendingLine(change: Pending): string {
    if (change.kind === "takeBack") return t(catalog, "staff.teamAllowance.confirmTakeBack", { name: nameOf(change.member) });
    const { gift } = change;
    return t(catalog, "staff.teamAllowance.confirmGive", { name: nameOf(change.member), amount: dollars(gift.amountMicros), day: dollars(gift.dayMicros), week: dollars(gift.weekMicros), days: String(gift.days) });
  }
  // Design 60-staff.js (StaffTeam, StaffTeamDebate): the other controls stay available while a confirmation waits; a
  // new action replaces the waiting one (nothing is written until the security key confirms). Only a request in flight
  // locks the panel.
  const locked = busy;
  const withoutOne = members.filter(member => member.allowance === null);

  const confirmBox = (change: Pending) => <AskBox attrs={{ "data-team-allowance-confirm": change.kind }} line={pendingLine(change)} keyLine={t(catalog, "staff.teamAllowance.passkey")}
    confirm={t(catalog, "staff.teamAllowance.confirm")} cancel={t(catalog, "staff.teamAllowance.cancel")} confirmRef={confirmButton} confirmDisabled={busy} cancelDisabled={busy}
    onConfirm={() => { void go(change); }} onCancel={() => { backToAsker.current = true; setPending(null); }}/>;

  return <Tray id="quotas" icon="user" title={t(catalog, "staff.teamAllowance.title")} hint={t(catalog, "staff.teamAllowance.hint")} busy={busy} attrs={{ "data-team-allowance-panel": "" }}>
    <div className="grid2">
      <div className="sf-pile">
        <div className="panel"><ul className="rows" data-team-allowance-members>
          {members.map(member => <li className="sf-line col" key={member.staff_id} data-team-allowance-member={member.staff_id}>
            <div className="stack g4"><p className="b sf-id">{nameOf(member)}</p>
              <p className="sm t2">{member.allowance === null ? t(catalog, "staff.teamAllowance.none") : t(catalog, "staff.teamAllowance.line", { spent: dollars(member.allowance.spent_micros), amount: dollars(member.allowance.amount_micros),
                day: dollars(member.allowance.day_micros), week: dollars(member.allowance.week_micros), ends: formatDate(locale, member.allowance.expires_at, { dateStyle: "medium" }) })}</p></div>
            {member.allowance !== null ? <Plain cls="out sm" disabled={locked} onClick={() => { setMessage(null); ask({ kind: "takeBack", member, grantId: member.allowance!.grant_id }); }}>{t(catalog, "staff.teamAllowance.takeBack")}</Plain> : null}
            {pending?.kind === "takeBack" && pending.member.staff_id === member.staff_id ? confirmBox(pending) : null}
          </li>)}
        </ul></div>
        <LogPanel title={t(catalog, "staff.teamAllowance.log.title")} empty={t(catalog, "staff.teamAllowance.log.empty")} attrs={{ "data-team-allowance-log": "" }}>
          {page.log.map((entry, index) => <LogRow key={`${entry.at}-${entry.kind}-${index}`} what={logLine(entry, catalog, locale)} at={entry.at}
            when={formatDate(locale, entry.at, { dateStyle: "medium", timeStyle: "short" })}
            who={entry.actor_staff_id === null ? t(catalog, "staff.teamAllowance.log.automatic") : t(catalog, "staff.teamAllowance.log.by", { name: staffName(entry.actor_staff_id) })}>
            {entry.notice === "WAITING" ? <p className="sm t2">{t(catalog, "staff.teamAllowance.notice.WAITING")}</p> : null}
            {entry.notice === "FAILED" ? <Failed>{t(catalog, "staff.teamAllowance.notice.FAILED")}</Failed> : null}
          </LogRow>)}
        </LogPanel>
      </div>
      <div className="panel stack g16">
        <Hd icon="plus"><div className="stack g4"><h3 className="sf-h">{t(catalog, "staff.teamAllowance.give")}</h3>
          {withoutOne.length > 0 ? <p className="sm t2" data-team-allowance-most>{t(catalog, "staff.teamAllowance.most", { amount: dollars(limits.maximum_grant_micros), day: dollars(limits.maximum_day_micros), week: dollars(limits.maximum_week_micros), days: String(maxDays) })}</p> : null}</div></Hd>
        {withoutOne.length === 0 ? <p className="t2">{t(catalog, "staff.teamAllowance.nobody")}</p>
          : <form className="sf-contents" data-team-allowance-form key={`give-${formGeneration}`} onSubmit={askGive}><fieldset className="sf-fs stack g16" disabled={locked}>
            <Select id="team-allowance-person" name="person" required defaultValue="" label={t(catalog, "staff.teamAllowance.person")}>
              <option value="" disabled>{t(catalog, "staff.teamAllowance.choose")}</option>
              {withoutOne.map(member => <option key={member.staff_id} value={member.staff_id}>{nameOf(member)}</option>)}
            </Select>
            <Field id="team-allowance-amount" name="amount" inputMode="decimal" autoComplete="off" required maxLength={20} label={t(catalog, "staff.teamAllowance.amount")}/>
            <Field id="team-allowance-day" name="day" inputMode="decimal" autoComplete="off" required maxLength={20} label={t(catalog, "staff.teamAllowance.day")}/>
            <Field id="team-allowance-week" name="week" inputMode="decimal" autoComplete="off" required maxLength={20} label={t(catalog, "staff.teamAllowance.week")}/>
            <Field id="team-allowance-days" name="days" inputMode="numeric" autoComplete="off" required maxLength={3} defaultValue={String(maxDays)} label={t(catalog, "staff.teamAllowance.days")}/>
            <Btn type="submit" cls="out" disabled={locked}>{t(catalog, "staff.teamAllowance.give")}</Btn>
          </fieldset></form>}
        {message !== null ? <Outcome good={message.good} text={t(catalog, message.key)}/> : null}
        {pending !== null && pending.kind === "give" ? confirmBox(pending) : null}
      </div>
    </div>
  </Tray>;
}
