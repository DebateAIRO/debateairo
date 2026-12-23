// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AnswerIndexSchema, type AnswerIndex, type RunTotals } from "@debateai/contract";
import { digQuestion } from "../../apps/ui/lib/v4/askText.js";
import type { DigTarget, V4Path } from "../../apps/ui/lib/v4/types.js";

vi.mock("next/link", () => ({
  default: ({ children, ...props }: { children: ReactNode; href: string }) => <a {...props}>{children}</a>
}));

import { DebatesBuffer } from "../../apps/ui/components/DebatesBuffer.js";
import { debateSummariesFromIndex } from "../../apps/ui/lib/v3/adapter.js";
import { DIG_FAILURE_KEYS } from "../../apps/ui/lib/v4/failedRun.js";
import { HOME_COPY_DIG_PAGES_MAX, homeCardsOf, homeListOf, onlyPrivateCopyDigs } from "../../apps/ui/lib/v4/homeList.js";
import { shelfOfIndex } from "../../apps/ui/lib/v4/mapShelf.js";

/*
 * The home page's "Your debates", laid out by the one rule "My questions" uses (lib/v4/mapShelf.ts shelfOfIndex): a dig is no row of its
 * own titled with its raw question line; it hangs under its question's card and opens that question's map at the dig; a dig on someone
 * else's public page is a card of its own, marked with that page's question; a question's card says its totals line, a dig's says none.
 * The rows are the API's answer list as its contract parses it. Made-up ids and texts only.
 */
const MESSAGES = resolve(process.cwd(), "apps/ui/messages");
const catalog = (locale: string, namespace: string): Record<string, string> =>
  JSON.parse(readFileSync(resolve(MESSAGES, locale, `${namespace}.json`), "utf8")) as Record<string, string>;
const v4 = (locale: string): Record<string, string> => locale === "en" ? catalog("en", "v4") : { ...catalog("en", "v4"), ...catalog(locale, "v4") };

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const QUESTION = id(1);
const OWN_DIG = id(2);
const DEEPER = id(3);
const PUBLIC_DIG = id(4);
const PLAIN = id(5);
const PAGE = "f1000000-0000-4000-8000-000000000001";
const PUBLIC_QUESTION = "Should cities make public transport free?";
const TOTALS: RunTotals = { ais: 4, calls: 58, searches: 3, pages: 7, digs: 2, first_searches: 0 };
const path = { id: "n-free", line: "Free fares: did not hold." } as unknown as V4Path;
const own = (text: string) => ({ kind: "OWN_VIEW", key: "own:n-free:1", group: "n-free", text });

const row = (runRef: string, seq: number, line: string, extra: Record<string, unknown> = {}) => ({
  answer_id: `a${runRef.slice(1)}`, run_ref: runRef, answer_version: 1, question_line: line, verdict_state: null, abstention: null,
  serve_state: "COMPOSED", staleness_state: "FRESH", builds_on_previous: false, created_at_sequence: seq, models: ["m1", "m2", "m3"], ...extra
});
const INDEX: AnswerIndex = AnswerIndexSchema.parse({
  items: [
    row(PUBLIC_DIG, 50, digQuestion({ kind: "picks", path, picks: [own("Cars pollute city air")] } as DigTarget, PUBLIC_QUESTION, v4("en"), "en"),
      { dug_on_public: true, dig_pick: "Cars pollute city air", dig_public_ref: PAGE, dig_public_place: "n-free" }),
    row(DEEPER, 40, "Look deeper into this part of the answer: Shops lose trade.", { dug_on_public: false, dug_from: OWN_DIG }),
    row(OWN_DIG, 30, "Look deeper into this part of the answer: Buses fill up.", { dug_on_public: false, dug_from: QUESTION }),
    row(QUESTION, 20, "Should my town close the centre to cars?", { dug_on_public: false, dug_from: null, totals: TOTALS }),
    // A row from an answer list without the list's own members: today's card, no line.
    row(PLAIN, 10, "Should our library open on Sundays?", { dug_on_public: false })
  ],
  open_runs: [], limit: 50, offset: 0, total: 5
});

function home(locale = "en"): HTMLElement {
  const words = v4(locale);
  const debates = homeListOf(debateSummariesFromIndex(INDEX), INDEX, words);
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <DebatesBuffer debates={debates} catalog={{ ...catalog(locale, "home"), ...catalog(locale, "chrome") }} timeCatalog={catalog(locale, "time")}
      locale={locale} checkingLabel="Checking" cardWords={words} />
  );
  return host;
}
const flat = (node: Element | null): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();
const cardOf = (host: HTMLElement, title: string): HTMLElement =>
  [...host.querySelectorAll<HTMLElement>("[data-library-row]")].find((card) => card.querySelector("a.cardLink")?.textContent === title)!;

describe("the home page's 'Your debates' lays out the person's digs as 'My questions' does", () => {
  it("lays out by the same rule as 'My questions': the same cards, the same digs, the same words", () => {
    const shelf = shelfOfIndex(INDEX, v4("en"));
    const debates = homeListOf(debateSummariesFromIndex(INDEX), INDEX, v4("en"));
    expect(debates.map((debate) => debate.shelf!.runRef)).toEqual(shelf.map((map) => map.runId));
    expect(debates.map((debate) => debate.shelf!.title)).toEqual(shelf.map((map) => map.question));
    expect(debates.map((debate) => debate.shelf!.digs)).toEqual(shelf.map((map) => map.digs));
  });

  it("hangs a dig under its question's card, opening that question's map at the dig; a dig of a dig at the dig it was made under", () => {
    const host = home();
    // No dig is a row of its own, and no row is titled with a dig's raw question line.
    expect(host.querySelectorAll("[data-library-row]")).toHaveLength(3);
    expect(host.textContent).not.toContain("Look deeper into this part of the answer");
    const card = cardOf(host, "Should my town close the centre to cars?");
    expect(card.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/debates/${QUESTION}`);
    const digs = [...card.querySelectorAll<HTMLAnchorElement>("[data-library-digs] a.mq-dig")];
    expect(digs.map((dig) => [flat(dig.querySelector(".mq-digT")), dig.getAttribute("href")])).toEqual([
      ["Dig: Shops lose trade.", `/debates/${QUESTION}?dig=${OWN_DIG}`],
      ["Dig: Buses fill up.", `/debates/${QUESTION}?dig=${OWN_DIG}`]
    ]);
    // A screen reader hears the question each dig belongs to.
    for (const dig of digs) expect(host.querySelector(`[id="${dig.getAttribute("aria-describedby")}"]`)!.textContent).toBe("Should my town close the centre to cars?");
  });

  it("says the question's totals line on its card; no card, with or without the line, shows a count of AI models", () => {
    const host = home();
    const card = cardOf(host, "Should my town close the centre to cars?");
    expect(flat(card.querySelector("[data-v4-totals]"))).toBe("What went into this answer: 4 AIs, each from a different company · 58 AI calls · "
      + "first debate not checked on the web · 3 web searches in digs · 7 pages read · including its 2 digs");
    expect(flat(card.querySelector(".lb-meta"))).not.toContain("AI models");
    const plain = cardOf(host, "Should our library open on Sundays?");
    expect(plain.querySelector("[data-v4-totals]")).toBeNull();
    expect(plain.textContent).not.toContain("AI models");
    expect(host.querySelector("[data-shelf-public-dig]")!.textContent).not.toContain("AI models");
  });

  it("makes a dig on someone else's public page a card of its own, marked with that page's question, with no totals line", () => {
    const host = home();
    const card = host.querySelector<HTMLElement>("[data-shelf-public-dig]")!;
    expect(flat(card.querySelector("a.cardLink"))).toBe("Dig: Cars pollute city air");
    expect(card.querySelector("a.cardLink")!.getAttribute("href")).toBe(`/public/debate/${PAGE}?at=path%3An-free`);
    expect(flat(card.querySelector("[data-shelf-dig-on]"))).toBe(`On the public debate: ${PUBLIC_QUESTION}`);
    expect(card.querySelector("[data-v4-totals]")).toBeNull();
  });

  it("says it in Romanian", () => {
    const host = home("ro");
    const card = cardOf(host, "Should my town close the centre to cars?");
    expect(flat(card.querySelector(".mq-digT"))).toBe("Aprofundare: Shops lose trade.");
    expect(flat(host.querySelector("[data-shelf-dig-on]"))).toBe(`Din dezbaterea publică: ${PUBLIC_QUESTION}`);
    expect(flat(card.querySelector("[data-v4-totals]"))).toContain("prima dezbatere fără verificare pe web");
  });

  it("a dig of the person's private copy has no card; rows without the member are untouched; only such rows: the empty sentence says where they are", () => {
    const COPY_DIG = id(9);
    const COPY_REF = "f1000000-0000-4000-8000-000000000009";
    const withCopyDig = AnswerIndexSchema.parse({ ...INDEX, items: [
      row(COPY_DIG, 60, "Look deeper into this part of the answer: Night buses.", { dug_on_public: false, dug_from: QUESTION, private_copy_of: COPY_REF }),
      ...INDEX.items], total: 6 });
    const words = v4("en");
    const before = homeListOf(debateSummariesFromIndex(INDEX), INDEX, words);
    const after = homeListOf(debateSummariesFromIndex(withCopyDig), withCopyDig, words);
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toContain(COPY_DIG);
    expect(onlyPrivateCopyDigs(after, withCopyDig)).toBe(false);
    const onlyCopy = AnswerIndexSchema.parse({ items: [row(COPY_DIG, 60, "Look deeper into this part of the answer: Night buses.",
      { dug_on_public: false, private_copy_of: COPY_REF })], open_runs: [], limit: 50, offset: 0, total: 1 });
    const none = homeListOf(debateSummariesFromIndex(onlyCopy), onlyCopy, words);
    expect(none).toEqual([]);
    expect(onlyPrivateCopyDigs(none, onlyCopy)).toBe(true);
    expect(onlyPrivateCopyDigs([], AnswerIndexSchema.parse({ items: [], open_runs: [], limit: 50, offset: 0, total: 0 }))).toBe(false);
    expect(catalog("en", "v4")["v4.home.onlyCopyDigs"]).toBe("Your digs on private copies of public debates are in My questions, with their copies.");
  });

  describe("a first page of only private-copy digs reads on", () => {
    const COPY_REF = "f1000000-0000-4000-8000-000000000009";
    const copyRow = (n: number, seq: number) => row(id(100 + n), seq, "Look deeper into this part of the answer: Night buses.",
      { dug_on_public: false, private_copy_of: COPY_REF });
    /** The person's runs, newest first, read `size` at a time as the home page reads them. */
    const pagesOf = (rows: ReturnType<typeof row>[], size: number) => {
      const at = (offset: number) => {
        const index = AnswerIndexSchema.parse({ items: rows.slice(offset, offset + size), open_runs: [], limit: size, offset, total: rows.length });
        return { summaries: debateSummariesFromIndex(index), index };
      };
      return { first: at(0), read: vi.fn(async (offset: number) => at(offset)) };
    };

    it("past a page of copy digs to the next page's real debate: its card, and no copy-dig sentence", async () => {
      const { first, read } = pagesOf([copyRow(1, 90), copyRow(2, 80), row(PLAIN, 10, "Should our library open on Sundays?", { dug_on_public: false })], 2);
      const home = await homeCardsOf(first, read, v4("en"));
      expect(home.cards.map((card) => card.run_ref ?? card.id)).toEqual([PLAIN]);
      expect(home.onlyCopyDigs).toBe(false);
      expect(read).toHaveBeenCalledWith(2);
    });

    it("only copy digs to the list's end: no card, the copy-dig sentence, and no read past the end", async () => {
      const { first, read } = pagesOf([copyRow(1, 90), copyRow(2, 80), copyRow(3, 70)], 2);
      const home = await homeCardsOf(first, read, v4("en"));
      expect(home).toEqual({ cards: [], onlyCopyDigs: true });
      expect(read).toHaveBeenCalledTimes(1);
    });

    it("a first page with a card reads nothing more; a list with no copy digs is as before", async () => {
      const { first, read } = pagesOf([row(QUESTION, 20, "Should my town close the centre to cars?", { dug_on_public: false, dug_from: null }), copyRow(1, 10)], 1);
      const home = await homeCardsOf(first, read, v4("en"));
      expect(home.cards).toHaveLength(1);
      expect(read).not.toHaveBeenCalled();
    });

    it("reads on at most a bounded number of pages, and a page that cannot be read ends the look", async () => {
      const many = Array.from({ length: HOME_COPY_DIG_PAGES_MAX + 5 }, (_, at) => copyRow(at, 1000 - at));
      const { first, read } = pagesOf([...many, row(PLAIN, 1, "Should our library open on Sundays?", { dug_on_public: false })], 1);
      const home = await homeCardsOf(first, read, v4("en"));
      expect(read).toHaveBeenCalledTimes(HOME_COPY_DIG_PAGES_MAX);
      expect(home.cards).toEqual([]);
      const failing = pagesOf([copyRow(1, 90), row(PLAIN, 10, "Should our library open on Sundays?", { dug_on_public: false })], 1);
      failing.read.mockRejectedValueOnce(new Error("lost"));
      expect(await homeCardsOf(failing.first, failing.read, v4("en"))).toEqual({ cards: [], onlyCopyDigs: true });
    });

    /** As `pagesOf`, but the API leaves the `hidden` rows out of each page (digs a review hid) while `total` still counts them. */
    const hiddenPagesOf = (rows: ReturnType<typeof row>[], hidden: ReadonlySet<string>, size: number) => {
      const at = (offset: number) => {
        const index = AnswerIndexSchema.parse({ items: rows.slice(offset, offset + size).filter((one) => !hidden.has(one.run_ref)), open_runs: [],
          limit: size, offset, total: rows.length });
        return { summaries: debateSummariesFromIndex(index), index };
      };
      return { first: at(0), read: vi.fn(async (offset: number) => at(offset)) };
    };
    const hiddenRow = (n: number, seq: number) => row(id(200 + n), seq, "Look deeper into this part of the answer: Night buses.", { dug_on_public: false });

    it("a page the API emptied (only digs a review hid) is not the list's end: the next page's debate is its card", async () => {
      const hidden = [hiddenRow(1, 90), hiddenRow(2, 80)];
      const { first, read } = hiddenPagesOf([...hidden, row(PLAIN, 10, "Should our library open on Sundays?", { dug_on_public: false })],
        new Set(hidden.map((one) => one.run_ref)), 2);
      expect(first.index.items).toEqual([]);
      const home = await homeCardsOf(first, read, v4("en"));
      expect(home.cards.map((card) => card.run_ref ?? card.id)).toEqual([PLAIN]);
      expect(home.onlyCopyDigs).toBe(false);
      expect(read.mock.calls).toEqual([[2]]);
    });

    it("past a page of copy digs and then an emptied page, to the debate after them; and no read past the list's count", async () => {
      const hidden = [hiddenRow(1, 70), hiddenRow(2, 60)];
      const rows = [copyRow(1, 90), copyRow(2, 80), ...hidden, row(PLAIN, 10, "Should our library open on Sundays?", { dug_on_public: false })];
      const { first, read } = hiddenPagesOf(rows, new Set(hidden.map((one) => one.run_ref)), 2);
      const home = await homeCardsOf(first, read, v4("en"));
      expect(home.cards.map((card) => card.run_ref ?? card.id)).toEqual([PLAIN]);
      expect(read.mock.calls).toEqual([[2], [4]]);
      const onlyHidden = hiddenPagesOf(hidden, new Set(hidden.map((one) => one.run_ref)), 1);
      expect(await homeCardsOf(onlyHidden.first, onlyHidden.read, v4("en"))).toEqual({ cards: [], onlyCopyDigs: false });
      expect(onlyHidden.read.mock.calls).toEqual([[1]]);
    });

    it("a page that does not move the read on ends the look, so an emptied list never reads for ever", async () => {
      const hidden = [hiddenRow(1, 90), hiddenRow(2, 80), hiddenRow(3, 70)];
      const { first } = hiddenPagesOf(hidden, new Set(hidden.map((one) => one.run_ref)), 1);
      // A server that answers the first page whatever is asked.
      const stuck = vi.fn(async () => first);
      expect(await homeCardsOf(first, stuck, v4("en"))).toEqual({ cards: [], onlyCopyDigs: false });
      expect(stuck).toHaveBeenCalledTimes(1);
    });
  });
});

describe("a dig on someone else's public debate that did not start says why on its card, as its own page does", () => {
  /** The card of Bo's failed public dig, with only the words the home page hands its cards for a failed dig and the dig's title. */
  const failedCard = (locale: string, reason: string): HTMLElement => {
    const all = v4(locale);
    const index: AnswerIndex = AnswerIndexSchema.parse({ items: [], open_runs: [{ run_ref: PUBLIC_DIG,
      question_line: digQuestion({ kind: "picks", path, picks: [own("Cars pollute city air")] } as DigTarget, PUBLIC_QUESTION, all, locale),
      state: "FAILED", terminal_reason: reason, created_at_sequence: 60, dug_on_public: true, dig_pick: "Cars pollute city air" }], limit: 50, offset: 0, total: 1 });
    const words = Object.fromEntries(Object.entries(all).filter(([key]) => DIG_FAILURE_KEYS.includes(key) || key.startsWith("v4.maps.dig")));
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <DebatesBuffer debates={homeListOf(debateSummariesFromIndex(index), index, all)} catalog={{ ...catalog(locale, "home"), ...catalog(locale, "chrome") }}
        timeCatalog={catalog(locale, "time")} locale={locale} checkingLabel="Checking" cardWords={words} />);
    return host.querySelector<HTMLElement>("[data-shelf-public-dig]")!;
  };

  it.each([
    ["PUBLIC_DIG_UNDER_REVIEW", "This debate is under review, so it can't be dug for now.", "v4.public.refusal.underReview"],
    ["PUBLIC_DIG_NOT_PUBLIC", "This debate is no longer public, so it can't be dug.", "v4.public.refusal.notPublic"],
    ["PUBLIC_DIG_PARENT_GONE", "The dig you wanted to continue from is no longer on this page.", "v4.public.refusal.digGone"]
  ])("%s, in English and Romanian, never a fault of ours", (cause, english, key) => {
    expect(flat(failedCard("en", `RUN_SETUP_FAILED:${cause}`).querySelector("[data-library-says]"))).toBe(english);
    const romanian = catalog("ro", "v4")[key]!;
    expect(romanian).toBeTruthy();
    expect(romanian).not.toBe(english);
    expect(flat(failedCard("ro", `RUN_SETUP_FAILED:${cause}`).querySelector("[data-library-says]"))).toBe(romanian);
  });

  it("any other failure reads about the dig too, and the home page hands its cards those words", () => {
    for (const locale of ["en", "ro"]) {
      for (const [reason, kind] of [["RUN_SETUP_FAILED:DISPATCH", "NOT_STARTED"], ["RUNNER_EXECUTION_FAILED:made-up", "STOPPED"], ["RUN_SETUP_FAILED:CHOICE_UNAVAILABLE", "CHOICE_GONE"]] as const) {
        expect(flat(failedCard(locale, reason).querySelector("[data-library-says]"))).toBe(catalog(locale, "v4")[`v4.digFailed.reason.${kind}`]);
      }
    }
    for (const key of DIG_FAILURE_KEYS) expect(catalog("en", "v4")[key], key).toBeTruthy();
    expect(readFileSync(resolve(process.cwd(), "apps/ui/app/page.tsx"), "utf8")).toMatch(/LIST_CARD_KEYS[^;]*\.\.\.DIG_FAILURE_KEYS[,\]]/u);
  });
});
