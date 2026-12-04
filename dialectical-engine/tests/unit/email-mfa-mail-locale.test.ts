// The email-recovery family renders in the language stored on its row: the copy is the catalogue of that language
// (copyOf), the dates are written the way that language writes them, and the HTML part carries its lang. The
// sentences of these mails are English in every catalogue until the release's translation pass; the line under the
// button (in the HTML part) is translated already, so it and the dates tell the languages apart here. The English pins are in
// email-mfa-wait-mail.test.ts.
import { describe, expect, it, vi } from "vitest";
import { copyOf } from "@debateai/mail-templates";
import { encrypt } from "@debateai/crypto";
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows } from "@debateai/register";
import { EmailRecoveryNotificationWorker, renderEmailRecoveryMail, type EmailRecoveryMail } from "../../apps/api/src/email-mfa-mail.js";
import { emailRecoveryNoticeAad } from "../../apps/api/src/email-mfa-recovery.js";
import { mailAlternatives, mailSubject } from "../support/accountMail.js";

const options = { from: "noreply@example.test", publicAppUrl: "https://app.example.test" };
const CANCEL = "C".repeat(43), FINISH = "F".repeat(43), TOKEN = "T".repeat(43);
const NOT_BEFORE = new Date("2026-10-10T12:00:00.000Z"), EXPIRES = new Date("2026-10-17T12:00:00.000Z");
const base = { flow: "mfa_recovery", messageId: "11111111-1111-4111-8111-111111111111", recipient: "main@example.test", expiresAt: EXPIRES } as const;
// The plain part is one block per paragraph: a sentence counts only as a whole line, never as a part of a longer one.
const lines = (message: string) => mailAlternatives(message).text.split("\r\n");
const render = (mail: Record<string, unknown>) => renderEmailRecoveryMail(mail as EmailRecoveryMail, options);
// The moments these mails print, as each language writes them; they know the reader's language, not their zone.
const MOMENTS: Record<string, Record<"expires" | "notBefore", string>> = {
  ro: { expires: "17 octombrie 2026, 12:00 (UTC)", notBefore: "10 octombrie 2026, 12:00 (UTC)" },
  ar: { expires: "17 أكتوبر 2026 في 12:00 (UTC)", notBefore: "10 أكتوبر 2026 في 12:00 (UTC)" },
  en: { expires: "17 October 2026, 12:00 (UTC)", notBefore: "10 October 2026, 12:00 (UTC)" }
};

// The expected sentence of a locale, read from the catalogue with its placeholders filled the way the renderer fills them.
const copy = (locale: string, key: string, values: Record<string, string> = {}) =>
  Object.entries(values).reduce((text, [name, value]) => text.replace(`{${name}}`, value), copyOf(locale, key));

describe("the copy is the catalogue of the stored language", () => {
  it.each(["ro", "ar"])("the test's own expectations differ from English in %s (no vacuous pass)", locale => {
    expect(copy(locale, "auth.acc.button")).not.toBe(copy("en", "auth.acc.button"));
    expect(MOMENTS[locale]!.expires).not.toBe(MOMENTS.en!.expires);
  });

  it("renders the authenticator PROOF in ro: subject, body sentences, both links and its cancel branch", () => {
    const text = render({ ...base, mailLocale: "ro", event: "PROOF", token: TOKEN, cancelToken: CANCEL });
    expect(mailSubject(text)).toBe(copy("ro", "auth.emr.mfa.proof.subject"));
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.proof.body"));
    expect(lines(text)).toContain(`${copy("ro", "auth.emr.mfa.proof.action")}:`);
    expect(lines(text)).toContain(`https://app.example.test/recover-authenticator#token=${TOKEN}`);
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.proof.validity", { expiry: MOMENTS.ro!.expires }));
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.proof.aside"));
    expect(lines(text)).toContain(`${copy("ro", "auth.emr.mfa.proof.cancel")}:`);
    expect(lines(text)).toContain(`https://app.example.test/recover-authenticator#cancel=${CANCEL}`);
    // The line that writes the link out under the button, for a mail program where buttons fail, is in the HTML part.
    expect(mailAlternatives(text).html).toContain(`${copy("ro", "auth.acc.button")}<br>`);
    expect(mailAlternatives(text).html).not.toContain(copy("en", "auth.acc.button"));
    expect(mailAlternatives(text).html).toContain('<html lang="ro" dir="ltr">');
  });

  it("renders the STARTED mail in ro with the cancel link under the PROOF copy's label", () => {
    const text = render({ ...base, mailLocale: "ro", event: "STARTED", cancelToken: CANCEL });
    expect(mailSubject(text)).toBe(copy("ro", "auth.emr.mfa.started.subject"));
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.started.body"));
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.started.aside"));
    expect(lines(text)).toContain(`${copy("ro", "auth.emr.mfa.proof.cancel")}:`);
    expect(mailAlternatives(text).text).toContain(`#cancel=${CANCEL}\r\n`);
  });

  it("renders the WAITING notice in ar with its wait time filled into the sentence and its cancel link", () => {
    const text = render({ ...base, mailLocale: "ar", event: "WAITING", notBefore: NOT_BEFORE, cancelToken: CANCEL });
    expect(mailSubject(text)).toBe(copy("ar", "auth.emr.mfa.waiting.subject"));
    expect(lines(text)).toContain(copy("ar", "auth.emr.mfa.waiting.safe", { notBefore: MOMENTS.ar!.notBefore }));
    expect(lines(text)).toContain(copy("ar", "auth.emr.mfa.waiting.aside"));
    expect(lines(text)).toContain(`${copy("ar", "auth.emr.mfa.waiting.action")}:`);
    expect(mailAlternatives(text).text).toContain(`#cancel=${CANCEL}\r\n`);
    expect(mailAlternatives(text).text).not.toContain("{notBefore}");
    expect(mailAlternatives(text).html).toContain('<html lang="ar" dir="rtl">');
  });

  it("renders the backup-email PROOF in ro, and the VERIFIED mail in ro", () => {
    const proof = render({ ...base, flow: "backup_email", mailLocale: "ro", event: "PROOF", token: TOKEN });
    expect(mailSubject(proof)).toBe(copy("ro", "auth.emr.backup.proof.subject"));
    expect(lines(proof)).toContain(copy("ro", "auth.emr.backup.proof.validity", { expiry: MOMENTS.ro!.expires }));
    expect(mailAlternatives(proof).text).toContain(`\r\nhttps://app.example.test/verify-backup-email#token=${TOKEN}\r\n`);
    const verified = render({ ...base, flow: "backup_email", mailLocale: "ro", event: "VERIFIED" });
    expect(mailSubject(verified)).toBe(copy("ro", "auth.emr.backup.verified.subject"));
    expect(lines(verified)).toContain(copy("ro", "auth.emr.backup.verified.body"));
  });

  it("renders the finish link in ro with its expiry", () => {
    const text = render({ ...base, mailLocale: "ro", event: "FINISH", finishToken: FINISH });
    expect(mailSubject(text)).toBe(copy("ro", "auth.emr.mfa.finish.subject"));
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.finish.aside"));
    expect(lines(text)).toContain(copy("ro", "auth.emr.mfa.finish.validity", { expiry: MOMENTS.ro!.expires }));
    expect(lines(text)).toContain(`https://app.example.test/recover-authenticator#finish=${FINISH}`);
  });

  it.each([["ro", "ro"], ["ar", "ar"], ["en-GB", "en"]])("states Content-Language for %s as %s in the header block", (locale, cc) => {
    const text = render({ ...base, mailLocale: locale, event: "COMPLETED" });
    expect(text).toContain(`\r\nContent-Language: ${cc}\r\n`);
  });

  it("gives en-GB the English catalogue (the same sentences as en)", () => {
    const british = render({ ...base, mailLocale: "en-GB", event: "CANCELLED" });
    const english = render({ ...base, mailLocale: "en", event: "CANCELLED" });
    expect(british.replace(/Message-ID: .*\r\n/, "")).toBe(english.replace(/Message-ID: .*\r\n/, ""));
  });

  it("refuses a mail language outside the 37 values", () => {
    expect(() => render({ ...base, mailLocale: "xx", event: "COMPLETED" })).toThrow("EMAIL_RECOVERY_MAIL_INPUT_INVALID");
  });
});

describe("the notice worker sends each row in the language its claim carries", () => {
  const USER = "22222222-2222-4222-8222-222222222222", CHANNEL = "33333333-3333-4333-8333-333333333333", KEY = Buffer.alloc(32, 9);
  async function deliver(mailLocale: string | undefined, event: "PROOF" | "STARTED", payload: Record<string, unknown>) {
    const sent: EmailRecoveryMail[] = [];
    const notice = { noticeId: base.messageId, leaseId: "44444444-4444-4444-8444-444444444444", userId: USER, channelId: CHANNEL, event, payload: encrypt(KEY, Buffer.from(JSON.stringify(payload)), emailRecoveryNoticeAad("mfa_recovery", USER, CHANNEL)), expiresAt: EXPIRES.toISOString(), cancelAllowed: true, ...(mailLocale === undefined ? {} : { mailLocale }) };
    let claimed = false;
    const repository = { expire: vi.fn(async () => 0), claimNotice: vi.fn(async () => { if (claimed) return null; claimed = true; return notice as never; }), finishNotice: vi.fn(async () => true) };
    const worker = new EmailRecoveryNotificationWorker({ flow: "mfa_recovery", repository, users: { load: async () => Buffer.from(KEY) } as never, sender: { send: async mail => { sent.push(mail); } }, authPolicy: authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), reportDiagnostic: () => {}, dispatch: async prepare => { await (await prepare())?.(); } });
    await worker.reconcile(5);
    return sent;
  }
  it("hands the claimed language to the mail of a PROOF row stored in ro", async () => {
    const sent = await deliver("ro", "PROOF", { recipient: "main@example.test", token: TOKEN, cancelToken: CANCEL });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ event: "PROOF", mailLocale: "ro" });
    const message = render({ ...sent[0]! } as never);
    expect(message).toContain("\r\nContent-Language: ro\r\n");
    expect(mailAlternatives(message).html).toContain(`${copy("ro", "auth.acc.button")}<br>`);
    expect(lines(message)).toContain(copy("ro", "auth.emr.mfa.proof.validity", { expiry: MOMENTS.ro!.expires }));
  });
  it("sends a row without a stored language as English (the pinned default of the renderer)", async () => {
    const sent = await deliver(undefined, "STARTED", { recipient: "main@example.test", cancelToken: CANCEL });
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty("mailLocale");
    const message = render({ ...sent[0]! } as never);
    expect(message).toContain("\r\nSubject: Replacing your authenticator app has started\r\n");
    expect(message).toContain("\r\nContent-Language: en\r\n");
  });
});
