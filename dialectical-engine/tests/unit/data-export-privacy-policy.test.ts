import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PRIVACY_POLICY } from "../../apps/ui/lib/privacyPolicy.js";

const root = process.cwd();
const suffixes = JSON.parse(
  readFileSync(join(root, "tests/fixtures/data-export/portability-suffix.json"), "utf8"),
) as Record<string, string>;
const locales = Object.keys(suffixes).sort();

function policy(locale: string): string {
  return readFileSync(join(root, "apps/ui/legal", locale, "privacy-policy.md"), "utf8");
}

function message(locale: string, catalog: string, key: string): string {
  const entries = JSON.parse(
    readFileSync(join(root, "apps/ui/messages", locale, `${catalog}.json`), "utf8"),
  ) as Record<string, string>;
  const value = entries[key];
  if (!value) throw new Error(`Missing ${catalog}.${key} in ${locale}`);
  return value;
}

function rightsRows(markdown: string): { access: string; portability: string } {
  const rows = markdown.split("\n").filter((line) => line.startsWith("| **"));
  const access = rows.find((line) => /Art\. 15\b/.test(line));
  const portability = rows.find((line) => /Art\. 20\b/.test(line));
  if (!access || !portability) throw new Error("Access or Portability row missing");
  return { access, portability };
}

function baseRows(locale: string): { access: string; portability: string } {
  const markdown = execFileSync(
    "git",
    ["show", `dedbb2d50:dialectical-engine/apps/ui/legal/${locale}/privacy-policy.md`],
    { encoding: "utf8", cwd: root },
  );
  return rightsRows(markdown);
}

describe("data export privacy policy", () => {
  it("names the displayed export button in both rights rows in every locale", () => {
    const mismatches: string[] = [];
    for (const locale of locales) {
      const label = message(locale, "settings", "settings.export.request");
      const { access, portability } = rightsRows(policy(locale));
      if (!access.includes(label)) mismatches.push(`${locale}:Access`);
      if (!portability.includes(label)) mismatches.push(`${locale}:Portability`);
    }
    expect(mismatches).toEqual([]);
  });

  it("quotes the displayed Settings to Privacy route in every locale", () => {
    const mismatches: string[] = [];
    for (const locale of locales) {
      const expected = [
        message(locale, "chrome", "chrome.settings"),
        message(locale, "consent", "consent.settings.title"),
      ];
      const routes = [...policy(locale).matchAll(/\*\*([^*\n]*[→←][^*\n]*)\*\*/g)];
      const labels = routes[0]?.[1]?.split(/[→←]/).map((part) => part.trim());
      if (routes.length !== 1 || labels?.length !== 2 || labels.some((part, i) => part !== expected[i])) {
        mismatches.push(locale);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("removes both Pending export promises in all 35 locales", () => {
    expect(locales).toHaveLength(35);
    for (const locale of locales) {
      const markdown = policy(locale);
      expect(markdown, locale).not.toContain("Pending: a JSON export");
      expect(markdown, locale).not.toContain("Pending: same export as Access");
    }
  });

  it("states the exact Access and Portability promises in English", () => {
    const { access, portability } = rightsRows(policy("en"));
    expect(access).toContain(
      "In Settings, choose Export data: we prepare a ZIP file of JSON files plus one page you can open in any browser, and email you a download link that works for 24 hours and only while you are signed in to your account.",
    );
    // Privacy 3.12 (plan Task 83c, saved-questions spec §4): the export also holds the questions not started yet, after what V4's
    // 0157 (Privacy 3.11 amended in place) says of the moderation notices and the answers to reports.
    expect(access).toContain(
      "It also holds each question you have not started yet, with your answers and paths. It also holds your requests to make a debate public, with when you asked and how each ended. It also holds the public debates you upvoted, and when.",
    );
    // Privacy 1.5: the export also lists the reports asked for by email and the later tries of a dig's last step.
    expect(access).toContain(
      "The export also lists each report you asked to get by email, with how that ended, and, for a dig whose last step had to be tried again, each try and how it ended.",
    );
    // Privacy 1.6: the export also holds the emailed sign-in codes' switch, each session's sign-in steps and each passkey
    // that waited (apps/api/src/data-export/snapshot.ts: email_codes, sign_in_steps, new_passkeys).
    expect(access).toContain(
      "It also holds whether sign-in codes by email are switched on, which steps signed each of your sessions in, and each passkey that had to wait before it could confirm account changes.",
    );
    // Privacy 1.8: the export also holds each remembered browser (0208; snapshot.ts: security.remembered_devices).
    expect(access).toContain(
      "It also holds each browser you asked us to remember, with when it ends, when it was last used and the sessions it signed in.",
    );
    // The export also holds the saved help-chat conversations tied to the account (snapshot.ts: help_chats).
    expect(access).toContain(
      "It also holds the saved help-chat conversations tied to your account, with your messages and the replies. |",
    );
    expect(portability).toContain(
      "Use Export data in Settings: the ZIP holds your data as machine-readable JSON files plus one readable page, sent as an emailed link that works for 24 hours and only while you are signed in.",
    );
  });

  it("replaces both rows with localized text in every non-English policy", () => {
    const englishAccess =
      "In Settings, choose Export data: we prepare a ZIP file of JSON files plus one page you can open in any browser, and email you a download link that works for 24 hours and only while you are signed in to your account.";
    const englishPortability =
      "Use Export data in Settings: the ZIP holds your data as machine-readable JSON files plus one readable page, sent as an emailed link that works for 24 hours and only while you are signed in.";
    for (const locale of locales.filter((value) => value !== "en")) {
      const markdown = policy(locale);
      const current = rightsRows(markdown);
      const original = baseRows(locale);
      expect(markdown, locale).not.toContain(englishAccess);
      expect(markdown, locale).not.toContain(englishPortability);
      expect(current.access, locale).not.toContain("[Pending");
      expect(current.portability, locale).not.toContain("[Pending");
      expect(current.access, locale).not.toBe(original.access);
      expect(current.portability, locale).not.toBe(original.portability);
    }
  });

  it("preserves each locale's original Portability tail", () => {
    for (const locale of locales) {
      expect(rightsRows(policy(locale)).portability.endsWith(suffixes[locale]!), locale).toBe(true);
    }
  });

  // SPEC-v6 R40 (V-6, no bump) kept the base's version. origin/dev raised it to 3.5 (card payments), 3.6 (the Italy
  // approval) and 3.7 (Perplexity), and synthesis-flag to 3.8 on top. No one re-accepts it (synthesis-flag S03-R5,
  // V-24/V-70), so the reacceptance floor stays "3.2".
  // Privacy 3.13 and 3.14 (both effective 19 November 2026) 3.15 and 3.16 kept the floor too. Launch renumbered the
  // text 1.0 and set the floor at 1.0, which every pre-launch acceptance clears (owner's decision of 20 November 2026).
  // Privacy 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7 and 1.8 kept the floor at 1.0.
  it("pins the current Privacy version (1.0) and the reacceptance floor (1.0)", () => {
    const manifest = JSON.parse(
      readFileSync(join(root, "packages/legal-manifest/src/manifest.json"), "utf8"),
    ) as { reacceptance: { PRIVACY: string } };
    expect(PRIVACY_POLICY.version).toBe("1.0");
    expect(manifest.reacceptance.PRIVACY).toBe("1.0");
  });
});
