// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startOnScreenRefresh } from "../../apps/ui/lib/onScreenRefresh.js";

/* A read repeated only while its panel is on screen, on a clock the test drives. */
const EVERY = 30_000;
const REST = 15 * 60_000;
let visible: DocumentVisibilityState = "visible";
let stop: () => void = () => {};
beforeEach(() => {
  vi.useFakeTimers();
  visible = "visible";
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visible });
  document.body.innerHTML = '<div data-team-tab="right-now"><p></p></div>';
});
afterEach(() => { stop(); vi.useRealTimers(); Reflect.deleteProperty(document, "visibilityState"); document.body.replaceChildren(); });
const tab = () => document.querySelector<HTMLElement>("[data-team-tab]")!;
function start(read = vi.fn(async () => {})) {
  const onRest = vi.fn();
  stop = startOnScreenRefresh({ panel: document.querySelector("p")!, read, everyMs: EVERY, restAfterMs: REST, onRest });
  return { read, onRest };
}
const page = async (state: DocumentVisibilityState) => { visible = state; document.dispatchEvent(new Event("visibilitychange")); await vi.advanceTimersByTimeAsync(0); };
const use = async () => { window.dispatchEvent(new Event("pointermove")); await vi.advanceTimersByTimeAsync(0); };

describe("a read repeated while its panel is on screen", () => {
  it("reads every 30 seconds, not before, and not again until the last read has ended", async () => {
    let end = () => {};
    const { read } = start(vi.fn(() => new Promise<void>((resolve) => { end = resolve; })));
    await vi.advanceTimersByTimeAsync(EVERY - 1);
    expect(read).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4 * EVERY);
    expect(read).toHaveBeenCalledTimes(1);
    end();
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("reads nothing in a background tab, and at once when it comes back to the front", async () => {
    const { read } = start();
    await page("hidden");
    await vi.advanceTimersByTimeAsync(10 * EVERY);
    expect(read).toHaveBeenCalledTimes(0);
    await page("visible");
    expect(read).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(read).toHaveBeenCalledTimes(2);
  });
  it("reads nothing while another tab of the Team page is open, and at once when its own is chosen", async () => {
    tab().hidden = true;
    const { read } = start();
    await vi.advanceTimersByTimeAsync(4 * EVERY);
    expect(read).toHaveBeenCalledTimes(0);
    tab().hidden = false;
    await vi.advanceTimersByTimeAsync(0);
    expect(read).toHaveBeenCalledTimes(1);
    tab().hidden = true;
    await vi.advanceTimersByTimeAsync(4 * EVERY);
    expect(read).toHaveBeenCalledTimes(1);
  });
  it("rests after 15 minutes without a sign of use, so it never keeps a forgotten session alive, and wakes with a read at once", async () => {
    const { read, onRest } = start();
    await vi.advanceTimersByTimeAsync(REST);
    const before = read.mock.calls.length;
    expect(before).toBe(REST / EVERY - 1);
    expect(onRest).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(REST);
    expect(read).toHaveBeenCalledTimes(before);
    await use();
    expect(onRest).toHaveBeenLastCalledWith(false);
    expect(read).toHaveBeenCalledTimes(before + 1);
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(read).toHaveBeenCalledTimes(before + 2);
  });
  it("goes on for as long as somebody uses the page", async () => {
    const { read, onRest } = start();
    for (let minute = 0; minute < 40; minute += 10) { await vi.advanceTimersByTimeAsync(10 * 60_000); await use(); }
    expect(onRest).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(80);
  });
  it("stopping ends it for good", async () => {
    const { read } = start(vi.fn(async () => {}));
    await vi.advanceTimersByTimeAsync(EVERY);
    stop();
    await vi.advanceTimersByTimeAsync(4 * EVERY);
    await page("hidden"); await page("visible"); await use();
    expect(read).toHaveBeenCalledTimes(1);
  });
});
