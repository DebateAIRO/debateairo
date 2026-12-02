// @vitest-environment jsdom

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
 * debate's own paths, named by its line with the page's summary under it, saying when it was added and by whom. Nothing for that card stays
 * under the main question: the card is gone, and the owner's dig on it hangs under the added path, as digs under other paths do. When a
 * change reached the page after its newest report, the map says the public report is older. A private debate reads nothing.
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
const DIG = "d7000000-0000-4000-8000-000000000001";

describe("the owner's map of a public debate", () => {
  it("draws the added path after the debate's own and nothing for its card under the main question; no notice of its own says the report is older", async () => {
    const runId = crypto.randomUUID();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: DIG, places: ["w"], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }] };
    await mountMap(1600, runId);
    await settle();
    expect(publicState.reads).toEqual([runId]);
    const rows = [...page().querySelectorAll<HTMLElement>(".m4MapBranches > li [data-row^='path:']")].map((row) => row.dataset.row);
    expect(rows.at(-1)).toBe(`path:${ADDED}`);
    // Named by its line, with the page's summary under it: never the same sentence twice.
    expect(pathCard()!.querySelector(".m4MapPathTitle")!.textContent).toBe("Winter ridership decides it: a new path.");
    expect(pathCard()!.querySelector(".m4PathCardLine")!.textContent).toBe("In short.");
    expect(pathCard()!.textContent!.split("Winter ridership decides it").length).toBe(2);
    expect(pathCard()!.textContent).toContain(CATALOG["v4.map.addedOnPublicPageBy"]!.replace("{name}", "Steady Lark").replace("{date}", formatDate("en", "2026-12-02T00:00:00.000Z", { dateStyle: "long", timeZone: "UTC" })));
    // Under the main question: no open card, no "dug" card and no dig for that card.
    const rootLeaves = page().querySelector<HTMLElement>(".m4MapRootLeaves")!;
    expect(page().querySelector('[data-row="open:w@root"]')).toBeNull();
    expect(rootLeaves.querySelector(`[data-row^="dig:${DIG}"]`)).toBeNull();
    expect(rootLeaves.textContent).not.toContain("This card was dug");
    // The owner's dig on it hangs under the added path, in the column beside it, and offers no "Choose what to dig" there.
    const branch = pathCard()!.closest<HTMLElement>(".m4MapBranch")!;
    expect(branch.querySelector(`[data-row="dig:${DIG}@path:${ADDED}"]`)).not.toBeNull();
    expect(branch.querySelector(`[data-row="dig-here-too@path:${ADDED}"]`)).toBeNull();
    // One button for the report (the owner's ruling): the page's older report is the report button's older state, never a second notice.
    expect(page().querySelector(".m4PublicReportOlder")).toBeNull();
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
    expect(page().querySelector('[data-row="open:w@root"]')).not.toBeNull();
  });
});
