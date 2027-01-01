/**
 * The companies text may be sent to (`REGISTER_COMPANIES`) are the ones the website's Provider Register lists with every fact
 * confirmed: neither list changes without the other. And which reviewed models may be asked by it.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PREVIEW_MODEL_ROWS, PREVIEW_PROVIDER_REF_MODELS, PROVIDER_COMPANY_HOSTS, REGISTER_COMPANIES, companyOnRegister, modelKeptFromText, previewRowMayBeAsked } from "@debateai/providers";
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

  it("no step that names its AI in code names another one: each place a kept model is written is one that never asks it", () => {
    const names = [...PREVIEW_MODEL_ROWS.filter((row) => !previewRowMayBeAsked(row)).map((row) => row.model),
      ...Object.entries(PREVIEW_PROVIDER_REF_MODELS).filter(([, model]) => modelKeptFromText(model)).map(([ref]) => ref)];
    const found = execFileSync("git", ["grep", "-nF", ...names.flatMap((name) => ["-e", `"${name}"`]), "--", "apps/*/src/*", "packages/*/src/*", ":!packages/providers/src/preview-models.ts"],
      { cwd: new URL("../../", import.meta.url).pathname, encoding: "utf8" }).trim().split("\n").map((line) => line.replace(/:\d+:.*$/u, ""));
    expect(found.sort()).toEqual([
      // The speed order of the lists before Start: such an AI gets no seat from it (tests/unit/register-at-the-call.test.ts).
      "apps/api/src/start-step/seats.ts",
      // Who wrote an offer kept earlier.
      "apps/runner/src/public-contribution.ts",
      // The page reader of an earlier release: its recorded answers are handed back, a new call is refused (tests/unit/web-readers-top.test.ts).
      "apps/runner/src/web-step.ts"
    ]);
  });
});
