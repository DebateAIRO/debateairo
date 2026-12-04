import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { cells, legalLines, sectionLine } from "../support/legalText.js";

/**
 * What the Privacy Policy says the keyed hash of the browser's user-agent string is for. A session no longer ends when
 * that string changes (migrations/0203_session_survives_browser_line_change.sql): the hash is still kept with the
 * session, and the two steps of a sign-in or of a confirmation must come from the same browser. Section 2's row
 * "Sessions and security" says so, and no longer says that a session is noticed moving to a different browser. English
 * is pinned word for word; each translation's row stays at the same place.
 */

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

describe("the Privacy Policy says what the browser line's hash is for now", () => {
  it("English: section 2's row names the check of one sign-in's or one confirmation's steps, and no longer a session moving browser", () => {
    const row = sectionLine(legalLines("PRIVACY", "en"), 2, rowAt());
    expect(cells(row)[0]).toBe("**Sessions and security**");
    expect(row).toContain(HASH_NOW);
    expect(row).not.toMatch(/moves? to a different browser|notice when a session/u);
    // Nothing else in the text says a session is noticed moving to another browser.
    expect(legalLines("PRIVACY", "en").join("\n")).not.toMatch(/session moves to a different browser/u);
  });

  // Each translation's row was checked against its own archived 1.6 text until both texts started again at 1.0 (owner's
  // decision of 4 December 2026), when the archive dropped every earlier copy; the row stays at the same place.
  it.each(LOCALES.map(({ code }) => [code]))("%s: the row at the same place is still a row of three cells under a bold label", (code) => {
    const now = cells(sectionLine(legalLines("PRIVACY", code), 2, rowAt()));
    expect(now, `${code}: a row of three cells`).toHaveLength(3);
    expect(now[0], `${code}: a bold label`).toMatch(/^\*\*[^*]+\*\*$/u);
  });
});
