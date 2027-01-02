import type { JSX } from "react";
import { Spinner } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/**
 * What a gated page shows while its gates check (the session, then the legal status) when the page passes no view of its
 * own: the checking words with the small spinner beside them, as one status line read out once. Both gates draw this one
 * view (components/AuthGate.tsx, components/billing/LegalAcceptGate.tsx), so passing from the first check to the second
 * changes nothing on screen. It shows no gate yet, so it is not marked `data-no-quota`: the top bar's quota ring stays.
 * It holds the window's height (app/design/base.css .gateWait), so the one-line footer waits below the fold, where it is
 * once the page has come, instead of standing under the short line and leaving when the page arrives.
 */
export function GateWaiting({ catalog }: Readonly<{ catalog?: MessageCatalog | undefined }>): JSX.Element {
  return (
    <div className="main slim gateWait">
      <p className="t2 row g8" role="status"><Spinner /><span>{t(catalog, "newDebate.checkingSession")}</span></p>
    </div>
  );
}
