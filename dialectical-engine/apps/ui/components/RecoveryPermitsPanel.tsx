"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ContractHttpError, type RecoveryPermitsPage } from "@debateai/contract";
import { createRecoveryPermitsClient, type RecoveryPermitRequest, type RecoveryPermitsClient } from "../lib/recoveryPermitsApi.js";
import { holdsNoStaffSession } from "../lib/contractClient.js";
import { countRead } from "./staff/staffReads.js";
import { formatDate, t, type MessageCatalog } from "../lib/i18n/translate.js";
import type { LocaleCode } from "../lib/i18n/locales.js";
import staffEnglish from "../messages/en/staff.json";
import { focusIsLost, isFocusParked } from "../lib/focusGuard.js";
import { AskBox, Hd, None, Outcome, Plain, Tray } from "./staff/StaffParts";
import { cx, Note } from "@/components/ui/kit";

/** The one decision waiting for the key. "stop" is the refusal of a request already approved. */
type Pending = Readonly<{ kind: "approve" | "refuse" | "stop"; request: RecoveryPermitRequest }>;
type Message = Readonly<{ key: string; good: boolean }>;

const K = "staff.recoveryPermits";
/** The API's refusals by name, each with its own plain sentence. Anything else is the general one. */
const REFUSALS: Readonly<Record<string, string>> = Object.freeze({
  RECOVERY_PERMITS_STALE: `${K}.stale`,
  RECOVERY_PERMIT_NOT_ALLOWED: `${K}.notAllowed`,
  RECOVERY_PERMITS_DAILY_CAP: `${K}.dailyCap`,
  STAFF_ALERT_UNAVAILABLE: `${K}.locked`
});

function failureKey(failure: unknown): string {
  if (failure instanceof Error && failure.message.startsWith("STAFF_WEBAUTHN_")) return `${K}.nothingChanged`;
  if (failure instanceof ContractHttpError && failure.serverCode !== null) return REFUSALS[failure.serverCode] ?? `${K}.failed`;
  return `${K}.failed`;
}
const rowName = (ref: string) => `recovery-permit-${ref}`;

/**
 * Requests to get back into an account (migration 0188): a person who lost every sign-in method and has no saved code
 * proved the mailbox and the password, and the Owner decides. The server is the only judge of who the Owner is: any failed
 * read (a 404 included, where the server does not offer this) renders nothing at all. Each request shows only what the
 * server sent, the address already shortened there; nothing is masked or worked out here.
 */
export function RecoveryPermitsPanel({ client, catalog = staffEnglish, locale = "en" }: { client?: RecoveryPermitsClient; catalog?: MessageCatalog; locale?: LocaleCode }) {
  const api = useMemo(() => client ?? createRecoveryPermitsClient(), [client]);
  const [page, setPage] = useState<RecoveryPermitsPage | null>(null);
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
    let value: RecoveryPermitsPage;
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

  // As on the other Team page panels: asking switches the buttons off under focus and opens the confirm away from them, so
  // focus goes to Confirm, and Cancel gives focus back to the button the Owner pressed, read the moment they pressed it.
  const confirmButton = useRef<HTMLButtonElement>(null);
  const asker = useRef<HTMLElement | null>(null);
  const backToAsker = useRef(false);
  const focusedNow = (): HTMLElement | null => {
    const focused = document.activeElement;
    return focused instanceof HTMLElement && focused !== document.body && !isFocusParked(focused) ? focused : null;
  };
  useEffect(() => {
    if (pending === null) return;
    if (focusIsLost() || document.activeElement?.matches(":disabled")) confirmButton.current?.focus();
  }, [pending]);
  useEffect(() => {
    if (!backToAsker.current || pending !== null || busy) return;
    backToAsker.current = false;
    const back = asker.current;
    if (back?.isConnected && !back.matches(":disabled") && focusIsLost()) back.focus();
  });

  if (page === null) return null;
  const capReached = page.approved_today >= page.daily_cap;

  function ask(kind: Pending["kind"], request: RecoveryPermitRequest) {
    if (busy || pending !== null) return;
    asker.current = focusedNow();
    setMessage(null);
    setPending({ kind, request });
  }
  async function go(change: Pending) {
    if (busy) return;
    const epoch = authority.current;
    setBusy(true);
    setMessage(null);
    try {
      if (change.kind === "approve") await api.approve(change.request.ref, change.request.revision);
      else await api.refuse(change.request.ref, change.request.revision);
      if (authority.current !== epoch) return;
      setPending(null);
      setMessage({ key: change.kind === "approve" ? `${K}.approved` : change.kind === "refuse" ? `${K}.refused` : `${K}.stopped`, good: true });
      await load();
    } catch (failure) {
      if (authority.current !== epoch) return;
      const key = failureKey(failure);
      setPending(null);
      setMessage({ key, good: false });
      // A cancelled key changed nothing here or anywhere. Every other failure may mean the list is out of date, or the authority is gone.
      if (key !== `${K}.nothingChanged`) await load();
    } finally {
      if (authority.current === epoch) setBusy(false);
    }
  }
  function cancel() {
    backToAsker.current = true;
    setPending(null);
  }

  const date = (value: string) => formatDate(locale, value, { dateStyle: "medium", timeStyle: "short" });
  const shown = (masked: string | null) => masked ?? t(catalog, `${K}.unreadable`);
  const yesNo = (value: boolean | null) => t(catalog, value === null ? `${K}.unknown` : value ? `${K}.yes` : `${K}.no`);
  /** Why Approve is off for this request, or null when it is on. The server refuses the same cases on its own. */
  const blocked = (request: RecoveryPermitRequest): string | null => request.security_hold ? t(catalog, `${K}.blockedHold`)
    : request.risk_mark ? t(catalog, `${K}.blockedRisk`)
      : capReached ? t(catalog, `${K}.blockedCap`, { cap: String(page.daily_cap) }) : null;
  const pendingLine = (change: Pending) => t(catalog, change.kind === "approve" ? `${K}.confirmApprove` : change.kind === "refuse" ? `${K}.confirmRefuse` : `${K}.confirmStop`,
    { address: shown(change.request.masked_address) });
  const locked = busy || pending !== null;
  const asks = page.requests.filter(request => request.stage === "REQUESTED");
  const approved = page.requests.filter(request => request.stage !== "REQUESTED");
  const fact = (label: string, value: string) => <div><dt>{t(catalog, label)}</dt><dd>{value}</dd></div>;

  const confirmBox = (change: Pending) => <AskBox attrs={{ "data-recovery-permits-confirm": change.kind }} line={pendingLine(change)} keyLine={t(catalog, `${K}.key`)}
    confirm={t(catalog, `${K}.confirm`)} cancel={t(catalog, `${K}.cancel`)} confirmRef={confirmButton} confirmDisabled={busy} cancelDisabled={busy}
    onConfirm={() => { void go(change); }} onCancel={cancel}/>;
  const waitingHere = (kind: Pending["kind"] | null, request: RecoveryPermitRequest) => pending !== null && pending.request.ref === request.ref && (kind === null || pending.kind === kind);

  /* The group is orange while someone is asking; each request is a panel with all twelve facts the Owner judges by, the
     first one lit. Approve and Refuse decide, so they stay still; the reason Approve is off is written above them. */
  return <Tray id="recovery" icon="help" kind={asks.length > 0 ? "ask" : ""} count={asks.length} title={t(catalog, `${K}.title`)} hint={t(catalog, `${K}.hint`)} busy={busy} attrs={{ "data-recovery-permits-panel": "" }}
    fact={<span data-recovery-permits-used>{t(catalog, `${K}.used`, { count: String(page.approved_today), cap: String(page.daily_cap) })}</span>}>
    {asks.length === 0 ? <None data-recovery-permits-empty="">{t(catalog, `${K}.empty`)}</None> : <div className="sf-contents" data-recovery-permits-list>
      {asks.map((request, index) => {
        const reason = blocked(request);
        return <div className={cx("panel stack g16", index === 0 && "lit crest")} key={request.ref} data-recovery-permit={request.ref}>
          <Hd icon="user" kind="ask"><h3 className="sf-h" id={rowName(request.ref)}>{shown(request.masked_address)}</h3></Hd>
          <dl className="sf-facts">
            {fact(`${K}.asked`, date(request.requested_at))}
            {fact(`${K}.endsBy`, date(request.request_expires_at))}
            {fact(`${K}.created`, formatDate(locale, request.account_created_at, { dateStyle: "medium" }))}
            {fact(`${K}.lastSignIn`, request.last_sign_in_at === null ? t(catalog, `${K}.never`) : date(request.last_sign_in_at))}
            {fact(`${K}.proofs`, t(catalog, `${K}.proofsValue`))}
            {fact(`${K}.passkeys`, String(request.passkeys))}
            {fact(`${K}.app`, yesNo(request.authenticator_app))}
            {fact(`${K}.codesLeft`, yesNo(request.saved_codes_left))}
            {fact(`${K}.hold`, yesNo(request.security_hold))}
            {fact(`${K}.risk`, yesNo(request.risk_mark))}
            {fact(`${K}.paid`, yesNo(request.ever_paid))}
            {fact(`${K}.earlier`, String(request.earlier_requests))}
          </dl>
          <hr className="hr"/>
          {reason === null ? null : <div id={`${rowName(request.ref)}-blocked`} data-recovery-permit-blocked><Note kind="tell" icon="lock">{reason}</Note></div>}
          <div className="row g8">
            <Plain cls="sm" disabled={locked || reason !== null}
              aria-describedby={[rowName(request.ref), reason === null ? null : `${rowName(request.ref)}-blocked`].filter(Boolean).join(" ")}
              onClick={() => ask("approve", request)}>{t(catalog, `${K}.approve`)}</Plain>
            <Plain cls="out sm" disabled={locked} aria-describedby={rowName(request.ref)} onClick={() => ask("refuse", request)}>{t(catalog, `${K}.refuse`)}</Plain>
          </div>
          {waitingHere(null, request) && pending!.kind !== "stop" ? confirmBox(pending!) : null}
        </div>;
      })}
    </div>}
    {approved.length === 0 ? null : <div className="panel stack g16">
      <Hd icon="tick" kind="done"><h3 className="sf-h" id="recovery-permits-approved-title">{t(catalog, `${K}.approvedTitle`)}</h3></Hd>
      <ul className="rows" aria-labelledby="recovery-permits-approved-title" data-recovery-permits-approved>
        {approved.map(request => <li className="sf-line" key={request.ref} data-recovery-permit={request.ref}>
          <div className="stack g4">
            <p className="b" id={rowName(request.ref)}>{shown(request.masked_address)}</p>
            {request.approved_at === null ? null : <p className="sm t2">{t(catalog, `${K}.approvedAt`, { date: date(request.approved_at) })}</p>}
            {request.not_before === null || request.finish_expires_at === null ? null
              : <p className="sm t2">{t(catalog, `${K}.window`, { from: date(request.not_before), until: date(request.finish_expires_at) })}</p>}
            {request.stage === "OPENED" ? <p className="sm t2">{t(catalog, `${K}.opened`)}</p> : null}
          </div>
          <Plain cls="out sm" disabled={locked} aria-describedby={rowName(request.ref)} onClick={() => ask("stop", request)}>{t(catalog, `${K}.stop`)}</Plain>
          {waitingHere("stop", request) ? <div className="sf-wide">{confirmBox(pending!)}</div> : null}
        </li>)}
      </ul>
    </div>}
    {message !== null ? <div className="sf-more"><Outcome good={message.good} text={t(catalog, message.key, { cap: String(page.daily_cap) })}/></div> : null}
  </Tray>;
}
