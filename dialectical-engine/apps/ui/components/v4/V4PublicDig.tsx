"use client";

import { V4CancelWaiting } from "./V4CancelWaiting";
import { V4FinishedMailTick } from "./V4FinishedMailTick";
import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { DigSuggestion } from "@debateai/contract";
import { V4DigUndoHost } from "@/components/v4/V4DigUndo";
import { Beam, I, State } from "@/components/ui/kit";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import {
  newWordMarks, progressSettled, publicDigAnchor, publicDigTakenBack, publicPathAnchor, readPublicDigCheckStop, readPublicDigProgress, secondStopNeedsCheckRead, stopsReached,
  wasPublicDigTakenBack,
  type PublicDigCheckStop, type PublicDigProgress, type PublicDigStarted, type PublicDigSuggestion
} from "@/lib/v4/publicDig";
import { ReadPageAgainContext } from "@/lib/v4/pageRedraw";
import { useLiveChanges } from "@/lib/v4/useLiveChanges";
import { useOncePersonActs } from "@/lib/v4/useOncePersonActs";
import type { WaitState } from "@/lib/v4/stateWords";
import { V4WaitCard } from "./V4WaitCard";
import { V4RefusalFacts } from "./V4RefusalFacts";
import { refusalWhyKey } from "@/lib/v4/refusalWords";
import { DIG_MODES, type DigMode } from "@/lib/v4/types";

/*
 * V4 screen review (owner picks 3 Nov 2026): the pieces of the public dig box (V4PublicLane.tsx holds the box itself).
 *  - public-f11: Quick look by default, with Thorough beside it on paid plans (Free has no such choice, owner N13).
 *  - public-d2 A: the path's own suggestions as chips; a chip someone has dug since says "Someone dug near here on 2 Nov"
 *    and opens their result on the page instead. After the Undo window the person stays on the page: a card under the
 *    path says the dig is running, with "Open it". Nothing moves on the page while they wait: the card is read again when
 *    the person comes back to the page (it shows again in the same tab), and then shows the two stops, "Dig done" and
 *    "Checked" ("No check needed" instead, for a dig the server says went public with nothing new to check), and one outcome: on the public page (before and after, new words underlined, "See it on the page", which
 *    glows the path once), "Kept with you: the public page is unchanged." in grey, or "Confirmed: the answer holds."
 *  - journey-f2: a dig being looked into has the map's one look for that (hatched paper, one slow pulse ring), never a
 *    dashed card; a settled one is a plain card.
 *  - Question 47 A (owner, 9 Nov; journey-d2 A, one waiting card everywhere): while the dig runs, the card holds the shared
 *    waiting card: its state word ("Looking into it", or the wait's own), "Started 14:31", the two stops, "When you come
 *    back to this page, its result shows here.", "You can leave this page. It keeps going.", then "Open it".
 *  - journey-f21 / dig-f25: the site's one Undo note, bottom-left, as on every V4 page (V4DigUndoHost).
 * No browser storage of any kind.
 */

/**
 * The public page's way to a path it does not show yet: the path's card opened, and once the page read again draws it, glowed and focused
 * (V4PublicAnswerFirst); called with null, it no longer waits for one. Null outside that page.
 */
export const PublicPathLeadContext = createContext<((ref: string | null) => void) | null>(null);

/** Whether one company wrote the debate this page shows, or its main answer as it stands: a dig on it is never said to confirm its answer. */
export const PublicOneCompanyContext = createContext(false);

/** Scrolls to a place on the page, gives it focus, and glows it once (the shared 1-second highlight). */
export function glowOnPage(id: string): void {
  const place = document.getElementById(id);
  if (place === null) return;
  place.classList.remove("v4Highlight");
  // Re-read the layout so the highlight plays again when it is put on again.
  void place.offsetWidth;
  place.classList.add("v4Highlight");
  place.addEventListener("animationend", () => place.classList.remove("v4Highlight"), { once: true });
  place.scrollIntoView?.({ block: "center" });
  place.focus({ preventScroll: true });
}

/** public-f11: Quick look / Thorough, the map panel's own words; shown on paid plans only. The redesign: the design's two tabs, one pressed. */
export function PublicDigModes({ mode, onMode, catalog }: Readonly<{ mode: DigMode; onMode: (mode: DigMode) => void; catalog: MessageCatalog }>) {
  const labelId = useId();
  return (
    <div className="stack g8">
      <p className="sm b" id={labelId}>{t(catalog, "v4.panel.modeLabel")}</p>
      {/* The app's two pressed-or-not buttons (as on the map), in the design's tabs. */}
      <div className="tabs" role="group" aria-labelledby={labelId}>
        {DIG_MODES.map((one) => (
          <button key={one} type="button" className={`tab${mode === one ? " on" : ""}`} aria-pressed={mode === one} onClick={() => onMode(one)}>
            {t(catalog, `v4.digMode.${one}`)}
          </button>
        ))}
      </div>
      <p className="sm t2">{t(catalog, `v4.panel.modeHint.${mode}`)}</p>
    </div>
  );
}

/** "2 Nov": the day someone dug near a suggestion, said as written (a calendar date), whatever the reader's clock. */
function shortDay(day: string, locale: string): string {
  return formatDate(locale, `${day}T00:00:00.000Z`, { timeZone: "UTC", day: "numeric", month: "short" });
}

/**
 * public-d2: the path's own suggestions as chips. Tapped chips go into the dig; a dug one opens that result instead. The redesign: each suggestion is
 * pressed in and out, and its tick springs in.
 */
export function PublicDigChips({ chips, chosen, full, onToggle, locked, pathAnchor, catalog, locale, firstRef, fullLineId }: Readonly<{
  chips: readonly PublicDigSuggestion[];
  /** The path's own place on the page: a dug chip opens it when that dig shows no paths of its own. */
  pathAnchor: string;
  chosen: ReadonlySet<string>;
  /** The plan combines no more picks: chips not chosen yet cannot be added (the box says why). */
  full: boolean;
  onToggle: (suggestion: DigSuggestion) => void;
  /** While the dig waits out its Undo window, nothing changes in it. */
  locked: boolean;
  catalog: MessageCatalog;
  locale: string;
  firstRef?: (element: HTMLButtonElement | null) => void;
  /** ACCESS-17 (journey-f14): the visible line saying why a chip cannot be added now (the plan's cap), for the greyed chips. */
  fullLineId?: string;
}>) {
  return (
    <div className="stack g8" role="group" aria-label={t(catalog, "v4.public.dig.chipsLabel")} data-public-chips>
      {chips.map((chip, at) => {
        const id = chip.suggestion.suggestion_id;
        const ref = at === 0 ? firstRef : undefined;
        if (chip.dugOn !== null && chip.dugRef !== null) {
          const dugRef = chip.dugRef;
          return (
            <button key={id} ref={ref} type="button" className="pd-chip" data-public-chip-dug
              onClick={() => glowOnPage(document.getElementById(publicDigAnchor(dugRef)) === null ? pathAnchor : publicDigAnchor(dugRef))}>
              <span dir="auto" data-ai-generated="true">{chip.suggestion.text}</span>
              <span className="sm mut">{t(catalog, "v4.public.dig.dugNear", { date: shortDay(chip.dugOn, locale) })}</span>
            </button>
          );
        }
        const picked = chosen.has(id);
        return (
          <button key={id} ref={ref} type="button" className="pd-chip" aria-pressed={picked}
            aria-disabled={locked || (!picked && full) ? "true" : undefined}
            aria-describedby={!locked && !picked && full && fullLineId !== undefined ? fullLineId : undefined}
            onClick={() => {
              if (!locked && (picked || !full)) onToggle(chip.suggestion);
            }}>
            <span className="grow" dir="auto" data-ai-generated="true">{chip.suggestion.text}</span>
            <I.tick />
          </button>
        );
      })}
    </div>
  );
}

function BeforeAfter({ before, after, catalog }: Readonly<{ before: string; after: string; catalog: MessageCatalog }>) {
  return (
    <div className="pd-note" data-public-dig-change>
      <p>
        <span className="b">{t(catalog, "v4.public.digCard.before")}</span>{" "}
        <span dir="auto" data-ai-generated="true">{before}</span>
      </p>
      <p>
        <span className="b">{t(catalog, "v4.public.digCard.after")}</span>{" "}
        <span dir="auto" data-ai-generated="true">
          {newWordMarks(before, after).map((mark, at) => (mark.added ? <ins key={at} className="pd-new">{mark.text}</ins> : <span key={at}>{mark.text}</span>))}
        </span>
      </p>
    </div>
  );
}

function Stops({ progress, check, catalog }: Readonly<{ progress: PublicDigProgress | null; check: PublicDigCheckStop | null; catalog: MessageCatalog }>) {
  const reached = stopsReached(progress, check);
  const stop = (key: string, done: boolean) => (
    <li data-reached={done ? "true" : "false"} data-public-dig-stop>
      <State kind={done ? "done" : "wait"}>
        {t(catalog, key)}
        <span className="sr">{` · ${t(catalog, done ? "v4.public.digCard.stopReached" : "v4.public.digCard.stopOpen")}`}</span>
      </State>
    </li>
  );
  return (
    <ol className="row g16" data-public-dig-stops="">
      {stop("v4.public.digCard.stopDone", reached.dug)}
      {reached.noCheck === true ? (
        // A dig that needed no check: the stop is passed, and its words say all of it, so no "done" or "not yet" is read out after them.
        <li data-reached="true" data-public-dig-stop data-public-dig-no-check="">
          <State kind="done">{t(catalog, "v4.public.digCard.stopNoCheck")}</State>
        </li>
      ) : reached.checkUnread === true ? null : stop("v4.public.digCard.stopChecked", reached.checked)}
    </ol>
  );
}
/** What a dig says once a review touched its debate's page. */
const AFTER_A_REVIEW: ReadonlySet<PublicDigProgress["kind"]> = new Set(["REMOVED", "KEPT_BY_REVIEW", "OFF_FOR_REVIEW"]);
/** The page's own read changes with it: a review touched the page, or a card a waiting dig held is free again. */
const PAGE_CHANGES_WITH: ReadonlySet<PublicDigProgress["kind"]> = new Set([...AFTER_A_REVIEW, "TAKEN_BACK"]);
/** Before the dig's first read: it is being looked into. */
const LOOKING: WaitState = Object.freeze({ kind: "LOOKING" });

/**
 * public-d2 A: the card under the path for one dig this visit started. It reads the dig's own run when it appears, when
 * the person comes back to the page and when the live line says that something of theirs moved, until there is an outcome. Once the outcome says the dig
 * went on the page, its own check is read for the second stop: the outcome and "Dig done" show at once, and the second
 * stop is left out until that read answers. A read that fails is made again when the person comes back, and only that
 * read: the outcome shown is not read again. Where the line cannot say so and only a look now and then is left, it is read once somebody is
 * at the page: a tab left open must not keep a session from running out.
 */
export function PublicDigCard({ dig, openHref, catalog, locale }: Readonly<{
  dig: PublicDigStarted; openHref: string; catalog: MessageCatalog; locale: string;
}>) {
  const readPageAgain = useContext(ReadPageAgainContext);
  const leadTo = useContext(PublicPathLeadContext);
  const oneCompany = useContext(PublicOneCompanyContext);
  const [progress, setProgress] = useState<PublicDigProgress | null>(() => wasPublicDigTakenBack(dig.childRunId) ? { kind: "TAKEN_BACK" } : null);
  /** What the dig's own check read said for the second stop; null until it answers. */
  const [check, setCheck] = useState<PublicDigCheckStop | null>(null);
  /** The last press on "See it on the page" could not read the page: said in the page's own words for it, beside the button. */
  const [pageUnread, setPageUnread] = useState(false);
  const settled = progressSettled(progress);
  // Something is still to be read: the outcome, or, with the outcome settled, the second stop's check read.
  const listening = !settled || (secondStopNeedsCheckRead(progress) && check === null);
  const readCheck = useCallback(() => {
    void readPublicDigCheckStop(dig.childRunId).then(setCheck, () => undefined);
  }, [dig.childRunId]);
  const readAt = useRef(Date.now());
  const read = useCallback(() => {
    readAt.current = Date.now();
    void readPublicDigProgress(dig.childRunId, dig.before).then((next) => {
      setProgress(next);
      if (next.kind === "TAKEN_BACK") publicDigTakenBack(dig.childRunId);
      if (secondStopNeedsCheckRead(next)) readCheck();
      // A review hid the debate, or took something off its page: the page's own read says which, and the page shows it. A dig taken back
      // frees the card it was pressed on.
      if (PAGE_CHANGES_WITH.has(next.kind)) void readPageAgain?.({ cause: null }, null);
    }, () => undefined);
  }, [dig.childRunId, dig.before, readCheck, readPageAgain]);
  useEffect(() => {
    if (dig.notJoined || !listening) return;
    // Settled: the read that settled it already asked for the check, so nothing is read now; coming back reads the check alone.
    if (!settled) read();
    const again = settled ? readCheck : read;
    const back = (): void => {
      if (document.visibilityState === "visible") again();
    };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
    };
  }, [dig.notJoined, listening, settled, read, readCheck]);
  const [looks, setLooks] = useState(0);
  useLiveChanges(dig.notJoined || settled ? null : { list: true, readAt: readAt.current }, (change) => {
    if (change.certain) read();
    else setLooks((count) => count + 1);
  });
  const seen = useOncePersonActs(looks);
  const lookedAt = useRef(0);
  useEffect(() => {
    if (lookedAt.current === seen) return;
    lookedAt.current = seen;
    if (!settled) read();
  }, [seen, settled, read]);
  const openIt = <Link className="link" href={openHref}>{t(catalog, "v4.public.dig.openIt")}</Link>;
  if (dig.notJoined) {
    // public-f10: it runs as the person's own private debate; the page is unchanged. A calm note on the blue tint (we tell), never the red box.
    return (
      <div className="note tell" role="status" data-public-dig-private>
        <I.info />
        <div><p>{t(catalog, "v4.public.dig.notJoined")}{" "}{openIt}</p></div>
      </div>
    );
  }
  const working = !settled;
  // While it runs (or before its first read): what the shared waiting card says; null once it has moved on.
  const runningWait: WaitState | null = progress === null ? LOOKING : progress.kind === "RUNNING" ? progress.wait : null;
  const outcome = progress === null || progress.kind === "RUNNING" ? null : progress.kind === "CHECKING" ? (
    <p className="sm t2">{t(catalog, "v4.contribution.CHECKING")}</p>
  ) : progress.kind === "ON_THE_PAGE" ? (
    <>
      <p className="b">{t(catalog, "v4.public.digCard.onPage")}</p>
      {progress.after === null ? null : <BeforeAfter before={dig.before} after={progress.after} catalog={catalog} />}
      <p className="sm"><button type="button" className="pd-plain link" onClick={() => {
        // The page is read again, so the path shows its new text; the path glows once where it is. A card's dig added a path the page did not
        // show when it was drawn: that path is opened, then glowed and focused once the page read again draws it.
        // Held while someone writes on the page: the press asked to see it, so it is drawn, and words whose box goes are kept to be copied.
        setPageUnread(false);
        void readPageAgain?.({ cause: null }, null).then((answer) => {
          setPageUnread(answer.kind === "NOT_DRAWN");
          if (answer.kind === "HELD") answer.showNow();
          // Nothing new was drawn, so a path not on the page is not waited for.
          else if (answer.kind !== "DRAWN") leadTo?.(null);
        });
        // A dig on a still-argued point rewrote the point's path: that path is what shows its result.
        const shown = dig.addsPath ?? dig.rewritesPath;
        if (shown !== undefined && leadTo !== null) leadTo(shown);
        else glowOnPage(publicPathAnchor(shown === undefined ? { ref: dig.pathRef, digRef: dig.digRef } : { ref: shown, digRef: null }));
      }}>
        {t(catalog, "v4.public.digCard.seeOnPage")}
      </button></p>
      {pageUnread ? <p className="sm t2" role="status" data-public-dig-page-unread="">{t(catalog, "v4.public.couldNotLoad")}</p> : null}
    </>
  ) : progress.kind === "CONFIRMED" ? (
    // journey-f10 (WHOLE-8, the wave-2 checks): the one win sentence, from "What your digs did" (V4ChangesBar), never a copy. In a debate one
    // company wrote (or its dig, or its main answer that stands), only that the path did not change; of a card under the main question, that the answer did not.
    <p className="b">{t(catalog, !oneCompany && progress.oneCompany !== true ? "v4.digsDid.holds" : dig.addsPath === undefined ? "v4.rewrite.state.NO_CHANGE" : "v4.digResult.unmoved")}</p>
  ) : progress.kind === "KEPT_PRIVATE" ? (
    // Migration 0206: why, when the server says it, with what every refusal says beside its reason.
    progress.refusal === undefined ? <p className="sm t2">{t(catalog, "v4.public.digCard.keptPrivate")}</p> : (
      <div className="stack g4">
        <p className="sm t2" data-refusal-why={refusalWhyKey(progress.refusal)}>
          {t(catalog, "v4.public.digCard.keptPrivateWhy", { why: t(catalog, refusalWhyKey(progress.refusal)) })}
        </p>
        <V4RefusalFacts catalog={catalog} />
      </div>
    )
  ) : progress.kind === "REMOVED" ? (
    <p className="sm t2">{t(catalog, "v4.public.digCard.removed")}</p>
  ) : progress.kind === "KEPT_BY_REVIEW" ? (
    <p className="sm t2">{t(catalog, "v4.public.digCard.keptByReview")}</p>
  ) : progress.kind === "OFF_FOR_REVIEW" ? (
    <p className="sm t2">{t(catalog, "v4.public.digCard.offForReview")}</p>
  ) : progress.kind === "DELAYED" || progress.kind === "NOT_FINISHED" ? (
    // A failure on our side, said as the dig's own page says it: delayed while the runner tries again, or not finished for good.
    <p className="sm t2" data-public-dig-ours={progress.kind}>{t(catalog, `v4.contribution.${progress.kind}`)}</p>
  ) : progress.kind === "TAKEN_BACK" ? (
    <p className="sm t2" data-public-dig-taken-back="">{t(catalog, "v4.undo.cancelled")}</p>
  ) : (
    <p className="sm t2">{t(catalog, "v4.state.DIDNT_FINISH")}</p>
  );
  return (
    <div className="panel stack g12 pd-digCard" role="group"
      aria-label={t(catalog, "v4.seed.yourDig")} data-public-dig-card={progress?.kind ?? "RUNNING"}>
      {/* Only something really running carries a moving part: the beam on the card's edge while the dig is looked into. */}
      {working ? <Beam /> : null}
      <p className="stack g4">
        <span className="sm mut">{t(catalog, "v4.seed.yourDig")}</span>{" "}
        <span className="b" dir="auto" data-public-dig-first="" data-ai-generated={dig.firstIsAi ? "true" : undefined}>{dig.first}</span>
      </p>
      {runningWait !== null ? (
        <V4WaitCard variant="inline" dig state={runningWait} startedAt={dig.startedAt} catalog={catalog} locale={locale}>
          <Stops progress={progress} check={check} catalog={catalog} />
          {progress?.kind === "RUNNING" && progress.finishedMail !== undefined
            ? <V4FinishedMailTick runId={dig.childRunId} initial={progress.finishedMail} catalog={catalog} /> : null}
          {runningWait.kind === "WAITING" || runningWait.kind === "WAITING_OWN"
            ? <V4CancelWaiting runId={dig.childRunId} onOutcome={read} catalog={catalog} /> : null}
          <p className="sm t2" data-public-dig-result-here="">{t(catalog, "v4.public.digCard.resultShowsHere")}</p>
        </V4WaitCard>
      ) : progress?.kind === "TAKEN_BACK" ? null : <Stops progress={progress} check={check} catalog={catalog} />}
      {/* The review of 9 Nov: the outcome's status line stays in place from the start, empty while the dig runs, so the outcome is
          read out when it comes (a status line that appears already filled is often not). */}
      <div role="status" data-public-dig-outcome="">{outcome}</div>
      {/* A dig on this page is shown here, where it is: its own address would only bring the person back (lib/v4/digApart.ts). */}
      {progress?.kind === "ON_THE_PAGE" || progress?.kind === "CONFIRMED" || progress?.kind === "TAKEN_BACK" ? null : <p className="sm" data-public-dig-open-it="">{openIt}</p>}
    </div>
  );
}

/** journey-f21 / dig-f25: the site's one Undo note on a public page, which sits outside the V4 pages' own layout. */
export function V4PublicDigNotes({ catalog, locale, pageLine = null }: Readonly<{ catalog: MessageCatalog; locale: string;
  /** What the page itself has to say at the window's foot, above the notes. */
  pageLine?: ReactNode }>) {
  return (
    <div className="v4Root pd-notes">
      <V4DigUndoHost catalog={catalog} locale={locale} above={pageLine} />
    </div>
  );
}
