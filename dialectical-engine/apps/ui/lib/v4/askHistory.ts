import { addressWithoutQuestion, stateWithoutQuestion } from "../questionInAddress.js";
import { startTryOf, type V4StartTry } from "./startKept.js";
import { keepWordsInTab, wordsKeptInTab } from "./tabKept.js";

/*
 * V4 start step, Task 76c (read-f2, choose-f2, choose-f21, ask-f12; owner answers Q2 A and Q3 A): the ask page's place in
 * this tab's history. Step 2 has its own entry; an entry names the words (step 1 and step 2), or after Start the debate's id,
 * under one key beside the router's own keys. The words themselves are in the one item of this tab's storage (tabKept.ts), never
 * in the entry: a sign-out empties that item, and the browser gives no way to rewrite the entries behind the one on screen. The
 * address only says it is step 2 (`?step=2`, keeping `?level=`), never the words.
 */

/**
 * What the page keeps in an entry: the words of step 1 or step 2, or the debate a started question became. Task 76f (owner answer
 * S1 A): step 2's entry also names the question the account keeps (`savedId`), so a reload on step 2 reopens it from the account;
 * step 1's entry never does. `tried`: the try of the reading these words were last read under, so a reload before the account keeps
 * the question goes on under the same one. `words` is empty when this tab no longer has them (a sign-out, another person): only step
 * 2's entry of a question the account keeps is then still of use, as the account says whose that one is.
 */
export type AskHistoryState = Readonly<{ step: "ask" | "read"; words: string; savedId?: string; tried?: V4StartTry }> | Readonly<{ step: "started"; runId: string }>;

/** The one key this page writes inside history.state, beside the router's own keys. */
export const ASK_HISTORY_KEY = "v4ask";

/** The address says ?step=2 on step 2 (and keeps ?level=), never the words. */
export const ASK_STEP_PARAM = "step";

/** The address's reading level, the one other parameter step 2's address keeps. */
const LEVEL_PARAM = "level";

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Readonly<Record<string, unknown>> : null;
}

/** The page's own part of an entry's state; null for any other shape (another page's entry, or a value it cannot read). */
export function askHistoryOf(state: unknown): AskHistoryState | null {
  const held = recordOf(recordOf(state)?.[ASK_HISTORY_KEY]);
  if (held === null) return null;
  const { step } = held;
  if (step === "ask" || step === "read") {
    const words = typeof held.line === "string" ? wordsKeptInTab(held.line) ?? "" : "";
    // Task 76f: a saved question's id only in step 2's entry, and only as a string (any other value is dropped).
    const savedId = step === "read" && typeof held.savedId === "string" && held.savedId.length > 0 ? held.savedId : null;
    if (words.trim().length === 0 && savedId === null) return null;
    const tried = startTryOf(held.tried);
    return Object.freeze({ step, words, ...(savedId === null ? {} : { savedId }), ...(tried === undefined ? {} : { tried }) });
  }
  if (step === "started" && typeof held.runId === "string" && held.runId.length > 0) return Object.freeze({ step, runId: held.runId });
  return null;
}

/** Whether an entry is this page's own (step 1 or step 2), also when its words are not back yet or are gone. */
export function namesAskWords(state: unknown): boolean {
  const step = recordOf(recordOf(state)?.[ASK_HISTORY_KEY])?.step;
  return step === "ask" || step === "read";
}

/** `state` without the page's own part. */
export function withoutAskHistory(state: unknown): Record<string, unknown> {
  const { [ASK_HISTORY_KEY]: _own, ...rest } = recordOf(state) ?? {};
  return rest;
}

/**
 * `state` with the page's own part set: every key already there (the router's) is kept; the state handed in is not changed. The words go
 * into this tab's item, and the entry gets their key.
 */
export function withAskHistory(state: unknown, ask: AskHistoryState): Record<string, unknown> {
  const own = ask.step === "started" ? { step: ask.step, runId: ask.runId }
    : { step: ask.step, ...(ask.words.trim().length === 0 ? {} : { line: keepWordsInTab(ask.words) }), ...(ask.step === "read" && ask.savedId !== undefined ? { savedId: ask.savedId } : {}),
        ...(ask.tried === undefined ? {} : { tried: ask.tried }) };
  return { ...(recordOf(state) ?? {}), [ASK_HISTORY_KEY]: own };
}

/**
 * The question the page was opened with leaves the address, and the router's copy of it, for this tab's item: from then on this place names it
 * by its key, as every other of the page does, so it goes when the person does. Only for someone signed in: a visitor's address brings the
 * question back from the sign-in page. `words`: what the box holds now.
 */
export function takeQuestionOffAddress(words: string): void {
  const here = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const address = addressWithoutQuestion(here);
  if (address === here) return;
  const state = stateWithoutQuestion(window.history.state);
  const kept = namesAskWords(state) ? recordOf(state)! : withAskHistory(state, { step: "ask", words });
  // The browser's own function first, so that the router finds its part clean; then the router hears of the address, for whatever reads it.
  History.prototype.replaceState.call(window.history, kept, "", address);
  window.history.replaceState({ [ASK_HISTORY_KEY]: kept[ASK_HISTORY_KEY] }, "", address);
}

/*
 * THE ROUTER WRITES AN ENTRY ANEW whenever it had to ask the server for the page at it: without the page's own part, and at the address it
 * asked for. It asks when it has no page under the entry's address: after `takeQuestionOffAddress` (the page is on screen), and when the
 * browser moves to an entry after a reload elsewhere (the page is only drawn once the entry was written). The words would then be in the tab's
 * item with nothing that names them, and a reload would lose them. So the page's part is noted before, and put back after.
 */
export type AskPlace = Readonly<{ own: unknown; address: string }>;

const addressHere = (): string => `${window.location.pathname}${window.location.search}${window.location.hash}`;

/** What the page has in an entry, whatever step it names, and the address on screen; null when it has nothing there. */
export function askPlaceHere(state: unknown = window.history.state): AskPlace | null {
  const own = recordOf(state)?.[ASK_HISTORY_KEY];
  return own === undefined ? null : { own, address: addressHere() };
}

/** Puts back what an entry had; the router hears of the address. An entry that has the page's part is newer, and stays. */
export function putAskPlaceBack(was: AskPlace): void {
  if (askPlaceHere() === null) window.history.replaceState({ [ASK_HISTORY_KEY]: was.own }, "", was.address);
}

/** What the entry the browser last moved to had, until the ask page has opened on it or another page is on screen. */
let movedTo: AskPlace | null = null;

/** The browser moved to an entry (popstate); heard on every page, as the ask page is not there yet. */
export function noteAskPlace(state: unknown): void {
  movedTo = askPlaceHere(state);
}

/** `pathname` is on screen: a place on another page is not the one the ask page may open on next. */
export function dropAskPlaceElsewhere(pathname: string): void {
  if (movedTo !== null && movedTo.address.split(/[?#]/u, 1)[0] !== pathname) movedTo = null;
}

/** The ask page opens: on the entry the browser moved to, as it was before the router wrote it. */
export function openOnAskPlace(): void {
  const was = movedTo;
  movedTo = null;
  if (was !== null && was.address === addressHere()) putAskPlaceBack(was);
}

/** Step 2's address (relative to the page): `?step=2`, and the reading level when the address names one. Nothing else. */
export function stepTwoAddress(search: string): string {
  const level = new URLSearchParams(search).get(LEVEL_PARAM);
  const params = new URLSearchParams({ [ASK_STEP_PARAM]: "2" });
  if (level !== null) params.set(LEVEL_PARAM, level);
  return `?${params.toString()}`;
}

/** Step 1's address: this page's address without the step. */
export function stepOneAddress(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  params.delete(ASK_STEP_PARAM);
  const rest = params.toString();
  return rest.length === 0 ? pathname : `${pathname}?${rest}`;
}

/**
 * A full load of `href`, so the page starts afresh: Leave in the logo's question. The logo's link names this very page, and the
 * site's router keeps a page as it was when a link only changes its address, so following the link would lose nothing.
 */
export function loadPage(href: string): void {
  window.location.assign(href);
}
