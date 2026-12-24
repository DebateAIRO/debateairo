import type { Pool } from "pg";
import type { BeforeStartRule } from "@debateai/budget";

/**
 * What the release before did with the calls before Start, for the tests of its database functions and of the two releases side by side: it
 * linked a try with 0165's function alone, and it read every call by the rule before (0144's, 0158's and 0168's readers).
 */
export async function linkPreStartTry(pool: Pick<Pool, "query">, input: Readonly<{ ownerRef: string; tryRef: string; runId: string }>): Promise<number> {
  const result = await pool.query<{ given: number | string }>("SELECT identity.link_pre_start_try($1::uuid,$2::text,$3::uuid) AS given",
    [input.ownerRef, input.tryRef, input.runId]);
  return Number(result.rows[0]?.given ?? 0);
}

/** A rule whose first call is far in the future: every call and every debate is read as the release before read it. */
export const AS_THE_RELEASE_BEFORE: BeforeStartRule = Object.freeze({ kind: "CALLS_FROM", at: "9999-01-01T00:00:00.000Z" });
