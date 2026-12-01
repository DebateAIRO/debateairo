import { PREVIEW_MODEL_MAKERS } from "./previewPlanRoster.js";

/**
 * The company that makes the model a provider ref (or a model id) names, as far as the browser can tell, for the staff pages
 * that let the Owner choose a writer and a checker of different companies. The reviewed refs are read exactly (this mirrors
 * packages/providers/src/preview-models.ts PREVIEW_PROVIDER_REF_MODELS, kept here so the browser bundle does not import the
 * provider package; tests/unit/model-company.test.ts checks they agree); any other ref by the family or company word in it.
 * Null when it cannot tell: the server stays the judge (it uses today's order when the two are of one company).
 */
export const PREVIEW_PROVIDER_REF_MODELS: Readonly<Record<string, string>> = Object.freeze({
  "preview:fixture-a": "zai-org/GLM-5.3-Flash",
  "preview:fixture-b": "zai-org/GLM-5.3-Flash",
  "preview:deepseek-v4-1-flash": "deepseek-ai/DeepSeek-V4.1-Flash",
  "preview:deepseek-v4-1-flash-1017": "deepseek-ai/DeepSeek-V4.1-Flash-1017",
  "preview:mimo-v2-6-pro": "XiaomiMiMo/MiMo-V2.6-Pro",
  "preview:qwen-3-8-flash": "Qwen/Qwen3.8-Flash",
  "preview:claude-haiku-5-5": "claude-haiku-5-5",
  "preview:gpt-6-luna": "us.openai.gpt-6-luna",
  "preview:gpt-6-luna-nanogpt": "openai/gpt-6-luna"
});

/** A word in a ref or model id, and the company it names. The first that matches wins. */
const COMPANY_WORDS: readonly (readonly [RegExp, string])[] = Object.freeze([
  [/claude|anthropic|haiku|sonnet|opus/u, "Anthropic"],
  [/gpt|openai|luna/u, "OpenAI"],
  [/gemini|google/u, "Google"],
  [/qwen|alibaba/u, "Alibaba"],
  [/deepseek/u, "DeepSeek"],
  [/mimo|xiaomi/u, "Xiaomi"],
  [/glm|zai|z-ai|zhipu/u, "Z.AI"],
  [/grok|xai/u, "xAI"],
  [/llama|meta-/u, "Meta"],
  [/mistral/u, "Mistral"]
] as const);

export function companyOfModelRef(ref: string): string | null {
  const model = PREVIEW_PROVIDER_REF_MODELS[ref] ?? ref;
  const known = PREVIEW_MODEL_MAKERS[model];
  if (known !== undefined) return known;
  const lower = ref.toLowerCase();
  return COMPANY_WORDS.find(([word]) => word.test(lower))?.[1] ?? null;
}

/** True when the two refs may stand as a writer and its checker: never the same ref, never two models of one known company. */
export function ofOtherCompanies(writer: string, checker: string): boolean {
  if (writer === checker) return false;
  const [one, two] = [companyOfModelRef(writer), companyOfModelRef(checker)];
  return one === null || two === null || one !== two;
}
