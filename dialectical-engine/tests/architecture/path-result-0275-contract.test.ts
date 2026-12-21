import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTENT_CARRIERS } from "../../packages/crypto/src/index.js";
import { PATH_RESULT_CARRIERS } from "../../packages/db/src/path-results.js";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { parseN1Header } from "../../packages/db/src/migration-n1.js";
import { auditMigrationReplaySafety, definedRelationNames } from "../../tools/orphan-audit/src/index.js";

/**
 * 0275 (intent first, part 3a, plan decision 3): the result a debate hands the person who asked for a thing, the first one built, once per
 * debate, sealed under the debate's own key and bound to the run. Copied from 0160's `core.path_gap_round` trigger for trigger; access as
 * 0160's gap round's stands after 0171: definers only, no role reads the table, the runtime alone runs the writer and the reader. Expand.
 * Its second table, `core.path_result_part` (final review C1, the way back): what a result debate's path settles and the result a report
 * was told of, kept where the release before never looks, each part sealed once under the same run key and bound to its name.
 */
const NAME = "0275_path_result.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/path-result-forward0275.json";
const PREVIOUS = "0274_run_ready_by.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/run-ready-by-forward0274.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
/** Every regular-expression metacharacter escaped, the backslash included (CodeQL js/incomplete-sanitization). */
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const TABLE = "core.path_result";
const GUARDS = ["core.enforce_content_ciphertext_path_result", "core.enforce_content_attestation_v2_path_result"] as const;
const DEFINERS = ["core.record_path_result(uuid,jsonb,bytea)", "core.read_path_result(uuid)"] as const;
const PART_TABLE = "core.path_result_part";
const PART_GUARDS = ["core.enforce_content_ciphertext_path_result_part", "core.enforce_content_attestation_v2_path_result_part"] as const;
const PART_DEFINERS = ["core.record_path_result_part(uuid,text,jsonb,bytea)", "core.read_path_result_parts(uuid)"] as const;
const ALL_DEFINERS = [...DEFINERS, ...PART_DEFINERS] as const;
const PART_NAME = "^(settled:b[1-8]|report:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$";
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
const tableBody = (sql: string, table: string): string => {
  const at = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("\n);", at));
};
const bodyOf = (sql: string, name: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at)));
};

describe("0275: the result a debate hands over", () => {
  it("is a step of the chain, after 0274, with its own loader and no amendment", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0275 } from './migration-forward0275.js';");
    expect(chain).toContain("loadForward0274,loadForward0275");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    expect(plan.forwardChain.find((step) => step.name === NAME)!.amendsPostconditionsOf).toEqual([]);
    const loader = read("packages/db/src/migration-forward0275.ts");
    for (const name of [TABLE, PART_TABLE, ...[...GUARDS, ...PART_GUARDS].map((guard) => `${guard}()`), ...ALL_DEFINERS]) {
      expect(loader, name).toContain(`"${name}"`);
    }
    expect(loader).toContain("MIGRATION_FORWARD0275_");
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
  });

  it("is bound to 0274's manifest and to the verifier in force", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string };
    expect(manifest).toEqual({
      version: "path-result-forward0275-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
  });

  it("says truthfully that it is expand and keeps the verifier: it creates its tables' own guards and definers and redefines nothing", () => {
    expect(parseN1Header(NAME, read(SQL_PATH))).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    const sql = code(read(SQL_PATH));
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_0-9.]+)\(/gmu)].map((match) => match[1]))
      .toEqual([...GUARDS, ...DEFINERS.map(nameOf), ...PART_GUARDS, ...PART_DEFINERS.map(nameOf)]);
    expect(sql).not.toMatch(/^\s*(ALTER|DROP) (TABLE|FUNCTION)/mu);
  });

  it("passes the replay audit, and its tables are new", async () => {
    const sql = read(SQL_PATH);
    const plan = await loadMigrationPlan();
    expect(auditMigrationReplaySafety(SQL_PATH, sql, {
      plan, migrateSource: read("packages/db/src/index.ts"), transactionSource: read("packages/db/src/migration-transaction.ts")
    })).toEqual([]);
    expect([...definedRelationNames(sql)]).toEqual([TABLE, PART_TABLE]);
    const earlier = readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry) && entry < NAME);
    for (const table of [TABLE, PART_TABLE]) {
      expect(earlier.some((name) => definedRelationNames(read(`migrations/${name}`)).includes(table)), table).toBe(false);
    }
  });

  it("the row is insert-once: append-only, one per debate, the first kept", () => {
    const sql = code(read(SQL_PATH));
    const table = tableBody(sql, TABLE);
    expect(table).toContain("run_id uuid PRIMARY KEY REFERENCES core.run(run_id)");
    expect(table).toContain("recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()");
    expect(table).toContain("content_attestation bytea NOT NULL");
    // The gap round's bound, sealed: tests/integration/path-results-repository.
    expect(table).toContain("content_ciphertext jsonb NOT NULL CONSTRAINT path_result_content_size CHECK (octet_length(content_ciphertext::text) <= 262144)");
    // Codes and a time only in the clear: no text column at all.
    expect(table).not.toMatch(/^ {2}[a-z_]+ text\b/mu);
    expect(sql).toContain(`SELECT core.install_truncate_guard('${TABLE}');`);
    expect(sql).toContain(`CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON ${TABLE}\nFOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();`);
    const record = bodyOf(sql, "core.record_path_result");
    for (const needle of ["pg_advisory_xact_lock", "IF EXISTS (SELECT 1 FROM core.path_result AS result WHERE result.run_id = p_run_id) THEN RETURN 'ALREADY'; END IF;",
      "ON CONFLICT (run_id) DO NOTHING", "'RECORDED'", "'ALREADY'", "PATH_RESULTS_INVALID"]) {
      expect(record, needle).toContain(needle);
    }
    expect(record).not.toMatch(/\bUPDATE\b|\bDELETE\b|DO UPDATE/u);
  });

  it("refuses plaintext: a debate without content encryption keeps no row, and the content must be an envelope", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain(`CREATE TRIGGER enforce_content_ciphertext BEFORE INSERT ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_content_ciphertext_path_result();`);
    const plaintext = bodyOf(sql, "core.enforce_content_ciphertext_path_result");
    expect(plaintext).toContain("core.run_uses_content_encryption(NEW.run_id)");
    expect(plaintext).toContain("'CONTENT_ENCRYPTION_REQUIRED: core.path_result'");
    expect(plaintext).toContain("NOT core.is_content_envelope(NEW.content_ciphertext)");
    expect(plaintext).toContain("'CONTENT_PLAINTEXT_WRITE_FORBIDDEN: core.path_result'");
    expect(PATH_RESULT_CARRIERS.result).toBe(TABLE);
    expect(CONTENT_CARRIERS as readonly string[]).toContain(TABLE);
  });

  it("refuses a wrong attestation: the envelope is the one the run's own secret signed for this table and this run", () => {
    const sql = code(read(SQL_PATH));
    // The `aaa_` prefix orders the attestation guard first, before the plaintext guard and the erasure barrier.
    expect(sql).toContain(`CREATE TRIGGER aaa_enforce_content_attestation_v2 BEFORE INSERT ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_content_attestation_v2_path_result();`);
    const attestation = bodyOf(sql, "core.enforce_content_attestation_v2_path_result");
    for (const needle of ["SECURITY DEFINER", "TG_TABLE_SCHEMA || '.' || TG_TABLE_NAME", "NEW.run_id::text", "'content_ciphertext', NEW.content_ciphertext",
      "core.run_content_attestation_secret", "octet_length(NEW.content_attestation) <> 32", "MESSAGE = 'CONTENT_ATTESTATION_INVALID'",
      "NEW.content_attestation := expected_attestation;"]) {
      expect(attestation, needle).toContain(needle);
    }
    // The copied guard is 0160's gap round's, word for word but for the table it names.
    const gapRound = bodyOf(code(read("migrations/0160_path_results.sql")), "core.enforce_content_attestation_v2_path_gap_round");
    expect(attestation.replace("path_result", "path_gap_round")).toBe(gapRound);
  });

  it("refuses after erasure: the barrier on every insert, and the writer and the reader answer RUN_ERASED and NULL", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain(`CREATE TRIGGER enforce_erasure_barrier BEFORE INSERT ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_erasure_barrier();`);
    const erased = "COALESCE(core.run_uses_content_encryption(p_run_id), false) AND NOT core.run_private_content_is_live(p_run_id)";
    const record = bodyOf(sql, "core.record_path_result");
    expect(record).toContain(`IF ${erased} THEN\n    RETURN 'RUN_ERASED';`);
    // Asked before the lock and the insert.
    expect(record.indexOf("'RUN_ERASED'")).toBeLessThan(record.indexOf("pg_advisory_xact_lock"));
    expect(bodyOf(sql, "core.read_path_result")).toContain(`IF ${erased} THEN RETURN NULL; END IF;`);
  });

  it("four EXECUTE grants to the runtime only, no role reads a table, and no new core function is left to PUBLIC", () => {
    const sql = code(read(SQL_PATH));
    expect([...sql.matchAll(/^GRANT ([^\n]+);$/gmu)].map((match) => match[1])).toEqual(ALL_DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature} TO debateai_runtime`));
    expect(sql.match(/\bGRANT\b/giu)).toHaveLength(4);
    for (const table of [TABLE, PART_TABLE]) {
      expect(sql, table).toMatch(new RegExp(`^REVOKE ALL ON ${escapeRegExp(table)} FROM PUBLIC,debateai_runtime,`, "mu"));
    }
    for (const signature of [...[...GUARDS, ...PART_GUARDS].map((name) => `${name}()`), ...ALL_DEFINERS]) {
      expect(sql, signature).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(signature)} FROM PUBLIC`, "mu"));
    }
    for (const definer of ALL_DEFINERS) {
      const body = bodyOf(sql, nameOf(definer));
      expect(body, definer).toContain("SECURITY DEFINER");
      expect(body, definer).toContain("SET search_path=pg_catalog");
    }
    const manifest = JSON.parse(read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")) as {
      privilegeDisclosures: Array<{ roleName: string; source: string; grants: string[] }> };
    expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SQL_PATH))
      .toEqual([{ roleName: "debateai_runtime", source: SQL_PATH, grants: ALL_DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature}`) }]);
  });

  /* ------------------------------------------------------------------ the parts (final review C1, the way back) */

  it("a part is insert-once: append-only, one per (debate, part name), the first kept, its name one of the two kinds", () => {
    const sql = code(read(SQL_PATH));
    const table = tableBody(sql, PART_TABLE);
    expect(table).toContain("run_id uuid NOT NULL REFERENCES core.run(run_id)");
    expect(table).toContain(`CHECK (part ~ '${PART_NAME}')`);
    expect(table).toContain("PRIMARY KEY (run_id, part)");
    expect(table).toContain("content_ciphertext jsonb NOT NULL CONSTRAINT path_result_part_content_size CHECK (octet_length(content_ciphertext::text) <= 262144)");
    expect(table).toContain("content_attestation bytea NOT NULL");
    // The only text in the clear is the part's name, a code.
    expect([...table.matchAll(/^ {2}([a-z_]+) text\b/gmu)].map((match) => match[1])).toEqual(["part"]);
    expect(sql).toContain(`SELECT core.install_truncate_guard('${PART_TABLE}');`);
    expect(sql).toContain(`CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON ${PART_TABLE}\nFOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();`);
    const record = bodyOf(sql, "core.record_path_result_part");
    for (const needle of ["pg_advisory_xact_lock", `p_part !~ '${PART_NAME}'`,
      "IF EXISTS (SELECT 1 FROM core.path_result_part AS part WHERE part.run_id = p_run_id AND part.part = p_part) THEN RETURN 'ALREADY'; END IF;",
      "ON CONFLICT (run_id, part) DO NOTHING", "'RECORDED'", "'ALREADY'", "PATH_RESULTS_INVALID"]) {
      expect(record, needle).toContain(needle);
    }
    expect(record.indexOf("PATH_RESULTS_INVALID")).toBeLessThan(record.indexOf("core.run_uses_content_encryption"));
    expect(record).not.toMatch(/\bUPDATE\b|\bDELETE\b|DO UPDATE/u);
  });

  it("a part refuses plaintext and a wrong attestation (bound to its own name), and after erasure", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain(`CREATE TRIGGER aaa_enforce_content_attestation_v2 BEFORE INSERT ON ${PART_TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_content_attestation_v2_path_result_part();`);
    expect(sql).toContain(`CREATE TRIGGER enforce_content_ciphertext BEFORE INSERT ON ${PART_TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_content_ciphertext_path_result_part();`);
    expect(sql).toContain(`CREATE TRIGGER enforce_erasure_barrier BEFORE INSERT ON ${PART_TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_erasure_barrier();`);
    const plaintext = bodyOf(sql, "core.enforce_content_ciphertext_path_result_part");
    expect(plaintext).toContain("'CONTENT_ENCRYPTION_REQUIRED: core.path_result_part'");
    expect(plaintext).toContain("'CONTENT_PLAINTEXT_WRITE_FORBIDDEN: core.path_result_part'");
    // The copied guard is 0160's answer so far's, word for word but for its name and the key it binds (the part, not the path).
    const after = (body: string): string => body.slice(body.indexOf("RETURNS trigger"));
    const outcome = after(bodyOf(code(read("migrations/0160_path_results.sql")), "core.enforce_content_attestation_v2_path_outcome"));
    expect(after(bodyOf(sql, "core.enforce_content_attestation_v2_path_result_part")).replaceAll("NEW.part", "NEW.path_id")).toBe(outcome);
    const erased = "COALESCE(core.run_uses_content_encryption(p_run_id), false) AND NOT core.run_private_content_is_live(p_run_id)";
    const record = bodyOf(sql, "core.record_path_result_part");
    expect(record).toContain(`IF ${erased} THEN\n    RETURN 'RUN_ERASED';`);
    expect(record.indexOf("'RUN_ERASED'")).toBeLessThan(record.indexOf("pg_advisory_xact_lock"));
    expect(bodyOf(sql, "core.read_path_result_parts")).toContain(`IF ${erased} THEN RETURN NULL; END IF;`);
    expect(PATH_RESULT_CARRIERS.part).toBe(PART_TABLE);
    expect(CONTENT_CARRIERS as readonly string[]).toContain(PART_TABLE);
  });

  it("is documented and listed", () => {
    const corpus = read("tests/support/shipped-corpus.manifest.txt").split("\n");
    for (const path of ["packages/db/src/migration-forward0275.ts", "packages/db/src/path-results.ts"]) expect(corpus, path).toContain(path);
    const readme = read("migrations/lineage/README.md").replace(/\s+/gu, " ");
    for (const needle of ["(0275, below) the one hundred and sixty-third", "## The result a debate hands over (0275)", "`loadForward0275`",
      "MIGRATION_FORWARD0275_", "-- n1: expand", "-- n1: keeps-verifier", "tests/architecture/path-result-0275-contract.test.ts"]) {
      expect(readme, needle).toContain(needle);
    }
  });
});
