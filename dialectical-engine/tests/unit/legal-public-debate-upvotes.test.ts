import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { cells, legalEnglishTranslatedFrom, legalText, sectionBody, type LegalKind } from "../support/legalText.js";

/**
 * Upvotes on public debates, in the Privacy Policy (sections 2, 4, 7 and 10) and the Terms of Service (section 9; the
 * change summaries of section 14 left at 1.0). English is pinned word for word, as the owner approved it. Every language has the same rows and the same
 * paragraph at the same places, names the data the same way in sections 2, 4 and 7, and says it in its own words:
 * recording a translation (generate-legal-data.mjs --translated) compares structure only, so a pasted English row
 * would pass it.
 */
const ENGLISH = {
  collect: "| **Upvotes on public debates** | When you upvote a public debate: which debate, and when. Your upvote is tied to your account, so that it counts once and so that pressing the button again takes it back while the debate is on the list of public debates. The list of public debates shows only how many upvotes each debate has. No page shows who gave them, to other people or to our team | You, when you press the upvote button on the list of public debates |",
  purpose: "| Recording your upvotes on public debates, so that each account counts once for a debate and can take its upvote back, and showing how many upvotes each public debate has | Upvotes on public debates | **Contract** — Art. 6(1)(b) |",
  retain: "| Upvotes on public debates | Until you take the upvote back, which the button does while the debate is on the list of public debates, or until the account is deleted after the closure grace period. A debate we hide while we review it keeps its upvotes, and they count again if it comes back | Deleted at once when you take it back, and the debate's count goes down by one. Deleted with the account. Also deleted, by an automatic clean-up that runs every hour, when the debate's public page is gone for good, as when our check deletes the debate (section 6) |",
  access: "It also holds each question you have not started yet, with your answers and paths. It also holds your requests to make a debate public, with when you asked and how each ended. It also holds the public debates you upvoted, and when. |",
  terms: "**Upvotes.** When you are signed in, you can upvote a debate on the list of public debates, your own included, to show other readers that you found it worth reading. Each account has one upvote for each debate, and pressing the button again takes yours back while the debate is on the list. The list shows how many upvotes each debate has and never who gave them. Your upvotes are deleted when the closure of your account takes effect (section 6), and a debate's upvotes are deleted when its public page is gone for good (Privacy Policy, section 7). Do not use more than one account, or any automated means, to change a count: section 6 allows you one account, and section 7 does not allow automated access.",
} as const;

const CODES = LOCALES.map(({ code }) => code);
/** The body rows of a section's one table, without the header and the separator. */
const rowsOf = (text: string, section: number): string[] =>
  sectionBody(text, section).split("\n").filter((line) => line.startsWith("| ")).slice(1)
    .filter((line) => !/^\|\s*-{3}/u.test(line));
const paragraphsOf = (text: string, section: number): string[] =>
  sectionBody(text, section).split("\n").filter((line) => line.trim() !== "");
const rows = (kind: LegalKind, code: string, section: number): string[] => rowsOf(legalText(kind, code), section);
const paragraphs = (kind: LegalKind, code: string, section: number): string[] => paragraphsOf(legalText(kind, code), section);
/** Where each English passage stands in its section; a language has the same lines in the same order as the English text it follows. */
const placesIn = (privacy: string, terms: string) => ({
  collect: rowsOf(privacy, 2).indexOf(ENGLISH.collect),
  purpose: rowsOf(privacy, 4).indexOf(ENGLISH.purpose),
  support: rowsOf(privacy, 4).findIndex((row) => row.startsWith("| Answering support requests |")),
  retain: rowsOf(privacy, 7).indexOf(ENGLISH.retain),
  terms: paragraphsOf(terms, 9).indexOf(ENGLISH.terms)
});
/** The English text a language is held to: the current one for English, for a translation the one it was made from. */
const englishFor = (kind: LegalKind, code: string): string => code === "en" ? legalText(kind, "en") : legalEnglishTranslatedFrom(kind);
const placesFor = (code: string) => placesIn(englishFor("PRIVACY", code), englishFor("TERMS", code));

describe("upvotes on public debates, in the Privacy Policy and the Terms of Service", () => {
  it("English says it in the approved words, at the approved places", () => {
    const AT = placesFor("en");
    const collect = rows("PRIVACY", "en", 2);
    // Privacy 1.5: the reports by email row follows the upvotes row, in section 2 and in section 7.
    // Section 2 gains the row on emails when a debate finishes, after the reports by email row, and the row on debates
    // we could not continue, after that one, then the row on AI calls and the allowance, and the row on emails about a
    // private copy. The row on requests to make a debate public stands above them all.
    expect(collect).toHaveLength(25);
    expect([AT.collect - 1, AT.collect + 1].map((index) => cells(collect[index]!)[0])).toEqual(["**Support**", "**Reports by email**"]);
    // Privacy 1.6: the row on emailing the report follows the upvotes row in section 4; section 7 gains two rows on
    // signing in, after "Session records".
    // Section 4 gains the row on saving help-chat conversations, after "Answering support requests", and the row on
    // our team's reading of the AIs' work and of a debate that stopped, after that one, then the row on giving back the
    // calls of a debate we could not continue, then the two rows on AI calls and the allowance, and the row on emailing
    // what happened to a private copy.
    const purpose = rows("PRIVACY", "en", 4);
    expect(purpose).toHaveLength(25);
    expect(purpose[AT.purpose - 1]!.startsWith("| Making a debate public")).toBe(true);
    expect(purpose[AT.purpose + 1]!.startsWith("| Emailing you your report as a PDF when you ask for it |")).toBe(true);
    expect(purpose[AT.purpose + 2]!.startsWith("| Checking the synthesis of each finished debate")).toBe(true);
    const retain = rows("PRIVACY", "en", 7);
    // Privacy 1.8 (folded into 1.0 on 4 December 2026): section 7 gains the row on remembered browsers.
    // Section 7 gains five rows: an AI's answer kept for an hour, a message our checks stopped, the records of failures,
    // the team alarms, and the emails when a debate finishes (after the reports by email row); then the row on debates
    // we could not continue, after the emails row, and the four rows on AI calls and the allowance, after that one;
    // then the row on private copies of public debates and the row on the emails about them;
    // then the requests to make a debate public, the refused ones, and two rows on requests to delete a debate.
    expect(retain).toHaveLength(54);
    expect([AT.retain - 1, AT.retain + 1].map((index) => cells(retain[index]!)[0]))
      .toEqual(["A debate our check deletes (section 6)", "Reports by email"]);
    // A newer sentence may follow it in the Access row; the upvotes sentence stays, once.
    expect(rows("PRIVACY", "en", 10)[0]!.split(ENGLISH.access.replace(/ \|$/u, ""))).toHaveLength(2);
    const publishing = paragraphs("TERMS", "en", 9);
    expect(publishing[AT.terms - 1]!.startsWith("**Reports by anyone.**")).toBe(true);
    expect(publishing[AT.terms + 1]!.startsWith("**After the author leaves.**")).toBe(true);
  });

  it.each(CODES.map((code) => [code]))("%s: the same rows and the same paragraph at the same places, named the same way", (code) => {
    const AT = placesFor(code);
    for (const section of [2, 4, 7]) expect(rows("PRIVACY", code, section), `${code}: section ${section} rows`).toHaveLength(rowsOf(englishFor("PRIVACY", code), section).length);
    const collect = cells(rows("PRIVACY", code, 2)[AT.collect]!);
    expect(collect, `${code}: section 2 row shape`).toHaveLength(3);
    expect(collect[0], `${code}: a bold category`).toMatch(/^\*\*[^*]+\*\*$/u);
    const label = collect[0]!.slice(2, -2);
    const purpose = cells(rows("PRIVACY", code, 4)[AT.purpose]!);
    expect(purpose, `${code}: section 4 row shape`).toHaveLength(3);
    expect(purpose[1], `${code}: section 4 names the section 2 row`).toBe(label);
    expect(purpose[2], `${code}: the basis reads as in the support row`).toBe(cells(rows("PRIVACY", code, 4)[AT.support]!)[2]);
    expect(purpose[2], `${code}: the basis`).toContain("Art. 6(1)(b)");
    const retain = cells(rows("PRIVACY", code, 7)[AT.retain]!);
    expect(retain, `${code}: section 7 row shape`).toHaveLength(3);
    expect(retain[0], `${code}: section 7 names the section 2 row`).toBe(label);
    expect(retain[2], `${code}: a deleted debate points at section 6`).toMatch(/(?<![\d.])6(?!\d)/u);
    const publishing = paragraphs("TERMS", code, 9);
    expect(publishing, `${code}: section 9 paragraphs`).toHaveLength(paragraphsOf(englishFor("TERMS", code), 9).length);
    expect(publishing[AT.terms], `${code}: a paragraph with a bold lead`).toMatch(/^\*\*[^*]+\*\* \S/u);
    expect(publishing[AT.terms], `${code}: it points at sections 6 and 7`).toMatch(/(?<![\d.])6(?!\d)[\s\S]*(?<![\d.])7(?!\d)/u);
  });

  it.each(CODES.filter((code) => code !== "en").map((code) => [code]))("%s: in its own words, never the English ones", (code) => {
    const AT = placesFor(code);
    expect(rows("PRIVACY", code, 2)[AT.collect], `${code}: section 2`).not.toBe(ENGLISH.collect);
    expect(cells(rows("PRIVACY", code, 2)[AT.collect]!)[1], `${code}: section 2, what is kept`).not.toBe(cells(ENGLISH.collect)[1]);
    expect(cells(rows("PRIVACY", code, 4)[AT.purpose]!)[0], `${code}: section 4, the purpose`).not.toBe(cells(ENGLISH.purpose)[0]);
    expect(cells(rows("PRIVACY", code, 7)[AT.retain]!).slice(1), `${code}: section 7`).not.toEqual(cells(ENGLISH.retain).slice(1));
    const policy = legalText("PRIVACY", code);
    expect(policy, `${code}: the export sentence`).not.toContain("It also holds the public debates you upvoted, and when.");
    expect(policy, `${code}: the Privacy Policy's summary`).not.toContain("sections 2, 4 and 7 now say that we keep which public debates you upvote");
    const terms = legalText("TERMS", code);
    expect(paragraphs("TERMS", code, 9)[AT.terms], `${code}: the Terms' paragraph`).not.toBe(ENGLISH.terms);
    expect(terms, `${code}: the Terms' paragraph`).not.toContain("When you are signed in, you can upvote a debate");
    expect(terms, `${code}: the Terms' summary`).not.toContain("section 9 now says what an upvote on a public debate is");
  });
});
