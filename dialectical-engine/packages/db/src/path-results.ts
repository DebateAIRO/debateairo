import type { Pool } from "pg";
import {
  EndGameSchema, NotebookSchema, PathSettlesSchema, settledTextOf, type EndGame, type Notebook, type PathGapRound, type PathId, type PathOutcome,
  type PathSettles
} from "@debateai/contract";
import { CryptoAuthenticationError, type CryptoEnvelope } from "@debateai/crypto";
import { TypedDomainError } from "@debateai/kernel";
import { endGamePartOf, notebookPartOf, withinPartSize, type AnswerVersionKey } from "./end-game-parts.js";
import { decryptLeasedContentForRun, encryptAttestedContentForRun, prepareLeasedContentEncryptionForRun, withRunContentLease } from "./index.js";

export * from "./end-game-parts.js";

/**
 * A path debate's results per path (migration 0160; V4 start step, spec 2026-11-03 §2.7, §4.3), through 0160's six definers only, on the
 * runner's pool (debateai_runtime): which root argued each chosen path (ids and codes only), each path's answer so far and the debate's gap
 * round, the last two sealed under the debate's own run key inside withRunContentLease and opened through prepareLeasedContentEncryptionForRun.
 * Stage 1 "one answer" (migration 0280, through its definers): each answer version's end game and the notebook it was written from, sealed the
 * same way as two parts, both written in one statement (`recordEndGame` the first answer's; a later version's by that version's own writer,
 * end-game-parts.ts), once per version.
 *
 * Carriers (packages/crypto CONTENT_CARRIERS), each checked by its table's attestation guard: `core.path_outcome` bound to the path id
 * ("b1", …), `core.path_gap_round` bound to the run id, `core.path_result_part` bound to the part's name. A run without content encryption
 * keeps no sealed row: the writers refuse with PATH_RESULTS_NOT_SEALED and call nothing. An erased debate answers RUN_ERASED to every write
 * and reads as nothing.
 * What 0160's readers read is not parsed here: callers parse it against the contract. An end game and a notebook are parsed here: a stored
 * one that does not open or does not parse reads as none.
 *
 * THE WAY BACK (0280's `core.path_result_part`, bound to its part): the release before reads 0160's answer so far and 0136's report
 * strictly, so nothing it does not know is ever written there. What a result debate's path settles (`PathOutcome.settled`) is kept in
 * its own part ("settled:b1"), written in the SAME statement as the path's 0160 row, which holds the answer so far without it; every
 * read here puts it back (`readPathOutcomes`), so the code of this release reads the outcome as it was written. Stage 2 keeps the same item by
 * item (`PathOutcome.settles`) in that one part, beside its text, and only when the text is the items' own (`settledTextOf`): one thing, said
 * once. A release that knows no items reads the part's text alone; a path without items writes the very part it always wrote. The end game a
 * private report's answer was told of is kept as the part "report:<report id>" (`writeReportWithEndGame`, `readReportEndGames`), never in the
 * report.
 */
export const PATH_RESULT_CARRIERS = Object.freeze({ outcome: "core.path_outcome", gapRound: "core.path_gap_round",
  part: "core.path_result_part" } as const);

/** The part that keeps what path `pathId` settles for the result. */
export const settledPartOf = (pathId: PathId): string => `settled:${pathId}`;
const SETTLED_PART = /^settled:(b[1-8])$/u;
const REPORT_PART = /^report:([0-9a-f-]{36})$/u;

export type PathResultWrite = "INSERTED" | "ALREADY_PRESENT" | "REPOINTED" | "RUN_ERASED";
export type PathRootInForce = Readonly<{ pathId: PathId; rootIndex: number; rootNodeId: string; maker: string; stale: boolean }>;

/**
 * How often this copy of the debate began again (`turn`), and what tells whether it can begin again after this one, as the rule of the
 * automatic retry and of Continue reads it (packages/battery `runMayBeTriedAgain`). `failedContinues` null: the debate has no owner.
 */
export type EndGameTurn = Readonly<{ turn: number; retried: boolean; reopened: boolean; failedContinues: number | null }>;

export interface PathResultsStore {
  writePathRoot(input: Readonly<{ runId: string; pathId: PathId; rootIndex: number; rootNodeId: string; maker: string }>): Promise<PathResultWrite>;
  /** In force, by root_index. */
  readPathRoots(runId: string): Promise<readonly PathRootInForce[]>;
  recordPathOutcome(input: Readonly<{ runId: string; pathId: PathId; outcome: PathOutcome }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED">;
  readPathOutcomes(runId: string): Promise<ReadonlyMap<PathId, PathOutcome>>;
  recordPathGapRound(input: Readonly<{ runId: string; roundCount: number; round: PathGapRound }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED">;
  readPathGapRound(runId: string): Promise<Readonly<{ roundCount: number; round: PathGapRound }> | null>;
  /** An answer version's end game and its notebook, both or neither, once: RECORDED, ALREADY (the first stay) or RUN_ERASED. */
  recordEndGame(input: Readonly<{ runId: string; version: AnswerVersionKey; endGame: EndGame; notebook: Notebook }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED">;
  /** Null when the version has none, the debate is erased, or the stored value does not open or parse. */
  readEndGame(runId: string, version: AnswerVersionKey): Promise<EndGame | null>;
  /** As `readEndGame`, for the notebook. */
  readNotebook(runId: string, version: AnswerVersionKey): Promise<Notebook | null>;
  /** How often this copy of the debate began again (its newest task's retries and re-openings; 0 when it has no task), and whether it can again. */
  readEndGameTurn(runId: string): Promise<EndGameTurn>;
}

type RootRow = Readonly<{ path_id: PathId; root_index: number; root_node_id: string; maker: string; stale: boolean }>;
type OutcomeRow = Readonly<{ path_id: PathId; state: PathOutcome["state"]; content: CryptoEnvelope }>;
type GapRoundRow = Readonly<{ round_count: number; content: CryptoEnvelope }>;
type PartRow = Readonly<{ part: string; content: CryptoEnvelope }>;
/** A path's 0160 row and its settled part, in one statement: the part is written only when the row is (RECORDED), so both or neither. */
const OUTCOME_WITH_SETTLED_SQL = "WITH written AS MATERIALIZED (SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome) "
  + "SELECT written.outcome, CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($1,$6,$7::jsonb,$8) END AS part FROM written";
/** A version's two parts in one statement: the notebook is written only when the end game is (RECORDED), so both or neither. */
const END_GAME_SQL = "WITH end_game AS MATERIALIZED (SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome) SELECT end_game.outcome, "
  + "CASE WHEN end_game.outcome = 'RECORDED' THEN core.record_path_result_part($1,$5,$6::jsonb,$7) END AS notebook FROM end_game";
/** One part by its kind and its whole name, so no other version's is handed over; no row when it is not there or the debate is erased. */
const PART_SQL = "SELECT part.value->'content' AS content FROM jsonb_array_elements(core.read_path_result_parts($1,$2)) AS part WHERE part.value->>'part' = $3";

/** What the settled part of a path holds; without items, its text alone. */
type SettledPart = Readonly<{ settled: string; settles?: PathSettles }>;

const notSealed = (): TypedDomainError =>
  new TypedDomainError("PATH_RESULTS_NOT_SEALED", "A debate without content encryption keeps no path outcome or gap round");

/** A part that is kept but does not open, or does not read as what it is: read as none, and the log is told which one, never a text. */
function unreadPart(runId: string, part: string): null {
  console.warn(JSON.stringify({ kind: "END_GAME_PART_UNREAD", run_id: runId, part }));
  return null;
}

/** The lease's and the definers' word for a debate whose private content is gone (0040). */
function isErased(error: unknown): boolean {
  if (error instanceof TypedDomainError) return error.code === "PRIVATE_CONTENT_ERASED";
  return typeof error === "object" && error !== null
    && (error as { readonly code?: unknown }).code === "55000"
    && (error as { readonly message?: unknown }).message === "PRIVATE_CONTENT_ERASED";
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export class PostgresPathResultsRepository implements PathResultsStore {
  constructor(private readonly pool: Pool) {}

  /** An erasure that commits between the writer's liveness check and its insert is refused by 0040's barrier: RUN_ERASED too. */
  async writePathRoot(input: Readonly<{ runId: string; pathId: PathId; rootIndex: number; rootNodeId: string; maker: string }>): Promise<PathResultWrite> {
    try {
      return (await this.pool.query<{ outcome: PathResultWrite }>("SELECT core.write_path_root($1,$2,$3,$4,$5) AS outcome",
        [input.runId, input.pathId, input.rootIndex, input.rootNodeId, input.maker])).rows[0]!.outcome;
    } catch (error) {
      if (isErased(error)) return "RUN_ERASED";
      throw error;
    }
  }

  async readPathRoots(runId: string): Promise<readonly PathRootInForce[]> {
    const rows = (await this.pool.query<{ roots: RootRow[] | null }>("SELECT core.read_path_roots($1) AS roots", [runId])).rows[0]?.roots ?? null;
    if (rows === null) return Object.freeze([]);
    return Object.freeze(rows.map((row) => Object.freeze({ pathId: row.path_id, rootIndex: row.root_index, rootNodeId: row.root_node_id,
      maker: row.maker, stale: row.stale })));
  }

  async recordPathOutcome(input: Readonly<{ runId: string; pathId: PathId; outcome: PathOutcome }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    const { settled, settles, ...withoutSettled } = input.outcome;
    if (settles !== undefined && settled !== settledTextOf(settles)) {
      throw new TypedDomainError("PATH_SETTLES_TEXT_MOVED", "What a path settled is kept only with the text its own items give");
    }
    if (settled !== undefined) {
      return this.#recordOutcomeWithSettled(input.runId, input.pathId, withoutSettled, { settled, ...(settles === undefined ? {} : { settles }) });
    }
    return this.#sealed(input.runId, PATH_RESULT_CARRIERS.outcome, input.pathId, input.outcome, (content, attestation) =>
      this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
        [input.runId, input.pathId, input.outcome.state, JSON.stringify(content), attestation]));
  }

  /** The 0160 row without what the path settles, and the path's settled part, both sealed, written in one statement (both or neither). */
  async #recordOutcomeWithSettled(runId: string, pathId: PathId, outcome: Omit<PathOutcome, "settled" | "settles">, kept: SettledPart)
    : Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    try {
      return await withRunContentLease(this.pool, [runId], async () => {
        const row = await encryptAttestedContentForRun(this.pool, runId, PATH_RESULT_CARRIERS.outcome, pathId, outcome);
        const part = await encryptAttestedContentForRun(this.pool, runId, PATH_RESULT_CARRIERS.part, settledPartOf(pathId), kept);
        if (row === null || part === null) throw notSealed();
        return (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>(OUTCOME_WITH_SETTLED_SQL, [runId, pathId, outcome.state,
          JSON.stringify(row.envelope), row.attestation, settledPartOf(pathId), JSON.stringify(part.envelope), part.attestation])).rows[0]!.outcome;
      });
    } catch (error) {
      if (isErased(error)) return "RUN_ERASED";
      throw error;
    }
  }

  /**
   * Every path's answer so far, opened under the debate's key, each with what it settles put back from its part (a part that does not
   * read as one is left out; items that do not read, or give another text than the one beside them, are left out alone and logged by the part's
   * name); empty when it keeps none or is erased.
   */
  async readPathOutcomes(runId: string): Promise<ReadonlyMap<PathId, PathOutcome>> {
    const read = (await this.pool.query<{ outcomes: OutcomeRow[] | null; parts?: PartRow[] | null }>(
      "SELECT core.read_path_outcomes($1) AS outcomes, core.read_path_result_parts($1,'settled') AS parts", [runId])).rows[0];
    const rows = read?.outcomes ?? null;
    if (rows === null || rows.length === 0) return new Map();
    const settledRows = new Map((read?.parts ?? []).flatMap((part) => {
      const pathId = SETTLED_PART.exec(part.part)?.[1];
      return pathId === undefined ? [] : [[pathId, part] as const];
    }));
    const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId);
    try {
      const outcomes = new Map<PathId, PathOutcome>();
      for (const row of rows) {
        const opened = decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.outcome, row.path_id, row.content, null);
        if (!isObject(opened) || opened.state !== row.state) throw new TypeError("PATH_OUTCOME_CONTENT_INVALID");
        const part = settledRows.get(row.path_id);
        const kept = part === undefined ? null : decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.part, part.part, part.content, null);
        const settled = isObject(kept) && typeof kept.settled === "string" && kept.settled !== "" ? kept.settled : null;
        if (settled === null || row.state === "FAILED") {
          outcomes.set(row.path_id, opened as PathOutcome);
          continue;
        }
        const read = isObject(kept) && kept.settles !== undefined ? PathSettlesSchema.safeParse(kept.settles) : null;
        const settles = read === null ? null : read.success && settledTextOf(read.data) === settled ? read.data : unreadPart(runId, settledPartOf(row.path_id));
        outcomes.set(row.path_id, { ...opened, settled, ...(settles === null ? {} : { settles }) } as PathOutcome);
      }
      await leased.assertLive();
      return outcomes;
    } finally {
      await leased.close();
    }
  }

  async recordPathGapRound(input: Readonly<{ runId: string; roundCount: number; round: PathGapRound }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    // 0160's guard binds the envelope to run_id::text, which Postgres renders lower-case.
    return this.#sealed(input.runId, PATH_RESULT_CARRIERS.gapRound, input.runId.toLowerCase(), input.round, (content, attestation) =>
      this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>("SELECT core.record_path_gap_round($1,$2,$3::jsonb,$4) AS outcome",
        [input.runId, input.roundCount, JSON.stringify(content), attestation]));
  }

  async readPathGapRound(runId: string): Promise<Readonly<{ roundCount: number; round: PathGapRound }> | null> {
    const row = (await this.pool.query<{ gap: GapRoundRow | null }>("SELECT core.read_path_gap_round($1) AS gap", [runId])).rows[0]?.gap ?? null;
    if (row === null) return null;
    const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId);
    try {
      const opened = decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.gapRound, runId.toLowerCase(), row.content, null);
      if (!isObject(opened) || !Array.isArray(opened.points)) throw new TypeError("PATH_GAP_ROUND_CONTENT_INVALID");
      await leased.assertLive();
      return Object.freeze({ roundCount: row.round_count, round: opened as PathGapRound });
    } finally {
      await leased.close();
    }
  }

  async recordEndGame(input: Readonly<{ runId: string; version: AnswerVersionKey; endGame: EndGame; notebook: Notebook }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    const { runId, version } = input;
    const [endGamePart, notebookPart] = [endGamePartOf(version), notebookPartOf(version)];
    try {
      return await withRunContentLease(this.pool, [runId], async () => {
        const endGame = await encryptAttestedContentForRun(this.pool, runId, PATH_RESULT_CARRIERS.part, endGamePart, input.endGame);
        const notebook = await encryptAttestedContentForRun(this.pool, runId, PATH_RESULT_CARRIERS.part, notebookPart, input.notebook);
        if (endGame === null || notebook === null) throw notSealed();
        return withinPartSize(version, { endGame, notebook }, async () =>
          (await this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>(END_GAME_SQL, [runId, endGamePart, JSON.stringify(endGame.envelope),
            endGame.attestation, notebookPart, JSON.stringify(notebook.envelope), notebook.attestation])).rows[0]!.outcome);
      });
    } catch (error) {
      if (isErased(error)) return "RUN_ERASED";
      throw error;
    }
  }

  async readEndGame(runId: string, version: AnswerVersionKey): Promise<EndGame | null> {
    const part = endGamePartOf(version);
    const opened = await this.#openedPart(runId, "endgame", part);
    if (opened === null) return null;
    const parsed = EndGameSchema.safeParse(opened);
    return parsed.success ? parsed.data : unreadPart(runId, part);
  }

  async readNotebook(runId: string, version: AnswerVersionKey): Promise<Notebook | null> {
    const part = notebookPartOf(version);
    const opened = await this.#openedPart(runId, "notebook", part);
    if (opened === null) return null;
    const parsed = NotebookSchema.safeParse(opened);
    return parsed.success ? parsed.data : unreadPart(runId, part);
  }

  /** The part's value, opened under the debate's key; null when it is not there, the debate is erased, or it does not open. */
  async #openedPart(runId: string, kind: "endgame" | "notebook", part: string): Promise<unknown> {
    const content = (await this.pool.query<{ content: CryptoEnvelope }>(PART_SQL, [runId, kind, part])).rows[0]?.content ?? null;
    if (content === null) return null;
    try {
      const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId);
      try {
        const opened = decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.part, part, content, null);
        await leased.assertLive();
        return opened;
      } finally {
        await leased.close();
      }
    } catch (error) {
      if (isErased(error)) return null;
      if (error instanceof CryptoAuthenticationError) return unreadPart(runId, part);
      throw error;
    }
  }

  async readEndGameTurn(runId: string): Promise<EndGameTurn> {
    const read = (await this.pool.query<{ read: { turn: number; retried: boolean; reopened: boolean; failed_continues: number | null } }>(
      "SELECT core.read_end_game_turn($1) AS read", [runId])).rows[0]!.read;
    return Object.freeze({ turn: read.turn, retried: read.retried, reopened: read.reopened, failedContinues: read.failed_continues });
  }

  /** Whether any version of the debate's answer has an end game: its parts' names alone are asked (0280), so nothing is opened. */
  async readHasEndGame(runId: string): Promise<boolean> {
    return (await this.pool.query<{ has: boolean }>("SELECT core.run_has_end_game($1) AS has", [runId])).rows[0]?.has === true;
  }

  /**
   * The versions of the debate's answer that have an end game: "first", or the id of the update that wrote it, in lower case. Names alone are
   * read, so nothing is opened, and a part that would not open is named too. Empty when there is none, and when the debate is erased.
   */
  async readEndGameVersions(runId: string): Promise<ReadonlySet<AnswerVersionKey>> {
    const prefix = endGamePartOf("");
    const { rows } = await this.pool.query<{ part: string }>(
      "SELECT part.value->>'part' AS part FROM jsonb_array_elements(core.read_path_result_parts($1,'endgame')) AS part", [runId]);
    return new Set(rows.flatMap(({ part }) => (part.startsWith(prefix) ? [part.slice(prefix.length)] : [])));
  }

  /**
   * The end games the debate's reports were told of, by report id (lower-case), opened under the debate's key and parsed; one that does not
   * open or parse (the result an earlier release kept there) is left out. Empty when there is none or the debate is erased.
   */
  async readReportEndGames(runId: string): Promise<ReadonlyMap<string, EndGame>> {
    const parts = ((await this.pool.query<{ parts: PartRow[] | null }>("SELECT core.read_path_result_parts($1,'report') AS parts", [runId]))
      .rows[0]?.parts ?? [])
      .filter((part) => REPORT_PART.test(part.part));
    if (parts.length === 0) return new Map();
    const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId);
    try {
      const endGames = new Map<string, EndGame>();
      for (const part of parts) {
        let opened: unknown = null;
        try {
          opened = decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.part, part.part, part.content, null);
        } catch (error) {
          if (!(error instanceof CryptoAuthenticationError)) throw error;
        }
        const parsed = EndGameSchema.safeParse(opened);
        if (parsed.success) endGames.set(REPORT_PART.exec(part.part)![1]!, parsed.data);
      }
      await leased.assertLive();
      return endGames;
    } finally {
      await leased.close();
    }
  }

  /** Seals `value` under the debate's key for (carrier, primary key) and hands it to the definer; RUN_ERASED when the debate is gone. */
  async #sealed(runId: string, carrier: typeof PATH_RESULT_CARRIERS[keyof typeof PATH_RESULT_CARRIERS], primaryKey: string, value: unknown,
    write: (content: CryptoEnvelope, attestation: Buffer) => Promise<{ rows: Array<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }> }>
  ): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    try {
      return await withRunContentLease(this.pool, [runId], async () => {
        const sealed = await encryptAttestedContentForRun(this.pool, runId, carrier, primaryKey, value);
        if (sealed === null) throw notSealed();
        return (await write(sealed.envelope, sealed.attestation)).rows[0]!.outcome;
      });
    } catch (error) {
      if (isErased(error)) return "RUN_ERASED";
      throw error;
    }
  }
}
