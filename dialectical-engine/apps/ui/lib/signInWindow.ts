import { ContractHttpError, type Session } from "@debateai/contract";
import { holdsNoSession } from "./contractClient.js";
import { signInHrefHere } from "./signInWayBack.js";

/*
 * The small sign-in window: the site's own sign-in page, opened beside a page whose sign-in ended, so that page is never left and
 * nothing on it is lost. The window is a window of its own (a tab on a phone), never a frame: the site's pages refuse every frame, and
 * so does Google. Only an address and a few fixed words pass between the page and the window, and no password or code is ever read here.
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

/**
 * Who is signed in on this browser, as the server says it: the account the page belongs to, another one, nobody, somebody (the page's own
 * account is not known), or not known.
 */
export type WhoIsSignedIn = "SAME" | "OTHER" | "NOBODY" | "SOMEBODY" | "UNKNOWN";

/**
 * Compares the account the server names for the session with `pageAccount`, the one it named when the page was opened. Never decided by a
 * read of the debate itself: that is also refused to its own person once the debate is gone.
 */
export async function whoIsSignedIn(readSession: () => Promise<Pick<Session, "asker_id">>, pageAccount: string | null): Promise<WhoIsSignedIn> {
  if (holdsNoSession()) return "NOBODY";
  try {
    const { asker_id: account } = await readSession();
    if (pageAccount === null) return "SOMEBODY";
    return account === pageAccount ? "SAME" : "OTHER";
  } catch (failure) {
    return signInHasEnded(failure) ? "NOBODY" : "UNKNOWN";
  }
}

/** How long after the person's press a request that waited for a sign-in still goes by itself. Later, the person presses again. */
export const GOES_BY_ITSELF_MS = 30 * 60_000;

/** Whether a request pressed at `pressedAtMs` may still go by itself; a clock that was set back since says nothing, so then it may not. */
export function goesByItself(pressedAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs >= pressedAtMs && nowMs - pressedAtMs <= GOES_BY_ITSELF_MS;
}

export const SIGN_IN_WINDOW_NAME = "debateai-sign-in";
const SIGN_IN_WINDOW_LOOK = "popup,width=480,height=760";

/** Opens the sign-in page in the small window; null when the browser did not allow it. */
export function openSignInWindow(): Window | null {
  // Not `noopener`: with it the browser answers null for an opened window too, so a refused one could not be told (the press then follows a
  // link instead) and the window could not be closed from here. Only this site's own pages keep that tie; any other page cuts it (COOP).
  return window.open(signInHrefHere(), SIGN_IN_WINDOW_NAME, SIGN_IN_WINDOW_LOOK);
}

/** Closes a small window that is still on the sign-in page. One that went on to anything else (a new account being made) stays open. */
export function closeSignInWindow(opened: Window | null): void {
  try {
    if (opened !== null && !opened.closed && opened.location.pathname === "/login") opened.close();
  } catch {
    // The window is at another site's page, which this page may not look at: it stays.
  }
}

/**
 * Whether this page is in the small window. The name is given by the browser to the window this site opened, and no address can give it: a tab
 * from a link has none, another site's name for a window ends as this site's page loads in it, and a window that went to Google and back has
 * lost it too. That last one is therefore never closed by itself, as nothing tells it from a tab the person opened.
 */
export function isSignInWindow(): boolean {
  return typeof window !== "undefined" && window.name === SIGN_IN_WINDOW_NAME;
}

/*
 * What the small window and the page that opened it say to each other, over a channel only this site's own pages in this browser can use. The
 * words carry nothing else and are kept nowhere. None of them is trusted: the page sends nothing on a word, it asks the server who is signed in.
 */
const WAIT_CHANNEL = "debateai.sign-in-window";
/** The window: does a page wait for this sign-in? */
const ASKS = "who-waits";
/** The page: yes. */
const WAITS = "page-waits";
/** The window: signed in, and closing before the sign-in page could show what comes after a sign-in. */
const CLOSES = "window-closes";
/** The page: its own account is signed in, by the server's word, so it goes on. */
const GOES_ON = "page-goes-on";
/** The page: another account is signed in, or it cannot tell, so it does not. */
const STAYS = "page-stays";

type WaitChannel = Readonly<{ say: (word: string) => void; stop: () => void }>;

function openWaitChannel(hear: (word: unknown, say: (word: string) => void) => void): WaitChannel {
  let channel: BroadcastChannel;
  try {
    if (typeof BroadcastChannel === "undefined") return { say: () => undefined, stop: () => undefined };
    channel = new BroadcastChannel(WAIT_CHANNEL);
  } catch {
    return { say: () => undefined, stop: () => undefined };
  }
  const say = (word: string): void => {
    try { channel.postMessage(word); } catch { /* the window then stays open after the sign-in, and the person closes it */ }
  };
  channel.addEventListener("message", (event: MessageEvent) => hear(event.data, say));
  return { say, stop: () => { channel.close(); } };
}

/**
 * On a page that asks for a sign-in: answers a sign-in window that asks while `waits` says so; `closed` is called when one closes signed in.
 * `decided` tells the window whether the server named the page's own account (`goesOn`). Said only while `waits` says so.
 */
export function answerSignInWindows(waits: () => boolean, closed: () => void): Readonly<{ decided: (goesOn: boolean) => void; stop: () => void }> {
  const channel = openWaitChannel((word, say) => {
    if (word === ASKS && waits()) say(WAITS);
    else if (word === CLOSES) closed();
  });
  return { decided: (goesOn) => { if (waits()) channel.say(goesOn ? GOES_ON : STAYS); }, stop: channel.stop };
}

/** In the small window: asks whether a page waits; `known` is called once one says so. `closing` tells that page the window closes. */
export function askWhoWaits(known: () => void): Readonly<{ closing: () => void; stop: () => void }> {
  const channel = openWaitChannel((word) => { if (word === WAITS) known(); });
  channel.say(ASKS);
  return { closing: () => channel.say(CLOSES), stop: channel.stop };
}

/** How long a page that waits has to say whether it goes on: one read of who is signed in. */
const PAGE_DECIDES_MS = 4_000;

export type PageBehind = Readonly<{
  /** The person is signed in here: from now on the page's word counts. Before the sign-in is announced to the other tabs. */
  signedIn: () => void;
  /**
   * Calls `then` with whether a page of the signed-in account went on. At once with `false` when no page waits or the sign-in was another
   * account's; false too when a page that waits says nothing in time. Returns true when it has to wait for that.
   */
  wentOn: (then: (yes: boolean) => void) => boolean;
  stop: () => void;
}>;

/**
 * Where Google's sign-in comes back to: a window that went to Google cannot be told from an ordinary tab, so nothing is closed, but a page
 * that waits says so. Only that page decides whose sign-in it was, by the server's word, so nobody is sent back to another account's page.
 */
export function watchPageBehind(): PageBehind {
  let waits = false;
  let here = false;
  let decided: boolean | null = null;
  let tell: (() => void) | null = null;
  const channel = openWaitChannel((word) => {
    if (word === WAITS) waits = true;
    else if (here && word === GOES_ON) decided = true;
    else if (here && word === STAYS) decided ??= false;
    else return;
    if (decided !== null) tell?.();
  });
  channel.say(ASKS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    signedIn: () => { here = true; },
    wentOn: (then) => {
      if (decided !== null || !waits || !here) {
        then(decided === true);
        return false;
      }
      tell = () => {
        tell = null;
        clearTimeout(timer);
        then(decided === true);
      };
      timer = setTimeout(() => tell?.(), PAGE_DECIDES_MS);
      return true;
    },
    stop: () => {
      tell = null;
      clearTimeout(timer);
      channel.stop();
    }
  };
}
