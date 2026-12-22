import { useSyncExternalStore } from "react";
import type { DigBriefRequest } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import type { DigBriefState } from "./digBrief.js";

/*
 * WHAT A DIG'S BOX HOLDS, KEPT OVER A RELOAD. A dig's box holds work an AI was asked for (its brief, picks put together into one
 * question) and the person's own words and picks. All of it lives in this page's memory and, so that a reload brings it back and no AI is
 * asked twice, in this tab's own history entry (`history.state`, as the ask page's words are, lib/v4/askHistory.ts), never in the
 * browser's storage. The entry holds only what the box already shows.
 *  - It is the person's: the entry says whose it is, and it comes back only while the same person is signed in. A sign-out clears it, here
 *    and in the entry on screen.
 *  - A dig that started takes its box with it, also from an older entry of this tab (`gone`); a brief Start found out of date goes alone,
 *    and the person's words stay.
 *  - Each box has a try: one random id from its first opening until its dig starts, the same over a reload (digTryOf).
 */

/** The one key of the history entry's state this module writes. */
const ENTRY_KEY = "v4dig";
/** The boxes kept at once, the newest; and the most characters the entry takes (a browser refuses an entry past its own bound). */
const KEPT_MAX = 12;
const ENTRY_MAX_CHARS = 400_000;
/** Changes a moment apart (typing) go into the entry together. */
const WRITE_PAUSE_MS = 300;

type Json = Readonly<Record<string, unknown>>;
export type DigTry = Readonly<{ id: string; at: number }>;
type ReadyBrief = Extract<DigBriefState, { kind: "READY" }>;
type KeptBrief = Readonly<{ of: string; reads: boolean; ready: ReadyBrief }>;
type Kept = Readonly<{ tried: DigTry; at: number; open: boolean; briefs: readonly KeptBrief[]; words: Json }>;

const kept = new Map<string, Kept>();
/** What started or went, with when: an older entry's copy of it stays out. */
const gone = new Map<string, number>();
/** Boxes that were open when the page was left, until the page has opened them again. */
const toOpen = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
let owner: string | null = null;
let ownerRead: Promise<string | null> | null = null;
let bringing: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

/** A dig's box, by its debate and its place on it. */
export const digBoxKey = (debate: string, place: string): string => `box|${debate}|${place}`;
/** The picks being put together for a dig of a debate. */
export const digPicksKey = (debate: string): string => `picks|${debate}`;

function changed(): void {
  version += 1;
  for (const listener of [...listeners]) listener();
}

const recordOf = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null);

function readOwner(): Promise<string | null> {
  ownerRead ??= (async () => {
    try {
      const { asker_id: id } = await contractClient.readSession();
      owner = typeof id === "string" ? id : null;
    } catch {
      owner = null;
      ownerRead = null;
    }
    return owner;
  })();
  return ownerRead;
}

/** The entry on screen as it should be: this module's part replaced, everything else of it (the router's own keys) as it is. */
function writeEntry(part: Json | null): void {
  try {
    const state = recordOf(window.history.state) ?? {};
    if (part === null && !(ENTRY_KEY in state)) return;
    const { [ENTRY_KEY]: before, ...rest } = state;
    if (part !== null && JSON.stringify(before) === JSON.stringify(part)) return;
    window.history.replaceState(part === null ? rest : { ...rest, [ENTRY_KEY]: part }, "");
  } catch {
    // No history API, or an entry past the browser's bound: the page goes on from memory, and only a reload loses it.
  }
}

/** What memory holds goes into the entry on screen now. */
export function writeDigKept(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (typeof window === "undefined" || bringing !== null) return;
  if (kept.size === 0 && gone.size === 0) {
    writeEntry(null);
    return;
  }
  if (owner === null) return;
  const newest = [...kept.entries()].sort((one, other) => other[1].at - one[1].at);
  for (;;) {
    const part: Json = { v: 1, owner, kept: newest, gone: [...gone.entries()] };
    if (JSON.stringify(part).length <= ENTRY_MAX_CHARS || newest.length === 0) {
      writeEntry(part);
      return;
    }
    newest.pop();
  }
}

function writeSoon(): void {
  if (typeof window === "undefined") return;
  void readOwner().then(() => {
    timer ??= setTimeout(writeDigKept, WRITE_PAUSE_MS);
  });
}

function set(key: string, next: Kept): void {
  kept.set(key, next);
  if (kept.size > KEPT_MAX) {
    const oldest = [...kept.entries()].reduce((one, other) => (other[1].at < one[1].at ? other : one));
    kept.delete(oldest[0]);
  }
  writeSoon();
}

/** The person signed out, or another one signed in: nothing of it stays, here or in the entry on screen. */
export function forgetDigKept(): void {
  kept.clear();
  gone.clear();
  toOpen.clear();
  owner = null;
  ownerRead = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (typeof window !== "undefined") writeEntry(null);
  changed();
}

const isTry = (value: unknown): value is DigTry => {
  const one = recordOf(value);
  return one !== null && typeof one.id === "string" && one.id.length > 0 && typeof one.at === "number";
};

function keptOf(value: unknown): Kept | null {
  const one = recordOf(value);
  const words = recordOf(one?.words);
  if (one === null || words === null || !isTry(one.tried) || typeof one.at !== "number" || !Array.isArray(one.briefs)) return null;
  const briefs = one.briefs.filter((brief: unknown): brief is KeptBrief => {
    const held = recordOf(brief);
    const ready = recordOf(held?.ready);
    const written = recordOf(ready?.brief);
    return typeof held?.of === "string" && ready?.kind === "READY" && typeof written?.goal_question === "string"
      && Array.isArray(written.questions) && Array.isArray(written.candidates) && Array.isArray(written.already_found);
  });
  return { tried: one.tried, at: one.at, open: one.open === true, briefs, words };
}

/** The page's own Back or Forward: the entry it lands on follows memory (as every change does, a moment later). */
export function digKeptFollows(): void {
  if (kept.size > 0) writeSoon();
}
/** The page is being left: what a moment's wait still holds goes into the entry now. */
export function digKeptLeaves(): void {
  if (kept.size > 0) writeDigKept();
}

/** What the entry on screen keeps comes back into memory, if it is this person's; what memory already has, or saw go, stays as it is. */
export function bringDigKeptBack(): void {
  bringBack();
  changed();
}

function bringBack(): void {
  const part = typeof window === "undefined" ? null : recordOf(recordOf(window.history.state)?.[ENTRY_KEY]);
  // A page opened anew has an entry that names no box: its boxes start closed, and one opened again finds what memory holds.
  if (part === null || part.v !== 1) return;
  let known = false;
  const run = readOwner().then((who) => {
    known = who !== null;
    if (who !== null && who === part.owner) {
      for (const one of Array.isArray(part.gone) ? part.gone as unknown[] : []) {
        if (Array.isArray(one) && typeof one[0] === "string" && typeof one[1] === "number" && one[1] > (gone.get(one[0]) ?? 0)) gone.set(one[0], one[1]);
      }
      for (const one of Array.isArray(part.kept) ? part.kept as unknown[] : []) {
        const read = Array.isArray(one) && typeof one[0] === "string" ? keptOf(one[1]) : null;
        if (read === null) continue;
        const key = (one as [string, unknown])[0];
        if (!kept.has(key) && read.tried.at > (gone.get(key) ?? 0)) kept.set(key, read);
        if (kept.get(key)?.open === true) toOpen.add(key);
      }
    }
  }).finally(() => {
    if (bringing !== run) return;
    bringing = null;
    // Another person's box leaves the entry; this person's stays as memory now has it. Not knowing whose it is changes nothing.
    if (known) writeDigKept();
    changed();
  });
  bringing = run;
}

/** Resolves once what the entry kept is back in memory (at once when nothing is on its way): a brief is asked for only after it. */
export function digKeptBack(): Promise<void> | null {
  return bringing;
}

/** Changes when something came back (or went with a sign-out), so a box reads its part again; null while it is still on its way. */
export function useDigKeptVersion(): number | null {
  return useSyncExternalStore(
    (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    () => (version === 0 || bringing !== null ? null : version),
    () => null
  );
}

/** A box opened (or picks put together): its try, made now unless it has one. */
export function openDigKept(key: string): void {
  const now = Date.now();
  const before = kept.get(key);
  set(key, before === undefined ? { tried: { id: crypto.randomUUID(), at: Math.max(now, (gone.get(key) ?? 0) + 1) }, at: now, open: true, briefs: [], words: {} }
    : { ...before, at: now, open: true });
}

/** The person closed the box: what it holds stays, for when they open it again. */
export function closeDigKept(key: string): void {
  const before = kept.get(key);
  if (before !== undefined && before.open) set(key, { ...before, at: Date.now(), open: false });
}

/** The person's own part of a box; `words` is what changed. Nothing when the box is not kept (its dig has started). */
export function keepDigWords(key: string, words: Json): void {
  const before = kept.get(key);
  if (before === undefined || Object.entries(words).every(([name, value]) => JSON.stringify(before.words[name]) === JSON.stringify(value))) return;
  set(key, { ...before, at: Date.now(), words: { ...before.words, ...words } });
}

export function digWordsOf(key: string): Json | null {
  return kept.get(key)?.words ?? null;
}

/** The try of a box: one id from its first opening until its dig starts, over a reload too. Null: no such box. */
export function digTryOf(key: string): DigTry | null {
  return kept.get(key)?.tried ?? null;
}

/** True once for a box that was open when the page was left. */
export function reopensDigBox(key: string): boolean {
  return toOpen.has(key);
}
export function reopenedDigBox(key: string): void {
  toOpen.delete(key);
}

/** A brief is of the request it answers; whether its signed lines were asked for is told apart, as a brief that has them serves both. */
const briefOf = ({ reads_words_ref: _reads, ...request }: DigBriefRequest): string => JSON.stringify(request);

export function digBriefKept(key: string, request: DigBriefRequest): ReadyBrief | null {
  const of = briefOf(request);
  return kept.get(key)?.briefs.find((one) => one.of === of && (one.reads || request.reads_words_ref !== true))?.ready ?? null;
}

export function keepDigBrief(key: string, request: DigBriefRequest, ready: ReadyBrief): void {
  const before = kept.get(key);
  if (before === undefined) return;
  const of = briefOf(request);
  set(key, { ...before, at: Date.now(),
    briefs: [...before.briefs.filter((one) => one.of !== of), { of, reads: request.reads_words_ref === true, ready }] });
}

/** Start found the box's brief out of date: the brief goes, the person's words and the try stay. */
export function dropDigBriefs(key: string): void {
  const before = kept.get(key);
  if (before !== undefined) set(key, { ...before, at: Date.now(), briefs: [] });
}

/** The dig started (or its picks were cleared): nothing of the box is kept, and no older entry of this tab brings it back. */
export function dropDigKept(key: string): void {
  if (!kept.delete(key)) return;
  toOpen.delete(key);
  gone.delete(key);
  gone.set(key, Date.now());
  if (gone.size > KEPT_MAX) gone.delete(gone.keys().next().value!);
  writeSoon();
}

/** Test hook: the page is gone (a reload, a new tab); what the history entry keeps stays. */
export function resetDigKept(): void {
  kept.clear();
  gone.clear();
  toOpen.clear();
  owner = null;
  ownerRead = null;
  bringing = null;
  version = 0;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
