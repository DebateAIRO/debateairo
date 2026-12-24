"use client";

import { useEffect, useRef, type ComponentProps } from "react";
import type { PublicDebate } from "@debateai/contract";
import { V4PublicReportPage } from "@/components/v4/V4PublicReportPage";
import { focusIsLost } from "@/lib/focusGuard";
import { t } from "@/lib/i18n/translate";
import { useReadPublicPageAgain } from "@/lib/v4/pageRedraw";
import { newestPublicReport } from "@/lib/v4/publicReport";
import { usePublicPageLive } from "@/lib/v4/usePublicPageLive";
import { PublicPageNote } from "../PublicPageNote";
import { ReadBeforeSeen } from "../ReadBeforeSeen";

/** The page shows nothing of the reader's account. */
const noSession = (): void => undefined;

/**
 * The report page of a public debate, following its debate as the debate's own page does (lib/v4/usePublicPageLive.ts): gone from the screen
 * when the debate is hidden or no longer public, back when its review ends, and read again before it is seen when the browser or the router
 * had kept it. The report that was opened stays the one that is read: a newer one written meanwhile does not take its place under the reader;
 * the page then says that this is an earlier one, with the way to the newest.
 */
export function PublicReportPageClient({ debate: drawn, version, liveToken, signedIn, ...page }: Readonly<
  Omit<ComponentProps<typeof V4PublicReportPage>, "onPdfFailed"> & { liveToken: string | null; signedIn: boolean }
>) {
  // Nothing is typed here, so a new version never waits: words that a review took out of the report go at once, also from under a selection.
  const read = useReadPublicPageAgain(drawn, null);
  const { debate, gone } = read;
  const { readAgain, first, tryAgain } = usePublicPageLive(read, liveToken, noSession);
  const before = useRef(gone);
  useEffect(() => {
    if (before.current === gone) return;
    before.current = gone;
    if (focusIsLost()) document.getElementById("page-content")?.focus();
  }, [gone]);
  return (
    <ReadBeforeSeen first={first} tryAgain={tryAgain} signedIn={signedIn} v4Catalog={page.catalog}>
      {gone === null ? (
        // A PDF that was refused may be the first word of a debate that went.
        <V4PublicReportPage {...page} debate={debate} version={version ?? openedAs(drawn)} onPdfFailed={() => void readAgain({ cause: null }, null)} />
      ) : (
        <PublicPageNote kind={gone === "UNDER_REVIEW" ? "under-review" : "no-longer-public"} v4Catalog={page.catalog} signedIn={signedIn}
          line={t(page.catalog, gone === "UNDER_REVIEW" ? "v4.public.underReview" : "v4.public.refusal.notPublic")} />
      )}
    </ReadBeforeSeen>
  );
}

/** The report the plain address opened: the newest one then. Null: the debate had none, and the first one written is shown. */
const openedAs = (drawn: PublicDebate): number | null => newestPublicReport(drawn)?.report_version ?? null;
