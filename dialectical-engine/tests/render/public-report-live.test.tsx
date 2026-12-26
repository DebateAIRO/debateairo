// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type PublicDebate } from "@debateai/contract";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4English from "../../apps/ui/messages/en/v4.json" with { type: "json" };
import { liveLineFetch, LiveLineStandIn } from "../../tools/v4-mock-api/live-line.js";

/*
 * The report page of a public debate follows its debate: gone at once when the debate goes, back when its review ends, never the debate's
 * words from a page that was kept before it is read again, and never another report under the one who reads.
 */
const lane = vi.hoisted(() => ({ readPublicDebate: vi.fn(), pdf: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/lib/contractClient", async (original) => ({ ...await original<Record<string, unknown>>(),
  contractClient: { readPublicDebate: (...args: unknown[]) => lane.readPublicDebate(...args) } }));

import { PublicReportPageClient } from "../../apps/ui/app/public/debate/[id]/report/PublicReportPageClient.js";
import { resetKeptPages } from "../../apps/ui/lib/v4/keptPage.js";
import { LINGER_MS, LOOK_EVERY_MS, SETTLE_MS, TELL_GAP_MS } from "../../apps/ui/lib/v4/liveLine.js";
import { DocumentTitle } from "../../apps/ui/components/DocumentTitle.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { correctedGame } from "../support/end-game-corrected.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const V4 = v4English as Record<string, string>;
const seeded = (): PublicDebate => PublicDebateSchema.parse(structuredClone(seedPublicDebates().find((one) => one.public_ref === PUBLIC_REF)!));
/** The same debate with a report for each short answer, oldest first. */
const reporting = (...answers: readonly string[]): PublicDebate => {
  const debate = seeded();
  const [first] = debate.reports!;
  return { ...debate, reports: answers.map((short_answer, at) => ({ ...first!, report_version: at + 1, written_at: `2026-11-0${String(at + 1)}T10:00:00.000Z`,
    story: { ...first!.story!, short_answer } })) };
};
const [ONE, TWO] = ["The first short answer.", "The second short answer."];
const UNDER_REVIEW = (): ContractHttpError => new ContractHttpError("NOT_FOUND", 410, "x", "DEBATE_UNDER_REVIEW");
const NOT_THERE = (): ContractHttpError => new ContractHttpError("NOT_FOUND", 404, "x", "DEBATE_NOT_FOUND");

let server: LiveLineStandIn;
let root: Root | null = null;
let host: HTMLDivElement;
const pass = async (ms: number): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const flush = async (): Promise<void> => { for (let i = 0; i < 6; i += 1) await pass(0); };
async function mount(debate: PublicDebate, version: number | null = null): Promise<void> {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root!.render(<PublicReportPageClient debate={debate} version={version} liveToken={server.publicToken(PUBLIC_REF)} signedIn={false} pdfOffered
    catalog={V4} publicCatalog={publicEnglish} storyLocale="en" locale="en" />));
  await pass(SETTLE_MS);
  await flush();
}
const leave = async (): Promise<void> => {
  await act(async () => root!.unmount());
  host.remove();
};
const reads = (answer: PublicDebate | (() => ContractHttpError)): void => {
  lane.readPublicDebate.mockImplementation(async () => { if (typeof answer === "function") throw answer(); return structuredClone(answer); });
};
const news = async (): Promise<void> => {
  server.change("PAGE", PUBLIC_REF);
  await flush();
  await pass(TELL_GAP_MS);
};
const note = (): string | null => host.querySelector("[data-public-note]")?.getAttribute("data-public-note") ?? null;
const cover = (): string | null => host.querySelector(".rp-covH")?.textContent ?? null;
const hidden = (): boolean => host.querySelector("[style*='visibility: hidden'], [style*='display: none']") !== null;
const fires = async (name: "pagehide" | "pageshow"): Promise<void> => {
  await act(async () => { window.dispatchEvent(Object.assign(new Event(name), { persisted: true })); });
};

beforeEach(() => {
  vi.useFakeTimers();
  server = new LiveLineStandIn();
  resetKeptPages();
  lane.readPublicDebate.mockReset();
  lane.pdf.mockReset().mockImplementation(async () => new Response("no", { status: 404 }));
  const live = liveLineFetch(server, () => false);
  vi.stubGlobal("fetch", (...args: Parameters<typeof fetch>) => (String(args[0]).endsWith("/report/pdf") ? lane.pdf(...args) : live(...args)));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  await vi.advanceTimersByTimeAsync(LINGER_MS + SETTLE_MS);
  expect(server.openLines).toBe(0);
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("an open report page whose debate goes", () => {
  it("hidden for a review: gone at once, with the page's own note; back by itself when the review ends", async () => {
    await mount(reporting(ONE));
    expect(cover()).toBe(ONE);
    host.querySelector<HTMLElement>("[data-report-pdf]")!.focus();
    reads(UNDER_REVIEW);
    await news();
    expect(note()).toBe("under-review");
    expect(host.textContent).toContain(V4["v4.public.underReview"]);
    expect(document.body.textContent).not.toContain(seeded().question);
    expect(document.body.textContent).not.toContain(ONE);
    expect(document.activeElement).toBe(host.querySelector("[data-public-note]"));
    reads(reporting("The first short answer, as the review left it."));
    await news();
    expect(note()).toBeNull();
    expect(cover()).toBe("The first short answer, as the review left it.");
  });

  it("made private or deleted: gone at once, and not listened to", async () => {
    await mount(reporting(ONE));
    reads(NOT_THERE);
    await news();
    expect(note()).toBe("no-longer-public");
    expect(host.textContent).toContain("This debate is no longer public, so its report can't be read here.");
    // The report page takes no digs, so it does not speak of them.
    expect(host.textContent).not.toContain(V4["v4.public.refusal.notPublic"]);
    expect(document.body.textContent).not.toContain(ONE);
    await pass(LINGER_MS + SETTLE_MS);
    expect(server.openLines).toBe(0);
  });

  it("without a line: at the next look, and at once when a PDF is refused", async () => {
    server.mode = "OLD";
    await mount(reporting(ONE));
    reads(UNDER_REVIEW);
    await pass(LOOK_EVERY_MS + TELL_GAP_MS);
    expect(note()).toBe("under-review");
    await leave();
    reads(reporting(ONE));
    await mount(reporting(ONE));
    expect(cover()).toBe(ONE);
    reads(UNDER_REVIEW);
    await act(async () => { host.querySelector<HTMLElement>("[data-report-pdf]")!.click(); });
    await flush();
    expect(lane.pdf).toHaveBeenCalledOnce();
    expect(note()).toBe("under-review");
  });

  it("a PDF that fails while the debate is there takes nothing off the page", async () => {
    await mount(reporting(ONE));
    reads(reporting(ONE));
    await act(async () => { host.querySelector<HTMLElement>("[data-report-pdf]")!.click(); });
    await flush();
    expect(lane.readPublicDebate).toHaveBeenCalledOnce();
    expect(cover()).toBe(ONE);
    expect(host.querySelector("[data-report-pdf-failed]")).not.toBeNull();
  });
});

describe("a report page that was kept, on the screen again", () => {
  it("by Back, after its debate went: gone from the first moment", async () => {
    const drawn = reporting(ONE);
    await mount(drawn);
    reads(UNDER_REVIEW);
    await news();
    await leave();
    let answer: (why: unknown) => void = () => undefined;
    lane.readPublicDebate.mockImplementation(() => new Promise((_done, fail) => { answer = fail; }));
    await mount(drawn);
    expect(note()).toBe("under-review");
    expect(document.body.textContent).not.toContain(ONE);
    answer(UNDER_REVIEW());
    await flush();
    expect(note()).toBe("under-review");
  });

  it("by Back, its debate hidden meanwhile: nothing is seen before the read; one that is there is seen after it", async () => {
    const drawn = reporting(ONE);
    await mount(drawn);
    expect(hidden()).toBe(false);
    await leave();
    let fail: (why: unknown) => void = () => undefined;
    lane.readPublicDebate.mockImplementation(() => new Promise((_done, no) => { fail = no; }));
    await mount(drawn);
    expect(hidden()).toBe(true);
    expect(host.querySelector("[data-public-loading]")).not.toBeNull();
    fail(UNDER_REVIEW());
    await flush();
    expect(note()).toBe("under-review");
    await leave();
    reads(reporting(ONE));
    await mount(drawn);
    expect(hidden()).toBe(false);
    expect(cover()).toBe(ONE);
  });

  it("by the browser's own page cache: hidden as it is put away, and read as it is taken out", async () => {
    await mount(reporting(ONE));
    await fires("pagehide");
    expect(hidden()).toBe(true);
    reads(UNDER_REVIEW);
    await fires("pageshow");
    await flush();
    expect(note()).toBe("under-review");
    expect(document.body.textContent).not.toContain(ONE);
  });
});

describe("the report under the one who reads it", () => {
  it("stays when a newer one is written; the page says that it is an earlier one, with the way to the newest", async () => {
    await mount(reporting(ONE));
    reads(reporting(ONE, TWO));
    await news();
    expect(cover()).toBe(ONE);
    expect(host.querySelector("[data-public-report-page]")!.getAttribute("data-public-report-page")).toBe("EARLIER");
    expect(host.querySelector("[data-public-report-earlier] a")!.getAttribute("href")).toBe(`/public/debate/${PUBLIC_REF}/report`);
  });

  it("is the one the address names, when it names one", async () => {
    await mount(reporting(ONE, TWO), 1);
    expect(cover()).toBe(ONE);
    reads(reporting("The first, corrected.", TWO));
    await news();
    expect(cover()).toBe("The first, corrected.");
  });

  const selects = (): Selection => {
    const selection = document.getSelection()!;
    act(() => selection.selectAllChildren(host.querySelector(".rp-covH")!));
    return selection;
  };

  it("corrected by a review the page had missed: the new words are there at once, also under a selection", async () => {
    await mount(reporting(ONE));
    selects();
    reads(reporting("The first, corrected."));
    await news();
    expect(cover()).toBe("The first, corrected.");
    expect(document.body.textContent).not.toContain(ONE);
    document.getSelection()!.removeAllRanges();
  });

  it("not corrected: a newer one leaves it, and what is selected in it, as they are", async () => {
    await mount(reporting(ONE));
    const selection = selects();
    const words = host.querySelector(".rp-covH");
    reads(reporting(ONE, TWO));
    await news();
    expect(host.querySelector("[data-public-report-earlier]")).not.toBeNull();
    expect(host.querySelector(".rp-covH")).toBe(words);
    expect(selection.toString()).toBe(ONE);
    selection.removeAllRanges();
  });

  it("taken off by a review: the newest one is there, and the page says so", async () => {
    await mount(reporting(ONE, TWO));
    reads(reporting(ONE));
    await news();
    expect(cover()).toBe(ONE);
    expect(host.querySelector("[data-public-report-missing]")!.textContent).toBe(V4["v4.publicReport.versionMissing"]);
  });

  it("the first one written shows on the page that had none", async () => {
    const { reports: _none, ...without } = seeded();
    await mount(without);
    expect(host.querySelector("[data-public-report-none]")).not.toBeNull();
    reads(reporting(ONE));
    await news();
    expect(cover()).toBe(ONE);
  });
});

// The report's answer is the thing the person asked for, whole on its cover, with what each path settled and the pages it builds on.
describe("a report whose answer is the thing the person asked for", () => {
  const RECIPE = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
  const PATHS = ["Zanzibar cloves go in at dusk.", "Quince paste rests for nine days."];
  const LINKS = ["https://bakery.example/panettone", "https://quince.example/paste"];
  const holding = (end_game: unknown, full = true): PublicDebate => {
    const debate = seeded();
    const [first] = debate.reports!;
    return PublicDebateSchema.parse({ ...debate, reports: [{ ...first!, end_game,
      paths: PATHS.slice(0, full ? 2 : 0).map((line) => ({ line, summary: null, fate: "HELD_UP", level: 0 })),
      sources: full ? [{ ...first!.sources[0]!, title: "The quince keeper's notebook", link: LINKS[1]! }] : [] }] });
  };
  const wordsOf = (value: unknown): string[] => (typeof value === "string" ? [value]
    : value !== null && typeof value === "object" ? Object.values(value).flatMap(wordsOf) : []);
  const everything = (): string[] => [...new Set([...wordsOf(RECIPE), ...PATHS, ...LINKS, "The quince keeper's notebook", seeded().question])].filter((words) => words.length > 8);
  /** Every place of the tab that could hold them: the whole document with its attributes, the title, the stores, the history entry. */
  const inTheTab = (): string => [document.documentElement.outerHTML.replaceAll("&amp;", "&"), document.body.textContent, document.title,
    JSON.stringify({ ...window.sessionStorage }), JSON.stringify({ ...window.localStorage }), JSON.stringify(window.history.state)].join("\n");
  const left = (): string[] => everything().filter((words) => inTheTab().includes(words));
  /** Everything of it that could be seen after any one change of the document. */
  let seenOfIt: string[];
  let watcher: MutationObserver;
  let titled: Root;
  const watch = (): void => {
    seenOfIt = [];
    watcher = new MutationObserver(() => {
      if (host.isConnected && !hidden()) seenOfIt.push(...everything().filter((words) => host.outerHTML.includes(words)));
      seenOfIt.push(...everything().filter((words) => document.title.includes(words)));
    });
    watcher.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
  };
  const showTitle = async (): Promise<void> => {
    host.id = "main-content";
    await act(async () => titled.render(<DocumentTitle brand="Dialectical Engine" />));
  };
  beforeEach(() => { titled = createRoot(document.createElement("div")); });
  afterEach(async () => { watcher?.disconnect(); await act(async () => titled.unmount()); document.title = ""; });
  const FULL = holding(RECIPE);
  const WAYS = [["under-review", UNDER_REVIEW], ["no-longer-public", NOT_THERE]] as const;

  it.each(WAYS)("goes from the open page: nothing of it is left anywhere in the tab (%s)", async (kind, why) => {
    await mount(FULL);
    await showTitle();
    for (const words of [RECIPE.title, RECIPE.reasons.why_this_version, ...PATHS, ...LINKS, FULL.question]) expect(left()).toContain(words);
    expect(document.title).toContain(FULL.question);
    reads(why);
    await news();
    expect(note()).toBe(kind);
    expect(left()).toEqual([]);
    expect(host.querySelector("[data-end-game], a[href^='https:']")).toBeNull();
  });

  it.each(WAYS)("went while the page was kept: nothing of it is seen at any moment by Back, nor left after the read (%s)", async (kind, why) => {
    await mount(FULL);
    await leave();
    reads(why);
    watch();
    for (const _visit of ["read again", "known to be gone"]) {
      await mount(FULL);
      await showTitle();
      expect(note()).toBe(kind);
      expect(left()).toEqual([]);
      await leave();
    }
    expect(seenOfIt).toEqual([]);
    await mount(FULL);
  });

  it.each(WAYS)("went while the browser had put the page away: the same (%s)", async (kind, why) => {
    await mount(FULL);
    await showTitle();
    await fires("pagehide");
    expect(hidden()).toBe(true);
    expect(document.title).toBe("Dialectical Engine");
    reads(why);
    watch();
    await fires("pageshow");
    await flush();
    expect(note()).toBe(kind);
    expect(seenOfIt).toEqual([]);
    expect(left()).toEqual([]);
  });

  it.each(["after its review", "with no word of a review"])("corrected by the team, %s: the corrected answer is there, and nothing of what it said before", async (when) => {
    await mount(FULL);
    await showTitle();
    if (when === "after its review") {
      reads(UNDER_REVIEW);
      await news();
    }
    const corrected = holding(correctedGame(false), false);
    const said = JSON.stringify(corrected);
    const removed = everything().filter((words) => !said.includes(words));
    expect(removed).toEqual(expect.arrayContaining([...PATHS, ...LINKS, RECIPE.title]));
    reads(corrected);
    await news();
    expect(host.querySelector("[data-end-game-corrected]")!.textContent).toBe(V4["v4.endGame.corrected"]);
    for (const line of ["Panettone for a home oven", "Bake it at 165 °C", "The lower heat is safer for the middle."]) expect(host.textContent).toContain(line);
    expect(removed.filter((words) => inTheTab().includes(words))).toEqual([]);
  });
});
