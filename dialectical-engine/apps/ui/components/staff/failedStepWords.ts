import type { FailedDigStep } from "@debateai/contract";
import { t, type MessageCatalog } from "../../lib/i18n/translate.js";
import { ofOtherCompanies } from "../../lib/modelCompany.js";
import { formatDollars } from "../../lib/teamLimitApi.js";

/*
 * What a row of the Team page's "Failed steps" says, and which writer and checker "Try again with…" offers: pure functions over the
 * row the server gave, kept beside FailedStepsPanel so the panel only draws.
 */
const K = "staff.failedSteps";

/**
 * The step a level row is about, in words: the dig's own write-back (step 0; on a private dig, which has no page, its own rewrite), the
 * level above it, or how many levels above.
 */
export function stepName(step: number, catalog: MessageCatalog, privateDig = false): string {
  if (step <= 0) return t(catalog, privateDig ? `${K}.step.rewrite` : `${K}.step.own`);
  if (step === 1) return t(catalog, `${K}.step.above`);
  return t(catalog, `${K}.step.higher`, { level: String(step) });
}

/** One level row: its step named, the attempt, how it ended, its code only when there is one, and who wrote and checked. */
export function levelLine(level: FailedDigStep["levels"][number], catalog: MessageCatalog, model: (ref: string | null) => string, privateDig = false): string {
  // A turn of a version the dig's owner sent after a refusal (0249) names its round.
  const step = level.round === undefined ? stepName(level.step, catalog, privateDig) : t(catalog, `${K}.step.round`, { round: String(level.round) });
  const values = { step, attempt: String(level.attempt), outcome: level.outcome, writer: model(level.writer), checker: model(level.checker) };
  return level.failure_code === null ? t(catalog, `${K}.levelNoCode`, values) : t(catalog, `${K}.level`, { ...values, code: level.failure_code });
}

/** A failed main-answer version, with its code only when there is one. */
export function answerLine(code: string | null, catalog: MessageCatalog): string {
  return code === null ? t(catalog, `${K}.answerNoCode`) : t(catalog, `${K}.answer`, { code });
}

/** What the dig's last step was charged, by kind, each amount as the Team page's spending groups write one ("PATH_CLIMB $0.42"). */
export function chargedLine(charged: FailedDigStep["charged"], locale: string): string {
  return Object.entries(charged).map(([kind, micros]) => `${kind} ${formatDollars(locale, micros)}`).join(", ") || formatDollars(locale, 0);
}

/** An attempt of this dig the runner has not ended yet (null: none). */
export function openAttempt(step: FailedDigStep): FailedDigStep["attempts"][number] | null {
  return step.attempts.find((attempt) => attempt.ended_at === null) ?? null;
}

/** Why neither "Try again" can be pressed on this row, in words; null while they can. */
export function retryBlockedLine(step: FailedDigStep, catalog: MessageCatalog): string | null {
  const open = openAttempt(step);
  if (open !== null) return t(catalog, `${K}.attemptOpen`, { attempt: String(open.attempt) });
  if (1 + step.attempts.length >= 3) return t(catalog, `${K}.noAttemptLeft`);
  return null;
}

/** The checkers the dig's panel offers beside `writer`: every model of another company. */
export function checkersFor(panel: readonly string[], writer: string): readonly string[] {
  return panel.filter((ref) => ofOtherCompanies(writer, ref));
}

/** The writers the dig's panel offers: each one that has at least one checker of another company. */
export function writersOf(panel: readonly string[]): readonly string[] {
  return panel.filter((ref) => checkersFor(panel, ref).length > 0);
}

/**
 * The pair "Try again with…" opens on: the dig's own writer and checker (its newest level that names both, from its panel) when they are
 * of different companies; else the first writer of the panel with its first checker; null when the panel holds no such pair.
 */
export function firstPair(step: FailedDigStep): Readonly<{ writerRef: string; checkerRef: string }> | null {
  const own = [...step.levels].reverse().find((level) => level.writer !== null && level.checker !== null);
  if (own !== undefined && step.panel.includes(own.writer!) && step.panel.includes(own.checker!) && ofOtherCompanies(own.writer!, own.checker!)) {
    return { writerRef: own.writer!, checkerRef: own.checker! };
  }
  const writer = writersOf(step.panel)[0];
  return writer === undefined ? null : { writerRef: writer, checkerRef: checkersFor(step.panel, writer)[0]! };
}

/** The checker kept when the writer changes: the one chosen while it is still of another company, else the first that is. */
export function checkerAfter(panel: readonly string[], writer: string, checker: string | null): string | null {
  const offered = checkersFor(panel, writer);
  return checker !== null && offered.includes(checker) ? checker : offered[0] ?? null;
}
