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
 * 0203: what the person's own lists need. One definer of debateai_runtime: for one owner and a page of runs, each of that owner's runs
 * with its investigation's members of that owner, the web searches' outcomes and readings of those runs, and whether that owner's dig on a
 * public debate still has its page. No table, no earlier function replaced. No database here: the behaviour on real logins is
 * tests/integration/own-list-totals-0203.test.ts.
 */
const NAME = "0203_own_list_totals.sql";
const SQL_PATH = `migrations/${NAME}`;
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
/** The SQL without its `--` comments (no literal or body of 0203 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const SIGNATURE = "identity.read_own_run_totals(uuid,uuid[])";
const FUNCTION_NAME = "identity.read_own_run_totals";
const body = (): string => {
  const sql = code(read(SQL_PATH));
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${FUNCTION_NAME}(`);
  return sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};
const EVERYONE = "PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;";

describe("0203: what the person's own lists need", () => {
  it("says truthfully that it is expand and keeps the verifier, and stays outside row security", () => {
    const sql = read(SQL_PATH);
    expect(parseN1Header(NAME, sql)).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(code(sql)).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|CREATE TRIGGER|CREATE TABLE|ALTER TABLE/iu);
    expect(code(sql)).not.toMatch(/\bbilling\./u);
  });

  it("passes the replay audit and the N-1 audit, and only through its one reviewed owner block; nothing it creates existed before", async () => {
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
      expect(source, name).not.toContain(FUNCTION_NAME);
    }
    expect([...definedRelationNames(sql)]).toEqual([]);
    expect([...definedFunctionNames(sql)]).toEqual([FUNCTION_NAME]);
    const context: N1AuditContext = { earlierFunctions, earlierRelations, keepsVerifier: true };
    expect(auditMigrationN1Compatibility(SQL_PATH, sql, context)).toEqual([]);
    const unreviewed = sql.split("\n").map((line) => (line.startsWith("-- n1: reviewed ") ? "-- (review removed)" : line)).join("\n");
    expect(auditMigrationN1Compatibility(SQL_PATH, unreviewed, context).map((finding) => finding.split(" ")[1])).toEqual(["N1_DYNAMIC_SQL"]);
  });

  it("answers only for the owner the connection names, only that owner's runs and members, and at most 256 runs", () => {
    const text = body();
    expect(text).toContain("RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$");
    expect(text).toContain("FROM pg_catalog.unnest(p_run_ids[1:256]) AS asked(run_id)");
    expect(text).toContain("WHERE p_owner_ref IS NOT NULL AND asked.run_id IS NOT NULL AND identity.request_owner_matches(p_owner_ref) AND identity.page_memory_run_owned(p_owner_ref, asked.run_id)");
    expect(text).toContain("JOIN identity.investigation_member AS own ON own.run_id = asked.run_id AND own.owner_ref = p_owner_ref");
    expect(text).toContain("JOIN identity.investigation_member AS member ON member.investigation_id = own.investigation_id AND member.owner_ref = p_owner_ref");
    // A run's web rows only while it is that owner's, as 0132's reader since 0171.
    expect(text).toContain("FROM counted WHERE identity.page_memory_run_owned(p_owner_ref, counted.run_id)");
    expect(text).toContain("contribution.dig_run_id = asked.run_id AND contribution.owner_ref = p_owner_ref");
  });

  it("hands back counts' inputs only: outcomes, page ids and makers; no text, no sealed content, no amount", () => {
    const text = body();
    expect(text).not.toMatch(/content_ciphertext|content_attestation|charge_micros|question|text_digest|path_ref/u);
    expect(text).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/u);
    for (const key of ["'run_id'", "'member'", "'parent_run_id'", "'members'", "'public_page_current'", "'web'", "'searches'", "'readings'", "'page_id'", "'maker'", "'outcome'"]) {
      expect(text, key).toContain(key);
    }
  });

  it("one reviewed block gives it 0115's export owner; everyone is refused it, then debateai_runtime alone may call it", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain("WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;");
    expect(sql).toContain(`EXECUTE pg_catalog.format('ALTER FUNCTION ${SIGNATURE} OWNER TO %I', v_owner);`);
    expect(sql).toContain(`REVOKE ALL ON FUNCTION ${SIGNATURE}\n  FROM ${EVERYONE}`);
    expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${SIGNATURE} TO debateai_runtime;`);
    expect([...sql.matchAll(/^GRANT [^\n]+;$/gmu)]).toHaveLength(1);
    expect(sql).toContain("MESSAGE='OWN_RUN_TOTALS_OWNER_UNABLE'");
  });
});
