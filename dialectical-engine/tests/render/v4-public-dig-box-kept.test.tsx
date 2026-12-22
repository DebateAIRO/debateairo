// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type DigBriefRequest, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * A dig's box on a public debate's page over a reload: the brief, the person's own views and their "Keep this dig private" tick come back,
 * and the brief is not written again. The server of this suite remembers nothing, as the real one ten minutes later: every request it gets
 * is an AI call made and counted.
 */
const lane = vi.hoisted(() => ({ briefs: [] as unknown[], submit: null as null | ((...args: unknown[]) => Promise<unknown>) }));
const GOAL = "Which change to fares is realistic in small towns?";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, refresh: () => undefined }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => undefined,
  contractClient: {
    readSession: async () => ({ asker_id: "maria" }),
    readOwnPublicDebate: async () => ({ run_id: null }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    readRunAnswer: async () => { throw new Error("not settled"); },
    readReadingLevel: async () => ({ reading_level: "plain" }),
    digBrief: async (request: DigBriefRequest) => {
      lane.briefs.push(request);
      return { source: "AI", brief: { goal_question: GOAL, candidates: ["Fares fall", "Fares stay"], done_when: "Each has a likelihood.", already_found: [],
        questions: [], needs_facts: false, note_for_debaters: "Weigh both." }, words_ref: `c2ln.${String(lane.briefs.length)}` };
    }
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "premium", room: null, submit: (...args: unknown[]) => lane.submit!(...args), submitting: false, dialogs: null,
    ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4PublicLaneProvider } from "../../apps/ui/components/v4/V4PublicLane.js";
import { DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const DEBATE: PublicDebate = PublicDebateSchema.parse(seedPublicDebates()[0]);

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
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

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 375 });
  window.history.replaceState(null, "", "/debate/1");
  resetDigKept();
  resetDigUndo();
  resetPublicDigs();
  lane.briefs = [];
  lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
});
afterEach(async () => {
  await leave();
  vi.useRealTimers();
});

describe("a reload with a public debate's dig box open", () => {
  it("the box comes back with its brief and the person's own view, and the brief is not written again", async () => {
    await mount();
    await openBox();
    await write("Towns differ.");
    await wait(400);
    expect(lane.briefs).toHaveLength(1);
    await reload();
    expect(box()?.querySelector("[data-dig-brief-goal]")?.textContent).toBe(GOAL);
    expect(view().value).toBe("Towns differ.");
    expect(lane.briefs).toHaveLength(1);
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    expect(lane.submit).toHaveBeenCalledTimes(1);
    // The dig started: nothing of its box is in the entry any more.
    expect(JSON.stringify(window.history.state)).not.toContain("Towns differ.");
    expect(JSON.stringify(window.history.state)).not.toContain(GOAL);
  });

  it("with \"Keep this dig private\" ticked: ticked again, and neither kind of brief is asked for again", async () => {
    await mount();
    await openBox();
    await click(box()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    await wait(400);
    expect(lane.briefs).toHaveLength(2);
    await reload();
    expect(box()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!.checked).toBe(true);
    await click(box()!.querySelector<HTMLInputElement>("[data-private-copy-keep]")!);
    expect(box()!.querySelector("[data-dig-brief-goal]")?.textContent).toBe(GOAL);
    expect(lane.briefs).toHaveLength(2);
    // Unticked, the dig goes with the brief of the public dig (the first one written), never the private copy's.
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    expect(vi.mocked(lane.submit!).mock.calls[0]![6]).toMatchObject({ digBriefRef: "c2ln.1" });
  });

  it("a brief Start found out of date goes, and the person's words stay: only then is it written again", async () => {
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: "Not now.", startPathsStale: true }));
    await mount();
    await openBox();
    await write("Towns differ.");
    await click(box()!.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await wait(DIG_UNDO_MS + 400);
    expect(lane.briefs).toHaveLength(2);
    expect(view().value).toBe("Towns differ.");
    await reload();
    expect(view().value).toBe("Towns differ.");
    expect(lane.briefs).toHaveLength(2);
  });
});
