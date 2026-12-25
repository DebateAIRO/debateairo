"use client";

import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import type { ReportMoment } from "@/lib/v4/mapLooks";
import type { MoneyLine } from "@/lib/v4/money";
import { levelHref } from "@/lib/v4/storage";
import type { ReadingLevel } from "@/lib/v4/types";
import { Beam, I, State, Tile, cx } from "@/components/ui/kit";
import { V4Steps } from "./V4Steps";

/*
 * V4 initial (2026-10-28), D3 rail ("when"): the steps, the rounds, how many open questions could still change the
 * answer, and row D decision 8, "Good time to write your report". No engine number reaches it: the counts are of
 * questions and digs the person can see on the map.
 * V4 screen review (3 Nov):
 *   - map-f28: the one approved count is "Open questions that could still change the answer", said as one line; the
 *     rounds name their state instead of counting digs ("Looking into it", journey-f22's "Ready").
 *   - map-f26 / dig-f29: the page works out the count and the report moment (lib/v4/mapLooks.ts): a question leaves the
 *     count only when a dig comes back Confirmed or Corrected, and "Good time to write your report" follows that rule; a
 *     dig done without it gets the neutral "Your dig is done. Keep digging, or write your report."
 *   - map-f15: there is one "Write my report" button, in the top bar; the rail's note points to it and has none of its own.
 *   - map-d3 / map-f23: the rail also comes as a 56 px strip of four marks (laptops, "marks"), as the line above the map
 *     that carries the count and the notes ("notes"), and as the steps alone on one line (the foot of the phone's map,
 *     "steps").
 *   - journey-f18 / read-f25: the steps are the one step marker every V4 page shows (V4Steps), always all four, "Your
 *     question · What we'll look into · The map · Your report"; a dig's page shows the four too.
 */

/**
 * Owner review 3 Nov (wait-f2): `paused` counts the digs paused at the month wall, apart from the running ones (absent:
 * none). A paused dig is not running, but it has not finished either. So with `waiting`, the digs that wait for their AIs in line.
 */
export type V4DigCounts = Readonly<{ running: number; done: number; failed: number; paused?: number; waiting?: number }>;

/**
 * Decision 8, first version (the engine has no "little is left" rule yet): nothing open is left without a dig, or at
 * least one dig is done and none is still running (or paused: it has not finished, as before it was counted apart).
 * Kept for callers that pass no `moment` (dig-f29's rule is in lib/v4/mapLooks.ts, reportMoment).
 */
export function goodTimeForReport(openLeft: number, digs: V4DigCounts): boolean {
  return openLeft === 0 || (digs.done > 0 && digs.running === 0 && (digs.paused ?? 0) === 0 && (digs.waiting ?? 0) === 0);
}

type RailProps = Readonly<{
  runId: string;
  /**
   * The reading level the person chose, carried by the report link (Decision A: the level lives in the address).
   * R2REG-5: null when none was chosen, so the link never invents one.
   */
  level: ReadingLevel | null;
  /**
   * No longer read: journey-f18 / read-f25 (3 Nov) show the same four steps on every page, a dig's included. Kept optional
   * so callers that still pass it need no change.
   */
  showReadStep?: boolean;
  /** Open questions that could still change the answer (map-f26: only a Confirmed or Corrected dig takes one off). */
  openLeft: number;
  digs: V4DigCounts;
  /**
   * "column": the wide desktop rail; "strip": the 768–1099 px top strip; "marks": the laptop's 56 px strip of steps;
   * "notes": the line above the laptop's map (the count, the notes); "steps": the steps alone on one line.
   */
  variant: "column" | "strip" | "marks" | "notes" | "steps";
  /**
   * W3-4 (the money rule, owner 31 Oct): the usage area's notices — running work went past today's or this week's
   * allowance and used part of the next one to finish (lib/v4/money.ts borrowLines). Shares only, never a price.
   */
  usageNotes?: readonly MoneyLine[];
  /** dig-f29: the report moment as the page works it out; absent: decision 8's first version (goodTimeForReport). */
  moment?: ReportMoment;
  /** A phone: "Write my report" is in the bar at the foot of the screen, so the words that point below the answer are left out. */
  reportAtFoot?: boolean;
  /**
   * V4 screen review (3 Nov 2026), report-d2: the report waits for digs, is being written ("Being written · Started 14:02",
   * with the working dot) or could not be written; its step says so. Absent: nothing waits.
   */
  report?: V4RailReport;
  /** report-f9: the first question's report page (a dig's map links there too). Absent: this debate's own, as before. */
  reportHref?: string;
  catalog: MessageCatalog;
  locale: string;
}>;

/** report-d2: the "Your report" step's state line, in the shared state words (lib/v4/stateWords.ts), and whether it works. */
export type V4RailReport = Readonly<{
  /** The whole line, for screen-reader words that need one string. */
  text: string;
  /** The state's word and when it started (null: not known), drawn as the design's state with its muted time. */
  word: string;
  since: string | null;
  working: boolean;
}>;

function Steps(props: Readonly<{ rail: RailProps; reportHref: string }>) {
  const { catalog } = props.rail;
  // The design's four steps (kit.steps), the same as at the top of every V4 page.
  return (
    <V4Steps
      current="map"
      shape="line"
      hrefs={{ report: props.reportHref }}
      catalog={catalog}
    />
  );
}

/** "Round 1: the first answer" in the design's two parts: the name in ink, the rest in the line's own colour. */
function NamedLine(props: Readonly<{ text: string }>) {
  const at = props.text.search(/[:\uFF1A]/u);
  if (at <= 0 || at >= props.text.length - 1) return <span>{props.text}</span>;
  return <span><span className="b">{props.text.slice(0, at + 1)}</span>{props.text.slice(at + 1)}</span>;
}

/**
 * map-f28: the rounds name what state they are in; nothing counts the digs. Owner review 3 Nov (wait-f2): a round whose
 * only open digs are paused at the month wall shows the still pause mark and says "Paused". The redesign (12-map.js .mp-rail):
 * the rounds are one line above the map, each round's state a state mark.
 */
function Rounds(props: Readonly<{ rail: RailProps }>) {
  const { digs, catalog, locale, report } = props.rail;
  const paused = digs.paused ?? 0;
  const waiting = digs.waiting ?? 0;
  const anyDig = digs.running + paused + waiting + digs.done + digs.failed > 0;
  const roundOpen = digs.running > 0 || paused > 0 || waiting > 0;
  return (
    <p className="mp-rounds sm m4DebRailRounds">
      <span className="m4DebRailDone"><NamedLine text={t(catalog, "v4.rail.round1")} /></span>
      {anyDig ? (
        <span className={`row g8 nowrap${roundOpen ? "" : " m4DebRailDone"}`}>
          <NamedLine text={t(catalog, "v4.rail.round2")} />
          {digs.running > 0 ? <State kind="run" className="state run m4DebRailNote">{tPlural(catalog, "v4.rail.digsRunning", digs.running, locale)}</State> : null}
          {waiting > 0 ? <State kind="wait" className="state wait m4DebRailNote">{t(catalog, "v4.state.WAITING.noTime")}</State> : null}
          {paused > 0 ? <State kind="wait" className="state wait m4DebRailNote">{tPlural(catalog, "v4.rail.digsPaused", paused, locale)}</State> : null}
          {!roundOpen && digs.done > 0 ? <State kind="done" className="state done m4DebRailNote">{tPlural(catalog, "v4.rail.digsDone", digs.done, locale)}</State> : null}
          {/* When every dig failed, the round says only that: never "Ready" before it. */}
          {digs.failed > 0 ? <State kind="bad" className="state bad m4DebRailNote">{tPlural(catalog, "v4.rail.digsFailed", digs.failed, locale)}</State> : null}
        </span>
      ) : null}
      {/* report-d2: the report's state, where the rail's report step said it. */}
      {report === undefined ? null : (
        <span className="row g8 nowrap m4DebRailReportState" data-report-state="">
          <span className="b">{t(catalog, "v4.rail.stepReport")}</span>
          <State kind={report.working ? "run" : "wait"} className={cx("state", report.working ? "run" : "wait", report.working && "m4WaitDot-PULSE")} extra={report.since}>
            {report.word}
          </State>
        </span>
      )}
    </p>
  );
}

/**
 * The rail's line alone while digs are at work (a page that has no rail of its own, such as a public debate's page opened by its owner): the
 * rounds and their states, with the thread on its edge; nothing once every dig has finished.
 */
export function V4DigProgress(props: Readonly<{ running: number; paused: number; waiting: number; catalog: MessageCatalog; locale: string }>) {
  if (props.running + props.paused + props.waiting === 0) return null;
  const rail: RailProps = {
    runId: "", level: null, openLeft: 0, variant: "column", catalog: props.catalog, locale: props.locale,
    digs: { running: props.running, paused: props.paused, waiting: props.waiting, done: 0, failed: 0 }
  };
  return (
    <div className="mp-rail m4DebRail m4DebRail-column" role="group" aria-label={t(props.catalog, "v4.rail.roundsTitle")} data-dig-progress="">
      {props.running > 0 ? <Beam /> : null}
      <div className="mp-tHead"><Tile icon="map" kind="pair" size="sm" /><Rounds rail={rail} /></div>
    </div>
  );
}

/** The one approved count, as one line: the number in ink. */
function OpenLine(props: Readonly<{ rail: RailProps }>) {
  const [before = "", after = ""] = t(props.rail.catalog, "v4.rail.openLeftLine", { count: SLOT }).split(SLOT);
  return (
    <p className="sm m4DebRailBlock m4DebRailOpen">
      {before}<span className="b num">{props.rail.openLeft}</span>{after}
    </p>
  );
}

function Usage(props: Readonly<{ rail: RailProps }>) {
  const notes = props.rail.usageNotes ?? [];
  if (notes.length === 0) return null;
  return (
    <div className="note quiet mp-railNote m4DebRailBlock m4DebRailUsage" role="status">
      <I.info />
      <div>{notes.map((note) => <p key={note.key} className="t2 m4DebRailUsageNote">{t(props.rail.catalog, note.key, note.values)}</p>)}</div>
    </div>
  );
}

/** dig-f29 / map-f15: the report moment in words, pointing to the one "Write my report" button where it stands under the answer. */
function ReportNote(props: Readonly<{ rail: RailProps }>) {
  const { rail } = props;
  const moment: ReportMoment = rail.moment !== undefined
    ? rail.moment
    : goodTimeForReport(rail.openLeft, rail.digs) ? "GOOD" : null;
  if (moment === null) return null;
  if (moment === "DIG_DONE") {
    return <p className="sm t2 mp-railNote m4DebRailDigDone" role="note">{t(rail.catalog, "v4.rail.digDoneNeutral")}</p>;
  }
  return (
    <div className="note quiet mp-railNote m4DebRailGoodTime" role="note">
      <I.doc />
      <div>
        <p className="b m4DebRailGoodTitle">{t(rail.catalog, "v4.rail.goodTimeTitle")}</p>
        <p className="t2">
          {rail.openLeft === 0 ? t(rail.catalog, "v4.rail.goodTimeNoneOpen") : t(rail.catalog, "v4.rail.goodTimeStarDone")}
          {rail.reportAtFoot === true ? null : ` ${t(rail.catalog, "v4.rail.goodTimeHint")}`}
        </p>
      </div>
    </div>
  );
}

/** A sign no catalogue sentence holds, to cut the count's sentence around its number. */
const SLOT = "\u2063\u2063";

export function V4Rail(props: RailProps) {
  const { runId, level, variant, catalog } = props;
  const reportHref = props.reportHref ?? levelHref(`/debates/${encodeURIComponent(runId)}/report`, level);
  if (variant === "steps") {
    return <div className={`m4DebRail m4DebRail-${variant}`}><Steps rail={props} reportHref={reportHref} /></div>;
  }
  if (variant === "notes") {
    return (
      <div className="stack g12 m4DebRail m4DebRail-notes">
        <OpenLine rail={props} />
        <Usage rail={props} />
        <ReportNote rail={props} />
      </div>
    );
  }
  // The redesign (12-map.js): the steps sit at the top of the page, so the rail is the line above the map: a pair tile, the
  // rounds and their states, then the one approved count; a thread travels its edge while a dig is really at work.
  return (
    <>
      <div className={`mp-rail m4DebRail m4DebRail-${variant}`} role="group" aria-label={t(catalog, "v4.rail.roundsTitle")}>
        {props.digs.running > 0 ? <Beam /> : null}
        <div className="mp-tHead"><Tile icon="map" kind="pair" size="sm" /><Rounds rail={props} /></div>
        <OpenLine rail={props} />
      </div>
      <Usage rail={props} />
      <ReportNote rail={props} />
    </>
  );
}
