// The owner's own pages on a public debate. "Write my report" there writes the report on the public page (decision 13), so the read the
// owner's map and report page watch (GET /v1/runs/{id}/investigation) carries the public page's reports and the one being written there:
// after the press the pages show it being written, once it is on the page they show it written, and the map's button leads to it ("See my
// report") instead of offering a second press. A press from the map of an allowed dig on a public debate is the public debate's report
// too, never a private investigation of the dig. Private debates are unchanged. Over stand-ins for 0133's and 0136's reads, 0147's tree
// and the public read; made-up texts only.
import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { InvestigationReportsSchema, type InvestigationReports, type PublicReportVersion } from "@debateai/contract";
import type { InvestigationRead, InvestigationReportEntry, OwnClosingsStore } from "@debateai/db";
import { withPublicReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import { awaitedReportAfter, awaitedReportMissing, canAskForReport, reportSeenFor, reportStageOf, REPORT_VANISHED_MAX_MS } from "../../apps/ui/lib/v4/reportWriting.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";

const OWNER = testHttpIdentity("owner-public-report-owner");
const VISITOR = testHttpIdentity("owner-public-report-visitor");
/** The owner's public debate (its root), an allowed dig of theirs on it, a visitor's allowed dig on it, and a private debate of the owner's. */
const RUN = "11111111-1111-4111-8111-111111111111";
const OWN_DIG = "66666666-6666-4666-8666-666666666666";
const VISITOR_DIG = "77777777-7777-4777-8777-777777777777";
const PRIVATE_RUN = "22222222-2222-4222-8222-222222222222";
const PUBLICATION = "33333333-3333-4333-8333-333333333333";
const INVESTIGATION = "44444444-4444-4444-8444-444444444444";
const REPORT_ID = "55555555-5555-4555-8555-555555555555";
const DIG_UPDATE = "88888888-8888-4888-8888-888888888888";

const STORY = { short_answer: "A made-up short answer.", what_would_change: "A made-up line on what would change it.", how_it_went: [], still_open: [] };
const CONTENT = { v: 1, answer: { segments: ["The made-up private answer."] }, story: STORY, sources: [], shortened: false };
const at = (minute: number) => `2026-11-05T09:${String(minute).padStart(2, "0")}:00.000Z`;

/** A report press on the public page, as 0147 keeps it: its writer and outcome (null: being written), and whether the page shows it. */
type PublicPress = { writer: string; outcome: "READY" | "FAILED" | null; shown: boolean };
type World = {
  waitsForReset: boolean;
  publicPresses: PublicPress[];
  /** The owner's private closings (one investigation for any run of theirs): what a private press closed. */
  closings: InvestigationRead["closings"][number][];
  reports: InvestigationReportEntry[];
  /** Whether a private investigation was opened (0133's open). */
  opened: boolean;
};
const worldOf = (partial: Partial<World> = {}): World => ({ waitsForReset: false, publicPresses: [], closings: [], reports: [], opened: false, ...partial });

const ownerOf = (runId: string) => runId === VISITOR_DIG ? VISITOR.authenticated.ownerRef : OWNER.authenticated.ownerRef;

function reportPorts(world: World): InvestigationReportPorts {
  const readOf = (runId: string): InvestigationRead => ({
    investigation_id: INVESTIGATION, root_run_id: runId, state: world.closings.at(-1)?.reopened_at === null ? "closed" : "open",
    opened_at: at(0), last_activity_at: at(0), closed_at: null, report_version: world.closings.length,
    members: [{ run_id: runId, parent_run_id: null, places: [], mode: null, joined_at: at(0) }], closings: [...world.closings]
  });
  return {
    reports: { read: async (ownerRef, runId) => ownerRef !== ownerOf(runId) || (!world.opened && world.closings.length === 0) ? null
      : { investigation: readOf(runId), waiting: 0, reports: [...world.reports] } },
    investigations: {
      open: async (ownerRef, runId) => {
        if (ownerRef !== ownerOf(runId)) return null;
        world.opened = true;
        return INVESTIGATION;
      },
      close: async () => {
        world.closings.push({ report_version: world.closings.length + 1, closed_at: at(10), reopened_at: null, report_ref: null, report_written_at: null });
        return { outcome: "CLOSED" as const, reportVersion: world.closings.length };
      },
      reopen: async () => "ALREADY_OPEN" as const
    },
    owns: async (ownerRef, runId) => ownerRef === ownerOf(runId),
    openRootContent: async (_root, items) => items.map(() => CONTENT)
  };
}

const closingsStore = (world: World): OwnClosingsStore => ({
  countPublicReports: async (ownerRef) => {
    const kept = world.publicPresses.filter((version) => version.outcome !== "FAILED");
    return { own: kept.filter((version) => version.writer === ownerRef).length, all: kept.length };
  }
});

/** The public page's reports as the public read serves them: the shown ones, with their numbers on the page. */
const pageReports = (world: World): PublicReportVersion[] => world.publicPresses.flatMap((version, index) => version.shown ? [{
  report_version: index + 1, written_at: at(20 + index), writer: version.writer === VISITOR.authenticated.ownerRef ? "visitor-pseudonym" : "owner-pseudonym",
  answer: { segments: [`The made-up public answer ${String(index + 1)}.`] }, story: null, sources: [], shortened: false
}] : []);

function apiOver(world: World) {
  return buildApi({
    application: {} as unknown as AskApplication,
    sessions: testSessionApplication([OWNER, VISITOR]),
    allowedOrigin: TEST_APP_ORIGIN,
    investigationReports: reportPorts(world),
    askRoom: { readRoom: async () => ({ room: "FITS", scope: null, resetsAt: null, waitingRunRef: null, planId: "FREE",
      ...(world.waitsForReset ? { newStarts: "BLOCKED_UNTIL_RESET" } : {}) }) } as never,
    publicTree: {
      pool: {} as never,
      tree: {
        // The debate itself, and the two allowed digs on it; the private debate is in no public tree.
        readTreeOfRun: async (runId: string) => runId === RUN ? { publication_ref: PUBLICATION, dig_update_id: null }
          : runId === OWN_DIG || runId === VISITOR_DIG ? { publication_ref: PUBLICATION, dig_update_id: DIG_UPDATE } : null,
        readDigParent: async () => ({ root_run_id: RUN, parent_run_id: RUN, level: 1, writing: world.publicPresses.some((version) => version.outcome === null) }),
        // 0147's open: one report at a time; a press while one is written answers that one.
        openReport: async (ownerRef: string, _publicationRef: string, reportId: string) => {
          const writing = world.publicPresses.findIndex((version) => version.outcome === null);
          if (writing >= 0) return { outcome: "WRITING", reportId, reportVersion: writing + 1, carrierRunId: RUN };
          world.publicPresses.push({ writer: ownerRef, outcome: null, shown: false });
          return { outcome: "WRITING", reportId, reportVersion: world.publicPresses.length, carrierRunId: RUN };
        }
      } as never,
      contributions: {} as never,
      readPublicDebate: async (publicationRef: string) => publicationRef === PUBLICATION
        ? ({ public_ref: PUBLICATION, reports: pageReports(world) } as never) : null
    },
    publicFlags: { repository: { readTarget: async (publicationRef: string) => publicationRef === PUBLICATION ? RUN : null } } as never,
    ownClosings: closingsStore(world)
  });
}

type Api = ReturnType<typeof apiOver>;
const press = (api: Api, who = OWNER, runId = RUN) =>
  api.inject({ method: "POST", url: `/v1/runs/${runId}/report`, headers: testSessionHeaders(who, true), payload: {} });
const readOf = async (api: Api, who = OWNER, runId = RUN): Promise<InvestigationReports> => {
  const response = await api.inject({ method: "GET", url: `/v1/runs/${runId}/investigation`, headers: testSessionHeaders(who) });
  expect(response.statusCode).toBe(200);
  return InvestigationReportsSchema.parse(response.json());
};
/** The runner writes the report, and the page's sweep copies it onto the public page. */
const written = (world: World) => {
  const version = world.publicPresses.find((entry) => entry.outcome === null)!;
  version.outcome = "READY";
  version.shown = true;
};

describe("the owner's read of their public debate", () => {
  it("before any report: nothing written, the next press is the debate's first, and the read says the debate is public", async () => {
    const api = apiOver(worldOf());
    const read = await readOf(api);
    expect(read).toMatchObject({ investigation_id: null, state: "OPEN", versions: [], current: null, first_closing_left: true, public_debate: true });
    expect(reportStageOf(read)).toEqual({ kind: "NONE" });
    await api.close();
  });

  it("after Write it: the report shows as being written, and a second press answers that same report", async () => {
    const world = worldOf();
    const api = apiOver(world);
    expect((await press(api)).json()).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0 });
    const read = await readOf(api);
    expect(read.versions).toHaveLength(1);
    expect(read.versions[0]).toMatchObject({ report_version: 1, state: "WRITING", waiting_for_digs: 0 });
    expect(read.state).toBe("CLOSED");
    // The map's waiting card and "See my report"; no strip to press again.
    const stage = reportStageOf(read);
    expect(stage).toEqual({ kind: "WRITING", version: 1 });
    expect(reportSeenFor(stage)).toBe(true);
    expect(canAskForReport(stage)).toBe(false);
    expect((await press(api)).json()).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0 });
    expect(world.publicPresses).toHaveLength(1);
    await api.close();
  });

  it("once the public page shows it: the report is written, with its content, and the map leads to it", async () => {
    const world = worldOf();
    const api = apiOver(world);
    await press(api);
    written(world);
    const read = await readOf(api);
    expect(read).toMatchObject({ state: "CLOSED", current: 1, public_debate: true, first_closing_left: false });
    expect(read.versions[0]).toMatchObject({ report_version: 1, state: "READY", answer: { segments: ["The made-up public answer 1."] }, story: null });
    expect(reportStageOf(read)).toEqual({ kind: "DONE", version: 1 });
    expect(canAskForReport(reportStageOf(read))).toBe(false);
    await api.close();
  });

  it("shows a visitor's report on the page too, and the one a visitor is writing", async () => {
    const world = worldOf({ publicPresses: [{ writer: VISITOR.authenticated.ownerRef, outcome: "READY", shown: true },
      { writer: VISITOR.authenticated.ownerRef, outcome: null, shown: false }] });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.versions.map((version) => version.state)).toEqual(["READY", "WRITING"]);
    expect(read.current).toBe(1);
    await api.close();
  });

  it("numbers the public reports on after a report written while the debate was private, and leaves out a report never shown", async () => {
    const world = worldOf({
      closings: [{ report_version: 1, closed_at: at(1), reopened_at: null, report_ref: null, report_written_at: null }],
      reports: [{ report_version: 1, report_id: REPORT_ID, outcome: "READY", story_outcome: "READY", failure_code: null, covered_rewrite_id: null,
        covered_rewrite_recorded_at: null, ladder_step: 1, left_out: 0, spent_micros: 0, recorded_at: at(2), content: { sealed: true } }],
      publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "FAILED", shown: false }, { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: true }]
    });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.investigation_id).toBe(INVESTIGATION);
    expect(read.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "READY"], [2, "READY"]]);
    expect(read.current).toBe(2);
    expect(read.versions[1]).toMatchObject({ answer: { segments: ["The made-up public answer 2."] } });
    await api.close();
  });

  it("another account's debate stays the closed 404", async () => {
    const api = apiOver(worldOf());
    const response = await api.inject({ method: "GET", url: `/v1/runs/${RUN}/investigation`, headers: testSessionHeaders(VISITOR) });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "RUN_NOT_FOUND" });
    await api.close();
  });

  it("a private debate's read is unchanged: no public reports and no public mark", async () => {
    const world = worldOf({ publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: true }] });
    const api = apiOver(world);
    const read = await readOf(api, OWNER, PRIVATE_RUN);
    expect(read).toEqual({ investigation_id: null, root_run_id: PRIVATE_RUN, state: "OPEN", digs: 0, versions: [], current: null, first_closing_left: true });
    expect((await press(api, OWNER, PRIVATE_RUN)).statusCode).toBe(202);
    expect(world.closings).toHaveLength(1);
    expect(world.publicPresses).toHaveLength(1);
    await api.close();
  });
});

describe("\"Write my report\" from the map of an allowed dig on a public debate", () => {
  it("writes the public debate's report, never a private investigation of the dig, and the dig's pages show it", async () => {
    const world = worldOf();
    const api = apiOver(world);
    expect((await press(api, OWNER, OWN_DIG)).json()).toEqual({ state: "WRITING", report_version: 1, waiting_for_digs: 0 });
    expect(world.publicPresses).toEqual([{ writer: OWNER.authenticated.ownerRef, outcome: null, shown: false }]);
    expect(world.opened).toBe(false);
    const read = await readOf(api, OWNER, OWN_DIG);
    expect(read).toMatchObject({ root_run_id: OWN_DIG, public_debate: true });
    expect(read.versions.map((version) => version.state)).toEqual(["WRITING"]);
    written(world);
    expect((await readOf(api, OWNER, OWN_DIG)).versions.map((version) => version.state)).toEqual(["READY"]);
    await api.close();
  });

  it("the public debate's owner pressing from their dig while new starts wait: the debate's first report still goes ahead", async () => {
    const world = worldOf({ waitsForReset: true });
    const api = apiOver(world);
    expect((await readOf(api, OWNER, OWN_DIG)).first_closing_left).toBe(true);
    expect((await press(api, OWNER, OWN_DIG)).statusCode).toBe(202);
    expect(world.publicPresses).toHaveLength(1);
    await api.close();
  });

  it("a visitor pressing from their own dig while new starts wait: never the debate's first report, it waits for the reset", async () => {
    const world = worldOf({ waitsForReset: true });
    const api = apiOver(world);
    expect((await readOf(api, VISITOR, VISITOR_DIG)).first_closing_left).toBe(false);
    const response = await press(api, VISITOR, VISITOR_DIG);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "PUBLIC_DEBATE_WAITS_FOR_RESET", message: "PUBLIC_DEBATE_WAITS_FOR_RESET" });
    expect(world.publicPresses).toEqual([]);
    expect(world.opened).toBe(false);
    await api.close();
  });
});

describe("withPublicReports", () => {
  const empty: InvestigationReports = { investigation_id: null, root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null };
  const report = (version: number): PublicReportVersion => ({ report_version: version, written_at: at(version), writer: null,
    answer: { segments: [`Answer ${String(version)}.`] }, story: null, sources: [], shortened: false });

  it("names the publication as the read's id when the debate is in no investigation", () => {
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, reports: [report(3)], writing: false, now: new Date(at(30)) });
    expect(read).toMatchObject({ investigation_id: PUBLICATION, state: "CLOSED", current: 1, public_debate: true });
  });

  it("a private version still being written stays the newest: the public reports wait behind it", () => {
    const writing: InvestigationReports = { ...empty, investigation_id: INVESTIGATION, state: "CLOSED",
      versions: [{ report_version: 1, closed_at: at(1), state: "WRITING", waiting_for_digs: 0 }] };
    const read = withPublicReports(writing, { publicationRef: PUBLICATION, reports: [report(1)], writing: false, now: new Date(at(30)) });
    expect(read.versions).toEqual(writing.versions);
    expect(read.public_debate).toBe(true);
  });

  it("keeps within the contract's limit on versions: the newest stay", () => {
    const many = Array.from({ length: 40 }, (_, index) => report(index + 1));
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, reports: many, writing: true, now: new Date(at(30)) });
    expect(read.versions.at(-1)?.state).toBe("WRITING");
    expect(InvestigationReportsSchema.safeParse(read).success).toBe(true);
  });
});

describe("a page waiting for a public report that is checked before its page shows it", () => {
  const publicRead = (states: readonly ("READY" | "WRITING")[]): InvestigationReports => withPublicReports(
    { investigation_id: null, root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null },
    { publicationRef: PUBLICATION, reports: states.filter((state) => state === "READY").map((_, index) => ({ report_version: index + 1, written_at: at(index),
      writer: null, answer: { segments: ["A."] }, story: null, sources: [], shortened: false })), writing: states.includes("WRITING"), now: new Date(at(30)) });

  it("keeps waiting while the written report is not on the page yet, and stops once it shows", () => {
    let awaited = awaitedReportAfter(publicRead(["READY", "WRITING"]), null, 0);
    expect(awaited).toEqual({ version: 2, missingSince: null });
    awaited = awaitedReportAfter(publicRead(["READY"]), awaited, 1_000);
    expect(awaitedReportMissing(awaited)).toBe(true);
    awaited = awaitedReportAfter(publicRead(["READY"]), awaited, 60_000);
    expect(awaited).toEqual({ version: 2, missingSince: 1_000 });
    expect(awaitedReportAfter(publicRead(["READY", "READY"]), awaited, 90_000)).toBeNull();
  });

  it("gives up once the report stays off the page too long (it could not be written, or the check kept it off)", () => {
    const missing = { version: 2, missingSince: 0 };
    expect(awaitedReportAfter(publicRead(["READY"]), missing, REPORT_VANISHED_MAX_MS - 1)).toBe(missing);
    expect(awaitedReportAfter(publicRead(["READY"]), missing, REPORT_VANISHED_MAX_MS)).toBeNull();
  });

  it("a private debate's version never goes missing: nothing is waited for once it is not being written", () => {
    const failed: InvestigationReports = { investigation_id: INVESTIGATION, root_run_id: RUN, state: "CLOSED", digs: 0,
      versions: [{ report_version: 1, closed_at: at(1), state: "FAILED", written_at: at(2) }], current: null };
    expect(awaitedReportAfter(failed, { version: 1, missingSince: null }, 0)).toBeNull();
    const reopened: InvestigationReports = { ...failed, state: "OPEN", versions: [] };
    expect(awaitedReportAfter(reopened, { version: 1, missingSince: null }, 0)).toBeNull();
  });
});
