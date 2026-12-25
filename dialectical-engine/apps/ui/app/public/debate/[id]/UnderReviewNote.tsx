"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { contractClient } from "@/lib/contractClient";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { COMES_BACK_BY_ITSELF } from "@/lib/v4/afterReview";
import { boundedRead } from "@/lib/v4/digPageChange";
import { keptAs, rememberDrawing } from "@/lib/v4/keptPage";
import { useLiveReading } from "@/lib/v4/liveReading";
import { goneChangeOf, NOT_DRAWN } from "@/lib/v4/pageRedraw";
import { useLiveChanges } from "@/lib/v4/useLiveChanges";
import { PublicPageNote } from "./PublicPageNote";

/**
 * The page the server sends of a debate that is hidden for a review. It follows the debate as a page that was open when the review began
 * does, and asks the server for the debate once it can be read again; one that is no longer public after its review is said to be so.
 * `drawing`: this answer of the server's, by which one that the router kept is known. `notPublicLine`: that last sentence, as the page it
 * stands on says it (what can't be done there any more is not the same on the debate's page and on its report's).
 */
export function UnderReviewNote({ drawing, v4Catalog, signedIn, notPublicLine }: Readonly<{
  drawing: Readonly<{ public_ref: string }>; v4Catalog: MessageCatalog; signedIn: boolean; notPublicLine: string;
}>) {
  const router = useRouter();
  const publicRef = drawing.public_ref;
  const [kept] = useState(() => keptAs(drawing) !== "NEW");
  const [notPublic, setNotPublic] = useState(false);
  const { again } = useLiveReading(async () => {
    try {
      await boundedRead(contractClient.readPublicDebate(publicRef));
    } catch (failure) {
      const change = goneChangeOf(failure);
      if (change === null) return NOT_DRAWN;
      setNotPublic(change.cause === "PUBLIC_DIG_NOT_PUBLIC");
      return { kind: "GONE" };
    }
    router.refresh();
    return { kind: "DRAWN" };
  }, null);
  useEffect(() => rememberDrawing(drawing, "UNDER_REVIEW"), [drawing]);
  useEffect(() => {
    if (kept && COMES_BACK_BY_ITSELF) again();
  }, [kept, again]);
  const watch = useMemo(() => (COMES_BACK_BY_ITSELF && !notPublic ? { publicRef, token: null } : null), [notPublic, publicRef]);
  useLiveChanges(watch, again);
  return <PublicPageNote kind={notPublic ? "no-longer-public" : "under-review"} v4Catalog={v4Catalog} signedIn={signedIn}
    line={notPublic ? notPublicLine : t(v4Catalog, "v4.public.underReview")} />;
}
