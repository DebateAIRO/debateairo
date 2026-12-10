import { decryptLeasedContentForRun, prepareLeasedContentEncryptionForRun, type Pool } from "@debateai/db";
import { CryptoAuthenticationError, type CryptoEnvelope } from "@debateai/crypto";
import { TypedDomainError } from "@debateai/kernel";
import type { ExportDecryptors } from "./snapshot.js";

const erased = (error: unknown): boolean => error instanceof TypedDomainError && error.code === "PRIVATE_CONTENT_ERASED";

/**
 * The export's opener of one debate's dig records: as runContentOpener, in one lease, but record by record. A record whose
 * envelope does not authenticate under its run's key (a damaged or wrongly bound value) answers `{ opened: false }`, and the
 * others of the run still open. A run whose private content is erased answers null. Any other failure, a database or key-store
 * fault among them, fails the export: it is marked FAILED, and the person can ask for a new one (a failed export does not count
 * against the daily limit).
 */
export function runRecordsOpener(pool: Pool): NonNullable<ExportDecryptors["openRunRecords"]> {
  return async (runId, items) => {
    let leased: Awaited<ReturnType<typeof prepareLeasedContentEncryptionForRun>>;
    try {
      leased = await prepareLeasedContentEncryptionForRun(pool, runId);
    } catch (error) {
      if (erased(error)) return null;
      throw error;
    }
    try {
      const results = items.map((item) => {
        try {
          return { opened: true as const, value: decryptLeasedContentForRun<unknown>(leased, item.carrier, item.primaryKey, item.envelope as CryptoEnvelope, null) };
        } catch (error) {
          if (error instanceof CryptoAuthenticationError) return { opened: false as const };
          throw error;
        }
      });
      await leased.assertLive();
      return results;
    } catch (error) {
      if (erased(error)) return null;
      throw error;
    } finally {
      await leased.close();
    }
  };
}

/**
 * The export's opener of one debate's web values (0132): every envelope under the run's key, inside one private-content
 * lease on the runtime pool that carries the content cipher (main.ts `pool`), as the owner's reads open them. A debate
 * whose private content is erased meanwhile answers null (exported UNRECOVERABLE), as the publication review's reader
 * does; every other failure fails the export.
 */
export function runContentOpener(pool: Pool): ExportDecryptors["openRunContent"] {
  return async (runId, items) => {
    let leased: Awaited<ReturnType<typeof prepareLeasedContentEncryptionForRun>>;
    try {
      leased = await prepareLeasedContentEncryptionForRun(pool, runId);
    } catch (error) {
      if (erased(error)) return null;
      throw error;
    }
    try {
      const values = items.map((item) =>
        decryptLeasedContentForRun<unknown>(leased, item.carrier, item.primaryKey, item.envelope as CryptoEnvelope, null));
      await leased.assertLive();
      return values;
    } catch (error) {
      if (erased(error)) return null;
      throw error;
    } finally {
      await leased.close();
    }
  };
}
