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
 * 0204: what the person's own lists need. One definer of debateai_runtime: for one owner and a page of runs, each of that owner's runs
 * with its dig link, every member of its investigation as the debate's page walks them, the web searches' outcomes and readings and the
 * AI calls of those runs (read from the two ledger tables past their row rule, the rule's own question asked by the function), and
 * whether that owner's dig on a public debate still has its page. No table, no earlier function replaced. These are the file's own
 * pins; the behaviour on real logins, compared with the debate's page, is tests/integration/own-list-totals-0204.test.ts.
 */
const NAME = "0204_own_list_totals.sql";
const SQL_PATH = `migrations/${NAME}`;
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
/** The SQL without its `--` comments (no literal or body of 0204 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const SIGNATURE = "identity.read_own_run_totals(uuid,uuid[])";
const FUNCTION_NAME = "identity.read_own_run_totals";
const body = (): string => {
  const sql = code(read(SQL_PATH));
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${FUNCTION_NAME}(`);
  return sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};
const EVERYONE = "PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;";

describe("0204: what the person's own lists need", () => {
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

  it("answers only for the owner the connection names and that owner's runs, the first 256 named, flat, in order", () => {
    const text = body();
    expect(text).toContain("RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$");
    // unnest reads an array of any shape flat; the ordinality cuts by position, never by the first dimension alone.
    expect(text).toContain("FROM pg_catalog.unnest(p_run_ids) WITH ORDINALITY AS named(run_id, at) WHERE named.at <= 256 AND named.run_id IS NOT NULL");
    expect(text).not.toMatch(/p_run_ids\[/u);
    expect(text).toContain("WHERE p_owner_ref IS NOT NULL AND identity.request_owner_matches(p_owner_ref) AND identity.page_memory_run_owned(p_owner_ref, named.run_id)");
  });

  it("walks the tree the debate's page walks: the investigation through the run's own member row, then every member, none filtered", () => {
    const text = body();
    expect(text).toContain("LEFT JOIN identity.investigation_member AS own ON own.run_id = named.run_id AND own.owner_ref = p_owner_ref");
    expect(text).toContain("FROM asked JOIN identity.investigation_member AS member ON member.investigation_id = asked.investigation_id WHERE asked.parent_run_id IS NULL AND NOT asked.public_dig");
    expect(text).not.toMatch(/member\.owner_ref/u);
    // The page's reader of 0133, as 0171 leaves it: the asked run's own row decides, then every member of the investigation.
    const page = read("migrations/0133_investigations.sql");
    expect(page).toContain("'members', COALESCE((SELECT jsonb_agg(jsonb_build_object('run_id', member.run_id, 'parent_run_id', member.parent_run_id,");
    expect(read("migrations/0171_security_review_hardening.sql")).toContain('"new": "WHERE member.run_id = p_run_id AND identity.request_owner_matches(member.owner_ref)"');
    // A run's web rows only while it is that owner's, as 0132's reader since 0171.
    expect(text).toContain("FROM counted WHERE identity.page_memory_run_owned(p_owner_ref, counted.run_id)");
  });

  it("hands back no other account's run id for a row: a parent and the first debate only while that run is the owner's; a dig's first place from its own row", () => {
    const text = body();
    expect(text).toContain("'parent_run_id', CASE WHEN identity.page_memory_run_owned(p_owner_ref, asked.parent_run_id) THEN asked.parent_run_id END");
    expect(text).toContain("'member', asked.in_investigation AND (asked.parent_run_id IS NULL OR identity.page_memory_run_owned(p_owner_ref, asked.parent_run_id))");
    expect(text).toContain("'path_first', CASE WHEN asked.parent_run_id IS NOT NULL AND pg_catalog.cardinality(asked.places) > 0 THEN asked.places[1] LIKE 'path:%' END");
    expect(text).toContain("'root_run_id', CASE WHEN asked.parent_run_id IS NOT NULL AND identity.page_memory_run_owned(p_owner_ref, asked.root_run_id) THEN asked.root_run_id END");
    expect(text).toContain("contribution.dig_run_id = asked.run_id AND contribution.owner_ref = p_owner_ref");
  });

  it("counts the AI calls the ledger's row rule gives the owner, asking the rule's own question once per run, and leaves the evaluator's out as the page does", () => {
    const text = body();
    expect(text).toContain("owned AS ( SELECT counted.run_id FROM counted WHERE COALESCE(core.run_is_owned_by(counted.run_id, p_owner_ref, 'owner:' || p_owner_ref::text), false) )");
    expect(text).toContain("WHERE entry.run_id IN (SELECT owned.run_id FROM owned)");
    // A try's recorded reply only where the rule would show it: under the try's own (owned) run, or another run of the owner's.
    expect(text).toContain("LEFT JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref AND CASE WHEN artifact.run_id = entry.run_id THEN true ELSE COALESCE(core.run_is_owned_by(artifact.run_id, p_owner_ref, 'owner:' || p_owner_ref::text), false) END");
    // 0130's row rule on both ledger tables is that same question of the request's owner.
    const rls = read("migrations/0130_row_level_security.sql");
    expect(rls).toContain("SELECT coalesce(core.run_is_owned_by(p_run_id, o.owner_ref, 'owner:' || o.owner_ref::text), false) FROM (SELECT rls.context_owner_ref() AS owner_ref) AS o");
    for (const table of ["ledger.ledger_entry", "ledger.raw_artifact"]) {
      expect(rls, table).toContain(`CREATE POLICY rls_account ON ${table} AS PERMISSIVE FOR ALL TO debateai_runtime USING (rls.owns_run(run_id))`);
    }
    expect(text).toContain("SELECT DISTINCT ON (entry.attempt_id) entry.run_id, entry.attempt_id, entry.actor_ref, artifact.maker");
    expect(text).toContain("AND NOT (entry.actor_ref = 'provider:evaluator-vllm' AND evaluator.ledger_entry_is_authenticated_scope(entry.ledger_entry_id))");
    // That shortcut holds while the scope's authorization asks for the evaluator's provider first: 0040's definition, which no later file
    // replaces or patches here; the live definitions are compared with 0040's on a real database in the integration test.
    const steps = readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry)).sort();
    const defining = steps.filter((name) => read(`migrations/${name}`).includes("CREATE OR REPLACE FUNCTION evaluator.provider_call_request_is_authorized("));
    expect(defining).toEqual(["0040_account_erasure.sql"]);
    expect(read("migrations/0171_security_review_hardening.sql")).not.toMatch(/"signature": "evaluator\.(?:provider_call_request_is_authorized|ledger_entry_is_authenticated_scope)/u);
    const authorized = read("migrations/0040_account_erasure.sql");
    const at = authorized.indexOf("CREATE OR REPLACE FUNCTION evaluator.provider_call_request_is_authorized(");
    expect(authorized.slice(at, authorized.indexOf("$$;", at)).replace(/\s+/gu, " ")).toContain("SELECT p_run_id IS NOT NULL AND p_provider_ref='provider:evaluator-vllm' AND (");
    expect(read("migrations/0040_account_erasure.sql").replace(/\s+/gu, " ")).toContain(
      "AND evaluator.provider_call_request_is_authorized( entry.run_id,entry.call_site_key,entry.subject_item_id,entry.actor_ref )");
    expect(text).toContain("'tries', COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('run_id', grouped.run_id, 'actor_ref', grouped.actor_ref,");
  });

  it("hands back counts' inputs only: outcomes, page ids and makers; no text, no sealed content, no amount", () => {
    const text = body();
    expect(text).not.toMatch(/content_ciphertext|content_attestation|charge_micros|question|text_digest|path_ref|raw_text/u);
    // The places are read for one thing: whether the first is a path's.
    expect(text.match(/places/gu)).toHaveLength(3);
    expect(text).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/u);
    for (const key of ["'run_id'", "'dig'", "'member'", "'parent_run_id'", "'path_first'", "'root_run_id'", "'members'", "'public_page_current'", "'web'", "'searches'", "'readings'", "'page_id'", "'maker'", "'outcome'"]) {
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
    // Row security forced on a table's owner is not passed by owning it; a role that bypasses it, or a superuser, passes it.
    expect(sql).toContain("AND (pg_catalog.pg_get_userbyid(c.relowner) <> v_owner OR c.relforcerowsecurity)");
    for (const table of ["'core.run'", "'core.run_ownership_event'", `'identity."user"'`, "'serve.private_run_erasure_tombstone'", "'ledger.raw_artifact'"]) {
      expect(sql, table).toContain(table);
    }
  });
});
