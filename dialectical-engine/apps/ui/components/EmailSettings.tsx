"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ContractHttpError,
  type AccountEmail,
  type AuthMethodsResponse,
  type ContractClient,
  type EmailChangePending
} from "@debateai/contract";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { focusIsLost } from "@/lib/focusGuard";
import {SecurityConfirmation,type SecurityConfirmationClient} from '@/components/auth/SecurityConfirmation';
import {useSelectedAuthCatalog} from '@/components/AuthShell';
import { isMailAddress } from "@debateai/kernel";
import {useChromeI18n} from '@/lib/i18n/I18nProvider';
import type {ConfirmedSecurityAction} from '@/lib/securityConfirmation';
import settingsEnglish from "@/messages/en/settings.json";
import { I, Note, Says } from "@/components/ui/kit";
import { OkTag, Sec, StDialog, bareWords } from "@/components/settings/SettingsFrame";
import { useSeed, type Seed } from "@/lib/firstScreenSeed";
import { dropFragment } from "@/lib/spentFragment";

/**
 * Turn 14 — change email (design doc 14A Email card, 14B change form, 14C
 * pending state). The card sits on Settings between the identity panel and the
 * sessions; the form replaces the Settings body in place; the links mailed to
 * the new address (confirm) and the current one (cancel) open Settings with the
 * bearer in the URL fragment, which `takeEmailChangeLink` reads once and scrubs.
 */

type EmailCardClient = Pick<ContractClient, "readAccountEmail" | "resendEmailChange" | "cancelEmailChange">;
type ChangeFormClient = Pick<ContractClient, "requestEmailChange"> & SecurityConfirmationClient;
type LinkClient = Pick<ContractClient, "confirmEmailChange" | "cancelEmailChangeByLink">;

export type EmailChangeLink = Readonly<{ action: "confirm" | "cancel"; token: string }>;

const LINK_FRAGMENT = /^#email-change=(confirm|cancel)&token=([A-Za-z0-9_-]{43})$/;

export function takeEmailChangeLink(
  target: Pick<Window, "location" | "history"> = window
): EmailChangeLink | null {
  const match = LINK_FRAGMENT.exec(target.location.hash);
  if (target.location.hash.startsWith("#email-change=")) {
    // The bearer never stays in the address bar, history or a shared screenshot.
    dropFragment(target);
  }
  if (match === null) return null;
  return Object.freeze({ action: match[1] as "confirm" | "cancel", token: match[2]! });
}

function normalizedAddress(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase();
}

function serverCode(failure: unknown): string | null {
  return failure instanceof ContractHttpError ? failure.serverCode : null;
}

export function EmailSettingsCard({
  client = contractClient,
  catalog = settingsEnglish,
  onChange,
  notice = null,
  restoreFocus = false,
  seed
}: Readonly<{
  client?: EmailCardClient;
  catalog?: MessageCatalog;
  onChange: (currentEmail: string) => void;
  notice?: string | null;
  /** Settings came back from the change form (Back, or its request sent), whose focused control is gone. */
  restoreFocus?: boolean;
  /**
   * The address as the page's server read it (lib/accountFirstScreen.ts): the card is then drawn with it from the first
   * look. Left out: "Loading your email…", one line, which the taller loaded card replaced, pushing the sections under it.
   */
  seed?: Seed<AccountEmail> | undefined;
}>) {
  const first = useSeed(seed, "email");
  const [account, setAccount] = useState<AccountEmail | null>(first.value ?? null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(notice);
  const heading = useRef<HTMLHeadingElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const restore = useRef(restoreFocus);

  // Coming back, focus lands here instead of on <body>: on the heading while the address loads, then on Change
  // email (the heading again when a change is pending). It is left alone once the person has moved on.
  useEffect(() => {
    if (!restore.current) return;
    if (!focusIsLost() && document.activeElement !== heading.current) { restore.current = false; return; }
    (change.current ?? heading.current)?.focus();
    if (account !== null || failed) restore.current = false;
  }, [account, failed]);

  useEffect(() => {
    let active = true;
    // The server's read of this visit is the first read.
    if (first.fresh) return () => { active = false; };
    client.readAccountEmail().then(
      (current) => { if (active) setAccount(current); },
      () => { if (active) setFailed(true); }
    );
    return () => { active = false; };
  }, [client, first.fresh]);

  async function resend(): Promise<void> {
    if (busy || account === null) return;
    setBusy(true);
    setMessage(null);
    try {
      const pending = await client.resendEmailChange();
      setAccount({ ...account, pending: { new_email: pending.new_email, expires_at: pending.expires_at } });
      setMessage(t(catalog, "settings.email.resent"));
    } catch (failure) {
      setMessage(serverCode(failure) === "RESEND_COOLDOWN"
        ? t(catalog, "settings.email.resendCooldown")
        : t(catalog, "settings.email.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(): Promise<void> {
    if (busy || account === null) return;
    setBusy(true);
    setMessage(null);
    try {
      await client.cancelEmailChange();
      setAccount({ ...account, pending: null });
      setMessage(t(catalog, "settings.email.cancelled"));
    } catch {
      setMessage(t(catalog, "settings.email.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  const successes = [t(catalog, "settings.email.requested"), t(catalog, "settings.email.resent"), t(catalog, "settings.email.cancelled")];
  const line = message ? <Note kind={successes.includes(message) ? "tell" : "bad"} role="status">{message}</Note> : null;
  // The design's Email (40-settings `email`): a section with a mail tile; the address, the recovery address under it and
  // "Change email" beside them; "Verified" is a small blue label with a tick on the head.
  if (account === null) {
    return (
      <Sec id="email" title={t(catalog, "settings.email.title")} icon="mail" headingId="account-email-heading" headingRef={heading} headingFocusable>
        <p className="t2" role="status">
          {failed ? t(catalog, "settings.email.unavailable") : t(catalog, "settings.email.loading")}
        </p>
      </Sec>
    );
  }

  const pending = account.pending;
  return (
    <Sec id="email" title={t(catalog, "settings.email.title")} icon="mail" headingId="account-email-heading" headingRef={heading} headingFocusable
      data-state={pending === null ? "current" : "pending"}
      tag={pending === null
        ? <OkTag>{bareWords(t(catalog, "settings.email.verified"))}</OkTag>
        : <span className="tag ask">{t(catalog, "settings.email.pendingBadge")}</span>}>
      {pending === null ? (
        <div className="row between top">
          <div className="stack g4">
            <p className="b">{account.email}</p>
            {account.recovery_email === null ? null : (
              <p className="sm t2">{t(catalog, "settings.email.recovery", { email: account.recovery_email })}</p>
            )}
          </div>
          <button type="button" className="btn out" ref={change} onClick={() => onChange(account.email)}>
            {t(catalog, "settings.email.change")}
          </button>
        </div>
      ) : (
        <>
          <dl className="kv">
            <dt>{t(catalog, "settings.email.current")}</dt>
            <dd>{account.email}</dd>
            <dt>{t(catalog, "settings.email.new")}</dt>
            <dd>{pending.new_email}</dd>
          </dl>
          <p className="sm t2 read">{t(catalog, "settings.email.pendingHint")}</p>
          <div className="row g12">
            <button type="button" className="btn out sm" disabled={busy} onClick={() => { void resend(); }}>
              {t(catalog, "settings.email.resend")}
            </button>
            <button type="button" className="btn quiet sm" disabled={busy}
              onClick={() => { void cancel(); }}>
              {t(catalog, "settings.email.cancel")}
            </button>
          </div>
        </>
      )}
      {line}
    </Sec>
  );
}

type FieldCheck = "empty" | "valid" | "invalid" | "same" | "mismatch";

export function ChangeEmailScreen({
  client = contractClient,
  catalog = settingsEnglish,
  currentEmail,
  onBack,
  onRequested
}: Readonly<{
  client?: ChangeFormClient;
  catalog?: MessageCatalog;
  currentEmail: string;
  onBack: () => void;
  onRequested: (pending: EmailChangePending) => void;
}>) {
  const [newEmail, setNewEmail] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const {locale}=useChromeI18n(),authCatalog=useSelectedAuthCatalog(locale);
  const [confirming,setConfirming]=useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const returnFocus = useRef(false);
  // The form replaces the Settings body, so focus starts on its title rather than on <body>.
  useEffect(() => { title.current?.focus(); }, []);
  // The form ends in the identity check, so the account's ways to confirm are read while the addresses are typed: the
  // check's dialog then opens with them, at its full size. Not read in time, or not readable: the dialog reads them itself.
  const [knownMethods, setKnownMethods] = useState<AuthMethodsResponse | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => (client.authMethods ?? contractClient.authMethods)()).then(
      (methods) => { if (active) setKnownMethods(methods); },
      () => { /* The check says so itself when they cannot be read. */ }
    );
    return () => { active = false; };
  }, [client]);
  // Cancel on the security check gives focus back to what opened it (the send button, or the field Enter was
  // pressed in, enabled again), else to the title.
  useEffect(() => {
    if (!returnFocus.current) return;
    returnFocus.current = false;
    const back = opener.current;
    if (back && back !== document.body && back.isConnected && !back.matches(":disabled")) back.focus();
    else title.current?.focus();
  });
  // Keyboard audit 2026-11-12: Enter in a field opens the check and switches that field off, so focus moves to the
  // check's first choice (its methods load after it opens). The send button stays on, and keeps its focus.
  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = screen.current;
    if (!confirming || host === null) return;
    const firstChoice = (): boolean => {
      const lost = focusIsLost() || document.activeElement?.matches(":disabled") === true;
      if (!lost) return true;
      const choice = host.querySelector<HTMLButtonElement>(".authSecurityConfirmation .authSecurityActions button:not(:disabled)");
      choice?.focus();
      return choice !== null;
    };
    if (firstChoice()) return;
    const observer = new MutationObserver(() => { if (firstChoice()) observer.disconnect(); });
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [confirming]);

  const normalized = normalizedAddress(newEmail);
  const newCheck: FieldCheck = newEmail.trim() === ""
    ? "empty"
    : !isMailAddress(normalized)
      ? "invalid"
      : normalized === normalizedAddress(currentEmail) ? "same" : "valid";
  const confirmCheck: FieldCheck = confirmEmail.trim() === ""
    ? "empty"
    : normalizedAddress(confirmEmail) === normalized ? "valid" : "mismatch";
  const ready = newCheck === "valid" && confirmCheck === "valid";

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    /* Keyboard audit round 4: Send stays in the Tab order while a box is empty or not yet right (aria-disabled); a
       press, or Enter in a box, goes to the first such box, which says what is wrong with it, or that it is required. */
    if (!ready) {
      document.getElementById(newCheck !== "valid" ? "email-change-new" : "email-change-confirm")?.focus();
      return;
    }
    const focused = document.activeElement;
    opener.current = focused instanceof HTMLElement ? focused : null;
    setConfirming(true);
  }
  async function changeConfirmed(result:ConfirmedSecurityAction):Promise<void> {
    setBusy(true);setMessage(null);
    const grant=result.step_up_grant.token;
    try {
      const pending = await client.requestEmailChange(normalized, grant);
      setConfirming(false);
      onRequested(pending);
    } catch (failure) {
      const reason = serverCode(failure);
      setMessage(reason === "EMAIL_UNCHANGED"
        ? t(catalog, "settings.emailChange.sameAsCurrent")
        : reason === "EMAIL_INVALID"
          // The form's own check already passed, so the server refused the domain itself (no mail can reach it).
          ? t(authCatalog, "auth.emailUndeliverable")
          : reason === "STEP_UP_REQUIRED"
            ? t(catalog, "settings.emailChange.stepUpExpired")
            : t(catalog, "settings.emailChange.failed"));
    } finally {
      setBusy(false);
    }
  }

  const checkMessage = (check: FieldCheck): string | null => check === "valid"
    ? t(catalog, "settings.emailChange.valid")
    : check === "invalid"
      ? t(catalog, "settings.emailChange.invalid")
      : check === "same"
        ? t(catalog, "settings.emailChange.sameAsCurrent")
        : check === "mismatch" ? t(catalog, "settings.emailChange.mismatch") : null;
  const newMessage = checkMessage(newCheck);
  const confirmMessage = confirmCheck === "mismatch" ? checkMessage(confirmCheck) : null;

  // The design draws no change form; it is given the design's own parts: the page title and its sentence, one form on
  // one surface (label over the field, the check under it), and the identity check as the account's dialog.
  const check = (fieldId: string, kind: FieldCheck, text: string | null) => text === null ? null : kind === "valid"
    ? <p className="help row g8 nowrap" id={fieldId} data-check={kind}><I.tick /><span>{bareWords(text)}</span></p>
    : <p className="err" id={fieldId} data-check={kind}><I.warn /><span>{bareWords(text)}</span></p>;
  return (
    <div className="main slim" ref={screen}>
      <div className="pageHead">
        <button type="button" className="btn quiet sm st-back" onClick={onBack}><I.left />{bareWords(t(catalog, "settings.emailChange.back"))}</button>
        <h1 className="h-page" ref={title} tabIndex={-1}>{t(catalog, "settings.emailChange.title")}</h1>
        <p className="lead">{t(catalog, "settings.emailChange.lede")}</p>
      </div>
      <form className="panel lg crest stack g24" onSubmit={(event) => { void submit(event); }} noValidate>
        <div className="stack">
          <div className="field">
            <span className="label" id="email-change-current-label">{t(catalog, "settings.emailChange.currentLabel")}</span>
            <p className="b" aria-labelledby="email-change-current-label">{currentEmail}</p>
          </div>
          <div className={newCheck === "invalid" || newCheck === "same" ? "field bad" : "field"}>
            <label className="label" htmlFor="email-change-new">{t(catalog, "settings.emailChange.newLabel")}</label>
            <input
              id="email-change-new"
              disabled={busy||confirming}
              className="input"
              type="email"
              autoComplete="email"
              spellCheck={false}
              value={newEmail}
              aria-required="true"
              aria-invalid={newCheck === "invalid" || newCheck === "same"}
              aria-describedby={newMessage === null ? undefined : "email-change-new-check"}
              data-check={newCheck}
              onChange={(event) => setNewEmail(event.target.value)}
            />
            {check("email-change-new-check", newCheck, newMessage)}
          </div>
          <div className={confirmCheck === "mismatch" ? "field bad" : "field"}>
            <label className="label" htmlFor="email-change-confirm">
              {t(catalog, "settings.emailChange.confirmLabel")}
            </label>
            <input
              id="email-change-confirm"
              disabled={busy||confirming}
              className="input"
              type="email"
              autoComplete="off"
              spellCheck={false}
              value={confirmEmail}
              aria-required="true"
              aria-invalid={confirmCheck === "mismatch"}
              aria-describedby={confirmMessage === null ? undefined : "email-change-confirm-check"}
              data-check={confirmCheck}
              onChange={(event) => setConfirmEmail(event.target.value)}
            />
            {check("email-change-confirm-check", confirmCheck, confirmMessage)}
          </div>
        </div>
        <Note kind="tell" icon="mail">{t(catalog, "settings.emailChange.note")}</Note>
        <button type="submit" className="btn" data-email-change-send="" disabled={busy} aria-disabled={!ready || undefined}>
          {busy ? t(catalog, "settings.emailChange.submitting") : t(catalog, "settings.emailChange.submit")}
        </button>
        {message ? <Note kind="bad" role="alert">{message}</Note> : null}
      </form>
      {confirming ? (
        <StDialog title={t(catalog, "settings.emailChange.title")} sub={t(authCatalog, "auth.security.title")} titleId="email-check-title"
          returnFocusRef={title} onClose={() => { returnFocus.current = true; setConfirming(false); }}>
          <SecurityConfirmation catalog={authCatalog} client={client} authorization={{action:'CHANGE_EMAIL'}} onError={failure=>setMessage(failure instanceof ContractHttpError&&failure.code==="RATE_LIMITED"?t(catalog,"settings.emailChange.rateLimited"):t(catalog,"settings.emailChange.credentialsInvalid"))} onConfirmed={changeConfirmed} onCancel={()=>{returnFocus.current=true;setConfirming(false);}} knownMethods={knownMethods}/>
        </StDialog>
      ) : null}
    </div>
  );
}

type LinkOutcome = "checking" | "confirmed" | "cancelled" | "invalid" | "expired" | "unavailable" | "failed";

function outcomeCopy(catalog: MessageCatalog, outcome: Exclude<LinkOutcome, "checking">): readonly [string, string] {
  switch (outcome) {
    case "confirmed":
      return [t(catalog, "settings.emailLink.confirmedTitle"), t(catalog, "settings.emailLink.confirmedBody")];
    case "cancelled":
      return [t(catalog, "settings.emailLink.cancelledTitle"), t(catalog, "settings.emailLink.cancelledBody")];
    case "invalid":
      return [t(catalog, "settings.emailLink.invalidTitle"), t(catalog, "settings.emailLink.invalidBody")];
    case "expired":
      return [t(catalog, "settings.emailLink.expiredTitle"), t(catalog, "settings.emailLink.expiredBody")];
    case "unavailable":
      return [t(catalog, "settings.emailLink.unavailableTitle"), t(catalog, "settings.emailLink.unavailableBody")];
    case "failed":
      return [t(catalog, "settings.emailLink.failedTitle"), t(catalog, "settings.emailLink.failedBody")];
  }
}

function outcomeOf(failure: unknown): LinkOutcome {
  const reason = serverCode(failure);
  if (reason === "LINK_EXPIRED") return "expired";
  if (reason === "LINK_INVALID") return "invalid";
  if (reason === "ADDRESS_UNAVAILABLE") return "unavailable";
  return "failed";
}

// A bearer is single-use: React's development double-effect must not spend it
// twice, so each token is presented at most once per page load.
const presented = new WeakMap<object, Map<string, Promise<LinkOutcome>>>();

export function EmailChangeLinkScreen({
  client = contractClient,
  catalog = settingsEnglish,
  link,
  onDone
}: Readonly<{
  client?: LinkClient;
  catalog?: MessageCatalog;
  link: EmailChangeLink;
  onDone: () => void;
}>) {
  const [outcome, setOutcome] = useState<LinkOutcome>("checking");
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const key = `${link.action}:${link.token}`;
    const spent = presented.get(client) ?? new Map<string, Promise<LinkOutcome>>();
    presented.set(client, spent);
    let attempt = spent.get(key);
    if (attempt === undefined) {
      attempt = (link.action === "confirm"
        ? client.confirmEmailChange(link.token).then((): LinkOutcome => "confirmed")
        : client.cancelEmailChangeByLink(link.token).then((): LinkOutcome => "cancelled")
      ).catch(outcomeOf);
      spent.set(key, attempt);
    }
    void attempt.then((result) => { if (mounted.current) setOutcome(result); });
    return () => { mounted.current = false; };
  }, [client, link]);

  const copy = outcome === "checking" ? null : outcomeCopy(catalog, outcome);
  const good = outcome === "confirmed" || outcome === "cancelled";
  // A page that only says one thing (the design's `says`): its ring turns while the link is checked.
  return (
    <div className="main narrow">
      <div className="rise" role="status" aria-live="polite">
        {copy === null ? (
          <Says icon="mail" kind="tell" run title={t(catalog, "settings.emailLink.checking")} h="h-sec" tag="p" cls="st-one" />
        ) : (
          <Says icon={good ? "tick" : "warn"} kind={good ? "done" : "bad"} tag="h1" title={copy[0]} text={copy[1]}
            acts={<button type="button" className="btn" onClick={onDone}>{t(catalog, "settings.emailLink.continue")}</button>} />
        )}
      </div>
    </div>
  );
}
