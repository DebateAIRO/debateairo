import type { JSX } from "react";
import type { PublicDebateSummary } from "@debateai/contract";
import { LandingChrome, LandingDock } from "./LandingChrome";
import { LandingHero, LandingNotice } from "./LandingHero";
import { LandingMethod } from "./LandingMethod";
import { LandingMotion } from "./LandingMotion";
import { LandingPricing, PLANS_ID, type LandingPlanCards } from "./LandingPricing";
import { LandingAiNote, LandingSample } from "./LandingSample";
import { LandingTwice } from "./LandingTwice";
import { SiteFooter } from "@/components/SiteFooter";
import type { SiteFooterBilling } from "@/lib/billing/footerBilling";
import type { PricedTax } from "@/lib/billing/format";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import "@/app/design/screens/landing.css";
import "@/app/design/screens/landing-replay.css";

/*
 * The signed-out home page (build/landing): its own top bar, the hero with the map that builds itself, the band that
 * says the content is AI-made and the site is in Beta, the method, one question asked on Free and on a paid plan, the plans, the closing section with the five most
 * upvoted public debates, the AI disclosure and the full footer. The page draws its own chrome (data-own-chrome: the
 * app's bar and one-line footer step back). Its classes are the design's, scoped under its root `.de`
 * (app/design/screens/landing.css). "boot" keeps the hero's finished map and headline out of sight until the motion
 * has set them to their first frame (motion.mjs startHero takes it away; without scripts the styles show them after a
 * moment).
 */
export function LandingPage({
  catalog,
  locale = "en",
  lowestPaidPrice,
  tax = "UNPRICED",
  footerBilling,
  testModeNote = null,
  plans = null,
  top = []
}: {
  /** The home and chrome words, with the map's (v4) words the hero shows and the plans' (billing) section words. */
  catalog: MessageCatalog; locale?: string; lowestPaidPrice: string | null; tax?: PricedTax; footerBilling: SiteFooterBilling;
  /** The test-mode note, already translated, while the server's card payments run on NETOPIA's sandbox; else none. */
  testModeNote?: string | null;
  /** The plans; none while billing is off or the plans cannot be read. */
  plans?: LandingPlanCards | null;
  /** The five public debates with the most upvotes (cards.ts topDebates); none while there are fewer than five. */
  top?: readonly (PublicDebateSummary & { vote_count: number })[];
}): JSX.Element {
  const billingOn = footerBilling.billingOn;
  return (
    <div className="de boot" id="top" data-de-root="1" data-own-chrome>
      {/* "Pricing" leads to the pricing page, or while billing is off (and the pricing page is "not found") to the
          closing's "Start free" line, which then carries the id. */}
      <LandingChrome catalog={catalog} pricingHref={billingOn ? "/pricing" : `#${PLANS_ID}`} />
      <LandingDock catalog={catalog} locale={locale} plansHref={`#${PLANS_ID}`} />
      <LandingHero catalog={catalog} locale={locale} plansHref={billingOn ? `#${PLANS_ID}` : undefined} />
      <LandingNotice catalog={catalog} />
      <LandingMethod catalog={catalog} />
      <LandingTwice catalog={catalog} locale={locale} plansHref={`#${PLANS_ID}`} billingOn={billingOn} />
      <LandingPricing
        catalog={catalog} lowestPaidPrice={lowestPaidPrice} tax={tax} billingOn={billingOn} testModeNote={testModeNote} plans={plans}
      />
      <LandingSample catalog={catalog} locale={locale} top={top} priceLineId={billingOn ? undefined : PLANS_ID} />
      <LandingAiNote catalog={catalog} />
      <SiteFooter variant="full" billing={footerBilling} />
      <LandingMotion />
    </div>
  );
}
