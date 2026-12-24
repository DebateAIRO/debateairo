// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  InvestigationReportsSchema, type InvestigationReports, type InvestigationReportVersion, type PublicRunCalls, type RunCalls, type RunTotals
} from "../../packages/contract/src/index.js";
import { PublicDebateOverview } from "../../apps/ui/components/PublicDebateOverview.js";
import { PublicDebatePageClient } from "../../apps/ui/app/public/debate/[id]/PublicDebatePageClient.js";
import { V4Totals } from "../../apps/ui/components/v4/V4Totals.js";
import { totalsLine, totalsParts } from "../../apps/ui/lib/v4/runTotals.js";
import { callsWithoutWeb } from "../../apps/ui/lib/v4/runCalls.js";
import publicEnglish from "../../apps/ui/messages/en/public.json" with { type: "json" };
import v4Romanian from "../../apps/ui/messages/ro/v4.json" with { type: "json" };
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";
import { CATALOG, harness, mountMap, page, resetHarness, seededAnswer, settle, unmountMap } from "./v4-debate-harness.js";

const totalsRead = vi.hoisted(() => ({
  calls: null as RunCalls | null,
  asked: [] as Array<Readonly<{ runId: string | null; ready: boolean }>>,
  followed: [] as Array<Readonly<{ runId: string | null; key: string; freshOnOpen: boolean }>>,
  load: (async () => null) as (runId: string) => Promise<unknown>
}));
vi.mock("@/lib/v4/runCalls", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  useRunCalls: (runId: string | null, ready: boolean) => {
    totalsRead.asked.push({ runId, ready });
    return runId !== null && ready ? totalsRead.calls : null;
  },
  useRunCallsFollow: (runId: string | null, key: string, options: Readonly<{ freshOnOpen?: boolean }> = {}) => {
    totalsRead.followed.push({ runId, key, freshOnOpen: options.freshOnOpen === true });
  }
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/v4/V4Header", async () => (await import("./v4-debate-harness.js")).headerMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => ({
  ...(await import("./v4-debate-harness.js")).loadMock(await original()),
  loadInvestigation: (runId: string) => totalsRead.load(runId)
}));
vi.mock("@/lib/v4/reportWriting", async (original) => ({ ...(await original()), loadRunPublished: async () => false }));
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()),
  usePublicStage: () => null
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

/*
 * What went into an answer, the first debate and its digs counted together, as one line under the answer: on the owner's
 * map page, under the report's current version (on screen and on paper alike) and on the public page above the paid-plan
 * band. Counts only. A part with nothing to say is left out, a debate that sent no search says "not checked on the web",
 * and no totals at all is no line. Made-up numbers only.
 */
const PUBLIC = publicEnglish as Record<string, string>;
const RO = v4Romanian as Record<string, string>;
const TOTALS: RunTotals = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
const FULL_LINE = "5 AIs, each from a different company · 198 AI calls · 16 web searches · 47 pages read · including its 3 digs";
const flat = (node: Element | null): string => (node?.textContent ?? "").replace(/\s+/gu, " ").trim();

function line(totals: RunTotals | null | undefined, catalog: Record<string, string> = CATALOG, locale = "en"): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<V4Totals totals={totals} catalog={catalog} locale={locale} />);
  return host;
}

describe("the totals line", () => {
  it("says every part in order, with a screen reader's label before it", () => {
    const host = line(TOTALS);
    const shown = host.querySelector("[data-v4-totals]");
    expect(shown?.querySelector(".sr")?.textContent?.trim()).toBe("What went into this answer:");
    expect(totalsParts(TOTALS, CATALOG, "en").join(" · ")).toBe(FULL_LINE);
    expect(flat(shown)).toBe(`What went into this answer: ${FULL_LINE}`);
    expect(flat(shown)).not.toMatch(/\$|USD|cent|credit|token|OpenAI|DeepSeek/iu);
  });

  it("says one of each in the singular, and writes large numbers the reader's way", () => {
    expect(totalsParts({ ais: 1, calls: 1, searches: 1, pages: 1, digs: 1 }, CATALOG, "en"))
      .toEqual(["1 AI", "1 AI call", "1 web search", "1 page read", "including its dig"]);
    expect(totalsParts({ ...TOTALS, calls: 12_345 }, CATALOG, "en")[1]).toBe("12,345 AI calls");
  });

  it("says 'not checked on the web' in place of both web counts when no search was sent, and leaves out a part with nothing to say", () => {
    expect(totalsParts({ ais: 3, calls: 40, searches: 0, pages: 0, digs: 0 }, CATALOG, "en"))
      .toEqual(["3 AIs, each from a different company", "40 AI calls", "not checked on the web"]);
    expect(totalsParts({ ais: 0, calls: 7, searches: 2, pages: 0, digs: 0 }, CATALOG, "en")).toEqual(["7 AI calls", "2 web searches"]);
  });

  it("says when only the digs searched the web, and keeps the line as before when the first debate searched or when it cannot tell", () => {
    // No search anywhere: as before.
    expect(totalsParts({ ais: 3, calls: 40, searches: 0, pages: 0, digs: 2, first_searches: 0 }, CATALOG, "en"))
      .toEqual(["3 AIs, each from a different company", "40 AI calls", "not checked on the web", "including its 2 digs"]);
    // Only the digs searched: the first debate is said to be unchecked, and the searches are the digs'.
    const digsOnly: RunTotals = { ais: 4, calls: 60, searches: 5, pages: 12, digs: 2, first_searches: 0 };
    expect(totalsParts(digsOnly, CATALOG, "en")).toEqual([
      "4 AIs, each from a different company", "60 AI calls", "first debate not checked on the web", "5 web searches in digs", "12 pages read",
      "including its 2 digs"
    ]);
    expect(totalsParts({ ...digsOnly, searches: 1, pages: 0, digs: 1 }, CATALOG, "en").slice(2)).toEqual([
      "first debate not checked on the web", "1 web search in digs", "including its dig"
    ]);
    // The first debate searched: the line says every search, as before.
    expect(totalsParts({ ...TOTALS, first_searches: 4 }, CATALOG, "en").join(" · ")).toBe(FULL_LINE);
    // Totals counted before the first debate's searches were counted apart: told only when there is no dig.
    expect(totalsParts(TOTALS, CATALOG, "en").join(" · ")).toBe(FULL_LINE);
    expect(totalsParts({ ais: 2, calls: 9, searches: 3, pages: 0, digs: 0 }, CATALOG, "en")).toEqual(["2 AIs, each from a different company", "9 AI calls", "3 web searches"]);
    // The same words in the report's PDF, which says the line from the same helper.
    expect(totalsLine(digsOnly, CATALOG, "en")).toBe(totalsParts(digsOnly, CATALOG, "en").join(" · "));
    expect(totalsParts(digsOnly, RO, "ro")).toEqual([
      "4 modele de IA, fiecare de la altă companie", "60 de apeluri către modelele de IA", "prima dezbatere fără verificare pe web",
      "5 căutări pe web în aprofundări", "12 pagini citite", "inclusiv cele 2 aprofundări ale sale"
    ]);
  });

  it("is no line at all without totals, or without a call", () => {
    expect(line(undefined).innerHTML).toBe("");
    expect(line(null).innerHTML).toBe("");
    expect(line({ ais: 0, calls: 0, searches: 0, pages: 0, digs: 0 }).innerHTML).toBe("");
  });

  it("is real Romanian, with its three plural forms", () => {
    expect(totalsParts(TOTALS, RO, "ro")).toEqual([
      "5 modele de IA, fiecare de la altă companie", "198 de apeluri către modelele de IA", "16 căutări pe web", "47 de pagini citite",
      "inclusiv cele 3 aprofundări ale sale"
    ]);
    expect(totalsParts({ ais: 1, calls: 1, searches: 0, pages: 0, digs: 1 }, RO, "ro"))
      .toEqual(["1 model de IA", "1 apel către un model de IA", "fără verificare pe web", "inclusiv aprofundarea sa"]);
  });
});

describe("the public page", () => {
  const NO_WEB_PATHS: PublicRunCalls["paths"] = [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 5, retries: 1 }] }];
  function publicPage(calls: PublicRunCalls | undefined, plansHref?: string): HTMLElement {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <PublicDebateOverview
        debate={publicReadsDebate(calls === undefined ? {} : { calls })} catalog={PUBLIC} storyCatalog={PUBLIC} storyLocale="en" locale="en"
        onDetails={() => undefined} onRead={() => undefined} {...(plansHref === undefined ? {} : { plansHref })}
      />
    );
    return host;
  }

  it("shows the copy's totals right under the answer, above the paid-plan band", () => {
    const debate = publicReadsDebate({ calls: { paths: NO_WEB_PATHS, totals: { ais: 3, calls: 61, searches: 0, pages: 0, digs: 0 } } });
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <PublicDebatePageClient debate={debate} locale="en" storyLocale="en" storyCatalog={PUBLIC} publicCatalog={PUBLIC} homeCatalog={{}} v4Catalog={CATALOG}
        plansHref="/plans" />
    );
    const shown = host.querySelector("[data-v4-totals]");
    expect(flat(shown)).toContain("3 AIs, each from a different company · 61 AI calls · not checked on the web");
    expect(shown!.closest("[data-debate-under-answer]")).not.toBeNull();
    expect(shown!.closest("[data-debate-head]")).toBeNull();
    const answer = host.querySelector("[data-public-answer]")!;
    const band = host.querySelector("[data-public-paid-band]")!;
    expect(answer.compareDocumentPosition(shown!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(shown!.compareDocumentPosition(band) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The page draws it no second time.
    expect(host.querySelectorAll("[data-v4-totals]")).toHaveLength(1);
  });

  it("shows no line for a copy published before the totals, and keeps its band as before", () => {
    const host = publicPage({ paths: NO_WEB_PATHS }, "/plans");
    expect(host.querySelector("[data-v4-totals]")).toBeNull();
    expect(host.querySelector("[data-public-paid-band]")).not.toBeNull();
  });

  it("keeps the band away when the totals say the debate or a dig looked something up", () => {
    expect(callsWithoutWeb({ paths: NO_WEB_PATHS }, [])).toBe(6);
    expect(callsWithoutWeb({ paths: NO_WEB_PATHS, totals: { ...TOTALS, searches: 0, pages: 0 } }, [])).toBe(6);
    expect(callsWithoutWeb({ paths: NO_WEB_PATHS, totals: { ...TOTALS, searches: 2, pages: 0 } }, [])).toBeNull();
    expect(publicPage({ paths: NO_WEB_PATHS, totals: TOTALS }, "/plans").querySelector("[data-public-paid-band]")).toBeNull();
  });
});

const calls = (runId: string): RunCalls => ({ run_ref: runId, paths: [], whole: [], totals: TOTALS });

describe("the owner's map page", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    totalsRead.asked = [];
    totalsRead.followed = [];
  });
  afterEach(async () => {
    await unmountMap();
    vi.useRealTimers();
  });

  it("shows the debate's totals under the answer once it stands, as its public page does", async () => {
    const runId = crypto.randomUUID();
    totalsRead.calls = calls(runId);
    await mountMap(1600, runId);
    const under = page().querySelector("[data-debate-under-answer]");
    expect(flat(under?.querySelector("[data-v4-totals]") ?? null)).toContain(FULL_LINE);
    expect(page().querySelector(".m4AnswerCard [data-v4-totals]")).toBeNull();
    expect(totalsRead.asked).toContainEqual({ runId, ready: true });
    // The page follows its digs' states (and the digs below it) for this debate, so a dig that settles reads it again.
    const followed = totalsRead.followed.filter((one) => one.runId === runId);
    expect(followed.length).toBeGreaterThan(0);
    expect(followed.every((one) => !one.freshOnOpen && /\|\d+:(moving|still)$/u.test(one.key))).toBe(true);
  });

  it("shows nothing when the read gave no totals", async () => {
    const runId = crypto.randomUUID();
    totalsRead.calls = { run_ref: runId, paths: [], whole: [] };
    await mountMap(1600, runId);
    expect(page().querySelector("[data-v4-totals]")).toBeNull();
  });
});

describe("the report", () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;
  const finished = (version: number): InvestigationReportVersion => ({
    report_version: version, closed_at: "2026-11-04T10:00:00.000Z", state: "READY", written_at: "2026-11-04T10:08:00.000Z",
    answer: { segments: ["A made-up report answer."] }, story: null, sources: [], shortened: false
  } as InvestigationReportVersion);
  const investigation = (runId: string, versions: InvestigationReportVersion[]): InvestigationReports => InvestigationReportsSchema.parse({
    investigation_id: "55555555-5555-4555-8555-5555555555aa", root_run_id: runId, state: "CLOSED", digs: 3, versions,
    current: versions.at(-1)?.report_version ?? null
  });

  beforeEach(() => {
    vi.useFakeTimers();
    resetHarness();
    totalsRead.asked = [];
    totalsRead.followed = [];
    window.history.replaceState(null, "", "/");
  });
  afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    root = null;
    host = null;
    vi.useRealTimers();
  });

  it("shows the totals under the current version's answer, where the page prints it too", async () => {
    const runId = crypto.randomUUID();
    harness.answer = seededAnswer(runId);
    totalsRead.calls = calls(runId);
    totalsRead.load = async () => investigation(runId, [finished(1), finished(2)]);
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root?.render(<V4ReportClient id={runId} locale="en" initialLevel="background" catalog={CATALOG} newDebateCatalog={{}} />));
    await settle();
    const version = host.querySelector("[data-report-version-body]");
    expect(version?.getAttribute("data-version")).toBe("2");
    // The report reads the totals afresh when it opens, and follows its digs' states.
    expect(totalsRead.followed).toContainEqual(expect.objectContaining({ runId, freshOnOpen: true }));
    const shown = version?.querySelector("#rp-answer [data-v4-totals]") ?? null;
    expect(flat(shown)).toContain(FULL_LINE);
    // On paper as on screen: neither the line nor what holds it is kept off the page.
    for (let node: Element | null = shown; node !== null && node !== version; node = node.parentElement) {
      expect(node.className, node.tagName).not.toMatch(/rp-noPrint|rp-screenOnly/u);
    }
    // An earlier version was written with fewer digs: it carries no line of today's totals.
    await act(async () => host?.querySelector<HTMLButtonElement>("[data-report-version='1']")?.click());
    await settle();
    expect(host.querySelector("[data-report-version-body]")?.getAttribute("data-version")).toBe("1");
    expect(host.querySelector("[data-v4-totals]")).toBeNull();
  });
});
