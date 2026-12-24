import { useEffect } from "react";
import { bringDigKeptBack, digKeptLeaves, digKeptStaysClosed } from "./digKept.js";
import { onTabForgotten, startPageAfresh } from "./tabKept.js";

/**
 * A page that draws dig boxes calls it once: what this tab keeps of them comes back (lib/v4/digKept.ts), and is written as the page is
 * left. A box that was open opens again only on the page as it comes back, before the person does anything on it. Once the person is gone,
 * the page is loaded anew: their debate, their box and their picks leave the screen, and what the next one may see is for the server to say.
 * `follow`: the page follows the session by itself (lib/v4/usePageSession.ts): after a sign-out in another tab it takes the person's parts
 * off and shows them what they had typed, and it is loaded anew once somebody else signs in.
 */
export function useDigKept(follow: boolean): void {
  useEffect(() => {
    const stop = onTabForgotten((gone) => {
      if (!follow || (gone.next === null && gone.how !== "ELSEWHERE")) startPageAfresh(gone);
    });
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
  }, [follow]);
}
