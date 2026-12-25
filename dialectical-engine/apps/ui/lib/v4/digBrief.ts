"use client";

import { useEffect, useState } from "react";
import { ContractHttpError, type DigBrief, type DigBriefCandidatePath, type DigBriefRequest, type DigBriefResponse, type PublicDigRefusalCause, type StartPaths } from "@debateai/contract";
import { contractClient } from "../contractClient.js";
import { asServersKnowIt, digBoxId, saying } from "./beforeStartId.js";
import { digBriefKept, digKeptBack, keepDigBrief } from "./digKept.js";
import { publicDigRefusalCauseOf } from "./digPageChange.js";
import type { DigTypedWords } from "./digUndo.js";
import type { DigBriefChoice } from "./types.js";

/*
 * THE DIG BRIEF ON THE PAGE. Pressing "Dig here" on one point asks the server for the brief (POST /v1/asks/dig-brief): what the dig will
 * try to settle, written from the point and only what stands beside it. Nothing of the dig is spent before Start. The page names the point
 * only; the server reads its words. A brief that cannot be made (refused, failed, too slow) never blocks the dig: the page offers the
 * point's own words as the question instead.
 */

/**
 * The page stops waiting for a brief after this. The server's call runs on (apps/api/src/dig-brief.ts, whose DIG_BRIEF_PAGE.stopsWaitingMs is this
 * number), and the same dig opened again within ten minutes of its brief gets it.
 */
export const DIG_BRIEF_PAGE_WAIT_MS = 22_000;

export { briefFallbackOf, briefPlaceOf } from "./digBriefPlace.js";

export type DigBriefState =
  | Readonly<{ kind: "WAITING" }>
  /** `candidatePaths`: each candidate signed as a path of its own (How wide's second option); null where the server signs none. */
  /** `wordsRef`: the brief's own lines as the server signed them, sent back with the dig (`dig_brief_ref`); null where it signs none. */
  | Readonly<{ kind: "READY"; brief: DigBrief; candidatePaths: readonly DigBriefCandidatePath[] | null; wordsRef: string | null }>
  /** No brief: the page offers the point's own words. */
  | Readonly<{ kind: "NONE" }>
  /**
   * The dig's own admission refused it: a public card someone is digging, or one already dug; or, for a dig kept on the person's private
   * copy, a refusal Start would give that dig too (the place changed after the copy was made, the debate is under review, too deep, not a
   * paid plan); or the cause the server names for a place that is no longer on the public page. Said at once; there is nothing to start.
   */
  | Readonly<{ kind: "REFUSED"; code: DigBriefRefusal }>;

/** The refusals of the brief's route that Start would give the same dig, so the page says them before anything is spent. */
export const DIG_BRIEF_REFUSALS = Object.freeze(["PUBLIC_DIG_CARD_DIGGING", "PUBLIC_DIG_CARD_DUG", "KEEP_PRIVATE_PLACE_NEWER", "KEEP_PRIVATE_DEBATE_HIDDEN",
  "KEEP_PRIVATE_TOO_DEEP", "KEEP_PRIVATE_NEEDS_PAID_PLAN"] as const);
export type DigBriefRefusal = (typeof DIG_BRIEF_REFUSALS)[number] | PublicDigRefusalCause;
const isDigBriefRefusal = (code: string | null): code is (typeof DIG_BRIEF_REFUSALS)[number] => code !== null && (DIG_BRIEF_REFUSALS as readonly string[]).includes(code);

const WAITING: DigBriefState = Object.freeze({ kind: "WAITING" });
const NONE: DigBriefState = Object.freeze({ kind: "NONE" });

/**
 * One brief read, bounded by DIG_BRIEF_PAGE_WAIT_MS. A card someone is digging or has dug, and a dig on the private copy that Start would
 * refuse for good (DIG_BRIEF_REFUSALS), is REFUSED (the dig would be refused too); any other refusal (one that may pass, as "try again"),
 * failure or wait past the bound is NONE. `boxId`: the dig box it is written for (lib/v4/beforeStartId.ts).
 */
export async function readDigBrief(request: DigBriefRequest, signal: AbortSignal,
  read: (request: DigBriefRequest, signal: AbortSignal) => Promise<DigBriefResponse> = (asked, stop) => contractClient.digBrief(asked, stop),
  boxId?: string): Promise<DigBriefState> {
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, DIG_BRIEF_PAGE_WAIT_MS);
  // A server of a release before reads the brief's request strictly and refuses a member it does not know as malformed: the same request then
  // goes again without the box's id, and once more without `reads_words_ref`, when its brief comes in the older shape (no signed lines, so
  // the dig's question counts as the person's).
  const { reads_words_ref: _reads, ...older } = request;
  void _reads;
  const readOnce = (): Promise<DigBriefResponse> => asServersKnowIt<DigBriefRequest, DigBriefResponse>(
    [saying(request, boxId), request, older as DigBriefRequest], (shape) => read(shape, controller.signal));
  try {
    const answer = await Promise.race([readOnce(), new Promise<null>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve(null), { once: true });
    })]);
    return answer?.source === "AI" ? Object.freeze({ kind: "READY", brief: answer.brief, candidatePaths: answer.candidate_paths ?? null,
      wordsRef: answer.words_ref ?? null }) : NONE;
  } catch (failure) {
    const cause = publicDigRefusalCauseOf(failure);
    if (cause !== null) return Object.freeze({ kind: "REFUSED", code: cause });
    if (failure instanceof ContractHttpError && (failure.status === 409 || failure.status === 403) && isDigBriefRefusal(failure.serverCode)) {
      return Object.freeze({ kind: "REFUSED", code: failure.serverCode });
    }
    return NONE;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

/**
 * The brief for `request` (null: none is asked), read once per point while the brief is on screen. `round`: a new number asks the same
 * request again (the brief already read was found out of date at Start). `box`: the box's key (digBoxKey), whose id the read says. `keptAt`:
 * the same key where this tab keeps the box (lib/v4/digKept.ts): a brief it already has is shown and nothing is asked, also after a reload;
 * one that comes is kept with it.
 */
export function useDigBrief(request: DigBriefRequest | null,
  read?: (request: DigBriefRequest, signal: AbortSignal) => Promise<DigBriefResponse>, round = 0, box?: string, keptAt?: string): DigBriefState {
  const key = request === null ? null : `${String(round)}|${JSON.stringify(request)}`;
  const [state, setState] = useState<Readonly<{ key: string | null; state: DigBriefState }>>({ key: null, state: WAITING });
  useEffect(() => {
    if (key === null) return undefined;
    const controller = new AbortController();
    const asked = JSON.parse(key.slice(key.indexOf("|") + 1)) as DigBriefRequest;
    const show = (): boolean => {
      const ready = keptAt === undefined ? null : digBriefKept(keptAt, asked);
      if (ready !== null) setState({ key, state: ready });
      return ready !== null;
    };
    const ask = (): void => {
      if (controller.signal.aborted || show()) return;
      void readDigBrief(asked, controller.signal, read, box === undefined ? undefined : digBoxId(box)).then((next) => {
        if (controller.signal.aborted) return;
        if (keptAt !== undefined && next.kind === "READY") keepDigBrief(keptAt, asked, next);
        setState({ key, state: next });
      });
    };
    if (show()) return undefined;
    setState({ key, state: WAITING });
    // What this tab kept over a reload may still be on its way: a brief it holds is never asked for again.
    const back = keptAt === undefined ? null : digKeptBack();
    if (back === null) ask();
    else void back.then(ask);
    return () => controller.abort();
    // `read` is a test's stand-in, fixed for the page's life; the box is the request's own.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, keptAt]);
  return key === null ? NONE : state.key === key ? state.state : WAITING;
}

/**
 * An AI was asked for something of this dig before it is sent, and that was counted: its brief was written, or picks were put together
 * into one path (its question is asked for at once; the words may still be on their way when the dig goes).
 */
export function countedBeforeDig(brief: DigBriefChoice | undefined, paths: StartPaths | undefined): boolean {
  return brief?.made === true || (paths?.paths.some((path) => path.members.length > 1) ?? false);
}

/** What the person wrote in the brief a dig was started from: the question as they changed it, then their own answers. */
export function typedInBrief(brief: DigBriefChoice | undefined): readonly DigTypedWords[] {
  if (brief === undefined) return [];
  const [first, ...rest] = brief.ownWords;
  if (first === undefined) return [];
  // The changed question, when there is one, is the first of the brief's own words (components/v4/V4DigBrief.tsx).
  const { ownQuestion } = brief;
  const changed = { of: "QUESTION" as const, text: first, ...(ownQuestion === undefined ? {} : { own: ownQuestion }) };
  return [first === brief.question ? changed : { of: "ANSWER" as const, text: first }, ...rest.map((text) => ({ of: "ANSWER" as const, text }))];
}

/**
 * How wide, one path for each candidate: the dig's paths as the brief's route signed them, each one candidate (`candidate_no`, in the
 * brief's order) under its signed words and reference, so the server records each as the AI's suggestion. The width is the number of
 * candidates; the person chose it.
 */
export function candidateStartPaths(candidates: readonly DigBriefCandidatePath[]): StartPaths {
  return Object.freeze({ source: "DIG_PICKS" as const, width: candidates.length, chosen_by: "PERSON" as const,
    paths: candidates.map((path, at) => Object.freeze({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });
}
