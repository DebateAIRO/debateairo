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
 * 0202: one dig per card under a public debate's main question. Two definers of the API's billing role: the card's state (FREE, DIGGING
 * or DUG, nothing else) and the card dig's join, which asks whose run joins, takes 0147's per-publication lock, refuses TAKEN while the
 * card is not free and otherwise calls 0147's join unchanged. No table, no earlier function replaced. No database here: the behaviour on
 * real logins is tests/integration/public-card-dig-0202.test.ts.
 */
const NAME = "0202_public_card_dig.sql";
const SQL_PATH = `migrations/${NAME}`;
const MANIFEST_PATH = "migrations/lineage/public-card-dig-forward0202.json";
const PREVIOUS = "0201_new_passkey_wait.sql";
const PREVIOUS_MANIFEST_PATH = "migrations/lineage/new-passkey-wait-forward0201.json";
const VERIFIER_130 = "12eda800397d7da482e9b88b14b08d762ced9889214033ef8605163a8211fe57";
const ROOT = new URL("../../", import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, ROOT), "utf8");
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
/** The SQL without its `--` comments (no literal or body of 0202 contains `--`). */
const code = (sql: string): string => sql.split("\n").map((line) => line.replace(/--.*$/u, "")).join("\n");
const STATE = "identity.read_public_card_state(uuid,text)";
const JOIN = "identity.join_public_card_dig(uuid,uuid,uuid,text)";
/** In the file's order, which is the loader's FUNCTIONS order. */
const FUNCTIONS = [STATE, JOIN] as const;
const nameOf = (signature: string): string => signature.slice(0, signature.indexOf("("));
/** One function from its CREATE line to the end of its body, on one line. */
const flat = (sql: string, signature: string): string => {
  const at = sql.indexOf(`CREATE OR REPLACE FUNCTION ${nameOf(signature)}(`);
  return at < 0 ? "" : sql.slice(at, sql.indexOf("$$;", sql.indexOf("AS $$", at))).replace(/\s+/gu, " ");
};
/** Every needle is there, each after the one before it. */
const inOrder = (text: string, needles: readonly string[]): boolean =>
  needles.every((needle, at) => text.indexOf(needle) > (at === 0 ? -1 : text.indexOf(needles[at - 1]!)));
const EVERYONE = "PUBLIC,debateai_runtime,debateai_billing_runtime,debateai_authorization_runtime,debateai_erasure_runtime,debateai_replay,debateai_data_export_worker,debateai_staff_security_owner;";
/** 0147's lock of one publication's tree, which its join takes. */
const TREE_LOCK = "PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:public-tree:' || p_publication_ref::text, 0));";

describe("0202: one dig per card under a public debate's main question", () => {
  it("C-T is the step right after 0201, found by name, with its own loader, no amendment and no verifier of its own", async () => {
    const chain = read("packages/db/src/migration-forward-chain.ts");
    expect(chain).toContain("import { loadForward0202 } from './migration-forward0202.js';");
    expect(chain).toContain("loadForward0201,loadForward0202");
    const plan = await loadMigrationPlan();
    const names = plan.forwardChain.map((step) => step.name);
    expect(names.slice(names.indexOf(NAME) - 1, names.indexOf(NAME) + 1)).toEqual([PREVIOUS, NAME]);
    const step = plan.forwardChain.find((entry) => entry.name === NAME)!;
    expect(step.amendsPostconditionsOf).toEqual([]);
    expect(step.replayVerifierSql).toBeUndefined();
    const loader = read("packages/db/src/migration-forward0202.ts");
    expect(loader).toContain(`const NAME = "${NAME}";`);
    expect(loader).toContain('const VERSION = "public-card-dig-forward0202-v1";');
    expect(loader).toContain('const MANIFEST_PATH = "lineage/public-card-dig-forward0202.json";');
    expect(loader).toContain('const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";');
    expect(loader).toContain(`const PREVIOUS = "${PREVIOUS}";`);
    expect(loader).toContain(`const FUNCTIONS: readonly string[] = [${FUNCTIONS.map((signature) => `"${signature}"`).join(", ")}];`);
    expect(loader).toContain("export async function loadForward0202(anchor: ForwardStepAnchor): Promise<ForwardStepPlan>");
    expect(loader).not.toMatch(/MIGRATION_FORWARD0(?!202_)\d{3}_/u);
  });

  it("C-M is bound to 0201's manifest and to the verifier in force (0130's, which 0201 keeps)", () => {
    const manifest = JSON.parse(read(MANIFEST_PATH)) as Record<string, unknown>;
    const previous = JSON.parse(read(PREVIOUS_MANIFEST_PATH)) as { baseRecipeSha256: string; verifier: { sha256: string } };
    expect(manifest).toEqual({
      version: "public-card-dig-forward0202-v1",
      baseRecipeSha256: previous.baseRecipeSha256,
      previous: { name: PREVIOUS, manifestSha256: sha256(read(PREVIOUS_MANIFEST_PATH)), verifierSha256: VERIFIER_130 },
      migration: { name: NAME, sha256: sha256(read(SQL_PATH)) },
      verifier: { path: "lineage/verify-effective-capabilities-130.sql", sha256: VERIFIER_130 },
      amendsPostconditionsOf: []
    });
    expect(previous.verifier.sha256).toBe(VERIFIER_130);
    expect(read(MANIFEST_PATH)).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
  });

  it("C-H says truthfully that it is expand and keeps the verifier, and stays outside row security", () => {
    const sql = read(SQL_PATH);
    expect(parseN1Header(NAME, sql)).toEqual({ expand: true, drained: false, keepsVerifier: true, outsideTransaction: false, concurrentIndex: null });
    expect(sql).toContain("row security    outside 0130's scope rule: it reads 0137's identity.public_contribution, which no request role can SELECT.");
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

  it("C-S the card's state names only FREE, DIGGING or DUG, of a card's reference under the debate itself, and null otherwise", () => {
    const body = flat(code(read(SQL_PATH)), STATE);
    expect(body).toContain("RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$");
    // Only an added path's reference; only the debate's own contributions on it (its parent is the debate itself).
    expect(body).toContain("p_position_ref !~ '^added:[\\x21\\x23-\\x5b\\x5d-\\x7e]{1,144}$' THEN NULL");
    expect(body).toContain("WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL");
    expect(body.match(/contribution\.parent_run_id = debate\.run_id AND contribution\.position_ref = p_position_ref/gu)).toHaveLength(2);
    // DUG: allowed and not taken out. DIGGING: undecided, live, its debate not failed, not paused, not taken out.
    expect(inOrder(body, ["contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)) THEN 'DUG'",
      "contribution.outcome IS NULL AND identity.web_evidence_run_owner(contribution.dig_run_id) IS NOT NULL AND NOT identity.public_review_dig_out(contribution.dig_run_id)",
      "work.state = 'FAILED'", "pause.kind = 'PAUSED'", "THEN 'DIGGING'", "ELSE 'FREE' END"])).toBe(true);
    // Nothing else leaves it: no run, no account, no text.
    expect(body).not.toMatch(/jsonb|owner_ref|content|dig_run_id\s*(?:,|AS)/u);
  });

  it("C-J the join asks whose run joins, takes 0147's lock, refuses TAKEN unless free, and otherwise calls 0147's join under the debate itself", () => {
    const body = flat(code(read(SQL_PATH)), JOIN);
    expect(body).toContain("RETURNS TABLE (outcome text, dig_level integer) LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$");
    expect(inOrder(body, [
      "RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='PUBLIC_CARD_JOIN_INVALID';",
      TREE_LOCK.replace(/\s+/gu, " "),
      "IF NOT identity.page_memory_run_owned(p_owner_ref, p_child_run_id) THEN RETURN QUERY SELECT 'NOT_OWNED'::text, NULL::integer; RETURN;",
      "v_root := core.run_of_publication(p_publication_ref);",
      "identity.read_public_card_state(p_publication_ref, p_position_ref) IS DISTINCT FROM 'FREE' THEN RETURN QUERY SELECT 'TAKEN'::text, NULL::integer; RETURN;",
      "FROM identity.join_public_tree(p_owner_ref, p_publication_ref, v_root, p_child_run_id, p_position_ref) AS joined;"
    ])).toBe(true);
    // 0147's lock is the same as its join's own, so the state cannot change between the question and the join.
    expect(read("migrations/0150_public_review.sql")).toContain(`  ${TREE_LOCK}`);
    // It writes nothing itself: 0147's join is the one writer of a contribution.
    expect(body).not.toMatch(/\b(?:INSERT|UPDATE|DELETE)\b/u);
  });

  it("C-G one reviewed block gives both 0147's owner; everyone is refused both, then the API's billing role alone may call them", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain("WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;");
    for (const signature of FUNCTIONS) {
      expect(sql).toContain(`EXECUTE pg_catalog.format('ALTER FUNCTION ${signature} OWNER TO %I', v_owner);`);
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature}\n  FROM ${EVERYONE}`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO debateai_billing_runtime;`);
    }
    expect(sql).toContain("MESSAGE='PUBLIC_CARD_DIG_OWNER_UNABLE'");
    expect(sql.match(/^GRANT /gmu)).toHaveLength(2);
  });
});
