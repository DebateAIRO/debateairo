import { describe, expect, it } from "vitest";
import { PREVIEW_PROVIDER_REF_MODELS as PROVIDERS } from "../../packages/providers/src/preview-models.js";
import { companyOfModelRef, ofOtherCompanies, PREVIEW_PROVIDER_REF_MODELS } from "../../apps/ui/lib/modelCompany.js";

/** The company of a writer and a checker, as the Team page's "Try again with…" chooses them. */
describe("the company of a model ref (apps/ui/lib/modelCompany.ts)", () => {
  it("mirrors the provider package's reviewed refs exactly", () => {
    expect(PREVIEW_PROVIDER_REF_MODELS).toEqual(PROVIDERS);
  });

  it("reads a reviewed ref by its model, any other ref by the family word in it, and says nothing it cannot tell", () => {
    expect(companyOfModelRef("preview:fixture-a")).toBe("Z.AI");
    expect(companyOfModelRef("preview:fixture-b")).toBe("Z.AI");
    expect(companyOfModelRef("preview:gpt-6-luna-nanogpt")).toBe("OpenAI");
    expect(companyOfModelRef("openai/gpt-5.2-mini")).toBe("OpenAI");
    expect(companyOfModelRef("anthropic/claude-sonnet-5")).toBe("Anthropic");
    expect(companyOfModelRef("google/gemini-3-pro")).toBe("Google");
    expect(companyOfModelRef("preview:unknown-model")).toBeNull();
  });

  it("a writer and a checker stand together only when they are of different companies (an unknown one is the server's to judge)", () => {
    expect(ofOtherCompanies("preview:fixture-a", "preview:fixture-b")).toBe(false);
    expect(ofOtherCompanies("openai/gpt-5.2", "openai/gpt-5.2-mini")).toBe(false);
    expect(ofOtherCompanies("openai/gpt-5.2", "openai/gpt-5.2")).toBe(false);
    expect(ofOtherCompanies("openai/gpt-5.2", "anthropic/claude-sonnet-5")).toBe(true);
    expect(ofOtherCompanies("preview:unknown-model", "preview:fixture-a")).toBe(true);
  });
});
