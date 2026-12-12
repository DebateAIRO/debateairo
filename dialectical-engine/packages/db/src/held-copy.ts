import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";

/**
 * A person's private copy of a public debate (migration 0256), through 0256's definers only. One copy per person and public debate holds
 * every dig the person kept to themselves there; on the copy each dig rewrites its path, climbs and writes a new main answer, on the copy
 * only. `PostgresHeldCopyRepository` runs on the API's request login and answers only inside the person's own signed-in request;
 * `PostgresHeldCopyRunnerRepository` on a login that holds the cross-account marker (the runner's, and the API's system pool for the
 * take-down sweep); `PostgresHeldCopyExportRepository` on the export worker's login. No caller uses them yet, and the package's index
 * does not export them yet (its bytes are pinned by the migration audit): a caller imports this module directly.
 */
type Executor = Pick<Pool, "query"> | PoolClient;
type Sealed = Readonly<{ envelope: CryptoEnvelope; attestation: Buffer }>;

/** A row of the copy's own line, sealed under the key of the dig that wrote it and bound to its update id. */
export const HELD_COPY_LINE_CARRIER = "held_copy.line_update" as const;
/** A main-answer version of the copy, sealed under the key of the dig that wrote it and bound to its update id. */
export const HELD_COPY_ANSWER_CARRIER = "held_copy.answer" as const;
/** A dig's own paths, sealed under its key and bound to its run id. */
export const HELD_COPY_INPUT_CARRIER = "held_copy.input" as const;
/** What a dig's AI reads at Start, sealed under its key and bound to the material id. */
export const HELD_COPY_MATERIAL_CARRIER = "held_copy.material" as const;

/** OPEN; UNDER_REVIEW (the public debate is hidden for a review: the copy is closed); TAKEN_DOWN (no longer public: the copy goes). */
export type HeldCopyState = "OPEN" | "UNDER_REVIEW" | "TAKEN_DOWN";
export type HeldCopyDigRead = Readonly<{
  dig_run_id: string; dig_order: number; parent_kind: "PUBLIC" | "HELD"; parent_run_id: string; parent_update_id: string | null;
  position_ref: string; dig_level: number; holds_private_text: boolean; copy_version: number; joined_at: string; finished: boolean;
}>;
/** A turn of the copy's own line with its row when written, in the shape of 0138's public line. */
export type HeldCopyLineEntry = Readonly<{
  update_id: string; run_id: string; parent_run_id: string; position_ref: string; kind: "CLIMB" | "DIG"; climb_step: number; attempt: number;
  cause_kind: "PATH_UPDATE" | "DIG_SETTLED"; cause_id: string | null; copy_version: number; taken_at: string;
  state: "WRITING" | "READY" | "READY_WITH_RESERVATION" | "FAILED"; changed: boolean | null; based_on_kind: "PAGE" | "HELD" | null;
  based_on_id: string | null; fate_before: string | null; fate_after: string | null; failure_code: string | null;
  writer_lineage: Record<string, unknown> | null; checker_lineage: Record<string, unknown> | null; rounds: number | null;
  artifact_refs: unknown[] | null; recorded_at: string | null; content: CryptoEnvelope | null;
}>;
export type HeldCopyAnswerEntry = Readonly<{
  update_id: string; run_id: string; answer_seq: number; based_on_update_id: string | null; trigger_kind: "PATH_UPDATE"; trigger_id: string;
  outcome: "READY" | "READY_WITH_RESERVATION" | "FAILED"; failure_code: string | null; copy_version: number; recorded_at: string;
  content: CryptoEnvelope | null;
}>;
/** The person's own copy: "this debate is your private copy", as of `rests_on_at`. `line` and `answers` are empty unless OPEN. */
export type OwnHeldCopy = Readonly<{
  copy_id: string; publication_ref: string; root_run_id: string; made_at: string; rests_on_seq: number; rests_on_update_id: string | null;
  rests_on_at: string; version: number; state: HeldCopyState; digs: readonly HeldCopyDigRead[]; line: readonly HeldCopyLineEntry[];
  answers: readonly HeldCopyAnswerEntry[];
}>;
export type HeldCopyJoinOutcome = "JOINED" | "ALREADY" | "NOT_OWNED" | "NOT_PUBLIC" | "HIDDEN" | "CONFLICT" | "NOT_A_DIG" | "NOT_FRESH"
  | "PARENT_UNKNOWN" | "NEWER_THAN_COPY" | "TOO_DEEP" | "NOT_LIVE";
export type HeldCopyJoin = Readonly<{ outcome: HeldCopyJoinOutcome; copyId: string | null; digOrder: number | null; digLevel: number | null;
  holdsPrivateText: boolean | null }>;
export type HeldCopyDelete = Readonly<{ outcome: "DELETED" | "RUNNING" | "NOT_FOUND"; digs: readonly string[] }>;
/** One pick as 0255's writer takes it: the text sealed under the dig's key, its attestation in hex. */
export type HeldCopyPick = Readonly<{ kind: string; suggestion_id: string | null; place: string; author: string; content: CryptoEnvelope; attestation: string }>;

/** The API's: on the request login, inside the person's own signed-in request. */
export class PostgresHeldCopyRepository {
  constructor(private readonly pool: Executor) {}

  /** The dig joins the person's copy of the public debate, made now when there is none. `parentUpdateId`: the page row of a public dig parent. */
  async joinDig(input: Readonly<{ ownerRef: string; publicationRef: string; digRunId: string; parentRunId: string; parentUpdateId: string | null;
    positionRef: string }>): Promise<HeldCopyJoin> {
    const row = (await this.pool.query<{ outcome: HeldCopyJoinOutcome; copy_id: string | null; dig_order: number | null; dig_level: number | null;
      holds_private_text: boolean | null }>("SELECT * FROM held_copy.join_dig($1,$2,$3,$4,$5,$6)",
    [input.ownerRef, input.publicationRef, input.digRunId, input.parentRunId, input.parentUpdateId, input.positionRef])).rows[0]!;
    return { outcome: row.outcome, copyId: row.copy_id, digOrder: row.dig_order, digLevel: row.dig_level, holdsPrivateText: row.holds_private_text };
  }

  /** The dig's picks and Start's decision that nothing was typed; refused (22023) as "nothing typed" for a dig that holds private text. */
  async recordPicks(ownerRef: string, runId: string, picks: readonly HeldCopyPick[], nothingTyped: boolean): Promise<"RECORDED" | "ALREADY" | "NOT_A_DIG" | "NOT_OWNED" | "TAKEN_DOWN"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_A_DIG" | "NOT_OWNED" | "TAKEN_DOWN" }>(
      "SELECT held_copy.record_picks($1,$2,$3::jsonb,$4) AS outcome", [ownerRef, runId, JSON.stringify(picks), nothingTyped])).rows[0]!.outcome;
  }

  /** What the dig's AI reads, sealed under the dig's key and bound to `materialId`. */
  async recordMaterial(ownerRef: string, materialId: string, runId: string, material: Sealed): Promise<"RECORDED" | "ALREADY" | "NOT_A_DIG" | "NOT_LIVE" | "TAKEN_DOWN"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_A_DIG" | "NOT_LIVE" | "TAKEN_DOWN" }>(
      "SELECT held_copy.record_material($1,$2,$3,$4::jsonb,$5) AS outcome",
      [ownerRef, materialId, runId, JSON.stringify(material.envelope), material.attestation])).rows[0]!.outcome;
  }

  /** The person's live copy of the public debate; null when none, and outside their own request. */
  async readOwnCopy(ownerRef: string, publicationRef: string): Promise<OwnHeldCopy | null> {
    return (await this.pool.query<{ copy: OwnHeldCopy | null }>("SELECT held_copy.read_own_copy($1,$2) AS copy", [ownerRef, publicationRef])).rows[0]?.copy ?? null;
  }

  /**
   * The one Delete: the whole copy with every dig on it, its texts and its digs' picks at once. `digs`: the dig runs whose own deletion is
   * still owed (no door deletes them yet; the Delete route must not ship before one exists).
   */
  async deleteCopy(ownerRef: string, publicationRef: string): Promise<HeldCopyDelete> {
    const answer = (await this.pool.query<{ answer: { outcome: HeldCopyDelete["outcome"]; digs: string[] } }>(
      "SELECT held_copy.delete_copy($1,$2) AS answer", [ownerRef, publicationRef])).rows[0]!.answer;
    return { outcome: answer.outcome, digs: answer.digs };
  }
}

export type HeldCopyDigForRunner = Readonly<{
  copy_id: string; publication_ref: string; root_run_id: string; owner_ref: string; dig_order: number; parent_kind: "PUBLIC" | "HELD";
  parent_run_id: string; parent_update_id: string | null; position_ref: string; dig_level: number; holds_private_text: boolean;
  copy_version: number; rests_on_seq: number; rests_on_update_id: string | null; rests_on_at: string; state: HeldCopyState; deleted: boolean;
  finished: boolean;
}>;
export type HeldCopyTurnRead = Readonly<{
  update_id: string; run_id: string; parent_run_id: string; position_ref: string; kind: "CLIMB" | "DIG"; climb_step: number; attempt: number;
  cause_kind: "PATH_UPDATE" | "DIG_SETTLED"; cause_id: string | null; state: "DONE" | "FRONT" | "WAITING"; waiting_for: number;
  base_kind: "PAGE" | "HELD"; base_id: string | null;
}>;
export type HeldCopyTurnTake = Readonly<{ updateId: string; runId: string; parentRunId: string; positionRef: string; kind: "CLIMB" | "DIG";
  climbStep: number; causeKind: "PATH_UPDATE" | "DIG_SETTLED"; causeId: string | null; attempt: number }>;
export type HeldCopyUpdateRecord = Readonly<{
  updateId: string; basedOnKind: "PAGE" | "HELD"; basedOnId: string | null; outcome: "READY" | "READY_WITH_RESERVATION" | "FAILED";
  failureCode: string | null; changed: boolean | null; fateBefore: string; fateAfter: string | null; writerLineage: Record<string, unknown> | null;
  checkerLineage: Record<string, unknown> | null; rounds: number; artifactRefs: readonly unknown[]; content: Sealed | null;
}>;
export type HeldCopyAnswerRecord = Readonly<{
  updateId: string; runId: string; basedOnUpdateId: string | null; triggerId: string; outcome: "READY" | "READY_WITH_RESERVATION" | "FAILED";
  failureCode: string | null; writerLineage: Record<string, unknown> | null; checkerLineage: Record<string, unknown> | null; rounds: number;
  artifactRefs: readonly unknown[]; spentMicros: number; content: Sealed | null;
}>;
export type HeldCopyTakeDown = Readonly<{ outcome: "TAKEN_DOWN" | "NOT_TAKEN_DOWN"; copies: readonly Readonly<{ copy_id: string; owner_ref: string; digs: readonly string[] }>[] }>;

/** The runner's, and the take-down sweep's: on the cross-account marker. */
export class PostgresHeldCopyRunnerRepository {
  constructor(private readonly pool: Executor) {}

  async readDig(runId: string): Promise<HeldCopyDigForRunner | null> {
    return (await this.pool.query<{ dig: HeldCopyDigForRunner | null }>("SELECT held_copy.read_dig($1) AS dig", [runId])).rows[0]?.dig ?? null;
  }

  async readMaterial(runId: string): Promise<Readonly<{ material_id: string; recorded_at: string; content: CryptoEnvelope }> | null> {
    return (await this.pool.query<{ material: { material_id: string; recorded_at: string; content: CryptoEnvelope } | null }>(
      "SELECT held_copy.read_material($1) AS material", [runId])).rows[0]?.material ?? null;
  }

  async recordInput(runId: string, workItemId: string, input: Sealed): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN" }>(
      "SELECT held_copy.record_input($1,$2,$3::jsonb,$4) AS outcome", [runId, workItemId, JSON.stringify(input.envelope), input.attestation])).rows[0]!.outcome;
  }

  async readInput(runId: string): Promise<Readonly<{ work_item_id: string; content: CryptoEnvelope }> | null> {
    return (await this.pool.query<{ input: { work_item_id: string; content: CryptoEnvelope } | null }>("SELECT held_copy.read_input($1) AS input", [runId])).rows[0]?.input ?? null;
  }

  /** The line of the dig's copy, every turn in order; null when it is no dig of a live copy. */
  async readLine(runId: string): Promise<readonly HeldCopyLineEntry[] | null> {
    return (await this.pool.query<{ line: HeldCopyLineEntry[] | null }>("SELECT held_copy.read_line($1) AS line", [runId])).rows[0]?.line ?? null;
  }

  async readAnswers(runId: string): Promise<readonly HeldCopyAnswerEntry[] | null> {
    return (await this.pool.query<{ answers: HeldCopyAnswerEntry[] | null }>("SELECT held_copy.read_answers($1) AS answers", [runId])).rows[0]?.answers ?? null;
  }

  /** Where a climb from this run goes next (a dig of a copy, or a dig on the public page); null at the debate itself. */
  async readClimbNext(runId: string): Promise<Readonly<{ parent_run_id: string; position_ref: string; root_run_id: string; kind: "HELD" | "PUBLIC" }> | null> {
    return (await this.pool.query<{ next: { parent_run_id: string; position_ref: string; root_run_id: string; kind: "HELD" | "PUBLIC" } | null }>(
      "SELECT held_copy.read_climb_next($1) AS next", [runId])).rows[0]?.next ?? null;
  }

  async takeTurn(turn: HeldCopyTurnTake): Promise<"TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE" | "DELETED" | "TAKEN_DOWN"> {
    return (await this.pool.query<{ outcome: "TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE" | "DELETED" | "TAKEN_DOWN" }>(
      "SELECT held_copy.take_turn($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome",
      [turn.updateId, turn.runId, turn.parentRunId, turn.positionRef, turn.kind, turn.climbStep, turn.causeKind, turn.causeId, turn.attempt])).rows[0]!.outcome;
  }

  async readTurn(updateId: string): Promise<HeldCopyTurnRead | null> {
    return (await this.pool.query<{ turn: HeldCopyTurnRead | null }>("SELECT held_copy.read_turn($1) AS turn", [updateId])).rows[0]?.turn ?? null;
  }

  async recordUpdate(record: HeldCopyUpdateRecord): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE" | "NO_TURN" | "DELETED" | "TAKEN_DOWN" | "WAIT_TURN" | "BASE_MOVED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NO_TURN" | "DELETED" | "TAKEN_DOWN" | "WAIT_TURN" | "BASE_MOVED" }>(
      "SELECT held_copy.record_update($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12::jsonb,$13::jsonb,$14) AS outcome",
      [record.updateId, record.basedOnKind, record.basedOnId, record.outcome, record.failureCode, record.changed, record.fateBefore, record.fateAfter,
        record.writerLineage === null ? null : JSON.stringify(record.writerLineage), record.checkerLineage === null ? null : JSON.stringify(record.checkerLineage),
        record.rounds, JSON.stringify(record.artifactRefs), record.content === null ? null : JSON.stringify(record.content.envelope),
        record.content?.attestation ?? null])).rows[0]!.outcome;
  }

  async recordAnswer(record: HeldCopyAnswerRecord): Promise<Readonly<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN" | "NO_CAUSE" | "BASE_MOVED"; answerSeq: number | null }>> {
    const row = (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN" | "NO_CAUSE" | "BASE_MOVED"; answer_seq: number | null }>(
      "SELECT * FROM held_copy.record_answer($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10::jsonb,$11,$12::jsonb,$13)",
      [record.updateId, record.runId, record.basedOnUpdateId, record.triggerId, record.outcome, record.failureCode,
        record.writerLineage === null ? null : JSON.stringify(record.writerLineage), record.checkerLineage === null ? null : JSON.stringify(record.checkerLineage),
        record.rounds, JSON.stringify(record.artifactRefs), record.spentMicros, record.content === null ? null : JSON.stringify(record.content.envelope),
        record.content?.attestation ?? null])).rows[0]!;
    return { outcome: row.outcome, answerSeq: row.answer_seq };
  }

  async markFinished(runId: string): Promise<"RECORDED" | "ALREADY" | "NOT_A_DIG" | "DELETED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_A_DIG" | "DELETED" }>("SELECT held_copy.mark_finished($1) AS outcome", [runId])).rows[0]!.outcome;
  }

  /** The digs whose work on their copy a stopped runner still owes, oldest first. */
  async readUnfinished(before: Date, limit: number): Promise<readonly string[]> {
    return (await this.pool.query<{ runs: string[] }>("SELECT held_copy.read_unfinished($1,$2) AS runs", [before, limit])).rows[0]!.runs;
  }

  /** Every copy of a page no longer public marked and its texts taken; the copies and dig runs still owed their deletion. */
  async takeDown(publicationRef: string): Promise<HeldCopyTakeDown> {
    return (await this.pool.query<{ answer: HeldCopyTakeDown }>("SELECT held_copy.take_down($1) AS answer", [publicationRef])).rows[0]!.answer;
  }
}

export type HeldCopyExport = Readonly<{
  copies: readonly Readonly<{ copy_id: string; publication_ref: string; made_at: string; rests_on_at: string; version: number; deleted_at: string | null;
    digs: readonly Readonly<{ run_id: string; dig_order: number; dig_level: number; parent_kind: "PUBLIC" | "HELD"; position_ref: string;
      holds_private_text: boolean; joined_at: string }>[] }>[];
  line_updates: readonly Readonly<{ update_id: string; run_id: string; copy_id: string; position_ref: string; outcome: string; recorded_at: string; content: CryptoEnvelope | null }>[];
  answers: readonly Readonly<{ update_id: string; run_id: string; copy_id: string; answer_seq: number; outcome: string; recorded_at: string; content: CryptoEnvelope | null }>[];
  inputs: readonly Readonly<{ run_id: string; copy_id: string; recorded_at: string; content: CryptoEnvelope }>[];
}>;

/** The export worker's: the leased export's account's copies and what its digs wrote on them. */
export class PostgresHeldCopyExportRepository {
  constructor(private readonly pool: Executor) {}

  async read(exportId: string, workerId: string): Promise<HeldCopyExport> {
    return (await this.pool.query<{ held: HeldCopyExport }>("SELECT held_copy.read_data_export($1,$2) AS held", [exportId, workerId])).rows[0]!.held;
  }
}
