import { ContractHttpError } from "@debateai/contract";
import { contractClient } from "../contractClient.js";

/*
 * WHAT THIS BROWSER TAB KEEPS OF A PERSON'S WORK, so that a reload loses nothing: the words of their question (step 1 and step 2, named by
 * the tab's history entries, askHistory.ts) and what they see and write in a dig's box before they start it (digKept.ts). It is one item of
 * the tab's own storage, the only one the V4 pages have: other tabs and sites cannot read it, and it goes when the tab closes.
 *  - It is the person's: the item says whose it is, and nothing of it is shown before the server has said who is signed in. For anyone
 *    else, or nobody, it is emptied.
 *  - A sign-out empties it, here and in every tab that hears of it, whatever page that tab shows; nothing is kept again until the page is
 *    loaded anew. No older place of the tab still holds any of it, because the history entries carry only a key.
 */

/** The one item, in this tab's sessionStorage. */
export const TAB_KEPT_ITEM = "debateai.v4.kept";
/** The questions' words kept at once, the newest. */
const WORDS_MAX = 20;
/** Whether anyone is signed in could not be read (the network, a server starting): it is read again after each of these. */
const READ_AGAIN_MS: readonly number[] = [1_000, 3_000];

type Json = Readonly<Record<string, unknown>>;
type Words = Readonly<Record<string, string>>;

let owner: string | null = null;
let words: Words = {};
let boxes: Json | null = null;
/** A sign-out was heard: nothing more is written until the page is loaded anew. */
let closed = false;
/** A change of session was heard and who is signed in is being read: nothing is written meanwhile. */
let paused = false;
let known = false;
/** The server said no one is signed in: nothing is written (signing in loads a page anew). */
let nobody = false;
let opening: Promise<void> | null = null;
/** One more on every change of session heard, so that an answer read before it decides nothing. */
let life = 0;
const forgotten = new Set<() => void>();

const recordOf = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
const store = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

function stored(): string | null {
  try {
    return store()?.getItem(TAB_KEPT_ITEM) ?? null;
  } catch {
    return null;
  }
}
function put(text: string | null): void {
  try {
    if (text === null) store()?.removeItem(TAB_KEPT_ITEM);
    else store()?.setItem(TAB_KEPT_ITEM, text);
  } catch {
    // No storage, or no room in it: the page goes on from memory, and only a reload loses it.
  }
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

function write(): void {
  if (closed || paused || owner === null) return;
  put(Object.keys(words).length === 0 && boxes === null ? null : JSON.stringify({ v: 1, owner, words, ...(boxes === null ? {} : { boxes }) }));
}
function writeOnceKnown(): void {
  if (owner !== null || closed || nobody) {
    write();
    return;
  }
  // Not read yet, or it could not be read before: `open` writes what is held once it knows.
  known = false;
  void tabKeptReady();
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

async function open(): Promise<void> {
  const mine = life;
  let who = await whoIsSignedIn();
  for (const pause of READ_AGAIN_MS) {
    if (who !== "UNKNOWN" || mine !== life) break;
    await new Promise((resolve) => { setTimeout(resolve, pause); });
    who = await whoIsSignedIn();
  }
  if (mine !== life || closed || who === "UNKNOWN") return;
  const held = heldIn(stored());
  if (who === "NOBODY" || (held !== null && held.owner !== who.id)) put(null);
  if (who === "NOBODY") {
    nobody = true;
    return;
  }
  owner = who.id;
  if (held?.owner === who.id) {
    words = { ...held.words, ...words };
    boxes ??= held.boxes;
  }
  write();
}

/** Whether the tab's item is there at all: with none, a page has nothing to wait for. */
export function tabKeepsAnything(): boolean {
  return stored() !== null;
}

/** Resolves once this tab knows whose what it keeps is, and has it back; null: it already does. Nothing of it is there to read before. */
export function tabKeptReady(): Promise<void> | null {
  if (known || typeof window === "undefined") return null;
  const mine = life;
  opening ??= open().finally(() => {
    if (mine !== life) return;
    opening = null;
    known = true;
  });
  return opening;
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

function forget(): void {
  life += 1;
  closed = true;
  paused = false;
  known = true;
  opening = null;
  owner = null;
  words = {};
  boxes = null;
  put(null);
  for (const listener of [...forgotten]) listener();
}

/** The person signed out on this page. */
export function tabSignedOut(): void {
  if (typeof window !== "undefined") forget();
}

/**
 * Another tab, or this one, says that the signed-in person changed, which a sign-out does and also a sign-in or a new sign-in method. The
 * item is taken out at once, and put back only when the server says the same person is still signed in.
 */
export function tabSessionChanged(): void {
  if (typeof window === "undefined" || closed) return;
  const text = stored();
  const before = owner ?? heldIn(text)?.owner ?? null;
  life += 1;
  const mine = life;
  opening = null;
  known = false;
  nobody = false;
  if (before === null) return;
  owner = before;
  paused = true;
  put(null);
  void whoIsSignedIn().then((who) => {
    if (mine !== life) return;
    if (typeof who === "string" || who.id !== before) {
      forget();
      return;
    }
    paused = false;
    const held = heldIn(text);
    words = { ...held?.words, ...words };
    boxes ??= held?.boxes ?? null;
    known = true;
    write();
  });
}

/** Told when what this tab kept went because the person did, so a page that shows it lets it go too. */
export function onTabForgotten(listener: () => void): () => void {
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
  paused = false;
  known = false;
  nobody = false;
  opening = null;
}
