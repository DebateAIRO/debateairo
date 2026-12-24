// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepReadingPlace } from "../../apps/ui/lib/v4/readingPlace.js";

/*
 * What a person reads stays where it is on the screen while the page is drawn again. jsdom lays nothing out, so each piece says its own place:
 * `data-at`, from the top of the part that scrolls it, less how far that part is scrolled.
 */
let scrolled = 0;
const partOf = (element: Element): HTMLElement | null => element.parentElement?.closest<HTMLElement>("[data-scrolls]") ?? null;
function topOf(element: Element): number {
  if (element === document.documentElement || element === document.body) return -scrolled;
  const part = partOf(element);
  const at = Number((element as HTMLElement).dataset.at ?? 0);
  return part === null ? at - scrolled : topOf(part) + at - part.scrollTop;
}
const put = (html: string): void => { document.body.innerHTML = html; };
const at = (id: string): number => topOf(document.getElementById(id)!);

beforeEach(() => {
  vi.useFakeTimers();
  scrolled = 1_000;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = topOf(this);
    const height = (this as HTMLElement).dataset?.hidden === undefined ? 20 : 0;
    return { top, bottom: top + height, height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) };
  });
  vi.stubGlobal("scrollBy", ({ top }: ScrollToOptions) => { scrolled += top!; });
  Element.prototype.scrollBy = function (this: Element, options?: ScrollToOptions | number) { this.scrollTop += (options as ScrollToOptions).top!; };
});
afterEach(() => {
  vi.runAllTimers();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
/** Everything from `from` on moves down by `by`, as when something is put in above it. */
const push = (from: number, by: number): void => {
  for (const element of document.querySelectorAll<HTMLElement>("[data-at]")) {
    if (Number(element.dataset.at) >= from && partOf(element) === null) element.dataset.at = String(Number(element.dataset.at) + by);
  }
};

describe("the reading place", () => {
  it("something new above: the first piece in view stands where it stood", () => {
    put('<p id="above" data-at="900">a</p><p id="read" data-at="1100">b</p><p id="next" data-at="1300">c</p>');
    keepReadingPlace(() => push(900, 240));
    expect(at("read")).toBe(100);
  });
  it("something new under what is read moves nothing", () => {
    put('<p id="read" data-at="1100">b</p><p id="next" data-at="1300">c</p>');
    keepReadingPlace(() => push(1300, 240));
    expect(scrolled).toBe(1_000);
  });
  it("the piece that has focus is what stands still, and one that went, or now says something else, is passed over", () => {
    put('<p id="read" data-at="1100">b</p><textarea id="box" data-at="1400"></textarea>');
    document.getElementById("box")!.focus();
    keepReadingPlace(() => push(1200, 240));
    expect(at("box")).toBe(400);
    (document.activeElement as HTMLElement).blur();
    scrolled = 1_000;
    put('<p id="gone" data-at="1010">x</p><p id="other" data-at="1050">y</p><p id="read" data-at="1100">b</p>');
    keepReadingPlace(() => {
      document.getElementById("gone")!.remove();
      document.getElementById("other")!.textContent = "new words";
      push(1100, 70);
    });
    expect(at("read")).toBe(100);
  });
  it("what is pinned to the window says nothing of the place", () => {
    put('<div style="position: sticky"><p id="bar" data-at="1005">bar</p></div><p id="read" data-at="1100">b</p>');
    keepReadingPlace(() => push(1100, 240));
    expect(at("read")).toBe(100);
  });
  it("a part that scrolls by itself keeps its own place, wherever it now stands", () => {
    put('<p id="read" data-at="1100">b</p><div id="part" data-scrolls style="overflow-y: auto" data-at="1200"><p id="in" data-at="350">c</p></div>');
    const part = document.getElementById("part")!;
    Object.defineProperties(part, { scrollHeight: { value: 2_000 }, clientHeight: { value: 400 } });
    part.scrollTop = 300;
    keepReadingPlace(() => {
      push(1100, 60);
      document.getElementById("in")!.dataset.at = "450";
    });
    expect(at("read")).toBe(100);
    expect(at("in") - topOf(part)).toBe(50);
  });
  it("a drawing that takes the person somewhere is not undone", () => {
    put('<p id="read" data-at="1100">b</p><h2 id="there" tabindex="-1" data-at="1500">c</h2>');
    keepReadingPlace(() => {
      push(1100, 240);
      document.getElementById("there")!.focus();
    });
    expect(scrolled).toBe(1_000);
  });
  it("the browser's own way of keeping the place is off meanwhile, and on again after", () => {
    put('<p id="read" data-at="1100">b</p>');
    const way = (): string => document.documentElement.style.getPropertyValue("overflow-anchor");
    keepReadingPlace(() => { expect(way()).toBe("none"); });
    expect(way()).toBe("none");
    vi.runAllTimers();
    expect(way()).toBe("");
    expect(() => keepReadingPlace(() => { throw new Error("no"); })).toThrow("no");
    vi.runAllTimers();
    expect(way()).toBe("");
  });
});
