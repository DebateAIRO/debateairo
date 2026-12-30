import type { Pool } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";
import { TypedDomainError, type SecurityReceipt, type StaffContext, type StaffProof } from "@debateai/kernel";
import { guardedAuthorityQuery, type StaffAlertIntent } from "./staff-access.js";

/** The Report button and the sealed originals' six months (migration 0151; plan 2026-10-31-r22-owner-changes decisions 35 and 36), through 0151's definers only. */
export type PublicFlagOpened = "LIMITED" | "NOT_PUBLIC" | "CHECK" | "QUEUE";
export type PublicFlagToTeamState = "SENT" | "NONE_LEFT" | "NOT_PUBLIC";
export type PublicFlagSettled = "HIDDEN" | "QUEUED" | "NOT_FOUND" | "CHECKING";
export type PublicFlagVerdict = "AGREE" | "NOT_FOUND" | "UNSURE" | "UNAVAILABLE";
export type PublicFlagLimits = Readonly<{ personHour: number; debateDay: number; siteDay: number }>;
export type PublicFlagQueueRow = Readonly<{ flag_id: string; publication_ref: string; run_id: string; reporter: string | null; state: "CHECKING" | "QUEUED" | "NOT_FOUND" | "HIDDEN"; verdict: PublicFlagVerdict | null; reason: "CONTENT" | "PERSONAL" | null;
  created_at: string; judged_at: string | null; dismissed_at: string | null; content: CryptoEnvelope | null; debate_hidden: boolean;
  /** 0157 (D4): the close's outcome. */
  outcome?: "NO_BREACH" | "ACTED" | null;
  /** 0172 (M6): a person's review step or decision that named the report closed it (ACTED). */
  closed_by_step?: boolean }>;
/** 0172, M5: MODERATION_MAIL_FAILED, a moderation mail that could not be created or sent, rides on the same notices. */
export type PublicFlagNoticeClaim = Readonly<{ notice_id: string; kind: "PUBLIC_FLAG_HIDDEN" | "PUBLIC_FLAG_WAITING" | "MODERATION_MAIL_FAILED"; recipient_staff_id: string; claim_token: string }>;
export type PublicReviewPurgeDue = Readonly<{ publication_ref: string; run_id: string; piece_kind: "SNAPSHOT" | "UPDATE" | "REPORT"; piece_id: string; mode: "BAKED" | "EMPTIED"; up_to_revision: number; content: CryptoEnvelope;
  corrections: readonly Readonly<{ pointer: string; content: CryptoEnvelope }>[] }>;

function receiptOf(value: unknown): SecurityReceipt {
  const row = value as { operationId?: unknown; outcome?: unknown; recordedAt?: unknown } | null;
  if (row === null || typeof row !== "object" || typeof row.operationId !== "string" || row.outcome !== "COMPLETED" || typeof row.recordedAt !== "string") throw new TypedDomainError("PUBLIC_FLAG_UNAVAILABLE", "The report queue is unavailable");
  return Object.freeze({ operationId: row.operationId, outcome: "COMPLETED", recordedAt: new Date(row.recordedAt) });
}

export class PostgresPublicFlagRepository {
  constructor(private readonly pool: Pool) {}

  private async one(sql: string, values: readonly unknown[]): Promise<unknown> {
    return (await this.pool.query<{ value: unknown }>(sql, [...values])).rows[0]?.value;
  }
  /** The run to seal under, only for a debate that is public or hidden under review. Null for a private or guessed one. */
  async readTarget(publicationRef: string): Promise<string | null> {
    return (await this.one("SELECT identity.read_public_flag_target($1::uuid) AS value", [publicationRef]) as string | null | undefined) ?? null;
  }
  /**
   * The opening, on the request's own login under the reporter's session (0171: its owner must be the session's). It counts against the lower of the
   * limits it is handed and the site's own, which the database reads itself from the CURRENT release's sealed abuseLimits row (0171), so a request
   * may tighten them and never loosen them.
   */
  async open(input: Readonly<{ ownerRef: string; publicationRef: string; flagId: string; content: CryptoEnvelope; limits: PublicFlagLimits }>): Promise<PublicFlagOpened> {
    return await this.one("SELECT identity.open_public_flag($1::uuid,$2::uuid,$3::uuid,$4::jsonb,$5,$6,$7) AS value",
      [input.ownerRef, input.publicationRef, input.flagId, JSON.stringify(input.content), input.limits.personHour, input.limits.debateDay, input.limits.siteDay]) as PublicFlagOpened;
  }
  /** 0304: how many reports this person may still send straight to the team today, and which of theirs here the automatic check has just read and found nothing in. Null: not public. */
  async readToTeam(ownerRef: string, publicationRef: string): Promise<Readonly<{ left: number; a_day: number; read_report: string | null }> | null> {
    return await this.one("SELECT identity.read_public_flag_to_team($1::uuid,$2::uuid) AS value", [ownerRef, publicationRef]) as { left: number; a_day: number; read_report: string | null } | null;
  }
  /** 0304: the press. `requestId` is the press's own, so one that arrives twice is one report. */
  async sendToTeam(input: Readonly<{ ownerRef: string; publicationRef: string; flagId: string; requestId: string; content: CryptoEnvelope | null; readReport: string | null }>): Promise<Readonly<{ state: PublicFlagToTeamState; left: number }>> {
    return await this.one("SELECT identity.send_public_flag_to_team($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::jsonb,$6::uuid) AS value",
      [input.ownerRef, input.publicationRef, input.flagId, input.requestId, input.content === null ? null : JSON.stringify(input.content), input.readReport]) as { state: PublicFlagToTeamState; left: number };
  }
  /**
   * The judge's verdict and its call: the cross-account marker's alone since 0171, so the API calls it only on its system login, after the judge
   * (main.ts, X38). An AGREE hides nothing for a report staff dismissed while the judge ran; it goes to a person (QUEUED).
   */
  async settle(input: Readonly<{ flagId: string; verdict: PublicFlagVerdict; reason: "CONTENT" | "PERSONAL" | null; providerRef: string | null; modelId: string | null; inputTokens: number | null; outputTokens: number | null; costUsd: number | null }>): Promise<PublicFlagSettled> {
    return await this.one("SELECT identity.settle_public_flag($1::uuid,$2,$3,$4,$5,$6,$7,$8) AS value",
      [input.flagId, input.verdict, input.reason, input.providerRef, input.modelId, input.inputTokens, input.outputTokens, input.costUsd]) as PublicFlagSettled;
  }
  /** 0157: the automatic hide's quote, the page's own words the check copied, sealed under the publication's key. False: the report did not hide its debate. */
  async recordQuote(flagId: string, content: CryptoEnvelope): Promise<boolean> {
    return await this.one("SELECT identity.record_public_flag_quote($1::uuid,$2::jsonb) AS value", [flagId, JSON.stringify(content)]) === true;
  }
  async readQueue(actor: StaffContext, token: string): Promise<readonly PublicFlagQueueRow[]> {
    const value = (await guardedAuthorityQuery<{ value: PublicFlagQueueRow[] }>(this.pool, "SELECT staff.read_public_flag_queue_answered($1::jsonb,$2) AS value", [actor, token])).rows[0]?.value;
    return value ?? [];
  }
  /** 0157 (D4): the close, 0151's Dismiss with what the person found; the reporter is told. */
  async close(input: Readonly<{ actor: StaffContext; proof: StaffProof; flagId: string; outcome: "NO_BREACH" | "ACTED"; operationId: string; alertIntent: StaffAlertIntent }>): Promise<SecurityReceipt> {
    return receiptOf(await this.one("SELECT staff.public_flag_close($1::jsonb,$2::uuid,$3::jsonb,$4::uuid,$5,$6::uuid,$7::jsonb) AS value",
      [input.actor, input.proof.proofId, input.proof.binding, input.flagId, input.outcome, input.operationId, input.alertIntent]));
  }
  async deleteWordsDue(): Promise<number> {
    return await this.one("SELECT identity.delete_public_flag_words_due() AS value", []) as number;
  }
  async readPurgeDue(limit: number): Promise<readonly PublicReviewPurgeDue[]> {
    return await this.one("SELECT identity.read_public_review_purge_due($1) AS value", [limit]) as PublicReviewPurgeDue[];
  }
  async purge(input: Readonly<{ publicationRef: string; pieceKind: string; pieceId: string; mode: string; upToRevision: number; content: CryptoEnvelope; originalSha256: string }>): Promise<"PURGED" | "ALREADY" | "NOT_DUE"> {
    return await this.one("SELECT identity.public_review_purge($1::uuid,$2,$3::uuid,$4,$5,$6::jsonb,$7) AS value",
      [input.publicationRef, input.pieceKind, input.pieceId, input.mode, input.upToRevision, JSON.stringify(input.content), input.originalSha256]) as "PURGED" | "ALREADY" | "NOT_DUE";
  }
  /**
   * Migration 0281: decision 36 reaches the pieces beside the page's copies. Deletes the piece beside every copy 0151's purge took, the first
   * one's and an update's (at most `limit`, 1 to 100), never a page's advice flag, and says how many went; 0 when none is left. The
   * cross-account marker's alone, as the purge is.
   */
  async purgeResults(limit: number): Promise<number> {
    return await this.one("SELECT identity.purge_public_debate_results($1) AS value", [limit]) as number;
  }
  /** The first-run measure: what one AI check of a public row used. */
  async recordCheckUsage(input: Readonly<{ subjectKind: "RUN" | "PUBLIC_REPORT"; subjectId: string; attemptedAt: Date; calls: number; inputTokens: number | null; outputTokens: number | null; costUsd: number | null }>): Promise<void> {
    await this.pool.query("SELECT identity.record_public_check_usage($1,$2::uuid,$3,$4,$5,$6,$7)", [input.subjectKind, input.subjectId, input.attemptedAt, input.calls, input.inputTokens, input.outputTokens, input.costUsd]);
  }
  /** The mail loop's leases over 0151's notices: the cross-account marker's since 0171, called only from the API's gated timer on its system login. */
  async claimNotices(limit: number): Promise<readonly PublicFlagNoticeClaim[]> {
    return (await this.pool.query<PublicFlagNoticeClaim>("SELECT notice_id,kind,recipient_staff_id,claim_token FROM staff.claim_public_flag_notices($1)", [limit])).rows;
  }
  async completeNotice(noticeId: string, claimToken: string, delivered: boolean): Promise<void> {
    await this.pool.query("SELECT staff.complete_public_flag_notice($1::uuid,$2::uuid,$3)", [noticeId, claimToken, delivered]);
  }
  async noticeUser(noticeId: string, claimToken: string): Promise<string | null> {
    return (await this.one("SELECT staff.public_flag_notice_user($1::uuid,$2::uuid) AS value", [noticeId, claimToken]) as string | null | undefined) ?? null;
  }
}
