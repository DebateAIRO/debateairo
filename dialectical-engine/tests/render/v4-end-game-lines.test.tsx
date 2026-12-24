// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { EndGameSchema, type EndGame } from "../../packages/contract/src/index.js";
import { dirOf, V4EndGameCard, V4EndGameDetails } from "../../apps/ui/components/v4/V4EndGame.js";
import { v4EndGameOf, type V4EndGame } from "../../apps/ui/lib/v4/endGameModel.js";
import { correctedGame } from "../support/end-game-corrected.js";

/*
 * The lines of the thing the person asked for (V4EndGameCard): its amounts stand in a column code made, it reads right to left in a
 * right-to-left language whatever a line starts with, and every long word wraps. And how the card stands on a page that never folds: a
 * report shows it whole, and one the team corrected is always open. Made-up recipe lines and pages only.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");

const DEFAULT_LINES = ["Strong flour ........ 500 g", "Butter: 180 g", "Fold in the candied peel", "Bake at 180 °C for 45 minutes"];
const game = (lines: readonly string[] = DEFAULT_LINES, more: Partial<EndGame> = {}): EndGame => EndGameSchema.parse({
  asked_for: "a recipe", title: "A home panettone",
  parts: [{ heading: "First dough", lines: lines.map((text) => ({ text, state: "SETTLED", other: null, why: null, unargued_amount: false })) }],
  choices: [], reasons: { why_this_version: "It rises.", stands_against: "", what_next: "Bake it." }, open: [], set_aside: [], checking_changed: null,
  builds_on: null, harm: false, ...more
});
const of = (value: Parameters<typeof v4EndGameOf>[0], lang: string | undefined = "en"): V4EndGame => v4EndGameOf(value, lang, CATALOG)!;
function draw(view: V4EndGame, folded = false): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<V4EndGameCard game={view} catalog={CATALOG} locale="en" howSure={null} folded={folded} updatedAfterDig={false} />);
  return host;
}
const lineEls = (host: HTMLElement): HTMLElement[] => [...host.querySelectorAll<HTMLElement>(".m4ResultLine")];
/** The language a line's AI text is marked with: its own span's, the line holding the direction. */
const langOf = (line: HTMLElement): string | null => line.querySelector("[data-ai-generated]")!.getAttribute("lang");

describe("the thing's lines: direction and wrapping", () => {
  it("a Hebrew one reads right to left even on a line that starts with an amount; an amount is one left-to-right piece", () => {
    const hebrew = of(game(["500 g קמח", "חמאה: 180 g"]), "he");
    const host = draw(hebrew);
    const [first, butter] = lineEls(host);
    expect(first!.textContent).toBe("500 g קמח");
    expect(first!.getAttribute("dir")).toBe("rtl");
    expect(langOf(first!)).toBe("he");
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

  /** "Flour" in each of the right-to-left languages the site itself is not written in. */
  const FLOUR = { ps: "اوړه", yi: "מעל", sd: "اٽو", ug: "ئۇن", dv: "ފުށް", ckb: "ئارد", prs: "آرد" } as const;
  it.each(["ps", "yi", "sd", "ug", "dv", "ckb", "prs"] as const)("a card in %s reads right to left, an amount one left-to-right piece", (lang) => {
    const host = draw(of(game([`500 g ${FLOUR[lang]}`, `${FLOUR[lang]}: 180 g`]), lang));
    expect(host.querySelector("section[data-end-game]")!.getAttribute("dir")).toBe("rtl");
    expect(host.querySelector("h3")!.getAttribute("dir")).toBe("rtl");
    const [plain, row] = lineEls(host);
    for (const line of [plain!, row!]) {
      expect(line.getAttribute("dir")).toBe("rtl");
      expect(langOf(line)).toBe(lang);
    }
    expect(plain!.textContent).toBe(`500 g ${FLOUR[lang]}`);
    expect([...plain!.querySelectorAll("bdi")].map((piece) => [piece.textContent, piece.getAttribute("dir")])).toEqual([["500 g", "ltr"]]);
    const amount = row!.querySelector(".m4ResultAmount")!;
    expect([amount.tagName, amount.getAttribute("dir"), amount.textContent]).toEqual(["BDI", "ltr", "180 g"]);
  });

  it("a language with a region, no language and 'und', as before", () => {
    expect(["ps-AF", "pt-BR", undefined, "und"].map((lang) => [lang, dirOf(lang)])).toEqual([["ps-AF", "rtl"], ["pt-BR", "ltr"], [undefined, "auto"], ["und", "ltr"]]);
  });

  it("a Latin name inside Arabic: the line reads right to left, and the name stays where the words put it, in no piece of its own", () => {
    const [first, inside] = lineEls(draw(of(game(["Barilla هي المعكرونة المناسبة", "أضف 500 g من Barilla إلى القدر"]), "ar")));
    for (const [line, words] of [[first!, "Barilla هي المعكرونة المناسبة"], [inside!, "أضف 500 g من Barilla إلى القدر"]] as const) {
      expect(line.getAttribute("dir"), words).toBe("rtl");
      expect(langOf(line), words).toBe("ar");
      expect(line.textContent, words).toBe(words);
      expect([...line.querySelectorAll("bdi")].filter((piece) => piece.textContent!.includes("Barilla")), words).toEqual([]);
    }
  });

  it("C-I2: a right-to-left amount isolates only its leading number; a native unit and a sentence follow the block's direction", () => {
    const rtl = (lang: string, lines: string[]) => draw(of(game(lines), lang));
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
    const he = (lines: string[]) => draw(of(game(lines), "he"));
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
    const host = draw(v4EndGameOf(game(["מים: 350 גרם", "Eggs ..... 2 large, beaten", "20-25 דקות בתנור", "500 g קמח", "חמאה: 180 g"]), undefined, CATALOG)!);
    const [water, eggs, bake, flour, butter] = lineEls(host);
    expect(water!.getAttribute("dir")).toBe("auto");
    // A Hebrew row: only "350" is left to right, so "350 גרם" never reads "גרם 350".
    expect(water!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap" data-ai-generated="true"><bdi dir="ltr">350</bdi> גרם</span>');
    // An English row gets the same split markup (it reads the same left to right).
    expect(eggs!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap" data-ai-generated="true"><bdi dir="ltr">2</bdi> large, beaten</span>');
    // The wide rule for plain lines: the range is the number piece; "500 g" is one piece as before.
    expect([...bake!.querySelectorAll("bdi")].map((piece) => [piece.textContent, piece.getAttribute("dir")])).toEqual([["20-25", "ltr"]]);
    expect(flour!.querySelector("bdi[dir=ltr]")!.textContent).toBe("500 g");
    // An amount that is all number and Latin unit stays one piece.
    expect(butter!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<bdi class="m4ResultAmount m4ResultWrap" data-ai-generated="true" dir="ltr">180 g</bdi>');
  });

  it("C-I2 (correction): in Arabic a decimal or percent with Arabic separators keeps only its number left to right", () => {
    const host = draw(of(game(["دقيق: ١٫٥ كيلو", "زبدة: ١٥٪ دهن"]), "ar"));
    const [flour, butter] = lineEls(host);
    expect(flour!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap" data-ai-generated="true" lang="ar"><bdi dir="ltr">١٫٥</bdi> كيلو</span>');
    expect(butter!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<span class="m4ResultAmount m4ResultWrap" data-ai-generated="true" lang="ar"><bdi dir="ltr">١٥٪</bdi> دهن</span>');
  });

  it("C-I2 (completion): an English block keeps today's markup for these amounts; '½ cup' after a colon is now a row (C-M1)", () => {
    const host = draw(of(game(["Bake: 20-25 minutes", "20–25 minutes in the oven", "Milk: ½ cup", "Step 2: bake 20 min"])));
    const [bake, oven, milk, step] = lineEls(host);
    expect(bake!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<bdi class="m4ResultAmount m4ResultWrap" data-ai-generated="true" lang="en" dir="ltr">20-25 minutes</bdi>');
    expect(oven!.querySelector("bdi")).toBeNull();
    expect(milk!.querySelector(".m4ResultAmount")!.outerHTML).toBe('<bdi class="m4ResultAmount m4ResultWrap" data-ai-generated="true" lang="en" dir="ltr">½ cup</bdi>');
    expect(step!.classList.contains("m4ResultRow")).toBe(false);
    expect(step!.querySelector("bdi")).toBeNull();
  });

  it("C-I2: a left-to-right one's amounts are drawn as before, each one left-to-right piece", () => {
    const host = draw(of(game(["Eggs ..... 2 large, beaten", "Butter: 180 g"])));
    expect(lineEls(host).map((line) => line.querySelector(".m4ResultAmount")!.outerHTML)).toEqual([
      '<bdi class="m4ResultAmount m4ResultWrap" data-ai-generated="true" lang="en" dir="ltr">2 large, beaten</bdi>',
      '<bdi class="m4ResultAmount m4ResultWrap" data-ai-generated="true" lang="en" dir="ltr">180 g</bdi>'
    ]);
  });

  it("Task 1 fix: an English line that starts with an amount shows the same words as before, its amount one piece", () => {
    const host = draw(of(game(["250 g strong flour", "Fold in the candied peel"])));
    const [flour, peel] = lineEls(host);
    expect(flour!.textContent).toBe("250 g strong flour");
    expect(flour!.querySelector("bdi[dir=ltr]")!.textContent).toBe("250 g");
    expect(peel!.querySelector("bdi")).toBeNull();
  });

  it("an English one is left to right; one of unknown language takes its direction from its own words", () => {
    for (const line of lineEls(draw(of(game())))) expect(line.getAttribute("dir")).toBe("ltr");
    const unknown = draw(v4EndGameOf(game(), undefined, CATALOG)!);
    for (const line of lineEls(unknown)) {
      expect(line.getAttribute("dir")).toBe("auto");
      expect(langOf(line)).toBeNull();
    }
  });

  it("the lines and amounts carry the block's wrapping class, which breaks a word of any length", () => {
    const long = "x".repeat(300);
    const host = draw(of(game([long, `Flour: ${"1".repeat(31)}`])));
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

describe("a page that never folds the card", () => {
  let mounted: Root | null = null;
  let live: HTMLDivElement | null = null;
  afterEach(async () => {
    await act(async () => mounted?.unmount());
    live?.remove();
    mounted = null;
    live = null;
  });
  const long = game(Array.from({ length: 30 }, (_, at) => `Step ${String(at + 1)}`));

  it("whole (a report): every line and no \"Show all\"; elsewhere the first fifteen and the button", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<V4EndGameCard game={of(long)} catalog={CATALOG} locale="en" howSure={null} folded={false} updatedAfterDig={false} whole />);
    expect(host.querySelectorAll("[data-end-game-row]")).toHaveLength(31);
    expect(host.querySelector("button")).toBeNull();
    const page = draw(of(long));
    expect(page.querySelectorAll("[data-end-game-row]")).toHaveLength(15);
    expect(page.querySelector(".m4EndGameAll")!.textContent).toBe("Show all");
  });

  it("one the team corrected is always open, even where the page would fold it: it has no title to fold to", async () => {
    live = document.createElement("div");
    document.body.append(live);
    mounted = createRoot(live);
    for (const folded of [true, false]) {
      await act(async () => mounted!.render(<V4EndGameCard game={of(correctedGame(true))} catalog={CATALOG} locale="en" howSure={null} folded={folded} updatedAfterDig={false} />));
      expect(lineEls(live).map((line) => line.textContent), String(folded)).toEqual(["Panettone for a home oven", "Butter: 160 g", "Bake it at 165 °C"]);
      expect(live.querySelector("[data-end-game-corrected]")!.textContent).toBe("Corrected by our team");
      expect(live.querySelector("button")).toBeNull();
    }
  });

  it("\"Show all\" is a full touch target on a phone", () => {
    expect(CSS).toMatch(/@media \(max-width:759px\)\{\.btn\.sm\.m4EndGameAll\{min-height:44px\}\}/u);
  });

  it("the report puts its own text at the end of \"Why this version\", and can name the sections for its list of parts", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<V4EndGameDetails game={of(game(undefined, { open: [{ text: "The heat", mark: "NOT_CHECKED", would_change: null }] }))} catalog={CATALOG}
      whyMore={<p id="own">The report's own text.</p>} sectionIds={{ open: "a-open", why: "a-why", aside: "a-aside" }} />);
    expect([...host.querySelectorAll("section")].map((one) => one.id)).toEqual(["a-open", "a-why"]);
    expect(host.querySelector("#a-why")!.lastElementChild!.id).toBe("own");
    expect(host.querySelector("#own")!.parentElement!.id).toBe("a-why");
  });
});
