// tests/unit/copy-notices.test.ts
// The notices to people who keep a private copy of a public debate (0269): what each mail says, that it says nothing of the debate, the
// reviewer or the reporter, how a notice is settled, and that with PRIVATE_COPY_OFFERED off the API's loop asks nothing. And a dig a review
// hid is served by no route of its run or its answer, and left out of the person's list, while it is hidden; her data export is not changed.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildApi, type AskApplication } from "@debateai/api";
import { AnswerIndexSchema, contractInventory, type AnswerIndex } from "@debateai/contract";
import { renderMail } from "@debateai/mail-templates";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from "../support/httpSession.js";
import { closedCopyErasureOf } from "../../apps/api/src/private-copy.js";
import { hiddenByReview, readOwnerAnswer, readOwnerRun, type OwnerReadDeps } from "../../apps/api/src/owner-read.js";
import { CopyNoticeReconciler, copyNoticeParams, type CopyNoticeClaim, type CopyNoticeOutcome, type CopyNoticeRepository } from "../../apps/api/src/copy-notices.js";

const LINKS = { copyUrl: "https://dezbatere.ro/public/debate/11111111-1111-4111-8111-111111111111/private-copy", termsUrl: "https://dezbatere.ro/terms" };
/**
 * Words that must never reach these mails: a reason beyond the closed notice's one general sentence, a rule or its category, a reporter, a
 * team member or a decision, a person's pseudonym, the debate's question.
 */
const NEVER = new RegExp([
  "reason", "report(?:ed|er|s)?", "flag(?:ged)?", "complain", "staff", "team member", "moderat", "decid", "decision", "admin",
  "hate", "harass", "threat", "violen", "sexual", "spam", "copyright", "illegal", "misinformation", "personal data", "privacy",
  "rule", "section", "clause", "§", "Quiet Heron", "Gentle Finch", "Steady Lark", "ferry", "pier"
].join("|"), "iu");
/** The closed notice's one general reason, the same for every copy (the catalogue's fixed words). */
const GENERAL_REASON = "was taken off the site because it contained content our Terms don't allow.";

describe("the notices to people who keep a private copy", () => {
  it("COPY_CLOSED says the copy is closed and the day it will be deleted, and links to the copy's page and the Terms", () => {
    const mail = renderMail("COPY_CLOSED", "en", copyNoticeParams({ kind: "COPY_CLOSED", deleteOn: "2027-01-12", hiddenCount: null }, LINKS));
    expect(mail.subject).toBe("Your private copy of a public debate is closed");
    expect(mail.text).toContain("A public debate you kept a private copy of was taken off the site because it contained content our Terms don't allow. "
      + "Your copy is built on that debate, so it is closed too: nobody can read it, and nothing more can be written on it. "
      + "This is about the public debate, not about anything you wrote. We will delete the copy and every dig on it on 12 January 2027. "
      + "You can delete it sooner from the copy's page.");
    // The general reason is said once, and nothing more of why.
    expect(mail.text.split(GENERAL_REASON)).toHaveLength(2);
    expect(mail.text).toContain("Open the copy's page");
    expect(mail.text).toContain(LINKS.copyUrl);
    expect(mail.text).toContain(LINKS.termsUrl);
    expect(mail.text).not.toMatch(NEVER);
  });

  it("only the closed notice gives the general reason; the other two give none", () => {
    for (const kind of ["COPY_PART_CHANGED", "COPY_OPEN_AGAIN"] as const) {
      const mail = renderMail(kind, "en", copyNoticeParams({ kind, deleteOn: null, hiddenCount: 1 }, LINKS));
      expect(mail.text).not.toContain(GENERAL_REASON);
      expect(mail.text).not.toMatch(/don't allow|not allowed|because/iu);
    }
  });

  it("COPY_PART_CHANGED says part changed, and how many digs are hidden only when some are", () => {
    const none = renderMail("COPY_PART_CHANGED", "en", copyNoticeParams({ kind: "COPY_PART_CHANGED", deleteOn: null, hiddenCount: 0 }, LINKS));
    expect(none.subject).toBe("A public debate you have a private copy of has changed");
    expect(none.text).toContain("Our team reviewed a public debate you keep a private copy of, and part of it changed.");
    expect(none.text).not.toContain("is hidden");
    const some = renderMail("COPY_PART_CHANGED", "en", copyNoticeParams({ kind: "COPY_PART_CHANGED", deleteOn: null, hiddenCount: 2 }, LINKS));
    expect(some.text).toContain("Digs of yours made on a part that was removed are hidden: 2. They come back if that part is put back.");
    expect(some.text).toContain("Open your private copy");
    for (const mail of [none, some]) expect(mail.text).not.toMatch(NEVER);
  });

  it("COPY_OPEN_AGAIN says the copy is open again and will not be deleted", () => {
    const mail = renderMail("COPY_OPEN_AGAIN", "en", copyNoticeParams({ kind: "COPY_OPEN_AGAIN", deleteOn: null, hiddenCount: null }, LINKS));
    expect(mail.subject).toBe("Your private copy is open again");
    expect(mail.text).toContain("The public debate is public again, so your private copy is open again and will not be deleted.");
    expect(mail.text).not.toMatch(NEVER);
  });

  it("the params are two links and the notice's one date or count: nothing else can reach a mail", () => {
    expect(Object.keys(copyNoticeParams({ kind: "COPY_CLOSED", deleteOn: "2027-01-12", hiddenCount: null }, LINKS)).sort()).toEqual(["copyUrl", "deleteOn", "termsUrl"]);
    expect(Object.keys(copyNoticeParams({ kind: "COPY_PART_CHANGED", deleteOn: null, hiddenCount: 3 }, LINKS)).sort()).toEqual(["copyUrl", "hiddenCount", "termsUrl"]);
    expect(Object.keys(copyNoticeParams({ kind: "COPY_OPEN_AGAIN", deleteOn: null, hiddenCount: null }, LINKS)).sort()).toEqual(["copyUrl", "termsUrl"]);
    expect(() => copyNoticeParams({ kind: "COPY_CLOSED", deleteOn: null, hiddenCount: null }, LINKS)).toThrow("COPY_NOTICE_DELETE_ON_INVALID");
  });

  it("a notice with nothing to send is dropped, one that must wait waits, a send that throws is tried again later, and the last try's end is logged", async () => {
    const settled: Array<readonly [string, CopyNoticeOutcome]> = [];
    const claims: CopyNoticeClaim[] = [{ noticeId: "n1", claimToken: "c1" }, { noticeId: "n2", claimToken: "c2" }, { noticeId: "n3", claimToken: "c3" }];
    const repository: CopyNoticeRepository = {
      claim: async () => claims,
      read: async (claim) => {
        if (claim.noticeId === "n1") return null;
        if (claim.noticeId === "n3") return { wait: true };
        throw new Error("down");
      },
      complete: async (claim, outcome) => { settled.push([claim.noticeId, outcome]); return claim.noticeId === "n2" ? "GAVE_UP" : "DONE"; }
    };
    const sent: unknown[] = [];
    const lines: string[] = [];
    const error = console.error;
    console.error = (line: string) => { lines.push(line); };
    try {
      await new CopyNoticeReconciler(repository, { load: async () => Buffer.alloc(32) }, { sendTemplated: async (mail) => { sent.push(mail); } }, "https://dezbatere.ro").reconcile();
    } finally {
      console.error = error;
    }
    expect(settled).toEqual([["n1", "DROPPED"], ["n2", "RETRY"], ["n3", "WAIT"]]);
    expect(sent).toEqual([]);
    expect(lines).toEqual(["[COPY_NOTICE_GAVE_UP] MAIL_FAILED"]);
  });

  it("with PRIVATE_COPY_OFFERED off the API builds no notice loop, so nothing is claimed or sent", () => {
    const main = readFileSync("apps/api/src/main.ts", "utf8");
    expect(main).toMatch(/const copyNotices = environment\.PRIVATE_COPY_OFFERED === "true" \? new CopyNoticeReconciler\(/u);
    expect(main).toMatch(/if \(copyNotices !== null\) \{ try \{ await copyNotices\.reconcile\(100\);/u);
    expect(main.match(/copyNotices\.reconcile/gu)).toHaveLength(1);
  });

  it("with PRIVATE_COPY_OFFERED off the API builds no deletion of closed copies, so the erasure loop never asks for one", () => {
    const main = readFileSync("apps/api/src/main.ts", "utf8");
    expect(main).toMatch(/const closedCopyErasure = environment\.PRIVATE_COPY_OFFERED === "true" \? closedCopyErasureOf\(erasurePool\) : null;/u);
    expect(main).toMatch(/if \(closedCopyErasure !== null\) \{ try \{ await closedCopyErasure\.run\(\);/u);
    expect(main.match(/closedCopyErasure\.run/gu)).toHaveLength(1);
  });
});

describe("these mails in Romanian", () => {
  it("no line of the private copy's mails, of the mails that a debate or a dig finished or cannot go on, or of the report mail's one-company fact is left in English, and each holds its English placeholders", () => {
    // The words are the owner's: this pins none of them.
    const catalogue = (language: string) => JSON.parse(readFileSync(`packages/mail-templates/messages/${language}/mail.json`, "utf8")) as Record<string, string>;
    const english = catalogue("en");
    const romanian = catalogue("ro");
    const keys = Object.keys(english).filter((key) => /^mail\.(?:copyNotice|runFinished|runEnded)\./u.test(key) || key === "mail.reportReady.oneCompany");
    const placeholders = (line: string): string[] => (line.match(/\{[^{}]*\}/gu) ?? []).sort();
    expect(keys).toHaveLength(21);
    expect(keys.filter((key) => !romanian[key]?.trim() || romanian[key] === english[key])).toEqual([]);
    for (const key of keys) expect(placeholders(romanian[key]!), key).toEqual(placeholders(english[key]!));
  });
});

describe("a dig of a private copy that a review hid", () => {
  const RUN = "22222222-2222-4222-8222-222222222222";
  const depsOf = (hidden: boolean, offered = true) => ({
    application: {
      readRun: async () => { throw new Error("a hidden dig's run is read only after the check"); },
      readAnswer: async () => ({ run_ref: RUN, answer_id: "33333333-3333-4333-8333-333333333333", answer_version: 1 })
    },
    privateCopy: { offered, digOfRun: async (runId: string) => (runId === RUN ? { hidden_by_review: hidden } : null) }
  }) as unknown as OwnerReadDeps;
  const session = {} as never;
  const ownership = {} as never;

  it("its run and its answer read as not found while it is hidden, and only while the site offers copies is it asked", async () => {
    expect(await hiddenByReview(depsOf(true), RUN)).toBe(true);
    expect(await hiddenByReview(depsOf(true, false), RUN)).toBe(false);
    expect(await hiddenByReview(depsOf(false), RUN)).toBe(false);
    const hidden = { ...depsOf(true), application: { ...depsOf(true).application, readRun: async () => ({}) } } as unknown as OwnerReadDeps;
    expect(await readOwnerRun(hidden, RUN, session, ownership)).toBeNull();
    expect(await readOwnerAnswer(depsOf(true), "33333333-3333-4333-8333-333333333333", undefined, session, ownership)).toBeNull();
  });

  // Over the API itself, with stand-ins: RUN is the hidden dig, SHOWN a dig of the copy no review hid, PLAIN a debate on no copy.
  const PERSON = testHttpIdentity("copy-notices-hidden-dig");
  const SHOWN = "44444444-4444-4444-8444-444444444444";
  const PLAIN = "55555555-5555-4555-8555-555555555555";
  const OPEN_HIDDEN = "66666666-6666-4666-8666-666666666666";
  const OLD_ID = "77777777-7777-4777-8777-777777777777";
  const ANSWER = "33333333-3333-4333-8333-333333333333";
  const PUBLIC_REF = "88888888-8888-4888-8888-888888888888";
  const HIDDEN_RUNS = new Set([RUN, OPEN_HIDDEN]);
  /** Every use of a port, from the first request on: what a refused request must never touch. */
  const touching = (name: string, used: string[]) => new Proxy({}, { get: (_target, key) => {
    if (typeof key !== "string" || key === "then") return undefined;
    used.push(`${name}.${key}`);
    return () => { throw new Error(`NOT_TO_BE_USED:${name}.${key}`); };
  } });
  function apiOver(input: Readonly<{ offered: boolean; application?: object; extra?: Record<string, unknown>; readOwnCopyDigs?: () => Promise<ReadonlyMap<string, string> | null> }>) {
    const asked: string[] = [];
    const privateCopy = { offered: input.offered, pool: {} as never,
      digOfRun: async (runId: string) => { asked.push(runId); return HIDDEN_RUNS.has(runId) ? { hidden_by_review: true } : runId === SHOWN ? { hidden_by_review: false } : null; },
      copies: { readOwnCopyDigs: input.readOwnCopyDigs ?? (async () => new Map([[RUN, PUBLIC_REF], [OPEN_HIDDEN, PUBLIC_REF], [SHOWN, PUBLIC_REF]])) },
      readPublicDebate: async () => null, readPublicDebateAsOf: async () => null, isUnderReview: async () => false };
    const api = buildApi({ application: (input.application ?? {}) as AskApplication, sessions: testSessionApplication([PERSON]), allowedOrigin: TEST_APP_ORIGIN,
      privateCopy, ...input.extra } as never);
    return { api, asked };
  }
  const send = (api: ReturnType<typeof apiOver>["api"], method: string, url: string) => api.inject({ method: method as "GET", url,
    headers: testSessionHeaders(PERSON, method !== "GET"), ...(method === "GET" ? {} : { payload: {} }) });

  it("every route of its run answers that route's not found before its handler runs: nothing is read, streamed, reserved or charged", async () => {
    const used: string[] = [];
    const ports = Object.fromEntries(["digModel", "failedRunContinue", "continuedRunWake", "monthRoom", "investigationReports", "ownClosings",
      "accountMemory", "publications", "publishWaits", "digCheck", "webResearched", "finishedMail", "runHandover", "publicTree", "reportMailWishes",
      "runQuotaExpected", "runQuotaShare", "runQuotaOwnWork"].map((name) => [name, touching(name, used)]));
    const { api, asked } = apiOver({ offered: true, application: touching("application", used), extra: ports });
    await api.ready();
    used.length = 0;
    const routes = contractInventory.routes.filter((route) => /^(?:GET|POST) \/v1\/runs\/\{id\}(?:\/|$)/u.test(route));
    expect(routes.length).toBeGreaterThan(20);
    for (const route of routes) {
      const [method, path] = route.split(" ") as [string, string];
      const reply = await send(api, method, path.replace("{id}", RUN));
      expect([route, reply.statusCode, reply.json()]).toEqual([route, 404, { error: path === "/v1/runs/{id}/answer" ? "ANSWER_NOT_SERVED" : "RUN_NOT_FOUND" }]);
    }
    expect(used).toEqual([]);
    expect(asked).toEqual(routes.map(() => RUN));
    await api.close();
  });

  it("its events stream nothing, also when the page's old id resolves to it; a dig no review hid streams as before", async () => {
    const readRun = vi.fn(async () => null);
    const events = vi.fn();
    const application = { resolveRunRef: async (id: string) => (id === OLD_ID ? RUN : id), readRun, events };
    const { api, asked } = apiOver({ offered: true, application });
    for (const id of [RUN, OLD_ID]) {
      const reply = await send(api, "GET", `/v1/runs/${id}/events`);
      expect([reply.statusCode, reply.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    }
    expect(readRun).not.toHaveBeenCalled();
    expect(events).not.toHaveBeenCalled();
    // The dig no review hid goes on to its own read (here: not found by the stand-in, which is the read's answer, not the check's).
    expect((await send(api, "GET", `/v1/runs/${SHOWN}/events`)).statusCode).toBe(404);
    expect(readRun).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([RUN, OLD_ID, RUN, SHOWN]);
    await api.close();
  });

  it("Continue on it is refused before anything is reserved, charged, woken or consumed; on a dig no review hid it goes on as before", async () => {
    const resume = vi.fn(async () => "RECORDED" as const);
    const readPause = vi.fn(async () => ({ state: "PAUSED" as const, resumable_at: new Date(Date.now() - 60_000).toISOString() }));
    const wake = vi.fn(async () => undefined);
    const monthHasRoom = vi.fn(async () => true);
    const used: string[] = [];
    const extra = { digModel: { readDigLevel: async () => 0, readPause, resume }, monthRoom: { monthHasRoom }, continuedRunWake: { wake } };
    const hidden = apiOver({ offered: true, extra: { ...extra, failedRunContinue: touching("failedRunContinue", used) } });
    await hidden.api.ready();
    used.length = 0;
    for (const action of ["continue", "reopen", "report", "researched"]) {
      const reply = await send(hidden.api, "POST", `/v1/runs/${RUN}/${action}`);
      expect([action, reply.statusCode, reply.json()]).toEqual([action, 404, { error: "RUN_NOT_FOUND" }]);
    }
    expect(used).toEqual([]);
    for (const spy of [readPause, resume, wake, monthHasRoom]) expect(spy).not.toHaveBeenCalled();
    await hidden.api.close();
    const shown = apiOver({ offered: true, extra });
    const reply = await send(shown.api, "POST", `/v1/runs/${SHOWN}/continue`);
    expect([reply.statusCode, reply.json()]).toEqual([200, { state: "CONTINUING" }]);
    expect(resume).toHaveBeenCalledTimes(1);
    await shown.api.close();
  });

  it("the person's list leaves it out, served or still running, and keeps every other row; a copy-dig read that fails asks each row instead", async () => {
    const row = (runRef: string, seq: number) => ({ answer_id: `aaaa${runRef.slice(4)}`, run_ref: runRef, answer_version: 1, question_line: `Line ${seq}`,
      verdict_state: null, abstention: null, serve_state: "COMPOSED" as const, staleness_state: "FRESH" as const, builds_on_previous: false, created_at_sequence: seq });
    const index: AnswerIndex = AnswerIndexSchema.parse({ items: [row(RUN, 4), row(SHOWN, 3), row(PLAIN, 2)],
      open_runs: [{ run_ref: OPEN_HIDDEN, question_line: "A path's line", state: "RUNNING", terminal_reason: null, created_at_sequence: 5 }], limit: 20, offset: 0, total: 4 });
    const application = { readAnswerIndex: async () => index };
    const list = async (h: ReturnType<typeof apiOver>) => {
      const reply = await send(h.api, "GET", "/v1/answers?limit=20&offset=0");
      expect(reply.statusCode).toBe(200);
      return AnswerIndexSchema.parse(reply.json());
    };
    const named = apiOver({ offered: true, application });
    const shown = await list(named);
    expect([shown.items.map((item) => item.run_ref), shown.open_runs.map((item) => item.run_ref)]).toEqual([[SHOWN, PLAIN], []]);
    expect(shown.items[0]!.private_copy_of).toBe(PUBLIC_REF);
    // Only the rows the copy-dig read named are asked.
    expect([...named.asked].sort()).toEqual([RUN, SHOWN, OPEN_HIDDEN].sort());
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const unread = apiOver({ offered: true, application, readOwnCopyDigs: async () => { throw new Error("HELD_COPY_INVALID"); } });
      const fallback = await list(unread);
      expect([fallback.items.map((item) => item.run_ref), fallback.open_runs.map((item) => item.run_ref)]).toEqual([[SHOWN, PLAIN], []]);
      expect([...unread.asked].sort()).toEqual([RUN, SHOWN, PLAIN, OPEN_HIDDEN].sort());
    } finally {
      logged.mockRestore();
    }
    const off = apiOver({ offered: false, application });
    expect((await send(off.api, "GET", "/v1/answers?limit=20&offset=0")).json()).toEqual(JSON.parse(JSON.stringify(index)));
    expect(off.asked).toEqual([]);
  });

  it("the routes keyed by its answer's id answer not found and record nothing; with the switch off they go on as before and nothing is asked", async () => {
    const readNode = vi.fn(async () => null);
    const recordInvestigation = vi.fn(async () => null);
    const unlinkMemoryLink = vi.fn(async () => null);
    const application = { readAnswer: async () => ({ run_ref: RUN, answer_id: ANSWER, answer_version: 1 }), readNode, recordInvestigation, unlinkMemoryLink };
    const urls = [["GET", `/v1/answers/${ANSWER}/nodes/${SHOWN}`, "NODE_NOT_FOUND"], ["POST", `/v1/answers/${ANSWER}/memory-link/unlink`, "MEMORY_LINK_NOT_FOUND"]] as const;
    const on = apiOver({ offered: true, application });
    for (const [method, url, code] of urls) {
      const reply = await send(on.api, method, url);
      expect([url, reply.statusCode, reply.json()]).toEqual([url, 404, { error: code }]);
    }
    const gap = await on.api.inject({ method: "POST", url: `/v1/answers/${ANSWER}/investigations/gap-1`, headers: testSessionHeaders(PERSON, true),
      payload: { user_input: null, human_steer_input: true } });
    expect([gap.statusCode, gap.json()]).toEqual([404, { error: "INVESTIGATION_GAP_NOT_FOUND" }]);
    for (const spy of [readNode, recordInvestigation, unlinkMemoryLink]) expect(spy).not.toHaveBeenCalled();
    const off = apiOver({ offered: false, application });
    for (const [method, url] of urls) await send(off.api, method, url);
    expect([readNode, unlinkMemoryLink].map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
    expect(off.asked).toEqual([]);
  });

  it("with the switch off no route of a run asks whether it is a hidden dig", async () => {
    const readRun = vi.fn(async () => null);
    const { api, asked } = apiOver({ offered: false, application: { readRun } });
    const reply = await send(api, "GET", `/v1/runs/${RUN}`);
    expect([reply.statusCode, reply.json()]).toEqual([404, { error: "RUN_NOT_FOUND" }]);
    expect(readRun).toHaveBeenCalledTimes(1);
    expect(asked).toEqual([]);
  });

  it("the person's data export is not changed: its reads are composed without the copy's switch, so a hidden dig's own writing stays in it", () => {
    const main = readFileSync("apps/api/src/main.ts", "utf8");
    expect(main).toMatch(/const ownerDeps = \{ application, stories: ownerStories, disclosures: ownerDisclosures, synthesisAnswerAccess \};/u);
    expect(main).toMatch(/ownerView: new OwnerViewAdapter\(ownerDeps,/u);
  });
});

describe("the site's deletion of copies closed for good, pass by pass", () => {
  it("a deletion that left runs behind is said once, with the code that names how many and why", async () => {
    const answers: unknown[][] = [[{ outcome: "PREPARED", copy_id: "c1", failure_code: "CLOSED_COPY_ERASURE_LEFT_BEHIND_0_NOT_A_DIG_1_OWNER_CHANGED_0_PUBLIC",
      notice_id: "n1", notice_at: "2026-11-01 00:00:00+00" }], []];
    const pool = { query: async () => ({ rows: answers.shift() ?? [] }) };
    const lines: string[] = [];
    expect(await closedCopyErasureOf(pool as never, (line) => lines.push(line), () => 0).run()).toBe(1);
    expect(lines).toEqual(["[CLOSED_COPY_ERASURE_LEFT_BEHIND] SITE_CLOSED_FOR_GOOD CLOSED_COPY_ERASURE_LEFT_BEHIND_0_NOT_A_DIG_1_OWNER_CHANGED_0_PUBLIC",
      "[CLOSED_COPY_ERASURE_PREPARED] SITE_CLOSED_FOR_GOOD 1"]);
  });

  it("a pass that found only runs it could not take says so too, although nothing was deleted", async () => {
    const answers: unknown[][] = [[{ outcome: "GONE", copy_id: null, failure_code: "CLOSED_COPY_ERASURE_LEFT_BEHIND_0_NOT_A_DIG_1_OWNER_CHANGED_0_PUBLIC",
      notice_id: "n1", notice_at: "2026-11-01 00:00:00+00" }], []];
    const pool = { query: async () => ({ rows: answers.shift() ?? [] }) };
    const lines: string[] = [];
    expect(await closedCopyErasureOf(pool as never, (line) => lines.push(line), () => 0).run()).toBe(0);
    expect(lines).toEqual(["[CLOSED_COPY_ERASURE_LEFT_BEHIND] SITE_CLOSED_FOR_GOOD CLOSED_COPY_ERASURE_LEFT_BEHIND_0_NOT_A_DIG_1_OWNER_CHANGED_0_PUBLIC"]);
  });

  it("goes on from where the last pass stopped and wraps at the end, names the site's reason, and says a lasting state once, then once when it ends", async () => {
    const at = "2026-11-01 00:00:00.123456+00";
    const calls: unknown[][] = [];
    const answers: unknown[][] = [
      // Pass one: a running copy, a failure, a deletion; then the end of the list, back to the top: nothing new.
      [{ outcome: "RUNNING", copy_id: "c1", failure_code: null, notice_id: "n1", notice_at: at },
        { outcome: "FAILED", copy_id: "c2", failure_code: "SOME_CODE", notice_id: "n2", notice_at: at },
        { outcome: "PREPARED", copy_id: "c3", failure_code: null, notice_id: "n3", notice_at: at }],
      [],
      // Pass two starts after n3 (the cursor kept), wraps, and sees the same running copy and failure again: said again only after an hour.
      [],
      [{ outcome: "RUNNING", copy_id: "c1", failure_code: null, notice_id: "n1", notice_at: at },
        { outcome: "FAILED", copy_id: "c2", failure_code: "SOME_CODE", notice_id: "n2", notice_at: at }],
      [],
      // Pass three: the running copy is gone (its failure is still there).
      [{ outcome: "FAILED", copy_id: "c2", failure_code: "SOME_CODE", notice_id: "n2", notice_at: at }],
      []
    ];
    const pool = { query: async (_sql: string, values: unknown[]) => { calls.push(values.slice(1)); return { rows: answers.shift() ?? [] }; } };
    const lines: string[] = [];
    const pass = closedCopyErasureOf(pool as never, (line) => lines.push(line), () => 0);
    expect(await pass.run()).toBe(1);
    expect(calls.splice(0)).toEqual([[null, null], [at, "n3"]]);
    expect(lines.splice(0)).toEqual(["[CLOSED_COPY_ERASURE_RUNNING] SITE_CLOSED_FOR_GOOD", "[CLOSED_COPY_ERASURE_FAILED] SITE_CLOSED_FOR_GOOD SOME_CODE",
      "[CLOSED_COPY_ERASURE_PREPARED] SITE_CLOSED_FOR_GOOD 1"]);
    expect(await pass.run()).toBe(0);
    expect(calls.splice(0)).toEqual([[at, "n3"], [null, null], [at, "n2"]]);
    expect(lines.splice(0)).toEqual([]);
    await pass.run();
    expect(lines).toEqual(["[CLOSED_COPY_ERASURE_RUNNING_ENDED] SITE_CLOSED_FOR_GOOD"]);
  });
});
