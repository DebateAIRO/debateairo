// @vitest-environment jsdom

import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { digBoxKey, digTryOf, resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import type { StartCombineResponse } from "../../packages/contract/src/index.js";
import {
  advance, buttonsNamed, CATALOG, click, harness, HARNESS_BRIEF, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, settle,
  typeInto, unmountMap
} from "./v4-debate-harness.js";

/*
 * A dig's box over a reload, on the owner's map at phone width. The brief, the answers and words given in the box, the picks and the
 * questions picks were put together into come back as they were, and no AI is asked for them again. The server of this suite remembers
 * nothing, as the real one ten minutes later, so every request it gets is an AI call made and counted.
 */

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

const server = vi.hoisted(() => ({ who: "maria", combines: 0 }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<Record<string, unknown>>();
  return {
    ...real,
    contractClient: new Proxy(real.contractClient as object, {
      get: (target, key) => {
        if (key === "readSession") return async () => ({ asker_id: server.who });
        if (key === "startPathCombine") {
          return async (): Promise<StartCombineResponse> => {
            server.combines += 1;
            return { source: "AI", title: "Lulls and the gap", question: "How do lulls and the gap add up?", combine_ref: "r.s" };
          };
        }
        return Reflect.get(target, key) as unknown;
      }
    })
  };
});

const PHONE = 375;
const box = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-dig-brief]");
const asked = (): number => harness.briefRequests.length;
const entry = (): string => JSON.stringify(window.history.state) ?? "";
let runId = "";

async function open(): Promise<void> {
  runId = await mountMap(PHONE, crypto.randomUUID(), "n-smr");
}
async function openBox(): Promise<void> {
  await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
  await settle();
}
/** The page is gone and comes back where it stood: its memory is empty, its address and its history entry stay. */
async function reload(): Promise<void> {
  await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
  await unmountMap();
  resetDigKept();
  resetDigUndo();
  await mountMap(PHONE, runId, null, "background", null, undefined, { reload: true });
  await advance(400);
}
const answer = (label: string): HTMLInputElement => [...box()!.querySelectorAll<HTMLLabelElement>("[data-dig-brief-question] label")]
  .find((one) => one.textContent === label)!.querySelector("input")!;

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  resetDigKept();
  harness.brief = "AI";
  server.who = "maria";
  server.combines = 0;
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("a reload with a dig's box open", () => {
  it("the box comes back with its brief, the answer and the words the person gave, and the brief is not written again", async () => {
    await open();
    await openBox();
    expect(asked()).toBe(1);
    await click(answer("A winter week"));
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-edit-open]")!);
    await typeInto(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "Which storage covers a cold week?");
    const tried = digTryOf(digBoxKey(runId, "path:n-smr"));
    await reload();
    expect(asked()).toBe(1);
    expect(box()?.getAttribute("data-dig-brief")).toBe("ready");
    expect(answer("A winter week").checked).toBe(true);
    expect(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("Which storage covers a cold week?");
    // The box is still the same try.
    expect(tried).not.toBeNull();
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toEqual(tried);
    // Its Start sends what the person sees.
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(String(harness.submit.mock.calls[0]![0])).toContain("Which storage covers a cold week?");
    expect(String(harness.submit.mock.calls[0]![0])).toContain("A winter week");
  });

  it("Cancel closes the box and keeps its brief: opened again, or after a reload, it is not written again", async () => {
    await open();
    await openBox();
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-cancel]")!);
    await openBox();
    expect(asked()).toBe(1);
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-cancel]")!);
    await reload();
    expect(box()).toBeNull();
    await openBox();
    expect(box()!.querySelector("[data-dig-brief-goal]")!.textContent).toBe(HARNESS_BRIEF.goal_question);
    expect(asked()).toBe(1);
  });

  it("the dig started: its box is gone from this tab, and the next dig of the same place gets a brief and a try of its own", async () => {
    await open();
    await openBox();
    const first = digTryOf(digBoxKey(runId, "path:n-smr"));
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    // Within the Undo window nothing is lost yet.
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toEqual(first);
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toBeNull();
    expect(entry()).not.toContain(HARNESS_BRIEF.goal_question);
    await reload();
    expect(box()).toBeNull();
    await openBox();
    expect(asked()).toBe(2);
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))!.id).not.toBe(first!.id);
  });

  it("Start finds the brief out of date: the brief goes, the box's try and its other words stay, and only then is it written again", async () => {
    await open();
    await openBox();
    const tried = digTryOf(digBoxKey(runId, "path:n-smr"));
    harness.submit.mockImplementationOnce(async () => ({ kind: "REFUSED", message: "Not now.", startPathsStale: true }) as never);
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toEqual(tried);
    await reload();
    if (box() === null) await openBox();
    expect(asked()).toBe(2);
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toEqual(tried);
  });

  it("an older entry of this tab still holds the box of a dig that has started since: it does not come back", async () => {
    await open();
    await openBox();
    await advance(400);
    const older = window.history.state as unknown;
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 1_000);
    await unmountMap();
    window.history.replaceState(older, "");
    await mountMap(PHONE, runId, null, "background", null, undefined, { reload: true });
    await advance(400);
    expect(box()).toBeNull();
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toBeNull();
    expect(entry()).not.toContain(HARNESS_BRIEF.goal_question);
  });

  it("signed out: nothing of the box stays in the entry", async () => {
    await open();
    await openBox();
    await advance(400);
    expect(entry()).toContain(HARNESS_BRIEF.goal_question);
    await act(async () => { announceSessionChange(); });
    expect(entry()).not.toContain(HARNESS_BRIEF.goal_question);
    expect(entry()).not.toContain("maria");
  });

  it("another person signed in on this tab: they see nothing of it, and it leaves the entry", async () => {
    await open();
    await openBox();
    await advance(400);
    server.who = "ion";
    await reload();
    expect(box()).toBeNull();
    expect(entry()).not.toContain(HARNESS_BRIEF.goal_question);
  });

  it("the router's own part of the entry stays, and nothing is written to the browser's storage", async () => {
    const storage = vi.spyOn(Storage.prototype, "setItem");
    await open();
    window.history.replaceState({ __NA: true, tree: [1] }, "");
    await openBox();
    await advance(400);
    expect(window.history.state).toMatchObject({ __NA: true, tree: [1] });
    expect(storage).not.toHaveBeenCalled();
    storage.mockRestore();
  });
});

describe("a reload with picks put together for a dig", () => {
  it("the picks, the person's own view and the AI's combined question come back, and nothing is combined again", async () => {
    runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId);
    harness.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", dig_share_percent: 10, dig_share_by_paths: [3, 5, 6] } as never;
    await mountMap(1600, runId);
    await openPath(PATHS.renew);
    for (let n = 0; n < 2; n += 1) await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]:not(:checked)")!);
    await click(buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel())[0]!);
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "People forget the grid.");
    await click(buttonsNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel())[0]!);
    const rows = (): HTMLElement[] => [...page().querySelectorAll<HTMLElement>(".m4DigPaths .a4StartRow")];
    const titles = (): string[] => rows().map((row) => row.querySelector(".a4StartRowTitle")?.textContent ?? "");
    expect(rows()).toHaveLength(3);
    await click(rows()[0]!.querySelector<HTMLButtonElement>(".a4StartRowMore")!);
    await click([...rows()[0]!.querySelectorAll<HTMLButtonElement>("[role=menuitem]")].find((one) => one.textContent === CATALOG["v4.start.menu.combineWith"])!);
    await click(rows()[1]!.querySelector<HTMLButtonElement>(".a4StartRowButton")!);
    await settle();
    expect(server.combines).toBe(1);
    const before = titles();
    expect(before).toHaveLength(2);
    expect(before.join(" ")).toContain("Lulls and the gap");
    await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
    await unmountMap();
    resetDigKept();
    await mountMap(1600, runId, null, "background", null, undefined, { reload: true });
    await advance(400);
    expect(titles()).toEqual(before);
    expect(page().textContent).toContain("People forget the grid.");
    expect(server.combines).toBe(1);
  });
});
