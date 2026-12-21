import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { parseN1Header } from "../../packages/db/src/migration-n1.js";
import { auditMigrationN1Compatibility, auditMigrationReplaySafety, definedFunctionNames, definedRelationNames } from "../../tools/orphan-audit/src/index.js";

/**
 * 0276 (intent first, part 3b, plan decision 10): the result a published debate had when it went public, kept beside the page's first copy
 * (which the release before parses strictly), sealed under the publication's own key, once per publication. Modelled on 0147's
 * `identity.public_debate_report` trigger for trigger: its content check, its truncate guard, its `reject_mutation`, its reader's "while it
 * is public". Access as 0147's page copy and reader: definers only, no role reads the table, the API's runtime alone runs both. Expand.
 */
const NAME = "0276_public_debate_result.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/public-debate-result-forward0276.json";
const PREVIOUS = "0275_path_result.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/path-result-forward0275.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
/** Every regular-expression metacharacter escaped, the backslash included (CodeQL js/incomplete-sanitization). */
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const TABLE = "identity.public_debate_result";
const DEFINERS = ["identity.record_public_debate_result(uuid,uuid,jsonb)", "identity.read_public_debate_result(uuid)"] as const;
/** Decision 36's purge of the result beside a purged first copy: the cross-account marker's alone, as 0171 made 0151's purge. */
const PURGE = "identity.purge_public_debate_results(integer)";
/** The table's own delete guard (Task 5 fix round 1, 0065's law): a row goes only once its page's first copy was purged; no definer. */
const GUARD = "identity.public_debate_result_delete_guard()";
/** 0151's receipt that the page's first copy was purged, asked as 0151's own purge asks it (the SNAPSHOT's piece is the page). */
const PURGED = "EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = p_publication_ref)";
/** The SQL outside every function body. */
const outsideBodies = (sql: string): string => sql.replace(/AS \$\$[\s\S]*?\$\$;/gu, "AS $$ $$;");
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
const tableBody = (sql: string, table: string): string => {
  const at = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("\n);", at));
};
const bodyOf = (sql: string, name: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at)));
};
/** Whether the publication is public now, as 0147's reader of the page's reports asks it. */
const LIVE = "COALESCE(core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref), false)";

describe("0276: the result on a public page", () => {
  it("is a step of the chain, after 0275, with its own loader and no amendment", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0276 } from './migration-forward0276.js';");
    expect(chain).toContain("loadForward0275,loadForward0276");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    expect(plan.forwardChain.find((step) => step.name === NAME)!.amendsPostconditionsOf).toEqual([]);
    const loader = read("packages/db/src/migration-forward0276.ts");
    for (const name of [TABLE, ...DEFINERS, PURGE, GUARD]) expect(loader, name).toContain(`"${name}"`);
    expect(loader).toContain("MIGRATION_FORWARD0276_");
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
  });

  it("is bound to 0275's manifest and to the verifier in force", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string };
    expect(manifest).toEqual({
      version: "public-debate-result-forward0276-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
  });

  it("says truthfully that it is expand and keeps the verifier: three definers and a delete guard of its own, nothing earlier redefined, no trigger switched, and the n1 audit finds nothing", () => {
    expect(parseN1Header(NAME, read(SQL_PATH))).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    const sql = code(read(SQL_PATH));
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_0-9.]+)\(/gmu)].map((match) => match[1])).toEqual([GUARD, ...DEFINERS, PURGE].map(nameOf));
    expect(outsideBodies(sql)).not.toMatch(/^\s*(ALTER|DROP) (TABLE|FUNCTION)/mu);
    // No ALTER inside any body: no guard is switched off (0065's law allows that to 0151's two definers alone).
    expect([...sql.matchAll(/^\s*ALTER [^\n]+$/gmu)].map((match) => match[0].trim())).toEqual([]);
    expect(sql).not.toMatch(/\b(DISABLE|ENABLE)\s+TRIGGER\b|session_replication_role/iu);
    const earlier = readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry) && entry < NAME)
      .map((entry) => read(`migrations/${entry}`));
    expect(auditMigrationN1Compatibility(SQL_PATH, read(SQL_PATH), {
      earlierFunctions: new Set(earlier.flatMap(definedFunctionNames)), earlierRelations: new Set(earlier.flatMap(definedRelationNames)), keepsVerifier: true
    })).toEqual([]);
  });

  it("passes the replay audit, and its table is new", async () => {
    const sql = read(SQL_PATH);
    const plan = await loadMigrationPlan();
    expect(auditMigrationReplaySafety(SQL_PATH, sql, {
      plan, migrateSource: read("packages/db/src/index.ts"), transactionSource: read("packages/db/src/migration-transaction.ts")
    })).toEqual([]);
    expect([...definedRelationNames(sql)]).toEqual([TABLE]);
    const earlier = readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry) && entry < NAME);
    expect(earlier.some((name) => definedRelationNames(read(`migrations/${name}`)).includes(TABLE))).toBe(false);
  });

  it("holds 0147's sealed copy check: the publication's own key id, every part of the envelope, and 0275's bound", () => {
    const table = tableBody(code(read(SQL_PATH)), TABLE);
    expect(table).toContain("publication_ref uuid PRIMARY KEY REFERENCES serve.publication_snapshot(publication_ref)");
    expect(table).toContain("recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()");
    // 0147's check of identity.public_debate_report, line for line but for the bound.
    const report = tableBody(code(read("migrations/0147_public_tree.sql")), "identity.public_debate_report");
    const checkOf = (body: string, opening: string): string[] => body.slice(body.indexOf(opening) + opening.length).split("\n").map((line) => line.trim());
    const ours = checkOf(table, "CHECK (COALESCE(");
    const theirs = checkOf(report, "CHECK (").slice(0, ours.length);
    expect(ours.slice(0, -1)).toEqual(theirs.slice(0, -1));
    expect(theirs.at(-1)).toBe("AND octet_length(content_ciphertext::text) <= 2097152),");
    // 0275's bound, and the whole check false where 0147's is NULL (an object with none of the envelope's members).
    expect(ours.at(-1)).toBe("AND octet_length(content_ciphertext::text) <= 262144, false))");
    for (const needle of ["content_ciphertext->>'keyId' = 'publication-snapshot:' || publication_ref::text || ':v1'", "length(content_ciphertext->>'tag') > 0"]) {
      expect(table, needle).toContain(needle);
    }
    // Codes, ids and a time only in the clear: no text column at all.
    expect(table).not.toMatch(/^ {2}[a-z_]+ text\b/mu);
  });

  it("the row is insert-once: append-only, one per publication, the first kept", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain(`SELECT core.install_truncate_guard('${TABLE}');`);
    expect(sql).toContain(`CREATE TRIGGER reject_mutation BEFORE UPDATE ON ${TABLE}\nFOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();`);
    // DELETE: the table's own guard, a row trigger, refusing with 0000's SQLSTATE and words unless 0151's receipt for the page is there.
    expect(sql).toContain(`CREATE TRIGGER reject_unpurged_delete BEFORE DELETE ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION ${GUARD};`);
    const guard = bodyOf(sql, nameOf(GUARD));
    for (const needle of ["RETURNS trigger", "SET search_path=pg_catalog",
      "IF NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = OLD.publication_ref) THEN",
      "RAISE EXCEPTION 'append-only or immutable table % rejects %', TG_TABLE_NAME, TG_OP USING ERRCODE = '55000';", "RETURN OLD;"]) {
      expect(guard, needle).toContain(needle);
    }
    expect(guard).not.toContain("SECURITY DEFINER");
    expect(read("migrations/0000_s00.sql")).toContain("RAISE EXCEPTION 'append-only or immutable table % rejects %', TG_TABLE_NAME, TG_OP\n    USING ERRCODE = '55000';");
    const record = bodyOf(sql, "identity.record_public_debate_result");
    for (const needle of ["IF EXISTS (SELECT 1 FROM identity.public_debate_result AS result WHERE result.publication_ref = p_publication_ref) THEN RETURN 'ALREADY'; END IF;",
      "ON CONFLICT (publication_ref) DO NOTHING", "'RECORDED'", "'ALREADY'", "'NOT_FOUND'", "PUBLIC_RESULT_INVALID"]) {
      expect(record, needle).toContain(needle);
    }
    expect(record).not.toMatch(/\bUPDATE\b|\bDELETE\b|DO UPDATE/u);
  });

  it("is refused for a publication that is not live, or whose first copy was purged: the writer asks before it inserts", () => {
    const record = bodyOf(code(read(SQL_PATH)), "identity.record_public_debate_result");
    expect(record).toContain(`IF NOT ${LIVE}\n    OR ${PURGED} THEN\n    RETURN 'NOT_FOUND';\n  END IF;`);
    expect(record.lastIndexOf("'NOT_FOUND'")).toBeLessThan(record.indexOf("INSERT INTO identity.public_debate_result"));
  });

  it("is written only by the debate's owner in their own request, or by a login with the cross-account marker: 0206's two questions, first", () => {
    const record = bodyOf(code(read(SQL_PATH)), "identity.record_public_debate_result");
    const asks = "IF NOT identity.request_owner_matches(p_owner_ref)\n    OR NOT identity.page_memory_run_owned(p_owner_ref, core.run_of_publication(p_publication_ref)) THEN RETURN 'NOT_FOUND'; END IF;";
    expect(record).toContain(asks);
    // Before the row is even looked at: a caller who is not the owner learns nothing, not even whether a row is there.
    expect(record.indexOf(asks)).toBeLessThan(record.indexOf("RETURN 'ALREADY'"));
    expect(record).toContain("IF p_publication_ref IS NULL OR p_owner_ref IS NULL OR p_content IS NULL THEN");
    // The owner may run what it asks with.
    const owner = code(read(SQL_PATH)).slice(code(read(SQL_PATH)).indexOf("DO $public_debate_result_owner$"));
    for (const needle of ["'identity.request_owner_matches(uuid)'", "'identity.page_memory_run_owned(uuid,uuid)'", "'core.run_ownership_event'"]) {
      expect(owner, needle).toContain(needle);
    }
  });

  it("is unreadable after unpublish: the reader returns the row only while the publication is public, as 0147's reader of the page's reports", () => {
    const reader = bodyOf(code(read(SQL_PATH)), "identity.read_public_debate_result");
    expect(reader).toContain("WHERE result.publication_ref = p_publication_ref");
    expect(reader).toContain(`AND ${LIVE}`);
    // Decision 36: never once the page's first copy was purged, whether or not the sweep deleted the row yet.
    expect(reader).toContain(`AND NOT ${PURGED}`);
    // 0147's (and 0150's) reader of the page's reports asks the same of the same publication.
    expect(read("migrations/0150_public_review.sql")).toContain("AND core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref)");
    expect(reader).toContain("'content', result.content_ciphertext");
  });

  it("decision 36's purge: deletes the row of every page whose first copy was purged, bounded, under the table's own guard, switching nothing", () => {
    const purge = bodyOf(code(read(SQL_PATH)), nameOf(PURGE));
    for (const needle of ["IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN", "PUBLIC_RESULT_INVALID",
      "DELETE FROM identity.public_debate_result AS result WHERE result.publication_ref IN (",
      "WHERE EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'SNAPSHOT' AND purged.piece_id = due.publication_ref)",
      "ORDER BY due.publication_ref LIMIT p_limit);", "GET DIAGNOSTICS v_rows = ROW_COUNT;"]) {
      expect(purge, needle).toContain(needle);
    }
    expect(purge).not.toMatch(/\bUPDATE\b|\bINSERT\b|\bTRIGGER\b|\bTRUNCATE\b|session_replication_role/iu);
    // The owner may read 0151's receipts and delete its own rows.
    const owner = code(read(SQL_PATH)).slice(code(read(SQL_PATH)).indexOf("DO $public_debate_result_owner$"));
    expect(owner).toContain("'identity.public_review_purged'");
    expect(owner).toContain("'SELECT,INSERT,DELETE'");
  });

  it("the table and its definers are the owner's of 0147's page reader; two EXECUTE grants to the runtime, the purge to the marker alone; no role reads the table", () => {
    const raw = read(SQL_PATH);
    const sql = code(raw);
    expect(sql).toContain("WHERE p.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure;");
    for (const target of [`TABLE ${TABLE}`, ...[...DEFINERS, PURGE].map((signature) => `FUNCTION ${signature}`)]) {
      expect(sql, target).toContain(`EXECUTE pg_catalog.format('ALTER ${target} OWNER TO %I', v_page);`);
    }
    // The owner block is the one reviewed exception of the n1 audit (its dynamic SQL), with its reason.
    expect(raw).toMatch(/^-- n1: reviewed sets the owner of the one table and three functions this step creates\b/mu);
    expect([...sql.matchAll(/^GRANT ([^\n]+);$/gmu)].map((match) => match[1])).toEqual([
      ...DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature} TO debateai_runtime`), `EXECUTE ON FUNCTION ${PURGE} TO debateai_rls_all_accounts`]);
    expect(sql.match(/\bGRANT\b/giu)).toHaveLength(3);
    expect(sql).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(PURGE)} FROM PUBLIC,debateai_runtime,`, "mu"));
    expect(sql).toMatch(new RegExp(`^REVOKE ALL ON ${escapeRegExp(TABLE)} FROM PUBLIC,debateai_runtime,`, "mu"));
    for (const signature of [...DEFINERS, PURGE]) {
      expect(sql, signature).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(signature)} FROM PUBLIC`, "mu"));
      const body = bodyOf(sql, nameOf(signature));
      expect(body, signature).toContain("SECURITY DEFINER");
      expect(body, signature).toContain("SET search_path=pg_catalog");
    }
    // The delete guard: no caller (PUBLIC loses it), the creator's as 0275's guards, never a definer, and granted to no one.
    expect(sql).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(GUARD)} FROM PUBLIC;$`, "mu"));
    expect(sql).not.toContain(`'ALTER FUNCTION ${GUARD} OWNER`);
    const manifest = JSON.parse(read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")) as {
      privilegeDisclosures: Array<{ roleName: string; source: string; grants: string[] }> };
    expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SQL_PATH))
      .toEqual([{ roleName: "debateai_runtime", source: SQL_PATH, grants: DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature}`) },
        { roleName: "debateai_rls_all_accounts", source: SQL_PATH, grants: [`EXECUTE ON FUNCTION ${PURGE}`] }]);
  });

  it("is documented and listed", () => {
    const corpus = read("tests/support/shipped-corpus.manifest.txt").split("\n");
    for (const path of ["packages/db/src/migration-forward0276.ts", "packages/db/src/public-tree.ts"]) expect(corpus, path).toContain(path);
    const readme = read("migrations/lineage/README.md").replace(/\s+/gu, " ");
    for (const needle of ["(0276, below) the one hundred and sixty-fourth", "## The result on a public page (0276)", "`loadForward0276`",
      "MIGRATION_FORWARD0276_", "-- n1: expand", "-- n1: keeps-verifier", "tests/architecture/public-debate-result-0276-contract.test.ts"]) {
      expect(readme, needle).toContain(needle);
    }
  });
});
