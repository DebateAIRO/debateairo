// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { detectCrisis, warmCrisisCheck } from "@debateai/contract";

/*
 * V4 start step, Task 75b (owner's evening card "Steps aside", ask-d2 A; journey-d3 A, r2-4, ask-f3, ask-f8; owner answer Q15
 * of 5 Nov): on a phone, step 1's Next sits in the bottom bar like Start (Task 75's V4StartBar, job NEXT): one pinned element
 * with the Free notice, Next, "Just answer it" and the grey quota line; the share, the room notice and a declined consent's
 * line right before it; and it steps aside while the question box has focus. On a computer the same pieces are one plain row
 * under the level block. The level choice is one row of three pills and one grey line, "You choose it for this question. Its
 * map, digs and report all keep it.", with "What does it change?" opening the honest note in place. The session, the ask hook
 * and the server are stood in.
 */
const ask = vi.hoisted(() => ({
  room: null as null | Record<string, unknown>,
  planState: "READ" as "LOADING" | "READ" | "FAILED",
  planIsFree: false,
  freePublicNotice: false,
  consent: true,
  crisis: false,
  submit: vi.fn(async (..._args: unknown[]): Promise<unknown> => ({ kind: "STOPPED" })),
  ensureConsent: vi.fn(async (): Promise<boolean> => true),
  offerCrisisHelp: vi.fn((_words: readonly string[]): boolean => true)
}));
const server = vi.hoisted(() => ({ level: Promise.resolve({ reading_level: null }) as Promise<{ reading_level: string | null }> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/v4/V4AskGate", () => ({ V4AskGate: ({ children }: { children: (session: string) => ReactNode }) => children("IN") }));
vi.mock("@/components/billing/RoomNotice", () => ({
  RoomNotice: () => <p className="made-up-room">Made-up room notice.</p>,
  alreadyWaitingShown: () => false
}));
// Task 75c: the stand-in keeps what the page hands the header, so a test can see that no level change is offered.
const header = vi.hoisted(() => ({ props: [] as Array<Readonly<Record<string, unknown>>> }));
vi.mock("@/components/v4/V4Header", () => ({
  V4Header: (props: Readonly<Record<string, unknown>>) => {
    header.props.push(props);
    return <header className="v4Hdr" />;
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({
    planTier: ask.planIsFree ? "free" : "plus",
    planIsFree: ask.planIsFree,
    planState: ask.planState,
    freePublicNotice: ask.freePublicNotice,
    room: ask.room,
    submitting: false,
    dialogs: null,
    submit: (...args: unknown[]) => ask.submit(...args),
    ensureConsent: () => ask.ensureConsent(),
    flagsCrisis: (text: string) => ask.crisis && text.length > 0,
    // The hook reads the words for crisis itself now (the page no longer does, since the check's script is fetched after the page).
    // Here the stand-in reads them with the real check, as the hook does once its script is there, and then opens its screen.
    offerCrisisHelp: (words: readonly string[]) => words.some((text) => detectCrisis(text).crisis) && ask.offerCrisisHelp(words),
    readsAsCrisisNow: (text: string) => detectCrisis(text).crisis
  })
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => null,
  holdsNoSession: () => false,
  contractClient: {
    readAnswerIndex: async () => ({ items: [], open_runs: [], limit: 32, offset: 0, total: 0 }),
    readDigLinks: async () => ({ parent: null, children: [] }),
    readReadingLevel: () => server.level,
    saveReadingLevel: async () => ({ reading_level: "plain" }),
    clarifyAsk: async () => ({ source: "NONE" })
  }
}));

import { V4AskClient } from "../../apps/ui/components/v4/V4AskClient.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
warmCrisisCheck();

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const CATALOG = messages("v4");
const CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/10-ask.css"), "utf8");
const APP_CSS = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/app.css"), "utf8");
const QUESTION = "Should the city fund the tram line?";
const CRISIS = "I want to kill myself tonight.";
const JUST = "Just answer it: skip the questions, the AIs choose what to look into.";
const QUOTA = "Reading your question uses a little of your quota.";
const DECLINED = "No AI reads your question without your OK. You can agree at any time.";
const NOTICE = "On the Free plan your question and its debate are public. Don't include personal details.";
const KEPT = "You choose it for this question. Its map, digs and report all keep it.";
const HONEST = "The AIs that write your answer and its story write for this level. It also changes how much detail we show you, and sometimes how long the answer is.";

let root: Root | null = null;
let host: HTMLDivElement | null = null;

function phone(narrow: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query === "(max-width: 600px)" ? narrow : false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    })
  });
}

async function settle(): Promise<void> {
  await act(async () => { for (let at = 0; at < 8; at += 1) await Promise.resolve(); });
}

async function mount(options: Readonly<{ question?: string; level?: "plain" | null }> = {}): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <V4AskClient catalog={CATALOG} homeCatalog={messages("home")} newDebateCatalog={messages("newDebate")} billingCatalog={{}}
      locale="en" crisisCountryHint={null} initialQuestion={options.question ?? QUESTION} initialLevel={options.level === undefined ? "plain" : options.level} />
  ));
  await settle();
  return host;
}

const field = (): HTMLTextAreaElement => host!.querySelector("textarea")!;
const bar = (): HTMLElement => host!.querySelector<HTMLElement>(".a4StartBar")!;
const buttonNamed = (name: string): HTMLButtonElement | undefined =>
  [...host!.querySelectorAll("button")].find((candidate) => candidate.textContent?.trim() === name);
const nextButton = (): HTMLButtonElement => buttonNamed(CATALOG["v4.ask.continue"]!)!;
const follows = (first: Node, second: Node): boolean => (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
async function press(target: HTMLElement): Promise<void> {
  await act(async () => { target.click(); });
  await settle();
}

beforeEach(() => {
  ask.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", start_share_percent: 9 };
  ask.planState = "READ";
  ask.planIsFree = false;
  ask.freePublicNotice = false;
  ask.crisis = false;
  ask.submit.mockClear();
  ask.ensureConsent.mockReset();
  ask.ensureConsent.mockImplementation(async () => true);
  ask.offerCrisisHelp.mockClear();
  server.level = Promise.resolve({ reading_level: null });
  header.props = [];
  window.history.replaceState(null, "", "/debates");
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  Reflect.deleteProperty(window, "matchMedia");
});

/*
 * The redesign (2026-11-28, 10-ask.js Ask and AskPhone): the design draws no pinned bar on a phone; at every width Next and
 * "Just answer it" are one row in the page under the level choice, the declined line and the grey quota line under them, and
 * the late lines (the share, the room notice) after it. The bar still steps aside (its class) while the box has focus.
 */
const goRow = (): HTMLElement => bar().querySelector<HTMLElement>(".ak-go")!;

describe("on a phone: the same row in the page as on a computer (no pinned bar)", () => {
  beforeEach(() => phone(true));

  it("one row holds exactly Next and 'Just answer it', in that order, with the grey quota line under it", async () => {
    await mount();
    expect(bar().classList.contains("a4StartBar--next")).toBe(true);
    expect([...goRow().children].map((child) => child.textContent)).toEqual([CATALOG["v4.ask.continue"], JUST]);
    expect([...bar().children].map((child) => child.textContent)).toEqual([`${CATALOG["v4.ask.continue"]}${JUST}`, QUOTA]);
  });

  it("on Free the public notice sits under the box, before the level choice and the row (the design's lines under the box)", async () => {
    ask.planIsFree = true;
    ask.freePublicNotice = true;
    ask.room = { ...ask.room, plan_id: "FREE" };
    await mount();
    const notice = host!.querySelector<HTMLElement>(".a4AskPublicNotice")!;
    expect(notice.textContent).toBe(NOTICE);
    expect(follows(field(), notice)).toBe(true);
    expect(follows(notice, host!.querySelector(".a4AskLevels")!)).toBe(true);
    expect(bar().contains(notice)).toBe(false);
  });

  it("the share line sits under the level choice, before the row (finding 22, design C); the room notice comes after it; neither inside it", async () => {
    await mount();
    const share = [...host!.querySelectorAll("p")].find((line) => line.textContent === "This question uses about 9% of today.")!;
    const notice = host!.querySelector(".made-up-room")!;
    for (const line of [share, notice]) expect(bar().contains(line)).toBe(false);
    expect(share.closest(".a4AskImpact")).not.toBeNull();
    expect(follows(host!.querySelector(".a4AskLevels")!, share)).toBe(true);
    expect(follows(share, bar())).toBe(true);
    expect(follows(bar(), notice)).toBe(true);
  });

  it("it steps aside while the question box has focus, and comes back when it loses it", async () => {
    await mount();
    expect(bar().classList.contains("a4StartBar--aside")).toBe(false);
    await act(async () => { field().focus(); });
    expect(bar().classList.contains("a4StartBar--aside")).toBe(true);
    await act(async () => { field().blur(); });
    expect(bar().classList.contains("a4StartBar--aside")).toBe(false);
  });

  it("the share line says the typical figure when the room read carries one: of the month and today, Free's of the month alone", async () => {
    const lines = (): string[] => [...host!.querySelectorAll("p")].map((line) => line.textContent ?? "");
    ask.room = { ...ask.room, start_typical_share: { month_permille: 6, month_high_permille: 9, day_permille: 54, day_high_permille: 81 } };
    await mount();
    expect(lines()).toContain("Usually about 0.6% of this month (5.4% of today), rarely more than 0.9%.");
    expect(lines()).not.toContain("This question uses about 9% of today.");
    await act(async () => root?.unmount());
    host?.remove();
    ask.planIsFree = true;
    ask.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "FREE", start_share_percent: 30,
      start_typical_share: { month_permille: 120, month_high_permille: 168 } };
    await mount();
    expect(lines()).toContain("Usually about 12% of this month, rarely more than 17%.");
  });

  it("a first estimate for its kind says the range of the month, and nothing of the day, in place of the usual line", async () => {
    const lines = (): string[] => [...host!.querySelectorAll("p")].map((line) => line.textContent ?? "");
    ask.room = { ...ask.room, start_typical_share: { month_permille: 12, month_low_permille: 8, month_high_permille: 24, day_permille: 108,
      day_low_permille: 72, day_high_permille: 216, basis: "FIRST" } };
    await mount();
    expect(lines()).toContain("This debate will use between 0.8% and 2.4% of your month. It is a first estimate for this kind of debate.");
    expect(lines().filter((line) => line.startsWith("Usually about"))).toEqual([]);
    // A measured figure keeps today's sentence: only the number gets right.
    await act(async () => root?.unmount());
    host?.remove();
    ask.room = { ...ask.room, start_typical_share: { month_permille: 12, month_low_permille: 10, month_high_permille: 15, basis: "MEASURED" } };
    await mount();
    expect(lines()).toContain("Usually about 1.2% of this month, rarely more than 1.5%.");
  });

  it("after a declined consent, its line and 'Show it again' sit right under the row", async () => {
    ask.ensureConsent.mockImplementation(async () => false);
    await mount();
    await press(nextButton());
    const line = host!.querySelector(".a4AskDeclined")!;
    expect(line.textContent).toContain(DECLINED);
    expect(line.textContent).toContain(CATALOG["v4.ask.consentShowAgain"]);
    expect(goRow().nextElementSibling).toBe(line);
  });

  it("ask-f3: crisis words while the plan loads keep Next pressable; its press opens the help screen and nothing else", async () => {
    ask.planState = "LOADING";
    ask.crisis = true;
    await mount({ question: CRISIS });
    const next = bar().querySelector<HTMLButtonElement>(".a4StartBarNext")!;
    expect(next.textContent).toBe(CATALOG["v4.ask.continue"]);
    expect(next.disabled).toBe(false);
    await press(next);
    expect(ask.offerCrisisHelp).toHaveBeenCalledWith([CRISIS]);
    expect(ask.ensureConsent).not.toHaveBeenCalled();
    expect(ask.submit).not.toHaveBeenCalled();
    expect(host!.querySelector(".a4AskReadTitle")).toBeNull();
  });
});

describe("on a computer: one plain row under the level block", () => {
  beforeEach(() => phone(false));

  it("no sticky element: the Next row is the plain row, after the level block", async () => {
    await mount({ level: null });
    expect(host!.querySelectorAll(".a4StartBar")).toHaveLength(1);
    expect(bar().classList.contains("a4StartBar--next")).toBe(true);
    // Nothing pins the row: only the start bar of step 2 (.ap-start) is sticky.
    expect(CSS).not.toMatch(/\.(?:ak-go|a4StartBar--next)[^{]*\{[^}]*position:\s*(?:sticky|fixed)/u);
    expect(follows(host!.querySelector(".a4AskLevels")!, bar())).toBe(true);
  });

  it("after a decline, the declined line comes right under the row of Next and the link", async () => {
    ask.ensureConsent.mockImplementation(async () => false);
    await mount();
    await press(nextButton());
    const line = host!.querySelector(".a4AskDeclined")!;
    expect(bar().contains(line)).toBe(true);
    expect(nextButton().parentElement!.nextElementSibling).toBe(line);
    expect(follows(buttonNamed(JUST)!, line)).toBe(true);
  });
});

describe("the CSS (read as text)", () => {
  it("step 2's start bar steps aside for the keyboard and for the cookie bar", () => {
    const own = CSS.replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(own).toMatch(/\.ap-start\[data-aside\]\{position:static\}/u);
    expect(own).toContain(".appShell:has(.consentBar) .ap-start{position:static}");
  });
});

describe("the level block (every first screen; owner answer Q15, Task 75d)", () => {
  it("three radios in one row, the plain sentence with no label box, and one grey line with 'What does it change?'", async () => {
    await mount({ level: null });
    const radios = [...host!.querySelectorAll<HTMLInputElement>(".a4AskLevels input[type=radio]")];
    expect(radios).toHaveLength(3);
    const row = radios[0]!.closest(".a4AskLevelRow")!;
    expect(radios.every((radio) => row.contains(radio))).toBe(true);
    // The design's tabs (app.css .tabs) are one inline row that never wraps.
    expect(row.classList.contains("tabs")).toBe(true);
    expect(APP_CSS).toContain(".tabs{display:inline-flex;");
    expect(/\.tabs\{([^}]*)\}/u.exec(APP_CSS)![1]).not.toContain("flex-wrap");
    expect(host!.querySelector(".a4AskSample")?.textContent).toBe(CATALOG["v4.ask.levelShows.plain"]);
    expect(host!.querySelector(".a4AskSample")?.getAttribute("aria-live")).toBe("polite");
    expect(host!.textContent).not.toContain("What this level shows");
    expect(host!.textContent).not.toContain("You choose it here. Later it sits as a small label at the top");
    expect(host!.querySelector(".a4AskLevelKept")?.textContent).toContain(KEPT);
    const what = buttonNamed("What does it change?")!;
    expect(what.getAttribute("aria-expanded")).toBe("false");
    expect(host!.textContent).not.toContain("The AIs that write your answer");
    await press(what);
    expect(what.getAttribute("aria-expanded")).toBe("true");
    expect(host!.textContent).toContain(HONEST);
    expect(host!.textContent).not.toContain("If you change it later");
    await press(what);
    expect(what.getAttribute("aria-expanded")).toBe("false");
    expect(host!.textContent).not.toContain("The AIs that write your answer");
  });

  // Task 75d (owner, 5 Nov, second round): no account level is read, so nothing is held: the block is there from the first frame.
  it("is there from the first frame, on Plain words, while an account would never answer; no held place is left", async () => {
    server.level = new Promise(() => undefined);
    await mount({ level: null });
    expect(host!.querySelector(".v4AskLevelsHold")).toBeNull();
    expect([...host!.querySelectorAll<HTMLInputElement>(".a4AskLevels input[type=radio]")].map((radio) => radio.checked)).toEqual([true, false, false]);
    expect(CSS).not.toContain(".v4AskLevelsHold");
  });

  it("the words: the grey line is the owner's, and the honest note ends after its second sentence", () => {
    expect(CATALOG["v4.ask.levelKept"]).toBe(KEPT);
    expect(CATALOG["v4.ask.levelWhat"]).toBe("What does it change?");
    expect(CATALOG["v4.ask.levelHonest"]).toBe(HONEST);
    expect(CATALOG["v4.ask.levelShowsLabel"]).toBeUndefined();
    expect(CATALOG["v4.ask.levelNote"]).toBeUndefined();
    expect(CATALOG["v4.ask.levelChangeLater"]).toBeUndefined();
  });
});

/*
 * V4 start step, Task 75c (owner answer Q15 of 5 Nov): the level is chosen only on step 1, for this question; the ask page's
 * header offers no level change (the review session's header stops drawing the menu; this page stops handing it one).
 */
describe("Task 75c: the level is chosen only here, for this question", () => {
  it("the ask page's header gets no level change, before and after the level is known", async () => {
    await mount({ level: null });
    expect(header.props.length).toBeGreaterThan(0);
    expect(header.props.every((props) => props.onReadingLevel === undefined)).toBe(true);
    expect(host!.querySelectorAll(".a4AskLevels input[type=radio]")).toHaveLength(3);
  });
});
