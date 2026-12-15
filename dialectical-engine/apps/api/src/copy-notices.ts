import { decrypt, type CryptoEnvelope, type ReadableUserDekStore } from "@debateai/crypto";
import type { MailTemplateId } from "@debateai/mail-templates";
import { isSingleDeliverableRecipient, type TemplatedMailChannel } from "./mail-channel.js";

/**
 * THE NOTICES TO PEOPLE WHO KEEP A PRIVATE COPY OF A PUBLIC DEBATE (migration 0269). The runner's sweep queues one per person, page and event
 * when a team review touches the public debate the copy rests on: the copy is closed (the debate is no longer public; with the day the copy
 * is due to be deleted), part of the debate changed after a review (with whether a dig of theirs is now hidden), or the copy is open again
 * (only after a closed notice). This mails each once, to the account's address as it is now, in the language the person last accepted the
 * Terms in. WHAT IT SAYS: what happened to the copy, the date where there is one, the copy's page and the Terms. The closed notice gives
 * only the general reason, that the debate held content the Terms don't allow (fixed words of the catalogue, the same for every copy); no
 * notice ever says which rule, what the content was, who reported it, which team member decided, or any word of the debate (not its
 * question either): the params are a date, a count, a flag and two links.
 */
const TEMPLATE_OF: Readonly<Record<CopyNoticeKind, MailTemplateId>> = Object.freeze({
  COPY_CLOSED: "COPY_CLOSED",
  COPY_PART_CHANGED: "COPY_PART_CHANGED",
  COPY_OPEN_AGAIN: "COPY_OPEN_AGAIN"
});

export type CopyNoticeKind = "COPY_CLOSED" | "COPY_PART_CHANGED" | "COPY_OPEN_AGAIN";
export type CopyNoticeClaim = Readonly<{ noticeId: string; claimToken: string }>;
export type CopyNoticeMail = Readonly<{ userId: string; kind: CopyNoticeKind; happenedAt: string; mailLocale: string; emailCiphertext: CryptoEnvelope;
  publicationRef: string; deleteOn: string | null; hiddenCount: number | null }>;
export type CopyNoticeOutcome = "SENT" | "RETRY" | "DROPPED" | "WAIT";
/**
 * The database's three doors for these notices (0269's claim, read under a claim, and settle), asked on the API's system login. A read
 * answers the mail, a wait (the page is under a new review, or the closed notice an open-again follows is not decided; no try is used), or
 * null (nothing to send). Settling answers GAVE_UP for the twentieth failed send.
 */
export type CopyNoticeRepository = Readonly<{
  claim: (limit: number) => Promise<readonly CopyNoticeClaim[]>;
  read: (claim: CopyNoticeClaim) => Promise<CopyNoticeMail | Readonly<{ wait: true }> | null>;
  complete: (claim: CopyNoticeClaim, outcome: CopyNoticeOutcome) => Promise<"DONE" | "GAVE_UP" | null>;
}>;

/** The mail's params for one notice: the copy's page, the Terms, and the date or the count its kind carries. Nothing else. */
export function copyNoticeParams(notice: Pick<CopyNoticeMail, "kind" | "deleteOn" | "hiddenCount">, links: Readonly<{ copyUrl: string; termsUrl: string }>):
  Record<string, string> {
  const base = { copyUrl: links.copyUrl, termsUrl: links.termsUrl };
  if (notice.kind === "COPY_CLOSED") {
    if (notice.deleteOn === null || !/^\d{4}-\d{2}-\d{2}$/u.test(notice.deleteOn)) throw new Error("COPY_NOTICE_DELETE_ON_INVALID");
    return { ...base, deleteOn: notice.deleteOn };
  }
  if (notice.kind === "COPY_PART_CHANGED" && notice.hiddenCount !== null && notice.hiddenCount > 0) {
    return { ...base, hiddenCount: String(notice.hiddenCount) };
  }
  return base;
}

export class CopyNoticeReconciler {
  constructor(private readonly repository: CopyNoticeRepository, private readonly users: Pick<ReadableUserDekStore, "load">,
    private readonly channel: Pick<TemplatedMailChannel, "sendTemplated">, private readonly appUrl: string) {}

  /**
   * One pass. A notice whose send failed is tried again later and later; the database ends it after twenty tries (about three days), which is
   * logged by its marker. A settle that throws is logged by its marker alone and the pass goes on, so one claim never stops the others. A
   * crash between a send and its settle sends that mail again when the claim runs out, as 0156's notices do.
   */
  async reconcile(limit = 100): Promise<void> {
    for (const claim of await this.repository.claim(limit)) {
      let outcome: CopyNoticeOutcome;
      try { outcome = await this.send(claim); } catch { outcome = "RETRY"; }
      try {
        if (await this.repository.complete(claim, outcome) === "GAVE_UP") console.error("[COPY_NOTICE_GAVE_UP] MAIL_FAILED");
      } catch { console.error("[COPY_NOTICE_COMPLETE_FAILED]"); }
    }
  }

  private async send(claim: CopyNoticeClaim): Promise<CopyNoticeOutcome> {
    const notice = await this.repository.read(claim);
    if (notice === null) return "DROPPED";
    if ("wait" in notice) return "WAIT";
    let dek: Buffer | undefined, plain: Buffer | undefined;
    try {
      dek = await this.users.load(notice.userId);
      plain = decrypt(dek, notice.emailCiphertext, ["identity", "user.email_ciphertext", notice.userId, "run:none", notice.userId, `user-dek:${notice.userId}`, "1"]);
      const recipient = plain.toString("utf8");
      if (!isSingleDeliverableRecipient(recipient)) return "DROPPED";
      await this.channel.sendTemplated({ to: recipient, templateId: TEMPLATE_OF[notice.kind], locale: notice.mailLocale, messageId: claim.noticeId,
        params: copyNoticeParams(notice, {
          copyUrl: new URL(`/public/debate/${encodeURIComponent(notice.publicationRef)}/private-copy`, this.appUrl).toString(),
          termsUrl: new URL("/terms", this.appUrl).toString() }) });
      return "SENT";
    } finally {
      plain?.fill(0);
      dek?.fill(0);
    }
  }
}
