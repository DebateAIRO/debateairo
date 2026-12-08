import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";

/**
 * Publishing waits for its checks (migration 0237), through its definers only. One repository on the API's runtime pool:
 *  - inside the owner's own request (the request login, debateai_billing_runtime): the press keeps a wait while its step-up grant
 *    is live (`open`), the owner's page reads the debate's latest wait (`readOwn`), and the person stops it (`cancel`);
 *  - outside any request (the system login, the cross-account marker): the sweep lists the waits due (`readDue`), counts a try
 *    before it calls any AI (`takeTry`), ends a wait (`end`), and publishes one by the Free debates' own two steps (`prepare`,
 *    `publish`).
 * Ids, codes and times only: no question, answer or report text passes here, and the refusal is the check's statement of codes.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

/** How a wait ended; WAITING while it is open. */
export type PublishWaitState = "WAITING" | "PUBLISHED" | "REFUSED" | "APPROVAL_REQUIRED" | "NOT_CHECKED" | "ENDED" | "CANCELLED";
/** The debate's latest wait as its owner's page reads it. `refusal`: the check's statement of reasons (codes), only for REFUSED. */
export type PublishWaitRead = Readonly<{ state: PublishWaitState; asked_at: string; ended_at: string | null; refusal: unknown }>;
/** A wait whose next try may start. */
export type PublishWaitDue = Readonly<{
  run_id: string; owner_ref: string; user_id: string; answer_id: string; answer_version: number; tries: number;
}>;
export type PublishWaitTry = Readonly<{ outcome: "TAKEN" | "NOT_DUE" | "NOT_WAITING" | "ENDED" | "GAVE_UP"; tries: number | null }>;
/** How a try ended a wait other than by publishing. */
export type PublishWaitEnding = "REFUSED" | "APPROVAL_REQUIRED" | "NOT_CHECKED" | "ENDED";

export class PostgresPublishWaitRepository {
  constructor(private readonly pool: Executor) {}

  /** The press, while its grant is live: WAITING (the grant consumed), ALREADY_WAITING, or NOT_ALLOWED. */
  async open(input: Readonly<{
    runId: string; userId: string; ownerRef: string; sessionId: string; grantTokenHash: string; answerId: string; answerVersion: number;
  }>): Promise<"WAITING" | "ALREADY_WAITING" | "NOT_ALLOWED"> {
    return (await this.pool.query<{ outcome: "WAITING" | "ALREADY_WAITING" | "NOT_ALLOWED" }>(
      "SELECT core.open_publish_wait($1,$2,$3,$4,$5,$6,$7) AS outcome",
      [input.runId, input.userId, input.ownerRef, input.sessionId, input.grantTokenHash, input.answerId, input.answerVersion])).rows[0]!.outcome;
  }

  /** The debate's latest wait, for its owner; null when it never waited or it is not theirs to ask. */
  async readOwn(ownerRef: string, runId: string): Promise<PublishWaitRead | null> {
    return (await this.pool.query<{ wait: PublishWaitRead | null }>(
      "SELECT identity.read_own_publish_wait($1,$2) AS wait", [ownerRef, runId])).rows[0]?.wait ?? null;
  }

  async cancel(ownerRef: string, runId: string): Promise<"CANCELLED" | "NOT_WAITING"> {
    return (await this.pool.query<{ outcome: "CANCELLED" | "NOT_WAITING" }>(
      "SELECT identity.cancel_publish_wait($1,$2) AS outcome", [ownerRef, runId])).rows[0]!.outcome;
  }

  async readDue(limit: number): Promise<readonly PublishWaitDue[]> {
    return (await this.pool.query<{ due: PublishWaitDue[] }>("SELECT identity.read_publish_waits_due($1) AS due", [limit])).rows[0]!.due;
  }

  /** Counted before a try calls any AI; at most `maxTries` are ever counted for one wait. */
  async takeTry(runId: string, maxTries: number): Promise<PublishWaitTry> {
    const taken = (await this.pool.query<{ taken: { outcome: PublishWaitTry["outcome"]; tries?: number } }>(
      "SELECT identity.take_publish_wait_try($1,$2) AS taken", [runId, maxTries])).rows[0]!.taken;
    return Object.freeze({ outcome: taken.outcome, tries: taken.tries ?? null });
  }

  async end(runId: string, outcome: PublishWaitEnding, refusal: unknown = null): Promise<"RECORDED" | "NOT_WAITING"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_WAITING" }>(
      "SELECT identity.end_publish_wait($1,$2,$3::jsonb) AS outcome", [runId, outcome, refusal === null ? null : JSON.stringify(refusal)])).rows[0]!.outcome;
  }

  /** Reserves the reference and the key's intent. Make the key only on PREPARED; `publish` repeats the token. */
  async prepare(runId: string, publicationRef: string): Promise<Readonly<{
    outcome: "PREPARED" | "NOT_WAITING" | "ALREADY_PUBLIC" | "NO_SESSION" | "COLLISION"; grantTokenHash: string | null }>> {
    const row = (await this.pool.query<{ outcome: "PREPARED" | "NOT_WAITING" | "ALREADY_PUBLIC" | "NO_SESSION" | "COLLISION"; grant_token_hash: string | null }>(
      "SELECT outcome,grant_token_hash FROM core.prepare_waiting_publication($1,$2)", [runId, publicationRef])).rows[0]!;
    return Object.freeze({ outcome: row.outcome, grantTokenHash: row.grant_token_hash });
  }

  async publish(input: Readonly<{ runId: string; publicationRef: string; grantTokenHash: string; content: CryptoEnvelope; presentedAt: Date }>):
    Promise<"PUBLISHED" | "NOT_WAITING" | "NO_INTENT"> {
    return (await this.pool.query<{ outcome: "PUBLISHED" | "NOT_WAITING" | "NO_INTENT" }>(
      "SELECT core.publish_waiting_debate($1,$2,$3,$4::jsonb,$5) AS outcome",
      [input.runId, input.publicationRef, input.grantTokenHash, JSON.stringify(input.content), input.presentedAt])).rows[0]!.outcome;
  }
}
