import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DELETABLE_STATES, contributionDeletable, debateGone, digApartOf, publicDigHref, readDigListFacts, readPublicDigPage, type GoneFacts }
  from "../../apps/ui/lib/v4/digApart.js";

/*
 * lib/v4/digApart.ts: which dig keeps a page of its own, which of those offer Delete, and where a dig on a public page shows (the answer
 * list's own word for it, read page by page until the dig's row). A dig whose debate is gone is concluded only from every read agreeing,
 * the whole list included, and is never offered Delete.
 */

const REF = "f1000000-0000-4000-8000-000000000001";
const DIG = "c1000000-0000-4000-8000-000000000009";
const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

describe("Delete on a dig made on a public debate", () => {
  it("only once the check refused it: nothing of it is on a public page or can reach one", () => {
    expect([...DELETABLE_STATES]).toEqual(["KEPT_PRIVATE"]);
    for (const state of ["CHECKING", "DELAYED", "NOT_FINISHED", "KEPT_PRIVATE_BY_REVIEW", "ON_THE_PAGE", "OFF_THE_PAGE_FOR_REVIEW", "REMOVED_AFTER_REVIEW"] as const) {
      expect(contributionDeletable(state), state).toBe(false);
    }
    expect(contributionDeletable("KEPT_PRIVATE")).toBe(true);
  });

  it("every such dig keeps its own page; a refused one is deletable only with no digs made from it and its records read", () => {
    expect(digApartOf({ public_ref: REF, state: "CHECKING" }, 0, null))
      .toEqual({ kind: "PUBLIC", contribution: { public_ref: REF, state: "CHECKING" }, deletable: false, hasDigs: false });
    expect(digApartOf({ public_ref: REF, state: "KEPT_PRIVATE" }, 0, null)).toMatchObject({ kind: "PUBLIC", deletable: true, hasDigs: false });
    expect(digApartOf({ public_ref: REF, state: "KEPT_PRIVATE" }, 2, null)).toMatchObject({ kind: "PUBLIC", deletable: false, hasDigs: true });
    expect(digApartOf({ public_ref: REF, state: "KEPT_PRIVATE" }, null, null)).toMatchObject({ kind: "PUBLIC", deletable: false, hasDigs: false });
    expect(digApartOf(undefined, 0, null)).toEqual({ kind: "NONE" });
  });
});

describe("a dig whose own debate is gone", () => {
  const list = { ended: true, parentFound: false, row: { dugOnPublic: false, dugFrom: undefined } };
  const gone: GoneFacts = { visibilityDig: true, answerDig: false, records: { parent: null, children: [] }, list };
  it("only when every read agrees, and never with Delete", () => {
    expect(debateGone(gone)).toBe(true);
    expect(digApartOf(undefined, 0, gone)).toEqual({ kind: "GONE", deletable: false, hasDigs: false });
    expect(digApartOf(undefined, 1, gone)).toEqual({ kind: "GONE", deletable: false, hasDigs: true });
  });
  it.each([
    ["the server does not say it is a dig", { visibilityDig: false }],
    ["the server has not said yet", { visibilityDig: null }],
    ["its answer names its debate", { answerDig: true }],
    ["its records are not read", { records: null }],
    ["its records name its debate", { records: { parent: {}, children: [] } }],
    ["the list is not read, or could not be", { list: null }],
    ["the list was cut short", { list: { ...list, ended: false } }],
    ["its debate is found by its text", { list: { ...list, parentFound: true } }],
    ["the list has no row for it", { list: { ...list, row: null } }],
    ["its row says it was made on a public debate", { list: { ...list, row: { dugOnPublic: true, dugFrom: undefined } } }],
    ["its row does not say whether it was made on a public debate", { list: { ...list, row: { dugOnPublic: undefined, dugFrom: undefined } } }],
    ["its row names the run it was dug from", { list: { ...list, row: { dugOnPublic: false, dugFrom: DIG } } }],
    ["its row says it is a first debate", { list: { ...list, row: { dugOnPublic: false, dugFrom: null } } }]
  ] as const)("not when %s", (_name, change) => {
    expect(debateGone({ ...gone, ...change } as GoneFacts)).toBe(false);
    expect(digApartOf(undefined, 0, { ...gone, ...change } as GoneFacts)).toEqual({ kind: "NONE" });
  });
});

describe("the whole list, read for a dig whose debate may be gone", () => {
  const OWN = "Should my town close the centre to cars?";
  const LINE = `Look deeper into this part of the answer: Shops lose trade.\n\nThis follows from an earlier question: “${OWN}”`;
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const row = (runRef: string, seq: number, line: string, extra: Record<string, unknown> = {}) =>
    ({ run_ref: runRef, question_line: line, created_at_sequence: seq, ...extra });
  const pages = (rows: readonly unknown[], total = rows.length) => vi.fn(async (limit: number, offset: number, _options?: { digLinks?: boolean }) =>
    ({ items: rows.slice(offset, offset + limit), open_runs: [], limit, offset, total }));

  it("to its end, with the dig links: the dig's row and no debate its text names", async () => {
    const rows = [row(DIG, 900, LINE, { dug_on_public: false }), ...Array.from({ length: 300 }, (_, at) => row(id(at), 800 - at, `Question ${at}?`))];
    const readAnswerIndex = pages(rows);
    expect(await readDigListFacts(DIG, LINE, EN, { readAnswerIndex } as never))
      .toEqual({ ended: true, parentFound: false, row: { dugOnPublic: false, dugFrom: undefined } });
    expect(readAnswerIndex.mock.calls.map((call) => call[1])).toEqual([0, 128, 256]);
    expect(readAnswerIndex.mock.calls.every((call) => call[2]?.digLinks === true)).toBe(true);
  });

  it("finds the debate past where the debate page's own list stops (more than 256 rows after the dig)", async () => {
    const rows = [row(DIG, 900, LINE), ...Array.from({ length: 400 }, (_, at) => row(id(at), 800 - at, `Question ${at}?`)), row(id(999), 1, OWN)];
    expect((await readDigListFacts(DIG, LINE, EN, { readAnswerIndex: pages(rows) } as never)).parentFound).toBe(true);
  });

  it("a list longer than it reads is not read to its end", async () => {
    const readAnswerIndex = pages([row(DIG, 99_999, LINE), ...Array.from({ length: 40 * 128 }, (_, at) => row(id(at), 90_000 - at, `Question ${at}?`))]);
    expect((await readDigListFacts(DIG, LINE, EN, { readAnswerIndex } as never)).ended).toBe(false);
    expect(readAnswerIndex).toHaveBeenCalledTimes(40);
  });

  it("a later page that cannot be read, after earlier pages were read, throws: nothing is concluded", async () => {
    const rows = [row(DIG, 900, LINE, { dug_on_public: false }), ...Array.from({ length: 300 }, (_, at) => row(id(at), 800 - at, `Question ${at}?`))];
    const readAnswerIndex = vi.fn(async (limit: number, offset: number) => {
      if (offset >= 256) throw new Error("down");
      return { items: rows.slice(offset, offset + limit), open_runs: [], limit, offset, total: rows.length };
    });
    await expect(readDigListFacts(DIG, LINE, EN, { readAnswerIndex } as never)).rejects.toThrow("down");
    expect(readAnswerIndex).toHaveBeenCalledTimes(3);
  });

  it("stopped part-way (the page was left): no further page is asked for, and nothing is concluded", async () => {
    const stop = new AbortController();
    const rows = Array.from({ length: 1000 }, (_, at) => row(id(at), 1000 - at, `Question ${at}?`));
    const readAnswerIndex = vi.fn(async (limit: number, offset: number) => {
      if (offset === 128) stop.abort();
      return { items: rows.slice(offset, offset + limit), open_runs: [], limit, offset, total: rows.length };
    });
    await expect(readDigListFacts(DIG, LINE, EN, { readAnswerIndex } as never, stop.signal)).rejects.toThrow();
    expect(readAnswerIndex).toHaveBeenCalledTimes(2);
  });

  it("a page that cannot be read throws, so nothing is concluded", async () => {
    await expect(readDigListFacts(DIG, LINE, EN, { readAnswerIndex: async () => { throw new Error("down"); } } as never)).rejects.toThrow("down");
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
