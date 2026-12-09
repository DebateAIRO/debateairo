import {
  LATE_WORK_CARRIER, PostgresLateWorkRunnerRepository, decryptLeasedContentForRun, encryptAttestedContentForRun,
  prepareLeasedContentEncryptionForRun, withRunContentLease, type CryptoEnvelope, type Pool
} from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { lateSiteShareOf, type LateChargedAttempt, type LateStoryPorts } from "./late-work.js";
import { waiveRedoneCalls } from "./run-replay.js";

/**
 * A late story's ports on the runner's own pool (0242): its rows, and its material sealed under the debate's own key and bound to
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

/**
 * The sources a person is charged for (packages/budget's owner reader, and a public report's writer through its own charge): never a call
 * sent and never answered (`*_UNANSWERED`), which no person pays, so such an attempt is neither the person's first call at a step nor
 * makes a later answered one a repeat.
 */
const PERSON_SOURCES = "'RUN','STORY','PATH_REWRITE','INVESTIGATION_REPORT','PATH_CLIMB','ANSWER_UPDATE','CONTRIBUTION_CHECK','PUBLIC_REPORT'";

/**
 * A late item's charged attempts, in ledger order: every model call of its first write (`base`) and of its later tries (`<base>:try-<n>`)
 * on the run, with what each was charged (only attempts charged more than nothing).
 */
export async function readLateChargedAttempts(pool: Pick<Pool, "query">, runId: string, base: string): Promise<readonly LateChargedAttempt[]> {
  const rows = await pool.query<{ subject_item_id: string; call_site_key: string; attempt_id: string; charge_micros: string }>(
    `SELECT entry.subject_item_id, entry.call_site_key, entry.attempt_id::text,
            (SELECT sum(spend.charge_micros) FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id
              AND spend.spend_source IN (${PERSON_SOURCES}))::text AS charge_micros
       FROM ledger.ledger_entry AS entry
      WHERE entry.run_id = $1 AND entry.action_kind = 'MODEL_CALL' AND entry.attempt_id IS NOT NULL
        AND (entry.subject_item_id = $2 OR left(entry.subject_item_id, length($2) + 5) = $2 || ':try-')
        AND EXISTS (SELECT 1 FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id
          AND spend.charge_micros > 0 AND spend.spend_source IN (${PERSON_SOURCES}))
      ORDER BY entry.sequence`, [runId, base]);
  return Object.freeze(rows.rows.filter((row) => row.subject_item_id === base || /^:try-[1-9][0-9]{0,3}$/u.test(row.subject_item_id.slice(base.length)))
    .map((row) => Object.freeze({ subject: row.subject_item_id, callSiteKey: row.call_site_key, attemptId: row.attempt_id,
      chargeMicros: Number(row.charge_micros ?? 0) })));
}

/**
 * Hands the site its share of a late item's calls so far (late-work.ts `lateSiteShareOf`, through 0165's call waiver, each attempt once):
 * what it was charged, whether written now or before.
 */
export async function settleLateSiteShare(pool: Pick<Pool, "query">, runId: string, base: string): Promise<number> {
  const site = lateSiteShareOf(base, await readLateChargedAttempts(pool, runId, base));
  const ids = [...new Set(site.map((attempt) => attempt.attemptId))];
  for (let at = 0; at < ids.length; at += 1000) await waiveRedoneCalls(pool, runId, ids.slice(at, at + 1000));
  return site.reduce((sum, attempt) => sum + attempt.chargeMicros, 0);
}
