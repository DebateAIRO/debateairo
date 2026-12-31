import { isRunContentKeyRecordMissing, type RunContentKeyStore } from "@debateai/crypto";

/**
 * The owner written on a run's stored key, or null when nothing usable is stored: no directory, or one with no published record.
 *
 * Two erasures of one run may meet (a Delete pressed twice, or a press and the background pass), so the key can go while it is read
 * here. The read then fails as for a damaged key: its folder is not there any more, or its file is open but no longer linked. So a
 * failed read is looked at again, once: a key that is gone has no owner to compare, and one that is still there and refused again
 * keeps its refusal.
 */
export async function storedRunKeyOwner(runs: Pick<RunContentKeyStore, "exists" | "ownerRef">, runId: string): Promise<string | null> {
  for (let look = 1; ; look += 1) {
    if (!await runs.exists(runId)) return null;
    try {
      return await runs.ownerRef(runId);
    } catch (error) {
      if (isRunContentKeyRecordMissing(error)) return null;
      if (look > 1 && await runs.exists(runId)) throw error;
    }
  }
}
