import type { Pool } from "pg";
import { z } from "zod";
import { canonicalDecimal, canonicalRegisterJson, type CanonicalRegisterJson } from "./register-publication.js";

/**
 * How long the clarifying call before a debate may run (stage 1 repairs, 2026-12-24; the owner's rulings of 23 December): ONE optional row in its
 * own family. Absent from the register means the start value below, so an upload needs no step for it. A row that does not parse refuses the API's
 * start. Never edited: a new value is a new register version. Read by the API alone, once at its start, from the site version.
 */
export const ASK_CLARIFY_POLICY_ROW_KEY = "askClarifyPolicy" as const;

/** The bounds of `call_limit_ms`: below the first, an ordinary answer would be cut; the page's own wait is reckoned from the second. */
export const ASK_CLARIFY_CALL_LIMIT_MIN_MS = 10_000;
export const ASK_CLARIFY_CALL_LIMIT_MAX_MS = 180_000;

export type AskClarifyPolicy = Readonly<{
  kind: "ASK_CLARIFY_POLICY";
  version: 1;
  /** The whole step's time, its one re-ask included, in milliseconds. */
  call_limit_ms: number;
}>;

const schema = z.object({
  kind: z.literal("ASK_CLARIFY_POLICY"),
  version: z.literal(1),
  call_limit_ms: z.number().int().min(ASK_CLARIFY_CALL_LIMIT_MIN_MS).max(ASK_CLARIFY_CALL_LIMIT_MAX_MS)
}).strict();

const invalid = (path: string): never => { throw new TypeError(`ASK_CLARIFY_POLICY_INVALID:${path}`); };

/** Strict: any defect throws `ASK_CLARIFY_POLICY_INVALID:<path>` (`$` for the root, `$.call_limit_ms` for the member). */
export function parseAskClarifyPolicy(value: unknown): AskClarifyPolicy {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return invalid(["$", ...(issue?.path ?? []), ...(issue?.code === "unrecognized_keys" ? issue.keys.slice(0, 1) : [])].map(String).join("."));
  }
  return Object.freeze(parsed.data);
}

/** ABSENT reads as null (the start value applies); a malformed row throws, so the API's start refuses. */
export async function readAskClarifyPolicy(pool: Pick<Pool, "query">, registerVersion: number): Promise<AskClarifyPolicy | null> {
  const result = await pool.query<{ value_json: unknown }>(
    "SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2",
    [registerVersion, ASK_CLARIFY_POLICY_ROW_KEY]
  );
  const row = result.rows[0];
  return row === undefined ? null : parseAskClarifyPolicy(row.value_json);
}

/** The owner's number (23 December 2026): the AI may take up to two minutes. */
export function askClarifyPolicyStartValues(): AskClarifyPolicy {
  return Object.freeze({ kind: "ASK_CLARIFY_POLICY", version: 1, call_limit_ms: 120_000 });
}

/** The row a publisher seals, re-checked by the parser. */
export function askClarifyPolicyRow(policy: AskClarifyPolicy, sourceRef: string): Readonly<{
  rowKey: typeof ASK_CLARIFY_POLICY_ROW_KEY; valueJsonText: CanonicalRegisterJson; sourceRef: string;
}> {
  if (typeof sourceRef !== "string" || sourceRef.trim() === "") return invalid("sourceRef");
  const checked = parseAskClarifyPolicy(policy);
  return Object.freeze({ rowKey: ASK_CLARIFY_POLICY_ROW_KEY, sourceRef, valueJsonText: canonicalRegisterJson(Object.freeze({
    kind: checked.kind, version: canonicalDecimal(String(checked.version)), call_limit_ms: canonicalDecimal(String(checked.call_limit_ms)) })) });
}
