// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startThreads, type Threads } from "../../apps/ui/components/ui/threads.mjs";

/*
 * What the comets cost (4 Dec 2026: the owner found the landing page still lagging at times). Measured in a painted
 * Chrome on a 1728 x 1000 screen at two device pixels (a canvas of 7 million pixels), dark theme:
 *
 *  - A comet is a stroke with a glow (a canvas shadow). Drawn while the canvas adds colours ("lighter", the dark
 *    theme's --thread-blend), each glowing stroke cost the graphics process work that grows with the whole canvas:
 *    120 frames a second fell to 7 to 13 for the four seconds of every run in which the paths are argued. The same
 *    glow drawn with plain blending held 120. The script's own time never showed it (about 1 ms a step).
 *  - Out of sight the hero's run goes straight to its end, and every pulse of it fired its comets into a queue nobody
 *    was drawing. Scrolling back launched all 72 at once: 144 glowing strokes in one frame, 4 frames a second, one
 *    frame of 0.8 s.
 *
 * jsdom draws nothing, so the engine runs here on a canvas that only writes down each stroke: how it was blended and
 * whether it glowed.
 */

type Stroke = { blend: string; glow: number };

const BOX = { host: [0, 0, 1728, 1000], map: [614, 280, 500, 440] } as const;
const rect = ([left, top, width, height]: readonly number[]) =>
  ({ left, top, width, height, right: left! + width!, bottom: top! + height!, x: left, y: top, toJSON() { return this; } }) as DOMRect;

let strokes: Stroke[] = [];
let frameFn: ((t: number) => void) | null = null;
let now = 0;
let sight: (seen: boolean) => void = () => {};

/** A canvas that draws nothing and writes down every stroke. */
function paper() {
  const ctx = {
    globalCompositeOperation: "source-over", shadowBlur: 0, shadowColor: "", lineWidth: 1, lineCap: "butt", strokeStyle: "", fillStyle: "",
    setTransform() {}, clearRect() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, arc() {},
    stroke() { strokes.push({ blend: ctx.globalCompositeOperation, glow: ctx.shadowBlur }); }
  };
  return ctx;
}

/** The engine on a hero of one map and four paths, under a theme with the given blending. */
function threads(blend: string) {
  const theme: Record<string, string> = { "--pro": "#4f8cff", "--con": "#ff8a3d", "--muted": "#8a8f98", "--thread-alpha": ".6",
    "--thread-fade": ".012", "--thread-glow": "16", "--thread-corner": ".4", "--thread-blend": blend };
  vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name: string) => theme[name] ?? "" }));
  const host = document.createElement("section"), map = document.createElement("div"), cvs = document.createElement("canvas");
  host.getBoundingClientRect = () => rect(BOX.host);
  map.getBoundingClientRect = () => rect(BOX.map);
  const lands = [0, 1, 2, 3].map((i) => {
    const li = document.createElement("li");
    li.getBoundingClientRect = () => rect([BOX.map[0] + 40, BOX.map[1] + 40 + i * 90, 420, 70]);
    map.append(li);
    return li;
  });
  host.append(cvs, map); document.body.append(host);
  const ctx = paper();
  (cvs as unknown as { getContext: () => unknown }).getContext = () => ctx;
  return startThreads({ host, cvs, focus: map, lands, tall: true, quiet: [] });
}

/** The screen draws this many frames, one every sixtieth of a second. */
function frames(count: number) {
  for (let i = 0; i < count; i += 1) {
    const fn = frameFn; frameFn = null;
    if (fn === null) return; // the engine asked for no frame: it is resting
    now += 16.7; fn(now);
  }
}

/** One path argued: a pulse from each side, as the hero's run fires them. */
function argue(flow: Threads, i: number) { flow.pulse(0, i); flow.pulse(1, i); }

const glowing = () => strokes.filter((stroke) => stroke.glow > 0);

beforeEach(() => {
  strokes = []; frameFn = null; now = 1000; document.body.replaceChildren();
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("requestAnimationFrame", (fn: (t: number) => void) => { frameFn = fn; return 1; });
  vi.stubGlobal("cancelAnimationFrame", () => { frameFn = null; });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(report: (entries: { isIntersecting: boolean }[]) => void) { sight = (seen) => report([{ isIntersecting: seen }]); }
    observe() {} disconnect() {}
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("a comet's glow is drawn with plain blending, whatever the theme's", () => {
  for (const blend of ["lighter", "source-over"]) {
    it(`under "${blend}": every glowing stroke is "source-over", and the glow is still there`, () => {
      const flow = threads(blend);
      frames(5);
      argue(flow, 1);
      frames(30);
      expect(glowing().length).toBeGreaterThan(0);
      expect([...new Set(glowing().map((stroke) => stroke.blend))]).toEqual(["source-over"]);
      flow.destroy();
    });
  }

  it("the threads and the ripple keep the theme's blending, also in a step that drew comets", () => {
    const flow = threads("lighter");
    frames(5);
    argue(flow, 1);
    frames(120); // long enough for a comet to land and its ripple to spread
    const plain = strokes.filter((stroke) => stroke.glow === 0);
    expect(plain.length).toBeGreaterThan(0);
    expect([...new Set(plain.map((stroke) => stroke.blend))]).toEqual(["lighter"]);
    flow.destroy();
  });
});

describe("no comet waits for a hero nobody is looking at", () => {
  it("a run that plays to its end out of sight launches nothing when the hero is seen again", () => {
    const flow = threads("lighter");
    frames(5);
    sight(false);
    frames(2); // the engine rests
    for (let i = 0; i < 4; i += 1) argue(flow, i); // the whole arguing step of a run: 72 comets before
    sight(true);
    frames(60);
    expect(glowing().length).toBe(0);
    flow.destroy();
  });

  it("in sight, a pulse still fires its comets", () => {
    const flow = threads("lighter");
    frames(5);
    sight(false); frames(2); sight(true); // away and back: the engine draws again
    frames(2);
    argue(flow, 2);
    frames(3);
    expect(glowing().length).toBe(18 * 3); // nine comets from each side, on each of three steps
    flow.destroy();
  });
});
