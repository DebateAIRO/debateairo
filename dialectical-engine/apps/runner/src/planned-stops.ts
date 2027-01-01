// apps/runner/src/planned-stops.ts
/**
 * THE STOPS THAT END A RUNNING COPY AS PLANNED. The debate is held in the database, nothing of it is marked as failed, and a later copy goes
 * on with it. Every place that has to tell such a stop from a failure reads this one list: a stop that one of them did not know would be
 * recorded as the debate's failure, or taken for the failure of one AI and gone over.
 *
 * A new stop of this kind is added here, once. The codes a failure may be recorded under (recorded-codes.ts) and the diagnostic alphabets of
 * the runner and of the API are plain lists of words that other programs read as text, so its code is written there too:
 * tests/unit/planned-stops.test.ts fails until it is.
 *
 * A debate that went back in line (./back-in-line.ts) is not of this kind: its job is gone, so there is no claim to give back.
 */
import { TypedDomainError } from "@debateai/kernel";
import { RUN_MONTH_PAUSED } from "./month-pause.js";

/** `result`: what the task answers for a copy that ended so, and the name of its journal line. */
export const PLANNED_STOPS = Object.freeze([
  // The debate reached the month's limit and is held until its person presses Continue (./month-pause.ts).
  Object.freeze({ code: RUN_MONTH_PAUSED, result: "MONTH_PAUSED" } as const)
]);

export type PlannedStop = (typeof PLANNED_STOPS)[number];
export type PlannedStopResult = PlannedStop["result"];

export const PLANNED_STOP_CODES: readonly string[] = Object.freeze(PLANNED_STOPS.map((stop) => stop.code));

/** The planned stop this error is, or null. */
export function plannedStopOf(error: unknown): PlannedStop | null {
  return error instanceof TypedDomainError ? PLANNED_STOPS.find((stop) => stop.code === error.code) ?? null : null;
}

export function isPlannedStop(error: unknown): boolean {
  return plannedStopOf(error) !== null;
}

/** Whether a copy that answered `kind` ended by a planned stop: its debate is held, and a later copy goes on. */
export function isPlannedStopResult(kind: string): kind is PlannedStopResult {
  return PLANNED_STOPS.some((stop) => stop.result === kind);
}
