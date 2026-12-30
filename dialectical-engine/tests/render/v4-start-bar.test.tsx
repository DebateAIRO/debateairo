// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { V4StartBar, type StartBarState } from "../../apps/ui/components/v4/V4StartBar.js";
import { V4StartImpact } from "../../apps/ui/components/v4/V4StartImpact.js";
import type { ShareMeterModel } from "../../apps/ui/lib/v4/shareMeter.js";
import { typicalShareLine } from "../../apps/ui/lib/v4/money.js";
import { boxLine, boxOf, boxPlace } from "../../apps/ui/lib/v4/questionBox.js";
import { pathPlanFromMenu } from "../../apps/ui/lib/v4/pathPlan.js";
import type { DigMode, ReadingLevel } from "../../apps/ui/lib/v4/types.js";
import { NUCLEAR_MENU, START_FIXTURE_QUESTION } from "../support/v4-start-menu.js";

/*
 * V4 start step, Task 75 (read-d5, choose-f16, read-f9, choose-f14, read-f24, choose-d5, choose-f4, choose-f10, r2-2, r2-3,
 * the 2-second request, owner answers Q9 and Q10; 4 Nov night: ask-d2, ask-f3, read-f17): step 2's bottom bar. It says what
 * the person gets (never the answers again), one share line whose number rolls with its grey change for 2 seconds,
 * Quick look / Thorough (never on Free), a Start that waits for the paths, "Just answer it" under it, the carry-on box once it
 * is built, and on a phone a pinned bar with an Options drawer. It steps aside for the keyboard and for the cookie bar.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATALOG = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
// The redesign (2026-11-28): the bar is drawn by app/design/screens/10-ask.css (comments left out).
const CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8").replace(/\/\*[\s\S]*?\*\//gu, "");
const NOTICE = "Made-up public notice.";

type Props = Parameters<typeof V4StartBar>[0];

const calls = {
  onMode: vi.fn((_mode: DigMode) => undefined),
  onStart: vi.fn(() => undefined),
  onJust: vi.fn(() => undefined),
  onCarryOn: vi.fn((_value: boolean) => undefined),
  onReadyNote: vi.fn(() => undefined)
};

function props(over: Partial<Props> = {}): Props {
  return {
    catalog: CATALOG,
    locale: "en",
    freePlan: false,
    level: "plain" as ReadingLevel,
    ticked: null,
    mode: "quick" as DigMode,
    onMode: calls.onMode,
    pathCount: 5,
    sharePercent: 18,
    shareDelta: null,
    state: "READY" as StartBarState,
    onStart: calls.onStart,
    justAnswer: { shown: true, ready: true, onPress: calls.onJust },
    carryOnOffered: false,
    carryOn: false,
    onCarryOn: calls.onCarryOn,
    readyNote: false,
    onReadyNote: calls.onReadyNote,
    publicNotice: null,
    above: null,
    linkPrompt: null,
    narrow: false,
    textFocused: false,
    helpFirst: false,
    ...over
  };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let reducedMotion = false;

function stubMotion(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    })
  });
}

async function mount(given: Props): Promise<HTMLDivElement> {
  stubMotion();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<V4StartBar {...given} />));
  return host;
}

async function rerender(given: Props): Promise<void> {
  await act(async () => root!.render(<V4StartBar {...given} />));
}

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  reducedMotion = false;
  vi.useRealTimers();
  for (const call of Object.values(calls)) call.mockClear();
});

const text = (): string => host!.textContent ?? "";
const bar = (): HTMLElement => host!.querySelector<HTMLElement>(".a4StartBar")!;
const buttons = (within: ParentNode = host!): HTMLButtonElement[] => [...within.querySelectorAll("button")];
const buttonNamed = (name: string, within: ParentNode = host!): HTMLButtonElement | undefined =>
  buttons(within).find((one) => one.textContent?.trim() === name);
const startButton = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarStart")!;
const justLink = (within: ParentNode = host!): HTMLButtonElement | undefined => buttonNamed(CATALOG["v4.ask.justAnswer"]!, within);
const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
const press = async (element: HTMLElement): Promise<void> => {
  await act(async () => { element.click(); });
};
const accessibleName = (element: HTMLElement): string => element.getAttribute("aria-label")
  ?? (element.getAttribute("aria-labelledby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();

describe("You'll get: what the person gets, never the answers again", () => {
  it("a plain answer from the paths, an answer at Expert, one path, and R22's line without the card", async () => {
    await mount(props());
    expect(text()).toContain("You'll get: a plain answer from 5 paths.");
    await rerender(props({ level: "expert" }));
    expect(text()).toContain("You'll get: an answer from 5 paths.");
    await rerender(props({ pathCount: 1 }));
    expect(text()).toContain("You'll get: a plain answer from 1 path.");
    await rerender(props({ pathCount: null }));
    expect(text()).toContain("You'll get: a plain answer and a map of what holds up");
  });

  it("names no answer the box holds (r2-3)", async () => {
    const plan = pathPlanFromMenu(NUCLEAR_MENU, 5, false);
    const box = boxPlace(boxOf(START_FIXTURE_QUESTION), { key: "Over what time?", text: "Over what time? To 2050." }, ["Over what time?"]);
    expect(boxLine(box)).toContain("To 2050.");
    await mount(props({ pathCount: plan.paths.length }));
    expect(text()).toContain("You'll get: a plain answer from 5 paths.");
    expect(text()).not.toContain("2050");
    expect(text()).not.toContain("Over what time?");
  });
});

describe("one share line, its roll and its grey change", () => {
  it("about 18% of today; Free: about 16% of this month", async () => {
    await mount(props());
    expect(text()).toContain("about 18% of today");
    await rerender(props({ freePlan: true, sharePercent: 16, pathCount: 3 }));
    expect(text()).toContain("about 16% of this month");
    expect(text()).not.toContain("of today");
  });

  it("the change shows '+4%' in grey for 2 seconds, then goes", async () => {
    vi.useFakeTimers();
    await mount(props({ sharePercent: 22, shareDelta: 4 }));
    expect(text()).toContain("+4%");
    await act(async () => { vi.advanceTimersByTime(2_000); });
    expect(text()).not.toContain("+4%");
    expect(text()).toContain("about 22% of today");
  });

  it("the number rolls to its new value, and never rolls with reduced motion", async () => {
    await mount(props());
    expect(host!.querySelector(".a4StartRoll")).toBeNull();
    await rerender(props({ sharePercent: 22, shareDelta: 4 }));
    expect(host!.querySelector(".a4StartRoll")?.textContent).toBe("22");
    act(() => root?.unmount());
    host?.remove();
    reducedMotion = true;
    await mount(props());
    await rerender(props({ sharePercent: 22, shareDelta: 4 }));
    expect(host!.querySelector(".a4StartRoll")).toBeNull();
    expect(text()).toContain("about 22% of today");
  });
});

describe("Quick look / Thorough", () => {
  it("no number of paths is chosen in the bar: the ticks say it", async () => {
    await mount(props());
    expect(host!.querySelector('[aria-label="How wide"]')).toBeNull();
    expect(text()).not.toContain("How wide");
  });

  it("the mode switch on paid plans", async () => {
    await mount(props());
    await press(buttonNamed("Thorough")!);
    expect(calls.onMode).toHaveBeenCalledWith("thorough");
  });

  it("Free: no mode, the month's share", async () => {
    await mount(props({ freePlan: true, pathCount: 3, sharePercent: 16 }));
    expect(host!.querySelector('[aria-label="How wide"]')).toBeNull();
    expect(buttonNamed("Quick look")).toBeUndefined();
    expect(buttonNamed("Thorough")).toBeUndefined();
    expect(text()).toContain("about 16% of this month");
  });
});

describe("Start waits for the paths", () => {
  it("PATHS_COMING: a disabled 'Paths coming…'", async () => {
    await mount(props({ state: "PATHS_COMING" }));
    expect(startButton().textContent).toBe("Paths coming…");
    expect(startButton().disabled).toBe(true);
    await press(startButton());
    expect(calls.onStart).not.toHaveBeenCalled();
  });

  it("SHOW_PATHS: nobody asked for paths yet, so the button asks for them; SHOW_PATHS_WAIT: the same words, not pressable yet", async () => {
    await mount(props({ state: "SHOW_PATHS" }));
    expect(startButton().textContent).toBe("Show me the paths");
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(calls.onStart).toHaveBeenCalledTimes(1);
    await rerender(props({ state: "SHOW_PATHS_WAIT" }));
    expect(startButton().textContent).toBe("Show me the paths");
    expect(startButton().disabled).toBe(true);
    await press(startButton());
    expect(calls.onStart).toHaveBeenCalledTimes(1);
  });

  it("READY: 'Start investigating' presses Start", async () => {
    await mount(props());
    expect(startButton().textContent).toBe("Start investigating");
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(calls.onStart).toHaveBeenCalledTimes(1);
  });

  it("every other state's words, each one disabled", async () => {
    const seen: Array<[string, string | null, boolean]> = [];
    await mount(props());
    for (const state of ["WRITING_WAIT", "PENDING", "SENDING", "OFFLINE", "BLOCKED"] as const) {
      await rerender(props({ state }));
      seen.push([state, startButton().textContent, startButton().disabled]);
    }
    expect(seen).toEqual([
      ["WRITING_WAIT", "First, an AI writes the joined path.", true],
      ["PENDING", "Start investigating", true],
      ["SENDING", "Starting…", true],
      ["OFFLINE", "Start investigating", true],
      ["BLOCKED", "Start investigating", true]
    ]);
  });

  it("ask-f3: crisis words keep Start and the link pressable before the paths, with their READY words", async () => {
    await mount(props({ state: "PATHS_COMING", helpFirst: true, justAnswer: { shown: true, ready: false, onPress: calls.onJust } }));
    expect(startButton().textContent).toBe("Start investigating");
    expect(startButton().disabled).toBe(false);
    await press(startButton());
    expect(calls.onStart).toHaveBeenCalledTimes(1);
    const link = justLink()!;
    expect(link.getAttribute("aria-disabled")).not.toBe("true");
    await press(link);
    expect(calls.onJust).toHaveBeenCalledTimes(1);
  });
});

describe("'Just answer it' under Start (answers Q9, Q10)", () => {
  it("sits after Start and presses its own action", async () => {
    await mount(props());
    const link = justLink()!;
    expect(follows(startButton(), link)).toBe(true);
    await press(link);
    expect(calls.onJust).toHaveBeenCalledTimes(1);
    expect(calls.onStart).not.toHaveBeenCalled();
  });

  it("is gone after the first change (shown false)", async () => {
    await mount(props({ justAnswer: { shown: false, ready: true, onPress: calls.onJust } }));
    expect(justLink()).toBeUndefined();
  });

  it("before the list: greyed like Start, described by its 'Paths coming…', and pressing it does nothing", async () => {
    await mount(props({ state: "PATHS_COMING", justAnswer: { shown: true, ready: false, onPress: calls.onJust } }));
    const link = justLink()!;
    expect(link.getAttribute("aria-disabled")).toBe("true");
    const described = (link.getAttribute("aria-describedby") ?? "").split(" ").map((id) => document.getElementById(id)?.textContent ?? "");
    expect(described).toContain("Paths coming…");
    await press(link);
    expect(calls.onJust).not.toHaveBeenCalled();
  });
});

describe("the carry-on box and the ready note", () => {
  it("no carry-on box unless it is offered; offered, its tick says so", async () => {
    await mount(props());
    expect(host!.querySelector('input[type="checkbox"]')).toBeNull();
    expect(text()).not.toContain("carry on");
    await rerender(props({ carryOnOffered: true }));
    const box = host!.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.labels?.[0]?.textContent).toBe("Let the AIs carry on to the report without asking me");
    await press(box);
    expect(calls.onCarryOn).toHaveBeenCalledWith(true);
  });

  // The design's words carry no arrows, so the catalogue's "↓" is not drawn.
  it("'Your paths are ready' is a button that takes the person to path 1", async () => {
    expect(CATALOG["v4.start.readyNote"]).toBe("Your paths are ready ↓");
    await mount(props());
    expect(buttonNamed("Your paths are ready")).toBeUndefined();
    await rerender(props({ readyNote: true }));
    await press(buttonNamed("Your paths are ready")!);
    expect(calls.onReadyNote).toHaveBeenCalledTimes(1);
  });
});

describe("the public notice, the lines above, the keyboard and the cookie bar", () => {
  it("the public notice comes before Start on both layouts", async () => {
    await mount(props({ freePlan: true, publicNotice: <p className="made-up-notice">{NOTICE}</p> }));
    expect(follows(host!.querySelector(".made-up-notice")!, startButton())).toBe(true);
    await rerender(props({ freePlan: true, narrow: true, publicNotice: <p className="made-up-notice">{NOTICE}</p> }));
    expect(follows(host!.querySelector(".made-up-notice")!, startButton())).toBe(true);
  });

  it("the lines above sit before the bar, outside its sticky box (read-f9)", async () => {
    const above: ReactNode = <p className="made-up-above">Made-up room line.</p>;
    await mount(props({ above }));
    const line = host!.querySelector(".made-up-above")!;
    expect(bar().contains(line)).toBe(false);
    expect(follows(line, bar())).toBe(true);
    await rerender(props({ above, narrow: true }));
    expect(bar().contains(host!.querySelector(".made-up-above"))).toBe(false);
  });

  it("a focused text box puts the bar in the page (read-f9), and the CSS says so", async () => {
    for (const narrow of [true, false]) {
      await mount(props({ textFocused: true, narrow }));
      expect(bar().classList.contains("a4StartBar--aside")).toBe(true);
      expect(bar().hasAttribute("data-aside"), "what the pinning goes by").toBe(true);
      if (narrow) act(() => root!.unmount());
    }
    await rerender(props({ textFocused: false }));
    expect(bar().classList.contains("a4StartBar--aside")).toBe(false);
    expect(bar().hasAttribute("data-aside")).toBe(false);
    expect(CSS).toContain(".ap-start[data-aside]{position:static}");
    expect(CSS).toMatch(/\.ap-start\{position:sticky;/u);
  });

  it("ask-d2: the cookie bar puts the new bar in the page too", () => {
    expect(CSS).toContain(".appShell:has(.consentBar) .ap-start{position:static}");
  });
});

/*
 * The redesign (2026-11-28, 10-ask.js AskPathsPhone): a phone draws the same slab as a computer, its parts one under the
 * other; the two pinned lines and the Options sheet are gone with the old look.
 */
describe("on a phone: a drawer", () => {
  const names = "Made-up path one, Made-up path two";
  const ticked = <div className="pk-said"><p className="pk-pips">Made-up room.</p><p className="a4StartBarGet">{names}</p><p className="pk-saidNote" role="status">Made-up note.</p></div>;
  const impact = <p className="made-up-impact">Made-up time.</p>;
  const phone = (over: Partial<Props> = {}): Props => props({ narrow: true, ticked, impact, carryOnOffered: true, ...over });
  const options = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>(".a4StartBarOptions")!;
  const panel = (): HTMLElement | null => host!.querySelector<HTMLElement>('[role="group"][aria-label="Options"]');
  const key = async (name: string): Promise<KeyboardEvent> => {
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    await act(async () => { document.activeElement!.dispatchEvent(event); });
    return event;
  };

  it("closed: what is ticked, the share, Options with the depth chosen, Start; the choices are not there", async () => {
    await mount(phone());
    expect(bar().textContent).toContain(names);
    expect(bar().querySelector(".a4StartBarShare")!.textContent).toContain("about 18% of today");
    expect(options().textContent).toBe("Options Quick look");
    expect(options().getAttribute("aria-expanded")).toBe("false");
    expect(options().hasAttribute("aria-controls")).toBe(false);
    // Draft B: the two presses first, "Options" in words on the line under them.
    expect(follows(startButton(), options())).toBe(true);
    expect(options().parentElement!.classList.contains("ap-phoneFoot")).toBe(true);
    expect(startButton().querySelector(".ap-keyWord")!.textContent).toBe("Start investigating");
    expect(startButton().querySelector(".ap-keyCap")!.textContent).toBe("5 paths \u00b7 about 18% of today");
    expect(panel()).toBeNull();
    expect(buttonNamed("Thorough")).toBeUndefined();
    expect(host!.querySelector('input[type="checkbox"]')).toBeNull();
    expect(host!.querySelector(".made-up-impact")).toBeNull();
    expect(justLink()).toBeUndefined();
    await press(startButton());
    expect(calls.onStart).toHaveBeenCalledTimes(1);
    await rerender(phone({ mode: "thorough" }));
    expect(options().textContent).toBe("Options Thorough");
  });

  it("opened: focus goes into it, everything a computer's bar holds is there, and Done gives focus back", async () => {
    await mount(phone());
    await press(options());
    expect(bar().hasAttribute("data-open")).toBe(true);
    expect(document.activeElement).toBe(panel());
    expect(options().getAttribute("aria-expanded")).toBe("true");
    expect(options().getAttribute("aria-controls")).toBe(panel()!.id);
    expect(options().textContent).toBe("Done Quick look");
    await press(buttonNamed("Thorough", panel()!)!);
    expect(calls.onMode).toHaveBeenCalledWith("thorough");
    expect(panel()!.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(panel()!.querySelector(".made-up-impact")).not.toBeNull();
    expect(panel()!.querySelector(".a4StartBarGet")!.textContent).toBe(names);
    // "Let us decide" keeps its place beside Start with the list too: it is not said again in the drawer.
    expect(justLink(panel()!)).toBeUndefined();
    expect(panel()!.querySelector(".a4StartBarDecide")).toBeNull();
    expect(host!.querySelectorAll(".a4StartBarDecide")).toHaveLength(1);
    expect(panel()!.contains(startButton())).toBe(false);
    await press(options());
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(options());
  });

  it("Escape closes it, once and only when it is open; a tap beside it closes it too", async () => {
    await mount(phone());
    options().focus();
    expect((await key("Escape")).defaultPrevented).toBe(false);
    await press(options());
    expect((await key("Tab")).defaultPrevented).toBe(false);
    expect(panel()).not.toBeNull();
    expect((await key("Escape")).defaultPrevented).toBe(true);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(options());
    expect(host!.querySelector(".ap-phoneScrim")).toBeNull();
    await press(options());
    await press(host!.querySelector<HTMLElement>(".ap-phoneScrim")!);
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(options());
  });

  it("focus that moves on into the page closes it and stays where it went", async () => {
    await mount(phone());
    const elsewhere = document.createElement("button");
    host!.after(elsewhere);
    await press(options());
    await act(async () => { startButton().focus(); });
    expect(panel()).not.toBeNull();
    await act(async () => { elsewhere.focus(); });
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("Start and 'Just answer it' close it, so what the page answers is not under it", async () => {
    await mount(phone());
    await press(options());
    await press(startButton());
    expect(calls.onStart).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
    await press(options());
    await press(host!.querySelector<HTMLElement>(".a4StartBarDecide")!);
    expect(calls.onJust).toHaveBeenCalledTimes(1);
    expect(panel()).toBeNull();
  });

  it("linking a path, or a wider window, shuts it; it does not open again by itself", async () => {
    const linkPrompt = <p className="made-up-prompt">Made-up prompt.</p>;
    await mount(phone());
    await press(options());
    await rerender(phone({ linkPrompt }));
    expect(panel()).toBeNull();
    expect(host!.querySelector(".ap-phoneScrim")).toBeNull();
    expect(options()).toBeNull();
    expect(startButton()).toBeNull();
    expect(bar().querySelector(".a4StartBarShare")).toBeNull();
    expect(follows(bar().querySelector(".made-up-prompt")!, bar().querySelector(".a4StartBarGet")!)).toBe(true);
    await rerender(phone());
    expect(panel()).toBeNull();
    await press(options());
    await rerender(phone({ narrow: false }));
    expect(options()).toBeNull();
    expect(buttonNamed("Thorough")).toBeDefined();
    await rerender(phone());
    expect(panel()).toBeNull();
  });

  const decide = (): HTMLButtonElement | null => host!.querySelector<HTMLButtonElement>(".a4StartBarDecide");

  it("before the list: 'Show me the paths' and 'Let us decide' stand side by side, each with its own press; not repeated in the drawer", async () => {
    await mount(phone({ ticked: null, state: "SHOW_PATHS" }));
    expect(startButton().querySelector(".ap-keyWord")!.textContent).toBe("Show me the paths");
    expect(decide()!.querySelector(".ap-keyWord")!.textContent).toBe("Let us decide");
    // Each says under its words what the press does (five reviews, 28 Dec 2026: "Let us decide" did not say that it starts).
    expect(startButton().querySelector(".ap-keyCap")!.textContent).toBe("you choose what we look into");
    expect(decide()!.querySelector(".ap-keyCap")!.textContent).toBe("the AIs choose \u00b7 starts now");
    expect(startButton().nextElementSibling).toBe(decide());
    // The short words do not say what is skipped: the whole sentence describes the button.
    expect(document.getElementById(decide()!.getAttribute("aria-describedby")!)!.textContent).toBe(CATALOG["v4.ask.justAnswer"]);
    expect(options().textContent).toBe("Options Quick look");
    await press(decide()!);
    expect(calls.onJust).toHaveBeenCalledTimes(1);
    expect(calls.onStart).not.toHaveBeenCalled();
    await press(options());
    expect(justLink()).toBeUndefined();
    expect(host!.querySelectorAll(".a4StartBarDecide")).toHaveLength(1);
    expect(panel()!.contains(decide())).toBe(false);
  });

  it("'Let us decide' waits like Start, is gone after the first change, and keeps its place once the list is there", async () => {
    await mount(phone({ ticked: null, state: "PATHS_COMING", justAnswer: { shown: true, ready: false, onPress: calls.onJust } }));
    expect(decide()!.getAttribute("aria-disabled")).toBe("true");
    expect(decide()!.getAttribute("aria-describedby")).toBe(startButton().id);
    await press(decide()!);
    expect(calls.onJust).not.toHaveBeenCalled();
    await rerender(phone({ ticked: null, justAnswer: { shown: false, ready: true, onPress: calls.onJust } }));
    expect(decide()).toBeNull();
    await rerender(phone());
    expect(startButton().nextElementSibling).toBe(decide());
    await press(decide()!);
    expect(calls.onJust).toHaveBeenCalledTimes(1);
    await press(options());
    expect(justLink(panel()!)).toBeUndefined();
  });

  it("a computer's bar has no small lines on its presses", async () => {
    await mount(props({ state: "SHOW_PATHS", ticked: null }));
    expect(startButton().textContent).toBe("Show me the paths");
    expect(host!.querySelector(".ap-keyCap")).toBeNull();
  });

  it("before the list: how many paths and the share on one line; the whole sentence with its high end is in the drawer", async () => {
    const typicalLine = typicalShareLine({ month_permille: 200, month_high_permille: 250 }, "debate", "en");
    const whole = "Usually about 20% of this month, rarely more than 25%.";
    await mount(phone({ ticked: null, freePlan: true, pathCount: 3, sharePercent: 20, typicalLine }));
    expect(bar().querySelector(".ap-phoneBrief")!.textContent).toBe("3 paths · about 20% of this month");
    expect(text()).not.toContain(whole);
    await press(options());
    expect(panel()!.textContent).toContain(whole);
    await rerender(phone({ freePlan: true, sharePercent: 20, typicalLine }));
    await press(options());
    expect(bar().querySelector(".a4StartBarShare")!.textContent).toBe("about 20% of this month");
  });

  it("a first estimate is never cut to one figure: its low and high ends stay pinned", async () => {
    const typicalLine = { key: "v4.share.first.debate", values: { low: "10", high: "25" } } as Props["typicalLine"];
    await mount(phone({ ticked: null, freePlan: true, pathCount: 3, sharePercent: 20, typicalLine }));
    const pinned = bar().querySelector(".a4StartBarShare")!.textContent!;
    expect(pinned).toContain("10%");
    expect(pinned).toContain("25%");
    expect(text()).not.toContain("about 20%");
  });

  it("with no share to say, the quota as it stands is pinned in its place, once", async () => {
    await mount(phone({ sharePercent: null }));
    expect(host!.querySelectorAll(".made-up-impact")).toHaveLength(1);
    await press(options());
    expect(host!.querySelectorAll(".made-up-impact")).toHaveLength(1);
    expect(panel()!.querySelector(".made-up-impact")).toBeNull();
  });

  it("Free: the notice is pinned right before Start, opened or not; no depth is named; while linking there is no Start and no notice", async () => {
    const publicNotice = <p className="made-up-notice">{NOTICE}</p>;
    await mount(phone({ freePlan: true, pathCount: 3, sharePercent: 16, publicNotice }));
    const pinned = (): boolean => host!.querySelector(".made-up-notice")!.nextElementSibling!.contains(startButton());
    expect(options().textContent!.trim()).toBe("Options");
    expect(bar().querySelector(".a4StartBarShare")!.textContent).toContain("about 16% of this month");
    expect(pinned()).toBe(true);
    await press(options());
    expect(buttonNamed("Thorough")).toBeUndefined();
    expect(options().textContent!.trim()).toBe("Done");
    expect(pinned()).toBe(true);
    await rerender(phone({ freePlan: true, publicNotice, linkPrompt: <p>Made-up prompt.</p> }));
    expect(host!.querySelector(".made-up-notice")).toBeNull();
  });

  it("the names fade only when they run past the line", async () => {
    let wide = 300;
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(() => wide);
    await mount(phone());
    const line = (): HTMLElement => host!.querySelector<HTMLElement>(".ap-phoneLine")!;
    expect(line().hasAttribute("data-cut")).toBe(false);
    wide = 700;
    await rerender(phone({ ticked: <p className="a4StartBarGet">Longer made-up names</p> }));
    expect(line().hasAttribute("data-cut")).toBe(true);
    vi.restoreAllMocks();
  });

  it("the opened drawer does not count as the bar's height, and never puts the bar in the page", async () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.hasAttribute("data-open") ? 700 : 206;
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) } as DOMRect;
    });
    vi.stubGlobal("innerHeight", 800);
    const room = (): string => document.documentElement.style.getPropertyValue("--v4-start-bar-room");
    await mount(phone());
    expect(room()).toBe("206px");
    await press(options());
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(room()).toBe("206px");
    expect(bar().hasAttribute("data-aside")).toBe(false);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Help stands in the pinned bar's corner, and back in the corner once the footer has room for it", async () => {
    let foot = 800;
    const watched = new Map<Element, () => void>();
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly seen: () => void) {}
      observe(element: Element): void { watched.set(element, this.seen); }
      disconnect(): void { watched.clear(); }
    });
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
      ({ x: 0, y: 0, top: foot - 206, left: 0, right: 0, bottom: foot, width: 0, height: 206, toJSON: () => ({}) }) as DOMRect);
    vi.stubGlobal("innerHeight", 800);
    const lift = (): string => document.documentElement.style.getPropertyValue("--v4-start-bar-lift");
    const scrolled = (to: number): Promise<void> => act(async () => { foot = to; window.dispatchEvent(new Event("scroll")); });
    await mount(phone());
    act(() => root!.unmount());
    const shell = document.createElement("div");
    shell.className = "appShell";
    host!.replaceWith(shell);
    shell.append(host!);
    root = createRoot(host!);
    await rerender(phone());
    expect(lift()).toBe("206px");
    await scrolled(713);
    expect(lift()).toBe("293px");
    await scrolled(712);
    expect(lift()).toBe("0px");
    foot = 800;
    await act(async () => { watched.get(document.body)!(); });
    expect(lift(), "the page above it grew, with nothing scrolled").toBe("206px");
    foot = 750;
    await act(async () => { shell.append(document.createElement("div")); });
    expect(lift(), "another bar came to the window's foot").toBe("256px");
    foot = 800;
    await rerender(phone({ narrow: false }));
    expect(lift()).toBe("");
    shell.replaceWith(host!);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("the look: pinned over the page and scrolling inside; in the page where the bar is not pinned, with nothing covered", () => {
    expect(CSS).toMatch(/\.ap-phoneLine \.a4StartBarGet\{white-space:nowrap;overflow:hidden\}/u);
    expect(CSS).toMatch(/\.ap-phone\[data-open\]:not\(\[data-aside\]\) \.ap-phoneSlab\{position:fixed;[^}]*max-height:88dvh/u);
    expect(CSS).toMatch(/\.ap-phoneMore\{[^}]*overflow-y:auto;overscroll-behavior:contain/u);
    expect(CSS).toContain(".ap-phoneScrim{display:none}");
    expect(CSS).toMatch(/\.ap-phoneScrim:has\(\+ \.ap-phone:not\(\[data-aside\]\)\)\{display:block;position:fixed/u);
    expect(CSS).toContain(".appShell:has(.consentBar) .ap-phone[data-open] .ap-phoneSlab,.appShell:has(> .runDock) .ap-phone[data-open] .ap-phoneSlab{position:static;max-height:none}");
    expect(CSS).toContain(".appShell:has(.consentBar) .ap-phoneScrim.ap-phoneScrim,.appShell:has(> .runDock) .ap-phoneScrim.ap-phoneScrim{display:none}");
    const help = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/95-help-widget.css"), "utf8");
    expect(help).toMatch(/\.appShell:has\(\.ap-phone:not\(\[data-aside\]\)\)[^{]*\.supportWidget\.sw-dock\{bottom:max\(16px,calc\(var\(--v4-start-bar-lift,0px\) \+ 10px\)\)\}/u);
    // Draft B: the button stands just above the slim bar, which keeps no room for it on its own lines.
    expect(help).toMatch(/\.appShell:has\(\.ap-phone:not\(\[data-aside\]\)\)[^{]*\.supportWidget\.sw-dock \.sw-launch\{height:48px;padding:0 3px\}/u);
    expect(CSS).not.toContain("padding-inline-end:56px");
    // The two presses: the main one wider, "Let us decide" a tint with no raised edge; "Options" a 44px press in words.
    expect(CSS).toContain(".ap-phoneGo[data-two]{grid-template-columns:minmax(0,1.25fr) minmax(0,1fr)}");
    expect(CSS).toMatch(/\.ap-phone \.btn\.a4StartBarDecide\{[^}]*background:color-mix\(in srgb,var\(--ap-decide\) 18%,var\(--slab\)\)[^}]*box-shadow:inset 0 0 0 1px/u);
    expect(CSS).toMatch(/\.ap-phoneOpt\{[^}]*min-height:44px/u);
    expect(CSS).toContain(".ap-phone .ap-phoneSlab :focus-visible{outline-color:var(--slab-ink)}");
    // The bar a path is linked in, above a running debate's own.
    const dock = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/96-run-dock.css"), "utf8");
    expect(dock).toContain(".supportWidget.sw-dock{bottom:calc(var(--run-dock-room,0px) + var(--v4-start-bar-room,0px) - 58px)}");
    // Where the bar is not pinned, the button keeps to the margin beside the list, at the least size a finger can press.
    const beside = ".appShell:has(.pk):is(:has(.ap-phone[data-aside]),:has(.consentBar),:has(> .runDock)) .supportWidget";
    expect(help).toContain(`${beside}.sw-dock{left:6px;right:6px}`);
    expect(help).toContain(`${beside} .sw-launch{height:44px;padding:0 1px}`);
    expect(help).toMatch(/html:has\(\.ap-phone:not\(\[data-aside\]\)\)[^{]*\{scroll-padding-block-end:max\(calc\(var\(--v4-start-bar-room,0px\) \+ 12px\),var\(--v4-note-foot,0px\)\)\}/u);
  });
});

describe("the ticked list in the bar", () => {
  const ticked = <p className="made-up-ticked">Made-up list.</p>;
  const linkPrompt = <p className="made-up-prompt">Made-up prompt.</p>;

  it("takes the place of You'll get; the share, the mode, the box and Start stay", async () => {
    await mount(props({ ticked, carryOnOffered: true }));
    expect(bar().querySelector(".a4StartBarBody .made-up-ticked")).not.toBeNull();
    expect(text()).not.toContain("You'll get");
    expect(text()).toContain("about 18% of today");
    expect(buttonNamed("Thorough")).toBeDefined();
    expect(host!.querySelector('input[type="checkbox"]')).not.toBeNull();
    expect(startButton()).not.toBeNull();
  });

  it("while a path is being linked: what to press first, then the list; nothing to choose, and no Start, until it is done", async () => {
    await mount(props({ ticked, linkPrompt, carryOnOffered: true, impact: <p className="made-up-impact">Made-up time.</p> }));
    expect(follows(host!.querySelector(".made-up-prompt")!, host!.querySelector(".made-up-ticked")!)).toBe(true);
    expect(startButton()).toBeNull();
    expect(justLink()).toBeUndefined();
    expect(buttonNamed("Thorough")).toBeUndefined();
    expect(host!.querySelector('input[type="checkbox"]')).toBeNull();
    expect(host!.querySelector(".made-up-impact")).toBeNull();
    expect(bar().querySelector(".a4StartBarShare")).toBeNull();
    await rerender(props({ ticked, carryOnOffered: true }));
    expect(startButton()).not.toBeNull();
    expect(host!.querySelector('input[type="checkbox"]')).not.toBeNull();
  });
});

/*
 * Keyboard audit 2026-11-12 (V4A-16): the pinned bar publishes its measured height on the page root (--v4-start-bar-room, as
 * the map page's stack publishes --v4-stack-room), which app/design/screens/10-ask.css keeps free at the window's foot while the bar is pinned.
 */
describe("the bar's room at the window's foot (V4A-16)", () => {
  const room = (): string => document.documentElement.style.getPropertyValue("--v4-start-bar-room");
  const measured = (): void => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const height = this.classList.contains("a4StartBar") ? 187.2 : 0;
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height, toJSON: () => ({}) } as DOMRect;
    });
  };
  afterEach(() => vi.restoreAllMocks());

  it("step 2's Start bar, on a computer and on a phone: its height while it shows, nothing once it is gone", async () => {
    measured();
    await mount(props());
    expect(room()).toBe("188px");
    await rerender(props({ narrow: true }));
    expect(room()).toBe("188px");
    act(() => root?.unmount());
    root = null;
    expect(room()).toBe("");
  });

  it("a bar that would leave less than a fifth of the window is in the page, not pinned, but not while it says the paths are ready", async () => {
    let height = 600;
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: height, width: 0, height: this.classList.contains("a4StartBar") ? height : 0, toJSON: () => ({}) } as DOMRect;
    });
    vi.stubGlobal("innerHeight", 800);
    const measure = (tall: number): Promise<void> => act(async () => { height = tall; window.dispatchEvent(new Event("resize")); });
    await mount(props({ narrow: true }));
    expect(bar().hasAttribute("data-aside")).toBe(false);
    await measure(640);
    expect(bar().hasAttribute("data-aside")).toBe(false);
    await measure(641);
    expect(bar().hasAttribute("data-aside")).toBe(true);
    await rerender(props({ narrow: true, readyNote: true }));
    expect(bar().hasAttribute("data-aside")).toBe(false);
    await rerender(props({ narrow: true }));
    await measure(600);
    expect(bar().hasAttribute("data-aside")).toBe(false);
    vi.unstubAllGlobals();
  });

  it("step 1's Next bar too", async () => {
    measured();
    await mount({
      job: "NEXT", catalog: CATALOG, locale: "en", freePlan: false, next: { label: "Next", disabled: false, busy: false, onPress: () => undefined },
      justAnswer: { shown: true, ready: true, onPress: calls.onJust }, declined: null, under: null, publicNotice: null, above: null,
      narrow: true, textFocused: false, helpFirst: false
    });
    expect(room()).toBe("188px");
  });
});

describe("the typical line: what similar finished debates usually take, in place of the share's words", () => {
  it("paid: of this month and of today, with the meter and the grey change still reading the share", async () => {
    const typicalLine = typicalShareLine({ month_permille: 13, month_high_permille: 20, day_permille: 125, day_high_permille: 200 }, "debate", "en");
    await mount(props({ typicalLine }));
    const share = bar().querySelector(".a4StartBarShare")!;
    expect(share.textContent).toBe("Usually about 1.3% of this month (13% of today), rarely more than 2.0%.");
    expect(share.querySelector<HTMLElement>(".a4StartBarMeter i")!.style.width).toBe("18%");
    await rerender(props({ typicalLine, sharePercent: 22, shareDelta: 4 }));
    expect(bar().querySelector(".a4StartBarShare")!.textContent).toContain("+4%");
  });

  it("Free: of this month alone", async () => {
    await mount(props({ freePlan: true, pathCount: 3, sharePercent: 16,
      typicalLine: typicalShareLine({ month_permille: 51, month_high_permille: 71 }, "debate", "en") }));
    expect(bar().querySelector(".a4StartBarShare")!.textContent).toBe("Usually about 5.1% of this month, rarely more than 7.1%.");
  });

  it("without it (the server sent none): today's share line, unchanged", async () => {
    await mount(props({ typicalLine: null }));
    expect(bar().querySelector(".a4StartBarShare")!.textContent).toBe("about 18% of today");
  });
});

describe("words the bar never says (r2-2, chat answers)", () => {
  it("no allowance, nothing left, no 'Let the AIs choose', no 'Starting as soon as'", async () => {
    const seen: string[] = [];
    await mount(props({ carryOnOffered: true, readyNote: true, shareDelta: -2 }));
    seen.push(text());
    for (const state of ["PATHS_COMING", "WRITING_WAIT", "PENDING", "SENDING", "OFFLINE", "BLOCKED"] as const) {
      await rerender(props({ state, carryOnOffered: true }));
      seen.push(text());
    }
    await rerender(props({ narrow: true, carryOnOffered: true }));
    seen.push(document.body.textContent ?? "");
    expect(seen.filter((words) => /allowance|left after|let the ais choose|starting as soon as/iu.test(words))).toEqual([]);
  });
});

/*
 * V4 start step, Task 75b (ask-d2 A "Steps aside", journey-d3 A, r2-4, ask-f3, ask-f8): step 1 draws Next through the same
 * bar (job NEXT). On a phone one pinned element holds the Free notice, Next, "Just answer it" and the grey line; the lines
 * above (the share, the room notice, the refusal) and a declined consent's line sit right before it. On a computer the same
 * pieces are one plain row, the declined line right under Next, and the lines above come after the row.
 */
describe("job NEXT: step 1's Next in the same bar (Task 75b)", () => {
  const onNext = vi.fn(() => undefined);
  const QUOTA = "Reading your question uses a little of your quota.";
  function nextProps(over: Record<string, unknown> = {}): Parameters<typeof V4StartBar>[0] {
    return {
      job: "NEXT",
      catalog: CATALOG,
      locale: "en",
      freePlan: false,
      next: { label: "Next", disabled: false, busy: false, onPress: onNext },
      justAnswer: { shown: true, ready: true, onPress: calls.onJust },
      declined: null,
      under: <p className="made-up-under">{QUOTA}</p>,
      publicNotice: null,
      above: <p className="made-up-above">Made-up room line.</p>,
      narrow: false,
      textFocused: false,
      helpFirst: false,
      ...over
    } as Parameters<typeof V4StartBar>[0];
  }
  const nextButton = (): HTMLButtonElement => buttonNamed("Next")!;

  afterEach(() => onNext.mockClear());

  // The redesign (10-ask.js Ask and AskPhone): one row in the page at every width, no pinned bar.
  const goRow = (): HTMLElement => bar().querySelector<HTMLElement>(".ak-go")!;

  it("phone: the same row as on a computer: Next and the link, then the grey line; the lines above after it", async () => {
    await mount(nextProps({ narrow: true }));
    expect(bar().classList.contains("a4StartBar--next")).toBe(true);
    expect([...goRow().children].map((child) => child.textContent)).toEqual(["Next", CATALOG["v4.ask.justAnswer"]]);
    expect(goRow().nextElementSibling!.textContent).toBe(QUOTA);
    const above = host!.querySelector(".made-up-above")!;
    expect(bar().contains(above)).toBe(false);
    expect(follows(bar(), above)).toBe(true);
    expect(text()).not.toContain("You'll get");
    expect(text()).not.toContain(CATALOG["v4.start.options"]);
    await press(nextButton());
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("phone, Free: the public notice comes right before the row; a declined consent's line sits right under the row", async () => {
    const declined = <p className="made-up-declined">Made-up declined line.</p>;
    await mount(nextProps({ narrow: true, freePlan: true, publicNotice: <p className="made-up-notice">{NOTICE}</p>, declined }));
    expect(bar().previousElementSibling!.classList.contains("made-up-notice")).toBe(true);
    expect(goRow().nextElementSibling!.classList.contains("made-up-declined")).toBe(true);
  });

  it("the keyboard puts it in the page", async () => {
    await mount(nextProps({ narrow: true, textFocused: true }));
    expect(bar().classList.contains("a4StartBar--aside")).toBe(true);
  });

  it("computer: one plain row, the declined line right under the row of Next and the link, the lines above after the row", async () => {
    const declined = <p className="made-up-declined">Made-up declined line.</p>;
    await mount(nextProps({ declined }));
    expect(bar().classList.contains("a4StartBar--next")).toBe(true);
    const line = host!.querySelector(".made-up-declined")!;
    expect(bar().contains(line)).toBe(true);
    expect(goRow().nextElementSibling).toBe(line);
    expect(follows(justLink()!, line)).toBe(true);
    expect(follows(bar(), host!.querySelector(".made-up-above")!)).toBe(true);
    expect(CSS).not.toMatch(/\.(?:ak-go|a4StartBar--next)[^{]*\{[^}]*position:\s*(?:sticky|fixed)/u);
  });

  it("a greyed Next and link do nothing; crisis words keep both pressable (ask-f3)", async () => {
    await mount(nextProps({ next: { label: "Next", disabled: true, busy: false, onPress: onNext }, justAnswer: { shown: true, ready: false, onPress: calls.onJust } }));
    expect(nextButton().disabled).toBe(true);
    expect(justLink()!.disabled).toBe(true);
    await rerender(nextProps({ helpFirst: true, next: { label: "Next", disabled: true, busy: false, onPress: onNext }, justAnswer: { shown: true, ready: false, onPress: calls.onJust } }));
    expect(nextButton().disabled).toBe(false);
    await press(nextButton());
    expect(onNext).toHaveBeenCalledTimes(1);
    await press(justLink()!);
    expect(calls.onJust).toHaveBeenCalledTimes(1);
  });
});

describe("finding 22, design C: how long it usually takes and the one meter, under the share's words", () => {
  const METER: ShareMeterModel = { fill: 20, high: 30, marks: [{ paths: 3, at: 12, on: false }, { paths: 5, at: 20, on: true }, { paths: 7, at: 28, on: false }],
    ring: { mode: "thorough", at: 40, permille: 21 } };
  const impact = (over: Partial<Parameters<typeof V4StartImpact>[0]> = {}) => (
    <V4StartImpact catalog={CATALOG} locale="en" tone="slab" meter={METER} ready={{ kind: "RANGE", low: 4, high: 7 }} noEstimate={false} {...over} />
  );

  it("the time line, then one meter: the fill, the fainter part, the widths as marks (the chosen one bold), the other depth as a ring", async () => {
    await mount(props({ impact: impact() }));
    const info = bar().querySelector(".a4StartBarInfo")!;
    expect(info.querySelector(".a4StartBarMeter")).toBeNull();
    expect(info.querySelector(".a4ImpactReady")!.textContent).toBe("Usually ready in 4 to 7 minutes.");
    expect(follows(info.querySelector(".a4StartBarShare")!, info.querySelector(".a4ImpactReady")!)).toBe(true);
    const meters = info.querySelectorAll(".a4Meter");
    expect(meters).toHaveLength(1);
    const meter = meters[0] as HTMLElement;
    expect(meter.style.getPropertyValue("--a4-fill")).toBe("20%");
    expect(meter.style.getPropertyValue("--a4-high")).toBe("30%");
    expect(meter.style.getPropertyValue("--a4-ring")).toBe("40%");
    expect([...meter.querySelectorAll(".a4MeterMark")].map((mark) => [mark.textContent, mark.classList.contains("on")]))
      .toEqual([["3", false], ["5", true], ["7", false]]);
    expect(meter.querySelector(".a4MeterRingWords")!.textContent).toBe("Thorough 2.1%");
    expect(meter.querySelector(".a4MeterKey")!.textContent)
      .toBe("Solid: this choice. Faint: up to what it rarely goes past. Marks: 3, 5 and 7 paths. Ring: Thorough instead.");
    // The picture is hidden from a screen reader; what only it holds is said once in words.
    expect(meter.querySelector(".a4MeterPicture")!.getAttribute("aria-hidden")).toBe("true");
    expect(meter.querySelector(".sr")!.textContent).toBe("With Thorough: usually about 2.1% of this month.");
  });

  it("about one figure when both ends meet; never a guess when no finished debate of the kind says it", async () => {
    await mount(props({ impact: impact({ ready: { kind: "ABOUT", minutes: 1 } }) }));
    expect(bar().querySelector(".a4ImpactReady")!.textContent).toBe("Usually ready in about 1 minute.");
    await rerender(props({ impact: impact({ ready: { kind: "UNKNOWN" } }) }));
    expect(bar().querySelector(".a4ImpactReady")!.textContent).toBe("We can't say yet how long it takes.");
  });

  it("Free: no marks and no ring, the key says only what the picture has", async () => {
    await mount(props({ freePlan: true, impact: impact({ meter: { fill: 40, high: 60, marks: [], ring: null } }) }));
    const meter = bar().querySelector<HTMLElement>(".a4Meter")!;
    expect(meter.querySelector(".a4MeterMarks")).toBeNull();
    expect(meter.querySelector(".a4MeterRing")).toBeNull();
    expect(meter.hasAttribute("data-ring")).toBe(false);
    expect(meter.querySelector(".a4MeterKey")!.textContent).toBe("Solid: this choice. Faint: up to what it rarely goes past.");
  });

  it("no estimate: it says so first; the meter's CSS moves along the line's start, with no motion when less is asked", async () => {
    await mount(props({ sharePercent: null, impact: impact({ meter: null, noEstimate: true, ready: { kind: "UNKNOWN" } }) }));
    expect(bar().querySelector(".a4ImpactNone")!.textContent).toBe("We can't estimate this debate yet. Your quota now:");
    const own = CSS.slice(CSS.indexOf(".a4Impact{"));
    expect(own).toMatch(/\.a4MeterFill\{[^}]*transition:width/u);
    expect(own).toMatch(/\.a4MeterRing\{[^}]*inset-inline-start:var\(--a4-ring/u);
    expect(own).toMatch(/prefers-reduced-motion: reduce\)\{\.a4MeterHigh,\.a4MeterFill,\.a4MeterRing,\.a4MeterRingWords,\.a4MeterMark\{transition:none\}/u);
  });
});
