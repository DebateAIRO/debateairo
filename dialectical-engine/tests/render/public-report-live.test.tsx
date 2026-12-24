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
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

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
    expect(host.textContent).toContain(V4["v4.public.refusal.notPublic"]);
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
