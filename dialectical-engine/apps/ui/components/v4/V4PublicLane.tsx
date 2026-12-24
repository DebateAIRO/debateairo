"use client";

import Link from "next/link";
import { createContext, Fragment, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { WEB_CONTRACT_LIMITS, type DigSuggestion, type OwnPublicDebate, type PublicDebate, type PublicRefusalReason } from "@debateai/contract";
import { V4RefusalFacts } from "@/components/v4/V4RefusalFacts";
import { refusalWhyKey } from "@/lib/v4/refusalWords";
import { V4DigStartingLine } from "@/components/v4/V4DigUndo";
import { PublicDigCard, PublicDigChips, PublicDigModes, V4PublicDigNotes } from "@/components/v4/V4PublicDig";
import { I, Tile, TrustWord } from "@/components/ui/kit";
import { Fold } from "@/components/ui/live";
import { PublicSourceCard } from "@/components/v4/V4PublicSource";
import { CitedText } from "@/components/v4/V4CitedText";
import { sourcesLine } from "@/components/v4/V4Sources";
import { V4WaitCard } from "@/components/v4/V4WaitCard";
import { focusIsLost } from "@/lib/focusGuard";
import {
  DIG_RETURN_PARAM, DIG_RETURN_UNDER_PARAM, publicDigReturnPath, signInHrefs, usePublicSessionFollows, usePublicSessionTurn, usePublicSignedIn
} from "@/components/v4/V4PublicSession";
import { formatDate, t, type MessageCatalog } from "@/lib/i18n/translate";
import { publicDigBoxKey } from "@/lib/v4/beforeStartId";
import { dismissDig, undoDig, useDigUndo, type DigTypedWords } from "@/lib/v4/digUndo";
import { useWordsInBox } from "@/lib/v4/wordsInBoxes";
import { cardLabel } from "@/lib/v4/mapLooks";
import { publicDigAnchor, publicPathAnchor, usePublicDigsStarted, waitingPublicDig, type PublicDigSuggestion } from "@/lib/v4/publicDig";
import { digSourceTargets, type PublicAddition, type PublicPathView, type PublicReportPress } from "@/lib/v4/publicPage";
import { replayHighlight } from "@/lib/v4/highlight";
import { publicReportButtonState, publicReportHref, publicReportWriting, reportShown } from "@/lib/v4/publicReport";
import { focusInPlace, useFocusHandOff, type FocusHandOff } from "@/lib/v4/useFocusHandOff";
import { useWaitPolling } from "@/lib/v4/useWaitPolling";
import { contractClient } from "@/lib/contractClient";
import { levelHref } from "@/lib/v4/storage";
import { picksMax } from "@/lib/v4/suggestions";
import type { DigBriefChoice, DigMode, ReadingLevel } from "@/lib/v4/types";
import { V4DigBrief } from "@/components/v4/V4DigBrief";
import { goneChangeOf, ReadPageAgainContext, type ReadPageAgain, type ReadPageUnseen } from "@/lib/v4/pageRedraw";
import { V4TypedTextNote, type TypedNote } from "@/components/v4/V4TypedTextNote";
import type { DigBriefWide } from "@/lib/v4/digBriefWide";
import { closeDigKept, digWordsLate, digWordsOf, keepDigWords, reopenedDigBox, reopensDigBox, useDigKeptLate, useDigKeptVersion } from "@/lib/v4/digKept";
import { useDigKept } from "@/lib/v4/useDigKept";
import { useDigClickCheck } from "@/lib/v4/useDigClickCheck";
import { V4PublicDigCalls } from "./V4Calls";
import { SignedInActions } from "@/components/v4/V4PublicLaneSignedInLazy";
import { V4PrivateCopyDigsHere } from "@/components/v4/V4PrivateCopyDigState";
import type { SeveralDig } from "@/lib/v4/useLinkedCards";
import { useIsOwnPrivateRow, usePrivateCopyLane } from "@/lib/v4/privateCopy";

/*
 * Decisions 13, 16 and 22 of 31 Oct on a public page. Under each path: who added to it and when, the digs on it with their own paths, and "Dig into this";
 * the report button at the top of the page, with "Write a report". A signed-in stranger digs and writes on their own quota. The dig goes through the one ask hook (consent, room,
 * refusals), so the page starts nothing another way. Its words come from the reader's V4 catalogue, like V4's other labels.
 * Owner screen review (3 Nov): the map's dig flow (public-f11, dig-f25): Quick look, with Thorough on paid plans; the share before the press when the room read
 * says one; the site's one Undo window, during which nothing is sent or used (lib/v4/digUndo.ts). After it the person stays on the page, with a card under
 * the path (public-d2 A, V4PublicDig.tsx); the box starts with the path's own suggestions as chips when the public read carries them; "This will be public."
 * under the person's own words (journey-f20).
 * The wave-2 review (4 Nov): the press runs the map's own click checks (dig-f9, lib/v4/useDigClickCheck.ts): the crisis help on the person's own views and the
 * one-time consent come at the click, and the Undo window starts from the yes. A send still waiting while this page is open keeps its place (it is never called
 * failed while it may still start); one that met a screen after the page had gone says so in its note. The question check's screen names the path the dig is
 * about. journey-f13 / dig-f5: the box's buttons say "Dig here" and "Dig into this · up to 3%" ("Dig into your picks" for more), as on the map, with the
 * period named once by the switch (the period alone on a public page: the owner's answer to question 34, 5 Nov).
 */

/**
 * public-f9 (owner review, 3 Nov): while a report is written the page checks for it often at first, then less often, and not
 * at all while the tab is hidden (one check at once when it is shown again). Each step: until this long after the press,
 * check this often.
 */
const REPORT_CHECK_STEPS: ReadonlyArray<Readonly<{ untilMs: number; everyMs: number }>> = Object.freeze([
  { untilMs: 2 * 60_000, everyMs: 15_000 },
  { untilMs: 5 * 60_000, everyMs: 30_000 },
  { untilMs: Number.POSITIVE_INFINITY, everyMs: 60_000 }
]);
/**
 * public-f9 (the record's own number): after 10 minutes the card says it is taking longer than usual, with "Check again". report-f8's rule (the wave-2
 * review, 4 Nov): the page keeps checking slowly and says so, "This is taking longer than usual. We keep checking.", never that the report is still being
 * written, which the page cannot know.
 */
const REPORT_LONGER_AFTER_MINUTES = 10;
/** While the tab is hidden the checks pause: the next one comes when the tab is shown again (useWaitPolling checks at once then). */
const REPORT_HIDDEN_PAUSE_MS = 24 * 60 * 60_000;
/**
 * A check this soon after the last read reads nothing: when the checks slow down, useWaitPolling starts afresh with a check at once, which would read the
 * debate twice in a row.
 */
const REPORT_READ_GAP_MS = 1_000;
/** The report button's place at the top of the page: where "Write a report" brings a visitor back to after signing in. */
const REPORT_ANCHOR = "public-report";

export type V4PublicLaneConfig = Readonly<{
  catalog: MessageCatalog;
  homeCatalog: MessageCatalog | undefined;
  newDebateCatalog: MessageCatalog | undefined;
  locale: string;
  crisisCountryHint: string | null;
  /**
   * The server offers this signed-in person to keep a dig private (the page's one offer read, made only while the website's switch is on).
   * Only true draws the box "Keep this dig private".
   */
  privateCopyOffered?: boolean;
  /** A dig kept private was started from this page: the page reads the person's own copy again (its quiet line to it). */
  onPrivateDigStarted?: () => void;
  /**
   * A dig was refused because the page is out of date: the page reads the debate again and draws what it finds, and answers once that is on
   * screen, with what it found, or NOT_DRAWN once the read failed (the page then stays as it is). Never rejects. A private copy's page
   * never knows when it is (ReadPageUnseen). Absent: no read of its own.
   */
  readAgain?: ReadPageAgain | ReadPageUnseen;
}>;

/** A press that could not be put in its Undo window: nothing was built to send (the plain line). */
export type DigRefused = Readonly<{ kind: "REFUSED"; message: string }>;

/** What one press of "Start the dig" names: the chips tapped, the person's own views, and the mode. */
/** `brief`: a card's dig started from its brief (components/v4/V4DigBrief.tsx), whose question it asks. */
export type DigPress = Readonly<{ chips: readonly DigSuggestion[]; views: readonly string[]; mode: DigMode; brief?: DigBriefChoice;
  /** Started from a path's brief: with nothing picked, the whole path is dug. */
  whole?: boolean;
  /** The box "Keep this dig private" was ticked on the public page: the dig goes on the person's private copy, never on the page. */
  keepPrivate?: true }>;

export type LaneActions = Readonly<{
  /** null while the session read has not answered: the places are held, nothing is offered yet. */
  signedIn: boolean | null;
  /** This page's address, with the way back to one path's dig box (public-f13); null: the page itself. */
  returnPath(path: PublicPathView | null): string;
  planTier: "free" | "premium";
  busy: boolean;
  publicRef: string;
  /** The level the debate names itself, for the links to a dig's own page (null: it names none, or nobody is signed in). */
  level: ReadingLevel | null;
  /** public-f11: the dig's share before the press, when the room read says one for a dig (not yet on a public page). */
  share: number | null;
  /** public-d3 A: the period that share is of, named once by the switch (null: no share known). */
  periodLine: string | null;
  /** The typical line in that share's place, when the room read carries one ("Usually about …"); absent or null: the share. */
  typicalLine?: string | null;
  /** public-d2: the path's own suggestions, when the public read carries them. */
  suggestionsFor(path: PublicPathView): readonly PublicDigSuggestion[];
  /**
   * Whether the server offers this person to keep a dig private (the offer read: the site offers it and their plan is paid). Only true
   * draws the box "Keep this dig private"; absent, null (not read yet) and false draw nothing of it.
   */
  privateCopyOffered?: boolean | null;
  /**
   * How wide in the brief: one path for each candidate beside one path, with the usual share of that many paths. `picks`: the box holds the
   * person's own view or a chosen suggestion, so the dig argues one path. Absent: one path only.
   */
  digBriefWide?(picks: boolean, mode: DigMode): DigBriefWide;
  /**
   * A one-path dig's share in this mode and its line (the typical line, else "up to N%" with its period), from the room read for a dig
   * on this page; absent or null: the page's own `share` and lines above.
   */
  shareFor?(mode: DigMode): Readonly<{ percent: number; line: string }> | null;
  /**
   * Runs the click checks (crisis help, consent), then puts the dig in its Undo window (the site's one list): its id there, why nothing could be sent,
   * or null when a screen took over (the help screen, a "No" to the consent) and nothing waits.
   */
  startDig(path: PublicPathView, press: DigPress): Promise<number | DigRefused | null>;
  /**
   * The same for cards under the main question: a dig for each card, and one for the cards of a link, all in one Undo window. Null once they
   * wait (or a screen took over). Absent: the cards are dug one at a time.
   */
  startSeveral?(digs: readonly SeveralDig[], mode: DigMode): Promise<DigRefused | null>;
  /** What that many digs take together, in the words one dig's share is said in; null: not known. */
  severalShare?(count: number, mode: DigMode): string | null;
  /** A brief was refused because the page is out of date: the page is read again and redrawn (V4PublicLaneConfig readAgain). */
  readAgain?: ReadPageAgain;
  /** The box of `path` went with the redraw: the site's note says why, with what was typed in it. */
  sayLeftBehind?(path: PublicPathView, message: string, typed: readonly DigTypedWords[]): void;
  writeReport(): Promise<PublicReportPress>;
  /**
   * V4 start step, Task 56c (public-f25; owner answer Q20 B): once the debate already shows a report and new starts wait for the reset,
   * the words that say when a further report can start ("This report can start after 08:00."); null otherwise (signed out too).
   */
  reportWait: string | null;
  /**
   * A wording the question check offered for the one own view of a dig sent from a box on this page, refused for details that could
   * identify a person: the box it came from (`place`, placeKeyOf) puts it in that view's field. `serial` tells two offers apart.
   * Absent or null: none.
   */
  alternative?: Readonly<{ place: string; text: string; serial: number }> | null;
  /**
   * The check's notes for a dig sent from a box on this page and refused for details that could identify a person, text by text: the box
   * it came from (`place`), each own view's field they were found in (by its place in the views the box sent, `views`), and the dig's
   * question when they were found there, each with its proposed rewrite when one came. `serial` tells two refusals apart. Absent or
   * null: none.
   */
  typedNotes?: TypedNotes | null;
}>;

export type { TypedNote };
export type TypedNotes = Readonly<{ place: string; serial: number; views: ReadonlyMap<number, TypedNote>; question: TypedNote | null }>;

/** One dig box's place on the page: the dig it hangs under and the point it digs. */
export function placeKeyOf(path: PublicPathView): string {
  return `${path.digRef ?? ""}|${path.card?.place ?? path.point?.place ?? `path:${path.ref}`}`;
}

const LaneContext = createContext<LaneActions | null>(null);

/** What the page offers this reader; null outside a lane (a publication review). */
export function useLaneActions(): LaneActions | null {
  return useContext(LaneContext);
}

/** public-f23: who made each dig on the page, by the dig's reference, so a deeper level can say "From Quiet Heron's dig". */
const DigMakersContext = createContext<ReadonlyMap<string, string | null>>(new Map());

/** In the makers' list, a dig that is the person's own private dig on the copy this view is ("From your private dig"). */
export const OWN_PRIVATE_DIG = "\u0000own-private-dig";

/** Who made each dig on the page, by the dig's reference (the page's one list). */
export function useDigMakers(): ReadonlyMap<string, string | null> {
  return useContext(DigMakersContext);
}

/** The session comes from the page's one read (public-f13): a stranger's page is served alike to everyone, so what it offers is decided in the browser. */
export function V4PublicLaneProvider({ debate, lane, pageLine = null, gone = false, children }: Readonly<{ debate: PublicDebate; lane: V4PublicLaneConfig;
  /** The debate left the page: nothing more is offered on it, and a dialog that names something of it goes too. */
  gone?: boolean;
  /** A line of the page's own at the window's foot, above the notes of the digs pressed here. */
  pageLine?: ReactNode; children: ReactNode }>) {
  // The debate's page holds one lane around its head (the report button) and its body; the body's own provider then adds nothing.
  const outer = useContext(LaneContext);
  const signedIn = usePublicSignedIn();
  const returnPath = useCallback((path: PublicPathView | null) => publicDigReturnPath(debate.public_ref, path), [debate.public_ref]);
  // On the person's private copy, their own digs are named as theirs; public digs keep their makers' names.
  const isOwn = useIsOwnPrivateRow();
  // The dig boxes this tab keeps over a reload come back (lib/v4/digKept.ts).
  useDigKept(usePublicSessionFollows());
  const ownRefs = usePrivateCopyLane()?.ownRefs ?? null;
  const makers = useMemo(() => {
    const byDig = new Map<string, string | null>();
    for (const contribution of debate.contributions ?? []) {
      if (contribution.update_ref !== undefined && !byDig.has(contribution.update_ref)) {
        byDig.set(contribution.update_ref, isOwn(contribution.update_ref) ? OWN_PRIVATE_DIG : contribution.contributor);
      }
    }
    return byDig;
    // `isOwn` reads `ownRefs`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debate.contributions, ownRefs]);
  // Signed in, until the presses are ready the places are held, as while the session is read.
  const quiet = useMemo<LaneActions>(() => ({
    signedIn: signedIn === true ? null : signedIn, returnPath, planTier: "free", busy: false, publicRef: debate.public_ref, level: null, share: null, periodLine: null, suggestionsFor: () => [],
    startDig: async () => ({ kind: "REFUSED", message: "" }), writeReport: async () => ({ kind: "REFUSED", message: "" }), reportWait: null
  }), [signedIn, returnPath, debate.public_ref]);
  const [signedActions, setSignedActions] = useState<LaneActions | null>(null);
  if (outer !== null) return <>{children}</>;
  return (
    <DigMakersContext.Provider value={makers}>
      {/* Its script is fetched only for a signed-in reader (V4PublicLaneSignedInLazy.tsx); nothing shows in its place while it is on its way. */}
      {gone ? null : signedIn === true ? <SignedInActions debate={debate} lane={lane} returnPath={returnPath} onActions={setSignedActions} /> : null}
      {/* One place in the tree for the page, signed in or not: what it offers changes, the page is not drawn afresh. */}
      <LaneContext.Provider value={signedIn === true && signedActions !== null ? signedActions : quiet}>{children}</LaneContext.Provider>
      {/* journey-f21 / dig-f25: a dig pressed here keeps the site's one Undo note, bottom-left, as on the V4 pages. */}
      <V4PublicDigNotes catalog={lane.catalog} locale={lane.locale} pageLine={pageLine} />
    </DigMakersContext.Provider>
  );
}

function useDayWords(locale: string): (day: string) => string {
  // A contribution's day is a calendar date: said as written, whatever the reader's clock. r2-17 writes it without the year
  // ("added to this on 2 November"), and the owner's answer to question 4 (5 Nov 2026, A) keeps that shorter form.
  return (day) => formatDate(locale, `${day}T00:00:00.000Z`, { timeZone: "UTC", day: "numeric", month: "long" });
}

/**
 * The mark under a text of a dig on the public page that its author edited: they sent it in their own words after the check refused the
 * dig, and the check then allowed it (`PublicContribution.edited`). A text the check's own proposed version gave is not marked.
 */
export function V4EditedByAuthor({ catalog }: Readonly<{ catalog: MessageCatalog }>) {
  return <p className="sm mut" data-edited-by-author="">{t(catalog, "v4.public.editedByAuthor")}</p>;
}

/** r2-17: "Quiet Heron added to this on 2 November", a whole sentence; a name that went starts it as "A contributor". */
function Addition({ addition, catalog, locale }: Readonly<{ addition: PublicAddition; catalog: MessageCatalog; locale: string }>) {
  const day = useDayWords(locale);
  const date = day(addition.on);
  // On the person's private copy, their own private dig says so.
  const own = useIsOwnPrivateRow()(addition.ref);
  if (own) {
    return (
      <p className="sm mut" data-public-added-by data-private-copy-own-added="" {...(addition.from === undefined ? {} : { "data-public-added-path": addition.from })}>
        {addition.from !== undefined ? t(catalog, `v4.privateCopy.addedPath.${addition.from}`, { date }) : t(catalog, "v4.privateCopy.addedBy", { date })}
      </p>
    );
  }
  return (
    <p className="sm mut" data-public-added-by {...(addition.from === undefined ? {} : { "data-public-added-path": addition.from })}>
      {/* The addition that added the path itself says so, and from which kind of card under the main question it was dug, or from how many. */}
      {addition.cards !== undefined
        ? (addition.contributor === null
          ? t(catalog, "v4.public.addedPathGone.linked", { date, count: addition.cards })
          : t(catalog, "v4.public.addedPath.linked", { name: addition.contributor, date, count: addition.cards }))
        : addition.from !== undefined
        ? (addition.contributor === null
          ? t(catalog, `v4.public.addedPathGone.${addition.from}`, { date })
          : t(catalog, `v4.public.addedPath.${addition.from}`, { name: addition.contributor, date }))
        : addition.contributor === null
          ? t(catalog, "v4.public.addedByGone", { date })
          : t(catalog, "v4.public.addedBy", { name: addition.contributor, date })}
    </p>
  );
}

/**
 * r2-21: a signed-out visitor is offered both ways in, each bringing them back to the same place (public-f13). The redesign: a quiet card with a grey
 * mark (inside a debate nothing else is coloured), what the person would do, and the two links.
 */
function SignInChoice({ lead, returnPath, catalog }: Readonly<{ lead: string; returnPath: string; catalog: MessageCatalog }>) {
  const hrefs = signInHrefs(returnPath);
  return (
    <div className="fact pd-out" data-public-sign-in>
      <Tile icon="user" size="sm" />
      <p className="pd-outT">
        <span className="t2">{t(catalog, lead)}</span>
        <Link className="link" href={hrefs.signUp}>{t(catalog, "v4.public.signedOut.createAccount")}</Link>
        <Link className="link" href={hrefs.signIn}>{t(catalog, "v4.public.signedOut.logIn")}</Link>
      </p>
    </div>
  );
}

/** public-f13: the button's place, held while the session read has not answered, so nothing pops in under the reader. */
function HeldPlace({ label }: Readonly<{ label: string }>) {
  return <span className="btn out sm pd-held" aria-hidden="true" data-public-held>{label}</span>;
}

/** True when this page's address names this path's dig box: the way back after signing in (public-f13), from the address only. */
function addressOpensDig(path: PublicPathView): boolean {
  const query = new URLSearchParams(window.location.search);
  return query.get(DIG_RETURN_PARAM) === path.ref && (query.get(DIG_RETURN_UNDER_PARAM) ?? null) === path.digRef;
}

type ViewBox = Readonly<{ id: number; text: string }>;

/** Where focus goes once the box has drawn: a view's field, the open button, or the box's first control (back from sign-in). */
type FocusTarget = Readonly<{ kind: "FIELD"; id: number }> | Readonly<{ kind: "OPEN_BUTTON" }> | Readonly<{ kind: "FIRST"; scroll: boolean }>;

/**
 * "Dig here": the place's brief (what the dig will try to settle, as on the owner's map), with the path's own suggestions as chips (when
 * the page has them) and the person's own views, up to what their plan combines, on their own quota. Start puts the dig in the site's one
 * Undo window; nothing is sent before it ends. The redesign: a form, so it stays still; a suggestion is pressed in and out, "How this
 * works" is a small fold.
 */
export function V4PublicDigBox(props: DigBoxProps) {
  // Somebody else on the page: a box of their own, closed.
  const turn = usePublicSessionTurn();
  const [first] = useState(turn);
  return <DigBox key={turn} {...props} openAtFirst={props.openAtFirst === true && turn === first} />;
}
type DigBoxProps = Readonly<{ path: PublicPathView; catalog: MessageCatalog; locale: string;
  /** "Dig here" was already pressed for this place, on another part of the page. */
  openAtFirst?: boolean }>;

function DigBox({ path, catalog, locale, openAtFirst = false }: DigBoxProps) {
  const actions = useContext(LaneContext);
  const ids = useId();
  const [open, setOpen] = useState(openAtFirst);
  const [views, setViews] = useState<readonly ViewBox[]>([{ id: 0, text: "" }]);
  // A closed box keeps its views for when it is opened again.
  const typedViews: readonly DigTypedWords[] = views.map((view) => ({ of: "VIEW", text: view.text }));
  useWordsInBox(typedViews);
  const [chosen, setChosen] = useState<readonly DigSuggestion[]>([]);
  // public-d2: with chips, "Or write your own" is folded until tapped.
  const [writing, setWriting] = useState(false);
  const [mode, setMode] = useState<DigMode>("quick");
  const nextView = useRef(1);
  const [refusal, setRefusal] = useState<string | null>(null);
  // The dig this box put in its Undo window, until it started, was refused or was undone.
  const [pendingId, setPendingId] = useState<number | null>(null);
  // dig-f9: the click's checks (the crisis help, the one-time consent) are open: Start waits for them.
  const [checking, setChecking] = useState(false);
  // The box "Keep this dig private": unticked every time the dig box opens, never remembered.
  const [keepPrivate, setKeepPrivate] = useState(false);
  // The brief asked again after Start found it out of date: at most once while the box is open (what was asked for it stays, until its dig starts).
  // `briefAgain`: the line the brief then says (V4DigBrief againWords), until the next press; `onCopy`: the dig was going on her copy.
  const [briefRound, setBriefRound] = useState(0);
  const [briefAskedAgain, setBriefAskedAgain] = useState(false);
  const [briefAgain, setBriefAgain] = useState<Readonly<{ onCopy: boolean }> | null>(null);
  useEffect(() => {
    if (!open) {
      setKeepPrivate(false);
      setBriefAskedAgain(false);
      setBriefAgain(null);
    }
  }, [open]);
  // On the person's private copy: its digs' states where they show, and every dig started here private.
  const copy = usePrivateCopyLane();
  // What this tab keeps of the box over a reload (lib/v4/digKept.ts): its words and choices come back, and it is open if it was. A box
  // that was open for a private dig waits until that is offered again, so no brief is asked for the other kind of dig meanwhile.
  const keptAt = actions === null ? undefined : publicDigBoxKey(actions.publicRef, placeKeyOf(path), copy !== null);
  const keptVersion = useDigKeptVersion();
  const broughtBack = useRef<string | null>(null);
  const offersPrivate = actions?.privateCopyOffered === true;
  const chipsHere = actions?.signedIn === true ? actions.suggestionsFor(path) : null;
  useEffect(() => {
    if (keptAt === undefined || keptVersion === null || chipsHere === null || broughtBack.current === keptAt) return;
    const held = digWordsOf(keptAt);
    const reopens = reopensDigBox(keptAt);
    if (reopens && held?.keepPrivate === true && copy === null && !offersPrivate) return;
    broughtBack.current = keptAt;
    if (held === null) return;
    const texts = Array.isArray(held.views) ? held.views.filter((text): text is string => typeof text === "string") : [];
    if (texts.length > 0) {
      const first = nextView.current;
      nextView.current += texts.length;
      setViews(texts.map((text, at) => ({ id: first + at, text })));
    }
    if (Array.isArray(held.chosen)) setChosen(chipsHere.map((chip) => chip.suggestion).filter((one) => (held.chosen as unknown[]).includes(one.suggestion_id)));
    setWriting(held.writing === true);
    if (held.mode === "quick" || held.mode === "thorough") setMode(held.mode);
    if (!reopens) return;
    reopenedDigBox(keptAt);
    setKeepPrivate(held.keepPrivate === true && copy === null);
    setOpen(true);
  }, [keptAt, keptVersion, chipsHere, copy, offersPrivate]);
  // It came only after the box was opened again: what the person has given since stays, and the rest comes back.
  const late = useDigKeptLate();
  const lateSeen = useRef(late);
  useEffect(() => {
    if (lateSeen.current === late || chipsHere === null) return;
    lateSeen.current = late;
    const held = keptAt === undefined ? null : digWordsLate(keptAt);
    if (held === null) return;
    const texts = Array.isArray(held.views) ? held.views.filter((text): text is string => typeof text === "string" && text.trim().length > 0) : [];
    const first = nextView.current;
    nextView.current += texts.length;
    setViews((now) => {
      const fresh = texts.map((text, at) => ({ id: first + at, text })).filter((one) => !now.some((view) => view.text === one.text));
      return fresh.length === 0 ? now : [...now.filter((view) => view.text.trim().length > 0), ...fresh];
    });
    if (Array.isArray(held.chosen)) {
      const back = chipsHere.map((chip) => chip.suggestion).filter((one) => (held.chosen as unknown[]).includes(one.suggestion_id));
      setChosen((now) => [...now, ...back.filter((one) => !now.some((mine) => mine.suggestion_id === one.suggestion_id))]);
    }
    if (held.writing === true) setWriting(true);
    if (held.keepPrivate === true && copy === null && offersPrivate) setKeepPrivate(true);
  }, [late, keptAt, chipsHere, copy, offersPrivate]);
  useEffect(() => {
    if (keptAt !== undefined && open) keepDigWords(keptAt, { views: views.map((view) => view.text), chosen: chosen.map((one) => one.suggestion_id), writing, mode, keepPrivate });
  }, [keptAt, open, views, chosen, writing, mode, keepPrivate]);
  const box = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const firstChip = useRef<HTMLButtonElement | null>(null);
  const fields = useRef(new Map<number, HTMLTextAreaElement>());
  const focusNext = useRef<FocusTarget | null>(openAtFirst ? { kind: "FIRST", scroll: false } : null);
  const signedIn = actions?.signedIn ?? null;
  const publicRef = actions?.publicRef ?? "";
  const entries = useDigUndo();
  const startedDigs = usePublicDigsStarted(publicRef, path);
  const returned = useRef(false);
  useEffect(() => {
    // Once, when the session is known: the address keeps naming this box, so a reload lands here again, and nothing else is kept.
    if (returned.current || signedIn !== true) return;
    returned.current = true;
    if (!addressOpensDig(path)) return;
    // The way back has done its work: it leaves the address, so a later visit to this place opens nothing by itself.
    const url = new URL(window.location.href);
    url.searchParams.delete(DIG_RETURN_PARAM);
    url.searchParams.delete(DIG_RETURN_UNDER_PARAM);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    focusNext.current = { kind: "FIRST", scroll: true };
    setOpen(true);
  }, [signedIn, path]);
  useEffect(() => {
    // A target whose element is not drawn yet waits for the render that draws it (the box opened from the address).
    const target = focusNext.current;
    if (target === null) return;
    if (target.kind === "OPEN_BUTTON") {
      if (openButton.current === null) return;
      focusNext.current = null;
      openButton.current.focus();
      return;
    }
    // The box opens on its brief: focus goes to the brief's first line, where its state is said.
    const briefLine = target.kind === "FIRST" ? box.current?.querySelector<HTMLElement>(".m4DigBriefStatus") ?? null : null;
    const field = target.kind === "FIELD" ? fields.current.get(target.id) : briefLine ?? firstChip.current ?? fields.current.get(views[0]!.id);
    if (field === undefined || field === null) return;
    focusNext.current = null;
    const scroll = target.kind === "FIRST" && target.scroll;
    if (scroll) box.current?.scrollIntoView?.({ block: "center" });
    field.focus({ preventScroll: scroll });
  });
  // A wording the check offered for this box's one own view (its dig was refused for details that could identify a person): it takes
  // that view's place in its field, the box opens on it, and the cursor goes there. Nothing is sent.
  const alternative = actions?.alternative ?? null;
  const appliedAlternative = useRef(0);
  useEffect(() => {
    if (alternative === null || alternative.serial === appliedAlternative.current || alternative.place !== placeKeyOf(path)) return;
    appliedAlternative.current = alternative.serial;
    const written = views.filter((view) => view.text.trim().length > 0);
    const target = written.length === 1 ? written[0]! : views.length === 1 ? views[0]! : null;
    if (target === null) return;
    setViews(views.map((view) => (view.id === target.id ? { ...view, text: alternative.text } : view)));
    setRefusal(null);
    setWriting(true);
    setOpen(true);
    focusNext.current = { kind: "FIELD", id: target.id };
  }, [alternative, path, views]);
  // The check's notes for a dig this box sent, found text by text: a note under each view field the details were found in, and one
  // above Start for the dig's question. The box opens on them, the cursor in the first field with a note. Nothing is sent.
  const typedNotes = actions?.typedNotes ?? null;
  const appliedNotes = useRef(0);
  const [notes, setNotes] = useState<ReadonlyMap<number, TypedNote>>(new Map());
  const [questionNote, setQuestionNote] = useState<TypedNote | null>(null);
  const [questionOffer, setQuestionOffer] = useState<Readonly<{ text: string; serial: number }> | null>(null);
  useEffect(() => {
    if (typedNotes === null || typedNotes.serial === appliedNotes.current || typedNotes.place !== placeKeyOf(path)) return;
    appliedNotes.current = typedNotes.serial;
    const byField = new Map<number, TypedNote>();
    for (const [at, note] of typedNotes.views) {
      const view = views[at];
      if (view !== undefined) byField.set(view.id, note);
    }
    setNotes(byField);
    setQuestionNote(typedNotes.question);
    if (byField.size > 0) setWriting(true);
    setOpen(true);
    const first = views.find((view) => byField.has(view.id));
    if (first !== undefined) focusNext.current = { kind: "FIELD", id: first.id };
  }, [typedNotes, path, views]);
  // "Use this wording" under a field: the rewrite takes the field's place, its note goes, and the cursor goes there. Nothing is sent.
  const applyRewrite = (id: number, text: string): void => {
    setViews((before) => before.map((view) => (view.id === id ? { ...view, text } : view)));
    setNotes((before) => {
      const next = new Map(before);
      next.delete(id);
      return next;
    });
    focusNext.current = { kind: "FIELD", id };
  };
  // What became of the dig this box sent: started (the box closes; the card under the path takes over), refused (the box
  // stays with the person's words and says why here, so the site's note steps back), or undone (the box is as it was).
  const pending = pendingId === null ? null : entries.find((entry) => entry.id === pendingId) ?? null;
  const phase = pending?.phase ?? null;
  useEffect(() => {
    if (pendingId === null) return;
    if (phase === "STARTED") {
      setPendingId(null);
      setViews([{ id: nextView.current, text: "" }]);
      nextView.current += 1;
      setChosen([]);
      setWriting(false);
      // Focus that was in the box (or got lost with it) goes to "Dig into this"; focus the person took elsewhere stays there.
      if (focusIsLost() || (box.current?.contains(document.activeElement) ?? false)) focusNext.current = { kind: "OPEN_BUTTON" };
      setOpen(false);
    } else if (phase === "REFUSED" && pending?.result?.kind === "REFUSED" && pending.result.oneCompany !== undefined) {
      // Only one company's AIs can be reached: the site's note shows the notice and its two buttons, and this box follows that dig on
      // (it starts, or the note is closed and the box is as it was).
    } else if (phase === "REFUSED") {
      const result = pending?.result;
      // Start found the brief out of date: it is asked again once, and the brief says what happened once the fresh one is shown (never
      // while it is asked, nor over a refusal of it). Refused the same way again, the plain line, and nothing more is asked.
      if (result?.kind === "REFUSED" && result.briefStale === true && !briefAskedAgain) {
        setBriefAskedAgain(true);
        setBriefRound((round) => round + 1);
        setBriefAgain({ onCopy: result.onPrivateCopy === true });
      } else {
        setRefusal(result?.kind === "REFUSED" ? result.message : t(catalog, "v4.dig.failed"));
      }
      dismissDig(pendingId);
      setPendingId(null);
    } else if (phase === null || phase === "CANCELLED") {
      setPendingId(null);
    }
  }, [pendingId, phase, pending, catalog, briefAskedAgain]);
  // Its dig may wait without a press in this very box: pressed again after a sign-in took the tab away. The box follows it all the same.
  const pressedElsewhere = open && pendingId === null ? waitingPublicDig(entries, publicRef, path) : null;
  const follows = pressedElsewhere === null || pressedElsewhere.batch !== undefined ? null : pressedElsewhere.id;
  useEffect(() => { if (follows !== null) setPendingId(follows); }, [follows]);
  if (actions === null) return null;
  if (actions.signedIn === null) return <HeldPlace label={t(catalog, "v4.public.dig.open")} />;
  if (!actions.signedIn) return <SignInChoice lead="v4.public.signedOut.dig" returnPath={actions.returnPath(path)} catalog={catalog} />;
  // On the copy, a dig of it still running or not finished says so here, where it was dug; the cards of public digs started on the public
  // page are that page's, never the copy's.
  const cards = copy !== null
    ? <V4PrivateCopyDigsHere place={path} catalog={catalog} />
    : startedDigs.map((dig) => (
      <PublicDigCard key={dig.childRunId} dig={dig} catalog={catalog} locale={locale}
        openHref={levelHref(`/debates/${encodeURIComponent(dig.childRunId)}`, actions.level)} />
    ));
  // A copy closed for a review starts nothing.
  if (copy !== null && !copy.open) return <>{cards}</>;
  // The dig goes on the person's private copy: inside the copy always, on the public page when the box is ticked.
  const offersBox = copy === null && actions.privateCopyOffered === true;
  const goesPrivate = copy !== null || (offersBox && keepPrivate);
  if (!open) {
    return (
      <>
        {cards}
        <p>
          <button type="button" ref={openButton} className="btn out sm" data-public-dig-open
            onClick={() => { focusNext.current = { kind: "FIRST", scroll: false }; setOpen(true); }}>
            <I.search />{t(catalog, "v4.public.dig.open")}
          </button>
        </p>
      </>
    );
  }
  const chips = actions.suggestionsFor(path);
  const waiting = waitingPublicDig(entries, publicRef, path);
  const locked = waiting !== null;
  const showViews = chips.length === 0 || writing;
  const max = picksMax(actions.planTier);
  const full = chosen.length + (showViews ? views.length : 0) >= max;
  // A chosen suggestion or a view written: the dig argues one path, theirs included (the brief's wider dig is not offered).
  const picked = chosen.length > 0 || (showViews && views.some((view) => view.text.trim().length > 0));
  // Every place the box digs is one point the server can read: a card under the main question, a still-argued point, or a whole path (the
  // debate's own, or a dig's). The box shows its brief, as the owner's map does, and the dig starts from the brief's Start; the person's own
  // views (and a path's suggestions) are welcome, never required.
  const place = path.card?.place ?? path.point?.place ?? `path:${path.ref}`;
  // The brief of a dig on this public page: its signed lines are asked for, so the check can tell the ones the person kept. A dig that goes on
  // the person's private copy (inside the copy always, on the public page with the box ticked) asks the copy's brief: written from the copy's
  // own text of the place (one of their own digs' places included, named by its row on the copy), checked as Start checks that dig, and
  // signed for the copy, which is the only brief Start takes for a dig on it. Each kind is asked for once, when the box is first ticked or unticked.
  const briefRequest = { public_ref: publicRef, ...(path.digRef === null ? {} : { dig_ref: path.digRef }), place,
    ...(goesPrivate ? { keep_private: true as const } : {}), reads_words_ref: true as const };
  // After Start found the brief out of date: "prepared again" only for a dig going on her private copy (only there does a review make a
  // brief out of date, and only with the setting on is such a dig ever pressed); a public dig's box says the plain line, true whatever
  // stopped it. No brief coming back: the plain line.
  const againWordsOf = (onCopy: boolean) => ({ ready: t(catalog, onCopy ? "v4.digBrief.preparedAgain" : "v4.dig.failed"), none: t(catalog, "v4.dig.failed") });
  const start = (brief?: DigBriefChoice): void => {
    if (locked || checking) return;
    setRefusal(null);
    setBriefAgain(null);
    // Start runs the check again on what the boxes now say: the notes of the last refusal go.
    setNotes(new Map());
    setQuestionNote(null);
    setChecking(true);
    void actions.startDig(path, { chips: chosen, views: showViews ? views.map((view) => view.text) : [], mode, ...(brief === undefined ? {} : { brief }),
      whole: path.card === undefined && path.point === undefined, ...(offersBox && keepPrivate ? { keepPrivate: true as const } : {}) })
      .catch((): DigRefused => ({ kind: "REFUSED", message: t(catalog, "v4.dig.failed") }))
      .then((outcome) => {
        setChecking(false);
        if (outcome === null) return;
        if (typeof outcome === "number") setPendingId(outcome);
        else setRefusal(outcome.message);
      });
  };
  const toggleChip = (suggestion: DigSuggestion): void => {
    setRefusal(null);
    setChosen(chosen.some((one) => one.suggestion_id === suggestion.suggestion_id)
      ? chosen.filter((one) => one.suggestion_id !== suggestion.suggestion_id)
      : [...chosen, suggestion]);
  };
  const add = (): void => {
    const id = nextView.current;
    nextView.current += 1;
    focusNext.current = { kind: "FIELD", id };
    setViews([...views, { id, text: "" }]);
  };
  // public-f12: an extra box can be taken out again; focus goes to the box before it.
  const remove = (at: number): void => {
    focusNext.current = { kind: "FIELD", id: views[at - 1]!.id };
    setViews(views.filter((_, where) => where !== at));
  };
  const close = (): void => {
    if (keptAt !== undefined) closeDigKept(keptAt);
    focusNext.current = { kind: "OPEN_BUTTON" };
    setOpen(false);
  };
  // The person's own views (and, on a paid plan, Quick look or Thorough): under the brief of a card, else above the box's own Start.
  const extras = (
    <>
          {/* The dig's question (the brief's, as the person left it): its rewrite goes into the brief's question box. */}
          {questionNote === null ? null : (
            <V4TypedTextNote of="question" note={questionNote} found={t(catalog, "v4.dig.personalDetails.questionFound")} catalog={catalog} disabled={locked}
              onUse={(text) => {
                setQuestionOffer((last) => ({ text, serial: (last?.serial ?? 0) + 1 }));
                setQuestionNote(null);
              }} />
          )}
          {showViews ? (
            <div className="stack g8">
              {chips.length > 0 ? <p className="sm b">{t(catalog, "v4.public.dig.writeOwn")}</p> : null}
              {views.map((view, at) => {
                const fieldId = `${ids}-${view.id}`;
                return (
                  <div key={view.id} className="field">
                    <div className="row between g8">
                      <label className="label" id={`${fieldId}-label`} htmlFor={fieldId}>
                        {at === 0 ? t(catalog, "v4.suggest.ownViewLabel") : t(catalog, "v4.public.dig.viewLabel", { number: at + 1 })}
                      </label>
                      {at === 0 ? null : (
                        <button type="button" className="pd-plain link sm" aria-describedby={`${fieldId}-label`} disabled={actions.busy || locked} onClick={() => remove(at)}>
                          {t(catalog, "v4.public.dig.removeView")}
                        </button>
                      )}
                    </div>
                    <textarea
                      id={fieldId}
                      ref={(field) => { if (field === null) fields.current.delete(view.id); else fields.current.set(view.id, field); }}
                      className="textarea"
                      rows={2}
                      dir="auto"
                      value={view.text}
                      readOnly={locked}
                      aria-describedby={`${ids}-public`}
                      maxLength={WEB_CONTRACT_LIMITS.pickTextMaxChars}
                      data-own-words=""
                      onChange={(event) => setViews(views.map((other) => (other.id === view.id ? { ...other, text: event.target.value } : other)))}
                    />
                    {notes.has(view.id) ? (
                      <V4TypedTextNote of="view" note={notes.get(view.id)!} found={t(catalog, "v4.dig.personalDetails.boxFound")} catalog={catalog}
                        onUse={(text) => applyRewrite(view.id, text)} disabled={locked} />
                    ) : null}
                  </div>
                );
              })}
              {/* journey-f20: before anything the person typed becomes public, one grey line; a dig kept private says who sees it instead. */}
              {goesPrivate
                ? <p className="help" id={`${ids}-public`} data-private-copy-only-you>{t(catalog, "v4.privateCopy.dig.onlyYou")}</p>
                : <p className="help" id={`${ids}-public`} data-public-will-be>{t(catalog, "v4.publicMark.willBePublic")}</p>}
              {!full && !locked ? (
                <p><button type="button" className="btn quiet sm" data-public-add-view onClick={add}><I.plus />{t(catalog, "v4.public.dig.addView")}</button></p>
              ) : null}
            </div>
          ) : null}
          {full ? <p className="sm t2" id={`${ids}-full`}>{t(catalog, "v4.public.dig.viewsFull")}</p> : null}
          {/* public-f11: Quick look by default, Thorough beside it on paid plans; Free's digs are quick looks with no mode word. */}
          {actions.planTier === "premium" ? <PublicDigModes mode={mode} onMode={(next) => { if (!locked) setMode(next); }} catalog={catalog} /> : null}
    </>
  );
  return (
    <>
      {cards}
      <div className="pd-dig" ref={box} role="group" aria-label={t(catalog, "v4.public.dig.open")} data-public-dig data-public-dig-place={placeKeyOf(path)}>
        {/* r2-16: the two facts that matter, with the rest folded under "How this works". */}
        <div className="pd-digH">
          <Tile icon="search" size="sm" />
          <div className="grow stack g8">
            {goesPrivate ? (
              <>
                <p className="sm t2" data-private-copy-dig-terms="">{t(catalog, "v4.privateCopy.dig.terms")}</p>
                {path.card === undefined ? null : <p className="sm t2" data-private-copy-card-adds>{t(catalog, "v4.privateCopy.dig.cardAddsPath")}</p>}
              </>
            ) : (
              <>
                <p className="sm t2" data-public-dig-terms="">{t(catalog, "v4.public.dig.terms")}</p>
                {path.card === undefined ? null : <p className="sm t2" data-public-card-adds>{t(catalog, "v4.public.card.addsPath")}</p>}
                <Fold className="pd-mini pd-miniS pd-how" head={t(catalog, "v4.public.dig.howItWorks")}>
                  <p className="sm t2">{t(catalog, "v4.public.dig.termsMore")}</p>
                </Fold>
              </>
            )}
            {/* Inside the copy every dig is private (the server decides it): said, with no box. On the public page, the box for a
                person the server offers it to, unticked each time the dig box opens. */}
            {copy !== null ? <p className="sm t2" data-private-copy-always>{t(catalog, "v4.privateCopy.dig.alwaysPrivate")}</p> : null}
            {offersBox ? (
              <label className="row g8 sm" htmlFor={`${ids}-keep`} data-private-copy-box="">
                <input id={`${ids}-keep`} type="checkbox" checked={keepPrivate} disabled={locked || checking}
                  onChange={(event) => setKeepPrivate(event.target.checked)} data-private-copy-keep="" />
                <span>{t(catalog, "v4.privateCopy.dig.keepPrivate")}</span>
              </label>
            ) : null}
          </div>
        </div>
        {chips.length === 0 ? null : (
          <PublicDigChips chips={chips} chosen={new Set(chosen.map((one) => one.suggestion_id))} full={full} onToggle={toggleChip} locked={locked}
            pathAnchor={publicPathAnchor(path)} catalog={catalog} locale={locale} firstRef={(element) => { firstChip.current = element; }}
            fullLineId={`${ids}-full`} />
        )}
        {chips.length > 0 && !writing ? (
          <p>
            <button type="button" className="pd-plain link sm" disabled={locked} data-public-write-own
              onClick={() => { focusNext.current = { kind: "FIELD", id: views[0]!.id }; setWriting(true); }}>
              {t(catalog, "v4.public.dig.writeOwn")}
            </button>
          </p>
        ) : null}
        {/* public-d3 A / journey-f8: the share, with its period named once, beside the brief's Start where the room read says one. */}
        <V4DigBrief request={briefRequest} box={publicDigBoxKey(publicRef, placeKeyOf(path), copy !== null)} fallback={path.line} searchesWeb={actions.planTier !== "free"} catalog={catalog} between={extras}
          {...(actions.digBriefWide === undefined ? {} : { wide: actions.digBriefWide(picked, mode) })}
          blocked={locked || checking} disabled={actions.busy && !locked} refusalWords="PUBLIC"
          {...(questionOffer === null ? {} : { questionOffer })}
          shareLine={actions.shareFor?.(mode)?.line ?? (actions.share === null ? null
            : actions.typicalLine ?? `${t(catalog, "v4.undo.barShare", { percent: actions.share })}${actions.periodLine === null ? "" : ` ${actions.periodLine}`}`)}
          onStart={(choice) => start(choice)} onCancel={close} round={briefRound} {...(keptAt === undefined ? {} : { keptAt })}
          {...(actions.readAgain === undefined ? {} : { onPageChanged: actions.readAgain })}
          onLeftBehind={(message, typed) => actions.sayLeftBehind?.(path, message, [...(showViews ? typedViews.filter((view) => view.text.trim() !== "") : []), ...typed])}
          {...(briefAgain === null ? {} : { againWords: againWordsOf(briefAgain.onCopy) })} />
        {/* dig-f8: while it waits, the box says so, with the same Undo as the note. */}
        {waiting === null ? null : <V4DigStartingLine entry={waiting} onUndo={(id) => void undoDig(id)} catalog={catalog} />}
        {refusal === null ? null : <p className="err" role="alert"><I.warn /><span>{refusal}</span></p>}
      </div>
    </>
  );
}

/** A deeper level's tag (public-f23): who made the dig these paths came from. */
export function digFromWords(makers: ReadonlyMap<string, string | null>, digRef: string | null, catalog: MessageCatalog): string {
  if (digRef === null || !makers.has(digRef)) return t(catalog, "v4.public.digFromAnother");
  const maker = makers.get(digRef)!;
  if (maker === OWN_PRIVATE_DIG) return t(catalog, "v4.privateCopy.digFromYours");
  return maker === null ? t(catalog, "v4.public.digFromGone") : t(catalog, "v4.public.digFrom", { name: maker });
}

/**
 * Under one path: its newest text, who added to it and when, and the digs on it with their own paths (each tagged with whose dig it came from,
 * public-f23). The redesign: the path's note, a grey rule beside it. On the debate's own paths the dig box sits apart, where to dig from here
 * (V4PublicDigBox, from V4PublicPage); on a dig's own path it sits in the note, under that path.
 */
export function V4PublicPathNote({ path, catalog, locale, actions = true, depth = 0, onOpenSub, level }: Readonly<{
  path: PublicPathView; catalog: MessageCatalog; locale: string; actions?: boolean; depth?: number;
  /** The debate's reading level: at Plain words a checked point's basis line is left out, as on a first debate's point. Absent: shown. */
  level?: ReadingLevel;
  /**
   * The map shows a dig's own paths under this path (the public page's map): each is named here as a way to it, which opens it there,
   * not written out again. Absent: they are written out here, each with its own note.
   */
  onOpenSub?: (digRef: string | null, ref: string) => void;
}>) {
  const makers = useContext(DigMakersContext);
  const newest = path.additions[0];
  const changed = newest === undefined ? [] : newest.whatChanged;
  const changedEdited = new Set(newest?.whatChangedEdited ?? []);
  const pointsEdited = new Set(path.edited?.points ?? []);
  const digs = path.digs.filter((dig) => dig.paths.length > 0);
  const digBox = depth > 0 && actions && path.canDig;
  const anchor = { id: publicPathAnchor(path), tabIndex: -1 };
  // A code in the points whose source is listed under this path links to that source.
  const cited = digSourceTargets(path);
  // The points checked against a page they cite carry the mark a first debate's checked point carries; the rest stay plain text.
  const marked = new Map((path.checked ?? []).map((mark) => [mark.place, mark.extract_id] as const));
  if (path.summary === null && changed.length === 0 && path.additions.length === 0 && path.points.length === 0 && digs.length === 0 && !digBox) {
    // Nothing to say yet: the place stays, so a dig's result can still be shown and glowed here.
    return <span className="pd-anchor" {...anchor} />;
  }
  return (
    <div className="pd-note" {...anchor} data-public-path-note>
      {path.summary === null ? null : <p dir="auto" data-ai-generated="true">{path.summary}</p>}
      {path.summary !== null && path.edited?.summary === true ? <V4EditedByAuthor catalog={catalog} /> : null}
      {/* Migration 0260: the path's text is a dig's own rewrite served with no check; our own words, so not marked as AI text. */}
      {path.summary !== null && path.notChecked === true ? <p className="sm t2" data-rewrite-not-checked="">{t(catalog, "v4.answer.notChecked")}</p> : null}
      {changed.map((line, at) => (
        <Fragment key={at}>
          <p className="sm t2" dir="auto" data-ai-generated="true">{line}</p>
          {changedEdited.has(at) ? <V4EditedByAuthor catalog={catalog} /> : null}
        </Fragment>
      ))}
      {path.additions.map((addition, at) => <Addition key={at} addition={addition} catalog={catalog} locale={locale} />)}
      {/* A dig path's arguments as the AIs wrote them, unedited (they may carry source codes and quotes in other languages): folded,
          under the path's own line, which says what they came to. A code whose source is listed links to it. */}
      {path.points.length === 0 ? null : (
        <Fold className="pd-mini pd-miniS" head={t(catalog, "v4.public.digPoints")} defaultOpen={marked.size > 0}>
          <div className="stack g4" data-public-dig-points>
            {path.points.map((point, at) => (
              <Fragment key={`p${at}`}>
                {marked.has(at + 1)
                  ? <PublicDigCheckedPoint text={point} extractId={marked.get(at + 1)!} path={path} targets={cited} level={level} catalog={catalog} locale={locale} />
                  : <p className="sm t2" dir="auto" data-ai-generated="true"><CitedText text={point} targets={cited} /></p>}
                {pointsEdited.has(at) ? <V4EditedByAuthor catalog={catalog} /> : null}
              </Fragment>
            ))}
          </div>
        </Fold>
      )}
      {/* The sources of this path's own points, right under them: before the deeper digs, which carry their own lists. */}
      <PublicDigPathSources sources={path.sources} targets={cited} catalog={catalog} locale={locale} oneCompany={path.oneCompany === true} />
      {digs.map((dig, at) => (
        <div key={dig.ref ?? at} className="stack g4" data-public-dig-paths={depth === 0 ? "" : "deeper"}
          {...(dig.ref === null ? {} : { id: publicDigAnchor(dig.ref), tabIndex: -1 })}>
          {depth === 0 ? <p className="sm b">{t(catalog, "v4.public.digPaths")}</p> : null}
          {dig.paths.map((own) => (onOpenSub !== undefined ? (
            <p key={own.ref}>
              <button type="button" className="pd-plain link" onClick={() => onOpenSub(dig.ref, own.ref)} data-public-dig-path-link>
                <span dir="auto" data-ai-generated="true">{cardLabel(own.line)}</span>
              </button>{" "}
              <span className="sm mut" data-public-dig-from>{digFromWords(makers, dig.ref, catalog)}</span>
            </p>
          ) : (
            <div key={own.ref} className="stack g4">
              <p dir="auto" data-ai-generated="true" data-public-dig-path-line>{own.line}</p>
              {own.edited?.line === true ? <V4EditedByAuthor catalog={catalog} /> : null}
              <p className="sm mut" data-public-dig-from>{digFromWords(makers, dig.ref, catalog)}</p>
              <V4PublicPathNote path={own} catalog={catalog} locale={locale} actions={actions} depth={depth + 1} level={level} />
            </div>
          )))}
          {/* The dig's own AI calls, after its paths, as each of the debate's paths has its own after its note: counts only. */}
          <V4PublicDigCalls calls={dig.calls} catalog={catalog} />
        </div>
      ))}
      {digBox ? <V4PublicDigBox path={path} catalog={catalog} locale={locale} /> : null}
    </div>
  );
}

/**
 * A dig path's point checked against the page its locator names, drawn as a first debate's checked point is (V4PublicPanel's PublicPoint):
 * the trust word "Sure", its words, the line saying why (left out at Plain words) and that page folded into one "From …" line, a link with
 * its short quote. Only the page it was checked against is shown here, as many as a first debate's point shows at most; another page its
 * words name stays in the path's own list.
 */
function PublicDigCheckedPoint({ text, extractId, path, targets, level, catalog, locale }: Readonly<{
  text: string; extractId: string; path: PublicPathView; targets: ReadonlyMap<string, string>; level: ReadingLevel | undefined; catalog: MessageCatalog; locale: string;
}>) {
  const sources = path.sources.filter((source) => source.extract_id === extractId).slice(0, WEB_CONTRACT_LIMITS.sourcesPerPointMax);
  return (
    <div className="pd-pt" data-public-dig-point-checked="">
      <p className="sm"><TrustWord kind="sure">{t(catalog, "v4.trust.SURE")}</TrustWord></p>
      <p className="sm t2" dir="auto" data-ai-generated="true"><CitedText text={text} targets={targets} /></p>
      {level === "plain" ? null : <p className="sm t2" data-public-basis="">{t(catalog, "v4.web.sureBasis")}</p>}
      <Fold className="pd-mini pd-miniS" head={sourcesLine(sources, catalog, locale)}>
        <div className="cards" data-public-dig-point-sources>
          {sources.map((source) => (
            <PublicSourceCard key={source.extract_id} code={source.extract_id} catalog={catalog} site={source.site} link={source.link} title={source.title}
              about={source.explanation?.text ?? null} aboutLang={source.explanation?.language} quote={source.quote}
              date={source.published_on === null ? null : formatDate(locale, `${source.published_on}T00:00:00Z`, { dateStyle: "long", timeZone: "UTC" })}
              flags={[...(source.read_depth === "WHOLE" ? [] : [t(catalog, "v4.web.previewOnly")]), ...(source.fewer_readers === true ? [t(catalog, fewerReadersKey(path.oneCompany === true))] : [])]} />
          ))}
        </div>
      </Fold>
    </div>
  );
}

/**
 * A dig path's sources: each checked extract its points cite, under the code their text writes ("S1-22"), so a code in the text is found here.
 * Open at first, so the codes can be searched for on the page. Each dig has its own list: the codes start again at S1-1 in every dig.
 */
function PublicDigPathSources({ sources, targets, catalog, locale, oneCompany = false }: Readonly<{
  sources: PublicPathView["sources"]; targets: ReadonlyMap<string, string>; catalog: MessageCatalog; locale: string;
  /** The dig these sources are of was written by one company's AIs (its contribution's `one_company`). */
  oneCompany?: boolean;
}>) {
  if (sources.length === 0) return null;
  return (
    <Fold className="pd-mini pd-miniS" head={t(catalog, "v4.investigation.heading.sources")} defaultOpen>
      <div className="cards pd-srcs" data-public-dig-sources>
        {sources.map((source) => (
          <PublicSourceCard key={source.extract_id} code={source.extract_id} anchorId={targets.get(source.extract_id)} catalog={catalog} site={source.site} link={source.link} title={source.title}
            about={source.explanation?.text ?? null} aboutLang={source.explanation?.language} quote={source.quote}
            date={source.published_on === null ? null : formatDate(locale, `${source.published_on}T00:00:00Z`, { dateStyle: "long", timeZone: "UTC" })}
            flags={[...(source.read_depth === "WHOLE" ? [] : [t(catalog, "v4.web.previewOnly")]), ...(source.fewer_readers === true ? [t(catalog, fewerReadersKey(oneCompany))] : [])]} />
        ))}
      </div>
    </Fold>
  );
}

/** A page fewer AIs read than usual: on a dig of one company, that only one AI read it and no second AI checked it. */
function fewerReadersKey(oneCompany: boolean): string {
  return oneCompany ? "v4.web.oneReader" : "v4.web.fewerReaders";
}

/**
 * public-f9: what "Write a report" came to on this page. PRESSING: the button says it is starting. WRITING: the card under the report button, from this tab's
 * press (`mine`) or, after a reload or on another device, from the server's optional `report_writing` (lib/v4/publicReport.ts). READY: the new version
 * arrived (the "ready" line, once). FAILED: the server said the version could not be written.
 */
type ReportPressState =
  | Readonly<{ kind: "IDLE" }>
  | Readonly<{ kind: "PRESSING" }>
  | Readonly<{ kind: "REFUSED"; message: string }>
  | Readonly<{ kind: "WRITING"; version: number; startedAt: string; mine: boolean }>
  | Readonly<{ kind: "READY"; version: number; mine: boolean }>
  | Readonly<{ kind: "FAILED"; version: number }>
  /** Migration 0206: the person's own report, which the page's check kept off the page; why, when the server says it. */
  | Readonly<{ kind: "KEPT_OFF"; version: number; refusal?: PublicRefusalReason }>;

type OwnKeptOffReport = NonNullable<OwnPublicDebate["kept_off_reports"]>[number];
type OwnLateReport = NonNullable<OwnPublicDebate["late_reports"]>[number];

/** How the waiting card settles: the report is there, it could not be written, or the page's check kept it off (the person's own report). */
type ReportSettled = "READY" | "FAILED" | Readonly<{ kind: "KEPT_OFF"; refusal?: PublicRefusalReason }>;

/**
 * The signed-in person's own reports on this page, from their own read (never the page's): those its check kept off it (migration 0206) and
 * those still late (migration 0242). A read that fails says neither.
 */
async function ownReportsOf(publicRef: string): Promise<Readonly<{ keptOff: readonly OwnKeptOffReport[]; late: readonly OwnLateReport[] }>> {
  try {
    const own = await contractClient.readOwnPublicDebate(publicRef);
    return { keptOff: own.kept_off_reports ?? [], late: own.late_reports ?? [] };
  } catch {
    return { keptOff: [], late: [] };
  }
}

/** How often to check, this long after the start (REPORT_CHECK_STEPS). */
function reportCheckEvery(elapsedMs: number): number {
  return (REPORT_CHECK_STEPS.find((step) => elapsedMs < step.untilMs) ?? REPORT_CHECK_STEPS[REPORT_CHECK_STEPS.length - 1]!).everyMs;
}

/**
 * The card under the report button while a report is written (journey-d2's one waiting card): "Being written", "Started 14:02", "You can leave this page. It
 * keeps going.". The checks slow down and pause in a hidden tab; once the new version is there the page reads itself again. After 10 minutes: "This is
 * taking longer than usual. We keep checking." with "Check again", and the slow checks go on. Nothing is kept in the browser: a reload knows of the
 * report only from the server.
 */
function ReportWriting({ debate, version, startedAt, catalog, locale, onSettled, onOwnLate, handOff }: Readonly<{
  debate: PublicDebate; version: number; startedAt: string; catalog: MessageCatalog; locale: string; onSettled: (state: ReportSettled) => void;
  /** Migration 0242: the person's own reports still late, as each check's own read says (the bar words a failed one calmly). */
  onOwnLate?: (late: readonly OwnLateReport[]) => void;
  /** Where focus goes once the card is gone (V4PublicReportBar), from the card's own focus events. */
  handOff: FocusHandOff;
}>) {
  const readPageAgain = useContext(ReadPageAgainContext);
  const startedMs = Date.parse(startedAt);
  const longerAt = startedMs + REPORT_LONGER_AFTER_MINUTES * 60_000;
  const [longer, setLonger] = useState(() => Date.now() >= longerAt);
  // Migration 0242: the person's own report is being tried again after its writers all failed on our side; the card says so calmly.
  const [lateRetrying, setLateRetrying] = useState(false);
  const [step, setStep] = useState(() => reportCheckEvery(Date.now() - startedMs));
  const settled = useRef(false);
  const lastRead = useRef(Number.NEGATIVE_INFINITY);
  // Only a person known to be signed in has an own read to ask: a visitor's checks never call it.
  const signedIn = usePublicSignedIn() === true;
  const settle = useCallback((state: ReportSettled) => {
    if (settled.current) return;
    settled.current = true;
    onSettled(state);
  }, [onSettled]);
  // The page already shows it (a read of its own came first): ready.
  useEffect(() => {
    if (reportShown(debate, version)) settle("READY");
  }, [debate, version, settle]);
  const check = useCallback(async (stillWanted: () => boolean): Promise<"AGAIN" | "DONE"> => {
    if (Date.now() - lastRead.current < REPORT_READ_GAP_MS) return "AGAIN";
    lastRead.current = Date.now();
    let fresh: PublicDebate;
    try {
      fresh = await contractClient.readPublicDebate(debate.public_ref);
    } catch (failure) {
      // Hidden or no longer public: the debate leaves the page, this card with it.
      const gone = goneChangeOf(failure);
      if (gone === null || readPageAgain === null) throw failure;
      if (stillWanted()) void readPageAgain(gone, null);
      return "DONE";
    }
    if (!stillWanted()) return "DONE";
    if (reportShown(fresh, version)) {
      // The page draws the report's version itself; while someone writes on it, it is held, and the ready line stands with its link.
      settle("READY");
      void readPageAgain?.({ cause: null }, null);
      return "DONE";
    }
    const writing = publicReportWriting(fresh);
    // The person's own read: their report the page's check kept off it (0206), and one still late (0242).
    const own = signedIn ? await ownReportsOf(debate.public_ref) : null;
    if (!stillWanted()) return "DONE";
    if (own !== null) onOwnLate?.(own.late);
    // Only this version's failure counts: an earlier one that failed says nothing about it.
    if (writing?.state === "FAILED" && writing.report_version === version) { settle("FAILED"); return "DONE"; }
    // Migration 0206: the person's own report the page's check kept off it never shows; their own read says so, and why.
    const keptOff = own?.keptOff.find((entry) => entry.report_version === version);
    if (keptOff !== undefined) { settle(keptOff.refusal === undefined ? { kind: "KEPT_OFF" } : { kind: "KEPT_OFF", refusal: keptOff.refusal }); return "DONE"; }
    setLateRetrying(own?.late.some((entry) => entry.report_version === version && entry.late === "RETRYING") ?? false);
    if (Date.now() >= longerAt) setLonger(true);
    setStep(reportCheckEvery(Date.now() - startedMs));
    return "AGAIN";
  }, [debate.public_ref, version, settle, startedMs, longerAt, signedIn, onOwnLate, readPageAgain]);
  const polling = useWaitPolling(check, { everyMs: step, hiddenEveryMs: REPORT_HIDDEN_PAUSE_MS });
  useEffect(() => {
    // The line comes at 10 minutes even when no check answers just then.
    if (longer) return;
    const timer = window.setTimeout(() => setLonger(true), Math.max(0, longerAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [longer, longerAt]);
  const [checking, setChecking] = useState(false);
  const checkAgain = async (): Promise<void> => {
    setChecking(true);
    try {
      await check(() => true);
    } catch {
      // The slow checks go on; the card stays as it is.
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="panel stack g12 pd-writing" data-public-report-writing tabIndex={-1} onFocus={handOff.onFocus} onBlur={handOff.onBlur}>
      <V4WaitCard
        state={{ kind: "BEING_WRITTEN" }}
        variant="inline"
        headingLevel={3}
        startedAt={startedAt}
        checkedAt={polling.checkedAt}
        reconnecting={polling.reconnecting}
        onTryNow={polling.tryNow}
        catalog={catalog}
        locale={locale}
      >
        {longer || lateRetrying ? (
          <div className="row g12" data-public-report-slow={lateRetrying ? "late" : ""}>
            <p className="sm t2">{t(catalog, lateRetrying ? "v4.investigation.lateRetrying" : "v4.investigation.slow")}</p>
            {/* W2L-4 (the wave-2 checks): it keeps its focus while it checks (never natively disabled); a press then does nothing. */}
            <button type="button" className="btn out sm" aria-disabled={checking ? "true" : undefined} aria-busy={checking ? "true" : undefined}
              onClick={() => { if (!checking) void checkAgain(); }} data-public-report-check>
              {t(catalog, "v4.investigation.checkAgain")}
            </button>
          </div>
        ) : null}
      </V4WaitCard>
    </div>
  );
}

/** Where "Write a report" stands on this page, and the press: the card's state and the button's. */
function useReportPress(debate: PublicDebate): Readonly<{ state: ReportPressState; press: () => Promise<void>; settle: (state: ReportSettled) => void }> {
  const actions = useContext(LaneContext);
  const readPageAgain = useContext(ReadPageAgainContext);
  const [state, setState] = useState<ReportPressState>(() => {
    // After a reload or on another device: only the server can say a report is being written (its optional `report_writing`).
    const writing = publicReportWriting(debate);
    if (writing === null || reportShown(debate, writing.report_version)) return { kind: "IDLE" };
    if (writing.state === "FAILED") return { kind: "FAILED", version: writing.report_version };
    return { kind: "WRITING", version: writing.report_version, startedAt: writing.started_at, mine: false };
  });
  const press = useCallback(async (): Promise<void> => {
    if (actions === null) return;
    setState({ kind: "PRESSING" });
    const answer: PublicReportPress = await actions.writeReport();
    setState(answer.kind === "WRITING" ? { kind: "WRITING", version: answer.version, startedAt: new Date().toISOString(), mine: true } : answer);
    if (answer.kind === "REFUSED" && answer.notThere === true) void readPageAgain?.({ cause: null }, null);
  }, [actions, readPageAgain]);
  const settle = useCallback((next: ReportSettled) => {
    setState((before) => {
      if (before.kind !== "WRITING") return before;
      if (typeof next === "object") return { kind: "KEPT_OFF", version: before.version, ...(next.refusal === undefined ? {} : { refusal: next.refusal }) };
      return next === "READY" ? { kind: "READY", version: before.version, mine: before.mine } : { kind: "FAILED", version: before.version };
    });
  }, []);
  return { state, press, settle };
}

/**
 * The press itself: "Write a report" and its terms beside it (it says it is starting while the press is sent; after a failed report it offers to write it
 * again), or the signed-out choice. While a report is written the card at the top says so, and the button waits for it.
 * V4 start step, Task 56c (public-f25; owner answer Q20 B): signed in, once a report already shows and new starts wait for the reset, the button stays,
 * greyed but focusable, with "This report can start after 08:00." under it; a press shows the line again and sends nothing. With no report shown it is
 * never greyed (the press may be the owner's first report, which goes ahead), and a refused press names the time as today's line does.
 */
function ReportButton({ state, press, write, catalog }: Readonly<{
  state: ReportPressState; press: () => Promise<void>;
  /** The button's words: "Write a report", or "Write a newer one" beside an older report. */
  write: "v4.public.report.write" | "v4.reportButton.writeNewer";
  catalog: MessageCatalog;
}>) {
  const actions = useContext(LaneContext);
  const waitsId = useId();
  if (actions === null) return null;
  if (actions.signedIn === null) return <HeldPlace label={t(catalog, write)} />;
  if (!actions.signedIn) {
    return <SignInChoice lead="v4.public.signedOut.report" returnPath={`${actions.returnPath(null)}#${REPORT_ANCHOR}`} catalog={catalog} />;
  }
  if (state.kind === "WRITING") return null;
  const pressing = state.kind === "PRESSING";
  const waits = pressing ? null : actions.reportWait;
  const label = pressing ? "v4.ask.starting" : state.kind === "FAILED" || state.kind === "KEPT_OFF" ? "v4.investigation.writeAgain" : write;
  return (
    <div className="stack g8" data-public-report-press-row>
      <div className="row g16">
        {/* ACCESS-3: it stays focusable while it says it is starting (a second press does nothing), so focus is not lost. */}
        <button type="button" className={`btn out${waits === null ? "" : " pd-wait"}`} aria-disabled={pressing || waits !== null ? "true" : undefined}
          aria-busy={pressing} aria-describedby={waits === null ? undefined : waitsId}
          onClick={() => {
            if (waits !== null) {
              replayHighlight(document.getElementById(waitsId));
              return;
            }
            if (!pressing) void press();
          }} data-public-report-press>
          {t(catalog, label)}
        </button>
        <p className="sm t2">{t(catalog, "v4.public.report.terms")}</p>
      </div>
      {waits !== null ? <p id={waitsId} className="sm t2" data-public-report-waits="">{waits}</p> : null}
      {state.kind === "REFUSED" && waits === null ? <p className="err" role="alert"><I.warn /><span>{state.message}</span></p> : null}
    </div>
  );
}

/**
 * The report is one button near the top of the page, beside the question, in one of three states: no report yet, "Write a report"; a current
 * report, "Read the report", which opens its full page (with the PDF, for everyone); a report older than the debate's latest change (the API
 * works it out at each read, `report_older`), "The report is older than this debate." with "Write a newer one" and "Read the older report".
 * Only the newest report is offered here; the earlier ones are listed on the report page. The press keeps its rules: its terms line, the line
 * that says when a further report can start, the sign-in for a visitor; while a report is written its card stands under the button, and the
 * ready line is read out once.
 */
export function V4PublicReportBar({ debate, catalog, locale, keptOffReports = [], lateReports = [] }: Readonly<{ debate: PublicDebate; catalog: MessageCatalog; locale: string;
  /** Migration 0206: the person's own reports on this page its check kept off it, from the page's own read of theirs (none for a visitor). */
  keptOffReports?: readonly OwnKeptOffReport[];
  /** Migration 0242: the person's own reports on this page still late, from the same read (none for a visitor). */
  lateReports?: readonly OwnLateReport[];
}>) {
  const actions = useContext(LaneContext);
  const press = useReportPress(debate);
  const { state } = press;
  // A report that is ready but not drawn yet (the new version is held while someone writes) is there to be read: its own page reads it.
  const shown = state.kind === "READY" && !reportShown(debate, state.version) ? "CURRENT" : publicReportButtonState(debate);
  // ACCESS-3 (report-f16's rule, as on the map): once the press says the report is being written, the button goes and focus moves to the card,
  // so it is not lost and the card is read out.
  const bar = useRef<HTMLDivElement | null>(null);
  const writingMine = state.kind === "WRITING" && state.mine;
  useEffect(() => {
    if (!writingMine) return;
    bar.current?.querySelector<HTMLElement>("[data-public-report-writing]")?.focus();
  }, [writingMine]);
  // The wave-2 checks (4 Nov): the card goes when the report is there or did not finish. Where it held focus, focus goes on without scrolling
  // the page, never to the page's body: after a failure to "Write it again", else to the way to the report (never to the ready line itself:
  // it is a status region, so focusing it would read it a second time).
  const handOff = useFocusHandOff(state.kind === "WRITING", () => {
    const target = state.kind === "FAILED" || state.kind === "KEPT_OFF"
      ? bar.current?.querySelector<HTMLElement>("[data-public-report-press]")
      : bar.current?.querySelector<HTMLElement>("[data-public-report-read]") ?? bar.current?.querySelector<HTMLElement>("[data-public-report-press]");
    focusInPlace(target ?? null);
  });
  // Migration 0206: after a reload, the person's own newest report the page's check kept off, while no newer report shows.
  const earlier = state.kind === "IDLE" ? newestKeptOff(debate, keptOffReports) : null;
  const keptOff = state.kind === "KEPT_OFF" ? state : earlier;
  // Migration 0242: after a reload, the person's own newest report still late, while no newer report shows: the same calm words as on their
  // own debate's report, never an error.
  const [liveLate, setLiveLate] = useState<readonly OwnLateReport[] | null>(null);
  const late = state.kind === "IDLE" || state.kind === "FAILED" ? newestLate(debate, liveLate ?? lateReports) : null;
  // A page with no way to press (a publication review) has no button.
  if (actions === null) return null;
  const readHref = publicReportHref(debate.public_ref);
  // public-f9: the "ready" line. Its status region is always there, so the line is read out once when it appears; it shows at once with the
  // shared 1-second soft highlight. Someone else's report (known only from the server) is not called "yours".
  const ready = state.kind === "READY" ? t(catalog, state.mine ? "v4.ready.report" : "v4.public.report.ready") : "";
  // A report the server says could not be written offers to write it again, whatever stands.
  const offerWrite = shown === "NONE" || state.kind === "FAILED" || state.kind === "KEPT_OFF";
  return (
    <div ref={bar} id={REPORT_ANCHOR} className="stack g12 pd-reportBar" data-public-report-bar={shown}>
      {shown === "CURRENT" ? (
        <div className="row g12">
          <Link className="btn out" href={readHref} data-public-report-read=""><I.doc />{t(catalog, "v4.reportButton.read")}</Link>
        </div>
      ) : null}
      {/* While a newer report is being written, the older one is not offered: the card says the new one is on its way. */}
      {shown === "OLDER" && state.kind !== "WRITING" ? (
        <div className="row g12">
          <p className="sm t2" data-public-report-older="">{t(catalog, "v4.reportButton.older")}</p>
          <Link className="link sm" href={readHref} data-public-report-read="">{t(catalog, "v4.reportButton.readOlder")}</Link>
        </div>
      ) : null}
      {offerWrite || shown === "OLDER"
        ? <ReportButton state={state} press={press.press} write={shown === "OLDER" ? "v4.reportButton.writeNewer" : "v4.public.report.write"} catalog={catalog} />
        : null}
      {state.kind === "WRITING" ? (
        <ReportWriting debate={debate} version={state.version} startedAt={state.startedAt} catalog={catalog} locale={locale}
          onSettled={press.settle} onOwnLate={setLiveLate} handOff={handOff} />
      ) : null}
      <p className={`sm b pd-ready${ready === "" ? "" : " v4Highlight"}`} role="status" data-public-report-ready>{ready}</p>
      {state.kind === "FAILED" && late?.late !== "WITH_THE_TEAM" ? (
        <p className="err" role="alert" data-public-report-failed><I.warn /><span>{t(catalog, "v4.investigation.failed")}</span></p>
      ) : null}
      {late !== null ? (
        <div className="note" data-public-report-late={late.late}>
          <I.clock />
          <p className="sm">{t(catalog, late.late === "WITH_THE_TEAM" ? "v4.investigation.lateWithTheTeam" : "v4.investigation.lateRetrying")}</p>
        </div>
      ) : null}
      {keptOff !== null ? (
        <div className="note" role={state.kind === "KEPT_OFF" ? "alert" : undefined} data-public-report-kept-off={keptOff.version}>
          <I.info />
          <div className="stack g4">
            <p className="sm" data-refusal-why={refusalWhyKey(keptOff.refusal)}>
              {t(catalog, "v4.public.report.keptOff", { version: keptOff.version, why: t(catalog, refusalWhyKey(keptOff.refusal)) })}
            </p>
            <V4RefusalFacts catalog={catalog} />
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Migration 0242: the person's own newest report on this page still late, while no report as new or newer shows. Null otherwise. */
function newestLate(debate: PublicDebate, late: readonly OwnLateReport[]): OwnLateReport | null {
  const newest = late.reduce<OwnLateReport | null>((best, entry) => best === null || entry.report_version > best.report_version ? entry : best, null);
  return newest === null || reportShown(debate, newest.report_version) ? null : newest;
}

/**
 * Migration 0206: the person's own newest report on this page that its check kept off it, from the page's one own read, while no report as new
 * or newer shows. Null otherwise.
 */
function newestKeptOff(debate: PublicDebate, keptOff: readonly OwnKeptOffReport[]): Readonly<{ version: number; refusal?: PublicRefusalReason }> | null {
  const newest = keptOff.reduce<OwnKeptOffReport | null>((best, entry) => best === null || entry.report_version > best.report_version ? entry : best, null);
  if (newest === null || reportShown(debate, newest.report_version)) return null;
  return newest.refusal === undefined ? { version: newest.report_version } : { version: newest.report_version, refusal: newest.refusal };
}
