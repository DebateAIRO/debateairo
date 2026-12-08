import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { PoolClient } from "pg";
import type { ForwardStepAnchor, ForwardStepPlan } from "./migration-forward-chain.js";

/**
 * 0238, cache writes (expand; migrations/lineage/README.md "Cache writes (0238)"): two nullable columns on ledger.raw_artifact,
 * `cache_write_tokens` and `cache_write_1h_tokens` (what the vendor reported written to its prompt cache by a call, and the one-hour
 * part of it), each with its CHECK added NOT VALID on the new columns only; and 0236's read of one debate's calls and its door
 * under new names, each call with `cache_write_tokens` too. No row is rewritten or filled; the release before never names the
 * columns and keeps calling 0236's two functions, which this step leaves exactly as they are. It keeps 0130's verifier and amends
 * no earlier step: 0120's postcondition digests its own six columns and CHECKs by name, 0130's the table's row security, and
 * 0236's its own two functions, none of which this step touches.
 */
const NAME = "0238_cache_write_tokens.sql";
const VERSION = "cache-write-tokens-forward0238-v1";
const MANIFEST_PATH = "lineage/cache-write-tokens-forward0238.json";
const VERIFIER_PATH = "lineage/verify-effective-capabilities-130.sql";
const PREVIOUS = "0236_debate_ai_calls.sql";
const COLUMNS: readonly string[] = ["cache_write_1h_tokens", "cache_write_tokens"];
const CONSTRAINTS: readonly string[] = ["raw_artifact_cache_write_1h_tokens_within_total", "raw_artifact_cache_write_tokens_non_negative"];
const FUNCTIONS: readonly string[] = [
  "ledger.read_debate_ai_calls_v2(uuid,bigint,boolean,boolean)",
  "staff.read_debate_ai_calls_v2(jsonb,text,uuid,bigint,boolean,boolean)"
];
const AMENDS: readonly never[] = [];
const fail = (detail: string): never => { throw Error(`MIGRATION_FORWARD0238_${detail}`); };
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const exactKeys = (value: unknown, keys: readonly string[]): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
const digest = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f]{64}$/u.test(value);

/**
 * The two columns (type, nullability, default, column ACL) and their CHECKs by name and definition (which says NOT VALID while it
 * is), as 0233 digests its own; and the two functions, each whole (owner, definer, settings, volatility, body and ACL), as 0236
 * digests its own. A changed type, a default, a column grant, a changed or validated CHECK, or a changed body, owner, setting or
 * grant moves the digest.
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
  const functions = (await client.query(`
    SELECT signature,pg_get_userbyid(p.proowner) owner,p.prosecdef definer,p.proconfig config,p.provolatile volatility,
      encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') definition,
      (SELECT jsonb_agg(g.item ORDER BY g.item) FROM (SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC')||':'||a.privilege_type||':'||a.is_grantable::text item FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a) g) acl
    FROM unnest($1::text[]) signature JOIN pg_proc p ON p.oid=to_regprocedure(signature) ORDER BY signature`, [FUNCTIONS])).rows;
  if (functions.length !== FUNCTIONS.length) return fail("POSTCONDITION_OBJECTS");
  return sha(JSON.stringify({ columns, constraints, functions }));
}

export async function loadForward0238(anchor: ForwardStepAnchor): Promise<ForwardStepPlan> {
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
