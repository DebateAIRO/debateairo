/**
 * The Provider Register must list a company, confirmed, before it is asked: held where every AI and search call of the preview leaves
 * (`createPreviewGuardedFetch`), whatever settings version named the model. A refused call reaches no gate, so nothing is reserved,
 * counted or sent.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { PERPLEXITY_SEARCH_BOUNDS, PERPLEXITY_SEARCH_TYPE, PERPLEXITY_SEARCH_URL, PREVIEW_PROVIDER_REF_MODELS, createPreviewGuardedFetch, modelKeptFromText, observeProviderTarget, parseProviderDiscoveryTargets,
  previewModelRowForRef, previewProbeControls, previewTargetJsonRow, providerCompaniesOfTargets } from "@debateai/providers";

/** The web search's company, taken off the list for one test. */
const list = vi.hoisted(() => ({ withoutSearch: false }));
vi.mock("../../packages/providers/src/register-companies.js", async (original) => {
  const real = await original<typeof import("../../packages/providers/src/register-companies.js")>();
  return { ...real, companyOnRegister: (company: string) => !(list.withoutSearch && company === "perplexity") && real.companyOnRegister(company) };
});

/** Gates that count what reaches them and answer nothing usable. */
function countingGates() {
  const reached: string[] = [];
  const port = (gate: string) => ({ execute: async (input: { requestBody: string }) => {
    reached.push(`${gate}:${String((JSON.parse(input.requestBody) as { model?: string }).model ?? "search")}`); return { status: 500, body: "{}" }; } });
  return { reached, fetch: createPreviewGuardedFetch({ deepinfra: port("deepinfra"), anthropic: port("anthropic"), nanogpt: port("nanogpt"),
    openai: port("openai"), perplexity: port("perplexity") } as never) };
}
const SEARCH = { method: "POST", body: JSON.stringify({ query: "a synthetic query", max_results: PERPLEXITY_SEARCH_BOUNDS.maxResults[0],
  max_tokens_per_page: PERPLEXITY_SEARCH_BOUNDS.maxTokensPerPage[0], max_tokens: PERPLEXITY_SEARCH_BOUNDS.maxTokens[0], search_type: PERPLEXITY_SEARCH_TYPE }) };

describe("a call leaves only for a company the Provider Register lists", () => {
  it("every reviewed model, by every reference a debate can name it with: asked once at its own gate, or refused before any", async () => {
    const refused: string[] = [];
    const refs = Object.keys(PREVIEW_PROVIDER_REF_MODELS);
    const targets = parseProviderDiscoveryTargets(JSON.stringify(refs.map(previewTargetJsonRow)), refs.map((providerRef) => {
      const row = previewModelRowForRef(providerRef)!; return { providerRef, maker: row.maker, adapterKind: row.adapterKind }; }));
    for (const target of targets) {
      const ref = target.providerRef;
      const row = previewModelRowForRef(ref)!;
      const { reached, fetch } = countingGates();
      const observed = await observeProviderTarget({ target, timeoutMs: 1_000, clock: () => new Date(), fetchImplementation: fetch, ...previewProbeControls(target) });
      expect(observed.state, ref).toBe("ABSENT");
      expect(reached, ref).toEqual(modelKeptFromText(row.model) ? [] : [`${row.provider}:${row.model}`]);
      expect(observed.failureCode === "PROVIDER_PROBE_NOT_ON_REGISTER", ref).toBe(modelKeptFromText(row.model));
      // The providers page names the company exactly when the call was let through.
      expect(providerCompaniesOfTargets([target]), ref).toEqual(reached.length === 0 ? [] : [row.provider]);
      if (reached.length === 0) refused.push(row.model);
    }
    expect([...refused].sort()).toEqual(["Qwen/Qwen3.8-Flash", "openai/gpt-6-luna"]);
  });

  it("the web search by the same list: it goes out while its company is on it, and not a moment longer", async () => {
    const { reached, fetch } = countingGates();
    await fetch(PERPLEXITY_SEARCH_URL, SEARCH);
    expect(reached).toEqual(["perplexity:search"]);
    list.withoutSearch = true;
    try { await expect(fetch(PERPLEXITY_SEARCH_URL, SEARCH)).rejects.toMatchObject({ gateCode: "COMPANY_NOT_ON_REGISTER" }); } finally { list.withoutSearch = false; }
    expect(reached).toHaveLength(1);
  });

  it("no program brings a rule of its own: the third argument is the whole-debate tests' alone", () => {
    const root = new URL("../../", import.meta.url).pathname;
    const calls: string[] = [];
    const files = execFileSync("git", ["ls-files", "apps", "packages", "tools", "deploy"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n");
    for (const file of files) {
      if (!/\.(ts|tsx|mts|mjs)$/u.test(file) || file === "packages/providers/src/preview-test.ts") continue;
      const source = readFileSync(join(root, file), "utf8");
      if (/\bmayBeAsked\b/u.test(source)) calls.push(file);
      for (const [, args] of source.matchAll(/createPreviewGuardedFetch\(((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)\)/gu)) {
        // Arguments at the call's own level: whatever stands inside brackets is left out.
        let flat = args!;
        for (let before = ""; before !== flat;) { before = flat; flat = flat.replace(/\([^()]*\)|\{[^{}]*\}|\[[^[\]]*\]/gu, ""); }
        if (flat.split(",").length > 2) calls.push(file);
      }
    }
    expect(calls).toEqual([]);
  });
});
