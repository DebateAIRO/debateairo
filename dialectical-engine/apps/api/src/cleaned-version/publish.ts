import { CLEANED_VERSION_CARRIERS, type CleanedVersionCurrent, type PostgresCleanedVersionRepository } from "@debateai/db";
import type { PublicDebate } from "@debateai/contract";
import type { RefusedKind } from "../publication-check/check.js";
import { cleanedCopyOf, markOf } from "./page.js";
import { joinedRefusals, openProposal, type CleanableCopy, type CleanedVersionSweepDeps, type KeptVersion } from "./prepare.js";

/*
 * WHERE MAKE PUBLIC AND THE CLEANED VERSION MEET (publications.ts publishRequestedDebate). A press is bound to one digest: the debate's own
 * copy, or the cleaned copy the person said yes to. For the second the whole copy is swapped before the check reads it, so what is checked,
 * sealed and shown is the cleaned copy alone; the original is in none of it.
 */

/** The cleaned copy a press is bound to. `mark`: places and codes only. */
export type AgreedVersion = Readonly<{ proposalId: string; debate: PublicDebate; copyDigest: string; cleanedDigest: string; mark: ReturnType<typeof markOf>;
  refused: CleanedVersionCurrent["refused"]; possiblyIllegal: boolean }>;
export type CleanedVersionAtPublish = Readonly<{
  /** Read before the copy is built: a debate that moves while it is built is then found out. */
  stand(): Promise<string | null>;
  /** The cleaned copy with this very digest, made from this copy, that the person said yes to; null: there is none. */
  agreed(copy: CleanableCopy, digest: string): Promise<AgreedVersion | null>;
  /** The check refused this copy, or the cleaned one (`of`): the site prepares a version. It never fails: the refusal stands either way. */
  refused(copy: CleanableCopy, debateStand: string | null, refused: readonly RefusedKind[], possiblyIllegal: boolean, of: AgreedVersion | null): Promise<void>;
}>;

export function cleanedVersionAtPublish(deps: Readonly<{ runId: string; proposals: Pick<PostgresCleanedVersionRepository, "readStand" | "readCurrent" | "begin">;
  open: CleanedVersionSweepDeps["open"]; wake: () => void; log?: (event: string, detail: Readonly<Record<string, unknown>>) => void }>): CleanedVersionAtPublish {
  const { runId } = deps;
  return Object.freeze({
    // Only a refusal needs it, and it must never keep a debate from going public.
    stand: () => deps.proposals.readStand(runId).catch(() => null),
    async agreed(copy: CleanableCopy, digest: string) {
      const kept = await deps.proposals.readCurrent(runId);
      if (kept === null || kept.changed || kept.state !== "ACCEPTED" || kept.accepted_digest !== digest || kept.copy_digest !== copy.digest || kept.content === null) return null;
      const { version } = await deps.open(runId, CLEANED_VERSION_CARRIERS.proposal, kept.proposal_id, kept.content) as KeptVersion;
      const debate = cleanedCopyOf(copy.debate, version);
      if (debate === null || copy.digestOf(debate) !== digest) return null;
      return Object.freeze({ proposalId: kept.proposal_id, debate, copyDigest: copy.digest, cleanedDigest: digest, mark: markOf(version), refused: kept.refused,
        possiblyIllegal: kept.possibly_illegal });
    },
    async refused(copy: CleanableCopy, debateStand: string | null, refused: readonly RefusedKind[], possiblyIllegal: boolean, of: AgreedVersion | null) {
      try {
        if (debateStand === null || refused.length === 0) return;
        const begun = await openProposal(deps.proposals, { ...copy, runId, debateStand,
          ...(of === null ? { refused, possiblyIllegal } : { refusedVersion: of.cleanedDigest, refused: joinedRefusals(of.refused, refused), possiblyIllegal: possiblyIllegal || of.possiblyIllegal }) });
        deps.log?.("CLEANED_VERSION_ASKED", { runId, outcome: begun.outcome });
        if (begun.outcome === "NEW" || begun.outcome === "RESUMED") deps.wake();
      } catch (error) {
        try { deps.log?.("CLEANED_VERSION_NOT_ASKED", { runId, code: error instanceof Error ? error.name : "UNTYPED" }); } catch { /* A failing log sink costs nothing. */ }
      }
    }
  });
}
