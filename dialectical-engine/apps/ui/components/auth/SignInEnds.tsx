"use client";

import { useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AuthCatalogContext } from "@/components/AuthCatalogProvider";
import { announce } from "@/components/Toast";
import { I, Spinner } from "@/components/ui/kit";
import { createConsumerWebAuthnBrowser, type ConsumerWebAuthnBrowser } from "@/lib/consumerWebAuthn";
import { contractClient } from "@/lib/contractClient";
import { useChromeI18n } from "@/lib/i18n/I18nProvider";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { keepSignedIn, type KeepSignedInClient } from "@/lib/keepSignedIn";
import { keepReminderPlace, onSignInEnd, putReminderAway, signInReminder, type SignInReminder } from "@/lib/signInEnd";
import { useHoldNewVersion } from "@/lib/v3/newVersionLoad";

export type SignInEndsProps = Readonly<{
  reminder: SignInReminder; catalog: MessageCatalog; className?: string;
  client?: KeepSignedInClient; browser?: ConsumerWebAuthnBrowser;
}>;

const WHEN = { TODAY: "v4.signInAgain.ends.today", TOMORROW: "v4.signInAgain.ends.tomorrow", LATER: "v4.signInAgain.ends.day" } as const;

/**
 * Says when the sign-in ends, and keeps the person signed in with one press and the device's own check (lib/keepSignedIn.ts). When it goes with
 * the focus in it, the site's own rule keeps the place (lib/focusGuard.ts): the focus is never put on the button beside it, which would send.
 */
export function SignInEnds({ reminder, catalog, className, client = contractClient, browser: given }: SignInEndsProps) {
  const { locale } = useChromeI18n();
  const auth = useContext(AuthCatalogContext);
  const [browser] = useState(() => given ?? createConsumerWebAuthnBrowser());
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const flight = useRef(false);
  const live = useRef(true);
  // Nothing on the page shows the device's own window: a new version waits for it, and a link followed meanwhile keeps the page.
  useHoldNewVersion(checking, true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      browser.cancel();
    };
  }, [browser]);

  const title = t(catalog, WHEN[reminder.day], {
    day: formatDate(locale, reminder.endsAtMs, { weekday: "long" }),
    time: formatDate(locale, reminder.endsAtMs, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  });
  useEffect(() => { announce(title); }, [title]);

  const keep = async (): Promise<void> => {
    if (flight.current) return;
    flight.current = true;
    setChecking(true);
    setFailed(false);
    const kept = await keepSignedIn({ client, browser }).catch(() => false);
    flight.current = false;
    if (!live.current) return;
    setChecking(false);
    setFailed(!kept);
  };

  return (
    <div className={`note ask${className === undefined ? "" : ` ${className}`}`} role="group" aria-label={title} data-sign-in-ends={reminder.day}>
      <I.clock />
      <div className="stack g8">
        <div>
          <p className="b">{title}</p>
          <p className="t2">{t(catalog, "v4.signInAgain.ends.why")}</p>
        </div>
        {/* In the page before it says anything, so a screen reader hears it. */}
        <div role="alert" data-sign-in-ends-failed="">{failed && auth !== null ? <p className="t2">{t(auth, "auth.lockout.failed")}</p> : null}</div>
        <div className="row g8">
          {/* Never switched off while the device checks, so it keeps the focus; a second press does nothing. */}
          <button type="button" className="btn sm" aria-disabled={checking || undefined} aria-busy={checking || undefined} onClick={() => { void keep(); }} data-sign-in-keep="">
            {checking ? <Spinner /> : null}<span>{t(catalog, "v4.signInAgain.ends.keep")}</span>
          </button>
          <button type="button" className="btn quiet sm" onClick={putReminderAway} data-sign-in-later="">{t(catalog, "v4.signInAgain.ends.later")}</button>
        </div>
      </div>
    </div>
  );
}

/** The place for the reminder beside the work, on the last day only; empty at any other time. */
export function SignInEndsHere({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  const reminder = useSyncExternalStore(onSignInEnd, signInReminder, () => null);
  useEffect(() => keepReminderPlace(), []);
  return reminder?.lastDay === true ? <SignInEnds reminder={reminder} catalog={catalog} /> : null;
}
