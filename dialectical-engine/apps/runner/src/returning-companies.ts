import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import { ProviderProbeRepository, type DiscoveredPanelMember, type Pool } from "@debateai/db";
import {
  PREVIEW_GLM_DEADLINE_MS, createPreviewGateStateRpcPort, observeProviderTarget, previewGateSocket, previewProbeControls, sameModelAsPinned,
  type PreviewGateName, type PreviewGateSettings, type PreviewGateState, type PreviewGateStateCount, type ProviderDiscoveryTarget,
  type ProviderProbeObservation
} from "@debateai/providers";
import { CALL_CONCURRENCY_LIMITS } from "@debateai/register";
import { previewCallSubjects, type CallSubjectResolver } from "./call-lane-gateway.js";
import type { CallScheduler, DebateCallLane } from "./call-scheduler.js";
import type { RunSeatedModels } from "./final-step-backups.js";
import type { ModelCallCounter } from "./runner-retirement.js";

/**
 * NOTICING THAT A MISSING COMPANY IS BACK. A debate admitted on the AIs of one company (its receipt's `one_company` member) could
 * reach no other company at Start. While it runs, this looks now and then whether an AI of another company, one its own plan's
 * line-up seats, can be reached again. It only notices: who does what with a returned AI is the caller's.
 *
 * A look first reads what the site already knows (`core.provider_probe`, where every Start and every pickup records its probes) and
 * asks nothing where that is fresh. Otherwise it asks the AI for one word. That call carries nothing of the debate and is no call
 * of it: no ledger row and no charge names the run, so it is in no quota, total or count of calls a person sees. It is recorded
 * where the Start step's probes are: a row of `core.provider_probe` for each of the model's refs, and the call itself in its
 * gate's own ledger, where it counts toward the gate's day.
 *
 * A probe must never be what stops a gate: a halted gate is lost to every debate until the Owner opens it. So each probe first reads
 * its gate's own state and is not made when the gate is not open, does not answer, or is near one of the counts it halts or emails
 * the owner for (`PROBE_NOT_FROM`). Then only what the site already knows can tell that the company is back.
 *
 * Nothing here is ever waited for: a look runs beside the debate, and `reachableNow` answers from what is known at that moment.
 * There is no timer: a look starts only when a check asks and the wait since the last look is over.
 */

/** The waits between the looks of one pickup; the last one repeats. Asking a busy AI often once made its gate halt. */
export const RETURNING_COMPANY_WAITS_MS: readonly number[] = Object.freeze([5 * 60_000, 10 * 60_000, 20 * 60_000]);
/** How old the site's record of an AI may be for a look to use it instead of asking. */
export const RETURNING_COMPANY_RECORD_FRESH_MS = 5 * 60_000;

/**
 * No probe goes through a gate one of whose own counts stands at this figure or above. Five in a row of the first three halt the gate, and
 * three in a day of the fourth, so the looks of one runner bring none of them past two. The owner gets an email for each rise of
 * `today_booked_max` (a call sent and not answered, a server error among them), so nothing is asked on a day that already has one, and
 * one when `today_unbilled_releases` reaches a hundred, so the looks stop at half of it.
 */
export const PROBE_NOT_FROM = Object.freeze({
  unsent_streak: 2, undelivered_streak: 2, vendor_cost_unreported_streak: 2, today_refused_or_lost: 2, today_booked_max: 1, today_unbilled_releases: 50
} satisfies Partial<Record<PreviewGateStateCount, number>>);
/** A gate answers its state from a read at most a second old: the next probe waits this long, so it reads what the last one did. */
export const PROBE_PAUSE_MS = 1_500;
/** How long a probe counts among the process's calls, which the end of an old release waits for. */
export const PROBE_HOLDS_RELEASE_MS = 2 * 60_000;

/** An AI of another company that can be reached again: one ref per model, in the order of the plan's line-up. */
export type ReturnedAi = Readonly<{ providerRef: string; maker: string; model: string }>;

/** What one pickup of one debate knows of the companies that were missing at its Start. */
export interface ReturningCompanyWatch {
  /** The AIs of other companies known to be reachable now. Never waits; starts a look beside the debate when one is due. */
  reachableNow(): readonly ReturnedAi[];
  /**
   * A returned AI's call ended without an answer: its company is neither named nor asked again until the debate's next pickup. The
   * caller says so for every such call: nothing else tells the watch of a timeout, a server error or a vendor never reached.
   */
  droppedOut(providerRef: string): void;
}

export type ReturningCompanyPickup = Readonly<{
  runId: string;
  /** The run's stored receipt. */
  envelopeBasis: unknown;
  /** The panel frozen at Start. */
  panel: readonly Pick<DiscoveredPanelMember, "maker">[];
  /**
   * The run's sit-out book: an AI that sits out has dropped out, with its company. The book knows three failures only (the model busy,
   * its gate unavailable, another model answering), and only of a gateway it wraps; `droppedOut` is for all the others.
   */
  sitsOut?: (providerRef: string) => boolean;
}>;

/** One per runner process; one watch per pickup of a debate (a restart and a Continue are pickups). */
export interface ReturningCompanies {
  pickup(run: ReturningCompanyPickup): ReturningCompanyWatch;
}

type LookTarget = Pick<ProviderDiscoveryTarget, "providerRef" | "maker" | "model">;
type MissingAi = ReturnedAi & Readonly<{ targets: readonly LookTarget[] }>;
type ProbeStore = Pick<ProviderProbeRepository, "readLatest" | "record">;

const NOBODY: readonly ReturnedAi[] = Object.freeze([]);
const NEVER_LOOKS: ReturningCompanyWatch = Object.freeze({ reachableNow: () => NOBODY, droppedOut: () => undefined });

/** Whether a gate may be asked one more probe, by its own state. */
function takesProbe(gate: string, state: PreviewGateState): boolean {
  return state.provider === gate && state.state === "active" && state.windowOpen
    && Object.entries(PROBE_NOT_FROM).every(([count, from]) => state.counts[count as PreviewGateStateCount] < from);
}

function logLine(event: "BACK" | "LOOK_FAILED", runId: string, providerRef: string | null): void {
  console.warn(JSON.stringify({ kind: "DEBATEAI_RETURNING_COMPANY", event, runId, providerRef }));
}

export function createReturningCompanies<T extends LookTarget>(input: Readonly<{
  /** Every AI this runner configures. */
  targets: readonly T[];
  /** The models a run's own settings version seats on its plan side; null: no line-up, so nobody may be asked. */
  seatedModelsOf: RunSeatedModels;
  probes: ProbeStore;
  /** Asks one AI for one word, once; it ends by its own time limit and never throws. */
  observe: (target: T) => Promise<ProviderProbeObservation>;
  /** The probes wait for their slots with the debates' calls, under the runner's limits for each model and gate. */
  scheduler: Pick<CallScheduler, "openLane">;
  subjects: CallSubjectResolver;
  /** The gate's own state, read for each probe; it throws when the gate does not answer. */
  gateState: (gate: string) => Promise<PreviewGateState>;
  /** False once this release starts no new model call. */
  mayAsk?: () => boolean;
  now?: () => number;
  pause?: (ms: number) => Promise<unknown>;
}>): ReturningCompanies {
  const now = input.now ?? Date.now;
  const pause = input.pause ?? sleep;
  /** The probes under way, by model: debates that look at the same moment share one. */
  const asking = new Map<string, Promise<readonly ProviderProbeObservation[]>>();
  // Opened with the first probe, so a runner that never looks holds no lane for it.
  let lane: DebateCallLane | null = null;
  /** The last probe's turn at each gate, its pause included. */
  const turns = new Map<string, Promise<unknown>>();
  /** One probe at a time through a gate, whoever looks, so that each reads what the one before it did to the gate's counts. */
  const inTurn = <R>(gate: string, probe: () => Promise<R>): Promise<R> => {
    const done = (turns.get(gate) ?? Promise.resolve()).then(probe);
    turns.set(gate, done.catch(() => undefined).then(() => pause(PROBE_PAUSE_MS)));
    return done;
  };

  /** One probe of an AI, recorded once for each of its refs as Start records its own. Empty: it was not asked. */
  const ask = async (ai: MissingAi): Promise<readonly ProviderProbeObservation[]> => {
    const target = input.targets.find((candidate) => candidate.providerRef === ai.providerRef)!;
    const subject = input.subjects.subjectOf(ai.providerRef);
    const { gate } = subject;
    if (gate === null) return [];
    lane ??= input.scheduler.openLane("returning-companies", { perDebate: CALL_CONCURRENCY_LIMITS.perDebateMax, perModelPerDebate: 1 });
    const probes = lane;
    const observed = await inTurn(gate, () => probes.run({ ...subject, priority: "OTHER" }, async () => {
      const state = await input.gateState(gate).catch(() => null);
      return state === null || !takesProbe(gate, state) || input.mayAsk?.() === false ? null : input.observe(target);
    }));
    if (observed === null) return [];
    const rows = ai.targets.map((ref) => Object.freeze({ ...observed, probeEvidenceRef: randomUUID(), providerRef: ref.providerRef, maker: ref.maker }));
    for (const row of rows) await input.probes.record(row);
    return rows;
  };
  const askOnce = (ai: MissingAi): Promise<readonly ProviderProbeObservation[]> => {
    const pending = asking.get(ai.model) ?? ask(ai).finally(() => { asking.delete(ai.model); });
    asking.set(ai.model, pending);
    return pending;
  };

  /** The plan's line-up less the panel's companies: one entry per model, with every ref that serves it. */
  const missingOf = (run: ReturningCompanyPickup): readonly MissingAi[] => {
    if (!receiptIsOneCompany(run.envelopeBasis)) return [];
    const free = parseCostEnvelopeBasis(run.envelopeBasis).shapeV2?.plan === "free";
    const present = new Set(run.panel.map((member) => member.maker));
    return [...new Set(input.seatedModelsOf(run.runId, free) ?? [])].flatMap((model) => {
      const targets = input.targets.filter((target) => target.model === model && !present.has(target.maker));
      const first = targets[0];
      return first === undefined ? [] : [Object.freeze({ providerRef: first.providerRef, maker: first.maker, model, targets })];
    });
  };

  return Object.freeze({
    pickup(run: ReturningCompanyPickup): ReturningCompanyWatch {
      const missing = missingOf(run);
      if (missing.length === 0) return NEVER_LOOKS;
      const back = new Set<string>();
      const dropped = new Set<string>();
      /** The rows this pickup's own looks wrote: the look before is no news for the next one. */
      const own = new Set<string>();
      let looks = 0;
      let lookedAt = now();
      let nextLookAt = Number.NEGATIVE_INFINITY;

      const isNews = (row: ProviderProbeObservation): boolean => row.probedAt.getTime() <= now() && !own.has(row.probeEvidenceRef);
      const isFresh = (row: ProviderProbeObservation): boolean =>
        isNews(row) && now() - row.probedAt.getTime() <= RETURNING_COMPANY_RECORD_FRESH_MS;
      const lookAt = async (ai: MissingAi, known: readonly ProviderProbeObservation[], lookBefore: number): Promise<void> => {
        // The newest of its refs' records: a model is busy or back on all of them.
        const newest = known.filter((row) => ai.targets.some((target) => target.providerRef === row.providerRef && target.maker === row.maker))
          .sort((left, right) => right.probedAt.getTime() - left.probedAt.getTime())[0];
        let row = newest;
        if (newest === undefined || !isFresh(newest)) {
          const asked = await askOnce(ai);
          for (const entry of asked) own.add(entry.probeEvidenceRef);
          // Not asked: what anybody learned since the look before still counts, or a company only others may ask would be missed.
          row = asked[0] ?? (newest !== undefined && newest.probedAt.getTime() >= lookBefore && isNews(newest) ? newest : undefined);
        }
        if (row?.state !== "HEALTHY" || !sameModelAsPinned(row.modelId, ai.model)) return;
        back.add(ai.model);
        logLine("BACK", run.runId, ai.providerRef);
      };
      const look = async (sought: readonly MissingAi[], lookBefore: number): Promise<void> => {
        const known = await input.probes.readLatest(sought.flatMap((ai) => ai.targets.map((target) => target.providerRef)));
        await Promise.all(sought.map((ai) => lookAt(ai, known, lookBefore).catch(() => { logLine("LOOK_FAILED", run.runId, ai.providerRef); })));
      };
      /** An AI the book lets sit out could not be used until the next pickup, so it is neither named nor asked, back or not. */
      const noteDroppedOut = (): void => {
        for (const ai of missing) if (run.sitsOut?.(ai.providerRef) === true) dropped.add(ai.maker);
      };
      const lookIfDue = (): void => {
        const sought = missing.filter((ai) => !back.has(ai.model) && !dropped.has(ai.maker));
        if (sought.length === 0 || now() < nextLookAt) return;
        nextLookAt = now() + RETURNING_COMPANY_WAITS_MS[Math.min(looks, RETURNING_COMPANY_WAITS_MS.length - 1)]!;
        looks += 1;
        const lookBefore = lookedAt;
        lookedAt = now();
        look(sought, lookBefore).catch(() => { logLine("LOOK_FAILED", run.runId, null); });
      };
      const watch: ReturningCompanyWatch = Object.freeze({
        reachableNow(): readonly ReturnedAi[] {
          noteDroppedOut();
          lookIfDue();
          return Object.freeze(missing.filter((ai) => back.has(ai.model) && !dropped.has(ai.maker))
            .map(({ providerRef, maker, model }) => Object.freeze({ providerRef, maker, model })));
        },
        droppedOut(providerRef: string): void {
          const ai = missing.find((candidate) => candidate.targets.some((target) => target.providerRef === providerRef));
          if (ai !== undefined) dropped.add(ai.maker);
        }
      });
      lookIfDue();
      return watch;
    }
  });
}

/**
 * A probe counts among the process's model calls, so an old release does not end under one: for two minutes at most, since one that
 * hangs may take twenty. An answer that comes after the release ended is lost; the gate counts it as not handed over, and goes on.
 */
export async function countedBriefly<R>(calls: Pick<ModelCallCounter, "enter"> | undefined, probe: () => Promise<R>): Promise<R> {
  const leave = calls?.enter() ?? (() => undefined);
  const held = setTimeout(leave, PROBE_HOLDS_RELEASE_MS);
  held.unref();
  try {
    return await probe();
  } finally {
    clearTimeout(held);
    leave();
  }
}

/**
 * The noticing as the runner composes it on the preview (apps/runner/src/main.ts and the practice runner): the Start step's probe,
 * with each model's own controls, sent once (never the pickup's second try after a refusal: a busy AI is asked at the next look),
 * and counted among the process's model calls (`countedBriefly`).
 */
export function composeReturningCompanies(input: Readonly<{
  pool: Pool;
  targets: readonly ProviderDiscoveryTarget[];
  previewGate: PreviewGateSettings;
  seatedModelsOf: RunSeatedModels;
  scheduler: CallScheduler;
  fetch: typeof fetch;
  modelCalls?: Pick<ModelCallCounter, "enter">;
  mayAsk?: () => boolean;
  now?: () => number;
}>): ReturningCompanies {
  const now = input.now ?? Date.now;
  return createReturningCompanies({
    targets: input.targets,
    seatedModelsOf: input.seatedModelsOf,
    probes: new ProviderProbeRepository(input.pool),
    observe: (target) => countedBriefly(input.modelCalls, () => observeProviderTarget({ target, timeoutMs: PREVIEW_GLM_DEADLINE_MS,
      ...previewProbeControls(target), fetchImplementation: input.fetch, clock: () => new Date(now()) })),
    scheduler: input.scheduler,
    subjects: previewCallSubjects(input.previewGate),
    gateState: async (gate) => {
      const socket = previewGateSocket(input.previewGate, gate as PreviewGateName);
      if (socket === undefined) throw new Error("this gate has no socket here");
      return createPreviewGateStateRpcPort({ budget_socket: socket, scope_id: input.previewGate.scope_id }).state();
    },
    ...(input.mayAsk === undefined ? {} : { mayAsk: input.mayAsk }),
    now
  });
}
