// tests/unit/serve-answer-result.test.ts (intent first, part 3a, Task 3; plan decision 2). The answer carries the result: `Answer.result`
// is the newest finished main-answer version's `result` when one carries a value DebateResultSchema accepts (a later task writes that
// member after a dig; today no version carries one), else the debate's first result row (0275). None on a debate that keeps no paths, on
// a dig's own answer and for a legacy asker; a value that does not parse is none. The main answer's own versions serve as before, with no
// `result` member. The database side runs in tests/integration/v2-paths-run.test.ts. Every id and text here is made up.
import { describe, expect, it } from "vitest";
import { AnswerMainAnswerSchema, DebateResultSchema, type AnswerBranches, type DebateResult } from "@debateai/contract";
import type { MainAnswerUpdateRead } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { mainAnswerResultOf, serveMainAnswer, type MainAnswerRow } from "../../packages/serve/src/path-rewrites.js";
import { postgresBranchReadPorts, readAnswerResult } from "../../packages/serve/src/branches.js";

const AT = "2026-12-21T10:00:00.000Z";
const DIG = "66666666-6666-4666-8666-666666666666";
const RUN = "77777777-7777-4777-8777-777777777777";

const resultOf = (line: string): DebateResult => DebateResultSchema.parse({
  parts: [{ heading: "Dough", lines: [line] }], still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [],
  builds_on: null, harm: false
});
const FIRST = resultOf("500 g flour, 150 g sugar.");
const REBUILT = resultOf("520 g flour, 140 g sugar.");
const LATER = resultOf("540 g flour, 130 g sugar.");

const rowOf = (seq: number, outcome: MainAnswerUpdateRead["outcome"] = "READY"): MainAnswerUpdateRead => ({
  update_id: `00000000-0000-4000-8000-00000000000${String(seq)}`, answer_seq: seq, based_on_update_id: null, trigger_kind: "PATH_REWRITE",
  trigger_id: DIG, trigger_run_id: DIG, paid_by_owner_ref: null, outcome, failure_code: null, recorded_at: AT, content: null
});
const version = (seq: number, result?: unknown, outcome?: MainAnswerUpdateRead["outcome"]): MainAnswerRow => ({
  row: rowOf(seq, outcome),
  opened: { v: 1, segments: [`Version ${String(seq)} of the answer.`], position_ref: "b2", trigger: "PATH_REWRITE",
    ...(result === undefined ? {} : { result }) }
});

describe("the newest finished main-answer version's result (mainAnswerResultOf)", () => {
  it("none while no version carries one (every version today)", () => {
    expect(mainAnswerResultOf([])).toBeNull();
    expect(mainAnswerResultOf([version(1), version(2)])).toBeNull();
  });

  it("the newest finished version that carries a value DebateResultSchema accepts", () => {
    expect(mainAnswerResultOf([version(1, REBUILT), version(2)])).toEqual(REBUILT);
    expect(mainAnswerResultOf([version(1, REBUILT), version(2, LATER)])).toEqual(LATER);
    expect(mainAnswerResultOf([version(1, REBUILT), version(2, LATER, "READY_WITH_RESERVATION")])).toEqual(LATER);
  });

  it("a version that is not finished, or whose value does not parse, is passed over", () => {
    expect(mainAnswerResultOf([version(1, REBUILT), version(2, LATER, "FAILED")])).toEqual(REBUILT);
    expect(mainAnswerResultOf([version(1, REBUILT), version(2, { parts: "not a result" })])).toEqual(REBUILT);
    expect(mainAnswerResultOf([version(1, { ...LATER, extra: true })])).toBeNull();
    expect(mainAnswerResultOf([{ row: rowOf(1), opened: null }])).toBeNull();
  });

  it("the main answer's versions serve as before: a version carrying a result adds no member to main_answer", () => {
    const plain = serveMainAnswer([version(1), version(2)], false);
    const carrying = serveMainAnswer([version(1, REBUILT), version(2, LATER)], false);
    expect(JSON.stringify(carrying)).toBe(JSON.stringify(plain));
    expect(AnswerMainAnswerSchema.safeParse(carrying).success).toBe(true);
  });
});

describe("Answer.result as the answer reads it (readAnswerResult)", () => {
  const BRANCHES = { paths: [] } as unknown as AnswerBranches;
  const portsOf = (stored: DebateResult | null) => {
    const reads: string[] = [];
    return { reads, ports: { readPathResult: async (runId: string) => { reads.push(runId); return stored; } } };
  };
  const base = { runId: RUN, branches: BRANCHES, rebuilt: null, legacyAsker: false, dig: false } as const;

  it("the first row when no version carries one; none when there is no row", async () => {
    const stored = portsOf(FIRST);
    expect(await readAnswerResult(stored.ports, base)).toEqual(FIRST);
    expect(stored.reads).toEqual([RUN]);
    expect(await readAnswerResult(portsOf(null).ports, base)).toBeNull();
  });

  it("a version's result wins over the first row, which is then not read", async () => {
    const stored = portsOf(FIRST);
    expect(await readAnswerResult(stored.ports, { ...base, rebuilt: REBUILT })).toEqual(REBUILT);
    expect(stored.reads).toEqual([]);
  });

  it("a first row that cannot be read or opened is none: the answer serves with no result; only the debate's erasure goes on", async () => {
    for (const failure of [new Error("connection reset"), new TypedDomainError("CONTENT_DECRYPT_FAILED", "the envelope does not open")]) {
      const ports = { readPathResult: async () => { throw failure; } };
      const result = await readAnswerResult(ports, base);
      expect(result).toBeNull();
      // The answer spreads it as it does (packages/serve/src/index.ts): no `result` key at all.
      expect(Object.hasOwn({ ...(result === null ? {} : { result }) }, "result")).toBe(false);
    }
    const erased = new TypedDomainError("PRIVATE_CONTENT_ERASED", "erased");
    await expect(readAnswerResult({ readPathResult: async () => { throw erased; } }, base)).rejects.toBe(erased);
  });

  it("none, and nothing read: a debate that keeps no paths, a dig's own answer, a legacy asker", async () => {
    for (const input of [{ ...base, branches: null }, { ...base, dig: true }, { ...base, legacyAsker: true },
      { ...base, dig: true, rebuilt: REBUILT }, { ...base, legacyAsker: true, rebuilt: REBUILT }]) {
      const stored = portsOf(FIRST);
      expect(await readAnswerResult(stored.ports, input)).toBeNull();
      expect(stored.reads).toEqual([]);
    }
  });
});

describe("the answer's reads", () => {
  it("the branch reads on the runtime's pool include 0275's reader (core.read_path_result)", async () => {
    const sent: unknown[][] = [];
    const pool = { query: async (sql: string, values: unknown[]) => { sent.push([sql, values]); return { rows: [{ result: null }] }; } };
    expect(await postgresBranchReadPorts(pool as never).readPathResult(RUN)).toBeNull();
    expect(sent).toEqual([["SELECT core.read_path_result($1) AS result", [RUN]]]);
  });
});
