// tests/unit/late-work.test.ts
// Late, not lost (0242): a debate's story whose writers all failed on our side is kept as late, its material sealed, instead of being
// stored FAILED; a later try writes it from the same words under a subject of its own, every call an earlier try was answered read back
// from the record (nothing paid twice); a money stop ends the tries at once; an erased debate ends them; a report's closing is kept late
// the same way and stored FAILED once its day is over. The database's clock (spacing, the day, the email) is tested on real rows in
// tests/integration/late-work-0242.test.ts; here its spacing is pinned equal to a dig step's.
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import type { Pool } from "@debateai/db";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type ProviderCallRequest, type ProviderGateway
} from "@debateai/providers";
import type { StoryPolicy } from "@debateai/register";
import {
  STORYTELLER_CONTRACT_ID, StoryWriter, loadStoryPack, resolveStoryPackDir, type StoryRecordInput, type StoryWriteInput
} from "@debateai/story";
import { DIG_RESULT_RETRY } from "../../apps/runner/src/dig-retry.js";
import { closeInvestigation, closingRandomBytes, investigationReportIdOf } from "../../apps/runner/src/investigation-close.js";
import {
  LATE_WORK_RETRY, holdFirstStoryFailure, lateStoryHold, lateStoryMaterialFrom, lateStoryMaterialOf, lateStoryWriteInput, lateWorkMoneyStop, lateWorkRetriable,
  retryLateStory, type LateStoryPorts, type LateStorySettings
} from "../../apps/runner/src/late-work.js";
import { createReplayBook, recordedCalls, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { closingOf, memoryReports, settingsOver, team } from "../support/investigation-close-world.js";

const PACK = loadStoryPack(resolveStoryPackDir({ env: {}, moduleUrl: import.meta.url }));
const ROOT = "11111111-1111-4111-8111-111111111111";
const ATTACK = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const WORK = "44444444-4444-4444-8444-444444444444";
const ANSWER = "55555555-5555-4555-8555-555555555555";

const POLICY: StoryPolicy = Object.freeze({
  storytellerRoleRef: "provider:storyteller", storyCheckerRoleRef: "provider:checker", loopMaxRounds: 2,
  storytellerBound: Object.freeze({ maxAttempts: 2, tokenCeiling: 12_000, deadlineMs: 300_000 }),
  checkerBound: Object.freeze({ maxAttempts: 2, tokenCeiling: 2_048, deadlineMs: 180_000 }),
  materialBudget: Object.freeze({ low: 40_000, medium: 80_000, high: 120_000 }),
  perStoryCeilingMicros: null, perStoryOverrunBasisPoints: 0, registerVersion: 7
});

const SNAPSHOT: StoryWriteInput = Object.freeze<StoryWriteInput>({
  runId: RUN, workItemId: WORK, answerId: ANSWER, answerVersion: 1,
  questionLine: "Should the team adopt a four-day week?",
  argumentLanguage: { tag: "en", name: "English" },
  compositionBudgetTier: "low",
  verdictBasis: {
    label: "CONTESTED", rung: 0, trigger: "BASIS_INCOMPLETE", winner_node_id: ROOT, winner_strength: 0.61,
    runner_up_node_id: null, runner_up_strength: null, margin: null, disagreement: null,
    thresholds: { gamma: 0.05, high_cut: 0.7, low_cut: 0.35, disagreement: 0.25 }, confidence_band: "FULL", marks: ["LABEL-BASIS-INCOMPLETE"]
  },
  servedStatement: ["The four-day week holds up, with the cost objection unresolved."],
  nodes: [
    { nodeId: ROOT, claim: "Adopt the four-day week.", isPosition: true, wayOfKnowing: "REASONING", baseScore: 0.7, finalStrength: 0.61,
      excludedReason: null, authorModel: "maker-a", panelDispersion: null, criticSummary: "Costs may rise." },
    { nodeId: ATTACK, claim: "Payroll costs rise.", isPosition: false, wayOfKnowing: "REASONING", baseScore: 0.4, finalStrength: 0.4,
      excludedReason: null, authorModel: "maker-a", panelDispersion: null, criticSummary: "No figures given." }
  ],
  arrows: [{ sourceNodeId: ATTACK, targetNodeId: ROOT, polarity: "attack" }],
  sensitivity: [{ removedNodeId: ROOT, leverage: 0.61 }, { removedNodeId: ATTACK, leverage: 0.09 }],
  setAside: [],
  judgeArtifactRefs: new Map([[ROOT, "66666666-6666-4666-8666-666666666666"]]),
  policy: POLICY
});

function story(): string {
  const paragraph = (text: string) => ({ text, node_refs: ["P1"] });
  return JSON.stringify({
    shape_id: PACK.defaultShape,
    short: {
      headline: "The four-day week held up, with one open question.",
      summary: "You asked whether to adopt a four-day week; the debate says yes, with costs unresolved.",
      confidence: "Fairly sure, as long as payroll costs stay flat.",
      paths: [{ position_ref: "P1", fate: "HELD_UP", line: "Adopting it held up.", node_refs: ["P1", "P2"] }],
      change: paragraph("Payroll figures showing a rise would change the answer.")
    },
    why: { reasons: [{ text: "The cost objection (P2) gave no figures.", node_refs: ["P2"] }] },
    long: { sections: ["Our reading", "The verdict", "What would change it"].map((title) => ({ title, paragraphs: [paragraph(`${title}.`)] })) },
    reviewer_note: null
  });
}
const CHECKER_SATISFIED = JSON.stringify({ satisfied: true, objection: null, criteria: {
  faithful_to_material: true, agrees_with_label: true, fair_to_losing_paths: true, no_overstatement: true, citations_correct: true,
  reviewer_note_separate: true, goal_marked_as_reading: true, speaks_to_the_person: true } });

/** A vendor double that applies the call's own content classifier, and remembers each call it answered. */
function vendor(answer: (request: ProviderCallRequest) => string | Error) {
  const calls: ProviderCallRequest[] = [];
  const answered: Array<Readonly<{ request: ProviderCallRequest; content: string }>> = [];
  const provider: ProviderGateway = {
    async call(request) {
      calls.push(request);
      const content = answer(request);
      if (content instanceof Error) throw content;
      const classified = request.classifyContent?.(content);
      if (classified !== undefined && classified.parseStatus !== "PARSED") {
        throw new ProviderContentUnacceptedError(1, classified.parseStatus, classified.parseError, "artifact:rejected", "ledger:rejected");
      }
      answered.push({ request, content });
      return { rawArtifactRef: `artifact:${String(calls.length)}`, ledgerEntryRef: `ledger:${String(calls.length)}`, content,
        provider: "openai-compatible-http", model: "unit/model", maker: "unit-maker", modelVersion: "unit/model" };
    }
  };
  return { provider, calls, answered };
}
const down = () => new ProviderCallFailedError(new Error("upstream down"), 1, "FAILED", "ledger:failed");

/** What the ledger keeps of an answered call, as readReplayBook reads it back. */
function recordedOf(entries: ReadonlyArray<Readonly<{ request: ProviderCallRequest; content: string }>>): RecordedAttempt[] {
  return entries.map(({ request, content }, at) => ({
    callSiteKey: request.callSiteKey, actorRef: request.providerRef, outcome: "OK", ledgerEntryRef: `ledger:${String(at)}`,
    rawArtifactRef: `artifact:${String(at)}`, thinkingLevel: null, promptFingerprint: canonicalPromptFingerprint(request.packet.messages),
    // The vendor's own bytes, as raw_artifact keeps them.
    artifact: { rawText: JSON.stringify({ id: `reply-${String(at)}`, model: "unit/model", choices: [{ message: { content }, finish_reason: "stop" }] }),
      provider: "openai-compatible-http", modelId: "unit/model", maker: "unit-maker", modelVersion: null, thinkingTokens: null, attempt: 1 }
  }));
}

function writerHarness() {
  const inserted: StoryRecordInput[] = [];
  const writer = new StoryWriter({ pool: {} as Pool, pack: PACK, hosted: false, resolveProvider: () => null, log: () => undefined,
    repository: { insert: async (record) => { inserted.push(record); return "INSERTED" as const; } }, readEnrichment: async () => new Map() });
  return { writer, inserted };
}

/** The late row's ports in memory: what was opened, each failure and end, and the material sealed as JSON. */
function memoryLate() {
  const opened: unknown[] = [];
  const failures: Array<readonly [string, string, boolean]> = [];
  const ends: Array<readonly [string, string]> = [];
  let take: "TAKEN" | "NOT_DUE" | "GIVEN_UP" | "ENDED" = "TAKEN";
  let sealedEnvelope: unknown = null;
  const ports: LateStoryPorts = {
    repository: {
      open: async (input) => { opened.push(input); return "OPENED" as const; },
      readStoriesDue: async () => [],
      takeTry: async () => ({ outcome: take, round: 1, tries: 1, lastFailureCode: take === "GIVEN_UP" ? "STORY_CHECK_UNAVAILABLE" : null }),
      recordFailure: async (kind, item, code, final) => { failures.push([item, code, final]); return final ? "GIVEN_UP" as const : "RETRYING" as const; },
      end: async (kind, item, outcome) => { ends.push([item, outcome]); return "RECORDED" as const; }
    },
    seal: async (_run, _answer, material) => { sealedEnvelope = JSON.parse(JSON.stringify(material)); return { envelope: sealedEnvelope, attestation: Buffer.alloc(32) }; },
    open: async (_run, _answer, envelope) => envelope
  };
  return { ports, opened, failures, ends, sealed: () => sealedEnvelope, setTake: (value: typeof take) => { take = value; } };
}

const byContract = (request: ProviderCallRequest): string =>
  readPromptFrame(request.packet).contractId === STORYTELLER_CONTRACT_ID ? story() : CHECKER_SATISFIED;

describe("late, not lost: which failures are tried again", () => {
  it("a failure of ours is tried again; a money stop, material too large or a story switched off are not", () => {
    for (const code of ["STORY_WRITE_REJECTED", "STORY_TRANSPORT_DEATH", "STORY_CHECK_UNAVAILABLE", "STORY_UNEXPECTED_ERROR", "STORY_ROLE_UNAVAILABLE",
      "INVESTIGATION_REPORT_CHECK_UNAVAILABLE", "INVESTIGATION_REPORT_INPUT_UNREAD", "INVESTIGATION_REPORT_ROLE_UNAVAILABLE"]) {
      expect(lateWorkRetriable(code), code).toBe(true);
    }
    for (const code of ["STORY_ENVELOPE_EXHAUSTED", "STORY_MATERIAL_TOO_LARGE", "STORY_NOT_CONFIGURED", "STORY_PACK_INVALID", "STORY_ENVELOPE_MISSING",
      "INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED", "INVESTIGATION_REPORT_DOSSIER_TOO_LARGE", "PATH_REWRITE_UNEXPECTED_ERROR"]) {
      expect(lateWorkRetriable(code), code).toBe(false);
    }
    expect([lateWorkRetriable(null), lateWorkMoneyStop("STORY_ENVELOPE_EXHAUSTED"), lateWorkMoneyStop("INVESTIGATION_REPORT_ENVELOPE_EXHAUSTED"),
      lateWorkMoneyStop("STORY_CHECK_UNAVAILABLE")]).toEqual([false, true, true, false]);
  });

  it("is spaced as a dig's steps are, and the database's clock says the same: 5 minutes, doubling to 2 hours, for one day", async () => {
    expect(LATE_WORK_RETRY).toBe(DIG_RESULT_RETRY);
    expect(DIG_RESULT_RETRY).toEqual({ firstWaitMs: 5 * 60_000, longestWaitMs: 2 * 60 * 60_000, giveUpMs: 24 * 60 * 60_000 });
    const sql = await readFile(new URL("../../migrations/0242_late_work.sql", import.meta.url), "utf8");
    const wait = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION identity.late_work_wait_internal"), sql.indexOf("-- 3. The runner's functions"));
    expect(wait).toContain("mins => (5 * (2 ^ least(greatest(p_round_tries, 1) - 1, 10)))::integer), interval '2 hours')");
    expect(sql.match(/interval '24 hours'/gu)).toHaveLength(2);
  });
});

describe("late, not lost: a debate's story", () => {
  it("its kept material writes the same story: every data member, the judges' artifacts, the roles by ref, the fence from its seed", () => {
    const seed = Buffer.alloc(32, 7);
    const member = (providerRef: string, maker: string) => ({ provider: vendor(byContract).provider, providerRef, maker });
    const input: StoryWriteInput = { ...SNAPSHOT, roleMakers: { storyteller: member("ref-a", "A"), checker: null },
      backupCandidates: [member("ref-b", "B")], backupMakers: [{ providerRef: "ref-a", maker: "A" }, { providerRef: "ref-b", maker: "B" }] };
    const material = lateStoryMaterialFrom(JSON.parse(JSON.stringify(lateStoryMaterialOf(input, seed))));
    expect(material).not.toBeNull();
    expect(material!.roleRefs).toEqual({ storyteller: "ref-a", checker: null });
    expect([material!.backupRefs, material!.fenceSeed]).toEqual([["ref-b"], seed.toString("hex")]);
    const wrapped: string[] = [];
    const again = lateStoryWriteInput(material!, { members: [member("ref-a", "A"), member("ref-b", "B")], subject: `${WORK}:try-2`,
      stepLease: (use) => use(), fenceOf: closingRandomBytes, wrap: (provider) => { wrapped.push("wrapped"); return provider; } });
    const { resolveProvider: _r, stepLease: _l, roleMakers, backupCandidates, randomBytes, judgeArtifactRefs, workItemId, ...data } = again;
    const { resolveProvider: _r0, stepLease: _l0, costFallback: _c0, roleMakers: _m0, backupCandidates: _b0, judgeArtifactRefs: refs0, workItemId: _w0, ...data0 } = input;
    expect(data).toEqual(JSON.parse(JSON.stringify(data0)));
    expect([...judgeArtifactRefs]).toEqual([...refs0]);
    expect(workItemId).toBe(`${WORK}:try-2`);
    expect([roleMakers?.storyteller?.providerRef, roleMakers?.checker, backupCandidates?.map((candidate) => [candidate.providerRef, candidate.maker])])
      .toEqual(["ref-a", null, [["ref-b", "B"]]]);
    expect(randomBytes?.(16).equals(closingRandomBytes(seed)(16))).toBe(true);
    expect(wrapped.length).toBeGreaterThan(0);
    expect(lateStoryMaterialFrom({ v: 2 })).toBeNull();
  });

  it("fails all AIs, is kept late with nothing stored, and the next try writes it: the answered call replayed, nothing paid twice", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    // The first write: the storyteller answers, every check fails at the vendor.
    const tellerOne = vendor(byContract);
    const checkerOne = vendor(() => down());
    const firstMembers = new Map([["provider:storyteller", tellerOne.provider], ["provider:checker", checkerOne.provider]]);
    const first = await writer.writeWithOutcome({ ...SNAPSHOT,
      resolveProvider: (ref) => firstMembers.has(ref) ? { provider: firstMembers.get(ref)!, providerRef: ref } : null },
    { holdFailure: holdFirstStoryFailure(late.ports, SNAPSHOT, null) });
    expect(first).toEqual({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH", stored: "HELD" });
    expect(inserted).toEqual([]);
    expect(late.opened).toEqual([expect.objectContaining({ kind: "STORY", itemId: ANSWER, runId: RUN, answerVersion: 1, failureCode: "STORY_TRANSPORT_DEATH",
      investigationId: null, reportVersion: null })]);
    expect(tellerOne.answered).toHaveLength(1);

    // The next try, in a new process: new members, whose every call would be a call paid again.
    const tellerTwo = vendor(byContract);
    const checkerTwo = vendor(byContract);
    const subjectsRead: unknown[] = [];
    const settings: LateStorySettings = { ...late.ports, writer, fenceOf: closingRandomBytes,
      members: [{ provider: tellerTwo.provider, providerRef: "provider:storyteller", maker: "maker-a" },
        { provider: checkerTwo.provider, providerRef: "provider:checker", maker: "maker-b" }],
      stepLease: () => (use) => use(),
      trySubjectsOf: async (runId, base) => { expect([runId, base]).toEqual([RUN, WORK]); return [WORK]; },
      replayBookOf: async (runId, subjects) => { subjectsRead.push([runId, subjects]);
        return createReplayBook({ calls: recordedCalls(recordedOf(tellerOne.answered)), earlierNodes: [] }); } };
    const outcome = await retryLateStory(settings, { item_id: ANSWER, run_id: RUN, answer_version: 1, round: 1, tries: 1, content: late.sealed() });
    expect(outcome).toBe("FINISHED");
    expect(subjectsRead).toEqual([[RUN, [WORK]]]);
    expect(tellerTwo.calls).toEqual([]);
    expect(checkerTwo.calls.map((call) => [call.callSiteKey, call.subjectItemId])).toEqual([["STORY:CHECKER:1", `${WORK}:try-2`]]);
    expect(inserted).toEqual([expect.objectContaining({ outcome: "READY", answerId: ANSWER, answerVersion: 1, rounds: 1 })]);
    expect(late.ends).toEqual([[ANSWER, "FINISHED"]]);
  });

  it("the runner's writer holds every first write by itself (its own hold), keeping the fence's seed the write carries", async () => {
    const late = memoryLate();
    const inserted: StoryRecordInput[] = [];
    const writer = new StoryWriter({ pool: {} as Pool, pack: PACK, hosted: false, resolveProvider: () => null, log: () => undefined,
      repository: { insert: async (record) => { inserted.push(record); return "INSERTED" as const; } }, readEnrichment: async () => new Map(),
      holdFailure: lateStoryHold(late.ports) });
    const seed = Buffer.alloc(32, 9);
    const teller = vendor(() => down());
    await writer.writeAfterSettle({ ...SNAPSHOT, fenceSeed: seed, resolveProvider: (ref) => ({ provider: teller.provider, providerRef: ref }) });
    expect(inserted).toEqual([]);
    expect(late.opened).toEqual([expect.objectContaining({ kind: "STORY", itemId: ANSWER, failureCode: "STORY_TRANSPORT_DEATH" })]);
    expect((late.sealed() as { fenceSeed: string }).fenceSeed).toBe(seed.toString("hex"));
    expect(late.sealed()).not.toHaveProperty("input.fenceSeed");
  });

  it("a try that fails again on our side records the failure for the next try; a money stop ends the tries at once, with no loop", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    const material = JSON.parse(JSON.stringify(lateStoryMaterialOf(SNAPSHOT, null)));
    const settingsWith = (checker: (request: ProviderCallRequest) => string | Error): LateStorySettings => ({ ...late.ports, writer, fenceOf: closingRandomBytes,
      members: [{ provider: vendor(byContract).provider, providerRef: "provider:storyteller", maker: "maker-a" },
        { provider: vendor(checker).provider, providerRef: "provider:checker", maker: "maker-b" }],
      stepLease: () => (use) => use(), trySubjectsOf: async () => [WORK],
      replayBookOf: async () => createReplayBook({ calls: [], earlierNodes: [] }) });
    const due = { item_id: ANSWER, run_id: RUN, answer_version: 1, round: 1, tries: 1, content: material };
    expect(await retryLateStory(settingsWith(() => down()), due)).toBe("RETRYING");
    // The story's own money ceiling (or a wall, or the gate's day) is the envelope speaking: never tried around.
    const { TypedDomainError } = await import("@debateai/kernel");
    expect(await retryLateStory(settingsWith(() => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "test")), due)).toBe("GIVEN_UP");
    expect(late.failures).toEqual([[ANSWER, "STORY_TRANSPORT_DEATH", false], [ANSWER, "STORY_ENVELOPE_EXHAUSTED", true]]);
    expect(inserted).toEqual([]);
  });

  it("a debate erased meanwhile ends the tries; an item not due, given up or ended is not tried", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    let asked = 0;
    const settings: LateStorySettings = { ...late.ports, open: async () => null, writer, fenceOf: closingRandomBytes,
      members: [{ provider: vendor(() => { asked += 1; return story(); }).provider, providerRef: "provider:storyteller", maker: "maker-a" }],
      stepLease: () => (use) => use(), trySubjectsOf: async () => [WORK], replayBookOf: async () => createReplayBook({ calls: [], earlierNodes: [] }) };
    const due = { item_id: ANSWER, run_id: RUN, answer_version: 1, round: 1, tries: 1, content: {} };
    expect(await retryLateStory(settings, due)).toBe("ENDED");
    expect(late.ends).toEqual([[ANSWER, "ENDED"]]);
    for (const take of ["NOT_DUE", "GIVEN_UP", "ENDED"] as const) {
      late.setTake(take);
      expect(await retryLateStory(settings, due)).toBe(take);
    }
    expect([asked, inserted.length]).toEqual([0, 0]);
  });

  it("a first write whose failure is not ours (material too large, a money stop) is stored FAILED as before, and nothing is kept late", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    const teller = vendor(byContract);
    const tooLarge = { ...SNAPSHOT, policy: { ...POLICY, materialBudget: { low: 1, medium: 1, high: 1 } },
      resolveProvider: (ref: string) => ({ provider: teller.provider, providerRef: ref }) };
    expect(await writer.writeWithOutcome(tooLarge, { holdFailure: holdFirstStoryFailure(late.ports, tooLarge, null) }))
      .toEqual({ outcome: "FAILED", failureCode: "STORY_MATERIAL_TOO_LARGE", stored: "INSERTED" });
    expect([late.opened, inserted.map((record) => record.failureCode)]).toEqual([[], ["STORY_MATERIAL_TOO_LARGE"]]);
  });
});

describe("late, not lost: a report's closing", () => {
  type LateRow = { state: "RETRYING" | "GIVEN_UP" | "FINISHED"; code: string };
  function lateReports() {
    const rows = new Map<string, LateRow>();
    const calls: string[] = [];
    let due = true;
    let dayOver = false;
    return {
      rows, calls, setDue: (value: boolean) => { due = value; }, setDayOver: (value: boolean) => { dayOver = value; },
      ports: {
        repository: {
          open: async (input: { itemId: string; failureCode: string }) => { calls.push("open"); rows.set(input.itemId, { state: "RETRYING", code: input.failureCode }); return "OPENED" as const; },
          takeTry: async (_kind: string, item: string) => {
            const row = rows.get(item);
            if (row === undefined) return { outcome: "NONE" as const, round: null, tries: null, lastFailureCode: null };
            if (row.state !== "RETRYING") return { outcome: row.state, round: 1, tries: 1, lastFailureCode: row.code };
            if (dayOver) { row.state = "GIVEN_UP"; return { outcome: "GIVEN_UP" as const, round: 1, tries: 2, lastFailureCode: row.code }; }
            return due ? { outcome: "TAKEN" as const, round: 1, tries: 1, lastFailureCode: null } : { outcome: "NOT_DUE" as const, round: 1, tries: 1, lastFailureCode: null };
          },
          recordFailure: async (_kind: string, item: string, code: string, final: boolean) => {
            calls.push(`failure:${String(final)}`);
            const row = rows.get(item)!;
            row.code = code;
            if (final) row.state = "GIVEN_UP";
            return row.state === "GIVEN_UP" ? "GIVEN_UP" as const : "RETRYING" as const;
          },
          end: async (_kind: string, item: string) => { calls.push("end"); rows.get(item)!.state = "FINISHED"; return "RECORDED" as const; }
        },
        trySubjectsOf: async (_run: string, base: string) => rows.has(investigationReportIdOf(closingOf().investigationId, 1)) ? [base] : []
      }
    };
  }

  it("an answer that fails on our side is kept late, nothing stored; the next due try is written under a subject of its own and the item ends", async () => {
    const store = memoryReports();
    const late = lateReports();
    let failing = true;
    const vendors = team({ glm: (packet) => { if (failing) throw down(); return JSON.stringify({ satisfied: true, problem: null, part: null }); } });
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports };
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect(store.records).toEqual([]);
    const reportId = investigationReportIdOf(closingOf().investigationId, 1);
    expect(late.rows.get(reportId)?.state).toBe("RETRYING");
    // Not due yet: nothing is asked.
    late.setDue(false);
    const asked = vendors.haiku.requests.length + vendors.glm.requests.length;
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect(vendors.haiku.requests.length + vendors.glm.requests.length).toBe(asked);
    // Due, and the checker answers again: written, under `<subject>:try-2`, and the late item ends.
    late.setDue(true);
    failing = false;
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records.map((record) => record.outcome)).toEqual(["READY"]);
    expect(vendors.glm.requests.at(-1)!.subjectItemId).toBe(`investigation-report:${reportId}:try-2`);
    expect(late.rows.get(reportId)?.state).toBe("FINISHED");
    expect(late.calls).toEqual(["open", "end"]);
  });

  it("once its day is over the version is stored FAILED as before (its person may write it again) without asking any AI", async () => {
    const store = memoryReports();
    const late = lateReports();
    const vendors = team({ glm: () => { throw down(); } });
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports };
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    late.setDayOver(true);
    const asked = vendors.haiku.requests.length + vendors.glm.requests.length;
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(vendors.haiku.requests.length + vendors.glm.requests.length).toBe(asked);
    expect(store.records.map((record) => [record.outcome, record.failureCode])).toEqual([["FAILED", late.rows.values().next().value!.code]]);
  });

  it("without the late-work ports a failed version is stored at once, as before", async () => {
    const store = memoryReports();
    const vendors = team({ glm: () => { throw down(); } });
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");
    expect(store.records.map((record) => record.outcome)).toEqual(["FAILED"]);
  });
});
