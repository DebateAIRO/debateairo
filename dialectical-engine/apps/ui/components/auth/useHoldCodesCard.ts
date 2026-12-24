import { useEffect } from "react";
import { holdCodesCard } from "@/lib/codesCardLater";

/** Keeps the recovery-codes card that follows a sign-in back while `busy`: the page is in the middle of what the person pressed. */
export function useHoldCodesCard(busy: boolean): void {
  useEffect(() => (busy ? holdCodesCard() : undefined), [busy]);
}
