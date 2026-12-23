import { useEffect } from "react";
import { bringDigKeptBack, digKeptLeaves, digKeptStaysClosed } from "./digKept.js";
import { onTabForgotten, startPageAfresh } from "./tabKept.js";

/**
 * A page that draws dig boxes calls it once: what this tab keeps of them comes back (lib/v4/digKept.ts), and is written as the page is
 * left. A box that was open opens again only on the page as it comes back, before the person does anything on it. Once the person is gone
 * (a sign-out, here or in another tab), the page is loaded anew: their debate, their box and their picks leave the screen, and what the next
 * one may see is for the server to say.
 */
export function useDigKept(): void {
  useEffect(() => {
    const stop = onTabForgotten(startPageAfresh);
    bringDigKeptBack();
    window.addEventListener("beforeunload", digKeptLeaves);
    window.addEventListener("pagehide", digKeptLeaves);
    window.addEventListener("pointerdown", digKeptStaysClosed, true);
    window.addEventListener("keydown", digKeptStaysClosed, true);
    return () => {
      stop();
      window.removeEventListener("beforeunload", digKeptLeaves);
      window.removeEventListener("pagehide", digKeptLeaves);
      window.removeEventListener("pointerdown", digKeptStaysClosed, true);
      window.removeEventListener("keydown", digKeptStaysClosed, true);
    };
  }, []);
}
