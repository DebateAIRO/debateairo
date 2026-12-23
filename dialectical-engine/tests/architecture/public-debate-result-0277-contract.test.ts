import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { parseN1Header } from "../../packages/db/src/migration-n1.js";
import { auditMigrationN1Compatibility, auditMigrationReplaySafety, definedFunctionNames, definedRelationNames } from "../../tools/orphan-audit/src/index.js";

/**
 * 0277 (design 2026-12-22, plan Task 13): the end game a published debate shows, kept beside the page's copies (which the release before
 * parses strictly), one row per piece ('first', 'advice', an update's id), each sealed under the publication's own key and written once.
 * Modelled on 0147's `identity.public_debate_report` trigger for trigger: its content check, its truncate guard, its `reject_mutation`, its
 * reader's "while it is public". Definers only, no role reads the table; the runtime writes a debate's own pieces and reads a page's, the
 * cross-account marker alone writes an update's and runs the purge. Expand.
 */
const NAME = "0277_public_debate_result.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/public-debate-result-forward0277.json";
const PREVIOUS = "0276_path_result.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/path-result-forward0276.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
/** Every regular-expression metacharacter escaped, the backslash included (CodeQL js/incomplete-sanitization). */
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const TABLE = "identity.public_debate_result";
const RECORD = "identity.record_public_debate_result(uuid,uuid,jsonb,jsonb)";
const READ = "identity.read_public_debate_result(uuid)";
/** The API runtime's two. */
const DEFINERS = [RECORD, READ] as const;
/** An update's own writer: the page's sweep's, so the cross-account marker's alone, as 0171 made 0137's page writer. */
const RECORD_UPDATE = "identity.record_public_debate_result_update(uuid,uuid,jsonb)";
/** Decision 36's purge of the piece beside every purged copy: the cross-account marker's alone, as 0171 made 0151's purge. */
const PURGE = "identity.purge_public_debate_results(integer)";
/** The table's own delete guard (Task 5 fix round 1, 0065's law): a row goes only once the copy its piece stands beside was purged; no definer. */
const GUARD = "identity.public_debate_result_delete_guard()";
/** The marker's two. */
const MARKER = [RECORD_UPDATE, PURGE] as const;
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

describe("0277: the result on a public page", () => {
  it("is a step of the chain, after 0276, with its own loader and no amendment", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0277 } from './migration-forward0277.js';");
    expect(chain).toContain("loadForward0276,loadForward0277");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    expect(plan.forwardChain.find((step) => step.name === NAME)!.amendsPostconditionsOf).toEqual([]);
    const loader = read("packages/db/src/migration-forward0277.ts");
    for (const name of [TABLE, ...DEFINERS, ...MARKER, GUARD]) expect(loader, name).toContain(`"${name}"`);
    expect(loader).toContain("MIGRATION_FORWARD0277_");
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
  });

  it("is bound to 0276's manifest and to the verifier in force", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string };
    expect(manifest).toEqual({
      version: "public-debate-result-forward0277-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
  });

  it("says truthfully that it is expand and keeps the verifier: four definers and a delete guard of its own, nothing earlier redefined, no trigger switched, and the n1 audit finds nothing", () => {
    expect(parseN1Header(NAME, read(SQL_PATH))).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    const sql = code(read(SQL_PATH));
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_0-9.]+)\(/gmu)].map((match) => match[1])).toEqual([GUARD, RECORD, RECORD_UPDATE, READ, PURGE].map(nameOf));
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

  it("holds 0147's sealed copy check: the publication's own key id, every part of the envelope, and its 2 MiB bound, for one named piece", () => {
    const table = tableBody(code(read(SQL_PATH)), TABLE);
    expect(table).toContain("publication_ref uuid NOT NULL REFERENCES serve.publication_snapshot(publication_ref)");
    expect(table).toContain("CONSTRAINT public_debate_result_pkey PRIMARY KEY (publication_ref, piece)");
    expect(table).toContain("recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()");
    // 0147's check of identity.public_debate_report, line for line, its bound included.
    const report = tableBody(code(read("migrations/0147_public_tree.sql")), "identity.public_debate_report");
    const checkOf = (body: string, opening: string): string[] => body.slice(body.indexOf(opening) + opening.length).split("\n").map((line) => line.trim());
    const all = checkOf(table, "CHECK (COALESCE(");
    const ours = all.slice(0, all.findIndex((line) => line.includes("octet_length")) + 1);
    const theirs = checkOf(report, "CHECK (").slice(0, ours.length);
    expect(ours.slice(0, -1)).toEqual(theirs.slice(0, -1));
    expect(theirs.at(-1)).toBe("AND octet_length(content_ciphertext::text) <= 2097152),");
    // The same 2 MiB (a piece holds an end game, the settled lines and a notebook), and the whole check false where 0147's is NULL (an object
    // with none of the envelope's members).
    expect(ours.at(-1)).toBe("AND octet_length(content_ciphertext::text) <= 2097152, false)),");
    for (const needle of ["content_ciphertext->>'keyId' = 'publication-snapshot:' || publication_ref::text || ':v1'", "length(content_ciphertext->>'tag') > 0"]) {
      expect(table, needle).toContain(needle);
    }
    // Codes, ids and a time only in the clear: the one text column is the piece's name, a fixed word or an id, never a person's text.
    expect([...table.matchAll(/^ {2}([a-z_]+) text\b/gmu)].map((match) => match[1])).toEqual(["piece"]);
    expect(table).toContain("CHECK (piece IN ('first', 'advice') OR piece ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')");
  });

  it("a row is insert-once: append-only, one per piece of a publication, the first kept", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain(`SELECT core.install_truncate_guard('${TABLE}');`);
    expect(sql).toContain(`CREATE TRIGGER reject_mutation BEFORE UPDATE ON ${TABLE}\nFOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();`);
    // DELETE: the table's own guard, a row trigger, refusing with 0000's SQLSTATE and words unless 0151's receipt for the copy it stands beside is there.
    expect(sql).toContain(`CREATE TRIGGER reject_unpurged_delete BEFORE DELETE ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION ${GUARD};`);
    const guard = bodyOf(sql, nameOf(GUARD));
    for (const needle of ["RETURNS trigger", "SET search_path=pg_catalog",
      "IF NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE (purged.piece_kind = 'SNAPSHOT' AND OLD.piece = 'first' AND purged.piece_id = OLD.publication_ref)",
      "OR (purged.piece_kind = 'UPDATE' AND purged.piece_id::text = OLD.piece)) THEN",
      "RAISE EXCEPTION 'append-only or immutable table % rejects %', TG_TABLE_NAME, TG_OP USING ERRCODE = '55000';", "RETURN OLD;"]) {
      expect(guard, needle).toContain(needle);
    }
    expect(guard).not.toContain("SECURITY DEFINER");
    expect(read("migrations/0000_s00.sql")).toContain("RAISE EXCEPTION 'append-only or immutable table % rejects %', TG_TABLE_NAME, TG_OP\n    USING ERRCODE = '55000';");
    // No receipt ever names 'advice': 0151's kinds are SNAPSHOT, UPDATE and REPORT, and the guard asks 'first' or an update's id by name.
    expect(guard).not.toContain("advice");
    for (const writer of [RECORD, RECORD_UPDATE]) {
      const record = bodyOf(sql, nameOf(writer));
      for (const needle of ["ON CONFLICT (publication_ref, piece) DO NOTHING", "IF FOUND THEN RETURN 'RECORDED'; END IF;\n  RETURN 'ALREADY';", "'NOT_FOUND'", "PUBLIC_RESULT_INVALID"]) {
        expect(record, needle).toContain(needle);
      }
      expect(record).not.toMatch(/\bDELETE\b|DO UPDATE|\bUPDATE (?:identity|core|serve)\b/u);
    }
    // 'first' and 'advice' in one call: the end game may be missing, the advice flag never.
    expect(bodyOf(sql, nameOf(RECORD))).toContain("FROM (VALUES ('first', p_content), ('advice', p_advice)) AS given(piece, content)\n  WHERE given.content IS NOT NULL");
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
    expect(record).toContain("IF p_publication_ref IS NULL OR p_owner_ref IS NULL OR p_advice IS NULL THEN");
    // The owner may run what it asks with.
    const owner = code(read(SQL_PATH)).slice(code(read(SQL_PATH)).indexOf("DO $public_debate_result_owner$"));
    for (const needle of ["'identity.request_owner_matches(uuid)'", "'identity.page_memory_run_owned(uuid,uuid)'", "'core.run_ownership_event'"]) {
      expect(owner, needle).toContain(needle);
    }
  });

  it("an update's piece: only a finished version an allowed contribution on this very page caused, not closed by a review nor purged, on a public page; no owner asked for", () => {
    const record = bodyOf(code(read(SQL_PATH)), nameOf(RECORD_UPDATE));
    for (const needle of [`IF NOT ${LIVE}`, "purged.piece_kind = 'UPDATE' AND purged.piece_id = p_update_id",
      "FROM identity.main_answer_update AS answer\n          WHERE answer.update_id = p_update_id AND answer.outcome <> 'FAILED'",
      "WHERE answer.update_id = p_update_id AND answer.outcome <> 'FAILED' AND answer.publication_ref = p_publication_ref",
      "WHERE contribution.outcome = 'ALLOWED' AND contribution.publication_ref = p_publication_ref AND contribution.root_run_id = version.root_run_id",
      "AND NOT identity.public_review_row_closed(version.dig_run_id, version.recorded_at)", "VALUES (p_publication_ref, p_update_id::text, p_content)"]) {
      expect(record, needle).toContain(needle);
    }
    expect(record.lastIndexOf("'NOT_FOUND'")).toBeLessThan(record.indexOf("INSERT INTO identity.public_debate_result"));
    expect(record).not.toMatch(/request_owner_matches|page_memory_run_owned|identity\."user"/u);
  });

  it("is unreadable after unpublish: the reader returns the pieces only while the publication is public, as 0147's reader of the page's reports", () => {
    const reader = bodyOf(code(read(SQL_PATH)), "identity.read_public_debate_result");
    expect(reader).toContain("WHERE result.publication_ref = p_publication_ref");
    expect(reader).toContain(`WHERE ${LIVE}`);
    // Decision 36: 'first' never once the page's first copy was purged, whether or not the sweep deleted the row yet; 'advice' stays.
    expect(reader).toContain(`(result.piece = 'advice' OR (result.piece = 'first'\n      AND NOT ${PURGED}))`);
    // An update's piece: a version the page shows, by its public reference, until that version was purged. No run's own id is told.
    for (const needle of ["SELECT reference.public_ref::text, result.recorded_at, result.content_ciphertext FROM identity.public_debate_update AS update_row",
      "AND NOT identity.public_review_row_off(p_publication_ref, update_row.update_id, update_row.dig_run_id, update_row.update_seq)",
      "AND NOT EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE purged.piece_kind = 'UPDATE' AND purged.piece_id = update_row.update_id)"]) {
      expect(reader, needle).toContain(needle);
    }
    // 0147's (and 0150's) reader of the page's reports asks the same of the same publication.
    expect(read("migrations/0150_public_review.sql")).toContain("AND core.run_is_published(core.run_of_publication(p_publication_ref), p_publication_ref)");
    expect(reader).toContain("'piece', shown.piece, 'recorded_at', shown.recorded_at, 'content', shown.content");
  });

  it("decision 36's purge: deletes the piece beside every copy that was purged, bounded, under the table's own guard, switching nothing", () => {
    const purge = bodyOf(code(read(SQL_PATH)), nameOf(PURGE));
    for (const needle of ["IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN", "PUBLIC_RESULT_INVALID",
      "DELETE FROM identity.public_debate_result AS result WHERE (result.publication_ref, result.piece) IN (",
      "WHERE EXISTS (SELECT 1 FROM identity.public_review_purged AS purged WHERE (purged.piece_kind = 'SNAPSHOT' AND due.piece = 'first' AND purged.piece_id = due.publication_ref)",
      "OR (purged.piece_kind = 'UPDATE' AND purged.piece_id::text = due.piece))", "ORDER BY due.publication_ref, due.piece LIMIT p_limit);", "GET DIAGNOSTICS v_rows = ROW_COUNT;"]) {
      expect(purge, needle).toContain(needle);
    }
    expect(purge).not.toContain("advice");
    expect(purge).not.toMatch(/\bUPDATE (?:identity|core|serve)\b|\bINSERT\b|\bTRIGGER\b|\bTRUNCATE\b|session_replication_role/iu);
    // The owner may read 0151's receipts and delete its own rows.
    const owner = code(read(SQL_PATH)).slice(code(read(SQL_PATH)).indexOf("DO $public_debate_result_owner$"));
    expect(owner).toContain("'identity.public_review_purged'");
    expect(owner).toContain("'SELECT,INSERT,DELETE'");
  });

  it("the table and its definers are the owner's of 0147's page reader; two EXECUTE grants to the runtime, two to the marker alone; no role reads the table", () => {
    const raw = read(SQL_PATH);
    const sql = code(raw);
    expect(sql).toContain("WHERE p.oid = 'identity.read_public_debate_reports(uuid)'::regprocedure;");
    for (const target of [`TABLE ${TABLE}`, ...[...DEFINERS, ...MARKER].map((signature) => `FUNCTION ${signature}`)]) {
      expect(sql, target).toContain(`EXECUTE pg_catalog.format('ALTER ${target} OWNER TO %I', v_page);`);
    }
    // The owner block is the one reviewed exception of the n1 audit (its dynamic SQL), with its reason.
    expect(raw).toMatch(/^-- n1: reviewed sets the owner of the one table and four functions this step creates\b/mu);
    expect([...sql.matchAll(/^GRANT ([^\n]+);$/gmu)].map((match) => match[1])).toEqual([
      ...DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature} TO debateai_runtime`),
      ...MARKER.map((signature) => `EXECUTE ON FUNCTION ${signature} TO debateai_rls_all_accounts`)]);
    expect(sql.match(/\bGRANT\b/giu)).toHaveLength(4);
    for (const signature of MARKER) expect(sql, signature).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(signature)} FROM PUBLIC,debateai_runtime,`, "mu"));
    expect(sql).toMatch(new RegExp(`^REVOKE ALL ON ${escapeRegExp(TABLE)} FROM PUBLIC,debateai_runtime,`, "mu"));
    for (const signature of [...DEFINERS, ...MARKER]) {
      expect(sql, signature).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(signature)} FROM PUBLIC`, "mu"));
      const body = bodyOf(sql, nameOf(signature));
      expect(body, signature).toContain("SECURITY DEFINER");
      expect(body, signature).toContain("SET search_path=pg_catalog");
    }
    // The delete guard: no caller (PUBLIC loses it), the creator's as 0276's guards, never a definer, and granted to no one.
    expect(sql).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(GUARD)} FROM PUBLIC;$`, "mu"));
    expect(sql).not.toContain(`'ALTER FUNCTION ${GUARD} OWNER`);
    const manifest = JSON.parse(read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")) as {
      privilegeDisclosures: Array<{ roleName: string; source: string; grants: string[] }> };
    expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SQL_PATH))
      .toEqual([{ roleName: "debateai_runtime", source: SQL_PATH, grants: DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature}`) },
        { roleName: "debateai_rls_all_accounts", source: SQL_PATH, grants: MARKER.map((signature) => `EXECUTE ON FUNCTION ${signature}`) }]);
  });

  it("is documented and listed", () => {
    const corpus = read("tests/support/shipped-corpus.manifest.txt").split("\n");
    for (const path of ["packages/db/src/migration-forward0277.ts", "packages/db/src/public-tree.ts"]) expect(corpus, path).toContain(path);
    const readme = read("migrations/lineage/README.md").replace(/\s+/gu, " ");
    for (const needle of ["(0277, below) the one hundred and sixty-fifth", "## The result on a public page (0277)", "`loadForward0277`",
      "MIGRATION_FORWARD0277_", "-- n1: expand", "-- n1: keeps-verifier", "tests/architecture/public-debate-result-0277-contract.test.ts"]) {
      expect(readme, needle).toContain(needle);
    }
    // Its database tests run on every pull request.
    const onEveryChange = read("tests/ci-integration-auth.txt").split("\n");
    for (const file of ["public-debate-result-0277", "s8-publication-database"]) expect(onEveryChange, file).toContain(`tests/integration/${file}.test.ts`);
  });
});
