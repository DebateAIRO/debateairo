import type { PublicDebateSummary } from "@debateai/contract";

/*
 * The landing's hand-written example (build/landing/gen.js and hero.js): the question the hero's map is built for, the
 * four paths the AIs looked into, what the debate left open, the answer, and the 120 points the sorting field sorts into
 * the four-part trust bar. Its words are in the `home` catalogue (home.landing.*) and the map's own words in `v4`; this
 * file holds only the shape, so the server's markup and the browser's motion read the same example. Nothing here is
 * real data: the page labels it "Example".
 */

export type Trust = "sure" | "case" | "argued" | "failed";

/** The trust words in the order the bar shows them. */
export const ORDER: readonly Trust[] = ["sure", "case", "argued", "failed"];
/** How many of the example's points ended in each trust word (the bar's four counts). */
export const COUNTS: Readonly<Record<Trust, number>> = { sure: 46, case: 26, argued: 30, failed: 18 };
/** The map's own words for the four trust levels. */
export const TRUST_KEY: Readonly<Record<Trust, string>> = {
  sure: "v4.trust.SURE", case: "v4.trust.SURE_FOR_CASE", argued: "v4.trust.STILL_ARGUED", failed: "v4.trust.DIDNT_HOLD"
};
/** The trust word's chip (.tw) and its shade in a bar. */
export const TRUST_CLASS: Readonly<Record<Trust, string>> = { sure: "t-sure", case: "t-case", argued: "t-argued", failed: "t-failed" };
export const BAND: Readonly<Record<Trust, string>> = { sure: "sh-sure", case: "sh-case", argued: "sh-argued", failed: "sh-fell" };
/** The four shades in a path's bar, in their order (the fourth is "fell": Didn't hold). */
export const SHADES = ["sure", "case", "argued", "fell"] as const;

/** The four paths: their words, the trust word each settles on, and how many points ended in each shade. */
export const PATHS: readonly Readonly<{ key: string; trust: Trust; bar: readonly [number, number, number, number] }>[] = [
  { key: "home.landing.path1", trust: "argued", bar: [2, 1, 5, 1] },
  { key: "home.landing.path2", trust: "sure", bar: [6, 2, 1, 0] },
  { key: "home.landing.path3", trust: "case", bar: [2, 5, 1, 0] },
  { key: "home.landing.path4", trust: "failed", bar: [0, 1, 1, 5] }
];

/** What the debate left open, each wired to the path it came from; the last one carries the star. */
export const LEAVES: readonly Readonly<{ kind: string; key: string; path: number; low?: true }>[] = [
  { kind: "v4.map.openKind.OBJECTION", key: "home.landing.open1", path: 0 },
  { kind: "v4.map.openKind.STILL_ARGUED", key: "home.landing.open2", path: 0 },
  { kind: "v4.map.openKind.WOULD_CHANGE", key: "home.landing.open3", path: 2, low: true }
];

/** The four example points a visitor can read in the sorting field: For or Against, their trust word, where they start. */
export const POINTS: readonly Readonly<{ key: string; stance: "pro" | "con"; trust: Trust; at: readonly [number, number] }>[] = [
  { key: "home.landing.point1", stance: "pro", trust: "sure", at: [0.15, 0.42] },
  { key: "home.landing.point2", stance: "con", trust: "sure", at: [0.40, 0.78] },
  { key: "home.landing.point3", stance: "pro", trust: "argued", at: [0.63, 0.24] },
  { key: "home.landing.point4", stance: "con", trust: "failed", at: [0.86, 0.62] }
];

/** The design's seeded random numbers (mulberry32), so every visit sorts the same marks the same way. */
export function rng(seed: number): () => number {
  return () => {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The marks of the sorting field after the four example points: every other point, shuffled the design's way. The
 * generator is handed back in the state the shuffle left it in, as the motion draws each mark's jitter from it next.
 */
export function markPool(): { pool: Trust[]; next: () => number } {
  const next = rng(20261127), pool: Trust[] = [];
  ORDER.forEach((b) => { let n = COUNTS[b] - POINTS.filter((p) => p.trust === b).length; while (n-- > 0) pool.push(b); });
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [pool[i], pool[j]] = [pool[j]!, pool[i]!]; }
  return { pool, next };
}

/** A path's dots, a For or Against colour apiece and the shade it ends in, and its bar's four parts (gen.js pathHtml). */
export function pathPoints(bar: readonly number[]): { dots: { side: "pro" | "con"; shade: string; delay: number }[]; segs: { shade: string; grow: number; delay: number }[] } {
  const dots: { side: "pro" | "con"; shade: string; delay: number }[] = [], segs: { shade: string; grow: number; delay: number }[] = [];
  let i = 0;
  bar.forEach((n, sh) => {
    for (let k = 0; k < n; k++) { dots.push({ side: (i * 7 + sh) % 3 === 0 ? "con" : "pro", shade: SHADES[sh]!, delay: i * 55 }); i++; }
    if (n) segs.push({ shade: SHADES[sh]!, grow: n, delay: sh * 90 });
  });
  return { dots, segs };
}

/** A count drawn as two strips of digits a column (number-flow), set to `n`: the tens strip has a blank first. */
export function countStrips(n: number): { tens: number; ones: number } {
  return { tens: n < 10 ? 0 : Math.floor(n / 10) + 1, ones: n % 10 };
}

/**
 * The closing section's five public debates with the most upvotes, from the public list the library shows (the same
 * read, without a session). Only rows that carry a count take part (an API from before the upvotes sends none), the
 * order among equal counts is the list's own, and the section is shown only when five such rows exist, so "Top 5" is
 * never a shorter list.
 */
export const TOP_COUNT = 5;
export function topDebates(items: readonly PublicDebateSummary[]): readonly (PublicDebateSummary & { vote_count: number })[] {
  const counted = items.filter((item): item is PublicDebateSummary & { vote_count: number } => typeof item.vote_count === "number");
  if (counted.length < TOP_COUNT) return [];
  return counted
    .map((item, index) => ({ item, index }))
    .sort((left, right) => right.item.vote_count - left.item.vote_count || left.index - right.index)
    .slice(0, TOP_COUNT)
    .map(({ item }) => item);
}

/** The trust chip a public debate's verdict wears in the top five: the library's verdict word, in the map's shades. */
export const VERDICT_CHIP: Readonly<Record<NonNullable<PublicDebateSummary["verdict"]>, Readonly<{ key: string; cls: string }>>> = {
  SUPPORTED: { key: "home.verdict.supported", cls: "t-sure" },
  CONTESTED: { key: "home.verdict.contested", cls: "t-argued" },
  SPLIT: { key: "home.verdict.split", cls: "t-argued" },
  UNSUPPORTED: { key: "home.verdict.unsupported", cls: "t-failed" }
};
