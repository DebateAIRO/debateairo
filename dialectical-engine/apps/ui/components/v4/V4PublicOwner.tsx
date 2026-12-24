"use client";

import { useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { PublicDebate } from "@debateai/contract";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { focusIsLost } from "@/lib/focusGuard";
import { selectionForChange } from "@/lib/v4/changes";
import { cardLabel } from "@/lib/v4/mapLooks";
import { ReadPageAgainContext } from "@/lib/v4/pageRedraw";
import { newsHeadlineOf, stopsOfChanges } from "@/lib/v4/readyMoment";
import { usePublicStage, type PublicStage } from "@/lib/v4/publicState";
import { useOwnerPublicNotes, type OwnerDigStanding } from "@/lib/v4/publicOwner";
import { mainAnswerOneCompany } from "@/lib/v4/trust";
import type { V4Selection } from "@/lib/v4/types";
import { useOncePersonActs } from "@/lib/v4/useOncePersonActs";
import { V4ChangesBar } from "./V4ChangesBar";
import { shortText } from "./V4MapTree";
import { V4PublicMark } from "./V4PublicMark";
import { V4DigProgress } from "./V4Rail";

/*
 * The owner's own controls, in the same places on both addresses of their debate: right after the answer, the Public / Private mark (with "See
 * its page" on the owner's address); above the map, what their digs did since their last visit and the line while a dig is at work.
 * The public page draws these only once the owner's own read says the page is theirs. The digs waiting to start, with Undo, are not here:
 * they are the site's one note (V4DigUndoHost), which lists the digs pressed in this browser tab, on any page, whoever's page it is.
 */

/**
 * The owner's lines, under the answer (in the head while the debate runs): the public mark (or "Make public"), then "Delete this debate";
 * nothing when there is none.
 */
export function V4OwnerHeadLines({ stage, onPublicPage = false, makePublic = null, deletePrivate = null, placeRef, catalog }: Readonly<{
  stage: PublicStage | null; onPublicPage?: boolean;
  /** On the owner's own private debate: the "Private" mark with "Make public" (V4MakePublic), which draws the mark's place itself. */
  makePublic?: ReactNode;
  /** On the owner's own private debate: the quiet "Delete this debate" line (V4DeletePrivate), which draws nothing where it is not offered. */
  deletePrivate?: ReactNode;
  /** The mark's place, which keeps focus when the mark changes (a debate just made public). */
  placeRef?: RefObject<HTMLDivElement | null>;
  catalog: MessageCatalog;
}>) {
  if (stage === null && makePublic === null && deletePrivate === null) return null;
  return (
    <>
      {/* The block under the answer has the one "Copy link", at its end side; the mark says the state and leads to the public page. "Make public" draws
          its own place (V4MakePublic): it holds the mark's room while its read is out, and draws nothing where it is not offered. */}
      {stage === null ? makePublic
        : <div ref={placeRef} tabIndex={-1} className="v4MarkPlace" data-mark-place=""><V4PublicMark stage={stage} catalog={catalog} onPublicPage={onPublicPage} copyLink={false} /></div>}
      {deletePrivate}
    </>
  );
}

/** The owner's lines under the answer of their public page: read with their own run id. */
export function V4PublicOwnerHead({ runId, catalog }: Readonly<{ runId: string; catalog: MessageCatalog }>) {
  const stage = usePublicStage(runId) ?? null;
  return <V4OwnerHeadLines stage={stage} onPublicPage catalog={catalog} />;
}

/** Opens a place on the public page (the page reads its open place from the address on every history move) and moves focus to it. */
function openOnPublicPage(selection: V4Selection): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("path");
  if (selection === "root") url.searchParams.delete("at");
  else url.searchParams.set("at", selection);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  window.dispatchEvent(new PopStateEvent("popstate"));
  // The panel shows the place once the page has drawn it: focus goes to its heading, as a keyboard press on the map does.
  window.setTimeout(() => {
    const heading = document.querySelector<HTMLElement>("#public-panel h2[tabindex]");
    (heading ?? document.getElementById("public-map"))?.focus();
    document.getElementById("public-map")?.scrollIntoView?.({ block: "start" });
  }, 0);
}

function standingKey(standing: OwnerDigStanding): string {
  return standing === "NOT_ON_PAGE" ? "v4.owner.notOnPage" : `v4.contribution.${standing}`;
}

/** Above the map of their public page, for the owner: what their digs did since their last visit, and the line while a dig is at work. */
export function V4PublicOwnerNotes({ runId, debate, catalog, locale }: Readonly<{
  runId: string; debate: PublicDebate; catalog: MessageCatalog; locale: string;
}>) {
  // Read with the owner's session: a page that changed by itself on a screen nobody is at waits for them.
  const notes = useOwnerPublicNotes(runId, useOncePersonActs(debate));
  // One of the owner's digs is off the page for a review: the debate itself may be hidden, which the page's own read says.
  const readPageAgain = useContext(ReadPageAgainContext);
  const offForReview = notes?.elsewhere.some((entry) => entry.standing === "OFF_THE_PAGE_FOR_REVIEW") === true;
  useEffect(() => {
    if (offForReview) void readPageAgain?.({ cause: null }, null);
  }, [notes, offForReview, readPageAgain]);
  const [hidden, setHidden] = useState(false);
  const root = useRef<HTMLDivElement | null>(null);
  /** "Hide this" was pressed with focus in the notes: focus goes on once the news has gone. */
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (!focusIsLost()) return;
    const heading = root.current?.querySelector<HTMLElement>("h2");
    if (heading !== null && heading !== undefined) {
      heading.setAttribute("tabindex", "-1");
      heading.focus();
      return;
    }
    document.getElementById("public-map")?.focus();
  });
  if (notes === null) return null;
  const shown = hidden ? [] : notes.shown;
  const elsewhere = hidden ? [] : notes.elsewhere;
  const stops = stopsOfChanges(notes.map, shown).filter((stop) => stop !== "root");
  // One place opens with "See it"; several have their tour on the owner's own page, so here they are only named.
  const only = stops.length === 1 && shown.length > 0 ? selectionForChange(notes.map, shown[0]!) : null;
  const busy = notes.counts.running + notes.counts.paused + notes.counts.waiting > 0;
  if (shown.length === 0 && elsewhere.length === 0 && notes.results.length === 0 && !busy) return null;
  return (
    <div ref={root} className="stack g16" data-owner-notes="">
      <V4ChangesBar
        headline={shown.length === 0 ? null : newsHeadlineOf(notes.map, shown)}
        sinceLastVisit
        stops={only === null ? 0 : 1}
        onSee={() => { if (only !== null) openOnPublicPage(only); }}
        onDismiss={() => {
          refocus.current = root.current?.contains(document.activeElement) === true;
          setHidden(true);
        }}
        results={notes.results}
        answerOneCompany={notes.map.answerOneCompany === true || mainAnswerOneCompany(debate.main_answer_update)}
        catalog={catalog}
      />
      {elsewhere.length === 0 ? null : (
        <ul className="stack g4 note quiet" data-owner-elsewhere="">
          {elsewhere.map((entry) => (
            <li key={entry.digRunId} className="sm t2" data-standing={entry.standing}>
              {t(catalog, "v4.owner.digStanding", { line: shortText(cardLabel(entry.line), 80), standing: t(catalog, standingKey(entry.standing)) })}
            </li>
          ))}
        </ul>
      )}
      <V4DigProgress running={notes.counts.running} paused={notes.counts.paused} waiting={notes.counts.waiting} catalog={catalog} locale={locale} />
    </div>
  );
}
