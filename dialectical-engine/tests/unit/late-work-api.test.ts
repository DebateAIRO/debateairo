// tests/unit/late-work-api.test.ts
// Late, not lost (0239), the API's and the page's half: a late story reads as still being written, with the reason its page words it by,
// whatever its age; the report's versions say they are being tried again, or that the team is looking into it; the person's page says so
// in calm words; the team's list is read behind the AI problems door and "Try again" is the Owner's alone, with the alert, a press
// that does something twice answering ALREADY; the team's email holds ids and codes only; and the admission estimate holds a story while
// it is tried again. Data is made up.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LateWorkPressParamsSchema, type Answer, type AnswerStory } from "@debateai/contract";
import type { LateWorkMailClaim, LateWorkOwnItem } from "@debateai/db";
import { renderMail } from "@debateai/mail-templates";
import { STORY_LATE_REASONS, deriveStoryStatus } from "@debateai/story";
import { readInvestigationReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import { drainLateWorkMail, lateWorkMailParams } from "../../apps/api/src/late-work-mail.js";
import { PREVIEW_UNFINISHED_RUNS_SQL } from "../../apps/api/src/preview-budget-estimate.js";
import { registerLateWorkRoutes } from "../../apps/api/src/staff/late-work.js";
import { RepositoryAnswerStoryApplication } from "../../apps/api/src/stories.js";
import * as fixture from "../../apps/ui/lib/v3/storyFixture.js";
import { buildV4Map } from "../../apps/ui/lib/v4/mapModel.js";
import { createSeed } from "../../tools/v4-mock-api/seed.js";

const ITEM = "a1000000-0000-4000-8000-000000000001";
const RUN = "a2000000-0000-4000-8000-000000000002";
const INVESTIGATION = "a3000000-0000-4000-8000-000000000003";
const OWNER = "a4000000-0000-4000-8000-000000000004";
const v4English = JSON.parse(readFileSync(resolve("apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;

describe("a late story reads as still being written", () => {
  const base = { answerHasVerdict: true, answerCreatedAt: new Date("2026-12-01T00:00:00Z"), now: new Date("2026-12-08T00:00:00Z") };
  it("while it is tried again, and once the team has it, however old; never as unavailable", () => {
    expect(deriveStoryStatus({ ...base, stored: null, late: "RETRYING" })).toEqual({ status: "WRITING", unavailableReason: "STORY_LATE" });
    expect(deriveStoryStatus({ ...base, stored: null, late: "GIVEN_UP" })).toEqual({ status: "WRITING", unavailableReason: "STORY_LATE_TEAM" });
    expect(STORY_LATE_REASONS).toEqual({ retrying: "STORY_LATE", withTheTeam: "STORY_LATE_TEAM" });
    // Not late: the waiting window as before.
    expect(deriveStoryStatus({ ...base, stored: null, late: null })).toEqual({ status: "UNAVAILABLE", unavailableReason: "STORY_WINDOW_PASSED" });
  });

  it("the owner's read asks the late item by the answer's own run, and a read that is not the owner's reads none", async () => {
    const asked: unknown[] = [];
    const items: LateWorkOwnItem[] = [{ kind: "STORY", item_id: ITEM, answer_version: 1, investigation_id: null, report_version: null, state: "GIVEN_UP" }];
    const stories = new RepositoryAnswerStoryApplication({ readForAnswer: async () => null, readStoryAnchor: async () => null },
      { readOwn: async (ownerRef, runId) => { asked.push([ownerRef, runId]); return items; } });
    expect(await stories.readStoryLate({ answerId: ITEM.toUpperCase(), runId: RUN, ownership: { ownerRef: OWNER, legacyAskerId: null } })).toBe("GIVEN_UP");
    expect(await stories.readStoryLate({ answerId: RUN, runId: RUN, ownership: { ownerRef: OWNER, legacyAskerId: null } })).toBeNull();
    expect(await stories.readStoryLate({ answerId: ITEM, runId: RUN, ownership: { ownerRef: null, legacyAskerId: "legacy" } })).toBeNull();
    expect(asked).toEqual([[OWNER, RUN], [OWNER, RUN]]);
  });
});

describe("the person's page says a late short answer is late, calmly", () => {
  const seed = createSeed(fixture);
  const answerId = "aaaa5715-1111-4111-8111-111111111111";
  const answer = seed.answer({ answerId, runRef: RUN, question: "Should a small town build a sea wall?", askedAt: "2026-11-07T09:00:00.000Z",
    servedAt: "2026-11-07T09:30:00.000Z", web: "PAID" }) as Answer;
  const writing = (reason: string | null): AnswerStory => ({ ...seed.story(answerId, "WRITING", "2026-11-07T09:31:00.000Z"), status: "WRITING", unavailable_reason: reason,
    story: null } as AnswerStory);
  it("tried again, or with the team, whether or not the page still waits; not late otherwise", () => {
    expect(buildV4Map({ runId: RUN, answer, story: writing("STORY_LATE") }).storyLate).toBe("RETRYING");
    expect(buildV4Map({ runId: RUN, answer, story: writing("STORY_LATE_TEAM"), storyGaveUp: true })).toMatchObject({ storyLate: "WITH_THE_TEAM", storyState: "UNAVAILABLE" });
    expect(buildV4Map({ runId: RUN, answer, story: writing(null) }).storyLate).toBeUndefined();
  });

  it("the sentences: late, still being worked on or looked into by the team, and nothing lost; no code, no model, no error", () => {
    expect([v4English["v4.story.lateRetrying"], v4English["v4.story.lateWithTheTeam"], v4English["v4.investigation.lateRetrying"],
      v4English["v4.investigation.lateWithTheTeam"]]).toEqual([
      "The short answer is taking longer than usual. We are still working on it, and nothing is lost: everything the AIs found is here.",
      "The short answer is taking longer than usual. Our team is looking into it, and nothing is lost: everything the AIs found is here.",
      "Your report is taking longer than usual. We are still working on it, and nothing is lost. This page fills in by itself.",
      "Your report is taking longer than usual. Our team is looking into it, and nothing is lost. You can also write it again now."]);
  });
});

describe("a late report's versions", () => {
  const closing = (version: number) => ({ report_version: version, closed_at: "2026-12-08T10:00:00Z", reopened_at: null });
  function ports(input: Readonly<{ closings: ReturnType<typeof closing>[]; reports: unknown[]; late: LateWorkOwnItem[] }>): InvestigationReportPorts {
    return {
      reports: { read: async () => ({ investigation: { investigation_id: INVESTIGATION, root_run_id: RUN, state: "closed", members: [], closings: input.closings },
        reports: input.reports, waiting: 0 }) as never },
      investigations: {} as never, owns: async () => true, openRootContent: async () => [],
      readLate: async (ownerRef, rootRunId) => { expect([ownerRef, rootRunId]).toEqual([OWNER, RUN]); return input.late; }
    };
  }
  const late = (version: number, state: "RETRYING" | "GIVEN_UP"): LateWorkOwnItem =>
    ({ kind: "REPORT", item_id: ITEM, answer_version: null, investigation_id: INVESTIGATION, report_version: version, state });
  it("a version tried again says so while it is written; one the team has after its day says so beside its Write it again", async () => {
    const writing = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ closings: [closing(1)], reports: [], late: [late(1, "RETRYING")] }));
    expect(writing?.versions).toEqual([expect.objectContaining({ report_version: 1, state: "WRITING", late: "RETRYING" })]);
    const failed = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ closings: [closing(1)],
      reports: [{ report_version: 1, report_id: ITEM, outcome: "FAILED", recorded_at: "2026-12-09T10:00:00Z", content: null }], late: [late(1, "GIVEN_UP")] }));
    expect(failed?.versions).toEqual([expect.objectContaining({ report_version: 1, state: "FAILED", late: "WITH_THE_TEAM" })]);
    const plain = await readInvestigationReports({ ownerRef: OWNER, runId: RUN }, ports({ closings: [closing(1)], reports: [], late: [] }));
    expect(plain?.versions[0]).not.toHaveProperty("late");
  });
});

describe("the team's list and Try again", () => {
  function world(input: Readonly<{ designation?: string; unlocked?: boolean }> = {}) {
    const handlers = new Map<string, (request: unknown, reply: unknown) => Promise<unknown>>();
    const presses: unknown[] = [];
    const alerts: unknown[] = [];
    const reads: unknown[] = [];
    let pressed = 0;
    const authentication = { context: { userId: "u", staffId: "s", designation: input.designation ?? "OWNER" }, baseSession: { tokenHash: "t" } };
    registerLateWorkRoutes((method, path, handler) => { handlers.set(`${method} ${path}`, handler as never); },
      () => ({ readingOffered: true, repository: {
        readList: async (_context, _token, days, offered) => { reads.push([days, offered]); return { items: [], may_press: input.designation !== "MEMBER" }; },
        press: async (value) => { presses.push(value); pressed += 1; return { outcome: pressed === 1 ? "PRESSED" as const : "ALREADY" as const, round: 2 }; } } }),
      () => ({ requireCapability: async () => undefined, assertCurrent: async () => undefined }) as never,
      () => ({ mutation: async (value: unknown) => { alerts.push(value); return { schema: "staff-alert-v1" } as never; } }),
      () => authentication as never, async () => input.unlocked ?? true);
    const reply = { header: () => reply };
    const call = (key: string, request: object = {}) => handlers.get(key)!({ params: {}, body: {}, query: {}, ...request }, reply);
    return { call, presses, alerts, reads };
  }
  const press = { params: { kind: "STORY", item: ITEM }, body: { operation_id: "a5000000-0000-4000-8000-000000000005" } };

  it("is read behind the AI problems door, the reading setting handed in; the database says who may press", async () => {
    const here = world({ designation: "MEMBER" });
    expect(await here.call("GET /v1/admin/late-work", { query: { days: "30" } })).toEqual({ items: [], may_press: false });
    expect(here.reads).toEqual([[30, true]]);
  });

  it("Try again: the Owner only, with the alert; a member is refused and nothing is pressed; locked tools change nothing", async () => {
    const member = world({ designation: "MEMBER" });
    await expect(member.call("POST /v1/admin/late-work/:kind/:item/retry", press)).rejects.toMatchObject({ status: 403, code: "STAFF_REQUEST_REFUSED" });
    expect([member.presses, member.alerts]).toEqual([[], []]);
    const locked = world({ unlocked: false });
    await expect(locked.call("POST /v1/admin/late-work/:kind/:item/retry", press)).rejects.toMatchObject({ status: 503, code: "STAFF_ALERT_UNAVAILABLE" });
    expect(locked.presses).toEqual([]);
    const owner = world();
    expect(await owner.call("POST /v1/admin/late-work/:kind/:item/retry", press)).toEqual({ outcome: "PRESSED", round: 2 });
    expect(owner.presses).toEqual([expect.objectContaining({ kind: "STORY", itemId: ITEM, operationId: press.body.operation_id })]);
    expect(owner.alerts).toEqual([expect.objectContaining({ event: "GRANT", reason: { code: "SECURITY_RESPONSE" } })]);
    // A second press while the first one's try is queued does nothing twice: the database answers ALREADY.
    expect(await owner.call("POST /v1/admin/late-work/:kind/:item/retry", press)).toEqual({ outcome: "ALREADY", round: 2 });
    expect(LateWorkPressParamsSchema.safeParse({ kind: "OTHER", item: ITEM }).success).toBe(false);
  });
});

describe("the team's email after a day", () => {
  const claim: LateWorkMailClaim = { kind: "STORY", item_id: ITEM, run_id: RUN, answer_version: 1, investigation_id: null, report_version: null,
    round: 1, tries: 16, last_failure_code: "STORY_TRANSPORT_DEATH", claim: "a6000000-0000-4000-8000-000000000006" };
  it("holds the step, the ids, the tries, the last code and the team page's link: nothing of the debate, nobody's address", () => {
    const params = lateWorkMailParams(claim, "https://dezbatere.ro");
    expect(params).toEqual({ step: "debate's story", itemId: ITEM, runId: RUN, tries: "16", failureCode: "STORY_TRANSPORT_DEATH",
      teamUrl: "https://dezbatere.ro/admin/team?tab=problems", story: "true", report: "false" });
    const mail = renderMail("LATE_WORK_STUCK", "en", params);
    const text = JSON.stringify(mail);
    expect(text).toContain(ITEM);
    expect(text).toContain("STORY_TRANSPORT_DEATH");
    expect(text).toContain("Try again");
    expect(text).not.toMatch(/@/u);
    const report = renderMail("LATE_WORK_STUCK", "en", lateWorkMailParams({ ...claim, kind: "REPORT" }, "https://dezbatere.ro"));
    expect(JSON.stringify(report)).toContain("can write this report again");
  });

  it("goes once to the support address, and its row is marked sent; a send that fails is marked for another try", async () => {
    const sent: Array<Readonly<{ to: string; templateId: string }>> = [];
    const done: unknown[] = [];
    let failing = false;
    const repository = { claimMail: async () => [claim], completeMail: async (...args: unknown[]) => { done.push(args); return "RECORDED" as const; } };
    const mail = { sendTemplated: async (value: { to: string; templateId: string }) => { if (failing) throw new Error("down"); sent.push(value); } };
    expect(await drainLateWorkMail({ repository, mail: mail as never, publicAppUrl: "https://dezbatere.ro" })).toBe(1);
    expect(sent.map((value) => [value.to, value.templateId])).toEqual([["support@dezbatere.ro", "LATE_WORK_STUCK"]]);
    failing = true;
    expect(await drainLateWorkMail({ repository, mail: mail as never, publicAppUrl: "https://dezbatere.ro" })).toBe(0);
    expect(done).toEqual([["STORY", ITEM, claim.claim, true], ["STORY", ITEM, claim.claim, false]]);
  });
});

describe("the admission estimate holds a story while it is tried again", () => {
  it("whatever the gap since its last call, as a story still being written is held", () => {
    const flat = PREVIEW_UNFINISHED_RUNS_SQL.replace(/\s+/gu, " ");
    expect(flat).toContain("AND NOT EXISTS (SELECT 1 FROM serve.answer_story AS story WHERE story.run_id = run.run_id) AND NOT identity.dig_is_settled(run.run_id)"
      + " AND (EXISTS (SELECT 1 FROM ledger.ledger_entry AS entry WHERE entry.run_id = run.run_id AND entry.action_kind = 'MODEL_CALL'"
      + " AND entry.finished_at > clock_timestamp() - make_interval(secs => $2::integer)) OR identity.run_story_is_late(run.run_id))");
  });
});
