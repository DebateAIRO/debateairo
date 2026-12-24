import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";

/**
 * A cleaned version of a debate, kept until its owner answers (migration 0301), through its definers only. Two callers:
 *  - the site's own work, on the API's system login outside any request: what the debate stands at (`readStand`), a round of preparing
 *    (`begin`; `readDue`, `takeTry`, `holdTry`, `endTry`; `recordPartAnswer`, `noteUnanswered`, `finish`), the current proposal (`readCurrent`), the check of the person's own words
 *    (`recordWordsResult`), and the publishing (`mayPublish`, `markPublished`), with the tidying (`markOutOfDate`, `settle`);
 *  - the debate's owner, on the request login inside their own request: `readOwn`, `readOwnList` and `answerOwn`.
 * `readPublicMark` is a public page's. Every text passes here sealed: the caller seals and opens it (CLEANED_VERSION_CARRIERS and the seal
 * ids below, under the debate's own key; the public mark under the page's key). An opened text is never logged and never put anywhere else:
 * it holds the very names the person wants gone.
 */
type Executor = Pick<Pool, "query"> | PoolClient;

/** The carriers of the sealed texts (packages/crypto CONTENT_CARRIERS) with the id each is bound to. */
export const CLEANED_VERSION_CARRIERS = Object.freeze({
  /** The version itself, bound to its proposal id. */
  proposal: "cleaned_version.proposal",
  /** One AI's answer while it is prepared, bound to `cleanedPartSealIdOf`. */
  partAnswer: "cleaned_version.part_answer",
  /** The person's own words, bound to their answer id. */
  ownWords: "cleaned_version.answer"
} as const);
export const cleanedPartSealIdOf = (proposalId: string, callKey: string): string => `${proposalId.toLowerCase()}:${callKey}`;

export type CleanedVersionState = "PREPARING" | "OFFERED" | "WORDS_CHECKING" | "ACCEPTED" | "KEPT_PRIVATE" | "NOT_POSSIBLE" | "PUBLISHED" | "OUT_OF_DATE";
export type CleanedVersionOutcome = "READY" | "INCOMPLETE" | "NOTHING_TO_CHANGE" | "CANNOT" | "FOR_THE_TEAM";
/** Codes only (packages/judgement CleanRefusal): the database refuses any other word. */
export type CleanedVersionRefusal = Readonly<{ kind: "QUESTION" | "SUMMARY" | "ARGUMENTS" | "REVIEWS" | "STORY"; refusedFor: readonly ("PERSONAL" | "CONTENT" | "UNSURE")[] }>;
export type SealedCleanedText = Readonly<{ envelope: CryptoEnvelope; attestation: Buffer }>;

/** The exact version of the debate a proposal is for. Read the stand BEFORE building the copy the digest is of. */
export type CleanedVersionBase = Readonly<{ answerId: string; answerVersion: number; copyDigest: string; debateStand: string }>;
export type CleanedVersionBegun = Readonly<{ outcome: "CHANGED" | "NOT_ALLOWED" }>
  | Readonly<{ outcome: "NEW" | "RESUMED" | "OFFERED" | "WORDS_CHECKING" | "ACCEPTED" | "NOT_POSSIBLE"; proposal_id: string; round: number }>;

/** One server's turn on a proposal. `tries`: this one included. */
export type CleanedVersionTry = Readonly<{ try_id: string; proposal_id: string; owner_ref: string; user_id: string; tries: number }>;

/** A debate's current proposal, whole, for the site's work. */
export type CleanedVersionCurrent = Readonly<{
  proposal_id: string; run_id: string; owner_ref: string; round: number; answer_id: string; answer_version: number; copy_digest: string; debate_stand: string;
  refused: readonly CleanedVersionRefusal[]; possibly_illegal: boolean; made_with: string; state: Exclude<CleanedVersionState, "OUT_OF_DATE">; state_since: string;
  outcome: CleanedVersionOutcome | null; calls: number; sends: number; spent_micros: number;
  /** A version was looked for in this very text before. */
  made_before: boolean;
  /** The answers nothing could be made of, over every round for this text with this wording. */
  useless_answers: number;
  /** The cleaned copies of this very text that the check refused, by digest. */
  refused_versions: readonly string[];
  accepted_digest: string | null; publication_ref: string | null;
  /** The debate moved past it: it can be neither offered nor published. */
  changed: boolean;
  content: CryptoEnvelope | null;
  part_answers: readonly Readonly<{ call_key: string; content: CryptoEnvelope }>[];
  /** The person's own words, while they wait for their check or are what was accepted. */
  words: Readonly<{ answer_id: string; cleaned_digest: string; result: "PASSED" | "REFUSED" | null; content: CryptoEnvelope }> | null;
}>;

/** The newest proposal as its debate's owner reads it. OUT_OF_DATE carries no text. */
export type CleanedVersionOwn = Readonly<{
  proposal_id: string; round: number; state: CleanedVersionState; state_since: string; outcome: CleanedVersionOutcome | null; calls: number; spent_micros: number;
  copy_digest: string; publication_ref: string | null; content: CryptoEnvelope | null;
  /** The exact copy they agreed to; only while ACCEPTED. */
  accepted_digest: string | null;
  /** The copy their open press of Make public is bound to; null: none is open. */
  open_press_digest: string | null;
  /** How many times own words may still be sent. Taking the version never counts. */
  tries_left: number;
  words: Readonly<{ answer_id: string; answered_at: string; result: "PASSED" | "REFUSED" | null; refused: readonly CleanedVersionRefusal[] | null; content: CryptoEnvelope }> | null;
}>;
export type CleanedVersionAnswer = Readonly<{ kind: "TAKEN"; cleanedDigest: string }> | Readonly<{ kind: "OWN_WORDS"; cleanedDigest: string; words: SealedCleanedText }>
  | Readonly<{ kind: "KEPT_PRIVATE" }>;
export type CleanedVersionAnswered = "RECORDED" | "ALREADY" | "OUT_OF_DATE" | "NOT_READY" | "NO_TRIES_LEFT" | "NOT_OPEN";

/**
 * Publishes and marks the page in one transaction: `publish` runs on the client it is given. The yes is asked again there, and when it no
 * longer stands (the debate moved, or the person took it back) nothing is published: NOT_AGREED.
 */
export async function publishWithCleanedMark<Outcome extends string>(pool: Pool, publish: (client: PoolClient) => Promise<Outcome>,
  mark: Parameters<PostgresCleanedVersionRepository["markPublished"]>[0]): Promise<Outcome | "NOT_AGREED"> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const outcome = await publish(client);
    if (outcome === "PUBLISHED") await new PostgresCleanedVersionRepository(client).markPublished(mark);
    // Kept whatever it answered: a publish that was refused may have ended its request.
    await client.query("COMMIT");
    return outcome;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof Error && error.message.includes("CLEANED_VERSION_NOT_PUBLISHABLE")) return "NOT_AGREED";
    throw error;
  } finally {
    client.release();
  }
}

export class PostgresCleanedVersionRepository {
  constructor(private readonly pool: Executor) {}

  private async one<T>(sql: string, values: readonly unknown[]): Promise<T> {
    return (await this.pool.query<{ value: T }>(`SELECT ${sql} AS value`, [...values])).rows[0]!.value;
  }

  /** Null: the debate is erased, or its account is not active. */
  readStand(runId: string): Promise<string | null> {
    return this.one("cleaned_version.read_stand($1)", [runId]);
  }

  /** A refused debate asks for a version: a new round, the one being prepared, or the one that is there already (no new call then). */
  begin(input: CleanedVersionBase & Readonly<{ runId: string; newProposalId: string; refused: readonly CleanedVersionRefusal[]; possiblyIllegal: boolean;
    /** The wording it is made with (packages/judgement CLEANED_VERSION_POLICY, both joined). */
    madeWith: string;
    /** The digest of the cleaned copy, when the check refused that itself, and `refused` says what for: another round, or NOT_POSSIBLE after the second. */
    refusedVersion?: string }>): Promise<CleanedVersionBegun> {
    return this.one("cleaned_version.begin($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)", [input.runId, input.newProposalId, input.answerId, input.answerVersion,
      input.copyDigest, input.debateStand, JSON.stringify(input.refused), input.possiblyIllegal, input.madeWith,
      input.refusedVersion ?? null]);
  }

  /** The debates whose version is prepared and whose turn it is. */
  readDue(limit: number): Promise<readonly string[]> {
    return this.one("cleaned_version.read_due($1)", [limit]);
  }

  /** Null: nothing to do on it now, or another server does it. */
  takeTry(runId: string, seconds: number): Promise<CleanedVersionTry | null> {
    return this.one("cleaned_version.take_try($1,$2)", [runId, seconds]);
  }

  /** Asked before each call. False: the debate was deleted or changed, or the work is another server's: nothing more is sent. */
  holdTry(proposalId: string, tryId: string, seconds: number): Promise<boolean> {
    return this.one("cleaned_version.hold_try($1,$2,$3)", [proposalId, tryId, seconds]);
  }

  endTry(proposalId: string, tryId: string, nextSeconds: number): Promise<boolean> {
    return this.one("cleaned_version.end_try($1,$2,$3)", [proposalId, tryId, nextSeconds]);
  }

  /** One AI answer, the moment it is received, with the sends it took and its charge: a restart never buys it again. */
  recordPartAnswer(input: Readonly<{ proposalId: string; callKey: string; sends: number; spentMicros: number; content: SealedCleanedText }>): Promise<"RECORDED" | "ALREADY" | "NOT_OPEN"> {
    return this.one("cleaned_version.record_part_answer($1,$2,$3,$4,$5::jsonb,$6)", [input.proposalId, input.callKey, input.sends, input.spentMicros,
      JSON.stringify(input.content.envelope), input.content.attestation]);
  }

  /** Sends that brought nothing to use; `uselessAnswers` of them an AI did answer. False: the proposal is over. */
  noteUnanswered(proposalId: string, sends: number, uselessAnswers: number, spentMicros: number): Promise<boolean> {
    return this.one("cleaned_version.note_unanswered($1,$2,$3,$4)", [proposalId, sends, uselessAnswers, spentMicros]);
  }

  /** The end of the preparing. READY and INCOMPLETE carry the sealed version; the other outcomes carry nothing, and never mean "publish". */
  finish(proposalId: string, result: Readonly<{ outcome: "READY" | "INCOMPLETE"; content: SealedCleanedText }>
    | Readonly<{ outcome: "NOTHING_TO_CHANGE" | "CANNOT" | "FOR_THE_TEAM" }>): Promise<"STORED" | "NOT_OPEN"> {
    const content = "content" in result ? result.content : null;
    return this.one("cleaned_version.finish($1,$2,$3::jsonb,$4)", [proposalId, result.outcome, content === null ? null : JSON.stringify(content.envelope),
      content?.attestation ?? null]);
  }

  readCurrent(runId: string): Promise<CleanedVersionCurrent | null> {
    return this.one("cleaned_version.read_current($1)", [runId]);
  }

  /** `refused` null: the person's own words passed, and their yes stands. */
  recordWordsResult(input: Readonly<{ proposalId: string; answerId: string; refused: readonly CleanedVersionRefusal[] | null; calls: number; sends: number;
    spentMicros: number }>): Promise<"ACCEPTED" | "REFUSED" | "NOT_OPEN"> {
    return this.one("cleaned_version.record_words_result($1,$2,$3::jsonb,$4,$5,$6)", [input.proposalId, input.answerId,
      input.refused === null ? null : JSON.stringify(input.refused), input.calls, input.sends, input.spentMicros]);
  }

  /** `copyDigest`: of the copy as it is now. True: the kept proposal was for another one, and its texts are gone. */
  markOutOfDate(runId: string, copyDigest: string): Promise<boolean> {
    return this.one("cleaned_version.mark_out_of_date($1,$2)", [runId, copyDigest]);
  }

  /** Asked before a page's key is made. `copyDigest`: of the debate's copy now; `cleanedDigest`: of the copy about to go public. */
  mayPublish(proposalId: string, copyDigest: string, cleanedDigest: string): Promise<boolean> {
    return this.one("cleaned_version.may_publish($1,$2,$3)", [proposalId, copyDigest, cleanedDigest]);
  }

  /**
   * On the client of the transaction that publishes, after its publish and before its COMMIT. It throws (55000 CLEANED_VERSION_NOT_PUBLISHABLE)
   * unless the person said yes to exactly this copy and the debate has not moved: roll back then, and nothing is public.
   */
  async markPublished(input: Readonly<{ proposalId: string; publicationRef: string; copyDigest: string; cleanedDigest: string;
    /** Which places were changed and by whom, sealed with the page's own cipher. */
    mark: CryptoEnvelope }>): Promise<void> {
    await this.pool.query("SELECT cleaned_version.mark_published($1,$2,$3,$4,$5::jsonb)", [input.proposalId, input.publicationRef, input.copyDigest,
      input.cleanedDigest, JSON.stringify(input.mark)]);
  }

  /** One page of the tidying; `last` starts the next one, null at the end. */
  settle(after: string | null, limit: number): Promise<Readonly<{ moved: number; last: string | null }>> {
    return this.one("cleaned_version.settle($1,$2)", [after, limit]);
  }

  /** Null: none, or it is not theirs to read. */
  readOwn(ownerRef: string, runId: string): Promise<CleanedVersionOwn | null> {
    return this.pool.query<{ value: CleanedVersionOwn | null }>("SELECT cleaned_version.read_own($1,$2) AS value", [ownerRef, runId])
      .then((read) => read.rows[0]?.value ?? null);
  }

  /** Of these debates of theirs (at most 256), those with a version that waits for their answer. */
  readOwnList(ownerRef: string, runIds: readonly string[]): Promise<readonly string[]> {
    return this.one("cleaned_version.read_own_list($1,$2::uuid[])", [ownerRef, [...runIds]]);
  }

  /** `answerId`: chosen by the caller for one press, so the same press sent twice is one answer; own words are sealed under it. */
  answerOwn(input: Readonly<{ ownerRef: string; runId: string; proposalId: string; answerId: string; copyDigest: string; answer: CleanedVersionAnswer }>): Promise<CleanedVersionAnswered> {
    const { answer } = input;
    const words = answer.kind === "OWN_WORDS" ? answer.words : null;
    return this.one("cleaned_version.answer_own($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9)", [input.ownerRef, input.runId, input.proposalId, input.answerId,
      answer.kind, input.copyDigest, answer.kind === "KEPT_PRIVATE" ? null : answer.cleanedDigest, words === null ? null : JSON.stringify(words.envelope),
      words?.attestation ?? null]);
  }

  /** The sealed mark of a page that is public now; null when it was published as it was, or is not public. */
  readPublicMark(publicationRef: string): Promise<CryptoEnvelope | null> {
    return this.one("cleaned_version.read_public_mark($1)", [publicationRef]);
  }
}

/** The mark functions 0301 adds beside 0276's (apps/api live/marks.ts LiveMarksBeside): a proposal that moves reaches the open pages. */
export const CLEANED_VERSION_LIVE_MARKS = Object.freeze({ list: "cleaned_version.read_list_marks", debate: "cleaned_version.read_debate_marks" });
