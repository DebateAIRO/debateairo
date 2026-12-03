import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { cells, legalLines, sectionLine } from "../support/legalText.js";

/**
 * What the Privacy Policy says the keyed hash of the browser's user-agent string is for. A session no longer ends when
 * that string changes (migrations/0203_session_survives_browser_line_change.sql): the hash is still kept with the
 * session, and the two steps of a sign-in or of a confirmation must come from the same browser. Section 2's row
 * "Sessions and security" says so, and no longer says that a session is noticed moving to a different browser. English
 * is pinned word for word; each translation's row, at the same place, is checked against its own 1.6 text.
 */

const root = process.cwd();

const HASH_NOW =
  "a keyed hash of your browser's user-agent string, used to check that the steps of one sign-in or one confirmation come from the same browser (a later change of that string, such as a browser update, does not sign you out);";

/** How many lines below section 2's heading the row sits, the same in every language. */
const rowAt = (): number => {
  const lines = legalLines("PRIVACY", "en");
  const heading = lines.findIndex((line) => line.startsWith("## 2. "));
  const at = lines.findIndex((line) => line.startsWith("| **Sessions and security** |"));
  expect(at, "the row is in section 2").toBeGreaterThan(heading);
  return at - heading;
};

/** A language's Privacy Policy 1.6 as the archive keeps it, read through the manifest. */
const archived16 = (code: string): string[] => {
  const manifest = JSON.parse(readFileSync(resolve(root, "packages/legal-manifest/src/manifest.json"), "utf8")) as {
    archive: Record<string, Record<string, Record<string, { version: string; path: string }>>>;
  };
  const copies = Object.values(manifest.archive.PRIVACY![code]!).filter((entry) => entry.version === "1.6");
  expect(copies, `${code}: one archived 1.6`).toHaveLength(1);
  return readFileSync(resolve(root, copies[0]!.path), "utf8").split("\n");
};

describe("the Privacy Policy says what the browser line's hash is for now", () => {
  it("English: section 2's row names the check of one sign-in's or one confirmation's steps, and no longer a session moving browser", () => {
    const row = sectionLine(legalLines("PRIVACY", "en"), 2, rowAt());
    expect(cells(row)[0]).toBe("**Sessions and security**");
    expect(row).toContain(HASH_NOW);
    expect(row).not.toMatch(/moves? to a different browser|notice when a session/u);
    // Nothing else in the text says a session is noticed moving to another browser.
    expect(legalLines("PRIVACY", "en").join("\n")).not.toMatch(/session moves to a different browser/u);
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: the row at the same place no longer has its 1.6 wording, under the same label", (code) => {
    const now = cells(sectionLine(legalLines("PRIVACY", code), 2, rowAt()));
    const before = cells(sectionLine(archived16(code), 2, rowAt()));
    expect(now, `${code}: a row of three cells`).toHaveLength(3);
    expect(now[0], `${code}: the same row`).toBe(before[0]);
    expect(now[2], `${code}: the same source`).toBe(before[2]);
    expect(now[1], `${code}: what it holds says what the hash is for now`).not.toBe(before[1]);
  });
});
