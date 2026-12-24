import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PublicDebateSchema, PublicRunCallsSchema, RUN_TOTALS_LIMITS, RunCallsSchema, RunTotalsSchema, type RunCalls } from "@debateai/contract";
import { callPlaceOf, callSiteOfTry, makerKey, runAndDigsBelow, runCallsOf, runTotalsOf, type RunTotalsRows } from "@debateai/serve";
import { webMakerSlug } from "../../apps/runner/src/web-step.js";

/*
 * How many AI calls a debate's paths made, and what for (packages/serve run-calls.ts). The fixture is the call sites of every
 * model-call try of one r38 practice debate (Plus, 5 paths, web on), oldest first; its numbers were checked by hand against
 * the shape of that debate: 5 points per path, 3 graders per point, one check per point.
 */

const RUN = "7fcd7ff8-ef1c-4969-afc6-5a7bcf272bf2";
const NODE = "48b9ad3b-7be4-4ffb-ad89-6e0baa7d45f4";
const none = (): number | null => null;

function counted(calls: RunCalls): Record<string, string> {
  const line = (counts: RunCalls["whole"]): string => counts.map((one) => `${one.kind} ${one.calls}+${one.retries}`).join(", ");
  return Object.fromEntries([...calls.paths.map((path) => [path.path_id, line(path.counts)]), ["whole", line(calls.whole)]]);
}

describe("each call site's kind and path", () => {
  const cases: readonly (readonly [string, string, number | null])[] = [
    ["WEB:plan:1", "WEB", 0],
    ["WEB:plan:5:seat:runnerUp", "WEB", 4],
    ["WEB:plan", "WEB", null],
    ["WEB:read1:0:2", "WEB", 0],
    ["WEB:pick:3", "WEB", 3],
    ["WEB:read-top:4:2", "WEB", 4],
    ["WEB:prepick:2", "WEB", 2],
    ["JUDGE", "ARGUING", 0],
    ["JUDGE:root:secondary", "ARGUING", 1],
    ["JUDGE:root:4", "ARGUING", 4],
    ["JUDGE:critic:root3:r1:p17", "ARGUING", 3],
    ["JUDGE:defender:root0:r2:p6", "ARGUING", 0],
    ["JUDGE:cross-root:2->0", "ARGUING", 2],
    [`JUDGE:review:${NODE}`, "CHECKING", 1],
    [`JUDGE:review:catch-up:inv-1:${NODE}`, "CHECKING", 1],
    ["PANEL:root:preview:deepseek-v4-1-flash", "SCORING", 0],
    ["PANEL:JUDGE:root:secondary:preview:claude-haiku-5-5", "SCORING", 1],
    ["PANEL:JUDGE:critic:root4:r1:p23:preview:mimo-v2-6-pro", "SCORING", 4],
    ["PANEL:path:b3:r1:preview:claude-haiku-5-5", "SCORING", 2],
    ["PANEL:path:root1:r2:preview:claude-haiku-5-5", "SCORING", 1],
    // A part of a group too much for one call (stage 2, Task 28c).
    ["PANEL:path:b3:r1:preview:claude-haiku-5-5:part2", "SCORING", 2],
    ["PATH_OUTCOME:WRITER:2:1", "SUMMING", 1],
    ["PATH_OUTCOME:CHECKER:5:1:BACKUP", "SUMMING", 4],
    ["REPAIR:STRUCTURE:PATH_OUTCOME:CHECKER:5:1", "SUMMING", 4],
    ["PATH_REWRITE:SUGGEST:3", "SUMMING", 2],
    ["PATH_REWRITE:SUGGEST:96", "SUMMING", null],
    ["COMPOSER:SYNTHESIZER:RETRY:2", "ANSWER", null],
    ["POST_COMPOSE_R9:EVALUATOR:2", "ANSWER", null],
    // The end game: an attacker's call is the answer's, and so is its broken reply put back into its form.
    ["ENDGAME:ATTACK:1", "ANSWER", null],
    ["REPAIR:STRUCTURE:ENDGAME:ATTACK:4", "ANSWER", null],
    // What the debate left open is argued for the answer too, on no path's count: the number is the leftover's, never a path's.
    ["LEFTOVER:ATTACK:1", "ANSWER", null],
    ["LEFTOVER:REPLY:2", "ANSWER", null],
    ["STORY:STORYTELLER:1", "STORY", null],
    ["VERDICT:investigate:2", "OTHER", null],
    ["MAP:gap-paths:1", "OTHER", null],
    ["SOMETHING:NEW:3", "OTHER", null]
  ];
  it.each(cases)("%s is %s on place %s", (key, kind, pathAt) => {
    const place = callPlaceOf(key, (nodeId) => (nodeId === NODE ? 1 : null));
    expect({ kind: place.kind, pathAt: place.pathAt }).toEqual({ kind, pathAt });
  });

  it("names a place only for one of the eight paths", () => {
    expect(callPlaceOf("WEB:plan:9", none).pathAt).toBeNull();
    expect(callPlaceOf("WEB:plan:0", none).pathAt).toBeNull();
    expect(callPlaceOf("JUDGE:root:8", none).pathAt).toBeNull();
    expect(callPlaceOf(`JUDGE:review:${NODE}`, none).pathAt).toBeNull();
  });

  it("files a retry, a backup, a repair and a seat under the call site they try again", () => {
    expect(callSiteOfTry("REPAIR:STRUCTURE:PATH_OUTCOME:CHECKER:5:1")).toBe("PATH_OUTCOME:CHECKER:5:1");
    expect(callSiteOfTry("PATH_OUTCOME:CHECKER:5:1:BACKUP")).toBe("PATH_OUTCOME:CHECKER:5:1");
    expect(callSiteOfTry("WEB:plan:2:seat:runnerUp")).toBe("WEB:plan:2");
    expect(callSiteOfTry("COMPOSER:SYNTHESIZER:RETRY:2")).toBe(callSiteOfTry("COMPOSER:SYNTHESIZER:INITIAL:1"));
    // Each grader of a point is its own call.
    expect(callSiteOfTry("PANEL:JUDGE:root:2:preview:a")).not.toBe(callSiteOfTry("PANEL:JUDGE:root:2:preview:b"));
  });
});

describe("a debate's calls", () => {
  it("counts the first try at a call site as the call and every later try as a retry", () => {
    const calls = runCallsOf({
      runRef: RUN,
      tries: ["JUDGE:root:2", "JUDGE:root:2", "PATH_OUTCOME:CHECKER:3:1", "PATH_OUTCOME:CHECKER:3:1:BACKUP", "STORY:CHECKER:1"]
        .map((callSiteKey) => ({ callSiteKey })),
      pathOfNode: none
    });
    expect(counted(calls)).toEqual({ b3: "ARGUING 1+1, SUMMING 1+1", whole: "STORY 1+0" });
  });

  it("counts every try of the practice debate, each path's by kind, in the kinds' order", () => {
    const fixture = JSON.parse(readFileSync(new URL("../fixtures/run-calls/plus-five-paths.json", import.meta.url), "utf8")) as {
      tries: string[]; rootPlaceOf: Record<string, number>;
    };
    const calls = runCallsOf({
      runRef: RUN,
      tries: fixture.tries.map((callSiteKey) => ({ callSiteKey })),
      pathOfNode: (nodeId) => fixture.rootPlaceOf[nodeId] ?? null
    });
    expect(counted(calls)).toEqual({
      b1: "WEB 7+0, ARGUING 5+0, SCORING 15+0, CHECKING 5+0, SUMMING 3+0",
      b2: "WEB 7+0, ARGUING 5+0, SCORING 15+0, CHECKING 5+0, SUMMING 3+0",
      b3: "WEB 6+0, ARGUING 5+1, SCORING 15+3, CHECKING 5+0, SUMMING 3+0",
      b4: "WEB 6+0, ARGUING 5+2, SCORING 15+1, CHECKING 5+0, SUMMING 5+1",
      b5: "WEB 4+0, ARGUING 5+1, SCORING 15+2, CHECKING 5+0, SUMMING 3+3",
      whole: "ANSWER 3+3, STORY 3+0, OTHER 3+0"
    });
    const all = [...calls.paths.flatMap((path) => path.counts), ...calls.whole].reduce((sum, one) => sum + one.calls + one.retries, 0);
    expect(all).toBe(fixture.tries.length);
    expect(RunCallsSchema.parse(calls)).toEqual(calls);
  });

  it("is an empty count for a debate with no calls yet", () => {
    expect(runCallsOf({ runRef: RUN, tries: [], pathOfNode: none })).toEqual({ run_ref: RUN, paths: [], whole: [] });
  });
});

describe("the shapes", () => {
  it("refuses a kind with no calls, a kind twice or out of order, and paths out of order", () => {
    const one = { kind: "WEB", calls: 1, retries: 0 };
    expect(RunCallsSchema.safeParse({ run_ref: RUN, paths: [], whole: [{ kind: "WEB", calls: 0, retries: 0 }] }).success).toBe(false);
    expect(RunCallsSchema.safeParse({ run_ref: RUN, paths: [], whole: [one, one] }).success).toBe(false);
    expect(RunCallsSchema.safeParse({ run_ref: RUN, paths: [], whole: [{ ...one, kind: "STORY" }, one] }).success).toBe(false);
    expect(PublicRunCallsSchema.safeParse({ paths: [{ path_id: "b2", counts: [one] }, { path_id: "b1", counts: [one] }] }).success).toBe(false);
    expect(PublicRunCallsSchema.safeParse({ paths: [{ path_id: "b1", counts: [one] }], whole: [] }).success).toBe(false);
  });

  it("lets a shared debate carry its paths' calls, and one published before them still parses", () => {
    const calls = PublicDebateSchema.shape.calls;
    expect(calls.safeParse(undefined).success).toBe(true);
    expect(calls.safeParse({ paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 1 }] }] }).success).toBe(true);
  });
});

/* ----------------------------------------------------------------- the totals of a debate and its digs */

const ROOT = "00000000-0000-4000-8000-000000000001";
const DIG = "00000000-0000-4000-8000-000000000002";
const DEEPER = "00000000-0000-4000-8000-000000000003";
const OTHER = "00000000-0000-4000-8000-000000000004";
const member = (runId: string, parent: string | null) => ({ run_id: runId, parent_run_id: parent, places: [], mode: null, joined_at: "2026-11-30T10:00:00.000Z" });
const rows = (input: Partial<RunTotalsRows>): RunTotalsRows => ({ runIds: [ROOT], tries: [], searches: [], readings: [], ...input });

describe("the runs a debate's totals count", () => {
  it("is the run asked and every dig below it, never its parent or a sibling", () => {
    const members = [member(ROOT, null), member(DIG, ROOT), member(DEEPER, DIG), member(OTHER, ROOT)];
    expect(runAndDigsBelow(ROOT, members)).toEqual([ROOT, DIG, OTHER, DEEPER]);
    expect(runAndDigsBelow(DIG.toUpperCase(), members)).toEqual([DIG, DEEPER]);
    expect(runAndDigsBelow(OTHER, members)).toEqual([OTHER]);
  });

  it("is the run alone when it is in no investigation", () => {
    expect(runAndDigsBelow(ROOT, [])).toEqual([ROOT]);
  });
});

describe("a debate's totals", () => {
  it("compares makers in the runner's maker shape, so a reading's maker and a model row's are the same company", () => {
    for (const name of ["Z.AI", "DeepSeek", "OpenAI", "Alibaba", "Xiaomi", "Anthropic", "Maker X", "--odd--", "", "provider:hosted-x"]) {
      expect(makerKey(name), name).toBe(webMakerSlug(name));
    }
  });

  it("counts each maker once, through the reviewed rows, the recorded reply's maker, or the ref itself", () => {
    const totals = runTotalsOf(rows({
      tries: [
        // Two refs of one GLM model, and Luna: two makers.
        { actorRef: "preview:fixture-a", maker: null }, { actorRef: "preview:fixture-b", maker: "something else" },
        { actorRef: "preview:gpt-6-luna-nanogpt", maker: null },
        // The removed Amazon route's ref has no reviewed row any more: the maker its reply recorded counts (OpenAI again).
        { actorRef: "preview:gpt-6-luna", maker: "OpenAI" },
        // A ref with no reviewed row: its maker as another try of it recorded it.
        { actorRef: "provider:hosted-x", maker: null }, { actorRef: "provider:hosted-x", maker: "Maker X" },
        // A ref nobody recorded a maker for stands for one maker of its own.
        { actorRef: "provider:unknown", maker: null }
      ],
      // A reading reused from an earlier debate made no try here; its maker still took part. "openai" is OpenAI above.
      readings: [{ pageId: "p1", maker: "xiaomi", outcome: "READ" }, { pageId: "p1", maker: "openai", outcome: "READ" }]
    }));
    expect(totals).toEqual({ ais: 5, calls: 7, searches: 0, pages: 1, digs: 0, first_searches: 0 });
  });

  it("counts the searches that were sent and each page read once", () => {
    const totals = runTotalsOf(rows({
      runIds: [ROOT, DIG],
      searches: [{ outcome: "FOUND" }, { outcome: "EMPTY" }, { outcome: "FAILED" }, { outcome: "REFUSED" }],
      readings: [
        { pageId: "P1", maker: "z.ai", outcome: "READ" }, { pageId: "p1", maker: "deepseek", outcome: "READ" },
        { pageId: "p2", maker: "z.ai", outcome: "FAILED" }, { pageId: "p3", maker: "alibaba", outcome: "READ" }
      ]
    }));
    // The searches carry no mark of whose they were, so the first debate's own are not known.
    expect(totals).toEqual({ ais: 3, calls: 0, searches: 3, pages: 2, digs: 1 });
  });

  it("counts the first debate's own searches apart from its digs', when each search says whose it was", () => {
    const sent = (first: boolean, outcome = "FOUND") => ({ outcome, first });
    // Only the digs searched: the first debate's own are none.
    expect(runTotalsOf(rows({ runIds: [ROOT, DIG], searches: [sent(false), sent(false, "EMPTY")] })))
      .toEqual({ ais: 0, calls: 0, searches: 2, pages: 0, digs: 1, first_searches: 0 });
    // The first debate searched too; a held-back search is not counted for either.
    expect(runTotalsOf(rows({ runIds: [ROOT, DIG], searches: [sent(true), sent(true, "REFUSED"), sent(false)] })))
      .toEqual({ ais: 0, calls: 0, searches: 2, pages: 0, digs: 1, first_searches: 1 });
    // A debate with no dig: every search is its own, marked or not.
    expect(runTotalsOf(rows({ searches: [{ outcome: "FOUND" }] }))).toEqual({ ais: 0, calls: 0, searches: 1, pages: 0, digs: 0, first_searches: 1 });
  });

  it("does not count them apart for a run that is itself a dig: a dig is no first debate", () => {
    const sent = (first: boolean) => ({ outcome: "FOUND", first });
    expect(runTotalsOf(rows({ runIds: [DIG, DEEPER], searches: [sent(false)], firstIsDig: true })))
      .toEqual({ ais: 0, calls: 0, searches: 1, pages: 0, digs: 1 });
    expect(runTotalsOf(rows({ runIds: [DIG], searches: [sent(true)], firstIsDig: true }))).toEqual({ ais: 0, calls: 0, searches: 1, pages: 0, digs: 0 });
  });

  it("counts every try of the practice debate as its calls, as its paths' and its own counts add up", () => {
    const fixture = JSON.parse(readFileSync(new URL("../fixtures/run-calls/plus-five-paths.json", import.meta.url), "utf8")) as { tries: string[] };
    const calls = runCallsOf({ runRef: RUN, tries: fixture.tries.map((callSiteKey) => ({ callSiteKey })), pathOfNode: none });
    const all = [...calls.paths.flatMap((path) => path.counts), ...calls.whole].reduce((sum, one) => sum + one.calls + one.retries, 0);
    const totals = runTotalsOf(rows({ tries: fixture.tries.map(() => ({ actorRef: "preview:deepseek-v4-1-flash", maker: null })) }));
    expect(totals.calls).toBe(all);
    expect(totals.ais).toBe(1);
  });

  it("is all zero for a debate with nothing yet, and holds a count past the contract's limit at the limit", () => {
    expect(runTotalsOf(rows({}))).toEqual({ ais: 0, calls: 0, searches: 0, pages: 0, digs: 0, first_searches: 0 });
    const many = runTotalsOf(rows({
      runIds: Array.from({ length: RUN_TOTALS_LIMITS.digsMax + 3 }, (_, at) => `run-${String(at)}`),
      tries: Array.from({ length: RUN_TOTALS_LIMITS.aisMax + 5 }, (_, at) => ({ actorRef: `provider:${String(at)}`, maker: null }))
    }));
    expect(many.digs).toBe(RUN_TOTALS_LIMITS.digsMax);
    expect(many.ais).toBe(RUN_TOTALS_LIMITS.aisMax);
  });
});

describe("the totals' shapes", () => {
  const totals = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
  it("rides last and optional on the owner's read and the shared copy, so answers and copies from before still parse", () => {
    expect(RunCallsSchema.parse({ run_ref: RUN, paths: [], whole: [] })).toEqual({ run_ref: RUN, paths: [], whole: [] });
    expect(RunCallsSchema.parse({ run_ref: RUN, paths: [], whole: [], totals }).totals).toEqual(totals);
    expect(Object.keys(RunCallsSchema.shape)).toEqual(["run_ref", "paths", "whole", "totals"]);
    expect(Object.keys(PublicRunCallsSchema.shape)).toEqual(["paths", "totals"]);
    expect(PublicRunCallsSchema.safeParse({ paths: [] }).success).toBe(true);
    expect(PublicDebateSchema.shape.calls.safeParse({ paths: [], totals }).success).toBe(true);
  });

  it("takes whole counts only, within their limits, and no other member", () => {
    expect(RunTotalsSchema.safeParse({ ...totals, ais: -1 }).success).toBe(false);
    expect(RunTotalsSchema.safeParse({ ...totals, calls: 1.5 }).success).toBe(false);
    expect(RunTotalsSchema.safeParse({ ...totals, ais: RUN_TOTALS_LIMITS.aisMax + 1 }).success).toBe(false);
    expect(RunTotalsSchema.safeParse({ ...totals, makers: ["openai"] }).success).toBe(false);
    const { digs: _digs, ...noDigs } = totals;
    expect(RunTotalsSchema.safeParse(noDigs).success).toBe(false);
  });

  it("takes the first debate's own searches when given, never more than all the searches", () => {
    expect(RunTotalsSchema.safeParse(totals).success).toBe(true);
    expect(RunTotalsSchema.parse({ ...totals, first_searches: 0 }).first_searches).toBe(0);
    expect(RunTotalsSchema.safeParse({ ...totals, first_searches: totals.searches }).success).toBe(true);
    expect(RunTotalsSchema.safeParse({ ...totals, first_searches: totals.searches + 1 }).success).toBe(false);
    expect(RunTotalsSchema.safeParse({ ...totals, first_searches: -1 }).success).toBe(false);
  });
});
