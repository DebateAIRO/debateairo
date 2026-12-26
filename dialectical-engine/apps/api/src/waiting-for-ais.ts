import { receiptIsOneCompany } from "@debateai/budget";
import type { DiscoveredPanelMember, ProviderProbeRecord } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { gateMayBeAsked, gatesClearTheirCounts, modelKeptFromText, previewModelRow, PROVIDER_PROBE_GATE_UNAVAILABLE, PROVIDER_PROBE_UNBILLED_REFUSAL, type PreviewGateName, type PreviewGateState, type PreviewGateStatePort } from "@debateai/providers";
import { assertPreviewBudgetAdmits, type PreviewBudgetGateSettings, type PreviewStoryTier } from "./preview-budget-estimate.js";
import type { AisStanding } from "./ask-room.js";
import { carriedPanelOf } from "./waiting-handover.js";

/**
 * WHETHER THE AIS A WAITING DEBATE OR DIG NEEDS CAN BE REACHED AGAIN, FOUND WITHOUT ASKING ANY AI (migration 0294).
 *
 * A gate counts the calls that never reached its company, and five of them with no answer in between shut it. So this looks and never
 * knocks: it reads each gate's own count and state, what is left of each gate's day, and the stored health checks. It sends nothing, and
 * keeps nothing in memory: a restart, or a second process, sees the same.
 *
 * The gate tests its company, a waiting debate never does. A gate that counts anything is left alone; its own small call, soon after the
 * failure and then every few minutes, brings the count back to none once the company answers. A gate program that does not make that call
 * at a low count could leave a debate in line for ever, since nobody else would ask: so where a gate that answers does not say it does,
 * no debate is offered to wait for AIs, and the line starts its debates without this look (`offered`, `inUse`).
 *
 * An AI can be counted on when this release asks the same model at the same address, its gate is on, its window open, the model allowed,
 * calls left for the day and nothing counted, and its last health check answered, or none is known.
 * An AI whose last check did not answer is worth a try once it was left alone for a while: from three minutes to half an hour, longer the
 * longer it has been away. Where the check was never sent, never reached the company, or was turned away unpaid, and the gate says the
 * company answered a call since, three minutes are enough however long the spell was. A run that
 * needs one starts as a try (TRY), one on the whole site at a time: the room counts, under the lock of every start, the runs that started
 * from the line and have not asked an AI yet. All others start in one look.
 */
export interface WaitingAisPort {
  /** The AIs of these models as this release asks them, for a run admitted without a health check; models with no address are left out. */
  lineUp(models: readonly string[]): readonly DiscoveredPanelMember[];
  /** Whether a question may take a place in line to wait for AIs: every gate that answers clears its own count, and one does. */
  offered(): Promise<boolean>;
  /** One look of the waker at the line: what it reads about a gate is read once. */
  pass(gateRoom: PreviewBudgetGateSettings | undefined): WaitingAisPass;
}

/** What a waiting run would run on: its panel, its receipt, its story's size and whether its roles are pinned. */
export type WaitingAisRun = Readonly<{ panel: readonly DiscoveredPanelMember[]; receipt: unknown; storyTier: PreviewStoryTier; rotated: boolean }>;

export interface WaitingAisPass {
  /** False: a gate that answers does not clear its own count, so the line starts its runs without this look. */
  inUse(): Promise<boolean>;
  /** GONE: this release cannot run it on its own panel. BUSY: its AIs, or its gates' room for today, are not there now. TRY: one of the AIs it needs did not answer last time. */
  standing(run: WaitingAisRun): Promise<Exclude<AisStanding, "NOT_LOOKED">>;
  /** Whether AIs of two companies on this panel can be asked, whatever the debate and its gates' room for today. */
  reachable(panel: readonly DiscoveredPanelMember[]): Promise<boolean>;
  /** Whether the room is to look at a run whose AIs are still away as a whole: `reasonAt` is when it last did. */
  wholeLookDue(reasonAt: Date | null): boolean;
}

/** The evidence a run admitted without a health check carries: its pickup checks each AI before it asks it anything. */
export const WAITING_PANEL_EVIDENCE = "waiting:not-checked";

export const WAITING_AIS_RULES = Object.freeze({
  /** How long an AI that did not answer is left alone before a try, at least and at most. */
  quietFromMs: 180_000,
  quietToMs: 1_800_000,
  /** How often the room looks at a run whose AIs are still away, and writes its reason again: well within the reason's own next look. */
  wholeLookMs: 600_000
});

/** The checks whose failure says nothing of the AI itself: not sent, never at its company, or turned away unpaid. */
const NOTHING_SAID_OF_THE_AI: ReadonlySet<string | null> = new Set([PROVIDER_PROBE_GATE_UNAVAILABLE, PROVIDER_PROBE_UNBILLED_REFUSAL]);

/** An address a company is asked at: the runner's own three facts of a target. */
export type AiAddress = Readonly<{ providerRef: string; maker: string; model: string }>;

type AiEvidence = "ANSWERED" | "TRY" | "AWAY";
type GateStates = (gate: PreviewGateName) => Promise<PreviewGateState | null>;

export function createWaitingAis(input: Readonly<{
  addresses: readonly AiAddress[];
  /** Each gate's state with what it says of its own calls (`gateStatePortsOf` with `details`). */
  gates: Readonly<Partial<Record<PreviewGateName, Pick<PreviewGateStatePort, "state">>>>;
  readLatest: (providerRefs: readonly string[]) => Promise<readonly ProviderProbeRecord[]>;
  /** When the AI's checks began to fail: its first failed one after its last answered one; null when its last one answered. */
  readAbsentSince: (providerRef: string) => Promise<Date | null>;
  clock?: () => Date;
}>): WaitingAisPort {
  const clock = input.clock ?? (() => new Date());
  // An AI whose company the public Provider Register does not list is never asked, so no debate waits for it: a debate goes on with its
  // others, and one with too few others cannot run in this release.
  const addresses = input.addresses.filter((address) => !modelKeptFromText(address.model));
  const gateOf = (model: string): PreviewGateName | null => previewModelRow(model)?.provider ?? null;

  /** Each gate read once; null: it does not answer. */
  const readOnce = (): GateStates => {
    const states = new Map<PreviewGateName, Promise<PreviewGateState | null>>();
    return (gate) => {
      const known = states.get(gate);
      if (known !== undefined) return known;
      const read = (async () => { try { return await input.gates[gate]?.state() ?? null; } catch { return null; } })();
      states.set(gate, read);
      return read;
    };
  };
  const clearing = async (stateOf: GateStates): Promise<ReturnType<typeof gatesClearTheirCounts>> =>
    gatesClearTheirCounts(await Promise.all((Object.keys(input.gates) as PreviewGateName[]).filter(gateMayBeAsked).map(stateOf)));

  const lineUp = (models: readonly string[]): readonly DiscoveredPanelMember[] => {
    const probedAt = clock().toISOString();
    return Object.freeze(models.flatMap((model) => {
      const address = addresses.find((entry) => entry.model === model);
      return address === undefined ? [] : [Object.freeze({ provider_ref: address.providerRef, maker: address.maker, model_id: address.model,
        probe_evidence_ref: WAITING_PANEL_EVIDENCE, probed_at: probedAt })];
    }));
  };

  const gateLets = (gate: PreviewGateName, model: string, state: PreviewGateState | null): state is PreviewGateState =>
    state !== null && state.provider === gate && state.state === "active" && state.windowOpen && state.enabledModels.includes(model)
      && state.counts.today_posts < state.counts.max_paid_posts_per_day && state.counts.unsent_streak === 0;

  const evidenceOf = async (latest: ProviderProbeRecord | undefined, state: PreviewGateState): Promise<AiEvidence> => {
    if (latest === undefined || latest.state === "HEALTHY") return "ANSWERED";
    const checkedAt = latest.probedAt.getTime();
    // A gate opened again after the last check: what that check met may be over, and one run finds out.
    if (state.activatedAt !== null && Date.parse(state.activatedAt) > checkedAt) return "TRY";
    const answeredAt = state.trials?.lastAnsweredAt ?? null;
    const companyIsBack = NOTHING_SAID_OF_THE_AI.has(latest.failureCode) && answeredAt !== null && Date.parse(answeredAt) > checkedAt;
    const since = companyIsBack ? checkedAt : (await input.readAbsentSince(latest.providerRef))?.getTime() ?? checkedAt;
    const quiet = Math.min(WAITING_AIS_RULES.quietToMs, Math.max(WAITING_AIS_RULES.quietFromMs, checkedAt - since));
    return clock().getTime() - checkedAt >= quiet ? "TRY" : "AWAY";
  };

  return Object.freeze({
    lineUp,
    offered: async () => await clearing(readOnce()) === "YES",
    pass(gateRoom: PreviewBudgetGateSettings | undefined): WaitingAisPass {
      const stateOf = readOnce();
      const seen = new Map<string, Promise<AiEvidence>>();
      const evidence = (member: DiscoveredPanelMember): Promise<AiEvidence> => {
        const known = seen.get(member.provider_ref);
        if (known !== undefined) return known;
        const found = (async (): Promise<AiEvidence> => {
          const gate = gateOf(member.model_id);
          if (gate === null || modelKeptFromText(member.model_id)) return "AWAY";
          const state = await stateOf(gate);
          if (!gateLets(gate, member.model_id, state)) return "AWAY";
          return evidenceOf((await input.readLatest([member.provider_ref])).find((row) => row.providerRef === member.provider_ref), state);
        })();
        seen.set(member.provider_ref, found);
        return found;
      };
      const remaining = gateRoom === undefined ? undefined : onceEach(gateRoom.remaining);
      /** The members the run can count on, those worth a try only where it needs them (`tries`); null: too few companies. */
      const seatedOf = async (panel: readonly DiscoveredPanelMember[], needed: 1 | 2): Promise<Readonly<{ members: readonly DiscoveredPanelMember[]; tries: boolean }> | null> => {
        const looked = await Promise.all(panel.map(async (member) => ({ member, evidence: await evidence(member) })));
        const companies = (members: readonly DiscoveredPanelMember[]): number => new Set(members.map((member) => member.maker)).size;
        const answered = looked.filter((entry) => entry.evidence === "ANSWERED").map((entry) => entry.member);
        if (companies(answered) >= needed) return { members: answered, tries: false };
        const withTries = looked.filter((entry) => entry.evidence !== "AWAY").map((entry) => entry.member);
        return companies(withTries) >= needed ? { members: withTries, tries: true } : null;
      };
      return Object.freeze({
        inUse: async () => await clearing(stateOf) !== "NO",
        async reachable(panel: readonly DiscoveredPanelMember[]): Promise<boolean> {
          return await seatedOf(panel, 2) !== null;
        },
        async standing(run: WaitingAisRun): Promise<Exclude<AisStanding, "NOT_LOOKED">> {
          const panel = carriedPanelOf(run, addresses.map((address) => ({ model_id: address.model, provider_ref: address.providerRef })));
          if (panel === null) return "GONE";
          const seated = await seatedOf(panel, receiptIsOneCompany(run.receipt) ? 1 : 2);
          if (seated === null) return "BUSY";
          try {
            await assertPreviewBudgetAdmits(gateRoom === undefined ? undefined : { ...gateRoom, remaining: remaining! }, {
              basis: run.receipt as Readonly<Record<string, unknown>>, panel: seated.members, storyTier: run.storyTier, rotated: run.rotated
            }, clock);
          } catch (error) {
            if (error instanceof TypedDomainError) return "BUSY";
            throw error;
          }
          return seated.tries ? "TRY" : "READY";
        },
        wholeLookDue(reasonAt: Date | null): boolean {
          return reasonAt === null || clock().getTime() - reasonAt.getTime() >= WAITING_AIS_RULES.wholeLookMs;
        }
      });
    }
  });
}

/** Each gate's `/remaining` asked once in a pass. */
function onceEach(ports: PreviewBudgetGateSettings["remaining"]): PreviewBudgetGateSettings["remaining"] {
  return Object.freeze(Object.fromEntries(Object.entries(ports).map(([gate, port]) => {
    let read: ReturnType<typeof port> | undefined;
    return [gate, (signal?: AbortSignal) => read ??= port(signal)];
  })));
}
