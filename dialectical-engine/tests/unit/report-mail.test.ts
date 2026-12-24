/**
 * THE REPORT BY EMAIL, the API's mail sweep (apps/api/src/report-mail.ts) and how it gets the PDF (apps/api/src/report-pdf.ts), over
 * stand-ins for 0198's definers, the account's key and the worker thread. No real mail, model or network: a memory mail channel
 * renders exactly what the mail program would receive. Every address and id here is made up.
 */
import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { InvestigationReportVersion } from "@debateai/contract";
import { encrypt, generateDek } from "@debateai/crypto";
import { mailAttachmentFactsOf, renderMail } from "@debateai/mail-templates";
import type { ReportMailClaim, ReportMailOutcome, ReportMailSettled, ReportMailWish } from "@debateai/db";
import { MAIL_ATTACHMENTS_MAX_BYTES, MemoryTemplatedMailSender, type TemplatedMail } from "../../apps/api/src/mail-channel.js";
import { ReportMailReconciler, reportMailParams, type ReportForMail, type ReportMailPorts } from "../../apps/api/src/report-mail.js";
import { reportPdfMaker, type ReportPdf, type ReportPdfMaker, type ReportPdfWorker } from "../../apps/api/src/report-pdf.js";

const USER = "11111111-1111-4111-8111-111111111111";
const OWNER = "22222222-2222-4222-8222-222222222222";
const RUN = "33333333-3333-4333-8333-333333333333";
const ROOT = "44444444-4444-4444-8444-444444444444";
const PUBLICATION = "55555555-5555-4555-8555-555555555555";
const WISH = "66666666-6666-4666-8666-666666666666";
const APP = "https://dezbatere.test";
const ADDRESS = "ada@example.test";
const dek = generateDek();
const sealed = encrypt(dek, Buffer.from(ADDRESS), ["identity", "user.email_ciphertext", USER, "run:none", USER, `user-dek:${USER}`, "1"]);

const VERSION = { report_version: 1, closed_at: "2026-11-29T10:00:00.000Z", state: "READY", written_at: "2026-11-29T10:10:00.000Z",
  answer: { segments: ["A made-up answer."] }, story: null, sources: [], shortened: false } as unknown as InvestigationReportVersion;
const REPORT: ReportForMail = { rootRunId: ROOT, question: "Should the made-up town light its pier?", free: false, questionTag: "en", version: VERSION };
const PDF: ReportPdf = { kind: "PDF", filename: "debate-should-the-made-up-town-light-its-pier-2026-11-29.pdf", bytes: Buffer.from("%PDF-1.4 made-up") };

/** One claimed wish and the database's answers, as 0198's definers give them; `settled` records each complete. */
function repositoryOf(input: Readonly<{ attempts?: number; wish?: Partial<ReportMailWish> | null; settles?: ReportMailSettled }> = {}) {
  const claim: ReportMailClaim = { wishId: WISH, claimToken: "77777777-7777-4777-8777-777777777777", attempts: input.attempts ?? 0 };
  const completed: ReportMailOutcome[] = [];
  let claimed = false;
  const repository = {
    claim: vi.fn(async () => { if (claimed) return []; claimed = true; return [claim]; }),
    read: vi.fn(async () => input.wish === null ? null
      : { userId: USER, ownerRef: OWNER, runId: RUN, publicationRef: null, mailLocale: "en", emailCiphertext: sealed, ...input.wish } as ReportMailWish),
    complete: vi.fn(async (_claim: ReportMailClaim, outcome: ReportMailOutcome) => {
      completed.push(outcome);
      return input.settles ?? (outcome === "RETRY" ? "RETRY" : outcome) as ReportMailSettled;
    })
  };
  return { repository, completed };
}

function sweepOf(input: Readonly<{ repository: ReportMailPorts["repository"]; makePdf?: ReportPdfMaker; report?: ReportForMail | null;
  channel?: ReportMailPorts["channel"]; log?: string[] }>) {
  const channel = input.channel ?? new MemoryTemplatedMailSender();
  const log = input.log ?? [];
  const reconciler = new ReportMailReconciler({ repository: input.repository, users: { load: async () => Buffer.from(dek) }, channel,
    readReport: async () => input.report === undefined ? REPORT : input.report, makePdf: input.makePdf ?? (async () => PDF), appUrl: APP,
    now: () => new Date("2026-11-29T12:00:00.000Z"), log: (line) => { log.push(line); } });
  return { reconciler, channel, log };
}

/** The mail's subject and text as the channel renders them from what it was handed (its parts are base64 in the raw message). */
function textOf(mail: TemplatedMail): string {
  const rendered = renderMail(mail.templateId, mail.locale, mail.params, { attached: mailAttachmentFactsOf(mail.attachments ?? []) });
  return `Subject: ${rendered.subject}\n${rendered.text}`;
}

describe("the report by email: the sweep", () => {
  it("mails a ready report once, to the account's own address, with the PDF attached and the report page's link", async () => {
    const { repository, completed } = repositoryOf();
    const { reconciler, channel } = sweepOf({ repository });
    expect(await reconciler.reconcile()).toBe(1);
    expect(completed).toEqual(["SENT"]);
    expect(await reconciler.reconcile()).toBe(0);
    const memory = channel as MemoryTemplatedMailSender;
    expect(memory.messages).toHaveLength(1);
    const { mail, raw } = memory.messages[0]!;
    expect(mail).toMatchObject({ to: ADDRESS, templateId: "REPORT_READY", locale: "en", messageId: WISH,
      params: { reportUrl: `${APP}/debates/${ROOT}/report`, pdfLanguage: "false", pdfTooLarge: "false" } });
    expect(mail.attachments).toEqual([{ filename: PDF.filename, contentType: "application/pdf", content: (PDF as Extract<ReportPdf, { kind: "PDF" }>).bytes }]);
    const text = textOf(mail);
    expect(text).toContain("Subject: Your report is ready");
    expect(text).toContain("The report you asked for is ready. It's attached to this email as a PDF.");
    // The report page is the mail's one button; the plain part prints its address under the button's words.
    expect(text).toContain(`Read it on the site:\n${APP}/debates/${ROOT}/report`);
    // The site's own words that an AI wrote the report and that it may be inaccurate, and that it is no professional advice.
    expect(text).toContain("This report was written by AI models from the debate's arguments and may be inaccurate.");
    expect(text).toContain("It is not medical, psychological, legal or financial advice, or any other professional advice.");
    expect(text).not.toContain("only the link");
  });

  it("hands the PDF maker the report as the owner's download reads it, in the wish's language", async () => {
    const { repository } = repositoryOf({ wish: { mailLocale: "ro" } });
    const makePdf = vi.fn(async () => PDF);
    await sweepOf({ repository, makePdf }).reconciler.reconcile();
    expect(makePdf).toHaveBeenCalledWith({ question: REPORT.question, version: VERSION, free: false, questionTag: "en", interfaceLocale: "ro",
      now: new Date("2026-11-29T12:00:00.000Z"), totals: null });
  });

  it("hands the PDF maker the totals counted with the report, so the mailed file carries them as they stand", async () => {
    const totals = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
    const { repository } = repositoryOf();
    const makePdf = vi.fn(async () => PDF);
    await sweepOf({ repository, makePdf, report: { ...REPORT, totals } }).reconciler.reconcile();
    expect(makePdf).toHaveBeenCalledWith(expect.objectContaining({ totals }));
    // A report read whose totals could not be counted still mails its file, without the line.
    const second = repositoryOf();
    const without = vi.fn(async () => PDF);
    await sweepOf({ repository: second.repository, makePdf: without, report: { ...REPORT, totals: null } }).reconciler.reconcile();
    expect(without).toHaveBeenCalledWith(expect.objectContaining({ totals: null }));
    expect(second.completed).toEqual(["SENT"]);
  });

  it("a one-company debate's report: the mail's flag and the file's input say so; every other report's are as before", async () => {
    const { repository } = repositoryOf();
    const makePdf = vi.fn(async () => PDF);
    const { reconciler, channel } = sweepOf({ repository, makePdf, report: { ...REPORT, oneCompany: true } });
    await reconciler.reconcile();
    expect(makePdf).toHaveBeenCalledWith(expect.objectContaining({ oneCompany: true }));
    const { mail } = (channel as MemoryTemplatedMailSender).messages[0]!;
    expect(mail.params).toMatchObject({ oneCompany: "true" });
    expect(textOf(mail)).toContain("Only AIs from one company took part in this debate.");
    const other = repositoryOf();
    const plain = vi.fn(async (_input: Parameters<ReportPdfMaker>[0]) => PDF);
    const sweep = sweepOf({ repository: other.repository, makePdf: plain });
    await sweep.reconciler.reconcile();
    expect(plain.mock.calls[0]![0]).not.toHaveProperty("oneCompany");
    expect((sweep.channel as MemoryTemplatedMailSender).messages[0]!.mail.params).not.toHaveProperty("oneCompany");
  });

  it("a one-company debate that AIs of another company joined in to check: the mail says so in place of its one-company line, and its file is told", async () => {
    const { repository } = repositoryOf();
    const makePdf = vi.fn(async () => PDF);
    const { reconciler, channel } = sweepOf({ repository, makePdf, report: { ...REPORT, oneCompany: true, otherCompanyChecked: "SOME" } });
    await reconciler.reconcile();
    expect(makePdf).toHaveBeenCalledWith(expect.objectContaining({ oneCompany: true, otherCompanyChecked: "SOME" }));
    const { mail } = (channel as MemoryTemplatedMailSender).messages[0]!;
    expect(mail.params).toMatchObject({ oneCompany: "true", otherCompanyChecked: "true" });
    expect(textOf(mail)).toContain("AIs from one company wrote this debate, and AIs from another company joined in to check it.");
    expect(textOf(mail)).not.toContain("Only AIs from one company took part in this debate.");
  });

  it("where the PDF cannot be made in the debate's language, the mail carries the link alone and says so in one sentence", async () => {
    const { repository, completed } = repositoryOf();
    const { reconciler, channel } = sweepOf({ repository, makePdf: async () => ({ kind: "UNSUPPORTED" }) });
    expect(await reconciler.reconcile()).toBe(1);
    expect(completed).toEqual(["SENT"]);
    const { mail, raw } = (channel as MemoryTemplatedMailSender).messages[0]!;
    expect(mail.attachments).toBeUndefined();
    expect(mail.params).toMatchObject({ pdfLanguage: "true", pdfTooLarge: "false" });
    const text = textOf(mail);
    expect(text).toContain("The PDF isn't available in this language yet, so this email carries only the link to your report.");
    expect(text).not.toContain("attached to this email");
    expect(raw).not.toContain("application/pdf");
  });

  it("a PDF larger than a mail may carry goes as the link alone, with its own sentence", async () => {
    const { repository } = repositoryOf();
    const big: ReportPdf = { kind: "PDF", filename: PDF.kind === "PDF" ? PDF.filename : "", bytes: Buffer.alloc(MAIL_ATTACHMENTS_MAX_BYTES + 1) };
    const { reconciler, channel } = sweepOf({ repository, makePdf: async () => big });
    expect(await reconciler.reconcile()).toBe(1);
    const { mail, raw } = (channel as MemoryTemplatedMailSender).messages[0]!;
    expect(mail.attachments).toBeUndefined();
    expect(textOf(mail)).toContain("The PDF is too large to send by email, so this email carries only the link to your report.");
  });

  it("a PDF that cannot be made waits for the next try; from the second try the mail goes with the link alone", async () => {
    const failing: ReportPdfMaker = async () => { throw new Error("REPORT_PDF_FAILED"); };
    const first = repositoryOf({ attempts: 0 });
    const firstSweep = sweepOf({ repository: first.repository, makePdf: failing });
    expect(await firstSweep.reconciler.reconcile()).toBe(0);
    expect(first.completed).toEqual(["RETRY"]);
    expect((firstSweep.channel as MemoryTemplatedMailSender).messages).toEqual([]);
    expect(firstSweep.log).toEqual(["[REPORT_MAIL_PDF_FAILED]"]);
    const last = repositoryOf({ attempts: 1 });
    const lastSweep = sweepOf({ repository: last.repository, makePdf: failing });
    expect(await lastSweep.reconciler.reconcile()).toBe(1);
    expect(textOf((lastSweep.channel as MemoryTemplatedMailSender).messages[0]!.mail))
      .toContain("We couldn't make the PDF this time, so this email carries only the link to your report.");
  });

  it("on a public debate the mail still links only the report page, never the public page", async () => {
    const { repository } = repositoryOf({ wish: { publicationRef: PUBLICATION } });
    const { reconciler, channel } = sweepOf({ repository });
    await reconciler.reconcile();
    const { mail, raw } = (channel as MemoryTemplatedMailSender).messages[0]!;
    expect(mail.params).toEqual({ reportUrl: `${APP}/debates/${ROOT}/report`, pdfLanguage: "false", pdfTooLarge: "false" });
    const rendered = renderMail(mail.templateId, mail.locale, mail.params, { attached: mailAttachmentFactsOf(mail.attachments ?? []) });
    for (const part of [rendered.text, rendered.html, raw]) {
      expect(part).not.toContain(PUBLICATION);
      expect(part).not.toContain("/public/debate/");
    }
    // The template takes no public link at all: a caller that passes one is refused.
    expect(() => renderMail("REPORT_READY", "en", { ...mail.params, publicUrl: `${APP}/public/debate/${PUBLICATION}` }))
      .toThrow("MAIL_TEMPLATE_PARAM_UNKNOWN");
  });

  it("nothing is sent when the claim ran out or the account is not active, nor when the report is no longer readable", async () => {
    for (const setup of [{ wish: null }, { report: null }] as const) {
      const { repository, completed } = repositoryOf("wish" in setup ? { wish: null } : {});
      const { reconciler, channel } = sweepOf({ repository, ...("report" in setup ? { report: null } : {}) });
      expect(await reconciler.reconcile()).toBe(0);
      expect(completed).toEqual(["DROPPED"]);
      expect((channel as MemoryTemplatedMailSender).messages).toEqual([]);
    }
  });

  it("a send that fails is a retry, never touching the report; the last one is given up with its log code", async () => {
    const failing = { sendTemplated: async (_mail: TemplatedMail) => { throw new Error("SMTP_DOWN"); } };
    const once = repositoryOf();
    expect(await sweepOf({ repository: once.repository, channel: failing }).reconciler.reconcile()).toBe(0);
    expect(once.completed).toEqual(["RETRY"]);
    const last = repositoryOf({ settles: "GAVE_UP" });
    const { reconciler, log } = sweepOf({ repository: last.repository, channel: failing });
    await reconciler.reconcile();
    expect(log).toEqual(["[REPORT_MAIL_GAVE_UP]"]);
  });

  it("a settle that throws is logged by its code alone and the pass goes on", async () => {
    const { repository } = repositoryOf();
    repository.complete.mockRejectedValueOnce(new Error("DATABASE_GONE"));
    const { reconciler, log } = sweepOf({ repository });
    await expect(reconciler.reconcile()).resolves.toBe(0);
    expect(log).toEqual(["[REPORT_MAIL_COMPLETE_FAILED]"]);
  });

  it("the links are built from the site's address alone", () => {
    expect(reportMailParams({ appUrl: APP, rootRunId: ROOT, missing: "SIZE" }))
      .toEqual({ reportUrl: `${APP}/debates/${ROOT}/report`, pdfLanguage: "false", pdfTooLarge: "true" });
  });
});

/** A worker that answers the one message it is sent with `reply` (or emits `event`). */
class FakeWorker extends EventEmitter {
  readonly posted: unknown[] = [];
  terminated = 0;
  constructor(private readonly answer: (worker: FakeWorker) => void) { super(); }
  postMessage(message: unknown): void { this.posted.push(message); queueMicrotask(() => this.answer(this)); }
  terminate(): Promise<number> { this.terminated += 1; return Promise.resolve(1); }
}

describe("the report by email: the PDF from the website's report worker", () => {
  const input = { question: REPORT.question, version: VERSION, free: true, questionTag: "en", interfaceLocale: "en", now: new Date("2026-11-29T12:00:00.000Z") };
  const makerOf = (answer: (worker: FakeWorker) => void, deadlineMs?: number) => {
    const workers: FakeWorker[] = [];
    const make = reportPdfMaker({ spawn: () => { const worker = new FakeWorker(answer); workers.push(worker); return worker as unknown as ReportPdfWorker; },
      ...(deadlineMs === undefined ? {} : { deadlineMs }) });
    return { make, workers };
  };

  it("posts the mail kind with plain data, resolves the file and its name, and ends the thread", async () => {
    const { make, workers } = makerOf((worker) => worker.emit("message", { id: 0, ok: true, bytes: new Uint8Array(Buffer.from("%PDF-x")), filename: "debate-x-2026-11-29.pdf" }));
    const pdf = await make(input);
    expect(pdf.kind).toBe("PDF");
    expect(pdf.kind === "PDF" ? [pdf.filename, pdf.bytes.toString("latin1")] : null).toEqual(["debate-x-2026-11-29.pdf", "%PDF-x"]);
    expect(workers[0]!.posted).toEqual([{ id: 0, kind: "mail-investigation", input: { ...input, now: "2026-11-29T12:00:00.000Z" } }]);
    expect(workers[0]!.terminated).toBe(1);
  });

  it("posts the totals with the rest, as plain counts", async () => {
    const totals = { ais: 5, calls: 198, searches: 16, pages: 47, digs: 3 };
    const { make, workers } = makerOf((worker) => worker.emit("message", { id: 0, ok: true, bytes: new Uint8Array(Buffer.from("%PDF-x")), filename: "debate-x-2026-11-29.pdf" }));
    await make({ ...input, totals });
    expect(workers[0]!.posted).toEqual([{ id: 0, kind: "mail-investigation", input: { ...input, totals, now: "2026-11-29T12:00:00.000Z" } }]);
  });

  it("answers UNSUPPORTED for a language the report cannot print", async () => {
    expect(await makerOf((worker) => worker.emit("message", { id: 0, ok: true, unsupported: true })).make(input)).toEqual({ kind: "UNSUPPORTED" });
  });

  it("rejects REPORT_PDF_FAILED on a failed render, a crash and the deadline, and ends the thread each time", async () => {
    for (const answer of [(worker: FakeWorker) => worker.emit("message", { id: 0, ok: false }), (worker: FakeWorker) => worker.emit("exit", 1),
      (worker: FakeWorker) => worker.emit("error", new Error("boom"))]) {
      const { make, workers } = makerOf(answer);
      await expect(make(input)).rejects.toThrow("REPORT_PDF_FAILED");
      expect(workers[0]!.terminated).toBe(1);
    }
    const silent = makerOf(() => undefined, 5);
    await expect(silent.make(input)).rejects.toThrow("REPORT_PDF_FAILED");
    expect(silent.workers[0]!.terminated).toBe(1);
  });
});
