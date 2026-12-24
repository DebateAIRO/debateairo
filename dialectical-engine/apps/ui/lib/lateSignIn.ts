import type { AuthenticationResponse } from "@debateai/contract";
import { onConversationReset, scheduleRecheck } from "@/components/support/sessionChange";
import { API_BASE, contractClient, forgetEndedSession, heldSessionCookie } from "./contractClient";
import { finishSessionCleanup } from "./endSession";

/*
 * A sign-in whose answer comes after the person closed the dialog is ended at once: they said no, and may have left a computer others use. A
 * request on its way cannot be called back, so the site signs out again, and nobody is told that anybody was signed in.
 *
 * Every request here carries the code of the sign-in it means, not whatever the browser holds by then, and the server takes it only for that
 * one: a sign-in somebody makes in the same moment is not ended in its place. One case is left: the answer was lost, so the code is only what the
 * browser holds, and this tab did not hear that the person signed in from another one (a phone's sleeping tab). That sign-in is then ended, and
 * they sign in once more: the safer mistake on a computer others use.
 */
export type LateSignIn = Readonly<{
  /** The readable cookie's value the server made with it. */
  code: string;
  /** Null when its answer was lost. */
  session: AuthenticationResponse["session"] | null;
  /** "Remember this device" was ticked for it. */
  remembered: boolean;
}>;

/** The page says that somebody is signed in: whether the person still has that before them, and how to take it away. */
export type SaidItStands = Readonly<{ open: () => boolean; close: () => void }>;

const ANSWERS_WITHIN_MS = 5_000;
const MOST_TRIES = 8;
/** How often the device is asked to be forgotten before the sign-out goes without it. */
const FORGETS_WITHIN_TRIES = 3;

async function send(path: string, method: "POST" | "DELETE", code: string): Promise<Response> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ANSWERS_WITHIN_MS);
  try {
    return await fetch(`${API_BASE}${path}`, { method, headers: { "x-csrf-token": code }, cache: "no-store", credentials: "same-origin", signal: stop.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The API forgets every remembered device of the account or none, so the others the person ticked ask for the second step once more. A device
 * that skips that step is not left behind by a sign-in they cancelled.
 */
async function forgetDevice(code: string): Promise<boolean> {
  return (await send("/v1/auth/remembered-devices", "DELETE", code)).ok;
}

/** ENDED; NOT_HELD: the browser has another session by now, or none, and is left as it is; STANDS: not ended yet. */
async function tryToEnd(late: LateSignIn, device: { left: boolean }, tries: number): Promise<"ENDED" | "NOT_HELD" | "STANDS"> {
  try {
    const held = heldSessionCookie();
    if (held === null) return tries === 0 ? "NOT_HELD" : "ENDED";
    if (held !== late.code) {
      // Of the same account, that session may end this one by its number.
      if (late.session !== null) await send(`/v1/auth/sessions/${encodeURIComponent(late.session.session_id)}`, "DELETE", held);
      return "NOT_HELD";
    }
    if (device.left) {
      device.left = !await forgetDevice(late.code).catch(() => false);
      if (device.left && tries + 1 < FORGETS_WITHIN_TRIES) return "STANDS";
    }
    const answer = await send("/v1/auth/logout", "POST", late.code);
    await forgetEndedSession("/v1/auth/logout", answer, late.code);
    return answer.ok || answer.status === 409 || heldSessionCookie() === null ? "ENDED" : "STANDS";
  } catch {
    // The answer was lost; the server took the cookie away as it signed out.
    return heldSessionCookie() === null ? "ENDED" : "STANDS";
  }
}

/**
 * Ends it. While that does not succeed somebody is signed in, and `sayItStands` tells the page and the other tabs so, once; it is tried again
 * for as long as nobody has answered what the page then says. Never rejects.
 */
export async function endLateSignIn(late: LateSignIn, sayItStands: () => SaidItStands | null): Promise<void> {
  const device = { left: late.remembered };
  let said: SaidItStands | null = null;
  for (let tries = 0; tries < MOST_TRIES; tries += 1) {
    const how = await tryToEnd(late, device, tries);
    if (how !== "STANDS") {
      if (how === "ENDED") finishSessionCleanup(null);
      said?.close();
      return;
    }
    if (tries === 0) said = sayItStands();
    if (said === null) return;
    await new Promise<void>((resolve) => { scheduleRecheck(resolve, tries); });
    // They read it and went on: what they do now is done signed in, and signing out is theirs to press.
    if (!said.open()) return;
  }
}

/** Hears whether somebody signs in on this browser while a sign-in is on its way: who that is by the server's word, asked while they are. */
export function hearSignIns(): Readonly<{ stop: () => void; heard: (cookie: string) => boolean; account: () => Promise<string | null> }> {
  const before = heldSessionCookie();
  let heard: Readonly<{ cookie: string; account: Promise<string | null> }> | null = null;
  const stop = onConversationReset((reason) => {
    const cookie = heldSessionCookie();
    if (reason !== "session-change" || cookie === null || cookie === before || cookie === heard?.cookie) return;
    heard = { cookie, account: contractClient.readSession().then(({ asker_id: account }) => account, () => null) };
  });
  return { stop, heard: (cookie) => heard?.cookie === cookie, account: () => heard?.account ?? Promise.resolve(null) };
}

/**
 * The same person signed in on this browser after closing the dialog, and before the answer came. The browser holds one session, by now the late
 * one: ending it would sign them out of what they chose. It stays, without the device it would have remembered.
 */
export async function keepLateSignIn(late: LateSignIn): Promise<void> {
  if (late.remembered) await forgetDevice(late.code).catch(() => false);
}
