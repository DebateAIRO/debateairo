import { heldSessionCookie } from "@/lib/contractClient";
import type { PrivateCopyDebateRead, PrivateCopyRead } from "@/lib/v4/privateCopy";

/*
 * What this tab last read of the signed-in person's private copy of a public debate, kept for the way back to a page already seen
 * (flicker check, 1 Jan 2027). Coming Back to the copy, the page had nothing to draw until its reads answered again, so the browser put
 * the person at the top of an empty page; and on the public debate the line to the copy came late each time and pushed the map down.
 *
 * It is the person's alone:
 *  - In the tab's memory only: nothing is written to the browser's storage, and a reload starts from nothing. Never kept on the server,
 *    where one memory would serve everybody: only a browser keeps anything here.
 *  - Kept with the session the read was SENT with (the readable cookie the API sets beside the session's own, lib/contractClient.ts), and
 *    given back only while this browser still holds that same session: signed out, or signed in as somebody else, it is forgotten.
 *  - Given back is not shown: a session can have ended on the server with its cookie still here, so the pages keep only the room of what is
 *    kept, and show it once the server has said that the person is signed in (as lib/v4/tabKept.ts does with the rest the tab keeps).
 */

type ReadCopy = Extract<PrivateCopyRead, { kind: "READ" }>;

/** The copy as it was last drawn: the person's page of it, and the copy read as a debate (null where the page shows none). */
export type CopyKept = Readonly<{ page: ReadCopy; debate: PrivateCopyDebateRead | null }>;

/** The session this browser holds as a read is sent: what that read answers is kept for it and for no other. */
export type CopySession = string | null;

type Held<T> = Readonly<{ session: string; publicRef: string; what: T }>;

let copy: Held<CopyKept> | null = null;
let line: Held<boolean> | null = null;
/** How tall the open copy stood when it was left: a number only, for the room of the page that is not shown yet. */
let tall: Held<number> | null = null;

/** The session this browser holds, or null on the server and for a browser with none: then nothing is kept and nothing given back. */
export function sessionNow(): CopySession {
  return typeof window === "undefined" ? null : heldSessionCookie();
}

function given<T>(held: Held<T> | null, publicRef: string): T | null {
  const session = sessionNow();
  return held !== null && session !== null && held.session === session && held.publicRef === publicRef ? held.what : null;
}

/** What a read answered, for the session it was sent with; nothing once this browser holds another one, whose person it may not be. */
function held<T>(publicRef: string, what: T, session: CopySession): Held<T> | null {
  return session === null || session !== sessionNow() ? null : { session, publicRef, what };
}

/** The copy's page has drawn this read, sent while the browser held `session`. */
export function keepCopyRead(publicRef: string, what: CopyKept, session: CopySession): void {
  copy = held(publicRef, what, session);
  keepHasCopy(publicRef, true, session);
}

/** Nothing of the copy stays: it was deleted, there is none, or the session ended. */
export function forgetCopyRead(): void {
  copy = null;
  tall = null;
}

/** The copy as this tab last drew it, for the session it was read with, or null. Not to be shown before the server has said who is signed in. */
export function keptCopyRead(publicRef: string): CopyKept | null {
  const kept = given(copy, publicRef);
  if (kept === null) forgetCopyRead();
  return kept;
}

/** The open copy is left, this tall. */
export function keepCopyHeight(publicRef: string, height: number): void {
  tall = height > 0 && given(copy, publicRef) !== null ? held(publicRef, height, sessionNow()) : null;
}

export function keptCopyHeight(publicRef: string): number | null {
  return given(tall, publicRef);
}

/** Whether the person keeps a private copy of this debate, as their own read answered, sent while the browser held `session`. */
export function keepHasCopy(publicRef: string, has: boolean, session: CopySession): void {
  line = held(publicRef, has, session);
}

/** That answer, for the session it was read with; null when this tab has none. */
export function keptHasCopy(publicRef: string): boolean | null {
  return given(line, publicRef);
}

/*
 * The server's page may say that the reader has a copy (../page.tsx). The router keeps that page for the way Back, also past a sign-out or
 * another person's sign-in in the same tab, so its word counts for the one drawing it was made for and never again.
 */
const wordsUsed = new WeakSet<object>();
/** `page`: an object that came with the server's page, the same one each time the router draws that page again. */
export function serverWordUsed(page: object): boolean { return wordsUsed.has(page); }
export function markServerWordUsed(page: object): void { wordsUsed.add(page); }
