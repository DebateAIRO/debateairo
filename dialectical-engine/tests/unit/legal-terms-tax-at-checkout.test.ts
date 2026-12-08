import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { legalText, sectionBody } from "../support/legalText.js";

/**
 * Terms §12, "Taxes, and who you pay" (owner, 8 December 2026, still 1.0): in the United States and Canada the pricing
 * cards show our price before tax and the checkout adds the tax for the billing address, as Stripe, Paddle, OpenAI and
 * Anthropic do. Everywhere else prices still include VAT or GST. Either way the total is shown before payment.
 */
const LEAD = "**Taxes, and who you pay.**";
const taxParagraph = (code: string): string => {
  const lines = sectionBody(legalText("TERMS", code), 12).split("\n");
  const english = lines.find((line) => line.startsWith(LEAD));
  // Every language keeps the paragraph in the same place as the English one: the one that names the seller.
  return english ?? lines.find((line) => line.includes("DMS Merchandise Shop S.R.L.") && line.startsWith("**"))!;
};

describe("Terms §12: the US and Canada see prices before tax, and the tax is added at checkout", () => {
  it("English, word for word", () => {
    expect(taxParagraph("en")).toBe(`${LEAD} Prices include VAT or GST, which depends on where you live. In the United States and Canada, prices are shown before tax, and the sales tax (or GST, HST or provincial tax) for your billing address is added at checkout. Either way, the total is shown before you pay. The seller is DMS Merchandise Shop S.R.L., which issues your invoice and remains responsible for the service itself and for these Terms.`);
    expect(legalText("TERMS", "en")).not.toContain("Prices include VAT, GST or sales tax");
  });

  it.each(LOCALES.map(({ code }) => [code] as const))("%s: names Canada's harmonised sales tax", (code) => {
    const paragraph = taxParagraph(code);
    expect(paragraph, "the tax paragraph").toBeDefined();
    // Canada's harmonised sales tax is named in every language (as HST, or spelt out where the text spells GST out).
    expect(/HST|TVH|统一销售税|гармонизирован|harmonizált|المنسقة|хармонизиран/u.test(paragraph), paragraph).toBe(true);
  });
});
