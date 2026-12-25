/**
 * Start-up and the Provider Register. Both programs start with the server's declared list of model addresses as it is: it still
 * names NanoGPT, whose model no debate may ask any more, and a server is never kept from starting by an address it does not use.
 * Only a debate address of a company nobody reviewed stops a start. The support chat's own address never does for its company: the
 * chat is unavailable instead.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PREVIEW_REVIEWED_PROVIDER_REFS, assertDeploymentProviderTargets, assertPreviewTargetSet, assertPricedProviderTargets, assertReviewedProviderCompanies,
  createRegisterOnlyFetch, parseProviderDiscoveryTargets, previewModelRowForRef, previewTargetJsonRow, providerCompaniesOfTargets, textMayGoTo
} from "@debateai/providers";
import { parseDeclaredProviderTargets } from "../../apps/api/src/provider-discovery.js";
import { createSupportModelAdapter, parseSupportModelTargetJson, supportCompanyNotListedLine } from "../../apps/api/src/support/model.js";
import { buildSupportAnswerPrompt } from "../../apps/api/src/support/prompt.js";

const configuredOf = (refs: readonly string[]) => refs.map((ref) => {
  const row = previewModelRowForRef(ref)!;
  return { providerRef: ref, maker: row.maker, adapterKind: row.adapterKind };
});
const jsonOf = (refs: readonly string[]): string => JSON.stringify(refs.map(previewTargetJsonRow));
const HOSTED = Object.freeze({ mode: "hosted", nodeEnv: "production" } as const);
/** The live server's list, and the same before OpenAI's own address was set: Luna is reached through NanoGPT alone. */
const LIVE = PREVIEW_REVIEWED_PROVIDER_REFS;
const BEFORE_OPENAI = LIVE.filter((ref) => ref !== "preview:gpt-6-luna-openai");

describe("start-up with the server's declared addresses", () => {
  it.each([["the live list", LIVE], ["the list before OpenAI's own address", BEFORE_OPENAI]] as const)(
    "%s, NanoGPT's address included, starts the API and the runner", (_name, refs) => {
      expect(refs).toContain("preview:gpt-6-luna-nanogpt");
      // The API's start-up decision (apps/api/src/main.ts, stage "provider-targets").
      const declared = parseDeclaredProviderTargets({ targetsJson: jsonOf(refs), configuredProviders: configuredOf(refs), ...HOSTED });
      expect(declared.map((target) => target.providerRef)).toEqual(refs);
      expect(() => assertPreviewTargetSet(declared)).not.toThrow();
      // The runner's (readRunnerSiteContext), statement for statement.
      const runner = parseProviderDiscoveryTargets(jsonOf(refs), configuredOf(refs));
      expect(() => {
        assertDeploymentProviderTargets(runner, HOSTED);
        assertPricedProviderTargets(runner, "hosted");
        assertReviewedProviderCompanies(runner, "hosted");
        assertPreviewTargetSet(runner);
      }).not.toThrow();
    });
});

/** One declared address, priced, as a server's list names it. */
const declaredAt = (baseUrl: string, model = "a-model", providerRef = "test:target") => parseDeclaredProviderTargets({
  targetsJson: JSON.stringify([{ provider_ref: providerRef, base_url: baseUrl, model, input_price_micros_per_million: 1, output_price_micros_per_million: 1 }]),
  configuredProviders: [{ providerRef, maker: "Maker" }], ...HOSTED
});

describe("a debate address of a company nobody reviewed", () => {
  it("stops a hosted start, by its ref and nothing else", () => {
    for (const url of ["https://api.acme.example/v1", "https://api.nano-gpt.com.acme.example/v1", "https://api.perplexity.ai/v1"]) {
      expect(() => declaredAt(url), url).toThrowError(/^PROVIDER_COMPANY_NOT_REVIEWED:test:target$/u);
    }
    // The runner's half reads the same rule.
    const runner = readFileSync(new URL("../../apps/runner/src/run-settings.ts", import.meta.url), "utf8");
    expect(runner).toContain("assertReviewedProviderCompanies(declaredProviderTargets, environment.DEPLOYMENT_MODE);");
  });

  it("a reviewed company starts, on the Register or not; a local site's list is not looked at", () => {
    for (const url of ["https://api.nano-gpt.com/v1", "https://api.deepinfra.com/v1/openai", "https://api.openai.com/v1"]) {
      expect(() => declaredAt(url), url).not.toThrow();
    }
    const acme = [{ providerRef: "test:target", maker: "Maker", baseUrl: "https://api.acme.example/v1", model: "a-model" }];
    expect(() => assertReviewedProviderCompanies(acme, "local")).not.toThrow();
  });
});

describe("where text may go", () => {
  it("to a company on the Register that runs the model itself, whatever the spelling of its host", () => {
    for (const [url, model] of [["https://api.anthropic.com/v1", "claude-haiku-5-5"], ["https://API.Anthropic.com./v1", "another-claude"],
      ["https://api.openai.com/v1/chat/completions", "gpt-6-luna"], ["https://api.deepinfra.com/v1/openai", "zai-org/GLM-5.3-Flash"],
      ["https://api.deepinfra.com/v1/openai", "deepseek-ai/DeepSeek-V4.1-Flash"]] as const) expect(textMayGoTo(url, model), `${url} ${model}`).toBe(true);
    for (const [url, model] of [["https://api.nano-gpt.com/v1", "openai/gpt-6-luna"], ["https://api.nano-gpt.com/v1", "claude-haiku-5-5"],
      ["https://api.acme.example/v1", "claude-haiku-5-5"], ["https://api.deepinfra.com/v1/openai", "Qwen/Qwen3.8-Flash"],
      // DeepInfra may pass on a model nobody reviewed.
      ["https://api.deepinfra.com/v1/openai", "vendor/unknown"], ["https://api.deepinfra.com/v1/openai", undefined]] as const) {
      expect(textMayGoTo(url, model), `${url} ${String(model)}`).toBe(false);
    }
  });
});

describe("a hosted site without the budget gates", () => {
  it("sends nothing to an unlisted company or a passed-on model, and everything else as it was", async () => {
    const sent: string[] = [];
    const guarded = createRegisterOnlyFetch(async (url) => { sent.push(String(url)); return new Response("{}"); });
    const ask = (url: string, model: string) => guarded(url, { method: "POST", body: JSON.stringify({ model }) });
    for (const [url, model] of [["https://api.nano-gpt.com/v1/chat/completions", "openai/gpt-6-luna"],
      ["https://api.deepinfra.com/v1/openai/chat/completions", "Qwen/Qwen3.8-Flash"], ["https://api.acme.example/v1/chat/completions", "a-model"]] as const) {
      await expect(ask(url, model), url).rejects.toMatchObject({ gateCode: "COMPANY_NOT_ON_REGISTER" });
    }
    expect(sent).toEqual([]);
    await ask("https://api.openai.com/v1/chat/completions", "gpt-6-luna");
    expect(sent).toEqual(["https://api.openai.com/v1/chat/completions"]);
    // A name that only ends like a listed company's is another address; a listed company's answer that points elsewhere is not followed.
    for (const host of ["x.api.openai.com", "api.openai.com.acme.example", "notapi.openai.com"]) {
      await expect(ask(`https://${host}/v1/chat/completions`, "gpt-6-luna"), host).rejects.toMatchObject({ gateCode: "COMPANY_NOT_ON_REGISTER" });
      expect(providerCompaniesOfTargets([{ providerRef: "r", maker: "M", baseUrl: `https://${host}/v1`, model: "gpt-6-luna" }]), host).toEqual([`host:${host}`]);
    }
    expect(sent).toHaveLength(1);
    const asked: (RequestInit | undefined)[] = [];
    await createRegisterOnlyFetch(async (_url, init) => { asked.push(init); return new Response("{}"); })("https://api.openai.com/v1/chat/completions",
      { method: "POST", body: JSON.stringify({ model: "gpt-6-luna" }), redirect: "follow" });
    expect(asked).toMatchObject([{ method: "POST", redirect: "error" }]);
    // Both programs hold it where they have no gates.
    const runner = readFileSync(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8");
    expect(runner).toContain('environment.DEPLOYMENT_MODE === "hosted" ? createRegisterOnlyFetch(fetch) : fetch;');
    expect(runner).not.toMatch(/previewGate === undefined \? undefined : previewFetch/u);
    const api = readFileSync(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
    expect(api).toContain('environment.DEPLOYMENT_MODE === "hosted" ? { fetchImplementation: createRegisterOnlyFetch(fetch) }');
  });
});

describe("the support chat's own address", () => {
  const target = (baseUrl: string, model: string, mode: "hosted" | "local" = "hosted") => parseSupportModelTargetJson(
    JSON.stringify({ provider_ref: "vendor:support", base_url: baseUrl, model, authorization_file: "/run/secrets/support-key" }), { mode, nodeEnv: "production" });
  const UNLISTED = [["https://api.acme.example/v1", "a-model"], ["https://api.nano-gpt.com/v1", "openai/gpt-6-luna"],
    ["https://api.deepinfra.com/v1/openai", "Qwen/Qwen3.8-Flash"]] as const;

  it.each(UNLISTED)("%s with %s: the API starts, says so once without the key, and every call over it is an unavailable model's", async (url, model) => {
    const parsed = target(url, model);
    const line = supportCompanyNotListedLine(parsed)!;
    expect(JSON.parse(line)).toMatchObject({ kind: "DEBATEAI_SUPPORT_MODEL", event: "COMPANY_NOT_ON_REGISTER", host: new URL(url).hostname, model });
    expect(line).not.toContain("support-key");
    const sent: string[] = [];
    const read: string[] = [];
    const adapter = createSupportModelAdapter(parsed, { readAuthorizationHeader: (path) => { read.push(path); return "Bearer synthetic"; },
      fetchImplementation: async (to) => { sent.push(String(to)); return new Response("{}"); } });
    const { packet } = buildSupportAnswerPrompt({ instruction: "Answer from the articles.", visitorMessage: "How do I sign in?" });
    await expect(adapter.complete({ packet, language: "en" })).rejects.toMatchObject({ code: "SUPPORT_MODEL_UNAVAILABLE" });
    expect([sent, read]).toEqual([[], []]);
  });

  it("a listed company's is used as it was; a local site's own is not looked at; main.ts writes the line", () => {
    for (const parsed of [target("https://api.anthropic.com/v1", "claude-haiku-5-5"), target("https://api.acme.example/v1", "a-model", "local"), undefined]) {
      expect(supportCompanyNotListedLine(parsed)).toBeNull();
      expect(parsed?.companyNotListed).toBeUndefined();
    }
    const api = readFileSync(new URL("../../apps/api/src/main.ts", import.meta.url), "utf8");
    expect(api).toContain("const supportCompanyLine = supportCompanyNotListedLine(supportModelTarget);\nif (supportCompanyLine !== null) console.error(supportCompanyLine);");
  });
});
