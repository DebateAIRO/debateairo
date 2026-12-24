import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContractClient, type ContractClient } from "@debateai/contract";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * A dig's box on a public debate's page over a reload: the brief, the person's own views and their "Keep this dig private" tick come back,
 * and the brief is not written again. The page asks the site's own server (tests/support/before-start-server.ts), and what is counted is how
 * many times an AI was asked there. A reload comes eleven minutes later, when the server remembers nothing by itself.
 */
// The server's own files are read by their file addresses, which the browser environment does not give; so this file runs in node's
// environment with the browser stand-in put in place first.
await vi.hoisted(async () => {
  const [{ JSDOM }, { populateGlobal }] = await Promise.all([import("jsdom"), import("vitest/runtime")]);
  const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { url: "http://localhost:3000/debate/1", pretendToBeVisual: true });
  populateGlobal(globalThis, dom.window, { bindFunctions: true });
});
const lane = vi.hoisted(() => ({ who: "maria" as string | null, room: null as Record<string, unknown> | null, digBrief: null as null | ((...args: unknown[]) => Promise<unknown>), submit: null as null | ((...args: unknown[]) => Promise<unknown>) }));
const GOAL = "Which change to fares is realistic in small towns?";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => undefined,
  contractClient: {
    readSession: async () => {
      if (lane.who === null) throw new TypeError("offline");
      return { asker_id: lane.who };
    },
    readOwnPublicDebate: async () => ({ run_id: null }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    readRunAnswer: async () => { throw new Error("not settled"); },
    readReadingLevel: async () => ({ reading_level: "plain" }),
    digBrief: (...args: unknown[]) => lane.digBrief!(...args)
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", room: lane.room, submit: (...args: unknown[]) => lane.submit!(...args), submitting: false, dialogs: null,
    ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4PublicLaneProvider } from "../../apps/ui/components/v4/V4PublicLane.js";
import { DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { resetTabKept } from "../../apps/ui/lib/v4/tabKept.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const DEBATE: PublicDebate = PublicDebateSchema.parse(seedPublicDebates()[0]);

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let server: BeforeStartServer;
/** How many times an AI was asked for a brief, by the server's own count; and what the page was given each time. */
const asked = (): number => server.asked("BRIEF");
const refs: string[] = [];
const flush = async (): Promise<void> => { await act(() => server.answeredInside(() => vi.advanceTimersByTimeAsync(1))); };
const tab = (): string => JSON.stringify([{ ...window.sessionStorage }, window.history.state]);
const wait = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await flush(); };
async function mount(): Promise<void> {
  const config = { catalog: V4, homeCatalog: {}, newDebateCatalog: {}, locale: "en", crisisCountryHint: null, privateCopyOffered: true };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4PublicLaneProvider debate={DEBATE} lane={config}>
      <PublicDebateOverview debate={DEBATE} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} lane={config} />
    </V4PublicLaneProvider>));
  await flush();
}
async function leave(): Promise<void> {
  await act(async () => { window.dispatchEvent(new Event("beforeunload")); });
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
}
async function reload(): Promise<void> {
  await leave();
  resetDigKept();
  resetTabKept();
  vi.setSystemTime(Date.now() + 11 * 60_000);
  server.restarted();
  resetDigUndo();
  resetPublicDigs();
  await mount();
  await wait(400);
}
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.click(); }); await flush(); };
const box = (): HTMLElement | null => host!.querySelector<HTMLElement>("[data-public-dig]");
const view = (): HTMLTextAreaElement => box()!.querySelector<HTMLTextAreaElement>("textarea[aria-describedby$='-public']")!;
const write = async (value: string): Promise<void> => {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(view(), value);
    view().dispatchEvent(new Event("input", { bubbles: true }));
  });
};
async function openBox(): Promise<void> {
  await click(host!.querySelector<HTMLElement>('[data-row="open:w"], [data-row^="open:w@"]')!);
  await click(host!.querySelector<HTMLButtonElement>("[data-public-panel] [data-public-dig-open]")!);
}

beforeEach(async () => {
  freshTab();
  refs.length = 0;
  lane.who = "maria";
  lane.room = null;
  server = await beforeStartServer({ digs: { publicDebate: DEBATE, brief: { goal_question: GOAL, candidates: ["Fares fall", "Fares stay"], done_when: "Each has a likelihood.",
    already_found: [], questions: [], needs_facts: false, note_for_debaters: "Weigh both." } } });
  const api: ContractClient = createContractClient("http://server.test/", server.fetchInside(server.maria));
  lane.digBrief = async (...args) => {
    const answer = await api.digBrief(...args as Parameters<ContractClient["digBrief"]>);
    if (answer.source === "AI") refs.push(answer.words_ref ?? "");
    return answer;
  };
  vi.useFakeTimers();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
  window.history.replaceState(null, "", "/debate/1");
  resetDigKept();
  resetDigUndo();
  resetPublicDigs();
  lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
});
afterEach(async () => {
  await leave();
  vi.useRealTimers();
  await server.close();
});

describe("the tab goes to Google for the sign-in and comes back", () => {
  it("the box is there with the person's view, and the dig is pressed again as it was: sent once, no brief asked for again", async () => {
    window.history.replaceState(null, "", `/public/debate/${DEBATE.public_ref}`);
    // What is left of their month: the dig is pressed again once the page has read it.
    lane.room = { room: "FITS", plan_id: "PLUS", dig_share_percent: 11 };
    await mount();
    await openBox();
    await write("Towns differ.");
    await wait(400);
    lane.submit = vi.fn(() => new Promise(() => undefined));
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    const first = lane.submit as ReturnType<typeof vi.fn>;
    expect(first).toHaveBeenCalledTimes(1);
    const again = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
    lane.submit = again;
    const trip = await toGoogleAndBack({ purpose: "DIG",
      leave: async () => { await leave(); resetDigKept(); resetTabKept(); resetDigUndo(); resetPublicDigs(); }, load: async () => { resetTabKept(); await mount(); } });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(trip.aside).toContain("Towns differ.");
    await wait(400);
    expect(again).not.toHaveBeenCalled();
    await wait(DIG_UNDO_MS + 400);
    expect(again.mock.calls).toEqual([first.mock.calls[0]]);
    expect(asked()).toBe(1);
    // The box closes with the dig it sent: no Start of the same words is left on the page, and nothing of them in the tab.
    expect(box()).toBeNull();
    await wait(400);
    expect(tab()).not.toContain("Towns differ.");
  });
});

describe("a reload with a public debate's dig box open", () => {
  it("the box comes back with its brief and the person's own view, and the brief is not written again", async () => {
    await mount();
    await openBox();
    await write("Towns differ.");
    await wait(400);
    expect(asked()).toBe(1);
    await reload();
    expect(box()?.querySelector("[data-dig-brief-goal]")?.textContent).toBe(GOAL);
    expect(view().value).toBe("Towns differ.");
    expect(asked()).toBe(1);
    // Written once, for the person, who saw it: one call on the quota, none on the site.
    expect([server.briefCharged(), server.briefSitePaid()]).toEqual([1, 0]);
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    expect(lane.submit).toHaveBeenCalledTimes(1);
    // The dig started: nothing of its box is in this tab any more.
    expect(tab()).not.toContain("Towns differ.");
    expect(tab()).not.toContain(GOAL);
  });

  it("the server cannot say for a while who is signed in, and the person opens the box again: the view of before joins the new one", async () => {
    await mount();
    await openBox();
    await write("Towns differ.");
    await wait(400);
    lane.who = null;
    await leave();
    resetDigKept();
    resetTabKept();
    await mount();
    await wait(5_000);
    if (box() === null) await openBox();
    expect(view().value).toBe("");
    await write("Buses matter too.");
    lane.who = "maria";
    await wait(10_000);
    const views = (): string[] => [...box()!.querySelectorAll<HTMLTextAreaElement>("textarea[aria-describedby$='-public']")].map((one) => one.value);
    expect(views()).toEqual(["Buses matter too.", "Towns differ."]);
    await wait(400);
    for (const text of views()) expect(tab()).toContain(text);
  });

  it("with \"Keep this dig private\" ticked: ticked again, and neither kind of brief is asked for again", async () => {
    await mount();
    await openBox();
    await click(box()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await wait(400);
    // Each kind of dig has a brief signed for it, and both read the same page, so the server had them written once.
    expect(refs).toHaveLength(2);
    expect(asked()).toBe(1);
    await reload();
    expect(box()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked).toBe(true);
    await click(box()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    expect(box()!.querySelector("[data-dig-brief-goal]")?.textContent).toBe(GOAL);
    expect(refs).toHaveLength(2);
    expect(asked()).toBe(1);
    // Unticked, the dig goes with the brief of the public dig (the first one written), never the private copy's.
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    expect(vi.mocked(lane.submit!).mock.calls[0]![6]).toMatchObject({ digBriefRef: refs[0] });
  });

  it("a brief Start found out of date goes, and the person's words stay: only then is it written again", async () => {
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: "Not now.", startPathsStale: true }));
    await mount();
    await openBox();
    await write("Towns differ.");
    expect(asked()).toBe(1);
    // The box stood open longer than the server remembers a brief by itself.
    vi.setSystemTime(Date.now() + 11 * 60_000);
    server.restarted();
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    expect(asked()).toBe(2);
    expect(view().value).toBe("Towns differ.");
    await reload();
    expect(view().value).toBe("Towns differ.");
    expect(asked()).toBe(2);
  });

  it.each([["another question is open there now", "PUBLIC_DIG_QUESTION_CHANGED", 2], ["the dig above is gone", "PUBLIC_DIG_PARENT_GONE", 1]] as const)(
    "Start is refused as %s: the person's words stay, and a brief is written again only for another question", async (_name, cause, written) => {
      lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: "Not now.", pageChanged: { cause } }));
      await mount();
      await openBox();
      await write("Towns differ.");
      vi.setSystemTime(Date.now() + 11 * 60_000);
      server.restarted();
      await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
      await wait(DIG_UNDO_MS + 400);
      expect(lane.submit).toHaveBeenCalledTimes(1);
      // Nothing is asked under the person's hands.
      expect(asked()).toBe(1);
      expect(view().value).toBe("Towns differ.");
      await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-cancel]")!);
      await click(host!.querySelector<HTMLButtonElement>("[data-public-panel] [data-public-dig-open]")!);
      expect(asked()).toBe(written);
      expect(view().value).toBe("Towns differ.");
    });
});
