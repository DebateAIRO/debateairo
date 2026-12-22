import { ContractHttpError } from "@debateai/contract";
import { holdsNoSession } from "./contractClient.js";
import { signInHrefHere } from "./signInWayBack.js";

/*
 * The small sign-in window: the site's own sign-in page, opened beside a page whose sign-in ended, so that page is never left and
 * nothing on it is lost. The window is a window of its own (a tab on a phone), never a frame: the site's pages refuse every frame, and
 * so does Google. Only addresses and two words pass between the page and the window; no password, code or account is ever read here.
 */

/**
 * Whether a refusal says the person's sign-in ended: the API's 401, its 409 for a request with no session cookie, or a security code it
 * refused that this browser has no newer one for (the contract client says so, `RENEWED_REQUESTS`). A wrong password is a 401 with a code
 * of its own, and is not this.
 */
export function signInHasEnded(failure: unknown): boolean {
  if (!(failure instanceof ContractHttpError)) return false;
  if (failure.serverCode === "COOKIE_SESSION_REQUIRED") return true;
  if (failure.status === 401) return failure.serverCode === null || failure.serverCode === "SESSION_REQUIRED";
  return failure.status === 403 && failure.code === "SESSION_REQUIRED";
}

/** How long a security confirmation is good for (the session policy's own five minutes), less what its answer took to arrive. */
const CONFIRMATION_GOOD_MS = 5 * 60_000 - 10_000;

/** Whether a confirmation received at `receivedAtMs` has run out, by how long ago that was: no server time is compared with the browser's. */
export function confirmationRanOut(receivedAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs - receivedAtMs >= CONFIRMATION_GOOD_MS;
}

/** Who is signed in on this browser, as the server says it: the account the page belongs to, another one, nobody, or not known. */
export type WhoIsSignedIn = "SAME" | "OTHER" | "NOBODY" | "UNKNOWN";

/**
 * Asks the server whether the account signed in now is the page's own. `ownRead` is a read the server answers only to the account the
 * page belongs to (404 to any other), so the comparison is the server's and nothing the page remembers is trusted.
 */
export async function whoIsSignedIn(ownRead: () => Promise<unknown>): Promise<WhoIsSignedIn> {
  if (holdsNoSession()) return "NOBODY";
  try {
    await ownRead();
    return "SAME";
  } catch (failure) {
    if (signInHasEnded(failure)) return "NOBODY";
    return failure instanceof ContractHttpError && failure.status === 404 ? "OTHER" : "UNKNOWN";
  }
}

export const SIGN_IN_WINDOW_NAME = "debateai-sign-in";
const SIGN_IN_WINDOW_LOOK = "popup,width=480,height=760";

/** Opens the sign-in page in the small window; null when the browser did not allow it. */
export function openSignInWindow(): Window | null {
  return window.open(signInHrefHere(), SIGN_IN_WINDOW_NAME, SIGN_IN_WINDOW_LOOK);
}

/** Opens the small window empty, while the press still allows it, for `sendToSignIn` to follow. */
export function openEmptySignInWindow(): Window | null {
  return window.open("", SIGN_IN_WINDOW_NAME, SIGN_IN_WINDOW_LOOK);
}

export function sendToSignIn(opened: Window): void {
  opened.location.replace(signInHrefHere());
}

/** Closes a small window that is still on the sign-in page. One that went on to anything else (a new account being made) stays open. */
export function closeSignInWindow(opened: Window | null): void {
  try {
    if (opened !== null && !opened.closed && (opened.location.pathname === "/login" || opened.location.href === "about:blank")) opened.close();
  } catch {
    // The window is at Google's own page, which this page may not look at: it closes itself once it is back (SignInWindowCloser).
  }
}

/*
 * How the small window knows it is one. After Google's page the window has lost every tie to the page that opened it, so on arriving at
 * the sign-in page, or back from Google, it asks the site's other pages whether one of them waits for a sign-in. The words carry nothing
 * else, reach only this site's own pages in this browser, and are kept nowhere.
 */
const WAIT_CHANNEL = "debateai.sign-in-window";
const ASKS = "who-waits";
const WAITS = "page-waits";

function onWaitChannel(hear: (word: unknown, say: (word: string) => void) => void, first?: string): () => void {
  let channel: BroadcastChannel;
  try {
    if (typeof BroadcastChannel === "undefined") return () => undefined;
    channel = new BroadcastChannel(WAIT_CHANNEL);
  } catch {
    return () => undefined;
  }
  const say = (word: string): void => {
    try { channel.postMessage(word); } catch { /* the window then stays open after the sign-in, and the person closes it */ }
  };
  channel.addEventListener("message", (event: MessageEvent) => hear(event.data, say));
  if (first !== undefined) say(first);
  return () => { channel.close(); };
}

/** While a page waits for a sign-in: answers a sign-in window that asks. */
export function answerSignInWindows(): () => void {
  return onWaitChannel((word, say) => { if (word === ASKS) say(WAITS); }, WAITS);
}

/** On the sign-in pages: `known` is called once a page of this site says it waits for a sign-in. */
export function askWhoWaits(known: () => void): () => void {
  return onWaitChannel((word) => { if (word === WAITS) known(); }, ASKS);
}
