// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startThreads } from "../../apps/ui/components/ui/threads.mjs";

/*
 * The threads go on when the page around them changes size (11 Dec 2026: the owner saw the animation start over
 * whenever a part of the page loaded in). Seen in a painted browser on the ask page: typing a question made the stage
 * 20 px shorter, and the engine wiped its canvas (a canvas given a new size is blank) and threw every thread to a new
 * random place, because the number of threads follows the stage's area and any change of that number seeded them all
 * again. A part that loads in, a note that opens, a map that arrives: each one did it.
 *
 * Now a change of size keeps the picture (it is drawn back onto the resized canvas) and keeps every thread where it
 * is: only the few threads the new area adds or drops come or go.
 *
 * jsdom draws nothing, so the engine runs here on a canvas that writes down each thread's stroke and each picture
 * drawn back.
 */

type Segment = { from: string; to: string };

const rect = ([left, top, width, height]: readonly number[]) =>
  ({ left, top, width, height, right: left! + width!, bottom: top! + height!, x: left, y: top, toJSON() { return this; } }) as DOMRect;

let hostBox: readonly number[] = [0, 0, 1024, 994];
let mapBox: readonly number[] = [600, 200, 380, 300];
let segments: Segment[] = [];
let drawnBack: { width: number; height: number }[] = [];
let frameFn: ((t: number) => void) | null = null;
let now = 0;
let resized: () => void = () => {};

const at = (x: number, y: number) => `${x.toFixed(3)},${y.toFixed(3)}`;

/** A canvas that draws nothing and writes down every thread's stroke, and every picture drawn onto it. */
function paper() {
  let from = "";
  return {
    globalCompositeOperation: "source-over", shadowBlur: 0, shadowColor: "", lineWidth: 1, lineCap: "butt", strokeStyle: "", fillStyle: "",
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, arc() {}, stroke() {},
    moveTo(x: number, y: number) { from = at(x, y); },
    lineTo(x: number, y: number) { segments.push({ from, to: at(x, y) }); },
    drawImage(picture: { width: number; height: number }) { drawnBack.push({ width: picture.width, height: picture.height }); }
  };
}

function threads() {
  const theme: Record<string, string> = { "--pro": "#4f8cff", "--con": "#ff8a3d", "--muted": "#8a8f98", "--thread-alpha": ".6",
    "--thread-fade": ".08", "--thread-glow": "12", "--thread-corner": ".4", "--thread-blend": "lighter" };
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => theme[name] ?? "" }));
  const host = document.createElement("div"), map = document.createElement("div"), cvs = document.createElement("canvas");
  host.getBoundingClientRect = () => rect(hostBox);
  map.getBoundingClientRect = () => rect(mapBox);
  host.append(cvs, map); document.body.append(host);
  const flow = startThreads({ host, cvs, focus: map, lands: [], tall: false, dens: 0.42, quiet: [] });
  return { flow, cvs };
}

/** The screen draws this many frames, one every sixtieth of a second; what the last of them drew is returned. */
function frames(count: number): Segment[] {
  let last: Segment[] = [];
  for (let i = 0; i < count; i += 1) {
    const fn = frameFn; frameFn = null;
    if (fn === null) return last;
    segments = [];
    now += 16.7; fn(now);
    last = segments;
  }
  return last;
}

/** The page around the threads changes size, and the engine has had the time it waits before it measures again. */
function resizeTo(host: readonly number[], map: readonly number[] = mapBox) {
  hostBox = host; mapBox = map;
  resized();
  vi.advanceTimersByTime(200);
}

/** Of the strokes drawn after, the share that go on from where a stroke before ended. */
function carriedOn(before: Segment[], after: Segment[]): number {
  const ends = new Set(before.map((segment) => segment.to));
  return after.filter((segment) => ends.has(segment.from)).length / Math.max(1, after.length);
}

beforeEach(() => {
  hostBox = [0, 0, 1024, 994]; mapBox = [600, 200, 380, 300];
  segments = []; drawnBack = []; frameFn = null; now = 1000; document.body.replaceChildren();
  vi.useFakeTimers();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => { frameFn = fn; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { frameFn = null; });
  vi.stubGlobal("ResizeObserver", class {
    constructor(report: () => void) { resized = report; }
    observe() {} disconnect() {}
  });
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  // every canvas, the engine's own and the one it keeps the picture on while the size changes, is paper
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => paper()) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("the threads go on when the page around them changes size", () => {
  it("a stage that gets 20 px shorter: every thread goes on from where it was", () => {
    const { flow } = threads();
    const before = frames(240); // four seconds: the threads have poured in and settled
    expect(before.length).toBeGreaterThan(200);
    resizeTo([0, 0, 1024, 974]);
    const after = frames(1);
    expect(after.length).toBeGreaterThan(200);
    expect(carriedOn(before, after)).toBeGreaterThan(0.9);
    flow.destroy();
  });

  it("a stage that grows a lot (a part loaded in): the threads that were there go on, and more join them", () => {
    const { flow } = threads();
    const before = frames(240);
    resizeTo([0, 0, 1024, 1500], [600, 260, 380, 520]);
    const after = frames(1);
    expect(carriedOn(before, after)).toBeGreaterThan(0.9);
    const later = frames(240);
    expect(later.length).toBeGreaterThan(before.length); // a larger stage holds more threads
    flow.destroy();
  });

  it("the picture is kept: it is drawn back onto the resized canvas, whole", () => {
    const { flow, cvs } = threads();
    frames(60);
    expect([cvs.width, cvs.height]).toEqual([1024, 994]);
    resizeTo([0, 0, 1024, 974]);
    expect([cvs.width, cvs.height]).toEqual([1024, 974]);
    expect(drawnBack).toEqual([{ width: 1024, height: 994 }, { width: 1024, height: 994 }]); // kept aside, then drawn back
    flow.destroy();
  });

  it("a size that did not change draws nothing back and moves no thread", () => {
    const { flow } = threads();
    const before = frames(240);
    resized(); vi.advanceTimersByTime(200);
    resizeTo([0, 0, 1024, 994]);
    expect(drawnBack).toEqual([]);
    expect(carriedOn(before, frames(1))).toBeGreaterThan(0.9);
    flow.destroy();
  });
});
