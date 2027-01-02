"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ContractHttpError,
  type AuthMethodsResponse,
  type ContractClient
} from "@debateai/contract";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import type { LocaleCode } from "@/lib/i18n/locales";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import {SecurityConfirmation,type SecurityConfirmationClient} from '@/components/auth/SecurityConfirmation';
import {useSelectedAuthCatalog} from '@/components/AuthShell';
import type {ConfirmedSecurityAction} from '@/lib/securityConfirmation';
import settingsEnglish from "@/messages/en/settings.json";
import { I, Note } from "@/components/ui/kit";
import { Sec, StDialog } from "@/components/settings/SettingsFrame";

/**
 * The phrase the reader must type to schedule deletion, in the reader's locale
 * (V 2026-09-26: "Translate it"). It is a UI gate only: the API's wire literal
 * `confirmation: "DELETE MY ACCOUNT"` (packages/contract/src/index.ts) is sent by
 * the contract client whatever the reader typed, and does not change.
 *
 * Matching: English stays EXACT, byte for byte as before (no trimming, no case
 * folding: "delete my account" or a trailing space is refused). Other locales
 * compare after trimming and Unicode NFC normalisation, case-insensitively via
 * toLocaleUpperCase(locale), because typed case is unreliable in scripts with
 * locale-specific casing and on mobile keyboards.
 *
 * After that fold, three spellings that native keyboards and writers use
 * interchangeably are made equal on both sides (fluency review REV-VKEYS):
 * Russian Ё/Е («учётную» typed «учетную»), Romanian cedilla Ş/Ţ (U+015E/U+0162)
 * for comma-below Ș/Ț (U+0218/U+021A), and Hindi chandrabindu ँ (U+0901) typed
 * as anusvara ं (U+0902). Nothing else is loosened.
 */
const NATIVE_VARIANTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/[\u0401\u0451]/g, "\u0415"], // Ё ё → Е
  [/[\u015E\u015F]/g, "\u0218"], // Ş ş → Ș
  [/[\u0162\u0163]/g, "\u021A"], // Ţ ţ → Ț
  [/\u0901/g, "\u0902"] // ँ → ं
];

export function confirmationPhraseMatches(typed: string, phrase: string, locale: LocaleCode): boolean {
  if (locale === "en") return typed === phrase;
  const fold = (value: string) => NATIVE_VARIANTS.reduce(
    (folded, [variant, canonical]) => folded.replace(variant, canonical),
    value.trim().normalize("NFC").toLocaleUpperCase(locale)
  );
  return fold(typed) === fold(phrase);
}

/**
 * "Type “DELETE MY ACCOUNT”": the words to type stand out in bold red (V 2026-12-29). The quote marks belong to the
 * translated sentence and keep its colour, so they do not read as part of what to type.
 */
export function ErasurePhraseLabel({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  // Without its variable the sentence keeps the {confirmation} mark: each language puts the phrase where it belongs.
  const [before = "", after = ""] = t(catalog, "settings.erasure.typeConfirmation").split("{confirmation}");
  return <>{before}<strong>{t(catalog, "settings.erasure.confirmationPhrase")}</strong>{after}</>;
}

type ErasureStatus = Awaited<ReturnType<ContractClient["readAccountErasure"]>>;
/**
 * `getBillingSubscription` is optional: without it (or with billing off, a 404) the panel says nothing about a plan.
 * The default client has it.
 */
type AccountErasureClient = Pick<ContractClient,
  "scheduleAccountErasure" | "readAccountErasure" | "cancelAccountErasure"
> & SecurityConfirmationClient & Partial<Pick<ContractClient, "getBillingSubscription">>;

function failureMessage(failure: unknown, catalog: MessageCatalog): string {
  if (failure instanceof ContractHttpError
    && failure.serverCode === "ACCOUNT_NOTIFICATION_CHANNEL_REQUIRED") {
    return t(catalog, "settings.erasure.notificationChannelRequired");
  }
  if (failure instanceof ContractHttpError && failure.code === "SESSION_REQUIRED") {
    return t(catalog, "settings.erasure.sessionExpired");
  }
  return t(catalog, "settings.erasure.notAuthorized");
}

export function AccountErasureControls({
  client = contractClient,
  catalog = settingsEnglish,
  locale = "en"
}: Readonly<{
  client?: AccountErasureClient;
  catalog?: MessageCatalog;
  locale?: LocaleCode;
}>) {
  const [status, setStatus] = useState<ErasureStatus | null>(null);
  const authCatalog=useSelectedAuthCatalog(locale),[confirming,setConfirming]=useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // W7 (P2-I10): an ACTIVE paid plan keeps working until the deletion runs; the panel says so in one sentence.
  const [paidPlanLive, setPaidPlanLive] = useState(false);
  const confirmationPhrase = t(catalog, "settings.erasure.confirmationPhrase");
  const confirmed = confirmationPhraseMatches(confirmation, confirmationPhrase, locale);
  // Once the phrase is typed right the next step is the identity check, so the account's ways to confirm are read then:
  // the check's dialog opens with them, at its full size. Not read in time, or not readable: the dialog reads them itself.
  const [knownMethods, setKnownMethods] = useState<AuthMethodsResponse | null>(null);
  useEffect(() => {
    if (!confirmed) return;
    let active = true;
    void Promise.resolve().then(() => (client.authMethods ?? contractClient.authMethods)()).then(
      (methods) => { if (active) setKnownMethods(methods); },
      () => { /* The check says so itself when they cannot be read. */ }
    );
    return () => { active = false; };
  }, [client, confirmed]);
  // Cancel on the security check, a scheduled deletion and its cancellation each remove (or disable) the focused
  // control: focus goes back to the control that started the step, or to the card's heading when it is gone.
  const heading = useRef<HTMLHeadingElement>(null);
  const confirmationBox = useRef<HTMLInputElement>(null);
  /* A phrase typed but not matching marks the box wrong once Schedule deletion was pressed with it (not while the
     person is still typing it, round 4 review). The box's label already says what to type. */
  const [attempted, setAttempted] = useState(false);
  const mistyped = attempted && confirmation.trim() !== "" && !confirmed;
  const opener = useRef<HTMLElement | null>(null);
  const returnFocus = useRef(false);
  useEffect(() => {
    if (!returnFocus.current || busy) return;
    returnFocus.current = false;
    const back = opener.current;
    if (back && back !== document.body && back.isConnected && !back.matches(":disabled")) back.focus();
    else heading.current?.focus();
  });
  function rememberOpener(): void {
    const focused = document.activeElement;
    opener.current = focused instanceof HTMLElement ? focused : null;
  }

  useEffect(() => {
    if (client.getBillingSubscription === undefined) return;
    let active = true;
    client.getBillingSubscription().then(
      (current) => { if (active) setPaidPlanLive(current.subscription?.status === "ACTIVE"); },
      // Billing off (404) or a failed read: no sentence about a plan the page cannot see.
      () => { if (active) setPaidPlanLive(false); }
    );
    return () => { active = false; };
  }, [client]);

  useEffect(() => {
    let active = true;
    let stopped = false;
    let timer: number | undefined;
    let processing = false;
    const stop = () => { stopped = true; window.clearInterval(timer); };
    const unavailable = t(catalog, "settings.erasure.statusUnavailable");
    // A good read clears only this poll's own "unavailable" line. A confirmation or an error from
    // the reader's last action stays until they act again, so a screen reader has time to read it.
    const refresh = () => {
      // Signed out in another tab, or a session the server has ended: the read could only be refused, and each refusal
      // makes the browser forget the site password, so the poll stops. Not while a deletion is processing: the account
      // is suspended then, so every other read is refused and the website may already have dropped its readable
      // session cookie, but the API still answers this one read for the session that scheduled the deletion.
      if (holdsNoSession() && !processing) { stop(); setMessage(unavailable); return; }
      void client.readAccountErasure().then(
        (current) => {
          if (!active) return;
          processing = current.status === "PROCESSING";
          setStatus(current); setMessage((shown) => (shown === unavailable ? null : shown));
        },
        (failure: unknown) => {
          if (!active) return;
          setMessage(unavailable);
          // A 401 stops the poll only when the browser holds no session by then: the site's client has already removed
          // the readable cookie when the API said the session ended. With a session still held, the read left with the
          // old session cookie just before a security check replaced it, and the next read sends the new one.
          if (failure instanceof ContractHttpError && failure.status === 401 && holdsNoSession()) stop();
        }
      );
    };
    refresh();
    if (!stopped) timer=window.setInterval(()=>{ void refresh(); },5_000);
    return () => { active = false; stop(); };
  }, [catalog, client]);

  async function schedule(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (busy) return;
    /* Keyboard audit round 4: Schedule deletion stays in the Tab order (aria-disabled) until the phrase is typed right;
       a press goes to the box. */
    if (!confirmed) { setAttempted(true); confirmationBox.current?.focus(); return; }
    rememberOpener();
    setConfirming(true);
  }
  async function scheduleConfirmed(result:ConfirmedSecurityAction):Promise<void> {
    if(!confirmed)return;
    setBusy(true);setMessage(null);
    try {
      const grant=result.step_up_grant;
      const scheduled = await client.scheduleAccountErasure(grant.token);
      setStatus(scheduled);
      setConfirming(false);
      returnFocus.current = true;
      setConfirmation("");
      setMessage(t(catalog, "settings.erasure.scheduled"));
    } catch (failure) {
      setMessage(failureMessage(failure, catalog));
    } finally {
      setBusy(false);
    }
  }

  async function cancel(): Promise<void> {
    if (busy) return;
    rememberOpener();
    setBusy(true);
    setMessage(null);
    try {
      const current=status !== null && status.status !== "NONE" ? status : null;
      if (current===null || current.status==="PROCESSING") return;
      await client.cancelAccountErasure(current.cancellation_ref);
      setStatus({ status: "NONE" });
      setMessage(t(catalog, "settings.erasure.cancelled"));
    } catch {
      setMessage(t(catalog, "settings.erasure.cancelFailed"));
    } finally {
      returnFocus.current = true;
      setBusy(false);
    }
  }

  const scheduled = status !== null && status.status !== "NONE" ? status : null;

  // The design's Delete account (40-settings `deleteSec`): last and set apart, a red tile on its head, the three legal
  // paragraphs, then the phrase and the red button; scheduled, the result is said on the red tint with the date in bold.
  // It stays plain: no lift, no lean, no threads.
  const statusLine = scheduled === null ? null : t(catalog, "settings.erasure.status", {
    status: scheduled.status,
    time: formatDate(locale, scheduled.execute_at, { dateStyle: "medium", timeStyle: "short" })
  });
  const scheduledNow = message === t(catalog, "settings.erasure.scheduled");
  return (
    <Sec id="delete" title={t(catalog, "settings.erasure.title")} icon="trash" kind="bad" cls="st-apart"
      headingId="account-deletion-heading" headingRef={heading} headingFocusable>
      <div className="stack g12 t2 read">
        <p>{t(catalog, "settings.erasure.hint")} {t(catalog, "settings.erasure.endsContract")}</p>
        <p data-erasure-data-warning="">{t(catalog, "settings.erasure.dataWarning")}</p>
        {paidPlanLive ? <p data-erasure-paid-plan="">{t(catalog, "settings.erasure.paidPlan")}</p> : null}
      </div>
      {status === null
        ? <p className="t2">{t(catalog, "settings.erasure.checking")}</p>
        : null}
      {scheduled !== null ? (
        <>
          <div className="note bad" role="status">
            <I.clock />
            <div>
              {scheduledNow ? <p>{message}</p> : null}
              <p className="b">{statusLine}</p>
            </div>
          </div>
          {scheduled.status === "PROCESSING" ? (
            <p className="t2">{t(catalog, "settings.erasure.processing")}</p>
          ) : (
            <button type="button" className="btn" disabled={busy} onClick={() => { void cancel(); }}>
              {busy
                ? t(catalog, "settings.erasure.cancelling")
                : t(catalog, "settings.erasure.cancel")}
            </button>
          )}
        </>
      ) : status !== null ? (
        <form className="stack" noValidate onSubmit={(event) => void schedule(event)}>
          <div className="st-phrase">
            <div className={mistyped ? "field bad" : "field"}>
              <label className="label" htmlFor="account-deletion-confirmation" id="account-deletion-confirmation-label">
                <ErasurePhraseLabel catalog={catalog} />
              </label>
              <input
                id="account-deletion-confirmation"
                className="input"
                ref={confirmationBox}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                autoComplete="off"
                spellCheck={false}
                required aria-invalid={mistyped}
              />
            </div>
          </div>
          <button
            type="submit"
            className="btn danger"
            disabled={busy}
            aria-disabled={!confirmed || undefined}
          >
            {busy
              ? t(catalog, "settings.erasure.authorizing")
              : t(catalog, "settings.erasure.schedule")}
          </button>
        </form>
      ) : null}
      {confirming && scheduled === null && status !== null ? (
        <StDialog title={t(catalog, "settings.erasure.schedule")} sub={t(authCatalog, "auth.security.title")} titleId="erasure-check-title"
          returnFocusRef={heading} onClose={() => { returnFocus.current = true; setConfirming(false); }}>
          {/* The design's identity check (SettingsCheckCode): a refused password or code is said inside the dialog, on the
              red tint above the fields, so the check says it itself (no onError); a refused schedule is said in the section. */}
          <SecurityConfirmation catalog={authCatalog} client={client} authorization={{action:'DELETE_ACCOUNT'}} disabled={!confirmed}
            onConfirmed={scheduleConfirmed}
            onCancel={()=>{returnFocus.current=true;setConfirming(false);}} knownMethods={knownMethods}/>
        </StDialog>
      ) : null}
      {message && !scheduledNow
        ? <Note kind={message === t(catalog, "settings.erasure.cancelled") ? "tell" : "bad"} role="status">{message}</Note>
        : null}
    </Sec>
  );
}
