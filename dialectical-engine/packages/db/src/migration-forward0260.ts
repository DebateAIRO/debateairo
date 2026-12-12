import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0260, a dig's rewrite and a report's answer served not checked (drained; migrations/lineage/README.md "A dig's rewrite and a report's
 * answer served not checked (0260)"): 0134's rule on identity.path_rewrite, 0136's on identity.investigation_report and 0138's on
 * identity.path_update (a public dig's own rewrite) loosened by a mark on the row alone (a written row names its checker or is marked not
 * checked, never both), the mark's column on those three tables and on 0147's identity.public_report, six writers that twin 0169's and
 * 0197's with the mark, 0197's shape of a rewrite restated in place with it, and two readers. Its own postcondition pins the four columns, the seven CHECKs and every function it creates or restates (owner,
 * definer, settings, volatility, body and ACL); the earlier steps whose digests change are declared as amendments. It keeps 0130's
 * verifier and carries no verifier of its own.
 */
const NAME = "0260_rewrite_and_answer_served_not_checked.sql";
const VERSION = "rewrite-and-answer-served-not-checked-forward0260-v1";
const MANIFEST_PATH = "lineage/rewrite-and-answer-served-not-checked-forward0260.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0259_report_story_served_not_checked.sql";
/** The functions the step creates or restates, each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  "identity.record_investigation_report_with_checks(uuid,integer,uuid,text,text,text,uuid,timestamptz,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)",
  "identity.record_public_report_with_checks(uuid,text,text,text,text,smallint,integer,smallint,smallint,jsonb,jsonb,jsonb,bigint,jsonb,bytea,bigint,text,text)",
  "identity.record_path_rewrite_with_check(uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
  "identity.record_path_rewrite_in_line_with_check(text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
  "identity.record_path_rewrite_attempt_with_check(smallint,text,uuid,uuid,uuid,integer,uuid,text,text,text,text,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
  "identity.record_public_path_update_with_check(uuid,text,uuid,text,text,boolean,text,text,jsonb,jsonb,smallint,jsonb,jsonb,bytea,bigint,text)",
  "identity.path_rewrite_entry_json(identity.path_rewrite_turn)",
  "identity.read_report_checks(uuid,uuid)",
  "identity.read_public_debate_report_outcomes_v3(uuid)",
  "dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)"
];
/** The mark's four columns and the seven CHECKs it adds or swaps, by table. */
const COLUMNS: readonly (readonly [string, string])[] = [["identity.investigation_report", "answer_not_checked"], ["identity.path_rewrite", "not_checked"],
  ["identity.path_update", "not_checked"], ["identity.public_report", "answer_not_checked"]];
const CONSTRAINTS: readonly (readonly [string, string])[] = [["identity.investigation_report", "investigation_report_answer_not_checked_check"],
  ["identity.investigation_report", "investigation_report_shape"], ["identity.path_rewrite", "path_rewrite_not_checked_check"],
  ["identity.path_rewrite", "path_rewrite_outcome_shape"], ["identity.path_update", "path_update_not_checked_check"],
  ["identity.path_update", "path_update_outcome_shape"], ["identity.public_report", "public_report_answer_not_checked_check"]];
const ENTRY = "identity.path_rewrite_entry_json(identity.path_rewrite_turn)";
const VERDICT = "dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)";
const REWRITE = Object.freeze({ relations: Object.freeze(["identity.path_rewrite"]), columns: Object.freeze(["not_checked"]),
  constraints: Object.freeze(["path_rewrite_not_checked_check", "path_rewrite_outcome_shape"]) });
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0134_dig_model_and_month_pause.sql", field: "function_definition" as const, functions: Object.freeze([ENTRY]), ...REWRITE }),
  Object.freeze({ step: "0136_investigation_reports.sql", field: "function_definition" as const, functions: Object.freeze([]),
    relations: Object.freeze(["identity.investigation_report"]), columns: Object.freeze(["answer_not_checked"]),
    constraints: Object.freeze(["investigation_report_answer_not_checked_check", "investigation_report_shape"]) }),
  Object.freeze({ step: "0138_tree_updates.sql", field: "function_definition" as const, functions: Object.freeze([]),
    relations: Object.freeze(["identity.path_update"]), columns: Object.freeze(["not_checked"]),
    constraints: Object.freeze(["path_update_not_checked_check", "path_update_outcome_shape"]) }),
  Object.freeze({ step: "0147_public_tree.sql", field: "function_definition" as const, functions: Object.freeze([]),
    relations: Object.freeze(["identity.public_report"]), columns: Object.freeze(["answer_not_checked"]),
    constraints: Object.freeze(["public_report_answer_not_checked_check"]) }),
  Object.freeze({ step: "0197_private_dig_rewrite_attempts.sql", field: "function_definition" as const, functions: Object.freeze([ENTRY]), ...REWRITE }),
  Object.freeze({ step: "0250_one_check_with_a_proposed_version.sql", field: "function_definition" as const, functions: Object.freeze([VERDICT]) }),
  Object.freeze({ step: "0255_nothing_typed_at_start.sql", field: "function_definition" as const, functions: Object.freeze([VERDICT]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0260_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions, each whole, the four columns and the seven CHECKs: a changed body, owner, grant, column or rule moves the digest. */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const functions = (await client.query(`
    SELECT signature,pg_get_userbyid(p.proowner) owner,p.prosecdef definer,p.proconfig config,p.provolatile volatility,
      encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') definition,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC')||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) g) acl
    FROM unnest($1::text[]) signature JOIN pg_proc p ON p.oid=to_regprocedure(signature) ORDER BY signature`, [FUNCTIONS])).rows;
  if (functions.length !== FUNCTIONS.length) return fail("POSTCONDITION_OBJECTS");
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
  return sha(JSON.stringify({ functions, columns, constraints }));
}

export async function loadForward0260(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
