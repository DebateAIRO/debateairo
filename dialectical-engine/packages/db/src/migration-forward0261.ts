import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0261, the end of a debate that cannot continue (drained; migrations/lineage/README.md "The end of a debate that cannot continue
 * (0261)"): two tables (the ends, and the give-back kept beside 0123's waiver), the team's End door and its body, the ends by themselves
 * and the email's claim for the API's sweep, the person's read and the export's reader; and earlier objects changed in place: 0123's CHECK
 * of the waiver's reason (RUN_ENDED), 0168's core.continue_failed_run (it refuses an ended debate) and ledger.spend_waived_until (an ended
 * run's bound is everything), and 0257's facts, list and press. Each change moves the digest of every step that pins it, declared as
 * amendments. Its own postcondition pins its tables and its functions, the restated ones among them. It keeps 0130's verifier and has no
 * replayVerifierSql.
 */
const NAME = "0261_failed_run_end.sql";
const VERSION = "failed-run-end-forward0261-v1";
const MANIFEST_PATH = "lineage/failed-run-end-forward0261.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0260_rewrite_and_answer_served_not_checked.sql";
const BOUND = "ledger.spend_waived_until(uuid)";
const REOPEN = "core.continue_failed_run(uuid,uuid,text,bigint)";
const FACTS = "core.failed_run_facts_internal(uuid)";
const LIST = "core.failed_tasks_list_internal(integer)";
const PRESS = "core.reopen_failed_run_internal(uuid,text,uuid,uuid,boolean,timestamp with time zone,text,bigint,boolean)";
/** The twelve functions the step creates or restates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "core.guard_run_end()",
  BOUND,
  REOPEN,
  FACTS,
  LIST,
  PRESS,
  "core.end_failed_run_internal(uuid,text,text[],text,text,uuid,uuid)",
  "staff.end_failed_run(jsonb,text,uuid,text,text[],text,uuid,jsonb,boolean)",
  "core.end_waiting_runs(integer,text[])",
  "identity.claim_ended_mails(integer)",
  "core.read_failed_run_end(uuid,uuid)",
  "identity.read_data_export_run_ends(uuid,uuid)"
];
/** The tables the step creates, digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["core.run_end", "ledger.run_end_waiver"];
/**
 * The earlier steps whose digests this step changes: 0123's CHECK on its waiver's reason, and the functions it restates, by every step that
 * pins them. The manifest carries the same list.
 */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0123_side_by_side_releases.sql", relations: Object.freeze(["ledger.model_spend_waiver"]),
    constraints: Object.freeze(["model_spend_waiver_reason_closed"]), field: "constraint_definition" as const }),
  Object.freeze({ step: "0165_pre_start_release.sql", field: "function_definition" as const, functions: Object.freeze([REOPEN]) }),
  Object.freeze({ step: "0168_set_aside_continue.sql", field: "function_definition" as const, functions: Object.freeze([BOUND, REOPEN]) }),
  Object.freeze({ step: "0257_failed_tasks_list_and_reopen.sql", field: "function_definition" as const, functions: Object.freeze([FACTS, LIST, PRESS]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0261_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions and the table, each whole: a changed body, owner, grant, column, constraint, index or trigger moves the digest. */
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

export async function loadForward0261(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
