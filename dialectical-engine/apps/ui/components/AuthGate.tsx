"use client";

import { useEffect, useState } from "react";
import { ageConfirmationHref, ageConfirmationRequired } from "@/lib/ageConfirmation";
import { LegalAcceptGate } from "@/components/billing/LegalAcceptGate";
import { COOKIE_SESSION_MARKER, validateSession } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInHrefFor, currentReturnPath } from "@/lib/signInWayBack";
import { Says, Spinner } from "@/components/ui/kit";

const SESSION_MARKER = COOKIE_SESSION_MARKER;

/**
 * What the page's server already confirmed with the session cookie: the session is valid and the one-time age check is not
 * owed. `legalClear`: and the legal status read said nothing is to be accepted. Absent when the server could not confirm
 * all of that (no cookie, a failed read, the age check owed): the gate then checks in the browser, as it always did.
 */
export type ServerSessionChecks = Readonly<{ legalClear: boolean }>;

export function AuthGate({
  children,
  catalog,
  legalGate = true,
  checkingView,
  serverChecks
}: {
  children: (sessionMarker: string) => React.ReactNode;
  catalog?: MessageCatalog;
  /**
   * V4 screen review (map-f6): what shows while the session (and the legal status) is checked. Left out: the site's
   * "Checking session…" line, as before. The V4 map page passes a grey outline of itself.
   */
  checkingView?: React.ReactNode;
  /**
   * Paid plans L4: the accept screen covers the page unless this is false. /settings passes false, so
   * account deletion, consent withdrawal and sign-out never wait on accepting new documents; the
   * billing routes' own LEGAL_REACCEPTANCE_REQUIRED still stops a paid action there.
   */
  legalGate?: boolean;
  /**
   * The server's own answer to the checks below (see ServerSessionChecks). With it the page opens without asking the
   * server again, and the content is the first look: the server draws it into the page it sends, so it shows before the
   * page's scripts arrive (phone loading, 6 Dec 2026: on a phone connection the scripts take seconds, and the checking
   * view stood there for all of them). The browser's first render gets the same answer, so it equals the server's page.
   * The gate is a courtesy: every read behind it is scoped to the asker by the server.
   */
  serverChecks?: ServerSessionChecks | undefined;
}) {
  const confirmed = serverChecks !== undefined;
  const [authenticated, setAuthenticated] = useState(confirmed);
  const [checking, setChecking] = useState(!confirmed);
  useEffect(() => {
    if (confirmed) {
      setAuthenticated(true);
      setChecking(false);
      return;
    }
    let active = true;
    void validateSession().then(
      async () => {
        // Age gate: an account created before sign-up asked about age still owes the
        // one-time check, so the page waits behind "checking" while the interstitial loads.
        if (await ageConfirmationRequired()) {
          window.location.replace(ageConfirmationHref(`${window.location.pathname}${window.location.search}`));
          return;
        }
        if (active) {
          setAuthenticated(true);
          setChecking(false);
        }
      },
      () => {
        if (active) {
          setAuthenticated(false);
          setChecking(false);
        }
      }
    );
    return () => { active = false; };
  }, [confirmed]);

  // V4 screen review (map-f6, wait-f1): the sign-in page gets the way back to this page (its path and query), so the
  // person lands on the same page afterwards; the sign-in page keeps only a path on this site (lib/returnPath.ts).
  const [signIn, setSignIn] = useState("/login");
  useEffect(() => {
    if (checking || authenticated) return;
    const href = signInHrefFor(currentReturnPath());
    setSignIn(href);
    window.location.replace(href);
  }, [authenticated, checking]);

  if (checking) {
    return checkingView !== undefined
      ? <>{checkingView}</>
      // The session check's words with the small spinner beside them, as one status line read out once.
      : <div className="main slim"><p className="t2 row g8" role="status"><Spinner /><span>{t(catalog, "newDebate.checkingSession")}</span></p></div>;
  }
  if (authenticated) {
    // Paid plans L4: only reached once the session AND the age gate's one-time check have cleared.
    return legalGate
      ? (
        <LegalAcceptGate catalog={catalog} checkingView={checkingView} serverClear={serverChecks?.legalClear === true}>
          {children(SESSION_MARKER)}
        </LegalAcceptGate>
      )
      : <>{children(SESSION_MARKER)}</>;
  }

  // The design's gate (40-settings SettingsGate): a page that says one thing while it really is on its way, so the ring
  // turns. A plain link: /login may send a signed-in visitor on to ?next as a full page load (W11 fix 1).
  return (
    <div className="main slim">
      <div className="st-gate" role="status">
        <Says icon="lock" run tag="h1" cls="mid" title={t(catalog, "newDebate.redirectingToLogIn")}
          acts={<a className="btn" href={signIn}>{t(catalog, "newDebate.continueToLogIn")}</a>} />
      </div>
    </div>
  );
}
