// tests/unit/path-results-store.test.ts
// V4 start step, Task 21: a path's root saved while its debate is being erased. 0160's writer checks the debate is live, then inserts; an
// erasure that commits in between is refused by 0040's barrier on the insert (55000 PRIVATE_CONTENT_ERASED). The store answers RUN_ERASED
// for it, as for the writer's own answer, so the runner stops the debate the typed way; any other failure is passed on.
// Stage 1 "one answer", Task 4: what every writer of an answer version adds when the version carries its end game and notebook (their two
// sealed parts, in the writer's own statement), and the size line each part is held to before that statement. Data is made up.
import { describe, expect, it, vi } from "vitest";
import {
  PostgresPathResultsRepository, PostgresTreeUpdateRunnerRepository, endGamePartOf, notebookPartOf, writeAnswerVersion, type Pool, type WebSealed
} from "@debateai/db";
import { writeReportWithEndGame } from "../../packages/db/src/end-game-parts.js";

const ROOT = Object.freeze({ runId: "6f0b6c58-1f0e-4a43-9a1f-2f0a9c8f4a11", pathId: "b1", rootIndex: 0,
  rootNodeId: "0e8f2f53-5d39-4c4b-8d67-1d7f0a3c2b90", maker: "maker-0" } as const);
const refusing = (error: unknown): Pool => ({ query: async () => { throw error; } }) as unknown as Pool;
const pgError = (code: string, message: string): Error => Object.assign(new Error(message), { code });

describe("writePathRoot while the debate is erased", () => {
  it("answers RUN_ERASED when the erasure barrier refuses the insert", async () => {
    const store = new PostgresPathResultsRepository(refusing(pgError("55000", "PRIVATE_CONTENT_ERASED")));
    expect(await store.writePathRoot(ROOT)).toBe("RUN_ERASED");
  });

  it("passes every other failure on", async () => {
    for (const error of [pgError("55000", "PATH_ROOT_REPOINT_TARGET_STALE"), pgError("23503", "insert violates foreign key"), new Error("socket")]) {
      await expect(new PostgresPathResultsRepository(refusing(error)).writePathRoot(ROOT)).rejects.toBe(error);
    }
  });
});

describe("an answer version's end game and notebook, in its writer's own statement", () => {
  /** 0280's bound for an end game and for a notebook. */
  const END_GAME_PART_MAX_BYTES = 1_048_576;
  const RUN = "6F0B6C58-1F0E-4A43-9A1F-2F0A9C8F4A11";
  const VERSION = "0E8F2F53-5D39-4C4B-8D67-1D7F0A3C2B90";
  const WRITER = Object.freeze({ sql: "SELECT outcome,answer_seq FROM made.up_writer($1,$2)", values: Object.freeze(["one", 2]) });
  const sealedOf = (ct: string): WebSealed => ({ envelope: { v: 1, keyId: "k", nonce: "n", tag: "t", ct } as never, attestation: Buffer.from(ct.slice(0, 4)) });
  const PARTS = Object.freeze({ endGame: sealedOf("game"), notebook: sealedOf("book") });
  /** A made-up pool that keeps every statement and answers `row`, or refuses with `error`. */
  function capturing(row: unknown, error?: Error) {
    const sent: Array<Readonly<{ sql: string; values: readonly unknown[] }>> = [];
    const pool = { query: async (sql: string, values: readonly unknown[] = []) => {
      sent.push({ sql, values });
      if (error !== undefined) throw error;
      return { rows: [row] };
    } } as unknown as Pool;
    return { pool, sent };
  }
  /** What the log kept while `run` ran. */
  async function logged(run: () => Promise<unknown>): Promise<Array<Record<string, unknown>>> {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try { await run(); return warn.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>); } finally { warn.mockRestore(); }
  }
  /** A part whose envelope, as text, is exactly `bytes` long. */
  const sizedOf = (bytes: number): WebSealed => sealedOf("x".repeat(bytes - JSON.stringify(sealedOf("").envelope).length));

  it("without parts the writer's statement and values are sent as they are", async () => {
    const { pool, sent } = capturing({ outcome: "RECORDED", answer_seq: 1 });
    expect(await writeAnswerVersion(pool, WRITER, null)).toEqual({ outcome: "RECORDED", answer_seq: 1 });
    expect(sent).toEqual([{ sql: WRITER.sql, values: WRITER.values }]);
  });

  it("with them both parts follow the writer in one statement, each only when it answers RECORDED", async () => {
    const { pool, sent } = capturing({ outcome: "RECORDED", answer_seq: 1, end_game: "RECORDED", notebook: "RECORDED" });
    expect(await writeAnswerVersion(pool, WRITER, { runId: RUN, version: VERSION, ...PARTS })).toMatchObject({ outcome: "RECORDED", answer_seq: 1 });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.sql).toBe(`WITH written AS MATERIALIZED (${WRITER.sql}), kept AS MATERIALIZED (SELECT written.*, `
      + "CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($3,$4,$5::jsonb,$6) END AS end_game, "
      + "CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($3,$7,$8::jsonb,$9) END AS notebook FROM written) SELECT kept.*, "
      + "CASE WHEN kept.outcome = 'RECORDED' AND (kept.end_game IS DISTINCT FROM 'RECORDED' OR kept.notebook IS DISTINCT FROM 'RECORDED') "
      + "THEN ('END_GAME_PARTS:' || COALESCE(kept.end_game, 'NONE') || ',' || COALESCE(kept.notebook, 'NONE'))::integer END AS refused FROM kept");
    expect(sent[0]!.values).toEqual(["one", 2, RUN, `endgame:${VERSION.toLowerCase()}`, JSON.stringify(PARTS.endGame.envelope), PARTS.endGame.attestation,
      `notebook:${VERSION.toLowerCase()}`, JSON.stringify(PARTS.notebook.envelope), PARTS.notebook.attestation]);
    expect([endGamePartOf("first"), notebookPartOf("first")]).toEqual(["endgame:first", "notebook:first"]);
  });

  it("a report's one part follows its writer in the same way, and a part that answers nothing is no RECORDED either", async () => {
    const { pool, sent } = capturing({ outcome: "RECORDED", refused: null });
    expect(await writeReportWithEndGame(pool, WRITER, VERSION, { runId: RUN, sealed: PARTS.endGame })).toBe("RECORDED");
    expect(sent).toEqual([{ sql: `WITH written AS MATERIALIZED (${WRITER.sql}), kept AS MATERIALIZED (SELECT written.outcome, `
      + "CASE WHEN written.outcome = 'RECORDED' THEN core.record_path_result_part($3,$4,$5::jsonb,$6) END AS end_game FROM written) SELECT kept.outcome, "
      + "CASE WHEN kept.outcome = 'RECORDED' AND kept.end_game IS DISTINCT FROM 'RECORDED' "
      + "THEN ('REPORT_END_GAME_PART:' || COALESCE(kept.end_game, 'NONE'))::integer END AS refused FROM kept",
      values: ["one", 2, RUN, `report:${VERSION.toLowerCase()}`, JSON.stringify(PARTS.endGame.envelope), PARTS.endGame.attestation] }]);
  });

  it("the main answer's writer hands its parts on under the root and the version's own id, and sends today's statement without them", async () => {
    const record = { updateId: VERSION, rootRunId: RUN, basedOnUpdateId: null, triggerKind: "PATH_REWRITE", triggerId: VERSION, triggerRunId: RUN, paidByOwnerRef: null,
      outcome: "READY", failureCode: null, writerLineage: null, checkerLineage: null, rounds: 1, artifactRefs: [], spentMicros: 0, content: sealedOf("text"), settingsVersion: 4 } as const;
    const { pool, sent } = capturing({ outcome: "RECORDED", answer_seq: 3 });
    const tree = new PostgresTreeUpdateRunnerRepository(pool);
    expect(await tree.recordMainAnswer(record)).toEqual({ outcome: "RECORDED", answerSeq: 3 });
    expect(await tree.recordMainAnswer({ ...record, endGameParts: PARTS })).toEqual({ outcome: "RECORDED", answerSeq: 3 });
    expect(sent[0]!.sql).toMatch(/^SELECT outcome,answer_seq FROM identity\.record_main_answer_update_with_settings\(/u);
    expect(sent[0]!.values).toHaveLength(17);
    expect(sent[1]!.sql).toContain(`WITH written AS MATERIALIZED (${sent[0]!.sql})`);
    expect(sent[1]!.values.slice(0, 17)).toEqual(sent[0]!.values);
    expect(sent[1]!.values.slice(17, 19)).toEqual([RUN, `endgame:${VERSION.toLowerCase()}`]);
  });

  it("a part of exactly the size line is sent; one byte more, in either part, sends nothing and logs sizes and the version only", async () => {
    const fits = sizedOf(END_GAME_PART_MAX_BYTES);
    const over = sizedOf(END_GAME_PART_MAX_BYTES + 1);
    const taken = capturing({ outcome: "RECORDED" });
    expect(await logged(() => writeAnswerVersion(taken.pool, WRITER, { runId: RUN, version: "first", endGame: fits, notebook: fits }))).toEqual([]);
    expect(taken.sent).toHaveLength(1);
    const small = Buffer.byteLength(JSON.stringify(PARTS.endGame.envelope), "utf8");
    for (const [parts, sizes] of [
      [{ endGame: over, notebook: PARTS.notebook }, { end_game_bytes: END_GAME_PART_MAX_BYTES + 1, notebook_bytes: small }],
      [{ endGame: PARTS.endGame, notebook: over }, { end_game_bytes: small, notebook_bytes: END_GAME_PART_MAX_BYTES + 1 }]] as const) {
      const { pool, sent } = capturing({ outcome: "RECORDED" });
      expect(await logged(() => expect(writeAnswerVersion(pool, WRITER, { runId: RUN, version: "first", ...parts })).rejects
        .toMatchObject({ code: "END_GAME_PART_TOO_LARGE" }))).toEqual([{ kind: "END_GAME_PART_TOO_LARGE", version: "first", ...sizes }]);
      expect(sent).toEqual([]);
    }
  });

  it("the statement's refusal of a version without both parts is named, with ids and outcomes in the log; another cast's error is not", async () => {
    const cast = (value: string): Error => Object.assign(new Error(`invalid input syntax for type integer: "${value}"`), { code: "22P02" });
    const refused = capturing(null, cast("END_GAME_PARTS:RECORDED,RUN_ERASED"));
    expect(await logged(() => expect(writeAnswerVersion(refused.pool, WRITER, { runId: RUN, version: "first", ...PARTS })).rejects
      .toMatchObject({ code: "END_GAME_PARTS_NOT_KEPT" }))).toEqual([
      { kind: "END_GAME_PARTS_NOT_KEPT", run_id: RUN, version: "first", end_game: "RECORDED", notebook: "RUN_ERASED" }]);
    const other = cast("butter");
    await expect(writeAnswerVersion(capturing(null, other).pool, WRITER, { runId: RUN, version: "first", ...PARTS })).rejects.toBe(other);
  });

  it("the table's own size check becomes the same error; every other refusal is passed on as it is", async () => {
    const refusal = (constraint: string, code = "23514"): Error => Object.assign(new Error("refused"), { code, constraint });
    const tooLarge = capturing(null, refusal("path_result_part_content_size"));
    expect(await logged(() => expect(writeAnswerVersion(tooLarge.pool, WRITER, { runId: RUN, version: "first", ...PARTS })).rejects
      .toMatchObject({ code: "END_GAME_PART_TOO_LARGE" }))).toHaveLength(1);
    for (const error of [refusal("path_result_part_name_check"), refusal("path_result_part_content_size", "23503"), new Error("socket")]) {
      await expect(writeAnswerVersion(capturing(null, error).pool, WRITER, { runId: RUN, version: "first", ...PARTS })).rejects.toBe(error);
    }
    // Without parts nothing is read into a refusal.
    const own = refusal("path_result_part_content_size");
    await expect(writeAnswerVersion(capturing(null, own).pool, WRITER, null)).rejects.toBe(own);
  });
});
