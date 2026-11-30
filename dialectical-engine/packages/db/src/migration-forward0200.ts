import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0200, sign in with an emailed code (expand; migrations/lineage/README.md "Sign in with an emailed code (0200)"): five
 * tables (the switch, the codes, their mails, the permission to switch them back on, what signed each session in) and
 * twenty-nine definers. The earlier functions that must answer differently get a new function beside them, which the
 * release before never calls; no CHECK, function, table or grant of an earlier step changes, so it amends none. It
 * keeps 0130's verifier and has no replayVerifierSql: its check is its postcondition, compared on every later migrate().
 */
const NAME = "0200_emailed_sign_in_code.sql";
const VERSION = "emailed-sign-in-code-forward0200-v1";
const MANIFEST_PATH = "lineage/emailed-sign-in-code-forward0200.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0199_passkey_after_sign_in.sql";
/** The twenty-nine functions the step creates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "identity.email_code_state_internal(uuid)",
  "identity.email_code_mail_locale_internal()",
  "identity.email_code_hash_matches_internal(bytea,bytea)",
  "identity.email_code_assert_source_internal(jsonb)",
  "identity.record_session_sign_in_internal(uuid,text,text,uuid)",
  "identity.read_session_sign_in_step_internal(uuid)",
  "identity.read_secure_login_identity_v2(bytea)",
  "identity.create_login_challenge_v2(uuid,uuid,text,uuid,uuid,text,text,timestamp with time zone,timestamp with time zone,jsonb)",
  "identity.read_email_code_challenge(jsonb)",
  "identity.lock_email_code_challenge_internal(jsonb)",
  "identity.request_email_sign_in_code(jsonb,jsonb)",
  "identity.complete_email_code_login(jsonb,jsonb)",
  "identity.claim_email_sign_in_mail(integer)",
  "identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer)",
  "identity.prune_email_sign_in(integer)",
  "identity.switch_off_email_codes(jsonb,jsonb)",
  "identity.switch_on_email_codes(jsonb,jsonb)",
  "identity.begin_email_codes_step_up(jsonb)",
  "identity.complete_email_codes_step_up(jsonb,jsonb)",
  "identity.rotate_email_codes_step_up(jsonb,jsonb)",
  "identity.read_consumer_auth_methods_v3(jsonb)",
  "identity.complete_totp_login_v2(uuid,uuid,text,uuid,uuid,text,text,bigint,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)",
  "identity.complete_recovery_login_v2(uuid,uuid,text,uuid,uuid,text,text,uuid,text,uuid,text,text,jsonb,timestamp with time zone,timestamp with time zone,timestamp with time zone,jsonb)",
  "identity.complete_social_login_v2(jsonb,jsonb)",
  "identity.complete_consumer_passkey_login_v2(jsonb,jsonb)",
  "identity.complete_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)",
  "identity.complete_secure_totp_enrollment_v2(jsonb,jsonb,jsonb)",
  "identity.complete_recovery_enrollment_v2(jsonb,jsonb,jsonb)",
  "identity.read_data_export_email_sign_in(uuid,uuid)"
];
/** The five tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["identity.email_code_setting", "identity.email_sign_in_code", "identity.email_sign_in_mail", "identity.email_code_grant", "identity.session_sign_in_step"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0200_${detail}`); };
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

export async function loadForward0200(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
