import { describe, expect, it } from "vitest";
import { InvestigationReportVersionSchema, type InvestigationReportVersion } from "@debateai/contract";
import { makeMailReportPdf } from "../../apps/ui/lib/report/mailReportPdf.js";
import { reportFilename } from "../../apps/ui/lib/report/reportFilename.js";
import { reportContentDisposition } from "../../apps/ui/lib/report/reportRoute.js";

/*
 * The report by email, the PDF (apps/ui/lib/report/mailReportPdf.ts): the file the API's mail sweep attaches is made by the
 * download's own code. The current version prints from the first question's own words (the person's lines after the first blank
 * line are not the question), in the question's language, named as the download is named; a language the report cannot print
 * answers UNSUPPORTED before anything is rendered; an unfinished version is never made. Made-up texts only.
 */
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

  it("never makes a version that is not finished", async () => {
    const writing = { report_version: 2, closed_at: "2026-11-29T10:00:00.000Z", state: "WRITING", waiting_for_digs: 0 } as InvestigationReportVersion;
    await expect(makeMailReportPdf({ question: QUESTION, version: writing, free: false, questionTag: "en", interfaceLocale: "en", now: NOW }))
      .rejects.toThrow("MAIL_REPORT_NOT_FINISHED");
  });
});
