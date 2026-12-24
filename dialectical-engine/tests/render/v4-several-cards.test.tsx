// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type PublicDebate } from "@debateai/contract";

/*
 * Several cards under the main question of a public debate, dug with one press: each ticked card is a dig of its own, named by its card
 * alone. One consent, one Undo for all of them, then what became of each. The total is said before the press. One card alone goes from its
 * own box. The page is the whole public page, as a signed-in reader has it.
 */
const lane = vi.hoisted(() => ({
  submit: vi.fn(),
  readPublicDebate: vi.fn(),
  readAnswerIndex: vi.fn(),
  readRun: vi.fn(),
  cancelRun: vi.fn(),
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  ensureConsent: vi.fn(async () => true),
  signedIn: true,
  planTier: "free" as "free" | "premium",
  room: null as Record<string, unknown> | null,
  // The dig rooms, one object for as long as nothing in them changes, as the page's own read keeps them.
  rooms: { quick: null, thorough: null } as Record<"quick" | "thorough", Record<string, unknown> | null>
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/support/SupportWidget", () => ({ SupportWidget: () => null }));
vi.mock("@/lib/consumerWebAuthn", () => ({ createConsumerWebAuthnBrowser: () => ({ supportsConditional: async () => false, authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn() }) }));
const client = vi.hoisted(() => ({
  readOwnPublicDebate: async () => ({ run_id: null }),
  readPublicDebate: (...args: unknown[]) => lane.readPublicDebate(...args),
  readAnswerIndex: (...args: unknown[]) => lane.readAnswerIndex(...args),
  readRun: (...args: unknown[]) => lane.readRun(...args),
  cancelRun: (...args: unknown[]) => lane.cancelRun(...args),
  readRunAnswer: async () => { throw new Error("not settled"); },
  digBrief: () => lane.digBrief(),
  readReadingLevel: async () => ({ reading_level: "plain" }),
  saveReadingLevel: async () => ({ reading_level: "plain" })
}));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(), contractClient: client }));
vi.mock("@/lib/api", async (original) => ({ ...await original<Record<string, unknown>>(),
  validateSession: async () => { if (!lane.signedIn) throw new Error("no session"); }, contractClient: client }));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: lane.planTier, room: lane.room, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null,
    flagsCrisis: () => false, ensureConsent: () => lane.ensureConsent(), offerCrisisHelp: () => false })
}));
vi.mock("@/lib/v4/useDigQuota", async (original) => ({ ...await original<Record<string, unknown>>(),
  usePublicDigRooms: () => lane.rooms }));

import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { DIG_STARTED_SHOWN_MS, DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { rulesFor, stylesheet } from "./kbd-r4-e-css.js";
import { holdSessionCookies } from "../support/sessionCookie.js";
import { onSignInTripUnsent } from "../../apps/ui/lib/signInTrip.js";
import { toGoogleAndBack } from "../support/sign-in-trip.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string, locale = "en") =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/${locale}/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const [PUBLIC, HOME, CHROME] = [messages("public"), messages("home"), messages("chrome")] as const;
const OBJECTIONS = ["Small towns were barely studied.", "Drivers were not asked.", "Winter was left out.", "Tourists were left out.", "Night buses were left out."];
/** The first seeded page with five objections under its question, so it has six cards there. */
const page = (): PublicDebate => {
  const seeded = structuredClone(seedPublicDebates().find((debate) => debate.public_ref === PUBLIC_REF)!);
  return PublicDebateSchema.parse({ ...seeded, answer: { ...seeded.answer, residual_objections: OBJECTIONS } });
};
/** The same once somebody's dig on the card "o:1" is on the page. */
const withPathOf = (card: string): PublicDebate => {
  const before = page();
  return { ...before, contributions: [...before.contributions!, { position_ref: `added:${card}`, contributor: "Gentle Finch", contributed_on: "2026-11-04",
    line: "Drivers want it too: held up.", summary: "A dig looked at the card.", fate: "HELD_UP", what_changed: ["A new path."], own_rewrite: true, on_ref: null,
    added_path: true, update_ref: "f2000000-0000-4000-8000-0000000000a2", dig_paths: [] }] };
};
const openRuns = (...states: string[]) => ({ items: [], open_runs: states.map((state, at) => ({ run_ref: `r${String(at)}`, state })), limit: 30, offset: 0, total: states.length });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); }); };
const arrive = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    await flush();
  }
};
async function mount(debate = page(), v4 = V4, locale: "en" | "ro" = "en"): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  lane.rooms = { quick: lane.room, thorough: lane.room };
  await act(async () => root!.render(<PublicDebatePageClient debate={debate} locale={locale} storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC}
    homeCatalog={HOME} chromeCatalog={CHROME} v4Catalog={v4} newDebateCatalog={{}} />));
  await arrive();
}
const find = <T extends HTMLElement = HTMLElement>(selector: string): T | null => host!.querySelector<T>(selector);
const click = async (target: HTMLElement | null): Promise<void> => {
  if (target === null) throw new Error("nothing to press");
  await act(async () => { target.focus(); target.click(); });
  await flush();
};
const box = (card: string): HTMLInputElement => find<HTMLInputElement>(`[data-several-box="${card}"]`)!;
const tick = async (...cards: readonly string[]): Promise<void> => { for (const card of cards) await click(box(card)); };
const ticked = (): string[] => [...host!.querySelectorAll<HTMLInputElement>("[data-several-box]:checked")].map((one) => one.getAttribute("data-several-box")!);
const startButton = (): HTMLButtonElement | null => find<HTMLButtonElement>("[data-several-start]");
const notes = (): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>(".m4Undo")];
const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };
const placesSent = (): unknown[] => lane.submit.mock.calls.map((call) => call[3]);
const started = (n: number) => ({ kind: "STARTED", runId: `99999999-9999-4999-8999-99999999999${String(n)}` });
/** Each dig's answer by its card. */
const answers = (byCard: Readonly<Record<string, unknown>>): void => {
  let n = 0;
  lane.submit = vi.fn(async (...args: unknown[]) => byCard[(args[3] as { places: string[] }).places[0]!] ?? started(n += 1));
};
const SEVERAL_HELD = {
  en: "If you dig now, AIs from one company will write these digs, and an AI from the same company will check them, unless one from another company can be reached again.",
  ro: "Dacă aprofundați acum, modele de IA de la o singură companie vor scrie aceste aprofundări și un model de IA al aceleiași companii le va verifica, dacă între timp nu poate fi contactat din nou unul de la altă companie."
} as const;
const DIGGING = { kind: "REFUSED", message: V4["v4.public.refusal.cardDigging"], pageChanged: { cause: null }, cardTaken: "DIGGING" };
const DUG = { kind: "REFUSED", message: V4["v4.public.refusal.cardDug"], pageChanged: { cause: null }, cardTaken: "DUG" };

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-11-20T10:00:00Z") });
  holdSessionCookies();
  resetDigUndo();
  resetPublicDigs();
  lane.signedIn = true;
  lane.planTier = "free";
  lane.room = null;
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
  lane.ensureConsent = vi.fn(async () => true);
  lane.readPublicDebate = vi.fn(async () => page());
  lane.readAnswerIndex = vi.fn(async () => openRuns());
  lane.readRun = vi.fn(async () => ({ state: "RUNNING", hold_until: null }));
  answers({});
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  resetDigUndo();
  resetPublicDigs();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("the tab goes to Google for the sign-in and comes back", () => {
  const leave = async (): Promise<void> => { await act(async () => root?.unmount()); host?.remove(); root = null; resetDigUndo(); resetPublicDigs(); };
  beforeEach(() => { window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}`); });

  it("the digs of one press are pressed again together, with one Undo, each sent once", async () => {
    lane.submit = vi.fn(() => new Promise(() => undefined));
    // What is left of their month, which the note of a dig names: they are pressed again once the page has read it.
    lane.room = { room: "FITS", plan_id: "PLUS", dig_share_percent: 11 };
    await mount();
    await tick("o:0", "o:2");
    await click(startButton());
    await undoRunsOut();
    expect(placesSent()).toHaveLength(1);
    answers({});
    const trip = await toGoogleAndBack({ purpose: "DIG", leave, load: mount });
    expect([trip.left, trip.after]).toEqual([true, null]);
    expect(notes()).toHaveLength(1);
    expect(new Set(readDigUndo().map((entry) => entry.batch?.id)).size).toBe(1);
    expect(lane.submit).not.toHaveBeenCalled();
    await undoRunsOut();
    expect(placesSent().map((sent) => (sent as { places: string[] }).places)).toEqual([["o:0"], ["o:2"]]);
  });

  it("a page that cannot read what is left of their month presses nothing by itself, and says that they are signed in", async () => {
    lane.submit = vi.fn(() => new Promise(() => undefined));
    await mount();
    await tick("o:0", "o:2");
    await click(startButton());
    await undoRunsOut();
    answers({});
    const unsent = vi.fn();
    const stop = onSignInTripUnsent(unsent);
    const trip = await toGoogleAndBack({ purpose: "DIG", leave, load: mount });
    expect(trip.left).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    stop();
    expect(unsent).toHaveBeenCalledTimes(1);
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("cards that were only ticked are ticked again, and nothing is sent", async () => {
    await mount();
    await tick("o:0", "o:2");
    const { signInTripFor } = await import("../../apps/ui/lib/signInTrip.js");
    // Something else on the page asked for the sign-in.
    expect(signInTripFor({ account: "maria", purpose: "REQUEST", pressedAtMs: Date.now(), request: { call: "writePublicReport", args: [PUBLIC_REF] } })).toEqual({ words: false });
    const trip = await toGoogleAndBack({ purpose: "REQUEST", request: { call: "writePublicReport", args: [PUBLIC_REF] }, leave, load: mount });
    expect(trip.left).toBe(true);
    expect(ticked()).toEqual(["o:0", "o:2"]);
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
  });
});

describe("the cards under the question", () => {
  it("each has a tick box and a way to open it; nothing ticked says so", async () => {
    await mount();
    expect([...host!.querySelectorAll("[data-several-box]")].map((one) => one.getAttribute("data-several-box"))).toEqual(["o:0", "o:1", "o:2", "o:3", "o:4", "w"]);
    expect(find(".pk-intro")!.textContent).toBe("Each card starts its own dig and adds its own path.");
    expect(find("[data-several-none]")!.textContent).toBe("Nothing ticked yet. Tick at least one card to start.");
    expect(startButton()).toBeNull();
    // Linking is not offered on them.
    expect(find("[data-pick-act]")).toBeNull();
    // The star that sits on a path is no card: its row only opens it.
    expect(find("[data-public-star]")!.closest("[data-several-card]")).toBeNull();
    await click(find("[data-several-card='o:1'] [data-public-open]"));
    expect(find("[data-public-panel]")!.getAttribute("data-public-panel")).toBe("open");
    expect(find("[data-public-panel] h2")!.textContent).toContain("Drivers were not asked.");
  });

  it("a visitor, and a page with one card alone, keep the plain rows", async () => {
    lane.signedIn = false;
    await mount();
    expect(find("[data-several-cards]")).toBeNull();
    expect(host!.querySelectorAll("[data-public-panel] [data-public-open]").length).toBeGreaterThan(5);
    await act(async () => root!.unmount());
    host!.remove();
    lane.signedIn = true;
    const { answer, ...rest } = page();
    await mount(PublicDebateSchema.parse({ ...rest, answer: { ...answer, residual_objections: [] } }));
    expect(find("[data-several-cards]")).toBeNull();
    expect(find("[data-public-panel] [data-public-open='w']")).not.toBeNull();
  });

  it("the ticks stay while a card is read, and are numbered as the page lists them", async () => {
    await mount();
    await tick("w", "o:1");
    expect([...host!.querySelectorAll(".pk-num")].map((one) => one.textContent)).toEqual(["1", "2"]);
    expect(find("[data-several-card='w'] .pk-num")!.textContent).toBe("2");
    await click(find("[data-several-card='o:2'] [data-public-open]"));
    expect(find("[data-several-cards]")).toBeNull();
    await click(find(".mp-pCrumb"));
    expect(ticked()).toEqual(["o:1", "w"]);
  });

  it("\"Clear all\" unticks them and leaves focus on the list", async () => {
    await mount();
    await tick("w", "o:1");
    await click(find("[data-several-clear]"));
    expect(ticked()).toEqual([]);
    expect(document.activeElement).toBe(find("[data-several-cards] .pk-list"));
  });

  it("one card alone is dug from its own box, which opens on its brief; the box starts closed at the next visit", async () => {
    await mount();
    await tick("o:1");
    expect(startButton()).toBeNull();
    expect(find("[data-several-one]")!.textContent).toBe(V4["v4.public.dig.open"]);
    expect(lane.digBrief).not.toHaveBeenCalled();
    await click(find("[data-several-one]"));
    expect(find("[data-public-panel] h2")!.textContent).toContain("Drivers were not asked.");
    expect(find("[data-public-dig]")!.getAttribute("data-public-dig-place")).toBe("|o:1");
    expect(lane.digBrief).toHaveBeenCalledTimes(1);
    expect(find("[data-public-dig]")!.contains(document.activeElement)).toBe(true);
    await click(find("[data-dig-brief-start]"));
    await undoRunsOut();
    expect(placesSent()).toEqual([{ public_ref: PUBLIC_REF, places: ["o:1"], mode: "quick" }]);
    await click(find(".mp-pCrumb"));
    expect(ticked()).toEqual([]);
    await click(find("[data-several-card='o:1'] [data-public-open]"));
    expect(find("[data-public-dig]")).toBeNull();
  });
});

describe("one press", () => {
  it("three cards are three digs of one card each, sent one after another once the Undo time is over", async () => {
    await mount();
    await tick("o:0", "o:2", "w");
    expect(startButton()!.textContent).toBe("Start 3 digs");
    expect(find("[data-several-no-link]")!.textContent).toBe("Cards under the main question of a public debate can't be linked yet. Each one adds its own path.");
    await click(startButton());
    expect(lane.ensureConsent).toHaveBeenCalledTimes(1);
    expect(notes()).toHaveLength(1);
    expect(lane.submit).not.toHaveBeenCalled();
    await undoRunsOut();
    expect(placesSent()).toEqual([
      { public_ref: PUBLIC_REF, places: ["o:0"], mode: "quick" }, { public_ref: PUBLIC_REF, places: ["o:2"], mode: "quick" }, { public_ref: PUBLIC_REF, places: ["w"], mode: "quick" }
    ]);
    // Each asks its own card's question.
    expect(lane.submit.mock.calls.map((call) => String(call[0]).includes(OBJECTIONS[0]!))).toEqual([true, false, false]);
    expect(notes()).toHaveLength(1);
    expect(notes()[0]!.textContent).toMatch(/Started \d\d:00\. You can leave this page\./u);
    // The cards are being dug: each says how its dig stands, in the place of its tick box; the rest can be ticked.
    expect(host!.querySelectorAll("[data-several-card] [data-public-dig-card]")).toHaveLength(3);
    expect([...host!.querySelectorAll("[data-several-box]")].map((one) => one.getAttribute("data-several-box"))).toEqual(["o:1", "o:3", "o:4"]);
    expect(ticked()).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(DIG_STARTED_SHOWN_MS * 2); });
    await flush();
    expect(notes()).toHaveLength(0);
    // The button that was pressed went with its ticks: focus stands on the list, never lost.
    expect(document.activeElement).toBe(find("[data-several-cards] .pk-list"));
  });

  it("the note names the first card and how many more; Undo takes them all back and nothing is sent", async () => {
    await mount();
    await tick("o:0", "o:2", "w");
    await click(startButton());
    const note = notes()[0]!;
    expect(note.textContent).toContain(`Digging into “${OBJECTIONS[0]}” and 2 more`);
    expect(note.textContent).toContain("Starts in a few seconds");
    const undo = [...note.querySelectorAll("button")].find((one) => one.textContent === "Undo")!;
    expect(document.activeElement).toBe(undo);
    // The list holds still meanwhile, and says it is starting, with the same Undo.
    expect(box("o:1").disabled).toBe(true);
    expect(startButton()!.getAttribute("aria-disabled")).toBe("true");
    expect(find("[data-several-cards] .m4DigStarting")!.textContent).toBe("Starts in a few seconds Undo");
    await click(undo);
    expect(notes()[0]!.textContent).toBe("Nothing was sent.Nothing was sent.Close");
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
    // As it was before the press, with focus back on the button.
    expect(ticked()).toEqual(["o:0", "o:2", "w"]);
    expect(document.activeElement).toBe(startButton());
  });

  it("the list's own Undo stops them all too, and Esc on the note", async () => {
    await mount();
    await tick("o:0", "w");
    await click(startButton());
    await click(find("[data-several-cards] .m4DigStartingUndo"));
    expect(readDigUndo().every((entry) => entry.phase === "CANCELLED")).toBe(true);
    await click(startButton());
    await act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await flush();
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("a No to the consent starts nothing and leaves the ticks", async () => {
    lane.ensureConsent = vi.fn(async () => false);
    await mount();
    await tick("o:0", "w");
    await click(startButton());
    expect(notes()).toHaveLength(0);
    expect(ticked()).toEqual(["o:0", "w"]);
    expect(startButton()!.getAttribute("aria-disabled")).toBeNull();
  });

  it("a second press while they wait starts no second set", async () => {
    await mount();
    await tick("o:0", "w");
    await click(startButton());
    await click(startButton());
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(2);
  });

  it("two presses whose consent ends together start one set", async () => {
    const answered: ((yes: boolean) => void)[] = [];
    lane.ensureConsent = vi.fn(() => new Promise<boolean>((resolve) => { answered.push(resolve); }));
    await mount();
    await tick("o:0", "w");
    await click(startButton());
    // Another place is read meanwhile; back on the list, the button is a new one.
    await click(find("[data-several-card='o:2'] [data-public-open]"));
    await click(find(".mp-pCrumb"));
    await click(startButton());
    expect(answered.length).toBeGreaterThan(0);
    await act(async () => { for (const answer of answered) answer(true); });
    await flush();
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(2);
  });

  it("a card already going from its own box, when the consent of both presses ends together: it goes once, and the set does not start", async () => {
    let answer: (yes: boolean) => void = () => undefined;
    lane.ensureConsent = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    await mount();
    await tick("o:0");
    await click(find("[data-several-one]"));
    await click(find("[data-dig-brief-start]"));
    await click(find(".mp-pCrumb"));
    await tick("w");
    await click(startButton());
    await act(async () => { answer(true); });
    await flush();
    await undoRunsOut();
    expect(placesSent().map((parent) => (parent as { places: string[] }).places)).toEqual([["o:0"]]);
    // The other card is still ticked, to be pressed again.
    expect(ticked()).toEqual(["w"]);
  });

  it("the note goes with the person when they open another place, and the digs still start", async () => {
    await mount();
    await tick("o:0", "w");
    await click(startButton());
    await click(find("[data-several-card='o:2'] [data-public-open]"));
    expect(notes()).toHaveLength(1);
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(2);
    await click(find(".mp-pCrumb"));
    expect(ticked()).toEqual([]);
  });
});

describe("what could not start", () => {
  const press = async (...cards: readonly string[]): Promise<void> => {
    await tick(...cards);
    await click(startButton());
    await undoRunsOut();
    await arrive();
  };

  it("a card somebody else is digging: the others start, and one line says which did not and why", async () => {
    answers({ "o:1": DIGGING });
    await mount();
    await press("o:0", "o:1", "w");
    expect(lane.submit).toHaveBeenCalledTimes(3);
    const lines = [...notes()[0]!.querySelectorAll("[data-several-outcome] > span")].map((line) => line.textContent);
    expect(lines).toEqual(["2 of 3 digs started. “Drivers were not asked.” did not: someone is already digging into it."]);
    // The card's words are marked as AI text.
    expect(notes()[0]!.querySelector("[data-several-taken] [data-ai-generated]")!.textContent).toBe("Drivers were not asked.");
    // It stays until it is closed.
    await act(async () => { vi.advanceTimersByTime(DIG_STARTED_SHOWN_MS * 4); });
    expect(notes()).toHaveLength(1);
    expect(ticked()).toEqual([]);
    await click([...notes()[0]!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.dig.close"])!);
    expect(notes()).toHaveLength(0);
  });

  it("every card is being dug: there is nothing left to tick, so nobody is asked to", async () => {
    const { answer, ...rest } = page();
    await mount(PublicDebateSchema.parse({ ...rest, answer: { ...answer, residual_objections: OBJECTIONS.slice(0, 1) } }));
    await press("o:0", "w");
    expect(host!.querySelectorAll("[data-several-card] [data-public-dig-card]")).toHaveLength(2);
    expect(find("[data-several-none]")).toBeNull();
  });

  it("a card that was already dug: the page is read again first, so its path is on the page when the line says so", async () => {
    answers({ "o:1": DUG });
    lane.readPublicDebate = vi.fn(async () => withPathOf("o:1"));
    await mount();
    await press("o:0", "o:1", "w");
    expect(notes()[0]!.querySelector("[data-several-taken='DUG']")!.textContent)
      .toBe("2 of 3 digs started. “Drivers were not asked.” did not: it was already dug, and its path is on the page now.");
    expect(find("[data-row='path:added:o:1']")).not.toBeNull();
    expect(find("[data-several-card='o:1']")).toBeNull();
  });

  it("already dug, but the page could not be read again: it does not say that the path is on the page now", async () => {
    answers({ "o:1": DUG });
    lane.readPublicDebate = vi.fn(async () => { throw new Error("offline"); });
    await mount();
    await press("o:0", "o:1");
    expect(notes()[0]!.textContent).not.toContain("its path is on the page now");
    expect(notes()[0]!.querySelector("[data-several-refused]")!.textContent).toBe(`Drivers were not asked.${V4["v4.public.refusal.cardDug"]!}`);
  });

  it("any other reason is said as it is, with the cards it stopped, which stay ticked", async () => {
    const quota = { kind: "REFUSED", message: "Your quota does not cover this dig." };
    answers({ "o:1": quota, w: quota });
    await mount();
    await press("o:0", "o:1", "w");
    const lines = [...notes()[0]!.querySelectorAll("[data-several-outcome] > span")].map((line) => line.textContent);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("1 of 3 digs started.");
    expect(lines[1]).toMatch(/^Drivers were not asked\..+Your quota does not cover this dig\.$/u);
    // Each card on a line of its own; the reason they share is said once.
    expect(notes()[0]!.querySelectorAll("[data-several-refused] b")).toHaveLength(2);
    expect(ticked()).toEqual(["o:1", "w"]);
  });

  it("none started, for another reason: said as none", async () => {
    const quota = { kind: "REFUSED", message: "Your quota does not cover this dig." };
    answers({ "o:0": quota, "o:1": quota });
    await mount();
    await press("o:0", "o:1");
    expect(notes()[0]!.querySelector("[data-several-started]")!.textContent).toBe("0 of 2 digs started.");
  });

  it("the line of waiting ones is taken: that dig says so in the server's own reason, and the one that waits in line counts as going", async () => {
    // The server puts a dig past the person's five in line, one at a time; a further one is refused.
    const inLine = V4["v4.askError.alreadyWaiting"]!;
    answers({ "o:1": { kind: "REFUSED", message: inLine, code: "ALREADY_WAITING" } });
    lane.readRun = vi.fn(async () => ({ state: "WAITING", hold_until: null }));
    await mount();
    await press("o:0", "o:1");
    expect(notes()[0]!.querySelector("[data-several-started]")!.textContent).toBe("1 of 2 digs started.");
    expect(notes()[0]!.querySelector("[data-several-refused]")!.textContent).toBe(`Drivers were not asked.${inLine}`);
    expect(find("[data-several-card='o:0'] [data-public-dig-card]")!.textContent).toContain(V4["v4.state.WAITING.noTime"]!);
    expect(find("[data-several-card='o:0'] [data-public-dig-card]")!.textContent).not.toContain(V4["v4.state.LOOKING"]!);
  });

  it("one that waits in line is taken back: its card can be ticked again at once, under the line that says so, and the other keeps its place", async () => {
    const back = new Set<string>();
    lane.cancelRun = vi.fn(async (runId: string) => { back.add(runId); return { state: "CANCELLED", question_kept: false }; });
    lane.readRun = vi.fn(async (runId: string) => back.has(runId)
      ? { state: "FAILED", terminal_reason: "RUN_SETUP_FAILED:CANCELLED_BY_PERSON", hold_until: null } : { state: "WAITING", terminal_reason: null, hold_until: null });
    await mount();
    await press("o:0", "o:1");
    expect([box("o:0"), box("o:1")]).toEqual([null, null]);
    await click(find("[data-several-card='o:0'] [data-wait-cancel] button"));
    expect(lane.cancelRun).toHaveBeenCalledTimes(1);
    expect(find("[data-several-card='o:0'] [data-public-dig-taken-back]")!.textContent).toBe(V4["v4.undo.cancelled"]);
    expect(box("o:0")).not.toBeNull();
    expect(box("o:1")).toBeNull();
    // Dug again: the new dig holds the card, and the line about the earlier one goes.
    answers({ "o:0": { kind: "STARTED", runId: "99999999-9999-4999-8999-999999999977" }, "o:2": { kind: "STARTED", runId: "99999999-9999-4999-8999-999999999978" } });
    await press("o:0", "o:2");
    expect(box("o:0")).toBeNull();
    expect(find("[data-several-card='o:0'] [data-public-dig-taken-back]")).toBeNull();
    expect(host!.querySelectorAll("[data-several-card='o:0'] [data-public-dig-card]")).toHaveLength(1);
  });

  it("all of them taken: none started is said as none", async () => {
    answers({ "o:0": DIGGING, "o:1": DIGGING });
    await mount();
    await press("o:0", "o:1");
    expect([...notes()[0]!.querySelectorAll("[data-several-taken]")].map((line) => line.textContent!.slice(0, 20))).toEqual(["0 of 2 digs started.", "0 of 2 digs started."]);
  });

  it("only one company's AIs can be reached: a held dig says so with its card, and goes again when the person says so", async () => {
    const held = { kind: "STOPPED", oneCompany: { args: ["x"] } };
    answers({ "o:1": held });
    await mount();
    await press("o:0", "o:1");
    expect(notes()[0]!.querySelector("[data-several-held]")!.textContent).toContain("Drivers were not asked.");
    // One dig: the sentence speaks of this dig, on screen and read out.
    expect(notes()[0]!.textContent!.split(V4["v4.oneCompany.dig.body"]!)).toHaveLength(3);
    expect(notes()[0]!.textContent).not.toContain(SEVERAL_HELD.en);
    // The kit's bold sets the page's ink, which cannot be read on the note's ground: nothing in the note wears it.
    expect(notes()[0]!.querySelector(".b")).toBeNull();
    answers({});
    await click(notes()[0]!.querySelector<HTMLElement>("[data-one-company-start]"));
    await arrive();
    expect(placesSent()).toEqual([{ public_ref: PUBLIC_REF, places: ["o:1"], mode: "quick" }]);
    expect(notes()[0]!.querySelector("[data-several-held]")).toBeNull();
    expect(notes()[0]!.querySelector("[data-several-started]")).not.toBeNull();
  });

  for (const [locale, count] of [["en", 2], ["en", 3], ["en", 5], ["ro", 5]] as const) {
    it(`${String(count)} digs held for one company (${locale}): the notice is said once, names each card once, and one press answers for all`, async () => {
      const v4 = messages("v4", locale);
      const cards = ["o:0", "o:1", "o:2", "o:3", "w"].slice(0, count);
      const held = Object.fromEntries(cards.map((card) => [card, { kind: "STOPPED", oneCompany: { args: ["x"] } }]));
      answers(held);
      await mount(page(), v4, locale);
      await press(...cards);
      const note = notes()[0]!;
      expect(note.querySelectorAll("[data-one-company-notice]")).toHaveLength(1);
      expect(note.querySelectorAll("[data-several-held] [data-ai-generated]")).toHaveLength(count);
      expect(note.textContent!.split(SEVERAL_HELD[locale])).toHaveLength(3); // on screen, and read out
      expect(note.textContent).not.toContain(v4["v4.oneCompany.dig.body"]!);
      // None was refused and none started: the notice alone says it.
      expect(note.querySelector("[data-several-started]")).toBeNull();
      // Closed, it leaves them all ticked; the notice may come again.
      await click([...note.querySelectorAll<HTMLElement>("button")].at(-1)!);
      expect(notes()).toHaveLength(0);
      expect(ticked()).toHaveLength(count);
      await click(startButton());
      await undoRunsOut();
      await arrive();
      answers({});
      await click(notes()[0]!.querySelector<HTMLElement>("[data-one-company-start]"));
      await arrive();
      expect(placesSent().map((parent) => (parent as { places: string[] }).places)).toEqual(cards.map((card) => [card]));
      expect(host!.querySelectorAll("[data-several-card] [data-public-dig-card]")).toHaveLength(count);
    });
  }

  it("digs that wait for their AIs are never counted as started: each is named, with why they wait once", async () => {
    const waits = (n: number, why: string) => ({ ...started(n), waitsForAis: why });
    answers({ "o:0": waits(1, "BUSY"), "o:1": waits(2, "BUSY") });
    await mount();
    await press("o:0", "o:1");
    expect(notes()[0]!.querySelector("[data-several-started]")).toBeNull();
    const lines = [...notes()[0]!.querySelectorAll("[data-several-waits]")];
    expect(lines).toHaveLength(1);
    expect(lines[0]!.textContent!.split(V4["v4.wait.ais.digs.busy"]!)).toHaveLength(2);
    expect(notes()[0]!.textContent).not.toContain(V4["v4.wait.ais.dig.busy"]);
    const cards = lines[0]!.querySelectorAll("[data-ai-generated]");
    expect(cards).toHaveLength(2);
    expect(cards[1]!.textContent).toContain("Drivers were not asked.");
  });

  it("one started and one waits: one of two is said to have started, and the other why it waits", async () => {
    answers({ "o:1": { ...started(2), waitsForAis: "ONE_COMPANY" } });
    await mount();
    await press("o:0", "o:1");
    expect(notes()[0]!.querySelector("[data-several-started]")!.textContent).toBe("1 of 2 digs started.");
    expect(notes()[0]!.querySelector("[data-several-waits]")!.textContent).toContain(V4["v4.wait.ais.dig.oneCompany"]);
  });

  it("a mix of all: how many started, each reason with its cards, then the notice", async () => {
    answers({ "o:1": { kind: "REFUSED", message: "Your quota does not cover this dig." }, "o:2": { kind: "STOPPED", oneCompany: { args: ["x"] } } });
    await mount();
    await press("o:0", "o:1", "o:2");
    expect([...notes()[0]!.querySelector("[data-several-outcome]")!.children].map((line) => Object.keys((line as HTMLElement).dataset)[0]))
      .toEqual(["severalStarted", "severalRefused", "severalHeld"]);
    expect(notes()[0]!.querySelector("[data-several-started]")!.textContent).toBe("1 of 3 digs started.");
  });

  it("a note taller than its room scrolls inside: the keyboard can stand on its words, and Close comes right after them", async () => {
    const tall = vi.spyOn(Element.prototype, "scrollHeight", "get").mockImplementation(function (this: Element) { return this.matches("[data-several-outcome]") ? 700 : 0; });
    answers({ "o:0": DIGGING, "o:1": DIGGING });
    await mount();
    await press("o:0", "o:1");
    const words = notes()[0]!.querySelector<HTMLElement>("[data-several-outcome]")!;
    expect(notes()[0]!.classList.contains("mp-sPress")).toBe(true);
    expect(words.tabIndex).toBe(0);
    const stops = [...notes()[0]!.querySelectorAll<HTMLElement>("button, [tabindex='0']")];
    expect(stops.map((one) => one.textContent).at(-1)).toBe(V4["v4.dig.close"]);
    expect(words.contains(stops.at(-1)!)).toBe(false);
    tall.mockRestore();
    await act(async () => { window.dispatchEvent(new Event("resize")); });
    expect(words.getAttribute("tabindex")).toBeNull();
  });

  it("the debate was hidden meanwhile: it leaves the screen at once, ticks or not, and the note keeps the reason", async () => {
    const hidden = { kind: "REFUSED", message: V4["v4.public.refusal.underReview"], pageChanged: { cause: "PUBLIC_DIG_UNDER_REVIEW" } };
    answers({ "o:0": hidden, "o:1": hidden, "o:3": DIGGING });
    lane.readPublicDebate = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 410, "DEBATE_UNDER_REVIEW: x", "DEBATE_UNDER_REVIEW"); });
    await mount();
    await press("o:0", "o:1", "o:3");
    expect(find("[data-public-panel]")).toBeNull();
    expect(host!.textContent).not.toContain(OBJECTIONS[2]);
    expect(notes()[0]!.querySelectorAll("[data-several-refused]")).toHaveLength(2);
    expect(host!.textContent).not.toContain(OBJECTIONS[3]);
    expect(notes()[0]!.textContent).toContain(V4["v4.public.refusal.underReview"]!);
    // Nothing of a hidden debate stays, the note's card names included, whatever became of the others.
    expect(host!.textContent).not.toContain(OBJECTIONS[0]);
  });

  it("in Romanian, one that started is said in the singular", async () => {
    const RO = messages("v4", "ro");
    answers({ "o:1": DIGGING });
    await mount(page(), RO, "ro");
    expect(find("[data-several-none]")!.textContent).toBe("Încă nu ați bifat nimic. Bifați cel puțin un card ca să începeți.");
    await tick("o:0", "o:1");
    expect(startButton()!.textContent).toBe("Porniți 2 aprofundări");
    await click(startButton());
    await undoRunsOut();
    await arrive();
    expect(notes()[0]!.querySelector("[data-several-taken]")!.textContent).toBe("A pornit 1 din 2 aprofundări. „Drivers were not asked.” nu a pornit: cineva îl aprofundează deja.");
  });
});

describe("five at once", () => {
  it("with four running, two more do not fit: the button waits and the line says how many run; one unticked, and it goes from its own box", async () => {
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "QUEUED", "HOLDING", "WAITING", "FAILED"));
    await mount();
    expect(lane.readAnswerIndex).not.toHaveBeenCalled();
    await tick("o:0", "o:1");
    await arrive();
    expect(find("[data-several-full]")!.textContent).toBe("You can have 5 debates and digs running at once, and 4 are running now. Untick some cards to start.");
    expect(startButton()!.getAttribute("aria-disabled")).toBe("true");
    await click(startButton());
    await undoRunsOut();
    expect(notes()).toHaveLength(0);
    expect(lane.submit).not.toHaveBeenCalled();
    await tick("o:1");
    expect(find("[data-several-full]")).toBeNull();
  });

  it("a wait with the button off is read again every ten seconds, not with the tab hidden, until there is room", async () => {
    let shown: DocumentVisibilityState = "visible";
    const visibility = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => shown);
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "RUNNING", "RUNNING"));
    await mount();
    await tick("o:0", "o:1");
    await arrive();
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(1);
    const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); await arrive(); };
    await pass(10_000);
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(2);
    expect(startButton()!.getAttribute("aria-disabled")).toBe("true");
    shown = "hidden";
    await pass(60_000);
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(2);
    shown = "visible";
    // All four are over.
    lane.readAnswerIndex = vi.fn(async () => openRuns());
    await pass(10_000);
    expect(find("[data-several-full]")).toBeNull();
    expect(startButton()!.getAttribute("aria-disabled")).toBeNull();
    // With room, nothing is asked on a clock any more.
    await pass(60_000);
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
  });

  it("a read that never answers does not hold back the later ones, and keeps nobody waiting", async () => {
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "RUNNING", "RUNNING"));
    await mount();
    await tick("o:0", "o:1");
    await arrive();
    expect(startButton()!.getAttribute("aria-disabled")).toBe("true");
    let late: (index: unknown) => void = () => undefined;
    lane.readAnswerIndex = vi.fn(() => new Promise((resolve) => { late = resolve; }));
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000 + 8_000); });
    await arrive();
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(1);
    // Not known: nothing is claimed, and the server decides.
    expect(find("[data-several-full]")).toBeNull();
    expect(startButton()!.getAttribute("aria-disabled")).toBeNull();
    // The next read, with the same cards ticked, goes and counts; the late answer changes nothing.
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "RUNNING", "QUEUED", "RUNNING"));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await arrive();
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(1);
    expect(find("[data-several-full]")!.textContent).toContain("5 are running now");
    await act(async () => { late(openRuns()); });
    await arrive();
    expect(find("[data-several-full]")!.textContent).toContain("5 are running now");
  });

  it("each further tick reads the count again", async () => {
    await mount();
    await tick("o:0", "o:1");
    await arrive();
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "RUNNING"));
    await tick("o:2");
    await arrive();
    expect(lane.readAnswerIndex).toHaveBeenCalledTimes(1);
    expect(find("[data-several-full]")!.textContent).toContain("3 are running now");
  });

  it("the count is read again when a press has its answers, with the same cards still ticked", async () => {
    const quota = { kind: "REFUSED", message: "Your quota does not cover this dig." };
    answers({ "o:0": quota, "o:1": quota });
    await mount();
    await tick("o:0", "o:1");
    await arrive();
    await click(startButton());
    await arrive();
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "RUNNING", "RUNNING"));
    await undoRunsOut();
    await arrive();
    expect(ticked()).toEqual(["o:0", "o:1"]);
    expect(find("[data-several-full]")!.textContent).toContain("4 are running now");
  });

  it("with three running, two more fit", async () => {
    lane.readAnswerIndex = vi.fn(async () => openRuns("RUNNING", "RUNNING", "QUEUED"));
    await mount();
    await tick("o:0", "o:1");
    await arrive();
    expect(find("[data-several-full]")).toBeNull();
    expect(startButton()!.getAttribute("aria-disabled")).toBeNull();
  });

  it("six cards never go in one press, and a count that could not be read holds nobody back", async () => {
    lane.readAnswerIndex = vi.fn(async () => { throw new Error("offline"); });
    await mount();
    await tick("o:0", "o:1", "o:2");
    await arrive();
    expect(startButton()!.getAttribute("aria-disabled")).toBeNull();
    lane.readAnswerIndex = vi.fn(async () => openRuns());
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await arrive();
    await tick("o:3", "o:4", "w");
    expect(startButton()!.textContent).toBe("Start 6 digs");
    expect(find("[data-several-full]")!.textContent).toContain("0 are running now");
  });
});

describe("what it takes", () => {
  const room = (more: Record<string, unknown>) => ({ room: "FITS", plan_id: "PLUS", ...more });

  it("says the sum of the shares before the press, and in the note", async () => {
    lane.planTier = "premium";
    lane.room = room({ dig_share_percent: 11 });
    await mount();
    await tick("o:0", "o:1", "w");
    expect(find("[data-several-share]")!.textContent).toBe("up to 33% of today");
    await click(startButton());
    expect(notes()[0]!.textContent).toContain("up to 33% of today");
  });

  it("says the usual share as many times over where the server names one", async () => {
    lane.room = room({ dig_share_percent: 33, dig_typical_share: { month_permille: 11, month_high_permille: 22, day_permille: 110, day_high_permille: 220 } });
    await mount();
    await tick("o:0", "w");
    expect(find("[data-several-share]")!.textContent).toBe("Usually about 2.2% of this month (22% of today), rarely more than 4.4%.");
  });

  it("a first estimate speaks of one dig, so several say the sum of the shares", async () => {
    lane.room = room({ dig_share_percent: 11, dig_typical_share: { month_permille: 11, month_high_permille: 22, month_low_permille: 1,
      day_permille: 110, day_high_permille: 220, day_low_permille: 11, basis: "FIRST" } });
    await mount();
    await tick("o:0", "w");
    expect(find("[data-several-share]")!.textContent).toBe("up to 44% of today");
  });

  it("no share known: none is said; Free chooses no depth, a paid plan does, for all of them", async () => {
    await mount();
    await tick("o:0", "w");
    expect(find("[data-several-share]")).toBeNull();
    expect(find("[data-several-bar] .tabs")).toBeNull();
    await act(async () => root!.unmount());
    host!.remove();
    lane.planTier = "premium";
    await mount();
    await tick("o:0", "w");
    await click([...host!.querySelectorAll<HTMLElement>("[data-several-bar] .tab")][1]!);
    await click(startButton());
    await undoRunsOut();
    expect(placesSent().map((parent) => (parent as { mode: string }).mode)).toEqual(["thorough", "thorough"]);
  });
});

describe("a page that changes while cards are ticked", () => {
  it("ticked cards hold a new version back; once unticked it is drawn", async () => {
    answers({ "o:0": { kind: "REFUSED", message: "Your quota does not cover this dig." }, "o:2": DIGGING });
    const changed = { ...page(), question: "Should cities make public transport free everywhere?" };
    await mount();
    await tick("o:0", "o:1");
    // A dig from another card's own box finds the page out of date.
    await click(find("[data-several-card='o:2'] [data-public-open]"));
    await click(find("[data-public-dig-open]"));
    lane.readPublicDebate = vi.fn(async () => changed);
    await click(find("[data-dig-brief-start]"));
    await click(find(".mp-pCrumb"));
    await undoRunsOut();
    await arrive();
    expect(lane.readPublicDebate).toHaveBeenCalled();
    expect(host!.textContent).not.toContain(changed.question);
    expect(ticked()).toEqual(["o:0", "o:1"]);
    await click(find("[data-several-clear]"));
    await arrive();
    expect(host!.textContent).toContain(changed.question);
  });
});

describe("the note's height (the stylesheet; jsdom draws nothing)", () => {
  const map = stylesheet("design/screens/12-map.css");
  it("never passes the window, less the foot it stands on and the run bar's room", () => {
    const [rule] = rulesFor(map, ".toast.mp-sPress");
    expect(rule!.body).toContain("max-height:min(70dvh,calc(100dvh - 48px - var(--run-dock-room,0px)))");
  });
  it("scrolls its words, not itself, so Close stays in view", () => {
    expect(rulesFor(map, ".mp-sPress > .row")[0]!.body).toContain("min-height:0");
    expect(rulesFor(map, ".mp-sPressText")[0]!.body).toMatch(/min-height:0;overflow-y:auto/u);
  });
});
