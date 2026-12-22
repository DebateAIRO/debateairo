"use client";

import { useEffect, useRef } from "react";
import { onConversationReset } from "@/components/support/sessionChange";
import { holdsNoSession } from "@/lib/contractClient";
import { askWhoWaits } from "@/lib/signInWindow";

/*
 * On the sign-in page and on the page Google leads back to: when another page of the site waits for this sign-in (it opened this window,
 * components/v4/V4SignInWindow.tsx), the window closes itself as soon as the person is signed in, and they are back on that page. A tab the
 * person opened themselves is never closed: browsers close only a window a page opened.
 */
export function SignInWindowCloser() {
  // Google's way back also ends here for a new account, whose recovery codes come next: that window is not closed. The address is read as
  // the page first draws, before the flow on it takes it away.
  const signingIn = useRef(typeof window !== "undefined"
    && (window.location.pathname === "/login" || new URLSearchParams(window.location.hash.slice(1)).get("kind") === "login"));
  useEffect(() => {
    if (!signingIn.current) return undefined;
    let waited = false;
    const stopAsking = askWhoWaits(() => { waited = true; });
    // A sign-out elsewhere is announced the same way, and leaves no session here: the window stays for the sign-in.
    const stopHearing = onConversationReset((reason) => { if (waited && reason === "session-change" && !holdsNoSession()) window.close(); });
    return () => { stopAsking(); stopHearing(); };
  }, []);
  return null;
}
