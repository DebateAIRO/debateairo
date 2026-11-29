/**
 * A private dig's rewrite gets another try (migration 0197): what the runner keeps for a later try, and what the person reads.
 * - The runner (path-rewrite.ts): a rewrite that failed on our side stores nothing within its 24 hours; the turn stays taken, the dig
 *   waits a growing time in this process, and only past the give-up is the FAILED row stored, logged as needing a person.
 * - The page (packages/serve path-rewrites.ts `retryOf`): an unfinished rewrite is DELAYED while a later try or attempt can still come,
 *   NOT_FINISHED once none can; the failures a try can get past are the runner's own (dig-retry.ts), pinned equal here.
 * Every reference here is made up.
 */
import { describe, expect, it } from "vitest";
import type { PathRewriteEntry } from "@debateai/db";
import { REWRITE_RETRIABLE_FAILURES, REWRITE_RETRY_LINE, retryOf } from "../../packages/serve/src/path-rewrites.js";
import { delayedDigs, retriableOnOurSide } from "../../apps/runner/src/dig-retry.js";
import { pathRewriteIdOf, runDigPathRewrite } from "../../apps/runner/src/path-rewrite.js";
import { pathRewriteIdOfDig } from "../../packages/serve/src/path-rewrites.js";
import { DIG_A, dig, digSnapshot, down, memoryStore, membersOf, parentOf, settingsOver, team, type Logged } from "../support/path-rewrite-world.js";

const NOW = Date.parse("2026-11-29T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const entry = (over: Partial<PathRewriteEntry>): PathRewriteEntry => ({
  run_id: DIG_A, parent_run_id: "01970000-0000-4000-8000-000000000001", position_ref: "b1", path_seq: 1, taken_at: ago(60 * 60_000),
  state: "FAILED", rewrite_id: "01970000-0000-4000-8000-000000000002", parent_answer_version: 1, based_on_rewrite_id: null,
  failure_code: "PATH_REWRITE_CHECK_UNAVAILABLE", fate_before: "HELD_UP", fate_after: null, verdict_outcome: null, verdict_scope: null,
  writer_lineage: null, checker_lineage: null, rounds: 1, artifact_refs: [], recorded_at: ago(30 * 60_000), content: null, attempt: 1, ...over
});

describe("what the person reads about a private dig's unfinished rewrite", () => {
  it("a FAILED rewrite a try can get past, with attempts left and within its 14 days, is DELAYED", () => {
    expect(retryOf(entry({}), NOW)).toBe("DELAYED");
    expect(retryOf(entry({ attempt: 2, failure_code: "PATH_REWRITE_INPUT_UNREAD" }), NOW)).toBe("DELAYED");
    // An attempt opened that has not taken its turn yet: DELAYED, even on the third.
    expect(retryOf(entry({ attempt: 3, attempt_open: true }), NOW)).toBe("DELAYED");
  });

  it("NOT_FINISHED once no attempt can come: the third FAILED, past 14 days, or a failure no try can get past", () => {
    expect(retryOf(entry({ attempt: 3 }), NOW)).toBe("NOT_FINISHED");
    expect(retryOf(entry({ recorded_at: ago(REWRITE_RETRY_LINE.lookBackMs + 1) }), NOW)).toBe("NOT_FINISHED");
    for (const code of ["PATH_REWRITE_MATERIAL_TOO_LARGE", "PATH_REWRITE_INPUT_EMPTY", "PATH_REWRITE_BUDGET_STOP", null]) {
      expect(retryOf(entry({ failure_code: code }), NOW), String(code)).toBe("NOT_FINISHED");
    }
  });

  it("a turn still writing is DELAYED on a later attempt or after half an hour; a fresh one, a finished one and one read before 0197 say nothing", () => {
    expect(retryOf(entry({ state: "WRITING", attempt: 2, taken_at: ago(60_000), recorded_at: null }), NOW)).toBe("DELAYED");
    expect(retryOf(entry({ state: "WRITING", taken_at: ago(REWRITE_RETRY_LINE.writingLongMs), recorded_at: null }), NOW)).toBe("DELAYED");
    expect(retryOf(entry({ state: "WRITING", taken_at: ago(60_000), recorded_at: null }), NOW)).toBeUndefined();
    expect(retryOf(entry({ state: "READY", failure_code: null }), NOW)).toBeUndefined();
    const { attempt: _attempt, ...before } = entry({});
    expect(retryOf(before, NOW)).toBeUndefined();
  });

  it("the failures a try can get past are the runner's own, code for code", () => {
    const suffixes = ["INPUT_UNREAD", "PARENT_UNREAD", "DIG_UNREAD", "DIG_PATHS_UNREAD", "ROLE_UNAVAILABLE", "UNEXPECTED_ERROR", "CHECK_UNAVAILABLE",
      "TRANSPORT_DEATH", "WRITE_REJECTED", "MATERIAL_TOO_LARGE", "INPUT_EMPTY", "ENVELOPE_EXHAUSTED", "BUDGET_STOP", "LANGUAGE_REFUSED"];
    for (const suffix of suffixes) {
      expect(REWRITE_RETRIABLE_FAILURES.has(suffix), suffix).toBe(retriableOnOurSide(`PATH_REWRITE_${suffix}`));
    }
    expect([...REWRITE_RETRIABLE_FAILURES].every((suffix) => retriableOnOurSide(`PATH_REWRITE_${suffix}`))).toBe(true);
  });

  it("a later attempt's rewrite id is its own, the same in the runner and on the page; attempt 1 keeps the dig's id", () => {
    expect(pathRewriteIdOf(DIG_A)).toBe(pathRewriteIdOfDig(DIG_A));
    expect(pathRewriteIdOf(DIG_A, 2)).toBe(pathRewriteIdOfDig(DIG_A, 2));
    expect(new Set([pathRewriteIdOf(DIG_A), pathRewriteIdOf(DIG_A, 2), pathRewriteIdOf(DIG_A, 3)]).size).toBe(3);
  });
});

describe("the runner keeps a private dig's failed rewrite for a later try", () => {
  it("within its 24 hours every writer down stores nothing: the turn stays taken, the wait grows; past them the FAILED row is stored", async () => {
    const store = memoryStore();
    const logged: Logged = [];
    const delays = delayedDigs();
    let now = NOW;
    const settings = settingsOver({ store, parent: parentOf(store), logged, digs: new Map([[DIG_A, dig()]]),
      extra: { giveUpMs: 24 * 60 * 60_000, delays, now: () => new Date(now) } });
    await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team({ haiku: down, deepseek: down, qwen: down }))));
    expect(store.rewrites).toEqual([]);
    expect(logged.find((line) => line.event === "PATH_REWRITE_DELAYED")?.detail).toMatchObject({ runId: DIG_A, attempt: 1,
      failureCode: "PATH_REWRITE_TRANSPORT_DEATH", retryInMs: 5 * 60_000 });
    expect(delays.due(DIG_A, now)).toBe(false);
    expect(logged.some((line) => line.event === "DIG_RESULT_NEEDS_A_PERSON")).toBe(false);
    // A day later the same failure is final: the row is stored FAILED and a person is told.
    now += 24 * 60 * 60_000 + 1;
    await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team({ haiku: down, deepseek: down, qwen: down }))));
    expect(store.rewrites).toMatchObject([{ digRunId: DIG_A, outcome: "FAILED", failureCode: "PATH_REWRITE_TRANSPORT_DEATH" }]);
    expect(logged.find((line) => line.event === "DIG_RESULT_NEEDS_A_PERSON")?.detail).toMatchObject({ runId: DIG_A, givenUp: true });
  });

  it("a try that gets through stores its row at once and clears the wait", async () => {
    const store = memoryStore();
    const delays = delayedDigs();
    delays.failed(DIG_A, NOW - 10 * 60_000);
    const settings = settingsOver({ store, parent: parentOf(store), digs: new Map([[DIG_A, dig()]]),
      extra: { giveUpMs: 24 * 60 * 60_000, delays, now: () => new Date(NOW) } });
    await runDigPathRewrite(settings, digSnapshot(DIG_A, membersOf(team())));
    expect(store.rewrites).toMatchObject([{ digRunId: DIG_A, outcome: "READY" }]);
    expect(delays.since(DIG_A)).toBeNull();
  });
});

