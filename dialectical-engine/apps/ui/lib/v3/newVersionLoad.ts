import { useEffect, useRef } from "react";
import { DEVELOPMENT_CODE_REVISION, releaseCodePart } from "@debateai/kernel";
import { signInDialogIsOpen } from "../signInMoment.js";
import { anyWordsInBoxes } from "../v4/wordsInBoxes.js";
import { bakedReleaseCode, newerVersionReason, subscribeNewerVersion } from "./releaseWatch.js";
import { actedWithin, movedWithin, requestsHeld, requestsOver, watchUnderWay, wordsIn, wordsPutAway, workedHere } from "./underWay.js";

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
 * website is asked again instead: a few times soon, then slowly. Beside that, one automatic load per version: the version loaded for is kept in this
 * tab's history entry (no cookie and no site storage), and a page that comes back unchanged does not load for it again.
 *
 * "Nothing would be lost" is judged from the page as a whole, not from what its parts report: any field with words in it, any words typed
 * and not known to be sent or saved (their field may be gone), any request that changes something or that a press asked for, until its
 * whole answer has come. What a part adds (useHoldNewVersion) is for work that no field and no request shows.
 */

/** While another version is only suspected, and when a tab is shown again, the website is asked at most this often. */
export const SITE_ASK_EVERY_MS = 300_000;
/**
 * The first times are sooner: at the change-over the website may not answer yet, or be the last part to change. Each wait is up to a
 * quarter shorter or longer, so the pages left open do not all ask at once.
 */
export const SITE_ASK_SOON_MS = [10_000, 20_000, 40_000, 80_000] as const;
/** A page whose read was refused looks this often whether it can load now. */
export const WAITING_LOOK_MS = 1_000;
/** No automatic load this soon after a press or a key: the person is in the middle of something. */
export const QUIET_MS = 2_000;
/**
 * No load after a refused read this soon after the page was scrolled: someone is reading. A screen reader moves the page as it
 * reads, without a press.
 */
export const READING_MS = 15_000;
/** The page's own reads on their way are given this long to end first. */
export const OWN_READS_MS = 10_000;
/** The page says that something appears once the newer version is back: it looks this often whether it is, and never more slowly. */
export const MADE_BY_NEWER_LOOK_MS = 60_000;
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

/** Signing in, proving who one is, and links from an email: a step may live in the page alone, so these load the new version at a link only. */
const LINK_ONLY_PAGES = /^\/(?:login|sign-up|enroll-mfa|recover|recover-authenticator|reset-password|social|verify-[a-z-]+|export|cancel|withdraw)(?:\/|$)/u;
/** The same once the person has written, chosen or sent something there (a code shown once, a payment begun); before that they load as any page. */
const STEP_PAGES = /^\/(?:checkout|settings|admin)(?:\/|$)/u;

/** What the loader asks of the browser; a test hands in its own. */
export type VersionSurroundings = Readonly<{
  /** The code this page was built with. */
  own: () => string;
  /** The code of the website now serving; null when it cannot be told. */
  ask: () => Promise<string | null>;
  /** An automatic load would lose or interrupt something. `shown`: the tab was shown a moment ago, so nobody is in the middle of reading. */
  busy: (shown: boolean) => boolean;
  /** Leaving this page by a full load would lose something that a move inside the site keeps. */
  holdsOnLeaving: () => boolean;
  /** Saves what the page keeps for the person; false: not saved. */
  keep: () => Promise<boolean>;
  /** Once the page's requests are over, its own reads too, or after `limitMs`. */
  settled: (limitMs: number) => Promise<void>;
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
  let again: ReturnType<typeof setTimeout> | null = null;

  const ask = (): Promise<void> => asking ??= around.ask().catch(() => null).then((code) => {
    askedAt = around.now();
    other = code === null || code === DEVELOPMENT_CODE_REVISION || around.own() === DEVELOPMENT_CODE_REVISION || code === around.own() ? null : code;
  }).finally(() => { asking = null; });

  /** One automatic load, if it brings something else and nothing would be lost by it. */
  const tryLoad = async (still: () => boolean, shown: boolean): Promise<void> => {
    if (loading) return;
    loading = true;
    try {
      const may = (): boolean => !stopped && still() && !around.busy(shown) && other !== null && other !== around.loadedFor();
      if (!may()) return;
      await around.settled(OWN_READS_MS);
      if (around.now() - askedAt > ANSWER_FRESH_MS) await ask();
      if (!await around.keep()) return;
      // The save's own request, a moment after its answer.
      await around.settled(WAITING_LOOK_MS);
      if (!may()) return;
      around.rememberLoad(other!);
      around.load();
    } finally {
      loading = false;
    }
  };

  const refused = (): boolean => newerVersionReason() === "UNREADABLE" || newerVersionReason() === "MADE_BY_NEWER";
  const askAgain = (times: number): void => {
    if (again !== null) clearTimeout(again);
    const soon = SITE_ASK_SOON_MS[times] ?? (newerVersionReason() === "MADE_BY_NEWER" ? MADE_BY_NEWER_LOOK_MS : undefined);
    again = stopped ? null : setTimeout(() => {
      void (other === null ? ask() : Promise.resolve()).then(() => { askAgain(times + 1); });
    }, soon === undefined ? SITE_ASK_EVERY_MS : soon * (0.75 + Math.random() / 2));
  };
  const heard = (): void => {
    askAgain(0);
    if (refused()) look ??= setInterval(() => { if (other !== null) void tryLoad(refused, false); }, WAITING_LOOK_MS);
    void ask().then(() => { if (refused()) void tryLoad(refused, false); });
  };
  const unsubscribe = subscribeNewerVersion(heard);
  if (newerVersionReason() !== null) heard();

  return {
    shown: () => {
      const at = around.now();
      const justShown = (): boolean => around.now() - at <= JUST_SHOWN_MS;
      const known = other === null && at - askedAt >= (newerVersionReason() === null ? SITE_ASK_EVERY_MS : 0) ? ask() : Promise.resolve();
      void known.then(() => tryLoad(justShown, true));
    },
    leaving: () => !stopped && other !== null && !around.holdsOnLeaving(),
    stop: () => {
      stopped = true;
      unsubscribe();
      if (look !== null) clearInterval(look);
      if (again !== null) clearTimeout(again);
    }
  };
}

/* What the page around the loader says of itself. */

type Hold = Readonly<{ atLinks: boolean }>;
type Kept = Readonly<{ texts: () => ReadonlySet<string>; keep: () => Promise<boolean> }>;
const holds = new Set<Hold>();
const kept = new Set<Kept>();

/**
 * While `active`, no automatic load: something is here that no field, request, note or dialog shows. `atLinks`: nor a full load at a link,
 * because a move inside the site keeps it.
 */
export function useHoldNewVersion(active: boolean, atLinks = false): void {
  useEffect(() => {
    if (!active) return undefined;
    const hold: Hold = { atLinks };
    holds.add(hold);
    return () => { holds.delete(hold); };
  }, [active, atLinks]);
}

/**
 * While `active`, this page's words are kept for the person beyond it: `texts` are those already kept, and only a field that holds one of
 * them, whole, does not hold the load; `keep` saves the latest and says whether it is saved. The page then comes back as it was. A field
 * with the cursor in it still holds the load.
 */
export function useWordsKeptForNewVersion(active: boolean, texts: () => ReadonlySet<string>, keep: () => Promise<boolean>): void {
  const latest = useRef({ texts, keep });
  useEffect(() => { latest.current = { texts, keep }; });
  useEffect(() => {
    if (!active) return undefined;
    const entry: Kept = { texts: () => latest.current.texts(), keep: () => latest.current.keep() };
    kept.add(entry);
    return () => { kept.delete(entry); };
  }, [active]);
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
  if ((field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && (field.readOnly || field.disabled)) return false;
  return !(field instanceof HTMLSelectElement) && !(field instanceof HTMLInputElement && NOT_WRITTEN.test(field.type)) && wordsIn(field) !== "";
}

/** Whether a page of the site would have the browser ask "Leave site?" now: each such guard answers this event as it would the real one. */
function asksBeforeLeaving(): boolean {
  return !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

/** Leaving: a move inside the site keeps what is outside the page itself (the helper's box) and what waits to be sent; a full load does not. */
export function holdsOnLeaving(): boolean {
  if (requestsHeld() || [...holds].some((hold) => hold.atLinks) || document.querySelector(NOTE_TRAVELS) !== null || asksBeforeLeaving()) return true;
  const page = document.getElementById("main-content");
  return [...document.querySelectorAll(WRITTEN)].some((field) => page?.contains(field) !== true && writtenIn(field));
}

export function busyForLoad(shown = false): boolean {
  const address = window.location.pathname;
  if (LINK_ONLY_PAGES.test(address) || (STEP_PAGES.test(address) && workedHere())) return true;
  // From the refusal of a press to its answer, also before the sign-in dialog is drawn.
  if (signInDialogIsOpen()) return true;
  if (holds.size > 0 || actedWithin(QUIET_MS) || (!shown && movedWithin(READING_MS)) || holdsOnLeaving()) return true;
  if (document.querySelector(OPEN) !== null || (window.getSelection()?.isCollapsed ?? true) === false) return true;
  const active = document.activeElement;
  if (active !== null && active.matches(WRITTEN) && !(active instanceof HTMLInputElement && NOT_WRITTEN.test(active.type))) return true;
  const keptTexts = [...kept].map((entry) => entry.texts());
  const isKept = (words: string): boolean => keptTexts.some((texts) => texts.has(words));
  return [...document.querySelectorAll(WRITTEN)].some((field) => writtenIn(field) && !isKept(wordsIn(field)))
    || wordsPutAway(isKept) || anyWordsInBoxes();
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

/** Read as the page's script starts: parts of the site replace this entry's state with their own soon after. */
let loadedFor = typeof window === "undefined" ? null : loadedForInTab();

/** This page is the new version that an automatic load asked for. Known as its script starts, and until it is said. */
let broughtByLoad = loadedFor !== null && loadedFor === bakedReleaseCode();

/** Whether the person is still to be told that the page started again because the site was updated. */
export function updateUnsaid(): boolean {
  return broughtByLoad;
}
export function updateSaid(): void {
  broughtByLoad = false;
}

/** The website still serves this page's own build, as far as it answers. */
export async function websiteIsSame(): Promise<boolean> {
  return await askWebsite().catch(() => null) === bakedReleaseCode();
}

function loadedForInTab(): string | null {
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
  const stopSeeing = watchUnderWay();
  loadedFor ??= loadedForInTab();
  // The load brought what it was for: its mark has done its work, and a reload the person makes later is not taken for one.
  if (loadedFor !== null && loadedFor === bakedReleaseCode()) {
    const { [LOADED_FOR_KEY]: _done, ...rest } = window.history.state as Record<string, unknown>;
    window.history.replaceState(rest, "");
    loadedFor = null;
  }
  const loader = createVersionLoader({
    own: bakedReleaseCode, ask: askWebsite, busy: busyForLoad, holdsOnLeaving, keep: keepAll,
    settled: requestsOver, loadedFor: () => loadedFor,
    rememberLoad: (code) => {
      loadedFor = code;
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
  const onVisible = (): void => { if (document.visibilityState === "visible") loader.shown(); };
  // A page the browser put away and brought back is shown without a change of visibility.
  const onPageShow = (event: PageTransitionEvent): void => { if (event.persisted) loader.shown(); };
  window.addEventListener("click", onClick, true);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("pageshow", onPageShow);
  return () => {
    loader.stop();
    stopSeeing();
    loadedFor = null;
    window.removeEventListener("click", onClick, true);
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("pageshow", onPageShow);
  };
}
