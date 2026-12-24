import { describe, expect, it } from "vitest";
import { oneCompanyCheckersOf, oneCompanyFinalSeatsOf } from "../../apps/runner/src/shape-seats.js";

/** One company with three models (the first behind two refs), and two AIs of other companies. Made up. */
const ai = (providerRef: string, model: string, maker = "company-a") => Object.freeze({ providerRef, model, maker });
const BIG = ai("a:big", "big");
const BIG_AGAIN = ai("a:big-2", "big");
const SMALL = ai("a:small", "small");
const OLD = ai("a:old", "old");
const OTHER_B = ai("b:one", "b-one", "company-b");
const OTHER_C = ai("c:one", "c-one", "company-c");
const COMPANY = [BIG, SMALL, OLD, BIG_AGAIN];
const listed = (input: Partial<Parameters<typeof oneCompanyCheckersOf<typeof BIG>>[0]> = {}) =>
  oneCompanyCheckersOf({ otherCompanies: [], company: COMPANY, writer: BIG, ...input }).map((member) => member.providerRef);

describe("who checks one thing in a one-company debate, in the order they are asked", () => {
  it("the company's other models first, then the writer's own model, the writer itself before another ref of its model", () => {
    expect(listed()).toEqual(["a:small", "a:old", "a:big", "a:big-2"]);
    expect(listed({ writer: SMALL })).toEqual(["a:big", "a:old", "a:big-2", "a:small"]);
    expect(listed({ writer: BIG_AGAIN })).toEqual(["a:small", "a:old", "a:big-2", "a:big"]);
  });
  it("one model: the writer's own", () => {
    expect(listed({ company: [BIG] })).toEqual(["a:big"]);
  });
  it("a model asked for by name comes first among the other models, never before another company's", () => {
    expect(listed({ firstModel: "old" })).toEqual(["a:old", "a:small", "a:big", "a:big-2"]);
    expect(listed({ firstModel: "old", otherCompanies: [OTHER_B] })).toEqual(["b:one", "a:old", "a:small", "a:big", "a:big-2"]);
    // The writer's own model is never moved up by its name.
    expect(listed({ firstModel: "big" })).toEqual(["a:small", "a:old", "a:big", "a:big-2"]);
  });
  it("the AIs of other companies head the list, in their order, and the company's follow", () => {
    expect(listed({ otherCompanies: [OTHER_C, OTHER_B] })).toEqual(["c:one", "b:one", "a:small", "a:old", "a:big", "a:big-2"]);
  });
  it("who already answered comes first, before another company's; one the list does not hold is not invented", () => {
    expect(listed({ otherCompanies: [OTHER_B], answeredHere: ["a:big"] })).toEqual(["a:big", "b:one", "a:small", "a:old", "a:big-2"]);
    expect(listed({ answeredHere: ["a:old", "a:big", "gone"] })).toEqual(["a:old", "a:big", "a:small", "a:big-2"]);
  });
  it("one passed over is left out by its ref, never its company's others; all passed over: nobody", () => {
    expect(listed({ passedOver: (ref) => ref === "a:small" })).toEqual(["a:old", "a:big", "a:big-2"]);
    expect(listed({ answeredHere: ["a:big"], passedOver: (ref) => ref === "a:big" })).toEqual(["a:small", "a:old", "a:big-2"]);
    expect(listed({ passedOver: () => true })).toEqual([]);
  });
  it("each AI is listed once", () => {
    expect(listed({ otherCompanies: [OTHER_B, SMALL, OTHER_B] })).toEqual(["b:one", "a:small", "a:old", "a:big", "a:big-2"]);
  });
  it("the final seats' checker is the first of the same list", () => {
    expect(oneCompanyFinalSeatsOf(COMPANY)).toEqual({ writer: BIG, checker: SMALL });
    expect(oneCompanyFinalSeatsOf([BIG, BIG_AGAIN])).toEqual({ writer: BIG, checker: BIG });
  });
});
