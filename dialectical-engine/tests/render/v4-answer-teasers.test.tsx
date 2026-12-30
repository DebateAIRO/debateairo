// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AnswerMainAnswer } from "../../packages/contract/src/index.js";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { INDEX_MEDIA, V4AnswerSections, V4AnswerTeasers, V4PanelHeading } from "../../apps/ui/components/v4/V4AnswerTeasers.js";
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
  vi.unstubAllGlobals();
});

/** An item's own words: what a screen reader reads and what the answer says, without the copies drawn only for the eye. */
function wordsOf(item: Element): string {
  const copy = item.cloneNode(true) as Element;
  for (const drawn of copy.querySelectorAll("[aria-hidden='true']")) drawn.remove();
  return copy.textContent ?? "";
}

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

/*
 * V 2026-12-18 (draft A, "Index and page"): on a computer the numbered list left half the card empty and made the page long. From
 * 1180 px the same paragraphs are an index on the left and one page on the right: a press shows a paragraph in place, and nothing
 * under it moves. Narrower windows (a phone, a tablet), paper and the map's panel keep the list. The markup is the same for both: the
 * stylesheet lays it out, so the first HTML is right at any width.
 */
describe("the answer's paragraphs as an index and a page", () => {
  const FIRST_A = "A realistic place to start is a narrow agreement: reporting serious incidents that involve advanced models.";
  const FIRST_B = "Thresholds that can be measured are more useful than dates on a calendar, but they are not enough alone.";
  async function mountIndex(paragraphs: readonly string[]): Promise<HTMLDivElement> {
    host ??= document.body.appendChild(document.createElement("div"));
    root ??= createRoot(host);
    await act(async () => root!.render(<V4AnswerTeasers paragraphs={paragraphs} className={() => "lead t2 m4AnswerText"} index />));
    return host;
  }
  /** A window as wide as the index asks for (jsdom has no matchMedia of its own). */
  const wide = (matches = true): void => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: matches && query === INDEX_MEDIA, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
  };
  const shown = (page: Element): string => page.querySelector(".m4Ix")!.getAttribute("data-at")!;
  const expanded = (page: Element): string[] => [...page.querySelectorAll(".m4Tz > button.m4TzHead, .m4IxPick")].map((button) => button.getAttribute("aria-expanded")!);

  it("the same list, marked as an index: every paragraph to the letter, and a page for each with its first sentence drawn again for the eye", async () => {
    const page = await mountIndex([LONG_A, SHORT, LONG_B]);
    const list = page.querySelector(".m4TzList.m4Ix")!;
    expect(list.getAttribute("data-n")).toBe("3");
    expect(list.getAttribute("data-at")).toBe("0");
    const items = [...list.querySelectorAll<HTMLElement>(":scope > p.m4Tz")];
    expect(items.every((item) => item.matches("p.lead.t2.m4AnswerText[dir='auto']"))).toBe(true);
    expect(items.map(wordsOf)).toEqual([LONG_A, SHORT, LONG_B]);
    // The page shows the first sentence again, in its own type: a copy for the eye, never read twice.
    expect(items.map((item) => item.querySelector(".m4TzBody .m4IxFirst[aria-hidden='true']")!.textContent)).toEqual([FIRST_A, SHORT, FIRST_B]);
    expect(items.map((item) => item.classList.contains("m4IxOn"))).toEqual([true, false, false]);
    // Each button says which page it shows.
    const head = items[0]!.querySelector<HTMLButtonElement>(":scope > button.m4TzHead")!;
    expect(head.getAttribute("aria-controls")).toBe(items[0]!.querySelector(".m4TzBody")!.id);
    // The numbers stay the stylesheet's, and nothing carries a style attribute.
    expect(page.querySelector("[style]")).toBeNull();
  });

  it("a paragraph with nothing to hide has a page too: in the index its row is cut to two lines, so a button named by its words shows it", async () => {
    const page = await mountIndex([LONG_A, SHORT]);
    const plain = page.querySelectorAll<HTMLElement>("p.m4Tz")[1]!;
    expect(plain.classList.contains("m4TzPlain")).toBe(true);
    const pick = plain.querySelector<HTMLButtonElement>(".m4TzHead > button.m4IxPick")!;
    expect(pick.type).toBe("button");
    expect(pick.textContent).toBe("");
    expect(document.getElementById(pick.getAttribute("aria-labelledby")!)!.textContent).toBe(SHORT);
    expect(pick.getAttribute("aria-controls")).toBe(plain.querySelector(".m4TzBody")!.id);
  });

  it("the foot of the page goes to the next paragraph: a button named by that paragraph's first sentence, with its number", async () => {
    const page = await mountIndex([LONG_A, LONG_B]);
    const next = page.querySelector<HTMLButtonElement>(".m4Ix > button.m4IxNext")!;
    expect(next.type).toBe("button");
    expect(document.getElementById(next.getAttribute("aria-labelledby")!)!.textContent).toBe(FIRST_B);
    // What it draws is for the eye: its name is the sentence itself, once.
    expect(wordsOf(next)).toBe("");
    expect(next.querySelector(".m4IxNextNum")!.textContent).toBe("02");
    expect(next.querySelector(".m4IxNextWords")!.textContent).toBe(FIRST_B);
  });

  it("on a narrow window it is the list it always was: nothing open, a press opens, a press on the open one closes", async () => {
    const page = await mountIndex([LONG_A, SHORT, LONG_B]);
    const heads = [...page.querySelectorAll<HTMLButtonElement>("button.m4TzHead")];
    const open = (): boolean[] => heads.map((head) => head.closest(".m4Tz")!.classList.contains("m4TzOpen"));
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["false", "false"]);
    expect(page.querySelector(".m4TzHasOpen")).toBeNull();
    await press(heads[1]!);
    expect(open()).toEqual([false, true]);
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
    expect(page.querySelector(".m4Ix")!.classList.contains("m4TzHasOpen")).toBe(true);
    await press(heads[1]!);
    expect(open()).toEqual([false, false]);
  });

  it("on a wide window the first paragraph is shown from the start, and a press shows another in its place", async () => {
    wide();
    const page = await mountIndex([LONG_A, SHORT, LONG_B]);
    expect(shown(page)).toBe("0");
    expect(expanded(page)).toEqual(["true", "false", "false"]);
    const heads = [...page.querySelectorAll<HTMLButtonElement>(".m4Tz > button.m4TzHead")];
    await press(heads[1]!);
    expect(shown(page)).toBe("2");
    expect(expanded(page)).toEqual(["false", "false", "true"]);
    expect([...page.querySelectorAll(".m4Tz")].map((item) => item.classList.contains("m4IxOn"))).toEqual([false, false, true]);
    // The last paragraph is marked, for the corner where its row meets the page.
    expect(page.querySelector(".m4Ix")!.hasAttribute("data-last")).toBe(true);
    // A press on the one shown keeps it: a page is always shown.
    await press(heads[1]!);
    expect(shown(page)).toBe("2");
    // The short paragraph's button shows its page.
    await press(page.querySelector<HTMLButtonElement>(".m4IxPick")!);
    expect(shown(page)).toBe("1");
    expect(expanded(page)).toEqual(["false", "true", "false"]);
    expect(page.querySelector(".m4Ix")!.hasAttribute("data-last")).toBe(false);
  });

  it("the foot's button walks through the paragraphs, and from the last one back to the first", async () => {
    wide();
    const page = await mountIndex([LONG_A, SHORT, LONG_B]);
    const next = page.querySelector<HTMLButtonElement>(".m4IxNext")!;
    const number = (): string => next.querySelector(".m4IxNextNum")!.textContent ?? "";
    expect(number()).toBe("02");
    await press(next);
    expect(shown(page)).toBe("1");
    expect(number()).toBe("03");
    await press(next);
    expect(shown(page)).toBe("2");
    expect(number()).toBe("01");
    expect(next.classList.contains("m4IxNextBack")).toBe(true);
    await press(next);
    expect(shown(page)).toBe("0");
    expect(next.classList.contains("m4IxNextBack")).toBe(false);
  });

  it("a short page is marked, so the stylesheet sets it larger and it fills the page the longest one needs", async () => {
    const page = await mountIndex([LONG_A, SHORT, `${LONG_A} ${LONG_B} ${LONG_A}`]);
    expect([...page.querySelectorAll(".m4TzBody")].map((body) => body.classList.contains("m4IxShort"))).toEqual([true, true, false]);
  });

  it("an index needs two paragraphs and holds at most eight: one paragraph, or more than eight, is the list as before", async () => {
    for (const paragraphs of [[LONG_A], Array.from({ length: 9 }, () => LONG_B)]) {
      const page = await mountIndex(paragraphs);
      expect(page.querySelector(".m4Ix, .m4IxNext, .m4IxFirst, .m4IxPick")).toBeNull();
      expect(page.querySelectorAll(".m4TzList > p.m4Tz")).toHaveLength(paragraphs.length);
    }
    const short = await mountIndex([SHORT, "A second short paragraph."]);
    expect(short.querySelector(".m4TzList, .m4Tz")).toBeNull();
  });

  it("without the index (the map's panel) nothing of it is drawn", async () => {
    const page = await mount([LONG_A, SHORT, LONG_B]);
    expect(page.querySelector(".m4Ix, .m4IxNext, .m4IxFirst, .m4IxPick, [data-n], [data-at]")).toBeNull();
  });
});

describe("the index's rules in the map's stylesheet", () => {
  const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
  const at = css.indexOf("@media screen and (min-width:1180px){");
  const wideRules = css.slice(at, css.indexOf("\n}", at));
  const narrow = css.slice(0, at) + css.slice(at + wideRules.length);

  it("is laid out from the width the script reads, on a screen only: paper and narrower windows keep the list", () => {
    expect(at).toBeGreaterThan(-1);
    expect(INDEX_MEDIA).toBe("(min-width:1180px)");
    // The card itself goes to one column under the same width.
    expect(css).toContain("@media (max-width:1179px){.mp-cols{grid-template-columns:minmax(0,1fr)}.mp-ans{grid-template-columns:minmax(0,1fr)}");
    expect(wideRules).toContain(".m4Ix{");
    // A paragraph lends its row and its page to the index; having no box it is not counted, so its row counts for the number.
    expect(wideRules).toMatch(/\.m4Ix > \.m4Tz\{display:contents;counter-increment:none\}/u);
    expect(wideRules).toMatch(/\.m4Ix > \.m4Tz \.m4TzHead\{counter-increment:m4tz;/u);
    // Outside it the index draws nothing of its own.
    expect(narrow).toContain(".m4IxFirst,.m4IxPick,.m4IxNext{display:none}");
    expect(narrow).toContain(".m4Ix > .m4TzPlain > .m4TzBody{display:none}");
    expect(narrow).not.toMatch(/\.m4Ix[^{]*\{[^}]*display:(?:grid|contents)/u);
  });

  it("holds as many rows as the script allows, and the mark behind the row shown follows it", () => {
    for (let count = 2; count <= 8; count += 1) expect(wideRules).toContain(`.m4Ix[data-n="${String(count)}"]{--n:${String(count)}}`);
    for (let row = 1; row <= 7; row += 1) expect(wideRules).toContain(`.m4Ix[data-at="${String(row)}"]{--at:${String(row)}}`);
    expect(wideRules).toMatch(/\.m4Ix::before\{[^}]*transform:translateY\(calc\(var\(--at,0\) \* 100%\)\)/u);
  });

  it("every page lies in the same place, so the card keeps the height of its longest page; the ones not shown stay in the page for a screen reader", () => {
    expect(wideRules).toMatch(/\.m4Ix > \.m4Tz > \.m4TzBody\{[^}]*grid-column:2;grid-row:1 \/ -1[^}]*opacity:0/u);
    expect(wideRules).toMatch(/\.m4Ix > \.m4IxOn > \.m4TzBody\{[^}]*opacity:1/u);
    expect(wideRules).not.toMatch(/\.m4TzBody\{[^}]*(?:display:none|visibility:hidden)/u);
  });

  it("the keyboard's focus is drawn on the row itself, which has a box here (the paragraph has none)", () => {
    expect(wideRules).toMatch(/\.m4Ix > \.m4Tz button\.m4TzHead:focus-visible\{outline:2px solid var\(--pro\)/u);
  });

  it("the card gives the index its whole width: how sure moves up beside the headline, and what stood beside the list follows the index", () => {
    expect(wideRules).toMatch(/\.mp-ans:has\(> \.mp-ansL \.m4Ix\) > \.mp-ansL\{display:contents\}/u);
    expect(wideRules).toMatch(/\.mp-ans:has\(> \.mp-ansL \.m4Ix\) \.m4Ix\{grid-column:1 \/ -1/u);
    expect(wideRules).toMatch(/\.mp-ans:has\(> \.mp-ansL \.m4Ix\) \.mp-ansAfter\{grid-column:1 \/ -1;grid-row:9/u);
    // A note the answer's words bring with them stays under the index, and no rule after :has() ends in "any child".
    expect(wideRules).toMatch(/\.mp-ans:has\(> \.mp-ansL \.m4Ix\) > \.mp-ansL > \.m4AnswerNote\{grid-column:1 \/ -1;grid-row:4/u);
    expect(wideRules).not.toMatch(/:has\([^{]*\*\)?\s*\{/u);
    expect(wideRules).toMatch(/\.mp-ans:has\(> \.mp-ansL \.m4Ix\):has\(\.mp-ansH\) \.mp-ansSure\{grid-column:2;grid-row:1 \/ span 2/u);
    // With no headline there is nothing for how sure to stand beside: the index comes first, and the right column is a strip under it.
    expect(wideRules).toMatch(/\.mp-ans:has\(> \.mp-ansL \.m4Ix\):not\(:has\(\.mp-ansH\)\) > \.mp-ansR\{grid-column:1 \/ -1;grid-row:10;display:grid;grid-auto-flow:column/u);
    // Anywhere else the new boxes are not there for the layout: their parts are rows of the old columns.
    expect(narrow).toContain(".mp-ansSure,.mp-ansAfter,.mp-ansChange,.mp-ansNotes{display:contents}");
  });

  it("follows the reading direction and moves nothing under reduced motion", () => {
    expect(css).not.toMatch(/\.m4Ix[^{]*\{[^}]*(?:padding|margin|border)-(?:left|right)[\s:-]/u);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\{[^@]*\.m4Ix::before[^{]*\{transition:none!important\}/u);
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\{[^@]*\.m4Ix :is\(\.m4IxFirst,\.m4TzRest\)\{animation:none!important\}/u);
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
    expect([...left.querySelectorAll(".m4TzList > p.m4Tz")].map(wordsOf)).toEqual([LONG_A, LONG_B]);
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
    expect(items.map(wordsOf)).toEqual([LONG_A, LONG_B]);
    expect(items[0]!.matches("p.lead.m4AnswerText:not(.t2)")).toBe(true);
    expect(items[1]!.matches("p.lead.t2.m4AnswerText")).toBe(true);
    expect(page.querySelector(".mp-ansL h2.sr")!.textContent).toBe(catalog["v4.mainAnswer.title"]);
  });

  it("the long first answer, when no short one was written: its paragraphs are teasers", () => {
    const page = card({ map: map({ headline: "", summary: "", storyState: "UNAVAILABLE", fallbackText: `${LONG_A}\n\n${LONG_B}\n\n${SHORT}` }) });
    const list = page.querySelector(".mp-ansL .m4AnswerFallback .m4TzList")!;
    expect([...list.querySelectorAll(":scope > p.m4Tz")].map(wordsOf)).toEqual([LONG_A, LONG_B, SHORT]);
    expect(list.querySelectorAll("button.m4TzHead")).toHaveLength(2);
  });

  it("V 2026-12-18: on the card the paragraphs are an index and a page; how sure, what would change it, the notes and what stands after the answer have boxes of their own", () => {
    const current = { ...version(2, [HEADLINE, LONG_A, LONG_B]), moved: "The answer now names who does the checking." };
    const page = card({ map: map({ wouldChange: "A cheap way to check would change it." }), mainAnswer: { current, history: [current] } });
    expect(page.querySelector(".mp-ansL .m4TzList.m4Ix[data-n='2'][data-at='0']")).not.toBeNull();
    // How sure moves up beside the headline on a wide window: it is one box, and the rest of that column two more.
    const right = page.querySelector(".mp-ansR")!;
    expect([...right.children].map((child) => child.className)).toEqual(["mp-ansSure", "mp-ansChange", "mp-ansNotes"]);
    expect(right.querySelector(":scope > .mp-ansSure .m4AnswerSure")).not.toBeNull();
    expect(right.querySelector(":scope > .mp-ansSure .key")).not.toBeNull();
    expect(right.querySelector(":scope > .mp-ansChange > .m4AnswerWouldChange")).not.toBeNull();
    expect(right.querySelector(":scope > .mp-ansNotes > .m4AnswerNote")).not.toBeNull();
    // What stands after the answer's words on the left (what changed, "being rewritten", "Read the whole answer").
    expect(page.querySelector(".mp-ansL > .mp-ansAfter > .m4AnswerMoved")).not.toBeNull();
  });

  it("a card with nothing after the answer keeps those boxes empty, so the stylesheet can drop them", () => {
    const current = version(2, [HEADLINE, LONG_A, LONG_B]);
    const page = card({ map: map(), mainAnswer: { current, history: [current] } });
    expect(page.querySelector(".mp-ansL > .mp-ansAfter")!.childNodes).toHaveLength(0);
  });

  it("V 2026-12-28: the story's short answer shows its first sentence, alone and with no list around it to count; the rest opens in place", () => {
    const page = card({ map: map({ summary: LONG_A }) });
    const short = page.querySelector(".mp-ansL .m4ShortAnswer")!;
    expect(short.closest("[data-ai-generated='true']")).not.toBeNull();
    const items = [...short.querySelectorAll("p.lead.t2.m4AnswerText.m4Tz")];
    expect(items.map(wordsOf)).toEqual([LONG_A]);
    const head = items[0]!.querySelector("button.m4TzHead")!;
    expect(head.textContent).toBe("A realistic place to start is a narrow agreement: reporting serious incidents that involve advanced models.");
    expect(head.getAttribute("aria-expanded")).toBe("false");
    // One paragraph is never an index: the card keeps its two columns.
    expect(page.querySelector(".m4Ix")).toBeNull();
  });

  it("a short answer with nothing worth hiding is the plain paragraph it was", () => {
    const page = card({ map: map({ summary: SHORT }) });
    expect(page.querySelector(".m4Tz, .m4TzList")).toBeNull();
    expect(page.querySelector(".mp-ansL p.lead.t2.m4AnswerText")!.textContent).toBe(SHORT);
  });
});

describe("V 2026-12-28: \"Read the whole answer\" opens an index and a page", () => {
  const titled = [{ title: "Where to start", paragraphs: [LONG_A, SHORT] }, { title: "Where it is weaker", paragraphs: [LONG_B] }];
  const whole = (sections: V4Map["sections"]): HTMLElement => card({ map: map({ sections }) }).querySelector<HTMLElement>(".m4AnswerMoreBody")!;

  it("each section is a row named by its title, a heading; its paragraphs are its page, whole and in order", () => {
    const list = whole(titled).querySelector(".m4TzList.m4Ix[data-n='2'][data-at='0']")!;
    const items = [...list.querySelectorAll(":scope > div.m4TzSection")];
    expect(items.map((item) => item.querySelector("h3 > button.m4TzHead")!.textContent)).toEqual(["Where to start", "Where it is weaker"]);
    expect(items.map((item) => [...item.querySelectorAll(".m4TzRest > p")].map((one) => one.textContent))).toEqual([[LONG_A, SHORT], [LONG_B]]);
    // The title set again on its page is for the eye only, so a screen reader hears it once.
    expect(items.map(wordsOf)).toEqual([`Where to start${LONG_A}${SHORT}`, `Where it is weaker${LONG_B}`]);
    // One mark for each paragraph inside.
    expect(items.map((item) => item.querySelectorAll(".m4TzKnots > i").length)).toEqual([2, 1]);
    expect(list.querySelector(".m4IxNextWords")!.textContent).toBe("Where it is weaker");
  });

  it("a press shows another section's page, and the foot walks on from it", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === INDEX_MEDIA, addEventListener: () => {}, removeEventListener: () => {} }));
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(<V4AnswerSections sections={titled} className="t2" />));
    const heads = [...host.querySelectorAll<HTMLButtonElement>("button.m4TzHead")];
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["true", "false"]);
    await press(heads[1]!);
    expect(heads.map((head) => head.getAttribute("aria-expanded"))).toEqual(["false", "true"]);
    await press(host.querySelector<HTMLButtonElement>(".m4IxNext")!);
    expect(host.querySelector(".m4Ix")!.getAttribute("data-at")).toBe("0");
  });

  it("with no titles (a public page's whole answer) the index is of its paragraphs", () => {
    const body = whole([{ title: "", paragraphs: [LONG_A, LONG_B] }]);
    expect([...body.querySelectorAll(".m4Ix > p.m4Tz")].map(wordsOf)).toEqual([LONG_A, LONG_B]);
    expect(body.querySelector("h3")).toBeNull();
  });

  it("sections that make no index keep their headings, and no word is lost", () => {
    const nine = Array.from({ length: 9 }, (_, at) => ({ title: `Part ${String(at)}`, paragraphs: [LONG_A] }));
    expect(whole(nine).querySelectorAll("h3.m4AnswerSectionTitle")).toHaveLength(9);
    const mixed = whole([{ title: "", paragraphs: [SHORT] }, titled[1]!]);
    expect(mixed.querySelector(".m4Ix")).toBeNull();
    expect(wordsOf(mixed)).toBe(`${SHORT}Where it is weaker${LONG_B}`);
  });

  it("stands between the card's two columns, so opening it moves neither, and does not take the card's layout for a rewritten answer's", () => {
    const page = card({ map: map({ sections: titled }) });
    expect([...page.querySelector(".mp-ans")!.children].map((child) => child.className)).toEqual(["mp-ansL", "mp-ansWhole", "mp-ansR"]);
    expect(page.querySelector(".mp-ansL .m4Ix")).toBeNull();
    // On a wide window how sure stays beside the short answer, and the fold takes the row under both.
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    expect(css).toContain("@media (min-width:1180px){.mp-ansWhole{grid-row:2}.mp-ansWhole + .mp-ansR{grid-column:2;grid-row:1}}");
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
    expect(rule(".m4TzOpen button.m4TzHead::after")).toBe("content:none");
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
    expect(rule(".m4Tz:has(button.m4TzHead:focus-visible)")).toBe("outline:2px solid var(--pro);outline-offset:3px");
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
