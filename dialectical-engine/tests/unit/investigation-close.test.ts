// tests/unit/investigation-close.test.ts
// W5-1: "Write my report" — the closing over the dossier: the answer (Haiku) and its check (GLM), the story and its check,
// at most 2 rounds each (Free's slim report 1), output caps 16K / 80K, one fence for the whole closing (F5), every Haiku
// call under 100K tokens, the cost by the engine's own counting inside the plan's reserve (read from the plans), the
// wait for running digs and their rewrites (F7 A), versions (the later one reads the earlier
// answer, F8 A), the newest rewrite covered, and the "paths changed since your report" count 0 right after a report and 1
// after the next rewrite. The wipe on close is 0133's, in the same transaction as the close (the integration test).
// V4 start step, Task 50c: a report whose root question states what the person cares about says how that goal fares (the drafts).
import { describe, expect, it, vi } from "vitest";
import { TEAM_ALARM_KIND, TypedDomainError } from "@debateai/kernel";
import { InvestigationReportStorySchema } from "@debateai/contract";
import type { PathRewriteEntry } from "@debateai/db";
import {
  ANTHROPIC_DOSSIER_FIRST_SYSTEM, PROVIDER_CONTENT_LENGTH_EXCEEDED, ProviderCallFailedError, ProviderContentUnacceptedError, anthropicMessagesRequestBody, previewModelRow,
  previewThinkingLevelFor, previewThinkingStepOf, readPromptFrame, type ProviderCallRequest
} from "@debateai/providers";
import { BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, closingReservesOf } from "@debateai/register";
import { engineContractHash, ENGINE_SEALED_CONTRACT_IDS } from "../../apps/runner/src/engine-contracts.js";
import {
  INVESTIGATION_REPORT_ANSWER_NOT_CHECKED, INVESTIGATION_REPORT_STORY_NOT_CHECKED, closeInvestigation, closingRandomBytes, investigationReportIdOf, type InvestigationCloseSettings, type InvestigationReportContent,
  type InvestigationReportSettled
} from "../../apps/runner/src/investigation-close.js";
import { composeInvestigationClose } from "../../apps/runner/src/investigation-close-sources.js";
import { buildInvestigationDossier, investigationReportGuard } from "../../apps/runner/src/investigation-dossier.js";
import {
  REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, REPORT_ANSWER_FOLLOW_UPS_V6_PROMPT_CONTRACT, REPORT_ANSWER_LATER_FOLLOW_UPS_V6_PROMPT_CONTRACT,
  REPORT_CHECKER_GOAL_AND_PURPOSE_CRITERION, REPORT_WRITER_FOLLOW_UPS_LINES, REPORT_WRITER_GOAL_AND_PURPOSE_SENTENCE, REPORT_WRITER_LATER_VERSION_LINE,
  REPORT_REPLY_ISSUES, REPORT_WRITER_LATER_VERSION_V2_LINE, reportOrdinaryRefWordsOf, reportStoryIssues, writeOverallAnswer, type ReportStoryDraft,
  type StoryRoleMaker
} from "@debateai/story";
import { pathRewriteBodyBytes, pathRewriteBodyFits } from "../../apps/runner/src/path-rewrite-material.js";
import { latestWrittenReportOf, servePathRewrites, type RewriteTurn } from "../../packages/serve/src/path-rewrites.js";
import {
  CLOSING_RESERVES, DIG_FAILED, DIG_NESTED, DIG_READY, INVESTIGATION, MODELS, OBJECTION, ROOT, STORY_OBJECTION, closingOf, contractOf, deepChain, fieldsOf,
  fittingStory, investigationInput, memoryReports, projectedMicrosOf, satisfiedCheck, settingsOver, team, type WorldMember
} from "../support/investigation-close-world.js";

/** The runner's pool as these compositions read it: a run's receipt and panel only (the final steps' one-company seats), no run row here. */
const NO_RUN_ROW = { query: async () => ({ rows: [] }) } as never;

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
      ["INVESTIGATION_REPORT:ANSWER:1", "SYNTHESIZER", "story", "report.answer.follow-ups.v6"],
      ["INVESTIGATION_REPORT:STORY:1", "SYNTHESIZER", "story", "report.story.v4"]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, request.role, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "EVALUATOR", "report.answer-check.v5"],
      ["INVESTIGATION_REPORT:STORY_CHECK:1", "EVALUATOR", "report.story-check.v3"]]);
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

  it("a public debate's report keeps its state and whether the debate rests on a looked-up page, for the page's copy; a private one does not", async () => {
    const privateStore = memoryReports();
    expect(await closeInvestigation(settingsOver({ store: privateStore, vendors: team() }), closingOf())).toBe("RECORDED");
    const privateContent = privateStore.contents.get(privateStore.records[0]!.reportId) as InvestigationReportContent;
    expect("state" in privateContent || "web_checked" in privateContent).toBe(false);

    const store = memoryReports();
    const settings = { ...settingsOver({ store, vendors: team() }), publicReport: { callSiteOf: (site: string, round: number) => `PUBLIC_REPORT:${site}:${round}` } };
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    const content = store.contents.get(store.records[0]!.reportId) as InvestigationReportContent;
    expect(content.state).toBe(store.records[0]!.outcome);
    expect(content.web_checked).toBe(content.sources.length > 0);
    expect(content.web_checked).toBe(true);
  });

  describe("the PDF's graphics: one call after the story, on a private debate's report only", () => {
    /** A fork that rests on the world's answer, word for word. */
    const fork = (): string => JSON.stringify({ graphics: [{ kind: "fork", title: "It turns on the season", entries: [
      { name: "At rush hour", text: "Build the pier.", quote: "Build the pier for rush hour" },
      { name: "In winter", text: "Expect it half empty.", quote: "expect it half empty from November" }] }, { kind: "pie" }] });
    const written = async (over: Parameters<typeof team>[0], publicReport = false) => {
      const store = memoryReports();
      const vendors = team(over);
      const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
      const settings = settingsOver({ store, vendors, logged });
      expect(await closeInvestigation(publicReport ? { ...settings, publicReport: { callSiteOf: (site: string, round: number) => `PUBLIC_REPORT:${site}:${round}` } } : settings, closingOf()))
        .toBe("RECORDED");
      return { vendors, logged, record: store.records[0]!, content: store.contents.get(store.records[0]!.reportId) as InvestigationReportContent };
    };

    it("is asked once, over the finished texts and nothing else; what passes the checks is stored, its artifact with the report's", async () => {
      const { vendors, logged, record, content } = await written({ graphic: fork });
      expect(vendors.haiku.graphicRequests).toHaveLength(1);
      const request = vendors.haiku.graphicRequests[0]!;
      expect(request).toMatchObject({ callSiteKey: "INVESTIGATION_REPORT:GRAPHIC:1", role: "SYNTHESIZER", lane: "story", bound: { maxAttempts: 1 }, contractHash: engineContractHash() });
      expect(contractOf(request.packet)).toBe("report.graphic.v1");
      expect([...fieldsOf(request.packet).keys()]).toEqual(["question", "short_answer", "answer", "would_change", "still_open"]);
      expect(content.graphics).toEqual([{ kind: "fork", title: "It turns on the season", entries: [{ name: "At rush hour", text: "Build the pier." }, { name: "In winter", text: "Expect it half empty." }] }]);
      expect(record.artifactRefs).toContain("artifact-haiku-graphic".replace("haiku", MODELS.haiku));
      expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_GRAPHICS").map((entry) => entry.detail)).toEqual([{ runId: ROOT, drawn: ["fork"], leftOut: ["GRAPHIC_SHAPE"] }]);
    });

    it.each([["none fits", (): string => "{\"graphics\":[]}"], ["no JSON", (): string => "I would draw a pie."],
      ["the AI fails", (): string => { throw new ProviderCallFailedError(new Error("socket hang up"), 1, "FAILED", "ledger:dead"); }]] as const)("%s: the report is written as it is", async (_why, graphic) => {
      const { record, content, vendors } = await written({ graphic });
      expect(vendors.haiku.graphicRequests).toHaveLength(1);
      expect(record).toMatchObject({ outcome: "READY", storyOutcome: "READY", failureCode: null });
      expect("graphics" in content).toBe(false);
    });

    it("a public debate's report never asks: the page's copy is read strictly by the release that must stay a way back", async () => {
      const { vendors, content } = await written({ graphic: fork }, true);
      expect(vendors.haiku.graphicRequests).toEqual([]);
      expect("graphics" in content).toBe(false);
    });
  });

  it("each site runs at the owner's final-step thinking row", () => {
    expect(["ANSWER", "ANSWER_CHECK", "STORY", "STORY_CHECK"].map((site) =>
      previewThinkingStepOf({ callSiteKey: `INVESTIGATION_REPORT:${site}:1`, lane: "story" }))).toEqual(["answer_writer", "answer_checker", "story_writer", "story_checker"]);
    expect(previewThinkingStepOf({ callSiteKey: "INVESTIGATION_REPORT:ANSWER:1", lane: "served" })).not.toBe("answer_writer");
  });

  it("the five report contracts are sealed by the engine hash, in their place", () => {
    // 17 Nov: ask.clarify.v3 was sealed beside ask.clarify.v1 (after the v1 and v2 report contracts), then the three goal versions
    // right after the v4 writers: the v1 and v2 slices moved four places from the end, the v3 and v4 slices three. Then the web's
    // web.plan-dig.v4 and web.read-all.v3, and the fourteen sources variants v2, after everything: every slice sixteen more; then reader 1's choice of pages, one more.
    // Then ask.clarify.v4 beside ask.clarify.v3 (the v1 and v2 slices one more), and the twenty-three V4 path steps and plain writers after
    // everything (every slice twenty-three more); then the three grouped panel contracts, last (three more); then the dig brief, last (one more);
    // then what a dig gives back, last (nine more: the rewrite's v4 pair, the update's four writers and its check, the story v3 pair).
    // Then the dig brief v2 (one more). Then the three writers whose form says the code's rules (three more). Then the one check on a dig
    // of a public debate, last (one more). Then the first debate's story v7, last (one more). Then the report's graphics, last (one more).
    // Then ask.clarify.v5 beside ask.clarify.v4 (the v1 and v2 slices one more). Then intent first, part 2's 26, last (a result debate's
    // wordings: twenty-six more). Then the end game's twelve, last (stage 1: twelve more).
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-128, -123)).toEqual(["report.answer.v1", "report.answer.later.v1", "report.answer-check.v1",
      "report.story.v1", "report.story-check.v1"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-120, -117)).toEqual(["report.answer.v2", "report.answer.later.v2", "report.answer-check.v2"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-109, -106)).toEqual(["report.answer.v3", "report.answer.later.v3", "report.answer-check.v3"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-106, -104)).toEqual(["report.answer.v4", "report.answer.later.v4"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-104, -101)).toEqual(["report.answer.v5", "report.answer.later.v5", "report.answer-check.v4"]);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-48, -46)).toEqual(["report.story.v3", "report.story-check.v3"]);
  });

  it("F5: one fence and canary for the whole closing, so a step's second round opens with its first round's bytes", async () => {
    const store = memoryReports();
    let checks = 0;
    const vendors = team({ glm: (packet) => (contractOf(packet) === "report.answer-check.v5" && (checks += 1) === 1 ? OBJECTION
      : contractOf(packet) === "report.story-check.v3" ? JSON.stringify({ satisfied: true, problem: null, part: null, misleading: false })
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
    expect(vendors.haiku.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer.follow-ups.v6", "report.story.v4"]);
    expect(firstBlocks[0]).toEqual(firstBlocks[1]);
    expect(firstBlocks[0]!.cache_control).toEqual({ type: "ephemeral" });
  });

  it("every Haiku call reads under 100K tokens, also on a level-10 investigation fitted by the ladder", async () => {
    for (const dossier of [investigationInput(), investigationInput({ digs: deepChain(10) })]) {
      const store = memoryReports();
      const vendors = team({ glm: (packet) => (contractOf(packet) === "report.story-check.v3" ? STORY_OBJECTION : OBJECTION) });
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
      vendors: team({ glm: (packet) => (contractOf(packet) === "report.story-check.v3" ? STORY_OBJECTION : OBJECTION) }) }), closingOf());
    expect(worst.charged).toBeLessThanOrEqual(PAID_RESERVE);
    expect(worst.charged).toBeGreaterThanOrEqual(100_000);
    expect(worst.records[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION" });
    expect(worst.records[0]!.spentMicros).toBe(worst.charged);
    // The gateway's seam is the same figure, the largest of the plans' reserves (hide-limits-settings.test.ts builds the seam).
    expect(closingReservesOf(billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, "test"))).toEqual({ ...CLOSING_RESERVES, ceilingMicros: PAID_RESERVE });
  });

  it("Free's slim report on its normal path: each of its five calls is admitted, the checks at 32,768, inside its reserve", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team();
    expect(await closeInvestigation(settingsOver({ store, vendors, logged, free: true }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY", answerRounds: 1, storyRounds: 1 });
    expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_CEILING")).toEqual([]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, request.bound.tokenCeiling])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1", 32_768], ["INVESTIGATION_REPORT:STORY_CHECK:1", 32_768]]);
    const calls = [...vendors.haiku.requests, ...vendors.haiku.graphicRequests, ...vendors.glm.requests].map(projectedMicrosOf);
    expect(calls.reduce((sum, micros) => sum + micros, 0)).toBe(store.charged);
    expect(store.charged).toBeLessThanOrEqual(FREE_RESERVE);
  });

  it("Free's slim report: one round of each, the slim story cap, and never more than its reserve", async () => {
    const store = memoryReports();
    const vendors = team({ glm: (packet) => (contractOf(packet) === "report.story-check.v3" ? STORY_OBJECTION : OBJECTION) });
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
    expect(contractOf(vendors.haiku.requests[0]!.packet)).toBe("report.answer.later.follow-ups.v6");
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

  it("a story whose checker the 100K line keeps from ever being asked is served, stored with its mark, and the team is alarmed; nothing more is asked", async () => {
    // The owner's rule (a check of ours must not end work a person paid for): the paid story is kept, and the version says it was not
    // checked (migration 0259's mark, the record's `storyNotChecked`), never as if a checker had passed it.
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: (packet, call) => {
      if (contractOf(packet).startsWith("report.story-check.")) throw new TypedDomainError("INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "A report call stays under 100,000 tokens");
      return satisfiedCheck(packet, call);
    } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let outcome: Awaited<ReturnType<typeof closeInvestigation>>;
    let alarms: string[];
    try {
      outcome = await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf());
      alarms = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(TEAM_ALARM_KIND));
    } finally {
      warn.mockRestore();
    }
    expect(outcome).toBe("RECORDED");
    const record = store.records[0]!;
    expect(record).toMatchObject({ outcome: "READY", storyOutcome: "READY_WITH_RESERVATION", storyNotChecked: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT",
      failureCode: null, storyRounds: 1 });
    // The answer's checker is the row's checker, as before: the story's missing check never names one.
    expect(record.checkerLineage).toMatchObject({ provider_ref: "ref-glm" });
    const story = InvestigationReportStorySchema.parse((store.contents.get(record.reportId) as InvestigationReportContent).story);
    expect(story.short_answer.length).toBeGreaterThan(0);
    expect(logged.find((line) => line.event === INVESTIGATION_REPORT_STORY_NOT_CHECKED)?.detail).toMatchObject({ servedRound: 1,
      cause: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT" });
    expect(alarms.map((line) => JSON.parse(line) as Record<string, unknown>)).toEqual([{ kind: TEAM_ALARM_KIND, alarm: INVESTIGATION_REPORT_STORY_NOT_CHECKED,
      code: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", runId: ROOT, reportId: record.reportId, servedRound: 1 }]);
    // Money: the four calls of an ordinary report and no more (the refused check is the last; no backup is asked, none counts the packet).
    expect(vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER:1", "INVESTIGATION_REPORT:STORY:1"]);
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:STORY_CHECK:1"]);
  });

  it("0260: an answer whose checker the 100K line keeps from ever being asked is served, its row marked and naming no checker, alarmed; nothing more is asked", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: (packet, call) => {
      if (contractOf(packet).startsWith("report.answer-check.")) throw new TypedDomainError("INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "A report call stays under 100,000 tokens");
      return satisfiedCheck(packet, call);
    } });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let alarms: string[];
    try {
      expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
      alarms = warn.mock.calls.map((call) => String(call[0])).filter((line) => line.includes(TEAM_ALARM_KIND));
    } finally {
      warn.mockRestore();
    }
    const record = store.records[0]!;
    expect(record).toMatchObject({ outcome: "READY_WITH_RESERVATION", answerNotChecked: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", checkerLineage: null,
      storyOutcome: "READY", storyNotChecked: null, failureCode: null, answerRounds: 1 });
    expect((store.contents.get(record.reportId) as InvestigationReportContent).answer.segments.length).toBeGreaterThan(0);
    expect(logged.find((line) => line.event === INVESTIGATION_REPORT_ANSWER_NOT_CHECKED)?.detail).toMatchObject({ servedRound: 1,
      cause: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT" });
    expect(alarms.map((line) => JSON.parse(line) as Record<string, unknown>)).toEqual([{ kind: TEAM_ALARM_KIND, alarm: INVESTIGATION_REPORT_ANSWER_NOT_CHECKED,
      code: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", runId: ROOT, reportId: record.reportId, servedRound: 1 }]);
    // The story is written over the served answer and checked as always; no backup and no second draft is asked for the answer.
    expect(vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER:1", "INVESTIGATION_REPORT:STORY:1"]);
    expect(vendors.glm.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:STORY_CHECK:1"]);
  });

  it("0260: an answer checker that answered, whose re-ask the line then refused, or a vendor's failure, ends as before: FAILED, unmarked", async () => {
    let checks = 0;
    const reasked = team({ glm: (packet, call) => {
      if (!contractOf(packet).startsWith("report.answer-check.")) return satisfiedCheck(packet, call);
      checks += 1;
      if (checks === 1) return "not json at all";
      throw new TypedDomainError("INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "A report call stays under 100,000 tokens");
    } });
    const vendorDown = team({ glm: (packet, call) => {
      if (contractOf(packet).startsWith("report.answer-check.")) throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:failed");
      return satisfiedCheck(packet, call);
    } });
    // The line's refusal after a reply is our own unexpected failure, as the release before stored every line refusal of the answer's check.
    for (const [vendors, failureCode] of [[reasked, "INVESTIGATION_REPORT_UNEXPECTED_ERROR"], [vendorDown, "INVESTIGATION_REPORT_TRANSPORT_DEATH"]] as const) {
      const store = memoryReports();
      const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
      expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
      expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode, answerNotChecked: null, content: null });
      expect(logged.find((line) => line.event === INVESTIGATION_REPORT_ANSWER_NOT_CHECKED)).toBeUndefined();
    }
  });

  it("a story a checker found misleading on its last round is kept with that reservation, as before: never marked not checked", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: (packet, call) => contractOf(packet).startsWith("report.story-check.") ? STORY_OBJECTION : satisfiedCheck(packet, call) });
    expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY_WITH_RESERVATION", storyNotChecked: null });
    expect((store.contents.get(store.records[0]!.reportId) as InvestigationReportContent).story).not.toBeNull();
    expect(logged.find((line) => line.event === INVESTIGATION_REPORT_STORY_NOT_CHECKED)).toBeUndefined();
  });

  it("a story checker that could not be reached (a vendor failure, not our line) ends as before: the version keeps the answer alone, unmarked", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: (packet, call) => {
      if (contractOf(packet).startsWith("report.story-check.")) {
        throw new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:failed");
      }
      return satisfiedCheck(packet, call);
    } });
    expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "FAILED", storyNotChecked: null });
    expect((store.contents.get(store.records[0]!.reportId) as InvestigationReportContent).story).toBeNull();
    expect(logged.find((line) => line.event === INVESTIGATION_REPORT_STORY_NOT_CHECKED)).toBeUndefined();
  });

  it("a story checker that answered, whose re-ask the line then refused, is never \"not checked\": the version keeps the answer alone", async () => {
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    let storyChecks = 0;
    const vendors = team({ glm: (packet, call) => {
      if (!contractOf(packet).startsWith("report.story-check.")) return satisfiedCheck(packet, call);
      storyChecks += 1;
      if (storyChecks === 1) return "not json at all";
      throw new TypedDomainError("INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "A report call stays under 100,000 tokens");
    } });
    expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "FAILED", storyNotChecked: null });
    expect(logged.find((line) => line.event === INVESTIGATION_REPORT_STORY_NOT_CHECKED)).toBeUndefined();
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

describe("a story that names a ref of the dossier is refused and asked again (code's check)", () => {
  const index = { refs: new Set(["A1", "A2", "P1", "P2", "W1", "G1", "G1.D1", "G2"]), cardRefs: ["G1", "G2"] };
  const clean: ReportStoryDraft = { short_answer: "Yes, for rush hour.", what_would_change: "If summer ridership fell too.",
    how_it_went: [{ card: "G1", paragraph: "The first follow-up found the winter crowds thin." }, { card: "G2", paragraph: "The second one agreed." }],
    still_open: ["Whether the summer peak lasts.", "What the buses cost."] };
  const refused = (path: readonly (string | number)[]) => ({ code: "custom", path, message: REPORT_REPLY_ISSUES.refInProse });

  it("a ref in each prose field is an issue at that field", () => {
    expect(reportStoryIssues({ ...clean, short_answer: "Yes (A1)." }, index)).toEqual([refused(["short_answer"])]);
    expect(reportStoryIssues({ ...clean, what_would_change: "If P2 turned out wrong." }, index)).toEqual([refused(["what_would_change"])]);
    expect(reportStoryIssues({ ...clean, how_it_went: [{ card: "G1", paragraph: "Discuția G1 a pornit de la ideea că iarna e liniștită." },
      clean.how_it_went[1]!] }, index)).toEqual([refused(["how_it_went", 0, "paragraph"])]);
    expect(reportStoryIssues({ ...clean, how_it_went: [clean.how_it_went[0]!, { card: "G2", paragraph: "Its path G1.D1 held up." }] }, index))
      .toEqual([refused(["how_it_went", 1, "paragraph"])]);
    expect(reportStoryIssues({ ...clean, still_open: [clean.still_open[0]!, "Whether the page W1 is current."] }, index))
      .toEqual([refused(["still_open", 1])]);
    // Every field that names one is named, in the story's order.
    expect(reportStoryIssues({ ...clean, short_answer: "A2 holds.", still_open: ["G2 is open."] }, index))
      .toEqual([refused(["short_answer"]), refused(["still_open", 0])]);
  });

  it("clean prose, and a word that only looks like a ref, are no issue", () => {
    expect(reportStoryIssues(clean, index)).toEqual([]);
    // G7 and G12 are no refs of this dossier; PG1 and G1a are not whole ref words; the card member itself is no prose.
    expect(reportStoryIssues({ ...clean, short_answer: "The G7 and the G12 agree.", what_would_change: "Route PG1, form G1a." }, index)).toEqual([]);
    // A ref-shaped word the material's own texts use is an ordinary word there.
    expect(reportStoryIssues({ ...clean, short_answer: "The G2 summit backed it." }, { ...index, ordinaryRefWords: new Set(["G2"]) })).toEqual([]);
  });

  it("the ordinary words are the ref-shaped words inside the dossier's texts, never the refs it hands out", () => {
    const dossier = [
      "Should the G7 fund the pier?",
      JSON.stringify([{ ref: "G1", from: { debate: "first", path: "A1" }, rewritten_by: ["G2"], sources: ["W1"],
        paths: [{ ref: "G1.D1", line: "Form W2 is late, as P9 says.", points: [{ ref: "P1", on: "G1.D1" }] }] }])
    ];
    expect(reportOrdinaryRefWordsOf(dossier)).toEqual(new Set(["G7", "W2", "P9"]));
  });

  it("the dossier's index carries the ref-shaped words of its texts, never a ref it hands out", () => {
    const built = buildInvestigationDossier(investigationInput({ question: { ...investigationInput().question, line: "Should the G7 and the G1 build a second ferry pier?" } }));
    if (built.kind !== "BUILT") throw new Error("expected a dossier");
    const { index } = built.material;
    expect(index.ordinaryRefWords).toEqual(new Set(["G7", "G1"]));
    expect(index.cardRefs[0]).toBe("G1");
    // The question says "G1" itself, so a story may too; a card ref the texts never use as a word stays refused.
    const story: ReportStoryDraft = { short_answer: "The G1 should.", what_would_change: "Less ridership.",
      how_it_went: index.cardRefs.map((card) => ({ card, paragraph: "It held." })), still_open: [] };
    expect(reportStoryIssues(story, index)).toEqual([]);
    expect(reportStoryIssues({ ...story, short_answer: `As ${index.cardRefs[1]!} found.` }, index)).toEqual([refused(["short_answer"])]);
  });

  it("the writer is asked again; the story the reader gets names no ref", async () => {
    const store = memoryReports();
    let stories = 0;
    const vendors = team({ haiku: (packet) => {
      if (!contractOf(packet).startsWith("report.story")) return JSON.stringify({ segments: [{ text: "Build it for rush hour.", rests_on: ["A1"] }] });
      stories += 1;
      const story = JSON.parse(fittingStory(packet)) as ReportStoryDraft;
      const first = story.how_it_went[0]!;
      return JSON.stringify(stories > 1 ? story
        : { ...story, how_it_went: [{ ...first, paragraph: `Discuția ${first.card} a pornit de la ideea că iarna e liniștită.` }, ...story.how_it_went.slice(1)] });
    } });
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");
    // Taken back inside the round, by the call's own follow-up.
    expect(stories).toBe(2);
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY", storyRounds: 1 });
    const story = InvestigationReportStorySchema.parse((store.contents.get(store.records[0]!.reportId) as InvestigationReportContent).story);
    expect(JSON.stringify(story)).not.toContain("Discuția");
  });

  it("a writer that names a ref every time leaves the version with its answer alone (N14), as any story that fails", async () => {
    const store = memoryReports();
    const vendors = team({ haiku: (packet) => {
      if (!contractOf(packet).startsWith("report.story")) return JSON.stringify({ segments: [{ text: "Build it for rush hour.", rests_on: ["A1"] }] });
      return JSON.stringify({ ...JSON.parse(fittingStory(packet)) as ReportStoryDraft, short_answer: "Yes, as A1 shows." });
    } });
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "FAILED" });
    const content = store.contents.get(store.records[0]!.reportId) as InvestigationReportContent;
    expect(content.story).toBeNull();
    expect(content.answer.segments).toEqual(["Build it for rush hour."]);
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
    const vendors = team({ glm: (packet) => (contractOf(packet) === "report.story-check.v3" ? STORY_OBJECTION : OBJECTION) });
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
      .toEqual([["ANSWER_UPDATE:ANSWER:1", "report.answer.later.follow-ups.v6", DIG_READY]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, contractOf(request.packet)]))
      .toEqual([["ANSWER_UPDATE:ANSWER_CHECK:1", "report.answer-check.v5"]]);
  });
});

/* ----------------------------------------------------------------- the person's goal and purpose */

// The report's answer says how a stated goal fares, and ends with what the findings mean for what the answer is for. The v6 writers and
// the v5 check carry both lines for every question (they speak only when the question says so), so a stated goal (the root's purpose
// lines' care mark) no longer changes a byte sent; the sealed goal versions (report.answer.v5, .later.v5, report.answer-check.v4) are no
// longer asked.
const instructionOf = (request: ProviderCallRequest): string => request.packet.messages[0]!.content;
/** The closing's read as the root's purpose lines with the care mark make it (investigation-close-sources.ts). */
const withGoal = (settings: InvestigationCloseSettings): InvestigationCloseSettings => ({ ...settings, sources: { inputOf: async (closing, earlier) => {
  const read = await settings.sources.inputOf(closing, earlier);
  return read === null ? null : { ...read, goalStated: true };
} } });

describe("the report says how a stated goal fares and what the findings mean for the purpose", () => {
  it("version 1 over follow-up debates: report.answer.follow-ups.v6 checked by report.answer-check.v5, the same bytes with or without a goal", async () => {
    const plain = team();
    await closeInvestigation(settingsOver({ store: memoryReports(), vendors: plain }), closingOf());
    const store = memoryReports();
    const vendors = team();
    expect(await closeInvestigation(withGoal(settingsOver({ store, vendors })), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY" });
    expect(vendors.haiku.requests.map((request) => [request.callSiteKey, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER:1", "report.answer.follow-ups.v6"], ["INVESTIGATION_REPORT:STORY:1", "report.story.v4"]]);
    expect(vendors.glm.requests.map((request) => [request.callSiteKey, contractOf(request.packet)])).toEqual([
      ["INVESTIGATION_REPORT:ANSWER_CHECK:1", "report.answer-check.v5"], ["INVESTIGATION_REPORT:STORY_CHECK:1", "report.story-check.v3"]]);
    expect(instructionOf(vendors.haiku.requests[0]!).startsWith(REPORT_ANSWER_FOLLOW_UPS_V6_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(vendors.haiku.requests[0]!)).toContain(REPORT_WRITER_GOAL_AND_PURPOSE_SENTENCE);
    expect(instructionOf(vendors.haiku.requests[0]!)).toContain(REPORT_WRITER_FOLLOW_UPS_LINES);
    expect(instructionOf(vendors.glm.requests[0]!).startsWith(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instructionOf(vendors.glm.requests[0]!)).toContain(REPORT_CHECKER_GOAL_AND_PURPOSE_CRITERION);
    for (const member of ["haiku", "glm"] as const) {
      expect(vendors[member].requests.map((request) => request.packet)).toEqual(plain[member].requests.map((request) => request.packet));
    }
  });

  it("a later version: report.answer.later.follow-ups.v6, whose earlier-answer line never lets the earlier answer be named", async () => {
    const store = memoryReports();
    await closeInvestigation(withGoal(settingsOver({ store, vendors: team() })), closingOf(1));
    const vendors = team();
    expect(await closeInvestigation(withGoal(settingsOver({ store, vendors })), closingOf(2, "2026-10-31T15:00:00.000Z"))).toBe("RECORDED");
    expect(store.records.map((record) => [record.reportVersion, record.outcome])).toEqual([[1, "READY"], [2, "READY"]]);
    expect(vendors.haiku.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer.later.follow-ups.v6", "report.story.v4"]);
    expect(vendors.glm.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer-check.v5", "report.story-check.v3"]);
    const instruction = instructionOf(vendors.haiku.requests[0]!);
    expect(instruction.startsWith(REPORT_ANSWER_LATER_FOLLOW_UPS_V6_PROMPT_CONTRACT.instruction)).toBe(true);
    expect(instruction).toContain(REPORT_WRITER_LATER_VERSION_V2_LINE);
    expect(instruction).not.toContain(REPORT_WRITER_LATER_VERSION_LINE);
    expect(JSON.parse(fieldsOf(vendors.haiku.requests[0]!.packet).get("earlier_report")!)).toMatchObject({ version: 1 });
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

  it("GLM's reply unusable and DeepSeek's one send cut off: the next company checks, and the version is written, not failed", async () => {
    // A reply still unreadable after the call's own repair try ends the call, and so does a reply still cut off at the output limit.
    const unusable = (): never => { throw new ProviderContentUnacceptedError(1, "PARSE_FAILED", "not json", "artifact:bad", "ledger:bad"); };
    const cutOff = (): never => {
      throw new ProviderContentUnacceptedError(1, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off at the token ceiling", "artifact:cut", "ledger:cut",
        { cutOffs: 1, lastAtLowestLevel: true });
    };
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: unusable, deepseek: cutOff, qwen: satisfiedCheck });
    expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY", failureCode: null, answerRounds: 1, storyRounds: 1 });
    expect(store.records[0]!.checkerLineage).toMatchObject({ maker: "Alibaba", provider_ref: "ref-qwen" });
    expect(logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_ANSWER_FAILED")).toEqual([]);
    // Each step asks its own backups in the run's order: DeepSeek first, then Qwen at the same backup call site, never DeepSeek twice.
    const sites = ["INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", "INVESTIGATION_REPORT:STORY_CHECK:1:BACKUP"];
    expect(vendors.deepseek!.requests.map((request) => request.callSiteKey)).toEqual(sites);
    expect(vendors.qwen!.requests.map((request) => request.callSiteKey)).toEqual(sites);
    expect(vendors.qwen!.requests.map((request) => request.packet)).toEqual(vendors.glm.requests.map((request) => request.packet));
    expect(logged.filter((entry) => entry.event.startsWith("STORY_CHECKER_BACKUP_")).map((entry) => [entry.event, entry.detail])).toEqual(
      ["INVESTIGATION_REPORT_ANSWER_CHECK", "INVESTIGATION_REPORT_STORY_CHECK"].flatMap((step) => [
        ["STORY_CHECKER_BACKUP_USED", expect.objectContaining({ step, round: 1, signal: "UNUSABLE", firstModel: "ref-glm", backupModel: "ref-deepseek" })],
        ["STORY_CHECKER_BACKUP_USED", expect.objectContaining({ step, round: 1, signal: "OUT_OF_ROOM", firstModel: "ref-glm",
          failedModels: ["ref-deepseek"], backupModel: "ref-qwen" })]]));
  });

  it("every company's check cut off or unusable: the version fails as before, and the log says no company was left", async () => {
    const cutOff = (): never => {
      throw new ProviderContentUnacceptedError(1, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off at the token ceiling", "artifact:cut", "ledger:cut",
        { cutOffs: 1, lastAtLowestLevel: true });
    };
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: cutOff, deepseek: cutOff, qwen: cutOff });
    expect(await closeInvestigation(settingsOver({ store, vendors, logged }), closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE" });
    // Each company once, then none left: the failure the person sees is the last checker's.
    expect([vendors.glm.requests.length, vendors.deepseek!.requests.length, vendors.qwen!.requests.length]).toEqual([1, 1, 1]);
    expect(logged.filter((entry) => entry.event.startsWith("STORY_CHECKER_BACKUP_")).map((entry) => [entry.event, entry.detail.signal, entry.detail.backupModel])).toEqual([
      ["STORY_CHECKER_BACKUP_USED", "OUT_OF_ROOM", "ref-deepseek"], ["STORY_CHECKER_BACKUP_USED", "OUT_OF_ROOM", "ref-qwen"],
      ["STORY_CHECKER_BACKUP_UNAVAILABLE", "OUT_OF_ROOM", undefined]]);
    expect(logged.find((entry) => entry.event === "INVESTIGATION_REPORT_ANSWER_FAILED")?.detail).toMatchObject({
      failureCode: "STORY_CHECK_UNAVAILABLE", cause: "PROVIDER_CONTENT_UNACCEPTED" });
  });

  /**
   * The runner still configures DeepSeek's older build, for the debates of older settings versions that seat it, and configures it
   * before the newer build. A root whose own settings version seats only the newer build must be checked by that build.
   */
  describe("a backup is one of the AIs the root's own settings version seats", () => {
    const refused = (): never => { throw new ProviderContentUnacceptedError(1, "SCHEMA_FAILED", "{}", "artifact:refused", "ledger:refused"); };
    const cutOff = (): never => {
      throw new ProviderContentUnacceptedError(1, PROVIDER_CONTENT_LENGTH_EXCEEDED, "cut off at the token ceiling", "artifact:cut", "ledger:cut",
        { cutOffs: 1, lastAtLowestLevel: true });
    };
    /** The closing's roles as the runner composes them, over the world's members and the targets they serve. */
    const composedRoles = (seatedModelsOf: (runId: string, free: boolean) => readonly string[] | null) =>
      (members: readonly WorldMember[], targets: readonly Readonly<{ providerRef: string; model: string }>[]) =>
        composeInvestigationClose({ pool: NO_RUN_ROW, targets, members, priceOf: () => null, reserveMicros: CLOSING_RESERVES, seatedModelsOf,
          log: () => undefined })!.roles;

    it("GLM's verdict refused: the newer DeepSeek build checks at its own table line; the older build configured first is never asked", async () => {
      const store = memoryReports();
      const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
      // As the older build did when it was asked: it thought until its output limit and wrote no verdict.
      const vendors = team({ glm: refused, deepseekReplaced: cutOff, deepseek: satisfiedCheck });
      const asked: Array<readonly [string, boolean]> = [];
      const seated = (runId: string, free: boolean) => {
        asked.push([runId, free]);
        return free ? [MODELS.glm, MODELS.deepseek] : [MODELS.haiku, MODELS.glm, MODELS.deepseek];
      };
      expect(await closeInvestigation(settingsOver({ store, vendors, logged, rolesOf: composedRoles(seated) }), closingOf())).toBe("RECORDED");
      expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY", failureCode: null });
      expect(store.records[0]!.checkerLineage).toMatchObject({ maker: "DeepSeek", provider_ref: "ref-deepseek" });
      expect(vendors.deepseekReplaced!.requests).toEqual([]);
      expect(vendors.deepseek!.requests.map((request) => request.callSiteKey)).toEqual(
        ["INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", "INVESTIGATION_REPORT:STORY_CHECK:1:BACKUP"]);
      expect(logged.filter((entry) => entry.event === "STORY_CHECKER_BACKUP_USED").map((entry) => entry.detail.backupModel)).toEqual(["ref-deepseek", "ref-deepseek"]);
      // The root's own version, on its plan side (this root is paid).
      expect(new Set(asked.map(([runId, free]) => `${runId}:${String(free)}`))).toEqual(new Set([`${ROOT}:false`]));
      // Each backup call runs at the level the owner's table gives the newer build at that call's step. The older build has no line
      // in that table, so at the same step it would have run at its row's default, the level that filled its output limit.
      const table = { [MODELS.deepseek]: { level: "none" as const } };
      for (const request of vendors.deepseek!.requests) {
        const step = previewThinkingStepOf(request);
        expect(step).not.toBeNull();
        expect(previewThinkingLevelFor(table, previewModelRow(MODELS.deepseek)!, step)).toBe("none");
        expect(previewThinkingLevelFor(table, previewModelRow(MODELS.deepseekReplaced)!, step)).toBe("high");
      }
    });

    it("a Free root's backup is from the Free roster: a company seated only on paid plans is never asked for it", async () => {
      const seated = (_runId: string, free: boolean) => free ? [MODELS.haiku, MODELS.glm, MODELS.qwen, MODELS.deepseekReplaced] : [MODELS.haiku, MODELS.glm, MODELS.deepseek];
      const answering = () => team({ glm: refused, deepseekReplaced: satisfiedCheck, deepseek: satisfiedCheck, qwen: satisfiedCheck });
      const free = answering();
      const freeStore = memoryReports();
      await closeInvestigation(settingsOver({ store: freeStore, vendors: free, free: true, rolesOf: composedRoles(seated) }), closingOf());
      expect(freeStore.records[0]!.checkerLineage).toMatchObject({ provider_ref: "ref-deepseek-replaced" });
      expect(free.deepseek!.requests).toEqual([]);
      // The same members on a paid root: DeepSeek, which that roster seats, checks.
      const paid = answering();
      const paidStore = memoryReports();
      await closeInvestigation(settingsOver({ store: paidStore, vendors: paid, rolesOf: composedRoles(seated) }), closingOf());
      expect(paidStore.records[0]!.checkerLineage).toMatchObject({ provider_ref: "ref-deepseek" });
      expect(paid.deepseekReplaced!.requests).toEqual([]);
      // A seated AI that may not be asked is nobody's stand-in, even the last one.
      const alone = team({ glm: refused, qwen: satisfiedCheck });
      await closeInvestigation(settingsOver({ store: memoryReports(), vendors: alone, rolesOf: composedRoles(() => [MODELS.haiku, MODELS.glm, MODELS.qwen]) }), closingOf());
      expect([...free.qwen!.requests, ...alone.qwen!.requests]).toEqual([]);
    });

    it("no line-up (local mode, or a hosted runner without the preview): every configured member may stand in, in its order, as before", async () => {
      const store = memoryReports();
      const vendors = team({ glm: refused, deepseekReplaced: satisfiedCheck, deepseek: satisfiedCheck });
      await closeInvestigation(settingsOver({ store, vendors, rolesOf: composedRoles(() => null) }), closingOf());
      expect(store.records[0]!.checkerLineage).toMatchObject({ provider_ref: "ref-deepseek-replaced" });
      expect(vendors.deepseek!.requests).toEqual([]);
    });
  });

  it("the closing's reserve admits the backup as any other call: by the real-spend rule, refused before it is sent once the reserve is spent", async () => {
    // A first closing that fits, to read what each call projects (the world charges each call at its projection).
    const measured = team({ glm: unreachable, qwen: satisfiedCheck });
    await closeInvestigation(settingsOver({ store: memoryReports(), vendors: measured }), closingOf());
    const before = projectedMicrosOf(measured.haiku.requests[0]!) + projectedMicrosOf(measured.glm.requests[0]!);
    // One micro-unit of reserve left: the backup is admitted although its own worst case is far larger.
    const roomy = team({ glm: unreachable, qwen: satisfiedCheck });
    await closeInvestigation(settingsOver({ store: memoryReports(), vendors: roomy, reserveMicros: { paid: before + 1, free: before + 1 } }), closingOf());
    expect(roomy.qwen!.requests).toHaveLength(1);
    // The reserve really spent: the backup is refused.
    const store = memoryReports();
    const logged: Array<{ event: string; detail: Record<string, unknown> }> = [];
    const vendors = team({ glm: unreachable, qwen: satisfiedCheck });
    const reserve = before;
    await closeInvestigation(settingsOver({ store, vendors, logged, reserveMicros: { paid: reserve, free: reserve } }), closingOf());
    expect(vendors.qwen!.requests).toEqual([]);
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED" });
    expect(logged.find((entry) => entry.event === "INVESTIGATION_REPORT_CEILING")?.detail)
      .toMatchObject({ callSiteKey: "INVESTIGATION_REPORT:ANSWER_CHECK:1:BACKUP", reason: "REAL_SPEND_REACHED" });
  });

  it("with only two companies there is no backup: the answer fails as today", async () => {
    const store = memoryReports();
    const vendors = team({ glm: unreachable });
    await closeInvestigation(settingsOver({ store, vendors }), closingOf());
    expect(store.records[0]).toMatchObject({ outcome: "FAILED", failureCode: "INVESTIGATION_REPORT_TRANSPORT_DEATH" });
  });
});
