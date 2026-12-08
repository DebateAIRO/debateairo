// A classic debate's answer (a debate that does not argue paths) when its planned writer or checker gives nothing usable: the
// same AI is asked again inside its own call first; then an AI of another company from the run's own line-up, each in turn;
// with none left the round ends with nothing to serve (SYNTHESIS_NO_ARTIFACT), which the serve chain serves as the debate's
// components (round 1) or as the last complete round. Money, the run's attempt ceiling, the month wall, a stopped lane or
// run, a lost claim and the time limit are never a reason for a backup. A resumed copy whose planned call finds its allowance
// spent by the lost copy reaches the same backup. Data made up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RUN_LEVEL_SPEND_STOP_CODES, TypedDomainError } from "@debateai/kernel";
import { ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import {
  STORY_BACKUP_UNAVAILABLE, STORY_BACKUP_USED, STORY_CHECKER_BACKUP_UNAVAILABLE, STORY_CHECKER_BACKUP_USED, type StoryBackupCandidate
} from "@debateai/story";
import {
  ANSWER_REPLY_REFUSAL_CODES, answerBackupSignalOf, askAnswerBackups, backupAnswerRequest, nextAnswerBackupSignalOf, plannedAfterAnswerBackups,
  type AnswerBackups
} from "../../apps/runner/src/answer-backups.js";
import { callServeRoleWithBackups, fallbackContentRefusal, type ServeRoleMaker } from "../../apps/runner/src/index.js";
import { seatFailureCause } from "../../apps/runner/src/run-seats.js";

const MONEY = "RUN_COST_ENVELOPE_MONEY_REACHED";
const COPY_STOPS = ["RUNNER_CLAIM_LOST", "RUNNER_TIME_LIMIT_REACHED", "RUNNER_RETIRING", "RUN_MONTH_PAUSED", "CALL_LANE_STOPPED",
  "RUN_HANDOVER_IMPOSSIBLE"] as const;

type Behaviour = "ANSWERS" | Error;
type Asked = { readonly providerRef: string; readonly request: ProviderCallRequest };

/** One member of the run: its gateway answers, or throws what it is given. */
function member(providerRef: string, maker: string, behaviour: Behaviour, asked: Asked[]): StoryBackupCandidate {
  const provider: ProviderGateway = {
    call: async (request) => {
      asked.push({ providerRef, request });
      if (behaviour instanceof Error) throw behaviour;
      return { rawArtifactRef: `artifact:${providerRef}`, content: "{}" } as unknown as ProviderCallResult;
    }
  };
  return Object.freeze({ provider, providerRef, maker });
}

const REQUEST: ProviderCallRequest = Object.freeze({
  runId: "run:backups", subjectItemId: "work:backups", callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1", role: "SYNTHESIZER" as const,
  lane: "served" as const, bound: Object.freeze({ maxAttempts: 2, tokenCeiling: 2_048, deadlineMs: 180_000 }), contractHash: "c".repeat(64),
  providerRef: "ref:writer", packet: Object.freeze({ messages: Object.freeze([]) })
}) as unknown as ProviderCallRequest;

const refused = (code = "COMPOSITION_CONTRACT_ERROR") => new TypedDomainError(code, "test-layer: refused after every repair");
const transport = (lastOutcome: "FAILED" | "TIMED_OUT" = "FAILED", cause: unknown = new Error("socket hang up")) =>
  new ProviderCallFailedError(cause, 2, lastOutcome, "ledger:dead");

/**
 * The run: the planned writer (company A), a second model of company A, the planned checker (company B), and two more companies
 * D and E, in panel order. Each backup's behaviour is given; the planned ones are never called by `askAnswerBackups`.
 */
function world(behaviours: Readonly<Partial<Record<"twinA" | "d" | "e", Behaviour>>> = {}) {
  const asked: Asked[] = [];
  const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
  const members = [
    member("ref:writer", "Company A", "ANSWERS", asked),
    member("ref:twin-a", "Company A", behaviours.twinA ?? "ANSWERS", asked),
    member("ref:checker", "Company B", "ANSWERS", asked),
    member("ref:d", "Company D", behaviours.d ?? "ANSWERS", asked),
    member("ref:e", "Company E", behaviours.e ?? "ANSWERS", asked)
  ];
  const sittingOut = new Set<string>();
  const backups = (otherRoleRef: string): AnswerBackups => Object.freeze({
    candidates: () => members.filter((candidate) => !sittingOut.has(candidate.providerRef)),
    makers: members.map((entry) => Object.freeze({ providerRef: entry.providerRef, maker: entry.maker })),
    sitsOut: (providerRef: string) => sittingOut.has(providerRef),
    deadTransport: (failure: ProviderCallFailedError) => seatFailureCause(failure) !== null,
    otherRoleRef, round: 1,
    log: (event: string, detail: Record<string, unknown>) => { logged.push({ event, detail }); }
  });
  return { asked, logged, members, sittingOut, backups };
}

const callThrough = (backup: Readonly<{ provider: ProviderGateway; providerRef: string }>) =>
  backup.provider.call(backupAnswerRequest(REQUEST, backup.providerRef));

describe("which failure of the planned writer or checker asks a backup", () => {
  it.each(ANSWER_REPLY_REFUSAL_CODES)("%s, a reply refused after every repair: UNUSABLE", (code) => {
    expect(answerBackupSignalOf(refused(code))).toBe("UNUSABLE");
  });

  it("an allowance an earlier copy of the run spent at the call site: SPENT_EARLIER, so a resumed copy reaches the same backup", () => {
    expect(answerBackupSignalOf(new TypedDomainError("CALL_BUDGET_EXHAUSTED", "work:backups"))).toBe("SPENT_EARLIER");
  });

  it.each([...RUN_LEVEL_SPEND_STOP_CODES, ...COPY_STOPS, "SYNTHESIS_TRANSPORT_DEATH", "SYNTHESIS_ROLE_PROVIDER_UNRESOLVED"])(
    "never %s: it travels as before", (code) => {
      expect(answerBackupSignalOf(new TypedDomainError(code, "test-layer"))).toBeNull();
    });

  it("never an untyped error, nor an object that only looks like a refusal", () => {
    expect(answerBackupSignalOf(new Error("boom"))).toBeNull();
    expect(answerBackupSignalOf({ code: "COMPOSITION_CONTRACT_ERROR" })).toBeNull();
  });
});

describe("which failure of a backup asks the next backup", () => {
  /** What the backup rule reads beside the failure: the gateway's own failure, the sit-out book, and the seat rule the runner hands over. */
  const facts = (raw: unknown, sitsOut: boolean) => ({ raw, sitsOut, deadTransport: (failure: ProviderCallFailedError) => seatFailureCause(failure) !== null });

  it("the planned call's signals", () => {
    expect(nextAnswerBackupSignalOf(refused("EVALUATOR_VERDICT_INCOHERENT"), facts(null, false))).toBe("UNUSABLE");
    expect(nextAnswerBackupSignalOf(new TypedDomainError("CALL_BUDGET_EXHAUSTED", "w"), facts(null, false))).toBe("SPENT_EARLIER");
  });

  it("a dead transport after the gateway's own retries, read off the gateway's own failure: UNREACHABLE, or TOO_SLOW for a timeout", () => {
    const typed = new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead");
    expect(nextAnswerBackupSignalOf(typed, facts(transport("FAILED"), false))).toBe("UNREACHABLE");
    expect(nextAnswerBackupSignalOf(typed, facts(transport("TIMED_OUT"), false))).toBe("TOO_SLOW");
  });

  it("never a stop carried inside a dead transport, an oversized packet, or a dead transport read only off its typed code", () => {
    const typed = new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead");
    expect(nextAnswerBackupSignalOf(typed, facts(transport("FAILED", new TypedDomainError(MONEY, "money")), false))).toBeNull();
    expect(nextAnswerBackupSignalOf(typed, facts(transport("FAILED", new TypedDomainError("PROVIDER_PACKET_TOO_LARGE", "big")), false))).toBeNull();
    expect(nextAnswerBackupSignalOf(typed, facts(null, false))).toBeNull();
  });

  it("a backup that sits out the rest of the run now, unless what it met was a stop", () => {
    expect(nextAnswerBackupSignalOf(new Error("refused unbilled"), facts(null, true))).toBe("UNREACHABLE");
    for (const code of [...RUN_LEVEL_SPEND_STOP_CODES, ...COPY_STOPS]) {
      expect(nextAnswerBackupSignalOf(new TypedDomainError(code, "stop"), facts(null, true)), code).toBeNull();
    }
  });
});

describe("the backup writer", () => {
  it("is the first member in panel order of neither the writer's nor the checker's company, asked with the same request, its attempts its own", async () => {
    const { asked, logged, backups } = world();
    const refusal = refused();
    const backed = await askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal, signal: "UNUSABLE", call: callThrough });
    expect(backed.servedBy.providerRef).toBe("ref:d");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d"]);
    const { providerRef, attemptScope, ...rest } = asked[0]!.request;
    const { providerRef: _planned, ...planned } = REQUEST;
    expect([providerRef, attemptScope]).toEqual(["ref:d", "actor"]);
    expect(rest).toEqual(planned);
    expect(logged).toEqual([{ event: STORY_BACKUP_USED, detail: { step: "ANSWER_WRITER", round: 1, callSiteKey: REQUEST.callSiteKey,
      signal: "UNUSABLE", firstModel: "ref:writer", backupModel: "ref:d" } }]);
  });

  it("each company in turn: a backup refused for its reply hands the call to the next, never to a company that failed here", async () => {
    const { asked, logged, backups } = world({ d: refused() });
    const backed = await askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal: refused(), signal: "UNUSABLE", call: callThrough });
    expect(backed.servedBy.providerRef).toBe("ref:e");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d", "ref:e"]);
    expect(logged.map((entry) => [entry.event, entry.detail.backupModel, entry.detail.failedModels])).toEqual([
      [STORY_BACKUP_USED, "ref:d", undefined], [STORY_BACKUP_USED, "ref:e", ["ref:d"]]]);
  });

  it("nobody left: SYNTHESIS_NO_ARTIFACT, whose cause is the planned writer's refusal, told as the story's backups tell it", async () => {
    const { asked, logged, backups } = world({ d: refused(), e: refused("SYNTHESIS_NO_ARTIFACT") });
    const refusal = refused();
    const ending = await askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal, signal: "UNUSABLE", call: callThrough }).then(() => null, (error: unknown) => error);
    expect(ending).toBeInstanceOf(TypedDomainError);
    expect((ending as TypedDomainError).code).toBe("SYNTHESIS_NO_ARTIFACT");
    expect((ending as TypedDomainError).cause).toBe(refusal);
    // Codes and call sites only: never a model's words.
    expect((ending as TypedDomainError).message).toBe(
      `No SYNTHESIZER of another company could answer at ${REQUEST.callSiteKey}: COMPOSITION_CONTRACT_ERROR`);
    // The second model of the writer's own company is never asked.
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d", "ref:e"]);
    expect(logged.at(-1)).toEqual({ event: STORY_BACKUP_UNAVAILABLE, detail: { step: "ANSWER_WRITER", round: 1,
      callSiteKey: REQUEST.callSiteKey, signal: "UNUSABLE", firstModel: "ref:writer", failedModels: ["ref:d", "ref:e"], reason: "NO_CANDIDATE" } });
  });

  it.each([MONEY, "RUN_COST_ENVELOPE_EXHAUSTED", "DAILY_COST_ENVELOPE_REACHED", "PERSON_ALLOWANCE_REACHED", ...COPY_STOPS])(
    "a backup stopped by %s: the stop travels as itself, and no further backup is asked", async (code) => {
      const stop = new TypedDomainError(code, "test-layer: stop");
      const { asked, backups } = world({ d: stop });
      await expect(askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
        plannedRef: "ref:writer", refusal: refused(), signal: "UNUSABLE", call: callThrough })).rejects.toBe(stop);
      expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d"]);
    });

  it("a backup whose transport died after its retries: the next company is asked", async () => {
    const { asked, logged, backups } = world({ d: transport("TIMED_OUT") });
    // The adapter types a dead transport as SYNTHESIS_TRANSPORT_DEATH; the gateway's own failure is what is read.
    const backed = await askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal: refused(), signal: "UNUSABLE",
      call: async (backup) => {
        try {
          return await callThrough(backup);
        } catch (error) {
          throw error instanceof ProviderCallFailedError ? new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead") : error;
        }
      } });
    expect(backed.servedBy.providerRef).toBe("ref:e");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d", "ref:e"]);
    expect(logged[1]!.detail).toMatchObject({ signal: "TOO_SLOW", backupModel: "ref:e", failedModels: ["ref:d"] });
  });

  it("reads the run's members again at each pick: a member that sits out by then is passed over", async () => {
    const { asked, sittingOut, backups } = world();
    sittingOut.add("ref:d");
    const backed = await askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal: refused(), signal: "SPENT_EARLIER", call: callThrough });
    expect(backed.servedBy.providerRef).toBe("ref:e");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:e"]);
  });
});

describe("the backup checker", () => {
  it("is never of the draft writer's company nor the checker's, and never a company that already failed here", async () => {
    // The draft was written by company A; the planned checker (company B) failed; D fails too; E checks.
    const { asked, logged, backups } = world({ d: refused("EVALUATOR_CONTRACT_ERROR") });
    const backed = await askAnswerBackups({ ...backups("ref:writer"), role: "EVALUATOR", callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1",
      plannedRef: "ref:checker", refusal: refused("EVALUATOR_OBJECTION_MISSING"), signal: "UNUSABLE", call: callThrough });
    expect(backed.servedBy.providerRef).toBe("ref:e");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d", "ref:e"]);
    expect(logged.map((entry) => entry.event)).toEqual([STORY_CHECKER_BACKUP_USED, STORY_CHECKER_BACKUP_USED]);
    expect(logged[0]!.detail).toMatchObject({ step: "ANSWER_CHECKER", firstModel: "ref:checker", backupModel: "ref:d" });
  });

  it("none left: SYNTHESIS_NO_ARTIFACT, the ending the code already has for an answer nobody could check", async () => {
    const { asked, logged, backups } = world({ d: refused("EVALUATOR_CONTRACT_ERROR"), e: refused("EVALUATOR_VERDICT_INCOHERENT") });
    await expect(askAnswerBackups({ ...backups("ref:writer"), role: "EVALUATOR", callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1",
      plannedRef: "ref:checker", refusal: refused("EVALUATOR_CONTRACT_ERROR"), signal: "UNUSABLE", call: callThrough }))
      .rejects.toMatchObject({ code: "SYNTHESIS_NO_ARTIFACT" });
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d", "ref:e"]);
    expect(logged.at(-1)?.event).toBe(STORY_CHECKER_BACKUP_UNAVAILABLE);
  });
});

describe("callServeRoleWithBackups: the money fallback first, then the backups for the planned maker's own refusal", () => {
  /** The adapters' call: the gateway, its failures as they come. */
  const call = (target: ServeRoleMaker, request: ProviderCallRequest) => target.provider.call(request);

  it("the planned writer answers: nothing else is asked", async () => {
    const { asked, members, backups } = world();
    const outcome = await callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned: members[0]!,
      claimEligible: members, prices: new Map(), preferNot: null, request: REQUEST, call });
    expect([outcome.servedBy.providerRef, outcome.movedFor]).toEqual(["ref:writer", null]);
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:writer"]);
  });

  it("the planned writer's reply refused after every repair: a writer of another company answers, as a BACKUP", async () => {
    const asked: Asked[] = [];
    const { logged, members, backups } = world();
    const planned = member("ref:writer", "Company A", refused(), asked);
    const outcome = await callServeRoleWithBackups({ role: "SYNTHESIZER", backups: { ...backups("ref:checker"),
      candidates: () => [planned, ...members.slice(1)] }, planned, claimEligible: [planned, ...members.slice(1)], prices: new Map(),
    preferNot: null, request: REQUEST, call });
    expect([outcome.servedBy.providerRef, outcome.movedFor, outcome.fallback]).toEqual(["ref:d", "BACKUP", false]);
    expect(logged.map((entry) => [entry.event, entry.detail.signal])).toEqual([[STORY_BACKUP_USED, "UNUSABLE"]]);
  });

  it("the planned writer's allowance spent by an earlier copy: the backup is asked (SPENT_EARLIER)", async () => {
    const asked: Asked[] = [];
    const { logged, members, backups } = world();
    const planned = member("ref:writer", "Company A", new TypedDomainError("CALL_BUDGET_EXHAUSTED", "work:backups"), asked);
    const outcome = await callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      claimEligible: [planned, ...members.slice(1)], prices: new Map(), preferNot: null, request: REQUEST, call });
    expect([outcome.servedBy.providerRef, outcome.movedFor]).toEqual(["ref:d", "BACKUP"]);
    expect(logged[0]!.detail).toMatchObject({ signal: "SPENT_EARLIER", firstModel: "ref:writer" });
  });

  it("the planned writer's dead transport travels as before: no backup", async () => {
    const asked: Asked[] = [];
    const { logged, members, backups } = world();
    const death = new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead");
    const planned = member("ref:writer", "Company A", death, asked);
    await expect(callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      claimEligible: [planned, ...members.slice(1)], prices: new Map(), preferNot: null, request: REQUEST, call })).rejects.toBe(death);
    expect(logged).toEqual([]);
  });

  it("money: the planned writer refused for money goes to the cheaper makers; a cheaper maker's refused reply ends as it did, with no backup", async () => {
    const asked: Asked[] = [];
    const { logged, backups } = world();
    const planned = member("ref:writer", "Company A", new TypedDomainError(MONEY, "does not fit"), asked);
    const cheaper = member("ref:d", "Company D", refused(), asked);
    const failure = await callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      claimEligible: [planned, cheaper, member("ref:e", "Company E", "ANSWERS", asked)], prices: new Map(), preferNot: null, request: REQUEST,
      call, onFallbackFailure: fallbackContentRefusal }).then(() => null, (error: unknown) => error);
    expect((failure as TypedDomainError).code).toBe("SYNTHESIS_NO_ARTIFACT");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:writer", "ref:d"]);
    expect(logged).toEqual([]);
  });

  it("money refused by every maker: the planned money stop travels, never a reason for a backup", async () => {
    const asked: Asked[] = [];
    const { logged, backups } = world();
    const money = new TypedDomainError(MONEY, "does not fit");
    const planned = member("ref:writer", "Company A", money, asked);
    await expect(callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      claimEligible: [planned, member("ref:d", "Company D", new TypedDomainError(MONEY, "no"), asked)], prices: new Map(), preferNot: null,
      request: REQUEST, call })).rejects.toBe(money);
    expect(logged).toEqual([]);
  });

  it("the planned checker's verdict refused: a checker of another company than the writer's answers", async () => {
    const asked: Asked[] = [];
    const { logged, members, backups } = world();
    const planned = member("ref:checker", "Company B", refused("EVALUATOR_VERDICT_INCOHERENT"), asked);
    const outcome = await callServeRoleWithBackups({ role: "EVALUATOR", backups: backups("ref:writer"), planned,
      claimEligible: [members[0]!, planned, ...members.slice(3)], prices: new Map(), preferNot: "ref:writer",
      request: { ...REQUEST, callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", role: "EVALUATOR" }, call });
    expect([outcome.servedBy.providerRef, outcome.movedFor]).toEqual(["ref:d", "BACKUP"]);
    expect(logged.map((entry) => entry.event)).toEqual([STORY_CHECKER_BACKUP_USED]);
  });
});

describe("the owner's row for a round a backup wrote or checked", () => {
  it("names the backup as the role's planned AI, so it is never read as a money fallback; a role no backup took keeps its planned AI", () => {
    const planned = { writerRef: "ref:writer", checkerRef: "ref:checker" };
    expect(plannedAfterAnswerBackups(planned, { writerRef: "ref:d", checkerRef: undefined })).toEqual({ writerRef: "ref:d", checkerRef: "ref:checker" });
    expect(plannedAfterAnswerBackups(planned, { writerRef: undefined, checkerRef: "ref:e" })).toEqual({ writerRef: "ref:writer", checkerRef: "ref:e" });
    expect(plannedAfterAnswerBackups(planned, { writerRef: undefined, checkerRef: undefined })).toEqual(planned);
  });
});

describe("wired into the shipped runner", () => {
  const runner = readFileSync(join(process.cwd(), "apps/runner/src/index.ts"), "utf8");

  it("both answer calls go through the backups, the writer's excluding the round's checker's company, the checker's the draft writer's", () => {
    expect(runner.split("callServeRoleWithBackups({").length - 1).toBe(2);
    expect(runner).toContain("role: \"SYNTHESIZER\",\n          backups: answerBackupsOf(plannedCheckerRef(request.round), request.round),");
    expect(runner).toContain("role: \"EVALUATOR\",");
    expect(runner).toContain("backups: answerBackupsOf(draftWriterByRound.get(request.round)");
  });

  it("an answer site an earlier copy spent no longer ends the work item at claim: it is decided when it is reached", () => {
    expect(runner).toContain("if (!isJudgeSite) continue;");
    expect(runner).not.toContain("synthesisSitesByContract");
  });

  it("the owner's row names a backup as its role's planned AI", () => {
    expect(runner).toContain("planned: plannedAfterAnswerBackups(");
  });
});
