import type { PersonAllowanceSource, PersonWindow } from "@debateai/budget";
import { TypedDomainError, type FundingBasis, type InternalGrant } from "@debateai/kernel";
import type { BillingPlans, PlanId } from "@debateai/register";
import type { BillingUsageReader } from "./index.js";
import { borrowersOf, readWindowBorrow, type AskRoomSpend } from "../ask-room.js";

/**
 * Paid-plans spec §1.2 (U1) — WHAT THE USAGE BARS SHOW: what the person has spent
 * in each window, as a whole percentage of its limit, rounded DOWN and clamped to
 * 0–110 (a running debate may take a window to its finish edge). Holds are
 * not shown: a bar says what was used, not what is promised to a running debate.
 * The money rule (owner, 31 Oct; W3-2): a billingPlans v4 day or week shows what was used in it PLUS what running work
 * borrowed into it (it started lower by that much), and the read names each run that is borrowing from the next day
 * or week (`borrowed`: "to finish the debate that was running, we used {percent}% of tomorrow's allowance").
 */
export function usagePercent(spentMicros: number, limitMicros: number): number {
  if (!Number.isSafeInteger(spentMicros) || spentMicros < 0
    || !Number.isSafeInteger(limitMicros) || limitMicros < 1) {
    throw new TypeError("BILLING_USAGE_INPUT_INVALID");
  }
  const shown = (BigInt(spentMicros) * 100n) / BigInt(limitMicros);
  return Number(shown > 110n ? 110n : shown);
}

/**
 * What a finished debate or dig shows of its owner's month: its counted charge as a share of the monthly quota of the
 * plan it ran on, in basis points (320 is 3.2%), rounded to the nearest one, half up. `null` when nothing was charged,
 * so the page says nothing rather than "0%". Never an amount of money.
 */
export function runQuotaShareBasisPoints(chargeMicros: number, monthlyCreditMicros: number): number | null {
  if (!Number.isSafeInteger(chargeMicros) || chargeMicros < 0
    || !Number.isSafeInteger(monthlyCreditMicros) || monthlyCreditMicros < 1) {
    throw new TypeError("BILLING_RUN_SHARE_INPUT_INVALID");
  }
  if (chargeMicros === 0) return null;
  const monthly = BigInt(monthlyCreditMicros);
  return Number((BigInt(chargeMicros) * 20_000n + monthly) / (2n * monthly));
}

/**
 * The run read's share port: the run's counted charges over the monthly quota of the plan it was admitted on (a plan the
 * plans in force no longer hold: nothing). The person's own runs only: the store's reader is owner-filtered.
 */
export function runQuotaShareOf(
  store: Readonly<{ readOwnerRunCharge(ownerRef: string, runId: string): Promise<Readonly<{ planId: string; chargeMicros: number }> | null> }>,
  plans: BillingPlans
): (ownerRef: string, runId: string) => Promise<number | null> {
  return async (ownerRef, runId) => {
    const charge = await store.readOwnerRunCharge(ownerRef, runId);
    if (charge === null) return null;
    const plan = plans.plans.find((candidate) => candidate.planId === charge.planId);
    return plan === undefined || plan.monthlyCreditMicros < 1 ? null : runQuotaShareBasisPoints(charge.chargeMicros, plan.monthlyCreditMicros);
  };
}

/**
 * The run read's own-work share port (the expected figure's scope): the run's own work (`readOwnerRunOwnWork`: its debate, its story
 * and what follows a dig on it, never a report) over the monthly quota of the plan it was admitted on, as `runQuotaShareOf` reads the
 * whole. Null as there: not their subscription run, a plan no longer held, nothing taken yet.
 */
export function runOwnWorkShareOf(
  store: Readonly<{ readOwnerRunOwnWork(ownerRef: string, runId: string): Promise<Readonly<{ planId: string; chargeMicros: number }> | null> }>,
  plans: BillingPlans
): (ownerRef: string, runId: string) => Promise<number | null> {
  return runQuotaShareOf({ readOwnerRunCharge: (ownerRef, runId) => store.readOwnerRunOwnWork(ownerRef, runId) }, plans);
}

const WINDOW_ORDER: Readonly<Record<PersonWindow["scope"], number>> = Object.freeze({
  PERSON_DAY: 0, PERSON_WEEK: 1, PERSON_MONTH: 2, PERSON_GRANT: 2
});

export class PersonUsageReader implements BillingUsageReader {
  constructor(private readonly options: Readonly<{
    entitlements: Readonly<{ current(ownerRef: string, now: Date): Promise<Readonly<{ planId: PlanId }>> }>;
    allowance: PersonAllowanceSource;
    funding?: Readonly<{readGrant(ownerRef:string,now:Date):Promise<Pick<InternalGrant,"expiresAt"|"grantId"|"grantEventId">|null>}>;
    spend: Readonly<{ readOwnerSpentMicros(ownerRef: string, from: Date, to: Date, funding?:FundingBasis, scope?:PersonWindow["scope"]): Promise<number> }>
      & Pick<AskRoomSpend, "readOwnerSpentInRangesMicros" | "readOwnerChargesMicros">;
  }>) {}

  async read(ownerRef: string, now: Date): Promise<Awaited<ReturnType<BillingUsageReader["read"]>>> {
    const grant = await this.options.funding?.readGrant(ownerRef,now) ?? null;
    const entitlement = grant === null ? await this.options.entitlements.current(ownerRef, now) : null;
    const windows = [...await this.options.allowance.read(ownerRef, now)]
      .sort((left, right) => WINDOW_ORDER[left.scope] - WINDOW_ORDER[right.scope]);
    if (windows.some(window => grant === null ? window.funding?.kind === "INTERNAL" : window.funding?.kind !== "INTERNAL"
      || window.funding.grantId !== grant.grantId || window.funding.grantEventId !== grant.grantEventId))
      throw new TypedDomainError("RUN_FUNDING_BASIS_CONFLICT","Usage funding changed during its read");
    const rows: Array<Readonly<{ scope: PersonWindow["scope"]; percent: number; resetsAt: Date }>> = [];
    const borrowed: Array<Readonly<{ scope: "PERSON_DAY" | "PERSON_WEEK"; runRef: string; percent: number; nextWindowStartsAt: Date }>> = [];
    const month = windows.find((window) => window.scope === "PERSON_MONTH") ?? null;
    for (const window of windows) {
      const spent = await this.options.spend.readOwnerSpentMicros(ownerRef, window.periodStart, window.resetsAt, window.funding, window.scope);
      const borrow = window.borrows === true && month !== null && grant === null
        ? await readWindowBorrow({ ownerRef, window, month, currentSpentMicros: spent, spend: this.options.spend,
          allowance: this.options.allowance }) : null;
      const used = spent + (borrow?.borrowedMicros ?? 0);
      rows.push(Object.freeze({ scope: window.scope, percent: Math.min(grant === null ? 110 : 100,usagePercent(used, window.limitMicros)), resetsAt: window.resetsAt }));
      const charges = this.options.spend.readOwnerChargesMicros;
      if (borrow === null || !borrow.notice || charges === undefined) continue;
      for (const run of borrowersOf({ charges: await charges.call(this.options.spend, ownerRef, window.periodStart, window.resetsAt),
        startedAtMicros: borrow.borrowedMicros, limitMicros: window.limitMicros, nextLimitMicros: borrow.nextLimitMicros,
        limit: 20 - borrowed.length })) {
        borrowed.push(Object.freeze({ scope: borrow.scope, runRef: run.runId, percent: run.percent, nextWindowStartsAt: borrow.nextStartsAt }));
      }
    }
    return Object.freeze({ planId: entitlement?.planId ?? null, ...(grant === null ? {} : {funding:{kind:"INTERNAL" as const,expiresAt:grant.expiresAt}}), windows: Object.freeze(rows),
      ...(borrowed.length === 0 ? {} : { borrowed: Object.freeze(borrowed) }) });
  }
}

/**
 * 0250: what one more check of a dig's public texts is expected to take of its owner's month: what that dig's checks took so far, over
 * the rounds they judged, as a share of the monthly quota of the plan it ran on, in basis points. Null as `runQuotaShareOf` reads it.
 */
export function digRecheckShareOf(
  store: Readonly<{ readOwnerRunCheckCharge(ownerRef: string, runId: string): Promise<Readonly<{ planId: string; chargeMicros: number; rewriteMicros: number; checkCalls?: number }> | null> }>,
  plans: BillingPlans
): (ownerRef: string, runId: string, checkedRounds: number) => Promise<Readonly<{ check: number; withRewrite: number; oneCall: number }> | null> {
  return async (ownerRef, runId, checkedRounds) => {
    const charge = await store.readOwnerRunCheckCharge(ownerRef, runId);
    if (charge === null || !Number.isSafeInteger(checkedRounds) || checkedRounds < 1) return null;
    const plan = plans.plans.find((candidate) => candidate.planId === charge.planId);
    if (plan === undefined || plan.monthlyCreditMicros < 1) return null;
    const check = Math.round(charge.chargeMicros / checkedRounds);
    // A path that moved is written again before its check: at most what every rewrite of this dig took so far, which a single rewrite
    // never passes.
    const share = runQuotaShareBasisPoints(check, plan.monthlyCreditMicros);
    const withRewrite = runQuotaShareBasisPoints(check + charge.rewriteMicros, plan.monthlyCreditMicros);
    // The small check of the offer as it was is one call: what one call of this dig's checks took on average.
    const oneCall = runQuotaShareBasisPoints(charge.checkCalls === undefined || charge.checkCalls < 1 ? check : Math.round(charge.chargeMicros / charge.checkCalls),
      plan.monthlyCreditMicros);
    return share === null || withRewrite === null || oneCall === null ? null : Object.freeze({ check: share, withRewrite, oneCall });
  };
}
