// @vitest-environment jsdom

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";
import { ContractHttpError } from "../../packages/contract/src/client.js";

/*
 * Decisions 13, 16 and 22 on the public page: a path's newest text and who added to it, the main answer's update with the first still reachable, the author whose
 * name went, the Reports section, and the two presses, signed in and signed out. Owner screen review (3 Nov): the credit line is a sentence (r2-17); signed
 * out offers "Create a free account · Sign in", each back to the same place (r2-21, public-f13); the places are held while the session is read (public-f13);
 * the dig's rules are two lines with the rest under "How this works" (r2-16); a dig that runs privately is a calm note with "Open it" (public-f10); extra
 * views are numbered and can be removed (public-f12); a dig on a dig's path is tagged with whose dig it came from, at the same indent (public-f23).
 * One page for everyone (2 Dec): the body is the map, so each test opens the place it reads in the side panel; "Write a report" (public-f9) says it is starting, then a
 * card under the report button at the top of the page says the report is being written and the person can leave, the checks slow down and pause in a hidden tab, and after ten
 * minutes the card says it is taking longer, with "Check again"; the ready line is read out once; a report that could not be written says so.
 * The map's dig flow: nothing is sent before the site's Undo window ends, Quick look with Thorough on paid plans, the share when the room read says
 * one; after it the person stays, with a card under the path that reads the dig's own run; the path's own suggestions as chips when the public read
 * carries them; "This will be public." under the person's own words.
 */
const lane = vi.hoisted(() => ({
  session: true as boolean | "pending",
  push: vi.fn(),
  /** The page's own read-and-redraw (PublicDebatePageClient). */
  readPage: vi.fn(),
  submit: vi.fn(),
  writePublicReport: vi.fn(),
  readPublicDebate: vi.fn(),
  // Migration 0206: the person's own read of a public page, with their reports its check kept off it (none by default).
  readOwnPublicDebate: vi.fn(async (): Promise<unknown> => ({ run_id: null })),
  readRun: vi.fn(),
  readRunAnswer: vi.fn(),
  // The dig's own check (GET /v1/runs/{id}/dig-check): not found by default, so the card says what it said before that read.
  readOwnDigCheck: vi.fn(),
  // The dig brief's read: none by default (the card's own words are the question).
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  planTier: "free" as "free" | "premium",
  room: null as Record<string, unknown> | null,
  // dig-f9 (the wave-2 review): the click's own checks, lent by useV4Ask.
  ensureConsent: vi.fn(async () => true),
  crisis: vi.fn((_words: readonly string[]) => false),
  // The reading level the page hands the one ask hook: the level a dig is asked and priced at.
  askLevels: [] as string[],
  // The visitor's own account level (which a public page must not use).
  accountLevel: "plain",
  // What the page does with a refusal that names the typed texts details were found in (handed to the one ask hook).
  onTypedTexts: null as null | ((typedTexts: readonly Readonly<{ ref: string; rewrite?: string }>[]) => void)
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: lane.push, refresh: () => { throw new Error("the page reads itself again, never through the router"); } }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => {
    if (lane.session === "pending") await new Promise(() => undefined);
    if (!lane.session) throw new Error("no session");
  },
  contractClient: {
    writePublicReport: (...args: unknown[]) => lane.writePublicReport(...args),
    readPublicDebate: (...args: unknown[]) => lane.readPublicDebate(...args),
    readOwnPublicDebate: (...args: unknown[]) => lane.readOwnPublicDebate(...args),
    readRun: (...args: unknown[]) => lane.readRun(...args),
    readRunAnswer: (...args: unknown[]) => lane.readRunAnswer(...args),
    readOwnDigCheck: (...args: unknown[]) => lane.readOwnDigCheck(...args),
    digBrief: (...args: unknown[]) => lane.digBrief(...args),
    readReadingLevel: async () => ({ reading_level: lane.accountLevel }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: (input: { readingLevel: string; onTypedTexts?: typeof lane.onTypedTexts }) => (lane.askLevels.push(input.readingLevel),
    lane.onTypedTexts = input.onTypedTexts ?? null, { planTier: lane.planTier, room: lane.room, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null, flagsCrisis: () => false,
    ensureConsent: () => lane.ensureConsent(), offerCrisisHelp: (words: readonly string[]) => lane.crisis(words) })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4PublicLaneProvider, V4PublicReportBar } from "../../apps/ui/components/v4/V4PublicLane.js";
import { DIG_UNDO_MS, readDigUndo, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { ReadPageAgainContext, type PageRedraw, type ReadPageAgain } from "../../apps/ui/lib/v4/pageRedraw.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { contributionOf, PUBLIC_POINT_PATH_REF, seedOpenPointPage, seedPublicDebates, PUBLIC_DIG_SUGGESTIONS, PUBLIC_REF, PUBLIC_REF_AUTHOR_GONE, PUBLIC_UPDATE_REF } from "../../tools/v4-mock-api/public-seed.js";
import { digCheckNothingNewReadOf } from "../../tools/v4-mock-api/dig-check-seed.js";
import { WAIT_AFTER_FAILURE_MS } from "../../apps/ui/lib/v4/useWaitPolling.js";
import { WAITING_LOOK_MS, watchForNewVersion } from "../../apps/ui/lib/v3/newVersionLoad.js";
import { announceNewerVersion } from "../../apps/ui/lib/v3/releaseWatch.js";
import { NEW_CODE, websiteServing } from "../support/new-version.js";
import { holdSessionCookies } from "../support/sessionCookie.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
// The mock's first public debate names the level it was asked at (the start-step branch's Task 75d seed); these tests read
// it as one published before the level was copied, so it names none (Plain words), and `atLevel` below hands a level on.
const debate = (at = 0): PublicDebate => {
  const { reading_level: _level, ...rest } = PublicDebateSchema.parse(seedPublicDebates()[at]);
  return rest;
};

let root: Root | null = null;
let host: HTMLDivElement | null = null;
// The press runs its click checks (crisis help, consent) before the Undo window starts: a few more turns than a plain click.
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); };

const LANE = { catalog: V4, homeCatalog: {}, newDebateCatalog: {}, locale: "en", crisisCountryHint: null };
/** The page as PublicDebatePageClient draws it: one lane around the head's report button and the body (whose own provider then adds nothing). */
/** Migration 0206: the person's own reports the page's check kept off it, as the page's one own read hands them to the report bar. */
let keptOffReports: readonly Readonly<{ report_version: number; refusal?: { grounds: ("PERSONAL_DATA" | "CONTENT" | "OFF_TOPIC")[]; certainty: "REFUSED" | "REFUSED_OR_DOUBTED" | "DOUBTED" } }>[] = [];
/** Migration 0242: the person's own reports on the page still late, from the same own read. */
let lateReports: readonly Readonly<{ report_version: number; late: "RETRYING" | "WITH_THE_TEAM" }>[] = [];
const readPageAgain: ReadPageAgain = (...args) => lane.readPage(...args) as Promise<PageRedraw>;
const overview = (page: PublicDebate, withLane: boolean) => (withLane ? (
  <V4PublicLaneProvider debate={page} lane={LANE}><ReadPageAgainContext.Provider value={readPageAgain}>
    <V4PublicReportBar debate={page} catalog={V4} locale="en" keptOffReports={keptOffReports} lateReports={lateReports} />
    <PublicDebateOverview debate={page} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined}
      lane={LANE} />
  </ReadPageAgainContext.Provider></V4PublicLaneProvider>
) : (
  <PublicDebateOverview debate={page} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} />
));
/** The first seeded page as it was before any report was written: the report button offers "Write a report". */
const noReport = (at = 0): PublicDebate => {
  const { reports: _reports, ...rest } = debate(at);
  return rest;
};
async function mount(page: PublicDebate, withLane = true): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(overview(page, withLane)));
  await flush();
  return host;
}
/** The page read again: the same page drawn with what the server now says. */
async function refreshedTo(page: PublicDebate): Promise<void> {
  await act(async () => root!.render(overview(page, true)));
  await flush();
}
const text = (): string => host!.textContent ?? "";
const buttons = (name: string): HTMLButtonElement[] => [...host!.querySelectorAll("button")].filter((candidate) => candidate.textContent?.trim() === name);
/** The box opens on its brief (as the owner's map's dig block does): its Start starts the dig. */
/** The person's own view in a dig box (the brief above it holds the question in a field of its own). */
const VIEW = "[data-public-dig] textarea[aria-describedby$='-public']";
const startButtons = (): HTMLButtonElement[] => [...host!.querySelectorAll<HTMLButtonElement>("button[data-dig-brief-start]")];
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.click(); }); await flush(); };
function type(field: HTMLTextAreaElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
const write = async (field: HTMLTextAreaElement, value: string): Promise<void> => { await act(async () => { type(field, value); }); };
/**
 * The page's body is the map (the owner's design of 2 December): each place opens in the side panel. `place` is the map's own name for it,
 * as its card's row says it: "path:<id>", "open:<id>" or "sub:<id>".
 */
const mapCard = (place: string): HTMLElement | null => host!.querySelector<HTMLElement>(`[data-row="${place}"], [data-row^="${place}@"]`);
const panel = (): HTMLElement => host!.querySelector<HTMLElement>("[data-public-panel]")!;
async function openPlace(place: string): Promise<HTMLElement> {
  const card = mapCard(place);
  if (card === null) throw new Error(`no card for ${place} on the map`);
  await click(card);
  return panel();
}
/** The first path's panel, where the tests of a path's dig box read. */
const openRows = async (): Promise<HTMLElement> => openPlace("path:p-fares");
/** The map's path cards, in their order. */
const pathCards = (): string[] => [...host!.querySelectorAll<HTMLElement>("[data-row^='path:']")].map((card) => card.getAttribute("data-row")!.slice("path:".length));
/** The first dig-found path under a path, by its card on the map. */
const firstSub = (): string => host!.querySelector<HTMLElement>("[data-row^='sub:']")!.getAttribute("data-row")!.split("@")[0]!;
/** The site's Undo window runs out (fake timers): the dig is sent, and its answer is read. */
const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };
const notes = (): Element | null => host!.querySelector(".pd-notes .m4UndoHost");

beforeEach(() => {
  resetDigUndo();
  resetPublicDigs();
  lane.ensureConsent = vi.fn(async () => true);
  lane.crisis = vi.fn((_words: readonly string[]) => false);
  lane.session = true;
  lane.planTier = "free";
  lane.room = null;
  lane.readRun = vi.fn(async () => ({ state: "RUNNING", hold_until: null }));
  lane.readRunAnswer = vi.fn(async () => { throw new Error("not settled"); });
  lane.readOwnDigCheck = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "RUN_NOT_FOUND", "RUN_NOT_FOUND"); });
  lane.push = vi.fn();
  lane.readPage = vi.fn<ReadPageAgain>(async () => ({ kind: "DRAWN", openPlaces: [] }));
  lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
  lane.writePublicReport = vi.fn(async () => ({ state: "WRITING", report_version: 2 }));
  lane.readPublicDebate = vi.fn(async () => debate());
  lane.readOwnPublicDebate = vi.fn(async (): Promise<unknown> => ({ run_id: null }));
  keptOffReports = [];
  lateReports = [];
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
  lane.askLevels = [];
  lane.accountLevel = "plain";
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

describe("what the public page shows", () => {
  it("the body is the map: the question, its paths and their open points, with the side panel on the question", async () => {
    await mount(debate());
    const map = host!.querySelector<HTMLElement>("[data-public-map]")!;
    expect(map.querySelector(".m4MapRoot")).not.toBeNull();
    expect(pathCards()).toEqual(["p-fares", "p-service", "p-targeted"]);
    // The cards under the question itself (an objection, what would change the answer) and the still-argued points under a path are on it.
    expect(mapCard("open:o:0")).not.toBeNull();
    expect(mapCard("open:w")).not.toBeNull();
    // No folded rows, no separate map, no block of sides under the answer.
    expect(host!.querySelector(".pd-pathH, [data-public-explore], .pd-open, [data-public-side]")).toBeNull();
    // The panel starts on the question, which lists where to dig from here.
    expect(panel().getAttribute("data-public-panel")).toBe("root");
    expect(panel().querySelector("h2")!.textContent).toBe(debate().question);
    expect(panel().querySelector("[data-public-open='w']")).not.toBeNull();
    // The map's cards carry no pick boxes: digging is the panel's, which has one for each card under the question.
    expect(map.querySelector(".m4DebMapCol")!.querySelector(".m4PickBox, input[type=checkbox]")).toBeNull();
    expect([...panel().querySelectorAll("input[type=checkbox]")].map((box) => box.getAttribute("data-several-box"))).toEqual(["o:0", "w"]);
  });

  it("a path at its newest text, who added to it and when; the first text only in the earlier versions of the answer", async () => {
    await mount(debate());
    const path = await openRows();
    // The panel's heading keeps the path's short name; its newest text is the line under it.
    expect(path.querySelector("h2")!.textContent).toBe("Free fares for everyone");
    expect(path.querySelector(".pd-line")!.textContent).toContain("also in small towns");
    // r2-17, kept by the owner's answer to question 4 (5 Nov): the credit line's day has no year.
    expect(path.textContent).toContain("Quiet Heron added to this on 28 October");
    expect(path.textContent).not.toContain("added to this on 28 October 2026");
    expect(path.textContent).toContain("A dig looked at small towns");
    expect(path.textContent).not.toContain("They help people with little money");
    expect((await openPlace("path:p-service")).textContent).not.toContain("added to this");
    // The first answer is one of the earlier versions, in the answer card's fold.
    const earlier = host!.querySelector<HTMLElement>(".m4AnswerEarlier")!;
    expect(earlier.textContent).toContain("Our answer: cheaper fares");
    expect(earlier.textContent).not.toContain("added to this");
  });

  it("a path's panel shows its trust bar once, with how sure it is", async () => {
    await mount(debate());
    const id = pathCards().find((one) => host!.querySelector(`[data-row="path:${one}"] .mix, [data-row="path:${one}"] .m4BarTrack`) !== null)!;
    const path = await openPlace(`path:${id}`);
    expect(path.querySelectorAll(".howSure")).toHaveLength(1);
  });

  it("the starred open point is on the map under its path, and the question's panel lists it first", async () => {
    await mount(debate());
    const starred = [...host!.querySelectorAll<HTMLElement>("[data-public-map] .m4MapStarWords")];
    expect(starred).toHaveLength(1);
    const rows = [...panel().querySelectorAll<HTMLElement>("[data-public-open]")];
    expect(rows[0]!.querySelector("[data-public-star]")).not.toBeNull();
    expect([...panel().querySelectorAll<HTMLElement>("[data-several-card]")].map((row) => row.querySelector(".pk-de")!.textContent))
      .toEqual([V4["v4.map.openKind.OBJECTION"], V4["v4.map.openKind.WOULD_CHANGE"]]);
    // Its panel offers its dig: the star is a place to dig, like every open point.
    await click(rows[0]!);
    expect(panel().getAttribute("data-public-panel")).toBe("open");
    expect(panel().querySelector("[data-public-star]")).not.toBeNull();
    expect(panel().querySelector("[data-public-open-dig] [data-public-dig-open]")).not.toBeNull();
  });

  it("the main answer shows its update, and the date it changed", async () => {
    await mount(debate());
    const card = host!.querySelector<HTMLElement>(".m4AnswerCard")!;
    const update = card.querySelector("[data-answer-update]")!;
    expect(update.textContent).toContain("Better service first, and free fares for those who need them");
    expect(card.querySelector("[data-answer-updated]")!.textContent).toBe("The answer was updated on 28 October 2026.");
    // A short updated answer (a sentence or two) stands in the answer's large type, as the short answer does (the design, section 2).
    expect(update.querySelector("h2.mp-ansH")!.textContent).toContain("Better service first, and free fares");
    expect(update.querySelectorAll("h2")).toHaveLength(1);
    // In the debate's language, as AI text.
    expect(update.getAttribute("lang")).toBe("en");
    expect(update.getAttribute("data-ai-generated")).toBe("true");
  });

  it("a page nobody changed reads as it did, with no update and no earlier versions", async () => {
    const { contributions: _c, main_answer_update: _m, reports: _r, ...plain } = debate();
    await mount(plain);
    expect(host!.querySelector("[data-answer-update]")).toBeNull();
    expect(host!.querySelector(".m4AnswerEarlier")).toBeNull();
    expect(text()).toContain("Our answer: cheaper fares");
    expect(text()).not.toContain("added to this");
  });

  it("a name that went reads \"a contributor\" on a path; the report's writer is named on the report's own page, not here", async () => {
    const page = debate();
    await mount({ ...page, contributions: [{ ...page.contributions![0]!, contributor: null }], reports: [{ ...page.reports![0]!, writer: null }] });
    await openRows();
    expect(text()).toContain("A contributor added to this on 28 October");
    expect(text()).not.toContain("added to this on 28 October 2026");
    expect(text()).not.toContain("Report written by");
    expect(text()).not.toContain("Quiet Heron");
  });

  /** The first seeded page with one more path, added by a dig on a card under the main question (`from`: that card's reference). */
  const withAddedPath = (ref: string, contributor: string | null): PublicDebate => {
    const page = debate();
    return { ...page, contributions: [...page.contributions!, { position_ref: ref, contributor, contributed_on: "2026-11-04", line: "Free fares in small towns: held up there too.",
      summary: "A dig looked at what the answer said would change it.", fate: "HELD_UP", what_changed: ["A new path, beside the others."], own_rewrite: true, on_ref: null,
      added_path: true, update_ref: "f2000000-0000-4000-8000-0000000000a1",
      dig_paths: [{ position_ref: "f3000000-0000-4000-8000-0000000000b1", line: "Town buses filled up with walkers: held up.", fate: "HELD_UP", points: ["A made-up point."] }] }] };
  };

  it("a path a dig added stands beside the debate's own, with what its dig found under it on the map; its panel says who added it, when and from which card", async () => {
    await mount(withAddedPath("added:w", "Gentle Finch"));
    expect(pathCards()).toEqual(["p-fares", "p-service", "p-targeted", "added:w"]);
    // The card it was dug from is gone from the map: the path stands in its place.
    expect(mapCard("open:w")).toBeNull();
    // What the dig found hangs under the added path, as a card of its own.
    const sub = host!.querySelector<HTMLElement>('[data-row^="sub:f2000000-0000-4000-8000-0000000000a1~"]')!;
    expect(sub.getAttribute("data-row")).toMatch(/@path:added:w$/u);
    expect(sub.textContent).toContain("Town buses filled up with walkers");
    expect(sub.textContent).toContain("From Gentle Finch's dig");
    const added = await openPlace("path:added:w");
    expect(added.querySelector("h2")!.textContent).toContain("Free fares in small towns");
    expect(added.querySelector(".m4Eyebrow")!.textContent).toBe(V4["v4.public.panel.added"]);
    const line = added.querySelector<HTMLElement>("[data-public-added-path]")!;
    expect(line.getAttribute("data-public-added-path")).toBe("wouldChange");
    expect(line.textContent).toBe("Gentle Finch added this path on 4 November, by digging into what would change the answer");
    expect(added.textContent).not.toContain("added to this");
    // Its dig's paths are named as ways to them; the added path as a whole offers no dig.
    expect(added.querySelector("[data-public-dig-path-link]")!.textContent).toContain("Town buses filled up with walkers");
    expect(added.querySelector("[data-public-dig-open]")).toBeNull();
    // What the dig came to, in the story's fate words: the path has no published points, so no bar.
    expect(added.querySelector("[data-public-path-fate]")!.getAttribute("data-public-path-fate")).toBe("HELD_UP");
    // The way to the dig's path opens it, with its own dig box.
    await click(added.querySelector<HTMLButtonElement>("[data-public-dig-path-link]")!);
    expect(panel().getAttribute("data-public-panel")).toBe("sub");
    expect(panel().textContent).toContain("A made-up point.");
    expect(panel().querySelector("[data-public-dig-open]")).not.toBeNull();
    // The debate's own paths read as before.
    expect((await openRows()).textContent).toContain("Quiet Heron added to this on 28 October");
  });

  it("an added path whose contributor's name went reads \"A contributor\", worded by its card", async () => {
    await mount(withAddedPath("added:o:0", null));
    await openPlace("path:added:o:0");
    expect(panel().querySelector("[data-public-added-path]")!.textContent)
      .toBe("A contributor added this path on 4 November, by digging into an objection to the answer");
    expect(text()).not.toContain("Gentle Finch");
  });

  const openPointPage = (contributor: string | null = "Maria"): PublicDebate => {
    const page = PublicDebateSchema.parse(seedOpenPointPage());
    return { ...page, contributions: page.contributions!.map((row) => ({ ...row, contributor })) };
  };
  const controls = (where: HTMLElement): string[] => [...where.querySelectorAll("button, a, summary")]
    .map((one) => `${one.tagName} ${one.getAttribute("class") ?? ""} ${one.hasAttribute("data-public-dig-path-link") ? "way to a dig's path" : one.textContent?.trim() ?? ""}`);

  it("the path a dug open point got says so, with the contributor's name and when, in its panel and nowhere in another kind's words", async () => {
    await mount(openPointPage());
    expect(pathCards()).toEqual(["p-dough", "p-baking", PUBLIC_POINT_PATH_REF]);
    const card = mapCard(`path:${PUBLIC_POINT_PATH_REF}`)!;
    expect(card.textContent).toContain("Maria added this path on the public page on 24 December 2026");
    const added = await openPlace(`path:${PUBLIC_POINT_PATH_REF}`);
    expect(added.querySelector("[data-public-added-path]")!.textContent).toBe("Maria added this path on 24 December, by digging into a point the answer left open");
    expect(added.querySelector("[data-public-added-path]")!.getAttribute("data-public-added-path")).toBe("openPoint");
    // What the dig settled stands there too, and the way to what it found.
    expect(added.textContent).toContain(openPointPage().contributions![0]!.settled);
    expect(added.querySelector("[data-public-dig-path-link]")).not.toBeNull();
    for (const place of [added, host!.querySelector<HTMLElement>("[data-public-map]")!]) expect(place.textContent).not.toMatch(/left out at the start|added to this|op:[0-9a-f]/u);
  });

  it("the name went: \"A contributor\", with the same words after it", async () => {
    await mount(openPointPage(null));
    expect((await openPlace(`path:${PUBLIC_POINT_PATH_REF}`)).querySelector("[data-public-added-path]")!.textContent)
      .toBe("A contributor added this path on 24 December, by digging into a point the answer left open");
    expect(text()).not.toContain("Maria");
  });

  it("that path offers what a path added from an objection offers, signed in and signed out, and a dig its dig found leads back to the same place", async () => {
    // The same page, its added path dug from an objection instead.
    const fromAnObjection = (): PublicDebate => {
      const page = openPointPage();
      return { ...page, contributions: page.contributions!.map((row) => ({ ...row, position_ref: "added:o:0" })) };
    };
    for (const session of [true, false]) {
      lane.session = session;
      const seen: string[][] = [];
      for (const [page, ref] of [[openPointPage(), PUBLIC_POINT_PATH_REF], [fromAnObjection(), "added:o:0"]] as const) {
        const map = await mount(page);
        const places = [controls(await openPlace(`path:${ref}`))];
        await openPlace(firstSub());
        places.push(controls(panel()));
        seen.push(places.flat());
        const back = panel().querySelector<HTMLAnchorElement>("[data-public-sign-in] a");
        expect(back !== null, String(session)).toBe(!session);
        // The address names references only, never the point's words.
        if (back !== null) expect(decodeURIComponent(back.href)).not.toMatch(/Butter|dough|baking/u);
        await act(async () => root!.unmount());
        map.remove();
        root = null;
        window.history.replaceState(null, "", "/");
      }
      expect(seen[0], String(session)).toEqual(seen[1]);
      expect(seen[0]!.length).toBeGreaterThan(2);
    }
  });

  it("the three older kinds are drawn as before, mark for mark", async () => {
    // TODAY: their panels and cards from the code before an open point could add a path.
    const drawn: string[] = [];
    for (const ref of ["added:w", "added:o:0", "added:more-kp07"]) {
      const map = await mount(withAddedPath(ref, "Gentle Finch"));
      const card = mapCard(`path:${ref}`)!.outerHTML;
      drawn.push(card, (await openPlace(`path:${ref}`)).outerHTML);
      await act(async () => root!.unmount());
      map.remove();
      root = null;
      window.history.replaceState(null, "", "/");
    }
    const same = drawn.join("\n").replace(/«[^»]*»|:R[0-9a-zA-Z_]*:|:r[0-9a-zA-Z_]*:|_[rR]_[0-9a-zA-Z_]*_/gu, "ID");
    expect(createHash("sha256").update(same, "utf8").digest("hex")).toBe("bba7ed62e628968688b480a53415851cdec169177dc38ca455264907e45c2672");
  });

  it("a contribution on a path the page does not have shows nowhere, also when its reference only looks added", async () => {
    const page = withAddedPath("added:nowhere", "Stray Name");
    await mount(page);
    expect(pathCards()).toHaveLength(3);
    expect(text()).not.toContain("Stray Name");
  });

  const bar = (): HTMLElement => host!.querySelector<HTMLElement>("[data-public-report-bar]")!;
  const reportLinks = (): HTMLAnchorElement[] => [...bar().querySelectorAll<HTMLAnchorElement>("a[data-public-report-read]")];

  it("the report button, older report: the line once, \"Write a newer one\" and \"Read the older report\", which opens the report's own page", async () => {
    await mount({ ...debate(), report_older: true });
    expect(bar().getAttribute("data-public-report-bar")).toBe("OLDER");
    const older = host!.querySelectorAll("[data-public-report-older]");
    expect(older).toHaveLength(1);
    expect(older[0]!.textContent).toBe(V4["v4.reportButton.older"]);
    expect(reportLinks().map((link) => [link.textContent, link.getAttribute("href")])).toEqual([[V4["v4.reportButton.readOlder"], `/public/debate/${PUBLIC_REF}/report`]]);
    expect(buttons(V4["v4.reportButton.writeNewer"]!)).toHaveLength(1);
    expect(buttons(V4["v4.public.report.write"]!)).toEqual([]);
    // The press keeps its terms line.
    expect(bar().textContent).toContain(V4["v4.public.report.terms"]);
  });

  it("while a newer report is being written, the older one is not offered: the card stands alone", async () => {
    await mount({ ...debate(), report_older: true });
    await click(buttons(V4["v4.reportButton.writeNewer"]!)[0]!);
    expect(host!.querySelector("[data-public-report-writing]")).not.toBeNull();
    expect(host!.querySelector("[data-public-report-older]")).toBeNull();
    expect(reportLinks()).toEqual([]);
    expect(buttons(V4["v4.reportButton.writeNewer"]!)).toEqual([]);
  });

  it("the report button, no report yet: \"Write a report\" only, and no line about an older report even when the page says so", async () => {
    await mount({ ...noReport(), report_older: true });
    expect(bar().getAttribute("data-public-report-bar")).toBe("NONE");
    expect(host!.querySelector("[data-public-report-older]")).toBeNull();
    expect(reportLinks()).toEqual([]);
    expect(buttons(V4["v4.public.report.write"]!)).toHaveLength(1);
    expect(text()).not.toContain("older than");
  });

  it("the report button, a current report: \"Read the report\" opens its own page, and nothing pushes writing another", async () => {
    await mount(debate());
    expect(bar().getAttribute("data-public-report-bar")).toBe("CURRENT");
    expect(reportLinks().map((link) => [link.textContent, link.getAttribute("href")])).toEqual([[V4["v4.reportButton.read"], `/public/debate/${PUBLIC_REF}/report`]]);
    expect(buttons(V4["v4.public.report.write"]!)).toEqual([]);
    expect(buttons(V4["v4.reportButton.writeNewer"]!)).toEqual([]);
    expect(host!.querySelector("[data-public-report-older]")).toBeNull();
    expect(text()).not.toContain(V4["v4.public.report.terms"]);
  });

  it("a dig's own paths hang under its path on the map, and each opens with its points", async () => {
    await mount(debate());
    const path = await openRows();
    expect(path.textContent).toContain(V4["v4.public.digPaths"]);
    expect(path.querySelector("[data-public-dig-path-link]")!.textContent).toContain("Small towns behave like large cities here");
    const sub = await openPlace(firstSub());
    expect(sub.getAttribute("data-public-panel")).toBe("sub");
    expect(sub.querySelector("h2")!.textContent).toContain("Small towns behave like large cities here");
    expect(sub.querySelector("[data-public-dig-from]")!.textContent).toBe("From Quiet Heron's dig");
    expect(sub.textContent).toContain("Only a few towns were studied.");
  });

  it("a dig's path lists the sources its points cite, each under the code the text writes, the site a link, with the quote; a path that cites none lists none", async () => {
    const page = debate();
    const first = page.contributions![0]!;
    const own = first.dig_paths![0]!;
    const cited = { extract_id: "S1-22", quote: "Ridership in small towns fell by a fifth in winter.", title: "Winter counts", site: "towns.example.org",
      link: "https://towns.example.org/winter", read_depth: "PREVIEW_ONLY" as const, explanation: { text: "The towns' own counts, by month.", language: "en" },
      published_on: "2025-06-12", cited_by: [1] };
    await mount(PublicDebateSchema.parse({ ...page, contributions: [{ ...first, dig_paths: [{ ...own, points: ["Only a few towns were studied (S1-22)."], sources: [cited] },
      { position_ref: "p-towns-2", line: "A second path of the dig.", fate: "HELD_UP", points: ["Nothing cited here."] }] }] }));
    // The dig's paths hang under the path on the map; the first, which cites the source, opens in the panel.
    await openPlace(firstSub());
    const lists = [...host!.querySelectorAll("[data-public-dig-sources]")];
    expect(lists).toHaveLength(1);
    const list = lists[0]!;
    // The list sits in the note of the dig's path that cites it, after its points, under the catalogue's "Sources".
    const note = list.closest("[data-public-path-note]")!;
    expect(note.textContent).toContain("Only a few towns were studied (S1-22).");
    expect(note.textContent).not.toContain("Nothing cited here.");
    expect(list.closest(".fold")!.querySelector(".foldH")!.textContent).toBe(V4["v4.investigation.heading.sources"]);
    expect(list.closest(".fold")!.classList.contains("open")).toBe(true);
    const card = list.querySelector("[data-source-code]")!;
    expect(card.getAttribute("data-source-code")).toBe("S1-22");
    expect(card.querySelector("[data-public-source-code]")!.textContent).toBe("S1-22");
    const link = card.querySelector("a")!;
    // The page opens at the quoted words where the browser can (a text fragment); the link text stays the site.
    expect(link.getAttribute("href")).toBe("https://towns.example.org/winter#:~:text=Ridership%20in%20small%20towns%20fell%20by%20a%20fifth");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow");
    expect(link.textContent).toContain("towns.example.org");
    expect(card.textContent).toContain("Winter counts");
    expect(card.querySelector("q")!.textContent).toBe("Ridership in small towns fell by a fifth in winter.");
    expect(card.querySelector("[data-ai-generated]")!.textContent).toBe("The towns' own counts, by month.");
    expect(card.textContent).toContain("12 June 2025");
    expect(card.textContent).toContain(V4["v4.web.previewOnly"]);
  });

  it("each code in a dig path's points links to its own dig's item, though two digs both write S1-1; an unlisted code stays text; a closed list opens and the item takes focus", async () => {
    const page = debate();
    const first = page.contributions![0]!;
    const cited = (site: string, link: string) => ({ extract_id: "S1-1", quote: `What ${site} counted in winter.`, title: null, site, link, read_depth: "WHOLE" as const,
      explanation: null, published_on: null, cited_by: [1] });
    const second = "88888888-8888-4888-8888-888888888888";
    await mount(PublicDebateSchema.parse({ ...page, contributions: [
      { ...first, dig_paths: [{ ...first.dig_paths![0]!, points: ["Fewer riders in winter (S1-1; S1-7)."], sources: [cited("one.example.org", "https://one.example.org/a")] }] },
      { ...first, update_ref: second, contributor: "Brisk Wren", dig_paths: [{ position_ref: "p-towns", line: "A second dig on the same path.", fate: "HELD_UP",
        points: ["The same falls, counted elsewhere (S1-1)."], sources: [cited("two.example.org", "https://two.example.org/b#chapter-2")] }] }
    ] }));
    // Each dig's path is a place of its own on the map, under the path both digs were made on; each lists its own dig's sources.
    const subs = [...host!.querySelectorAll<HTMLElement>("[data-row^='sub:']")].map((card) => card.getAttribute("data-row")!.split("@")[0]!);
    expect(subs).toHaveLength(2);
    const ids: string[] = [];
    for (const [at, sub] of subs.entries()) {
      await openPlace(sub);
      const links = [...host!.querySelectorAll<HTMLAnchorElement>("a[data-source-code-link]")];
      expect(links.map((link) => link.textContent)).toEqual(["S1-1"]);
      const target = host!.querySelector<HTMLElement>(links[0]!.getAttribute("href")!)!;
      ids.push(target.id);
      expect(target.querySelector("a")!.textContent).toContain(at === 0 ? "one.example.org" : "two.example.org");
      if (at === 0) {
        // S1-7 has no item in that dig's list: plain text, no link.
        expect(links[0]!.closest("p")!.textContent).toBe("Fewer riders in winter (S1-1; S1-7).");
        expect(target.querySelector("a")!.getAttribute("href")).toBe("https://one.example.org/a#:~:text=What%20one.example.org%20counted%20in%20winter");
      } else {
        // An address with a fragment of its own keeps it.
        expect(target.querySelector("a")!.getAttribute("href")).toBe("https://two.example.org/b#chapter-2");
        // The reader closed the list; the link opens it again and moves focus to the item.
        const fold = target.closest(".fold")!;
        await click(fold.querySelector<HTMLButtonElement>(":scope > .foldH")!);
        expect(fold.classList.contains("open")).toBe(false);
        await act(async () => { links[0]!.click(); await new Promise((done) => setTimeout(done, 5)); });
        expect(fold.classList.contains("open")).toBe(true);
        expect(document.activeElement).toBe(target);
      }
    }
    expect(new Set(ids).size).toBe(2);
  });

  it("a dig path's folded points carry the code links, and its Sources list sits right under them, before a deeper dig's paths", async () => {
    const page = debate();
    const first = page.contributions![0]!;
    const own = first.dig_paths![0]!;
    const cited = { extract_id: "S1-3", quote: "Winter counts fell.", title: null, site: "towns.example.org", link: "https://towns.example.org/c",
      read_depth: "WHOLE" as const, explanation: null, published_on: null, cited_by: [1] };
    const deeper = "77777777-7777-4777-8777-777777777777";
    await mount(PublicDebateSchema.parse({ ...page, contributions: [
      { ...first, dig_paths: [{ ...own, points: ["Fewer riders in winter (S1-3)."], sources: [cited] }] },
      contributionOf(own.position_ref, PUBLIC_UPDATE_REF, deeper, "2026-10-30", "Rural lines differ.")
    ] }));
    await openPlace(firstSub());
    const list = host!.querySelector("[data-public-dig-sources]")!;
    const note = list.closest("[data-public-path-note]")!;
    const points = note.querySelector("[data-public-dig-points]")!;
    // The points stay folded, closed, with the code as a link to this list's item.
    expect(points.closest(".fold")!.classList.contains("open")).toBe(false);
    const link = points.querySelector<HTMLAnchorElement>("a[data-source-code-link]")!;
    expect(list.contains(host!.querySelector(link.getAttribute("href")!))).toBe(true);
    // Order in the note: the points, then their sources, then the deeper dig's paths.
    const deeperBox = note.querySelector("[data-public-dig-paths='deeper']")!;
    expect(points.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.compareDocumentPosition(deeperBox) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a page whose digs list no sources shows no list", async () => {
    await mount(debate());
    await openPlace(firstSub());
    expect(host!.querySelector("[data-public-dig-sources]")).toBeNull();
  });

  it("the debate's page shows no report text and no list of reports: only the newest is offered, through the button", async () => {
    const page = debate();
    const older = page.reports![0]!;
    await mount({ ...page, reports: [older, { ...older, report_version: 2, writer: "Second Writer", answer: { segments: ["The newer one."] }, story: { ...older.story!, short_answer: "The newer short answer." } }] });
    expect(host!.querySelector("#public-reports")).toBeNull();
    expect(text()).not.toContain("The newer short answer.");
    expect(text()).not.toContain("Report written by");
    // No list of report versions (the answer card's own earlier versions are the answer's, not the reports').
    expect(host!.querySelector(".pd-reports")).toBeNull();
    // The newest, on its own page (no version in the address).
    expect(reportLinks().map((link) => link.getAttribute("href"))).toEqual([`/public/debate/${PUBLIC_REF}/report`]);
  });

  it("a publication review (no lane) shows the text, and offers no press", async () => {
    await mount(debate(), false);
    await openRows();
    expect(text()).toContain("Quiet Heron added to this");
    expect(host!.querySelector("[data-public-report-bar]")).toBeNull();
    expect(text()).not.toContain("Report written by");
    expect(buttons(V4["v4.public.dig.open"]!)).toEqual([]);
    expect(buttons(V4["v4.public.report.write"]!)).toEqual([]);
    expect(host!.querySelector("[data-public-sign-in]")).toBeNull();
    // A publication review has nothing to report either.
    expect(host!.querySelector("[data-public-flag]")).toBeNull();
  });

  it("a dig on a dig's path sits under it in its panel, tagged with whose dig it came from; long words can wrap", async () => {
    const page = debate();
    const deeper = "77777777-7777-4777-8777-777777777777";
    await mount(PublicDebateSchema.parse({ ...page, contributions: [...page.contributions!, contributionOf("p-towns", PUBLIC_UPDATE_REF, deeper, "2026-10-30", "Rural lines differ.")] }));
    await openPlace(firstSub());
    const boxes = [...panel().querySelectorAll("[data-public-dig-paths]")];
    expect(boxes).toHaveLength(1);
    // The deeper level carries no indent of its own, only its tag.
    expect(boxes[0]!.getAttribute("data-public-dig-paths")).toBe("deeper");
    expect(boxes[0]!.querySelector("[data-public-dig-from]")!.textContent).toBe("From Mock Tester's dig");
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/18-public-help.css"), "utf8");
    expect(css).toMatch(/\.pd-note \[data-public-dig-paths="deeper"\] \.pd-note\{[^}]*padding-inline-start:0;[^}]*border-inline-start:0/u);
    expect(css).toMatch(/\.pd-note\{[^}]*overflow-wrap:anywhere/u);
  });
});

describe("not signed in", () => {
  it("each press offers \"Create a free account\" and \"Log in\", both back to the same place, and nothing is offered to press", async () => {
    lane.session = false;
    // An older report: the report button offers a newer one, so it has its own sign-in choice.
    await mount({ ...debate(), report_older: true });
    const back = (path: string): string[] => [`/sign-up?next=${encodeURIComponent(path)}`, `/login?next=${encodeURIComponent(path)}`];
    const hrefs = (choice: Element): string[] => [...choice.querySelectorAll("a")].map((link) => link.getAttribute("href")!);
    const report = host!.querySelector("[data-public-report-bar] [data-public-sign-in]")!;
    expect(report.textContent).toMatch(/^To write a report:/u);
    expect(hrefs(report)).toEqual(back(`/public/debate/${PUBLIC_REF}#public-report`));
    expect(host!.querySelector("#public-report")).not.toBeNull();
    // Each place on the map says "To dig into this:" where its dig button would be, with the way back to that same place.
    const places: ReadonlyArray<readonly [string, string]> = [
      ["path:p-fares", `/public/debate/${PUBLIC_REF}?dig=p-fares`],
      ["open:w", `/public/debate/${PUBLIC_REF}?dig=w`],
      ["open:o:0", `/public/debate/${PUBLIC_REF}?dig=o%3A0`],
      [firstSub(), `/public/debate/${PUBLIC_REF}?dig=p-towns&under=${PUBLIC_UPDATE_REF}`]
    ];
    for (const [place, way] of places) {
      await openPlace(place);
      const choices = [...panel().querySelectorAll("[data-public-sign-in]")];
      expect(choices, place).toHaveLength(1);
      // The redesign (18-public-help.js outLine): the two ways as two links, "Create a free account" and "Log in" (no middle dot).
      expect([...choices[0]!.querySelectorAll("a")].map((link) => link.textContent)).toEqual(["Create a free account", V4["v4.public.signedOut.logIn"]]);
      expect(choices[0]!.textContent).toMatch(/^To dig into this:/u);
      expect(hrefs(choices[0]!), place).toEqual(back(way));
    }
    // Reading the report needs no account.
    expect(host!.querySelector("a[data-public-report-read]")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}/report`);
    expect(buttons(V4["v4.public.dig.open"]!)).toEqual([]);
    expect(buttons(V4["v4.reportButton.writeNewer"]!)).toEqual([]);
  });

  it("back from signing in, the address opens the same place on the map, a dig's own path included", async () => {
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}?dig=p-towns&under=${PUBLIC_UPDATE_REF}`);
    await mount(debate());
    expect(panel().getAttribute("data-public-panel")).toBe("sub");
    expect(panel().querySelector("[data-public-dig]")).not.toBeNull();
  });

  it("while the session is read, the places are held: nothing pops in, and nothing can be pressed", async () => {
    lane.session = "pending";
    await mount({ ...debate(), report_older: true });
    await openRows();
    const held = [...host!.querySelectorAll("[data-public-held]")];
    // The report button's place and the open path's dig.
    expect(held).toHaveLength(2);
    for (const place of held) expect(place.getAttribute("aria-hidden")).toBe("true");
    expect(host!.querySelector("[data-public-sign-in]")).toBeNull();
    expect(buttons(V4["v4.public.dig.open"]!)).toEqual([]);
  });
});

describe("a card under the main question (what would change the answer, an objection)", () => {
  /** A card under the question itself, opened on the map: its panel (`open(id)` opens it first). */
  const cardOf = (_id: string): HTMLElement => panel();
  const open = async (id: string): Promise<HTMLElement> => openPlace(`open:${id}`);
  const withCardPath = (ref: string): PublicDebate => {
    const page = debate();
    return { ...page, contributions: [...page.contributions!, { position_ref: ref, contributor: "Gentle Finch", contributed_on: "2026-11-04", line: "Small towns: held up there too.",
      summary: "A dig looked at the card.", fate: "HELD_UP", what_changed: ["A new path."], own_rewrite: true, on_ref: null, added_path: true,
      update_ref: "f2000000-0000-4000-8000-0000000000a2", dig_paths: [] }] };
  };

  it("each card offers the path cards' dig box; with nothing written, the card itself is dug: its place alone is sent after the Undo window", async () => {
    vi.useFakeTimers();
    await mount(debate());
    for (const id of ["o:0", "w"]) expect((await open(id)).querySelector("[data-public-dig-open]"), id).not.toBeNull();
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    const box = cardOf("w").querySelector("[data-public-dig]")!;
    expect(box.querySelector("[data-public-card-adds]")!.textContent).toBe(V4["v4.public.card.addsPath"]);
    const start = box.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!;
    expect(start.getAttribute("aria-disabled")).toBeNull();
    expect(box.querySelector("[data-public-dig-why]")).toBeNull();
    await click(start);
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    const [line, , origin, parent] = lane.submit.mock.calls[0]!;
    expect(origin).toBe("dig");
    expect(parent).toEqual({ public_ref: PUBLIC_REF, places: ["w"], mode: "quick" });
    expect(line).toContain(debate().story_short!.change.text);
  });

  it("a card's dig box shows the brief: the server names what the dig will settle, and Start digs that question in the debate's own words", async () => {
    vi.useFakeTimers();
    const goal = "Which change to fares is realistic in small towns, how likely is each, and what follows from each?";
    lane.digBrief = vi.fn(async () => ({ source: "AI", brief: { goal_question: goal, candidates: ["Fares fall", "Fares stay"], done_when: "Each has a likelihood.",
      already_found: ["Buses fill up at rush hour."], questions: [], needs_facts: true, note_for_debaters: "Weigh fares falling against fares staying." } }));
    await mount(debate());
    await open("w");
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    // The page names the card only, and that it reads the brief's signed lines.
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ reads_words_ref: true, public_ref: PUBLIC_REF, place: "w", before_start_id: expect.any(String) });
    const box = cardOf("w").querySelector("[data-public-dig]")!;
    expect(box.querySelector("[data-dig-brief-goal]")!.textContent).toBe(goal);
    expect(box.querySelector("[data-dig-brief-found]")!.textContent).toContain("Buses fill up at rush hour.");
    // Free never searches the web: a point that needs facts says so.
    expect(box.querySelector("[data-dig-brief-facts]")).not.toBeNull();
    // Nothing is spent before Start.
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
    await click(box.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    const [line, , , parent] = lane.submit.mock.calls[0]!;
    expect(parent).toEqual({ public_ref: PUBLIC_REF, places: ["w"], mode: "quick" });
    expect(String(line).split("\n\n")[0]).toBe(goal);
    expect(line).not.toContain("Would this change the answer?");
    // The id its brief was asked with goes with the dig, so that call is given to it.
    expect(lane.submit.mock.calls[0]![6]).toEqual({ questionLine: line, ownWords: [], countedBefore: true,
      beforeStartId: (lane.digBrief.mock.calls[0]![0] as { before_start_id: string }).before_start_id });
  });

  it("the brief's lines as the server signed them go back with the dig, so the check can tell them from the person's words", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async () => ({ source: "AI", brief: { goal_question: "Which change to fares is realistic?", candidates: ["Fares fall", "Fares stay"],
      done_when: "Each has a likelihood.", already_found: [], questions: [], needs_facts: false, note_for_debaters: "Weigh both." },
      words_ref: "c2lnbmVk.bGluZXM" }));
    await mount(debate());
    await open("w");
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    const box = cardOf("w").querySelector("[data-public-dig]")!;
    await click(box.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    const call = lane.submit.mock.calls[0]!;
    // `countedBefore`: the brief's call was counted, so a busy refusal says nothing about the quota.
    expect(call[6]).toEqual({ questionLine: call[0], ownWords: [], digBriefRef: "c2lnbmVk.bGluZXM", countedBefore: true,
      beforeStartId: (lane.digBrief.mock.calls[0]![0] as { before_start_id: string }).before_start_id });
  });

  it("a card someone is digging: the brief's refusal is said at once, in the page's own sentence, and there is nothing to start", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 409, "PUBLIC_DIG_CARD_DIGGING", "PUBLIC_DIG_CARD_DIGGING"); });
    await mount(debate());
    await open("w");
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    const box = cardOf("w").querySelector("[data-public-dig]")!;
    expect(box.querySelector("[data-dig-brief-refused]")!.textContent).toBe(V4["v4.public.refusal.cardDigging"]);
    expect(box.querySelector("[data-dig-brief-start]")).toBeNull();
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("the brief takes focus on its first line, and its Edit says what it edits", async () => {
    vi.useFakeTimers();
    lane.digBrief = vi.fn(async () => ({ source: "AI", brief: { goal_question: "Which change to fares is realistic?", candidates: ["Fares fall", "Fares stay"],
      done_when: "Each has a likelihood.", already_found: [], questions: [], needs_facts: false, note_for_debaters: "Weigh fares falling against fares staying." } }));
    await mount(debate());
    await open("w");
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    const box = cardOf("w").querySelector("[data-public-dig]")!;
    expect(document.activeElement).toBe(box.querySelector(".m4DigBriefStatus"));
    expect(box.querySelector("[data-dig-brief-edit-open]")!.getAttribute("aria-label")).toBe(V4["v4.digBrief.editAria"]);
  });

  it("an objection with the person's own view: the view goes at the card's own place", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await open("o:0");
    await click(cardOf("o:0").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    // The person's own view (the brief's own box, above it, holds the question).
    await write(cardOf("o:0").querySelector<HTMLTextAreaElement>("[data-public-dig] textarea[aria-describedby$='-public']")!, "Towns differ.");
    await click(cardOf("o:0").querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF, places: ["o:0"], mode: "quick",
      picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "o:0", text: "Towns differ." }] });
  });

  it("someone already digging the card: the page cannot tell before the press, so the refusal says so in the box, naming nobody", async () => {
    vi.useFakeTimers();
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: V4["v4.public.refusal.cardDigging"] }));
    await mount(debate());
    await open("w");
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    expect(cardOf("w").querySelector("[role=alert]")!.textContent).toBe(V4["v4.public.refusal.cardDigging"]);
  });

  it("a card whose path is on the page is gone from the map: the path it added stands in its place; the other card still offers its dig", async () => {
    await mount(withCardPath("added:w"));
    expect(mapCard("open:w")).toBeNull();
    expect(mapCard("path:added:w")).not.toBeNull();
    expect((await open("o:0")).querySelector("[data-public-dig-open]")).not.toBeNull();
    expect(pathCards()).toContain("added:w");
  });

  /** A dig started on the card "w", its card read again once its result is on the page (the person came back to the page). */
  async function cardDigOnThePage(): Promise<HTMLElement> {
    vi.useFakeTimers();
    await mount(debate());
    await open("w");
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    await click(cardOf("w").querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
    lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, state: "ON_THE_PAGE",
      rewrite: { line: "Small towns: held up there too.", summary: "s", fate: "HELD_UP", what_changed: ["x"] } } }));
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    const card = cardOf("w").querySelector<HTMLElement>("[data-public-dig-card]")!;
    expect(card.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
    return card;
  }

  it("a card's dig on the page: \"See it on the page\" opens the path it added in the panel once the page read again draws it", async () => {
    const card = await cardDigOnThePage();
    await click([...card.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!);
    expect(lane.readPage).toHaveBeenCalled();
    // The page read again: the path it added is on the map, opened in the panel, with focus on its heading.
    await refreshedTo(withCardPath("added:w"));
    expect(panel().getAttribute("data-public-panel")).toBe("path");
    expect(new URLSearchParams(window.location.search).get("at")).toBe("path:added:w");
    expect(document.activeElement).toBe(panel().querySelector("h2"));
    expect(mapCard("open:w")).toBeNull();
  });

  it.each([
    ["the page read again is the same", { kind: "SAME", openPlaces: [] }],
    ["the page could not be read again", { kind: "NOT_DRAWN" }]
  ] as const)("\"See it on the page\" and %s: the path it added is not waited for, so a page drawn later does not move the reader", async (_name, answer) => {
    const card = await cardDigOnThePage();
    lane.readPage = vi.fn<ReadPageAgain>(async () => answer);
    await click([...card.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!);
    const at = new URLSearchParams(window.location.search).get("at");
    await refreshedTo(withCardPath("added:w"));
    expect(new URLSearchParams(window.location.search).get("at")).toBe(at);
    expect(at).not.toBe("path:added:w");
  });

  it("\"See it on the page\" while the drawing is held for someone writing: the press asked for it, so it is drawn", async () => {
    const card = await cardDigOnThePage();
    const showNow = vi.fn();
    lane.readPage = vi.fn<ReadPageAgain>(async () => ({ kind: "HELD", showNow }));
    await click([...card.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!);
    expect(showNow).toHaveBeenCalledTimes(1);
  });

  it("a publication review shows the cards with nothing to press", async () => {
    await mount(debate(), false);
    expect((await open("w")).querySelector("[data-public-dig-open], [data-public-sign-in]")).toBeNull();
  });
});

describe("Dig here (journey-f13; decision 22 called it \"Dig into this\")", () => {
  // The redesign: an open path's own "Dig here" sits in its right column (where to dig from here), after the left column,
  // which holds the dig's own paths with theirs; the first path's own box is the first in that column.
  const firstOpen = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>("[data-public-path-dig] [data-public-dig-open]")!;

  it("says what it costs and what the check does in two lines, the rest under \"How this works\"; opens on the path's brief, and an empty box digs the whole path", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const box = host!.querySelector("[data-public-dig]")!;
    expect(box.querySelector("[data-public-dig-terms]")!.textContent).toBe("This uses your own quota. An AI checks it before it can change this public page. In one case there may be no check: when you typed nothing of your own and it read no web pages.");
    const how = box.querySelector<HTMLElement>(".fold.pd-how")!;
    expect(how.classList.contains("open")).toBe(false);
    expect(how.querySelector(".foldH")!.textContent).toBe("How this works");
    expect(how.textContent).toContain("it stays private to you and the page is unchanged. If a later part of the update doesn't pass, the page keeps its older text and that part still counts in your quota.");
    // The brief of the whole path, as the owner's map asks it: the page names the path only.
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ reads_words_ref: true, public_ref: PUBLIC_REF, place: "path:p-fares", before_start_id: expect.any(String) });
    // Opening the box puts focus on the brief's first line; Cancel gives it back to "Dig here".
    expect(document.activeElement).toBe(box.querySelector(".m4DigBriefStatus"));
    await click(box.querySelector<HTMLButtonElement>("[data-dig-brief-cancel]")!);
    expect(document.activeElement).toBe(firstOpen());
    // Nothing written: Start digs the path as a whole, by its place alone, after the Undo window.
    await click(firstOpen());
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick" });
    expect(lane.submit.mock.calls[0]![0]).toContain("also in small towns");
  });

  it("a path of the debate: nothing is sent before the Undo window ends; then a quick dig named by the page, and the person stays", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Rural towns differ.");
    await click(startButtons()[0]!);
    // journey-f21 / dig-f25: the site's one Undo note, with focus on Undo; the box says it is starting, with the same Undo.
    expect(lane.submit).not.toHaveBeenCalled();
    expect(notes()!.textContent).toContain("Rural towns differ.");
    expect(notes()!.textContent).not.toContain(V4["v4.digMode.quick"]);
    expect(document.activeElement!.textContent).toBe(V4["v4.dig.undo"]);
    expect(host!.querySelector("[data-public-dig]")!.textContent).toContain(V4["v4.panel.digStarting"]);
    await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS - 1_000); });
    expect(lane.submit).not.toHaveBeenCalled();
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    const [line, mode, origin, parent] = lane.submit.mock.calls[0]!;
    expect(mode).toBe("quick");
    expect(origin).toBe("dig");
    expect(parent).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:p-fares", text: "Rural towns differ." }] });
    expect(line).toContain("Rural towns differ.");
    expect(line).toContain("Should cities make public transport free?");
    // The path's newest line is what is dug, as on the map.
    expect(line).toContain("also in small towns");
    expect(parent).not.toHaveProperty("parent_run_id");
    // public-d2 A: the person stays on the page; a card under the path says the dig is running, with "Open it" to its own page.
    expect(lane.push).not.toHaveBeenCalled();
    expect(startButtons()).toEqual([]);
    const card = host!.querySelector("[data-public-dig-card]")!;
    expect(card.textContent).toContain(`${V4["v4.seed.yourDig"]} Rural towns differ.`);
    // The redesign: only something really running moves: the beam on the card's edge.
    expect(card.querySelector(".beam")).not.toBeNull();
    expect([...card.querySelectorAll("[data-public-dig-stop]")].map((stop) => stop.getAttribute("data-reached"))).toEqual(["false", "false"]);
    // Question 47 A (owner, 9 Nov; journey-d2 A): while it runs, the card is the shared waiting card, keeping the two stops and
    // the promise that the result shows here: "Looking into it", "Started 14:31", the stops, that line, "You can leave this
    // page. It keeps going.", then "Open it".
    const wait = card.querySelector("[data-wait-block]")!;
    expect(wait.querySelector("[data-wait-word]")!.textContent).toBe(V4["v4.state.LOOKING"]);
    expect(wait.querySelector("[data-wait-started]")!.textContent).toMatch(/^Started \d{2}:\d{2}$/u);
    const parts = [wait.querySelector("[data-wait-word]"), wait.querySelector("[data-wait-started]"), wait.querySelector("[data-public-dig-stops]"),
      wait.querySelector("[data-public-dig-result-here]"), wait.querySelector("[data-wait-leave]"), card.querySelector("[data-public-dig-open-it]")];
    expect(parts.every((part) => part !== null)).toBe(true);
    for (const [at, part] of parts.slice(1).entries()) {
      expect(parts[at]!.compareDocumentPosition(part!) & Node.DOCUMENT_POSITION_FOLLOWING, `part ${at + 1}`).toBeTruthy();
    }
    expect(wait.querySelector("[data-public-dig-result-here]")!.textContent).toBe(V4["v4.public.digCard.resultShowsHere"]);
    expect(wait.querySelector("[data-wait-leave]")!.textContent).toBe(V4["v4.wait.leave"]);
    expect(card.textContent).not.toContain("Your dig is running");
    // The card's state word is read out, and the outcome's status line is already there, empty, so the outcome is read out when it
    // comes (the review of 9 Nov: a status line that appears already filled is often not read).
    expect(wait.querySelector("[data-wait-word]")!.getAttribute("role")).toBe("status");
    const outcomeLine = card.querySelector("[data-public-dig-outcome]")!;
    expect(outcomeLine.getAttribute("role")).toBe("status");
    expect(outcomeLine.textContent).toBe("");
    // Task 75d: the account remembers no level, so none rides the link; the dig's map shows the level it was kept at.
    expect(card.querySelector("a")!.getAttribute("href")).toBe("/debates/99999999-9999-4999-8999-999999999999");
    expect(lane.readRun).toHaveBeenCalledWith("99999999-9999-4999-8999-999999999999");
    // The note says it started; its [See it] opens the dig's own page (a public page has no map of the person's).
    expect(notes()!.textContent).toContain("You can leave this page.");
    expect(notes()!.querySelector("a")!.getAttribute("href")).toBe("/debates/99999999-9999-4999-8999-999999999999");
    // Focus that was in the box goes to "Dig here"; the box can be opened again, empty.
    expect(document.activeElement).toBe(firstOpen());
    await click(firstOpen());
    expect(host!.querySelector<HTMLTextAreaElement>(VIEW)!.value).toBe("");
  });

  it("Undo: nothing is sent, the box keeps the words, and the note says \"Cancelled. Your dig did not start.\"", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const field = host!.querySelector<HTMLTextAreaElement>(VIEW)!;
    await write(field, "Mine.");
    await click(startButtons()[0]!);
    // While it waits the words cannot change under it.
    expect(field.readOnly).toBe(true);
    await click(buttons(V4["v4.dig.undo"]!)[0]!);
    expect(notes()!.textContent).toContain(V4["v4.undo.cancelled"]);
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
    expect(field.value).toBe("Mine.");
    expect(field.readOnly).toBe(false);
    expect(startButtons()[0]!.getAttribute("aria-disabled")).toBeNull();
    expect(host!.querySelector("[data-public-dig-card]")).toBeNull();
  });

  // The map's own click checks, at the press, before the Undo window.
  it("dig-f9: words that read as a crisis get the help screen at the press; nothing waits, nothing is sent", async () => {
    vi.useFakeTimers();
    lane.crisis = vi.fn((words: readonly string[]) => words.includes("Mine."));
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    expect(lane.crisis).toHaveBeenCalledWith(["Mine."]);
    expect(lane.ensureConsent).not.toHaveBeenCalled();
    expect(notes()).toBeNull();
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("the one-time consent opens at the press; the Undo window counts from the yes, and No starts nothing", async () => {
    vi.useFakeTimers();
    let answer: (agreed: boolean) => void = () => undefined;
    lane.ensureConsent = vi.fn(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    expect(lane.ensureConsent).toHaveBeenCalledTimes(1);
    // While the consent is open nothing waits, and a second press asks nothing more.
    expect(notes()).toBeNull();
    await click(startButtons()[0]!);
    expect(lane.ensureConsent).toHaveBeenCalledTimes(1);
    await act(async () => { vi.advanceTimersByTime(30_000); });
    await act(async () => { answer(true); });
    await flush();
    expect(notes()!.textContent).toContain("Mine.");
    await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS - 1_000); });
    expect(lane.submit).not.toHaveBeenCalled();
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    // The question check's screen, if it answers the send, names the path the dig is about.
    const about = lane.submit.mock.calls[0]![5] as ReactElement;
    const shown = document.createElement("div");
    shown.innerHTML = renderToStaticMarkup(about);
    expect(shown.textContent).toMatch(/^About your dig on “.*also in small towns.*”:$/u);
    // No: nothing waits and nothing is sent.
    await act(async () => root?.unmount());
    host?.remove();
    resetDigUndo();
    lane.submit.mockClear();
    lane.ensureConsent = vi.fn(async () => false);
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    expect(notes()).toBeNull();
    await undoRunsOut();
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("a send still waiting while the page is open keeps its place: it is never called failed, and it is not sent twice", async () => {
    vi.useFakeTimers();
    let started: (outcome: unknown) => void = () => undefined;
    lane.submit = vi.fn(() => new Promise((resolve) => { started = resolve; }));
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    // Two minutes without an answer: the note says it is still starting, never the "try again" line.
    await act(async () => { vi.advanceTimersByTime(120_000); });
    await flush();
    expect(text()).not.toContain(V4["v4.dig.failed"]);
    expect(host!.querySelector("[data-public-dig] [role=alert]")).toBeNull();
    await act(async () => { started({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }); });
    await flush();
    expect(host!.querySelector("[data-public-dig-card]")).not.toBeNull();
    expect(lane.submit).toHaveBeenCalledTimes(1);
  });

  it("a send that meets a screen after its page was closed says so in its note, never vanishing without a word", async () => {
    vi.useFakeTimers();
    lane.submit = vi.fn(async () => ({ kind: "STOPPED" }));
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    // The page goes before the Undo window ends; the site's list keeps the dig and sends it.
    await act(async () => root?.unmount());
    host?.remove();
    await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); });
    await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); });
    const entry = readDigUndo()[0]!;
    expect(entry.phase).toBe("REFUSED");
    // What the person typed is in the note: the box that had it went with the page.
    expect(entry.result).toEqual({ kind: "REFUSED", message: V4["v4.public.dig.notStartedAway"], typed: [{ of: "VIEW", text: "Mine." }] });
  });

  it("a dig's own path names the contribution it hangs under", async () => {
    vi.useFakeTimers();
    await mount(debate());
    const under = await openPlace(firstSub());
    await click(under.querySelector<HTMLButtonElement>("[data-public-dig-open]")!);
    // The brief of the dig's own path names the dig it hangs under.
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ reads_words_ref: true, public_ref: PUBLIC_REF, dig_ref: PUBLIC_UPDATE_REF, place: "path:p-towns", before_start_id: expect.any(String) });
    await write(under.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(under.querySelector<HTMLButtonElement>("[data-dig-brief-start]")!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toMatchObject({ dig_ref: PUBLIC_UPDATE_REF, places: ["path:p-towns"], picks: [{ place: "path:p-towns" }] });
  });

  it("Free combines up to its cap of views, then says so without a number; a paid plan goes on", async () => {
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await click([...host!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.dig.addView"])!);
    await click([...host!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.dig.addView"])!);
    expect(host!.querySelectorAll(VIEW)).toHaveLength(3);
    expect([...host!.querySelectorAll("button")].some((one) => one.textContent === V4["v4.public.dig.addView"])).toBe(false);
    expect(text()).toContain(V4["v4.public.dig.viewsFull"]);
    expect(V4["v4.public.dig.viewsFull"]).not.toMatch(/\d/u);
    await act(async () => root?.unmount());
    host?.remove();
    lane.planTier = "premium";
    await mount(debate());
    await openRows();
    await click(firstOpen());
    for (let at = 0; at < 3; at += 1) await click([...host!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.dig.addView"])!);
    expect(host!.querySelectorAll(VIEW)).toHaveLength(4);
  });

  it("a refusal reads as the hook said it, in the box, after the Undo window; the box stays, with the person's words", async () => {
    vi.useFakeTimers();
    lane.submit = vi.fn(async () => ({ kind: "REFUSED", message: "Plain words." }));
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const field = host!.querySelector<HTMLTextAreaElement>(VIEW)!;
    await write(field, "Mine.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(host!.querySelector("[role=alert]")!.textContent).toBe("Plain words.");
    expect(field.value).toBe("Mine.");
    expect(lane.push).not.toHaveBeenCalled();
    // Said once, in the box: the site's note steps back.
    expect(notes()).toBeNull();
  });

  it("details found text by text: a note under each view they were in, with its own rewrite; none under the others; the question's above Start", async () => {
    vi.useFakeTimers();
    lane.planTier = "premium";
    lane.submit = vi.fn(async () => {
      // The server named the first and third views (picks 0 and 2: the written views, in order) and the dig's question.
      lane.onTypedTexts!([{ ref: "pick:0", rewrite: "Ask my neighbour." }, { ref: "pick:2" }, { ref: "question", rewrite: "What would the town gain?" }]);
      return { kind: "REFUSED", message: "Plain words." };
    });
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const addView = async () => click([...host!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.dig.addView"])!);
    await write(host!.querySelectorAll<HTMLTextAreaElement>(VIEW)[0]!, "Ask Ion Exemplu of Strada Inventată 4.");
    await addView();
    await write(host!.querySelectorAll<HTMLTextAreaElement>(VIEW)[1]!, "A plain view.");
    await addView();
    await write(host!.querySelectorAll<HTMLTextAreaElement>(VIEW)[2]!, "Write to Ion Exemplu.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(host!.querySelector("[data-public-dig] [role=alert]")!.textContent).toBe("Plain words.");
    const fields = [...host!.querySelectorAll<HTMLTextAreaElement>(VIEW)];
    const noteOf = (field: HTMLTextAreaElement) => field.closest(".field")!.querySelector("[data-typed-text-note]");
    expect(fields.map((field) => noteOf(field) !== null)).toEqual([true, false, true]);
    const first = noteOf(fields[0]!)!;
    expect(first.querySelector("[data-typed-text-found]")!.textContent).toBe(V4["v4.dig.personalDetails.boxFound"]);
    expect(first.querySelector("[data-typed-text-rewrite]")!.textContent).toBe("Ask my neighbour.");
    expect(first.querySelector("[data-typed-text-rewrite]")!.getAttribute("data-ai-generated")).toBe("true");
    expect(first.textContent).toContain(V4["v4.ask.personalDetails.alternativeMark"]);
    expect(noteOf(fields[2]!)!.querySelector("[data-typed-text-take-out]")!.textContent).toBe(V4["v4.dig.personalDetails.boxTakeOut"]);
    expect(noteOf(fields[2]!)!.querySelector("[data-typed-text-use]")).toBeNull();
    // "Use this wording" puts the rewrite in that field alone; the note goes, nothing is sent.
    await click(first.querySelector<HTMLButtonElement>("[data-typed-text-use]")!);
    expect(fields.map((field) => field.value)).toEqual(["Ask my neighbour.", "A plain view.", "Write to Ion Exemplu."]);
    expect(noteOf(fields[0]!)).toBeNull();
    // The question's note: its rewrite goes into the brief's question box.
    const question = host!.querySelector("[data-public-dig] [data-typed-text-note='question']")!;
    expect(question.querySelector("[data-typed-text-found]")!.textContent).toBe(V4["v4.dig.personalDetails.questionFound"]);
    await click(question.querySelector<HTMLButtonElement>("[data-typed-text-use]")!);
    expect(host!.querySelector<HTMLTextAreaElement>("[data-dig-brief-edit]")!.value).toBe("What would the town gain?");
    expect(lane.submit).toHaveBeenCalledTimes(1);
    // Start again sends the new words, and the notes of the last refusal go.
    await click(startButtons()[0]!);
    expect(host!.querySelectorAll("[data-typed-text-note]")).toHaveLength(0);
  });

  it("a dig that could not join is a calm note, not a refusal: it runs as the person's own private debate, with \"Open it\"", async () => {
    vi.useFakeTimers();
    lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999", notJoined: true }));
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(host!.querySelector("[data-public-dig] [role=alert]")).toBeNull();
    const note = host!.querySelector("[data-public-dig-private]")!;
    expect(note.getAttribute("role")).toBe("status");
    expect(note.className).toBe("note tell");
    expect(note.textContent).toBe(`${V4["v4.public.dig.notJoined"]} Open it`);
    expect(note.querySelector("a")!.getAttribute("href")).toBe("/debates/99999999-9999-4999-8999-999999999999");
    // It started: the box is gone, so it cannot be started twice; its own run is not read for a page it never joined.
    expect(startButtons()).toEqual([]);
    expect(lane.push).not.toHaveBeenCalled();
    expect(lane.readRun).not.toHaveBeenCalled();
  });

  it("extra views are \"Your view 2\" and \"Your view 3\", each with Remove; removing one keeps the others' words", async () => {
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const addView = (): HTMLButtonElement => [...host!.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.dig.addView"])!;
    await click(addView());
    await click(addView());
    const labels = (): string[] => [...host!.querySelectorAll("[data-public-dig] label[id$='-label']")].map((label) => label.textContent!);
    expect(labels()).toEqual(["Your own view", "Your view 2", "Your view 3"]);
    const fields = (): HTMLTextAreaElement[] => [...host!.querySelectorAll<HTMLTextAreaElement>(VIEW)];
    // A new box takes focus.
    expect(document.activeElement).toBe(fields()[2]);
    await write(fields()[0]!, "First.");
    await write(fields()[1]!, "Second.");
    await write(fields()[2]!, "Third.");
    const removes = buttons(V4["v4.public.dig.removeView"]!);
    expect(removes).toHaveLength(2);
    // Each Remove names its box for a screen reader.
    expect(document.getElementById(removes[0]!.getAttribute("aria-describedby")!)!.textContent).toBe("Your view 2");
    await click(removes[0]!);
    expect(labels()).toEqual(["Your own view", "Your view 2"]);
    expect(fields().map((field) => field.value)).toEqual(["First.", "Third."]);
    expect(document.activeElement).toBe(fields()[0]);
  });

  it("back from signing in, the page opens the same place's dig box from its address alone, and puts focus in it", async () => {
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}?dig=p-service`);
    await mount(debate());
    const boxes = [...host!.querySelectorAll("[data-public-dig]")];
    expect(boxes).toHaveLength(1);
    // The address opens that path in the panel (and no other place), so its box can open.
    expect(panel().getAttribute("data-public-panel")).toBe("path");
    expect(panel().querySelector("h2")!.textContent).toContain("Better service first");
    expect(document.activeElement).toBe(boxes[0]!.querySelector(".m4DigBriefStatus"));
    // An open point's box too.
    await act(async () => root?.unmount());
    host?.remove();
    window.history.replaceState(null, "", `/public/debate/${PUBLIC_REF}?dig=w`);
    await mount(debate());
    expect(panel().getAttribute("data-public-panel")).toBe("open");
    expect(host!.querySelectorAll("[data-public-dig]")).toHaveLength(1);
  });
});

describe("the map's dig flow on a public page (owner screen review, 3 Nov)", () => {
  // The redesign: an open path's own "Dig here" sits in its right column (where to dig from here), after the left column,
  // which holds the dig's own paths with theirs; the first path's own box is the first in that column.
  const firstOpen = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>("[data-public-path-dig] [data-public-dig-open]")!;
  const withChips = (): PublicDebate => ({ ...debate(), dig_suggestions: PUBLIC_DIG_SUGGESTIONS } as unknown as PublicDebate);

  it("public-f11: Free has no Thorough and no mode word; a paid plan starts on Quick look and sends Thorough when chosen", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await openRows();
    await click(firstOpen());
    expect(buttons(V4["v4.digMode.thorough"]!)).toEqual([]);
    await act(async () => root?.unmount());
    host?.remove();
    lane.planTier = "premium";
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const quick = buttons(V4["v4.digMode.quick"]!)[0]!;
    expect(quick.getAttribute("aria-pressed")).toBe("true");
    expect(text()).toContain(V4["v4.panel.modeHint.quick"]);
    await click(buttons(V4["v4.digMode.thorough"]!)[0]!);
    expect(text()).toContain(V4["v4.panel.modeHint.thorough"]);
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    expect(notes()!.textContent).toContain(V4["v4.digMode.thorough"]);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![1]).toBe("thorough");
    expect(lane.submit.mock.calls[0]![3]).toMatchObject({ mode: "thorough" });
  });

  it("public-f11: no share is shown while the room read has none for this dig, never a new question's; with one, the box says it, Free by the month", async () => {
    lane.planTier = "premium";
    lane.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", start_share_percent: 10 };
    await mount(debate());
    await openRows();
    await click(firstOpen());
    expect(host!.querySelector("[data-public-dig] .m4DigPeriod")).toBeNull();
    expect(text()).not.toContain("10%");
    await act(async () => root?.unmount());
    host?.remove();
    lane.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", dig_share_percent: 5 };
    await mount(debate());
    await openRows();
    await click(firstOpen());
    // journey-f8 / public-d3 A: the share on the button, the period once by the switch (read-f19: the server's window).
    // The owner's answer to question 34 (5 Nov, A, and its follow-up): every reader of a public page sees the period alone;
    // only the person's own map adds "· you can still finish your report".
    expect(host!.querySelector("[data-public-dig] .m4DigPeriod")!.textContent).toBe(`up to 5% ${V4["v4.public.dig.period.PERSON_DAY"]}`);
    expect(text()).not.toContain(V4["v4.dig.period.PERSON_DAY"]);
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    expect(notes()!.textContent).toContain("up to 5% of today");
    await click(buttons(V4["v4.dig.undo"]!)[0]!);
    await act(async () => root?.unmount());
    host?.remove();
    lane.planTier = "free";
    lane.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "FREE", dig_share_percent: 5 };
    await mount(debate());
    await openRows();
    await click(firstOpen());
    expect(host!.querySelector("[data-public-dig] .m4DigPeriod")!.textContent).toBe("up to 5% of this month");
    expect(text()).not.toContain("you can still finish your report");
    // public-f14: the site's one note names the share's own window, so on Free it says the month too, never "of today".
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    expect(notes()!.textContent).toContain("up to 5% of this month");
    expect(notes()!.textContent).not.toContain("of today");
  });

  it("with a typical share in the room read, the box says the typical line in the share's place, without the map's report words", async () => {
    lane.planTier = "premium";
    lane.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", dig_share_percent: 5,
      dig_typical_share: { month_permille: 4, month_high_permille: 7, day_permille: 36, day_high_permille: 63 } };
    await mount(debate());
    await openRows();
    await click(firstOpen());
    expect(host!.querySelector("[data-public-dig] .m4DigPeriod")!.textContent).toBe("Usually about 0.4% of this month (3.6% of today), rarely more than 0.7%.");
  });

  it("a first estimate for its kind: the dig's range of the month, without the map's report words", async () => {
    lane.planTier = "premium";
    lane.room = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PLUS", dig_share_percent: 5,
      dig_typical_share: { month_permille: 4, month_low_permille: 3, month_high_permille: 9, basis: "FIRST" } };
    await mount(debate());
    await openRows();
    await click(firstOpen());
    expect(host!.querySelector("[data-public-dig] .m4DigPeriod")!.textContent)
      .toBe("This dig will use between 0.3% and 0.9% of your month. It is a first estimate for this kind of dig.");
  });

  it("journey-f20: before the person's own words go on the public page, one grey line says so", async () => {
    await mount(debate());
    await openRows();
    await click(firstOpen());
    const line = host!.querySelector("[data-public-will-be]")!;
    expect(line.textContent).toBe("This will be public.");
    expect(host!.querySelector<HTMLTextAreaElement>(VIEW)!.getAttribute("aria-describedby")).toBe(line.id);
  });

  it("public-d2 A: the path's own suggestions as chips, \"Or write your own\" folded; a tapped chip goes first into the dig", async () => {
    vi.useFakeTimers();
    await mount(withChips());
    await openRows();
    await click(firstOpen());
    const box = host!.querySelector("[data-public-dig]")!;
    const chips = [...box.querySelectorAll<HTMLButtonElement>(".pd-chip")];
    expect(chips.map((chip) => chip.querySelector("span")!.textContent)).toEqual([
      "Do free fares work the same way in small towns?", "Did any city see many drivers switch for good after fares went free?"
    ]);
    for (const chip of chips) expect(chip.querySelector("[data-ai-generated=true]")).not.toBeNull();
    // Focus goes to the brief's first line; the person's own box is folded until tapped.
    expect(document.activeElement).toBe(box.querySelector(".m4DigBriefStatus"));
    expect(box.querySelector(VIEW)).toBeNull();
    await click(chips[1]!);
    expect(chips[1]!.getAttribute("aria-pressed")).toBe("true");
    await click(buttons(V4["v4.public.dig.writeOwn"]!)[0]!);
    const field = box.querySelector<HTMLTextAreaElement>(VIEW)!;
    expect(document.activeElement).toBe(field);
    await write(field, "Mine.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![3]).toEqual({ public_ref: PUBLIC_REF, places: ["path:p-fares"], mode: "quick", picks: [
      { kind: "CONTRADICTING", suggestion_id: "pub-fares-drivers", place: "path:p-fares", text: "Did any city see many drivers switch for good after fares went free?" },
      { kind: "OWN_VIEW", suggestion_id: null, place: "path:p-fares", text: "Mine." }
    ] });
    // The card's title is the first pick, the AIs' words marked as theirs.
    const title = host!.querySelector("[data-public-dig-card] [data-public-dig-first]")!;
    expect(title.textContent).toContain("Did any city see many drivers switch");
    expect(title.closest("[data-ai-generated=true]")).not.toBeNull();
  });

  it("public-d2 A: a chip someone has dug near says so, with its day, and opens that dig's result on the page instead", async () => {
    await mount(withChips());
    await openRows();
    await click(firstOpen());
    const dug = host!.querySelector<HTMLButtonElement>("[data-public-chip-dug]")!;
    expect(dug.textContent).toContain("Someone dug near here on 28 Oct");
    expect(dug.hasAttribute("aria-pressed")).toBe(false);
    await click(dug);
    const result = document.getElementById(`public-dig-${PUBLIC_UPDATE_REF}`)!;
    expect(result.classList.contains("v4Highlight")).toBe(true);
    expect(document.activeElement).toBe(result);
    expect(lane.submit).not.toHaveBeenCalled();
  });

  it("public-d2 A: the card reads the dig again when the person comes back, then shows both stops and the page's change, new words underlined", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(host!.querySelector("[data-public-dig-card]")!.getAttribute("data-public-dig-card")).toBe("RUNNING");
    const outcomeLine = host!.querySelector("[data-public-dig-card] [data-public-dig-outcome]");
    expect(outcomeLine).not.toBeNull();
    // Nothing moves while the person stays: the card is read again only when they come back to the page.
    lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
    const before = debate().contributions![0]!.line;
    const after = `${before} Rural lines too.`;
    lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, state: "ON_THE_PAGE", rewrite: { line: after, summary: "s", fate: "PARTLY_HELD", what_changed: ["x"] } } }));
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await flush();
    expect(lane.readRun).not.toHaveBeenCalled();
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    const card = host!.querySelector("[data-public-dig-card]")!;
    expect(card.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
    // Settled: nothing on the card moves any more (the beam was only for the running dig).
    expect(card.querySelector(".beam")).toBeNull();
    // Settled: no waiting card any more, the stops and the outcome as before.
    expect(card.querySelector("[data-wait-block]")).toBeNull();
    expect([...card.querySelectorAll("[data-public-dig-stop]")].map((stop) => stop.getAttribute("data-reached"))).toEqual(["true", "true"]);
    expect(card.textContent).toContain(V4["v4.public.digCard.onPage"]);
    // The same status line, kept in place from running to the outcome, now holds it.
    expect(card.querySelector("[data-public-dig-outcome]")).toBe(outcomeLine);
    expect(outcomeLine!.textContent).toContain(V4["v4.public.digCard.onPage"]);
    expect([...card.querySelectorAll("ins")].map((mark) => mark.textContent)).toEqual(["Rural lines too."]);
    // On this page now: "Open it" goes, as the dig's own address would only bring the person back here.
    expect(card.querySelector("[data-public-dig-open-it]")).toBeNull();
    await click([...card.querySelectorAll("button")].find((one) => one.textContent === V4["v4.public.digCard.seeOnPage"])!);
    expect(lane.readPage).toHaveBeenCalled();
    expect(document.getElementById("public-path-root-p-fares")!.classList.contains("v4Highlight")).toBe(true);
  });

  describe("the second stop, for a dig that was checked and for one that needed no check", () => {
    /** The card's stops as a person reads them, and as a screen reader reads them out. */
    const stops = (card: Element) => [...card.querySelectorAll<HTMLElement>("[data-public-dig-stop]")].map((stop) => {
      // What only a screen reader reads (the "sr" text) is left out of what is shown.
      const heard = [...stop.querySelectorAll(".sr")].map((part) => part.textContent ?? "").join("");
      return { reached: stop.getAttribute("data-reached"), shown: (stop.textContent ?? "").replace(heard, ""), read: stop.textContent };
    });
    const startDig = async (): Promise<Element> => {
      vi.useFakeTimers();
      await mount(debate());
      await openRows();
      await click(firstOpen());
      await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
      await click(startButtons()[0]!);
      await undoRunsOut();
      return host!.querySelector("[data-public-dig-card]")!;
    };
    const comesBack = async (): Promise<void> => {
      await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
      await flush();
    };
    const settledOnPage = (): void => {
      lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
      const line = debate().contributions![0]!.line;
      lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, state: "ON_THE_PAGE", rewrite: { line: `${line} Rural lines too.`, summary: "s", fate: "PARTLY_HELD", what_changed: ["x"] } } }));
    };

    it("a checked dig: \"Checked\", not yet while it runs and done once it is on the page, word for word as before", async () => {
      expect(stops(await startDig())).toEqual([
        { reached: "false", shown: "Dig done", read: "Dig done · not yet" }, { reached: "false", shown: "Checked", read: "Checked · not yet" }]);
      settledOnPage();
      lane.readOwnDigCheck = vi.fn(async () => ({ ...digCheckNothingNewReadOf("2026-11-05T08:00:00.000Z"),
        rounds: [{ round: 1, verdict: "ALLOWED", reason: null, recorded_at: "2026-11-05T08:00:00.000Z" }] }));
      await comesBack();
      const card = host!.querySelector("[data-public-dig-card]")!;
      expect(card.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
      expect(lane.readOwnDigCheck).toHaveBeenCalledWith("99999999-9999-4999-8999-999999999999");
      expect(stops(card)).toEqual([{ reached: "true", shown: "Dig done", read: "Dig done · done" }, { reached: "true", shown: "Checked", read: "Checked · done" }]);
      expect(card.querySelector("[data-public-dig-no-check]")).toBeNull();
      expect(card.textContent).not.toContain(V4["v4.public.digCard.stopNoCheck"]);
    });

    it("a dig that needed no check: \"No check needed\" once the server says so, read out as it is shown; the outcome as for any dig", async () => {
      // While it runs nothing can say yet whether a check will be needed (the dig may still read a web page): the stops are as for any dig.
      expect(stops(await startDig())).toEqual([
        { reached: "false", shown: "Dig done", read: "Dig done · not yet" }, { reached: "false", shown: "Checked", read: "Checked · not yet" }]);
      settledOnPage();
      lane.readOwnDigCheck = vi.fn(async () => digCheckNothingNewReadOf("2026-11-05T08:00:00.000Z"));
      await comesBack();
      const card = host!.querySelector("[data-public-dig-card]")!;
      expect(card.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
      expect(V4["v4.public.digCard.stopNoCheck"]).toBe("No check needed");
      expect(stops(card)).toEqual([{ reached: "true", shown: "Dig done", read: "Dig done · done" }, { reached: "true", shown: "No check needed", read: "No check needed" }]);
      expect(card.querySelector("[data-public-dig-no-check]")).not.toBeNull();
      expect(card.textContent).not.toContain(V4["v4.public.digCard.stopChecked"]);
      expect(card.querySelector("[data-public-dig-outcome]")!.textContent).toContain(V4["v4.public.digCard.onPage"]);
      expect([...card.querySelectorAll("ins")].map((mark) => mark.textContent)).toEqual(["Rural lines too."]);
    });

    it("a check read that fails holds back only the second stop: the outcome and \"Dig done\" show at once; coming back reads the check again", async () => {
      await startDig();
      settledOnPage();
      lane.readOwnDigCheck = vi.fn(async () => { throw new ContractHttpError("SERVER_FAILURE", 503, "UNAVAILABLE", "UNAVAILABLE"); });
      await comesBack();
      let card = host!.querySelector("[data-public-dig-card]")!;
      expect(card.getAttribute("data-public-dig-card")).toBe("ON_THE_PAGE");
      expect(card.querySelector("[data-public-dig-outcome]")!.textContent).toContain(V4["v4.public.digCard.onPage"]);
      expect(stops(card)).toEqual([{ reached: "true", shown: "Dig done", read: "Dig done · done" }]);
      lane.readOwnDigCheck = vi.fn(async () => digCheckNothingNewReadOf("2026-11-05T08:00:00.000Z"));
      await comesBack();
      card = host!.querySelector("[data-public-dig-card]")!;
      expect(stops(card)).toEqual([{ reached: "true", shown: "Dig done", read: "Dig done · done" }, { reached: "true", shown: "No check needed", read: "No check needed" }]);
    });
  });

  const SAME_LINE = { state: "ON_THE_PAGE", rewrite: { line: "SAME", summary: "s", fate: "PARTLY_HELD", what_changed: [] } };
  const ONE_COMPANY = { one_company: true } as const;
  const ONE_COMPANY_ANSWER = { main_answer_update: { ...debate().main_answer_update!, one_company: true } } as const;
  it.each([
    [SAME_LINE, "CONFIRMED", "Confirmed: the answer holds."],
    [SAME_LINE, "CONFIRMED", "The dig didn't change this path.", ONE_COMPANY],
    [SAME_LINE, "CONFIRMED", "The dig didn't change this path.", ONE_COMPANY_ANSWER],
    [{ state: "KEPT_PRIVATE" }, "KEPT_PRIVATE", "Kept with you: the public page is unchanged."],
    [{ state: "CHECKING" }, "CHECKING", "An AI is checking this before it can change the public page."]
  ])("public-d2 A: %o reads as %s: %s", async (contribution, kind, words, facts: Partial<PublicDebate> = {}) => {
    vi.useFakeTimers();
    const line = debate().contributions![0]!.line;
    lane.readRun = vi.fn(async () => ({ state: "SETTLED", hold_until: null }));
    lane.readRunAnswer = vi.fn(async () => ({ contribution: { public_ref: PUBLIC_REF, ...contribution, ...("rewrite" in contribution ? { rewrite: { ...contribution.rewrite, line } } : {}) } }));
    await mount({ ...debate(), ...facts });
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Mine.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    const card = host!.querySelector("[data-public-dig-card]")!;
    expect(card.getAttribute("data-public-dig-card")).toBe(kind);
    expect(card.textContent).toContain(words);
    if ("one_company" in facts || "main_answer_update" in facts) expect(card.textContent).not.toContain("holds");
    expect(card.querySelector("[role=alert]")).toBeNull();
    // "Open it" leads to the dig's own page only where the dig is not on this page.
    expect(card.querySelector("[data-public-dig-open-it]") === null).toBe(kind === "CONFIRMED");
  });
});

describe("Write a report", () => {
  const press = (): HTMLButtonElement => buttons(V4["v4.public.report.write"]!)[0]!;
  // Before any report, the button writes one (a current report offers only "Read the report").
  const debate = (at = 0): PublicDebate => noReport(at);
  const card = (): Element | null => host!.querySelector("[data-public-report-writing]");
  const readyLine = (): HTMLElement => host!.querySelector<HTMLElement>("[data-public-report-ready]")!;
  const WRITTEN = PublicDebateSchema.parse(seedPublicDebates()[0]).reports![0]!;
  const withVersion = (page: PublicDebate, version: number): PublicDebate => ({ ...page, reports: [...(page.reports ?? []), { ...WRITTEN, report_version: version }] });
  /** Time goes by in five-second slices, each its own act, so the page draws between checks as a browser would. */
  const advance = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 5_000) {
      await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(5_000, left)); });
      await flush();
    }
  };

  it("says it uses the quota and the name is only a reference; the button says it is starting while the press is sent", async () => {
    let answer: (value: unknown) => void = () => undefined;
    lane.writePublicReport = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    await mount(debate());
    expect(text()).toContain("This uses your quota. Your name shows only as a reference.");
    await click(press());
    const starting = buttons(V4["v4.ask.starting"]!)[0]!;
    // ACCESS-3: it stays focusable while it says it is starting; a second press sends nothing more.
    expect(starting.getAttribute("aria-disabled")).toBe("true");
    expect(starting.getAttribute("aria-busy")).toBe("true");
    await click(starting);
    expect(lane.writePublicReport).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    await act(async () => { answer({ state: "WRITING", report_version: 2 }); });
    await flush();
    expect(buttons(V4["v4.ask.starting"]!)).toEqual([]);
    expect(card()).not.toBeNull();
  });

  it("202: a card under the report button says it is being written and the person can leave; when it arrives the page reads itself again and says so once", async () => {
    vi.useFakeTimers();
    const page = debate();
    await mount(page);
    await click(press());
    expect(lane.writePublicReport).toHaveBeenCalledWith(PUBLIC_REF);
    // The card stands in the report button's place at the top of the page.
    expect(host!.querySelector("[data-public-report-bar]")!.contains(card())).toBe(true);
    // ACCESS-3: the button went, so focus moves to the card (report-f16's rule, as on the map), never to the page's body.
    expect(document.activeElement).toBe(card());
    expect(card()!.textContent).toContain(V4["v4.state.BEING_WRITTEN"]);
    expect(card()!.textContent).toMatch(/Started \d/u);
    expect(card()!.textContent).toContain(V4["v4.wait.leave"]);
    // No time is promised that nobody measured.
    expect(card()!.textContent).not.toMatch(/minute/u);
    expect(buttons(V4["v4.public.report.write"]!)).toEqual([]);
    // The status region for the ready line is there from the start, empty, so the line is read out once when it comes.
    expect(readyLine().getAttribute("role")).toBe("status");
    expect(readyLine().textContent).toBe("");
    // One check at once, then every 15 seconds at first; nothing is refreshed while the version is not there.
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(1);
    expect(lane.readPublicDebate).toHaveBeenCalledWith(PUBLIC_REF);
    await advance(15_000);
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(2);
    expect(lane.readPage).not.toHaveBeenCalled();
    // The version arrives: the page reads itself again, the card goes and the ready line shows once, with the shared highlight.
    lane.readPublicDebate = vi.fn(async () => withVersion(page, 2));
    await advance(15_000);
    expect(lane.readPage).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(readyLine().textContent).toBe(V4["v4.ready.report"]);
    expect(readyLine().classList.contains("v4Highlight")).toBe(true);
    // The wave-2 checks: the card held focus and went, so focus goes on to the report button's place, without scrolling the page: never to
    // the page's body, nor to the ready line, a status region that would be read twice. The button leads to the report from here on, also
    // while the page holds its new version for someone writing.
    const read = host!.querySelector("a[data-public-report-read]");
    expect(document.activeElement).toBe(read);
    expect(readyLine().hasAttribute("tabindex")).toBe(false);
    // The page read again shows the new report: the button reads "Read the report", and offers no other.
    await act(async () => root!.render(overview(withVersion(page, 2), true)));
    expect(host!.querySelector("a[data-public-report-read]")!.textContent).toBe(V4["v4.reportButton.read"]);
    expect(document.activeElement).toBe(host!.querySelector("a[data-public-report-read]"));
    expect(buttons(V4["v4.public.report.write"]!)).toEqual([]);
    expect(readyLine().textContent).toBe(V4["v4.ready.report"]);
    // No more checks once it is there.
    await advance(120_000);
    expect(lane.readPublicDebate).toHaveBeenCalledTimes(1);
    expect(lane.readPage).toHaveBeenCalledTimes(1);
  });

  it("the wave-2 checks (P1 / W2L-2): focus goes on without scrolling, and a click on plain text since the press means focus stays where the person put it", async () => {
    vi.useFakeTimers();
    const page = debate();
    await mount(page);
    await click(press());
    expect(document.activeElement).toBe(card());
    // The person clicks on the debate's text higher up: the card loses focus to the page itself (nothing next).
    await act(async () => { card()!.blur(); });
    expect(document.activeElement).toBe(document.body);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    lane.readPublicDebate = vi.fn(async () => withVersion(page, 2));
    await advance(15_000);
    expect(card()).toBeNull();
    expect(readyLine().textContent).toBe(V4["v4.ready.report"]);
    // The card no longer held focus, so nothing is moved (journey-f17: focus kept where it was).
    expect(document.activeElement).toBe(document.body);
    expect(focus).not.toHaveBeenCalled();
    focus.mockRestore();
  });

  it("the wave-2 checks (P1): when the card held focus, the hand-off to the report button does not scroll the page", async () => {
    vi.useFakeTimers();
    const page = debate();
    await mount(page);
    await click(press());
    expect(document.activeElement).toBe(card());
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    lane.readPublicDebate = vi.fn(async () => withVersion(page, 2));
    await advance(15_000);
    expect(document.activeElement).toBe(host!.querySelector("a[data-public-report-read]"));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    focus.mockRestore();
  });

  it("the checks slow down over time and pause while the tab is hidden; after ten minutes the card says it is taking longer and keeps checking, with Check again", async () => {
    vi.useFakeTimers();
    await mount(debate());
    await click(press());
    const reads = (): number => lane.readPublicDebate.mock.calls.length;
    // The first two minutes: every 15 seconds (the check at once, then one every 15 seconds).
    await advance(60_000);
    expect(reads()).toBe(5);
    // From two minutes on, every 30 seconds: fewer checks in a minute than at first, and never two reads in a row when the pace changes.
    await advance(2 * 60_000);
    // 1:15, 1:30, 1:45 and 2:00, then 2:30 and 3:00: the pace changed at two minutes with no extra read.
    expect(reads()).toBe(11);
    const atThree = reads();
    await advance(60_000);
    expect(reads() - atThree).toBe(2);
    // Hidden: nothing is checked; shown again: one check at once.
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    const hiddenAt = reads();
    await advance(3 * 60_000);
    expect(reads()).toBe(hiddenAt);
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await flush();
    expect(reads()).toBe(hiddenAt + 1);
    // Ten minutes after the press the card says so, with "Check again"; nothing is said to have failed, and never that the
    // report is still being written, which the page cannot know (report-f8): "This is taking longer than usual. We keep checking."
    expect(card()!.textContent).not.toContain(V4["v4.investigation.slow"]);
    await advance(3 * 60_000 + 1_000);
    expect(card()!.textContent).toContain(V4["v4.investigation.slow"]);
    expect(card()!.textContent).not.toContain(V4["v4.wait.longer"]);
    const again = buttons(V4["v4.investigation.checkAgain"]!)[0]!;
    expect(again).toBeTruthy();
    // It keeps checking slowly, once a minute, as it says.
    const atTen = reads();
    await advance(10 * 60_000);
    expect(reads() - atTen).toBeGreaterThanOrEqual(9);
    expect(reads() - atTen).toBeLessThanOrEqual(11);
    // "Check again" asks once more at once; still not there, the card stays as it is.
    const before = reads();
    await click(again);
    expect(reads()).toBe(before + 1);
    expect(card()!.textContent).toContain(V4["v4.investigation.slow"]);
    expect(host!.querySelector("[data-public-report-failed]")).toBeNull();
    visibility.mockRestore();
  });

  it("a report the server says could not be written says so, and offers to write it again", async () => {
    vi.useFakeTimers();
    const page = debate();
    await mount(page);
    await click(press());
    // The server's optional `report_writing` (not in today's contract) says the version failed.
    lane.readPublicDebate = vi.fn(async () => ({ ...page, report_writing: { report_version: 2, state: "FAILED" } }));
    await advance(15_000);
    expect(card()).toBeNull();
    const failed = host!.querySelector("[data-public-report-failed]")!;
    expect(failed.textContent).toBe(V4["v4.investigation.failed"]);
    expect(failed.getAttribute("role")).toBe("alert");
    expect(lane.readPage).not.toHaveBeenCalled();
    // The wave-2 checks: the card held focus and went, so focus goes on to "Write it again", never to the page's body.
    expect(document.activeElement).toBe(buttons(V4["v4.investigation.writeAgain"]!)[0]);
    lane.writePublicReport = vi.fn(async () => ({ state: "WRITING", report_version: 3 }));
    await click(buttons(V4["v4.investigation.writeAgain"]!)[0]!);
    expect(lane.writePublicReport).toHaveBeenCalledTimes(1);
    expect(card()).not.toBeNull();
    expect(host!.querySelector("[data-public-report-failed]")).toBeNull();
  });

  // Migration 0206: the person who pressed is told why the page's check kept their report off it, from their own read; nobody else is.
  it("a report the page's check kept off: the card goes, and the presser is told why, that it was automated, and how to ask for a review", async () => {
    vi.useFakeTimers();
    const page = debate();
    await mount(page);
    await click(press());
    expect(card()).not.toBeNull();
    lane.readOwnPublicDebate = vi.fn(async (): Promise<unknown> => ({ run_id: null,
      kept_off_reports: [{ report_version: 2, refusal: { grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" } }] }));
    await advance(15_000);
    expect(card()).toBeNull();
    const note = host!.querySelector("[data-public-report-kept-off]")!;
    expect(note.getAttribute("role")).toBe("alert");
    expect(note.querySelector("[data-refusal-why]")!.textContent)
      .toBe("Your report, number 2, was not put on this page: the check refused it, or could not confirm it may be public, because of details that could identify a person. The page is unchanged.");
    expect([...note.querySelectorAll("[data-refusal-facts] p")].map((line) => line.textContent)).toEqual([V4["v4.makePublic.refused.automated"], V4["v4.makePublic.refused.appeal"]]);
    expect(host!.querySelector("[data-public-report-failed]")).toBeNull();
    expect(document.activeElement).toBe(buttons(V4["v4.investigation.writeAgain"]!)[0]);
    expect(lane.readPage).not.toHaveBeenCalled();
  });

  it("after a reload, the person's own newest report kept off the page says why; an older one, behind a newer report the page shows, says nothing", async () => {
    keptOffReports = [{ report_version: 1 }];
    await mount(debate());
    expect(host!.querySelector("[data-public-report-kept-off] [data-refusal-why]")!.textContent)
      .toBe("Your report, number 1, was not put on this page: it did not pass the check. The page is unchanged.");
    await act(async () => root?.unmount());
    host?.remove();
    await mount(withVersion(debate(), 2));
    expect(host!.querySelector("[data-public-report-kept-off]")).toBeNull();
  });

  it("the person's own report whose writers all failed on our side reads calmly: tried again, or with the team; never once a newer report shows", async () => {
    lateReports = [{ report_version: 1, late: "RETRYING" }];
    await mount(noReport());
    const note = host!.querySelector("[data-public-report-late]")!;
    expect([note.getAttribute("data-public-report-late"), note.textContent])
      .toEqual(["RETRYING", "Your report is taking longer than usual. We are still working on it, and nothing is lost. This page fills in by itself."]);
    expect(host!.querySelector("[data-public-report-failed]")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    lateReports = [{ report_version: 1, late: "WITH_THE_TEAM" }];
    await mount(noReport());
    expect(host!.querySelector("[data-public-report-late]")!.textContent)
      .toBe("Your report is taking longer than usual. Our team is looking into it, and nothing is lost. You can also write it again now.");
    await act(async () => root?.unmount());
    host?.remove();
    await mount(withVersion(debate(), 2));
    expect(host!.querySelector("[data-public-report-late]")).toBeNull();
  });

  it.each([
    ["the API says there is no such public debate: the page reads itself again, which says why", "NOT_FOUND", 404, "DEBATE_NOT_FOUND", 1],
    ["a 404 that is not said of the debate", "NOT_FOUND", 404, "RUN_NOT_FOUND", 0],
    ["the API cannot answer for the moment", "SERVER_FAILURE", 503, "SERVICE_BUSY", 0]
  ] as const)("a press refused: %s", async (_name, code, status, serverCode, reads) => {
    lane.writePublicReport = vi.fn(async () => { throw new ContractHttpError(code, status, `${serverCode}: x`, serverCode); });
    await mount(debate());
    await click(press());
    expect(text()).toContain(V4["v4.public.report.failed"]!);
    expect(lane.readPage).toHaveBeenCalledTimes(reads);
  });

  it("a check that fails on a lost connection after a sign-out in another tab is tried again: the page's read needs no session", async () => {
    vi.useFakeTimers();
    let signedIn: ReturnType<typeof holdSessionCookies> | null = holdSessionCookies();
    try {
      const page = debate();
      await mount(page);
      await click(press());
      expect(lane.readPublicDebate).toHaveBeenCalledTimes(1);
      signedIn.drop(); signedIn = null;
      lane.readPublicDebate = vi.fn(async () => { throw new Error("OFFLINE"); });
      await advance(15_000);
      expect(lane.readPublicDebate, "the check that fails").toHaveBeenCalledTimes(1);
      await advance(WAIT_AFTER_FAILURE_MS);
      expect(lane.readPublicDebate, "tried again").toHaveBeenCalledTimes(2);
      lane.readPublicDebate = vi.fn(async () => withVersion(page, 2));
      await advance(WAIT_AFTER_FAILURE_MS);
      expect(lane.readPage, "the report arrives without a press").toHaveBeenCalledTimes(1);
      expect(card()).toBeNull();
    } finally {
      signedIn?.drop();
    }
  });

  it("after a reload, only the server can say a report is being written: someone else's is not called yours when it arrives", async () => {
    vi.useFakeTimers();
    const page = debate();
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    await mount({ ...page, report_writing: { report_version: 2, state: "WRITING", started_at: startedAt } } as PublicDebate);
    expect(card()!.textContent).toContain(V4["v4.state.BEING_WRITTEN"]);
    expect(buttons(V4["v4.public.report.write"]!)).toEqual([]);
    lane.readPublicDebate = vi.fn(async () => withVersion(page, 2));
    await advance(15_000);
    expect(readyLine().textContent).toBe(V4["v4.public.report.ready"]);
    expect(readyLine().textContent).not.toContain("Your");
    // Without the server's word, a reloaded page knows of no report being written.
    await act(async () => root?.unmount());
    host?.remove();
    await mount(page);
    expect(card()).toBeNull();
    expect(press()).toBeTruthy();
  });

  it("W2L-4 (RC-3, the checks of the last fixes): Check again keeps its focus while it checks; a second press asks nothing more", async () => {
    vi.useFakeTimers();
    const page = debate();
    // A report the server says is being written, started eleven minutes ago: the card already says it is taking longer.
    const startedAt = new Date(Date.now() - 11 * 60_000).toISOString();
    await mount({ ...page, report_writing: { report_version: 2, state: "WRITING", started_at: startedAt } } as PublicDebate);
    await advance(5_000);
    const again = buttons(V4["v4.investigation.checkAgain"]!)[0]!;
    expect(again).toBeTruthy();
    const reads = (): number => lane.readPublicDebate.mock.calls.length;
    let answer: (value: PublicDebate) => void = () => undefined;
    lane.readPublicDebate = vi.fn(() => new Promise<PublicDebate>((resolve) => { answer = resolve; }));
    again.focus();
    await click(again);
    expect(reads()).toBe(1);
    // It keeps its focus while it checks: never natively disabled, but aria-disabled and aria-busy.
    expect(again.isConnected).toBe(true);
    expect(again.disabled).toBe(false);
    expect(again.getAttribute("aria-disabled")).toBe("true");
    expect(again.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(again);
    await click(again);
    expect(reads()).toBe(1);
    // Not there yet: the card stays as it is, the button can be pressed again, and focus is still on it.
    await act(async () => { answer(page); });
    await flush();
    expect(again.hasAttribute("aria-busy")).toBe(false);
    expect(again.hasAttribute("aria-disabled")).toBe(false);
    expect(document.activeElement).toBe(again);
  });

  it("the ten minutes and the slow-down are the record's own numbers, and no line promises a time", () => {
    const source = readFileSync(resolve(import.meta.dirname, "../../apps/ui/components/v4/V4PublicLane.tsx"), "utf8");
    expect(source).toMatch(/REPORT_LONGER_AFTER_MINUTES = 10;/u);
    for (const key of ["v4.public.report.ready", "v4.investigation.slow", "v4.investigation.failed", "v4.state.BEING_WRITTEN", "v4.wait.leave"]) {
      expect(V4[key], key).not.toMatch(/\d|minute|hour/u);
    }
  });

  it.each([
    ["PUBLIC_DEBATE_ONGOING", "Something is still being added to this debate. Try again when it is finished."],
    // Question 46 A (owner, 8 Nov): after the start step's 56h this shows only when the debate holds nothing at all.
    ["PUBLIC_DEBATE_NO_CARRIER", "There's nothing in this debate yet to write a report from."],
    ["PUBLIC_DEBATE_WAITS_FOR_RESET", "You've used what your plan allows for now. You can carry on once it resets."]
  ])("%s reads in plain words, and the button stays", async (error, words) => {
    lane.writePublicReport = vi.fn(async () => ({ error, message: error }));
    await mount(debate(1));
    await click(press());
    expect(host!.querySelector("[role=alert]")!.textContent).toBe(words);
    expect(press().disabled).toBe(false);
    expect(host!.textContent).not.toContain(error);
  });

  it("a 404 or a failure says only that it could not start", async () => {
    lane.writePublicReport = vi.fn(async () => { throw new ContractHttpError("NOT_FOUND", 404, "x", "DEBATE_NOT_FOUND"); });
    await mount(debate(1));
    expect(debate(1).public_ref).toBe(PUBLIC_REF_AUTHOR_GONE);
    await click(press());
    expect(host!.querySelector("[role=alert]")!.textContent).toBe(V4["v4.public.report.failed"]);
  });
});

/*
 * The owner's level ruling (5 Nov 2026, question 15 and the second round): a debate keeps the level it was asked at, and a
 * public page shows each debate at that level. The public read says it (`reading_level`, the start-step session's Task 75d;
 * not yet in this branch's contract, so these tests hand the page a read that carries it); one without it reads as Plain
 * words. A dig asked there is asked, and its share read, at the debate's level, never the visitor's own, so "up to N%"
 * agrees with what the dig is charged.
 */
describe("a public debate at its own reading level", () => {
  const atLevel = (level: string): PublicDebate => ({ ...debate(), reading_level: level }) as PublicDebate;
  // The redesign: an open path's own "Dig here" sits in its right column (where to dig from here), after the left column,
  // which holds the dig's own paths with theirs; the first path's own box is the first in that column.
  const firstOpen = (): HTMLButtonElement => host!.querySelector<HTMLButtonElement>("[data-public-path-dig] [data-public-dig-open]")!;
  // A point's open basis line (the start-step branch's question 27 A also gives Plain words a folded own-knowledge line, which
  // is not one: it sits inside its fold).
  // Since V 2026-12-13 it is what a point's teaser opens (.m4TzMore).
  const basisLines = (): number => host!.querySelectorAll("[data-public-found] [data-public-point] .m4TzMore > [data-public-basis]").length;

  it("a dig asked there is asked and priced at the debate's level, and its card opens the dig at that level", async () => {
    vi.useFakeTimers();
    await mount(atLevel("expert"));
    expect(lane.askLevels.length).toBeGreaterThan(0);
    expect(new Set(lane.askLevels)).toEqual(new Set(["expert"]));
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Rural towns differ.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    const card = host!.querySelector("[data-public-dig-card]")!;
    expect(card.querySelector("a")!.getAttribute("href")).toBe("/debates/99999999-9999-4999-8999-999999999999?level=expert");
  });

  it("a debate with no level of its own is asked at Plain words, whatever the visitor's account or the address holds", async () => {
    lane.accountLevel = "expert";
    window.history.replaceState(null, "", "/?level=background");
    await mount(debate());
    await flush();
    expect(new Set(lane.askLevels)).toEqual(new Set(["plain"]));
  });

  it("a link to a dig's own page carries only a level the debate names itself: with none, no level rides it", async () => {
    vi.useFakeTimers();
    lane.accountLevel = "expert";
    await mount(debate());
    await openRows();
    await click(firstOpen());
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Rural towns differ.");
    await click(startButtons()[0]!);
    await undoRunsOut();
    const card = host!.querySelector("[data-public-dig-card]")!;
    expect(card.querySelector("a")!.getAttribute("href")).toBe("/debates/99999999-9999-4999-8999-999999999999");
  });

  it("the points under a path show at the debate's level: Plain words leave out what Some background adds", async () => {
    await mount(debate());
    await openRows();
    expect(basisLines()).toBe(0);
    await act(async () => root?.unmount());
    host?.remove();
    await mount(atLevel("background"));
    await openRows();
    expect(basisLines()).toBeGreaterThan(0);
  });
});

/** Last in this file: that a read was refused is known for as long as the page is open. */
describe("a new version of the site while a closed dig box keeps its words", () => {
  it("nothing loads: they are there when the box is opened again; once they are deleted there, it does", async () => {
    vi.useFakeTimers();
    await mount(debate());
    const path = await openRows();
    await click(path.querySelector<HTMLElement>("[data-public-dig-open]")!);
    const own = buttons("Or write your own")[0];
    if (own !== undefined) await click(own);
    await write(host!.querySelector<HTMLTextAreaElement>(VIEW)!, "Night workers would gain most.");
    const cancel = (): Promise<void> => click(host!.querySelector<HTMLElement>("[data-dig-brief-cancel]") ?? buttons("Cancel")[0]!);
    await cancel();
    expect(host!.querySelector("[data-public-dig]")).toBeNull();
    // The words were typed before the page heard of the new version.
    const web = websiteServing({ code: NEW_CODE });
    const stop = watchForNewVersion();
    try {
      await act(async () => { announceNewerVersion("UNREADABLE"); });
      const looks = async (): Promise<void> => { for (let at = 0; at < 20; at += 1) await act(async () => { await vi.advanceTimersByTimeAsync(WAITING_LOOK_MS); }); };
      await looks();
      expect(web.loads()).toBe(0);
      await click(panel().querySelector<HTMLElement>("[data-public-dig-open]")!);
      const field = host!.querySelector<HTMLTextAreaElement>(VIEW)!;
      expect(field.value).toBe("Night workers would gain most.");
      await act(async () => { field.focus(); });
      await write(field, "");
      await cancel();
      (document.activeElement as HTMLElement | null)?.blur();
      await looks();
      expect(web.loads()).toBe(1);
    } finally {
      stop();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
      (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    }
  });
});
