import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0250, one check for a dig on a public debate, with a proposed version (drained; migrations/lineage/README.md "One check for a dig,
 * with a proposed version (0250)"): one schema of its own, dig_check, with four append-only tables (each round's verdict, the versions
 * the owner sent, each part's kept answer, the texts copied with no check) and twenty functions; the wider attempt CHECK on 0138's
 * identity.path_update_turn; two triggers on 0137's contributions; and four earlier functions restated in place (0137's contribution guard, 0138's line rule, 0147's page
 * list, 0206's reader of a person's dig refusals). Its own postcondition pins the schema, the four tables, the turn table's attempt CHECK,
 * the contributions' triggers and every function it creates or restates (owner,
 * definer, settings, volatility, body and ACL); the earlier steps whose digests change are declared as amendments. It keeps 0130's
 * verifier and carries no verifier of its own.
 */
const NAME = "0250_one_check_with_a_proposed_version.sql";
const VERSION = "one-check-with-a-proposed-version-forward0250-v1";
const MANIFEST_PATH = "lineage/one-check-with-a-proposed-version-forward0250.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0249_public_listing_languages.sql";
/** The functions it creates and the four it restates, each digested whole. */
const FUNCTIONS: readonly string[] = [
  "dig_check.guard_record()",
  "dig_check.forget_owner()",
  "dig_check.close_unwritten_round()",
  "dig_check.current_round(uuid)",
  "dig_check.may_take_version(identity.public_contribution,smallint)",
  "dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)",
  "dig_check.read_rounds(uuid)",
  "dig_check.take_round_turn(uuid,uuid,smallint,smallint)",
  "dig_check.own_edits_left(uuid)",
  "dig_check.other_round_open(uuid,uuid)",
  "dig_check.read_own_rounds(uuid,uuid)",
  "dig_check.submit(uuid,uuid,smallint,jsonb,bytea,text[],boolean)",
  "dig_check.open_own_waiting(uuid,uuid)",
  "dig_check.round_turn_id(uuid,smallint)",
  "dig_check.open_round(uuid,smallint)",
  "dig_check.open_waiting(uuid,smallint)",
  "dig_check.read_nothing_new(uuid[])",
  "dig_check.record_page_unchecked(uuid,uuid,text)",
  "dig_check.record_part_answer(uuid,smallint,text,jsonb,bytea)",
  "dig_check.read_part_answers(uuid,smallint)",
  "identity.guard_public_debate_record()",
  "identity.path_line_entries(uuid,text)",
  "identity.read_public_page_owed(integer)",
  "identity.read_own_dig_refusals(uuid,uuid)"
];
/** The four tables it creates, digested whole. */
const TABLES: readonly string[] = ["dig_check.verdict", "dig_check.submission", "dig_check.part_answer", "dig_check.page_unchecked"];
/** The turn table's CHECK it swaps. */
const TURN = "identity.path_update_turn";
/** The contributions table, which takes the trigger that clears the owner's reference from their versions. */
const CONTRIBUTION = "identity.public_contribution";
const TURN_CONSTRAINTS: readonly string[] = ["path_update_turn_attempt_check"];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0137_public_debates.sql", field: "function_definition" as const, functions: Object.freeze(["identity.guard_public_debate_record()"]),
    relations: Object.freeze([CONTRIBUTION]) }),
  Object.freeze({ step: "0138_tree_updates.sql", field: "function_definition" as const, functions: Object.freeze(["identity.path_line_entries(uuid,text)"]),
    relations: Object.freeze([TURN]), constraints: Object.freeze([...TURN_CONSTRAINTS]) }),
  Object.freeze({ step: "0147_public_tree.sql", field: "function_definition" as const, functions: Object.freeze(["identity.read_public_page_owed(integer)"]) }),
  Object.freeze({ step: "0196_dig_step_attempts.sql", field: "function_definition" as const,
    functions: Object.freeze(["identity.guard_public_debate_record()", "identity.path_line_entries(uuid,text)"]),
    relations: Object.freeze([TURN]), constraints: Object.freeze([...TURN_CONSTRAINTS]) }),
  Object.freeze({ step: "0197_private_dig_rewrite_attempts.sql", field: "function_definition" as const, functions: Object.freeze(["identity.path_line_entries(uuid,text)"]) }),
  Object.freeze({ step: "0206_refusal_reasons_and_report_reservation.sql", field: "function_definition" as const, functions: Object.freeze(["identity.read_own_dig_refusals(uuid,uuid)"]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0250_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The schema, the functions and the tables, each whole, and the turn table's CHECK: a changed body, owner, grant, column, constraint, index or trigger moves the digest. */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const schema = (await client.query(`
    SELECT n.nspname,pg_get_userbyid(n.nspowner) owner,n.nspacl::text acl FROM pg_namespace n WHERE n.nspname='dig_check'`)).rows;
  if (schema.length !== 1) return fail("POSTCONDITION_OBJECTS");
  const functions = (await client.query(`
    SELECT signature,pg_get_userbyid(p.proowner) owner,p.prosecdef definer,p.proconfig config,p.provolatile volatility,
      encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') definition,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC')||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) g) acl
    FROM unnest($1::text[]) signature JOIN pg_proc p ON p.oid=to_regprocedure(signature) ORDER BY signature`, [FUNCTIONS])).rows;
  if (functions.length !== FUNCTIONS.length) return fail("POSTCONDITION_OBJECTS");
  const tables = (await client.query(`
    SELECT relation,pg_get_userbyid(c.relowner) owner,c.relkind,c.relpersistence,c.relrowsecurity rls,c.relforcerowsecurity force_rls,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT pg_get_userbyid(a.grantee)||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a) g) acl,
      (SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull,'acl',a.attacl::text,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) columns,
      (SELECT jsonb_agg(k.conname||':'||pg_get_constraintdef(k.oid) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid) constraints,
      (SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY pg_get_indexdef(i.indexrelid)) FROM pg_index i WHERE i.indrelid=c.oid) indexes,
      (SELECT jsonb_agg(t.tgname||':'||t.tgenabled::text||':'||pg_get_triggerdef(t.oid) ORDER BY t.tgname) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal) triggers,
      (SELECT jsonb_agg(pg_get_ruledef(r.oid) ORDER BY r.rulename) FROM pg_rewrite r WHERE r.ev_class=c.oid) rules
    FROM unnest($1::text[]) relation JOIN pg_class c ON c.oid=to_regclass(relation) AND c.relkind='r' ORDER BY relation`, [TABLES])).rows;
  if (tables.length !== TABLES.length) return fail("POSTCONDITION_OBJECTS");
  const constraints = (await client.query(`
    SELECT k.conname,pg_get_constraintdef(k.oid) definition,k.convalidated validated FROM pg_constraint k
    WHERE k.conrelid=to_regclass($1) AND k.conname=ANY($2::text[]) ORDER BY k.conname`, [TURN, TURN_CONSTRAINTS])).rows;
  if (constraints.length !== TURN_CONSTRAINTS.length) return fail("POSTCONDITION_OBJECTS");
  const triggers = (await client.query(`
    SELECT t.tgname,t.tgenabled::text enabled,pg_get_triggerdef(t.oid) definition FROM pg_trigger t
    WHERE t.tgrelid=to_regclass($1) AND t.tgname IN ('dig_check_close_unwritten_round','dig_check_forget_owner') AND NOT t.tgisinternal ORDER BY t.tgname`, [CONTRIBUTION])).rows;
  if (triggers.length !== 2) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ schema, functions, tables, constraints, triggers }));
}

export async function loadForward0250(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
  const directory = new URL("../../../migrations/", import.meta.url);
  const bytes = await readFile(new URL(MANIFEST_PATH, directory));
  const raw: unknown = JSON.parse(bytes.toString("utf8"));
  if (!exactKeys(raw, ["version", "baseRecipeSha256", "previous", "migration", "verifier", "amendsPostconditionsOf"])
    || raw.version !== VERSION || raw.baseRecipeSha256 !== anchor.baseRecipeSha256
    || !exactKeys(raw.previous, ["name", "manifestSha256", "verifierSha256"])
    || raw.previous.name !== PREVIOUS || anchor.previousName !== PREVIOUS
    || raw.previous.manifestSha256 !== anchor.previousManifestSha256
    || raw.previous.verifierSha256 !== anchor.previousVerifierSha256
    || !exactKeys(raw.migration, ["name", "sha256"]) || raw.migration.name !== NAME
    || !digest(raw.migration.sha256)
    || !exactKeys(raw.verifier, ["path", "sha256"]) || raw.verifier.path !== VERIFIER_PATH
    || !digest(raw.verifier.sha256) || JSON.stringify(raw.amendsPostconditionsOf) !== JSON.stringify(AMENDS)) return fail("MANIFEST");
  const sqlBytes = await readFile(new URL(NAME, directory));
  if (sha(sqlBytes) !== raw.migration.sha256) return fail("SOURCE_DIGEST");
  const verifierBytes = await readFile(new URL(VERIFIER_PATH, directory));
  if (sha(verifierBytes) !== raw.verifier.sha256) return fail("VERIFIER_DIGEST");
  return Object.freeze({
    name: NAME, version: VERSION, manifestSha256: sha(bytes), sourceSha256: raw.migration.sha256,
    sql: sqlBytes.toString("utf8"), previousName: PREVIOUS,
    previousManifestSha256: anchor.previousManifestSha256,
    previousVerifierSha256: anchor.previousVerifierSha256,
    verifierPath: VERIFIER_PATH, verifierSha256: raw.verifier.sha256,
    verifierSql: verifierBytes.toString("utf8"), postconditionEvidence, amendsPostconditionsOf: AMENDS
  });
}
