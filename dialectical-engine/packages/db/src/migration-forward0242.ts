import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0242, late, not lost (expand; migrations/lineage/README.md "Late, not lost (0242)"): one table (a story or a report whose writers all
 * failed on our side, kept as late: the item, the run whose calls it makes and its account, when it first failed, its round and tries,
 * the last failure's code and step, when the next try may start, its state and why it stopped or ended, the Owner's last press and the
 * team's email for each round; for a story, its own material sealed under the debate's key) and thirty-three functions: the runner's
 * open, queues, take, wait, failure, end and retention and the ordinary lists without the late items on the cross-account marker, the
 * estimate's read and the email's claim and completion on the same marker, the person's two reads on the API's billing role, the team's
 * list and press doors and their two bodies, the erasure's forget, and the two triggers, the standing, the settled read and the wait the
 * others use.
 * No CHECK, function, table or grant of an earlier step changes, so it amends none. It keeps 0130's verifier and has no
 * replayVerifierSql: its check is its postcondition, compared on every later migrate().
 */
const NAME = "0242_late_work.sql";
const VERSION = "late-work-forward0242-v1";
const MANIFEST_PATH = "lineage/late-work-forward0242.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0241_export_improve_setting_and_publish_waits.sql";
/** The thirty-three functions the step creates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "identity.enforce_late_work_content()",
  "identity.guard_late_work()",
  "identity.late_work_standing_internal(uuid,uuid)",
  "identity.late_work_settled_internal(text,uuid,integer,uuid,integer)",
  "identity.late_work_wait_internal(integer)",
  "identity.late_work_try_running_internal(text,uuid,text,timestamptz,timestamptz)",
  "identity.open_late_work(text,uuid,uuid,integer,uuid,integer,text,text,text,jsonb,bytea)",
  "identity.read_late_stories_due(integer)",
  "identity.read_late_reports_due(text,integer)",
  "identity.read_unreported_closings_v2(integer)",
  "identity.read_public_reports_unwritten_v2(integer)",
  "identity.take_late_work_try(text,uuid)",
  "identity.wait_late_work_try(text,uuid)",
  "identity.record_late_work_failure(text,uuid,text,text,boolean,boolean)",
  "identity.end_late_work(text,uuid,text,text)",
  "identity.retire_late_work(integer)",
  "identity.read_late_work_site_owed(integer)",
  "identity.mark_late_work_site_settled(text,uuid,timestamptz)",
  "identity.run_story_late_try_running(uuid)",
  "identity.read_late_work_room_due(integer)",
  "identity.grant_late_work_room(text,uuid)",
  "identity.read_own_late_work(uuid,uuid)",
  "identity.read_own_late_public_reports(uuid,uuid)",
  "identity.run_story_is_late(uuid)",
  "identity.late_work_list_internal(integer)",
  "staff.read_late_work(jsonb,text,integer,boolean)",
  "identity.press_late_work_internal(text,uuid,uuid,uuid)",
  "staff.press_late_work(jsonb,text,text,uuid,uuid,jsonb,boolean)",
  "identity.late_work_site_share_internal(uuid[])",
  "staff.read_site_share(jsonb,text,uuid[])",
  "identity.claim_late_work_mail(integer)",
  "identity.complete_late_work_mail(text,uuid,uuid,boolean)",
  "identity.forget_erased_debate_late_work(uuid)"
];
/** The table the step creates, digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["identity.late_work"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0242_${detail}`); };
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

export async function loadForward0242(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
