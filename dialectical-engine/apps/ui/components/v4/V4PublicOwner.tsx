"use client";

import { useState } from "react";
import type { MessageCatalog } from "@/lib/i18n/translate";
import { selectionForChange } from "@/lib/v4/changes";
import { useQuestionShare, questionShareText } from "@/components/v4/V4QuestionShare";
import { newsHeadlineOf, pathResults, stopsOfChanges } from "@/lib/v4/readyMoment";
import { usePublicStage, type PublicStage } from "@/lib/v4/publicState";
import { useOwnerDigCounts, useOwnerVisitNews } from "@/lib/v4/publicOwner";
import type { QuestionShare } from "@/lib/v4/money";
import type { V4Selection } from "@/lib/v4/types";
import { V4ChangesBar } from "./V4ChangesBar";
import { V4PublicMark } from "./V4PublicMark";
import { V4DigProgress } from "./V4Rail";

/*
 * The owner's own controls, in the same places on both addresses of their debate: under the byline, the Public / Private mark with
 * "Copy link" and what this question used; above the map, what their digs did since their last visit and the line that says a dig is at
 * work. Nothing of this is drawn for anyone but the owner: the public page draws these only once the owner's own read says the page is
 * theirs. The queue of digs waiting to start, with Undo, is the site's one note (V4DigUndoHost), which shows each person their own.
 */

/** The owner's lines under the byline: the public mark (with "Copy link") and what the question used. */
export function V4OwnerHeadLines({ stage, share, onPublicPage = false, catalog }: Readonly<{
  stage: PublicStage | null; share: QuestionShare | null; onPublicPage?: boolean; catalog: MessageCatalog;
}>) {
  return (
    <>
      <V4PublicMark stage={stage} catalog={catalog} onPublicPage={onPublicPage} />
      {share === null ? null : <p className="sm mut m4QuestionShare" data-question-share="">{questionShareText(share, catalog)}</p>}
    </>
  );
}

/** The owner's lines under the byline of their public page: read with their own run id. */
export function V4PublicOwnerHead({ runId, catalog }: Readonly<{ runId: string; catalog: MessageCatalog }>) {
  const stage = usePublicStage(runId);
  const share = useQuestionShare(runId);
  return <V4OwnerHeadLines stage={stage} share={share} onPublicPage catalog={catalog} />;
}

/** Opens a place on the public page: the page reads the open place from its address, again on every history move. */
function openOnPublicPage(selection: V4Selection): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("path");
  if (selection === "root") url.searchParams.delete("at");
  else url.searchParams.set("at", selection);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
  document.getElementById("public-map")?.scrollIntoView?.({ block: "start" });
}

/** Above the map of their public page, for the owner: what their digs did since their last visit, and the line while a dig is at work. */
export function V4PublicOwnerNotes({ runId, catalog, locale }: Readonly<{ runId: string; catalog: MessageCatalog; locale: string }>) {
  const news = useOwnerVisitNews(runId);
  const counts = useOwnerDigCounts(runId);
  const [hidden, setHidden] = useState(false);
  const fresh = news === null || hidden ? [] : news.fresh;
  const stops = news === null ? [] : stopsOfChanges(news.map, fresh).filter((stop) => stop !== "root");
  // One place opens with "See it"; several have their tour on the owner's own page, so here they are only named.
  const only = stops.length === 1 && news !== null && fresh.length > 0 ? selectionForChange(news.map, fresh[0]!) : null;
  return (
    <div className="stack g16" data-owner-notes="">
      {news === null ? null : (
        <V4ChangesBar
          headline={fresh.length === 0 ? null : newsHeadlineOf(news.map, fresh)}
          sinceLastVisit
          stops={only === null ? 0 : 1}
          onSee={() => { if (only !== null) openOnPublicPage(only); }}
          onDismiss={() => setHidden(true)}
          results={pathResults(news.map)}
          catalog={catalog}
        />
      )}
      {counts === null ? null : <V4DigProgress running={counts.running} paused={counts.paused} catalog={catalog} locale={locale} />}
    </div>
  );
}

