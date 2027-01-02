"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, createPasswordResetClient, type PasswordResetClient, type PasswordResetState } from "@debateai/contract";
import { AuthScreen, AuthAlert, RouteRow, Statement, Ways, firstSentence } from "@/components/auth/AuthParts";
import { Facts, Note, type IconName } from "@/components/ui/kit";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { focusIsLost } from "@/lib/focusGuard";
import { useFormAnnouncer } from "@/components/auth/InlineFieldMessage";
import { botCheckRefusal, useBotCheck, withProof } from "@/components/auth/BotCheck";
import { useAlertRegion, useDeadlineWarning, useStepFocus } from "@/components/auth/timedStep";
import { useHeldError } from "@/components/auth/useHeldError";
import { useLinkArrival } from "@/components/auth/useLinkArrival";
import { dropFragment } from "@/lib/spentFragment";
import { API_BASE, createRecoveryFetch, holdsNoPasswordReset } from "@/lib/contractClient";
import type { LocaleCode } from "@/lib/i18n/locales";
import { dateLocale, t, type MessageCatalog } from "@/lib/i18n/translate";
import type { TurnstilePublicConfig } from "@/lib/turnstile";
import english from "@/messages/en/password-reset.json";
import mfaEnglish from "@/messages/en/mfa-recovery.json";

const browserClient = createPasswordResetClient(createRecoveryFetch(API_BASE), API_BASE);
type Phase = "request" | "sent" | "email_link" | "cancel_link" | "password_required" | "completed" | "cancelled" | "refused" | "expired";
const navigateToRecovery = () => { window.location.assign("/recover"); };
const navigateToAuthenticatorRecovery = () => { window.location.assign("/recover-authenticator"); };
// The field an error belongs to, so the field can point at it (aria-invalid + aria-describedby) and take focus.
type Field = "password" | "confirmation" | "code";
const FIELD_ID: Readonly<Record<Field, string>> = { password: "password-reset-password", confirmation: "password-reset-confirmation", code: "password-reset-code" };

export function PasswordResetFlow({ catalog = english, mfaCatalog = mfaEnglish, locale = "en", client = browserClient, onRecoverAccess = navigateToRecovery, onRecoverAuthenticator = navigateToAuthenticatorRecovery, turnstile }: Readonly<{
  catalog?: MessageCatalog; mfaCatalog?: MessageCatalog; locale?: LocaleCode; client?: PasswordResetClient; onRecoverAccess?: () => void; onRecoverAuthenticator?: () => void;
  /** Public Turnstile config for the request step's bot check (required by the server only while its setting is on). */
  turnstile?: TurnstilePublicConfig;
}>) {
  const [phase, setPhase] = useState<Phase>("request");
  const botCheck = useBotCheck(turnstile, "password-reset", locale);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [code, setCode] = useState("");
  const [minimum, setMinimum] = useState(8);
  const [maximum, setMaximum] = useState<number | null>(1024);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  // The alert, and the field it belongs to; it stays up while the next try runs (useHeldError.ts).
  const alert = useHeldError<Field>();
  const { error, field: errorField, say: setError } = alert;
  // The first step comes from the emailed link's address, or from the reset this browser holds.
  const { arriving, arrived, waits } = useLinkArrival();
  const [notice, setNotice] = useState<string | null>(null);
  const [switchConfirmation, setSwitchConfirmation] = useState<"saved" | "known" | null>(null);
  // The invalid field to focus once the form is enabled again.
  const refocus = useRef<Field | null>(null);
  const switchSection = useRef<HTMLElement>(null), switchOpener = useRef<HTMLElement | null>(null);
  const link = useRef<string | null>(null), cancellation = useRef<string | null>(null), mounted = useRef(true), inFlight = useRef(false), switchingToRecovery = useRef(false);
  const switchingMethod = useRef<"saved" | "known">("saved");
  // The large sentence on the threads' side is the default one (home.closingTitle, in the chrome's catalogue).
  const { catalog: sayCatalog } = useChromeI18n();
  // Keyboard audit 2026-11-12 (AUTH-10): with no clear answer every control stays off but Check reset status, above the
  // control that was pressed; focus goes to it, unless the person has already moved on.
  const checkState = useRef<HTMLButtonElement>(null);
  const text = (key: string, values: Record<string, string | number> = {}) => t(catalog, key, values);
  const methodText = (key: string) => t(mfaCatalog, key);
  // The server's 30-minute reset session (WCAG 2.2.1): the deadline is shown, a polite region that is always
  // mounted warns about a minute before it, and an alert says when it ran out. No lifetime is changed here.
  const announcer = useFormAnnouncer(), expiry = useAlertRegion();
  const warning = useDeadlineWarning(phase === "password_required" ? expiresAt : null, announcer.announce, text("deadline.warning"));
  // Every phase replaces the controls that held focus: focus moves to the new phase's headline.
  const moved = useStepFocus(phase, undefined, arriving);

  function fieldError(field: Field, message: string) { setError(message, field); refocus.current = field; }

  function clearCredentials() { setPassword(""); setConfirmation(""); setCode(""); }
  function clearSecrets() { link.current = null; cancellation.current = null; clearCredentials(); setSwitchConfirmation(null); }
  function apply(state: PasswordResetState) {
    link.current = null;
    cancellation.current = null;
    setMinimum(state.password_min_length);
    setMaximum(state.password_max_length ?? 1024);
    setExpiresAt(state.expires_at);
    setPhase(state.status);
    setUnknown(false);
    if (state.status !== "password_required") clearSecrets();
  }
  function recoverAccessAfterClosure() {
    clearSecrets();
    switchingToRecovery.current = false;
    setUnknown(false);
    setPhase("cancelled");
    setSwitchConfirmation(null);
    if (switchingMethod.current === "known") onRecoverAuthenticator(); else onRecoverAccess();
  }
  function switchToRecovery(method: "saved" | "known") {
    if (busy || unknown || inFlight.current) return;
    switchingToRecovery.current = true;
    switchingMethod.current = method;
    clearCredentials();
    void perform(async () => {
      if (phase === "email_link") {
        if (link.current === null) throw new Error("PASSWORD_RESET_LINK_MISSING");
        const state = await client.exchange(link.current);
        if (!mounted.current) return;
        apply(state);
      }
      if (phase === "cancel_link") {
        if (cancellation.current === null) throw new Error("PASSWORD_RESET_LINK_MISSING");
        await client.cancel(cancellation.current);
      } else await client.cancelCurrent();
      if (mounted.current) recoverAccessAfterClosure();
    });
  }

  useLayoutEffect(() => {
    mounted.current = true;
    const fragment = location.hash.slice(1);
    if (fragment) {
      dropFragment(window);
      const entries = [...new URLSearchParams(fragment).entries()];
      if (entries.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(entries[0]![1])) {
        const [name, value] = entries[0]!;
        if (name === "token") { link.current = value; setPhase("email_link"); }
        else if (name === "cancel") { cancellation.current = value; setPhase("cancel_link"); }
        else setPhase("expired");
      } else setPhase("expired");
      arrived();
    } else if (link.current === null && cancellation.current === null && !holdsNoPasswordReset()) {
      // Only a browser that holds a reset asks for its step (a reload, another tab, a reset that has ended). Without one
      // the API could only answer 401, which makes the browser forget the site password, and the page would stay on
      // the request form anyway. Check reset status asks the server only when a reset is held (createRecoveryFetch).
      // Until the answer the shell stands alone: the request form there read as if the reset had been lost.
      waits();
      void client.status().then(state => { if (mounted.current) apply(state); }).catch(() => {}).finally(() => { if (mounted.current) arrived(); });
    } else arrived();
    return () => {
      mounted.current = false;
      // React's effect rehearsal must not destroy a link before the real mount.
      queueMicrotask(() => { if (!mounted.current) { link.current = null; cancellation.current = null; } });
    };
  }, [client]);

  useEffect(() => {
    if (phase !== "password_required" || expiresAt === null) return;
    const remaining = Date.parse(expiresAt) - Date.now();
    if (remaining > 2_147_483_647) return;
    // The typed password and code are secrets for a session that no longer exists, so they are still cleared.
    const timer = setTimeout(() => { clearSecrets(); setPhase("expired"); setUnknown(false); setError(null); expiry.alert(text("expired.description")); }, Math.max(0, remaining));
    return () => clearTimeout(timer);
  }, [phase, expiresAt]);
  useEffect(() => { if (phase !== "expired") expiry.clear(); }, [phase, expiry.clear]);
  useEffect(() => { if (switchConfirmation) switchSection.current?.focus(); }, [switchConfirmation]);

  async function perform(operation: () => Promise<void>, reconciliation = false) {
    if (inFlight.current || (unknown && !reconciliation)) return;
    inFlight.current = true;
    setBusy(true);
    const noted = alert.since();
    setNotice(null);
    try { await operation(); }
    catch (failure) {
      if (!mounted.current) return;
      const status = failure instanceof ContractHttpError ? failure.status : 0;
      const serverCode = failure instanceof ContractHttpError ? failure.serverCode : null;
      const refusal = botCheckRefusal(failure);
      // The bot check refused the request step: nothing was started, so the form stays and says what to do.
      if (refusal !== null) {
        setError(refusal === "rejected" ? text("error.botCheck.rejected") : text("error.botCheck.unavailable"));
      } else if (status === 401 && serverCode === "PASSWORD_RESET_PROOF_INVALID" && phase === "password_required") {
        setCode(""); fieldError("code", text("error.code"));
      } else if (status === 400) {
        setCode(""); fieldError("password", text("error.password"));
      } else if (reconciliation && switchingToRecovery.current && (status === 401 || status === 410)) {
        clearCredentials(); setUnknown(true); setError(text("fallback.unknown"));
      } else if (status === 401 || status === 403 || status === 410) {
        clearSecrets(); switchingToRecovery.current = false; setUnknown(false); setPhase("expired");
      } else if (status === 429) {
        setCode(""); setError(text("error.rate"));
      } else {
        clearCredentials(); setUnknown(true); setError(text("error.unknown"));
      }
    } finally { inFlight.current = false; alert.settle(noted); if (mounted.current) setBusy(false); }
  }

  function submitReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || unknown) return;
    if (password !== confirmation) { fieldError("confirmation", text("password.mismatch")); return; }
    if (password.length < minimum || (maximum !== null && password.length > maximum)) { fieldError("password", text("error.password")); return; }
    if (!/^[0-9]{6}$/.test(code)) { fieldError("code", text("error.code.format")); return; }
    void perform(async () => {
      await client.complete(password, code);
      if (mounted.current) { clearSecrets(); setPhase("completed"); }
    });
  }

  const prefix = phase === "email_link" ? "link" : phase === "password_required" ? "password" : phase === "completed" ? "done" : phase === "cancel_link" ? "cancel" : phase === "refused" ? "expired" : phase;
  const disabled = busy || unknown;
  useEffect(() => {
    if (disabled || refocus.current === null) return;
    document.getElementById(FIELD_ID[refocus.current])?.focus();
    refocus.current = null;
  });
  useEffect(() => { if (unknown && !busy && focusIsLost()) checkState.current?.focus(); }, [unknown, busy]);
  const invalid = (field: Field) => error !== null && errorField === field;
  const describedBy = (field: Field, hint?: string) => [hint, invalid(field) ? "password-reset-error" : null].filter(Boolean).join(" ") || undefined;
  function openSwitch(event: { currentTarget: HTMLElement }, method: "saved" | "known") { switchOpener.current = event.currentTarget; setSwitchConfirmation(method); }
  // The way back and the other routes under every step (30-auth.js ways). While a reset is open the routes first close it, so
  // they are buttons that open the switch; on the sent and expired steps only the line that says how is left.
  const ways = <Ways back={<a className="link" href="/login" onClick={clearSecrets}>{text("login")}</a>} note={phase === "sent" || phase === "expired" ? text("fallback.pending") : undefined}>
    {phase === "request" || phase === "cancelled" || phase === "refused" ? <>
      <RouteRow href="/recover-authenticator" onClick={clearSecrets} text={methodText("known.link")} hint={methodText("known.hint")} />
      <RouteRow href="/recover" onClick={clearSecrets} text={text("fallback.link")} hint={text("fallback.hint")} />
    </> : phase === "password_required" || phase === "email_link" || phase === "cancel_link" ? <>
      <RouteRow text={methodText("known.link")} hint={methodText("known.hint")} disabled={disabled} onClick={event => openSwitch(event, "known")} />
      <RouteRow text={text("fallback.link")} hint={text("fallback.switch")} disabled={disabled} onClick={event => openSwitch(event, "saved")} />
    </> : null}
  </Ways>;
  // The request's lede is its first sentence; what the person will need goes on the blue tint (ResetPassword).
  const [requestLede, requestKeep] = firstSentence(text("request.description"), locale);
  const [doneReady, doneOut] = firstSentence(text("done.description"), locale);
  const [doneKeep, doneWait] = firstSentence(text("done.hint"), locale);
  const HEADS: Partial<Record<Phase, IconName>> = { request: "lock", email_link: "lock", password_required: "lock", cancel_link: "out" };
  const headIcon = HEADS[phase];
  const head = headIcon === undefined ? null : { title: text(`${prefix}.title`), lede: phase === "request" ? requestLede : text(`${prefix}.description`), icon: headIcon };
  return <AuthScreen lang={locale} say={t(sayCatalog, "home.closingTitle")} head={head} focusTitle={moved} arriving={arriving}>
    {announcer.region}{expiry.region}
    {phase === "password_required" && expiresAt ? <Note kind="ask" icon="clock" title={<>{text("deadline")} <time dateTime={expiresAt}>{new Intl.DateTimeFormat(dateLocale(locale), { hour: "2-digit", minute: "2-digit" }).format(new Date(expiresAt))}</time></>}>{warning ? text("deadline.warning") : undefined}</Note> : null}
    {error ? <AuthAlert id="password-reset-error" round={alert.round}>{error}</AuthAlert> : null}
    {notice ? <p className="t2" role="status">{notice}</p> : null}
    {/* Opened from the ways, far below: focus moves to it, and Stay returns focus to the row that opened it. */}
    {switchConfirmation ? <section className="say au-agree recoveryStatus" ref={switchSection} tabIndex={-1} aria-label={methodText("switch.title")}><p>{methodText("switch.description")}</p><div className="row g8"><button className="btn" type="button" disabled={disabled} onClick={() => switchToRecovery(switchConfirmation)}>{methodText("switch.confirm")}</button><button className="btn out" type="button" disabled={disabled} onClick={() => { setSwitchConfirmation(null); switchOpener.current?.focus(); }}>{methodText("switch.stay")}</button></div></section> : null}
    {unknown ? <button ref={checkState} className="btn out wide authSecondary" type="button" disabled={busy} onClick={() => void perform(async () => {
      const state = await client.status();
      if (!mounted.current) return;
      if (switchingToRecovery.current && (state.status === "cancelled" || state.status === "refused")) { recoverAccessAfterClosure(); return; }
      apply(state);
      if (switchingToRecovery.current && state.status === "password_required") {
        await client.cancelCurrent();
        if (mounted.current) recoverAccessAfterClosure();
      } else {
        switchingToRecovery.current = false;
        if (state.status === "password_required") setNotice(text("checked.hint"));
      }
    }, true)}>{busy ? text("working") : text("check.state")}</button> : null}
    {phase === "request" ? <>
      {/* What the person will need, said before they ask for the link (ResetPassword). */}
      <Note kind="tell" icon="phone" title={text("request.hint")}>{requestKeep || undefined}</Note>
      <form className="stack g16 authForm" method="post" action="/reset-password" aria-busy={busy} onSubmit={event => {
        event.preventDefault(); void perform(async () => {
          const proof = await botCheck.take();
          // A proof is single-use, whatever the answer: the widget starts over for the next try.
          try { await client.start(email.trim(), ...withProof(proof)); } finally { botCheck.spent(); }
          if (mounted.current) { setEmail(""); setPhase("sent"); }
        });
      }}>
        <div className="field authField"><label className="label" htmlFor="password-reset-email">{text("email")}</label><input className="input" id="password-reset-email" name="email" type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} aria-describedby="password-reset-email-hint" required aria-invalid="false" disabled={disabled} /><p id="password-reset-email-hint" className="help">{text("email.hint")}</p></div>
        {botCheck.widget}
        <button className="btn wide authPrimary" disabled={disabled}>{busy ? text("working") : text("request.button")}</button>
      </form>
    </> : null}
    {phase === "sent" ? <Statement icon="mail" title={text("sent.title")} text={text("sent.description")} more={<p className="t2 recoveryStatus" role="status">{text("sent.hint")}</p>} acts={<button className="btn out wide authSecondary" type="button" onClick={() => { setUnknown(false); setError(null); setPhase("request"); }}>{text("sent.another")}</button>} /> : null}
    {phase === "email_link" ? <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => void perform(async () => {
      if (link.current === null) throw new Error("PASSWORD_RESET_LINK_MISSING");
      const state = await client.exchange(link.current);
      if (mounted.current) apply(state);
    })}>{busy ? text("working") : text("continue")}</button> : null}
    {phase === "password_required" ? <form className="au-form authForm" method="post" action="/reset-password" aria-busy={busy} onSubmit={submitReset}>
      <div className="stack g16">
        <div className={invalid("password") ? "field bad authField" : "field authField"}><label className="label" htmlFor="password-reset-password">{text("password.label")}</label><input className="input" id="password-reset-password" name="new-password" type="password" autoComplete="new-password" minLength={minimum} maxLength={maximum ?? undefined} value={password} onChange={event => setPassword(event.target.value)} required disabled={disabled} aria-invalid={invalid("password")} aria-describedby={describedBy("password", "password-reset-password-hint")} /><p id="password-reset-password-hint" className="help">{text("password.hint", { minimum })}</p></div>
        <div className={invalid("confirmation") ? "field bad authField" : "field authField"}><label className="label" htmlFor="password-reset-confirmation">{text("password.confirm")}</label><input className="input" id="password-reset-confirmation" name="confirm-password" type="password" autoComplete="new-password" minLength={minimum} maxLength={maximum ?? undefined} value={confirmation} onChange={event => setConfirmation(event.target.value)} required disabled={disabled} aria-invalid={invalid("confirmation")} aria-describedby={describedBy("confirmation")} /></div>
        <div className={invalid("code") ? "field bad authField" : "field authField"}><label className="label" htmlFor="password-reset-code">{text("code.label")}</label><input className="input code" id="password-reset-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={12} value={code} onChange={event => setCode(event.target.value.replace(/\s/g, ""))} required disabled={disabled} aria-invalid={invalid("code")} aria-describedby={describedBy("code", "password-reset-code-hint")} /><p id="password-reset-code-hint" className="help">{text("code.hint")}</p></div>
      </div>
      <div className="stack g12">
        <button className="btn wide authPrimary" disabled={disabled}>{busy ? text("working") : text("password.button")}</button>
        <p className="sm t2">{text("password.effect")}</p>
        <button className="btn out wide authSecondary recoveryCancel" type="button" disabled={disabled} onClick={() => void perform(async () => {
          await client.cancelCurrent();
          if (mounted.current) { clearSecrets(); setPhase("cancelled"); }
        })}>{text("cancel")}</button>
      </div>
    </form> : null}
    {/* Done (ResetPasswordDone): what changed and what stays as fact cards; the wait for a fresh code is asked of them. */}
    {phase === "completed" ? <Statement icon="tick" kind="done" title={text("done.title")} text={doneReady} more={<div className="recoveryStatus" role="status"><Facts items={[...(doneOut ? [{ icon: "out" as const, text: doneOut }] : []), { icon: "phone", text: doneKeep }, ...(doneWait ? [{ icon: "clock" as const, kind: "ask" as const, text: doneWait }] : [])]} /></div>} acts={<a className="btn wide authPrimary" href="/login" onClick={clearSecrets}>{text("login")}</a>} /> : null}
    {phase === "cancel_link" ? <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => void perform(async () => {
      if (cancellation.current === null) throw new Error("PASSWORD_RESET_LINK_MISSING");
      await client.cancel(cancellation.current);
      if (mounted.current) { clearSecrets(); setPhase("cancelled"); }
    })}>{busy ? text("working") : text("cancel.button")}</button> : null}
    {phase === "cancelled" ? <Statement icon="tick" kind="done" title={text("cancelled.title")} text={text("cancelled.description")} /> : null}
    {phase === "expired" || phase === "refused" ? <Statement icon="clock" kind="ask" title={text("expired.title")} text={text("expired.description")} acts={phase === "expired" ? <button className="btn wide authPrimary" type="button" onClick={() => { clearSecrets(); switchingToRecovery.current = false; setError(null); setUnknown(false); setPhase("request"); }}>{text("expired.button")}</button> : undefined} /> : null}
    {phase === "completed" ? null : ways}
  </AuthScreen>;
}
