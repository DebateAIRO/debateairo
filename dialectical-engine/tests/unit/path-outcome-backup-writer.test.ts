/**
 * A path's answer so far had the one writer with no backup: when Haiku's first write was still refused after its own two tries, the
 * path ended with no answer. Now one AI of another company, never the checker's, writes its OWN new answer to the same request (it
 * never sees or edits the refused one), chosen in the run's order (an earlier copy's choice first, then cheapest first), and the
 * rounds go on with it. A stop never leads to it. A resumed copy gets the backup's recorded answer back without sending it again.
 * Data is made up.
 */
import { describe, expect, it } from "vitest";
import { TypedDomainError, type PathId } from "@debateai/kernel";
import {
  PREVIEW_V2_FINAL_SEATS, ProviderCallFailedError, ProviderContentUnacceptedError, type ProviderCallRequest, type ProviderCallResult,
  type ProviderGateway
} from "@debateai/providers";
import { STORY_BACKUP_UNAVAILABLE, STORY_BACKUP_USED, type StoryBackupCandidate, type StoryCheckerBackups } from "@debateai/story";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import { askedFirstThenCheapest } from "../../apps/runner/src/cheapest-first.js";
import { passageRecordedPacket } from "../../apps/runner/src/passage-record.js";
import { pathsFinalSeatsOf, runPathOutcomeFor, type PathOutcomesJob } from "../../apps/runner/src/path-outcomes.js";
import { createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import type { PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";

const RUN = "44444444-4444-4444-8444-444444444444";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: "Should the town build a second ferry pier before next summer?", place: null,
  time: null, purpose: null, readingLevel: null, language: null });
const HAIKU = Object.freeze({ providerRef: "ref-haiku", model: PREVIEW_V2_FINAL_SEATS.writer, maker: "Anthropic" });
const GLM = Object.freeze({ providerRef: "ref-glm", model: PREVIEW_V2_FINAL_SEATS.checker, maker: "Z.AI" });
const DEEPSEEK = Object.freeze({ providerRef: "ref-deepseek", model: "deepseek-ai/DeepSeek-V4.1-Flash-1017", maker: "DeepSeek" });
const MIMO = Object.freeze({ providerRef: "ref-mimo", model: "XiaomiMiMo/MiMo-V2.6-Pro", maker: "Xiaomi" });
const GLM_TWIN = Object.freeze({ providerRef: "ref-glm-twin", model: "zai-org/GLM-5.3", maker: "Z.AI" });
const MEMBERS = [HAIKU, GLM, DEEPSEEK, MIMO, GLM_TWIN];

const PATH = Object.freeze({
  pathId: "b1" as PathId, pathNo: 1, title: "Whole-system costs", question: "What would the second pier cost to build and run each year?",
  statement: "Counting upkeep, a second pier costs more than it saves before the town grows.", viewpoints: ["Upkeep: what would it cost each year?"],
  ownWords: [], rootNodeId: "root-1",
  points: [Object.freeze({ id: "n1-1", text: "Queues at the pier run long at rush hour.", onId: null, side: "for" as const, trust: "SURE" as const, disputed: false })],
  sources: [{ pointId: "n1-1", site: "harbour.example", link: null, title: "Pier queues", quote: "Queues reach forty minutes at eight.", line: null }]
});
const written = (line: string) => JSON.stringify({ line, summary: "The queues at rush hour are real.", fate: "PARTLY_HELD",
  what_changed: [{ text: "The arguing showed the queues are real at rush hour.", rests_on: ["P1"] }], view: null });
/** Refused by code, both tries: a page's ref in rests_on. */
const REFUSED = JSON.stringify({ line: "It holds.", summary: "It holds.", fate: "HELD_UP", what_changed: [{ text: "Queues are real.", rests_on: ["W1"] }], view: null });
const SATISFIED = JSON.stringify({ satisfied: true, problem: null, part: null });
const OBJECTION = JSON.stringify({ satisfied: false, problem: "The summary leaves out the winter months.", part: "summary" });

type Answer = (request: ProviderCallRequest, attempt: number) => string;
function resultOf(request: ProviderCallRequest, content: string): ProviderCallResult {
  const member = MEMBERS.find((candidate) => candidate.providerRef === request.providerRef)!;
  return { rawArtifactRef: `raw:${request.callSiteKey}:${request.providerRef}`, ledgerEntryRef: `ledger:${request.callSiteKey}:${request.providerRef}`,
    content, provider: "openai-compatible-http", model: member.model, maker: member.maker, modelVersion: "test" };
}
/** The gateway's first try and its one repair, each read by the request's own classifier. */
function scripted(answer: Answer, failWith?: (request: ProviderCallRequest) => unknown) {
  const requests: ProviderCallRequest[] = [];
  const gateway: ProviderGateway = {
    async call(request) {
      requests.push(request);
      const failure = failWith?.(request);
      if (failure !== undefined) throw failure;
      for (let attempt = 1; ; attempt += 1) {
        const content = answer(request, attempt);
        const read = request.classifyContent?.(content, { finishReason: "stop" }) ?? { parseStatus: "PARSED" as const, parseError: null };
        if (read.parseStatus === "PARSED") return resultOf(request, content);
        if (attempt >= 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
      }
    }
  };
  return { gateway, requests };
}
const byRole = (writer: (ref: string) => string, checker: (round: string) => string = () => SATISFIED): Answer => (request) =>
  request.role === "SYNTHESIZER" ? writer(request.providerRef) : checker(request.callSiteKey);
const sendsOf = (requests: readonly ProviderCallRequest[]) => requests.map((request) => `${request.callSiteKey} ${request.providerRef}`);

const candidatesOf = (members: readonly Readonly<{ providerRef: string; maker: string }>[], provider: ProviderGateway): readonly StoryBackupCandidate[] =>
  members.map((member) => Object.freeze({ provider, providerRef: member.providerRef, maker: member.maker }));
function store() {
  const rows = new Map<PathId, unknown>();
  return { rows, store: {
    readPathOutcomes: async () => new Map(rows) as never,
    recordPathOutcome: async (input: Readonly<{ pathId: PathId; outcome: unknown }>) => { rows.set(input.pathId, input.outcome); return "RECORDED" as const; }
  } as PathOutcomesJob["store"] };
}
function jobOf(gateway: ProviderGateway, backups: readonly Readonly<{ providerRef: string; maker: string }>[] | undefined,
  backupWroteEarlier?: string) {
  const logged: Array<Readonly<{ event: string; detail: Record<string, unknown> }>> = [];
  const memory = store();
  const writerBackups: StoryCheckerBackups | undefined = backups === undefined ? undefined
    : Object.freeze({ candidates: candidatesOf(backups, gateway), makers: MEMBERS.map(({ providerRef, maker }) => ({ providerRef, maker })) });
  const job: PathOutcomesJob = Object.freeze({ runId: RUN, free: false, question: QUESTION, readingLevel: null,
    language: Object.freeze({ name: "English", tag: "en" }),
    paths: [PATH], seats: pathsFinalSeatsOf([HAIKU, GLM])!, gateway, store: memory.store, tokenCount: undefined,
    ...(writerBackups === undefined ? {} : { writerBackups }), ...(backupWroteEarlier === undefined ? {} : { backupWroteEarlier }),
    log: (event: string, detail: Record<string, unknown>) => { logged.push({ event, detail }); } });
  return { job, logged, rows: memory.rows };
}

describe("a path's answer so far: a backup writer of another company", () => {
  it("Haiku refused after its own two tries: DeepSeek writes its own answer at the same site, GLM checks it, READY", async () => {
    const { gateway, requests } = scripted(byRole((ref) => (ref === HAIKU.providerRef ? REFUSED : written("DeepSeek's answer."))));
    const { job, logged } = jobOf(gateway, [HAIKU, GLM, GLM_TWIN, DEEPSEEK, MIMO]);
    const outcome = await runPathOutcomeFor(job, PATH.pathId);
    expect(outcome.state).toBe("READY");
    expect(outcome.text?.line).toBe("DeepSeek's answer.");
    expect(sendsOf(requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:WRITER:1:1 ref-deepseek", "PATH_OUTCOME:CHECKER:1:1 ref-glm"]);
    // Its own new answer: the very request Haiku had, never Haiku's refused reply.
    expect(requests[1]!.packet.messages.map((message) => message.role)).toEqual(["system", "user"]);
    expect(requests[1]!.packet).toEqual(requests[0]!.packet);
    expect(logged.filter((entry) => entry.event === STORY_BACKUP_USED).map((entry) => entry.detail)).toEqual([{ runId: RUN, pathId: PATH.pathId,
      step: "PATH_OUTCOME", round: 1, signal: "UNUSABLE", firstModel: "ref-haiku", backupModel: "ref-deepseek" }]);
  });

  it("a revision goes to the backup that wrote the draft", async () => {
    const { gateway, requests } = scripted(byRole((ref) => (ref === HAIKU.providerRef ? REFUSED : written("DeepSeek's answer."))));
    const checker = scripted((request) => (request.callSiteKey.endsWith(":1") ? OBJECTION : SATISFIED));
    const routed: ProviderGateway = { call: (request) => (request.role === "EVALUATOR" ? checker.gateway.call(request) : gateway.call(request)) };
    const { job } = jobOf(routed, [DEEPSEEK, MIMO]);
    expect((await runPathOutcomeFor(job, PATH.pathId)).state).toBe("READY");
    expect(sendsOf(requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:WRITER:1:1 ref-deepseek", "PATH_OUTCOME:WRITER:1:2 ref-deepseek"]);
  });

  it("an unreachable Haiku hands the write on too; a refused revision keeps the earlier draft and asks nobody else", async () => {
    const dead = scripted(byRole(() => written("DeepSeek's answer.")),
      (request) => (request.providerRef === HAIKU.providerRef ? new ProviderCallFailedError(new Error("socket hang up"), 3, "FAILED", "ledger:dead") : undefined));
    const { job, logged } = jobOf(dead.gateway, [DEEPSEEK]);
    expect((await runPathOutcomeFor(job, PATH.pathId)).state).toBe("READY");
    expect(logged.find((entry) => entry.event === STORY_BACKUP_USED)?.detail).toMatchObject({ signal: "UNREACHABLE", backupModel: "ref-deepseek" });

    const objected = scripted(byRole((ref) => (ref === HAIKU.providerRef ? written("Haiku's first answer.") : written("Never asked."))));
    let writes = 0;
    const revisionRefused: ProviderGateway = { call: (request) => {
      if (request.role === "SYNTHESIZER" && (writes += 1) === 2) return Promise.reject(new ProviderContentUnacceptedError(2, "SCHEMA_FAILED", "[]", "raw", "ledger"));
      return request.role === "EVALUATOR" ? Promise.resolve(resultOf(request, OBJECTION)) : objected.gateway.call(request);
    } };
    const second = jobOf(revisionRefused, [DEEPSEEK]);
    const kept = await runPathOutcomeFor(second.job, PATH.pathId);
    expect(kept.state).toBe("READY_WITH_RESERVATION");
    expect(kept.text?.line).toBe("Haiku's first answer.");
    expect(second.logged.map((entry) => entry.event)).not.toContain(STORY_BACKUP_USED);
  });

  it("never the checker's company, nor Haiku's: with none other, nobody is asked and the path ends FAILED as before", async () => {
    const { gateway, requests } = scripted(byRole(() => REFUSED));
    const { job, logged } = jobOf(gateway, [HAIKU, GLM, GLM_TWIN]);
    expect((await runPathOutcomeFor(job, PATH.pathId)).state).toBe("FAILED");
    expect(sendsOf(requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku"]);
    expect(logged.find((entry) => entry.event === STORY_BACKUP_UNAVAILABLE)?.detail).toMatchObject({ step: "PATH_OUTCOME", reason: "NO_CANDIDATE" });
    // No lists handed over: no backup, as before.
    const none = scripted(byRole(() => REFUSED));
    expect((await runPathOutcomeFor(jobOf(none.gateway, undefined).job, PATH.pathId)).state).toBe("FAILED");
    expect(sendsOf(none.requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku"]);
  });

  it.each(["RUN_COST_ENVELOPE_MONEY_REACHED", "RUN_COST_ENVELOPE_EXHAUSTED", "RUN_MONTH_PAUSED", "PRIVATE_CONTENT_ERASED", "CALL_LANE_STOPPED"])(
    "a stop (%s) never leads to the backup", async (code) => {
      const { gateway, requests } = scripted(byRole(() => written("Never asked.")),
        (request) => (request.providerRef === HAIKU.providerRef ? new TypedDomainError(code, "stopped") : undefined));
      const { job, logged } = jobOf(gateway, [DEEPSEEK, MIMO]);
      await runPathOutcomeFor(job, PATH.pathId).catch(() => undefined);
      expect(sendsOf(requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku"]);
      expect(logged.map((entry) => entry.event)).not.toContain(STORY_BACKUP_USED);
    });

  it("Haiku's allowance at the site spent by an earlier copy (CALL_BUDGET_EXHAUSTED): the backup writes, as for that copy's refusals", async () => {
    const { gateway, requests } = scripted(byRole(() => written("DeepSeek's answer.")),
      (request) => (request.providerRef === HAIKU.providerRef ? new TypedDomainError("CALL_BUDGET_EXHAUSTED", "path-outcome:b1") : undefined));
    const { job, logged } = jobOf(gateway, [DEEPSEEK, MIMO]);
    expect((await runPathOutcomeFor(job, PATH.pathId)).text?.line).toBe("DeepSeek's answer.");
    expect(sendsOf(requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:WRITER:1:1 ref-deepseek", "PATH_OUTCOME:CHECKER:1:1 ref-glm"]);
    // The backup's attempts are its own at the writer's site, never counted against Haiku's spent ones.
    expect(requests.map((request) => request.attemptScope)).toEqual([undefined, "actor", undefined]);
    expect(logged.find((entry) => entry.event === STORY_BACKUP_USED)?.detail).toMatchObject({ signal: "SPENT_EARLIER", backupModel: "ref-deepseek" });
  });
});

/** `gateway` as the lost copy used it: every call, answered or failed, goes into the run's record. */
const recordingOver = (gateway: ProviderGateway, recorded: RecordedAttempt[]): ProviderGateway => ({ async call(request) {
  const at = recorded.length + 1;
  const base = { callSiteKey: request.callSiteKey, actorRef: request.providerRef, ledgerEntryRef: `ledger-${String(at)}`, thinkingLevel: null,
    contractHash: request.contractHash, promptFingerprint: canonicalPromptFingerprint(passageRecordedPacket(request.runId, request.packet).messages) };
  try {
    const result = await gateway.call(request);
    recorded.push(Object.freeze({ ...base, outcome: "OK", rawArtifactRef: `raw-${String(at)}`,
      artifact: { rawText: JSON.stringify({ id: `reply-${String(at)}`, model: "test", choices: [{ message: { content: result.content }, finish_reason: "stop" }] }),
        provider: "openai-compatible-http", modelId: "test", maker: "test", modelVersion: null, thinkingTokens: null, attempt: 1 } }));
    return result;
  } catch (error) {
    recorded.push(Object.freeze({ ...base, outcome: "FAILED", rawArtifactRef: null, artifact: null }));
    throw error;
  }
} });

describe("a resumed copy keeps the backup an earlier copy got answered", () => {
  it("after an upload that sorts another backup first: the earlier one keeps its place, its answer is handed back, nothing is bought twice", async () => {
    // The lost copy: Haiku refused; DeepSeek, first in its order, wrote; GLM checked. Every answer is in the run's record.
    const recorded: RecordedAttempt[] = [];
    const lost = scripted(byRole((ref) => (ref === HAIKU.providerRef ? REFUSED : written(`${ref}'s answer.`))));
    const recording = recordingOver(lost.gateway, recorded);
    expect((await runPathOutcomeFor(jobOf(recording, [DEEPSEEK, MIMO]).job, PATH.pathId)).text?.line).toBe("ref-deepseek's answer.");

    /**
     * The resumed copy: every call through the run's replay of this path's record; the new release's rows put MiMo first. `runner`:
     * the record read as the runner reads it (the backup that answered the first write goes first, and is asked straight away);
     * `orderOnly`: its order kept, without going to it straight away; `newRows`: the new rows alone.
     */
    const resumed = async (read: "runner" | "orderOnly" | "newRows") => {
      const sent = scripted(byRole((ref) => (ref === HAIKU.providerRef ? REFUSED : written(`${ref}'s answer.`))));
      const book = createReplayBook({ calls: recordedCalls(recorded), earlierNodes: [] });
      const gateway = replayingGateway(book, sent.gateway);
      const newOrder = [MIMO, DEEPSEEK];
      const asked = book.answeredBy((key) => key === "PATH_OUTCOME:WRITER:1:1");
      expect(asked).toEqual(["ref-deepseek"]);
      const order = read === "newRows" ? newOrder : askedFirstThenCheapest(newOrder, (member) => member.providerRef, () => undefined, asked);
      const earlier = read === "runner" ? asked.find((ref) => ref !== HAIKU.providerRef) : undefined;
      const { job, logged } = jobOf(gateway, order, earlier);
      const outcome = await runPathOutcomeFor(job, PATH.pathId);
      return { sent: sendsOf(sent.requests), line: outcome.text?.line, told: logged.find((entry) => entry.event === STORY_BACKUP_USED)?.detail.signal };
    };
    // As the runner reads the record: DeepSeek's draft and GLM's check come back, and nothing is sent, Haiku's refused write neither.
    expect(await resumed("runner")).toEqual({ sent: [], line: "ref-deepseek's answer.", told: "ANSWERED_EARLIER" });
    // The order alone would buy Haiku's refused write again (the record holds no answer of it) before DeepSeek's comes back.
    expect(await resumed("orderOnly")).toEqual({ sent: ["PATH_OUTCOME:WRITER:1:1 ref-haiku"], line: "ref-deepseek's answer.", told: "UNUSABLE" });
    // Ordered by the new rows alone, MiMo's answer is bought beside the one the lost copy already paid for.
    expect(await resumed("newRows")).toEqual({ sent: ["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:WRITER:1:1 ref-mimo",
      "PATH_OUTCOME:CHECKER:1:1 ref-glm"], line: "ref-mimo's answer.", told: "UNUSABLE" });
  });

  it("a backup that answered earlier but may no longer be one (now of the checker's company, or not a member): Haiku writes first", async () => {
    const { gateway, requests } = scripted(byRole(() => written("Haiku's answer.")));
    const { job } = jobOf(gateway, [DEEPSEEK, MIMO], GLM_TWIN.providerRef);
    expect((await runPathOutcomeFor(job, PATH.pathId)).text?.line).toBe("Haiku's answer.");
    expect(sendsOf(requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:CHECKER:1:1 ref-glm"]);
  });
});

/** The end game, stage 2, Task 24: a first write that skips an objection is sent back once, at the same key. Nothing paid for is bought again. */
describe("a resumed copy of a path whose first write was sent back", () => {
  const objected = Object.freeze({ ...PATH, points: [...PATH.points, Object.freeze({ id: "n1-2", text: "Winter ridership falls by half.", onId: null, side: "against" as const,
    trust: "SURE" as const, disputed: false })] });
  const settling = (line: string, over: Record<string, unknown> = {}): string => JSON.stringify({ ...JSON.parse(written(line)) as object,
    items: [{ item: "Berths: 2", rests_on: ["P1"], disputed: false, other: null }], not_taken: [], nothing_settled: null, ...over });
  const NAMED = settling("The second answer.", { not_taken: [{ point: "P2", what: "Closing in winter", why: "The rush hour stays.", path: null }] });
  const jobWith = (gateway: ProviderGateway, backups?: Parameters<typeof jobOf>[1]) => ({ ...jobOf(gateway, backups).job, paths: [objected], result: true });
  /** The first write skips the objection, the one sent back names it; HAIKU's are refused when a backup is to write. */
  const answers = (refusedRef?: string): Answer => (request) => request.role === "EVALUATOR" ? SATISFIED : request.providerRef === refusedRef ? REFUSED
    : request.packet.messages.length > 2 ? NAMED : settling("The first answer.");

  it("both replies in the record: read back, no call, the same outcome; only the first in it: the second alone is bought", async () => {
    const recorded: RecordedAttempt[] = [];
    const outcome = await runPathOutcomeFor(jobWith(recordingOver(scripted(answers()).gateway, recorded)), PATH.pathId);
    expect(outcome).toMatchObject({ state: "READY", text: { line: "The second answer." }, settles: { not_taken: [{ point: "n1-2" }] } });
    expect(recorded.map((call) => call.callSiteKey)).toEqual(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1"]);
    for (const [kept, bought] of [[3, []], [2, ["PATH_OUTCOME:CHECKER:1:1 ref-glm"]], [1, ["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:CHECKER:1:1 ref-glm"]]] as const) {
      const sent = scripted(answers());
      const gateway = replayingGateway(createReplayBook({ calls: recordedCalls(recorded.slice(0, kept)), earlierNodes: [] }), sent.gateway);
      expect(await runPathOutcomeFor(jobWith(gateway), PATH.pathId)).toEqual(outcome);
      expect(sendsOf(sent.requests), String(kept)).toEqual(bought);
    }
  });

  it("a backup writer's first write is sent back to the backup, on its own attempts", async () => {
    const run = scripted(answers(HAIKU.providerRef));
    expect((await runPathOutcomeFor(jobWith(run.gateway, [DEEPSEEK]), PATH.pathId)).text?.line).toBe("The second answer.");
    expect(sendsOf(run.requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:WRITER:1:1 ref-deepseek", "PATH_OUTCOME:WRITER:1:1 ref-deepseek",
      "PATH_OUTCOME:CHECKER:1:1 ref-glm"]);
    expect(run.requests.map((request) => request.attemptScope)).toEqual([undefined, "actor", "actor", undefined]);
  });

  it("a record of the release before (its reply in the old form, asked with other words): written again under the new form, once", async () => {
    const recorded: RecordedAttempt[] = [];
    // What the release before asked and got: today's packet stands in for its own, whose bytes are as different from the new one's.
    await runPathOutcomeFor({ ...jobOf(recordingOver(scripted(byRole(() => written("The old answer."))).gateway, recorded), undefined).job, paths: [objected] }, PATH.pathId);
    const sent = scripted(answers());
    const gateway = replayingGateway(createReplayBook({ calls: recordedCalls(recorded), earlierNodes: [] }), sent.gateway);
    expect((await runPathOutcomeFor(jobWith(gateway), PATH.pathId)).text?.line).toBe("The second answer.");
    expect(sendsOf(sent.requests)).toEqual(["PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:WRITER:1:1 ref-haiku", "PATH_OUTCOME:CHECKER:1:1 ref-glm"]);
  });
});
