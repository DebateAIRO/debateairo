import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0261, a private copy's way out (expand; migrations/lineage/README.md "A private copy's way out (0261)"): five new tables in 0256's
 * held_copy schema (a dig's place reserved before it is paid for, a dig kept as a stray of its page when its copy was gone, how each
 * round of a dig's work on the copy ended, the owner's re-opens and when a round's first failed try happened) and eighteen functions there:
 * the API's five on the billing role inside the person's own request (the reservation bound to the run it is for, the join that takes it,
 * its release when unused, the re-open, the owner's read of the page's private things), the runner's eight on the cross-account marker
 * (the round's end, the round read, the re-opened digs, the round's trouble clock and its clearing, whether a run belongs to a copy from
 * its own rows, the runs still owed a place and the join that places them), the export worker's reader of ends, re-opens and strays, and
 * four helpers no login runs; and the copy's one
 * Delete on the erasure login, in a schema of its own, erasure_held_copy, which calls 0247's prepare and lock helper unchanged. No CHECK,
 * function, table or grant of an earlier step changes, so it amends none. It keeps 0130's verifier and has no replayVerifierSql: its check
 * is its postcondition, compared on every later migrate().
 */
const NAME = "0261_private_copy_way_out.sql";
const VERSION = "private-copy-way-out-forward0261-v1";
const MANIFEST_PATH = "lineage/private-copy-way-out-forward0261.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0260_rewrite_and_answer_served_not_checked.sql";
/** The nineteen functions the step creates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "held_copy.guard_reservation()",
  "held_copy.end_reopenable(text,text,smallint)",
  "held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)",
  "held_copy.settle_reservation(uuid)",
  "held_copy.join_reserved(uuid,uuid,uuid)",
  "held_copy.release_reservation(uuid,uuid)",
  "held_copy.reopen_dig(uuid,uuid,uuid)",
  "held_copy.read_own_page(uuid,uuid)",
  "held_copy.record_end(uuid,text,text)",
  "held_copy.read_round(uuid)",
  "held_copy.read_reopened(timestamp with time zone,integer)",
  "held_copy.note_trouble(uuid)",
  "held_copy.readmitted_from(uuid)",
  "held_copy.is_copy_dig(uuid)",
  "held_copy.join_bound(uuid)",
  "held_copy.read_bound(timestamp with time zone,integer)",
  "held_copy.clear_trouble(uuid)",
  "held_copy.read_data_export_way_out(uuid,uuid)",
  "erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)"
];
/** The five tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["held_copy.reservation", "held_copy.stray", "held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0261_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/**
 * The erasure schema (owner and ACL), the functions and the tables, each whole: a changed body, owner, grant, column, constraint, index or
 * trigger moves the digest.
 */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const schema = (await client.query(`
    SELECT pg_get_userbyid(n.nspowner) owner,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC')||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a) g) acl
    FROM pg_namespace n WHERE n.nspname='erasure_held_copy'`)).rows;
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
