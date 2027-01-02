"use client";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { ContractHttpError, createBackupEmailClient, type BackupEmailClient } from "@debateai/contract";
import { AuthScreen, AuthAlert, Statement, Ways, firstSentence } from "@/components/auth/AuthParts";
import { useHeldError } from "@/components/auth/useHeldError";
import { useLinkArrival } from "@/components/auth/useLinkArrival";
import { dropFragment } from "@/lib/spentFragment";
import { Facts } from "@/components/ui/kit";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { OkTag, Sec } from "@/components/settings/SettingsFrame";
import { I } from "@/components/ui/kit";
import { API_BASE } from "@/lib/contractClient";
import { focusIsLost } from "@/lib/focusGuard";
import { useMfaRecoveryCatalog } from "@/components/MfaRecoveryCatalog";
import type { LocaleCode } from "@/lib/i18n/locales";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { pageFetch } from "@/lib/pageAccount";
import en from "@/messages/en/mfa-recovery.json";
const browserClient = createBackupEmailClient(pageFetch as typeof fetch, API_BASE);
// The card reads the catalogue its route serves (MfaRecoveryCatalogProvider); `locale` stays accepted for callers.
export function BackupEmailVerification({ client = browserClient }: Readonly<{ locale?: string; client?: BackupEmailClient }>) {
  const catalog = useMfaRecoveryCatalog();
  const [state, setState] = useState<Awaited<ReturnType<BackupEmailClient["status"]>> | null>(null), [password, setPassword] = useState(""), [code, setCode] = useState(""), [busy, setBusy] = useState(false), [notice, setNotice] = useState<string | null>(null), [error, setError] = useState<string | null>(null);
  const [unknown, setUnknown] = useState(false);
  const mounted = useRef(true), inFlight = useRef(false); const text = (key: string) => t(catalog, key);
  // Keyboard audit 2026-11-12 (AUTH-13): with no clear answer the form stays off and Check, above it, is the one way on;
  // focus goes to it, unless the person has already moved on.
  const checkButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (unknown && !busy && focusIsLost()) checkButton.current?.focus(); }, [unknown, busy]);
  useEffect(() => { mounted.current = true; void client.status().then(value => { if (mounted.current) setState(value); }).catch(() => { if (mounted.current) setError(text("backup.error")); }); return () => { mounted.current = false; }; }, [client]);
  async function send(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (inFlight.current || unknown) return; if (!/^[0-9]{6}$/.test(code)) { setError(text("error.code")); return; } inFlight.current = true; setBusy(true); setError(null); try { await client.startVerification(password, code); if (mounted.current) setNotice(text("backup.sent")); } catch (failure) { if (mounted.current) { const expected = failure instanceof ContractHttpError && (failure.status === 400 || failure.status === 401 || failure.status === 403 || failure.status === 410 || failure.status === 429); setUnknown(!expected); setError(text(expected ? "error.proof" : "backup.error")); } } finally { inFlight.current = false; if (mounted.current) { setPassword(""); setCode(""); setBusy(false); } } }
  // The design's backup section (40-settings `backup`): a blue tile (we are telling you), what it is for, the address
  // with its state as a small label; while it is not confirmed, the password and code that send the link.
  const status = state ? text(`backup.${state.status}`) : null;
  return <Sec id="backup" headingId="backup-email-title" title={text("backup.title")} icon="copy" kind="tell" headingFocusable>
    <p className="t2 read">{text("backup.description")}</p>
    {state?.email ? <p className="row g12"><span className="b">{state.email}</span>{state.status === "verified" ? <span role="status"><OkTag>{status}</OkTag></span> : state.status === "pending" ? <span className="tag ask" role="status">{status}</span> : null}</p> : null}
    {state && (!state.email || state.status === "unavailable") ? <p className="t2" role="status">{status}</p> : null}
    {error ? <div className="note bad"><I.warn /><div><p className="t2" role="alert">{error}</p></div></div> : null}
    {notice ? <div className="note tell"><I.mail /><div><p className="t2" role="status">{notice}</p></div></div> : null}
    {unknown ? <button ref={checkButton} className={busy ? "btn out off" : "btn out"} type="button" disabled={busy} onClick={() => { setBusy(true); void client.status().then(value => { if (mounted.current) { setState(value); setUnknown(false); setError(null); } }).catch(() => { if (mounted.current) setError(text("backup.error")); }).finally(() => { if (mounted.current) setBusy(false); }); }}>{text("backup.check")}</button> : null}
    {state?.status === "pending" ? <form className="stack st-backupForm" method="post" action="/settings" onSubmit={send}>
      <div className="grid2">
        <div className="field"><label className="label" htmlFor="backup-current-password">{text("password")}</label><input className="input" id="backup-current-password" name="backup-password" type="password" autoComplete="current-password" required aria-invalid="false" disabled={busy || unknown} value={password} onChange={event => setPassword(event.target.value)} /></div>
        <div className="field"><label className="label" htmlFor="backup-current-code">{text("backup.code")}</label><input className="input code" id="backup-current-code" name="backup-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={12} required aria-invalid="false" disabled={busy || unknown} value={code} onChange={event => setCode(event.target.value.replace(/\s/g, ""))} /></div>
      </div>
      <button className={busy || unknown ? "btn out off" : "btn out"} disabled={busy || unknown}>{busy ? text("working") : text("backup.button")}</button>
    </form> : null}
  </Sec>;
}
export function BackupEmailConfirmation({ catalog = en, locale = "en", client = browserClient }: Readonly<{ catalog?: MessageCatalog; locale?: LocaleCode; client?: BackupEmailClient }>) {
  const token = useRef<string | null>(null), mounted = useRef(true), inFlight = useRef(false); const [phase, setPhase] = useState<"link" | "done" | "expired">("expired"), [busy, setBusy] = useState(false), [unknown, setUnknown] = useState(false); const alert = useHeldError(), { error } = alert; const text = (key: string) => t(catalog, key);
  // Keyboard audit 2026-11-12 (AUTH-13): the outcome replaces Continue under a new headline; focus lands on it.
  const [moved, setMoved] = useState(false);
  // The emailed link is read before the first paint (linkArrival.tsx): the server cannot see it, so its page says the
  // link is unavailable, which a good link must never show.
  const { arriving, arrived } = useLinkArrival();
  useLayoutEffect(() => { mounted.current = true; const hash = location.hash.slice(1); if (hash) { dropFragment(window); const entries = [...new URLSearchParams(hash).entries()]; if (entries.length === 1 && entries[0]![0] === "token" && /^[A-Za-z0-9_-]{43}$/.test(entries[0]![1])) { token.current = entries[0]![1]; setPhase("link"); } } arrived(); return () => { mounted.current = false; queueMicrotask(() => { if (!mounted.current) token.current = null; }); }; }, []);
  async function confirm() { if (inFlight.current || !token.current) return; inFlight.current = true; setBusy(true); const noted = alert.since(); try { await client.confirm(token.current); if (mounted.current) { token.current = null; setUnknown(false); setPhase("done"); setMoved(true); } } catch (failure) { if (!mounted.current) return; if (failure instanceof ContractHttpError && [401, 403, 410].includes(failure.status)) { token.current = null; setPhase("expired"); setUnknown(false); setMoved(true); } else { setUnknown(true); alert.say(text("backup.confirm.unknown")); } } finally { alert.settle(noted); inFlight.current = false; if (mounted.current) setBusy(false); } }
  const { catalog: chrome } = useChromeI18n();
  // The link opened (BackupEmail): what it does, and what stays the same as a fact card; the way on is Continue.
  const [linkLede, linkSame] = firstSentence(text("backup.link.description"), locale);
  const back = <a className="link" href="/settings">{text("backup.settings")}</a>;
  // One card for all three: its words and its mark change in place, and it keeps its top (`step`), so the result does not
  // arrive as a second card at another height.
  const card = phase === "link" ? { icon: "mail" as const, kind: "ask" as const, title: text("backup.link.title"), text: linkLede, more: linkSame ? <Facts items={[{ icon: "lock", text: linkSame }]} /> : undefined,
      acts: <button className="btn wide authPrimary" type="button" disabled={busy} onClick={() => void confirm()}>{busy ? text("working") : unknown ? text("backup.confirm.check") : text("continue")}</button> }
    : phase === "done" ? { icon: "tick" as const, kind: "done" as const, title: text("backup.done.title"), text: text("backup.done.description"), acts: <a className="btn out wide" href="/settings">{text("backup.settings")}</a> }
    : { icon: "link" as const, kind: "ask" as const, title: text("backup.expired.title"), text: text("backup.expired.description") };
  return <AuthScreen lang={locale} say={t(chrome, "home.closingTitle")} focusTitle={moved} arriving={arriving} step="link">
    {error ? <AuthAlert round={alert.round}>{error}</AuthAlert> : null}
    <Statement {...card} />
    {phase === "done" ? null : <Ways back={back} />}
  </AuthScreen>;
}
