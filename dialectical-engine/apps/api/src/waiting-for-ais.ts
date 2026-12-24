import { receiptIsOneCompany } from "@debateai/budget";
import type { DiscoveredPanelMember, ProviderProbeRecord } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { previewModelRow, type PreviewGateName, type PreviewGateState, type PreviewGateStatePort } from "@debateai/providers";
import { assertPreviewBudgetAdmits, type PreviewBudgetGateSettings, type PreviewStoryTier } from "./preview-budget-estimate.js";
import type { AisStanding } from "./ask-room.js";
import { carriedPanelOf } from "./waiting-handover.js";

/**
 * WHETHER THE AIS A WAITING DEBATE OR DIG NEEDS CAN BE REACHED AGAIN, FOUND WITHOUT ASKING ANY AI (migration 0283).
 *
 * A gate counts the calls that never reached its company, and five of them with no answer in between shut it until the Owner opens it by
 * hand. So this looks and never knocks: it reads each gate's own count and state, what is left of each gate's day, and the last health check
 * anyone's debate made of each AI. It sends no health check of its own.
 *
 * An AI is ready when:
 *  - this release asks the same model at the same address;
 *  - its gate is on, its window open, the model allowed, calls left for the day, and nothing counted (or one call counted and the gate left
 *    alone for an hour since: the run's own start is then the try). At two or more only another call's answer, or the Owner, clears it;
 *  - its last health check answered, or none is known. One that did not answer says nothing about now, and an AI that nobody asks would stay
 *    "away" for ever: so after a quiet time it is worth one try, and one waiting run alone makes it by starting. The quiet time grows with
 *    how long the AI has been away, from three minutes to half an hour.
 *
 * A run that starts is asked after by its runner, which checks every AI of its panel once, the ones it could do without too. So no more
 * waiting runs start at once than a gate can lose: with what it has counted and the runs started since its last known check, never more than
 * `WAITING_AIS_RULES.unansweredAtOnce` calls. Each check that comes back makes room for the next run, so a long line starts within a few minutes and no gate
 * is ever shut by it.
 */
export interface WaitingAisPort {
  /** The AIs of these models as this release asks them, for a run admitted without a health check; models with no address are left out. */
  lineUp(models: readonly string[]): readonly DiscoveredPanelMember[];
  /** One look of the waker at the line: what it reads about a gate is read once. */
  pass(gateRoom: PreviewBudgetGateSettings | undefined): WaitingAisPass;
}

/** What a waiting run would run on: its panel, its receipt, its story's size and whether its roles are pinned. */
export type WaitingAisRun = Readonly<{ panel: readonly DiscoveredPanelMember[]; receipt: unknown; storyTier: PreviewStoryTier; rotated: boolean }>;

export interface WaitingAisPass {
  /** GONE: this release cannot run it on its own panel. BUSY: its AIs, or its gates' room for today, are not there now. */
  standing(run: WaitingAisRun): Promise<Exclude<AisStanding, "NOT_LOOKED">>;
  /** Whether AIs of two companies on this panel can be reached, whatever the debate and its gates' room for today. */
  reachable(panel: readonly DiscoveredPanelMember[]): Promise<boolean>;
  /** Whether the room is to look at a run whose AIs are still away as a whole: `reasonAt` is when it last did. */
  wholeLookDue(reasonAt: Date | null): boolean;
  /** The run started: its runner now checks each AI of its panel once. */
  started(run: WaitingAisRun): void;
}

/** The evidence a run admitted without a health check carries: its pickup checks each AI before it asks it anything. */
export const WAITING_PANEL_EVIDENCE = "waiting:not-checked";

export const WAITING_AIS_RULES = Object.freeze({
  /** The quiet time before a try, at least and at most. */
  quietFromMs: 180_000,
  quietToMs: 1_800_000,
  /** A gate that counted one call is left alone this long before a try. */
  countedOnceMs: 3_600_000,
  /** A started run whose check has not come back within this long is not coming (it was set aside before its runner took it). */
  checkForgottenMs: 900_000,
  /** How often the room looks at a run whose AIs are still away, and writes its reason again: well within the reason's own next look. */
  wholeLookMs: 600_000,
  /** The most unanswered calls the waiting line may leave at a gate that shuts at five. */
  unansweredAtOnce: 3
});

/** An address a company is asked at: the runner's own three facts of a target. */
export type AiAddress = Readonly<{ providerRef: string; maker: string; model: string }>;

type AiEvidence = Readonly<{ kind: "ANSWERED" | "TRY" | "AWAY" }>;

export function createWaitingAis(input: Readonly<{
  addresses: readonly AiAddress[];
  gates: Readonly<Partial<Record<PreviewGateName, Pick<PreviewGateStatePort, "state">>>>;
  readLatest: (providerRefs: readonly string[]) => Promise<readonly ProviderProbeRecord[]>;
  clock?: () => Date;
}>): WaitingAisPort {
  const clock = input.clock ?? (() => new Date());
  const gateOf = (model: string): PreviewGateName | null => previewModelRow(model)?.provider ?? null;
  /** Since when each address did not answer, as this process saw it: its first failed check after its last answer. */
  const awaySince = new Map<string, number>();
  /** When a run was started on each address, while its check has not come back. */
  const startedOn = new Map<string, readonly number[]>();
  /** Since when each gate that counted one call was left alone. */
  const countedSince = new Map<PreviewGateName, number>();

  const lineUp = (models: readonly string[]): readonly DiscoveredPanelMember[] => {
    const probedAt = clock().toISOString();
    return Object.freeze(models.flatMap((model) => {
      const address = input.addresses.find((entry) => entry.model === model);
      return address === undefined ? [] : [Object.freeze({ provider_ref: address.providerRef, maker: address.maker, model_id: address.model,
        probe_evidence_ref: WAITING_PANEL_EVIDENCE, probed_at: probedAt })];
    }));
  };

  const gateLets = (gate: PreviewGateName, model: string, state: PreviewGateState | null): boolean => {
    if (state === null || state.provider !== gate || state.state !== "active" || !state.windowOpen || !state.enabledModels.includes(model)
      || state.counts.today_posts >= state.counts.max_paid_posts_per_day) return false;
    const counted = state.counts.unsent_streak;
    if (counted !== 1) {
      countedSince.delete(gate);
      return counted === 0;
    }
    const since = countedSince.get(gate);
    if (since === undefined) countedSince.set(gate, clock().getTime());
    return since !== undefined && clock().getTime() - since >= WAITING_AIS_RULES.countedOnceMs;
  };

  const evidenceOf = (ref: string, latest: ProviderProbeRecord | undefined, state: PreviewGateState | null): AiEvidence => {
    const now = clock().getTime();
    const checkedAt = latest?.probedAt.getTime() ?? 0;
    // A gate opened again after the last check: what that check met is over.
    const openedAfter = state !== null && state.activatedAt !== null && Date.parse(state.activatedAt) > checkedAt;
    if (latest === undefined || latest.state === "HEALTHY" || openedAfter) {
      awaySince.delete(ref);
      return { kind: "ANSWERED" };
    }
    const since = awaySince.get(ref) ?? checkedAt;
    awaySince.set(ref, since);
    if (startedOn.has(ref)) return { kind: "AWAY" };
    const quiet = Math.min(WAITING_AIS_RULES.quietToMs, Math.max(WAITING_AIS_RULES.quietFromMs, checkedAt - since));
    return { kind: now - checkedAt >= quiet ? "TRY" : "AWAY" };
  };

  return Object.freeze({
    lineUp,
    pass(gateRoom: PreviewBudgetGateSettings | undefined): WaitingAisPass {
      const states = new Map<PreviewGateName, Promise<PreviewGateState | null>>();
      const stateOf = (gate: PreviewGateName): Promise<PreviewGateState | null> => {
        const known = states.get(gate);
        if (known !== undefined) return known;
        const read = (async () => { try { return await input.gates[gate]?.state() ?? null; } catch { return null; } })();
        states.set(gate, read);
        return read;
      };
      const checks = new Map<string, Promise<ProviderProbeRecord | undefined>>();
      const checkOf = (ref: string): Promise<ProviderProbeRecord | undefined> => {
        const known = checks.get(ref);
        if (known !== undefined) return known;
        const read = input.readLatest([ref]).then((rows) => rows.find((row) => row.providerRef === ref));
        checks.set(ref, read);
        return read;
      };
      const remaining = gateRoom === undefined ? undefined : onceEach(gateRoom.remaining);
      const evidence = async (member: DiscoveredPanelMember): Promise<AiEvidence> => {
        const gate = gateOf(member.model_id);
        if (gate === null) return { kind: "AWAY" };
        const state = await stateOf(gate);
        return gateLets(gate, member.model_id, state) ? evidenceOf(member.provider_ref, await checkOf(member.provider_ref), state) : { kind: "AWAY" };
      };
      /** Whether every gate of the panel can lose the checks this run's start sends, beside those already out. */
      const gatesCanLose = async (panel: readonly DiscoveredPanelMember[]): Promise<boolean> => {
        for (const [ref, starts] of [...startedOn]) {
          const checkedAt = (await checkOf(ref))?.probedAt.getTime() ?? 0;
          const out = starts.filter((at) => at >= checkedAt && clock().getTime() - at < WAITING_AIS_RULES.checkForgottenMs);
          if (out.length === 0) startedOn.delete(ref); else startedOn.set(ref, Object.freeze(out));
        }
        const gateOfRef = (ref: string): PreviewGateName | null => gateOf(input.addresses.find((address) => address.providerRef === ref)?.model ?? "");
        for (const gate of new Set(panel.map((member) => gateOf(member.model_id)))) {
          const state = gate === null ? null : await stateOf(gate);
          // A gate that is shut or does not answer sends nothing on, and counts nothing.
          if (state === null || state.state !== "active" || !state.windowOpen) continue;
          const out = state.counts.unsent_streak + [...startedOn].reduce((sum, [ref, starts]) => sum + (gateOfRef(ref) === gate ? starts.length : 0), 0);
          const more = panel.filter((member) => gateOf(member.model_id) === gate).length;
          if (out > 0 && out + more > WAITING_AIS_RULES.unansweredAtOnce) return false;
        }
        return true;
      };
      /** The members the run can count on: those that answered, with the ones worth a try only where it needs them; null: too few companies. */
      const seatedOf = async (panel: readonly DiscoveredPanelMember[], needed: 1 | 2): Promise<readonly DiscoveredPanelMember[] | null> => {
        if (!await gatesCanLose(panel)) return null;
        const looked = await Promise.all(panel.map(async (member) => ({ member, evidence: await evidence(member) })));
        const companies = (members: readonly DiscoveredPanelMember[]): number => new Set(members.map((member) => member.maker)).size;
        const answered = looked.filter((entry) => entry.evidence.kind === "ANSWERED").map((entry) => entry.member);
        if (companies(answered) >= needed) return answered;
        const withTries = looked.filter((entry) => entry.evidence.kind !== "AWAY").map((entry) => entry.member);
        return companies(withTries) >= needed ? withTries : null;
      };
      return Object.freeze({
        async reachable(panel: readonly DiscoveredPanelMember[]): Promise<boolean> {
          return await seatedOf(panel, 2) !== null;
        },
        async standing(run: WaitingAisRun): Promise<Exclude<AisStanding, "NOT_LOOKED">> {
          const panel = carriedPanelOf(run, input.addresses.map((address) => ({ model_id: address.model, provider_ref: address.providerRef })));
          if (panel === null) return "GONE";
          const seated = await seatedOf(panel, receiptIsOneCompany(run.receipt) ? 1 : 2);
          if (seated === null) return "BUSY";
          try {
            await assertPreviewBudgetAdmits(gateRoom === undefined ? undefined : { ...gateRoom, remaining: remaining! }, {
              basis: run.receipt as Readonly<Record<string, unknown>>, panel: seated, storyTier: run.storyTier, rotated: run.rotated
            }, clock);
          } catch (error) {
            if (error instanceof TypedDomainError) return "BUSY";
            throw error;
          }
          return "READY";
        },
        wholeLookDue(reasonAt: Date | null): boolean {
          return reasonAt === null || clock().getTime() - reasonAt.getTime() >= WAITING_AIS_RULES.wholeLookMs;
        },
        started(run: WaitingAisRun): void {
          const at = clock().getTime();
          for (const { provider_ref: ref } of run.panel) startedOn.set(ref, Object.freeze([...startedOn.get(ref) ?? [], at]));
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
