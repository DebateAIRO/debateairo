"use client";
import { useEffect, useRef, useState } from "react";
import { ContractHttpError, type AuthMethodsResponse, type ContractClient, type DataExportStatus } from "@debateai/contract";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { useSelectedAuthCatalog } from "@/components/AuthShell";
import { SecurityConfirmation } from "@/components/auth/SecurityConfirmation";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { catalogLocale, type LocaleCode } from "@/lib/i18n/locales";
import { Beam, Facts, I, Note } from "@/components/ui/kit";
import { Sec, StDialog } from "@/components/settings/SettingsFrame";

export function refusalMessage(failure: unknown, catalog: MessageCatalog, locale: LocaleCode): string {
  if (!(failure instanceof ContractHttpError)) return t(catalog, "settings.export.unavailable");
  if (failure.code === "SESSION_REQUIRED" || failure.serverCode === "COOKIE_SESSION_REQUIRED"
    || failure.serverCode === "SESSION_REQUIRED") return t(catalog, "settings.export.sessionExpired");
  switch (failure.serverCode) {
    case "EXPORT_UNAVAILABLE": return t(catalog, "settings.export.unavailable");
    case "STEP_UP_REQUIRED": return t(catalog, "settings.export.notAuthorized");
    case "EXPORT_EMAIL_REQUIRED": return t(catalog, "settings.export.emailRequired");
    case "EXPORT_ACCOUNT_ERASING": return t(catalog, "settings.export.erasing");
    case "EXPORT_ACCOUNT_HELD": return t(catalog, "settings.export.held");
    case "EXPORT_IN_PROGRESS": return t(catalog, "settings.export.inProgress");
    case "EXPORT_RATE_LIMITED":
      return failure.retryAfterMs === null
        ? t(catalog, "settings.export.unavailable")
        : t(catalog, "settings.export.rateLimited", {
            time: formatDate(locale, new Date(Date.now() + failure.retryAfterMs).toISOString(),
              { dateStyle: "medium", timeStyle: "short" })
          });
    default: return t(catalog, "settings.export.unavailable");
  }
}

export function DataExportCard({ catalog, locale, client = contractClient }: {
  catalog: MessageCatalog;
  locale: LocaleCode;
  client?: ContractClient;
}) {
  const authCatalog = useSelectedAuthCatalog(locale);
  const [status, setStatus] = useState<DataExportStatus | null>(null);
  const [statusUnavailable, setStatusUnavailable] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [noMethod, setNoMethod] = useState(false);
  // The ways to confirm, read at the press before the dialog opens: the dialog is drawn with them, at its full size.
  const [knownMethods, setKnownMethods] = useState<AuthMethodsResponse | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const cardRef = useRef<HTMLElement>(null);
  const focusFromLink = useRef(false);
  // Cancel on the security check, or the request it confirmed, unmounts the focused control: focus goes back to
  // Export data, or to the card's heading while that button is disabled or gone (keyboard check 2026-10-22). With
  // no step-up method, Export data is replaced by the link to Security settings, and focus goes to that link.
  const heading = useRef<HTMLHeadingElement>(null);
  const requestButton = useRef<HTMLButtonElement>(null);
  const securityLink = useRef<HTMLAnchorElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!returnFocus.current) return;
    returnFocus.current = false;
    const back = requestButton.current;
    if (back && back.isConnected && !back.disabled) back.focus();
    else if (securityLink.current) securityLink.current.focus();
    else heading.current?.focus();
  });

  useEffect(() => {
    let active = true;
    let stopped = false;
    let timer: number | undefined;
    const stop = () => { stopped = true; window.clearInterval(timer); };
    const refresh = () => {
      // Signed out in another tab, or a session the server has ended: the read could only be refused, and each refusal
      // makes the browser forget the site password. The card stops asking and says the status cannot be read.
      if (holdsNoSession()) { stop(); setStatusUnavailable(true); return; }
      void client.readDataExportStatus().then(
        (next) => { if (active) { setStatus(next); setStatusUnavailable(false); } },
        (failure: unknown) => {
          if (!active) return;
          setStatusUnavailable(true);
          // A 401 stops the card only when the browser holds no session by then: the site's client has already removed
          // the readable cookie when the API said the session ended. With a session still held, the read left with the
          // old session cookie just before a security check replaced it, and the next read sends the new one.
          if (failure instanceof ContractHttpError && failure.status === 401 && holdsNoSession()) stop();
        }
      );
    };
    refresh();
    if (!stopped) timer = window.setInterval(refresh, 5_000);
    return () => { active = false; stop(); };
  }, [client]);

  async function beginConfirmation(fromLink = false): Promise<void> {
    focusFromLink.current = fromLink;
    setMessage(null);
    try {
      const methods = await client.authMethods();
      if (methods.available_step_up_methods.length === 0) {
        focusFromLink.current = false;
        returnFocus.current = !fromLink;
        setNoMethod(true);
        setConfirming(false);
      } else {
        setNoMethod(false);
        setKnownMethods(methods);
        setConfirming(true);
      }
    } catch {
      focusFromLink.current = false;
      setMessage(t(catalog, "settings.export.unavailable"));
    }
  }

  useEffect(() => {
    if (status === null && !statusUnavailable) return;
    const url = new URL(window.location.href);
    if (url.pathname !== "/settings" || url.searchParams.get("request-export") !== "1") return;
    url.searchParams.delete("request-export");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
    if (!statusUnavailable && status && (status.status === "NONE" || status.status === "FAILED" || status.status === "SENT")) {
      void beginConfirmation(true);
    }
  }, [status, statusUnavailable]);

  useEffect(() => {
    if (!confirming || !focusFromLink.current || !cardRef.current) return;
    const card = cardRef.current;
    card.scrollIntoView?.({ block: "center" });
    const focusFirstChoice = () => {
      const choice = card.querySelector<HTMLButtonElement>(".authSecurityConfirmation .authSecurityActions button");
      if (!choice) return false;
      choice.focus({ preventScroll: true });
      focusFromLink.current = false;
      return true;
    };
    if (focusFirstChoice()) return;
    const observer = new MutationObserver(() => { if (focusFirstChoice()) observer.disconnect(); });
    observer.observe(card, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [confirming]);

  async function request(grantToken: string): Promise<void> {
    returnFocus.current = true;
    setConfirming(false);
    setRequesting(true);
    setMessage(null);
    try {
      setStatus(await client.requestDataExport(grantToken, catalogLocale(locale)));
      setStatusUnavailable(false);
    } catch (failure) {
      setMessage(refusalMessage(failure, catalog, locale));
      try { setStatus(await client.readDataExportStatus()); setStatusUnavailable(false); }
      catch { setStatusUnavailable(true); }
    } finally {
      setRequesting(false);
    }
  }

  // The design's Export your data (40-settings `exportSec`): the sentence, the two conditions as facts, then the state
  // on a blue notice and the button. While an export is really being prepared a short thread travels the surface's edge.
  const preparing = !statusUnavailable && status?.status === "PREPARING";
  const offerRequest = status !== null && !statusUnavailable && (status.status === "NONE" || status.status === "FAILED" || status.status === "SENT") && !noMethod;
  const requestButton_ = offerRequest ? (
    <button className="btn out" type="button" ref={requestButton} disabled={requesting} onClick={() => { if (!confirming) void beginConfirmation(); }}>
      {requesting ? t(catalog, "settings.export.requesting")
        : status!.status === "SENT" ? t(catalog, "settings.export.requestAgain")
        : t(catalog, "settings.export.request")}
    </button>
  ) : null;
  return (
    <Sec id="export" title={t(catalog, "settings.export.title")} icon="download" headingId="export-heading" headingRef={heading}
      headingFocusable sectionRef={cardRef} cls={preparing ? "st-rel" : undefined} pre={preparing ? <Beam /> : null}>
      <p className="t2 read">{t(catalog, "settings.export.lead")}</p>
      <Facts cols="two" items={[
        { icon: "mail", text: t(catalog, "settings.export.factEmail") },
        { icon: "clock", text: t(catalog, "settings.export.factWindow") }
      ]} />
      {status === null && !statusUnavailable ? <p className="t2" role="status">{t(catalog, "settings.export.checking")}</p> : null}
      {statusUnavailable ? <Note kind="bad" role="status">{t(catalog, "settings.export.statusUnavailable")}</Note> : null}
      {preparing && status?.status === "PREPARING" ? (
        <div role="status"><Note kind="tell" icon="refresh">{t(catalog, "settings.export.preparing", {
          time: formatDate(locale, status.requested_at, { dateStyle: "medium", timeStyle: "short" })
        })}</Note></div>
      ) : null}
      {/* While it is prepared there is nothing to request: the design shows the button switched off, drawn, not pressable. */}
      {preparing ? <span className="btn out off" aria-hidden="true">{t(catalog, "settings.export.request")}</span> : null}
      {!statusUnavailable && status?.status === "SENT" ? <Note kind="tell" icon="mail" role="status">{t(catalog, "settings.export.sent", {
        time: formatDate(locale, status.requested_at, { dateStyle: "medium", timeStyle: "short" }),
        expires: formatDate(locale, status.expires_at, { dateStyle: "medium", timeStyle: "short" })
      })}</Note> : null}
      {!statusUnavailable && status?.status === "FAILED" ? <Note kind="bad" role="status">{t(catalog, "settings.export.failed")}</Note> : null}
      {noMethod && !statusUnavailable ? (
        <>
          <div className="note ask" role="status"><I.info /><div><p className="t2" id="export-no-method">{t(catalog, "settings.export.noMethod")}</p></div></div>
          <a className="btn out" href="/settings/security" ref={securityLink} aria-describedby="export-no-method">{t(catalog, "settings.security.title")}</a>
        </>
      ) : null}
      {offerRequest && status?.status === "SENT" ? (
        <div className="stack g8">{requestButton_}<p className="sm mut">{t(catalog, "settings.export.supersedes")}</p></div>
      ) : requestButton_}
      {confirming ? (
        <StDialog title={t(catalog, "settings.export.request")} sub={t(authCatalog, "auth.security.title")} titleId="export-check-title"
          returnFocusRef={heading} onClose={() => { returnFocus.current = true; setConfirming(false); setMessage(null); }}>
          <SecurityConfirmation catalog={authCatalog} client={client} authorization={{ action: "EXPORT_DATA" }}
            onError={() => setMessage(t(catalog, "settings.export.notAuthorized"))}
            onConfirmed={(result) => request(result.step_up_grant.token)}
            onCancel={() => { returnFocus.current = true; setConfirming(false); setMessage(null); }} knownMethods={knownMethods} />
        </StDialog>
      ) : null}
      {message ? <Note kind="bad" role="status">{message}</Note> : null}
    </Sec>
  );
}
