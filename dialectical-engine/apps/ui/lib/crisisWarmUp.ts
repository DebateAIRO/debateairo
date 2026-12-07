import { loadCrisisCheck } from "@/lib/crisisCheck";

/*
 * When the crisis check's patterns are made ready (phone loading, 6 Dec 2026).
 *
 * The first check compiles about 1,570 patterns: close to a second on a laptop, many seconds on a phone, and about
 * 50 MB. So the patterns are warmed ahead of the press of Start. They used to be warmed from 200 ms after the page
 * opened, on every page with a question box, in slices that took half of the main thread: on a phone that was most of
 * the work of loading the page, and it was spent even where nobody then wrote a question.
 *
 * Now the warm-up runs only once both are true:
 *   - the page has finished loading (the browser's `load`), so it never competes with the page's own files and first paint;
 *   - there is a sign the person will write: a text field has the focus or is typed in, or the page says a question is
 *     already there (`want()`).
 * It then works in short slices: in the browser's idle time where the browser offers it (it yields to a tap, a key and
 * a frame), otherwise a few milliseconds of work with a longer rest after each.
 *
 * The check's script is fetched after the page (lib/crisisCheck.ts), so the warm-up first asks for it: usually it is
 * there already, and a sign of writing that comes before it fetches it at once.
 *
 * The check itself does not depend on any of this: a press of Start runs the whole check, warm or not.
 */

/** The longest one slice works (ms): a frame at 60 a second has about 16. */
const SLICE_MS = 6;
/** The rest between two slices where the browser does not say when it is idle (ms). */
const REST_MS = 30;
/** How long a busy page may put a slice off where the browser does say (ms). */
const IDLE_WAIT_MS = 2000;

type IdleDeadline = Readonly<{ didTimeout: boolean; timeRemaining: () => number }>;
type IdleWindow = Window & {
  requestIdleCallback?: (run: (deadline: IdleDeadline) => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

/** A field a person writes words in: where a question, a dig or a point of view is typed. */
function isWritingField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLTextAreaElement) return true;
  if (target instanceof HTMLInputElement) return target.type === "text" || target.type === "search";
  return target.isContentEditable;
}

export type CrisisWarmUp = Readonly<{
  /** The page holds a question already (a link that carries one, a saved question picked up): warm without waiting for a field. */
  want: () => void;
  /** The page part that asked is gone: stop, and listen for nothing. */
  cancel: () => void;
}>;

/**
 * Warms the crisis check when the page has loaded and the person is about to write; calls `onWarm` once every pattern
 * is ready. `warm` is the contract's resumable warm-up, given by a test to stand in for it; absent, it is the fetched
 * check's own, asked for when the warm-up begins.
 */
export function crisisWarmUp(
  onWarm: () => void,
  warm?: (keepGoing: () => boolean) => boolean
): CrisisWarmUp {
  // Outside a browser there is no page to wait for and nobody about to write: nothing is warmed, and a check still runs whole.
  if (typeof window === "undefined" || typeof document === "undefined") return { want: () => {}, cancel: () => {} };
  const view = window as IdleWindow;
  let cancelled = false;
  let wanted = false;
  let warmNow = warm;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;

  const slice = (budgetMs: number): void => {
    timer = undefined;
    idle = undefined;
    if (cancelled) return;
    const until = performance.now() + budgetMs;
    if (warmNow === undefined) return;
    if (warmNow(() => performance.now() < until)) onWarm();
    else next();
  };
  const next = (): void => {
    if (typeof view.requestIdleCallback === "function") {
      // A page that never goes idle still gets a slice every IDLE_WAIT_MS, a short one.
      idle = view.requestIdleCallback(
        (deadline) => slice(deadline.didTimeout ? SLICE_MS / 2 : Math.min(SLICE_MS, Math.max(1, deadline.timeRemaining()))),
        { timeout: IDLE_WAIT_MS }
      );
    } else {
      timer = setTimeout(() => slice(SLICE_MS), REST_MS);
    }
  };
  const begin = (): void => {
    window.removeEventListener("load", begin);
    if (cancelled) return;
    if (warmNow !== undefined) {
      next();
      return;
    }
    // A script that cannot be fetched leaves nothing to warm; a press of Start still asks for the check itself.
    void loadCrisisCheck().then((check) => {
      warmNow = check.warm;
      if (!cancelled) next();
    }, () => {});
  };
  const stopListening = (): void => {
    document.removeEventListener("focusin", onSign, true);
    document.removeEventListener("input", onSign, true);
  };
  const want = (): void => {
    if (wanted || cancelled) return;
    wanted = true;
    stopListening();
    if (document.readyState === "complete") begin();
    else window.addEventListener("load", begin);
  };
  function onSign(event: Event): void {
    if (isWritingField(event.target)) want();
  }

  document.addEventListener("focusin", onSign, true);
  document.addEventListener("input", onSign, true);
  // A page that opens with its question box focused has given the sign already.
  if (isWritingField(document.activeElement)) want();

  return {
    want,
    cancel: () => {
      cancelled = true;
      stopListening();
      window.removeEventListener("load", begin);
      if (timer !== undefined) clearTimeout(timer);
      if (idle !== undefined) view.cancelIdleCallback?.(idle);
    }
  };
}
