// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * One debate page for everyone (the owner's design of 2 December): the public page's body is the map, for every reader. On a computer the
 * owner's tree with a side panel; on a phone the outline, with the panel under it and a way back up. A path a dig added shows what its dig found
 * under it, each with its own dig; the starred point offers its dig. The owner's own answer card says what would change the answer now, as the
 * public page's does.
 */
const lane = vi.hoisted(() => ({
  session: true as boolean,
  submit: vi.fn(),
  digBrief: vi.fn(async (): Promise<unknown> => ({ source: "NONE" })),
  phone: false
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => {
    if (!lane.session) throw new Error("no session");
  },
  contractClient: {
    digBrief: (...args: unknown[]) => lane.digBrief(...args),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    readRunAnswer: async () => { throw new Error("not settled"); },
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
import { resetDigUndo, DIG_UNDO_MS } from "../../apps/ui/lib/v4/digUndo.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { publicMapOf } from "../../apps/ui/lib/v4/publicMap.js";
import { PUBLIC_ADDED_PATH_UPDATE_REF, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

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

async function mount(page: PublicDebate): Promise<HTMLDivElement> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <PublicDebateOverview debate={page} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} lane={LANE} />
  ));
  await flush();
  return host;
}

beforeEach(() => {
  resetDigUndo();
  resetPublicDigs();
  lane.session = true;
  lane.phone = false;
  lane.submit = vi.fn(async () => ({ kind: "STARTED", runId: "99999999-9999-4999-8999-999999999999" }));
  lane.digBrief = vi.fn(async (): Promise<unknown> => ({ source: "NONE" }));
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
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ public_ref: PUBLIC_REF_HOMEWORK, dig_ref: PUBLIC_ADDED_PATH_UPDATE_REF,
      place: "path:f4100000-0000-4000-8000-0000000000c1" });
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
    expect(lane.digBrief.mock.calls[0]![0]).toEqual({ public_ref: PUBLIC_REF_HOMEWORK, place: at.slice("open:".length) });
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
  it("the owner's answer card says what would change the answer now, as the public page's does", async () => {
    const { map } = publicMapOf(homework());
    const markup = renderToStaticMarkup(
      <V4AnswerCard map={map} mainAnswer={null} answeredAt={null} folded={false} onUnfold={() => undefined} catalog={V4} locale="en" />
    );
    const card = document.createElement("div");
    card.innerHTML = markup;
    const line = card.querySelector("[data-answer-would-change]")!;
    expect(line.textContent).toBe(`${V4["v4.answerCard.wouldChange"]} Careful studies that find young children learn clearly more with homework.`);
    expect(line.querySelector("[data-ai-generated]")!.textContent).toBe("Careful studies that find young children learn clearly more with homework.");
    await mount(homework());
    expect(host!.querySelector("[data-public-answer] [data-answer-would-change]")).not.toBeNull();
  });
});
