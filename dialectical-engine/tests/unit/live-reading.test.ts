// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError } from "@debateai/contract";
import { createDrawGate, createReadFirst, READ_AGAIN_LONGEST_MS, READ_AGAIN_MS, type LiveReading } from "../../apps/ui/lib/v4/liveReading.js";

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
let visibility: DocumentVisibilityState = "visible";
beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a box is open: the change is held", () => {
  it("draws at once with no box open; under a box it waits, says so once, and is drawn when the last box closes", () => {
    const gate = createDrawGate();
    const drawn: string[] = [];
    const said: boolean[] = [];
    gate.onChange(() => said.push(gate.isWaiting()));
    gate.offer(() => drawn.push("one"));
    expect(drawn).toEqual(["one"]);
    const box = gate.hold();
    const field = gate.hold();
    gate.offer(() => drawn.push("two"));
    gate.offer(() => drawn.push("three"));
    expect(drawn).toEqual(["one"]);
    box();
    box();
    expect(gate.isWaiting()).toBe(true);
    field();
    // Only the newest: the one before it is out of date.
    expect(drawn).toEqual(["one", "three"]);
    expect(said).toEqual([true, false]);
  });

  it("\"show now\" draws under the open box, once", () => {
    const gate = createDrawGate();
    const draw = vi.fn();
    const close = gate.hold();
    gate.offer(draw);
    gate.showNow();
    gate.showNow();
    close();
    expect(draw).toHaveBeenCalledTimes(1);
  });
});

describe("read in the browser first, then redraw", () => {
  function reader(read: () => Promise<LiveReading>) {
    const gate = createDrawGate();
    const gone: boolean[] = [];
    return { gate, gone, ...createReadFirst({ read, gate, onGone: (held) => gone.push(held) }) };
  }

  it("the same as on the screen draws nothing, and a version waiting behind a box that no longer holds is let go", async () => {
    const draw = vi.fn();
    const answers: LiveReading[] = [{ state: "CHANGED", draw }, { state: "SAME" }];
    const page = reader(async () => answers.shift()!);
    const close = page.gate.hold();
    page.again();
    await pass(0);
    expect(page.gate.isWaiting()).toBe(true);
    page.again();
    await pass(0);
    expect(page.gate.isWaiting()).toBe(false);
    close();
    expect(draw).not.toHaveBeenCalled();
  });

  it("a debate that is gone is never held back, and its page is told whether words may be lost", async () => {
    const draw = vi.fn();
    const answers: LiveReading[] = [{ state: "CHANGED", draw }, { state: "GONE" }];
    const page = reader(async () => answers.shift()!);
    const close = page.gate.hold();
    page.again();
    await pass(0);
    page.again();
    await pass(0);
    expect(page.gone).toEqual([true]);
    close();
    expect(draw).not.toHaveBeenCalled();
  });

  it("one read at a time; changes heard during it are one more read after it", async () => {
    let running = 0;
    let most = 0;
    let reads = 0;
    const page = reader(async () => {
      reads += 1;
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 1_000));
      running -= 1;
      return { state: "SAME" };
    });
    page.again();
    page.again();
    page.again();
    await pass(10_000);
    expect(reads).toBe(2);
    expect(most).toBe(1);
  });

  it("a failed read is tried again, slower each time, and as late as the server asks; the change is drawn in the end", async () => {
    const draw = vi.fn();
    const at: number[] = [];
    const from = Date.now();
    const page = reader(async () => {
      at.push((Date.now() - from) / 1_000);
      if (at.length === 1) throw new ContractHttpError("NETWORK_FAILURE", 0, "offline");
      if (at.length === 2) throw new ContractHttpError("RATE_LIMITED", 429, "too many", null, null, null, 120_000);
      if (at.length < 7) throw new Error("fault");
      return { state: "CHANGED", draw };
    });
    page.again();
    await pass(READ_AGAIN_MS * 1.25);
    expect(at).toHaveLength(2);
    await pass(116_000);
    expect(at).toHaveLength(2);
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(draw).toHaveBeenCalledTimes(1);
    const waits = at.slice(1).map((one, place) => one - at[place]!);
    expect(Math.max(...waits.slice(2))).toBeLessThanOrEqual((READ_AGAIN_LONGEST_MS * 1.25) / 1_000);
  });

  it("out of sight nothing is tried again until the tab is looked at; an ended session is not asked with twice; a left page stops", async () => {
    let reads = 0;
    let failure: Error = new Error("fault");
    const page = reader(async () => { reads += 1; throw failure; });
    page.again();
    await pass(0);
    visibility = "hidden";
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(1);
    visibility = "visible";
    failure = new ContractHttpError("SESSION_REQUIRED", 401, "signed out");
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(2);
    failure = new Error("fault");
    page.again();
    await pass(0);
    page.stop();
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
