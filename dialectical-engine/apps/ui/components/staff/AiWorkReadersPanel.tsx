"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, type AiWorkReadersPage } from "@debateai/contract";
import { createAiWorkReadersClient, type AiWorkReadersClient } from "../../lib/aiWorkReadersApi.js";
import { holdsNoStaffSession } from "../../lib/contractClient.js";
import { countRead } from "./staffReads.js";
import { focusIsLost, isFocusParked } from "../../lib/focusGuard.js";
import { formatDate, t, type MessageCatalog } from "../../lib/i18n/translate.js";
import type { LocaleCode } from "../../lib/i18n/locales.js";
import staffEnglish from "../../messages/en/staff.json";
import { AskBox, Outcome, Plain, Tray } from "./StaffParts";

const K = "staff.aiWorkReaders";
type Member = AiWorkReadersPage["members"][number];
/** The one change waiting for the key. */
type Pending = Readonly<{ kind: "give" | "takeBack"; member: Member }>;
type Message = Readonly<{ key: string; good: boolean }>;
/** The API's refusals by name, each with its own plain sentence. Anything else is the general one. */
const REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  AI_WORK_READER_ALREADY: `${K}.already`,
  AI_WORK_READER_NOT_GIVEN: `${K}.notGiven`,
  AI_WORK_READER_NOT_A_MEMBER: `${K}.notAMember`,
  STAFF_ALERT_UNAVAILABLE: `${K}.locked`
});
function failureKey(failure: unknown): string {
  if (failure instanceof Error && failure.message.startsWith("STAFF_WEBAUTHN_")) return `${K}.nothingChanged`;
  if (failure instanceof ContractHttpError && failure.serverCode !== null) return REFUSALS[failure.serverCode] ?? `${K}.failed`;
  return `${K}.failed`;
}
const rowName = (staffId: string) => `ai-work-reader-${staffId}`;

/**
 * Who may read AI work (migration 0235): the Owner's list of the other active team members, each with whether they may open the
 * AIs' replies on the AI problems tab, and since when. Allow and Take back each need the Owner's key, bound to that change and that
 * member. The server is the only judge of who the Owner is: any failed read renders nothing at all, so everyone else sees no hint
 * that this panel exists.
 */
export function AiWorkReadersPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: AiWorkReadersClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createAiWorkReadersClient(), [client]);
  const [page, setPage] = useState<AiWorkReadersPage | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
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
    let value: AiWorkReadersPage;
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
    // Before the team sign-in this browser holds no team cookie, and the read could only be refused.
    if (!holdsNoStaffSession()) void load();
    return () => {
      reads.current++;
      authority.current++;
      window.removeEventListener("debateai:staff-authority-changed", authorityChanged);
      api.cancel();
    };
  }, [api]);

  // As on the other Team page panels: Confirm takes the focus when a confirmation opens, and Cancel gives it back to where the
  // Owner asked from.
  const confirmButton = useRef<HTMLButtonElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  const backToAsker = useRef(false);
  useEffect(() => { if (pending !== null) confirmButton.current?.focus(); }, [pending]);
  useEffect(() => {
    if (!backToAsker.current || pending !== null || busy) return;
    backToAsker.current = false;
    const back = asker.current;
    if (back?.isConnected && !back.matches(":disabled") && focusIsLost()) back.focus();
  });

  if (page === null) return null;
  function ask(change: Pending) {
    if (busy) return;
    const focused = document.activeElement;
    asker.current = focused instanceof HTMLElement && focused !== document.body && !isFocusParked(focused) ? focused : null;
    setMessage(null);
    setPending(change);
  }
  async function go(change: Pending) {
    if (busy) return;
    const epoch = authority.current;
    setBusy(true);
    setMessage(null);
    try {
      if (change.kind === "give") await api.give(change.member.staff_id);
      else await api.takeBack(change.member.staff_id);
      if (authority.current !== epoch) return;
      setPending(null);
      setMessage({ key: change.kind === "give" ? `${K}.given` : `${K}.takenBack`, good: true });
      await load();
    } catch (failure) {
      if (authority.current !== epoch) return;
      const key = failureKey(failure);
      setPending(null);
      setMessage({ key, good: false });
      // A cancelled key changed nothing. Every other failure may mean the list is out of date, or the authority is gone.
      if (key !== `${K}.nothingChanged`) await load();
    } finally {
      if (authority.current === epoch) setBusy(false);
    }
  }
  const line = (change: Pending) => t(catalog, change.kind === "give" ? `${K}.confirmGive` : `${K}.confirmTakeBack`, { name: change.member.pseudonym });

  return <Tray id="ai-work-readers" icon="user" title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} busy={busy} attrs={{ "data-ai-work-readers": "" }}>
    <div className="panel stack g16">
      {page.members.length === 0 ? <p className="t2" data-ai-work-readers-empty>{t(catalog, `${K}.empty`)}</p> : <ul className="rows" data-ai-work-readers-list>
        {page.members.map((member) => <li className="sf-line" key={member.staff_id} data-ai-work-reader={member.staff_id}>
          <div className="stack g4"><p className="b sf-id" id={rowName(member.staff_id)}>{member.pseudonym}</p>
            <p className="sm t2">{member.since === null ? t(catalog, `${K}.mayNot`)
              : t(catalog, `${K}.may`, { date: formatDate(locale, member.since, { dateStyle: "medium" }) })}</p></div>
          <Plain cls="out sm" disabled={busy} aria-describedby={rowName(member.staff_id)}
            onClick={() => ask({ kind: member.since === null ? "give" : "takeBack", member })}>
            {member.since === null ? t(catalog, `${K}.give`) : t(catalog, `${K}.takeBack`)}
          </Plain>
          {pending !== null && pending.member.staff_id === member.staff_id
            ? <div className="sf-wide"><AskBox attrs={{ "data-ai-work-readers-confirm": pending.kind }} line={line(pending)} keyLine={t(catalog, `${K}.key`)}
              confirm={t(catalog, `${K}.confirm`)} cancel={t(catalog, `${K}.cancel`)} confirmRef={confirmButton} confirmDisabled={busy} cancelDisabled={busy}
              onConfirm={() => { void go(pending); }} onCancel={() => { backToAsker.current = true; setPending(null); }}/></div>
            : null}
        </li>)}
      </ul>}
      {message !== null ? <Outcome good={message.good} text={t(catalog, message.key)}/> : null}
    </div>
  </Tray>;
}
