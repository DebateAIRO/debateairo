// The mail program's schema v2 checks every mail against the release's OWN producers, so it cannot drift from them the
// way the frozen v4 copy did. This file first records that drift as a measured fact, then guards against it: every
// account template, in every language, on both public origins; every reset, recovery-email, authenticator-recovery and
// team-help event on both origins; and the templated mail the API's own sender writes.
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mailAlternatives, withMailPart, withMailParts } from "../support/accountMail.js";
import { renderPasswordResetMail } from "../../apps/api/src/password-reset-mail.js";
import { renderEmailRecoveryMail } from "../../apps/api/src/email-mfa-mail.js";
import { buildTemplatedMessage } from "../../apps/api/src/mail-mime.js";
import {
  MemoryTemplatedMailSender, SendmailConsumerAccountSender, SendmailEmailChangeMailSender, SendmailMailSender, SendmailRecoveryEmailMailSender,
  SendmailSecurityNotificationSender, emailChangeLink, isSingleDeliverableRecipient, recoveryEmailLink, renderAccountMailMessage
} from "../../apps/api/src/mail-channel.js";

const mail = await import("../../deploy/" + "preview-auth-dev/v1/mail-handoff.mjs");
const v4 = await import("../../deploy/" + "preview-mail/v4-20261005/sendmail-owned-preview.mjs");
const fixture = await import("../../deploy/" + "preview-mail/v4-20261005/synthetic-recipient-fixture.mjs");
const accountTemplate = await import("../../apps/api/src/" + "account-mail-template.mjs");

const PREVIEW = "https://v3-preview.dezbatere.ro";
const MAIN = "https://dezbatere.ro";
const ORIGINS = [PREVIEW, MAIN] as const;
const FROM = "noreply@dezbatere.ro";
const TOKEN = "T".repeat(43), CANCEL = "C".repeat(43), FINISH = "F".repeat(43);
const ID = "11111111-1111-4111-8111-111111111111";
const EXPIRES = new Date("2026-10-06T22:00:00Z");
const STRANGER = "stranger@example.com";
const PROOF: string = fixture.aliases["verification-direct-and-recovery-proof"];

const open = mail.openRecipient(isSingleDeliverableRecipient);
const allowList = mail.allowListRecipient(fixture.recipientPolicy);
const siteOptions = (origin: string, recipientOf: unknown) => ({
  from: FROM, origin, renderPasswordResetMail, renderEmailRecoveryMail, buildTemplatedMessage, renderAccountMail: renderAccountMailMessage, recipientOf
});
const legacyOptions = { from: FROM, publicAppUrl: PREVIEW, renderPasswordResetMail, renderEmailRecoveryMail, buildTemplatedMessage, recipientPolicy: fixture.recipientPolicy };
const refused = (run: () => unknown) => expect(run).toThrow(/^PREVIEW_MAIL_REFUSED$/);

/** The input each API sender gives the account composition (mail-channel.ts), for one template on one origin. */
function accountInput(template: string, origin: string, recipient: string, display?: { locale: string; timeZone: string | null }) {
  const link = (path: string) => { const url = new URL(path, origin); url.hash = `token=${TOKEN}`; return url; };
  const urls: Record<string, () => URL> = {
    "verification-v1": () => link("/verify-email"),
    "consumer-recovery-v1": () => link("/recover"),
    "recovery-v1": () => new URL(recoveryEmailLink(origin, TOKEN)),
    "email-change-confirm-v1": () => new URL(emailChangeLink(origin, "confirm", TOKEN)),
    "email-change-notice-v1": () => new URL(emailChangeLink(origin, "cancel", TOKEN))
  };
  return {
    template, recipient, ...(display === undefined ? {} : { display }),
    ...(template === "email-change-unavailable-v1" ? {} : { expiresAt: EXPIRES }),
    ...(template.startsWith("security-") ? { messageId: ID } : {}),
    ...(urls[template] ? { url: urls[template]!() } : {}),
    ...(template === "email-change-notice-v1" ? { newEmail: "next@example.com" } : {})
  } as Parameters<typeof renderAccountMailMessage>[0];
}
const accountMail = (template: string, origin: string, recipient: string, display?: { locale: string; timeZone: string | null }) =>
  Buffer.from(renderAccountMailMessage(accountInput(template, origin, recipient, display), FROM), "utf8");

/** The current mail with the header lines v4 knows put back: its sender line, and no Reply-To. The parts stay. */
const withV4Headers = (message: Buffer) => Buffer.from(message.toString("utf8")
  .replace(`From: Dialectical Engine <${FROM}>\r\n`, `From: dezbatere.ro <${FROM}>\r\n`).replace(/\r\nReply-To: [^\r]*\r\n/u, "\r\n"), "utf8");

describe("measured: the schema v1 path refuses the API's current account mail", () => {
  it("v4 refuses every current account mail even to an allow-listed address; v2 takes the same bytes", () => {
    // The proving address may receive every account purpose under v4's own rule, so a refusal is the mail, not the address.
    const to = PROOF;
    for (const locale of ["en", "ro", "en-US"]) {
      const verification = accountMail("verification-v1", PREVIEW, to, { locale, timeZone: null });
      const notice = accountMail("security-method-changed-v1", PREVIEW, to, { locale, timeZone: null });
      const codeUsed = accountMail("security-recovery-code-used-v1", PREVIEW, to, { locale, timeZone: null });
      // The sender line is the product's name now, which v4 does not know: every mail stops at its header check.
      for (const message of [verification, notice, codeUsed]) {
        expect(() => v4.ownedForwardingMessage(message, fixture.recipientPolicy), locale).toThrow(/^OWNED_PREVIEW_MAIL_HEADER_REFUSED$/);
      }
      // With v4's sender line back and no Reply-To, the header block passes and the copy is refused.
      expect(() => v4.ownedForwardingMessage(withV4Headers(verification), fixture.recipientPolicy), locale).toThrow(/^OWNED_PREVIEW_MAIL_TEMPLATE_REFUSED$/);
      expect(() => v4.ownedForwardingMessage(withV4Headers(notice), fixture.recipientPolicy), locale).toThrow(/^OWNED_PREVIEW_MAIL_TEMPLATE_REFUSED$/);
      // v4 does not know this template at all.
      expect(() => v4.ownedForwardingMessage(withV4Headers(codeUsed), fixture.recipientPolicy), locale).toThrow(/^OWNED_PREVIEW_MAIL_HEADER_REFUSED$/);
      for (const message of [verification, notice, codeUsed]) {
        refused(() => mail.selectCanonicalMail(message, legacyOptions));
        expect(mail.selectSiteMail(message, siteOptions(PREVIEW, allowList))).toMatchObject({ family: "account", recipient: to });
      }
    }
  });

  it("the sender line, Reply-To and Content-Language are causes, not the only ones: the API's HTML also writes dir", () => {
    const to = PROOF;
    const message = accountMail("verification-v1", PREVIEW, to, { locale: "en", timeZone: null });
    expect(message.toString("utf8")).toContain("\r\nContent-Language: en\r\n");
    expect(mailAlternatives(message.toString("utf8")).html).toContain('<html lang="en" dir="ltr">');
    const v4Headers = Buffer.from(withV4Headers(message).toString("utf8").replace("Content-Language: en\r\n", ""), "utf8");
    expect(v4Headers.toString("utf8")).not.toMatch(/\r\n(?:Reply-To|Content-Language): /u);
    expect(() => v4.ownedForwardingMessage(v4Headers, fixture.recipientPolicy)).toThrow(/^OWNED_PREVIEW_MAIL_TEMPLATE_REFUSED$/);
  });
});

describe("drift guard: account mail through the API's own composition", () => {
  it("knows the API's fifteen account templates", () => {
    expect(accountTemplate.ACCOUNT_MAIL_TEMPLATES).toEqual(["verification-v1", "recovery-v1", "security-scheduled-v1", "security-cancelled-v1", "security-completion-v1",
      "email-change-confirm-v1", "email-change-notice-v1", "email-change-unavailable-v1", "consumer-recovery-v1", "security-method-changed-v1",
      "security-codes-regenerated-v1", "security-recovery-proved-v1", "security-recovery-completed-v1", "security-recovery-code-used-v1", "security-new-sign-in-v1"]);
  });

  const named = ["en", "ro", "en-US", "en-GB", "ar"];
  for (const origin of ORIGINS) {
    it(`open mode on ${origin} takes every template in en, ro, en-US, en-GB and ar unchanged, to its own To`, () => {
      for (const template of accountTemplate.ACCOUNT_MAIL_TEMPLATES as string[]) for (const [index, locale] of named.entries()) {
        const message = accountMail(template, origin, STRANGER, { locale, timeZone: index % 2 === 0 ? null : "Europe/Bucharest" });
        const selected = mail.selectSiteMail(message, siteOptions(origin, open));
        expect(selected.family, `${template} ${locale}`).toBe("account");
        expect(selected.recipient).toBe(STRANGER);
        expect(selected.message.equals(message), `${template} ${locale}`).toBe(true);
      }
    });

    it(`open mode on ${origin} takes every template in every one of the 37 languages, and with no language given`, () => {
      for (const template of accountTemplate.ACCOUNT_MAIL_TEMPLATES as string[]) {
        for (const locale of accountTemplate.ACCOUNT_MAIL_LOCALES as string[]) {
          const message = accountMail(template, origin, STRANGER, { locale, timeZone: "America/New_York" });
          expect(mail.selectSiteMail(message, siteOptions(origin, open)).message.equals(message), `${template} ${locale}`).toBe(true);
        }
        const english = accountMail(template, origin, STRANGER);
        expect(mail.selectSiteMail(english, siteOptions(origin, open)).message.equals(english), template).toBe(true);
      }
    });
  }

  it("refuses a link template rendered for the other origin, and keeps link-free notices on either", () => {
    const linked = ["verification-v1", "recovery-v1", "consumer-recovery-v1", "email-change-confirm-v1", "email-change-notice-v1"];
    for (const template of accountTemplate.ACCOUNT_MAIL_TEMPLATES as string[]) {
      const message = accountMail(template, PREVIEW, STRANGER);
      if (linked.includes(template)) refused(() => mail.selectSiteMail(message, siteOptions(MAIN, open)));
      else expect(mail.selectSiteMail(message, siteOptions(MAIN, open)).family).toBe("account");
    }
  });

  const swapped = (message: Buffer, from: string, to: string) => { const text = message.toString("utf8"); expect(text).toContain(from); return Buffer.from(text.replace(from, to), "utf8"); };
  const withPlain = (message: Buffer, change: (text: string) => string) => withMailPart(message, "plain", change);
  const SENDER = `From: Dialectical Engine <${FROM}>`, REPLY_TO = "Reply-To: support@dezbatere.ro";
  /** The message with its Reply-To line taken out and written again just before `before`. */
  const replyToBefore = (message: Buffer, before: string) =>
    swapped(swapped(message, `\r\n${REPLY_TO}\r\n`, "\r\n"), `\r\n${before}`, `\r\n${REPLY_TO}\r\n${before}`);
  it.each([
    ["a second recipient", (m: Buffer) => swapped(m, `To: ${PROOF}`, `To: ${PROOF}, other@example.com`)],
    ["a Bcc", (m: Buffer) => swapped(m, "MIME-Version: 1.0", "Bcc: other@example.com\r\nMIME-Version: 1.0")],
    ["an extra header", (m: Buffer) => swapped(m, "MIME-Version: 1.0", "X-Priority: 1\r\nMIME-Version: 1.0")],
    // The one sender line is the product's name before the fixed no-reply address.
    ["another From", (m: Buffer) => swapped(m, SENDER, "From: Dialectical Engine <billing@dezbatere.ro>")],
    ["the old sender line", (m: Buffer) => swapped(m, SENDER, `From: dezbatere.ro <${FROM}>`)],
    ["a bare sender address", (m: Buffer) => swapped(m, SENDER, `From: ${FROM}`)],
    ["a quoted display name", (m: Buffer) => swapped(m, SENDER, `From: "Dialectical Engine" <${FROM}>`)],
    // A reply reaches the support address, named once, right after Subject.
    ["a Reply-To to another address", (m: Buffer) => swapped(m, REPLY_TO, "Reply-To: x@example.com")],
    ["a Reply-To to the office address", (m: Buffer) => swapped(m, REPLY_TO, "Reply-To: office@dezbatere.ro")],
    ["no Reply-To", (m: Buffer) => swapped(m, `\r\n${REPLY_TO}\r\n`, "\r\n")],
    ["a second Reply-To", (m: Buffer) => swapped(m, REPLY_TO, `${REPLY_TO}\r\nReply-To: x@example.com`)],
    ["a Reply-To before Subject", (m: Buffer) => replyToBefore(m, "Subject: ")],
    ["a Reply-To after the language line", (m: Buffer) => replyToBefore(m, "MIME-Version: 1.0")],
    ["another boundary", (m: Buffer) => Buffer.from(m.toString("utf8").replaceAll("dialectical-account-v1", "dialectical-account-v2"), "utf8")],
    ["a folded line", (m: Buffer) => swapped(m, "\r\nMIME-Version: 1.0", "\r\n MIME-Version: 1.0")],
    ["a trailer", (m: Buffer) => Buffer.concat([m, Buffer.from("trailer\r\n")])],
    ["a link on another host", (m: Buffer) => withPlain(m, (t) => t.replace(`${PREVIEW}/verify-email#token=`, "https://evil.example/verify-email#token="))],
    ["a link on another host in the HTML part only", (m: Buffer) => withMailPart(m, "html", (t) => t.replaceAll(`${PREVIEW}/verify-email#token=`, "https://evil.example/verify-email#token="))],
    ["a link on another path", (m: Buffer) => withMailParts(m, (t) => t.replaceAll(`${PREVIEW}/verify-email#token=`, `${PREVIEW}/recover#token=`))],
    ["a second link", (m: Buffer) => withPlain(m, (t) => `${t}${PREVIEW}/verify-email#token=${"X".repeat(43)}\r\n`)],
    ["changed wording", (m: Buffer) => withPlain(m, (t) => t.replace("Dialectical Engine", "Dialectical Engine!"))],
    ["another template name", (m: Buffer) => swapped(m, "X-Account-Template: verification-v1", "X-Account-Template: recovery-v1")],
    ["another expiry", (m: Buffer) => swapped(m, `X-Account-Expires: ${EXPIRES.getTime()}`, `X-Account-Expires: ${EXPIRES.getTime() + 60_000}`)]
  ])("refuses an account mail with %s, in both v2 modes", (_name, tamper) => {
    const message = tamper(accountMail("verification-v1", PREVIEW, PROOF));
    refused(() => mail.selectSiteMail(message, siteOptions(PREVIEW, open)));
    refused(() => mail.selectSiteMail(message, siteOptions(PREVIEW, allowList)));
  });

  describe("the bytes the API's own account senders hand to the mail program", () => {
    let folder = "", sink = "", output = "";
    beforeAll(async () => {
      folder = await mkdtemp(join(tmpdir(), "lock-mail-sink-"));
      output = join(folder, "message");
      sink = join(folder, "sink.mjs");
      await writeFile(sink, `#!${process.execPath}\nimport fs from "node:fs";const b=[];for await(const c of process.stdin)b.push(c);fs.writeFileSync(${JSON.stringify(output)},Buffer.concat(b));\n`);
      await chmod(sink, 0o700);
    });
    afterAll(async () => { if (folder) await rm(folder, { recursive: true, force: true }); });

    it.each(ORIGINS)("every account sender's mail on %s passes open mode unchanged", async (origin) => {
      const gate = { authorize: async () => true };
      const options = { executable: sink, from: FROM, publicAppUrl: origin, timeoutMs: 20_000, gate };
      const display = { locale: "ro", timeZone: "Europe/Bucharest" };
      const verification = new SendmailMailSender(options), recovery = new SendmailRecoveryEmailMailSender(options);
      const security = new SendmailSecurityNotificationSender({ executable: sink, from: FROM, timeoutMs: 20_000, gate });
      const change = new SendmailEmailChangeMailSender(options), consumer = new SendmailConsumerAccountSender(options);
      const sends: Array<() => Promise<void>> = [
        () => verification.sendVerification({ attemptId: ID, recipient: STRANGER, token: TOKEN, expiresAt: EXPIRES, display }),
        () => recovery.sendRecoveryEmail({ kind: "confirmation", recipient: STRANGER, token: TOKEN, expiresAt: EXPIRES, display }),
        ...(["SCHEDULED", "CANCELLED", "COMPLETION"] as const).map((eventKind) => () => security.sendSecurityNotification({ messageId: ID, recipient: STRANGER, eventKind, executeAt: EXPIRES, display })),
        () => change.sendEmailChange({ kind: "confirmation", recipient: STRANGER, token: TOKEN, expiresAt: EXPIRES, display }),
        () => change.sendEmailChange({ kind: "notice", recipient: STRANGER, newEmail: "next@example.com", cancelToken: TOKEN, expiresAt: EXPIRES, display }),
        () => change.sendEmailChange({ kind: "address-unavailable", recipient: STRANGER, display }),
        () => consumer.sendRecovery({ recipient: STRANGER, token: TOKEN, expiresAt: EXPIRES, display }),
        ...(["METHOD_CHANGED", "CODES_REGENERATED", "RECOVERY_PROVED", "RECOVERY_COMPLETED", "RECOVERY_CODE_USED", "NEW_SIGN_IN"] as const)
          .map((eventKind) => () => consumer.sendConsumerSecurityNotice({ recipient: STRANGER, messageId: ID, eventKind, happenedAt: EXPIRES, display }))
      ];
      const seen: string[] = [];
      for (const send of sends) {
        await send();
        const message = await readFile(output);
        seen.push(/\r\nX-Account-Template: ([a-z0-9-]+)\r\n/.exec(message.toString("utf8"))![1]!);
        const selected = mail.selectSiteMail(message, siteOptions(origin, open));
        expect(selected.recipient).toBe(STRANGER);
        expect(selected.message.equals(message)).toBe(true);
      }
      expect(seen.sort()).toEqual([...(accountTemplate.ACCOUNT_MAIL_TEMPLATES as string[])].sort());
    }, 60_000);
  });
});

describe("reset, recovery-email, authenticator-recovery and team-help mail on both origins", () => {
  type Flow = "reset" | "backup_email" | "mfa_recovery" | "recovery_permit";
  type Event = Readonly<{ flow: Flow; event: string; cancel?: boolean }>;
  const NOT_BEFORE = new Date("2026-10-07T21:00:00Z");
  // Every event each renderer writes, and the notices that go out with or without their cancel link.
  const EVENTS: Event[] = [
    ...["PROOF", "COMPLETED", "CANCELLED", "REFUSED"].map((event) => ({ flow: "reset" as const, event })),
    ...["PROOF", "VERIFIED"].map((event) => ({ flow: "backup_email" as const, event })),
    ...["PROOF", "COMPLETED", "CANCELLED", "REFUSED", "FINISH"].map((event) => ({ flow: "mfa_recovery" as const, event })),
    ...[true, false].flatMap((cancel) => ["STARTED", "WAITING"].map((event) => ({ flow: "mfa_recovery" as const, event, cancel }))),
    ...["PROOF", "FINISH", "REFUSED", "CANCELLED"].map((event) => ({ flow: "recovery_permit" as const, event })),
    ...[true, false].map((cancel) => ({ flow: "recovery_permit" as const, event: "WAITING", cancel }))
  ];
  const PATHS: Record<Flow, string> = { reset: "/reset-password", backup_email: "/verify-backup-email", mfa_recovery: "/recover-authenticator", recovery_permit: "/recover/help" };
  const PREFIXES: Record<Flow, string> = { reset: "password-reset", backup_email: "backup-email", mfa_recovery: "mfa-recovery", recovery_permit: "recovery-permit" };
  function external({ flow, event, cancel = true }: Event, origin: string, recipient: string, mailLocale: string) {
    const linked = flow === "mfa_recovery" || flow === "recovery_permit";
    const input = {
      messageId: ID, recipient, expiresAt: EXPIRES, mailLocale, event,
      ...(event === "PROOF" ? { token: TOKEN } : {}),
      ...((flow === "reset" || linked) && event === "PROOF") || (((flow === "mfa_recovery" && event === "STARTED") || (linked && event === "WAITING")) && cancel) ? { cancelToken: CANCEL } : {},
      ...(event === "WAITING" ? { notBefore: NOT_BEFORE } : {}),
      ...(event === "FINISH" ? { finishToken: FINISH } : {})
    };
    const options = { from: FROM, publicAppUrl: origin };
    return Buffer.from(flow === "reset" ? renderPasswordResetMail(input as never, options) : renderEmailRecoveryMail({ ...input, flow } as never, options), "utf8");
  }
  const linkedEvent = (item: Event) => item.event === "PROOF" || item.event === "FINISH" || ((item.event === "STARTED" || item.event === "WAITING") && item.cancel === true);
  const timedEvent = (item: Event) => item.event === "PROOF" || item.event === "FINISH" || item.event === "WAITING";

  it("covers the twenty-one mails the reset and recovery renderers write", () => {
    expect(EVENTS).toHaveLength(21);
    expect(new Set(EVENTS.map((item) => `${item.flow} ${item.event} ${item.cancel ?? ""}`)).size).toBe(21);
  });

  for (const origin of ORIGINS) {
    it(`takes every event on ${origin}, in en, ro, en-US and ar, unchanged`, () => {
      for (const item of EVENTS) for (const locale of ["en", "ro", "en-US", "ar"]) {
        const message = external(item, origin, STRANGER, locale);
        const selected = mail.selectSiteMail(message, siteOptions(origin, open));
        expect(selected, `${item.flow} ${item.event} ${locale}`).toMatchObject({ family: "external", recipient: STRANGER });
        expect(selected.message.equals(message)).toBe(true);
        // The moment the mail prints travels in its header exactly when it prints one.
        expect(/\r\nX-Mail-Instant: \d+\r\n/u.test(message.toString("utf8")), `${item.flow} ${item.event}`).toBe(timedEvent(item));
      }
    });

    it(`takes every event on ${origin} in every catalogue language, and in allow-list mode to an allowed address`, () => {
      for (const item of EVENTS) {
        for (const locale of accountTemplate.ACCOUNT_MAIL_LOCALES as string[]) {
          const message = external(item, origin, STRANGER, locale);
          expect(mail.selectSiteMail(message, siteOptions(origin, open)).message.equals(message), `${item.flow} ${item.event} ${locale}`).toBe(true);
        }
        const allowed = external(item, origin, PROOF, "en");
        expect(mail.selectSiteMail(allowed, siteOptions(origin, allowList)), `${item.flow} ${item.event}`).toMatchObject({ family: "external", recipient: PROOF });
        refused(() => mail.selectSiteMail(external(item, origin, STRANGER, "en"), siteOptions(origin, allowList)));
      }
    });
  }

  it("refuses a Message-ID on the other host and a link on the other origin", () => {
    for (const item of EVENTS) {
      const message = external(item, PREVIEW, STRANGER, "en");
      // Rendered for the test name, offered on the main name: the Message-ID host is the test name's.
      refused(() => mail.selectSiteMail(message, siteOptions(MAIN, open)));
      // With only the Message-ID host moved, a mail that carries a link still names the test name in it. A mail with no
      // link is then exactly what the main name's renderer writes, so it passes.
      const hostOnly = Buffer.from(message.toString("utf8").replace("@v3-preview.dezbatere.ro>", "@dezbatere.ro>"), "utf8");
      if (linkedEvent(item)) refused(() => mail.selectSiteMail(hostOnly, siteOptions(MAIN, open)));
      else expect(mail.selectSiteMail(hostOnly, siteOptions(MAIN, open)).family).toBe("external");
    }
    const proof = external({ flow: "reset", event: "PROOF" }, MAIN, STRANGER, "en");
    const elsewhere = withMailParts(proof, (text) => text.replaceAll(`${MAIN}/reset-password#token=`, `${PREVIEW}/reset-password#token=`));
    refused(() => mail.selectSiteMail(elsewhere, siteOptions(MAIN, open)));
  });

  const swap = (message: Buffer, from: string, to: string) => { const text = message.toString("utf8"); expect(text).toContain(from); return Buffer.from(text.replace(from, to), "utf8"); };
  const SENDER = `From: Dialectical Engine <${FROM}>`, REPLY_TO = "Reply-To: support@dezbatere.ro";
  /** The message with its Reply-To line taken out and written again just before `before`. */
  const replyToBefore = (message: Buffer, before: string) =>
    swap(swap(message, `\r\n${REPLY_TO}\r\n`, "\r\n"), `\r\n${before}`, `\r\n${REPLY_TO}\r\n${before}`);
  /** The X-Mail-Instant line replaced by `line`, or taken out when `line` is empty. */
  const instant = (message: Buffer, line: string) => {
    const text = message.toString("utf8"), found = /\r\nX-Mail-Instant: [^\r]*\r\n/u.exec(text)?.[0];
    expect(found).toBeDefined();
    return Buffer.from(text.replace(found!, line === "" ? "\r\n" : `\r\n${line}\r\n`), "utf8");
  };
  /** The mail as the old renderer wrote it: one plain-text part, base64, under a bare sender address. */
  const singlePart = (message: Buffer) => {
    const text = message.toString("utf8"), end = text.indexOf("\r\n\r\n");
    const head = text.slice(0, end).split("\r\n").filter((line) => !/^(?:Reply-To|X-Mail-Instant|Content-Type): /u.test(line))
      .map((line) => (line === SENDER ? `From: ${FROM}` : line));
    const body = Buffer.from(mailAlternatives(text).text, "utf8").toString("base64").match(/.{1,76}/g)!.join("\r\n");
    return Buffer.from([...head, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", body].join("\r\n"), "utf8");
  };
  const reset = (origin: string) => external({ flow: "reset", event: "PROOF" }, origin, PROOF, "en");
  const waiting = (origin: string) => external({ flow: "mfa_recovery", event: "WAITING", cancel: true }, origin, PROOF, "en");
  const completed = (origin: string) => external({ flow: "mfa_recovery", event: "COMPLETED" }, origin, PROOF, "en");
  const permit = (origin: string) => external({ flow: "recovery_permit", event: "PROOF" }, origin, PROOF, "en");
  const resetLink = (origin: string, kind: string, value: string) => `${origin}/reset-password#${kind}=${value}`;
  /** A mail of another family given the team-help Message-ID, and its links moved to the team-help path. */
  const asTeamHelp = (message: Buffer, flow: Flow) => {
    const moved = linkedEventOf(message) ? withMailParts(message, (text) => text.replaceAll(PATHS[flow], PATHS.recovery_permit)) : message;
    return swap(moved, `<${PREFIXES[flow]}-`, `<${PREFIXES.recovery_permit}-`);
  };
  const linkedEventOf = (message: Buffer) => /\r\nhttps:\/\//u.test(mailAlternatives(message.toString("utf8")).text);
  const TAMPERS: ReadonlyArray<readonly [string, (origin: string) => Buffer]> = [
    ["the old single-part plain-text shape", (o) => singlePart(reset(o))],
    ["the old single-part shape of a wait notice", (o) => singlePart(waiting(o))],
    // The one moment a mail prints is read from X-Mail-Instant: it must be the producer's, present exactly when the mail
    // prints a moment, and digits only.
    ["a changed X-Mail-Instant", (o) => instant(reset(o), `X-Mail-Instant: ${EXPIRES.getTime() + 86_400_000}`)],
    ["a changed X-Mail-Instant on a wait notice", (o) => instant(waiting(o), `X-Mail-Instant: ${NOT_BEFORE.getTime() - 86_400_000}`)],
    ["no X-Mail-Instant on a mail that prints its link's end", (o) => instant(reset(o), "")],
    ["no X-Mail-Instant on a wait notice", (o) => instant(waiting(o), "")],
    ["an X-Mail-Instant on a mail that prints no moment", (o) => swap(completed(o), "\r\nMIME-Version: 1.0", `\r\nX-Mail-Instant: ${EXPIRES.getTime()}\r\nMIME-Version: 1.0`)],
    ...["abc", new Date(EXPIRES).toISOString(), `${EXPIRES.getTime()}.0`, `-${EXPIRES.getTime()}`, `0${EXPIRES.getTime()}`, `${EXPIRES.getTime()} `, "1".repeat(17)]
      .map((value) => [`a non-numeric X-Mail-Instant (${value})`, (o: string) => instant(reset(o), `X-Mail-Instant: ${value}`)] as const),
    // Only the producer's headers, each once.
    ["an extra header", (o) => swap(reset(o), "MIME-Version: 1.0", "X-Priority: 1\r\nMIME-Version: 1.0")],
    ["a Bcc", (o) => swap(reset(o), "MIME-Version: 1.0", "Bcc: other@example.com\r\nMIME-Version: 1.0")],
    ["a Content-Transfer-Encoding on the message", (o) => swap(reset(o), "MIME-Version: 1.0", "Content-Transfer-Encoding: base64\r\nMIME-Version: 1.0")],
    ["an account template header", (o) => swap(reset(o), "MIME-Version: 1.0", "X-Account-Template: verification-v1\r\nMIME-Version: 1.0")],
    ["no Message-ID", (o) => Buffer.from(reset(o).toString("utf8").replace(/\r\nMessage-ID: [^\r]*\r\n/u, "\r\n"), "utf8")],
    ["no Content-Language", (o) => swap(reset(o), "\r\nContent-Language: en\r\n", "\r\n")],
    ["a second recipient", (o) => swap(reset(o), `To: ${PROOF}`, `To: ${PROOF}, other@example.com`)],
    ["a folded line", (o) => swap(reset(o), "\r\nMIME-Version: 1.0", "\r\n MIME-Version: 1.0")],
    ["a trailer", (o) => Buffer.concat([reset(o), Buffer.from("trailer\r\n")])],
    ["another boundary", (o) => Buffer.from(reset(o).toString("utf8").replaceAll("dialectical-security-v1", "dialectical-security-v2"), "utf8")],
    // The links are read from the plain part and both parts are compared byte for byte.
    ["a link on another origin", (o) => withMailParts(reset(o), (text) => text.replaceAll(`${o}/reset-password#`, "https://evil.example/reset-password#"))],
    ["a link on another origin in the HTML part only", (o) => withMailPart(reset(o), "html", (text) => text.replaceAll(`${o}/reset-password#token=`, "https://evil.example/reset-password#token="))],
    ["a link on another path", (o) => withMailParts(reset(o), (text) => text.replaceAll(`${o}/reset-password#token=`, `${o}/recover-authenticator#token=`))],
    ["a link with its token in the query", (o) => withMailParts(reset(o), (text) => text.replaceAll(`${o}/reset-password#token=`, `${o}/reset-password?token=`))],
    ["a second token link", (o) => withMailPart(reset(o), "plain", (text) => text.replace(resetLink(o, "token", TOKEN), `${resetLink(o, "token", TOKEN)}\r\n${resetLink(o, "token", "X".repeat(43))}`))],
    ["a second cancel link", (o) => withMailPart(reset(o), "plain", (text) => text.replace(resetLink(o, "cancel", CANCEL), `${resetLink(o, "cancel", CANCEL)}\r\n${resetLink(o, "cancel", CANCEL)}`))],
    ["changed wording", (o) => withMailPart(reset(o), "plain", (text) => text.replace("the link alone can't change your password", "the link alone changes your password"))],
    // The one sender line is the product's name before the fixed no-reply address.
    ["a bare sender address", (o) => swap(reset(o), SENDER, `From: ${FROM}`)],
    ["the old sender line", (o) => swap(reset(o), SENDER, `From: dezbatere.ro <${FROM}>`)],
    ["a quoted display name", (o) => swap(reset(o), SENDER, `From: "Dialectical Engine" <${FROM}>`)],
    ["another address under the name", (o) => swap(reset(o), SENDER, "From: Dialectical Engine <billing@dezbatere.ro>")],
    // A reply reaches the support address, named once, where the producer writes it.
    ["a Reply-To to another address", (o) => swap(reset(o), REPLY_TO, "Reply-To: x@example.com")],
    ["a Reply-To to the office address", (o) => swap(reset(o), REPLY_TO, "Reply-To: office@dezbatere.ro")],
    ["a Reply-To with a display name", (o) => swap(reset(o), REPLY_TO, "Reply-To: Support <support@dezbatere.ro>")],
    ["no Reply-To", (o) => swap(reset(o), `\r\n${REPLY_TO}\r\n`, "\r\n")],
    ["a second Reply-To", (o) => swap(reset(o), REPLY_TO, `${REPLY_TO}\r\nReply-To: x@example.com`)],
    ["a Reply-To before Subject", (o) => replyToBefore(reset(o), "Subject: ")],
    ["a Reply-To after the Message-ID", (o) => replyToBefore(reset(o), "Content-Language: ")],
    // The team-help family has five events of its own; another family's mail under its name is none of them.
    ["a team-help mail that says replacing the authenticator app started", (o) => asTeamHelp(external({ flow: "mfa_recovery", event: "STARTED", cancel: true }, o, PROOF, "en"), "mfa_recovery")],
    ["a team-help mail that says the authenticator app was replaced", (o) => asTeamHelp(completed(o), "mfa_recovery")],
    ["a team-help mail that says a recovery email is verified", (o) => asTeamHelp(external({ flow: "backup_email", event: "VERIFIED" }, o, PROOF, "en"), "backup_email")],
    ["a team-help mail with the authenticator app's proof words", (o) => asTeamHelp(external({ flow: "mfa_recovery", event: "PROOF" }, o, PROOF, "en"), "mfa_recovery")],
    ["a team-help mail with a finish link where it has a cancel link", (o) => withMailParts(permit(o), (text) => text.replaceAll("/recover/help#cancel=", "/recover/help#finish="))]
  ];
  for (const origin of ORIGINS) {
    it(`admits the untouched mails the tampered ones are made from, on ${origin}`, () => {
      for (const message of [reset(origin), waiting(origin), completed(origin), permit(origin)]) {
        expect(mail.selectSiteMail(message, siteOptions(origin, allowList)).message.equals(message)).toBe(true);
      }
    });
    it.each(TAMPERS)(`refuses %s on ${origin}, in both v2 modes`, (_name, make) => {
      const message = make(origin);
      refused(() => mail.selectSiteMail(message, siteOptions(origin, open)));
      refused(() => mail.selectSiteMail(message, siteOptions(origin, allowList)));
    });
  }
});

describe("templated mail through the API's own sender", () => {
  const PDF = (bytes: number) => Buffer.alloc(bytes, 0x25);
  const flags = Object.fromEntries(["automatedDecision", "automatedDetection", "groundNone", "groundHold", "groundUnlawful", "groundHate", "groundWeapons", "groundSuicide",
    "groundReligious", "groundPersonal", "groundIllegal", "sourceReport", "sourceEmail", "sourceAuthority", "sourceOwn", "noFacts"]
    .map((name) => [name, name === "groundHold" || name === "sourceOwn" ? "true" : "false"]));
  const MAILS = (origin: string) => ({
    "M1 with the Terms, the withdrawal form and a PDF": {
      templateId: "M1", locale: "ro",
      params: { plan: "PLUS", totalAmount: "1.00", renewDate: "2026-12-01", cancelPageUrl: `${origin}/settings`, termsUrl: `${origin}/terms`, withdrawalDays: "14" },
      attachments: [
        { filename: "terms-of-service.txt", contentType: "text/plain; charset=UTF-8", content: Buffer.from("Terms") },
        { filename: "withdrawal-form.txt", contentType: "text/plain; charset=UTF-8", content: Buffer.from("Form") },
        { filename: "terms.pdf", contentType: "application/pdf", content: PDF(600_000) }
      ]
    },
    "M2 with the invoice attached": {
      templateId: "M2_INVOICE_ATTACHED", locale: "en", params: { plan: "PLUS", totalAmount: "1.00", chargeDate: "2026-11-01T10:00:00.000Z", invoiceNumber: "DZB-1" },
      attachments: [{ filename: "invoice.pdf", contentType: "application/pdf", content: PDF(20_000) }]
    },
    "M2 with an invoice link": {
      templateId: "M2_INVOICE_LINK", locale: "en", params: { plan: "PLUS", totalAmount: "1.00", chargeDate: "2026-11-01T10:00:00.000Z", invoiceUrl: "https://quadernoapp.com/i/abc" }
    },
    "a moderation statement with its Reply-To": {
      templateId: "MODERATION_STATEMENT_DEBATE_HIDDEN", locale: "en",
      params: { happened: "2026-11-05T09:30:00.000Z", itemUrl: `${origin}/public/debate/x`, statementUrl: `${origin}/settings/notices#x`, ...flags }
    },
    "an owner notice": {
      templateId: "O3", locale: "en", params: { jobKind: "SMARTBILL_INVOICE", reference: "charge 1", reasonCode: "OUTBOX_HANDLER_FAILED", nextSteps: "Run the listed step." }
    },
    "a data export": {
      templateId: "DATA_EXPORT", locale: "ro", params: { requested: "2026-11-05", expires: "2026-11-12T10:00:00.000Z", downloadUrl: `${origin}/settings/export#x` }
    }
  });
  async function apiMail(origin: string, name: string, to: string, messageId: string | undefined = "22222222-2222-4222-8222-222222222222") {
    const sender = new MemoryTemplatedMailSender(FROM);
    const spec = (MAILS(origin) as Record<string, Record<string, unknown>>)[name]!;
    await sender.sendTemplated({ to, ...spec, ...(messageId === undefined ? {} : { messageId }) } as never);
    return Buffer.from(sender.messages[0]!.raw, "utf8");
  }
  const names = Object.keys(MAILS(PREVIEW));

  for (const origin of ORIGINS) {
    it.each(names)(`on ${origin}: %s goes to a stranger in open mode and is refused in allow-list mode`, async (name) => {
      const message = await apiMail(origin, name, STRANGER);
      const selected = mail.selectSiteMail(message, siteOptions(origin, open));
      expect(selected).toMatchObject({ family: "templated", recipient: STRANGER });
      expect(selected.message.equals(message)).toBe(true);
      refused(() => mail.selectSiteMail(message, siteOptions(origin, allowList)));
    });
  }

  it("keeps the moderation statement's one Reply-To, office@, a user mail's support@, and none on an owner notice", async () => {
    const statement = (await apiMail(MAIN, "a moderation statement with its Reply-To", STRANGER)).toString("utf8");
    expect(statement).toMatch(/\r\nSubject: [^\r]+\r\nReply-To: office@dezbatere\.ro\r\n/u);
    const user = (await apiMail(MAIN, "a data export", STRANGER)).toString("utf8");
    expect(user).toMatch(/\r\nSubject: [^\r]+\r\nReply-To: support@dezbatere\.ro\r\n/u);
    expect((await apiMail(MAIN, "an owner notice", STRANGER)).toString("utf8")).not.toContain("Reply-To");
    for (const message of [statement, user]) expect(message.startsWith(`From: Dialectical Engine <${FROM}>\r\n`)).toBe(true);
  });

  const swap = (message: Buffer, from: string, to: string) => { const text = message.toString("utf8"); expect(text).toContain(from); return Buffer.from(text.replace(from, to), "utf8"); };
  const SENDER = `From: Dialectical Engine <${FROM}>`;
  /** The message with its Reply-To line taken out and written again just before `before`. */
  const moveReplyTo = (message: Buffer, before: string) => {
    const text = message.toString("utf8"); const line = /\r\n(Reply-To: [^\r]+)\r\n/u.exec(text)![1]!;
    return swap(Buffer.from(text.replace(`\r\n${line}\r\n`, "\r\n"), "utf8"), `\r\n${before}`, `\r\n${line}\r\n${before}`);
  };
  it.each([
    ["a second recipient", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), `To: ${STRANGER}`, `To: ${STRANGER}, other@example.com`)],
    ["a Bcc", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), "MIME-Version: 1.0", "Bcc: other@example.com\r\nMIME-Version: 1.0")],
    ["an extra header", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), "MIME-Version: 1.0", "X-Priority: 1\r\nMIME-Version: 1.0")],
    // The one sender admitted is exactly the product's name before the fixed no-reply address.
    ["a bare sender address", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), SENDER, `From: ${FROM}`)],
    ["another display name", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), SENDER, `From: dezbatere.ro <${FROM}>`)],
    ["a quoted display name", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), SENDER, `From: "Dialectical Engine" <${FROM}>`)],
    ["another address under the name", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), SENDER, "From: Dialectical Engine <billing@dezbatere.ro>")],
    // A Reply-To only as office@ or support@, once, right after Subject.
    ["another Reply-To", async () => swap(await apiMail(PREVIEW, "a moderation statement with its Reply-To", STRANGER), "Reply-To: office@dezbatere.ro", "Reply-To: x@example.com")],
    ["a user mail's Reply-To to another address", async () => swap(await apiMail(PREVIEW, "a data export", STRANGER), "Reply-To: support@dezbatere.ro", "Reply-To: x@example.com")],
    ["a Reply-To with a second address", async () => swap(await apiMail(PREVIEW, "a data export", STRANGER), "Reply-To: support@dezbatere.ro", "Reply-To: support@dezbatere.ro, x@example.com")],
    ["a Reply-To added to an owner notice away from Subject", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), "MIME-Version: 1.0", "Reply-To: support@dezbatere.ro\r\nMIME-Version: 1.0")],
    ["a Reply-To before Subject", async () => moveReplyTo(await apiMail(PREVIEW, "a data export", STRANGER), "Subject: ")],
    ["a Reply-To after the language line", async () => moveReplyTo(await apiMail(PREVIEW, "a data export", STRANGER), "MIME-Version: 1.0")],
    ["a second Reply-To", async () => swap(await apiMail(PREVIEW, "a data export", STRANGER), "Reply-To: support@dezbatere.ro", "Reply-To: support@dezbatere.ro\r\nReply-To: office@dezbatere.ro")],
    ["a folded line", async () => swap(await apiMail(PREVIEW, "an owner notice", STRANGER), "\r\nMIME-Version: 1.0", "\r\n MIME-Version: 1.0")],
    ["a trailer", async () => Buffer.concat([await apiMail(PREVIEW, "an owner notice", STRANGER), Buffer.from("trailer\r\n")])]
  ])("refuses templated mail with %s, in both v2 modes", async (_name, make) => {
    const message = await make();
    refused(() => mail.selectSiteMail(message, siteOptions(PREVIEW, open)));
    refused(() => mail.selectSiteMail(message, siteOptions(PREVIEW, allowList)));
  });
});
