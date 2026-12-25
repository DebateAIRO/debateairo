import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PUBLIC_OPEN_POINT_PLACE } from "../../packages/contract/src/web.js";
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
 * 0303 (the end game, stage 2, Task 31d; the owner, 25 December: "One goes on"): an open point is held as a card is. One table and five
 * functions beside 0297's: its hold, its join and its release on the billing role, the read of the page, and one helper no login runs, which
 * asks 0302's function. Nothing of 0297 or 0302 is replaced or changed: the releases before this one refuse to start on a database where a step
 * they do not know amended one of theirs. No database here: the behaviour on real logins is tests/integration/public-open-point-hold-0303.test.ts.
 */
const NAME = "0303_public_open_point_hold.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/public-open-point-hold-forward0303.json";
/** The step that stands before it in the chain. These two lines change when another step is joined in before it; nothing here says 0303 is the last step. */
const BEFORE = "0302_public_open_point_dig.sql";
const MANIFEST_BEFORE = "migrations/lineage/public-open-point-dig-forward0302.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
/** The two shipped steps it stands beside, as they were shipped: their files, byte for byte. */
const SHIPPED: Readonly<Record<string, string>> = {
  "migrations/0297_linked_public_cards.sql": "72901992a7d77523ebbe06c4fe2f69d68cec06eb3cdb1b764dc3495ddfed3a17",
  "migrations/0302_public_open_point_dig.sql": "c739b634257134967ca5f1968106647ebbcc1e065f2165e0c63bc90596e40202"
};
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The SQL without its `--` comments (no literal or body of 0297 or 0303 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const TABLE = "identity.public_point_hold";
const TAKEN = "identity.public_point_taken(uuid,text)";
const START = ["identity.hold_public_point(uuid,uuid,uuid,text)", "identity.join_public_point(uuid,uuid,uuid,uuid,text)", "identity.release_public_point(uuid,uuid)"];
const PAGE = "identity.read_public_points(uuid)";
const FUNCTIONS = [TAKEN, ...START, PAGE];
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
/** One function from its CREATE line to the end of its body, on one line. */
const flat = (sql: string, name: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};

describe("0303: an open point of a public page is held as a card is", () => {
  it("is a step of the chain right after the one before it, with its own loader, no amendment and no verifier of its own", async () => {
    const chain = (await loadMigrationPlan()).forwardChain;
    const at = chain.findIndex((step) => step.name === NAME);
    expect(at).toBeGreaterThan(0);
    expect(chain[at - 1]!.name).toBe(BEFORE);
    // The release before refuses an amendment by a step it does not know, so a step uploaded beside it amends nothing.
    expect(chain[at]!.amendsPostconditionsOf).toEqual([]);
    expect(chain[at]!.replayVerifierSql).toBeUndefined();
    expect(read("packages/db/src/migration-forward-chain.ts")).toContain("import { loadForward0303 } from './migration-forward0303.js';");
    const loader = read("packages/db/src/migration-forward0303.ts");
    for (const line of [`const NAME = "${NAME}";`, 'const VERSION = "public-open-point-hold-forward0303-v1";', `const PREVIOUS = "${BEFORE}";`,
      'const MANIFEST_PATH = "lineage/public-open-point-hold-forward0303.json";', 'const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";',
      `const TABLE = "${TABLE}";`, "const AMENDS: readonly never[] = [];", ...FUNCTIONS.map((signature) => `"${signature}"`)]) expect(loader, line).toContain(line);
    expect(loader).not.toMatch(new RegExp(`MIGRATION_FORWARD(?!${NAME.slice(0, 4)}_)\\d{4}_`, "u"));
  });

  it("is bound to the manifest of the step before it and to the verifier in force (0130's)", () => {
    const before = JSON.parse(read(MANIFEST_BEFORE)) as { baseRecipeSha256: string };
    const manifest = JSON.parse(read(MANIFEST_PATH)) as unknown;
    expect(manifest).toEqual({
      version: "public-open-point-hold-forward0303-v1",
      baseRecipeSha256: before.baseRecipeSha256,
      previous: { name: BEFORE, manifestSha256: sha256(read(MANIFEST_BEFORE)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
    expect(read(MANIFEST_PATH)).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
  });

  it("changes nothing of 0297 and 0302: their files are as shipped, and none of their names is created, altered, granted or taken back here", () => {
    for (const [path, digest] of Object.entries(SHIPPED)) expect(sha256(read(path)), path).toBe(digest);
    const sql = code(read(SQL_PATH));
    const theirs = Object.keys(SHIPPED).flatMap((path) => [...definedFunctionNames(read(path)), ...definedRelationNames(read(path))]);
    expect(theirs).toHaveLength(14);
    for (const name of theirs) expect(sql, name).not.toMatch(new RegExp(`(?:CREATE|ALTER|DROP|GRANT|REVOKE)[^;]*\\b${name.replace(".", "\\.")}\\b(?![^;]*\\$\\$)`, "u"));
  });

  it("says truthfully that it is expand and keeps the verifier, and passes the replay audit and the N-1 audit through its one reviewed owner block", async () => {
    const sql = read(SQL_PATH);
    expect(parseN1Header(NAME, sql)).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(code(sql)).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|\bbilling\.|ADD CONSTRAINT|DROP CONSTRAINT/iu);
    const plan = await loadMigrationPlan();
    expect(auditMigrationReplaySafety(SQL_PATH, sql, {
      plan, migrateSource: read("packages/db/src/index.ts"), transactionSource: read("packages/db/src/migration-transaction.ts")
    })).toEqual([]);
    const earlierFunctions = new Set<string>();
    const earlierRelations = new Set<string>();
    for (const name of readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry) && entry < NAME)) {
      const source = read(`migrations/${name}`);
      for (const defined of definedFunctionNames(source)) earlierFunctions.add(defined);
      for (const defined of definedRelationNames(source)) earlierRelations.add(defined);
      for (const mine of [TABLE, ...FUNCTIONS.map(nameOf)]) expect(source, name).not.toContain(mine);
    }
    const context: N1AuditContext = { earlierFunctions, earlierRelations, keepsVerifier: true };
    expect(auditMigrationN1Compatibility(SQL_PATH, sql, context)).toEqual([]);
    expect(sql.split("\n").filter((line) => line.startsWith("-- n1: reviewed "))).toHaveLength(1);
    // Why its own functions: 0297's hold said again for a fourth kind is refused, because the release before calls that one.
    expect(auditMigrationN1Compatibility(SQL_PATH, sql.replaceAll("identity.hold_public_point(", "identity.hold_public_cards("), context).join("\n")).toContain("N1_FORBIDDEN_REPLACE");
  });

  it("is one table and five functions, each pinned to pg_catalog, and only the hold, the join and the release write", () => {
    const sql = read(SQL_PATH);
    expect(definedRelationNames(sql)).toEqual([TABLE]);
    expect(definedFunctionNames(sql)).toEqual(FUNCTIONS.map(nameOf));
    for (const signature of FUNCTIONS) {
      const body = flat(code(sql), nameOf(signature));
      expect(body, signature).toContain("SECURITY DEFINER SET search_path=pg_catalog");
      if (START.includes(signature)) expect(body, signature).toContain("identity.request_owner_matches(p_owner_ref)");
      else expect(body, signature).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/u);
    }
  });

  it("knows open points alone, by the contract's own pattern, and takes its limit of time, its lock and its refusals from 0297", () => {
    const [sql, cards] = [code(read(SQL_PATH)), code(read("migrations/0297_linked_public_cards.sql"))];
    const kind = PUBLIC_OPEN_POINT_PLACE.source.replace(/^\^/u, "^added:");
    expect(kind).toBe("^added:op:[0-9a-f]{32}$");
    expect([...new Set([...sql.matchAll(/~ '([^']+)'/gu)].map((match) => match[1]))]).toEqual([kind]);
    const intervals = (text: string): string[] => [...new Set([...text.matchAll(/interval '[^']+'/gu)].map((match) => match[0]))];
    expect(intervals(sql)).toEqual(intervals(cards));
    expect(intervals(sql)).toEqual(["interval '10 minutes'"]);
    const lock = "PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));";
    for (const [text, names] of [[sql, ["hold_public_point", "join_public_point"]], [cards, ["hold_public_cards", "join_public_cards"]]] as const) {
      for (const name of names) expect(flat(text, `identity.${name}`), name).toContain(lock);
    }
    // Taken: 0302's own word for a dig, or a hold of a Start that has not joined yet.
    expect(flat(sql, nameOf(TAKEN))).toContain("identity.read_public_point_state(p_publication_ref, p_position_ref)");
    expect(flat(sql, nameOf(START[1]!))).toContain("FROM identity.join_public_tree(p_owner_ref, p_publication_ref, p_parent_run_id, p_child_run_id, p_position_ref)");
  });

  it("the page's read gives references and states alone: no run, no account, no text", () => {
    const body = flat(code(read(SQL_PATH)), nameOf(PAGE));
    expect(body).toContain("jsonb_build_object('card', point.ref, 'state', point.state)");
    expect(body.match(/jsonb_build_object/gu)).toHaveLength(1);
    expect(body).not.toMatch(/content_ciphertext|envelope/u);
  });

  it("is documented and listed", () => {
    expect(read("tests/support/shipped-corpus.manifest.txt").split("\n")).toContain("packages/db/src/migration-forward0303.ts");
    expect(read("tests/ci-integration-auth.txt").split("\n")).toContain("tests/integration/public-open-point-hold-0303.test.ts");
    const manifest = JSON.parse(read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")) as {
      privilegeDisclosures: Array<{ roleName: string; source: string; grants: string[] }> };
    expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SQL_PATH)).toEqual([
      { roleName: "debateai_billing_runtime", source: SQL_PATH, grants: START.map((signature) => `EXECUTE ON FUNCTION ${signature}`) },
      { roleName: "debateai_runtime", source: SQL_PATH, grants: [`EXECUTE ON FUNCTION ${PAGE}`] }]);
    const readme = read("migrations/lineage/README.md");
    const section = readme.slice(readme.indexOf("## An open point is held as a card is (0303)"));
    for (const needle of [NAME, "public-open-point-hold-forward0303.json", "packages/db/src/migration-forward0303.ts", "MIGRATION_FORWARD0303_", TABLE, ...FUNCTIONS,
      "AMENDMENT_BINDING_DRIFT", "N1_FORBIDDEN_REPLACE", "8abc4fc320", "33cc8d2e17", "renumber"]) expect(section, needle).toContain(needle);
  });
});
