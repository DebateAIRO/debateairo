"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { UNSEEN_ATTRIBUTE } from "@/components/DocumentTitle";
import { focusIsLost } from "@/lib/focusGuard";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { FirstRead } from "@/lib/v4/usePublicPageLive";
import LoadingPublicDebate from "./loading";
import { PublicPageNote } from "./PublicPageNote";

/**
 * A page of a public debate that may have to be read again before it is seen (`first`, lib/v4/usePublicPageLive.ts): the loading outline
 * meanwhile, and the couldn't-load note, with "Try again", when the read did not come through.
 */
export function ReadBeforeSeen({ first, tryAgain, signedIn, v4Catalog, children }: Readonly<{
  first: FirstRead; tryAgain: () => void; signedIn: boolean; v4Catalog: MessageCatalog; children: ReactNode;
}>) {
  // The page comes after "couldn't load", which went with its button.
  const before = useRef(first);
  useEffect(() => {
    if (before.current === "FAILED" && first === null && focusIsLost()) document.getElementById("page-content")?.focus();
    before.current = first;
  }, [first]);
  return (
    <>
      {first === "READING" ? <div className="pd-first"><LoadingPublicDebate /></div> : null}
      {first === "FAILED" ? (
        <PublicPageNote kind="could-not-load" v4Catalog={v4Catalog} line={t(v4Catalog, "v4.public.couldNotLoad")} signedIn={signedIn} waysOn={false}
          retry={<button type="button" className="btn" data-public-retry="" onClick={tryAgain}>{t(v4Catalog, "v4.common.retry")}</button>} />
      ) : null}
      {/* Until it has been read again it is there but not seen, so that the reading place, and what stands in its boxes, are kept. */}
      <div {...(first === null ? {} : { [UNSEEN_ATTRIBUTE]: "" })} style={{ display: first === "FAILED" ? "none" : "contents", ...(first === "READING" ? { visibility: "hidden" } : {}) }}>{children}</div>
    </>
  );
}
