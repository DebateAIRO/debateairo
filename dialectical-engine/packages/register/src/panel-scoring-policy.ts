import type { Pool } from "pg";
import { z } from "zod";
import { canonicalRegisterJson, type CanonicalRegisterJson } from "./register-publication.js";

/**
 * How the panel scores the arguments: ONE optional row in its own family, like answerRoleRotationPolicy. It is NOT a
 * register.required_row and not in the development rows, so every sealed version without it keeps parsing and reads
 * PER_ARGUMENT: today's panel, where each other model scores each argument in its own call.
 *  - PER_ARGUMENT: today's panel, byte for byte.
 *  - PER_PATH: one call per scoring model per path, scoring every argument of the path that model scores, each on its own
 *    (packages/judgement panel-path-prompts.ts); an argument the grouped reply does not score usably falls back to today's call.
 * A row that does not parse is loud (the runner's boot refuses). A new value is a new register version, never an edit.
 */
export const PANEL_SCORING_POLICY_ROW_KEY = "panelScoringPolicy" as const;
export const PANEL_SCORING_MODES = Object.freeze(["PER_ARGUMENT", "PER_PATH"] as const);
export type PanelScoringMode = typeof PANEL_SCORING_MODES[number];

const schema = z.object({
  kind: z.literal("PANEL_SCORING_POLICY"),
  mode: z.enum(PANEL_SCORING_MODES)
}).strict();

/** The row's member names, for the settings classification's completeness check. */
export const PANEL_SCORING_POLICY_MEMBERS: readonly string[] = Object.freeze(Object.keys(schema.shape));

export type PanelScoringPolicyState =
  | Readonly<{ state: "ABSENT"; mode: "PER_ARGUMENT" }>
  | Readonly<{ state: "SET"; mode: PanelScoringMode }>;

const invalid = (): never => { throw new TypeError("PANEL_SCORING_POLICY_INVALID"); };

export function panelScoringPolicyFromValue(value: unknown): PanelScoringPolicyState {
  const parsed = schema.safeParse(value);
  if (!parsed.success) return invalid();
  return Object.freeze({ state: "SET", mode: parsed.data.mode });
}

export async function readPanelScoringPolicy(pool: Pick<Pool, "query">, registerVersion: number): Promise<PanelScoringPolicyState> {
  const result = await pool.query<{ value_json: unknown }>(
    `SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2`,
    [registerVersion, PANEL_SCORING_POLICY_ROW_KEY]
  );
  const row = result.rows[0];
  return row === undefined ? Object.freeze({ state: "ABSENT", mode: "PER_ARGUMENT" }) : panelScoringPolicyFromValue(row.value_json);
}

/** The row a publisher seals. */
export function panelScoringPolicyRow(mode: PanelScoringMode, sourceRef: string): Readonly<{
  rowKey: typeof PANEL_SCORING_POLICY_ROW_KEY; valueJsonText: CanonicalRegisterJson; sourceRef: string;
}> {
  if (!(PANEL_SCORING_MODES as readonly string[]).includes(mode) || typeof sourceRef !== "string" || sourceRef.trim() === "") return invalid();
  const valueAst = Object.freeze({ kind: "PANEL_SCORING_POLICY", mode });
  return Object.freeze({ rowKey: PANEL_SCORING_POLICY_ROW_KEY, valueJsonText: canonicalRegisterJson(valueAst), sourceRef });
}
