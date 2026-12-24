"use client";

import { useContext, useEffect, useState, useSyncExternalStore, type ComponentType } from "react";
import { AuthCatalogContext } from "@/components/AuthCatalogProvider";
import { codesCardDone, codesCardDue, hostCodesCard, onCodesCard } from "@/lib/codesCardLater";
import type { RecoveryCodesCardProps } from "./RecoveryCodesCard";

/**
 * On every page: shows the "You have no recovery codes" card that a sign-in made in the dialog over the page had no room for (lib/codesCardLater.ts). The
 * card's own script is fetched only when one is due; if it cannot be fetched the card is skipped, as it is when the account cannot be read
 * (Settings, Security keeps the reminder).
 */
export function CodesCardLater() {
  const catalog = useContext(AuthCatalogContext);
  const due = useSyncExternalStore(onCodesCard, codesCardDue, () => false);
  const [Card, setCard] = useState<ComponentType<RecoveryCodesCardProps> | null>(null);
  useEffect(() => hostCodesCard(), []);
  useEffect(() => {
    if (!due || Card !== null) return undefined;
    let here = true;
    void import("./RecoveryCodesCard").then((made) => { if (here) setCard(() => made.RecoveryCodesCard); }, () => { if (here) codesCardDone(); });
    return () => { here = false; };
  }, [due, Card]);
  return due && Card !== null && catalog !== null ? <Card catalog={catalog} onDone={codesCardDone} /> : null;
}
