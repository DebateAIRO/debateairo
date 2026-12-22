// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PublicDebateSchema, type PublicDebate } from "../../packages/contract/src/index.js";

/*
 * The "checked on the web" mark on a public dig's points, as the page draws them: a point of a dig's path checked against a page it cites
 * wears what a first debate's checked point wears in its panel (the word "Sure", the line saying it rests on a page we looked up, and its
 * page folded into one "From …" line, a link with its short quote); a point only reasoned stays plain text. Both kinds of dig result (a
 * path a dig rewrote, a path a dig added), the computer's tree with its side panel and the phone's outline with the panel under it.
 * Made-up data only.
 */
const lane = vi.hoisted(() => ({ phone: false }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<Record<string, unknown>>(),
  validateSession: async () => undefined,
  contractClient: {
    digBrief: async () => ({ source: "NONE" }),
    readRun: async () => ({ state: "RUNNING", hold_until: null }),
    readRunAnswer: async () => { throw new Error("not settled"); },
    readPublicDebate: async () => { throw new Error("not read here"); },
    readReadingLevel: async () => ({ reading_level: "plain" }),
    saveReadingLevel: async () => ({ reading_level: "plain" })
  }
}));
vi.mock("@/lib/v4/useV4Ask", () => ({
  useV4Ask: () => ({ planTier: "free", room: null, submit: vi.fn(), submitting: false, dialogs: null, flagsCrisis: () => false,
    ensureConsent: async () => true, offerCrisisHelp: () => false })
}));

import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { resetDigUndo } from "../../apps/ui/lib/v4/digUndo.js";
import { resetPublicDigs } from "../../apps/ui/lib/v4/publicDig.js";
import { PUBLIC_REF_BIKES, PUBLIC_REF_HOMEWORK, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const messages = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/en/${name}.json`), "utf8")) as Record<string, string>;
const V4 = messages("v4");
const PUBLIC = messages("public");
const LANE = { catalog: V4, homeCatalog: {}, newDebateCatalog: {}, locale: "en", crisisCountryHint: null };
const seeded = (ref: string): PublicDebate => PublicDebateSchema.parse(seedPublicDebates().find((page) => page.public_ref === ref));

let root: Root | null = null;
let host: HTMLDivElement | null = null;
const flush = async (): Promise<void> => { await act(async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); }); };
const click = async (target: HTMLElement): Promise<void> => { await act(async () => { target.click(); }); await flush(); };
const panel = (): HTMLElement => host!.querySelector<HTMLElement>("[data-public-panel]")!;

async function mount(page: PublicDebate): Promise<void> {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(
    <PublicDebateOverview debate={page} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en" onDetails={() => undefined} onRead={() => undefined} lane={LANE} />
  ));
  await flush();
}

/** The dig's paths under a map path, on the computer's tree (by the card) or the phone's outline (by its row). */
const subsUnder = (pathId: string): HTMLElement[] => [...host!.querySelectorAll<HTMLElement>(`[data-row^='sub:'][data-row$='@path:${pathId}']`)];

/** What the open dig path's panel shows of each of its points: its words, and for a marked one its word, its line and its pages' links. */
function pointsShown(): Array<Readonly<{ text: string; mark: string | null; basis: string | null; links: string[] }>> {
  const list = panel().querySelector("[data-public-dig-points]")!;
  return [...list.children].map((child) => {
    const marked = child.hasAttribute("data-public-dig-point-checked");
    return {
      text: (marked ? child.querySelector("[data-ai-generated]")! : child).textContent!,
      mark: marked ? child.querySelector(".tw")!.textContent : null,
      basis: marked ? child.querySelector("[data-public-basis]")?.textContent ?? null : null,
      links: [...child.querySelectorAll<HTMLAnchorElement>("[data-public-dig-point-sources] a")].map((link) => link.getAttribute("href")!.split("#")[0]!)
    };
  });
}

beforeEach(() => {
  resetDigUndo();
  resetPublicDigs();
  lane.phone = false;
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
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("a path a dig rewrote", () => {
  it("its dig's checked point wears the mark and its page; its reasoned point stays plain text", async () => {
    // Asked beyond Plain words: the line saying why it is sure shows too, as on a first debate's point.
    await mount({ ...seeded(PUBLIC_REF_BIKES), reading_level: "background" });
    const subs = subsUnder("p-paint");
    expect(subs).toHaveLength(1);
    await click(subs[0]!);
    expect(panel().getAttribute("data-public-panel")).toBe("sub");
    // Marked points are shown at once: the fold that holds them starts open.
    expect(panel().querySelector("[data-public-dig-points]")!.closest(".fold")!.classList.contains("open")).toBe(true);
    expect(pointsShown()).toEqual([
      { text: "In the cities studied, painted lanes on busy roads added only a handful of riders a day [S1-1].", mark: V4["v4.trust.SURE"],
        basis: V4["v4.web.sureBasis"], links: ["https://streets.example.org/painted-lanes"] },
      { text: "Riders feel unsafe on a painted line beside fast traffic, so paint alone cannot draw the cautious ones.", mark: null, basis: null, links: [] }
    ]);
    // The page's line names its site, as a first debate's point's does; the card carries the short quote.
    const checked = panel().querySelector("[data-public-dig-point-checked]")!;
    expect(checked.querySelector(".foldH")!.textContent).toContain(V4["v4.web.sourcesFrom"]!.replace("{sites}", "streets.example.org"));
    expect(checked.querySelector("q")!.textContent).toBe("Painted lanes on arterial roads added fewer than ten cyclists a day in most of the cities counted.");
  });

  it("a checked point whose words also cite a second listed page shows only the page it was checked against; the path's list keeps both", async () => {
    const bikes = seeded(PUBLIC_REF_BIKES);
    const [contribution] = bikes.contributions!;
    const path = contribution!.dig_paths![0]!;
    const second = { ...path.sources![0]!, extract_id: "S1-2", site: "city.example.org", link: "https://city.example.org/counts", cited_by: [1] };
    const page = { ...bikes, contributions: [{ ...contribution!, dig_paths: [{ ...path, points: [`${path.points[0]!} The city's counts agree [S1-2].`, path.points[1]!],
      sources: [...path.sources!, second] }] }] };
    await mount(PublicDebateSchema.parse(page));
    await click(subsUnder("p-paint")[0]!);
    expect(pointsShown()[0]!.links).toEqual(["https://streets.example.org/painted-lanes"]);
    expect([...panel().querySelectorAll("[data-public-dig-sources] [data-source-code]")].map((card) => card.getAttribute("data-source-code"))).toEqual(["S1-1", "S1-2"]);
  });
});

describe("a path a dig added", () => {
  it("only the checked point is marked: the point citing a page no second AI agreed with, and the reasoned path, are not", async () => {
    // Read at Plain words (the page names no level): the word and the page, without the line saying why, as on a first debate's point.
    await mount(seeded(PUBLIC_REF_HOMEWORK));
    const subs = subsUnder("added:w");
    expect(subs).toHaveLength(2);
    await click(subs[0]!);
    expect(pointsShown()).toEqual([
      { text: "Most studies of homework look at pupils over twelve [S1-1].", mark: V4["v4.trust.SURE"], basis: null,
        links: ["https://learning.example.org/homework-review"] },
      { text: "The few careful studies of children under ten found no clear gain [S1-2].", mark: null, basis: null, links: [] }
    ]);
    // The path's own list still holds every page its points cite.
    expect([...panel().querySelectorAll("[data-public-dig-sources] [data-source-code]")].map((card) => card.getAttribute("data-source-code"))).toEqual(["S1-1", "S1-2"]);
    await click(subsUnder("added:w")[1]!);
    expect(panel().querySelector("[data-public-dig-point-checked]")).toBeNull();
    expect(pointsShown().map((point) => point.mark)).toEqual([null]);
  });

  it("a contribution stored before the marks were kept, or one whose result rests on reasoning alone, marks nothing", async () => {
    const homework = seeded(PUBLIC_REF_HOMEWORK);
    const old = { ...homework, contributions: homework.contributions!.map((one) => ({ ...one,
      dig_paths: one.dig_paths!.map(({ checked: _checked, ...path }) => path) })) };
    await mount(PublicDebateSchema.parse(old));
    await click(subsUnder("added:w")[0]!);
    expect(panel().querySelector("[data-public-dig-point-checked]")).toBeNull();
    expect(panel().querySelector("[data-public-dig-points]")!.closest(".fold")!.classList.contains("open")).toBe(false);
    await act(async () => root?.unmount());
    host?.remove();
    await mount({ ...homework, contributions: homework.contributions!.map((one) => ({ ...one, basis: "REASONING" as const })) });
    await click(subsUnder("added:w")[0]!);
    expect(panel().querySelector("[data-public-dig-point-checked]")).toBeNull();
  });
});

describe("on a phone", () => {
  it("the outline's row of the dig's path opens the panel under it, with the same mark and page", async () => {
    lane.phone = true;
    await mount(seeded(PUBLIC_REF_BIKES));
    const map = host!.querySelector<HTMLElement>("[data-public-map]")!;
    expect(map.getAttribute("data-drawing")).toBe("phone");
    const row = map.querySelector<HTMLElement>(".m4OutSub [data-row^='sub:']")!;
    await click(row);
    expect(panel().getAttribute("data-public-panel")).toBe("sub");
    expect(pointsShown().map((point) => [point.mark, point.links])).toEqual([
      [V4["v4.trust.SURE"], ["https://streets.example.org/painted-lanes"]], [null, []]]);
  });
});

describe("a dig of one company (its contribution's `one_company`), beside the same dig of several", () => {
  /** The bikes page's dig, its page read by fewer AIs than planned, written by one company's AIs or by several. */
  const page = (oneCompany: boolean): PublicDebate => {
    const bikes = seeded(PUBLIC_REF_BIKES);
    const [contribution, ...rest] = bikes.contributions!;
    const path = contribution!.dig_paths![0]!;
    return PublicDebateSchema.parse({ ...bikes, contributions: [{ ...contribution!, ...(oneCompany ? { one_company: true } : {}),
      dig_paths: [{ ...path, sources: path.sources!.map((one) => ({ ...one, fewer_readers: true })) }] }, ...rest] });
  };
  const opened = async (oneCompany: boolean): Promise<string> => {
    await mount({ ...page(oneCompany), reading_level: "background" });
    await click(subsUnder("p-paint")[0]!);
    return panel().querySelector("[data-public-dig-sources]")!.textContent!;
  };

  it("marks no point \"Sure\" (no AI of another company checked it), and says a page only one AI read so; the several-company dig keeps both", async () => {
    const several = await opened(false);
    expect(pointsShown().map((point) => point.mark)).toEqual([V4["v4.trust.SURE"], null]);
    expect(several).toContain(V4["v4.web.fewerReaders"]);
    await act(async () => root?.unmount());
    host?.remove();
    const one = await opened(true);
    expect(panel().querySelector("[data-public-dig-point-checked]")).toBeNull();
    expect(pointsShown().map((point) => point.mark)).toEqual([null, null]);
    expect(one).toContain(V4["v4.web.oneReader"]);
    expect(one).not.toContain(V4["v4.web.fewerReaders"]);
  });
});
