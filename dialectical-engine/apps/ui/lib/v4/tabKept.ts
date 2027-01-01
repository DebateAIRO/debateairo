import { useSyncExternalStore } from "react";
import { ContractHttpError } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { loadPageForAnotherPerson } from "../loadPageAnew.js";
import { onceSignInDialogIsOver, signInDialogIsOpen } from "../signInMoment.js";
import { keptOnTripIs, keptPart, putKeptPart, TAB_KEPT_ITEM } from "./tabItem.js";

/*
 * WHAT THIS BROWSER TAB KEEPS OF A PERSON'S WORK, so that a reload loses nothing: the words of their question (step 1 and step 2, named by
 * the tab's history entries, askHistory.ts) and what they see and write in a dig's box before they start it (digKept.ts). It is one item of
 * the tab's own storage, the only one the V4 pages have: other tabs and sites cannot read it, and it goes when the tab closes.
 *  - It is the person's: the item says whose it is, and nothing of it is shown before the server has said who is signed in. For anyone
 *    else, or nobody, it is emptied. While the server cannot say, the item stays as it is and what the page adds stays in memory; the two
 *    are put together once it can.
 *  - A sign-out empties it, here and in every tab that hears of it, whatever page that tab shows; nothing is kept again until the same person
 *    is signed in once more, or the page is loaded anew. No older place of the tab still holds any of it, because the history entries carry
 *    only a key.
 *  - The page is told whenever the person it was for is gone (onTabForgotten), however often that happens in one open tab, and also when the
 *    browser brings a page back as it was left. What still stands on an open screen stays there while nobody is signed in after a sign-out in
 *    another tab, so that the person can go on (screenStays); in every other case the page lets go of it too.
 *  - While the dialog that asks for an ended sign-in is open, that dialog has the page (lib/signInMoment.ts): the item stays out of the tab, and
 *    whether the person is gone is decided once the dialog is over.
 *  - A person who leaves for Google to sign in again has one more part in the same item: what they were about to send, with what
 *    this file keeps inside it (lib/signInTrip.ts). That part has rules of its own for when it goes, and nothing here touches it (tabItem.ts).
 */

export { TAB_KEPT_ITEM };
/** The questions' words kept at once, the newest. */
const WORDS_MAX = 20;
/** Whether anyone is signed in could not be read (the network, a server starting): it is read again after each of these; the last repeats. */
const READ_AGAIN_MS: readonly number[] = [1_000, 3_000, 5_000, 10_000, 20_000, 30_000];
/** A page does not wait longer than this for the answer, slow or failed: it goes on, and what the tab keeps joins it when the answer comes. */
const PAGE_WAITS_MS = 4_000;
/** Reads before a page stops asking; the next thing it keeps asks again. */
const PAGE_READS = READ_AGAIN_MS.length + 1;
/** Reads after a change of session was heard, before what is held is let go. */
const CHANGE_READS = 3;

type Json = Readonly<Record<string, unknown>>;
type Words = Readonly<Record<string, string>>;

/** Whose this page is, as the server last said; also after a sign-out, when nothing is written any more. */
let owner: string | null = null;
let words: Words = {};
let boxes: Json | null = null;
/** A sign-out was heard: nothing more is written until the same person is back, or the page is loaded anew. */
let closed = false;
/** Whose the page was when it was closed; null: that was never known. */
let last: string | null = null;
/** A change of session was heard and who is signed in is being read: nothing is written meanwhile. */
let paused = false;
let known = false;
/** What the item held is in this page's memory, which is from then on the newer of the two. */
let joined = false;
/** The server said no one is signed in: nothing is written. */
let nobody = false;
let opening: Promise<void> | null = null;
/** One more on every change of session heard, so that an answer read before it decides nothing. */
let life = 0;
/** The item's text while a change of session is looked into and the item itself is out of the tab. */
let aside: string | null = null;
/** After a sign-out, the server could not say who is there now: the next one no longer there may have used this page. */
let unsure = false;
/** The page is being loaded anew because its person is gone: nothing asks them whether to leave. */
let afresh = false;
/** The browser brought this page back, and it is not yet known whose it may be now. */
let broughtBack = false;
/** The tab leaves for a sign-in (lib/signInTrip.ts): what the item holds is settled, and this page writes nothing more into it. */
let leaves = false;

/**
 * Whose page this was (null: never known), who is signed in now (null: nobody), and how it came about: a sign-out on this page, one heard of
 * from elsewhere while the page was open, or a page the browser brought back as it was left, for whoever pressed Back.
 */
export type TabForgotten = Readonly<{ whose: string | null; next: string | null; how: "HERE" | "ELSEWHERE" | "BACK" }>;
/** Told when the server has said whose what the tab keeps is (useTabRead). */
const tabRead = new Set<() => void>();
const forgotten = new Set<(gone: TabForgotten) => void>();
/** How the boxes the tab kept join those already in this page's memory (digKept.ts); null: no page has any. */
let joinBoxes: ((part: Json, newer: boolean) => Json | null) | null = null;
let forgetBoxes: (() => void) | null = null;
let takeBoxesAgain: (() => void) | null = null;

const recordOf = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
const stored = keptPart;
function put(text: string | null): void {
  if (!leaves) putKeptPart(text);
}
function heldIn(text: string | null): Readonly<{ owner: string; words: Words; boxes: Json | null }> | null {
  try {
    const held = text === null ? null : recordOf(JSON.parse(text));
    if (held === null || held.v !== 1 || typeof held.owner !== "string") return null;
    return { owner: held.owner, boxes: recordOf(held.boxes),
      words: Object.fromEntries(Object.entries(recordOf(held.words) ?? {}).filter((one): one is [string, string] => typeof one[1] === "string")) };
  } catch {
    return null;
  }
}

const textOf = (whose: string): string | null =>
  (Object.keys(words).length === 0 && boxes === null ? null : JSON.stringify({ v: 1, owner: whose, words, ...(boxes === null ? {} : { boxes }) }));
function write(): void {
  if (closed || paused || owner === null) return;
  put(textOf(owner));
}
function writeOnceKnown(): void {
  if (owner !== null || closed || nobody) write();
  // Not read yet, or it could not be read before: `open` writes what is held once it knows.
  else void readOwner();
}

/** The signed-in person's id; NOBODY: the server says no one is; UNKNOWN: it could not be read. */
async function whoIsSignedIn(): Promise<Readonly<{ id: string }> | "NOBODY" | "UNKNOWN"> {
  try {
    const { asker_id: id } = await contractClient.readSession();
    return typeof id === "string" ? { id } : "UNKNOWN";
  } catch (error) {
    return error instanceof ContractHttpError && error.status === 401 ? "NOBODY" : "UNKNOWN";
  }
}

/** The same, read again while it could not be read, at most `reads` times or until another change is heard. */
async function askWho(mine: number, reads: number): ReturnType<typeof whoIsSignedIn> {
  for (let failed = 1; ; failed += 1) {
    const who = await whoIsSignedIn();
    if (who !== "UNKNOWN" || mine !== life) return who;
    if (failed >= reads) return who;
    await new Promise((resolve) => { setTimeout(resolve, READ_AGAIN_MS[Math.min(failed, READ_AGAIN_MS.length) - 1]); });
    if (mine !== life) return "UNKNOWN";
  }
}

/**
 * What the item held, put together with what this page has added since: nothing of either is lost. Once this page has had the item in its
 * memory, that is the newer of the two, and only what a later page of the tab added is taken.
 */
function takeBack(held: NonNullable<ReturnType<typeof heldIn>>): void {
  words = Object.fromEntries(Object.entries({ ...held.words, ...words }).slice(-WORDS_MAX));
  if (held.boxes !== null) boxes = joinBoxes === null ? boxes ?? held.boxes : joinBoxes(held.boxes, joined);
  joined = true;
}

async function open(): Promise<void> {
  const mine = life;
  const who = await askWho(mine, PAGE_READS);
  // Told meanwhile by the page's own read (tabIsOf), or no longer the question.
  if (mine !== life || closed || owner !== null || who === "UNKNOWN") return;
  belongsTo(who);
}

/** What the tab keeps, now that the server has said who is signed in. */
function belongsTo(who: Readonly<{ id: string }> | "NOBODY"): void {
  const held = heldIn(stored());
  if (who === "NOBODY" || (held !== null && held.owner !== who.id)) put(null);
  if (who === "NOBODY") nobody = true;
  else {
    nobody = false;
    owner = who.id;
    if (held?.owner === who.id) takeBack(held);
    joined = true;
    write();
  }
  for (const listener of [...tabRead]) listener();
}

function readOwner(): Promise<void> {
  const mine = life;
  opening ??= new Promise((resolve) => {
    const goOn = (): void => {
      if (mine === life) known = true;
      resolve();
    };
    const waited = setTimeout(goOn, PAGE_WAITS_MS);
    void open().finally(() => {
      clearTimeout(waited);
      if (mine === life) opening = null;
      goOn();
    });
  });
  return opening;
}

/**
 * After a sign-out somebody is signed in: for the same person the tab keeps things again. For anyone else it stays closed, and the page is told,
 * once: what the last person typed may still stand on the open screen, and the page's own read may never have said whose it was.
 */
function closedPageIsOf(id: string): void {
  const told = owner === id;
  owner = id;
  if (id !== last) {
    if (last !== null && !told) for (const listener of [...forgotten]) listener({ whose: last, next: id, how: "ELSEWHERE" });
    return;
  }
  closed = false;
  joined = true;
  takeBoxesAgain?.();
}

/** A page's own read of the session said who is signed in: whose page this is, with no read of its own. */
export function tabIsOf(session: Readonly<{ asker_id?: unknown }> | null | undefined): void {
  const id = session?.asker_id;
  if (typeof window === "undefined" || typeof id !== "string" || owner !== null || paused) return;
  known = true;
  if (closed) closedPageIsOf(id);
  else belongsTo({ id });
}

/** The same for a page part that reads the session: taken before its read, so that an answer older than a change of session says nothing. */
export function tabIsOfRead(): (session: Parameters<typeof tabIsOf>[0]) => void {
  const mine = life;
  return (session) => { if (mine === life) tabIsOf(session); };
}

/** Whether the tab's item is there at all: with none, a page has nothing to wait for. */
export function tabKeepsAnything(): boolean {
  return stored() !== null;
}

/**
 * Whether nothing that the tab keeps is still unread: it is until the server has said whose it is, also for a page that has gone on without it
 * (PAGE_WAITS_MS).
 */
export function useTabRead(): boolean {
  return useSyncExternalStore(
    (listener) => { tabRead.add(listener); return () => { tabRead.delete(listener); }; },
    () => joined || nobody || closed || !tabKeepsAnything(),
    () => true
  );
}

/**
 * Resolves once this tab knows whose what it keeps is, and has it back, or once the page has waited long enough for that; null: nothing to
 * wait for. Nothing of it is there to read before.
 */
export function tabKeptReady(): Promise<void> | null {
  return known || typeof window === "undefined" ? null : readOwner();
}

/** The words of a question, kept under a key; the same words have one key. */
export function keepWordsInTab(line: string): string {
  const before = Object.entries(words).find(([, one]) => one === line)?.[0];
  const key = before ?? crypto.randomUUID();
  const { [key]: _moved, ...others } = words;
  words = Object.fromEntries([...Object.entries(others), [key, line] as const].slice(-WORDS_MAX));
  writeOnceKnown();
  return key;
}
export function wordsKeptInTab(key: string): string | null {
  return words[key] ?? null;
}

/** What digKept.ts keeps, whole; null: nothing. */
export function keepBoxesInTab(part: Json | null): void {
  boxes = part;
  writeOnceKnown();
}
export function boxesKeptInTab(): Json | null {
  return boxes;
}

/** `next`: who is signed in now, whose page this is from here on. */
function forget(next: string | null, whose: string | null, how: TabForgotten["how"]): void {
  life += 1;
  closed = true;
  last = whose;
  broughtBack = false;
  paused = false;
  known = true;
  nobody = false;
  opening = null;
  owner = next;
  aside = null;
  words = {};
  boxes = null;
  put(null);
  forgetBoxes?.();
  for (const listener of [...forgotten]) listener({ whose, next, how });
}

/** The person signed out on this page. In the sign-in dialog it is another account that signs out, never the page's own person. */
export function tabSignedOut(): void {
  if (typeof window !== "undefined" && !signInDialogIsOpen()) forget(null, owner ?? last, "HERE");
}

/** Who is signed in is read anew: the same person keeps everything; anyone else, or nobody, finds nothing of theirs. */
function lookAnew(reads: number): void {
  const before = owner ?? heldIn(aside)?.owner ?? null;
  life += 1;
  const mine = life;
  opening = null;
  known = closed;
  nobody = false;
  // Nothing kept, and no page on screen that is anyone's: nothing to decide.
  if (before === null && forgotten.size === 0) return;
  known = false;
  owner = before;
  paused = true;
  void askWho(mine, reads).then((who) => {
    if (mine !== life) return;
    if (signInDialogIsOpen()) {
      onceSignInDialogIsOver(() => { if (mine === life) lookAnew(reads); });
      return;
    }
    const id = typeof who === "string" ? null : who.id;
    const how = broughtBack ? "BACK" : "ELSEWHERE";
    broughtBack = false;
    if (closed && before === null && who === "NOBODY" && !unsure) {
      // Emptied before, and no one has been here since.
      paused = false;
      known = true;
      return;
    }
    unsure = who === "UNKNOWN";
    if (id === null || (before !== null && id !== before)) {
      forget(id, before ?? last, how);
      return;
    }
    const held = heldIn(aside ?? stored());
    aside = null;
    paused = false;
    known = true;
    if (closed) {
      closedPageIsOf(id);
      return;
    }
    owner = id;
    if (held?.owner === id) takeBack(held);
    joined = true;
    write();
  });
}

/**
 * Another tab, or this one, says that the signed-in person changed, which a sign-out does and also a sign-in or a new sign-in method. The
 * item is taken out at once, and put back only when the server says the same person is still signed in.
 */
export function tabSessionChanged(): void {
  if (typeof window === "undefined") return;
  if (!closed) {
    aside = stored() ?? aside;
    put(null);
  }
  lookAnew(CHANGE_READS);
}

// This tab leaves for a sign-in and comes back (lib/signInTrip.ts).
keptOnTripIs({
  takeAlong: () => {
    const text = closed ? null : owner !== null && joined ? textOf(owner) : aside ?? stored();
    put(null);
    leaves = true;
    return text;
  },
  stay: (text) => {
    leaves = false;
    if (closed) return;
    if (paused) aside ??= text;
    else if (joined) write();
    else put(text);
  },
  comeBack: (text) => {
    leaves = false;
    aside = null;
    put(text);
    leaves = text !== null;
  }
});

/**
 * The browser brought this page back as it was left (`fromHistory`), or woke it where it stood: it may have missed a sign-out, so nothing is
 * written before the server has said who is signed in, however long that takes. A page that was no one's has nothing to let go.
 */
export function tabWoke(fromHistory: boolean): void {
  if (typeof window === "undefined" || owner === null) return;
  broughtBack ||= fromHistory;
  lookAnew(Number.POSITIVE_INFINITY);
}

/**
 * They signed out in another tab and nobody has signed in since: what they typed stays on the open screen, for them to go on with. The page
 * must know that it was theirs, or it could not tell the next person from them.
 */
export function screenStays({ whose, next, how }: TabForgotten): boolean {
  return how === "ELSEWHERE" && whose !== null && next === null;
}

/**
 * The page is loaded anew because its person is gone: the surest way for a page to let go of everything it shows. For another person the
 * tab's places are emptied first.
 */
export function startPageAfresh({ next }: Pick<TabForgotten, "next">): void {
  afresh = true;
  if (next === null) window.location.reload();
  else void loadPageForAnotherPerson();
}
/** Whether the page is on its way to that: a question about leaving would keep it, and what it shows, on screen. */
export function pageStartsAfresh(): boolean {
  return afresh;
}

/**
 * digKept.ts says how the boxes the tab kept join the ones in this page's memory, and answers what the item holds from then on. `newer`: this
 * page has had them before, so its own are the newer. `forgetThem`: the person is gone, and so are the boxes in memory. `takeAgain`: the same
 * person is back, and boxes are kept again.
 */
export function joinBoxesWith(join: (part: Json, newer: boolean) => Json | null, forgetThem: () => void, takeAgain: () => void): void {
  joinBoxes = join;
  forgetBoxes = forgetThem;
  takeBoxesAgain = takeAgain;
}

/** For a page that shows what is a person's: told when that person is gone, so that it lets go of it too. */
export function onTabForgotten(listener: (gone: TabForgotten) => void): () => void {
  forgotten.add(listener);
  return () => { forgotten.delete(listener); };
}

/** Test hook: the page is gone (a reload, a new page); what the tab's storage holds stays. */
export function resetTabKept(): void {
  life += 1;
  owner = null;
  words = {};
  boxes = null;
  closed = false;
  last = null;
  broughtBack = false;
  paused = false;
  known = false;
  nobody = false;
  opening = null;
  aside = null;
  joined = false;
  unsure = false;
  afresh = false;
  leaves = false;
}
