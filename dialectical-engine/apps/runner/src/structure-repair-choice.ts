import type { Pool } from "pg";
import { NO_STRUCTURE_REPAIR_RECEIPT_MEMBER, ONE_COMPANY_RECEIPT_MEMBER } from "@debateai/budget";
import { TypedDomainError } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCallResult, ProviderGateway, StructureRepairRoute } from "@debateai/providers";

/**
 * THE RUN'S OWN CHOICE ABOUT STRUCTURE REPAIR. A run admitted while the structure-repair model's gate was shut, with none
 * of its seats on that gate, carries `NO_STRUCTURE_REPAIR_RECEIPT_MEMBER` on its stored receipt: its estimate reserved
 * nothing on that gate, so the run must never ask it for a repair copy, also after the gate opens again, also when a later
 * pass resumes the run in another process. The route below asks the run's receipt before every copy call, by the call's
 * run id. The same AI has already been asked again by then, as for every run. Refused, the copy never reaches the repair
 * model and nothing is written for it; the wrapper then ends the call exactly as when the copy is unavailable: an
 * unusable reply with the original AI's own facts, so the caller's own backups take over, and no seat switch for this
 * refusal (it is not the vendor's). A run admitted on the AIs of one company (`ONE_COMPANY_RECEIPT_MEMBER`) is refused the copy the
 * same way: the repair model is a fixed one, and an AI of another company would take part in its debate. Every other run: the route as
 * it was.
 */

/** The refusal a run without structure repair gets in place of its repair call (never sent, never billed). */
export const STRUCTURE_REPAIR_OFF_FOR_RUN = "STRUCTURE_REPAIR_OFF_FOR_RUN" as const;

/** `route` with each repair call first asking `refusesRepair(runId)`; null stays null (no route: no repair at all). */
export function runStructureRepairChoice(route: StructureRepairRoute | null,
  refusesRepair: (runId: string) => Promise<boolean>): StructureRepairRoute | null {
  if (route === null) return null;
  const gateway: ProviderGateway = Object.freeze({
    async call(request: ProviderCallRequest): Promise<ProviderCallResult> {
      // A call of no run has no receipt: it keeps the repair, as before.
      if (request.runId !== null && await refusesRepair(request.runId)) {
        throw new TypedDomainError(STRUCTURE_REPAIR_OFF_FOR_RUN, "This run was admitted with no structure repair");
      }
      return route.gateway.call(request);
    }
  });
  return Object.freeze({ ...route, gateway });
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** How many runs' answers one process keeps; a receipt never changes, so a kept answer is never stale. */
const KEPT_RUNS = 4_096;

/**
 * The run's answer, read from its stored receipt (core.run.envelope_basis) and kept per run id. A call that names no run
 * row (a call of no run, or an id that is not a run's) keeps the repair, as before. A read that fails gives no copy for
 * that one call, never kept: a copy nothing may have reserved is never sent, and the call ends as when the copy is
 * unavailable.
 */
export function runReceiptRefusesStructureRepair(pool: Pick<Pool, "query">): (runId: string) => Promise<boolean> {
  const kept = new Map<string, boolean>();
  return async (runId) => {
    if (!RUN_ID.test(runId)) return false;
    const known = kept.get(runId);
    if (known !== undefined) return known;
    let refuses: boolean | null;
    try {
      const result = await pool.query<{ refuses: boolean | null }>(
        `SELECT ((envelope_basis -> $2::text) = 'true'::jsonb OR (envelope_basis -> $3::text) = 'true'::jsonb) AS refuses
           FROM core.run WHERE run_id = $1::uuid`,
        [runId, NO_STRUCTURE_REPAIR_RECEIPT_MEMBER, ONE_COMPANY_RECEIPT_MEMBER]);
      refuses = result.rows.length === 0 ? null : result.rows[0]!.refuses === true;
    } catch {
      return true;
    }
    if (refuses === null) return false;
    if (kept.size >= KEPT_RUNS) kept.delete(kept.keys().next().value!);
    kept.set(runId, refuses);
    return refuses;
  };
}
