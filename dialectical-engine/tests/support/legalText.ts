import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ENGLISH_PLACES } from "../../tools/question-language-tune/english-places.js";

/**
 * How the legal tests read the Terms of Service and the Privacy Policy: as they are now, straight from
 * apps/ui/legal/<language>/, and by section, never by a line number counted from the top of the file.
 *
 * When a legal text changes, change the checks that pin the changed words, in the same commit. A check of a wording
 * that is gone is deleted with it. Do not add a helper that turns the new text back into the old one so that old
 * checks keep passing: every text that was released is kept byte for byte in apps/ui/legal/archive under its sha256,
 * the manifest (packages/legal-manifest/src/manifest.json) lists it, and tests/unit/legal-manifest.test.ts and
 * tests/unit/legal-reset-10.test.ts hold the archive to the manifest. tests/unit/legal-tests-read-the-text-as-it-is.test.ts
 * refuses such a helper.
 */

export type LegalKind = "PRIVACY" | "TERMS";

export const LEGAL_FILES: Readonly<Record<LegalKind, string>> = { PRIVACY: "privacy-policy.md", TERMS: "terms-of-service.md" };

/** A language's text as it is now. */
export const legalText = (kind: LegalKind, code: string): string =>
  readFileSync(resolve(process.cwd(), "apps/ui/legal", code, LEGAL_FILES[kind]), "utf8");

export const legalLines = (kind: LegalKind, code: string): string[] => legalText(kind, code).split("\n");

/**
 * The English text the translations are held to, row for row and place for place. A change to the wording is made in
 * English first (apps/ui/scripts/generate-legal-data.mjs), so while it waits for its translations, French, and every
 * other translation with it, still has the rows of the English text French was translated from: that text, read from
 * the archive, which keeps every released text byte for byte (apps/ui/legal/translated-from.json names it). Once French
 * follows the current English text, this is the current English text. A check of English's own words reads
 * legalText(kind, "en").
 */
export const legalEnglishTranslatedFrom = (kind: LegalKind): string => {
  const english = legalText(kind, "en");
  const record = JSON.parse(readFileSync(resolve(process.cwd(), "apps/ui/legal/translated-from.json"), "utf8")) as
    Record<LegalKind, Record<string, { version: string; sha256: string }>>;
  const followed = record[kind].fr!.sha256;
  if (createHash("sha256").update(english, "utf8").digest("hex") === followed) return english;
  return readFileSync(resolve(process.cwd(), "apps/ui/legal/archive/en", `${followed}.md`), "utf8");
};

/**
 * The day a document's current text takes effect, as its English version line gives it (`<day> <Month> <year>`).
 * apps/ui/scripts/legal-redate.mjs sets it in every draft of that document at once, so a test reads it here instead of
 * typing it; tests/unit/legal-reset-10.test.ts holds every draft of each document to its day. The two documents can
 * carry different days, since a released version keeps its own.
 */
export const legalEffectiveDay = (kind: LegalKind): string => {
  const day = /^\*\*Version \d+\.\d+ · Effective (\d{1,2} [A-Z][a-z]+ \d{4}) · /mu.exec(legalText(kind, "en"))?.[1];
  if (day === undefined) throw new Error(`the English ${kind} version line gives no day`);
  return day;
};

/** Where numbered section `section` starts: the index of its `## <section>. …` heading. */
const headingAt = (lines: readonly string[], section: number): number => {
  const found = lines.flatMap((line, index) => (line.startsWith(`## ${section}. `) ? [index] : []));
  if (found.length !== 1) throw new Error(`section ${section} has ${found.length} headings`);
  return found[0]!;
};

/**
 * The line `below` lines under the heading of numbered section `section`. Every language has the same lines in the
 * same order inside a section, so one position names the same row or paragraph in all of them, and a line added to
 * another section moves nothing here.
 */
export const sectionLine = (lines: readonly string[], section: number, below: number): string => {
  const line = lines[headingAt(lines, section) + below];
  if (line === undefined || line.startsWith("## ")) throw new Error(`section ${section} has no line ${below} below its heading`);
  return line;
};

/** The body of numbered section `section`: everything between its heading and the next `## ` heading. */
export const sectionBody = (text: string, section: number): string => {
  const body = new RegExp(`^## ${section}\\.[^\\n]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "mu").exec(text)?.[1];
  if (body === undefined) throw new Error(`no section ${section}`);
  return body;
};

/** The cells of a table row. */
export const cells = (row: string): string[] => row.split("|").slice(1, -1).map((cell) => cell.trim());

/**
 * What the page says the check before a debate starts is sent, as the owner approved it in English and Romanian on
 * 24 December 2026; the other languages show the approved English, whose
 * one copy is ENGLISH_PLACES (tools/question-language-tune/english-places.ts).
 */
const WHAT_THE_CHECK_READS_RO = "trimitem întrebarea și textul care o însoțește — răspunsurile dumneavoastră și răspunsurile pe care le-am presupus pentru dumneavoastră, fiecare împreună cu întrebarea la care răspunde, orice căi sau puncte pe care le-ați scris sau le-ați modificat, orice notă scurtă scrisă de modelul nostru de IA despre ce trebuie să conțină rezultatul sau despre aprofundare și, pentru o aprofundare, întrebarea dezbaterii pe care o aprofundează și textul pe care îl cercetează — fără nimic care să vă identifice pe dumneavoastră sau contul dumneavoastră.";
export const whatTheCheckReads = (code: string): string => (code === "ro" ? WHAT_THE_CHECK_READS_RO : ENGLISH_PLACES.PRIVACY.whatTheCheckReads);

/**
 * What the page says about who reads a question before it starts, as the owner approved it in English and Romanian on
 * 24 December 2026: on Next and the paths (the last two also name joining paths and adding one of your own), and in
 * section 5 what the check that decides whether a debate may start is sent, and there and at "The publication check" the
 * dig that may go unchecked. The other 33 languages show the approved
 * English in these places until they are translated: a true English line rather than an untrue translated one. Everything around them stays in the page's language.
 */
export type ApprovedPlaces = Readonly<Record<"firstTwoSentences" | "tenMinutes" | "whoReads" | "callsBeforeADebate" | "whatTheCheckReads" | "digMayGoUnchecked", string>>;
export const APPROVED_EN: ApprovedPlaces = ENGLISH_PLACES.PRIVACY;
const APPROVED_RO: ApprovedPlaces = {
  firstTwoSentences: "Când apăsați „Mai departe”, o IA vă citește întrebarea ca să vă întrebe la ce vă referiți. Când cereți căile, mai multe IA, de obicei de la mai multe companii, vă citesc întrebarea și răspunsurile pentru a sugera ce merită cercetat, chiar dacă nu porniți niciodată dezbaterea.",
  tenMinutes: "iar serverul nostru păstrează și citirea făcută de IA în memorie timp de 10 minute, astfel încât, dacă cereți din nou cu aceleași cuvinte și aceleași răspunsuri, nu mai este întrebată nicio IA.",
  whoReads: "Dumneavoastră și IA care vă citesc întrebarea când apăsați „Mai departe”, când cereți căile și când combinați căi sau adăugați propria cale",
  callsBeforeADebate: "(când apăsați „Mai departe”, când cereți căile, când combinați căi sau adăugați propria cale și când cereți scrierea unui raport despre o dezbatere publică)",
  whatTheCheckReads: whatTheCheckReads("ro"),
  digMayGoUnchecked: "(o aprofundare în care nu s-a scris nimic și nu s-a citit nicio pagină web poate rămâne neverificată)"
};
export const approvedPlaces = (code: string): ApprovedPlaces => (code === "ro" ? APPROVED_RO : APPROVED_EN);

/**
 * The Terms, section 9: the one case in which a dig may go public without a check. Approved in English and Romanian on
 * 24 December 2026; the other languages show the approved English.
 */
const ONE_CASE_MAY_HAVE_NO_CHECK_RO = "Într-un singur caz se poate să nu existe verificare: o aprofundare în care nu ați scris nimic de la dumneavoastră și care nu a citit nicio pagină web.";
export const oneCaseMayHaveNoCheck = (code: string): string => (code === "ro" ? ONE_CASE_MAY_HAVE_NO_CHECK_RO : ENGLISH_PLACES.TERMS.oneCaseMayHaveNoCheck);
