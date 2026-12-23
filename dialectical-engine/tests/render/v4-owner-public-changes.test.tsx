// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, type OwnerPublicChanges } from "@debateai/contract";
import type { ReadOwnerChanges } from "../../apps/ui/lib/v4/publicState.js";
import { formatDate } from "../../apps/ui/lib/i18n/translate.js";
import { DIG_UNDO_MS, readDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { advance, buttonNamed, CATALOG, click, harness, mountMap, page, panel, resetHarness, settle, typeInto, unmountMap } from "./v4-debate-harness.js";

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

describe("a path somebody else's dig added, on the owner's map of a debate of several companies", () => {
  const SETTLED = { result: "SETTLED", basis: "SOURCES", settled: "A made-up thing the dig settled." } as const;
  /** `one`: the read says that one company's AIs wrote the dig that gave this result. */
  const shown = (one: boolean, over: object = {}): OwnerPublicChanges => ({ ...changes(false),
    added_paths: [{ ...changes(false).added_paths[0]!, fate: "HELD_UP", ...SETTLED, ...over, ...(one ? { one_company: true } : {}) }] });
  const SURE_OF_IT = /Confirmed|[Hh]olds|Held up|Settled(?! this)/u;
  const said = async (width: 800 | 1600): Promise<Readonly<{ card: string; panel: string }>> => {
    const card = pathCard()!.textContent!;
    await click(pathCard() as HTMLButtonElement);
    return { card, panel: width === 1600 ? panel()!.textContent! : page().textContent! };
  };

  for (const width of [1600, 800] as const) {
    it(`when one company wrote that dig, neither its card nor its panel says it is settled; when the read does not say so, as before (${String(width)} px)`, async () => {
      publicState.shown = shown(true);
      await mountMap(width);
      await settle();
      const one = await said(width);
      expect(one.card).toContain("Winter ridership decides it");
      expect(one.card).not.toMatch(SURE_OF_IT);
      expect(one.panel).toContain("A made-up thing the dig settled.");
      if (width === 1600) expect(one.panel).not.toMatch(SURE_OF_IT);
      await unmountMap();
      publicState.shown = shown(false);
      await mountMap(width);
      await settle();
      const several = await said(width);
      expect(several.card).toMatch(/Settled(?! this)/u);
      expect(several.panel).toMatch(/Settled(?! this)/u);
    });
  }

  it("the server's word stays when the owner's own dig of that card, read by the page, ran on several companies", async () => {
    const runId = crypto.randomUUID();
    harness.records = { parent: null, children: [{ parent_run_id: runId, child_run_id: DIG, places: ["w"], mode: "quick", created_at: "2026-12-01T10:00:00.000Z" }] };
    harness.digView = (link) => ({ link, state: "DONE", headline: null, counts: { SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, rewrite: null }) as never;
    publicState.shown = shown(true);
    await mountMap(1600, runId);
    await settle();
    expect(page().querySelector(`[data-row="dig:${DIG}@path:${ADDED}"]`)).not.toBeNull();
    expect(pathCard()!.textContent).not.toMatch(SURE_OF_IT);
  });

  it("a later dig of several companies gives the path its own word", async () => {
    publicState.shown = shown(true);
    await mountMap(1600);
    await settle();
    expect(pathCard()!.textContent).not.toMatch(SURE_OF_IT);
    await unmountMap();
    publicState.shown = shown(false, { settled: "What the later dig settled." });
    await mountMap(1600);
    await settle();
    expect(pathCard()!.textContent).toMatch(/Settled(?! this)/u);
  });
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
