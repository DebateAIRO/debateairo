import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ContractHttpError, DebateResultSchema, PublicDebateSchema, type PublicDebate, type RunTotals } from "@debateai/contract";
import { AI_GENERATED_HEADER, AI_GENERATED_HEADER_VALUE } from "../../apps/ui/lib/aiDisclosure.js";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import type { FinishedInvestigationReport } from "../../apps/ui/lib/report/investigationReportModel.js";
import {
  handlePublicReportHeadRequest, handlePublicReportRequest, type PublicReportRequestInput
} from "../../apps/ui/lib/report/publicReportRoute.js";
import { renderInvestigationReportPdf } from "../../apps/ui/lib/report/renderReport.js";
import { loadReportCatalogs, type ReportCatalogs } from "../../apps/ui/lib/report/reportLanguage.js";
import { ReportRenderGate } from "../../apps/ui/lib/report/reportRenderGate.js";
import { PublicReportPdfCache } from "../../apps/ui/lib/report/publicReportCache.js";
import { buildInvestigationReportPdfModel } from "../../apps/ui/lib/report/investigationReportModel.js";
import { clientIpNetworkScope as uiNetworkScope } from "../../apps/ui/trusted-client-ip.mjs";
import { clientIpNetworkScope as apiNetworkScope } from "../../apps/api/src/client-ip.js";
import { publicReportWebChecked } from "../../apps/ui/lib/v4/publicReport.js";
import { asFinishedReport, newestPublicReport, publicReportButtonState, publicReportHref, publicReportPdfHref, reportVersionParam } from "../../apps/ui/lib/v4/publicReport.js";
import { PUBLIC_REF, seedPublicDebates } from "../../tools/v4-mock-api/public-seed.js";
import { RESULT_SCENES } from "../../tools/v4-mock-api/seed.js";

/*
 * The report is for everyone: a public debate's report has a full page of its own and a PDF any visitor can download, signed in or
 * not, made from the public read alone (the same document the owner's PDF prints). Nothing owner-only is read: no session, no run, no
 * investigation. A request another site started is refused before any read; a visitor makes one PDF at a time.
 */

const seeded = (): PublicDebate => PublicDebateSchema.parse(seedPublicDebates()[0]);
const TOTALS: RunTotals = { ais: 4, calls: 60, searches: 3, pages: 9, digs: 1 };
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
    cache: new PublicReportPdfCache(),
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
    // Intent first, part 3b: without a result the finished report has none (as before); with one, it carries it to the page and the PDF.
    expect(Object.keys(finished)).not.toContain("result");
    const result = DebateResultSchema.parse(RESULT_SCENES[0].result);
    expect(asFinishedReport({ ...report, result }).result).toEqual(result);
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

  it("intent first, part 3b: a report whose version carries a result prints it first; one without prints none", async () => {
    const result = DebateResultSchema.parse(RESULT_SCENES[0].result);
    const page = twoReports();
    const withResult = { ...page, reports: [page.reports![0]!, { ...page.reports![1]!, result }] };
    let made: Made | null = null;
    expect((await handlePublicReportRequest(input({ render: async (given) => { made = given; return Buffer.from("%PDF-"); } }, withResult))).status).toBe(200);
    expect(made!.version.result).toEqual(result);
    const model = buildInvestigationReportPdfModel(made!);
    expect(model.result!.heading).toBe("Your result");
    expect(model.result!.parts.map((part) => part.heading)).toEqual(result.parts.map((part) => part.heading));
    made = null;
    await handlePublicReportRequest(input({ render: async (given) => { made = given; return Buffer.from("%PDF-"); } }));
    expect(buildInvestigationReportPdfModel(made!).result).toBeNull();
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

  it("one drawing at a time per network, as the API counts a source: another address of the same IPv6 /64 waits its turn; another /64 does not", async () => {
    let finish: (() => void) | null = null;
    const gate = new ReportRenderGate({ concurrent: 2, waiting: 2, waitMs: 1000, retryAfterSeconds: 5 });
    const cache = new PublicReportPdfCache();
    const slow = handlePublicReportRequest(input({ gate, cache, visitor: "2001:db8:1:2::a",
      render: () => new Promise((resolve) => { finish = () => resolve(Buffer.from("%PDF-")); }) }));
    await vi.waitFor(() => expect(finish).not.toBeNull());
    // Another report (another document) from another address of the same /64: that network's one place is taken.
    const sameNetwork = await handlePublicReportRequest(input({ gate, cache, visitor: "2001:db8:1:2::ffff", version: 1 }));
    expect(sameNetwork.status).toBe(429);
    expect(sameNetwork.headers.get("retry-after")).toBe("5");
    expect((await handlePublicReportRequest(input({ gate, cache, visitor: "2001:db8:1:3::a", version: 1 }))).status).toBe(200);
    finish!();
    expect((await slow).status).toBe(200);
  });

  it("the UI counts a network by the API's own rule", () => {
    for (const address of ["203.0.113.7", "2001:db8:1:2::a", "2001:db8:1:2:3:4:5:6", "::1", "2001:db8::", "unknown", "fe80::1"]) {
      expect(uiNetworkScope(address), address).toBe(apiNetworkScope(address));
    }
    expect(uiNetworkScope("2001:db8:1:2::a")).toBe(uiNetworkScope("2001:db8:1:2:ffff:ffff:ffff:ffff"));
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

describe("only AIs from one company took part (the public read's one_company)", () => {
  it("the PDF is told so, and is kept apart from the same report without the line; without the fact nothing new is handed over", async () => {
    const cache = new PublicReportPdfCache();
    const made: Array<Readonly<{ oneCompany?: boolean }>> = [];
    const render = vi.fn(async (given: Readonly<{ oneCompany?: boolean }>) => { made.push(given); return Buffer.from(`%PDF-${String(made.length)}`); });
    expect((await handlePublicReportRequest(input({ cache, render }))).status).toBe(200);
    expect(made[0]).not.toHaveProperty("oneCompany");
    expect((await handlePublicReportRequest(input({ cache, render }, twoReports({ one_company: true })))).status).toBe(200);
    expect(made[1]!.oneCompany).toBe(true);
    expect(render).toHaveBeenCalledTimes(2);
    // Each document is kept under its own key: asked again, neither is drawn again.
    await handlePublicReportRequest(input({ cache, render }));
    await handlePublicReportRequest(input({ cache, render }, twoReports({ one_company: true })));
    expect(render).toHaveBeenCalledTimes(2);
  });
});

describe("the kept documents (one drawing per report, language and totals line)", () => {
  it("a second visitor gets the kept document without a new drawing, but only after the public read answered with the report", async () => {
    const cache = new PublicReportPdfCache();
    const render = vi.fn(async () => Buffer.from("%PDF-one"));
    const read = vi.fn(async () => twoReports());
    expect((await handlePublicReportRequest(input({ cache, render, client: () => ({ readPublicDebate: read }) }))).status).toBe(200);
    const second = await handlePublicReportRequest(input({ cache, render, visitor: "198.51.100.9", client: () => ({ readPublicDebate: read }) }));
    expect(second.status).toBe(200);
    expect(Buffer.from(await second.arrayBuffer()).toString()).toBe("%PDF-one");
    expect(render).toHaveBeenCalledTimes(1);
    // Each request still reads the page first.
    expect(read).toHaveBeenCalledTimes(2);
    // Taken down, or hidden for review: the kept document is not served.
    const gone = await handlePublicReportRequest(input({ cache, render },
      async () => { throw new ContractHttpError("NOT_FOUND", 410, "x", "DEBATE_UNDER_REVIEW"); }));
    expect(gone.status).toBe(404);
    // Another language of the page around it, another totals line or another version: drawn on its own.
    await handlePublicReportRequest(input({ cache, render, interfaceLocale: "ro" }));
    await handlePublicReportRequest(input({ cache, render }, twoReports({ calls: { paths: [], totals: { ...TOTALS, digs: 2 } } })));
    await handlePublicReportRequest(input({ cache, render, version: 1 }));
    expect(render).toHaveBeenCalledTimes(4);
  });

  // Intent first, part 3b (Decision 9): a public report prints the page's result at this read, which a dig can build again; a new result
  // is a new document, the same one is the one kept.
  it("the result the report prints is in the key: two different results are two drawings, the same result is the kept one", async () => {
    const cache = new PublicReportPdfCache();
    const render = vi.fn(async () => Buffer.from("%PDF-one"));
    const first = DebateResultSchema.parse(RESULT_SCENES[0].result);
    const second = DebateResultSchema.parse({ ...first, parts: [{ heading: null, lines: ["Strong flour: 300 g"] }], unargued_amount_lines: [] });
    const withResult = (result: typeof first): PublicDebate => {
      const page = twoReports();
      return { ...page, result, reports: page.reports!.map((report) => ({ ...report, result })) };
    };
    for (const page of [twoReports(), withResult(first), withResult(first), withResult(second), twoReports()]) {
      expect((await handlePublicReportRequest(input({ cache, render }, page))).status).toBe(200);
    }
    expect(render).toHaveBeenCalledTimes(3);
    const made: Made[] = [];
    await handlePublicReportRequest(input({ render: async (given) => { made.push(given); return Buffer.from("%PDF-"); } }, withResult(second)));
    expect(made[0]!.version.result).toEqual(second);
  });

  it("two visitors asking at once share one drawing", async () => {
    let finish: (() => void) | null = null;
    const cache = new PublicReportPdfCache();
    const render = vi.fn(() => new Promise<Buffer>((resolve) => { finish = () => resolve(Buffer.from("%PDF-")); }));
    const first = handlePublicReportRequest(input({ cache, render }));
    await vi.waitFor(() => expect(finish).not.toBeNull());
    const second = handlePublicReportRequest(input({ cache, render, visitor: "198.51.100.9" }));
    finish!();
    expect([(await first).status, (await second).status]).toEqual([200, 200]);
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("is bounded by count, bytes and age; the oldest goes first, and a document larger than the whole budget is never kept", () => {
    let now = 0;
    const cache = new PublicReportPdfCache({ entries: 2, bytes: 10, ageMs: 1000 }, () => now);
    cache.set("a", Buffer.alloc(4));
    cache.set("b", Buffer.alloc(4));
    cache.set("c", Buffer.alloc(4));
    expect([cache.get("a"), cache.get("b") !== null, cache.get("c") !== null]).toEqual([null, true, true]);
    // b was read before c, so c is the newer one: d's bytes push b out, and c stays.
    cache.set("d", Buffer.alloc(6));
    expect(cache.size()).toEqual({ entries: 2, bytes: 10 });
    expect([cache.get("b"), cache.get("c") !== null]).toEqual([null, true]);
    cache.set("huge", Buffer.alloc(11));
    expect(cache.get("huge")).toBeNull();
    now = 1001;
    expect([cache.get("d"), cache.get("c")]).toEqual([null, null]);
    expect(cache.size()).toEqual({ entries: 0, bytes: 0 });
  });
});

describe("links from other sites, and the API's own limit", () => {
  it("a link followed from another site is sent to the report's page (303); any other cross-site request stays refused", async () => {
    const read = vi.fn(async () => twoReports());
    const followed = await handlePublicReportRequest(input({ fetchSite: "cross-site", fetchMode: "navigate", version: 1, client: () => ({ readPublicDebate: read }) }));
    expect(followed.status).toBe(303);
    expect(followed.headers.get("location")).toBe(`/public/debate/${PUBLIC_REF}/report?version=1`);
    expect((await handlePublicReportHeadRequest(input({ fetchSite: "cross-site", fetchMode: "navigate" }))).status).toBe(303);
    for (const fetchMode of ["cors", "no-cors", null]) {
      expect((await handlePublicReportRequest(input({ fetchSite: "cross-site", fetchMode, client: () => ({ readPublicDebate: read }) }))).status).toBe(403);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("the API's public-read limit answers 429 with its wait, not a failure", async () => {
    const limited = () => input({}, async () => {
      throw new ContractHttpError("RATE_LIMITED", 429, "x", null, null, null, 30_000);
    });
    const response = await handlePublicReportRequest(limited());
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("30");
    expect((await handlePublicReportHeadRequest(limited())).headers.get("retry-after")).toBe("30");
  });
});

describe("what the document says of its own limits", () => {
  const free = (over: Partial<PublicDebate> = {}): PublicDebate => {
    const page = seeded();
    const report = { ...page.reports![0]!, sources: [] };
    // A Free debate: its paths made AI calls and no web call, and its totals name no search.
    return { ...page, reports: [report], calls: { paths: [{ path_id: "b1", counts: [{ kind: "ARGUING", calls: 3, retries: 0 }] }],
      totals: { ...TOTALS, searches: 0, pages: 0 } }, answer: { ...page.answer, nodes: (page.answer.nodes ?? []).map((node) => ({ ...node, sources: [] })) }, ...over } as PublicDebate;
  };

  it("a copy that keeps its state and web flag: the reservation and \"Not checked on the web.\" reach the PDF", async () => {
    const page = seeded();
    const copy = { ...page, reports: [{ ...page.reports![0]!, state: "READY_WITH_RESERVATION" as const, web_checked: false }] };
    let made: Made | null = null;
    expect((await handlePublicReportRequest(input({ render: async (given) => { made = given; return Buffer.from("%PDF-"); } }, copy))).status).toBe(200);
    expect(made!.version.state).toBe("READY_WITH_RESERVATION");
    expect(made!.free).toBe(true);
    // What the PDF prints, word for word (its model: the document's text before it is drawn).
    const model = buildInvestigationReportPdfModel({ question: made!.question, version: made!.version, catalogs: made!.catalogs, free: made!.free });
    expect(model.webNote).toBe("Not checked on the web.");
    expect(model.pointsTo.reservation).toBe(made!.catalogs.publicCatalog["public.story.reservation"]);
  });

  // Migration 0206: the API reads a report's state from its row (its copy keeps none), so the same version can read first without it (an API
  // from before) and then with it. The kept document is the one that matches what the read says.
  it("the API's read gives a copy its state from the report's row: the same version gets the reservation line, never the document kept without it", async () => {
    const cache = new PublicReportPdfCache();
    const drawn: Made[] = [];
    const render = async (given: Made) => { drawn.push(given); return Buffer.from(`%PDF-${String(drawn.length)}`); };
    const page = seeded();
    await handlePublicReportRequest(input({ cache, render }, page));
    const reserved = { ...page, reports: [{ ...page.reports![0]!, state: "READY_WITH_RESERVATION" as const }] };
    await handlePublicReportRequest(input({ cache, render }, reserved));
    expect(drawn.map((made) => made.version.state)).toEqual(["READY", "READY_WITH_RESERVATION"]);
    const [plain, withLine] = drawn.map((made) => buildInvestigationReportPdfModel({ question: made.question, version: made.version, catalogs: made.catalogs, free: made.free }));
    expect(plain!.pointsTo.reservation).toBeNull();
    expect(withLine!.pointsTo.reservation).toBe(drawn[1]!.catalogs.publicCatalog["public.story.reservation"]);
  });

  it("an earlier copy without them: no reservation line, and the web line from the page's own counts", async () => {
    for (const [page, expected] of [[free(), true], [twoReports(), false]] as const) {
      let made: Made | null = null;
      await handlePublicReportRequest(input({ cache: new PublicReportPdfCache(), render: async (given) => { made = given; return Buffer.from("%PDF-"); } }, page));
      expect(made!.version.state).toBe("READY");
      expect(made!.free).toBe(expected);
    }
    // A Free debate's report that lists a source, or a copy that says it was checked, is not called unchecked; without counts it cannot be told.
    expect(publicReportWebChecked(free(), seeded().reports![0]!)).toBe(true);
    expect(publicReportWebChecked(free(), { ...seeded().reports![0]!, sources: [], web_checked: true })).toBe(true);
    const { calls: _calls, ...uncounted } = free();
    expect(publicReportWebChecked(uncounted, { ...seeded().reports![0]!, sources: [] })).toBe(true);
  });
});

describe("the route's own modules", () => {
  it("import no React hook module, so the server route builds (the page's call counts are read from their pure module)", () => {
    const ui = resolve(import.meta.dirname, "../../apps/ui");
    for (const file of ["lib/report/publicReportRoute.ts", "lib/report/publicReportCache.ts", "lib/v4/publicReport.ts", "lib/v4/callCounts.ts"]) {
      const source = readFileSync(resolve(ui, file), "utf8");
      expect(source, file).not.toMatch(/from "react"/u);
      expect(source, file).not.toMatch(/from "\.\/runCalls(?:\.js)?"/u);
    }
  });
});
