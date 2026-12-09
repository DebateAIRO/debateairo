import type { Pool } from "pg";
import type { StaffContext } from "@debateai/kernel";
import { guardedAuthorityQuery } from "./staff-access.js";
import type { StaffAlertIntent } from "./staff-access.js";

/**
 * The key touch unlocks the team tools (migration 0245), the database's part. A team member's fresh key touch writes a note
 * (staff.request_tools_unlock); root's request service on the server takes it once and starts the hour of unlocked team tools;
 * once that hour has started, the API's system login writes the note's audit row and its independent alert
 * (staff.record_tools_unlock_alert). The database decides who may write a note and whether root may take it; the socket that
 * wakes root carries no authority.
 */
export type ToolsUnlockRequestOutcome = "REQUESTED" | "PENDING" | "STARTING";
/** What the page shows, read at one instant of the database's clock. */
export type ToolsUnlockStanding = Readonly<{
  /** A note waits for root (asked at most 2 minutes ago, not taken). */
  pending: boolean;
  /** Root took a note at most 5 minutes ago: its hour is starting. */
  startedAt: Date | null;
  /** The end of the hour root took the newest note for, while that is still ahead. */
  until: Date | null;
  usedToday: number;
  dayLimit: number;
  now: Date;
}>;
export type ToolsUnlockUnalerted = Readonly<{ requestId: string; operationId: string; staffId: string; userId: string }>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const unavailable = () => new Error("STAFF_UNAVAILABLE");
const instant = (value: unknown): Date | null => {
  if (value === null) return null;
  const date = new Date(typeof value === "string" ? value : Number.NaN);
  if (!Number.isFinite(date.getTime())) throw unavailable();
  return date;
};
const count = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) throw unavailable();
  return value;
};

/** The database's answer in its own words, checked strictly: anything else is a fault, never a guess. */
export function toolsUnlockStandingOf(value: unknown): ToolsUnlockStanding {
  const row = value as Record<string, unknown> | null;
  if (row === null || typeof row !== "object" || typeof row.pending !== "boolean") throw unavailable();
  const now = instant(row.now);
  if (now === null) throw unavailable();
  const dayLimit = count(row.dayLimit);
  if (dayLimit < 1) throw unavailable();
  return Object.freeze({ pending: row.pending, startedAt: instant(row.startedAt ?? null), until: instant(row.until ?? null),
    usedToday: count(row.usedToday), dayLimit, now });
}

/** The member's two doors, on the API's request login inside the member's own request (its billing role holds 0245's grants). */
export class PostgresToolsUnlockRepository {
  constructor(private readonly pool: Pool) {}

  /**
   * A note asking root for the hour. Refusals keep the database's own messages: STAFF_AUTHORITY_INVALID (no current staff session),
   * TOOLS_UNLOCK_TOUCH_STALE (the key was not touched in the last 5 minutes), TOOLS_UNLOCK_DAY_LIMIT.
   */
  async request(context: StaffContext, tokenHash: string): Promise<ToolsUnlockRequestOutcome> {
    // The read's own bound: its own transaction, a statement limit and a deadline. A note's write is one short insert under one
    // lock, so it fits; a note that a deadline cut after its commit only waits its two minutes, and the next ask finds it.
    const value = (await guardedAuthorityQuery<{ value: { outcome?: unknown } | null }>(this.pool, "SELECT staff.request_tools_unlock($1::jsonb,$2) AS value",
      [context, tokenHash])).rows[0]?.value;
    const outcome = value?.outcome;
    if (outcome !== "REQUESTED" && outcome !== "PENDING" && outcome !== "STARTING") throw unavailable();
    return outcome;
  }

  async read(context: StaffContext, tokenHash: string): Promise<ToolsUnlockStanding> {
    return toolsUnlockStandingOf((await guardedAuthorityQuery<{ value: unknown }>(this.pool, "SELECT staff.read_tools_unlock($1::jsonb,$2) AS value",
      [context, tokenHash])).rows[0]?.value ?? null);
  }
}

/** The audit row's two, on the API's system login outside any request (the cross-account marker holds 0245's grants). */
export class PostgresToolsUnlockAlertRepository {
  constructor(private readonly pool: Pool) {}

  /** The notes root took in the last 24 hours whose audit row is not written yet, newest first. */
  async readUnalerted(limit: number): Promise<readonly ToolsUnlockUnalerted[]> {
    const value = (await this.pool.query<{ value: unknown }>("SELECT staff.read_tools_unlock_unalerted($1) AS value", [limit])).rows[0]?.value;
    if (!Array.isArray(value)) throw unavailable();
    return Object.freeze(value.map((entry: unknown) => {
      const row = entry as Record<string, unknown> | null;
      if (row === null || typeof row !== "object") throw unavailable();
      const ids = [row.requestId, row.operationId, row.staffId, row.userId];
      if (!ids.every((id) => typeof id === "string" && UUID.test(id))) throw unavailable();
      return Object.freeze({ requestId: row.requestId as string, operationId: row.operationId as string, staffId: row.staffId as string, userId: row.userId as string });
    }));
  }

  /** The note's audit row and its alert, once. The database refuses it while the team tools are locked (0088's guards). */
  async recordAlert(requestId: string, alert: StaffAlertIntent): Promise<"RECORDED" | "ALREADY"> {
    const value = (await this.pool.query<{ value: { outcome?: unknown } | null }>("SELECT staff.record_tools_unlock_alert($1::uuid,$2::jsonb) AS value",
      [requestId, alert])).rows[0]?.value;
    if (value?.outcome !== "RECORDED" && value?.outcome !== "ALREADY") throw unavailable();
    return value.outcome;
  }
}
