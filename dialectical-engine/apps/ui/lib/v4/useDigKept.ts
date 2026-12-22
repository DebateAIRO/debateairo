import { useEffect } from "react";
import { bringDigKeptBack, digKeptLeaves, digKeptStaysClosed } from "./digKept.js";

/**
 * A page that draws dig boxes calls it once: what this tab keeps of them comes back (lib/v4/digKept.ts), and is written as the page is
 * left. A box that was open opens again only on the page as it comes back, before the person does anything on it.
 */
export function useDigKept(): void {
  useEffect(() => {
    bringDigKeptBack();
    window.addEventListener("beforeunload", digKeptLeaves);
    window.addEventListener("pagehide", digKeptLeaves);
    window.addEventListener("pointerdown", digKeptStaysClosed, true);
    window.addEventListener("keydown", digKeptStaysClosed, true);
    return () => {
      window.removeEventListener("beforeunload", digKeptLeaves);
      window.removeEventListener("pagehide", digKeptLeaves);
      window.removeEventListener("pointerdown", digKeptStaysClosed, true);
      window.removeEventListener("keydown", digKeptStaysClosed, true);
    };
  }, []);
}
