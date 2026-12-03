import type { DigTarget } from "./types.js";

/*
 * Which dig has a brief: a dig of exactly one point. Kept apart from the brief's read (./digBrief.ts), so the dig's own rules (./digRetry.ts)
 * can ask it without the page's server client.
 */

/**
 * The place the server reads for a dig of exactly one point: what would change the answer, an objection or a still-argued point (its map
 * id), a narrower point a dig left open (the server's "open:<path ref>"), or a whole path ("path:<id>"). Null for a dig of several points,
 * or of picks the person shaped: those go as today, without a brief.
 */
export function briefPlaceOf(target: DigTarget): string | null {
  if (target.kind === "path") return `path:${target.path.id}`;
  if (target.kind === "open") return target.questions.length === 1 ? target.questions[0]!.stillOpen?.place ?? target.questions[0]!.id : null;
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

