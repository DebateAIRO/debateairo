import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONTENT_CARRIERS } from "../../packages/crypto/src/index.js";
import { PATH_RESULT_CARRIERS } from "../../packages/db/src/path-results.js";
import { loadMigrationPlan } from "../../packages/db/src/migration-lineage.js";
import { parseN1Header } from "../../packages/db/src/migration-n1.js";
import { auditMigrationReplaySafety, definedRelationNames } from "../../tools/orphan-audit/src/index.js";

/**
 * 0280 (intent first, part 3a; reshaped by stage 1 "one answer", Task 4): what is kept beside a debate's answer, in one table of sealed
 * parts, `core.path_result_part`, each written once under the debate's own key and bound to its name: an answer version's end game and the
 * notebook it was written from, and (final review C1, the way back) what a result debate's path settles and the result a report was told of,
 * all where the release before never looks. Copied from 0160's sealed tables trigger for trigger; access as 0160's gap round's stands after
 * 0171: definers only, no role reads the table, the runtime alone runs the definers. Expand.
 */
const NAME = "0280_path_result.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/path-result-forward0280.json";
const PREVIOUS = "0279_waiting_run_handover.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/waiting-run-handover-forward0279.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
/** Every regular-expression metacharacter escaped, the backslash included (CodeQL js/incomplete-sanitization). */
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const TABLE = "core.path_result_part";
const GUARDS = ["core.enforce_content_ciphertext_path_result_part", "core.enforce_content_attestation_v2_path_result_part"] as const;
const DEFINERS = ["core.record_path_result_part(uuid,text,jsonb,bytea)", "core.read_path_result_parts(uuid,text)", "core.read_end_game_turn(uuid)",
  "core.run_has_end_game(uuid)"] as const;
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PART_NAME = `^(settled:b[1-8]|report:${UUID}|endgame:(first|${UUID})|notebook:(first|${UUID}))$`;
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
const tableBody = (sql: string, table: string): string => {
  const at = sql.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("\n);", at));
};
const bodyOf = (sql: string, name: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at)));
};

describe("0280: what is kept beside a debate's answer", () => {
  it("is a step of the chain, after 0279, with its own loader and no amendment", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0280 } from './migration-forward0280.js';");
    expect(chain).toContain("loadForward0279,loadForward0280");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    expect(plan.forwardChain.find((step) => step.name === NAME)!.amendsPostconditionsOf).toEqual([]);
    const loader = read("packages/db/src/migration-forward0280.ts");
    for (const name of [TABLE, ...GUARDS.map((guard) => `${guard}()`), ...DEFINERS]) {
      expect(loader, name).toContain(`"${name}"`);
    }
    expect(loader).toContain("MIGRATION_FORWARD0280_");
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
  });

  it("is bound to 0279's manifest and to the verifier in force", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string };
    expect(manifest).toEqual({
      version: "path-result-forward0280-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
  });

  it("says truthfully that it is expand and keeps the verifier: it creates its table's own guards and definers and redefines nothing", () => {
    expect(parseN1Header(NAME, read(SQL_PATH))).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    const sql = code(read(SQL_PATH));
    expect([...sql.matchAll(/^CREATE OR REPLACE FUNCTION ([a-z_0-9.]+)\(/gmu)].map((match) => match[1]))
      .toEqual([...GUARDS, ...DEFINERS.map(nameOf)]);
    expect(sql).not.toMatch(/^\s*(ALTER|DROP) (TABLE|FUNCTION)/mu);
    // The table of one result per debate, and its four functions, went before any database had them.
    expect(sql).not.toMatch(/CREATE TABLE IF NOT EXISTS core\.path_result \(/u);
    expect(sql).not.toMatch(/core\.(record_|read_)?path_result\b|_path_result\(/u);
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

  it("four EXECUTE grants to the runtime only, no role reads the table, and no new core function is left to PUBLIC", () => {
    const sql = code(read(SQL_PATH));
    expect([...sql.matchAll(/^GRANT ([^\n]+);$/gmu)].map((match) => match[1])).toEqual(DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature} TO debateai_runtime`));
    expect(sql.match(/\bGRANT\b/giu)).toHaveLength(4);
    expect(sql).toMatch(new RegExp(`^REVOKE ALL ON ${escapeRegExp(TABLE)} FROM PUBLIC,debateai_runtime,`, "mu"));
    for (const signature of [...GUARDS.map((name) => `${name}()`), ...DEFINERS]) {
      expect(sql, signature).toMatch(new RegExp(`^REVOKE ALL ON FUNCTION ${escapeRegExp(signature)} FROM PUBLIC`, "mu"));
    }
    for (const definer of DEFINERS) {
      const body = bodyOf(sql, nameOf(definer));
      expect(body, definer).toContain("SECURITY DEFINER");
      expect(body, definer).toContain("SET search_path=pg_catalog");
    }
    const manifest = JSON.parse(read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")) as {
      privilegeDisclosures: Array<{ roleName: string; source: string; grants: string[] }> };
    expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SQL_PATH))
      .toEqual([{ roleName: "debateai_runtime", source: SQL_PATH, grants: DEFINERS.map((signature) => `EXECUTE ON FUNCTION ${signature}`) }]);
  });

  it("a part is insert-once: append-only, one per (debate, part name), the first kept, its name one of the four kinds", () => {
    const sql = code(read(SQL_PATH));
    const table = tableBody(sql, TABLE);
    expect(table).toContain("run_id uuid NOT NULL REFERENCES core.run(run_id)");
    expect(table).toContain(`CHECK (part ~ '${PART_NAME}')`);
    expect(table).toContain("PRIMARY KEY (run_id, part)");
    expect(table).toContain("content_ciphertext jsonb NOT NULL CONSTRAINT path_result_part_content_size CHECK (octet_length(content_ciphertext::text) <= "
      + "CASE WHEN part LIKE 'settled:%' THEN 262144 ELSE 1048576 END)");
    expect(table).toContain("content_attestation bytea NOT NULL");
    // The only text in the clear is the part's name, a code.
    expect([...table.matchAll(/^ {2}([a-z_]+) text\b/gmu)].map((match) => match[1])).toEqual(["part"]);
    expect(sql).toContain(`SELECT core.install_truncate_guard('${TABLE}');`);
    expect(sql).toContain(`CREATE TRIGGER reject_mutation BEFORE UPDATE OR DELETE ON ${TABLE}\nFOR EACH STATEMENT EXECUTE FUNCTION core.reject_mutation();`);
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
    expect(sql).toContain(`CREATE TRIGGER aaa_enforce_content_attestation_v2 BEFORE INSERT ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_content_attestation_v2_path_result_part();`);
    expect(sql).toContain(`CREATE TRIGGER enforce_content_ciphertext BEFORE INSERT ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_content_ciphertext_path_result_part();`);
    expect(sql).toContain(`CREATE TRIGGER enforce_erasure_barrier BEFORE INSERT ON ${TABLE}\nFOR EACH ROW EXECUTE FUNCTION core.enforce_erasure_barrier();`);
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
    expect(PATH_RESULT_CARRIERS.part).toBe(TABLE);
    expect(CONTENT_CARRIERS as readonly string[]).toContain(TABLE);
    // The table that went is nobody's carrier.
    expect(CONTENT_CARRIERS as readonly string[]).not.toContain("core.path_result");
    expect(Object.values(PATH_RESULT_CARRIERS) as readonly string[]).not.toContain("core.path_result");
  });

  it("the reader hands out one kind of part, named by the caller, and refuses a kind it does not know before any read", () => {
    const parts = bodyOf(code(read(SQL_PATH)), "core.read_path_result_parts");
    expect(parts).toContain("p_kind IS NULL OR p_kind NOT IN ('settled', 'report', 'endgame', 'notebook')");
    expect(parts.indexOf("PATH_RESULTS_INVALID")).toBeLessThan(parts.indexOf("core.run_uses_content_encryption"));
    expect(parts).toContain("WHERE part.run_id = p_run_id AND pg_catalog.starts_with(part.part, p_kind || ':')");
  });

  it("whether a debate has an end game is read from the names alone, an erased debate's too; the turn counts the newest task's retries and re-openings", () => {
    const sql = code(read(SQL_PATH));
    const has = bodyOf(sql, "core.run_has_end_game");
    expect(has).toContain("pg_catalog.starts_with(part.part, 'endgame:')");
    expect(has).not.toMatch(/content|run_private_content_is_live/u);
    const turn = bodyOf(sql, "core.read_end_game_turn");
    expect(turn).toContain("ORDER BY item.created_at_seq DESC LIMIT 1");
    for (const table of ["core.work_item_retry", "core.work_item_reopen"]) expect(turn, table).toContain(`FROM ${table} AS`);
  });

  it("is documented and listed", () => {
    const corpus = read("tests/support/shipped-corpus.manifest.txt").split("\n");
    for (const path of ["packages/db/src/migration-forward0280.ts", "packages/db/src/path-results.ts", "packages/db/src/end-game-parts.ts"]) expect(corpus, path).toContain(path);
    const readme = read("migrations/lineage/README.md").replace(/\s+/gu, " ");
    for (const needle of ["(0280, below) the one hundred and sixty-eighth", "## The result a debate hands over (0280)", "`loadForward0280`",
      "MIGRATION_FORWARD0280_", "-- n1: expand", "-- n1: keeps-verifier", "tests/architecture/path-result-0280-contract.test.ts"]) {
      expect(readme, needle).toContain(needle);
    }
    // Its database tests, and the whole debates that write an end game, run on every pull request.
    const onEveryChange = read("tests/ci-integration-auth.txt").split("\n");
    for (const file of ["path-results-repository", "end-game-serve-database", "v2-paths-run", "v2-paths-dig-run", "v2-paths-report", "public-dig-end-game",
      "one-company-result-door", "one-company-run", "one-company-later-continue"]) expect(onEveryChange, file).toContain(`tests/integration/${file}.test.ts`);
  });
});
