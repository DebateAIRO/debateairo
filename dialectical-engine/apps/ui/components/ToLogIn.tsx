"use client";

import { useEffect, useState } from "react";
import { Says } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInHrefFor, currentReturnPath } from "@/lib/signInWayBack";

/**
 * Nobody is signed in: the page is on its way to the sign-in page, and says so. `started`: the caller has already sent
 * the page on its way (AuthGate, which shows this card only when the move takes long), so it is not started again here,
 * which would drop the request under way.
 */
export function ToLogIn({ catalog, started = false }: Readonly<{ catalog?: MessageCatalog | undefined; started?: boolean }>) {
  // V4 screen review (map-f6, wait-f1): the sign-in page gets the way back to this page (its path and query), so the
  // person lands on the same page afterwards; the sign-in page keeps only a path on this site (lib/returnPath.ts).
  const [signIn, setSignIn] = useState("/login");
  useEffect(() => {
    const href = signInHrefFor(currentReturnPath());
    setSignIn(href);
    if (!started) window.location.replace(href);
  }, [started]);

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
