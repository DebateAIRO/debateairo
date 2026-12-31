import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { testOutboundMailGate } from "../support/outboundMailGate.js";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAIL_TEMPLATE_IDS, type MailTemplateId } from "@debateai/mail-templates";
import type { BillingMail, BillingMailPort, BillingMailTemplateId } from "../../apps/api/src/billing/email-job.js";
import {
  MailDeliveryError,
  MemoryTemplatedMailSender,
  TemplatedMailSender,
  type TemplatedMail
} from "../../apps/api/src/mail-channel.js";

// Every billing id is a package id; DATA_EXPORT, THREAT_REPORT_WAITING, R22's staff notices (0172's MODERATION_MAIL_FAILED among them), 0156's moderation
// notices, 0157's statements of reasons, the daily mail limit's three alerts, 0198's report by email, 0200's emailed sign-in code, 0242's late-work notice, 0201's
// emailed confirmation code and the team invitation are the package ids outside billing.
type StatementIds = "MODERATION_STATEMENT_DEBATE_HIDDEN" | "MODERATION_STATEMENT_DEBATE_DECIDED" | "MODERATION_STATEMENT_CONTRIBUTION_REMOVED" | "MODERATION_STATEMENT_REPORT_REMOVED"
  | "MODERATION_STATEMENT_CORRECTED" | "MODERATION_STATEMENT_CONTRIBUTION_AFFECTED" | "MODERATION_STATEMENT_REPORT_AFFECTED" | "MODERATION_STATEMENT_CONTRIBUTION_DECIDED" | "MODERATION_STATEMENT_REPORT_DECIDED"
  | "MODERATION_STATEMENT_CONTRIBUTION_KEPT_OFF" | "MODERATION_STATEMENT_REPORT_KEPT_OFF" | "MODERATION_STATEMENT_CONTRIBUTION_BACK" | "MODERATION_STATEMENT_REPORT_BACK"
  | "PUBLIC_FLAG_ANSWER_RECEIPT" | "PUBLIC_FLAG_ANSWER_AUTO_HIDDEN" | "PUBLIC_FLAG_ANSWER_AUTO_NOT_FOUND" | "PUBLIC_FLAG_ANSWER_NO_BREACH" | "PUBLIC_FLAG_ANSWER_ACTED";
type BillingInMail = [BillingMailTemplateId] extends [MailTemplateId] ? true : false;
type OutsideBilling = Exclude<MailTemplateId, BillingMailTemplateId>;
type OnlyExport = [OutsideBilling] extends ["DATA_EXPORT" | "TEAM_LIMIT_CHANGED" | "TEAM_LIMIT_PARTNER_CHANGED" | "TEAM_ALLOWANCE_CHANGED" | "TEAM_ALLOWANCE_YOURS" | "TEAM_INVITATION" | "PUBLIC_REVIEW_CHANGED" | "PUBLIC_FLAG_HIDDEN" | "PUBLIC_FLAG_WAITING" | "MODERATION_MAIL_FAILED" | "LATE_WORK_STUCK" | "AI_LINE_NOTICE"
  | "MODERATION_DEBATE_HIDDEN" | "MODERATION_CONTRIBUTION_REMOVED" | "MODERATION_REPORT_REMOVED" | StatementIds
  | "OUTBOUND_MAIL_SHARE" | "OUTBOUND_MAIL_SIGN_UP_STOPPED" | "OUTBOUND_MAIL_ALL_STOPPED" | "REPORT_READY" | "RUN_FAILURE_NOTICE" | "RUN_FINISHED" | "RUN_ENDED" | "RUN_NOT_STARTED" | "COPY_CLOSED" | "COPY_PART_CHANGED" | "COPY_OPEN_AGAIN" | "SIGN_IN_CODE" | "CONFIRM_CODE"]
  ? (["DATA_EXPORT" | "TEAM_LIMIT_CHANGED" | "TEAM_LIMIT_PARTNER_CHANGED" | "TEAM_ALLOWANCE_CHANGED" | "TEAM_ALLOWANCE_YOURS" | "TEAM_INVITATION" | "PUBLIC_REVIEW_CHANGED" | "PUBLIC_FLAG_HIDDEN" | "PUBLIC_FLAG_WAITING" | "MODERATION_MAIL_FAILED" | "LATE_WORK_STUCK" | "AI_LINE_NOTICE"
  | "MODERATION_DEBATE_HIDDEN" | "MODERATION_CONTRIBUTION_REMOVED" | "MODERATION_REPORT_REMOVED" | StatementIds
  | "OUTBOUND_MAIL_SHARE" | "OUTBOUND_MAIL_SIGN_UP_STOPPED" | "OUTBOUND_MAIL_ALL_STOPPED" | "REPORT_READY" | "RUN_FAILURE_NOTICE" | "RUN_FINISHED" | "RUN_ENDED" | "RUN_NOT_STARTED" | "COPY_CLOSED" | "COPY_PART_CHANGED" | "COPY_OPEN_AGAIN" | "SIGN_IN_CODE" | "CONFIRM_CODE"] extends [OutsideBilling] ? true : false) : false;
const BILLING_IN_MAIL: BillingInMail = true;
const ONLY_EXPORT_OUTSIDE_BILLING: OnlyExport = true;

const CAPTURE = resolve("deploy/dev-auth/sendmail-capture.mjs");
const CAPTURE_DIR = "DEBATEAI_DEV_MAIL_CAPTURE_DIR";
const original = process.env[CAPTURE_DIR];
afterEach(() => {
  if (original === undefined) delete process.env[CAPTURE_DIR];
  else process.env[CAPTURE_DIR] = original;
});

const M1: TemplatedMail = Object.freeze({
  to: "person@example.test",
  templateId: "M1",
  locale: "en",
  params: {
    plan: "PLUS", totalAmount: "24.20", renewDate: "2026-10-29", cancelPageUrl: "https://dezbatere.ro/cancel",
    withdrawalDays: "14", termsUrl: "https://dezbatere.ro/terms"
  },
  attachments: [
    { filename: "terms-of-service.txt", contentType: "text/plain; charset=UTF-8" as const, content: Buffer.from("# Terms\n", "utf8") },
    { filename: "withdrawal-form.txt", contentType: "text/plain; charset=UTF-8" as const, content: Buffer.from("Form\n", "utf8") }
  ],
  messageId: "22222222-2222-4222-8222-222222222222"
});

function base64Parts(message: string): string[] {
  return [...message.matchAll(/Content-Transfer-Encoding: base64\r\n(?:[^\r\n]+\r\n)*\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)]
    .map((match) => Buffer.from(match[1]!.replaceAll("\r\n", ""), "base64").toString("utf8"));
}

describe("P17 TemplatedMailSender over the dev sendmail capture", { concurrent: false }, () => {
  it("delivers text, html and both attachments in one captured message", async () => {
    const root = mkdtempSync(join(tmpdir(), "debateai-templated-mail-"));
    process.env[CAPTURE_DIR] = join(root, "mail");
    try {
      await new TemplatedMailSender({ gate: testOutboundMailGate(), executable: CAPTURE, from: "noreply@localhost.test", timeoutMs: 10_000 })
        .sendTemplated(M1);
      const files = readdirSync(join(root, "mail")).filter((name) => name.endsWith(".eml"));
      expect(files).toHaveLength(1);
      const message = readFileSync(join(root, "mail", files[0]!), "utf8");
      expect(message).toContain("To: person@example.test\r\n");
      expect(message).toContain("Subject: Your Plus plan is active. Thank you\r\n");
      // The inbox shows the product as the sender; replies reach the support address, not the no-reply one.
      expect(message.startsWith("From: Dialectical Engine <noreply@localhost.test>\r\n")).toBe(true);
      expect(message).toMatch(/\r\nSubject: [^\r]*\r\nReply-To: support@dezbatere\.ro\r\n/u);
      const [text, html, terms, form] = base64Parts(message);
      expect(text).toContain("Price: $24.20 a month, tax included");
      expect(text).toContain("The Terms you accepted are attached.");
      expect(html).toContain('<a href="https://dezbatere.ro/cancel">');
      expect(terms).toBe("# Terms\n");
      expect(form).toBe("Form\n");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("words the Terms sentence from the attachments the message really carries", async () => {
    const memory = new MemoryTemplatedMailSender();
    await memory.sendTemplated({ ...M1, attachments: M1.attachments!.filter((file) => file.filename !== "terms-of-service.txt") });
    const [text] = base64Parts(memory.messages[0]!.raw);
    expect(text).toContain("Our current Terms are online at https://dezbatere.ro/terms");
    expect(text).not.toContain("The Terms you accepted are attached.");
  });

  it("encodes a non-ASCII subject so the capture's header checks still pass", async () => {
    const root = mkdtempSync(join(tmpdir(), "debateai-templated-mail-uk-"));
    process.env[CAPTURE_DIR] = join(root, "mail");
    try {
      // M10's Ukrainian subject is translated (M1's waits for its translation and is English for now).
      await new TemplatedMailSender({ gate: testOutboundMailGate(), executable: CAPTURE, from: "noreply@localhost.test", timeoutMs: 10_000 })
        .sendTemplated({ ...M1, templateId: "M10", locale: "uk", params: { plan: "PRO" }, attachments: [] });
      const [file] = readdirSync(join(root, "mail")).filter((name) => name.endsWith(".eml"));
      expect(readFileSync(join(root, "mail", file!), "utf8")).toMatch(/\r\nSubject: =\?UTF-8\?B\?/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes only -i -t -f <from> on argv, never the recipient", async () => {
    const directory = mkdtempSync(join(tmpdir(), "debateai-templated-argv-"));
    const executable = join(directory, "sendmail");
    const argumentsFile = join(directory, "argv.txt");
    writeFileSync(executable, `#!/bin/sh\nprintf '%s\\n' "$@" > '${argumentsFile}'\ncat >/dev/null\n`, { mode: 0o700 });
    chmodSync(executable, 0o700);
    try {
      await new TemplatedMailSender({ gate: testOutboundMailGate(), executable, from: "noreply@debateai.test", timeoutMs: 30_000 }).sendTemplated(M1);
      expect(readFileSync(argumentsFile, "utf8").trim().split("\n")).toEqual(["-i", "-t", "-f", "noreply@debateai.test"]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it("refuses a fan-out recipient and a bad template before any process starts", async () => {
    const sender = new TemplatedMailSender({ gate: testOutboundMailGate(),
      executable: "/definitely/not/a/sendmail-binary", from: "noreply@debateai.test", timeoutMs: 1_000
    });
    await expect(sender.sendTemplated({ ...M1, to: "person@example.test,attacker@example.test" }))
      .rejects.toEqual(expect.objectContaining<Partial<MailDeliveryError>>({ operatorCode: "MAIL_INPUT_INVALID" }));
    await expect(sender.sendTemplated({ ...M1, params: { ...M1.params, plan: "GOLD" } }))
      .rejects.toEqual(expect.objectContaining<Partial<MailDeliveryError>>({ operatorCode: "MAIL_TEMPLATE_PARAM_INVALID" }));
    await expect(sender.sendTemplated({ ...M1, messageId: "not-a-uuid" }))
      .rejects.toEqual(expect.objectContaining<Partial<MailDeliveryError>>({ operatorCode: "MAIL_INPUT_INVALID" }));
  });

  it("the memory sender renders exactly what sendmail would receive", async () => {
    const memory = new MemoryTemplatedMailSender();
    await memory.sendTemplated(M1);
    expect(memory.messages).toHaveLength(1);
    expect(memory.messages[0]!.raw).toContain("Subject: Your Plus plan is active. Thank you\r\n");
    await expect(memory.sendTemplated({ ...M1, params: {} })).rejects.toBeInstanceOf(MailDeliveryError);
  });

  it("names one sender on every mail, and a reply address only on mails to a person", async () => {
    const memory = new MemoryTemplatedMailSender();
    await memory.sendTemplated(M1);
    await memory.sendTemplated({ ...M1, templateId: "PUBLIC_FLAG_ANSWER_ACTED", params: { happened: "2026-11-05T09:30:00.000Z", itemUrl: "https://dezbatere.ro/public/debate/x" }, attachments: [] });
    await memory.sendTemplated({ ...M1, templateId: "TEAM_LIMIT_CHANGED", params: {}, attachments: [] });
    const [user, decision, team] = memory.messages.map((message) => message.raw.split("\r\n\r\n")[0]!);
    for (const head of [user, decision, team]) expect(head).toMatch(/^From: Dialectical Engine <[^<>\s]+@[^<>\s]+>\r\n/u);
    // A user mail is answered by support, a decision by the complaints address the Terms name; a team mail by nobody.
    expect(user!.match(/^Reply-To: .*$/gmu)).toEqual(["Reply-To: support@dezbatere.ro"]);
    expect(decision!.match(/^Reply-To: .*$/gmu)).toEqual(["Reply-To: office@dezbatere.ro"]);
    expect(team).not.toContain("Reply-To");
  });

  it("both senders are P7's BillingMailPort, and the EMAIL job's message goes through unchanged", async () => {
    expect([BILLING_IN_MAIL, ONLY_EXPORT_OUTSIDE_BILLING]).toEqual([true, true]);
    // R-8's sixteen, ruling Q-5's owner template O2, W9's M8_RECEIVED and O2_WITHDRAWAL (P2-I11), and W12's O3 (P2-I16), N9's O4,
    // N14's O2_REFUND_DUE and O2_REFUND_REMINDER, N17's M12 (ruling PR-17), M10_ENDED (the owner's decision of
    // 24 October 2026: a lost charge-back ended the plan) + DATA_EXPORT (S04's THREAT_REPORT_WAITING went with the threat reports, 2026-11-19), and R22's team-limit, allowance, public review and report notices, and 0156's three moderation notices, and 0157's seven statements of reasons, and the daily mail limit's three alerts.
    // 0157: seven statements of reasons and five answers to people who report. 0172 (M5): the staff alert MODERATION_MAIL_FAILED. 0176: four ends of a re-publish. 0198: the report by email.
    // 0200 adds the emailed sign-in code (SIGN_IN_CODE): 60. 0201 the emailed code that confirms an everyday action (CONFIRM_CODE): 61.
    // 0242 the team's notice of a story or a report still not written after a day of tries (LATE_WORK_STUCK): 62. 0257 the support
    // notice of one failure (RUN_FAILURE_NOTICE) and the person's "it has finished" mail (RUN_FINISHED): 64. 0261 the person's "it cannot be
    // continued" mail (RUN_ENDED): 65. 0269 the three notices of what a review did to a private copy: 68. The team's
    // emails about debates that wait for AIs and about a company's daily limit (AI_LINE_NOTICE): 69. 0300 the person's "it could not start" mail
    // (RUN_NOT_STARTED): 70. The invitation to the team (TEAM_INVITATION): 71.
    expect(MAIL_TEMPLATE_IDS).toHaveLength(71);
    expect(MAIL_TEMPLATE_IDS.filter((id) => !id.startsWith("MODERATION_STATEMENT_") && !id.startsWith("PUBLIC_FLAG_ANSWER_") && !["DATA_EXPORT", "TEAM_LIMIT_CHANGED", "TEAM_LIMIT_PARTNER_CHANGED", "TEAM_ALLOWANCE_CHANGED", "TEAM_ALLOWANCE_YOURS", "TEAM_INVITATION", "PUBLIC_REVIEW_CHANGED", "PUBLIC_FLAG_HIDDEN", "PUBLIC_FLAG_WAITING", "MODERATION_MAIL_FAILED", "LATE_WORK_STUCK", "AI_LINE_NOTICE",
      "MODERATION_DEBATE_HIDDEN", "MODERATION_CONTRIBUTION_REMOVED", "MODERATION_REPORT_REMOVED",
      "OUTBOUND_MAIL_SHARE", "OUTBOUND_MAIL_SIGN_UP_STOPPED", "OUTBOUND_MAIL_ALL_STOPPED", "REPORT_READY", "RUN_FAILURE_NOTICE", "RUN_FINISHED", "RUN_ENDED", "RUN_NOT_STARTED", "COPY_CLOSED", "COPY_PART_CHANGED", "COPY_OPEN_AGAIN", "SIGN_IN_CODE", "CONFIRM_CODE"].includes(id))).toHaveLength(25);
    const memory = new MemoryTemplatedMailSender();
    const ports: BillingMailPort[] = [
      memory,
      new TemplatedMailSender({ gate: testOutboundMailGate(), executable: CAPTURE, from: "noreply@localhost.test", timeoutMs: 10_000 })
    ];
    const job: BillingMail = Object.freeze({
      messageId: "33333333-3333-4333-8333-333333333333", to: "person@example.test", templateId: "M10",
      locale: "ro", params: Object.freeze({ plan: "PRO" }), attachments: Object.freeze([])
    });
    await ports[0]!.sendTemplated(job);
    expect(memory.messages[0]!.raw).toContain("Message-ID: <33333333-3333-4333-8333-333333333333@debateai.local>");
    expect(ports).toHaveLength(2);
  });
});
