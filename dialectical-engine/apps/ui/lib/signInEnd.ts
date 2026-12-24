import type { ContractClient } from "@debateai/contract";
import { heldSessionCookie, holdsNoSession } from "./contractClient.js";
import { accountOfPage } from "./pageAccount.js";
import { onSessionForgotten } from "./sessionForgotten.js";
import { onSignInAgain, pageAccountHasPasskey } from "./signInAgain.js";
import { signInDialogIsOpen } from "./signInMoment.js";

/*
 * WHEN THE PAGE'S SIGN-IN ENDS, AND WHETHER IT HAS. A sign-in ends 30 days after it began, or after 14 days without a visit. An open page is
 * a visit, so only the first can be told beforehand: the API's list of sign-ins says when (GET /v1/auth/sessions, the one marked current).
 *
 * The reminder (components/StaySignedIn.tsx): from three days before that end, for an account that can renew it right here with a passkey.
 * Beside work in progress only in the last 24 hours. Whether to show it is decided as a page opens or is come back to, never while the person
 * is in the middle of it, and once shown nothing typed takes it away.
 *
 * "It has ended" is said only of a page whose account the server named, on a browser that holds no session any more: the site takes its
 * readable cookie away when the server refuses the session as over. The clock and the person's return only decide when to ask the server, so a
 * wrong clock, or a server that cannot be reached, never says it. Everything here is kept in this page's memory, from one full load to the next.
 */

export const REMINDS_FROM_MS = 72 * 60 * 60_000;
export const LAST_DAY_MS = 24 * 60 * 60_000;
/** Pressed late in the evening, "Later" lasts over midnight and the night. */
export const LATER_LASTS_MS = 12 * 60 * 60_000;
/** The person comes and goes between tabs: who is signed in is asked at most this often for it. */
export const LOOK_AGAIN_MS = 60_000;
/** A timer longer than this many milliseconds goes off at once in a browser. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

export type SignInReminder = Readonly<{
  endsAtMs: number;
  /** The day it ends, as the person's own clock counts days. */
  day: "TODAY" | "TOMORROW" | "LATER";
  /** The last 24 hours: it then stands beside the work too. */
  lastDay: boolean;
}>;
/** What the reminder's place says once the person was kept signed in: until when. `lastDay` is the reminder's, for the place it stood in. */
export type SignInStays = Readonly<{ staysUntilMs: number; lastDay: boolean }>;
/** Why the page's sign-in is over, as far as the page can know: its 30 days ran out, or anything else. */
export type SignInEnded = "THIRTY_DAYS" | "OTHERWISE";
export type SignInEndClient = Pick<ContractClient, "readSession" | "listSessions">;
export type KnownSignIn = Readonly<{ cookie: string; sessionId: string; endsAtMs: number }>;
type Hosting = Readonly<{ client: SignInEndClient; onSignInChange: (listener: () => void) => () => void; passkeysHere: () => boolean }>;

/** Where a person reads, asks and writes. Not the steps of an account, a payment or the team, which have their own notices. */
const REMINDS_ON = /^\/(?:$|debates(?:\/|$)|debate\/|public\/debate\/)/u;

let hosting: Hosting | null = null;
let path = "";
let known: KnownSignIn | null = null;
let reminder: SignInReminder | null = null;
/** The person was kept signed in on this page. */
let stays: SignInStays | null = null;
/** Until when "Later" keeps the reminder away. */
let putAwayUntilMs = Number.NEGATIVE_INFINITY;
let ended: SignInEnded | null = null;
/** The parts of the page that send the person's words and say so when the sign-in is over. */
let watchers = 0;
/** The parts of the page with a place of their own for the reminder, beside the work. */
let places = 0;
let lookedAtMs = Number.NEGATIVE_INFINITY;
let timer: ReturnType<typeof setTimeout> | null = null;
/** How many times the server said the sign-in goes on after this browser's clock had it ended. */
let early = 0;
const listeners = new Set<() => void>();

function changed(): void {
  for (const listener of [...listeners]) listener();
}
export function onSignInEnd(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** What stands in the reminder's place now. */
export const signInReminder = (): SignInReminder | SignInStays | null => reminder ?? stays;
export const reminderHasItsPlace = (): boolean => places > 0;
/** The sign-in this browser holds now, when the page has read when it ends. */
export const knownSignIn = (): KnownSignIn | null => (known !== null && known.cookie === heldSessionCookie() ? known : null);

/** Whether the page's own sign-in is over and nobody else has signed in: null when it is not, or when the page cannot tell. */
export function signInEnded(): SignInEnded | null {
  // When a session ends says nothing of the one after it.
  if (known !== null && heldSessionCookie() !== null && knownSignIn() === null) known = null;
  if (typeof document === "undefined" || hosting === null || accountOfPage() === null || !holdsNoSession()) ended = null;
  else ended ??= known !== null && Date.now() >= known.endsAtMs ? "THIRTY_DAYS" : "OTHERWISE";
  return ended;
}

/** When a day of the person's own calendar begins, `days` after the one `ms` is in; a day is not always 24 hours. */
const dayAfter = (ms: number, days: number): number => {
  const day = new Date(ms);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime();
};
const dayOf = (ms: number): number => dayAfter(ms, 0);

const FIELD = "textarea, input:not([type]), input[type=text], input[type=email], input[type=search], input[type=password], [contenteditable=true]";
/** The person is typing, has typed something that is still in its box, or has a dialog open. */
function inTheMiddle(): boolean {
  if (document.activeElement?.matches(FIELD) === true || document.querySelector("[aria-modal=true]") !== null) return true;
  return [...document.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("#main-content textarea, #main-content input")]
    .some((field) => field.matches(FIELD) && !field.readOnly && field.value.trim() !== "");
}

/** The reminder as it would stand now, before asking whether the person is in the middle of something. */
function due(): SignInReminder | null {
  const now = Date.now();
  // The same person's session was renewed by a security check, and its end is being read again: the reminder shown stays meanwhile.
  const held = knownSignIn() ?? (heldSessionCookie() === null ? null : reminder);
  if (hosting === null || held === null || !REMINDS_ON.test(path) || now < putAwayUntilMs) return null;
  const left = held.endsAtMs - now;
  if (left <= 0 || left > REMINDS_FROM_MS) return null;
  // Without a passkey there is nothing the button could do on this page.
  if (pageAccountHasPasskey() !== true || !hosting.passkeysHere()) return null;
  // A step before the account can be used, or a page that draws no bar.
  if (document.querySelector("[data-no-quota], [data-own-chrome]") !== null) return null;
  const day = dayOf(held.endsAtMs);
  return { endsAtMs: held.endsAtMs, day: day === dayOf(now) ? "TODAY" : day === dayAfter(now, 1) ? "TOMORROW" : "LATER", lastDay: left <= LAST_DAY_MS };
}

function decide(): void {
  const next = due();
  const show = next !== null && (reminder !== null || next.lastDay || !inTheMiddle()) ? next : null;
  // Said of the sign-in this browser still holds, and not after a reminder that came since.
  if (show !== null || knownSignIn()?.endsAtMs !== stays?.staysUntilMs) stays = null;
  if (show?.endsAtMs !== reminder?.endsAtMs || show?.day !== reminder?.day || show?.lastDay !== reminder?.lastDay) reminder = show;
  plan();
  changed();
}

/** The next moment by the clock: the end itself, or the reminder's words growing old. */
function plan(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const now = Date.now();
  const endsAtMs = known?.endsAtMs ?? reminder?.endsAtMs;
  if (hosting === null || endsAtMs === undefined || holdsNoSession() || (now >= endsAtMs && watchers === 0)) return;
  // Asked again later each time the server says the sign-in goes on after all.
  const end = now < endsAtMs ? endsAtMs : now + Math.min(LOOK_AGAIN_MS * 2 ** early, 15 * LOOK_AGAIN_MS);
  const next = reminder === null ? end : Math.min(end, dayAfter(now, 1), ...[endsAtMs - LAST_DAY_MS].filter((at) => at > now));
  timer = setTimeout(() => {
    timer = null;
    if (reminder !== null) decide();
    else plan();
    if (Date.now() >= endsAtMs) void look();
  }, Math.min(next - now + 1_000, LONGEST_TIMER_MS));
}

/** Asks the server who is signed in, for the parts that send words. An ended session is forgotten by the client itself, which is heard here. */
async function look(): Promise<void> {
  const at = hosting;
  if (at === null || watchers === 0 || accountOfPage() === null || holdsNoSession() || signInDialogIsOpen()) return;
  lookedAtMs = Date.now();
  try {
    await at.client.readSession();
    if (known !== null && Date.now() >= known.endsAtMs) early += 1;
  } catch {
    // Refused as over: heard through onSessionForgotten. Not reached: nothing is known, and nothing is said.
  }
  if (hosting === at) plan();
}

/** Reads when the sign-in this browser holds ends, once for each, and only where something would use it. The client shares two reads at once. */
export async function readSignInEnd(): Promise<void> {
  const at = hosting;
  const cookie = heldSessionCookie();
  if (at === null || cookie === null || accountOfPage() === null || knownSignIn() !== null) return;
  if (watchers === 0 && !(REMINDS_ON.test(path) && pageAccountHasPasskey() === true && at.passkeysHere())) return;
  let read: KnownSignIn | null = null;
  try {
    const current = (await at.client.listSessions()).sessions.find((session) => session.current);
    const endsAtMs = Date.parse(current?.absolute_expires_at ?? "");
    if (current !== undefined && Number.isFinite(endsAtMs)) read = { cookie, sessionId: current.session_id, endsAtMs };
  } catch {
    // Not known, or another account's session. It is read again on the next page or return.
  }
  if (heldSessionCookie() !== cookie || hosting !== at) return;
  if (read !== null) {
    known = read;
    early = 0;
    decide();
  } else if (reminder !== null) {
    // It spoke of a session this browser holds no more.
    reminder = null;
    changed();
  }
}

/** The page may stand differently now: another session is held, or none. */
function lookAnew(): void {
  if (reminder !== null || stays !== null) decide();
  else changed();
  void readSignInEnd();
}

/** The person moved to a page of the site. */
export function signInEndPageOpened(at: string): void {
  path = at;
  reminder = null;
  stays = null;
  decide();
  void readSignInEnd();
}

/** The person pressed "Keep me signed in" and was: said in the reminder's place until they go on to another page, once the new end is known. */
export function saySignInStays(lastDay: boolean): void {
  const now = knownSignIn();
  if (now === null || now.endsAtMs - Date.now() <= REMINDS_FROM_MS) return;
  stays = { staysUntilMs: now.endsAtMs, lastDay };
  changed();
}

/** "Later": not again on this page, nor on the next ones, until the person's next day, and never sooner than after LATER_LASTS_MS. */
export function putReminderAway(): void {
  putAwayUntilMs = Math.max(dayAfter(Date.now(), 1), Date.now() + LATER_LASTS_MS);
  decide();
}

/** A part of the page that sends the person's words is there: from then on the page notices a sign-in that is over. Returns the release. */
export function watchSignInEnd(): () => void {
  watchers += 1;
  plan();
  void readSignInEnd();
  let watching = true;
  return () => {
    if (!watching) return;
    watching = false;
    watchers -= 1;
  };
}

/** A part of the page keeps a place for the reminder beside the work, for the last day. Returns the release. */
export function keepReminderPlace(): () => void {
  places += 1;
  changed();
  let kept = true;
  return () => {
    if (!kept) return;
    kept = false;
    places -= 1;
    changed();
  };
}

/** The part of every page that draws the reminder is there. */
export function hostSignInEnd(using: Hosting): () => void {
  hosting = using;
  const onBack = (): void => {
    if (document.visibilityState !== "visible") return;
    // The reminder is weighed again as the person comes back, before anything is typed; a session made in another tab is read.
    decide();
    void readSignInEnd();
    if (Date.now() - lookedAtMs >= LOOK_AGAIN_MS) void look();
  };
  const stops = [onSessionForgotten(lookAnew), using.onSignInChange(lookAnew), onSignInAgain(lookAnew)];
  window.addEventListener("focus", onBack);
  document.addEventListener("visibilitychange", onBack);
  return () => {
    for (const stop of stops) stop();
    window.removeEventListener("focus", onBack);
    document.removeEventListener("visibilitychange", onBack);
    if (hosting !== using) return;
    hosting = null;
    known = null;
    reminder = null;
    stays = null;
    putAwayUntilMs = Number.NEGATIVE_INFINITY;
    ended = null;
    early = 0;
    lookedAtMs = Number.NEGATIVE_INFINITY;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
}
