import { describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { MailTemplateError, renderMail } from "../../packages/mail-templates/src/render.js";
import { TemplatedDataExportMail } from "../../apps/api/src/data-export/mail.js";

const downloadUrl = `https://app.test/export#${"A".repeat(43)}`;
const params = {
  requested: "2026-10-08T10:00:00.000Z",
  expires: "2026-10-09T10:02:00.000Z",
  downloadUrl
};
const locales = readdirSync(join(process.cwd(), "packages/mail-templates/messages"), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();

describe("DATA_EXPORT mail", () => {
  it("R29 adapter renders the actual expiry UTC time", async () => {
    let body = "";
    const adapter = new TemplatedDataExportMail({ sendTemplated: async (input) => {
      body = renderMail(input.templateId, input.locale, input.params).text;
    } });
    await adapter.sendExportReady({ exportId: "10000000-0000-4000-8000-000000000001", to: "a@example.test", locale: "en",
      requestedAt: new Date("2026-10-08T10:00:00Z"), expiresAt: new Date("2026-10-09T15:43:00Z"), downloadUrl });
    expect(body).toContain("9 October 2026, 15:43 UTC");
  });
  it("M-1 names the export and keeps the request, link, expiry and safety paragraphs in order", () => {
    const mail = renderMail("DATA_EXPORT", "en", params);
    expect(mail.subject).toBe("Your data export is ready");
    expect(mail.text.startsWith("Your data is ready to download\n\n")).toBe(true);
    const positions = [
      "Here is the copy of your data you asked for on 8 October 2026.",
      `Download my data:\n${downloadUrl}`,
      "The link works until 9 October 2026, 10:02 UTC",
      "Didn't ask for this?\nChange your password and check your active sessions in Settings."
    ].map((sentence) => mail.text.indexOf(sentence));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("M-2 prints the UTC expiry date and 24-hour time while the request stays date-only", () => {
    const en = renderMail("DATA_EXPORT", "en", params).text;
    const ro = renderMail("DATA_EXPORT", "ro", params).text;
    expect(en).toContain("The link works until 9 October 2026, 10:02 UTC");
    expect(ro).toContain("9 octombrie 2026, 10:02 UTC");
    expect(en).toContain("Here is the copy of your data you asked for on 8 October 2026.");
    expect(en).not.toContain("8 October 2026, 10:00");
    // The line an inbox shows beside the subject names the same expiry.
    expect(renderMail("DATA_EXPORT", "en", params).html).toContain(">The download link works until 9 October 2026, 10:02 UTC.</div>");
  });

  it("M-3 renders one download link in text and HTML in every mail locale", () => {
    expect(locales).toHaveLength(35);
    for (const locale of locales) {
      const mail = renderMail("DATA_EXPORT", locale, params);
      expect(mail.text.split(downloadUrl)).toHaveLength(2);
      // The HTML holds the one address twice, and nothing else: the button, and the plain link under it for a mail
      // program that draws no button.
      expect(mail.html.match(/href=/g), locale).toHaveLength(2);
      expect(mail.html.split(`href="${downloadUrl}"`), locale).toHaveLength(3);
      expect(mail.html).toContain(`<a href="${downloadUrl}">${downloadUrl}</a>`);
    }
  });

  it("M-4 rejects a missing download URL with the template error", () => {
    expect(() => renderMail("DATA_EXPORT", "en", {
      requested: params.requested, expires: params.expires
    })).toThrowError(MailTemplateError);
    expect(() => renderMail("DATA_EXPORT", "en", {
      requested: params.requested, expires: params.expires
    })).toThrowError("MAIL_TEMPLATE_PARAM_MISSING:downloadUrl");
  });
});
