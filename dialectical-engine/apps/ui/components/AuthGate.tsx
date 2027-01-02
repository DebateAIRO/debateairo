"use client";

import { useEffect, useState } from "react";
import { ageConfirmationHref, ageConfirmationRequired } from "@/lib/ageConfirmation";
import { LegalAcceptGate } from "@/components/billing/LegalAcceptGate";
import { COOKIE_SESSION_MARKER, validateSession } from "@/lib/contractClient";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { GateWaiting } from "@/components/GateWaiting";
import { ToLogIn } from "@/components/ToLogIn";
import { currentReturnPath, signInHrefFor } from "@/lib/signInWayBack";

const SESSION_MARKER = COOKIE_SESSION_MARKER;

/** How long the move to the sign-in page may take before the page says it is on its way (ToLogIn's card, with its own link). */
const SAYS_LEAVING_AFTER_MS = 1_000;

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
   * "Checking session…" line with its spinner (components/GateWaiting.tsx). The V4 map page passes a grey outline of itself.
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

  // Nobody is signed in: the page goes to the sign-in page at once, with the way back to itself, and the waiting view stays
  // as it is meanwhile. Only a move that takes long is said (ToLogIn's card): drawn at once, that card showed for a moment
  // between the waiting line and the sign-in page, a third screen in under a second.
  const leaving = !checking && !authenticated;
  const [leavingSlowly, setLeavingSlowly] = useState(false);
  useEffect(() => {
    if (!leaving) return undefined;
    window.location.replace(signInHrefFor(currentReturnPath()));
    const timer = window.setTimeout(() => setLeavingSlowly(true), SAYS_LEAVING_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  if (leaving && leavingSlowly) return <ToLogIn catalog={catalog} started />;
  const waiting = checking || leaving;
  if (legalGate) {
    // Paid plans L4: the page behind it is only reached once the session AND the age gate's one-time check have cleared.
    // The legal gate is drawn from the first render, holding its waiting view while the session is checked
    // (`sessionPending`): the view is then one element from the session check to the end of the status read. Drawn by
    // each gate in turn it was taken out and put in again between the two, so its spinner started over, its line was
    // read out twice, and a page's own `checkingView` began again.
    return (
      <LegalAcceptGate catalog={catalog} checkingView={checkingView} serverClear={serverChecks?.legalClear === true} sessionPending={waiting}>
        {waiting ? null : children(SESSION_MARKER)}
      </LegalAcceptGate>
    );
  }
  if (waiting) return checkingView !== undefined ? <>{checkingView}</> : <GateWaiting catalog={catalog} />;
  return <>{children(SESSION_MARKER)}</>;
}
