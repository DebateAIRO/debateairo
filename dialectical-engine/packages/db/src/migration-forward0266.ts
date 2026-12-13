import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan, PostconditionAmendment } from "./migration-forward-chain.js";

/**
 * 0266, a private copy's material out of date by the page's review revision (drained; migrations/lineage/README.md "A private copy's
 * material by review revision (0266)"): each material, material sealed again and check keeps the page's text revision read before the page
 * text it was built from, and a dig's material is out of date when the page's is greater (0265's dig_material_reviewed restated; a row with
 * no revision is judged by its moment); a first material is kept with its revision (held_copy.record_material with one more argument, and
 * the revision reader held_copy.read_own_text_revision; 0256's five-argument door is taken from the billing role); 0265's record_fresh_material
 * and confirm_material keep the revision; 0265's close_dig picks a round's failed steps by when their rows were written. Its own postcondition
 * pins the three columns and their CHECKs and every function it creates or restates (owner, definer, settings, volatility, body and ACL);
 * 0256's and 0265's digests change, so both are declared as amended. It keeps 0130's verifier and carries no verifier of its own.
 */
const NAME = "0266_private_copy_review_revision.sql";
const VERSION = "private-copy-review-revision-forward0266-v1";
const MANIFEST_PATH = "lineage/private-copy-review-revision-forward0266.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0265_private_copy_closed_pages.sql";
const RECORD_MATERIAL_0256 = "held_copy.record_material(uuid,uuid,uuid,jsonb,bytea)";
const DIG_MATERIAL_REVIEWED = "held_copy.dig_material_reviewed(uuid)";
const RECORD_FRESH_MATERIAL = "held_copy.record_fresh_material(uuid,uuid,uuid,jsonb,bytea,integer)";
const CONFIRM_MATERIAL = "held_copy.confirm_material(uuid,uuid,uuid,integer)";
const CLOSE_DIG = "held_copy.close_dig(uuid)";
/** The functions the step creates or restates (and 0256's record_material, whose grant it takes back), each digested whole (owner, definer, settings, volatility, body and ACL). */
const FUNCTIONS: readonly string[] = [
  RECORD_MATERIAL_0256, DIG_MATERIAL_REVIEWED, RECORD_FRESH_MATERIAL, CONFIRM_MATERIAL, CLOSE_DIG,
  "held_copy.read_own_text_revision(uuid,uuid)",
  "held_copy.record_material(uuid,uuid,uuid,jsonb,bytea,integer)"
];
/** The revision's column on 0256's and 0265's tables, and its CHECK on each. */
const COLUMNS: readonly (readonly [string, string])[] = [["held_copy.fresh_material", "read_at_revision"], ["held_copy.material", "read_at_revision"],
  ["held_copy.material_check", "read_at_revision"]];
const CONSTRAINTS: readonly (readonly [string, string])[] = [["held_copy.fresh_material", "fresh_material_read_at_revision_check"],
  ["held_copy.material", "material_read_at_revision_check"], ["held_copy.material_check", "material_check_read_at_revision_check"]];
/** The earlier steps whose digests this step changes. The manifest carries the same list. */
const AMENDS: readonly PostconditionAmendment[] = Object.freeze([
  Object.freeze({ step: "0256_private_copy.sql", field: "function_definition" as const, functions: Object.freeze([]),
    relations: Object.freeze(["held_copy.material"]), columns: Object.freeze(["read_at_revision"]),
    constraints: Object.freeze(["material_read_at_revision_check"]),
    revokes: Object.freeze([`EXECUTE ON FUNCTION ${RECORD_MATERIAL_0256} FROM debateai_billing_runtime`]) }),
  Object.freeze({ step: "0265_private_copy_closed_pages.sql", field: "function_definition" as const,
    functions: Object.freeze([DIG_MATERIAL_REVIEWED, RECORD_FRESH_MATERIAL, CONFIRM_MATERIAL, CLOSE_DIG]),
    relations: Object.freeze(["held_copy.fresh_material", "held_copy.material_check"]), columns: Object.freeze(["read_at_revision"]),
    constraints: Object.freeze(["fresh_material_read_at_revision_check", "material_check_read_at_revision_check"]) })
]);
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0266_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The functions, the columns and the CHECKs, each whole: a changed body, owner, grant, column or constraint moves the digest. */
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

export async function loadForward0266(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
