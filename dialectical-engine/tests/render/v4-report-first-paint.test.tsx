// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvestigationReportsSchema, type InvestigationReports, type InvestigationReportVersion } from "../../packages/contract/src/index.js";
import type { ReportFirstRead } from "../../apps/ui/lib/v4/reportFirstRead.js";
import { CATALOG, harness, resetHarness, seededAnswer, settle } from "./v4-debate-harness.js";

/*
 * The screen flicker check (1 Jan 2027), the owner's report page. Every load showed four views in a row before the report ("One
 * moment…", a bare "Loading…" line, the loading tray, an empty frame), and the cover then grew twice as its totals line and its
 * Download PDF arrived. Pinned here: with the server's first read the report is the page the server sends, whole (its download,
 * its totals line, its versions in both places), and the browser reads none of it again; without it one waiting view stands from
 * the first read to the report, which then takes its place without rising in; a version picked from the list does not rise
 * either; and the line that says the PDF's state aloud takes no room under the buttons. Made-up texts only.
 */

const reports = vi.hoisted(() => ({
  load: (async () => null) as (runId: string) => Promise<unknown>,
  loads: 0,
  /** The page's own read of the totals line (the browser's path): each debate asked for, and what is answered. */
  totals: [] as string[],
  calls: (async () => null) as (runId: string) => Promise<unknown>,
  /** The browser's own read of the public stage: undefined while it has not answered, null for a private debate. */
  stage: null as unknown
}));
vi.mock("@/components/AuthGate", async () => (await import("./v4-debate-harness.js")).authGateMock);
vi.mock("@/components/billing/RoomNotice", async () => (await import("./v4-debate-harness.js")).roomNoticeMock);
vi.mock("@/lib/v4/useV4Ask", async () => (await import("./v4-debate-harness.js")).useV4AskMock);
vi.mock("@/lib/v4/load", async (original) => ({
  ...(await import("./v4-debate-harness.js")).loadMock(await original()),
  loadInvestigation: (runId: string) => {
    reports.loads += 1;
    return reports.load(runId);
  }
}));
vi.mock("@/lib/v4/runCalls", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/runCalls.js")>()),
  readRunCallsOnce: (runId: string) => {
    reports.totals.push(runId);
    return reports.calls(runId);
  }
}));
vi.mock("@/lib/v4/publicState", async (original) => ({
  ...(await original<typeof import("../../apps/ui/lib/v4/publicState.js")>()),
  usePublicStage: () => reports.stage
}));
vi.mock("@/lib/v4/digIndex", async (original) => (await import("./v4-debate-harness.js")).digIndexMock(await original()));
vi.mock("@/lib/v4/accountMemory", async (original) => (await import("./v4-debate-harness.js")).accountMemoryMock(await original()));
vi.mock("@/lib/v4/money", async (original) => (await import("./v4-debate-harness.js")).moneyMock(await original()));

const TOTALS = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
const PUBLIC_REF = "f1000000-0000-4000-8000-000000000001";
const TOTALS_LINE = "198 AI calls";
const finished = (version: number): InvestigationReportVersion => ({
  report_version: version, closed_at: "2026-10-30T09:00:00.000Z", state: "READY", written_at: `2026-10-3${version - 1}T10:00:00.000Z`,
  answer: { segments: [`The made-up answer of version ${version}.`] },
  story: { short_answer: `Made-up headline ${version}.`, what_would_change: "A made-up line.", how_it_went: [], still_open: [] },
  sources: [], shortened: false
} as InvestigationReportVersion);
const investigation = (runId: string, versions: InvestigationReportVersion[]): InvestigationReports => InvestigationReportsSchema.parse({
  investigation_id: "55555555-5555-4555-8555-555555555555", root_run_id: runId, state: "CLOSED", digs: 0, versions,
  current: versions.filter((version) => version.state === "READY").at(-1)?.report_version ?? null
});
const firstRead = (runId: string, versions: InvestigationReportVersion[]): ReportFirstRead => ({
  load: { kind: "SERVED", runId, answer: seededAnswer(runId), story: null },
  investigation: investigation(runId, versions), index: [], records: null, views: [], totals: TOTALS, visibility: { run_ref: runId, state: "PUBLISHED", public_ref: PUBLIC_REF } as ReportFirstRead["visibility"]
});

let root: Root | null = null;
let host: HTMLDivElement | null = null;
async function mount(runId: string, first: ReportFirstRead | null): Promise<HTMLDivElement> {
  const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(
    <V4ReportClient id={runId} locale="en" catalog={CATALOG} newDebateCatalog={{}} serverChecks={first === null ? null : { legalClear: true }} firstRead={first} />
  ));
  return host;
}

beforeEach(() => {
  vi.useFakeTimers();
  resetHarness();
  reports.loads = 0;
  reports.totals = [];
  reports.load = async () => null;
  reports.calls = async () => null;
  reports.stage = null;
  vi.stubGlobal("fetch", vi.fn((_url: string, init?: RequestInit) => Promise.resolve(new Response(null, { status: init?.method === "HEAD" ? 200 : 404 }))));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("with the server's first read the report is the page's first look", () => {
  it("the page the server sends is the report, whole: the cover, its download, its totals line, its versions in both places", async () => {
    const { V4ReportClient } = await import("../../apps/ui/components/v4/V4ReportClient.js");
    const runId = crypto.randomUUID();
    // The browser's own read of the public stage has not answered: the server's stands.
    reports.stage = undefined;
    const sent = document.createElement("div");
    sent.innerHTML = renderToString(
      <V4ReportClient id={runId} locale="en" catalog={CATALOG} newDebateCatalog={{}} serverChecks={{ legalClear: true }} firstRead={firstRead(runId, [finished(1), finished(2)])} />
    );
    expect(sent.querySelector("[data-report-loading]")).toBeNull();
    expect(sent.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("2");
    expect(sent.querySelector(".rp-covH")!.textContent).toBe("Made-up headline 2.");
    // What came late and pushed Share and More: the download and the totals line are in the cover the server draws.
    expect(sent.querySelector(".rp-cov [data-report-pdf]")).not.toBeNull();
    expect(sent.querySelector(".rp-cov [data-v4-totals]")!.textContent).toContain(TOTALS_LINE);
    // The mark of a public debate stands over the report from the start: coming after it, it pushed the whole report down 48px.
    const mark = sent.querySelector("[data-public-stage='PUBLIC']")!;
    expect(mark.compareDocumentPosition(sent.querySelector("[data-report-version-body]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sent.querySelector(".rp-aside [data-report-versions]")).not.toBeNull();
    expect(sent.querySelector(".rp-open > .rp-versPhone [data-report-versions-cover]")).not.toBeNull();
    // The page's first look rises in, as the design has a screen arrive.
    expect(sent.querySelector("[data-report-version-body] > .rp-open")!.classList.contains("rise")).toBe(true);
    // The server says the date in UTC, and so does the browser's first pass over its page (lib/v4/useDateZone.ts).
    expect(sent.querySelector("[data-report-version-line]")!.textContent).toBe("Version 2, written 31 October 2026");
  });

  it("the browser reads nothing of it again: not the debate, not its versions", async () => {
    const runId = crypto.randomUUID();
    const node = await mount(runId, firstRead(runId, [finished(1), finished(2)]));
    // Drawn in the very first pass, before any read could answer.
    expect(node.querySelector("[data-report-loading]")).toBeNull();
    expect(node.querySelector(".rp-cov [data-report-pdf]")).not.toBeNull();
    expect(node.querySelector(".rp-cov [data-v4-totals]")!.textContent).toContain(TOTALS_LINE);
    await settle();
    expect(harness.loadV4Reads).toBe(0);
    expect(reports.loads).toBe(0);
    expect(node.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("2");
  });

  it("a version picked from the list takes the cover's place without rising in again", async () => {
    const runId = crypto.randomUUID();
    const node = await mount(runId, firstRead(runId, [finished(1), finished(2)]));
    await settle();
    await act(async () => node.querySelector<HTMLButtonElement>("[data-report-version='1']")!.click());
    await settle();
    const body = node.querySelector("[data-report-version-body]")!;
    expect(body.getAttribute("data-version")).toBe("1");
    expect(body.querySelector(":scope > .rp-open")!.classList.contains("rise")).toBe(false);
  });

  it("the browser's Back draws the page again with what it was handed before: it reads again, so a report written since shows", async () => {
    const runId = crypto.randomUUID();
    const handed = firstRead(runId, [finished(1)]);
    await mount(runId, handed);
    await settle();
    expect(reports.loads).toBe(0);
    await act(async () => root?.unmount());
    host?.remove();
    reports.load = async () => investigation(runId, [finished(1), finished(2)]);
    const node = await mount(runId, handed);
    await settle();
    expect(reports.loads).toBe(1);
    expect(node.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("2");
  });

  it("a first read of another debate is not this page's: the browser reads", async () => {
    const runId = crypto.randomUUID();
    const other = crypto.randomUUID();
    reports.load = async () => investigation(runId, [finished(1)]);
    const node = await mount(runId, firstRead(other, [finished(1), finished(2)]));
    await settle();
    expect(harness.loadV4Reads).toBe(1);
    expect(reports.loads).toBe(1);
    expect(node.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("1");
  });
});

describe("without it, one waiting view, then the report", () => {
  it("the same tray stands through the debate's read and the report's, and the report takes its place without rising in", async () => {
    const runId = crypto.randomUUID();
    let answer: (read: InvestigationReports) => void = () => undefined;
    reports.load = () => new Promise<InvestigationReports>((resolveRead) => { answer = resolveRead; });
    const node = await mount(runId, null);
    const waiting = () => node.querySelector<HTMLElement>("[data-report-loading]");
    // The debate's own read: the tray, with the report's words (a bare "Loading…" line stood here).
    expect(waiting()!.className).toBe("tray rp-open rp-loading");
    expect(waiting()!.getAttribute("role")).toBe("status");
    expect(waiting()!.textContent).toBe(CATALOG["v4.report.loadingReport"]);
    expect(node.textContent).not.toContain(CATALOG["v4.common.loading"]);
    await settle();
    // The versions' read: the same tray, the same words.
    expect(waiting()!.className).toBe("tray rp-open rp-loading");
    expect(waiting()!.textContent).toBe(CATALOG["v4.report.loadingReport"]);
    let count: (calls: unknown) => void = () => undefined;
    reports.calls = () => new Promise((resolveCalls) => { count = resolveCalls; });
    await act(async () => answer(investigation(runId, [finished(1)])));
    await settle();
    // A report stands: its totals line is read before the cover is drawn, so the cover does not grow after it. Still the tray.
    expect(reports.totals).toEqual([runId]);
    expect(waiting()!.textContent).toBe(CATALOG["v4.report.loadingReport"]);
    expect(node.querySelector("[data-report-version-body]")).toBeNull();
    await act(async () => count({ run_ref: runId, paths: [], whole: [], totals: TOTALS }));
    await settle();
    expect(waiting()).toBeNull();
    const opening = node.querySelector("[data-report-version-body] > .rp-open")!;
    // Rising in, the cover would start unseen: the tray would give way to an empty frame first.
    expect(opening.classList.contains("rise")).toBe(false);
    expect(node.querySelector(".rp-cov [data-v4-totals]")!.textContent).toContain(TOTALS_LINE);
    expect(node.querySelector(".rp-cov [data-report-pdf]")).not.toBeNull();
  });

  it("the public mark's read is waited for too, so the mark does not push the report down; a slow one does not hold the report", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, [finished(1)]);
    reports.stage = undefined;
    const node = await mount(runId, null);
    await settle();
    expect(node.querySelector("[data-report-loading]")).not.toBeNull();
    expect(node.querySelector("[data-report-version-body]")).toBeNull();
    await settle(3_000);
    expect(node.querySelector("[data-report-loading]")).toBeNull();
    expect(node.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("1");
  });

  it("a totals line that is slow to come does not hold the report: it is drawn without the line", async () => {
    const runId = crypto.randomUUID();
    reports.load = async () => investigation(runId, [finished(1)]);
    reports.calls = () => new Promise(() => undefined);
    const node = await mount(runId, null);
    await settle();
    expect(node.querySelector("[data-report-loading]")).not.toBeNull();
    await settle(3_000);
    expect(node.querySelector("[data-report-loading]")).toBeNull();
    expect(node.querySelector("[data-report-version-body]")!.getAttribute("data-version")).toBe("1");
  });
});

describe("the line that says the PDF's state aloud takes no room", () => {
  it("while the PDF is made the status line is out of the column's flow; a copy's visible line is in it", async () => {
    const runId = crypto.randomUUID();
    Object.assign(URL, { createObjectURL: () => "blob:made-up", revokeObjectURL: () => undefined });
    const node = await mount(runId, firstRead(runId, [finished(1)]));
    await settle();
    const status = () => node.querySelector<HTMLElement>(".rp-cov [data-report-share-status]")!;
    expect(status().textContent).toBe("");
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    await act(async () => node.querySelector<HTMLButtonElement>(".rp-cov [data-report-pdf]")!.click());
    await settle();
    expect(status().textContent).toBe(CATALOG["v4.report.pdfMaking"]);
    expect(status().getAttribute("role")).toBe("status");
    // .sr is absolutely placed: the column's 12px gap no longer opens for a line nobody sees (the cover grew and shrank again).
    expect(status().classList.contains("sr")).toBe(true);
  });
});
