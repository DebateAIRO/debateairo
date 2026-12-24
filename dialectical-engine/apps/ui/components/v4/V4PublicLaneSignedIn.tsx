"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { publicAddedPathRefOf, type PublicDebate } from "@debateai/contract";
import {
  placeKeyOf, publicBoxKeptAt, type DigPress, type DigRefused, type LaneActions, type TypedNote, type TypedNotes, type V4PublicLaneConfig
} from "@/components/v4/V4PublicLane";
import { placeAboutLine } from "@/components/v4/digAbout";
import { t } from "@/lib/i18n/translate";
import { signInWasDeclinedSince } from "@/lib/signInAgain";
import { signInTripNotSent } from "@/lib/signInTrip";
import { useSignInTrip } from "@/lib/useSignInTrip";
import { crisisWordsOf, digTargetQuestions } from "@/lib/v4/askText";
import { effectiveDigMode } from "@/lib/v4/askConfig";
import { publicDebateLevel, readingLevelOf } from "@/lib/v4/debateLevel";
import { countedBeforeDig, typedInBrief } from "@/lib/v4/digBrief";
import { dropDigBriefs, dropDigKept } from "@/lib/v4/digKept";
import { digBriefWideOf, digPathsPercentOf, type DigBriefWide } from "@/lib/v4/digBriefWide";
import { publicDigPeriodLine } from "@/lib/v4/digQuota";
import { addDig, addDigs, addRefusedDig, DIG_UNDO_MS, digTargetKey, readDigUndo, waitingDigsHere, type AddDigInput, type DigTypedWords, type DigUndoResult } from "@/lib/v4/digUndo";
import { briefIsOfBefore, redrawnDigCauseKey } from "@/lib/v4/digPageChange";
import { NOT_DRAWN, type ReadPageAgain } from "@/lib/v4/pageRedraw";
import { cardLabel, firstByOf } from "@/lib/v4/mapLooks";
import { digTypicalShare, sharePeriodOf, typicalShareLine } from "@/lib/v4/money";
import { publicDigParentKey, publicDigShare, publicSuggestionsFor, rememberPublicDig, waitingPublicDig } from "@/lib/v4/publicDig";
import { pressPublicReport, publicDigAsk, publicReportWaitLine, type PublicPathView } from "@/lib/v4/publicPage";
import { timesShare } from "@/lib/v4/severalDigs";
import type { DigMode, PendingDig } from "@/lib/v4/types";
import { useDigClickCheck } from "@/lib/v4/useDigClickCheck";
import { usePublicDigRooms } from "@/lib/v4/useDigQuota";
import { useV4Ask, type V4AskOutcome } from "@/lib/v4/useV4Ask";
import { copyDigParent, digBoxAt, keptPrivate, privateCopyHref, typingInAnotherDigBox, usePrivateCopyLane } from "@/lib/v4/privateCopy";

/*
 * Phone loading (6 Dec 2026). This part was in V4PublicLane.tsx. It is the only part of a public debate's page that asks
 * (a signed-in reader's dig), so it alone needs the ask hook, and with the hook the self-harm check and its lists in 35
 * languages: about 700 kB of script before compression. In the lane's own file it went to every reader of a public page,
 * most of whom are not signed in and can start nothing. In a file of its own it is fetched only for a signed-in reader
 * (V4PublicLane.tsx fetches it once the session read says so); until it arrives the places are held, as they already were
 * while the presses got ready.
 */

/** A dig put aside while the tab is away for a sign-in: what its box pressed, and the press it shares with others (null: none). */
type DigAside = Readonly<{ path: PublicPathView; press: DigPress; batch: number | null }>;

const typedViews = (views: readonly string[]): readonly DigTypedWords[] =>
  views.map((view) => view.trim()).filter((view) => view.length > 0).map((text) => ({ of: "VIEW" as const, text }));

/**
 * A signed-in reader's presses, handed up to the lane (`onActions`) rather than wrapped around the page: the page under the lane keeps its
 * place in the tree when the session read answers, so nothing in it is drawn afresh (an open place, a scroll already made). Its dialogs
 * (consent, crisis help) are drawn here.
 */
export function SignedInActions({ debate, lane, returnPath, onActions }: Readonly<{
  debate: PublicDebate; lane: V4PublicLaneConfig; returnPath: LaneActions["returnPath"]; onActions: (actions: LaneActions | null) => void;
}>) {
  const { catalog, locale } = lane;
  // Read through a ref: the router is used only after a Start, and the presses are not made again because of it.
  const router = useRouter();
  const routerRef = useRef(router);
  const laneRef = useRef(lane);
  // On the person's private copy every dig started here is private; on the public page, the box decides, for a person it is offered to.
  const copy = usePrivateCopyLane();
  const copyRef = useRef(copy);
  useEffect(() => {
    copyRef.current = copy;
    routerRef.current = router;
    laneRef.current = lane;
  });
  // The page's one offer read decides the box, on the public page only (inside the copy there is no box).
  const privateCopyOffered = copy === null && lane.privateCopyOffered === true;
  // The owner's level ruling (5 Nov, question 15 and the second round: a public page shows each debate at the level it was
  // asked at): a dig asked here is asked, and its share read, at the debate's own level (its `reading_level`; none reads as
  // Plain words, lib/v4/debateLevel.ts), never the visitor's own, so "up to N%" agrees with what the dig is charged.
  // V4PublicPage draws the points at it too. A link to the dig's own page carries only a level the debate names itself
  // (`linkLevel`): with none, no level rides it, and the dig's map shows the level the dig was kept at.
  const level = publicDebateLevel(debate);
  const linkLevel = readingLevelOf(debate);
  const ask = useV4Ask({
    catalog,
    homeCatalog: lane.homeCatalog ?? {},
    newDebateCatalog: lane.newDebateCatalog ?? {},
    locale,
    crisisCountryHint: lane.crisisCountryHint,
    mode: "quick",
    readingLevel: level,
    // Once the debate shows a report, a further one waits for the reset like a dig (Task 56c, publicReportWaitLine): a dig refused
    // in a used-up month then says nothing of writing a report (lib/v4/publicPage.ts publicDigRefusalWords).
    publicReportWaits: (debate.reports ?? []).length > 0,
    // The wording the check offered for a refused dig's one own view goes back to the box that sent it (the last one sent from here).
    onAlternative: (text, dig) => {
      const place = sentFrom.current;
      if (!dig || place === null) return;
      setAlternative((last) => ({ place, text, serial: (last?.serial ?? 0) + 1 }));
    },
    // The typed texts the check found details in go back to the box that sent the dig: each pick the person typed to the view field it
    // came from, the dig's question to the brief. A pick the person only chose (a suggestion as written) has no field, and no note.
    onTypedTexts: (typedTexts) => {
      const place = sentFrom.current;
      if (place === null) return false;
      const views = new Map<number, TypedNote>();
      let question: TypedNote | null = null;
      for (const typed of typedTexts) {
        const note: TypedNote = { rewrite: typed.rewrite ?? null };
        if (typed.ref === "question") question = note;
        const pick = /^pick:(\d+)$/u.exec(typed.ref);
        const field = pick === null ? null : sentViews.current[Number(pick[1])] ?? null;
        if (field !== null) views.set(field, note);
      }
      setTypedNotes((last) => ({ place, serial: (last?.serial ?? 0) + 1, views, question }));
      return views.size > 0 || question !== null;
    }
  });
  const sentFrom = useRef<string | null>(null);
  // For each pick of the dig last sent, the place of the view field it came from among the box's views (null: a chosen suggestion).
  const sentViews = useRef<readonly (number | null)[]>([]);
  const [alternative, setAlternative] = useState<Readonly<{ place: string; text: string; serial: number }> | null>(null);
  const [typedNotes, setTypedNotes] = useState<TypedNotes | null>(null);
  const { submit, room, planTier, submitting, dialogs } = ask;
  // The send runs after the Undo window, perhaps once the person has left this page: it uses the hook's last submit, which
  // reads everything through refs (as the map's digs do).
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });
  // Whether this page is still on screen: a send still waiting then keeps its place, and one that meets a screen after it
  // has gone says so in its note (as the map's digs do, lib/v4/useDigQueue.tsx).
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // dig-f9: the crisis help and the one-time consent at the click, with the map's own piece (no second copy).
  const clickCheck = useDigClickCheck({ ensureConsent: ask.ensureConsent, offerCrisisHelp: ask.offerCrisisHelp });
  const share = useMemo(() => publicDigShare(room), [room]);
  // public-d3 A / journey-f8: the period, named once by the switch. The owner's answer to question 34 (5 Nov, A, and its
  // follow-up): every reader of a public page, its owner included, sees the period alone ("of today"; "of this month" on
  // Free). Only the person's own map adds "· you can still finish your report".
  const periodLine = share === null ? null : publicDigPeriodLine(room, catalog);
  // The typical line, where the room read carries one beside the share: a public page's, so without the map's "You can still
  // finish your report".
  const typicalLine = useMemo(() => {
    const line = share === null ? null : typicalShareLine(digTypicalShare(room), "publicDig", locale);
    return line === null ? null : t(catalog, line.key, line.values);
  }, [share, room, locale, catalog]);
  // The room read for a dig on this page, one per mode: what a dig of one path, or of one path for each candidate, takes, as the owner's
  // own map reads it for a dig of their own debate.
  const digRooms = usePublicDigRooms(room, debate.public_ref, level);
  const shareFor = useCallback((mode: DigMode): Readonly<{ percent: number; line: string }> | null => {
    const digRoom = digRooms[effectiveDigMode(mode, planTier)];
    const percent = publicDigShare(digRoom);
    if (percent === null) return null;
    const typical = typicalShareLine(digTypicalShare(digRoom), "publicDig", locale);
    return { percent, line: typical !== null ? t(catalog, typical.key, typical.values)
      : `${t(catalog, "v4.undo.barShare", { percent })} ${publicDigPeriodLine(digRoom, catalog)}` };
  }, [digRooms, planTier, locale, catalog]);
  // How wide's second option, its share in this page's own words (the typical line, else "up to N%" with its period).
  const digBriefWide = useCallback((picks: boolean, mode: DigMode): DigBriefWide => {
    const digRoom = digRooms[effectiveDigMode(mode, planTier)];
    return digBriefWideOf({ room: digRoom, picks, locale, line: (one) => {
      const typical = typicalShareLine(one.typical, "publicDig", locale);
      if (typical !== null) return t(catalog, typical.key, typical.values);
      return one.percent === null ? null : `${t(catalog, "v4.undo.barShare", { percent: one.percent })} ${publicDigPeriodLine(digRoom, catalog)}`;
    } });
  }, [digRooms, planTier, locale, catalog]);
  const publicRef = debate.public_ref;
  const question = debate.question;
  // A dig's English framing goes only into a dig of an English debate, whatever the page's language.
  const language = debate.language ?? null;
  const readAgain = useCallback<ReadPageAgain>(async (change, own) => await laneRef.current.readAgain?.(change, own) ?? NOT_DRAWN, []);
  const sayLeftBehind = useCallback((path: PublicPathView, message: string, typed: readonly DigTypedWords[]): void => {
    const named = publicDigAsk({ publicRef, question, path, views: [], chips: [], mode: "quick", catalog, locale, language, whole: true });
    if (named === null) return;
    addRefusedDig({ parentRunId: publicDigParentKey(publicRef, path.digRef), runIds: [], publicRef, message, typed,
      dig: { target: named.target, mode: "quick", sendsAt: Date.now() } });
  }, [publicRef, question, catalog, locale, language]);
  /** One dig as it will be sent, with what its click checks read; null when nothing could be built to send. `several`: one of a press of several cards. */
  const prepareDig = useCallback((path: PublicPathView, press: DigPress, several = false):
    Readonly<{ place: string; words: readonly string[]; input: () => AddDigInput }> | null => {
    // Owner N13: Free has no Thorough; its digs are quick looks.
    const mode = effectiveDigMode(press.mode, planTier);
    const sent = publicDigAsk({ publicRef, question, path, views: press.views, chips: press.chips, mode, catalog, locale, language,
      ...(press.brief === undefined ? {} : { brief: press.brief }), ...(press.whole === true ? { whole: true } : {}) });
    if (sent === null) return null;
    // What goes to the server: inside the copy always private (a dig of the person's own private dig under a place it found, else the
    // page's dig asked to be kept private); on the public page, kept private when the box was ticked; else the public dig, as before.
    const inCopy = copyRef.current;
    const parent = inCopy !== null ? copyDigParent(sent.parent, inCopy.runOfDigRef) : press.keepPrivate === true ? keptPrivate(sent.parent) : sent.parent;
    const goesPrivate = inCopy !== null || press.keepPrivate === true;
    // A dig on a still-argued point rewrites the point's whole path: its outcome is read against that path's line.
    const before = path.point?.pathLine ?? path.line;
    const first = digTargetQuestions(sent.target)[0] ?? "";
    const firstIsAi = firstByOf(sent.target) === "AI";
    // V, 2026-09-30 / V, 2026-09-29 (dig-f9): the person's own views read for crisis words, then the one-time consent, both
    // now, while this page can show them; the words are exactly the ones the send reads. Nothing waits until both pass.
    const place = `${publicDigParentKey(publicRef, path.digRef)}|${digTargetKey(sent.target)}`;
    // A brief's words the person wrote (an edited question, an answer of their own) are theirs, read with their views.
    const words = [...crisisWordsOf("dig", "", sent.parent), ...(press.brief?.ownWords ?? [])];
    // The question check's screen can only come with the server's answer, after the Undo window, so it names
    // the path the dig is about ("About your dig on “…”:"; the path's words are AI text).
    const about = placeAboutLine({ text: cardLabel(path.line), ai: true }, catalog);
    // The page sends the written views as own-view picks, in the order of their fields, empty fields left out (lib/v4/publicPage.ts).
    const written = press.views.flatMap((view, at) => (view.trim().length > 0 ? [at] : []));
    let ownView = 0;
    const pickFields = (sent.parent.picks ?? []).map((pick) => (pick.kind === "OWN_VIEW" ? written[ownView++] ?? null : null));
    const typedHere = (): readonly DigTypedWords[] => [...typedViews(press.views), ...typedInBrief(press.brief)];
    const send = async (dig: PendingDig): Promise<DigUndoResult> => {
      // The sign-in this dig needs was asked for and declined after its press (for another dig): it is not asked for twice.
      if (dig.oneCompany === undefined && signInWasDeclinedSince(dig.sendsAt - DIG_UNDO_MS)) {
        const kept = typedHere();
        return { kind: "REFUSED", message: t(catalog, "v4.undo.cancelled"), ...(kept.length === 0 ? {} : { typed: kept }) };
      }
      let outcome: V4AskOutcome;
      sentFrom.current = placeKeyOf(path);
      sentViews.current = pickFields;
      try {
        // ASK-4: a dig carries AI-written text around the person's views; the hook reads the views for crisis words itself.
        // One path for each candidate: the brief's signed candidates go as the dig's paths, with the line they were pressed for.
        // The brief's signed lines go with it, so the check can tell the ones the person kept from the ones they wrote.
        const briefRef = press.brief?.wordsRef;
        // A dig with a counted call before it says so, for what the page says when the dig is refused.
        const counted = countedBeforeDig(press.brief, sent.startPaths);
        const handOver = sent.startPaths === undefined && briefRef === undefined && !counted ? undefined
          : { questionLine: sent.questionLine, ...(sent.startPaths === undefined ? {} : { startPaths: sent.startPaths }), ownWords: [],
            ...(briefRef === undefined ? {} : { digBriefRef: briefRef }), ...(counted ? { countedBefore: true as const } : {}) };
        // A dig held for the one-company notice and started anyway goes again as it was sent, with the notice's sign.
        outcome = await (dig.oneCompany !== undefined
          ? submitRef.current(sent.questionLine, dig.mode, "dig", parent, undefined, about, handOver, { oneCompany: dig.oneCompany })
          : handOver === undefined
            ? submitRef.current(sent.questionLine, dig.mode, "dig", parent, undefined, about)
            : submitRef.current(sent.questionLine, dig.mode, "dig", parent, undefined, about, handOver));
      } catch {
        return { kind: "REFUSED", message: t(catalog, "v4.dig.failed") };
      }
      // What this tab keeps of the box goes with the dig that started; a brief found out of date goes alone.
      const keptAt = publicBoxKeptAt(publicRef, path, inCopy !== null);
      if (outcome.kind === "STARTED") dropDigKept(keptAt);
      else if (outcome.kind === "REFUSED" && (outcome.startPathsStale === true || briefIsOfBefore(outcome.pageChanged))) dropDigBriefs(keptAt);
      // A dig pressed from its brief whose signed paths Start found out of date: the box asks the brief again (V4PublicLane), saying whether
      // the dig was going on the person's private copy (only then may its line say the brief was out of date because of the copy's debate).
      if (outcome.kind === "REFUSED") {
        // The page is out of date: it is read again and redrawn first, so the reason is said beside what it speaks of. A box still there
        // takes the refusal over with the words still in it; one that went leaves them in the site's note.
        const typed = outcome.pageChanged === undefined && outcome.signInEnded !== true ? [] : typedHere();
        const own = several ? document.querySelector("[data-several-cards]") : digBoxAt(placeKeyOf(path));
        const shown = outcome.pageChanged !== undefined && mounted.current ? await readAgain(outcome.pageChanged, own) : NOT_DRAWN;
        const redrawn = outcome.pageChanged === undefined ? null : redrawnDigCauseKey(outcome.pageChanged, shown, sent.parent.places);
        return { kind: "REFUSED", message: redrawn === null ? outcome.message : t(catalog, redrawn), ...(typed.length === 0 ? {} : { typed }), ...(outcome.startPathsStale === true && press.brief !== undefined ? { briefStale: true as const } : {}),
          ...(outcome.startPathsStale === true && press.brief !== undefined && goesPrivate ? { onPrivateCopy: true as const } : {}),
          // "Its path is on the page now" is said only once the page shows what was read.
          ...(outcome.cardTaken === undefined || (outcome.cardTaken === "DUG" && shown.kind !== "DRAWN" && shown.kind !== "SAME") ? {} : { cardTaken: outcome.cardTaken }),
          ...(shown.kind === "GONE" ? { debateGone: true as const } : {}) };
      }
      // Only one company's AIs can be reached: the dig's note shows the notice, and may send this same dig again.
      if (outcome.kind === "STOPPED" && outcome.oneCompany !== undefined) {
        return { kind: "REFUSED", message: t(catalog, "v4.oneCompany.dig.body"), oneCompany: outcome.oneCompany };
      }
      // A screen took over: on this page it is on screen, so the note goes quietly. With the page gone nobody saw it, so
      // the note says the dig did not start and how to start it again (never a silent loss).
      if (outcome.kind !== "STARTED") return mounted.current ? { kind: "STOPPED" } : { kind: "REFUSED", message: t(catalog, "v4.public.dig.notStartedAway") };
      const startedAt = new Date().toISOString();
      // A dig kept private is never remembered as a public dig of this page. Inside the copy the page reads the copy again, and the dig
      // shows as running where it was dug; from the public page the person is taken to their copy, where it shows.
      // Kept private, it is on the copy or kept apart with it (a stray, which the copy's page names): the person goes there, unless they are
      // typing in another dig box on this page, whom the site's note then offers the way there instead.
      if (goesPrivate) {
        if (inCopy !== null) {
          inCopy.onStarted();
          return { kind: "STARTED", childRunId: outcome.runId, startedAt };
        }
        laneRef.current.onPrivateDigStarted?.();
        const href = privateCopyHref(publicRef);
        if (mounted.current && !typingInAnotherDigBox(placeKeyOf(path))) {
          routerRef.current.push(href);
          return { kind: "STARTED", childRunId: outcome.runId, startedAt };
        }
        return { kind: "STARTED", childRunId: outcome.runId, startedAt, privateCopyHref: href };
      }
      // public-d2 A: the person stays on the page; the card under the path is kept for this visit (memory only).
      // A card's dig adds a path of its own: its result is shown there, not on the card.
      const addsPath = path.card === undefined ? null : publicAddedPathRefOf(path.card.place);
      rememberPublicDig({ childRunId: outcome.runId, publicRef, pathRef: path.ref, digRef: path.digRef, ...(addsPath === null ? {} : { addsPath }),
        ...(path.point === undefined ? {} : { rewritesPath: path.point.path }), startedAt,
        notJoined: outcome.notJoined === true, before, first, firstIsAi });
      return { kind: "STARTED", childRunId: outcome.runId, startedAt };
    };
    const sharePeriod = sharePeriodOf(room);
    const input = (): AddDigInput => ({
      parentRunId: publicDigParentKey(publicRef, path.digRef),
      runIds: [],
      dig: { target: sent.target, mode, sendsAt: Date.now() + DIG_UNDO_MS },
      // dig-f8 / public-f14: the site's one note repeats the share, of its own window (Free's month, lib/v4/money.ts
      // sharePeriodOf), as the map's digs do.
      // One path for each candidate: the share of that many paths.
      // One path for each candidate: the share of that many paths, never one path's; one path: the dig read's share, else the page's.
      sharePercent: sent.startPaths === undefined ? shareFor(mode)?.percent ?? share
        : digPathsPercentOf(digRooms[mode], sent.startPaths.paths.length),
      ...(sharePeriod === "PERSON_DAY" ? {} : { sharePeriod }),
      period: sharePeriod === "PERSON_MONTH" ? "month" : "today",
      showMode: planTier !== "free",
      publicRef,
      again: { path, press },
      send,
      failedLine: t(catalog, "v4.dig.failed"),
      // Given up on only once this page has gone (a send that may still start is never called failed while it is open).
      unconfirmedLine: t(catalog, "v4.public.dig.unconfirmed"),
      alive: () => mounted.current
    });
    return { place, words, input };
  }, [publicRef, question, language, catalog, locale, planTier, share, room, shareFor, digRooms, readAgain]);
  const startDig = useCallback(async (path: PublicPathView, press: DigPress): Promise<number | DigRefused | null> => {
    // One waiting dig per box: a second press while it waits is the same dig.
    const waiting = waitingPublicDig(readDigUndo(), publicRef, path);
    if (waiting !== null) return waiting.id;
    const dig = prepareDig(path, press);
    if (dig === null) return { kind: "REFUSED", message: t(catalog, "v4.dig.failed") };
    if (!await clickCheck(dig.place, dig.words)) return null;
    if (!mounted.current) return null;
    // A dig of this box that started counting meanwhile is the same dig.
    const counting = waitingPublicDig(readDigUndo(), publicRef, path);
    return counting !== null ? counting.id : addDig(dig.input());
  }, [publicRef, catalog, clickCheck, prepareDig]);
  // Several cards under the main question: a dig of its own for each, with one click check and one Undo window for all of them.
  const startSeveral = useCallback(async (cards: readonly PublicPathView[], mode: DigMode): Promise<DigRefused | null> => {
    const digs = cards.map((card) => prepareDig(card, { chips: [], views: [], mode }, true));
    const ready = digs.filter((dig) => dig !== null);
    if (ready.length === 0 || ready.length < digs.length) return { kind: "REFUSED", message: t(catalog, "v4.dig.failed") };
    if (!await clickCheck(`${publicRef}|several`, ready.flatMap((dig) => dig.words)) || !mounted.current) return null;
    // A card whose own dig is already waiting is that dig, never a second one: the press then starts nothing.
    if (cards.some((card) => waitingPublicDig(readDigUndo(), publicRef, card) !== null)) return null;
    addDigs(ready.map((dig) => dig.input()), Date.now() + DIG_UNDO_MS);
    return null;
  }, [publicRef, catalog, clickCheck, prepareDig]);
  // The digs that waited when the tab went to Google for a sign-in are pressed again once the page is back; those of one press together.
  useSignInTrip(`public-digs:${publicRef}`, {
    carry: () => {
      const mine = waitingDigsHere((entry) => entry.publicRef === publicRef && entry.again !== undefined);
      return mine.length === 0 ? null : { for: "DIG", data: mine.map((entry): DigAside => ({ ...entry.again as DigAside, batch: entry.batch?.id ?? null })) };
    },
    ready: room !== null,
    putBack: (data, goes) => {
      if (!goes) return;
      const digs = data as readonly DigAside[];
      const presses = new Set(digs.map((dig) => dig.batch).filter((batch) => batch !== null));
      const started = [
        ...[...presses].map((batch) => digs.filter((dig) => dig.batch === batch)).map((together) => startSeveral(together.map((dig) => dig.path), together[0]!.press.mode)),
        ...digs.filter((dig) => dig.batch === null).map((dig) => startDig(dig.path, dig.press))
      ];
      void Promise.all(started).then((answers) => {
        if (answers.some((answer) => answer !== null && typeof answer === "object")) signInTripNotSent();
      }, signInTripNotSent);
    }
  });
  // What so many digs take together: the usual share of one so many times, else "up to" the sum of their shares.
  const severalShare = useCallback((count: number, mode: DigMode): string | null => {
    const digRoom = digRooms[effectiveDigMode(mode, planTier)];
    const typical = digTypicalShare(digRoom);
    // A first estimate's sentence speaks of one dig.
    const line = typical === null || typical.basis === "FIRST" ? null : typicalShareLine(timesShare(typical, count), "publicDig", locale);
    if (line !== null) return t(catalog, line.key, line.values);
    const percent = publicDigShare(digRoom) ?? share;
    return percent === null ? null : `${t(catalog, "v4.undo.barShare", { percent: percent * count })} ${publicDigPeriodLine(digRoom ?? room, catalog)}`;
  }, [digRooms, planTier, locale, catalog, share, room]);
  const writeReport = useCallback(() => pressPublicReport(debate.public_ref, { catalog, room, locale }), [debate.public_ref, catalog, room, locale]);
  const suggestionsFor = useCallback((path: PublicPathView) => publicSuggestionsFor(debate, path), [debate]);
  // Task 56c (public-f25): a further report waits for the reset once a report already shows; the button then says when.
  const reportWait = useMemo(() => {
    const line = publicReportWaitLine(room, debate, locale);
    return line === null ? null : t(catalog, line.key, line.values);
  }, [room, debate, locale, catalog]);
  const actions = useMemo<LaneActions>(() => ({
    signedIn: true, returnPath, planTier, busy: submitting, publicRef, level: linkLevel, share, periodLine, typicalLine, suggestionsFor, digBriefWide,
    shareFor, startDig, startSeveral, severalShare, readAgain, sayLeftBehind, writeReport, reportWait, alternative, typedNotes, privateCopyOffered
  }), [returnPath, planTier, submitting, publicRef, linkLevel, share, periodLine, typicalLine, suggestionsFor, digBriefWide, shareFor, startDig,
    startSeveral, severalShare, readAgain, sayLeftBehind, writeReport, reportWait, alternative, typedNotes, privateCopyOffered]);
  useEffect(() => {
    onActions(actions);
  }, [actions, onActions]);
  useEffect(() => () => onActions(null), [onActions]);
  return <>{dialogs}</>;
}
