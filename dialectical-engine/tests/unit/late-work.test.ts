// tests/unit/late-work.test.ts
// Late, not lost (0242): a debate's story whose writers all failed on our side is kept as late, its material sealed, instead of being
// stored FAILED; a later try writes it from the same words under a subject of its own, every call an earlier try was answered read back
// from the record (nothing paid twice), asking only the members the first write could ask, under the first write's lease. An item that
// can no longer be tried stores the ordinary FAILED state; one whose account is paused waits; a try the gates have no room for waits
// without counting; the same failure twice at the same step ends the tries; a failure that cannot be recorded never lets a FAILED row be
// stored. A report's closing is kept late the same way. The database's clock (spacing, the day, the email, the stored state as the
// truth) is tested on real rows in tests/integration/late-work-0242.test.ts; here its spacing is pinned equal to a dig step's.
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { TypedDomainError } from "@debateai/kernel";
import type { LateStoryDue, LateWorkEndReason, LateWorkKind, LateWorkTry, Pool } from "@debateai/db";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type ProviderCallRequest, type ProviderGateway
} from "@debateai/providers";
import type { StoryPolicy } from "@debateai/register";
import {
  STORYTELLER_CONTRACT_ID, StoryWriter, loadStoryPack, resolveStoryPackDir, type StoryRecordInput, type StoryWriteInput
} from "@debateai/story";
import { DIG_RESULT_RETRY } from "../../apps/runner/src/dig-retry.js";
import { closeInvestigation, closingRandomBytes, investigationReportIdOf, sweepInvestigationClosings } from "../../apps/runner/src/investigation-close.js";
import {
  LATE_WORK_RETRY, holdFirstStoryFailure, lateReportStepOf, lateSiteShareOf, lateStoryHold, lateStoryMaterialFrom, lateStoryMaterialOf, lateStoryStepOf,
  lateStoryWriteInput, lateWorkMoneyStop, lateWorkRepeatEnds, lateWorkRetriable, retryLateStory, sweepLateStories, type LateReportPorts,
  type LateStoryPorts, type LateStorySettings
} from "../../apps/runner/src/late-work.js";
import { createReplayBook, recordedCalls, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { closingOf, contractOf, fittingAnswer, fittingStory, memoryReports, satisfiedCheck, settingsOver, team } from "../support/investigation-close-world.js";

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

function writerHarness(stored: "INSERTED" | "ALREADY_PRESENT" = "INSERTED") {
  const inserted: StoryRecordInput[] = [];
  const writer = new StoryWriter({ pool: {} as Pool, pack: PACK, hosted: false, resolveProvider: () => null, log: () => undefined,
    repository: { insert: async (record) => { inserted.push(record); return stored; } }, readEnrichment: async () => new Map() });
  return { writer, inserted };
}

type Failure = Readonly<{ item: string; code: string; step: string; final: boolean; repeatEnds: boolean }>;
type TakeOutcome = LateWorkTry["outcome"];

/** A take time as the database writes it (microseconds): it goes back to the mark unchanged. */
const TAKEN_AT = "2026-12-09T10:00:00.123456+00:00";

/** The late row's ports in memory: what was opened, each failure, wait and end, and the material sealed as JSON. */
function memoryLate() {
  const opened: unknown[] = [];
  const failures: Failure[] = [];
  const ends: Array<readonly [string, string, LateWorkEndReason]> = [];
  const waits: string[] = [];
  let retired = 0;
  let take: TakeOutcome = "TAKEN";
  let openAnswer: "OPENED" | "ALREADY" | "CLOSED" | "NOT_LIVE" = "OPENED";
  let failureThrows = false;
  let sealedEnvelope: unknown = null;
  const owed: Array<{ kind: LateWorkKind; item_id: string; run_id: string; base_subject: string; last_taken_at: string }> = [];
  const marked: Array<readonly [string, string, string]> = [];
  const ports: LateStoryPorts = {
    repository: {
      open: async (input) => { opened.push(input); return openAnswer; },
      readStoriesDue: async () => [],
      takeTry: async () => ({ outcome: take, round: 1, tries: 1, lastFailureCode: "STORY_CHECK_UNAVAILABLE", lastFailureStep: "round:1",
        lastTakenAt: TAKEN_AT }),
      wait: async (_kind, item) => { waits.push(item); return "WAITING" as const; },
      recordFailure: async (_kind, item, failure) => {
        if (failureThrows) throw Object.assign(new Error("connection lost"), { code: "08006" });
        failures.push({ item, ...failure });
        return failure.final || failure.repeatEnds && failures.filter((earlier) => earlier.code === failure.code && earlier.step === failure.step).length > 1
          ? "GIVEN_UP" as const : "RETRYING" as const;
      },
      end: async (_kind, item, outcome, reason) => { ends.push([item, outcome, reason]); return "RECORDED" as const; },
      retire: async () => { retired += 1; return 0; },
      readSiteOwed: async () => owed,
      markSiteSettled: async (kind, item, upTo) => { marked.push([kind, item, upTo]); return "RECORDED" as const; }
    },
    seal: async (_run, _answer, material) => { sealedEnvelope = JSON.parse(JSON.stringify(material)); return { envelope: sealedEnvelope, attestation: Buffer.alloc(32) }; },
    open: async (_run, _answer, envelope) => envelope
  };
  return { ports, opened, failures, ends, waits, owed, marked, retired: () => retired, sealed: () => sealedEnvelope,
    setTake: (value: TakeOutcome) => { take = value; }, setOpen: (value: typeof openAnswer) => { openAnswer = value; },
    setFailureThrows: (value: boolean) => { failureThrows = value; } };
}

const byContract = (request: ProviderCallRequest): string =>
  readPromptFrame(request.packet).contractId === STORYTELLER_CONTRACT_ID ? story() : CHECKER_SATISFIED;

/** The first write's own resolver: the run's claim-eligible members, here the policy's two refs. */
const firstResolver = (members: ReadonlyMap<string, ProviderGateway>) =>
  (ref: string) => members.has(ref) ? { provider: members.get(ref)!, providerRef: ref } : null;

function settingsOf(late: ReturnType<typeof memoryLate>, writer: StoryWriter, members: LateStorySettings["members"],
  extra: Partial<LateStorySettings> = {}): LateStorySettings {
  return { ...late.ports, writer, fenceOf: closingRandomBytes, members, stepLease: () => (use) => use(), trySubjectsOf: async () => [WORK],
    replayBookOf: async () => createReplayBook({ calls: [], earlierNodes: [] }), ...extra };
}

/** A late story's due row, its material sealed by the first write of `input`. */
function dueOf(input: StoryWriteInput = { ...SNAPSHOT, resolveProvider: firstResolver(new Map([["provider:storyteller", vendor(byContract).provider],
  ["provider:checker", vendor(byContract).provider]])) }): LateStoryDue {
  return { item_id: ANSWER, run_id: RUN, answer_version: 1, round: 1, tries: 1, content: JSON.parse(JSON.stringify(lateStoryMaterialOf(input, null))) };
}

describe("late, not lost: which failures are tried again, and which end the tries when they repeat", () => {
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

  it("the same refused drafts twice end the tries; an unreachable AI, a timeout, no role to ask and an unread input keep being tried", () => {
    for (const code of ["STORY_WRITE_REJECTED", "STORY_CHECK_UNAVAILABLE", "STORY_UNEXPECTED_ERROR", "INVESTIGATION_REPORT_WRITE_REJECTED",
      "INVESTIGATION_REPORT_CHECK_UNAVAILABLE"]) {
      expect(lateWorkRepeatEnds(code), code).toBe(true);
    }
    for (const code of ["STORY_TRANSPORT_DEATH", "STORY_ROLE_UNAVAILABLE", "INVESTIGATION_REPORT_INPUT_UNREAD", "INVESTIGATION_REPORT_TRANSPORT_DEATH",
      "STORY_ENVELOPE_EXHAUSTED"]) {
      expect(lateWorkRepeatEnds(code), code).toBe(false);
    }
    // A step is where the try stopped: the same rounds are the same step.
    expect([lateStoryStepOf({ rounds: 2 }), lateReportStepOf({ answerRounds: 2, storyRounds: 0, ladderStep: 1 })])
      .toEqual(["round:2", "answer:2.story:0.ladder:1"]);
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
    expect([material!.backupRefs, material!.fenceSeed, material!.allowedRefs]).toEqual([["ref-b"], seed.toString("hex"), ["ref-a", "ref-b"]]);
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

  it("a one-company debate's story keeps who takes its check over, by ref; material kept before it, and any other story's, has none", () => {
    const member = (providerRef: string, maker: string) => ({ provider: vendor(byContract).provider, providerRef, maker });
    const [writer, own, other] = [member("ref-a", "A"), member("ref-a-2", "A"), member("ref-b", "B")];
    const input: StoryWriteInput = { ...SNAPSHOT, roleMakers: { storyteller: writer, checker: other }, backupSameCompany: true, checkerBackupCandidates: [own] };
    const kept = JSON.parse(JSON.stringify(lateStoryMaterialOf(input, null))) as Record<string, unknown>;
    expect(kept.checkerBackupRefs).toEqual(["ref-a-2"]);
    expect(kept.allowedRefs).toEqual(expect.arrayContaining(["ref-a", "ref-a-2", "ref-b"]));
    const again = (value: unknown) => lateStoryWriteInput(lateStoryMaterialFrom(value)!, { members: [writer, own, other], subject: WORK, stepLease: (use) => use(),
      fenceOf: closingRandomBytes, wrap: (provider) => provider });
    expect(again(kept).checkerBackupCandidates?.map((candidate) => [candidate.providerRef, candidate.maker])).toEqual([["ref-a-2", "A"]]);
    const { checkerBackupRefs: _kept, ...before } = kept;
    expect("checkerBackupCandidates" in again(before)).toBe(false);
    expect(lateStoryMaterialFrom({ ...kept, checkerBackupRefs: [7] })).toBeNull();
    expect("checkerBackupRefs" in lateStoryMaterialOf({ ...SNAPSHOT }, null)).toBe(false);
    // Another company's AIs were asked for the first write only: a later try starts at the company's own, and waits for no other gate.
    const third = member("ref-c", "C");
    const own2 = member("ref-a", "A");
    const later = JSON.parse(JSON.stringify(lateStoryMaterialOf({ ...input, checkerBackupCandidates: [third, own, own2],
      firstWriteOnlyRefs: ["ref-b", "ref-c"] }, null))) as Record<string, unknown>;
    expect(later.roleRefs).toEqual({ storyteller: "ref-a", checker: "ref-a-2" });
    expect(later.checkerBackupRefs).toEqual(["ref-a"]);
    expect(later.allowedRefs).toEqual(["ref-a", "ref-a-2"]);
    expect(JSON.stringify(later)).not.toMatch(/ref-b|ref-c/u);
    const ownFirst = lateStoryMaterialOf({ ...input, roleMakers: { storyteller: writer, checker: own }, checkerBackupCandidates: [own2], firstWriteOnlyRefs: [] }, null);
    expect([ownFirst.roleRefs!.checker, ownFirst.checkerBackupRefs]).toEqual(["ref-a-2", ["ref-a"]]);
  });

  it("asks only the members the first write could ask: the policy's roles as the run's own resolver answered them, never another configured AI", () => {
    // The first write's run had the storyteller and the checker; a member that sat out (ref-sat-out) was never claim-eligible.
    const eligible = new Map([["provider:storyteller", vendor(byContract).provider], ["provider:checker", vendor(byContract).provider]]);
    const material = lateStoryMaterialFrom(JSON.parse(JSON.stringify(lateStoryMaterialOf({ ...SNAPSHOT, resolveProvider: firstResolver(eligible) }, null))))!;
    expect(material.resolvedRoles).toEqual([["provider:storyteller", "provider:storyteller"], ["provider:checker", "provider:checker"]]);
    expect(material.allowedRefs).toEqual(["provider:checker", "provider:storyteller"]);
    const all = ["provider:storyteller", "provider:checker", "ref-sat-out"].map((providerRef) => ({ provider: vendor(byContract).provider, providerRef, maker: providerRef }));
    const again = lateStoryWriteInput(material, { members: all, subject: WORK, stepLease: (use) => use(), fenceOf: closingRandomBytes, wrap: (provider) => provider });
    expect([again.resolveProvider!("provider:storyteller")?.providerRef, again.resolveProvider!("ref-sat-out"), again.resolveProvider!("provider:other")])
      .toEqual(["provider:storyteller", null, null]);
    // A first write whose resolver answered nothing for a role keeps it unanswered: the try never falls outside the run's members.
    const none = lateStoryMaterialFrom(JSON.parse(JSON.stringify(lateStoryMaterialOf({ ...SNAPSHOT, resolveProvider: () => null }, null))))!;
    expect([none.allowedRefs, lateStoryWriteInput(none, { members: all, subject: WORK, stepLease: (use) => use(), fenceOf: closingRandomBytes,
      wrap: (provider) => provider }).resolveProvider!("provider:storyteller")]).toEqual([[], null]);
  });

  it("fails all AIs, is kept late with nothing stored, and the next try writes it under the first write's lease: the answered call replayed, nothing paid twice", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    // The first write: the storyteller answers, every check fails at the vendor.
    const tellerOne = vendor(byContract);
    const checkerOne = vendor(() => down());
    const first = await writer.writeWithOutcome({ ...SNAPSHOT,
      resolveProvider: firstResolver(new Map([["provider:storyteller", tellerOne.provider], ["provider:checker", checkerOne.provider]])) },
    { holdFailure: holdFirstStoryFailure(late.ports, { ...SNAPSHOT, resolveProvider: firstResolver(new Map([["provider:storyteller", tellerOne.provider],
      ["provider:checker", checkerOne.provider]])) }, null) });
    expect(first).toEqual({ outcome: "FAILED", failureCode: "STORY_TRANSPORT_DEATH", stored: "HELD" });
    expect(inserted).toEqual([]);
    expect(late.opened).toEqual([expect.objectContaining({ kind: "STORY", itemId: ANSWER, runId: RUN, answerVersion: 1, failureCode: "STORY_TRANSPORT_DEATH",
      step: "round:1", investigationId: null, reportVersion: null })]);
    expect(tellerOne.answered).toHaveLength(1);

    // The next try, in a new process: new members, whose every call would be a call paid again.
    const tellerTwo = vendor(byContract);
    const checkerTwo = vendor(byContract);
    const subjectsRead: unknown[] = [];
    const leased: string[] = [];
    const settings = settingsOf(late, writer, [{ provider: tellerTwo.provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: checkerTwo.provider, providerRef: "provider:checker", maker: "maker-b" }], {
      stepLease: (runId) => { leased.push(runId); return (use) => use(); },
      trySubjectsOf: async (runId, base) => { expect([runId, base]).toEqual([RUN, WORK]); return [WORK]; },
      replayBookOf: async (runId, subjects) => { subjectsRead.push([runId, subjects]);
        return createReplayBook({ calls: recordedCalls(recordedOf(tellerOne.answered)), earlierNodes: [] }); } });
    const outcome = await retryLateStory(settings, { item_id: ANSWER, run_id: RUN, answer_version: 1, round: 1, tries: 1, content: late.sealed() });
    expect(outcome).toBe("FINISHED");
    expect(new Set(leased)).toEqual(new Set([RUN]));
    expect(subjectsRead).toEqual([[RUN, [WORK]]]);
    expect(tellerTwo.calls).toEqual([]);
    expect(checkerTwo.calls.map((call) => [call.callSiteKey, call.subjectItemId])).toEqual([["STORY:CHECKER:1", `${WORK}:try-2`]]);
    expect(inserted).toEqual([expect.objectContaining({ outcome: "READY", answerId: ANSWER, answerVersion: 1, rounds: 1 })]);
    expect(late.ends).toEqual([[ANSWER, "FINISHED", "WRITTEN"]]);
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

  it("a first write whose item was late and is over (CLOSED), or whose debate is gone (NOT_LIVE), is stored FAILED as before, never held", async () => {
    for (const answer of ["CLOSED", "NOT_LIVE"] as const) {
      const late = memoryLate();
      late.setOpen(answer);
      const { writer, inserted } = writerHarness();
      const teller = vendor(() => down());
      const input = { ...SNAPSHOT, resolveProvider: (ref: string) => ({ provider: teller.provider, providerRef: ref }) };
      expect((await writer.writeWithOutcome(input, { holdFailure: holdFirstStoryFailure(late.ports, input, null) })).stored, answer).toBe("INSERTED");
      expect(inserted.map((record) => record.failureCode), answer).toEqual(["STORY_TRANSPORT_DEATH"]);
    }
  });

  it("a try that fails again on our side records the failure and its step; a money stop ends the tries at once, with no loop", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    const settingsWith = (checker: (request: ProviderCallRequest) => string | Error) => settingsOf(late, writer,
      [{ provider: vendor(byContract).provider, providerRef: "provider:storyteller", maker: "maker-a" },
        { provider: vendor(checker).provider, providerRef: "provider:checker", maker: "maker-b" }]);
    expect(await retryLateStory(settingsWith(() => down()), dueOf())).toBe("RETRYING");
    // The story's own money ceiling (or a wall) is the envelope speaking: never tried around.
    expect(await retryLateStory(settingsWith(() => new TypedDomainError("STORY_COST_ENVELOPE_REACHED", "test")), dueOf())).toBe("GIVEN_UP");
    expect(late.failures.map(({ code, final, repeatEnds }) => [code, final, repeatEnds]))
      .toEqual([["STORY_TRANSPORT_DEATH", false, false], ["STORY_ENVELOPE_EXHAUSTED", true, false]]);
    expect(late.failures.every((failure) => /^round:\d+$/u.test(failure.step))).toBe(true);
    expect(inserted).toEqual([]);
  });

  it("the same refused drafts twice at the same step end the tries at once; an unreachable AI is tried again", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    // Every storyteller's draft is refused for the same reason (not the story's shape), every try.
    const refused = (request: ProviderCallRequest) => readPromptFrame(request.packet).contractId === STORYTELLER_CONTRACT_ID ? "not a story" : CHECKER_SATISFIED;
    const settings = settingsOf(late, writer, [{ provider: vendor(refused).provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: vendor(refused).provider, providerRef: "provider:checker", maker: "maker-b" }]);
    expect(await retryLateStory(settings, dueOf())).toBe("RETRYING");
    expect(await retryLateStory(settings, dueOf())).toBe("GIVEN_UP");
    expect(late.failures.map(({ code, repeatEnds }) => [code, repeatEnds])).toEqual([["STORY_WRITE_REJECTED", true], ["STORY_WRITE_REJECTED", true]]);
    expect(late.failures[0]!.step).toBe(late.failures[1]!.step);
    // A dead transport keeps being tried for the day, however often it repeats.
    const transport = memoryLate();
    const downSettings = settingsOf(transport, writer, [{ provider: vendor(() => down()).provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: vendor(() => down()).provider, providerRef: "provider:checker", maker: "maker-b" }]);
    for (let at = 0; at < 3; at += 1) expect(await retryLateStory(downSettings, dueOf())).toBe("RETRYING");
    expect(inserted).toEqual([]);
  });

  it("a failure that cannot be recorded leaves the item as it was: nothing stored, so no later paid write can be refused for a FAILED row", async () => {
    const late = memoryLate();
    late.setFailureThrows(true);
    const { writer, inserted } = writerHarness();
    const settings = settingsOf(late, writer, [{ provider: vendor(() => down()).provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: vendor(() => down()).provider, providerRef: "provider:checker", maker: "maker-b" }]);
    expect(await retryLateStory(settings, dueOf())).toBe("UNRECORDED");
    expect([inserted, late.ends]).toEqual([[], []]);
  });

  it("a write whose story row is already there asks the database to end it; the stored row decides (a FAILED one reads as ended there)", async () => {
    const late = memoryLate();
    const { writer } = writerHarness("ALREADY_PRESENT");
    const settings = settingsOf(late, writer, [{ provider: vendor(byContract).provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: vendor(byContract).provider, providerRef: "provider:checker", maker: "maker-b" }]);
    expect(await retryLateStory(settings, dueOf())).toBe("FINISHED");
    expect(late.ends).toEqual([[ANSWER, "FINISHED", "WRITTEN"]]);
  });

  it("an item that can no longer be tried stores the ordinary FAILED story, then ends: in other hands, given up 30 days ago, its material unreadable", async () => {
    for (const [take, reason] of [["END_FAILED", "FAILED_STORED"], ["EXPIRED", "EXPIRED"]] as const) {
      const late = memoryLate();
      late.setTake(take);
      const { writer, inserted } = writerHarness();
      const teller = vendor(byContract);
      expect(await retryLateStory(settingsOf(late, writer, [{ provider: teller.provider, providerRef: "provider:storyteller", maker: "maker-a" }]), dueOf()), take)
        .toBe("ENDED");
      expect(inserted.map((record) => [record.outcome, record.failureCode, record.answerId, record.languageTag]), take)
        .toEqual([["FAILED", "STORY_CHECK_UNAVAILABLE", ANSWER, "en"]]);
      expect([late.ends, teller.calls.length], take).toEqual([[[ANSWER, "ENDED", reason]], 0]);
    }
    // Its material cannot be read (erased meanwhile, or not one this release sealed): the FAILED row from the ids alone.
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    expect(await retryLateStory({ ...settingsOf(late, writer, []), open: async () => null }, dueOf())).toBe("ENDED");
    expect(inserted.map((record) => [record.outcome, record.answerId, record.verdictBasis, record.languageTag])).toEqual([["FAILED", ANSWER, null, null]]);
    expect(late.ends).toEqual([[ANSWER, "ENDED", "UNREADABLE"]]);
  });

  it("an item paused (its account not active or closing), settled, not due, given up or ended is not tried, and nothing is stored", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    let asked = 0;
    const settings = settingsOf(late, writer, [{ provider: vendor(() => { asked += 1; return story(); }).provider, providerRef: "provider:storyteller", maker: "maker-a" }]);
    for (const take of ["PAUSED", "SETTLED", "NOT_DUE", "GIVEN_UP", "ENDED", "FINISHED"] as const) {
      late.setTake(take);
      expect(await retryLateStory(settings, dueOf()), take).toBe(take);
    }
    expect([asked, inserted.length, late.ends.length, late.failures.length]).toEqual([0, 0, 0, 0]);
  });

  it("a try the gates have no room for waits: nothing asked, nothing counted; the room is asked for the first write's members only", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    const asked: Array<readonly string[]> = [];
    let calls = 0;
    const settings = settingsOf(late, writer, [{ provider: vendor(() => { calls += 1; return story(); }).provider, providerRef: "provider:storyteller", maker: "maker-a" }],
      { roomFor: async (refs) => { asked.push(refs); return false; } });
    expect(await retryLateStory(settings, dueOf())).toBe("WAITING");
    expect([asked, late.waits, calls, late.failures.length, inserted.length]).toEqual([[["provider:checker", "provider:storyteller"]], [ANSWER], 0, 0, 0]);
  });

  it("each pass of the sweep runs the retention first, and a failing retention never stops the tries", async () => {
    const late = memoryLate();
    const { writer } = writerHarness();
    await sweepLateStories(settingsOf(late, writer, []));
    expect(late.retired()).toBe(1);
    const failing = { ...settingsOf(late, writer, []), repository: { ...late.ports.repository, retire: async () => { throw new Error("down"); },
      readStoriesDue: async () => [dueOf()] } };
    late.setTake("NOT_DUE");
    expect(await sweepLateStories(failing)).toEqual(["NOT_DUE"]);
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
  type LateRow = { state: "RETRYING" | "GIVEN_UP" | "FINISHED" | "ENDED"; code: string; step: string };
  function lateReports() {
    const rows = new Map<string, LateRow>();
    const calls: string[] = [];
    let take: TakeOutcome | null = null;
    let room = true;
    const ports: LateReportPorts = {
      repository: {
        open: async (input) => { calls.push(`open:${input.step}`); rows.set(input.itemId, { state: "RETRYING", code: input.failureCode, step: input.step }); return "OPENED" as const; },
        takeTry: async (_kind: LateWorkKind, item: string) => {
          const row = rows.get(item);
          const none = { round: null, tries: null, lastFailureCode: null, lastFailureStep: null, lastTakenAt: null };
          if (take !== null) return { outcome: take, round: 1, tries: 1, lastFailureCode: row?.code ?? "INVESTIGATION_REPORT_CHECK_UNAVAILABLE",
            lastFailureStep: row?.step ?? null, lastTakenAt: TAKEN_AT };
          if (row === undefined) return { outcome: "NONE" as const, ...none };
          if (row.state !== "RETRYING") return { outcome: row.state, round: 1, tries: 1, lastFailureCode: row.code, lastFailureStep: row.step, lastTakenAt: TAKEN_AT };
          return { outcome: "TAKEN" as const, round: 1, tries: 1, lastFailureCode: row.code, lastFailureStep: row.step, lastTakenAt: TAKEN_AT };
        },
        wait: async () => { calls.push("wait"); return "WAITING" as const; },
        recordFailure: async (_kind: LateWorkKind, item: string, failure) => {
          calls.push(`failure:${String(failure.final)}:${String(failure.repeatEnds)}`);
          const row = rows.get(item)!;
          const repeated = failure.repeatEnds && failure.code === row.code && failure.step === row.step;
          Object.assign(row, { code: failure.code, step: failure.step });
          if (failure.final || repeated) row.state = "GIVEN_UP";
          return row.state === "GIVEN_UP" ? "GIVEN_UP" as const : "RETRYING" as const;
        },
        markSiteSettled: async (_kind: LateWorkKind, _item: string, upTo: string) => { calls.push(`marked:${upTo}`); return "RECORDED" as const; },
        end: async (_kind: LateWorkKind, item: string, outcome: "FINISHED" | "ENDED", reason: LateWorkEndReason) => {
          calls.push(`end:${outcome}:${reason}`);
          const row = rows.get(item);
          if (row !== undefined) row.state = outcome;
          return "RECORDED" as const;
        }
      },
      trySubjectsOf: async (_run: string, base: string) => rows.has(investigationReportIdOf(closingOf().investigationId, 1)) ? [base] : [],
      roomFor: async () => room
    };
    return { rows, calls, ports, setTake: (value: TakeOutcome | null) => { take = value; }, setRoom: (value: boolean) => { room = value; } };
  }
  const reportId = investigationReportIdOf(closingOf().investigationId, 1);

  it("an answer that fails on our side is kept late, nothing stored; the next due try is written under a subject of its own and the item ends", async () => {
    const store = memoryReports();
    const late = lateReports();
    let failing = true;
    const vendors = team({ glm: () => { if (failing) throw down(); return JSON.stringify({ satisfied: true, problem: null, part: null }); } });
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports };
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect(store.records).toEqual([]);
    expect(late.rows.get(reportId)?.state).toBe("RETRYING");
    // Not due yet: nothing is asked.
    late.setTake("NOT_DUE");
    const asked = vendors.haiku.requests.length + vendors.glm.requests.length;
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect(vendors.haiku.requests.length + vendors.glm.requests.length).toBe(asked);
    // Due, and the checker answers again: written, under `<subject>:try-2`, and the late item ends.
    late.setTake(null);
    failing = false;
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records.map((record) => record.outcome)).toEqual(["READY"]);
    expect(vendors.glm.requests.at(-1)!.subjectItemId).toBe(`investigation-report:${reportId}:try-2`);
    expect(late.rows.get(reportId)?.state).toBe("FINISHED");
    expect(late.calls).toEqual([expect.stringMatching(/^open:answer:\d+\.story:\d+\.ladder:\d+$/u), "end:FINISHED:WRITTEN"]);
    // Without a hand-over port nothing is marked; with one, the mark is up to this try's take time, never "now".
    const marking = lateReports();
    const handed: string[] = [];
    const withShare = { ...settingsOver({ store: memoryReports(), vendors: team({ glm: () => { throw down(); } }) }),
      lateWork: { ...marking.ports, settleSiteShare: async (_run: string, base: string) => { handed.push(base); return 0; } } };
    expect(await closeInvestigation(withShare, closingOf())).toBe("DELAYED");
    expect(await closeInvestigation(withShare, closingOf())).toBe("DELAYED");
    expect([handed, marking.calls.filter((call) => call.startsWith("marked:"))]).toEqual([[`investigation-report:${reportId}`], [`marked:${TAKEN_AT}`]]);
  });

  it("0260: an answer whose checker the 100K line keeps from being asked is written at once, marked, never kept late; one late for that before the release is written on its next try", async () => {
    const lineRefused: NonNullable<NonNullable<Parameters<typeof team>[0]>["glm"]> = (packet, call) => {
      if (contractOf(packet).startsWith("report.answer-check.")) throw new TypedDomainError("INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "A report call stays under 100,000 tokens");
      return satisfiedCheck(packet, call);
    };
    // A first closing: no late item is opened, the version is written READY_WITH_RESERVATION with its answer's mark and no checker.
    const store = memoryReports();
    const late = lateReports();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await closeInvestigation({ ...settingsOver({ store, vendors: team({ glm: lineRefused }) }), lateWork: late.ports }, closingOf())).toBe("RECORDED");
    expect(store.records[0]).toMatchObject({ outcome: "READY_WITH_RESERVATION", answerNotChecked: "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", checkerLineage: null,
      failureCode: null });
    expect(late.calls).toEqual([]);
    // A version the release before kept late for that same reason (it stored the line's refusal of the answer's check as its own unexpected
    // failure, and would have stored it FAILED when the next try met it again at the same step): its next due try (which, where the replay
    // book is wired, replays the paid answer free) meets the line again and is written with the mark; the item ends, never stored FAILED.
    const before = memoryReports();
    const held = lateReports();
    held.rows.set(reportId, { state: "RETRYING", code: "INVESTIGATION_REPORT_UNEXPECTED_ERROR", step: "answer:1.story:0.ladder:1" });
    expect(await closeInvestigation({ ...settingsOver({ store: before, vendors: team({ glm: lineRefused }) }), lateWork: held.ports }, closingOf())).toBe("RECORDED");
    vi.restoreAllMocks();
    expect(before.records.map((record) => [record.outcome, record.answerNotChecked, record.failureCode])).toEqual([
      ["READY_WITH_RESERVATION", "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", null]]);
    expect(held.calls).toEqual(["end:FINISHED:WRITTEN"]);
    expect(held.rows.get(reportId)?.state).toBe("FINISHED");
  });

  it("0260: a report kept late after its paid answer, whose next try meets the line on the answer's check: the answer replayed, no writer call made again, served marked", async () => {
    // The first try, as the release before ended one whose answer's check the line refused: the answer is written and paid, its check
    // fails on our side (INVESTIGATION_REPORT_UNEXPECTED_ERROR), and the version is kept late with nothing stored.
    const store = memoryReports();
    const late = lateReports();
    const answers: string[] = [];
    let line = false;
    const vendors = team({
      haiku: (packet) => {
        const content = contractOf(packet).startsWith("report.story") ? fittingStory(packet) : fittingAnswer();
        answers.push(content);
        return content;
      },
      glm: (packet, call) => {
        if (!contractOf(packet).startsWith("report.answer-check.")) return satisfiedCheck(packet, call);
        if (line) throw new TypedDomainError("INVESTIGATION_REPORT_INPUT_OVER_LIMIT", "A report call stays under 100,000 tokens");
        throw new Error("our own handling failed");
      }
    });
    // The replay book the runner reads (investigation-close-sources.ts): every call an earlier try was answered, the writer's here.
    const replayBookOf = async () => createReplayBook({ earlierNodes: [],
      calls: recordedCalls(recordedOf(vendors.haiku.requests.map((request, at) => ({ request, content: answers[at]! })))) });
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports, replayBookOf };
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect(late.rows.get(reportId)).toMatchObject({ state: "RETRYING", code: "INVESTIGATION_REPORT_UNEXPECTED_ERROR" });
    expect(vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER:1"]);
    expect(store.records).toEqual([]);
    // The next due try, under the new release: the paid answer comes from the book (no writer call for it), the answer's check meets the
    // line and is never asked, the answer is served with its mark, and the story is written (a new call: it was never bought).
    line = true;
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    vi.restoreAllMocks();
    expect(vendors.haiku.requests.map((request) => request.callSiteKey)).toEqual(["INVESTIGATION_REPORT:ANSWER:1", "INVESTIGATION_REPORT:STORY:1"]);
    expect(vendors.haiku.requests.at(-1)!.subjectItemId).toBe(`investigation-report:${reportId}:try-2`);
    expect(store.records.map((record) => [record.outcome, record.answerNotChecked, record.checkerLineage, record.failureCode])).toEqual([
      ["READY_WITH_RESERVATION", "INVESTIGATION_REPORT_INPUT_OVER_LIMIT", null, null]]);
    expect(late.rows.get(reportId)?.state).toBe("FINISHED");
    expect(late.calls.filter((call) => call.startsWith("end:"))).toEqual(["end:FINISHED:WRITTEN"]);
  });

  it("once its day is over the version is stored FAILED as before (its person may write it again) without asking any AI, and stays with the team", async () => {
    const store = memoryReports();
    const late = lateReports();
    const vendors = team({ glm: () => { throw down(); } });
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports };
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    late.setTake("GIVEN_UP");
    const asked = vendors.haiku.requests.length + vendors.glm.requests.length;
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(vendors.haiku.requests.length + vendors.glm.requests.length).toBe(asked);
    expect(store.records.map((record) => [record.outcome, record.failureCode])).toEqual([["FAILED", late.rows.get(reportId)!.code]]);
    // Its row is left GIVEN_UP: the page words the stored FAILED version as with the team until it is written again or 30 days pass.
    expect(late.calls.filter((call) => call.startsWith("end:"))).toEqual([]);
  });

  it("a late try whose program loses its claim in the middle is written all the same, as nobody else takes it for two hours; a first write stops there and stores nothing", async () => {
    const written = async (late: ReturnType<typeof lateReports>) => {
      const store = memoryReports();
      const vendors = team();
      // Lost once the answer's writer is asked.
      const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports,
        claim: <T>(_what: string, work: (mine: () => boolean) => Promise<T>) => work(() => vendors.haiku.requests.length === 0) };
      return [await closeInvestigation(settings, closingOf()), store.records.map((record) => record.outcome), vendors.glm.requests.length > 0, late.rows.get(reportId)?.state];
    };
    expect(await written(lateReports())).toEqual(["NOT_RECORDED", [], false, undefined]);
    const late = lateReports();
    late.rows.set(reportId, { state: "RETRYING", code: "INVESTIGATION_REPORT_CHECK_UNAVAILABLE", step: "answer:0.story:0.ladder:0" });
    expect(await written(late)).toEqual(["RECORDED", ["READY"], true, "FINISHED"]);
  });

  it("a debate in other hands stores the ordinary FAILED version and ends the item; a paused account waits with nothing asked", async () => {
    const store = memoryReports();
    const late = lateReports();
    const vendors = team();
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports };
    late.setTake("PAUSED");
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect([store.records.length, vendors.haiku.requests.length + vendors.glm.requests.length]).toEqual([0, 0]);
    late.setTake("END_FAILED");
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(store.records.map((record) => [record.outcome, record.failureCode])).toEqual([["FAILED", "INVESTIGATION_REPORT_CHECK_UNAVAILABLE"]]);
    expect([late.calls, vendors.haiku.requests.length + vendors.glm.requests.length]).toEqual([["end:ENDED:FAILED_STORED"], 0]);
  });

  it("an item already over never leaves its closing neither late nor stored: the closing goes on as a first write and a failure is stored", async () => {
    for (const take of ["ENDED", "FINISHED", "SETTLED"] as const) {
      const store = memoryReports();
      const late = lateReports();
      // The late row says over, and its CLOSED answer means the failure is stored as before.
      const ports: LateReportPorts = { ...late.ports, repository: { ...late.ports.repository, open: async () => "CLOSED" as const } };
      late.setTake(take);
      const vendors = team({ glm: () => { throw down(); } });
      expect(await closeInvestigation({ ...settingsOver({ store, vendors }), lateWork: ports }, closingOf()), take).toBe("RECORDED");
      expect(store.records.map((record) => record.outcome), take).toEqual(["FAILED"]);
    }
  });

  it("the same failure twice at the same step stops the tries early and stores the FAILED version; a try the gates have no room for waits", async () => {
    const store = memoryReports();
    const late = lateReports();
    // Every check refuses the answer the same way.
    const vendors = team({ glm: () => "not a check" });
    const settings = { ...settingsOver({ store, vendors }), lateWork: late.ports };
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect(late.rows.get(reportId)?.state).toBe("RETRYING");
    late.setRoom(false);
    const asked = vendors.haiku.requests.length + vendors.glm.requests.length;
    expect(await closeInvestigation(settings, closingOf())).toBe("DELAYED");
    expect([late.calls.at(-1), vendors.haiku.requests.length + vendors.glm.requests.length]).toEqual(["wait", asked]);
    late.setRoom(true);
    expect(await closeInvestigation(settings, closingOf())).toBe("RECORDED");
    expect(late.calls).toContain("failure:false:true");
    expect(store.records.map((record) => record.outcome)).toEqual(["FAILED"]);
    expect(late.rows.get(reportId)?.state).toBe("GIVEN_UP");
  });

  it("the sweep tries the late closings from their own list, after the ordinary ones, never in their places", async () => {
    const store = memoryReports();
    const late = lateReports();
    const vendors = team();
    const listed: string[] = [];
    const base = settingsOver({ store, vendors });
    const settings = { ...base, reports: { ...base.reports, readUnreported: async () => { listed.push("ordinary"); return [closingOf(2)]; } },
      lateWork: { ...late.ports, readDue: async () => { listed.push("late"); return [closingOf(1)]; } } };
    const swept = await sweepInvestigationClosings(settings, 20);
    expect([listed, swept.listed]).toEqual([["ordinary", "late"], 2]);
  });

  it("without the late-work ports a failed version is stored at once, as before", async () => {
    const store = memoryReports();
    const vendors = team({ glm: () => { throw down(); } });
    expect(await closeInvestigation(settingsOver({ store, vendors }), closingOf())).toBe("RECORDED");
    expect(store.records.map((record) => record.outcome)).toEqual(["FAILED"]);
  });
});

describe("late, not lost: who pays for the tries (the person, capped at one write)", () => {
  const BASE = "work-1";
  const call = (subject: string, callSiteKey: string, chargeMicros: number, attemptId = `${subject}/${callSiteKey}/${String(chargeMicros)}`) =>
    ({ subject, callSiteKey, attemptId, chargeMicros });
  const split = (attempts: ReturnType<typeof call>[]) => {
    const site = new Set(lateSiteShareOf(BASE, attempts).map((attempt) => attempt.attemptId));
    const sum = (list: ReturnType<typeof call>[]) => list.reduce((total, attempt) => total + attempt.chargeMicros, 0);
    return { person: sum(attempts.filter((attempt) => !site.has(attempt.attemptId))), site: sum(attempts.filter((attempt) => site.has(attempt.attemptId))),
      siteSubjects: [...new Set(attempts.filter((attempt) => site.has(attempt.attemptId)).map((attempt) => attempt.subject))] };
  };

  it("a draft refused twice and accepted on the third try: the person pays one draft and one check per round they would have had; the rest is the site's", () => {
    const attempts = [
      // The first write: two rounds, every draft refused by its check.
      call(BASE, "STORY:STORYTELLER:1", 100), call(BASE, "STORY:CHECKER:1", 20), call(BASE, "STORY:STORYTELLER:2", 100), call(BASE, "STORY:CHECKER:2", 20),
      // The second try: the same two rounds, refused again.
      call(`${BASE}:try-2`, "STORY:STORYTELLER:1", 100), call(`${BASE}:try-2`, "STORY:CHECKER:1", 20),
      call(`${BASE}:try-2`, "STORY:STORYTELLER:2", 100), call(`${BASE}:try-2`, "STORY:CHECKER:2", 20),
      // The third try: accepted at its first round.
      call(`${BASE}:try-3`, "STORY:STORYTELLER:1", 100), call(`${BASE}:try-3`, "STORY:CHECKER:1", 20)];
    expect(split(attempts)).toEqual({ person: 240, site: 360, siteSubjects: [`${BASE}:try-2`, `${BASE}:try-3`] });
  });

  it("a story that never succeeds charges the person no more than one complete write, however many tries and rounds; a team press's repeats are the site's", () => {
    const sites = ["STORY:STORYTELLER:1", "STORY:CHECKER:1", "STORY:STORYTELLER:2", "STORY:CHECKER:2"];
    const write = (subject: string) => sites.map((site, at) => call(subject, site, 10 * (at + 1)));
    const oneWrite = write(BASE).reduce((total, attempt) => total + attempt.chargeMicros, 0);
    // A first day of 16 tries, then a press and a second day continuing the numbering.
    const tries = Array.from({ length: 31 }, (_, at) => write(`${BASE}:try-${String(at + 2)}`)).flat();
    const { person, site } = split([...write(BASE), ...tries]);
    expect(person).toBe(oneWrite);
    expect(site).toBe(31 * oneWrite);
  });

  it("a try hands the site its share only once its calls are made, marked up to its own take time; nothing is marked at its start, and a failed hand-over stays owed", async () => {
    const late = memoryLate();
    const { writer, inserted } = writerHarness();
    const order: string[] = [];
    const teller = vendor((request) => { order.push("call"); return byContract(request); });
    let failing = false;
    const settings = settingsOf(late, writer, [{ provider: teller.provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: vendor(byContract).provider, providerRef: "provider:checker", maker: "maker-b" }],
    { settleSiteShare: async (runId, base) => { order.push(`settle:${runId}:${base}`); if (failing) throw new Error("down"); return 0; } });
    expect(await retryLateStory(settings, dueOf())).toBe("FINISHED");
    // One hand-over, after the try's calls, marked up to the take time read before it (never the time it ended).
    expect(order.filter((step) => step !== "call")).toEqual([`settle:${RUN}:${WORK}`]);
    expect(order.indexOf(`settle:${RUN}:${WORK}`)).toBeGreaterThan(order.lastIndexOf("call"));
    expect(late.marked).toEqual([["STORY", ANSWER, TAKEN_AT]]);
    expect(inserted.map((record) => record.outcome)).toEqual(["READY"]);
    // A hand-over that fails never fails the try, and nothing is marked: the sweep makes it once no try runs.
    const again = memoryLate();
    failing = true;
    expect(await retryLateStory({ ...settingsOf(again, writerHarness().writer, settings.members), settleSiteShare: settings.settleSiteShare! }, dueOf()))
      .toBe("FINISHED");
    expect(again.marked).toEqual([]);
  });

  it("the sweep hands over what is owed and marks each item up to the take time it read, so a try taken meanwhile stays owed", async () => {
    const late = memoryLate();
    const { writer } = writerHarness();
    late.owed.push({ kind: "STORY", item_id: ANSWER, run_id: RUN, base_subject: WORK, last_taken_at: TAKEN_AT },
      { kind: "REPORT", item_id: "report-1", run_id: RUN, base_subject: "investigation-report:report-1", last_taken_at: "2026-12-09T09:00:00.000001+00:00" });
    const settled: unknown[] = [];
    await sweepLateStories({ ...settingsOf(late, writer, []), settleSiteShare: async (runId, base) => { settled.push([runId, base]); return 0; } });
    expect(settled).toEqual([[RUN, WORK], [RUN, "investigation-report:report-1"]]);
    expect(late.marked).toEqual([["STORY", ANSWER, TAKEN_AT], ["REPORT", "report-1", "2026-12-09T09:00:00.000001+00:00"]]);
  });

  it("a taken try that does not run, or throws before anything is recorded, ends its running hold at once; one that ran keeps its record", async () => {
    // It could not be mapped to its settings version: it waits, nothing asked, nothing counted.
    const unmapped = memoryLate();
    let asked = 0;
    const members = [{ provider: vendor(() => { asked += 1; return story(); }).provider, providerRef: "provider:storyteller", maker: "maker-a" }];
    expect(await retryLateStory({ ...settingsOf(unmapped, writerHarness().writer, members), mapRun: async () => { throw new Error("down"); } }, dueOf()))
      .toBe("UNMAPPED");
    expect([unmapped.waits, unmapped.failures.length, asked]).toEqual([[ANSWER], 0, 0]);
    // Its earlier tries could not be read: it waits.
    const unread = memoryLate();
    expect(await retryLateStory({ ...settingsOf(unread, writerHarness().writer, members), trySubjectsOf: async () => { throw new Error("down"); } }, dueOf()))
      .toBe("NOT_LATE");
    expect([unread.waits, asked]).toEqual([[ANSWER], 0]);
    // The write itself threw before recording anything: it waits.
    const threw = memoryLate();
    const throwing = { writeWithOutcome: async () => { throw new Error("boom"); }, storeFailure: async () => { throw new Error("unused"); } };
    expect(await retryLateStory({ ...settingsOf(threw, writerHarness().writer, members), writer: throwing }, dueOf())).toBe("NOT_LATE");
    expect(threw.waits).toEqual([ANSWER]);
    // A try not taken (not due) waits for nothing; a try that ran and recorded its failure keeps that record's spacing.
    const notDue = memoryLate();
    notDue.setTake("NOT_DUE");
    expect(await retryLateStory(settingsOf(notDue, writerHarness().writer, members), dueOf())).toBe("NOT_DUE");
    const ran = memoryLate();
    const checkerDown = [{ provider: vendor(byContract).provider, providerRef: "provider:storyteller", maker: "maker-a" },
      { provider: vendor(() => down()).provider, providerRef: "provider:checker", maker: "maker-b" }];
    expect(await retryLateStory(settingsOf(ran, writerHarness().writer, checkerDown), dueOf())).toBe("RETRYING");
    expect([notDue.waits, ran.waits, ran.failures.length]).toEqual([[], [], 1]);
  });

  it("a step a later try reaches first is the person's once; a repair inside the first write's own call stays theirs, as today", () => {
    const attempts = [
      call(BASE, "STORY:STORYTELLER:1", 100, "a1"), call(BASE, "STORY:STORYTELLER:1", 100, "a1-repair"), call(BASE, "STORY:CHECKER:1", 20, "a2"),
      call(`${BASE}:try-2`, "STORY:STORYTELLER:1", 100, "a3"), call(`${BASE}:try-2`, "STORY:CHECKER:1", 20, "a4"),
      // Round 2 was never reached by the first write: its first call is the person's, its repeat the site's.
      call(`${BASE}:try-2`, "STORY:STORYTELLER:2", 50, "a5"), call(`${BASE}:try-3`, "STORY:STORYTELLER:2", 50, "a6")];
    expect(lateSiteShareOf(BASE, attempts).map((attempt) => attempt.attemptId)).toEqual(["a3", "a4", "a6"]);
    // Another item's calls (a different subject) are never counted here.
    expect(lateSiteShareOf(BASE, [call("work-2", "STORY:STORYTELLER:1", 100), call("work-2:try-2", "STORY:STORYTELLER:1", 100)])).toEqual([]);
  });
});
