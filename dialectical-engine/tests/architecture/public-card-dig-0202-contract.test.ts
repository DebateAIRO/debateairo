import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { publicAddedPathRefOf } from "@debateai/contract";
import { MENU_PATH_REF_PATTERN } from "@debateai/kernel";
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
 * 0202: one dig per card under a public debate's main question. One definer of the API's billing role: the card's state (FREE, DIGGING or
 * DUG, nothing else), for the three kinds of card reference the contract made then and no other: the contract has a fourth since, an open
 * point (`added:op:<32 signs>`), whose state a later step answers and this one never does. A card dig joins with 0147's join, as every
 * public dig does: the step has no join of its own. No table, no earlier function replaced. No database here: the behaviour on real
 * logins is tests/integration/public-card-dig-0202.test.ts.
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
/** In the file's order, which is the loader's FUNCTIONS order. */
const FUNCTIONS = [STATE] as const;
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
    expect(body).toContain("WHEN debate.run_id IS NULL OR NOT core.run_is_published(debate.run_id, p_publication_ref) THEN NULL");
    expect(body.match(/contribution\.parent_run_id = debate\.run_id AND contribution\.position_ref = p_position_ref/gu)).toHaveLength(2);
    // DUG: allowed, not taken out, and its newest own step-0 row (0196) shown by the page's own rule (0150) or not copied and not given up on (0147).
    expect(inOrder(body, ["JOIN identity.path_update_turn AS turn ON turn.run_id = contribution.dig_run_id AND turn.kind = 'PUBLIC_DIG'",
      "JOIN identity.path_update AS own ON own.update_id = turn.update_id AND own.outcome <> 'FAILED'",
      "contribution.outcome = 'ALLOWED' AND NOT identity.public_review_dig_out(contribution.dig_run_id)",
      "later.run_id = turn.run_id AND later.climb_step = turn.climb_step AND later.attempt > turn.attempt",
      "NOT identity.public_review_row_off(p_publication_ref, copy.update_id, copy.dig_run_id, copy.update_seq)",
      "NOT EXISTS (SELECT 1 FROM identity.public_page_skip AS skip WHERE skip.source_id = turn.update_id)))) THEN 'DUG'",
      "contribution.outcome IS NULL AND identity.web_evidence_run_owner(contribution.dig_run_id) IS NOT NULL AND NOT identity.public_review_dig_out(contribution.dig_run_id)",
      "work.state = 'FAILED'", "pause.kind = 'PAUSED'", "THEN 'DIGGING'", "ELSE 'FREE' END"])).toBe(true);
    // Nothing else leaves it: one of the three words or null; no run, no account, no text.
    expect([...body.matchAll(/(?:THEN|ELSE) ('[A-Z]+'|NULL)/gu)].map((match) => match[1])).toEqual(["NULL", "NULL", "'DUG'", "'DIGGING'", "'FREE'"]);
    expect(body).not.toMatch(/jsonb|owner_ref|content_ciphertext/u);
  });

  it("C-R knows its three kinds of card reference (what would change the answer, an objection, a path left out before Start) and has no answer for the contract's fourth, an open point", () => {
    const body = flat(code(read(SQL_PATH)), STATE);
    // The start menu's item pattern is the kernel's, as publicAddedPathRefOf builds it; at most 150 characters, as a page's rows store a reference.
    const menu = MENU_PATH_REF_PATTERN.source.replace(/^\^|\$$/gu, "");
    expect(menu).toBe("kp[0-5][0-9]");
    expect(body).toContain(`WHEN p_publication_ref IS NULL OR p_position_ref IS NULL OR pg_catalog.length(p_position_ref) > 150 OR p_position_ref !~ '^added:(w|o:(0|[1-9][0-9]*)|more-${menu})$' THEN NULL`);
    const contract = read("packages/contract/src/web.ts");
    expect(contract).toContain('export const PUBLIC_ADDED_PATH_PREFIX = "added:";');
    expect(contract).toContain("const PUBLIC_ADDED_PATH_PLACE = new RegExp(`^(?:w|o:(?:0|[1-9][0-9]*)|more-${MENU_PATH_REF_PATTERN.source.replace(/^\\^|\\$$/gu, \"\")}|op:[0-9a-f]{32})$`, \"u\");");
    // The contract's kinds are these four and no more; 0202's own pattern, as the database holds it, takes the first three and never the fourth.
    const known = new RegExp(/p_position_ref !~ '([^']+)'/u.exec(body)![1]!, "u");
    const made = ["w", "o:0", "o:12", "more-kp07", `op:${"0123456789abcdef".repeat(2)}`].map((place) => publicAddedPathRefOf(place));
    expect(made.map((ref) => ref !== null && known.test(ref))).toEqual([true, true, true, true, false]);
    expect(made).not.toContain(null);
    expect(contract).toContain("const PUBLIC_STORED_REF = /^[\\x21\\x23-\\x5b\\x5d-\\x7e]{1,150}$/u;");
  });

  it("C-J has no join of its own: a card dig's row is written by 0147's join, as any dig's; 0297 calls it under its hold of the cards", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).not.toMatch(/join_public_card_dig|join_public_tree|pg_advisory_xact_lock|\b(?:INSERT|UPDATE|DELETE)\b/u);
    expect(read("packages/db/src/public-tree.ts")).not.toMatch(/join_public_card_dig/u);
    const cards = code(read("migrations/0297_linked_public_cards.sql"));
    expect(cards.match(/identity\.join_public_tree\(p_owner_ref, p_publication_ref, p_parent_run_id, p_child_run_id, p_position_refs\[1\]\)/gu)).toHaveLength(1);
    expect(cards).not.toMatch(/INSERT INTO identity\.public_contribution/u);
  });

  it("C-G one reviewed block gives it 0147's owner; everyone is refused it, then the API's billing role alone may call it", () => {
    const sql = code(read(SQL_PATH));
    expect(sql).toContain("WHERE p.oid = 'identity.read_data_export_snapshot(uuid,uuid)'::regprocedure;");
    for (const signature of FUNCTIONS) {
      expect(sql).toContain(`EXECUTE pg_catalog.format('ALTER FUNCTION ${signature} OWNER TO %I', v_owner);`);
      expect(sql).toContain(`REVOKE ALL ON FUNCTION ${signature}\n  FROM ${EVERYONE}`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO debateai_billing_runtime;`);
    }
    expect(sql).toContain("MESSAGE='PUBLIC_CARD_DIG_OWNER_UNABLE'");
    expect(sql.match(/^GRANT /gmu)).toHaveLength(1);
  });
});
