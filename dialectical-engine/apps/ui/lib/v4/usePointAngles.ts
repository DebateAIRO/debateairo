"use client";

import { useCallback, useMemo, useState } from "react";
import type { DigSuggestion } from "@debateai/contract";
import {
  pointAnglesMax, pointAnglesOf, pointAnglesStart, pointDigTarget, togglePointAngle, type V4PlanTier
} from "./suggestions.js";
import type { DigTarget, V4Map, V4OpenQuestion, V4Path } from "./types.js";

/*
 * The angles of a point the person is about to dig (lib/v4/suggestions.ts says the rule): which are ticked, per point, kept
 * by the page so the panel's dig button and the phone's pinned bar dig the same thing. The first angle starts ticked; a
 * point the person never touched follows that rule whatever the answer serves next. Kept in memory for this page only.
 */

export type V4PointAngles = Readonly<{
  path: V4Path | null;
  angles: readonly DigSuggestion[];
  chosen: readonly string[];
  /** The most the person may tick on this plan. */
  most: number;
  /** What the point's dig button digs with these ticks. */
  target: DigTarget;
}>;

export type V4PointAngleChoice = Readonly<{
  of: (question: V4OpenQuestion) => V4PointAngles;
  toggle: (question: V4OpenQuestion, suggestionId: string) => void;
}>;

/** The ticks the person left on `angles`, or the first angle when they never touched this point; ids no longer offered drop out. */
export function pointAnglesChosen(touched: readonly string[] | undefined, angles: readonly DigSuggestion[]): readonly string[] {
  if (touched === undefined) return pointAnglesStart(angles);
  const offered = new Set(angles.map((angle) => angle.suggestion_id));
  return Object.freeze(touched.filter((id) => offered.has(id)));
}

export function usePointAngles(input: Readonly<{ map: V4Map | null; planTier: V4PlanTier; canDig: boolean }>): V4PointAngleChoice {
  const { map, planTier, canDig } = input;
  const [touched, setTouched] = useState<ReadonlyMap<string, readonly string[]>>(() => new Map());
  const most = pointAnglesMax(planTier);
  const of = useCallback((question: V4OpenQuestion): V4PointAngles => {
    const path = question.pathId === null ? null : map?.paths.find((candidate) => candidate.id === question.pathId) ?? null;
    // At the deepest level nothing can be dug, so no angle is offered.
    const angles = canDig ? pointAnglesOf(question, path) : Object.freeze([]);
    const chosen = pointAnglesChosen(touched.get(question.id), angles);
    return Object.freeze({ path, angles, chosen, most, target: pointDigTarget(question, path, angles, chosen) });
  }, [map, canDig, touched, most]);
  const toggle = useCallback((question: V4OpenQuestion, suggestionId: string): void => {
    const now = of(question);
    setTouched((previous) => new Map(previous).set(question.id, togglePointAngle(now.chosen, suggestionId, now.most)));
  }, [of]);
  return useMemo(() => Object.freeze({ of, toggle }), [of, toggle]);
}
