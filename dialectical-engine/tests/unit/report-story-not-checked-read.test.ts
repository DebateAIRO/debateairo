// tests/unit/report-story-not-checked-read.test.ts
// Migration 0259, the API's and the page's half: a report whose story was served not checked (its checker could never be asked) reads so on
// the owner's report read, from 0259's reader beside 0136's; a read of the marks that fails, or none wired (an API before it), says nothing,
// and the version reads as before; a version with no story is never marked; a public report's mark, read beside its copy, reaches the
// owner's read of a public debate's reports and the page's finished report the page and the PDF draw. Data is made up.
import { describe, expect, it } from "vitest";
import { InvestigationReportsSchema, PublicReportVersionSchema, type PublicReportVersion } from "@debateai/contract";
import { readInvestigationReports, withPublicReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import { asFinishedReport } from "../../apps/ui/lib/v4/publicReport.js";

const RUN = "b1000000-0000-4000-8000-000000000001";
const INVESTIGATION = "b2000000-0000-4000-8000-000000000002";
const OWNER = "b3000000-0000-4000-8000-000000000003";
const MARKED = "b4000000-0000-4000-8000-00000000000A";
const PLAIN = "b5000000-0000-4000-8000-000000000005";
const STORY = { short_answer: "Keep the ferry, with fewer boats.", what_would_change: "A winter with full boats.", how_it_went: [], still_open: [] };
const content = (story: typeof STORY | null) => ({ v: 1, answer: { segments: ["The ferry should keep running in winter."] }, story, sources: [], shortened: false });
const closing = (version: number) => ({ report_version: version, closed_at: "2026-12-10T10:00:00Z", reopened_at: null });
const row = (version: number, reportId: string, outcome = "READY") => ({ report_version: version, report_id: reportId, outcome, story_outcome: "READY_WITH_RESERVATION",
  failure_code: null, recorded_at: "2026-12-10T10:10:00Z", content: { sealed: reportId } });

type Marks = (ownerRef: string, runId: string) => Promise<readonly Readonly<{ report_id: string; story_not_checked: boolean; answer_not_checked: boolean }>[] | null>;
const storyMarked = (id: string) => ({ report_id: id, story_not_checked: true, answer_not_checked: false });
function ports(input: Readonly<{ stories: readonly (typeof STORY | null)[]; marks?: Marks; outcome?: string }>)
  : InvestigationReportPorts {
  const ids = [MARKED, PLAIN];
  return {
    reports: {
      read: async () => ({ investigation: { investigation_id: INVESTIGATION, root_run_id: RUN, state: "closed", members: [],
        closings: input.stories.map((_, at) => closing(at + 1)) }, reports: input.stories.map((_, at) => row(at + 1, ids[at]!, input.outcome)), waiting: 0 }) as never,
      ...(input.marks === undefined ? {} : { readNotChecked: input.marks })
    },
    investigations: {} as never,
    owns: async () => true,
    openRootContent: async () => input.stories.map(content), readReportEndGames: async () => new Map(), readAdviceLine: async () => null
  };
}

describe("0259: the owner's report read says which story was served not checked", () => {
  it("marks the version whose report carries the mark (ids read in any case), and only it; the owner and the debate are the ones asked", async () => {
    const asked: unknown[] = [];
    const read = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ stories: [STORY, STORY],
      marks: async (ownerRef, runId) => { asked.push([ownerRef, runId]); return [storyMarked(MARKED.toLowerCase())]; } }));
    expect(asked).toEqual([[OWNER, RUN]]);
    expect(read!.versions[0]).toMatchObject({ report_version: 1, state: "READY", story_not_checked: true, story: STORY });
    expect(read!.versions[1]).not.toHaveProperty("story_not_checked");
    expect(InvestigationReportsSchema.parse(read)).toEqual(read);
  });

  it("an API with no reader of the marks, a read that fails, or a read that is not the owner's says nothing: the versions read as before", async () => {
    for (const marks of [undefined, async () => { throw new Error("down"); }, async () => null]) {
      const read = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ stories: [STORY], ...(marks === undefined ? {} : { marks }) }));
      expect(read!.versions[0]).toMatchObject({ state: "READY", story: STORY });
      expect(read!.versions[0]).not.toHaveProperty("story_not_checked");
    }
  });

  it("a version with no story is never marked, whatever the read says", async () => {
    const read = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ stories: [null], marks: async () => [storyMarked(MARKED)] }));
    expect(read!.versions[0]).toMatchObject({ state: "READY", story: null });
    expect(read!.versions[0]).not.toHaveProperty("story_not_checked");
  });
});

describe("0260: the owner's report read says which answer was served not checked", () => {
  it("marks an answer served not checked (kept with a reservation) in place of the reservation; never a READY answer", async () => {
    const both = { report_id: MARKED, story_not_checked: true, answer_not_checked: true };
    const read = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ stories: [STORY], outcome: "READY_WITH_RESERVATION", marks: async () => [both] }));
    expect(read!.versions[0]).toMatchObject({ state: "READY_WITH_RESERVATION", answer_not_checked: true, story_not_checked: true });
    expect(InvestigationReportsSchema.parse(read)).toEqual(read);
    const ready = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ stories: [STORY], marks: async () => [both] }));
    expect(ready!.versions[0]).not.toHaveProperty("answer_not_checked");
    const unmarked = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ stories: [STORY], outcome: "READY_WITH_RESERVATION",
      marks: async () => [storyMarked(MARKED)] }));
    expect(unmarked!.versions[0]).toMatchObject({ state: "READY_WITH_RESERVATION", story_not_checked: true });
    expect(unmarked!.versions[0]).not.toHaveProperty("answer_not_checked");
  });
});

describe("0259: a public report's story served not checked", () => {
  const report = (over: Partial<PublicReportVersion> = {}): PublicReportVersion => PublicReportVersionSchema.parse({ report_version: 1,
    written_at: "2026-12-10T10:10:00.000Z", writer: "Quiet Heron", answer: { segments: ["The ferry should keep running in winter."] }, story: STORY, sources: [],
    shortened: false, ...over });
  const privateRead = InvestigationReportsSchema.parse({ investigation_id: null, root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null });
  const owners = (shown: PublicReportVersion) => withPublicReports(privateRead, { publicationRef: INVESTIGATION,
    states: [{ report_version: 1, state: "ON_PAGE", requested_at: "2026-12-10T10:00:00Z", recorded_at: "2026-12-10T10:10:00Z", own: true }], reports: [shown] });

  it("reaches the owner's read of the debate's reports, as the page read it beside the copy; a report without it says nothing", () => {
    expect(owners(report({ story_not_checked: true })).versions[0]).toMatchObject({ state: "READY", story_not_checked: true });
    expect(owners(report()).versions[0]).not.toHaveProperty("story_not_checked");
    expect(owners(report({ story: null, story_not_checked: true })).versions[0]).not.toHaveProperty("story_not_checked");
  });

  it("0260: an answer served not checked reaches the owner's read and the page's finished report, only with its reservation", () => {
    expect(owners(report({ state: "READY_WITH_RESERVATION", answer_not_checked: true })).versions[0])
      .toMatchObject({ state: "READY_WITH_RESERVATION", answer_not_checked: true });
    expect(owners(report({ answer_not_checked: true })).versions[0]).not.toHaveProperty("answer_not_checked");
    expect(asFinishedReport(report({ state: "READY_WITH_RESERVATION", answer_not_checked: true }))).toMatchObject({ answer_not_checked: true });
    expect(asFinishedReport(report({ answer_not_checked: true }))).not.toHaveProperty("answer_not_checked");
  });

  it("reaches the finished report the public page and its PDF are drawn from", () => {
    expect(asFinishedReport(report({ story_not_checked: true }))).toMatchObject({ story_not_checked: true, story: STORY });
    expect(asFinishedReport(report())).not.toHaveProperty("story_not_checked");
  });
});
