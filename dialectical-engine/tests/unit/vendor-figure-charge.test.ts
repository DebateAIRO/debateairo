import { describe, expect, it } from "vitest";
import {
  CostEnvelopeGuard,
  chargeMicrosForUsage,
  settledChargeForUsage,
  vendorFigureMicros,
  type ListFallbackNote,
  type ModelSpendEntry,
  type ModelSpendStore,
  type ProviderTargetPrice
} from "@debateai/budget";
import {
  OpenAICompatibleProviderGateway,
  PREVIEW_REPORTED_COST_MEMBER,
  previewModelRow,
  previewTargetChargePrice,
  type ProviderCostEnvelopeSeam
} from "@debateai/providers";
import { framedFixturePacket } from "../support/framed-packet.js";

/**
 * A person's quota is charged what the vendor really billed for each call: DeepInfra's `usage.estimated_cost` and
 * NanoGPT's `usage.cost`, read from their decimal text into whole micro-units (rounded up), never above the call's
 * list-price figure. A figure that is missing, unreadable, zero, negative or above that figure is not used: the call
 * is charged at its list price and the guard says so (`reportListFallback`).
 *
 * The prices and ceilings below are made-up test numbers; one micro-unit is a millionth of a dollar, so a price per
 * million tokens is also micro-units per token.
 */
const PRICE: ProviderTargetPrice = Object.freeze({ inputMicrosPerMillionTokens: 200_000, outputMicrosPerMillionTokens: 600_000,
  reportedCostMember: "estimated_cost" as const });
// 10,000 x 0.20 = 2,000 and 1,000 x 0.60 = 600: the list-price figure of every call below is 2,600 micro-units.
const COUNTS = Object.freeze({ promptTokens: 10_000, completionTokens: 1_000 });
const LIST = 2_600;

function raw(extra: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  return { prompt_tokens: 10_000, completion_tokens: 1_000, total_tokens: 11_000, prompt_tokens_details: { cached_tokens: 6_000 }, ...extra };
}

describe("a vendor's cost figure in micro-units", () => {
  it("reads the decimal text exactly and rounds up to a whole micro-unit", () => {
    expect(vendorFigureMicros("0.0013")).toBe(1_300);
    expect(vendorFigureMicros("0.000123")).toBe(123);
    expect(vendorFigureMicros("0.0001231")).toBe(124);
    expect(vendorFigureMicros("1.5E-4")).toBe(150);
    expect(vendorFigureMicros(" 0.002 ")).toBe(2_000);
    expect(vendorFigureMicros(0.0013)).toBe(1_300);
    expect(vendorFigureMicros(1.23e-7)).toBe(1);
    expect(vendorFigureMicros(0.0006536749999999999)).toBe(654);
  });

  it("names why a figure cannot be used", () => {
    expect(vendorFigureMicros(undefined)).toBe("MISSING");
    expect(vendorFigureMicros(null)).toBe("MISSING");
    for (const zero of ["0", "0.000", "-0", 0, "0e5"]) expect(vendorFigureMicros(zero), String(zero)).toBe("ZERO");
    expect(vendorFigureMicros("-0.001")).toBe("NEGATIVE");
    expect(vendorFigureMicros(-0.001)).toBe("NEGATIVE");
    for (const bad of ["", "abc", "0.1.2", "$0.01", "1e300", "1e-300", true, {}, [], Number.NaN, Number.POSITIVE_INFINITY, "9".repeat(60)]) {
      expect(vendorFigureMicros(bad), String(bad)).toBe("UNREADABLE");
    }
  });
});

describe("the settled charge of one call", () => {
  it("is the vendor's figure when it is positive and not above the list-price figure", () => {
    expect(chargeMicrosForUsage(PRICE, COUNTS)).toBe(LIST);
    expect(settledChargeForUsage(PRICE, COUNTS, raw({ estimated_cost: "0.0013" })))
      .toEqual({ chargeMicros: 1_300, listMicros: LIST, basis: "VENDOR_FIGURE" });
    // Exactly the list-price figure is still the vendor's.
    expect(settledChargeForUsage(PRICE, COUNTS, raw({ estimated_cost: "0.0026" })))
      .toEqual({ chargeMicros: LIST, listMicros: LIST, basis: "VENDOR_FIGURE" });
  });

  it("falls back to the list-price figure, and says why, for every figure it cannot use", () => {
    const cases: ReadonlyArray<readonly [Readonly<Record<string, unknown>>, string]> = [
      [{}, "MISSING"],
      [{ estimated_cost: null }, "MISSING"],
      [{ estimated_cost: "n/a" }, "UNREADABLE"],
      [{ estimated_cost: "0" }, "ZERO"],
      [{ estimated_cost: "-0.0005" }, "NEGATIVE"],
      [{ estimated_cost: "0.0026001" }, "ABOVE_LIST"],
      [{ estimated_cost: "0.0013", completion_tokens: "1000" }, "USAGE_MALFORMED"]
    ];
    for (const [extra, fallback] of cases) {
      expect(settledChargeForUsage(PRICE, COUNTS, raw(extra)), fallback)
        .toEqual({ chargeMicros: LIST, listMicros: LIST, basis: "LIST_FALLBACK", fallback });
    }
    // A figure in another member is not this vendor's bill.
    expect(settledChargeForUsage(PRICE, COUNTS, raw({ cost: 0.0013 }))).toMatchObject({ chargeMicros: LIST, fallback: "MISSING" });
  });

  it("a target whose vendor states no cost is charged its list price, or its vendor's own price steps", () => {
    const { reportedCostMember: _, ...plain } = PRICE;
    expect(settledChargeForUsage(plain, COUNTS, raw({ estimated_cost: "0.0013" })))
      .toEqual({ chargeMicros: LIST, listMicros: LIST, basis: "LIST_PRICE" });
    const haiku = previewModelRow("claude-haiku-5-5")!;
    const priced = previewTargetChargePrice(true, haiku, { inputMicrosPerMillionTokens: 100_000, outputMicrosPerMillionTokens: 500_000 })!;
    expect(priced.reportedCostMember).toBeUndefined();
    expect(settledChargeForUsage(priced, COUNTS, raw({}))).toMatchObject({ basis: "VENDOR_PRICES" });
  });

  it("names where each reviewed provider states its cost, and reads it from DeepInfra's and NanoGPT's rows only", () => {
    expect(PREVIEW_REPORTED_COST_MEMBER).toEqual({ deepinfra: "estimated_cost", anthropic: undefined, bedrock: undefined, nanogpt: "cost" });
    const declared = Object.freeze({ inputMicrosPerMillionTokens: 1, outputMicrosPerMillionTokens: 1 });
    for (const model of ["zai-org/GLM-5.3-Flash", "deepseek-ai/DeepSeek-V4.1-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "XiaomiMiMo/MiMo-V2.6-Pro"]) {
      const row = previewModelRow(model)!;
      expect(previewTargetChargePrice(true, row, declared), model).toEqual({ ...declared, reportedCostMember: "estimated_cost" });
    }
    // The same model at an address that is not its reviewed row's keeps the declared price as it is.
    expect(previewTargetChargePrice(true, { baseUrl: "https://relay.example.test/v1", model: "zai-org/GLM-5.3-Flash" }, declared)).toBe(declared);
  });
});

describe("end to end · DeepInfra's figure becomes the ledger row", () => {
  const glm = previewModelRow("zai-org/GLM-5.3-Flash")!;
  const price = previewTargetChargePrice(true, glm, { inputMicrosPerMillionTokens: 200_000, outputMicrosPerMillionTokens: 600_000 })!;
  const RUN = "run-vendor-figure";

  function fakeStore(): { store: ModelSpendStore; written: ModelSpendEntry[] } {
    const written: ModelSpendEntry[] = [];
    const sum = (source: string) => async (): Promise<number> => written
      .filter((entry) => entry.spendSource === source).reduce((total, entry) => total + entry.chargeMicros, 0);
    return { written, store: {
      recordSpend: async (entry) => { written.push(entry); },
      readRunSpentMicros: sum("RUN"), readRunStorySpentMicros: sum("STORY"), readRunPathRewriteSpentMicros: sum("PATH_REWRITE"),
      readRunInvestigationReportSpentMicros: sum("INVESTIGATION_REPORT"), readDaySpentMicros: async () => 0,
      admitNewRun: async () => Object.freeze({ admitted: true, committedMicros: 0 })
    } };
  }

  function gatewayReplying(usages: readonly Readonly<Record<string, unknown>>[]): OpenAICompatibleProviderGateway {
    let posts = 0;
    return new OpenAICompatibleProviderGateway({
      endpoint: glm.baseUrl, model: glm.model, maker: glm.maker,
      fetchImplementation: async () => {
        const usage = usages[posts++];
        return new Response(JSON.stringify({ id: `chat_${posts}`, object: "chat.completion", model: glm.model,
          choices: [{ index: 0, message: { role: "assistant", content: "{\"ok\":true}" }, finish_reason: "stop" }], usage }),
        { status: 200, headers: { "content-type": "application/json" } });
      },
      sleepImplementation: async () => undefined,
      persistRawArtifact: async (artifact) => artifact.artifactId,
      appendLedgerEntry: async () => "ledger:1",
      assertNoOpenWriteTransaction: () => undefined
    });
  }

  function call(costEnvelope: ProviderCostEnvelopeSeam) {
    return { runId: RUN, subjectItemId: "node:vendor", callSiteKey: "JUDGE", role: "JUDGE" as const, lane: "served" as const,
      bound: { maxAttempts: 1, tokenCeiling: 4_096, deadlineMs: 5_000 }, contractHash: "contract:vendor",
      providerRef: "preview:glm", packet: framedFixturePacket("vendor"), costEnvelope };
  }

  it("charges each call DeepInfra's own figure, and a call with an unusable figure its list price with a note", async () => {
    const { store, written } = fakeStore();
    const notes: ListFallbackNote[] = [];
    const guard = new CostEnvelopeGuard({ store, clock: () => new Date("2026-11-30T10:00:00.000Z"),
      policy: { perRunCeilingMicros: 50_000_000, dailyCeilingMicros: 900_000_000, perStoryCeilingMicros: 50_000_000, closingCeilingMicros: 50_000_000 },
      reportListFallback: (note) => { notes.push(note); } });
    const seam = guard.providerSeam({ runId: RUN, price, requireReportedUsage: true, phase: "BODY" });
    const gateway = gatewayReplying([raw({ estimated_cost: "0.0013" }), raw({ estimated_cost: "0.0042" }), raw({})]);
    for (let index = 0; index < 3; index += 1) await gateway.call(call(seam));
    expect(written.map((entry) => entry.chargeMicros)).toEqual([1_300, LIST, LIST]);
    expect(notes.map((note) => [note.runId, note.spendSource, note.fallback])).toEqual([[RUN, "RUN", "ABOVE_LIST"], [RUN, "RUN", "MISSING"]]);
  });
});
