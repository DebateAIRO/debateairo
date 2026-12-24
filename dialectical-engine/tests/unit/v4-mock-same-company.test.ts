import { describe, expect, it } from "vitest";
import { PublicDebateSchema, publicTrustCounts, type PublicDebate } from "../../packages/contract/src/index.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { reportVersionBody } from "../../tools/v4-mock-api/rewrite-seed.js";
import { sameCompanyBody } from "../../tools/v4-mock-api/same-company.js";

/* The stand-in API's `samecompany=` scenes: every reply stays one the website accepts, and shows the kinds of point its scene promises. */
const lookNothingUp = (): undefined => undefined;
const checkersOf = (debate: PublicDebate): readonly (readonly [string, string, string])[] => debate.answer.nodes!.flatMap((node) => node.review === null ? []
  : [[node.maker_lineage!.maker, node.review.reviewer_lineage.maker, node.review.reviewer_lineage.model_id === node.maker_lineage!.model_id ? "same" : "other"] as const]);

describe("the mock's same-company scenes", () => {
  const pages = seedPublicDebates().map((page) => PublicDebateSchema.parse({ ...page, one_company: true })).filter((page) => page.answer.nodes !== undefined);

  it("OFF hands every reply on as it is", () => {
    for (const page of pages) expect(sameCompanyBody("OFF", page, lookNothingUp)).toBe(page);
  });

  it("each scene's pages pass the contract and name the checker it says: the same model, a second one, or another company for some", () => {
    const scene = (mode: "ONE_MODEL" | "TWO_MODELS" | "MIXED") => pages.map((page) => PublicDebateSchema.parse(sameCompanyBody(mode, page, lookNothingUp)));
    const own = scene("ONE_MODEL").flatMap(checkersOf);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every(([writer, checker, model]) => writer === checker && model === "same")).toBe(true);
    expect(scene("TWO_MODELS").flatMap(checkersOf).every(([writer, checker, model]) => writer === checker && model === "other")).toBe(true);
    const mixed = scene("MIXED").flatMap(checkersOf);
    expect(mixed.some(([writer, checker]) => writer === checker)).toBe(true);
    expect(mixed.some(([writer, checker]) => writer !== checker)).toBe(true);
    // Only there the page also says that another company's AIs checked something in it.
    expect(new Set(scene("MIXED").map((page) => page.other_company_checked))).toEqual(new Set(["SOME"]));
    expect(new Set([...scene("ONE_MODEL"), ...scene("TWO_MODELS")].map((page) => page.other_company_checked))).toEqual(new Set([undefined]));
    // Every read of one point says the same of it.
    expect(sameCompanyBody("MIXED", pages, lookNothingUp)).toEqual(sameCompanyBody("MIXED", pages, lookNothingUp));
  });

  it("a list row's counts are its page's, by the contract's own rule", () => {
    const page = pages.find((each) => (publicTrustCounts({ ...each, one_company: true })) !== null)!;
    const row = { public_ref: page.public_ref, trust_counts: { sure: 9, sure_for_case: 0, still_argued: 0, didnt_hold: 0, unchecked: 0 } };
    const served = sameCompanyBody("TWO_MODELS", row, () => page) as { trust_counts: unknown };
    expect(served.trust_counts).toEqual(publicTrustCounts(sameCompanyBody("TWO_MODELS", page, lookNothingUp) as PublicDebate));
  });

  it("a report's points the same company agreed with carry the grey mark in place of their word, and no path keeps a sure word", () => {
    const body = reportVersionBody({ version: 1, closedAt: "2026-11-04T10:00:00.000Z", writtenAt: "2026-11-04T10:08:00.000Z" });
    const paths = (sameCompanyBody("TWO_MODELS", body, lookNothingUp) as { paths: { trust?: string | null; points?: { trust: string | null; mark?: string }[] }[] }).paths;
    const points = paths.flatMap((path) => path.points ?? []);
    expect(points.some((point) => point.mark === "SAME_COMPANY_AGREED" && point.trust === null)).toBe(true);
    for (const word of [...points.map((point) => point.trust), ...paths.map((path) => path.trust)]) expect(["SURE", "SURE_FOR_CASE"]).not.toContain(word);
  });
});
