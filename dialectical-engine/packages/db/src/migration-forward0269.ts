import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0269, a private copy after a team review (drained; migrations/lineage/README.md "A private copy after a review (0269)"): the page
 * text a copy keeps is dropped when its page is closed for good or a review that changed text has ended (a drop record per row, and 0256's
 * guard lets a row go only with it); a dig made on a part a review removed is hidden at every read, and nothing it wrote or anything built
 * on it reaches the copy's view or an AI (0256's line readers, 0262's reserve, 0264's list, 0265's re-open, page read, main answer and
 * newest material, 0266's out-of-date test restated); the copy's reads carry its review facts; the runner's sweep settles each owed page
 * and queues notices to the copy's owners, which the API mails. Its own postcondition pins its three tables and every function it creates
 * or restates (owner, definer, settings, volatility, body and ACL); 0256's, 0262's, 0264's, 0265's and 0266's digests change, so each is
 * declared as amended. It keeps 0130's verifier and carries no verifier of its own.
 */
const NAME = "0269_private_copy_after_a_review.sql";
const VERSION = "private-copy-after-a-review-forward0269-v1";
const MANIFEST_PATH = "lineage/private-copy-after-a-review-forward0269.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0268_skipped_turn_rows.sql";
const GUARD = "held_copy.guard_record()";
const LINE_FRONT = "held_copy.line_front(uuid,uuid,text,timestamp with time zone)";
const LINE_JSON = "held_copy.line_json(uuid)";
const ANSWERS_JSON = "held_copy.answers_json(uuid)";
const DIGS_JSON = "held_copy.digs_json(uuid)";
const READ_OWN_COPY = "held_copy.read_own_copy(uuid,uuid)";
const RECORD_ANSWER = "held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)";
const RESERVE_DIG = "held_copy.reserve_dig(uuid,uuid,uuid,uuid,text,uuid)";
const REOPEN_DIG = "held_copy.reopen_dig(uuid,uuid,uuid)";
const READ_OWN_PAGE = "held_copy.read_own_page(uuid,uuid)";
const LIST_OWN_COPIES = "held_copy.list_own_copies(uuid)";
const READ_NEWEST_MATERIAL = "held_copy.read_newest_material(uuid)";
const DIG_MATERIAL_REVIEWED = "held_copy.dig_material_reviewed(uuid)";
const RUN_REMOVED_BY_CHECK = "serve.run_removed_by_synthesis_check(uuid)";
const MARK_DELETED = "held_copy.mark_deleted(uuid)";
const READ_DIG = "held_copy.read_dig(uuid)";
const PREPARE_COPY_ERASURE = "erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)";
const CHECK_BINDING = "identity.synthesis_check_erasure_binding";
/** The functions the step creates or restates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  GUARD, LINE_FRONT, LINE_JSON, ANSWERS_JSON, DIGS_JSON, READ_OWN_COPY, RECORD_ANSWER, RESERVE_DIG, REOPEN_DIG, READ_OWN_PAGE, LIST_OWN_COPIES,
  READ_NEWEST_MATERIAL, DIG_MATERIAL_REVIEWED, RUN_REMOVED_BY_CHECK, PREPARE_COPY_ERASURE, MARK_DELETED, READ_DIG,
  "held_copy.settled_revision(uuid)",
  "held_copy.page_material_stale(uuid,timestamp with time zone)",
  "held_copy.notice_verdict(uuid)",
  "held_copy.fill_page_base()",
  "held_copy.hidden_set(uuid)",
  "held_copy.page_owners(uuid)",
  "held_copy.copy_delete_day(timestamp with time zone)",
  "held_copy.copy_due_at(timestamp with time zone)",
  "held_copy.person_page_facts(uuid,uuid)",
  "erasure_held_copy.copy_erasure_runs(uuid,uuid)",
  "erasure_held_copy.prepare_closed_copy_erasures(integer,timestamp with time zone,uuid)",
  "held_copy.page_closed_at(uuid)",
  "held_copy.copy_delete_on(timestamp with time zone)",
  "held_copy.hidden_digs(uuid)",
  "held_copy.hidden_rows(uuid)",
  "held_copy.hidden_answers(uuid)",
  "held_copy.closed_copy_keep_days()",
  "held_copy.review_facts(uuid,text)",
  "held_copy.material_stale(uuid,uuid,integer,timestamp with time zone)",
  "held_copy.page_owed(uuid)",
  "held_copy.settle_copy_pages(integer)",
  "held_copy.notice_locale(uuid)",
  "held_copy.claim_notices(integer)",
  "held_copy.read_notice(uuid,uuid)",
  "held_copy.complete_notice(uuid,uuid,text)"
];
/** The four tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["held_copy.material_drop", "held_copy.notice", "held_copy.page_seen", "held_copy.site_deletion", "held_copy.page_attempt"];
/** The reason's column on 0126's erasure binding, and its CHECK. */
const COLUMNS: readonly (readonly [string, string])[] = [[CHECK_BINDING, "reason"]];
const CONSTRAINTS: readonly (readonly [string, string])[] = [[CHECK_BINDING, "synthesis_check_erasure_binding_reason_check"]];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0126_synthesis_check.sql", field: "function_definition" as const, functions: Object.freeze([RUN_REMOVED_BY_CHECK]),
    relations: Object.freeze([CHECK_BINDING]), columns: Object.freeze(["reason"]), constraints: Object.freeze(["synthesis_check_erasure_binding_reason_check"]) }),
  Object.freeze({ step: "0256_private_copy.sql", field: "function_definition" as const,
    functions: Object.freeze([GUARD, LINE_FRONT, LINE_JSON, ANSWERS_JSON, DIGS_JSON, READ_OWN_COPY, RECORD_ANSWER, MARK_DELETED, READ_DIG]),
    relations: Object.freeze(["held_copy.answer", "held_copy.line_update"]), columns: Object.freeze(["page_base_id"]) }),
  Object.freeze({ step: "0262_private_copy_way_out.sql", field: "function_definition" as const, functions: Object.freeze([RESERVE_DIG, REOPEN_DIG, READ_OWN_PAGE, PREPARE_COPY_ERASURE]) }),
  Object.freeze({ step: "0264_private_copy_list.sql", field: "function_definition" as const, functions: Object.freeze([LIST_OWN_COPIES]) }),
  Object.freeze({ step: "0265_private_copy_closed_pages.sql", field: "function_definition" as const,
    functions: Object.freeze([READ_NEWEST_MATERIAL, REOPEN_DIG, READ_OWN_PAGE, RECORD_ANSWER, DIG_MATERIAL_REVIEWED, PREPARE_COPY_ERASURE, MARK_DELETED]) }),
  Object.freeze({ step: "0266_private_copy_review_revision.sql", field: "function_definition" as const, functions: Object.freeze([DIG_MATERIAL_REVIEWED]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0269_${detail}`); };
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
  const columns = (await client.query(`
    SELECT pair->>0 relation,a.attname,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,a.attacl::text acl,a.atthasdef defaulted,
      pg_get_expr(d.adbin,d.adrelid) "default"
    FROM jsonb_array_elements($1::jsonb) pair JOIN pg_attribute a ON a.attrelid=to_regclass(pair->>0) AND a.attname=pair->>1 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    ORDER BY 1,2`, [JSON.stringify(COLUMNS)])).rows;
  if (columns.length !== COLUMNS.length) return fail("POSTCONDITION_OBJECTS");
  const constraints = (await client.query(`
    SELECT pair->>0 relation,k.conname,pg_get_constraintdef(k.oid) definition,k.convalidated validated
    FROM jsonb_array_elements($1::jsonb) pair JOIN pg_constraint k ON k.conrelid=to_regclass(pair->>0) AND k.conname=pair->>1
    ORDER BY 1,2`, [JSON.stringify(CONSTRAINTS)])).rows;
  if (constraints.length !== CONSTRAINTS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ functions, tables, columns, constraints }));
}

export async function loadForward0269(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
