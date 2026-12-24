import { describe, expect, it } from "vitest";
import {
  DIG_UPDATE_CALL_ALLOWANCES,
  RecentRunsCostEstimator,
  WEB_CALL_ALLOWANCES,
  estimateDigUpdatesMicros,
  estimateWebPartMicros,
  parseCostEnvelopeBasis,
  settingsClassKey,
  webCallTokens,
  type ProviderTargetPrice,
  type RunSettingsClass,
  type WebRolePrices
} from "@debateai/budget";
import { previewModelRow, previewVendorPrices } from "@debateai/providers";
import { webSitesForAsk } from "../../apps/api/src/engine-ask.js";
import {
  WEB_HAIKU_PROMPT_TOKEN_LINE,
  WEB_READER_BATCH_TOKENS,
  WEB_SEARCH_PAGE_TOKEN_CAP,
  WEB_SEARCH_REQUEST_TOKEN_CAP,
  computeStructuralCeilingBasis,
  webModelCalls,
  webReaderOneCalls,
  webReceipt,
  webSitesOfReceipt,
  webSitesOf
} from "@debateai/register";
import {
  PREVIEW_WEB_BACKUP_GATE,
  PREVIEW_WEB_ROLE_MODELS,
  assertPreviewBudgetAdmits,
  estimatePreviewGateNeeds,
  estimateUnfinishedRunHolds,
  previewWebGateShares,
  previewWebRolePrices,
  previewWebSearchNeed,
  type PreviewBudgetGateSettings
} from "../../apps/api/src/preview-budget-estimate.js";
import { WEB_OWN_EXAMPLES_FIELD_MAX_BYTES } from "../../apps/runner/src/web-packs.js";
import { WEB_READER_ONE_BACKUP_MODELS } from "../../apps/runner/src/web-step.js";
import type { PreviewGateRemaining } from "@debateai/providers";

/**
 * Web search (plan 2026-10-30, task W2-2) — THE WEB PART OF THE START ESTIMATE, AT THE CAPS.
 *
 * Owner points: 4 searches per web path on a Quick look (up to 20 at 5 paths), Thorough twice that and its top 5;
 * reader 1 reads every page whole, readers 2 and 3 the top pages; Haiku $0.10 in / $0.50 out under 100,000 tokens;
 * thinking low on the web steps; the start estimate never under-counts, and a started debate always finishes.
 * So the web part is priced at the most it can do: every search the cap allows, every page those searches can bring
 * back (the request's own token caps), read in as many batches as the worst page sizes need.
 *
 * R22 prices (packages/providers/src/preview-models.ts): Haiku 0.10 / 0.50 (5-minute write 0.125); DeepSeek 0.20 / 0.60;
 * GLM 0.15 / 0.50; Qwen 0.113 / 0.382. The design's typical figures were for TYPICAL whole debates
 * with 2 searches a path; at the owner's caps (4 a path) the web part alone is 90.5 cents at 5 paths, 54.5 at 3.
 */

const price = (input: number, output: number): ProviderTargetPrice => Object.freeze({ inputMicrosPerMillionTokens: input, outputMicrosPerMillionTokens: output });
const HAIKU_ROW = previewModelRow("claude-haiku-5-5")!;
const HAIKU = Object.freeze({ ...price(100_000, 500_000), vendorPrices: previewVendorPrices(HAIKU_ROW)! });
const DEEPSEEK = price(200_000, 600_000);
/** The hosted site's priced targets at R22 (the leaner line-up: GLM, DeepSeek, Qwen, Haiku). */
const SITE_PRICES = new Map<string, ProviderTargetPrice>([
  ["preview:fixture-a", price(150_000, 500_000)],
  ["preview:deepseek-v4-1-flash-1017", DEEPSEEK],
  ["preview:qwen-3-8-flash", price(113_000, 382_000)],
  ["preview:claude-haiku-5-5", price(100_000, 500_000)]
]);
const ROLES: WebRolePrices = Object.freeze({ readerOne: HAIKU, pick: HAIKU, topReaders: DEEPSEEK, planner: DEEPSEEK, pack: DEEPSEEK });

describe("W2-2 · the web part's counts at the owner's caps", () => {
  // Task 91k (owner 9 Nov): each pack's reader-1 calls are its batches and 2 re-sends.
  it("Quick, 5 paths: 20 searches, 7 reader-1 batches and 2 re-sends a path (400,000 tokens of pages), 5 picks, 10 top reads, 1 planner", () => {
    const sites = webSitesOf({ kind: "START", depth: "QUICK", paths: 5 });
    expect(sites).toMatchObject({ packs: 5, searchesPerPack: 4, searches: 20, resultsPerSearch: 10, pageTokensPerPack: 400_000,
      readerOneBatchesPerPack: 7, readerOneCallsPerPack: 9, readerOneCalls: 45, pickCalls: 5, topReaderCalls: 10, plannerCalls: 1, topCount: 3 });
    expect(webModelCalls(sites)).toBe(61);
  });

  it("Thorough doubles the searches (8 a path, 40 at 5 paths) and reads the top 5", () => {
    expect(webSitesOf({ kind: "START", depth: "THOROUGH", paths: 5 })).toMatchObject({ searches: 40, pageTokensPerPack: 800_000,
      readerOneBatchesPerPack: 14, readerOneCallsPerPack: 16, topCount: 5 });
  });

  it("a dig (R22): each chosen path a pack of its own: its planner, up to 4 searches, its reader-1 batches, its pick, its readers 2 and 3", () => {
    expect(webSitesOf({ kind: "DIG", depth: "QUICK", digPicks: 3 })).toMatchObject({ packs: 3, searches: 12, searchesPerPack: 4, resultsPerSearch: 5,
      pageTokensPerPack: 400_000, readerOneCalls: 27, pickCalls: 3, topReaderCalls: 6, plannerCalls: 3 });
    // Under the debate's cap: Quick look 20, Thorough 40; a planner per chosen path whatever the cap keeps.
    expect(webSitesOf({ kind: "DIG", depth: "QUICK", digPicks: 16 })).toMatchObject({ packs: 16, searches: 20, plannerCalls: 16 });
    expect(webSitesOf({ kind: "DIG", depth: "THOROUGH", digPicks: 16 })).toMatchObject({ packs: 16, searches: 40, plannerCalls: 16, topCount: 5 });
    const refused = expect.objectContaining({ code: "WEB_SITES_INVALID" });
    expect(() => webSitesOf({ kind: "DIG", depth: "QUICK", digPicks: 0 })).toThrow(refused);
    expect(() => webSitesOf({ kind: "DIG", depth: "QUICK", digPicks: 17 })).toThrow(refused);
    expect(() => webSitesOf({ kind: "START", depth: "QUICK", paths: 11 })).toThrow(refused);
    expect(() => webSitesOf({ kind: "START", depth: "DEEP" as never, paths: 2 })).toThrow(refused);
  });

  it("reader 1's batch count holds for every arrangement of pages (each at most the page cap), packed in turn", () => {
    let seed = 7;
    const next = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed; };
    for (let trial = 0; trial < 2_000; trial += 1) {
      const total = 400_000;
      const pages: number[] = [];
      let left = total;
      while (left > 0 && pages.length < 40) {
        const size = Math.min(left, 1 + (next() % (trial % 3 === 0 ? WEB_SEARCH_PAGE_TOKEN_CAP : 2_000 + (next() % 19_000))));
        pages.push(size);
        left -= size;
      }
      let batches = 1;
      let filled = 0;
      for (const page of pages) {
        if (filled + page > WEB_READER_BATCH_TOKENS) { batches += 1; filled = 0; }
        filled += page;
      }
      expect(batches, `trial ${String(trial)}`).toBeLessThanOrEqual(webReaderOneCalls(total, WEB_SEARCH_PAGE_TOKEN_CAP, WEB_READER_BATCH_TOKENS));
    }
    // The worst arrangement (pages just over a quarter of a batch) needs all 7.
    const quarter = 20_001;
    let batches = 1; let filled = 0;
    for (let page = 0; page < 19; page += 1) { if (filled + quarter > WEB_READER_BATCH_TOKENS) { batches += 1; filled = 0; } filled += quarter; }
    expect(batches).toBe(7);
  });

  it("every web Haiku call stays under the 100,000-token price line", () => {
    for (const depth of ["QUICK", "THOROUGH"] as const) {
      for (const paths of [1, 3, 5, 10]) {
        const tokens = webCallTokens(webSitesOf({ kind: "START", depth, paths }));
        expect(tokens.readerOne.inputTokens).toBeLessThanOrEqual(WEB_HAIKU_PROMPT_TOKEN_LINE);
        expect(tokens.pick.inputTokens).toBeLessThanOrEqual(WEB_HAIKU_PROMPT_TOKEN_LINE);
      }
    }
    expect(WEB_READER_BATCH_TOKENS + WEB_CALL_ALLOWANCES.instructionTokens).toBe(84_000);
    expect(WEB_SEARCH_REQUEST_TOKEN_CAP).toBe(100_000);
  });
});

describe("W2-2 · the web part's money at R22 prices (never under the caps)", () => {
  it("Quick, 5 paths: 1,071,906 micro-units (about $1.07), part by part", () => {
    const estimate = estimateWebPartMicros(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), ROLES);
    // One reader-1 call: 4,000 instruction tokens at the 5-minute write 0.125 (500) + 80,000 at 0.10 (8,000) + 16,384 out at 0.50.
    // Task 91k: 45 calls (7 batches and 2 re-sends a path).
    expect(estimate.readerOneMicros).toBe(45 * (500 + 8_000 + 8_192));
    // One pick: 40 pages x 200 + 4,000 = 12,000 in (500 + 800) + 4,096 out (2,048).
    expect(estimate.pickMicros).toBe(5 * 3_348);
    // One top read: 3 x 21,000 + 4,000 = 67,000 in at 0.20 (13,400) + 16,384 out at 0.60 (9,831, rounded up).
    expect(estimate.topReaderMicros).toBe(10 * 23_231);
    // The planner: 5 x 6,000 + 4,000 = 34,000 in (6,800) + 8,192 out (4,916).
    expect(estimate.plannerMicros).toBe(11_716);
    expect(estimate.packMicros).toBe(5 * 8_000);
    expect(estimate.searchMicros).toBe(20 * 1_000);
    expect(estimate.totalMicros).toBe(1_071_906);
    expect(estimate.modelCalls).toBe(61);
  });

  it("Quick, 3 paths: 645,430 micro-units (about 64.5 cents); Thorough, 5 paths: 1,764,126 (about $1.76)", () => {
    expect(estimateWebPartMicros(webSitesOf({ kind: "START", depth: "QUICK", paths: 3 }), ROLES).totalMicros).toBe(645_430);
    expect(estimateWebPartMicros(webSitesOf({ kind: "START", depth: "THOROUGH", paths: 5 }), ROLES).totalMicros).toBe(1_764_126);
  });

  it("is never under a web part that fills every cap with the worst page sizes", () => {
    for (const paths of [1, 2, 3, 4, 5]) {
      const sites = webSitesOf({ kind: "START", depth: "QUICK", paths });
      // Worst case by hand: each reader-1 call at its full batch, each top read at its full pages, each output at max_tokens.
      const ceil = (tokens: number, perMillion: number) => Math.ceil(tokens * perMillion / 1_000_000);
      const readerCall = ceil(4_000, 125_000) + ceil(80_000, 100_000) + ceil(16_384, 500_000);
      const worst = sites.searches * 1_000 + sites.readerOneCalls * readerCall
        + sites.pickCalls * (ceil(4_000, 125_000) + ceil(40 * 200, 100_000) + ceil(4_096, 500_000))
        + sites.topReaderCalls * (ceil(3 * 21_000 + 4_000, 200_000) + ceil(16_384, 600_000))
        + (ceil(paths * 6_000 + 4_000, 200_000) + ceil(8_192, 600_000)) + paths * ceil(40_000, 200_000);
      expect(estimateWebPartMicros(sites, ROLES).totalMicros).toBeGreaterThanOrEqual(worst);
    }
  });

  it("prices each role at the dearest of its candidates (the hosted site's priced targets)", () => {
    const roles = previewWebRolePrices(SITE_PRICES)!;
    expect(roles.readerOne).toEqual({ ...price(100_000, 500_000), vendorPrices: previewVendorPrices(HAIKU_ROW) });
    expect(roles.topReaders).toEqual(DEEPSEEK);
    expect(roles.planner).toEqual(DEEPSEEK);
    expect(roles.pack).toEqual(DEEPSEEK);
    expect(estimateWebPartMicros(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), roles).totalMicros).toBe(1_071_906);
    // No Haiku priced: reader 1 cannot run, nothing to price the web part with.
    expect(previewWebRolePrices(new Map([...SITE_PRICES].filter(([ref]) => ref !== "preview:claude-haiku-5-5")))).toBeNull();
  });
});

const TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 2,
    finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
    synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });

describe("W2-2 · the receipt carries the web part (envelope_basis.web)", () => {
  const WEB = webSitesOf({ kind: "START", depth: "QUICK", paths: 3 });

  it("rides last, adds its model calls to the ceiling at a panel member's attempts, and changes no other byte", () => {
    const today = computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 2 });
    const web = computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 2, web: WEB });
    expect(Object.keys(web)).toEqual([...Object.keys(today), "web"]);
    const { web: member, max_model_attempts: webCeiling, ...rest } = web as Record<string, unknown>;
    const { max_model_attempts: todayCeiling, ...todayRest } = today as Record<string, unknown>;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(todayRest));
    // 3 paths: 27 reader-1 (Task 91k: 9 a path) + 3 picks + 6 top reads + 1 planner = 37 calls x 3 attempts = 111.
    expect(webCeiling).toBe((todayCeiling as number) + 111);
    expect(member).toEqual(webReceipt(WEB, 3));
    expect(member).toMatchObject({ version: 3, kind: "START", depth: "QUICK", packs: 3, searches: 12, reader_one_resend_per_pack: 2,
      sites: { planner: 1, reader_one: 27, pick: 3, top_readers: 6, added_model_attempts: 111 } });
  });

  it("parses back to the same counts, and a receipt whose counts disagree with the rule is refused", () => {
    const basis = computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 2, web: WEB }) as Record<string, unknown>;
    expect(parseCostEnvelopeBasis(basis).web).toEqual(WEB);
    expect(Object.hasOwn(parseCostEnvelopeBasis(computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 2 })), "web")).toBe(false);
    const member = basis.web as Record<string, unknown>;
    for (const tampered of [{ ...member, searches: 4 }, { ...member, sites: { ...(member.sites as object), reader_one: 20 } },
      { ...member, page_token_cap: 10_000 }, { ...member, extra: 1 }]) {
      expect(() => parseCostEnvelopeBasis({ ...basis, web: tampered })).toThrow(expect.objectContaining({ code: "RUN_COST_ENVELOPE_UNRESOLVED" }));
    }
  });
});

describe("R22 decision 9 · a dig's web part fits up to 4 searches per chosen path", () => {
  const digSites = (digPicks: number) => webSitesOf({ kind: "DIG", depth: "QUICK", digPicks });
  it("the part counts every search, every chosen path's planner and the suggestions, and grows with the picks", () => {
    const one = estimateWebPartMicros(digSites(1), ROLES);
    const three = estimateWebPartMicros(digSites(3), ROLES);
    expect(one.searches).toBe(4);
    expect(one.searchMicros).toBe(4 * 1_000);
    expect(three.searchMicros).toBe(12 * 1_000);
    expect(three.plannerMicros).toBe(3 * one.plannerMicros);
    // Each chosen path's own readers: 3 times the first reader, the pick and readers 2 and 3.
    expect(three.readerOneMicros).toBe(3 * one.readerOneMicros);
    expect(three.pickMicros).toBe(3 * one.pickMicros);
    expect(three.topReaderMicros).toBe(3 * one.topReaderMicros);
    // The arguing's reading is bounded at three packs' worth, whatever the picks (web-packs.ts).
    expect(estimateWebPartMicros(digSites(6), ROLES).packMicros).toBe(three.packMicros);
    expect(one.suggestMicros).toBeGreaterThan(0);
    expect(three.totalMicros).toBeGreaterThan(one.totalMicros);
    // A first debate's part is untouched: no suggestion part, the same total as pinned above.
    expect(estimateWebPartMicros(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), ROLES).suggestMicros).toBe(0);
  });
  it("a dig's receipt carries its planners and reads back to the same counts", () => {
    const sites = digSites(3);
    expect(webSitesOfReceipt(webReceipt(sites, 2))).toEqual(sites);
    expect(webReceipt(sites, 2).sites.planner).toBe(3);
  });
  it("every Haiku call of the part stays under the price line, at the most searches a dig may send", () => {
    const tokens = webCallTokens(webSitesOf({ kind: "DIG", depth: "THOROUGH", digPicks: 16 }));
    for (const call of [tokens.readerOne, tokens.pick, tokens.planner]) expect(call.inputTokens).toBeLessThan(WEB_HAIKU_PROMPT_TOKEN_LINE);
  });
});

describe("the owner's ruling, 31 Oct: what follows a dig in its share", () => {
  const a = DIG_UPDATE_CALL_ALLOWANCES;
  it("counts its rewrite, a rewrite per level above and the answer's update, at every round the plan allows, on Free too", () => {
    const paid = (level: number) => estimateDigUpdatesMicros({ level, free: false }, ROLES);
    const free = (level: number) => estimateDigUpdatesMicros({ level, free: true }, ROLES);
    // A level costs the same each time: the climb grows evenly with the dig's level, and level 1 has none but still its rewrite and answer update.
    expect(paid(3) - paid(2)).toBe(paid(2) - paid(1));
    expect(free(3) - free(2)).toBe(free(2) - free(1));
    expect(free(1)).toBeGreaterThan(0);
    // Free: one round and no suggestions, so less than paid but never nothing.
    expect(free(1)).toBeLessThan(paid(1));
    expect(free(2) - free(1)).toBeLessThan(paid(2) - paid(1));
    // Never under one writer's and checker's call per rewrite and for the answer, at the allowances.
    const prices = (input: number, output: number) => (input * ROLES.readerOne.inputMicrosPerMillionTokens + output * ROLES.readerOne.outputMicrosPerMillionTokens) / 1_000_000;
    expect(free(1)).toBeGreaterThanOrEqual(prices(a.rewriteInputTokens, a.rewriteWriterOutputTokens) + prices(a.answerInputTokens, a.answerWriterOutputTokens));
    expect(() => estimateDigUpdatesMicros({ level: 0, free: false }, ROLES)).toThrow("DIG_UPDATES_LEVEL_INVALID");
  });

  it("the hosted estimator prices it from its web prices; none without them", () => {
    const estimator = (webPrices: WebRolePrices | null) => new RecentRunsCostEstimator({
      source: { readRecentRunUsage: async () => [] }, prices: new Map(), maximumMicros: 4_400_000, webPrices });
    expect(estimator(ROLES).digUpdatesPartMicros({ level: 2, free: true })).toBe(estimateDigUpdatesMicros({ level: 2, free: true }, ROLES));
    expect(estimator(null).digUpdatesPartMicros({ level: 2, free: true })).toBeNull();
  });
});

describe("R22 · the web part reaches the receipt, so the run's attempt ceiling counts the web calls", () => {
  const BASE = { searchGate: true, shape: { plan: "plus", answers: 4 }, shapeV2: null, depth: 1, parent: undefined };
  it("a paid debate that can search carries it: Thorough from depth 2; a dig counts its picks in its own mode", () => {
    expect(webSitesForAsk(BASE)).toMatchObject({ kind: "START", depth: "QUICK", packs: 4 });
    expect(webSitesForAsk({ ...BASE, depth: 2 })).toMatchObject({ kind: "START", depth: "THOROUGH", topCount: 5 });
    const pick = { kind: "OWN_VIEW", suggestion_id: null, place: "w", text: "x" } as const;
    expect(webSitesForAsk({ ...BASE, parent: { mode: "thorough", picks: [pick, pick, pick] } })).toMatchObject({ kind: "DIG", depth: "THOROUGH", packs: 3, plannerCalls: 3 });
    // A dig with no picks has no pick set on the runner: it plans as a first debate.
    expect(webSitesForAsk({ ...BASE, parent: { mode: "quick" } })).toMatchObject({ kind: "START" });
  });
  it("none on Free, without the search gate or without a map: their receipts keep today's bytes", () => {
    for (const other of [{ shape: { plan: "free", answers: 2 } }, { searchGate: false }, { shape: null }]) {
      expect(webSitesForAsk({ ...BASE, ...other })).toBeNull();
    }
  });
  it("the ceiling grows by the web calls, by exactly what the debate's own web step can make", () => {
    const today = computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 2 }) as { max_model_attempts: number };
    const sites = webSitesOf({ kind: "DIG", depth: "QUICK", digPicks: 3 });
    const withWeb = computeStructuralCeilingBasis({ ...TERMS, panelSize: 3, depth: 2, web: sites }) as unknown as { max_model_attempts: number; web: { sites: { added_model_attempts: number } } };
    expect(withWeb.max_model_attempts).toBe(today.max_model_attempts + withWeb.web.sites.added_model_attempts);
    expect(webModelCalls(sites)).toBe(3 + 27 + 3 + 6);
  });
});

describe("W2-2 · the hosted room's estimate of a web debate", () => {
  const BASE: RunSettingsClass = Object.freeze({ planTier: "premium", compositionBudgetTier: "high", makerCount: 4, depth: 1 });
  const WEB_CLASS: RunSettingsClass = Object.freeze({ ...BASE, web: { kind: "START" as const, depth: "QUICK" as const, paths: 5 } });
  const START = Object.freeze({ minSamples: 5, startMicrosByDepth: new Map([[1, 300_000]]) });
  const estimator = (webPrices: WebRolePrices | null, maximumMicros = 4_400_000) => new RecentRunsCostEstimator({
    source: { readRecentRunUsage: async () => [] }, prices: SITE_PRICES, maximumMicros, start: START, webPrices
  });

  it("a web class is its own class (a class without web keeps its key)", () => {
    expect(settingsClassKey(BASE)).toBe("premium|high|4|1");
    expect(settingsClassKey(WEB_CLASS)).toBe("premium|high|4|1|web:START:QUICK:5:20");
  });

  it("short of samples: the depth's start figure plus the web part at the caps, capped at the maximum", async () => {
    expect(await estimator(ROLES).estimateMicros(BASE)).toBe(300_000);
    expect(await estimator(ROLES).estimateMicros(WEB_CLASS)).toBe(300_000 + 1_071_906);
    expect(await estimator(ROLES, 1_000_000).estimateMicros(WEB_CLASS)).toBe(1_000_000);
    // No web prices: the careful side, the maximum (a made-up one here).
    expect(await estimator(null).estimateMicros(WEB_CLASS)).toBe(4_400_000);
  });

  it("Free asks carry no web part: their class and estimate are today's", async () => {
    const free: RunSettingsClass = Object.freeze({ planTier: "free", compositionBudgetTier: "low", makerCount: 4, depth: 1 });
    expect(settingsClassKey(free)).toBe("free|low|4|1");
    expect(await estimator(ROLES).estimateMicros(free)).toBe(300_000);
  });
});

describe("W2-2 · the preview's gate check counts the web calls on their own gates", () => {
  const GLM = "zai-org/GLM-5.3-Flash";
  const DS = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
  const PANEL = Object.freeze([{ provider_ref: "preview:fixture-a", model_id: GLM }, { provider_ref: "preview:deepseek-v4-1-flash-1017", model_id: DS }]);
  const OUTPUT = Object.freeze({ debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 });
  const SETTINGS = { roleModels: Object.freeze({ answerWriter: GLM, answerChecker: GLM, storyteller: GLM, storyChecker: GLM }),
    roleProviderRefs: ["preview:fixture-a", "preview:fixture-b"], storyRounds: 2, callOutputTokens: OUTPUT, maxCooldownHoldsPerRun: 2 };
  const BASIS = Object.freeze({ kind: "COMPUTED_STRUCTURAL_CEILING", panel_size: 2, depth: 1, max_model_attempts: 120, hold_cap: 2,
    call_sites: { author: 8, panel: 8, reviewer: 8, serve: 6 }, serve_leg: { synthesis_loop_sites: 6, selected: "SYNTHESIS_LOOP" } });
  const SITES = webSitesOf({ kind: "START", depth: "QUICK", paths: 5 });
  const WITH_WEB = Object.freeze({ ...BASIS, web: webReceipt(SITES, 3) });

  it("Haiku's reading on the Anthropic gate, the top reads, planner and pack on DeepInfra, each with the 15% margin", () => {
    const shares = previewWebGateShares(SITES, [previewModelRow(GLM)!, previewModelRow(DS)!]);
    // 45 reader-1 calls (Task 91k) x 16,692,000 nano + 5 picks x 3,348,000 + the planner as Haiku 7,596,000, then x 1.15 rounded up.
    expect(shares.get("anthropic")).toEqual({ calls: 59, nanoUsd: 891_797_400n });
    // 10 top reads at DeepSeek x 23,230,400 + the planner as DeepSeek 11,715,200 + 5 packs x 40,000 x 200, and reader 1's backup:
    // the 45 reader-1 calls again at DeepSeek (the dearer backup) x 26,630,400 + the 5 picks again x 4,857,600; all x 1.15.
    expect(shares.get("deepinfra")).toEqual({ calls: 71, nanoUsd: 1_732_676_480n });
    expect(previewWebSearchNeed(SITES)).toEqual({ searches: 20, nanoUsd: 20_000_000n });
  });

  it("adds exactly those shares to a new debate's needs, and nothing to a debate without web", () => {
    const plain = estimatePreviewGateNeeds({ basis: BASIS, panel: PANEL, ...SETTINGS });
    const web = estimatePreviewGateNeeds({ basis: WITH_WEB, panel: PANEL, ...SETTINGS });
    const deepinfra = (needs: typeof plain) => needs.find((need) => need.gate === "deepinfra")!;
    expect(plain.map((need) => need.gate)).toEqual(["deepinfra"]);
    expect(deepinfra(web).callsNanoUsd - deepinfra(plain).callsNanoUsd).toBe(1_732_676_480n);
    expect(deepinfra(web).callsWithMargin - deepinfra(plain).callsWithMargin).toBe(71);
    expect(deepinfra(web).modelIds).toEqual(deepinfra(plain).modelIds);
    // The Anthropic gate gets its own need, requiring no model, marked web-only: its calls' backups are on the DeepInfra gate.
    expect(web.find((need) => need.gate === "anthropic")).toEqual({ gate: "anthropic", modelIds: [], expectedCalls: 59,
      callsWithMargin: 59, callsNanoUsd: 891_797_400n, webOnly: true });
    expect(deepinfra(web)).not.toHaveProperty("webOnly");
  });

  it("holds an unfinished debate's web part while it debates, and nothing once it only writes its story", () => {
    const debating = estimateUnfinishedRunHolds({ registerVersion: 5, basis: WITH_WEB, panel: PANEL }, SETTINGS);
    const story = estimateUnfinishedRunHolds({ registerVersion: 5, basis: WITH_WEB, panel: PANEL, phase: "STORY" }, SETTINGS);
    const storyPlain = estimateUnfinishedRunHolds({ registerVersion: 5, basis: BASIS, panel: PANEL, phase: "STORY" }, SETTINGS);
    expect(debating.some((need) => need.gate === "anthropic")).toBe(true);
    expect(story).toEqual(storyPlain);
  });

  /**
   * Reader 1's backup: a debate whose panel does not use the Anthropic gate asks it only for web calls whose backups the DeepInfra
   * gate carries, so that gate halted, closed, unreachable or missing never refuses its Start. Its money or calls running short
   * still refuse (a money stop is never a reason for a backup), and the DeepInfra gate keeps refusing as before.
   */
  describe("admission when the Anthropic gate cannot serve a web debate's reading", () => {
    const remaining = (change: Partial<PreviewGateRemaining> = {}): PreviewGateRemaining => Object.freeze({
      state: "active", windowOpen: true, remainingNanoUsd: 900_000_000_000n, remainingCalls: 99_000, maxConcurrentCalls: 2,
      largestReservationNanoUsd: 110_000_000n, enabledModels: [GLM, DS], ...change });
    const gate = (ports: PreviewBudgetGateSettings["remaining"]): PreviewBudgetGateSettings => Object.freeze({ ...SETTINGS,
      askProbeModelIds: [], remaining: ports, readUnfinishedRuns: async () => [], termsForVersion: async () => SETTINGS });
    const deepinfra = async () => remaining();
    const ask = { basis: WITH_WEB, panel: PANEL };
    const silenced = <T>(run: () => Promise<T>) => async () => {
      const warn = console.warn;
      console.warn = () => undefined;
      try { return await run(); } finally { console.warn = warn; }
    };

    it("halted, closed, unreachable or missing: the debate starts, its reading goes to the backup", silenced(async () => {
      for (const anthropic of [async () => remaining({ state: "halted" }), async () => remaining({ windowOpen: false }),
        async () => { throw new Error("socket closed"); }]) {
        await expect(assertPreviewBudgetAdmits(gate({ deepinfra, anthropic }), ask)).resolves.toBeUndefined();
      }
      await expect(assertPreviewBudgetAdmits(gate({ deepinfra }), ask)).resolves.toBeUndefined();
    }));

    it("short of money or calls: still refused for the day", async () => {
      await expect(assertPreviewBudgetAdmits(gate({ deepinfra, anthropic: async () => remaining({ remainingNanoUsd: 1n }) }), ask))
        .rejects.toMatchObject({ code: "DAILY_COST_ENVELOPE_REACHED" });
      await expect(assertPreviewBudgetAdmits(gate({ deepinfra, anthropic: async () => remaining({ remainingCalls: 1 }) }), ask))
        .rejects.toMatchObject({ code: "DAILY_COST_ENVELOPE_REACHED" });
    });

    it("halted or closed BECAUSE its day's money or calls are used up (the figures say so): refused exactly as before, never passed over", async () => {
      // The gate's /remaining names no halt reason: a gate halted for overrunning its day's money reports none left.
      for (const anthropic of [async () => remaining({ state: "halted", remainingNanoUsd: 0n }),
        async () => remaining({ state: "halted", remainingCalls: 0 }), async () => remaining({ windowOpen: false, remainingNanoUsd: 0n })]) {
        await expect(assertPreviewBudgetAdmits(gate({ deepinfra, anthropic }), ask)).rejects.toMatchObject({ code: "ASK_MODEL_CANDIDATE_UNAVAILABLE" });
      }
    });

    it("a debate with a member on that gate still needs it: halted, it refuses as before", async () => {
      const withHaiku = [...PANEL, { provider_ref: "preview:claude-haiku-5-5", model_id: "claude-haiku-5-5" }];
      const basis = Object.freeze({ ...WITH_WEB, panel_size: 3 });
      const needs = estimatePreviewGateNeeds({ basis, panel: withHaiku, ...SETTINGS });
      expect(needs.find((need) => need.gate === "anthropic")).not.toHaveProperty("webOnly");
      await expect(assertPreviewBudgetAdmits(gate({ deepinfra: async () => remaining({ enabledModels: [GLM, DS] }),
        anthropic: async () => remaining({ state: "halted", enabledModels: ["claude-haiku-5-5"] }) }), { basis, panel: withHaiku }))
        .rejects.toMatchObject({ code: "ASK_MODEL_CANDIDATE_UNAVAILABLE" });
    });

    it("the DeepInfra gate halted still refuses: it carries the panel and the backups", async () => {
      await expect(assertPreviewBudgetAdmits(gate({ deepinfra: async () => remaining({ state: "halted" }), anthropic: async () => remaining() }), ask))
        .rejects.toMatchObject({ code: "ASK_MODEL_CANDIDATE_UNAVAILABLE" });
    });

    it("the reader-1 backups the runner asks are the ones the estimate counts", () => {
      expect(PREVIEW_WEB_ROLE_MODELS.readerOneBackups).toEqual([...WEB_READER_ONE_BACKUP_MODELS]);
      expect(PREVIEW_WEB_ROLE_MODELS.readerOneBackups.every((model) => previewModelRow(model)?.provider === "deepinfra")).toBe(true);
      expect(PREVIEW_WEB_BACKUP_GATE).toBe("deepinfra");
    });
  });
});

/**
 * Task 91k (owner 9 Nov, "Reserve 9 calls per path"): every web pack reserves two more reader-1 calls (Quick 7 -> 9, Thorough
 * 14 -> 16). The estimate prices exactly those calls and nothing else moves; a debate already started is held at its own receipt's.
 */
describe("Task 91k · two more reader-1 calls per pack in the estimate", () => {
  const before = (input: Parameters<typeof webSitesOf>[0]) => webSitesOf({ ...input, readerOneResendCallsPerPack: 0 });
  const READER_CALL = 500 + 8_000 + 8_192;

  it("prices exactly 2 more reader-1 calls a pack; every other part of the web estimate is the same", () => {
    for (const input of [{ kind: "START", depth: "QUICK", paths: 5 }, { kind: "START", depth: "THOROUGH", paths: 5 },
      { kind: "DIG", depth: "QUICK", digPicks: 3 }, { kind: "PATHS", depth: "QUICK", paths: 5, origin: "START" }] as const) {
      const now = estimateWebPartMicros(webSitesOf(input), ROLES);
      const then = estimateWebPartMicros(before(input), ROLES);
      const packs = webSitesOf(input).packs;
      const { readerOneMicros, totalMicros, modelCalls, ...rest } = now;
      const { readerOneMicros: thenReader, totalMicros: thenTotal, modelCalls: thenCalls, ...thenRest } = then;
      expect(rest, JSON.stringify(input)).toEqual(thenRest);
      expect(readerOneMicros - thenReader).toBe(2 * packs * READER_CALL);
      expect(totalMicros - thenTotal).toBe(2 * packs * READER_CALL);
      expect(modelCalls - thenCalls).toBe(2 * packs);
      expect(webCallTokens(webSitesOf(input)).readerOne).toEqual({ ...webCallTokens(before(input)).readerOne, calls: webCallTokens(before(input)).readerOne.calls + 2 * packs });
    }
    // Quick, 5 paths: 904,986 -> 1,071,906 micro-units (10 more Haiku calls, 166,920).
    expect(estimateWebPartMicros(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), ROLES).totalMicros).toBe(1_071_906);
  });

  it("the preview's Anthropic share for 5 Quick paths rises by exactly those 10 calls with the 15% margin; DeepInfra's by their backups", () => {
    const GLM = "zai-org/GLM-5.3-Flash";
    const DS = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
    const rows = [previewModelRow(GLM)!, previewModelRow(DS)!];
    const now = previewWebGateShares(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), rows);
    const then = previewWebGateShares(before({ kind: "START", depth: "QUICK", paths: 5 }), rows);
    expect(then.get("anthropic")).toEqual({ calls: 48, nanoUsd: 699_839_400n });
    // 45 reader-1 calls x 16,692,000 nano + 5 picks x 3,348,000 + the planner as Haiku 7,596,000 = 775,476,000, x 1.15; 51 calls x 1.15 up.
    expect(now.get("anthropic")).toEqual({ calls: 59, nanoUsd: 891_797_400n });
    expect(now.get("anthropic")!.nanoUsd - then.get("anthropic")!.nanoUsd).toBe(10n * 16_692_000n * 115n / 100n);
    // Reader 1's backup may read those 10 calls too: the DeepInfra gate holds them again at the dearer backup, DeepSeek.
    expect(now.get("deepinfra")!.nanoUsd - then.get("deepinfra")!.nanoUsd).toBe(10n * 26_630_400n * 115n / 100n);
    expect([...now.keys()]).toEqual([...then.keys()]);
  });

  it("a debate already started is held at its own receipt's reserve, one started now at the new one", () => {
    const PANEL = Object.freeze([{ provider_ref: "preview:fixture-a", model_id: "zai-org/GLM-5.3-Flash" },
      { provider_ref: "preview:deepseek-v4-1-flash-1017", model_id: "deepseek-ai/DeepSeek-V4.1-Flash-1017" }]);
    const SETTINGS = { roleModels: Object.freeze({ answerWriter: "zai-org/GLM-5.3-Flash", answerChecker: "zai-org/GLM-5.3-Flash",
      storyteller: "zai-org/GLM-5.3-Flash", storyChecker: "zai-org/GLM-5.3-Flash" }), roleProviderRefs: ["preview:fixture-a", "preview:fixture-b"],
    storyRounds: 2, callOutputTokens: Object.freeze({ debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 }), maxCooldownHoldsPerRun: 2 };
    const BASIS = Object.freeze({ kind: "COMPUTED_STRUCTURAL_CEILING", panel_size: 2, depth: 1, max_model_attempts: 120, hold_cap: 2,
      call_sites: { author: 8, panel: 8, reviewer: 8, serve: 6 }, serve_leg: { synthesis_loop_sites: 6, selected: "SYNTHESIS_LOOP" } });
    // The version-1 member of a debate started before the rise (made-up, as the R22 release minted it).
    const OLD = Object.freeze({ version: 1, kind: "START", depth: "QUICK", packs: 5, searches_per_pack: 4, searches: 20, results_per_search: 10,
      page_token_cap: 21_000, search_token_cap: 100_000, reader_batch_tokens: 80_000, top_count: 3,
      sites: { planner: 1, reader_one: 35, pick: 5, top_readers: 10, added_model_attempts: 153 } });
    const anthropicHold = (web: unknown) => estimateUnfinishedRunHolds({ registerVersion: 5, basis: { ...BASIS, web }, panel: PANEL }, SETTINGS)
      .find((need) => need.gate === "anthropic");
    expect(anthropicHold(OLD)).toMatchObject({ callsWithMargin: 48, callsNanoUsd: 699_839_400n });
    expect(anthropicHold(webReceipt(webSitesOf({ kind: "START", depth: "QUICK", paths: 5 }), 3))).toMatchObject({ callsWithMargin: 59, callsNanoUsd: 891_797_400n });
  });
});

/**
 * The end game, stage 2, Task 28b: on a paid path debate that writes a thing, each path's arguing also reads that path's own examples, whole.
 * Fix round 2: a line of its own, the debate's real number of arguing calls times the longest box one call may be sent (20,800 bytes, 6,934
 * tokens at 3 bytes a token). The run makes no call more for it: the box is read inside calls the debate already counts.
 */
describe("the end game, stage 2, Task 28b: the price covers a path's own examples", () => {
  const input = (paths: number, depth: "QUICK" | "THOROUGH" = "THOROUGH", over: Readonly<{ ownExamples?: true }> = {}) => ({ kind: "PATHS", depth, paths, origin: "START", ...over }) as const;
  const own = (paths: number, depth: "QUICK" | "THOROUGH" = "THOROUGH") => webSitesOf(input(paths, depth, { ownExamples: true }));

  it("a line of its own: the debate's arguing calls, each with the longest box it may be sent; every other line is today's", () => {
    expect(webCallTokens(own(3), 51)).toEqual({ ...webCallTokens(webSitesOf(input(3))), ownExamples: { calls: 51, inputTokens: 6_934, outputTokens: 0 } });
    expect(webCallTokens(own(5, "QUICK"), 25)).toEqual({ ...webCallTokens(webSitesOf(input(5, "QUICK"))), ownExamples: { calls: 25, inputTokens: 6_934, outputTokens: 0 } });
    // The runner's own bound, at 3 bytes a token.
    expect(WEB_CALL_ALLOWANCES.ownExampleTokensPerCall).toBe(Math.ceil(WEB_OWN_EXAMPLES_FIELD_MAX_BYTES / 3));
  });

  it("no price without the number of calls, and a web part that reads none ignores it", () => {
    for (const calls of [undefined, 0, -1, 1.5, Number.NaN]) expect(() => webCallTokens(own(3), calls)).toThrow("WEB_ESTIMATE_ARGUING_CALLS_INVALID");
    expect(webCallTokens(webSitesOf(input(3)), 51)).toEqual(webCallTokens(webSitesOf(input(3))));
  });

  it("what it adds, by the calls of a Quick look (5 a path) and a Thorough one (9 a path and 24 of scrutiny)", () => {
    // At this file's prices, in micro-units: 6,934 tokens at DeepSeek's 0.20 a million are 1,387 a call.
    for (const [paths, quickMore, thoroughMore, quickToday, thoroughToday] of [[3, 20_805, 70_737, 712_062, 1_127_394], [5, 34_675, 95_703, 1_278_770, 1_970_990],
      [7, 48_545, 120_669, 1_919_078, 2_888_186]] as const) {
      for (const [depth, calls, more, total] of [["QUICK", 5 * paths, quickMore, quickToday], ["THOROUGH", 9 * paths + 24, thoroughMore, thoroughToday]] as const) {
        const today = estimateWebPartMicros(webSitesOf(input(paths, depth)), ROLES);
        expect(estimateWebPartMicros(own(paths, depth), ROLES, undefined, calls), `${depth} ${String(paths)}`)
          .toEqual({ ...today, packMicros: today.packMicros + more, totalMicros: today.totalMicros + more });
        expect(today.totalMicros, `${depth} ${String(paths)}`).toBe(total);
      }
    }
  });

  it("webSitesForAsk hands the mark on for a paid path debate that searches; Free, no search gate and today's other asks are as they were", () => {
    const ask = { searchGate: true, shape: null, shapeV2: { plan: "plus", paths: 5 }, depth: 2, parent: undefined } as const;
    expect(webSitesForAsk({ ...ask, ownExamples: true })).toEqual(webSitesOf(input(5, "THOROUGH", { ownExamples: true })));
    expect(webSitesForAsk(ask)).toEqual(webSitesOf(input(5)));
    expect(webSitesForAsk({ ...ask, parent: { mode: "quick" }, ownExamples: true })).toMatchObject({ origin: "DIG", depth: "QUICK", ownExamples: true });
    expect(webSitesForAsk({ ...ask, shapeV2: { plan: "free", paths: 3 }, ownExamples: true })).toBeNull();
    expect(webSitesForAsk({ ...ask, searchGate: false, ownExamples: true })).toBeNull();
    const older = { ...ask, shapeV2: null, shape: { plan: "plus", answers: 3 } } as const;
    expect(webSitesForAsk({ ...older, ownExamples: true })).toEqual(webSitesForAsk(older));
  });
});
