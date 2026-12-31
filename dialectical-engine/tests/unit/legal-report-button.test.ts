import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../apps/ui/lib/i18n/locales.js";
import { approvedPlaces, cells, checkProviderWords, legalEnglishTranslatedFrom, legalLines, legalText, sectionLine, whatTheCheckReads, WORD_FOR_WORD, type WordForWord } from "../support/legalText.js";

/**
 * The Report button, a report's six months, and the sealed originals' six months, in the Terms and the Privacy Policy.
 * English is pinned word for word; every language must have the same rows at the same places, and the old "control" and
 * the old "link" are gone from the live text. Rows and paragraphs are named by their section and their place in it
 * (tests/support/legalText.ts).
 */
const read = (locale: string, name: string): string => readFileSync(resolve(process.cwd(), "apps/ui/legal", locale, name), "utf8");
const privacy = (locale: string): string[] => legalLines("PRIVACY", locale);
const terms = (locale: string): string[] => legalLines("TERMS", locale);
/**
 * How many lines below its section's heading an English line stands in the English text `locale` follows: English
 * itself, or the English text the translations were made from (legalEnglishTranslatedFrom), which can lack rows a later
 * English change added above it. A translation has the same line at the same place.
 */
const placeOf = (locale: string, section: number, start: string): number => {
  const lines = (locale === "en" ? legalText("PRIVACY", "en") : legalEnglishTranslatedFrom("PRIVACY")).split("\n");
  const heading = lines.findIndex((line) => line.startsWith(`## ${section}. `));
  const found = lines.findIndex((line, index) => index > heading && line.startsWith(start));
  if (heading === -1 || found === -1) throw new Error(`${locale}: no line starting ${start} in section ${section}`);
  return found - heading;
};

/**
 * Where section 5's paragraph says who runs a check, in the language's own words: of a question, of a public text before it
 * goes public, of what is added to a public debate, and of a report made with the Report button, in this order.
 */
const checksOf = (section5: string, code: string): number[] => [...section5.matchAll(new RegExp(checkProviderWords(code), "gu"))].map((match) => match.index);
/** The numbers in a stretch of text: the sections it points at. */
const numbersIn = (text: string): number[] => (text.match(/\d+/gu) ?? []).map(Number);
/** The approved words on what the question check reads stand once, in the question check's place: before the publication check. */
const expectApprovedWordsAtTheQuestionCheck = (section5: string, code: WordForWord): void => {
  const approved = whatTheCheckReads(code);
  expect(section5.split(approved), `${code}: what the question check reads, once`).toHaveLength(2);
  const checks = checksOf(section5, code);
  expect(section5.indexOf(approved), `${code}: what the question check reads stands after the question check's mention`).toBeGreaterThan(checks[0]!);
  expect(section5.indexOf(approved), `${code}: what the question check reads stands before the publication check's mention`).toBeLessThan(checks[1]!);
};
/**
 * The four checks in their order. The question check points at section 4 (whether a debate may start) and at section 2 (the
 * note of what the answer must contain); none of the others points at a section. The publication check, which names the parts
 * of the public text and what is added to it, is the longest stretch, and the report's sentence ends the paragraph.
 */
const expectChecksInOrder = (section5: string, code: string): void => {
  const checks = checksOf(section5, code);
  expect(checks, `${code}: section 5 says four times that one of our AI providers runs a check`).toHaveLength(4);
  const [question, publication, additions, report] = checks as [number, number, number, number];
  expect(numbersIn(section5.slice(question, publication)), `${code}: the question check points at sections 4 and 2`).toEqual([4, 2]);
  expect(numbersIn(section5.slice(publication)), `${code}: the checks after it point at no section`).toEqual([]);
  expect(report - publication, `${code}: the publication check's sentences sit before the report's`)
    .toBeGreaterThan(Math.max(publication - question, section5.length - report, report - additions));
};

describe("the Report button and the six months in the legal texts", () => {
  it("English says it in the words drafted for the owner", () => {
    const body = read("en", "terms-of-service.md");
    // 0157 (Terms 2.17, D5): when an AI reads a report and when a person does, the good-faith statement, and a refused report's true line.
    expect(body).toContain("If you are signed in, you can also use the **Report** button on any public debate; it asks you to confirm that you believe in good faith that your report is accurate and complete. An AI usually reads a report made with the button beside the public text. If it agrees, and the debate has never been hidden before, the debate is hidden at once, with no person involved, and a person then reviews it.");
    expect(body).toContain("If the AI does not agree, or the report is stopped automatically (for example because you have sent many reports within an hour, or the debate is not public), no person reads it: you can write to support@dezbatere.ro and a person will read it, or complain through the route below.");
    expect(body).not.toContain("If it does not, you can report again with more details, and a person will read it.");
    expect(read("en", "privacy-policy.md")).toContain("Write to **privacy@dezbatere.ro**, or use the **Report** button on any public debate if you have an account. A public debate stays public, but if its text contains personal details about you or breaks our Terms, write to us, or use the Report button if you have an account: we can hide it");
    const decision36 = privacy("en").find((line) => line.startsWith("| The original of a corrected or removed passage |"));
    expect(cells(decision36!).join(" ").toLowerCase()).toContain("the original of a corrected or removed passage stays sealed, readable only by admins who review, for 6 months then it is deleted. a log entry stays, with a digest and no text");
    const reportsRow = privacy("en").find((line) => line.startsWith("| **Reports you make** |"));
    expect(cells(reportsRow!)[1]).toContain("Only admins who review can see your name");
    expect(read("en", "privacy-policy.md")).not.toMatch(/two people/iu);
    expect(sectionLine(privacy("en"), 5, 2)).toContain("If you use the Report button on a public debate, we send the words of your report and the public text of the debate to an AI model run by one of our AI providers, which checks the report; we add nothing that identifies you or your account.");
  });

  it("nothing in the English live text still calls it a control or a link", () => {
    expect(read("en", "terms-of-service.md")).not.toMatch(/Report\*\* control/u);
    const policy = read("en", "privacy-policy.md");
    expect(policy).not.toMatch(/Report\*\* control/u);
    // The 3.10 history entry was the last place that said "Report link"; the 1.0 text carries no history.
    expect(policy).not.toContain("Report link");
  });

  it.each(LOCALES.map(({ code }) => [code]))("%s: the same rows at the same places, and the addresses", (code) => {
    const policy = privacy(code);
    const contract = terms(code);
    // Section 2's moderation notices row follows the reports row; section 7's two rows follow the sealed originals' row.
    // Rows are counted from the reports row in section 2, the report's row in section 7 and the legal requests' row in
    // section 4, at their places in the English text this language follows.
    const reports = placeOf(code, 2, "| **Reports you make** |");
    const report = placeOf(code, 7, "| A report you make with the Report button |");
    const collected = (below: number): string => sectionLine(policy, 2, reports + below);
    const kept = (below: number): string => sectionLine(policy, 7, report + below);
    for (const below of [0, 1]) expect(cells(collected(below)), `${code}: section 2's row ${below} below the reports row`).toHaveLength(3);
    expect(collected(1).startsWith("| **"), `${code}: the moderation notices row`).toBe(true);
    expect(collected(2).startsWith("| **"), `${code}: section 2 goes on after it`).toBe(true);
    for (const below of [0, 1, 2, 3, 4]) expect(cells(kept(below)), `${code}: section 7's row ${below} below the report's row`).toHaveLength(3);
    // The saved help chats' row: 12 months, the help numbers of section 3, what the AI provider may keep in section 5, counts for 24 hours.
    const helpChats = [12, 3, 5, 24];
    for (const below of [0, 1, 2, 3]) expect(numbersIn(kept(below))).not.toEqual(helpChats);
    expect(numbersIn(kept(4)), `${code}: the new rows sit before the support chat's`).toEqual(helpChats);
    expect(cells(kept(1)).join(" "), `${code}: decision 36's six months`).toContain("6");
    expect(cells(kept(2)).join(" "), `${code}: the notices' twelve months`).toContain("12");
    expect(sectionLine(policy, 4, placeOf(code, 4, "| Handling legal requests")), `${code}: section 4 points at section 5`).toMatch(/5/u);
    const section5 = sectionLine(policy, 5, 2);
    // The legal texts name no AI model (Terms 1.5, Privacy Policy 1.8): not in Latin letters, nor spelled in another script.
    expect(read(code, "privacy-policy.md"), `${code}: no model named`).not.toMatch(/Claude|Haiku|クロード|Клод|클로드|كلود|קלוד|क्लॉड/iu);
    expect(read(code, "terms-of-service.md"), `${code}: no model named`).not.toMatch(/Claude|Haiku|クロード|Клод|클로드|كلود|קלוד|क्लॉड/iu);
    expectChecksInOrder(section5, code);
    // Terms 1.0 is the first published text and carries no change log (owner's decision of 19 November 2026).
    expect(contract.join("\n"), `${code}: no Terms change log`).not.toMatch(/replaced (version )?2\.\d+|2\.12/u);
    expect(contract.filter((line) => line.includes("support@dezbatere.ro")).length).toBeGreaterThan(0);
    expect(read(code, "privacy-policy.md")).toContain("**privacy@dezbatere.ro**");
    expect(contract.slice(0, 25).join("\n")).not.toMatch(/2\.11/u);
    expect(policy.slice(0, 24).join("\n")).not.toMatch(/3\.10/u);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: what the question check reads stands in the approved words, at that check's place", (code) => {
    expectApprovedWordsAtTheQuestionCheck(sectionLine(privacy(code), 5, 2), code);
  });

  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: the dig that may go unchecked is named at the check of what is added to a public debate", (code) => {
    const section5 = sectionLine(privacy(code), 5, 2);
    const checks = checksOf(section5, code);
    const at = section5.indexOf(approvedPlaces(code).digMayGoUnchecked);
    expect(at).toBeGreaterThan(checks[2]!);
    expect(at).toBeLessThan(checks[3]!);
  });

  /** Section 5's paragraph with the question check and the publication check exchanged. */
  const exchangedOf = (section5: string, code: string): string => {
    const [question, publication, , report] = checksOf(section5, code) as [number, number, number, number];
    return section5.slice(0, question) + section5.slice(publication, report) + section5.slice(question, publication) + section5.slice(report);
  };

  // The controls of the two checks above: they must still tell the question check and the publication check apart.
  it.each(LOCALES.map(({ code }) => [code]))("%s: a page with the question check and the publication check exchanged is refused by the measure", (code) => {
    const section5 = sectionLine(privacy(code), 5, 2);
    const exchanged = exchangedOf(section5, code);
    expect(exchanged).not.toBe(section5);
    expect(exchanged).toHaveLength(section5.length);
    expect(() => expectChecksInOrder(section5, code)).not.toThrow();
    expect(() => expectChecksInOrder(exchanged, code)).toThrow("the question check points at sections 4 and 2");
  });
  it.each(WORD_FOR_WORD.map((code) => [code] as const))("%s: and by the place of the approved words", (code) => {
    expect(() => expectApprovedWordsAtTheQuestionCheck(exchangedOf(sectionLine(privacy(code), 5, 2), code), code)).toThrow("stands before the publication check's mention");
  });
});
