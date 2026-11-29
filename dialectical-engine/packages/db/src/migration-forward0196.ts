import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0196, a dig's last step gets another try (drained; migrations/lineage/README.md "A dig's last step gets another try (0196)"): the
 * attempt column on 0138's identity.path_update_turn and its one-turn rule over (run, step, attempt); two new append-only tables,
 * identity.dig_attempt and identity.dig_attempt_end; 0137's contribution guard, 0138's line rule, 0147's list of passed checks and
 * 0149's passage rule restated; ten new functions, the Owner's two doors and the account export's reader among them. Its own postcondition pins the two tables, the
 * turn table's two constraints and every function it creates or restates (owner, definer, settings, volatility, body and ACL); the
 * earlier steps whose digests change are declared as amendments. It keeps 0130's verifier and carries no verifier of its own.
 */
const NAME = "0196_dig_step_attempts.sql";
const VERSION = "dig-step-attempts-forward0196-v1";
const MANIFEST_PATH = "lineage/dig-step-attempts-forward0196.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0194_public_debate_upvotes.sql";
/** The functions it creates and the four it restates (0137's guard, 0138's line rule, 0147's passed checks, 0149's passage rule), each digested whole. */
const FUNCTIONS: readonly string[] = [
  "identity.guard_public_debate_record()",
  "identity.path_line_entries(uuid,text)",
  "identity.read_public_checks_passed(integer)",
  "identity.debate_nothing_runs(uuid)",
  "identity.take_public_path_turn_attempt(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)",
  "identity.open_dig_attempt(uuid,text,text,text,uuid,uuid,text,text)",
  "identity.read_dig_attempts(uuid)",
  "identity.record_dig_attempt_end(uuid,smallint,text)",
  "identity.read_dig_attempt_candidates(timestamptz,text,integer)",
  "identity.read_open_climb_attempts(integer)",
  "identity.failed_dig_steps(integer,integer)",
  "staff.read_failed_dig_steps(jsonb,text,integer,integer)",
  "staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)",
  "identity.read_data_export_dig_attempts(uuid,uuid)"
];
/** The two tables it creates, digested whole. */
const TABLES: readonly string[] = ["identity.dig_attempt", "identity.dig_attempt_end"];
/** The turn table's constraints it adds or swaps. */
const TURN = "identity.path_update_turn";
const TURN_CONSTRAINTS: readonly string[] = ["path_update_turn_attempt_check", "path_update_turn_once"];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0137_public_debates.sql", field: "function_definition" as const, functions: Object.freeze(["identity.guard_public_debate_record()"]) }),
  Object.freeze({ step: "0138_tree_updates.sql", field: "function_definition" as const, functions: Object.freeze(["identity.path_line_entries(uuid,text)"]),
    relations: Object.freeze([TURN]), columns: Object.freeze(["attempt"]), constraints: Object.freeze([...TURN_CONSTRAINTS]) }),
  Object.freeze({ step: "0139_passage_retention.sql", field: "function_definition" as const, functions: Object.freeze(["identity.debate_nothing_runs(uuid)"]) }),
  Object.freeze({ step: "0147_public_tree.sql", field: "function_definition" as const, functions: Object.freeze(["identity.read_public_checks_passed(integer)"]) }),
  Object.freeze({ step: "0149_public_report_team_month.sql", field: "function_definition" as const, functions: Object.freeze(["identity.debate_nothing_runs(uuid)"]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0196_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions and the tables, each whole, and the turn table's two constraints: a changed body, owner, grant, column, constraint, index or trigger moves the digest. */
async function postconditionEvidence(client: PoolClient): Promise<string> {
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
  return sha(JSON.stringify({ functions, tables, constraints }));
}

export async function loadForward0196(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
