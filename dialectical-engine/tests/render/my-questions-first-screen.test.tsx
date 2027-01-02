// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * "My questions" opens on its list (the flicker check of 1 Jan 2027). Before, a signed-in person saw three throw-away looks
 * ("One moment…" with a spinner, "One moment…" without, "My questions / Loading…"), the footer jumping under each, and Back
 * from a debate lost the place in the list. Now:
 *  - with the server's first screen (lib/v4/allMapsFirstScreen.ts) the list, the questions not started yet and the gates'
 *    answer are the first look, in the page the server sends and in the browser's first drawing, before any read of the
 *    browser's answers;
 *  - a drawing that was on this tab's screen before (the router's copy at Back), or one drawn for another session, is not
 *    shown again until it has been read again (lib/v4/pageKept.ts): the page waits as the outline of its cards, as tall as
 *    the list was, so the browser finds the scrolled place, and the list takes the outline's place with no entrance;
 *  - wherever the browser reads the list itself, the wait is that one outline from the session check on, and the tray of
 *    questions not started yet never comes before the list;
 *  - the cards "Show more" brings rise at once.
 * The page, its list and its hooks are the real ones; the gate, the session and the API are stood in. Every text is made up.
 */
type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const HELD = "c".repeat(43);
const api = vi.hoisted(() => ({
  held: "" as string | null,
  index: null as unknown,
  /** While set, the answer list's read waits for it. */
  gate: null as null | Promise<void>,
  saved: [] as unknown[],
  /** While set, the read of the questions not started yet waits for it. */
  savedGate: null as null | Promise<void>,
  /** What each dig's own answer says; one that is not here cannot be read. */
  answers: {} as Record<string, unknown>,
  answerGate: null as null | Promise<void>,
  indexReads: [] as number[],
  sessionReads: 0
}));
vi.mock("@/lib/api", () => ({
  heldSessionCookie: () => api.held,
  holdsNoSession: () => false,
  COOKIE_SESSION_MARKER: "cookie-session",
  validateSession: async () => { api.sessionReads += 1; },
  contractClient: {
    readAnswerIndex: async (limit: number, offset: number) => {
      api.indexReads.push(offset);
      if (api.gate !== null) await api.gate;
      const all = api.index as { items: unknown[]; total: number };
      return { ...all, items: all.items.slice(offset, offset + limit), limit, offset };
    },
    readDigLinks: async () => ({ parent: null, children: [] }),
    listSavedQuestions: async () => {
      if (api.savedGate !== null) await api.savedGate;
      return { questions: api.saved };
    },
    readRunAnswer: async (runId: string) => {
      if (api.answerGate !== null) await api.answerGate;
      if (api.answers[runId] === undefined) throw new Error("not readable");
      return api.answers[runId];
    }
  }
}));
/** The gate as the page sees it: open with the server's checks, else open or still checking as the test says. */
const gate = vi.hoisted(() => ({ open: true, serverChecks: undefined as unknown, checkingView: undefined as unknown }));
vi.mock("@/components/AuthGate", () => ({
  AuthGate: (props: { children: (marker: string) => ReactNode; serverChecks?: unknown; checkingView?: ReactNode }) => {
    gate.serverChecks = props.serverChecks;
    gate.checkingView = props.checkingView;
    return props.serverChecks !== undefined || gate.open ? props.children("cookie-session") : props.checkingView ?? null;
  }
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { V4AllMaps } from "../../apps/ui/components/v4/V4AllMaps.js";
import { ALL_MAPS_STEP, type AllMapsFirstScreen } from "../../apps/ui/lib/v4/allMaps.js";
import { homeSessionMark } from "../../apps/ui/lib/v4/homeList.js";
import { shelfOfIndex } from "../../apps/ui/lib/v4/mapShelf.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const ui = (file: string): string => readFileSync(resolve(import.meta.dirname, "../../apps/ui", file), "utf8");
const CATALOG = JSON.parse(ui("messages/en/v4.json")) as Record<string, string>;
const GATE_WORDS = JSON.parse(ui("messages/en/newDebate.json")) as Record<string, string>;
const LOADING = CATALOG["v4.common.loading"]!;
const CHECKING = GATE_WORDS["newDebate.checkingSession"]!;

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n: number, question: string) => ({ run_ref: id(n), question_line: question, created_at_sequence: n, dug_from: null });
const indexOf = (rows: readonly unknown[]) => ({ items: rows, open_runs: [], limit: 32, offset: 0, total: rows.length });
const SERVED_ROWS = [row(2, "Should the city fund the tram line?"), row(1, "Should the port be moved out of town?")];
const SAVED = [{ id: "5a1c0f3e-2b7d-4c9e-8f00-000000000011", question: "Should Bucharest build a second metro ring?", saved_at: "2026-10-20T09:00:00.000Z" }];

let drawings = 0;
/** A first screen as the page's server hands it over, for the session this browser holds. */
function firstScreen(over: Partial<AllMapsFirstScreen> = {}): AllMapsFirstScreen {
  drawings += 1;
  return {
    name: `drawing-${drawings}`, session: homeSessionMark(HELD), cookie: true, checks: { legalClear: true },
    shelf: { maps: shelfOfIndex(indexOf(SERVED_ROWS) as never, CATALOG), more: true, anyRows: true }, keptOff: {}, saved: SAVED as never, copies: null,
    ...over
  };
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeEach(() => {
  api.held = HELD;
  api.index = indexOf(SERVED_ROWS);
  api.gate = null;
  api.saved = SAVED;
  api.savedGate = null;
  api.answers = {};
  api.answerGate = null;
  api.indexReads = [];
  api.sessionReads = 0;
  gate.open = true;
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => { for (let tick = 0; tick < 12; tick += 1) await Promise.resolve(); });
  }
}
const page = (screen: AllMapsFirstScreen | null): React.ReactElement =>
  <V4AllMaps catalog={CATALOG} newDebateCatalog={GATE_WORDS} locale="en" firstScreen={screen} />;
async function mount(screen: AllMapsFirstScreen | null): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(page(screen)));
  return host;
}
async function unmount(): Promise<void> {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
}

const cards = (): string[] => [...host!.querySelectorAll(".mq-card .cardLink")].map((one) => one.textContent ?? "");
const outline = (): HTMLElement | null => host!.querySelector<HTMLElement>("[data-maps-waiting]");
const tray = (): HTMLElement | null => host!.querySelector<HTMLElement>("[data-not-started]");
const main = (): HTMLElement => host!.querySelector<HTMLElement>("[data-rl-page]")!;

describe("with the server's first screen, the list is the page's first look", () => {
  it("is in the page the server sends: the cards and the tray, and nothing that waits", () => {
    const html = renderToString(page(firstScreen()));
    expect(gate.serverChecks).toEqual({ legalClear: true });
    expect(html).toContain("Should the city fund the tram line?");
    expect(html).toContain("Should Bucharest build a second metro ring?");
    expect(html).not.toContain("data-maps-waiting");
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain(LOADING);
    expect(html).not.toContain(CHECKING);
  });

  it("the server writes no day or hour of its own clock: they keep their room, unseen, until the browser writes them", async () => {
    const html = renderToString(page(firstScreen()));
    // The tray's day ("20 Oct") is the browser's to say: the server does not know the person's time zone.
    expect(html).toMatch(/<span style="visibility:hidden">20 Oct<\/span>/u);
    const drawn = await mount(firstScreen());
    const day = [...drawn.querySelectorAll<HTMLElement>("[data-saved-line] .mut span")].find((one) => one.textContent === "20 Oct");
    expect(day).toBeDefined();
    expect(day!.style.visibility).toBe("");
  });

  it("is the browser's first drawing too, before any of its own reads has answered", async () => {
    const held = deferred<void>();
    api.gate = held.promise;
    await mount(firstScreen());
    // The browser's own read is out and unanswered; the list is the server's.
    expect(api.indexReads).toEqual([0]);
    expect(cards()).toEqual(["Should the city fund the tram line?", "Should the port be moved out of town?"]);
    expect(tray()?.textContent).toContain("Should Bucharest build a second metro ring?");
    expect(outline()).toBeNull();
    expect(host!.querySelector("[role=status]")).toBeNull();
    expect(main().classList.contains("mq-wait")).toBe(false);
    // The read that only confirms the server's list does not put "Show more" off.
    expect(host!.querySelector<HTMLButtonElement>("[data-maps-more]")!.disabled).toBe(false);
    // The browser's own read takes over once it answers.
    api.index = indexOf([row(3, "Should the old bridge be rebuilt?"), ...SERVED_ROWS]);
    held.resolve();
    await settle();
    expect(cards()[0]).toBe("Should the old bridge be rebuilt?");
    expect(cards()).toHaveLength(3);
  });

  it("a dig the server found kept off a public page stands apart from the first look, and no card leaves the list later", async () => {
    const dig = { ...row(3, "Dig: fares pay the drivers"), dug_on_public: true, dig_pick: "Fares pay the drivers" };
    const rows = [dig, ...SERVED_ROWS];
    api.index = indexOf(rows);
    const held = deferred<void>();
    api.gate = held.promise;
    const kept = { public_ref: "f1000000-0000-4000-8000-000000000001", state: "KEPT_PRIVATE" };
    await mount(firstScreen({ shelf: { maps: shelfOfIndex(indexOf(rows) as never, CATALOG), more: false, anyRows: true }, keptOff: { [id(3)]: kept } as never }));
    const apart = host!.querySelector("[data-maps-kept-off]");
    expect(apart?.querySelectorAll(".mq-card")).toHaveLength(1);
    expect(apart!.querySelector("[data-shelf-kept-off=KEPT_PRIVATE]")).not.toBeNull();
    expect(host!.querySelectorAll("[data-maps-list] .mq-card")).toHaveLength(2);
    held.resolve();
    await settle();
    expect(host!.querySelectorAll("[data-maps-list] .mq-card")).toHaveLength(2);
    expect(host!.querySelectorAll("[data-maps-kept-off] .mq-card")).toHaveLength(1);
  });

  it("keeps the server's list when the browser's own read fails, with no failure said over a list that is there", async () => {
    api.index = null;
    await mount(firstScreen());
    await settle();
    expect(cards()).toHaveLength(2);
    expect(host!.textContent).not.toContain(CATALOG["v4.maps.failed"]!);
  });
});

describe("a drawing that may not be shown again", () => {
  it("the router's copy (Back) waits as the outline, as tall as the list was, and the list comes back with no entrance", async () => {
    // A browser stand-in has no layout: the page says it is 1234 px tall, and its size is watched at once.
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly told: () => void) {} observe(): void { this.told(); } disconnect(): void {} });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1234);
    const screen = firstScreen();
    await mount(screen);
    await settle();
    expect(host!.querySelector("[data-maps-list]")!.classList.contains("rise")).toBe(true);
    await unmount();

    const held = deferred<void>();
    api.gate = held.promise;
    gate.open = false;
    await mount(screen);
    // Nothing of the old drawing: the gate checks in the browser and shows the list's outline meanwhile.
    expect(gate.serverChecks).toBeUndefined();
    expect(cards()).toEqual([]);
    expect(outline()).not.toBeNull();
    expect(main().style.minHeight).toBe("1234px");
    expect(host!.querySelector("[role=status]")!.textContent).toBe(CHECKING);
    // Let in, the page waits for its own read in the same shape, as tall.
    gate.open = true;
    await act(async () => root!.render(page(screen)));
    expect(cards()).toEqual([]);
    expect(tray()).toBeNull();
    expect(outline()).not.toBeNull();
    expect(main().style.minHeight).toBe("1234px");
    expect(main().classList.contains("mq-wait")).toBe(true);
    expect(main().getAttribute("aria-busy")).toBe("true");
    held.resolve();
    await settle();
    expect(cards()).toHaveLength(2);
    expect(outline()).toBeNull();
    expect(main().style.minHeight).toBe("");
    expect(main().getAttribute("aria-busy")).toBeNull();
    expect(host!.querySelector("[data-maps-list]")!.classList.contains("rise")).toBe(false);
  });

  describe("the list a person left opened further, with a dig kept off its public page", () => {
    const DIG = 200;
    const KEPT = { contribution: { public_ref: "f1000000-0000-4000-8000-000000000001", state: "KEPT_PRIVATE" } };
    const apart = (): number => host!.querySelectorAll("[data-maps-kept-off] .mq-card").length;
    const listed = (): number => host!.querySelectorAll("[data-maps-list] .mq-card").length;
    /** The page opened, its list opened further with "Show more", the dig found, and the page left. */
    async function openedFurther(): Promise<AllMapsFirstScreen> {
      const dig = { ...row(DIG, "Dig: fares pay the drivers"), dug_on_public: true, dig_pick: "Fares pay the drivers" };
      api.index = indexOf([dig, ...Array.from({ length: ALL_MAPS_STEP + 3 }, (_, at) => row(100 - at, `Should town ${at + 1} get a tram?`))]);
      api.answers = { [id(DIG)]: KEPT };
      const screen = firstScreen({ shelf: null, keptOff: null });
      await mount(screen);
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP - 1, 1]);
      await act(async () => host!.querySelector<HTMLButtonElement>("[data-maps-more]")!.click());
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP + 3, 1]);
      await unmount();
      return screen;
    }

    it("comes back as long as it was, the dig apart from its first look, before that dig's answer is read again", async () => {
      const screen = await openedFurther();
      const held = deferred<void>();
      api.answerGate = held.promise;
      await mount(screen);
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP + 3, 1]);
      held.resolve();
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP + 3, 1]);
    });

    it("puts the dig back in the list when its answer no longer says it was kept off", async () => {
      const screen = await openedFurther();
      api.answers = { [id(DIG)]: {} };
      await mount(screen);
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP + 4, 0]);
    });

    it("is for the session it was found in alone: another one's page starts from its own first cards, and knows of no dig", async () => {
      const screen = await openedFurther();
      api.held = "d".repeat(43);
      api.answerGate = new Promise(() => undefined);
      await mount(screen);
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP, 0]);
      await unmount();
      // The first person's was dropped as the other one's list was kept.
      api.held = HELD;
      await mount(screen);
      await settle();
      expect([listed(), apart()]).toEqual([ALL_MAPS_STEP, 0]);
    });

    it("keeps nothing of it in the browser's storage", async () => {
      localStorage.clear();
      sessionStorage.clear();
      await openedFurther();
      expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
    });
  });

  it("the outline has as many cards as fill the height the list had, never fewer than five", async () => {
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly told: () => void) {} observe(): void { this.told(); } disconnect(): void {} });
    const tall = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get");
    for (const [height, count] of [[600, 5], [3800, 22]] as const) {
      tall.mockReturnValue(height);
      const screen = firstScreen();
      await mount(screen);
      await settle();
      await unmount();
      const held = deferred<void>();
      api.gate = held.promise;
      for (const open of [false, true]) {
        gate.open = open;
        await mount(screen);
        expect(main().style.minHeight).toBe(`${height}px`);
        expect(outline()!.querySelectorAll("li.lb-card")).toHaveLength(count);
        await unmount();
      }
      held.resolve();
      api.gate = null;
    }
  });

  it("holds the height until the questions not started yet are read too, which stand under the list on a phone", async () => {
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly told: () => void) {} observe(): void { this.told(); } disconnect(): void {} });
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1234);
    const screen = firstScreen();
    await mount(screen);
    await settle();
    expect(main().style.minHeight).toBe("");
    await unmount();
    const held = deferred<void>();
    api.savedGate = held.promise;
    await mount(screen);
    await settle();
    expect(cards()).toHaveLength(2);
    expect(outline()).toBeNull();
    expect(tray()).toBeNull();
    expect(main().style.minHeight).toBe("1234px");
    held.resolve();
    await settle();
    expect(tray()).not.toBeNull();
    expect(main().style.minHeight).toBe("");
  });

  it("keeps the height the list had when its size watch is told of the page once more as it is taken off the document", async () => {
    const told: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(private readonly tell: () => void) { told.push(tell); } observe(): void { this.tell(); } disconnect(): void {} });
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1234);
    const screen = firstScreen();
    await mount(screen);
    await settle();
    height.mockReturnValue(0);
    for (const tell of told) tell();
    await unmount();
    height.mockReturnValue(1234);
    gate.open = false;
    await mount(screen);
    expect(main().style.minHeight).toBe("1234px");
  });

  it("a drawing made for another session than the one this browser holds is not shown", async () => {
    const held = deferred<void>();
    api.gate = held.promise;
    api.held = "d".repeat(43);
    await mount(firstScreen());
    expect(gate.serverChecks).toBeUndefined();
    expect(cards()).toEqual([]);
    expect(outline()).not.toBeNull();
    held.resolve();
    await settle();
  });

  it("a screen whose checks the server could not confirm hands the gate nothing", async () => {
    gate.open = false;
    await mount(firstScreen({ checks: null, shelf: null, saved: null }));
    expect(gate.serverChecks).toBeUndefined();
    expect(outline()).not.toBeNull();
  });
});

describe("where the browser reads the list itself", () => {
  it("the page's first element is a plain box that cannot take focus: the router focuses a new page's first element, and the browser scrolls to it", async () => {
    await mount(firstScreen());
    const first = host!.firstElementChild as HTMLElement;
    expect(first.hasAttribute("data-maps-page")).toBe(true);
    expect(first.hasAttribute("tabindex")).toBe(false);
    expect(first.className).toBe("");
    // The content's start, which the skip link focuses, is inside it.
    expect(first.querySelector("#page-content")?.getAttribute("tabindex")).toBe("-1");
  });

  it("a person who came with a session waits in the list's shape from the session check on; a stranger gets the gate's own line", async () => {
    gate.open = false;
    await mount(firstScreen({ checks: null, shelf: null, saved: null }));
    expect(outline()).not.toBeNull();
    expect(host!.querySelector("h1")!.textContent).toBe(CATALOG["v4.maps.title"]);
    expect(main().classList.contains("mq-wait")).toBe(true);
    // The outline is for the eye; a screen reader hears the gate's words once.
    expect(outline()!.querySelector("ul")!.getAttribute("aria-hidden")).toBe("true");
    expect(outline()!.querySelectorAll("li.card.lb-card")).toHaveLength(5);
    expect(host!.querySelectorAll("[role=status]")).toHaveLength(1);
    await unmount();
    await mount(firstScreen({ cookie: false, checks: null, shelf: null, saved: null }));
    expect(gate.checkingView).toBeUndefined();
    await unmount();
    await mount(null);
    expect(gate.checkingView).toBeUndefined();
  });

  it("the tray of questions not started yet never comes before the list: the outline stands until the list is read", async () => {
    const held = deferred<void>();
    api.gate = held.promise;
    await mount(null);
    await settle();
    // The saved questions have answered (one quick read); the list has not.
    expect(tray()).toBeNull();
    expect(outline()).not.toBeNull();
    expect(host!.querySelector("[role=status]")!.textContent).toBe(LOADING);
    expect(host!.querySelector("[role=status]")!.classList.contains("sr")).toBe(true);
    held.resolve();
    await settle();
    expect(cards()).toHaveLength(2);
    expect(tray()).not.toBeNull();
    expect(outline()).toBeNull();
    // A page that opens keeps its entrance.
    expect(host!.querySelector("[data-maps-list]")!.classList.contains("rise")).toBe(true);
  });

  it("the outline's look and the page's height while it waits are the stylesheet's", () => {
    const css = ui("app/design/screens/20-lists-report.css");
    expect(css).toMatch(/\.mq-wait\{min-height:100vh;min-height:100dvh\}/u);
    expect(css).toMatch(/\.lb-wait \.lb-card\{min-height:148px;gap:10px\}/u);
  });
});

describe("the cards 'Show more' brings", () => {
  it("are marked, and rise at once instead of waiting a later card's turn", async () => {
    const many = Array.from({ length: ALL_MAPS_STEP + 3 }, (_, at) => row(100 - at, `Should town ${at + 1} get a tram?`));
    api.index = indexOf(many);
    await mount(null);
    await settle();
    expect(cards()).toHaveLength(ALL_MAPS_STEP);
    expect(host!.querySelectorAll("[data-maps-added]")).toHaveLength(0);
    await act(async () => host!.querySelector<HTMLButtonElement>("[data-maps-more]")!.click());
    await settle();
    expect(cards()).toHaveLength(ALL_MAPS_STEP + 3);
    const added = [...host!.querySelectorAll(".mq-card")].map((card) => card.hasAttribute("data-maps-added"));
    expect(added.indexOf(true)).toBe(ALL_MAPS_STEP);
    expect(added.filter(Boolean)).toHaveLength(3);
    // The first screen's later cards wait their turn (app.css `.rise > :nth-child(n+7)`); an added card's wait left a hole in the page.
    expect(ui("app/design/screens/20-lists-report.css")).toMatch(/\.mq-page \.rise > \[data-maps-added\]\{animation-delay:0s\}/u);
  });
});
