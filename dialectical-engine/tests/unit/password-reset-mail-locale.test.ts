import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { renderPasswordResetMail } from "../../apps/api/src/password-reset-mail.js";
import { PostgresPasswordResetRepository } from "../../packages/db/src/password-reset.js";
import { copyOf } from "@debateai/mail-templates";
import { mailAlternatives, mailSubject } from "../support/accountMail.js";

// The password-reset renderer takes the language the worker claimed, the claim maps the stored column, and the
// request's value reaches the repository as a Source field. The sentences of these mails are English in every
// catalogue until the release's translation pass; the line under the button, in the HTML part, is already translated.
const options = { from: "noreply@dezbatere.ro", publicAppUrl: "https://preview.example.test" }, token = "A".repeat(43), cancelToken = "B".repeat(43);
const base = { messageId: randomUUID(), recipient: "owned@example.test", expiresAt: new Date("2026-10-06T12:00:00Z") };

describe("password-reset mail in the stored language (C09.5)", () => {
  it("renders the Romanian proof mail for ro: the ro catalogue's words, the Romanian date and Content-Language", () => {
    const message = renderPasswordResetMail({ ...base, event: "PROOF", token, cancelToken, mailLocale: "ro" }, options);
    const { text, html } = mailAlternatives(message);
    expect(mailSubject(message)).toBe(copyOf("ro", "auth.pwr.proof.subject"));
    expect(message).toContain("Content-Language: ro\r\n");
    expect(html).toContain('<html lang="ro" dir="ltr">');
    expect(text).toContain(copyOf("ro", "auth.pwr.proof.body"));
    // The end of the link as a Romanian reader writes it, in UTC; the machine instant travels only in a header.
    expect(text).toContain(copyOf("ro", "auth.pwr.proof.validity").replace("{expiry}", "6 octombrie 2026, 12:00 (UTC)"));
    expect(text).not.toContain("2026-10-06T12:00:00.000Z");
    expect(message).toContain(`\r\nX-Mail-Instant: ${base.expiresAt.getTime()}\r\n`);
    // The line under the button, in the HTML part, is translated already: the Romanian one, not the English one.
    expect(html).toContain(`${copyOf("ro", "auth.acc.button")}<br>`);
    expect(html).not.toContain(copyOf("en", "auth.acc.button"));
    expect(text).toContain(`\r\n${options.publicAppUrl}/reset-password#token=${token}\r\n`);
    expect(text).toContain(`\r\n${options.publicAppUrl}/reset-password#cancel=${cancelToken}\r\n`);
  });

  it("renders the Arabic completion mail for ar with its own subject, right to left", () => {
    const message = renderPasswordResetMail({ ...base, event: "COMPLETED", mailLocale: "ar" }, options);
    expect(mailSubject(message)).toBe(copyOf("ar", "auth.pwr.completed.subject"));
    expect(message).toContain("Content-Language: ar\r\n");
    expect(mailAlternatives(message).html).toContain('<html lang="ar" dir="rtl">');
    expect(mailAlternatives(message).text).toContain(copyOf("ar", "auth.pwr.completed.body"));
  });

  it("renders en-GB as the English catalogue with Content-Language en and the English sentences unchanged", () => {
    const message = renderPasswordResetMail({ ...base, event: "COMPLETED", mailLocale: "en-GB" }, options);
    expect(message).toContain("Subject: Your password was changed\r\n");
    expect(message).toContain("Content-Language: en\r\n");
    expect(mailAlternatives(message).text).toContain("Your authenticator app is the same as before, and so are any recovery codes you saved.");
  });

  it("refuses a mail-locale value outside the 37 accepted values", () => {
    expect(() => renderPasswordResetMail({ ...base, event: "COMPLETED", mailLocale: "xx" }, options)).toThrow("PASSWORD_RESET_MAIL_INPUT_INVALID");
  });
});

describe("the claim maps the stored mail_locale column (C09.7)", () => {
  const notice = {
    noticeId: randomUUID(), leaseId: randomUUID(), userId: randomUUID(), channelId: randomUUID(), event: "PROOF",
    payload: { v: 1 }, expiresAt: "2026-10-06T12:00:00.000Z"
  };
  const claimingPool = (result: unknown) => ({ query: async () => ({ rows: [{ result }] }) }) as never;

  it("returns mailLocale from the stored value and drops the column name", async () => {
    const repo = new PostgresPasswordResetRepository(claimingPool({ ...notice, mail_locale: "ro" }), {} as never, 1);
    const claimed = await repo.claimNotice(1000);
    expect(claimed).toEqual({ ...notice, mailLocale: "ro" });
    expect(claimed).not.toHaveProperty("mail_locale");
  });

  it("refuses a stored value outside the 37 values, so the row fails closed", async () => {
    const repo = new PostgresPasswordResetRepository(claimingPool({ ...notice, mail_locale: "xx" }), {} as never, 1);
    await expect(repo.claimNotice(1000)).rejects.toThrow("MAIL_LOCALE_INVALID");
  });

  it("returns null when no notice is claimable", async () => {
    const repo = new PostgresPasswordResetRepository(claimingPool(null), {} as never, 1);
    expect(await repo.claimNotice(1000)).toBeNull();
  });

  // NV-40: the new release claims through 0178's sweeping function; 0116's sealed claim stays for the release before.
  it("claims through the pending-notice function", async () => {
    const calls: Array<Readonly<{ text: string; args: unknown }>> = [];
    const pool = { query: async (text: string, args: unknown) => {
      calls.push({ text, args });
      return { rows: [{ result: { ...notice, mail_locale: "ro" } }] };
    } } as never;
    const repo = new PostgresPasswordResetRepository(pool, {} as never, 1);
    expect(await repo.claimNotice(1000)).toEqual({ ...notice, mailLocale: "ro" });
    expect(calls).toEqual([{ text: "SELECT identity.password_reset_claim_pending_notice($1) AS result", args: [1000] }]);
  });
});

describe("the request's mail language reaches the repository (C09.1 carrier)", () => {
  const audit = { hashSourceIp: async () => "a".repeat(64), hashUserAgent: async () => "b".repeat(64) } as never;
  const repo = new PostgresPasswordResetRepository({} as never, audit, 1);
  const context = { ip: "203.0.113.9", userAgent: "unit", requestId: "unit" };

  it("carries the request value when it is one of the 37", async () => {
    expect(await repo.prepareSource({ ...context, mailLocale: "ro" })).toEqual({ ipArgon2id: `argon2id-audit:v1:${"a".repeat(64)}`, userAgentArgon2id: `argon2id-audit:v1:${"b".repeat(64)}`, mailLocale: "ro" });
  });

  it("resolves an absent or unknown value to en before the setting is written (R-08)", async () => {
    expect((await repo.prepareSource(context)).mailLocale).toBe("en");
    expect((await repo.prepareSource({ ...context, mailLocale: "xx" })).mailLocale).toBe("en");
  });
});
