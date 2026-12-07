// @vitest-environment jsdom

import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CATALOG, harness, mountMap, page, resetHarness, seededAnswer, seededStory, settle, unmountMap } from "./v4-debate-harness.js";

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

/*
 * Phone loading (6 Dec 2026). The page the server sends holds the map itself, not a grey outline, so the debate shows
 * before the page's scripts arrive (on a phone connection they take seconds). The server cannot measure the screen, so it
 * goes by the browser's own word: a phone gets the phone's layout from the start, never the desktop's map first.
 */
describe("the map page as the server draws it", () => {
  const TOTALS = { ais: 5, calls: 278, searches: 21, pages: 49, digs: 7, first_searches: 0 } as const;

  async function drawnByTheServer(phoneFirst: boolean | undefined, handOver: boolean, totals: typeof TOTALS | null = null): Promise<string> {
    const runId = crypto.randomUUID();
    const { V4DebateClient } = await import("../../apps/ui/components/v4/V4DebateClient.js");
    return renderToString(
      <V4DebateClient id={runId} initialLevel="background" catalog={CATALOG} homeCatalog={{}} newDebateCatalog={{}}
        billingCatalog={{}} locale="en" crisisCountryHint={null}
        initialLoad={handOver ? { kind: "SERVED", runId, answer: seededAnswer(runId), story: seededStory(), level: "background" } : null}
        initialTotals={totals} {...(phoneFirst === undefined ? {} : { phoneFirst })} />
    );
  }

  it("holds the debate's title and map when the server handed its read over", async () => {
    const html = await drawnByTheServer(undefined, true);
    expect(html).toContain("pd-title");
    expect(html).toContain("m4MapBranch");
    expect(html).not.toContain("m4DebOutline");
  });

  it("is the grey outline when the server handed nothing over, as before", async () => {
    const html = await drawnByTheServer(undefined, false);
    expect(html).toContain("m4DebOutline");
    expect(html).not.toContain("pd-title");
  });

  it("uses the phone's layout for a browser that said it is a phone, and the desktop's otherwise", async () => {
    expect(await drawnByTheServer(true, true)).toContain("m4DebLayout-phone");
    const desktop = await drawnByTheServer(false, true);
    expect(desktop).toContain("m4DebLayout-desktop");
    expect(desktop).not.toContain("m4DebLayout-phone");
    expect(await drawnByTheServer(undefined, true)).toContain("m4DebLayout-desktop");
  });

  // The line used to arrive once the scripts had run and the page had read it, pushing the answer down under the reader.
  it("holds the totals line when the server handed the totals over, and none without them", async () => {
    const withTotals = await drawnByTheServer(true, true, TOTALS);
    expect(withTotals).toContain("pd-totals");
    expect(withTotals).toContain("278");
    expect(await drawnByTheServer(true, true)).not.toContain("pd-totals");
    // Totals without the debate's own read are not shown: the page has no finished debate to say them of.
    expect(await drawnByTheServer(true, false, TOTALS)).not.toContain("pd-totals");
  });
});
