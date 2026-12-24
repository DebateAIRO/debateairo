// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { askSignInAgain, closeSignInAgain, hostSignInAgain } from "../../apps/ui/lib/signInAgain.js";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { addDig, DIG_UNDO_MS, readDigUndo, type DigUndoResult } from "../../apps/ui/lib/v4/digUndo.js";
import { noArrow, unDot } from "../../apps/ui/components/v4/V4MapUndoNote.js";
import type { V4AskOutcome } from "../../apps/ui/lib/v4/useV4Ask.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import type { DigLink, DigView, V4Path } from "../../apps/ui/lib/v4/types.js";
import {
  advance, branch, buttonNamed, buttonsNamed, CATALOG, click, expandBranch, harness, mountMap, openPath, page, panel, PATHS,
  resetHarness, seededAnswer, seededStory, settle, typeInto, unmountMap
} from "./v4-debate-harness.js";
import { resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { digPart, HARNESS_BRIEF } from "./v4-debate-harness.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => (await import("./v4-debate-harness.js")).loadMock(await original()));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));
// The dig brief is the harness's: none unless a test asks for one, so "Dig here" starts the dig as these tests read it.
vi.mock("@/lib/v4/digBrief", async (original) => (await import("./v4-debate-harness.js")).digBriefMock(await original()));

/*
 * V4 UX fixes (owner picks 3 Nov 2026) on the map page, clicked through in jsdom: the shared Undo note on the dig side
 * (journey-f21), several digs each with its own Undo and the note travelling to other pages (dig-d3 A), the seed on the
 * map (dig-d3 B; since the owner's 5 Nov answer 22 A, journey-f2's still "being looked into" look, never dashed), focus and Esc (dig-f7), the note's words (dig-f8), staying where the person is (dig-f10), and on
 * a phone the one bottom stack with its pinned bar (journey-d3, dig-f16, dig-f17).
 */

const word = (key: string, values: Record<string, string | number> = {}): string =>
  Object.entries(values).reduce((line, [name, value]) => line.replaceAll(`{${name}}`, String(value)), CATALOG[key]!);
const notes = (): HTMLElement[] => [...page().querySelectorAll<HTMLElement>(".m4Undo")];
const noteUndos = (): HTMLButtonElement[] => [...page().querySelectorAll<HTMLButtonElement>(".m4Undo .m4UndoBtn")];
const stack = (): HTMLElement | null => page().querySelector<HTMLElement>(".m4Stack");

function room(extra: Partial<AskRoom> = {}): AskRoom {
  return { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", ...extra } as AskRoom;
}

/** Presses a button the way a person does: it gets focus, then the click. */
async function press(button: HTMLElement): Promise<void> {
  await act(async () => {
    button.focus();
    button.click();
  });
  await settle();
}

async function escape(): Promise<void> {
  await act(async () => {
    document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  });
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
});

afterEach(async () => {
  await unmountMap();
  vi.useRealTimers();
});

describe("several digs, each with its own Undo (dig-d3 A)", () => {
  it("other dig buttons stay active; undoing one never touches the other; only the other is sent", async () => {
    const runId = await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(2_000);
    await openPath(PATHS.nuclear);
    const second = buttonNamed(CATALOG["v4.panel.dig"]!, panel());
    expect(second.disabled).toBe(false);
    expect(second.getAttribute("aria-disabled")).toBeNull();
    await press(second);
    expect(notes()).toHaveLength(2);
    expect(noteUndos()).toHaveLength(2);
    await click(noteUndos()[0]!);
    expect(notes()[0]!.textContent).toContain(CATALOG["v4.undo.cancelled"]);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]![3]).toEqual({ parent_run_id: runId, places: ["path:n-nuclear"], mode: "quick" });
  });

  it("the place being dug says it is starting, with its Undo; pressing it again starts nothing more", async () => {
    await mountMap();
    await openPath(PATHS.smr);
    const dig = buttonNamed(CATALOG["v4.panel.dig"]!, panel());
    await press(dig);
    expect(panel().textContent).toContain(CATALOG["v4.panel.digStarting"]);
    expect(panel().textContent).not.toContain(CATALOG["v4.panel.digBusy"]);
    expect(dig.getAttribute("aria-disabled")).toBe("true");
    await click(dig);
    expect(readDigUndo()).toHaveLength(1);
    await click(panel().querySelector<HTMLButtonElement>(".m4DigStartingUndo")!);
    expect(panel().textContent).not.toContain(CATALOG["v4.panel.digStarting"]);
    await advance(20_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });
});

describe("a dig whose sign-in ended, and the person did not sign in again", () => {
  const CANCELLED = CATALOG["v4.undo.cancelled"]!;
  /** The dialog over the page, as a request meets it: asked, then closed by the person. */
  const declined = async (): Promise<V4AskOutcome> => {
    const answered = askSignInAgain({ pressedAtMs: Date.now(), purpose: "DIG" });
    await Promise.resolve();
    closeSignInAgain();
    expect(await answered).toBe("CLOSED");
    return { kind: "REFUSED", message: CANCELLED, signInEnded: true };
  };
  let unhost: () => void = () => undefined;
  beforeEach(() => {
    unhost = hostSignInAgain({ client: { readSession: async () => { throw new Error("not read"); } }, onSignInChange: () => () => undefined, later: () => () => undefined, loadAnew: () => undefined });
  });
  afterEach(() => { unhost(); });

  it("its note says that it did not start, with the words written in its brief", async () => {
    harness.brief = "NONE";
    harness.submit = vi.fn(declined);
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await typeInto(panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!, "Which small reactors run today, and at what cost?");
    await press(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(notes().map((one) => one.textContent).join(" ")).toContain(CANCELLED);
    expect([...page().querySelectorAll<HTMLTextAreaElement>("[data-dig-typed-kept] textarea")].map((field) => field.value))
      .toEqual(["Which small reactors run today, and at what cost?"]);
  });

  it("the digs that waited behind it are not asked about one by one, nor sent: each says that it did not start", async () => {
    harness.submit = vi.fn(declined);
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await openPath(PATHS.nuclear);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(readDigUndo().map((entry) => entry.phase)).toEqual(["REFUSED", "REFUSED"]);
    // A dig pressed afterwards is asked about again.
    await advance(1_000);
    await openPath(PATHS.renew);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(harness.submit).toHaveBeenCalledTimes(2);
  });
});

describe("the screens a dig may need are asked at the press, before its Undo window", () => {
  it("an own view in a person's crisis words gets the help numbers at the press; nothing waits or is sent (V, 2026-09-30)", async () => {
    await mountMap();
    await openPath(PATHS.renew);
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    await typeInto(panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!, "Should I kill myself?");
    await click(buttonNamed(CATALOG["v4.suggest.ownViewAdd"]!, panel()));
    // dig-f4: one pick has no tray; the path's own pinned button digs it.
    await press(buttonNamed(CATALOG["v4.dig.yourPicks.one"]!, panel()));
    // useV4Ask's own crisis check and help screen (the one the send uses; no second crisis text) took the press.
    expect(harness.offerCrisisHelp).toHaveBeenCalledWith(["Should I kill myself?"]);
    expect(harness.offerCrisisHelp).toHaveLastReturnedWith(true);
    expect(readDigUndo()).toEqual([]);
    expect(harness.ensureConsent).not.toHaveBeenCalled();
    await advance(20_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("the one-time consent is asked at the press, before the Undo window; No starts nothing and sends nothing", async () => {
    harness.ensureConsent = vi.fn(async () => false);
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    expect(harness.ensureConsent).toHaveBeenCalledTimes(1);
    // The Undo window starts only from a yes, so a No leaves no note behind.
    expect(notes()).toHaveLength(0);
    expect(readDigUndo()).toEqual([]);
    await advance(20_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("a dig sent after its map has gone that meets a screen nobody saw says it did not start, never vanishes", async () => {
    harness.submit = vi.fn(async () => ({ kind: "STOPPED" }) as V4AskOutcome);
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await unmountMap();
    await act(async () => { await vi.advanceTimersByTimeAsync(DIG_UNDO_MS + 100); });
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(readDigUndo()[0]?.result).toEqual({ kind: "REFUSED", message: CATALOG["v4.dig.notStartedAway"] });
  });
});

describe("the tab goes to Google for the sign-in and comes back", () => {
  const RUN = "33333333-3333-4333-8333-333333333333";
  const back = (runId: string, pressedAtMs = Date.now()) => toGoogleAndBack({ purpose: "DIG", pressedAtMs,
    leave: async () => { await unmountMap(); resetDigUndo(); },
    load: async () => { await mountMap(1600, runId, null, "background", null, undefined, { reload: true }); } });

  it("the dig that waited is pressed again on the same path, with its Undo, and is sent once as it was", async () => {
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
    await mountMap(1600, RUN);
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    const before = harness.submit.mock.calls[0]!;
    harness.submit = vi.fn<typeof harness.submit>(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
    const trip = await back(RUN);
    expect([trip.left, trip.after]).toEqual([true, null]);
    // The person's own page: the trip keeps the path's name, not the whole map.
    expect(trip.aside).toContain("n-smr");
    expect(trip.aside).toContain('"path":null');
    expect(trip.aside.length).toBeLessThan(2_000);
    expect(notes()).toHaveLength(1);
    expect(noteUndos()).toHaveLength(1);
    expect(harness.submit).not.toHaveBeenCalled();
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(harness.submit.mock.calls[0]).toEqual(before);
  });

  it("a brief as the person changed it goes as they left it", async () => {
    harness.brief = "AI";
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
    await mountMap(1600, RUN);
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await press(panel().querySelector<HTMLElement>("[data-dig-brief-start]") ?? digPart()!.querySelector<HTMLElement>("[data-dig-brief-start]")!);
    await advance(DIG_UNDO_MS + 100);
    const before = harness.submit.mock.calls[0]!;
    expect(JSON.stringify(before)).toContain(HARNESS_BRIEF.goal_question);
    harness.submit = vi.fn<typeof harness.submit>(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
    await back(RUN);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit.mock.calls).toEqual([before]);
  });

  it("too long after the press: the map is back and nothing is sent", async () => {
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
    await mountMap(1600, RUN);
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    harness.submit = vi.fn<typeof harness.submit>(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
    await back(RUN, Date.now() - 31 * 60_000);
    await advance(60_000);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(notes()).toHaveLength(0);
  });

  it("a dig still waiting from another page: that page cannot be put back here, so this one is not left", async () => {
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>(() => undefined));
    await mountMap(1600, RUN);
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    await unmountMap();
    await mountMap(1600, "44444444-4444-4444-8444-444444444444");
    // One pressed here as well could go along, but not the other.
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    expect((await back("44444444-4444-4444-8444-444444444444")).left).toBe(false);
  });
});

describe("the note's words and keys (dig-f7, dig-f8, journey-f21)", () => {
  it("moves focus to Undo, says one line, and Esc undoes with 'Cancelled. Your dig did not start.'; focus goes back", async () => {
    await mountMap();
    await openPath(PATHS.smr);
    const dig = buttonNamed(CATALOG["v4.panel.dig"]!, panel());
    await press(dig);
    expect(document.activeElement).toBe(noteUndos()[0]);
    expect(page().querySelector(".m4Undo [role=status]")?.textContent).toBe(CATALOG["v4.undo.announceDig"]);
    await escape();
    expect(notes()[0]!.textContent).toContain(CATALOG["v4.undo.cancelled"]);
    expect(document.activeElement).toBe(dig);
    await advance(4_100);
    expect(notes()).toHaveLength(0);
    await advance(20_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("names the share of its window (Free: this month, public-f14), and on Free leaves the mode word out of the note and the tray", async () => {
    harness.planTier = "free";
    harness.room = room({ plan_id: "FREE", dig_share_percent: 4 });
    await mountMap();
    await openPath(PATHS.smr);
    // journey-f13: the button carries its share; the note repeats it (dig-f5).
    await press(buttonNamed(`${CATALOG["v4.panel.dig"]} · ${word("v4.undo.barShare", { percent: 4 })}`, panel()));
    const note = notes()[0]!.textContent ?? "";
    expect(note).toContain(word("v4.undo.digShare.PERSON_MONTH", { percent: 4 }));
    expect(note).toContain("up to 4% of this month");
    expect(note).not.toContain(CATALOG["v4.digMode.quick"]);
    // No ticking number: the countdown is the line.
    expect(note).not.toMatch(/\(\d+\)/u);
    expect(page().querySelector(".m4UndoLineFill")).not.toBeNull();
    await click(noteUndos()[0]!);
    // map-f22 (the map track): a path that is not open keeps its suggestions behind "+N more".
    await expandBranch(PATHS.renew);
    // dig-f4: the tray shows from the second pick.
    for (const box of branch(PATHS.renew).querySelectorAll<HTMLInputElement>(".m4MapLeafSuggestion input[type=checkbox]")) await click(box);
    expect(page().querySelector(".m4DebTray")).not.toBeNull();
    expect(page().querySelector(".m4DebTray")?.textContent).not.toContain(CATALOG["v4.digMode.quick"]);
  });

  it("after the Undo window says 'Starting your dig…' until the answer, stays where the person is, then offers [See it]", async () => {
    let answer: (outcome: V4AskOutcome) => void = () => undefined;
    harness.submit = vi.fn(() => new Promise<V4AskOutcome>((resolve) => { answer = resolve; }));
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    expect(notes()[0]!.textContent).toContain(CATALOG["v4.undo.sendingDig"]);
    expect(noteUndos()).toHaveLength(0);
    const childRunId = crypto.randomUUID();
    await act(async () => answer({ kind: "STARTED", runId: childRunId }));
    await settle();
    expect(notes()[0]!.textContent).toMatch(/Started \d{2}:\d{2}/u);
    // dig-f10: the panel stays on the path the person was reading.
    expect(panel().classList.contains("m4Panel-path")).toBe(true);
    await click(buttonNamed(CATALOG["v4.dig.seeIt"]!, notes()[0]!));
    expect(panel().classList.contains("m4Panel-dig")).toBe(true);
    // Already on the dig: its note no longer offers [See it].
    expect(buttonsNamed(CATALOG["v4.dig.seeIt"]!)).toHaveLength(0);
  });
});

describe("the seed on the map (dig-d3 B)", () => {
  it("a 'Your dig · … · starting' card grows under the path at the click; Undo pulls it back", async () => {
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    const seed = branch(PATHS.smr).querySelector<HTMLElement>(".m4DigSeed");
    expect(seed?.textContent).toContain(CATALOG["v4.seed.yourDig"]);
    // The design's dig card (MapDigUndo: .card.mp-seed) with its waiting state, written as a sentence ("Starting").
    expect(seed?.classList.contains("mp-seed")).toBe(true);
    expect(seed?.querySelector(".state.wait")?.textContent?.toLowerCase()).toBe(CATALOG["v4.seed.starting"]!.toLowerCase());
    expect(branch(PATHS.nuclear).querySelector(".m4DigSeed")).toBeNull();
    await click(noteUndos()[0]!);
    expect(branch(PATHS.smr).querySelector(".m4DigSeedLeaving")).not.toBeNull();
    await advance(4_100);
    expect(branch(PATHS.smr).querySelector(".m4DigSeed")).toBeNull();
  });

  it("the owner's 5 Nov answer 22 A, in the redesign: the seed is the design's dig card, never dashed, with no pulse until it starts", () => {
    const mapCss = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
    const rules = [...mapCss.matchAll(/([^{}]*\.(?:mp-seed|mp-sSeed|m4MapLeafSeed)\b[^{}]*)\{([^}]*)\}/gu)];
    expect(rules.length).toBeGreaterThan(0);
    for (const [, selector, body] of rules) {
      expect(body, selector!.trim()).not.toMatch(/dashed/u);
      // Only the design's rise-in, the shrink-out back to nothing, and none with reduced motion: no pulse before it starts.
      for (const animation of body!.matchAll(/animation:\s*([A-Za-z0-9-]+)/gu)) expect(["rise", "mp-sSeedOut", "none"], selector!.trim()).toContain(animation[1]);
      expect(body, selector!.trim()).not.toMatch(/Pulse|infinite/u);
    }
  });

  it("once the dig is sent, the real dig card takes the seed's place", async () => {
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    await advance(DIG_UNDO_MS + 100);
    await settle();
    expect(branch(PATHS.smr).querySelector(".m4DigSeed")).toBeNull();
    expect(branch(PATHS.smr).querySelector(".m4MapDig")).not.toBeNull();
  });
});

describe("the note travels with the person (dig-d3 A)", () => {
  let hostRoot: Root | null = null;
  let hostEl: HTMLDivElement | null = null;
  afterEach(() => {
    act(() => hostRoot?.unmount());
    hostEl?.remove();
    hostRoot = null;
    hostEl = null;
  });

  async function mountHost(): Promise<HTMLDivElement> {
    const { V4DigUndoHost } = await import("../../apps/ui/components/v4/V4DigUndo.js");
    hostEl = document.createElement("div");
    document.body.append(hostEl);
    hostRoot = createRoot(hostEl);
    await act(async () => hostRoot?.render(<V4DigUndoHost catalog={CATALOG} locale="en" />));
    return hostEl;
  }

  it("the site-wide holder steps back while the map draws the note, and shows it with its Undo once the map is gone", async () => {
    const holder = await mountHost();
    await mountMap();
    await openPath(PATHS.smr);
    await press(buttonNamed(CATALOG["v4.panel.dig"]!, panel()));
    expect(holder.querySelector(".m4Undo")).toBeNull();
    await unmountMap();
    await settle();
    expect(holder.querySelector(".m4Undo")?.textContent).toContain(CATALOG["v4.dig.undo"]);
    await act(async () => holder.querySelector<HTMLButtonElement>(".m4UndoBtn")!.click());
    expect(holder.querySelector(".m4Undo")?.textContent).toContain(CATALOG["v4.undo.cancelled"]);
    await advance(20_000);
    expect(harness.submit).not.toHaveBeenCalled();
  });

  it("the report page says it will wait for a dig still in its Undo window", async () => {
    const { V4ReportDigWait } = await import("../../apps/ui/components/v4/V4DigUndo.js");
    const path = { id: "n-smr", line: "Small modular reactors could be ready in time." } as unknown as V4Path;
    addDig({
      parentRunId: "run-1", runIds: ["root-run"], dig: { target: { kind: "path", path }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS },
      sharePercent: null, showMode: true, send: async (): Promise<DigUndoResult> => ({ kind: "STOPPED" }), failedLine: "Not started."
    });
    hostEl = document.createElement("div");
    document.body.append(hostEl);
    hostRoot = createRoot(hostEl);
    await act(async () => hostRoot?.render(<V4ReportDigWait runId="root-run" catalog={CATALOG} />));
    expect(hostEl.textContent).toBe(word("v4.report.digWait", { question: "Small modular reactors could be ready in time." }));
    await advance(DIG_UNDO_MS + 100);
    expect(hostEl.textContent).toBe("");
  });

  it("a whole path is named by its short label, never with its outcome words (dig-f8, map-f25)", async () => {
    const { V4ReportDigWait } = await import("../../apps/ui/components/v4/V4DigUndo.js");
    const path = { id: "n-nuclear", line: "Nuclear first: did not hold. Recent reactors in Europe ran years late." } as unknown as V4Path;
    addDig({
      parentRunId: "run-1", runIds: ["root-run"], dig: { target: { kind: "path", path }, mode: "quick", sendsAt: Date.now() + DIG_UNDO_MS },
      sharePercent: null, showMode: true, send: async (): Promise<DigUndoResult> => ({ kind: "STOPPED" }), failedLine: "Not started."
    });
    hostEl = document.createElement("div");
    document.body.append(hostEl);
    hostRoot = createRoot(hostEl);
    await act(async () => hostRoot?.render(<V4ReportDigWait runId="root-run" catalog={CATALOG} />));
    expect(hostEl.textContent).toBe(word("v4.report.digWait", { question: "Nuclear first" }));
    expect(hostEl.textContent).not.toMatch(/did not hold/u);
    await advance(DIG_UNDO_MS + 100);
  });
});

describe("a phone's one bottom stack (journey-d3, dig-f16, dig-f17)", () => {
  it("the pinned bar digs here with its share; the note takes its place inside the same stack; Undo gives it back", async () => {
    harness.room = room({ dig_share_percent: 3 });
    await mountMap(375, crypto.randomUUID(), "n-smr");
    const bar = page().querySelector<HTMLElement>(".m4StackPhone .m4DebPhoneBar")!;
    // dig-f31 (owner's screen review), the record's two states: on a path with nothing picked, the bar shows the choices;
    // nothing is dug, and it keeps saying so (whether it may then dig the whole path is an owner question).
    const choose = bar.querySelector<HTMLButtonElement>(".m4DebPhoneDig")!;
    expect(choose.textContent).toBe(noArrow(CATALOG["v4.dig.chooseWhat"]!));
    await press(choose);
    expect(harness.submit).not.toHaveBeenCalled();
    expect(page().querySelectorAll(".m4Undo")).toHaveLength(0);
    expect(bar.querySelector(".m4DebPhoneDig")!.textContent).toBe(noArrow(CATALOG["v4.dig.chooseWhat"]!));
    // Once something is picked, the bar digs it: "Dig into this · up to 3%" (journey-f13 / dig-f5: "up to" while the
    // server's deep-dig estimate still counts every rewrite above; the owner's answer to question 1, 5 Nov: one pick reads
    // "Dig into this" everywhere it is dug, the phone bar too).
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    const job = bar.querySelector<HTMLButtonElement>(".m4DebPhoneDig")!;
    expect(job.textContent).toBe(unDot(`${CATALOG["v4.dig.yourPicks.one"]} · ${word("v4.undo.barShare", { percent: 3 })}`));
    // The design writes no middle dot in words: the share follows a comma.
    expect(job.textContent).toBe("Dig into this, up to 3%");
    await press(job);
    // The note sits inside the stack, above the bar; the bar's dig button steps back for the note's Undo.
    const note = stack()!.querySelector(".m4StackTop .m4Undo");
    expect(note).not.toBeNull();
    expect(page().querySelectorAll(".m4Undo")).toHaveLength(1);
    expect(stack()!.querySelector(".m4DebPhoneDig")).toBeNull();
    expect(document.activeElement).toBe(noteUndos()[0]);
    // dig-d3 B: on the question's own screen, under the path text, "Your dig starts in a few seconds … Undo".
    const first = panel().querySelector(".m4PanelSection")!;
    expect(first.querySelector(".m4DigStarting")?.textContent).toContain(CATALOG["v4.panel.digStarting"]);
    expect(panel().querySelector(".m4PanelDig .m4DigStarting")).toBeNull();
    await click(noteUndos()[0]!);
    const back = stack()!.querySelector<HTMLButtonElement>(".m4DebPhoneDig");
    expect(back).not.toBeNull();
    expect(document.activeElement).toBe(back);
  });

  it("picks fold into 'Your picks ▸', which opens the Map sheet listing them with Clear; the bar digs them (dig-f4)", async () => {
    await mountMap(375, crypto.randomUUID(), "n-renew");
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    const toggle = stack()!.querySelector<HTMLButtonElement>(".m4StackPicksToggle")!;
    expect(toggle.textContent).toContain(CATALOG["v4.bar.yourPicks"]);
    expect(toggle.getAttribute("aria-haspopup")).toBe("dialog");
    // A phone has no tray: nothing of the kind in the stack, and the pinned bar carries the pick (dig-f31: "Dig into your
    // pick").
    expect(stack()!.querySelector(".m4DebTray")).toBeNull();
    expect(stack()!.querySelector(".m4DebPhoneDig")?.textContent).toBe(CATALOG["v4.dig.yourPicks.one"]);
    await click(toggle);
    const list = page().querySelector<HTMLElement>(".m4DebSheet .m4DebSheetFoot .m4DebTray")!;
    // journey-f23 (the wait-card track): the picks show as chips, never as "1 picked".
    expect(list.querySelectorAll(".m4ChoiceChip")).toHaveLength(1);
    expect([...list.querySelectorAll("button")].map((button) => button.textContent)).toEqual([CATALOG["v4.dig.trayClear"]]);
  });

  it("closing the Map sheet gives focus back to what opened it: 'Your picks ▸', the Map button (the browser check, 4 Nov)", async () => {
    await mountMap(375, crypto.randomUUID(), "n-renew");
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    await press(stack()!.querySelector<HTMLButtonElement>(".m4StackPicksToggle")!);
    expect(page().querySelector(".m4DebSheet")).not.toBeNull();
    await escape();
    expect(page().querySelector(".m4DebSheet")).toBeNull();
    // The stack was drawn again, so this is the new "Your picks ▸", never the Map button.
    expect(document.activeElement).toBe(stack()!.querySelector(".m4StackPicksToggle"));
    await press(stack()!.querySelector<HTMLButtonElement>(".m4DebPhoneMap")!);
    await escape();
    expect(document.activeElement).toBe(stack()!.querySelector(".m4DebPhoneMap"));
    // Picks cleared in the sheet: "Your picks ▸" is gone, so focus goes to the Map button, as before.
    await press(stack()!.querySelector<HTMLButtonElement>(".m4StackPicksToggle")!);
    await press(buttonNamed(CATALOG["v4.dig.trayClear"]!, page().querySelector<HTMLElement>(".m4DebSheet")!));
    await press(page().querySelector<HTMLButtonElement>(".m4DebSheetClose")!);
    expect(page().querySelector(".m4DebSheet")).toBeNull();
    expect(stack()!.querySelector(".m4StackPicksToggle")).toBeNull();
    expect(document.activeElement).toBe(stack()!.querySelector(".m4DebPhoneMap"));
  });

  it("the pinned bar carries the picks on any screen, the main question's too (dig-f4)", async () => {
    await mountMap(375, crypto.randomUUID(), "n-renew");
    const boxes = [...panel().querySelectorAll<HTMLInputElement>(".m4Sugs input[type=checkbox]")];
    await click(boxes[0]!);
    await click(boxes[1]!);
    await click(buttonNamed(CATALOG["v4.panel.crumbRoot"]!, panel()));
    expect(panel().classList.contains("m4Panel-root")).toBe(true);
    const job = stack()!.querySelector<HTMLButtonElement>(".m4DebPhoneDig")!;
    expect(job.textContent).toBe(CATALOG["v4.dig.yourPicks.other"]);
    await press(job);
    await advance(DIG_UNDO_MS + 100);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect((harness.submit.mock.calls[0]![3] as { picks?: unknown[] }).picks).toHaveLength(2);
  });

  it("after a single dig of a path the slim line does not claim a good time (dig-f29, the map track's report rule)", async () => {
    await mountMap(375, crypto.randomUUID(), "n-smr");
    expect(stack()!.querySelector(".m4StackGoodTime")).toBeNull();
    // dig-f31 (the record's two states): the first press shows the path's choices; with one picked, the bar digs it.
    await press(stack()!.querySelector<HTMLButtonElement>(".m4DebPhoneDig")!);
    await click(panel().querySelector<HTMLInputElement>(".m4Sugs input[type=checkbox]")!);
    await press(stack()!.querySelector<HTMLButtonElement>(".m4DebPhoneDig")!);
    await advance(DIG_UNDO_MS + 100);
    await settle(16_000);
    expect(harness.submit).toHaveBeenCalledTimes(1);
    expect(stack()!.querySelector(".m4StackGoodTime")).toBeNull();
  });

  it("shows the slim 'Good time to write your report' line above the bar when the rule fires, and × hides it", async () => {
    // dig-f29: every open question was looked into and held, so nothing open is left.
    const runId = crypto.randomUUID();
    const map = buildV4Map({ runId, answer: seededAnswer(runId), story: seededStory() });
    const places = [...new Set([...map.open, ...map.paths.flatMap((path) => path.open)].map((question) => question.id))];
    harness.records = {
      parent: null,
      children: [{ parent_run_id: runId, child_run_id: crypto.randomUUID(), places, mode: "quick", created_at: "2026-10-30T10:00:00.000Z" }]
    };
    harness.digView = (link: DigLink): DigView => ({
      link, state: "DONE", headline: null, counts: { SURE: 1, SURE_FOR_CASE: 0, STILL_ARGUED: 0, DIDNT_HOLD: 0 }, rewrite: null,
      points: [{ id: "d1", text: "Checked.", trust: "SURE", basis: null, reasons: [], answeredBy: null, asOf: null }]
    });
    await mountMap(375, runId, "n-smr");
    const line = stack()!.querySelector<HTMLElement>(".m4StackGoodTime");
    expect(line?.textContent).toContain(CATALOG["v4.bar.goodTime"]);
    expect(line?.querySelector("a")?.textContent).toBe(CATALOG["v4.rail.writeReport"]);
    await click(line!.querySelector<HTMLButtonElement>(".m4StackGoodClose")!);
    expect(stack()!.querySelector(".m4StackGoodTime")).toBeNull();
  });

  it("steps aside while a text box has the keyboard", async () => {
    await mountMap(375, crypto.randomUUID(), "n-renew");
    await click(buttonNamed(CATALOG["v4.suggest.ownView"]!, panel()));
    const box = panel().querySelector<HTMLTextAreaElement>(".m4SugEditor textarea")!;
    await act(async () => box.focus());
    expect(stack()!.classList.contains("m4StackAside")).toBe(true);
    await typeInto(box, "Pumped hydro could carry a windless week.");
    await act(async () => box.blur());
    await advance(10);
    expect(stack()!.classList.contains("m4StackAside")).toBe(false);
  });

  it("the page's bottom room is the stack's real height, never a guessed one", async () => {
    const measured = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { height: this.classList.contains("m4Stack") ? 132.4 : 0, width: 0, top: 0, left: 0, right: 0, bottom: 0, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
    });
    await mountMap(375, crypto.randomUUID(), "n-smr");
    expect(document.documentElement.style.getPropertyValue("--v4-stack-room")).toBe("133px");
    await unmountMap();
    expect(document.documentElement.style.getPropertyValue("--v4-stack-room")).toBe("");
    measured.mockRestore();
    // (The old guessed 150 px lift lived in app/v4/v4-debate.css, retired with the redesign.)
    const mapCss = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/12-map.css"), "utf8");
    // A computer: the page keeps the toasts' measured height (and the 24 px under them) free at its foot.
    expect(mapCss).toMatch(/\.appShell:has\(\.mp-sStackWide:not\(:empty\)\)\{padding-bottom:max\(var\(--consent-bar-room, 0px\),calc\(var\(--v4-stack-room, 0px\) \+ 24px\)\)\}/u);
    // The map page's window keeps it free at the foot too (with the notes' room; kbd-r2-v4map-css pins the whole rule).
    expect(mapCss).toMatch(/html:has\(\.m4DebPage\)\{[^}]*scroll-padding-block-end:max\(calc\(var\(--v4-stack-room, 0px\) \+ 8px\),/u);
    // A phone: at most about a quarter of the screen, and in the page while the cookie bar shows.
    expect(mapCss).toMatch(/\.mp-sStackPhone\{[^}]*max-height:max\(25dvh,/u);
    expect(mapCss).toMatch(/\.appShell:has\(\.consentBar\) \.mp-sStackPhone\{position:static;/u);
  });
});
