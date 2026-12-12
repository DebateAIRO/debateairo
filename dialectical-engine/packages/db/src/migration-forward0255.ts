import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0255, nothing typed at Start (drained; migrations/lineage/README.md "Nothing typed at Start (0255)"): the API's decision at Start that the
 * person typed nothing in a dig on a public debate, kept by the database as one yes/no on 0135's identity.dig_pick_set (written once with the
 * set by a new four-argument public picks writer, never changed), the runner's read of it, and 0250's record_verdict and
 * record_page_unchecked restated so that NOTHING_NEW needs the fact and a text above such a dig is copied unchecked only while the dig has no
 * web row. Its own postcondition pins the column, the set's guard trigger and its four functions (owner, definer, settings, volatility, body and
 * ACL); 0135's and 0250's digests change and are declared as amendments. It keeps 0130's verifier and carries no verifier of its own.
 */
const NAME = "0255_nothing_typed_at_start.sql";
const VERSION = "nothing-typed-at-start-forward0255-v1";
const MANIFEST_PATH = "lineage/nothing-typed-at-start-forward0255.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0254_failure_says_what_and_where.sql";
/** The writer and the reader it creates, and the two of 0250's it restates, each digested whole. */
const FUNCTIONS: readonly string[] = [
  "identity.record_public_dig_picks(uuid,uuid,jsonb,boolean)",
  "dig_check.read_nothing_typed(uuid)",
  "dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)",
  "dig_check.record_page_unchecked(uuid,uuid,text)"
];
const SET = "identity.dig_pick_set";
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0135_dig_picks.sql", relations: Object.freeze([SET]), columns: Object.freeze(["nothing_typed"]), field: "column_added" as const }),
  Object.freeze({ step: "0250_one_check_with_a_proposed_version.sql", field: "function_definition" as const,
    functions: Object.freeze(["dig_check.record_verdict(uuid,smallint,text,text,uuid,uuid,text[],jsonb,bytea,boolean,bigint)",
      "dig_check.record_page_unchecked(uuid,uuid,text)"]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0255_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The column (type, required, default, ACL), the set's guard trigger and the four functions whole: a changed body, owner or grant moves the digest. */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const column = (await client.query(`
    SELECT a.attname,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,a.attacl::text acl,pg_get_expr(d.adbin,d.adrelid) fallback,
      col_description(a.attrelid,a.attnum) comment
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid=to_regclass($1) AND a.attname='nothing_typed' AND NOT a.attisdropped`, [SET])).rows;
  if (column.length !== 1) return fail("POSTCONDITION_OBJECTS");
  const guard = (await client.query(`
    SELECT t.tgname,t.tgenabled::text enabled,pg_get_triggerdef(t.oid) definition FROM pg_trigger t
    WHERE t.tgrelid=to_regclass($1) AND t.tgname='guard_dig_pick_record' AND NOT t.tgisinternal`, [SET])).rows;
  if (guard.length !== 1) return fail("POSTCONDITION_OBJECTS");
  const functions = (await client.query(`
    SELECT signature,pg_get_userbyid(p.proowner) owner,p.prosecdef definer,p.proconfig config,p.provolatile volatility,
      encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') definition,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC')||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) g) acl
    FROM unnest($1::text[]) signature JOIN pg_proc p ON p.oid=to_regprocedure(signature) ORDER BY signature`, [FUNCTIONS])).rows;
  if (functions.length !== FUNCTIONS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ column, guard, functions }));
}

export async function loadForward0255(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
