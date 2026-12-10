import { describe, expect, it, vi } from "vitest";
import { DELETABLE_STATES, contributionDeletable, debateGone, digApartOf, publicDigHref, readPublicDigPage, type GoneFacts }
  from "../../apps/ui/lib/v4/digApart.js";

/*
 * lib/v4/digApart.ts: which dig keeps a page of its own, which of those offer Delete, and where a dig on a public page shows (the answer
 * list's own word for it, read page by page until the dig's row).
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const DIG = "c1000000-0000-4000-8000-000000000009";

describe("Delete on a dig made on a public debate", () => {
  it("only once the check refused it: nothing of it is on a public page or can reach one", () => {
    expect([...DELETABLE_STATES]).toEqual(["KEPT_PRIVATE"]);
    for (const state of ["CHECKING", "DELAYED", "NOT_FINISHED", "KEPT_PRIVATE_BY_REVIEW", "ON_THE_PAGE", "OFF_THE_PAGE_FOR_REVIEW", "REMOVED_AFTER_REVIEW"] as const) {
      expect(contributionDeletable(state), state).toBe(false);
    }
    expect(contributionDeletable("KEPT_PRIVATE")).toBe(true);
  });

  it("every such dig keeps its own page; a debate with no contribution and no gone facts does not", () => {
    expect(digApartOf({ public_ref: REF, state: "CHECKING" }, null)).toEqual({ kind: "PUBLIC", contribution: { public_ref: REF, state: "CHECKING" }, deletable: false });
    expect(digApartOf({ public_ref: REF, state: "KEPT_PRIVATE" }, null)).toMatchObject({ kind: "PUBLIC", deletable: true });
    expect(digApartOf(undefined, null)).toEqual({ kind: "NONE" });
  });
});

describe("a dig whose own debate is gone", () => {
  const gone: GoneFacts = { visibilityDig: true, answerDig: false, records: { parent: null, children: [] }, foundByText: false };
  it("only when the server says it is a dig and nothing names its debate", () => {
    expect(debateGone(gone)).toBe(true);
    expect(digApartOf(undefined, gone)).toEqual({ kind: "GONE", deletable: true });
    expect(digApartOf(undefined, { ...gone, records: { parent: null, children: [{}] } })).toEqual({ kind: "GONE", deletable: false });
  });
  it.each([
    ["the server does not say it is a dig", { visibilityDig: false }],
    ["the server has not said yet", { visibilityDig: null }],
    ["its answer names its debate", { answerDig: true }],
    ["its records are not read", { records: null }],
    ["its records name its debate", { records: { parent: {}, children: [] } }],
    ["its debate is found by its text", { foundByText: true }],
    ["the list is not read yet", { foundByText: null }]
  ] as const)("not when %s", (_name, change) => {
    expect(debateGone({ ...gone, ...change } as GoneFacts)).toBe(false);
    expect(digApartOf(undefined, { ...gone, ...change } as GoneFacts)).toEqual({ kind: "NONE" });
  });
});

describe("where a dig on a public page shows", () => {
  const row = (runRef: string, extra: Record<string, unknown> = {}) => ({ run_ref: runRef, created_at_sequence: 1, dug_on_public: true, ...extra });
  it("the address is the page at the path, as 'My questions' opens it", () => {
    expect(publicDigHref({ ref: REF, place: "n-free" })).toBe(`/public/debate/${REF}?at=path%3An-free`);
    expect(publicDigHref({ ref: REF, place: null })).toBe(`/public/debate/${REF}`);
  });

  it("reads the list page by page, with the dig links, until the dig's row, and takes its page and place", async () => {
    const pages = [
      { items: Array.from({ length: 128 }, (_, at) => row(`00000000-0000-4000-8000-${String(at).padStart(12, "0")}`)), total: 200 },
      { items: [row(DIG.toUpperCase(), { dig_public_ref: REF, dig_public_place: " n-free " })], total: 200 }
    ];
    const readAnswerIndex = vi.fn(async (_limit: number, offset: number) => ({ ...pages[offset / 128]!, open_runs: [], limit: 128, offset }));
    expect(await readPublicDigPage(DIG, { readAnswerIndex } as never)).toEqual({ ref: REF, place: "n-free" });
    expect(readAnswerIndex.mock.calls).toEqual([[128, 0, { digLinks: true }], [128, 128, { digLinks: true }]]);
  });

  it.each([
    ["the row names no page (the dig is not on one now)", [row(DIG)]],
    ["the row is not a public dig's", [{ ...row(DIG, { dig_public_ref: REF }), dug_on_public: false }]],
    ["the row's page is no id", [row(DIG, { dig_public_ref: "not-an-id" })]],
    ["the list has no such row", [row(REF)]]
  ])("none when %s", async (_name, items) => {
    const readAnswerIndex = vi.fn(async () => ({ items, open_runs: [], limit: 128, offset: 0, total: items.length }));
    expect(await readPublicDigPage(DIG, { readAnswerIndex } as never)).toBeNull();
    expect(readAnswerIndex).toHaveBeenCalledTimes(1);
  });

  it("a list that cannot be read throws, so the page keeps the dig's own page", async () => {
    await expect(readPublicDigPage(DIG, { readAnswerIndex: async () => { throw new Error("down"); } } as never)).rejects.toThrow("down");
  });
});
