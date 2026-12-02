// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OwnerPublicChanges } from "../../packages/contract/src/index.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { CATALOG, harness, mountMap, page, resetHarness, settle, unmountMap } from "./v4-debate-harness.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
// The debate is public, and its page's changes are what each test sets (`shown`); every read is kept.
const publicState = vi.hoisted(() => ({ public: true, shown: null as OwnerPublicChanges | null, reads: [] as string[] }));
vi.mock("@/lib/v4/publicState", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/v4/publicState.js")>();
  const stage = { kind: "PUBLIC" as const, publicRef: "f1000000-0000-4000-8000-000000000001" };
  const client = { readOwnerPublicChanges: async (id: string) => {
    publicState.reads.push(id);
    if (publicState.shown === null) throw new Error("not public");
    return publicState.shown;
  } };
  return {
    ...real,
    usePublicStage: (runId: string | null) => (runId !== null && publicState.public ? stage : null),
    useOwnerPublicChanges: (runId: string | null, readAgain: unknown, onRead: (runId: string, changes: OwnerPublicChanges) => void) =>
      real.useOwnerPublicChanges(runId, readAgain, onRead, client)
  };
});

/*
 * The owner's own map of a public debate: a path a dig added from "what would change the answer" on the public page is drawn after the
 * debate's own paths, saying when it was added and by whom; the card it came from says it was dug and opens that path, with no pick box;
 * and when a change reached the page after its newest report, the map says the public report is older. A private debate reads nothing.
 */

const ADDED = "added:w";
const changes = (older: boolean): OwnerPublicChanges => ({ public_ref: "f1000000-0000-4000-8000-000000000001",
  added_paths: [{ position_ref: ADDED, line: "Winter ridership decides it: a new path.", summary: "In short.", fate: "PARTLY_HELD", added_on: "2026-12-02", added_by: "Steady Lark" }],
  ...(older ? { report_older: true as const } : {}) });

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  publicState.public = true;
  publicState.shown = changes(true);
  publicState.reads = [];
});

afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

const pathCard = (): HTMLElement | null => page().querySelector<HTMLElement>(`[data-row="path:${ADDED}"]`);
const landedCard = (): HTMLElement | null => page().querySelector<HTMLElement>(".m4MapLandedCard");

describe("the owner's map of a public debate", () => {
  it("draws the added path after the debate's own, the card it came from as dug and leading to it, and the older-report notice", async () => {
    const runId = await mountMap(1600);
    await settle();
    expect(publicState.reads).toEqual([runId]);
    const rows = [...page().querySelectorAll<HTMLElement>(".m4MapBranches > li [data-row^='path:']")].map((row) => row.dataset.row);
    expect(rows.at(-1)).toBe(`path:${ADDED}`);
    expect(pathCard()!.textContent).toContain("Winter ridership decides it: a new path.");
    expect(pathCard()!.textContent).toContain(CATALOG["v4.map.addedOnPublicPageBy"]!.replace("{name}", "Steady Lark").replace("{date}", formatDate("en", "2026-12-02T00:00:00.000Z", { dateStyle: "long", timeZone: "UTC" })));
    // The card is no longer open ground: no pick box, no "Open"; it says it was dug.
    expect(page().querySelector('[data-row="open:w@root"]')).toBeNull();
    expect(landedCard()!.textContent).toContain(CATALOG["v4.map.cardDug"]);
    expect(landedCard()!.textContent).toContain(CATALOG["v4.map.openKind.WOULD_CHANGE"]);
    expect(landedCard()!.querySelector("input")).toBeNull();
    // It opens the path it became.
    await act(async () => landedCard()!.click());
    await settle();
    expect(pathCard()!.getAttribute("aria-current")).toBe("true");
    const notice = page().querySelector<HTMLElement>(".m4PublicReportOlder");
    expect(notice!.textContent).toContain(CATALOG["v4.rewrite.publicReportOlder"]);
  });

  it("no notice when the page's report is not older; a private debate reads nothing and draws no added path", async () => {
    publicState.shown = changes(false);
    await mountMap(1600);
    await settle();
    expect(pathCard()).not.toBeNull();
    expect(page().querySelector(".m4PublicReportOlder")).toBeNull();
    await unmountMap();
    publicState.public = false;
    publicState.reads = [];
    await mountMap(1600);
    await settle();
    expect(publicState.reads).toEqual([]);
    expect(pathCard()).toBeNull();
    expect(landedCard()).toBeNull();
    expect(page().querySelector('[data-row="open:w@root"]')).not.toBeNull();
  });
});
