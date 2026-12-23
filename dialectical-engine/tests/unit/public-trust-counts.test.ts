import { describe, expect, it } from "vitest";
import {
  PublicDebateSchema, PublicDebateSummarySchema, PublicTrustCountsSchema, isPublicAddedPathRef, publicFellPositions, publicTrustCounts,
  type PublicContribution, type PublicDebate, type PublicTrustCounts
} from "../../packages/contract/src/index.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { publicPathViews } from "../../apps/ui/lib/v4/publicPage.js";
import { countTrust } from "../../apps/ui/lib/v4/trust.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The "how sure" mix of a public debate (design frames LibraryPublic and PublicDebate; owner, 30 Nov 2026): ONE counting rule in the
 * contract (packages/contract/src/web.ts publicTrustCounts), which the public list's row (the API, the mock) and the debate's own page
 * (apps/ui/lib/v4/publicMap.ts) both read, so a row and the page it opens never show two mixes. Every published point once, worded by
 * trustOfPoint, never as Free; a point is "fell" when it is the position of a story path whose newest fate, after the contributions, is
 * FELL, read as the page lays the paths out (publicPathViews).
 */
const seeded = (at = 0): PublicDebate => PublicDebateSchema.parse(seedPublicDebates()[at]);
const ZERO: PublicTrustCounts = { sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0 };
const PUBLIC_DIG = "f2000000-0000-4000-8000-0000000000aa";

/**
 * The page's own fell set, as its paths read (the views' newest fates), for the parity check. A path a dig added from a card under the
 * main question stands for no published point, so its fate makes no point fall.
 */
const viewsFell = (debate: PublicDebate): ReadonlySet<string> =>
  new Set(publicPathViews(debate).filter((view) => view.fate === "FELL" && !isPublicAddedPathRef(view.ref)).map((view) => view.ref));

/** The page's mix (lib/v4/publicMap.ts), in the contract's words. */
function pageMix(debate: PublicDebate): PublicTrustCounts {
  const { map } = publicMapOf(debate);
  return { sure: map.counts.SURE, sure_for_case: map.counts.SURE_FOR_CASE, still_argued: map.counts.STILL_ARGUED, didnt_hold: map.counts.DIDNT_HOLD,
    unchecked: map.unchecked };
}

/** The page's points, counted one by one from the words it shows them with. */
function pagePointsMix(debate: PublicDebate): PublicTrustCounts {
  const { counts, unchecked } = countTrust(publicMapOf(debate).map.points);
  return { sure: counts.SURE, sure_for_case: counts.SURE_FOR_CASE, still_argued: counts.STILL_ARGUED, didnt_hold: counts.DIDNT_HOLD, unchecked };
}

function contribution(positionRef: string, fate: PublicContribution["fate"], extra: Partial<PublicContribution> = {}): PublicContribution {
  return { position_ref: positionRef, contributor: "Quiet Heron", contributed_on: "2026-11-01", line: "A path after a dig.",
    summary: "A dig looked again.", fate, what_changed: [], ...extra };
}

/** The first seeded page with its contributions replaced. */
function withContributions(contributions: readonly PublicContribution[]): PublicDebate {
  return PublicDebateSchema.parse({ ...seedPublicDebates()[0], contributions });
}

describe("the public mix's shape (contract)", () => {
  it("is strict counts only: the four trust words and the points not checked, whole numbers from zero", () => {
    expect(Object.keys(PublicTrustCountsSchema.shape)).toEqual(["sure", "sure_for_case", "still_argued", "didnt_hold", "unchecked", "same_company_agreed"]);
    expect(PublicTrustCountsSchema.parse(ZERO)).toEqual(ZERO);
    // The points only the writer's own company agreed with: last, and there only when there is one.
    expect(PublicTrustCountsSchema.parse({ ...ZERO, same_company_agreed: 2 })).toEqual({ ...ZERO, same_company_agreed: 2 });
    for (const bad of [0, -1, 1.5, null]) expect(PublicTrustCountsSchema.safeParse({ ...ZERO, same_company_agreed: bad }).success, String(bad)).toBe(false);
    for (const bad of [{ ...ZERO, sure: -1 }, { ...ZERO, unchecked: 1.5 }, { ...ZERO, still_argued: "2" }, { ...ZERO, didnt_hold: null },
      { sure: 1, sure_for_case: 1, still_argued: 1, didnt_hold: 1 }, { ...ZERO, node_ids: ["p-fares"] }, { ...ZERO, score: 0.7 }]) {
      expect(PublicTrustCountsSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("rides on the list's row as an optional member: a row without it parses as before", () => {
    const row = { public_ref: "11111111-1111-4111-8111-111111111111", author_pseudonym: "Calm Otter", question: "Is the sea rising?",
      published_at: "2026-11-26T10:00:00.000Z", verdict: null, confidence_band: null };
    expect("trust_counts" in PublicDebateSummarySchema.parse(row)).toBe(false);
    const counted = { ...ZERO, sure: 2, still_argued: 1, unchecked: 3 };
    expect(PublicDebateSummarySchema.parse({ ...row, trust_counts: counted }).trust_counts).toEqual(counted);
    expect(PublicDebateSummarySchema.safeParse({ ...row, trust_counts: { ...counted, model: "gpt" } }).success).toBe(false);
    expect(PublicDebateSummarySchema.safeParse({ ...row, trust_counts: null }).success).toBe(false);
  });
});

describe("the public mix's one rule (publicTrustCounts)", () => {
  it("counts every published point once by trustOfPoint, and the page's own mix is exactly it", () => {
    const debate = seeded();
    expect(publicTrustCounts(debate)).toEqual({ sure: 1, sure_for_case: 5, still_argued: 1, didnt_hold: 0, unchecked: 0 });
    expect(pageMix(debate)).toEqual(publicTrustCounts(debate));
    expect(pagePointsMix(debate)).toEqual(publicTrustCounts(debate));
  });

  it("counts nothing for a debate published without its tree (null), and zeros for a tree with no point", () => {
    const authorGone = seeded(1);
    expect(authorGone.answer.tree_included).toBeUndefined();
    expect(publicTrustCounts(authorGone)).toBeNull();
    expect(pageMix(authorGone)).toEqual(ZERO);
    const empty = PublicDebateSchema.parse({ ...seedPublicDebates()[0], answer: { ...seeded().answer, nodes: [], edges: [] } });
    expect(publicTrustCounts(empty)).toEqual(ZERO);
    expect(pageMix(empty)).toEqual(ZERO);
  });

  it("counts a repeated node id once (the first copy), and a point no second AI checked apart from the four words", () => {
    const debate = seeded();
    const nodes = debate.answer.nodes!;
    const repeated = PublicDebateSchema.parse({ ...debate, answer: { ...debate.answer,
      nodes: [...nodes, { ...nodes[2]!, review: null }, { ...nodes[0]!, node_id: "n-new", review: null }] } });
    expect(publicTrustCounts(repeated)).toEqual({ sure: 1, sure_for_case: 5, still_argued: 1, didnt_hold: 0, unchecked: 1 });
    expect(pageMix(repeated)).toEqual(publicTrustCounts(repeated));
    expect(pagePointsMix(repeated)).toEqual(publicTrustCounts(repeated));
  });

  it("never counts a public debate as Free: a point on a checked page is Sure", () => {
    const debate = seeded();
    const service = debate.answer.nodes!.find((node) => node.node_id === "n-service")!;
    expect([service.way_of_knowing, service.looked_up_checked]).toEqual(["LOOKED_UP", true]);
    expect(publicTrustCounts(debate)!.sure).toBe(1);
  });

  // The four-day page (4) became a path debate carrying its calls (dev, PR #418) and publishes no tree, so it has no mix.
  it("each of the plain pages' mixes, as the list's rows show them, and none for the path debate with no tree", () => {
    expect([2, 3, 4].map((at) => publicTrustCounts(seeded(at)))).toEqual([
      { sure: 3, sure_for_case: 2, still_argued: 1, didnt_hold: 1, unchecked: 0 },
      { sure: 1, sure_for_case: 1, still_argued: 2, didnt_hold: 0, unchecked: 1 },
      null
    ]);
    // A page with no tree draws an empty mix where the rule says there is none (the row then draws no bar).
    const none = { sure: 0, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0 };
    for (const at of [2, 3, 4]) {
      expect(pageMix(seeded(at)), String(at)).toEqual(publicTrustCounts(seeded(at)) ?? none);
      expect(pagePointsMix(seeded(at)), String(at)).toEqual(publicTrustCounts(seeded(at)) ?? none);
    }
  });
});

describe("which positions fell (publicFellPositions), as the page reads its paths", () => {
  const cases: readonly (readonly [string, PublicDebate, readonly string[]])[] = [
    ["the seeded page: one contribution, nothing fell", seeded(), []],
    ["a story path that fell from the start", PublicDebateSchema.parse({ ...seedPublicDebates()[0], contributions: [],
      story_short: { ...seeded().story_short!, paths: seeded().story_short!.paths.map((path) => path.position_ref === "p-service" ? { ...path, fate: "FELL" } : path) } }),
    ["p-service"]],
    ["a contribution made a path fall", withContributions([contribution("p-targeted", "FELL")]), ["p-targeted"]],
    ["a path fell, and a later contribution made it hold again", withContributions([contribution("p-targeted", "FELL"), contribution("p-targeted", "HELD_UP")]), []],
    ["a dig's own path of the same name fell, under the dig a contribution names: the debate's own path holds", withContributions([
      contribution("p-fares", "PARTLY_HELD", { update_ref: PUBLIC_DIG, own_rewrite: true, on_ref: null,
        dig_paths: [{ position_ref: "p-service", line: "A dig's own path.", fate: "HELD_UP", points: [] }] }),
      contribution("p-service", "FELL", { on_ref: PUBLIC_DIG })
    ]), []],
    ["the same contribution without the dig's reference lands on the debate's own path, which fell", withContributions([
      contribution("p-fares", "PARTLY_HELD", { update_ref: PUBLIC_DIG, own_rewrite: true, on_ref: null,
        dig_paths: [{ position_ref: "p-dig", line: "A dig's own path.", fate: "HELD_UP", points: [] }] }),
      contribution("p-service", "FELL")
    ]), ["p-service"]],
    ["a contribution on a dig's own path only: no story path changes", withContributions([
      contribution("p-fares", "PARTLY_HELD", { update_ref: PUBLIC_DIG, own_rewrite: true, on_ref: null,
        dig_paths: [{ position_ref: "p-dig", line: "A dig's own path.", fate: "HELD_UP", points: [] }] }),
      contribution("p-dig", "FELL", { on_ref: PUBLIC_DIG })
    ]), []],
    ["a contribution on a path the page does not have changes nothing", withContributions([contribution("p-elsewhere", "FELL")]), []],
    ["a path a dig added that fell is no published point: nothing falls", withContributions([
      contribution("added:w", "FELL", { update_ref: PUBLIC_DIG, own_rewrite: true, on_ref: null, added_path: true })
    ]), []],
    ["a dig under an added path, on its own path named like the debate's, lands under the added path: the debate's own path holds", withContributions([
      contribution("added:o:0", "HELD_UP", { update_ref: PUBLIC_DIG, own_rewrite: true, on_ref: null, added_path: true,
        dig_paths: [{ position_ref: "p-service", line: "A dig's own path.", fate: "HELD_UP", points: [] }] }),
      contribution("p-service", "FELL", { on_ref: PUBLIC_DIG })
    ]), []],
    ["the same added path's dig and a contribution on the debate's own path: that one falls, counted once", withContributions([
      contribution("added:o:0", "HELD_UP", { update_ref: PUBLIC_DIG, own_rewrite: true, on_ref: null, added_path: true,
        dig_paths: [{ position_ref: "p-dig", line: "A dig's own path.", fate: "HELD_UP", points: [] }] }),
      contribution("p-service", "FELL"), contribution("added:o:0", "FELL")
    ]), ["p-service"]]
  ];

  for (const [name, debate, fell] of cases) {
    it(`${name}: the page's paths, the rule and the mix agree`, () => {
      expect([...publicFellPositions(debate)].sort()).toEqual([...fell].sort());
      expect([...publicFellPositions(debate)].sort()).toEqual([...viewsFell(debate)].sort());
      const counted = publicTrustCounts(debate)!;
      expect(counted.didnt_hold).toBe(fell.length);
      expect(pageMix(debate)).toEqual(counted);
      expect(pagePointsMix(debate)).toEqual(counted);
    });
  }
});
