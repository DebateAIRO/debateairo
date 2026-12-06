import type { BillingPrices } from "@debateai/contract";
import type { BillingPlanId } from "@/lib/billing/plans";

/**
 * One plan as the plans list gives it. The plans themselves are drawn by the landing's tray, on the landing and on the
 * pricing page alike (components/landing/LandingPricing.tsx; owner, 4 Dec 2026: the quota ring in place of the bars).
 * Terms §12 holds there: a paid price as our price plus the place's tax ("RON 100 + 21"), with the total under it.
 */
export type PricingPlan = Readonly<{
  plan_id: BillingPlanId; net_prices: BillingPrices; total_price: string | null; allowance_vs_plus: string;
}>;
