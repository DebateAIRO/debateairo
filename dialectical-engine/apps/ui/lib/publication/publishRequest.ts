"use client";

import { useEffect, useRef, useState } from "react";
import { ContractHttpError, type ContractClient, type PublishRequestState } from "@debateai/contract";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { useLiveChanges } from "@/lib/v4/useLiveChanges";
import { publishDebate, type PublishOutcome } from "./publishDebate";

/*
 * A Make public that the site keeps and finishes by itself (migration 0296): where it stands, in words, and when the page looks again. The
 * page is never what carries it: closing it changes nothing.
 */

/** Its looks after a press, then every so often while the request is open; a change the server tells of brings one at once. */
const FIRST_LOOKS_MS = [2_000, 4_000, 8_000] as const;
export const LOOK_EVERY_MS = 15_000;
/** A press with no answer is sent again after each of these: the site keeps one request per debate, whichever of them arrives. */
const SEND_AGAIN_MS = [2_000, 4_000, 8_000] as const;

export const isOpenRequest = (state: PublishRequestState | null): boolean =>
  state !== null && ["CHECKING", "WAITING_FOR_AIS", "WAITING_FOR_SITE", "NEEDS_TEAM", "WITH_TEAM"].includes(state.state);

/** `asked` null: this server keeps no requests, or did not answer; `reached` false: nothing answered at all. */
export type RequestRead = Readonly<{ asked: PublishRequestState | null; reached: boolean }>;
export async function readRequest(client: Pick<ContractClient, "readPublishRequest">, runId: string): Promise<RequestRead> {
  try {
    return { asked: await client.readPublishRequest(runId), reached: true };
  } catch (failure) {
    return { asked: null, reached: failure instanceof ContractHttpError && failure.status < 500 };
  }
}

/**
 * The press. An answer that never came says nothing about the press: where it stands is read, and it is sent again only when the site has
 * kept none (`before` is what the page knew when it was pressed, so an older ending is not taken for this press's). `onSilence` tells the
 * page that the site cannot be reached; `current` false ends it.
 */
export async function pressMakePublic(input: Readonly<{
  client: Pick<ContractClient, "publishRun" | "readPublishRequest">; runId: string; grantToken: string; before: PublishRequestState | null;
  /** The cleaned version it is for, null: the debate's own copy, absent: this site prepares no versions. */
  cleanedVersion?: string | null | undefined;
  onSilence: () => void; current: () => boolean;
}>): Promise<PublishOutcome | Readonly<{ kind: "KEPT"; asked: PublishRequestState }>> {
  let outcome = await publishDebate(input.client, input.runId, input.grantToken, input.cleanedVersion);
  for (const pause of SEND_AGAIN_MS) {
    if (outcome.kind !== "UNKNOWN" || !input.current()) return outcome;
    input.onSilence();
    await new Promise((resolve) => setTimeout(resolve, pause));
    if (!input.current()) return outcome;
    const { asked, reached } = await readRequest(input.client, input.runId);
    if (asked !== null && asked.state !== "NONE" && JSON.stringify(asked) !== JSON.stringify(input.before)) return { kind: "KEPT", asked };
    if (reached && input.current()) outcome = await publishDebate(input.client, input.runId, input.grantToken, input.cleanedVersion);
  }
  return outcome;
}

/** Calls `look` while `active`: soon after `since` changes (a press), then every so often; nothing while the tab is hidden, and at once when it is seen again. */
export function useRequestLooks({ runId, active, since, look }: Readonly<{ runId: string; active: boolean; since: number; look: () => Promise<void> }>): void {
  const newest = useRef(look);
  useEffect(() => { newest.current = look; });
  const [readAt, setReadAt] = useState(() => Date.now());
  const again = useRef<() => void>(() => undefined);
  useEffect(() => {
    if (!active) return;
    let stopped = false, running = false, more = false, looks = since > 0 ? 0 : FIRST_LOOKS_MS.length;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async (): Promise<void> => {
      clearTimeout(timer);
      if (stopped) return;
      if (running) { more = true; return; }
      running = true;
      setReadAt(Date.now());
      await newest.current().catch(() => undefined);
      running = false;
      if (more) { more = false; return void run(); }
      plan();
    };
    const plan = (): void => {
      clearTimeout(timer);
      if (stopped || document.visibilityState === "hidden") return;
      timer = setTimeout(() => void run(), FIRST_LOOKS_MS[looks++] ?? LOOK_EVERY_MS);
    };
    const seen = (): void => { if (document.visibilityState === "hidden") clearTimeout(timer); else void run(); };
    again.current = () => void run();
    document.addEventListener("visibilitychange", seen);
    plan();
    return () => {
      stopped = true;
      again.current = () => undefined;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [active, runId, since]);
  useLiveChanges(active ? { runId, readAt } : null, () => again.current());
}

/**
 * What an open request says beside its mark. The minutes are said only when they are known and are more than one. While the site itself
 * fails there is no sentence for it, so the mark stands alone: the AIs are not busy, and nothing is being checked.
 */
export function openRequestWords(state: PublishRequestState, catalog: MessageCatalog, now: number): Readonly<{ mark: string; line: string | null }> | null {
  const mark = t(catalog, state.state === "WITH_TEAM" ? "v4.publishRequest.withTeam" : "v4.publishRequest.waiting");
  switch (state.state) {
    case "CHECKING": return { mark, line: t(catalog, "v4.publishRequest.checking") };
    case "WAITING_FOR_AIS": {
      const minutes = state.next_try_at === null ? 0 : Math.ceil((Date.parse(state.next_try_at) - now) / 60_000);
      return { mark, line: minutes > 1 ? t(catalog, "v4.publishRequest.busyFor", { minutes: String(minutes) }) : t(catalog, "v4.publishRequest.busy") };
    }
    case "WAITING_FOR_SITE": return { mark, line: null };
    case "NEEDS_TEAM": return { mark, line: t(catalog, "v4.publishRequest.marked") };
    case "WITH_TEAM": return { mark, line: t(catalog, "v4.publishRequest.withTeamLine") };
    default: return null;
  }
}

const ENDED_WORDS = ["ANSWER_CHANGED", "NOT_CHECKED", "PASSKEY_REMOVED", "PASSWORD_RESET", "ACCOUNT_RECOVERED", "ACCOUNT_CLOSING",
  "ACCOUNT_LOCKED", "NOT_ALLOWED", "DELETED"] as const;
const ACCOUNT_ENDS: readonly string[] = ["PASSKEY_REMOVED", "PASSWORD_RESET", "ACCOUNT_RECOVERED", "ACCOUNT_CLOSING", "ACCOUNT_LOCKED"];
/**
 * Whether the latest one was stopped for the account itself. Nothing is offered to publish then, not even a version agreed to before: the
 * sentence says why it stopped, and a new Make public starts again from the debate's own text.
 */
export const endedForTheAccount = (state: PublishRequestState | null): boolean => state?.state === "ENDED" && ACCOUNT_ENDS.includes(state.reason);
/** Whether the latest one, though a version waits for the person, ended for something that the version does not say: it is said beside it. */
export const endedBesideTheVersion = (state: PublishRequestState | null): boolean =>
  state?.state === "ENDED" && (state.reason === "NOT_CHECKED" || state.reason === "PEN_NAME_CHANGED");
/** Why the latest one ended without publishing, in the sentences there are; null where there is none, so nothing untrue is said. */
export function endedRequestWords(state: PublishRequestState | null, catalog: MessageCatalog, penName: string | null): string | null {
  if (state?.state !== "ENDED") return null;
  // The older wait's sentence for the same ending: one of the checks did not allow it.
  if (state.reason === "REFUSED") return t(catalog, "v4.makePublic.waitEnded.REFUSED");
  if (state.reason === "REMOVED") return t(catalog, "v4.makePublic.removed");
  if (state.reason === "PEN_NAME_CHANGED") return penName === null ? null : t(catalog, "v4.publishRequest.ended.PEN_NAME_CHANGED", { name: penName });
  return (ENDED_WORDS as readonly string[]).includes(state.reason) ? t(catalog, `v4.publishRequest.ended.${state.reason}`) : null;
}
