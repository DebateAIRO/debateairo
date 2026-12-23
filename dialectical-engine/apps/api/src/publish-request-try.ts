import type { Answer } from "@debateai/contract";
import type { PostgresPublishRequestRepository, PublishRequestTry } from "@debateai/db";
import type { PublicationContentCheck, PublicationJudgePort } from "./publication-check/check.js";
import { ownCheckCalls } from "./publication-check/own-calls.js";
import type { FreeEndCheck, PostgresPublicationApplication } from "./publications.js";
import type { PublishTryHands, RequestedPublishOutcome } from "./publish-request.js";
import type { StartGates } from "./start-step/gates.js";
import type { SynthesisCheckDeps } from "./synthesis-check/check.js";
import { createSynthesisPublishGate, type SynthesisPublishDecision } from "./synthesis-check/publish-gate.js";

type EndGate = Parameters<typeof createSynthesisPublishGate>[0];

/** What one try needs of the site around it; each try builds its own two checks from it, so nothing of one request reaches another's. */
export type PublishRequestTryDeps = Readonly<{
  publications: Pick<PostgresPublicationApplication, "publishRequestedDebate">;
  requests: Pick<PostgresPublishRequestRepository, "prepare" | "publish">;
  /** The rules for the calls the site makes by itself, the one object the whole process shares; null where the site has no gates. */
  gates: StartGates | null;
  judge: () => PublicationJudgePort | null;
  backupJudges: readonly PublicationJudgePort[];
  /** The publication check over these AIs, with what an earlier try had allowed. */
  contentCheck: (over: Readonly<{ judge: () => PublicationJudgePort | null; backups: readonly PublicationJudgePort[] }>
    & Pick<PublishTryHands, "allowedBefore" | "allowed">) => PublicationContentCheck;
  /** The end-of-debate check's gate, as an owner's Publish passes it, and the answer's hold. */
  endGate: Omit<EndGate, "check" | "ownCheckInTurn" | "approvalCovers"> & Readonly<{ check: SynthesisCheckDeps; approvalCovers: NonNullable<EndGate["approvalCovers"]> }>;
  stateOf: FreeEndCheck["stateOf"];
  withContentLease<T>(runId: string, use: () => Promise<T>): Promise<T>;
  readAnswer(request: PublishRequestTry): Promise<Answer | null>;
}>;

export function createPublishRequestTry(deps: PublishRequestTryDeps): (request: PublishRequestTry, hands: PublishTryHands) => Promise<RequestedPublishOutcome> {
  return async (request, hands) => {
    const calls = deps.gates === null ? null : ownCheckCalls(deps.gates, hands.stillMine);
    const judge = deps.judge(), endPort = deps.endGate.check.port(), endBackups = deps.endGate.check.backups ?? [];
    const [guardedJudge] = judge === null ? [null] : calls === null ? [judge] : calls.publication([judge]);
    const [guardedEnd] = endPort === null ? [null] : calls === null ? [endPort] : calls.synthesis([endPort]);
    /** False: every one of these AIs' gates is shut or has counted, so the check is not begun at all. */
    const mayAsk = async (ports: readonly Readonly<{ modelId: string }>[]): Promise<boolean> =>
      calls === null || await calls.anyOpen(ports.map((port) => port.modelId));
    let marked: number | null = null;
    const endGate = createSynthesisPublishGate({
      ...deps.endGate,
      check: { ...deps.endGate.check, port: () => guardedEnd ?? null, backups: calls === null ? endBackups : calls.synthesis(endBackups) },
      approvalCovers: (asked) => {
        marked = asked.originVersion;
        return deps.endGate.approvalCovers(asked);
      },
      ownCheckInTurn: async (_runId, check): Promise<SynthesisPublishDecision | null> =>
        await mayAsk([...(endPort === null ? [] : [endPort]), ...endBackups]) ? check() : null
    });
    const contentCheck = deps.contentCheck({ judge: () => guardedJudge ?? null, backups: calls === null ? deps.backupJudges : calls.publication(deps.backupJudges),
      allowedBefore: hands.allowedBefore, allowed: hands.allowed });
    return deps.publications.publishRequestedDebate({
      runId: request.runId, answerId: request.answerId, answerVersion: request.answerVersion, publicCopyDigest: request.publicCopyDigest,
      owner: { userId: request.userId, ownerRef: request.ownerRef }, source: { ip: "", userAgent: "", requestId: "publish-request-sweep" },
      passedCopyKey: request.passedCopyDigest, keepPassed: hands.keepPassed,
      contentCheck: { check: async (asked) => judge === null || await mayAsk([judge, ...deps.backupJudges]) ? contentCheck.check(asked)
        : { outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" } },
      endCheck: { stateOf: deps.stateOf, decide: (target) => endGate.decide(target), markedVersion: () => marked },
      store: {
        prepare: (publicationRef) => deps.requests.prepare(request.runId, request.claimId, publicationRef),
        publish: (input) => deps.requests.publish({ runId: request.runId, claimId: request.claimId, ...input })
      },
      lease: { run: (use) => deps.withContentLease(request.runId, use), readAnswer: () => deps.readAnswer(request) }
    });
  };
}
