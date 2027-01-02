"use client";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, createMfaRecoveryClient, type MfaRecoveryClient, type MfaRecoveryState } from "@debateai/contract";
import { AuthScreen, AuthAlert, Check, CodeColumns, DateThenTime, PressAct, RouteRow, Statement, WaitDate, Ways, firstSentence, sentences } from "@/components/auth/AuthParts";
import { Facts, I, Note, type IconName } from "@/components/ui/kit";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { focusIsLost } from "@/lib/focusGuard";
import { useFormAnnouncer } from "@/components/auth/InlineFieldMessage";
import { botCheckRefusal, useBotCheck, withProof } from "@/components/auth/BotCheck";
import { useAlertRegion, useDeadlineWarning, useStepFocus } from "@/components/auth/timedStep";
import { useHeldError } from "@/components/auth/useHeldError";
import { useLinkArrival } from "@/components/auth/useLinkArrival";
import { dropFragment } from "@/lib/spentFragment";
import { API_BASE, createRecoveryFetch, holdsNoMfaRecovery } from "@/lib/contractClient";
import { setRecoveryAcknowledgementPending } from "@/lib/authNavigationGuard";
import { totpQrMatrix } from "@/lib/totpQr";
import type { LocaleCode } from "@/lib/i18n/locales";
import { dateLocale as sharedDateLocale, t, type MessageCatalog } from "@/lib/i18n/translate";
import type { TurnstilePublicConfig } from "@/lib/turnstile";
import english from "@/messages/en/mfa-recovery.json";
import resetEnglish from "@/messages/en/password-reset.json";
const browserClient = createMfaRecoveryClient(createRecoveryFetch(API_BASE), API_BASE);
// Owner ruling 2026-10-09: "waiting" follows Continue on the ready screen; the finish_* phases come from the emailed finish link.
// Review 2026-10-09: "already_waiting" stops a second recovery at the email link (I1); "finish_closed" is a finish link that no
// longer works (M1) — cancelled, finished, expired or voided by an account change, which the server does not tell apart.
type Phase = MfaRecoveryState["status"] | "request" | "sent" | "email_link" | "cancel_link" | "expired" | "already_waiting" | "finish_link" | "finish_wait" | "finish_ready" | "finish_closed";
// The field a refused proof belongs to, by the step that sent it, so the field can point at the error and take focus.
const PROOF_FIELD: Partial<Record<Phase, string>> = { email_link: "mfa-current-password", totp_required: "mfa-new-code", ack_required: "mfa-saved-code", finish_ready: "mfa-finish-password" };
function SetupQr({ uri, label, fallback }: { uri: string; label: string; fallback: string }) {
  const matrix = useMemo(() => { try { return totpQrMatrix(uri); } catch { return null; } }, [uri]);
  if (!matrix) return <p className="help">{fallback}</p>;
  const size = matrix.length + 8, path = matrix.flatMap((row, y) => row.flatMap((dark, x) => dark ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join("");
  // The design's QR square (30-auth.js ProtectAuthenticator): black on white whatever the theme, so it stays scannable.
  return <div className="au-qr"><svg className="mfaQr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label}><rect width={size} height={size} fill="#FFFFFF" /><path d={path} fill="#121826" /></svg></div>;
}
export function MfaRecoveryFlow({ catalog = english, resetCatalog = resetEnglish, locale = "en", client = browserClient, turnstile }: Readonly<{
  catalog?: MessageCatalog; locale?: LocaleCode; client?: MfaRecoveryClient;
  /** The password-reset texts, whose two bot-check sentences this page shares. */
  resetCatalog?: MessageCatalog;
  /** Public Turnstile config for the request step's bot check (required by the server only while its setting is on). */
  turnstile?: TurnstilePublicConfig;
}>) {
  const botCheck = useBotCheck(turnstile, "mfa-recovery", locale);
  const [phase, setPhase] = useState<Phase>("request"), [email, setEmail] = useState(""), [destination, setDestination] = useState<"primary" | "backup">("primary"), [password, setPassword] = useState(""), [ready, setReady] = useState(false), [code, setCode] = useState(""), [secret, setSecret] = useState(""), [uri, setUri] = useState(""), [label, setLabel] = useState(""), [codes, setCodes] = useState<string[]>([]), [ack, setAck] = useState(""), [expires, setExpires] = useState<string | null>(null), [notBefore, setNotBefore] = useState<string | null>(null), [busy, setBusy] = useState(false), [unknown, setUnknown] = useState(false), [notice, setNotice] = useState<string | null>(null), [switchConfirm, setSwitchConfirm] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  // The large sentence on the threads' side is the chrome's default one (home.closingTitle).
  const { catalog: sayCatalog } = useChromeI18n();
  const link = useRef<string | null>(null), cancellation = useRef<string | null>(null), finishing = useRef<string | null>(null), mounted = useRef(true), inFlight = useRef(false), switching = useRef(false);
  const text = (key: string) => t(catalog, key);
  // The alert, and the field it belongs to; it stays up while the next try runs (useHeldError.ts).
  const alert = useHeldError(), { error, field: errorField, say: setError } = alert;
  // The first step comes from the emailed link's address, or from the recovery this browser holds.
  const { arriving, arrived, waits } = useLinkArrival();
  // The invalid field to focus once the form is enabled again.
  const refocus = useRef<string | null>(null);
  const switchSection = useRef<HTMLElement>(null), switchOpener = useRef<HTMLElement | null>(null);
  // Keyboard audit 2026-11-12 (AUTH-10): with no clear answer every control stays off but Check recovery state, above the
  // control that was pressed; focus goes to it, unless the person has already moved on.
  const checkState = useRef<HTMLButtonElement>(null);
  // The replacement session's deadline (WCAG 2.2.1): a polite region that is always mounted warns about a minute
  // before it, and an alert says when it ran out. No lifetime is changed here.
  const announcer = useFormAnnouncer(), expiry = useAlertRegion();
  function fieldError(field: string | null, message: string) { setError(message, field); refocus.current = field; }
  function clearSensitive() { setPassword(""); setCode(""); setSecret(""); setUri(""); setCodes([]); setAck(""); setRecoveryAcknowledgementPending(false); }
  function clear() { link.current = null; cancellation.current = null; finishing.current = null; clearSensitive(); setNotice(null); setSwitchConfirm(false); }
  function apply(state: MfaRecoveryState) {
    link.current = null; cancellation.current = null; setExpires(state.expires_at); setNotBefore(state.not_before ?? null); setUnknown(false);
    if (state.status === "totp_required" && !secret) { setPhase("factor_required"); setNotice(text("restart.hint")); }
    else if (state.status === "ack_required" && codes.length === 0) { setPhase("codes_required"); setNotice(text("restart.hint")); }
    else setPhase(state.status);
    if (["codes_required", "ack_required", "ready"].includes(state.status)) { setSecret(""); setUri(""); }
    if (state.status === "ready") { setCodes([]); setAck(""); setRecoveryAcknowledgementPending(false); }
    if (["waiting", "completed", "cancelled", "refused"].includes(state.status)) { clear(); switching.current = false; }
  }
  useLayoutEffect(() => {
    mounted.current = true;
    const hash = location.hash.slice(1);
    if (hash) {
      dropFragment(window);
      const entries = [...new URLSearchParams(hash).entries()];
      if (entries.length === 1 && /^[A-Za-z0-9_-]{43}$/.test(entries[0]![1])) { const [name, value] = entries[0]!; if (name === "token") { link.current = value; setPhase("email_link"); } else if (name === "cancel") { cancellation.current = value; setPhase("cancel_link"); } else if (name === "finish") { finishing.current = value; setPhase("finish_link"); void perform(loadFinish); } else setPhase("expired"); } else setPhase("expired");
      arrived();
    } else if (link.current === null && cancellation.current === null && finishing.current === null && !holdsNoMfaRecovery()) {
      // Only a browser that holds a recovery asks for its step: without one the API could only answer 401, which makes
      // the browser forget the site password. Check recovery state asks the server only when a recovery is held
      // (createRecoveryFetch).
      // Until the answer the shell stands alone: the request form there read as if the recovery had been lost.
      waits();
      void client.status().then(state => { if (mounted.current) apply(state); }).catch(() => {}).finally(() => { if (mounted.current) arrived(); });
    } else arrived();
    return () => { mounted.current = false; queueMicrotask(() => { if (!mounted.current) { link.current = null; cancellation.current = null; finishing.current = null; setRecoveryAcknowledgementPending(false); } }); };
  }, [client]);
  const active = ["factor_required", "totp_required", "codes_required", "ack_required", "ready"].includes(phase);
  useEffect(() => { if (!active || !expires) return; const remaining = Date.parse(expires) - Date.now(); if (remaining > 2147483647) return; const timer = setTimeout(() => { clear(); setPhase("expired"); if (unknown) setError(text("deadline.unknown")); expiry.alert(text("expired.description")); }, Math.max(0, remaining)); return () => clearTimeout(timer); }, [active, expires, unknown]);
  const warning = useDeadlineWarning(active ? expires : null, announcer.announce, text("deadline.warning"));
  // Every phase replaces the controls that held focus: focus moves to the new phase's headline.
  const moved = useStepFocus(phase, undefined, arriving);
  useEffect(() => { if (phase !== "expired") expiry.clear(); }, [phase, expiry.clear]);
  useEffect(() => { if (switchConfirm) switchSection.current?.focus(); }, [switchConfirm]);
  async function perform(operation: () => Promise<void>, reconcile = false) {
    if (inFlight.current || unknown && !reconcile) return; inFlight.current = true; setBusy(true); const noted = alert.since();
    try { await operation(); }
    catch (failure) {
      if (!mounted.current) return;
      const status = failure instanceof ContractHttpError ? failure.status : 0, server = failure instanceof ContractHttpError ? failure.serverCode : null;
      const refusal = botCheckRefusal(failure);
      // The bot check refused the request step: nothing was started, so the form stays and says what to do.
      if (refusal !== null) setError(refusal === "rejected" ? t(resetCatalog, "error.botCheck.rejected") : t(resetCatalog, "error.botCheck.unavailable"));
      else if (status === 401 && server === "MFA_RECOVERY_PROOF_INVALID") { setCode(""); fieldError(PROOF_FIELD[phase] ?? null, text("error.proof")); }
      else if (status === 409 && server === "MFA_RECOVERY_ALREADY_WAITING") { clear(); setUnknown(false); setPhase("already_waiting"); }
      else if (status === 429) { setCode(""); setError(text("error.rate")); }
      // A finish link the server no longer accepts (also when re-checking after an unclear reply: it may have just finished).
      else if (status === 410 && finishing.current !== null) { clear(); setUnknown(false); setPhase("finish_closed"); }
      else if ([401, 403, 410].includes(status) && !switching.current && !reconcile) { clear(); setUnknown(false); setPhase("refused"); }
      else { setPassword(""); setCode(""); setUnknown(true); setError(text(switching.current ? "switch.unknown" : "error.unknown")); }
    } finally { inFlight.current = false; alert.settle(noted); if (mounted.current) { setPassword(""); setBusy(false); } }
  }
  // The finish link is only read here (nothing is spent); the server says whether the 24 hours are over.
  async function loadFinish() {
    if (!finishing.current) throw new Error("MFA_LINK_MISSING");
    const state = await client.finishStatus(finishing.current); if (!mounted.current) return;
    if (state.status === "waiting") { setNotBefore(state.not_before); setPhase("finish_wait"); } else { setExpires(state.expires_at); setPhase("finish_ready"); }
  }
  async function finish() {
    if (!finishing.current) throw new Error("MFA_LINK_MISSING");
    try { await client.finish(finishing.current, password); }
    catch (failure) { if (failure instanceof ContractHttpError && failure.serverCode === "MFA_RECOVERY_TOO_EARLY") { setPassword(""); await loadFinish(); return; } throw failure; }
    if (mounted.current) { clear(); setPhase("completed"); }
  }
  // Dates follow the reader's locale; every English writes the day first on the 24-hour clock (question 5), Romanian keeps the format it always had.
  const dateLocale = locale === "ro" ? "ro-RO" : sharedDateLocale(locale);
  const when = (value: string) => new Intl.DateTimeFormat(dateLocale, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  const submit = (operation: () => Promise<void>) => (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); if (phase === "email_link" && !ready) return; void perform(operation); };
  function showConfirmedCancellation() { clear(); switching.current = false; setPhase("cancelled"); setUnknown(false); setSwitchConfirm(false); setNotice(text("cancel.pause")); }
  const prefix = phase === "email_link" ? "link" : phase === "cancel_link" ? "cancel" : phase === "factor_required" ? "factor" : phase === "totp_required" ? "totp" : phase === "codes_required" || phase === "ack_required" ? "codes" : phase === "completed" ? "done" : phase === "finish_link" ? "finishCheck" : phase === "finish_wait" ? "finishWait" : phase === "finish_ready" ? "finish" : phase === "finish_closed" ? "finishClosed" : phase === "already_waiting" ? "alreadyWaiting" : phase;
  const disabled = busy || unknown;
  useEffect(() => { if (disabled || refocus.current === null) return; document.getElementById(refocus.current)?.focus(); refocus.current = null; });
  useEffect(() => { if (unknown && !busy && focusIsLost()) checkState.current?.focus(); }, [unknown, busy]);
  const invalid = (field: string) => error !== null && errorField === field;
  const describedBy = (field: string, hint?: string) => [hint, invalid(field) ? "mfa-error" : null].filter(Boolean).join(" ") || undefined;
  function openSwitch(event: { currentTarget: HTMLElement }) { switchOpener.current = event.currentTarget; setSwitchConfirm(true); }
  function download() { const value = new Blob([codes.join("\n") + "\n"], { type: "text/plain;charset=utf-8" }); const url = URL.createObjectURL(value); const a = document.createElement("a"); a.href = url; a.download = "recovery-codes.txt"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 0); setDownloaded(true); }
  // The way back and the other route under every step (30-auth.js ways). While a recovery is open the saved-code route first
  // closes it, so it is a button that opens the switch; once it is cancelled the route is gone.
  const ways = <Ways back={<a className="link" href="/login" onClick={clear}>{text("login")}</a>}>{active
    ? <RouteRow text={text("saved.link")} disabled={disabled} onClick={openSwitch} />
    : !unknown && phase !== "cancelled" ? <RouteRow href="/recover" onClick={clear} text={text("saved.link")} hint={text("saved.hint")} /> : null}</Ways>;
  const deadlineTime = expires ? <time dateTime={expires}>{new Intl.DateTimeFormat(dateLocale, { hour: "2-digit", minute: "2-digit" }).format(new Date(expires))}</time> : null;
  const requestNew = <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => { clear(); setUnknown(false); setError(null); setPhase("request"); }}>{text("expired.button")}</button>;
  // The request's lede is its first sentence; who it is for goes on the blue tint (RecoverAuthenticator).
  const [requestLede, requestNote] = firstSentence(text("request.description"), locale);
  const [doneUse, doneOld] = firstSentence(text("done.description"), locale);
  const [doneSame, doneWait] = firstSentence(text("done.hint"), locale);
  const waitingFacts = sentences(text("waiting.hint"), locale);
  const WAITING_ICONS: readonly IconName[] = ["shield", "mail", "key"];
  const waitDate = notBefore ? <WaitDate before={text("waiting.when")} date={<time dateTime={notBefore}><DateThenTime text={when(notBefore)} time={new Intl.DateTimeFormat(dateLocale, { timeStyle: "short" }).format(new Date(notBefore))} /></time>} /> : null;
  const HEADS: Partial<Record<Phase, IconName>> = { request: "phone", email_link: "lock", factor_required: "phone", totp_required: "phone", codes_required: "doc", ack_required: "doc", ready: "clock", finish_ready: "key", cancel_link: "out" };
  const headIcon = HEADS[phase];
  const head = headIcon === undefined ? null : { title: text(`${prefix}.title`), lede: phase === "request" ? requestLede : text(`${prefix}.description`), icon: headIcon };
  return <AuthScreen lang={locale} say={t(sayCatalog, "home.closingTitle")} head={head} focusTitle={moved} arriving={arriving}>
    {announcer.region}{expiry.region}
    {active && expires ? <Note kind="ask" icon="clock" title={<>{text("deadline")} {deadlineTime}</>}>{warning ? text("deadline.warning") : undefined}</Note> : null}
    {error ? <AuthAlert id="mfa-error" round={alert.round}>{error}</AuthAlert> : null}{notice ? <p className="t2" role="status">{notice}</p> : null}
    {phase === "finish_link" && error && !unknown ? <button className="btn wide authPrimary" type="button" disabled={busy} onClick={() => void perform(loadFinish)}>{text("finishCheck.retry")}</button> : null}
    {unknown && finishing.current !== null ? <button ref={checkState} className="btn out wide recoveryCancel" type="button" disabled={busy} onClick={() => void perform(loadFinish, true)}>{text("check.state")}</button> : null}
    {unknown && finishing.current === null ? <button ref={checkState} className="btn out wide recoveryCancel" type="button" disabled={busy} onClick={() => void perform(async () => { const state = await client.status(); if (!mounted.current) return; if (switching.current && state.status === "cancelled") { showConfirmedCancellation(); return; } if (state.status === "refused") { switching.current = false; setSwitchConfirm(false); apply(state); return; } apply(state); if (switching.current && !["completed", "cancelled", "refused"].includes(state.status)) { await client.cancelCurrent(); if (mounted.current) showConfirmedCancellation(); } }, true)}>{text("check.state")}</button> : null}
    {/* Opened from the ways or the bottom of the panel: focus moves to it, and Stay returns focus to its opener. A choice the
        person is asked to make, so it sits on the orange tint. */}
    {switchConfirm ? <section className="say au-agree recoveryStatus" ref={switchSection} tabIndex={-1} aria-label={text("switch.title")}><p>{text("cancel.pause")}</p><div className="row g8"><button className="btn" type="button" disabled={disabled} onClick={() => { switching.current = true; void perform(async () => { await client.cancelCurrent(); if (mounted.current) showConfirmedCancellation(); }); }}>{text("switch.confirm")}</button><button className="btn out" type="button" disabled={disabled} onClick={() => { setSwitchConfirm(false); switchOpener.current?.focus(); }}>{text("switch.stay")}</button></div></section> : null}
    {phase === "request" ? <>
      {requestNote ? <Note kind="tell">{requestNote}</Note> : null}
      <form className="au-form authForm" method="post" action="/recover-authenticator" onSubmit={submit(async () => {
        const proof = await botCheck.take();
        // A proof is single-use, whatever the answer: the widget starts over for the next try.
        try { await client.start(email.trim(), destination, ...withProof(proof)); } finally { botCheck.spent(); }
        if (mounted.current) { setEmail(""); setPhase("sent"); }
      })}>
        <div className="stack g16">
          <div className="field authField"><label className="label" htmlFor="mfa-email">{text("email")}</label><input className="input" id="mfa-email" name="email" type="email" autoComplete="email" required aria-invalid="false" disabled={disabled} value={email} onChange={event => setEmail(event.target.value)} aria-describedby="mfa-email-hint" /><p id="mfa-email-hint" className="help">{text("email.hint")}</p></div>
          <div className="field authField"><label className="label" htmlFor="mfa-destination">{text("destination")}</label><span className="selWrap"><select className="select mfaRecoveryDestination" id="mfa-destination" name="destination" disabled={disabled} value={destination} onChange={event => setDestination(event.target.value as "primary" | "backup")}><option value="primary">{text("destination.primary")}</option><option value="backup">{text("destination.backup")}</option></select><I.chev /></span><p className="help">{text("destination.hint")}</p></div>
        </div>
        <div className="stack g12">
          {botCheck.widget}
          <button className="btn wide authPrimary" disabled={disabled}>{busy ? text("working") : text("request.button")}</button>
          <p className="sm t2">{text("recognized.hint")}</p>
        </div>
      </form>
    </> : null}
    {phase === "sent" ? <Statement icon="mail" title={text("sent.title")} text={text("sent.description")} more={<p className="t2 recoveryStatus" role="status">{text("sent.hint")}</p>} acts={<button className="btn out wide authSecondary" type="button" onClick={() => setPhase("request")}>{text("sent.another")}</button>} /> : null}
    {phase === "email_link" ? <form className="au-form authForm" method="post" action="/recover-authenticator" onSubmit={submit(async () => { if (!ready) return; if (!link.current) throw new Error("MFA_LINK_MISSING"); const state = await client.exchange(link.current, password); if (mounted.current) { apply(state); setPassword(""); } })}>
      <div className={invalid("mfa-current-password") ? "field bad authField" : "field authField"}><label className="label" htmlFor="mfa-current-password">{text("password")}</label><input className="input" id="mfa-current-password" name="current-password" type="password" autoComplete="current-password" required disabled={disabled} value={password} onChange={event => setPassword(event.target.value)} aria-invalid={invalid("mfa-current-password")} aria-describedby={describedBy("mfa-current-password", "mfa-password-hint")} /><p id="mfa-password-hint" className="help">{text("password.hint")}</p></div>
      <div className="say au-agree"><Check className="authCheck" name="ready" required checked={ready} onChange={setReady} disabled={disabled}>{text("ready.device")}</Check></div>
      <div className="stack g12">
        <button className="btn wide authPrimary" disabled={disabled || !ready}>{busy ? text("working") : text("continue")}</button>
        <p className="sm t2">{text("recognized.hint")}</p>
      </div>
    </form> : null}
    {phase === "factor_required" ? <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => void perform(async () => { const factor = await client.beginFactor(); if (mounted.current) { setSecret(factor.secret); setUri(factor.otpauth_uri); setLabel(factor.account_label); setNotice(null); setPhase("totp_required"); } })}>{busy ? text("working") : text("factor.button")}</button> : null}
    {phase === "totp_required" ? <>
      <div className="panel au-qrRow recoverySetup"><SetupQr uri={uri} label={text("qr.label")} fallback={text("qr.fallback")} /><div className="stack g8"><p className="b">{label}</p><p className="sm t2">{text("setup.hint")}</p></div></div>
      <div className="field"><label className="label" htmlFor="mfa-setup-key">{text("setup.key")}</label><div className="panel tight au-key"><output id="mfa-setup-key" className="au-keyT au-keyLine recoverySetupKey">{secret}</output></div></div>
      <form className="stack g16 authForm" method="post" action="/recover-authenticator" onSubmit={submit(async () => { if (!/^[0-9]{6}$/.test(code)) { fieldError("mfa-new-code", text("error.code")); return; } await client.verifyFactor(code); if (mounted.current) { setCode(""); setSecret(""); setUri(""); setPhase("codes_required"); } })}><div className={invalid("mfa-new-code") ? "field bad authField" : "field authField"}><label className="label" htmlFor="mfa-new-code">{text("code")}</label><input className="input code" id="mfa-new-code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={12} required disabled={disabled} value={code} onChange={event => setCode(event.target.value.replace(/\s/g, ""))} aria-invalid={invalid("mfa-new-code")} aria-describedby={describedBy("mfa-new-code")} /></div><button className="btn wide authPrimary" disabled={disabled}>{busy ? text("working") : text("totp.button")}</button></form>
    </> : null}
    {phase === "codes_required" ? <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => void perform(async () => { const result = await client.generateCodes(); if (mounted.current) { setCodes(result.recovery_codes); setRecoveryAcknowledgementPending(true); setPhase("ack_required"); } })}>{text("codes.generate")}</button> : null}
    {phase === "ack_required" ? <>
      <div className="stack g12"><div className="recoveryCodes"><CodeColumns codes={codes} /></div><div className="row g8"><PressAct icon="download" down text={text("codes.download")} done={downloaded} disabled={disabled} onClick={download} /></div></div>
      <form className="stack g16 authForm" method="post" action="/recover-authenticator" onSubmit={submit(async () => { await client.acknowledge(ack.trim()); if (mounted.current) { setAck(""); setCodes([]); setRecoveryAcknowledgementPending(false); setPhase("ready"); } })}><div className={invalid("mfa-saved-code") ? "field bad authField" : "field authField"}><label className="label" htmlFor="mfa-saved-code">{text("codes.confirm")}</label><input className="input authRecoveryInput" id="mfa-saved-code" name="saved-code" autoComplete="off" spellCheck={false} required disabled={disabled} value={ack} onChange={event => setAck(event.target.value)} aria-invalid={invalid("mfa-saved-code")} aria-describedby={describedBy("mfa-saved-code")} /><p className="help">{text("codes.hint")}</p></div><button className="btn wide authPrimary" disabled={disabled}>{text("codes.button")}</button></form>
    </> : null}
    {phase === "ready" ? <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => void perform(async () => { const state = await client.complete(); if (mounted.current) { clear(); setNotBefore(state.not_before); setPhase("waiting"); } })}>{busy ? text("working") : text("ready.button")}</button> : null}
    {/* The 24-hour wait (RecoverAuthenticatorWait): the time it can finish, set large on the blue tint, and what follows as
        fact cards: the password the person will need is asked of them, so it is orange. */}
    {phase === "waiting" ? <Statement icon="clock" title={text("waiting.title")} text={text("waiting.description")} more={<div className="au-more recoveryStatus" role="status">{waitDate}<Facts items={waitingFacts.map((line, index) => ({ icon: WAITING_ICONS[index] ?? "info", kind: index === waitingFacts.length - 1 && waitingFacts.length > 1 ? "ask" as const : "tell" as const, text: line }))} /></div>} /> : null}
    {phase === "finish_wait" ? <Statement icon="clock" title={text("finishWait.title")} text={text("finishWait.description")} more={<div className="au-more recoveryStatus" role="status">{waitDate}</div>} /> : null}
    {phase === "finish_link" ? <Statement icon="refresh" kind="pair" run={busy} title={text("finishCheck.title")} text={text("finishCheck.description")} /> : null}
    {phase === "finish_ready" ? <form className="stack g16 authForm" method="post" action="/recover-authenticator" onSubmit={submit(finish)}><div className={invalid("mfa-finish-password") ? "field bad authField" : "field authField"}><label className="label" htmlFor="mfa-finish-password">{text("password")}</label><input className="input" id="mfa-finish-password" name="current-password" type="password" autoComplete="current-password" required disabled={disabled} value={password} onChange={event => setPassword(event.target.value)} aria-invalid={invalid("mfa-finish-password")} aria-describedby={describedBy("mfa-finish-password", "mfa-finish-password-hint")} /><p id="mfa-finish-password-hint" className="help">{text("password.hint")}</p></div><button className="btn wide authPrimary" disabled={disabled}>{busy ? text("working") : text("finish.button")}</button></form> : null}
    {phase === "finish_closed" ? <Statement icon="link" kind="ask" title={text("finishClosed.title")} text={text("finishClosed.description")} more={<p className="t2 recoveryStatus" role="status">{text("finishClosed.hint")}</p>} acts={requestNew} /> : null}
    {/* Done (RecoverAuthenticatorDone): what changed and what stays as fact cards; the wait for a fresh code is asked of them. */}
    {phase === "completed" ? <Statement icon="tick" kind="done" title={text("done.title")} text={doneUse} more={<div className="recoveryStatus" role="status"><Facts items={[...(doneOld ? [{ icon: "out" as const, text: doneOld }] : []), { icon: "lock", text: doneSame }, ...(doneWait ? [{ icon: "clock" as const, kind: "ask" as const, text: doneWait }] : [])]} /></div>} acts={<a className="btn wide authPrimary" href="/login" onClick={clear}>{text("login")}</a>} /> : null}
    {phase === "cancel_link" ? <button className="btn wide authPrimary" type="button" disabled={disabled} onClick={() => void perform(async () => { if (!cancellation.current) throw new Error("MFA_LINK_MISSING"); await client.cancel(cancellation.current); if (mounted.current) { clear(); setPhase("cancelled"); } })}>{text("cancel.button")}</button> : null}
    {phase === "cancelled" ? <Statement icon="tick" kind="done" title={text("cancelled.title")} text={text("cancelled.description")} /> : null}
    {phase === "expired" ? <Statement icon="clock" kind="ask" title={text("expired.title")} text={text("expired.description")} acts={requestNew} /> : null}
    {phase === "refused" ? <Statement icon="warn" kind="ask" title={text("refused.title")} text={text("refused.description")} acts={requestNew} /> : null}
    {phase === "already_waiting" ? <Statement icon="clock" title={text("alreadyWaiting.title")} text={text("alreadyWaiting.description")} /> : null}
    {active ? <button className="btn out wide authSecondary recoveryCancel" type="button" disabled={disabled} onClick={openSwitch}>{text("cancel")}</button> : null}
    {phase === "completed" ? null : ways}
  </AuthScreen>;
}
