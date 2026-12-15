// tests/unit/ai-cost.test.ts
// The Owner's AI cost page, built from the database's two answers: a debate by part, by step and by model, and a span by
// the charges outside any debate and by the vendor that bills them. Every table adds up to its total. Amounts are made up.
import { describe, expect, it } from "vitest";
import { AiCostDebateSchema, AiCostPageSchema } from "@debateai/contract";
import {
  COST_STEP_NAMES,
  COST_STEP_WORDS,
  aiCostVendorOf,
  buildAiCostDebate,
  buildAiCostPage,
  type AiCostDebateAnswer,
  type AiCostGroupAnswer,
  type AiCostSpanAnswer,
  type AiCostSums
} from "@debateai/budget";
import { aiCostGateOf } from "../../apps/api/src/staff/ai-cost.js";

const ROOT = "a1000000-0000-4000-8000-000000000001";
const DIG_OLD = "a2000000-0000-4000-8000-000000000002";
const DIG_NEW = "a3000000-0000-4000-8000-000000000003";
const STRAY = "a4000000-0000-4000-8000-000000000004";

function group(over: Partial<AiCostGroupAnswer> & Pick<AiCostGroupAnswer, "run_id" | "spend_source" | "charge_micros">): AiCostGroupAnswer {
  return { model_role: null, call_site_key: null, provider_ref: "preview:qwen-3-8-flash", maker: "Alibaba", model_id: "Qwen/Qwen3.8-Flash",
    charges: 1, input_tokens: 10, output_tokens: 5, cached_input_tokens: 0, cached_reported_charges: 0,
    list_micros: over.charge_micros, listed_charge_micros: over.charge_micros, listed_charges: 1, fallback_charges: 0, ...over };
}

const SUM_FIELDS = ["charge_micros", "charges", "input_tokens", "output_tokens", "cached_input_tokens", "cached_reported_charges",
  "list_micros", "listed_charge_micros", "listed_charges", "fallback_charges"] as const;
function added(lines: readonly AiCostSums[]): Record<string, number> {
  return Object.fromEntries(SUM_FIELDS.map((field) => [field, lines.reduce((total, line) => total + line[field], 0)]));
}
const sumsOf = (line: AiCostSums): Record<string, number> => Object.fromEntries(SUM_FIELDS.map((field) => [field, line[field]]));

const DEBATE: AiCostDebateAnswer = {
  root_run_id: ROOT, started_at: "2026-11-20T10:00:00.000Z", plan_tier: "PAID", publication_ref: null,
  runs: [
    { run_id: ROOT, parent_run_id: null, started_at: "2026-11-20T10:00:00.000Z", public_dig: false },
    { run_id: DIG_NEW, parent_run_id: ROOT, started_at: "2026-11-22T10:00:00.000Z", public_dig: true },
    { run_id: DIG_OLD, parent_run_id: ROOT, started_at: "2026-11-21T10:00:00.000Z", public_dig: false }
  ],
  groups: [
    group({ run_id: ROOT, spend_source: "RUN", call_site_key: "JUDGE:defender:root0:r0:p0", charge_micros: 40, charges: 4, cached_input_tokens: 6, cached_reported_charges: 2 }),
    group({ run_id: ROOT, spend_source: "RUN", call_site_key: "JUDGE:defender:root1:r2:p3", charge_micros: 30, charges: 3,
      provider_ref: "preview:claude-haiku-5-5", maker: "Anthropic", model_id: "claude-haiku-5-5", list_micros: 50, fallback_charges: 1 }),
    group({ run_id: ROOT, spend_source: "RUN", call_site_key: null, provider_ref: "search:perplexity-search-fast", maker: null, model_id: null, charge_micros: 7, charges: 7 }),
    group({ run_id: ROOT, spend_source: "RUN_UNANSWERED", charge_micros: 9 }),
    group({ run_id: ROOT, spend_source: "STORY", call_site_key: "STORY:STORYTELLER", charge_micros: 20 }),
    group({ run_id: ROOT, spend_source: "STORY_UNANSWERED", charge_micros: 3 }),
    group({ run_id: DIG_OLD, spend_source: "PATH_REWRITE", call_site_key: "PATH_REWRITE:WRITER", charge_micros: 11 }),
    group({ run_id: DIG_NEW, spend_source: "PATH_CLIMB", call_site_key: "PATH_CLIMB:CHECKER", charge_micros: 13, list_micros: 0, listed_charge_micros: 0, listed_charges: 0 }),
    group({ run_id: DIG_NEW, spend_source: "BRAND_NEW_SOURCE", call_site_key: "SOMETHING:new", charge_micros: 2 }),
    group({ run_id: STRAY, spend_source: "PATH_REWRITE", charge_micros: 1 })
  ],
  site_paid: { charge_micros: 50, charges: 5 }
};

describe("one debate's AI cost", () => {
  const view = buildAiCostDebate(DEBATE);

  it("fits the contract", () => {
    expect(AiCostDebateSchema.safeParse(view).success).toBe(true);
  });

  it("every table adds up to the total, field by field", () => {
    expect(sumsOf(view.total)).toEqual(added(DEBATE.groups));
    expect(added(view.parts)).toEqual(sumsOf(view.total));
    expect(added(view.steps)).toEqual(sumsOf(view.total));
    expect(added(view.models)).toEqual(sumsOf(view.total));
  });

  it("parts: the debate without its story, the story, then each dig oldest first; a run nobody listed still has its line", () => {
    expect(view.parts.map((part) => [part.kind, part.run_id, part.charge_micros, part.public_dig])).toEqual([
      ["DEBATE", ROOT, 40 + 30 + 7 + 9, false],
      ["STORY", ROOT, 20 + 3, false],
      ["DIG", DIG_OLD, 11, false],
      ["DIG", DIG_NEW, 13 + 2, true],
      ["DIG", STRAY, 1, false]
    ]);
  });

  it("leaves the story out when it has no charge", () => {
    const parts = buildAiCostDebate({ ...DEBATE, groups: DEBATE.groups.filter((line) => !line.spend_source.startsWith("STORY")) }).parts;
    expect(parts.map((part) => part.kind)).toEqual(["DEBATE", "DIG", "DIG", "DIG"]);
  });

  it("steps: by the read-out's step codes, dearest first, with its words; a code without words keeps its line", () => {
    expect(view.steps.map((step) => [step.code, step.charge_micros])).toEqual([
      ["JUDGE:defender", 70], ["STORY:STORYTELLER", 20], ["PATH_CLIMB:CHECKER", 13], ["PATH_REWRITE:WRITER", 11], ["RUN_UNANSWERED", 9],
      ["WEB_SEARCH", 7], ["STORY_UNANSWERED", 3], ["BRAND_NEW_SOURCE/SOMETHING:new", 2], ["PATH_REWRITE", 1]
    ]);
    expect(view.steps[0]!.words).toBe(COST_STEP_WORDS["JUDGE:defender"]);
    expect(view.steps[0]!.name).toBe(COST_STEP_NAMES["JUDGE:defender"]);
    expect(view.steps.find((step) => step.code === "BRAND_NEW_SOURCE/SOMETHING:new")).toMatchObject({ name: null, words: null });
  });

  it("models: by provider, maker and model, dearest first", () => {
    expect(view.models.map((model) => [model.provider_ref, model.model_id, model.charge_micros])).toEqual([
      ["preview:qwen-3-8-flash", "Qwen/Qwen3.8-Flash", 40 + 9 + 20 + 3 + 11 + 13 + 2 + 1],
      ["preview:claude-haiku-5-5", "claude-haiku-5-5", 30],
      ["search:perplexity-search-fast", null, 7]
    ]);
  });

  it("unanswered: the calls sent and never answered, of the debate and of its story", () => {
    expect(view.unanswered).toEqual({ charge_micros: 9 + 3, charges: 2 });
  });

  it("refuses an amount that is not a whole number", () => {
    expect(() => buildAiCostDebate({ ...DEBATE, groups: [group({ run_id: ROOT, spend_source: "RUN", charge_micros: 1.5 })] }))
      .toThrowError(expect.objectContaining({ code: "AI_COST_ANSWER_INVALID" }));
  });

  it("what the site paid (0267): as the database sent it; above the total it is left out alone and the debate is named; not a number refuses", () => {
    expect(view.site_paid).toEqual({ charge_micros: 50, charges: 5 });
    expect(buildAiCostDebate({ ...DEBATE, site_paid: { charge_micros: 0, charges: 0 } }).site_paid).toEqual({ charge_micros: 0, charges: 0 });
    for (const site_paid of [{ charge_micros: view.total.charge_micros + 1, charges: 1 }, { charge_micros: 1, charges: view.total.charges + 1 }]) {
      const refused: (string | null)[] = [];
      const above = buildAiCostDebate({ ...DEBATE, site_paid }, (root) => refused.push(root));
      expect(above.site_paid).toBeNull();
      expect(above.total).toEqual(view.total);
      expect(refused).toEqual([ROOT]);
      expect(AiCostDebateSchema.safeParse(above).success).toBe(true);
    }
    for (const site_paid of [{ charge_micros: -1, charges: 0 }, { charge_micros: 0.5, charges: 0 }]) {
      expect(() => buildAiCostDebate({ ...DEBATE, site_paid })).toThrowError(expect.objectContaining({ code: "AI_COST_ANSWER_INVALID" }));
    }
  });
});

const SPAN: AiCostSpanAnswer = {
  from: "2026-11-27", to: "2026-12-03", total: { charge_micros: 500, charges: 60, site_paid_micros: 70, site_paid_charges: 9 },
  debate_count: 3, median_micros: 120.5, ninetieth_micros: 300,
  dearest: [{ root_run_id: ROOT, started_at: "2026-11-20T10:00:00.000Z", plan_tier: "PAID", publication_ref: null, digs: 2,
    charge_micros: 300, charges: 30, list_micros: 350, listed_charge_micros: 280, listed_charges: 28, site_paid_micros: 60, site_paid_charges: 8 }],
  outside: [
    { spend_source: "PRE_START", charge_micros: 40, charges: 8 },
    { spend_source: "QUESTION_CHECK", charge_micros: 15, charges: 5 },
    { spend_source: "SOMETHING_NEW", charge_micros: 5, charges: 1 }
  ],
  vendors: [
    { month: "2026-12", provider_ref: "preview:deepseek-v4-1-flash-1017", charge_micros: 100, charges: 10 },
    { month: "2026-12", provider_ref: "preview:qwen-3-8-flash", charge_micros: 50, charges: 5 },
    // The removed Amazon route's ref: no gate maps it any more, so any charge under it would keep a line of its own.
    { month: "2026-12", provider_ref: "preview:gpt-6-luna", charge_micros: 30, charges: 3 },
    { month: "2026-12", provider_ref: "preview:gpt-6-luna-nanogpt", charge_micros: 20, charges: 2 },
    { month: "2026-12", provider_ref: "search:perplexity-search-fast", charge_micros: 9, charges: 9 },
    { month: "2026-12", provider_ref: "preview:claude-haiku-5-5", charge_micros: 8, charges: 1 },
    { month: "2026-12", provider_ref: "unknown:somewhere", charge_micros: 4, charges: 1 },
    { month: "2026-11", provider_ref: "preview:fixture-a", charge_micros: 70, charges: 7 }
  ]
};

describe("a span's AI cost", () => {
  const page = buildAiCostPage(SPAN, 7, aiCostGateOf);

  it("fits the contract", () => {
    expect(AiCostPageSchema.safeParse(page).success).toBe(true);
  });

  it("adds each provider ref up under the vendor that bills it; a ref nobody can map keeps its own line", () => {
    expect(page.vendors.map((line) => [line.month, line.vendor, line.charge_micros, line.charges])).toEqual([
      ["2026-12", "DeepInfra", 150, 15],
      ["2026-12", "preview:gpt-6-luna", 30, 3],
      ["2026-12", "NanoGPT", 20, 2],
      ["2026-12", "Perplexity", 9, 9],
      ["2026-12", "Anthropic", 8, 1],
      ["2026-12", "unknown:somewhere", 4, 1],
      ["2026-11", "DeepInfra", 70, 7]
    ]);
    const vendorSum = page.vendors.reduce((total, line) => total + line.charge_micros, 0);
    expect(vendorSum).toBe(SPAN.vendors.reduce((total, line) => total + line.charge_micros, 0));
    expect(page.vendors.reduce((total, line) => total + line.charges, 0)).toBe(SPAN.vendors.reduce((total, line) => total + line.charges, 0));
  });

  it("outside: each source with the read-out's words where it has them, dearest first, adding up to what was sent", () => {
    expect(page.outside).toEqual([
      { source: "PRE_START", name: COST_STEP_NAMES["PRE_START"], words: COST_STEP_WORDS["PRE_START"], charge_micros: 40, charges: 8 },
      { source: "QUESTION_CHECK", name: COST_STEP_NAMES["QUESTION_CHECK"], words: COST_STEP_WORDS["QUESTION_CHECK"], charge_micros: 15, charges: 5 },
      { source: "SOMETHING_NEW", name: null, words: null, charge_micros: 5, charges: 1 }
    ]);
  });

  it("every source a charge outside a debate can have has plain words", () => {
    for (const source of ["SUPPORT", "LANGUAGE_CHECK", "QUESTION_CHECK", "ASK_CLARIFY", "PRE_START", "SYNTHESIS_CHECK"]) {
      expect(COST_STEP_WORDS[source], source).toEqual(expect.any(String));
      expect(COST_STEP_NAMES[source], source).toEqual(expect.any(String));
    }
  });

  it("the debates: their count, a rounded median, and the dearest as sent", () => {
    expect(page.debates).toEqual({ count: 3, median_micros: 121, ninetieth_micros: 300, dearest: SPAN.dearest });
    expect(page).toMatchObject({ days: 7, from: SPAN.from, to: SPAN.to, total: SPAN.total });
  });

  it("what the site paid (0267): beside the span's total and each debate's, never above it", () => {
    expect(page.total).toEqual({ charge_micros: 500, charges: 60, site_paid_micros: 70, site_paid_charges: 9 });
    expect(page.debates.dearest[0]).toMatchObject({ charge_micros: 300, site_paid_micros: 60, site_paid_charges: 8 });
    // Above its own total: that figure alone is left out, the line and the page stay, and the debate (or the span's line) is named.
    const refused: (string | null)[] = [];
    const total = buildAiCostPage({ ...SPAN, total: { ...SPAN.total, site_paid_micros: 501 } }, 7, aiCostGateOf, (root) => refused.push(root));
    expect(total.total).toEqual({ charge_micros: 500, charges: 60, site_paid_micros: null, site_paid_charges: null });
    expect(total.debates.dearest[0]).toMatchObject({ site_paid_micros: 60 });
    const line = buildAiCostPage({ ...SPAN, dearest: [{ ...SPAN.dearest[0]!, site_paid_charges: 31 }] }, 7, aiCostGateOf, (root) => refused.push(root));
    expect(line.debates.dearest[0]).toMatchObject({ charge_micros: 300, site_paid_micros: null, site_paid_charges: null });
    expect(line.total.site_paid_micros).toBe(70);
    expect(refused).toEqual([null, ROOT]);
    expect(AiCostPageSchema.safeParse(line).success).toBe(true);
    expect(() => buildAiCostPage({ ...SPAN, total: { ...SPAN.total, site_paid_micros: -1 } }, 7, aiCostGateOf))
      .toThrowError(expect.objectContaining({ code: "AI_COST_ANSWER_INVALID" }));
  });

  it("names the vendor of a ref from its gate, and of a web search", () => {
    expect(aiCostVendorOf("search:perplexity-search-fast", () => undefined)).toBe("Perplexity");
    expect(aiCostVendorOf("preview:gpt-6-luna-nanogpt", aiCostGateOf)).toBe("NanoGPT");
    expect(aiCostVendorOf("preview:gpt-6-luna", aiCostGateOf)).toBe("preview:gpt-6-luna");
    expect(aiCostVendorOf("preview:anything", () => "a-gate-nobody-knows")).toBe("preview:anything");
  });
});
