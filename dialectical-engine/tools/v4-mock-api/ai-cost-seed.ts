/**
 * The Owner's "AI cost" tab on the Team page (/admin/team?tab=cost): the recent debates for 7, 30 or 90 days, and one debate
 * taken apart. Practice data: every amount is a made-up small number, and the vendors and models are made-up names.
 *
 * One debate answers: the mock's first seeded debate (11111111-…), asked by its own id, by its dig's id or by the public
 * page's id (f1000000-…, the seeded public page, so its link opens). Every other id answers 404 NOT_FOUND, as the API does.
 */
const DEBATE = "11111111-1111-4111-8111-111111111111";
const STORY = "a7000000-0000-4000-8000-000000000001";
const DIG = "a7000000-0000-4000-8000-000000000002";
const PUBLIC = "f1000000-0000-4000-8000-000000000001";
const DAY = 86_400_000;

/** One sum of charges, with a list price known for `listed` of them that is a quarter above what they were charged. */
function sums(charge_micros: number, charges: number, listed = charges, cached = 0) {
  const listedShare = charges === 0 ? 0 : listed / charges;
  const listedCharged = Math.round(charge_micros * listedShare);
  return {
    charge_micros, charges, input_tokens: 1_800 * charges, output_tokens: 350 * charges, cached_input_tokens: cached, cached_reported_charges: cached === 0 ? 0 : Math.ceil(charges / 2),
    list_micros: Math.round(listedCharged * 1.25), listed_charge_micros: listedCharged, listed_charges: listed, fallback_charges: listed > 1 ? 1 : 0
  };
}
const day = (offset: number) => new Date(Date.now() - offset * DAY).toISOString().slice(0, 10);
const at = (offset: number) => new Date(Date.now() - offset * DAY).toISOString();
const month = (back: number) => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1)).toISOString().slice(0, 7);
};

/**
 * What the debates of the last 30 days were expected to take before Start and what their own work took (0243's comparison): a measured
 * debate a little over its typical figure, a first estimate that went past its high one, a dig still running, and one that stopped.
 */
export function aiCostExpected() {
  const row = (run_id: string, offset: number, dig: boolean, basis: "MEASURED" | "FIRST", typical: number, took: number,
    state: "RUNNING" | "STOPPED" | "FINISHED") => ({
    run_id, recorded_at: at(offset), dig, basis, measured_runs: basis === "MEASURED" ? 7 : 0, typical_micros: typical,
    low_micros: Math.round(typical * (basis === "MEASURED" ? 0.8 : 0.75)), high_micros: Math.round(typical * (basis === "MEASURED" ? 1.25 : 1.8)),
    took_micros: took, state
  });
  return {
    from: day(29), to: day(0), debates: 4,
    rows: [
      row(DIG, 0.5, true, "FIRST", 11_000, 4_400, "RUNNING"),
      row(DEBATE, 1, false, "MEASURED", 44_000, 48_400, "FINISHED"),
      row("a7000000-0000-4000-8000-000000000003", 3, false, "FIRST", 22_000, 41_800, "FINISHED"),
      row("a7000000-0000-4000-8000-000000000004", 6, false, "MEASURED", 33_000, 9_900, "STOPPED")
    ],
    summary: { finished: 2, median_took_over_typical: 1.5, above_high: 1, first: 1 }
  };
}

/** The span of the last `days` days. The longer spans hold more debates and more money. */
export function aiCostPage(days: number) {
  const scale = days >= 90 ? 9 : days >= 30 ? 3 : 1;
  const line = (n: number, charge_micros: number, plan_tier: string | null, digs: number, ago: number) => {
    const charges = 6 + digs * 5;
    const listed = sums(charge_micros, charges);
    return {
      root_run_id: n === 1 ? DEBATE : `a8000000-0000-4000-8000-${String(n).padStart(12, "0")}`, started_at: at(Math.min(ago, days - 1)), plan_tier,
      publication_ref: n === 1 ? PUBLIC : null, digs, charge_micros, charges,
      list_micros: listed.list_micros, listed_charge_micros: listed.listed_charge_micros, listed_charges: listed.listed_charges
    };
  };
  const dearest = [line(1, 61_480, "premium", 2, 1), line(2, 38_250, "free", 1, 2), line(3, 21_900, "premium", 0, 3), line(4, 8_420, "classroom", 0, 4), line(5, 2_315, null, 0, 5)]
    .slice(0, scale === 1 ? 4 : 5);
  return {
    days, from: day(days - 1), to: day(0),
    total: { charge_micros: 142_365 * scale, charges: 96 * scale },
    debates: { count: dearest.length * scale, median_micros: 21_900, ninetieth_micros: 58_000, dearest },
    outside: [
      { source: "START_LISTS", name: "Debate: start paths", words: "The small AIs before Start", charge_micros: 4_210 * scale, charges: 12 * scale },
      { source: "PUBLICATION_CHECK", name: null, words: null, charge_micros: 640 * scale, charges: 3 * scale }
    ],
    vendors: [month(0), month(1), month(2)].flatMap((value, back) => [
      { month: value, vendor: "vendor-alpha", charge_micros: 98_000 - back * 20_000, charges: 70 - back * 10 },
      { month: value, vendor: "vendor-beta", charge_micros: 41_500 - back * 9_000, charges: 30 - back * 5 }
    ])
  };
}

/** One debate taken apart; null for an id the mock does not know. */
export function aiCostDebate(ref: string) {
  if (ref !== DEBATE && ref !== DIG && ref !== PUBLIC) return null;
  const total = { ...sums(61_480, 16, 13, 9_600), fallback_charges: 1 };
  return {
    root_run_id: DEBATE, started_at: at(1), plan_tier: "premium", publication_ref: PUBLIC, total,
    parts: [
      { kind: "DEBATE", run_id: DEBATE, started_at: at(1), public_dig: false, ...sums(40_200, 9, 9, 6_000) },
      { kind: "STORY", run_id: STORY, started_at: at(1), public_dig: false, ...sums(3_080, 1, 0) },
      { kind: "DIG", run_id: DIG, started_at: at(0.5), public_dig: true, ...sums(18_200, 6, 4, 3_600) }
    ],
    steps: [
      { code: "PATH_WRITE", name: "Path: writing", words: "Writing the paths", ...sums(31_000, 5, 5) },
      { code: "PATH_CLIMB", name: "Dig: climb rewrite", words: "Carrying a dig's finding up", ...sums(17_400, 4, 2) },
      { code: "WEB_SEARCH", name: "Web: searches", words: "Web searches", ...sums(9_960, 6, 6) },
      { code: "STORY_WRITE", name: null, words: null, ...sums(3_080, 1, 0) },
      { code: "PATH_CHECK:TINY", name: null, words: null, ...sums(40, 1, 0) }
    ],
    models: [
      { provider_ref: "vendor-alpha:model-large", maker: "Maker A", model_id: "model-large", ...sums(42_100, 7, 7) },
      { provider_ref: "vendor-beta:model-small", maker: "Maker B", model_id: "model-small", ...sums(9_420, 3, 0) },
      { provider_ref: "vendor-alpha:web-search", maker: null, model_id: null, ...sums(9_960, 6, 6) }
    ],
    unanswered: { charge_micros: 310, charges: 1 }
  };
}
