"use client";

import Link from "next/link";
import { PendingMark } from "@/components/ui/PendingMark";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type {
  Answer, AnswerStory, DigLinks, InvestigationReports, InvestigationReportVersion, MainAnswerVersion, OtherCompanyChecked, RunTotals
} from "@debateai/contract";
import { AuthGate, type ServerSessionChecks } from "@/components/AuthGate";
import {
  Beam, CardGo, HowSure, I, Mix, Says, ShadeKey, Spot, State, Tile, TrustWord as TrustChip, cx, type IconName, type TileKind
} from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { ThreadsHost } from "@/components/ui/ThreadsCanvas";
import { V4ReportDigWait } from "@/components/v4/V4DigUndo";
import { V4PublicMark } from "@/components/v4/V4PublicMark";
import { V4RunTotals } from "@/components/v4/V4Totals";
import { readRunCallsOnce, refreshRunCalls, useRunCallsFollow } from "@/lib/v4/runCalls";
import { ReportActsRow, ReportTake, useReportActs } from "@/components/v4/V4ReportActs";
import { ReportBack, ReportSteps } from "@/components/v4/V4ReportHeader";
import { useQuestionPublic, useReportRoom } from "@/components/v4/V4ReportStrip";
import { CitedText } from "@/components/v4/V4CitedText";
import { V4OtherPages, V4SearchNote, V4SourceList, V4WebNoteLine } from "@/components/v4/V4Sources";
import { answerSureSentence, howSureSentence } from "@/components/v4/V4TrustBar";
import { contractClient, isNotFound } from "@/lib/contractClient";
import { pageFetch } from "@/lib/pageAccount";
import { focusIsLost } from "@/lib/focusGuard";
import { isLocale } from "@/lib/i18n/locales";
import { questionLocale } from "@/lib/i18n/questionLocale";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { takenBack } from "@/lib/v4/takenBack";
import { refusalWhyKey } from "@/lib/v4/refusalWords";
import { V4RefusalFacts } from "@/components/v4/V4RefusalFacts";
import { pathTrustWord } from "@/lib/report/pathTrust";
import { reportSupportedForLocale } from "@/lib/report/reportLanguage";
import { STORY_POLLING, unreadableStory } from "@/lib/v3/useAnswerStory";
import { addedLines, ownWords, startsWithLabel } from "@/lib/v4/askText";
import { pointSourceTargets } from "@/lib/v4/sourceCodes";
import { firstReportLeftOf, mayBeWaitedFor, reportWaitLineOf, waitingDigQuestionOf } from "@/lib/v4/reportWriting";
import {
  ownViewLineKey, ownViewOf, versionAnswerWord, versionPathGroups, versionPathWord, type OwnView, type ReportPathGroup, type VersionPath
} from "@/lib/v4/reportPaths";
import { digLinksFor, readQuestionIndex, type IndexEntry } from "@/lib/v4/digIndex";
import {
  loadAnswer, loadDigView, loadInvestigation, loadStory, loadV4, reopenInvestigation, storyReadFailed, writeReport, type FinishedReportVersion
} from "@/lib/v4/load";
import { useOneCompanyFollow } from "@/lib/v4/oneCompanyFollow";
import { lateIsNull } from "@/lib/lateIsNull";
import { type ReportFirstRead, type ServedLoad } from "@/lib/v4/reportFirstRead";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { inZone, useDateZone } from "@/lib/v4/useDateZone";
import { buildV4Map } from "@/lib/v4/mapModel";
import { v4EndGameOf } from "@/lib/v4/endGameModel";
import { V4EndGameCard, V4EndGameDetails } from "@/components/v4/V4EndGame";
import {
  countTrust, mainAnswerOneCompany, mainAnswerVersionAt, oneCompanyReportPaths, oneCompanyWord, pointWasChecked, wordsOfMap, wordsOfReportPaths,
  type PointCounts
} from "@/lib/v4/trust";
import { digQuestionIsAi } from "@/lib/v4/mapLooks";
import { companyHeadKey, companyLineKey, companyStateOf, otherCheckedOnReport, reportCheckedKey, SAME_COMPANY_MARK_KEY, SAME_COMPANY_MEANING_KEY, stillArguedMeaningKey } from "@/lib/v4/oneCompany";
import { mergeDigLinks, readDigRecords } from "@/lib/v4/accountMemory";
import { waitForDigs } from "@/lib/v4/digUndo";
import { loadedLevelOf } from "@/lib/v4/debateLevel";
import { replayHighlight } from "@/lib/v4/highlight";
import { reportWaitLine } from "@/lib/v4/money";
import { publicPageHref, publicStageOf, readShareWho, usePublicStage } from "@/lib/v4/publicState";
import { quotaChanged } from "@/lib/v4/quotaPulse";
import { keepsGoing, stateWordText, whenText, type WaitState } from "@/lib/v4/stateWords";
import {
  basisKey, TRUST_WORDS, type DigLink, type DigView, type ReadingLevel, type TrustCounts, type TrustWord, type V4Map, type V4Path, type V4Point,
  type V4Section, type V4WebNote
} from "@/lib/v4/types";

/*
 * V4 initial (2026-10-28), D5: the report. A document made from the same served answer as the map — nothing is
 * invented; parts the engine has no data for yet ("Gives up:", the per-round rewrite) are left out (row D 3, 4).
 * Fix wave 1, Decision A: nothing is kept in the browser — the level comes from the address (or, N7, the account), and
 * the digs from the account (N11: its dig records, then its question list by text).
 * Perplexity plan W2-6 (2026-10-30): the report shows the web part as the map does — the debate's web note (Free, a
 * failed search, switched off) above the paths, each path's own search note, and at the expert level each point's
 * sources and each path's other pages (listed only: the report has no buttons).
 * R22 W5-1: the final report over the investigation (the debate and all its digs): "Write my report", its versions (newest
 * first, the current one marked), the chosen version under the approved sections (W0-1 §2.6) with its sources, and while the
 * newest is being written the page says so and reads it again. Once a finished version stands, "Keep digging" reopens it.
 * R22 decision 17: the current version downloads as its own plain PDF (app/debates/[id]/report/pdf, made by code from the
 * stored version). The route's HEAD says whether that PDF can be made: a language the fonts cannot print yet (Arabic)
 * offers the browser's Print instead, with a plain line.
 *
 * The owner's screen review (3 Nov 2026, OWNER-PICKS-2026-11-03.md "report"; Round 2 answered A throughout):
 *  - f3: once a report exists the page IS the report; the first debate's answer waits behind a closed row at the bottom
 *    ("See the first debate's answer"). Before then a card says "Your report isn't written yet" with Write my report, and the
 *    first answer follows under "Your first answer (not your report yet)". Each version shows its own answer and its own
 *    paths. f1: a written report shows its full answer under its short answer, as the PDF does.
 *  - r2-20: a path shows its bar and ONE trust word (lib/report/pathTrust.ts), never "Held up", "Partly held", "Set aside"
 *    or "Fell"; f18: bars show shades and words, the counts only in the bar's hidden label.
 *  - f2, f6, f7, f8: the report's reads and presses say what happened, never a time nobody measured; a slow report says so
 *    after 15 minutes and keeps checking, at once when the tab or the network comes back. f9: a dig's report address moves
 *    to the first question's report. f10: a report that cannot be found says so.
 *  - f5, f11, f12: the old V3 PDF is gone from V4; the report's PDF is made from inside the page. Finding 40 (owner, 16 Dec:
 *    design B): Download PDF, Share and More stand on the cover (V4ReportActs.tsx), the download for the newest version only.
 *  - f13, r2-13: on paper each source prints its address, the version prints its own date, and Free's web line is its
 *    short honest half. f14: AI text carries the debate's language and follows its own direction. f16: the report's space
 *    is held while it loads; after a press focus moves to the status line. f17: under a written report, how digging goes
 *    on. f19: "How sure we are" at every reading level.
 *
 * The owner's answers of 5 Nov 2026 (OPEN-OWNER-QUESTIONS-2026-11-04.md, "Your answers" and its follow-ups):
 *  - The page offers no "Open in the classic view": the foot link and the small link under "Ask a new question" went, and
 *    the header's account menu is handed no classic address either (every debate on the main site is a V4 one).
 *  - 35 A: "Link copied." stays until the next Share choice, as the "Public" line's does (the copy-failed line already
 *    did). Each choice first clears the line, so a second "Link copied." is read out again.
 *  - The level ruling: a debate keeps the level it was asked at, and the line above the title says "Report" with no level.
 *    The details are shown at the level the run read names (reading_level), and at Plain words when it names none; never
 *    at a level from the address (7 Nov). Since 9 Nov no link of this page carries a ?level= (the map's links into it
 *    dropped theirs in the start step's Task 76l): the ways back to this debate's map, its digs' maps and the address
 *    moves carry none, and every page reads the debate's own level. "Ask a new question" carries none either: a new
 *    question picks its own level.
 *  - 4 A: the version list in the long form with the year, clocks in 24 hours. The third round (5 Nov afternoon): the start
 *    of writing on another day in the long form too ("Started 4 November 2026, 14:02"), through the same helper as the
 *    map's report line, the waiting card and the list of your questions (lib/v4/stateWords.ts whenText).
 *
 * The screen flicker check (1 Jan 2027): every load showed four views in a row ("One moment…", "Loading…", the loading tray, an empty
 * frame) before the report, and the cover then grew twice as its totals line and its Download PDF arrived. Now the page's server
 * answers the gates' checks and makes the report's first read with the session cookie (`serverChecks`, `firstRead`:
 * lib/v4/reportFirstRead.ts), so the report is the page it sends. Where it cannot (a failed read, a debate still running, a version
 * being written), the browser reads as before behind ONE waiting view (ReportWaiting), which the report replaces without rising in.
 * The cover holds its totals line and its download from its first draw, and the versions list is drawn in both its places, the
 * screen's width showing one (22-report.css).
 */

type Props = Readonly<{
  id: string;
  locale: string;
  /** Accepted and unused since 9 Nov: the report never reads a level from its address (the 5 Nov level ruling). */
  initialLevel?: ReadingLevel | null;
  catalog: MessageCatalog;
  newDebateCatalog: MessageCatalog;
  /** The gates' checks as the page's server answered them with the session cookie (AuthGate's `serverChecks`); null: the browser checks. */
  serverChecks?: ServerSessionChecks | null;
  /** The report's first read as the page's server made it (lib/v4/reportFirstRead.ts); null: the browser reads, behind the waiting view. */
  firstRead?: ReportFirstRead | null;
}>;

type ReportLoad =
  | Readonly<{ kind: "LOADING" }>
  | Readonly<{ kind: "ERROR" }>
  /** report-f10: no such debate, or another account's (the API answers both with a 404). */
  | Readonly<{ kind: "NOT_FOUND" }>
  | Readonly<{ kind: "NOT_READY"; failed: boolean }>
  /** readFailures: failed story reads in a row (V3's rule: the fourth one is accepted as the story's state). */
  /** level: the level the debate was asked at, as its run read names it (null: the read names none). */
  | Readonly<{
    kind: "SERVED"; runId: string; answer: Answer; story: AnswerStory | null; readFailures: number; language: string | null;
    level: ReadingLevel | null;
    /** Only AIs from one company took part, as the debate's run read says (lib/v4/load.ts): the cover and "How this was checked" say so. */
    oneCompany: boolean;
    /** With it: what AIs of another company checked in the debate since. */
    otherChecked: OtherCompanyChecked | undefined;
  }>;

/** Which companies' AIs took part, as one read of the debate says it. */
type CompaniesRead = Readonly<{ oneCompany: boolean; otherChecked: OtherCompanyChecked | undefined }>;

/** A dig as the report lists it; `view` is undefined while it loads and null when it could not be read just now. */
type ReportDig = Readonly<{ link: DigLink; view: DigView | null | undefined }>;

/*
 * R2TIME-3 / R2TIME-7: the same rule as the map page's story poll. While the story is being written it is read again
 * on a chained timer (never two reads in flight), backing off 10 s → 20 s → 40 s → 60 s; there is no try cap while it
 * is WRITING. The page gives up only after V3's read-failure limit (failed reads in a row) or about 15 minutes in all.
 */
const STORY_POLL_FIRST_MS = 10_000;
const STORY_POLL_MAX_MS = 60_000;
const STORY_WAIT_MAX_MS = 15 * 60_000;
/** report-f8: once a report has been written for 15 minutes the page says so and keeps checking, slowly. */
const REPORT_SLOW_POLL_MS = 120_000;
/**
 * report-f7 (review F1): a version this page's own "Write my report" press began closes within this of the press (the
 * server's clock against this computer's). Beyond it the page cannot tell that its press began the writing.
 */
const PRESS_MATCH_MS = 5 * 60_000;
/**
 * How long the report's first draw waits for its totals line's read, and for the read of the public mark under its question (ms).
 * Both are extras: the report is not held for them longer than this, and one that comes later is shown when it comes, as before.
 */
const TOTALS_HOLD_MS = 3_000;
/** A dig's path sits one step in per level, up to four steps (as in the PDF). */
const PATH_LEVEL_STEPS = 4;
/**
 * A report whose run read names no level shows its details at Plain words, because the owner ruled on 5 Nov that the level
 * choice on the first screen always starts on Plain words (second round of follow-ups), and a public page reads such a
 * debate the same way. No level is taken from the address or the account (7 Nov, as the start-step session's map does).
 * This is the page's own default, not a server rule: the server gives a debate asked without a level no reader sentence at
 * all (packages/kernel/src/reading-level.ts). Spec D5's "Some background" default is gone here. The map page's default
 * (V4DebateClient's DEFAULT_LEVEL, still "Some background") moves to Plain words in the start-step session's first-screen
 * change (wiring list item 20), so a debate's map and report agree. Until then the two differ only on the map: this page
 * draws Plain words and Some background alike (only Expert adds to it).
 */
const DEFAULT_LEVEL: ReadingLevel = "plain";

/** The level the report's details are shown at: the debate's own, as its run read names it, else Plain words. */
export function reportLevelOf(debateLevel: ReadingLevel | null): ReadingLevel {
  return debateLevel ?? DEFAULT_LEVEL;
}

/** report-f14: what marks AI text: the debate's language (when known) and its own writing direction. */
type AiProps = Readonly<{ "data-ai-generated": "true"; dir: "auto"; lang?: string }>;
/** A list holding AI text only follows that text's direction too, so its markers and padding sit on the reading side. */
type AiListProps = Readonly<{ dir: "auto"; lang?: string }>;
/**
 * An item of such a list: marked as AI text, in the debate's language, with no direction of its own. The list's dir="auto"
 * then reads the items' text and takes their direction, and the items take the list's. With a direction on every item the
 * list found no text of its own (dir="auto" skips elements that carry dir) and stayed left to right on an English page, so
 * an Arabic item's bullet went past the page's edge (the w6 browser check, 5 Nov).
 */
type AiItemProps = Readonly<{ "data-ai-generated": "true"; lang?: string }>;

const usableTag = (tag: string | null | undefined): string | null =>
  tag === undefined || tag === null || tag.trim().length === 0 || tag === "und" ? null : tag;
function aiProps(language: string | null): AiProps {
  return language === null ? { "data-ai-generated": "true", dir: "auto" } : { "data-ai-generated": "true", dir: "auto", lang: language };
}
function aiListProps(language: string | null): AiListProps {
  return language === null ? { dir: "auto" } : { dir: "auto", lang: language };
}
function aiItemProps(language: string | null): AiItemProps {
  return language === null ? { "data-ai-generated": "true" } : { "data-ai-generated": "true", lang: language };
}
/**
 * The person's question, as AI text is shown (the debate's language, its own direction) but never marked as AI-generated: the
 * owner's Art. 50(2) rule, "Never mark the question", even when an AI wrote some of its words first.
 */
function ownProps(language: string | null): AiListProps {
  return aiListProps(language);
}
/** An item of a list of a dig's questions: marked as AI text only when the AIs wrote it (dig-f20), in the debate's language. */
function digItemProps(language: string | null, ai: boolean): AiItemProps | Readonly<{ lang?: string }> {
  return ai ? aiItemProps(language) : language === null ? {} : { lang: language };
}

/** A finished debate's first read as the page keeps it. */
function servedOf(result: ServedLoad): Extract<ReportLoad, { kind: "SERVED" }> {
  return {
    kind: "SERVED",
    runId: result.runId,
    answer: result.answer,
    story: result.story,
    readFailures: storyReadFailed(result.story) ? 1 : 0,
    language: usableTag(result.language) ?? usableTag(result.story?.language),
    level: loadedLevelOf(result),
    oneCompany: result.oneCompany === true,
    otherChecked: result.otherChecked
  };
}

/**
 * What a page's server handed over and a page has already opened on. The browser keeps the pages it left and draws one again on Back
 * with the same props: a report written since, or a sign-out, would then not show. Each is opened on once; after that the browser asks
 * again, as it always did.
 */
const openedOnBefore = new WeakSet<object>();

export function V4ReportClient({ id, locale, catalog, newDebateCatalog, serverChecks: givenChecks = null, firstRead: givenRead = null }: Props) {
  const [firstTime] = useState(() => ![givenChecks, givenRead].some((given) => given !== null && openedOnBefore.has(given)));
  useEffect(() => {
    for (const given of [givenChecks, givenRead]) if (given !== null) openedOnBefore.add(given);
  }, [givenChecks, givenRead]);
  const serverChecks = firstTime ? givenChecks : null;
  const firstRead = firstTime ? givenRead : null;
  const mapHref = `/debates/${encodeURIComponent(id)}`;
  // AuthGate reads newDebate.* keys (checking session / sign-in redirect), so it gets that namespace. While the gates check in the
  // browser (the server could not answer them), they show the report's own waiting view, the one its reads then keep.
  return (
    <AuthGate catalog={newDebateCatalog} serverChecks={serverChecks ?? undefined}
      checkingView={<ReportWaiting catalog={catalog} back={<ReportBack catalog={catalog} href={mapHref} />} steps={<ReportSteps catalog={catalog} mapHref={mapHref} />} />}>
      {() => (
        // Keyed by the address: another debate's report starts from its own first read, never from the last one's state.
        <ReportBody key={id} id={id} locale={locale} catalog={catalog} first={firstRead !== null && firstRead.load.runId === id ? firstRead : null}
          // With both gates answered by the server the report is the page's first look; else the waiting view stood before it.
          firstLook={serverChecks?.legalClear === true} />
      )}
    </AuthGate>
  );
}

type InvestigationState =
  | Readonly<{ kind: "LOADING" }>
  /** report-f2: the versions could not be read just now. */
  | Readonly<{ kind: "FAILED" }>
  | Readonly<{ kind: "READ"; read: InvestigationReports }>;

type Investigation = Readonly<{
  state: InvestigationState;
  /** Reads the versions again now (after a press); a read that fails keeps what the page shows and answers null. */
  reread: () => Promise<InvestigationReports | null>;
  /** report-f2's Try again: the first read again. */
  retry: () => void;
  /** That read is on its way: the card stays, its button says it is busy, and a press meanwhile sends nothing. */
  retryBusy: boolean;
  /** report-f8's Check again while a version is being written. */
  checkNow: () => void;
  /** report-f7: this page is about to send its own "Write my report" (the version it begins started writing then). */
  notePress: () => void;
  /**
   * When the newest version's writing started (ms), only when this visit knows it (review F1): it saw the digs it waited for
   * finish, its own press began it, or the investigation has no digs to wait for. Null otherwise, and while it is not being
   * written or waits for digs.
   */
  writingSince: number | null;
  /** report-f8: the newest version has been written for 15 minutes or more, as far as this visit can tell. */
  slow: boolean;
}>;

/** The newest version of a read that is written; 0 when none is. */
const newestFinishedOf = (read: InvestigationReports): number =>
  read.versions.reduce((newest, version) => (finishedVersion(version) ? Math.max(newest, version.report_version) : newest), 0);

/**
 * R22 W5-1: the investigation's report versions, read on their own. While the newest is being written it is read again on
 * the story poll's chained timer (never two reads in flight, 10 s → 20 s → 40 s → 60 s). report-f8: the page never stops
 * checking: after 15 minutes it checks every 2 minutes and says it is taking longer, and it checks at once when the tab
 * comes back or the network returns.
 * `beforeNewReport`: awaited before a read that brings a report this page has not shown yet is drawn, so that report is drawn from the answer
 * that stands when it is. It never rejects, and the page's first read never waits for it.
 */
function useInvestigation(runId: string | null, beforeNewReport: (runId: string) => Promise<void>,
  first: Readonly<{ runId: string; read: InvestigationReports }> | null = null): Investigation {
  const [state, setState] = useState<InvestigationState>(first === null ? { kind: "LOADING" } : { kind: "READ", read: first.read });
  const [attempt, setAttempt] = useState(0);
  /** Keyboard audit 2026-11-12 (V4C-7): Try again keeps the failed card (and its focused button) until the read answers. */
  const retrying = useRef(false);
  const [retryBusy, setRetryBusy] = useState(false);
  const forRun = useRef(runId);
  forRun.current = runId;
  // Review F1: a version may wait 20 to 40 minutes for a dig, and its `closed_at` is when "Write my report" was pressed, so
  // the page says when writing started only when this visit saw it start. By version: whether this visit saw it wait for
  // digs, when writing is known to have started, and when this visit first saw it being written (the 15 minutes count
  // from there when the start is not known, so "taking longer" never comes early).
  const sawWaiting = useRef(new Set<number>());
  const startedAt = useRef(new Map<number, number>());
  const firstSeenWriting = useRef(new Map<number, number>());
  const pressedAt = useRef<number | null>(null);

  const drawn = useRef<Readonly<{ runId: string | null; finished: number }> | null>(
    first === null ? null : { runId: first.runId, finished: newestFinishedOf(first.read) });
  const beforeNew = useRef(beforeNewReport);
  beforeNew.current = beforeNewReport;

  const apply = useCallback((read: InvestigationReports) => {
    drawn.current = { runId: forRun.current, finished: newestFinishedOf(read) };
    const newest = read.versions.at(-1);
    if (newest?.state === "WRITING") {
      const version = newest.report_version;
      if (newest.waiting_for_digs > 0) sawWaiting.current.add(version);
      else {
        const now = Date.now();
        if (!firstSeenWriting.current.has(version)) firstSeenWriting.current.set(version, now);
        if (!startedAt.current.has(version)) {
          const closed = Date.parse(newest.closed_at);
          const pressed = pressedAt.current;
          // Seen waiting, now not: writing started about now. No digs: it started when the version closed. This page's press
          // began it: the version closed with that press, and no dig was waited for since (it would read as waiting first).
          if (sawWaiting.current.has(version)) startedAt.current.set(version, now);
          else if (read.digs === 0) startedAt.current.set(version, closed);
          else if (pressed !== null && Math.abs(closed - pressed) <= PRESS_MATCH_MS) startedAt.current.set(version, closed);
        }
      }
    }
    setState({ kind: "READ", read });
  }, []);
  /** A later read, drawn; one that brings a new report waits for `beforeNewReport` first, and is dropped when no longer `wanted`. */
  const applyLater = useCallback(async (read: InvestigationReports, forRunId: string, wanted: () => boolean): Promise<void> => {
    if (drawn.current?.runId === forRunId && newestFinishedOf(read) > drawn.current.finished) {
      await beforeNew.current(forRunId);
      if (!wanted()) return;
    }
    apply(read);
  }, [apply]);

  useEffect(() => {
    // `first`: the page's server read the versions with the page (never one being written); they are read here only on Try again.
    if (first !== null && attempt === 0 && runId === first.runId) return;
    if (!retrying.current) {
      setState({ kind: "LOADING" });
      setRetryBusy(false);
    }
    retrying.current = false;
    if (runId === null) return;
    let active = true;
    const failed = (): void => {
      if (!active) return;
      // Try again may come much later: a report its read brings is new to this page.
      drawn.current = { runId, finished: 0 };
      setRetryBusy(false);
      setState({ kind: "FAILED" });
    };
    Promise.resolve().then(() => loadInvestigation(runId)).then(
      (read) => {
        if (!active) return;
        if (read === null) {
          failed();
          return;
        }
        void applyLater(read, runId, () => active).then(() => { if (active) setRetryBusy(false); });
      },
      failed
    );
    return () => { active = false; };
    // `first` is the page's own and does not change while it stands.
  }, [runId, attempt, applyLater]);

  const reread = useCallback(async (): Promise<InvestigationReports | null> => {
    if (runId === null) return null;
    const read = await Promise.resolve().then(() => loadInvestigation(runId)).catch(() => null);
    if (read !== null && forRun.current === runId) await applyLater(read, runId, () => forRun.current === runId);
    return read;
  }, [runId, applyLater]);

  const read = state.kind === "READ" ? state.read : null;
  const newest = read?.versions.at(-1) ?? null;
  const writing = newest?.state === "WRITING" ? newest : null;
  const writingVersion = writing?.report_version ?? null;
  const check = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (runId === null || writingVersion === null) return;
    let active = true;
    let timer: number | undefined;
    let inFlight = false;
    let delay = STORY_POLL_FIRST_MS;
    const startedAt = Date.now();
    const tick = async (): Promise<void> => {
      if (inFlight) return;
      inFlight = true;
      window.clearTimeout(timer);
      const next = await Promise.resolve().then(() => loadInvestigation(runId)).catch(() => null);
      if (active && next !== null) await applyLater(next, runId, () => active);
      inFlight = false;
      if (!active) return;
      if (next !== null && next.versions.at(-1)?.state !== "WRITING") return;
      delay = Date.now() - startedAt >= STORY_WAIT_MAX_MS ? REPORT_SLOW_POLL_MS : Math.min(STORY_POLL_MAX_MS, delay * 2);
      timer = window.setTimeout(() => void tick(), delay);
    };
    const onVisible = () => { if (document.visibilityState === "visible") void tick(); };
    const onOnline = () => { void tick(); };
    check.current = () => { void tick(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    timer = window.setTimeout(() => void tick(), delay);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      check.current = () => undefined;
    };
  }, [runId, writingVersion, applyLater]);

  // While digs still run, writing has not started; after that, it started when this visit knows (else no time is said).
  const writingNow = writing === null || writing.waiting_for_digs > 0 ? null : writing.report_version;
  const writingSince = writingNow === null ? null : startedAt.current.get(writingNow) ?? null;
  // The 15 minutes count from the known start, else from when this visit first saw the version being written.
  const slowFrom = writingNow === null ? null : writingSince ?? firstSeenWriting.current.get(writingNow) ?? null;
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (slowFrom === null) return;
    const left = slowFrom + STORY_WAIT_MAX_MS - Date.now();
    if (left <= 0) {
      setSlow(true);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), left);
    return () => window.clearTimeout(timer);
  }, [slowFrom]);

  return {
    state,
    reread,
    retry: () => {
      retrying.current = true;
      setRetryBusy(true);
      setAttempt((value) => value + 1);
    },
    retryBusy,
    checkNow: () => check.current(),
    notePress: () => { pressedAt.current = Date.now(); },
    writingSince,
    slow
  };
}

function ReportBody({ id, locale, catalog, first: fromServer, firstLook }: Readonly<{
  id: string;
  locale: string;
  catalog: MessageCatalog;
  /** This debate's first read as the page's server made it; null: every read is made here. */
  first: ReportFirstRead | null;
  /** No waiting view stood before this (the server answered the gates' checks). */
  firstLook: boolean;
}>) {
  // Owner's level ruling (5 Nov): the report shows its details at the level its debate was asked at, as the run read names
  // it (`reading_level`, which the map's loader hands on as `level`: the start-step session's Task 75c), and Plain words
  // when it names none (`level` below); never a level from the address or the account (7 Nov). Since 9 Nov the address's
  // `?level=` is not read at all: no link of this page, and no address move, carries one.

  // report-f9: the debate this page reads. A dig's report address moves to the first question's (the investigation's root).
  const [target, setTarget] = useState(id);
  useEffect(() => { setTarget(id); }, [id]);

  const [load, setLoad] = useState<ReportLoad>(() => (fromServer === null ? { kind: "LOADING" } : servedOf(fromServer.load)));
  const [attempt, setAttempt] = useState(0);
  // The report is what the page opens on (no waiting view before it): its cover then rises in, as a page's first look does.
  const openedOn = useRef(true);
  useEffect(() => { openedOn.current = false; }, []);
  // B1's rule: a story still being written reads as such until the page stops waiting for it.
  const [storyGaveUp, setStoryGaveUp] = useState(false);
  // The level the details are shown at: the debate's own when its run read names it, else Plain words (reportLevelOf).
  const level: ReadingLevel = reportLevelOf(load.kind === "SERVED" ? load.level : null);

  useEffect(() => {
    // `fromServer`: the page's server read this debate with the page. It is read here only on Try again or once the address moved.
    if (fromServer !== null && attempt === 0 && target === fromServer.load.runId) return;
    let active = true;
    setLoad({ kind: "LOADING" });
    setStoryGaveUp(false);
    loadV4(target).then(
      (result) => {
        if (!active) return;
        if (result.kind === "SERVED") {
          setLoad(servedOf(result));
        } else {
          setLoad({ kind: "NOT_READY", failed: result.run.state === "FAILED" });
        }
      },
      (failure: unknown) => { if (active) setLoad(isNotFound(failure) ? { kind: "NOT_FOUND" } : { kind: "ERROR" }); }
    );
    return () => { active = false; };
    // `fromServer` is the page's own and does not change while it stands.
  }, [target, attempt]);

  // report-f9 (review F5): a dig whose own answer cannot be read (still running, or failed) is in an investigation too, which
  // names the first question: its report address moves there as well. Its own line shows only once that read has answered.
  const notReady = load.kind === "NOT_READY";
  const [rootChecked, setRootChecked] = useState<string | null>(null);
  useEffect(() => {
    if (!notReady) return;
    let active = true;
    setRootChecked(null);
    void Promise.resolve().then(() => loadInvestigation(target)).catch(() => null).then((read) => {
      if (!active) return;
      const root = read?.root_run_id ?? null;
      if (root !== null && root.toLowerCase() !== target.toLowerCase()) {
        window.history.replaceState(null, "", `/debates/${encodeURIComponent(root)}/report`);
        setTarget(root);
        return;
      }
      setRootChecked(target);
    });
    return () => { active = false; };
  }, [notReady, target]);
  const notReadyShown = notReady && rootChecked === target;

  // DATA-3: the fourth failed story read in a row ends the wait too (buildV4Map reads a failed read as "still being
  // written" until the page gives up).
  const gaveUp = storyGaveUp || (load.kind === "SERVED" && load.readFailures >= STORY_POLLING.readFailureLimit);
  const map: V4Map | null = useMemo(
    () => load.kind === "SERVED" ? buildV4Map({ runId: load.runId, answer: load.answer, story: load.story, storyGaveUp: gaveUp,
      ...(load.oneCompany ? { oneCompany: true } : {}) }) : null,
    [load, gaveUp]
  );

  // A story still being written, or a read that failed for a moment, is read again (rule above); a failed read is
  // accepted only on the fourth failure in a row (DATA-3).
  const answerId = load.kind === "SERVED" ? load.answer.answer_id : null;
  const answerVersion = load.kind === "SERVED" ? load.answer.answer_version : null;
  const storyPending = map !== null && !gaveUp && map.storyState === "WRITING";
  const retrying = storyPending && load.kind === "SERVED" && storyReadFailed(load.story);
  useEffect(() => {
    if (answerId === null || answerVersion === null || !storyPending) return;
    let active = true;
    let timer: number | undefined;
    let delay = STORY_POLL_FIRST_MS;
    let failuresInARow = 0;
    const startedAt = Date.now();
    // null: the read itself threw; it counts as a failed read, labelled as V3 labels it.
    const settle = (read: AnswerStory | null): AnswerStory => {
      const next = read ?? unreadableStory(answerId, answerVersion, "STORY_READ_FAILED");
      setLoad((current) => {
        if (current.kind !== "SERVED" || current.answer.answer_id !== answerId) return current;
        if (!storyReadFailed(next)) return { ...current, story: next, readFailures: 0 };
        const readFailures = current.readFailures + 1;
        // Until the limit the page keeps what it shows; the last failure then becomes the story's state.
        return readFailures < STORY_POLLING.readFailureLimit ? { ...current, readFailures } : { ...current, story: next, readFailures };
      });
      return next;
    };
    const tick = async (): Promise<void> => {
      let read: AnswerStory | null = null;
      try {
        read = await loadStory(answerId, undefined, answerVersion);
      } catch {
        read = null;
      }
      if (!active) return;
      const next = settle(read);
      if (storyReadFailed(next)) {
        failuresInARow += 1;
        // The failure limit ends the wait through `readFailures` (gaveUp above); nothing more to schedule.
        if (failuresInARow >= STORY_POLLING.readFailureLimit) return;
      } else {
        failuresInARow = 0;
        // Written (or finally unavailable): the effect stops here; `storyPending` turns false on the next render.
        if (next.status !== "WRITING") return;
      }
      if (Date.now() - startedAt >= STORY_WAIT_MAX_MS) {
        setStoryGaveUp(true);
        return;
      }
      delay = Math.min(STORY_POLL_MAX_MS, delay * 2);
      timer = window.setTimeout(() => void tick(), delay);
    };
    timer = window.setTimeout(() => void tick(), delay);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [answerId, answerVersion, storyPending]);

  const runId = load.kind === "SERVED" ? load.runId : null;
  // The main answer's versions as read again since (a dig landed while the report was open); the load's own until then.
  const [followedVersions, setFollowedVersions] = useState<Readonly<{ runId: string; history: readonly MainAnswerVersion[] }> | null>(null);
  // The debate's one-company fact and its answer's versions, read again and drawn together: the fact only with the versions, so a one-company
  // note never goes before the answer's own note can stand in for it. A read that fails changes nothing; of two reads, the later started wins.
  const standReads = useRef({ started: 0, drawn: 0 });
  const readWhatStands = useCallback(async (followed: string, factRead: Promise<CompaniesRead | null>, answerRead: Promise<Answer | null>): Promise<void> => {
    const turn = standReads.current.started += 1;
    const [value, answer] = await Promise.all([factRead, answerRead]);
    if (answer === null || turn < standReads.current.drawn) return;
    standReads.current.drawn = turn;
    setFollowedVersions({ runId: followed, history: answer.main_answer?.history ?? [] });
    if (value !== null) setLoad((was) => (was.kind === "SERVED" && was.runId === followed ? { ...was, ...value } : was));
  }, []);
  // A dig may have landed while the page sat open with nothing read again: a report that finishes writing is drawn from what stands then.
  // Nothing reads the answer again after it, so a read of it that fails here is tried once more.
  // The totals line as this page first read it for the report's cover (the server's read, or the one the first draw waits for below):
  // the line is then in the cover's first draw, and does not arrive later and push Share and More down.
  const [firstTotals, setFirstTotals] = useState<Readonly<{ runId: string; totals: RunTotals | null }> | null>(
    fromServer === null ? null : { runId: fromServer.load.runId, totals: fromServer.totals });
  const readFirstTotals = useCallback(async (followed: string): Promise<void> => {
    const totals = await lateIsNull(readRunCallsOnce(followed).then((calls) => calls?.totals ?? null), TOTALS_HOLD_MS);
    setFirstTotals({ runId: followed, totals });
  }, []);
  // A report that finishes writing brings its totals line with it, for the same reason.
  const investigation = useInvestigation(runId, useCallback((followed: string) => Promise.all([readWhatStands(followed,
    contractClient.readRun(followed).then((run) => ({ oneCompany: run.one_company === true, otherChecked: run.other_company_checked }), () => null),
    loadAnswer(followed).then((again) => again ?? loadAnswer(followed))), readFirstTotals(followed)]).then(() => undefined), [readWhatStands, readFirstTotals]),
  fromServer === null ? null : { runId: fromServer.load.runId, read: fromServer.investigation });
  // report-f15: on Free, "This question is public, so your report will be public too." before writing (unless the
  // question's check kept it private: the visibility read then says PRIVATE).
  const free = map?.webNote === "FREE";
  const publicRead = useQuestionPublic(runId, free);
  const read = investigation.state.kind === "READ" ? investigation.state.read : null;
  // report-f9: every report address leads to the first question's report. A dig's moves there, and the address follows.
  const rootRunId = read?.root_run_id ?? null;
  const elsewhere = runId !== null && rootRunId !== null && rootRunId.toLowerCase() !== runId.toLowerCase();
  useEffect(() => {
    if (!elsewhere || rootRunId === null) return;
    window.history.replaceState(null, "", `/debates/${encodeURIComponent(rootRunId)}/report`);
    setTarget(rootRunId);
  }, [elsewhere, rootRunId]);
  // journey-f20: the debate's public stage, for the mark under its question. V4 start step, Task 56c (public-f25): read once here, so
  // the write button also knows the debate is public (a further report on a public debate waits for the reset).
  // The stage the page's server read stands until the browser's own read answers, and the browser's own first draw waits for
  // it (TOTALS_HOLD_MS at most), so the mark is in the report's first paint: coming after it, it pushed the whole report down.
  const stageRead = usePublicStage(elsewhere ? null : runId);
  const stageGiven = fromServer !== null && runId === fromServer.load.runId;
  const givenVisibility = fromServer?.visibility ?? null;
  const givenStage = useMemo(() => (givenVisibility === null ? null : publicStageOf(givenVisibility)), [givenVisibility]);
  const publicStage = stageRead !== undefined ? stageRead : stageGiven ? givenStage : null;
  const [stageWaited, setStageWaited] = useState<string | null>(null);
  useEffect(() => {
    if (runId === null) return;
    const timer = setTimeout(() => setStageWaited(runId), TOTALS_HOLD_MS);
    return () => clearTimeout(timer);
  }, [runId]);
  const stageKnown = stageRead !== undefined || stageGiven || stageWaited === runId;
  // The same read says whether a Free question is public, so its line before the write button is in the first paint too.
  const publicToo = publicRead || (free && publicStage?.kind === "PUBLIC");

  // Decision A: digs are found again from the account's question list (lib/v4/digIndex.ts); read once — the report is a
  // snapshot. Digs are newer than their parent, so the list is paged only until this run has been seen (FIXES2,
  // R2DIG-6). A failed list read leaves the digs out quietly.
  const questionLine = load.kind === "SERVED" ? load.answer.question_line : null;
  const [index, setIndex] = useState<readonly IndexEntry[] | null>(fromServer === null ? null : fromServer.index);
  useEffect(() => {
    // `fromServer`: the rows that place this debate's digs came with the page.
    if (runId === null || (fromServer !== null && runId === fromServer.load.runId)) return;
    let active = true;
    setIndex(null);
    readQuestionIndex(undefined, { untilRunId: runId }).then(
      (entries) => { if (active) setIndex(entries); },
      () => { if (active) setIndex([]); }
    );
    return () => { active = false; };
  }, [runId]);

  // N11: the dig records (read once too) decide which debates are digs of this one; the text finds only digs without a
  // record. A failed read leaves the records out (null), and the digs found by text stay.
  const [records, setRecords] = useState<DigLinks | null | undefined>(fromServer === null ? undefined : fromServer.records);
  useEffect(() => {
    // `fromServer`: so did the dig records.
    if (runId === null || (fromServer !== null && runId === fromServer.load.runId)) return;
    let active = true;
    setRecords(undefined);
    readDigRecords(runId).then(
      (found) => { if (active) setRecords(found); },
      () => { if (active) setRecords(null); }
    );
    return () => { active = false; };
  }, [runId]);

  const digLinks: readonly DigLink[] = useMemo(
    () => runId === null || questionLine === null || index === null || records === undefined
      ? [] : mergeDigLinks(records, digLinksFor(runId, questionLine, map, index, catalog), map),
    [runId, questionLine, map, index, records, catalog]
  );

  // Each dig's follow-up is read once (by its run id), even when the links are worked out again after the story lands.
  // `fromServer`: the digs the page's server read count as asked for.
  const [views, setViews] = useState<ReadonlyMap<string, DigView | null>>(() => new Map(fromServer === null ? [] : fromServer.views));
  const requested = useRef(new Set<string>(fromServer === null ? [] : fromServer.views.map(([childRunId]) => childRunId)));
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);
  useEffect(() => {
    for (const link of digLinks) {
      if (requested.current.has(link.childRunId)) continue;
      requested.current.add(link.childRunId);
      const done = (view: DigView | null) => {
        if (alive.current) setViews((current) => new Map(current).set(link.childRunId, view));
      };
      loadDigView(link).then(done, () => done(null));
    }
  }, [digLinks]);
  // A dig its person took back while it waited is no dig of this report.
  const digs: readonly ReportDig[] = digLinks.map((link) => ({ link, view: views.get(link.childRunId) })).filter((dig) => !takenBack(dig.view?.terminalReason));
  // The report shows the totals as they stand: read again when it opens, and when a dig it reads changes state (its digs are
  // read again while the report waits for them), so a dig that settles while the report is open is counted (lib/v4/runCalls.ts).
  // With the server's first read the cover and its totals line are drawn in the page's first pass, and the line asks in that same pass:
  // what this visit read before is dropped ahead of it (a layout effect runs before the line's own), so the line still asks once.
  useBrowserLayoutEffect(() => {
    if (fromServer !== null) refreshRunCalls(fromServer.load.runId);
  }, []);
  useRunCallsFollow(runId, digs.map((dig) => `${dig.link.childRunId}:${dig.view?.state ?? "unread"}`).join(","), { freshOnOpen: fromServer === null });
  // Read here, the report's first draw waits for the totals line of a report that stands (only its cover shows the line), for
  // TOTALS_HOLD_MS at most. Declared after the follow above, so this read is the fresh one the line itself then shares.
  const reportStands = investigation.state.kind === "READ" && investigation.state.read.current !== null;
  useEffect(() => {
    if (runId === null || !reportStands || (fromServer !== null && runId === fromServer.load.runId)) return;
    void readFirstTotals(runId);
    // `fromServer` is the page's own and does not change while it stands.
  }, [runId, reportStands, readFirstTotals]);
  const totalsRead = !reportStands || firstTotals?.runId === runId;
  // A dig that lands while the report is open (its digs are read again while the report waits for them) can end the debate being one
  // company's, or bring a main answer one company wrote: the fact and the main answer's versions are read again then, in place.
  useOneCompanyFollow(runId, digs.every((dig) => dig.view !== undefined)
    ? digs.map((dig) => `${dig.link.childRunId}:${dig.view?.state ?? "unread"}`).join(",") : null,
  useCallback((followed: string, oneCompany: boolean, otherChecked?: OtherCompanyChecked) => {
    void readWhatStands(followed, Promise.resolve({ oneCompany, otherChecked }), loadAnswer(followed));
  }, [readWhatStands]));
  // report-f16: the digs are listed together once every one is read, never filling in one by one (and the page waits for
  // them, review F6, so the section is there from the first draw).
  const digsReady = index !== null && records !== undefined && digs.every((dig) => dig.view !== undefined);

  // report-f7 (review F7): while the report waits for digs, every dig it may be waiting for (running, waiting for a spot, or
  // finished but still rewriting its path, or not readable) is read again each time the versions are, so the line names
  // the dig that is really still going. One read per dig at a time.
  const linksNow = useRef(digLinks);
  linksNow.current = digLinks;
  const viewsNow = useRef(views);
  viewsNow.current = views;
  const rereading = useRef(new Set<string>());
  useEffect(() => {
    const newest = read?.versions.at(-1);
    if (newest?.state !== "WRITING" || newest.waiting_for_digs === 0) return;
    for (const link of linksNow.current) {
      const view = viewsNow.current.get(link.childRunId);
      if (view === undefined || (view !== null && !mayBeWaitedFor(view)) || rereading.current.has(link.childRunId)) continue;
      rereading.current.add(link.childRunId);
      const done = (next: DigView | null) => {
        rereading.current.delete(link.childRunId);
        if (alive.current && next !== null) setViews((current) => new Map(current).set(link.childRunId, next));
      };
      loadDigView(link).then(done, () => done(null));
    }
  }, [read]);
  // The one dig the report still waits for, by its question, for "Your report starts when your dig on … finishes." (report-f7's
  // rule, shared with the map since the owner's 5 Nov answer 23 A: lib/v4/reportWriting.ts).
  const runningDig = waitingDigQuestionOf(digs);

  // The person's own words, not the added lines. R2TIME-8: the site's DocumentTitle names the tab (and a printed file)
  // after the h1, so the "Report:" prefix sits inside the h1 (hidden on screen) instead of a document.title write.
  const ownQuestion = map !== null ? ownWords(map.question) : null;
  const language = load.kind === "SERVED" ? load.language : null;

  const mapHref = `/debates/${encodeURIComponent(target)}`;
  // A new question picks its own level on the first screen (owner, 5 Nov: it starts on "Plain words"), so no ?level= here.
  const askHref = "/debates";
  // Owner review 3 Nov (map-f30): a debate that did not finish has no map; the way back is to its page, which offers
  // "Ask this again". Review F5: only once the page knows it stays here (a failed dig's address moves to the first
  // question's report), so the header never names the wrong way back for a moment.
  const failed = load.kind === "NOT_READY" && load.failed && notReadyShown;

  // R22 decision 17: whether the current version's PDF can be made. report-f11: a check that fails offers it (the download then says
  // if it cannot be made); only a clear 404 hides it. While the check is on its way the choice is drawn by the route's own rule for
  // the question's language (`pdfComing`), which is what the check answers by: drawn only once the check had answered, the key
  // arrived after the cover and pushed Share and More aside (screen flicker check, 1 Jan 2027).
  const pdfComing = reportSupportedForLocale(questionLocale(language, isLocale(locale) ? locale : "en"));
  const current = read?.current ?? null;
  const pdfHref = runId === null ? null : `/debates/${encodeURIComponent(runId)}/report/pdf`;
  const [pdfCheck, setPdfCheck] = useState<"CHECKING" | "OFFERED" | "REFUSED">("CHECKING");
  useEffect(() => {
    setPdfCheck("CHECKING");
    if (current === null || pdfHref === null) return;
    let active = true;
    Promise.resolve().then(() => pageFetch(pdfHref, { method: "HEAD", credentials: "same-origin" })).then(
      (response) => { if (active) setPdfCheck(response.status === 404 ? "REFUSED" : "OFFERED"); },
      () => { if (active) setPdfCheck("OFFERED"); }
    );
    return () => { active = false; };
  }, [current, pdfHref]);

  const pdfOffered = current !== null && (pdfCheck === "OFFERED" || (pdfCheck === "CHECKING" && pdfComing));
  const acts = useReportActs(pdfOffered ? pdfHref : null, current);

  // The page is drawn once the debate, its report versions and its digs are read (report-f16: one placeholder until then).
  // A dig found only later (by its text, once the story lands) shows "Loading…" in its own section; the page stays drawn.
  const readable = load.kind === "SERVED" && map !== null && ownQuestion !== null && investigation.state.kind !== "LOADING" && !elsewhere;
  const drawnFor = useRef<string | null>(null);
  if (readable && digsReady && totalsRead && stageKnown) drawnFor.current = target;
  const ready = readable && ((digsReady && totalsRead && stageKnown) || drawnFor.current === target);
  // Keyboard audit 2026-11-12 (V4C-9): "Try again" on a page that could not load gives way to "Loading…", then to the report:
  // focus goes to its title, unless it moved on meanwhile (else it would be left on the page as a whole).
  const pageRetried = useRef(false);
  useEffect(() => {
    if (!ready || !pageRetried.current) return;
    pageRetried.current = false;
    const title = document.getElementById("v4-report-title");
    if (title === null || !focusIsLost()) return;
    if (!title.hasAttribute("tabindex")) title.setAttribute("tabindex", "-1");
    title.focus();
  }, [ready]);
  // Download PDF (`pdf`: the version shown is the newest finished one and its PDF can be made), Share and More.
  const actsRow = (pdf: boolean) => (
    <ReportActsRow acts={acts} pdf={pdf} ownPage readWho={() => readShareWho(target)} mapHref={mapHref} publicAddress={publicPageHref}
      privateAddress={`${mapHref}/report`} catalog={catalog} />
  );
  const back = (
    <ReportBack catalog={catalog} href={load.kind === "NOT_FOUND" ? null : mapHref} backKey={failed ? "v4.report.backToQuestion" : "v4.report.backToMap"} />
  );
  const steps = <ReportSteps catalog={catalog} mapHref={load.kind === "NOT_FOUND" ? null : mapHref} />;

  if (load.kind !== "SERVED" || map === null || ownQuestion === null) {
    // One waiting view from the gates' checks to the report (report-f16's tray, now for the debate's own read too): a bare "Loading…"
    // line stood here first, then the tray, each a different size. It is this same block that then holds the state's statement, so
    // focus held in it stays through a Try again (V4C-9).
    const waiting = load.kind === "LOADING" || (load.kind === "NOT_READY" && !notReadyShown);
    return (
      <ReportFrame catalog={catalog} back={back}>
        <article className="rp-doc" id="page-content" tabIndex={-1} data-report-state="">
          {steps}
          <div {...(waiting ? WAITING_TRAY : { className: "rp-open" })}>
            {waiting ? <p className="t2">{t(catalog, "v4.report.loadingReport")}</p> : null}
            {load.kind === "ERROR" ? (
              <Says icon="warn" kind="bad" h="h-sec" tag="p"
                title={<span role="alert">{t(catalog, "v4.report.loadFailed")}</span>}
                acts={(
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      pageRetried.current = true;
                      setAttempt((value) => value + 1);
                    }}
                  >
                    {t(catalog, "v4.common.retry")}
                  </button>
                )} />
            ) : null}
            {load.kind === "NOT_FOUND" ? (
              <Says icon="search" kind="" h="h-sec" tag="p" title={t(catalog, "v4.report.notFound")}
                acts={<Link className="btn cta" href={askHref}>{t(catalog, "v4.debate.askNew")}</Link>} />
            ) : null}
            {notReadyShown && load.kind === "NOT_READY" && load.failed ? (
              <Says icon="warn" kind="bad" h="h-sec" tag="p" title={t(catalog, "v4.report.failed")}
                acts={(
                  <>
                    {/* map-f30: back to the debate's own page, where "Ask this again" is; report-f10: Ask a new question. */}
                    <Link className="btn" href={mapHref}>{t(catalog, "v4.report.backToQuestion")}<PendingMark /></Link>
                    <Link className="btn out" href={askHref}>{t(catalog, "v4.debate.askNew")}</Link>
                  </>
                )} />
            ) : null}
            {notReadyShown && load.kind === "NOT_READY" && !load.failed ? (
              <Says icon="clock" kind="pair" h="h-sec" tag="p" title={t(catalog, "v4.report.notReady")}
                acts={<Link className="btn out" href={mapHref}>{t(catalog, "v4.report.backToMap")}<PendingMark /></Link>} />
            ) : null}
          </div>
        </article>
      </ReportFrame>
    );
  }

  if (!ready) {
    return (
      <ReportFrame catalog={catalog} back={back}>
        <article className="rp-doc" id="page-content" tabIndex={-1}>
          {steps}
          <div {...WAITING_TRAY}><p className="t2">{t(catalog, "v4.report.loadingReport")}</p></div>
        </article>
      </ReportFrame>
    );
  }

  const hasReport = current !== null;
  // A read that failed cannot say whether a report exists, so the first answer waits behind the same closed row.
  const firstFolded = hasReport || investigation.state.kind === "FAILED";
  const firstIds = firstFolded ? "rp-f-" : "rp-";
  const first = (
    <FirstAnswer map={map} level={level} locale={locale} catalog={catalog} language={language} ids={firstIds} folded={firstFolded} mapHref={mapHref}
      digs={digs} digsReady={digsReady} storyPending={storyPending} retrying={retrying}
      warn={load.answer.advice_line === true || load.answer.end_game?.harm === true} />
  );
  const question = (
    <>
      <span className="sr">{t(catalog, "v4.report.titlePrefix")} </span>
      <span {...ownProps(language)}>{ownQuestion}</span>
    </>
  );

  return (
    <ReportArea
      runId={load.runId}
      investigation={investigation}
      mainAnswers={followedVersions !== null && followedVersions.runId === load.runId ? followedVersions.history : load.answer.main_answer?.history ?? []}
      runningDig={runningDig}
      webNote={map.webNote}
      publicToo={publicToo}
      isPublic={publicStage?.kind === "PUBLIC"}
      free={free}
      pdfRefused={pdfCheck === "REFUSED"}
      mapHref={mapHref}
      locale={locale}
      language={language}
      catalog={catalog}
      back={back}
      actsRow={actsRow}
      take={pdfOffered ? (line) => <ReportTake acts={acts} line={line} catalog={catalog} /> : null}
      // Before the first version is written: whether it will have a PDF (the route's own rule for the question's language).
      pdfComing={pdfComing}
      totals={firstTotals !== null && firstTotals.runId === load.runId ? firstTotals.totals : null}
      risesOnOpen={firstLook && openedOn.current}
      steps={steps}
      question={question}
      lead={(
        <>
          {/* On paper the document opens with the brand line. */}
          <p className="rp-printBrand" aria-hidden="true">DebateFirst</p>
          {/* journey-f20: a debate with a public page says so under its question, with its link (not on paper). */}
          <V4PublicMark stage={publicStage} catalog={catalog} />
          {/* A dig still in its Undo window (pressed on the map just before) is waited for. */}
          <V4ReportDigWait runId={load.runId} catalog={catalog} />
        </>
      )}
      first={first}
      firstFolded={firstFolded}
      firstToc={firstFolded ? [] : firstAnswerToc(map, level, digs, catalog)}
      oneCompany={load.oneCompany}
      otherChecked={load.otherChecked}
      firstWords={wordsOfMap(map)}
      points={map.points}
    />
  );
}

/* ---------- the parts the report is drawn with (build/app/screens/22-report.js) ---------- */

/** A place in the side column's "On this page": the section's id and its title. */
export type TocItem = Readonly<{ id: string; label: string }>;

/**
 * The one view the page shows while it waits, from the gates' checks to the report (report-f16: the report's space is held while it
 * loads): the page's own frame, the way back, the steps, and the tray that holds the report's room down to the foot of the screen
 * (22-report.css), so the site's footer stays below it and does not show and leave again. WAITING_TRAY is that tray; the page's own
 * reads draw it in the frame they keep.
 */
const WAITING_TRAY = { className: "tray rp-open rp-loading", role: "status", "data-report-loading": "" } as const;

function ReportWaiting({ catalog, back, steps }: Readonly<{ catalog: MessageCatalog; back: ReactNode; steps: ReactNode }>) {
  return (
    <ReportFrame catalog={catalog} back={back}>
      <article className="rp-doc" id="page-content" tabIndex={-1}>
        {steps}
        <div {...WAITING_TRAY}><p className="t2">{t(catalog, "v4.report.loadingReport")}</p></div>
      </article>
    </ReportFrame>
  );
}

/**
 * The page: the side column (the way back, where the reader is, the versions; Share and More until a finished version is shown) and the document. Marked
 * `data-rl-page` (a redesigned V4 page: the V4 wrapper's old colours step back, app/design/screens/20-lists-report.css).
 */
export function ReportFrame({ catalog, back, share = null, contents = null, versions = null, children }: Readonly<{
  catalog: MessageCatalog;
  back: ReactNode;
  share?: ReactNode;
  contents?: ReactNode;
  versions?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <div className="main wide" data-rl-page="">
      <div className="side rp-wrap">
        <aside className="rp-aside" aria-label={t(catalog, "v4.report.asideLabel")}>
          {back}
          {contents}
          {versions}
          {share}
        </aside>
        {children}
      </div>
    </div>
  );
}

/**
 * Where the reader is among the sections: one thread down the side, a knot a section. The section at the top of the screen
 * is marked as the reader scrolls (the first one before that), and a press marks the one it leads to.
 */
export function ReportToc({ items, label }: Readonly<{ items: readonly TocItem[]; label: string }>) {
  const [on, setOn] = useState<string | null>(items[0]?.id ?? null);
  const key = items.map((item) => item.id).join("|");
  useEffect(() => {
    setOn(items[0]?.id ?? null);
    if (typeof IntersectionObserver === "undefined" || items.length === 0) return;
    const seen = new Map<string, boolean>();
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
      const top = items.find((item) => seen.get(item.id) === true);
      if (top !== undefined) setOn(top.id);
    }, { rootMargin: "0px 0px -60% 0px" });
    for (const item of items) {
      const section = document.getElementById(item.id);
      if (section !== null) observer.observe(section);
    }
    return () => observer.disconnect();
    // The items are the same while their ids are.
  }, [key]);
  if (items.length === 0) return null;
  return (
    <nav className="rp-toc" aria-label={label}>
      <ol>
        {items.map((item) => (
          <li key={item.id}>
            <a href={`#${item.id}`} className={item.id === on ? "on" : undefined} aria-current={item.id === on ? "true" : undefined}
              onClick={() => setOn(item.id)}>
              <i aria-hidden="true" /><span>{item.label}</span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A hanging title with the small tile that says what kind of section it is (grey; ink for the answer, which is settled). */
function Head({ as: Tag, icon, kind = "", title, wide = false, id, ai }: Readonly<{
  as: "h2" | "h3"; icon: IconName; kind?: TileKind; title: ReactNode; wide?: boolean; id?: string; ai?: AiProps;
}>) {
  return (
    <Tag className={cx("q rp-hd", wide && "rp-wide")} id={id}>
      <Tile icon={icon} kind={kind} size="sm" /><span {...ai}>{title}</span>
    </Tag>
  );
}

/** A section of running text: its title hangs on the left, the text keeps one readable column on the right. */
function Row({ id, icon, kind, title, children }: Readonly<{ id: string; icon: IconName; kind?: TileKind; title: string; children: ReactNode }>) {
  return (
    <section className="rp-row rp-ch" id={id} aria-labelledby={`${id}-h`}>
      <Head as="h2" icon={icon} kind={kind} title={title} id={`${id}-h`} />
      {children}
    </section>
  );
}

/** The first sentence of a text (its lead, which the design sets larger), and what follows it. */
function leadOf(text: string): readonly [string, string] {
  const at = text.indexOf(". ");
  return at < 0 ? [text, ""] : [text.slice(0, at + 1), text.slice(at + 2)];
}

/** What would change the answer: the hinge of the report, set apart in its own tray under the map's star. */
function Hinge({ id, title, text, language }: Readonly<{ id: string; title: string; text: string; language: string | null }>) {
  const [first, rest] = leadOf(text);
  return (
    <section className="tray rp-hinge" id={id} aria-labelledby={`${id}-h`}>
      <div className="trayTop"><h2 className="h-sec row g8 nowrap" id={`${id}-h`}><span className="rp-star" aria-hidden="true">★</span><span>{title}</span></h2></div>
      <div className="panel lg rp-hingeIn" {...aiProps(language)}>
        <p className="q big">{first}</p>
        {rest.length > 0 ? <p className="rp-text">{rest}</p> : null}
      </div>
    </section>
  );
}

/** A part made of things a person opens (the paths, the sources): its title large, then its cards. */
function Part({ id, title, after, children }: Readonly<{ id: string; title: string; after?: ReactNode; children: ReactNode }>) {
  return (
    <section className="rp-part" id={id} aria-labelledby={`${id}-h`}>
      <div className="rp-partTop"><h2 className="q big" id={`${id}-h`}>{title}</h2>{after}</div>
      {children}
    </section>
  );
}

/** What the shades mean, in the trust words (kit.key). `only`: a one-company debate's, only the shades it shows; `grey`: how many points are the bars' grey part. */
function Key({ catalog, only, grey = 0 }: Readonly<{ catalog: MessageCatalog; only?: ReadonlySet<TrustWord>; grey?: number | undefined }>) {
  return (
    <ShadeKey sure={t(catalog, "v4.trust.SURE")} cased={t(catalog, "v4.trust.SURE_FOR_CASE")}
      argued={t(catalog, "v4.trust.STILL_ARGUED")} fell={t(catalog, "v4.trust.DIDNT_HOLD")}
      {...(grey > 0 ? { same: t(catalog, SAME_COMPANY_MARK_KEY) } : {})} {...(only === undefined ? {} : { only })} />
  );
}

/** A trust word's chip (kit.tw) in its own shade. */
const TW_KIND: Readonly<Record<TrustWord, "sure" | "case" | "argued" | "failed">> = {
  SURE: "sure", SURE_FOR_CASE: "case", STILL_ARGUED: "argued", DIDNT_HOLD: "failed"
};
function Word({ word, catalog }: Readonly<{ word: TrustWord; catalog: MessageCatalog }>) {
  return <TrustChip kind={TW_KIND[word]}><span data-report-word-chip={word}>{t(catalog, `v4.trust.${word}`)}</span></TrustChip>;
}

/** The four-shade bar (kit.mix) with its words for a screen reader: shades and words only, never a count (report-f18). */
function Bar({ counts, unchecked = 0, sameCompanyAgreed, catalog, oneCompany = false }: Readonly<{ counts: TrustCounts; unchecked?: number;
  /** How many points carry the grey mark: the bar's grey part, named in the words. */
  sameCompanyAgreed?: number | undefined; catalog: MessageCatalog;
  /** One company's AIs wrote it: its words never say that it is sure. */
  oneCompany?: boolean }>) {
  const sentence = howSureSentence(counts, catalog, unchecked, oneCompany, sameCompanyAgreed);
  return (
    <>
      <Mix sure={counts.SURE} cased={counts.SURE_FOR_CASE} same={sameCompanyAgreed ?? 0} argued={counts.STILL_ARGUED} fell={counts.DIDNT_HOLD} />
      {sentence.length === 0 ? null : <span className="sr" data-report-bar="">{t(catalog, "v4.bar.label", { counts: sentence })}</span>}
    </>
  );
}

/**
 * What kind of section a story's titled part is, as the design marks it (its tile, and how its text is set: plain, with the
 * name of each option leading its paragraph, or with the sentence that carries it standing larger). The story's titles are
 * the AIs' own words, so a title the design does not name is a plain section with the document's tile.
 */
const STORY_MARKS: Readonly<Record<string, readonly [IconName, TileKind, "run" | "pull" | ""]>> = {
  "What you are really deciding": ["chat", "", ""],
  "Our answer in short": ["tick", "done", ""],
  "The options we weighed": ["map", "", "run"],
  "What the answer depends on": ["link", "", "pull"],
  "What we could not find out": ["search", "", ""],
  "What would change the answer and what to watch": ["eye", "", ""]
};

/** One titled part of the story (AI text, title and all). */
function StoryChapter({ section, language }: Readonly<{ section: V4Section; language: string | null }>) {
  const ai = aiProps(language);
  const [icon, kind, how] = STORY_MARKS[section.title.trim()] ?? ["doc", "", ""];
  if (how === "pull" && section.paragraphs.length > 0) {
    const [first, rest] = leadOf(section.paragraphs[0]!);
    const after = [rest, ...section.paragraphs.slice(1)].filter((paragraph) => paragraph.length > 0);
    return (
      <section className="rp-row rp-ch" {...ai}>
        <Head as="h3" icon={icon} kind={kind} title={section.title} wide />
        <p className="q big rp-pull rp-wide">{first}</p>
        {after.length > 0 ? <div className="rp-text rp-col">{after.map((paragraph, at) => <p key={at}>{paragraph}</p>)}</div> : null}
      </section>
    );
  }
  return (
    <section className="rp-row rp-ch" {...ai}>
      <Head as="h3" icon={icon} kind={kind} title={section.title} />
      <div className={cx("rp-text", how === "run" && "rp-opts")}>
        {section.paragraphs.map((paragraph, at) => {
          if (how !== "run") return <p key={at}>{paragraph}</p>;
          const [first, rest] = leadOf(paragraph);
          return <p key={at}><b className="rp-run">{first}</b>{rest.length > 0 ? ` ${rest}` : null}</p>;
        })}
      </div>
    </section>
  );
}

/** The sections of the first answer as the side column lists them (only those it has). */
function firstAnswerToc(map: V4Map, level: ReadingLevel, digs: readonly ReportDig[], catalog: MessageCatalog): readonly TocItem[] {
  const items: TocItem[] = [{ id: "rp-first", label: t(catalog, "v4.report.firstAnswerNotReport") }];
  if (map.why.length > 0) items.push({ id: "rp-why", label: t(catalog, "v4.report.whyHeading") });
  if (map.wouldChange !== null) items.push({ id: "rp-change", label: t(catalog, "v4.report.changeHeading") });
  if (map.objections.length > 0) items.push({ id: "rp-stand", label: t(catalog, "v4.report.objectionsHeading") });
  if (map.paths.length > 0) items.push({ id: "rp-paths", label: t(catalog, "v4.report.pathsHeading") });
  if (digs.length > 0) items.push({ id: "rp-digs", label: t(catalog, "v4.report.digsHeading") });
  if (level === "expert" && map.sections.length > 0) items.push({ id: "rp-story", label: t(catalog, "v4.report.fullStoryHeading") });
  items.push({ id: "rp-checked", label: t(catalog, "v4.report.checkedHeading") });
  return items;
}

/**
 * The first debate's own answer and parts: open before any report exists, behind a closed row once one does (report-f3).
 * `ids` keeps the sections' ids apart from the report's when it sits in that row.
 */
function FirstAnswer({ map, level, locale, catalog, language, ids, folded, mapHref, digs, digsReady, storyPending, retrying, warn }: Readonly<{
  map: V4Map;
  level: ReadingLevel;
  locale: string;
  catalog: MessageCatalog;
  language: string | null;
  ids: string;
  /** Behind the closed row (a report stands, or whether one does is not known). */
  folded: boolean;
  mapHref: string;
  digs: readonly ReportDig[];
  digsReady: boolean;
  storyPending: boolean;
  retrying: boolean;
  /** The question asked for a thing on a subject that could harm: the line that the answer is no professional advice stands above it. */
  warn: boolean;
}>) {
  const ai = aiProps(language);
  // report-f19: "How sure we are" at every reading level.
  const showConfidence = map.confidence !== null;
  const noShortAnswer = map.headline === null && map.summary === null;
  // DATA-2 ("always an answer"): with no written short answer, the AIs' whole composed answer stands in.
  const fallback = noShortAnswer && map.fallbackText !== null
    ? map.fallbackText.split(/\n\s*\n/).map((part) => part.trim()).filter((part) => part.length > 0)
    : [];
  // Late, not lost (0242): a short answer whose writers all failed on our side is said to be late, calmly, whether or not the page
  // still waits for it.
  const storyNote = map.storyLate !== undefined
    ? t(catalog, map.storyLate === "RETRYING" ? "v4.story.lateRetrying" : "v4.story.lateWithTheTeam")
    : retrying
    ? t(catalog, "v4.report.storyRetrying")
    : fallback.length > 0
      ? (storyPending ? t(catalog, "v4.report.fallbackWriting") : t(catalog, "v4.report.fallbackUnavailable"))
      : (storyPending ? t(catalog, "v4.report.storyWriting") : t(catalog, "v4.report.storyUnavailable"));
  const sent = addedLines(map.question).length > 0;
  const confidenceLabel = t(catalog, "v4.report.confidenceLabel");
  return (
    <>
      <section className="rp-row rp-ch rp-firstAnswer" id={`${ids}first`} aria-labelledby={`${ids}first-h`} data-report-first-answer="">
        {/* Behind the closed row once a report stands, the row says what this is: the heading is the answer's own. */}
        {folded ? <Head as="h2" icon="tick" title={t(catalog, "v4.report.answerHeading")} wide id={`${ids}first-h`} /> : (
          <>
            <Head as="h2" icon="tick" title={t(catalog, "v4.report.firstAnswerNotReport")} wide id={`${ids}first-h`} />
            <h3 className="sr">{t(catalog, "v4.report.answerHeading")}</h3>
          </>
        )}
        {warn ? <p className="m4ResultWarn rp-wide" data-advice-line="">{t(catalog, "v4.result.notAdvice")}</p> : null}
        {map.answerUnchecked === true ? <p className="sm t2 rp-wide" data-answer-unchecked="">{t(catalog, "v4.answer.uncheckedByAny")}</p> : null}
        {map.headline !== null ? <p className="q big rp-hl rp-wide" {...ai}>{map.headline}</p> : null}
        <div className="rp-text rp-col">
          {map.summary !== null ? <p {...ai}>{map.summary}</p> : null}
          {fallback.map((part, at) => <p key={at} {...ai}>{part}</p>)}
          {/* RULES-1: V3's caveat for a READY_WITH_RESERVATION story; our own words, so not marked as AI text. */}
          {map.reservation ? <p className="sm t2">{map.notChecked === true ? t(catalog, "v4.story.notChecked") : t(catalog, "v4.story.reservation")}</p> : null}
          {noShortAnswer ? <p className="sm t2" role="status">{storyNote}</p> : null}
          {showConfidence ? (
            <p data-report-confidence="">
              {/* The story's sentence may already open with these words; then the label is not repeated. */}
              {startsWithLabel(map.confidence ?? "", confidenceLabel) ? null : <>{confidenceLabel}{" "}</>}
              <span {...ai}>{map.confidence}</span>
            </p>
          ) : null}
        </div>
      </section>

      {sent ? (
        <Row id={`${ids}sent`} icon="chat" title={t(catalog, "v4.report.sentHeading")}>
          <p className="rp-text" data-report-sent="" {...ownProps(language)}>{map.question}</p>
        </Row>
      ) : null}

      {map.why.length > 0 ? (
        <Row id={`${ids}why`} icon="info" title={t(catalog, "v4.report.whyHeading")}>
          <div className="rp-text" {...aiListProps(language)}>
            {map.why.map((reason, at) => <p key={at} {...aiItemProps(language)}>{reason}</p>)}
          </div>
        </Row>
      ) : null}

      {map.wouldChange !== null ? <Hinge id={`${ids}change`} title={t(catalog, "v4.report.changeHeading")} text={map.wouldChange} language={language} /> : null}

      {map.objections.length > 0 ? (
        <Row id={`${ids}stand`} icon="warn" title={t(catalog, "v4.report.objectionsHeading")}>
          <ul className="rp-text rp-opens" {...aiListProps(language)}>
            {map.objections.map((objection, at) => <li key={at} {...aiItemProps(language)}>{objection}</li>)}
          </ul>
        </Row>
      ) : null}

      {map.paths.length > 0 ? (
        <Part id={`${ids}paths`} title={t(catalog, "v4.report.pathsHeading")}
          after={<Key catalog={catalog} grey={map.sameCompanyAgreed} {...(map.oneCompany === true ? { only: wordsOfMap(map) } : {})} />}>
          <ReportWebNote note={map.webNote} catalog={catalog} />
          <ol className="cards two rp-paths">
            {map.paths.map((path) => (
              <ReportPath key={path.id} path={path} level={level} catalog={catalog} locale={locale} language={language} mapHref={mapHref}
                debateNote={map.webNote !== null && map.webNote !== undefined} />
            ))}
          </ol>
        </Part>
      ) : null}

      {digs.length > 0 ? (
        <Part id={`${ids}digs`} title={t(catalog, "v4.report.digsHeading")}>
          {digsReady ? (
            <ul className="cards two rp-digs" data-report-digs="">
              {digs.map((dig) => <ReportDigItem key={dig.link.childRunId} dig={dig} catalog={catalog} language={language} />)}
            </ul>
          ) : <p className="sm t2" role="status">{t(catalog, "v4.common.loading")}</p>}
        </Part>
      ) : null}

      {level === "expert" && map.sections.length > 0 ? (
        <Part id={`${ids}story`} title={t(catalog, "v4.report.fullStoryHeading")}>
          {map.sections.map((section, at) => <StoryChapter key={at} section={section} language={language} />)}
        </Part>
      ) : null}
    </>
  );
}

/**
 * "How this was checked": what the four words mean, each under its own shade of the bar. report-f18: no counts, in words
 * only. report-f15: on Free only the words that can appear there (Free never looks anything up, so its best word is "Sure,
 * for the case named"). Its lead says who checked the points, read from the points themselves (reportCheckedKey). `oneCompany`: only AIs
 * from one company wrote the debate.
 */
export function CheckedSection({ free, oneCompany = false, otherChecked, shown, points = [], paths, catalog }: Readonly<{ free: boolean; oneCompany?: boolean;
  /** With `oneCompany`: what AIs of another company checked in the debate since. */
  otherChecked?: OtherCompanyChecked | undefined;
  /** The debate's own points: who checked them says which sentence leads, and whose words explain "Still argued". */
  points?: readonly V4Point[];
  /** The shown version's paths: its points also say who checked them (a dig's points are only there). */
  paths?: FinishedReportVersion["paths"] | undefined;
  /**
   * With `oneCompany`: the trust words this report shows. Only those are explained (a one-company debate must not explain "Sure" as if it
   * could appear), under "What these words mean:"; none shown, no list at all. Ignored on any other debate, which lists its words as before.
   */
  shown?: ReadonlySet<TrustWord>;
  catalog: MessageCatalog }>) {
  const words = oneCompany && shown !== undefined ? TRUST_WORDS.filter((word) => shown.has(word) && !(free && word === "SURE"))
    : free ? TRUST_WORDS.filter((word) => word !== "SURE") : TRUST_WORDS;
  const fewer = free || (oneCompany && shown !== undefined);
  const checked = [...points, ...(paths ?? []).flatMap((path) => path.points ?? [])];
  const joined = otherCheckedOnReport(checked, otherChecked);
  const lead = reportCheckedKey(checked, oneCompany, joined);
  const grey = checked.some((point) => point.mark !== undefined);
  return (
    <section className="rp-part" id="rp-checked" aria-labelledby="rp-checked-h">
      <div className="rp-row rp-ch rp-lead">
        <h2 className="q big" id="rp-checked-h">{t(catalog, "v4.report.checkedHeading")}</h2>
        <p className="rp-text" {...(oneCompany ? { "data-report-one-company": "" } : {})}>{t(catalog, lead)}</p>
      </div>
      {words.length === 0 && !grey ? null : <div className="tray rp-wordsTray">
        <div className="trayTop"><p className="b">{t(catalog, fewer ? "v4.report.checkedWordsIntroFree" : "v4.report.checkedWordsIntro")}</p></div>
        <dl className="rp-words" data-report-words="">
          {words.map((word) => (
            <div key={word} className="panel tight" data-report-word={word}>
              <dt>
                <Mix sure={word === "SURE" ? 1 : 0} cased={word === "SURE_FOR_CASE" ? 1 : 0} argued={word === "STILL_ARGUED" ? 1 : 0} fell={word === "DIDNT_HOLD" ? 1 : 0} />
                <Word word={word} catalog={catalog} />
              </dt>
              {/* W2-6: "Sure" now means a page this debate looked up, in the owner-approved words of its basis. */}
              <dd className="sm t2">{t(catalog, word === "SURE" ? basisKey("WEB_CHECKED_AND_AGREED")
                : word === "STILL_ARGUED" ? stillArguedMeaningKey(points, oneCompany, joined) : `v4.report.word.${word}`)}</dd>
            </div>
          ))}
        </dl>
        {grey ? <p className="sm t2 rp-wordsSame" data-words-same-company="">{t(catalog, SAME_COMPANY_MEANING_KEY)}</p> : null}
      </div>}
    </section>
  );
}

/**
 * The debate's web note. Round 2 r2-13 (owner A): on Free the screen keeps the full approved E3b line, and paper gets only its
 * honest half, "Not checked on the web.".
 */
function ReportWebNote({ note, catalog }: Readonly<{ note: V4WebNote | null | undefined; catalog: MessageCatalog }>) {
  if (note !== "FREE") return <V4WebNoteLine note={note} catalog={catalog} className="rp-web" />;
  return (
    <p className="sm t2 rp-web" data-report-web="">
      <span className="rp-screenOnly">{t(catalog, "v4.web.free")}</span>
      <span className="rp-printOnly">{t(catalog, "v4.web.freeOnPaper")}</span>
    </p>
  );
}

/** A path of the first answer: a living card that opens the map, its one trust word (r2-20), its line and its bar. */
function ReportPath({ path, level, catalog, locale, language, mapHref, debateNote }: Readonly<{
  path: V4Path;
  level: ReadingLevel;
  catalog: MessageCatalog;
  locale: string;
  language: string | null;
  mapHref: string;
  /** W2-6: the debate's own web note is shown above the paths, so the paths do not repeat it. */
  debateNote: boolean;
}>) {
  const ai = aiProps(language);
  const counted = pathTrustWord(path.fate, path.points.map((point) => point.trust));
  const word = path.oneCompany === true ? oneCompanyWord(counted) : counted;
  return (
    <li className="card rp-path" data-report-path="">
      <div className="row between top nowrap g16">
        <h3 className="q" {...ai}><Link className="cardLink" href={mapHref} data-report-path-line="">{path.line}</Link></h3>
        <CardGo />
      </div>
      <Bar counts={path.counts} unchecked={path.unchecked} sameCompanyAgreed={path.sameCompanyAgreed} catalog={catalog} oneCompany={path.oneCompany === true} />
      {path.web !== undefined && !debateNote ? <V4SearchNote search={path.web.search} catalog={catalog} /> : null}
      <div className="row between rp-pathFoot">
        {word === null ? <span /> : <Word word={word} catalog={catalog} />}
        <span className="cardMore sm b">{t(catalog, "v4.phone.openMap")}</span>
      </div>
      {/* report-f18: at the expert level every point is listed; one no second AI checked is shown in grey, never counted, and so is one only
          an AI of the writer's own company checked, and agreed with: each under its own mark. */}
      {level === "expert" && path.points.length > 0 ? (
        <ul className="rp-points">
          {path.points.map((point) => (
            <li key={point.id} className="rp-point" data-report-point={point.trust ?? point.mark ?? "UNCHECKED"}>
              {point.trust === null
                ? <span className="tag line">{t(catalog, point.mark !== undefined ? SAME_COMPANY_MARK_KEY : path.oneCompany === true ? "v4.trust.uncheckedOneCompany" : "v4.trust.unchecked")}</span>
                : <Word word={point.trust} catalog={catalog} />}
              <p className="sm" {...ai}><CitedText text={point.text} targets={pointSourceTargets(`rp-${point.id}`, point.sources)} /></p>
              <V4SourceList sources={point.sources} catalog={catalog} locale={locale} anchorScope={`rp-${point.id}`}
                {...(path.oneCompany === true ? { oneCompany: true } : {})} />
            </li>
          ))}
        </ul>
      ) : null}
      {level === "expert" && path.web !== undefined
        ? <V4OtherPages pages={path.web.otherPages} catalog={catalog} locale={locale} actions={false} headingClassName="rp-smallHead" />
        : null}
    </li>
  );
}

/** One of the person's digs, as a card: its questions, how it was dug and where it stands, its answer, and its map once done. */
function ReportDigItem({ dig, catalog, language }: Readonly<{
  dig: ReportDig;
  catalog: MessageCatalog;
  language: string | null;
}>) {
  const view = dig.view;
  const ai = aiProps(language);
  const state = view === undefined
    ? t(catalog, "v4.common.loading")
    : view === null ? t(catalog, "v4.report.digUnknown") : view.waitsForAis !== undefined ? t(catalog, "v4.state.WAITING.noTime") : t(catalog, `v4.report.digState.${view.state}`);
  const kind = view === undefined || view === null ? "wait" : view.state === "DONE" ? "done" : view.state === "FAILED" ? "bad" : view.state === "RUNNING" ? "run" : "wait";
  const done = view?.state === "DONE";
  const href = `/debates/${encodeURIComponent(dig.link.childRunId)}`;
  return (
    <li className="card rp-dig" data-report-dig="">
      <ul className="rp-digQs" {...aiListProps(language)}>
        {dig.link.questions.map((question, at) => (
          <li key={at} className="q" {...digItemProps(language, digQuestionIsAi({ link: dig.link, picks: view?.picks }, at))}>
            {at === 0 && done ? <Link className="cardLink" href={href}>{question}</Link> : question}
          </li>
        ))}
      </ul>
      {view?.state === "DONE" && view.counts !== null ? <Bar counts={view.counts} sameCompanyAgreed={view.sameCompanyAgreed} catalog={catalog} oneCompany={view.oneCompany === true} /> : null}
      {view?.state === "DONE" && view.headline !== null ? <p className="sm t2" {...ai}>{view.headline}</p> : null}
      <div className="row between rp-pathFoot">
        <State kind={kind}>
          {/* A dig found again from the account list has no known mode: then only its state is shown. */}
          {dig.link.mode !== null ? <>{t(catalog, `v4.digMode.${dig.link.mode}`)}{", "}</> : null}
          {state}
        </State>
        {done ? <span className="cardMore sm b">{t(catalog, "v4.report.digOpenMap")}</span> : null}
      </div>
    </li>
  );
}

const finishedVersion = (version: InvestigationReportVersion | null | undefined): version is FinishedReportVersion =>
  version !== null && version !== undefined && (version.state === "READY" || version.state === "READY_WITH_RESERVATION");

/** When a version is dated in the list: when it was written (or failed). */
const versionDate = (version: Exclude<InvestigationReportVersion, { state: "WRITING" }>): string => version.written_at;

/** Question 4 A (owner, 5 Nov): a report's dates in the long form with the year ("4 November 2026", report-f13). */
const LONG_DATE: Intl.DateTimeFormatOptions = { dateStyle: "long" };

type PressKind = "write" | "reopen";
/**
 * report-f6: a press whose answer was lost: `checking` while the versions are read again. V4 start step, Task 56c: `waits`, the press
 * was refused until the reset (nothing started): the note says when the report can start, with no Try again.
 */
type PressNote = Readonly<{ kind: PressKind; checking: boolean; waits?: boolean }>;

/** Task 56c: the id of the line that says when a report waiting for the reset can start (beside the write button, or the note). */
const REPORT_WAITS_LINE = "v4-report-waits";

/** A catalogue line in the design's two parts ("Version 2" and "4 November 2026 (current)"), split where it has " · ". */
function twoParts(text: string): readonly [string, string] {
  const at = text.indexOf(" · ");
  return at < 0 ? [text, ""] : [text.slice(0, at), text.slice(at + 3)];
}

/**
 * R22 W5-1: the report over the investigation: its versions, the one shown, and "Write my report" / "Keep digging".
 * report-f2: a read that fails says so in this place, with Try again, and keeps Write my report.
 * V4 start step, Task 56c (item public-f25; owner answer Q20 B: only a debate's very first report uses the kept reserve): a further
 * report on a public debate waits for the reset like digs. While the page is sure of it (the debate is public, the investigation read
 * says the next report is not its first, and the person's room holds new starts: lib/v4/money.ts reportWaitLine), the write button
 * stays where it is, greyed but focusable, with "This report can start after 08:00." beside it; a press shows the line again and sends
 * nothing (journey-f14). A press refused anyway says the same line, never "We couldn't confirm your report started." and never Try again.
 *
 * The redesign (22-report.js): this draws the whole page around the versions, since the side column lists them and the sections
 * of the version shown. A finished version opens with its cover (the question, the answer large on the dark slab, how sure,
 * which version), then its text in hanging rows, what would change it in its own tray, the paths and the sources as living
 * cards, and "Keep digging" in a panel under the engine's two-sided tile. A version being written is the card the threads run
 * to. No report yet: the cover says so, with "Write my report".
 */
function ReportArea({ runId, investigation, mainAnswers, runningDig, webNote, publicToo, isPublic, free, pdfRefused, mapHref, locale, language, catalog,
  back, actsRow, take, pdfComing, totals, risesOnOpen, steps, question, lead, first, firstFolded, firstToc, oneCompany, otherChecked, firstWords, points }: Readonly<{
  runId: string;
  investigation: Investigation;
  /** The main answer's versions, oldest first (`Answer.main_answer.history`): a report version is read against the one that stood then. */
  mainAnswers: readonly MainAnswerVersion[];
  runningDig: string | null;
  webNote: V4WebNote | null | undefined;
  /** report-f15: a Free question that is public: said before writing. */
  publicToo: boolean;
  /** Task 56c: the debate is public now (its public stage is PUBLIC). */
  isPublic: boolean;
  /** Task 56c: the debate ran on Free (the room read is asked as Free's). */
  free: boolean;
  pdfRefused: boolean;
  mapHref: string;
  locale: string;
  language: string | null;
  catalog: MessageCatalog;
  back: ReactNode;
  /** Share and More, with Download PDF when asked: on a finished version's cover, else in the side column. */
  actsRow: (pdf: boolean) => ReactNode;
  /** The newest version's end: its PDF again; null when it has none. */
  take: ((line: string) => ReactNode) | null;
  pdfComing: boolean;
  /** The totals line as the page first read it for the cover; null: none read (the line shows once its own read answers). */
  totals: RunTotals | null;
  /** The report is the page's first look (drawn by the page's server): its cover rises in. False after the waiting view. */
  risesOnOpen: boolean;
  steps: ReactNode;
  /** The h1's words: "Report:" for a screen reader, then the person's question. */
  question: ReactNode;
  /** What opens the document under the steps (the paper's brand line, the public line, a dig in its Undo window). */
  lead: ReactNode;
  first: ReactNode;
  firstFolded: boolean;
  firstToc: readonly TocItem[];
  /** Only AIs from one company took part: the cover and "How this was checked" say so. */
  oneCompany: boolean;
  /** With it: what AIs of another company checked in the debate since. */
  otherChecked: OtherCompanyChecked | undefined;
  /** The trust words the first answer's map shows (with `oneCompany`, "How this was checked" explains only the words shown). */
  firstWords: ReadonlySet<TrustWord>;
  /** The debate's own points, for what "How this was checked" says of who checked them. */
  points: readonly V4Point[];
}>) {
  const zone = useDateZone();
  const [chosen, setChosen] = useState<number | null>(null);
  // The cover rises in (the design's arriving) when the page opens on it and when a report just written arrives. It does not after the
  // waiting view, which would give way to an empty frame first, nor when a version is picked from the list, where the top of the page
  // went blank and faded back at each press (screen flicker check, 1 Jan 2027).
  const [rises] = useState(risesOnOpen);
  const drawnOnce = useRef(false);
  useEffect(() => { drawnOnce.current = true; }, []);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<PressNote | null>(null);
  // The report by email: the box beside "Write my report", unticked when the page opens; `emailed` once the server kept the wish.
  const [emailReport, setEmailReport] = useState(false);
  const [emailed, setEmailed] = useState(false);
  const statusRef = useRef<HTMLDivElement>(null);
  // report-f16: after a press, focus moves to the status line (once the page has drawn what the press led to).
  const [focusAsked, setFocusAsked] = useState(0);
  useEffect(() => {
    if (focusAsked > 0) statusRef.current?.focus();
  }, [focusAsked]);
  // Keyboard audit 2026-11-12 (V4C-7): the read Try again asked for answered, and took the button away: focus goes to the
  // versions' status, as after a press, unless it moved on meanwhile.
  const retried = useRef(false);
  useEffect(() => {
    if (!retried.current || investigation.state.kind === "LOADING") return;
    retried.current = false;
    if (focusIsLost()) statusRef.current?.focus();
  }, [investigation.state]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Task 56c: the room is read only where a report can wait (a public debate whose next report is not its first), or after a press
  // refused until the reset; the line shows before a press only when the page is sure.
  const readNow = investigation.state.kind === "READ" ? investigation.state.read : null;
  const firstReportLeft = firstReportLeftOf(readNow);
  const refusedWait = note?.waits === true;
  // The server says so too: the read carries the public page's reports.
  const publicNow = isPublic || readNow?.public_debate === true;
  const room = useReportRoom((publicNow && firstReportLeft === false) || refusedWait, free);
  const sure = reportWaitLine({ room, isPublic: publicNow, firstReportLeft, locale });
  const waitLine = sure === null ? null : t(catalog, sure.key, sure.values);
  // After a refusal the server has said this report is not the debate's first, on a public debate; until the room is read again, the
  // site's plain reset line.
  const refused = refusedWait ? reportWaitLine({ room, isPublic: true, firstReportLeft: false, locale }) : null;
  const refusedText = waitLine ?? (refused === null ? t(catalog, "v4.public.refusal.waitsForReset") : t(catalog, refused.key, refused.values));

  // report-f6: a press that fails may still have reached the server (its reply was lost), so the page never says nothing
  // was used: it says it could not confirm, reads the versions again at once, and offers Try again only when nothing started.
  // Keyboard audit 2026-11-12 (V4C-10): a press runs for a while (a dig's Undo window, the send, a read), so its buttons are
  // never natively disabled meanwhile: focus stays on the pressed one, which says it is busy, and a press then does nothing
  // (the map's strip, ACCESS-6).
  const pressBusy = busy ? { "aria-disabled": "true" as const, "aria-busy": "true" as const } : {};
  const press = async (kind: PressKind): Promise<void> => {
    setBusy(true);
    setNote(null);
    // dig-d3 A, ruling F7: "Your report will wait for it." A dig still in its Undo window is not on the server yet, so the
    // report is asked for only once it has been sent (or undone).
    if (kind === "write") await waitForDigs(runId);
    if (!alive.current) return;
    // Review F1: the press is noted as the report is asked for (after any dig in its Undo window), so a version that closed
    // with it says when writing started.
    if (kind === "write") investigation.notePress();
    const written = kind === "write" ? await writeReport(runId, undefined, { emailReport }) : null;
    const result = written ?? await reopenInvestigation(runId);
    if (!alive.current) return;
    if (written !== null) {
      setEmailed(written.kind === "WRITING" && written.emailed);
      setEmailReport(false);
    }
    if (result.kind === "WAITS_FOR_RESET") {
      // Task 56c: refused before anything started (the room changed since it was read): the note says when the report can start, with
      // no Try again; the room and the versions are read again, so the line names the reset and the button waits from now on.
      setNote({ kind, checking: false, waits: true });
      quotaChanged();
      await investigation.reread();
      if (!alive.current) return;
    } else if (result.kind === "FAILED") {
      setNote({ kind, checking: true });
      const next = await investigation.reread();
      if (!alive.current) return;
      const started = next !== null && (kind === "write" ? next.versions.at(-1)?.state === "WRITING" : next.state === "OPEN");
      setNote(started ? null : { kind, checking: false });
    } else {
      await investigation.reread();
      if (!alive.current) return;
    }
    // The newest version (the one just asked for) is shown next.
    setChosen(null);
    setBusy(false);
    setFocusAsked((value) => value + 1);
  };

  const noteLine = note === null ? null : note.waits === true ? (
    // Task 56c: refused until the reset: when it can start, never "We couldn't confirm" and never Try again.
    <div className="rp-pressNote" data-report-press-note="">
      <p id={REPORT_WAITS_LINE} className="sm" role="alert" data-report-waits="">{refusedText}</p>
    </div>
  ) : (
    <div className="rp-pressNote" data-report-press-note="">
      <p className="err" role="alert">
        <I.warn /><span>{t(catalog, note.kind === "write" ? "v4.investigation.startUnconfirmed" : "v4.investigation.reopenUnconfirmed")}</span>
      </p>
      {note.checking ? null : (
        <button type="button" className="btn out sm" {...pressBusy} onClick={() => { if (!busy) void press(note.kind); }}>
          {t(catalog, "v4.common.retry")}
        </button>
      )}
    </div>
  );
  // Task 56c: while the report waits for the reset, the button stays, greyed but focusable, pointing at the line beside it (or at the
  // refused press's note, which says the same); a press shows the line again and sends nothing.
  const waiting = waitLine !== null;
  const lineShown = waiting || refusedWait;
  // The report by email: a real check box (hidden, with the design's drawn box) before the button, kept focusable and unchanged
  // while a press is on its way, as the button is. Not shown while the report waits for the reset (nothing can be asked then).
  const emailBox = (
    <label className={cx("chk", emailReport && "on", "rp-emailMe rp-noPrint")} data-report-email="">
      <input type="checkbox" className="sr" checked={emailReport} aria-disabled={busy ? "true" : undefined}
        onChange={(event) => { if (!busy) setEmailReport(event.target.checked); }} />
      <span className="chkBox" aria-hidden="true"><I.tick /></span>
      <span className="sm t2">{t(catalog, "v4.reportStrip.emailMe")}</span>
    </label>
  );
  const writeButton = (label: string, size: "lg" | "" = "") => (
    <>
      {waiting ? null : emailBox}
      <button type="button" className={cx("btn", size, waiting && "off rp-waits")} data-report-write=""
        aria-disabled={waiting || busy ? "true" : undefined} aria-busy={busy ? "true" : undefined}
        aria-describedby={lineShown ? REPORT_WAITS_LINE : undefined}
        onClick={() => {
          if (busy) return;
          if (waiting) {
            replayHighlight(document.getElementById(REPORT_WAITS_LINE));
            return;
          }
          void press("write");
        }}>{label}</button>
      {waiting && !refusedWait ? <p id={REPORT_WAITS_LINE} className="sm rp-waitLine" data-report-waits="">{waitLine}</p> : null}
    </>
  );
  // report-f15: said before writing, right above the button.
  const publicLine = publicToo
    ? <p className="sm rp-noPrint" data-report-public="">{t(catalog, "v4.report.publicToo")}</p>
    : null;
  // A one-company debate's "How this was checked" explains only the words its page shows: the first answer's, and the shown version's.
  const checkedWith = (version: FinishedReportVersion | null) => (
    <CheckedSection free={free} oneCompany={oneCompany} otherChecked={otherChecked} points={points} paths={version?.paths} catalog={catalog}
      {...(oneCompany ? { shown: new Set([...firstWords, ...wordsOfReportPaths(version === null ? undefined : oneCompanyReportPaths(version.paths))]) } : {})} />
  );
  const checked = checkedWith(null);
  const firstFold = firstFolded ? (
    <div className="rp-first" data-report-first="">
      <Fold head={<span className="row nowrap"><Tile icon="tick" size="sm" /><span>{t(catalog, "v4.investigation.firstAnswer")}</span></span>}>
        {first}
      </Fold>
    </div>
  ) : null;
  const contentsLabel = t(catalog, "v4.report.onThisPage");

  const { state } = investigation;
  if (state.kind !== "READ") {
    // LOADING never reaches here (the page holds its placeholder until the first read answers). report-f2: the versions could
    // not be read: the cover says so, with Try again, and keeps Write my report.
    return (
      <ReportFrame catalog={catalog} back={back} share={actsRow(false)}>
        <article className="rp-doc" aria-labelledby="v4-report-title" id="page-content" tabIndex={-1}>
          {steps}
          {lead}
          <div className={rises ? "rp-open rise" : "rp-open"}>
            <section className="tray" aria-labelledby="v4-report-title">
              <div className="slab rp-cov lit crest" ref={statusRef} tabIndex={-1} data-report-card="">
                <h1 className="q rp-covQ" id="v4-report-title">{question}</h1>
                <p className="h-sec rp-noPrint" role="alert">{t(catalog, "v4.investigation.loadFailed")}</p>
                {noteLine}
                {publicLine}
                <div className="rp-writeRow rp-writeRowStart rp-noPrint">
                  <button
                    type="button"
                    className="btn out"
                    aria-disabled={investigation.retryBusy ? "true" : undefined}
                    aria-busy={investigation.retryBusy ? "true" : undefined}
                    onClick={() => {
                      if (investigation.retryBusy) return;
                      retried.current = true;
                      investigation.retry();
                    }}
                  >{t(catalog, "v4.common.retry")}</button>
                  {writeButton(t(catalog, "v4.rail.writeReport"))}
                </div>
              </div>
            </section>
          </div>
          {checked}
          {firstFold}
        </article>
      </ReportFrame>
    );
  }

  const read = state.read;
  const newest = read.versions.at(-1) ?? null;
  const current = read.current;
  // The current version is shown first; before any, the newest (failed, or being written). A newer version being written (or
  // waiting for its digs) is shown first even when an earlier one stands (the design's ReportBeingWritten: its card and the
  // threads; the version that stands is one press away in the list). Any other is one press away.
  const shownNumber = chosen ?? (newest?.state === "WRITING" ? newest.report_version : current ?? newest?.report_version ?? null);
  const shown = read.versions.find((version) => version.report_version === shownNumber) ?? null;
  // The status line: the shown version's when it is not written, else a newer version being written or failed.
  const statusVersion = shown !== null && !finishedVersion(shown) ? shown : newest !== null && !finishedVersion(newest) ? newest : null;
  // "Write my report" while the investigation is open (a debate in none too), and again after a version that failed. A public debate
  // never closes: under its written report "Update my report" asks for a new one on purpose (the map only leads here once one stands).
  const publicDebate = read.public_debate === true;
  const updates = publicDebate && newest !== null && finishedVersion(newest);
  const canWrite = read.state === "OPEN" || newest?.state === "FAILED" || updates;
  const canKeepDigging = !publicDebate && read.state === "CLOSED" && finishedVersion(newest);
  // Browser check (4 Nov): a failed newer version's line says "You can write it again", so "Write it again" sits with
  // that line, not under the whole earlier version shown below it.
  const actionsWithFailure = statusVersion?.state === "FAILED";
  const writeLabel = t(catalog, newest?.state === "FAILED" ? "v4.investigation.writeAgain" : updates ? "v4.rewrite.updateReport" : "v4.rail.writeReport");

  if (read.versions.length === 0) {
    // No report yet (what a first visit sees after a first answer): the cover says so, with Write my report.
    return (
      <ReportFrame catalog={catalog} back={back} share={actsRow(false)} contents={<ReportToc items={firstToc} label={contentsLabel} />}>
        <article className="rp-doc" aria-labelledby="v4-report-title" id="page-content" tabIndex={-1}>
          {steps}
          {lead}
          <div className={rises ? "rp-open rise" : "rp-open"}>
            <section className="tray" aria-labelledby="v4-report-title">
              <div className="slab rp-cov lit crest" ref={statusRef} tabIndex={-1} data-report-card="">
                <h1 className="q rp-covQ" id="v4-report-title">{question}</h1>
                <div className="rp-writeRow rp-noPrint">
                  <p className="rp-covH">{t(catalog, "v4.report.notWrittenYet")}</p>
                  {canWrite || canKeepDigging ? (
                    <div className="rp-writeGo">
                      {canWrite ? publicLine : null}
                      {canWrite ? writeButton(writeLabel, "lg") : null}
                    </div>
                  ) : null}
                </div>
                {noteLine}
              </div>
            </section>
            {firstFolded ? null : first}
          </div>
          {checked}
          {firstFold}
        </article>
      </ReportFrame>
    );
  }

  const versionLabel = (version: InvestigationReportVersion): string => version.state === "WRITING"
    ? t(catalog, "v4.investigation.versionWriting", { n: version.report_version })
    : t(catalog, version.report_version === current ? "v4.investigation.versionCurrent" : "v4.investigation.version", {
      n: version.report_version,
      date: formatDate(locale, versionDate(version), inZone(LONG_DATE, zone))
    });
  // report-f13: the list is for the screen. It is drawn twice, in the side column and under the cover (or under the card of a version
  // not written yet), and the screen's width shows one of them (22-report.css: under it on a phone, design B's phone). A hook that
  // asked the browser for its width was false until the page's script ran, and on a phone the list stood above the document while a
  // report was being written and under the cover once it was, so the page moved down 128px at "Write my report" and back up at its
  // finish (screen flicker check, 1 Jan 2027).
  const versionsAt = (place: "side" | "cover") => (
    <div className={cx("rp-versBox rp-noPrint", place === "side" ? "rp-versWide" : "rp-versPhone")}>
      <h2 className="rp-lbl" id={`v4-report-versions${place === "side" ? "" : "-cover"}`}>{t(catalog, "v4.investigation.versions")}</h2>
      <div className="rp-vers" role="group" aria-labelledby={`v4-report-versions${place === "side" ? "" : "-cover"}`}
        {...{ [place === "side" ? "data-report-versions" : "data-report-versions-cover"]: "" }}>
        {[...read.versions].reverse().map((version) => {
          const on = version.report_version === shownNumber;
          const [name, rest] = twoParts(versionLabel(version));
          const writing = version.state === "WRITING";
          return (
            <button key={version.report_version} type="button" className={cx("rowLink rp-ver", on && "on")} aria-pressed={on}
              aria-label={versionLabel(version)} {...{ [place === "side" ? "data-report-version" : "data-report-version-cover"]: version.report_version }}
              onClick={() => setChosen(version.report_version)}>
              {on ? <Tile icon={writing ? "pencil" : version.state === "FAILED" ? "warn" : "doc"} kind={writing ? "pair" : version.state === "FAILED" ? "bad" : "done"} size="sm" /> : null}
              <span className="rp-verT">
                <span className="rp-verN">{name}</span>
                {writing ? <State kind="run">{rest}</State> : <span className="sm">{rest}</span>}
              </span>
              {on ? null : <CardGo />}
            </button>
          );
        })}
      </div>
      {newest?.state === "WRITING" && current === null && pdfComing
        ? <p className="sm t2 rp-soon" data-report-pdf-soon=""><I.download /><span>{t(catalog, "v4.report.pdfSoon")}</span></p> : null}
    </div>
  );

  const finished = shown !== null && finishedVersion(shown) ? shown : null;
  const statusPart = (
    <div className="rp-status" ref={statusRef} tabIndex={-1} data-report-status="">
      {statusVersion !== null ? (
        <VersionStatus version={statusVersion} investigation={investigation} runningDig={runningDig} locale={locale} language={language}
          catalog={catalog} question={finished === null ? question : null} emailed={emailed}
          actions={actionsWithFailure ? <>{publicLine}{writeButton(writeLabel)}</> : null} />
      ) : null}
      {noteLine}
    </div>
  );
  // The way on under a finished version: "Keep digging" (report-f17: digging goes on from the map, and this version stays as
  // it is), or "Write my report" while the investigation is open again.
  const keep = (canKeepDigging || (canWrite && !actionsWithFailure)) && finished !== null ? (
    <div className="panel rp-keep rp-noPrint" data-report-keep="">
      <div className="rp-keepT">
        <Tile icon="map" kind="pair" />
        <div className="stack g8">
          {/* 22-report.js Report: the panel says what digging on does beside its tile, while digging can go on. */}
          {canKeepDigging ? (
            <p className="sm t2">
              {t(catalog, "v4.investigation.digMore", { n: read.versions.length + 1 })}{" "}
              <Link className="link" href={mapHref}>{t(catalog, "v4.report.backToMap")}<PendingMark /></Link>
            </p>
          ) : null}
          {/* A public debate's "Update my report": one plain line on what the press does. */}
          {canWrite && updates ? <p className="sm t2" data-report-update-what="">{t(catalog, "v4.report.updateWhat")}</p> : null}
          {canWrite ? publicLine : null}
        </div>
      </div>
      {canKeepDigging ? (
        <button type="button" className="btn out" data-report-keep-digging="" {...pressBusy} onClick={() => { if (!busy) void press("reopen"); }}>
          {t(catalog, "v4.investigation.keepDigging")}
        </button>
      ) : null}
      {canWrite ? <div className="rp-writeGo">{writeButton(writeLabel)}</div> : null}
    </div>
  ) : null;
  // With no finished version shown (the first one being written, or failed), the way to write it again sits with its line.
  const toc = finished === null ? firstToc : versionToc(finished, catalog);

  return (
    <ReportFrame catalog={catalog} back={back} share={finished === null ? actsRow(false) : null} versions={versionsAt("side")}
      contents={<ReportToc items={toc} label={contentsLabel} />}>
      <article className="rp-doc" aria-labelledby="v4-report-title" id="page-content" tabIndex={-1}>
        {steps}
        {lead}
        {statusPart}
        {finished !== null ? (
          <ReportVersion key={finished.report_version} version={finished} isCurrent={finished.report_version === current} webNote={webNote}
            entrance={drawnOnce.current ? chosen === null : rises}
            question={question} mapHref={mapHref} locale={locale} language={language} catalog={catalog} oneCompany={oneCompany} otherChecked={otherChecked} points={points}
            // The main answer this version covered (the one that stood when it was written) was one company's: its word capped, with the note.
            answerOneCompany={!oneCompany && mainAnswerOneCompany(mainAnswerVersionAt(mainAnswers, finished.written_at))}
            answerOtherChecked={mainAnswerVersionAt(mainAnswers, finished.written_at)?.other_company_checked === true}
            versions={versionsAt("cover")}
            actions={actsRow(take !== null && finished.report_version === current)}
            // The totals are those of now, so only the current version carries them: an earlier one was written with fewer digs.
            totals={finished.report_version === current
              ? <V4RunTotals runId={runId} ready catalog={catalog} locale={locale} className="rp-totals" first={totals} />
              : null}
            after={(
              <>
                {pdfRefused && current !== null
                  ? <p className="sm t2 rp-noPrint" role="status">{t(catalog, "v4.investigation.pdfUnavailable")}</p>
                  : null}
                {take !== null && finished.report_version === current ? take(t(catalog, "v4.investigation.versionWrittenLine", {
                  n: finished.report_version, date: formatDate(locale, finished.written_at, inZone(LONG_DATE, zone))
                })) : null}
                {keep}
              </>
            )} />
        ) : (
          <>
            {versionsAt("cover")}
            {firstFolded ? null : <div className="rp-open">{first}</div>}
          </>
        )}
        {/* "How this was checked" explains what the document shows; with only a version being written above the closed row
            (the design's ReportBeingWritten) there is nothing yet for it to explain. */}
        {finished === null && firstFolded ? null : checkedWith(finished)}
        {firstFold}
      </article>
    </ReportFrame>
  );
}

/**
 * A version that is not written. Failed: its line, with "Write it again". Waiting for digs or being written: journey-d2 A
 * (owner, 3 Nov; built 9 Nov after the start step) drawn as the design's card the threads run to: "Waiting" with the line that
 * names the dig (report-f7, question 23 A), or "Being written" with "Started 14:02" when this visit knows it (review F1), the
 * "taking longer" part with Check again after 15 minutes (report-f8), and "You can leave this page. It keeps going.". With no
 * finished version under it, the card stands in the tray with the question (the page's title) and the threads.
 */
function VersionStatus({ version, investigation, runningDig, locale, language, catalog, question, actions, emailed }: Readonly<{
  version: Exclude<InvestigationReportVersion, FinishedReportVersion>;
  investigation: Investigation;
  runningDig: string | null;
  locale: string;
  language: string | null;
  catalog: MessageCatalog;
  /** The page's title, when no finished version follows (the card then stands with it in the threads' tray). */
  question: ReactNode | null;
  /** "Write it again" (with the public line) beside a failed version's line. */
  actions: ReactNode;
  /** The report by email: this visit's press asked for it and the server kept the wish. */
  emailed: boolean;
}>) {
  if (version.state === "FAILED") {
    // Late, not lost (0242): a version the site tried for a day is with the team; the page says so calmly, never as an error.
    const withTheTeam = version.late === "WITH_THE_TEAM" && version.kept_off !== true;
    const failedCard = (
      <div className={withTheTeam ? "note rp-failed" : "note bad rp-failed"} data-report-failed="" data-report-late={withTheTeam ? "WITH_THE_TEAM" : undefined}>
        {withTheTeam ? <I.clock /> : <I.warn />}
        <div className="stack g12">
          {withTheTeam ? <p className="t2" role="status">{t(catalog, "v4.investigation.lateWithTheTeam")}</p> : version.kept_off === true ? (
            // Migration 0206: a public report the page's check kept off the page says so, and why when the server says it.
            <>
              <p className="t2" role="status" data-report-kept-off="" data-refusal-why={refusalWhyKey(version.refusal)}>
                {t(catalog, "v4.investigation.keptOff", { why: t(catalog, refusalWhyKey(version.refusal)) })}
              </p>
              <V4RefusalFacts catalog={catalog} />
            </>
          ) : <p className="t2" role="status">{t(catalog, "v4.investigation.failed")}</p>}
          {actions === null ? null : <div className="rp-writeGo">{actions}</div>}
        </div>
      </div>
    );
    return question === null ? failedCard : (
      <section className="tray rp-loom rp-loomFailed" aria-labelledby="v4-report-title">
        <h1 className="h-page rp-loomQ" id="v4-report-title">{question}</h1>
        {failedCard}
      </section>
    );
  }
  const waiting = version.waiting_for_digs;
  // report-f7: while a dig runs, only the line that says the report waits for it, by its question when it is the one. The
  // owner's 5 Nov answer 23 A: the same line as the map's (lib/v4/reportWriting.ts), and several digs carry no number.
  const line = waiting > 0 ? reportWaitLineOf(waiting, runningDig, catalog, locale) : null;
  // Review F1: the time only when this visit knows when writing started (`closed_at` is when the button was pressed).
  const since = waiting > 0 ? null : investigation.writingSince;
  const wait: WaitState = waiting > 0 ? { kind: "WAITING", startsAfter: null } : { kind: "BEING_WRITTEN" };
  const started = since === null ? null : whenText(since, locale);
  const card = (
    <div className="panel lit rp-loomCard" data-flow-focus="1" data-wait-block="" data-wait-state={wait.kind}>
      {waiting > 0 ? null : <Beam />}
      <div className="rp-loomIn">
        <Spot icon="pencil" kind="pair" run={waiting === 0} />
        <div className="stack g8">
          <p role="status">
            <State kind={waiting > 0 ? "wait" : "run"}
              extra={started === null ? undefined : <span data-wait-started="">{t(catalog, "v4.wait.started", { time: started })}</span>}>
              <span data-wait-word="">{stateWordText(wait, catalog, locale)}</span>
            </State>
          </p>
          {line === null ? null : (
            // The review of 9 Nov: a status line, so a change of the dig it names is read out.
            <p className="sm t2" role="status" data-report-wait-line="">
              {line.kind === "NAMED" ? <>{line.before}<span {...aiProps(language)}>{line.dig}</span>{line.after}</> : line.text}
            </p>
          )}
          {keepsGoing(wait) ? <p className="t2" data-wait-leave="">{t(catalog, "v4.wait.leave")}</p> : null}
          {emailed ? <p className="sm t2" data-report-emailed="">{t(catalog, "v4.reportWait.emailed")}</p> : null}
          {version.late === "RETRYING" ? (
            // Late, not lost (0242): the writers all failed on our side and the site keeps trying; this page fills in by itself.
            <p className="sm t2" role="status" data-report-late="RETRYING">{t(catalog, "v4.investigation.lateRetrying")}</p>
          ) : line === null && investigation.slow ? (
            // report-f8: never "we're still writing it", which the page cannot know.
            <div className="stack g8" role="status" data-report-slow="">
              <p className="sm t2">{t(catalog, "v4.investigation.slow")}</p>
              <button type="button" className="btn out sm" onClick={investigation.checkNow}>{t(catalog, "v4.investigation.checkAgain")}</button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
  if (question === null) return card;
  return (
    <ThreadsHost as="section" className="tray rp-loom" density={0.45} aria-labelledby="v4-report-title">
      <h1 className="h-page rp-loomQ" id="v4-report-title" data-quiet="1">{question}</h1>
      {card}
    </ThreadsHost>
  );
}

/** The counts of a version's stored points; null when nobody checked any of them. */
function storedCounts(points: NonNullable<VersionPath["points"]>): PointCounts | null {
  const said = points.map((point) => ({ trust: point.trust, ...(point.mark === undefined ? {} : { mark: point.mark }) }));
  return said.some(pointWasChecked) ? countTrust(said) : null;
}

/** The verdict on a person's own view as a public report says it (the PDF's words, in the third person). */
const PUBLIC_VIEW_KEYS = Object.freeze({
  HELPED: "public.report.investigation.viewHelped", DID_NOT_HELP: "public.report.investigation.viewDidNotHelp",
  NOT_SETTLED: "public.report.investigation.viewNotSettled"
} as const);

/** A sign no AI text or person's words can hold, so "Why: {reason}" splits around the reason and the reason alone is marked. */
const REASON_SLOT = "⁣⁣";

/**
 * Task 55c (report-f4): "Your point of view" under a path that holds the person's own words, in the approved lines: the heading,
 * their words (theirs, never marked as AI text), the verdict line, that it stayed theirs, and the AI's reason (in the design's
 * order). One look whatever the verdict ("the same care"); with no verdict stored yet, the words and the "as yours" line only (no
 * verdict is ever guessed).
 */
function VersionPathView({ view, language, catalog, publicWords }: Readonly<{
  view: OwnView; language: string | null; catalog: MessageCatalog; publicWords: MessageCatalog | undefined;
}>) {
  // On a public report the view is someone's, read by anyone: it is named in the third person, in the PDF's own words.
  const key = publicWords === undefined ? ownViewLineKey(view) : view.outcome === null ? null : PUBLIC_VIEW_KEYS[view.outcome];
  const [before = "", after = ""] = t(catalog, "v4.view.why", { reason: REASON_SLOT }).split(REASON_SLOT);
  return (
    <div className="rp-more" data-report-view="">
      <h4>{publicWords === undefined ? t(catalog, "v4.view.heading") : t(publicWords, "public.report.investigation.ownView")}</h4>
      <ul className="rp-ownList" dir="auto">
        {view.words.map((words, at) => <li key={at} className="rp-own"><q>{words}</q></li>)}
      </ul>
      {key === null ? null : <p className="sm b" data-report-verdict="">{t(publicWords ?? catalog, key)}</p>}
      <p className="sm t2">{t(catalog, publicWords === undefined ? "v4.view.asYours" : "v4.publicReport.asTheirs")}</p>
      {view.reason === null ? null : <p className="sm t2" data-report-why="">{before}<span {...aiProps(language)}>{view.reason}</span>{after}</p>}
    </div>
  );
}

/** Task 55c: on a dig's first path, what the dig changed (AI text). */
function VersionPathChanged({ changed, language, catalog }: Readonly<{ changed: readonly string[]; language: string | null; catalog: MessageCatalog }>) {
  return (
    <div className="rp-more" data-report-changed="">
      <h4>{t(catalog, "v4.paths.whatChanged")}</h4>
      <ul className="rp-list sm t2" {...aiListProps(language)}>
        {changed.map((line, at) => <li key={at} {...aiItemProps(language)}>{line}</li>)}
      </ul>
    </div>
  );
}

/** A stored path's bar, when the version keeps its points (no counts, report-f18). */
function versionBar(path: VersionPath): PointCounts | null {
  return storedCounts(path.points ?? []);
}

/** A path dug later, inside its first path's fold: its line, its one trust word, its bar, what changed, the person's view. */
function DugPath({ path, language, catalog, publicWords, oneCompany }: Readonly<{
  path: VersionPath; language: string | null; catalog: MessageCatalog; publicWords: MessageCatalog | undefined; oneCompany: boolean;
}>) {
  const ai = aiProps(language);
  const word = versionPathWord(path, oneCompany);
  const bar = versionBar(path);
  const view = ownViewOf(path);
  const changed = path.dig?.changed ?? [];
  return (
    <div className="rp-dugPath" data-report-path="" data-level={Math.min(path.level, PATH_LEVEL_STEPS)}>
      <div className="rp-more">
        <h4 {...ai} data-report-path-line="">{path.line}</h4>
        {path.summary !== null ? <p className="sm t2" {...ai} data-report-path-summary="">{path.summary}</p> : null}
        {bar === null ? null : <Bar {...bar} catalog={catalog} oneCompany={oneCompany} />}
        {word === null ? null : <span className="rp-dugWord"><Word word={word} catalog={catalog} /></span>}
      </div>
      {changed.length > 0 ? <VersionPathChanged changed={changed} language={language} catalog={catalog} /> : null}
      {view !== null ? <VersionPathView view={view} language={language} catalog={catalog} publicWords={publicWords} /> : null}
    </div>
  );
}

/**
 * One group of a version's paths as a living card that opens the map: the first-level path's line, its bar when the version
 * keeps its points, its summary, its one trust word (r2-20), and the person's own point of view on it. V4 start step, Task 55c
 * (report-f4): the paths dug later under it sit in one fold, "Updated by your dig", closed by default so the card stays one
 * glance long (the brief's ruling); open, the card takes the room the design gives it. Task 55f: the digs on the main
 * question, with the paths dug from them, are the last card: no path of their own (the question is the page's title), their
 * own fold, "Dug from your question".
 */
function VersionPathCard({ group, mapHref, language, catalog, publicWords, oneCompany }: Readonly<{
  group: ReportPathGroup; mapHref: string; language: string | null; catalog: MessageCatalog; publicWords: MessageCatalog | undefined; oneCompany: boolean;
}>) {
  const [open, setOpen] = useState(false);
  const ai = aiProps(language);
  const path = group.first;
  const bar = path === null ? null : versionBar(path);
  const word = path === null ? null : versionPathWord(path, oneCompany);
  const view = path === null ? null : ownViewOf(path);
  const changed = path?.dig?.changed ?? [];
  return (
    <li className={cx("card rp-path", group.dug.length > 0 && open && "rp-dug")} data-report-path-group="">
      {path === null ? null : (
        // The first path's own parts (one box that draws nothing: its parts lie in the card as the design lays them out).
        <div className="rp-pathOwn" data-report-path="" data-level={Math.min(path.level, PATH_LEVEL_STEPS)}>
          <div className="row between top nowrap g16">
            <h3 className="q" {...ai}><Link className="cardLink" href={mapHref} data-report-path-line="">{path.line}</Link></h3>
            <CardGo />
          </div>
          {bar === null ? null : <Bar {...bar} catalog={catalog} oneCompany={oneCompany} />}
          {path.summary !== null ? <p className="t2" {...ai} data-report-path-summary="">{path.summary}</p> : null}
          <div className="row between rp-pathFoot">
            {word === null ? <span /> : <Word word={word} catalog={catalog} />}
            <span className="cardMore sm b">{t(catalog, "v4.phone.openMap")}</span>
          </div>
          {changed.length > 0 ? <VersionPathChanged changed={changed} language={language} catalog={catalog} /> : null}
          {view !== null ? <VersionPathView view={view} language={language} catalog={catalog} publicWords={publicWords} /> : null}
        </div>
      )}
      {group.dug.length === 0 ? null : (
        <Fold open={open} onToggle={setOpen} className="rp-dugFold"
          head={t(catalog, publicWords === undefined
            ? (path === null ? "v4.investigation.updatedByQuestionDig" : "v4.investigation.updatedByDig")
            : (path === null ? "v4.publicReport.updatedByQuestionDig" : "v4.publicReport.updatedByDig"))}>
          {group.dug.map((dug, place) => <DugPath key={place} path={dug} language={language} catalog={catalog} publicWords={publicWords}
            oneCompany={oneCompany} />)}
        </Fold>
      )}
    </li>
  );
}

/**
 * report-f3: a version's own paths as it was written over them. A version written before R22 keeps no paths ("This earlier
 * version keeps only its written answer.").
 */
function VersionPaths({ paths, isCurrent, mapHref, language, catalog, publicWords, oneCompany = false }: Readonly<{
  /** One company's AIs wrote the debate: its paths' own words are withheld when they are sure ones, and the bars' words never say sure. */
  oneCompany?: boolean;
  paths: readonly VersionPath[] | undefined;
  isCurrent: boolean;
  mapHref: string;
  language: string | null;
  catalog: MessageCatalog;
  publicWords: MessageCatalog | undefined;
}>) {
  if (paths === undefined) {
    return isCurrent ? null : (
      <Row id="rp-paths" icon="map" title={t(catalog, "v4.investigation.heading.paths")}>
        <p className="rp-text t2" data-report-only-answer="">{t(catalog, "v4.investigation.onlyAnswer")}</p>
      </Row>
    );
  }
  if (paths.length === 0) return null;
  return (
    <Part id="rp-paths" title={t(catalog, "v4.investigation.heading.paths")}
      after={<Key catalog={catalog} grey={paths.flatMap((path) => path.points ?? []).filter((point) => point.mark !== undefined).length}
        {...(oneCompany ? { only: wordsOfReportPaths(paths) } : {})} />}>
      <ol className="cards two rp-paths" data-report-paths="">
        {versionPathGroups(paths).map((group, at) => (
          <VersionPathCard key={at} group={group} mapHref={mapHref} language={language} catalog={catalog} publicWords={publicWords} oneCompany={oneCompany} />
        ))}
      </ol>
    </Part>
  );
}

/** Where the parts under the thing the person asked for stand on the page. */
const END_GAME_IDS = { open: "rp-could-change", why: "rp-why", aside: "rp-aside" } as const;

/** The sections of a finished version as the side column lists them (only those it has). */
export function versionToc(version: FinishedReportVersion, catalog: MessageCatalog): readonly TocItem[] {
  const items: TocItem[] = [{ id: "rp-answer", label: t(catalog, "v4.investigation.heading.answer") }];
  const story = version.story;
  const game = version.end_game;
  // Where the thing the person asked for is the answer, the paths stand before the story; what stands under it is listed too.
  const pathsItem: TocItem[] = version.paths !== undefined && version.paths.length > 0 ? [{ id: "rp-paths", label: t(catalog, "v4.investigation.heading.paths") }] : [];
  if (game !== undefined) {
    if (!("corrected" in game)) {
      if (game.open.length > 0) items.push({ id: END_GAME_IDS.open, label: t(catalog, "v4.endGame.couldChange") });
      items.push({ id: END_GAME_IDS.why, label: t(catalog, "v4.endGame.why") });
      if (game.set_aside.length > 0) items.push({ id: END_GAME_IDS.aside, label: t(catalog, "v4.endGame.setAside") });
    }
    items.push(...pathsItem);
    if (story !== null) items.push({ id: "rp-story", label: t(catalog, "v4.report.fullStoryHeading") });
  }
  if (story !== null) {
    items.push({ id: "rp-change", label: t(catalog, "v4.investigation.heading.wouldChange") });
    if (story.how_it_went.length > 0) items.push({ id: "rp-went", label: t(catalog, "v4.investigation.heading.howItWent") });
    if (story.still_open.length > 0) items.push({ id: "rp-open", label: t(catalog, "v4.investigation.heading.stillOpen") });
  }
  if (game === undefined) items.push(...pathsItem);
  if (version.sources.length > 0) items.push({ id: "rp-sources", label: t(catalog, "v4.investigation.heading.sources") });
  items.push({ id: "rp-checked", label: t(catalog, "v4.report.checkedHeading") });
  return items;
}

/** The counts of a version's checked points, for its cover's "How sure" (only a version that keeps its points has them). */
function versionCounts(version: FinishedReportVersion): PointCounts | null {
  return storedCounts((version.paths ?? []).flatMap((path) => path.points ?? []));
}

/**
 * A finished version as the owner's page shows it (report-f1: the report's whole answer always follows its short answer, as the
 * PDF prints it). The cover: the question, which version this is and when it was written (on paper too, never today's date,
 * report-f13), the short answer large, how sure, the shades' words, Free's web line and the shortened line. Then the answer's
 * text, what would change it, how the investigation went, what is still open, the paths and the sources.
 * When the person asked for a thing, that thing is the answer: the cover holds it whole in the short answer's place, then what could still
 * change it, why this version (with the report's own text), what was set aside, the paths, the story and the sources, the debate page's
 * order. One the team corrected (a public debate's report) shows their plain lines and keeps the report's own text under its heading. A
 * version with neither, but the line that its answer is no professional advice, is as above with that line over its answer. Each version is
 * drawn by what it holds itself: one read can hold a full one beside a corrected one.
 */
export function ReportVersion({ version: given, isCurrent, webNote, question, mapHref, locale, language, catalog, after, actions, versions = null,
  totals = null, byline = null, publicWords, oneCompany = false, otherChecked, points = [], answerOneCompany = false, answerOtherChecked = false,
  answerUnchecked = false, entrance = true }: Readonly<{
  version: FinishedReportVersion;
  /**
   * The cover and the answer rise in as this version is first drawn (the design's arriving). False: they stand at once (after the waiting
   * view, or a version picked from the list). Read once, as the version is first drawn.
   */
  entrance?: boolean;
  /** Under the version line: who wrote it (a public report names its writer only as a reference). */
  byline?: ReactNode;
  /**
   * A public report, read by anyone: the person's own views on its paths, and the digs that updated them, are named in the third person,
   * in the words the PDF prints (this `public` catalogue). Absent: the owner's own report, in the second person.
   */
  publicWords?: MessageCatalog;
  isCurrent: boolean;
  /** What went into the answer, the debate and its digs counted together (V4RunTotals); on screen and on paper alike. */
  totals?: ReactNode;
  webNote: V4WebNote | null | undefined;
  question: ReactNode;
  mapHref: string;
  locale: string;
  language: string | null;
  catalog: MessageCatalog;
  /** What a reader does with this version, under its headline (ReportActsRow). */
  actions: ReactNode;
  /** The versions again, under the cover: shown there on a phone only (22-report.css), where the side column's list is hidden. */
  versions?: ReactNode;
  /** What follows the sources (the PDF line, Keep digging). */
  after: ReactNode;
  /** Only AIs from one company took part in the debate: the cover says so, with the web line and the shortened line. Absent: no line. */
  oneCompany?: boolean;
  /** With it: what AIs of another company checked in the debate since, and the debate's own points, as "How this was checked" reads both. */
  otherChecked?: OtherCompanyChecked | undefined;
  points?: readonly V4Point[];
  /**
   * The main answer this version covered was written by one company's AIs (a one-company dig rewrote it, on a debate of several companies):
   * the answer's word is never "Sure" nor "Sure, for the case named", and the cover says the one-company note beside it. With no answer
   * word the count of the points never speaks for that answer (it could say "Sure."): the cover draws the shades and no sentence.
   */
  answerOneCompany?: boolean;
  /** With `answerOneCompany`: an AI of another company checked that main answer. */
  answerOtherChecked?: boolean;
  /**
   * The public page says that no AI could check its answer, which this report opens with. Said here also where the thing asked for may not be
   * served (our team corrected something else on the page), so the version itself cannot say it.
   */
  answerUnchecked?: boolean;
}>) {
  const zone = useDateZone();
  const [rises] = useState(entrance);
  // A one-company debate's version: its paths' own words withheld as on its map (lib/v4/trust.ts), whatever the stored version says.
  const version: FinishedReportVersion = oneCompany && given.paths !== undefined ? { ...given, paths: oneCompanyReportPaths(given.paths) } : given;
  const { story } = version;
  /** Which companies' AIs took part, as the cover says it, and whether nobody of another company checked anything the answer rests on. */
  const company = companyStateOf(oneCompany, otherCheckedOnReport([...points, ...(version.paths ?? []).flatMap((path) => path.points ?? [])], otherChecked));
  const sameCompanyOnly = oneCompany ? company === "ONE" : answerOneCompany && !answerOtherChecked;
  const ai = aiProps(language);
  const sure = versionCounts(version);
  const shares = sure === null ? {} : { sure: sure.counts.SURE, cased: sure.counts.SURE_FOR_CASE, same: sure.sameCompanyAgreed ?? 0, argued: sure.counts.STILL_ARGUED, fell: sure.counts.DIDNT_HOLD };
  // The answer's own word, as this version kept it, is the cover's sentence, as on the map's answer card: the count of the points can
  // say "Mostly sure" over an answer that is still argued. The bar under it keeps the points' shades.
  const stored = versionAnswerWord(version.paths, oneCompany);
  const answerWord = answerOneCompany ? oneCompanyWord(stored) : stored;
  const sentence = sure === null ? "" : answerWord === null ? howSureSentence(sure.counts, catalog, sure.unchecked, oneCompany, sure.sameCompanyAgreed)
    : answerSureSentence(answerWord, catalog, sure.sameCompanyAgreed);
  const quiet = sentence.length === 0 || (answerOneCompany && answerWord === null);
  const game = v4EndGameOf(version.end_game, language ?? undefined, catalog);
  // No AI could check the thing on the cover: its card says so, and the cover says nothing of how sure it is, nor that anyone checked it.
  const unchecked = game?.unchecked === true || answerUnchecked;
  const measured = sure !== null && !unchecked;
  const companyLine = companyHeadKey(company, "HEAD_DONE", unchecked);
  const footed = measured || webNote === "FREE" || version.shortened || companyLine !== null || (answerOneCompany && !unchecked);
  const storyNotChecked = story !== null && version.story_not_checked === true
    // Migration 0259: a story served with no check, its checker never asked; our own words, so not marked as AI text.
    ? <p className="sm t2" data-report-story-not-checked="">{t(catalog, "v4.story.notChecked")}</p> : null;
  const ownText = (
    <>
      {version.answer.segments.map((segment, at) => <p key={at} {...ai}>{segment}</p>)}
      {/* Migration 0260: an answer served with no check says so in place of the reservation line; our own words. Neither where the cover
          says "No AI could check this answer." already. */}
      {version.answer_not_checked === true
        ? (game === null ? answerUnchecked : game.unchecked) ? null : <p className="sm t2" data-report-answer-not-checked="">{t(catalog, "v4.answer.notChecked")}</p>
        : version.state === "READY_WITH_RESERVATION" ? <p className="sm t2">{t(catalog, "v4.story.reservation")}</p> : null}
    </>
  );
  /** The report's own text under its heading; under the thing asked for it stands with "Why this version" instead. */
  const answerText = (
    <section className="rp-row rp-ch" aria-labelledby="rp-whole-h" data-report-answer-text="">
      <Head as="h3" icon="tick" kind="done" title={t(catalog, "v4.report.answerHeading")} id="rp-whole-h" />
      <div className="rp-text">{ownText}</div>
    </section>
  );
  /* Keyed by the version (the review session's ruling): a fold opened on one version is closed again on the next one pressed. */
  const pathsPart = (
    <VersionPaths key={version.report_version} paths={version.paths} isCurrent={isCurrent} mapHref={mapHref} language={language} catalog={catalog}
      publicWords={publicWords} oneCompany={oneCompany} />
  );
  return (
    <div className="rp-version" data-report-version-body="" data-version={version.report_version}>
      <div className={rises ? "rp-open rise" : "rp-open"}>
        <section className="tray" id="rp-answer" aria-labelledby="rp-answer-h">
          <div className="slab rp-cov lit crest">
            <div className="rp-covTop">
              <h1 className="q rp-covQ" id="v4-report-title">{question}</h1>
              <p className="sm mut" data-report-version-line="">
                {t(catalog, "v4.investigation.versionWrittenLine", { n: version.report_version, date: formatDate(locale, version.written_at, inZone(LONG_DATE, zone)) })}
              </p>
              {byline}
            </div>
            {game === null && version.advice_line === true ? <p className="m4ResultWarn" data-advice-line="">{t(catalog, "v4.result.notAdvice")}</p> : null}
            {game === null && unchecked ? <p className="sm" data-answer-unchecked="">{t(catalog, "v4.answer.uncheckedByAny")}</p> : null}
            <div>
              <h2 className="sr" id="rp-answer-h">{t(catalog, "v4.investigation.heading.answer")}</h2>
              {/* The thing asked for, as a light card (22-report.css) so its page colours stay readable on the dark cover: whole, never folded. */}
              {game !== null
                ? <V4EndGameCard game={game} catalog={catalog} locale={locale} howSure={null} folded={false} updatedAfterDig={false} whole
                    sameCompanyOnly={sameCompanyOnly} />
                : story !== null
                ? <p className="rp-covH" {...ai}>{story.short_answer}</p>
                // N14 (approved): no story this time; the report's whole answer stands in.
                : <p className="rp-covNote" role="status" data-report-no-story="">{t(catalog, "v4.investigation.noStory")}</p>}
              {game !== null ? null : storyNotChecked}
              {totals}
            </div>
            {actions}
            {footed ? (
              <div className="rp-covFoot">
                {webNote === "FREE" ? <ReportWebNote note={webNote} catalog={catalog} /> : null}
                {version.shortened ? <p className="sm" data-report-shortened="">{t(catalog, "v4.investigation.shortened")}</p> : null}
                {companyLine === null ? null : <p className="sm" data-report-one-company="">{t(catalog, companyLine)}</p>}
                {answerOneCompany && !unchecked ? <p className="sm" data-one-company-trust="">{t(catalog, companyLineKey(answerOtherChecked ? "JOINED_ANSWER" : "ONE", "ANSWER")!)}</p> : null}
                {!measured ? null : (
                  <>
                    {/* Quiet: the same bar without its line; the shades are hidden from a screen reader, so nothing stands in for it. */}
                    {quiet ? <div className="howSure"><Mix {...shares} /></div>
                      : <HowSure label={t(catalog, "v4.panel.confidence")} sentence={sentence} shares={shares} />}
                    <Key catalog={catalog} grey={sure.sameCompanyAgreed} {...(oneCompany ? { only: wordsOfReportPaths(version.paths) } : {})} />
                  </>
                )}
              </div>
            ) : null}
          </div>
        </section>
        {versions}
        {game === null || (game.corrected?.details.length ?? 1) === 0 ? null : (
          <div className="rp-ch rp-endGame">
            <V4EndGameDetails game={game} catalog={catalog} sectionIds={END_GAME_IDS} sameCompanyOnly={sameCompanyOnly} whyMore={<div className="stack g8" data-report-answer-text="">{ownText}</div>} />
          </div>
        )}
        {game !== null && game.corrected === null ? null : answerText}
      </div>
      {game === null ? null : pathsPart}
      {story !== null ? (
        <>
          {/* Under the thing asked for, the debate's story is read after the paths; it opens with its short answer. */}
          {game === null ? null : (
            <Row id="rp-story" icon="doc" title={t(catalog, "v4.report.fullStoryHeading")}>
              <div className="rp-text"><p {...ai}>{story.short_answer}</p>{storyNotChecked}</div>
            </Row>
          )}
          <Hinge id="rp-change" title={t(catalog, "v4.investigation.heading.wouldChange")} text={story.what_would_change} language={language} />
          {story.how_it_went.length > 0 ? (
            <Row id="rp-went" icon="clock" title={t(catalog, "v4.investigation.heading.howItWent")}>
              <div className="rp-text">
                {story.how_it_went.map((entry) => <p key={entry.dig_run_id} {...ai}>{entry.paragraph}</p>)}
              </div>
            </Row>
          ) : null}
          {story.still_open.length > 0 ? (
            <Row id="rp-open" icon="help" title={t(catalog, "v4.investigation.heading.stillOpen")}>
              <ul className="rp-text rp-opens" {...aiListProps(language)}>
                {story.still_open.map((open, at) => <li key={at} {...aiItemProps(language)}>{open}</li>)}
              </ul>
            </Row>
          ) : null}
        </>
      ) : null}
      {game === null ? pathsPart : null}
      {version.sources.length > 0 ? (
        <Part id="rp-sources" title={t(catalog, "v4.investigation.heading.sources")}>
          <ul className="cards three" data-report-sources="">
            {version.sources.map((source, at) => (
              <li key={at} className="card tight rp-src" data-report-source="">
                <div className="row between nowrap g12">
                  <p className="sm">
                    {source.link === null || source.link === undefined
                      ? <span className="rp-site">{source.site}</span>
                      : (
                        <a className="cardLink rp-site" href={source.link} target="_blank" rel="noopener noreferrer nofollow">
                          {source.site}
                          {/* report-f16: a screen reader hears that the page opens in a new tab. */}
                          <span className="sr"> {t(catalog, "v4.common.newTab")}</span>
                        </a>
                      )}
                  </p>
                  {source.link === null || source.link === undefined ? null : <CardGo />}
                </div>
                {source.title !== null ? <h3 className="b">{source.title}</h3> : null}
                {/* Reader 1's line about the page (owner F9) is the AI's; the quote is the page's own words. */}
                {source.line !== null ? <p className="sm t2" {...ai}>{source.line}</p> : null}
                <blockquote className="rp-quote" dir="auto"><p><q>{source.quote}</q></p></blockquote>
              </li>
            ))}
          </ul>
        </Part>
      ) : null}
      {after}
    </div>
  );
}
