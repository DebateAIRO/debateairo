import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import { pageFetch } from "../../lib/pageAccount.js";

export const SUPPORT_OFFERED_STORAGE_KEY = "debateai.support.offered.v1";
export type SupportOfferedState = "unknown" | "offered" | "not-offered" | "failed";

/**
 * The answer the server read for this request (app/layout.tsx), handed down by SupportOfferedFirst: true, false, or null
 * when the server has none (its read failed or took too long). With it the server's page and the browser's first paint
 * already draw what waits for this answer (the Help button, the footer's Help link, the help page, the contact page's
 * card) or leave it out; drawn only once the browser had asked, each of them came in after the page and moved it. With
 * none the browser asks, as before.
 */
export const SupportOfferedFirstAnswer = createContext<boolean | null>(null);

function stateOf(answer: boolean | null): SupportOfferedState {
  return answer === null ? "unknown" : answer ? "offered" : "not-offered";
}

let state: SupportOfferedState = "unknown";
let pending: Promise<void> | null = null;
let persisted = false;
let generation = 0;
const listeners = new Set<() => void>();

function publish(next: SupportOfferedState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    // A failed check, or an answer that could not be stored, is only a page answer.
    if (listeners.size === 0 && !persisted) {
      generation += 1;
      pending = null;
      state = "unknown";
    }
  };
}


function storedAnswer(): boolean | null {
  try {
    const value = sessionStorage.getItem(SUPPORT_OFFERED_STORAGE_KEY);
    return value === "true" ? true : value === "false" ? false : null;
  } catch {
    return null;
  }
}

function keepAnswer(value: boolean): void {
  try {
    sessionStorage.setItem(SUPPORT_OFFERED_STORAGE_KEY, String(value));
    persisted = true;
  } catch {
    persisted = false;
  }
}

function load(first: boolean | null): void {
  if (state !== "unknown" || pending !== null) return;
  const kept = storedAnswer();
  // "Not offered", once this tab has learned it, stays for the tab (as before). Otherwise the server's answer for this
  // page, which is also kept for a page the server has no answer for; then the tab's own.
  const known = kept === false ? false : first ?? kept;
  if (known !== null) {
    if (known === kept) persisted = true;
    else keepAnswer(known);
    publish(known ? "offered" : "not-offered");
    return;
  }

  const thisGeneration = generation;
  pending = (async () => {
    try {
      const response = await pageFetch("/api/v1/geo/availability", {
        method: "GET",
        cache: "no-store",
        credentials: "same-origin"
      });
      if (response.status !== 200) throw new Error("AVAILABILITY_UNAVAILABLE");
      const body: unknown = await response.json();
      if (body === null || typeof body !== "object" ||
          typeof (body as Record<string, unknown>).service !== "boolean") {
        throw new Error("AVAILABILITY_INVALID");
      }
      if (generation !== thisGeneration) return;
      const offered = (body as { service: boolean }).service;
      keepAnswer(offered);
      publish(offered ? "offered" : "not-offered");
    } catch {
      if (generation === thisGeneration) publish("failed");
    }
  })();
}

export function useSupportOffered(): SupportOfferedState {
  const first = useContext(SupportOfferedFirstAnswer);
  const handed = stateOf(first);
  // Until this page's own answer is in, the handed one stands: the same on the server and in the browser's first render.
  const offered = useSyncExternalStore(subscribe, () => state === "unknown" ? handed : state, () => handed);
  useEffect(() => load(first), [first]);
  return offered;
}

export function markSupportNotOffered(): void {
  generation += 1;
  pending = null;
  keepAnswer(false);
  publish("not-offered");
}

/** Test-only page-load boundary: forget module state but leave the tab's storage intact. */
export function resetSupportOfferedForTests(): void {
  generation += 1;
  pending = null;
  persisted = false;
  publish("unknown");
}
