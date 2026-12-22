import { useEffect } from "react";
import { onConversationReset } from "../../components/support/sessionChange.js";
import { bringDigKeptBack, digKeptFollows, digKeptLeaves, forgetDigKept } from "./digKept.js";

/** A sign-out is heard for as long as this script lives, also once the person has gone on to a page without a dig box. */
let told = false;

/**
 * A page that draws dig boxes calls it once: what this tab's history entry keeps of them comes back (lib/v4/digKept.ts), the entry follows
 * them while the page is open and as it is left, and a sign-out, in this tab or another, clears them.
 */
export function useDigKept(): void {
  useEffect(() => {
    bringDigKeptBack();
    if (!told) {
      told = true;
      onConversationReset((reason) => {
        if (reason === "session-change") forgetDigKept();
      });
    }
    window.addEventListener("popstate", digKeptFollows);
    window.addEventListener("beforeunload", digKeptLeaves);
    window.addEventListener("pagehide", digKeptLeaves);
    return () => {
      window.removeEventListener("popstate", digKeptFollows);
      window.removeEventListener("beforeunload", digKeptLeaves);
      window.removeEventListener("pagehide", digKeptLeaves);
    };
  }, []);
}
