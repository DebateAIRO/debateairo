"use client";

import { useEffect } from "react";
import { onConversationReset } from "@/components/support/sessionChange";
import { holdsNoSession } from "@/lib/contractClient";
import { askWhoWaits, isSignInWindow } from "@/lib/signInWindow";

/*
 * On the sign-in page: in the small window a page of the site opened (components/v4/V4SignInWindow.tsx), and only there, the window closes
 * itself as soon as the person is signed in, and they are back on that page. In every other tab this does nothing at all, whatever the
 * address says and whatever page waits. A browser that refuses to close the window leaves the sign-in page to go on as it always does; the
 * page that waits never depends on the window closing.
 */
export function SignInWindowCloser() {
  useEffect(() => {
    if (!isSignInWindow()) return undefined;
    let waited = false;
    const page = askWhoWaits(() => { waited = true; });
    // A sign-out elsewhere is announced the same way, and leaves no session here: the window stays for the sign-in.
    const stopHearing = onConversationReset((reason) => {
      if (!waited || reason !== "session-change" || holdsNoSession()) return;
      page.closing();
      window.close();
    });
    return () => { page.stop(); stopHearing(); };
  }, []);
  return null;
}
