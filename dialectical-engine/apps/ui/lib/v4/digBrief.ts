"use client";

import { useEffect, useState } from "react";
import type { DigBrief, DigBriefRequest, DigBriefResponse } from "@debateai/contract";
import { contractClient } from "../api.js";
import type { DigTarget } from "./types.js";

/*
 * THE DIG BRIEF ON THE PAGE. Pressing "Dig here" on one point asks the server for the brief (POST /v1/asks/dig-brief): what the dig will
 * try to settle, written from the point and only what stands beside it. Nothing of the dig is spent before Start. The page names the point
 * only; the server reads its words. A brief that cannot be made (refused, failed, too slow) never blocks the dig: the page offers the
 * point's own words as the question instead.
 */

/** The page stops waiting for a brief after this: the server's own bound (20 s) plus 2 s, as the clarifying questions wait. */
export const DIG_BRIEF_PAGE_WAIT_MS = 22_000;

/**
 * The place the server reads for a dig of exactly one point: what would change the answer, an objection or a still-argued point (its map
 * id), or a whole path ("path:<id>"). Null for a dig of several points, or of picks the person shaped: those go as today, without a brief.
 */
export function briefPlaceOf(target: DigTarget): string | null {
  if (target.kind === "path") return `path:${target.path.id}`;
  if (target.kind === "open") return target.questions.length === 1 ? target.questions[0]!.id : null;
  const only = target.picks.length === 1 ? target.picks[0]! : null;
  return only?.kind === "OPEN" ? only.question.id : null;
}

/** The point's own words: the question the dig asks when no brief could be made, which the person may change. */
export function briefFallbackOf(target: DigTarget): string {
  if (target.kind === "path") return target.path.line;
  if (target.kind === "open") return target.questions[0]?.text ?? "";
  const only = target.picks[0];
  return only?.kind === "OPEN" ? only.question.text : "";
}

export type DigBriefState =
  | Readonly<{ kind: "WAITING" }>
  | Readonly<{ kind: "READY"; brief: DigBrief }>
  /** No brief: the page offers the point's own words. */
  | Readonly<{ kind: "NONE" }>;

const WAITING: DigBriefState = Object.freeze({ kind: "WAITING" });
const NONE: DigBriefState = Object.freeze({ kind: "NONE" });

/** One brief read, bounded by DIG_BRIEF_PAGE_WAIT_MS: any refusal, failure or wait past it is NONE. */
export async function readDigBrief(request: DigBriefRequest, signal: AbortSignal,
  read: (request: DigBriefRequest, signal: AbortSignal) => Promise<DigBriefResponse> = (asked, stop) => contractClient.digBrief(asked, stop)): Promise<DigBriefState> {
  const controller = new AbortController();
  const stop = (): void => controller.abort();
  signal.addEventListener("abort", stop, { once: true });
  const timer = setTimeout(stop, DIG_BRIEF_PAGE_WAIT_MS);
  try {
    const answer = await Promise.race([read(request, controller.signal), new Promise<null>((resolve) => {
      controller.signal.addEventListener("abort", () => resolve(null), { once: true });
    })]);
    return answer?.source === "AI" ? Object.freeze({ kind: "READY", brief: answer.brief }) : NONE;
  } catch {
    return NONE;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

/** The brief for `request` (null: none is asked), read once per point while the brief is on screen. */
export function useDigBrief(request: DigBriefRequest | null,
  read?: (request: DigBriefRequest, signal: AbortSignal) => Promise<DigBriefResponse>): DigBriefState {
  const key = request === null ? null : JSON.stringify(request);
  const [state, setState] = useState<Readonly<{ key: string | null; state: DigBriefState }>>({ key: null, state: WAITING });
  useEffect(() => {
    if (key === null) return undefined;
    const controller = new AbortController();
    setState({ key, state: WAITING });
    void readDigBrief(JSON.parse(key) as DigBriefRequest, controller.signal, read).then((next) => {
      if (!controller.signal.aborted) setState({ key, state: next });
    });
    return () => controller.abort();
    // `read` is a test's stand-in, fixed for the page's life.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return key === null ? NONE : state.key === key ? state.state : WAITING;
}
