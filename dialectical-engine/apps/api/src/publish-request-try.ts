import type { PoolClient } from "pg";
import { z } from "zod";
import { PublicationPartKindSchema, PublicationRefusalStatementSchema, type Answer } from "@debateai/contract";
import type { PostgresPublishRequestRepository, PublishRequestTry } from "@debateai/db";
import type { CleanedVersionAtPublish } from "./cleaned-version/publish.js";
import { PublicationJudgeFailure, type PublicationContentCheck, type PublicationJudgePort, type RefusedKind } from "./publication-check/check.js";
import { ownCheckCalls } from "./publication-check/own-calls.js";
import type { FreeEndCheck, PostgresPublicationApplication, PublishedCleanedVersion } from "./publications.js";
import type { PublishTryHands, RequestedPublishOutcome } from "./publish-request.js";
import type { StartGates } from "./start-step/gates.js";
import type { SynthesisCheckDeps } from "./synthesis-check/check.js";
import { SynthesisCheckFailure } from "./synthesis-check/transport.js";
import { createSynthesisPublishGate, type SynthesisPublishDecision } from "./synthesis-check/publish-gate.js";

type Published = Awaited<ReturnType<PostgresPublishRequestRepository["publish"]>>;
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
  /** The cleaned version of a refused debate: what a press may be bound to, and what a refusal starts. Absent: none is prepared. */
  cleanedVersion?: Readonly<{ of(runId: string): CleanedVersionAtPublish;
    /** The publish and the page's mark in one transaction (packages/db publishWithCleanedMark). */
    publish(cleaned: PublishedCleanedVersion & Readonly<{ publicationRef: string }>, publish: (client: PoolClient) => Promise<Published>): Promise<Published | "NOT_AGREED"> }>;
}>;

const RefusedKindsSchema = z.array(z.object({ kind: PublicationPartKindSchema, refusedFor: z.array(z.enum(["PERSONAL", "CONTENT", "UNSURE"])).min(1) }).strict());
/** What the check refused, as it was kept; one that no longer reads names nothing, and the refusal stands without it. */
function refusedKindsOf(kept: unknown): readonly RefusedKind[] {
  const read = RefusedKindsSchema.safeParse(kept);
  return read.success ? read.data : [];
}

type Port = Readonly<{ providerRef: string; modelId: string }> & { complete(input: never): Promise<unknown> };
/** The port, telling `replied` each time its AI replied, whether or not the reply can be used: such a call was paid. */
function heard<P extends Port>(port: P, replied: () => void): P {
  return Object.freeze({
    providerRef: port.providerRef, modelId: port.modelId,
    async complete(input: Parameters<P["complete"]>[0]) {
      try {
        const reply = await port.complete(input);
        replied();
        return reply;
      } catch (error) {
        if ((error instanceof PublicationJudgeFailure || error instanceof SynthesisCheckFailure) && error.answered) replied();
        throw error;
      }
    }
  }) as unknown as P;
}

export function createPublishRequestTry(deps: PublishRequestTryDeps): (request: PublishRequestTry, hands: PublishTryHands) => Promise<RequestedPublishOutcome> {
  return async (request, hands) => {
    const kept = request.refusedBefore === null ? null : PublicationRefusalStatementSchema.safeParse(request.refusedBefore.statement);
    // Refused before, with reasons that no longer read as the contract's: they are not guessed at, and the copy is not asked about again.
    if (kept !== null && !kept.success) return Object.freeze({ kind: "ENDED" as const, reason: "NOT_ALLOWED" as const });
    const calls = deps.gates === null ? null : ownCheckCalls(deps.gates, hands.stillMine);
    // Whether an AI replied in the check that is running, and whether a part more passed: a paid try that brought nothing is counted.
    let replied = false, passedMore = false;
    const listen = <P extends Port>(port: P): P => heard(port, () => { replied = true; });
    const checkJudge = deps.judge(), endCheckPort = deps.endGate.check.port();
    const judge = checkJudge === null ? null : listen(checkJudge), endPort = endCheckPort === null ? null : listen(endCheckPort);
    const backupJudges = deps.backupJudges.map(listen), endBackups = (deps.endGate.check.backups ?? []).map(listen);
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
    const contentCheck = deps.contentCheck({ judge: () => guardedJudge ?? null, backups: calls === null ? backupJudges : calls.publication(backupJudges),
      allowedBefore: hands.allowedBefore, allowed: (key) => { passedMore = true; hands.allowed(key); } });
    const outcome = await deps.publications.publishRequestedDebate({
      runId: request.runId, answerId: request.answerId, answerVersion: request.answerVersion, publicCopyDigest: request.publicCopyDigest,
      owner: { userId: request.userId, ownerRef: request.ownerRef }, source: { ip: "", userAgent: "", requestId: "publish-request-sweep" },
      ...(deps.cleanedVersion === undefined ? {} : { cleanedVersion: deps.cleanedVersion.of(request.runId) }),
      passedCopyKey: request.passedCopyDigest, keepPassed: hands.keepPassed, refusedBefore: kept === null ? null : { statement: kept.data, refused: refusedKindsOf(request.refusedBefore?.refused) },
      contentCheck: { check: async (asked) => {
        // The end-of-debate check had its answer, or this one would not have begun: only this check's own replies count from here.
        replied = false;
        return judge === null || await mayAsk([judge, ...backupJudges]) ? contentCheck.check(asked) : { outcome: "UNAVAILABLE", cause: "JUDGE_TRANSPORT_FAILED" };
      } },
      endCheck: { stateOf: deps.stateOf, decide: (target) => endGate.decide(target), markedVersion: () => marked },
      store: {
        prepare: (publicationRef) => deps.requests.prepare(request.runId, request.claimId, publicationRef),
        publish: async ({ cleaned, ...input }) => {
          const publish = (client?: PoolClient) => deps.requests.publish({ runId: request.runId, claimId: request.claimId, ...input }, client);
          if (cleaned === undefined || deps.cleanedVersion === undefined) return publish();
          const published = await deps.cleanedVersion.publish({ ...cleaned, publicationRef: input.publicationRef }, publish);
          // The yes was taken back, or the debate moved, a moment before: nothing is public, and the next look ends the request for it.
          return published === "NOT_AGREED" ? "NO_INTENT" : published;
        }
      },
      lease: { run: (use) => deps.withContentLease(request.runId, use), readAnswer: () => deps.readAnswer(request) }
    });
    return outcome.kind === "WAITING_FOR_AIS" && replied && !passedMore ? Object.freeze({ kind: "NO_USABLE_ANSWER" as const }) : outcome;
  };
}
