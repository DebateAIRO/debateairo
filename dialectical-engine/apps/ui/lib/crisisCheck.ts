/*
 * The self-harm check in the browser, fetched after the page (phone loading, 7 Dec 2026).
 *
 * The check and its phrase lists in 35 languages are about 700 kB of script before compression. They used to be among
 * the first scripts of every page where a signed-in person can ask, so on a phone the page waited for them before it
 * answered a tap. Now they are a script of their own (crisisCheckPart.ts), fetched:
 *   - once the page has loaded, in the browser's idle time (fetchCrisisCheckAfterLoad), so it is there well before a
 *     person has written a question;
 *   - or at once, when something asks for the check first (loadCrisisCheck): a sign of writing, or a press.
 *
 * Not "only when the person writes": a new release replaces the scripts on the server, so a script fetched long after its
 * page would often no longer be there. Fetched right after the page, it comes from the same release as the page.
 *
 * The rule the check serves is unchanged (V, 2026-09-30): nothing is started past it. A press that comes before the
 * script waits for it; a script that cannot be fetched stops the press (components/CrisisSupport.tsx).
 */
import type { detectCrisis, warmCrisisCheck } from "@debateai/contract";
import { afterPageLoad } from "./afterPageLoad.js";

/** The check, once its script is here. */
export type CrisisCheck = Readonly<{
  /** True when the text reads as a person in crisis (the same phrase check the API runs). */
  readsAsCrisis: (text: string) => boolean;
  /** The contract's resumable warm-up: compiles patterns while `keepGoing` says so; true once every pattern is ready. */
  warm: (keepGoing: () => boolean) => boolean;
}>;

/** What the fetched file holds. */
type CrisisCheckPart = Readonly<{ detectCrisis: typeof detectCrisis; warmCrisisCheck: typeof warmCrisisCheck }>;
type FetchPart = () => Promise<CrisisCheckPart>;

const fetchThePart: FetchPart = () => import("@/lib/crisisCheckPart");

let here: CrisisCheck | null = null;
let onItsWay: Promise<CrisisCheck> | null = null;

/** The check if its script has arrived, else null. Never fetches and never waits: for what runs at a keystroke. */
export function crisisCheckNow(): CrisisCheck | null {
  return here;
}

/**
 * The check, fetched if it is not here yet. Asked many times at once, it fetches once. A fetch that fails is not
 * remembered: the promise rejects, and the next ask fetches again. (`fetchPart` is given by tests.)
 */
export function loadCrisisCheck(fetchPart: FetchPart = fetchThePart): Promise<CrisisCheck> {
  if (here !== null) return Promise.resolve(here);
  if (onItsWay !== null) return onItsWay;
  const fetching: Promise<CrisisCheck> = fetchPart().then((part) => {
    here = Object.freeze({ readsAsCrisis: (text: string) => part.detectCrisis(text).crisis, warm: part.warmCrisisCheck });
    return here;
  });
  onItsWay = fetching;
  void fetching.catch(() => {
    if (onItsWay === fetching) onItsWay = null;
  });
  return fetching;
}

/**
 * Fetches the check once the page has loaded (the browser's `load`), in idle time, so the fetch never competes with the
 * page's own files and first paint (lib/afterPageLoad.ts). A failed fetch is left alone: the next press tries again.
 * Returns what stops it (the page part that asked is gone). Outside a browser it does nothing.
 */
export function fetchCrisisCheckAfterLoad(fetchPart: FetchPart = fetchThePart): () => void {
  return afterPageLoad(() => {
    if (here === null) void loadCrisisCheck(fetchPart).catch(() => {});
  });
}
