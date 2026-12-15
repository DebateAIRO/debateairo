import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0271, a private copy's loose ends after the site's deletion (drained; migrations/lineage/README.md "A private copy's loose ends (0271)"):
 * what the site keeps after deleting a closed copy (its deletion record, her notices of the page, the mark that she was told, the runs left
 * behind) goes twelve months later, by one helper, in the runner's sweep and in the site's deletion; a run the deletion cannot take is noted
 * in held_copy.left_behind and no longer keeps the rest; and a person whose notices went with her own Delete, or with nothing left of hers,
 * keeps a mark that she was told of the closure (held_copy.closure_told), so what turns up of hers later is taken with no new mail. Its own
 * postcondition pins its two tables, its two helpers, the four functions it restates (0269's page_owed, settle_copy_pages and
 * prepare_closed_copy_erasures, and mark_deleted) and the CHECK it replaces on 0269's held_copy.notice; 0256's, 0265's and 0269's digests
 * change, so each is declared as amended. It keeps 0130's verifier and carries no verifier of its own.
 */
const NAME = "0271_private_copy_loose_ends.sql";
const VERSION = "private-copy-loose-ends-forward0271-v1";
const MANIFEST_PATH = "lineage/private-copy-loose-ends-forward0271.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0270_run_ready_minutes.sql";
const PAGE_OWED = "held_copy.page_owed(uuid)";
const SETTLE_COPY_PAGES = "held_copy.settle_copy_pages(integer)";
const MARK_DELETED = "held_copy.mark_deleted(uuid)";
const PREPARE_CLOSED_COPY_ERASURES = "erasure_held_copy.prepare_closed_copy_erasures(integer,timestamp with time zone,uuid)";
const NOTICE = "held_copy.notice";
const NOTICE_REASON_CHECK = "notice_dropped_reason_check";
/** The functions the step creates or restates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "held_copy.site_record_expired(timestamp with time zone)",
  "held_copy.keep_closure_told()", "held_copy.owner_has_takeable(uuid,uuid)",
  PAGE_OWED, SETTLE_COPY_PAGES, MARK_DELETED, PREPARE_CLOSED_COPY_ERASURES
];
/** The two tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["held_copy.closure_told", "held_copy.left_behind"];
/** The CHECK it replaces on 0269's notices, with one more reason. */
const CONSTRAINTS: readonly (readonly [string, string])[] = [[NOTICE, NOTICE_REASON_CHECK]];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0256_private_copy.sql", field: "function_definition" as const, functions: Object.freeze([MARK_DELETED]) }),
  Object.freeze({ step: "0265_private_copy_closed_pages.sql", field: "function_definition" as const, functions: Object.freeze([MARK_DELETED]) }),
  Object.freeze({ step: "0269_private_copy_after_a_review.sql", field: "function_definition" as const,
    functions: Object.freeze([PAGE_OWED, SETTLE_COPY_PAGES, MARK_DELETED, PREPARE_CLOSED_COPY_ERASURES]),
    relations: Object.freeze([NOTICE]), constraints: Object.freeze([NOTICE_REASON_CHECK]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0271_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions, the tables and the replaced CHECK, each whole: a changed body, owner, grant, column, constraint, index or trigger moves the digest. */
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
    SELECT pair->>0 relation,k.conname,pg_get_constraintdef(k.oid) definition,k.convalidated validated
    FROM jsonb_array_elements($1::jsonb) pair JOIN pg_constraint k ON k.conrelid=to_regclass(pair->>0) AND k.conname=pair->>1
    ORDER BY 1,2`, [JSON.stringify(CONSTRAINTS)])).rows;
  if (constraints.length !== CONSTRAINTS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ functions, tables, constraints }));
}

export async function loadForward0271(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
