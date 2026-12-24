import { randomUUID } from "node:crypto";
import type { Answer } from "@debateai/contract";
import { PostgresModelSpendStore } from "@debateai/budget";
import {
  PostgresCleanedVersionRepository, decryptContentForRun, encryptAttestedContentForRun, isRunContentLeaseHeld, publishWithCleanedMark, withRunContentLease, type Pool
} from "@debateai/db";
import { previewModelRow } from "@debateai/providers";
import type { PublicationContentCheck, PublicationJudgePort } from "../publication-check/check.js";
import { ownCheckCalls } from "../publication-check/own-calls.js";
import type { PostgresPublicationApplication } from "../publications.js";
import type { PublishRequestTryDeps } from "../publish-request-try.js";
import type { StartGates } from "../start-step/gates.js";
import { createCleanedVersionSweep, type CleanedVersionSweep, type CleanedVersionSweepDeps } from "./prepare.js";
import { cleanedVersionAtPublish } from "./publish.js";

/*
 * The cleaned version's pieces over the site's own database, AIs and gates, for the API process and for the owner's trial of it. Every pool
 * here is the API's outside any request (its system login).
 */

/** Sealed and opened under the debate's own key; null when the debate keeps no sealed texts. */
export const cleanedTextsOf = (pool: Pool): Pick<CleanedVersionSweepDeps, "seal" | "open"> => ({
  seal: (runId, carrier, id, value) => withRunContentLease(pool, [runId], async () => {
    const sealed = await encryptAttestedContentForRun(pool, runId, carrier, id, value);
    return sealed === null ? null : { envelope: sealed.envelope, attestation: sealed.attestation };
  }),
  open: (runId, carrier, id, content) => decryptContentForRun<unknown>(pool, runId, carrier, id, content, null)
});

/** The company of an AI: two of one company are not two opinions. */
const companyOf = (modelId: string): string => previewModelRow(modelId)?.maker ?? modelId;

export type CleanedVersionSweepWiring = Readonly<{
  pool: Pool;
  publications: Pick<PostgresPublicationApplication, "cleanableCopy">;
  /** The rules for the calls the server makes by itself; null where the site has no gates. */
  gates: StartGates | null;
  judge: () => PublicationJudgePort | null; backupJudges: readonly PublicationJudgePort[];
  contentCheck(over: Readonly<{ judge: () => PublicationJudgePort | null; backups: readonly PublicationJudgePort[]; allowedBefore: ReadonlySet<string>;
    allowed: (key: string) => void }>): PublicationContentCheck;
  withContentLease<T>(runId: string, use: () => Promise<T>): Promise<T>;
  readAnswer(runId: string, ownerRef: string): Promise<Answer | null>;
  current?: () => boolean;
  log?: (event: string, detail: Readonly<Record<string, unknown>>) => void;
  now?: () => Date;
}>;

export function cleanedVersionSweepOf(wiring: CleanedVersionSweepWiring): CleanedVersionSweep {
  const { pool } = wiring;
  return createCleanedVersionSweep({
    proposals: new PostgresCleanedVersionRepository(pool), ...cleanedTextsOf(pool),
    copyOf: ({ runId, userId, ownerRef, answerId, answerVersion }) => {
      if (isRunContentLeaseHeld()) throw new TypeError("CLEANED_VERSION_UNDER_CONTENT_LEASE");
      return wiring.publications.cleanableCopy({ runId, answerId, answerVersion, owner: { userId, ownerRef },
        lease: { run: (use) => wiring.withContentLease(runId, use), readAnswer: () => wiring.readAnswer(runId, ownerRef) } });
    },
    ais: (mine) => {
      const judge = wiring.judge();
      // Without the first AI the check itself does not run (its switch is off): nothing is asked, and the version waits with it.
      const all = judge === null ? [] : [judge, ...wiring.backupJudges];
      const calls = wiring.gates === null ? null : ownCheckCalls(wiring.gates, mine);
      return { ports: calls === null ? all : calls.publication(all), mayAsk: async () => calls === null || await calls.anyOpen(all.map((port) => port.modelId)) };
    },
    companyOf: (port) => companyOf(port.modelId),
    contentCheck: (ports, earlier) => wiring.contentCheck({ judge: () => ports[0] ?? null, backups: ports.slice(1), ...earlier }),
    chargeOf: ({ modelId, inputTokens, outputTokens }) => {
      const price = previewModelRow(modelId);
      return price === undefined ? 0 : Math.ceil(inputTokens * Number(price.inputUsdPerM) + outputTokens * Number(price.outputUsdPerM));
    },
    // The site's share stands under the safety check's source, which no person's quota counts.
    recordSpend: ({ runId, payer, providerRef, chargeMicros, inputTokens, outputTokens }) => new PostgresModelSpendStore(pool).recordSpend({
      spendId: randomUUID(), spendSource: payer === "PERSON" ? "CONTRIBUTION_CHECK" : "SYNTHESIS_CHECK", runId, providerRef,
      chargedOn: (wiring.now?.() ?? new Date()).toISOString().slice(0, 10), chargeMicros, inputTokens, outputTokens }),
    ...(wiring.current === undefined ? {} : { current: wiring.current }), ...(wiring.log === undefined ? {} : { log: wiring.log })
  });
}

/** What Make public's tries need of it. */
export const cleanedVersionForPublish = (pool: Pool, wake: () => void, log: (event: string, detail: Readonly<Record<string, unknown>>) => void): NonNullable<PublishRequestTryDeps["cleanedVersion"]> => {
  const proposals = new PostgresCleanedVersionRepository(pool), { open } = cleanedTextsOf(pool);
  return Object.freeze({
    of: (runId: string) => cleanedVersionAtPublish({ runId, proposals, open, wake, log }),
    publish: (cleaned, publish) => publishWithCleanedMark(pool, publish, cleaned)
  });
};
