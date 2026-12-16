/**
 * The route that would have sent OpenAI's GPT-6 Luna through Amazon Bedrock is removed from the app; Luna is served through
 * NanoGPT. Its row, reference, socket key, cache gate, gate name and wording are gone. What stays: every register version
 * sealed while the reference was reviewed lists it among its configured providers, and those versions are never
 * rewritten, so the reviewed-set rule looks past that one retired reference; nothing else accepts it. The server setting
 * must drop the Amazon socket and Luna's Amazon address before this code starts: both are refused, never ignored.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GATE_NAMES, GateNameSchema } from "@debateai/contract";
import { AI_COST_GATE_VENDORS } from "@debateai/budget";
import {
  PREVIEW_CACHE_MEMBER_GATES, PREVIEW_GATE_SOCKET_KEYS, PREVIEW_MODEL_ROWS, PREVIEW_PROVIDER_NAMES, PREVIEW_RETIRED_PROVIDER_REFS,
  PREVIEW_REVIEWED_PROVIDER_REFS, assertPreviewTargetSet, createPreviewGuardedFetch, parsePreviewEnvironmentConfig,
  parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow, previewModelRowForRef, previewRefsAreReviewedSet,
  previewTargetJsonRow, providerCompaniesOfTargets, type PreviewBudgetPort
} from "@debateai/providers";
import { createProviderDiscoveryResolver } from "../../apps/api/src/provider-discovery.js";
import { PREVIEW_MODEL_MAKERS } from "../../apps/ui/lib/previewPlanRoster.js";
import { PREVIEW_PROVIDER_REF_MODELS as UI_REF_MODELS } from "../../apps/ui/lib/modelCompany.js";
import { AMAZON_BEDROCK_PROVIDER, providerRegister } from "../../apps/ui/lib/legal/pages.js";

const AMAZON_LUNA = "us.openai.gpt-6-luna";
const AMAZON_LUNA_REF = "preview:gpt-6-luna";
const AMAZON_BASE_URL = "https://bedrock-runtime.us-east-1.amazonaws.com/openai/v1";
const AMAZON_SOCKET = "/run/debateai-v3-preview/bedrock-budget-v1.sock";
const GLM = "zai-org/GLM-5.3-Flash";
const HAIKU = "claude-haiku-5-5";
const LUNA = "openai/gpt-6-luna";
const BASE = { deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", scope_id: "preview-fixture",
  anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  nanogpt_budget_socket: "/run/debateai-v3-preview/nanogpt-budget-v1.sock" };
const ROSTERS = { free_model_ids: [GLM, HAIKU, LUNA], premium_model_ids: [GLM, HAIKU, LUNA] };
/** Luna at OpenAI: a reference reviewed after the Amazon route was removed, so no version sealed with Amazon's lists it. */
const OPENAI_LUNA_REF = "preview:gpt-6-luna-openai";
const NANOGPT_LUNA_REF = "preview:gpt-6-luna-nanogpt";
/** The reviewed refs of that time, in register order: today's without OpenAI's Luna, NanoGPT's Luna last. */
const REFS_THEN = PREVIEW_REVIEWED_PROVIDER_REFS.filter((ref) => ref !== OPENAI_LUNA_REF);
/** The reviewed refs as every version sealed before this change lists them: Amazon's Luna right before NanoGPT's. */
const SEALED_REFS = [...REFS_THEN.slice(0, -1), AMAZON_LUNA_REF, REFS_THEN.at(-1)!];
/**
 * Luna's Amazon address in the shape the server's setting carried it. The prices are made up: the start refuses the row
 * because its reference has no reviewed row, whatever its figures say.
 */
const AMAZON_TARGET_ROW = Object.freeze({ provider_ref: AMAZON_LUNA_REF, base_url: AMAZON_BASE_URL, model: AMAZON_LUNA,
  input_price_micros_per_million: 110_000, output_price_micros_per_million: 440_000, thinking_parameter: "reasoning_effort",
  thinking_levels: ["high"], context_window_tokens: 1_050_000 });
const sealedConfigured = SEALED_REFS.map((providerRef) => ({ providerRef, maker: previewModelRowForRef(providerRef)?.maker ?? "OpenAI",
  adapterKind: previewModelRowForRef(providerRef)?.adapterKind ?? "openai-compatible-http" }));

describe("the app no longer has an Amazon route", () => {
  it("no provider, row, reference, socket key or prompt-cache gate is Amazon's", () => {
    expect([...PREVIEW_PROVIDER_NAMES]).toEqual(["deepinfra", "anthropic", "nanogpt", "openai"]);
    expect(REFS_THEN.at(-1)).toBe(NANOGPT_LUNA_REF);
    expect(previewModelRow(AMAZON_LUNA)).toBeUndefined();
    expect(previewModelRowForRef(AMAZON_LUNA_REF)).toBeUndefined();
    expect(PREVIEW_MODEL_ROWS.some((row) => row.baseUrl.includes("amazonaws"))).toBe(false);
    expect(PREVIEW_REVIEWED_PROVIDER_REFS).not.toContain(AMAZON_LUNA_REF);
    expect(Object.values(PREVIEW_GATE_SOCKET_KEYS)).toEqual(["anthropic_budget_socket", "nanogpt_budget_socket", "openai_budget_socket", "perplexity_budget_socket"]);
    expect([...PREVIEW_CACHE_MEMBER_GATES]).toEqual(["deepinfra", "nanogpt", "openai"]);
    expect(() => previewTargetJsonRow(AMAZON_LUNA_REF)).toThrow("PREVIEW_PROVIDER_REF_UNREVIEWED");
  });

  it("the Owner's gate list, the cost page's vendors and the website's copies of the rows name no Amazon gate", () => {
    expect([...GATE_NAMES]).toEqual(["deepinfra", "anthropic", "perplexity", "nanogpt", "openai"]);
    expect(GateNameSchema.safeParse("bedrock").success).toBe(false);
    expect(Object.keys(AI_COST_GATE_VENDORS)).toEqual(["deepinfra", "anthropic", "nanogpt", "openai"]);
    expect(Object.hasOwn(PREVIEW_MODEL_MAKERS, AMAZON_LUNA)).toBe(false);
    expect(Object.hasOwn(UI_REF_MODELS, AMAZON_LUNA_REF)).toBe(false);
    for (const locale of ["en", "ro"]) {
      const staff = JSON.parse(readFileSync(new URL(`../../apps/ui/messages/${locale}/staff.json`, import.meta.url), "utf8")) as Record<string, string>;
      expect(Object.keys(staff).filter((key) => key.startsWith("staff.gates.name.")).sort(), locale)
        .toEqual(GATE_NAMES.map((gate) => `staff.gates.name.${gate}`).sort());
    }
  });

  it("the guarded fetch refuses Amazon's address before any gate is asked", async () => {
    let asked = 0;
    const port: PreviewBudgetPort = { execute: async () => { asked += 1; return { status: 200, body: "{}" }; } };
    const fetch = createPreviewGuardedFetch({ deepinfra: port, nanogpt: port });
    const body = JSON.stringify({ model: AMAZON_LUNA, max_completion_tokens: 1024, messages: [{ role: "user", content: "synthetic" }] });
    await expect(fetch(`${AMAZON_BASE_URL}/chat/completions`, { method: "POST", body })).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    const asNanoGpt = JSON.stringify({ model: AMAZON_LUNA, max_completion_tokens: 1024, messages: [{ role: "user", content: "synthetic" }] });
    await expect(fetch("https://api.nano-gpt.com/api/v1/chat/completions", { method: "POST", body: asNanoGpt })).rejects.toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(asked).toBe(0);
  });
});

describe("the server setting must drop the Amazon socket and address before this code starts", () => {
  it("the Amazon socket key is refused in every form of the setting, never ignored", () => {
    expect(() => parsePreviewEnvironmentConfig(JSON.stringify({ ...BASE, bedrock_budget_socket: AMAZON_SOCKET })))
      .toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(() => parsePreviewProviderTestConfig(JSON.stringify({ ...BASE, ...ROSTERS, bedrock_budget_socket: AMAZON_SOCKET })))
      .toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    expect(() => parsePreviewEnvironmentConfig(JSON.stringify({ ...BASE, cache_member_gates: ["deepinfra", "bedrock"] })))
      .toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
    // The same setting without them is read as before.
    expect(parsePreviewEnvironmentConfig(JSON.stringify(BASE))?.gate).toEqual(BASE);
    expect(parsePreviewEnvironmentConfig(JSON.stringify({ ...BASE, cache_member_gates: ["deepinfra", "nanogpt"] }))?.gate.cache_member_gates)
      .toEqual(["deepinfra", "nanogpt"]);
    expect(parsePreviewProviderTestConfig(JSON.stringify({ ...BASE, ...ROSTERS }))?.free_model_ids).toEqual(ROSTERS.free_model_ids);
  });

  it("a line-up naming Amazon's Luna is refused as unreviewed", () => {
    expect(() => parsePreviewProviderTestConfig(JSON.stringify({ ...BASE, ...ROSTERS, free_model_ids: [GLM, HAIKU, AMAZON_LUNA] })))
      .toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
  });

  it("a register sealed with the retired reference still boots once the setting drops Luna's Amazon address", () => {
    const current = JSON.stringify(REFS_THEN.map(previewTargetJsonRow));
    const declared = parseProviderDiscoveryTargets(current, sealedConfigured);
    expect(declared.map((target) => target.providerRef)).toEqual(REFS_THEN);
    expect(() => assertPreviewTargetSet(declared)).not.toThrow();
    // The API's ask-time resolver takes the same pair: the retired reference has no target and is not probed.
    const probes = { readLatest: async () => [], record: async () => undefined };
    expect(() => createProviderDiscoveryResolver({ configuredProviders: sealedConfigured, targets: declared, probes,
      probeFreshnessMs: 60_000, probeTimeoutMs: 1_000 })).not.toThrow();
    // Any other configured provider without its target is still a mismatch, in both places.
    const lessNano = JSON.stringify(REFS_THEN.slice(0, -1).map(previewTargetJsonRow));
    expect(() => parseProviderDiscoveryTargets(lessNano, sealedConfigured)).toThrow("PROVIDER_DISCOVERY_TARGET_SET_MISMATCH");
    expect(() => createProviderDiscoveryResolver({ configuredProviders: sealedConfigured, targets: declared.slice(0, -1), probes,
      probeFreshnessMs: 60_000, probeTimeoutMs: 1_000 })).toThrow("PROVIDER_DISCOVERY_TARGET_SET_MISMATCH");
    // With the address still in the setting, the start refuses: the reference has no row to be checked against.
    const old = JSON.stringify([...REFS_THEN.slice(0, -1).map(previewTargetJsonRow), AMAZON_TARGET_ROW,
      previewTargetJsonRow(REFS_THEN.at(-1)!)]);
    expect(() => assertPreviewTargetSet(parseProviderDiscoveryTargets(old, sealedConfigured))).toThrow("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID");
  });
});

describe("the reviewed-set rule looks past the one retired reference, and only that", () => {
  it("names exactly the removed Amazon reference", () => {
    expect([...PREVIEW_RETIRED_PROVIDER_REFS]).toEqual([AMAZON_LUNA_REF]);
  });

  it("a set sealed with it, and the same set without it, are reviewed sets", () => {
    expect(previewRefsAreReviewedSet(SEALED_REFS)).toBe(true);
    expect(previewRefsAreReviewedSet(PREVIEW_REVIEWED_PROVIDER_REFS)).toBe(true);
    expect(previewRefsAreReviewedSet(REFS_THEN)).toBe(true);
    // An older sealed set (before NanoGPT's reference) with the retired one is still a reviewed set.
    expect(previewRefsAreReviewedSet(SEALED_REFS.filter((ref) => ref !== "preview:gpt-6-luna-nanogpt"))).toBe(true);
  });

  it("everything else about the set is checked as before", () => {
    expect(previewRefsAreReviewedSet([AMAZON_LUNA_REF])).toBe(false);
    expect(previewRefsAreReviewedSet([...SEALED_REFS, AMAZON_LUNA_REF])).toBe(false);
    expect(previewRefsAreReviewedSet([...SEALED_REFS].reverse())).toBe(false);
    expect(previewRefsAreReviewedSet([...PREVIEW_REVIEWED_PROVIDER_REFS, "preview:other"])).toBe(false);
  });
});

describe("the providers page", () => {
  it("never answers Amazon: a target at Amazon's address off the preview is an unchecked host, not a reviewed company", () => {
    const configured = [{ providerRef: "hosted:luna", maker: "OpenAI", adapterKind: "openai-compatible-http" }];
    const targets = parseProviderDiscoveryTargets(JSON.stringify([{ provider_ref: "hosted:luna", base_url: AMAZON_BASE_URL, model: AMAZON_LUNA }]), configured);
    expect(providerCompaniesOfTargets(targets)).toEqual(["host:bedrock-runtime.us-east-1.amazonaws.com"]);
    expect(providerCompaniesOfTargets(parseProviderDiscoveryTargets(JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)),
      PREVIEW_REVIEWED_PROVIDER_REFS.map((providerRef) => ({ providerRef, maker: previewModelRowForRef(providerRef)!.maker,
        adapterKind: previewModelRowForRef(providerRef)!.adapterKind }))))).toEqual(["anthropic", "deepinfra", "openai"]);
  });

  it("the Register's Amazon entry keeps the facts and the wording the owner approved (the legal texts are not changed here)", () => {
    expect(providerRegister(["amazon"])[0]).toBe(AMAZON_BEDROCK_PROVIDER);
    // With no answer from the API the page lists every reviewed company but Amazon.
    expect(providerRegister(null)).not.toContain(AMAZON_BEDROCK_PROVIDER);
    expect(AMAZON_BEDROCK_PROVIDER).toMatchObject({ key: "amazon", provider: "Amazon (OpenAI models)",
      entity: "Amazon Web Services EMEA SARL", homeCountryKey: "legal.providers.luxembourg", locationKey: "legal.providers.unitedStates",
      retentionKey: "legal.providers.retentionAmazon", zeroRetention: "no", training: "no", basisKey: "legal.providers.basisAmazon",
      contact: "aws-EU-privacy@amazon.com", checkedOn: "2026-11-20", purposesConfirmed: true });
  });
});
