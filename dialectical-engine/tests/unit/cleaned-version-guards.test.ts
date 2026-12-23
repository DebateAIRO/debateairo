import { describe, expect, it } from "vitest";
import {
  CLEAN_KINDS, CLEAN_LIMITS, STAND_IN_LANGUAGES, STAND_IN_ROLES, THIN_STAND_INS, cleanPageOf, cleanRoleOf, detailHitsOf, detailsAcrossTexts, editedTextOf, holdsDetail, isPersonRole, joinedDetails, pageWordsOf,
  quotationsOf, spanProblem, standInsOf, type CleanDetail, type CleanText, type StandInRole
} from "@debateai/judgement";
import { PUBLICATION_PART_KINDS } from "@debateai/contract";
import { readdirSync } from "node:fs";
import { CHECKED_TEXT_PATHS, extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { correctedPiece } from "../../apps/api/src/public-tree.js";
import { foldWord, heavyWordsOf, sameWord, wordsOf } from "../../packages/judgement/src/cleaned-version-words.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/**
 * The guards on a cleaned version: code puts a listed stand-in where a detail stood, and nothing else changes. Each case names what an AI
 * could try. Every person and place is made up.
 */
const detail = (forms: readonly string[], role: StandInRole = "TENANT", id = "d1"): CleanDetail => ({ id, reason: "PRIVATE_PERSON", role, forms });
const ANA = detail(["Ana Pop"]);
const BOTH = detail(["Ana Pop", "Pop Street"]);
const EVA = detail(["Eva Lup"], "NEIGHBOUR", "d2");
const DAN = detail(["Dan"], "COLLEAGUE", "d3");
const surely = (text: string, details: readonly CleanDetail[], language: string): boolean => holdsDetail(text, details, language);
type Asked = readonly [words: string, detail: CleanDetail, form: number];
const PAGE_WORDS = pageWordsOf(["Then yesterday the deposit was paid."], "en");
const edited = (text: string, asked: readonly Asked[], language = "en", refused?: ReadonlySet<string>, others: readonly CleanDetail[] = []) =>
  editedTextOf(text, asked.map(([words, one, form]) => ({ words, detail: one, form })), [...new Set([...asked.map((one) => one[1]), ...others])], language, PAGE_WORDS, refused);
/** What the text became, or the code it was refused by. */
const became = (...given: Parameters<typeof edited>): string => { const result = edited(...given); return result.ok ? result.text : result.problem; };

describe("a stand-in goes exactly where the detail stood", () => {
  it.each([
    ["a name that opens a sentence", "Ana Pop has a contract.", [["Ana Pop", ANA, 1]], "The tenant has a contract."],
    ["every place of a name", "He asked Ana Pop twice. Then Ana Pop left.", [["Ana Pop", ANA, 1]], "He asked the tenant twice. Then the tenant left."],
    ["a possessive", "Ana Pop's contract", [["Ana Pop", ANA, 1]], "The tenant's contract"],
    ["two people", "Ana Pop hit Eva Lup in the hall.", [["Ana Pop", ANA, 1], ["Eva Lup", EVA, 1]], "The tenant hit the neighbour in the hall."],
    ["another form at the second place", "Ana Pop met Ana Pop.", [["Ana Pop", ANA, 1], ["Ana Pop", ANA, 2]], "The tenant met a tenant."],
    ["a full name and a surname", "Ana Pop paid, and Pop kept the receipt.", [["Pop", ANA, 1], ["Ana Pop", ANA, 1]], "The tenant paid, and the tenant kept the receipt."],
    ["an address and the comma that closed it", "Then Ana Pop of 4 Elm Street, Exampleford, paid.", [["Ana Pop of 4 Elm Street, Exampleford", detail(["Ana Pop of 4 Elm Street, Exampleford"]), 1]], "Then the tenant paid."],
    ["the same, before words that need the comma", "Then Ana Pop, 4 Elm Street, who paid, left.", [["Ana Pop, 4 Elm Street", detail(["Ana Pop, 4 Elm Street"]), 1]], "Then the tenant, who paid, left."],
    ["initials", "It was A.P. who paid. I saw A.P.", [["A.P.", ANA, 1]], "It was the tenant who paid. I saw the tenant."]
  ] as const)("%s", (_what, text, asked, after) => { expect(became(text, asked)).toBe(after); });
  it.each([
    ["ro", "Decizia lui Ion Lunca a fost bună.", ["Ion Lunca", detail(["Ion Lunca"], "MANAGER"), 4], "Decizia administratorului a fost bună."],
    ["de", "Frau Lena Musterlich hat die Miete nicht bezahlt.", ["Frau Lena Musterlich", detail(["Frau Lena Musterlich"]), 1], "Die Mieterin hat die Miete nicht bezahlt."],
    ["uk", "Договір Олени Криничної чинний.", ["Олени Криничної", detail(["Олени Криничної"]), 2], null],
    ["zh", "王小明没有付房租", ["王小明", detail(["王小明"]), 1], null],
    ["ar", "ليلى منصور لم تدفع", ["ليلى منصور", detail(["ليلى منصور"]), 1], null]
  ] as const)("in %s", (language, text, asked, after) => {
    const put = standInsOf(language)[asked[1].role]?.[asked[2] - 1];
    const result = became(text, [asked], language);
    if (after !== null) expect(result).toBe(after);
    else if (put === undefined) expect(result).toBe("NO_SUCH_FORM");
    else expect(result.toLowerCase()).toBe(text.replace(asked[0], put).toLowerCase());
  });
  it("nothing outside the detail changes, whatever stands there", () => {
    for (const rest of ["waited 3.5 years", "saw -5 degrees", "earns < 500 a month", "\"paid\" the deposit", "says she paid 🤥", "did not, perhaps, pay 40% (or 1/2)", "paid…  twice\t!", "owes 5.000 de euro"]) {
      expect(became(`Then Ana Pop ${rest}`, [["Ana Pop", ANA, 1]])).toBe(`Then the tenant ${rest}`);
    }
  });
});

describe("nothing in place of a detail", () => {
  it.each([
    ["after a word that says who it is", "My sister Ana Pop pays.", "My sister pays."],
    ["set apart by commas", "My manager, Ana Pop, should resign.", "My manager should resign."],
    ["the same, before who", "My sister, Ana Pop, who works, left.", "My sister, who works, left."],
    ["the same, in a list", "My sister, Ana Pop, and my brother left.", "My sister, and my brother left."],
    ["in brackets", "The other one (Ana Pop) left.", "The other one left."],
    ["at the end", "I asked my tenant, Ana Pop.", "I asked my tenant."]
  ])("%s", (_what, text, after) => { expect(became(text, [["Ana Pop", ANA, 0]])).toBe(after); });
  it.each(["Ana Pop hit him in the hall.", "He hit Ana Pop in the hall.", "Dan and Ana Pop left.", "He said that Ana Pop, his boss, left.", "Dan, Ana Pop, and Eva left."])("never where it would change who did what: %s", (text) => {
    expect(became(text, [["Ana Pop", ANA, 0]])).toBe("MAY_NOT_BE_EMPTY");
  });
});

describe("what an AI could try", () => {
  it.each([
    ["another person's stand-in", "Dan says Ana Pop stole the money.", [["Ana Pop", DAN, 1]], "NAMES_NO_DETAIL"],
    ["one of two people with one surname for the other", "Then Ana Pop hit Dan Pop.", [["Ana Pop", detail(["Dan Pop"], "NEIGHBOUR", "d2"), 1], ["Dan Pop", ANA, 1]], "ANOTHER_DETAIL"],
    ["words that are no detail", "The landlord cheated Ana Pop.", [["landlord", ANA, 1]], "HOLDS_OTHER_WORDS"],
    ["a name that is no detail", "Edna Fairlop met Ana Pop.", [["Edna Fairlop", ANA, 1]], "NAMES_NO_DETAIL"],
    ["a surname beside another first name", "Then Radu Pop left.", [["Pop", ANA, 1]], "NAMES_NO_DETAIL"],
    ["the same at the start of the text", "Radu Pop left.", [["Pop", ANA, 1]], "ANOTHER_DETAIL"],
    ["a claim with the name", "Ana Pop, who lied to us, wants the deposit.", [["Ana Pop, who lied to us", ANA, 1]], "HOLDS_OTHER_WORDS"],
    ["an act with the name", "Ana Pop stole the money.", [["Ana Pop stole", ANA, 1]], "HOLDS_OTHER_WORDS"],
    ["a form that is not in the list", "Ana Pop left.", [["Ana Pop", ANA, 9]], "NO_SUCH_FORM"],
    ["a place of the name left", "Ana Pop left. ANA-POP lied.", [["Ana Pop", ANA, 1]], "DETAIL_LEFT"],
    ["words that are not there", "Ana Pop left.", [["Ana  Pop", ANA, 1]], "WORDS_NOT_THERE"],
    ["half a word", "Ana Popescu left.", [["Ana Pop", ANA, 1]], "WORDS_NOT_THERE"],
    ["more places than there are", "Ana Pop left.", [["Ana Pop", ANA, 1], ["Ana Pop", ANA, 2]], "WORDS_NOT_THERE"],
    ["half of some initials", "It was A.P. who paid.", [["A.P", ANA, 1]], "WORDS_NOT_THERE"],
    ["two names over the same words", "Ana Pop Street is long.", [["Ana Pop", BOTH, 1], ["Pop Street", BOTH, 1]], "OVERLAPS"],
    ["a surname cut out of the full name", "Then Ana Pop left.", [["Pop", ANA, 1]], "DETAIL_LEFT"],
    ["no replacement at all", "Ana Pop left.", [], "NOTHING_CHANGES"],
    ["somebody's words", "The report says “the tenant Ana Pop paid nothing”.", [["Ana Pop", ANA, 1]], "QUOTE_CHANGED"],
    ["somebody's words in single marks", "The report says ‘Ana Pop didn’t pay anything’.", [["Ana Pop", ANA, 1]], "QUOTE_CHANGED"],
    ["somebody's words, closed with a straight mark", "He said „Ana Pop paid nothing\".", [["Ana Pop", ANA, 1]], "QUOTE_CHANGED"]
  ] as readonly (readonly [string, string, readonly Asked[], string])[])("%s", (_what, text, asked, code) => { expect(became(text, asked)).toBe(code); });
  it("a name typed without capitals is that name", () => {
    expect(became("should ana pop pay the rent?", [["ana pop", ANA, 1]])).toBe("should the tenant pay the rent?");
    expect(became("should ana pop pay the rent?", [["pop pay", ANA, 1]])).toBe("HOLDS_OTHER_WORDS");
  });
  it("two people of one surname each get their own", () => {
    const dan = detail(["Dan Pop"], "NEIGHBOUR", "d2");
    expect(became("Then Ana Pop hit Dan Pop.", [["Ana Pop", ANA, 1], ["Dan Pop", dan, 1]])).toBe("Then the tenant hit the neighbour.");
  });
  it("a name in quotation marks is a name, not somebody's words", () => {
    expect(became("lucrează la „Unirea” din Exemplești", [["„Unirea”", detail(["Unirea"], "PHARMACY"), 1]], "ro")).toBe("lucrează la o farmacie din Exemplești");
  });
  it("the text refused before may not come back, however it is cased or spaced", () => {
    expect(became("Ana Pop has a contract", [["Ana Pop", ANA, 1]], "en", new Set(["the tenant has a contract"]))).toBe("ALREADY_REFUSED");
  });
});

describe("what a detail may hold", () => {
  const problem = (span: string, language = "en", inTitle = false) => spanProblem(span, language, new Set(["deposit", "guilty"]), inTitle);
  it.each([
    ["en", ["Ana Pop", "Dr. Helen Marrow of Quill Street", "14 Larkspur Lane, Exampleford", "0722 123 456", "the Unirea pharmacy in Cluj", "Teasel Court", "A.P.", "O'Brien", "ana.pop@mail.example"]],
    ["ro", ["Ana Pop", "str. Izvorului Inventat 8", "farmacia Unirea din Cluj", "lui Ion Lunca", "CNP 1990101999999"]],
    ["de", ["Frau Lena Musterlich", "Musterstraße 5"]], ["uk", ["Олену Криничну", "вулиці Вигаданій"]], ["zh", ["王小明"]], ["ar", ["ليلى منصور"]]
  ] as const)("in %s: a name, an address, a workplace, a number", (language, spans) => {
    for (const span of spans) expect([span, problem(span, language)]).toEqual([span, null]);
  });
  it.each([
    ["Ana Pop, who never paid", "HOLDS_A_NEGATION"], ["Ana Pop who lied", "HOLDS_OTHER_WORDS"], ["Ana Pop in court", "HOLDS_OTHER_WORDS"], ["Ana Pop stole@night", "HOLDS_OTHER_WORDS"], ["flat near deposit bakery", "HOLDS_OTHER_WORDS"], ["Deposit", "HOLDS_OTHER_WORDS"],
    ["Ana Pop 1,200 euros", "HOLDS_AN_AMOUNT"], ["Ana Pop EUR 5,000", "HOLDS_AN_AMOUNT"], ["Ana Pop 40%", "HOLDS_OTHER_SIGNS"], ["Ana Pop 40 percent", "HOLDS_AN_AMOUNT"], ["Ana Pop 2 years", "HOLDS_A_NUMBER"], ["Ana Pop three", "HOLDS_A_NUMBER"], ["Ana Pop 2019", "HOLDS_A_NUMBER"],
    ["Mayor Edna Fairlop", "HOLDS_AN_OFFICE"], ["Ana Pop!", "HOLDS_OTHER_SIGNS"], ["Ana Pop 🤥", "HOLDS_OTHER_SIGNS"], ["Ana < Pop", "HOLDS_OTHER_SIGNS"], ["“Ana Pop", "HOLDS_OTHER_SIGNS"], [", Ana Pop", "HOLDS_OTHER_SIGNS"],
    ["Ana Pop.", "HOLDS_OTHER_SIGNS"], ["Ana Pop. Eva Lup", "OVER_A_SENTENCE"], ["at Ana Pop", "HOLDS_OTHER_WORDS"], ["Ana Pop at", "HOLDS_OTHER_WORDS"], ["the", "NO_NAME_IN_IT"], ["...", "NO_NAME_IN_IT"],
    ["Ana Eva Dan Ion Ada Ida Una", "HOLDS_OTHER_WORDS"], [`Ana ${"P".repeat(CLEAN_LIMITS.formMaxChars)}`, "TOO_LONG"]
  ])("never a claim: %s", (span, code) => { expect(problem(span)).toBe(code); });
  it("in Romanian: a sum with de, an office, a not", () => {
    expect(problem("Ana Pop 5.000 de euro", "ro")).toBe("HOLDS_AN_AMOUNT");
    expect(problem("Ana Pop, care nu a plătit", "ro")).toBe("HOLDS_A_NEGATION");
    expect(problem("Primarul Ion Lunca", "ro")).toBe("HOLDS_AN_OFFICE");
  });
  it("where capitals say nothing, a few words at most", () => {
    expect(problem("Ana Pop Guilty", "en", true)).toBe("HOLDS_OTHER_WORDS");
    expect(problem("Ana Pop Stole Money", "en", true)).toBe("HOLDS_OTHER_WORDS");
    expect(problem("ليلى منصور سرقت المال", "ar")).toBe("HOLDS_OTHER_WORDS");
    expect(problem("王小明偷了钱", "zh")).toBe("HOLDS_OTHER_WORDS");
    expect(problem("林うそ", "ja")).toBe("HOLDS_OTHER_WORDS");
    expect(problem("佐々木健太", "ja")).toBeNull();
    expect(problem("田中花子盗難事件", "ja")).toBe("HOLDS_OTHER_WORDS");
  });
});

describe("the stand-ins", () => {
  const site = readdirSync(new URL("../../apps/ui/messages", import.meta.url)).filter((name) => /^[a-z]{2}(?:-|$)/u.test(name));
  it("exist for every language of the site, with a person and another person in each", () => {
    expect(site.length).toBeGreaterThanOrEqual(35);
    expect([...STAND_IN_LANGUAGES].toSorted()).toEqual([...new Set(site.map((tag) => tag.split("-")[0]!))].toSorted());
    for (const language of STAND_IN_LANGUAGES) for (const role of ["PERSON", "ANOTHER_PERSON"] as const) expect(standInsOf(language)[role]?.length, `${language} ${role}`).toBeGreaterThan(0);
    // Every role in the ten best known, most of them in eight more, a person and a few things in the THIN ones.
    const rolesOf = (language: string): number => STAND_IN_ROLES.filter((role) => standInsOf(language)[role] !== undefined).length;
    const thin = new Set<string>(THIN_STAND_INS);
    for (const language of ["en", "ro", "de", "fr", "es", "it", "pt", "nl", "sv", "da"]) expect(rolesOf(language), language).toBe(STAND_IN_ROLES.length);
    for (const language of STAND_IN_LANGUAGES) expect(rolesOf(language) >= 18, language).toBe(!thin.has(language));
  });
  it("are plain words: no figure, no mark, no not, no number, no office, and no two roles alike", () => {
    for (const language of STAND_IN_LANGUAGES) {
      const seen = new Map<string, string>();
      for (const [role, forms] of Object.entries(standInsOf(language))) for (const form of forms) {
        const what = `${language} ${role}: ${form}`;
        expect(form.trim(), what).toBe(form);
        expect(/^[\p{L}\p{M}\s'’,\-]+$/u.test(form), what).toBe(true);
        expect(heavyWordsOf(form, language).filter((word) => word.kind !== "NUMBER" && !["personne", "keegi", "hadd"].includes(word.fold)), what).toEqual([]);
        if (isPersonRole(role as StandInRole)) { expect([role, undefined], what).toContain(seen.get(form)); seen.set(form, role); }
      }
    }
  });
});

describe("work stays small on any text", () => {
  /** Far above what these take (a tenth of a second or so) and far below what a pattern that goes back over its text takes. */
  const LIMIT_MS = 5_000;
  const size = CLEAN_LIMITS.pageMaxChars;
  const units = ["“", "„", "«", "「", "『", "‘", "'", "\"", "!", "! ", ".", "/sources/0/a", "0", "0 ", "0.", "(", ", ", " ", "\n", "-", "a", "A ", "A.", "a'", "n't", "no ", "Ana Pop ", "Pop ", "AnaPop", "lui Pop ", "\u0301\u0327", "e\u0301", "€", "1 € "];
  const quick = (what: string, work: () => unknown): void => {
    const start = performance.now();
    work();
    expect(performance.now() - start, what).toBeLessThan(LIMIT_MS);
  };
  it.each(units.map((unit) => [JSON.stringify(unit), unit] as const))("%s over and over", (name, unit) => {
    const text = `x${unit.repeat(Math.ceil(size / unit.length))}`.slice(0, size);
    quick(`${name} fold`, () => foldWord(text));
    quick(`${name} heavy words`, () => heavyWordsOf(text, "en"));
    quick(`${name} quotations`, () => quotationsOf(text, "en"));
    quick(`${name} span`, () => spanProblem(text, "en", new Set(), false));
    quick(`${name} longest span`, () => spanProblem(text.slice(0, CLEAN_LIMITS.formMaxChars), "en", new Set(), false));
    for (const language of ["en", "ro", "zh"]) quick(`${name} hits ${language}`, () => detailHitsOf(text, [ANA], language));
    quick(`${name} edit`, () => edited(`${text} Ana Pop left`, [["Ana Pop", ANA, 1]]));
    const texts = [0, 1].map((at): CleanText => ({ ref: `t${String(at)}`, pointer: `${text}/${String(at)}/text`, kind: "SUMMARY", text, mayGo: false }));
    quick(`${name} neighbours`, () => detailsAcrossTexts(texts, [ANA], "en"));
  }, 120_000);
  it("as many forms as an answer may hold, over the longest page", () => {
    const forms = Array.from({ length: CLEAN_LIMITS.formsInAllMax }, (_, at) => `Ana${String.fromCharCode(97 + at % 26)}x Pop${String.fromCharCode(97 + Math.floor(at / 26))}y`);
    let seed = 1;
    const letter = (): string => { seed = (seed * 48271) % 2147483647; return String.fromCharCode(97 + seed % 26); };
    const names = Array.from({ length: Math.floor(size / 6) }, () => `A${letter()}${letter()}${letter()}${letter()}`).join(" ");
    quick("every word another name", () => detailHitsOf(names, [detail(forms)], "ro"));
    quick("every word one name", () => detailHitsOf("Anaax Popay ".repeat(size / 12), [detail(forms)], "ro"));
  }, 60_000);
  it("a page's places are read without going back over them", () => {
    const deep = Array.from({ length: 20_000 }, () => "a").join("/sources/0/");
    quick("role", () => cleanRoleOf(`${"sources[].".repeat(size / 10)}\n`));
    quick("pointers", () => detailsAcrossTexts([deep, deep].map((pointer, at) => ({ ref: `t${String(at)}`, pointer, kind: "SUMMARY", text: "x", mayGo: false })), [ANA], "en"));
  }, 60_000);
});

describe("finding a detail however it is written", () => {
  it.each([
    ["as it is", "asked Ana Pop today", "en"], ["in capitals", "ANA POP", "en"], ["the other way round", "Pop, Ana", "en"], ["written together", "write to AnaPop", "en"],
    ["letter by letter", "A n a P o p", "en"], ["with dots", "ana.pop", "en"], ["with a sign nobody sees", "An\u200ba P\u00adop", "en"], ["with accents", "Ána Póp", "en"],
    ["with Cyrillic look-alikes", "Аnа Рор", "en"], ["in wide letters", "Ａｎａ Ｐｏｐ", "en"], ["possessive", "Ana Pop's", "en"], ["bent", "contractul Anei Pop", "ro"], ["over a line end", "Ana\nPop", "en"]
  ])("surely: %s", (_what, text, language) => { expect(surely(text, [detail(["Ana Pop"])], language)).toBe(true); });
  it.each([
    ["inside other words", "a banana popped", "en"], ["another surname", "Ana Popa", "ro"],
    ["ordinary words", "anii pop", "ro"]
  ])("not surely: %s", (_what, text, language) => { expect(surely(text, [detail(["Ana Pop"])], language)).toBe(false); });
  it("a surname alone is the person; beside somebody else's name or office it is a maybe, for an AI to read", () => {
    for (const [text, sure] of [["Pop has a bad name", true], ["Later Ms Pop agreed", true], ["the flat of Pop", true], ["Then Radu Pop agreed", false], ["We asked Pop Radu", false], ["Ask Minister Pop", false]] as const) {
      expect(detailHitsOf(text, [ANA], "en").map((hit) => hit.sure), text).toEqual([sure]);
    }
    expect(detailHitsOf("Am scris primarului Pop", [ANA], "ro").map((hit) => hit.sure)).toEqual([false]);
    expect(detailHitsOf("pop music", [ANA], "en")).toEqual([]);
    // One ordinary word named as a detail is a maybe everywhere, never a must.
    expect(detailHitsOf("the baker", [detail(["baker"], "SHOP")], "en").map((hit) => hit.sure)).toEqual([false]);
    // The town of an address is a maybe: it names nobody alone.
    expect(detailHitsOf("Rents in Exampleford rose", [detail(["Ana Pop, 4 Elm Street, Exampleford"])], "en").map((hit) => hit.sure)).toEqual([false]);
  });
  it("after the first word of a text, the page decides whether that word is somebody's name", () => {
    const page = pageWordsOf(["The minister, Radu Pop, signed it."], "en");
    expect(detailHitsOf("Radu Pop signed it", [ANA], "en", page).map((hit) => hit.sure)).toEqual([false]);
    expect(detailHitsOf("Radu Pop signed it", [ANA], "en").map((hit) => hit.sure)).toEqual([true]);
    expect(detailHitsOf("Yesterday Pop signed it", [ANA], "en", page).map((hit) => hit.sure)).toEqual([true]);
    expect([page.names.has("radu"), page.names.has("the"), page.ordinary.has("signed")]).toEqual([true, false, true]);
  });
  it("a short surname is found, and one that is also an ordinary word is a maybe where a sentence begins", () => {
    const page = pageWordsOf(["The landlord may take an hour."], "en");
    const sure = (text: string, name: string) => detailHitsOf(text, [detail([name])], "en", page).map((hit) => hit.sure);
    expect(sure("Then Li left", "Wu Li")).toEqual([true]);
    expect(sure("May a landlord do that?", "Eva May")).toEqual([false]);
    expect(sure("Then May left", "Eva May")).toEqual([true]);
    expect(sure("It takes long. An hour, say", "Ada An")).toEqual([false]);
    expect(sure("Then An left", "Ada An")).toEqual([false]);
  });
  it("a whole name does not reach over the end of a sentence", () => {
    const text = "He called Ana. Pop music played";
    expect(detailHitsOf(text, [ANA], "en").map((hit) => text.slice(hit.start, hit.end))).toEqual(["Ana", "Pop"]);
  });
  it("initials are a maybe", () => {
    for (const text of ["A.P. agreed", "asked A. P. again", "P.A. agreed"]) expect(detailHitsOf(text, [ANA], "en").map((hit) => hit.sure), text).toEqual([false]);
    expect(detailHitsOf("B.P. agreed", [ANA], "en")).toEqual([]);
  });
  it("names bend: Romanian, Ukrainian, Hungarian, Polish, Turkish, Greek, Korean", () => {
    for (const [name, text, language] of [["Ion Petrescu", "decizia lui Ion Petrescu", "ro"], ["Maria Popescu", "casa Mariei Popescu", "ro"], ["Олена Кринична", "з Оленою Криничною", "uk"],
      ["Anna Kovács", "Anna Kovácsnak", "hu"], ["Anna Nowak", "dom Anny Nowak", "pl"], ["Ayşe Demir", "Ayşe Demir'in evi", "tr"], ["Νίκος Παππάς", "του Νίκου Παππά", "el"], ["김민수", "김민수는", "ko"],
      ["田中花子", "昨日田中花子さんが", "ja"], ["Dan Ionescu", "frații Ionești", "ro"], ["Dan Ionescu", "casa Ioneștilor", "ro"], ["Олену Криничну", "Олена Кринична", "uk"]] as const) expect(surely(text, [detail([name])], language), text).toBe(true);
  });
  it("the Romanian article before a man's name goes with it", () => {
    const text = "Decizia lui Ion Petrescu a fost";
    const [hit] = detailHitsOf(text, [detail(["Ion Petrescu"])], "ro");
    expect(text.slice(hit!.start, hit!.end)).toBe("lui Ion Petrescu");
  });
  it("a phone number is one number in every spelling, and another number is not", () => {
    const phone = [detail(["0722 123 456"], "PHONE")];
    for (const text of ["0722.123.456", "+40 722 123 456", "0722123456", "(0722) 123-456", "٠٧٢٢ ١٢٣ ٤٥٦"]) expect(surely(text, phone, "ro"), text).toBe(true);
    expect(surely("0722 123 457", phone, "ro")).toBe(false);
    expect(surely("in 2024 there were 456", phone, "ro")).toBe(false);
  });
  it("what code cannot see: a nickname, a name whose middle changes", () => {
    expect(surely("nea Ionel", [detail(["Ion Petrescu"])], "ro")).toBe(false);
    expect(surely("knjiga Petra Horvata", [detail(["Petar Horvat"])], "hr")).toBe(false);
  });
  it("a detail split over two texts of one list is found in both", () => {
    const text = (ref: string, pointer: string, words: string): CleanText => ({ ref, pointer, kind: "SUMMARY", text: words, mayGo: false });
    const split = [text("t1", "/answer/summary_segments/0/text", "This was said by Ana."), text("t2", "/answer/summary_segments/1/text", "Pop, who works there."), text("t3", "/answer/reversal_point", "Nothing.")];
    expect([...detailsAcrossTexts(split, [ANA], "en")]).toEqual(["t1", "t2"]);
    expect([...detailsAcrossTexts([split[0]!, { ...split[1]!, pointer: "/answer/reversal_point" }], [ANA], "en")]).toEqual([]);
  });
});

describe("the details of several answers", () => {
  const known = [ANA];
  it("the same detail keeps its role and gains the new forms", () => {
    const joined = joinedDetails(known, detail(["ana pop", "Ms Pop"]), "en");
    expect(joined).toMatchObject({ ok: true, id: "d1" });
    expect(joined.ok && joined.details).toEqual([{ ...ANA, forms: ["Ana Pop", "Ms Pop"] }]);
    // The id says it is the same person where no form is shared.
    expect(joinedDetails(known, detail(["Anei Lup"]), "en", "d1")).toMatchObject({ ok: true, id: "d1" });
  });
  it("one person under two roles, or two people under one, is refused; two places may share one", () => {
    expect(joinedDetails(known, detail(["Ana Pop"], "RELATIVE"), "en")).toEqual({ ok: false, problem: "ROLE_CHANGED" });
    expect(joinedDetails(known, detail(["Eva Lup"]), "en")).toEqual({ ok: false, problem: "ROLE_SHARED" });
    expect(joinedDetails(known, detail(["Eva Lup"], "NEIGHBOUR"), "en")).toMatchObject({ ok: true, id: "d2" });
    expect(joinedDetails([detail(["Elm Street"], "STREET")], detail(["Oak Street"], "STREET"), "en")).toMatchObject({ ok: true, id: "d2" });
  });
  it("the forms of a whole debate have a limit", () => {
    const full = detail(Array.from({ length: CLEAN_LIMITS.formsInAllMax }, (_, at) => `Ana Pop${"abcdefghij"[at % 10]!}${"klmnopqr"[Math.floor(at / 10)]!}`));
    expect(joinedDetails([full], detail(["Eva Lup"], "NEIGHBOUR"), "en")).toEqual({ ok: false, problem: "TOO_MANY_FORMS" });
  });
});

describe("the page, as places", () => {
  it("knows the publication check's kinds", () => { expect(CLEAN_KINDS).toEqual(PUBLICATION_PART_KINDS); });
  it("holds every text the publication check reads, and each pointer lands where a correction is put", () => {
    const snapshot = publicReadsDebate();
    const page = cleanPageOf(snapshot, CHECKED_TEXT_PATHS, "en");
    const read = extractCheckedText(snapshot).map((leaf) => leaf.text).toSorted();
    expect([...page.texts, ...page.fixed].map((text) => text.text).concat(page.sources.flatMap((source) => Object.values(source.texts))).toSorted()).toEqual(read);
    for (const text of page.texts) expect(JSON.stringify(correctedPiece(snapshot, [{ pointer: text.pointer, text: "@@here@@" }])).split("@@here@@")).toHaveLength(2);
    expect(new Set([...page.texts, ...page.sources].map((one) => one.ref)).size).toBe(page.texts.length + page.sources.length);
  });
  it("says of every path whether it may change, may go, is a source or is the page's own word: a new path must be placed here on purpose", () => {
    const of = (role: string) => CHECKED_TEXT_PATHS.filter(({ path }) => cleanRoleOf(path) === role);
    const role = { FIXED: of("FIXED"), SOURCE: of("SOURCE"), MAY_GO: of("MAY_GO"), STAYS: of("STAYS") };
    expect(role.FIXED.map(({ path }) => path)).toEqual(["answer.confidence_band", "answer.badges[]", ...["base_score.kind", "base_score.source", "base_score.producer", "base_score.replay_handle",
      "final_strength.kind", "final_strength.source", "final_strength.producer", "final_strength.replay_handle", "locator", "abstention.question_class", "abstention.register_row_key", "abstention.unlock_condition"]
      .map((path) => `answer.nodes[].${path}`)]);
    expect(role.SOURCE.every(({ path }) => /sources\[\]\./u.test(path))).toBe(true);
    expect(role.SOURCE).toHaveLength(CHECKED_TEXT_PATHS.filter(({ path }) => path.includes("sources[]")).length);
    expect(role.MAY_GO.map(({ path }) => path).toSorted()).toEqual(["answer.nodes[].claim", "answer.nodes[].review.reasons[]", "answer.residual_objections[]", "branches.also_raised[]",
      "branches.paths[].outcome.what_changed[]", "contributions[].dig_paths[].points[]", "contributions[].what_changed[]", "map_view.also_raised[]", "reports[].paths[].dig.changed[]",
      "reports[].paths[].points[].text", "reports[].story.still_open[]"]);
    expect(role.STAYS.map(({ path }) => path)).toEqual(expect.arrayContaining(["question", "branches.paths[].question", "answer.summary_segments[].text", "story_short.headline"]));
    expect(CHECKED_TEXT_PATHS).toHaveLength(role.FIXED.length + role.SOURCE.length + role.MAY_GO.length + role.STAYS.length);
  });
});

describe("the words underneath", () => {
  it("negations, numbers and offices are seen in both languages", () => {
    const kinds = (text: string, language: string) => heavyWordsOf(text, language).map((word) => word.kind).join(" ");
    expect(kinds("isn't the judge 5 years late? Never two.", "en")).toBe("NEGATION OFFICE NUMBER NEGATION NUMBER");
    expect(kinds("Nu, ministrul n-a venit de două ori în 5 ani", "ro")).toBe("NEGATION OFFICE NEGATION NUMBER NUMBER");
  });
  it("words split at apostrophes and hyphens, and a name's word is itself when bent", () => {
    expect(wordsOf("l'Ana n-a", "fr").map((word) => word.fold)).toEqual(["l", "ana", "n", "a"]);
    expect(sameWord("anei", "ana", "ro")).toBe(true);
    expect(sameWord("popa", "pop", "ro")).toBe(false);
    expect(sameWord("12", "1", "ro")).toBe(false);
  });
});
