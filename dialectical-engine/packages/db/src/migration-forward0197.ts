import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0197, a private dig's rewrite gets another try (drained; migrations/lineage/README.md "A private dig's rewrite gets another try (0197)"):
 * the attempt column on 0134's identity.path_rewrite_turn (its primary key now over the attempt) and identity.path_rewrite (one row per
 * dig and attempt); 0196's identity.dig_attempt widened to a private dig's REWRITE step, its link to the dig kept by two generated
 * columns; 0134's three readers of a dig's rewrite, 0135's sweep list, the line rule and the passage rule (as 0196 restated them),
 * 0196's two staff doors and its export reader restated; five new functions. Its own postcondition pins the three tables and every
 * function it creates or restates (owner, definer, settings, volatility, body and ACL); the earlier steps whose digests change are
 * declared as amendments. It keeps 0130's verifier and carries no verifier of its own.
 */
const NAME = "0197_private_dig_rewrite_attempts.sql";
const VERSION = "private-dig-rewrite-attempts-forward0197-v1";
const MANIFEST_PATH = "lineage/private-dig-rewrite-attempts-forward0197.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0196_dig_step_attempts.sql";
/** The functions it creates and the ones it restates, each digested whole. */
const FUNCTIONS: readonly string[] = [
  "identity.read_path_rewrite_turn(uuid)",
  "identity.path_rewrite_entry_json(identity.path_rewrite_turn)",
  "identity.path_rewrites_json(uuid)",
  "identity.path_line_entries(uuid,text)",
  "identity.read_unwritten_path_rewrites(timestamptz,integer)",
  "identity.debate_nothing_runs(uuid)",
  "identity.take_path_rewrite_turn_attempt(uuid,smallint)",
  "identity.record_path_rewrite_attempt(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint)",
  "identity.open_private_dig_attempt(uuid,text,text,uuid,uuid,text,text)",
  "identity.read_private_dig_attempt_candidates(timestamptz,text,integer)",
  "identity.failed_private_dig_steps(integer,integer)",
  "staff.read_failed_dig_steps(jsonb,text,integer,integer)",
  "staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)",
  "identity.read_data_export_dig_attempts(uuid,uuid)"
];
/** The three tables it changes, digested whole. */
const TABLES: readonly string[] = ["identity.dig_attempt", "identity.path_rewrite", "identity.path_rewrite_turn"];
const TURN_COLUMNS: readonly string[] = ["attempt"];
const TURN_CONSTRAINTS: readonly string[] = ["path_rewrite_attempt_check", "path_rewrite_one_per_attempt", "path_rewrite_turn_attempt_check", "path_rewrite_turn_pkey"];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0134_dig_model_and_month_pause.sql", field: "function_definition" as const,
    functions: Object.freeze(["identity.read_path_rewrite_turn(uuid)", "identity.path_rewrite_entry_json(identity.path_rewrite_turn)", "identity.path_rewrites_json(uuid)"]),
    relations: Object.freeze(["identity.path_rewrite", "identity.path_rewrite_turn"]), columns: Object.freeze([...TURN_COLUMNS]), constraints: Object.freeze([...TURN_CONSTRAINTS]) }),
  Object.freeze({ step: "0135_dig_picks.sql", field: "function_definition" as const, functions: Object.freeze(["identity.read_unwritten_path_rewrites(timestamptz,integer)"]) }),
  Object.freeze({ step: "0138_tree_updates.sql", field: "function_definition" as const, functions: Object.freeze(["identity.path_line_entries(uuid,text)"]) }),
  Object.freeze({ step: "0139_passage_retention.sql", field: "function_definition" as const, functions: Object.freeze(["identity.debate_nothing_runs(uuid)"]) }),
  Object.freeze({ step: "0149_public_report_team_month.sql", field: "function_definition" as const, functions: Object.freeze(["identity.debate_nothing_runs(uuid)"]) }),
  Object.freeze({ step: "0196_dig_step_attempts.sql", field: "function_definition" as const,
    functions: Object.freeze(["identity.path_line_entries(uuid,text)", "identity.debate_nothing_runs(uuid)", "staff.read_failed_dig_steps(jsonb,text,integer,integer)",
      "staff.open_dig_retry(jsonb,text,uuid,text,uuid,text,text,jsonb)", "identity.read_data_export_dig_attempts(uuid,uuid)"]),
    relations: Object.freeze(["identity.dig_attempt"]), columns: Object.freeze(["contribution_run_id", "rewrite_run_id", "rewrite_first_attempt"]),
    constraints: Object.freeze(["dig_attempt_contribution_fk", "dig_attempt_rewrite_fk", "dig_attempt_step_check"]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0197_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions and the tables, each whole: a changed body, owner, grant, column, constraint, index or trigger moves the digest. */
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
  return sha(JSON.stringify({ functions, tables }));
}

export async function loadForward0197(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
