import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";

/**
 * The one check on a dig of a public debate, and its rounds (migration 0250), through 0250's definers only. A round is one judgement of
 * the dig's texts: round 1 is the check after the dig ran; each later round judges a version its owner sent after a refusal.
 * `PostgresDigCheckRunnerRepository` runs on a login that holds the cross-account marker (the runner's, and the API's system pool
 * outside a request); `PostgresDigCheckRepository` on the API's request login, and answers only inside the person's own signed-in request.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

/** Each round's proposal, sealed under the dig's run key and bound to `<dig run>:<round>`. */
export const DIG_CHECK_VERDICT_CARRIER = "dig_check.verdict" as const;
/** Each version its owner sent, sealed under the dig's run key and bound to `<dig run>:<round>`. */
export const DIG_CHECK_SUBMISSION_CARRIER = "dig_check.submission" as const;
export const digCheckSealIdOf = (digRunId: string, round: number): string => `${digRunId.toLowerCase()}:${String(round)}`;
/** Each part's kept answer, sealed under the dig's run key and bound to `<dig run>:<round>:<part key>`. */
export const DIG_CHECK_PART_ANSWER_CARRIER = "dig_check.part_answer" as const;
export const digCheckPartSealIdOf = (digRunId: string, round: number, partKey: string): string => `${digRunId.toLowerCase()}:${String(round)}:${partKey}`;

export type DigCheckVerdictKind = "ALLOWED" | "REFUSED" | "NOTHING_NEW" | "OFFER_CHECKED";
export type DigCheckReason = "CONTENT" | "PERSONAL" | "OFF_TOPIC" | "UNSURE";
export type DigCheckVerdictRead = Readonly<{
  round: number; verdict: DigCheckVerdictKind; reason: DigCheckReason | null; check_ref: string; judged_update_id: string | null;
  judged_base_kind: "PATH_REWRITE" | "PATH_UPDATE" | null; judged_base_id: string | null; problem_pointers: readonly string[];
  /** The proposal, under the dig's key; null when none (allowed, off topic, or one code did not keep). */
  proposal: CryptoEnvelope | null; possibly_illegal: boolean;
  /** OFFER_CHECKED: the round whose offer was sent as it was (and read by the small check). */
  taken_from_round: number | null; recorded_at: string;
}>;
export type DigCheckSubmissionRead = Readonly<{
  round: number; content: CryptoEnvelope; edited_pointers: readonly string[]; submitted_at: string; opened_at: string | null;
}>;
export type DigCheckRounds = Readonly<{
  verdicts: readonly DigCheckVerdictRead[]; submissions: readonly DigCheckSubmissionRead[];
  /** The check before 0250 passed this dig (0147's mark): the API's sweep finishes it with the publication check, as it always did. */
  old_check_passed: boolean;
}>;
/** The owner's own read: their rounds, the contribution's outcome now, the round open and whether a version may be sent now. */
export type OwnDigCheckRounds = DigCheckRounds & Readonly<{ outcome: "ALLOWED" | "REFUSED" | "UNAVAILABLE" | null; parent_run_id: string; round: number; may_send: boolean;
  /** How many more versions in their own words may be sent (three of theirs may be refused; then only the check's offer as it was). */
  own_edits_left: number;
  /** The path moved since the newest refusal: a version is written again on its newest text, and checked. */
  path_moved: boolean }>;
export type DigCheckVerdictRecord = Readonly<{
  runId: string; round: number; verdict: DigCheckVerdictKind; reason: DigCheckReason | null; checkRef: string; judgedUpdateId: string | null;
  problem: readonly string[];
  proposal: Readonly<{ envelope: CryptoEnvelope; attestation: Buffer }> | null;
  /** Beside a refusal under the content rules only: the check found the text may be illegal, as the publication check records it. */
  possiblyIllegal: boolean;
  /** 0169's rule: the settings version the round's call was charged under (the dig's); null when none is held. */
  settingsVersion: number | null;
}>;

/** The runner's and the API sweep's: on the cross-account marker. */
export class PostgresDigCheckRunnerRepository {
  constructor(private readonly pool: Executor) {}

  /**
   * The verdict on the round open now, and the contribution settled with it (one transaction, in the database). The path's text the row was
   * written on is the database's own fact, read from the row.
   */
  async recordVerdict(record: DigCheckVerdictRecord): Promise<"RECORDED" | "ALREADY" | "NOT_CURRENT" | "NOT_NOTHING_NEW" | "NOT_AS_OFFERED" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_CURRENT" | "NOT_NOTHING_NEW" | "NOT_AS_OFFERED" | "NOT_FOUND" }>(
      "SELECT dig_check.record_verdict($1,$2,$3,$4,$5,$6,$7::text[],$8::jsonb,$9,$10,$11) AS outcome",
      [record.runId, record.round, record.verdict, record.reason, record.checkRef, record.judgedUpdateId, [...record.problem], record.proposal === null ? null : JSON.stringify(record.proposal.envelope), record.proposal?.attestation ?? null,
        record.possiblyIllegal, record.settingsVersion])).rows[0]!.outcome;
  }

  /** A part's answer for the round open, kept so that a later try asks again only the parts that did not answer. */
  async recordPartAnswer(runId: string, round: number, partKey: string, answer: Readonly<{ envelope: CryptoEnvelope; attestation: Buffer }>):
    Promise<"RECORDED" | "ALREADY" | "NOT_CURRENT"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_CURRENT" }>("SELECT dig_check.record_part_answer($1,$2,$3,$4::jsonb,$5) AS outcome",
      [runId, round, partKey, JSON.stringify(answer.envelope), answer.attestation])).rows[0]!.outcome;
  }

  /** The answers kept for a round, each by its part's key (sealed). */
  async readPartAnswers(runId: string, round: number): Promise<readonly Readonly<{ part_key: string; answer: CryptoEnvelope }>[]> {
    return (await this.pool.query<{ kept: Array<{ part_key: string; answer: CryptoEnvelope }> }>("SELECT dig_check.read_part_answers($1,$2) AS kept", [runId, round])).rows[0]!.kept;
  }

  async readRounds(runId: string): Promise<DigCheckRounds> {
    return (await this.pool.query<{ rounds: DigCheckRounds }>("SELECT dig_check.read_rounds($1) AS rounds", [runId])).rows[0]!.rounds;
  }

  /** The opened round's turn, at the end of its path's line: try 0 the round's own, a later try after the one before ended FAILED. */
  async takeRoundTurn(updateId: string, runId: string, round: number, tryNo = 0): Promise<"TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_ROUND"> {
    return (await this.pool.query<{ outcome: "TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_ROUND" }>(
      "SELECT dig_check.take_round_turn($1,$2,$3,$4) AS outcome", [updateId, runId, round, tryNo])).rows[0]!.outcome;
  }

  /** Whether Start kept that nothing was typed in this dig (0255): false when it kept no such fact. */
  async readNothingTyped(runId: string): Promise<boolean> {
    return (await this.pool.query<{ typed: boolean }>("SELECT dig_check.read_nothing_typed($1) AS typed", [runId])).rows[0]?.typed === true;
  }

  /** Which of these digs went public with nothing new to check (their first verdict NOTHING_NEW). */
  async readNothingNew(runIds: readonly string[]): Promise<ReadonlySet<string>> {
    if (runIds.length === 0) return new Set();
    const read = (await this.pool.query<{ runs: string[] }>("SELECT dig_check.read_nothing_new($1::uuid[]) AS runs", [[...new Set(runIds)].slice(0, 200)])).rows[0]!.runs;
    return new Set(read.map((run) => run.toLowerCase()));
  }

  async recordPageUnchecked(sourceId: string, digRunId: string, kind: "PATH" | "MAIN_ANSWER"): Promise<"RECORDED" | "ALREADY" | "NOT_NOTHING_NEW"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_NOTHING_NEW" }>(
      "SELECT dig_check.record_page_unchecked($1,$2,$3) AS outcome", [sourceId, digRunId, kind])).rows[0]!.outcome;
  }
}

/** The owner's: on the API's request login, inside their own request. */
export class PostgresDigCheckRepository {
  constructor(private readonly pool: Executor) {}

  /** Null for anyone else's dig, and for a dig that is no contribution. */
  async readOwnRounds(ownerRef: string, runId: string): Promise<OwnDigCheckRounds | null> {
    return (await this.pool.query<{ rounds: OwnDigCheckRounds | null }>("SELECT dig_check.read_own_rounds($1,$2) AS rounds", [ownerRef, runId])).rows[0]?.rounds ?? null;
  }

  /** The owner's own waiting version opened, once room was found in their month for its re-check. */
  async openOwnWaiting(ownerRef: string, runId: string): Promise<"OPENED" | "NOT_WAITING" | "ANOTHER_OPEN" | "NOT_FOUND" | "NOT_OPEN"> {
    return (await this.pool.query<{ outcome: "OPENED" | "NOT_WAITING" | "ANOTHER_OPEN" | "NOT_FOUND" | "NOT_OPEN" }>("SELECT dig_check.open_own_waiting($1,$2) AS outcome",
      [ownerRef, runId])).rows[0]!.outcome;
  }

  /** The owner's version for `round`, sealed; opened at once when `open` (room was found for its re-check), else waiting. */
  async submit(input: Readonly<{ ownerRef: string; runId: string; round: number; content: Readonly<{ envelope: CryptoEnvelope; attestation: Buffer }>;
    edited: readonly string[]; open: boolean }>): Promise<"OPENED" | "WAITING" | "ALREADY" | "NOT_FOUND" | "NOT_OPEN" | "NO_OWN_EDITS_LEFT"> {
    return (await this.pool.query<{ outcome: "OPENED" | "WAITING" | "ALREADY" | "NOT_FOUND" | "NOT_OPEN" | "NO_OWN_EDITS_LEFT" }>(
      "SELECT dig_check.submit($1,$2,$3,$4::jsonb,$5,$6::text[],$7) AS outcome",
      [input.ownerRef, input.runId, input.round, JSON.stringify(input.content.envelope), input.content.attestation, [...input.edited], input.open])).rows[0]!.outcome;
  }
}
