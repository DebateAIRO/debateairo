import { decrypt, type AeadAad, type ReadableUserDekStore } from "@debateai/crypto";
import type { EmailSignInMailClaim, PostgresEmailSignInMailRepository } from "@debateai/db";
import { isSingleDeliverableRecipient, type ConsumerSecurityNoticeSender, type TemplatedMailChannel } from "./mail-channel.js";
import { emailConfirmCodeAad, emailSignInCodeAad } from "./sessions.js";

/** How often one mail is tried before it is given up, and how long a failed try waits. */
const EMAIL_SIGN_IN_MAIL_TRIES = 3;
const EMAIL_SIGN_IN_MAIL_RETRY_MS = 30_000;
/** Rows the sweeper may remove in one pass. */
const PRUNE_BATCH = 200;

const addressAad = (userId: string, channelType: "email" | "recovery_email"): AeadAad =>
  ["identity", channelType === "email" ? "user.email_ciphertext" : "user.recovery_email_ciphertext", userId, "run:none", userId, `user-dek:${userId}`, "1"];

/**
 * The mails of sign in with an emailed code (database step 0200): the code to the sign-in address, and the "new sign-in"
 * notice to every verified address after a sign-in finished with one; and (0201) the code that confirms an everyday action,
 * to the sign-in address too. Woken right after a code is asked for or a sign-in
 * is finished, so the code goes out at once; the API's timer catches whatever a wake-up missed. Each mail is leased in
 * the database, opened with the account's own key, sent, and settled; the database erases the sealed code once it is
 * sent, given up, or no longer usable. The code is never logged.
 */
export class EmailSignInMailWorker {
  private active: Promise<void> | null = null;
  constructor(private readonly dependencies: Readonly<{
    repository: Pick<PostgresEmailSignInMailRepository, "claim" | "finish" | "prune">;
    users: ReadableUserDekStore;
    codeSender: Pick<TemplatedMailChannel, "sendTemplated">;
    noticeSender: ConsumerSecurityNoticeSender;
    /** How long one mail is leased: the mail program's time and the work before it. 1 to 60 seconds. */
    leaseMs: number;
    reportDiagnostic: (code: string) => void;
  }>) {
    if (!Number.isInteger(dependencies.leaseMs) || dependencies.leaseMs < 1000 || dependencies.leaseMs > 60_000) throw new TypeError("EMAIL_SIGN_IN_MAIL_LEASE_INVALID");
  }

  /** Sends at most `batch` mails; one pass at a time (a second call while one runs joins it). */
  reconcile(batch = 50): Promise<void> {
    if (this.active !== null) return this.active;
    this.active = this.run(batch).finally(() => { this.active = null; });
    return this.active;
  }

  private report(code: string): void { try { this.dependencies.reportDiagnostic(code); } catch { /* A diagnostic never stops the worker. */ } }

  private async run(batch: number): Promise<void> {
    if (!Number.isInteger(batch) || batch < 1 || batch > 500) throw new TypeError("EMAIL_SIGN_IN_MAIL_BATCH_INVALID");
    for (let index = 0; index < batch; index++) {
      const claim = await this.dependencies.repository.claim(this.dependencies.leaseMs);
      if (claim === null) break;
      let sent = false;
      try { await this.send(claim); sent = true; } catch { this.report("EMAIL_SIGN_IN_MAIL_PENDING"); }
      try {
        if (!await this.dependencies.repository.finish(claim, sent, EMAIL_SIGN_IN_MAIL_RETRY_MS, EMAIL_SIGN_IN_MAIL_TRIES)) this.report("EMAIL_SIGN_IN_MAIL_ACK_PENDING");
      } catch { this.report("EMAIL_SIGN_IN_MAIL_ACK_PENDING"); }
    }
    try { await this.dependencies.repository.prune(PRUNE_BATCH); } catch { this.report("EMAIL_SIGN_IN_PRUNE_PENDING"); }
  }

  private async send(claim: EmailSignInMailClaim): Promise<void> {
    let key: Buffer | undefined, address: Buffer | undefined, plain: Buffer | undefined;
    try {
      key = await this.dependencies.users.load(claim.userId);
      address = decrypt(key, claim.addressCiphertext, addressAad(claim.userId, claim.channelType));
      const recipient = address.toString("utf8");
      if (!isSingleDeliverableRecipient(recipient)) throw new Error("MAIL_INPUT_INVALID");
      if (claim.kind === "NEW_SIGN_IN") {
        await this.dependencies.noticeSender.sendConsumerSecurityNotice({ recipient, messageId: claim.mailId, eventKind: "NEW_SIGN_IN",
          happenedAt: new Date(claim.happenedAt), display: { locale: claim.mailLocale, timeZone: null } });
        return;
      }
      // A code goes to the sign-in address only, which the database checked when it leased the mail.
      if ((claim.kind !== "CODE" && claim.kind !== "CONFIRM_CODE") || claim.channelType !== "email" || claim.payload === null || claim.codeId === null) throw new Error("MAIL_INPUT_INVALID");
      const confirm = claim.kind === "CONFIRM_CODE";
      plain = decrypt(key, claim.payload, confirm ? emailConfirmCodeAad(claim.userId, claim.codeId) : emailSignInCodeAad(claim.userId, claim.codeId));
      const payload: unknown = JSON.parse(plain.toString("utf8"));
      const code = typeof payload === "object" && payload !== null && Object.keys(payload).length === 1 ? (payload as { code?: unknown }).code : undefined;
      if (typeof code !== "string" || !/^\d{6}$/u.test(code)) throw new Error("MAIL_INPUT_INVALID");
      await this.dependencies.codeSender.sendTemplated({ to: recipient, templateId: confirm ? "CONFIRM_CODE" : "SIGN_IN_CODE", locale: claim.mailLocale, params: { code }, messageId: claim.mailId });
    } finally {
      plain?.fill(0);
      address?.fill(0);
      key?.fill(0);
    }
  }
}
