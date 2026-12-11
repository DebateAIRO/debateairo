import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0252, the help chat's saved conversations (expand; migrations/lineage/README.md "The help chat's saved conversations (0252)"):
 * a new schema, support_chat, with four tables (each conversation, its wrapped key, its sealed turns, and the record of each
 * operator deletion), the team's list of members the Owner gave "may read help chats" (staff.help_chat_reader), and twenty-two
 * functions: the API support login's saving, daily deletion (past 12 months, or of an account that is gone), account closing, the
 * operator's deletion on request, key rotation and boot check; the three readers the staff owner's doors call and the one the export
 * calls; the team's doors on the API's billing role (the list, an opening written down before the sealed turns are handed out, its
 * confirmation, the Owner's list of readers and the Owner's change of it under a key proof); and the export's reader. No CHECK,
 * function, table or grant of an earlier step changes, and nothing in the schema support, so it amends none. It keeps 0130's
 * verifier and has no replayVerifierSql: its check is its postcondition, compared on every later migrate().
 */
const NAME = "0252_help_chat_conversations.sql";
const VERSION = "help-chat-conversations-forward0252-v1";
const MANIFEST_PATH = "lineage/help-chat-conversations-forward0252.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0251_support_status_read.sql";
/** The twenty-two functions the step creates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "support_chat.resolve(text,uuid)",
  "support_chat.append(uuid,text,uuid,text,bytea,text,uuid,bytea,uuid,bytea)",
  "support_chat.expire_due(integer)",
  "support_chat.erase_orphans(integer)",
  "support_chat.erase_by_operator(text,text,text)",
  "support_chat.erase_owner(uuid)",
  "support_chat.live_owner_count(uuid)",
  "support_chat.list_wrapped_keys()",
  "support_chat.replace_wrapped_key(uuid,bytea,bytea)",
  "support_chat.assert_key_coverage()",
  "support_chat.list_internal(timestamp with time zone,integer,text)",
  "support_chat.hold_internal(uuid)",
  "support_chat.sealed_internal(uuid)",
  "support_chat.export_internal(uuid)",
  "staff.help_chat_access_internal(jsonb,text)",
  "staff.read_help_chats(jsonb,text,timestamp with time zone,integer,text)",
  "staff.open_help_chat(jsonb,text,uuid,uuid,jsonb)",
  "staff.confirm_help_chat(jsonb,text,uuid,uuid)",
  "staff.read_help_chat_readers(jsonb,text)",
  "staff.help_chat_reader_body(jsonb)",
  "staff.change_help_chat_reader(jsonb,uuid,jsonb,jsonb,jsonb)",
  "identity.read_data_export_help_chats(uuid,uuid)"
];
/** The five tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["support_chat.conversation", "support_chat.conversation_key", "support_chat.turn", "support_chat.erasure_audit",
  "staff.help_chat_reader"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0252_${detail}`); };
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
    FROM pg_namespace n WHERE n.nspname='support_chat'`)).rows;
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

export async function loadForward0252(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
