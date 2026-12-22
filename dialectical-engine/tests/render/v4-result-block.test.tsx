// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DebateResultSchema, type DebateResult } from "../../packages/contract/src/index.js";
import { V4ResultBlock } from "../../apps/ui/components/v4/V4ResultBlock.js";
import { v4ResultOf, type V4Result } from "../../apps/ui/lib/v4/resultModel.js";

/*
 * Intent first, part 3b, Task 1 (plan decisions 1 to 8): the block that shows a debate's result under its question. Its labels are the
 * site's words (list P), its lines and headings are AI text marked as such in the debate's language, its amounts stand in a column code
 * made, it reads right to left in a right-to-left language whatever a line starts with, and it folds to its heading on a phone away
 * from the root. Made-up recipe lines and pages only.
 */
const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

const result = (more: Partial<DebateResult> = {}): DebateResult => DebateResultSchema.parse({
  parts: [
    { heading: "First dough", lines: ["Strong flour ........ 500 g", "Butter: 180 g", "Fold in the candied peel"] },
    { heading: "Baking", lines: ["Bake at 180 °C for 45 minutes"] }
  ],
  still_argued: ["The yolk level; the lower figure is used."],
  not_argued: ["The salt and the vanilla."],
  testing_changed: null,
  unargued_amount_lines: [],
  builds_on: null,
  harm: false,
  ...more
});
const model = (more: Partial<DebateResult> = {}): V4Result => v4ResultOf(result(more), "en")!;

function draw(view: V4Result, folded = false): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<V4ResultBlock result={view} catalog={CATALOG} locale="en" folded={folded} />);
  return host;
}
const lineEls = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(".m4ResultLine")];
const labels = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(".m4ResultLabel")];

let mounted: Root | null = null;
let live: HTMLDivElement | null = null;
afterEach(async () => {
  await act(async () => mounted?.unmount());
  live?.remove();
  mounted = null;
  live = null;
  vi.unstubAllGlobals();
});

describe("the result block: where it stands and what it says", () => {
  it("is a section named by its h2, the catalog's 'Your result', the parts' headings h3 marked as AI text", () => {
    const host = draw(model());
    const section = host.querySelector("section")!;
    const h2 = section.querySelector("h2")!;
    expect(h2.textContent).toBe(CATALOG["v4.result.heading"]);
    expect(CATALOG["v4.result.heading"]).toBe("Your result");
    expect(section.getAttribute("aria-labelledby")).toBe(h2.id);
    expect(h2.hasAttribute("data-ai-generated")).toBe(false);
    const h3s = [...section.querySelectorAll<HTMLElement>("h3.m4ResultPartTitle")];
    expect(h3s.map((h3) => h3.textContent)).toEqual(["First dough", "Baking"]);
    for (const h3 of h3s) {
      expect(h3.getAttribute("data-ai-generated")).toBe("true");
      expect(h3.getAttribute("lang")).toBe("en");
    }
  });

  it("draws each part as a list of its lines, a row as a name and an amount in two cells of one item", () => {
    const host = draw(model());
    const lists = [...host.querySelectorAll("ul.m4ResultLines")];
    expect(lists.map((list) => list.querySelectorAll(":scope > li").length)).toEqual([3, 1]);
    const [flour, butter, peel] = lineEls(host);
    expect(flour!.tagName).toBe("LI");
    expect(flour!.querySelector(".m4ResultName")!.textContent).toBe("Strong flour");
    expect(flour!.querySelector(".m4ResultAmount")!.textContent).toBe("500 g");
    // Code makes the column: the AI's dots are not drawn.
    expect(flour!.textContent).not.toContain("...");
    expect(butter!.querySelector(".m4ResultName")!.textContent).toBe("Butter");
    expect(butter!.querySelector(".m4ResultAmount")!.textContent).toBe("180 g");
    expect(peel!.querySelector(".m4ResultName")).toBeNull();
    expect(peel!.textContent).toBe("Fold in the candied peel");
  });

  it("marks every line and list item as AI text in the debate's language, and no site label", () => {
    const host = draw(model({ testing_changed: "The butter was lowered after an objection." }));
    const ai = [...lineEls(host), ...host.querySelectorAll<HTMLElement>(".m4ResultItem")];
    expect(ai.length).toBe(4 + 2 + 1);
    for (const element of ai) {
      expect(element.getAttribute("data-ai-generated"), element.textContent!).toBe("true");
      expect(element.getAttribute("lang"), element.textContent!).toBe("en");
    }
    const siteWords = [host.querySelector("h2")!, ...labels(host), host.querySelector(".m4ResultBasis")!];
    expect(siteWords.map((element) => element.textContent)).toEqual([
      "Your result", "Still argued", "Not argued in this debate", "What testing changed",
      "Written from the AIs' own knowledge. No sources were checked."
    ]);
    for (const element of siteWords) {
      expect(element.hasAttribute("data-ai-generated"), element.textContent!).toBe(false);
      // Task 1 fix: a site label is in the interface's language, so it carries no language of its own.
      expect(element.hasAttribute("lang"), element.textContent!).toBe(false);
      expect(element.querySelector("[lang]"), element.textContent!).toBeNull();
      expect(element.querySelector("[data-ai-generated]"), element.textContent!).toBeNull();
    }
  });
});

describe("the result block: direction and wrapping", () => {
  it("a Hebrew result reads right to left even on a line that starts with an amount; an amount is one left-to-right piece", () => {
    const hebrew = v4ResultOf(DebateResultSchema.parse({
      parts: [{ heading: "בצק ראשון", lines: ["500 g קמח", "חמאה: 180 g"] }],
      still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false
    }), "he")!;
    const host = draw(hebrew);
    const [first, butter] = lineEls(host);
    expect(first!.textContent).toBe("500 g קמח");
    expect(first!.getAttribute("dir")).toBe("rtl");
    expect(first!.getAttribute("lang")).toBe("he");
    // Task 1 fix (decision 2 kept: the line stays a plain line): its leading amount is one left-to-right piece, so it never reads "g 500".
    const lead = first!.querySelectorAll("bdi");
    expect(lead.length).toBe(1);
    expect(lead[0]!.getAttribute("dir")).toBe("ltr");
    expect(lead[0]!.textContent).toBe("500 g");
    expect(first!.querySelector(".m4ResultName")).toBeNull();
    expect(butter!.getAttribute("dir")).toBe("rtl");
    const amount = butter!.querySelector(".m4ResultAmount")!;
    expect(amount.tagName).toBe("BDI");
    expect(amount.getAttribute("dir")).toBe("ltr");
    expect(amount.textContent).toBe("180 g");
    expect(host.querySelector("h3")!.getAttribute("dir")).toBe("rtl");
  });

  it("C-I2: a right-to-left amount isolates only its leading number; a native unit and a sentence follow the block's direction", () => {
    const rtl = (lang: string, lines: string[]) => draw(v4ResultOf(DebateResultSchema.parse({
      parts: [{ heading: null, lines }], still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false
    }), lang)!);
    for (const [lang, line, number, rest] of [
      ["he", "מים: 350 גרם", "350", " גרם"],
      ["he", "אפייה: 45 דקות בתנור חם", "45", " דקות בתנור חם"],
      ["ar", "ماء: 350 غرام", "350", " غرام"]
    ] as const) {
      const [row] = lineEls(rtl(lang, [line]));
      expect(row!.getAttribute("dir"), line).toBe("rtl");
      const amount = row!.querySelector<HTMLElement>(".m4ResultAmount")!;
      // The amount cell takes the block's direction (no dir of its own), so "350 גרם" never reads "grams 350".
      expect(amount.hasAttribute("dir"), line).toBe(false);
      expect(amount.textContent, line).toBe(`${number}${rest}`);
      const pieces = [...amount.querySelectorAll("bdi")];
      expect(pieces.map((piece) => [piece.textContent, piece.getAttribute("dir")]), line).toEqual([[number, "ltr"]]);
      expect(amount.classList.contains("m4ResultWrap"), line).toBe(true);
    }
    // An amount that is all number and Latin unit stays one left-to-right piece, as before.
    const [whole] = lineEls(rtl("he", ["חמאה: 180 g"]));
    const amount = whole!.querySelector<HTMLElement>(".m4ResultAmount")!;
    expect([amount.tagName, amount.getAttribute("dir"), amount.textContent]).toEqual(["BDI", "ltr", "180 g"]);
  });

  it("C-I2 (completion): in Hebrew a range, a fraction, a time or a decimal keeps only its number left to right, in a row and in a plain line", () => {
    const he = (lines: string[]) => draw(v4ResultOf(DebateResultSchema.parse({
      parts: [{ heading: null, lines }], still_argued: [], not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false
    }), "he")!);
    for (const [amount, number, rest] of [
      ["20-25 דקות", "20-25", " דקות"], ["20–25 דקות", "20–25", " דקות"], ["1½ כוס", "1½", " כוס"], ["1/2 כוס", "1/2", " כוס"],
      ["½ כוס", "½", " כוס"], ["9:30 בבוקר", "9:30", " בבוקר"], [".5 קג", ".5", " קג"], ["1,5 ק״ג", "1,5", " ק״ג"], ["~200 גרם", "~200", " גרם"]
    ] as const) {
      const [row, plain] = lineEls(he([`חלב: ${amount}`, `${amount} לפי הטעם`]));
      expect(row!.classList.contains("m4ResultRow"), amount).toBe(true);
      const cell = row!.querySelector<HTMLElement>(".m4ResultAmount")!;
      expect([cell.tagName, cell.hasAttribute("dir"), cell.textContent], amount).toEqual(["SPAN", false, amount]);
      expect([...cell.querySelectorAll("bdi")].map((piece) => [piece.textContent, piece.getAttribute("dir")]), amount).toEqual([[number, "ltr"]]);
      // A plain line that starts with it: the number one piece, the rest of the line in the block's direction.
      expect(plain!.classList.contains("m4ResultRow"), amount).toBe(false);
      expect(plain!.textContent, amount).toBe(`${amount} לפי הטעם`);
      expect([...plain!.querySelectorAll("bdi")].map((piece) => [piece.textContent, piece.getAttribute("dir")]), amount).toEqual([[number, "ltr"]]);
    }
  });

  // Final review C-I2, correction (the coordinator's point 3 reversed): a block of unknown language reads right to left when its words
  // are Hebrew or Arabic, so it takes the split and the wide number rule as a right-to-left block does; only "ltr" keeps one piece.
  it("C-I2 (correction): a block of unknown language (dir auto) splits each amount, isolating only its number, as a right-to-left block does", () => {
    const host = draw(v4ResultOf(DebateResultSchema.parse({
      parts: [{ heading: null, lines: ["מים: 350 גרם", "Eggs ..... 2 large, beaten", "20-25 דקות בתנור", "500 g קמח", "חמאה: 180 g"] }], still_argued: [],
      not_argued: [], testing_changed: null, unargued_amount_lines: [], builds_on: null, harm: false
    }), undefined)!);
    const [water, eggs, bake, flour, butter] = lineEls(host);
    expect(water!.getAttribute("dir")).toBe("auto");
    // A Hebrew row: only "350" is left to right, so "350 גרם" never reads "גרם 350".
    expect(water!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap"><bdi dir="ltr">350</bdi> גרם</span>');
    // An English row gets the same split markup (it reads the same left to right).
    expect(eggs!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap"><bdi dir="ltr">2</bdi> large, beaten</span>');
    // The wide rule for plain lines: the range is the number piece; "500 g" is one piece as before.
    expect([...bake!.querySelectorAll("bdi")].map((piece) => [piece.textContent, piece.getAttribute("dir")])).toEqual([["20-25", "ltr"]]);
    expect(flour!.querySelector("bdi[dir=ltr]")!.textContent).toBe("500 g");
    // An amount that is all number and Latin unit stays one piece.
    expect(butter!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<bdi class="m4ResultAmount m4ResultWrap" dir="ltr">180 g</bdi>');
  });

  it("C-I2 (correction): in Arabic a decimal or percent with Arabic separators keeps only its number left to right", () => {
    const host = draw(v4ResultOf(DebateResultSchema.parse({
      parts: [{ heading: null, lines: ["دقيق: ١٫٥ كيلو", "زبدة: ١٥٪ دهن"] }], still_argued: [], not_argued: [], testing_changed: null,
      unargued_amount_lines: [], builds_on: null, harm: false
    }), "ar")!);
    const [flour, butter] = lineEls(host);
    expect(flour!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap"><bdi dir="ltr">١٫٥</bdi> كيلو</span>');
    expect(butter!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap"><bdi dir="ltr">١٥٪</bdi> دهن</span>');
  });

  it("C-I2 (completion): an English block keeps today's markup for these amounts; '½ cup' after a colon is now a row (C-M1)", () => {
    const host = draw(model({ parts: [{ heading: null, lines: ["Bake: 20-25 minutes", "20–25 minutes in the oven", "Milk: ½ cup", "Step 2: bake 20 min"] }] }));
    const [bake, oven, milk, step] = lineEls(host);
    expect(bake!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<bdi class="m4ResultAmount m4ResultWrap" dir="ltr">20-25 minutes</bdi>');
    expect(oven!.querySelector("bdi")).toBeNull();
    expect(milk!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<bdi class="m4ResultAmount m4ResultWrap" dir="ltr">½ cup</bdi>');
    expect(step!.classList.contains("m4ResultRow")).toBe(false);
    expect(step!.querySelector("bdi")).toBeNull();
  });

  it("C-I2: a left-to-right result's amounts are drawn as before, each one left-to-right piece", () => {
    const host = draw(model({ parts: [{ heading: null, lines: ["Eggs ..... 2 large, beaten", "Butter: 180 g"] }] }));
    expect(lineEls(host).map((line) => line.querySelector(".m4ResultAmount")!.outerHTML)).toEqual([
      '<bdi class="m4ResultAmount m4ResultWrap" dir="ltr">2 large, beaten</bdi>',
      '<bdi class="m4ResultAmount m4ResultWrap" dir="ltr">180 g</bdi>'
    ]);
  });

  it("Task 1 fix: an English line that starts with an amount shows the same words as before, its amount one piece", () => {
    const host = draw(model({ parts: [{ heading: null, lines: ["250 g strong flour", "Fold in the candied peel"] }] }));
    const [flour, peel] = lineEls(host);
    expect(flour!.textContent).toBe("250 g strong flour");
    expect(flour!.querySelector("bdi[dir=ltr]")!.textContent).toBe("250 g");
    expect(peel!.querySelector("bdi")).toBeNull();
  });

  it("an English result is left to right; a result of unknown language takes its direction from its own words", () => {
    for (const line of lineEls(draw(model()))) expect(line.getAttribute("dir")).toBe("ltr");
    const unknown = draw(v4ResultOf(result(), undefined)!);
    for (const line of lineEls(unknown)) {
      expect(line.getAttribute("dir")).toBe("auto");
      expect(line.hasAttribute("lang")).toBe(false);
      expect(line.getAttribute("data-ai-generated")).toBe("true");
    }
  });

  it("the lines and amounts carry the block's wrapping class, which breaks a word of any length", () => {
    const long = "x".repeat(300);
    const host = draw(model({ parts: [{ heading: null, lines: [long, `Flour: ${"1".repeat(31)}`] }] }));
    const [plain, row] = lineEls(host);
    expect(plain!.classList.contains("m4ResultWrap")).toBe(true);
    expect(plain!.textContent).toBe(long);
    expect(row!.classList.contains("m4ResultWrap")).toBe(true);
    expect(row!.querySelector(".m4ResultAmount")!.classList.contains("m4ResultWrap")).toBe(true);
    expect(row!.querySelector(".m4ResultName")!.classList.contains("m4ResultWrap")).toBe(true);
    expect(CSS).toMatch(/\.m4ResultWrap\{[^}]*overflow-wrap:anywhere[^}]*\}/u);
  });

  it("Task 1 fix: the amount track is capped, so a long amount cannot squeeze the name, and the mark's track has one width on every row", () => {
    const row = /\.m4ResultRow\{([^}]*)\}/u.exec(CSS)![1]!;
    const columns = /grid-template-columns:([^;}]*)/u.exec(row)![1]!.trim().split(/\s+(?![^(]*\))/u);
    expect(columns).toHaveLength(3);
    expect(columns[0]).toBe("minmax(0,1fr)");
    expect(columns[1]).toMatch(/^fit-content\(\d+%\)$/u);
    // A fixed width, never auto: a row with the '*' and a row without end their amounts at the same place.
    expect(columns[2]).toMatch(/^\d+(?:\.\d+)?(?:ch|em|rem|px)$/u);
  });
});

describe("the result block: the labels around it", () => {
  it("on a question that could harm, the warning comes before the heading", () => {
    const host = draw(model({ harm: true }));
    const warn = host.querySelector(".m4ResultWarn")!;
    expect(warn.textContent).toBe("This is not professional advice. Check it with a qualified person before you act.");
    expect(warn.compareDocumentPosition(host.querySelector("h2")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warn.hasAttribute("data-ai-generated")).toBe(false);
    expect(draw(model()).querySelector(".m4ResultWarn")).toBeNull();
  });

  it("no pages given: the own-knowledge label, no 'Builds on', no link", () => {
    const host = draw(model({ builds_on: null }));
    expect(host.querySelector(".m4ResultBasis")!.textContent).toBe(CATALOG["v4.result.ownKnowledge"]);
    expect(host.textContent).not.toContain("Builds on");
    expect(host.querySelector("a")).toBeNull();
  });

  it("pages given: 'Builds on:' and each page, a link with no referrer in a new tab, a page with no address as plain words", () => {
    const host = draw(model({
      builds_on: [
        { title: "A home panettone", site: "example.org", link: "https://example.org/panettone" },
        { title: null, site: "bakers.example", link: null }
      ]
    }));
    const basis = host.querySelector(".m4ResultBasis")!;
    expect(basis.textContent).toBe("Builds on: A home panettone and bakers.example");
    expect(host.textContent).not.toContain(CATALOG["v4.result.ownKnowledge"]);
    const links = [...basis.querySelectorAll("a")];
    expect(links.length).toBe(1);
    expect(links[0]!.textContent).toBe("A home panettone");
    expect(links[0]!.getAttribute("href")).toBe("https://example.org/panettone");
    expect(links[0]!.getAttribute("target")).toBe("_blank");
    expect(links[0]!.getAttribute("rel")!.split(" ").sort()).toEqual(["nofollow", "noopener", "noreferrer"]);
    expect(basis.querySelector("[data-ai-generated]")).toBeNull();
  });

  it("pages given but none named: neither label", () => {
    const host = draw(model({ builds_on: [] }));
    expect(host.querySelector(".m4ResultBasis")).toBeNull();
    expect(host.textContent).not.toContain("Builds on");
    expect(host.textContent).not.toContain(CATALOG["v4.result.ownKnowledge"]);
  });

  it("a line no path argued has a '*' after its amount, tied to the note; the note shows only then", () => {
    const host = draw(model({ unargued_amount_lines: ["Butter: 180 g"] }));
    const note = host.querySelector<HTMLElement>(".m4ResultNote")!;
    expect(note.textContent).toBe("* Some amounts come from the AI that wrote the answer and were not argued in the debate.");
    expect(note.id.length).toBeGreaterThan(0);
    const [flour, butter] = lineEls(host);
    expect(butter!.getAttribute("aria-describedby")).toBe(note.id);
    expect(butter!.querySelector(".m4ResultMark")!.textContent).toBe("*");
    expect(butter!.querySelector(".m4ResultAmount")!.compareDocumentPosition(butter!.querySelector(".m4ResultMark")!)
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(flour!.hasAttribute("aria-describedby")).toBe(false);
    expect(flour!.querySelector(".m4ResultMark")).toBeNull();
    const none = draw(model());
    expect(none.querySelector(".m4ResultNote")).toBeNull();
    expect(none.querySelector(".m4ResultMark")).toBeNull();
    expect(none.querySelector("[aria-describedby]")).toBeNull();
  });

  it("'What testing changed' only when something changed; the lists in the plan's order", () => {
    expect(draw(model()).textContent).not.toContain("What testing changed");
    const host = draw(model({ testing_changed: "The butter was lowered.", unargued_amount_lines: ["Butter: 180 g"], harm: true }));
    const order = [".m4ResultWarn", "h2", ".m4ResultBasis", ".m4ResultPart", ".m4ResultStill", ".m4ResultNotArgued", ".m4ResultTesting", ".m4ResultNote"]
      .map((selector) => host.querySelector(selector)!);
    for (let index = 1; index < order.length; index += 1) {
      expect(order[index - 1]!.compareDocumentPosition(order[index]!) & Node.DOCUMENT_POSITION_FOLLOWING, String(index)).toBeTruthy();
    }
    expect(host.querySelector(".m4ResultTesting .m4ResultItem")!.textContent).toBe("The butter was lowered.");
  });

  it("empty lists draw no label", () => {
    const host = draw(model({ still_argued: [], not_argued: [] }));
    expect(host.querySelector(".m4ResultStill")).toBeNull();
    expect(host.querySelector(".m4ResultNotArgued")).toBeNull();
  });
});

describe("the result block on a phone away from the root (decision 8)", () => {
  it("folded: the section and its h2 stay, the heading is a closed button, no part is drawn", () => {
    const host = draw(model(), true);
    const section = host.querySelector("section")!;
    const h2 = section.querySelector("h2")!;
    expect(section.getAttribute("aria-labelledby")).toBe(h2.id);
    const button = h2.querySelector("button")!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.textContent).toBe("Your result");
    expect(host.querySelector(".m4ResultPart")).toBeNull();
    expect(host.querySelector(".m4ResultLine")).toBeNull();
    expect(draw(model()).querySelector("h2 button")).toBeNull();
  });

  it("the button opens the block in place", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    live = document.createElement("div");
    document.body.append(live);
    mounted = createRoot(live);
    await act(async () => mounted!.render(<V4ResultBlock result={model()} catalog={CATALOG} locale="en" folded />));
    const button = live.querySelector<HTMLButtonElement>("h2 button")!;
    await act(async () => button.click());
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(live.querySelectorAll(".m4ResultPart").length).toBe(2);
    expect(document.getElementById(button.getAttribute("aria-controls")!)!.contains(live.querySelector(".m4ResultPart"))).toBe(true);
  });
});
