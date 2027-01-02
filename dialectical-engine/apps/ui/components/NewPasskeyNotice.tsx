"use client";

import { useEffect, useRef, useState } from "react";
import type { ContractClient, NewPasskeysResponse } from "@debateai/contract";
import { contractClient, holdsNoSession } from "@/lib/contractClient";
import { announce } from "@/components/Toast";
import { I } from "@/components/ui/kit";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { formatDate, t } from "@/lib/i18n/translate";

export type NewPasskeyNoticeClient = Pick<ContractClient, "readNewPasskeys" | "trustNewPasskey" | "removeNewPasskey" | "authMethods" | "switchOffEmailCodes">;

/** How long the line that says a passkey is now trusted stays before the notice goes. */
const TRUSTED_LINE_MS = 8_000;

type Stage = "ask" | "trusted" | "removed" | "switchedOff";

/**
 * A passkey was added to the account after a sign-in with an emailed code, from a session other than this one. Every
 * signed-in page reads that once when it loads (a light read) and, when there is one, says so under the top bar: when it
 * was added, "It was me" if it was the person, "Remove it" if not. What each button does follows what the site says
 * this session may do: act at once; or lead to the passkey's row in Settings → Security, where confirming it is you
 * comes first; or, when neither can be done from here, a link to Settings → Security, which says where they can be.
 *
 * After "It was me" it says the passkey is now trusted and goes. After "Remove it" it says what that means: someone knew
 * the password and could read the mailbox, so switch off emailed codes (a button, while they are on) and change the
 * passwords. A failed or slow read shows nothing, and nothing is drawn or reserved until a passkey is to be shown, so a
 * page without one never moves. Signed-out pages never ask. Nothing is kept in the browser: the notice comes back on the
 * next page until the person answers it.
 */
export function NewPasskeyNotice({ sessionHint, client = contractClient }: Readonly<{
  /** What the server saw of the session (the layout reads the session cookie). Only "IN" reads anything. */
  sessionHint?: "IN" | "OUT";
  client?: NewPasskeyNoticeClient;
}>) {
  const { catalog, locale } = useChromeI18n();
  const [answer, setAnswer] = useState<NewPasskeysResponse | null>(null);
  const [stage, setStage] = useState<Stage>("ask");
  const [emailCodesOn, setEmailCodesOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const flight = useRef(false);
  const active = useRef(true);
  const box = useRef<HTMLElement>(null);
  const message = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    active.current = true;
    if (sessionHint !== "IN" || holdsNoSession()) return () => { active.current = false; };
    void Promise.resolve()
      .then(() => client.readNewPasskeys())
      .then((value) => {
        if (!active.current || value.passkeys.length === 0) return;
        setAnswer(value);
      }, () => { /* Nothing is shown when the read fails. */ });
    return () => { active.current = false; };
  }, [sessionHint, client]);

  const passkey = answer?.passkeys[0] ?? null;
  const date = (iso: string) => formatDate(locale, iso, { dateStyle: "long" });

  // Said once when it appears, and once at each answer; focus follows the person's press to the line that answers it.
  useEffect(() => {
    if (!passkey) return;
    if (stage === "ask") announce(t(catalog, "chrome.newPasskey.title", { date: date(passkey.created_at) }));
    else {
      announce(message.current?.textContent ?? "");
      message.current?.focus();
    }
  }, [passkey?.factor_id, stage]);

  // "It was me" answered: the line stays a moment, then this passkey's notice goes (the next one shows, if any).
  useEffect(() => {
    if (stage !== "trusted") return;
    const timer = window.setTimeout(next, TRUSTED_LINE_MS);
    return () => window.clearTimeout(timer);
  }, [stage]);

  /** This passkey's notice is done: the next new passkey's shows, or the notice goes, giving focus to the page. */
  function next() {
    const focusInside = !!box.current?.contains(document.activeElement);
    setError(null);
    setStage("ask");
    setAnswer((value) => value && value.passkeys.length > 1 ? { ...value, passkeys: value.passkeys.slice(1) } : null);
    // Focus goes to the page without scrolling it: the page has just moved up into the notice's place, and a second jump
    // to the page's top edge would follow it.
    if (focusInside) window.setTimeout(() => document.getElementById("main-content")?.focus({ preventScroll: true }), 0);
  }

  async function run(work: () => Promise<void>) {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch {
      if (active.current) setError(t(catalog, "chrome.newPasskey.failed"));
    } finally {
      flight.current = false;
      if (active.current) setBusy(false);
    }
  }

  if (!answer || !passkey) return null;
  const { trust, remove } = answer.actions;
  const settingsHref = `/settings/security#passkey-${passkey.factor_id}`;
  const trustWords = t(catalog, "chrome.newPasskey.itWasMe");
  const removeWords = t(catalog, "chrome.newPasskey.removeIt");
  const question = trust === "not_available" && remove === "not_available" ? t(catalog, "chrome.newPasskey.askElsewhere")
    : trust === "after_confirmation" && remove === "after_confirmation" ? t(catalog, "chrome.newPasskey.askInSettings", { trust: trustWords, remove: removeWords })
    : t(catalog, "chrome.newPasskey.ask", { trust: trustWords, remove: removeWords });

  const trustNow = () => void run(async () => {
    await client.trustNewPasskey(passkey.factor_id);
    if (active.current) setStage("trusted");
  });
  const removeNow = () => void run(async () => {
    await client.removeNewPasskey(passkey.factor_id);
    // Whether to offer switching emailed codes off: only while they are on, as far as the account says.
    let on = false;
    try { on = (await client.authMethods()).email_codes === "on"; } catch { on = false; }
    if (!active.current) return;
    setEmailCodesOn(on);
    setStage("removed");
  });
  const switchOff = () => void run(async () => {
    await client.switchOffEmailCodes();
    if (active.current) setStage("switchedOff");
  });
  const close = <button type="button" className="btn out sm" onClick={next}>{t(catalog, "chrome.newPasskey.close")}</button>;

  return (
    <section className="note ask newPasskeyNotice" ref={box} aria-label={t(catalog, "chrome.newPasskey.label")} data-new-passkey-notice={stage}>
      <I.key />
      <div className="stack g8">
        {stage === "ask" ? <>
          <p className="t2 b">{t(catalog, "chrome.newPasskey.title", { date: date(passkey.created_at) })}</p>
          <p className="t2">{question}</p>
        </> : stage === "trusted" ? <p className="t2" ref={message} tabIndex={-1}>{t(catalog, "chrome.newPasskey.trusted")}</p>
          : stage === "removed" ? <p className="t2" ref={message} tabIndex={-1}>{t(catalog, "chrome.newPasskey.removed")} {t(catalog, emailCodesOn ? "chrome.newPasskey.removedAdvice" : "chrome.newPasskey.removedAdviceOff")}</p>
          : <p className="t2" ref={message} tabIndex={-1}>{t(catalog, "chrome.newPasskey.switchedOff")}</p>}
        {error ? <p className="t2" role="alert">{error}</p> : null}
        {stage === "ask" ? <div className="row g8 wrap">
          {/* Both answers are drawn alike: a highlighted "It was me" would invite a press from someone who did not add the passkey. */}
          {trust === "now" ? <button type="button" className="btn out sm" disabled={busy} onClick={trustNow}>{trustWords}</button>
            : trust === "after_confirmation" ? <a className="btn out sm" href={settingsHref}>{trustWords}</a> : null}
          {remove === "now" ? <button type="button" className="btn out sm" disabled={busy} onClick={removeNow}>{removeWords}</button>
            : remove === "after_confirmation" ? <a className="btn out sm" href={settingsHref}>{removeWords}</a> : null}
          {trust === "not_available" || remove === "not_available" ? <a className="btn out sm" href={settingsHref}>{t(catalog, "chrome.newPasskey.openSettings")}</a> : null}
        </div> : stage === "removed" ? <div className="row g8 wrap">
          {emailCodesOn ? <button type="button" className="btn sm" disabled={busy} onClick={switchOff}>{t(catalog, "chrome.newPasskey.switchOff")}</button> : null}
          {close}
        </div> : stage === "switchedOff" ? <div className="row g8">{close}</div> : null}
      </div>
    </section>
  );
}
