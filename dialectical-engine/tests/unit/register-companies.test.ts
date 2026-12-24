/**
 * The companies text may be sent to (`REGISTER_COMPANIES`) are the ones the website's Provider Register lists with every fact
 * confirmed: neither list changes without the other. And which reviewed models may be asked by it.
 */
import { describe, expect, it } from "vitest";
import { PREVIEW_MODEL_ROWS, PROVIDER_COMPANY_HOSTS, REGISTER_COMPANIES, companyOnRegister, modelKeptFromText, previewRowMayBeAsked } from "@debateai/providers";
import { providerRegister, type ProviderRegisterEntry } from "../../apps/ui/lib/legal/pages.js";

/** Whether a row still leaves a fact to confirm, in any of its members, whatever they are called. */
const unconfirmed = (entry: ProviderRegisterEntry): boolean => !entry.checkedOn || !entry.contact
  || Object.values<unknown>(entry).some((value) => value === false || (typeof value === "string" && (/unconfirmed/iu.test(value) || value === "[…]")));
/** A company's row, by the name it is headed with: the page's, when the API answers that company alone. */
const rowOf = (company: string): ProviderRegisterEntry =>
  providerRegister([company]).find((entry) => entry.provider?.toLowerCase().startsWith(company.replace(/^host:/u, "")) === true)!;
/** Every company this code has an address for, and the web search. */
const COMPANIES = [...new Set([...Object.values(PROVIDER_COMPANY_HOSTS), ...PREVIEW_MODEL_ROWS.map((row) => row.provider), "perplexity"])];

describe("the companies text may be sent to", () => {
  it("are the ones whose row on the website has no unconfirmed fact, and nobody else", () => {
    for (const company of COMPANIES) {
      expect(rowOf(company), company).toBeDefined();
      expect(companyOnRegister(company), company).toBe(!unconfirmed(rowOf(company)));
    }
    for (const company of REGISTER_COMPANIES) expect(COMPANIES, company).toContain(company);
    expect(Object.isFrozen(REGISTER_COMPANIES)).toBe(true);
  });

  it("are on the page with no word from the API too, each of them, and no other company is", () => {
    const named = providerRegister(null).flatMap((entry) => entry.provider === null ? [] : [entry.provider.toLowerCase()]);
    expect([...named].sort()).toEqual([...REGISTER_COMPANIES].sort());
  });

  it("leave out NanoGPT, whose row still has facts to confirm, and any host nobody reviewed", () => {
    expect(unconfirmed(rowOf("nanogpt"))).toBe(true);
    expect(unconfirmed(rowOf("host:api.acme.example"))).toBe(true);
    for (const company of ["nanogpt", "amazon", "host:api.acme.example", "", "constructor"]) expect(companyOnRegister(company), company).toBe(false);
  });
});

describe("the reviewed models that may be asked", () => {
  it("are every model but NanoGPT's and the one DeepInfra passes on to a company it does not name", () => {
    const kept = PREVIEW_MODEL_ROWS.filter((row) => !previewRowMayBeAsked(row)).map((row) => row.model);
    expect([...kept].sort()).toEqual(["Qwen/Qwen3.8-Flash", "openai/gpt-6-luna"]);
    for (const row of PREVIEW_MODEL_ROWS) expect(modelKeptFromText(row.model), row.model).toBe(kept.includes(row.model));
    // A replaced model's company is listed, so a debate that names it still asks it.
    expect(modelKeptFromText("deepseek-ai/DeepSeek-V4.1-Flash")).toBe(false);
    for (const model of ["a-local-model", "", undefined, null]) expect(modelKeptFromText(model)).toBe(false);
  });
});
