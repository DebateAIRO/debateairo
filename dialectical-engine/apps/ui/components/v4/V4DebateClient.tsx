"use client";

import type { CancelWaitingOutcome } from "@/lib/v4/cancelWaiting";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import {
  canDigFromLevel,
  LINKED_PUBLIC_CARDS_MAX,
  type Answer,
  type AnswerStory,
  type CarryOnPart,
  type DigBriefRequest,
  type DigLinks,
  type DigSuggestion,
  type OtherCompanyChecked,
  type OwnerPublicChanges,
  type RunProjection,
  type RunTotals
} from "@debateai/contract";
import { AuthGate, type ServerSessionChecks } from "@/components/AuthGate";
import { privateCopyHref, usePrivateCopyOfferRead } from "@/lib/v4/privateCopy";
import { startThreads } from "@/components/ui/threads.mjs";
import { TAB_PREFIX_ATTRIBUTE } from "@/components/DocumentTitle";
import { focusIsLost, isFocusParked } from "@/lib/focusGuard";
import { RoomNotice } from "@/components/billing/RoomNotice";
import { V4BottomStack, type V4BarJob } from "@/components/v4/V4BottomStack";
import { V4ChangesBar } from "@/components/v4/V4ChangesBar";
import { digShareLine as digButtonShareLine, type V4DigChoice } from "@/components/v4/V4DigSuggest";
import type { TypedNote } from "@/components/v4/V4TypedTextNote";
import { V4DigTray, V4PicksList } from "@/components/v4/V4DigTray";
import { useDigKept } from "@/lib/v4/useDigKept";
import { V4DigNotes, V4DigStartingLine } from "@/components/v4/V4DigUndo";
import { V4FailedScreen } from "@/components/v4/V4FailedScreen";
import { V4Header } from "@/components/v4/V4Header";
import { V4ContributionNote } from "@/components/v4/V4ContributionNote";
import { V4LevelTrail } from "@/components/v4/V4LevelTrail";
import { V4LeaveQuestion } from "@/components/v4/V4LeaveQuestion";
import { UNFINISHED_ROOM, V4LoadingOutline, V4LoadingPage, V4SignInAgain } from "@/components/v4/V4LoadingOutline";
import { V4PicksClearedNote } from "@/components/v4/V4PicksClearedNote";
import {
  digFor, digsUnder, firstCardQuestion, openCount, pathIdOf, pathTitle, resolveSelection, resolveSelectionNear, rootPanelOpen, selectionIdOf,
  NewDot, shortText, TitleText, V4MapTree
} from "@/components/v4/V4MapTree";
import { V4MainAnswer } from "@/components/v4/V4MainAnswer";
import { CARRY_ON_REPORT_POLL_MS, runIsRunning, V4RunRoot } from "@/components/v4/V4RunPaths";
import { V4Outline } from "@/components/v4/V4Outline";
import type { KeepPrivateTick } from "@/components/v4/V4KeepPrivateBox";
import { V4Panel } from "@/components/v4/V4Panel";
import { V4PendingMap } from "@/components/v4/V4PendingMap";
import { useLiveShare, V4LiveShareLine } from "@/components/v4/V4LiveShare";
import { AiNotice } from "@/components/AiNotice";
import { V4PublicMark } from "@/components/v4/V4PublicMark";
import { V4DebateHead, V4DebateUnderAnswer, V4OneCompanyLine, V4PublicHeadActs, type V4HeadByline } from "@/components/v4/V4DebateHead";
import { V4TitleHead } from "@/components/v4/V4TitleFade";
import { V4OwnerHeadLines } from "@/components/v4/V4PublicOwner";
import { usePublicCopy } from "@/lib/v4/publicOwner";
import { isLocale } from "@/lib/i18n/locales";
import { questionLocale } from "@/lib/i18n/questionLocale";
import publicEnglish from "@/messages/en/public.json";
import { publicPageHref, publicStageOf, useOwnerPublicChanges, usePublicStage } from "@/lib/v4/publicState";
import type { V4FirstReads } from "@/lib/v4/firstReads";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import { typedPublicNotes } from "@/lib/v4/publicNotes";
import type { V4ResearchedPress } from "@/components/v4/V4Sources";
import { V4ChangedSince } from "@/components/v4/V4PathRewrite";
import { digLinkOnMap, openNowSelection } from "@/lib/v4/openNow";
import { answerPathName, V4AnswerCard, V4AnswerHistory } from "@/components/v4/V4AnswerCard";
import { V4EndGameCard, V4EndGameDetails } from "@/components/v4/V4EndGame";
import { V4TrustBar } from "@/components/v4/V4TrustBar";
import { V4RunTotals } from "@/components/v4/V4Totals";
import { V4PathList, V4SkipToAnswer, V4WhereBar } from "@/components/v4/V4MapPlace";
import { V4Rail, type V4DigCounts } from "@/components/v4/V4Rail";
import { useMapView } from "@/components/v4/useMapView";
import { useStoppedContinue } from "@/components/v4/useStoppedContinue";
import { V4Steps } from "@/components/v4/V4Steps";
import { I, Note, Says, ShadeKey, State } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { useV4Ready } from "@/components/v4/useV4Ready";
import { useMapReport } from "@/components/v4/useMapReport";
import { digAboutLine } from "@/components/v4/digAbout";
import { digCardsAt, phoneBarJob, picksPlaceOf, placeOf as digPlaceOf, showChoices, type PhoneTarget } from "@/components/v4/mapDigHelpers";
import { contractClient, isNotFound } from "@/lib/contractClient";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { isSignedOut, signInHrefHere } from "@/lib/signInWayBack";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { ownWords, parseDigQuestion } from "@/lib/v4/askText";
import { mergeDigLinks, readDigRecords, storableItems } from "@/lib/v4/accountMemory";
import { diffSnapshots, isRewriteWord, selectionForChange, snapshotItems } from "@/lib/v4/changes";
import {
  digSuggestionsWatchUntil, firstAnswerArriving, laterNewsOnly, mainAnswerItems, mainAnswerWriting, pathResults, pathsChangedSinceReport, stopsOfChanges,
  unseenIdsOf
} from "@/lib/v4/readyMoment";
import { digCompaniesOf, withDigCompanies, type DigCompanies } from "@/lib/v4/sameCompanyDig";
import { effectiveDigMode } from "@/lib/v4/askConfig";
import { panelDigsPicks, trayShows } from "@/lib/v4/digDock";
import { askAgainHref } from "@/lib/v4/failedRun";
import { takenBack } from "@/lib/v4/takenBack";
import { digLinksFor, digParentOf, mergeIndex, readQuestionIndex, type IndexEntry } from "@/lib/v4/digIndex";
import { addRefusedDig, DIG_UNDO_MS, digTargetKey, rootCardsOf, useClaimDigNotes, waitingDigFor, type DigTypedWords } from "@/lib/v4/digUndo";
import { digPathsMax, isPathsParent } from "@/lib/v4/digPathPlan";
import { useDigCards } from "@/lib/v4/useDigCards";
import { startedThisVisit, useDigQueue } from "@/lib/v4/useDigQueue";
import { useFailedDigs } from "@/lib/v4/useFailedDigs";
import { useParentDigRetry, type ParentDigRetryReads } from "@/lib/v4/useParentDigRetry";
import { waitingDigQuestionOf } from "@/lib/v4/reportWriting";
import { useUnseenSaving, useVisitMemory } from "@/lib/v4/useVisitMemory";
import { selectedDigOf, usePausedBarJob } from "@/lib/v4/usePausedBarJob";
import {
  addToResearched, argumentLanguage, loadAnswer, loadDigProgress, loadDigTrail, loadDigView, loadStory, loadV4, storyReadFailed, type DigTrail, type V4Load
} from "@/lib/v4/load";
import { ranOnFree, researchedWaiting } from "@/lib/v4/web";
import { V4MakePublic, type MadePublicBecause } from "@/components/v4/V4MakePublic";
import { V4DeletePrivate } from "@/components/v4/V4DeletePrivate";
import { V4DeletionState, type DeletionState } from "@/components/v4/V4DeletionState";
import { afterCodesCard } from "@/lib/codesCardLater";
import { DELETED_NEWS_KEY, allMapsDeletedHref, type DeletedNews } from "@/lib/v4/allMaps";
import { readDeletionState } from "@/lib/v4/deleteRun";
import { contributionDeletable, digApartOf, publicDigHref, readDigListFacts, readPublicDigPage, type DigApart, type DigListFacts }
  from "@/lib/v4/digApart";
import { V4DigApart } from "@/components/v4/V4DigApart";
import { CheckRemovalNotice, RemovalNoticeTake } from "@/components/CheckRemovalNotice";
import {
  buildV4Map, buildV4PendingMap, buildV4RunMap, composedText, rewriteByDig, rewriteWaiting, uniqueOpenQuestions, v4FailedWritingPaths
} from "@/lib/v4/mapModel";
import { updatedByOwnersDig, v4EndGameOf } from "@/lib/v4/endGameModel";
import { sameCompanyAnswer, wordsOfMap } from "@/lib/v4/trust";
import { clearHandOff, handOffFor, type StartHandOff } from "@/lib/v4/startHandOff";
import { RUN_SHARE_READS_MAX, RUN_SHARE_RETRY_MS, borrowLines, limitLine, limitLineWhileReportWaits, readRunShare, runShareLines, typicalShareLine, type MoneyLine, type RunShareRead } from "@/lib/v4/money";
import { cardNamedShort, linkedCardTakenWords } from "@/lib/v4/publicPage";
import { cardDigsOf, severalFit, type CardTaken } from "@/lib/v4/severalDigs";
import { digAgainTarget } from "@/lib/v4/digRetry";
import { useRunningNow } from "@/lib/v4/useCardTicks";
import { digBriefWideOf, digHoldsPicks, digNamesItsBriefPlace, digSharePercentOf, type DigBriefWide } from "@/lib/v4/digBriefWide";
import { digWords, quotaByPaths, withPlaceWords, withSeveralDigs, withShare, type V4DigQuota } from "@/lib/v4/digQuota";
import { usePointAngles, type V4PointAngleChoice } from "@/lib/v4/usePointAngles";
import { useBorrowed } from "@/lib/v4/useBorrowed";
import { sentDigOf } from "@/lib/v4/useSentDigs";
import { useDigQuota, useDigRoomAt } from "@/lib/v4/useDigQuota";
import { useQuotaMoments } from "@/lib/v4/useQuotaMoments";
import { pausedDigCount, pauseOfDig, pauseOfRun } from "@/lib/v4/monthPause";
import { CARRY_ON_BUILT } from "@/lib/v4/carryOn";
import { stateWordText, waitStateOfRun } from "@/lib/v4/stateWords";
import { answerStepWords, dockMeterOf, dockWordsOf } from "@/lib/v4/runDock";
import { V4RunMeter } from "@/components/v4/V4RunMeter";
import {
  addPick,
  digPathsOfTarget,
  digSuggestionsWithMore,
  draftTarget,
  editPick,
  EMPTY_DRAFT,
  isEdited,
  isPointDigTarget,
  mainQuestionTarget,
  morePick,
  openPick,
  ownViewPick,
  pickedOpenIds,
  picksMax,
  pickRefusal,
  removePick,
  suggestionPick,
  togglePick as toggleDraftPick
} from "@/lib/v4/suggestions";
import { levelHref } from "@/lib/v4/storage";
import { briefPlaceOf } from "@/lib/v4/digBrief";
import { goneChangeOf, useReadOwnMapAgain, type ReadPageAgain } from "@/lib/v4/pageRedraw";
import type {
  DigBriefChoice,
  DigLink,
  DigMode,
  DigTarget,
  DigView,
  ReadingLevel,
  V4Change,
  V4DigDraft,
  V4DigPick,
  V4Map,
  V4MoreItem,
  V4Selection
} from "@/lib/v4/types";
import { useV4Ask } from "@/lib/v4/useV4Ask";
import { useWaitPolling } from "@/lib/v4/useWaitPolling";
import { useDigProgress } from "@/lib/v4/useDigProgress";
import { useDigsBelow, type DigsBelowReads } from "@/lib/v4/useDigsBelow";
import { useRunCallsFollow } from "@/lib/v4/runCalls";
import { answerStateOf, companyLineKey, SAME_COMPANY_MARK_KEY } from "@/lib/v4/oneCompany";
import { useOneCompanyFollow } from "@/lib/v4/oneCompanyFollow";
import { useLeaveLinkGuard, useTypedWords } from "@/lib/v4/useLeaveGuard";
import type { useWordsKept } from "@/lib/v4/wordsInBoxes";
import { V4WordsKept } from "@/components/v4/V4WordsKept";
import { V4OwnDebateSession } from "@/components/v4/V4OwnDebateSession";
import { useFieldWrittenIn, V4PageChangedLine } from "@/components/v4/V4PageChangedLine";
import { useOwnDebateNews } from "@/lib/v4/useOwnDebateNews";
import { PublicReportHidItContext, V4ReportHidIt } from "@/components/v4/V4PublicFlag";
import { usePicksUndo } from "@/lib/v4/usePicksUndo";
import { useAddressPicks, useQuestionAddress } from "@/lib/v4/useQuestionAddress";
import { useSheetFocusReturn } from "@/lib/v4/useSheetFocusReturn";

/*
 * V4 initial (2026-10-28), the map page shell (D3 map, D4 what changed, D6/D7 phone). It loads the debate over
 * today's V3 reads, waits calmly while it runs, then lays out rail | map | panel and owns the dig flow (a dig starts
 * at once with its Undo window, and nothing is sent before the window ends). Every polling loop keeps one
 * request in flight at a time and stops when the page goes. Fix wave 1, Decision A: nothing is kept in the browser's
 * storage. V4 account memory (owner rulings N7 and N11, 2026-10-29): the account keeps each debate's last visit, so "what
 * changed" starts "since your last visit" (from any device) and goes on "while you were here"; and it keeps each dig's
 * link, so digs and the back link come from those records, with the account's question list (by text) only for digs
 * made before the records existed. Every read of that memory can fail; the page then does what it did without it.
 * Dig model revision W4-6: a dig rewrites the path it came from, so while a rewrite is being written (or a dig finished
 * and its rewrite is not on this map yet) the page reads its answer again; a finished rewrite is news. A dig writes no
 * story (owner Q-D13): its own page never waits for one, and shows where it sits ("Level {n} of 10"). The top of the map
 * says how many paths changed since the answer (or the latest report) was written.
 */

const RUN_POLL_MS = 5_000;
/** How long a dig on a public page waits for the list to say where that page is before its own page shows instead. */
const PUBLIC_MOVE_WAIT_MS = 5_000;
const RUN_POLL_AFTER_ERROR_MS = 30_000;
/** R2TIME-3: while the story is being written it is asked again after 10 s, then 20 s, 40 s, and every 60 s after. */
const STORY_POLL_FIRST_MS = 10_000;
const STORY_POLL_MAX_MS = 60_000;
/** R2TIME-3: the page stops waiting for a story still being written only after about this long in total. */
const STORY_WAIT_LIMIT_MS = 15 * 60_000;
/**
 * V4 start step, Task 62 (wait-f10): once the page stopped waiting for a short answer still being written, it asks again this
 * often (the pace of the site-version check), and once at once when the tab is shown again.
 */
export const STORY_SLOW_POLL_MS = 300_000;
/** DATA-3: a story read that failed is accepted only after this many failures in a row (V3's readFailureLimit). */
const STORY_READ_FAILURE_LIMIT = 4;
const DIG_POLL_MS = 15_000;
/** W4-6: while a path is being rewritten (or a finished rewrite is not on the map yet), the answer is read this often. */
const REWRITE_POLL_MS = 15_000;
/** A dig on a public debate whose result is delayed on our side: read again every minute until it is there. */
const DELAYED_CONTRIBUTION_POLL_MS = 60_000;
/** W4-4: how often the answer is read while an added page is being read (the runner's sweep looks every 15 s). */
const RESEARCHED_POLL_MS = 5_000;
/** TIME-8/FIT-3: a dig read as done before its story was written is asked again, at most this many times. */
const DIG_HEADLESS_TRIES = 30;
/** TIME-1: a dig whose reads keep failing stops holding back "what changed" after this many failures. */
const DIG_FIRST_READ_FAILURES = 3;
/** Decision A: the account's question list is read again this often while a dig is going, and when all are final. */
const INDEX_POLL_BUSY_MS = 20_000;
const INDEX_POLL_IDLE_MS = 60_000;
/** R2DIG-3/R2TIME-5: a failed first read of the list is tried again after 5 s, and settles after 3 failures in a row. */
const INDEX_FIRST_RETRY_MS = 5_000;
const INDEX_FIRST_READ_FAILURES = 3;
/** R2DIG-7: re-reads ask only for the newest rows (a new dig is always among them) and merge them into the first read. */
const INDEX_REREAD_LIMIT = 20;
/** R2DIG-6: a dig's own page reads this many pages past the dig itself, to reach the older debate it came from. */
const INDEX_PARENT_PAGES = 2;
/** Task 62: a sign no path title holds, so the polite line splits around the title and the title alone is marked AI text. */
const FILLED_SLOT = "\u2063\u2063";
/** Task 62: a path's whole title in the polite "ready to read" line (the panel's heading shows it whole too). */
const PATH_TITLE_WHOLE = 2_000;
/**
 * The reading level the page uses for a debate asked without one. V4 start step, Task 75d (owner, 5 Nov, second round): Plain
 * words, the level every question starts on (it was "some background" while the address named the level).
 */
const DEFAULT_LEVEL: ReadingLevel = "plain";
/**
 * Spec: desktop ≥ 1100 px, 768–1099 px a top strip, < 768 px the phone layout. map-d3 (3 Nov): from 1440 px the three
 * columns; 1100–1439 px ("laptop") a 56 px strip of steps, the map in two columns with only the opened path unfolded;
 * 768–1099 px the steps across the top and the map as an indented list beside the panel.
 */
const PHONE_QUERY = "(max-width: 767px)";
const MID_QUERY = "(max-width: 1099px)";
const LAPTOP_QUERY = "(max-width: 1439px)";
const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex='-1'])";

type Layout = "desktop" | "laptop" | "mid" | "phone";
/** wait-f1: SIGNED_OUT, the server said the sign-in has ended (never shown as a lost connection). */
type LoadProblem = "NOT_FOUND" | "UNREACHABLE" | "SIGNED_OUT";

/** What the page last read of one dig, and how its reads went. */
type DigStatus = Readonly<{
  view: Omit<DigView, "link"> | null;
  /** Failed reads in a row. */
  failures: number;
  /** Reads that found it done but without its story headline yet. */
  headlessTries: number;
}>;

const NO_STATUS: DigStatus = { view: null, failures: 0, headlessTries: 0 };
/** RULES-4/TIME-1: a dig not read yet shows as working, never as "waiting for a free spot" and never vanishes. */
const STAND_IN: NonNullable<DigStatus["view"]> = { state: "RUNNING", headline: null, counts: null };

/** dig-f2: the reads that follow the digs below this map's own (their records, their state, the answers in between). */
const BELOW_READS: DigsBelowReads = { readDigRecords, loadDigView, loadAnswer };
/** Task 76j (wiring item 12): the reads of the map a failed dig was dug from (lib/v4/useParentDigRetry.ts). */
const PARENT_RETRY_READS: ParentDigRetryReads = { ...BELOW_READS, loadStory: (answerId) => loadStory(answerId) };

export type V4DebateClientProps = Readonly<{
  id: string;
  /**
   * The question the request's address names (`?path=`, `?open=`, `?dig=`), as the server page reads it with the browser's own reader
   * (lib/v4/questionAddress.ts selectionFromSearch): the page's first selection, so the page the server draws is the one the browser draws
   * first. Absent: `initialPath` stands in.
   */
  initialSelection?: V4Selection | null;
  /** W4-6: a path to open in the panel at first; null: none. Used only when `initialSelection` is absent. */
  initialPath?: string | null;
  /**
   * The reading level the address names (`?level=`), or null. V4 start step, Task 75c (owner answer Q15, 5 Nov): no longer read;
   * the page shows the debate's own level, as its run read says.
   */
  initialLevel: ReadingLevel | null;
  catalog: MessageCatalog;
  homeCatalog: MessageCatalog;
  newDebateCatalog: MessageCatalog;
  billingCatalog: MessageCatalog;
  /** The `public` catalogue: the head's byline, in the words the debate's public page uses. Absent: English. */
  publicCatalog?: MessageCatalog;
  locale: string;
  crisisCountryHint: string | null;
  /** The gates' checks as the page's server answered them with the session cookie (AuthGate); null or absent: none. */
  serverChecks?: ServerSessionChecks | null;
  /**
   * The finished debate as the page's server read it (the same read the page makes first); null or absent: none, and the
   * page reads it itself. With it the map shows at once and that first read is not sent again.
   */
  initialLoad?: V4Load | null;
  /**
   * The browser called itself a phone when it asked for the page (app/v4/debate/[id]/page.tsx). The page the server draws,
   * and the browser's first render of it, then use the phone's layout, so a phone never shows the desktop's map first.
   * Absent or false: desktop first, as before.
   */
  phoneFirst?: boolean;
  /**
   * The debate's totals line as the page's server read it beside the debate (GET /v1/runs/{id}/calls); null or absent:
   * none, and the line shows once the page has read it, as before. Only for the debate `initialLoad` is of.
   */
  initialTotals?: RunTotals | null;
  /**
   * The map's other first reads as the page's server made them beside the debate (lib/v4/firstReads.ts: its visibility, what it used of
   * the month, its report's versions, its digs); null or absent: none, and each part shows once the page has read it, as before. With
   * them the parts above the map are in the first paint, so nothing arrives later and pushes the map down. Only for the debate
   * `initialLoad` is of; the page's own reads take their place as they answer.
   */
  firstReads?: V4FirstReads | null;
  /**
   * The page's server found the debate and it is not finished (it waits, runs, is paused or did not finish). The outline drawn until
   * the page's own first read answers is then the waiting page's (its steps, its question, one card), never a finished map's.
   */
  unfinished?: boolean;
  /**
   * False when the browser asked for the page again (Reload): the page then stands as it was left, without its entrance (the
   * content's rise). Absent or true: it arrives, as before.
   */
  arrives?: boolean;
  /**
   * How the page leaves a debate the owner just deleted here: it replaces itself with the given address (the person's list), so the
   * deleted debate is not one Back away. Absent: the browser's own replace (tests hand in their own).
   */
  leavePage?: (href: string) => void;
  /**
   * The website's own switch for private copies (lib/v4/privateCopySwitch.ts). On, the author's map of their public debate reads the offer
   * once and, when offered, shows the box "Keep this dig private" on its dig block. Absent or false: nothing of it is read or drawn.
   */
  privateCopyOn?: boolean;
  /** Where the page goes after a dig kept private started (the author's private copy). Absent: the browser goes there. */
  goTo?: (href: string) => void;
}>;

/**
 * Notes where the window stands each time `when` changes (never as the page is first drawn), for the page to put it back once the
 * parts drawn after this one have run their own effects. It draws nothing.
 */
function WindowNoted({ when, at }: Readonly<{ when: string; at: RefObject<number | null> }>) {
  const known = useRef(when);
  useEffect(() => {
    if (known.current === when) return;
    known.current = when;
    at.current = window.scrollY;
  }, [when, at]);
  return null;
}

/**
 * The debates whose finished map this tab has drawn already, kept in the page's memory only (a reload starts it empty). Coming back to
 * one of them (Back, a link) draws it as it stood, without its entrance: the content's rise is for the first arrival, and played again
 * on every return it reads as the page blinking.
 */
const mapsDrawnHere = new Set<string>();

/** Replaces this page with another, leaving nothing of it in the tab's history. */
function replacePage(href: string): void {
  window.location.replace(href);
}

/** Goes to another page, as a link does. */
function goToPage(href: string): void {
  window.location.assign(href);
}

/**
 * V4 start step, Task 76i (the review session's note "the map header remounts while loading"): every screen of the page (the
 * outline, the hand-off, the status screens and the map) holds its header in the wrapper with this key, so React keeps the one
 * header element from the first look to the map, wherever the wrapper sits among the screen's other parts. The wrapper adds no
 * box of its own (`.m4DebBehind`), so on the screens before the map it holds the header alone.
 */
const HEADER_FRAME = "header-frame";

/** The dig the box's tick is for: its place, and for picks the very picks it digs. */
function privateTickKeyOf(target: DigTarget): string {
  return target.kind === "picks" ? `${digTargetKey(target)}|${target.picks.map((pick) => pick.key).sort().join(",")}` : digTargetKey(target);
}

/** The tick for the cards ticked under the main question of a public debate, whichever they are at the moment. */
const CARDS_TICK = "cards";

/**
 * What the box's tick is for, beside a button that digs `target`. Where each card under the main question is a dig of its own
 * (`cardsApart`), the box beside the ticked cards keeps all of them private, so its tick is theirs together: it stays when one more is
 * ticked or one is taken off. Any other tick is for the very dig it was made beside.
 */
function tickKeyOf(target: DigTarget, draft: V4DigDraft, cardsApart: boolean): string {
  const cards = cardsApart && draft.group === null ? rootCardsOf(target) : [];
  const ticked = new Set(draft.picks.map((pick) => pick.key));
  return cards.length > 0 && cards.length === ticked.size && cards.every((card) => ticked.has(card)) ? CARDS_TICK : privateTickKeyOf(target);
}

/** Every V3 read is asker-scoped, so the page waits for a session first (the classic page does the same). */
export function V4DebateClient(props: V4DebateClientProps) {
  // Task 76i (wait-f14): the ask page's hand-off for this debate, read once when the page opens on it; none after a reload, in
  // another tab, for another debate, or once it is a minute old (lib/v4/startHandOff.ts).
  const handOff = useHandOff(props.id);
  return (
    // map-f6: one look while the page loads, from the session check on: a grey outline of the page. Task 76i: after Start, the
    // question and its paths instead, under the held header bar (the sign-in check runs behind them, never on a blank page).
    <AuthGate
      catalog={props.newDebateCatalog}
      serverChecks={props.serverChecks ?? undefined}
      checkingView={handOff === null
        ? <V4LoadingPage catalog={props.catalog} />
        : <HandOffPage handOff={handOff} catalog={props.catalog} locale={props.locale} />}
    >
      {() => (
        // Keyed by id: moving between two debates (a dig's back link) starts fresh, never with the last one's state.
        <V4OwnDebateSession key={props.id} catalog={props.catalog}>
          {({ afresh, wordsKept }) => (
            <V4Debate {...props} publicCatalog={props.publicCatalog ?? publicEnglish} handOff={afresh ? null : handOff}
              wordsKept={wordsKept} {...(afresh ? { initialLoad: null, initialTotals: null, firstReads: null } : {})} />
          )}
        </V4OwnDebateSession>
      )}
    </AuthGate>
  );
}

/** Task 76i: this debate's hand-off, read once for each debate the page opens on (as V4Debate is keyed by its id). */
function useHandOff(id: string): StartHandOff | null {
  const [held, setHeld] = useState(() => ({ id, handOff: handOffFor(id, Date.now()) }));
  if (held.id === id) return held.handOff;
  const next = { id, handOff: handOffFor(id, Date.now()) };
  setHeld(next);
  return next.handOff;
}

/**
 * The server's guess on the server render and the first paint (a phone where the browser says it is one, else desktop); the
 * real width is read once mounted, before the browser paints the page it has just taken over: a wrong guess (a phone held
 * sideways, a narrow window) is then put right in that same paint, never drawn once more as guessed.
 */
function useLayout(first: Layout): Layout {
  const [layout, setLayout] = useState<Layout>(first);
  useBrowserLayoutEffect(() => {
    const phone = window.matchMedia(PHONE_QUERY);
    const mid = window.matchMedia(MID_QUERY);
    const laptop = window.matchMedia(LAPTOP_QUERY);
    const update = (): void => setLayout(phone.matches ? "phone" : mid.matches ? "mid" : laptop.matches ? "laptop" : "desktop");
    update();
    for (const query of [phone, mid, laptop]) query.addEventListener("change", update);
    return () => {
      for (const query of [phone, mid, laptop]) query.removeEventListener("change", update);
    };
  }, []);
  return layout;
}

/** The window's width never announces that it can be read: it can from the first drawing made in the browser. */
const widthNeverChanges = (): (() => void) => () => undefined;

/** False on the server and while the browser takes over the server's page, where the layout is still the server's guess. */
function useWidthRead(): boolean {
  return useSyncExternalStore(widthNeverChanges, () => true, () => false);
}

function isRunning(dig: DigView): boolean {
  return dig.state === "WAITING" || dig.state === "RUNNING";
}

/**
 * No more reads needed: it failed, or it is done with its headline (or we stopped waiting for the headline). W4-6: a dig
 * of the new model has no headline (no story): it is final once its rewrite is no longer being written.
 */
function isFinal(status: DigStatus | undefined): boolean {
  const view = status?.view ?? null;
  if (view === null) return false;
  if (view.state === "FAILED") return true;
  if (view.state === "DONE" && view.rewrite !== undefined) return view.rewrite === null || view.rewrite.state !== "WRITING";
  return view.state === "DONE" && (view.headline !== null || (status?.headlessTries ?? 0) >= DIG_HEADLESS_TRIES);
}

/** Read once, or given up on for now (TIME-1): only then may "what changed" take its baseline. */
function isSettled(status: DigStatus | undefined): boolean {
  return status !== undefined && (status.view !== null || status.failures >= DIG_FIRST_READ_FAILURES);
}

function linkKeyOf(links: readonly DigLink[]): string {
  return links.map((link) => link.childRunId).join("|");
}

/** The picks a dig is of, whatever their order. */
const keysOfPicks = (picks: readonly V4DigPick[]): string => picks.map((pick) => pick.key).sort().join("\n");

/**
 * What the phone's pinned "Dig deeper here" digs into: the person's picks when there are some (dig-f4, 3 Nov: a phone has
 * no tray, so the pinned button carries them on whichever screen is open), else a path or one open question (never the
 * root or a dig). W3-4: an open question that already has a dig, and a path that has one (or any path of a dig's own
 * map), offer "Dig here too"; at the deepest level nothing is offered.
 */
function targetOf(map: V4Map, digs: readonly DigView[], selection: V4Selection, choice: V4DigChoice,
  pointAngles: V4PointAngleChoice): PhoneTarget | null {
  if (!choice.canDig) return null;
  const picks = draftTarget(choice.draft, map.paths);
  if (picks !== null) return { target: picks, again: false };
  if (selection.startsWith("path:")) {
    const path = map.paths.find((candidate) => `path:${candidate.id}` === selection);
    return path === undefined ? null : { target: { kind: "path", path }, again: choice.digHereToo(path.id) };
  }
  if (selection.startsWith("open:")) {
    const question = uniqueOpenQuestions(map).find((candidate) => `open:${candidate.id}` === selection);
    // A point a dig left open is dug at the place the read names for it; without one, through its whole path.
    if (question?.stillOpen?.place !== undefined) return { target: { kind: "open", questions: [question] }, again: false };
    if (question?.stillOpen !== undefined) {
      const path = map.paths.find((candidate) => candidate.id === question.pathId);
      return path === undefined ? null : { target: { kind: "path", path }, again: choice.digHereToo(path.id) };
    }
    // A point digs with the angles ticked in its panel (none: the point alone).
    return question === undefined ? null : { target: pointAngles.of(question).target, again: digFor(question, digs) !== null };
  }
  return null;
}

/**
 * "While you were here" (fix wave 1): which live changes are news. A dig this tab started is not news when it appears
 * (the person just started it), nor is it while it is still going; it is news when it finishes or fails, and a dig that
 * appears from elsewhere (another tab) is news. An open question turning "dug" is told by its dig, not twice.
 * W4-6: a dig's rewrite of the path it came from is news as it finishes (and the dig finishing, as before).
 */
function isNews(change: V4Change, startedHere: ReadonlySet<string>): boolean {
  if (change.id.startsWith("dig:")) {
    if (change.kind === "ADDED") return !startedHere.has(change.id.slice("dig:".length)) || isRewriteWord(change.now);
    return change.now === "DONE" || change.now === "FAILED" || isRewriteWord(change.now);
  }
  if (change.id.startsWith("open:")) return change.kind === "ADDED";
  return true;
}

/**
 * N7: the news a last visit's snapshot gives on the first complete load. V4 screen review (3 Nov 2026), wait-f15 /
 * map-f21: the short answer arriving since (the stand-in path, fate "none", gave way to the story's paths) is the
 * person's first sight of it, never news; only what digs did since is.
 */
function visitNews(stored: Readonly<Record<string, string>>, now: Readonly<Record<string, string>>,
  startedHere: ReadonlySet<string>): readonly V4Change[] {
  const fresh = diffSnapshots({ at: "", items: stored }, storableItems(now)).filter((change) => isNews(change, startedHere));
  const standIn = (items: Readonly<Record<string, string>>) => Object.entries(items).some(([id, word]) => id.startsWith("path:") && word === "none");
  return standIn(stored) && !standIn(now) ? laterNewsOnly(fresh) : fresh;
}

function V4Debate({
  id,
  initialPath = null,
  initialSelection,
  catalog,
  homeCatalog,
  newDebateCatalog,
  billingCatalog,
  publicCatalog = publicEnglish,
  locale,
  crisisCountryHint,
  handOff,
  initialLoad = null,
  phoneFirst = false,
  initialTotals = null,
  firstReads = null,
  unfinished = false,
  arrives = true,
  leavePage = replacePage,
  privateCopyOn = false,
  goTo = goToPage,
  wordsKept
}: V4DebateClientProps & Readonly<{ handOff: StartHandOff | null; wordsKept: ReturnType<typeof useWordsKept> }>) {
  const layout = useLayout(phoneFirst ? "phone" : "desktop");
  const widthRead = useWidthRead();
  /** Which of the server's two trees the page went on with once it read the width ("fold": the laptop's). */
  const treeKept = useRef<"fold" | "wide" | null>(null);
  const [digMode, setDigMode] = useState<DigMode>("quick");

  // ── The debate: poll the run until it is served or failed ─────────────────────────────────────────────────────────
  // wait-f19 (owner's screen review): rarely while the tab is hidden, at once when it is shown again or the connection
  // returns (useWaitPolling); a retry from the status screen starts afresh. What the hook returns (when a check last
  // answered, lost touch, Try now) is what the waiting card (V4WaitCard) shows once the start-step session places it in
  // the wait view; until then nothing on the page reads it.
  // The server's read of a finished debate, when it handed one over, is the page's first read: the map starts from it.
  const startedServed = initialLoad?.kind === "SERVED" && initialLoad.runId === id ? initialLoad : null;
  const [load, setLoad] = useState<V4Load | null>(startedServed);
  // The server's other first reads of that same debate (lib/v4/firstReads.ts): each stands in until the page's own read of it answers.
  const first = startedServed !== null && firstReads !== null && firstReads.runId === startedServed.runId ? firstReads : null;
  // The content's entrance (its rise) is for an arrival. A finished debate that is there from the first paint after a Reload, or that
  // this tab has drawn before (Back, a link back to it), stands as it was left; a debate that finishes while the page is open, and one
  // the page had to load first, still arrive.
  const [entrance] = useState(() => startedServed === null || (arrives && !mapsDrawnHere.has(id)));
  const [loadProblem, setLoadProblem] = useState<LoadProblem | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // V4 start step, Task 75c (owner answer Q15, 5 Nov): the level belongs to the question. The page shows the debate at the level it
  // was asked at, as its run read says (lib/v4/load.ts); the address's `?level=` and the account's saved level no longer change it,
  // and nothing on this page changes it. A debate asked without one reads as the default level (Task 75d: Plain words). Links from
  // here carry no `?level=`: into its report (Task 76l: the report page reads the level itself) or to its other maps (Task 76n:
  // each map reads its own debate's level, so the address never names one).
  /** The debate this page took back while it waited, and whether its question is kept (the server's own answer to that press). */
  const [takenBackHere, setTakenBackHere] = useState<Readonly<{ runId: string; questionKept: boolean }> | null>(null);
  const onCancelOutcome = useCallback((outcome: CancelWaitingOutcome): void => {
    if (outcome.kind === "CANCELLED") setTakenBackHere({ runId: id, questionKept: outcome.questionKept });
    setLoadAttempt((count) => count + 1);
  }, [id]);
  const debateLevel: ReadingLevel | null = load === null ? null : load.kind === "RUN" ? load.run.reading_level ?? null : load.level ?? null;
  const readingLevel: ReadingLevel = debateLevel ?? DEFAULT_LEVEL;
  // Task 76i (wait-f14): once the debate's first read answered, whatever it said, the ask page's hand-off is used up; a reload,
  // or this map opened again, finds none.
  const firstReadAnswered = load !== null || loadProblem !== null;
  useEffect(() => {
    if (firstReadAnswered) clearHandOff(id);
  }, [firstReadAnswered, id]);
  // While the Delete's dialog is open, or its request is under way, the screen under it stands still: another one would take the dialog away.
  const deleteBusy = useRef(false);
  const onDeleteBusy = useCallback((busy: boolean): void => {
    deleteBusy.current = busy;
  }, []);
  const runPolling = useWaitPolling(async (stillWanted) => {
    if (deleteBusy.current) return "AGAIN";
    try {
      const next = await loadV4(id);
      if (deleteBusy.current) return "AGAIN";
      if (stillWanted()) {
        setLoad(next);
        setLoadProblem(null);
      }
      return next.kind === "RUN" && next.run.state !== "FAILED" ? "AGAIN" : "DONE";
    } catch (failure) {
      if (deleteBusy.current) return "AGAIN";
      if (isNotFound(failure)) {
        if (stillWanted()) setLoadProblem("NOT_FOUND");
        return "DONE";
      }
      // wait-f1: the sign-in has ended; asking again cannot help, so the card asks the person to sign in.
      if (isSignedOut(failure)) {
        if (stillWanted()) setLoadProblem("SIGNED_OUT");
        return "DONE";
      }
      // Spec: back off to 30 s after an error; the page keeps what it last showed.
      if (stillWanted()) setLoadProblem("UNREACHABLE");
      throw failure;
    }
  }, {
    everyMs: RUN_POLL_MS, afterFailureMs: RUN_POLL_AFTER_ERROR_MS, restartKey: `${id}/${String(loadAttempt)}`,
    // A finished debate the server handed over is what this first read would answer (and it stops there), so it is not
    // sent again; a retry the page asks for later reads afresh.
    enabled: startedServed === null || loadAttempt > 0
  });

  const servedLoad = load?.kind === "SERVED" ? load : null;
  // The fact as read again since the debate was served (a dig landed while the page was open: lib/v4/oneCompanyFollow.ts).
  const [followedOneCompany, setFollowedOneCompany] = useState<Readonly<{ runId: string; oneCompany: boolean; otherChecked?: OtherCompanyChecked | undefined }> | null>(null);
  // Only AIs from one company take part in this debate (its run read's `one_company`, a fact of its tree): its head and its answer say so.
  const oneCompany = load?.kind === "RUN" ? load.run.one_company === true
    : servedLoad !== null && (followedOneCompany !== null && followedOneCompany.runId === servedLoad.runId
      ? followedOneCompany.oneCompany : servedLoad.oneCompany === true);
  // What AIs of another company checked in it, from the same read as the fact (`other_company_checked`).
  const otherChecked = load?.kind === "RUN" ? load.run.other_company_checked
    : followedOneCompany !== null && followedOneCompany.runId === servedLoad?.runId ? followedOneCompany.otherChecked : servedLoad?.otherChecked;
  // W4-6: the answer as read again since (paths a dig rewrote), when it is still this debate's.
  const [freshAnswer, setFreshAnswer] = useState<Answer | null>(null);
  const served = useMemo(() => (servedLoad === null ? null
    : freshAnswer !== null && freshAnswer.run_ref === servedLoad.answer.run_ref ? { ...servedLoad, answer: freshAnswer } : servedLoad),
  [servedLoad, freshAnswer]);
  const runId = load?.runId ?? id;
  const answerId = served?.answer.answer_id ?? null;
  const answerVersion = served?.answer.answer_version ?? 1;
  /** W4-6 (Q-D13): this debate is a dig of the new model, so it has no story to read or wait for. */
  const noStory = served !== null && (served.answer.dig !== undefined || served.answer.contribution !== undefined);
  /** The whole text that was sent for this debate (the person's words plus any added lines). */
  const questionLine = served !== null ? served.answer.question_line : load?.kind === "RUN" ? load.run.question_line : null;

  // ── The story: while it is missing, being written or its read failed, ask again, backing off (R2TIME-3) ─────────
  const [polledStory, setPolledStory] = useState<Readonly<{ answerId: string; story: AnswerStory | null }> | null>(null);
  // Task 62 (wait-f10): the page gave up waiting for ONE answer version, so a newer version (after a dig) is waited for afresh.
  const versionKey = answerId === null ? null : `${answerId}/${answerVersion}`;
  const [gaveUpFor, setGaveUpFor] = useState<string | null>(null);
  const storyGaveUp = versionKey !== null && gaveUpFor === versionKey;
  /** wait-f10: how many times a short answer came after the page stopped waiting for it (each is one ready moment). */
  const [shortAnswerLate, setShortAnswerLate] = useState(0);
  const story = polledStory !== null && polledStory.answerId === answerId ? polledStory.story : served?.story ?? null;
  const storyFailedRead = story !== null && storyReadFailed(story);
  const storyPending = served !== null && !noStory && !storyGaveUp && (story === null || story.status === "WRITING" || storyFailedRead);
  const storyFailedReadRef = useRef(storyFailedRead);
  useEffect(() => {
    storyFailedReadRef.current = storyFailedRead;
  });
  useEffect(() => {
    if (answerId === null || !storyPending) return;
    let active = true;
    let timer: number | undefined;
    // R2TIME-3: no cap on tries while the story is being written (the server's own window ends WRITING); the page
    // gives up only after the read-failure limit or about 15 minutes, so it never claims to update when it no longer asks.
    const waitStarted = Date.now();
    let delay = STORY_POLL_FIRST_MS;
    // The read the page already holds counts: a failed one is the first of the four in a row (DATA-3).
    let failuresInARow = storyFailedReadRef.current ? 1 : 0;
    const tick = async (): Promise<void> => {
      let next: AnswerStory | null = null;
      let failed = false;
      try {
        next = await loadStory(answerId, undefined, answerVersion);
      } catch {
        failed = true;
      }
      if (!active) return;
      if (!failed) setPolledStory({ answerId, story: next });
      const readFailed = failed || (next !== null && storyReadFailed(next));
      failuresInARow = readFailed ? failuresInARow + 1 : 0;
      if (!readFailed && next !== null && next.status !== "WRITING") return;
      if (failuresInARow >= STORY_READ_FAILURE_LIMIT || Date.now() - waitStarted >= STORY_WAIT_LIMIT_MS) {
        setGaveUpFor(`${answerId}/${answerVersion}`);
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

  // ── Task 62 (wait-f10): after the page stops waiting, the short answer still being written is asked for every 5 minutes ──
  // and once at once when the tab is shown again. A read that answers READY clears the gave-up state (the map takes the story's
  // paths, the answer card's short answer fills its place, and the late moment plays once); UNAVAILABLE, or the page leaving,
  // stops the reads.
  const slowStory = storyGaveUp && story !== null && (story.status === "WRITING" || storyFailedRead);
  useEffect(() => {
    if (answerId === null || !slowStory) return;
    const key = `${answerId}/${answerVersion}`;
    let active = true;
    let busy = false;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      if (busy) return;
      busy = true;
      window.clearTimeout(timer);
      let next: AnswerStory | null = null;
      try {
        next = await loadStory(answerId, undefined, answerVersion);
      } catch {
        next = null;
      }
      busy = false;
      if (!active) return;
      if (next !== null) {
        setPolledStory({ answerId, story: next });
        if (!storyReadFailed(next) && (next.status === "READY" || next.status === "READY_WITH_RESERVATION")) {
          setGaveUpFor((was) => (was === key ? null : was));
          setShortAnswerLate((count) => count + 1);
        }
      }
      timer = window.setTimeout(() => void read(), STORY_SLOW_POLL_MS);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "visible") void read();
    };
    timer = window.setTimeout(() => void read(), STORY_SLOW_POLL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [answerId, answerVersion, slowStory]);

  // The owner's map of a public debate: what its page shows that the answer does not (read below, once the debate is known to be public).
  const [publicRead, setPublicRead] = useState<Readonly<{ runId: string; changes: OwnerPublicChanges }> | null>(null);
  const publicChanges = served !== null && publicRead !== null && publicRead.runId === served.runId ? publicRead.changes : null;
  // The language the debate was argued in goes on the AI text of the thing it was asked for (the run read's, else the story's).
  const debateLanguage = served?.language ?? served?.story?.language ?? null;
  // The server said this debate is hidden or no longer public (`round`: the times it was made public here by then): nothing of its page is
  // shown until a newer read finds it, or it is made public again.
  const [publicGone, setPublicGone] = useState<Readonly<{ runId: string; round: number }> | null>(null);
  // TIME-6/FIT-5: once the page stops waiting, the map says the summary is unavailable, not "still being written".
  // The map as the answer gives it; the page draws and reads `map` below, once its digs' own reads say which AIs wrote them.
  const servedMap = useMemo<V4Map | null>(
    () => (served === null ? null : buildV4Map({ runId: served.runId, answer: served.answer, story, storyGaveUp, publicChanges, language: debateLanguage,
      ...(oneCompany ? { oneCompany: true } : {}) })),
    [served, story, storyGaveUp, publicChanges, debateLanguage, oneCompany]
  );
  // The end game (design 2026-12-22): the thing the person asked for, when the answer is that thing; it then stands in the answer card's
  // place. Null on every other debate, and on a version that carries no structure (its text is the answer card's).
  const endGame = useMemo(() => v4EndGameOf(served?.answer.end_game, debateLanguage ?? undefined, catalog), [served, debateLanguage, catalog]);
  const servedRunId = served?.runId ?? null;
  const servedQuestionLine = served?.answer.question_line ?? null;
  // ── V4 start step, Task 62 (wait-d1, map-d2): a path debate's run read draws the map at once, before the answer ─────────
  // (lib/v4/mapModel.ts buildV4RunMap; null for an R22 run read and for a failed run). The page DRAWS `map ?? runMap`;
  // everything that digs, picks, tours or keeps news reads `map` (the served one), so during the wait none of them exists.
  const runRead = load?.kind === "RUN" ? load.run : null;
  // While it runs: what its own work used so far beside the figure stored at Start (the run read's, or the ask's own answer until the
  // read carries it), taken from the run read above at a calm pace (components/v4/V4LiveShare.tsx); nothing once it ends.
  const liveShare = useLiveShare(runRead, handOff?.expected ?? null);
  const runMap = useMemo<V4Map | null>(() => (runRead === null ? null : buildV4RunMap({ runId, run: runRead })), [runId, runRead]);

  // ── The carry-on line (wait-f16): the part the server says is running (`carry_on_part`, Task 58) ──────────────────────
  // During the run the page's usual run reads carry it. Once the answer is served, while the line shows, the owner's run read
  // is asked again every CARRY_ON_REPORT_POLL_MS; the reads stop when the server names no part, and the line then goes.
  const lastRunCarry = useRef<CarryOnPart | null>(null);
  useEffect(() => {
    if (runRead !== null) lastRunCarry.current = runRead.carry_on_part ?? null;
  });
  const [servedCarry, setServedCarry] = useState<Readonly<{ runId: string; part: CarryOnPart | null }> | null>(null);
  const carryPart: CarryOnPart | null = served === null
    ? runRead?.carry_on_part ?? null
    : servedCarry !== null && servedCarry.runId === served.runId ? servedCarry.part : served.answer.carry_on_part ?? lastRunCarry.current;
  const carryShown = CARRY_ON_BUILT && (servedMap ?? runMap)?.carryOnToReport === true && carryPart !== null;
  useEffect(() => {
    if (servedRunId === null || !carryShown) return;
    let active = true;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      let part: CarryOnPart | null | undefined;
      try {
        part = (await contractClient.readRun(servedRunId)).carry_on_part ?? null;
      } catch {
        // Quiet: the line keeps what it showed, and the run is asked again later.
        part = undefined;
      }
      if (!active) return;
      if (part !== undefined) setServedCarry({ runId: servedRunId, part });
      if (part !== null) timer = window.setTimeout(() => void read(), CARRY_ON_REPORT_POLL_MS);
    };
    timer = window.setTimeout(() => void read(), CARRY_ON_REPORT_POLL_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [servedRunId, carryShown]);

  // A finished debate or dig tells its owner what share of their month it took (the run read's `quota_share_basis_points`,
  // carried for the owner alone), and with the figure stored at Start what its own work took beside what was expected
  // (lib/v4/money.ts runShareLines). Asked once the answer is served, and again while the run is still settling its last charges.
  // The server's read of it, when it handed one over, is in the first paint: the line then never arrives later above the lines under it.
  const [runShare, setRunShare] = useState<Readonly<{ runId: string; read: RunShareRead }> | null>(
    () => (first?.share === undefined ? null : { runId: first.runId, read: first.share }));
  useEffect(() => {
    if (servedRunId === null) return;
    let active = true;
    let timer: number | undefined;
    let reads = 0;
    const read = async (): Promise<void> => {
      reads += 1;
      const share = await readRunShare(servedRunId);
      if (!active) return;
      setRunShare({ runId: servedRunId, read: share });
      if (!share.final && reads < RUN_SHARE_READS_MAX) timer = window.setTimeout(() => void read(), RUN_SHARE_RETRY_MS);
    };
    void read();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [servedRunId]);

  // ── Task 62 (map-f4): a path that fills in between two run reads is said once, politely, per path per visit ──────────
  // (the main answer's arrival is its own ready moment, not this line).
  // Review of Tasks 60-62: each title keeps whether an AI wrote it (a path the person added or rewrote is theirs, Task 61).
  const [filledTitles, setFilledTitles] = useState<readonly Readonly<{ text: string; ai: boolean }>[]>([]);
  const filledSeen = useRef<Set<string>>(new Set());
  const lookingBefore = useRef<ReadonlySet<string> | null>(null);
  useEffect(() => {
    if (runMap === null) {
      lookingBefore.current = null;
      return;
    }
    const looking = new Set(runMap.paths.filter((path) => path.branch?.state === "LOOKING").map((path) => path.id));
    const before = lookingBefore.current;
    lookingBefore.current = looking;
    if (before === null) return;
    const fresh = runMap.paths.filter((path) => before.has(path.id) && !looking.has(path.id) && !filledSeen.current.has(path.id));
    if (fresh.length === 0) return;
    for (const path of fresh) filledSeen.current.add(path.id);
    setFilledTitles(fresh.map((path) => {
      const title = pathTitle(path, catalog, PATH_TITLE_WHOLE);
      return { text: title.text, ai: title.ai };
    }));
  }, [runMap, catalog]);

  // ── The account's question list (Decision A): digs and the back link are found again in it, by text ───────────
  const [index, setIndex] = useState<readonly IndexEntry[]>([]);
  /** The first read of the list succeeded, or failed 3 times in a row: only then may "what changed" take its baseline. */
  const [indexSettled, setIndexSettled] = useState(false);
  const digsLiveRef = useRef(false);
  /** R2DIG-3: set when the first successful read lands after the baseline was taken; its digs are folded in, not news. */
  const foldArmed = useRef(false);
  /** The "while you were here" baseline (declared here: the index loop checks it when its first read lands late). */
  const baseline = useRef<Readonly<Record<string, string>> | null>(null);
  const hasLoad = load !== null;
  const isServed = served !== null;
  const servedNowRef = useRef(isServed);
  const runIdRef = useRef(runId);
  /** R2RULES-8 / R2DIG-6: this debate is itself a dig (its question names an earlier one). */
  const isDigPage = useMemo(
    () => questionLine !== null && parseDigQuestion(questionLine, catalog) !== null,
    [questionLine, catalog]
  );
  const isDigPageRef = useRef(isDigPage);
  useEffect(() => {
    servedNowRef.current = isServed;
    runIdRef.current = runId;
    isDigPageRef.current = isDigPage;
  });
  const indexLoop = useRef<Readonly<{ kick: () => void; read: () => Promise<void> }> | null>(null);
  useEffect(() => {
    if (!hasLoad) return;
    let active = true;
    let busy = false;
    let timer: number | undefined;
    let loadedOk = false;
    let failures = 0;
    let known: readonly IndexEntry[] = [];
    const arm = (ms: number): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void tick(), ms);
    };
    const nextInterval = (): number => (digsLiveRef.current ? INDEX_POLL_BUSY_MS : INDEX_POLL_IDLE_MS);
    const tick = async (): Promise<void> => {
      window.clearTimeout(timer);
      timer = undefined;
      if (busy) return;
      // R2DIG-7: no re-reads while the tab is hidden; coming back to it reads once (the listener below).
      if (loadedOk && document.visibilityState === "hidden") return;
      busy = true;
      try {
        // R2DIG-6: the first read pages until this debate is seen (digs are newer, so they all come first); a dig's own
        // page reads two pages more to reach the debate it came from. Later reads take only the newest rows.
        const fresh = loadedOk
          ? await readQuestionIndex(undefined, { limit: INDEX_REREAD_LIMIT })
          : await readQuestionIndex(undefined, {
            untilRunId: runIdRef.current,
            extraPages: isDigPageRef.current ? INDEX_PARENT_PAGES : 0
          });
        busy = false;
        if (!active) return;
        known = mergeIndex(known, fresh);
        if (!loadedOk) {
          loadedOk = true;
          failures = 0;
          // R2DIG-3: the baseline was already taken without these digs (the first reads failed): fold them in.
          if (baseline.current !== null) foldArmed.current = true;
        }
        setIndex(known);
        setIndexSettled(true);
        // A run page reads once (for the back link) and waits until the answer is served.
        if (servedNowRef.current) arm(nextInterval());
      } catch {
        busy = false;
        if (!active) return;
        if (loadedOk) {
          // Quiet: the digs already found still show; the list is asked again later.
          if (servedNowRef.current) arm(nextInterval());
          return;
        }
        // R2TIME-5: a failed first read is tried again soon; after 3 in a row it stops holding back the baseline,
        // and a served page keeps trying slowly so the digs can still appear (folded in, not as news).
        failures += 1;
        if (failures < INDEX_FIRST_READ_FAILURES) {
          arm(INDEX_FIRST_RETRY_MS);
          return;
        }
        setIndexSettled(true);
        if (servedNowRef.current) arm(INDEX_POLL_IDLE_MS);
      }
    };
    const onVisibility = (): void => {
      if (document.visibilityState !== "visible" || !loadedOk || !servedNowRef.current || busy) return;
      void tick();
    };
    // The answer was served after the page opened: start the regular reads (or retry a first read that never worked).
    indexLoop.current = {
      kick: () => {
        if (busy || timer !== undefined) return;
        if (loadedOk || failures >= INDEX_FIRST_READ_FAILURES) arm(loadedOk ? nextInterval() : 0);
      },
      read: tick
    };
    document.addEventListener("visibilitychange", onVisibility);
    void tick();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      indexLoop.current = null;
    };
  }, [hasLoad]);
  useEffect(() => {
    if (isServed) indexLoop.current?.kick();
  }, [isServed]);

  // ── The dig records (N11): which debates were dug from this one, and the one it was dug from ─────────────────────
  // Read like the question list: at once, again while digs run (or slowly when all are final), once when the tab comes
  // back. A first read that keeps failing settles after 3 tries, and the page goes on with the digs found by text.
  // The server's read of them, when it handed one over, is the page's first: the digs are on the map from the first paint.
  const [digRecords, setDigRecords] = useState<DigLinks | null>(first?.digs?.records ?? null);
  const [recordsSettled, setRecordsSettled] = useState(first?.digs !== undefined);
  const recordsLoop = useRef<Readonly<{ kick: () => void; read: () => Promise<void> }> | null>(null);
  useEffect(() => {
    if (!hasLoad) return;
    let active = true;
    let busy = false;
    let timer: number | undefined;
    let loadedOk = false;
    let failures = 0;
    const arm = (ms: number): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void tick(), ms);
    };
    const nextInterval = (): number => (digsLiveRef.current ? INDEX_POLL_BUSY_MS : INDEX_POLL_IDLE_MS);
    const tick = async (): Promise<void> => {
      window.clearTimeout(timer);
      timer = undefined;
      if (busy) return;
      if (loadedOk && document.visibilityState === "hidden") return;
      busy = true;
      try {
        const next = await readDigRecords(runIdRef.current);
        busy = false;
        if (!active) return;
        if (!loadedOk) {
          loadedOk = true;
          failures = 0;
          // As R2DIG-3 for the list: digs first seen after the baseline was taken are folded in, not news.
          if (baseline.current !== null) foldArmed.current = true;
        }
        setDigRecords(next);
        setRecordsSettled(true);
        if (servedNowRef.current) arm(nextInterval());
      } catch {
        busy = false;
        if (!active) return;
        if (loadedOk) {
          if (servedNowRef.current) arm(nextInterval());
          return;
        }
        failures += 1;
        if (failures < INDEX_FIRST_READ_FAILURES) {
          arm(INDEX_FIRST_RETRY_MS);
          return;
        }
        setRecordsSettled(true);
        if (servedNowRef.current) arm(INDEX_POLL_IDLE_MS);
      }
    };
    const onVisibility = (): void => {
      if (document.visibilityState !== "visible" || !loadedOk || !servedNowRef.current || busy) return;
      void tick();
    };
    recordsLoop.current = {
      kick: () => {
        if (busy || timer !== undefined) return;
        if (loadedOk || failures >= INDEX_FIRST_READ_FAILURES) arm(loadedOk ? nextInterval() : 0);
      },
      read: tick
    };
    document.addEventListener("visibilitychange", onVisibility);
    void tick();
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      recordsLoop.current = null;
    };
  }, [hasLoad]);
  useEffect(() => {
    if (isServed) recordsLoop.current?.kick();
  }, [isServed]);
  /** N11: the record of the dig this debate is (null when it is not one, or when the records could not be read). */
  const recordParent = digRecords?.parent ?? null;

  // ── The dig level (W3-4): how many digs sit above this debate, never how far one debate's argument tree grows ────
  // The answer says it (`Answer.dig.level`); a dig whose answer does not say is still a dig (its question or its record
  // names a parent), so it offers "Dig here too" on every path, and the API refuses one past the deepest level.
  const mapLevel = servedMap?.digLevel ?? null;
  const isDigMap = mapLevel !== null ? mapLevel > 0 : isDigPage || recordParent !== null;
  // A dig that keeps a page of its own (lib/v4/digApart.ts: one made on a public debate, or one whose debate is gone) offers no dig
  // from it: what it found is shown, and digging goes on from the debate it belongs to.
  const [digGoneSeen, setDigGoneSeen] = useState(false);
  const digOff = served?.answer.contribution !== undefined || digGoneSeen;
  const canDig = !digOff && (mapLevel === null || canDigFromLevel(mapLevel));

  // ── What the person chose to dig (W3-4): picks of one path, kept in memory only ─────────────────────────────────
  // The dig boxes and picks this tab keeps over a reload come back (lib/v4/digKept.ts).
  useDigKept(true);
  const [draft, setDraft] = useState<V4DigDraft>(EMPTY_DRAFT);
  const draftRef = useRef(draft);
  const commitDraft = useCallback((next: V4DigDraft): void => {
    draftRef.current = next;
    setDraft(next);
  }, []);
  const ownViewSerial = useRef(0);
  // dig-f23: typed words kept in the page; the ticks kept in the address (ids only); "Clear" with an Undo window; and a
  // question before a link loses typed words (the browser's own one before a reload or a closed tab).
  const typed = useTypedWords();
  // Words typed here and not added yet have no box to go back to once the tab was away for a sign-in: they stand on the page, to be copied,
  // with those that already stood there.
  useSignInTrip(`typed:${runId}`, {
    carry: () => (typed.any() || wordsKept.words.length > 0 ? { for: null, data: [...wordsKept.words, ...typed.all().map((text) => ({ of: "VIEW" as const, text }))] } : null),
    ready: servedMap !== null,
    putBack: (data) => wordsKept.keep(data as readonly DigTypedWords[])
  });
  const addressPicks = useAddressPicks({ map: servedMap, canDig, draft, commit: commitDraft });
  const picksUndo = usePicksUndo({ draft, current: draftRef, commit: commitDraft });
  const { clear: clearPicks, dismiss: dismissPicksUndo } = picksUndo;
  // The person's own public debate: each card ticked under its main question is a dig of its own, so none of the rules for picks that go
  // together in one dig holds there (the most picks and paths of one dig, their path rows). The debate's stage is read further down.
  const [cardsApart, setCardsApart] = useState(false);
  const rootCardsApart = cardsApart && draft.group === null;
  /** The person's own words on the ticked list (a joined path they wrote), which only this page holds. */
  const typedOnCards = useRef<() => readonly string[]>(() => []);
  const leaveGuard = useLeaveLinkGuard(
    () => typed.any() || typedOnCards.current().length > 0 || draftRef.current.picks.some((pick) => pick.kind === "OWN_VIEW" || isEdited(pick))
  );
  // The check's notes for a dig of this debate once public, refused text by text: under each tray pick (by key), and by the dig button for
  // its question; the tray keys of the picks of the dig last sent; and the question's rewrite the person chose, for the next brief.
  const [typedNotes, setTypedNotes] = useState<ReadonlyMap<string, TypedNote>>(new Map());
  const [questionNote, setQuestionNote] = useState<TypedNote | null>(null);
  const [questionOffer, setQuestionOffer] = useState<Readonly<{ text: string; serial: number }> | null>(null);
  const sentPickKeys = useRef<readonly string[]>([]);
  // W3-4 (owner Q14): the room read is for the dig the page would send now, so it says the dig's share of today. Cards that are a dig each:
  // for one of them.
  const picksOfOneDig = rootCardsApart ? Math.min(1, draft.picks.length) : draft.picks.length;
  const ask = useV4Ask({
    catalog, homeCatalog, newDebateCatalog, locale, crisisCountryHint, mode: digMode, readingLevel,
    dig: servedRunId === null || !canDig ? null : { parentRunId: servedRunId, picks: picksOfOneDig },
    // A dig of this debate once it is public, refused for details that could identify a person in the person's one own view: the wording
    // the check offered takes that view's place on the tray (still unsent; the person digs again when they choose).
    onAlternative: (text, dig) => {
      if (!dig) return;
      const views = draftRef.current.picks.filter((pick) => pick.kind === "OWN_VIEW");
      const view = views.length === 1 ? views[0]! : null;
      if (view === null || view.kind !== "OWN_VIEW") return;
      commitDraft({ ...draftRef.current, picks: draftRef.current.picks.map((pick) => pick.key === view.key ? { ...view, text } : pick) });
    },
    // The same refusal, text by text: a note under each pick on the tray the details were found in, and one by the dig button for the
    // dig's question, as on a public page's dig box; no screen on top.
    onTypedTexts: (named) => {
      const notes = new Map<string, TypedNote>();
      let question: TypedNote | null = null;
      for (const one of named) {
        const note: TypedNote = { rewrite: one.rewrite ?? null };
        if (one.ref === "question") question = note;
        const pick = /^pick:(\d+)$/u.exec(one.ref);
        const key = pick === null ? undefined : sentPickKeys.current[Number(pick[1])];
        if (key !== undefined) notes.set(key, note);
      }
      setTypedNotes(notes);
      setQuestionNote(question);
      // Only a view or a suggestion on the tray shows a note under it.
      return question !== null || [...notes.keys()].some((key) => draftRef.current.picks.some((pick) => pick.key === key
        && (pick.kind === "OWN_VIEW" || pick.kind === "SUGGESTION")));
    }
  });
  const planTier = ask.planTier;
  // Owner's screen review (3 Nov): every dig button's quota words, from its own check with the server (dig-f5), read
  // again after each quota moment (dig-f11); lib/v4/useDigQuota.ts.
  const { quota: readQuota, room: digRoomRead } = useDigQuota({
    room: ask.room, parentRunId: servedRunId === null || !canDig ? null : servedRunId, picks: picksOfOneDig,
    mode: digMode, readingLevel, catalog, locale
  });
  // V4 start step, Task 79b (owner answer Q19 of 4 Nov, "a dig's share follows a combine"; journey-f8): on a path debate a dig of
  // picks looks into one path per pick (the server's rule for a dig that sends no paths; Task 79: the dig plan's paths), so the
  // picks' share is the room read's own for that many paths (`digShareLine(room, paths)`): a change of the count moves it at once,
  // without another read, and its grey change shows for SHARE_DELTA_SHOW_MS (V4ShareChange). A wait for a reset keeps its own words;
  // an R22 debate's dig, or a read with no share per path count, keeps today's single share.
  // An open question picked beside other cards is a path as they are; a dig of one open question alone, or of a whole path, sends no
  // picks and argues one path, so its share is the one-path entry.
  // V4 start step, Task 79 (spec §4.4, dig-f35; answer Q19): the count is the dig plan's paths (lib/v4/useDigCards.ts:
  // the ticked cards, as the person linked them), which travels with the draft.
  // Coordinator ruling (7 Nov, the wave-16 review of Task 79): where the start step runs, the server argues EVERY dig of picks as paths,
  // an R22 debate's too (apps/api/src/index.ts digRuns), and its room read then names a share per path count; so the page follows it.
  const digPathsParent = served !== null && (isPathsParent(served.answer) || digRoomRead?.dig_share_by_paths !== undefined);
  // A point's angles, ticked on the page, so the panel's dig button and the phone's pinned bar dig the same thing.
  const pointAngles = usePointAngles({ map: servedMap, planTier: ask.planTier, canDig });
  // What this debate uses of the month is said by its own lines: the live line while it runs (components/v4/V4LiveShare.tsx, from the
  // run read above) and the finished line in the answer card (lib/v4/money.ts runShareLines, below).

  // ── The money rule (owner, 31 Oct): what running work borrowed from tomorrow or next week; map-f9: read again ─────
  // after each quota moment and when the person comes back to the tab (lib/v4/useBorrowed.ts).
  const borrowed = useBorrowed(hasLoad);

  // ── Digs: the ones started in this visit (memory) merged with the recorded ones and the ones found by text ──────
  const [visitLinks, setVisitLinks] = useState<readonly DigLink[]>(() => [...startedThisVisit.values()].map((entry) => entry.link));
  const links = useMemo<readonly DigLink[]>(() => {
    if (servedMap === null || servedRunId === null || servedQuestionLine === null) return [];
    const mine = visitLinks.filter((link) => link.parentRunId === servedRunId);
    const mineById = new Map(mine.map((link) => [link.childRunId, link]));
    // Oldest first (the order they were started). A dig started here keeps its exact link (mode, start time). N11: the
    // records decide which debates are digs of this one; the text finds only digs without a record.
    const found = mergeDigLinks(digRecords, digLinksFor(servedRunId, servedQuestionLine, servedMap, index, catalog), servedMap);
    const foundIds = new Set(found.map((link) => link.childRunId));
    return [
      ...found.map((link) => mineById.get(link.childRunId) ?? link),
      ...mine.filter((link) => !foundIds.has(link.childRunId))
    ];
  }, [servedMap, servedRunId, servedQuestionLine, visitLinks, index, digRecords, catalog]);
  const linkKey = linkKeyOf(links);

  // ── The digs below this map's own (dig-f2, owner's screen review 3 Nov): while one of them works or its change is
  // still climbing up, this map's answer is read again every 15 s (with the rewrites, below), so a change made two or
  // three levels down shows without a reload; once nothing below moves, those reads stop (lib/v4/useDigsBelow.ts).
  // The digs started in this visit on any V4 page are in module memory; `visitLinks` changes whenever one is added here.
  const visitAll = useMemo(() => [...startedThisVisit.values()].map((entry) => entry.link), [visitLinks]);
  const below = useDigsBelow({
    rootRunId: servedRunId, rootAnswer: served?.answer ?? null, direct: links, index, visit: visitAll, catalog, reads: BELOW_READS
  });

  // Each dig as the server read it (lib/v4/firstReads.ts): it shows in its own state from the first paint, never first as "Looking
  // into it" and then as what it is. The dig loop below reads again only the ones that are not final.
  const [statuses, setStatuses] = useState<ReadonlyMap<string, DigStatus>>(() => new Map(
    Object.entries(first?.digs?.views ?? {}).map(([childRunId, view]) => [childRunId, { view, failures: 0, headlessTries: 0 }])));
  /** When the dig loop's reads last answered (the running dig's reduced-motion "Still working · checked 14:09"). */
  const [digsCheckedAt, setDigsCheckedAt] = useState<number | null>(null);
  const statusesRef = useRef(statuses);
  const linksRef = useRef(links);
  useEffect(() => {
    linksRef.current = links;
  });
  const digs = useMemo<readonly DigView[]>(
    // A dig its person took back while it waited is no dig of this map: its place can be dug again.
    () => links.filter((link) => !takenBack(statuses.get(link.childRunId)?.view?.terminalReason)).map((link) => {
      const view = statuses.get(link.childRunId)?.view ?? STAND_IN;
      // W4-6: once done, this map's record of the dig's rewrite (read with the answer) wins over the dig's own copy.
      const onMap = servedMap === null || view.state !== "DONE" ? null : rewriteByDig(servedMap, link.childRunId)?.rewrite ?? null;
      return { link: digLinkOnMap(link, servedMap, view.state), ...view, ...(onMap === null ? {} : { rewrite: onMap }) };
    }),
    [links, statuses, servedMap]
  );
  // What each read dig says of its companies, on the map: a dig one company's AIs wrote never makes this page call its path
  // confirmed, whoever wrote the debate. As text, so the map is a new one only when that changes, not at every read of a dig.
  const digCompanies = JSON.stringify(digCompaniesOf(digs));
  const map = useMemo<V4Map | null>(
    () => (servedMap === null ? null : withDigCompanies(servedMap, JSON.parse(digCompanies) as readonly DigCompanies[])), [servedMap, digCompanies]);
  const drawn: V4Map | null = map ?? runMap;
  useEffect(() => {
    // dig-f2: a dig below this map's own that still works counts too (the question list is then read every 20 s).
    digsLiveRef.current = links.some((link) => !isFinal(statuses.get(link.childRunId))) || below.busy;
  }, [links, statuses, below.busy]);
  // wait-f22 / map-f9: the answer arriving, a dig starting and a dig finishing are quota moments: the figures read again.
  const digsSettled = indexSettled && recordsSettled && links.every((link) => isSettled(statuses.get(link.childRunId)));
  useQuotaMoments({ running: load?.kind === "RUN" && served === null, served: served !== null, digs, settled: digsSettled });
  // A dig of this map changing state (started, finished, failed), or the digs below it starting or stopping work: this map's
  // calls and totals are read again (lib/v4/runCalls.ts), so the totals line and each path's count follow without a reload.
  const callsSettledKey = `${digs.map((dig) => `${dig.link.childRunId}:${dig.state}`).join(",")}|${String(below.below.length)}:${below.busy ? "moving" : "still"}`;
  useRunCallsFollow(servedRunId, callsSettledKey);
  // A dig finishing (here or below), or its change reaching the main answer (a newer version in the answer the page reads again), can end
  // the debate being one company's (a dig of several companies served: its notes drop), so the debate's fact is read again at those
  // moments, once the page knows its digs' states. In a debate of one company also once its story landed: an AI of another company that came
  // back late may have checked that alone.
  const doneKey = `${digs.filter((dig) => dig.state === "DONE").map((dig) => dig.link.childRunId).join(",")}|${below.busy ? "moving" : "still"}`
    + `|${String(served?.answer.main_answer?.current?.version ?? 0)}${servedLoad?.oneCompany === true && !storyPending ? "|told" : ""}`;
  useOneCompanyFollow(servedRunId, digsSettled ? doneKey : null,
    useCallback((runId: string, value: boolean, checked?: OtherCompanyChecked) => setFollowedOneCompany({ runId, oneCompany: value, otherChecked: checked }), []));

  // One loop per debate, one round of reads in flight; a new link "kicks" it instead of starting a second loop.
  const digLoop = useRef<Readonly<{ kick: () => void; seenKey: () => string }> | null>(null);
  useEffect(() => {
    if (servedRunId === null) return;
    let active = true;
    let busy = false;
    let again = false;
    let timer: number | undefined;
    let seenKey = "";
    const tick = async (): Promise<void> => {
      window.clearTimeout(timer);
      timer = undefined;
      if (busy) {
        again = true;
        return;
      }
      busy = true;
      const current = linksRef.current;
      seenKey = linkKeyOf(current);
      const due = current.filter((link) => !isFinal(statusesRef.current.get(link.childRunId)));
      const results = await Promise.all(due.map(async (link) => {
        try {
          return { childRunId: link.childRunId, view: await loadDigView(link) };
        } catch {
          return { childRunId: link.childRunId, view: null };
        }
      }));
      busy = false;
      if (!active) return;
      const next = new Map(statusesRef.current);
      for (const result of results) {
        const before = next.get(result.childRunId) ?? NO_STATUS;
        if (result.view === null) {
          // TIME-1: a failed read keeps what was shown (or the stand-in), never drops the dig.
          next.set(result.childRunId, { ...before, failures: before.failures + 1 });
          continue;
        }
        const { link: _read, ...view } = result.view;
        const headless = view.state === "DONE" && view.headline === null;
        next.set(result.childRunId, {
          view,
          failures: 0,
          headlessTries: headless ? before.headlessTries + 1 : before.headlessTries
        });
      }
      statusesRef.current = next;
      setStatuses(next);
      setDigsCheckedAt(Date.now());
      if (again) {
        again = false;
        void tick();
        return;
      }
      if (linksRef.current.some((link) => !isFinal(next.get(link.childRunId)))) {
        timer = window.setTimeout(() => void tick(), DIG_POLL_MS);
      }
    };
    digLoop.current = { kick: () => void tick(), seenKey: () => seenKey };
    void tick();
    return () => {
      active = false;
      window.clearTimeout(timer);
      digLoop.current = null;
    };
  }, [servedRunId]);
  useEffect(() => {
    const loop = digLoop.current;
    if (loop !== null && loop.seenKey() !== linkKey) loop.kick();
  }, [linkKey]);
  // V4 start step, Task 57i (lib/v4/useFailedDigs.ts): a failed dig continued in place shows as running at once (the API re-opened it with
  // its answer) and the dig loop follows it again; one the API would not continue is read once more.
  const rereadDig = useCallback((childRunId: string, running: boolean): void => {
    const link = linksRef.current.find((known) => known.childRunId === childRunId);
    if (link === undefined) return;
    const put = (view: Omit<DigView, "link">): void => {
      const next = new Map(statusesRef.current);
      next.set(childRunId, { view, failures: 0, headlessTries: 0 });
      statusesRef.current = next;
      setStatuses(next);
    };
    if (running) {
      put(STAND_IN);
      digLoop.current?.kick();
      return;
    }
    loadDigView(link).then(({ link: _read, ...view }) => put(view), () => undefined);
  }, []);

  /** A dig taken back on this map in this visit: said in the panel, which no longer holds it, until something else is opened. */
  const [digTakenBackAt, setDigTakenBackAt] = useState<V4Selection | null>(null);
  const onDigCancelOutcome = useCallback((childRunId: string, outcome: CancelWaitingOutcome): void => {
    if (outcome.kind === "CANCELLED") setDigTakenBackAt(`dig:${childRunId}`);
    rereadDig(childRunId, false);
  }, [rereadDig]);

  // ── Rewrites (W4-6): read the answer again while a path is being rewritten, or a dig's rewrite is not on it yet ────
  // One read in flight; a finished rewrite a dig reports first is fetched at once, a path still being rewritten every 15 s.
  const behind = map !== null && statuses.size > 0 && links.some((link) => {
    const view = statuses.get(link.childRunId)?.view ?? null;
    const own = view?.state === "DONE" ? view.rewrite ?? null : null;
    if (own === null || own.state === "WRITING") return false;
    const onMap = rewriteByDig(map, link.childRunId)?.rewrite ?? null;
    return onMap === null || onMap.rewrite_id !== own.rewrite_id || onMap.state !== own.state;
  });
  // dig-f1 (V4 screen review, 3 Nov 2026): and while a change is being written into the main answer, so it shows without a reload.
  // dig-f2: and while a dig further down still works or climbs (its change reaches this map's paths without a reload).
  const writingBehind = map !== null && (behind || rewriteWaiting(map) || mainAnswerWriting(served?.answer) || below.busy);
  // On a dig's own page the AI's suggestions for its paths can land after its finished rewrite: read again until they are in, and
  // never past the time they can take (checked on every read, so a read that brings nothing new cannot keep it going).
  const suggestionsUntil = map === null ? null : digSuggestionsWatchUntil(served?.answer);
  const rewriteBehind = writingBehind || (suggestionsUntil !== null && Date.now() < suggestionsUntil);
  const writingBehindRef = useRef(writingBehind);
  const suggestionsUntilRef = useRef(suggestionsUntil);
  useEffect(() => {
    writingBehindRef.current = writingBehind;
    suggestionsUntilRef.current = suggestionsUntil;
  });
  useEffect(() => {
    if (servedRunId === null || !rewriteBehind) return;
    let active = true;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      const next = await loadAnswer(servedRunId);
      if (!active) return;
      if (next !== null) setFreshAnswer(next);
      const until = suggestionsUntilRef.current;
      if (writingBehindRef.current || (until !== null && Date.now() < until)) timer = window.setTimeout(() => void read(), REWRITE_POLL_MS);
    };
    timer = window.setTimeout(() => void read(), behind ? 0 : REWRITE_POLL_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [servedRunId, rewriteBehind, behind]);

  // ── "Add to researched" (W4-4): the presses the answer does not say yet, kept here only; the answer read again until each has its outcome ────
  const [researchedPresses, setResearchedPresses] = useState<ReadonlyMap<string, V4ResearchedPress>>(new Map());
  const pressResearched = useCallback((pathId: string, pageRef: string) => {
    if (servedRunId === null) return;
    const press = (state: V4ResearchedPress): void => setResearchedPresses((before) => new Map(before).set(pageRef, state));
    press("ADDING");
    void addToResearched(servedRunId, pathId, pageRef).then(press);
  }, [servedRunId]);
  const researchedPending = served !== null && (researchedWaiting(served.answer)
    || (served.answer.web?.paths ?? []).some((path) => path.other_pages.some((page) => page.researched === undefined && researchedPresses.get(page.page_ref) === "READING")));
  useEffect(() => {
    if (servedRunId === null || !researchedPending) return;
    let active = true;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      const next = await loadAnswer(servedRunId);
      if (!active) return;
      if (next !== null) setFreshAnswer(next);
      timer = window.setTimeout(() => void read(), RESEARCHED_POLL_MS);
    };
    timer = window.setTimeout(() => void read(), RESEARCHED_POLL_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [servedRunId, researchedPending]);

  // ── A dig on a public debate (decision 13): the answer read again while the AI check on it runs, until it says how the check went ────
  // A delayed one (a failure on our side, tried again by the runner) is read again too, less often, until its result is there.
  const contributionState = served?.answer.contribution?.state;
  const contributionChecking = contributionState === "CHECKING" || contributionState === "DELAYED";
  const contributionPollMs = contributionState === "DELAYED" ? DELAYED_CONTRIBUTION_POLL_MS : REWRITE_POLL_MS;
  useEffect(() => {
    if (servedRunId === null || !contributionChecking) return;
    let active = true;
    let timer: number | undefined;
    const read = async (): Promise<void> => {
      const next = await loadAnswer(servedRunId);
      if (!active) return;
      if (next !== null) setFreshAnswer(next);
      timer = window.setTimeout(() => void read(), contributionPollMs);
    };
    timer = window.setTimeout(() => void read(), contributionPollMs);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [servedRunId, contributionChecking, contributionPollMs]);

  // ── Where a dig sits (W4-6): the debates above it, read once, up to the main question ────────────────────────────
  const servedDig = served?.answer.dig ?? null;
  const trailKey = servedDig === null ? null : `${servedDig.parent_run_id}|${servedDig.position_ref ?? ""}`;
  const servedDigRef = useRef(servedDig);
  useEffect(() => {
    servedDigRef.current = servedDig;
  });
  const [trail, setTrail] = useState<DigTrail | null>(null);
  useEffect(() => {
    const dig = servedDigRef.current;
    if (trailKey === null || dig === null) return;
    let active = true;
    void loadDigTrail(dig).then((next) => {
      if (active) setTrail(next);
    });
    return () => {
      active = false;
    };
  }, [trailKey]);

  // The public state of the debate this map belongs to (the top one, under a dig), for the globe line under the question and "This will
  // be public." where the person types; read while the debate still runs too, so a question about to go public says so from the start.
  // Not on a dig made from someone else's public page (its own note says what became of it), nor on a running dig (a dig is never public).
  const stageRunId = served !== null
    ? (served.answer.contribution !== undefined ? null : isDigMap ? (trail?.complete === true ? trail.steps[0]?.runId ?? null : null) : servedRunId)
    : runRead !== null && !isDigPage && recordParent === null ? runId : null;
  // A debate just made public here: its new state is the publish's own answer until the visibility read says it too (read again at once).
  const [madePublic, setMadePublic] = useState<Readonly<{ runId: string; publicRef: string; round: number; because: MadePublicBecause }> | null>(null);
  // A debate the end-of-debate check removed while "Make public" was pressed: the page shows the removal notice (once, as the Terms
  // promise; NOTICE) or, when there is no notice to take, the plain line (PLAIN), and no longer the debate.
  const [removedByCheck, setRemovedByCheck] = useState<"NOTICE" | "PLAIN" | null>(null);
  // A private debate the owner deleted here: none of it is drawn again, and the page replaces itself with the person's list, so neither
  // memory nor Back brings the deleted debate back on screen.
  const [deletedHere, setDeletedHere] = useState<DeletedNews | null>(null);
  // A deletion the site keeps and is finishing: this page shows how far it is in place of the debate, from the press on.
  const [deleting, setDeleting] = useState<Readonly<{ runId: string; state: DeletionState; dig: boolean }> | null>(null);
  // By the debate's own id: this address may be its answer's.
  const deletedRunId = servedRunId ?? runId;
  const onDeletedHere = useCallback((news: DeletedNews): void => {
    if (news === "PENDING") setDeleting({ runId: deletedRunId, state: "MARKING", dig: false });
    else setDeletedHere(news);
  }, [deletedRunId]);
  // Words kept from a debate deleted elsewhere are on this page to be copied, so it does not leave with them by itself.
  const holdsWords = deleting === null && wordsKept.words.length > 0;
  const onDeletionDone = useCallback((): void => { if (!holdsWords) setDeletedHere(deleting?.dig === true ? "DIG_DONE" : "DONE"); }, [deleting?.dig, holdsWords]);
  // The server has no such debate: it may be one the person asked to delete (this address opened again, or a tab beside the one the press
  // was made in), which the page then says instead of "not found". Null: not asked, or not answered yet.
  const [notFoundBecause, setNotFoundBecause] = useState<Readonly<{ id: string; state: DeletionState | "NONE" }> | null>(null);
  useEffect(() => {
    if (loadProblem !== "NOT_FOUND" || deletedHere !== null || deleting !== null) return;
    let active = true;
    void readDeletionState(contractClient, runId).then((state) => {
      if (active) setNotFoundBecause({ id: runId, state: state === "UNREAD" || state === "SIGNED_OUT" ? "NONE" : state });
    });
    return () => { active = false; };
  }, [loadProblem, runId, deletedHere, deleting]);
  const askedToDelete = loadProblem === "NOT_FOUND" && notFoundBecause?.id === runId ? notFoundBecause.state : null;
  // Until then the page is an outline, so words kept as the debate went from it are drawn only now: the person is taken to them.
  useEffect(() => {
    if (askedToDelete !== null) document.querySelector("[data-words-kept]")?.scrollIntoView?.({ block: "nearest" });
  }, [askedToDelete]);
  // The page leaves by itself, so a recovery-codes card owed from a sign-in made during the delete is shown first (lib/codesCardLater.ts).
  useEffect(() => (deletedHere === null ? undefined : afterCodesCard(() => leavePage(allMapsDeletedHref(deletedHere)))), [deletedHere, leavePage]);
  // A dig refused because this map of a public debate is out of date reads what it shows of that debate again (`readMapAgain` below).
  const [publicRound, setPublicRound] = useState(0);
  const [stageRound, setStageRound] = useState(0);
  const stageAsked = usePublicStage(stageRunId, `${String(answerVersion)}/${String(madePublic?.round ?? 0)}/${String(stageRound)}`);
  // Until the page's own visibility read answers, the server's read of the same debate stands in for it (lib/v4/firstReads.ts), so the
  // owner's lines under the answer are in the first paint and nothing under them moves when the read comes.
  const stageRead = stageAsked !== undefined || first?.visibility === undefined || first.runId !== stageRunId ? stageAsked : publicStageOf(first.visibility);
  const publicStage = stageRead?.kind !== "PUBLIC" && madePublic !== null && madePublic.runId === stageRunId
    ? { kind: "PUBLIC" as const, publicRef: madePublic.publicRef }
    : stageRead ?? null;
  useEffect(() => {
    setCardsApart(publicStage?.kind === "PUBLIC" && !isDigMap);
  }, [publicStage?.kind, isDigMap]);
  /** The visibility read has not answered yet: nothing is drawn as private or public until it has. */
  const stagePending = stageRunId !== null && stageRead === undefined;
  // A public debate's own map draws the same head as its public page: that page's byline, upvote count and "Report a problem" (a dig's map
  // names the debate above it, so it keeps its own line).
  // Once the stage itself says it is not public, the stage decides again: a debate that comes back is read and shown.
  useEffect(() => {
    if (!stagePending && publicStage?.kind !== "PUBLIC") setPublicGone(null);
  }, [stagePending, publicStage?.kind]);
  const publicHidden = publicGone !== null && publicGone.runId === servedRunId && publicGone.round === (madePublic?.round ?? 0);
  const publicRef = publicStage?.kind === "PUBLIC" && !isDigMap && !publicHidden ? publicStage.publicRef : null;
  // The head's read hears that the debate is hidden or no longer public: what its page added leaves the map, as after the map's own read.
  const readMapAgainRef = useRef<ReadPageAgain | null>(null);
  const publicCopy = usePublicCopy(publicRef, undefined, publicRound, (failure) => {
    const gone = goneChangeOf(failure);
    if (gone !== null) void readMapAgainRef.current?.(gone, null);
  });
  // The author's own map of their public debate (not a dig's map, not a dig made on someone else's page): while the website offers private
  // copies, the offer is read once; offered, the dig block shows the box "Keep this dig private".
  const authorPublicMap = publicRef !== null && served !== null && served.answer.contribution === undefined;
  // The author's page of their public debate holds a private dig of theirs: the server keeps every dig from it private, so nothing here says
  // "public", the box has nothing to choose, and each dig says that it stays private (`stays_private`). The answer says it on the debate's own
  // page; the map of such a private dig says nothing, but a dig of a public debate that is no contribution to its page is one.
  const digsStayPrivate = served !== null && (served.answer.holds_private_dig === true
    || (isDigMap && publicStage?.kind === "PUBLIC" && served.answer.contribution === undefined));
  // While the public page is hidden or not there, the server keeps every dig from here private too, and the answer names no private dig. Each dig
  // then asks to stay private as well: this page is not told when the public one is shown again, and no dig goes public from it unsaid.
  const digsKeptOffPage = digsStayPrivate || publicHidden;
  const digsStayPrivateNote = useMemo(() => (!digsStayPrivate ? undefined
    : { holdsPrivateDig: served?.answer.holds_private_dig === true,
      publicHref: publicStage?.kind === "PUBLIC" && !publicHidden ? publicPageHref(publicStage.publicRef) : null }), [digsStayPrivate, served, publicStage, publicHidden]);
  // The answer names that private dig only once the debate is public: a debate that goes public while its page is open is read again.
  const wasPublic = useRef<Readonly<{ runId: string; isPublic: boolean }> | null>(null);
  useEffect(() => {
    if (servedRunId === null || stagePending) return;
    const [before, isPublic] = [wasPublic.current, publicStage?.kind === "PUBLIC"];
    wasPublic.current = { runId: servedRunId, isPublic };
    if (!isPublic || before?.runId !== servedRunId || before.isPublic) return;
    void loadAnswer(servedRunId).then((next) => {
      if (next !== null) setFreshAnswer(next);
    });
  }, [servedRunId, stagePending, publicStage?.kind]);
  const copyOffer = usePrivateCopyOfferRead(privateCopyOn && authorPublicMap && !digsStayPrivate, true);
  // Not before the page knows whether this is a dig's map: an answer that does not say its dig level waits for the dig records' read.
  const digMapKnown = mapLevel !== null || isDigPage || recordsSettled;
  const keepPrivateOffered = authorPublicMap && !digsStayPrivate && digMapKnown && copyOffer?.kind === "ANSWERED" && copyOffer.offered;
  // The one tick of the box "Keep this dig private", for one dig (its place and, for picks, exactly those picks); every box for that dig shows
  // it, every press reads it. A different set of picks under the same place (a "+ N more" item, a pick added after the tick) is another dig,
  // but for the ticked cards that are each a dig of their own: one tick keeps them all (tickKeyOf).
  const [privateTick, setPrivateTick] = useState<string | null>(null);
  const privateTickRef = useRef(privateTick);
  privateTickRef.current = privateTick;
  const keepPrivateOfferedRef = useRef(keepPrivateOffered);
  keepPrivateOfferedRef.current = keepPrivateOffered;
  // Which digs a box shows now (by key, with how many boxes show each). Once no box shows the dig a tick was made for (a pick added or
  // removed, a point's angles changed, the box gone), the tick is dropped, so it never comes back by itself when that dig shows again.
  // Checked once every box of the render has said what it shows (a box moving to another place in the same render keeps the tick).
  const tickHolds = useRef(new Map<string, number>());
  const holdTickKey = useCallback((key: string): (() => void) => {
    tickHolds.current.set(key, (tickHolds.current.get(key) ?? 0) + 1);
    return () => {
      const left = (tickHolds.current.get(key) ?? 1) - 1;
      if (left > 0) {
        tickHolds.current.set(key, left);
        return;
      }
      tickHolds.current.delete(key);
      queueMicrotask(() => {
        if (!tickHolds.current.has(key) && privateTickRef.current === key) setPrivateTick(null);
      });
    };
  }, []);
  const keepPrivateBox = useMemo(() => (!keepPrivateOffered ? undefined : {
    tickedFor: (target: DigTarget) => privateTick === tickKeyOf(target, draft, cardsApart),
    onTick: (target: DigTarget, on: boolean) => setPrivateTick(on ? tickKeyOf(target, draft, cardsApart) : null),
    keyOf: (target: DigTarget) => tickKeyOf(target, draft, cardsApart),
    hold: holdTickKey
  }), [keepPrivateOffered, privateTick, holdTickKey, draft, cardsApart]);
  /** The box beside a button that digs `target` (the tray, the phone's bar): the page's tick for that very dig. */
  const keepPrivateFor = (target: DigTarget): KeepPrivateTick | undefined => (keepPrivateBox === undefined ? undefined : {
    checked: keepPrivateBox.tickedFor(target), onChange: (on: boolean) => keepPrivateBox.onTick(target, on), several: digsOf(target) !== null,
    hold: { key: keepPrivateBox.keyOf(target), on: holdTickKey }
  });
  // The views typed at an added path that goes from the map go with it, written or picked: they are kept to be copied.
  const showPublicRead = (next: Readonly<{ runId: string; changes: OwnerPublicChanges }> | null): void => {
    const stays = new Set(next?.changes.added_paths.map((path) => path.position_ref));
    const left = (publicChanges?.added_paths ?? []).map((path) => path.position_ref).filter((ref) => !stays.has(ref));
    const picked = draftRef.current.picks.filter((pick) => pick.kind === "OWN_VIEW" && left.includes(pick.group));
    wordsKept.keep([...picked.map((pick) => (pick.kind === "OWN_VIEW" ? pick.text : "")), ...left.map((ref) => typed.get(`own:${ref}`) ?? "")]
      .filter((text) => text.trim() !== "").map((text) => ({ of: "VIEW" as const, text })));
    for (const ref of left) typed.set(`own:${ref}`, null);
    if (picked.length > 0) commitDraft(picked.reduce((draftLeft, pick) => removePick(draftLeft, pick.key), draftRef.current));
    setPublicRead(next);
  };
  const { readAgain: readMapAgain, readTimed } = useReadOwnMapAgain({
    runId: servedRunId,
    shown: publicHidden ? null : publicChanges,
    draw: (runId, changes, timed) => {
      setPublicGone(null);
      showPublicRead({ runId, changes });
      // The timed read runs beside the head's own read of the page.
      if (!timed) setPublicRound((round) => round + 1);
    },
    drawGone: (runId) => {
      // A debate this map does not show as public has nothing of a page on it, and may still be made public.
      if (publicRef !== null) setPublicGone({ runId, round: madePublic?.round ?? 0 });
      showPublicRead(null);
    },
    wordsLost: wordsKept.keep,
    readDigs: () => Promise.all([indexLoop.current?.read(), recordsLoop.current?.read()]),
    // Asked once first: a read that fails keeps what the map says of the debate's stage.
    readStage: async (runId) => {
      await contractClient.readRunVisibility(runId);
      setStageRound((round) => round + 1);
    }
  });
  useEffect(() => { readMapAgainRef.current = readMapAgain; });
  // What happens to this debate elsewhere (another tab, another device, a dig that lands) shows by itself.
  const { showNow } = useOwnDebateNews({
    runId: loadProblem === "NOT_FOUND" || deletedHere !== null || deleting !== null || removedByCheck !== null ? null : runId,
    answer: served?.answer ?? null,
    draw: setFreshAnswer,
    // A debate that runs is watched by the reads above; one that had stopped may have been continued elsewhere.
    readRun: () => { if (load === null || runRead?.state === "FAILED") setLoadAttempt((count) => count + 1); },
    readDigs: () => {
      digLoop.current?.kick();
      return Promise.all([indexLoop.current?.read(), recordsLoop.current?.read()]);
    },
    readStage: () => setStageRound((round) => round + 1),
    publicChanges,
    readPublic: publicRef === null ? null : readMapAgain,
    gone: () => setLoadProblem("NOT_FOUND"),
    typed: () => [...new Set([...typed.all(), ...draftRef.current.picks.flatMap((pick) => (pick.kind === "OWN_VIEW" || (pick.kind === "SUGGESTION" && isEdited(pick)) ? [pick.text] : []))])],
    wordsLost: wordsKept.keep
  }, startedServed !== null);
  // None of a debate that is not there any more stays, wherever the page learned it.
  if (loadProblem === "NOT_FOUND" && load !== null && deletedHere === null) setLoad(null);
  const fieldWrittenIn = useFieldWrittenIn();
  // The person's own report hid the debate: what its page added leaves the map as after such a refusal, and the answer is said here.
  const [reportHid, setReportHid] = useState<string | null>(null);
  const onReportHidIt = useCallback((): void => {
    setReportHid(servedRunId);
    void readMapAgain({ cause: "PUBLIC_DIG_UNDER_REVIEW" }, null);
  }, [readMapAgain, servedRunId]);
  // Only a public debate's own first map reads what its page added (a dig's map, and a dig made on someone else's page, read nothing), again
  // whenever the answer or its main answer changes (a path a dig adds rewrites the main answer), or a dig taken back lets its cards go.
  useOwnerPublicChanges(publicStage?.kind === "PUBLIC" && !publicHidden && !isDigMap && served !== null && served.answer.contribution === undefined ? servedRunId : null,
    `${String(answerVersion)}/${String(served?.answer.main_answer?.current?.version ?? 0)}/${String(links.length - digs.length)}`, readTimed);
  // Where the person types something that may go public (lib/v4/publicNotes.ts): the debate's own state decides, never the
  // person's plan today (the wave-2 review, 4 Nov: a Free person's private debate never says it will be public).
  const publicNotes = typedPublicNotes({
    stage: publicStage,
    ranOnFree: map?.webNote === "FREE",
    ownDebate: served !== null && served.answer.contribution === undefined,
    digsStayPrivate: digsKeptOffPage,
    catalog
  });
  const publicLine = publicNotes.ownView;

  // ── The report (R22 W5-1): its one button under the answer, and its ready moment (journey-f17) ──────────────────────────
  // V4 screen review (3 Nov 2026), report-d1 / report-d2 / report-f15: the report is asked for and waited for on the map,
  // the first question's report on a dig's map too (components/v4/useMapReport.tsx).
  const isDig = servedDig !== null;
  const reportReady = useRef<() => void>(() => undefined);
  const barJobRef = useRef<HTMLElement | null>(null);
  // Task 76j (the owner's 5 Nov answers; the review session's wiring list, items 6 and 7): question 18 A, the phone's bottom
  // bar says when it shows "Write my report" (V4BottomStack's onReportShown), so the top bar's own steps aside; question 23 A,
  // the wait line names the one dig the report waits for: report-f7's rule over this map's digs as READ (never the stand-in
  // of a dig not read yet), the same digs the report page waits on; never on a dig's own map.
  const [bottomShowsReport, setBottomShowsReport] = useState(false);
  const waitingDigQuestion = isDig ? null
    : waitingDigQuestionOf(links.map((link) => ({ link, view: statuses.get(link.childRunId)?.view })));
  // Task 76l (the review session's wiring list, item 21): a report version this visit saw being written is done, so the answer
  // is read again once and the map's count of changes names that version. A rewrite that finished after the version began but
  // before it was written then brings "Your report is older than the map" back (the owner's fourth round, 6 Nov).
  const readAnswerAfterReport = (): void => {
    if (servedRunId === null) return;
    void loadAnswer(servedRunId).then((next) => {
      if (next !== null) setFreshAnswer(next);
    });
  };
  const report = useMapReport({
    runId, servedRunId, isDig, answer: served?.answer,
    free: map?.webNote === "FREE" || planTier === "free",
    // Task 76l (owner, 5 Nov: no level is ever taken from the address on V4 pages): the links into the report carry none; the
    // report page reads the debate's own level from its loader.
    digsKey: linkKey, level: null, barJobRef, catalog, locale,
    firstRead: first?.investigation ?? null,
    onReady: () => {
      reportReady.current();
      readAnswerAfterReport();
    },
    waitingDigQuestion, waitingDigLanguage: served?.language ?? served?.story?.language ?? null, bottomShowsReport,
    // V4 start step, Task 56c (public-f25, owner answer Q20 B): a further report on a public debate waits for the reset, and its
    // buttons say when (the dig buttons' room read, read again after each quota moment).
    room: digRoomRead, isPublic: publicStage?.kind === "PUBLIC",
    // The report button's three states: whether the report is older than the debate.
    changedSince: map?.changedSince ?? null, publicReportOlder: map?.publicReportOlder === true
  });

  // ── Selection ───────────────────────────────────────────────────────────────────────────────────────────────────
  // W4-6: a link back from a dig names the path it dug (`?path=`); the panel opens there (a path gone: the question).
  // journey-d4 A / map-f24: the open question lives in the address (`?path=`, `?open=`, `?dig=`), so opening one adds one
  // step to the history, Back and Forward open the one before or after, and a reload or a shared link opens it again.
  // The phone's Map sheet leaves no step behind, and Back with it open closes it (lib/v4/useQuestionAddress.ts).
  const address = useQuestionAddress({
    initial: initialSelection !== undefined ? initialSelection ?? "root" : initialPath === null ? "root" : `path:${initialPath}`,
    picks: addressPicks,
    onTraverse: (selection) => {
      setOpened((previous) => (previous.has(selection) ? previous : new Set([...previous, selection])));
      if (layout === "phone") setFocusRequest((count) => count + 1);
    }
  });
  const { selected, openQuestion, openSheet, closeSheet } = address;
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set(["root", selected]));
  const [focusRequest, setFocusRequest] = useState(0);
  const [scrollRequest, setScrollRequest] = useState(0);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  // 12-map.js MapRunning: the stage the running map's threads fill (RunThreads).
  const stageRef = useRef<HTMLDivElement | null>(null);
  const panelColRef = useRef<HTMLElement | null>(null);
  // Task 62 (map-f4, "Kept where you were"): the selection lives above both maps and survives the switch from the run map to
  // the served one (the same `path:b<n>` ids). A part that left the map opens the part right above it (the path of the last
  // selection that opened, else the question), and one line says so until the next selection. Nothing moves focus or scrolls.
  const lastPathRef = useRef<string | null>(null);
  const lastOpenedRef = useRef<V4Selection | null>(null);
  const near = drawn === null ? null : resolveSelectionNear(drawn, digs, selected, lastPathRef.current);
  const shownSelection: V4Selection = near === null ? "root" : selectionIdOf(near.resolved);
  // Another place shown: the box is unticked (a tick is for the place it was ticked on, never carried to another). The ticked cards' own
  // stays while a box beside them shows it: their digs would otherwise go public because the person opened a path to read it.
  useEffect(() => {
    setPrivateTick((ticked) => (ticked === CARDS_TICK ? ticked : null));
  }, [shownSelection]);
  const movedShown = near !== null && near.moved && lastOpenedRef.current === selected;
  useEffect(() => {
    if (near === null || near.moved) return;
    lastPathRef.current = pathIdOf(near.resolved);
    lastOpenedRef.current = selected;
  });
  // dig-d1 B (owner's screen review, 3 Nov): the open dig's steps and checked findings while it works (lib/v4/useDigProgress.ts).
  const openDig = useMemo(() => {
    if (map === null) return null;
    const resolved = resolveSelection(map, digs, selected);
    return resolved.kind === "dig" ? resolved.dig : null;
  }, [map, digs, selected]);
  const openDigLive = useDigProgress(openDig, loadDigProgress);
  const sheetOpen = layout === "phone" && address.sheetOpen;

  const select = useCallback((selection: V4Selection, viaKeyboard: boolean, keepFocus = false): void => {
    // Phone: tapping a row of the outline opens it in the panel, so the sheet closes (openQuestion closes it).
    openQuestion(selection);
    setOpened((previous) => (previous.has(selection) ? previous : new Set([...previous, selection])));
    // UI-5: on the phone the new question always opens at its heading (focus scrolls it into view).
    // Keyboard audit round 4 (B1): the changes tour keeps focus on its own Next and Done on every layout (V4TourBar), so its
    // steps ask for no heading focus, the phone's included. On the phone the heading is still brought into view, as focus did.
    if (!keepFocus && (viaKeyboard || layout === "phone")) setFocusRequest((count) => count + 1);
    else if (keepFocus && layout === "phone") setScrollRequest((count) => count + 1);
  }, [layout, openQuestion]);

  useEffect(() => {
    // Keyboard audit 2026-11-12 (V4B-F5): during the run "Your question" takes the panel away, so focus goes to the
    // question's card on the map instead.
    if (focusRequest > 0) (headingRef.current ?? firstCardHeading())?.focus();
  }, [focusRequest]);
  useEffect(() => {
    if (scrollRequest > 0) headingRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [scrollRequest]);
  // The card a person presses on the map stays under the pointer. Opening a path deals the map's cards again (the opened path shows
  // all of its own, the others fold theirs behind "+N more": the card limit, V4MapTree planGroups), so the groups above the pressed
  // card grow or shrink by hundreds of pixels in that one frame, and the card used to leave the pointer, often the screen. Its place
  // in the window is noted as the press begins and, once the new map is laid out and before it is painted, the window is moved by as
  // much as the card moved, so it is drawn where it was pressed.
  const pressedRow = useRef<Readonly<{ row: HTMLElement; top: number }> | null>(null);
  const notePressedRow = useCallback((event: ReactMouseEvent<HTMLElement>): void => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-row]") : null;
    if (row === null) {
      pressedRow.current = null;
      return;
    }
    const noted = { row, top: row.getBoundingClientRect().top };
    pressedRow.current = noted;
    // A press that opens nothing new draws nothing: its note goes when the press is over, so no later change is taken for it.
    window.setTimeout(() => {
      if (pressedRow.current === noted) pressedRow.current = null;
    }, 0);
  }, []);
  useBrowserLayoutEffect(() => {
    const noted = pressedRow.current;
    pressedRow.current = null;
    // Only where the map stands beside its panel (a computer): a phone and a tablet show the pressed question on a screen of its own.
    if (noted === null || (layout !== "desktop" && layout !== "laptop") || !noted.row.isConnected || noted.row.getClientRects().length === 0) return;
    const moved = noted.row.getBoundingClientRect().top - noted.top;
    if (Math.abs(moved) >= 1) window.scrollBy({ top: moved, left: 0, behavior: "instant" });
  }, [shownSelection]);
  // V4B-M2: "Choose what to dig ›" on the map: once the path's panel is drawn, its choices come into view with focus.
  const [choicesRequest, setChoicesRequest] = useState(0);
  useEffect(() => {
    if (choicesRequest > 0) showChoices(panelColRef.current, "choices");
  }, [choicesRequest]);

  // R2TIME-4/R2REG-4, the wave-2 browser check (4 Nov): closing the phone map puts focus back on what opened it (the Map
  // button, "Your picks ▸" or the minimap), unless a row already moved it on to the panel heading (the effect above runs
  // first in the same commit). lib/v4/useSheetFocusReturn.ts.
  const sheetFocus = useSheetFocusReturn(sheetOpen, openSheet);
  const { mapButtonRef } = sheetFocus;

  // UI-5: the side panel scrolls on its own; a new question starts at its top, not where the last one was left.
  useEffect(() => {
    if (panelColRef.current !== null) panelColRef.current.scrollTop = 0;
  }, [shownSelection]);

  // ── What this map offers to tick for a dig, and its cards as the ticked list (lib/v4/useDigCards.ts) ─────────────
  // Task 62 (spec §2.5): what the main question offers first when you dig (on a path debate, the menu paths left out).
  // On a public debate a card is dug once: one of its own digs has it already, or its page has the path a dig added from it.
  const mainQuestionPicks = useMemo(() => (served === null ? [] : digSuggestionsWithMore(served.answer, [])
    .filter((pick) => !cardsApart || pick.kind !== "MORE" || (publicChanges?.dug_cards?.some((card) => card.place === pick.more.id) !== true
      && !digs.some((dig) => dig.state !== "FAILED" && dig.link.openQuestionIds.includes(pick.more.id))))),
  [served, cardsApart, digs, publicChanges]);
  const cardsOf = useCallback((group: string | null): readonly V4DigPick[] => (map === null ? [] : digCardsAt(map, digs, mainQuestionPicks, group)),
    [map, digs, mainQuestionPicks]);
  // Linked cards go on the public page as one dig. A press that keeps its digs private keeps each card a dig of its own.
  const rootLink = cardsApart && publicChanges?.cards_link === true && !keepPrivateOffered ? Math.min(LINKED_PUBLIC_CARDS_MAX, picksMax(planTier)) : null;
  const takenRootCards = useMemo(() => new Map<string, CardTaken>(!cardsApart || publicChanges === null ? []
    : [...(publicChanges.held_cards ?? []).map((place) => [place, "DIGGING"] as const), ...(publicChanges.dug_cards ?? []).map((card) => [card.place, "DUG"] as const)]),
  [cardsApart, publicChanges]);
  const digCards = useDigCards({
    enabled: digPathsParent, parentRunId: servedRunId === null || !canDig ? null : servedRunId, planTier: ask.planTier, readingLevel,
    draft, draftRef, commitDraft, holding: picksUndo.offered, cardsOf, apart: cardsApart, rootLink, taken: takenRootCards,
    noRootLink: cardsApart && publicChanges !== null && rootLink === null, wordsLost: wordsKept.keep,
    // The picks this tab kept over a reload come back once the map is drawn and the address's own ticks are.
    map: canDig && addressPicks !== null ? map : null,
    shown: shownSelection === "root" ? null : shownSelection.startsWith("path:") ? shownSelection.slice("path:".length) : undefined
  });
  typedOnCards.current = digCards.ownWords;
  const digPaths = digCards.pathCount;
  // A dig's quote follows the paths it argues, on every button (quotaByPaths): the draft's picks as the dig plan shaped them,
  // a point's ticked angles one path each, and a dig that names no pick one path (the server's rule for such a dig).
  const draftPickKeys = useMemo(() => keysOfPicks(draft.picks), [draft.picks]);
  /** The digs a press on this target starts, when it starts several; null: one. */
  const { rootDigs } = digCards;
  const digsOf = useCallback((target: DigTarget): readonly DigTarget[] | null => {
    const listed = cardsApart ? rootDigs(target) : null;
    if (listed !== null) return listed.length > 1 ? listed.map((dig) => dig.target) : null;
    return cardsApart ? cardDigsOf(target) : null;
  }, [cardsApart, rootDigs, digCards.plan]);
  const digQuota = useMemo((): Readonly<{ quota: V4DigQuota; room: typeof digRoomRead }> => {
    const isDraft = (target: DigTarget): boolean => target.kind === "picks" && keysOfPicks(target.picks) === draftPickKeys;
    // Linked cards of the main question make one path.
    const isLink = (target: DigTarget): boolean => rootLink !== null && target.kind === "picks" && target.path === null && target.picks.length > 1;
    const pathsOf = (target: DigTarget): number => (digPaths !== undefined && isDraft(target) ? digPaths : isLink(target) ? 1 : digPathsOfTarget(target));
    const byPaths = quotaByPaths({ quota: readQuota, room: digRoomRead, pathsOf, catalog, locale });
    // A point's button with its angles ticked, and a finished dig's with its own cards, keep "Dig here" (the draft's own picks keep their
    // words): the person ticked nothing there.
    const ofPlace = (target: DigTarget): boolean => isPointDigTarget(target)
      || (target.kind === "picks" && target.path === null && target.picks.length > 1 && target.picks.every((pick) => pick.kind === "OPEN"));
    const placed = withPlaceWords(byPaths, (target) => !isDraft(target) && ofPlace(target), catalog, locale);
    return { room: digRoomRead, quota: withSeveralDigs(placed, digsOf, catalog, locale) };
  }, [readQuota, digRoomRead, digPaths, draftPickKeys, digsOf, rootLink, catalog, locale]);
  const digQuotaRef = useRef(digQuota);
  useEffect(() => {
    digQuotaRef.current = digQuota;
  });
  // ── Picks (row D decision 1; W3-4: the picks are dug together; dig-f4: the tray shows from the second) ───────────
  // Owner Q-D1: picks stay on one path; a pick box of another path is closed while picks wait (lib/v4/suggestions.ts
  // refuses it too). FIT-1: a point still argued under two paths is one pick, sent once.
  const picked = useMemo<ReadonlySet<string>>(() => pickedOpenIds(draft), [draft]);
  const togglePick = useCallback((openQuestionId: string): void => {
    if (map === null || !canDig) return;
    const question = uniqueOpenQuestions(map).find((candidate) => candidate.id === openQuestionId);
    // A point a dig left open is never a pick: it is dug through its path.
    if (question === undefined || question.stillOpen !== undefined) return;
    // Among other picks an open question is a path of the dig, so the most paths of one dig holds for it as for them.
    if (digCards.newPickRefusal !== null && !pickedOpenIds(draftRef.current).has(openQuestionId)) return;
    commitDraft(toggleDraftPick(draftRef.current, openPick(question), cardsApart && question.pathId === null ? "premium" : planTier).draft);
  }, [map, canDig, planTier, commitDraft, cardsApart, digCards.newPickRefusal]);
  const choice = useMemo<V4DigChoice | undefined>(() => {
    if (map === null) return undefined;
    // Task 79 (spec §4.4): on a path debate one more pick that makes a path than the dig may look into is refused (PATHS_FULL).
    // Cards that are a dig each have no plan's cap on the picks of one dig: how many digs may run at once is said at the button.
    const tierOf = (group: string | null) => (cardsApart && group === null ? "premium" as const : planTier);
    const keep = (change: Readonly<{ draft: V4DigDraft; refused: ReturnType<typeof pickRefusal> }>) => {
      if (change.refused !== null) return change.refused;
      if (digCards.newPickRefusal !== null && change.draft.picks.length > draftRef.current.picks.length) return digCards.newPickRefusal;
      commitDraft(change.draft);
      return null;
    };
    return {
      draft,
      planTier,
      canDig,
      // A path the public page added (the owner's map of a public debate) is not this debate's own: the dig that made it hangs under
      // it, but it offers no "Choose what to dig" here.
      digHereToo: (pathId: string) => canDig && map.paths.find((path) => path.id === pathId)?.added === undefined
        && (isDigMap || digsUnder(map, digs, pathId).length > 0),
      refusalFor: (group: string | null, makesPath?: boolean) =>
        pickRefusal(draft, group, tierOf(group)) ?? (makesPath === true ? digCards.newPickRefusal : null),
      onToggleSuggestion: (pathId: string, suggestion: DigSuggestion) => {
        if (canDig) keep(toggleDraftPick(draftRef.current, suggestionPick(pathId, suggestion), planTier, digPathsParent));
      },
      onEditPick: (key: string, text: string) => keep(editPick(draftRef.current, key, text, digPathsParent)),
      onAddOwnView: (pathId: string, text: string) => {
        // A view that came back after a reload keeps its key, so a new one takes the next that is free.
        do ownViewSerial.current += 1;
        while (draftRef.current.picks.some((pick) => pick.key === ownViewPick(pathId, text, ownViewSerial.current).key));
        return keep(addPick(draftRef.current, ownViewPick(pathId, text, ownViewSerial.current), planTier, digPathsParent));
      },
      onRemovePick: (key: string) => commitDraft(removePick(draftRef.current, key)),
      onClear: clearPicks,
      mainQuestionPicks,
      onToggleMainPick: (pick: V4DigPick) => {
        if (canDig) keep(toggleDraftPick(draftRef.current, pick, tierOf(null), digPathsParent));
      },
      typed,
      // dig-f5: where the picks wait, by name, with [Go to them] (the path, or the main question for its own open questions).
      ...(picksPlaceOf(map, draft, catalog, select) ?? {}),
      // journey-f20 / dig-f26 / public-f26: the own-view box's one grey line when what is typed there will be public.
      ...(publicLine === null ? {} : { publicLine }),
      // Task 79 (dig-f35): a path debate's dig, and its path rows under the picks.
      pathsParent: digPathsParent,
      cards: digCards,
      // A refused dig's notes under the picks the details were found in: "Use this wording" puts the rewrite in that pick, and its note goes.
      typedNotes,
      onUseRewrite: (key: string, text: string) => {
        const refused = keep(editPick(draftRef.current, key, text, digPathsParent));
        if (refused === null) setTypedNotes((before) => new Map([...before].filter(([one]) => one !== key)));
      },
      questionNote,
      onUseQuestionRewrite: (text: string) => {
        setQuestionOffer((last) => ({ text, serial: (last?.serial ?? 0) + 1 }));
        setQuestionNote(null);
      },
      ...(questionOffer === null ? {} : { questionOffer }),
      ...(cardsApart ? { cardsApart } : {})
    };
  }, [map, draft, planTier, canDig, isDigMap, digs, commitDraft, clearPicks, typed, catalog, select, publicLine, mainQuestionPicks, digPathsParent,
    digCards, locale, typedNotes, questionNote, questionOffer, cardsApart]);
  // ── The dig flow (dig-d3 B, owner pick 3 Nov): lib/v4/useDigQueue.tsx ──────────────────────────────────────────
  // A dig waiting out its Undo window belongs to the whole V4 site, not to this page (lib/v4/digUndo.ts, memory only): it
  // keeps its own Undo when the person digs again or opens another page, and the other dig buttons stay active. Its
  // crisis help and the one-time consent run at the press, before its Undo window starts (dig-f9), while this page can
  // show them.
  // Owner N13: Free has no Quick look / Thorough choice; its digs are quick looks.
  const sentDigMode = effectiveDigMode(digMode, planTier);
  // The debates above this one (top first): their report pages wait for a dig sent from here too (ruling F7).
  const aboveRunIds = useMemo(() => trail?.steps.map((step) => step.runId) ?? [], [trail]);
  const digQueue = useDigQueue({
    map, canDig, servedRunId, servedQuestionLine, aboveRunIds, digQuotaRef, planTier, sentDigMode, draftRef, commitDraft,
    setVisitLinks, ask, onCounting: dismissPicksUndo, aboutOf: (target) => digAboutLine(target, catalog),
    // A combined question written during the dig's Undo window goes with it.
    digsRest: report.digsRest, settlePaths: digCards.settled, waitsForWords: digCards.waitsForWords, onStarted: digCards.started, onWordsStale: digCards.forget, typedForPaths: digCards.typedFor, catalog, locale,
    // A dig's English framing goes only into a dig of an English debate, whatever the page's language.
    debateLanguage: served?.language ?? served?.story?.language ?? null,
    // Once this debate is public its digs go public too: they say the page reads a refusal named text by text.
    digsGoPublic: publicStage?.kind === "PUBLIC" && !digsKeptOffPage, digsStayPrivate: digsKeptOffPage, cardsApart,
    onPageChanged: readMapAgain,
    // A dig kept private from the author's map: the author goes to their private copy of the public debate, where it shows.
    onKeptPrivate: () => { if (publicRef !== null) goTo(privateCopyHref(publicRef)); },
    keptPrivateHref: publicRef === null ? null : privateCopyHref(publicRef),
    // A new send starts the check again: the notes of the last refusal go, and its picks are the ones a new note is about.
    onSending: (keys) => {
      sentPickKeys.current = keys;
      setTypedNotes(new Map());
      setQuestionNote(null);
      setQuestionOffer(null);
    }
  });
  const { waitingDigs, queueDig, undoDig } = digQueue;
  // When a dig's note stops counting (the Undo window ran out, Undo or Close was pressed) the note gives focus back to the button the
  // dig was started from (V4MapUndoNote), and the browser scrolls a focused element into view: with that button off screen the whole
  // page jumped, seconds after the last press. Focus still goes there; the window stays where the person left it. The place is noted
  // before the note's own effect runs (WindowNoted is drawn before it) and put back right after it, in the same turn, before any paint.
  const notesDone = waitingDigs.filter((entry) => entry.phase !== "COUNTING").map((entry) => entry.id).join("|");
  const windowAt = useRef<number | null>(null);
  useEffect(() => {
    const was = windowAt.current;
    windowAt.current = null;
    if (was !== null && Math.abs(window.scrollY - was) >= 1) window.scrollTo({ top: was, left: window.scrollX, behavior: "instant" });
  }, [notesDone]);
  const briefLeftBehind = useCallback((target: DigTarget, message: string, words: readonly DigTypedWords[]): void => {
    if (servedRunId === null) return;
    addRefusedDig({ parentRunId: servedRunId, runIds: aboveRunIds, message, typed: words, dig: { target, mode: sentDigMode, sendsAt: Date.now() } });
  }, [servedRunId, aboveRunIds, sentDigMode]);
  // V4 start step, Task 79 (dig-f35, r2-22): a dig of the draft's picks on a path debate goes with its path plan (DIG_PICKS) through
  // the shared Undo window, unchanged; the words the person wrote on its rows get the crisis check at the press, as their own
  // views do (V, 2026-09-30). Every other dig is today's.
  const { sent: cardsSent, ownWords: digRowWords, stopAtEmpty: emptyJoinedPath } = digCards;
  const shownRef = useRef(shownSelection);
  shownRef.current = shownSelection;
  const selectRef = useRef(select);
  selectRef.current = select;
  const startPicksDig = digQueue.startDig;
  const startCardDigs = digQueue.startDigs;
  const offerCrisisHelp = ask.offerCrisisHelp;
  const startDig = useCallback((pressed: DigTarget, brief?: DigBriefChoice): void => {
    // The ticked cards go as their list shows them: a joined path left without words is shown and waits for them, and nothing starts.
    const cards = cardsSent(pressed);
    // The list under a public debate's main question: a dig for each card or link of it, each link with its own one path.
    const list = cardsApart ? rootDigs(pressed, true) : null;
    if ((cards !== null || list !== null) && emptyJoinedPath() !== null) {
      const place = pressed.kind === "picks" && pressed.path !== null ? `path:${pressed.path.id}` as const : "root";
      if (shownRef.current !== place) selectRef.current(place, false, true);
      return;
    }
    const target = cards?.target ?? pressed;
    // The box "Keep this dig private" on the author's map of their public debate: the page's one tick, for the very place this press digs,
    // whichever button pressed it (the dig block, the tray, the phone's bar, a chosen path's dig, "+ N more"). Read at the press, then
    // unticked: what the person saw ticked for this place is what is sent, and a dig of any other place goes as today.
    const keepPrivate = keepPrivateOfferedRef.current && privateTickRef.current === tickKeyOf(target, draftRef.current, cardsApart) ? true as const : undefined;
    setPrivateTick(null);
    const several = list !== null && list.length > 1 ? list.map((dig) => dig.target) : list === null ? digsOf(target) : null;
    const linkOf = (one: DigTarget) => list?.find((dig) => dig.target === one)?.paths;
    if (several !== null && list?.some((dig) => dig.paths !== undefined) !== true) {
      startCardDigs(several, undefined, keepPrivate);
      return;
    }
    // The crisis check answers within the press when its script is here, so the dig starts within the press, as before. Only
    // when the script is still on its way (lib/crisisCheck.ts) does the dig wait for the check's answer on the person's words.
    void (async (): Promise<void> => {
      // A dig started from its brief: what the person wrote in it (an edited question, an answer of their own) is read for crisis words now.
      if (brief !== undefined && brief.ownWords.length > 0) {
        const inCrisis = offerCrisisHelp(brief.ownWords);
        if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
      }
      const paths = several === null ? list?.[0]?.paths ?? cards?.paths : undefined;
      if (paths === undefined && several === null) {
        if (keepPrivate === true) startPicksDig(target, brief, keepPrivate);
        else startPicksDig(target, brief);
        return;
      }
      const written = digRowWords();
      if (written.length > 0) {
        const inCrisis = offerCrisisHelp(written);
        if (inCrisis === true || (inCrisis !== false && await inCrisis)) return;
      }
      if (several !== null) {
        startCardDigs(several, undefined, keepPrivate, linkOf);
        return;
      }
      queueDig({ target: list?.[0]?.target ?? target, mode: sentDigMode, sendsAt: Date.now() + DIG_UNDO_MS, ...(paths === undefined ? {} : { paths }), ...(brief === undefined ? {} : { brief }),
        ...(keepPrivate === true ? { keepPrivate } : {}) });
    })();
  }, [cardsSent, rootDigs, emptyJoinedPath, digRowWords, startPicksDig, startCardDigs, digsOf, offerCrisisHelp, queueDig, sentDigMode, cardsApart]);
  /** What the ticked cards' own dig says at its button: why it cannot start, or what an AI writes first; null for any other dig. */
  const ofCards = (target: DigTarget): boolean => target.kind === "picks" && target.ofPoint !== true && digPaths !== undefined && keysOfPicks(target.picks) === draftPickKeys;
  const digHeld = (target: DigTarget): string | null => {
    // One card of a public debate's main question, from its own place, that somebody's dig has now.
    const alone = rootCardsOf(target);
    if (alone.length === 1 && takenRootCards.get(alone[0]!.replace(/^(?:open|more):/u, "")) === "DIGGING") return t(catalog, "v4.cards.held");
    if (!ofCards(target)) return null;
    if (digCards.stopped !== null) return linkedCardTakenWords(digCards.stopped.how, cardNamedShort(digCards.stopped.card), catalog);
    return digCards.over === 0 ? null : tPlural(catalog, "v4.start.ticked.overLine", digCards.over, locale, { max: digCards.max });
  };
  const digNote = (target: DigTarget): string | null => (digCards.toWrite === 0 || !ofCards(target) ? null
    : tPlural(catalog, "v4.start.ticked.written", digCards.toWrite, locale));
  // The phone's pinned bar opens a point's brief in the panel (V4Panel's dig block answers it once per request).
  const [openBrief, setOpenBrief] = useState<Readonly<{ place: string; at: number }> | null>(null);
  const clearOpenBrief = useCallback(() => setOpenBrief(null), []);
  // The dig brief: one point of this debate, named by its place; the server reads its words. Only once the answer is served.
  // A dig of this debate once it is public: the brief's signed lines are asked for (and its refusal read text by text), so the check can tell
  // the lines the person kept from the ones they wrote. A private debate's digs ask for neither, as before.
  const digsGoPublic = publicStage?.kind === "PUBLIC" && !digsKeptOffPage;
  // The author's dig with "Keep this dig private" ticked goes on their private copy of the public debate: it asks the copy's brief (written
  // from the copy, checked as Start checks a dig kept private, signed for the copy), the only brief Start takes for a dig on the copy.
  const digBriefOf = useMemo(() => (servedRunId === null || !canDig ? undefined : (target: DigTarget): DigBriefRequest | null => {
    const place = briefPlaceOf(target);
    if (place === null) return null;
    if (keepPrivateOffered && publicRef !== null && privateTick === tickKeyOf(target, draft, cardsApart)) {
      return { public_ref: publicRef, place, keep_private: true as const, reads_words_ref: true as const };
    }
    return { parent_run_id: servedRunId, place, ...(digsGoPublic ? { reads_words_ref: true as const } : {}) };
  }), [servedRunId, canDig, digsGoPublic, keepPrivateOffered, publicRef, privateTick, draft, cardsApart]);
  // How wide in the brief: one path for each candidate, beside one path, each with its usual share as the room read for the dig gives it,
  // in the panel's own words. Only for a dig that names exactly the place the brief was asked for: the candidates are signed for that
  // place alone, so a dig naming more places could not send them.
  const digRoom = digQuota.room;
  const digPeriod = digQuota.quota.periodLine;
  const digBriefWide = useMemo(() => (digBriefOf === undefined ? undefined : (target: DigTarget): DigBriefWide | undefined => {
    if (!digNamesItsBriefPlace(target)) return undefined;
    return digBriefWideOf({ room: digRoom, locale, picks: digHoldsPicks(target),
      line: (share) => {
        if (digPeriod === null) return null;
        const typical = typicalShareLine(share.typical, "dig", locale);
        return typical !== null ? t(catalog, typical.key, typical.values) : digButtonShareLine(share.percent, digPeriod, catalog);
      } });
  }), [digBriefOf, digRoom, digPeriod, locale, catalog]);
  // Task 62 (journey-f13, r2-22): a chosen path's one dig button digs deeper into it, and a "+ N more" item is dug as a MORE
  // pick of the main question; both through the shared Undo note (nothing is sent during its window), once the answer is served.
  const digDeeper = useMemo(() => (map === null || !canDig ? undefined : (pathId: string, brief?: DigBriefChoice): void => {
    const path = map.paths.find((candidate) => candidate.id === pathId);
    if (path !== undefined) startDig({ kind: "path", path }, brief);
  }), [map, canDig, startDig]);
  const digMore = useMemo(() => (map === null || !canDig ? undefined : (item: V4MoreItem): void => {
    startDig({ kind: "picks", path: null, picks: [morePick(item)] });
  }), [map, canDig, startDig]);
  // ── A dig that did not finish (owner review 3 Nov, dig-f12/wait-f18): lib/v4/useFailedDigs.ts ───────────────────
  // Task 76j (wiring item 15): its optional homeCatalog is no longer read (question 3 A), so the page hands none.
  // It is tried again as deep as it was: where that is not the switch's choice, what it takes is read for its own depth.
  const failedDepth = openDig?.state === "FAILED" ? effectiveDigMode(sentDigOf(openDig.link.childRunId)?.mode ?? openDig.link.mode ?? digMode, planTier) : null;
  const failedRoom = useDigRoomAt(ask.room, canDig ? servedRunId : null, failedDepth === sentDigMode ? null : failedDepth, readingLevel);
  const pageQuota = digQuota.quota;
  const shareAt = useCallback((target: DigTarget, mode: DigMode, paths?: number): number | null => {
    if (mode !== sentDigMode) return digSharePercentOf(failedRoom, paths ?? digPathsOfTarget(target));
    return paths === undefined ? pageQuota.share(target) : digSharePercentOf(digRoomRead, paths);
  }, [sentDigMode, failedRoom, pageQuota, digRoomRead]);
  const failedDigsRead = useFailedDigs({
    map, digs, canDig, digMode, planTier, servedQuestionLine, queueDig, digsOf, startDigs: startCardDigs, shareAt, catalog, locale,
    // Task 57i: a dig that can continue is continued in place, through the same Undo.
    room: ask.room, aboveRunIds, rereadDig
  });

  const trayTarget = map === null || !canDig ? null : draftTarget(draft, map.paths);
  // Several digs of one press: how many debates and digs run now decides whether they fit beside them.
  const trayDigs = trayTarget === null ? null : digsOf(trayTarget);
  // The dig open in the panel, dug again: a dig for each of its cards too, where they are digs of their own.
  const openDigAgain = openDig === null || openDig.state === "FAILED" || map === null ? null : digAgainTarget(openDig, digs, map, cardsApart, digPathsMax(planTier === "free"));
  const openDigStarts = openDig?.state === "FAILED" ? failedDigsRead?.startsOf(openDig) : openDigAgain === null ? null : digsOf(openDigAgain);
  const runningNow = useRunningNow(Math.max(trayDigs?.length ?? 0, openDigStarts?.length ?? 0), `${servedRunId ?? ""}#${String(waitingDigs.length)}#${draftPickKeys}`);
  /** What a press that starts several digs says beside its button; null for a press that starts one. `full`: they do not fit now. */
  const severalOf = (target: DigTarget): Readonly<{ full: string | null; links?: true }> | null => {
    const starts = digsOf(target);
    return starts === null ? null : { ...(rootLink === null ? {} : { links: true as const }), full: severalFit(runningNow, starts.length) ? null : t(catalog, "v4.cards.full", { count: runningNow ?? 0 }) };
  };
  // Tried again: the button says what it takes, as every dig button does, and rests while it cannot start; as a dig for each card, also how
  // many it starts. A dig that continues pays only for what has not run yet, so nothing is said of it.
  const failedDigs = failedDigsRead === undefined ? undefined : { ...failedDigsRead, pressOf: (dig: DigView) => {
    const starts = failedDigsRead.startsOf(dig);
    if (starts === null) {
      const retry = failedDigsRead.retryOf(dig);
      if (retry.kind !== "OFFER" || retry.continues === true) return null;
      const its = shareAt(retry.target, failedDepth ?? sentDigMode, (retry.brief?.paths ?? retry.paths)?.paths.length);
      const again = t(catalog, "v4.digFailed.retry");
      return { label: pageQuota.waitLine === null ? withShare(again, its, catalog) : again, rest: pageQuota.waitLine };
    }
    if (starts.length === 0) return null;
    const target: DigTarget = starts.length === 1 ? starts[0]!
      : { kind: "picks", path: null, picks: starts.flatMap((one) => (one.kind === "picks" ? one.picks : [])) };
    const share = starts.reduce<number | null>((all, one) => {
      const its = shareAt(one, failedDepth ?? sentDigMode);
      return all === null || its === null ? null : all + its;
    }, 0);
    const words = starts.length === 1 ? digWords(target, catalog, locale) : t(catalog, "v4.cards.start", { count: starts.length });
    return { label: pageQuota.waitLine === null ? withShare(words, share, catalog) : pageQuota.label(target), rest: digQuota.quota.waitLine ?? severalOf(target)?.full ?? null };
  } };
  // While the picks' own dig waits, they are on their way: the tray steps back (Undo brings them back). dig-f4 / map-f14:
  // the tray shows on a computer only, from the second pick, or from the first while new digs wait for a reset
  // (public-d4 A: it is then the only way to keep a pick) (lib/v4/digDock.ts).
  const picksOnTheirWay = trayTarget !== null && waitingDigFor(waitingDigs, servedRunId, trayTarget) !== null;
  // Beside the ticked list itself the tray only repeats it and leaves a laptop's list little room. It stays where it says that the picks go public.
  const listShown = digCards.plan !== null && shownSelection === (draft.group === null ? "root" : `path:${draft.group}`);
  const hasTray = !picksOnTheirWay && !(listShown && publicNotes.tray === null) && trayShows(trayTarget, layout === "phone", digQuota.quota.waitLine !== null);
  /** The tray's Clear button (dig-f23: focus comes back to it after "Picks cleared" is undone). */
  const trayClearRef = useRef<HTMLButtonElement | null>(null);

  // ── What changed since your last visit and while you were here (D4, fix wave 1, N7) ─────────────────────────────
  // The first complete load (map + every dig read once + the question list and dig records read once + the last visit
  // read) is the baseline; when the account kept a last visit, what differs from it is the first news ("since your last
  // visit"). Later live changes are news too ("while you were here"), each with a dot and a tour stop. The map as shown
  // is saved as the new last visit after the first complete load, then at most every 10 s while it changes; nothing is
  // kept in the browser (Decision A). A last visit that could not be read is never overwritten in this visit.
  // V4 screen review (3 Nov 2026), journey-f17: whether a place with news was seen is kept with the account, in that same
  // last visit: an item whose news the person has not opened yet keeps the word the account had, so the next visit (on
  // any device) still tells it and still marks its place, until it is opened (lib/v4/readyMoment.ts visitItemsToKeep).
  const visit = useVisitMemory(servedRunId);
  const { lastVisit, saveVisit, scheduleVisitSave } = visit;
  /** How many of the first news items came from the last visit (the bar says "since your last visit" while one shows). */
  const [visitNewsCount, setVisitNewsCount] = useState(0);
  const [news, setNews] = useState<readonly V4Change[]>([]);
  /** R2TIME-6: how many news items "Hide this" put away; news that lands after it brings the bar back. */
  const [hiddenNews, setHiddenNews] = useState(0);
  /** The story state the baseline last saw (wait-f15 / map-f21: while the first answer arrives, nothing it changes is news). */
  const baselineStory = useRef<V4Map["storyState"] | null>(null);
  /** R2DIG-3: digs found by a first read that landed after the baseline; their first appearance is not news. */
  const foldIds = useRef<ReadonlySet<string>>(new Set());
  const selectedRef = useRef(selected);
  const openedRef = useRef(opened);
  /** journey-f17: the ready moment's handler for live news (set once the moment's hook has run, below). */
  const onNewsRef = useRef<(fresh: readonly V4Change[]) => void>(() => undefined);
  useEffect(() => {
    selectedRef.current = selected;
    openedRef.current = opened;
  });
  // Runs before the baseline effect below in the same commit, while the new links are not read yet.
  useEffect(() => {
    if (!foldArmed.current || baseline.current === null) return;
    foldArmed.current = false;
    const known = baseline.current;
    foldIds.current = new Set(links
      .filter((link) => !startedThisVisit.has(link.childRunId) && !(`dig:${link.childRunId}` in known))
      .map((link) => link.childRunId));
  }, [links]);
  const liveReady = map !== null && digsSettled && lastVisit.status !== "PENDING";
  // dig-f1: the main answer is an item of the page's snapshot too (news at the question, never kept by the account).
  const mainItems = useMemo(() => mainAnswerItems(served?.answer), [served]);
  useEffect(() => {
    if (!liveReady || map === null || servedRunId === null) return;
    const items = { ...snapshotItems(map, digs), ...mainItems };
    const before = baseline.current;
    const storyBefore = baselineStory.current;
    baseline.current = items;
    baselineStory.current = map.storyState;
    const startedHere = new Set(visitLinks.map((link) => link.childRunId));
    if (before === null) {
      // N7: since the last visit the account kept (none on a first visit, or when it could not be read).
      const fresh = lastVisit.status === "READ" && lastVisit.snapshot !== null ? visitNews(lastVisit.snapshot.items, items, startedHere) : [];
      // N7: the first save at once; journey-f17: the places of that news not opened yet stay unseen in it.
      if (lastVisit.status === "READ") saveVisit(servedRunId, items, unseenIdsOf(map, fresh, openedRef.current));
      if (fresh.length === 0) return;
      setNews(fresh);
      setVisitNewsCount(fresh.length);
      return;
    }
    if (lastVisit.status === "READ") scheduleVisitSave(servedRunId, items);
    let fresh = diffSnapshots({ at: "", items: before }, items).filter((change) => isNews(change, startedHere));
    // R2DIG-3: a dig that already existed but was missed by the failed first reads is folded into the baseline.
    if (foldIds.current.size > 0) {
      const folding = foldIds.current;
      const foldedOpen = new Set(digs
        .filter((dig) => folding.has(dig.link.childRunId))
        .flatMap((dig) => dig.link.openQuestionIds));
      fresh = fresh.filter((change) => {
        if (change.id.startsWith("dig:") && change.kind === "ADDED") return !folding.has(change.id.slice("dig:".length));
        if (change.id.startsWith("open:")) return !foldedOpen.has(change.id.slice("open:".length));
        return true;
      });
      foldIds.current = new Set([...folding].filter((childRunId) => !(`dig:${childRunId}` in items)));
    }
    // wait-f15 / map-f21 (V4 screen review, 3 Nov 2026): the first answer arriving (its short answer written, its paths
    // filling in) is the person's first sight of it, never news; only digs and the main answer's rewrite are.
    if (firstAnswerArriving(storyBefore, map.storyState)) fresh = [...laterNewsOnly(fresh)];
    if (fresh.length === 0) return;
    setNews((previous) => [...previous, ...fresh]);
    // journey-f17: a dig finishing (or the main answer rewritten) while the person is here is a ready moment.
    onNewsRef.current(fresh);
    // A question opened earlier gets its "New" dot back when news lands on it (not the one on screen now).
    const landed = new Set<string>(fresh.map((change) => selectionForChange(map, change)));
    setOpened((previous) => new Set([...previous].filter((stop) => !landed.has(stop) || stop === selectedRef.current)));
  }, [liveReady, map, digs, mainItems, visitLinks, servedRunId, lastVisit, saveVisit, scheduleVisitSave]);

  // RULES-11/FIT-7: news is told by place (a stop); news on the question itself is one stop too, so every change can be
  // reached. R2TIME-6: the notice and its tour cover the news since the last "Hide this"; the "New" dots cover all news.
  const changed = useMemo<ReadonlySet<string>>(
    () => new Set(map === null ? [] : stopsOfChanges(map, news).filter((stop) => stop !== "root" && !opened.has(stop))),
    [map, news, opened]
  );
  // journey-f17: the account keeps these items as unseen; a place opened (or new news) is saved like any change.
  useUnseenSaving({ map, news, opened, servedRunId, baseline, visit });

  // ── The ready moments and the changes tour (V4 screen review, 3 Nov 2026: journey-f17, wait-f4, dig-f3, dig-f18) ──
  // report-f9: every report link leads to the first question's report.
  const reportHref = report.href;
  const ready = useV4Ready({
    map,
    // wait-f5 / journey-f22: a debate paused at the month wall is "Paused", never "Looking into it".
    waiting: map === null && load?.kind === "RUN" && load.run.state !== "FAILED" && pauseOfRun(load.run) === null,
    // Task 76l (the owner's fourth and fifth rounds, 6-7 Nov): the tab says the page's own state word for the unfinished
    // question ("Waiting" for a free spot, a short break, the other question, the month's pause), from its run read.
    waitState: runRead === null ? null : waitStateOfRun(runRead),
    isDigPage: isDigPage || recordParent !== null,
    news,
    hiddenNews,
    visitNewsCount,
    changed,
    selected: shownSelection,
    phone: layout === "phone",
    select,
    hideNews: () => setHiddenNews(news.length),
    focusHeading: () => headingRef.current?.focus(),
    // V4B-F2 (keyboard audit 2026-11-12): the ready note's ✕ gives focus back where the dig notes do (focusBack, below).
    returnFocus: () => focusBack(),
    reportHref,
    // Task 62 (wait-f10): a short answer that came after the page had stopped waiting for it.
    shortAnswerLate,
    // An answer that is the thing asked for was whole from its first moment: its story coming late is no answer becoming ready.
    answerIsTheThing: endGame !== null,
    catalog,
    locale
  });
  useEffect(() => {
    onNewsRef.current = ready.onNews;
    reportReady.current = ready.onReportReady;
  });
  // The person opening any place on the map has seen the answer's ready moment.
  const selectionSeen = useRef(selected);
  useEffect(() => {
    if (selectionSeen.current === selected) return;
    selectionSeen.current = selected;
    ready.acknowledge();
  });

  // ── The back link of a dig, and when it started ─────────────────────────────────────────────────────────────────
  // A dig started in this visit knows both; else N11's record names the parent and the start, from any device; else the
  // parent is found by text (digs made before the records existed) and the start is unknown. A record's parent words come
  // from the question list, else from this dig's own question; when neither has them the link says "the earlier debate".
  const visitEntry = startedThisVisit.get(runId) ?? null;
  const parent = useMemo<Readonly<{ runId: string; question: string }> | null>(() => {
    if (visitEntry !== null) return { runId: visitEntry.link.parentRunId, question: visitEntry.parentQuestion };
    if (recordParent !== null) {
      const listed = index.find((entry) => entry.runId === recordParent.parent_run_id);
      const quoted = questionLine === null ? null : parseDigQuestion(questionLine, catalog)?.parentQuestion ?? null;
      return { runId: recordParent.parent_run_id, question: listed !== undefined ? ownWords(listed.questionLine) : quoted ?? "" };
    }
    if (questionLine === null) return null;
    const entry = digParentOf(runId, questionLine, index, catalog);
    return entry === null || entry.runId === runId ? null : { runId: entry.runId, question: ownWords(entry.questionLine) };
  }, [visitEntry, recordParent, questionLine, index, catalog, runId]);
  const startedAt = visitEntry?.link.startedAt ?? recordParent?.created_at ?? null;

  // ── A dig never stands alone (lib/v4/digApart.ts): what this dig's own address shows ─────────────────────────────────
  // A dig made on a public debate that is on that page when its address is opened: the page at its path, in place of this address. Only
  // the first served read decides, so a dig whose check passes while the person watches is not taken away from under them.
  // The decision is the first served read's, taken while that read is drawn (so no frame of the dig's own head comes before the loading
  // look); until the list answers, the page shows that it is loading, and after PUBLIC_MOVE_WAIT_MS with no answer the dig's own page.
  const firstServedState = useRef<{ runId: string; state: string | null } | null>(null);
  if (served !== null && firstServedState.current === null) {
    firstServedState.current = { runId: served.runId, state: served.answer.contribution?.state ?? null };
  }
  const publicLookup = firstServedState.current?.state === "ON_THE_PAGE" ? firstServedState.current.runId : null;
  const [publicLookupDone, setPublicLookupDone] = useState<string | null>(null);
  useEffect(() => {
    if (publicLookup === null) return;
    let active = true;
    // Not found, not readable, or no answer in time: the dig's own page shows, which links to the public debate.
    const giveUp = window.setTimeout(() => { if (active) setPublicLookupDone(publicLookup); }, PUBLIC_MOVE_WAIT_MS);
    void readPublicDigPage(publicLookup).then((found) => {
      if (!active) return;
      if (found !== null) leavePage(publicDigHref(found));
      else setPublicLookupDone(publicLookup);
    }, () => { if (active) setPublicLookupDone(publicLookup); });
    return () => {
      active = false;
      window.clearTimeout(giveUp);
    };
  }, [publicLookup, leavePage]);
  const publicMovePending = publicLookup !== null && publicLookupDone !== publicLookup;
  // A dig whose own debate is gone (lib/v4/digApart.ts debateGone): asked only of a dig page whose text says it is a dig and whose debate
  // the page has found by no cheaper way (no records naming it, no dig part in the answer, and no match by its text in what the page has
  // read of the list); then the visibility read and, for a private dig, the whole list, once per visit. Leaving stops the list read.
  const goneCandidate = served !== null && servedRunId !== null && served.answer.contribution === undefined && served.answer.dig === undefined
    && isDigPage && digRecords !== null && digRecords.parent === null && indexSettled && parent === null;
  const [goneReads, setGoneReads] = useState<Readonly<{ runId: string; visibilityDig: boolean | null; list: DigListFacts | null }> | null>(null);
  const goneAsked = useRef<string | null>(null);
  useEffect(() => {
    if (!goneCandidate || servedRunId === null || questionLine === null || goneAsked.current === servedRunId) return;
    goneAsked.current = servedRunId;
    const stop = new AbortController();
    const line = questionLine;
    // The cheap read first; the whole list only for a run the server says is a private dig. Both after the page is drawn, which they never hold.
    let finished = false;
    void (async () => {
      const visibilityDig = await Promise.resolve().then(() => contractClient.readRunVisibility(servedRunId))
        .then((read) => read.state === "PRIVATE" && read.dig === true, () => null);
      const list = visibilityDig !== true || stop.signal.aborted ? null
        : await Promise.resolve().then(() => readDigListFacts(servedRunId, line, catalog, contractClient, stop.signal)).catch(() => null);
      if (stop.signal.aborted) return;
      finished = true;
      setGoneReads({ runId: servedRunId, visibilityDig, list });
    })();
    return () => {
      // A read stopped half-way concluded nothing, so it may be asked again; one that finished is not asked again in this visit.
      if (!finished && goneAsked.current === servedRunId) goneAsked.current = null;
      stop.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per dig; the line and catalogue are this dig's.
  }, [goneCandidate, servedRunId]);
  const goneNow = goneReads !== null && goneReads.runId === servedRunId ? goneReads : null;
  const apart: DigApart = served === null ? { kind: "NONE" } : digApartOf(served.answer.contribution,
    digRecords === null ? null : digRecords.children.length, goneCandidate ? {
      visibilityDig: goneNow?.visibilityDig ?? null, answerDig: served.answer.dig !== undefined, records: digRecords, list: goneNow?.list ?? null
    } : null);
  useEffect(() => {
    setDigGoneSeen(apart.kind === "GONE");
  }, [apart.kind]);
  // Delete (only on a dig the check refused) is sent only while the page, read again, still says it may be: the answer still says the
  // check refused it, and the records still name no dig made from it (V4DeletePrivate asks as the dialog opens and just before sending).
  const apartKind = apart.kind;
  const stillApart = useCallback(async (): Promise<boolean | null> => {
    if (servedRunId === null || apartKind !== "PUBLIC") return false;
    const [next, records] = await Promise.all([loadAnswer(servedRunId),
      Promise.resolve().then(() => readDigRecords(servedRunId)).catch(() => null)]);
    if (next === null || records === null) return null;
    return next.contribution !== undefined && contributionDeletable(next.contribution.state) && records.children.length === 0;
  }, [servedRunId, apartKind]);
  // Task 76j (wiring item 12; the owner's third round, 5 Nov): a dig's own failed page says what the map it was dug from offers
  // for it (V4FailedScreen's digRetry), read once from that map; unknown or unreadable: nothing, the page as it was.
  const parentRetry = useParentDigRetry({
    runId, failed: load?.kind === "RUN" && load.run.state === "FAILED" && (isDigPage || recordParent !== null),
    parentRunId: parent?.runId ?? null, index, indexSettled, visit: visitAll, catalog, locale, reads: PARENT_RETRY_READS
  });
  // V4 start step, Task 57g (the owner's 7 Nov answers): "Continue where it stopped" on a question that did not finish, when its read says
  // `continuable`: the Undo window, then the same debate continues on this page (components/v4/useStoppedContinue.tsx).
  const stoppedContinue = useStoppedContinue({
    runId, run: load?.kind === "RUN" ? load.run : null, loaded: load !== null, dig: isDigPage || recordParent !== null, room: ask.room,
    reread: () => setLoadAttempt((count) => count + 1), catalog, locale
  });

  // ── The map as shown (V4 screen review, 3 Nov): components/v4/useMapView.ts ─────────────────────────────────────
  // The star moved off what is dug (map-f5), the cards that turn over (dig-d4 B), the phone's sideways swipe (map-d3 B) and
  // the report moment (dig-f29).
  const { shownMap, reveal, position, swipe, moment: viewMoment } = useMapView({
    map, digs, changed, shownSelection, select
  });
  // report-d2: while the report waits, is written or stands, no "good time to write your report" moment.
  // A dig with a page of its own has no report of its own, so no moment for one.
  const moment = report.momentAllowed && apart.kind === "NONE" ? viewMoment : null;

  // ── Layout ──────────────────────────────────────────────────────────────────────────────────────────────────────
  // R2REG-5: links carry only a level the person chose (none chosen: /debates still offers its one-time choice); the report
  // link is made above, with the ready moments. Task 75c: the debate's own level is no choice for the next question, so the ask
  // page's link carries none (step 1 offers the account's level, as before).
  const askHref = levelHref("/debates", null);
  // journey-d3 / dig-f16: this page draws the dig notes in its own bottom stack once its map shows (and not while the
  // grey outline shows, which draws no notes: the site-wide holder keeps them until then). The map's level comes with the
  // debate's read (Task 75c), so a drawn map never waits for it. Task 62: the run read's map draws its own bottom stack too.
  useClaimDigNotes(drawn !== null);
  // wait-f2: a dig paused at the month wall, open in the panel: the phone's pinned bar says "Paused · Continue".
  const pausedBar = usePausedBarJob(map === null ? null : selectedDigOf(digs, shownSelection), catalog, locale);
  // Being deleted, here or from another page: nothing of the debate is offered any more, its report included.
  const deletion = deleting ?? (askedToDelete === null || askedToDelete === "NONE" ? null : { runId, state: askedToDelete, dig: isDigPage });
  const header = (
    <V4Header
      catalog={catalog}
      // No classic-view link: on the main site every debate is a V4 one, so the account menu does not offer the older
      // workspace (the menu can still draw one for a caller that hands it an address). No level is handed either: no
      // header shows or carries one.
      after={served !== null && deletion === null ? report.headerStrip : null}
    >
      {/* W3-4: "Write my report" is always there once the answer is served (the owner's money rule keeps it possible).
          map-f15: it is the page's one report button; dig-f29's "Good time" is a small mark on it, with the words.
          report-d1: while a report can be asked for, it opens the short strip, drawn after the account button. */}
      {served !== null && deletion === null ? report.headerItem(moment === "GOOD") : null}
    </V4Header>
  );

  // wait-f14: the screens before the map hold the header in the same frame as the map's head (12-map.js .mp-head, its
  // first part empty here), so the header element stays the same one when the map takes over.
  const heldHeader = (
    <div key={HEADER_FRAME} className="m4DebBehind">
      <header className="mp-head">{null}<div className="mp-headEnd">{header}</div></header>
    </div>
  );

  // wait-f4: the tab title's state word ("Looking into it", "Ready", "(1) changed"), read by DocumentTitle.
  const tabPrefix = ready.tabPrefix === "" ? {} : { [TAB_PREFIX_ATTRIBUTE]: ready.tabPrefix };
  // Keyboard audit 2026-11-12 (V4B-F6, V4B-F7): a screen before the map (couldn't load, stopped, the R22 first card) is swapped
  // whole when a read answers, and takes the focused control with it. When focus was in that screen and nothing holds it
  // now, it goes to the new screen's heading, or to the map's question card. Never on a first load: focus was not there.
  const screen = map === null && load === null && loadProblem === null ? "outline" : map === null && runMap === null
    ? `centre:${load?.kind === "RUN" ? load.run.state : loadProblem}` : "map";
  const focusInScreen = useRef(false);
  useEffect(() => {
    // Whether the last thing the person did was a pointer press (a key since then: the keyboard).
    let pointer = false;
    const note = (event: FocusEvent): void => {
      // The site's focus guard keeping the place (an outline holds nothing to focus) is no move of the person's.
      if (!(event.target instanceof Element) || isFocusParked(event.target)) return;
      // A press on the screen's plain text focuses the content's start itself (it takes focus for the skip link): no focus
      // of the person's in the screen, so nothing is moved for them when it is swapped (wave-3 fix round, A5).
      if (pointer && event.target.id === "page-content") {
        focusInScreen.current = false;
        return;
      }
      focusInScreen.current = event.target.closest(".m4DebCentre") !== null;
    };
    // A press with a pointer outside the screen: the person has left it, whether or not the press focused anything.
    const left = (event: PointerEvent): void => {
      pointer = true;
      if (!(event.target instanceof Element) || event.target.closest(".m4DebCentre") === null) focusInScreen.current = false;
    };
    const key = (): void => {
      pointer = false;
    };
    document.addEventListener("focusin", note);
    document.addEventListener("pointerdown", left);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("focusin", note);
      document.removeEventListener("pointerdown", left);
      document.removeEventListener("keydown", key, true);
    };
  }, []);
  const shownScreen = useRef(screen);
  useEffect(() => {
    if (shownScreen.current === screen) return;
    shownScreen.current = screen;
    if (screen === "outline" || !focusInScreen.current || !focusIsLost()) return;
    const title = document.querySelector<HTMLElement>(".m4DebCentre h1");
    if (title !== null && !title.hasAttribute("tabindex")) title.setAttribute("tabindex", "-1");
    (title ?? firstCardHeading() ?? headingRef.current)?.focus();
  }, [screen]);
  // Keyboard audit 2026-11-12 (V4B-M4): browser zoom or a resize across 1440 / 1100 / 768 swaps the tree for the folded tree,
  // the outline or the phone's layout, and the focused card goes with it. When focus was on something in the map area and
  // nothing holds it after the swap, it goes to that same item in the new layout, else the open one, else the panel heading.
  // Never on the first look (nothing was focused there yet), and never when the person had nothing focused in the area.
  const layoutFocus = useRef<{ inArea: boolean; row: string | null }>({ inArea: false, row: null });
  useEffect(() => {
    const note = (event: FocusEvent): void => {
      if (!(event.target instanceof Element) || isFocusParked(event.target)) return;
      // The content's start itself (a press on plain text, the skip link) is no item of the area. Only a map or outline row
      // and the panel have a counterpart in the other layout; anything else that goes (the mid strip, the phone's bar) is
      // left to the site's focus guard, which keeps the place (wave-3 fix round, A6).
      const inArea = event.target.id !== "page-content" && event.target.closest(".m4DebBehind") !== null
        && (event.target.closest(".m4DebMapCol [data-row]") !== null || event.target.closest(".m4DebPanelCol") !== null);
      layoutFocus.current = { inArea, row: inArea ? event.target.closest("[data-row]")?.getAttribute("data-row") ?? null : null };
    };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  const shownLayout = useRef(layout);
  useEffect(() => {
    if (shownLayout.current === layout) return;
    shownLayout.current = layout;
    const { inArea, row } = layoutFocus.current;
    if (!inArea || !focusIsLost()) return;
    // The outline names a row by its place too (`path:b1@root`): the item is the part before the "@".
    const item = row?.split("@")[0];
    const same = item === undefined ? undefined : [...document.querySelectorAll<HTMLElement>(".m4DebMapCol [data-row]")]
      .find((one) => one.getAttribute("data-row")?.split("@")[0] === item);
    (same ?? document.querySelector<HTMLElement>(".m4DebMapCol [aria-current='true']") ?? headingRef.current)?.focus();
  }, [layout]);
  // Keyboard audit round 4 (B2): on a phone the waiting card's "Your paths" list goes when the debate finishes, and the same
  // paths come back as the question screen's rows (V4PathList). When focus was lost from a path of the old list, it goes to
  // that path's row. A blur that leaves the path in place (a press on plain text) forgets it; a switch to another window or
  // tab does not (the browser blurs without saying where to, and the debate may finish while the person is away).
  const runListFocus = useRef<string | null>(null);
  useEffect(() => {
    const note = (event: FocusEvent): void => {
      if (!(event.target instanceof Element) || isFocusParked(event.target)) return;
      runListFocus.current = event.target.closest(".m4RunPhonePaths [data-path-card]")?.getAttribute("data-path-card") ?? null;
    };
    const left = (event: FocusEvent): void => {
      const from = event.target;
      if (event.relatedTarget !== null || !(from instanceof Element)) return;
      window.setTimeout(() => {
        if (from.isConnected && document.hasFocus()) runListFocus.current = null;
      }, 0);
    };
    document.addEventListener("focusin", note);
    document.addEventListener("focusout", left);
    return () => {
      document.removeEventListener("focusin", note);
      document.removeEventListener("focusout", left);
    };
  }, []);
  const runWaits = map === null;
  useEffect(() => {
    if (runWaits) return;
    const path = runListFocus.current;
    runListFocus.current = null;
    if (path === null || !focusIsLost()) return;
    [...document.querySelectorAll<HTMLElement>(".m4PathList [data-path]")].find((row) => row.getAttribute("data-path") === path)?.focus();
  }, [runWaits]);
  // The head's title: when the debate finishes, its steps go from the head; focus that was on them goes to the title, which stays.
  const headTitleRef = useRef<HTMLHeadingElement | null>(null);
  /** The owner's mark's place, which keeps focus when the mark changes (a debate just made public). */
  const markPlaceRef = useRef<HTMLDivElement | null>(null);
  // A debate just made public here: focus that was in the mark's place, or that the press left nowhere, goes to the new Public mark's link
  // (the mark itself is no control); what happened is said by the page's own region, which was there before the mark changed.
  useEffect(() => {
    if (madePublic === null) return;
    const place = markPlaceRef.current;
    if (place === null || !(place.contains(document.activeElement) || focusIsLost())) return;
    (place.querySelector<HTMLElement>("a[href]") ?? place).focus();
  }, [madePublic]);
  const focusInSteps = useRef(false);
  useEffect(() => {
    const note = (event: FocusEvent): void => {
      if (!(event.target instanceof Element) || isFocusParked(event.target)) return;
      focusInSteps.current = event.target.closest(".v4DebateHead .a4Steps") !== null;
    };
    document.addEventListener("focusin", note);
    return () => document.removeEventListener("focusin", note);
  }, []);
  const finished = map !== null;
  // The finished map has been drawn in this tab: coming back to it draws it without its entrance (see `mapsDrawnHere`).
  useEffect(() => {
    if (finished) mapsDrawnHere.add(id);
  }, [finished, id]);
  useEffect(() => {
    if (!finished || !focusInSteps.current) return;
    focusInSteps.current = false;
    if (focusIsLost()) headTitleRef.current?.focus();
  }, [finished]);
  if (loadProblem === "SIGNED_OUT" && map === null) {
    // wait-f1: the sign-in ended (on the waiting card, or before the first read): sign in again, and come back here. The
    // redesign: a page that says one thing (12-map.js .mp-one), its statement card centred.
    return (
      <div className="mp-stage m4DebPage">
        {heldHeader}
        <div className="mp-one mp-mid m4DebCentre" id="page-content" tabIndex={-1}>
          <V4SignInAgain
            questionLine={load?.kind === "RUN" ? load.run.question_line : null}
            signInHref={signInHrefHere()}
            catalog={catalog}
          />
        </div>
      </div>
    );
  }
  // Deleted from this page: none of it is drawn again, whatever is still being read, while the page leaves or the site finishes.
  if (deletedHere !== null) {
    return (
      <div className="main wide" data-deleted-here={deletedHere}>
        <Note kind="tell" role="status">{t(catalog, DELETED_NEWS_KEY[deletedHere])}</Note>
      </div>
    );
  }
  if (deletion !== null) {
    return (
      <div className="mp-stage m4DebPage">
        {heldHeader}
        {/* Deleted on another device while something was being written here: the words stay to copy, as when the debate is not found. */}
        <V4DeletionState runId={deletion.runId} initial={deletion.state} dig={deletion.dig} onDone={onDeletionDone} catalog={catalog} publicCatalog={publicCatalog}
          above={deleting === null ? <V4WordsKept typed={wordsKept.words} onClose={wordsKept.forget} catalog={catalog} /> : null} />
      </div>
    );
  }
  if (map === null && load === null && (loadProblem === null || (loadProblem === "NOT_FOUND" && askedToDelete === null))) {
    // map-f6: the page's grey outline until there is something to show (12-map.js MapLoading). Task 76i (wait-f14): after
    // Start, never the outline: the question and its paths, each being looked into, until the first read answers.
    return (
      <div className="mp-stage m4DebPage" style={unfinished && handOff === null ? UNFINISHED_ROOM : undefined}>
        {heldHeader}
        {handOff !== null && load === null
          ? <HandOffMap handOff={handOff} catalog={catalog} locale={locale} />
          : <div className="mp-main m4DebMain" id="page-content" tabIndex={-1} aria-busy="true"><V4LoadingOutline unfinished={unfinished} catalog={catalog} /></div>}
      </div>
    );
  }
  // Task 62 (wait-d1, journey-d2): an R22 run read is the map's first card alone, the question and the waiting card under it,
  // in place of the progress screen; a path debate's run read draws the map below (`drawn`).
  if (map === null && runMap === null) {
    // The redesign (12-map.js MapPaused, MapFailed, MapNotFound): a page that says one thing, in the narrow column (.mp-one):
    // the four steps, the question it is about, then the statement card. A page that cannot be shown is centred.
    const status = load === null || load.kind !== "RUN";
    const outline = status && loadProblem !== "NOT_FOUND" && loadProblem !== "UNREACHABLE";
    // 12-map.js MapRunning, before any path exists: a run that waits or runs (not paused, not failed) is the design's map
    // before the answer, in its own column: the four steps and the question as the page's title, then the map's first column
    // under "Your question", which holds the waiting card. A paused run keeps MapPaused's narrow page.
    const firstRun = load !== null && load.kind === "RUN" && load.run.state !== "FAILED" ? load.run : null;
    const runningFirst = firstRun !== null && pauseOfRun(firstRun) === null;
    // The question as the page's title keeps to three lines and opens where it stands (V4TitleHead): its button's words.
    const titleOpens = { all: t(catalog, "v4.paths.lineAll"), less: t(catalog, "v4.paths.lineLess") };
    // Delete under the question, on every screen before the map: a dig belongs to its debate, so none on a dig's.
    const deleteLine = load === null || load.kind !== "RUN" || isDigPage || recordParent !== null || publicStage?.kind === "PUBLIC" ? null : (
      <V4DeletePrivate runId={runId} catalog={catalog} publicCatalog={publicCatalog} working={runIsRunning(load.run)} withDigs={false}
        onDeleted={onDeletedHere} onBusy={onDeleteBusy} />
    );
    const runRootAlone = load === null || load.kind !== "RUN" ? null : (
      // Owner review 3 Nov (wait-f5): paused at the month wall, the one pause block stands in the waiting card's place.
      <V4RunRoot
        map={null}
        run={load.run}
        dig={isDigPage || recordParent !== null}
        startedAt={startedAt}
        reconnecting={loadProblem === "UNREACHABLE"}
        carryOn={null}
        free={planTier === "free"}
        layout={layout === "phone" ? "phone" : layout === "mid" ? "mid" : "desktop"}
        selected="root"
        onSelect={select}
        catalog={catalog}
        locale={locale}
        pauseFocusAfter={firstCardHeading}
        // Before any path exists the live line is here too, under the waiting card or the month pause.
        usage={<V4LiveShareLine shown={liveShare} dig={isDigPage || recordParent !== null} catalog={catalog} locale={locale} />}
        onCancelOutcome={onCancelOutcome}
      />
    );
    return (
      <div ref={stageRef} className="mp-stage m4DebPage" style={load?.kind === "RUN" ? UNFINISHED_ROOM : undefined} {...tabPrefix}>
        {/* 12-map.js MapRunning: a debate with no paths yet draws the same threads behind its waiting card while the AIs work. */}
        {load?.kind === "RUN" && runIsRunning(load.run) ? <RunThreads stage={stageRef} /> : null}
        {ready.announcer}
        {heldHeader}
        {/* UI-4: the layout already holds the page's one <main>. */}
        <div
          className={outline || runningFirst ? "mp-main m4DebCentre" : status ? "mp-one mp-mid m4DebCentre" : "mp-one m4DebCentre"}
          id="page-content"
          tabIndex={-1}
          aria-busy={outline ? "true" : undefined}
        >
          {/* journey-f18 / read-f25: the waiting and paused screens are on the map's step of the four (a running one draws them in
              its head, below). */}
          {firstRun !== null && !runningFirst ? <V4Steps current="map" shape="line" catalog={catalog} /> : null}
          {load === null ? <V4WordsKept typed={wordsKept.words} onClose={wordsKept.forget} catalog={catalog} /> : null}
          {/* A debate that is not there may be one the end-of-debate check removed: its owner is told here, with where to find help. Its
              Close leaves this page open: the words that were being typed are on it, to copy. */}
          {load === null && askedToDelete === "NONE"
            ? <RemovalNoticeTake key={runId} catalog={homeCatalog} locale={locale} countryHint={crisisCountryHint} /> : null}
          {load === null || load.kind !== "RUN" ? (
            <StatusScreen
              problem={loadProblem}
              onRetry={() => {
                setLoadProblem(null);
                setLoadAttempt((count) => count + 1);
              }}
              askHref={askHref}
              catalog={catalog}
            />
          ) : load.run.state === "FAILED" ? (
            // Owner review 3 Nov (wait-f11, map-f30): "Ask this again" fills the ask step from this debate; a dig leads back to its map.
            <V4FailedScreen
              run={load.run}
              runId={runId}
              // Task 75d: the ask step reads this debate's level back from the server with its words, never from the address.
              askAgainHref={askAgainHref(runId)}
              askHref={askHref}
              {...(takenBackHere?.runId === id ? { takenBackHere } : {})}
              dig={isDigPage || recordParent !== null
                ? { backHref: parent === null ? null : levelHref(`/debates/${encodeURIComponent(parent.runId)}`, null) }
                : null}
              {...(parentRetry === undefined ? {} : { digRetry: parentRetry })}
              // Task 57g: "Continue where it stopped" only when the read says `continuable` ("Ask this again" then says "Change the question").
              {...(stoppedContinue.offered ? { onContinue: stoppedContinue.press, continueNote: stoppedContinue.note } : {})}
              // Only the writing of its answer failed: what its paths found stays readable under the way on.
              paths={v4FailedWritingPaths(load.run, argumentLanguage(load.run))}
              {...(deleteLine === null ? {} : { deleteDebate: deleteLine })}
              catalog={catalog}
              homeCatalog={homeCatalog}
            />
          ) : runningFirst ? (
            // 12-map.js MapRunning (runningBody): the head (the steps and the question, quiet under the threads), then the map
            // with its first column's head and the waiting card in that column. No path column until a path exists.
            <div className="mp-runFirst m4DebStatus m4DebProgress m4DebFirstCard">
              <header className="stack g16" data-quiet="1">
                <V4Steps current="map" shape="line" catalog={catalog} />
                {/* The person's own words (the tab title follows this heading); the added lines are not a title. */}
                <V4TitleHead text={ownWords(load.run.question_line)} opens={titleOpens} heading={{ className: "q big mp-runQ m4DebStatusQuestion" }} />
                {/* A question about to go public says so from the start, as the head says it once the map is drawn. */}
                <V4PublicMark stage={publicStage} catalog={catalog} />
                {/* Only AIs from one company are taking part: said from the start, as the head says it once the map is drawn. */}
                {load.run.one_company === true ? <V4OneCompanyLine when="RUNNING" otherChecked={otherChecked} catalog={catalog} /> : null}
                {deleteLine}
              </header>
              <section className="mp-map mp-run" aria-label={t(catalog, "v4.debate.mapRegion")}>
                <div className="mp-heads" aria-hidden="true"><span className="sm mut">{t(catalog, "v4.map.colQuestion")}</span></div>
                <div className="mp-tree">
                  <div className="mp-qcol">{runRootAlone}</div>
                </div>
              </section>
            </div>
          ) : (
            // 12-map.js MapPaused: the question under its small label, then the one pause block.
            <section className="stack g24 m4DebStatus m4DebProgress m4DebFirstCard">
              <div className="stack g8">
                <p className="sm mut m4Eyebrow">{t(catalog, "v4.debate.yourQuestion")}</p>
                {/* The person's own words (the tab title follows this heading); the added lines are not a title. */}
                <V4TitleHead text={ownWords(load.run.question_line)} opens={titleOpens} heading={{ className: "q big m4DebStatusQuestion" }} />
                <V4PublicMark stage={publicStage} catalog={catalog} />
                {deleteLine}
              </div>
              {runRootAlone}
            </section>
          )}
        </div>
      </div>
    );
  }

  // Owner review 3 Nov (wait-f2): a dig paused at the month wall is counted as paused, not as running; one that waits for its AIs, as waiting.
  const dugCounts: V4DigCounts = {
    running: digs.filter((dig) => isRunning(dig) && pauseOfDig(dig) === null && dig.waitsForAis === undefined).length,
    waiting: digs.filter((dig) => dig.waitsForAis !== undefined).length,
    paused: pausedDigCount(digs),
    done: digs.filter((dig) => dig.state === "DONE").length,
    failed: digs.filter((dig) => dig.state === "FAILED").length
  };
  // The map as shown: its star moved off what is dug (map-f5). Everything else reads the same map. Task 62: while the debate
  // runs, the run read's map (nothing on it digs, picks, tours or keeps news).
  const view: V4Map = map === null ? runMap! : shownMap ?? map;
  /** Task 62: the debate is still running, so the page draws the run read's map. */
  const runPhase = map === null;
  /** The AIs work on it right now (the cards pulse); not while it waits, holds or is paused at the month wall. */
  const running = runPhase && runIsRunning(runRead);
  const openLeft = openCount(view, digs);
  // The room read the dig buttons work from: the page's own, or the newer one read after a quota moment (useDigQuota).
  const room = digQuota.room;
  // The money rule: new starts waiting for the reset get their own line (with the time) in place of today's notice.
  // public-f24: the one V4 line whichever server switch is in force. dig-f5 / public-d3 A: a dig's share is on its own
  // button (digQuota), in no other line.
  const startsWait = limitLine(room, locale);
  // Task 56c: while this debate's report waits for the reset, the month line goes without "You can still write your report.".
  const money: readonly MoneyLine[] = startsWait === null ? [] : [limitLineWhileReportWaits(startsWait, report.waitLine !== null)];
  // Task 56c: beside a dig button the month's wait line is that same line (lib/v4/digQuota.ts digWaitLine), so it goes without it too.
  const startsWaitText = startsWait === null ? null : t(catalog, startsWait.key, startsWait.values);
  const shownQuota: V4DigQuota = money[0] !== undefined && money[0] !== startsWait && digQuota.quota.waitLine === startsWaitText
    ? Object.freeze({ ...digQuota.quota, waitLine: t(catalog, money[0].key, money[0].values) })
    : digQuota.quota;
  const roomNotice = startsWait === null && room !== null
    && (room.room === "CLOSE" || room.room === "FULL" || room.room === "ALREADY_WAITING")
    ? <RoomNotice room={room} catalog={{ ...newDebateCatalog, ...billingCatalog }} locale={locale} />
    : null;
  const phoneTarget = layout === "phone" && choice !== undefined ? targetOf(view, digs, shownSelection, choice, pointAngles) : null;
  // dig-f17 / dig-f29 (the map track): the slim report line follows the page's report moment, the corrected rule.
  const goodTime = moment === "GOOD";
  // journey-d3: the pinned bar's one job. A place whose dig waits has its Undo in the note above the bar instead.
  // journey-d3 / dig-f31: the bar's dig job (the record's two states: "Choose what to dig ›" on a whole path, "Dig into
  // your pick · up to 3%" with picks; mapDigHelpers.ts). journey-f14 / dig-f11 / report-d2: while new digs wait for a reset
  // or the report waits or is written, a dig button stays where it is, greyed, with the visible line that says why, and
  // pressing it shows the panel's line. A whole path keeps dig-f31's "Choose what to dig ›" while the report is written too
  // (report-d2 rests the dig buttons; this one only leads to the choices, their greyed buttons and "Add to tray"); the
  // report's state stays on the rail and its waiting card (the wave-2 checks, P3; an owner question). A screen with no dig
  // job says the report's state in the bar. A paused dig open in the panel gives the bar its Continue.
  const digRest = report.digsRest ? report.restReason : null;
  // A point with a brief: the bar's dig opens the brief in the panel (its Start starts the dig); any other dig starts as before.
  const phoneDig: V4BarJob | null = phoneTarget !== null && waitingDigFor(waitingDigs, servedRunId, phoneTarget.target) === null
    ? phoneBarJob(phoneTarget, shownQuota, catalog, () => {
      if ((digBriefOf?.(phoneTarget.target) ?? null) === null) {
        startDig(phoneTarget.target);
        return;
      }
      setOpenBrief({ place: digPlaceOf(phoneTarget.target), at: Date.now() });
      showChoices(panelColRef.current, "dig");
    }, (place) => showChoices(panelColRef.current, place), digRest ?? severalOf(phoneTarget.target)?.full ?? digHeld(phoneTarget.target), digNote(phoneTarget.target))
    : null;
  // On a phone the bar is the dig button (the panel's own is hidden and draws no box): the box sits beside it, for the bar's own dig.
  const phoneKeep = phoneDig?.kind === "dig" && phoneTarget !== null ? keepPrivateFor(phoneTarget.target) : undefined;
  const phoneDigJob: V4BarJob | null = phoneDig === null || phoneDig.kind !== "dig" ? phoneDig
    : { ...phoneDig, ...(phoneKeep === undefined ? {} : { keepPrivate: phoneKeep }), ...(digsStayPrivateNote === undefined ? {} : { digsStayPrivate: digsStayPrivateNote }) };
  // Task 62 (wait-d1 A, answer Q15): during the wait the bar holds "Map" and one quiet line for the whole question: the waiting
  // card's state word while any path works, then "Writing your answer" once every path is filled and the run still runs. Each
  // path's step stays on its card; no dig button until the answer.
  // UX review finding 24 (design C, the owner's "Build it as drawn", 14 Dec 2026): on a phone the meter joins this bar, and its line
  // counts the paths ("1 of 3 paths ready"), the same words as the bar at the foot of every other page (lib/v4/runDock.ts).
  const allFilled = view.paths.length > 0 && view.paths.every((path) => path.branch?.state === "ARGUED" || path.branch?.state === "FAILED");
  const waitWords = !runPhase || runRead === null ? null : dockWordsOf(runRead, catalog, locale, runPolling.checkedAt ?? Date.now());
  const waitBar: V4BarJob | null = !runPhase || runRead === null || waitWords === null ? null : {
    kind: "status",
    text: allFilled && running ? answerStepWords(runRead, catalog) ?? t(catalog, "v4.paths.writingAnswer") : waitWords.working ? waitWords.line : stateWordText(waitStateOfRun(runRead), catalog, locale),
    working: running,
    meter: <V4RunMeter segments={dockMeterOf(runRead)} label={waitWords.meterLabel} catalog={catalog} />
  };
  const phoneJob: V4BarJob = waitBar !== null
    ? waitBar
    // A dig with a page of its own: no dig and no report from here, so the bar holds the map alone.
    : apart.kind !== "NONE"
    ? { kind: "none" }
    : digRest !== null && phoneDigJob !== null
    ? phoneDigJob
    : report.barStatus !== null
      ? { kind: "status", ...report.barStatus }
      : pausedBar !== null
        ? pausedBar
        : phoneTarget !== null
          ? phoneDigJob ?? { kind: "none" }
          // Task 56c: a report that waits for the reset keeps its place in the bar, greyed, with the line that says when.
          : goodTime ? { kind: "report", href: reportHref, ...(report.waitLine === null ? {} : { waiting: true, reason: report.waitLine }) }
            : { kind: "none" };

  const rail = (variant: "column" | "strip" | "marks" | "notes" | "steps") => (
    <V4Rail
      runId={runId}
      // Task 76l: no level rides a link into the report (the rail's own link is the page's `reportHref`, which carries none).
      level={null}
      openLeft={openLeft}
      digs={dugCounts}
      variant={variant}
      usageNotes={borrowLines(borrowed)}
      // Review of Task 56c: no "Good time to write your report" while the report waits for the reset (its step says when instead).
      moment={moment === "GOOD" && report.waitLine !== null ? null : moment}
      {...(report.rail === undefined ? {} : { report: report.rail })}
      reportHref={reportHref}
      catalog={catalog}
      locale={locale}
    />
  );
  const pieces = {
    map: view,
    digs,
    selected: shownSelection,
    changed,
    picked,
    onSelect: select,
    onChooseWhat: () => setChoicesRequest((count) => count + 1),
    onTogglePick: togglePick,
    catalog,
    locale,
    reveal,
    ...(choice === undefined ? {} : { choice }),
    // Task 61 / 62: the paths being looked into pulse only while the AIs work.
    running,
    ...(digDeeper === undefined ? {} : { onDigDeeper: digDeeper }),
    ...(digMore === undefined ? {} : { onDigMore: digMore })
  } as const;
  // Task 62 (journey-d2): under the map's first card, the waiting card and its lines while the debate runs; after the answer,
  // only the carry-on line (V4RunPaths.tsx). A computer and a tablet draw it under the question's card on the map, a phone on
  // the question's own screen.
  const runRoot = runPhase || carryShown ? (
    <V4RunRoot
      map={view}
      run={runPhase ? runRead : null}
      dig={isDigPage || recordParent !== null}
      startedAt={startedAt}
      reconnecting={loadProblem === "UNREACHABLE"}
      carryOn={carryPart}
      free={planTier === "free"}
      layout={layout === "phone" ? "phone" : layout === "mid" ? "mid" : "desktop"}
      selected={shownSelection}
      onSelect={select}
      catalog={catalog}
      locale={locale}
      pauseFocusAfter={firstCardHeading}
      usage={<V4LiveShareLine shown={liveShare} dig={isDigPage || recordParent !== null} catalog={catalog} locale={locale} />}
      onCancelOutcome={onCancelOutcome}
    />
  ) : null;
  // The design (12-map.js Map, MapDigRunning, MapPhone) keeps the whole answer card above the map, whatever is open beside
  // it and whatever the window's height. Only a phone away from "Your question", a screen the design does not draw, keeps it
  // as one line, which goes back to "Your question".
  const shareLines = runShare !== null && runShare.runId === servedRunId
    ? runShareLines(runShare.read, view.dig !== null && view.dig !== undefined, locale) : [];
  const rootShown = shownSelection === "root";
  const answerFolded = layout === "phone" && !rootShown;
  const shareLine = shareLines.length === 0 ? null
    : <p className="sm mut" data-run-share="">{shareLines.map((line) => t(catalog, line.key, line.values)).join(" ")}</p>;
  const answerCard = endGame !== null ? (
    <>
      <V4EndGameCard
        game={endGame}
        catalog={catalog}
        locale={locale}
        folded={answerFolded}
        updatedAfterDig={updatedByOwnersDig(served?.answer.main_answer?.current)}
        sameCompanyOnly={sameCompanyAnswer(view, oneCompany, otherChecked, served?.answer.main_answer?.current)}
        howSure={(
          <>
            <div className="m4AnswerSure">
              <V4TrustBar counts={view.counts} unchecked={view.unchecked} sameCompanyAgreed={view.sameCompanyAgreed} catalog={catalog} size="large" showCounts answerWord={view.mainTrust ?? null}
                {...(view.oneCompany === true ? { oneCompany: true } : {})} {...(view.answerOneCompany === true ? { answerOneCompany: true } : {})} />
            </div>
            <ShadeKey
              sure={t(catalog, "v4.trust.SURE")}
              cased={t(catalog, "v4.trust.SURE_FOR_CASE")}
              argued={t(catalog, "v4.trust.STILL_ARGUED")}
              fell={t(catalog, "v4.trust.DIDNT_HOLD")}
              {...((view.sameCompanyAgreed ?? 0) > 0 ? { same: t(catalog, SAME_COMPANY_MARK_KEY) } : {})}
              {...(view.oneCompany === true ? { only: wordsOfMap(view) } : {})}
            />
            {oneCompany || view.answerOneCompany === true
              ? <p className="sm t2 m4AnswerNote" data-one-company-trust="">{t(catalog,
                companyLineKey(answerStateOf(served?.answer.main_answer?.current, otherChecked), "ANSWER")!)}</p> : null}
          </>
        )}
      />
      {/* A phone away from the question's own screen keeps the card's title alone. */}
      {answerFolded ? null : (
        <>
          <V4EndGameDetails game={endGame} catalog={catalog} sameCompanyOnly={sameCompanyAnswer(view, oneCompany, otherChecked, served?.answer.main_answer?.current)} />
          <V4AnswerHistory map={view} mainAnswer={served?.answer.main_answer} answeredAt={served?.answer.as_of ?? null}
            firstText={served === null ? null : composedText(served.answer)} lang={endGame.lang} catalog={catalog} locale={locale}>
            {shareLine}
          </V4AnswerHistory>
        </>
      )}
    </>
  ) : (
    <V4AnswerCard
      map={view}
      // A dig that keeps a page of its own names its short answer as what it found, never as a debate's answer.
      {...(apart.kind === "NONE" ? {} : { label: t(catalog, "v4.digApart.found") })}
      mainAnswer={served?.answer.main_answer}
      answeredAt={served?.answer.as_of ?? null}
      // What would change the answer now, when the debate's read says it (its open_now); else the first answer's own line. Each item opens
      // its place on the map; "and N more" opens the map itself (the phone's sheet).
      openNow={served?.answer.open_now ?? null}
      openNowPlace={(item) => {
        const selection = openNowSelection(view, digs, item);
        return {
          open: selection === null ? null : () => {
            select(selection, true);
            if (layout !== "phone") document.querySelector<HTMLElement>(".m4DebMapCol")?.scrollIntoView?.({ block: "start" });
          },
          pathName: item.kind === "STILL_OPEN" ? answerPathName(view, item.under) : null
        };
      }}
      onOpenMap={() => {
        if (layout === "phone") openSheet();
        else document.querySelector<HTMLElement>(".m4DebMapCol")?.scrollIntoView?.({ block: "start" });
      }}
      // Phase A review F10 / WHOLE-5: "You can dig or write your report now." only where a dig can start now (not while the
      // report waits for digs or is written: digging rests then).
      canDigNow={canDig && startsWait === null && !report.digsRest}
      oneCompany={oneCompany}
      otherChecked={otherChecked}
      // A question that asked for a thing on a subject that could harm, answered in plain text: the warning line above its paragraphs.
      adviceLine={served?.answer.advice_line === true}
      folded={answerFolded}
      onUnfold={() => select("root", false)}
      catalog={catalog}
      locale={locale}
    >
      {/* Task 61 / 62: on a path debate, how sure the main answer is, worked out from its paths' words. */}
      <V4MainAnswer mainAnswer={null} mainTrust={view.mainTrust ?? null} catalog={catalog} locale={locale} />
      {shareLine}
    </V4AnswerCard>
  );
  // Where the thing asked for is the answer, the debate's story is read after the paths, once it is written.
  const storyAfter = endGame === null || answerFolded || map === null || (map.headline === null && map.summary === null && map.sections.length === 0) ? null : (
    <section className="mp-inl m4AnswerMore m4EndGameStory" data-end-game-story="">
      <Fold head={t(catalog, "v4.report.fullStoryHeading")}>
        <div className="mp-inB m4AnswerMoreBody" data-ai-generated="true" dir="auto" {...(endGame.lang === undefined ? {} : { lang: endGame.lang })}>
          {map.headline === null ? null : <p className="b m4AnswerText">{map.headline}</p>}
          {map.summary === null ? null : <p className="t2 m4AnswerText">{map.summary}</p>}
          {map.sections.map((section, index) => (
            <section key={index} className="stack g8">
              {section.title.trim().length > 0 ? <h3 className="h-sec m4AnswerSectionTitle">{section.title}</h3> : null}
              {section.paragraphs.map((paragraph, at) => <p key={at} className="t2 m4AnswerText">{paragraph}</p>)}
            </section>
          ))}
        </div>
        {map.reservation ? <p className="sm mut m4AnswerNote">{t(catalog, map.notChecked === true ? "v4.story.notChecked" : "v4.story.reservation")}</p> : null}
      </Fold>
    </section>
  );
  // The tray of picks (components/v4/V4DigTray.tsx). dig-f4 / map-f14 (3 Nov): on a computer the tray shows from the second
  // pick (the first while new digs wait, public-d4 A), docked at the foot of the panel column, with no dig button of its
  // own when the panel's pinned button already digs the picks; a phone has no tray (its pinned bar carries the picks, and
  // the Map sheet lists them with Clear).
  // Kept private, the picks add nothing to the public debate, so the line that says they do is left out.
  const picksPrivate = trayTarget !== null && keepPrivateBox?.tickedFor(trayTarget) === true;
  const picksNote = picksPrivate ? null : publicNotes.tray;
  const picksTarget = trayTarget !== null && trayTarget.kind === "picks" && !picksOnTheirWay ? trayTarget : null;
  const tray = hasTray && picksTarget !== null ? (
    <V4DigTray
      target={picksTarget}
      planTier={planTier}
      mode={sentDigMode}
      money={money}
      quota={shownQuota}
      rest={report.digsRest ? report.restReason : severalOf(picksTarget)?.full ?? digHeld(picksTarget)}
      digNote={digNote(picksTarget)}
      {...(cardsApart && picksTarget.path === null ? { cardsLine: rootLink !== null ? null : trayDigs === null ? "v4.cards.each" as const : "v4.cards.noLink" as const } : {})}
      linked={digCards.plan?.paths.some((path) => path.viewpoints.length > 1) === true}
      publicNote={picksNote}
      // Task 62: the main question's own button also digs its "+ N more" picks when it lists every pick.
      withDig={!(panelDigsPicks(shownSelection, draft, rootPanelOpen(view, digs), view.paths)
        || (shownSelection === "root" && mainQuestionTarget(rootPanelOpen(view, digs), mainQuestionPicks, draft, view.paths, (key) => digCards.takenAs(key) !== null) !== null))}
      onDig={() => startDig(picksTarget)}
      {...(keepPrivateBox === undefined ? {} : { keepPrivate: keepPrivateFor(picksTarget)! })}
      {...(digsStayPrivateNote === undefined ? {} : { digsStayPrivate: digsStayPrivateNote })}
      onClear={clearPicks}
      clearRef={trayClearRef}
      catalog={catalog}
      locale={locale}
    />
  ) : null;
  const picksList = layout === "phone" && picksTarget !== null
    ? (
      <V4PicksList
        target={picksTarget}
        planTier={planTier}
        onClear={clearPicks}
        clearRef={trayClearRef}
        apart={cardsApart && picksTarget.path === null}
        publicNote={picksNote}
        catalog={catalog}
      />
    )
    : null;
  // dig-f7: where focus goes when a note's button is gone (the pressed button hidden, a note that went): the tray's Clear
  // button, the phone's bar job or Map button, else the panel's heading, the first that is on the page.
  const focusBack = (): HTMLElement | null => [trayClearRef.current, barJobRef.current, mapButtonRef.current, headingRef.current]
    .find((element): element is HTMLElement => element !== null && element.isConnected) ?? null;

  // Where the tray was, "Picks cleared [Undo]" for the Undo window, in the shared Undo note.
  const picksClearedNote = picksUndo.offered
    ? (
      <V4PicksClearedNote
        onUndo={picksUndo.undo}
        endsAt={picksUndo.endsAt ?? undefined}
        takeFocus={!picksUndo.focusTaken}
        onFocusTaken={picksUndo.markFocusTaken}
        returnFocus={focusBack}
        catalog={catalog}
      />
    )
    : null;

  // dig-d3 / dig-f10: every waiting dig of the site, in this page's bottom stack (the site-wide holder steps back). [See it]
  // opens a started dig of this map in the panel, so the person is never moved there by itself.
  const digNotes = (
    <V4DigNotes
      entries={waitingDigs}
      catalog={catalog}
      locale={locale}
      narrow={layout === "phone"}
      hereRunId={servedRunId}
      // V4C-5: the press removes See it (the dig is now open), so focus goes on to the panel heading as a keyboard press does.
      onSeeIt={(_entry, childRunId) => select(`dig:${childRunId}`, true)}
      viewingDig={shownSelection}
      returnFocus={focusBack}
    />
  );

  // Task 62 (wait-f9, coordinator's ruling of 4 Nov night): an R22 answer whose short answer is still being written keeps a wait
  // view with no path column until the story is READY or UNAVAILABLE: the map's first card, then the answer card, which says
  // "Almost ready: the short answer is being written." once and holds the long answer under "Read the full answer". No waiting
  // card: the debate has finished. The answer card keeps its place in the page, so its fold stays as the reader left it.
  const storyWait = !runPhase && served !== null && served.answer.branches === undefined && view.paths.length === 0
    && view.storyState === "WRITING";
  // wait-d1 A: during the wait a computer and a tablet draw the panel column only while something other than the question is
  // open; with the question open the map takes the width. After the answer, today's layout.
  const panelShown = !runPhase || layout === "phone" || shownSelection !== "root";
  const mapPieces = layout !== "phone" && runRoot !== null ? { ...pieces, rootExtra: runRoot } : pieces;
  // The server cannot measure the window, and a laptop's tree is folded where a wider window's is not, so a laptop was sent the wide tree
  // and saw it fold once the page was live. A finished debate's page the server draws holds both trees and the stylesheet shows the one
  // that fits (12-map.css, .m4MapFold beside .m4Map). Once the width is read, before the browser paints, the one on screen alone stays.
  const twoTrees = !widthRead && layout === "desktop" && !runPhase;
  if (!twoTrees && treeKept.current === null && (layout === "laptop" || layout === "desktop")) treeKept.current = layout === "laptop" ? "fold" : "wide";
  const pageClass = `mp-stage m4DebPage m4DebLayout-${layout}${hasTray ? " m4DebHasTray" : ""}${sheetOpen ? " m4DebSheetOpen" : ""}`
    + `${panelShown ? "" : " mp-noPanel m4DebNoPanel"}`;
  // The debate's head (V4DebateHead, the same head its public page draws): while the debate runs, the four steps, the question as it was
  // sent and its public stage; once it stands, the question and who asked it and when; then the answer on the dark slab; then, in one block
  // (V4DebateUnderAnswer), the owner's public mark, the totals line and the one report button (or the strip that asks for it); then the map
  // (the rounds line, the tree, what the marks mean) with the opened item beside it.
  const headerExtras = header;
  // Who asked it and when: nothing is said private or public before the visibility read answers, and a public debate whose public copy
  // could not be read says it is public with what the page knows. Until then the line's room is kept, so nothing under the head moves.
  const byline: V4HeadByline | null = runPhase ? null
    : isDigMap ? (served === null ? null : { kind: "ASKED", at: served.answer.as_of })
      : stagePending ? { kind: "HOLD" }
        // The author's page that holds a private dig of theirs is their private page of a public debate: it says who asked, never "public".
        : publicRef !== null && !(digsStayPrivate && served !== null)
          ? (publicCopy === undefined ? { kind: "HOLD" } : publicCopy === null ? { kind: "PUBLIC" }
            : { kind: "PUBLISHED", author: publicCopy.author_name_gone === true ? t(catalog, "v4.public.aContributor") : publicCopy.author_pseudonym,
              at: publicCopy.published_at })
          : served === null ? null : { kind: "ASKED", at: served.answer.as_of };
  // "Make public" beside the quiet "Private" mark: drawn on the owner's own finished debate that is private now (the visibility read has
  // answered and names no stage) and is not a dig; whether it is offered is the server's word (the read's `may_publish`, V4MakePublic).
  // A debate whose answer says it ran on Free is not even given the mark's room while that read is out (it is almost never offered).
  const canMakePublic = !runPhase && !stagePending && publicStage === null && !isDigMap && !isDigPage && recordParent === null
    && served !== null && served.answer.dig === undefined && served.answer.contribution === undefined;
  // "Delete this debate" under the mark: the owner's own debate that is private right now, finished or still running (a Free debate waiting
  // for its check included), and is not a dig; whether it is offered is the visibility read's word (V4DeletePrivate), so anyone else's
  // debate and a public one show none.
  // While the debate runs the line does not wait for the page's own visibility read: it holds its own room until its own read answers,
  // so the row is there from the first paint (a debate still running is never public yet). It used to be added once the page's read
  // had answered, a moment after the page arrived, and pushed everything under the question down by its height.
  const canDeletePrivate = (runPhase || !stagePending) && publicStage?.kind !== "PUBLIC" && !isDigMap && !isDigPage && recordParent === null
    && (runPhase || (served !== null && served.answer.dig === undefined && served.answer.contribution === undefined));
  const deleteRunId = runPhase ? runId : servedRunId;
  // A dig of this debate, or one below it, still at work: deleting the debate stops it too, which the warning says.
  const digWorking = links.some((link) => !isFinal(statuses.get(link.childRunId))) || below.busy;
  // "Copy link" and "Report a problem" on a public debate, for everyone; their place is kept while the visibility read has not answered.
  const acts = runPhase || isDigMap ? null
    : stagePending ? <V4PublicHeadActs publicRef={null} held catalog={catalog} locale={locale} />
      : publicRef === null ? null : (
        <PublicReportHidItContext.Provider value={onReportHidIt}><V4PublicHeadActs publicRef={publicRef} catalog={catalog} locale={locale} /></PublicReportHidItContext.Provider>
      );
  // A dig that keeps a page of its own (lib/v4/digApart.ts) has its own head in place of a debate's: what it was made on, what became of
  // it, and Delete where it is offered. What it found stays below (its short answer, named "What this dig found", then its map with its
  // paths' points and sources); what only a debate of its own has (its report, Make public, public buttons, digging from it) is left out.
  const apartHead = apart.kind !== "NONE" && served !== null && servedRunId !== null ? (
    <V4DigApart apart={apart} runId={servedRunId} questionLine={served.answer.question_line} catalog={catalog} locale={locale}
      publicCatalog={publicCatalog} stillApart={stillApart}
      onDeleted={(news) => { if (news === "PENDING") setDeleting({ runId: deletedRunId, state: "MARKING", dig: true }); else setDeletedHere("DIG_DONE"); }}
      onCheckMoved={() => { void loadAnswer(servedRunId).then((next) => { if (next !== null) setFreshAnswer(next); }); }} />
  ) : null;
  const apartShown = apartHead !== null;
  // The owner's lines (the mark, Make public, Delete): in the head while the debate runs, right after the answer once it stands.
  const ownerLines = (
    <V4OwnerHeadLines stage={publicStage} placeRef={markPlaceRef} catalog={catalog}
      makePublic={canMakePublic && servedRunId !== null ? (
        <V4MakePublic runId={servedRunId} catalog={catalog} publicCatalog={publicCatalog} placeRef={markPlaceRef}
          holdRoom={served === null || !ranOnFree(served.answer)} round={stageRound}
          onPublished={(visibility, because) => {
            if (visibility.state === "PUBLISHED" && visibility.public_ref !== null) {
              setMadePublic((was) => ({ runId: servedRunId, publicRef: visibility.public_ref!, round: (was?.round ?? 0) + 1, because }));
            }
          }}
          // As the older page: the notice is taken once (it says the reasons and where to find help), and the debate goes.
          onRemoved={() => {
            void Promise.resolve().then(() => contractClient.takeRemovalNotice()).then(
              (taken) => setRemovedByCheck(taken.notice ? "NOTICE" : "PLAIN"), () => setRemovedByCheck("PLAIN"));
          }} />
      ) : null}
      deletePrivate={canDeletePrivate && deleteRunId !== null ? (
        <V4DeletePrivate runId={deleteRunId} catalog={catalog} publicCatalog={publicCatalog} working={running || digWorking}
          // Only the digs the server has a record of: a dig found by its text alone is one the delete cannot find.
          withDigs={(digRecords?.children.length ?? 0) > 0} onDeleted={onDeletedHere} onBusy={onDeleteBusy} />
      ) : null} />
  );
  // What comes right after the answer (V4DebateUnderAnswer, the same block as on its public page); a dig that keeps a page of its own has none.
  const underAnswer = runPhase || apartShown ? null : (
    <V4DebateUnderAnswer
      owner={ownerLines}
      totals={<V4RunTotals runId={servedRunId} ready={view.phase !== "RUN"} catalog={catalog} locale={locale} className="pd-totals"
        first={startedServed !== null && servedRunId === startedServed.runId ? initialTotals : null} />}
      // The report older than the debate says so before its button, as on the public page; a report ready since the page
      // opened marks the button.
      report={<>{report.olderLine}{headerExtras}{ready.reportDot ? <NewDot catalog={catalog} /> : null}</>}
      acts={acts}
    />
  );
  // A dig on a public page about to be moved there: the loading look, never the dig's own head first.
  if (publicMovePending) return <V4LoadingPage catalog={catalog} />;
  if (removedByCheck !== null) {
    return (
      <div className="main wide" data-removed-by-check={removedByCheck}>
        {removedByCheck === "NOTICE"
          ? <CheckRemovalNotice catalog={homeCatalog} locale={locale} countryHint={crisisCountryHint} onClose={() => window.location.assign("/?tab=yours")} />
          : <Note kind="bad" role="status">{t(catalog, "v4.makePublic.removed")}</Note>}
      </div>
    );
  }
  return (
    <div ref={stageRef} className={pageClass} style={runPhase ? UNFINISHED_ROOM : undefined} {...tabPrefix}>
      {/* 12-map.js MapRunning: while the AIs look into it, the threads run behind the page and meet at the waiting card. */}
      {runPhase ? <RunThreads stage={stageRef} /> : null}
      {/* The tab title follows the page's heading (DocumentTitle): the person's own words, not the added lines. The heading is the
          head's title; while the phone map is open the head behind it is inert, so this one, outside the inert wrapper, holds the
          title. The tab's state word (data-tab-prefix) and the one live region sit outside it too. */}
      {sheetOpen ? <h1 className="sr">{ownWords(view.question)}</h1> : null}
      <WindowNoted when={notesDone} at={windowAt} />
      {ready.announcer}
      {/* "Make public" led to a public debate: said here, by a region that stays while the mark changes under it. */}
      <p className="sr" role="status" data-made-public-said="">
        {madePublic === null ? "" : t(catalog, madePublic.because === "ALREADY" ? "v4.makePublic.alreadyPublic" : "v4.makePublic.published")}
      </p>
      {/* Task 62 (map-f4): a path that filled in between two reads, said once, politely (the title marked as AI text only when
          an AI wrote it). */}
      <p className="sr" role="status" aria-live="polite" data-paths-filled="">
        {filledTitles.map((title, at) => {
          const [before = "", after = ""] = t(catalog, "v4.paths.filled", { title: FILLED_SLOT }).split(FILLED_SLOT);
          return (
            <span key={at}>
              {at > 0 ? " " : null}
              {before}<span data-ai-generated={title.ai ? "true" : undefined}>{title.text}</span>{after}
            </span>
          );
        })}
      </p>
      {/* UI-6: while the phone map is open, everything behind it is inert (the sheet is a real modal). */}
      <div key={HEADER_FRAME} className={`mp-main m4DebBehind${runPhase ? " mp-mainRun" : ""}`} inert={sheetOpen}>
          <div className="stack g16 m4DebHeadFrame">
            {apartHead ?? <V4DebateHead
              question={ownWords(view.question)}
              // While the AIs look into it, the question is drawn as it was sent, its answers' sentences in it (the words the map's first
              // card held); the title says the person's own words.
              {...(runPhase ? { shownQuestion: firstCardQuestion(view) } : {})}
              lang={questionLocale(served?.language ?? served?.story?.language ?? null, isLocale(locale) ? locale : "en")}
              titleRef={headTitleRef}
              titleWidth={layout === "phone" ? "phone" : "wide"}
              // The four steps while the debate is asked and runs; a finished debate's report is the button under its answer.
              steps={runPhase ? <V4Steps current="map" shape="line" hrefs={{ report: reportHref }} catalog={catalog} /> : null}
              byline={byline}
              // The count is the public page's: it stands beside the public byline only.
              {...(publicCopy?.vote_count === undefined || digsStayPrivate ? {} : { votes: publicCopy.vote_count })}
              changedAfterReview={publicCopy?.changed_after_review === true}
              detailsTakenOut={publicCopy?.details_taken_out === true}
              {...(oneCompany ? { oneCompany: runPhase ? "RUNNING" as const : "DONE" as const, otherChecked } : {})}
              answerUnchecked={view.answerUnchecked === true}
              // While the debate runs there is no answer to stand above them: the owner's lines stay in the head.
              owner={runPhase ? ownerLines : null}
              catalog={catalog}
              publicCatalog={publicCatalog}
              homeCatalog={homeCatalog}
              locale={locale}
            />}
            {/* The site's AI line under the head, as on the debate's public page. */}
            {runPhase ? null : <AiNotice catalog={homeCatalog} />}
          </div>
        {/* map-f7 / map-d3 B: on the phone, where you are stays pinned under the header, with the live minimap. */}
        {/* The question's own screen is the design's phone page (its steps and its line above); every other place says where
            it is in this bar. */}
        {layout === "phone" && !storyWait && !rootShown ? (
          <V4WhereBar
            map={view}
            digs={digs}
            selected={shownSelection}
            onSelect={select}
            onOpenMap={sheetFocus.openFromHere}
            position={position}
            catalog={catalog}
          />
        ) : null}
        <div className={`mp-arrive${runPhase || !entrance ? "" : " rise"} m4DebMain`} id="page-content" tabIndex={-1}>
          {reportHid !== null && reportHid === servedRunId && publicRef === null ? <V4ReportHidIt catalog={catalog} /> : null}
          <V4WordsKept typed={wordsKept.words} onClose={wordsKept.forget} catalog={catalog} />
          {parent !== null ? (
            <Link className="link sm mp-back m4DebBack" href={levelHref(`/debates/${encodeURIComponent(parent.runId)}`, null)}>
              <I.left />
              {parent.question.length > 0 ? (
                <span>
                  {t(catalog, "v4.debate.backTo")}{" "}
                  <span className="m4DebBackQuestion">{parent.question}</span>
                </span>
              ) : <span>{t(catalog, "v4.debate.backToEarlier")}</span>}
            </Link>
          ) : null}
          {/* W4-6: a dig's map says where it sits; the top of every map, how many paths changed since the answer. */}
          {view.dig !== null && view.dig !== undefined ? (
            <V4LevelTrail level={view.dig.level} trail={trail} linkLevel={null} catalog={catalog} />
          ) : null}
          {apartShown ? null : <V4ContributionNote contribution={served?.answer.contribution} catalog={catalog} />}
          {/* Task 62 (wait-f9): while an old debate's short answer is written, the map's first card stands above the answer. */}
          {storyWait ? (
            <section className="stack g8 m4DebFirstCard" aria-label={t(catalog, "v4.debate.yourQuestion")}>
              <p className="sm mut m4Eyebrow">{t(catalog, "v4.debate.yourQuestion")}</p>
              <p className="q big m4DebStatusQuestion">{firstCardQuestion(view)}</p>
            </section>
          ) : null}
          {/* Task 62: the answer card waits for the answer (during the run the map's first card is the question). Where the answer is the
              thing the person asked for, that thing stands here in its place. */}
          {runPhase ? null : answerCard}
          {underAnswer}
          {/* report-d2: the report waiting for digs, being written or not written, in the shared waiting card. */}
          {runPhase || storyWait || apartShown ? null : report.waitCard}
          {/* dig-f19 / map-f17: once a report exists and the map moved on, the paths it does not have yet, named (that the report is
              older, and the way to a newer one, are the report button's, right under the answer). */}
          {runPhase || storyWait || map === null || apartShown ? null : (
            <V4ChangedSince
              changedSince={map.changedSince}
              // Item 21 (this side's follow-up, 9 Nov): named from the same read as the server's count, with the counted version's
              // asked-for time as a floor, never cut at a report's written time.
              changedPaths={pathsChangedSinceReport(map, report.versions)}
              digRunning={dugCounts.running + (dugCounts.waiting ?? 0) > 0}
              // Task 76l (the owner's fourth round, 6 Nov): hidden while a new report version waits or is written.
              reportStage={report.stage}
              // Held, with nothing drawn, until the first report check answers (as the report button's place is).
              reportRead={report.firstCheckAnswered}
              catalog={catalog}
              locale={locale}
            />
          )}
          {/* journey-f10 / dig-f3: "What your digs did", which is also the finished-dig notice. wait-f9 / map-f21: the
              short answer being written is said once, in the answer card, not here as well. */}
          {runPhase || storyWait || map === null || apartShown ? null : (
            <V4ChangesBar
              headline={ready.notice.headline}
              stops={ready.notice.stops}
              sinceLastVisit={hiddenNews < visitNewsCount}
              onSee={ready.notice.onSee}
              onDismiss={() => setHiddenNews(news.length)}
              // V4B-F1 (keyboard audit 2026-11-12): with nothing left of the section, focus goes on to the map's question card.
              focusAfter={firstCardHeading}
              results={pathResults(map)}
              answerOneCompany={map.answerOneCompany}
              catalog={catalog}
            />
          )}
          {/* W3-4: the deepest level offers no dig anywhere on its map; this line says so once, at the top. */}
          {canDig || digOff ? null : (
            <div className="note quiet m4DebNote m4DebDeepest" role="note"><I.info /><p className="t2">{t(catalog, "v4.nest.deepest")}</p></div>
          )}
          {/* map-f9: on the phone, the borrow notices on every screen but the question's own (it has them in its notes). */}
          {layout === "phone" && !rootShown && borrowed.length > 0 ? (
            <div className="note quiet m4DebRailUsage m4DebPhoneUsage" role="status">
              <I.info />
              <div>{borrowLines(borrowed).map((note) => <p key={note.key} className="t2 m4DebRailUsageNote">{t(catalog, note.key, note.values)}</p>)}</div>
            </div>
          ) : null}

          {/* map-f23: on the phone's "Your question", the paths looked into come right under the answer (12-map.js .mp-ph).
              Task 62: during the wait they are the waiting card's "Your paths" (in the question's screen), so not here as well. */}
          {layout === "phone" && rootShown && !runPhase && !storyWait ? (
            <V4PathList map={view} onSelect={select} catalog={catalog}>{apartShown ? null : rail("notes")}</V4PathList>
          ) : null}

          {storyWait ? null : (
          <div className={`mp-cols m4DebGrid${panelShown ? "" : " mp-colsOne"}`}>
            {layout !== "phone" ? (
              <section className={`mp-map${runPhase ? " mp-run" : ""} m4DebMapCol`} aria-label={t(catalog, "v4.debate.mapRegion")} onClickCapture={notePressedRow}>
                {/* The rounds and the one count, a line above the map (the steps are at the top of the page). */}
                {/* A dig with a page of its own: no rounds line, as it links to a report the dig does not have. */}
                {runPhase || apartShown ? null : rail("column")}
                {/* map-f10: past the map in one step, to the answer of the question open in the panel. */}
                {/* Task 62: during the wait, with the question open, there is no panel to skip to. */}
                {panelShown ? <V4SkipToAnswer onSkip={() => headingRef.current?.focus()} catalog={catalog} /> : null}
                {/* 12-map.js MapRunning: while the AIs look into it the question is the page's title, so the tree draws no
                    question card, only the waiting card in its first column. */}
                {layout === "mid" ? <V4Outline {...mapPieces} />
                  : [
                    ...(twoTrees ? [<V4MapTree key="fold" {...mapPieces} fold />] : []),
                    <V4MapTree key={treeKept.current ?? "wide"} {...mapPieces} fold={layout === "laptop"} {...(runPhase ? { questionCard: false } : {})} />
                  ]}
              </section>
            ) : null}
            {panelShown ? (
            <section
              ref={panelColRef}
              id="v4-deb-panel"
              className="mp-panelCol m4DebPanelCol"
              aria-label={t(catalog, "v4.debate.panelRegion")}
              {...(layout === "phone" ? swipe : {})}
            >
              {/* Task 62 (map-f4): what was open left the map, so the part right above it opened; said until the next selection. */}
              {digTakenBackAt !== null && digTakenBackAt === selected && shownSelection !== selected
                ? <p className="t2 m4PanelHint" role="status" data-dig-taken-back="">{t(catalog, "v4.undo.cancelled")}</p>
                : movedShown ? <p className="sm t2 m4PanelHint m4DebMoved" role="status" data-moved="">{t(catalog, "v4.paths.movedUp")}</p> : null}
              <V4Panel
                map={view}
                digs={digs}
                selected={shownSelection}
                readingLevel={readingLevel}
                linkLevel={null}
                picked={picked}
                onTogglePick={togglePick}
                onSelect={select}
                digMode={digMode}
                onDigMode={setDigMode}
                showDigModes={planTier !== "free"}
                onDig={startDig}
                {...(keepPrivateBox === undefined ? {} : { keepPrivate: keepPrivateBox })}
                {...(digsStayPrivateNote === undefined ? {} : { digsStayPrivate: digsStayPrivateNote })}
                // The dig brief before a dig of one point; Free never searches the web, so its brief may say a point needs facts.
                {...(digBriefOf === undefined ? {} : { digBrief: digBriefOf })}
                {...(servedRunId === null ? {} : { digsKeptOf: servedRunId })}
                {...(digBriefWide === undefined ? {} : { digBriefWide })}
                searchesWeb={planTier !== "free"}
                openBrief={openBrief}
                onBriefOpened={clearOpenBrief}
                onPageChanged={readMapAgain}
                onBriefLeftBehind={briefLeftBehind}
                // dig-d3: other dig buttons stay active while a dig waits; the place being dug says it is starting.
                digBusy={false}
                digRest={report.digsRest ? report.restReason : null}
                severalDigs={severalOf}
                digHeld={digHeld}
                digNote={digNote}
                digStarting={(target) => {
                  const entry = waitingDigFor(waitingDigs, servedRunId, target);
                  return entry === null ? null : <V4DigStartingLine entry={entry} onUndo={undoDig} catalog={catalog} />;
                }}
                digStartingAtTop={layout === "phone"}
                // W4-4: not on Free (owner: paid plans read added pages), and not while new starts wait for a reset.
                // A one-company debate offers no "Add to researched": its company has read each page already, so the API refuses it.
                {...(planTier === "free" || startsWait !== null || oneCompany ? {} : { onAddResearched: pressResearched })}
                researchedPresses={researchedPresses}
                roomNotice={roomNotice}
                money={money}
                digQuota={shownQuota}
                pointAngles={pointAngles}
                digPathLine={trail?.steps.at(-1)?.line ?? null}
                answerOnTop
                digOff={digOff}
                {...(choice === undefined ? {} : { choice })}
                {...(failedDigs === undefined ? {} : { failedDigs })}
                onDigCancelOutcome={onDigCancelOutcome}
                headingRef={headingRef}
                underCrumbs={ready.underCrumbs}
                openDigProgress={openDigLive.progress}
                openDigCheckedAt={openDigLive.progress !== null ? openDigLive.checkedAt : digsCheckedAt}
                // Task 62: a chosen path's one dig button and "Dig into this" on a "+ N more" item, once the answer is served.
                {...(digDeeper === undefined ? {} : { onDigDeeper: digDeeper })}
                {...(digMore === undefined ? {} : { onDigMore: digMore })}
                // Task 62: on a phone the question's own screen is the map's first card, with the waiting card under it.
                {...(layout === "phone" && runRoot !== null ? { rootExtra: runRoot } : {})}
                catalog={catalog}
                locale={locale}
              />
              {/* dig-f4: from the second pick, the tray docked at the foot of the panel column (never on a phone). */}
              {tray}
            </section>
            ) : null}
          </div>
          )}
          {runPhase || storyWait ? null : storyAfter}
        </div>
      </div>

      {/* journey-d3 / dig-f16: one bottom stack that measures itself (notes, tray, and on a phone the pinned bar). */}
      {sheetOpen ? null : (
        <V4BottomStack
          phone={layout === "phone"}
          // journey-f17 / wait-f4 (the ready-digs track): the ready note sits with the Undo notes, above the pinned bar.
          notes={<>{showNow === null ? null : <V4PageChangedLine showNow={showNow} field={fieldWrittenIn} catalog={catalog} />}{ready.note}{digNotes}{picksClearedNote}</>}
          // dig-f18: the tour's pinned "Next change › · Done" sits right above the phone's bar.
          pinned={ready.phoneTourBar}
          // dig-f4: the tray is docked in the panel column on a computer; a phone's "Your picks ▸" opens the Map sheet.
          tray={null}
          {...(picksList === null ? {} : { onOpenPicks: sheetFocus.openFromPicks })}
          picksButtonRef={sheetFocus.picksButtonRef}
          trayTitle={picksTarget !== null && picksTarget.path !== null
            ? <TitleText title={pathTitle(picksTarget.path, catalog, 40)} catalog={catalog} />
            : undefined}
          mapButtonRef={mapButtonRef}
          jobRef={barJobRef}
          goodTimeReportRef={report.goodTimeRef}
          onMap={sheetFocus.openFromMap}
          job={phoneJob}
          // Task 56c: no slim "Good time to write your report" line while the report waits for the reset (the top bar's button
          // says when, greyed).
          goodTime={goodTime && report.waitLine === null}
          reportHref={reportHref}
          {...(report.writeFromBar === undefined || apartShown ? {} : { onWriteReport: report.writeFromBar })}
          strip={layout === "phone" && !apartShown ? report.bottomStrip : null}
          // Question 18 A (Task 76j): it says, before the browser paints, whether it shows "Write my report" now.
          onReportShown={setBottomShowsReport}
          catalog={catalog}
        />
      )}

      {sheetOpen ? (
        <OutlineSheet
          onClose={closeSheet}
          footer={<>{ready.note}{digNotes}{picksClearedNote}{picksList}</>}
          catalog={catalog}
        >
          {/* The sheet opens straight at the outline. */}
          <V4Outline {...pieces} />
          {/* While the debate runs, the four steps at the sheet's foot; a finished debate's report is the button under its answer. */}
          {runPhase ? rail("steps") : null}
        </OutlineSheet>
      ) : null}
      {ask.dialogs}
      {leaveGuard.asking ? <V4LeaveQuestion onStay={leaveGuard.stay} onLeave={leaveGuard.leave} catalog={catalog} /> : null}
    </div>
  );
}

// ── Screens before the map ──────────────────────────────────────────────────────────────────────────────────────

/**
 * V4 start step, Task 76i (wait-f14, wait-f20; choose-f19's "if the map takes long"): after Start, until the debate's first run
 * read answers, the map the ask page showed: the question as it was sent and each path being looked into (b1..bn, so the run
 * map's cards come where these were), with one quiet "Starting…" under the question; nothing pulses, picks or opens a panel.
 */
/**
 * 12-map.js MapRunning (`.mp-stage.flowHost`, data-flow .3): the threads behind the map while the AIs look into it, meeting at
 * the waiting card (the design's data-flow-focus), dimmed behind the head. A canvas laid under the page's column, not a wrapper,
 * so nothing of the page is remounted when the answer comes and the threads go (the stage keeps no overflow clip either).
 */
function RunThreads({ stage }: Readonly<{ stage: RefObject<HTMLDivElement | null> }>) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const host = stage.current, cvs = canvas.current;
    if (host === null || cvs === null || typeof cvs.getContext !== "function" || cvs.getContext("2d") === null) return undefined;
    const focus = host.querySelector(".mp-wait") ?? host.querySelector(".m4MapRoot") ?? host;
    let threads: ReturnType<typeof startThreads> | null = null;
    try {
      threads = startThreads({ host, cvs, focus, lands: [], tall: false, dens: 0.3, quiet: [[".v4DebateHead", 22, 0.66], [".m4DebFirstCard > .stack", 22, 0.66]] });
    } catch {
      threads = null; // a browser without what the threads need shows the page without them
    }
    return () => threads?.destroy();
  }, [stage]);
  return <canvas ref={canvas} className="flow mp-runFlow" aria-hidden="true" />;
}

function HandOffMap({ handOff, catalog, locale }: Readonly<{ handOff: StartHandOff; catalog: MessageCatalog; locale: string }>) {
  const map = useMemo(() => buildV4PendingMap({ questionLine: handOff.questionLine, paths: handOff.paths }), [handOff]);
  return (
    <div className="mp-main m4DebMain" id="page-content" tabIndex={-1}>
      <div className="stack g16">
        <V4Steps current="map" shape="line" catalog={catalog} />
        <p className="q big mp-runQ">{ownWords(handOff.questionLine)}</p>
      </div>
      <V4PendingMap
        map={map}
        rootExtra={<State kind="wait" role="status" className="state wait m4DebNote">{t(catalog, "v4.ask.starting")}</State>}
        catalog={catalog}
        locale={locale}
      />
    </div>
  );
}

/**
 * Task 76i: the session check's view after Start (AuthGate's `checkingView`): the hand-off's map, its steps and question where
 * the map's head draws them (the redesign: the site's top bar is the shell's and always there, so no held header bar is
 * needed for nothing to move). The generic check keeps its own look.
 */
function HandOffPage(props: Readonly<{ handOff: StartHandOff; catalog: MessageCatalog; locale: string }>) {
  return (
    <div className="mp-stage m4DebPage">
      <HandOffMap {...props} />
    </div>
  );
}

/**
 * W2L-4 (the wave-2 checks) for Task 62's first card: once a paused run continues, the pause block goes. Where Continue held
 * focus, it goes to the question it was under (the first card's heading, or the map's question card), found on the page.
 */
function firstCardHeading(): HTMLElement | null {
  // 12-map.js MapRunning: while the debate runs the map has no question card, so the map's one tab stop (the card last
  // pressed, else the first path) takes the place.
  const heading = document.querySelector<HTMLElement>(".m4DebFirstCard .m4DebStatusQuestion, .m4DebMapCol .m4MapRoot, .m4Panel-root .m4PanelH2")
    ?? document.querySelector<HTMLElement>(".m4DebMapCol [data-rove][tabindex='0']");
  if (heading !== null && heading.tagName !== "BUTTON" && !heading.hasAttribute("tabindex")) heading.setAttribute("tabindex", "-1");
  return heading;
}

function StatusScreen({ problem, onRetry, askHref, catalog }: Readonly<{
  problem: LoadProblem | null;
  onRetry: () => void;
  askHref: string;
  catalog: MessageCatalog;
}>) {
  if (problem === "NOT_FOUND") {
    // 12-map.js MapNotFound: the statement card, centred.
    return (
      <Says
        icon="search"
        cls="mid m4Card m4DebStatus"
        tag="h1"
        h="h-page"
        title={<span className="m4DebStatusTitle">{t(catalog, "v4.debate.notFoundTitle")}</span>}
        text={t(catalog, "v4.debate.notFoundBody")}
        acts={<Link className="btn cta m4Btn" href={askHref}>{t(catalog, "v4.debate.askNew")}</Link>}
      />
    );
  }
  if (problem === "UNREACHABLE") {
    return (
      <Says
        icon="refresh"
        kind="bad"
        cls="mid m4Card m4DebStatus"
        tag="h1"
        h="h-page"
        title={<span className="m4DebStatusTitle">{t(catalog, "v4.debate.loadFailedTitle")}</span>}
        text={t(catalog, "v4.debate.loadFailedBody")}
        acts={<button type="button" className="btn m4Btn" onClick={onRetry}>{t(catalog, "v4.common.retry")}</button>}
      />
    );
  }
  // map-f6: the page's grey outline, never a bare "Loading…" line.
  return <V4LoadingOutline catalog={catalog} />;
}

// ── Phone pieces (D6, D7) ───────────────────────────────────────────────────────────────────────────────────────

/**
 * D7: the phone map, full screen. UI-6: a real modal — the page behind is inert, Tab stays inside, Escape closes, and
 * the picks with Clear (dig-f4: the outline is also the tray) and the dig note with its Undo live inside it while it is open.
 */
function OutlineSheet({ onClose, footer, catalog, children }: Readonly<{
  onClose: () => void;
  footer: ReactNode;
  catalog: MessageCatalog;
  children: ReactNode;
}>) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  // Focus goes back to what opened the sheet from the page (R2TIME-4, lib/v4/useSheetFocusReturn.ts): the bottom stack's
  // buttons are re-mounted when the sheet closes.
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Escape") {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== "Tab" || sheetRef.current === null) return;
    const items = [...sheetRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (item) => item.getClientRects().length > 0
    );
    const first = items[0];
    const last = items[items.length - 1];
    if (first === undefined || last === undefined) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };
  return (
    <div
      ref={sheetRef}
      className="mp-sheet m4DebSheet"
      role="dialog"
      aria-modal="true"
      aria-labelledby="v4-deb-sheet-title"
      onKeyDown={onKeyDown}
    >
      <div className="row between g12 nowrap mp-sheetHead m4DebSheetHead">
        <h2 id="v4-deb-sheet-title" className="h-sec m4DebSheetTitle">{t(catalog, "v4.debate.mapTitle")}</h2>
        <button
          ref={closeRef}
          type="button"
          className="ibtn m4Btn m4DebSheetClose"
          onClick={onClose}
          aria-label={t(catalog, "v4.debate.closeMap")}
        >
          <I.x />
        </button>
      </div>
      <div className="stack g16 mp-sheetBody m4DebSheetBody">{children}</div>
      <div className="stack g8 mp-sheetFoot m4DebSheetFoot">{footer}</div>
    </div>
  );
}
