import {
  LATE_WORK_CARRIER, PostgresLateWorkRunnerRepository, decryptLeasedContentForRun, encryptAttestedContentForRun,
  prepareLeasedContentEncryptionForRun, withRunContentLease, type CryptoEnvelope, type Pool
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import type { LateStoryPorts } from "./late-work.js";

/**
 * A late story's ports on the runner's own pool (0239): its rows, and its material sealed under the debate's own key and bound to
 * the story's answer id (carrier identity.late_work, the id as Postgres renders it, lower case), each inside the run's content lease.
 * Opening a debate whose private content is gone (erased) answers null.
 */
export function lateStoryPortsOf(pool: Pool, log: (event: string, detail: Record<string, unknown>) => void): LateStoryPorts {
  return Object.freeze({
    repository: new PostgresLateWorkRunnerRepository(pool),
    seal: (runId: string, answerId: string, material: unknown) => withRunContentLease(pool, [runId], async () => {
      const sealed = await encryptAttestedContentForRun(pool, runId, LATE_WORK_CARRIER, answerId.toLowerCase(), material);
      return sealed === null ? null : Object.freeze({ envelope: sealed.envelope, attestation: sealed.attestation });
    }),
    open: async (runId: string, answerId: string, envelope: unknown) => {
      try {
        return await withRunContentLease(pool, [runId], async () => {
          const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
          try {
            const value = decryptLeasedContentForRun<unknown>(leased, LATE_WORK_CARRIER, answerId.toLowerCase(), envelope as CryptoEnvelope, null);
            await leased.assertLive();
            return value;
          } finally {
            await leased.close();
          }
        });
      } catch (error) {
        if (error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED") return null;
        throw error;
      }
    },
    log
  });
}
