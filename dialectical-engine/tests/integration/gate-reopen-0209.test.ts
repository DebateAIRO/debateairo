import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPool, migrate, PostgresGateReopenRepository, type Pool } from "@debateai/db";
import { canonicalGateReopenBinding } from "../../apps/api/src/staff/gates.js";
import { canonicalRecoveryPermitBinding } from "../../apps/api/src/staff/recovery-permits.js";
import { internalFundingFixture } from "../support/internalFundingFixture.js";
import { authorizeStaffAlertFixture } from "../support/staffAlertReadiness.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * 0209, a gate re-opened from the Team page, on real Postgres through the logins' own grants: the API's request login (the
 * Owner's door) and a runner-shaped login. A proof here is stored the way the key ceremony stores one; its binding is the
 * API's own (canonicalGateReopenBinding), so the database's digest of the body is checked against the API's. Time is the
 * database's. Made-up data: no gate is asked here, the database never talks to one. It applies every step, so the door it
 * reaches is 0273's (0209's with the OpenAI gate among the names).
 */
let database: TestDatabase, api: Pool, runner: Pool, door: PostgresGateReopenRepository;
type Actor = Readonly<{ userId: string; sessionId: string; staffId: string; privilegeId: string; context: Record<string, unknown> }>;
let owner: Actor;
const hash = (value: string) => `sha256:${createHash("sha256").update(value).digest("hex")}`;
const envelope = () => ({ v: 1, keyId: "fixture-key", nonce: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "YQ==" });
const DOOR = "SELECT staff.record_gate_reopen($1::jsonb,$2::uuid,$3::jsonb,$4::jsonb,$5::jsonb) AS value";
const HALTED_AT = "2026-12-06T09:14:03.123456+00:00";

/** A proof as the ceremony stores one; with `alerted`, the team tools are open for its operation and the alert is built. */
async function storedProof(a: Actor, binding: Record<string, unknown>, alerted: boolean, ttl: "live" | "expired" = "live") {
  const proofId = randomUUID(), c = a.context as { securityEpoch: number; grantRevision: number; accountSecurityEpoch: number };
  const times = ttl === "expired" ? "now()-interval '2 minutes',now()-interval '1 minute'" : "now(),now()+interval '5 minutes'";
  await database.pool.query(`INSERT INTO staff.action_proof(proof_id,staff_id,user_id,ordinary_session_id,privilege_session_id,security_epoch,account_security_epoch,grant_revision,binding,credential_id,verified_at,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'fixture-key',${times})`, [proofId, a.staffId, a.userId, a.sessionId, a.privilegeId, c.securityEpoch, c.accountSecurityEpoch, c.grantRevision, binding]);
  if (!alerted) return { proofId, alert: null };
  await authorizeStaffAlertFixture(database.pool, binding.operationId as string);
  return { proofId, alert: { schema: "staff-alert-v1", event: "GRANT", operationId: binding.operationId, envelope: envelope() } };
}
type Halt = Readonly<{ gate: string; haltedAt: string; reason: string }>;
const HALT: Halt = { gate: "anthropic", haltedAt: HALTED_AT, reason: "provider_unreachable" };
const binding = (a: Actor, halt: Halt = HALT, operationId: string = randomUUID()) =>
  canonicalGateReopenBinding(halt.gate as never, halt.haltedAt, halt.reason, a.userId, operationId) as unknown as Record<string, unknown>;
const command = (halt: Halt, operationId: string) => ({ gate: halt.gate, haltedAt: halt.haltedAt, reason: halt.reason, operationId });
const audit = async (operationId: string) => (await database.pool.query(
  `SELECT a.event_type,a.reason_code,a.ticket_ref,a.actor_staff_id,a.subject_staff_id,(SELECT count(*)::int FROM staff.alert_outbox o WHERE o.event_id=a.event_id) AS alerts
   FROM staff.audit_event a WHERE a.operation_id=$1`, [operationId])).rows;
const consumed = async (proofId: string) => (await database.pool.query("SELECT consumed_at FROM staff.action_proof WHERE proof_id=$1", [proofId])).rows[0].consumed_at as Date | null;

async function delegate(): Promise<Actor> {
  const userId = randomUUID(), sessionId = randomUUID(), staffId = randomUUID(), privilegeId = randomUUID(), q = database.pool;
  await q.query(`INSERT INTO identity."user" (user_id,email_blind_index,email_ciphertext,recovery_email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1,$2,'{}','{}','fixture-password',$3,'active',now())`, [userId, createHash("sha256").update(userId).digest(), userId]);
  await q.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at,last_accepted_step)
    VALUES($1,$2,'totp','{}','active',now(),now(),1)`, [randomUUID(), userId]);
  await q.query(`INSERT INTO identity.channel_binding(user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,'email','{}','verified',now(),now())`, [userId]);
  await q.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,idle_expires_at,absolute_expires_at,last_mfa_at)
    VALUES($1,$2,$3,$4,'{}',now()+interval '1 hour',now()+interval '2 hours',now())`, [sessionId, userId, hash(sessionId), hash("csrf" + sessionId)]);
  await q.query("INSERT INTO staff.subject(staff_id,user_id,capabilities) VALUES($1,$2,$3)", [staffId, userId, ["TEAM_READ", "AUDIT_READ", "EMERGENCY_DISABLE", "PUBLICATION_REVIEW", "THREAT_REPORT"]]);
  await q.query(`INSERT INTO staff.privilege_session(privilege_session_id,staff_id,user_id,ordinary_session_id,token_hash,csrf_token_hash,security_epoch,account_security_epoch,grant_revision,idle_expires_at,absolute_expires_at)
    VALUES($1,$2,$3,$4,$5,$6,0,0,0,now()+interval '15 minutes',now()+interval '2 hours')`, [privilegeId, staffId, userId, sessionId, hash(privilegeId), hash("staff-csrf" + privilegeId)]);
  const context = (await api.query("SELECT staff.read_context($1,$2,$3) AS context", [userId, sessionId, hash(privilegeId)])).rows[0].context;
  return { userId, sessionId, staffId, privilegeId, context };
}

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  const login = async (name: string, roles: string) => {
    await database.pool.query(`CREATE ROLE ${name} LOGIN PASSWORD '${name}-fixture-only' IN ROLE ${roles}`);
    const u = new URL(database.connectionString); u.username = name; u.password = `${name}-fixture-only`;
    return createPool(u.toString());
  };
  api = await login("gate_reopen_api", "debateai_runtime,debateai_billing_runtime");
  runner = await login("gate_reopen_runner", "debateai_runtime");
  door = new PostgresGateReopenRepository(api);
  owner = await internalFundingFixture(database.pool, api).fundedActor() as unknown as Actor;
}, 180_000);
afterAll(async () => { await Promise.all([api?.end(), runner?.end()]); await database?.stop(); });

describe("who may reach the step's two functions", () => {
  it("the door is the API request login's alone, and the body is no login's", async () => {
    await expect(runner.query(DOOR, [owner.context, randomUUID(), {}, {}, null])).rejects.toMatchObject({ code: "42501" });
    for (const pool of [api, runner]) {
      await expect(pool.query("SELECT staff.gate_reopen_body($1::jsonb,$2::uuid)", [command(HALT, randomUUID()), owner.userId])).rejects.toMatchObject({ code: "42501" });
    }
  });
});

describe("the Owner's re-open", () => {
  it("uses the proof once and writes the audit row: GRANT, SECURITY_RESPONSE, the gate's reference, the Owner as actor and subject, one alert", async () => {
    const proven = binding(owner), operationId = proven.operationId as string, proof = await storedProof(owner, proven, true);
    const receipt = await door.record({ actor: owner.context as never, proof: { proofId: proof.proofId, binding: proven } as never, gate: HALT.gate,
      haltedAt: HALT.haltedAt, reason: HALT.reason, operationId, alertIntent: proof.alert as never });
    expect(receipt).toMatchObject({ operationId, outcome: "COMPLETED" });
    expect(receipt.recordedAt).toBeInstanceOf(Date);
    expect(await consumed(proof.proofId)).not.toBeNull();
    expect(await audit(operationId)).toEqual([{ event_type: "GRANT", reason_code: "SECURITY_RESPONSE", ticket_ref: "gate-reopen:anthropic",
      actor_staff_id: owner.staffId, subject_staff_id: owner.staffId, alerts: 1 }]);
  });

  it("each gate's re-open carries its own reference, OpenAI's too (0273)", async () => {
    for (const gate of ["deepinfra", "perplexity", "bedrock", "nanogpt", "openai"]) {
      const halt = { ...HALT, gate }, proven = binding(owner, halt), operationId = proven.operationId as string, proof = await storedProof(owner, proven, true);
      await api.query(DOOR, [owner.context, proof.proofId, proven, command(halt, operationId), proof.alert]);
      expect((await audit(operationId))[0].ticket_ref).toBe(`gate-reopen:${gate}`);
    }
  });

  it("a second use is refused: the same proof again, and the same operation with a new proof; the audit keeps one row", async () => {
    const proven = binding(owner), operationId = proven.operationId as string, proof = await storedProof(owner, proven, true);
    await api.query(DOOR, [owner.context, proof.proofId, proven, command(HALT, operationId), proof.alert]);
    await expect(api.query(DOOR, [owner.context, proof.proofId, proven, command(HALT, operationId), proof.alert])).rejects.toThrow("STAFF_PROOF_INVALID");
    const again = await storedProof(owner, proven, true);
    await expect(api.query(DOOR, [owner.context, again.proofId, proven, command(HALT, operationId), again.alert])).rejects.toThrow();
    expect(await consumed(again.proofId)).toBeNull();
    expect(await audit(operationId)).toHaveLength(1);
  });

  it("a proof made for another gate, halt time or reason, for 0188's decision, an unknown proof or an expired one is refused and left unused", async () => {
    const meant = HALT;
    const others: Record<string, unknown>[] = [
      binding(owner, { ...meant, gate: "deepinfra" }), binding(owner, { ...meant, haltedAt: "2026-12-06T09:14:03.123457+00:00" }),
      binding(owner, { ...meant, reason: "operator_stop" }),
      canonicalRecoveryPermitBinding("RECOVERY_PERMIT_APPROVE", owner.userId, randomUUID(), 0, randomUUID()) as unknown as Record<string, unknown>
    ];
    for (const other of others) {
      const operationId = other.operationId as string, proof = await storedProof(owner, other, true);
      await expect(api.query(DOOR, [owner.context, proof.proofId, other, command(meant, operationId), proof.alert])).rejects.toThrow("STAFF_PROOF_INVALID");
      expect(await consumed(proof.proofId)).toBeNull();
      expect(await audit(operationId)).toEqual([]);
    }
    const proven = binding(owner), operationId = proven.operationId as string;
    await authorizeStaffAlertFixture(database.pool, operationId);
    const alert = { schema: "staff-alert-v1", event: "GRANT", operationId, envelope: envelope() };
    await expect(api.query(DOOR, [owner.context, randomUUID(), proven, command(meant, operationId), alert])).rejects.toThrow("STAFF_PROOF_INVALID");
    const expired = await storedProof(owner, proven, false, "expired");
    await expect(api.query(DOOR, [owner.context, expired.proofId, proven, command(meant, operationId), alert])).rejects.toThrow("STAFF_PROOF_INVALID");
    expect(await audit(operationId)).toEqual([]);
  });

  it("with the team tools locked (no alert) nothing is used or written", async () => {
    const proven = binding(owner), operationId = proven.operationId as string, proof = await storedProof(owner, proven, false);
    await expect(api.query(DOOR, [owner.context, proof.proofId, proven, command(HALT, operationId), null])).rejects.toThrow("STAFF_ALERT_UNAVAILABLE");
    expect(await consumed(proof.proofId)).toBeNull();
    expect(await audit(operationId)).toEqual([]);
  });

  it("a staff member who is not the Owner is refused, with a proof of their own, and nothing is written", async () => {
    const d = await delegate(), proven = binding(d), operationId = proven.operationId as string, proof = await storedProof(d, proven, true);
    await expect(api.query(DOOR, [d.context, proof.proofId, proven, command(HALT, operationId), proof.alert])).rejects.toThrow("STAFF_AUTHORITY_INVALID");
    expect(await consumed(proof.proofId)).toBeNull();
    expect(await audit(operationId)).toEqual([]);
  });

  it("refuses a command that is not exactly the re-open's", async () => {
    const proven = binding(owner), operationId = proven.operationId as string, proof = await storedProof(owner, proven, true);
    for (const bad of [{ ...command(HALT, operationId), gate: "made_up_gate" }, { ...command(HALT, operationId), haltedAt: "yesterday" },
      { ...command(HALT, operationId), reason: "Provider Down" }, { ...command(HALT, operationId), extra: 1 }, { gate: "anthropic" }]) {
      await expect(api.query(DOOR, [owner.context, proof.proofId, proven, bad, proof.alert]), JSON.stringify(bad)).rejects.toThrow("GATE_REOPEN_COMMAND_INVALID");
    }
    expect(await consumed(proof.proofId)).toBeNull();
  });

  it("still refuses a gate name no step lists, even with a proof made for that very name, and nothing is used or written", async () => {
    for (const gate of ["made_up_gate", "OpenAI", "openai ", "google"]) {
      const halt = { ...HALT, gate }, proven = binding(owner, halt), operationId = proven.operationId as string, proof = await storedProof(owner, proven, true);
      await expect(api.query(DOOR, [owner.context, proof.proofId, proven, command(halt, operationId), proof.alert]), gate).rejects.toThrow("GATE_REOPEN_COMMAND_INVALID");
      expect(await consumed(proof.proofId)).toBeNull();
      expect(await audit(operationId)).toEqual([]);
    }
  });
});
