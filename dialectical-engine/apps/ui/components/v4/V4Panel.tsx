"use client";

import { V4CancelWaiting } from "./V4CancelWaiting";
import { V4FinishedMailTick } from "./V4FinishedMailTick";
import type { CancelWaitingOutcome } from "@/lib/v4/cancelWaiting";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { cx, I, State, Tile, TrustWord as TrustChip, type Trust } from "@/components/ui/kit";
import { pointSourceTargets } from "@/lib/v4/sourceCodes";
import { formatDate, t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { aisWaitKey } from "@/lib/v4/aisWait";
import { addedLines, ownWords } from "@/lib/v4/askText";
import type { DigProgress } from "@/lib/v4/digProgress";
import { digPathsMax } from "@/lib/v4/digPathPlan";
import { digAgainTarget } from "@/lib/v4/digRetry";
import { isFinishedRewrite } from "@/lib/v4/mapModel";
import { digWords, type V4DigQuota } from "@/lib/v4/digQuota";
import { placeOf } from "@/components/v4/mapDigHelpers";
import { typicalShareLine, type MoneyLine } from "@/lib/v4/money";
import { pauseOfDig } from "@/lib/v4/monthPause";
import { draftTarget, isPointDigTarget, mainQuestionTarget, type PickRefusal } from "@/lib/v4/suggestions";
import type { V4PointAngleChoice } from "@/lib/v4/usePointAngles";
import { levelHref } from "@/lib/v4/storage";
import { partSettledKey, pointBasisKey, pointReasonsKey, SAME_COMPANY_MARK_KEY, whyOpenKey } from "@/lib/v4/oneCompany";
import { countTrust, pointWasChecked } from "@/lib/v4/trust";
import {
  DIG_MODES,
  TRUST_WORDS,
  type DigBriefChoice,
  type DigMode,
  type DigTarget,
  type DigView,
  type ReadingLevel,
  type TrustBasis,
  type TrustCounts,
  type TrustWord,
  type V4Branch,
  type V4DigPick,
  type V4Map,
  type V4MoreItem,
  type V4OpenQuestion,
  type V4Path,
  type V4Point,
  type V4Selection
} from "@/lib/v4/types";
import { cardLabel, digQuestionIsAi } from "@/lib/v4/mapLooks";
import { digBoxKey } from "@/lib/v4/beforeStartId";
import { briefFallbackOf } from "@/lib/v4/digBrief";
import { V4DigBrief } from "@/components/v4/V4DigBrief";
import { textLangOf } from "@/components/debateTextLang";
import { V4PathSettledList } from "@/components/v4/V4EndGame";
import { V4KeepPrivateBox, V4OnlyYouNote, type DigsStayPrivate } from "@/components/v4/V4KeepPrivateBox";
import { V4TypedTextNote } from "@/components/v4/V4TypedTextNote";
import type { DigBriefWide } from "@/lib/v4/digBriefWide";
import { closeDigKept, digWordsOf, keepDigWords, reopenedDigBox, reopensDigBox, useDigKeptVersion } from "@/lib/v4/digKept";
import type { DigTypedWords } from "@/lib/v4/digUndo";
import type { ReadPageAgain } from "@/lib/v4/pageRedraw";
import type { DigCards } from "@/lib/v4/useDigCards";
import { focusInPlace } from "@/lib/v4/useFocusHandOff";
import { openPointPathOf, type DigBriefRequest } from "@debateai/contract";
import {
  branchIsTheirs,
  digFor,
  digNote,
  digsUnder,
  digTitle,
  digWorking,
  OpenWord,
  openNote,
  pathTitle,
  pickClosed,
  resolveSelection,
  rootPanelOpen,
  shortText,
  TitleText,
  undugOpen,
  viaKeyboard,
  type ResolvedSelection,
  type Title
} from "./V4MapTree";
import { V4FullAnswerFold } from "./V4AnswerCard";
import { cardsOfPlace, V4DigCards } from "./V4DigCards";
import { V4DigFailed, type V4FailedDigs } from "./V4DigFailed";
import {
  DigButtonWords, digsApart, digShareLine, labelParts, pickName, pickReasonPlaces, refusalLine, V4DigCompose, V4MoneyLines, V4MorePickRows, V4PickReason,
  type V4DigChoice
} from "./V4DigSuggest";
import { V4MonthPause } from "./V4MonthPause";
import { V4PointAngles } from "./V4PointAngles";
import { V4ShareChange } from "./V4ShareChange";
import { digResultOf, pathRewriteState, V4DigPageIntro, V4DigResult, V4PathRewrite, V4PointOfView, V4WhatChanged } from "./V4PathRewrite";
import { V4DigGaveBack } from "./V4DigGaveBack";
import { V4PanelHeading, V4PointTeasers } from "./V4AnswerTeasers";
import { cardResultOfDig, digViewResult } from "@/lib/v4/digResult";
import { V4DigRunning } from "./V4DigRunning";
import { dotParts, PanelFold, V4OtherPages, V4SearchNote, V4SourcesFold, V4WebNoteLine, type V4ResearchedPress } from "./V4Sources";
import { V4TrustBar } from "./V4TrustBar";
import { V4CallsFold } from "./V4Calls";
import { digCallCounts, pathCallCounts, useRunCalls } from "@/lib/v4/runCalls";

/*
 * V4 initial (2026-10-28): what one question on the map knows (D3 panel), always in the same order: where you are,
 * the question, the answer here so far, the bar, the points in the four trust words, then where to dig and the dig
 * button. Points no second AI checked are only counted (decision 6). The reading level decides how much each point
 * says. Nothing here fetches or stores anything.
 * Perplexity plan W2-6 (2026-10-30): each point shows its sources at every reading level (V4Sources.tsx); the question
 * shows the debate's web note (Free, a failed search, switched off) and a path its own search note, above the points;
 * a path then lists the other pages its search found, each with "Add to researched" (W4-4) where it is offered.
 * Dig model revision W4-6: a path a dig rewrote shows its rewrite under its new text (V4PathRewrite.tsx); a dig's own page
 * says what it looked into and the path it rewrote in place of a short answer (a dig writes no story, owner Q-D13), then its
 * answer text and its points as usual; a dig's panel says what became of its rewrite, or that it is paused at the month wall.
 * Screen review fixes (owner picks, 3 Nov): the first group with points opens (map-f1); a long suggestion list gets "Skip
 * to the dig button" (dig-f24); "Nothing is open here" goes when suggestions follow (dig-f33); a dig's way back to its path
 * names the path and waits until the dig is done (dig-f13); a waiting dig says so only after 10 seconds (dig-f28).
 * Owner review 3 Nov (wait-f2, public-f16, wait-f18, dig-f12): a paused dig's panel shows the one pause block (with
 * Continue once the server says its month has reset), and a dig that did not finish its reason and "Try this dig again".
 * Wave 2 (map-d4 A, map-f14, dig-f22): evidence first, each finding's sources folded into one line and "Other pages found"
 * folded; "Skip to the dig button" near the top; the dig block pinned to the panel's foot on a computer; one pick reads
 * "Dig into this" (question 1 B), and "Your question" digs the picks it lists; a greyed pick box has its reason right above it.
 * Owner review 3 Nov (dig-d1 B, dig-f32): a dig at work shows its own running panel (V4DigRunning: the waiting card, the
 * steps and checked findings when the server reports them, the path's text now); a finished dig opens with the same result
 * box as the path it rewrote, its bar in words only, "Open this dig's map" below.
 * V4 start step, Task 61 (wait-d1, journey-f1, map-f4): a chosen path's panel says first what it asks, what it brings
 * together (every viewpoint) and the person's own words (theirs, never marked as AI text), the same during the wait and after,
 * so nothing moves when the path fills in; then, while it is looked into, where its findings will show; once filled in, its
 * answer so far, its trust word, what changed, the point-of-view line and its findings. While the debate runs nothing digs.
 * "+ N more to explore" lists the menu paths left out, each one to dig into once the answer is ready; the question's panel
 * lists what the AIs also raised that no path took.
 * V4 start step, Task 76k (the owner's answers of 5 Nov): "Your question" offers "Go to them · Clear them" beside its line
 * when the picks wait on a path (question 26 A); at Plain words a point a second AI checked that has no sources gets the
 * folded "From the AIs' own knowledge · checked by a second AI" line, which opens its check line (question 27 A); the
 * dates under a point are long, with the year, day first in English (questions 4 A and 5 B).
 * The redesign (28 Nov 2026, build/app/screens/12-map.js `pathPanel` / `digPanel`): the panel is the design's `.mp-panel`:
 * the where-you-are line (`.mp-crumb`), the kind word and the heading, then `.mp-sec` sections; the findings are one fold per
 * trust word whose head is the trust word itself; each pick box is the design's drawn box beside its words; the dig block is
 * the panel's foot (`.mp-pFoot`: the orange tile and "How far to dig", the two choices as tabs, the chosen one's hint, the
 * orange button and the share line beside it), pinned to the foot of the screen while the panel is taller than it.
 */

/** The design's trust chip for a trust word. */
const TRUST_KIND: Readonly<Record<TrustWord, Trust>> = { SURE: "sure", SURE_FOR_CASE: "case", STILL_ARGUED: "argued", DIDNT_HOLD: "failed" };

/** A catalogue line that starts with the star ("★ A good place to start."): the star in the design's colour, then the words. */
function StarLine(props: Readonly<{ text: string; className?: string }>) {
  const words = props.text.replace(/^\s*★\s*/u, "");
  return (
    <p className={cx("sm b", props.className)}>
      <span className="mp-star" aria-hidden="true">★</span> {words}
    </p>
  );
}

type PanelProps = Readonly<{
  map: V4Map;
  digs: readonly DigView[];
  selected: V4Selection;
  /** How much each point says (display only). */
  readingLevel: ReadingLevel;
  /**
   * R2REG-5: the level links carry — only one the person chose (null: none). Left out, links carry `readingLevel`
   * as before.
   */
  linkLevel?: ReadingLevel | null;
  picked: ReadonlySet<string>;
  onTogglePick: (openQuestionId: string) => void;
  onSelect: (selection: V4Selection, viaKeyboard: boolean) => void;
  digMode: DigMode;
  onDigMode: (mode: DigMode) => void;
  /** Owner N13: false on Free, which has no Quick look / Thorough choice (every Free dig is a quick look). */
  showDigModes?: boolean;
  /** A dig of `target`; `brief`: started from its brief, whose question it then asks. */
  onDig: (target: DigTarget, brief?: DigBriefChoice) => void;
  /**
   * The author's map of their public debate, offered to keep a dig private: the page's one tick per place, which the dig block's box shows
   * and sets (the page reads it at every press). Absent: no box.
   */
  keepPrivate?: Readonly<{
    tickedFor: (target: DigTarget) => boolean; onTick: (target: DigTarget, on: boolean) => void;
    /** The key of the dig a box is for, and holding it while the box shows it (V4KeepPrivateBox `hold`). */
    keyOf: (target: DigTarget) => string; hold: (key: string) => () => void;
  }>;
  /** Every dig from this page stays private: said under each dig button. Absent: today's page. */
  digsStayPrivate?: DigsStayPrivate;
  /**
   * The dig brief: which point the server reads for a dig of `target` (null: none, the dig goes as before). Present: "Dig here" on one
   * point shows the brief first (components/v4/V4DigBrief.tsx), and the dig starts only from its Start. Absent: no brief anywhere.
   */
  digBrief?: (target: DigTarget) => DigBriefRequest | null;
  /** The debate its dig boxes are of (lib/v4/beforeStartId.ts digBoxKey), kept in this tab over a reload. Absent: a brief names no box, and none is kept. */
  digsKeptOf?: string;
  /** How wide in the brief of a dig of `target`: one path for each candidate beside one path (undefined: one path only). */
  digBriefWide?: (target: DigTarget) => DigBriefWide | undefined;
  /** This person's plan searches the web (Free never does): the brief then says nothing about facts. */
  searchesWeb?: boolean;
  /**
   * The phone's pinned bar asks for the brief of a place (mapDigHelpers.ts placeOf) from outside the panel: the block of that place
   * opens its brief once per request (`at` tells two presses apart). Absent: only the block's own button opens it.
   */
  openBrief?: Readonly<{ place: string; at: number }> | null;
  /** The block answered `openBrief`: the page clears it, so a block drawn again later does not open the brief again for the same press. */
  onBriefOpened?: () => void;
  /** A brief was refused because this map of a public debate is out of date: the page reads it again and redraws (useDigQueue onPageChanged). */
  onPageChanged?: ReadPageAgain;
  /** The redrawn map no longer holds the place that brief was for: the reason, for the site's note, with what was typed in it. */
  onBriefLeftBehind?: (target: DigTarget, message: string, typed: readonly DigTypedWords[]) => void;
  digBusy: boolean;
  /**
   * V4 screen review (3 Nov 2026), report-d2: while the report waits for digs or is written, every dig button here rests
   * with this quiet reason ("Digging opens again when your report is written."). Absent or null: as before.
   */
  digRest?: string | null;
  /**
   * A press on this target that starts several digs, a dig for each card (null: one dig), and why they do not fit now (`full`; null: they do).
   * `links`: those cards may be linked, in their list; else it is said that they cannot be.
   */
  severalDigs?: (target: DigTarget) => Readonly<{ full: string | null; links?: true }> | null;
  /** Why a dig of the ticked cards cannot start as they are (more paths than one dig looks into); null: it can. */
  digHeld?: (target: DigTarget) => string | null;
  /** What a dig costs beside its share, said before the press (an AI writes a joined path first); null: nothing. */
  digNote?: (target: DigTarget) => string | null;
  /**
   * The line for a dig of this place still in its Undo window ("Your dig starts in a few seconds. You can
   * still undo it. [Undo]"), or null when none waits there. While it shows, this place's dig button does nothing more.
   * Absent: as before.
   */
  digStarting?: (target: DigTarget) => ReactNode | null;
  /** dig-d3 B (phone): a path's starting line sits under the path's text, at the top of its screen, not by the button. */
  digStartingAtTop?: boolean;
  roomNotice?: ReactNode;
  /** W4-4: "Add to researched" on one of a path's other pages; absent where it is not offered (Free, new starts waiting for a reset). */
  onAddResearched?: (pathId: string, pageRef: string) => void;
  /** W4-4: what the page knows of a press before the answer says so, by page. */
  researchedPresses?: ReadonlyMap<string, V4ResearchedPress>;
  /** W3-4: choosing what to dig (suggestions, edits, own view, the one-path rule, "Dig here too", the deepest level). */
  choice?: V4DigChoice;
  /** W3-4: the money lines before a dig (its share of today; new starts waiting for the reset). Never a price. */
  money?: readonly MoneyLine[];
  /**
   * Owner's screen review (3 Nov): the dig buttons' quota words (lib/v4/digQuota.ts): each button's own share or, while
   * new digs wait for a reset, its reset time and the line saying why; the period by the switch. Absent: the words alone.
   */
  digQuota?: V4DigQuota;
  /**
   * A point's angles (lib/v4/usePointAngles.ts): the path's suggestions that rest on a still-argued point, the ones ticked, and
   * what its dig button digs with them. Absent: a point digs alone, as before.
   */
  pointAngles?: V4PointAngleChoice;
  /** W4-6: on a dig's own map, the line of the path it dug, on the map above (null: not known yet, or no path). */
  digPathLine?: string | null;
  /**
   * Owner review 3 Nov (wait-f18, dig-f12): what a dig that did not finish says and offers (its reason, "Try this dig
   * again", "This keeps failing…"). Absent: its panel says only that it did not finish, as before.
   */
  failedDigs?: V4FailedDigs;
  /** Told what a press of Cancel on a waiting dig came to; absent: no Cancel. */
  onDigCancelOutcome?: (childRunId: string, outcome: CancelWaitingOutcome) => void;
  /**
   * map-d1 (3 Nov): the answer stands in its own card above the map (V4AnswerCard), so the panel of "Your question" shows
   * the evidence, not a second copy of the answer. Absent or false: the panel shows the answer as before.
   */
  answerOnTop?: boolean;
  /**
   * A dig that keeps a page of its own (lib/v4/digApart.ts) offers no dig from its map: where a dig button would be, nothing is drawn
   * (not the deepest level's line, which would not be true). Absent or false: as before.
   */
  digOff?: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  /**
   * V4 screen review (3 Nov 2026): what sits right under the where-you-are line — map-f19's "Since you last looked:
   * Confirmed" and, on a computer, dig-f18's pinned "Next change › · Done" during the changes tour. Absent: nothing.
   */
  underCrumbs?: ReactNode;
  /**
   * dig-d1 B (3 Nov): what the server reported of the OPEN dig's steps and checked findings while it works (the page reads it
   * for the dig whose panel is open, lib/v4/useDigProgress.ts). Absent or null: the running dig shows the one calm line.
   */
  openDigProgress?: DigProgress | null;
  /** When the open dig was last checked (the waiting card's reduced-motion "Still working · checked 14:09"). Absent: none. */
  openDigCheckedAt?: number | null;
  /**
   * V4 start step, Task 61: a chosen path's one dig button digs deeper into that path through this (the page's shared Undo
   * note, Task 62). Absent: that button digs as every path's does (`onDig`).
   */
  onDigDeeper?: (pathId: string, brief?: DigBriefChoice) => void;
  /** Task 61: "Dig into this" on a "+ N more to explore" item, once the answer is ready. Absent: the list offers no dig. */
  onDigMore?: (item: V4MoreItem) => void;
  /**
   * V4 start step, Task 62 (wait-d1, journey-d2): what the question's own screen shows first while the debate runs (on a phone,
   * where the map's first card is this screen: the waiting card, the lines and "Your paths"); after the answer, the carry-on
   * line. Absent: nothing.
   */
  rootExtra?: ReactNode;
  catalog: MessageCatalog;
  locale: string;
}>;

function basisLine(point: V4Point, catalog: MessageCatalog, locale: string): string | null {
  if (point.basis === null) return null;
  if (point.basis === "AGREED_BUT_DATED") {
    return point.asOf === null
      ? t(catalog, "v4.basis.AGREED_BUT_DATED.noDate")
      // Questions 4 A and 5 B (owner, 5 Nov): the long form with the year, day first in English ("28 October 2026").
      : t(catalog, "v4.basis.AGREED_BUT_DATED", { date: formatDate(locale, point.asOf, { dateStyle: "long" }) });
  }
  const key = pointBasisKey(point);
  return key === null ? null : t(catalog, key);
}

/**
 * Question 27 A (owner, 5 Nov): the bases a second AI's check gave the point (it agreed, agreed but the point may be dated,
 * or disagreed). Not one it could not check, nor the debate's own word on a path that fell, nor a point resting on a page
 * this debate looked up.
 */
const SECOND_AI_CHECKED: ReadonlySet<TrustBasis> = new Set<TrustBasis>([
  "LOOKED_UP_AND_AGREED", "ARGUED_AND_AGREED", "AGREED_BUT_DATED", "DISPUTED"
]);

/**
 * What is listed under one point's words, opened from its teaser (V4PointTeasers): its basis line, the reasons (Expert), its sources folded
 * (each item with the id its code in the words links to, `scope`), the own-knowledge line (Plain) and what answered it (Expert, Didn't hold).
 * Null when nothing is.
 */
function pointMore(props: Readonly<{ point: V4Point; word: TrustWord | null; level: ReadingLevel; scope: string; catalog: MessageCatalog; locale: string;
  oneCompany?: boolean }>): ReactNode {
  const { point, word, level, catalog } = props;
  const basis = level === "plain" ? null : basisLine(point, catalog, props.locale);
  // Question 27 A: at Plain words a point a second AI checked that has no sources gets one folded grey line, the twin of
  // a sourced point's "From iea.org ▸"; opened, it shows the check line the other levels show.
  const ownKnowledge = level === "plain" && (point.sources ?? []).length === 0 && point.basis !== null && SECOND_AI_CHECKED.has(point.basis)
    ? basisLine(point, catalog, props.locale)
    : null;
  // A point with the grey mark has no check line of its own to open: its own-knowledge line stands plain, not folded. A running debate's
  // points do not say yet what they rest on (`sources` is absent), so nothing is said of it there.
  const greyKnowledge = level === "plain" && point.sources !== undefined && point.sources.length === 0 && point.mark !== undefined;
  const knowledgeWords = dotParts(t(catalog, point.sameCompany === true ? "v4.web.ownKnowledgeSameCompany" : "v4.web.ownKnowledge")).join(", ");
  const reasons = level === "expert" ? point.reasons.filter((reason) => reason.trim().length > 0) : [];
  const answeredBy = level === "expert" && word === "DIDNT_HOLD" && point.answeredBy !== null ? point.answeredBy : null;
  if (basis === null && reasons.length === 0 && (point.sources ?? []).length === 0 && ownKnowledge === null && !greyKnowledge && answeredBy === null) return null;
  return (
    <>
      {basis !== null ? <p className="sm t2 m4PanelBasis">{basis}</p> : null}
      {reasons.length > 0
        ? (
          <div className="stack g4 m4PanelReasons">
            <span className="sm b m4PanelSmallHead">{t(catalog, pointReasonsKey(point))}</span>
            <ul className="mp-pList sm t2" data-ai-generated="true">
              {reasons.map((reason, index) => <li key={index}>{reason}</li>)}
            </ul>
          </div>
        )
        : null}
      {/* map-d4 A: the sources folded into one line under the point; open, each page in full. */}
      <V4SourcesFold sources={point.sources} catalog={catalog} locale={props.locale} anchorScope={props.scope} {...(props.oneCompany === true ? { oneCompany: true } : {})} />
      {ownKnowledge === null ? null : (
        <PanelFold inline="sm" className="m4SourcesFold m4OwnKnowledge" headClassName="m4SourcesFoldLine" head={knowledgeWords}>
          <p className="t2 m4PanelBasis">{ownKnowledge}</p>
        </PanelFold>
      )}
      {greyKnowledge ? <p className="sm t2 m4PanelBasis">{knowledgeWords}</p> : null}
      {answeredBy === null
        ? null
        : (
          <p className="sm t2 m4PanelBasis">
            <span className="b m4PanelSmallHead">{t(catalog, "v4.panel.answeredBy")}</span>{" "}
            <span data-ai-generated="true">{answeredBy}</span>
          </p>
        )}
    </>
  );
}

/**
 * The points in the four trust words, as folded groups; only groups with points. map-f1: the first group that has points
 * is open at first, in the words' order (Sure, then Sure for the case named, then Still argued), so a debate with no
 * "Sure" (every Free one, older ones) never opens on folded headings only; "Didn't hold" always starts folded. The points only an AI of
 * the writer's own company checked, and agreed with, follow in a grey group of their own, open at first when no word's group is.
 * Exported for the public page (public-d1 A, owner review 3 Nov), which reads a path's findings the same way.
 */
export function PointGroups(props: Readonly<{
  points: readonly V4Point[]; level: ReadingLevel; catalog: MessageCatalog; locale: string;
  /** What closes the section (the design's "Some points were not checked by a second AI." line). */
  after?: ReactNode;
  /** Only AIs from one company took part: its quotes say so (V4SourceList). */
  oneCompany?: boolean;
}>) {
  const headId = useId();
  const groups = [
    ...TRUST_WORDS.map((word) => ({ key: word as string, word: word as TrustWord | null, says: `v4.trust.${word}`,
      points: props.points.filter((point) => point.trust === word) })),
    { key: "SAME_COMPANY", word: null, says: SAME_COMPANY_MARK_KEY as string, points: props.points.filter((point) => point.mark === "SAME_COMPANY_AGREED") }
  ].filter((group) => group.points.length > 0);
  if (groups.length === 0) return null;
  const opened = groups.find((group) => group.word !== "DIDNT_HOLD")?.key ?? null;
  return (
    <section className="mp-sec m4PanelGroups" aria-labelledby={headId}>
      {/* map-d4 A (the drawn option): the findings come first under one heading, "What we found". */}
      <h3 className="h-sec row g8 m4PanelH3" id={headId}>
        {t(props.catalog, "v4.panel.found")} <span className="aiBadge sm" aria-hidden="true">AI</span>
      </h3>
      <div>
        {groups.map((group) => (
          <PanelFold
            key={group.key}
            className={`m4PanelGroup m4PanelGroup${group.key}`}
            defaultOpen={group.key === opened}
            head={(
              <TrustChip kind={group.word === null ? "check" : TRUST_KIND[group.word]}>
                {t(props.catalog, "v4.panel.group", { word: t(props.catalog, group.says), count: group.points.length })}
              </TrustChip>
            )}
          >
            {/* V 2026-12-13: each point a numbered teaser (the answer's design); a code in its words links to its source. */}
            <V4PointTeasers
              className="m4PanelTz m4PanelPoints"
              points={group.points.map((point) => {
                const scope = `pt-${point.id}`;
                return {
                  key: point.id,
                  text: point.text,
                  targets: pointSourceTargets(scope, point.sources),
                  more: pointMore({ point, word: group.word, level: props.level, scope, catalog: props.catalog, locale: props.locale,
                    ...(props.oneCompany === true ? { oneCompany: true } : {}) }),
                  className: `m4PanelPoint m4PanelPoint${group.key}`,
                  textClassName: "m4PanelPointText"
                };
              })}
            />
          </PanelFold>
        ))}
      </div>
      {props.after}
    </section>
  );
}

/** Breadcrumb: every part but the last can be clicked. */
function Crumbs(props: Readonly<{ resolved: ResolvedSelection; map: V4Map; onSelect: PanelProps["onSelect"]; catalog: MessageCatalog }>) {
  const { resolved, onSelect, catalog } = props;
  const parts: { id: V4Selection; title: Title }[] = [
    { id: "root", title: { text: t(catalog, "v4.panel.crumbRoot"), ai: false, more: 0 } }
  ];
  if (resolved.kind === "path") parts.push({ id: `path:${resolved.path.id}`, title: pathTitle(resolved.path, catalog, 40) });
  if (resolved.kind === "open") {
    if (resolved.path !== null) parts.push({ id: `path:${resolved.path.id}`, title: pathTitle(resolved.path, catalog, 40) });
    parts.push({ id: `open:${resolved.question.id}`, title: { text: shortText(resolved.question.text, 40), ai: true, more: 0 } });
  }
  if (resolved.kind === "dig") {
    if (resolved.home.path !== null) {
      parts.push({ id: `path:${resolved.home.path.id}`, title: pathTitle(resolved.home.path, catalog, 40) });
    }
    parts.push({ id: `dig:${resolved.dig.link.childRunId}`, title: digTitle(resolved.dig, catalog, 40, props.map) });
  }
  if (resolved.kind === "more") parts.push({ id: "more", title: { text: t(catalog, "v4.paths.moreHeading"), ai: false, more: 0 } });
  return (
    // The design's line of parents, each followed by its chevron; the part open now is the heading right below, so it is
    // said to screen readers only.
    <nav className="mp-crumb sm m4PanelCrumbs" aria-label={t(catalog, "v4.panel.crumbsLabel")}>
      <ol className="mp-pCrumbs">
        {parts.map((part, index) => {
          const last = index === parts.length - 1;
          return (
            <li key={part.id} className={last ? "sr" : undefined}>
              {last
                ? <span aria-current="location"><TitleText title={part.title} catalog={catalog} /></span>
                : (
                  <>
                    <button
                      type="button"
                      className="mp-pCrumb m4Link"
                      onClick={(event) => onSelect(part.id, viaKeyboard(event))}
                    >
                      <TitleText title={part.title} catalog={catalog} />
                    </button>
                    <I.right />
                  </>
                )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Section(props: Readonly<{ title: string; children: ReactNode; className?: string }>) {
  return (
    <section className={cx("mp-sec m4PanelSection", props.className)}>
      <h3 className="h-sec m4PanelH3">{props.title}</h3>
      {props.children}
    </section>
  );
}

function DigLinkRow(props: Readonly<{ dig: DigView; map: V4Map; onSelect: PanelProps["onSelect"]; catalog: MessageCatalog; locale: string }>) {
  const { dig } = props;
  const working = digWorking(dig) && dig.pausedUntil === undefined;
  const paused = pauseOfDig(dig) !== null;
  return (
    <li>
      <button
        type="button"
        className="rowLink mp-pRow m4PanelRowBtn"
        onClick={(event) => props.onSelect(`dig:${dig.link.childRunId}`, viaKeyboard(event))}
      >
        <span className="mp-pRowB">
          <TitleText className="b m4PanelRowTitle" title={digTitle(dig, props.catalog, 70, props.map)} catalog={props.catalog} />
          <span className={`state ${paused || dig.waitsForAis !== undefined ? "wait" : working ? "run" : dig.state === "FAILED" ? "bad" : "done"} m4MapNote`}>
            <i aria-hidden="true" /><span>{dotParts(digNote(dig, props.catalog, props.locale, props.map.oneCompany === true, props.map.answerOneCompany)).join(" ")}</span>
          </span>
        </span>
        <I.right />
      </button>
    </li>
  );
}

/**
 * "Where to dig from here": the open questions under this selection (pick box + a button that opens it), then digs.
 * dig-f33: `emptyKey` null says nothing when nothing is open (the path's own suggestions follow, under "Choose what to
 * dig"); with no digs either, the section is left out rather than shown as a bare heading.
 */
function WhereToDig(props: Readonly<{
  open: readonly V4OpenQuestion[];
  digs: readonly DigView[];
  emptyKey: "v4.panel.noOpenRoot" | "v4.panel.noOpenPath" | null;
  panel: PanelProps;
  /** V4 start step, Task 62 (spec §2.5): the main question's "+ N more" picks, listed first; absent: none. */
  more?: readonly V4DigPick[];
  /**
   * Question 26 A (owner, 5 Nov): on "Your question", "Go to them · Clear them" right under the line that says the picks
   * wait on a path, as every path offers them. Absent or false: the line alone (a path offers both in "Choose what to dig").
   */
  picksGo?: boolean;
  /** The place's cards as the ticked list, first; `open` is then what no tick can take. */
  list?: ReactNode;
}>) {
  const { panel, emptyKey, list } = props;
  if (props.open.length === 0 && props.digs.length === 0 && emptyKey === null && list === undefined) return null;
  const choice = panel.choice;
  // Only picks waiting on a path: picks on "Your question" itself have nowhere else to go.
  const place = props.picksGo === true && choice !== undefined && choice.draft.group !== null ? choice.picksPlace ?? null : null;
  const moreRows = panel.choice === undefined || props.more === undefined
    ? null
    : <V4MorePickRows picks={props.more} choice={panel.choice} catalog={panel.catalog} />;
  const hasMore = moreRows !== null && (props.more ?? []).some((pick) => pick.kind === "MORE") && panel.choice?.canDig === true
    && panel.choice.onToggleMainPick !== undefined;
  // dig-f22: the visible reason sits right above the first box greyed for it (each question is its own group here, since
  // the main question's list can hold the starred question of a path beside its own). Independent review (Task 76k): on a
  // path debate the "+ N more" rows come first, so when they are greyed the line (with question 26 A's buttons) sits above
  // them, once, and not again above an open question greyed for the same reason. Task 79 review: each of those rows would be
  // a path of the dig, so the line asks as V4MorePickRows does (makesPath: a dig at its most paths says the dig's own reason).
  const morePicked = new Set((choice?.draft.picks ?? []).map((pick) => pick.key));
  const moreReason = hasMore && choice !== undefined && choice.draft.picks.length > 0
    && (props.more ?? []).some((pick) => pick.kind === "MORE" && !morePicked.has(pick.key))
    ? choice.refusalFor(null, true)
    : null;
  const reasons = new Map([...pickReasonPlaces(
    props.open.map((question) => ({ key: question.id, path: null, open: [question], suggestions: false })), panel.picked, panel.choice
  )].filter(([, found]) => found.reason !== moreReason));
  /** The reason line, and right under it question 26 A's two buttons when the picks wait on a path. */
  const reasonRows = (reason: PickRefusal, key: string): ReactNode[] => (choice === undefined ? [] : [
    <li key={`reason/${key}`} className="mp-pRowWide m4PanelReasonRow">
      <V4PickReason reason={reason} choice={choice} paths={panel.map.paths} catalog={panel.catalog} />
    </li>,
    // Question 26 A: the path's own two buttons and words (V4DigCompose), on a row of their own under the line.
    reason !== "OTHER_PATH" || place === null ? null : (
      <li key={`picks/${key}`} className="mp-pRowWide row g8 m4PanelReasonRow m4SugElsewhereActions">
        <button type="button" className="btn out sm m4Btn" onClick={() => place.onGo()}>{t(panel.catalog, "v4.suggest.goToPicks")}</button>
        <button type="button" className="btn out sm m4Btn" onClick={() => choice.onClear()}>{t(panel.catalog, "v4.suggest.clearPicks")}</button>
      </li>
    )
  ]);
  // Where two or more cards of the main question can be ticked: what a tick means. The ticked list says it itself.
  const several = choice?.canDig === true && props.more !== undefined
    && props.open.filter((question) => question.pathId === null && question.stillOpen === undefined).length + (hasMore ? props.more.length : 0) > 1;
  return (
    <Section title={t(panel.catalog, "v4.panel.whereToDig")}>
      {several && choice.cardsApart === true ? <p className="sm t2 m4PanelHint" data-several-each="">{t(panel.catalog, "v4.cards.each")}</p> : null}
      {several && choice.cardsApart !== true && list === undefined && choice.refusalFor(null) !== "OTHER_PATH" ? <p className="sm t2 m4PanelHint" data-each-card="">{t(panel.catalog, "v4.suggest.eachCard")}</p> : null}
      {list}
      {props.open.length === 0 && !hasMore
        ? (emptyKey === null ? null : <p className="t2">{t(panel.catalog, emptyKey)}</p>)
        : (
          <ul className="mp-pRows m4PanelRows">
            {hasMore && moreReason !== null ? reasonRows(moreReason, "+more") : null}
            {hasMore ? moreRows : null}
            {props.open.flatMap((question) => {
              const picked = panel.picked.has(question.id);
              const reason = reasons.get(question.id);
              return [
                ...(reason === undefined ? [] : reasonRows(reason.reason, question.id)),
                <li key={`${question.pathId ?? "root"}/${question.id}`} className="mp-pOpen m4PanelOpenRow m4Ground m4GroundOPEN">
                  {/* The design's drawn box beside the question's words (k.chk); the words open the question in the panel. A point a
                      dig left open has none: it is dug through its path. */}
                  {question.stillOpen !== undefined ? <span className="m4PanelPick" aria-hidden="true" /> : <PanelPickBox
                    question={question}
                    picked={picked}
                    onTogglePick={panel.onTogglePick}
                    catalog={panel.catalog}
                    {...(panel.choice === undefined ? {} : { choice: panel.choice })}
                  />}
                  <button
                    type="button"
                    className="mp-pOpenB mp-pOpenBtn m4PanelRowBtn"
                    onClick={(event) => panel.onSelect(`open:${question.id}`, viaKeyboard(event))}
                  >
                    {question.star ? (
                      <span className="sm b m4MapStarWords">
                        <span className="mp-star m4MapStar" aria-hidden="true">★</span> {t(panel.catalog, "v4.map.starHint")}
                      </span>
                    ) : null}
                    <span className="m4PanelRowTitle" data-ai-generated="true">{shortText(question.text, 120)}</span>
                    <span className="row g8 sm m4MapNote">
                      <span className="b"><OpenWord catalog={panel.catalog} /></span>
                      <span className="mut">{openNote(question, picked, panel.choice, panel.catalog)}</span>
                    </span>
                  </button>
                </li>
              ];
            })}
          </ul>
        )}
      {props.digs.length > 0
        ? (
          <>
            <h4 className="sm b m4PanelSmallHead">{t(panel.catalog, "v4.panel.digsHere")}</h4>
            <ul className="mp-pRows m4PanelRows">
              {props.digs.map((dig) => (
                <DigLinkRow key={dig.link.childRunId} dig={dig} map={panel.map} onSelect={panel.onSelect} catalog={panel.catalog} locale={panel.locale} />
              ))}
            </ul>
          </>
        )
        : null}
    </Section>
  );
}

/**
 * One open question's pick box in the panel, drawn as the design's box (k.chk) over a real, visually hidden checkbox; closed
 * (its reason read aloud) when it cannot join the picks, as on the map.
 */
function PanelPickBox(props: Readonly<{
  question: V4OpenQuestion; picked: boolean; onTogglePick: (openQuestionId: string) => void; catalog: MessageCatalog; choice?: V4DigChoice;
}>) {
  const closed = pickClosed(props.question, props.picked, props.choice);
  const reason = closed === null || closed.reason === null || props.choice === undefined
    ? null
    : refusalLine(closed.reason, props.choice.planTier, props.catalog);
  return (
    <label className={cx("chk m4PanelPick", props.picked && "on")}>
      <input type="checkbox" className="sr" checked={props.picked} disabled={closed !== null} onChange={() => props.onTogglePick(props.question.id)} />
      <span className="chkBox" aria-hidden="true"><I.tick /></span>
      <span className="sr">
        {pickName(shortText(props.question.text), digsApart(props.choice, props.question.pathId), props.catalog)}
        {reason === null ? null : ` ${reason}`}
      </span>
    </label>
  );
}

/** W3-4: at the deepest level the dig button is replaced by this line (label 5.5). */
function DeepestLine(props: Readonly<{ catalog: MessageCatalog }>) {
  return (
    <div className="note quiet m4PanelDeepest" role="note">
      <I.info />
      <p className="t2">{t(props.catalog, "v4.nest.deepest")}</p>
    </div>
  );
}

/**
 * dig-f24 / map-d4 A: "Skip to the dig button" near the top of a panel that has one, above the findings and any long
 * suggestion list, so a keyboard user reaches the pinned button in about two presses instead of Tabbing through every
 * source line, pick box and wording link. It moves focus only (never the address): to the dig button, or to its block
 * when the button cannot take focus (busy, or hidden on the phone, where the pinned bar carries it; map-f18). Seen only
 * while it has focus.
 */
function SkipToDig(props: Readonly<{ targetId: string; catalog: MessageCatalog }>) {
  const jump = (): void => {
    const block = document.getElementById(props.targetId);
    if (block === null) return;
    const button = block.querySelector<HTMLButtonElement>(".m4PanelDigBtn");
    const usable = button !== null && !button.disabled && window.getComputedStyle(button).display !== "none";
    (usable ? button : block).focus();
  };
  return (
    <button type="button" className="btn out sm mp-pSkip m4Link m4PanelSkip" onClick={jump}>
      {t(props.catalog, "v4.panel.skipToDig")}
    </button>
  );
}

/**
 * Quick look / Thorough, then the dig button (row D decisions 1 and 5). W3-4: the person's picks (journey-f23: no count);
 * the money lines before the dig; at the deepest level the "deepest level" line instead of all of it. map-d4 A: on a
 * computer the block is pinned to the panel's foot (app/design/screens/12-map.css), so the evidence comes first and the button is never
 * out of view.
 * Owner's screen review (3 Nov), with `digQuota` (lib/v4/digQuota.ts): one dig button, "Dig here · up to 3%" or "Dig into
 * your picks · up to 6%", its share from its own check (journey-f13, dig-f5; `again` no longer changes the words: "Dig
 * here too" is gone); the period named once, by the switch (public-d3 A); one hint under each choice (read-f20); a changed
 * share in grey for 2 seconds (journey-f8). While new digs wait for a reset the button stays, greyed, with the reset time
 * on it, the line beside it says why and from when, and an open question offers "Add to tray" (dig-f11, journey-f14).
 * journey-f14 (the wave-2 review, 4 Nov): one pattern for every reason a dig cannot start now, the reset wait and the
 * report's rest alike: the button stays focusable (aria-disabled), points at the visible line that says why, and a press
 * gives that line the highlight again; "Add to tray" keeps the choice in both cases.
 */
function DigBlock(props: Readonly<{ target: DigTarget; panel: PanelProps; again?: boolean; id?: string; startingAbove?: boolean }>) {
  const { panel } = props;
  const waitId = useId();
  const restId = useId();
  const [replay, setReplay] = useState(0);
  const button = useRef<HTMLButtonElement | null>(null);
  const block = useRef<HTMLElement | null>(null);
  // The dig brief, open for the place it was asked for (another place's block starts closed).
  const [briefOf, setBriefOf] = useState<string | null>(null);
  // Cancel gives focus back to the dig button once it is drawn again. In place: the brief that just closed was most of a screen tall,
  // so the button is often above the window by then, and a focus that scrolls to it made the whole page jump after "Start the dig".
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current || briefOf !== null) return;
    refocus.current = false;
    focusInPlace(button.current);
  });
  // The phone's bar asked for this place's brief: it opens here, where its Start is (once per request).
  const briefAsked = panel.digBrief?.(props.target) ?? null;
  const briefPlace = placeOf(props.target);
  const askedAt = panel.openBrief?.place === briefPlace ? panel.openBrief.at : null;
  const answeredAt = useRef<number | null>(null);
  useEffect(() => {
    if (askedAt === null || answeredAt.current === askedAt || briefAsked === null) return;
    answeredAt.current = askedAt;
    setBriefOf(briefPlace);
    panel.onBriefOpened?.();
  }, [askedAt, briefAsked, briefPlace, panel]);
  // The box as this tab keeps it over a reload: open again as it was when the page was left (with its "Keep this dig private" tick, once
  // that box is offered: a brief for the other kind of dig is never asked for meanwhile).
  const keptAt = panel.digsKeptOf === undefined || briefAsked === null ? undefined : digBoxKey(panel.digsKeptOf, briefAsked.place);
  const keptVersion = useDigKeptVersion();
  const { target } = props;
  const keepPrivate = panel.keepPrivate;
  const ticked = keepPrivate?.tickedFor(target) === true;
  useEffect(() => {
    if (keptAt === undefined || keptVersion === null || !reopensDigBox(keptAt)) return;
    const wasTicked = digWordsOf(keptAt)?.keepPrivate === true;
    if (wasTicked && keepPrivate === undefined) return;
    reopenedDigBox(keptAt);
    if (wasTicked && !ticked) keepPrivate?.onTick(target, true);
    setBriefOf(briefPlace);
  }, [keptAt, keptVersion, keepPrivate, ticked, target, briefPlace]);
  useEffect(() => {
    if (keptAt !== undefined && briefOf === briefPlace) keepDigWords(keptAt, { keepPrivate: ticked });
  }, [keptAt, briefOf, briefPlace, ticked]);
  const closeBrief = (): void => {
    if (keptAt !== undefined) closeDigKept(keptAt);
    setBriefOf(null);
  };
  const shown = panel.choice === undefined || panel.choice.canDig;
  usePinRoom(block, shown);
  if (!shown) return panel.digOff === true ? null : <DeepestLine catalog={panel.catalog} />;
  const quota = panel.digQuota;
  const label = quota === undefined ? digWords(props.target, panel.catalog, panel.locale) : quota.label(props.target);
  const waitLine = quota?.waitLine ?? null;
  const waiting = waitLine !== null;
  // A press that starts several digs which do not fit beside the ones running: the button rests as it does for the report, and says why.
  const several = panel.severalDigs?.(props.target) ?? null;
  const rest = panel.digRest ?? several?.full ?? panel.digHeld?.(props.target) ?? null;
  const resting = rest !== null;
  // dig-f11: the line beside the greyed button says the same as the reset line, so that one is not said twice here.
  const money = waiting ? (panel.money ?? []).filter((line) => !/^v4\.money\.startsWait\./u.test(line.key)) : panel.money ?? [];
  // journey-f14: an open question that cannot be dug now can still be kept, in the tray (the person's picks).
  // A point dug with its angles ticked is still that one point here.
  const place = props.target.kind === "open" && props.target.questions.length === 1 ? props.target.questions[0]!
    : isPointDigTarget(props.target) && props.target.kind === "picks" && props.target.picks[0]?.kind === "OPEN" ? props.target.picks[0].question : null;
  // A point a dig left open is never a pick, so it is never kept in the tray.
  const keep = (waiting || resting) && place !== null && place.stillOpen === undefined && !panel.picked.has(place.id) ? place : null;
  // dig-f7: a place whose dig waits keeps its button focusable (aria-disabled), so focus can come back to it after Undo.
  const starting = panel.digStarting?.(props.target) ?? null;
  // public-d3 A: the period by the switch, only where this button names a share.
  const period = quota === undefined || quota.share(props.target) === null ? null : quota.periodLine;
  // The button names only a line that is drawn: while a dig of this place counts down its Undo window, its note takes the rest
  // line's slot, so the button names none (the wave-2 owner check, 4 Nov).
  const describedBy = resting ? (starting === null ? restId : undefined) : waiting ? waitId : undefined;
  // journey-f8: the change mark is for this place's share only (another place's button is not a change of this one).
  const subject = placeOf(props.target);
  // The design's parts of the label: the button's words, and the share line beside it ("Up to 3% of today. You can still
  // finish your report."); while new digs wait for a reset, "after 08:00" beside it instead.
  const parts = labelParts(label);
  // MapDigUndo: while this place's dig counts down its Undo window the foot says only that it starts (the greyed button stays,
  // dig-f7, so focus can come back to it); the share of a press already made is not said again beside it.
  // The typical line ("Usually about … You can still finish your report."), where the server sent it and a share line shows;
  // else today's words.
  const typical = period === null ? null : typicalShareLine(quota?.typical?.(props.target) ?? null, "dig", panel.locale);
  const shareLine = waiting || starting !== null ? null
    : typical !== null ? t(panel.catalog, typical.key, typical.values)
      : digShareLine(quota?.share(props.target) ?? null, period, panel.catalog);
  const after = shareLine === null && waiting ? parts.rest : null;
  const modesId = `${waitId}-modes`;
  // The brief of one point: asked at the press, shown in place of the button, and the dig starts from its Start.
  const briefRequest = briefAsked;
  const briefOpen = briefRequest !== null && briefOf === subject && starting === null && !waiting && !resting;
  return (
    // dig-f24: `id` is where "Skip to the dig button" lands (the block itself takes focus only when its button cannot).
    // The design's foot of the panel (.mp-pFoot); its lines with an id stay its own children (the tray reads them).
    <section ref={block} className="mp-pFoot m4PanelDig" {...(props.id === undefined ? {} : { id: props.id, tabIndex: -1 })}>
      {/* The design's starting state (MapDigUndo): the clock on the pair tile and "Your dig starts in a few seconds. You can
          still undo it." The line (V4DigStartingLine) draws the tile itself, so the foot adds none: one clock, as drawn. */}
      {starting !== null && props.startingAbove !== true ? starting : null}
      {panel.showDigModes === false || starting !== null ? null : (
        <>
          {/* Design Document v2: the switch's name is shown over it (the group itself keeps the same name for screen readers). */}
          <div className="mp-tHead">
            <Tile icon="search" kind="ask" size="sm" />
            <p className="sm b m4PanelModeLabel" aria-hidden="true">{t(panel.catalog, "v4.panel.modeLabel")}</p>
          </div>
          <div className="tabs m4PanelModes" role="group" aria-label={t(panel.catalog, "v4.panel.modeLabel")}>
            {DIG_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                className={cx("tab m4PanelMode m4Chip", panel.digMode === mode && "on")}
                aria-pressed={panel.digMode === mode}
                aria-describedby={`${modesId}-${mode}`}
                onClick={() => panel.onDigMode(mode)}
              >
                {t(panel.catalog, `v4.digMode.${mode}`)}
              </button>
            ))}
          </div>
          {/* read-f20: each choice has its short hint (its description); the chosen one's shows, as the design draws it. */}
          {DIG_MODES.map((mode) => (
            <p key={mode} id={`${modesId}-${mode}`} className="sm t2 m4PanelHint m4PanelModeHint" hidden={panel.digMode !== mode}>
              {t(panel.catalog, `v4.panel.modeHint.${mode}`)}
            </p>
          ))}
        </>
      )}
      {/* A dig of this debate once public, refused for details found in its question: the note, by the dig button. */}
      {panel.choice?.questionNote === undefined || panel.choice.questionNote === null ? null : (
        <V4TypedTextNote of="question" note={panel.choice.questionNote} found={t(panel.catalog, "v4.dig.personalDetails.questionFound")}
          catalog={panel.catalog} disabled={panel.choice.onUseQuestionRewrite === undefined}
          onUse={(text) => panel.choice?.onUseQuestionRewrite?.(text)} />
      )}
      {several === null || several.links === true || starting !== null ? null : <p className="sm t2 m4PanelHint" data-several-no-link="">{t(panel.catalog, "v4.cards.noLink")}</p>}
      {starting !== null || waiting || resting ? null : ((note) => (note === null ? null : <p className="sm t2 m4PanelHint" data-dig-note="">{note}</p>))(panel.digNote?.(props.target) ?? null)}
      {/* The author's map of their public debate: the same box as the public page's Dig press, for a person it is offered to. Ticked, the
          dig goes on their private copy, and the block says so. Where the button starts several digs, it keeps every one of them private. */}
      {panel.keepPrivate !== undefined && starting === null ? (
        <V4KeepPrivateBox checked={panel.keepPrivate.tickedFor(props.target)} several={several !== null} disabled={waiting || resting} catalog={panel.catalog}
          onChange={(on) => panel.keepPrivate?.onTick(props.target, on)} hold={{ key: panel.keepPrivate.keyOf(props.target), on: panel.keepPrivate.hold }} />
      ) : null}
      {briefOpen ? (
        <V4DigBrief
          key={subject}
          {...(panel.choice?.questionOffer === undefined ? {} : { questionOffer: panel.choice.questionOffer })}
          request={briefRequest}
          {...(panel.digsKeptOf === undefined ? {} : { box: digBoxKey(panel.digsKeptOf, briefRequest.place) })}
          fallback={briefFallbackOf(props.target)}
          searchesWeb={panel.searchesWeb === true}
          shareLine={shareLine}
          {...((wide) => (wide === undefined ? {} : { wide }))(panel.digBriefWide?.(props.target))}
          refusalWords="MAP"
          {...(keptAt === undefined ? {} : { keptAt })}
          {...(panel.onPageChanged === undefined ? {} : { onPageChanged: panel.onPageChanged })}
          onLeftBehind={(message, typed) => panel.onBriefLeftBehind?.(props.target, message, typed)}
          onStart={(choice) => {
            // Focus goes back to the dig button, as after a press of it: the dig's note returns focus there after an Undo.
            refocus.current = true;
            closeBrief();
            panel.onDig(props.target, choice);
          }}
          onCancel={() => {
            refocus.current = true;
            closeBrief();
          }}
          catalog={panel.catalog}
        />
      ) : null}
      {/* The dig button stays in the page while the brief is open, hidden, so focus can come back to it (Cancel, an Undo). */}
      <div className="mp-go m4DigBtnRow" hidden={briefOpen}>
        <button
          ref={button}
          type="button"
          // Design Document v2: the dig button is the panel's one orange call to action.
          className={cx("btn cta m4Btn m4Cta m4PanelDigBtn", (waiting || resting || starting !== null) && "mp-pOff m4DigWaiting")}
          disabled={panel.digBusy}
          // report-d2 / journey-f14: while the report waits for digs or is written, digging rests, with its reason below.
          aria-disabled={starting !== null || waiting || resting ? "true" : undefined}
          aria-describedby={describedBy}
          onClick={() => {
            // public-d4 A: pressing a greyed button explains why: its line takes the highlight again.
            if (waiting || resting) setReplay((count) => count + 1);
            else if (starting === null && briefRequest !== null) setBriefOf(subject);
            else if (starting === null) panel.onDig(props.target);
          }}
        >
          <DigButtonWords label={label} />
        </button>
        {/* public-d3 A: the share and its period, said once, beside the button; while digs wait, the reset time the button
            carries for screen readers is shown beside it instead (the line below says why). */}
        {shareLine === null ? null : <span className="sm t2 m4DigPeriod">{shareLine}</span>}
        {after === null ? null : <span className="sm t2 m4DigAfter" aria-hidden="true">{after}</span>}
        <V4ShareChange share={quota?.share(props.target) ?? null} subject={subject} />
      </div>
      {panel.digsStayPrivate === undefined ? null : <V4OnlyYouNote {...panel.digsStayPrivate} catalog={panel.catalog} />}
      {waiting && !resting ? (
        <p key={replay} id={waitId} className={`sm t2 m4PanelHint m4DigWaitLine${replay > 0 ? " v4Highlight" : ""}`} role="note">{waitLine}</p>
      ) : null}
      {keep === null ? null : (
        <button type="button" className="btn out sm m4Btn m4DigAddTray" onClick={() => {
          panel.onTogglePick(keep.id);
          // ACCESS-5: this button goes once the question is in the tray, so focus stays at the dig button in the same place
          // (or the block, where a phone hides that button).
          button.current?.focus();
          if (document.activeElement !== button.current) {
            if (block.current !== null && !block.current.hasAttribute("tabindex")) block.current.setAttribute("tabindex", "-1");
            block.current?.focus();
          }
        }}>
          <I.plus />{t(panel.catalog, "v4.dig.addToTray")}
        </button>
      )}
      {starting !== null
        ? null
        : resting ? (
          <p key={replay} id={restId} className={`sm t2 m4PanelHint${replay > 0 ? " v4Highlight" : ""}`} data-dig-rest="">{rest}</p>
        )
          : panel.digBusy ? <p className="sm t2 m4PanelHint">{t(panel.catalog, "v4.panel.digBusy")}</p> : null}
      <V4MoneyLines lines={money} catalog={panel.catalog} />
      {panel.roomNotice ?? null}
    </section>
  );
}

/**
 * ACCESS-2 (the wave-2 review, 4 Nov): the pinned dig block's real height on its panel column (--v4-pin-room), so the
 * column's scroll padding keeps a control the keyboard reaches clear of it (app/design/screens/12-map.css). Nothing is kept anywhere.
 */
function usePinRoom(block: RefObject<HTMLElement | null>, shown: boolean): void {
  useEffect(() => {
    const element = block.current;
    const column = element?.closest<HTMLElement>(".m4DebPanelCol") ?? null;
    if (!shown || element === null || column === null) return undefined;
    const set = (): void => column.style.setProperty("--v4-pin-room", `${Math.ceil(element.getBoundingClientRect().height)}px`);
    set();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(set) : null;
    // The second browser check (4 Nov): its border box, so a change of its padding alone (the cookie bar going, which puts
    // the block back in its pinned place with its foot padding) is measured too, and nothing is left behind it.
    observer?.observe(element, { box: "border-box" });
    return () => {
      observer?.disconnect();
      column.style.removeProperty("--v4-pin-room");
    };
  }, [block, shown]);
}

/**
 * The large four-shade bar with its "How sure" line. `answerWord`: the question's own word for its answer (a path debate's main trust), said
 * instead of the count over the points, as the answer card says it, so the screen says one word for the answer.
 */
function PanelBar(props: Readonly<{ counts: TrustCounts; catalog: MessageCatalog; answerWord?: TrustWord | null; oneCompany?: boolean;
  /** How many of the points carry the grey mark (the map's or the path's `sameCompanyAgreed`): named in the sentence. */
  sameCompanyAgreed: number | undefined;
  /** The bar is the answer's and the answer is one company's (the map's `answerOneCompany`): V4TrustBar's own rule. */
  answerOneCompany?: boolean }>) {
  return (
    <div className="m4PanelBar">
      <V4TrustBar counts={props.counts} catalog={props.catalog} size="large" showCounts answerWord={props.answerWord ?? null} sameCompanyAgreed={props.sameCompanyAgreed}
        {...(props.oneCompany === true ? { oneCompany: true } : {})} {...(props.answerOneCompany === true ? { answerOneCompany: true } : {})} />
    </div>
  );
}

/**
 * The bar, the findings and the unchecked line. Design Document v2: where "The answer here so far" is drawn as a card, the
 * bar and "How sure" close that card (`bar: false` here, and the card draws PanelBar itself).
 */
function TrustSection(props: Readonly<{
  counts: TrustCounts;
  points: readonly V4Point[];
  unchecked: number;
  sameCompanyAgreed: number | undefined;
  panel: PanelProps;
  bar?: boolean;
  /** The question's own word for its answer, for the bar (PanelBar). */
  answerWord?: TrustWord | null;
  /** The bar is the question's, the answer's (not a path's). */
  answer?: boolean;
}>) {
  const { panel } = props;
  const unchecked = props.unchecked > 0
    ? <p className="sm mut m4PanelUnchecked">{tPlural(panel.catalog, "v4.panel.unchecked", props.unchecked, panel.locale)}</p>
    : null;
  const found = props.points.some(pointWasChecked);
  return (
    <>
      {props.bar === false ? null : <PanelBar counts={props.counts} catalog={panel.catalog} answerWord={props.answerWord ?? null} sameCompanyAgreed={props.sameCompanyAgreed}
        oneCompany={panel.map.oneCompany === true} answerOneCompany={props.answer === true && panel.map.answerOneCompany === true} />}
      {/* The design closes "What we found" with the unchecked line; with no findings it stands alone. */}
      {found
        ? <PointGroups points={props.points} level={panel.readingLevel} catalog={panel.catalog} locale={panel.locale} after={unchecked}
          {...(panel.map.oneCompany === true ? { oneCompany: true } : {})} />
        : unchecked}
    </>
  );
}

/** The place's cards as the ticked list. */
function cardList(cards: DigCards, path: V4Path | null, panel: PanelProps): ReactNode {
  return panel.choice === undefined ? undefined : (
    <V4DigCards key={path?.id ?? ""} cards={cards} path={path} choice={panel.choice} catalog={panel.catalog} locale={panel.locale}
      onOpen={(question) => panel.onSelect(`open:${question.id}`, true)} />
  );
}

/** Of these open questions, the ones the ticked list does not hold: dug through their path, or a path's own. */
function notCards(open: readonly V4OpenQuestion[], cards: DigCards): readonly V4OpenQuestion[] {
  const held = new Set(cards.cards.flatMap((pick) => pick.kind === "OPEN" ? [pick.question.id] : []));
  return open.filter((question) => !held.has(question.id));
}

function RootBody(props: Readonly<{ panel: PanelProps }>) {
  const { panel } = props;
  const { map, catalog } = panel;
  const headline = map.headline?.trim() ?? "";
  const summary = map.summary?.trim() ?? "";
  const open = rootPanelOpen(map, panel.digs);
  // Task 62 (spec §2.5): on a path debate the menu paths left out come first in its dig list.
  const more = panel.choice?.mainQuestionPicks ?? [];
  // map-f14 / dig-f4: the tray shows only from two picks, so a pick made here is dug by this panel's own pinned button
  // ("Dig into this", question 1 B), offered only when the panel lists every pick (Task 62: its "+ N more" picks too).
  const cards = cardsOfPlace(panel.choice, null);
  const picksTarget = panel.choice?.canDig === true ? mainQuestionTarget(open, more, panel.choice.draft, map.paths, (key) => cards !== null && cards.takenAs(key) !== null) : null;
  const digId = useId();
  // DATA-2: with no short answer yet, the whole composed answer is shown, so there is always an answer to read.
  const fallback = (map.fallbackText ?? "").split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter((paragraph) => paragraph.length > 0);
  const writing = map.storyState === "WRITING";
  // W4-6 (Q-D13): a dig has no short answer by design: its answer text is the answer, with nothing said to be missing.
  const noStory = map.storyState === "NONE";
  // map-f16 + r2-11 (review F10): "You can dig or write your report now." only where a dig can start now: not at the deepest
  // level, and not while new questions and digs wait for the quota's reset. Elsewhere the approved line stops after "You
  // don't need to wait."
  // WHOLE-5 (the wave-2 review): nor while the report waits for digs or is written (report-d2: digging rests).
  const canDigNow = panel.choice?.canDig !== false && !(panel.money ?? []).some((line) => /^v4\.money\.startsWait\./u.test(line.key))
    && (panel.digRest === null || panel.digRest === undefined);
  const missingKey = canDigNow ? (fallback.length > 0 ? "v4.panel.fallbackMissing" : "v4.panel.storyMissing") : "v4.panel.noShortAnswerNoDig";
  // Late, not lost (0242): a short answer whose writers all failed on our side is said to be late, calmly, in each line that would say
  // it is being written or missing.
  const lateKey = map.storyLate === undefined ? null : map.storyLate === "RETRYING" ? "v4.story.lateRetrying" : "v4.story.lateWithTheTeam";
  const firstAnswer = (
    <>
      {headline.length > 0 || summary.length > 0
        ? (
          <>
            <div className="stack g8" data-ai-generated="true">
              {headline.length > 0 ? <p className="q m4PanelHeadline">{headline}</p> : null}
              {summary.length > 0 ? <p className="m4PanelText">{summary}</p> : null}
            </div>
            {map.reservation ? <p className="sm t2 m4PanelHint">{map.notChecked === true ? t(catalog, "v4.story.notChecked") : t(catalog, "v4.story.reservation")}</p> : null}
          </>
        )
        : fallback.length > 0 && writing
          // V4 screen review (3 Nov 2026), map-f21 / wait-f9, finding 30: while the short answer is written, one line says the full
          // answer is ready; its first sentence and "Read the full answer" stand below, so nothing swaps under the reader's eyes.
          ? <p className="sm t2 m4PanelHint">{t(catalog, lateKey ?? "v4.panel.fallbackWriting")}</p>
          : fallback.length > 0
            ? (
              <>
                <div className="stack g8 m4PanelFallback" data-ai-generated="true">
                  {fallback.map((paragraph, index) => <p key={index} className="m4PanelText">{paragraph}</p>)}
                </div>
                {noStory ? null : <p className="sm t2 m4PanelHint">{t(catalog, lateKey ?? missingKey)}</p>}
              </>
            )
            : noStory ? null : <p className="t2">{t(catalog, lateKey ?? (writing ? "v4.panel.storyWriting" : missingKey))}</p>}
      <V4FullAnswerFold paragraphs={writing ? fallback : []} catalog={catalog} openingClass="m4PanelText" />
    </>
  );
  const sent = addedLines(map.question).length > 0
    ? (
      <PanelFold className="m4PanelSent" head={t(catalog, "v4.panel.sentHeading")}>
        <p className="mp-pPre m4PanelSentText">{map.question.trim()}</p>
      </PanelFold>
    )
    : null;
  // Task 61: what the AIs raised that no path took (the gap round's points), only when there is something.
  const alsoRaised = map.alsoRaised ?? [];
  const raised = alsoRaised.length === 0 ? null : (
    <Section title={t(catalog, "v4.paths.alsoRaised")}>
      <ul className="mp-pList m4PanelWhy" data-ai-generated="true">
        {alsoRaised.map((point, index) => <li key={index}>{point}</li>)}
      </ul>
    </Section>
  );
  // Task 61: while the debate runs, the question's answer, bar and findings wait for the main answer, which comes last;
  // nothing digs yet. Task 62: on a phone the page puts the waiting card, its lines and "Your paths" here, first.
  if (map.phase === "RUN") return <>{panel.rootExtra}{sent}{raised}</>;
  return (
    <>
      {panel.rootExtra}
      {sent}
      {map.dig !== null && map.dig !== undefined ? (
        <V4DigPageIntro
          map={map}
          pathLine={panel.digPathLine ?? null}
          linkLevel={panel.linkLevel === undefined ? panel.readingLevel : panel.linkLevel}
          catalog={catalog}
        />
      ) : null}
      {/* With the answer card above the map, this panel shows the evidence only. The debate's own answer is the only
          answer it ever shows: a report never takes its place. */}
      {panel.answerOnTop === true ? null : (
        <Section title={t(catalog, "v4.panel.answerRoot")} className="m4PanelAnswer m4Hard">
          {firstAnswer}
          <PanelBar counts={map.counts} catalog={catalog} answerWord={map.mainTrust ?? null} oneCompany={map.oneCompany === true}
            sameCompanyAgreed={map.sameCompanyAgreed} answerOneCompany={map.answerOneCompany === true} />
        </Section>
      )}
      {picksTarget !== null ? <SkipToDig targetId={digId} catalog={catalog} /> : null}
      <V4WebNoteLine note={map.webNote} catalog={catalog} />
      {/* The bar closes the answer's card when the panel shows the answer; with the answer above the map it leads the findings. */}
      <TrustSection counts={map.counts} points={map.points} unchecked={map.unchecked} sameCompanyAgreed={map.sameCompanyAgreed} panel={panel}
        bar={panel.answerOnTop === true} answerWord={map.mainTrust ?? null} answer />
      {panel.readingLevel === "expert" && map.why.length > 0
        ? (
          <Section title={t(catalog, "v4.panel.why")}>
            <ul className="mp-pList m4PanelWhy" data-ai-generated="true">
              {map.why.map((reason, index) => <li key={index}>{reason}</li>)}
            </ul>
          </Section>
        )
        : null}
      {raised}
      {cards === null ? <WhereToDig open={open} digs={digsUnder(map, panel.digs, null)} emptyKey="v4.panel.noOpenRoot" panel={panel} more={more} picksGo />
        : <WhereToDig open={notCards(open, cards)} digs={digsUnder(map, panel.digs, null)} emptyKey={null} panel={panel} picksGo list={cardList(cards, null, panel)} />}
      {picksTarget !== null ? <DigBlock target={picksTarget} panel={panel} id={digId} /> : null}
    </>
  );
}

/**
 * "The answer here so far" for one path. map-f8: each chosen path's own answer so far comes with the start step (its
 * path outcome); until then this slot holds the path's whole line when the heading shows only its short label (map-f25:
 * the line may name the path's outcome in a sentence; the card never does). The "How sure" line is under the bar.
 */
function AnswerSoFar(props: Readonly<{ line: string | null; catalog: MessageCatalog }>) {
  return props.line === null
    ? <p className="t2">{t(props.catalog, "v4.panel.pathNoMore")}</p>
    : <p className="m4PanelText" data-ai-generated="true">{props.line}</p>;
}

/**
 * dig-d4 A: what the dig behind the path's newest finished rewrite looked into, in its own words ("You asked: …"); null
 * when that dig is not on this map, or when only the site's own words could title it (a whole-path dig).
 */
function askedTitle(path: V4Path, panel: PanelProps): ReactNode {
  const latest = (path.rewrites?.history ?? []).filter(isFinishedRewrite).at(-1);
  const dig = latest === undefined ? undefined : panel.digs.find((candidate) => candidate.link.childRunId === latest.dig_run_id);
  if (dig === undefined) return null;
  const title = digTitle(dig, panel.catalog, HEADING_MAX, panel.map);
  const siteWords = [t(panel.catalog, "v4.map.digWholePath"), t(panel.catalog, "v4.map.digUntitled")];
  if (!title.ai && siteWords.includes(title.text)) return null;
  return <TitleText title={title} catalog={panel.catalog} />;
}

/**
 * Task 61: what a chosen path is, said first and the same during the wait and after (nothing moves when it fills in): what it
 * asks, what it brings together (every viewpoint the AIs suggested, the chips wrap), and the person's own words (theirs).
 */
function BranchAbout(props: Readonly<{ path: V4Path; branch: V4Branch; catalog: MessageCatalog }>) {
  const { branch, catalog } = props;
  const theirs = branchIsTheirs(branch);
  const suggested = branch.viewpoints.filter((viewpoint) => !viewpoint.own);
  const own = branch.viewpoints.filter((viewpoint) => viewpoint.own);
  return (
    <>
      {/* In a debate whose answer is the thing asked for, the question is what the path decides, and what it settled follows. */}
      <Section title={t(catalog, branch.decides === undefined ? "v4.paths.asks" : "v4.paths.decides")}>
        <p className="m4PanelText" data-ai-generated={theirs ? undefined : "true"} {...textLangOf(branch.decides?.lang)}>{branch.question}</p>
      </Section>
      {branch.decides === undefined || branch.decides.settled.length === 0 ? null : (
        <Section title={t(catalog, partSettledKey(props.path))}>
          <V4PathSettledList decides={branch.decides} />
        </Section>
      )}
      {suggested.length === 0 ? null : (
        <Section title={t(catalog, "v4.paths.viewpoints")}>
          <ul className="mp-pChips m4PathViews">
            {suggested.map((viewpoint, index) => (
              <li key={index} className="tag m4PathView" data-ai-generated="true">{viewpoint.title ?? viewpoint.question}</li>
            ))}
          </ul>
        </Section>
      )}
      {own.length === 0 ? null : (
        <Section title={t(catalog, "v4.paths.yourWords")}>
          {/* The person's own words: theirs, not AI text. */}
          <ul className="mp-pList m4PathOwnWords">
            {own.map((viewpoint, index) => <li key={index}>{viewpoint.question}</li>)}
          </ul>
        </Section>
      )}
    </>
  );
}

/**
 * Task 61: where a chosen path came out. Being looked into: where its findings will show. Filled in: its answer so far (the
 * line, and its summary until a dig rewrote it), its trust word, what changed and the point-of-view line. Not finished: says so.
 */
function BranchAnswer(props: Readonly<{ path: V4Path; branch: V4Branch; startingTop: ReactNode; bar: ReactNode; catalog: MessageCatalog }>) {
  const { path, branch, catalog } = props;
  if (branch.waits === true) return <p className="t2 m4PanelText m4PathLookingLine">{t(catalog, "v4.state.WAITING.noTime")}</p>;
  if (branch.state === "LOOKING") {
    const title = pathTitle(path, catalog, HEADING_MAX);
    // A one-company path is never checked point by point: its findings show once the path is ready.
    const [before = "", after = ""] = t(catalog, path.oneCompany === true ? "v4.paths.lookingPanelOneCompany" : "v4.paths.lookingPanel", { title: PATH_MARK })
      .split(PATH_MARK);
    return (
      <p className="t2 m4PanelText m4PathLookingLine">
        {before}<span data-ai-generated={title.ai ? "true" : undefined}>{title.text}</span>{after}
      </p>
    );
  }
  if (branch.state === "FAILED") {
    return (
      <Section title={t(catalog, "v4.paths.answerSoFar")} className="m4PanelAnswer m4Hard">
        <p className="m4PanelText">{t(catalog, "v4.paths.failed")}</p>
        {props.startingTop}
      </Section>
    );
  }
  const line = path.line.replace(/\s+/gu, " ").trim();
  const summary = line === branch.answerSoFar ? branch.summary : null;
  const word = path.trust ?? null;
  return (
    <>
      <Section title={t(catalog, "v4.paths.answerSoFar")} className="m4PanelAnswer m4Hard">
        <p className="m4PanelText" data-ai-generated="true">{line}</p>
        {summary === null ? null : <p className="m4PanelText" data-ai-generated="true">{summary}</p>}
        {props.bar}
        {word === null ? null : (
          <p className="sm t2 m4PanelText m4PathTrustWord">{t(catalog, "v4.paths.trustWord", { word: t(catalog, `v4.trust.${word}`) })}</p>
        )}
        {props.startingTop}
      </Section>
      {branch.whatChanged.length === 0 ? null : (
        <Section title={t(catalog, "v4.paths.whatChanged")}>
          <ul className="mp-pList m4RewriteSentences" data-ai-generated="true">
            {branch.whatChanged.map((sentence, index) => <li key={index}>{sentence}</li>)}
          </ul>
        </Section>
      )}
      {branch.view === null ? null : <V4PointOfView view={branch.view} catalog={catalog} />}
    </>
  );
}

function PathBody(props: Readonly<{ panel: PanelProps; resolved: Extract<ResolvedSelection, { kind: "path" }> }>) {
  const { panel } = props;
  const { path } = props.resolved;
  const line = path.line.replace(/\s+/g, " ").trim();
  // The heading shows the path's label in full; the whole line is said here only when it says more than the heading.
  const more = line.length > 0 && cardLabel(line) !== line;
  const addResearched = panel.onAddResearched;
  const digId = useId();
  const cards = cardsOfPlace(panel.choice, path.id);
  // The suggestions "Choose what to dig" lists (none at the deepest level, where it is not shown).
  const suggestions = panel.choice?.canDig === true ? path.suggestions ?? [] : [];
  // dig-f33: "Nothing is open here. You can still dig deeper…" only when no suggestion follows it; at the deepest level
  // nothing can be dug, so the plain "nothing is left" line.
  const emptyKey = suggestions.length > 0 ? null : panel.choice?.canDig === false ? "v4.panel.noOpenRoot" : "v4.panel.noOpenPath";
  // map-d4 A (with dig-f24): the way past the findings and the suggestions to the pinned button, wherever there is one.
  const skip = panel.choice === undefined || panel.choice.canDig;
  const startingTop = panel.digStartingAtTop === true ? panel.digStarting?.(pathTarget(path, panel)) ?? null : null;
  // Task 61: a chosen path. While the debate runs nothing here digs (each part keeps its place, so nothing jumps when the
  // answer lands); its findings show once it has filled in.
  const branch = path.branch;
  const run = panel.map.phase === "RUN";
  const found = branch === undefined || branch.state === "ARGUED";
  // journey-f13: the path's one dig button keeps the record's words ("Dig here"); on a chosen path it digs deeper into it.
  const deeper = branch === undefined ? undefined : panel.onDigDeeper;
  const digPanel: PanelProps = deeper === undefined
    ? panel
    : { ...panel, onDig: (target: DigTarget, brief?: DigBriefChoice) => (target.kind === "path" ? deeper(target.path.id, brief) : panel.onDig(target, brief)) };
  // Design Document v2: the path's bar and its "How sure" line close the card of "The answer here so far".
  const answerBar = found ? <PanelBar counts={path.counts} catalog={panel.catalog} oneCompany={path.oneCompany === true} sameCompanyAgreed={path.sameCompanyAgreed} /> : null;
  // A chosen path's AI calls, one folded line, once the debate is done (the count still grows while it runs).
  const calls = useRunCalls(branch === undefined ? null : panel.map.runId, !run);
  return (
    <>
      {branch === undefined ? null : <BranchAbout path={path} branch={branch} catalog={panel.catalog} />}
      {branch === undefined ? (
        <Section title={t(panel.catalog, "v4.panel.answerHere")} className="m4PanelAnswer m4Hard">
          <AnswerSoFar line={more ? line : null} catalog={panel.catalog} />
          {answerBar}
          {startingTop}
        </Section>
      ) : <BranchAnswer path={path} branch={branch} startingTop={startingTop} bar={answerBar} catalog={panel.catalog} />}
      {run ? null : (
        <V4PathRewrite
          path={path}
          digs={panel.digs}
          linkLevel={panel.linkLevel === undefined ? panel.readingLevel : panel.linkLevel}
          catalog={panel.catalog}
          locale={panel.locale}
          asked={askedTitle(path, panel)}
        />
      )}
      {/* A path no dig of this debate rewrote but whose dig gave back a result (one its public page added): what that dig gave back. */}
      {run || path.result === undefined || pathRewriteState(path) !== null || path.rewrites?.changedBelow === true ? null
        : <V4DigGaveBack view={path.result} catalog={panel.catalog} />}
      {skip && !run ? <SkipToDig targetId={digId} catalog={panel.catalog} /> : null}
      {run ? null : path.web !== undefined
        ? <V4SearchNote search={path.web.search} catalog={panel.catalog} />
        : <V4WebNoteLine note={panel.map.webNote} catalog={panel.catalog} />}
      {found ? <TrustSection counts={path.counts} points={path.points} unchecked={path.unchecked} sameCompanyAgreed={path.sameCompanyAgreed} panel={panel} bar={false} /> : null}
      {!run && path.web !== undefined && path.web.otherPages.length > 0
        ? (
          // map-d4 A: "Other pages found ▸", folded, after the findings (paid plans only: Free searches nothing).
          <PanelFold className="m4PanelOtherPages" headClassName="m4PanelOtherPagesHead" head={t(panel.catalog, "v4.web.otherPages")}>
            <V4OtherPages
              pages={path.web.otherPages}
              catalog={panel.catalog}
              locale={panel.locale}
              actions
              heading={false}
              {...(addResearched === undefined ? {} : { onAddResearched: (pageRef: string) => addResearched(path.id, pageRef) })}
              {...(panel.researchedPresses === undefined ? {} : { presses: panel.researchedPresses })}
            />
          </PanelFold>
        )
        : null}
      {run ? null : <V4CallsFold counts={pathCallCounts(calls, path.id)} scope="path" catalog={panel.catalog} look="panel" />}
      {run ? null : (
        <WhereToDig
          open={cards === null ? undugOpen(path.open, panel.digs) : notCards(undugOpen(path.open, panel.digs), cards)}
          digs={digsUnder(panel.map, panel.digs, path.id)}
          emptyKey={cards === null ? emptyKey : null}
          panel={panel}
        />
      )}
      {!run && panel.choice !== undefined ? <V4DigCompose path={path} choice={panel.choice} catalog={panel.catalog} locale={panel.locale}
        {...(cards === null ? {} : { list: cardList(cards, path, panel) })} /> : null}
      {run ? null : (
        <DigBlock
          target={pathTarget(path, panel)}
          panel={digPanel}
          again={panel.choice?.digHereToo(path.id) === true}
          {...(skip ? { id: digId } : {})}
          startingAbove={startingTop !== null}
        />
      )}
    </>
  );
}

/**
 * Task 61 (wait-d1): "+ N more to explore", the menu paths the person left out before Start (AI text), the new ones marked.
 * Once the answer is ready each has "Dig into this"; while the debate runs the list says digging opens then, and offers none.
 */
function MoreBody(props: Readonly<{ panel: PanelProps; resolved: Extract<ResolvedSelection, { kind: "more" }> }>) {
  const { panel } = props;
  const run = panel.map.phase === "RUN";
  const dig = run ? undefined : panel.onDigMore;
  const ids = useId();
  return (
    <>
      <p className="t2 m4PanelHint">{t(panel.catalog, run ? "v4.paths.moreLater" : "v4.paths.moreHint")}</p>
      {/* Owner, 6 Dec 2026 (draft "B. Two threads" v6): each item is one lit card, and the whole card is its dig button. The
          button's name is "Dig into this" and the title, its description the question. Until something can be dug the card
          is not a button and its tile is the plain one: an orange tile alone asks the person to act. */}
      <ul className="mp-pMore m4MoreCards">
        {props.resolved.items.map((item, index) => {
          const id = `${ids}-${index}`;
          const inside = (
            <>
              <span className="m4MoreHead">
                <Tile icon="search" kind={dig === undefined ? "" : "ask"} size="sm" />
                <span id={`${id}-t`} className="b m4MoreTitle" data-ai-generated="true">{item.title}</span>
              </span>
              <span id={`${id}-q`} className="sm t2 m4MoreQ" data-ai-generated="true">{item.question}</span>
              {dig === undefined && !item.isNew ? null : (
                <span className="m4MoreFoot">
                  {dig === undefined ? null : <span id={`${id}-go`} className="m4MoreGo">{t(panel.catalog, "v4.paths.digThis")}<I.right /></span>}
                  {item.isNew ? <span className="tag m4MoreNew">{t(panel.catalog, "v4.paths.moreNew")}</span> : null}
                </span>
              )}
            </>
          );
          return (
            <li key={item.id}>
              {dig === undefined ? (
                <div className="m4MoreCard lit is-still">{inside}</div>
              ) : (
                <button type="button" className="m4MoreCard lit" aria-labelledby={`${id}-go ${id}-t`} aria-describedby={`${id}-q`}
                  onClick={() => dig(item)}>
                  {inside}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {dig === undefined || panel.digsStayPrivate === undefined ? null : <V4OnlyYouNote {...panel.digsStayPrivate} catalog={panel.catalog} />}
    </>
  );
}

/** W3-4: a path's dig button digs the person's picks on this path when there are some, else the whole path (as before). */
function pathTarget(path: V4Map["paths"][number], panel: PanelProps): DigTarget {
  const draft = panel.choice?.draft;
  if (draft !== undefined && draft.group === path.id && draft.picks.length > 0) {
    return draftTarget(draft, panel.map.paths) ?? { kind: "path", path };
  }
  return { kind: "path", path };
}

/** Stands in for the path's name while the sentence around it is read from the catalogue (the name is AI text). */
const NAME_MARK = "\u0000name\u0000";

/**
 * The narrower point a dig left open under a path: why it is open and what would settle it, then its dig. Where the read names the point's
 * own place ("open:<path ref>"), the dig and its brief are about this point, and the dig lands on its path. Without it (an older read, or
 * an older point under the same path) the dig is the whole path's, said plainly, with this point's words above it.
 */
function StillOpenBody(props: Readonly<{ panel: PanelProps; question: V4OpenQuestion; path: V4Path | null }>) {
  const { panel, question, path } = props;
  if (question.stillOpen?.place !== undefined) return <StillOpenPointBody panel={panel} question={question} canDig={path !== null} />;
  const name = path === null ? null : pathTitle(path, panel.catalog, 60);
  const [before = "", after = ""] = t(panel.catalog, "v4.digResult.digsThePath", { path: NAME_MARK }).split(NAME_MARK);
  // A chosen path's dig is its "dig deeper", as on its own panel.
  const deeper = path?.branch === undefined ? undefined : panel.onDigDeeper;
  const digPanel: PanelProps = deeper === undefined
    ? panel
    : { ...panel, onDig: (target: DigTarget, brief?: DigBriefChoice) => (target.kind === "path" ? deeper(target.path.id, brief) : panel.onDig(target, brief)) };
  return (
    <>
      <StillOpenAbout panel={panel} question={question} />
      {path === null || name === null || panel.map.phase === "RUN" ? null : (
        <>
          <p className="sm t2 m4PanelHint" data-still-open-digs-path="">
            {before}<span data-ai-generated={name.ai ? "true" : undefined}>{name.text}</span>{after}
          </p>
          {/* The whole path, as the sentence above says (never the picks waiting on it), as the phone's pinned bar digs it. */}
          <DigBlock target={{ kind: "path", path }} panel={digPanel} again={panel.choice?.digHereToo(path.id) === true} />
        </>
      )}
    </>
  );
}

/** Why a narrower point a dig left open is open and what would settle it (AI text); `lead`: a line said first (whether it was dug). */
function StillOpenAbout(props: Readonly<{ panel: PanelProps; question: V4OpenQuestion; lead?: ReactNode }>) {
  const { panel, question } = props;
  return (
    <Section title={t(panel.catalog, "v4.panel.answerHere")} className="m4PanelAbout">
      {props.lead ?? null}
      <p className="m4PanelText">{t(panel.catalog, "v4.digResult.whyOpen")}</p>
      {question.stillOpen === undefined ? null : (
        <p className="sm t2 m4PanelText" data-still-open-settle="">
          <span className="b">{t(panel.catalog, "v4.digResult.wouldSettle")}</span>{" "}
          <span data-ai-generated="true">{question.stillOpen.wouldSettle}</span>
        </p>
      )}
    </Section>
  );
}

/**
 * A narrower point the read names a place for: dug at that place (its brief reads this point and what would settle it), and, as any other
 * open point, said to be dug once a dig of it works or is done, with the way to that dig and "Dig here too".
 */
function StillOpenPointBody(props: Readonly<{ panel: PanelProps; question: V4OpenQuestion; canDig: boolean }>) {
  const { panel, question } = props;
  const dig = digFor(question, panel.digs);
  const target: DigTarget = { kind: "open", questions: [question] };
  const lead = <p className="b m4PanelText" data-still-open-dug={dig === null ? undefined : ""}>{t(panel.catalog, dig === null ? "v4.panel.notYet" : "v4.panel.dugAlready")}</p>;
  if (!props.canDig || panel.map.phase === "RUN") return <StillOpenAbout panel={panel} question={question} lead={lead} />;
  return (
    <>
      <StillOpenAbout panel={panel} question={question} lead={lead} />
      {dig === null ? <DigBlock target={target} panel={panel} /> : (
        <>
          <button type="button" className="btn out sm m4Btn" onClick={(event) => panel.onSelect(`dig:${dig.link.childRunId}`, viaKeyboard(event))}>
            {t(panel.catalog, "v4.panel.seeDig")}<I.right />
          </button>
          {panel.choice !== undefined ? <DigBlock target={target} panel={panel} again /> : null}
        </>
      )}
    </>
  );
}

function OpenBody(props: Readonly<{ panel: PanelProps; resolved: Extract<ResolvedSelection, { kind: "open" }> }>) {
  const { panel } = props;
  const { question } = props.resolved;
  if (question.stillOpen !== undefined) return <StillOpenBody panel={panel} question={question} path={props.resolved.path} />;
  return <OpenPointBody panel={panel} resolved={props.resolved} />;
}

function OpenPointBody(props: Readonly<{ panel: PanelProps; resolved: Extract<ResolvedSelection, { kind: "open" }> }>) {
  const { panel } = props;
  const { question } = props.resolved;
  const dig = digFor(question, panel.digs);
  // A still-argued point is its own open question: show that point and what the second AI said about it.
  const point = question.kind === "STILL_ARGUED"
    ? panel.map.points.find((candidate) => `p:${candidate.id}` === question.id) ?? null
    : null;
  const points = point === null ? [] : [point];
  const counted = countTrust(points);
  // A dig of a point looks into one angle by default; the angles the AIs suggest for it are offered above its button, the first
  // ticked, and the button digs what is ticked (lib/v4/usePointAngles.ts). Without the page's angles: the point alone.
  const angles = panel.pointAngles?.of(question) ?? null;
  const digTarget: DigTarget = angles?.target ?? { kind: "open", questions: [question] };
  const angleRows = angles === null || panel.choice?.canDig === false ? null : (
    <V4PointAngles
      angles={angles}
      locked={(panel.digStarting?.(digTarget) ?? null) !== null}
      onToggle={(suggestionId) => panel.pointAngles?.toggle(question, suggestionId)}
      catalog={panel.catalog}
    />
  );
  return (
    <>
      <Section title={t(panel.catalog, "v4.panel.answerHere")} className="m4PanelAbout">
        <p className="b m4PanelText">{t(panel.catalog, dig === null ? "v4.panel.notYet" : "v4.panel.dugAlready")}</p>
        <p className="m4PanelText">{t(panel.catalog, whyOpenKey(question))}</p>
        {question.star ? <StarLine className="m4PanelText m4PanelStarLine" text={t(panel.catalog, "v4.panel.star")} /> : null}
      </Section>
      {point !== null ? <TrustSection {...counted} sameCompanyAgreed={counted.sameCompanyAgreed} points={points} panel={panel} /> : null}
      {dig === null
        ? (
          <>
            <p className="sm t2 m4PanelHint">{t(panel.catalog, "v4.panel.digDoes")}</p>
            {angleRows}
            <DigBlock target={digTarget} panel={panel} />
          </>
        )
        : (
          <>
            <button
              type="button"
              className="btn out sm m4Btn"
              onClick={(event) => panel.onSelect(`dig:${dig.link.childRunId}`, viaKeyboard(event))}
            >
              {t(panel.catalog, "v4.panel.seeDig")}<I.right />
            </button>
            {/* W3-4: an open question that already has a dig offers "Dig here too" (the deepest level: its line). */}
            {panel.choice !== undefined ? <>{angleRows}<DigBlock target={digTarget} panel={panel} again /></> : null}
          </>
        )}
    </>
  );
}

/** Stands in for the path's title while the sentence around it is read from the catalogue (the title is AI text). */
const PATH_MARK = "\u0000path\u0000";

/**
 * W3-4: digging again from a dig's panel: a dig of a path offers a way back to that path, where the person chooses what
 * to dig again; a dig of open questions digs the ones still on the map ("Dig here too"). Nothing at the deepest level but
 * its line; nothing for a dig that failed. dig-f13: the way back says where it goes ("Go to “Mostly renewables” to dig
 * again"), because everywhere else "Dig here too" starts a dig; and nothing is offered while the dig is still at work.
 */
function DigAgain(props: Readonly<{ panel: PanelProps; resolved: Extract<ResolvedSelection, { kind: "dig" }> }>) {
  const { panel } = props;
  const { dig, home } = props.resolved;
  if (panel.choice === undefined || dig.state === "FAILED" || digWorking(dig)) return null;
  if (!panel.choice.canDig) return panel.digOff === true ? null : <DeepestLine catalog={panel.catalog} />;
  // A dig of a path, or of a narrower point left open on one, is dug again from that path.
  const pathPlace = dig.link.openQuestionIds.find((id) => id.startsWith("path:") || openPointPathOf(id) !== null);
  if (pathPlace !== undefined && home.path !== null) {
    const pathId = home.path.id;
    const title = pathTitle(home.path, panel.catalog, 40);
    const [before = "", after = ""] = t(panel.catalog, "v4.nest.goDigAgain", { path: PATH_MARK }).split(PATH_MARK);
    return (
      <button type="button" className="btn out sm m4Btn m4PanelGoDig" onClick={(event) => panel.onSelect(`path:${pathId}`, viaKeyboard(event))}>
        <span>
          {before}
          <span data-ai-generated={title.ai ? "true" : undefined}>{title.text}</span>
          {after}
        </span>
      </button>
    );
  }
  const target = digAgainTarget(dig, panel.digs, panel.map, panel.choice.cardsApart === true, digPathsMax(panel.choice.planTier === "free"));
  return target === null ? null : <DigBlock target={target} panel={panel} again />;
}

/** dig-f28: a dig sent this long ago that still waits for a free spot is told so; until then it is only starting. */
const WAITING_TOLD_AFTER_MS = 10_000;

/** How much longer until a dig sent at `startedAt` has waited long enough to be told so (0: now; unknown start: now). */
function waitLeft(startedAt: string | null, now: number): number {
  const sent = startedAt === null ? Number.NaN : Date.parse(startedAt);
  if (Number.isNaN(sent)) return 0;
  // A start "in the future" (this device's clock is behind) waits the 10 seconds from now, never longer.
  return Math.min(WAITING_TOLD_AFTER_MS, Math.max(0, sent + WAITING_TOLD_AFTER_MS - now));
}

/**
 * dig-f28: a waiting dig's line. In its first 10 seconds "Starting your dig…"; after that "Waiting for a free spot. It
 * starts on its own. You can close this page." (no "usually within a minute" until the waits are measured). One timer,
 * for this dig only (the caller keys it by the dig).
 */
function WaitingLine(props: Readonly<{ startedAt: string | null; catalog: MessageCatalog }>) {
  const { startedAt } = props;
  const [waited, setWaited] = useState(() => waitLeft(startedAt, Date.now()) === 0);
  useEffect(() => {
    if (waited) return undefined;
    const timer = window.setTimeout(() => setWaited(true), waitLeft(startedAt, Date.now()));
    return () => window.clearTimeout(timer);
  }, [waited, startedAt]);
  return <>{t(props.catalog, waited ? "v4.panel.digState.WAITING" : "v4.undo.sendingDig")}</>;
}

function DigBody(props: Readonly<{ panel: PanelProps; resolved: Extract<ResolvedSelection, { kind: "dig" }> }>) {
  const { panel } = props;
  const { dig } = props.resolved;
  const headline = dig.headline?.trim() ?? "";
  // Art. 50(2) / dig-f20: each item marked by who wrote it (the person's own view or edit never), not the list as a whole.
  const more = dig.link.questions
    .map((question, at) => ({ question, ai: digQuestionIsAi(dig, at) }))
    .slice(1)
    .filter((item) => item.question.trim().length > 0);
  // W4-6: a dig of the new model writes no story; it says what became of its rewrite of the path it came from.
  const rewrite = dig.rewrite;
  const finished = rewrite !== undefined && rewrite !== null && (rewrite.state === "READY" || rewrite.state === "READY_WITH_RESERVATION")
    ? rewrite
    : null;
  // Owner review 3 Nov (wait-f2): one pause block, the same as the waiting card's, with Continue once the month has reset.
  const pause = pauseOfDig(dig);
  // dig-d1 B / dig-f32: a dig at work (running, or rewriting its path) shows the running dig's own panel; a dig still
  // waiting keeps its line (dig-f28), and one held at the month wall its pause block.
  const running = pause === null && dig.state !== "WAITING" && digWorking(dig);
  const oneCompany = panel.map.oneCompany === true;
  // What the dig gave back, when it kept its result: its word, what it settled and what is still open, first.
  const gave = running ? null : digViewResult(dig, panel.map, panel.digs);
  // A dig of a card writes no rewrite (so no "what the dig changed"): what moved in the answer because of it says why, from its version.
  const moved = gave === null || (dig.rewrite ?? null) !== null ? null : cardResultOfDig(dig, panel.map, panel.digs)?.moved ?? null;
  // dig-f32: a finished dig opens with the same result box as the path it rewrote (its mode word follows the box).
  const boxed = gave !== null || digResultOf(dig, props.resolved.home.path, oneCompany) !== null;
  // A finished dig's AI calls, all of them (its paths' and its own), one folded line.
  const digCalls = useRunCalls(dig.link.childRunId, dig.state === "DONE" && !running);
  const modeTag = dig.link.mode !== null && panel.showDigModes !== false
    ? <span className="tag m4PanelModeTag">{t(panel.catalog, `v4.digMode.${dig.link.mode}`)}</span>
    : null;
  return (
    <>
      {boxed ? (
        <>
          {gave === null ? <V4DigResult dig={dig} path={props.resolved.home.path} catalog={panel.catalog} oneCompany={oneCompany} /> : <V4DigGaveBack view={gave} catalog={panel.catalog} />}
          {/* Migration 0260: a rewrite served with no check, its checker never asked; our own words, so not marked as AI text. */}
          {finished?.not_checked === true ? <p className="sm t2 m4PanelHint" data-rewrite-not-checked="">{t(panel.catalog, "v4.answer.notChecked")}</p> : null}
          {moved === null ? null : (
            <p className="m4PanelText" data-dig-result-moved="">
              <span className="b">{t(panel.catalog, "v4.digResult.moved")}</span>{" "}<span data-ai-generated="true">{moved}</span>
            </p>
          )}
          {modeTag === null ? null : <p className="mp-pTagLine m4PanelText">{modeTag}</p>}
        </>
      ) : null}
      {more.length > 0
        ? (
          <Section title={t(panel.catalog, "v4.panel.digAlso")}>
            <ul className="mp-pList m4PanelWhy">
              {more.map((item, index) => <li key={index} data-ai-generated={item.ai ? "true" : undefined}>{item.question}</li>)}
            </ul>
          </Section>
        )
        : null}
      {running ? (
        <V4DigRunning
          key={dig.link.childRunId}
          dig={dig}
          progress={panel.openDigProgress ?? null}
          pathLine={props.resolved.home.path?.line ?? null}
          showMode={panel.showDigModes !== false}
          checkedAt={panel.openDigCheckedAt ?? null}
          catalog={panel.catalog}
          locale={panel.locale}
        />
      ) : null}
      {/* A dig waiting, held at the month wall, failed or done without a result box: its state line, as before. */}
      {running || boxed ? null : (
      <Section title={t(panel.catalog, "v4.panel.answerHere")}>
        {pause !== null ? (
          <>
            <V4MonthPause runId={dig.link.childRunId} pause={pause} catalog={panel.catalog} locale={panel.locale} className="m4PanelPause"
              focusAfter={() => panel.headingRef.current} />
            {dig.link.mode !== null && panel.showDigModes !== false ? <p className="mp-pTagLine m4PanelText"><span className="tag m4PanelModeTag">{t(panel.catalog, `v4.digMode.${dig.link.mode}`)}</span></p> : null}
          </>
        ) : (
          <p className={`state ${dig.waitsForAis !== undefined ? "wait" : digWorking(dig) ? "run" : dig.state === "FAILED" ? "bad" : "done"} m4PanelText`}>
            <i aria-hidden="true" />
            <span>
              {rewrite !== undefined && dig.state === "DONE"
                ? dotParts(digNote(dig, panel.catalog, panel.locale, oneCompany, panel.map.answerOneCompany)).join(" ")
                : dig.waitsForAis !== undefined ? t(panel.catalog, aisWaitKey(dig.waitsForAis, "dig"))
                : dig.state === "WAITING"
                  ? <WaitingLine key={dig.link.childRunId} startedAt={dig.link.startedAt} catalog={panel.catalog} />
                  : t(panel.catalog, `v4.panel.digState.${dig.state}`)}
              {/* dig-f8: Free has no Quick look / Thorough choice, so its digs carry no mode word. */}
              {dig.link.mode !== null && panel.showDigModes !== false
                ? <> <span className="tag m4PanelModeTag">{t(panel.catalog, `v4.digMode.${dig.link.mode}`)}</span></>
                : null}
            </span>
          </p>
        )}
        {dig.waitsForAis !== undefined
          ? <V4FinishedMailTick key={`mail-${dig.link.childRunId}`} runId={dig.link.childRunId} initial={dig.finishedMail === true} catalog={panel.catalog} /> : null}
        {pause === null && dig.state === "WAITING" && panel.onDigCancelOutcome !== undefined
          ? <V4CancelWaiting key={dig.link.childRunId} runId={dig.link.childRunId} catalog={panel.catalog}
            onOutcome={(outcome) => panel.onDigCancelOutcome?.(dig.link.childRunId, outcome)} />
          : null}
        {panel.failedDigs !== undefined
          ? <V4DigFailed dig={dig} failed={panel.failedDigs} digBusy={panel.digBusy} rest={panel.digRest ?? null} catalog={panel.catalog} />
          : null}
        {dig.state === "DONE" && rewrite === undefined
          ? (headline.length > 0
            ? <p className="q m4PanelHeadline" data-ai-generated="true">{headline}</p>
            : <p className="t2">{t(panel.catalog, "v4.panel.digNoHeadline")}</p>)
          : null}
      </Section>
      )}
      {dig.state === "DONE" && finished !== null ? <V4WhatChanged sentences={finished.what_changed} catalog={panel.catalog} /> : null}
      {dig.state === "DONE" && dig.counts !== null
        ? (
          <div className="m4PanelBar">
            <V4TrustBar counts={dig.counts} catalog={panel.catalog} size="large" showCounts sameCompanyAgreed={dig.sameCompanyAgreed} {...(dig.oneCompany === true ? { oneCompany: true } : {})} />
          </div>
        )
        : null}
      {dig.state === "DONE" ? <V4CallsFold counts={digCallCounts(digCalls)} scope="dig" catalog={panel.catalog} look="panel" /> : null}
      {dig.state === "DONE"
        ? (
          <Link
            className="btn out sm mp-pSelf m4Btn"
            href={levelHref(
              `/debates/${encodeURIComponent(dig.link.childRunId)}`,
              panel.linkLevel === undefined ? panel.readingLevel : panel.linkLevel
            )}
          >
            {t(panel.catalog, "v4.panel.openDig")}<I.right />
          </Link>
        )
        : null}
      <DigAgain panel={panel} resolved={props.resolved} />
    </>
  );
}

/** A heading is shown whole (map-f11): long enough for any title the map gives. */
const HEADING_MAX = 2_000;

/** The panel heading; the site's own fallback words are not marked as AI text (RULES-14). */
function headingOf(resolved: ResolvedSelection, map: V4Map, catalog: MessageCatalog): Title {
  // map-f25: a path's heading is its own label, uncut; its whole line (outcome words and all) is in "The answer here so far".
  if (resolved.kind === "path") return pathTitle(resolved.path, catalog, HEADING_MAX);
  if (resolved.kind === "open") return { text: resolved.question.text, ai: true, more: 0 };
  // map-f29 / dig-f20: what the dig looked into, in its own words, marked as AI text only when an AI wrote them.
  if (resolved.kind === "dig") return { ...digTitle(resolved.dig, catalog, HEADING_MAX, map), more: 0 };
  if (resolved.kind === "more") return { text: t(catalog, "v4.paths.moreHeading"), ai: false, more: 0 };
  // The person's own words; the lines added from their choices sit in "What we asked the AIs". Never marked as AI text (the
  // owner's Art. 50(2) rule: the question is theirs, even when an AI wrote some of its words first).
  return { text: ownWords(map.question), ai: false, more: 0 };
}

export function V4Panel(props: PanelProps) {
  const { map, catalog } = props;
  const resolved = resolveSelection(map, props.digs, props.selected);
  const heading = headingOf(resolved, map, catalog);
  // On a phone the pinned bar is the dig button of the question, a path or an open question (the panel's own is hidden, mp-pBarDigs), so
  // the box "Keep this dig private" sits beside the bar, for the bar's own dig, and the panel draws none: a box is never beside no button.
  // The same for the line that says every dig from this page stays private.
  const barDigs = props.digStartingAtTop === true && (resolved.kind === "root" || resolved.kind === "path" || resolved.kind === "open");
  const body: PanelProps = barDigs && (props.keepPrivate !== undefined || props.digsStayPrivate !== undefined)
    ? (({ keepPrivate: _box, digsStayPrivate: _line, ...rest }) => rest)(props) : props;
  return (
    // The design's panel (`.mp-panel`, `pathPanel` / `digPanel`): its body, then the dig block as its foot. The page's column
    // around it is the region ("This question"), so the panel itself is no second landmark.
    // map-f18: on a phone (the starting line at the top) the pinned bar carries the dig of the question, a path or an open
    // question, so the panel's own button there is hidden (mp-pBarDigs); a dig's panel keeps its buttons.
    <div className={cx(
      `mp-panel m4Panel m4Panel-${resolved.kind}`,
      props.digStartingAtTop === true && "mp-pPhone",
      barDigs && "mp-pBarDigs"
    )}>
      <div className="mp-pBody">
        <div className="stack g8">
          <Crumbs resolved={resolved} map={map} onSelect={props.onSelect} catalog={catalog} />
          {props.underCrumbs ?? null}
          {/* Task 61: "More to explore" is its own heading, with no kind word over it. */}
          {resolved.kind === "more" ? null : <p className="sm mut m4Eyebrow">{t(catalog, `v4.panel.kind.${resolved.kind}`)}</p>}
          {/* V 2026-12-10: a heading that is a whole answer shows its first sentence; the rest follows as paragraph teasers. */}
          <V4PanelHeading
            text={heading.text}
            cut={heading.ai && resolved.kind !== "root" && resolved.kind !== "more"}
            headingRef={props.headingRef}
            marks={{ "data-ai-generated": heading.ai ? "true" : undefined }}
          />
        </div>
        {resolved.kind === "root" ? <RootBody panel={body} /> : null}
        {resolved.kind === "path" ? <PathBody panel={body} resolved={resolved} /> : null}
        {resolved.kind === "open" ? <OpenBody panel={body} resolved={resolved} /> : null}
        {resolved.kind === "dig" ? <DigBody panel={body} resolved={resolved} /> : null}
        {resolved.kind === "more" ? <MoreBody panel={body} resolved={resolved} /> : null}
      </div>
    </div>
  );
}
