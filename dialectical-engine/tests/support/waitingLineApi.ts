import { randomUUID } from "node:crypto";
import { PostgresAskApplication, type RunCreationSettings } from "@debateai/api";
import { PostgresModelSpendStore, type PersonWindow } from "@debateai/budget";
import { PLAN_TIER_ROSTERS } from "@debateai/contract";
import { EntitlementRepository, PostgresStartPathsStore, RunWaitRepository } from "@debateai/db";
import {
  BILLING_PLANS_DEPLOYMENT_REGISTER_ROW, billingPlansFromValue, computeStructuralCeilingBasis, debateShapePolicyStartValues,
  debateShapeStartStepStartValues, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues
} from "@debateai/register";
import { AskRoom, type AskRoomOptions } from "../../apps/api/src/ask-room.js";
import { PostgresAskAdmissionGate } from "../../apps/api/src/release-state.js";
import type { ApiTestPools } from "./rls-logins.js";

/*
 * One release's API as far as the waiting line needs it, for a test process and for the separate process
 * tests/support/waitingLineWakerChild.ts. No AI is asked anything: the offered AIs are made up.
 */

/** What a waiting run is expected to use, and what a start holds for it. */
export const WAITING_LINE_ESTIMATE = 1_000;
const PLANS = billingPlansFromValue(BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.value, BILLING_PLANS_DEPLOYMENT_REGISTER_ROW.sourceRef);
const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });

export const versionOf = (release: string): number => Number(/^r(\d+)-/u.exec(release)![1]);

export type WaitingLineApiInput = Readonly<{ dispatched?: string[]; probes?: string[]; extra?: Partial<RunCreationSettings>; room?: Partial<AskRoomOptions> }>;
export type WaitingLinePools = Pick<ApiTestPools, "runtime" | "roomDecision" | "contentProvision" | "serverAskAdmission" | "legacyAskAdmission">;

/** One release's API, as main.ts composes the parts a waiting run meets: its own logins, the room, the gate that asks which release is current. */
export function waitingLineApi(pools: WaitingLinePools, at: Readonly<{ release: string; now: () => Date; month: () => readonly PersonWindow[] }>,
  input: WaitingLineApiInput = {}): PostgresAskApplication {
  const { release } = at;
  const room = new AskRoom({
    lockPool: pools.roomDecision, spend: new PostgresModelSpendStore(pools.runtime), line: new RunWaitRepository(pools.runtime),
    estimator: { estimateMicros: async () => WAITING_LINE_ESTIMATE }, personAllowance: { read: async () => at.month() },
    entitlements: new EntitlementRepository(pools.runtime), billingPlans: PLANS, dailyCeilingMicros: 10_000_000, closeBasisPoints: 9_500,
    waitingLinePerPerson: 5, clock: at.now,
    gate: new PostgresAskAdmissionGate({ releaseKey: release, hosted: true, siteVersion: versionOf(release) }), ...input.room
  });
  const settings: RunCreationSettings = {
    strangerSampleRate: 0, registerVersion: versionOf(release), releaseKey: release, batteryVersion: "waiting-handover", settlementWatchHandle: "waiting-handover",
    resolveDiscoveredPanel: async () => {
      input.probes?.push(release);
      return PLAN_TIER_ROSTERS.free.map((modelId, no) => Object.freeze({ provider_ref: `provider:h:${String(no)}`, maker: `maker:h:${String(no)}`, model_id: modelId,
        probe_evidence_ref: randomUUID(), probed_at: "2026-10-22T00:00:00.000Z" }));
    },
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web }) =>
      computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned,
        ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }), engine, ...(web === null ? {} : { web }) }),
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({
      effectiveRiskTier, tierSource: tierSource as "ASKER" | "MACHINE_DEFAULT" | "DEPLOYMENT_POLICY", tierProvenanceRef }),
    room, waitingLine: room,
    debateShapePolicy: { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() },
    engineVersionPolicy: engineVersionPolicyStartValues(), lengthGuidancePolicy: lengthGuidancePolicyStartValues(),
    startPaths: new PostgresStartPathsStore(pools.runtime),
    ...input.extra
  };
  return new PostgresAskApplication(pools.runtime, { dispatch: async ({ runId }) => { input.dispatched?.push(runId); } }, settings, undefined,
    pools.contentProvision, { server: pools.serverAskAdmission, legacy: pools.legacyAskAdmission });
}
