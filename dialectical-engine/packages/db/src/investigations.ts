import type { Pool, PoolClient } from "pg";
// 0136 (W5-1): the final report over an investigation, re-exported here (the package index's bytes are pinned by the
// migration audit, NATIVE_MIGRATE_MODULE_SHA256).
export * from "./investigation-reports.js";

/**
 * Investigations and the one reserve (migration 0133; Perplexity plan 2026-10-30, task W1-3; owner answers Q2, Q4, Q5):
 * a debate and its digs as one budget unit, its closings by report version (a reopening keeps the earlier ones), the
 * server-side dig parent (joining writes 0131's dig link too), the person's ONE reserve, and the page texts' wipe on
 * closing and 30 days after the last activity. 0133's definers only; no table is read directly.
 *
 * Pools: `PostgresInvestigationRepository` on the API's own pool (debateai_billing_runtime), which also reaches the runtime role's readers by
 * membership; `PostgresInvestigationRunnerRepository` on the runner's or the scheduler's pool (debateai_runtime; `wipeInactivePageText`, the sweep's
 * wipe, needs the cross-account marker (debateai_rls_all_accounts), which the runner, the scheduler and the API's system pool outside a request hold
 * and the API's request login does not, since 0171).
 *
 * What W3-2 and W5-1 must respect:
 * - A closing is `close` (the investigation, the version; since R22 decision 7 no wipe of every text).
 * - `wipeInactivePageText` is the scheduler's sweep (owner Q4: 30 days after the investigation's last activity, even
 *   while it is open). Call `touch` when the person acts on an investigation, so its texts stay while it is in use.
 * - The security review (0171, F5): 0133's reserve writer and reader, its read of one investigation by its owner, its
 *   first join, its first closing and its mark of a closing's report had no caller (0136's report writer marks the closing
 *   as its owner) and are no role's any more, so nothing here offers them. The reserve's table stays (the data export
 *   still reads its events), and the runner reads an investigation through `ofRun`.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

export type JoinOutcome = "JOINED" | "ALREADY" | "NOT_OWNED" | "CLOSED" | "CONFLICT" | "TOO_DEEP";

export type InvestigationRead = Readonly<{
  investigation_id: string; root_run_id: string; state: "open" | "closed"; opened_at: string; last_activity_at: string;
  closed_at: string | null; report_version: number;
  members: readonly Readonly<{ run_id: string; parent_run_id: string | null; places: string[];
    mode: "quick" | "thorough" | null; joined_at: string }>[];
  closings: readonly Readonly<{ report_version: number; closed_at: string; reopened_at: string | null;
    report_ref: string | null; report_written_at: string | null }>[];
}>;

/** Times a statement cut by the database in a crossing is asked again: a Delete waits two seconds at most, so far fewer are needed. */
const CROSSINGS_AT_MOST = 10;

/**
 * Asks again what the database cut because it and another transaction waited for each other: nothing of the cut statement stands. It happens
 * with a Delete, which holds the account's row while it waits for the debate, when a statement holds the debate and needs that row.
 */
async function askedAgainWhenCrossed<T>(ask: () => Promise<T>, beforeTheNext: () => Promise<unknown> = async () => undefined): Promise<T> {
  for (let time = 1; ; time += 1) {
    try {
      return await ask();
    } catch (error) {
      if ((error as { code?: unknown }).code !== "40P01" || time >= CROSSINGS_AT_MOST) throw error;
      await beforeTheNext();
    }
  }
}

export class PostgresInvestigationRepository {
  constructor(private readonly pool: Executor) {}

  /** The investigation the debate is in, opening one with it as the root; null when it is not this account's. */
  async open(ownerRef: string, runId: string): Promise<string | null> {
    return (await askedAgainWhenCrossed(() => this.pool.query<{ id: string | null }>("SELECT identity.open_investigation($1,$2) AS id", [ownerRef, runId])))
      .rows[0]?.id ?? null;
  }

  /**
   * The server-side dig parent: the dig joins its parent's investigation and its dig link is written with it. Since 0134
   * through identity.join_investigation_nested (0133's join plus the dig level): TOO_DEEP when the parent is at level 10
   * (nothing written); `digLevel` is the dig's level on JOINED and ALREADY. 0133's identity.join_investigation is no
   * longer called.
   */
  async join(input: Readonly<{ ownerRef: string; parentRunId: string; childRunId: string; places: readonly string[];
    mode: "quick" | "thorough" }>): Promise<Readonly<{
      outcome: JoinOutcome; investigationId: string | null; digLevel: number | null }>> {
    const row = (await this.pool.query<{ outcome: JoinOutcome; investigation_id: string | null; dig_level: number | null }>(
      "SELECT outcome,investigation_id,dig_level FROM identity.join_investigation_nested($1,$2,$3,$4::text[],$5)",
      [input.ownerRef, input.parentRunId, input.childRunId, [...input.places], input.mode])).rows[0]!;
    return Object.freeze({ outcome: row.outcome, investigationId: row.investigation_id, digLevel: row.dig_level });
  }

  async touch(ownerRef: string, runId: string): Promise<Date | null> {
    return (await this.pool.query<{ at: Date | null }>("SELECT identity.touch_investigation($1,$2) AS at", [ownerRef, runId]))
      .rows[0]?.at ?? null;
  }

  /** "Write my report": closes, numbers the next report version and wipes the investigation's page texts. */
  /** R22 decision 7: 0139's closing, without 0133's wipe of every text ("other pages" keep their 30 days); `wipedTexts` is always 0. */
  async close(ownerRef: string, investigationId: string): Promise<Readonly<{
    outcome: "CLOSED" | "ALREADY_CLOSED" | "NOT_OWNED"; reportVersion: number | null; wipedTexts: number }>> {
    const row = (await askedAgainWhenCrossed(() => this.pool.query<{ outcome: "CLOSED" | "ALREADY_CLOSED" | "NOT_OWNED"; report_version: number | null; wiped_texts: number }>(
      "SELECT outcome,report_version,wiped_texts FROM identity.close_investigation_keeping_texts($1,$2)", [ownerRef, investigationId]))).rows[0]!;
    return Object.freeze({ outcome: row.outcome, reportVersion: row.report_version, wipedTexts: row.wiped_texts });
  }

  async reopen(ownerRef: string, investigationId: string): Promise<"REOPENED" | "ALREADY_OPEN" | "NOT_OWNED"> {
    return (await this.pool.query<{ outcome: "REOPENED" | "ALREADY_OPEN" | "NOT_OWNED" }>(
      "SELECT identity.reopen_investigation($1,$2) AS outcome", [ownerRef, investigationId])).rows[0]!.outcome;
  }
}

/** A dig's own debate is being deleted, was deleted, or is no longer this account's: the dig is not made. */
export class DigParentGoneError extends Error {
  constructor() {
    super("DIG_PARENT_GONE");
    this.name = "DigParentGoneError";
  }
}

/**
 * The transaction of `client`, where a statement cut in a crossing is asked again with every lock taken before it still held: the run of a dig
 * is written by the time it is joined, so its place under the debate must not be the one given up.
 */
function askedAgainAfterACrossing(client: PoolClient): Executor {
  const query = async (text: string, values?: unknown[]): Promise<unknown> => {
    await client.query("SAVEPOINT before_a_crossing");
    return askedAgainWhenCrossed(() => client.query(text, values), () => client.query("ROLLBACK TO SAVEPOINT before_a_crossing"));
  };
  return { query: query as PoolClient["query"] };
}

/** The run of a dig is written and its debate took no such dig (`outcome`). */
class DigNotJoinedError extends Error {
  constructor(outcome: JoinOutcome) {
    super(`DIG_JOIN_${outcome}`);
    this.name = "DigNotJoinedError";
  }
}

/** Longest the second try for a dig's place waits for a lock: the broken connection may hold the debate until the database has noticed. */
const SECOND_TRY_LOCK_MS = 5_000;

/**
 * `act` in a transaction on a connection of its own. A connection that breaks while nothing is asked on it (`act` may work elsewhere
 * meanwhile) is an event that ends the whole process unless somebody listens: here it is what the next statement fails with.
 */
async function onItsOwnConnection<T>(pool: Pool, act: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  const breaks = (error: Error): void => { broken ??= error; };
  client.on("error", breaks);
  try {
    await client.query("BEGIN");
    const result = await act(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch((failure: unknown) => { broken ??= failure instanceof Error ? failure : new Error("ROLLBACK_FAILED"); });
    throw error;
  } finally {
    client.removeListener("error", breaks);
    client.release(broken);
  }
}

/**
 * MAKES A DIG OF A PERSON'S OWN DEBATE WHILE NO DELETE OF THAT DEBATE CAN BEGIN. A Delete takes each debate's page-memory lock before it looks
 * for the debate's digs, so this takes the same lock, on the dug debate and on every debate above it, asks whether one of them is being
 * deleted, and holds it until the dig is made and joined. So either the Delete finds the dig and takes it too, or the dig finds the Delete and
 * nothing of it is written (`DigParentGoneError`). `make` commits the dig's run on its own connection; `join` gives it its place through the
 * repository it is given, which runs on this transaction. The locks are taken in one order, as the join does.
 *
 * A dig with no place belongs to nothing and could not be deleted. So when the run is written and this connection breaks, its place is asked
 * for once more on a new one. A Delete may have begun in between: it then finds the dig at its next look. Only when that Delete is already over
 * is there no debate left to take the dig, and the start is told as failed.
 */
export async function makeDigOfHeldDebate(pool: Pool, of: Readonly<{ ownerRef: string; parentRunId: string }>, make: () => Promise<string>,
  join: (investigations: PostgresInvestigationRepository, runId: string) => Promise<JoinOutcome>): Promise<string> {
  let made: string | undefined;
  const joined = async (client: PoolClient, runId: string): Promise<string> => {
    const outcome = await join(new PostgresInvestigationRepository(askedAgainAfterACrossing(client)), runId);
    if (outcome !== "JOINED" && outcome !== "ALREADY") throw new DigNotJoinedError(outcome);
    return runId;
  };
  try {
    return await onItsOwnConnection(pool, async (client) => {
      const members = (await client.query<{ members: readonly Readonly<{ run_id: string; parent_run_id: string | null }>[] | null }>(
        "SELECT identity.read_investigation_of_run($1)->'members' AS members", [of.parentRunId])).rows[0]?.members ?? [];
      const above = new Map(members.map((member) => [member.run_id, member.parent_run_id]));
      const held = new Set<string>();
      for (let at: string | null | undefined = of.parentRunId; at !== null && at !== undefined && !held.has(at); at = above.get(at)) held.add(at);
      for (const runId of [...held].sort()) {
        await client.query("SELECT pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('identity:page-memory:' || $1, 0))", [runId]);
      }
      const stands = (await client.query<{ stands: boolean }>(
        `SELECT identity.read_dig_level($1,$2) IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM pg_catalog.unnest($3::uuid[]) AS one(run_id) WHERE debate_deletion.is_leaving(one.run_id)) AS stands`,
        [of.ownerRef, of.parentRunId, [...held]])).rows[0]?.stands === true;
      if (!stands) throw new DigParentGoneError();
      made = await make();
      return joined(client, made);
    });
  } catch (error) {
    const runId = made;
    if (runId === undefined || error instanceof DigNotJoinedError) throw error;
    return onItsOwnConnection(pool, async (client) => {
      await client.query("SELECT pg_catalog.set_config('lock_timeout',$1,true)", [`${String(SECOND_TRY_LOCK_MS)}ms`]);
      return joined(client, runId);
    }).catch(() => { throw error; });
  }
}

export class PostgresInvestigationRunnerRepository {
  constructor(private readonly pool: Executor) {}

  async ofRun(runId: string): Promise<InvestigationRead | null> {
    return (await this.pool.query<{ investigation: InvestigationRead | null }>(
      "SELECT identity.read_investigation_of_run($1) AS investigation", [runId])).rows[0]?.investigation ?? null;
  }

  /**
   * The scheduler's sweep: at most `limit` texts whose investigation was idle more than 30 days, never of a debate that still
   * has open work or an investigation with a debate that has (0143: a paused debate needs them when it continues).
   */
  async wipeInactivePageText(limit = 500): Promise<number> {
    return (await this.pool.query<{ wiped: number }>("SELECT identity.wipe_inactive_web_page_text_of_idle_debates($1) AS wiped", [limit])).rows[0]!.wiped;
  }
}
