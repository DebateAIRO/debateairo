// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import { ContractHttpError } from "../../packages/contract/src/client.js";

/*
 * One debate page for everyone (the owner's design of 2 December): the public page's body is the map, for every reader. On a computer the
 * owner's tree with a side panel; on a phone the outline, with the panel under it and a way back up. A path a dig added shows what its dig found
 * under it, each with its own dig; the starred point offers its dig. The owner's own answer card says what would change the answer now, as the
 * public page's does.
 */
const lane = vi.hoisted(() => ({
  session: true as boolean,
  submit: vi.fn(),
  /** The page's own read-and-redraw (PublicDebatePageClient). */
  readPage: vi.fn(),
  readRun: vi.fn(),
  readRunAnswer: vi.fn(),
  // The dig's own check (GET /v1/runs/{id}/dig-check): not found, so a card says what it said before that read.
  readOwnDigCheck: vi.fn(async (): Promise<unknown> => { throw new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND"); }),
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  phone: false
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: () => { throw new Error("the page reads itself again, never through the router"); } }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => {
    if (!lane.session) throw new Error("no session");
  },
  contractClient: {
    digBrief: (...args: unknown[]) => lane.digBrief(...args),
    readRun: (...args: unknown[]) => lane.readRun(...args),
    readRunAnswer: (...args: unknown[]) => lane.readRunAnswer(...args),
    readOwnDigCheck: (...args: unknown[]) => lane.readOwnDigCheck(...args),
    readPublicDebate: async () => { throw new Error("not read here"); },
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "free", room: null, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null, flagsCrisis: () => false,
    ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4AnswerCard } from "../../apps/ui/components/v4/V4AnswerCard.js";
import { PublicFirstAddressContext } from "../../apps/ui/components/v4/V4PublicPage.js";
import { resetDigUndo, DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { ReadPageAgainContext, type PageRedraw, type ReadPageAgain } from "../../apps/ui/lib/v4/pageRedraw.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { PUBLIC_ADDED_PATH_UPDATE_REF, PUBLIC_REF_FOUR_DAY, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const LANE = { catalog: V4, homeCatalog: {}, newDebateCatalog: {}, locale: "en", crisisCountryHint: null };
const homework = (): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF_HOMEWORK));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); };
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.click(); }); await flush(); };
const panel = (): HTMLElement => host!.querySelector<HTMLElement>("[data-public-panel]")!;

const readPageAgain: ReadPageAgain = (...args) => lane.readPage(...args) as Promise<PageRedraw>;
const overview = (page: PublicDebate, withLane = true) => (
  <ReadPageAgainContext.Provider value={readPageAgain}><PublicDebateOverview debate={page} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined}
    {...(withLane ? { lane: LANE } : {})} /></ReadPageAgainContext.Provider>
);
async function mount(page: PublicDebate, withLane = true): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(overview(page, withLane)));
  await flush();
  return host;
}
/** The page read again: the same page drawn with what the server now says. */
async function redraw(page: PublicDebate): Promise<void> {
  await act(async () => root!.render(overview(page)));
  await flush();
}
const mapCard = (place: string): HTMLElement => host!.querySelector<HTMLElement>(`[data-row="${place}"], [data-row^="${place}@"]`)!;
const briefPlaces = (): string[] => lane.digBrief.mock.calls.map((call) => (call[0] as { place: string }).place);
const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };
function type(field: HTMLTextAreaElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  resetDigUndo();
  resetPublicDigs();
  lane.session = true;
  lane.phone = false;
  lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
  lane.readPage = vi.fn<ReadPageAgain>(async () => ({ kind: "DRAWN", openPlaces: [] }));
  lane.readRun = vi.fn(async () => ({ state: "RUNNING", hold_until: null }));
  lane.readRunAnswer = vi.fn(async () => { throw new Error("not settled"); });
  // A phone's width, when a test asks for it: the page's own media queries (up to 767 px, up to 1099 px, up to 1439 px).
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: lane.phone && /max-width/u.test(query), media: query, addEventListener: () => undefined, removeEventListener: () => undefined
  }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  resetDigUndo();
  resetPublicDigs();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("a path a dig added, signed in", () => {
  it("what its dig found hangs under it on the map; each opens with its arguments, its sources and its own dig under that dig", async () => {
    vi.useFakeTimers();
    await mount(homework());
    const subs = [...host!.querySelectorAll<HTMLElement>("[data-row^='sub:'][data-row$='@path:added:w']")];
    expect(subs.map((card) => card.querySelector(".m4MapSproutTitle")!.textContent)).toEqual([
      "Studies of young children are few and small", "Reading for fun at home helps young children more than set tasks"
    ]);
    await click(subs[0]!);
    const sub = panel();
    expect(sub.getAttribute("data-public-panel")).toBe("sub");
    expect(sub.querySelector(".m4Eyebrow")!.textContent).toBe(V4["v4.public.panel.sub"]);
    expect(sub.querySelector("[data-public-dig-from]")!.textContent).toBe("From Gentle Finch's dig");
    expect([...sub.querySelectorAll("[data-public-dig-sources] [data-source-code]")].map((card) => card.getAttribute("data-source-code"))).toEqual(["S1-1", "S1-2"]);
    // Its own dig: its brief names the dig it hangs under; started, it goes there, by the path's place alone.
    await click(sub.querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ reads_words_ref: true, public_ref: PUBLIC_REF_HOMEWORK, dig_ref: PUBLIC_ADDED_PATH_UPDATE_REF,
      place: "path:f4100000-0000-4000-8000-0000000000c1", before_start_id: expect.any(String) });
    await click(sub.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); });
    await flush();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF_HOMEWORK, dig_ref: PUBLIC_ADDED_PATH_UPDATE_REF,
      places: ["path:f4100000-0000-4000-8000-0000000000c1"], mode: "quick" });
    // The card under it says the dig is running.
    expect(panel().querySelector("[data-public-dig-card]")).not.toBeNull();
  });

  it("the starred point offers its dig on its own place; the address keeps the place, so a shared link opens it", async () => {
    vi.useFakeTimers();
    await mount(homework());
    await click(host!.querySelector<HTMLElement>("[data-public-map] .m4MapStarWords")!.closest("button")!);
    expect(panel().getAttribute("data-public-panel")).toBe("open");
    const at = new URLSearchParams(window.location.search).get("at")!;
    expect(at).toMatch(/^open:p:/u);
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ reads_words_ref: true, public_ref: PUBLIC_REF_HOMEWORK, place: at.slice("open:".length), before_start_id: expect.any(String) });
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); });
    await flush();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF_HOMEWORK, places: [at.slice("open:".length)], mode: "quick" });
    // The same address opens the same place.
    await act(async () => root?.unmount());
    host?.remove();
    await mount(homework());
    expect(panel().getAttribute("data-public-panel")).toBe("open");
  });
});

describe("a page with an objection taken out before it was published", () => {
  it("draws the others at their own numbers and nothing in its place, and a dig on the last goes to the last", async () => {
    vi.useFakeTimers();
    const debate = homework();
    await mount({ ...debate, open_now: undefined, dug_cards: undefined, contributions: [], answer: { ...debate.answer, residual_objections: ["The first one stands.", "", "The last one stands too."] } });
    const rows = [...host!.querySelectorAll<HTMLElement>("[data-row^='open:o:']")];
    expect(rows.map((row) => row.getAttribute("data-row")!.split("@")[0])).toEqual(["open:o:0", "open:o:2"]);
    expect(rows[1]!.textContent).toContain("The last one stands too.");
    expect([...host!.querySelectorAll("li:not([aria-hidden])")].filter((item) => item.textContent!.trim() === "")).toEqual([]);
    await click(rows[1]!.matches("button") ? rows[1]! : rows[1]!.querySelector<HTMLElement>("button")!);
    expect(panel().textContent).toContain("The last one stands too.");
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF_HOMEWORK, places: ["o:2"], mode: "quick" });
  });
});

describe("the narrower point a dig left open", () => {
  it("is dug at its own place: its box asks the point's brief and digs the point by the server's place, which lands on its path", async () => {
    vi.useFakeTimers();
    const fourDay = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF_FOUR_DAY));
    await mount(fourDay);
    await click(mapCard("open:s:b1"));
    expect(panel().querySelector("h2")!.textContent).toBe("Whether the shared fifth day still works in teams of fewer than five people.");
    // No sentence that the whole path is dug: the dig is this point's.
    expect(panel().querySelector("[data-still-open-digs-path]")).toBeNull();
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    expect(briefPlaces()).toEqual(["open:b1"]);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF_FOUR_DAY, places: ["open:b1"], mode: "quick" });
  });

  it("a read that names no place for it: dug through its path, as the sentence above the box says", async () => {
    vi.useFakeTimers();
    const seeded = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF_FOUR_DAY));
    const fourDay = { ...seeded, open_now: seeded.open_now!.map((item) => (item.kind === "STILL_OPEN" ? (({ place: _place, ...rest }) => rest)(item) : item)) };
    await mount(fourDay);
    await click(mapCard("open:s:b1"));
    expect(panel().querySelector("[data-still-open-digs-path]")).not.toBeNull();
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    expect(briefPlaces()).toEqual(["path:b1"]);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF_FOUR_DAY, places: ["path:b1"], mode: "quick" });
  });

  it("each item of what would change it now opens its place on the map", async () => {
    const fourDay = PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF_FOUR_DAY));
    await mount(fourDay);
    await click(host!.querySelector<HTMLButtonElement>("[data-public-answer] [data-open-now='STILL_OPEN'] button")!);
    expect(new URLSearchParams(window.location.search).get("at")).toBe("open:s:b1");
    await click(host!.querySelector<HTMLButtonElement>("[data-public-answer] [data-open-now='CARD'] button")!);
    expect(new URLSearchParams(window.location.search).get("at")).toBe("open:w");
    expect(panel().getAttribute("data-public-panel")).toBe("open");
  });
});

describe("a visitor, signed out", () => {
  it("every place on the map says \"To dig into this\" where its dig button would be, with the way back to that place", async () => {
    lane.session = false;
    await mount(homework());
    const sub = host!.querySelector<HTMLElement>("[data-row^='sub:']")!;
    await click(sub);
    const choice = panel().querySelector("[data-public-sign-in]")!;
    expect(choice.textContent).toMatch(/^To dig into this:/u);
    const next = new URLSearchParams(choice.querySelector("a")!.getAttribute("href")!.split("?")[1]).get("next")!;
    expect(next).toBe(`/public/debate/${PUBLIC_REF_HOMEWORK}?dig=f4100000-0000-4000-8000-0000000000c1&under=${PUBLIC_ADDED_PATH_UPDATE_REF}`);
    expect(panel().querySelector("[data-public-dig-open]")).toBeNull();
  });
});

// Flicker check (1 Jan 2027): the server cannot read the window's width, and drew the desktop's tree for everyone; a phone and a laptop saw
// it first, and then their own drawing took its place. The page now draws all three until the width is read, and the stylesheet shows one.
describe("before the page has read the width", () => {
  it("the server's drawing holds the outline, the folded tree and the whole tree; once the page runs, only the one that fits", async () => {
    const drawn = document.createElement("div");
    drawn.innerHTML = renderToStaticMarkup(overview(homework(), false));
    const first = drawn.querySelector<HTMLElement>("[data-public-map]")!;
    expect(first.hasAttribute("data-drawing")).toBe(false);
    expect(first.querySelector(".pd-mapRoot.pd-mapFirst")).not.toBeNull();
    expect(first.querySelector("[class*=m4DebLayout-]")).toBeNull();
    expect([...first.querySelector(".mp-map")!.children].map((drawing) => (drawing.matches(".m4Out") ? "outline" : drawing.matches(".m4Map.m4MapFold") ? "fold" : drawing.matches(".m4Map") ? "wide" : "?")))
      .toEqual(["outline", "fold", "wide"]);
    // The panel's way back to the map is a phone's: drawn, and shown by the stylesheet on a phone only.
    expect(drawn.querySelector("[data-public-to-map]")).not.toBeNull();

    await mount(homework());
    const map = host!.querySelector<HTMLElement>("[data-public-map]")!;
    expect(map.getAttribute("data-drawing")).toBe("desktop");
    expect(map.querySelector(".pd-mapFirst")).toBeNull();
    expect(map.querySelector(".pd-mapRoot.m4DebLayout-desktop")).not.toBeNull();
    expect(map.querySelectorAll(".mp-map > .m4Out")).toHaveLength(0);
    expect(map.querySelectorAll(".mp-map > .m4Map")).toHaveLength(1);
    expect(map.querySelector(".mp-map > .m4MapFold")).toBeNull();
    expect(host!.querySelector("[data-public-to-map]")).toBeNull();
  });

  it("the stylesheet shows one drawing at each width, by the widths the page itself reads", () => {
    const sheet = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/18-public-help.css"), "utf8");
    const page = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4/V4PublicPage.tsx"), "utf8");
    for (const width of ["767px", "1099px", "1439px"]) expect(page).toContain(`(max-width: ${width})`);
    expect(sheet).toContain("@media not all and (max-width:1099px){.pd-mapFirst .mp-map > .m4Out{display:none}}");
    expect(sheet).toContain("@media (max-width:1099px){.pd-mapFirst .mp-map > .m4Map{display:none}}");
    expect(sheet).toContain("@media (max-width:1439px){.pd-mapFirst .mp-map > .m4Map:not(.m4MapFold){display:none}}");
    expect(sheet).toContain("@media not all and (max-width:1439px){.pd-mapFirst .mp-map > .m4MapFold{display:none}}");
    expect(sheet).toContain("@media not all and (max-width:767px){.pd-mapFirst p:has(> [data-public-to-map]){display:none}}");
  });

  it("the server's drawing is open at the place the address names, when the page hands it that address", () => {
    const at = (address: string | null): string | null => {
      const drawn = document.createElement("div");
      drawn.innerHTML = renderToStaticMarkup(<PublicFirstAddressContext.Provider value={address}>{overview(homework(), false)}</PublicFirstAddressContext.Provider>);
      return drawn.querySelector("[data-public-panel]")!.getAttribute("data-public-panel");
    };
    expect(at(null)).toBe(at(""));
    expect(at("?at=path%3Ap-age")).not.toBe(at(null));
    expect(at("?at=path%3Ap-age")).toBe("path");
    // A place the debate does not have: the page's first place, as before.
    expect(at("?at=path%3Anot-there")).toBe(at(null));
  });
});

describe("on a phone", () => {
  it("the map is the outline, with what a dig found under its path; the panel stands under it, with a way back up", async () => {
    lane.phone = true;
    await mount(homework());
    const map = host!.querySelector<HTMLElement>("[data-public-map]")!;
    expect(map.getAttribute("data-drawing")).toBe("phone");
    expect(map.querySelector(".m4Out")).not.toBeNull();
    expect(map.querySelector(".m4Map")).toBeNull();
    expect(map.querySelectorAll(".m4OutSub")).toHaveLength(2);
    await click(map.querySelector<HTMLElement>("[data-row='path:added:w']")!);
    // A tap takes the reader to the panel: focus on its heading.
    expect(document.activeElement).toBe(panel().querySelector("h2"));
    const back = panel().querySelector<HTMLButtonElement>("[data-public-to-map]")!;
    expect(back.textContent).toBe(V4["v4.public.panel.toMap"]);
    await click(back);
    expect(map.contains(document.activeElement)).toBe(true);
  });
});

describe("the answer block, shared by both pages", () => {
  it("the owner's answer card says what would change the answer, \"now\" only when the read says it now, as the public page's does", async () => {
    const { map } = publicMapOf(homework());
    const markup = renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={() => undefined} catalog={V4} locale="en" />
    );
    const card = document.createElement("div");
    card.innerHTML = markup;
    // The first answer's own line, unchanged since: said without "now".
    const line = card.querySelector("[data-answer-would-change]")!;
    expect(line.getAttribute("data-answer-would-change")).toBe("first");
    expect(line.textContent).toBe(`${V4["v4.answerCard.wouldChangeFirst"]} Careful studies that find young children learn clearly more with homework.`);
    expect(line.querySelector("[data-ai-generated]")!.textContent).toBe("Careful studies that find young children learn clearly more with homework.");
    // When the read says what would change it now (its open_now), the card says "now", with each item.
    const now = document.createElement("div");
    now.innerHTML = renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={() => undefined} catalog={V4} locale="en"
        openNow={[{ kind: "STILL_OPEN", text: "Whether very young pupils differ.", would_settle: "A study of them.", under: "added:w" },
          { kind: "CARD", place: "o:0", text: "Small towns were barely studied." }]} />
    );
    const current = now.querySelector("[data-answer-would-change]")!;
    expect(current.getAttribute("data-answer-would-change")).toBe("now");
    expect(current.querySelector("p")!.textContent).toBe(V4["v4.answerCard.wouldChange"]);
    // A narrower point names the path it hangs under.
    expect([...current.querySelectorAll("li")].map((item) => item.textContent)).toEqual([
      "Whether very young pupils differ. under “Careful studies of young children found no clear gain from…”", "Small towns were barely studied."]);
    // The homework page's read says what is open now, and nothing is left (its one card was dug): the card says so, and never shows the
    // dug card as the first answer's "What would change it".
    await mount(homework());
    const none = host!.querySelector("[data-public-answer] [data-answer-would-change]")!;
    expect(none.getAttribute("data-answer-would-change")).toBe("now");
    expect(none.querySelector("[data-open-now-none]")!.textContent).toBe(V4["v4.answerCard.openNowNone"]);
    expect(none.textContent).not.toContain("Careful studies that find young children learn clearly more with homework.");
    // Read without open_now, the first answer's line is said in the debate's language.
    await act(async () => root?.unmount());
    host?.remove();
    const { open_now: _now, ...withoutNow } = homework();
    await mount(withoutNow as PublicDebate);
    const shown = host!.querySelector("[data-public-answer] [data-answer-would-change] [data-ai-generated]")!;
    expect(shown.getAttribute("lang")).toBe("en");
  });
});

describe("each place on the map has its own dig box", () => {
  it("a box opened and edited on one card is not carried to the next: that card's box is closed, and its brief is asked only when pressed there", async () => {
    await mount(homework());
    await click(mapCard("open:o:0"));
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    expect(briefPlaces()).toEqual(["o:0"]);
    const edit = panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!;
    await act(async () => { type(edit, "A question written for the objection."); });
    // Another place: its own box, closed, with nothing of the first one's in it, and no brief asked for it.
    await click(host!.querySelector<HTMLElement>("[data-public-map] .m4MapStarWords")!.closest("button")!);
    expect(panel().getAttribute("data-public-panel")).toBe("open");
    expect(panel().querySelector("[data-public-dig]")).toBeNull();
    expect(panel().querySelector("[data-public-dig-open]")).not.toBeNull();
    expect(panel().textContent).not.toContain("A question written for the objection.");
    expect(briefPlaces()).toEqual(["o:0"]);
    // Pressed there, it asks for its own place's brief, with its own words.
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    expect(briefPlaces()).toEqual(["o:0", "p:n-stress"]);
    expect(panel().querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("Homework adds stress at home for young children.");
    // Back on the first card: its box is closed again, and nothing is asked.
    await click(mapCard("open:o:0"));
    expect(panel().querySelector("[data-public-dig]")).toBeNull();
    expect(briefPlaces()).toEqual(["o:0", "p:n-stress"]);
  });

  it("while one place's box is open, opening other places asks for no brief", async () => {
    await mount(homework());
    await click(mapCard("open:o:0"));
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    for (const place of ["path:p-age", "path:added:w", "root", "open:o:0"]) {
      await click(place === "root" ? host!.querySelector<HTMLElement>("[data-row='root']")! : mapCard(place));
    }
    for (const sub of [...host!.querySelectorAll<HTMLElement>("[data-row^='sub:']")]) await click(sub);
    expect(briefPlaces()).toEqual(["o:0"]);
  });

  it("a dig started on one place settles in the site's note when the reader has moved on: its refusal is never said in another place's box", async () => {
    vi.useFakeTimers();
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: "Plain words of a refusal." }));
    await mount(homework());
    await click(mapCard("open:o:0"));
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    // Moved on before the Undo window ends, and opened that place's box.
    await click(mapCard("path:p-age"));
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await undoRunsOut();
    // The dig went to the place it was started on.
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF_HOMEWORK, places: ["o:0"], mode: "quick" });
    // Its refusal is in the site's note of waiting digs, not in this place's box, which is as it was.
    expect(panel().querySelector("[role=alert]")).toBeNull();
    expect(panel().querySelector("[data-public-dig]")).not.toBeNull();
    expect(host!.querySelector(".pd-notes")!.textContent).toContain("Plain words of a refusal.");
  });
});

describe("a dig on a still-argued point", () => {
  it("is read against its path's line, and \"See it on the page\" opens that path", async () => {
    vi.useFakeTimers();
    const page = homework();
    const pathLine = publicMapOf(page).map.paths.find((one) => one.id === "p-age")!.line;
    await mount(page);
    await click(host!.querySelector<HTMLElement>("[data-public-map] .m4MapStarWords")!.closest("button")!);
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
    lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF_HOMEWORK, state: "ON_THE_PAGE",
      rewrite: { line: `${pathLine} Stress at home counts too.`, summary: "s", fate: "PARTLY_HELD", what_changed: ["x"] } } }));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    const card = panel().querySelector<HTMLElement>("[data-public-dig-card]")!;
    expect(card.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
    // Before: the path's line, not the point's text; the new words are the path's.
    const change = card.querySelector("[data-public-dig-change]")!;
    expect(change.textContent).toContain(pathLine);
    expect(change.textContent).not.toContain("Homework adds stress at home for young children.");
    expect([...card.querySelectorAll("ins")].map((mark) => mark.textContent)).toEqual(["Stress at home counts too."]);
    await click([...card.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!);
    expect(lane.readPage).toHaveBeenCalled();
    expect(panel().getAttribute("data-public-panel")).toBe("path");
    expect(new URLSearchParams(window.location.search).get("at")).toBe("path:p-age");
  });
});

describe("the address", () => {
  it("brings the map into view once, never again when the page reads the debate again", async () => {
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF_HOMEWORK}?view=map`);
    const scrolled = vi.fn();
    const before = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { if (this.hasAttribute("data-public-map")) scrolled(); };
    try {
      await mount(homework());
      expect(scrolled).toHaveBeenCalledTimes(1);
      await redraw(homework());
      await redraw(homework());
      expect(scrolled).toHaveBeenCalledTimes(1);
    } finally {
      HTMLElement.prototype.scrollIntoView = before;
    }
  });

  it("the way back from signing in opens its box once and leaves the address; a later visit to that place opens nothing by itself", async () => {
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF_HOMEWORK}?dig=o%3A0`);
    await mount(homework());
    expect(panel().getAttribute("data-public-panel")).toBe("open");
    expect(panel().querySelector("[data-public-dig]")).not.toBeNull();
    const query = new URLSearchParams(window.location.search);
    expect(query.get("dig")).toBeNull();
    expect(query.get("at")).toBe("open:o:0");
    expect(briefPlaces()).toEqual(["o:0"]);
    await click(mapCard("path:p-age"));
    await click(mapCard("open:o:0"));
    expect(panel().querySelector("[data-public-dig]")).toBeNull();
    expect(briefPlaces()).toEqual(["o:0"]);
  });

  it("a press that leads to a path the page read again does not have gives up after that read", async () => {
    vi.useFakeTimers();
    const page = homework();
    // What the server works out from the contributions goes with them (the dug card and what is open now).
    const { contributions: _gone, dug_cards: _dug, open_now: _now, ...without } = page;
    await mount(without);
    await click(mapCard("open:w"));
    await click(panel().querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await click(panel().querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
    lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF_HOMEWORK, state: "ON_THE_PAGE",
      rewrite: { line: "A new path.", summary: "s", fate: "HELD_UP", what_changed: ["x"] } } }));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    const card = panel().querySelector<HTMLElement>("[data-public-dig-card]")!;
    await click([...card.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!);
    // The read comes back without the path: the lead gives up; a later read that has it moves nothing.
    await redraw({ ...without });
    await click(mapCard("path:p-age"));
    await redraw(page);
    expect(panel().getAttribute("data-public-panel")).toBe("path");
    expect(new URLSearchParams(window.location.search).get("at")).toBe("path:p-age");
  });
});

describe("a still-argued point under the question itself", () => {
  it("says in one sentence that it cannot be dug on its own, and offers no box", async () => {
    const page = homework();
    // A point no path cites hangs under the question.
    const story = { ...page.story_short!, paths: page.story_short!.paths.map((path) => ({ ...path, node_refs: path.node_refs.filter((ref) => ref !== "n-stress") })) };
    await mount({ ...page, story_short: story });
    await click(mapCard("open:p:n-stress"));
    expect(panel().querySelector("[data-public-point-no-dig]")!.textContent).toBe(V4["v4.public.panel.pointNeedsPath"]);
    expect(panel().querySelector("[data-public-dig-open], [data-public-dig], [data-public-sign-in]")).toBeNull();
  });
});

describe("the debate's own texts carry its language", () => {
  it("on the map's cards, the panel's heading, the answer's update, what would change it and the whole answer", async () => {
    const page = homework();
    await mount({ ...page, answer: { ...page.answer, summary_segments: [{ text: "The whole answer, first part." }, { text: "Second part." }] },
      main_answer_update: undefined, open_now: undefined, language: "en" } as PublicDebate);
    const marks = (element: Element | null, what: string): void => {
      expect(element, what).not.toBeNull();
      expect(element!.getAttribute("lang"), what).toBe("en");
    };
    marks(host!.querySelector(".m4MapRootTitle"), "the question's card");
    marks(host!.querySelector(".m4MapPathTitle [data-ai-generated]"), "a path card's title");
    marks(host!.querySelector(".m4MapPath .m4PathCardLine"), "a path card's line");
    marks(host!.querySelector(".m4MapOpenTitle"), "an open point's card");
    marks(host!.querySelector(".m4MapSub .m4MapSproutTitle"), "a dig-found path's card");
    marks(host!.querySelector(".m4AnswerMoreBody"), "the whole answer");
    marks(host!.querySelector("[data-answer-would-change] [data-ai-generated]"), "what would change it");
    marks(panel().querySelector("h2"), "the question in the panel");
    await click(mapCard("path:p-age"));
    marks(panel().querySelector("h2"), "a path in the panel");
  });
});

describe("what the old page held, kept", () => {
  it("the publication review keeps the totals line; the first answer keeps its paths among the earlier versions", async () => {
    const page = { ...homework(), calls: { paths: [], totals: { ais: 3, calls: 61, searches: 0, pages: 0, digs: 1 } } } as PublicDebate;
    await mount(page, false);
    expect(host!.querySelector("[data-v4-totals]")!.textContent).toContain("61 AI calls");
    const first = host!.querySelector(".m4AnswerEarlier [data-public-first-paths]")!;
    expect(first.textContent).toContain(homework().story_short!.paths[0]!.line);
    expect(first.getAttribute("lang")).toBe("en");
    await act(async () => root?.unmount());
    host?.remove();
    // The reader's page has the line in its head, not twice.
    await mount(page);
    expect(host!.querySelector("[data-v4-totals]")).toBeNull();
  });
});

describe("the short answer in large type", () => {
  it("stands in the headline type when it is a few sentences, and never when it is longer", async () => {
    const page = homework();
    await mount(page);
    expect(host!.querySelector("[data-answer-update] h2.mp-ansH")!.textContent).toContain("A little homework helps older pupils.");
    await act(async () => root?.unmount());
    host?.remove();
    const long = "One sentence of a long answer. ".repeat(12).trim();
    await mount({ ...page, main_answer_update: { updated_at: "2026-11-04T16:00:00.000Z", segments: [{ text: long }] } });
    expect(host!.querySelector("[data-answer-update] .mp-ansH")).toBeNull();
    expect(host!.querySelector("[data-answer-update] p.lead")!.textContent).toBe(long);
  });
});
