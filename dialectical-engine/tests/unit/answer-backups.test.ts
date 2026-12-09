// A classic debate's answer (a debate that does not argue paths) when its planned writer or checker gives nothing usable or cannot
// be reached: the same AI is asked again inside its own call first; then at most two AIs of other companies from the run's own
// line-up, each in turn; with none left the round ends with nothing to serve, which the serve chain serves as the debate's
// components (round 1) or as the last complete round. Money, the run's attempt ceiling, the month wall, a stopped lane or run,
// an erased run, a lost claim and the time limit are never a reason for a backup, bare or carried inside a dead transport. A
// resumed copy whose planned call finds its allowance spent by the lost copy goes to the backups. Data made up.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Pool } from "pg";
import { ServeDisclosureRepository } from "@debateai/db";
import { RUN_LEVEL_SPEND_STOP_CODES, TypedDomainError } from "@debateai/kernel";
import { ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import {
  STORY_BACKUP_UNAVAILABLE, STORY_BACKUP_USED, STORY_CHECKER_BACKUP_UNAVAILABLE, STORY_CHECKER_BACKUP_USED, type StoryBackupCandidate
} from "@debateai/story";
import {
  ANSWER_BACKUPS_PER_SITE, ANSWER_CHECKER_IS_WRITER_COMPANY, ANSWER_CHECKER_SAME_COMPANY, ANSWER_REPLY_REFUSAL_CODES, answerBackupSignalOf,
  answerBackupWouldAsk, answerRoleStandIn, askAnswerBackups, backupAnswerRequest, plannedAfterAnswerBackups, type AnswerBackups
} from "../../apps/runner/src/answer-backups.js";
import {
  buildServeDisclosureRecord, callServeRoleWithBackups, callSynthesisRole, fallbackContentRefusal, type ServeRoleMaker
} from "../../apps/runner/src/index.js";
import { seatFailureCause } from "../../apps/runner/src/run-seats.js";
import { STRUCTURE_REPAIR_OFF_FOR_RUN, runStructureRepairChoice } from "../../apps/runner/src/structure-repair-choice.js";
import { askedFirstThenCheapest } from "../../apps/runner/src/cheapest-first.js";
import { passageRecordedPacket } from "../../apps/runner/src/passage-record.js";
import { createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { seatBaseCallSiteKey } from "@debateai/serve";

const MONEY = "RUN_COST_ENVELOPE_MONEY_REACHED";
/** Every stop that ends this copy, the run's spending or the run itself. */
const COPY_STOPS = ["RUNNER_CLAIM_LOST", "RUNNER_TIME_LIMIT_REACHED", "RUNNER_RETIRING", "RUN_MONTH_PAUSED", "CALL_LANE_STOPPED",
  "RUN_HANDOVER_IMPOSSIBLE", "PRIVATE_CONTENT_ERASED"] as const;
const STOPS = [...RUN_LEVEL_SPEND_STOP_CODES, ...COPY_STOPS] as const;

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
/** A dead transport as the answer's adapters type it (`callSynthesisRole`), the gateway's own failure as its cause. */
const typedDeath = (raw: unknown) => {
  const death = new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead");
  death.cause = raw;
  return death;
};
/** The rule the runner hands over: a seat's runner-up rule (`seatFailureCause`). */
const deadTransport = (failure: unknown): boolean => seatFailureCause(failure) !== null;
const facts = (sitsOut = false, raw?: unknown) => ({ sitsOut, deadTransport, ...(raw === undefined ? {} : { raw }) });

/**
 * The run: the planned writer (company A), a second model of company A, the planned checker (company B), and more companies D, E
 * (and F with `wide`), in panel order. Each backup's behaviour is given; the planned ones are never called by `askAnswerBackups`.
 */
function world(behaviours: Readonly<Partial<Record<"twinA" | "d" | "e" | "f", Behaviour>>> = {}, wide = false) {
  const asked: Asked[] = [];
  const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
  const members = [
    member("ref:writer", "Company A", "ANSWERS", asked),
    member("ref:twin-a", "Company A", behaviours.twinA ?? "ANSWERS", asked),
    member("ref:checker", "Company B", "ANSWERS", asked),
    member("ref:d", "Company D", behaviours.d ?? "ANSWERS", asked),
    member("ref:e", "Company E", behaviours.e ?? "ANSWERS", asked),
    ...(wide ? [member("ref:f", "Company F", behaviours.f ?? "ANSWERS", asked)] : [])
  ];
  const sittingOut = new Set<string>();
  const backups = (otherRoleRef: string): AnswerBackups => Object.freeze({
    candidates: () => members.filter((candidate) => !sittingOut.has(candidate.providerRef)),
    makers: members.map((entry) => Object.freeze({ providerRef: entry.providerRef, maker: entry.maker })),
    sitsOut: (providerRef: string) => sittingOut.has(providerRef),
    deadTransport,
    otherRoleRef, round: 1,
    log: (event: string, detail: Record<string, unknown>) => { logged.push({ event, detail }); }
  });
  return { asked, logged, members, sittingOut, backups };
}

const callThrough = (backup: Readonly<{ provider: ProviderGateway; providerRef: string }>) =>
  backup.provider.call(backupAnswerRequest(REQUEST, backup.providerRef));

describe("which failure of a writer or a checker asks a backup", () => {
  it.each(ANSWER_REPLY_REFUSAL_CODES)("%s, a reply refused after every repair: UNUSABLE", (code) => {
    expect(answerBackupSignalOf(refused(code), facts())).toBe("UNUSABLE");
  });

  it("an allowance an earlier copy of the run spent at the call site: SPENT_EARLIER", () => {
    expect(answerBackupSignalOf(new TypedDomainError("CALL_BUDGET_EXHAUSTED", "work:backups"), facts())).toBe("SPENT_EARLIER");
  });

  it("a planned checker of the draft writer's company: WRITER_COMPANY", () => {
    expect(answerBackupSignalOf(new TypedDomainError(ANSWER_CHECKER_IS_WRITER_COMPANY, "seat"), facts())).toBe("WRITER_COMPANY");
  });

  it("an AI that could not be reached, read off the gateway's own failure: a dead transport, a timeout, a usage cap, the vendor's own refusal", () => {
    expect(answerBackupSignalOf(typedDeath(transport("FAILED")), facts())).toBe("UNREACHABLE");
    expect(answerBackupSignalOf(typedDeath(transport("TIMED_OUT")), facts())).toBe("TOO_SLOW");
    expect(answerBackupSignalOf(typedDeath(transport("FAILED", new TypedDomainError("PROVIDER_USAGE_CAP", "cap"))), facts())).toBe("UNREACHABLE");
    expect(answerBackupSignalOf(typedDeath(new TypedDomainError("PROVIDER_USAGE_CAP", "cap")), facts())).toBe("UNREACHABLE");
    expect(answerBackupSignalOf(typedDeath(transport("FAILED", new TypedDomainError("PROVIDER_CONTENT_REFUSED", "vendor"))), facts())).toBe("UNREACHABLE");
    // The raw failure a backup's watched gateway saw counts the same as a typed failure's cause.
    expect(answerBackupSignalOf(new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead"), facts(false, transport("FAILED")))).toBe("UNREACHABLE");
  });

  it("a backup that sits out the rest of the run now", () => {
    expect(answerBackupSignalOf(new Error("refused unbilled"), facts(true))).toBe("UNREACHABLE");
  });

  it.each(STOPS)("never %s: bare, inside a dead transport, or as the gateway's own failure, it travels as before", (code) => {
    const stop = new TypedDomainError(code, "test-layer: stop");
    expect(answerBackupSignalOf(stop, facts())).toBeNull();
    expect(answerBackupSignalOf(stop, facts(true))).toBeNull();
    expect(answerBackupSignalOf(typedDeath(transport("FAILED", stop)), facts())).toBeNull();
    expect(answerBackupSignalOf(typedDeath(stop), facts())).toBeNull();
    expect(answerBackupSignalOf(new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead"), facts(false, transport("FAILED", stop)))).toBeNull();
  });

  it("never an oversized packet, a dead transport with no gateway failure behind it, an untyped error, or a look-alike", () => {
    expect(answerBackupSignalOf(typedDeath(transport("FAILED", new TypedDomainError("PROVIDER_PACKET_TOO_LARGE", "big"))), facts())).toBeNull();
    expect(answerBackupSignalOf(new TypedDomainError("SYNTHESIS_TRANSPORT_DEATH", "dead"), facts())).toBeNull();
    expect(answerBackupSignalOf(new TypedDomainError("SYNTHESIS_ROLE_PROVIDER_UNRESOLVED", "gone"), facts())).toBeNull();
    expect(answerBackupSignalOf(new Error("boom"), facts())).toBeNull();
    expect(answerBackupSignalOf({ code: "COMPOSITION_CONTRACT_ERROR" }, facts())).toBeNull();
  });

  it("the answer's adapters keep the gateway's own failure on a dead transport, so it can be read", async () => {
    const raw = transport("TIMED_OUT");
    const typed = await callSynthesisRole(async () => { throw raw; }, { role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey },
      "COMPOSITION_CONTRACT_ERROR").then(() => null, (error: unknown) => error);
    expect(typed).toMatchObject({ code: "SYNTHESIS_TRANSPORT_DEATH" });
    expect((typed as Error).cause).toBe(raw);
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

  it("a resumed copy after an upload that sorts another backup first: the backup the lost copy got answered keeps its place, its answer is handed back, nothing is bought twice", async () => {
    // The lost copy: the planned writer refused; D, first under its release's rows, wrote. Its answer is in the run's record.
    const recorded: RecordedAttempt[] = [];
    const recording = (providerRef: string): ProviderGateway => ({ async call(request) {
      const at = recorded.length + 1;
      const content = JSON.stringify({ draft: providerRef });
      recorded.push(Object.freeze({ callSiteKey: request.callSiteKey, actorRef: request.providerRef, outcome: "OK", ledgerEntryRef: `ledger-${String(at)}`,
        rawArtifactRef: `raw-${String(at)}`, thinkingLevel: null, contractHash: request.contractHash,
        promptFingerprint: canonicalPromptFingerprint(passageRecordedPacket(request.runId, request.packet).messages),
        artifact: { rawText: JSON.stringify({ id: `reply-${String(at)}`, model: "test", choices: [{ message: { content }, finish_reason: "stop" }] }),
          provider: "openai-compatible-http", modelId: "test", maker: "test", modelVersion: null, thinkingTokens: null, attempt: 1 } }));
      return { rawArtifactRef: `raw-${String(at)}`, content } as unknown as ProviderCallResult;
    } });
    const makers = [["ref:writer", "Company A"], ["ref:checker", "Company B"], ["ref:d", "Company D"], ["ref:e", "Company E"]] as const;
    const lineUp = (gatewayOf: (providerRef: string) => ProviderGateway) =>
      makers.map(([providerRef, maker]) => Object.freeze({ provider: gatewayOf(providerRef), providerRef, maker }));
    const backupsOver = (candidates: readonly StoryBackupCandidate[]): AnswerBackups => Object.freeze({ candidates: () => candidates,
      makers: makers.map(([providerRef, maker]) => Object.freeze({ providerRef, maker })), deadTransport, otherRoleRef: "ref:checker", round: 1,
      log: () => undefined });
    const ask = (backups: AnswerBackups) => askAnswerBackups({ ...backups, role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal: refused(), signal: "UNUSABLE", call: callThrough });
    expect((await ask(backupsOver(lineUp(recording)))).servedBy.providerRef).toBe("ref:d");
    /** The resumed copy: every member's calls through the run's replay; the new release's rows put E before D. */
    const resumed = async (keepTheEarlierChoice: boolean) => {
      const sent: string[] = [];
      const book = createReplayBook({ calls: recordedCalls(recorded), earlierNodes: [] });
      const newOrder = lineUp((providerRef) => replayingGateway(book, { async call(request) {
        sent.push(`${request.callSiteKey} ${request.providerRef}`);
        return { rawArtifactRef: `fresh:${providerRef}`, content: "{}" } as unknown as ProviderCallResult;
      } })).sort((left, right) => (left.providerRef === "ref:e" ? -1 : right.providerRef === "ref:e" ? 1 : 0));
      const askedHere = book.answeredBy((key) => seatBaseCallSiteKey(key) === REQUEST.callSiteKey);
      const candidates = keepTheEarlierChoice ? askedFirstThenCheapest(newOrder, (entry) => entry.providerRef, () => undefined, askedHere) : newOrder;
      const { servedBy } = await ask(backupsOver(candidates));
      return { sent, servedBy: servedBy.providerRef };
    };
    expect(await resumed(true)).toEqual({ sent: [], servedBy: "ref:d" });
    // Ordered by the new rows alone, E's draft is bought beside the one the lost copy already paid for.
    expect(await resumed(false)).toEqual({ sent: [`${REQUEST.callSiteKey} ref:e`], servedBy: "ref:e" });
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

  it("never an AI the site's own seat call just saw fail, nor its company; the two backups are still two", async () => {
    // The seat asked its main (the planned writer) and then its runner-up D; both failed. D's company is not asked again.
    const { asked, backups } = world({ e: refused() }, true);
    const backed = await askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1",
      plannedRef: "ref:writer", refusal: refused(), signal: "UNUSABLE", seatFailedRefs: ["ref:writer", "ref:d"], call: callThrough });
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:e", "ref:f"]);
    expect(backed.servedBy.providerRef).toBe("ref:f");
  });

  it(`asks at most ${String(ANSWER_BACKUPS_PER_SITE)} backups: a third company is never asked, and the end says the limit was reached`, async () => {
    const { asked, logged, backups } = world({ d: refused(), e: refused() }, true);
    await expect(askAnswerBackups({ ...backups("ref:checker"), role: "SYNTHESIZER", callSiteKey: REQUEST.callSiteKey,
      plannedRef: "ref:writer", refusal: refused(), signal: "UNUSABLE", call: callThrough })).rejects.toMatchObject({ code: "SYNTHESIS_NO_ARTIFACT" });
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d", "ref:e"]);
    expect(logged.at(-1)).toMatchObject({ event: STORY_BACKUP_UNAVAILABLE, detail: { reason: "LIMIT_REACHED", failedModels: ["ref:d", "ref:e"] } });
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

  it("is never of the company of the writer the round asked first either, when the draft came from the checker's own company", async () => {
    // A cheaper maker of the checker's company (B) wrote the draft after the planned writer (company A) could not be paid: the
    // planned checker may not check it, and neither A nor B checks as a backup, so a backup is of neither role's company.
    const { asked, backups } = world();
    const backed = await askAnswerBackups({ ...backups("ref:checker"), alsoNotRefs: ["ref:writer"], role: "EVALUATOR",
      callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", plannedRef: "ref:checker",
      refusal: new TypedDomainError(ANSWER_CHECKER_IS_WRITER_COMPANY, "barred"), signal: "WRITER_COMPANY", call: callThrough });
    expect(backed.servedBy.providerRef).toBe("ref:d");
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:d"]);
    // Two companies only (A and B): nobody checks.
    const two = world();
    const narrow = Object.freeze({ ...two.backups("ref:checker"), alsoNotRefs: ["ref:writer"],
      candidates: () => two.members.filter((member) => ["ref:writer", "ref:twin-a", "ref:checker"].includes(member.providerRef)) });
    await expect(askAnswerBackups({ ...narrow, role: "EVALUATOR", callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", plannedRef: "ref:checker",
      refusal: new TypedDomainError(ANSWER_CHECKER_IS_WRITER_COMPANY, "barred"), signal: "WRITER_COMPANY", call: callThrough }))
      .rejects.toMatchObject({ code: "SYNTHESIS_NO_ARTIFACT" });
    expect(two.asked).toEqual([]);
  });

  it("whether any could be asked is the backups' own first pick: two companies, the draft from the checker's, none", () => {
    const two = world();
    const narrow = (alsoNotRefs: readonly string[]) => Object.freeze({ ...two.backups("ref:checker"), alsoNotRefs,
      candidates: () => two.members.filter((member) => ["ref:writer", "ref:twin-a", "ref:checker"].includes(member.providerRef)) });
    // The draft came from the checker's company (B) after the planned writer (company A) could not be paid: A is the writer the
    // round asked first, so nobody may check as a backup, and the checker's own company takes the last resort.
    expect(answerBackupWouldAsk("EVALUATOR", narrow(["ref:writer"]), "ref:checker")).toBe(false);
    // Without that, A would have been asked.
    expect(answerBackupWouldAsk("EVALUATOR", narrow([]), "ref:checker")).toBe(true);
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

  // Before, a planned writer whose transport died ended the round with no backup ("the planned writer's dead transport travels as
  // before: no backup"). It now gets the same two backups.
  it("the planned writer that could not be reached (its transport dead after its own retries): a writer of another company answers", async () => {
    const asked: Asked[] = [];
    const { logged, members, backups } = world();
    const planned = member("ref:writer", "Company A", typedDeath(transport("TIMED_OUT")), asked);
    const outcome = await callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      claimEligible: [planned, ...members.slice(1)], prices: new Map(), preferNot: null, request: REQUEST, call });
    expect([outcome.servedBy.providerRef, outcome.movedFor]).toEqual(["ref:d", "BACKUP"]);
    expect(logged[0]!.detail).toMatchObject({ signal: "TOO_SLOW", firstModel: "ref:writer", backupModel: "ref:d" });
  });

  it("an unreachable planned writer whose backups fail too keeps its own ending, a dead transport, and its disclosure", async () => {
    const asked: Asked[] = [];
    const { members, backups } = world({ d: refused(), e: typedDeath(transport()) });
    const death = typedDeath(transport());
    const planned = member("ref:writer", "Company A", death, asked);
    await expect(callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      claimEligible: [planned, ...members.slice(1)], prices: new Map(), preferNot: null, request: REQUEST, call })).rejects.toBe(death);
  });

  it.each(STOPS)("a planned writer stopped by %s, bare or inside a dead transport: the stop travels and nobody else is asked", async (code) => {
    for (const failure of [new TypedDomainError(code, "stop"), typedDeath(transport("FAILED", new TypedDomainError(code, "stop")))]) {
      const asked: Asked[] = [];
      const { logged, members, backups } = world();
      const planned = member("ref:writer", "Company A", failure, asked);
      // No cheaper maker for money either: the stop itself is what leaves.
      await expect(callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
        claimEligible: [planned], prices: new Map(), preferNot: null, request: REQUEST, call })).rejects.toBe(failure);
      expect(logged).toEqual([]);
      expect(members.length).toBeGreaterThan(2);
    }
  });

  it("a backup answers at the key the planned call used on this run (a seat's marker included), its attempts its own", async () => {
    const plannedAsked: Asked[] = [];
    const { asked, members, backups } = world();
    const planned = member("ref:writer", "Company A", refused(), plannedAsked);
    await callServeRoleWithBackups({ role: "SYNTHESIZER", backups: backups("ref:checker"), planned,
      backupCallSiteKey: () => `${REQUEST.callSiteKey}:seat:main`,
      claimEligible: [planned, ...members.slice(1)], prices: new Map(), preferNot: null, request: REQUEST, call });
    expect(plannedAsked.map((entry) => entry.request.callSiteKey)).toEqual([REQUEST.callSiteKey]);
    expect(asked.map((entry) => [entry.providerRef, entry.request.callSiteKey, entry.request.attemptScope]))
      .toEqual([["ref:d", `${REQUEST.callSiteKey}:seat:main`, "actor"]]);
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

  it("a planned checker of the draft writer's company is never sent: a checker of another company answers (WRITER_COMPANY)", async () => {
    const asked: Asked[] = [];
    const { logged, members, backups } = world();
    // The seat had no member that may check this draft: the adapter refuses before anything is sent.
    const planned = member("ref:checker", "Company B", new TypedDomainError(ANSWER_CHECKER_IS_WRITER_COMPANY, "seat"), asked);
    const outcome = await callServeRoleWithBackups({ role: "EVALUATOR", backups: backups("ref:writer"), planned,
      claimEligible: [members[0]!, planned, ...members.slice(3)], prices: new Map(), preferNot: "ref:writer",
      request: { ...REQUEST, callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", role: "EVALUATOR" }, call });
    expect([outcome.servedBy.providerRef, outcome.movedFor]).toEqual(["ref:d", "BACKUP"]);
    expect(logged[0]!.detail).toMatchObject({ signal: "WRITER_COMPANY", firstModel: "ref:checker", backupModel: "ref:d" });
  });

  it("a cheaper checker for money is never of the draft writer's company: with none other, the money stop travels and nobody checks", async () => {
    const asked: Asked[] = [];
    const { logged, backups } = world();
    const money = new TypedDomainError(MONEY, "does not fit");
    const planned = member("ref:checker", "Company B", money, asked);
    const writersTwin = member("ref:twin-a", "Company A", "ANSWERS", asked);
    await expect(callServeRoleWithBackups({ role: "EVALUATOR", backups: backups("ref:writer"), planned,
      claimEligible: [planned, writersTwin], prices: new Map(), preferNot: "ref:writer",
      barred: (maker) => maker.providerRef === "ref:twin-a",
      request: { ...REQUEST, callSiteKey: "POST_COMPOSE_R9:EVALUATOR:1", role: "EVALUATOR" }, call })).rejects.toBe(money);
    expect(asked.map((entry) => entry.providerRef)).toEqual(["ref:checker"]);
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

describe("the owner's row when the draft's own company checks with another model", () => {
  it("two models of one company are two refs: the row's flag stays one ref, so the row is written; the runner tells the company apart", async () => {
    // What the runner handed the row before: a reader of companies that called two models of one company "the same".
    const record = buildServeDisclosureRecord({
      answerId: "00000000-0000-4000-8000-00000000c001", answerVersion: 1, runId: "00000000-0000-4000-8000-00000000c002",
      planned: { writerRef: "ref:writer", checkerRef: "ref:writer-company-other-model" },
      served: { writerRef: "ref:writer", checkerRef: "ref:writer-company-other-model" },
      body: { bodyStop: null, pointsWithoutReview: null }, serveStop: null, digest: null, floor: null,
      makerOf: () => "One Company"
    } as unknown as Parameters<typeof buildServeDisclosureRecord>[0]);
    expect(record.checkerSameAsWriter).toBe(false);
    const pool = { query: async () => ({ rowCount: 1, rows: [] }) } as unknown as Pool;
    await expect(new ServeDisclosureRepository(pool).insert(record)).resolves.toBe("INSERTED");
    // The runner hands the row no company reader, and tells two models of one company on its own disclosure line.
    const runner = readFileSync(join(process.cwd(), "apps/runner/src/index.ts"), "utf8");
    expect(runner).not.toContain("makerOf: answerMakerOf");
    expect(runner).toContain("(settings.serveDisclosure?.log ?? logServeDisclosure)(ANSWER_CHECKER_SAME_COMPANY, { runId: run.runId, round: request.round,");
    expect(ANSWER_CHECKER_SAME_COMPANY).toBe("ANSWER_CHECKER_SAME_COMPANY");
  });
});

describe("a run admitted with no structure repair", () => {
  it("a backup's call is the planned request with another AI and the same run: the run's own choice refuses its repair copy too", async () => {
    const run = "3b1e9c20-7a4d-4f6e-9d2b-8c5a1e0f7b36";
    const copies: ProviderCallRequest[] = [];
    const asked: (string | null)[] = [];
    const route = runStructureRepairChoice({ providerRef: "ref:repair", bound: { tokenCeiling: 2_048, deadlineMs: 180_000 },
      gateway: { call: async (request) => { copies.push(request); return {} as ProviderCallResult; } } },
    async (runId) => { asked.push(runId); return runId === run; })!;
    const backup = backupAnswerRequest({ ...REQUEST, runId: run } as ProviderCallRequest, "ref:d", "COMPOSER:SYNTHESIZER:INITIAL:1:seat:main");
    expect(backup).toMatchObject({ runId: run, providerRef: "ref:d", callSiteKey: "COMPOSER:SYNTHESIZER:INITIAL:1:seat:main" });
    await expect(route.gateway.call(backup)).rejects.toMatchObject({ code: STRUCTURE_REPAIR_OFF_FOR_RUN });
    expect(asked).toEqual([run]);
    expect(copies).toEqual([]);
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

describe("an answer role whose AI, chosen at Start, fails its check when the debate is picked up", () => {
  /** A panel: the writer chosen at Start (company A), a second model of A, the checker chosen at Start (B), and D, E. */
  const makers = [
    { providerRef: "ref:writer", maker: "Company A" }, { providerRef: "ref:twin-a", maker: "Company A" },
    { providerRef: "ref:checker", maker: "Company B" }, { providerRef: "ref:d", maker: "Company D" }, { providerRef: "ref:e", maker: "Company E" }
  ] as const;
  const passed = (...refs: string[]) => makers.filter((member) => refs.includes(member.providerRef));
  const everyone = () => true;

  it("goes to the first member that passed of neither the failed company nor the other role's company", () => {
    expect(answerRoleStandIn({ candidates: passed("ref:twin-a", "ref:checker", "ref:d", "ref:e"), failedRefs: ["ref:writer"],
      otherRoleRef: "ref:checker", makers, covered: everyone })).toBe("ref:d");
    // The checker's role: never the company of the writer it will check.
    expect(answerRoleStandIn({ candidates: passed("ref:writer", "ref:twin-a", "ref:e"), failedRefs: ["ref:checker"],
      otherRoleRef: "ref:writer", makers, covered: everyone })).toBe("ref:e");
  });

  it("with no third company: another model of the failed company, still not the other role's company", () => {
    expect(answerRoleStandIn({ candidates: passed("ref:twin-a", "ref:checker"), failedRefs: ["ref:writer"],
      otherRoleRef: "ref:checker", makers, covered: everyone })).toBe("ref:twin-a");
  });

  it("a debate that started with two companies, one of them failed: the other role's company as the last resort", () => {
    // The writer's role goes to the checker itself; its check of its own draft is then told as the answer's last resort.
    expect(answerRoleStandIn({ candidates: passed("ref:checker"), failedRefs: ["ref:writer"],
      otherRoleRef: "ref:checker", makers, covered: everyone })).toBe("ref:checker");
  });

  it("only a member the estimate covers, asked only when it is next in line; nobody covered: null (the ordinary failure)", () => {
    const asked: string[] = [];
    const covered = (ref: string) => { asked.push(ref); return ref !== "ref:d"; };
    expect(answerRoleStandIn({ candidates: passed("ref:checker", "ref:d", "ref:e"), failedRefs: ["ref:writer"],
      otherRoleRef: "ref:checker", makers, covered })).toBe("ref:e");
    expect(asked).toEqual(["ref:d", "ref:e"]);
    expect(answerRoleStandIn({ candidates: passed("ref:checker", "ref:d"), failedRefs: ["ref:writer"],
      otherRoleRef: "ref:checker", makers, covered: () => false })).toBeNull();
    expect(answerRoleStandIn({ candidates: [], failedRefs: ["ref:writer"], otherRoleRef: "ref:checker", makers, covered: everyone })).toBeNull();
  });

  it("the order given decides between members of the same step", () => {
    expect(answerRoleStandIn({ candidates: passed("ref:e", "ref:d").reverse(), failedRefs: ["ref:writer"],
      otherRoleRef: "ref:checker", makers, covered: everyone })).toBe("ref:e");
  });
});

describe("wired into the shipped runner", () => {
  const runner = readFileSync(join(process.cwd(), "apps/runner/src/index.ts"), "utf8");

  it("a rotated debate's answer role chosen at Start goes to a stand-in at pickup, the writer's first, never refused while one is left", () => {
    expect(runner).toContain("const standInFor = (pinnedRef: string, sealedRef: string, otherRoleRef: string, answered: readonly string[]): string | null => {");
    expect(runner).toContain("return answerRoleStandIn({");
    expect(runner).toContain("covered: (roleRef) => settings.answerRoleFallbackCovered?.({ roleRef, panel: run.discoveredPanel }) ?? true");
    expect(runner).toContain("checkerRef: standInFor(rotationPin.answerChecker.providerRef, settings.synthesisRolePolicy.evaluatorRoleRef,\n"
      + "        rotationWriterStandIn ?? rotationPin.answerWriter.providerRef, checkerAnswered)");
  });

  it("both answer calls go through the backups, the writer's excluding the round's checker's company, the checker's the draft writer's (and the first-asked writer's when those are one)", () => {
    expect(runner.split("callServeRoleWithBackups({").length - 1).toBe(2);
    expect(runner).toContain("role: \"SYNTHESIZER\",\n          backups: answerBackupsOf(writerSiteKey, plannedCheckerRef(request.round), request.round),");
    expect(runner).toContain("role: \"EVALUATOR\",");
    expect(runner).toContain("backups: checkerBackupsFor(planned.providerRef),");
    expect(runner).toContain("const checkerBackupsFor = (plannedRef: string): AnswerBackups => answerBackupsOf(checkerSiteKey, draftWriterRef ?? plannedRef, request.round,\n"
      + "          draftWriterRef !== null && answerMakerOf(draftWriterRef) !== null && answerMakerOf(draftWriterRef) === answerMakerOf(plannedRef)\n"
      + "            ? [writerAskedFirstByRound.get(request.round)].filter((ref): ref is string => ref !== undefined) : []);");
    // Eligible is exactly whom the routes could ask: a seat member of another company, or the backups' own first pick.
    expect(runner).toContain("|| answerBackupWouldAsk(\"EVALUATOR\", checkerBackupsFor(checkerSeat.main.providerRef), checkerSeat.main.providerRef);");
    // A member the seat call already saw fail is never a backup.
    expect(runner).toContain("seatFailedRefs: () => writerSeatAsked,");
    expect(runner).toContain("seatFailedRefs: () => checkerSeatAsked,");
    expect(runner).toContain("if (!writerAskedFirstByRound.has(request.round)) writerAskedFirstByRound.set(request.round, planned.providerRef);");
  });

  it("an answer site an earlier copy spent no longer ends the work item at claim: it is decided when it is reached", () => {
    expect(runner).toContain("if (!isJudgeSite) continue;");
    expect(runner).not.toContain("synthesisSitesByContract");
  });

  it("the owner's row names a backup as its role's planned AI", () => {
    expect(runner).toContain("planned: plannedAfterAnswerBackups(");
  });
});
