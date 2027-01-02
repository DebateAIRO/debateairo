import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ContractClient } from "@debateai/contract";
import type { Answer, AnswerIndex, InvestigationReports, RunProjection } from "../../packages/contract/src/index.js";
import { STORY_FIXTURE_ANSWER } from "../../apps/ui/lib/v3/storyFixture.js";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import { digLinksFor, type IndexEntry } from "../../apps/ui/lib/v4/digIndex.js";
import { lateIsNull } from "../../apps/ui/lib/lateIsNull.js";
import { digIndexFor, readReportFirst } from "../../apps/ui/lib/v4/reportFirstRead.js";
import type { V4Path } from "../../apps/ui/lib/v4/types.js";

/*
 * The report page's first read, made by the page's server (screen flicker check, 1 Jan 2027): lib/v4/reportFirstRead.ts. Only a whole
 * read is handed to the page; anything less hands over nothing, so the browser reads as before. The rows it hands over for the digs
 * give the same digs as the account's whole list. Made-up texts only.
 */

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const RUN = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";

const entry = (runId: string, questionLine: string, sequence: number): IndexEntry => ({ runId, questionLine, createdAtSequence: sequence, firstSequence: sequence });

describe("digIndexFor: the rows handed to the page", () => {
  const parent = "Should a made-up town build a tram?";
  const ZERO = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
  const path: V4Path = { id: "path-1", fate: "HELD_UP", line: "The made-up tram pays for itself.", points: [], counts: ZERO, unchecked: 0, open: [] };
  const dig = digQuestion({ kind: "path", path }, parent, CATALOG, "en");
  const whole = [
    entry(RUN, parent, 10),
    entry("22222222-2222-4222-8222-222222222222", dig, 20),
    // An older debate with the same words: a row the dig could have been started from.
    entry("33333333-3333-4333-8333-333333333333", parent, 5),
    ...Array.from({ length: 40 }, (_, at) => entry(`44444444-4444-4444-8444-${String(at).padStart(12, "0")}`, `An unrelated made-up question ${at}?`, 100 + at))
  ];

  it("keeps the debate's own row, its digs and the rows a dig could have come from, and drops the rest", () => {
    expect(digIndexFor(RUN, parent, whole, CATALOG).map((row) => row.runId)).toEqual([whole[0]!.runId, whole[1]!.runId, whole[2]!.runId]);
  });

  it("gives the same digs as the whole list", () => {
    const kept = digIndexFor(RUN, parent, whole, CATALOG);
    expect(digLinksFor(RUN, parent, null, kept, CATALOG)).toEqual(digLinksFor(RUN, parent, null, whole, CATALOG));
    expect(digLinksFor(RUN, parent, null, whole, CATALOG).map((link) => link.childRunId)).toEqual(["22222222-2222-4222-8222-222222222222"]);
  });
});

describe("readReportFirst: a whole read or nothing", () => {
  const run = (state: RunProjection["state"]): RunProjection =>
    ({ run_ref: RUN, question_line: STORY_FIXTURE_ANSWER.question_line, state, terminal_reason: null, hold_until: null }) as RunProjection;
  const answer: Answer = { ...STORY_FIXTURE_ANSWER, run_ref: RUN };
  const investigation = (over: Partial<InvestigationReports> = {}): InvestigationReports =>
    ({ investigation_id: null, root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null, ...over }) as InvestigationReports;
  const index: AnswerIndex = { items: [], open_runs: [], total: 0 } as unknown as AnswerIndex;
  function client(over: Partial<Record<keyof ContractClient, unknown>> = {}) {
    const calls = vi.fn(async () => ({ run_ref: RUN, paths: [], whole: [], totals: { ais: 5, calls: 9, searches: 0, pages: 0, digs: 0 } }));
    return {
      calls,
      client: {
        readRun: async () => run("SETTLED"),
        readRunAnswer: async () => answer,
        readAnswer: async () => answer,
        readAnswerStory: async () => { throw new Error("a dig's answer has no story"); },
        readInvestigation: async () => investigation(),
        readAnswerIndex: async () => index,
        readDigLinks: async () => ({ parent: null, children: [] }),
        recordDigLink: async () => undefined,
        readRunCalls: calls,
        readRunVisibility: async () => ({ run_ref: RUN, state: "PRIVATE" }),
        ...over
      } as unknown as ContractClient
    };
  }

  it("a finished debate with no report: handed over, and the totals line (only a report's cover shows it) is not asked for", async () => {
    const { client: reads, calls } = client();
    const first = await readReportFirst(RUN, reads, CATALOG);
    expect(first).not.toBeNull();
    expect(first!.load.runId).toBe(RUN);
    expect(first!.investigation.versions).toEqual([]);
    expect(first!.views).toEqual([]);
    expect(first!.totals).toBeNull();
    expect(calls).not.toHaveBeenCalled();
    expect(first!.visibility).toEqual({ run_ref: RUN, state: "PRIVATE" });
  });

  it("the visibility read the public mark is said from comes with it; a failed visibility read leaves only the mark out", async () => {
    const ref = "f1000000-0000-4000-8000-000000000001";
    const shown = client({ readRunVisibility: async () => ({ run_ref: RUN, state: "PUBLISHED", public_ref: ref }) });
    expect((await readReportFirst(RUN, shown.client, CATALOG))!.visibility).toEqual({ run_ref: RUN, state: "PUBLISHED", public_ref: ref });
    const failing = client({ readRunVisibility: async () => { throw new Error("down"); } });
    const first = await readReportFirst(RUN, failing.client, CATALOG);
    expect(first).not.toBeNull();
    expect(first!.visibility).toBeNull();
  });

  it("a report that stands brings its totals line; a failed totals read leaves only the line out", async () => {
    const stands = investigation({ current: 1, versions: [{ report_version: 1, state: "READY" }] as never });
    const { client: reads, calls } = client({ readInvestigation: async () => stands });
    expect((await readReportFirst(RUN, reads, CATALOG))!.totals).toEqual({ ais: 5, calls: 9, searches: 0, pages: 0, digs: 0 });
    expect(calls).toHaveBeenCalledTimes(1);
    const failing = client({ readInvestigation: async () => stands, readRunCalls: async () => { throw new Error("down"); } });
    const first = await readReportFirst(RUN, failing.client, CATALOG);
    expect(first).not.toBeNull();
    expect(first!.totals).toBeNull();
  });

  it("failed dig records leave the records out, as in the browser; the rest is handed over", async () => {
    const { client: reads } = client({ readDigLinks: async () => { throw new Error("down"); } });
    expect((await readReportFirst(RUN, reads, CATALOG))!.records).toBeNull();
  });

  it("hands over nothing, and never throws, when a part is missing", async () => {
    const nothing = async (over: Partial<Record<keyof ContractClient, unknown>>) => readReportFirst(RUN, client(over).client, CATALOG);
    // The debate still runs.
    expect(await nothing({ readRun: async () => run("RUNNING") })).toBeNull();
    // A read fails: the debate's, the versions', the question list's.
    expect(await nothing({ readRun: async () => { throw new Error("down"); } })).toBeNull();
    expect(await nothing({ readInvestigation: async () => { throw new Error("down"); } })).toBeNull();
    expect(await nothing({ readAnswerIndex: async () => { throw new Error("down"); } })).toBeNull();
    // A dig's report address moves to the first question's report: the browser's to do.
    expect(await nothing({ readInvestigation: async () => investigation({ root_run_id: OTHER }) })).toBeNull();
    // A version being written says when it started by the browser's clock.
    expect(await nothing({ readInvestigation: async () => investigation({ versions: [{ report_version: 1, state: "WRITING", waiting_for_digs: 0, closed_at: "2026-10-31T09:00:00.000Z" }] as never }) })).toBeNull();
  });
});

describe("lateIsNull", () => {
  it("answers the read when it is in time, and null when it is late", async () => {
    expect(await lateIsNull(Promise.resolve(7), 50)).toBe(7);
    expect(await lateIsNull(new Promise<number>(() => undefined), 5)).toBeNull();
  });
});
