import { decrypt, type CryptoEnvelope, type ReadableUserDekStore } from "@debateai/crypto";
import type { MailTemplateId } from "@debateai/mail-templates";
import { isSingleDeliverableRecipient, type TemplatedMailChannel } from "./mail-channel.js";

/**
 * THE NOTICES TO PEOPLE WHO KEEP A PRIVATE COPY OF A PUBLIC DEBATE (migration 0267). The runner's sweep queues one per person, page and event
 * when a team review touches the public debate the copy rests on: the copy is closed (the debate is no longer public; with the day the copy
 * is due to be deleted), part of the debate changed after a review (with whether a dig of theirs is now hidden), or the copy is open again
 * (only after a closed notice). This mails each once, to the account's address as it is now, in the language the person last accepted the
 * Terms in. WHAT IT SAYS: what happened to the copy, the date where there is one, the copy's page and the Terms. Never why the debate was
 * reviewed or closed, who reported it, which team member acted, or any word of the debate (not its question either): the params are a
 * date, a count, a flag and two links.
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
export type CopyNoticeOutcome = "SENT" | "RETRY" | "DROPPED";
/** The database's three doors for these notices (0267's claim, read under a claim, and settle), asked on the API's system login. */
export type CopyNoticeRepository = Readonly<{
  claim: (limit: number) => Promise<readonly CopyNoticeClaim[]>;
  read: (claim: CopyNoticeClaim) => Promise<CopyNoticeMail | null>;
  complete: (claim: CopyNoticeClaim, outcome: CopyNoticeOutcome) => Promise<boolean>;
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
   * One pass. A notice whose send failed is claimable again after its claim runs out; the database ends it after twenty tries. A settle that
   * throws is logged by its marker alone and the pass goes on, so one claim never stops the others.
   */
  async reconcile(limit = 100): Promise<void> {
    for (const claim of await this.repository.claim(limit)) {
      let outcome: CopyNoticeOutcome;
      try { outcome = await this.send(claim); } catch { outcome = "RETRY"; }
      try { await this.repository.complete(claim, outcome); } catch { console.error("[COPY_NOTICE_COMPLETE_FAILED]"); }
    }
  }

  private async send(claim: CopyNoticeClaim): Promise<CopyNoticeOutcome> {
    const notice = await this.repository.read(claim);
    if (notice === null) return "DROPPED";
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
