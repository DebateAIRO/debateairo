// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { advance, CATALOG, click, harness, mountMap, openPath, panel, PATHS, resetHarness, unmountMap } from "./v4-debate-harness.js";

/*
 * The author's own map of their public debate (V4DebateClient) and the box "Keep this dig private" on its dig block (V4Panel): drawn only
 * while the website's switch is on, the debate is public and the offer read says offered; unticked every time; unticked, the dig is
 * exactly today's request; ticked, the dig asks to go on the author's private copy and the author is taken to it. The page's own code
 * runs; its reads, the ask, the debate's public state and the offer read are stand-ins.
 */
const stage = vi.hoisted(() => ({ value: null as null | Readonly<{ kind: "PUBLIC"; publicRef: string }>, offered: true, offerReads: 0 }));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));
vi.mock("@/lib/v4/publicState", async (original) => ({ ...(await original<Record<string, unknown>>()), usePublicStage: () => stage.value }));
vi.mock("@/lib/v4/privateCopy", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  usePrivateCopyOfferRead: (on: boolean) => {
    if (!on) return null;
    stage.offerReads += 1;
    return { kind: "ANSWERED", offered: stage.offered };
  }
}));

const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const box = () => panel().querySelector<HTMLInputElement>("[data-private-copy-keep]");

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  stage.value = { kind: "PUBLIC", publicRef: PUBLIC_REF };
  stage.offered = true;
  stage.offerReads = 0;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

/** The path's dig button in the panel: the first orange call to action of the dig block. */
const digButton = (): HTMLButtonElement => panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!;

describe("the box on the author's own map of their public debate", () => {
  it("offered and public: the box on the dig block, unticked; ticked, the block says the dig goes on the private copy", async () => {
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    expect(box()).not.toBeNull();
    expect(box()!.checked).toBe(false);
    expect(panel().querySelector("[data-private-copy-dig-terms]")).toBeNull();
    await click(box()!);
    expect(box()!.checked).toBe(true);
    expect(panel().querySelector("[data-private-copy-dig-terms]")!.textContent).toBe(CATALOG["v4.privateCopy.dig.terms"]);
    // Another place: unticked again.
    await openPath(PATHS.nuclear);
    expect(box()!.checked).toBe(false);
  });

  it("unticked: today's request, exactly", async () => {
    const runId = await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![3]).toStrictEqual({ parent_run_id: runId, places: ["path:n-renew"], mode: "quick" });
  });

  it("ticked: the same dig with keep_private; the author is taken to their private copy; the box is unticked again", async () => {
    const goTo = vi.fn();
    harness.submit.mockResolvedValue({ kind: "STARTED", runId: "f6100000-0000-4000-8000-0000000000aa", onPrivateCopy: true });
    const runId = await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true, goTo });
    await openPath(PATHS.renew);
    await click(box()!);
    await click(digButton());
    // While the dig counts down its Undo window the block says only that it starts: no box.
    expect(box()).toBeNull();
    await advance(DIG_UNDO_MS + 100);
    expect(box()?.checked ?? false).toBe(false);
    expect(harness.submit.mock.calls[0]![3]).toStrictEqual({ parent_run_id: runId, places: ["path:n-renew"], mode: "quick", keep_private: true });
    expect(goTo).toHaveBeenCalledWith(`/public/debate/${PUBLIC_REF}/private-copy`);
  });

  it("a refusal of keeping it private is said in the dig's note, in its own sentence", async () => {
    harness.submit.mockResolvedValue({ kind: "REFUSED", message: CATALOG["v4.privateCopy.refused.KEEP_PRIVATE_NEEDS_PAID_PLAN"]! });
    await mountMap(1600, undefined, null, "background", null, undefined, { privateCopyOn: true });
    await openPath(PATHS.renew);
    await click(box()!);
    await click(digButton());
    await advance(DIG_UNDO_MS + 100);
    expect(document.body.textContent).toContain(CATALOG["v4.privateCopy.refused.KEEP_PRIVATE_NEEDS_PAID_PLAN"]);
  });

  it.each([
    ["the website's switch is off", { privateCopyOn: false }, () => undefined],
    ["the offer says not offered", { privateCopyOn: true }, () => { stage.offered = false; }],
    ["the debate is not public", { privateCopyOn: true }, () => { stage.value = null; }]
  ] as const)("no box when %s", async (_name, more, before) => {
    before();
    await mountMap(1600, undefined, null, "background", null, undefined, more);
    await openPath(PATHS.renew);
    expect(box()).toBeNull();
    if (!more.privateCopyOn || stage.value === null) expect(stage.offerReads).toBe(0);
  });
});
