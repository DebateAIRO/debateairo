import { describe, expect, it, vi } from "vitest";
import { ContractHttpError, PublicDebateSchema, type PublicDebate, type RunTotals } from "@debateai/contract";
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../../apps/ui/lib/aiDisclosure.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import type { FinishedInvestigationReport } from "../../apps/ui/lib/report/investigationReportModel.js";
import {
  handlePublicReportHeadRequest, handlePublicReportRequest, type PublicReportRequestInput
} from "../../apps/ui/lib/report/publicReportRoute.js";
import { renderInvestigationReportPdf } from "../../apps/ui/lib/report/renderReport.js";
import { loadReportCatalogs, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { ReportRenderGate } from "../../apps/ui/lib/report/reportRenderGate.js";
import { asFinishedReport, newestPublicReport, publicReportButtonState, publicReportHref, publicReportPdfHref, reportVersionParam } from "../../apps/ui/lib/v4/publicReport.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";

/*
 * The report is for everyone: a public debate's report has a full page of its own and a PDF any visitor can download, signed in or
 * not, made from the public read alone (the same document the owner's PDF prints). Nothing owner-only is read: no session, no run, no
 * investigation. A request another site started is refused before any read; a visitor makes one PDF at a time.
 */

const seeded = (): PublicDebate => PublicDebateSchema.parse(seedPublicDebates()[0]);
const TOTALS: RunTotals = { ais: 4, calls: { count: 60, plus: false }, searches: { count: 3, plus: false }, pages: { count: 9, plus: false }, digs: 1 } as RunTotals;
/** The seeded page with two reports: version 1 (the seed's) and a newer version 2. */
function twoReports(over: Partial<PublicDebate> = {}): PublicDebate {
  const page = seeded();
  const first = page.reports![0]!;
  return { ...page, reports: [first, { ...first, report_version: 2, written_at: "2026-11-30T10:00:00.000Z", answer: { segments: ["The newer answer."] } }],
    calls: { paths: [], totals: TOTALS }, ...over };
}

const load = (locale: string, namespace: "public" | "compose" | "v4") => loadNamespace(locale as never, namespace);
type Made = Readonly<{ question: string; version: FinishedInvestigationReport; catalogs: ReportCatalogs; free: boolean; totals?: RunTotals | null }>;

function input(over: Partial<PublicReportRequestInput> = {}, page: PublicDebate | (() => Promise<PublicDebate>) = twoReports()): PublicReportRequestInput {
  return {
    publicRef: PUBLIC_REF, version: null, visitor: "203.0.113.7", interfaceLocale: "en", now: new Date("2026-12-02T12:00:00.000Z"), load,
    client: () => ({ readPublicDebate: typeof page === "function" ? page : async () => page }),
    gate: new ReportRenderGate({ concurrent: 2, waiting: 2, waitMs: 1000, retryAfterSeconds: 5 }),
    render: async () => Buffer.from("%PDF-"),
    ...over
  };
}

describe("the report button's state and its addresses", () => {
  it("no report, a current one, or one older than the debate's latest change", () => {
    const { reports: _reports, ...none } = seeded();
    expect(publicReportButtonState(none)).toBe("NONE");
    expect(publicReportButtonState({ ...none, report_older: true })).toBe("NONE");
    expect(publicReportButtonState(seeded())).toBe("CURRENT");
    expect(publicReportButtonState({ ...seeded(), report_older: true })).toBe("OLDER");
  });

  it("the newest report is the highest version, whatever order the read lists them in; the addresses name a version only when asked", () => {
    const page = twoReports();
    expect(newestPublicReport({ reports: [...page.reports!].reverse() })!.report_version).toBe(2);
    expect(publicReportHref(PUBLIC_REF)).toBe(`/public/debate/${PUBLIC_REF}/report`);
    expect(publicReportHref(PUBLIC_REF, 1)).toBe(`/public/debate/${PUBLIC_REF}/report?version=1`);
    expect(publicReportPdfHref(PUBLIC_REF)).toBe(`/public/debate/${PUBLIC_REF}/report/pdf`);
    expect(publicReportPdfHref(PUBLIC_REF, 1)).toBe(`/public/debate/${PUBLIC_REF}/report/pdf?version=1`);
    for (const bad of [null, undefined, "", "0", "-1", "1.5", "abc", "1e3", "9999999"]) expect(reportVersionParam(bad)).toBeNull();
    expect(reportVersionParam("3")).toBe(3);
    expect(reportVersionParam(["2", "5"])).toBe(2);
  });

  it("a public report reads as a finished report: its answer, story, sources and paths as written, closed when it was written", () => {
    const report = seeded().reports![0]!;
    const finished = asFinishedReport(report);
    expect(finished).toMatchObject({ report_version: 1, state: "READY", closed_at: report.written_at, written_at: report.written_at,
      answer: report.answer, story: report.story, sources: report.sources, shortened: false });
    // Nothing of the public copy's own is carried over: no writer, nothing the owner's report does not have.
    expect(Object.keys(finished)).not.toContain("writer");
  });
});

describe("GET and HEAD /public/debate/{public_ref}/report/pdf", () => {
  it("sends the newest report for any visitor, with no session: the debate's question, the totals of now, no web line", async () => {
    let made: Made | null = null;
    const response = await handlePublicReportRequest(input({ render: async (given) => { made = given; return Buffer.from("%PDF-"); } }));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get(AI_GENERATED_HEADER)).toBe(AI_GENERATED_HEADER_VALUE);
    expect(response.headers.get("content-disposition")).toContain(".pdf");
    expect(made!.question).toBe(seeded().question);
    expect(made!.version.report_version).toBe(2);
    expect(made!.version.answer.segments).toEqual(["The newer answer."]);
    expect(made!.free).toBe(false);
    expect(made!.totals).toEqual(TOTALS);
    expect(made!.catalogs.totalsCatalog).toBeDefined();
  });

  it("an earlier report by its version, without the totals of now (it was written with fewer digs)", async () => {
    let made: Made | null = null;
    const response = await handlePublicReportRequest(input({ version: 1, render: async (given) => { made = given; return Buffer.from("%PDF-"); } }));
    expect(response.status).toBe(200);
    expect(made!.version.report_version).toBe(1);
    expect(made!.totals).toBeNull();
  });

  it("no such report, no report at all, a debate not there or hidden while it is reviewed: the plain \"not available\" line", async () => {
    const { reports: _reports, ...none } = seeded();
    const lines: Array<[number, string]> = [];
    for (const one of [
      input({ version: 7 }),
      input({}, none),
      input({}, async () => { throw new ContractHttpError("NOT_FOUND", 404, "x", "DEBATE_NOT_FOUND"); }),
      input({}, async () => { throw new ContractHttpError("NOT_FOUND", 404, "x", "DEBATE_UNDER_REVIEW"); })
    ]) {
      const response = await handlePublicReportRequest(one);
      lines.push([response.status, await response.text()]);
    }
    expect(lines).toEqual(Array(4).fill([404, "This report isn't available."]));
  });

  it("a request another site started is refused before any read; a typed address or the page's own fetch goes through", async () => {
    const read = vi.fn(async () => twoReports());
    const refused = await handlePublicReportRequest(input({ fetchSite: "cross-site", client: () => ({ readPublicDebate: read }) }));
    expect(refused.status).toBe(403);
    expect(read).not.toHaveBeenCalled();
    for (const fetchSite of ["same-origin", "none", null]) expect((await handlePublicReportRequest(input({ fetchSite }))).status).toBe(200);
  });

  it("a read that fails says try again and logs only a fixed tag and the typed code", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await handlePublicReportRequest(input({}, async () => { throw new ContractHttpError("SERVER_FAILURE", 500, "secret detail"); }));
      expect(response.status).toBe(502);
      expect(await response.text()).toBe("The report couldn't be made right now. Please try again in a moment.");
      expect(JSON.stringify(logged.mock.calls)).toBe(JSON.stringify([["[PUBLIC_REPORT_UPSTREAM_FAILED]", "SERVER_FAILURE"]]));
    } finally {
      logged.mockRestore();
    }
  });

  it("a language the fonts cannot print yet is refused with its plain line, before any PDF is made", async () => {
    const render = vi.fn(async () => Buffer.from("%PDF-"));
    const response = await handlePublicReportRequest(input({ render }, { ...twoReports(), language: "ar" }));
    expect(response.status).toBe(404);
    expect(render).not.toHaveBeenCalled();
  });

  it("one PDF at a time per visitor: a second one while the first is made is told to try again, with Retry-After", async () => {
    let finish: (() => void) | null = null;
    const gate = new ReportRenderGate({ concurrent: 2, waiting: 2, waitMs: 1000, retryAfterSeconds: 5 });
    const slow = handlePublicReportRequest(input({ gate, render: () => new Promise((resolve) => { finish = () => resolve(Buffer.from("%PDF-")); }) }));
    // The first PDF is being made (its place in the gate is held).
    await vi.waitFor(() => expect(finish).not.toBeNull());
    const second = await handlePublicReportRequest(input({ gate }));
    expect(second.status).toBe(429);
    expect(second.headers.get("retry-after")).toBe("5");
    // Another visitor is not held by the first one.
    expect((await handlePublicReportRequest(input({ gate, visitor: "198.51.100.2" }))).status).toBe(200);
    finish!();
    expect((await slow).status).toBe(200);
  });

  it("HEAD answers GET's status and headers without making the PDF", async () => {
    const render = vi.fn(async () => Buffer.from("%PDF-"));
    const head = await handlePublicReportHeadRequest(input({ render }));
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("application/pdf");
    expect(await head.text()).toBe("");
    expect((await handlePublicReportHeadRequest(input({ version: 9, render }))).status).toBe(404);
    expect(render).not.toHaveBeenCalled();
  });

  it("the seeded public report makes a real PDF through the owner's own renderer", async () => {
    const page = seeded();
    const catalogs = await loadReportCatalogs({ questionTag: page.language ?? null, interfaceLocale: "en", load });
    const pdf = await renderInvestigationReportPdf({ question: page.question, version: asFinishedReport(page.reports![0]!), catalogs, free: false });
    expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.length).toBeGreaterThan(2_000);
  }, 120_000);
});
