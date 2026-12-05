import type { BillingPrices } from "@debateai/contract";
import type { BillingPlanId } from "@/lib/billing/plans";

/**
 * One plan as the plans list gives it. The plans themselves are drawn by the landing's tray, on the landing and on the
 * pricing page alike (components/landing/LandingPricing.tsx; owner, 4 Dec 2026: the quota ring in place of the bars).
 * Terms §12 holds there: a paid price only as the total with the place's tax in it, with our price and that tax apart.
 */
export type PricingPlan = Readonly<{
  plan_id: BillingPlanId; net_prices: BillingPrices; total_price: string | null; allowance_vs_plus: string;
}>;
