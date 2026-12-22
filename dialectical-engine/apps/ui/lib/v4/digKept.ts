import { useSyncExternalStore } from "react";
import type { DigBriefRequest } from "@debateai/contract";
import type { DigBriefState } from "./digBrief.js";
import { boxesKeptInTab, keepBoxesInTab, onTabForgotten, tabKeepsAnything, tabKeptReady } from "./tabKept.js";

/*
 * WHAT A DIG'S BOX HOLDS, KEPT OVER A RELOAD. A dig's box holds work an AI was asked for (its brief, picks put together into one
 * question) and the person's own words and picks. All of it lives in this page's memory and, so that a reload brings it back and no AI is
 * asked twice, in the one item of this tab's storage (lib/v4/tabKept.ts, which says whose it is and empties it at a sign-out). The item
 * holds only what the box already shows.
 *  - A dig that started takes its box with it; a brief Start found out of date goes alone, and the person's words stay.
 *  - Each box has a try: one random id from its first opening until its dig starts, the same over a reload (digTryOf).
 */

/** The boxes kept at once, the newest; and the most characters they take (a browser gives a tab's storage a bound of its own). */
const KEPT_MAX = 12;
const KEPT_MAX_CHARS = 400_000;
/** Changes a moment apart (typing) go into the item together. */
const WRITE_PAUSE_MS = 300;

type Json = Readonly<Record<string, unknown>>;
export type DigTry = Readonly<{ id: string; at: number }>;
type ReadyBrief = Extract<DigBriefState, { kind: "READY" }>;
type KeptBrief = Readonly<{ of: string; reads: boolean; ready: ReadyBrief }>;
type Kept = Readonly<{ tried: DigTry; at: number; open: boolean; briefs: readonly KeptBrief[]; words: Json }>;

const kept = new Map<string, Kept>();
/** Boxes that were open when the page was left, until the page has opened them again. */
const toOpen = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;
/** What this tab keeps went with a sign-out: no box is kept again, by any piece of this page still on screen. */
let closed = false;
let bringing: Promise<void> | null = null;
let broughtBack = false;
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

/** What memory holds goes into the tab's item now. */
export function writeDigKept(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (typeof window === "undefined" || bringing !== null) return;
  const newest = [...kept.entries()].sort((one, other) => other[1].at - one[1].at);
  while (newest.length > 0 && JSON.stringify(newest).length > KEPT_MAX_CHARS) newest.pop();
  keepBoxesInTab(newest.length === 0 ? null : { kept: newest });
}

function writeSoon(): void {
  if (typeof window !== "undefined") timer ??= setTimeout(writeDigKept, WRITE_PAUSE_MS);
}

function set(key: string, next: Kept): void {
  if (closed) return;
  kept.set(key, next);
  if (kept.size > KEPT_MAX) {
    const oldest = [...kept.entries()].reduce((one, other) => (other[1].at < one[1].at ? other : one));
    kept.delete(oldest[0]);
  }
  writeSoon();
}

/** The person signed out, or another one signed in: nothing of it stays, and nothing is kept again until the page is loaded anew. */
onTabForgotten(() => {
  closed = true;
  kept.clear();
  toOpen.clear();
  if (timer !== null) clearTimeout(timer);
  timer = null;
  changed();
});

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

/** The page is being left: what a moment's wait still holds goes into the item now. */
export function digKeptLeaves(): void {
  if (kept.size > 0) writeDigKept();
}

/** What the tab keeps comes back into memory, once for a page; what memory already has stays as it is. */
export function bringDigKeptBack(): void {
  if (broughtBack) {
    changed();
    return;
  }
  if (bringing !== null) return;
  // Nothing kept: a box opened now asks for its brief at once, whoever is signed in.
  const wait = tabKeepsAnything() ? tabKeptReady() : null;
  if (wait === null) {
    bringBack();
    changed();
    return;
  }
  const run = wait.then(() => {
    if (bringing !== run) return;
    bringing = null;
    bringBack();
    changed();
  });
  bringing = run;
}

function bringBack(): void {
  broughtBack = true;
  if (closed) return;
  const part = boxesKeptInTab();
  for (const one of Array.isArray(part?.kept) ? part.kept as unknown[] : []) {
    const read = Array.isArray(one) && typeof one[0] === "string" ? keptOf(one[1]) : null;
    if (read === null) continue;
    const key = (one as [string, unknown])[0];
    const now = kept.get(key);
    // A box the person opened before this came is the same box: its try, and the brief already written, go on.
    if (now === undefined) kept.set(key, read);
    else kept.set(key, { ...now, tried: read.tried, briefs: [...read.briefs.filter((brief) => !now.briefs.some((newer) => newer.of === brief.of)), ...now.briefs] });
    if (read.open) toOpen.add(key);
  }
  if (kept.size > 0) writeSoon();
}

/** The person went on without waiting for a box to open again: none opens by itself from now on. */
export function digKeptStaysClosed(): void {
  toOpen.clear();
}

/** Resolves once what the tab kept is back in memory (at once when nothing is on its way): a brief is asked for only after it. */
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
  set(key, before === undefined ? { tried: { id: crypto.randomUUID(), at: now }, at: now, open: true, briefs: [], words: {} }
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

/** The dig started (or its picks were cleared): nothing of the box is kept. */
export function dropDigKept(key: string): void {
  if (!kept.delete(key)) return;
  toOpen.delete(key);
  writeSoon();
}

/** Test hook: the page is gone (a reload, a new page); what the tab's storage keeps stays (resetTabKept beside it). */
export function resetDigKept(): void {
  kept.clear();
  toOpen.clear();
  bringing = null;
  broughtBack = false;
  closed = false;
  version = 0;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}
