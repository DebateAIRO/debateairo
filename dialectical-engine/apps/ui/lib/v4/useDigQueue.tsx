"use client";

import { useCallback, useEffect, useRef, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { StartPaths } from "@debateai/contract";
import type { AskRoom } from "@/lib/billing/room";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { signInWasDeclinedSince } from "@/lib/signInAgain";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { recordDig } from "./accountMemory.js";
import { crisisWordsOf, digLanguageOf, digQuestion, digTargetQuestions, ownWords } from "./askText.js";
import {
  addDig, addDigs, DIG_UNDO_MS, digTargetKey, readDigUndo, undoDig as undoWaitingDig, useDigUndo, waitingDigFor, waitingDigsHere, type DigTypedWords,
  type DigUndoEntry, type AddDigInput, type DigUndoResult
} from "./digUndo.js";
import type { V4DigQuota } from "./digQuota.js";
import { firstByOf, questionsByOf } from "./mapLooks.js";
import { useDigClickCheck } from "./useDigClickCheck.js";
import { sharePeriodOf } from "./money.js";
import { digPathsPercentOf } from "./digBriefWide.js";
import { askParentOf, digPickKeysOf, placesOf, removePick } from "./suggestions.js";
import { askedDigBoxId, digBoxKey, digPicksKey, dropDigBoxId, linkedBoxKey } from "./beforeStartId.js";
import { countedBeforeDig, typedInBrief } from "./digBrief.js";
import { briefPlaceOf } from "./digBriefPlace.js";
import { rootCardPlace } from "./digCardPlan.js";
import { pickPath, pickViewpoint } from "./digPathPlan.js";
import { cardNamedShort, linkedCardTakenWords } from "./publicPage.js";
import { dropDigBriefs, dropDigKept } from "./digKept.js";
import { dropPrivatePlace } from "./digPrivate.js";
import { dropDigPicks } from "./useDigCards.js";
import { briefIsOfBefore, redrawnDigCauseKey } from "./digPageChange.js";
import { NOT_DRAWN, type ReadPageAgain } from "./pageRedraw.js";
import { findPath } from "./mapModel.js";
import type { DigBriefChoice, DigLink, DigMode, DigTarget, PendingDig, V4DigDraft, V4Map } from "./types.js";
import { rememberSentDig } from "./useSentDigs.js";
import type { useV4Ask, V4AskOutcome } from "./useV4Ask.js";

/*
 * The map page's dig queue (dig-d3 B, owner pick 3 Nov; moved out of V4DebateClient so the page only wires it): a dig
 * pressed on the map waits out its Undo window in the site-wide list of lib/v4/digUndo.ts, keeps its Undo when the person
 * digs again or opens another page, and is sent one at a time. Nothing is sent before `sendsAt` (row D decision 1, N4).
 *
 * The screens a dig may need are asked AT THE PRESS, before its Undo window starts, while this page is on screen and can
 * show them (the review of 4 Nov; dig-f9, owner's screen review 3 Nov), with useV4Ask's own pieces (no second crisis text):
 *  - V, 2026-09-30: the person's own views in a dig are their words (ASK-4: never the AI-written text around them); words
 *    of a person in crisis get useV4Ask's help screen at once, and nothing waits or is sent;
 *  - V, 2026-09-29: the one-time data consent opens at the press; the Undo window starts only once it is given, and "No"
 *    starts nothing. A second press on the same place while it is open does nothing more.
 * The question check's screen cannot move to the press: it is the server's answer to a sent dig (ruling N4), so it may still
 * open after the Undo window; it then names the dig it is about ("About your dig on “Mostly renewables”:", `aboutOf`).
 * A send that still meets a screen after the page has gone says so in its note ("open the map and dig again") instead of
 * vanishing without a word. Memory only: nothing is kept in the browser's storage.
 */

/** Decision A: a dig started in this tab, in memory only (gone on reload). */
export type VisitDig = Readonly<{ link: DigLink; parentQuestion: string }>;

/**
 * The digs started in this tab. Module-level so they survive moving between V4 pages without a reload: the dig's own
 * page then knows when it started and where it came from.
 */
export const startedThisVisit = new Map<string, VisitDig>();

type DigAsk = Pick<ReturnType<typeof useV4Ask>, "submit" | "ensureConsent" | "offerCrisisHelp">;

/** A dig put aside while the tab is away for a sign-in: its path is named, and taken from the map again. */
type DigAside = Readonly<{ dig: PendingDig; pathId: string | null; /** The digs of one press have the same. */ press: number | null }>;
function digAside({ dig, batch }: DigUndoEntry): DigAside {
  const { target } = dig;
  const press = batch?.id ?? null;
  if (target.kind === "open" || target.path === null) return { dig, pathId: null, press };
  return { press, dig: { ...dig, target: { ...target, path: null } as unknown as DigTarget }, pathId: target.path.id };
}
function digFromAside({ dig, pathId }: Pick<DigAside, "dig" | "pathId">, map: V4Map): PendingDig | null {
  if (pathId === null) return dig;
  const path = findPath(map, pathId);
  return path === null ? null : { ...dig, target: { ...dig.target, path } as DigTarget };
}

/** The tray's keys of what a dig digs (picks, or open questions dug from their own panel). */
function digPickedKeys(target: DigTarget): readonly string[] {
  if (target.kind === "picks") return target.picks.map((pick) => pick.key);
  return target.kind === "open" ? target.questions.map((question) => `open:${question.id}`) : [];
}

const STOPPED: DigUndoResult = Object.freeze({ kind: "STOPPED" });

export type DigQueue = Readonly<{
  /** Every dig note of the site (digs in their Undo window, being sent, or just settled). */
  waitingDigs: readonly DigUndoEntry[];
  /** Puts a dig in its Undo window (a dig pressed here, or a failed dig tried again). */
  queueDig: (dig: PendingDig) => void;
  /**
   * A dig of this place, in the page's Quick look / Thorough choice; `brief`: started from its brief, which then gives its question;
   * `keepPrivate`: the box was ticked on the author's map of their public debate.
   */
  startDig: (target: DigTarget, brief?: DigBriefChoice, keepPrivate?: true) => void;
  /**
   * Several digs of one press, each of these a dig of its own: one consent and one Undo window for all of them. `mode`: theirs, where it is
   * not the page's own choice, and then what each of them takes (null, not known). `keepPrivate`: the box was ticked, for every one of them.
   * `pathsOf`: the one path of a dig of linked cards; undefined: that dig is one card.
   */
  startDigs: (targets: readonly DigTarget[], as?: Readonly<{ mode: DigMode; shareOf: (target: DigTarget) => number | null }>, keepPrivate?: true,
    pathsOf?: (target: DigTarget) => StartPaths | undefined) => void;
  undoDig: (id: number) => void;
}>;

export function useDigQueue(input: Readonly<{
  map: V4Map | null;
  canDig: boolean;
  servedRunId: string | null;
  servedQuestionLine: string | null;
  /** The debates above this one (top first): their report pages wait for a dig sent from here too (ruling F7). */
  aboveRunIds: readonly string[];
  /**
   * The dig buttons' quota (lib/v4/useDigQuota.ts), read at the press: the pressed button's own share (dig-f5), the window
   * it is of (public-f14), and whether new digs wait for a reset (dig-f11: then nothing starts).
   */
  digQuotaRef: Readonly<{ current: Readonly<{ quota: V4DigQuota; room: AskRoom | null }> }>;
  planTier: "free" | "premium";
  /** The Quick look / Thorough choice a new dig is sent with (owner N13: always quick on Free). */
  sentDigMode: DigMode;
  draftRef: Readonly<{ current: V4DigDraft }>;
  commitDraft: (draft: V4DigDraft) => void;
  setVisitLinks: Dispatch<SetStateAction<readonly DigLink[]>>;
  ask: DigAsk;
  /** A dig of this debate started counting (dig-f23: it ends the "Picks cleared" offer). */
  onCounting: () => void;
  /** dig-f9: the line the question check's screen opens with when it answers this dig ("About your dig on “…”:"). */
  aboutOf: (target: DigTarget) => ReactNode;
  /** report-d2: the report waits for digs or is written, so digging rests (its buttons say why); nothing starts. */
  digsRest: boolean;
  /**
   * Task 79 review: at the send, a path debate's dig's paths as they go (lib/v4/useDigCards.ts settled: the AI's
   * words for a row still being written at the press, when they came meanwhile). Absent: as pressed. It may wait for the words of a
   * linked path nobody wrote (lib/v4/useDigCards.ts settled, which never rejects).
   */
  settlePaths?: (paths: StartPaths) => StartPaths | Promise<StartPaths>;
  /** Whether these paths wait for words that only this page can ask for: the page is then not left for a sign-in. */
  waitsForWords?: (paths: StartPaths) => boolean;
  /** What the person typed for the one path of a dig of linked cards, as it was pressed. */
  typedForPaths?: (paths: StartPaths) => readonly DigTypedWords[];
  /** Start no longer takes the signed words of this dig of linked cards: they are to be written again. */
  onWordsStale?: (target: DigTarget) => void;
  /** A dig of this map started: before its picks are taken off the tray. */
  onStarted?: (target: DigTarget) => void;
  catalog: MessageCatalog;
  locale: string;
  /**
   * The language the debate on this map was argued in (its run's argument_language tag; null when not known): a dig's
   * English framing goes only into a dig of an English debate (askText.ts digFramedInEnglish). Absent: the page's locale
   * stands in for it.
   */
  debateLanguage?: string | null;
  /** At each send: the tray's key of each pick it sends, in order (a refusal that names the n-th pick is about that key). */
  onSending?: (pickKeys: readonly string[]) => void;
  /** The debate is public, so its digs go public too (they read a refusal named text by text). Absent or false: a private debate. */
  digsGoPublic?: boolean;
  /** Every dig from this page stays private, and the page says so or says nothing of public: each dig pressed here asks for exactly that (`stays_private`). */
  digsStayPrivate?: boolean;
  /** Each card under this map's main question is a dig of its own unless linked (the person's own map of their public debate). */
  cardsApart?: boolean;
  /** One dig kept private (the box ticked on the author's map of their public debate) started: its own choice has done its work. */
  onPrivateStarted?: (target: DigTarget) => void;
  /** Every such dig of its press started: the page takes the author to their private copy, where they show. Nothing of them is a dig of this map. */
  onKeptPrivate?: () => void;
  /** Where that private copy opens. The note of several digs offers it while some of them did not start, for the page then stays. */
  keptPrivateHref?: string | null;
  /**
   * A dig of a public debate was refused because this map is out of date: the page reads what it shows of the debate again and redraws, and
   * answers once that is on screen, or could not be read, or waits for an open box. Never rejects.
   */
  onPageChanged?: ReadPageAgain;
}>): DigQueue {
  const {
    map, canDig, servedRunId, servedQuestionLine, aboveRunIds, digQuotaRef, planTier, sentDigMode, draftRef, commitDraft,
    setVisitLinks, ask, onCounting, aboutOf, digsRest, settlePaths, catalog, locale, debateLanguage, onSending, digsGoPublic, digsStayPrivate, cardsApart
  } = input;
  const keptPrivateRef = useRef(input.onKeptPrivate);
  const keptPrivateHrefRef = useRef(input.keptPrivateHref);
  const privateStartedRef = useRef(input.onPrivateStarted);
  const pageChangedRef = useRef(input.onPageChanged);
  const startedRef = useRef(input.onStarted);
  const wordsStaleRef = useRef(input.onWordsStale);
  const settlePathsRef = useRef(settlePaths);
  const typedForPathsRef = useRef(input.typedForPaths);
  const mapRef = useRef(map);
  useEffect(() => {
    mapRef.current = map;
    keptPrivateRef.current = input.onKeptPrivate;
    keptPrivateHrefRef.current = input.keptPrivateHref;
    privateStartedRef.current = input.onPrivateStarted;
    pageChangedRef.current = input.onPageChanged;
    startedRef.current = input.onStarted;
    wordsStaleRef.current = input.onWordsStale;
    settlePathsRef.current = settlePaths;
    typedForPathsRef.current = input.typedForPaths;
  });
  const restRef = useRef(digsRest);
  useEffect(() => {
    restRef.current = digsRest;
  });
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const waitingDigs = useDigUndo();

  // The brief closed at Start, so what was written in it goes with the note of a dig that did not start. A view still picked at a place the
  // map still shows stays there and is not said twice; one whose path went from the map has no other place left.
  const typedIn = (dig: PendingDig): readonly DigTypedWords[] => {
    const placeShown = dig.target.kind !== "picks" || dig.target.path === null
      || (mapRef.current !== null && findPath(mapRef.current, dig.target.path.id) !== null);
    const onTray = new Set(mounted.current && placeShown ? draftRef.current.picks.map((pick) => pick.key) : []);
    const views = dig.target.kind !== "picks" ? [] : dig.target.picks.flatMap((pick): readonly DigTypedWords[] =>
      (pick.kind === "OWN_VIEW" && !onTray.has(pick.key) ? [{ of: "VIEW", text: pick.text }] : []));
    // The words of linked cards stay in their list on this map; with the map gone, the note has them.
    const joined = mounted.current || dig.paths === undefined ? [] : typedForPathsRef.current?.(dig.paths) ?? [];
    return [...views, ...joined, ...typedInBrief(dig.brief)];
  };
  const notStarted = (message: string, typed: readonly DigTypedWords[]): DigUndoResult => ({ kind: "REFUSED", message, ...(typed.length === 0 ? {} : { typed }) });

  /**
   * Leaves for the author's private copy. Going there loads the page anew, so it waits until the dig that just started has settled in the
   * site's list: while one is still being sent, the browser would ask whether to leave.
   */
  const leaveForCopy = (): void => {
    setTimeout(() => {
      if (mounted.current) keptPrivateRef.current?.();
    }, 0);
  };

  /** `press`: the digs kept private that one press started together, and those of them that have started. */
  const send = async (dig: PendingDig, parentRunId: string, parentQuestionLine: string, press?: Readonly<{ size: number; started: Set<string> }>): Promise<DigUndoResult> => {
    // The sign-in this dig needs was asked for and declined after its press (for another dig, or for its own joined words): it is not
    // asked for twice.
    if (dig.oneCompany === undefined && signInWasDeclinedSince(dig.sendsAt - DIG_UNDO_MS)) return notStarted(t(catalog, "v4.undo.cancelled"), typedIn(dig));
    let outcome: V4AskOutcome;
    // The paths as they go now (a combined question written during the Undo window goes with them). Joined words are here already: the dig
    // waited for them before it was sent (`before`).
    const settled = dig.paths === undefined ? undefined : settlePaths?.(dig.paths) ?? dig.paths;
    const paths = settled instanceof Promise ? await settled : settled;
    // The box this dig was made in: its one point's, the picks', or, under a public debate's main question, that of its linked cards. What
    // was asked for there is given to this dig, by the box's own id.
    const place = briefPlaceOf(dig.target);
    const boxKey = place !== null ? digBoxKey(parentRunId, place) : dig.target.kind !== "picks" ? null
      : cardsApart === true && dig.target.path === null ? linkedBoxKey(parentRunId, dig.target.picks.map((pick) => pick.key)) : digPicksKey(parentRunId, dig.target.path?.id ?? null);
    try {
      // ASK-4: a dig carries AI-written text, so it is sent as a dig (no client crisis pop-up on AI words). W3-4: with its
      // parent (the debate it digs, the places, the mode and the picks as sent).
      // The question check's screen can only come with the server's answer, after the Undo window, so it
      // names the dig it is about.
      // V4 start step, Task 79 (dig-f35): a path debate's dig of picks goes with its paths as the person shaped them (DIG_PICKS);
      // the words written on its rows had their crisis check at the press (V4DebateClient).
      // A dig started from its brief asks the brief's question (as the person left it); else it is written from the point.
      // A failed dig asked again word for word goes with its own question line.
      const question = dig.questionLine ?? digQuestion(dig.target, parentQuestionLine, catalog, digLanguageOf(debateLanguage, locale), dig.brief);
      // The box ticked on the author's map: the same dig, asked to go on their private copy (never public, decided by the server).
      const asked = askParentOf(parentRunId, dig.target, dig.mode);
      // Without its parent a dig would go as a question of its own, which on Free is public: one that stays private is not sent at all.
      if (asked === null && dig.staysPrivate === true) return notStarted(t(catalog, "v4.privateCopy.refused.KEEP_PRIVATE_PLACE_INVALID"), typedIn(dig));
      const parent = asked !== null && dig.keepPrivate === true ? { ...asked, keep_private: true }
        : asked !== null && dig.staysPrivate === true ? { ...asked, stays_private: true as const } : asked;
      // Where each pick sent sits on the tray, so a note about the n-th one goes under it.
      onSending?.(digPickKeysOf(dig.target));
      // The brief's signed lines go with it, so the check can tell the ones the person kept from the ones they wrote.
      const briefRef = dig.brief?.wordsRef;
      // A dig of a public debate says the page reads a refusal named text by text; a private debate's dig goes as before.
      // A dig held for the one-company notice and started anyway goes again as it was sent, with the notice's sign.
      // A dig with a counted call before it says so, for what the page says when the dig is refused.
      const counted = countedBeforeDig(dig.brief, paths);
      const boxId = boxKey === null ? undefined : askedDigBoxId(boxKey);
      const handOver = paths === undefined && briefRef === undefined && digsGoPublic !== true && !counted && boxId === undefined ? undefined : { questionLine: question,
        ...(paths === undefined ? {} : { startPaths: paths }), ownWords: [], ...(briefRef === undefined ? {} : { digBriefRef: briefRef }),
        ...(digsGoPublic === true ? { digOnPublic: true as const } : {}), ...(counted ? { countedBefore: true as const } : {}),
        ...(boxId === undefined ? {} : { beforeStartId: boxId }) };
      outcome = await (dig.oneCompany !== undefined
        ? ask.submit(question, dig.mode, "dig", parent, undefined, aboutOf(dig.target), handOver, { oneCompany: dig.oneCompany, ...(dig.waitForOthers === true ? { waitForOthers: true as const } : {}) })
        : handOver === undefined
          ? ask.submit(question, dig.mode, "dig", parent, undefined, aboutOf(dig.target))
          : ask.submit(question, dig.mode, "dig", parent, undefined, aboutOf(dig.target), handOver));
    } catch {
      outcome = { kind: "REFUSED", message: t(catalog, "v4.dig.failed") };
    }
    const waits = outcome.kind === "STARTED" && outcome.waitsForAis !== undefined ? { waitsForAis: outcome.waitsForAis } : {};
    // What this tab keeps of the dig's box goes with the dig that started; a brief found out of date goes alone.
    if (outcome.kind === "STARTED") {
      if (boxKey !== null) dropDigBoxId(boxKey);
      dropDigPicks(parentRunId, dig.target, cardsApart === true);
      if (boxKey !== null && (place !== null || (cardsApart === true && dig.target.kind === "picks" && dig.target.path === null))) dropDigKept(boxKey);
    } else if (outcome.kind === "REFUSED" && (outcome.startPathsStale === true || briefIsOfBefore(outcome.pageChanged)) && boxKey !== null) {
      dropDigBriefs(boxKey);
    }
    if (outcome.kind === "STARTED" && dig.keepPrivate === true) {
      // On the author's private copy, not a dig of this map: nothing of it is kept here; the author goes to their copy.
      const started: DigUndoResult = { kind: "STARTED", childRunId: outcome.runId, startedAt: new Date().toISOString(), ...waits };
      // Its own choice goes with it, and no other: a place chosen meanwhile stays as the person left it. Its cards are no picks any more, so
      // none is dug twice.
      dropPrivatePlace(parentRunId, dig.target);
      if (mounted.current) {
        privateStartedRef.current?.(dig.target);
        startedRef.current?.(dig.target);
        commitDraft(digPickedKeys(dig.target).reduce((left, key) => removePick(left, key), draftRef.current));
      }
      if (press === undefined) {
        leaveForCopy();
        return started;
      }
      // One of several: the page stays until every one of them has started, since the ones still to be sent, and the note that says why one
      // did not start, would go with it.
      press.started.add(digTargetKey(dig.target));
      if (press.started.size === press.size) leaveForCopy();
      const href = keptPrivateHrefRef.current ?? null;
      return href === null ? started : { ...started, privateCopyHref: href };
    }
    if (outcome.kind === "STARTED") {
      const startedAt = new Date().toISOString();
      const link: DigLink = {
        parentRunId,
        childRunId: outcome.runId,
        openQuestionIds: placesOf(dig.target),
        questions: digTargetQuestions(dig.target),
        mode: dig.mode,
        startedAt,
        // dig-f20: the person's own words are never marked as AI text (kept for this visit; the dig's answer tells later).
        firstBy: firstByOf(dig.target),
        // Art. 50(2): who wrote each question, so the person's own words in a dig of several picks are never marked either.
        questionsBy: questionsByOf(dig.target)
      };
      // Kept for this visit even when the page has gone meanwhile (Decision A: memory only), and in the account (N11:
      // which debate it came from, where on the map, its mode). Best-effort: without the record it is found by text.
      startedThisVisit.set(link.childRunId, { link, parentQuestion: ownWords(parentQuestionLine) });
      // dig-f12: "Try this dig again" digs exactly what was sent (memory only, lib/v4/useSentDigs.ts). Task 79 review: a path
      // debate's dig with the paths it went with, so it is tried again with them, never one path per pick.
      rememberSentDig(link.childRunId, { target: dig.target, mode: dig.mode, ...(paths === undefined ? {} : { paths }),
        ...(dig.brief === undefined ? {} : { brief: dig.brief }), ...(dig.questionLine === undefined ? {} : { questionLine: dig.questionLine }) });
      void recordDig(link);
      const started: DigUndoResult = { kind: "STARTED", childRunId: link.childRunId, startedAt, ...waits };
      if (!mounted.current) return started;
      // Shown at once (as working); the dig loop reads its real state straight away.
      setVisitLinks((previous) => [...previous.filter((known) => known.childRunId !== link.childRunId), link]);
      // The picks it was made of are taken off the tray (picks made during the send stay).
      startedRef.current?.(dig.target);
      const sentKeys = digPickedKeys(dig.target);
      if (sentKeys.length > 0) commitDraft(sentKeys.reduce((left, key) => removePick(left, key), draftRef.current));
      // dig-f10: the person stays where they are; the note says it started, with [See it].
      return started;
    }
    if (outcome.kind === "REFUSED") {
      if (outcome.signInEnded === true) return notStarted(outcome.message, typedIn(dig));
      // Linked cards of a public debate's main question: the refusal names the one another dig took. The link stays, with its words, until the person takes it out.
      const linked = digsGoPublic === true && dig.target.kind === "picks" && dig.target.path === null && dig.target.picks.length > 1 ? dig.target.picks : null;
      if (linked !== null && outcome.startPathsStale === true && mounted.current) wordsStaleRef.current?.(dig.target);
      const message = linked !== null && outcome.startPathsStale === true ? t(catalog, "v4.dig.failed") : outcome.message;
      // A card another dig took cannot be dug again, so it is no pick any more.
      if (outcome.cardTaken !== undefined && linked === null && mounted.current) {
        commitDraft(digPickedKeys(dig.target).reduce((left, key) => removePick(left, key), draftRef.current));
      }
      // With the map gone, whatever the reason, the note has what was typed.
      if (outcome.pageChanged === undefined) return notStarted(message, mounted.current ? [] : typedIn(dig));
      // This map is out of date: it is read again and redrawn first, so the reason is said beside what it speaks of.
      // The list the linked cards are in keeps the words in its own boxes over a drawing, so those do not hold it back.
      const list = linked === null ? null : document.querySelector("[data-dig-cards='']");
      const shown = mounted.current ? await pageChangedRef.current?.(outcome.pageChanged, list) ?? NOT_DRAWN : NOT_DRAWN;
      const redrawn = redrawnDigCauseKey(outcome.pageChanged, shown, askParentOf(parentRunId, dig.target, dig.mode)?.places ?? []);
      const typed = typedIn(dig);
      // "Its path is on the page now" is said only once the map shows what was read.
      const taken = outcome.cardTaken === "DUG" && shown.kind !== "DRAWN" && shown.kind !== "SAME" ? undefined : outcome.cardTaken;
      const takenPick = shown.kind === "GONE" ? undefined : linked?.find((pick) => rootCardPlace(pick) === outcome.takenCard);
      const takenCard = takenPick === undefined ? undefined : pickPath(takenPick.key, pickViewpoint(takenPick, 1), takenPick).question;
      const plain = redrawn === null ? message : t(catalog, redrawn);
      return { kind: "REFUSED", message: taken !== undefined && takenCard !== undefined ? linkedCardTakenWords(taken, cardNamedShort(takenCard), catalog) : plain,
        ...(typed.length === 0 ? {} : { typed }), ...(taken === undefined ? {} : { cardTaken: taken }), ...(taken === undefined || takenCard === undefined ? {} : { takenCard: { words: takenCard, without: plain } }),
        ...(shown.kind === "GONE" ? { debateGone: true as const } : {}) };
    }
    // Only one company's AIs can be reached: the dig's note shows the notice, and may send this same dig again.
    if (outcome.oneCompany !== undefined) return { kind: "REFUSED", message: t(catalog, "v4.oneCompany.dig.body"), oneCompany: outcome.oneCompany };
    // A pop-up took over: on this page it is on screen, so the note goes quietly. With the page gone nobody saw it, so
    // the note says the dig did not start and how to start it again (never a silent loss).
    return mounted.current ? STOPPED : notStarted(t(catalog, "v4.dig.notStartedAway"), typedIn(dig));
  };
  const sendRef = useRef(send);
  useEffect(() => {
    sendRef.current = send;
  });

  // dig-f9: the crisis check and the one-time consent at the press (lib/v4/useDigClickCheck.ts, shared with a public
  // page's dig box): one consent question at a time, and a second press on the same place while it is open does nothing.
  const clickCheck = useDigClickCheck({ ensureConsent: ask.ensureConsent, offerCrisisHelp: ask.offerCrisisHelp });

  /** A dig as it enters the site's list, priced from the quota as it reads now. */
  const waitingInput = useCallback((pressed: PendingDig, parentRunId: string, parentQuestionLine: string, press?: Readonly<{ size: number; started: Set<string> }>): AddDigInput => {
    // What the page said at the press goes with the dig, whichever button pressed it.
    const dig: PendingDig = digsStayPrivate === true ? { ...pressed, staysPrivate: true } : pressed;
    const quota = digQuotaRef.current;
    const sharePeriod = sharePeriodOf(quota.room);
    return {
      parentRunId,
      runIds: aboveRunIds,
      dig,
      // dig-f5 / dig-f8: the note repeats the share of the button that was pressed, of its own window (public-f14:
      // Free's is of this month; the server may name another, map-f33).
      // One path for each candidate: the share of that many paths, never one path's.
      sharePercent: dig.sharePercent !== undefined ? dig.sharePercent : dig.brief?.paths === undefined ? quota.quota.share(dig.target) : digPathsPercentOf(quota.room, dig.brief.paths.paths.length),
      ...(sharePeriod === "PERSON_DAY" ? {} : { sharePeriod }),
      showMode: planTier !== "free",
      // journey-f8: Free's share is of this month.
      period: sharePeriod === "PERSON_MONTH" ? "month" : "today",
      // The page may be gone by then: the send works from its last state (useV4Ask reads through refs).
      send: (waiting) => sendRef.current(waiting, parentRunId, parentQuestionLine, press),
      ...(dig.paths === undefined ? {} : { before: async () => { await settlePathsRef.current?.(dig.paths!); } }),
      failedLine: t(catalog, "v4.dig.failed"),
      unconfirmedLine: t(catalog, "v4.dig.unconfirmed"),
      alive: () => mounted.current
    };
  }, [aboveRunIds, digQuotaRef, planTier, catalog, digsStayPrivate]);

  const queueDig = useCallback((dig: PendingDig): void => {
    // W3-4: nothing is dug from the deepest level (the page offers no button there; this holds it). report-d2: nor while
    // the report waits for digs or is written (its buttons rest).
    if (map === null || !canDig || servedRunId === null || servedQuestionLine === null || digsRest) return;
    // One waiting dig per place: its buttons say it is starting, with its Undo, instead of starting a second one. The live
    // list is read (not this render's copy), so a quick second press never starts a second dig.
    if (waitingDigFor(readDigUndo(), servedRunId, dig.target) !== null) return;
    // dig-f11: while new digs wait for a reset, nothing starts (the buttons say so, greyed, with the reset time).
    if (digQuotaRef.current.quota.waitLine !== null) return;
    const parentRunId = servedRunId;
    const parentQuestionLine = servedQuestionLine;
    // V, 2026-09-30: the person's own views read as a person in crisis: useV4Ask's help screen now, and no dig. The words
    // checked are exactly the ones the send reads (askParentOf, crisisWordsOf). V, 2026-09-29 (dig-f9): the one-time
    // consent, asked while this page can show it; the Undo window starts from its yes.
    const delay = Math.max(0, dig.sendsAt - Date.now());
    void clickCheck(digTargetKey(dig.target), crisisWordsOf("dig", "", askParentOf(parentRunId, dig.target, dig.mode))).then((agreed) => {
      if (!agreed) return;
      // The same holds after the answer: one waiting dig per place, nothing while new digs wait or the report is written.
      if (restRef.current || waitingDigFor(readDigUndo(), parentRunId, dig.target) !== null) return;
      if (digQuotaRef.current.quota.waitLine !== null) return;
      addDig(waitingInput({ ...dig, sendsAt: Date.now() + delay }, parentRunId, parentQuestionLine));
    });
  }, [map, canDig, servedRunId, servedQuestionLine, digQuotaRef, clickCheck, digsRest, waitingInput]);

  /** The digs of one press; `place`: what a second press meanwhile is held by. */
  const queueDigs = useCallback((digs: readonly PendingDig[], place: string): void => {
    if (map === null || !canDig || servedRunId === null || servedQuestionLine === null || digsRest) return;
    const parentRunId = servedRunId;
    const parentQuestionLine = servedQuestionLine;
    // A card whose own dig already waits is that dig, never a second one: the press then starts nothing.
    const held = (): boolean => digQuotaRef.current.quota.waitLine !== null
      || digs.some((dig) => waitingDigFor(readDigUndo(), parentRunId, dig.target) !== null);
    if (held()) return;
    const words = digs.flatMap((dig) => crisisWordsOf("dig", "", askParentOf(parentRunId, dig.target, dig.mode)));
    void clickCheck(place, words).then((agreed) => {
      if (!agreed || restRef.current || held()) return;
      const sendsAt = Date.now() + DIG_UNDO_MS;
      const press = digs.some((dig) => dig.keepPrivate === true) ? { size: digs.length, started: new Set<string>() } : undefined;
      addDigs(digs.map((dig) => waitingInput({ ...dig, sendsAt }, parentRunId, parentQuestionLine, press)), sendsAt);
    });
  }, [map, canDig, servedRunId, servedQuestionLine, digQuotaRef, clickCheck, digsRest, waitingInput]);

  const startDigs = useCallback((targets: readonly DigTarget[], as?: Readonly<{ mode: DigMode; shareOf: (target: DigTarget) => number | null }>, keepPrivate?: true,
    pathsOf?: (target: DigTarget) => StartPaths | undefined): void => {
    queueDigs(targets.map((target): PendingDig => {
      const paths = pathsOf?.(target);
      return { target, mode: as?.mode ?? sentDigMode, sendsAt: 0, ...(as === undefined ? {} : { sharePercent: as.shareOf(target) }), ...(paths === undefined ? {} : { paths }),
        ...(keepPrivate === true ? { keepPrivate } : {}) };
    }), "several");
  }, [queueDigs, sentDigMode]);

  // The digs that waited when the tab went to Google for a sign-in are pressed again once the map is back, each with its Undo; the digs of one
  // press together, as they were: kept private, they leave for the copy once all of them have started.
  useSignInTrip(`digs:${servedRunId ?? ""}`, {
    carry: () => {
      const mine = waitingDigsHere((entry) => entry.publicRef === undefined && entry.parentRunId === servedRunId);
      if (mine.some(({ dig }) => dig.paths !== undefined && input.waitsForWords?.(dig.paths) === true)) return "STAYS";
      return mine.length === 0 ? null : { for: "DIG", data: mine.map(digAside) };
    },
    ready: map !== null && canDig && servedRunId !== null && servedQuestionLine !== null && !digsRest,
    putBack: (data, goes) => {
      if (!goes) return;
      const digs = (data as readonly DigAside[]).map((one) => ({ dig: digFromAside(one, map!), press: one.press }));
      if (digQuotaRef.current.quota.waitLine !== null || digs.some(({ dig }) => dig === null)) throw new Error("DIG_NOT_POSSIBLE_NOW");
      for (const { dig, press } of digs) if (press === null) queueDig({ ...dig!, sendsAt: Date.now() + DIG_UNDO_MS });
      for (const press of new Set(digs.map((one) => one.press))) {
        if (press !== null) queueDigs(digs.flatMap((one) => (one.press === press ? [one.dig!] : [])), `several:${press}`);
      }
    }
  });

  const startDig = useCallback((target: DigTarget, brief?: DigBriefChoice, keepPrivate?: true): void => {
    // How wide, one path for each candidate: the brief's signed candidates go as the dig's paths (DIG_PICKS), each the AI's.
    queueDig({ target, mode: sentDigMode, sendsAt: Date.now() + DIG_UNDO_MS, ...(brief === undefined ? {} : { brief }),
      ...(brief?.paths === undefined ? {} : { paths: brief.paths }), ...(keepPrivate === true ? { keepPrivate } : {}) });
  }, [queueDig, sentDigMode]);

  const undoDig = useCallback((id: number): void => {
    undoWaitingDig(id);
  }, []);

  // dig-f23: a dig being started ends the "Picks cleared" offer (its note would sit beside the dig's own note).
  const newestCounting = waitingDigs.reduce((newest, entry) =>
    (entry.phase === "COUNTING" && entry.parentRunId === servedRunId && entry.id > newest ? entry.id : newest), 0);
  useEffect(() => {
    if (newestCounting > 0) onCounting();
  }, [newestCounting, onCounting]);

  // A dig sent while this map was not on screen (the person had opened another page) shows once it has started.
  useEffect(() => {
    if (servedRunId === null) return;
    const started = waitingDigs.flatMap((entry) => {
      const result = entry.result;
      if (entry.parentRunId !== servedRunId || result?.kind !== "STARTED") return [];
      const visit = startedThisVisit.get(result.childRunId);
      return visit === undefined ? [] : [visit.link];
    });
    if (started.length === 0) return;
    setVisitLinks((previous) => {
      const known = new Set(previous.map((link) => link.childRunId));
      const fresh = started.filter((link) => !known.has(link.childRunId));
      return fresh.length === 0 ? previous : [...previous, ...fresh];
    });
  }, [waitingDigs, servedRunId, setVisitLinks]);

  return { waitingDigs, queueDig, startDig, startDigs, undoDig };
}
