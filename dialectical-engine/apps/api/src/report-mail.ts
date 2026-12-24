import type { InvestigationReportVersion, OtherCompanyChecked, RunTotals } from "@debateai/contract";
import { decrypt, type CryptoEnvelope, type ReadableUserDekStore } from "@debateai/crypto";
import type { PostgresReportMailSweepRepository, ReportMailClaim, ReportMailOutcome } from "@debateai/db";
import { isSingleDeliverableRecipient, MAIL_ATTACHMENTS_MAX_BYTES, type TemplatedMailChannel } from "./mail-channel.js";
import type { MailAttachment } from "./mail-mime.js";
import type { ReportPdf, ReportPdfMaker } from "./report-pdf.js";

/**
 * THE REPORT BY EMAIL (migration 0198). Where a person pressed "Write it" with "Email me the report as a PDF when it's ready"
 * ticked, the press kept a wish with the report version it started or joined. This sweep, on the API's system login outside any
 * request, mails each wish once its version is ready (the database decides: a private version written READY or
 * READY_WITH_RESERVATION, a public one on the page; a version that is not written is settled there and sends nothing):
 *  - to the account's own sign-in address, opened now (an account that is not active gets nothing);
 *  - with the report as the PDF the owner's download gives (./report-pdf.ts), its totals line counted just before the file is
 *    made, or, when that cannot be attached, one sentence
 *    that says why (the report's language cannot be printed yet, the file is larger than a mail may carry, or it could not be
 *    made), and the link alone;
 *  - with the link to the owner's report page, and on a public debate the public page's too.
 * A failed send is tried again with a growing wait (the database keeps the count and the wait) and then given up with the log
 * line [REPORT_MAIL_GAVE_UP]. Nothing here ever touches the report itself. Logs carry fixed codes only: never an id or a word.
 */

/** What the mail needs of the owner's report, read as their own download reads it (index.ts `readReportForMail`). */
export type ReportForMail = Readonly<{
  rootRunId: string;
  /** The first question as it was sent (the PDF keeps its own words). */
  question: string;
  free: boolean;
  questionTag: string | null;
  /** The current finished version. */
  version: InvestigationReportVersion;
  /**
   * The totals of the first debate and all its digs, counted when the report is read for this mail, just before its file is
   * made: the mailed PDF carries them as they stood then. Null when they could not be counted: the file has no totals line.
   */
  totals?: RunTotals | null;
  /** Only AIs from one company took part in the first debate, from its own receipt at this read: the mail and its file say so. */
  oneCompany?: true;
  /** Only beside `oneCompany`: what AIs of another company checked in it since, from its recorded checks. */
  otherCompanyChecked?: OtherCompanyChecked;
}>;

export type ReportMailPorts = Readonly<{
  repository: Pick<PostgresReportMailSweepRepository, "claim" | "read" | "complete">;
  users: Pick<ReadableUserDekStore, "load">;
  channel: Pick<TemplatedMailChannel, "sendTemplated">;
  readReport: (ownerRef: string, runId: string) => Promise<ReportForMail | null>;
  makePdf: ReportPdfMaker;
  /** The site's public address (https), the links' origin. */
  appUrl: string;
  now?: () => Date;
  log?: (line: string) => void;
}>;

/** A file that could not be made is tried again on the next tries; from this try on the mail goes with the link alone. */
const REPORT_MAIL_PDF_TRIES = 2;
/** Mails one pass claims; each makes one PDF, one after another. */
const REPORT_MAIL_BATCH = 5;

type Attachment = Readonly<{ kind: "ATTACHED"; attachment: MailAttachment }> | Readonly<{ kind: "MISSING"; why: "LANGUAGE" | "SIZE" | "FAILED" }>;

/** The file for the mail, or why there is none. A file that could not be made yet answers null (the mail waits for its next try). */
async function attachmentOf(ports: ReportMailPorts, report: ReportForMail, interfaceLocale: string, claim: ReportMailClaim): Promise<Attachment | null> {
  let pdf: ReportPdf;
  try {
    pdf = await ports.makePdf({ question: report.question, version: report.version, free: report.free, questionTag: report.questionTag,
      interfaceLocale, now: (ports.now ?? (() => new Date()))(), totals: report.totals ?? null,
      ...(report.oneCompany === true ? { oneCompany: true as const } : {}),
      ...(report.otherCompanyChecked === undefined ? {} : { otherCompanyChecked: report.otherCompanyChecked }) });
  } catch {
    (ports.log ?? console.error)("[REPORT_MAIL_PDF_FAILED]");
    return claim.attempts + 1 < REPORT_MAIL_PDF_TRIES ? null : Object.freeze({ kind: "MISSING", why: "FAILED" });
  }
  if (pdf.kind === "UNSUPPORTED") return Object.freeze({ kind: "MISSING", why: "LANGUAGE" });
  if (pdf.bytes.byteLength > MAIL_ATTACHMENTS_MAX_BYTES) return Object.freeze({ kind: "MISSING", why: "SIZE" });
  return Object.freeze({ kind: "ATTACHED", attachment: Object.freeze({ filename: pdf.filename, contentType: "application/pdf" as const, content: pdf.bytes }) });
}

/**
 * The mail's params: the report's link, and why a file is missing, as flags. `oneCompany`: only AIs from one company took part (the
 * mail's one-company line), `otherCompanyChecked`: AIs of another company joined in to check that debate; each flag is sent only then, so
 * every other mail's params are as before.
 */
export function reportMailParams(input: Readonly<{ appUrl: string; rootRunId: string; missing: "LANGUAGE" | "SIZE" | "FAILED" | null;
  oneCompany?: boolean; otherCompanyChecked?: boolean }>): Record<string, string> {
  return {
    reportUrl: new URL(`/debates/${encodeURIComponent(input.rootRunId)}/report`, input.appUrl).toString(),
    pdfLanguage: input.missing === "LANGUAGE" ? "true" : "false",
    pdfTooLarge: input.missing === "SIZE" ? "true" : "false",
    ...(input.oneCompany === true ? { oneCompany: "true", ...(input.otherCompanyChecked === true ? { otherCompanyChecked: "true" } : {}) } : {})
  };
}

export class ReportMailReconciler {
  constructor(private readonly ports: ReportMailPorts) {}

  /**
   * One pass. Each claim is settled in its own try, so one that fails (its send, or the settle itself when the database went
   * away for a moment) never stops the others; one it could not settle is claimable again when its claim runs out.
   */
  async reconcile(limit = REPORT_MAIL_BATCH): Promise<number> {
    const log = this.ports.log ?? console.error;
    let sent = 0;
    for (const claim of await this.ports.repository.claim(limit)) {
      let outcome: ReportMailOutcome;
      try { outcome = await this.send(claim); } catch { outcome = "RETRY"; }
      try {
        const settled = await this.ports.repository.complete(claim, outcome);
        if (settled === "SENT") sent += 1;
        if (settled === "GAVE_UP") log("[REPORT_MAIL_GAVE_UP]");
      } catch { log("[REPORT_MAIL_COMPLETE_FAILED]"); }
    }
    return sent;
  }

  private async send(claim: ReportMailClaim): Promise<ReportMailOutcome> {
    const wish = await this.ports.repository.read(claim);
    if (wish === null) return "DROPPED";
    const report = await this.ports.readReport(wish.ownerRef, wish.runId);
    if (report === null) return "DROPPED";
    const file = await attachmentOf(this.ports, report, wish.mailLocale, claim);
    if (file === null) return "RETRY";
    let dek: Buffer | undefined, plain: Buffer | undefined;
    try {
      dek = await this.ports.users.load(wish.userId);
      plain = decrypt(dek, wish.emailCiphertext as CryptoEnvelope, ["identity", "user.email_ciphertext", wish.userId, "run:none", wish.userId, `user-dek:${wish.userId}`, "1"]);
      const recipient = plain.toString("utf8");
      if (!isSingleDeliverableRecipient(recipient)) return "DROPPED";
      await this.ports.channel.sendTemplated({
        to: recipient, templateId: "REPORT_READY", locale: wish.mailLocale, messageId: claim.wishId,
        params: reportMailParams({ appUrl: this.ports.appUrl, rootRunId: report.rootRunId,
          missing: file.kind === "MISSING" ? file.why : null, oneCompany: report.oneCompany === true,
          otherCompanyChecked: report.otherCompanyChecked !== undefined }),
        ...(file.kind === "ATTACHED" ? { attachments: [file.attachment] } : {})
      });
      return "SENT";
    } finally {
      plain?.fill(0);
      dek?.fill(0);
    }
  }
}
