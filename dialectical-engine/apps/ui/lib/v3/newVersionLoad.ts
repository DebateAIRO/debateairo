import { useEffect, useRef } from "react";
import { DEVELOPMENT_CODE_REVISION, releaseCodePart } from "@debateai/kernel";
import { writesInFlight } from "./inFlightWrites.js";
import { bakedReleaseCode, newerVersionReason, subscribeNewerVersion } from "./releaseWatch.js";

/*
 * An open page is the program it was opened with. After an upload (or a way back) it loads the version now serving by itself, in
 * full, and never asks the person to reload:
 *  - at the next link to another page of the site;
 *  - when the tab is shown again, with nothing written and nothing open;
 *  - at once when a read was refused because this page cannot read the answer, as soon as nothing would be lost or interrupted.
 *
 * Whether another version is there is asked of the website itself before anything is loaded: every website answer names its release
 * (server.mjs), and only a website of another build can bring another page. An answer of the API alone is not enough: while the two
 * differ, or when an answer is unreadable for another reason, a load would bring this same page back, again and again. So the
 * website is asked again slowly instead. Beside that, one automatic load per version: the version loaded for is kept in this
 * tab's history entry (no cookie and no site storage), and a page that comes back unchanged does not load for it again.
 */

/** While another version is only suspected, and when a tab is shown again, the website is asked at most this often. */
export const SITE_ASK_EVERY_MS = 300_000;
/** A page whose read was refused looks this often whether it can load now. */
export const WAITING_LOOK_MS = 1_000;
/** No automatic load this soon after a press or a key: the person is in the middle of something. */
export const QUIET_MS = 2_000;
/** An answer about the website older than this is asked again before an automatic load. */
export const ANSWER_FRESH_MS = 10_000;
/** A tab counts as just shown for this long; later the person is reading, and the next link does it. */
export const JUST_SHOWN_MS = 3_000;
/** What a page keeps for the person is given this long to be saved before a load; not saved, no load. */
export const KEEP_LIMIT_MS = 5_000;
/** The website is given this long to answer. */
const ASK_LIMIT_MS = 10_000;
/** A small file every release has; any answer of the website names its release, a refusal too. */
const ASKED_PATH = "/icon.svg";
/** The key inside history.state, beside the router's and the ask page's own. */
export const LOADED_FOR_KEY = "debateaiLoadedFor";

/**
 * Pages whose steps live in the page alone (a code just sent by email, a payment, a security key, the team's tools): a load would
 * start them over although no field holds a word. They load the new version at a link only.
 */
const STEP_PAGES = /^\/(?:login|sign-up|enroll-mfa|recover|recover-authenticator|reset-password|social|verify-[a-z-]+|checkout|settings|export|cancel|withdraw|admin)(?:\/|$)/u;

/** What the loader asks of the browser; a test hands in its own. */
export type VersionSurroundings = Readonly<{
  /** The code this page was built with. */
  own: () => string;
  /** The code of the website now serving; null when it cannot be told. */
  ask: () => Promise<string | null>;
  /** An automatic load would lose or interrupt something. */
  busy: () => boolean;
  /** Leaving this page by a full load would lose something that a move inside the site keeps. */
  holdsOnLeaving: () => boolean;
  /** Saves what the page keeps for the person; false: not saved. */
  keep: () => Promise<boolean>;
  loadedFor: () => string | null;
  rememberLoad: (code: string) => void;
  load: () => void;
  now: () => number;
}>;

export type VersionLoader = Readonly<{
  /** The tab was shown. */
  shown: () => void;
  /** The person follows a link to another page of the site: true when that page is to be loaded in full. */
  leaving: () => boolean;
  stop: () => void;
}>;

export function createVersionLoader(around: VersionSurroundings): VersionLoader {
  /** The website's code when it is not this page's. */
  let other: string | null = null;
  let askedAt = Number.NEGATIVE_INFINITY;
  let asking: Promise<void> | null = null;
  let loading = false;
  let stopped = false;
  let look: ReturnType<typeof setInterval> | null = null;
  let slow: ReturnType<typeof setInterval> | null = null;

  const ask = (): Promise<void> => asking ??= around.ask().catch(() => null).then((code) => {
    askedAt = around.now();
    other = code === null || code === DEVELOPMENT_CODE_REVISION || around.own() === DEVELOPMENT_CODE_REVISION || code === around.own() ? null : code;
  }).finally(() => { asking = null; });

  /** One automatic load, if it brings something else and nothing would be lost by it. */
  const tryLoad = async (still: () => boolean): Promise<void> => {
    if (loading) return;
    loading = true;
    try {
      const may = (): boolean => !stopped && still() && !around.busy() && other !== null && other !== around.loadedFor();
      if (!may()) return;
      if (around.now() - askedAt > ANSWER_FRESH_MS) await ask();
      if (!may() || !await around.keep() || !may()) return;
      around.rememberLoad(other!);
      around.load();
    } finally {
      loading = false;
    }
  };

  const refused = (): boolean => newerVersionReason() === "UNREADABLE" || newerVersionReason() === "MADE_BY_NEWER";
  const heard = (): void => {
    slow ??= setInterval(() => { if (other === null) void ask(); }, SITE_ASK_EVERY_MS);
    if (refused()) look ??= setInterval(() => { if (other !== null) void tryLoad(refused); }, WAITING_LOOK_MS);
    void ask().then(() => { if (refused()) void tryLoad(refused); });
  };
  const unsubscribe = subscribeNewerVersion(heard);
  if (newerVersionReason() !== null) heard();

  return {
    shown: () => {
      const at = around.now();
      const justShown = (): boolean => around.now() - at <= JUST_SHOWN_MS;
      const known = other === null && at - askedAt >= (newerVersionReason() === null ? SITE_ASK_EVERY_MS : 0) ? ask() : Promise.resolve();
      void known.then(() => tryLoad(justShown));
    },
    leaving: () => !stopped && other !== null && !around.holdsOnLeaving(),
    stop: () => {
      stopped = true;
      unsubscribe();
      if (look !== null) clearInterval(look);
      if (slow !== null) clearInterval(slow);
    }
  };
}

/* What the page around the loader says of itself. */

type Kept = Readonly<{ root: () => Element | null; keep: () => Promise<boolean> }>;
const holds = new Set<object>();
const kept = new Set<Kept>();

/** While `active`, no automatic load: something runs here that no field, note or dialog shows. */
export function useHoldNewVersion(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    const hold = {};
    holds.add(hold);
    return () => { holds.delete(hold); };
  }, [active]);
}

/**
 * While `active`, the words written inside `root` are kept for the person beyond this page: `keep` saves the latest of them and says
 * whether they are saved, and the page then comes back as it was. A field with the cursor in it still holds the load.
 */
export function useWordsKeptForNewVersion(active: boolean, root: Readonly<{ current: Element | null }>, keep: () => Promise<boolean>): void {
  const latest = useRef(keep);
  useEffect(() => { latest.current = keep; });
  useEffect(() => {
    if (!active) return undefined;
    const entry: Kept = { root: () => root.current, keep: () => latest.current() };
    kept.add(entry);
    return () => { kept.delete(entry); };
  }, [active, root]);
}

const WRITTEN = "textarea, input, select, [contenteditable]:not([contenteditable=false])";
const NOT_WRITTEN = /^(?:hidden|checkbox|radio|button|submit|reset|image|range|color|file)$/u;
/**
 * What the person has open or was given, and a load would take away: a dig's box (its answers are ticks, not words), cards ticked to dig,
 * a dialog or a drawer, the words of a box that went from the page (shown to be copied), a question the page waits on, and the Undo note
 * in any state: once the wait is over it says what became of the press.
 */
const OPEN = "[data-public-dig], [data-dig-brief], [data-several-ticked], [role=dialog], [role=alertdialog], dialog[open], "
  + "[data-dig-typed-kept], [data-one-company-notice], .v4Undo, .m4Undo";
/** The same note where it goes with the person to the next page inside the site, and a full load would lose what it holds. */
const NOTE_TRAVELS = ".v4Undo-counting, .v4Undo-sending, .m4Undo-counting, .m4Undo-sending, .m4Undo [data-dig-typed-kept], .m4Undo [data-one-company-notice]";

function writtenIn(field: Element): boolean {
  if (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) {
    return !(field instanceof HTMLInputElement && NOT_WRITTEN.test(field.type)) && !field.readOnly && !field.disabled && field.value.trim() !== "";
  }
  return !(field instanceof HTMLSelectElement) && (field.textContent ?? "").trim() !== "";
}

/** Whether a page of the site would have the browser ask "Leave site?" now: each such guard answers this event as it would the real one. */
function asksBeforeLeaving(): boolean {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

/** Leaving: a move inside the site keeps what is outside the page itself (the helper's box) and what waits to be sent; a full load does not. */
export function holdsOnLeaving(): boolean {
  if (writesInFlight() > 0 || document.querySelector(NOTE_TRAVELS) !== null || asksBeforeLeaving()) return true;
  const page = document.getElementById("main-content");
  return [...document.querySelectorAll(WRITTEN)].some((field) => page?.contains(field) !== true && writtenIn(field));
}

/** The last press or key, for QUIET_MS. */
let pressedAt = Number.NEGATIVE_INFINITY;

export function busyForLoad(): boolean {
  if (STEP_PAGES.test(window.location.pathname) || holds.size > 0 || performance.now() - pressedAt < QUIET_MS) return true;
  if (document.querySelector(OPEN) !== null || (window.getSelection()?.isCollapsed ?? true) === false) return true;
  const active = document.activeElement;
  if (active !== null && active.matches(WRITTEN) && !(active instanceof HTMLInputElement && NOT_WRITTEN.test(active.type))) return true;
  const isKept = (field: Element): boolean => [...kept].some((entry) => entry.root()?.contains(field) === true);
  return [...document.querySelectorAll(WRITTEN)].some((field) => writtenIn(field) && !isKept(field)) || holdsOnLeaving();
}

async function keepAll(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => { timer = setTimeout(() => resolve(false), KEEP_LIMIT_MS); });
  try {
    return await Promise.race([Promise.all([...kept].map((entry) => entry.keep())).then((all) => all.every(Boolean)), late]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function askWebsite(): Promise<string | null> {
  const answer = await fetch(ASKED_PATH, { method: "HEAD", cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(ASK_LIMIT_MS) });
  const named = answer.headers.get("x-debateai-release");
  return named === null ? null : releaseCodePart(named);
}

function loadedFor(): string | null {
  const state: unknown = window.history.state;
  const value = typeof state === "object" && state !== null ? (state as Record<string, unknown>)[LOADED_FOR_KEY] : null;
  return typeof value === "string" ? value : null;
}

/** The link a click follows to another page of this site in this tab, or null. */
export function linkToAnotherPage(event: MouseEvent): HTMLAnchorElement | null {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(anchor instanceof HTMLAnchorElement) || (anchor.target !== "" && anchor.target !== "_self") || anchor.hasAttribute("download")) return null;
  return anchor.origin === window.location.origin && anchor.pathname !== window.location.pathname ? anchor : null;
}

/** Watches this page for as long as it is open; answers how to stop. */
export function watchForNewVersion(): () => void {
  const loader = createVersionLoader({
    own: bakedReleaseCode, ask: askWebsite, busy: busyForLoad, holdsOnLeaving, keep: keepAll, loadedFor,
    rememberLoad: (code) => {
      const state: unknown = window.history.state;
      window.history.replaceState({ ...(typeof state === "object" ? state : {}), [LOADED_FOR_KEY]: code }, "");
    },
    load: () => { window.location.reload(); },
    now: () => performance.now()
  });
  const onClick = (event: MouseEvent): void => {
    const anchor = linkToAnotherPage(event);
    if (anchor === null || !loader.leaving()) return;
    // The router leaves a link with a target to the browser, which loads the page in full; the link's own handlers run as always,
    // and one that keeps the person here still does. "_top" is this tab: the site is never shown in a frame.
    const before = anchor.getAttribute("target");
    anchor.setAttribute("target", "_top");
    setTimeout(() => {
      if (before === null) anchor.removeAttribute("target");
      else anchor.setAttribute("target", before);
    }, 0);
  };
  const onPress = (): void => { pressedAt = performance.now(); };
  const onVisible = (): void => { if (document.visibilityState === "visible") loader.shown(); };
  // A page the browser put away and brought back is shown without a change of visibility.
  const onPageShow = (event: PageTransitionEvent): void => { if (event.persisted) loader.shown(); };
  window.addEventListener("click", onClick, true);
  window.addEventListener("pointerdown", onPress, true);
  window.addEventListener("keydown", onPress, true);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    loader.stop();
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("pointerdown", onPress, true);
    window.removeEventListener("keydown", onPress, true);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("pageshow", onPageShow);
  };
}
