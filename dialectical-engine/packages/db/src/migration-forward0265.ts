import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0265, a private copy when its public debate is hidden or closed (drained; migrations/lineage/README.md "A private copy when its public
 * debate is hidden or closed (0265)"): 0256's page state reads a debate the team decided to keep hidden as closed for good; 0256's runner
 * doors answer HIDDEN and write nothing while the debate is hidden for a review; a dig of a copy is closed cleanly (a FAILED row for each turn
 * left with no row, its round's end and end mark) when its page is closed for good or a review made its material out of date; the material is
 * sealed again beside the old one after a review; one runner holds a dig while it advances it; a dig's own rewrite on a copy may be kept
 * marked not checked (0260's rule on 0256's row); 0262's Delete answers UNDER_REVIEW while the debate is under review; and the person's list
 * learns which of their runs are digs of a copy (held_copy.read_own_copy_digs). Its own
 * postcondition pins the two new tables, the column and the two CHECKs it adds or swaps, and every function it creates or restates (owner,
 * definer, settings, volatility, body and ACL); 0256's and 0262's digests change, so both are declared as amended. It keeps 0130's verifier
 * and carries no verifier of its own.
 */
const NAME = "0265_private_copy_closed_pages.sql";
const VERSION = "private-copy-closed-pages-forward0265-v1";
const MANIFEST_PATH = "lineage/private-copy-closed-pages-forward0265.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0264_private_copy_list.sql";
const PAGE_STATE = "held_copy.page_state(uuid)";
const MARK_DELETED = "held_copy.mark_deleted(uuid)";
const TAKE_TURN = "held_copy.take_turn(uuid,uuid,uuid,text,text,smallint,text,uuid,smallint)";
const RECORD_UPDATE = "held_copy.record_update(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea)";
const RECORD_ANSWER = "held_copy.record_answer(uuid,uuid,uuid,uuid,text,text,jsonb,jsonb,smallint,jsonb,bigint,jsonb,bytea)";
const RECORD_INPUT = "held_copy.record_input(uuid,text,jsonb,bytea)";
const READ_UNFINISHED = "held_copy.read_unfinished(timestamp with time zone,integer)";
const TAKE_DOWN = "held_copy.take_down(uuid)";
const READ_REOPENED = "held_copy.read_reopened(timestamp with time zone,integer)";
const REOPEN_DIG = "held_copy.reopen_dig(uuid,uuid,uuid)";
const READ_OWN_PAGE = "held_copy.read_own_page(uuid,uuid)";
const NOTE_TROUBLE = "held_copy.note_trouble(uuid)";
const READ_ROUND = "held_copy.read_round(uuid)";
const PREPARE_ERASURE = "erasure_held_copy.prepare_copy_erasure(uuid,uuid,uuid,uuid,uuid,text)";
/** The functions the step creates or restates (and take_down, whose grant it takes back), each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  PAGE_STATE, MARK_DELETED, TAKE_TURN, RECORD_UPDATE, RECORD_ANSWER, RECORD_INPUT, READ_UNFINISHED, TAKE_DOWN, READ_REOPENED, REOPEN_DIG, READ_OWN_PAGE,
  NOTE_TROUBLE, READ_ROUND, PREPARE_ERASURE,
  "held_copy.text_revision(uuid)",
  "held_copy.review_ended_at(uuid)",
  "held_copy.material_reviewed(uuid,timestamp with time zone)",
  "held_copy.dig_material_reviewed(uuid)",
  "held_copy.retries_used(uuid,smallint)",
  "held_copy.record_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,text)",
  "held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)",
  "held_copy.read_newest_material(uuid)",
  "held_copy.read_own_newest_material(uuid,uuid)",
  "held_copy.confirm_material(uuid,uuid,uuid,integer)",
  "held_copy.close_dig(uuid)",
  "held_copy.read_closed_owed(integer)",
  "held_copy.take_dig_hold(uuid,uuid)",
  "held_copy.release_dig_hold(uuid,uuid)",
  "held_copy.read_own_copy_digs(uuid,uuid[])"
];
/** The three tables the step creates, each digested whole (owner, ACL, columns, constraints, indexes, triggers, rules). */
const TABLES: readonly string[] = ["held_copy.dig_hold", "held_copy.fresh_material", "held_copy.material_check"];
/** The mark's column on 0256's row, and the CHECKs it adds or swaps on 0256's and 0262's tables. */
const COLUMNS: readonly (readonly [string, string])[] = [["held_copy.line_update", "not_checked"]];
const CONSTRAINTS: readonly (readonly [string, string])[] = [["held_copy.dig_end", "dig_end_round_check"], ["held_copy.line_update", "line_update_not_checked_check"],
  ["held_copy.line_update", "line_update_outcome_shape"], ["held_copy.reopen", "reopen_round_check"], ["held_copy.trouble", "trouble_round_check"],
  ["held_copy.turn", "turn_attempt_check"]];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0256_private_copy.sql", field: "function_definition" as const,
    functions: Object.freeze([PAGE_STATE, MARK_DELETED, TAKE_TURN, RECORD_UPDATE, RECORD_ANSWER, RECORD_INPUT, READ_UNFINISHED]),
    relations: Object.freeze(["held_copy.line_update", "held_copy.turn"]), columns: Object.freeze(["not_checked"]),
    constraints: Object.freeze(["line_update_not_checked_check", "line_update_outcome_shape", "turn_attempt_check"]),
    revokes: Object.freeze([`EXECUTE ON FUNCTION ${TAKE_DOWN} FROM debateai_rls_all_accounts`]) }),
  Object.freeze({ step: "0262_private_copy_way_out.sql", field: "function_definition" as const,
    functions: Object.freeze([READ_REOPENED, REOPEN_DIG, READ_OWN_PAGE, NOTE_TROUBLE, READ_ROUND, PREPARE_ERASURE]),
    relations: Object.freeze(["held_copy.dig_end", "held_copy.reopen", "held_copy.trouble"]),
    constraints: Object.freeze(["dig_end_round_check", "reopen_round_check", "trouble_round_check"]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0265_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions, the tables, the column and the CHECKs, each whole: a changed body, owner, grant, column, constraint, index or trigger moves the digest. */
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
    SELECT pair->>0 relation,a.attname,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,a.attacl::text acl,a.atthasdef defaulted
    FROM jsonb_array_elements($1::jsonb) pair JOIN pg_attribute a ON a.attrelid=to_regclass(pair->>0) AND a.attname=pair->>1 AND NOT a.attisdropped
    ORDER BY 1,2`, [JSON.stringify(COLUMNS)])).rows;
  if (columns.length !== COLUMNS.length) return fail("POSTCONDITION_OBJECTS");
  const constraints = (await client.query(`
    SELECT pair->>0 relation,k.conname,pg_get_constraintdef(k.oid) definition,k.convalidated validated
    FROM jsonb_array_elements($1::jsonb) pair JOIN pg_constraint k ON k.conrelid=to_regclass(pair->>0) AND k.conname=pair->>1
    ORDER BY 1,2`, [JSON.stringify(CONSTRAINTS)])).rows;
  if (constraints.length !== CONSTRAINTS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ functions, tables, columns, constraints }));
}

export async function loadForward0265(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
