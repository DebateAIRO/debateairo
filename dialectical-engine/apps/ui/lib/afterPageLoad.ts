/*
 * Runs something once the page has loaded (the browser's `load`), in the browser's idle time, so it never competes with
 * the page's own files and first paint (phone loading, 7 Dec 2026). It is how a script that the page does not need at
 * once is fetched: right after the page, so it comes from the same release as the page, but not with it.
 *
 * Returns what stops it. Outside a browser it does nothing.
 */

/** How long a busy page may put it off where the browser says when it is idle (ms). */
const IDLE_WAIT_MS = 2000;
/** The rest after the page's load where the browser does not say (ms): the page's own first work goes first. */
const REST_MS = 200;

type IdleWindow = Window & {
  requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

export function afterPageLoad(run: () => void): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  const view = window as IdleWindow;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle: number | undefined;
  const runNow = (): void => {
    timer = undefined;
    idle = undefined;
    if (!cancelled) run();
  };
  const begin = (): void => {
    window.removeEventListener("load", begin);
    if (cancelled) return;
    if (typeof view.requestIdleCallback === "function") idle = view.requestIdleCallback(runNow, { timeout: IDLE_WAIT_MS });
    else timer = setTimeout(runNow, REST_MS);
  };
  if (document.readyState === "complete") begin();
  else window.addEventListener("load", begin);
  return () => {
    cancelled = true;
    window.removeEventListener("load", begin);
    if (timer !== undefined) clearTimeout(timer);
    if (idle !== undefined) view.cancelIdleCallback?.(idle);
  };
}
