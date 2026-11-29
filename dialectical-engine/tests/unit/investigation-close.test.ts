// tests/unit/investigation-close.test.ts
// W5-1: "Write my report" — the closing over the dossier: the answer (Haiku) and its check (GLM), the story and its check,
// at most 2 rounds each (Free's slim report 1), output caps 16K / 80K, one fence for the whole closing (F5), every Haiku
// call under 100K tokens, the cost by the engine's own counting inside the plan's reserve (read from the plans), the
// wait for running digs and their rewrites (F7 A), versions (the later one reads the earlier
// answer, F8 A), the newest rewrite covered, and the "paths changed since your report" count 0 right after a report and 1
// after the next rewrite. The wipe on close is 0133's, in the same transaction as the close (the integration test).
// V4 start step, Task 50c: a report whose root question states what the person cares about says how that goal fares (the drafts).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { InvestigationReportStorySchema } from "@debateai/contract";
import type { PathRewriteEntry } from "@debateai/db";
import {
  ANTHROPIC_DOSSIER_FIRST_SYSTEM, ProviderCallFailedError, anthropicMessagesRequestBody, previewThinkingStepOf, readPromptFrame, type ProviderCallRequest
} from "@debateai/providers";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, closingReservesOf } from "@debateai/register";
import { engineContractHash, ENGINE_SEALED_CONTRACT_IDS } from "../../apps/runner/src/engine-contracts.js";
import {
  closeInvestigation, closingRandomBytes, investigationReportIdOf, type InvestigationCloseSettings, type InvestigationReportContent,
  type InvestigationReportSettled
} from "../../apps/runner/src/investigation-close.js";
import { buildInvestigationDossier, investigationReportGuard } from "../../apps/runner/src/investigation-dossier.js";
import {
  REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT, REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT, REPORT_ANSWER_V5_PROMPT_CONTRACT, writeOverallAnswer,
  type StoryRoleMaker
} from "@debateai/story";
import { pathRewriteBodyBytes, pathRewriteBodyFits } from "../../apps/runner/src/path-rewrite-material.js";
import { latestWrittenReportOf, servePathRewrites, type RewriteTurn } from "../../packages/serve/src/path-rewrites.js";
import {
  CLOSING_RESERVES, DIG_FAILED, DIG_NESTED, DIG_READY, INVESTIGATION, OBJECTION, ROOT, STORY_OBJECTION, closingOf, contractOf, deepChain, fieldsOf,
  investigationInput, memoryReports, projectedMicrosOf, satisfiedCheck, settingsOver, team
} from "../support/investigation-close-world.js";

const PAID_RESERVE = CLOSING_RESERVES.paid;
const FREE_RESERVE = CLOSING_RESERVES.free;

describe("W5-1 Write my report: the closing", () => {
  it("writes the answer, its check, the story and its check, and stores one version sealed under the root's key", async () => {
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");

    const record = store.records[0]!;
    expect(record).toMatchObject({ investigationId: INVESTIGATION, reportVersion: 1, reportId: investigationReportIdOf(INVESTIGATION, 1),
      outcome: "READY", storyOutcome: "READY", failureCode: null, ladderStep: 1, leftOut: 0, answerRounds: 1, storyRounds: 1,
      coveredRewrite: { rewriteId: "88888888-8888-4888-8888-888888888888", recordedAt: "2026-10-31T12:05:00.000Z" } });
    expect(record.writerLineage).toMatchObject({ maker: "Anthropic", provider_ref: "ref-haiku" });
    expect(record.checkerLineage).toMatchObject({ maker: "Z.AI", provider_ref: "ref-glm" });
    expect(record.content?.envelope).toEqual({ sealedFor: ROOT, key: record.reportId });
    const content = store.contents.get(record.reportId) as InvestigationReportContent;
    expect(content.answer.segments).toEqual(["Build the pier for rush hour; winter crowds do not need it, so expect it half empty from November."]);
    // The story's cards are turned back into the digs' runs; refs never reach the person.
    expect(InvestigationReportStorySchema.parse(content.story).how_it_went.map((entry) => entry.dig_run_id)).toEqual([DIG_READY, DIG_NESTED, DIG_FAILED]);
    expect(JSON.stringify(content)).not.toMatch(/\b[AGPW][0-9]+\b/u);
    expect(content.shortened).toBe(false);
    expect(content.sources.every((source) => Array.from(source.quote).length <= 120)).toBe(true);

    // The four calls: Haiku writes, GLM checks, on the story lane at the report's own sites, under the engine seal, root run.
    expect(vendors.haiku.requests.map((request) => [request.callSiteKey, request.role, request.lane, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER:1", "SYNTHESIZER", "story", "report.answer.v4"],
      ["INVESTIGATION_REPORT:STORY:1", "SYNTHESIZER", "story", "report.story.v1"]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, request.role, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR", "report.answer-check.v3"],
      ["INVESTIGATION_REPORT:STORY_CHECK:1", "EVALUATOR", "report.story-check.v1"]]);
    for (const request of [...vendors.haiku.requests, ...vendors.glm.requests]) {
      expect(request.runId).toBe(ROOT);
      expect(request.contractHash).toBe(engineContractHash());
      expect(request.subjectItemId).toBe(`investigation-report:${record.reportId}`);
    }
    // F3: the output caps.
    expect(vendors.haiku.requests.map((request) => request.bound.tokenCeiling)).toEqual([16_384, 81_920]);
    // The story reads the checked answer; the checker reads the candidate after the dossier.
    expect(JSON.parse(fieldsOf(vendors.haiku.requests[1]!.packet).get("answer")!)).toEqual(content.answer.segments);
    expect([...fieldsOf(vendors.glm.requests[0]!.packet).keys()]).toEqual(["question", "first_debate", "follow_ups", "views", "sources",
      "candidate_answer"]);
  });

  it("each site runs at the owner's final-step thinking row", () => {
    expect(["ANSWER", "ANSWER_CHECK", "STORY", "STORY_CHECK"].map((site) =>
      previewThinkingStepOf({ callSiteKey: `INVESTIGATION_REPORT:${site}:1`, lane: "story" }))).toEqual(["answer_writer", "answer_checker", "story_writer", "story_checker"]);
    expect(previewThinkingStepOf({ callSiteKey: "INVESTIGATION_REPORT:ANSWER:1", lane: "served" })).not.toBe("answer_writer");
  });

  it("the five report contracts are sealed by the engine hash, appended last", () => {
    // 17 Nov: ask.clarify.v3 was sealed beside ask.clarify.v1 (after the v1 and v2 report contracts), then the three goal versions
    // right after the v4 writers: the v1 and v2 slices moved four places from the end, the v3 and v4 slices three. Then the web's
    // web.plan-dig.v4 and web.read-all.v3, and the fourteen sources variants v2, after everything: every slice sixteen more; then reader 1's choice of pages, one more.
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-44, -39)).toEqual(["report.answer.v1", "report.answer.later.v1", "report.answer-check.v1",
      "report.story.v1", "report.story-check.v1"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-36, -33)).toEqual(["report.answer.v2", "report.answer.later.v2", "report.answer-check.v2"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-27, -24)).toEqual(["report.answer.v3", "report.answer.later.v3", "report.answer-check.v3"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-24, -22)).toEqual(["report.answer.v4", "report.answer.later.v4"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-22, -19)).toEqual(["report.answer.v5", "report.answer.later.v5", "report.answer-check.v4"]);
  });

  it("F5: one fence and canary for the whole closing, so a step's second round opens with its first round's bytes", async () => {
    const store = memoryReports();
    let checks = 0;
    const vendors = team({ glm: (packet) => (contractOf(packet) === "report.answer-check.v3" && (checks += 1) === 1 ? OBJECTION
      : contractOf(packet) === "report.story-check.v1" ? JSON.stringify({ satisfied: true, problem: null, part: null, misleading: false })
        : JSON.stringify({ satisfied: true, problem: null, part: null })) });
    await closeInvestigation(settingsOver({ store, vendors }), closingOf());
    const [first, second] = vendors.haiku.requests;
    expect(second!.callSiteKey).toBe("INVESTIGATION_REPORT:ANSWER:2");
    expect(second!.packet.messages[0]!.content).toBe(first!.packet.messages[0]!.content);
    expect(second!.packet.messages[1]!.content).toBe(first!.packet.messages[1]!.content);
    const frames = [...vendors.haiku.requests, ...vendors.glm.requests].map((request) => readPromptFrame({ messages: request.packet.messages.slice(0, 2) }));
    expect(new Set(frames.map((frame) => frame.fence)).size).toBe(1);
    expect(new Set(frames.map((frame) => frame.canary)).size).toBe(1);
    // Another closing (another seed) has another fence.
    expect(closingRandomBytes(Buffer.alloc(32, 1))(16).equals(closingRandomBytes(Buffer.alloc(32, 2))(16))).toBe(false);
  });

  it("F5: on the Anthropic wire the answer's and the story's calls open with the same marked dossier, whatever the instruction", async () => {
    const store = memoryReports();
    const vendors = team();
    await closeInvestigation(settingsOver({ store, vendors }), closingOf());
    const firstBlocks = vendors.haiku.requests.map((request) => {
      expect(request.sharedFirstFieldCount).toBeGreaterThan(0);
      const body = JSON.parse(anthropicMessagesRequestBody({ model: "claude-haiku-5-5", maxTokens: 10, thinkingLevel: "low", messages: request.packet.messages,
        sharedFirstFieldCount: request.sharedFirstFieldCount! })) as { system: string; messages: Array<{ content: Array<{ text: string; cache_control?: unknown }> }> };
      expect(body.system).toBe(ANTHROPIC_DOSSIER_FIRST_SYSTEM);
      expect(body.messages[0]!.content.length).toBeLessThanOrEqual(4);
      return body.messages[0]!.content[0]!;
    });
    expect(vendors.haiku.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer.v4", "report.story.v1"]);
    expect(firstBlocks[0]).toEqual(firstBlocks[1]);
    expect(firstBlocks[0]!.cache_control).toEqual({ type: "ephemeral" });
  });

  it("every Haiku call reads under 100K tokens, also on a level-10 investigation fitted by the ladder", async () => {
    for (const dossier of [investigationInput(), investigationInput({ digs: deepChain(10) })]) {
      const store = memoryReports();
      const vendors = team({ glm: (packet) => (contractOf(packet) === "report.story-check.v1" ? STORY_OBJECTION : OBJECTION) });
      await closeInvestigation(settingsOver({ store, vendors, dossier }), closingOf());
      for (const request of vendors.haiku.requests) expect(pathRewriteBodyFits(pathRewriteBodyBytes(request.packet))).toBe(true);
      expect(store.records[0]!.outcome).not.toBe("FAILED");
    }
  });

  it("the cost, by the engine's own counting, stays inside the plan's reserve; the worst case is stopped by the reserve", async () => {
    // Typical: one round each, every call charged at its full projection (bytes / 2 in, the output cap out).
    const typical = memoryReports();
    await closeInvestigation(settingsOver({ store: typical, vendors: team() }), closingOf());
    expect(typical.charged).toBeLessThanOrEqual(PAID_RESERVE);
    expect(typical.charged).toBeGreaterThan(0);
    // Worst: every check objects, so every step asks for its second round; the closing admits each call against the
    // reserve and serves the last checked draft when the next would not fit.
    const worst = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    await closeInvestigation(settingsOver({ store: worst, logged, dossier: investigationInput({ digs: deepChain(10) }),
      vendors: team({ glm: (packet) => (contractOf(packet) === "report.story-check.v1" ? STORY_OBJECTION : OBJECTION) }) }), closingOf());
    expect(worst.charged).toBeLessThanOrEqual(PAID_RESERVE);
    expect(worst.charged).toBeGreaterThanOrEqual(100_000);
    expect(worst.records[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION" });
    expect(worst.records[0]!.spentMicros).toBe(worst.charged);
    // The gateway's seam is the same figure, the largest of the plans' reserves (hide-limits-settings.test.ts builds the seam).
    expect(closingReservesOf(billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, "test"))).toEqual({ ...CLOSING_RESERVES, ceilingMicros: PAID_RESERVE });
  });

  it("Free's slim report: one round of each, the slim story cap, and never more than its reserve", async () => {
    const store = memoryReports();
    const vendors = team({ glm: (packet) => (contractOf(packet) === "report.story-check.v1" ? STORY_OBJECTION : OBJECTION) });
    await closeInvestigation(settingsOver({ store, vendors, free: true }), closingOf());
    expect(vendors.haiku.requests.map((request) => [request.callSiteKey, request.bound.tokenCeiling])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER:1", 16_384], ["INVESTIGATION_REPORT:STORY:1", 16_384]]);
    expect(store.records[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION", answerRounds: 1, storyRounds: 1 });
    expect(store.charged).toBeLessThanOrEqual(FREE_RESERVE);
  });

  it("R22 decision 2: waits while a climb is still being written, within the same bound", async () => {
    const store = memoryReports();
    const vendors = team();
    let open = 1;
    const settings = { ...settingsOver({ store, vendors }), climbsOpen: async () => open };
    expect(await closeInvestigation(settings, closingOf())).toBe("WAITING");
    expect(vendors.haiku.requests).toHaveLength(0);
    open = 0;
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
  });

  it("waits while a dig or its rewrite is still running (F7 A), then writes; after the give-up time it goes on", async () => {
    const store = memoryReports();
    store.waiting.push(DIG_READY);
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("WAITING");
    expect(vendors.haiku.requests).toHaveLength(0);
    expect(store.records).toHaveLength(0);
    // Six hours on, it goes on with what is settled.
    expect(await closeInvestigation(settingsOver({ store, vendors, now: "2026-10-31T19:00:01.000Z" }), closingOf())).toBe("RECORDED");
    store.waiting.length = 0;
    const second = memoryReports();
    expect(await closeInvestigation(settingsOver({ store: second, vendors: team() }), closingOf())).toBe("RECORDED");
  });

  it("versions: closing again writes version 2, which reads version 1's answer; version 1 stays", async () => {
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team() }), closingOf(1));
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf(2, "2026-10-31T15:00:00.000Z"))).toBe("RECORDED");
    expect(store.records.map((record) => [record.reportVersion, record.outcome])).toEqual([[1, "READY"], [2, "READY"]]);
    expect(store.records[1]!.reportId).not.toBe(store.records[0]!.reportId);
    expect(contractOf(vendors.haiku.requests[0]!.packet)).toBe("report.answer.later.v4");
    expect(JSON.parse(fieldsOf(vendors.haiku.requests[0]!.packet).get("earlier_report")!)).toMatchObject({ version: 1 });
    // A second write of the same closing changes nothing.
    expect(await closeInvestigation(settingsOver({ store, vendors: team() }), closingOf(2))).toBe("ALREADY");
  });

  it("no answer after every round: a FAILED version with no text; a story that fails keeps the answer alone (N14)", async () => {
    const failed = memoryReports();
    await closeInvestigation(settingsOver({ store: failed, vendors: team({ haiku: () => "not json at all" }) }), closingOf());
    expect(failed.records[0]).toMatchObject({ outcome: "FAILED", content: null, storyOutcome: null });
    expect(failed.records[0]!.failureCode).toMatch(/^INVESTIGATION_REPORT_/u);
    const noStory = memoryReports();
    await closeInvestigation(settingsOver({ store: noStory, vendors: team({ haiku: (packet) =>
      contractOf(packet).startsWith("report.story") ? "{}" : JSON.stringify({ segments: [{ text: "Build it for rush hour.", rests_on: ["A1"] }] }) }) }),
    closingOf());
    expect(noStory.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "FAILED" });
    expect((noStory.contents.get(noStory.records[0]!.reportId) as InvestigationReportContent).story).toBeNull();
  });

  it("an answer resting on a ref the dossier does not give is refused and asked again (code's check)", async () => {
    const store = memoryReports();
    let calls = 0;
    const vendors = team({ haiku: (packet) => {
      if (contractOf(packet).startsWith("report.story")) return JSON.stringify({ short_answer: "Yes.", what_would_change: "Less ridership.", how_it_went: [], still_open: [] });
      calls += 1;
      return JSON.stringify({ segments: [{ text: "Build it.", rests_on: [calls === 1 ? "Z9" : "A1"] }] });
    } });
    await closeInvestigation(settingsOver({ store, vendors }), closingOf());
    expect(store.records[0]!.outcome).toBe("READY");
    expect(calls).toBe(2);
  });
});

describe("W5-1 'paths changed since your report' counts from the newest rewrite the report covered", () => {
  const entry = (n: number, recordedAt: string): PathRewriteEntry => ({
    run_id: `d${String(n)}000000-0000-4000-8000-00000000000${String(n)}`, parent_run_id: ROOT, position_ref: "pos-a", path_seq: n,
    taken_at: recordedAt, state: "READY", rewrite_id: `a${String(n)}000000-0000-4000-8000-00000000000${String(n)}`, parent_answer_version: 1,
    based_on_rewrite_id: n === 1 ? null : `a${String(n - 1)}000000-0000-4000-8000-00000000000${String(n - 1)}`, failure_code: null,
    fate_before: "HELD_UP", fate_after: "HELD_UP", verdict_outcome: null, verdict_scope: null, writer_lineage: {}, checker_lineage: {},
    rounds: 1, artifact_refs: [], recorded_at: recordedAt, content: {}
  });
  const opened = (n: number) => ({ text: { line: `Line ${String(n)}.`, summary: `Summary ${String(n)}.`, fate: "HELD_UP" },
    what_changed: [`Dig ${String(n)} changed it.`], view_reason: null, dig_paths: [] });
  const turn = (n: number, at: string): RewriteTurn => ({ entry: entry(n, at), opened: opened(n), ownWords: [] });
  const serve = (turns: readonly RewriteTurn[], covered: string | null, writtenAt: string) => servePathRewrites({
    turns, levelOf: () => 1, storyLines: new Map([["pos-a", "The story's line."]]), changedBelow: new Set(),
    report: latestWrittenReportOf([{ report_version: 1, report_written_at: writtenAt }], new Map([[1, covered]]))
  })!.changed_since;

  it("is 0 right after a report and 1 after the next rewrite, even for a rewrite stored while the report was written", () => {
    const first = turn(1, "2026-10-31T10:00:00.000Z");
    // The report read rewrite 1 and was written at 11:00.
    expect(serve([first], "2026-10-31T10:00:00.000Z", "2026-10-31T11:00:00.000Z")).toEqual({ count: 0, since_report_version: 1 });
    // Rewrite 2 landed at 10:30, after the dossier was read but before the report was stored: it was not covered, so it counts.
    const during = turn(2, "2026-10-31T10:30:00.000Z");
    expect(serve([first, during], "2026-10-31T10:00:00.000Z", "2026-10-31T11:00:00.000Z")).toEqual({ count: 1, since_report_version: 1 });
    // A report that covered no rewrite counts every rewrite; an unknown cut-off falls back to the written time.
    expect(serve([first], null, "2026-10-31T11:00:00.000Z").count).toBe(1);
    expect(servePathRewrites({ turns: [first, during], levelOf: () => 1, storyLines: new Map(), changedBelow: new Set(),
      report: latestWrittenReportOf([{ report_version: 1, report_written_at: "2026-10-31T11:00:00.000Z" }]) })!.changed_since.count).toBe(0);
  });
});

describe("R22 the report lane: the closing", () => {
  it("stores the paths and the sources' addresses, so the version stays as written; no number or ref reaches them", async () => {
    const store = memoryReports();
    await closeInvestigation(settingsOver({ store, vendors: team() }), closingOf());
    const content = store.contents.get(store.records[0]!.reportId) as InvestigationReportContent;
    expect(content.sources[0]!.link).toBe("https://city.example.org/ferry-ridership");
    expect(content.paths.map((path) => path.level)).toEqual([0, 1, 2, 0, 1]);
    expect(content.paths[0]!.line).toBe("Partly: a second pier helps at rush hour, not in winter.");
    expect(JSON.stringify(content.paths)).not.toMatch(/\b[AGPW][0-9]+\b/u);
  });

  it("the settle hook runs once the row stands, whatever became of it, and its failure changes nothing about the report", async () => {
    const heard: InvestigationReportSettled[] = [];
    const store = memoryReports();
    expect(await closeInvestigation({ ...settingsOver({ store, vendors: team() }), onReportSettled: (settled) => { heard.push(settled); } }, closingOf())).toBe("RECORDED");
    expect(heard).toEqual([{ investigationId: INVESTIGATION, reportVersion: 1, rootRunId: ROOT, reportId: store.records[0]!.reportId, outcome: "READY",
      payer: { ownerRef: null, free: false } }]);

    // A run again finds the row: the wipe it may have missed gets its chance.
    expect(await closeInvestigation({ ...settingsOver({ store, vendors: team() }), onReportSettled: (settled) => { heard.push(settled); } }, closingOf())).toBe("ALREADY");
    expect(heard).toHaveLength(2);

    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const other = memoryReports();
    expect(await closeInvestigation({ ...settingsOver({ store: other, vendors: team(), logged }),
      onReportSettled: async () => { throw new Error("the wipe failed"); } }, closingOf())).toBe("RECORDED");
    expect(other.records).toHaveLength(1);
    expect(logged.map((entry) => entry.event)).toContain("INVESTIGATION_REPORT_SETTLE_HOOK_FAILED");
    expect(JSON.stringify(logged)).not.toContain("the wipe failed");
  });

  it("the hook does not run while the closing waits, or when nothing could be stored", async () => {
    let calls = 0;
    const onReportSettled = () => { calls += 1; };
    const waiting = memoryReports();
    waiting.waiting.push(DIG_READY);
    expect(await closeInvestigation({ ...settingsOver({ store: waiting, vendors: team() }), onReportSettled }, closingOf())).toBe("WAITING");
    const refused = settingsOver({ store: memoryReports(), vendors: team() });
    const failing = { ...refused, reports: { ...refused.reports, record: async () => { throw new Error("store down"); } } };
    expect(await closeInvestigation({ ...failing, onReportSettled }, closingOf())).toBe("NOT_RECORDED");
    expect(calls).toBe(0);
  });

  it("the payer's plan decides the rounds and the reserve, not the root's: a Free writer on a paid debate gets the slim report", async () => {
    const vendors = team({ glm: (packet) => (contractOf(packet) === "report.story-check.v2" ? STORY_OBJECTION : contractOf(packet) === "report.story-check.v1" ? STORY_OBJECTION : OBJECTION) });
    const store = memoryReports();
    const settings = { ...settingsOver({ store, vendors, free: false }), payerOf: async () => ({ ownerRef: "99999999-9999-4999-8999-999999999999", free: true }) };
    await closeInvestigation(settings, closingOf());
    // One round of the answer: Free's.
    expect(store.records[0]!.answerRounds).toBe(1);
    const paid = memoryReports();
    await closeInvestigation({ ...settingsOver({ store: paid, vendors: team(), free: true }), payerOf: async () => ({ ownerRef: null, free: false }) }, closingOf());
    expect(paid.records[0]!.outcome).toBe("READY");
    expect(store.charged).toBeLessThanOrEqual(FREE_RESERVE);
  });
});

describe("R22 the overall answer, the one module the report and the main-answer updates share", () => {
  it("writes and checks in the approved wording, at the caller's own call sites, the later wording when asked", async () => {
    const vendors = team();
    const dossier = buildInvestigationDossier(investigationInput());
    if (dossier.kind !== "BUILT") throw new Error("the dossier did not fit");
    const maker = (vendor: typeof vendors.haiku, providerRef: string): StoryRoleMaker => ({ provider: vendor.provider, providerRef } as never);
    const send = (chosen: StoryRoleMaker, request: Parameters<StoryRoleMaker["provider"]["call"]>[0]) => chosen.provider.call(request);
    const written = await writeOverallAnswer({ runId: DIG_READY, subjectItemId: "answer-update:fixture", contractHash: engineContractHash(), maxRounds: 2, later: true,
      callSiteOf: (site, round) => `ANSWER_UPDATE:${site}:${String(round)}`,
      writer: maker(vendors.haiku, "ref-haiku"), checker: maker(vendors.glm, "ref-glm"), backupCandidates: [], material: dossier.material, send,
      guard: investigationReportGuard, log: () => undefined });
    expect(written.outcome.outcome).toBe("READY");
    expect(vendors.haiku.requests.map((request) => [request.callSiteKey, contractOf(request.packet), request.runId]))
      .toEqual([["ANSWER_UPDATE:ANSWER:1", "report.answer.later.v4", DIG_READY]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, contractOf(request.packet)]))
      .toEqual([["ANSWER_UPDATE:ANSWER_CHECK:1", "report.answer-check.v3"]]);
  });
});

/* ----------------------------------------------------------------- Task 50c: the person's stated goal */

// V4 start step, Task 50c (follow-up to Task 50b; the owner, 4 Nov, "Always say it", and Q4: "the final answer says how the person's goal
// fares"): when the investigation's ROOT question carries the person's marked care answer, the report's answer says how that goal fares.
// Version 1 asks Task 50b's report.answer.v5, a later version report.answer.later.v5, both checked by Task 50b's
// report.answer-check.v4; the story and its check stay as they are (they follow the answer). Without a goal, every call's bytes are
// today's: the digests below were taken on this file's world before Task 50c changed any code (wave16-t50c-1.log and -2.log).
const GOAL_WRITER_SENTENCE = "If the question says what the person cares about, say in one or two plain sentences how that goal fares across the paths.";
const GOAL_CHECKER_SENTENCE = "If the question says what the person cares about, the answer must say how that goal fares across the paths.";
const instructionOf = (request: ProviderCallRequest): string => request.packet.messages[0]!.content;
/** The closing's read as the root's purpose lines with the care mark make it (investigation-close-sources.ts). */
const withGoal = (settings: InvestigationCloseSettings): InvestigationCloseSettings => ({ ...settings, sources: { inputOf: async (closing, earlier) => {
  const read = await settings.sources.inputOf(closing, earlier);
  return read === null ? null : { ...read, goalStated: true };
} } });
/** Every call's bytes as sent, in each member's order, the fence and the canary masked. */
function sentDigest(requests: readonly ProviderCallRequest[]): string {
  return createHash("sha256").update(JSON.stringify(requests.map((request) => {
    const frame = readPromptFrame({ messages: request.packet.messages.slice(0, 2) });
    return [request.callSiteKey, request.providerRef,
      JSON.stringify(request.packet.messages).split(frame.fence).join("<fence>").split(frame.canary).join("<canary>")];
  })), "utf8").digest("hex");
}

describe("Task 50c: the report says how the person's stated goal fares", () => {
  it("version 1 of a report whose root stated a goal: report.answer.v5 checked by report.answer-check.v4; the story's two as today", async () => {
    const plain = team();
    await closeInvestigation(settingsOver({ store: memoryReports(), vendors: plain }), closingOf());
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(withGoal(settingsOver({ store, vendors })), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY" });
    expect(vendors.haiku.requests.map((request) => [request.callSiteKey, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER:1", "report.answer.v5"], ["INVESTIGATION_REPORT:STORY:1", "report.story.v1"]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "report.answer-check.v4"], ["INVESTIGATION_REPORT:STORY_CHECK:1", "report.story-check.v1"]]);
    expect(instructionOf(vendors.haiku.requests[0]!).startsWith(REPORT_ANSWER_V5_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(vendors.haiku.requests[0]!)).toContain(GOAL_WRITER_SENTENCE);
    expect(instructionOf(vendors.glm.requests[0]!).startsWith(REPORT_ANSWER_CHECK_V4_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(vendors.glm.requests[0]!)).toContain(GOAL_CHECKER_SENTENCE);
    // The story and its check send what they send without a goal, byte for byte (the closing's fence is the same seed's).
    expect(vendors.haiku.requests[1]!.packet).toEqual(plain.haiku.requests[1]!.packet);
    expect(vendors.glm.requests[1]!.packet).toEqual(plain.glm.requests[1]!.packet);
    // Only the answer's instructions change: every call reads the same material, field for field.
    for (const member of ["haiku", "glm"] as const) {
      expect(vendors[member].requests.map((request) => [...fieldsOf(request.packet)]))
        .toEqual(plain[member].requests.map((request) => [...fieldsOf(request.packet)]));
    }
  });

  it("a later version of a report whose root stated a goal: report.answer.later.v5 (later.v4 and the one sentence), checked by report.answer-check.v4", async () => {
    const store = memoryReports();
    await closeInvestigation(withGoal(settingsOver({ store, vendors: team() })), closingOf(1));
    const vendors = team();
    expect(await closeInvestigation(withGoal(settingsOver({ store, vendors })), closingOf(2, "2026-10-31T15:00:00.000Z"))).toBe("RECORDED");
    expect(store.records.map((record) => [record.reportVersion, record.outcome])).toEqual([[1, "READY"], [2, "READY"]]);
    expect(vendors.haiku.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer.later.v5", "report.story.v1"]);
    expect(vendors.glm.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer-check.v4", "report.story-check.v1"]);
    expect(instructionOf(vendors.haiku.requests[0]!).startsWith(`${REPORT_ANSWER_LATER_V4_PROMPT_CONTRACT.instruction}\n\n${GOAL_WRITER_SENTENCE}`)).toBe(true);
    expect(JSON.parse(fieldsOf(vendors.haiku.requests[0]!.packet).get("earlier_report")!)).toMatchObject({ version: 1 });
  });

  it("without a goal, every call of version 1 and of version 2 sends today's bytes", async () => {
    const store = memoryReports();
    const first = team();
    await closeInvestigation(settingsOver({ store, vendors: first }), closingOf(1));
    const second = team();
    await closeInvestigation(settingsOver({ store, vendors: second }), closingOf(2, "2026-10-31T15:00:00.000Z"));
    expect([first, second].map((vendors) => [...vendors.haiku.requests, ...vendors.glm.requests].map((request) => contractOf(request.packet)))).toEqual([
      ["report.answer.v4", "report.story.v1", "report.answer-check.v3", "report.story-check.v1"],
      ["report.answer.later.v4", "report.story.v1", "report.answer-check.v3", "report.story-check.v1"]]);
    expect(sentDigest([...first.haiku.requests, ...first.glm.requests])).toBe("6f505ec386133743ac3fefd545f97e3a305dc8222294287a9ea458bdc6f6a995");
    expect(sentDigest([...second.haiku.requests, ...second.glm.requests])).toBe("fd5c259f36e4a6955066588232764a5ef4f956d70619fef9ca10737f0944ea86");
  });
});

/**
 * The backup checker on the report: when GLM's check cannot be completed, one model of a third company runs the same check at the
 * same call site with ":BACKUP"; the closing admits that call against its reserve exactly as any other call.
 */
describe("the report's checker cannot be reached", () => {
  const unreachable = (): never => { throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead"); };

  it("a third company checks the answer and the story, each step's own backup, and the version is written with its lineage", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: unreachable, qwen: satisfiedCheck });
    expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY", failureCode: null, answerRounds: 1, storyRounds: 1 });
    expect(store.records[0]!.checkerLineage).toMatchObject({ maker: "Alibaba", provider_ref: "ref-qwen" });
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:STORY_CHECK:1"]);
    expect(vendors.qwen!.requests.map((request) => [request.callSiteKey, request.role, request.lane])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", "EVALUATOR", "story"], ["INVESTIGATION_REPORT:STORY_CHECK:1:BACKUP", "EVALUATOR", "story"]]);
    // The very same packet, under the closing's one fence, the same contract and bound.
    vendors.qwen!.requests.forEach((backup, at) => {
      const planned = vendors.glm.requests[at]!;
      expect(backup.packet).toEqual(planned.packet);
      expect([backup.contractHash, backup.bound, backup.subjectItemId, backup.runId]).toEqual([planned.contractHash, planned.bound, planned.subjectItemId, planned.runId]);
    });
    expect(logged.filter((entry) => entry.event === "STORY_CHECKER_BACKUP_USED").map((entry) => entry.detail)).toEqual([
      expect.objectContaining({ step: "INVESTIGATION_REPORT_ANSWER_CHECK", round: 1, signal: "UNREACHABLE", firstModel: "ref-glm", backupModel: "ref-qwen" }),
      expect.objectContaining({ step: "INVESTIGATION_REPORT_STORY_CHECK", round: 1, signal: "UNREACHABLE", firstModel: "ref-glm", backupModel: "ref-qwen" })]);
  });

  it("the closing's reserve admits the backup as any other call: one that does not fit is refused before it is sent", async () => {
    // A first closing that fits, to read what each call projects.
    const measured = team({ glm: unreachable, qwen: satisfiedCheck });
    await closeInvestigation(settingsOver({ store: memoryReports(), vendors: measured }), closingOf());
    const before = projectedMicrosOf(measured.haiku.requests[0]!) + projectedMicrosOf(measured.glm.requests[0]!);
    const backupCost = projectedMicrosOf(measured.qwen!.requests[0]!);
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: unreachable, qwen: satisfiedCheck });
    const reserve = before + backupCost - 1;
    await closeInvestigation(settingsOver({ store, vendors, logged, reserveMicros: { paid: reserve, free: reserve } }), closingOf());
    expect(vendors.qwen!.requests).toEqual([]);
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED" });
    expect(logged.find((entry) => entry.event === "INVESTIGATION_REPORT_CEILING")?.detail)
      .toMatchObject({ callSiteKey: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP" });
  });

  it("with only two companies there is no backup: the answer fails as today", async () => {
    const store = memoryReports();
    const vendors = team({ glm: unreachable });
    await closeInvestigation(settingsOver({ store, vendors }), closingOf());
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_TRANSPORT_DEATH" });
  });
});
