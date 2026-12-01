import type { BillingPlanId } from "./plans.js";

/**
 * What one debate typically is on Free and on a paid plan, and how many fit in a month, as the plans page says it.
 * Typical figures of finished debates; the paid ones are for a debate of five paths with web search on Plus. They are
 * words on a page and never a limit: the limits are the server's. A larger paid size's counts follow from its multiple
 * of Plus in the plans answer (`allowance_vs_plus`), so they move with the published plans.
 */
export const DEBATE_WORK = Object.freeze({
  free: Object.freeze({ calls: 45, ais: 3, paths: 3, minutes: 3, debatesAMonth: 5 }),
  paid: Object.freeze({
    calls: 200, aisAtLeast: 5, searchesFrom: 10, searchesTo: 16, pagesFrom: 25, pagesTo: 80, minutes: 12,
    plusDebatesAMonth: 12, plusDebatesADay: 2
  })
});

/**
 * One debate's square on the page, per side: a paid debate is about nine times the AI work of a Free one, so its square
 * is three times as wide.
 */
export const PAID_DEBATE_SQUARE_SIDES = 3;

/** A plan's size in hundredths of Plus ("0.04" is 4, "3" is 300), as the plans answer writes it; null when it is no such number. */
export function hundredthsOfPlus(ratio: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/u.test(ratio)) return null;
  return Math.round(Number(ratio) * 100);
}

/** How many debates a month the page names for a plan; null when the plan's size cannot be read. */
export function debatesAMonth(planId: BillingPlanId, ratio: string): number | null {
  if (planId === "FREE") return DEBATE_WORK.free.debatesAMonth;
  const size = hundredthsOfPlus(ratio);
  return size === null || size < 1 ? null : Math.max(1, Math.round((DEBATE_WORK.paid.plusDebatesAMonth * size) / 100));
}

/** How many debates fit in one day of a paid plan, rounded down; null when the plan's size cannot be read or none fits. */
export function debatesADay(ratio: string): number | null {
  const size = hundredthsOfPlus(ratio);
  const count = size === null ? 0 : Math.floor((DEBATE_WORK.paid.plusDebatesADay * size) / 100);
  return count < 1 ? null : count;
}

/**
 * The whole multiple of a Free month that a paid plan's month surely exceeds. The plans answer rounds Free's size down
 * to a hundredth of Plus, so Free may be up to one hundredth larger than written: the multiple is taken against that
 * larger size and rounded down ("0.04" for Free makes Plus more than 20 times, never "25"). null when either size
 * cannot be read or the multiple is under 2.
 */
export function workTimesFreeMonth(ratio: string, freeRatio: string | null | undefined): number | null {
  const size = hundredthsOfPlus(ratio);
  const free = freeRatio == null ? null : hundredthsOfPlus(freeRatio);
  if (size === null || free === null) return null;
  const times = Math.floor(size / (free + 1));
  return times < 2 ? null : times;
}

/** A month's total of a per-debate figure, rounded down to two leading digits ("about 2,400", never a false precision). */
export function monthTotal(debates: number, each: number): number {
  const total = debates * each;
  if (total < 100) return total;
  const step = 10 ** (String(Math.floor(total)).length - 2);
  return Math.floor(total / step) * step;
}
