import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { digBoxKey, digTryOf, resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { TAB_KEPT_ITEM, pageStartsAfresh, resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { endSession } from "../../apps/ui/lib/endSession.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { testHttpIdentity } from "../support/httpSession.js";
import {
  advance, buttonsNamed, CATALOG, click, harness, HARNESS_BRIEF, mountMap, openPath, page, panel, PATHS, resetHarness, seededAnswer, seededStory,
  settle, typeInto, unmountMap
} from "./v4-debate-harness.js";

/*
 * A dig's box over a reload, on the owner's map at phone width. The brief, the answers and words given in the box, the picks and the
 * questions picks were put together into come back as they were, and no AI is asked for them again. The page asks the site's own server
 * (tests/support/before-start-server.ts), and what is counted is how many times an AI was asked there, also after eleven minutes, when the
 * server remembers nothing by itself.
 */

// The server's own files are read by their file addresses, which the browser environment does not give; so this file runs in node's
// environment with the browser stand-in put in place first.
await vi.hoisted(async () => {
  const [{ JSDOM }, { populateGlobal }] = await Promise.all([import("jsdom"), import("vitest/runtime")]);
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost:3000/debates", pretendToBeVisual: true });
  populateGlobal(globalThis, dom.window, { bindFunctions: true });
});
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

const site = vi.hoisted(() => ({ client: {} as Record<string, unknown> }));
vi.mock("@/lib/contractClient", async (original) => {
  const real = await original<Record<string, unknown>>();
  return { ...real, contractClient: new Proxy(real.contractClient as object, {
    get: (target, key) => (key in site.client ? site.client[key as string] : Reflect.get(target, key) as unknown)
  }) };
});
import { ContractHttpError, createContractClient } from "@debateai/contract";

const PHONE = 375;
const box = (): HTMLElement | null => page().querySelector<HTMLElement>("[data-dig-brief]");
let server: BeforeStartServer;
const ion = testHttpIdentity("before-start-ion");
/** How many times an AI was asked for a brief, by the server's own count. */
const asked = (): number => server.asked("BRIEF");
/** Everything this tab holds: its storage, and the entry on screen. */
const tab = (): string => JSON.stringify([{ ...window.sessionStorage }, window.history.state]);
/** Who is signed in now; null: no one. */
function signedIn(who: typeof ion | null): void {
  const api = createContractClient("http://server.test/", who === null ? (() => { throw new TypeError("no session"); }) as never : server.fetchInside(who));
  site.client = { digBrief: api.digBrief, startPathCombine: api.startPathCombine,
    readSession: async () => {
      if (who === null) throw new ContractHttpError("REQUEST_REFUSED" as never, 401, "SESSION_REQUIRED" as never);
      return who.authenticated.session;
    } };
}
async function turns(): Promise<void> {
  await act(() => server.answeredInside());
  await settle();
}
let runId = "";

async function open(): Promise<void> {
  runId = await mountMap(PHONE, crypto.randomUUID(), "n-smr");
}
async function openBox(): Promise<void> {
  await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
  await turns();
}
/** The page is gone: its memory is empty; its address and what the tab keeps stay. */
async function leave(): Promise<void> {
  await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
  await unmountMap();
  resetDigKept();
  resetTabKept();
  resetDigUndo();
}
/** It comes back where it stood, eleven minutes later, so nothing the server remembers by itself is left. */
async function reload(width: 375 | 1600 = PHONE): Promise<void> {
  await leave();
  vi.setSystemTime(Date.now() + 11 * 60_000);
  server.restarted();
  await mountMap(width, runId, null, "background", null, undefined, { reload: true });
  await turns();
  await advance(400);
}
const answer = (label: string): HTMLInputElement => [...box()!.querySelectorAll<HTMLLabelElement>("[data-dig-brief-question] label")]
  .find((one) => one.textContent === label)!.querySelector("input")!;

beforeEach(async () => {
  resetHarness();
  resetDigKept();
  server = await beforeStartServer({ identities: [ion], digs: { answer: (id) => seededAnswer(id), story: seededStory, brief: HARNESS_BRIEF } });
  signedIn(server.maria);
  vi.useFakeTimers();
});
afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
  await server.close();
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
    expect(tab()).not.toContain(HARNESS_BRIEF.goal_question);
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

  it("Start is refused as another question is open there now: the brief of the one before goes, and the next opening has a new one written", async () => {
    await open();
    await openBox();
    harness.submit.mockImplementationOnce(async () => ({ kind: "REFUSED", message: "Not now.", pageChanged: { cause: "PUBLIC_DIG_QUESTION_CHANGED" } }) as never);
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 1_000);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(tab()).not.toContain(HARNESS_BRIEF.goal_question);
    vi.setSystemTime(Date.now() + 11 * 60_000);
    server.restarted();
    if (box() === null) await openBox();
    expect(asked()).toBe(2);
  });

  it("the server cannot say for a while who is signed in, and the person opens another box: both boxes are kept, with their briefs", async () => {
    await open();
    await openBox();
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-edit-open]")!);
    await typeInto(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "Which storage covers a cold week?");
    const reads = site.client.readSession;
    site.client = { ...site.client, readSession: async () => { throw new TypeError("offline"); } };
    await leave();
    await mountMap(1600, runId, null, "background", null, undefined, { reload: true });
    await advance(5_000);
    await openPath(PATHS.renew);
    await openBox();
    expect(asked()).toBe(2);
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-edit-open]")!);
    await typeInto(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "What does a new grid cost?");
    await advance(400);
    site.client = { ...site.client, readSession: reads };
    await advance(10_000);
    // Nothing opened or changed under the person's hands.
    expect(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("What does a new grid cost?");
    for (const text of ["Which storage covers a cold week?", "What does a new grid cost?"]) expect(tab()).toContain(text);
    await openPath(PATHS.smr);
    if (box() === null) await openBox();
    expect(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("Which storage covers a cold week?");
    expect(asked()).toBe(2);
  });

  it("the same, and the person opens the very same box again: its words come back into it, and what they gave since stays", async () => {
    await open();
    await openBox();
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-edit-open]")!);
    await typeInto(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "Which storage covers a cold week?");
    const reads = site.client.readSession;
    site.client = { ...site.client, readSession: async () => { throw new TypeError("offline"); } };
    await leave();
    await mountMap(PHONE, runId, null, "background", null, undefined, { reload: true });
    await advance(5_000);
    if (box() === null) await openBox();
    await click(answer("A winter week"));
    site.client = { ...site.client, readSession: reads };
    await advance(10_000);
    expect(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("Which storage covers a cold week?");
    expect(answer("A winter week").checked).toBe(true);
    await advance(400);
    await reload();
    expect(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("Which storage covers a cold week?");
    expect(answer("A winter week").checked).toBe(true);
  });

  it("nothing kept in this tab: the brief is asked for at once, also while who is signed in cannot be read", async () => {
    site.client = { ...site.client, readSession: () => new Promise(() => undefined) };
    await open();
    await openBox();
    expect(asked()).toBe(1);
    expect(box()!.querySelector("[data-dig-brief-goal]")!.textContent).toBe(HARNESS_BRIEF.goal_question);
  });

  it("the box opens by itself only on the page as it comes back, before the person does anything", async () => {
    await open();
    await openBox();
    await leave();
    await mountMap(PHONE, runId, null, "background", null, undefined, { reload: true });
    // The person went on before the box was drawn again.
    window.dispatchEvent(new Event("pointerdown"));
    await turns();
    await advance(400);
    expect(asked()).toBe(1);
    if (box() === null) await openBox();
    expect(box()!.querySelector("[data-dig-brief-goal]")!.textContent).toBe(HARNESS_BRIEF.goal_question);
    expect(asked()).toBe(1);
  });

  it("the router's own part of the entry stays as it is, and the box is in the tab's one item alone", async () => {
    await open();
    window.history.replaceState({ __NA: true, tree: [1] }, "");
    await openBox();
    await advance(400);
    expect(window.history.state).toEqual({ __NA: true, tree: [1] });
    expect(Object.keys(window.sessionStorage)).toEqual([TAB_KEPT_ITEM]);
    expect(window.localStorage).toHaveLength(0);
  });
});

describe("whose the box is", () => {
  const WORRY = "My own private worry about the storage";
  const openAndWrite = async (): Promise<void> => {
    runId = await mountMap(1600, crypto.randomUUID(), "n-smr");
    await openBox();
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-edit-open]")!);
    await typeInto(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, WORRY);
    await advance(400);
    expect(tab()).toContain(WORRY);
    expect(tab()).toContain(HARNESS_BRIEF.goal_question);
  };
  const nothingLeft = (): void => {
    for (const text of [WORRY, HARNESS_BRIEF.goal_question, server.maria.authenticated.session.asker_id]) expect(tab()).not.toContain(text);
  };

  it("signed out after going on to another question of the map: no place of this tab still holds it, on the way back too", async () => {
    await openAndWrite();
    const states: unknown[] = [];
    const pushed = vi.spyOn(window.history, "pushState").mockImplementation((state) => { states.push(state); });
    const replaced = vi.spyOn(window.history, "replaceState");
    states.push(window.history.state);
    await openPath(PATHS.renew);
    await advance(400);
    states.push(...replaced.mock.calls.map(([state]) => state as unknown));
    signedIn(null);
    await act(async () => { await endSession({ logout: async () => undefined as never }, { redirectTo: null }); });
    await advance(400);
    nothingLeft();
    // Every history entry the page wrote, the ones behind the one on screen included, holds none of it.
    for (const text of [WORRY, HARNESS_BRIEF.goal_question]) expect(JSON.stringify(states)).not.toContain(text);
    pushed.mockRestore();
    replaced.mockRestore();
    // The next person at this computer goes back to it: with no session, then as themselves.
    for (const who of [null, ion]) {
      await leave();
      signedIn(who);
      await mountMap(1600, runId, "n-smr");
      await turns();
      await advance(400);
      expect(box()).toBeNull();
      nothingLeft();
    }
  });

  it("a tab that was closed or asleep at the sign-out: the box goes as soon as the page loads for anyone else", async () => {
    for (const who of [null, ion]) {
      signedIn(server.maria);
      await openAndWrite();
      signedIn(who);
      await reload(1600);
      expect(box()).toBeNull();
      nothingLeft();
      await unmountMap();
      resetDigKept();
      resetTabKept();
    }
  });

  const asksBeforeLeaving = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));

  it("signed out in another tab: a page with the person's debate on it is loaded anew, whatever stands on it, and nothing asks to stay", async () => {
    runId = await mountMap(1600, crypto.randomUUID(), "n-smr");
    await click(buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel())[0]!);
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Not added yet.");
    expect(asksBeforeLeaving()).toBe(true);
    // The same person still there: the page stays as it is.
    await act(async () => { announceSessionChange(); });
    await turns();
    expect(pageStartsAfresh()).toBe(false);
    signedIn(ion);
    await act(async () => { announceSessionChange(); });
    await turns();
    expect(pageStartsAfresh()).toBe(true);
    expect(asksBeforeLeaving()).toBe(false);
  });

  it("signed out in another tab with the box still on screen: it has no try any more, and nothing typed in it is kept again", async () => {
    await openAndWrite();
    signedIn(null);
    await act(async () => { announceSessionChange(); });
    await turns();
    expect(pageStartsAfresh()).toBe(true);
    expect(digTryOf(digBoxKey(runId, "path:n-smr"))).toBeNull();
    await typeInto(box()!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, `${WORRY}, and more`);
    await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
    await advance(400);
    nothingLeft();
  });
});

describe("a reload with picks put together for a dig", () => {
  it("the picks, the person's own view and the AI's combined question come back, and nothing is combined again", async () => {
    await putTogether();
    const before = titles();
    expect(before).toHaveLength(2);
    expect(server.asked("COMBINE")).toBe(1);
    expect(before.join(" ")).toContain(COMBINED);
    await reload(1600);
    expect(titles()).toEqual(before);
    expect(page().textContent).toContain("People forget the grid.");
    expect(server.asked("COMBINE")).toBe(1);
    // Taken apart and linked again after the reload, the same cards have their words again.
    await pressIn("apart");
    expect(joined()).toHaveLength(0);
    await pressIn("link");
    await click(panel().querySelector<HTMLButtonElement>("[data-pick-target]")!);
    expect(titles()).toEqual(before);
    // The dig of what came back is what is shown: two paths, the joined one still with the sign its words were written under.
    await click(panel().querySelector<HTMLButtonElement>(".m4PanelDigBtn")!);
    await advance(DIG_UNDO_MS + 100);
    const { paths } = ((harness.submit.mock.calls[0] as unknown[])[6] as { startPaths: { paths: { title: string; combine_ref?: string }[] } }).startPaths;
    expect(paths.map((path) => path.title).sort()).toEqual([...before].sort());
    expect(paths.find((path) => path.title.includes(COMBINED))?.combine_ref).toBeTypeOf("string");
    expect(server.asked("COMBINE")).toBe(1);
  });

  it("words the person wrote on a link, then a link nobody wrote: each comes back as it was, and no AI is asked", async () => {
    await putTogether();
    await typeInto(panel().querySelector<HTMLTextAreaElement>('[data-pick-field="QUESTION"]')!, "My own way to say it?");
    await advance(400);
    await reload(1600);
    expect(panel().querySelector<HTMLTextAreaElement>('[data-pick-field="QUESTION"]')!.value).toBe("My own way to say it?");
    await pressIn("apart");
    expect(joined()).toHaveLength(0);
    await pressIn("link");
    await click([...panel().querySelectorAll<HTMLButtonElement>("[data-pick-target]")].at(-1)!);
    expect(panel().querySelector('[data-pick-act="write"]')).not.toBeNull();
    await reload(1600);
    expect(joined()).toHaveLength(1);
    expect(panel().querySelector('[data-pick-act="write"]')).not.toBeNull();
    expect(server.asked("COMBINE")).toBe(1);
  });

  it("a reload while an AI is still writing the joined path: the link comes back, not left as being written, and its words can be asked for", async () => {
    await putTogether();
    await pressIn("apart");
    await pressIn("link");
    await click([...panel().querySelectorAll<HTMLButtonElement>("[data-pick-target]")].at(-1)!);
    // This answer never comes.
    site.client = { ...site.client, startPathCombine: () => new Promise(() => undefined) };
    await click(panel().querySelector<HTMLButtonElement>('[data-pick-act="write"]')!);
    expect(panel().querySelector('[data-pick-act="write"]')).toBeNull();
    expect(panel().querySelector('[data-pick-field="TITLE"]')).toBeNull();
    await advance(400);
    await reload(1600);
    expect(joined()).toHaveLength(1);
    expect(panel().querySelector('[data-pick-act="write"]')).not.toBeNull();
  });

  it("the server cannot say for a while who is signed in, and the person picks again: the picks of before join the new one, and nothing is combined again", async () => {
    await putTogether();
    await advance(400);
    const reads = site.client.readSession;
    site.client = { ...site.client, readSession: async () => { throw new TypeError("offline"); } };
    await leave();
    await mountMap(1600, runId, null, "background", null, undefined, { reload: true });
    await advance(5_000);
    const viewBack = (): boolean => page().textContent!.includes("People forget the grid.");
    expect(viewBack()).toBe(false);
    await openPath(PATHS.renew);
    await click(buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel())[0]!);
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Dams age as well.");
    await click(buttonsNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel())[0]!);
    site.client = { ...site.client, readSession: reads };
    await advance(10_000);
    expect(viewBack()).toBe(true);
    expect(titles().join(" ")).toContain(COMBINED);
    expect(rows()).toHaveLength(3);
    expect(server.asked("COMBINE")).toBe(1);
    await advance(400);
    for (const text of ["People forget the grid.", "Dams age as well.", COMBINED]) expect(tab()).toContain(text);
  });

  it("another person signs in from another tab while the map stays open: nothing of the first one's picks is written under their id", async () => {
    await putTogether();
    await advance(400);
    for (const text of ["People forget the grid.", COMBINED]) expect(tab()).toContain(text);
    for (const who of [null, ion]) {
      signedIn(who);
      await act(async () => { announceSessionChange(); });
      await turns();
      await advance(400);
      await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
      expect(tab()).not.toContain("People forget the grid.");
      expect(tab()).not.toContain(COMBINED);
      expect(tab()).not.toContain(ion.authenticated.session.asker_id);
    }
  });

  const COMBINED = "Queues and winters together";
  /** The paths the list shows: each linked one, then each ticked card of its own. */
  const joined = (): HTMLElement[] => [...panel().querySelectorAll<HTMLElement>("[data-pick-band]")];
  const own = (): HTMLElement[] => [...panel().querySelectorAll<HTMLElement>("[data-pick-row]")]
    .filter((row) => row.closest("[data-pick-band]") === null && row.querySelector<HTMLInputElement>("[data-pick-box]")!.checked);
  const rows = (): HTMLElement[] => [...joined(), ...own()];
  const titles = (): string[] => [...joined().map((one) => one.querySelector<HTMLTextAreaElement>('[data-pick-field="TITLE"]')?.value ?? ""),
    ...own().map((row) => row.querySelector(".pk-ti")?.textContent ?? "")];
  const pressIn = (name: string): Promise<void> => click(panel().querySelector<HTMLButtonElement>(`[data-pick-act="${name}"]`)!);
  /** Two suggestions put together by the AI into one question, and a view of the person's own. */
  async function putTogether(): Promise<void> {
    runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId);
    harness.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", dig_share_percent: 10, dig_share_by_paths: [3, 5, 6] } as never;
    await mountMap(1600, runId);
    await openPath(PATHS.renew);
    for (let n = 0; n < 2; n += 1) await click(panel().querySelector<HTMLInputElement>("[data-pick-box]:not(:checked)")!);
    await click(buttonsNamed(CATALOG["v4.suggest.ownView"]!, panel())[0]!);
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "People forget the grid.");
    await click(buttonsNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel())[0]!);
    expect(rows()).toHaveLength(3);
    await pressIn("link");
    await click(panel().querySelector<HTMLButtonElement>("[data-pick-target]")!);
    expect(server.asked("COMBINE")).toBe(0);
    await pressIn("write");
    await turns();
  }
});
