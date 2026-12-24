import type { Pool, PoolClient } from "pg";
import type { AuditContextHasher, CryptoEnvelope } from "@debateai/crypto";
import { PostgresPrivateRunErasureRepository, type PrivateRunErasureOutcome } from "./account-erasure.js";
import { writeAnswerVersion, type EndGameParts } from "./end-game-parts.js";

/**
 * A person's private copy of a public debate (migration 0256), through 0256's definers only. One copy per person and public debate holds
 * every dig the person kept to themselves there; on the copy each dig rewrites its path, climbs and writes a new main answer, on the copy
 * only. `PostgresHeldCopyRepository` runs on the API's request login and answers only inside the person's own signed-in request;
 * `PostgresHeldCopyRunnerRepository` on a login that holds the cross-account marker (the runner's); `PostgresHeldCopyExportRepository` on the export worker's login; `PostgresHeldCopyErasureRepository` (0262) on the
 * erasure login, for the copy's one Delete. The package's index does not export them (its bytes are pinned by the migration audit): a
 * caller imports this module directly.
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
/** What a dig's AI reads, sealed again under its key after a review changed the public debate (0265), bound to its own material id. */
export const HELD_COPY_FRESH_MATERIAL_CARRIER = "held_copy.fresh_material" as const;

/** OPEN; UNDER_REVIEW (the public debate is hidden for a review: the copy is closed); TAKEN_DOWN (no longer public: the copy goes). */
export type HeldCopyState = "OPEN" | "UNDER_REVIEW" | "TAKEN_DOWN";
/**
 * A dig of the person's copy as their own reads give it. `parent_update_id` is the page row's own id (0149 keeps it on the server: it is
 * worked out from the digger's run id); it never leaves the server. `parent_public_ref` is that row's public reference (0264), the only
 * name the pages show for it: null when the dig hangs under the debate itself or a dig of the copy, or when the row has no public name.
 */
export type HeldCopyDigRead = Readonly<{
  dig_run_id: string; dig_order: number; parent_kind: "PUBLIC" | "HELD"; parent_run_id: string; parent_update_id: string | null;
  parent_public_ref: string | null; position_ref: string; dig_level: number; holds_private_text: boolean; copy_version: number;
  joined_at: string; finished: boolean;
  /** 0269: made on a part a review removed (or on a dig of the copy so hidden); read at every call, never stored. */
  hidden_by_review?: boolean;
}>;
/** A dig as 0256's read gives it, before 0264's public reference of its parent row is added. */
type HeldCopyDigStored = Omit<HeldCopyDigRead, "parent_public_ref">;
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
} & HeldCopyReviewFacts>;
/**
 * 0269: what a team review did to a copy, for its owner's reads. `hidden_by_review`: how many of its digs are hidden now;
 * `changed_by_review`: a review step that can change text came after its oldest dig was made; for a page closed for good, `closed_at` (when
 * its closure began) and, once its owner was told of that closure, `delete_on` (YYYY-MM-DD: the UTC day of the moment her closed notice
 * was queued plus 30 days and 12 hours; the copy is due at 12:00 UTC that day).
 */
export type HeldCopyReviewFacts = Readonly<{ hidden_by_review?: number; changed_by_review?: boolean; closed_at?: string; delete_on?: string }>;
type OwnHeldCopyStored = Omit<OwnHeldCopy, "digs"> & Readonly<{ digs: readonly HeldCopyDigStored[] }>;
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

  /**
   * What the dig's AI reads, sealed under the dig's key and bound to `materialId`, with the page's text revision read before the page text it
   * was built from (`readOwnTextRevision`), so a review step after that read makes it out of date at once.
   */
  async recordMaterial(ownerRef: string, materialId: string, runId: string, material: Sealed, readAtRevision: number):
    Promise<"RECORDED" | "ALREADY" | "NOT_A_DIG" | "NOT_LIVE" | "TAKEN_DOWN"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_A_DIG" | "NOT_LIVE" | "TAKEN_DOWN" }>(
      "SELECT held_copy.record_material($1,$2,$3,$4::jsonb,$5,$6) AS outcome",
      [ownerRef, materialId, runId, JSON.stringify(material.envelope), material.attestation, readAtRevision])).rows[0]!.outcome;
  }

  /** The page's text revision for the person's own dig of a live copy, read before the page a material is built from; null: no such dig. */
  async readOwnTextRevision(ownerRef: string, runId: string): Promise<number | null> {
    return (await this.pool.query<{ revision: number | null }>("SELECT held_copy.read_own_text_revision($1,$2) AS revision", [ownerRef, runId])).rows[0]!.revision;
  }

  /**
   * 0265: what the dig's AI reads, sealed again under the dig's key from the page as it reads now, once a review changed the page after its
   * newest material. `readAtRevision`: the page's text revision the page was read at (`readOwnNewestMaterial`'s `text_revision`). READ_AGAIN:
   * a review step came after that read, nothing written; NOT_REVIEWED: nothing changed since, nothing written; NO_MATERIAL: it has none yet
   * (`recordMaterial` keeps the first); HIDDEN: the debate is under review, nothing written.
   */
  async recordFreshMaterial(ownerRef: string, materialId: string, runId: string, material: Sealed, readAtRevision: number): Promise<HeldCopyFreshMaterialOutcome> {
    return (await this.pool.query<{ outcome: HeldCopyFreshMaterialOutcome }>(
      "SELECT held_copy.record_fresh_material($1,$2,$3,$4::jsonb,$5,$6) AS outcome",
      [ownerRef, materialId, runId, JSON.stringify(material.envelope), material.attestation, readAtRevision])).rows[0]!.outcome;
  }

  /**
   * 0265: the dig's newest material, for the "try again" after a review to compare with the page as it reads now; `reviewed` false means no
   * review since, and no page need be read. Null when none, and outside the person's own request.
   */
  async readOwnNewestMaterial(ownerRef: string, runId: string): Promise<Readonly<{ material_id: string; fresh: boolean; content: CryptoEnvelope; reviewed: boolean;
    text_revision: number }> | null> {
    return (await this.pool.query<{ material: { material_id: string; fresh: boolean; content: CryptoEnvelope; reviewed: boolean; text_revision: number } | null }>(
      "SELECT held_copy.read_own_newest_material($1,$2) AS material", [ownerRef, runId])).rows[0]?.material ?? null;
  }

  /** 0265: the page gives the dig's newest material word for word, as the API found by comparing the two opened. */
  async confirmMaterial(ownerRef: string, runId: string, materialId: string, readAtRevision: number):
    Promise<"CONFIRMED" | "READ_AGAIN" | "NOT_NEWEST" | "NOT_REVIEWED" | "NOT_A_DIG" | "TAKEN_DOWN" | "HIDDEN"> {
    return (await this.pool.query<{ outcome: "CONFIRMED" | "READ_AGAIN" | "NOT_NEWEST" | "NOT_REVIEWED" | "NOT_A_DIG" | "TAKEN_DOWN" | "HIDDEN" }>(
      "SELECT held_copy.confirm_material($1,$2,$3,$4) AS outcome", [ownerRef, runId, materialId, readAtRevision])).rows[0]!.outcome;
  }

  /** The person's live copy of the public debate; null when none, and outside their own request. */
  async readOwnCopy(ownerRef: string, publicationRef: string): Promise<OwnHeldCopy | null> {
    const copy = (await this.pool.query<{ copy: OwnHeldCopyStored | null }>("SELECT held_copy.read_own_copy($1,$2) AS copy", [ownerRef, publicationRef])).rows[0]?.copy ?? null;
    return copy === null ? null : this.withParentRefs(ownerRef, publicationRef, copy);
  }

  /**
   * The copy with each dig's `parent_public_ref` (0264's read_own_parent_refs), asked only when a dig hangs under a public dig's row. A
   * dig the read does not name (joined after it, or a row with no public name) gets null. A read asked for that answers null (the request
   * no longer the person's) throws, HELD_COPY_PARENT_REFS_UNREAD: the copy is then not served, and no material is built from it, rather than
   * one missing the rows that hang under public digs.
   */
  private async withParentRefs(ownerRef: string, publicationRef: string, copy: OwnHeldCopyStored): Promise<OwnHeldCopy> {
    const asked = copy.digs.some((dig) => dig.parent_kind === "PUBLIC" && dig.parent_update_id !== null);
    const read = !asked ? [] : (await this.pool.query<{ refs: Readonly<{ dig_run_id: string; parent_public_ref: string }>[] | null }>(
      "SELECT held_copy.read_own_parent_refs($1,$2) AS refs", [ownerRef, publicationRef])).rows[0]?.refs ?? null;
    if (read === null) throw new Error("HELD_COPY_PARENT_REFS_UNREAD");
    const refs = read;
    const byRun = new Map(refs.map((ref) => [ref.dig_run_id.toLowerCase(), ref.parent_public_ref]));
    return { ...copy, digs: copy.digs.map((dig) => ({ ...dig, parent_public_ref: byRun.get(dig.dig_run_id.toLowerCase()) ?? null })) };
  }

  /**
   * 0264: the public debates the person keeps something private on, for "My questions": ids, states, counts and times, newest activity
   * first, at most 50 (`more` when there are more); null outside their own request.
   */
  async listOwnCopies(ownerRef: string): Promise<OwnHeldCopyList | null> {
    return (await this.pool.query<{ list: OwnHeldCopyList | null }>("SELECT held_copy.list_own_copies($1) AS list", [ownerRef])).rows[0]?.list ?? null;
  }

  /**
   * 0265: of a page of the person's own runs (at most 1,000), those that are digs of a copy of theirs (or reserved for one), each with the
   * public debate it belongs to, by run id in lower case; a stray is not named. Null outside their own request.
   */
  async readOwnCopyDigs(ownerRef: string, runIds: readonly string[]): Promise<ReadonlyMap<string, string> | null> {
    const rows = (await this.pool.query<{ digs: Readonly<{ run_id: string; publication_ref: string }>[] | null }>(
      "SELECT held_copy.read_own_copy_digs($1,$2::uuid[]) AS digs", [ownerRef, [...runIds]])).rows[0]?.digs ?? null;
    return rows === null ? null : new Map(rows.map((row) => [row.run_id.toLowerCase(), row.publication_ref.toLowerCase()]));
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

  /**
   * 0262: the dig's place on the person's copy, decided once before anything is paid for. `parentRef`: the page's public reference of the
   * dig the place belongs to (null for the debate itself or a dig of the copy). `runId`: the id the dig's run will be made with, chosen by
   * the server before the run exists, so the reservation names its run from the start.
   */
  async reserveDig(input: Readonly<{ ownerRef: string; publicationRef: string; parentRunId: string; parentRef: string | null; positionRef: string;
    runId: string }>): Promise<HeldCopyReservation> {
    const row = (await this.pool.query<{ outcome: HeldCopyReservation["outcome"]; reservation_id: string | null; dig_level: number | null }>(
      "SELECT * FROM held_copy.reserve_dig($1,$2,$3,$4,$5,$6)", [input.ownerRef, input.publicationRef, input.parentRunId, input.parentRef, input.positionRef,
        input.runId])).rows[0]!;
    return { outcome: row.outcome, reservationId: row.reservation_id, digLevel: row.dig_level };
  }

  /**
   * 0272: whether a dig could go on the person's copy at this place, with the reservation's own checks and answers but nothing reserved,
   * locked or tidied (for a dig's brief, asked before any AI call). ALLOWED with the level where `reserveDig` would reserve; never BUSY.
   */
  async checkDig(input: Readonly<{ ownerRef: string; publicationRef: string; parentRunId: string; parentRef: string | null; positionRef: string }>):
    Promise<HeldCopyDigCheck> {
    const row = (await this.pool.query<{ outcome: HeldCopyDigCheck["outcome"]; dig_level: number | null }>(
      "SELECT * FROM held_copy.check_dig($1,$2,$3,$4,$5)", [input.ownerRef, input.publicationRef, input.parentRunId, input.parentRef, input.positionRef])).rows[0]!;
    return { outcome: row.outcome, digLevel: row.dig_level };
  }

  /** 0262: after the dig's debate is made, it joins the copy its reservation was decided on (or is kept as a stray of the page). */
  async joinReserved(ownerRef: string, reservationId: string, digRunId: string): Promise<HeldCopyReservedJoin> {
    const row = (await this.pool.query<{ outcome: HeldCopyReservedJoin["outcome"]; copy_id: string | null; dig_order: number | null; dig_level: number | null;
      holds_private_text: boolean | null }>("SELECT * FROM held_copy.join_reserved($1,$2,$3)", [ownerRef, reservationId, digRunId])).rows[0]!;
    return { outcome: row.outcome, copyId: row.copy_id, digOrder: row.dig_order, digLevel: row.dig_level, holdsPrivateText: row.holds_private_text };
  }

  /** 0262: a reservation its Start did not use, gone at once so the copy's Delete does not wait for it. */
  async releaseReservation(ownerRef: string, reservationId: string): Promise<"RELEASED" | "NOT_FOUND" | "RUN_MADE"> {
    return (await this.pool.query<{ outcome: "RELEASED" | "NOT_FOUND" | "RUN_MADE" }>("SELECT held_copy.release_reservation($1,$2) AS outcome", [ownerRef, reservationId])).rows[0]!.outcome;
  }

  /** 0262: the owner's "try again" for a dig of their copy whose work on it ended with something missing. */
  async reopenDig(ownerRef: string, publicationRef: string, runId: string): Promise<HeldCopyReopen> {
    return (await this.pool.query<{ outcome: HeldCopyReopen }>("SELECT held_copy.reopen_dig($1,$2,$3) AS outcome", [ownerRef, publicationRef, runId])).rows[0]!.outcome;
  }

  /** 0262: everything the person keeps private on one public debate, for them only; null when nothing, and outside their own request. */
  async readOwnPage(ownerRef: string, publicationRef: string): Promise<OwnHeldPage | null> {
    const page = (await this.pool.query<{ page: (Omit<OwnHeldPage, "copy"> & Readonly<{ copy: OwnHeldCopyStored | null }>) | null }>(
      "SELECT held_copy.read_own_page($1,$2) AS page", [ownerRef, publicationRef])).rows[0]?.page ?? null;
    if (page === null) return null;
    return { ...page, copy: page.copy === null ? null : await this.withParentRefs(ownerRef, publicationRef, page.copy) };
  }
}

/** 0262's reservation: RESERVED, or why the place cannot be kept on the copy (nothing is paid for then). */
export type HeldCopyReservation = Readonly<{ outcome: "RESERVED" | "NOT_PUBLIC" | "HIDDEN" | "PARENT_UNKNOWN" | "NEWER_THAN_COPY" | "TOO_DEEP" | "BUSY"
    | "HIDDEN_BY_REVIEW";
  reservationId: string | null; digLevel: number | null }>;
/** 0272's check of a dig's place on the copy: ALLOWED, or the reservation's own answer of why not (BUSY is never given). */
export type HeldCopyDigCheck = Readonly<{ outcome: "ALLOWED" | Exclude<HeldCopyReservation["outcome"], "RESERVED" | "BUSY">; digLevel: number | null }>;
/** 0262's join of a reserved dig. */
export type HeldCopyReservedJoin = Readonly<{ outcome: "JOINED" | "ALREADY" | "STRAYED" | "ELSEWHERE" | "NOT_RESERVED" | "NOT_YET" | "GONE" | "NOT_OWNED";
  copyId: string | null; digOrder: number | null; digLevel: number | null; holdsPrivateText: boolean | null }>;
/** 0265's answer to material sealed again after a review. */
export type HeldCopyFreshMaterialOutcome = "RECORDED" | "READ_AGAIN" | "NOT_REVIEWED" | "NO_MATERIAL" | "ALREADY" | "NOT_A_DIG" | "NOT_LIVE" | "TAKEN_DOWN" | "HIDDEN";
export type HeldCopyReopen = "REOPENED" | "NOT_FOUND" | "HIDDEN" | "NOT_ENDED" | "WRITTEN" | "NOT_REOPENABLE" | "NO_MORE" | "RUNNING";
/** Why a dig is kept as a stray of its page (0262). */
export type HeldCopyStrayReason = "COPY_GONE" | "PAGE_TAKEN_DOWN" | "READMITTED";
/** The runner's join of a run owed a place on a copy (0262); NONE: the run belongs to no copy. */
export type HeldCopyBoundJoin = "JOINED" | "ALREADY" | "STRAYED" | "ELSEWHERE" | "NOT_RESERVED" | "NOT_YET" | "GONE" | "NOT_OWNED" | "NONE";
/** How a dig's current round on the copy ended (0262); `ended` false while it runs. */
export type HeldCopyDigEnd = Readonly<{ run_id: string; round: number; ended: boolean; outcome: "WRITTEN" | "PARTLY" | "UNWRITTEN" | null;
  failure_code: string | null; reopenable: boolean; /** 0269: a review hid it; never re-openable while it is. */ hidden_by_review?: boolean }>;
/**
 * The person's private things on one public debate (0262): the copy as 0256 reads it, each dig's end, the strays, the Delete's target. With
 * no copy (only strays or a reserved dig left) on a page closed for good, the page itself says when the closure began (`closed_at`) and, once
 * its owner was told, the deletion day (`delete_on`), as a copy's own read does (HeldCopyReviewFacts).
 */
export type OwnHeldPage = Readonly<{
  copy: OwnHeldCopy | null; ends: readonly HeldCopyDigEnd[]; strays: readonly Readonly<{ run_id: string; reason: HeldCopyStrayReason; recorded_at: string }>[];
  reserved: boolean; delete_target: string | null; page_state: HeldCopyState; closed_at?: string; delete_on?: string;
}>;

/**
 * One public debate the person keeps something private on (0264): LIVE, their copy is there; GONE, only things to delete are left. A GONE
 * entry on a page closed for good says the closure's moment and the deletion day itself (`closed_at`, `delete_on`), as a LIVE entry does.
 */
export type OwnHeldCopyListEntry = Readonly<{
  publication_ref: string; page_state: HeldCopyState; copy: "LIVE" | "GONE"; made_at: string | null; rests_on_at: string | null; dig_count: number;
  running: boolean; waiting: boolean; stray_count: number; left_count: number; last_activity_at: string;
} & HeldCopyReviewFacts>;
/** The person's list (0264): at most 50, newest activity first; `more` when older ones are not listed. */
export type OwnHeldCopyList = Readonly<{ copies: readonly OwnHeldCopyListEntry[]; more: boolean }>;

export type HeldCopyDigForRunner = Readonly<{
  copy_id: string; publication_ref: string; root_run_id: string; owner_ref: string; dig_order: number; parent_kind: "PUBLIC" | "HELD";
  parent_run_id: string; parent_update_id: string | null; position_ref: string; dig_level: number; holds_private_text: boolean;
  copy_version: number; rests_on_seq: number; rests_on_update_id: string | null; rests_on_at: string; state: HeldCopyState; deleted: boolean;
  finished: boolean;
  /** 0269: a review hid the dig (it was made on a part the page no longer shows, or on a dig of the copy so hidden). */
  hidden_by_review?: boolean;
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
  /** 0265: the code that kept a dig's own rewrite's checker from ever being asked (kept, marked not checked); only on its own turn. */
  notChecked?: string | null;
}>;
export type HeldCopyAnswerRecord = Readonly<{
  updateId: string; runId: string; basedOnUpdateId: string | null; triggerId: string; outcome: "READY" | "READY_WITH_RESERVATION" | "FAILED";
  failureCode: string | null; writerLineage: Record<string, unknown> | null; checkerLineage: Record<string, unknown> | null; rounds: number;
  artifactRefs: readonly unknown[]; spentMicros: number; content: Sealed | null;
  /** The version's end game and notebook, sealed under the dig's key as its text is: kept with the version in one statement, or not at all. */
  endGameParts?: EndGameParts;
}>;
type HeldCopyAnswerOutcome = "RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN" | "NO_CAUSE" | "BASE_MOVED" | "HIDDEN" | "REVIEWED";
/** 0262: a dig's current round: 0 its first, 1 to 6 after each re-open (0265); `open` while it has not ended. */
export type HeldCopyRound = Readonly<{ round: number; open: boolean; reopened_at: string | null; first_failed_at: string | null;
  outcome: "WRITTEN" | "PARTLY" | "UNWRITTEN" | null; failure_code: string | null;
  /** 0265: when the copy's page was last put back after a review (null: never); a give-up clock starts no earlier. */
  review_ended_at?: string | null }>;
/**
 * 0265: the dig's newest material (its first, or one sealed again after a review): `fresh` when sealed again (opened as
 * HELD_COPY_FRESH_MATERIAL_CARRIER); `reviewed` when a review changed the page after it, so it is not to be read.
 */
export type HeldCopyNewestMaterial = Readonly<{ material_id: string; recorded_at: string; content: CryptoEnvelope; fresh: boolean; reviewed: boolean }>
  | Readonly<{ material_id: null; dropped: true; reviewed: true }>;
/**
 * 0265: a dig closed cleanly. CLOSED: something was written; ALREADY: nothing was owed; OPEN: the page is open and its material is not out
 * of date; HIDDEN: the debate is under review. `failureCode`: HELD_COPY_PAGE_CLOSED or HELD_COPY_PAGE_REVIEWED; `ended`: its round's end.
 */
export type HeldCopyClose = Readonly<{ outcome: "CLOSED" | "ALREADY" | "OPEN" | "HIDDEN" | "NOT_A_DIG" | "DELETED"; failureCode: string | null;
  ended: "WRITTEN" | "PARTLY" | "UNWRITTEN" | null }>;

/** The runner's: on the cross-account marker. */
export class PostgresHeldCopyRunnerRepository {
  constructor(private readonly pool: Executor) {}

  async readDig(runId: string): Promise<HeldCopyDigForRunner | null> {
    return (await this.pool.query<{ dig: HeldCopyDigForRunner | null }>("SELECT held_copy.read_dig($1) AS dig", [runId])).rows[0]?.dig ?? null;
  }

  /** 0265: the dig's newest material and whether a review made it out of date; null when none, the copy deleted or the page closed for good. */
  /** 0269: a dig whose every material was dropped reads `{ material_id: null, dropped: true, reviewed: true }`. */
  async readNewestMaterial(runId: string): Promise<HeldCopyNewestMaterial | null> {
    return (await this.pool.query<{ material: HeldCopyNewestMaterial | null }>("SELECT held_copy.read_newest_material($1) AS material", [runId])).rows[0]?.material ?? null;
  }

  async readMaterial(runId: string): Promise<Readonly<{ material_id: string; recorded_at: string; content: CryptoEnvelope }> | null> {
    return (await this.pool.query<{ material: { material_id: string; recorded_at: string; content: CryptoEnvelope } | null }>(
      "SELECT held_copy.read_material($1) AS material", [runId])).rows[0]?.material ?? null;
  }

  /** HIDDEN (0265): the debate is under review, nothing written. */
  async recordInput(runId: string, workItemId: string, input: Sealed): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN" | "HIDDEN"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NOT_A_DIG" | "DELETED" | "TAKEN_DOWN" | "HIDDEN" }>(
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

  /** HIDDEN (0265): the debate is under review, no turn taken and none answered ALREADY. REVIEWED: the dig's material is out of date. */
  async takeTurn(turn: HeldCopyTurnTake): Promise<"TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE" | "DELETED" | "TAKEN_DOWN" | "HIDDEN" | "REVIEWED"> {
    return (await this.pool.query<{ outcome: "TAKEN" | "ALREADY" | "CONFLICT" | "NOT_LIVE" | "NOT_A_DIG" | "NO_CAUSE" | "DELETED" | "TAKEN_DOWN" | "HIDDEN" | "REVIEWED" }>(
      "SELECT held_copy.take_turn($1,$2,$3,$4,$5,$6,$7,$8,$9) AS outcome",
      [turn.updateId, turn.runId, turn.parentRunId, turn.positionRef, turn.kind, turn.climbStep, turn.causeKind, turn.causeId, turn.attempt])).rows[0]!.outcome;
  }

  async readTurn(updateId: string): Promise<HeldCopyTurnRead | null> {
    return (await this.pool.query<{ turn: HeldCopyTurnRead | null }>("SELECT held_copy.read_turn($1) AS turn", [updateId])).rows[0]?.turn ?? null;
  }

  /** Through 0265's writer, which takes the mark of a dig's own rewrite served not checked. HIDDEN: the debate is under review, nothing written. */
  async recordUpdate(record: HeldCopyUpdateRecord): Promise<"RECORDED" | "ALREADY" | "NOT_LIVE" | "NO_TURN" | "DELETED" | "TAKEN_DOWN" | "WAIT_TURN" | "BASE_MOVED" | "HIDDEN" | "REVIEWED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_LIVE" | "NO_TURN" | "DELETED" | "TAKEN_DOWN" | "WAIT_TURN" | "BASE_MOVED" | "HIDDEN" | "REVIEWED" }>(
      "SELECT held_copy.record_update_with_check($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12::jsonb,$13::jsonb,$14,$15) AS outcome",
      [record.updateId, record.basedOnKind, record.basedOnId, record.outcome, record.failureCode, record.changed, record.fateBefore, record.fateAfter,
        record.writerLineage === null ? null : JSON.stringify(record.writerLineage), record.checkerLineage === null ? null : JSON.stringify(record.checkerLineage),
        record.rounds, JSON.stringify(record.artifactRefs), record.content === null ? null : JSON.stringify(record.content.envelope),
        record.content?.attestation ?? null, record.notChecked ?? null])).rows[0]!.outcome;
  }

  /** HIDDEN (0265): the debate is under review, nothing written. */
  async recordAnswer(record: HeldCopyAnswerRecord): Promise<Readonly<{ outcome: HeldCopyAnswerOutcome; answerSeq: number | null }>> {
    const row = await writeAnswerVersion<{ outcome: HeldCopyAnswerOutcome; answer_seq: number | null }>(this.pool, {
      sql: "SELECT * FROM held_copy.record_answer($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9,$10::jsonb,$11,$12::jsonb,$13)",
      values: [record.updateId, record.runId, record.basedOnUpdateId, record.triggerId, record.outcome, record.failureCode,
        record.writerLineage === null ? null : JSON.stringify(record.writerLineage), record.checkerLineage === null ? null : JSON.stringify(record.checkerLineage),
        record.rounds, JSON.stringify(record.artifactRefs), record.spentMicros, record.content === null ? null : JSON.stringify(record.content.envelope),
        record.content?.attestation ?? null]
    }, record.endGameParts === undefined ? null : { runId: record.runId, version: record.updateId, ...record.endGameParts });
    return { outcome: row.outcome, answerSeq: row.answer_seq };
  }

  async markFinished(runId: string): Promise<"RECORDED" | "ALREADY" | "NOT_A_DIG" | "DELETED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_A_DIG" | "DELETED" }>("SELECT held_copy.mark_finished($1) AS outcome", [runId])).rows[0]!.outcome;
  }

  /** The digs whose work on their copy a stopped runner still owes, oldest first. */
  async readUnfinished(before: Date, limit: number): Promise<readonly string[]> {
    return (await this.pool.query<{ runs: string[] }>("SELECT held_copy.read_unfinished($1,$2) AS runs", [before, limit])).rows[0]!.runs;
  }

  /** 0262: how the dig's current round ended, with 0256's end mark. */
  async recordEnd(runId: string, outcome: "WRITTEN" | "PARTLY" | "UNWRITTEN", failureCode: string | null): Promise<"RECORDED" | "ALREADY" | "NOT_A_DIG" | "DELETED"> {
    return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "NOT_A_DIG" | "DELETED" }>("SELECT held_copy.record_end($1,$2,$3) AS outcome",
      [runId, outcome, failureCode])).rows[0]!.outcome;
  }

  /** 0262: where a dig stands in its rounds; null when it is no dig of a copy. */
  async readRound(runId: string): Promise<HeldCopyRound | null> {
    return (await this.pool.query<{ round: HeldCopyRound | null }>("SELECT held_copy.read_round($1) AS round", [runId])).rows[0]?.round ?? null;
  }

  /** 0262: the re-opened digs whose round a runner still owes, oldest first. */
  async readReopened(before: Date, limit: number): Promise<readonly string[]> {
    return (await this.pool.query<{ runs: string[] }>("SELECT held_copy.read_reopened($1,$2) AS runs", [before, limit])).rows[0]!.runs;
  }

  /** 0262: when the current round's first failed try happened (written now when none was); null when it is no dig of a live copy. */
  async noteTrouble(runId: string): Promise<Date | null> {
    const at = (await this.pool.query<{ at: Date | null }>("SELECT held_copy.note_trouble($1) AS at", [runId])).rows[0]?.at ?? null;
    return at === null ? null : new Date(at);
  }

  /** 0262: whether a run belongs to a copy (a dig of one, a reserved run, a re-admitted run of either), from those rows only. */
  async isCopyDig(runId: string): Promise<boolean> {
    return (await this.pool.query<{ held: boolean }>("SELECT held_copy.is_copy_dig($1) AS held", [runId])).rows[0]!.held;
  }

  /** 0262: a run owed a place on a copy joins it, or is kept as a stray of its page. */
  async joinBound(runId: string): Promise<HeldCopyBoundJoin> {
    return (await this.pool.query<{ outcome: HeldCopyBoundJoin }>("SELECT held_copy.join_bound($1) AS outcome", [runId])).rows[0]!.outcome;
  }

  /** 0262: the runs still owed a place on a copy, oldest first. */
  async readBound(before: Date, limit: number): Promise<readonly string[]> {
    return (await this.pool.query<{ runs: string[] }>("SELECT held_copy.read_bound($1,$2) AS runs", [before, limit])).rows[0]!.runs;
  }

  /** 0262: the round made progress, so its give-up clock starts again at its next failed try. */
  async clearTrouble(runId: string): Promise<boolean> {
    return (await this.pool.query<{ cleared: boolean }>("SELECT held_copy.clear_trouble($1) AS cleared", [runId])).rows[0]!.cleared;
  }

  /** 0265: the dig closed cleanly when its page is closed for good, or when a review made its material out of date. */
  async closeDig(runId: string): Promise<HeldCopyClose> {
    const row = (await this.pool.query<{ outcome: HeldCopyClose["outcome"]; failure_code: string | null; ended: HeldCopyClose["ended"] }>(
      "SELECT * FROM held_copy.close_dig($1)", [runId])).rows[0]!;
    return { outcome: row.outcome, failureCode: row.failure_code, ended: row.ended };
  }

  /**
   * 0269: at most `limit` pages with live copies settled after a review or a closure: their stale page text dropped, their state recorded,
   * their owners' notices queued.
   */
  async settleCopyPages(limit: number): Promise<Readonly<{ pages: number; dropped: number; queued: number; failures: readonly string[] }>> {
    return (await this.pool.query<{ settled: { pages: number; dropped: number; queued: number; failures: string[] } }>("SELECT held_copy.settle_copy_pages($1) AS settled", [limit])).rows[0]!.settled;
  }

  /** 0265: the digs on pages closed for good still owed their close, oldest first. */
  async readClosedOwed(limit: number): Promise<readonly string[]> {
    return (await this.pool.query<{ runs: string[] }>("SELECT held_copy.read_closed_owed($1) AS runs", [limit])).rows[0]!.runs;
  }

  /** 0265: one runner's hold on a dig for two hours at most. TAKEN; HELD: another runner has it; NOT_A_DIG. */
  async takeDigHold(runId: string, holder: string): Promise<"TAKEN" | "HELD" | "NOT_A_DIG"> {
    return (await this.pool.query<{ outcome: "TAKEN" | "HELD" | "NOT_A_DIG" }>("SELECT held_copy.take_dig_hold($1,$2) AS outcome", [runId, holder])).rows[0]!.outcome;
  }

  /** 0265: the hold given back; true when `holder` held it. */
  async releaseDigHold(runId: string, holder: string): Promise<boolean> {
    return (await this.pool.query<{ released: boolean }>("SELECT held_copy.release_dig_hold($1,$2) AS released", [runId, holder])).rows[0]!.released;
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

/**
 * 0262: the copy's one Delete, on the erasure login: every dig debate of the person's copies of one public debate and every stray of it,
 * marked for deletion under one confirmation (the step-up grant for `runId`, one of those debates), with 0247's prepare for that debate.
 * Everything else is the private debate's own erasure, unchanged: 0247's resume names each other dig debate marked under the same
 * confirmation, and its finalize finishes each one (its key destroyed, its records forgotten), so `PrivateRunErasureCoordinator` runs it
 * with this repository in place of the debate's. RUNNING: a dig of the copy still runs, and nothing was marked or spent. UNDER_REVIEW (0265):
 * the public debate is hidden for a review, and nothing was marked or spent.
 */
export class PostgresHeldCopyErasureRepository extends PostgresPrivateRunErasureRepository {
  constructor(private readonly erasurePool: Pool, auditContext: AuditContextHasher, private readonly publicationRef: string) {
    super(erasurePool, auditContext);
  }

  override async prepare(input: Readonly<{ runId: string; userId: string; ownerRef: string; sessionId: string; grantTokenHash: string }>):
    Promise<Readonly<{ outcome: PrivateRunErasureOutcome; erasureId: string | null; failureCode?: string }>> {
    const row = (await this.erasurePool.query<{ outcome: PrivateRunErasureOutcome; erasure_id: string | null; failure_code: string | null }>(
      "SELECT * FROM erasure_held_copy.prepare_copy_erasure($1,$2,$3,$4,$5,$6)",
      [this.publicationRef, input.runId, input.userId, input.ownerRef, input.sessionId, input.grantTokenHash])).rows[0];
    return Object.freeze({ outcome: row?.outcome ?? "NOT_FOUND", erasureId: row?.erasure_id ?? null,
      ...(row?.failure_code == null ? {} : { failureCode: row.failure_code }) });
  }
}

/** 0269: the kinds of notice a copy's owner is mailed. */
export type CopyNoticeKind = "COPY_CLOSED" | "COPY_PART_CHANGED" | "COPY_OPEN_AGAIN";
export type CopyNoticeClaim = Readonly<{ noticeId: string; claimToken: string }>;
/** What the mail needs: the account's sealed address, the notice's facts, and the page's public reference for the copy's link. */
export type CopyNoticeMail = Readonly<{ userId: string; kind: CopyNoticeKind; happenedAt: string; mailLocale: string; emailCiphertext: CryptoEnvelope;
  publicationRef: string; deleteOn: string | null; hiddenCount: number | null }>;
export type CopyNoticeOutcome = "SENT" | "RETRY" | "DROPPED" | "WAIT";
/** A notice read under its claim: the mail to send, a wait (no try used), or null (nothing to send). */
export type CopyNoticeRead = CopyNoticeMail | Readonly<{ wait: true }> | null;

/** 0269: the API's mail loop for notices to copy owners, on the API's own login. */
export class PostgresCopyNoticeRepository {
  constructor(private readonly pool: Executor) {}

  async claim(limit = 100): Promise<readonly CopyNoticeClaim[]> {
    return (await this.pool.query<{ notice_id: string; claim_token: string }>("SELECT * FROM held_copy.claim_notices($1)", [limit]))
      .rows.map((row) => Object.freeze({ noticeId: row.notice_id, claimToken: row.claim_token }));
  }

  /** Null: the claim ran out, the account is not active, the copy is gone, or the page no longer is as the notice says. */
  async read(claim: CopyNoticeClaim): Promise<CopyNoticeRead> {
    return (await this.pool.query<{ value: CopyNoticeRead }>("SELECT held_copy.read_notice($1::uuid,$2::uuid) AS value", [claim.noticeId, claim.claimToken])).rows[0]?.value ?? null;
  }

  /** False: the claim was no longer live, and nothing changed. */
  async complete(claim: CopyNoticeClaim, outcome: CopyNoticeOutcome): Promise<"DONE" | "GAVE_UP" | null> {
    return (await this.pool.query<{ value: "DONE" | "GAVE_UP" | null }>("SELECT held_copy.complete_notice($1::uuid,$2::uuid,$3) AS value",
      [claim.noticeId, claim.claimToken, outcome])).rows[0]?.value ?? null;
  }
}

/** 0269: what the site's deletion of one copy closed for good answered. */
export type ClosedCopyErasureOutcome = "PREPARED" | "ENDED" | "GONE" | "NOT_DUE" | "RUNNING" | "ACCOUNT_CLOSING" | "CONTENDED" | "FAILED";

/**
 * 0269: the site's deletion of the private copies whose public debate stayed closed for good past their keep days, on the erasure login:
 * each copy's runs marked as 0126 marks a run the site erases (0126's finalize, run by the API's erasure loop, then destroys their keys).
 */
export class PostgresClosedCopyErasureRepository {
  constructor(private readonly pool: Executor) {}

  /**
   * One call: at most `look` candidates after `after` (null: from the oldest), at most one copy deleted. Each row's notice is the cursor
   * for the next call; an ACCOUNT_CLOSING row with no notice comes first on a first call, its code the number of such people.
   */
  async prepare(look: number, after: Readonly<{ at: string; noticeId: string }> | null): Promise<readonly Readonly<{ outcome: ClosedCopyErasureOutcome;
    copyId: string | null; failureCode: string | null; cursor: Readonly<{ at: string; noticeId: string }> | null }>[]> {
    return (await this.pool.query<{ outcome: ClosedCopyErasureOutcome; copy_id: string | null; failure_code: string | null; notice_id: string | null;
      notice_at: string | null }>("SELECT * FROM erasure_held_copy.prepare_closed_copy_erasures($1,$2,$3)", [look, after?.at ?? null, after?.noticeId ?? null])).rows
      .map((row) => Object.freeze({ outcome: row.outcome, copyId: row.copy_id, failureCode: row.failure_code,
        cursor: row.notice_id === null || row.notice_at === null ? null : Object.freeze({ at: row.notice_at, noticeId: row.notice_id }) }));
  }
}
