// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLiveReader, READ_AGAIN_LONGEST_MS, READ_AGAIN_MS, type LiveRedraw } from "../../apps/ui/lib/v4/liveReading.js";

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const later = <T>(ms: number, value: T) => new Promise<T>((done) => setTimeout(() => done(value), ms));
const SAME: LiveRedraw = { kind: "SAME" };
const FAILED: LiveRedraw = { kind: "NOT_DRAWN" };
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

function reader(readNews: () => Promise<LiveRedraw>) {
  const waiting: ((() => void) | null)[] = [];
  return { waiting, ...createLiveReader({ readNews, onHeld: (showNow) => waiting.push(showNow) }) };
}

describe("from the news to the page's own read-and-draw", () => {
  it("a version held back is passed on, a failed read leaves it, and any other answer ends it", async () => {
    const showNow = vi.fn();
    for (const kind of ["DRAWN", "SAME", "GONE"] as const) {
      const answers: LiveRedraw[] = [{ kind: "HELD", showNow }, FAILED, { kind }];
      const page = reader(async () => answers.shift()!);
      page.again();
      await pass(0);
      page.again();
      await pass(0);
      expect(page.waiting).toEqual([showNow]);
      page.again();
      await pass(0);
      expect(page.waiting).toEqual([showNow, null]);
      page.stop();
    }
  });

  it("one read of the news at a time; news heard during it is one more read after it", async () => {
    let running = 0;
    let most = 0;
    let reads = 0;
    const page = reader(async () => {
      reads += 1;
      most = Math.max(most, running += 1);
      await later(1_000, null);
      running -= 1;
      return SAME;
    });
    page.again();
    page.again();
    page.again();
    await pass(10_000);
    expect(reads).toBe(2);
    expect(most).toBe(1);
  });

  it("a refused press reads at once and has its answer; beside a read of the news it brings one more, so the page ends with the newest", async () => {
    let reads = 0;
    const page = reader(() => { reads += 1; return later(1_000, SAME); });
    const showNow = vi.fn();
    const alone = page.noted(async () => ({ kind: "HELD" as const, showNow }));
    await expect(alone).resolves.toEqual({ kind: "HELD", showNow });
    expect(page.waiting).toEqual([showNow]);
    await pass(10_000);
    expect(reads).toBe(0);
    page.again();
    void page.noted(() => later(10, { kind: "DRAWN" as const }));
    await pass(10_000);
    expect(reads).toBe(2);
    // And news heard during the refusal's own read.
    void page.noted(() => later(10, { kind: "DRAWN" as const }));
    page.again();
    expect(reads).toBe(2);
    await pass(10_000);
    expect(reads).toBe(3);
  });

  it("a refused press whose read fails is not tried again: some pages never know whether they drew", async () => {
    let reads = 0;
    const page = reader(async () => { reads += 1; return SAME; });
    await page.noted(async () => FAILED);
    await expect(page.noted(async () => { throw new Error("fault"); })).rejects.toThrow("fault");
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(0);
    page.again();
    await pass(0);
    expect(reads).toBe(1);
  });

  it("failed news is tried again, slower each time up to a minute, and quickly again after one that worked", async () => {
    const at: number[] = [];
    const from = Date.now();
    const page = reader(async () => {
      at.push((Date.now() - from) / 1_000);
      if (at.length === 1) throw new Error("fault");
      return at.length < 7 ? FAILED : SAME;
    });
    page.again();
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(at).toHaveLength(7);
    const waits = at.slice(1).map((one, place) => one - at[place]!);
    [10, 20, 40, 60, 60, 60].forEach((least, place) => {
      expect(waits[place]).toBeGreaterThanOrEqual(least);
      expect(waits[place]).toBeLessThanOrEqual(least * 1.25);
    });
    at.splice(1);
    page.again();
    await pass(READ_AGAIN_MS * 1.25);
    expect(at).toHaveLength(3);
  });

  it("a press that drew the page meanwhile ends the tries", async () => {
    let reads = 0;
    const page = reader(async () => { reads += 1; return FAILED; });
    page.again();
    await pass(0);
    await page.noted(async () => ({ kind: "DRAWN" as const }));
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(1);
  });

  it("out of sight nothing is tried again until the tab is looked at; an ended session is not asked with twice; a left page stops", async () => {
    let reads = 0;
    let answer: LiveRedraw = FAILED;
    const page = reader(async () => { reads += 1; return answer; });
    page.again();
    await pass(0);
    visibility = "hidden";
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(1);
    visibility = "visible";
    answer = { kind: "NOT_DRAWN", again: false };
    document.dispatchEvent(new Event("visibilitychange"));
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(2);
    answer = FAILED;
    page.again();
    await pass(0);
    page.stop();
    page.again();
    await pass(10 * READ_AGAIN_LONGEST_MS);
    expect(reads).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});
