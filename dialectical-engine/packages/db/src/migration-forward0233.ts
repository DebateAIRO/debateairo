import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0233, the refusal record (expand; migrations/lineage/README.md "The refusal record (0233)"): one nullable column on
 * ledger.raw_artifact, `refusal_issues text[]`, with its CHECK added NOT VALID on the new column only (at most eight entries, each
 * `code` or `code@path`, codes and the answer form's names only). No row is rewritten or filled; the release before never names
 * the column. It keeps 0130's verifier and amends no earlier step: 0120's postcondition digests its own six columns and CHECKs by
 * name, and 0130's the table's row security, neither of which this step touches.
 */
const NAME = "0233_refusal_record.sql";
const VERSION = "refusal-record-forward0233-v1";
const MANIFEST_PATH = "lineage/refusal-record-forward0233.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0232_public_listing.sql";
const COLUMNS: readonly string[] = ["refusal_issues"];
const CONSTRAINTS: readonly string[] = ["raw_artifact_refusal_issues_shaped"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0233_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/**
 * The column (type, nullability, default, column ACL) and its CHECK by name and definition (which says NOT VALID while it is), as
 * 0120 and 0169 digest their own: a changed type, a default, a column grant or a changed or validated CHECK moves the digest.
 */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const columns = (await client.query(`
    SELECT a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull not_null,pg_get_expr(d.adbin,d.adrelid) default_value,
      a.attacl::text acl
    FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE a.attrelid='ledger.raw_artifact'::regclass AND a.attname=ANY($1::text[]) AND NOT a.attisdropped ORDER BY a.attname`, [COLUMNS])).rows;
  if (columns.length !== COLUMNS.length) return fail("POSTCONDITION_OBJECTS");
  const constraints = (await client.query(`
    SELECT k.conname,pg_get_constraintdef(k.oid) definition FROM pg_constraint k
    WHERE k.conrelid='ledger.raw_artifact'::regclass AND k.conname=ANY($1::text[]) ORDER BY k.conname`, [CONSTRAINTS])).rows;
  if (constraints.length !== CONSTRAINTS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ columns, constraints }));
}

export async function loadForward0233(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
