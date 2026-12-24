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
 * 0283 (the end game, stage 2, Task 31c): one dig per open point of a public page. One definer of the API's billing role, which is 0202's
 * identity.read_public_card_state word for word but for its pattern: it knows a fourth kind of reference, an open point ("added:op:" and 32
 * hexadecimal signs). 0202's file and function stay: the release before runs beside the new one and calls that function. No table, no text,
 * no earlier function replaced. No database here: the behaviour on real logins is tests/integration/public-open-point-dig-0283.test.ts.
 */
const NAME = "0283_public_open_point_dig.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/public-open-point-dig-forward0283.json";
/** The step that stands before it in the chain. These two lines change when another step is joined in before it; nothing here says 0283 is the last step. */
const BEFORE = "0282_right_now_counts.sql";
const MANIFEST_BEFORE = "migrations/lineage/right-now-counts-forward0282.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const SHA_OF_0202 = "d8ed8de0d4f3d2abf47fd33f2ced48e27cafcd1657f4d2610464e9e454091d64";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The SQL without its `--` comments (no literal or body of 0202 or 0283 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const STATE = "identity.read_public_point_state(uuid,text)";
const OLD_STATE = "identity.read_public_card_state(uuid,text)";
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
/** One function from its CREATE line to the end of its body, on one line. */
const flat = (sql: string, signature: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nameOf(signature)}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};
/** The top-level statements: comments out, each dollar-quoted body emptied, split on `;`. */
const statementsOf = (sql: string): string[] =>
  code(sql).replace(/(\$[a-z_0-9]*\$)[\s\S]*?\1/gu, "$1$1").split(";").map((statement) => statement.replace(/\s+/gu, " ").trim()).filter((statement) => statement !== "");
const EVERYONE = "PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner";

describe("0283: one dig per open point of a public page", () => {
  it("is a step of the chain right after the one before it, with its own loader, no amendment and no verifier of its own", async () => {
    const names = (await loadMigrationPlan()).forwardChain.map((step) => step.name);
    const at = names.indexOf(NAME);
    expect(at).toBeGreaterThan(0);
    expect(names[at - 1]).toBe(BEFORE);
    const step = (await loadMigrationPlan()).forwardChain[at]!;
    expect(step.amendsPostconditionsOf).toEqual([]);
    expect(step.replayVerifierSql).toBeUndefined();
    expect(read("packages/db/src/migration-forward-chain.ts")).toContain("import { loadForward0283 } from './migration-forward0283.js';");
    const loader = read("packages/db/src/migration-forward0283.ts");
    expect(loader).toContain(`const NAME = "${NAME}";`);
    expect(loader).toContain('const VERSION = "public-open-point-dig-forward0283-v1";');
    expect(loader).toContain('const MANIFEST_PATH = "lineage/public-open-point-dig-forward0283.json";');
    expect(loader).toContain('const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";');
    expect(loader).toContain(`const PREVIOUS = "${BEFORE}";`);
    expect(loader).toContain(`const FUNCTIONS: readonly string[] = ["${STATE}"];`);
    expect(loader).toContain("export async function loadForward0283(anchor: ForwardStepAnchor): Promise<ForwardStepPlan>");
    expect(loader).not.toMatch(new RegExp(`MIGRATION_FORWARD(?!${NAME.slice(0, 4)}_)\\d{4}_`, "u"));
  });

  it("is bound to the manifest of the step before it and to the verifier in force (0130's)", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as { previous: unknown; amendsPostconditionsOf: unknown };
    const before = JSON.parse(read(MANIFEST_BEFORE)) as { baseRecipeSha256: string; verifier: { sha256: string } };
    expect(manifest.previous).toEqual({ name: BEFORE, manifestSha256: sha256(read(MANIFEST_BEFORE)), verifierSha256: VERIFIER_130 });
    expect(manifest.amendsPostconditionsOf).toEqual([]);
    expect(manifest).toEqual({
      version: "public-open-point-dig-forward0283-v1",
      baseRecipeSha256: before.baseRecipeSha256,
      previous: { name: BEFORE, manifestSha256: sha256(read(MANIFEST_BEFORE)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
    expect(before.verifier.sha256).toBe(VERIFIER_130);
    expect(read(MANIFEST_PATH)).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
  });

  it("says truthfully that it is expand and keeps the verifier, and stays outside row security and billing", () => {
    const sql = read(SQL_PATH);
    expect(parseN1Header(NAME, sql)).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(sql).toContain("row security    outside 0130's scope rule: it reads 0137's identity.public_contribution, which no request role can SELECT.");
    expect(code(sql)).not.toMatch(/ROW LEVEL SECURITY|CREATE POLICY|CREATE TRIGGER|CREATE TABLE|ALTER TABLE/iu);
    expect(code(sql)).not.toMatch(/\bbilling\./u);
  });

  it("passes the replay audit and the N-1 audit (the release before beside this step), and only through its one reviewed owner block; nothing it creates existed before", async () => {
    const sql = read(SQL_PATH);
    const plan = await loadMigrationPlan();
    expect(auditMigrationReplaySafety(SQL_PATH, sql, {
      plan, migrateSource: read("packages/db/src/index.ts"), transactionSource: read("packages/db/src/migration-transaction.ts")
    })).toEqual([]);
    const earlierFunctions = new Set<string>();
    const earlierRelations = new Set<string>();
    for (const name of readdirSync(new URL("migrations/", ROOT)).filter((entry) => /^\d{4}_.*\.sql$/u.test(entry) && entry < NAME).sort()) {
      const source = read(`migrations/${name}`);
      for (const defined of definedFunctionNames(source)) earlierFunctions.add(defined);
      for (const defined of definedRelationNames(source)) earlierRelations.add(defined);
      expect(source, name).not.toContain(nameOf(STATE));
    }
    const context: N1AuditContext = { earlierFunctions, earlierRelations, keepsVerifier: true };
    expect(auditMigrationN1Compatibility(SQL_PATH, sql, context)).toEqual([]);
    const unreviewed = sql.split("\n").map((line) => (line.startsWith("-- n1: reviewed ") ? "-- (review removed)" : line)).join("\n");
    expect(auditMigrationN1Compatibility(SQL_PATH, unreviewed, context).map((finding) => finding.split(" ")[1])).toEqual(["N1_DYNAMIC_SQL"]);
    // Why a new function: the same body under 0202's name is refused, because the release before still calls that one.
    expect(earlierFunctions.has(nameOf(OLD_STATE))).toBe(true);
    expect(auditMigrationN1Compatibility(SQL_PATH, sql.replaceAll("read_public_point_state", "read_public_card_state"), context)).not.toEqual([]);
  });

  it("is four statements: the function, its owner, its revoke and its one grant; no table", () => {
    const sql = read(SQL_PATH);
    expect(definedFunctionNames(sql)).toEqual([nameOf(STATE)]);
    expect(definedRelationNames(sql)).toEqual([]);
    const statements = statementsOf(sql);
    expect(statements).toHaveLength(4);
    expect(statements[0]).toMatch(/^CREATE OR REPLACE FUNCTION identity\.read_public_point_state\(p_publication_ref uuid, p_position_ref text\) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS /u);
    expect(statements[1]).toMatch(/^DO \$public_open_point_dig_owner\$/u);
    expect(statements[2]).toBe(`REVOKE ALL ON FUNCTION ${STATE} FROM ${EVERYONE}`);
    expect(statements[3]).toBe(`GRANT EXECUTE ON FUNCTION ${STATE} TO debateai_billing_runtime`);
  });

  it("is 0202's function word for word but for its name and the fourth kind of reference, and 0202's file is as it was", () => {
    const [mine, theirs] = [read(SQL_PATH), read("migrations/0202_public_card_dig.sql")];
    expect(sha256(theirs)).toBe(SHA_OF_0202);
    expect(flat(theirs, OLD_STATE)).toContain("more-kp[0-5][0-9])$");
    expect(flat(mine, STATE)).toBe(flat(theirs, OLD_STATE).replace("read_public_card_state", "read_public_point_state")
      .replace("more-kp[0-5][0-9])$", "more-kp[0-5][0-9]|op:[0-9a-f]{32})$"));
    // The owner block too: the same owner, the same checks of what that owner may read and run, its own refusal.
    const block = (sql: string, tag: string): string => sql.slice(sql.indexOf(`DO $${tag}$`), sql.indexOf(`\n$${tag}$;`));
    expect(block(mine, "public_open_point_dig_owner").replace(/\s+/gu, " ")).toBe(block(theirs, "public_card_dig_owner").replace(/\s+/gu, " ")
      .replaceAll("public_card_dig_owner", "public_open_point_dig_owner").replace("read_public_card_state", "read_public_point_state")
      .replace("PUBLIC_CARD_DIG_OWNER_UNABLE", "PUBLIC_OPEN_POINT_DIG_OWNER_UNABLE"));
    expect(mine).toContain("MESSAGE='PUBLIC_OPEN_POINT_DIG_OWNER_UNABLE'");
  });

  it("answers one of three words or null, only while the page is public, and reads nothing of a private copy", () => {
    const body = flat(code(read(SQL_PATH)), STATE);
    expect(body).toContain("WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL");
    expect([...body.matchAll(/(?:THEN|ELSE) ('[A-Z]+'|NULL)/gu)].map((match) => match[1])).toEqual(["NULL", "NULL", "'DUG'", "'DIGGING'", "'FREE'"]);
    expect(body).not.toMatch(/jsonb|owner_ref|content_ciphertext|held_copy|\b(?:INSERT|UPDATE|DELETE)\b/u);
    expect([...new Set([...body.matchAll(/(?:FROM|JOIN) ([a-z_]+\.[a-z_]+)/gu)].map((match) => match[1]))].sort()).toEqual(["core.work_item",
      "identity.path_update", "identity.path_update_turn", "identity.public_contribution", "identity.public_debate_update", "identity.public_page_skip", "identity.run_pause_event"]);
  });

  it("is the one the repository asks: readCardState calls it, and nothing in the repository's reader calls 0202's any more", () => {
    const source = read("packages/db/src/public-tree.ts");
    expect(source).toContain('"SELECT identity.read_public_point_state($1,$2) AS state"');
    expect(source).not.toContain("read_public_card_state");
  });

  it("is documented and listed", () => {
    expect(read("tests/support/shipped-corpus.manifest.txt").split("\n")).toContain("packages/db/src/migration-forward0283.ts");
    expect(read("tests/ci-integration-auth.txt").split("\n")).toContain("tests/integration/public-open-point-dig-0283.test.ts");
    const manifest = JSON.parse(read("docs/missions/2026-08-17-accounts-privacy-security/P3-01-production-database-principals.json")) as {
      privilegeDisclosures: Array<{ roleName: string; source: string; grants: string[] }> };
    expect(manifest.privilegeDisclosures.filter((entry) => entry.source === SQL_PATH))
      .toEqual([{ roleName: "debateai_billing_runtime", source: SQL_PATH, grants: [`EXECUTE ON FUNCTION ${STATE}`] }]);
  });
});
