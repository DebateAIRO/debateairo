// tests/unit/copy-notices.test.ts
// The notices to people who keep a private copy of a public debate (0267): what each mail says, that it says nothing of the debate, the
// reviewer or the reporter, how a notice is settled, and that with PRIVATE_COPY_OFFERED off the API's loop asks nothing. And a dig a review
// hid is served by no direct read of its run.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderMail } from "@debateai/mail-templates";
import { hiddenByReview, readOwnerAnswer, readOwnerRun, type OwnerReadDeps } from "../../apps/api/src/owner-read.js";
import { CopyNoticeReconciler, copyNoticeParams, type CopyNoticeClaim, type CopyNoticeOutcome, type CopyNoticeRepository } from "../../apps/api/src/copy-notices.js";

const LINKS = { copyUrl: "https://dezbatere.ro/public/debate/11111111-1111-4111-8111-111111111111/private-copy", termsUrl: "https://dezbatere.ro/terms" };
/** Words that must never reach these mails: a reason, a reporter, a team member, the debate's question. */
const NEVER = /reason|report(?:ed|er)|staff|team member|hate|personal data|ferry|pier/iu;

describe("the notices to people who keep a private copy", () => {
  it("COPY_CLOSED says the copy is closed and the day it will be deleted, and links to the copy's page and the Terms", () => {
    const mail = renderMail("COPY_CLOSED", "en", copyNoticeParams({ kind: "COPY_CLOSED", deleteOn: "2027-01-12", hiddenCount: null }, LINKS));
    expect(mail.subject).toBe("Your private copy of a public debate is closed");
    expect(mail.text).toContain("A public debate you kept a private copy of is no longer public, so your copy is closed.");
    expect(mail.text).toContain("We will delete the copy and every dig on it on 12 January 2027.");
    expect(mail.text).toContain("Open the copy's page");
    expect(mail.text).toContain(LINKS.copyUrl);
    expect(mail.text).toContain(LINKS.termsUrl);
    expect(mail.text).not.toMatch(NEVER);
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
});
