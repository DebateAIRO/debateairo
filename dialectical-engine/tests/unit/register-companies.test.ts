/**
 * The companies text may be sent to (`REGISTER_COMPANIES`) are the ones the website's Provider Register lists with every fact
 * confirmed: neither list changes without the other. And which reviewed models may be asked by it.
 */
import { describe, expect, it } from "vitest";
import { PREVIEW_MODEL_ROWS, REGISTER_COMPANIES, companyOnRegister, modelKeptFromText, previewRowMayBeAsked } from "@debateai/providers";
import { PERPLEXITY_PROVIDER, SUPPORT_PROVIDER, providerRegister, type ProviderRegisterEntry } from "../../apps/ui/lib/legal/pages.js";

/** Whether a row still leaves a fact to confirm, in any of its members. */
const unconfirmed = (entry: ProviderRegisterEntry): boolean => entry.purposesConfirmed !== true || !entry.checkedOn || !entry.contact
  || Object.values(entry).some((value) => typeof value === "string" && (/unconfirmed|notChecked/iu.test(value) || value === "[…]"));
/** Every company the providers package names, as the website's row for it when the API answers that company alone. */
const COMPANIES = [...new Set(PREVIEW_MODEL_ROWS.map((row) => row.provider))];
const rowOf = (company: string): ProviderRegisterEntry => company === "perplexity" ? PERPLEXITY_PROVIDER
  : providerRegister([company]).find((entry) => entry !== PERPLEXITY_PROVIDER && entry.key !== SUPPORT_PROVIDER.key)!;

describe("the companies text may be sent to", () => {
  it("are the website's rows with no unconfirmed fact, and nobody else", () => {
    // The rows the page shows with no word from the API, the support chat's left out: its model is Anthropic's.
    const listed = providerRegister(null).filter((entry) => entry.key !== SUPPORT_PROVIDER.key);
    expect(listed.filter(unconfirmed)).toEqual([]);
    expect(listed.map((entry) => entry.key).sort()).toEqual([...REGISTER_COMPANIES].map((company) => rowOf(company).key).sort());
    for (const company of [...COMPANIES, "perplexity"]) expect(companyOnRegister(company), company).toBe(!unconfirmed(rowOf(company)));
    expect(Object.isFrozen(REGISTER_COMPANIES)).toBe(true);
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
