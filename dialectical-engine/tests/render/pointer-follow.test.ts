// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followPointer } from "../../apps/ui/components/ui/pointer.mjs";

/*
 * A card is told where the pointer is (components/ui/pointer.mjs) once a frame, however often the pointer moved, and
 * is measured only when something says it may have moved: the pointer went to another card, the page scrolled or
 * changed size, or a quarter of a second passed. (2 Dec 2026: measuring on every move made the browser work out every
 * waiting style each time, and the threads' width, set from --mx, laid the card out on every frame.)
 * jsdom lays nothing out, so the card's place is given; frames are run by hand.
 */
type Frame = (now: number) => void;
let frames: Frame[] = [];
let stop: () => void = () => undefined;

function card(left: number, top: number, width: number, height: number, laidOut = width): { el: HTMLElement; measured: () => number } {
  const el = document.createElement("div");
  el.className = "card";
  el.appendChild(document.createElement("span"));
  let measured = 0;
  el.getBoundingClientRect = () => { measured += 1; return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) } as DOMRect; };
  Object.defineProperty(el, "offsetWidth", { value: laidOut });
  Object.defineProperty(el, "clientWidth", { value: laidOut - 2 }); // a 1px border each side
  document.body.appendChild(el);
  return { el, measured: () => measured };
}
const moveOver = (el: Element, x: number, y: number): void => {
  el.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: x, clientY: y }));
};
const runFrame = (now: number): void => {
  const due = frames; frames = [];
  for (const frame of due) frame(now);
};
const read = (el: HTMLElement, name: string): string => el.style.getPropertyValue(name);

beforeEach(() => {
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (frame: Frame) => { frames.push(frame); return frames.length; });
  vi.stubGlobal("cancelAnimationFrame", () => { frames = []; });
  stop = followPointer(document, ".card, [data-light]");
});
afterEach(() => {
  stop();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("a card is told where the pointer is", () => {
  it("once a frame, with the last place the pointer had", () => {
    const { el } = card(100, 50, 400, 200);
    moveOver(el.firstElementChild!, 150, 60);
    moveOver(el.firstElementChild!, 220, 90);
    moveOver(el.firstElementChild!, 300, 100);
    expect(read(el, "--mx")).toBe(""); // nothing is written between frames
    expect(frames).toHaveLength(1);
    runFrame(16);
    expect(read(el, "--mx")).toBe("200px");
    expect(read(el, "--my")).toBe("50px");
    expect(read(el, "--px")).toBe("0.00");
    expect(read(el, "--py")).toBe("-0.50");
  });

  it("with the two threads' lengths as shares of half the card, so they meet at the pointer", () => {
    const { el } = card(100, 50, 400, 200);
    // half the card's inner width less the gap: 398 / 2 - 26 = 173
    moveOver(el, 300, 100);
    runFrame(16);
    expect(read(el, "--tl")).toBe((174 / 173).toFixed(3)); // blue ends 6px before the pointer: 200 - 26 = 174 long
    expect(read(el, "--tr")).toBe((172 / 173).toFixed(3)); // orange starts 6px after it: 398 - 200 - 26 = 172 long
    moveOver(el, 110, 100); // 10px in: no room for the blue thread, the orange one runs nearly the whole edge
    runFrame(32);
    expect(read(el, "--tl")).toBe("0.000");
    expect(read(el, "--tr")).toBe((362 / 173).toFixed(3));
  });

  it("and is measured once, then only when something may have moved it", () => {
    const { el, measured } = card(100, 50, 400, 200);
    for (let i = 0; i < 10; i += 1) { moveOver(el, 150 + i * 10, 100); runFrame(16 + i * 16); }
    expect(measured()).toBe(1);
    // the page scrolled: what is under the pointer moved
    document.dispatchEvent(new Event("scroll"));
    moveOver(el, 300, 100); runFrame(200);
    expect(measured()).toBe(2);
    // the window changed size
    window.dispatchEvent(new Event("resize"));
    moveOver(el, 300, 100); runFrame(216);
    expect(measured()).toBe(3);
    // a quarter of a second without either
    moveOver(el, 300, 100); runFrame(232);
    expect(measured()).toBe(3);
    moveOver(el, 300, 100); runFrame(232 + 251);
    expect(measured()).toBe(4);
  });

  it("each card by its own place", () => {
    const one = card(0, 0, 200, 100), two = card(300, 0, 200, 100);
    moveOver(one.el, 50, 50); runFrame(16);
    moveOver(two.el, 350, 50); runFrame(32);
    expect(read(one.el, "--mx")).toBe("50px");
    expect(read(two.el, "--mx")).toBe("50px");
    expect(two.measured()).toBe(1);
  });

  it("a card drawn at another size than it is laid out at (leaning, or scaled) is told in its own pixels", () => {
    const { el } = card(100, 50, 400, 200, 200); // drawn at twice its laid-out size
    moveOver(el, 300, 150); runFrame(16);
    expect(read(el, "--mx")).toBe("100px");
    expect(read(el, "--my")).toBe("50px");
  });

  it("nothing outside a card is written to, and nothing after it stops", () => {
    const { el } = card(100, 50, 400, 200);
    moveOver(document.body, 10, 10);
    expect(frames).toHaveLength(0);
    stop();
    moveOver(el, 300, 100);
    expect(frames).toHaveLength(0);
    expect(read(el, "--mx")).toBe("");
  });
});
