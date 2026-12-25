import type { Pool, PoolClient } from "pg";
import type { CryptoEnvelope } from "@debateai/crypto";
import { writeAnswerVersion, type EndGameParts } from "./end-game-parts.js";
import type { MainAnswerUpdateRecord, MainAnswerUpdateRead, PathClimbNext, PathLineEntry, PathUpdateCauseKind, PathUpdateKind, PathUpdateRecord, PathUpdateTurnRead } from "./tree-updates.js";
import type { PieceSettingsVersion, WebSealed } from "./web-evidence.js";
import type { RefusalRecord } from "./public-debates.js";

/**
 * The public tree (migration 0147; plan 2026-10-31-r22-owner-changes decisions 13 and 22), through 0147's definers only. Every dig on a public
 * debate, the author's too, lives on the PUBLICATION (0137's identity.public_contribution), never in an investigation: an investigation goes with its
 * first author's account. `PostgresPublicTreeRepository` runs on the API's own pool (debateai_billing_runtime); `PostgresPublicTreeRunnerRepository`
 * on the runner's pool, whose `tree` side has the shape path-climb.ts asks of `PostgresTreeUpdateRunnerRepository`, with the public tree's rule: the
 * debate above may have no key left. `PostgresPublicPageRepository` is the API's sweep, and its anonymous read. Since 0171 (the security review, F5)
 * the readers, listers, marks and page writers here that take no owner need the cross-account marker (debateai_rls_all_accounts), which the runner,
 * the scheduler and the API's system pool outside a request hold and the API's request login does not, and so do the runner's writers and turns of
 * a public dig and the page sweep's report check: each class says which it needs. `readLine` (the API's own dig rewrite read too) and `readReports`
 * (the public page's read) stay debateai_runtime's, which the API's roles inherit.
 */
type Executor = Pick<Pool, "query"> | PoolClient;
export * from "./dig-attempts.js";

/** What seals the runner's copy of the public page, the carrier the API and the runner both name. */
export const PUBLIC_MATERIAL_CARRIER = "identity.public_material" as const;
export const PUBLIC_DIG_INPUT_CARRIER = "identity.public_dig_input" as const;
export const PUBLIC_ANSWER_UPDATE_CARRIER = "identity.public_answer_update" as const;
export const PUBLIC_REPORT_CARRIER = "identity.public_report" as const;
/**
 * V4 start step, Task 56h-port: the mark of a run made only to carry its owner's report of a public debate (0167's fourth carrier), in its
 * core.run.depth_params and envelope_basis: { public_report_carrier: <the debate's public reference> }. No debate is ever run on it (no work item; no
 * envelope parses from the mark), the person's debate list leaves it out (packages/serve), and their data export lists it as a report run.
 */
export const PUBLIC_REPORT_CARRIER_MARK = "public_report_carrier" as const;

export type PublicDigParentRead = Readonly<{ root_run_id: string; parent_run_id: string; level: number; writing: boolean }>;
export type PublicTreeJoinOutcome = "JOINED" | "ALREADY" | "NOT_OWNED" | "NOT_PUBLIC" | "PARENT_PRIVATE" | "CONFLICT" | "TOO_DEEP";
/**
 * 0202 and 0297: a card under a public debate's main question that is not free. DIGGING: a dig on it, alone or with other cards, has no decided
 * result yet, or a Start holds it; DUG: a dig on it was allowed and its path is on the page, or about to be (its copy not written yet, and not
 * given up on).
 */
export type PublicCardTaken = "DIGGING" | "DUG";
/** What 0302's function says of one card, or of one open point of the page's answer. */
export type PublicCardState = "FREE" | PublicCardTaken;
/**
 * 0297: what is known of a public debate's cards, by their paths' references. `taken`: the state of every card that is not free. `arriving`:
 * the DUG ones whose path is not on the page yet. `joined`: beside each row of the page that a dig of several cards wrote, by the row's public
 * reference (`PublicPageUpdateRead.update_id`), that dig's cards, the one that names its path first.
 */
export type PublicCardsRead = Readonly<{ taken: ReadonlyMap<string, PublicCardTaken>; arriving: ReadonlySet<string>; joined: ReadonlyMap<string, readonly string[]> }>;
export type PublicCardsHold = Readonly<{ outcome: "HELD" }> | Readonly<{ outcome: "NOT_PUBLIC" }>
  | Readonly<{ outcome: "CARD_TAKEN"; cardRef: string; state: PublicCardTaken }>;

/** How the reference of a path dug from an open point of no path begins (the contract's PUBLIC_ADDED_PATH_PREFIX and PUBLIC_OPEN_POINT_PLACE). */
const POINT_REF_PREFIX = "added:op:";
/** The one open point a dig is on, or null: its references are cards. An open point comes alone, and 0297 knows no such reference. */
const pointOf = (positionRefs: readonly string[]): string | null =>
  positionRefs.length === 1 && positionRefs[0]!.startsWith(POINT_REF_PREFIX) ? positionRefs[0]! : null;

/**
 * 0297 and 0303: every card and every open point of a public debate that is not free, and which rows of its page a dig of several cards wrote; null
 * when the debate is not public now. On debateai_runtime, as the public page's own readers, so on any login of the API.
 */
export async function readPublicCards(pool: Executor, publicationRef: string): Promise<PublicCardsRead | null> {
  type Taken = readonly Readonly<{ card: string; state: "DIGGING" | "ARRIVING" | "DUG" }>[];
  type Read = Readonly<{ cards: Taken; joined: Readonly<Record<string, readonly string[]>> }>;
  const row = (await pool.query<{ cards: Read | null; points?: Taken | null }>(
    "SELECT identity.read_public_cards($1) AS cards, identity.read_public_points($1) AS points", [publicationRef])).rows[0];
  const read = row?.cards ?? null;
  if (read === null) return null;
  const taken = [...read.cards, ...(row?.points ?? [])];
  return Object.freeze({
    taken: new Map(taken.map((one) => [one.card, one.state === "DIGGING" ? "DIGGING" as const : "DUG" as const])),
    arriving: new Set(taken.filter((one) => one.state === "ARRIVING").map((one) => one.card)), joined: new Map(Object.entries(read.joined)) });
}
export type PublicReportOpened = Readonly<{
  outcome: "OPENED" | "WRITING" | "ONGOING" | "NOT_PUBLIC" | "NO_CARRIER"; reportId: string | null; reportVersion: number | null; carrierRunId: string | null;
}>;
export type PublicTreeOfRun = Readonly<{ publication_ref: string; dig_update_id: string | null }>;
/**
 * 0195: one public report version as its debate's owner (or a digger on it) may know it. `state`: NOT_STARTED (opened, its copy never sealed),
 * WRITING, FAILED, CHECKING (written, the page's check has not decided), ON_PAGE, KEPT_OFF (the page's sweep left it off) or TAKEN_OFF (a review
 * keeps it off). `own`: the asking account wrote it. Times as Postgres renders them.
 */
export type PublicReportState = Readonly<{
  report_version: number; state: "NOT_STARTED" | "WRITING" | "FAILED" | "CHECKING" | "ON_PAGE" | "KEPT_OFF" | "TAKEN_OFF";
  requested_at: string; recorded_at: string | null; own: boolean;
}>;

/** 0206: one of the person's own reports the page's check refused, with that check's codes (null when its record is not there). */
export type OwnReportRefusal = RefusalRecord & Readonly<{ report_version: number }>;
/**
 * 0206: the outcome the runner recorded for a report the public page shows: whether its last check left a reservation. Migration 0259's
 * reader also says whether its story was served not checked (`story_not_checked`); absent from 0206's.
 */
export type PublicReportOutcomeRead = Readonly<{ report_version: number; outcome: "READY" | "READY_WITH_RESERVATION"; story_not_checked?: boolean;
  /** Migration 0260's reader: whether its answer was served not checked; absent from 0206's and 0259's. */
  answer_not_checked?: boolean }>;

/** The API's pool (debateai_billing_runtime). */
export class PostgresPublicTreeRepository {
  constructor(private readonly pool: Executor) {}

  async readDigParent(publicationRef: string, digUpdateId: string | null): Promise<PublicDigParentRead | null> {
    return (await this.pool.query<{ parent: PublicDigParentRead | null }>("SELECT identity.read_public_dig_parent($1,$2) AS parent", [publicationRef, digUpdateId])).rows[0]?.parent ?? null;
  }

  async join(input: Readonly<{ ownerRef: string; publicationRef: string; parentRunId: string; childRunId: string; positionRef: string }>):
    Promise<Readonly<{ outcome: PublicTreeJoinOutcome; digLevel: number | null }>> {
    const row = (await this.pool.query<{ outcome: PublicTreeJoinOutcome; dig_level: number | null }>(
      "SELECT outcome,dig_level FROM identity.join_public_tree($1,$2,$3,$4,$5)",
      [input.ownerRef, input.publicationRef, input.parentRunId, input.childRunId, input.positionRef])).rows[0]!;
    return Object.freeze({ outcome: row.outcome, digLevel: row.dig_level });
  }

  /** 0302 (0202's, with an open point of the answer beside the three kinds of card): whether it may be dug; null when the debate is not public now or the reference names none. */
  async readCardState(publicationRef: string, positionRef: string): Promise<PublicCardState | null> {
    return (await this.pool.query<{ state: PublicCardState | null }>("SELECT identity.read_public_point_state($1,$2) AS state", [publicationRef, positionRef])).rows[0]?.state ?? null;
  }

  /** 0297 and 0303: which cards under the debate's main question, and which open points, are not free (`readPublicCards`). */
  async readCards(publicationRef: string): Promise<PublicCardsRead | null> {
    return readPublicCards(this.pool, publicationRef);
  }

  /**
   * 0297: takes every card a dig is about for the run Start makes next (`runId`, chosen here), or none: the first that is not free, with why.
   * Two Starts in the same instant: one has the cards and the other is told. Given back by `releaseCards`, or by the dig's own join.
   * 0303: a dig on one open point of the answer holds that point in the same way.
   */
  async holdCards(input: Readonly<{ ownerRef: string; publicationRef: string; runId: string; positionRefs: readonly string[] }>): Promise<PublicCardsHold> {
    const point = pointOf(input.positionRefs);
    if (point !== null) {
      const held = (await this.pool.query<{ outcome: PublicCardsHold["outcome"]; point_state: PublicCardTaken | null }>(
        "SELECT outcome,point_state FROM identity.hold_public_point($1,$2,$3,$4)", [input.ownerRef, input.publicationRef, input.runId, point])).rows[0]!;
      if (held.outcome !== "CARD_TAKEN") return Object.freeze({ outcome: held.outcome });
      if (held.point_state === null) throw new Error("PUBLIC_CARD_TAKEN_UNNAMED");
      return Object.freeze({ outcome: held.outcome, cardRef: point, state: held.point_state });
    }
    const row = (await this.pool.query<{ outcome: PublicCardsHold["outcome"]; card_ref: string | null; card_state: PublicCardTaken | null }>(
      "SELECT outcome,card_ref,card_state FROM identity.hold_public_cards($1,$2,$3,$4::text[])",
      [input.ownerRef, input.publicationRef, input.runId, [...input.positionRefs]])).rows[0]!;
    if (row.outcome !== "CARD_TAKEN") return Object.freeze({ outcome: row.outcome });
    if (row.card_ref === null || row.card_state === null) throw new Error("PUBLIC_CARD_TAKEN_UNNAMED");
    return Object.freeze({ outcome: row.outcome, cardRef: row.card_ref, state: row.card_state });
  }

  /** 0297: `join` of a dig on one or several cards, all of them recorded with it, the first naming its path; 0303: of a dig on one open point. CARD_TAKEN: no hold, and one is not free. */
  async joinCards(input: Readonly<{ ownerRef: string; publicationRef: string; parentRunId: string; childRunId: string; positionRefs: readonly string[] }>):
    Promise<Readonly<{ outcome: PublicTreeJoinOutcome | "CARD_TAKEN"; digLevel: number | null }>> {
    const point = pointOf(input.positionRefs);
    const row = (await this.pool.query<{ outcome: PublicTreeJoinOutcome | "CARD_TAKEN"; dig_level: number | null }>(
      point === null ? "SELECT outcome,dig_level FROM identity.join_public_cards($1,$2,$3,$4,$5::text[])" : "SELECT outcome,dig_level FROM identity.join_public_point($1,$2,$3,$4,$5)",
      [input.ownerRef, input.publicationRef, input.parentRunId, input.childRunId, point ?? [...input.positionRefs]])).rows[0]!;
    return Object.freeze({ outcome: row.outcome, digLevel: row.dig_level });
  }

  /** 0297 and 0303: a Start that made no contribution gives its cards, or its open point, back. */
  async releaseCards(ownerRef: string, runId: string): Promise<"RELEASED" | "NONE"> {
    const row = (await this.pool.query<{ outcome: "RELEASED" | "NONE"; point?: "RELEASED" | "NONE" }>(
      "SELECT identity.release_public_cards($1,$2) AS outcome, identity.release_public_point($1,$2) AS point", [ownerRef, runId])).rows[0]!;
    return row.point === "RELEASED" ? row.point : row.outcome;
  }

  /**
   * The public copy, sealed under `runId`'s key with PUBLIC_MATERIAL_CARRIER, the material id its binding. Since 0171 it is refused
   * (REQUEST_OWNER_MISMATCH) unless it is a dig's copy keyed by the dig's own run, the connection's own, or a report's copy for a report still
   * open on this publication and carrier that the connection's owner opened.
   */
  async recordMaterial(materialId: string, runId: string, publicationRef: string, kind: "DIG" | "REPORT", sealed: WebSealed): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" }>(
      "SELECT identity.record_public_material($1,$2,$3,$4,$5::jsonb,$6) AS outcome",
      [materialId, runId, publicationRef, kind, JSON.stringify(sealed.envelope), sealed.attestation])).rows[0]!.outcome;
  }

  /**
   * 0167 (V4 start step, Task 56h): 0147's press with two more carriers after the dig, both the presser's own: their earlier report's carrier of this
   * debate, else `ownRunId`, a run of theirs made for this report on which no debate ever ran (the database checks both). Null: none handed over.
   */
  async openReport(ownerRef: string, publicationRef: string, reportId: string, free: boolean, ownRunId: string | null = null): Promise<PublicReportOpened> {
    const row = (await this.pool.query<{ outcome: PublicReportOpened["outcome"]; report_id: string | null; report_version: number | null; carrier_run_id: string | null }>(
      "SELECT outcome,report_id,report_version,carrier_run_id FROM identity.open_public_report_own_carrier($1,$2,$3,$4,$5)", [ownerRef, publicationRef, reportId, free, ownRunId])).rows[0]!;
    return Object.freeze({ outcome: row.outcome, reportId: row.report_id, reportVersion: row.report_version, carrierRunId: row.carrier_run_id });
  }

  /**
   * Task 56h-port: the person's own report run of this debate, still theirs and live, on which nothing ran or waits (one a press that lost its race left
   * unused, or the one that carried their earlier report): null when there is none. Read on the API's own login, as the person's debate list is.
   */
  async readOwnReportCarrier(ownerRef: string, publicationRef: string): Promise<string | null> {
    return (await this.pool.query<{ run_id: string }>(
      `SELECT run.run_id FROM core.run AS run
       WHERE core.run_is_owned_by(run.run_id,$1,NULL::text) AND run.depth_params->>'${PUBLIC_REPORT_CARRIER_MARK}' = $2::text
         AND core.run_private_content_is_live(run.run_id)
         AND NOT EXISTS (SELECT 1 FROM core.work_item AS work WHERE work.run_id = run.run_id)
         AND NOT EXISTS (SELECT 1 FROM core.run_wait AS wait WHERE wait.run_id = run.run_id)
       ORDER BY run.created_at_seq DESC LIMIT 1`, [ownerRef, publicationRef])).rows[0]?.run_id ?? null;
  }

  /**
   * 0195's identity.read_public_report_states: each report version of a public debate, oldest first, for its owner or a digger on it, on the
   * request login inside their own request. Null when it is not theirs to ask (another account, no session, a debate not public now).
   */
  async readReportStates(ownerRef: string, publicationRef: string): Promise<readonly PublicReportState[] | null> {
    return (await this.pool.query<{ states: PublicReportState[] | null }>("SELECT identity.read_public_report_states($1,$2) AS states",
      [ownerRef, publicationRef])).rows[0]?.states ?? null;
  }

  /**
   * 0206's identity.read_own_public_report_refusals: the person's own reports on a public debate (they pressed for them) that the page's check
   * kept off the page, each with its check's codes, oldest first; on the request login inside their own request. Empty for anyone else.
   */
  async readOwnReportRefusals(ownerRef: string, publicationRef: string): Promise<readonly OwnReportRefusal[]> {
    return (await this.pool.query<{ refusals: OwnReportRefusal[] }>("SELECT identity.read_own_public_report_refusals($1,$2) AS refusals",
      [ownerRef, publicationRef])).rows[0]?.refusals ?? [];
  }

  async readTreeOfRun(runId: string): Promise<PublicTreeOfRun | null> {
    return (await this.pool.query<{ tree: PublicTreeOfRun | null }>("SELECT identity.read_public_tree_of_run($1) AS tree", [runId])).rows[0]?.tree ?? null;
  }
}

export type PublicMaterialRead = Readonly<{ run_id: string; publication_ref: string; kind: "DIG" | "REPORT"; recorded_at: string; content: CryptoEnvelope }>;
export type PublicDigUnsettled = Readonly<{ dig_run_id: string; finished: boolean }>;
/** 0166: a finished main-answer version 0147 does not hold (0138's, or the page's copy of one an erasure took): ids and a time, never content. */
export type MainAnswerTimeRead = Readonly<{ update_id: string; recorded_at: string; trigger_run_id: string }>;
export type PublicReportUnwritten = Readonly<{
  report_id: string; publication_ref: string; report_version: number; carrier_run_id: string; writer_ref: string | null; free: boolean; requested_at: string;
}>;
export type PublicReportRecord = Readonly<{
  reportId: string; outcome: "READY" | "READY_WITH_RESERVATION" | "FAILED"; storyOutcome: "READY" | "READY_WITH_RESERVATION" | "FAILED" | null; failureCode: string | null;
  fingerprint: string | null; ladderStep: number | null; leftOut: number | null; answerRounds: number | null; storyRounds: number | null;
  writerLineage: Readonly<Record<string, unknown>> | null; checkerLineage: Readonly<Record<string, unknown>> | null; artifactRefs: readonly string[]; spentMicros: number;
  /** Under the CARRIER's run key, bound to the report id; null on a FAILED one. */
  content: WebSealed | null;
  /** Migration 0259: the code that kept the story's checker from ever being asked, when the story is served not checked; else null or absent. */
  storyNotChecked?: string | null;
  /** Migration 0260: the same for the answer (then the row names no checker); else null or absent. */
  answerNotChecked?: string | null;
}>;
const lineage = (value: Readonly<Record<string, unknown>> | null): string | null => value === null ? null : JSON.stringify(value);

/**
 * The runner's pool. `takeTurn`...`readClimbNext` are what path-climb.ts's `ports.tree` asks. Every method but `readLine` (debateai_runtime, the
 * API's own dig rewrite read's too, which since 0171 hands a request only the rows of the connection's own runs) needs the cross-account marker
 * (debateai_rls_all_accounts), which the runner, the scheduler and the API's system pool outside a request hold and the API's request login does not
 * (0171): the public dig's input, turns, copies and report, and the sweeps' readers, listers and marks.
 */
export class PostgresPublicTreeRunnerRepository {
  constructor(private readonly pool: Executor) {}

  async readMaterial(materialId: string): Promise<PublicMaterialRead | null> {
    return (await this.pool.query<{ material: PublicMaterialRead | null }>("SELECT identity.read_public_material($1) AS material", [materialId])).rows[0]?.material ?? null;
  }

  /** The dig's own paths, once, sealed by the caller under its key, the run id its binding. */
  async recordDigInput(runId: string, workItemId: string, sealed: WebSealed): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" }>(
      "SELECT identity.record_public_dig_input($1,$2,$3::jsonb,$4) AS outcome", [runId, workItemId, JSON.stringify(sealed.envelope), sealed.attestation])).rows[0]!.outcome;
  }

  async readDigInput(runId: string): Promise<Readonly<{ work_item_id: string; content: CryptoEnvelope }> | null> {
    return (await this.pool.query<{ input: { work_item_id: string; content: CryptoEnvelope } | null }>("SELECT identity.read_public_dig_input($1) AS input", [runId])).rows[0]?.input ?? null;
  }

  /** 0196: `attempt` 2 or 3 takes a later attempt's turn (identity.take_public_path_turn_attempt, at the end of the line); absent or 1: 0150's. */
  async takeTurn(input: Readonly<{ updateId: string; runId: string; parentRunId: string; positionRef: string; kind: PathUpdateKind;
    climbStep: number; causeKind: PathUpdateCauseKind; causeId: string | null; attempt?: number }>):
    Promise<"TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE"> {
    if (input.attempt !== undefined && input.attempt > 1) {
      return (await this.pool.query<{ outcome: "TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE" }>(
        "SELECT identity.take_public_path_turn_attempt($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome",
        [input.updateId, input.runId, input.parentRunId, input.positionRef, input.kind, input.climbStep, input.causeKind, input.causeId, input.attempt])).rows[0]!.outcome;
    }
    return (await this.pool.query<{ outcome: "TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE" }>(
      "SELECT identity.take_public_path_turn($1,$2,$3,$4,$5,$6,$7,$8) AS outcome",
      [input.updateId, input.runId, input.parentRunId, input.positionRef, input.kind, input.climbStep, input.causeKind, input.causeId])).rows[0]!.outcome;
  }

  async readTurn(updateId: string): Promise<PathUpdateTurnRead | null> {
    return (await this.pool.query<{ turn: PathUpdateTurnRead | null }>("SELECT identity.read_path_update_turn($1) AS turn", [updateId])).rows[0]?.turn ?? null;
  }

  /**
   * Task 57p: 0169's writer, the update's settings version after the content; migration 0260's twin of it, the mark of a public dig's own
   * rewrite served not checked last.
   */
  async record(record: PathUpdateRecord & PieceSettingsVersion): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE" | "NO_TURN" | "WAIT_TURN" | "BASE_MOVED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NO_TURN" | "WAIT_TURN" | "BASE_MOVED" }>(
      "SELECT identity.record_public_path_update_with_check($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12::jsonb,$13::jsonb,$14,$15,$16) AS outcome",
      [record.updateId, record.basedOn?.kind ?? null, record.basedOn?.id ?? null, record.outcome, record.failureCode, record.changed,
        record.fateBefore, record.fateAfter, lineage(record.writerLineage), lineage(record.checkerLineage), record.rounds,
        JSON.stringify(record.artifactRefs), record.content === null ? null : JSON.stringify(record.content.envelope),
        record.content?.attestation ?? null, record.settingsVersion, record.notChecked ?? null])).rows[0]!.outcome;
  }

  /**
   * Every turn of a debate on a public tree, hidden ones marked, whether or not its own key still lives, for a login that holds the cross-account
   * marker (the runner's); in a request, only the rows of the connection's own runs (0171). Null off a live publication's tree.
   */
  async readLine(runId: string): Promise<readonly PathLineEntry[] | null> {
    return (await this.pool.query<{ line: PathLineEntry[] | null }>("SELECT identity.read_public_path_line($1) AS line", [runId])).rows[0]?.line ?? null;
  }

  async readClimbNext(runId: string): Promise<PathClimbNext | null> {
    return (await this.pool.query<{ next: PathClimbNext | null }>("SELECT identity.read_public_climb_next($1) AS next", [runId])).rows[0]?.next ?? null;
  }

  /** Task 57p: 0169's writer, the check's settings version (the dig's, whose run the check was charged to) last. */
  async recordCheckPassed(runId: string, checkRef: string, settingsVersion: number | null): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>("SELECT identity.record_public_check_passed_with_settings($1,$2,$3) AS outcome",
      [runId, checkRef, settingsVersion])).rows[0]!.outcome;
  }

  async readDigsUnsettled(before: Date, limit = 50): Promise<readonly PublicDigUnsettled[]> {
    return (await this.pool.query<{ waiting: PublicDigUnsettled[] }>("SELECT identity.read_public_digs_unsettled($1,$2) AS waiting", [before, limit])).rows[0]!.waiting;
  }

  async readClimbsOwed(limit = 50): Promise<readonly string[]> {
    return (await this.pool.query<{ owed: string[] }>("SELECT identity.read_public_climbs_owed($1) AS owed", [limit])).rows[0]!.owed;
  }

  async markClimbDone(runId: string): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>("SELECT identity.mark_public_climb_done($1) AS outcome", [runId])).rows[0]!.outcome;
  }

  /** The main answer's versions once the root's key is gone, in 0138's shape; each opens under its own `trigger_run_id`. */
  async readGoneAnswers(rootRunId: string): Promise<readonly MainAnswerUpdateRead[]> {
    return (await this.pool.query<{ updates: MainAnswerUpdateRead[] }>("SELECT identity.read_public_answer_updates($1) AS updates", [rootRunId])).rows[0]!.updates;
  }

  /**
   * V4 start step, Task 56g (0166): the root's finished main-answer versions 0147 does not hold, oldest first, whatever the root's state: 0138's,
   * each at its own time, and the page's copies of those an erasure took, each at its copy's time (never earlier than the version's own).
   */
  async readMainAnswerTimes(rootRunId: string): Promise<readonly MainAnswerTimeRead[]> {
    return (await this.pool.query<{ times: MainAnswerTimeRead[] }>("SELECT identity.read_main_answer_times($1) AS times", [rootRunId])).rows[0]!.times;
  }

  /** Task 57p: 0169's writer, the version's settings version last. */
  async recordGoneAnswer(record: MainAnswerUpdateRecord & PieceSettingsVersion & Readonly<{ endGameParts?: EndGameParts }>):
    Promise<Readonly<{ outcome: "RECORDED" | "ALREADY" | "NOT_PUBLIC" | "BASE_MOVED"; answerSeq: number | null }>> {
    const row = await writeAnswerVersion<{ outcome: "RECORDED" | "ALREADY" | "NOT_PUBLIC" | "BASE_MOVED"; answer_seq: number | null }>(this.pool, {
      sql: "SELECT outcome,answer_seq FROM identity.record_public_answer_update_with_settings($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12::jsonb,$13,$14::jsonb,$15,$16)",
      values: [record.updateId, record.triggerRunId, record.rootRunId, record.basedOnUpdateId, record.triggerKind, record.triggerId, record.outcome, record.failureCode,
        lineage(record.writerLineage), lineage(record.checkerLineage), record.rounds, JSON.stringify(record.artifactRefs), record.spentMicros,
        record.content === null ? null : JSON.stringify(record.content.envelope), record.content?.attestation ?? null, record.settingsVersion]
      // The version's text is under the dig's own key here, so its two parts are kept with the dig's run.
    }, record.endGameParts === undefined ? null : { runId: record.triggerRunId, version: record.updateId, ...record.endGameParts });
    return Object.freeze({ outcome: row.outcome, answerSeq: row.answer_seq });
  }

  /** The public reports still to be written, oldest first; a late one (0242) is not here: it is tried from its own due time. */
  async readReportsUnwritten(limit = 20): Promise<readonly PublicReportUnwritten[]> {
    return (await this.pool.query<{ waiting: PublicReportUnwritten[] }>("SELECT identity.read_public_reports_unwritten_v2($1) AS waiting", [limit])).rows[0]!.waiting;
  }

  /**
   * Task 57p: 0169's writer, the report's settings version (its carrier's, whose run its calls were charged to) after the content. Migrations
   * 0259 and 0260: through 0260's writer, 0169's word for word with the code of a story served not checked (its mark kept in 0259's table in
   * the same transaction) and the code of an answer served not checked (on the row).
   */
  async recordReport(record: PublicReportRecord & PieceSettingsVersion): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>(
      "SELECT identity.record_public_report_with_checks($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12::jsonb,$13,$14::jsonb,$15,$16,$17,$18) AS outcome",
      [record.reportId, record.outcome, record.storyOutcome, record.failureCode, record.fingerprint, record.ladderStep, record.leftOut, record.answerRounds, record.storyRounds,
        lineage(record.writerLineage), lineage(record.checkerLineage), JSON.stringify(record.artifactRefs), record.spentMicros,
        record.content === null ? null : JSON.stringify(record.content.envelope), record.content?.attestation ?? null, record.settingsVersion,
        record.storyNotChecked ?? null, record.answerNotChecked ?? null])).rows[0]!.outcome;
  }
}

export type PublicCheckPassed = Readonly<{ dig_run_id: string; publication_ref: string; update_id: string; position_ref: string | null; content: CryptoEnvelope | null; recorded_at: string }>;
export type PublicPageOwed = Readonly<{
  kind: "PATH" | "MAIN_ANSWER"; source_id: string; carrier: string; publication_ref: string; dig_run_id: string; position_ref: string | null; sealed_run_id: string;
  step: number | null; recorded_at: string; fate_before: string | null; content: CryptoEnvelope;
}>;
export type PublicReportOwed = Readonly<{ report_id: string; publication_ref: string; report_version: number; carrier_run_id: string; recorded_at: string; content: CryptoEnvelope }>;
/** 0281: a piece beside a public page's copies: "first", "advice", or the public reference of the version whose piece it is. */
export type PublicResultPieceRead = Readonly<{ piece: string; recorded_at: string; content: CryptoEnvelope }>;
export type PublicReportCopyRead = Readonly<{ report_version: number; recorded_at: string; requested_at: string; writer: string | null; content: CryptoEnvelope }>;

/**
 * The API's sweep and its anonymous read. The sweep's methods (`readChecksPassed`, `readPageOwed`, `readReportsOwed`, `recordReportCopy`,
 * `recordSkip`, `recordReportCheck`, `readFreeOwner`) need the cross-account marker (debateai_rls_all_accounts), which the runner, the scheduler and
 * the API's system pool outside a request hold and the API's request login does not (0171), so they run outside a request; `readReports` (the public
 * page's read) stays debateai_runtime's, which the API's roles inherit. Of 0281's pieces beside the page's copies, `recordResult` (a debate's own
 * two) and `readResult` are debateai_runtime's too: the publish that calls the writer runs on the request login or the system login, both of
 * which hold it. `recordUpdateResult` (an update's piece) is the sweep's, so the marker's.
 */
export class PostgresPublicPageRepository {
  constructor(private readonly pool: Executor) {}

  async readChecksPassed(limit = 50): Promise<readonly PublicCheckPassed[]> {
    return (await this.pool.query<{ waiting: PublicCheckPassed[] }>("SELECT identity.read_public_checks_passed($1) AS waiting", [limit])).rows[0]!.waiting;
  }

  async readPageOwed(limit = 50): Promise<readonly PublicPageOwed[]> {
    return (await this.pool.query<{ owed: PublicPageOwed[] }>("SELECT identity.read_public_page_owed($1) AS owed", [limit])).rows[0]!.owed;
  }

  async readReportsOwed(limit = 20): Promise<readonly PublicReportOwed[]> {
    return (await this.pool.query<{ owed: PublicReportOwed[] }>("SELECT identity.read_public_reports_owed($1) AS owed", [limit])).rows[0]!.owed;
  }

  async recordReportCopy(publicationRef: string, reportVersion: number, reportId: string, content: CryptoEnvelope): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>(
      "SELECT identity.record_public_debate_report($1,$2,$3,$4::jsonb) AS outcome", [publicationRef, reportVersion, reportId, JSON.stringify(content)])).rows[0]!.outcome;
  }

  async readReports(publicationRef: string): Promise<readonly PublicReportCopyRead[]> {
    return (await this.pool.query<{ reports: PublicReportCopyRead[] }>("SELECT identity.read_public_debate_reports($1) AS reports", [publicationRef])).rows[0]!.reports;
  }

  /**
   * 0281: a published debate's own two pieces, each sealed under the publication's key, in one call: its first end game (null: it has none to
   * keep) and its advice flag. RECORDED (a piece was written), ALREADY (the first ones stay) or NOT_FOUND (no such publication, it is not
   * public now, its first copy was purged, or the connection is not its owner's: `ownerRef` in their own request, or a login with the
   * cross-account marker).
   */
  async recordResult(publicationRef: string, ownerRef: string, first: CryptoEnvelope | null, advice: CryptoEnvelope): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>(
      "SELECT identity.record_public_debate_result($1,$2,$3::jsonb,$4::jsonb) AS outcome",
      [publicationRef, ownerRef, first === null ? null : JSON.stringify(first), JSON.stringify(advice)])).rows[0]!.outcome;
  }

  /**
   * 0281: the piece of one later version of the answer, by the version's own id, written before that version goes on the page. NOT_FOUND: the
   * page is not public now, or the version is not one it may show (no allowed contribution on this page caused it, it failed, a review closed
   * it, or its copy was purged). The cross-account marker's alone.
   */
  async recordUpdateResult(publicationRef: string, updateId: string, content: CryptoEnvelope): Promise<"RECORDED" | "ALREADY" | "NOT_FOUND"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_FOUND" }>(
      "SELECT identity.record_public_debate_result_update($1,$2,$3::jsonb) AS outcome", [publicationRef, updateId, JSON.stringify(content)])).rows[0]!.outcome;
  }

  /**
   * 0297: how many cards the dig was made of (1 for one place), which the copy of its path keeps; null when it is on no public debate. The
   * cross-account marker's alone.
   */
  async readDigCardCount(digRunId: string): Promise<number | null> {
    return (await this.pool.query<{ cards: number | null }>("SELECT identity.count_public_dig_cards($1) AS cards", [digRunId])).rows[0]?.cards ?? null;
  }

  /** 0281: the pieces of the versions the page shows, and its advice flag, while the debate is public; none when it has none or is not public now. */
  async readResult(publicationRef: string): Promise<readonly PublicResultPieceRead[]> {
    return (await this.pool.query<{ pieces: PublicResultPieceRead[] | null }>(
      "SELECT identity.read_public_debate_result($1) AS pieces", [publicationRef])).rows[0]?.pieces ?? [];
  }

  /**
   * Whether the debate asked for a thing: a part of an end game is kept with it (0280, whose names outlive its erasure), or its receipt says
   * it writes one, also when its answer came out an ordinary one. The rule the owner's own answer reads by (packages/serve, branches.ts).
   */
  async runHasEndGame(runId: string): Promise<boolean> {
    return (await this.pool.query<{ has: boolean }>(`SELECT core.run_has_end_game($1) OR EXISTS (SELECT 1 FROM core.run AS run
      WHERE run.run_id = $1 AND run.envelope_basis->'shape'->'end_game_attackers' IS NOT NULL) AS has`, [runId])).rows[0]?.has === true;
  }

  /**
   * Whether a part of an end game is kept with the debate, its receipt left out: what a dig on its page writes the whole answer again by, and
   * what the dig's price and the runner ask too (0280). A debate that asked for a thing and got an ordinary answer keeps none.
   */
  async runKeepsEndGame(runId: string): Promise<boolean> {
    return (await this.pool.query<{ has: boolean }>("SELECT core.run_has_end_game($1) AS has", [runId])).rows[0]?.has === true;
  }

  /**
   * 0206: the outcome of each report the public page shows (`readReports`' rows), so a report read from its copy keeps its reservation line.
   * Migration 0260's reader: the same rows, each also saying whether its story and its answer were served not checked.
   */
  async readReportOutcomes(publicationRef: string): Promise<readonly PublicReportOutcomeRead[]> {
    return (await this.pool.query<{ outcomes: PublicReportOutcomeRead[] }>("SELECT identity.read_public_debate_report_outcomes_v3($1) AS outcomes", [publicationRef])).rows[0]!.outcomes;
  }

  async recordSkip(sourceId: string, publicationRef: string, kind: "PATH" | "MAIN_ANSWER" | "REPORT", code: string): Promise<"RECORDED" | "ALREADY"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" }>("SELECT identity.record_public_page_skip($1,$2,$3,$4) AS outcome", [sourceId, publicationRef, kind, code])).rows[0]!.outcome;
  }

  /** The publication check's record of a report (0147's report, never a run: 0081's record would name a debate whose owner wrote nothing). */
  async recordReportCheck(row: Readonly<{ reportId: string; attemptedAt: Date; outcome: string; failureCause: string | null; rules: readonly number[]; partKinds: readonly string[];
    ground: string | null; judgeProviderRef: string | null; judgeModelId: string | null; policyVersion: string; judgeCallCount: number }>): Promise<void> {
    await this.pool.query("SELECT identity.record_public_report_check($1,$2,$3,$4,$5::smallint[],$6::text[],$7,$8,$9,$10,$11)",
      [row.reportId, row.attemptedAt, row.outcome, row.failureCause, [...row.rules], [...row.partKinds], row.ground, row.judgeProviderRef, row.judgeModelId, row.policyVersion, row.judgeCallCount]);
  }

  /** The account a Free debate is published under, while its ask waits. */
  async readFreeOwner(runId: string): Promise<Readonly<{ user_id: string; owner_ref: string }> | null> {
    return (await this.pool.query<{ owner: { user_id: string; owner_ref: string } | null }>("SELECT identity.read_free_debate_owner($1) AS owner", [runId])).rows[0]?.owner ?? null;
  }
}
