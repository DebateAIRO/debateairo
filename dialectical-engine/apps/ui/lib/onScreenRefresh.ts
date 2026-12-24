/*
 * A read repeated while a panel is on screen, and only then: the page is in front, and no part of it that holds the panel is
 * hidden (a closed tab of the Team page). A background tab reads nothing. When the panel comes back on screen it reads at once.
 *
 * Every team read slides the team session's 15-minute idle limit, so a page that reads for ever would keep a forgotten
 * screen signed in for as long as the session can last. The reads therefore rest once nobody has used the page for
 * `restAfterMs`; the first move, tap, scroll or key press wakes them with a read at once.
 */
export interface OnScreenRefresh {
  /** Any element inside the panel. */
  panel: HTMLElement;
  read: () => Promise<void>;
  everyMs: number;
  restAfterMs: number;
  onRest: (resting: boolean) => void;
}
const SIGNS_OF_USE = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;

/** Starts it, right after a first read; the answer ends it. */
export function startOnScreenRefresh({ panel, read, everyMs, restAfterMs, onRest }: OnScreenRefresh): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let reading = false;
  let resting = false;
  let ended = false;
  let usedAt = Date.now();
  const onScreen = (): boolean => document.visibilityState === "visible" && panel.closest("[hidden]") === null;
  let shown = onScreen();

  const wait = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = ended || !shown || resting ? null : setTimeout(due, everyMs);
  };
  const readNow = async (): Promise<void> => {
    if (reading) return;
    reading = true;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    try { await read(); } finally { reading = false; wait(); }
  };
  const due = (): void => {
    timer = null;
    if (Date.now() - usedAt >= restAfterMs) { resting = true; onRest(true); return; }
    void readNow();
  };
  const wake = (): void => {
    usedAt = Date.now();
    if (!resting) return;
    resting = false;
    onRest(false);
    if (shown) void readNow();
  };
  const look = (): void => {
    const before = shown;
    shown = onScreen();
    if (shown === before) return;
    if (!shown) { wait(); return; }
    // Coming back to the page is a use of it.
    if (resting) wake(); else { usedAt = Date.now(); void readNow(); }
  };

  document.addEventListener("visibilitychange", look);
  const holder = panel.closest("[data-team-tab]");
  const watch = new MutationObserver(look);
  if (holder !== null) watch.observe(holder, { attributes: true, attributeFilter: ["hidden"] });
  for (const sign of SIGNS_OF_USE) window.addEventListener(sign, wake, { passive: true });
  wait();
  return () => {
    ended = true;
    if (timer !== null) clearTimeout(timer);
    watch.disconnect();
    document.removeEventListener("visibilitychange", look);
    for (const sign of SIGNS_OF_USE) window.removeEventListener(sign, wake);
  };
}
