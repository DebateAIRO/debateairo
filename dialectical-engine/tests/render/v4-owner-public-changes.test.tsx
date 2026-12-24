// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type OwnerPublicChanges } from "@debateai/contract";
import type { ReadOwnerChanges } from "../../apps/ui/lib/v4/publicState.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { DIG_UNDO_MS, readDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { advance, buttonNamed, CATALOG, click, harness, mountMap, openPath, page, panel, PATHS, resetHarness, settle, tray, typeInto, unmountMap } from "./v4-debate-harness.js";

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
    useOwnerPublicChanges: (runId: string | null, readAgain: unknown, take: ReadOwnerChanges) =>
      real.useOwnerPublicChanges(runId, readAgain, take, client)
  };
});

// The map's own read again after a refusal goes through the page's client, not the hook's.
const client = vi.hoisted(() => ({ again: vi.fn(), visibility: vi.fn(), flag: vi.fn(), page: vi.fn() }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/contractClient.js")>();
  return { ...real, validateSession: async () => undefined, contractClient: new Proxy(real.contractClient, { get: (target, name, self) => name === "readOwnerPublicChanges" ? client.again
    : name === "readRunVisibility" ? client.visibility : name === "flagPublicDebate" ? client.flag : name === "readPublicDebate" ? client.page : Reflect.get(target, name, self) as unknown }) };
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
  client.again = vi.fn(async () => { throw new Error("not asked in this test"); });
  client.visibility = vi.fn(async () => ({ state: "PUBLISHED" }));
  client.page = vi.fn(async () => { throw new Error("offline"); });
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

  it("the path a dig on an open point of the answer added is drawn the same way, the owner's own dig on that point under it", async () => {
    const place = `op:${"0a".repeat(16)}`;
    publicState.shown = { ...changes(false), added_paths: [{ ...changes(false).added_paths[0]!, position_ref: `added:${place}` }] };
    const runId = crypto.randomUUID();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: DIG, places: ["eg:first:1", place], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }] };
    await mountMap(1600, runId);
    await settle();
    const card = page().querySelector<HTMLElement>(`[data-row="path:added:${place}"]`)!;
    expect(card.textContent).toContain("Winter ridership decides it: a new path.");
    expect(card.textContent).toContain("Steady Lark added this path on the public page on 2 December 2026");
    expect(card.closest<HTMLElement>(".m4MapBranch")!.querySelector(`[data-row="dig:${DIG}@path:added:${place}"]`)).not.toBeNull();
    expect(page().querySelector<HTMLElement>(".m4MapRootLeaves")!.querySelector(`[data-row^="dig:${DIG}"]`)).toBeNull();
    // The card for what would change the answer was not dug: it stays. No sign of the place's name is read by anyone.
    expect(page().querySelector('[data-row="open:w@root"]')).not.toBeNull();
    expect(page().textContent).not.toMatch(/op:[0-9a-f]|eg:first|left out at the start/u);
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

describe("a path somebody else's dig added, on the owner's map", () => {
  for (const one of [false, true]) {
    it(`says its dig's own word, "Settled"${one ? ", also when one company's AIs wrote that dig" : ""}`, async () => {
      publicState.shown = { ...changes(false), added_paths: [{ ...changes(false).added_paths[0]!, result: "SETTLED", basis: "SOURCES", settled: "A made-up thing the dig settled.",
        ...(one ? { one_company: true } : {}) }] };
      await mountMap(1600);
      await settle();
      expect(pathCard()!.querySelector("[data-dig-result]")!.textContent).toBe("Settled");
      await click(pathCard() as HTMLButtonElement);
      expect(panel()!.querySelector("[data-dig-result-word]")!.textContent).toBe("Settled");
    });
  }
});

describe("the map's own read of what the page added", () => {
  it("draws nothing under someone's writing, and by itself once they are done", async () => {
    const elsewhere = document.createElement("textarea");
    elsewhere.value = "Half a sentence";
    document.body.append(elsewhere);
    await mountMap(1600);
    await settle();
    expect(publicState.reads).toHaveLength(1);
    expect(pathCard()).toBeNull();
    elsewhere.remove();
    await advance(10);
    await settle();
    expect(pathCard()).not.toBeNull();
  });
});

describe("the read the map's head makes of the public page", () => {
  it.each([["under review", "SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW"], ["no such public debate", "NOT_FOUND", 404, "DEBATE_NOT_FOUND"]] as const)(
    "says %s: what the page added leaves the map at once, and the map asks what the debate is now", async (_name, code, status, serverCode) => {
    let answer: (failure: Error) => void = () => undefined;
    client.page = vi.fn(() => new Promise((_done, failed) => { answer = failed; }));
    await mountMap(1600);
    await settle();
    expect(pathCard()).not.toBeNull();
    answer(new ContractHttpError(code, status, `${serverCode}: x`, serverCode));
    await settle();
    expect(pathCard()).toBeNull();
    expect(client.visibility).toHaveBeenCalledTimes(1);
  });

  it.each([["cannot be read for the moment", 503, "SERVICE_BUSY"], ["a 404 that says nothing of the debate", 404, "RUN_NOT_FOUND"]] as const)("%s: the map keeps what it shows", async (_name, status, serverCode) => {
    client.page = vi.fn(async () => { throw new ContractHttpError(status === 404 ? "NOT_FOUND" : "SERVER_FAILURE", status, serverCode, serverCode); });
    await mountMap(1600);
    await settle();
    expect(client.page).toHaveBeenCalled();
    expect(pathCard()).not.toBeNull();
    expect(client.visibility).not.toHaveBeenCalled();
  });
});

describe("a dig on the owner's map refused because the map is out of date", () => {
  const GONE = CATALOG["v4.public.refusal.placeGone"]!;
  const REDRAWN = CATALOG["v4.public.refusal.placeGoneRedrawn"]!;
  const refused = () => vi.fn(async () => ({ kind: "REFUSED" as const, message: GONE, pageChanged: { cause: "PUBLIC_DIG_PLACE_GONE" as const } }));
  const without = (): OwnerPublicChanges => ({ ...changes(false), added_paths: [] });
  const kept = (): string[] => [...page().querySelectorAll<HTMLTextAreaElement>("[data-dig-typed-kept] textarea")].map((field) => field.value);
  async function digTheAddedPath(view?: string, runId?: string): Promise<void> {
    await mountMap(1600, runId);
    await settle();
    await click(pathCard()!);
    if (view !== undefined) {
      await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
      await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, view);
      await click(buttonNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel()));
      await click(buttonNamed(CATALOG["v4.dig.yourPicks.one"]!, panel()));
    } else await click(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await settle();
    // The map with no brief starts at once; with one, its Start does.
    const start = panel().querySelector<HTMLButtonElement>("button[data-dig-brief-start]");
    if (start !== null) await click(start);
  }

  it("the map reads its public changes again and draws them; only then the note says why, with nothing about a reload", async () => {
    harness.submit = refused();
    let answer: (read: OwnerPublicChanges) => void = () => undefined;
    client.again = vi.fn(() => new Promise<OwnerPublicChanges>((done) => { answer = done; }));
    await digTheAddedPath();
    expect(pathCard()).not.toBeNull();
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(client.again).toHaveBeenCalledTimes(1);
    expect(page().textContent).not.toContain(GONE);
    answer(without());
    await settle();
    expect(pathCard()).toBeNull();
    expect(page().textContent).toContain(REDRAWN);
    expect(page().textContent).not.toMatch(/reload|refresh|nothing was used/iu);
  });

  it("the read fails: the map stays as it was, with the plain reason", async () => {
    harness.submit = refused();
    client.again = vi.fn(async () => { throw new Error("offline"); });
    await digTheAddedPath();
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(pathCard()).not.toBeNull();
    expect(page().textContent).toContain(GONE);
    expect(page().textContent).not.toContain(REDRAWN);
    expect(readDigUndo().map((entry) => entry.phase)).toEqual(["REFUSED"]);
  });

  it("a refusal that says nothing of the map reads nothing again", async () => {
    harness.submit = vi.fn(async () => ({ kind: "REFUSED" as const, message: CATALOG["v4.nest.publicQuestionNotYet"]! }));
    await digTheAddedPath();
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(client.again).not.toHaveBeenCalled();
  });

  it("a view typed for the place that went is kept in the note, to copy", async () => {
    harness.submit = refused();
    client.again = vi.fn(async () => without());
    await digTheAddedPath("Ferries get cheaper.");
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(pathCard()).toBeNull();
    expect(page().textContent).toContain(REDRAWN);
    expect(kept()).toEqual(["Ferries get cheaper."]);
  });

  describe("the debate is hidden or no longer public", () => {
    const UNDER = CATALOG["v4.public.refusal.underReview"]!;
    const hidden = () => vi.fn(async () => ({ kind: "REFUSED" as const, message: UNDER, pageChanged: { cause: "PUBLIC_DIG_UNDER_REVIEW" as const } }));
    const written = (): string[] => [...page().querySelectorAll<HTMLTextAreaElement>("[data-words-kept] textarea")].map((field) => field.value);

    it("the refusal alone takes what the page added off the map, though the reads fail and another field is half written", async () => {
      harness.submit = hidden();
      client.again = vi.fn(async () => { throw new Error("offline"); });
      client.visibility = vi.fn(async () => { throw new Error("offline"); });
      const elsewhere = document.createElement("textarea");
      elsewhere.value = "Half a sentence";
      await digTheAddedPath();
      document.body.append(elsewhere);
      await advance(DIG_UNDO_MS + 100);
      await settle();
      elsewhere.remove();
      expect(pathCard()).toBeNull();
      expect(page().textContent).not.toContain("Winter ridership decides it: a new path.");
      expect(page().textContent).toContain(UNDER);
    });

    it("the read's own 'not found' does it too, and the map asks whether the debate is public", async () => {
      harness.submit = refused();
      client.again = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "DEBATE_NOT_FOUND", "DEBATE_NOT_FOUND"); });
      await digTheAddedPath();
      await advance(DIG_UNDO_MS + 100);
      await settle();
      expect(pathCard()).toBeNull();
      expect(client.visibility).toHaveBeenCalledTimes(1);
    });

    it("once the stage says it is not public, one made public again is read and shown", async () => {
      const runId = crypto.randomUUID();
      harness.submit = refused();
      client.again = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "DEBATE_NOT_FOUND", "DEBATE_NOT_FOUND"); });
      client.visibility = vi.fn(async () => { publicState.public = false; return { state: "PRIVATE" }; });
      await digTheAddedPath(undefined, runId);
      await advance(DIG_UNDO_MS + 100);
      await settle();
      expect(pathCard()).toBeNull();
      publicState.public = true;
      await advance(20_000);
      await settle();
      expect(pathCard()).not.toBeNull();
    });

    it("the owner's own report hides it: what the page added leaves the map, the answer is said, the words are kept, and the debate stays", async () => {
      client.flag = vi.fn(async () => ({ state: "HIDDEN" }));
      await mountMap(1600);
      await settle();
      await click(page().querySelector<HTMLElement>("[data-public-report]")!);
      await settle();
      const field = (part: string): HTMLInputElement => page().querySelector<HTMLInputElement>(`[data-public-flag-scrim] ${part}`)!;
      await act(async () => {
        for (const [part, proto, value] of [["input[name=where]", HTMLInputElement.prototype, "The added path"], ["textarea", HTMLTextAreaElement.prototype, "It names the wrong year."]] as const) {
          Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(field(part), value);
          field(part).dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
      await click(field("input[type=checkbox]"));
      await act(async () => { field("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
      await settle();
      expect(client.flag).toHaveBeenCalledTimes(1);
      expect(pathCard()).toBeNull();
      expect(page().querySelector("[data-public-flag-scrim]")).toBeNull();
      expect(page().querySelector("[data-public-report]")).toBeNull();
      expect(page().querySelector("[data-public-report-hid-it]")!.textContent).toBe(CATALOG["v4.public.flag.HIDDEN"]);
      expect(written()).toEqual(["The added path", "It names the wrong year."]);
      expect(page().querySelector("[data-debate-title]")).not.toBeNull();
    });

    it("a view being written there is kept to be copied, and one sent with the dig is said once, in its note", async () => {
      harness.submit = hidden();
      await digTheAddedPath("Ferries get cheaper.");
      await click(pathCard()!);
      await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
      await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Trams do not.");
      await advance(DIG_UNDO_MS + 100);
      await settle();
      expect(pathCard()).toBeNull();
      expect(written()).toEqual(["Trams do not."]);
      expect(kept().filter((text) => text === "Ferries get cheaper.")).toHaveLength(1);
      expect(page().querySelector("[data-words-kept]")!.textContent).toContain(CATALOG["v4.wordsKept"]);
      await click(buttonNamed(CATALOG["v4.dig.close"]!, page().querySelector<HTMLElement>("[data-words-kept]")!));
      expect(page().querySelector("[data-words-kept]")).toBeNull();
    });
  });

  it("the place is still on the map: the view stays where it was picked, and is not said twice", async () => {
    harness.submit = refused();
    client.again = vi.fn(async () => changes(false));
    await digTheAddedPath("Ferries get cheaper.");
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(kept()).toEqual([]);
    expect(panel().textContent).toContain("Ferries get cheaper.");
  });
});

/*
 * A page the team holds for a review is still "published" by the owner's own state, and the answer names no private dig on it then; the server
 * keeps every dig from the owner's map private while it is held.
 */
describe("the owner's map while the public page cannot be read as public", () => {
  it("shown again while the map stays open: the server refuses the dig that asked to stay private, said in the site's own words, and it is not sent again to go public", async () => {
    const words = CATALOG["v4.privateCopy.refused.KEEP_PRIVATE_PLACE_INVALID"]!;
    publicState.shown = null;
    client.page = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW: x", "DEBATE_UNDER_REVIEW"); });
    harness.submit.mockImplementation(async (_line, _mode, _origin, parent) => (parent?.stays_private === true ? { kind: "REFUSED", message: words } : { kind: "STARTED", runId: DIG }));
    await mountMap(1600);
    await settle();
    await openPath(PATHS.renew);
    // Two picks: a dig of theirs has no brief before it.
    for (let pick = 0; pick < 2; pick += 1) await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]:not(:checked)")!);
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(page().textContent).toContain(words);
  });

  it.each([["under review", "SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW"], ["no such public debate", "NOT_FOUND", 404, "DEBATE_NOT_FOUND"]] as const)(
    "%s: no box says that a dig goes public, and the dig asks to stay private, so it never goes public once the page is shown again", async (_name, kind, status, code) => {
      publicState.shown = null;
      client.page = vi.fn(async () => { throw new ContractHttpError(kind, status, `${code}: x`, code); });
      const runId = await mountMap(1600);
      await settle();
      expect(client.page).toHaveBeenCalled();
      await openPath(PATHS.renew);
      await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
      expect(panel().querySelector("[data-public-will-be]")).toBeNull();
      await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Pumped hydro could carry a windless week.");
      await click(buttonNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel()));
      await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]:not(:checked)")!);
      expect(tray()).not.toBeNull();
      for (const key of ["v4.publicMark.willBePublic", "v4.publicMark.addsToPublic", "v4.suggest.ownViewPublic"]) expect(page().textContent).not.toContain(CATALOG[key]);
      await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
      await advance(DIG_UNDO_MS + 100);
      expect(harness.submit).toHaveBeenCalledTimes(1);
      expect(harness.submit.mock.calls[0]![3]).toMatchObject({ parent_run_id: runId, stays_private: true });
      expect(harness.submit.mock.calls[0]![6]).toBeUndefined();
    });
});
