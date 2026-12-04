import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { parseN1Header } from "../../packages/db/src/migration-n1.js";
import {
  auditMigrationN1Compatibility,
  auditMigrationReplaySafety,
  definedFunctionNames,
  definedRelationNames,
  type N1AuditContext
} from "../../tools/orphan-audit/src/index.js";

/**
 * 0208: remember this device. One table (each remembered browser by the keyed hash of its device token) and seven definers:
 * remembering a browser right after a password and an authenticator or emailed code, the password sign-in a remembered
 * browser finishes without its second step, the signed-in person's count and "forget them all", and the export worker's
 * reader. Nothing earlier is replaced. No database here: the behaviour on real logins is
 * tests/integration/remembered-device-0208.test.ts.
 */
const NAME = "0208_remembered_device.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/remembered-device-forward0208.json";
const PREVIOUS = "0207_ai_cost.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/ai-cost-forward0207.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The SQL without its `--` comments (no literal or body of 0208 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
/** In the file's order, which is the loader's FUNCTIONS order. */
const FUNCTIONS = [
  "identity.remembered_device_ready_internal(uuid)",
  "identity.lock_remembered_device_challenge_internal(jsonb)",
  "identity.remember_device(jsonb,jsonb)",
  "identity.complete_remembered_device_login(jsonb,jsonb)",
  "identity.forget_remembered_devices(jsonb,jsonb)",
  "identity.read_remembered_devices(jsonb)",
  "identity.read_data_export_remembered_devices(uuid,uuid)"
] as const;
const GRANTED = {
  "identity.remember_device(jsonb,jsonb)": "debateai_authorization_runtime",
  "identity.complete_remembered_device_login(jsonb,jsonb)": "debateai_authorization_runtime",
  "identity.forget_remembered_devices(jsonb,jsonb)": "debateai_authorization_runtime",
  "identity.read_remembered_devices(jsonb)": "debateai_authorization_runtime",
  "identity.read_data_export_remembered_devices(uuid,uuid)": "debateai_data_export_worker"
} as const;
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
/** One function from its CREATE line to the end of its body, on one line. */
const flat = (sql: string, signature: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nameOf(signature)}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};
const EVERYONE = "PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;";

describe("0208: remember this device", () => {
  it("C-T is the step right after 0207, found by name, with its own loader, no amendment and no verifier of its own", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0208 } from './migration-forward0208.js';");
    expect(chain).toContain("loadForward0207,loadForward0208");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    const step = plan.forwardChain.find((entry) => entry.name === NAME)!;
    expect(step.amendsPostconditionsOf).toEqual([]);
    expect(step.replayVerifierSql).toBeUndefined();
    const loader = read("packages/db/src/migration-forward0208.ts");
    expect(loader).toContain(`const NAME = "${NAME}";`);
    expect(loader).toContain('const VERSION = "remembered-device-forward0208-v1";');
    expect(loader).toContain('const MANIFEST_PATH = "lineage/remembered-device-forward0208.json";');
    expect(loader).toContain('const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";');
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
    for (const signature of FUNCTIONS) expect(loader).toContain(`  "${signature}"`);
    expect(loader).toContain('const TABLES: readonly string[] = ["identity.remembered_device", "identity.remembered_device_session"];');
    expect(loader).toContain("export async function loadForward0208(anchor: ForwardStepAnchor): Promise<ForwardStepPlan>");
    expect(loader).not.toMatch(/MIGRATION_FORWARD0(?!208_)\d{3}_/u);
  });

  it("C-M is bound to 0207's manifest and to the verifier in force (0130's, which 0207 keeps)", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string; verifier: { sha256: string } };
    expect(manifest).toEqual({
      version: "remembered-device-forward0208-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
    expect(previous.verifier.sha256).toBe(VERIFIER_130);
    expect(read(MANIFEST_PATH)).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
  });

  it("C-H says truthfully that it is expand and keeps the verifier; its two tables have no row security of their own and nothing of billing", () => {
    const sql = read(SQL_PATH);
    expect(parseN1Header(NAME, sql)).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(code(sql)).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|CREATE TRIGGER/iu);
    expect(code(sql)).not.toMatch(/\bbilling\./u);
    expect(code(sql).match(/CREATE TABLE IF NOT EXISTS [a-z_."]+/gu)).toEqual(["CREATE TABLE IF NOT EXISTS identity.remembered_device", "CREATE TABLE IF NOT EXISTS identity.remembered_device_session"]);
  });

  it("C-A passes the replay audit and the N-1 audit, and only through its one reviewed owner block; nothing it creates existed before", async () => {
    const sql = read(SQL_PATH);
    const plan = await loadMigrationPlan();
    expect(auditMigrationReplaySafety(SQL_PATH, sql, {
      plan, migrateSource: read("packages/db/src/index.ts"), transactionSource: read("packages/db/src/migration-transaction.ts")
    })).toEqual([]);
    const earlier = readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry) && entry < NAME).sort();
    const earlierFunctions = new Set<string>();
    const earlierRelations = new Set<string>();
    for (const name of earlier) {
      const source = read(`migrations/${name}`);
      for (const defined of definedFunctionNames(source)) earlierFunctions.add(defined);
      for (const defined of definedRelationNames(source)) earlierRelations.add(defined);
      for (const created of [...FUNCTIONS.map(nameOf), "identity.remembered_device"]) expect(source, `${name} ${created}`).not.toContain(created);
    }
    expect([...definedFunctionNames(sql)]).toEqual(FUNCTIONS.map(nameOf));
    const context: N1AuditContext = { earlierFunctions, earlierRelations, keepsVerifier: true };
    expect(auditMigrationN1Compatibility(SQL_PATH, sql, context)).toEqual([]);
    const unreviewed = sql.split("\n").map((line) => (line.startsWith("-- n1: reviewed ") ? "-- (review removed)" : line)).join("\n");
    expect(auditMigrationN1Compatibility(SQL_PATH, unreviewed, context).map((finding) => finding.split(" ")[1])).toEqual(["N1_DYNAMIC_SQL"]);
  });

  it("C-S keeps only a hash of the token, ends every device within 30 days, and remembers only right after a password and a second step", () => {
    const sql = code(read(SQL_PATH));
    // The table: the token's hash (never the token), unique; the password it was remembered under; 30 days at most.
    expect(sql).toContain("token_hash text NOT NULL UNIQUE CHECK(token_hash ~ '^sha256:[0-9a-f]{64}$')");
    expect(sql).toContain("second_step text NOT NULL CHECK(second_step IN('TOTP','EMAIL_CODE'))");
    expect(sql).toContain("CHECK(expires_at>created_at AND expires_at<=created_at+interval '30 days')");
    expect(sql).toContain("user_id uuid NOT NULL REFERENCES identity.\"user\" ON DELETE CASCADE");
    expect(sql).not.toMatch(/\bdevice_token\b(?!_)/u);
    // Who may have one: active, a password, not held, not in a recovery, not being erased, never staff.
    const ready = flat(sql, FUNCTIONS[0]);
    for (const check of ["u.state='active'", "u.password_hash IS NOT NULL", "identity.account_security_hold", "identity.consumer_recovery_gate g WHERE g.user_id=p_user AND g.active",
      "identity.account_erasure_request e WHERE e.user_id=p_user AND e.cancelled_at IS NULL", "NOT staff.consumer_security_affiliated(p_user)"]) expect(ready, check).toContain(check);
    // Remembering: a current session of 5 minutes or less, signed in by a password and an authenticator or emailed code.
    const remember = flat(sql, FUNCTIONS[2]);
    for (const check of ["identity.assert_session_current(u,s,p->>'tokenHash')", "x.first_step='PASSWORD' AND x.second_step IN('TOTP','EMAIL_CODE')",
      "z.revoked_at IS NULL AND z.created_at>t-interval '5 minutes'", "identity.remembered_device_ready_internal(u)", "exp:=t+interval '30 days';",
      "OFFSET 9", "a.password_hash,x.email_ciphertext,v_second,v_factor", "NOT EXISTS(SELECT 1 FROM identity.remembered_device_session r WHERE r.session_id=s)",
      "f.factor_type='totp' AND f.state='active'"]) expect(remember, check).toContain(check);
    // The sign-in: a live password challenge of this browser, the row of this account, not ended, under the same password.
    const lock = flat(sql, FUNCTIONS[1]);
    for (const check of ["c.first_step IS DISTINCT FROM 'PASSWORD'", "c.binding_hash IS DISTINCT FROM p->>'bindingHash'", "c.password_hash_snapshot IS DISTINCT FROM a.password_hash",
      "c.consumed_at IS NOT NULL", "c.expires_at<=clock_timestamp()", "NOT identity.remembered_device_ready_internal(u)"]) expect(lock, check).toContain(check);
    const complete = flat(sql, FUNCTIONS[3]);
    for (const check of ["WHERE token_hash=p->>'deviceTokenHash' AND user_id=c.user_id FOR UPDATE", "d.expires_at<=t", "d.password_hash_snapshot IS DISTINCT FROM c.password_hash_snapshot",
      "d.second_step='EMAIL_CODE' AND identity.email_code_state_internal(c.user_id) IS DISTINCT FROM 'on'", "UPDATE identity.login_challenge SET consumed_at=t",
      "d.email_snapshot IS DISTINCT FROM v_email", "d.recovery_epoch IS DISTINCT FROM", "d.hold_epoch IS DISTINCT FROM",
      "f.mfa_factor_id=d.mfa_factor_id AND f.user_id=c.user_id AND f.factor_type='totp' AND f.state='active'",
      "f.user_id=c.user_id AND f.revoked_at>=d.created_at",
      // Never a strong session: the weak step, no fresh full sign-in proof, and the truth kept apart.
      "identity.record_session_sign_in_internal(v_session,'PASSWORD','EMAIL_CODE',NULL)", "UPDATE identity.session SET last_mfa_at=d.created_at-interval '15 minutes' WHERE session_id=v_session",
      "INSERT INTO identity.remembered_device_session", "'REMEMBERED_DEVICE'"]) expect(complete, check).toContain(check);
    expect(complete).not.toMatch(/record_session_sign_in_internal\([^)]*d\.second_step/u);
    // No "new sign-in" mail for a remembered browser.
    expect(complete).not.toContain("email_sign_in_mail");
    // The export never carries the token's hash.
    expect(flat(sql, FUNCTIONS[6])).not.toContain("token_hash");
  });

  it("C-G one reviewed block gives the table and functions 0200's sign-in owner; everyone is refused them, then each is granted to one login", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain("WHERE p.oid='identity.complete_email_code_login(jsonb,jsonb)'::regprocedure;");
    expect(sql).toContain("EXECUTE pg_catalog.format('ALTER TABLE identity.remembered_device OWNER TO %I',v_owner);");
    expect(sql).toContain(`REVOKE ALL ON identity.remembered_device,identity.remembered_device_session\n FROM ${EVERYONE}`);
    expect(sql).toContain("EXECUTE pg_catalog.format('ALTER TABLE identity.remembered_device_session OWNER TO %I',v_owner);");
    for (const signature of FUNCTIONS) expect(sql, signature).toContain(`'${signature}'`);
    expect(sql).toContain("MESSAGE='REMEMBERED_DEVICE_OWNER_UNABLE '||v_name");
    for (const [signature, role] of Object.entries(GRANTED)) expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO ${role};`);
    expect(sql.match(/^GRANT /gmu)).toHaveLength(Object.keys(GRANTED).length);
    // The two internals are granted to nobody, and no table right is granted.
    expect(sql).not.toMatch(/GRANT [^;]*(?:remembered_device_ready_internal|lock_remembered_device_challenge_internal)/u);
    expect(sql).not.toMatch(/GRANT [^;]* ON (?:TABLE )?identity\.remembered_device/u);
  });

  it("C-C the API hashes the device token under its own purpose, keeps it in a Strict HttpOnly cookie of 30 days, and forgets devices before signing out everywhere", () => {
    const service = read("apps/api/src/sessions.ts");
    expect(service).toContain('safeTokenHash("remembered-device", input.deviceToken)');
    expect(service).toContain('deviceTokenHash: hashToken("remembered-device", deviceToken)');
    const revokeAll = service.slice(service.indexOf("  async revokeAllSessions("), service.indexOf("  async readAgeConfirmation("));
    expect(revokeAll.indexOf('this.forgetRememberedDevices(session, "SIGNED_OUT_EVERYWHERE", source)')).toBeGreaterThan(0);
    expect(revokeAll.indexOf('this.forgetRememberedDevices(')).toBeLessThan(revokeAll.indexOf("repository.revokeAllSessions("));
    const api = read("apps/api/src/index.ts");
    expect(api).toContain('export const DEVICE_COOKIE_NAME = "__Host-debateai-device" as const;');
    expect(api).toContain("export const DEVICE_COOKIE_MAX_AGE_SECONDS = 2_592_000 as const;");
    expect(api).toContain("`${DEVICE_COOKIE_NAME}=${value}; Path=/; Max-Age=${DEVICE_COOKIE_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Strict`");
    expect(api).toContain("`${DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`");
    const repository = read("packages/db/src/remembered-device.ts");
    for (const call of ["identity.remember_device($1,$2)", "identity.complete_remembered_device_login($1,$2)", "identity.forget_remembered_devices($1,$2)", "identity.read_remembered_devices($1)"])
      expect(repository).toContain(call);
  });
});
