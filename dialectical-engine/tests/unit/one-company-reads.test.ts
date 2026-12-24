/**
 * The reads of a one-company debate (the door): the fact comes from the run's own receipt at each read, never stored twice. These
 * cases pin the pure parts; the database reads are walked end to end in tests/integration/one-company-ask.test.ts.
 *  - the report mail's params carry `oneCompany: "true"` only for such a debate, every other mail's params as before; and
 *    `otherCompanyChecked: "true"` only beside it, once AIs of another company checked something in it;
 *  - the totals count models (`models`) only for a run whose own receipt says one company, every other run's totals as before;
 *  - the dig brief reads a point as the trust rule reads it for one company: an agreed point is still argued, never "Sure".
 * Every value is made up.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Answer } from "@debateai/contract";
import { runTotalsOf, type RunTotalsRows } from "@debateai/serve";
import { briefSourceOfAnswer, ownBriefSourceOf } from "../../apps/api/src/dig-brief-material.js";
import { oneCompanyPanelOf } from "../../apps/api/src/index.js";
import { reportMailParams } from "../../apps/api/src/report-mail.js";

const APP = "https://example.test";
const RUN = "6c0b4c2e-1111-4a6a-8b1a-000000000011";

describe("the report mail's one-company flag", () => {
  it("sent only for a one-company debate; every other mail's params are exactly as before", () => {
    const before = reportMailParams({ appUrl: APP, rootRunId: RUN, missing: null });
    expect(Object.keys(before).sort()).toEqual(["pdfLanguage", "pdfTooLarge", "reportUrl"]);
    expect(reportMailParams({ appUrl: APP, rootRunId: RUN, missing: null, oneCompany: false })).toEqual(before);
    expect(reportMailParams({ appUrl: APP, rootRunId: RUN, missing: "SIZE", oneCompany: true }))
      .toEqual({ ...reportMailParams({ appUrl: APP, rootRunId: RUN, missing: "SIZE" }), oneCompany: "true" });
    expect(reportMailParams({ appUrl: APP, rootRunId: RUN, missing: null, oneCompany: true, otherCompanyChecked: true }))
      .toEqual({ ...before, oneCompany: "true", otherCompanyChecked: "true" });
    // Never said of a debate several companies wrote.
    expect(reportMailParams({ appUrl: APP, rootRunId: RUN, missing: null, oneCompany: false, otherCompanyChecked: true })).toEqual(before);
  });
});

describe("the totals of a one-company debate count its models", () => {
  const rows: RunTotalsRows = Object.freeze({
    runIds: [RUN],
    tries: [
      { actorRef: "preview:deepseek-v4-1-flash", maker: "DeepSeek", count: 11 },
      { actorRef: "preview:deepseek-v4-1-flash-1017", maker: "DeepSeek", count: 22 },
      { actorRef: "preview:deepseek-v4-1-flash", maker: "DeepSeek", count: 33 }
    ],
    searches: [],
    readings: []
  });

  it("one company, two models: `ais` 1 (companies) and `models` 2", () => {
    expect(runTotalsOf({ ...rows, oneCompany: true })).toMatchObject({ ais: 1, models: 2, calls: 66 });
  });

  it("a run without the receipt's member: no `models`, the totals as before, even when every try is one company's", () => {
    const totals = runTotalsOf(rows);
    expect(totals).not.toHaveProperty("models");
    expect(runTotalsOf({ ...rows, oneCompany: false })).toEqual(totals);
  });

  it("a one-company root with a dig of several companies below it: no `models` (`ais` counts more than one company)", () => {
    const mixed = runTotalsOf({ ...rows, oneCompany: true, tries: [...rows.tries, { actorRef: "preview:mimo-v2-6-pro", maker: "Xiaomi", count: 11 }] });
    expect(mixed.ais).toBe(2);
    expect(mixed).not.toHaveProperty("models");
  });

  it("a one-company run with no try yet: no `models` (nothing was counted)", () => {
    expect(runTotalsOf({ ...rows, tries: [], oneCompany: true })).not.toHaveProperty("models");
  });
});

describe("the dig brief reads a point by the one-company trust rule", () => {
  const answer = {
    question_line: "Is it so?",
    nodes: [{ node_id: "n1", claim: "An agreed point.", review: { outcome: "agree" }, staleness_state: "FRESH", way_of_knowing: "REASONING" },
      { node_id: "n2", claim: "A disputed point.", review: { outcome: "dispute" }, staleness_state: "FRESH", way_of_knowing: "REASONING" }],
    edges: [],
    composed_text: [{ text: "The answer." }],
    reversal_point: "",
    residual_objections: []
  } as unknown as Answer;

  /** What stays open: the disputed point alone; the agreed one is no open question, whichever company's AI agreed with it. */
  const OPEN = [{ id: "n2", text: "A disputed point.", stillArgued: true }];

  it("the owner's brief reads the fact from the debate's own receipt (the application's read), by the debate's id", async () => {
    const asked: string[] = [];
    const reads = (oneCompany: boolean) => ({ readRunOneCompanyShown: async (runId: string) => { asked.push(runId); return oneCompany; } });
    expect((await ownBriefSourceOf(reads(true), RUN, answer, null)).loosePoints).toEqual(OPEN);
    expect((await ownBriefSourceOf(reads(false), RUN, answer, null)).loosePoints).toEqual(OPEN);
    expect((await ownBriefSourceOf({}, RUN, answer, null)).loosePoints).toEqual(OPEN);
    expect(asked).toEqual([RUN, RUN]);
  });

  it("the dig brief route reads the owner's debate through it, with the debate's own id (source pin)", () => {
    expect(readFileSync("apps/api/src/index.ts", "utf8"))
      .toContain("source = await ownBriefSourceOf(options.application, asked.parent_run_id, answer, story?.body ?? null);");
  });

  it("an agreed point is no open question, for several companies and for one", () => {
    expect(briefSourceOfAnswer(answer, null).loosePoints).toEqual(OPEN);
    expect(briefSourceOfAnswer(answer, null, true).loosePoints).toEqual(OPEN);
  });
});

describe("which ask is a one-company debate", () => {
  const start = Object.freeze({ paths: 3, pathsSource: "MENU" as const });
  it("a start and every model of one company (models counted as companies); never without a start, never with no model", () => {
    expect(oneCompanyPanelOf([{ maker: "DeepSeek" }, { maker: "DeepSeek" }], start)).toBe(true);
    expect(oneCompanyPanelOf([{ maker: "Anthropic" }], start)).toBe(true);
    expect(oneCompanyPanelOf([{ maker: "DeepSeek" }, { maker: "Z.AI" }], start)).toBe(false);
    expect(oneCompanyPanelOf([{ maker: "DeepSeek" }], null)).toBe(false);
    expect(oneCompanyPanelOf([], start)).toBe(false);
  });
});
