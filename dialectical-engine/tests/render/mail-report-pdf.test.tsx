import { describe, expect, it, vi } from "vitest";
import { InvestigationReportVersionSchema, type InvestigationReportVersion, type RunTotals } from "@debateai/contract";
import { loadNamespace } from "../../apps/ui/lib/i18n/server.js";
import { buildInvestigationReportPdfModel } from "../../apps/ui/lib/report/investigationReportModel.js";
import { makeMailReportPdf } from "../../apps/ui/lib/report/mailReportPdf.js";
import type { ReportNamespace } from "../../apps/ui/lib/report/reportLanguage.js";
import { reportFilename } from "../../apps/ui/lib/report/reportFilename.js";
import { reportContentDisposition } from "../../apps/ui/lib/report/reportRoute.js";
import { END_GAME_SCENES } from "../../tools/v4-mock-api/seed.js";
import { ADVICE } from "../support/end-game-corrected.js";

/*
 * The report by email, the PDF (apps/ui/lib/report/mailReportPdf.ts): the file the API's mail sweep attaches is made by the
 * download's own code. The current version prints from the first question's own words (the person's lines after the first blank
 * line are not the question), in the question's language, named as the download is named; a language the report cannot print
 * answers UNSUPPORTED before anything is rendered; an unfinished version is never made. Made-up texts only.
 */
/** What the mailed file was drawn from, the real drawing kept. */
const drawn = vi.hoisted(() => ({ inputs: [] as Array<Parameters<typeof import("../../apps/ui/lib/report/renderReport.js").renderInvestigationReportPdf>[0]> }));
vi.mock("../../apps/ui/lib/report/renderReport.js", async (original) => {
  const real = await original<typeof import("../../apps/ui/lib/report/renderReport.js")>();
  return { ...real, renderInvestigationReportPdf: async (input: Parameters<typeof real.renderInvestigationReportPdf>[0]) => {
    drawn.inputs.push(input);
    return real.renderInvestigationReportPdf(input);
  } };
});

const TOTALS: RunTotals = { ais: 4, calls: 120, searches: 9, pages: 21, digs: 2 };
const VERSION = InvestigationReportVersionSchema.parse({
  report_version: 1, closed_at: "2026-11-29T10:00:00.000Z", state: "READY", written_at: "2026-11-29T10:08:00.000Z",
  answer: { segments: ["The whole made-up debate points to lighting the pier at rush hour."] },
  story: null, sources: [], shortened: false
});
const QUESTION = "Should Harbour Town light the pier at night?\n\nI want the answer for the winter months.";
const NOW = new Date("2026-11-29T12:00:00.000Z");

describe("the report by email: the PDF", () => {
  it("makes the download's PDF from the first question's own words, named as the download is", async () => {
    const result = await makeMailReportPdf({ question: QUESTION, version: VERSION, free: true, questionTag: "en", interfaceLocale: "ro", now: NOW });
    expect(result.kind).toBe("PDF");
    if (result.kind !== "PDF") return;
    expect(result.filename).toBe(reportFilename("Should Harbour Town light the pier at night?", NOW));
    expect(reportContentDisposition("Should Harbour Town light the pier at night?", NOW)).toContain(`filename="${result.filename}"`);
    expect(result.bytes.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    // The AI-content marking every report PDF carries.
    expect(result.bytes.toString("latin1")).toContain("trainedAlgorithmicMedia");
  }, 120_000);

  it("answers UNSUPPORTED for a language the report cannot print yet, from the question's language or, when unknown, the person's", async () => {
    expect(await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "ar", interfaceLocale: "en", now: NOW },
      async () => { throw new Error("NOTHING_IS_LOADED"); })).toEqual({ kind: "UNSUPPORTED" });
    expect(await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "und", interfaceLocale: "ar", now: NOW },
      async () => { throw new Error("NOTHING_IS_LOADED"); })).toEqual({ kind: "UNSUPPORTED" });
  });

  it("prints the totals the sweep counted, in the report's language, and loads no words for them when there are none", async () => {
    const asked: string[] = [];
    const load = async (locale: string, namespace: ReportNamespace) => { asked.push(`${locale}/${namespace}`); return loadNamespace(locale as never, namespace); };
    drawn.inputs.length = 0;
    const made = await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "ro", interfaceLocale: "en", now: NOW, totals: TOTALS }, load);
    expect(made.kind).toBe("PDF");
    const [input] = drawn.inputs;
    expect(input!.totals).toEqual(TOTALS);
    expect(buildInvestigationReportPdfModel(input!).totals)
      .toBe("4 modele de IA, fiecare de la altă companie · 120 de apeluri către modelele de IA · 9 căutări pe web · 21 de pagini citite · inclusiv cele 2 aprofundări ale sale");
    expect(asked).toContain("ro/v4");
    // No totals (an older sweep, a read that failed): no words are loaded and nothing is printed for them.
    asked.length = 0;
    drawn.inputs.length = 0;
    expect((await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "en", interfaceLocale: "en", now: NOW }, load)).kind).toBe("PDF");
    expect(asked.some((one) => one.endsWith("/debates"))).toBe(false);
    expect(buildInvestigationReportPdfModel(drawn.inputs[0]!).totals).toBeNull();
  }, 120_000);

  // Every catalogue language has its own words for the line since the texts of 1 December 2026 (the English fallback for a
  // language without them is held in tests/render/investigation-report-pdf.test.tsx).
  it("reads the words from the release's own files: German prints the line in its own words", async () => {
    drawn.inputs.length = 0;
    const made = await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "de", interfaceLocale: "en", now: NOW, totals: TOTALS });
    expect(made.kind).toBe("PDF");
    expect(buildInvestigationReportPdfModel(drawn.inputs[0]!).totals)
      .toBe("4 KI-Modelle, jedes von einem anderen Unternehmen · 120 KI-Aufrufe · 9 Websuchen · 21 gelesene Seiten · einschließlich ihrer 2 Vertiefungen");
  }, 120_000);

  it("still makes the file, without the line, when the words of the totals cannot be loaded", async () => {
    const load = async (locale: string, namespace: ReportNamespace) => {
      if (namespace === "v4") throw new Error("NO_WORDS");
      return loadNamespace(locale as never, namespace);
    };
    drawn.inputs.length = 0;
    const made = await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "en", interfaceLocale: "en", now: NOW, totals: TOTALS }, load);
    expect(made.kind).toBe("PDF");
    expect(buildInvestigationReportPdfModel(drawn.inputs[0]!).totals).toBeNull();
  }, 120_000);

  it("only AIs from one company took part: the sweep's fact reaches the drawing, whose meta lines say so; without it nothing new is handed over", async () => {
    drawn.inputs.length = 0;
    expect((await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "en", interfaceLocale: "en", now: NOW })).kind).toBe("PDF");
    expect((await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "en", interfaceLocale: "en", now: NOW,
      oneCompany: true })).kind).toBe("PDF");
    const [plain, fact] = drawn.inputs;
    expect(plain).not.toHaveProperty("oneCompany");
    expect(buildInvestigationReportPdfModel(plain!)).not.toHaveProperty("oneCompany");
    expect(fact!.oneCompany).toBe(true);
    expect(buildInvestigationReportPdfModel(fact!).oneCompany).toBe("Only AIs from one company took part in this debate. An AI from the same company checked it, not one from another company.");
    expect((await makeMailReportPdf({ question: QUESTION, version: VERSION, free: false, questionTag: "en", interfaceLocale: "en", now: NOW,
      oneCompany: true, otherCompanyChecked: "SOME" })).kind).toBe("PDF");
    expect(buildInvestigationReportPdfModel(drawn.inputs[2]!).oneCompany).toBe("AIs from one company wrote this debate, and AIs from another company joined in to check it. Points checked only by the same company's AI are marked.");
  }, 120_000);

  it("the thing the person asked for reaches the drawing, whole; with the advice line alone, the warning does and no such thing", async () => {
    drawn.inputs.length = 0;
    const recipe = END_GAME_SCENES.find((scene) => scene.key === "RECIPE")!.endGame;
    for (const holds of [{ end_game: recipe }, { advice_line: true as const }]) {
      expect((await makeMailReportPdf({ question: QUESTION, version: InvestigationReportVersionSchema.parse({ ...VERSION, ...holds }), free: false, questionTag: "en",
        interfaceLocale: "en", now: NOW })).kind).toBe("PDF");
    }
    const [thing, warned] = drawn.inputs.map((one) => buildInvestigationReportPdfModel(one));
    expect(thing!.endGame).toMatchObject({ title: recipe.title });
    expect(thing!.endGame!.rows).toHaveLength(31);
    expect(thing!.adviceLine).toBeNull();
    expect(warned).toMatchObject({ endGame: null, adviceLine: ADVICE });
  }, 120_000);

  it("never makes a version that is not finished", async () => {
    const writing = { report_version: 2, closed_at: "2026-11-29T10:00:00.000Z", state: "WRITING", waiting_for_digs: 0 } as InvestigationReportVersion;
    await expect(makeMailReportPdf({ question: QUESTION, version: writing, free: false, questionTag: "en", interfaceLocale: "en", now: NOW }))
      .rejects.toThrow("MAIL_REPORT_NOT_FINISHED");
  });
});
