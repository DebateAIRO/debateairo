"use client";

import { useSearchParams } from "next/navigation";
import { Says } from "@/components/ui/kit";
import { DebateOutline } from "./DebateOutline";

/**
 * What stands on the debate page while it is read (the folder's loading view, and the gate's own check).
 *
 * Right after Start (`?starting=1`, the ask page's own arrival) the debate really is being started, and only then: the
 * statement card says so, its ring turning. A loading file cannot read the address, so this reads it in the browser's
 * way. Every other arrival (a link, a reload, a finished or failed debate, an id that is not there) gets the page's
 * grey outline, which says nothing: the card's words used to show before all of them, and were false for each.
 */
export function DebateLoadingView({ accepted, startingTitle, connecting }: Readonly<{
  /** `debateChrome.loading.accepted`, `.starting` and `.connecting`, in the reader's language. */
  accepted: string;
  startingTitle: string;
  connecting: string;
}>) {
  const starting = useSearchParams()?.get("starting") === "1";
  if (!starting) return <DebateOutline />;
  return (
    <div className="main narrow" aria-live="polite" aria-busy="true">
      <div className="cl-nf">
        <Says icon="chat" run tag="h1" cls="mid" label={accepted} title={startingTitle} text={connecting} />
      </div>
    </div>
  );
}
