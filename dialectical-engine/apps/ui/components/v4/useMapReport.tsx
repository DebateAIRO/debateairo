"use client";

import Link from "next/link";
import { PendingMark } from "@/components/ui/PendingMark";
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from "react";
import type { Answer, InvestigationReports, InvestigationReportVersion, PathsChangedSince } from "@debateai/contract";
import type { AskRoom } from "@/lib/billing/room";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { replayHighlight } from "@/lib/v4/highlight";
import { reportWaitLine } from "@/lib/v4/money";
import {
  canAskForReport, carryOnOf, digsRestFor, firstReportLeftOf, reportMomentAllowed, reportOlderOnMap, reportStageOf, type ReportStage
} from "@/lib/v4/reportWriting";
import { stateWordText, whenText } from "@/lib/v4/stateWords";
import { quotaChanged } from "@/lib/v4/quotaPulse";
import { levelHref } from "@/lib/v4/storage";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { focusInPlace } from "@/lib/v4/useFocusHandOff";
import type { ReadingLevel } from "@/lib/v4/types";
import { useReportWatch } from "@/lib/v4/useReportVersions";
import { unDot } from "./V4MapUndoNote";
import type { V4RailReport } from "./V4Rail";
import { reportWaitStateOf, useQuestionPublic, useReportStart, V4ReportStrip, V4ReportWait, type ReportStripPlace } from "./V4ReportStrip";

/*
 * V4 screen review (owner picks 3 Nov 2026), report-d1 A, report-d2 A and report-f15: the map page's report, in one place,
 * so V4DebateClient only wires it in. It watches the investigation (useReportWatch), presses "Write my report" through
 * the strip (useReportStart), and hands the page:
 *  - the top bar's one report button (map-f15): it opens the strip while a report can be asked for (FAILED: "Write it
 *    again"), and is the link to the first question's report page otherwise (report-f9: never a dig's). The report is one
 *    button near the top, in the words the public page uses too: "Write a report" before any report, "Read the report" while
 *    the newest stands current (the owner's report page, also for a public debate: its versions hold the public page's reports,
 *    and a report written before the debate went public is only there), and once the debate changed after it "The
 *    report is older than this debate." with "Write a newer one" and "Read the older report". A report never takes the place
 *    of the debate's own main answer at the top;
 *  - on the phone, the same strip in the pinned bar when "Write my report" was pressed there, and the bar's line while
 *    the report waits or is written ("Your report · Being written"), in place of the dig button;
 *  - the waiting card (V4ReportWait) and the rail step's line ("Being written · Started 14:02", with the working dot);
 *  - whether dig buttons rest, with the quiet reason, and whether dig-f29's "Good time to write your report" may show.
 * Nothing here is kept in the browser.
 *
 * The owner's answers of 5 Nov 2026 (OPEN-OWNER-QUESTIONS-2026-11-04.md, "Your answers" and both rounds of follow-ups):
 *  - question 2 A: once a report is asked for, the top bar's link reads "See my report" while the report waits for a dig
 *    and while it is written; once it stands, "Read the report" (above), until the debate changes after it; "Write it
 *    again" after a version that did not finish. Before the map's first report check answers, the button's place is held
 *    with no words, as wide as the wider of "Write a report" and "Read the report", so nothing moves when it comes
 *    (ask-f16); when that first check fails, a "Write a report" link to the report page stays.
 *  - question 18 A: on a phone the top bar shows its report button only while the bottom bar does not show "Write my
 *    report" (`bottomShowsReport`, from V4BottomStack's `onReportShown`); a computer always keeps it (app/design/screens/12-map.css). When
 *    the top button steps aside while it has focus, focus goes on to the pinned bar's job, without scrolling.
 *  - question 23 A: the waiting card names the one dig the report waits for (`waitingDigQuestion`, report-f7's rule in
 *    lib/v4/reportWriting.ts waitingDigQuestionOf), its words marked in the debate's language when known
 *    (`waitingDigLanguage`, as the report page does), and says "the digs in progress", with no number, when several wait.
 *
 * V4 start step, Task 56c (item public-f25; owner answer Q20 B: only a debate's very first report uses the kept reserve): a further
 * report on a public debate waits for the reset like digs, and its button says when it can run. While the page is sure of it (the
 * debate is public, the investigation read says the next report is not its first, and the room holds new starts: lib/v4/money.ts
 * reportWaitLine), the top bar's "Write my report" stays where it is, greyed but focusable, with "This report can start after 08:00."
 * beside it; a press shows the line again and opens nothing (journey-f14, as the dig button waits). The rail's report step says the
 * same line, and the page puts it on the phone bar's report job (`waitLine`). A press refused anyway: the strip's own WAITS note.
 */


export type MapReportInput = Readonly<{
  /** The page's own run id (a dig's on a dig's map). */
  runId: string;
  /** The served debate's run id, or null while the page waits for it. */
  servedRunId: string | null;
  isDig: boolean;
  /** The served answer (the start step's "carry on to the report" box, once its answers carry it). */
  answer: Answer | null | undefined;
  /** report-f15: a Free question (it ran on Free, or the person is on Free). */
  free: boolean;
  /** The digs on this map, as a key: a new one reopens a closed investigation, so the versions are read again. */
  digsKey: string;
  /** The reading level the report link carries (only one the person chose). */
  level: ReadingLevel | null;
  /** The report this page saw being written is ready (the map's ready moment, journey-f17). */
  onReady: (version: number) => void;
  /** The phone's pinned bar job button, for focus coming back after "Not yet". */
  barJobRef: RefObject<HTMLElement | null>;
  catalog: MessageCatalog;
  locale: string;
  /**
   * Question 23 A (5 Nov): the question of the one dig the report waits for (lib/v4/reportWriting.ts waitingDigQuestionOf,
   * over this map's READ digs). Null or absent: the wait line names no dig. Never used on a dig's own map (`isDig`), whose
   * investigation is the first question's and whose digs it does not all know.
   */
  waitingDigQuestion?: string | null;
  /**
   * Question 23 A with report-f14: the language the dig's question is written in (the debate's, a BCP 47 tag), so its words
   * carry it as on the report page. Null, absent or "und": the words carry no language, as before.
   */
  waitingDigLanguage?: string | null;
  /**
   * Question 18 A (5 Nov): the phone's bottom bar shows "Write my report" now (its own button, the slim line, or the strip
   * grown from the bar: V4BottomStack's `onReportShown`). True: the header's report button steps aside on a phone (below
   * 768 px; app/design/screens/12-map.css), so one is on screen. Absent or false: it shows, as before.
   */
  bottomShowsReport?: boolean;
  /** Task 56c: the person's room read (the map's dig room, read again after each quota moment); absent or null: nothing waits. */
  room?: AskRoom | null;
  /** Task 56c: the debate is public now (the map's public stage is PUBLIC); absent: false, so nothing waits. */
  isPublic?: boolean;
  /** The map's count of paths changed since the newest written report (the answer's `changed_since`): the report is older then. */
  changedSince?: PathsChangedSince | null;
  /** A public debate's page says its newest report is older than a change it shows. */
  publicReportOlder?: boolean;
  /**
   * The investigation read as the page's server made it beside the debate (lib/v4/firstReads.ts); null or absent: none. It stands in
   * until the map's own first report check answers, so the report's button, its older line and the box "Some paths changed since your
   * report" are in the first paint, and nothing above the map arrives later and pushes it down.
   */
  firstRead?: InvestigationReports | null;
}>;

export type MapReport = Readonly<{
  /** The first question's report page (report-f9). */
  href: string;
  stage: ReportStage;
  /**
   * Question 2 A: the first report check has answered (a read, or a check that failed). Until then the top bar's report button
   * holds its place with no words, and the "older than the map" box draws nothing (V4ChangedSince's `reportRead`).
   */
  firstCheckAnswered: boolean;
  /** The investigation read's report versions (empty before it is read): the "older than the map" box's floor (pathsChangedSinceReport). */
  versions: readonly InvestigationReportVersion[];
  /** The top bar's report button (with dig-f29's mark when `good`); nothing while the strip is open there. */
  headerItem: (good: boolean) => ReactNode;
  /**
   * The report is older than the debate: "The report is older than this debate." with "Read the older report", drawn under the page's
   * head (where it can wrap, on a phone too, and moves nothing in the head), while the head keeps only its button ("Write a newer one").
   * Null in every other state.
   */
  olderLine: ReactNode;
  /**
   * The strip, once "Write my report" in the top bar opened it (null otherwise). The header draws it after its account
   * button (V4Header's `after`), so the keyboard meets it where it is seen.
   */
  headerStrip: ReactNode;
  /** Phone: the strip when "Write my report" was pressed in the pinned bar (null otherwise). */
  bottomStrip: ReactNode;
  /** Phone: "Write my report" in the pinned bar opens the strip there; absent while it cannot (it links, as before). */
  writeFromBar: (() => void) | undefined;
  /** Phone (B4): the slim "Good time" line's "Write my report", for focus coming back after "Not yet" when it opened the strip. */
  goodTimeRef: RefObject<HTMLElement | null>;
  /** Phone: the pinned bar's line while the report waits or is written (null otherwise). */
  barStatus: Readonly<{ text: string; working: boolean }> | null;
  /** The waiting card, or null when nothing waits. */
  waitCard: ReactNode;
  /** The rail's "Your report" step line, or undefined when nothing waits. */
  rail: V4RailReport | undefined;
  /** Dig buttons rest (the report waits, is written, or is being asked for), with this quiet reason. */
  digsRest: boolean;
  restReason: string;
  /** dig-f29's report moment may show. */
  momentAllowed: boolean;
  /**
   * Task 56c: while a report could be asked for but waits for the reset, the words that say when it can start ("This report can
   * start after 08:00."); null otherwise. The page greys the phone bar's report job with it and drops the month line's "You can still
   * write your report.".
   */
  waitLine: string | null;
}>;

/** No investigation read yet: no versions (one frozen list, so the map's memos keep it). */
const NO_VERSIONS: readonly InvestigationReportVersion[] = Object.freeze([]);

/** Task 56c: the id of the top bar's line beside a "Write my report" that waits for the reset. */
const REPORT_WAITS_TOP = "v4-report-waits-top";

/** The rail's (and the phone bar's) words for where the report stands, from the shared state words (journey-f22). */
function railOf(stage: ReportStage, writingSince: number | null, catalog: MessageCatalog, locale: string): V4RailReport | undefined {
  const state = reportWaitStateOf(stage);
  if (state === null) return undefined;
  const word = stateWordText(state, catalog, locale);
  const since = writingSince === null ? null : whenText(writingSince, locale);
  const started = since === null ? null : t(catalog, "v4.wait.started", { time: since });
  return {
    text: started === null ? word : `${word} · ${started}`,
    // The design's state (kit.state): the word, then the start time muted beside it, never joined by a dot.
    word,
    since: started,
    working: state.kind === "BEING_WRITTEN"
  };
}

export function useMapReport(input: MapReportInput): MapReport {
  const { catalog, locale } = input;
  // report-d1: with the start step's "carry on to the report" box the report starts by itself, so the map keeps watching.
  const carryOn = carryOnOf(input.answer);
  const watched = useReportWatch(input.servedRunId, input.onReady, carryOn);
  // Before the map's own first check answers, the server's read of the same investigation is what the page knows (`firstRead`).
  const firstRead = input.firstRead ?? null;
  const firstStage = useMemo(() => (firstRead === null ? null : reportStageOf(firstRead)), [firstRead]);
  const watch = watched.read !== null || firstRead === null || firstStage === null ? watched
    : { ...watched, read: firstRead, stage: firstStage, rootRunId: firstRead.root_run_id ?? null };
  const { stage } = watch;
  const canAsk = canAskForReport(stage);
  // The newest finished report, and whether the debate changed after it (the report is one button: write, read, or the older report's two ways).
  const hasReport = watch.read?.current !== null && watch.read?.current !== undefined;
  const older = hasReport && reportOlderOnMap({
    stage, changedSince: input.isDig ? null : input.changedSince ?? null, publicReportOlder: input.publicReportOlder === true
  });
  // A current report stands: nothing pushes "Write a report" (the report page keeps "Update my report"). A newer version that did not
  // finish still offers "Write it again".
  const current = hasReport && !older;
  const askNow = canAsk && (!current || stage.kind === "FAILED");
  // Task 56c: the report waits for the reset, as far as the page is sure (lib/v4/money.ts reportWaitLine), while it could be asked for.
  const room = input.room ?? null;
  const sure = reportWaitLine({ room, isPublic: input.isPublic === true, firstReportLeft: firstReportLeftOf(watch.read), locale });
  const waitLine = askNow && sure !== null ? t(catalog, sure.key, sure.values) : null;
  // WHOLE-11 (public-d3 A, public-f15): a report that was being written and is now written (or did not finish) is a quota
  // moment: the figures read again. A report already done when the page opened is not.
  const stageKindBefore = useRef(stage.kind);
  useEffect(() => {
    const before = stageKindBefore.current;
    stageKindBefore.current = stage.kind;
    if ((before === "WRITING" || before === "WAITING_DIGS") && (stage.kind === "DONE" || stage.kind === "FAILED")) quotaChanged();
  }, [stage.kind]);
  // The header's report button, or its link once the report waits, is written or stands (ACCESS-6: focus can go back to it).
  const headerRef = useRef<HTMLElement | null>(null);
  // Keyboard audit round 4 (B4): on a phone the bottom strip opens from the pinned bar's job or from the slim "Good time" line's
  // own "Write my report" (V4BottomStack's `goodTimeReportRef`). Not yet and Escape give focus back to the one that opened it.
  const goodTimeRef = useRef<HTMLElement | null>(null);
  const bottomFromGoodTime = useRef(false);
  const start = useReportStart({
    watch,
    runId: input.servedRunId ?? input.runId,
    canAsk,
    carryOn,
    waits: waitLine !== null,
    focusOpener: (at: ReportStripPlace) => (at === "top"
      ? headerRef.current
      : (bottomFromGoodTime.current ? goodTimeRef.current : null) ?? input.barJobRef.current)?.focus()
  });
  // Task 56c: after a press refused until the reset, the strip says when (the server said this report is not the debate's first and
  // the debate is public); before the room is read again, the strip's plain reset line.
  const refused = start.note === "WAITS" ? reportWaitLine({ room, isPublic: true, firstReportLeft: false, locale }) : null;
  const stripWaitLine = waitLine ?? (refused === null ? null : t(catalog, refused.key, refused.values));

  // A dig started on this map reopens a closed investigation: the versions are read again, so the button asks again.
  const stageNow = useRef(stage);
  useEffect(() => {
    stageNow.current = stage;
  });
  const digsKey = useRef(input.digsKey);
  const { reread } = watch;
  useEffect(() => {
    if (digsKey.current === input.digsKey) return;
    digsKey.current = input.digsKey;
    if (stageNow.current.kind === "DONE" || stageNow.current.kind === "FAILED") void reread();
  }, [input.digsKey, reread]);

  const root = watch.rootRunId ?? input.servedRunId ?? input.runId;
  const href = levelHref(`/debates/${encodeURIComponent(root)}/report`, input.level);
  const publicLine = useQuestionPublic(watch.rootRunId ?? input.servedRunId, input.free);
  const strip = (place: ReportStripPlace): ReactNode => (
    <V4ReportStrip
      id={`v4-report-strip-${place}`}
      place={place}
      // The browser check (4 Nov): the investigation is read when the page opens, so a dig started on this page since then
      // is known from the page's own digs (`digsKey`), and the strip never says nothing was dug.
      hasDigs={(watch.read?.digs ?? 0) > 0 || input.digsKey !== ""}
      publicLine={publicLine}
      rootRunId={root}
      busy={start.busy}
      note={start.note}
      waitLine={stripWaitLine}
      onWrite={start.write}
      onNotYet={start.notYet}
      emailReport={start.emailReport}
      onEmailReport={start.setEmailReport}
      catalog={catalog}
    />
  );
  const label = t(catalog, stage.kind === "FAILED" ? "v4.investigation.writeAgain" : older ? "v4.reportButton.writeNewer" : "v4.public.report.write");
  // Question 2 A: the first report check has answered (a read, or a check that failed) once any of these is known.
  const firstCheckAnswered = watch.read !== null || watch.checkedAt !== null || watch.reconnecting;
  // Question 18 A: on a phone the header's report button steps aside while the bottom bar shows "Write my report".
  const atBottom = input.bottomShowsReport === true ? " mp-atBottom m4DebReportAtBottom" : "";
  // ...and, before the browser paints, focus held by it goes on to the pinned bar's job (it is hidden only on a phone, where
  // the bar is), without scrolling, never to the page's body.
  const bottomShows = input.bottomShowsReport === true;
  const { barJobRef } = input;
  useBrowserLayoutEffect(() => {
    const top = headerRef.current;
    if (!bottomShows || top === null || document.activeElement !== top) return;
    focusInPlace(barJobRef.current);
  }, [bottomShows, barJobRef]);

  // The place held before the first check, and every state's button, draw all three of the button's words in one cell, invisibly ("Write a
  // report", "Read the report", "Write a newer one"), so they are as wide as the widest and the top bar never moves when the state comes.
  const writeWords = t(catalog, "v4.public.report.write");
  const newerSize = <span className="mp-reportSize" aria-hidden="true" data-size={t(catalog, "v4.reportButton.writeNewer")} />;
  const writingNow = stage.kind === "WAITING_DIGS" || stage.kind === "WRITING";
  const olderLine: ReactNode = older && !writingNow && stage.kind !== "FAILED" ? (
    <p className="sm t2 row g8 m4DebReportOlder" data-report-older="">
      <span>{t(catalog, "v4.reportButton.older")}</span>
      <Link className="link sm" href={href} data-report-read="">{t(catalog, "v4.reportButton.readOlder")}<PendingMark /></Link>
    </p>
  ) : null;
  const headerItem = (goodTime: boolean): ReactNode => {
    // While the strip it opened hangs under it, the button's place is kept, empty, so the head keeps its height and nothing under it moves.
    if (start.at === "top") {
      return (
        <span className={`btn out mp-reportHold m4Btn m4DebReportHold${atBottom}`} aria-hidden="true" data-report-hold=""
          data-hold-label={writeWords} data-hold-other={t(catalog, "v4.reportButton.read")}>{newerSize}</span>
      );
    }
    // Task 56c: no "Good time to write your report" on a button that waits for the reset.
    const good = goodTime && waitLine === null;
    // Question 2 A: before the first check answers, the place is held with no words (ask-f16: nothing moves when it comes).
    // The CSS draws "Write my report" and "See my report" from the attributes in one cell, hidden (app/design/screens/12-map.css), so the
    // place is as wide as the wider of the two and nothing is read out or found as text. The button that comes draws both
    // too, behind its own words (the w6 browser check: "See my report" was narrower, and the quota circle moved).
    if (stage.kind === "UNKNOWN" && !firstCheckAnswered) {
      return (
        <span className={`btn out mp-reportHold m4Btn m4DebReportHold${atBottom}`} aria-hidden="true" data-report-hold=""
          data-hold-label={writeWords} data-hold-other={t(catalog, "v4.reportButton.read")}>{newerSize}</span>
      );
    }
    // The button's words, with the two labels it can show drawn invisibly behind them (app/design/screens/12-map.css .mp-reportLabel).
    const sized = (words: string): ReactNode => (
      <span className="mp-reportLabel m4DebReportLabel" data-size-write={writeWords} data-size-see={t(catalog, "v4.reportButton.read")}>
        <span>{words}</span>
        {newerSize}
      </span>
    );
    const mark = good ? <span className="m4DebReportMark" aria-hidden="true" /> : null;
    const goodWords = good ? <span className="sr">{` · ${t(catalog, "v4.rail.goodTimeTitle")}`}</span> : null;
    // Design Document v2: "Write my report" is a plain outlined button; at a good time for the report it is filled with
    // the brand colour (with its mark and its spoken words).
    // The redesign (12-map.js reportBtn): an outlined button; at a good time for the report it is the filled ink button (the
    // orange one only asks a question), with the spoken words.
    const className = `btn${good ? "" : " out"} mp-reportBtn m4Btn${good ? " m4BtnPrimary" : ""} m4DebReportLink${good ? " m4DebReportGood" : ""}${atBottom}`;
    if (askNow) {
      // Task 56c: while the report waits for the reset, the button stays here, greyed, with the line beside it (journey-f14). On a
      // phone whose bottom bar carries "Write my report" (question 18 A) this button is hidden, and the bar says the line instead.
      const waiting = waitLine !== null;
      const lineShown = waiting && !bottomShows;
      return (
        <>
          <button
            ref={headerRef as RefObject<HTMLButtonElement | null>}
            type="button"
            className={`${className}${waiting ? " off mp-offKeep m4DigWaiting" : ""}`}
            // The wave-2 checks (ACCESS-6's rule on this button): with the start step's carry-on box a press sends at once and
            // may wait for a dig's Undo window; the button keeps its focus (aria-disabled, never native) and ignores presses.
            aria-disabled={start.busy || waiting ? "true" : undefined}
            aria-busy={start.busy ? "true" : undefined}
            aria-describedby={lineShown ? REPORT_WAITS_TOP : undefined}
            onClick={() => {
              if (waiting) {
                replayHighlight(document.getElementById(REPORT_WAITS_TOP));
                return;
              }
              if (!start.busy) start.open("top");
            }}
          >
            {mark}
            {sized(label)}
            {goodWords}
          </button>
          {lineShown ? <span id={REPORT_WAITS_TOP} className="sm t2 mp-reportWaits m4DigWaitLine m4DebReportWaits" data-report-waits="">{waitLine}</span> : null}
        </>
      );
    }
    // W3-4: always there once the answer is served. While the report waits or is written it leads to its page and reads "See my report"
    // (question 2 A); a current report reads "Read the report"; an older one that cannot be asked for here (its investigation closed) leads to
    // the report page for a newer one. A first check that failed keeps a "Write a report" link to the report page.
    const linkWords = writingNow ? "v4.rail.seeReport" : older ? "v4.reportButton.writeNewer" : current ? "v4.reportButton.read" : "v4.public.report.write";
    return (
      <Link ref={headerRef as RefObject<HTMLAnchorElement | null>} className={className} href={href}
        {...(current && !writingNow ? { "data-report-read": "" } : {})}>
        {mark}
        {sized(t(catalog, linkWords))}
        {goodWords}
      </Link>
    );
  };

  // The wave-2 checks (4 Nov, journey-f17's "focus kept where it was"): when the waiting card goes while it holds focus,
  // focus goes on without scrolling the page: to the phone's pinned bar (always in view), else to the header's report link.
  const focusAfterWait = (): void => {
    const bar = input.barJobRef.current;
    focusInPlace(bar !== null && bar.isConnected ? bar : headerRef.current);
  };
  const rail = railOf(stage, watch.writingSince, catalog, locale);
  const barStatus = digsRestFor(stage) && rail !== undefined
    // One line, its parts as sentences (the design writes no " · " between words).
    ? { text: unDot(`${t(catalog, "v4.rail.stepReport")} · ${rail.text}`), working: rail.working }
    : null;
  // Task 56c: while the report waits for the reset, the rail's report step says when it can start.
  const railReport: V4RailReport | undefined = waitLine !== null ? { text: waitLine, word: waitLine, since: null, working: false } : rail;
  return {
    href,
    stage,
    firstCheckAnswered,
    versions: watch.read?.versions ?? NO_VERSIONS,
    headerItem,
    olderLine,
    headerStrip: start.at === "top" ? strip("top") : null,
    bottomStrip: start.at === "bottom" ? strip("bottom") : null,
    // Task 56c: while the report waits, the bar's own greyed job says why and opens nothing.
    writeFromBar: askNow && start.at === null && waitLine === null
      ? () => {
        // Read before the strip opens and the line steps aside (a mouse press in Safari focuses nothing: the bar's job then).
        bottomFromGoodTime.current = goodTimeRef.current !== null && document.activeElement === goodTimeRef.current;
        start.open("bottom");
      }
      : undefined,
    goodTimeRef,
    barStatus,
    waitCard: (
      <V4ReportWait
        stage={stage}
        waitingDig={input.isDig ? null : input.waitingDigQuestion ?? null}
        waitingDigLanguage={input.waitingDigLanguage ?? null}
        writingSince={watch.writingSince}
        slowFrom={watch.slowFrom}
        checkedAt={watch.checkedAt}
        reconnecting={watch.reconnecting}
        onTryNow={watch.tryNow}
        emailed={start.emailed}
        focusPending={start.focusCard}
        onFocused={start.cardFocused}
        onFocusGone={focusAfterWait}
        catalog={catalog}
        locale={locale}
      />
    ),
    rail: railReport,
    digsRest: digsRestFor(stage) || start.busy,
    restReason: t(catalog, "v4.reportWait.digsRest"),
    // dig-f29's "Good time to write your report" never while a current report stands.
    momentAllowed: reportMomentAllowed(stage) && !current,
    waitLine
  };
}
