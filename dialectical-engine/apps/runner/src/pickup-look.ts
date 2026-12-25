// apps/runner/src/pickup-look.ts
/**
 * WHO IS PRESENT WHEN A DEBATE IS PICKED UP, and what follows when too few are. The look asks each AI of the debate's panel one small
 * question and says who is there and who is not. The rules then compare the companies that are there with the companies the debate needs.
 *
 * The look builds nothing for the run: who is present is known before the run lays its own gateways over its AIs.
 */
import { randomUUID } from "node:crypto";
import type { DiscoveredPanelMember, ProviderProbeRepository } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { sameModelAsPinned } from "@debateai/providers";
import { backInLineStop, GONE_AT_PICKUP, NEVER_ASKED_AGAIN, unresolvedAtPickup, type BackInLine } from "./back-in-line.js";
import type { CompaniesAway, CompaniesAwayMoment } from "./companies-away.js";
import type { WalkingSkeletonSettings } from "./index.js";
import { DEBATE_DELETED, debateStillThere } from "./own-company-checks.js";
import type { DebateStays } from "./pickup-checks.js";

/** One small call of the pickup, for a debate that is still there: once its person deleted it no AI is asked, and the pickup ends. */
export type AskedAtPickup = <T>(providerRef: string, ask: (stays: DebateStays) => Promise<T>) => Promise<T>;

export function askedAtPickupOf(stays: DebateStays): AskedAtPickup {
  return async <T>(providerRef: string, ask: (stays: DebateStays) => Promise<T>): Promise<T> => {
    await debateStillThere(stays, providerRef);
    const seen = await ask(stays);
    // Deleted while this AI was asked: the next one is not. An answer that came stands when this cannot be read.
    await debateStillThere(() => stays().catch(() => true), providerRef);
    return seen;
  };
}

export const debateGone = (error: unknown): boolean => error instanceof TypedDomainError && error.code === DEBATE_DELETED;

/** An AI of the panel that is not there, and why. */
export type AbsentAtPickup = Readonly<{ member: DiscoveredPanelMember; failureCode: string }>;

/** The panel's AIs in the panel's order: those that are there, and those that are not. */
export type PanelLook = Readonly<{ present: readonly DiscoveredPanelMember[]; absent: readonly AbsentAtPickup[] }>;

export async function lookAtPanel(input: Readonly<{
  panel: readonly DiscoveredPanelMember[];
  /** Whether this release has an address for the AI. */
  hasGateway: (providerRef: string) => boolean;
  settings: Pick<WalkingSkeletonSettings, "claimTimeProbe" | "pickupChecks">;
  askedAtPickup: AskedAtPickup;
  stays: DebateStays;
  probes: Pick<ProviderProbeRepository, "record">;
}>): Promise<PanelLook> {
  const { panel, hasGateway, settings, askedAtPickup, stays, probes } = input;
  const present: DiscoveredPanelMember[] = [];
  const absent: AbsentAtPickup[] = [];
  const panelChecks = settings.pickupChecks === undefined ? null : await settings.pickupChecks.panel(
    panel.map((member) => member.provider_ref).filter((ref) => hasGateway(ref)), stays);
  // Deleted while its AIs were asked: the pickup ends. Answers that came stand when this cannot be read.
  if (panelChecks !== null) await debateStillThere(() => stays().catch(() => true), panel.map((member) => member.provider_ref).join(","));
  for (const member of panel) {
    const configured = hasGateway(member.provider_ref);
    let notAsked = false;
    let state: "HEALTHY" | "ABSENT" = configured ? "HEALTHY" : "ABSENT";
    let modelId: string | null = configured ? member.model_id : null;
    let failureCode: string | null = configured ? null : unresolvedAtPickup(member.model_id);
    if (configured && settings.claimTimeProbe !== undefined) {
      try {
        const panelCheck = panelChecks?.get(member.provider_ref);
        const probe = panelCheck ?? await askedAtPickup(member.provider_ref, (there) => settings.claimTimeProbe!(member, there));
        notAsked = panelCheck?.notAsked === true;
        state = probe.state;
        modelId = probe.modelId;
        failureCode = probe.failureCode;
        // The pinned model under a stamped name keeps its seat; any other model does not (`sameModelAsPinned`, the gateway's rule).
        if (state === "HEALTHY" && !sameModelAsPinned(modelId, member.model_id)) {
          state = "ABSENT";
          modelId = null;
          failureCode = "CLAIM_MODEL_IDENTITY_CHANGED";
        }
      } catch (error) {
        if (debateGone(error)) throw error;
        state = "ABSENT";
        modelId = null;
        failureCode = error instanceof TypedDomainError ? error.code : "CLAIM_PROVIDER_PROBE_FAILED";
      }
    }
    if (state === "ABSENT") {
      const resolvedFailureCode = failureCode ?? "CLAIM_PROVIDER_ABSENT";
      // An AI that was not asked is out of this debate, and its last check stays what it was.
      if (!notAsked) {
        await probes.record({
          probeEvidenceRef: randomUUID(),
          providerRef: member.provider_ref,
          maker: member.maker,
          state: "ABSENT",
          modelId: null,
          failureCode: resolvedFailureCode,
          probedAt: new Date()
        });
      }
      absent.push(Object.freeze({ member, failureCode: resolvedFailureCode }));
      continue;
    }
    if (settings.claimTimeProbe !== undefined) {
      await probes.record({
        probeEvidenceRef: randomUUID(),
        providerRef: member.provider_ref,
        maker: member.maker,
        state: "HEALTHY",
        modelId,
        failureCode: null,
        probedAt: new Date()
      });
    }
    present.push(member);
  }
  return Object.freeze({ present: Object.freeze(present), absent: Object.freeze(absent) });
}

const companiesOf = (members: readonly Readonly<{ maker: string }>[]): number => new Set(members.map((member) => member.maker)).size;

export type CompaniesAtPickup = Readonly<{
  panel: readonly Readonly<{ maker: string }>[];
  /** The AIs that are there. */
  present: readonly Readonly<{ maker: string }>[];
  absent: readonly AbsentAtPickup[];
  /** Under a scorecard's assignment: how many debater seats it has. Null: the debate's panel argues it. */
  assignedSeats: number | null;
  /** The debate was admitted as one company's. */
  oneCompany: boolean;
  /** Absent: this deployment has no line to go back to. Resolves true once the debate is back in its place. */
  returnToLine?: () => ReturnType<BackInLine["returnToLine"]>;
  /** Whether any AI was already asked for this debate, by this copy or an earlier one. */
  anyAiAsked: () => Promise<boolean>;
  /** Records the debate as failed for good because none of its AIs is there. */
  recordNobodyThere: () => Promise<unknown>;
  companiesAway: CompaniesAway;
}>;

/** What a debate with too few companies at its pickup ends with, below. Null: there are enough, and the pickup goes on at once. */
export function tooFewCompaniesAtPickup(input: CompaniesAtPickup): Promise<void> | null {
  const { panel, present, absent, assignedSeats, oneCompany } = input;
  // No two debater seats of an assignment are one company's.
  const companiesAdmitted = assignedSeats ?? companiesOf(panel);
  const companiesLeft = assignedSeats === null ? companiesOf(present) : present.length;
  const companiesNeeded = oneCompany || companiesAdmitted === 1 ? 1 : 2;
  if (companiesLeft >= companiesNeeded) return null;
  return endWithTooFewCompanies({ present, absent, companiesAdmitted, companiesLeft, companiesNeeded, input });
}

async function endWithTooFewCompanies({ present, absent, companiesAdmitted, companiesLeft, companiesNeeded, input }: Readonly<{
  present: CompaniesAtPickup["present"]; absent: CompaniesAtPickup["absent"]; companiesAdmitted: number; companiesLeft: number;
  companiesNeeded: number; input: CompaniesAtPickup;
}>): Promise<void> {
  const { oneCompany } = input;
  const enough = async (moment: CompaniesAwayMoment): Promise<void> => {
    const asked = input.companiesAway.ensureEnough(moment);
    if (asked !== null) await asked;
  };
  /**
   * TOO FEW COMPANIES AT THE FIRST PICKUP, AND THEY MAY COME BACK. The line started this debate and its AIs could not be reached after all.
   * Nothing was asked yet, so where the missing AIs were only not reached (or not asked, to spare their gate) it goes back to its place and
   * starts by itself later. An AI this release has no more, or that is another model now, does not come back: without enough others the
   * debate is stopped below.
   */
  if (input.returnToLine !== undefined) {
    const mayComeBack = companiesOf([...present, ...absent.filter((gone) => !GONE_AT_PICKUP.has(gone.failureCode)).map((gone) => gone.member)]);
    if (mayComeBack >= companiesNeeded && !(await input.anyAiAsked()) && await input.returnToLine()) throw backInLineStop();
  }
  /**
   * TOO FEW COMPANIES, FOR GOOD. The debate keeps the AIs it was admitted with, so where the missing ones are never asked again
   * (NEVER_ASKED_AGAIN) no retry and no Continue can ever finish it. It is set aside with the whole quota given back (the task's catch,
   * COMPANY_NO_LONGER_ASKED); what it already found stays on its page. A debate with one company left at its first pickup keeps the stop
   * below, which gives the quota back too. An AI that is only away, or that the server's own list lacks today, may be there next time.
   */
  const couldBeAsked = companiesOf([...present, ...absent.filter((gone) => gone.failureCode !== NEVER_ASKED_AGAIN).map((gone) => gone.member)]);
  if (couldBeAsked < companiesNeeded && (companiesLeft === 0 || await input.anyAiAsked())) {
    await enough(companiesLeft === 0 ? "PICKUP_NOBODY" : "LATER_PICKUP");
    throw new TypedDomainError("COMPANY_NO_LONGER_ASKED", "Too few of the debate's companies may still be asked");
  }
  if (present.length === 0) {
    await enough("PICKUP_NOBODY");
    // J26(b): this refusal is TERMINAL for the work item, for the same reason
    // the sealed-role refusal is — every pinned provider being absent is
    // a condition only a deployment change can fix, so leaving the item
    // CLAIMED hands it to the reaper to retry against an unchanged world.
    // MEASURED, not assumed: before this line the item was left CLAIMED with a
    // null terminal_reason, which the all-absent arm now pins.
    await input.recordNobodyThere();
    throw new TypedDomainError(
      "RUN_DISCOVERED_PANEL_EMPTY_AT_CLAIM",
      "Every provider pinned at ask time was absent when the runner claimed the work item"
    );
  }
  /**
   * ONE COMPANY LEFT AT THE FIRST PICKUP. A debate admitted with several companies, with paths or without (its stored panel's
   * companies; under a scorecard's assignment its debater seats, no two of one company), whose members that passed the look above are
   * all of one company (companies counted, so two models of one company are one; a seat its runner-up saved is that runner-up's) is
   * stopped here, before any AI is asked: the person was never told it would run on one company's AIs. It is set aside with a
   * waiver (the task's catch, ONE_COMPANY_AT_PICKUP), so none of their quota is counted, and they ask again. Only at the first
   * pickup: a debate with any AI call on its record (an earlier copy's, answered or not) stops the other way, below. Every member
   * absent was refused above, as before. No retry, no AI call.
   *
   * ONE COMPANY LEFT AT A LATER PICKUP. The same debate, with an AI call on its record (its server restarted, its automatic retry or
   * the person's Continue picked it up again), never ends as one company's lone answer: it stops here as a failure of ours
   * (ONE_COMPANY_LEFT_LATER), before any AI is asked and before anything it saved is set aside. The task parks it for its one automatic
   * retry, and a second stop is FAILED with Continue offered, so a copy that finds the other companies back goes on from what was
   * saved, each call already answered replayed and never bought twice.
   */
  if (!oneCompany && companiesAdmitted > 1 && companiesLeft === 1) {
    if (!(await input.anyAiAsked())) {
      await enough("FIRST_PICKUP");
      throw new TypedDomainError("ONE_COMPANY_AT_PICKUP", "Only one company's AIs were left when the debate was first picked up");
    }
    await enough("LATER_PICKUP");
    throw new TypedDomainError("ONE_COMPANY_LEFT_LATER", "Only one company's AIs were left when the debate was picked up again");
  }
}
