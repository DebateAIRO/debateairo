// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { V4TitleFade, V4TitleHead } from "../../apps/ui/components/v4/V4TitleFade.js";

/*
 * A debate's title keeps its own type and is
 * held to a few lines; when its words run longer the last line fades out, with no dots. The sentence that asks stands in full
 * ink and what the person wrote around it stands lighter. A card never opens in place (it opens the debate); the debate's own
 * page title opens where it stands, by a button beside it. The whole title is always in the page.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SHORT = "Should my city build a new metro line, or spend the money on buses?";
const TWO = "Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead? "
  + "How could it test the change fairly over eight weeks, and what would count as a success?";
const BACKGROUND = "I run a bakery with six employees in Cluj. Rent went up 22% this year and flour prices keep changing. "
  + "Two of my staff have asked for a raise. Should I raise prices now, cut opening hours, or take a loan to get through the winter?";
const OPENS = { all: "Read it all", less: "Show less" } as const;

/** What the page would measure: how tall the title's words are, and how tall its lines let it be. A test page has no layout. */
const measured = { words: 0, lines: 0 };
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mount(node: ReactNode): Promise<HTMLDivElement> {
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => root!.render(node));
  return host;
}

const press = async (target: HTMLElement): Promise<void> => { await act(async () => target.click()); };

const card = (text: string, extra: ReactNode = null): ReactNode => (
  <h2 className="q" dir="auto"><a className="cardLink" href="/debates/1"><V4TitleFade text={text} lines={2}>{extra}</V4TitleFade></a></h2>
);
const head = (text: string, said?: string): ReactNode => (
  <V4TitleHead text={text} {...(said === undefined ? {} : { said })} opens={OPENS} heading={{ className: "h-page pd-title", dir: "auto", "data-debate-title": "" }} />
);

beforeEach(() => {
  measured.words = 0;
  measured.lines = 0;
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true, get(this: HTMLElement) { return this.classList.contains("tfIn") ? measured.words : 0; }
  });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true, get(this: HTMLElement) { return this.classList.contains("tf") ? measured.lines : 0; }
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  if (offsetHeight !== undefined) Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeight);
  delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
  vi.restoreAllMocks();
});

describe("a debate's title on a card", () => {
  it("a short title is drawn as it is, in its two lines", async () => {
    const page = await mount(card(SHORT));
    const title = page.querySelector<HTMLElement>("a.cardLink > .tf")!;
    expect(title.dataset.tfLines).toBe("2");
    expect(title.textContent).toBe(SHORT);
    expect(title.querySelector(".tfLead, .tfRest, .sr, [aria-hidden]")).toBeNull();
    expect(title.hasAttribute("data-tf-clipped")).toBe(false);
  });

  it("a long title: the sentence that asks in full ink, the rest lighter behind it, and the words are the title's, to the letter", async () => {
    const page = await mount(card(TWO));
    const title = page.querySelector<HTMLElement>(".tf")!;
    expect(title.querySelector(".tfLead")!.textContent).toBe("Should a small public library with a fixed staffing budget open on Sundays by closing on Mondays instead? ");
    expect(title.querySelector(".tfRest")!.textContent).toBe("How could it test the change fairly over eight weeks, and what would count as a success?");
    expect(title.textContent).toBe(TWO);
    expect(page.querySelector("a.cardLink")!.textContent).toBe(TWO);
    expect(title.querySelector(".sr, [aria-hidden]")).toBeNull();
  });

  it("background first: drawn with the question first, and said as the person typed it", async () => {
    const page = await mount(card(BACKGROUND));
    const title = page.querySelector<HTMLElement>(".tf")!;
    expect(title.querySelector(".sr")!.textContent).toBe(BACKGROUND);
    const drawn = title.querySelector<HTMLElement>("[aria-hidden='true']")!;
    expect(drawn.querySelector(".tfLead")!.textContent).toBe("Should I raise prices now, cut opening hours, or take a loan to get through the winter? ");
    expect(drawn.querySelector(".tfRest")!.textContent!.startsWith("I run a bakery with six employees in Cluj. ")).toBe(true);
    expect(drawn.textContent!.trim().endsWith("Two of my staff have asked for a raise.")).toBe(true);
  });

  it("words that run past its lines are marked as cut, for the stylesheet to fade the last line; words that fit are not", async () => {
    measured.words = 73;
    measured.lines = 49;
    const page = await mount(card(TWO));
    expect(page.querySelector(".tf")!.hasAttribute("data-tf-clipped")).toBe(true);
    await act(async () => root!.unmount());
    root = null;
    measured.words = 49;
    const again = await mount(card(TWO));
    expect(again.querySelector(".tf")!.hasAttribute("data-tf-clipped")).toBe(false);
  });

  it("never opens in place: a card's title has no button of its own", async () => {
    measured.words = 73;
    measured.lines = 49;
    const page = await mount(card(TWO));
    expect(page.querySelector("button")).toBeNull();
    expect(page.querySelector(".tfHead")).toBeNull();
  });

  it("what rides at the end of the words (the mark while its page loads) stays inside them", async () => {
    const page = await mount(card(SHORT, <i data-rides="" />));
    expect(page.querySelector(".tf > .tfIn > [data-rides]")).not.toBeNull();
  });

  it("a line that is not a title (\"Dig on: ...\") keeps one ink and only fades", async () => {
    measured.words = 73;
    measured.lines = 49;
    const page = await mount(<p className="sm t2"><V4TitleFade text={`Dig on: ${TWO}`} lines={2} plain /></p>);
    const line = page.querySelector<HTMLElement>(".tf")!;
    expect(line.querySelector(".tfLead, .tfRest")).toBeNull();
    expect(line.textContent).toBe(`Dig on: ${TWO}`);
    expect(line.hasAttribute("data-tf-clipped")).toBe(true);
  });
});

describe("a debate's title on its own page", () => {
  it("a title that fits is the page's heading, with the caller's own marks, in three lines, and no button", async () => {
    measured.words = 81;
    measured.lines = 121;
    const page = await mount(head(SHORT));
    const title = page.querySelector<HTMLElement>(".tfHead > h1.h-page.pd-title[data-debate-title]")!;
    expect(title.getAttribute("dir")).toBe("auto");
    expect(title.textContent).toBe(SHORT);
    expect(title.querySelector<HTMLElement>(".tf")!.dataset.tfLines).toBe("3");
    expect(page.querySelector("button")).toBeNull();
    expect(page.querySelector(".tfHead")!.hasAttribute("data-tf-more")).toBe(false);
    // Nothing in the heading differs from one drawing to the next (the same head is drawn at two addresses and compared).
    expect(title.querySelector("[id]")).toBeNull();
  });

  it("a title that runs longer: a Read it all button beside the heading, never inside it; a press opens it and another closes it", async () => {
    measured.words = 403;
    measured.lines = 121;
    const page = await mount(head(TWO));
    const title = page.querySelector<HTMLElement>("h1")!;
    const fade = title.querySelector<HTMLElement>(".tf")!;
    const button = page.querySelector<HTMLButtonElement>(".tfHead > button.tfRing")!;
    expect(page.querySelector(".tfHead")!.hasAttribute("data-tf-more")).toBe(true);
    expect(title.contains(button)).toBe(false);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("Read it all");
    expect(document.getElementById(button.getAttribute("aria-controls")!)!.textContent).toBe(TWO);
    expect(fade.hasAttribute("data-tf-clipped")).toBe(true);
    expect(fade.hasAttribute("data-tf-open")).toBe(false);
    // Opened, its lines let it grow to the height of its words.
    expect(fade.style.getPropertyValue("--tf-full")).toBe("403px");

    await press(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(button.getAttribute("aria-label")).toBe("Show less");
    expect(fade.hasAttribute("data-tf-open")).toBe(true);
    expect(title.textContent).toBe(TWO);

    await press(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(fade.hasAttribute("data-tf-open")).toBe(false);
  });

  it("a press on the words opens it too", async () => {
    measured.words = 403;
    measured.lines = 121;
    const page = await mount(head(TWO));
    await press(page.querySelector<HTMLElement>("h1 .tf")!);
    expect(page.querySelector(".tfRing")!.getAttribute("aria-expanded")).toBe("true");
  });

  it("the ring has one arc for each part that stands behind the title's sentence", async () => {
    measured.words = 403;
    measured.lines = 121;
    const page = await mount(head(BACKGROUND));
    // Two parts stand behind it: each arc is half the ring, less the gap after it.
    expect(page.querySelector(".tfRing .tfArc")!.getAttribute("stroke-dasharray")).toBe("44 6");
    expect(page.querySelector(".tfRing svg")!.getAttribute("aria-hidden")).toBe("true");
  });

  it("a title written right to left on a page written left to right: marked, so the button stands at the end of the title's own lines", async () => {
    measured.words = 403;
    measured.lines = 121;
    // A test page works out no writing direction: it is given as the browser would work it out from the heading's dir.
    vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => (
      { lineHeight: "normal", direction: element.closest("[dir='rtl']") === null ? "ltr" : "rtl" } as CSSStyleDeclaration
    ));
    const arabic = "\u0647\u0644 \u064A\u0646\u0628\u063A\u064A \u0644\u0644\u062F\u0648\u0644 \u0628\u0646\u0627\u0621 \u0645\u062D\u0637\u0627\u062A \u0646\u0648\u0648\u064A\u0629 \u062C\u062F\u064A\u062F\u0629\u061F";
    const page = await mount(<V4TitleHead text={arabic} opens={OPENS} heading={{ className: "h-page", dir: "rtl" }} />);
    expect(page.querySelector(".tfHead")!.hasAttribute("data-tf-rtl")).toBe(true);
    expect(page.querySelector(".tfRing")).not.toBeNull();
    // The fade is marked too, so it runs to the left on browsers that cannot tell a direction in a stylesheet (:dir()).
    expect(page.querySelector(".tf")!.hasAttribute("data-tf-rtl")).toBe(true);
    // Left to right, as most titles are: no mark.
    const other = await mount(head(TWO));
    expect(other.querySelector(".tfHead")!.hasAttribute("data-tf-rtl")).toBe(false);
    expect(other.querySelector(".tf")!.hasAttribute("data-tf-rtl")).toBe(false);
  });

  it("a card's title written right to left is marked, so its last line fades to the left", async () => {
    measured.words = 73;
    measured.lines = 49;
    vi.spyOn(window, "getComputedStyle").mockImplementation((element: Element) => (
      { lineHeight: "normal", direction: element.closest("[dir='rtl']") === null ? "ltr" : "rtl" } as CSSStyleDeclaration
    ));
    const arabic = "\u0647\u0644 \u064A\u0646\u0628\u063A\u064A \u0644\u0644\u062F\u0648\u0644 \u0628\u0646\u0627\u0621 \u0645\u062D\u0637\u0627\u062A \u0646\u0648\u0648\u064A\u0629 \u062C\u062F\u064A\u062F\u0629\u061F";
    const page = await mount(<h2 className="q" dir="rtl"><V4TitleFade text={arabic} lines={2} /></h2>);
    const fade = page.querySelector<HTMLElement>(".tf")!;
    expect(fade.hasAttribute("data-tf-clipped")).toBe(true);
    expect(fade.hasAttribute("data-tf-rtl")).toBe(true);
    const other = await mount(card(TWO));
    expect(other.querySelector(".tf")!.hasAttribute("data-tf-rtl")).toBe(false);
  });

  it("a title drawn in other words than it is said in: said first, for a screen reader and the tab; drawn after, for the eye", async () => {
    const page = await mount(head("Should countries build new nuclear power? Yes, where the grid is weak.", "Should countries build new nuclear power?"));
    const title = page.querySelector<HTMLElement>("[data-debate-title]")!;
    expect(title.querySelector(".sr")!.textContent).toBe("Should countries build new nuclear power?");
    expect(title.querySelector("[aria-hidden='true']")!.textContent).toBe("Should countries build new nuclear power? Yes, where the grid is weak.");
  });
});

describe("the stylesheet of a title held to its lines", () => {
  const sheet = (name: string): string => readFileSync(resolve(__dirname, "../../apps/ui/app/design", name), "utf8");
  const app = sheet("app.css");

  it("holds it to whole lines, two by default and three where asked, and never cuts with dots", () => {
    expect(app).toMatch(/\n\.tf\{[^}]*--tf-n:2;[^}]*display:block;[^}]*overflow:hidden;overflow:clip;[^}]*max-height:calc\(var\(--tf-n\) \* var\(--tf-l\)\)/);
    expect(app).toMatch(/\n\.tf\[data-tf-lines="3"\]\{--tf-n:3\}/);
    for (const rule of app.match(/\n\.tf[^{\n]*\{[^}]*\}/g) ?? []) expect(rule).not.toMatch(/line-clamp|text-overflow|white-space:nowrap/);
  });

  it("measures a line in the lh unit, and in the type's own em value where a browser has no lh (it would show the whole title)", () => {
    expect(app).toMatch(/\n\.tf\{[^}]*--tf-l:var\(--tf-lh,1\.35em\)/);
    expect(app).toMatch(/@supports \(height:1lh\)\{\.tf\{--tf-l:1lh\}\}/);
    // The em values are counted in each type's line-height: if one changes, its value here must change with it.
    expect(app).toMatch(/\n\.q\{[^}]*line-height:1\.35;/);
    expect(app).toMatch(/\n\.h-page\{font-size:2\.25rem;line-height:1\.12\}/);
    expect(app).toMatch(/\n\.h-page \.tf\{--tf-lh:1\.12em\}/);
    expect(app).toMatch(/\n\.q\.big\{font-size:2\.25rem;line-height:1\.15;/);
    expect(app).toMatch(/\n\.q\.big \.tf\{--tf-lh:1\.15em\}/);
    expect(app).toMatch(/\n\.sm\{font-size:\.875rem;line-height:1\.45\}/);
    expect(app).toMatch(/\n\.sm \.tf\{--tf-lh:1\.45em\}/);
    const landing = sheet("screens/landing.css");
    expect(landing).toMatch(/\n\.de \.topQ\{[^}]*line-height:1\.45;/);
    expect(landing).toMatch(/\n\.de \.topQ \.tf\{--tf-lh:1\.45em\}/);
    expect(landing).toMatch(/\n\.de \.topLead \.topQ\{[^}]*line-height:1\.15;/);
    expect(landing).toMatch(/\n\.de \.topLead \.topQ \.tf\{--tf-lh:1\.15em\}/);
  });

  it("fades the last line along the line with a mask, only when the words run longer, and the other way in right-to-left writing", () => {
    expect(app).toMatch(/\n\.tf\[data-tf-clipped\]\{[^}]*mask-image:linear-gradient\(#000 0 0\),linear-gradient\(90deg,#000 0,#000 38%,transparent 94%\)/);
    expect(app).toMatch(/\n\.tf\[data-tf-clipped\]\{[^}]*mask-size:100% calc\(100% - var\(--tf-l\)\),100% var\(--tf-l\)/);
    // The direction is the one the component measured (data-tf-rtl), not :dir(rtl): a browser without :dir() (Chrome and Edge
    // before 120) drops a rule that names it, and would fade a right-to-left title at the start of its last line.
    expect(app).toMatch(/\n\.tf\[data-tf-clipped\]\[data-tf-rtl\]\{-webkit-mask-image:linear-gradient\(#000 0 0\),linear-gradient\(270deg,#000 0,#000 38%,transparent 94%\);mask-image:linear-gradient\(#000 0 0\),linear-gradient\(270deg,#000 0,#000 38%,transparent 94%\)\}/);
    expect(app).not.toMatch(/\n[^{}\n]*\.tf\b[^{}\n]*:dir\(/);
    // A title cut by its lines fills them: balanced lines would leave the faded one half empty.
    expect(app).toMatch(/\n\.tf\[data-tf-clipped\]\{text-wrap:wrap;/);
  });

  it("sets what stands behind the title's sentence lighter", () => {
    expect(app).toMatch(/\n\.tfRest\{font-weight:500;color:var\(--text-2\)\}/);
  });

  it("the page title's button stands at the end of the title's lines, on the left for right-to-left writing; a title that fits keeps the heading's own place", () => {
    // The button's side is the title's own, not the page's: a title's writing direction comes from its words (dir="auto").
    expect(app).toMatch(/\n\.tfRing\{position:absolute;right:0;bottom:4px;/);
    expect(app).toMatch(/\n\.tfHead\[data-tf-rtl\] \.tfRing\{right:auto;left:0\}/);
    expect(app).toMatch(/\n\.tfHead\[data-tf-more\] > :first-child\{padding-inline-end:48px\}/);
    // Only a title with the button is drawn as wide as its words (so the button stands by them): one that fits stays where
    // the heading was, a right-to-left one at the right of its column.
    expect(app).toMatch(/\n\.tfHead\{position:relative\}/);
    expect(app).toMatch(/\n\.tfHead\[data-tf-more\]\{width:fit-content;max-width:100%\}/);
  });

  it("opens the page's title to the height of its words, without the fade; prints it whole", () => {
    expect(app).toMatch(/\n\.tfHead \.tf\[data-tf-open\]\{max-height:var\(--tf-full,none\);-webkit-mask-image:none;mask-image:none\}/);
    expect(app).toMatch(/\n\.tfRing:focus-visible\{outline:2px solid var\(--pro\);outline-offset:2px\}/);
    expect(app).toMatch(/@media print\{\.tf,\.tf\[data-tf-clipped\],\.tf\[data-tf-clipped\]\[data-tf-rtl\],\.tfHead \.tf\[data-tf-open\]\{max-height:none;-webkit-mask-image:none;mask-image:none\}/);
  });

  it("for reduced motion the page title opens at once: the rule that stops its slide is the very rule that sets it, so it weighs as much and wins by coming later", () => {
    // A media query adds no weight: a lighter selector inside it (".tfHead .tf") loses to the heavier one that sets the slide.
    const slides = [...app.matchAll(/\n([^{}\n]+)\{[^}]*transition:max-height[^}]*\}/g)].map((found) => found[1]);
    expect(slides).toEqual([".tfHead[data-tf-more] .tf"]);
    const still = /@media \(prefers-reduced-motion: reduce\)\{([^@]*?)\n\}/.exec(app)!;
    const stops = [...still[1]!.matchAll(/\n\s*([^{}\n]+)\{transition:none\}/g)].flatMap((found) => found[1]!.split(","));
    expect(stops).toContain(".tfHead[data-tf-more] .tf");
    expect(still.index).toBeGreaterThan(app.indexOf("\n.tfHead[data-tf-more] .tf{"));
  });

  it("prints every title whole, an opened page title too: the print rule names each rule that holds a title's height or fades it, so it weighs as much and wins by coming later", () => {
    // Outside print, an opened page title is as tall as it was measured on screen: printed in a narrower column, its last lines
    // would be cut. A lighter print rule (".tf[data-tf-clipped]") would lose to it; so would it to the right-to-left fade.
    const print = /@media print\{([^{]+)\{max-height:none;-webkit-mask-image:none;mask-image:none\}/.exec(app)!;
    const printed = print[1]!.split(",");
    const screen = app.slice(0, print.index);
    const holds = [...screen.matchAll(/\n([^{}\n]*\.tf\b[^{}\n]*)\{[^}]*(?:max-height|mask-image):[^}]*\}/g)].map((found) => found[1]!);
    expect(holds).toEqual([".tf", ".tf[data-tf-clipped]", ".tf[data-tf-clipped][data-tf-rtl]", ".tfHead .tf[data-tf-open]"]);
    for (const selector of holds) expect(printed, selector).toContain(selector);
  });

  it("the old cuts with dots are gone from the lists, and the keyboard still shows a question not started yet whole", () => {
    const lists = sheet("screens/20-lists-report.css");
    const ask = sheet("screens/10-ask.css");
    expect(lists).not.toMatch(/\.mq-card \.q[^{]*\{[^}]*line-clamp/);
    expect(lists).not.toMatch(/\.mq-on\{[^}]*line-clamp/);
    expect(ask).not.toMatch(/\.ak-q2\{[^}]*line-clamp/);
    expect(ask).not.toMatch(/\.a4ShelfOn\{[^}]*line-clamp/);
    expect(ask).toMatch(/\.a4NotStartedList:has\(:focus-visible\) \.tf\{max-height:none;-webkit-mask-image:none;mask-image:none\}/);
  });
});

describe("every place that prints a debate's title holds it to its lines", () => {
  const source = (path: string): string => readFileSync(resolve(__dirname, "../../apps/ui", path), "utf8");

  it("the cards: My questions, the ask page's shelf and its questions not started yet, the Debates lists, the landing page's top five", () => {
    expect(source("components/v4/V4AllMaps.tsx").match(/<V4TitleFade text=\{[^}]+\} lines=\{2\}/g)).toHaveLength(4);
    expect(source("components/v4/V4MapShelf.tsx")).toMatch(/<V4TitleFade text=\{map\.question\} lines=\{2\}>/);
    expect(source("components/v4/V4NotStarted.tsx")).toMatch(/<V4TitleFade text=\{item\.question\} lines=\{2\} \/>/);
    expect(source("components/DebatesBuffer.tsx").match(/<V4TitleFade text=\{[^}]+\} lines=\{2\}/g)).toHaveLength(4);
    // The first of the top five is set in the page title's type: three lines, as a page title, and it does not open.
    expect(source("components/landing/LandingSample.tsx")).toMatch(/<V4TitleFade text=\{debate\.question\} lines=\{i === 0 \? 3 : 2\}>/);
  });

  it("the debate's page, at each of its addresses and while it runs or waits; and the ask page, once the question is asked", () => {
    expect(source("components/v4/V4DebateHead.tsx")).toMatch(/<V4TitleHead\b/);
    expect(source("components/v4/V4DebateClient.tsx").match(/<V4TitleHead\b/g)).toHaveLength(2);
    expect(source("components/v4/V4AskClient.tsx")).toMatch(/<V4TitleHead text=\{askedWords\}/);
  });
});

/*
 * The flicker pass (2 Jan 2027). The server cannot measure a title, so a long question stood whole-inked on its three lines and, once the
 * page was live, faded and got its button. A title that is surely longer than its lines is now sent that way; the measure has the last word.
 */
describe("a page's title before it is measured", () => {
  const sent = (text: string, width?: "phone" | "wide"): string => renderToString(
    <V4TitleHead text={text} opens={OPENS} {...(width === undefined ? {} : { width })} heading={{ className: "h-page pd-title", dir: "auto" }} />
  );
  const LONG_ON_A_PHONE = "Should countries build new nuclear power, or put the money into renewables and storage?";

  it("is sent with its fade and its button where it is surely longer than three lines", () => {
    expect(sent(BACKGROUND, "phone")).toMatch(/data-tf-clipped.*class="tfRing"/u);
    expect(sent(BACKGROUND, "wide")).toMatch(/data-tf-clipped.*class="tfRing"/u);
    expect(sent(LONG_ON_A_PHONE, "phone")).toMatch(/data-tf-clipped.*class="tfRing"/u);
  });

  it("waits for the measure where it may fit, and on a page that does not say how wide it is", () => {
    expect(sent(SHORT, "phone")).not.toContain("tfRing");
    expect(sent(LONG_ON_A_PHONE, "wide")).not.toContain("tfRing");
    expect(sent(BACKGROUND)).not.toContain("tfRing");
  });

  it("counts a letter as wide as it is tall twice, and a mark over a letter not at all", () => {
    expect(sent("\u539f".repeat(45), "phone")).toContain("tfRing");
    expect(sent("e\u0301".repeat(60), "phone")).not.toContain("tfRing");
  });

  it("stands at the left end of a title written right to left", () => {
    const arabic = "\u0647\u0644 \u064a\u062c\u0628 ".repeat(20);
    expect(sent(arabic, "phone")).toContain("data-tf-rtl");
    expect(sent(BACKGROUND, "phone")).not.toContain("data-tf-rtl");
  });

  it("loses them when the measure says that its words fit", async () => {
    measured.words = 80;
    measured.lines = 120;
    const page = await mount(<V4TitleHead text={BACKGROUND} opens={OPENS} width="phone" heading={{ className: "h-page", dir: "auto" }} />);
    expect(page.querySelector(".tfRing")).toBeNull();
    expect(page.querySelector("[data-tf-clipped]")).toBeNull();
  });
});
