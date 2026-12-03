import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0205, the publication check's record holds a refusal for personal details (expand; migrations/lineage/README.md "The publication
 * check's record holds a refusal for personal details (0205)"): six CHECKs of 0081's serve.publication_check_record (four of 0081,
 * two of 0082), each dropped and added again wider under its own name, NOT VALID, so the record takes the personal-details rule (code 3), the ground
 * PERSONAL_DATA (on a BLOCK or an UNSURE) and the detector's refusal, which names no judge and counts no call. No table, column, function or grant is added.
 * It keeps 0130's verifier and amends no earlier step.
 */
const NAME = "0205_publication_check_personal_data.sql";
const VERSION = "publication-check-personal-data-forward0205-v1";
const MANIFEST_PATH = "lineage/publication-check-personal-data-forward0205.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0204_own_list_totals.sql";
const CONSTRAINTS: readonly string[] = ["publication_check_record_count_outcome_check", "publication_check_record_distinct_check", "publication_check_record_ground_check",
  "publication_check_record_model_check", "publication_check_record_provider_check", "publication_check_record_rules_check"];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0205_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/** The six CHECKs: their definitions and whether each is validated. */
async function postconditionEvidence(client: PoolClient): Promise<string> {
  const constraints = (await client.query(`
    SELECT c.conname AS name, c.contype AS kind, c.convalidated AS validated, pg_get_constraintdef(c.oid) AS definition
    FROM pg_constraint c WHERE c.conrelid='serve.publication_check_record'::regclass AND c.conname=ANY($1::text[]) ORDER BY c.conname`, [CONSTRAINTS])).rows;
  if (constraints.length !== CONSTRAINTS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ constraints }));
}

export async function loadForward0205(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
