import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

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
 * What the Privacy Policy says about who reads a question before it starts: on Next and the paths, on who reads a question
 * not started yet, on the calls made before a debate exists (joining paths and adding one of your own among them), in
 * section 5 on what the check that decides whether a debate may start reads, and there and at "The publication check" on the
 * dig that may go unchecked. English and Romanian are held word for word; the other languages say it in their own words, and
 * legal-english-places.test.ts fails when one of them says it in English.
 */
export type ApprovedPlaces = Readonly<Record<"firstTwoSentences" | "tenMinutes" | "whoReads" | "callsBeforeADebate" | "whatTheCheckReads" | "digMayGoUnchecked", string>>;
export type WordForWord = "en" | "ro";
export const WORD_FOR_WORD: readonly WordForWord[] = ["en", "ro"];
const APPROVED: Readonly<Record<WordForWord, ApprovedPlaces>> = {
  en: {
    firstTwoSentences: "When you press Next, an AI checks your question and an AI suggests a few questions back to you. When you ask for the paths, several AIs, usually from several companies, read your question and the answers to suggest what to look into; if you change your answers and ask for the paths again, they read them again.",
    tenMinutes: "and our server also holds what the AIs answered in memory for 10 minutes, so that asking again with the same words and the same answers asks no AI again.",
    whoReads: "You, and the AIs that read your question before you start",
    callsBeforeADebate: "(when you press Next, when you ask for the paths, when you join paths or add one of your own, when you press Start, and when you have a report written on a public debate)",
    whatTheCheckReads: "It reads the question, and again the question with the answers, yours or the ones we assumed for you, each with the question it answers, and, when an AI made one, the note of what the answer must contain (section 2), and any paths or points you wrote or changed. For a dig it reads what you wrote for it, any short note our AI wrote about the dig, the question of the debate it digs into and the text it looks into; on a public debate these are its public texts. We add nothing that identifies you or your account.",
    digMayGoUnchecked: "(a dig in which nothing was typed and no web page was read may go unchecked, but the answer it changes is checked all the same when that answer is written as the thing asked for)"
  },
  ro: {
    firstTwoSentences: "Când apăsați „Mai departe”, o IA vă verifică întrebarea, iar o IA vă propune, la rândul ei, câteva întrebări. Când cereți căile, mai multe IA, de obicei de la mai multe companii, citesc întrebarea dumneavoastră și răspunsurile pentru a sugera ce merită cercetat; dacă vă schimbați răspunsurile și cereți din nou căile, le citesc din nou.",
    tenMinutes: "iar serverul nostru păstrează și ce au răspuns IA în memorie timp de 10 minute, astfel încât, dacă întrebați din nou cu aceleași cuvinte și aceleași răspunsuri, nu mai este întrebată nicio IA.",
    whoReads: "Dumneavoastră și IA care vă citesc întrebarea înainte să porniți dezbaterea",
    callsBeforeADebate: "(când apăsați „Mai departe”, când cereți căile, când combinați căi sau adăugați propria cale, când apăsați „Începeți” și când cereți scrierea unui raport despre o dezbatere publică)",
    whatTheCheckReads: "Acesta citește întrebarea, apoi din nou întrebarea împreună cu răspunsurile, ale dumneavoastră sau cele pe care le-am presupus în locul dumneavoastră, fiecare cu întrebarea la care răspunde, și, atunci când a făcut-o o IA, nota despre ce trebuie să conțină răspunsul (secțiunea 2), precum și orice căi sau puncte pe care le-ați scris sau le-ați modificat. Pentru o aprofundare, citește ceea ce ați scris pentru ea, orice notă scurtă scrisă de o IA despre aprofundare, întrebarea dezbaterii pe care o aprofundează și textul pe care îl cercetează; în cazul unei dezbateri publice, acestea sunt textele ei publice. Nu adăugăm nimic care să vă identifice pe dumneavoastră sau contul dumneavoastră.",
    digMayGoUnchecked: "(o aprofundare în care nu s-a scris nimic și nu s-a citit nicio pagină web poate rămâne neverificată, dar răspunsul pe care îl schimbă este totuși verificat atunci când este scris chiar sub forma lucrului cerut)"
  }
};
/**
 * The words that say who runs the four checks at the end of the Privacy Policy's paragraph on what is sent: the same letters
 * in all four places and nowhere else in that paragraph, so a test can find each check in every language. A language without
 * its words here has not been given its translation of that paragraph yet.
 */
const CHECK_PROVIDER_WORDS: Readonly<Record<string, string>> = {
  en: "one of our AI providers",
  ro: "unul dintre furnizorii noștri de IA",
  ar: "أحد مزودي خدمات الذكاء الاصطناعي لدينا",
  bg: "един от нашите доставчици на ИИ",
  cs: "jedním z našich poskytovatelů AI",
  da: "en af vores AI-udbydere",
  de: "einem unserer KI-Anbieter",
  el: "ένας από τους παρόχους ΤΝ μας",
  es: "uno de nuestros proveedores de IA",
  et: "ühe meie tehisintellekti pakkuja",
  fi: "jonkin tekoälypalveluntarjoajamme",
  fr: "l’un de nos fournisseurs d’IA",
  ga: "ceann dár soláthraithe IS",
  he: "אחד מספקי הבינה המלאכותית שלנו",
  hi: "हमारे AI प्रदाताओं में से किसी एक",
  hr: "jedan od naših pružatelja usluga umjetne inteligencije",
  hu: "egyik MI-szolgáltatónk",
  id: "salah satu penyedia AI kami",
  it: "uno dei nostri fornitori di IA",
  ja: "当社のAIプロバイダーの一つ",
  ko: "당사의 AI 제공업체 중 하나",
  lt: "vieno iš mūsų DI paslaugų teikėjų",
  lv: "viena no mūsu MI pakalpojumu sniedzējiem",
  mt: "wieħed mill-fornituri tal-IA tagħna",
  nl: "een van onze AI-aanbieders",
  pl: "jednego z naszych dostawców AI",
  pt: "um dos nossos fornecedores de IA",
  ru: "одного из наших поставщиков ИИ",
  sk: "jedným z našich poskytovateľov umelej inteligencie",
  sl: "enega od naših ponudnikov umetne inteligence",
  sv: "en av våra AI-leverantörer",
  tr: "yapay zekâ sağlayıcılarımızdan birinin",
  uk: "одного з наших постачальників ШІ",
  vi: "một trong các nhà cung cấp AI của chúng tôi",
  zh: "我们的 AI 提供商之一"
};
export const checkProviderWords = (code: string): string => {
  const words = CHECK_PROVIDER_WORDS[code];
  if (words === undefined) throw new Error(`${code}: its words for "one of our AI providers" are missing in CHECK_PROVIDER_WORDS`);
  return words;
};
export const approvedPlaces = (code: WordForWord): ApprovedPlaces => APPROVED[code];
export const whatTheCheckReads = (code: WordForWord): string => APPROVED[code].whatTheCheckReads;

/**
 * The Terms, section 9: the one case in which a dig may go public without a check, and the answer that is checked all the
 * same. English and Romanian word for word.
 */
const ONE_CASE_MAY_HAVE_NO_CHECK: Readonly<Record<WordForWord, string>> = {
  en: "In one case there may be no check: a dig in which you typed nothing of your own and which read no web pages.",
  ro: "Într-un singur caz se poate să nu existe verificare: o aprofundare în care nu ați scris nimic de la dumneavoastră și care nu a citit nicio pagină web."
};
export const oneCaseMayHaveNoCheck = (code: WordForWord): string => ONE_CASE_MAY_HAVE_NO_CHECK[code];
