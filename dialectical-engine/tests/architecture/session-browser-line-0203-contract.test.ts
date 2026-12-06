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
 * 0203: a session survives a change of its browser line. Two definers of the API's authorization login beside the two they
 * supersede: the ordinary session lookup and the status page's lookup while an account waits to be deleted, each without the
 * comparison of the request's User-Agent hash with the one the session was made with. The two older ones stay for the release
 * before; the API calls only the new ones. No table, no earlier function replaced. No database here: the behaviour on real
 * logins, and the proof that each new body is its older twin's without that comparison, is
 * tests/integration/session-browser-line-0203.test.ts.
 */
const NAME = "0203_session_survives_browser_line_change.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/session-survives-browser-line-change-forward0203.json";
const PREVIOUS = "0202_public_card_dig.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/public-card-dig-forward0202.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The SQL without its `--` comments (no literal or body of 0203 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const SESSION = "identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)";
const STATUS = "identity.authenticate_account_erasure_status_session_v2(text,timestamptz)";
/** In the file's order, which is the loader's FUNCTIONS order. */
const FUNCTIONS = [SESSION, STATUS] as const;
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
/** One function from its CREATE line to the end of its body, on one line. */
const flat = (sql: string, signature: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nameOf(signature)}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};
const EVERYONE = "PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_publication_cleanup,debateai_content_provision,debateai_data_export_worker,debateai_staff_security_owner;";

describe("0203: a session survives a change of its browser line", () => {
  it("C-T is the step right after 0202, found by name, with its own loader, no amendment and no verifier of its own", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0203 } from './migration-forward0203.js';");
    expect(chain).toContain("loadForward0202,loadForward0203");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    const step = plan.forwardChain.find((entry) => entry.name === NAME)!;
    expect(step.amendsPostconditionsOf).toEqual([]);
    expect(step.replayVerifierSql).toBeUndefined();
    const loader = read("packages/db/src/migration-forward0203.ts");
    expect(loader).toContain(`const NAME = "${NAME}";`);
    expect(loader).toContain('const VERSION = "session-survives-browser-line-change-forward0203-v1";');
    expect(loader).toContain('const MANIFEST_PATH = "lineage/session-survives-browser-line-change-forward0203.json";');
    expect(loader).toContain('const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";');
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
    expect(loader).toContain(`const FUNCTIONS: readonly string[] = [${FUNCTIONS.map((signature) => `"${signature}"`).join(", ")}];`);
    expect(loader).toContain("export async function loadForward0203(anchor: ForwardStepAnchor): Promise<ForwardStepPlan>");
    expect(loader).not.toMatch(/MIGRATION_FORWARD0(?!203_)\d{3}_/u);
  });

  it("C-M is bound to 0202's manifest and to the verifier in force (0130's, which 0202 keeps)", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string; verifier: { sha256: string } };
    expect(manifest).toEqual({
      version: "session-survives-browser-line-change-forward0203-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
    expect(previous.verifier.sha256).toBe(VERIFIER_130);
    expect(read(MANIFEST_PATH)).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
  });

  it("C-H says truthfully that it is expand and keeps the verifier, and touches no table or row security", () => {
    const sql = read(SQL_PATH);
    expect(parseN1Header(NAME, sql)).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(code(sql)).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|CREATE TRIGGER|CREATE TABLE|ALTER TABLE/iu);
    expect(code(sql)).not.toMatch(/\bbilling\./u);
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
      for (const created of FUNCTIONS.map(nameOf)) expect(source, `${name} ${created}`).not.toContain(created);
    }
    expect([...definedRelationNames(sql)]).toEqual([]);
    expect([...definedFunctionNames(sql)]).toEqual(FUNCTIONS.map(nameOf));
    const context: N1AuditContext = { earlierFunctions, earlierRelations, keepsVerifier: true };
    expect(auditMigrationN1Compatibility(SQL_PATH, sql, context)).toEqual([]);
    const unreviewed = sql.split("\n").map((line) => (line.startsWith("-- n1: reviewed ") ? "-- (review removed)" : line)).join("\n");
    expect(auditMigrationN1Compatibility(SQL_PATH, unreviewed, context).map((finding) => finding.split(" ")[1])).toEqual(["N1_DYNAMIC_SQL"]);
  });

  it("C-S neither lookup takes or compares a browser line; each keeps every other check of the one it supersedes", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).not.toMatch(/binding_context|user_agent_hash|p_binding_hash/u);
    const session = flat(sql, SESSION);
    expect(session).toContain("CREATE OR REPLACE FUNCTION identity.authenticate_session_t9_v2( p_token_hash text,p_occurred_at timestamptz,p_idle_expires_at timestamptz )");
    expect(session).toContain("LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$");
    for (const check of ["SELECT * INTO v_account FROM identity.lock_account_t9_internal(v_user_id,true);",
      "FOR UPDATE;", "SET last_seen_at=v_now, idle_expires_at=LEAST(LEAST(session.absolute_expires_at,session.created_at+interval '720 hours'),p_idle_expires_at)",
      "AND session.revoked_at IS NULL AND session.csrf_token_hash IS NOT NULL", "AND session.idle_expires_at>v_now",
      "AND LEAST(session.absolute_expires_at,session.created_at+interval '720 hours')>GREATEST(v_now,clock_timestamp())"]) expect(session, check).toContain(check);
    const status = flat(sql, STATUS);
    expect(status).toContain("CREATE OR REPLACE FUNCTION identity.authenticate_account_erasure_status_session_v2( p_token_hash text,p_occurred_at timestamptz )");
    expect(status).toContain("LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$");
    for (const check of ["request.schedule_session_id=session.session_id", "AND session.revoked_at IS NULL", "AND session.csrf_token_hash IS NOT NULL",
      "AND session.idle_expires_at>p_occurred_at", "AND identity_user.state='suspended'", "AND request.prepared_at IS NOT NULL",
      "AND request.cancelled_at IS NULL", "AND request.committed_at IS NULL", "LIMIT 1"]) expect(status, check).toContain(check);
    expect(status).not.toMatch(/\b(?:UPDATE|INSERT|DELETE)\b/u);
  });

  it("C-G one reviewed block gives them the older ones' owner; everyone is refused them, then the API's authorization login alone may call them", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain("WHERE p.oid = 'identity.authenticate_session_t9(text,text,timestamptz,timestamptz)'::regprocedure;");
    expect(sql).toContain("WHERE p.oid = 'identity.authenticate_account_erasure_status_session(text,text,timestamptz)'::regprocedure)");
    for (const signature of FUNCTIONS) {
      expect(sql).toContain(`EXECUTE pg_catalog.format('ALTER FUNCTION ${signature} OWNER TO %I', v_owner);`);
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature}\n  FROM ${EVERYONE}`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO debateai_authorization_runtime;`);
    }
    expect(sql).toContain("MESSAGE='SESSION_BROWSER_LINE_OWNER_UNABLE'");
    expect(sql.match(/^GRANT /gmu)).toHaveLength(2);
    // The older two are named only to read their owner: never replaced, revoked or granted here.
    expect(sql).not.toMatch(/(?:FUNCTION|ON FUNCTION) identity\.(?:authenticate_session_t9|authenticate_account_erasure_status_session)\(/u);
  });

  it("C-C the API calls only the new lookups, and hands them no browser line", () => {
    const repository = read("packages/db/src/sessions.ts");
    // 0231's lookup took over the ordinary request; it hands every request it cannot answer from the stored row to 0203's v2.
    expect(repository).toContain('"SELECT * FROM identity.authenticate_session_t9_v3($1,$2,$3)"');
    expect(repository).toContain('"SELECT * FROM identity.authenticate_account_erasure_status_session_v2($1,$2)"');
    expect(repository).not.toMatch(/identity\.authenticate_session_t9\(|identity\.authenticate_account_erasure_status_session\(/u);
    const service = read("apps/api/src/sessions.ts");
    const start = service.indexOf("  async authenticate(sessionToken");
    const authenticate = service.slice(start, service.indexOf("  verifyCsrf(", start));
    expect(start).toBeGreaterThan(0);
    expect(authenticate).toContain("authenticateSession({");
    expect(authenticate).toContain("authenticateAccountErasureStatusSession({");
    expect(authenticate).not.toMatch(/bindingHash/u);
  });
});
