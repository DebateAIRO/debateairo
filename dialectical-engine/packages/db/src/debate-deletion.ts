import type { Pool, PoolClient } from "pg";
import type { AuthSourceContext } from "./identity.js";
import type { PrivateRunErasureCoordinator } from "./account-erasure.js";

/**
 * A person's Delete, kept as a request the site finishes by itself (migration 0295), through its definers only:
 *  - on the erasure login: the press, one pass over a request, and the list of what is due (`PostgresDebateDeletionRepository`);
 *  - on the runtime login: whether a run is leaving, asked by whoever is about to work on a debate (`runIsLeaving`), and the same
 *    question under the debate's row lock inside the publishing statement (`publishUnlessLeaving`);
 *  - inside the owner's own request: how far a deletion is, which of their debates and kept questions are leaving, and the press and
 *    Undo of a kept question (`PostgresOwnDeletionsRepository`);
 *  - on the system login outside any request: the kept questions whose moment has come, the alarm's count, and the removal of a deletion's
 *    note 30 days after it was finished (`PostgresDeletionPassRepository`).
 * Ids, codes and times only.
 */
type Executor = Pick<Pool, "query"> | Pick<PoolClient, "query">;

export type DebateDeletionPressOutcome =
  | "KEPT" | "LEAVING" | "ERASED" | "PUBLISHED" | "DIG_NOT_DELETABLE" | "DIG_RULE_UNREAD" | "LEGACY" | "BUSY" | "NOT_FOUND";
/** MARKING: some of it is still in use. MARKED: nobody can read any of it. DONE: its keys are gone. WENT_PUBLIC: nothing was deleted. */
export type DebateDeletionState = "MARKING" | "MARKED" | "DONE" | "WENT_PUBLIC";
export type DebateDeletionPass = Readonly<{ state: DebateDeletionState | "HELD" | "GONE"; marked: readonly string[]; code: string | null }>;
export type OwnDebateDeletion = Readonly<{ state: DebateDeletionState; askedAt: string }>;
export type DebateDeletionPress = Readonly<{ runId: string; userId: string; ownerRef: string; sessionId: string; grantTokenHash: string }>;

/** 0295's own word, raised where a request is written, that this debate has one already. */
const askedBefore = (error: unknown): boolean => error instanceof Error && error.message === "DEBATE_DELETION_ASKED_BEFORE"
  && (error as { code?: unknown }).code === "23505";

export class PostgresDebateDeletionRepository {
  constructor(private readonly erasurePool: Executor) {}

  /** `lockMs`: the longest the press waits for each lock before it is kept without it. BUSY: not even its own rows were free, and nothing is kept or used. */
  async press(input: DebateDeletionPress, lockMs: number): Promise<DebateDeletionPressOutcome> {
    try {
      return (await this.erasurePool.query<{ outcome: DebateDeletionPressOutcome }>("SELECT debate_deletion.press($1,$2,$3,$4,$5,$6) AS outcome",
        [input.runId, input.userId, input.ownerRef, input.sessionId, input.grantTokenHash, lockMs])).rows[0]!.outcome;
    } catch (error) {
      // The debate's other press was kept without the locks this one waited for, after this one had looked: its request stands, and this
      // one is undone with its confirmation unused.
      if (askedBefore(error)) return "LEAVING";
      throw error;
    }
  }

  async advance(runId: string): Promise<DebateDeletionPass> {
    return (await this.erasurePool.query<{ pass: DebateDeletionPass }>("SELECT debate_deletion.advance($1) AS pass", [runId])).rows[0]!.pass;
  }

  async due(limit: number): Promise<readonly string[]> {
    return (await this.erasurePool.query<{ run_id: string }>("SELECT due AS run_id FROM debate_deletion.due($1) AS due", [limit])).rows.map((row) => row.run_id);
  }
}

/** Whether this debate or dig is being deleted, or is gone, by its person's own Delete. */
export async function runIsLeaving(executor: Executor, runId: string): Promise<boolean> {
  return (await executor.query<{ leaving: boolean }>("SELECT debate_deletion.is_leaving($1) AS leaving", [runId])).rows[0]?.leaving === true;
}

/**
 * The words a publishing statement is wrapped in: `$1` is the debate. The publish runs only when its person has not asked to delete it,
 * asked under the debate's row lock, which the statement's transaction then holds: a Delete pressed meanwhile waits and finds it public.
 */
export const publishUnlessLeaving = (runParameter: string, publish: string, otherwise: string): string =>
  `CASE WHEN debate_deletion.publish_may_go_on(${runParameter}) THEN ${publish} ELSE ${otherwise} END`;

export class PostgresOwnDeletionsRepository {
  constructor(private readonly pool: Executor) {}

  /** Null: this person never asked for it, or it is not theirs. */
  async read(ownerRef: string, runId: string): Promise<OwnDebateDeletion | null> {
    const found = (await this.pool.query<{ deletion: { state: DebateDeletionState; asked_at: string } | null }>(
      "SELECT debate_deletion.read_own($1,$2) AS deletion", [ownerRef, runId])).rows[0]?.deletion ?? null;
    return found === null ? null : Object.freeze({ state: found.state, askedAt: new Date(found.asked_at).toISOString() });
  }

  async leavingRuns(ownerRef: string): Promise<readonly string[]> {
    return (await this.pool.query<{ runs: string[] }>("SELECT debate_deletion.leaving_of($1) AS runs", [ownerRef])).rows[0]?.runs ?? [];
  }

  async leavingQuestions(ownerRef: string): Promise<readonly string[]> {
    return (await this.pool.query<{ questions: string[] }>("SELECT debate_deletion.leaving_questions($1) AS questions", [ownerRef])).rows[0]?.questions ?? [];
  }

  async askQuestion(ownerRef: string, savedQuestionId: string, afterMs: number): Promise<"ASKED" | "GONE"> {
    return (await this.pool.query<{ outcome: "ASKED" | "GONE" }>("SELECT debate_deletion.ask_question($1,$2,$3) AS outcome", [ownerRef, savedQuestionId, afterMs])).rows[0]!.outcome;
  }

  async keepQuestion(ownerRef: string, savedQuestionId: string): Promise<"KEPT" | "GONE"> {
    return (await this.pool.query<{ outcome: "KEPT" | "GONE" }>("SELECT debate_deletion.keep_question($1,$2) AS outcome", [ownerRef, savedQuestionId])).rows[0]!.outcome;
  }
}

export class PostgresDeletionPassRepository {
  constructor(private readonly pool: Executor) {}

  /** The kept questions whose moment has come, each counted as taken: one that cannot be removed now comes back later. */
  async takeQuestions(limit: number): Promise<readonly Readonly<{ savedQuestionId: string; ownerRef: string }>[]> {
    return (await this.pool.query<{ saved_question_id: string; owner_ref: string }>("SELECT * FROM debate_deletion.take_questions($1)", [limit])).rows
      .map((row) => Object.freeze({ savedQuestionId: row.saved_question_id, ownerRef: row.owner_ref }));
  }

  /** How many deletions are not finished `afterSeconds` after they were asked. */
  async overdue(afterSeconds: number): Promise<number> {
    return (await this.pool.query<{ late: number }>("SELECT debate_deletion.overdue($1) AS late", [afterSeconds])).rows[0]!.late;
  }

  /** Takes away the notes of deletions finished 30 days ago or more, at most `limit` of them; how many went. */
  async retire(limit: number): Promise<number> {
    return (await this.pool.query<{ gone: number }>("SELECT debate_deletion.retire($1) AS gone", [limit])).rows[0]!.gone;
  }
}

/** `everyMs`: how often the site looks for one that is due, so a debate that only has to come free is gone seconds after. `overdueSeconds`: a deletion not finished by then is said in the journal, once each `overdueEveryMs`. */
export const DEBATE_DELETION_DEFAULTS = Object.freeze({ lockMs: 2_000, pressTries: 4, batch: 50, everyMs: 2_000, overdueSeconds: 600, overdueEveryMs: 600_000, retireBatch: 500 });

/** A press, and the passes that carry each request to its end. A pass that fails leaves the request due again: nothing is ever given up. */
export class DebateDeletionCoordinator {
  constructor(
    private readonly repository: Pick<PostgresDebateDeletionRepository, "press" | "advance" | "due">,
    private readonly erasure: Pick<PrivateRunErasureCoordinator, "complete">,
    private readonly log: (line: string) => void = (line) => console.error(line)
  ) {}

  /** BUSY only when the rows of the account itself were not free in several tries: nothing is kept then, and nothing used. */
  async press(input: DebateDeletionPress): Promise<DebateDeletionPressOutcome> {
    let refused = false;
    for (let attempt = 1; ; attempt += 1) {
      const outcome = await this.repository.press(input, DEBATE_DELETION_DEFAULTS.lockMs);
      if (outcome === "NOT_FOUND" && !refused) {
        // The same press sent twice: the first may have used the confirmation while this one waited. Asked again, the site says that the
        // debate is leaving; of a debate or a confirmation that was never good it says the same as before.
        refused = true;
        continue;
      }
      if (outcome !== "BUSY" || attempt >= DEBATE_DELETION_DEFAULTS.pressTries) return outcome;
    }
  }

  /** One pass: marks what is free, destroys the keys of what is marked, and says how far the deletion is after that. */
  async pass(runId: string, source: AuthSourceContext): Promise<DebateDeletionPass["state"]> {
    const first = await this.repository.advance(runId);
    if (first.marked.length === 0) return first.state;
    let cleaned = 0;
    for (const erasureId of first.marked) {
      // One run that cannot be finished now (its key store, a lock) never keeps the others back.
      try { if (await this.erasure.complete(erasureId, source) === "CLEANED") cleaned += 1; } catch { this.log("[DEBATE_DELETION_PART_PENDING]"); }
    }
    return cleaned === 0 ? first.state : (await this.repository.advance(runId)).state;
  }

  /** Every request that is due, one after another; a request whose pass fails stays due and never holds the next one back. */
  async sweep(source: () => AuthSourceContext): Promise<void> {
    for (const runId of await this.repository.due(DEBATE_DELETION_DEFAULTS.batch)) {
      try { await this.pass(runId, source()); } catch { this.log("[DEBATE_DELETION_PENDING]"); }
    }
  }
}
