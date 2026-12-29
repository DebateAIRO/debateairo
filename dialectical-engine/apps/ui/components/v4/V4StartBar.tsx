"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { I } from "@/components/ui/kit";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { useHoldNewVersion } from "@/lib/v3/newVersionLoad";
import { SHARE_DELTA_SHOW_MS, shareDeltaLine, startPathsShareLine, type MoneyLine } from "@/lib/v4/money";
import { DIG_MODES, type DigMode, type ReadingLevel } from "@/lib/v4/types";

/*
 * V4 start step, Task 75 (read-d5, choose-f16, read-f9, choose-f14, read-f24, choose-d5, choose-f4, choose-f10, r2-2, r2-3,
 * the owner's 2-second request, owner answers Q9 and Q10; 4 Nov night: ask-d2, ask-f3, read-f17): step 2's bottom bar.
 *  - What the person gets, never the answers again (r2-3): once the list is there, the paths ticked on it (V4TickedPaths:
 *    "You will investigate 3 paths: …", the room left, and what keeps Start waiting or counts at Start); before it, or without
 *    one, "You'll get: a plain answer from 5 paths." ("an answer" at Expert); without the card (the start step off), R22's line.
 *  - While the person links a path (`linkPrompt`), what to press next and Cancel stand in Start's place, as in the drawing.
 *  - One share line (choose-f14): "about 18% of today" (Free: "of this month"). Its number rolls to a new value (the "roll"
 *    move; with reduced motion it changes at once, with the 1-second highlight), and the change shows in grey for
 *    SHARE_DELTA_SHOW_MS ("+4%", never red). Never a price, never what would be left (r2-2).
 *  - Quick look / Thorough, not on Free (N13). How many paths is the ticked list's own ("Tick the first 3 / 5 / 7").
 *  - Start waits for the paths (chat answer): "Show me the paths" while nobody has asked for them, "Paths coming…" from then until
 *    the list, "Start investigating" once it can go. Under it
 *    "Just answer it" (answer Q9: the page hides it after the first change; answer Q10: greyed like Start until the list).
 *  - ask-f3 (4 Nov night): with crisis words (`helpFirst`) Start and the link stay pressable whatever the state, with their
 *    READY words; the page then opens only the help screen (Task 76b rule 1).
 *  - Phone (`narrow`): a drawer (PhoneBar). Pinned: the ticked paths on one line, the note, the share in short, the Free
 *    notice, "Options" with the depth chosen, and Start; "Options" opens the rest upward. A computer keeps the full bar.
 *    Slim (owner, 28 Dec 2026: the bar covered almost half the page; draft B after five reviews): the Free notice, then the two
 *    ways on side by side, each with a small line saying what its press does: the orange main press ("Show me the paths", then
 *    "Start investigating" with the paths and the share) and a quiet blue "Let us decide" ("Just answer it" in short), which
 *    keeps its place once the list is there. Under them one line: how many paths and the share (then the ticked names), and
 *    "Options" in words. The Help button stands above the bar.
 *  - The lines above the bar (`above`: the room and error lines) sit before it, outside its sticky box (read-f9); a focused
 *    text box (`textFocused`) puts the bar in the page, so the keyboard never covers the words (app/design/screens/10-ask.css).
 * Task 75b (owner's evening card "Steps aside", ask-d2 A; journey-d3 A, r2-4, ask-f8): step 1 draws Next through the same
 * bar (`job: "NEXT"`). On a phone one pinned element holds the Free notice, Next, "Just answer it" and the grey line under
 * them; the lines above and a declined consent's line sit right before it (journey-d3 keeps the bar to about a quarter of the
 * screen, read-f9 keeps notices out of it). On a computer the same pieces are one plain row, no card ("On a computer, Next
 * sits right under the box"), the declined line right under Next, and the late lines after the row (ask-f16).
 * Design Document v2 (16a, 16b): Next and Start are the orange call to action (.v4Cta). On a computer step 2's bar is the
 * page's foot: what the person gets and the share (with a small meter of it) at the start, the mode and Start
 * at the end; the Free notice keeps its own line right above them.
 */

/**
 * Task 76b (read-f3, 4 Nov night): CHECKING_PLAN while a press waits for one more read of a plan still unknown ("Checking
 * your plan…", busy; nothing waits or is sent meanwhile). SHOW_PATHS: no paths are on their way, because nobody has asked for them;
 * the button asks (`onStart`). SHOW_PATHS_WAIT: the same, while they cannot be asked for yet.
 */
export type StartBarState = "PATHS_COMING" | "SHOW_PATHS" | "SHOW_PATHS_WAIT" | "READY" | "WRITING_WAIT" | "PENDING" | "SENDING" | "CHECKING_PLAN" | "OFFLINE" | "BLOCKED";

/** One press of the bar's "Just answer it". */
export type StartBarJustAnswer = Readonly<{
  shown: boolean;
  ready: boolean;
  onPress(event?: MouseEvent<HTMLElement>): void;
  /** Job NEXT only (Task 70b): step 1's own words ("Getting ready…", "Starting…"), its busy mark and its reason line. */
  label?: string;
  busy?: boolean;
  describedBy?: string;
  /** Job NEXT, signed out (ask-d1 A): a link to sign in with this way back; the press goes on unless `onPress` stops it. */
  href?: string;
}>;

/** Job NEXT (Task 75b): Task 70b's Next. */
export type StartBarNext = Readonly<{
  label: string;
  disabled: boolean;
  busy: boolean;
  describedBy?: string;
  onPress(event?: MouseEvent<HTMLElement>): void;
  /** Signed out (ask-d1 A): Next is a link to sign in with this way back, the press going on unless `onPress` stops it. */
  href?: string;
  /** The signed-out link, which Enter in the question box presses (ask-f17). */
  linkRef?: RefObject<HTMLAnchorElement | null>;
}>;

/** What both jobs share. */
type BarCommon = Readonly<{
  catalog: MessageCatalog;
  locale: string;
  /** The page's planIsFree (read-f3): an unknown plan is never Free. */
  freePlan: boolean;
  justAnswer: StartBarJustAnswer;
  /** Decision 13: the Free notice, right before Start (job NEXT on a phone: first in the pinned element). */
  publicNotice: ReactNode;
  /** The room and error lines: before the bar, outside its sticky box (read-f9); job NEXT on a computer: after the row. */
  above: ReactNode;
  narrow: boolean;
  /** An input or textarea has focus (answer buttons never count): the bar steps aside. */
  textFocused: boolean;
  /** ask-f3: crisis words in the box or an own path; Start (Next) and the link stay pressable. */
  helpFirst: boolean;
}>;

/** Job NEXT (Task 75b): step 1's buttons. */
export type V4NextBarProps = BarCommon & Readonly<{
  job: "NEXT";
  next: StartBarNext;
  /** Task 70b's declined line and "Show it again" (null when none). */
  declined: ReactNode;
  /** The grey r2-4 line (signed out: the sign-in line). */
  under: ReactNode;
}>;

export type V4StartBarProps = Readonly<{
  /** Absent: "START", Task 75's bar exactly as built. */
  job?: "START";
  catalog: MessageCatalog;
  locale: string;
  /** The page's planIsFree (read-f3): an unknown plan is never Free. */
  freePlan: boolean;
  level: ReadingLevel;
  mode: DigMode;
  onMode(mode: DigMode): void;
  /** The paths Start would send; null: no card (the start step is off). */
  pathCount: number | null;
  /** The ticked list as the bar says it (V4TickedPaths), in place of "You'll get…"; null: no list yet. */
  ticked: ReactNode | null;
  sharePercent: number | null;
  /** The last change of the share, shown in grey for SHARE_DELTA_SHOW_MS; null: none. */
  shareDelta: number | null;
  /**
   * The typical line for the paths Start would send ("Usually about … of this month …"), when the server sent it: shown in
   * place of the share's words, beside the meter and the change mark, which keep reading `sharePercent`. Absent or null:
   * the share's words, as before.
   */
  typicalLine?: MoneyLine | null;
  /**
   * UX review finding 22, design C (owner, 14 Dec 2026): how long it usually takes and the one meter (V4StartImpact), under the share's
   * words in place of the small meter beside them. Absent: the small meter, as before.
   */
  impact?: ReactNode;
  state: StartBarState;
  onStart(): void;
  justAnswer: StartBarJustAnswer;
  /** CARRY_ON_BUILT (Task 56): the box shows only once the behaviour is built. */
  carryOnOffered: boolean;
  carryOn: boolean;
  onCarryOn(value: boolean): void;
  /** choose-f4: "Your paths are ready ↓" while the list landed out of sight. */
  readyNote: boolean;
  onReadyNote(): void;
  /** Decision 13: the Free notice, right before Start. */
  publicNotice: ReactNode;
  /** The room and error lines: before the bar, outside its sticky box (read-f9). */
  above: ReactNode;
  /** What to press next while the person links a path (V4PathLinkPrompt), in place of the share, the choices and Start; null: no path is being linked. */
  linkPrompt: ReactNode | null;
  narrow: boolean;
  /** An input or textarea has focus (answer buttons never count): the bar steps aside. */
  textFocused: boolean;
  /** ask-f3: crisis words in the box or an own path. */
  helpFirst: boolean;
}>;

/** The most of the window's height the pinned bar may take. */
const TALLEST_PINNED = 0.8;
/** The Help button on a phone with the room around it, in pixels. */
const HELP_BUTTON_ROOM = 88;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";
/** Stands in for the share's number in its catalogue line, so the number alone can roll. */
const NUMBER_MARK = "\u0000";

/** True while the device asks for less motion (read once mounted; the server render assumes no). */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return undefined;
    const query = window.matchMedia(REDUCED_MOTION_QUERY);
    const update = (): void => setReduced(query.matches);
    update();
    query.addEventListener?.("change", update);
    return () => query.removeEventListener?.("change", update);
  }, []);
  return reduced;
}

/** How many times the share changed since the bar showed (0: never), so the number rolls on each change and not at first. */
function useShareChanges(percent: number | null): number {
  const before = useRef(percent);
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    const was = before.current;
    before.current = percent;
    if (was !== null && percent !== null && was !== percent) setChanges((count) => count + 1);
  }, [percent]);
  return changes;
}

/** The grey change ("+4%", "−2%") for SHARE_DELTA_SHOW_MS after each new share; null when there is none to show. */
function useShareDelta(percent: number | null, delta: number | null): number | null {
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (delta === null || shareDeltaLine(delta) === null) {
      setShown(null);
      return undefined;
    }
    setShown(delta);
    const timer = window.setTimeout(() => setShown(null), SHARE_DELTA_SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [percent, delta]);
  return shown;
}

/**
 * Keyboard audit 2026-11-12 (V4A-16, WCAG 2.4.11): the bar's real height on the page root (--v4-start-bar-room, as the map
 * page's stack publishes --v4-stack-room). While the bar is pinned, app/design/screens/10-ask.css keeps that much of the window's foot free, so
 * a control the keyboard reaches is scrolled clear of the bar, never under it. True when the bar would leave less than a
 * fifth of the window to the page (long path names on a phone, a low window): it then belongs in the page, not pinned.
 */
function useBarRoom(ref: RefObject<HTMLDivElement | null>, narrow: boolean): boolean {
  const [tall, setTall] = useState(false);
  useEffect(() => {
    const element = ref.current;
    const root = document.documentElement;
    if (element === null) return undefined;
    const set = (): void => {
      // A phone's opened drawer covers the page on purpose, for a moment: the room to keep is the closed bar's.
      if (element.hasAttribute("data-open")) return;
      const height = Math.ceil(element.getBoundingClientRect().height);
      root.style.setProperty("--v4-start-bar-room", `${height}px`);
      setTall(height > window.innerHeight * TALLEST_PINNED);
    };
    set();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(set) : null;
    observer?.observe(element);
    window.addEventListener("resize", set);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", set);
      root.style.removeProperty("--v4-start-bar-room");
    };
  }, [ref, narrow]);
  return tall;
}

/**
 * How far a phone's bar reaches up from the window's foot (--v4-start-bar-lift): the Help button stands in its top corner, never on
 * Start nor on the list. At the page's end the footer comes up under the bar; once it is tall enough for the button, it goes back there.
 */
function useHelpAboveBar(ref: RefObject<HTMLDivElement | null>, narrow: boolean): void {
  useEffect(() => {
    const element = ref.current;
    const root = document.documentElement;
    if (element === null || !narrow) return undefined;
    const set = (): void => {
      if (element.hasAttribute("data-open")) return;
      const { top, bottom } = element.getBoundingClientRect();
      const lift = bottom > 0 && top < window.innerHeight && window.innerHeight - bottom < HELP_BUTTON_ROOM ? window.innerHeight - top : 0;
      root.style.setProperty("--v4-start-bar-lift", `${Math.ceil(lift)}px`);
    };
    set();
    // The page above it moves the bar too: it grows as the questions and the paths arrive, with nothing scrolled.
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(set) : null;
    for (const each of [element, element.parentElement, document.body]) if (each !== null) observer?.observe(each);
    // So does another bar at the window's foot (a running debate, the cookie notice) that comes or goes.
    const shell = element.closest(".appShell");
    const neighbours = shell === null ? null : new MutationObserver(set);
    if (shell !== null) neighbours?.observe(shell, { childList: true });
    window.addEventListener("scroll", set, { passive: true });
    window.addEventListener("resize", set);
    return () => {
      observer?.disconnect();
      neighbours?.disconnect();
      window.removeEventListener("scroll", set);
      window.removeEventListener("resize", set);
      root.style.removeProperty("--v4-start-bar-lift");
    };
  }, [ref, narrow]);
}

type Drawer = Readonly<{
  open: boolean;
  panel: RefObject<HTMLDivElement | null>;
  openButton: RefObject<HTMLButtonElement | null>;
  toggle(): void;
  /** `back`: focus goes to the button that opened it. */
  close(back: boolean): void;
}>;

/**
 * A phone's drawer. Focus goes into what opened, and back to the button on closing. Escape closes it, and so does focus that
 * moves on into the page, which the drawer would otherwise cover. It is shut whenever there is no drawer to show (`offered`).
 */
function useDrawer(offered: boolean, bar: RefObject<HTMLDivElement | null>): Drawer {
  const [wanted, setWanted] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const open = wanted && offered;
  useEffect(() => { if (!offered) setWanted(false); }, [offered]);
  const close = (back: boolean): void => {
    if (!open) return;
    setWanted(false);
    if (back) openButton.current?.focus({ preventScroll: true });
  };
  useEffect(() => {
    if (!open) return undefined;
    panel.current?.focus({ preventScroll: true });
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      setWanted(false);
      openButton.current?.focus({ preventScroll: true });
    };
    const moved = (event: FocusEvent): void => {
      if (event.target instanceof Node && bar.current?.contains(event.target) === false) setWanted(false);
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("focusin", moved);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("focusin", moved);
    };
  }, [open, bar]);
  return { open, panel, openButton, toggle: () => { if (open) close(true); else setWanted(true); }, close };
}

/**
 * The ticked list with its names kept to one line, for a phone. The line fades out where the names run longer; every name stays
 * in the page for a screen reader, and stands whole in the drawer.
 */
function OneLine({ children }: Readonly<{ children: ReactNode }>) {
  const box = useRef<HTMLDivElement>(null);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return undefined;
    const see = (): void => {
      const names = element.querySelector<HTMLElement>(".a4StartBarGet");
      setCut(names !== null && names.scrollWidth > names.clientWidth + 1);
    };
    see();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(see);
    observer.observe(element);
    return () => observer.disconnect();
  }, [children]);
  return <div ref={box} className="ap-phoneLine" {...(cut ? { "data-cut": "" } : {})}>{children}</div>;
}

/** Task 75b: the bar's two jobs, Start on step 2 (Task 75) and Next on step 1. */
export function V4StartBar(props: V4StartBarProps | V4NextBarProps) {
  return props.job === "NEXT" ? <NextBar {...props} /> : <StartBar {...props} />;
}

function StartBar(props: V4StartBarProps) {
  const {
    catalog, locale, freePlan, level, mode, onMode, pathCount, ticked, sharePercent, shareDelta, state, onStart,
    justAnswer, carryOnOffered, carryOn, onCarryOn, readyNote, onReadyNote, publicNotice, above, linkPrompt, narrow, textFocused,
    helpFirst
  } = props;
  const ids = useId();
  const startId = `${ids}-start`;
  const reduced = useReducedMotion();
  const changes = useShareChanges(sharePercent);
  const delta = useShareDelta(sharePercent, shareDelta);
  const barBox = useRef<HTMLDivElement>(null);
  const tall = useBarRoom(barBox, narrow);
  useHelpAboveBar(barBox, narrow);
  // Keyboard audit round 4 (A5): "Your paths are ready" stays while it has focus, past its 4 seconds, and goes once focus
  // has left it, so it never vanishes under the person. Anyone not on it sees it go on time, as before.
  const [readyHeld, setReadyHeld] = useState(false);
  useEffect(() => setReadyHeld(false), [narrow]);

  const shareLine = startPathsShareLine(sharePercent, freePlan);
  const typicalLine = props.typicalLine ?? null;
  const shareShort: ReactNode = (() => {
    if (shareLine === null) return null;
    const words = t(catalog, shareLine.key, { ...shareLine.values, percent: NUMBER_MARK });
    const at = words.indexOf(NUMBER_MARK);
    if (at < 0) return t(catalog, shareLine.key, shareLine.values);
    const moved = changes === 0 ? "" : reduced ? " v4Highlight" : " ap-roll a4StartRoll";
    return (
      <>
        {words.slice(0, at)}
        <span key={changes} className={`a4StartShareNumber${moved}`}>{sharePercent}</span>
        {words.slice(at + NUMBER_MARK.length)}
      </>
    );
  })();
  const share: ReactNode = typicalLine === null ? shareShort : t(catalog, typicalLine.key, typicalLine.values);
  const deltaLine = delta === null ? null : shareDeltaLine(delta);
  // ACCESS-14 (as V4ShareChange): "+4%" keeps its sign before the number on right-to-left pages; the share itself says the new figure.
  const deltaMark = deltaLine === null ? null
    : <span key={`${sharePercent}:${delta}`} className="ap-delta a4ShareChange" aria-hidden="true" dir="ltr">{t(catalog, deltaLine.key, deltaLine.values)}</span>;

  const youGet = pathCount === null ? t(catalog, "v4.read.youGet")
    : tPlural(catalog, level === "expert" ? "v4.start.youGetExpert" : "v4.start.youGet", pathCount, locale);
  // The share's meter (a picture of the number beside it, so hidden from screen readers); the one meter replaces it (finding 22).
  const meter = sharePercent === null || props.impact !== undefined ? null : (
    <span className="ap-meter a4StartBarMeter" aria-hidden="true">
      <i style={{ width: `${Math.min(100, Math.max(0, sharePercent))}%` } as CSSProperties} />
    </span>
  );

  const pressable = helpFirst || state === "READY" || state === "SHOW_PATHS";
  const startWords = helpFirst ? t(catalog, "v4.start.start")
    : state === "PATHS_COMING" ? t(catalog, "v4.start.pathsComing")
      : state === "SHOW_PATHS" || state === "SHOW_PATHS_WAIT" ? t(catalog, "v4.read.showPaths")
      : state === "WRITING_WAIT" ? t(catalog, "v4.start.ticked.writesFirst")
        : state === "SENDING" ? t(catalog, "v4.ask.starting")
          : state === "CHECKING_PLAN" ? t(catalog, "v4.ask.checkingPlan")
            : t(catalog, "v4.start.start");
  // A phone (draft B, owner 28 Dec 2026): each way on says under its words what the press does. Before the list, that the person
  // chooses; with the list, how many paths and the share, so the cost stands on the press that spends it.
  const inShort = shareShort !== null && (typicalLine === null || typicalLine.key.includes(".typical."));
  const startCaption: ReactNode = !narrow || helpFirst ? null
    : state === "SHOW_PATHS" || state === "SHOW_PATHS_WAIT" ? t(catalog, "v4.start.cap.youChoose")
      : state === "READY" && ticked !== null && inShort && pathCount !== null
        ? <>{tPlural(catalog, "v4.start.pathCount", pathCount, locale)}{" \u00b7 "}<span className="a4StartBarShare">{shareShort}{deltaMark}</span></>
        : null;
  const startButton = (
    <button
      id={startId}
      type="button"
      className={pressable ? "btn cta lg a4StartBarStart" : "btn cta lg off a4StartBarStart"}
      disabled={!pressable}
      aria-busy={!helpFirst && (state === "SENDING" || state === "WRITING_WAIT" || state === "CHECKING_PLAN")}
      onClick={() => {
        if (!pressable) return;
        // What the press answers (a line above the bar, a question) is on the page: the drawer steps out of its way.
        drawer.close(false);
        onStart();
      }}
    >
      {startCaption === null ? startWords : <><span className="ap-keyWord">{startWords}</span><small className="ap-keyCap">{startCaption}</small></>}
    </button>
  );

  const justReady = helpFirst || justAnswer.ready;
  const justLink = justAnswer.shown ? (
    <button
      type="button"
      className="link sm ak-linkBtn a4AskJust a4StartBarJust"
      aria-disabled={justReady ? undefined : "true"}
      aria-describedby={justReady ? undefined : startId}
      onClick={() => {
        if (!justReady) return;
        drawer.close(true);
        justAnswer.onPress();
      }}
    >
      {t(catalog, "v4.ask.justAnswer")}
    </button>
  ) : null;

  // The design's choice on the slab (10-ask.js startBar): a label and a segmented row of pressed buttons.
  // Owner N13: Free has no Quick look / Thorough choice (askConfig sends every Free ask as a quick look).
  const modeSwitch = freePlan ? null : (
    <div className="ap-opt a4AskMode">
      <span className="sm mut" aria-hidden="true">{t(catalog, "v4.read.modeLabel")}</span>
      <span className="ap-seg" role="group" aria-label={t(catalog, "v4.read.modeLabel")}>
        {DIG_MODES.map((option) => (
          <button key={option} type="button" className={mode === option ? "on" : undefined} aria-pressed={mode === option} onClick={() => onMode(option)}>
            {t(catalog, `v4.digMode.${option}`)}
          </button>
        ))}
      </span>
    </div>
  );

  // The design's ticked box on the slab (a real check box, hidden, with the drawn box).
  const carryOnBox = carryOnOffered ? (
    <label className={carryOn ? "chk on a4StartBarCarryOn" : "chk a4StartBarCarryOn"}>
      <input type="checkbox" className="sr" checked={carryOn} onChange={(event) => onCarryOn(event.target.checked)} />
      <span className="chkBox" aria-hidden="true"><I.tick /></span>
      <span className="sm t2">{t(catalog, "v4.start.carryOn")}</span>
    </label>
  ) : null;

  const linking = linkPrompt !== null;
  const drawer = useDrawer(narrow && !linking, barBox);
  // The open drawer covers the page and is no dialog: a new version of the site does not load under the person's hand.
  useHoldNewVersion(drawer.open);

  const readyButton = readyNote || readyHeld ? (
    <button type="button" className="link sm ak-linkBtn a4StartBarReady" onClick={onReadyNote}
      onFocus={() => setReadyHeld(true)} onBlur={() => { if (document.hasFocus()) setReadyHeld(false); }}>
      {withoutArrow(t(catalog, "v4.start.readyNote"))}
    </button>
  ) : null;

  // In the page, not pinned: a text box has focus, or the bar is too tall. "Your paths are ready" only helps where it is seen.
  const aside = textFocused || (tall && readyButton === null);

  if (narrow) {
    // The share in short, its whole sentence in the drawer. A first estimate has no usual figure: its two ends are said whole.
    const shareWords = share === null ? null : <p className="sm t2 a4StartBarShare">{inShort ? shareShort : share}{deltaMark}</p>;
    const wholeShare = inShort && typicalLine !== null ? <p className="sm t2">{share}</p> : null;
    // "Let us decide" stands beside the main press before the list and with it: one name, one place (draft B).
    const decideButton = justAnswer.shown ? (
      <button
        type="button"
        className="btn lg a4AskJust a4StartBarJust a4StartBarDecide"
        aria-disabled={justReady ? undefined : "true"}
        aria-describedby={justReady ? `${ids}-decide` : startId}
        onClick={() => {
          if (!justReady) return;
          drawer.close(false);
          justAnswer.onPress();
        }}
      >
        <span className="ap-keyWord">{t(catalog, "v4.start.letUsDecide")}</span>
        <small className="ap-keyCap">{t(catalog, "v4.start.cap.aisChoose")}</small>
      </button>
    ) : null;
    const brief = pathCount !== null && (inShort || share === null);
    // The share is said once: before the list on the line under the presses, with the list on Start itself.
    const shareSaid = inShort && (ticked === null ? brief : startCaption !== null);
    const above2 = linking || shareSaid ? null : shareWords ?? props.impact;
    // What the debate will hold, on one line: beside "Options" under the presses; while a path is linked, under the prompt.
    const infoLine = ticked !== null ? <OneLine>{ticked}</OneLine> : (
      <p className="ap-phoneBrief">
        <span className="b a4StartBarGet">{brief ? tPlural(catalog, "v4.start.pathCount", pathCount, locale) : youGet}</span>
        {brief && inShort && !linking ? <>{" \u00b7 "}<span className="a4StartBarShare">{shareShort}{deltaMark}</span></> : null}
      </p>
    );
    return (
      <>
        {above}
        {drawer.open ? <div className="scrim ap-phoneScrim" aria-hidden="true" onClick={() => drawer.close(true)} /> : null}
        <div ref={barBox} className={textFocused ? "ap-start ap-phone a4StartBar a4StartBar--aside" : "ap-start ap-phone a4StartBar"}
          {...(aside ? { "data-aside": "" } : {})} {...(drawer.open ? { "data-open": "" } : {})}>
          <div className="slab ap-phoneSlab a4StartBarBody">
            {linking ? <div className="ap-startLink">{linkPrompt}</div> : null}
            {drawer.open ? (
              <div ref={drawer.panel} id={`${ids}-more`} className="ap-phoneMore" role="group" tabIndex={-1} aria-label={t(catalog, "v4.start.options")}>
                {modeSwitch}
                {wholeShare}
                {shareWords === null ? null : props.impact}
                {carryOnBox}
                {ticked === null ? null : <div className="ap-phoneNames">{ticked}</div>}
              </div>
            ) : null}
            {readyButton === null && above2 === null && !linking ? null : (
              <div className="ap-phoneShort">
                {readyButton}
                {linking ? infoLine : null}
                {above2}
              </div>
            )}
            {linking ? null : (
              <>
                {publicNotice}
                <div className="ap-phoneGo" {...(decideButton === null ? {} : { "data-two": "" })}>
                  {startButton}
                  {decideButton}
                </div>
                {decideButton === null ? null : <span id={`${ids}-decide`} hidden>{t(catalog, "v4.ask.justAnswer")}</span>}
                <div className="ap-phoneFoot">
                  {infoLine}
                  <button ref={drawer.openButton} type="button" className="ap-phoneOpt a4StartBarOptions" aria-expanded={drawer.open}
                    aria-controls={drawer.open ? `${ids}-more` : undefined} onClick={drawer.toggle}>
                    <span className="ap-phoneOptWords">
                      <small>{t(catalog, drawer.open ? "v4.start.optionsDone" : "v4.start.options")}</small>
                      {freePlan ? null : <>{" "}<b>{t(catalog, `v4.digMode.${mode}`)}</b></>}
                    </span>
                    <span className="ap-phoneChev" aria-hidden="true"><I.chev /></span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </>
    );
  }

  // The redesign (10-ask.js, AskPaths): the start bar is the page's foot at every width, a dark slab that sticks to the bottom
  // of the window: what the person gets and the share with its meter, the carry-on box, "How deep to look" and
  // Start, with "Just answer it" under it. The lines above it (the room and error lines) sit before it, outside its sticky box (read-f9);
  // "Your paths are ready" and the Free notice sit right above the slab. A focused text box puts the bar in the page.
  return (
    <>
      {above}
      <div ref={barBox} className={textFocused ? "ap-start a4StartBar a4StartBar--aside" : "ap-start a4StartBar"} {...(aside ? { "data-aside": "" } : {})}>
        <div className="ap-startAbove">
          {readyButton}
          {publicNotice}
        </div>
        <div className="slab ap-startIn a4StartBarBody">
          {/* While a path is being linked the bar only says what to press and what is ticked: the list needs the window. */}
          {linking ? <div className="ap-startLink">{linkPrompt}</div> : null}
          <div className="stack g8 a4StartBarInfo">
            {ticked ?? <p className="b a4StartBarGet">{youGet}</p>}
            {linking || share === null ? null : (
              <p className="sm t2 a4StartBarShare">{meter}{share}{deltaMark}</p>
            )}
            {linking ? null : props.impact}
            {linking ? null : carryOnBox}
          </div>
          {linking ? null : modeSwitch}
          {linking ? null : startButton}
          {/* "Just answer it" stays under Start (answers Q9, Q10): the slab's last line, at its end, so the design's columns keep
              their widths. */}
          {justLink === null || linking ? null : <div className="ap-just a4StartBarGo">{justLink}</div>}
        </div>
      </div>
    </>
  );
}

/** The design's words carry no arrows: one at the end of a catalogue line ("Your paths are ready ↓") is left out. */
function withoutArrow(words: string): string {
  return words.replace(/\s*[\u2190-\u21FF\u2303]\s*$/u, "");
}

/** The step-1 link or button of the NEXT job: a link to sign in when signed out (ask-d1 A), else a button. */
function NextPress({ press, className, pressable, linkRef, children }: Readonly<{
  press: Readonly<{ href?: string; busy?: boolean; describedBy?: string; onPress(event?: MouseEvent<HTMLElement>): void }>;
  className: string;
  pressable: boolean;
  linkRef?: RefObject<HTMLAnchorElement | null> | undefined;
  children: ReactNode;
}>) {
  if (press.href !== undefined) {
    return (
      <a ref={linkRef} className={className} href={press.href} aria-describedby={press.describedBy} onClick={(event) => press.onPress(event)}>
        {children}
      </a>
    );
  }
  return (
    <button
      type="button"
      className={className}
      disabled={!pressable}
      aria-busy={press.busy === true}
      aria-describedby={press.describedBy}
      onClick={(event) => {
        if (pressable) press.onPress(event);
      }}
    >
      {children}
    </button>
  );
}

/**
 * Task 75b: step 1's Next, "Just answer it" and the grey line under them. Phone: pinned, with the Free notice first; the lines
 * above and the declined line right before it. Computer: one plain row under the level block (no card), the declined line right
 * under Next (ask-f8), the late lines after the row (ask-f16). The Free notice stays right above the row there, as before.
 */
function NextBar(props: V4NextBarProps) {
  const { catalog, justAnswer, next, declined, under, publicNotice, above, narrow, textFocused, helpFirst } = props;
  const barBox = useRef<HTMLDivElement>(null);
  useBarRoom(barBox, narrow);
  // ask-f3: crisis words keep Next and the link pressable, for the help screen alone, whatever greys them.
  const nextPressable = helpFirst || !next.disabled;
  const nextButton = (
    <NextPress press={next} className={nextPressable ? "btn lg a4StartBarNext" : "btn lg off a4StartBarNext"} pressable={nextPressable} linkRef={next.linkRef}>
      {next.label}
    </NextPress>
  );
  const justPressable = helpFirst || justAnswer.ready;
  const justLink = justAnswer.shown ? (
    <NextPress press={justAnswer} className={justAnswer.href === undefined ? "link sm ak-linkBtn a4AskJust" : "link sm a4AskJust"} pressable={justPressable}>
      {justAnswer.label ?? t(catalog, "v4.ask.justAnswer")}
    </NextPress>
  ) : null;
  // The redesign (10-ask.js, Ask and AskPhone): at every width Next and "Just answer it" are one row in the page, under the
  // level choice, with the declined line right under them, then the grey line; the late lines come after.
  return (
    <>
      {publicNotice}
      <div ref={barBox} className={`stack g12 a4StartBar a4StartBar--next a4AskActions${textFocused ? " a4StartBar--aside" : ""}`}>
        <div className="ak-go">
          {nextButton}
          {justLink}
        </div>
        {declined}
        {under}
      </div>
      {above}
    </>
  );
}
