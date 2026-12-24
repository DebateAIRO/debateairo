/**
 * The facts and shapes of a one-company debate: a path debate whose AIs all come from one company, run only when the person was
 * told before Start. Nothing writes these facts yet, so no debate that can exist changes; these cases pin what each fact accepts:
 *  - the receipt member `one_company` (only `true`), and its rule: a path debate has no grader exactly when it is one company;
 *  - the shape's resolver and its check: one company only through their explicit `oneCompany` argument, else today's refusals;
 *  - the ask's sign `one_company_notice`, and `one_company` on the run read and the public read: optional, `true` only;
 *  - the quality limit of the trust words (`trustOfPoint`): never "Sure" nor "Sure, for the case named" with `oneCompany`.
 * The label's limit is pinned beside the label's own rule (paths-verdict.test.ts). Every value is made up.
 */
import { describe, expect, it } from "vitest";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import {
  AskRequestSchema, PublicDebateSchema, RunProjectionSchema, TRUST_WORDS, checkedBySameCompany, trustOfPoint, type RunProjection
} from "@debateai/contract";
import {
  assertDebateShapeV2Input, computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeReceiptV2, debateShapeReceiptV2Schema,
  debateShapeSiteCountsV2, resolveDebateShapeV2, type DebateShapeV2Input, type StructuralCeilingInput
} from "@debateai/register";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

const TERMS = Object.freeze({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5,
  reviewerCallsPerNode: 1, synthesizerMaxRounds: 3, evaluatorMaxRounds: 3 });
const POLICY = debateShapePolicyStartValues();
const S = { depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" } as const;
const ASKED = { ...S, paths: 5, pathsSource: "MENU" } as const;
const plusMenu: DebateShapeV2Input = resolveDebateShapeV2(POLICY, "plus", ASKED, 4);
const basisOf = (changes: Partial<StructuralCeilingInput> = {}) =>
  computeStructuralCeilingBasis({ ...TERMS, panelSize: 4, depth: 1, shapeV2: plusMenu, ...changes }) as Readonly<Record<string, unknown>>;
/** A classic debate's receipt: no shape at all. */
const classicBasis = () => computeStructuralCeilingBasis({ ...TERMS, panelSize: 4, depth: 1 }) as Readonly<Record<string, unknown>>;
type Receipt = Readonly<Record<string, unknown>> & { shape: Record<string, unknown>; call_sites: Record<string, unknown> };
/** A minted path debate's receipt as admission would write it for one company: no grader, no close-call extra, no panel leg. */
function oneCompanyReceipt(changes: Readonly<{ graders?: number; extras?: number; member?: unknown }> = {}): Receipt {
  const minted = basisOf() as Receipt;
  const graders = changes.graders ?? 0;
  const extras = changes.extras ?? 0;
  const nodes = minted.shape.nodes as number;
  return {
    ...minted,
    shape: { ...minted.shape, graders, close_call_extra_graders: extras },
    call_sites: { ...minted.call_sites, panel: (graders + extras) * nodes },
    ...("member" in changes ? { [ONE_COMPANY_RECEIPT_MEMBER]: changes.member } : { [ONE_COMPANY_RECEIPT_MEMBER]: true })
  };
}
const refusalOf = (basis: unknown): string => {
  try {
    parseCostEnvelopeBasis(basis);
  } catch (error) {
    return (error as Error).message;
  }
  return "accepted";
};
const shapeRefusalOf = (shape: DebateShapeV2Input, panel: number, oneCompany?: boolean): string | null => {
  try {
    if (oneCompany === undefined) assertDebateShapeV2Input(shape, panel);
    else assertDebateShapeV2Input(shape, panel, oneCompany);
  } catch (error) {
    return (error as { code?: string }).code ?? String(error);
  }
  return null;
};

describe("the receipt member one_company", () => {
  it("an old receipt, without the member, parses as before and does not say one company", () => {
    const old = basisOf();
    expect(ONE_COMPANY_RECEIPT_MEMBER in old).toBe(false);
    expect(refusalOf(old)).toBe("accepted");
    expect(receiptIsOneCompany(old)).toBe(false);
    expect(receiptIsOneCompany(parseCostEnvelopeBasis(old).wire)).toBe(false);
    // A classic receipt (no shape) too.
    expect(refusalOf(classicBasis())).toBe("accepted");
  });

  it("a path debate's receipt with the member and no grader parses, and says one company", () => {
    const receipt = oneCompanyReceipt();
    expect(refusalOf(receipt)).toBe("accepted");
    const parsed = parseCostEnvelopeBasis(receipt);
    expect(parsed.shapeV2).toEqual({ ...plusMenu, graders: 0, closeCallExtraGraders: 0 });
    expect(receiptIsOneCompany(receipt)).toBe(true);
    expect(receiptIsOneCompany(parsed.wire)).toBe(true);
  });

  it("no grader without the member is refused: a debate of several companies keeps one grader at least", () => {
    const { [ONE_COMPANY_RECEIPT_MEMBER]: _member, ...withoutMember } = oneCompanyReceipt();
    expect(refusalOf(withoutMember)).toContain("a debate of several companies has one grader at least");
  });

  it("the member with a grader, or with a close-call extra, is refused: a one-company debate has no grader at all", () => {
    // A receipt of several companies (graders as minted) that also carries the member says two things that cannot both hold.
    expect(plusMenu.graders).toBeGreaterThanOrEqual(1);
    expect(refusalOf(oneCompanyReceipt({ graders: plusMenu.graders }))).toContain("a one-company debate has no grader");
    expect(refusalOf(oneCompanyReceipt({ graders: 1 }))).toContain("a one-company debate has no grader");
    expect(refusalOf(oneCompanyReceipt({ extras: 1 }))).toContain("a one-company debate has no grader");
  });

  it("only a path debate's receipt may carry it, and only as true", () => {
    const classic = { ...classicBasis(), [ONE_COMPANY_RECEIPT_MEMBER]: true };
    expect(refusalOf(classic)).toContain("only a path debate is ever admitted on one company");
    for (const bad of [false, "yes", 1, null]) {
      expect(refusalOf(oneCompanyReceipt({ member: bad })), JSON.stringify(bad)).not.toBe("accepted");
      expect(receiptIsOneCompany({ [ONE_COMPANY_RECEIPT_MEMBER]: bad }), JSON.stringify(bad)).toBe(false);
    }
    for (const notAReceipt of [null, undefined, "one_company", [true], 1]) expect(receiptIsOneCompany(notAReceipt)).toBe(false);
    // `false` is never written: absent is the several-company receipt. A path receipt with its graders as minted, which would parse
    // without the member, is refused with it set to false, and so is one with no grader.
    expect(refusalOf(basisOf())).toBe("accepted");
    expect(refusalOf({ ...basisOf(), [ONE_COMPANY_RECEIPT_MEMBER]: false })).not.toBe("accepted");
    expect(refusalOf(oneCompanyReceipt({ member: false }))).not.toBe("accepted");
  });

  it("the shape member alone takes graders 0; its other bounds are unchanged", () => {
    const counts = debateShapeSiteCountsV2({ ...plusMenu, graders: 0, closeCallExtraGraders: 0 }, 1);
    expect(debateShapeReceiptV2Schema.safeParse(debateShapeReceiptV2({ ...plusMenu, graders: 0, closeCallExtraGraders: 0 }, counts, 0)).success)
      .toBe(true);
    const minted = basisOf().shape as Record<string, unknown>;
    expect(debateShapeReceiptV2Schema.safeParse({ ...minted, graders: -1 }).success).toBe(false);
    expect(debateShapeReceiptV2Schema.safeParse({ ...minted, graders: 0.5 }).success).toBe(false);
  });
});

describe("the shape's resolver and check: one company only through the explicit argument", () => {
  it("without the argument, today's refusals: one maker is DEBATE_SHAPE_MAKERS_INVALID, a panel of one or no grader is refused", () => {
    expect(() => resolveDebateShapeV2(POLICY, "plus", ASKED, 1)).toThrow("DEBATE_SHAPE_MAKERS_INVALID");
    expect(() => resolveDebateShapeV2(POLICY, "plus", ASKED, 1, false)).toThrow("DEBATE_SHAPE_MAKERS_INVALID");
    expect(() => resolveDebateShapeV2(POLICY, "plus", ASKED, 0)).toThrow("DEBATE_SHAPE_MAKERS_INVALID");
    const one = { ...plusMenu, graders: 0, closeCallExtraGraders: 0 };
    expect(shapeRefusalOf(one, 1)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(shapeRefusalOf(one, 2)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(shapeRefusalOf(one, 2, false)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(shapeRefusalOf(plusMenu, 1)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    // Today's refusal word for word: a panel of one is refused for the panel, before its graders are read.
    expect(() => assertDebateShapeV2Input(plusMenu, 1)).toThrow("The debate shape's panel does not fit the admitted panel");
    expect(() => assertDebateShapeV2Input({ ...plusMenu, graders: 0, closeCallExtraGraders: 0 }, 1, false))
      .toThrow("The debate shape's panel does not fit the admitted panel");
    // Several makers resolve exactly as before, with or without `false`.
    expect(resolveDebateShapeV2(POLICY, "plus", ASKED, 4, false)).toEqual(plusMenu);
    expect(shapeRefusalOf(plusMenu, 4)).toBeNull();
    expect(shapeRefusalOf(plusMenu, 4, false)).toBeNull();
  });

  it("with it, one company resolves: no grader and no close-call extra, every other size as for several companies", () => {
    for (const plan of ["free", "plus", "premium"] as const) {
      const asked = plan === "free" ? { ...S, paths: 3, pathsSource: "MENU" } as const : ASKED;
      const one = resolveDebateShapeV2(POLICY, plan, asked, 1, true);
      const several = resolveDebateShapeV2(POLICY, plan, asked, 2);
      expect(one, plan).toEqual({ ...several, graders: 0, closeCallExtraGraders: 0 });
      // One model of the company, or two of it, in the seats.
      expect(shapeRefusalOf(one, 1, true), plan).toBeNull();
      expect(shapeRefusalOf(one, 2, true), plan).toBeNull();
    }
  });

  it("with it, more than one maker, a grader, a close-call extra or an empty panel is refused", () => {
    expect(() => resolveDebateShapeV2(POLICY, "plus", ASKED, 2, true)).toThrow("DEBATE_SHAPE_MAKERS_INVALID");
    expect(() => resolveDebateShapeV2(POLICY, "plus", ASKED, 0, true)).toThrow("DEBATE_SHAPE_MAKERS_INVALID");
    const one = resolveDebateShapeV2(POLICY, "plus", ASKED, 1, true);
    expect(shapeRefusalOf({ ...one, graders: 1 }, 2, true)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(shapeRefusalOf({ ...one, closeCallExtraGraders: 1 }, 2, true)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    expect(shapeRefusalOf(one, 0, true)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
    // The shape's other rules still hold with it.
    expect(shapeRefusalOf({ ...one, paths: 9 }, 1, true)).toBe("STRUCTURAL_CEILING_SHAPE_INVALID");
  });

  it("the ceiling, which passes no argument, still refuses to mint a shape with no grader", () => {
    const one = resolveDebateShapeV2(POLICY, "plus", ASKED, 1, true);
    expect(() => computeStructuralCeilingBasis({ ...TERMS, panelSize: 1, depth: 1, shapeV2: one }))
      .toThrow(expect.objectContaining({ code: "STRUCTURAL_CEILING_SHAPE_INVALID" }));
  });
});

describe("the ask's sign and the served fact", () => {
  const ASK = { question_line: "q", risk_tier: "casual", tier_source: "ASKER", tier_provenance_ref: "asker:test",
    composition_budget_tier: "low", depth_params: { depth: 1 }, decision_scope: "s", as_of: "2026-12-21T00:00:00.000Z",
    steering_presets: [], plan_tier: "free", steering_annotations: [] };
  const RUN: RunProjection = Object.freeze({ run_ref: "55555555-5555-4555-8555-555555550286", question_line: "Should the pier open?",
    state: "RUNNING", terminal_reason: null, hold_until: null });

  it("one_company_notice on the ask: absent is today's ask, true is accepted, nothing else", () => {
    expect(AskRequestSchema.parse(ASK)).toEqual(ASK);
    expect("one_company_notice" in AskRequestSchema.parse(ASK)).toBe(false);
    expect(AskRequestSchema.parse({ ...ASK, one_company_notice: true }).one_company_notice).toBe(true);
    for (const bad of [false, "yes", 1, null]) {
      expect(AskRequestSchema.safeParse({ ...ASK, one_company_notice: bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("one_company on the run read: absent reads as before, true is accepted on any state, nothing else", () => {
    expect(RunProjectionSchema.parse(RUN)).toEqual(RUN);
    expect(RunProjectionSchema.parse({ ...RUN, one_company: true }).one_company).toBe(true);
    for (const state of [{ state: "SETTLED" }, { state: "FAILED", terminal_reason: "RUN_SET_ASIDE:ONE_COMPANY_NOT_SUPPORTED" }]) {
      expect(RunProjectionSchema.safeParse({ ...RUN, ...state, one_company: true }).success, state.state).toBe(true);
    }
    for (const bad of [false, "yes", 1, null]) {
      expect(RunProjectionSchema.safeParse({ ...RUN, one_company: bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("one_company on the public read: an older snapshot, without it, parses as before; true is accepted, nothing else", () => {
    for (const snapshot of seedPublicDebates()) {
      expect("one_company" in snapshot).toBe(false);
      expect(PublicDebateSchema.parse(snapshot)).toEqual(PublicDebateSchema.parse(structuredClone(snapshot)));
      expect(PublicDebateSchema.safeParse(snapshot).success).toBe(true);
    }
    const page = PublicDebateSchema.parse(seedPublicDebates()[0]);
    expect(PublicDebateSchema.parse({ ...page, one_company: true }).one_company).toBe(true);
    for (const bad of [false, "yes", 1, null]) {
      expect(PublicDebateSchema.safeParse({ ...page, one_company: bad }).success, JSON.stringify(bad)).toBe(false);
    }
    // A page that also reads the cards under the main question gets both facts together.
    expect(PublicDebateSchema.parse({ ...page, one_company: true, held_cards: ["w"], cards_link: true })).toMatchObject({ one_company: true, held_cards: ["w"], cards_link: true });
    // Added at each read, before the read-time members that ride last (then the end game, sealed in the
    // snapshot, its advice line, and whether any AI could check the answer, last of all).
    expect(Object.keys(PublicDebateSchema.shape).slice(-11)).toEqual(["one_company", "other_company_checked", "held_cards", "cards_link", "report_older", "vote_count", "dug_cards", "open_now", "end_game", "advice_line", "answer_unchecked"]);
  });
});

describe("the quality limit of a one-company debate's trust words", () => {
  const SURE_POINT = { review: { outcome: "agree" }, staleness_state: "FRESH", way_of_knowing: "LOOKED_UP", looked_up_checked: true };
  /** Every point the rule can see: each review, how fresh, how known and the checked flag. */
  const POINTS = [
    SURE_POINT, { ...SURE_POINT, looked_up_checked: false }, { ...SURE_POINT, looked_up_checked: undefined },
    { ...SURE_POINT, staleness_state: "STALE" }, { ...SURE_POINT, way_of_knowing: "REASONING" },
    { ...SURE_POINT, review: { outcome: "dispute" } }, { ...SURE_POINT, review: { outcome: "cannot-assess" } }, { ...SURE_POINT, review: null }
  ];

  /** The same point with its writer's and its checker's company named, as a served point carries them. */
  const madeBy = (point: (typeof POINTS)[number], writer: string | null, checker: string | null) => ({ ...point,
    maker_lineage: writer === null ? null : { maker: writer },
    review: point.review === null ? null : { ...point.review, reviewer_lineage: checker === null ? null : { maker: checker } } });
  const GREY = { trust: null, basis: null, mark: "SAME_COMPANY_AGREED" };

  it("never Sure, Sure for the case named or Still argued where the same company agreed: no word, and the grey mark", () => {
    for (const free of [false, true]) {
      for (const point of POINTS) {
        const placed = trustOfPoint(point, { free, fell: false, oneCompany: true });
        expect(["SURE", "SURE_FOR_CASE"], JSON.stringify(point)).not.toContain(placed.trust);
      }
    }
    // The companies not read: in a one-company debate the check counts as the same company's.
    for (const point of [SURE_POINT, { ...SURE_POINT, way_of_knowing: "REASONING" }, { ...SURE_POINT, staleness_state: "STALE" }]) {
      expect(trustOfPoint(point, { free: false, fell: false, oneCompany: true })).toEqual(GREY);
    }
  });

  it("who checked the point decides: the same company, another one, or one that cannot be read", () => {
    for (const free of [false, true]) {
      for (const point of POINTS) {
        const normal = trustOfPoint(point, { free, fell: false });
        const expected = point.review?.outcome === "agree" ? GREY : normal;
        const at = JSON.stringify({ point, free });
        // The writer's own company, by the very same AI or by its other one: the same in a one-company debate and wherever its dig is shown.
        for (const oneCompany of [true, false]) {
          expect(trustOfPoint(madeBy(point, "DeepSeek", "DeepSeek"), { free, fell: false, oneCompany }), at).toEqual(expected);
        }
        // Another company joined in: the words of a normal debate, "Sure" included.
        expect(trustOfPoint(madeBy(point, "DeepSeek", "Anthropic"), { free, fell: false, oneCompany: true }), at).toEqual(normal);
        // One of the two cannot be read (null or empty): the receipt's fact decides.
        for (const unread of [[null, "DeepSeek"], ["DeepSeek", null], [null, null], ["", ""], ["DeepSeek", ""]] as (readonly [string | null, string | null])[]) {
          expect(trustOfPoint(madeBy(point, ...unread), { free, fell: false, oneCompany: true }), at).toEqual(expected);
          expect(trustOfPoint(madeBy(point, ...unread), { free, fell: false }), at).toEqual(normal);
        }
      }
    }
    expect(trustOfPoint(madeBy(SURE_POINT, "DeepSeek", "Anthropic"), { free: false, fell: false, oneCompany: true }))
      .toEqual({ trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" });
  });

  it("the check's own question (checkedBySameCompany): never for a point nobody checked, whatever the check said otherwise", () => {
    const unchecked = { ...SURE_POINT, review: null };
    expect(checkedBySameCompany(madeBy(unchecked, "DeepSeek", null), true)).toBe(false);
    for (const outcome of ["agree", "dispute", "cannot-assess"]) {
      const point = { ...SURE_POINT, review: { outcome } };
      expect(checkedBySameCompany(madeBy(point, "DeepSeek", "DeepSeek"), true), outcome).toBe(true);
      expect(checkedBySameCompany(madeBy(point, "DeepSeek", "Anthropic"), true), outcome).toBe(false);
      expect(checkedBySameCompany(point, true), outcome).toBe(true);
      expect(checkedBySameCompany(point, false), outcome).toBe(false);
    }
  });

  it("every word below Sure keeps its word and its basis", () => {
    expect(trustOfPoint({ ...SURE_POINT, review: { outcome: "dispute" } }, { free: false, fell: false, oneCompany: true }))
      .toEqual({ trust: "STILL_ARGUED", basis: "DISPUTED" });
    expect(trustOfPoint({ ...SURE_POINT, review: { outcome: "cannot-assess" } }, { free: false, fell: false, oneCompany: true }))
      .toEqual({ trust: "STILL_ARGUED", basis: "COULD_NOT_CHECK" });
    expect(trustOfPoint({ ...SURE_POINT, review: null }, { free: false, fell: false, oneCompany: true })).toEqual({ trust: null, basis: null });
    expect(trustOfPoint(SURE_POINT, { free: false, fell: true, oneCompany: true })).toEqual({ trust: "DIDNT_HOLD", basis: "FELL" });
  });

  it("without the flag, false or absent, every point gets what it got before", () => {
    for (const free of [false, true]) {
      for (const fell of [false, true]) {
        for (const point of POINTS) {
          expect(trustOfPoint(point, { free, fell, oneCompany: false }), JSON.stringify(point)).toEqual(trustOfPoint(point, { free, fell }));
        }
      }
    }
    expect(trustOfPoint(SURE_POINT, { free: false, fell: false })).toEqual({ trust: "SURE", basis: "WEB_CHECKED_AND_AGREED" });
    expect(TRUST_WORDS).toEqual(["SURE", "SURE_FOR_CASE", "STILL_ARGUED", "DIDNT_HOLD"]);
  });
});
