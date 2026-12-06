// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { harness, mountMap, page, resetHarness, seededAnswer, seededStory, settle, unmountMap } from "./v4-debate-harness.js";

/*
 * The map page's server reads a finished debate (its run, its answer and the story) and hands it to the page. The map then
 * starts from it: it shows on the page's first look in the browser, and the page does not send that same first read again.
 * Without it the page reads the debate itself, as before. The page's other reads are the harness's stand-ins.
 */
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
});

afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("the map page given the server's first read", () => {
  it("draws the map from it and does not read the debate again on opening", async () => {
    const runId = crypto.randomUUID();
    await mountMap(1600, runId, null, "background", {
      kind: "SERVED", runId, answer: seededAnswer(runId), story: seededStory(), level: "background"
    });
    await settle(5_000);
    expect(page().querySelector(".m4MapBranch")).not.toBeNull();
    expect(harness.loadV4Reads).toBe(0);
    // A finished story is not read again either.
    expect(harness.loadStory).not.toHaveBeenCalled();
  });

  it("reads the debate itself when the server handed nothing over", async () => {
    await mountMap(1600, crypto.randomUUID());
    await settle();
    expect(harness.loadV4Reads).toBe(1);
    expect(page().querySelector(".m4MapBranch")).not.toBeNull();
  });

  it("ignores a read handed over for another debate", async () => {
    const runId = crypto.randomUUID();
    const other = crypto.randomUUID();
    await mountMap(1600, runId, null, "background", {
      kind: "SERVED", runId: other, answer: seededAnswer(other), story: seededStory()
    });
    await settle();
    expect(harness.loadV4Reads).toBe(1);
  });
});
