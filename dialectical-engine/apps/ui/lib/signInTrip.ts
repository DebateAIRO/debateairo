import { ContractHttpError, type ContractClient, type Session } from "@debateai/contract";
import { contractClient } from "./contractClient.js";
import { pageIsForSigningIn } from "./pageAccount.js";
import { addressWithoutQuestion, stateWithoutQuestion } from "./questionInAddress.js";
import { safeReturnPath } from "./returnPath.js";
import { signInHasEnded } from "./signInEnded.js";
import type { SignInPurpose } from "./signInAgain.js";
import { keptOnTrip, putTripPart, tripPart } from "./v4/tabItem.js";

/*
 * THE TRIP TO GOOGLE AND BACK, for a person who signs in with Google and whose sign-in ended while they were about to send something
 * (lib/signInAgain.ts). The same tab goes to Google, so the page is left. What was pressed, the words it needs and the place of the page are put
 * aside in the one item this tab keeps (lib/v4/tabItem.ts), as a part of its own, for this one trip: other tabs and sites cannot read it, and
 * nothing of it is in an address or goes to Google, whose sign-in is begun as it always is. While the tab is away that part is all the item holds:
 * the words and boxes the V4 pages keep in it go along inside it.
 *  - It says whose it is and which page it is of. Only a sign-in finished in this tab marks it as come back; the page then takes it out of the
 *    storage before it does anything, so nothing is ever sent twice, and the server is asked once more who is signed in.
 *  - For the same account the page is put back as it was, and what was pressed goes by itself if the press is recent enough (`goesByItself`);
 *    what needs a confirmation asks for it again. For another account it is destroyed.
 *  - It is gone once the page is back with its person signed in, or with anybody else; when they cancel or sign out, here or in another tab; and half an hour after they
 *    left, when only the page's address stays, for a late way back. Back from Google with nobody signed in, it stays for that same half hour. A tab that shows Google's page can clear nothing itself: a page of this site does it as it opens, and
 *    the browser when the tab closes.
 *
 * A part of a page that has something to send, or words of its own, says so with `useSignInTrip` (lib/useSignInTrip.ts, apart because pages
 * drawn on the server read this file); without a part that can send what was pressed, the trip is not offered.
 */

/** How long after the person's press a request that waited for a sign-in still goes by itself. Later, the person presses again. */
export const GOES_BY_ITSELF_MS = 30 * 60_000;
/** How long what was put aside is kept after the page was left. */
const KEPT_FOR_MS = 30 * 60_000;
/** How long a page that came back may take to be ready for what was pressed; then the person is told to press again. */
const PUT_BACK_WITHIN_MS = 30_000;
/** The same sentence, once a page that came back too late has had a moment to put the words back under it. */
const SAID_AFTER_MS = 1_000;
/** Who is signed in could not be read: it is read again after each of these. */
const READ_AGAIN_MS: readonly number[] = [500, 1_500, 3_000, 6_000];

/** Whether a request pressed at `pressedAtMs` may still go by itself; a clock that was set back since says nothing, so then it may not. */
export function goesByItself(pressedAtMs: number, nowMs: number = Date.now()): boolean {
  return nowMs >= pressedAtMs && nowMs - pressedAtMs <= GOES_BY_ITSELF_MS;
}

/** A request that names only what it is about, and is sent right after the sign-in, before the page is loaded: the page then shows its result. */
export type SignInTripRequest = Readonly<{ call: keyof typeof REQUESTS; args: readonly (string | boolean)[] }>;
type Sender = Pick<ContractClient, "continueRun" | "writeReport" | "addToResearched" | "reopenInvestigation" | "retryPrivateCopyDig" | "setFinishedMail"
  | "writePublicReport" | "cancelPublishWait">;
const REQUESTS = {
  continueRun: (client: Sender, [run]: readonly unknown[]) => client.continueRun(String(run)),
  writeReport: (client: Sender, [run, email]: readonly unknown[]) => email === true ? client.writeReport(String(run), { emailReport: true }) : client.writeReport(String(run)),
  addToResearched: (client: Sender, [run, position, page]: readonly unknown[]) =>
    client.addToResearched(String(run), { position_ref: String(position), page_ref: String(page) }),
  reopenInvestigation: (client: Sender, [run]: readonly unknown[]) => client.reopenInvestigation(String(run)),
  retryPrivateCopyDig: (client: Sender, [debate, run]: readonly unknown[]) => client.retryPrivateCopyDig(String(debate), String(run)),
  setFinishedMail: (client: Sender, [run, on]: readonly unknown[]) => client.setFinishedMail(String(run), on === true),
  writePublicReport: (client: Sender, [debate]: readonly unknown[]) => client.writePublicReport(String(debate)),
  cancelPublishWait: (client: Sender, [run]: readonly unknown[]) => client.cancelPublishWait(String(run))
} as const;

/**
 * What a part of the page puts aside; `for`: what was pressed there, sent after the sign-in; null: only words to put back. `to`: the key of the
 * part that takes it back, where that is another one.
 */
export type SignInTripPart = Readonly<{ for: SignInPurpose | null; data: unknown; to?: string }>;
/** STAYS: something here is about to be sent that this page could not put back, so the page must not be left. */
export type Carry = () => SignInTripPart | "STAYS" | null;
type KeptPart = Readonly<{ key: string; for: SignInPurpose | null; data: unknown }>;
type Note = Readonly<{
  v: 1; account: string; path: string; leftAtMs: number; pressedAtMs: number;
  /** The page's own part of its history entry, its scroll, and what the V4 pages keep in this tab (lib/v4/tabKept.ts). */
  state: unknown; scroll: number; kept: string | null;
  parts: readonly KeptPart[]; request: SignInTripRequest | null;
  /** A sign-in with the page's own account was made in this tab. */
  back?: true;
  /** Nothing goes by itself any more: too late, or the server did not take it. */
  over?: true;
}>;

const carriers = new Map<string, Carry>();
const recordOf = (value: unknown): Readonly<Record<string, unknown>> | null =>
  (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : null);

// ── The part of the item ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const put = (note: Note | null): boolean => putTripPart(note);

/** The note without anything the person wrote or pressed: the way back to their page alone. */
const emptied = (note: Note): Note => ({ ...note, state: null, kept: null, parts: [], request: null, over: true });

/** What is put aside, as it may still be used now; anything that is not a note of this site is none. */
function noteNow(): Note | null {
  const held = recordOf(tripPart());
  if (held === null || held.v !== 1 || typeof held.account !== "string" || typeof held.path !== "string" || !isOwnPage(held.path)
    || typeof held.leftAtMs !== "number" || typeof held.pressedAtMs !== "number" || !Array.isArray(held.parts)) return null;
  const note = held as unknown as Note;
  const now = Date.now();
  return now < note.leftAtMs || now - note.leftAtMs >= KEPT_FOR_MS ? emptied(note) : note;
}

/** Pages with requests of their own that no sign-in led back to before: the person's private copy of a public debate, and its report. */
const OF_A_PUBLIC_DEBATE = /^\/public\/debate\/[0-9a-f-]{36}\/(?:private-copy|report)$/iu;
/** Whether `path` is a page of this site a sign-in may lead back to, exactly as written. */
function isOwnPage(path: string): boolean {
  return safeReturnPath(path) === path || OF_A_PUBLIC_DEBATE.test(path.split("?", 1)[0]!);
}

let expiry: ReturnType<typeof setTimeout> | undefined;
/** On every page: what is put aside loses its words in time also while the page stays open. */
export function watchSignInTrip(): void {
  if (typeof window === "undefined") return;
  clearTimeout(expiry);
  const note = noteNow();
  if (note === null || note.over === true) {
    if (note !== null) put(note);
    return;
  }
  expiry = setTimeout(watchSignInTrip, note.leftAtMs + KEPT_FOR_MS - Date.now());
}

// ── Leaving ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SignInTripAsk = Readonly<{ account: string | null; purpose: SignInPurpose; pressedAtMs: number; request: SignInTripRequest | null }>;

const pageHere = (): string => `${window.location.pathname}${window.location.search}`;

/** Something of the page that is there without a part of its own on the screen; returns the canceller. */
export function carryOnSignInTrip(key: string, carry: Carry): () => void {
  carriers.set(key, carry);
  return () => { if (carriers.get(key) === carry) carriers.delete(key); };
}

/**
 * Everything of this page that goes along; null when what was pressed could not be sent after the way back. Also null when something else of the
 * page is on its way at that moment: nobody knows whether the server took it, so it must not go a second time.
 */
function partsFor({ purpose, request }: SignInTripAsk): readonly KeptPart[] | null {
  const parts: KeptPart[] = [];
  for (const [key, carry] of carriers) {
    const part = carry();
    if (part === "STAYS") return null;
    if (part !== null) parts.push({ key: part.to ?? key, for: part.for, data: part.data });
  }
  const going = parts.filter((part) => part.for !== null);
  if (request !== null) return going.length === 0 ? parts : null;
  return going.length > 0 && going.every((part) => part.for === purpose) ? parts : null;
}

/** Whether the page can be left for Google and put back; `words`: what was pressed sends words of the person's page. */
export function signInTripFor(ask: SignInTripAsk): Readonly<{ words: boolean }> | null {
  if (typeof window === "undefined" || ask.account === null || !isOwnPage(pageHere())) return null;
  const parts = partsFor(ask);
  return parts === null ? null : { words: ask.purpose !== "CONFIRM" && parts.some((part) => part.for === ask.purpose) };
}

/** Set while the page is on its way to Google: what the V4 pages keep in this tab went along. */
let away: Readonly<{ kept: string | null }> | null = null;
/** Nothing is lost by this leaving, so the pages' own "Leave site?" does not ask. */
const unasked = (event: Event): void => { event.stopImmediatePropagation(); };
/** The browser brought the page back as it was left, dialog and all. */
const cameBack = (event: PageTransitionEvent): void => { if (event.persisted) signInTripIsOff(); };

/** Puts the page aside and leaves for `address`, Google's own; false when it could not be put aside, and then the page is not left. */
export function leaveOnSignInTrip(ask: SignInTripAsk, address: string, go: (address: string) => void = (to) => window.location.assign(to)): boolean {
  const parts = signInTripFor(ask) === null ? null : partsFor(ask);
  if (parts === null || away !== null) return false;
  // The question goes along in the page's own part: the address names the page alone, here and in the tab's history, which another person may
  // come back to.
  const path = addressWithoutQuestion(pageHere());
  const kept = keptOnTrip().takeAlong();
  away = { kept };
  if (!put({ v: 1, account: ask.account!, path, leftAtMs: Date.now(), pressedAtMs: ask.pressedAtMs, state: { v4ask: recordOf(window.history.state)?.v4ask },
    scroll: window.scrollY, kept, parts, request: ask.request })) {
    signInTripIsOff();
    return false;
  }
  if (path !== pageHere()) History.prototype.replaceState.call(window.history, stateWithoutQuestion(window.history.state), "", path);
  window.addEventListener("beforeunload", unasked, { capture: true });
  window.addEventListener("pageshow", cameBack);
  watchSignInTrip();
  go(address);
  return true;
}

/** The person cancelled, signed out, or the page is here again as it was left: nothing stays put aside. */
export function signInTripIsOff(): void {
  if (typeof window === "undefined") return;
  clearTimeout(expiry);
  put(null);
  if (away === null) return;
  const { kept } = away;
  away = null;
  window.removeEventListener("beforeunload", unasked, { capture: true });
  window.removeEventListener("pageshow", cameBack);
  keptOnTrip().stay(kept);
}

/**
 * Another tab said that the signed-in person changed. With nobody signed in after it, or somebody else, the person is gone: what waits in this
 * tab for their sign-in goes at once, as everything else the tab keeps. A page that is only leaving now has settled what goes along, and where
 * the sign-in itself is made, signInTripBack says whose it is.
 */
export async function signInTripHearsOfChange(readSession: ReadSession = () => contractClient.readSession()): Promise<void> {
  if (noteNow() === null || away !== null) return;
  const who = await whoIsIn(readSession);
  const note = noteNow();
  if (note === null || away !== null || who === "UNKNOWN") return;
  if (who === "NOBODY" || (who.account !== note.account && !pageIsForSigningIn())) signInTripIsOff();
}

// ── After the sign-in, on the page where it was made ─────────────────────────────────────────────────────────────────────

type ReadSession = () => Promise<Pick<Session, "asker_id">>;

async function whoIsIn(readSession: ReadSession): Promise<Readonly<{ account: string }> | "NOBODY" | "UNKNOWN"> {
  for (let tries = 0; ; tries += 1) {
    try {
      return { account: (await readSession()).asker_id };
    } catch (failure) {
      if (signInHasEnded(failure)) return "NOBODY";
      if (tries >= READ_AGAIN_MS.length) return "UNKNOWN";
      await new Promise((resolve) => { setTimeout(resolve, READ_AGAIN_MS[tries]); });
    }
  }
}

/** The page opens as a reload of it would, with its own part of the history entry; not through the router, which keeps an entry of its own. */
function openAgain(path: string, state: unknown): void {
  History.prototype.replaceState.call(window.history, state, "", path);
  window.location.reload();
}

/**
 * A sign-in was made in this tab. BACK: the page that was left is on its way; OTHER: with another account, so what was put aside is destroyed;
 * NONE: no page was left.
 */
export async function signInTripBack(client: Readonly<{ readSession: ReadSession }> & Partial<Sender> = contractClient, open: typeof openAgain = openAgain):
  Promise<"BACK" | "OTHER" | "NONE"> {
  if (typeof window === "undefined" || noteNow() === null) return "NONE";
  const who = await whoIsIn(() => client.readSession());
  const note = noteNow();
  if (note === null || who === "NOBODY") {
    put(null);
    return "NONE";
  }
  if (typeof who === "object" && who.account !== note.account) {
    put(null);
    keptOnTrip().comeBack(null);
    return "OTHER";
  }
  let { over } = note;
  const { request } = note;
  // Out of the storage before it is sent, so that nothing sends it a second time.
  if (!put({ ...note, request: null })) return "NONE";
  if (request !== null) {
    if (who === "UNKNOWN" || !goesByItself(note.pressedAtMs)) over = true;
    else {
      try {
        await REQUESTS[request.call](client as Sender, request.args);
      } catch (failure) {
        // Refused: nothing happened. An answer that was lost says nothing, and the page shows how it stands.
        if (failure instanceof ContractHttpError && failure.status >= 400 && failure.status < 500) over = true;
      }
    }
  }
  const { kept, state, path } = note;
  if (!put({ ...note, request: null, kept: null, state: null, back: true, ...(over === true ? { over } : {}) })) return "NONE";
  keptOnTrip().comeBack(kept);
  open(path, state);
  return "BACK";
}

// ── The page, loaded again ───────────────────────────────────────────────────────────────────────────────────────────────

const openedAt = typeof window === "undefined" ? "" : pageHere();
let arriving: Promise<boolean> | null = null;
let arrived: Note | null = null;
let waiting: readonly KeptPart[] = [];
let sayPressAgain: () => void = () => undefined;

/** Tells the person that they are signed in and that nothing was sent by itself; returns the canceller. */
export function onSignInTripUnsent(say: () => void): () => void {
  sayPressAgain = say;
  return () => { if (sayPressAgain === say) sayPressAgain = () => undefined; };
}

/** A page that was put back could not send what was pressed after all. */
export function signInTripNotSent(): void {
  sayPressAgain();
}

/** The page could not send everything in time, or the press is too old by now: from here on words are only put back, however late. */
function notSent(): void {
  if (arrived === null || (arrived.over !== true && waiting.every((part) => part.for === null))) return;
  arrived = { ...arrived, over: true };
  sayPressAgain();
}

/** Whether this page came back from the trip with its own account signed in. What was put aside leaves the storage here, whatever it is. */
export function signInTripArrives(readSession: ReadSession = () => contractClient.readSession()): Promise<boolean> {
  if (typeof window === "undefined" || pageIsForSigningIn()) return Promise.resolve(false);
  arriving ??= (async () => {
    const note = noteNow();
    // Back from Google with no sign-in made: the words stay for the same half hour, for a sign-in from this page; nothing goes by itself then.
    if (away === null && note !== null && note.back !== true && note.over !== true && await whoIsIn(readSession) === "NOBODY") {
      put({ ...note, pressedAtMs: 0 });
      return false;
    }
    if (away === null) put(null);
    if (note === null || note.back !== true || (note.path !== openedAt && note.path !== pageHere())) return false;
    const who = await whoIsIn(readSession);
    if (typeof who !== "object" || who.account !== note.account) return false;
    const over = note.over === true || !goesByItself(note.pressedAtMs);
    arrived = over ? { ...note, over } : note;
    waiting = note.parts;
    // The words are put back first, under the sentence that says to press again.
    setTimeout(notSent, over ? SAID_AFTER_MS : PUT_BACK_WITHIN_MS);
    return true;
  })();
  return arriving;
}

/** One part of the page as it was, given out once (lib/useSignInTrip.ts). `goes`: what was pressed there is still to go by itself. */
export function takeSignInTripPart(key: string): Readonly<{ data: unknown; goes: boolean; scroll: number }> | null {
  const part = waiting.find((one) => one.key === key);
  if (part === undefined || arrived === null) return null;
  waiting = waiting.filter((one) => one !== part);
  return { data: part.data, goes: part.for !== null && arrived.over !== true && goesByItself(arrived.pressedAtMs), scroll: arrived.scroll };
}

/** Test hook: the page is gone (a reload, a new page); what the tab's storage holds stays. */
export function resetSignInTrip(): void {
  clearTimeout(expiry);
  if (away !== null) window.removeEventListener("beforeunload", unasked, { capture: true });
  window.removeEventListener("pageshow", cameBack);
  away = null;
  arriving = null;
  arrived = null;
  waiting = [];
  carriers.clear();
}
