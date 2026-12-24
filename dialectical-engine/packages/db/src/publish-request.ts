import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";

/**
 * Make public as a request the site keeps and finishes by itself (migration 0296), through its definers only. One repository on the API's
 * runtime pool:
 *  - inside the owner's own request (the request login): the press (`open`), the debate's latest request for its page (`readOwn`) and its
 *    ending seen (`markSeen`), a page of the list (`readOwnList`), and "Stop" (`cancel`);
 *  - outside any request (the system login): what needs no AI (`settle`), the requests due (`readDue`), one try, taken by one server
 *    (`takeTry`), prolonged (`holdTry`), its paid answers kept (`keepChecks`) and its end recorded (`record`), the two publish steps
 *    (`prepare`, `publish`), and how many wait for the AIs (`readWaiting`).
 * Ids, codes, digests and times only: no question, answer or report text passes here.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

/** How far a request is. WAITING_FOR_SITE: the site itself keeps failing, and no AI is missing. PREPARING_VERSION, NEEDS_ANSWER and KEPT_PRIVATE belong to a cleaned version the person is asked about; nothing writes them yet. */
export type PublishRequestStage = "CHECKING" | "WAITING_FOR_AIS" | "WAITING_FOR_SITE" | "PREPARING_VERSION" | "NEEDS_ANSWER" | "NEEDS_TEAM" | "WITH_TEAM" | "PUBLIC"
  | "KEPT_PRIVATE" | "STOPPED" | "ENDED";
export type PublishRequestReason = "REFUSED" | "TEAM_REFUSED" | "ANSWER_CHANGED" | "PEN_NAME_CHANGED" | "PASSKEY_REMOVED" | "PASSWORD_RESET" | "ACCOUNT_RECOVERED"
  | "ACCOUNT_CLOSING" | "ACCOUNT_LOCKED" | "REMOVED" | "DELETED" | "NOT_ALLOWED" | "NOT_CHECKED";
/** The debate's latest request as its owner's page reads it. `next_try_at`: only while it waits for the AIs and nobody tries it now. */
export type PublishRequestRead = Readonly<{
  stage: PublishRequestStage; asked_at: string; stage_since: string; next_try_at: string | null; reason: PublishRequestReason | null;
  /** The publication check's statement of reasons (codes), only for REFUSED. */
  statement: unknown; publication_ref: string | null;
  /** REFUSED without asking any AI: this very copy was refused before. */
  same_text: boolean;
}>;
export type PublishRequestListMark = Readonly<{ run_id: string; state: "WAITING" | "NOT_PUBLISHED" }>;
/** What the press came to; ASKED spent its confirmation, the others left it. */
export type PublishRequestPress = "ASKED" | "ALREADY" | "ALREADY_PUBLIC" | "CONFIRMATION_EXPIRED" | "CHANGED" | "NOT_ALLOWED";
/** One try, held by this server: what the person agreed to, and what the paid check answered before. */
export type PublishRequestTry = Readonly<{
  claimId: string; runId: string; ownerRef: string; userId: string; answerId: string; answerVersion: number; publicCopyDigest: string;
  /** The press, as the database wrote it, to the last digit. */
  askedAt: string;
  passedCopyDigest: string | null; passedCalls: readonly string[];
  /** Which try in a row this is, from 1: the count begins again once a check answered. */
  tries: number;
  /** The tries before this one in which an AI answered and nothing usable came of it; never set back while the request is open. */
  uselessAnswers: number;
  /** What the check said when it refused this very copy before and nothing lifted that since: it is told again, and no AI is asked. */
  refusedBefore: Readonly<{ statement: unknown; refused: unknown }> | null;
}>;
/** How a try ended, other than by publishing. CHECKING: an AI answered and nothing usable came of it, which is counted. */
export type PublishRequestResult = Readonly<{ stage: "WAITING_FOR_AIS" | "WAITING_FOR_SITE" | "CHECKING" }> | Readonly<{ stage: "NEEDS_TEAM"; reviewOrigin: number }>
  | Readonly<{ stage: "ENDED"; reason: "REFUSED"; statement: unknown;
      /** What to keep of a no the check gave now, even when the try is no longer the request's; null: an earlier refusal told again. */
      refusal: Readonly<{ refused: unknown; copyDigest: string; askedAt: string }> | null }>
  | Readonly<{ stage: "ENDED"; reason: Exclude<PublishRequestReason, "REFUSED"> }>;

export class PostgresPublishRequestRepository {
  constructor(private readonly pool: Executor) {}

  async open(input: Readonly<{
    runId: string; userId: string; ownerRef: string; sessionId: string; grantTokenHash: string; answerId: string; answerVersion: number;
    publicCopyDigest: string; expectedPseudonym: string;
  }>): Promise<PublishRequestPress> {
    return (await this.pool.query<{ outcome: PublishRequestPress }>(
      "SELECT core.open_publish_request($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome",
      [input.runId, input.userId, input.ownerRef, input.sessionId, input.grantTokenHash, input.answerId, input.answerVersion,
        input.publicCopyDigest, input.expectedPseudonym])).rows[0]!.outcome;
  }

  /** Null when nothing was asked, or it is not theirs to ask. */
  async readOwn(ownerRef: string, runId: string): Promise<PublishRequestRead | null> {
    return (await this.pool.query<{ request: PublishRequestRead | null }>(
      "SELECT identity.read_own_publish_request($1,$2) AS request", [ownerRef, runId])).rows[0]?.request ?? null;
  }

  /** The owner was shown how it ended: the list stops marking it. True when one was marked. */
  async markSeen(ownerRef: string, runId: string): Promise<boolean> {
    return (await this.pool.query<{ seen: boolean }>("SELECT identity.mark_publish_request_seen($1,$2) AS seen", [ownerRef, runId])).rows[0]?.seen === true;
  }

  /** For a page of the owner's list (at most 256 debates): the marks to show, none for the other debates. */
  async readOwnList(ownerRef: string, runIds: readonly string[]): Promise<readonly PublishRequestListMark[]> {
    return (await this.pool.query<{ marks: PublishRequestListMark[] | null }>(
      "SELECT identity.read_own_publish_requests($1,$2::uuid[]) AS marks", [ownerRef, [...runIds]])).rows[0]?.marks ?? [];
  }

  async cancel(ownerRef: string, runId: string): Promise<"STOPPED" | "NOT_OPEN"> {
    return (await this.pool.query<{ outcome: "STOPPED" | "NOT_OPEN" }>(
      "SELECT identity.cancel_publish_request($1,$2) AS outcome", [ownerRef, runId])).rows[0]!.outcome;
  }

  /** Moves what needs no AI: conditions that no longer hold, a debate already public, the team's decision. How many it moved. */
  async settle(limit: number): Promise<number> {
    return (await this.pool.query<{ moved: number }>("SELECT identity.settle_publish_requests($1) AS moved", [limit])).rows[0]!.moved;
  }

  async readDue(limit: number): Promise<readonly string[]> {
    return (await this.pool.query<{ due: { run_id: string }[] }>("SELECT identity.read_publish_requests_due($1) AS due", [limit])).rows[0]!.due
      .map(({ run_id }) => run_id);
  }

  /** Null: not due, over, or another server tries it. */
  async takeTry(runId: string, seconds: number): Promise<PublishRequestTry | null> {
    const taken = (await this.pool.query<{ taken: { outcome: "TAKEN" | "NOT_DUE" | "NOT_OPEN" | "ENDED"; claim_id: string; owner_ref: string; user_id: string;
      asked_at: string; answer_id: string; answer_version: number; public_copy_digest: string; passed_copy_digest: string | null; passed_calls: string[]; tries: number;
      useless_answers: number; refused_before: { statement: unknown; refused: unknown } | null } }>(
      "SELECT identity.take_publish_request_try($1,$2) AS taken", [runId, seconds])).rows[0]!.taken;
    return taken.outcome !== "TAKEN" ? null : Object.freeze({
      claimId: taken.claim_id, runId, ownerRef: taken.owner_ref, userId: taken.user_id, answerId: taken.answer_id, answerVersion: taken.answer_version,
      publicCopyDigest: taken.public_copy_digest, askedAt: taken.asked_at, passedCopyDigest: taken.passed_copy_digest, passedCalls: Object.freeze([...taken.passed_calls]),
      tries: taken.tries, uselessAnswers: taken.useless_answers, refusedBefore: taken.refused_before
    });
  }

  /** False: the request is no longer this try's (stopped, over, or taken by another server after this one was silent too long). */
  async holdTry(runId: string, claimId: string, seconds: number): Promise<boolean> {
    return (await this.pool.query<{ held: boolean }>("SELECT identity.hold_publish_request_try($1,$2,$3) AS held", [runId, claimId, seconds])).rows[0]!.held;
  }

  async keepChecks(runId: string, claimId: string, kept: Readonly<{ passedCopyDigest: string | null; passedCalls: readonly string[] }>): Promise<boolean> {
    return (await this.pool.query<{ kept: boolean }>("SELECT identity.keep_publish_request_checks($1,$2,$3,$4::text[]) AS kept",
      [runId, claimId, kept.passedCopyDigest, [...kept.passedCalls]])).rows[0]!.kept;
  }

  async record(runId: string, claimId: string, result: PublishRequestResult): Promise<"RECORDED" | "NOT_TAKEN"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "NOT_TAKEN" }>("SELECT identity.record_publish_request_try($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7) AS outcome", [
      runId, claimId, result.stage, result.stage === "ENDED" ? result.reason : null,
      result.stage === "ENDED" && result.reason === "REFUSED" ? JSON.stringify(result.statement) : null,
      result.stage === "ENDED" && result.reason === "REFUSED" && result.refusal !== null
        ? JSON.stringify({ refused: result.refusal.refused, copy_digest: result.refusal.copyDigest, asked_at: result.refusal.askedAt }) : null,
      result.stage === "NEEDS_TEAM" ? result.reviewOrigin : null])).rows[0]!.outcome;
  }

  /** Reserves the reference and the key's intent. Make the key only on PREPARED; `publish` repeats the token. */
  async prepare(runId: string, claimId: string, publicationRef: string): Promise<Readonly<{
    outcome: "PREPARED" | "NOT_TAKEN" | "ALREADY_PUBLIC" | "COLLISION"; grantTokenHash: string | null }>> {
    const row = (await this.pool.query<{ outcome: "PREPARED" | "NOT_TAKEN" | "ALREADY_PUBLIC" | "COLLISION"; grant_token_hash: string | null }>(
      "SELECT outcome,grant_token_hash FROM core.prepare_requested_publication($1,$2,$3)", [runId, claimId, publicationRef])).rows[0]!;
    return Object.freeze({ outcome: row.outcome, grantTokenHash: row.grant_token_hash });
  }

  /** The publish itself, with every condition asked again. NOT_TAKEN: it published nothing, and a condition that failed has ended the request. */
  /** `on`: the client of a transaction the caller holds. */
  async publish(input: Readonly<{ runId: string; claimId: string; publicationRef: string; grantTokenHash: string; content: CryptoEnvelope; presentedAt: Date;
    expectedPseudonym: string }>, on: Executor = this.pool): Promise<"PUBLISHED" | "NOT_TAKEN" | "CHANGED" | "NO_INTENT"> {
    return (await on.query<{ outcome: "PUBLISHED" | "NOT_TAKEN" | "CHANGED" | "NO_INTENT" }>(
      "SELECT core.publish_requested_debate($1,$2,$3,$4,$5::jsonb,$6,$7) AS outcome",
      [input.runId, input.claimId, input.publicationRef, input.grantTokenHash, JSON.stringify(input.content), input.presentedAt, input.expectedPseudonym])).rows[0]!.outcome;
  }

  /** For the team's alarm: how many requests wait for the AIs, since when the oldest does, and its debate. */
  async readWaiting(): Promise<Readonly<{ items: number; oldestSince: Date | null; runId: string | null }>> {
    const waiting = (await this.pool.query<{ waiting: { items: number; oldest_since: string | null; run_id: string | null } }>(
      "SELECT identity.read_publish_requests_waiting() AS waiting")).rows[0]!.waiting;
    return Object.freeze({ items: waiting.items, oldestSince: waiting.oldest_since === null ? null : new Date(waiting.oldest_since), runId: waiting.run_id });
  }
}

/** The mark functions 0296 adds beside 0276's (apps/api live/marks.ts LiveMarksBeside): a request that moves reaches the open pages. */
export const PUBLISH_REQUEST_LIVE_MARKS = Object.freeze({
  list: "identity.read_publish_request_list_marks", debate: "identity.read_publish_request_debate_marks"
});
