import type { Pool } from "pg";
import { DebateResultSchema, type DebateResult, type PathGapRound, type PathId, type PathOutcome } from "@debateai/contract";
import type { CryptoEnvelope } from "@debateai/crypto";
import { TypedDomainError } from "@debateai/kernel";
import { decryptLeasedContentForRun, encryptAttestedContentForRun, prepareLeasedContentEncryptionForRun, withRunContentLease } from "./index.js";

/**
 * A path debate's results per path (migration 0160; V4 start step, spec 2026-11-03 §2.7, §4.3), through 0160's six definers only, on the
 * runner's pool (debateai_runtime): which root argued each chosen path (ids and codes only), each path's answer so far and the debate's gap
 * round, the last two sealed under the debate's own run key inside withRunContentLease and opened through prepareLeasedContentEncryptionForRun.
 * Intent first, part 3a (migration 0275, through its two definers): the result a debate whose person asked for a thing hands them, the first
 * one built, once per debate, sealed the same way.
 *
 * Carriers (packages/crypto CONTENT_CARRIERS), each checked by its table's attestation guard: `core.path_outcome` bound to the path id
 * ("b1", …), `core.path_gap_round` and `core.path_result` bound to the run id. A run without content encryption keeps no sealed row: the
 * writers refuse with PATH_RESULTS_NOT_SEALED and call nothing. An erased debate answers RUN_ERASED to every write and reads as nothing.
 * What 0160's readers read is not parsed here: callers parse it against the contract. The result is parsed here, against
 * DebateResultSchema: a stored value that does not parse reads as none (`readPathResult`) or as UNPARSED (`readPathResultRow`).
 *
 * THE WAY BACK (0275's `core.path_result_part`, bound to its part): the release before reads 0160's answer so far and 0136's report
 * strictly, so nothing it does not know is ever written there. What a result debate's path settles (`PathOutcome.settled`) is kept in
 * its own part ("settled:b1"), written in the SAME statement as the path's 0160 row, which holds the answer so far without it; every
 * read here puts it back (`readPathOutcomes`), so the code of this release reads the outcome as it was written. The result a private
 * report's answer was told of is kept as the part "report:<report id>" (`recordReportResult`, `readReportResults`), never in the report.
 */
export const PATH_RESULT_CARRIERS = Object.freeze({ outcome: "core.path_outcome", gapRound: "core.path_gap_round",
  result: "core.path_result", part: "core.path_result_part" } as const);

/** The part that keeps what path `pathId` settles for the result. */
export const settledPartOf = (pathId: PathId): string => `settled:${pathId}`;
/** The part that keeps the result report `reportId` was told of. */
export const reportResultPartOf = (reportId: string): string => `report:${reportId.toLowerCase()}`;
const SETTLED_PART = /^settled:(b[1-8])$/u;
const REPORT_PART = /^report:([0-9a-f-]{36})$/u;

export type PathResultWrite = "INSERTED" | "ALREADY_PRESENT" | "REPOINTED" | "RUN_ERASED";
/**
 * The debate's result row, told apart three ways: NONE (it keeps none, or it is erased), UNPARSED (a row is there but its opened value
 * does not parse against DebateResultSchema) and RESULT. `readPathResult` reads the first two the same (null); a caller that must not
 * build again over a row it cannot read asks this.
 */
export type PathResultRow = Readonly<{ kind: "NONE" } | { kind: "UNPARSED" } | { kind: "RESULT"; result: DebateResult }>;
export type PathRootInForce = Readonly<{ pathId: PathId; rootIndex: number; rootNodeId: string; maker: string; stale: boolean }>;

export interface PathResultsStore {
  writePathRoot(input: Readonly<{ runId: string; pathId: PathId; rootIndex: number; rootNodeId: string; maker: string }>): Promise<PathResultWrite>;
  /** In force, by root_index. */
  readPathRoots(runId: string): Promise<readonly PathRootInForce[]>;
  recordPathOutcome(input: Readonly<{ runId: string; pathId: PathId; outcome: PathOutcome }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED">;
  readPathOutcomes(runId: string): Promise<ReadonlyMap<PathId, PathOutcome>>;
  recordPathGapRound(input: Readonly<{ runId: string; roundCount: number; round: PathGapRound }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED">;
  readPathGapRound(runId: string): Promise<Readonly<{ roundCount: number; round: PathGapRound }> | null>;
  /** The debate's first result, once: RECORDED, ALREADY (the first stays) or RUN_ERASED. */
  recordPathResult(input: Readonly<{ runId: string; result: DebateResult }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED">;
  /** The debate's first result, opened and parsed; null when it keeps none, is erased, or the stored value does not parse. */
  readPathResult(runId: string): Promise<DebateResult | null>;
  /** The same row, told apart: none, a row that does not parse, or the result (`PathResultRow`). */
  readPathResultRow(runId: string): Promise<PathResultRow>;
}

type RootRow = Readonly<{ path_id: PathId; root_index: number; root_node_id: string; maker: string; stale: boolean }>;
type OutcomeRow = Readonly<{ path_id: PathId; state: PathOutcome["state"]; content: CryptoEnvelope }>;
type GapRoundRow = Readonly<{ round_count: number; content: CryptoEnvelope }>;
type ResultRow = Readonly<{ content: CryptoEnvelope }>;
type PartRow = Readonly<{ part: string; content: CryptoEnvelope }>;
/** A path's 0160 row and its settled part, in one statement: the part is written only when the row is (RECORDED), so both or neither. */
const OUTCOME_WITH_SETTLED_SQL = "WITH written AS MATERIALIZED (SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome) "
  + "SELECT written.outcome, CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($1,$6,$7::jsonb,$8) END AS part FROM written";

const notSealed = (): TypedDomainError =>
  new TypedDomainError("PATH_RESULTS_NOT_SEALED", "A debate without content encryption keeps no path outcome or gap round");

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
    const { settled, ...withoutSettled } = input.outcome;
    if (settled !== undefined) return this.#recordOutcomeWithSettled(input.runId, input.pathId, withoutSettled, settled);
    return this.#sealed(input.runId, PATH_RESULT_CARRIERS.outcome, input.pathId, input.outcome, (content, attestation) =>
      this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>("SELECT core.record_path_outcome($1,$2,$3,$4::jsonb,$5) AS outcome",
        [input.runId, input.pathId, input.outcome.state, JSON.stringify(content), attestation]));
  }

  /** The 0160 row without `settled`, and the path's settled part, both sealed, written in one statement (both or neither). */
  async #recordOutcomeWithSettled(runId: string, pathId: PathId, outcome: Omit<PathOutcome, "settled">, settled: string)
    : Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    try {
      return await withRunContentLease(this.pool, [runId], async () => {
        const row = await encryptAttestedContentForRun(this.pool, runId, PATH_RESULT_CARRIERS.outcome, pathId, outcome);
        const part = await encryptAttestedContentForRun(this.pool, runId, PATH_RESULT_CARRIERS.part, settledPartOf(pathId), { settled });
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
   * read as one is left out); empty when it keeps none or is erased.
   */
  async readPathOutcomes(runId: string): Promise<ReadonlyMap<PathId, PathOutcome>> {
    const read = (await this.pool.query<{ outcomes: OutcomeRow[] | null; parts?: PartRow[] | null }>(
      "SELECT core.read_path_outcomes($1) AS outcomes, core.read_path_result_parts($1) AS parts", [runId])).rows[0];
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
        outcomes.set(row.path_id, (settled === null || row.state === "FAILED" ? opened : { ...opened, settled }) as PathOutcome);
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

  async recordPathResult(input: Readonly<{ runId: string; result: DebateResult }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    // 0275's guard binds the envelope to run_id::text, which Postgres renders lower-case (as the gap round's).
    return this.#sealed(input.runId, PATH_RESULT_CARRIERS.result, input.runId.toLowerCase(), input.result, (content, attestation) =>
      this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>("SELECT core.record_path_result($1,$2::jsonb,$3) AS outcome",
        [input.runId, JSON.stringify(content), attestation]));
  }

  async readPathResult(runId: string): Promise<DebateResult | null> {
    const row = await this.readPathResultRow(runId);
    return row.kind === "RESULT" ? row.result : null;
  }

  async readPathResultRow(runId: string): Promise<PathResultRow> {
    const row = (await this.pool.query<{ result: ResultRow | null }>("SELECT core.read_path_result($1) AS result", [runId])).rows[0]?.result ?? null;
    if (row === null) return Object.freeze({ kind: "NONE" as const });
    const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId);
    try {
      const opened = decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.result, runId.toLowerCase(), row.content, null);
      await leased.assertLive();
      const parsed = DebateResultSchema.safeParse(opened);
      return parsed.success ? Object.freeze({ kind: "RESULT" as const, result: parsed.data }) : Object.freeze({ kind: "UNPARSED" as const });
    } finally {
      await leased.close();
    }
  }

  /** The result report `reportId` was told of, once (its part): RECORDED, ALREADY (the first stays) or RUN_ERASED. */
  async recordReportResult(input: Readonly<{ runId: string; reportId: string; result: DebateResult }>): Promise<"RECORDED" | "ALREADY" | "RUN_ERASED"> {
    const part = reportResultPartOf(input.reportId);
    return this.#sealed(input.runId, PATH_RESULT_CARRIERS.part, part, { result: input.result }, (content, attestation) =>
      this.pool.query<{ outcome: "RECORDED" | "ALREADY" | "RUN_ERASED" }>("SELECT core.record_path_result_part($1,$2,$3::jsonb,$4) AS outcome",
        [input.runId, part, JSON.stringify(content), attestation]));
  }

  /**
   * The results the debate's reports were told of, by report id (lower-case), opened under the debate's key and parsed; one that does
   * not parse is left out. Empty when there is none or the debate is erased.
   */
  async readReportResults(runId: string): Promise<ReadonlyMap<string, DebateResult>> {
    const parts = ((await this.pool.query<{ parts: PartRow[] | null }>("SELECT core.read_path_result_parts($1) AS parts", [runId])).rows[0]?.parts ?? [])
      .filter((part) => REPORT_PART.test(part.part));
    if (parts.length === 0) return new Map();
    const leased = await prepareLeasedContentEncryptionForRun(this.pool, runId);
    try {
      const results = new Map<string, DebateResult>();
      for (const part of parts) {
        const opened = decryptLeasedContentForRun<unknown>(leased, PATH_RESULT_CARRIERS.part, part.part, part.content, null);
        const parsed = DebateResultSchema.safeParse(isObject(opened) ? opened.result : undefined);
        if (parsed.success) results.set(REPORT_PART.exec(part.part)![1]!, parsed.data);
      }
      await leased.assertLive();
      return results;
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
