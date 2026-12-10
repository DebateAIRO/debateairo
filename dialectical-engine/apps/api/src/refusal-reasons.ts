import type { AnswerContribution, PublicRefusalGround, PublicRefusalReason } from "@debateai/contract";
import type { OwnDigCheckRounds, OwnDigRefusal, PublicContributionRefusalReason, RefusalRecord } from "@debateai/db";
import { exhaustive } from "@debateai/kernel";

/*
 * Migration 0206: why an automated check kept something of a person's off a public page, told to that person alone, from the codes the
 * check kept (never its text). The publication check's record names the content rules by 1 and 2 and the personal-details rule by 3,
 * and its ground says what the check itself told the person on a paid press: a ground of the content rule (TERMS or
 * TERMS_AND_POSSIBLY_ILLEGAL) stands for every part refused or doubted under rule 1 or 2 or under no named rule
 * (apps/api/src/publication-check/check.ts), PERSONAL_DATA for parts under rule 3 alone. The runner's own check of a dig names one reason.
 */

/** A publication check record's codes as the person is told them; undefined when there is no BLOCK or UNSURE record to tell from. */
export function reasonOfRecord(record: RefusalRecord | null | undefined): PublicRefusalReason | undefined {
  if (record === null || record === undefined || (record.outcome !== "BLOCK" && record.outcome !== "UNSURE")) return undefined;
  const rules = record.rules ?? [];
  const grounds: PublicRefusalGround[] = [];
  if (rules.includes(3) || record.ground === "PERSONAL_DATA") grounds.push("PERSONAL_DATA");
  if (rules.includes(1) || rules.includes(2) || record.ground === "TERMS" || record.ground === "TERMS_AND_POSSIBLY_ILLEGAL") grounds.push("CONTENT");
  // A BLOCK record gathers the rules of every part the check refused or only doubted (check.ts), and cannot tell them apart: it never
  // says which ground was found, only that the check refused or could not confirm. An UNSURE record holds doubts alone.
  return { grounds, certainty: record.outcome === "UNSURE" ? "DOUBTED" : "REFUSED_OR_DOUBTED" };
}

/** The runner's contribution check's reason as the person is told it: UNSURE is a doubt that names no rule. */
export function reasonOfRunnerCheck(reason: PublicContributionRefusalReason): PublicRefusalReason {
  switch (reason) {
    case "CONTENT": return { grounds: ["CONTENT"], certainty: "REFUSED" };
    case "PERSONAL": return { grounds: ["PERSONAL_DATA"], certainty: "REFUSED" };
    case "OFF_TOPIC": return { grounds: ["OFF_TOPIC"], certainty: "REFUSED" };
    case "UNSURE": return { grounds: [], certainty: "DOUBTED" };
    default: return exhaustive(reason);
  }
}

/** One refusal row of the person's own: the runner's reason when it gave one, else the publication check's record. */
export function reasonOfRefusal(row: OwnDigRefusal): PublicRefusalReason | undefined {
  return row.reason !== null ? reasonOfRunnerCheck(row.reason) : reasonOfRecord(row);
}

/**
 * Several refusals of one part told as one: every ground any of them named. Refused only when every one was a refusal on its grounds, a doubt
 * only when every one was a doubt; any other mix is "refused or could not confirm", so no ground that was only doubted is told as found.
 * Undefined when none of them has known codes.
 */
export function mergedReason(reasons: readonly (PublicRefusalReason | undefined)[]): PublicRefusalReason | undefined {
  const known = reasons.filter((reason): reason is PublicRefusalReason => reason !== undefined);
  if (known.length === 0) return undefined;
  const order: readonly PublicRefusalGround[] = ["PERSONAL_DATA", "CONTENT", "OFF_TOPIC"];
  const named = new Set(known.flatMap((reason) => reason.grounds));
  const certainty = known.every((reason) => reason.certainty === "DOUBTED") ? "DOUBTED"
    : known.every((reason) => reason.certainty === "REFUSED") ? "REFUSED" : "REFUSED_OR_DOUBTED";
  return { grounds: order.filter((ground) => named.has(ground)), certainty };
}

/**
 * A dig's own contribution with why it was kept private (beside KEPT_PRIVATE only) and what it changed above itself that the page's check
 * kept off (beside an allowed one), from 0206's rows of that dig. Nothing is added when there is nothing to say.
 */
export function withRefusals(contribution: AnswerContribution, digRunId: string, rows: readonly OwnDigRefusal[]): AnswerContribution {
  const own = rows.filter((row) => row.dig_run_id.toLowerCase() === digRunId.toLowerCase());
  const refused = own.find((row) => row.part === "CONTRIBUTION");
  const why = contribution.state === "KEPT_PRIVATE" && refused !== undefined ? reasonOfRefusal(refused) : undefined;
  const keptOff = (["PATH", "MAIN_ANSWER"] as const).flatMap((part) => {
    const parts = own.filter((row) => row.part === part);
    if (parts.length === 0) return [];
    const reason = mergedReason(parts.map(reasonOfRefusal));
    return [reason === undefined ? { part } : { part, refusal: reason }];
  });
  // What was kept off above an allowed dig is told only while the dig itself is on the page, or off it for a review.
  const above = contribution.state === "ON_THE_PAGE" || contribution.state === "OFF_THE_PAGE_FOR_REVIEW" ? keptOff : [];
  return { ...contribution, ...(why === undefined ? {} : { refusal: why }), ...(above.length === 0 ? {} : { kept_off: above }) };
}

/**
 * Migration 0249: a dig refused again after its owner sent a version keeps 0206's row of its first refusal; the reason the person is told
 * is its newest round's. Each round's verdict and reason stay in the dig's rounds as the record of the version it judged.
 */
export function withNewestRoundReason(rows: readonly OwnDigRefusal[], digRunId: string, rounds: OwnDigCheckRounds | null): readonly OwnDigRefusal[] {
  const newest = rounds?.verdicts.at(-1);
  if (newest === undefined || newest.round < 2 || newest.verdict !== "REFUSED" || newest.reason === null) return rows;
  const reason = newest.reason;
  return rows.map((row) => row.dig_run_id.toLowerCase() === digRunId.toLowerCase() && row.part === "CONTRIBUTION" ? { ...row, reason } : row);
}
