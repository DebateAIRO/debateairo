// The owner's own pages on a public debate. "Write my report" there writes the report on the public page (decision 13), so the read the
// owner's map and report page watch (GET /v1/runs/{id}/investigation) carries the public page's reports and the one being written there:
// after the press the pages show it being written, once it is on the page they show it written, and the map's button leads to it ("See my
// report") instead of offering a second press. A press from the map of an allowed dig on a public debate is the public debate's report
// too, never a private investigation of the dig. Private debates are unchanged. Over stand-ins for 0133's and 0136's reads, 0147's tree
// and the public read; made-up texts only.
import { describe, expect, it } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { EndGameSchema, InvestigationReportsSchema, PublicReportVersionSchema, type CorrectedEndGame, type EndGame, type InvestigationReports, type PublicReportVersion } from "@debateai/contract";
import type { InvestigationRead, InvestigationReportEntry, OwnClosingsStore, PublicReportState } from "@debateai/db";
import { withPublicReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import { publicReportCopyOf } from "../../apps/api/src/public-tree.js";
import { PublicDebateUnavailableError } from "../../apps/api/src/publications.js";
import { canAskForReport, reportStageOf } from "../../apps/ui/lib/v4/reportWriting.js";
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
/** What the public page's report says of the thing the person asked for: its end game, a corrected one, or the advice line alone. */
type PageSays = Pick<PublicReportVersion, "end_game" | "advice_line">;
const HARMLESS: EndGame = EndGameSchema.parse({
  asked_for: "A made-up loaf", title: "A made-up two-day loaf",
  parts: [{ heading: null, lines: [{ text: "Flour: 500 g", state: "SETTLED", other: null, why: null, unargued_amount: false }] }],
  choices: [], reasons: { why_this_version: "It rises in a home oven.", stands_against: "", what_next: "Bake one loaf first." },
  open: [], set_aside: [], checking_changed: null, builds_on: null, harm: false
});
const HARMFUL: EndGame = { ...HARMLESS, harm: true };
const CORRECTED: CorrectedEndGame = { harm: true, corrected: { answer: ["A made-up corrected loaf"], details: ["A made-up corrected reason."] } };
const at = (minute: number) => `2026-11-05T09:${String(minute).padStart(2, "0")}:00.000Z`;

/**
 * A report press on the public page, as 0147 keeps it: its writer and outcome (null: being written), whether the page shows it, and whether
 * the page's sweep left it off (0147's page skip).
 */
type PublicPress = { writer: string; outcome: "READY" | "FAILED" | null; shown: boolean; keptOff?: boolean; says?: PageSays;
  /** Migration 0206: the page's check refused it (a skip REFUSED), with its record's codes (null: the record is not there). */
  refused?: { outcome: "BLOCK" | "UNSURE"; rules: number[]; ground: string } | null };
type World = {
  waitsForReset: boolean;
  publicPresses: PublicPress[];
  /** The owner's private closings (one investigation for any run of theirs): what a private press closed. */
  closings: InvestigationRead["closings"][number][];
  reports: InvestigationReportEntry[];
  /** Whether a private investigation was opened (0133's open). */
  opened: boolean;
  /** The public page cannot be read for the moment: the public read is null, or says so to a caller that asks it to (publications.ts). */
  pageUnread?: boolean;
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
    openRootContent: async (_root, items) => items.map(() => CONTENT), readReportEndGames: async () => new Map(), readAdviceLine: async () => null
  };
}

const closingsStore = (world: World): OwnClosingsStore => ({
  countPublicReports: async (ownerRef) => {
    const kept = world.publicPresses.filter((version) => version.outcome !== "FAILED");
    return { own: kept.filter((version) => version.writer === ownerRef).length, all: kept.length };
  }
});

/** 0195's states as the database answers them for `asker` (who may ask is the database's own rule, tested on real rows). */
const statesOf = (world: World, asker: string): PublicReportState[] => world.publicPresses.map((version, index) => ({
  report_version: index + 1, requested_at: at(5 + index), recorded_at: version.outcome === null ? null : at(20 + index), own: version.writer === asker,
  state: version.outcome === null ? "WRITING" : version.outcome === "FAILED" ? "FAILED" : version.shown ? "ON_PAGE" : version.keptOff === true ? "KEPT_OFF" : "CHECKING"
}));

/** The public page's reports as the public read serves them: the shown ones, with their numbers on the page. */
const pageReports = (world: World): PublicReportVersion[] => world.publicPresses.flatMap((version, index) => version.shown ? [{
  report_version: index + 1, written_at: at(20 + index), writer: version.writer === VISITOR.authenticated.ownerRef ? "visitor-pseudonym" : "owner-pseudonym",
  answer: { segments: [`The made-up public answer ${String(index + 1)}.`] }, story: null, sources: [], shortened: false, ...version.says
}] : []);

function apiOver(world: World) {
  return buildApi({
    // The first question and its run, as the mailed PDF reads them; no other read of the application is asked here.
    application: { readRunAnswer: async () => ({ question_line: "A made-up question?" }), readRun: async () => ({}) } as unknown as AskApplication,
    sessions: testSessionApplication([OWNER, VISITOR]),
    allowedOrigin: TEST_APP_ORIGIN,
    investigationReports: reportPorts(world),
    askRoom: { readRoom: async () => ({ room: "FITS", scope: null, resetsAt: null, waitingRunRef: null, planId: "FREE",
      ...(world.waitsForReset ? { newStarts: "BLOCKED_UNTIL_RESET" } : {}) }) } as never,
    publicTree: {
      pool: {} as never,
      ownPage: { holdsPrivateDig: async () => false, standsSince: async () => null },
      tree: {
        // The debate itself, and the two allowed digs on it; the private debate is in no public tree.
        readTreeOfRun: async (runId: string) => runId === RUN ? { publication_ref: PUBLICATION, dig_update_id: null }
          : runId === OWN_DIG || runId === VISITOR_DIG ? { publication_ref: PUBLICATION, dig_update_id: DIG_UPDATE } : null,
        readReportStates: async (ownerRef: string, publicationRef: string) => publicationRef === PUBLICATION ? statesOf(world, ownerRef) : null,
        // 0206's reader as the database answers it: the asker's own refused reports only (who may ask: tests/integration/public-tree-flow.test.ts).
        readOwnReportRefusals: async (ownerRef: string, publicationRef: string) => publicationRef !== PUBLICATION ? [] : world.publicPresses.flatMap((version, index) =>
          version.writer === ownerRef && version.refused !== undefined
            ? [{ report_version: index + 1, ...(version.refused ?? { outcome: null, rules: null, ground: null }) }] : []),
        // 0147's open: one report at a time; a press while one is written answers that one.
        openReport: async (ownerRef: string, _publicationRef: string, reportId: string) => {
          const writing = world.publicPresses.findIndex((version) => version.outcome === null);
          if (writing >= 0) return { outcome: "WRITING", reportId, reportVersion: writing + 1, carrierRunId: RUN };
          world.publicPresses.push({ writer: ownerRef, outcome: null, shown: false });
          return { outcome: "WRITING", reportId, reportVersion: world.publicPresses.length, carrierRunId: RUN };
        }
      } as never,
      contributions: {} as never,
      readPublicPageForDig: async () => null,
      readPublicDebate: async (publicationRef: string, read?: Readonly<{ sayUnavailable?: true }>) => {
        if (world.pageUnread === true && read?.sayUnavailable === true) throw new PublicDebateUnavailableError();
        return publicationRef === PUBLICATION && world.pageUnread !== true ? ({ public_ref: PUBLICATION, reports: pageReports(world) } as never) : null;
      }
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
/** What one version says of the thing the person asked for, and nothing else of it. */
const saidBy = (version: InvestigationReports["versions"][number] | undefined): object =>
  Object.fromEntries(Object.entries(version ?? {}).filter(([key]) => key === "end_game" || key === "advice_line"));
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
    // Its start is when it was asked for, so a reload never says it started when the page was opened.
    expect(read.versions[0]).toEqual({ report_version: 1, closed_at: at(5), state: "WRITING", waiting_for_digs: 0 });
    expect(read.state).toBe("CLOSED");
    // The map's waiting card and "See my report"; no strip to press again.
    const stage = reportStageOf(read);
    expect(stage).toEqual({ kind: "WRITING", version: 1 });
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

  // Stage 1 "one answer": what the page's report says of the thing the person asked for, the owner's own read and the mailed PDF say too.
  it.each([
    ["its end game, one that can harm", { end_game: HARMFUL }],
    ["its end game, a harmless one", { end_game: HARMLESS }],
    ["the end game as staff corrected it", { end_game: CORRECTED }],
    ["the advice line alone", { advice_line: true }],
    ["neither", {}]
  ] satisfies [string, PageSays][])("the page's report says %s: so do the owner's read, beside a private version, and the mailed PDF", async (_name, says) => {
    const world = worldOf({
      closings: [{ report_version: 1, closed_at: at(1), reopened_at: null, report_ref: null, report_written_at: null }],
      reports: [{ report_version: 1, report_id: REPORT_ID, outcome: "READY", story_outcome: "READY", failure_code: null, covered_rewrite_id: null,
        covered_rewrite_recorded_at: null, ladder_step: 1, left_out: 0, spent_micros: 0, recorded_at: at(2), content: { sealed: true } }],
      publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: true, says }]
    });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "READY"], [2, "READY"]]);
    expect(saidBy(read.versions[0])).toEqual({});
    expect(saidBy(read.versions[1])).toEqual(says);
    const mailed = await api.readReportForMail(OWNER.authenticated.ownerRef, RUN);
    expect(mailed!.version.report_version).toBe(2);
    expect(saidBy(mailed!.version)).toEqual(says);
    await api.close();
  });

  // The public page itself answers "busy" then; these two reads do not: the person still has their own report.
  it("a public page that cannot be read for the moment: the owner's read and the mailed PDF are the private read alone, never an error", async () => {
    const world = worldOf({
      closings: [{ report_version: 1, closed_at: at(1), reopened_at: null, report_ref: null, report_written_at: null }],
      reports: [{ report_version: 1, report_id: REPORT_ID, outcome: "READY", story_outcome: "READY", failure_code: null, covered_rewrite_id: null,
        covered_rewrite_recorded_at: null, ladder_step: 1, left_out: 0, spent_micros: 0, recorded_at: at(2), content: { sealed: true } }],
      publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: true, says: { end_game: HARMFUL } }], pageUnread: true
    });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.versions).toEqual([expect.objectContaining({ report_version: 1, state: "READY", answer: CONTENT.answer })]);
    expect(read).toMatchObject({ investigation_id: INVESTIGATION, current: 1 });
    expect(read).not.toHaveProperty("public_debate");
    expect((await api.readReportForMail(OWNER.authenticated.ownerRef, RUN))!.version).toEqual(read.versions[0]);
    // The page reads again: its report is there, as before.
    world.pageUnread = false;
    expect((await readOf(api)).versions.map((version) => saidBy(version))).toEqual([{}, { end_game: HARMFUL }]);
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

  it("numbers the public reports on after a report written while the debate was private, the owner's failed one included", async () => {
    const world = worldOf({
      closings: [{ report_version: 1, closed_at: at(1), reopened_at: null, report_ref: null, report_written_at: null }],
      reports: [{ report_version: 1, report_id: REPORT_ID, outcome: "READY", story_outcome: "READY", failure_code: null, covered_rewrite_id: null,
        covered_rewrite_recorded_at: null, ladder_step: 1, left_out: 0, spent_micros: 0, recorded_at: at(2), content: { sealed: true } }],
      publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "FAILED", shown: false }, { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: true }]
    });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.investigation_id).toBe(INVESTIGATION);
    expect(read.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "READY"], [2, "FAILED"], [3, "READY"]]);
    expect(read.current).toBe(3);
    expect(read.versions[2]).toMatchObject({ answer: { segments: ["The made-up public answer 2."] } });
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

describe("a public report that could not be written, or that the page's check kept off the page", () => {
  it("the owner's own failed report shows as failed, and the map offers \"Write it again\", which writes a new report", async () => {
    const world = worldOf();
    const api = apiOver(world);
    await press(api);
    world.publicPresses[0]!.outcome = "FAILED";
    const read = await readOf(api);
    expect(read.versions).toEqual([{ report_version: 1, closed_at: at(5), state: "FAILED", written_at: at(20) }]);
    expect(read.state).toBe("CLOSED");
    const stage = reportStageOf(read);
    expect(stage).toEqual({ kind: "FAILED", version: 1 });
    expect(canAskForReport(stage)).toBe(true);
    // A failed report was not the debate's first: the next press still is.
    expect(read.first_closing_left).toBe(true);
    expect((await press(api)).json()).toEqual({ state: "WRITING", report_version: 2, waiting_for_digs: 0 });
    expect((await readOf(api)).versions.map((version) => version.state)).toEqual(["FAILED", "WRITING"]);
    await api.close();
  });

  it("a report the page's check kept off the page is not shown as written: it reads as failed, so it can be written again", async () => {
    const world = worldOf({ publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true }] });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.versions).toEqual([{ report_version: 1, closed_at: at(5), state: "FAILED", written_at: at(20) }]);
    expect(read.current).toBeNull();
    await api.close();
  });

  // Migration 0206: the person who pressed for it is told the check kept it off the page, and why, from its record's codes.
  it("the owner's own report the page's check refused says so, with why; one kept off for any other cause still reads as failed", async () => {
    const world = worldOf({ publicPresses: [
      { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true, refused: { outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" } },
      { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true, refused: { outcome: "BLOCK", rules: [1, 3], ground: "TERMS" } },
      { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true, refused: { outcome: "UNSURE", rules: [], ground: "TERMS" } },
      { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true, refused: null },
      { writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true }
    ] });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.versions).toEqual([
      { report_version: 1, closed_at: at(5), state: "FAILED", written_at: at(20), kept_off: true, refusal: { grounds: ["PERSONAL_DATA"], certainty: "REFUSED_OR_DOUBTED" } },
      { report_version: 2, closed_at: at(6), state: "FAILED", written_at: at(21), kept_off: true, refusal: { grounds: ["PERSONAL_DATA", "CONTENT"], certainty: "REFUSED_OR_DOUBTED" } },
      { report_version: 3, closed_at: at(7), state: "FAILED", written_at: at(22), kept_off: true, refusal: { grounds: ["CONTENT"], certainty: "DOUBTED" } },
      { report_version: 4, closed_at: at(8), state: "FAILED", written_at: at(23), kept_off: true },
      { report_version: 5, closed_at: at(9), state: "FAILED", written_at: at(24) }
    ]);
    // Another person's refused report is never in the owner's read, with or without its reason.
    const visitors = worldOf({ publicPresses: [{ writer: VISITOR.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true,
      refused: { outcome: "BLOCK", rules: [3], ground: "PERSONAL_DATA" } }] });
    const other = apiOver(visitors);
    expect((await readOf(other)).versions).toEqual([]);
    await Promise.all([api.close(), other.close()]);
  });

  it("a written report the check has not decided on yet stays \"being written\" until the page shows it", async () => {
    const world = worldOf({ publicPresses: [{ writer: OWNER.authenticated.ownerRef, outcome: "READY", shown: false }] });
    const api = apiOver(world);
    expect((await readOf(api)).versions).toEqual([{ report_version: 1, closed_at: at(5), state: "WRITING", waiting_for_digs: 0 }]);
    world.publicPresses[0]!.shown = true;
    expect((await readOf(api)).versions[0]).toMatchObject({ report_version: 1, state: "READY" });
    await api.close();
  });

  it("a visitor's failed or kept-off report is left out of the owner's pages: it was never the owner's to write again", async () => {
    const world = worldOf({ publicPresses: [
      { writer: VISITOR.authenticated.ownerRef, outcome: "READY", shown: true },
      { writer: VISITOR.authenticated.ownerRef, outcome: "FAILED", shown: false },
      { writer: VISITOR.authenticated.ownerRef, outcome: "READY", shown: false, keptOff: true }
    ] });
    const api = apiOver(world);
    const read = await readOf(api);
    expect(read.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "READY"]]);
    expect(reportStageOf(read)).toEqual({ kind: "DONE", version: 1 });
    // The visitor's own dig map shows their own failed and kept-off reports.
    const theirs = await readOf(api, VISITOR, VISITOR_DIG);
    expect(theirs.versions.map((version) => version.state)).toEqual(["READY", "FAILED", "FAILED"]);
    await api.close();
  });
});

describe("withPublicReports", () => {
  const empty: InvestigationReports = { investigation_id: null, root_run_id: RUN, state: "OPEN", digs: 0, versions: [], current: null };
  const report = (version: number): PublicReportVersion => ({ report_version: version, written_at: at(version), writer: null,
    answer: { segments: [`Answer ${String(version)}.`] }, story: null, sources: [], shortened: false });
  const state = (version: number, kind: PublicReportState["state"], own = true): PublicReportState =>
    ({ report_version: version, state: kind, requested_at: "2026-11-05 09:00:00+00", recorded_at: kind === "WRITING" ? null : "2026-11-05 09:03:00+00", own });

  it("names the publication as the read's id when the debate is in no investigation, and reads Postgres times as ISO", () => {
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, states: [state(1, "ON_PAGE", false)], reports: [report(1)] });
    expect(read).toMatchObject({ investigation_id: PUBLICATION, state: "CLOSED", current: 1, public_debate: true });
    expect(read.versions[0]).toMatchObject({ closed_at: "2026-11-05T09:00:00.000Z", written_at: at(1) });
  });

  it("leaves out a version never started, and turns an older one still marked in progress into the owner's failure", () => {
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, reports: [],
      states: [state(1, "NOT_STARTED"), state(2, "WRITING"), state(3, "TAKEN_OFF"), state(4, "CHECKING", false)] });
    expect(read.versions.map((version) => [version.report_version, version.state])).toEqual([[1, "FAILED"], [2, "FAILED"], [3, "WRITING"]]);
  });

  it("a report shown on the page whose content did not open is the owner's failure, or left out", () => {
    expect(withPublicReports(empty, { publicationRef: PUBLICATION, reports: [], states: [state(1, "ON_PAGE")] }).versions[0]!.state).toBe("FAILED");
    expect(withPublicReports(empty, { publicationRef: PUBLICATION, reports: [], states: [state(1, "ON_PAGE", false)] }).versions).toEqual([]);
  });

  it("a private version still being written stays the newest: the public reports wait behind it", () => {
    const writing: InvestigationReports = { ...empty, investigation_id: INVESTIGATION, state: "CLOSED",
      versions: [{ report_version: 1, closed_at: at(1), state: "WRITING", waiting_for_digs: 0 }] };
    const read = withPublicReports(writing, { publicationRef: PUBLICATION, reports: [report(1)], states: [state(1, "ON_PAGE")] });
    expect(read.versions).toEqual(writing.versions);
    expect(read.public_debate).toBe(true);
  });

  it("a page copy that kept a reservation is served to the owner as READY_WITH_RESERVATION; an earlier copy without it as READY", () => {
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, states: [state(1, "ON_PAGE"), state(2, "ON_PAGE")],
      reports: [report(1), { ...report(2), state: "READY_WITH_RESERVATION", web_checked: false }] });
    expect(read.versions.map((version) => version.state)).toEqual(["READY", "READY_WITH_RESERVATION"]);
    expect(InvestigationReportsSchema.safeParse(read).success).toBe(true);
  });

  it("copies the end game or the advice line of the page's report, never both, on every version that is on the page", () => {
    const says: readonly PageSays[] = [{ end_game: HARMFUL }, { end_game: HARMLESS }, { end_game: CORRECTED }, { advice_line: true }, {},
      { end_game: CORRECTED, advice_line: true }];
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, states: says.map((_, index) => state(index + 1, "ON_PAGE")),
      reports: says.map((said, index) => ({ ...report(index + 1), ...said })) });
    expect(read.versions.map(saidBy)).toEqual([{ end_game: HARMFUL }, { end_game: HARMLESS }, { end_game: CORRECTED }, { advice_line: true }, {},
      { end_game: CORRECTED }]);
    expect(read.current).toBe(6);
  });

  it("the page's copy keeps neither the report's state nor its web flag, whatever the runner sealed: the release before parses it strictly", () => {
    const sealed = { v: 1, answer: { segments: ["A made-up answer."] }, story: STORY, sources: [], paths: [], shortened: false };
    for (const extra of [{ state: "READY_WITH_RESERVATION", web_checked: false }, { state: "READY", web_checked: true }, {}, { state: "FAILED", web_checked: "no" }]) {
      expect(Object.keys(publicReportCopyOf({ ...sealed, ...extra })!).sort()).toEqual(["answer", "paths", "shortened", "sources", "story"]);
    }
    // A copy without a readable answer is no copy.
    expect(publicReportCopyOf({ ...sealed, answer: null })).toBeNull();
    // The copy reads back through the public read's own schema, with its writer and date.
    expect(PublicReportVersionSchema.safeParse({ ...publicReportCopyOf({ ...sealed, state: "READY", web_checked: true }), report_version: 1, written_at: at(1),
      writer: null }).success).toBe(true);
  });

  it("keeps within the contract's limit on versions: the newest stay", () => {
    const states = [...Array.from({ length: 40 }, (_, index) => state(index + 1, "ON_PAGE")), state(41, "WRITING")];
    const reports = Array.from({ length: 40 }, (_, index) => report(index + 1));
    const read = withPublicReports(empty, { publicationRef: PUBLICATION, reports, states });
    expect(read.versions.at(-1)?.state).toBe("WRITING");
    expect(InvestigationReportsSchema.safeParse(read).success).toBe(true);
  });
});
