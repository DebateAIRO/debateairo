// tests/unit/ai-calls.test.ts
// Every AI call of one debate arranged for the table (packages/budget ai-calls.ts): each call's step named as the AI problems tab
// names it (a backup checker's and a seat's call under their step), a step with no name keeps its code, a call site too long for a
// cell is left out of the row, the rows keep the database's order, and every count, flag and code is held to its shape. The arranged
// page fits the contract with `reading` and `money` beside it. Data is made up.
import { describe, expect, it } from "vitest";
import * as contract from "@debateai/contract";
import { AI_CALLS_PAGE_ROWS, buildAiCallsPage, type AiCallAnswer, type AiCallsAnswer } from "@debateai/budget";

const ROOT = "e1000000-0000-4000-8000-000000000001";
const call = (overrides: Partial<AiCallAnswer> = {}): AiCallAnswer => ({
  sequence: 11, run_id: ROOT, started_at: "2026-12-07T21:00:00+00:00", finished_at: "2026-12-07T21:00:44+00:00", site: "JUDGE:root:0:seat:runnerUp",
  model: "preview:glm-test", level: "high", outcome: "OK", kind: null, second_send: false, backup: true, repair: false, input_tokens: 5_500,
  output_tokens: 660, thinking_tokens: 512, cached_tokens: 4_400, cache_write_tokens: 1_100, limit: 8192, reply_ref: "e2000000-0000-4000-8000-000000000001",
  charge_micros: 33, ...overrides
});
const page = (rows: readonly AiCallAnswer[], overrides: Partial<AiCallsAnswer> = {}): AiCallsAnswer => ({
  root_run_id: ROOT, runs: [{ run_id: ROOT, parent_run_id: null, started_at: "2026-12-07T20:00:00+00:00", public_dig: false }],
  calls: rows.length, problems: rows.filter((row) => row.kind !== null).length, only_problems: false, rows, next: null, ...overrides
});

describe("every AI call of one debate, arranged", () => {
  it("names each call's step as the AI problems tab does, keeps the order, and fits the contract", () => {
    const built = buildAiCallsPage(page([
      call(),
      call({ sequence: 12, site: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", outcome: "FAILED", kind: "CUT_OFF", backup: true }),
      call({ sequence: 13, site: "REPAIR:STRUCTURE:JUDGE:defender:root0:r0:p0", repair: true, backup: false }),
      call({ sequence: 14, site: "SOMETHING_NEW:7", backup: false, second_send: true })
    ]));
    expect(built.rows.map((row) => [row.sequence, row.step, row.name])).toEqual([
      [11, "JUDGE:root", "Debate: positions"],
      [12, "INVESTIGATION_REPORT:ANSWER_CHECK", "Report: answer check"],
      [13, "REPAIR:STRUCTURE", "Repair: reply form"],
      [14, "SOMETHING_NEW", null]
    ]);
    expect(built.rows[3]).toMatchObject({ words: null, site: "SOMETHING_NEW:7", second_send: true });
    for (const money of [true, false] as const) {
      const rows = money ? built.rows : built.rows.map((row) => ({ ...row, charge_micros: null }));
      expect(contract.AiCallsTabSchema.safeParse({ ...built, rows, reading: true, money }).success, String(money)).toBe(true);
    }
    // The reader's page may carry no charge.
    expect(contract.AiCallsTabSchema.safeParse({ ...built, reading: true, money: false }).success).toBe(false);
  });

  it("leaves a call site too long for a cell out of its row, and an empty one; their step still names them", () => {
    const long = `JUDGE:critic:${"x".repeat(420)}`;
    const built = buildAiCallsPage(page([call({ site: long }), call({ sequence: 12, site: "" })]));
    expect(built.rows[0]).toMatchObject({ site: null, step: "JUDGE:critic", name: "Debate: attack points" });
    expect(built.rows[1]).toMatchObject({ site: null, step: "NO_CALL_SITE" });
  });

  it("refuses an answer out of its shape: an unknown ending or kind, a negative or broken count, a flag that is not one, a page too long", () => {
    const refused = (answer: AiCallsAnswer) => expect(() => buildAiCallsPage(answer)).toThrow(/is not what the read gives/u);
    refused(page([call({ outcome: "LOST" })]));
    refused(page([call({ kind: "LOST" })]));
    refused(page([call({ input_tokens: -1 })]));
    refused(page([call({ cache_write_tokens: -1 })]));
    refused(page([call({ cache_write_tokens: 2.5 })]));
    refused(page([call({ cache_write_tokens: "1100" as never })]));
    refused(page([call({ sequence: 1.5 })]));
    refused(page([call({ backup: "yes" as never })]));
    refused(page([call()], { calls: -1 }));
    refused(page([call()], { next: -1 }));
    refused(page(Array.from({ length: AI_CALLS_PAGE_ROWS + 1 }, (_, at) => call({ sequence: at + 1 }))));
    // A call with no charge, tokens or reply on record is shown with each of them unknown; a reader's call has no charge key at all.
    const { charge_micros: _left, ...uncharged } = call({ input_tokens: null, output_tokens: null, thinking_tokens: null, cached_tokens: null,
      cache_write_tokens: null, limit: null, reply_ref: null });
    expect(buildAiCallsPage(page([uncharged])).rows[0]).toMatchObject({ input_tokens: null, cache_write_tokens: null, charge_micros: null, reply_ref: null });
  });

  it("keeps what each call wrote to the vendor's prompt cache beside what it read from it; an answer without the key reads as not reported", () => {
    const built = buildAiCallsPage(page([call(), call({ sequence: 12, cache_write_tokens: 0 }), call({ sequence: 13, cache_write_tokens: null })]));
    expect(built.rows.map((row) => [row.cached_tokens, row.cache_write_tokens])).toEqual([[4_400, 1_100], [4_400, 0], [4_400, null]]);
    // 0236's door, which the release before calls, names no cache writes: its calls read as not reported, and still fit the contract.
    const { cache_write_tokens: _none, ...older } = call();
    const arranged = buildAiCallsPage(page([older]));
    expect(arranged.rows[0]!.cache_write_tokens).toBeNull();
    expect(contract.AiCallsTabSchema.safeParse({ ...arranged, reading: true, money: true }).success).toBe(true);
    // The contract holds the key on every row: a row without it does not fit.
    const { cache_write_tokens: _dropped, ...missing } = arranged.rows[0]!;
    expect(contract.AiCallsTabSchema.safeParse({ ...arranged, rows: [missing], reading: true, money: true }).success).toBe(false);
  });
});
