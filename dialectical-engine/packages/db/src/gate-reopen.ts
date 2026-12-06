import type { Pool } from "pg";
import { TypedDomainError, type SecurityReceipt, type StaffContext, type StaffProof } from "@debateai/kernel";
import type { StaffAlertIntent } from "./staff-access.js";

/**
 * The Owner's re-open of a halted spending gate (migration 0209), the database's part: staff.record_gate_reopen consumes the
 * Owner's key proof once and writes the staff audit row (GRANT, SECURITY_RESPONSE, "gate-reopen:<gate>") with its independent
 * alert. Run on the API's request login, whose billing role holds 0209's one grant, BEFORE the API asks the gate: the gate is
 * never asked for a re-open the audit trail does not hold. The database never talks to the gate.
 */
export type GateReopenRecord = Readonly<{
  actor: StaffContext;
  proof: StaffProof;
  gate: string;
  haltedAt: string;
  reason: string;
  operationId: string;
  alertIntent: StaffAlertIntent;
}>;

const refusal = () => new TypedDomainError("GATE_REOPEN_UNAVAILABLE", "The gate re-open could not be recorded");

export class PostgresGateReopenRepository {
  constructor(private readonly pool: Pool) {}

  /** The one door. Its refusals keep their own messages (STAFF_PROOF_INVALID, STAFF_AUTHORITY_INVALID, STAFF_ALERT_UNAVAILABLE, ...). */
  async record(input: GateReopenRecord): Promise<SecurityReceipt> {
    const command = { gate: input.gate, haltedAt: input.haltedAt, reason: input.reason, operationId: input.operationId };
    const value = (await this.pool.query<{ value: { operationId?: unknown; outcome?: unknown; recordedAt?: unknown } | null }>(
      "SELECT staff.record_gate_reopen($1::jsonb,$2::uuid,$3::jsonb,$4::jsonb,$5::jsonb) AS value",
      [input.actor, input.proof.proofId, input.proof.binding, command, input.alertIntent])).rows[0]?.value;
    if (value === null || value === undefined || value.operationId !== input.operationId || value.outcome !== "COMPLETED") throw refusal();
    const recordedAt = new Date(typeof value.recordedAt === "string" ? value.recordedAt : Number.NaN);
    if (!Number.isFinite(recordedAt.getTime())) throw refusal();
    return Object.freeze({ operationId: input.operationId, outcome: "COMPLETED", recordedAt });
  }
}
