/**
 * The "not served to us" seating rule: a reviewed row its provider does not serve to the site's account (`notServedToUs`)
 * may not be seated by a new settings version, check-version names a version that seats it, and the providers page leaves
 * its company out. One real row carries the mark (NanoGPT's GPT-6 Luna); these tests add one made-up marked row to the reviewed rows (the
 * rows module is replaced for every importer, the providers package's own files included) and walk each path that reads
 * the mark: the line-up rule, the answer-seat rule (providers and the publish kit), check-version's code and its step, and
 * the providers page. Each assertion fails if its function stops finding the marked row.
 */
import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";

/** The made-up marked row: NanoGPT's connection with a model id of its own, and its own ref. */
const MARKED_MODEL = "made-up/marked-model-11";
const MARKED_REF = "preview:made-up-marked-11";

vi.mock("../../packages/providers/src/preview-models.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../packages/providers/src/preview-models.js")>();
  const luna = original.previewModelRow("openai/gpt-6-luna")!;
  const marked = Object.freeze({ ...luna, model: MARKED_MODEL, notServedToUs: true as const });
  const rowOf = (model: unknown) => model === MARKED_MODEL ? marked : original.previewModelRow(model);
  // The real functions look rows up inside their own module, where the made-up row is not; these two only add that row
  // to the lookup and leave the decision to the real previewRowUnseatableReason, which is what is under test.
  return {
    ...original,
    PREVIEW_MODEL_ROWS: Object.freeze([...original.PREVIEW_MODEL_ROWS, marked]),
    PREVIEW_REVIEWED_PROVIDER_REFS: Object.freeze([...original.PREVIEW_REVIEWED_PROVIDER_REFS, MARKED_REF]),
    previewModelRow: rowOf,
    previewModelRowForRef: (ref: unknown) => ref === MARKED_REF ? marked : original.previewModelRowForRef(ref),
    previewModelRowForEndpoint: (baseUrl: string, model: string) =>
      model === MARKED_MODEL && baseUrl === marked.baseUrl ? marked : original.previewModelRowForEndpoint(baseUrl, model),
    previewModelUnseatableReason: (model: unknown) => original.previewRowUnseatableReason(rowOf(model)),
    previewModelSeatable: (model: unknown) => rowOf(model) !== undefined && original.previewRowUnseatableReason(rowOf(model)) === null
  };
});

const {
  PREVIEW_REVIEWED_PROVIDER_REFS, assertPreviewLineUpSeatable, parsePreviewEnvironmentConfig, parseProviderDiscoveryTargets,
  previewModelRow, previewModelSeatable, previewModelUnseatableReason, previewNotServedToUsSeatRefs, previewRowUnseatableReason,
  previewTargetJsonRow, providerCompaniesOfTargets
} = await import("@debateai/providers");
const { sealedPreviewLineUpFromValue, settingsGateNotServedToUsCodes } = await import("@debateai/register");
const { checkRunnerSettingsVersion } = await import("../../apps/runner/src/settings-check.js");
const { previewAnswerSeatRefs } = await import("../../deploy/preview-auth-dev/v1/publish-register-v2.js");
type RunnerCheckReaders = import("../../apps/runner/src/settings-check.js").RunnerCheckReaders;
type RunnerCheckEnvironment = import("../../apps/runner/src/settings-check.js").RunnerCheckEnvironment;

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const HAIKU_REF = "preview:claude-haiku-5-5";
const MARKED_TARGET = Object.freeze({ provider_ref: MARKED_REF, base_url: "https://api.nano-gpt.com/api/v1", model: MARKED_MODEL,
  input_price_micros_per_million: 110_000, output_price_micros_per_million: 440_000, thinking_parameter: "reasoning_effort",
  thinking_levels: ["high"], context_window_tokens: 110_000 });
const rowOfRef = (providerRef: string) => previewModelRow(providerRef === MARKED_REF ? MARKED_MODEL : previewTargetJsonRow(providerRef).model)!;
const configured = (refs: readonly string[]) => refs.map((providerRef) => ({ providerRef, maker: rowOfRef(providerRef).maker,
  adapterKind: rowOfRef(providerRef).adapterKind }));

describe("the made-up marked row stands where a real one would", () => {
  it("is a reviewed row with the mark", () => {
    expect(previewModelRow(MARKED_MODEL)).toMatchObject({ provider: "nanogpt", notServedToUs: true });
    expect(PREVIEW_REVIEWED_PROVIDER_REFS.at(-1)).toBe(MARKED_REF);
  });

  it("the mark becomes the reason not_served_to_us, in the real decision, and only the mark does", () => {
    const marked = previewModelRow(MARKED_MODEL)!;
    expect(previewRowUnseatableReason(marked)).toBe("not_served_to_us");
    const { notServedToUs: _mark, ...unmarked } = marked;
    expect(previewRowUnseatableReason(unmarked)).toBeNull();
    expect(previewRowUnseatableReason(undefined)).toBeNull();
    // Through the model-level functions every path below asks.
    expect(previewModelUnseatableReason(MARKED_MODEL)).toBe("not_served_to_us");
    expect(previewModelSeatable(MARKED_MODEL)).toBe(false);
    expect(previewModelUnseatableReason(GLM)).toBeNull();
    expect(previewModelSeatable(GLM)).toBe(true);
  });
});

describe("a new settings version may not seat a model its provider does not serve to us", () => {
  it("a line-up that names it is refused with its own reason, the free list first", () => {
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK] })).not.toThrow();
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: [GLM, MARKED_MODEL], premium_model_ids: [GLM, DEEPSEEK, MARKED_MODEL] }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:not_served_to_us");
    expect(() => assertPreviewLineUpSeatable({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, MARKED_MODEL] }))
      .toThrow("PREVIEW_LINE_UP_POLICY_INVALID:premium_model_ids:not_served_to_us");
  });

  it("an answer seat on its ref is named, each once, in order", () => {
    expect(previewNotServedToUsSeatRefs(["preview:fixture-a", MARKED_REF, "preview:fixture-b", MARKED_REF])).toEqual([MARKED_REF]);
    expect(previewNotServedToUsSeatRefs(["preview:fixture-a", HAIKU_REF])).toEqual([]);
  });

  it("the publish kit refuses a seat on it in its own words", () => {
    expect(() => previewAnswerSeatRefs({ writer: MARKED_REF, checker: HAIKU_REF })).toThrow("PREVIEW_REGISTER_SNAPSHOT_REFUSED: answer-seat-not-served-to-us");
    expect(() => previewAnswerSeatRefs({ writer: HAIKU_REF, checker: "preview:fixture-b", storyChecker: MARKED_REF }))
      .toThrow("PREVIEW_REGISTER_SNAPSHOT_REFUSED: answer-seat-not-served-to-us");
  });
});

describe("check-version names a version that seats it", () => {
  it("SETTINGS_GATE_NOT_SERVED_TO_US:<model> for every seatable model with the mark, sorted and once", () => {
    expect(settingsGateNotServedToUsCodes({ seatable: [GLM, MARKED_MODEL, MARKED_MODEL] })).toEqual([`SETTINGS_GATE_NOT_SERVED_TO_US:${MARKED_MODEL}`]);
    expect(settingsGateNotServedToUsCodes({ seatable: [GLM, DEEPSEEK] })).toEqual([]);
  });

  it("the runner half's step reports it for a sealed line-up that names it", async () => {
    const refs = [...PREVIEW_REVIEWED_PROVIDER_REFS.filter((ref) => ref !== MARKED_REF)];
    const targets = parseProviderDiscoveryTargets(JSON.stringify([...refs.map(previewTargetJsonRow), MARKED_TARGET]), configured([...refs, MARKED_REF]));
    const gate = parsePreviewEnvironmentConfig(JSON.stringify({ budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock",
      deployment: "v3-preview", requested_thinking_level: "high", scope_id: "not-served-fixture",
      anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
      nanogpt_budget_socket: "/run/debateai-v3-preview/nanogpt-budget-v1.sock" }))!.gate;
    const sealed = (free: readonly string[], premium: readonly string[]) =>
      sealedPreviewLineUpFromValue({ kind: "PREVIEW_LINE_UP_POLICY", free_model_ids: free, premium_model_ids: premium, thinking_levels: null });
    const readers = (premium: readonly string[]): RunnerCheckReaders => ({
      readSite: async () => ({ declaredProviderTargets: targets }) as never,
      loadVersion: async () => ({}) as never,
      readRoleRefs: async () => ["preview:fixture-a", "preview:fixture-b", "preview:fixture-a", "preview:fixture-b"],
      readLineUp: async () => sealed([GLM, DEEPSEEK], premium),
      readCallBounds: async () => [],
      contractHashRefusals: async () => [],
      readVersionFacts: async () => ({ sealed: true, publicationKind: "GENERAL", snapshotSha256: "a".repeat(64) })
    }) as RunnerCheckReaders;
    const environment = Object.freeze({ REGISTER_VERSION: 17, RELEASE_KEY: "r17-" + "0123456789ab", DEPLOYMENT_MODE: "local", NODE_ENV: "test",
      PROVIDER_DISCOVERY_TARGETS_JSON: "[]", PREVIEW_GATE_SETTINGS: gate, PREVIEW_ENV_LINE_UP: undefined, CLAIM_MS: 7200000,
      CLAIM_MARGIN_MS: 1000 }) as RunnerCheckEnvironment;
    const check = (premium: readonly string[]) => checkRunnerSettingsVersion({ pool: {} as Pool, environment, version: 18, readers: readers(premium) });
    expect((await check([GLM, DEEPSEEK, MARKED_MODEL])).codes).toContain(`SETTINGS_GATE_NOT_SERVED_TO_US:${MARKED_MODEL}`);
    expect((await check([GLM, DEEPSEEK])).codes).not.toContain(`SETTINGS_GATE_NOT_SERVED_TO_US:${MARKED_MODEL}`);
  });
});

describe("the providers page leaves out a target that is exactly the marked row", () => {
  it("its company is not answered for it, and another company's target beside it still is", () => {
    // NanoGPT's own GPT-6 Luna carries the mark too (the site calls that model at OpenAI), so no NanoGPT target counts.
    const luna = previewTargetJsonRow("preview:gpt-6-luna-nanogpt");
    const openai = previewTargetJsonRow("preview:gpt-6-luna-openai");
    const lunaOnly = parseProviderDiscoveryTargets(JSON.stringify([luna]), configured(["preview:gpt-6-luna-nanogpt"]));
    const markedOnly = parseProviderDiscoveryTargets(JSON.stringify([MARKED_TARGET]), configured([MARKED_REF]));
    const both = parseProviderDiscoveryTargets(JSON.stringify([luna, MARKED_TARGET]), configured(["preview:gpt-6-luna-nanogpt", MARKED_REF]));
    const withOpenAi = parseProviderDiscoveryTargets(JSON.stringify([openai, MARKED_TARGET]), configured(["preview:gpt-6-luna-openai", MARKED_REF]));
    expect(providerCompaniesOfTargets(markedOnly)).toEqual([]);
    expect(providerCompaniesOfTargets(lunaOnly)).toEqual([]);
    expect(providerCompaniesOfTargets(both)).toEqual([]);
    expect(providerCompaniesOfTargets(withOpenAi)).toEqual(["openai"]);
  });
});
