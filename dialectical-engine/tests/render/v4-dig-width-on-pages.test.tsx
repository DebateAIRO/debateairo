// @vitest-environment jsdom

import { createRef } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnswerSchema, PublicDebateSchema, type Answer, type AnswerStory, type DigBriefRequest, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * How wide reaches both pages, and a narrower point is dug at its own place. On the owner's map the dig block passes the width choice and
 * Start with "one path for each candidate" sends the server-signed candidates as the dig's paths; on a public page the dig box does the same,
 * and the ask goes with them. A reply with no signed candidates offers one path only; a view written in the box takes the wider dig away.
 * A narrower point's brief and dig name the server's place for it. Every text is made up.
 */
const lane = vi.hoisted(() => ({
  submit: vi.fn(),
  digBrief: vi.fn(async (_request: unknown): Promise<unknown> => ({ source: "NONE" })),
  planTier: "premium" as "free" | "premium",
  room: null as Record<string, unknown> | null,
  roomQueries: [] as Record<string, unknown>[]
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => undefined,
  contractClient: {
    digBrief: (request: unknown) => lane.digBrief(request),
    // The room read for a dig on the public page (named by the page): the share of each number of paths.
    getAskRoom: async (query: Record<string, unknown>) => { lane.roomQueries.push(query); return lane.room; },
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    readRunAnswer: async () => { throw new Error("not settled"); },
    readPublicDebate: async () => { throw new Error("not read here"); },
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: lane.planTier, room: lane.room, submit: (...args: unknown[]) => lane.submit(...args), submitting: false, dialogs: null,
    flagsCrisis: () => false, ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { V4Panel } from "../../apps/ui/components/v4/V4Panel.js";
import { digFor, digHome, undugOpen } from "../../apps/ui/components/v4/V4MapTree.js";
import { digLinkOnMap } from "../../apps/ui/lib/v4/openNow.js";
import type { DigView } from "../../apps/ui/lib/v4/types.js";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import type { AskRoom } from "../../apps/ui/lib/billing/room.js";
import { briefPlaceOf } from "../../apps/ui/lib/v4/digBrief.js";
import { digBriefWideOf, digNamesItsBriefPlace } from "../../apps/ui/lib/v4/digBriefWide.js";
import { DIG_UNDO_MS, resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetDigKept } from "../../apps/ui/lib/v4/digKept.js";
import { freshTab } from "../support/v4-tab-kept.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import type { DigBriefChoice, DigTarget, V4Selection } from "../../apps/ui/lib/v4/types.js";
import { createSeed, STORY_CHANGE_TEXT } from "../../tools/v4-mock-api/seed.js";
import { DIG_RUNS, PATH_REWRITES, rootOpenNow } from "../../tools/v4-mock-api/rewrite-seed.js";
import { PUBLIC_REF_FOUR_DAY, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const catalog = v4English as Readonly<Record<string, string>>;
const publicCatalog = publicEnglish as Readonly<Record<string, string>>;
const LANE = { catalog, homeCatalog: {}, newDebateCatalog: {}, locale: "en", crisisCountryHint: null };
const noop = (): void => undefined;

const CANDIDATES = ["Small teams keep the fifth day", "Small teams lose it within a year", "It depends on who covers the phones"];
const BRIEF = { goal_question: "Does a shared fifth day last in teams of fewer than five people, and what follows if it does not?", candidates: CANDIDATES,
  done_when: "One outcome is shown the most likely.", already_found: [], questions: [], needs_facts: false, note_for_debaters: "Weigh the three outcomes.",
  note_per_candidate: "Argue how likely your path's outcome is, and what would follow from it." };
const signed = (place: string) => CANDIDATES.map((question, at) => ({ title: question, question, ref: `${place.replace(/[^a-z0-9]/gu, "")}${String(at)}.sig${String(at)}` }));
const pathsOf = (place: string) => ({ source: "DIG_PICKS", width: 3, chosen_by: "PERSON", paths: signed(place).map((path, at) =>
  ({ title: path.title, question: path.question, members: [{ candidate_no: at + 1 }], combine_ref: path.ref })) });
const ROOM = { room: "FITS", scope: null, resets_at: null, waiting_run_ref: null, plan_id: "PRO",
  start_step: { lists: "ON", widths: { options: [1, 3, 5], default: 3 } }, dig_share_percent: 3, dig_share_by_paths: [3, 7, 10, 14, 18] };

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); };
const click = async (target: Element | null): Promise<void> => {
  if (target === null) throw new Error("nothing to click");
  await act(async () => { (target as HTMLElement).click(); });
  await flush();
};
const q = <T extends Element = HTMLElement>(selector: string): T | null => host!.querySelector<T>(selector);
async function mountNode(node: React.ReactElement): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(node));
  await flush();
}
function type(field: HTMLTextAreaElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  resetDigKept();
  freshTab();
  resetDigUndo();
  resetPublicDigs();
  lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
  lane.digBrief = vi.fn(async (request: unknown) => ({ source: "AI", brief: BRIEF, candidate_paths: signed((request as DigBriefRequest).place) }));
  lane.planTier = "premium";
  lane.room = ROOM;
  lane.roomQueries = [];
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: noop, removeEventListener: noop }));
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

describe("the owner's map", () => {
  const seed = createSeed(fixture);
  const story = seed.story("aaaa1111-1111-4111-8111-111111111111", "READY", "2026-10-27T15:41:00.000Z") as AnswerStory;
  const base = AnswerSchema.parse({
    ...(seed.answer({ answerId: "aaaa1111-1111-4111-8111-111111111111", runRef: DIG_RUNS.root, question: "Nuclear or renewables?",
      askedAt: "2026-10-27T15:12:00.000Z", servedAt: "2026-10-27T15:40:00.000Z", web: "PAID" }) as Answer),
    path_rewrites: PATH_REWRITES[DIG_RUNS.root]!
  });
  const map = buildV4Map({ runId: DIG_RUNS.root, answer: AnswerSchema.parse({ ...base, open_now: rootOpenNow(base.residual_objections, STORY_CHANGE_TEXT) }), story });
  /** The panel as the debate page draws it, with the brief and How wide as V4DebateClient builds them. */
  const panelAt = async (selected: V4Selection, started: { target: DigTarget; choice: DigBriefChoice | undefined }[]): Promise<void> => {
    const wide = (target: DigTarget) => (digNamesItsBriefPlace(target)
      ? digBriefWideOf({ room: ROOM as unknown as AskRoom, picks: false, locale: "en", line: (share) => (share.percent === null ? null : `Up to ${String(share.percent)}% of today.`) })
      : undefined);
    await mountNode(<V4Panel map={map} digs={[]} selected={selected} readingLevel="plain" picked={new Set()} onTogglePick={noop} onSelect={noop} digMode="quick"
      onDigMode={noop} onDig={(target, choice) => started.push({ target, choice })} digBusy={false} headingRef={createRef<HTMLHeadingElement>()} catalog={catalog}
      locale="en" searchesWeb digBrief={(target) => { const place = briefPlaceOf(target); return place === null ? null : { parent_run_id: DIG_RUNS.root, place }; }}
      digBriefWide={wide} />);
    await click(q(".m4PanelDigBtn"));
    await flush();
  };

  it("a narrower point: its brief names the server's place, and Start with one path for each candidate sends the signed candidates", async () => {
    const started: { target: DigTarget; choice: DigBriefChoice | undefined }[] = [];
    await panelAt("open:s:n-renew", started);
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ parent_run_id: DIG_RUNS.root, place: "open:n-renew" });
    expect(q("[data-still-open-digs-path]")).toBeNull();
    expect(q("[data-dig-brief-wide]")!.textContent).toContain("Up to 10% of today.");
    await click(q("[data-dig-brief-wide-each]"));
    await click(q("[data-dig-brief-start]"));
    expect(started).toHaveLength(1);
    expect(started[0]!.target).toMatchObject({ kind: "open", questions: [{ id: "s:n-renew" }] });
    expect(started[0]!.choice!.paths).toEqual(pathsOf("open:n-renew"));
  });

  it("a dig of the narrower point hangs under its path on the map", () => {
    expect(digHome(map, { link: { parentRunId: DIG_RUNS.root, childRunId: "d9100000-0000-4000-8000-000000000001", openQuestionIds: ["open:n-renew"],
      questions: [], mode: "quick", startedAt: null }, state: "RUNNING", headline: null, counts: null }).path?.id).toBe("n-renew");
  });

  it("a narrower point being dug, and dug, shows so as any other open point: the way to its dig, no fresh dig of its own", async () => {
    const renew = map.paths.find((one) => one.id === "n-renew")!;
    const point = renew.open.find((question) => question.stillOpen !== undefined)!;
    const viewOf = (state: DigView["state"], questions: readonly string[]): DigView => {
      const link = { parentRunId: DIG_RUNS.root, childRunId: "d9200000-0000-4000-8000-000000000002", openQuestionIds: ["open:n-renew"], questions,
        mode: "quick" as const, startedAt: null };
      return { link: digLinkOnMap(link, map, state), state, headline: null, counts: null };
    };
    for (const dig of [viewOf("RUNNING", [point.text]), viewOf("RUNNING", []), viewOf("DONE", [point.text])]) {
      expect(digFor(point, [dig]), dig.state).toBe(dig);
      expect(undugOpen(renew.open, [dig]).map((question) => question.id)).not.toContain(point.id);
      await mountNode(<V4Panel map={map} digs={[dig]} selected="open:s:n-renew" readingLevel="plain" picked={new Set()} onTogglePick={noop} onSelect={noop}
        digMode="quick" onDigMode={noop} onDig={noop} digBusy={false} headingRef={createRef<HTMLHeadingElement>()} catalog={catalog} locale="en" />);
      expect(q("[data-still-open-dug]")!.textContent).toBe(catalog["v4.panel.dugAlready"]);
      expect([...host!.querySelectorAll("button")].some((button) => button.textContent?.includes(catalog["v4.panel.seeDig"]!))).toBe(true);
      // No fresh dig of its own while the panel offers no "Dig here too" (no choice handed): only the way to the dig.
      expect(q(".m4PanelDigBtn")).toBeNull();
      await act(async () => root?.unmount());
      host?.remove();
    }
    // A dig whose words are not known (read back after a reload) no longer covers it once done, when a newer point has the place.
    expect(digFor(point, [viewOf("DONE", [])])).toBeNull();
    // Another point's dig with the same place (an older one, by its words) does not cover this one.
    expect(digFor(point, [viewOf("RUNNING", ["Whether an older point held."])])).toBeNull();
  });

  it("a whole path: one path sends no paths; a reply with no signed candidates offers one path only", async () => {
    const started: { target: DigTarget; choice: DigBriefChoice | undefined }[] = [];
    await panelAt("path:n-smr", started);
    await click(q("[data-dig-brief-start]"));
    expect(started[0]!.choice).not.toHaveProperty("paths");
    await act(async () => root?.unmount());
    host?.remove();
    lane.digBrief = vi.fn(async () => ({ source: "AI", brief: BRIEF }));
    await panelAt("path:n-smr", started);
    expect(q("[data-dig-brief-wide-each]")).toBeNull();
    expect(q("[data-dig-brief-wide]")!.textContent).toBe(catalog["v4.digBrief.onePath"]);
  });
});

describe("a public page", () => {
  const fourDay = (): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === PUBLIC_REF_FOUR_DAY));
  const mountPage = async (): Promise<void> => {
    vi.useFakeTimers();
    await mountNode(<PublicDebateOverview debate={fourDay()} catalog={publicCatalog} storyCatalog={publicCatalog} storyLocale="en" locale="en"
      onDetails={noop} onRead={noop} lane={LANE} />);
  };
  const openStillOpenBox = async (): Promise<void> => {
    await click(q("[data-row='open:s:b1'], [data-row^='open:s:b1@']"));
    await click(q("[data-public-panel] [data-public-dig-open]"));
    await flush();
  };
  const undoRunsOut = async (): Promise<void> => { await act(async () => { vi.advanceTimersByTime(DIG_UNDO_MS); }); await flush(); };

  it("one path for each candidate: the ask goes with the signed candidates as its paths, at the narrower point's own place", async () => {
    await mountPage();
    await openStillOpenBox();
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ reads_words_ref: true, public_ref: PUBLIC_REF_FOUR_DAY, place: "open:b1", before_start_id: expect.any(String) });
    expect(q("[data-dig-brief-wide]")!.textContent).toContain("up to 10%");
    await click(q("[data-dig-brief-wide-each]"));
    await click(q("[data-dig-brief-start]"));
    await undoRunsOut();
    expect(lane.submit).toHaveBeenCalledTimes(1);
    const [line, , origin, parent, , , handOver] = lane.submit.mock.calls[0]!;
    expect(origin).toBe("dig");
    expect(parent).toEqual({ public_ref: PUBLIC_REF_FOUR_DAY, places: ["open:b1"], mode: "quick" });
    expect(handOver).toEqual({ questionLine: line, startPaths: pathsOf("open:b1"), ownWords: [], countedBefore: true,
      beforeStartId: (lane.digBrief.mock.calls[0]![0] as { before_start_id: string }).before_start_id });
    // The share came from a dig's room read named by the page, never a run of the person's.
    expect(lane.roomQueries.some((query) => query.dig_public_ref === PUBLIC_REF_FOUR_DAY && query.dig_parent === undefined)).toBe(true);
    // Its debaters are told what each path argues, in the brief's own words; the note that weighs them together does not go.
    expect(line).toContain(BRIEF.note_per_candidate);
    expect(line).not.toContain(BRIEF.note_for_debaters);
  });

  it("a narrower point being dug shows its dig under the point, as any other point's dig box does", async () => {
    await mountPage();
    await openStillOpenBox();
    await click(q("[data-dig-brief-start]"));
    await undoRunsOut();
    await flush();
    expect(q("[data-public-panel] [data-public-dig-card]")).not.toBeNull();
  });

  it("one path: the ask goes with no paths; the page alone is told that the brief was counted", async () => {
    await mountPage();
    await openStillOpenBox();
    await click(q("[data-dig-brief-start]"));
    await undoRunsOut();
    expect(lane.submit.mock.calls[0]![6]).toEqual({ questionLine: lane.submit.mock.calls[0]![0], ownWords: [], countedBefore: true,
      beforeStartId: (lane.digBrief.mock.calls[0]![0] as { before_start_id: string }).before_start_id });
    expect(lane.submit.mock.calls[0]![0]).toContain(BRIEF.note_for_debaters);
    expect(lane.submit.mock.calls[0]![0]).not.toContain(BRIEF.note_per_candidate);
  });

  it("a reply with no signed candidates offers one path only; a view written in the box takes the wider dig away", async () => {
    lane.digBrief = vi.fn(async () => ({ source: "AI", brief: BRIEF }));
    await mountPage();
    await openStillOpenBox();
    expect(q("[data-dig-brief-wide-each]")).toBeNull();
    await act(async () => root?.unmount());
    host?.remove();
    // Another person's page (this one's box would come back with the brief it has).
    resetDigKept();
    freshTab();
    lane.digBrief = vi.fn(async (request: unknown) => ({ source: "AI", brief: BRIEF, candidate_paths: signed((request as DigBriefRequest).place) }));
    await mountPage();
    await openStillOpenBox();
    expect(q<HTMLInputElement>("[data-dig-brief-wide-each]")!.disabled).toBe(false);
    await act(async () => { type(q<HTMLTextAreaElement>("[data-public-dig] textarea[aria-describedby$='-public']")!, "Small teams cover each other."); });
    await flush();
    expect(q<HTMLInputElement>("[data-dig-brief-wide-each]")!.disabled).toBe(true);
    expect(q("[data-dig-brief-wide-why]")!.textContent).toBe(catalog["v4.digBrief.perCandidateWithViews"]);
  });
});
