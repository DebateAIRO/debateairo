import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0256, a private copy of a public debate (expand; migrations/lineage/README.md "A private copy of a public debate (0256)"): a new
 * schema, held_copy, with eight tables (the copy per person and public debate, each dig on it, the copy's own line of turns and rows,
 * its main-answer versions, each dig's stored input and AI material, and the end of each dig's work) and twenty-eight functions: the
 * API's five on the billing role inside the person's own request (the dig joined, the copy made or reused; the picks with Start's
 * "nothing typed", refused for a dig that holds private text; the material; the owner's read of the copy; the Delete of the whole copy),
 * the runner's thirteen and the take-down's one on the cross-account marker, the export's reader, and eight helpers no login runs. No
 * CHECK, function, table or grant of an earlier step changes, so it amends none. It keeps 0130's verifier and has no replayVerifierSql:
 * its check is its postcondition, compared on every later migrate().
 */
const NAME = "0256_private_copy.sql";
const VERSION = "private-copy-forward0256-v1";
const MANIFEST_PATH = "lineage/private-copy-forward0256.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0255_nothing_typed_at_start.sql";
/** The twenty-eight functions the step creates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "held_copy.guard_record()",
  "held_copy.page_state(uuid)",
  "held_copy.line_front(uuid,uuid,text,timestamp with time zone)",
  "held_copy.line_json(uuid)",
  "held_copy.answers_json(uuid)",
  "held_copy.digs_json(uuid)",
  "held_copy.copy_running(uuid)",
  "held_copy.mark_deleted(uuid)",
  "held_copy.join_dig(uuid,uuid,uuid,uuid,uuid,text)",
  "held_copy.record_picks(uuid,uuid,jsonb,boolean)",
  "held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)",
  "held_copy.read_own_copy(uuid,uuid)",
  "held_copy.delete_copy(uuid,uuid)",
  "held_copy.read_dig(uuid)",
  "held_copy.read_material(uuid)",
  "held_copy.record_input(uuid,text,jsonb,bytea)",
  "held_copy.read_input(uuid)",
  "held_copy.read_line(uuid)",
  "held_copy.read_answers(uuid)",
  "held_copy.read_climb_next(uuid)",
  "held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)",
  "held_copy.read_turn(uuid)",
  "held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)",
  "held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)",
  "held_copy.mark_finished(uuid)",
  "held_copy.read_unfinished(timestamp with time zone,integer)",
  "held_copy.take_down(uuid)",
  "held_copy.read_data_export(uuid,uuid)"
];
/** The eight tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["held_copy.copy", "held_copy.dig", "held_copy.turn", "held_copy.line_update", "held_copy.answer", "held_copy.input",
  "held_copy.material", "held_copy.finished"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0256_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/**
 * The schema (owner and ACL), the functions and the tables, each whole: a changed body, owner, grant, column, constraint, index or
 * trigger moves the digest.
 */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const schema = (await client.query(`
    SELECT pg_get_userbyid(n.nspowner) owner,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC')||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a) g) acl
    FROM pg_namespace n WHERE n.nspname='held_copy'`)).rows;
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
  return sha(JSON.stringify({ schema, functions, tables }));
}

export async function loadForward0256(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
