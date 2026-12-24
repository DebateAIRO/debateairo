import { parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import type { DiscoveredPanelMember, Pool } from "@debateai/db";
import { exhaustive } from "@debateai/kernel";
import type { PlanId } from "@debateai/register";
import { planReadmission } from "./readmission.js";

/**
 * A WAITING RUN ACROSS AN UPLOAD, ON THE SAME RUN (migration 0279). A debate or a dig that waited in line while the site was uploaded was
 * admitted by the release before. The new release starts that same run (`AskRoom.startWaiting`'s HAND_OVER), so everything stored about it
 * is there: a dig's link, picks and place, its copy of a public page, the small charges made before it started, the figure it was asked
 * with. Before that, this decides without asking any AI and without writing anything whether the run can go on in this release:
 *
 *   ASK_AGAIN    this version no longer offers a choice the person made: the re-admission's own rule (`planReadmission`, steps 1 to 3), asked
 *                with an evaluation that probes nothing. The run is closed (CHOICE_UNAVAILABLE).
 *   NOT_CARRIED  the run as it was admitted cannot run here: its receipt is one this release does not run, or too few of the AIs on its
 *                panel are still offered (AIs of two companies, or of one for a debate its person started on one company's AIs). A debate is
 *                then re-admitted as a new run, as before 0279, on this release's own AIs. A dig is not: a new run would be no dig.
 *   HAND_OVER    it starts here. An offered AI that is busy at that moment is the pickup's to see, as for a run that never met an upload.
 */
export type WaitingHandoverPlan =
  | Readonly<{ kind: "HAND_OVER"; planId: PlanId | null }>
  /** `code`: `planReadmission`'s, for the operator's log. */
  | Readonly<{ kind: "ASK_AGAIN"; code?: string }>
  | Readonly<{ kind: "NOT_CARRIED" }>
  | Readonly<{ kind: "NOT_NOW"; code: string }>;

/** What the run was admitted with and keeps: its panel and its receipt (core.run, written once). */
export type WaitingRunAdmission = Readonly<{ panel: readonly DiscoveredPanelMember[]; receipt: unknown;
  /** Its story's size and whether its roles are pinned: what the gates' room for it is counted with. */
  storyTier: "low" | "medium" | "high"; rotated: boolean;
  dig: boolean }>;
/** An AI this release seats: its model and, where the site keeps them, the address a runner asks it at. */
export type OfferedAi = Readonly<{ model_id: string; provider_ref?: string }>;

export async function readWaitingRunAdmission(pool: Pick<Pool, "query">, runId: string): Promise<WaitingRunAdmission | null> {
  const row = (await pool.query<{ panel: DiscoveredPanelMember[]; receipt: unknown; story_tier: "low" | "medium" | "high"; rotated: boolean; dig: boolean }>(
    `SELECT run.discovered_panel AS panel, run.envelope_basis AS receipt, run.composition_budget_tier AS story_tier,
       EXISTS (SELECT 1 FROM core.run_role_rotation AS pinned WHERE pinned.run_id = run.run_id) AS rotated,
       identity.read_waiting_dig(run.run_id) IS NOT NULL AS dig
     FROM core.run AS run WHERE run.run_id = $1`, [runId])).rows[0];
  return row === undefined ? null : Object.freeze({ panel: Object.freeze(row.panel), receipt: row.receipt, storyTier: row.story_tier, rotated: row.rotated,
    dig: row.dig });
}

/** The release keys 0143's record takes; a site without releases (a local one) hands nothing over. */
const HANDOVER_RELEASE_KEY = /^r[1-9][0-9]*-[0-9a-f]{12}$/u;

export function releaseTakesHandovers(releaseKey: string): boolean {
  return HANDOVER_RELEASE_KEY.test(releaseKey);
}

/**
 * The members of the run's panel this release still offers for its plan, or null when the run as admitted cannot run here. A member counts
 * only with the same model at the same address: the runner asks it at the address the run stores.
 */
export function carriedPanelOf(admission: Pick<WaitingRunAdmission, "panel" | "receipt">, offered: readonly OfferedAi[]): readonly DiscoveredPanelMember[] | null {
  try {
    // The runner's own reading of the receipt at pickup: one it refuses, or one without an engine, would be stopped there.
    parseCostEnvelopeBasis(admission.receipt);
  } catch {
    return null;
  }
  if ((admission.receipt as Readonly<Record<string, unknown>>).engine === undefined) return null;
  const carried = admission.panel.filter((member) => offered.some((ai) => ai.model_id === member.model_id
    && (ai.provider_ref === undefined || ai.provider_ref === member.provider_ref)));
  const companies = new Set(carried.map((member) => member.maker)).size;
  return companies >= (receiptIsOneCompany(admission.receipt) ? 1 : 2) ? Object.freeze(carried) : null;
}

/**
 * `offered`: the AIs this release's plan seats, for the run's tier. `evaluate`: the re-admission's evaluation over the carried panel,
 * without discovery, probe, day's envelope or gate budget (`evaluateCarriedRun`), so only what this version refuses for good is seen.
 */
export async function planWaitingHandover(input: Omit<Parameters<typeof planReadmission>[0], "evaluate" | "oneCompanySigned"> & Readonly<{
  admission: WaitingRunAdmission;
  offered: readonly OfferedAi[];
  evaluate: (panel: readonly DiscoveredPanelMember[], oneCompany: boolean) => Parameters<typeof planReadmission>[0]["evaluate"];
}>): Promise<WaitingHandoverPlan> {
  const { admission, offered, evaluate, ...choices } = input;
  const panel = carriedPanelOf(admission, offered);
  if (panel === null) return Object.freeze({ kind: "NOT_CARRIED" });
  const plan = await planReadmission({ ...choices, evaluate: evaluate(panel, receiptIsOneCompany(admission.receipt)) });
  switch (plan.kind) {
    case "READMIT": return Object.freeze({ kind: "HAND_OVER", planId: plan.planId });
    case "ASK_AGAIN": return Object.freeze({ kind: "ASK_AGAIN", ...(plan.code === undefined ? {} : { code: plan.code }) });
    case "NOT_NOW": return Object.freeze({ kind: "NOT_NOW", code: plan.code });
    default: return exhaustive(plan);
  }
}
