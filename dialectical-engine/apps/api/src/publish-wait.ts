import type { Answer, PublicationRefusalStatement, PublishWait } from "@debateai/contract";
import { PublicationRefusalStatementSchema } from "@debateai/contract";
import { hashToken } from "@debateai/crypto";
import type { PostgresPublishWaitRepository, PublishWaitDue, PublishWaitRead } from "@debateai/db";
import type { AuthenticatedSession } from "./sessions.js";

/*
 * PUBLISHING WAITS FOR ITS CHECKS (migration 0237).
 *
 * A Publish runs two AI checks first: the end-of-debate check and the publication check. When one could not run at all (every AI
 * it asked failed, or a money stop at the gate, which asks no other AI), the press is kept as a wait instead of being refused: the
 * site tries the checks again by itself and publishes when they pass. The person presses once.
 *
 * - Only "could not run" waits. A verdict that refuses is shown at once, and one that allows publishes at once, as before.
 * - Nothing is public while it waits. The debate goes public by the Free debates' own way of publishing a debate whose ask
 *   happened earlier (publications.ts publishWaitingDebate), which builds the same snapshot an owner's Publish builds and asks
 *   the same two checks, and every condition is asked again then (database 0237's identity.publish_wait_holds).
 * - The tries are spaced as the Free debates' own turns are (a minute, doubling to an hour) and bounded: PUBLISH_WAIT_DEFAULTS
 *   .maxTries tries at most, each counted in the database before it calls any AI, so a restart never starts the count again.
 *   When they run out the wait ends NOT_CHECKED and the person may press Publish again.
 * - A money stop is treated as a check that could not run: it asks no other AI, as before, and each try during it counts, so a
 *   wait never tries into a wall for ever.
 */

/** At most this many background tries per wait; each is one end-of-debate check and one publication check at most. */
export const PUBLISH_WAIT_DEFAULTS = Object.freeze({ maxTries: 8, listedPerPass: 20 });

/** What the publish route and the visibility read need, on the request login inside the owner's own request. */
export type PublishWaits = Readonly<{
  /** Keeps the press as a wait while its grant is live; true when the debate now waits (this press, or one before it). */
  open(input: Readonly<{ runId: string; authenticated: AuthenticatedSession; grantToken: string; answer: Answer }>): Promise<boolean>;
  /** The debate's latest wait as the owner's page tells it; null when there is none to tell. */
  readOwn(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<PublishWait | null>;
  cancel(input: Readonly<{ runId: string; authenticated: AuthenticatedSession }>): Promise<"CANCELLED" | "NOT_WAITING">;
}>;

/**
 * The page's view of a wait the database read: WAITING, or how it ended without publishing. A refusal whose stored statement no longer
 * reads as the contract's statement is told as ENDED, never guessed; a wait the person stopped, or one that published, tells nothing.
 */
export function publishWaitViewOf(read: PublishWaitRead | null): PublishWait | null {
  if (read === null || read.state === "CANCELLED" || read.state === "PUBLISHED") return null;
  if (read.state !== "REFUSED") return Object.freeze({ state: read.state });
  const statement = PublicationRefusalStatementSchema.safeParse(read.refusal);
  return statement.success ? Object.freeze({ state: "REFUSED" as const, statement: statement.data }) : Object.freeze({ state: "ENDED" as const });
}

export function publishWaitsOf(repository: Pick<PostgresPublishWaitRepository, "open" | "readOwn" | "cancel">): PublishWaits {
  return Object.freeze({
    open: async ({ runId, authenticated, grantToken, answer }) => {
      const opened = await repository.open({ runId, userId: authenticated.userId, ownerRef: authenticated.ownerRef,
        sessionId: authenticated.session.session_id, grantTokenHash: hashToken("step-up-grant", grantToken),
        answerId: answer.answer_id, answerVersion: answer.answer_version });
      return opened === "WAITING" || opened === "ALREADY_WAITING";
    },
    readOwn: async ({ runId, authenticated }) => publishWaitViewOf(await repository.readOwn(authenticated.ownerRef, runId)),
    cancel: ({ runId, authenticated }) => repository.cancel(authenticated.ownerRef, runId)
  });
}

/**
 * How one background try of a waiting Publish ended (publications.ts publishWaitingDebate). CHECK_UNAVAILABLE: a check could not run
 * (or the end-of-debate check is still running elsewhere, or there was no session row to bind the publish to): the wait goes on. ENDED:
 * something publishing needs no longer holds (the debate changed, was erased or removed by its check, changed hands, went public).
 */
export type WaitingPublishOutcome =
  | Readonly<{ kind: "PUBLISHED" }>
  | Readonly<{ kind: "REFUSED"; statement: PublicationRefusalStatement }>
  | Readonly<{ kind: "APPROVAL_REQUIRED" }>
  | Readonly<{ kind: "ENDED" }>
  | Readonly<{ kind: "CHECK_UNAVAILABLE" }>;

export type PublishWaitSweepDeps = Readonly<{
  waits: Pick<PostgresPublishWaitRepository, "readDue" | "takeTry" | "end">;
  publishOne: (wait: PublishWaitDue) => Promise<WaitingPublishOutcome>;
  /**
   * True while the sweeps' shared check is resting after a failure (public-tree.ts backedOffContentCheck): no check would be asked, so no
   * try is counted in this pass. Absent: never resting.
   */
  resting?: () => boolean;
  maxTries?: number;
  log?: (event: string, detail: Record<string, unknown>) => void;
}>;

/**
 * One pass of the waits whose next try is due, in the same pass as the Free debates' sweep (main.ts). Each try is counted before it
 * calls any AI; a try that ends the wait other than by publishing writes how. Never rejects; logs codes and ids only.
 */
export async function sweepPublishWaits(deps: PublishWaitSweepDeps): Promise<Readonly<{ listed: number; published: number; ended: number }>> {
  const maxTries = deps.maxTries ?? PUBLISH_WAIT_DEFAULTS.maxTries;
  const log = (event: string, detail: Record<string, unknown>): void => { try { deps.log?.(event, detail); } catch { /* A failing log sink costs nothing. */ } };
  let published = 0, ended = 0;
  if (deps.resting?.() === true) return Object.freeze({ listed: 0, published, ended });
  const due = await deps.waits.readDue(PUBLISH_WAIT_DEFAULTS.listedPerPass).catch(() => null);
  if (due === null) return Object.freeze({ listed: 0, published, ended });
  for (const wait of due) {
    if (deps.resting?.() === true) break;
    try {
      const taken = await deps.waits.takeTry(wait.run_id, maxTries);
      if (taken.outcome === "ENDED" || taken.outcome === "GAVE_UP") {
        ended += 1;
        log("PUBLISH_WAIT_ENDED", { runId: wait.run_id, outcome: taken.outcome });
      }
      if (taken.outcome !== "TAKEN") continue;
      let outcome: WaitingPublishOutcome;
      try {
        outcome = await deps.publishOne(wait);
      } catch (error) {
        log("PUBLISH_WAIT_NOT_FINISHED", { runId: wait.run_id, code: error instanceof Error ? error.name : "UNTYPED" });
        outcome = { kind: "CHECK_UNAVAILABLE" };
      }
      log("PUBLISH_WAIT_TRIED", { runId: wait.run_id, outcome: outcome.kind, tries: taken.tries });
      if (outcome.kind === "PUBLISHED") { published += 1; continue; }
      // The last try could not run its checks either: the wait ends now, so the person is told without waiting another hour.
      const ending = outcome.kind === "CHECK_UNAVAILABLE" ? (taken.tries !== null && taken.tries >= maxTries ? "NOT_CHECKED" : null) : outcome.kind;
      if (ending === null) continue;
      if (await deps.waits.end(wait.run_id, ending, outcome.kind === "REFUSED" ? outcome.statement : null) === "RECORDED") ended += 1;
    } catch (error) {
      log("PUBLISH_WAIT_NOT_FINISHED", { runId: wait.run_id, code: error instanceof Error ? error.name : "UNTYPED" });
    }
  }
  return Object.freeze({ listed: due.length, published, ended });
}
