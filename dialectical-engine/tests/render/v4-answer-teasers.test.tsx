// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import type { AnswerMainAnswer } from "../../packages/contract/src/index.js";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { V4AnswerTeasers, V4PanelHeading } from "../../apps/ui/components/v4/V4AnswerTeasers.js";
import { PublicFound } from "../../apps/ui/components/v4/V4PublicPanel.js";
import { sourceItemId } from "../../apps/ui/lib/v4/sourceCodes.js";
import type { TrustCounts, V4Map, V4Point } from "../../apps/ui/lib/v4/types.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };

/*
 * V 2026-12-09 (canvas "C. Focus: ring, knots and peek"): the answer card no longer shows every paragraph whole. A long paragraph
 * shows its first sentence, with a number, knots and a ring that say how much is inside and one faded line of what follows; a press
 * opens it, one at a time. The whole paragraph stays in the page for a screen reader and for the page's own search of its text.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const catalog = v4English as Readonly<Record<string, string>>;
const LONG_A = "A realistic place to start is a narrow agreement: reporting serious incidents that involve advanced models. "
  + "An independent auditor could do the checking, so that no state has to open its systems completely. "
  + "Such an agreement does not ask for full trust. It only asks that each side can see the other keeping its part.";
const LONG_B = "Thresholds that can be measured are more useful than dates on a calendar, but they are not enough alone. "
  + "The risk depends on what a model can reach, what it is allowed to do, and who is watching while it does it.";
const SHORT = "Serious objections remain.";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function mount(paragraphs: readonly string[]): Promise<HTMLDivElement> {
  host ??= document.body.appendChild(document.createElement("div"));
  root ??= createRoot(host);
  await act(async () => root!.render(<V4AnswerTeasers paragraphs={paragraphs} className={() => "lead t2 m4AnswerText"} />));
  return host;
}

const press = async (button: HTMLElement): Promise<void> => { await act(async () => button.click()); };

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe("the answer's paragraphs as teasers", () => {
  it("a long paragraph shows its first sentence as a button; the whole paragraph stays in the page, to the letter", async () => {
    const page = await mount([LONG_A, SHORT, LONG_B]);
    const list = page.querySelector(".m4TzList")!;
    const items = [...list.querySelectorAll<HTMLElement>(":scope > p.m4Tz")];
    expect(items).toHaveLength(3);
    // The caller's own type classes stay on each paragraph, and each reads in its own direction.
    expect(items.every((item) => item.matches("p.lead.t2.m4AnswerText[dir='auto']"))).toBe(true);
    expect(items.map((item) => item.textContent)).toEqual([LONG_A, SHORT, LONG_B]);
    const head = items[0]!.querySelector<HTMLButtonElement>(":scope > button.m4TzHead")!;
    expect(head.type).toBe("button");
    expect(head.textContent).toBe("A realistic place to start is a narrow agreement: reporting serious incidents that involve advanced models.");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    const body = items[0]!.querySelector<HTMLElement>(":scope > .m4TzBody")!;
    expect(head.getAttribute("aria-controls")).toBe(body.id);
    // The rest is in the page, never hidden from a screen reader: only clipped to one faded line for the eye.
    expect(body.hidden).toBe(false);
    expect(body.getAttribute("aria-hidden")).toBeNull();
    expect(body.hasAttribute("inert")).toBe(false);
    expect([...body.querySelectorAll(".m4TzS")].map((part) => part.textContent)).toEqual([
      "An independent auditor could do the checking, so that no state has to open its systems completely. ",
      "Such an agreement does not ask for full trust. ",
      "It only asks that each side can see the other keeping its part."
    ]);
  });

  it("draws one knot and one arc of the ring for each part inside, as marks only (no words, hidden from a screen reader)", async () => {
    const page = await mount([LONG_A, LONG_B]);
    const [first, second] = [...page.querySelectorAll<HTMLElement>("p.m4Tz")];
    expect(first!.querySelectorAll(".m4TzKnots > i")).toHaveLength(3);
    expect(second!.querySelectorAll(".m4TzKnots > i")).toHaveLength(1);
    for (const item of [first!, second!]) {
      expect(item.querySelector(".m4TzNum")!.getAttribute("aria-hidden")).toBe("true");
      expect(item.querySelector(".m4TzRing")!.getAttribute("aria-hidden")).toBe("true");
      // The number is drawn by the stylesheet's counter, so it is in no text a person copies or a test reads.
      expect(item.querySelector(".m4TzNum")!.textContent).toBe("");
      expect(item.querySelector(".m4TzRing")!.textContent).toBe("");
    }
    // Three parts: three arcs with a gap after each, on a ring measured as 100.
    const arcs = first!.querySelector(".m4TzArc")!;
    expect(arcs.getAttribute("pathLength")).toBe("100");
    const [arc, gap] = arcs.getAttribute("stroke-dasharray")!.split(" ").map(Number);
    expect((arc! + gap!) * 3).toBeCloseTo(100, 5);
    // No style attribute anywhere: the page's content rules allow none in the first HTML.
    expect(page.querySelector("[style]")).toBeNull();
  });

  it("a paragraph with nothing to hide is whole in the list, with its number and no button", async () => {
    const page = await mount([LONG_A, SHORT]);
    const plain = page.querySelectorAll<HTMLElement>("p.m4Tz")[1]!;
    expect(plain.classList.contains("m4TzPlain")).toBe(true);
    expect(plain.querySelector("button")).toBeNull();
    expect(plain.querySelector(".m4TzBody, .m4TzRing, .m4TzKnots")).toBeNull();
    expect(plain.querySelector(".m4TzFirst")!.textContent).toBe(SHORT);
  });

  it("a press opens a paragraph; one is open at a time; a press on the open one closes it", async () => {
    const page = await mount([LONG_A, SHORT, LONG_B]);
    const list = page.querySelector(".m4TzList")!;
    const heads = [...page.querySelectorAll<HTMLButtonElement>("button.m4TzHead")];
    const state = () => heads.map((head) => `${head.getAttribute("aria-expanded")!}:${String(head.closest(".m4Tz")!.classList.contains("m4TzOpen"))}`);
    expect(list.classList.contains("m4TzHasOpen")).toBe(false);
    await press(heads[0]!);
    expect(state()).toEqual(["true:true", "false:false"]);
    expect(list.classList.contains("m4TzHasOpen")).toBe(true);
    await press(heads[1]!);
    expect(state()).toEqual(["false:false", "true:true"]);
    await press(heads[1]!);
    expect(state()).toEqual(["false:false", "false:false"]);
    expect(list.classList.contains("m4TzHasOpen")).toBe(false);
  });

  it("a new answer starts with nothing open", async () => {
    const page = await mount([LONG_A, LONG_B]);
    await press(page.querySelector<HTMLButtonElement>("button.m4TzHead")!);
    expect(page.querySelector(".m4TzOpen")).not.toBeNull();
    await mount([LONG_B, LONG_A]);
    expect(page.querySelector(".m4TzOpen")).toBeNull();
    expect(page.querySelector(".m4TzHasOpen")).toBeNull();
  });

  it("an answer of short paragraphs is drawn as before: plain paragraphs, no list, no numbers", async () => {
    const page = await mount([SHORT, "A second short paragraph."]);
    expect(page.querySelector(".m4TzList, .m4Tz")).toBeNull();
    expect([...page.querySelectorAll(":scope > p.lead.t2.m4AnswerText[dir='auto']")].map((paragraph) => paragraph.textContent)).toEqual([SHORT, "A second short paragraph."]);
  });
});

const none: TrustCounts = { SURE: 0, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 };
const map = (extra: Partial<V4Map> = {}): V4Map => ({
  runId: "run-1", answerId: "answer-1", answerVersion: 1, question: "Can the great powers agree on rules for AI?", headline: "A narrow agreement is possible.",
  summary: "Even with little trust.", confidence: "", why: [], sections: [], paths: [], points: [], open: [], counts: none, unchecked: 0, wouldChange: null,
  objections: [], storyState: "READY", fallbackText: null, wouldChangeAlt: null, reservation: false, ...extra
});

function card(input: Readonly<{ map: V4Map; mainAnswer?: AnswerMainAnswer }>): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(
    <V4AnswerCard map={input.map} mainAnswer={input.mainAnswer ?? null} answeredAt="2026-12-01T10:00:00.000Z" folded={false} onUnfold={() => {}} catalog={catalog} locale="en" />
  );
  return container;
}

describe("the answer card draws its long paragraphs as teasers", () => {
  const HEADLINE = "A narrow agreement that can be checked is possible, even when trust is thin.";
  const version = (at: number, texts: readonly string[]): AnswerMainAnswer["history"][number] => ({
    version: at, updated_at: `2026-12-0${String(at)}T10:00:00.000Z`, trigger: "PATH_REWRITE", position_ref: "n-1", segments: texts.map((text) => ({ text }))
  });

  it("the answer rewritten after a dig: its headline as before, each long paragraph under it a teaser", () => {
    const current = version(2, [HEADLINE, LONG_A, LONG_B]);
    const page = card({ map: map(), mainAnswer: { current, history: [version(1, [HEADLINE, LONG_B]), current] } });
    const left = page.querySelector(".mp-ansL")!;
    expect(left.querySelector("h2.mp-ansH")!.textContent).toBe(HEADLINE);
    expect([...left.querySelectorAll(".m4TzList > p.m4Tz")].map((item) => item.textContent)).toEqual([LONG_A, LONG_B]);
    expect(left.querySelectorAll("button.m4TzHead[aria-expanded='false']")).toHaveLength(2);
    // The teasers are inside the wrapper that marks the answer as AI text.
    expect(left.querySelector(".m4TzList")!.closest("[data-ai-generated='true']")).not.toBeNull();
    // An earlier version, in its fold, is read whole when someone opens it: plain paragraphs.
    const earlier = page.querySelector(".m4AnswerEarlier")!;
    expect(earlier.textContent).toContain(LONG_B);
    expect(earlier.querySelector(".m4Tz, .m4TzList")).toBeNull();
  });

  it("a rewritten answer with no short first part: every paragraph a teaser, the first in the answer's own ink as before", () => {
    const current = version(2, [LONG_A, LONG_B]);
    const page = card({ map: map(), mainAnswer: { current, history: [current] } });
    const items = [...page.querySelectorAll(".mp-ansL .m4TzList > p.m4Tz")];
    expect(items.map((item) => item.textContent)).toEqual([LONG_A, LONG_B]);
    expect(items[0]!.matches("p.lead.m4AnswerText:not(.t2)")).toBe(true);
    expect(items[1]!.matches("p.lead.t2.m4AnswerText")).toBe(true);
    expect(page.querySelector(".mp-ansL h2.sr")!.textContent).toBe(catalog["v4.mainAnswer.title"]);
  });

  it("the long first answer, when no short one was written: its paragraphs are teasers", () => {
    const page = card({ map: map({ headline: "", summary: "", storyState: "UNAVAILABLE", fallbackText: `${LONG_A}\n\n${LONG_B}\n\n${SHORT}` }) });
    const list = page.querySelector(".mp-ansL .m4AnswerFallback .m4TzList")!;
    expect([...list.querySelectorAll(":scope > p.m4Tz")].map((item) => item.textContent)).toEqual([LONG_A, LONG_B, SHORT]);
    expect(list.querySelectorAll("button.m4TzHead")).toHaveLength(2);
  });

  it("the short answer the story wrote is not cut: a headline and its one paragraph", () => {
    const page = card({ map: map({ summary: LONG_A }) });
    expect(page.querySelector(".m4Tz, .m4TzList")).toBeNull();
    expect(page.querySelector(".mp-ansL p.lead.t2.m4AnswerText")!.textContent).toBe(LONG_A);
  });
});

describe("the teasers' rules in the map's stylesheet", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  const rule = (selector: string): string => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
    const found = new RegExp(`(?:^|[}\\n])[ \\t]*${escaped}\\{([^}]*)\\}`, "u").exec(css);
    expect(found, selector).not.toBeNull();
    return found![1]!;
  };

  it("closed, the rest keeps one line in view (the peek) and unfolds from there; the number is the stylesheet's counter", () => {
    expect(rule(".m4TzBody")).toContain("grid-template-rows:0fr");
    expect(rule(".m4TzOpen > .m4TzBody")).toBe("grid-template-rows:1fr");
    // Clipped, never scrollable (V 2026-12-13): a code's link that brings its source into view must not scroll the words up under the
    // first sentence, which a box cut off with hidden allows; hidden stays first for a browser without clip.
    expect(rule(".m4TzClip")).toBe("display:block;min-height:1lh;overflow:hidden;overflow:clip");
    expect(rule(".m4TzList")).toContain("counter-reset:m4tz");
    expect(rule(".m4TzNum::before")).toContain("content:counter(m4tz,decimal-leading-zero)");
  });

  it("closed, the whole item is the button; open, only its first sentence is, so the text can be selected", () => {
    // Over the faded line as well: its fade lifts it into a layer of its own, so the button's cover is raised above it.
    expect(rule("button.m4TzHead::after")).toBe('content:"";position:absolute;inset:0;z-index:1;border-radius:13px');
    expect(rule(".m4TzOpen > button.m4TzHead::after")).toBe("content:none");
  });

  it("follows the reading direction: the text's indent and the knots by logical sides, the fade turned on a right-to-left paragraph", () => {
    expect(rule(".m4TzRest")).toContain("padding-inline:88px 68px");
    expect(rule(".m4TzKnots")).toContain("inset-inline-start:2px");
    expect(rule(".m4Tz:dir(rtl) .m4TzRest")).toContain("linear-gradient(270deg");
    expect(css).not.toMatch(/\.m4Tz[^{]*\{[^}]*(?:padding|margin)-(?:left|right)\s*:/u);
  });

  it("the paragraphs set aside while one is open stay readable (WCAG 1.4.3), and come back under the hand or the keyboard", () => {
    expect(Number(/opacity:([\d.]+)/u.exec(rule(".m4TzHasOpen > .m4Tz:not(.m4TzOpen)"))![1])).toBeGreaterThanOrEqual(0.62);
    expect(rule(".m4TzHasOpen > .m4Tz:not(.m4TzOpen):is(:hover,:focus-within)")).toBe("opacity:1");
  });

  it("the keyboard's focus is drawn around the whole item", () => {
    expect(rule(".m4Tz:has(> .m4TzHead:focus-visible)")).toBe("outline:2px solid var(--pro);outline-offset:3px");
  });

  it("nothing moves under reduced motion, and paper gets every paragraph whole", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\{[^@]*\.m4TzList :is\(\.m4Tz,\.m4Tz \*\)[^{]*\{transition:none!important\}/u);
    expect(css).toMatch(/@media print\{[^@]*\.m4TzList \.m4TzBody\{grid-template-rows:1fr\}/u);
  });
});

/*
 * V 2026-12-10: a panel's heading that is a whole answer is not set all in heading type. Its first sentence is the heading; the
 * rest stands under it in paragraphs, the long ones as teasers, in the panel's own ink.
 */
describe("a panel's heading that is a whole answer", () => {
  const FIRST = "There is no credible date at which a better future arrives, so do not lean on a calendar.";
  const WHOLE = `${FIRST} ${LONG_A} ${LONG_B}`;
  const draw = (text: string, cut: boolean): HTMLElement => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(<V4PanelHeading text={text} cut={cut} marks={{ "data-ai-generated": "true", lang: "en" }} />);
    return container;
  };

  it("its first sentence is the heading; the rest follows in paragraphs, the long ones teasers, with the AI mark on both", () => {
    const page = draw(WHOLE, true);
    const heading = page.querySelector("h2.q.m4PanelH2[tabindex='-1'][data-ai-generated='true'][lang='en']")!;
    expect(heading.textContent).toBe(FIRST);
    const rest = page.querySelector(".m4PanelTz[data-ai-generated='true'][lang='en']")!;
    const items = [...rest.querySelectorAll("p.m4Tz.m4PanelText")];
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(items.every((item) => item.querySelector("button.m4TzHead[aria-expanded='false']") !== null)).toBe(true);
    expect([heading.textContent, ...items.map((item) => item.textContent)].join(" ")).toBe(WHOLE);
  });

  it("a short heading is the heading, whole, with nothing under it", () => {
    const page = draw("Mostly renewables, plus some nuclear", true);
    expect(page.querySelector("h2.m4PanelH2")!.textContent).toBe("Mostly renewables, plus some nuclear");
    expect(page.querySelector(".m4PanelTz")).toBeNull();
  });

  it("the person's own question is never cut", () => {
    const page = draw(WHOLE, false);
    expect(page.querySelector("h2.m4PanelH2")!.textContent).toBe(WHOLE);
    expect(page.querySelector(".m4PanelTz")).toBeNull();
  });

  it("on a panel the teasers take the panel's ink, not the dark slab's, and the narrow layout at any width", () => {
    const sheet = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(sheet).toMatch(/\.m4PanelTz\{--slab-ink:var\(--ink\);--slab-2:var\(--text-2\);--slab-3:var\(--muted\)/);
    expect(sheet).toMatch(/\.m4PanelTz \.m4TzHead\{grid-template-columns:minmax\(0,1fr\) 32px/);
  });
});

/*
 * V 2026-12-13: the points under a trust word ("Sure for the case named", "Still argued") were printed in full when the word was opened,
 * with their basis lines and sources: too much at once. Each point is now a teaser in the same design, and the codes its words cite its
 * sources by ("[S1-1]") are links to those sources, which open at the quoted words.
 */
describe("the points under a trust word, as teasers", () => {
  const FIRST = "Painted lanes on busy roads added only a handful of riders a day [S1-1]. ";
  const LONG = `${FIRST}Protected lanes, by contrast, drew new riders within the first year in most of the cities counted. `
    + "The studies looked mostly at large cities, so small towns may differ.";
  const SHORT_POINT = "Most riders come back when service is frequent.";
  const point = (id: string, text: string, extra: Partial<V4Point> = {}): V4Point => ({
    id, text, trust: "SURE_FOR_CASE", basis: null, reasons: [], answeredBy: null, asOf: null, ...extra
  });
  const sourced = point("n-lanes", LONG, {
    basis: "LOOKED_UP_AND_AGREED",
    sources: [{ extract_id: "S1-1", quote: "Painted lanes on arterial roads added fewer than ten cyclists a day in most of the cities counted.",
      title: "A made-up count of bike lanes", site: "example.org", link: "https://example.org/made-up-lanes", read_depth: "WHOLE",
      explanation: { text: "A made-up page for the test.", language: "en" }, published_on: "2026-03-01" }] as V4Point["sources"]
  });
  const mountFound = async (points: readonly V4Point[]): Promise<HTMLDivElement> => {
    host ??= document.body.appendChild(document.createElement("div"));
    root ??= createRoot(host);
    await act(async () => root!.render(<PublicFound points={points} level="background" catalog={catalog} locale="en" />));
    return host;
  };

  it("each point is a numbered item: its first sentence, its marks, and the rest closed and out of reach", async () => {
    const page = await mountFound([sourced, point("n-short", SHORT_POINT)]);
    const items = [...page.querySelectorAll<HTMLElement>("[data-public-found] ul.m4TzList.m4TzPoints > li.m4Tz")];
    expect(items.map((item) => item.getAttribute("data-public-point"))).toEqual(["n-lanes", "n-short"]);
    const [long, short] = items;
    const first = long!.querySelector<HTMLElement>(":scope > .m4TzHead > .m4TzFirst[data-ai-generated='true'][dir='auto']")!;
    expect(first.textContent).toBe(FIRST);
    const ring = long!.querySelector<HTMLButtonElement>(":scope > .m4TzHead > button.m4TzGo")!;
    expect(ring.getAttribute("aria-expanded")).toBe("false");
    // The ring is named by the first sentence; the link in it is not inside the button.
    expect(ring.getAttribute("aria-labelledby")).toBe(first.id);
    expect(ring.querySelector("a")).toBeNull();
    const body = long!.querySelector<HTMLElement>(":scope > .m4TzBody")!;
    expect(ring.getAttribute("aria-controls")).toBe(body.id);
    expect(body.hasAttribute("inert")).toBe(true);
    // Two sentences inside, and one mark for what is listed under them (the basis line and the sources).
    expect(long!.querySelectorAll(".m4TzKnots > i")).toHaveLength(3);
    // The words to the letter, first sentence and rest.
    expect(`${first.textContent ?? ""}${body.querySelector(".m4TzWords")!.textContent ?? ""}`).toBe(LONG);
    expect(body.querySelector(".m4TzMore [data-public-basis]")!.textContent).toBe(catalog["v4.basis.LOOKED_UP_AND_AGREED"]);
    // A point with nothing more to show is its number and its words.
    expect(short!.classList.contains("m4TzPlain")).toBe(true);
    expect(short!.querySelector("button, .m4TzBody")).toBeNull();
    expect(short!.querySelector(".m4TzFirst")!.textContent).toBe(SHORT_POINT);
  });

  it("the ring opens a point and lets the keyboard into it; one point is open at a time", async () => {
    const other = point("n-other", `${LONG} One more sentence to make it two.`);
    const page = await mountFound([sourced, other]);
    const rings = [...page.querySelectorAll<HTMLButtonElement>("button.m4TzGo")];
    await press(rings[0]!);
    const open = (): boolean[] => rings.map((ring) => ring.closest(".m4Tz")!.classList.contains("m4TzOpen"));
    expect(open()).toEqual([true, false]);
    expect(rings[0]!.getAttribute("aria-expanded")).toBe("true");
    expect(rings[0]!.closest(".m4Tz")!.querySelector(".m4TzBody")!.hasAttribute("inert")).toBe(false);
    expect(page.querySelector(".m4TzPoints")!.classList.contains("m4TzHasOpen")).toBe(true);
    await press(rings[1]!);
    expect(open()).toEqual([false, true]);
    await press(rings[1]!);
    expect(open()).toEqual([false, false]);
  });

  it("a code in the words is a link to its source: pressed on a closed point, the point and its sources open and focus lands on the source", async () => {
    const page = await mountFound([sourced]);
    const link = page.querySelector<HTMLAnchorElement>(".m4TzFirst a[data-source-code-link]")!;
    expect(link.textContent).toBe("S1-1");
    const id = sourceItemId("pp-n-lanes", "S1-1");
    expect(link.getAttribute("href")).toBe(`#${id}`);
    const card = page.querySelector<HTMLElement>(`#${id}`)!;
    expect(card.getAttribute("data-source-code")).toBe("S1-1");
    // The card shows the code the words cite, and its link opens the page at the quoted words.
    expect(card.querySelector("[data-public-source-code]")!.textContent).toBe("S1-1");
    expect(card.querySelector("a")!.getAttribute("href")).toMatch(/^https:\/\/example\.org\/made-up-lanes#:~:text=Painted%20lanes/);
    await act(async () => { link.click(); await new Promise((done) => setTimeout(done, 10)); });
    expect(link.closest(".m4Tz")!.classList.contains("m4TzOpen")).toBe(true);
    expect(card.closest(".fold")!.classList.contains("open")).toBe(true);
    expect(document.activeElement).toBe(card);
  });
});
