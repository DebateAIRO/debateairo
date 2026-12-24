// @vitest-environment jsdom
/**
 * UX review finding 24, design C at the foot of every page (components/v4/V4RunDock.tsx): while a person's own debate runs, the bar
 * at the foot of the page they are on counts its paths, draws the meter and says when it is usually ready; a tap opens it; when it
 * is over it says "Your answer is ready" until pressed or closed. On the debate's own page it is solid and the page's own note says
 * the ending. Digs keep their own notes. Every run and question is made up.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setPathname } from "next/navigation";
import { ContractHttpError, type RunProjection } from "@debateai/contract";
import { V4RunDock } from "../../apps/ui/components/v4/V4RunDock.js";
import { announceSessionChange } from "../../apps/ui/components/support/sessionChange.js";
import { LINGER_MS, LOOK_EVERY_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { SESSION_ANSWER_LATE_MS } from "../../apps/ui/lib/v4/sessionDoubt.js";
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";
import { loadedAt } from "../support/page-door.js";

const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const RUN = "55555555-5555-4555-8555-555555550024";
const DIG = "55555555-5555-4555-8555-555555550025";
const QUESTION = "Should the library open on Sundays?";
const READY_BY = new Date(2026, 11, 14, 14, 38);

const server = vi.hoisted(() => ({ run: null as unknown, reads: [] as string[], lists: 0, signedOut: false, over: false, notTheirs: false, slow: null as Promise<void> | null }));
vi.mock("@/lib/contractClient", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/contractClient.js")>()),
  holdsNoSession: () => server.signedOut,
  contractClient: {
    readAnswerIndex: async () => ((server.lists += 1), {  items: [], limit: 12, offset: 0, total: 2, open_runs: [
      { run_ref: DIG, question_line: "Dig: why Sundays?", state: "RUNNING", terminal_reason: null, created_at_sequence: 9, dug_from: RUN },
      { run_ref: RUN, question_line: QUESTION, state: "RUNNING", terminal_reason: null, created_at_sequence: 8, dug_from: null }
    ] }),
    readRun: async (id: string) => {
      server.reads.push(id);
      await server.slow;
      if (server.over) {
        // As the site's client does with such an answer: the browser's cookie goes.
        server.signedOut = true;
        throw new ContractHttpError("SESSION_REQUIRED", 401, "x", "SESSION_REQUIRED");
      }
      if (server.notTheirs) throw new ContractHttpError("NOT_FOUND", 404, "x", "RUN_NOT_FOUND");
      return server.run;
    }
  }
}));

class ResizeObserverStub {
  observe(): void {}
  disconnect(): void {}
}

function running(state: RunProjection["state"] = "RUNNING"): RunProjection {
  const paths = [["ARGUED", null], ["LOOKING", "ARGUING"], ["LOOKING", "CHECKING"]] as const;
  return {
    run_ref: RUN, question_line: QUESTION, state, terminal_reason: null, hold_until: null,
    branches: { source: "MENU", width: 3, more: [], also_raised: [], main_trust: null, carry_on_to_report: false,
      paths: paths.map(([branch], index) => ({ path_id: `b${String(index + 1)}`, order: index + 1, title: "A path", question: "A path?",
        author: "AI", viewpoints: [], state: branch, root_node_id: null, outcome: null })) },
    path_progress: paths.map(([, step], index) => ({ path_id: `b${String(index + 1)}`, step, points: [], findings: [] })),
    ...(state === "RUNNING" ? { ready_by: READY_BY.toISOString() } : {})
  } as unknown as RunProjection;
}

let host: HTMLDivElement;
let root: Root;
async function flush(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
async function mount(pathname: string): Promise<void> {
  setPathname(pathname);
  loadedAt(pathname);
  host = document.createElement("div");
  host.className = "appShell";
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(<V4RunDock catalog={EN} locale="en" />);
  });
  await flush();
  await flush();
}
const dock = () => host.querySelector<HTMLElement>("[data-run-dock]");

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: new Date(2026, 11, 14, 14, 33) });
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  server.run = running();
  server.reads = [];
  server.lists = 0;
  server.signedOut = false;
  server.over = false;
  server.notTheirs = false;
  server.slow = null;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.documentElement.style.removeProperty("--run-dock-room");
});

describe("the bar at the foot of every page", () => {
  it("on another page: one line for the person's own debate, the opened band with its question and a way to it; digs are not shown", async () => {
    await mount("/debates");
    const line = dock()?.querySelector(".rdSlim .rdLine");
    expect(line?.textContent).toContain("1 of 3 paths ready");
    expect(line?.textContent).toContain("Usually ready by 14:38");
    const full = dock()!.querySelector(".rdFull")!;
    expect(full.querySelector(".rdQ")?.textContent).toBe(QUESTION);
    expect(full.querySelector<HTMLAnchorElement>("a.link")?.getAttribute("href")).toBe(`/debates/${RUN}`);
    expect(full.querySelector("[role=img]")?.getAttribute("aria-label")).toBe("1 of 3 paths ready. Still working: Arguing for and against, Checking each point");
    expect(dock()!.querySelector("[role=group]")?.getAttribute("aria-label")).toBe("Your debate: 1 of 3 paths ready");
    expect(server.reads).toEqual([RUN]);
    expect(dock()!.querySelectorAll(".rdRow")).toHaveLength(1);
  });

  it("a tap opens it and Escape closes it", async () => {
    await mount("/debates");
    const group = dock()!.querySelector<HTMLElement>(".rdRun")!;
    await act(async () => group.click());
    expect(group.classList.contains("open")).toBe(true);
    await act(async () => group.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(group.classList.contains("open")).toBe(false);
  });

  it("when it is over: solid by itself, \"Your answer is ready\", until Read your answer or close", async () => {
    await mount("/debates");
    server.run = running("SETTLED");
    await flush(10_000);
    const done = dock()?.querySelector("[data-run-dock-ended=READY]");
    expect(done?.textContent).toContain("Your answer is ready");
    expect(done?.textContent).toContain(`Finished 14:33 · ${QUESTION}`);
    expect(done?.querySelector("a.btn")?.getAttribute("href")).toBe(`/debates/${RUN}`);
    expect(dock()!.querySelector(".rdRun")).toBeNull();
    await act(async () => done!.querySelector<HTMLButtonElement>("button.rdX")!.click());
    expect(dock()).toBeNull();
  });

  it("taken back by its person while it waited: the bar leaves and says nothing of an ending; any other failure is said", async () => {
    server.run = { ...running(), state: "WAITING", branches: null, path_progress: [], ready_by: null } as unknown as RunProjection;
    await mount("/debates");
    expect(dock()).not.toBeNull();
    server.run = { ...running("FAILED"), terminal_reason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON" } as RunProjection;
    await flush(10_000);
    expect(dock()).toBeNull();
    await act(async () => root.unmount());
    server.run = running();
    await mount("/debates");
    server.run = { ...running("FAILED"), terminal_reason: "RUN_SETUP_FAILED:PLAN_CHANGED" } as RunProjection;
    await flush(10_000);
    expect(dock()?.querySelector("[data-run-dock-ended=FAILED]")).not.toBeNull();
  });

  it("on the debate's own page: solid, without its question or a way to itself, and the page says the ending", async () => {
    await mount(`/debates/${RUN}`);
    const group = dock()!.querySelector(".rdRun")!;
    expect(group.classList.contains("own")).toBe(true);
    expect(group.querySelector(".rdQ")).toBeNull();
    expect(group.querySelector("a.link")).toBeNull();
    server.run = running("SETTLED");
    await flush(10_000);
    expect(dock()).toBeNull();
  });

  it.each(["debateai:session-changed", "debateai:staff-session-ended"])("signed out while the page stays (%s): the bar goes at once and asks nothing more, until somebody signs in", async (event) => {
    await mount("/public/debate/f1000000-0000-4000-8000-000000000001");
    expect(dock()).not.toBeNull();
    server.signedOut = true;
    server.reads = [];
    server.lists = 0;
    act(() => { window.dispatchEvent(new Event(event)); });
    expect(dock()).toBeNull();
    await flush(120_000);
    expect(dock()).toBeNull();
    expect([server.lists, server.reads]).toEqual([0, []]);
    server.signedOut = false;
    await act(async () => { window.dispatchEvent(new Event(event)); });
    await flush();
    await flush();
    expect(dock()).not.toBeNull();
    expect(server.lists).toBe(1);
  });

  describe("\"Your answer is ready\" stands", () => {
    const ready = (): boolean => dock()?.textContent?.includes("Your answer is ready") === true;
    beforeEach(async () => {
      await mount("/settings");
      server.run = running("SETTLED");
      await flush(10_000);
      expect(ready()).toBe(true);
    });

    it("a session that is only renewed is no sign-out: it stays, and the list is read again", async () => {
      server.lists = 0;
      await act(async () => { window.dispatchEvent(new Event("debateai:staff-session-ended")); });
      await flush();
      await flush();
      expect(ready()).toBe(true);
      expect(server.lists).toBe(1);
    });

    it("a new session that cannot read that debate is another person's: it goes", async () => {
      server.notTheirs = true;
      await act(async () => { window.dispatchEvent(new Event("debateai:staff-session-ended")); });
      await flush();
      expect(ready()).toBe(false);
    });

    it.each([
      ["a real sign-out", new CustomEvent("debateai:staff-session-ended", { detail: { ended: true } }), false],
      ["a browser that holds no session any more", new Event("debateai:staff-session-ended"), true],
      ["somebody else on the page", new Event("debateai:session-changed"), false]
    ])("%s: it goes at once", (_what, event, none) => {
      server.signedOut = none;
      act(() => { window.dispatchEvent(event); });
      expect(ready()).toBe(false);
    });
  });

  it("signed out in another tab: the bar goes at once and asks nothing more, on whatever page it is", async () => {
    await mount("/pricing");
    expect(dock()).not.toBeNull();
    server.signedOut = true;
    server.reads = [];
    act(() => announceSessionChange());
    expect(dock()).toBeNull();
    await flush(120_000);
    expect(server.reads).toEqual([]);
  });

  it.each([["runs", "RUNNING"], ["is ready", "SETTLED"]] as const)("another session, and the server takes long to say what is theirs: a debate that %s steps off the bar, and is back with the answer", async (_what, state) => {
    await mount("/pricing");
    server.run = running(state);
    await flush(10_000);
    let answer: () => void = () => undefined;
    server.slow = new Promise((done) => { answer = done; });
    await act(async () => announceSessionChange());
    await flush(SESSION_ANSWER_LATE_MS - 1);
    expect(dock()).not.toBeNull();
    await flush(1);
    expect(dock()).toBeNull();
    server.slow = null;
    answer();
    await flush();
    await flush();
    expect(dock()).not.toBeNull();
    await flush(120_000);
    expect(dock()).not.toBeNull();
  });

  it("another session, and the reads fail: the bar steps off at once, until one says what is theirs", async () => {
    await mount("/pricing");
    server.slow = Promise.reject(new ContractHttpError("BUSY", 503, "x", "BUSY"));
    await act(async () => announceSessionChange());
    await flush();
    expect(dock()).toBeNull();
    server.slow = null;
    await flush(40_000);
    expect(dock()).not.toBeNull();
  });

  it("a finished debate deleted on another page leaves the bar", async () => {
    const line = new LiveLineStandIn();
    vi.stubGlobal("fetch", liveLineFetch(line, () => true));
    vi.spyOn(document, "cookie", "get").mockReturnValue(`__Host-debateai-csrf=${"a".repeat(43)}`);
    await mount("/pricing");
    server.run = running("SETTLED");
    await flush(10_000);
    await flush(SETTLE_MS);
    expect(dock()?.textContent).toContain("Your answer is ready");
    line.change("LIST");
    await flush(TELL_GAP_MS);
    expect(dock()?.textContent).toContain("Your answer is ready");
    server.notTheirs = true;
    line.change("LIST");
    await flush(TELL_GAP_MS);
    await flush();
    expect(dock()).toBeNull();
    // Nothing is listened to for a bar that says nothing.
    await flush(LINGER_MS + SETTLE_MS);
    expect(line.openLines).toBe(0);
  });

  it("the session ended and no tab says so: the bar leaves with the first refused read, and nothing more is asked", async () => {
    await mount("/pricing");
    expect(dock()).not.toBeNull();
    server.over = true;
    await flush(10_000);
    expect(dock()).toBeNull();
    server.reads = [];
    await flush(120_000);
    expect(server.reads).toEqual([]);
  });

  it("the session ended while the bar only says that an answer is ready: the refused line takes it away", async () => {
    const line = new LiveLineStandIn();
    vi.stubGlobal("fetch", liveLineFetch(line, () => !server.over));
    vi.spyOn(document, "cookie", "get").mockImplementation(() => (server.signedOut ? "" : `__Host-debateai-csrf=${"w".repeat(43)}`));
    vi.spyOn(document, "cookie", "set").mockImplementation(() => { server.signedOut = true; });
    await mount("/pricing");
    server.run = running("SETTLED");
    await flush(10_000);
    await flush(SETTLE_MS);
    expect(dock()?.textContent).toContain("Your answer is ready");
    server.over = true;
    line.closeAll();
    await flush(LOOK_EVERY_MS);
    expect(dock()).toBeNull();
  });

  it("put away by the browser: the bar is empty by then, and says what runs now once it has been read again", async () => {
    await mount("/pricing");
    expect(dock()).not.toBeNull();
    const keeps = (kind: string): void => { act(() => { window.dispatchEvent(Object.assign(new Event(kind), { persisted: true })); }); };
    keeps("pagehide");
    expect(dock()).toBeNull();
    keeps("pageshow");
    expect(dock()).toBeNull();
    await flush();
    await flush();
    expect(dock()).not.toBeNull();
    // A page the browser took out without having told it that it was put away.
    server.signedOut = true;
    keeps("pageshow");
    expect(dock()).toBeNull();
  });

  it("signed out, a new page asks again, as a page opened afresh does", async () => {
    await mount("/debates");
    server.signedOut = true;
    act(() => { window.dispatchEvent(new Event("debateai:session-changed")); });
    server.signedOut = false;
    await act(async () => { setPathname("/pricing"); root.render(<V4RunDock catalog={{ ...EN }} locale="en" />); });
    await flush();
    await flush();
    expect(dock()).not.toBeNull();
  });

  it("nothing running: no bar, and no room kept", async () => {
    server.run = running("SETTLED");
    await mount("/debates");
    expect(dock()).toBeNull();
    expect(document.documentElement.style.getPropertyValue("--run-dock-room")).toBe("");
  });

  it("covers nothing a page pins to the window's foot: the start bar, the phone's map bar, the map panel's tray and dig block sit above it", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/96-run-dock.css"), "utf8");
    for (const rule of [
      ".appShell:has(> .runDock) :is(.ap-start,.mp-sStackPhone){bottom:var(--run-dock-room,0px)}",
      ".appShell:has(> .runDock) .m4DebPanelCol > .mp-pTray.m4DebTrayDock{bottom:var(--run-dock-room,0px)}",
      ".appShell:has(> .runDock) .mp-pBody > .mp-pFoot.m4PanelDig{bottom:calc(var(--v4-dock-room,0px) + var(--run-dock-room,0px))}",
      ".appShell:has(> .runDock):has(.mp-sStackPhone):not(:has(.consentBar)) .supportWidget{bottom:calc(16px + var(--v4-stack-room,0px) + var(--run-dock-room,0px))}"
    ]) expect(css, rule).toContain(rule);
    // A phone has no room for the tall start bar and this one together; it has for the short one, while a path is being linked.
    expect(css).toMatch(/@media \(max-width:640px\)\{\s*\.appShell:has\(> \.runDock\) \.ap-start:not\(:has\(\.ap-startLink\)\)\{position:static\}/u);
    // A control the keyboard reaches is scrolled clear of the bar and of what sits above it (WCAG 2.4.11).
    expect(css).toMatch(/html:has\(\.appShell > \.runDock\)[^{]*\{scroll-padding-block-end:calc\(var\(--run-dock-room,0px\) \+ max\(/u);
  });
});
