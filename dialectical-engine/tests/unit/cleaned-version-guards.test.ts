import { describe, expect, it, vi } from "vitest";
import {
  CLEAN_KINDS, CLEAN_LIMITS, STAND_IN_LANGUAGES, STAND_IN_ROLES, THIN_STAND_INS, cleanPageOf, cleanRoleOf, detailHitsOf, detailsAcrossTexts, editedTextOf, holdsDetail, isPersonRole, joinedDetails, pageWordsOf,
  quotationsOf, spanProblem, standInsOf, type CleanDetail, type CleanText, type StandInRole
} from "@debateai/judgement";
import { PUBLICATION_PART_KINDS } from "@debateai/contract";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { CHECKED_TEXT_PATHS, extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { ADDRESS_WORDS, AND_OR_WORDS, ARTICLES, CONTACT_WORDS, KIN_WORDS, OFFICE_HOLDERS, PLACE_LINKS, POSSESSIVES, QUESTION_OPENERS, STREET_WORDS, TITLE_WORDS } from "../../packages/judgement/src/cleaned-version-stand-ins.js";
import { BEFORE_A_DAY, BEFORE_A_MONTH, COMMON_FIRST_NAMES, DONE_TO_A_PERSON, GERMAN_NOUNS_BEFORE_A_NAME, IN_A_PLACE, NAMES_IN_ING, NAMES_THAT_ARE_WORDS, OPENING_WORDS_ACT, ROMANIAN_WHO_ACTS, SENTENCE_OPENERS, WHO_DOES_IT } from "../../packages/judgement/src/cleaned-version-name-words.js";
import { correctedPiece } from "../../apps/api/src/public-tree.js";
import { foldWord, heavyWordsOf, sameWord, wordsOf } from "../../packages/judgement/src/cleaned-version-words.js";
import { withItsCapitals } from "../../packages/judgement/src/cleaned-version-guards.js";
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
  const boss = detail(["Ana Pop"], "MANAGER");
  const LANDLORD = detail(["Ana Pop"], "LANDLORD");
  const NEXT_DOOR = detail(["Ana Pop"], "NEIGHBOUR");
  it.each([
    ["en", "words that open the sentence", "My sister Ana Pop pays.", ANA, "My sister pays."],
    ["en", "words that open a question", "Should my sister Ana Pop, who works, sue?", ANA, "Should my sister, who works, sue?"],
    ["en", "their own role, in a question", "Can my tenant Ana Pop refuse?", ANA, "Can my tenant refuse?"],
    ["en", "set apart by commas", "The landlord, Ana Pop, should pay.", LANDLORD, "The landlord should pay."],
    ["en", "the same, inside a sentence", "I told the landlord, Ana Pop, who left.", LANDLORD, "I told the landlord, who left."],
    ["en", "somebody of something", "The manager of our block, Ana Pop, should resign.", boss, "The manager of our block should resign."],
    ["en", "in brackets", "The landlord (Ana Pop) left.", LANDLORD, "The landlord left."],
    ["en", "at the end of a sentence", "I asked my tenant, Ana Pop. She agreed.", ANA, "I asked my tenant. She agreed."],
    ["ro", "between commas", "Sora mea, Ana Pop, care lucrează, a plătit.", ANA, "Sora mea, care lucrează, a plătit."],
    ["ro", "between commas, before să", "E corect ca administratorul blocului nostru, Ana Pop, să plece?", boss, "E corect ca administratorul blocului nostru să plece?"],
    ["ro", "words that open the sentence", "Vecina noastră Ana Pop a plătit.", NEXT_DOOR, "Vecina noastră a plătit."],
    ["ro", "a bent word, between commas", "Surorii mele, Ana Pop, i-au furat banii.", ANA, "Surorii mele i-au furat banii."],
    ["uk", "between commas", "Моя сестра, Ana Pop, заплатила.", ANA, "Моя сестра, заплатила."], ["ru", "in brackets", "Моя сестра (Ana Pop) заплатила.", ANA, "Моя сестра заплатила."], ["pl", "between commas", "Siostra, Ana Pop, zapłaciła.", ANA, "Siostra, zapłaciła."],
    ["fr", "words that open the sentence", "Ma sœur Ana Pop a payé.", ANA, "Ma sœur a payé."], ["pt", "the same, with an article", "A minha irmã Ana Pop pagou.", ANA, "A minha irmã pagou."], ["de", "the same", "Meine Schwester Ana Pop hat bezahlt.", ANA, "Meine Schwester hat bezahlt."],
    ["de", "between commas", "Meine Schwester, Ana Pop, hat bezahlt.", ANA, "Meine Schwester hat bezahlt."]
  ] as const)("in %s, only for who the words before it name: %s", (language, _what, text, one, after) => { expect(became(text, [["Ana Pop", one, 0]], language)).toBe(after); });
  it.each([
    ["en", "She told the landlord Ana Pop stole the money.", LANDLORD], ["en", "When she met the landlord Ana Pop cried.", LANDLORD], ["en", "With the help of the neighbour, Ana Pop stole the bike.", NEXT_DOOR],
    ["en", "Unlike my sister, Ana Pop never paid.", ANA], ["en", "The clinic told my sister Ana Pop has cancer.", ANA], ["en", "The landlord, Ana Pop, and Eva left the flat.", LANDLORD], ["en", "The neighbour, Ana Pop, not Dan, paid.", NEXT_DOOR],
    ["en", "The neighbour, Ana Pop, not Dan or his brother, paid.", NEXT_DOOR], ["en", "The neighbour, Ana Pop, or Dan paid.", NEXT_DOOR], ["en", "The neighbour, Ana Pop, my brother and Dan paid.", NEXT_DOOR], ["en", "The neighbour, Ana Pop, the tenant and Dan paid.", NEXT_DOOR], ["en", "The neighbour, Ana Pop, Dan and Eva paid.", NEXT_DOOR],
    ["en", "Eva, the landlord, Ana Pop, who paid, left.", LANDLORD], ["en", "Unlike my sister, Ana Pop, however, never paid.", ANA], ["ro", "Spre deosebire de sora mea, Ana Pop, însă, a plătit.", ANA],
    // The landlord is somebody else than the tenant Ana Pop.
    ["en", "The landlord, Ana Pop, who paid, left.", ANA], ["en", "The landlord (Ana Pop) left.", ANA], ["en", "The other one (Ana Pop) left.", ANA],
    ["en", "Ana Pop hit him in the hall.", ANA], ["en", "He hit Ana Pop in the hall.", ANA], ["en", "Dan and Ana Pop left.", ANA], ["en", "He said that Ana Pop, his boss, left.", ANA], ["en", "Dan, Ana Pop, and Eva left.", ANA],
    ["ro", "I-a spus proprietarului Ana Pop a furat banii.", LANDLORD], ["ro", "Cu ajutorul vecinei, Ana Pop a furat bicicleta.", NEXT_DOOR], ["ro", "Proprietara, Ana Pop, și Eva au plecat.", LANDLORD], ["ro", "Vecina, Ana Pop, nu Dan, a plătit.", NEXT_DOOR],
    // The one who acted, after a bent word for the one it was done to.
    ["ro", "Surorii mele Ana Pop i-a furat banii.", ANA], ["ro", "Fratelui meu Ana Pop i-a dat o palmă.", ANA], ["ro", "Vecinei Ana Pop i-a spart geamul.", NEXT_DOOR], ["uk", "Мою сестру Ana Pop вдарила.", ANA], ["uk", "Сестрі Ana Pop збрехала.", ANA], ["ru", "Мою сестру Ana Pop ударила.", ANA],
    ["pl", "Siostrę Ana Pop uderzyła.", ANA], ["pt", "À minha irmã Ana Pop roubou o dinheiro.", ANA], ["es", "A mi hermana Ana Pop le robó.", ANA],
    // Here code cannot tell the form of the word, so it is never left without a comma.
    ["uk", "Моя сестра Ana Pop заплатила.", ANA], ["pl", "Siostra Ana Pop zapłaciła.", ANA], ["id", "Kakak saya Ana Pop pergi.", ANA],
    ["ro", "Spre deosebire de sora mea, Ana Pop nu a plătit.", ANA], ["ro", "Clinica i-a spus surorii mele Ana Pop are cancer.", ANA],
    // How this language goes on with a list is not known to code.
    ["he", "השכן, Ana Pop, x", NEXT_DOOR]
  ] as const)("in %s, never where somebody would be lost: %s", (language, text, one) => { expect(became(text, [["Ana Pop", one, 0]], language)).toBe("MAY_NOT_BE_EMPTY"); });
  it("somebody lost is counted, also when the rule on what may go lets it through", async () => {
    vi.resetModules();
    vi.doMock("../../packages/judgement/src/cleaned-version-words.js", async (original) => ({ ...await original<object>(), opensAsWhoActs: () => true }));
    try {
      const loose = await import("../../packages/judgement/src/cleaned-version-guards.js");
      const without = (text: string, language: string): string => { const result = loose.editedTextOf(text, [{ words: "Ana Pop", detail: ANA, form: 0 }], [ANA], language, PAGE_WORDS); return result.ok ? result.text : result.problem; };
      for (const [language, text] of [["ro", "Surorii mele Ana Pop i-a furat banii."], ["ro", "Fratelui meu Ana Pop i-a dat o palmă."], ["uk", "Мою сестру Ana Pop вдарила."], ["ru", "Мою сестру Ana Pop ударила."], ["pl", "Siostrę Ana Pop uderzyła."]] as const) expect(without(text, language), text).toBe("PEOPLE_CHANGED");
      expect(without("Sora mea Ana Pop a plătit.", "ro")).toBe("Sora mea a plătit.");
    } finally { vi.doUnmock("../../packages/judgement/src/cleaned-version-words.js"); vi.resetModules(); }
  });
  it("a stand-in in the same places keeps everybody", () => {
    expect(became("She told the landlord Ana Pop stole the money.", [["Ana Pop", ANA, 1]])).toBe("She told the landlord the tenant stole the money.");
    expect(became("The landlord, Ana Pop, and Eva left the flat.", [["Ana Pop", ANA, 1]])).toBe("The landlord, the tenant, and Eva left the flat.");
    expect(became("Proprietara, Ana Pop, și Eva au plecat.", [["Ana Pop", ANA, 1]], "ro")).toBe("Proprietara, chiriașa, și Eva au plecat.");
  });
  it("one that goes may not make the next name one with the words before", () => {
    // Before: the sister Ana Pop, and Eva Lup who lied. After: the sister would be the neighbour who lied.
    expect(became("My sister Ana Pop, Eva Lup, who lied, left.", [["Ana Pop", ANA, 0], ["Eva Lup", EVA, 1]])).toBe("PEOPLE_CHANGED");
    expect(became("Sora mea Ana Pop, Eva Lup, care a mințit, au plecat.", [["Ana Pop", ANA, 0], ["Eva Lup", EVA, 1]], "ro")).toBe("PEOPLE_CHANGED");
  });
  it("as many people as before, on many sentences about two or three of them", () => {
    let seed = 7;
    const pick = <T>(of: readonly T[]): T => { seed = (seed * 48271) % 2147483647; return of[seed % of.length]!; };
    const people = { en: [["Ana Pop", "TENANT", "the tenant"], ["Eva Lup", "NEIGHBOUR", "the neighbour"], ["Ion Lunca", "LANDLORD", "the landlord"]], ro: [["Ana Pop", "TENANT", "chiriașa"], ["Eva Lup", "NEIGHBOUR", "vecina"], ["Ion Lunca", "LANDLORD", "proprietara"]] } as const;
    /** `N`: a name; `R`: the words of its own role; `S`: a relation. The number: how many people the sentence is about. */
    const shapes = { en: [["N left.", 1], ["R, N, who paid, left.", 1], ["R, N, and N left.", 2], ["R and N left.", 2], ["He told R N lied.", 2], ["With the help of R, N paid.", 2], ["My sister N left.", 1], ["My sister, N, and N left.", 3], ["N, N and N left.", 3], ["R (N) met N.", 2]],
      ro: [["N a plecat.", 1], ["R, N, care a plătit, a plecat.", 1], ["R, N, și N au plecat.", 3], ["Cu ajutorul lor, R, N a plătit.", 2], ["Sora mea N a plecat.", 1], ["N, N și N au plecat.", 3], ["R (N) s-a certat cu N.", 2]] } as const;
    const made = new Map<string, number>();
    for (let round = 0; round < 3000; round++) {
      const language = pick(["en", "ro"] as const);
      const [shape] = pick<readonly [string, number]>(shapes[language]);
      const names = people[language].map((one) => one).toSorted(() => pick([-1, 1]));
      let next = 0;
      const first = names[0]!;
      const text = shape.replace("R", pick([first, names[2]!])[2]).replace(/N/gu, () => names[next++]![0]).replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
      const asked = names.slice(0, next).map(([name, role], at) => [name, detail([name], role, `d${String(at)}`), pick([0, 1])] as const);
      const result = edited(text, asked, language);
      made.set(result.ok ? "MADE" : result.problem, (made.get(result.ok ? "MADE" : result.problem) ?? 0) + 1);
      if (!result.ok) continue;
      // Who is in a sentence: the people its names and role words stand for. Counted from the words alone, by a list of its own.
      const whoIn = (of: string): string[] => {
        const found = names.filter(([name, , role]) => of.includes(name) || of.toLowerCase().includes(role)).map(([name]) => name);
        return found.toSorted();
      };
      const lost = asked.filter(([, , form]) => form === 0);
      expect(whoIn(result.text), `${text} -> ${result.text}`).toEqual(whoIn(text).filter((name) => !lost.some(([gone]) => gone === name) || !/(?:My sister|Sora mea)/u.test(text)));
      for (const [, one] of lost) expect(/My sister|Sora mea/u.test(text) || result.text.toLowerCase().includes(people[language].find((person) => person[1] === one.role)![2]), `${text} -> ${result.text}`).toBe(true);
    }
    expect(made.get("MADE")).toBeGreaterThan(700);
    expect(made.get("MAY_NOT_BE_EMPTY")).toBeGreaterThan(300);
  });
});

describe("the first word of a sentence", () => {
  const [en, ro, fr] = [detail(["Ion Popescu"], "LANDLORD"), detail(["Ana Popescu"]), detail(["Ana Pop"])];
  it.each([
    ["en", "Did Popescu lie?", en, 1, "Did the landlord lie?"], ["en", "If Popescu pays, stop.", en, 1, "If the landlord pays, stop."], ["en", "It is late. Yesterday Popescu paid.", en, 1, "It is late. Yesterday the landlord paid."],
    ["en", "“Did Popescu lie?”", en, 1, "“Did the landlord lie?”"], ["ro", "Dacă Popescu pleacă, plătim.", ro, 1, "Dacă chiriașa pleacă, plătim."], ["ro", "Contractul Popescu este vechi.", ro, 2, "Contractul chiriașei este vechi."],
    ["fr", "Selon Pop, c'est faux.", fr, 1, null], ["en", "In March Popescu paid, in May Popescu stopped.", en, 1, "In March the landlord paid, in May the landlord stopped."], ["en", "She says that last Monday Popescu paid.", en, 1, "She says that last Monday the landlord paid."],
    // June may be somebody's first name.
    ["en", "We told June Popescu.", en, 1, "NAMES_NO_DETAIL"]
  ] as const)("is no first name of somebody's (%s): %s", (language, text, one, form, after) => {
    expect(became(text, [[one.forms[0]!.split(" ")[1]!, one, form]], language)).toBe(after ?? text.replace("Pop", standInsOf("fr").TENANT![0]!));
  });
  it("is one where another text of the page shows it as a name", () => {
    const page = pageWordsOf(["The minister, Radu Pop, signed it."], "en");
    const made = editedTextOf("Radu Pop left.", [{ words: "Pop", detail: ANA, form: 1 }], [ANA], "en", page);
    expect(made).toEqual({ ok: false, problem: "NAMES_NO_DETAIL" });
    const twoSurnames = detail(["Ana Pop Lunca"]);
    expect(editedTextOf("Radu Pop-Lunca left.", [{ words: "Lunca", detail: twoSurnames, form: 1 }], [twoSurnames], "en", page).ok).toBe(false);
  });
});

describe("a part of a name beside a surname", () => {
  const surname = detail(["Popescu"], "LANDLORD");
  const left = (language: string, text: string, words = "Popescu", one = surname): string => became(text, [[words, one, 1]], language);
  it.each([
    ["en", "Radu Popescu left."], ["en", "It is over. Radu Popescu's flat is cold."], ["en", "“Radu Popescu left.”"], ["en", "Dr. Radu Popescu left."], ["en", "R. Popescu left."], ["en", "R Popescu left."], ["en", "Then R. Popescu left."], ["en", "A.P. Popescu left."],
    ["en", "Radu P. Popescu left."], ["en", "Popescu R. left."], ["en", "Radu van Popescu left."], ["en", "Then Radu “Rica” Popescu left."], ["en", "Ana-Maria Popescu left."], ["en", "RADU POPESCU LEFT"],
    // A name that is also a word, a month or a day.
    ["en", "Will Popescu paid."], ["en", "Irving Popescu paid."], ["en", "June Popescu left."], ["en", "The flat of April Popescu is cold."], ["en", "Jan Popescu left."], ["pl", "Maja Popescu wyszła."], ["it", "Domenica Popescu ha pagato."], ["sv", "Hans Popescu gick."],
    ["ro", "Radu Popescu a plecat."], ["ro", "Gh. Popescu a plecat."],
    // In German every noun has a capital, so it is asked of every one, also after an article.
    ["de", "Er kennt Radu Popescu gut."], ["de", "Radu Popescu ging."], ["de", "Er kennt den Radu Popescu gut."], ["de", "Dann kam R. Popescu."],
    // No list of first words: any of them counts as a name.
    ["cs", "Radu Popescu odešel."], ["cs", "Včera Popescu odešel."]
  ] as const)("is never left (%s): %s", (language, text) => { expect(left(language, text, text.includes("POPESCU") ? "POPESCU" : "Popescu")).toBe("ANOTHER_DETAIL"); });
  it("nor where the page writes the first name small, or the name was typed without capitals", () => {
    const page = pageWordsOf(["Leave a mark and pay the rent."], "en");
    const put = (text: string, words: string) => editedTextOf(text, [{ words, detail: detail([words]), form: 1 }], [detail([words])], "en", page);
    expect(put("Mark Popescu left.", "Popescu")).toEqual({ ok: false, problem: "ANOTHER_DETAIL" });
    expect(put("Rent Popescu a room.", "Popescu").ok).toBe(true);
    expect(put("should radu popescu pay?", "popescu")).toEqual({ ok: false, problem: "ANOTHER_DETAIL" });
    expect(put("should popescu pay?", "popescu").ok).toBe(true);
  });
  it("nor a third name before two that were copied", () => {
    const [ion, maria] = [detail(["Ion Popescu"]), detail(["Maria Popescu"])];
    expect(left("en", "Radu Ion Popescu left.", "Ion Popescu", ion)).toBe("ANOTHER_DETAIL");
    expect(left("en", "The flat of Radu Ion Popescu is cold.", "Ion Popescu", ion)).toBe("ANOTHER_DETAIL");
    expect(left("cs", "Ana-Maria Popescu odešla.", "Maria Popescu", maria)).toBe("ANOTHER_DETAIL");
    expect(left("en", "In Exampleford Ion Popescu paid.", "Ion Popescu", ion)).toBe("In Exampleford the tenant paid.");
    // The name before is another person's, and goes too.
    expect(became("Then he told Dan Ana Pop lied.", [["Ana Pop", ANA, 1], ["Dan", DAN, 1]])).toBe("Then he told the colleague the tenant lied.");
    expect(became("Poziția Anei Pop este bună.", [["Anei Pop", detail(["Ana Pop", "Anei Pop"]), 2]], "ro")).toBe("Poziția chiriașei este bună.");
  });
  it.each([
    ["en", "Will Popescu pay?"], ["en", "Knowing Popescu, he left."], ["en", "On 5 May Popescu paid."], ["en", "Am I Popescu's tenant?"], ["en", "When Should Popescu Pay The Rent"],
    ["de", "Hat Popescu gelogen?"], ["de", "Gestern ging Popescu weg."], ["de", "Er kennt den Fachanwalt Popescu gut."], ["de", "Der Mieter Popescu ging."], ["de", "Will Popescu zahlen?"],
    ["es", "Según Popescu, no."], ["it", "Secondo Popescu, no."], ["pt", "Segundo Popescu, não."], ["nl", "Volgens Popescu niet."], ["sv", "Enligt Popescu inte."], ["da", "Ifølge Popescu ikke."], ["pl", "Według Popescu nie."], ["uk", "Чи Popescu заплатив?"], ["ru", "Вчера Popescu ушел."], ["id", "Menurut Popescu, tidak."], ["vi", "Theo Popescu, sai."]
  ] as const)("a word that is no name stays, and only the surname goes (%s): %s", (language, text) => { expect(left(language, text)).toBe(text.replace("Popescu", standInsOf(language).LANDLORD![0]!)); });
  /** With the page's own words beside it. */
  const beside = (language: string, text: string, elsewhere: readonly string[] = [], words = "Popescu"): string => {
    const one = detail([words], "LANDLORD");
    const made = editedTextOf(text, [{ words, detail: one, form: 1 }], [one], language, pageWordsOf([text, ...elsewhere], language));
    return made.ok ? made.text : made.problem;
  };
  it.each([
    ["ro", "Popescu Radu a plecat."], ["ro", "Ieri Popescu Radu a plecat."], ["en", "Popescu Radu paid."], ["en", "Then Popescu Radu paid."], ["en", "He met Popescu-Radu there."], ["en", "Paid by Popescu R."], ["en", "Popescu A. left."], ["ro", "Popescu Gh. a plecat."], ["ro", "Popescu Radu nu a dat"], ["ro", "Popescu Radu e din Exemplești."], ["ro", "Contractul lui Popescu Radu este scris."], ["en", "Then Radu Popescu Radu left."],
    ["hu", "Popescu Anna elment."], ["hu", "Tegnap Popescu Anna elment."], ["pl", "Popescu Anna zapłaciła."], ["es", "Popescu Julio pagó."], ["fr", "Popescu Anna a payé."], ["cs", "Popescu Radu odešel."], ["uk", "Popescu Радо заплатив."],
    // In German a verb follows whoever opens the sentence, never a noun.
    ["de", "Popescu Radu zahlte."], ["de", "Er sagt es. Popescu Radu zahlte."], ["de", "Popescu Radu ist weg."], ["de", "Gestern ging Popescu R. weg."], ["de", "Gestern ging Popescu Julia weg."], ["de", "Hat Popescu Radu bezahlt?"], ["de", "Wenn Popescu Eva zahlt, ist es gut."], ["en", "Should Popescu Radu Pay The Rent"]
  ] as const)("a first name after the surname is part of the name (%s): %s", (language, text) => { expect(beside(language, text)).toBe("ANOTHER_DETAIL"); });
  it("and so where only another text of the page shows it", () => {
    const shown = ["Dann hat Radomir Popescu bezahlt."];
    expect(beside("de", "Gestern ging Popescu Radomir weg.")).toBe(`Gestern ging ${standInsOf("de").LANDLORD![0]!} Radomir weg.`);
    expect(beside("de", "Gestern ging Popescu Radomir weg.", shown)).toBe("ANOTHER_DETAIL");
    expect(beside("en", "Popescu, Radu left.")).toBe("The landlord, Radu left.");
    expect(beside("en", "Popescu, Radu left.", ["Then Radu Popescu paid."])).toBe("ANOTHER_DETAIL");
    expect(beside("en", "POPESCU RADOMIR PAID", [], "POPESCU")).not.toBe("ANOTHER_DETAIL");
    expect(beside("en", "POPESCU RADOMIR PAID", ["Then Radomir Popescu paid."], "POPESCU")).toBe("ANOTHER_DETAIL");
    expect(beside("en", "should popescu radomir pay?", ["Then Radomir Popescu paid."], "popescu")).toBe("ANOTHER_DETAIL");
  });
  it.each([
    ["en", "Did Popescu lie?"], ["en", "He gave Popescu 300 euros."], ["en", "I met Popescu. Then he left."], ["en", "I met Popescu\nThen he left."], ["en", "I met Popescu (Radu came later)."], ["en", "Popescu June 5 came."], ["en", "Popescu May 2024 rent is late."], ["en", "Was Popescu I think wrong?"],
    ["en", "Should Popescu Pay The Rent"], ["en", "Should Popescu Repay the Rent?"], ["en", "The rent Popescu Rent pays."], ["en", "Since June Popescu paid."], ["en", "On Sunday Popescu paid."], ["en", "In July Popescu paid."],
    ["ro", "Dacă Popescu pleacă, plătim."], ["fr", "Est-ce que Popescu ment ?"], ["de", "Hat Popescu Geld?"], ["de", "Gestern gab Popescu Geld zurück."], ["de", "Dem Anwalt Popescu glaube ich."], ["de", "Am Ende war Popescu August 2024 weg."]
  ] as const)("another word after a surname stays, and only the surname goes (%s): %s", (language, text) => {
    const put = standInsOf(language).LANDLORD![0]!;
    expect(beside(language, text)).toBe(text.replace("Popescu", text.startsWith("Popescu") ? put.replace(/^./u, (letter) => letter.toUpperCase()) : put));
  });
  it("the next name is another person's, who goes too", () => { expect(became("He told Popescu Eva Lup lied.", [["Popescu", surname, 1], ["Eva Lup", EVA, 1]])).toBe("He told the landlord the neighbour lied."); });
  /** Months, days and other words that are first names as well. */
  const NAMES = { en: "May June July January April August Sunday Friday", ro: "August Marin", es: "Julio Abril Domingo Julia Junio", it: "Mia Nella Domenica Aprile Marzo Sabato", pt: "Abril Junho Julho Domingo", fr: "Avril Mai Janvier", de: "August Juni Juli April Mai Julia",
    nl: "Juni Mei Augustus April", sv: "Maj Hans April", da: "Maj Hans Juni", pl: "Maja August", ru: "Май Август Марта", uk: "Марта", id: "Juli Agustus Januari Jumat", vi: "Nam Thu", tr: "Eylül Nisan Ekim Kasım Haziran Mayıs Cuma", fi: "Helmi Touko", el: "Κυριακή Παρασκευή", bg: "Неделя", sl: "Julij Avgust", lv: "Jūlijs Maija", et: "Juuli", lt: "Liepa", sk: "Július" };
  it.each(Object.entries(NAMES))("a month or a day that is a first name stays a name, before a surname and after it (%s): %s", (language, names) => {
    for (const name of names.split(" ")) for (const text of [`${name} Popescu 300.`, `Popescu ${name} 300.`, `Xa xo ${name} Popescu xu.`, `Xa xo Popescu ${name} xu.`]) expect(beside(language, text), text).toBe("ANOTHER_DETAIL");
  });
  it("nor does the last word of the sentence before", () => { expect(left("en", "He paid Eva. Popescu left.")).toBe("He paid Eva. The landlord left."); });
  it("a sentence's first word copied with the surname is refused: it would be lost", () => { expect(left("en", "Did Popescu lie?", "Did Popescu")).toBe("HOLDS_OTHER_WORDS"); });
  it("the lists are the ones that were read by a person", () => {
    expect(createHash("sha256").update(JSON.stringify([SENTENCE_OPENERS, GERMAN_NOUNS_BEFORE_A_NAME, NAMES_THAT_ARE_WORDS, NAMES_IN_ING, IN_A_PLACE, ROMANIAN_WHO_ACTS, OPENING_WORDS_ACT, BEFORE_A_MONTH, BEFORE_A_DAY, DONE_TO_A_PERSON, WHO_DOES_IT, COMMON_FIRST_NAMES])).digest("hex").slice(0, 16)).toBe("ad9da2c9027de195");
    // A name in the list of a sentence's first words would stay on the page.
    const common = "Ana Maria Ion Radu Dan Eva Anna Peter Paul Max Mark Vera Rosa Jan Hans Marta Olga Ivan Pedro Luis Marco Luca Sara Emma Nina Lena Otto Karl Kai Per Ola Nils Sven Lars Lotte Daan Jeroen Олена Іван Марія Анна Мария Сергей".split(" ").map(foldWord);
    for (const [language, line] of Object.entries(SENTENCE_OPENERS)) expect(line.split(" ").map(foldWord).filter((word) => common.includes(word)), language).toEqual(language === "it" ? ["per"] : []);
  });
});
describe("a question typed without capitals", () => {
  const ASKED = "should i sue ana pop now?";
  const PAGE = pageWordsOf([ASKED, "Then Ana Pop paid the rent.", "The rent is late."], "en");
  it("does not make a name an ordinary word, and the words of the other texts still are", () => {
    expect(["ana", "pop", "sue"].filter((word) => PAGE.ordinary.has(word))).toEqual([]);
    expect(PAGE.ordinary.has("rent")).toBe(true);
    expect(PAGE.names.has("ana")).toBe(true);
    expect(spanProblem("Ana Pop", "en", PAGE.ordinary, false)).toBeNull();
    // One name typed small in a sentence that has capitals, and "i" for "I".
    expect([...pageWordsOf(["Should we sue ana pop now?", "Then Ana Pop paid."], "en").ordinary].filter((word) => ["ana", "pop"].includes(word))).toEqual([]);
    expect(pageWordsOf(["Hello, should i sue ene now?"], "en").ordinary.has("ene")).toBe(false);
    expect(pageWordsOf(["Then popescu paid."], "en").ordinary.has("popescu")).toBe(true);
  });
  it("a name in it is taken as the page writes it, or as two words that no list knows", () => {
    expect(withItsCapitals("ana pop", true, PAGE, "en")).toBe("Ana Pop");
    expect(withItsCapitals("radu quillon", true, PAGE, "en")).toBe("Radu Quillon");
    expect(withItsCapitals("mr quillon", true, PAGE, "en")).toBe("Mr Quillon");
    for (const words of ["evict quillon", "the quillon", "quillon paid rent", "rent quillon", "should quillon", "my quillon", "bad landlord", "quillon", "Radu quillon"]) expect(withItsCapitals(words, true, PAGE, "en"), words).toBeNull();
    expect(withItsCapitals("ana pop", false, PAGE, "en")).toBe("Ana Pop");
    expect(withItsCapitals("ana pop", true, pageWordsOf(["Then Ana Pop paid the rent."], "cs"), "cs")).toBe("Ana Pop");
    // In a text that has capitals only the page can tell, and in a language without a list of first words nothing else can.
    expect(withItsCapitals("radu quillon", false, PAGE, "en")).toBeNull();
    expect(withItsCapitals("radu quillon", true, PAGE, "cs")).toBeNull();
  });
  it("the surname alone is found in it, and a short label is no sentence", () => {
    const found = (text: string, language = "en") => detailHitsOf(text, [ANA], language, PAGE).map((hit) => hit.sure);
    expect(found("should i evict pop now?")).toEqual([true]);
    expect(found("pop music")).toEqual([]);
    expect(detailHitsOf("should i pay the rent now?", [detail(["Ana Rent"])], "en", PAGE).filter((hit) => hit.sure)).toEqual([]);
  });
  it("and goes, also after a word for what is done to somebody", () => {
    const put = (text: string, words: string) => { const made = editedTextOf(text, [{ words, detail: ANA, form: 1 }], [ANA], "en", PAGE); return made.ok ? made.text : made.problem; };
    expect(put(ASKED, "ana pop")).toBe("should i sue the tenant now?");
    expect(put("should i sue pop now?", "pop")).toBe("should i sue the tenant now?");
    expect(put("should i evict pop now?", "pop")).toBe("should i evict the tenant now?");
    expect(put("should radu pop pay?", "pop")).toBe("ANOTHER_DETAIL");
    // Initials typed small.
    expect(put("should radu m. pop pay?", "pop")).toBe("ANOTHER_DETAIL");
    expect(put("should pop r. pay the rent?", "pop")).toBe("ANOTHER_DETAIL");
    expect(put("Ask plan b. Pop pays.", "Pop")).toBe("Ask plan b. The tenant pays.");
    // Sue is a first name too: nobody does it here.
    expect(put("should sue pop pay?", "pop")).toBe("ANOTHER_DETAIL");
  });
});
describe("initials before a surname", () => {
  it.each([["en", "A"], ["en", "I"], ["en", "R"], ["ro", "A"], ["ro", "E"], ["ro", "I"], ["ro", "O"], ["it", "E"], ["es", "Y"]] as const)("are no word, also where the page writes the letter small (%s): %s.", (language, letter) => {
    const page = pageWordsOf([`Then ${letter.toLowerCase()} came.`, "I pay a fee."], language);
    expect(spanProblem(`${letter}. Oakhollow`, language, page.ordinary, false)).toBeNull();
  });
  it("without the full stop the letter is a word", () => { expect(spanProblem("I Oakhollow", "en", pageWordsOf(["Then i came late, and she paid."], "en").ordinary, false)).toBe("HOLDS_OTHER_WORDS"); });
});
describe("a figure that is what the debate says", () => {
  const NUMBER = detail(["0722 123 456"], "NUMBER");
  const STREET = detail(["Elm Street"], "ADDRESS");
  const change = (text: string, words: string, one: CleanDetail, language = "en") => became(text, [[words, { ...one, forms: [...one.forms, words] }, 1]], language);
  it.each([
    ["The lease ended on 12.03.2021 and she left.", "12.03.2021", NUMBER, "HOLDS_A_DATE"], ["Ana Pop, 12.03.2021, signed the lease.", "Ana Pop, 12.03.2021", ANA, "HOLDS_A_DATE"], ["In 2019-2021 the rent rose.", "2019-2021", NUMBER, "HOLDS_A_DATE"],
    ["The council spent 100000 on it.", "100000", NUMBER, "HOLDS_A_NUMBER"], ["Elm Street 5000 euros were paid.", "Elm Street 5000", STREET, "HOLDS_A_NUMBER"], ["On Elm Street 50 euros were paid.", "Elm Street 50", STREET, "HOLDS_AN_AMOUNT"],
    ["On Elm Street 50 people met.", "Elm Street 50", STREET, "HOLDS_A_NUMBER"], ["On Elm Street 5 of them met.", "Elm Street 5", STREET, "HOLDS_A_NUMBER"], ["He owns 5 Elm Street flats.", "5 Elm Street", STREET, "HOLDS_A_NUMBER"], ["On Elm Street 5 hundred met.", "Elm Street 5", STREET, "HOLDS_A_NUMBER"],
    ["In Elm Street 5 March was cold.", "Elm Street 5", STREET, "HOLDS_A_DATE"], ["He paid $5 Elm Street prices.", "5 Elm Street", STREET, "HOLDS_AN_AMOUNT"],
    ["In 2021 Elm Street flooded.", "2021 Elm Street", STREET, "HOLDS_A_DATE"], ["The debt is 100.000 now.", "100", NUMBER, "HOLDS_A_NUMBER"], ["He lives at Elm Street 5-7.", "Elm Street 5", STREET, "HOLDS_A_NUMBER"], ["Call 0722 123 456 7.", "0722 123 456", NUMBER, "HOLDS_A_NUMBER"]
  ] as const)("stays, and the place is the person's: %s", (text, words, one, code) => { expect(change(text, words, one)).toBe(code); });
  it("in Romanian, a sum with de and a number that goes on in words", () => {
    expect(change("Pe strada Lungă 50 de euro s-au plătit.", "strada Lungă 50", STREET, "ro")).toBe("HOLDS_AN_AMOUNT");
    expect(change("Pe strada Lungă 5 mii s-au plătit.", "strada Lungă 5", STREET, "ro")).toBe("HOLDS_A_NUMBER");
  });
  it.each([
    ["en", ["12.03.2021", "2021-03-12", "03041990", "31121999", "12/3/21", "3/2021", "2019/20", "20210312", "12 March 2021", "March 12, Elm Street", "Ana Pop, born 1984", "Ana Pop, 12.03.1984", "12.03.2021 - 15.04.2022", "Elm Street 10:30", "1999", "Elm Street, 1999"]],
    ["ro", ["12 martie 2021", "strada Lungă, 12 martie", "CNP 12.03.2021"]], ["de", ["12. März 2021", "Musterstraße, 3. Mai"]], ["uk", ["12 березня 2021", "вулиця Вигадана, 5 травня"]], ["ja", ["2021年3月12日"]]
  ] as const)("in %s, never a date or a year, a birth date included", (language, spans) => {
    for (const span of spans) expect([span, ["HOLDS_A_DATE", "HOLDS_OTHER_WORDS"].includes(spanProblem(span, language, new Set(), false) ?? "")]).toEqual([span, true]);
  });
  it.each(["100000", "1 000 000", "100.000", "5000000", "1.234.567.890", "612345678", "7", "45", "Ana Pop 71", "Ana Pop, 71, of Teasel Court", "71 of Elm Street", "Elm Street 100000", "Elm Street 61234", "Elm Street 5, 6123456", "Elm Street 5.000", "Elm Street 5,000", "Elm Street 5000", "phone 612 345 000", "account 100000", "Dr. Marrow 14"])("never a sum, a count, an age or a figure code cannot tell: %s", (span) => {
    expect(["HOLDS_A_NUMBER", "HOLDS_AN_AMOUNT"]).toContain(spanProblem(span, "en", new Set(), false));
  });
  it.each(["0722 123 456", "+40 722 123 456", "+1 (555) 010-4477", "(021) 555 01 02", "1990101999999", "phone 612 345 678", "tel. 555 0104", "phone 45041990", "phone 12345678", "IBAN XX49 AAAA 1B31 0075 9384 0000", "XX49AAAA1B31007593840000", "AB123456", "14 Larkspur Lane", "Elm Street 5",
    "Elm Street, 5", "14, Elm Street", "Elm Street 5, flat 12, 400001 Exampleford", "Elm Street no. 2021", "1600 Elm Avenue", "ana.pop1984@mail.example"])("a number a person is known by may go: %s", (span) => { expect(spanProblem(span, "en", new Set(), false)).toBeNull(); });
  it("a number the text names as somebody's may go without the word that names it", () => {
    const phone = detail(["612 345 678"], "PHONE");
    expect(became("Her phone number is 612 345 678 now.", [["612 345 678", phone, 1]])).toBe("Her phone number is a phone number now.");
    expect(became("Pay into account no. 12345678.", [["12345678", detail(["12345678"], "NUMBER"), 1]])).toBe("Pay into account no. a personal number.");
    expect(became("The town spent 612 345 678 now.", [["612 345 678", phone, 1]])).toBe("HOLDS_AN_AMOUNT");
    expect(became("Telefon: 612 345 678.", [["612 345 678", phone, 1]], "ro")).toBe("Telefon: un număr de telefon.");
  });
});

describe("what would be left beside a stand-in", () => {
  const EDNA = detail(["Edna Fairlop"], "PERSON");
  it.each([
    ["en", "Was Mayor Edna Fairlop right to close the bridge?", "Edna Fairlop", EDNA, "HOLDS_AN_OFFICE"], ["ro", "A greșit primarul Edna Fairlop?", "Edna Fairlop", EDNA, "HOLDS_AN_OFFICE"], ["de", "Hat Bürgermeisterin Edna Fairlop recht?", "Edna Fairlop", EDNA, "HOLDS_AN_OFFICE"],
    ["en", "Then Mrs Ana Pop left.", "Ana Pop", ANA, "TITLE_LEFT"], ["en", "Then Dr. Ana Pop left.", "Ana Pop", ANA, "TITLE_LEFT"], ["ro", "Apoi doamna Ana Pop a plecat.", "Ana Pop", ANA, "TITLE_LEFT"], ["ro", "Contractul doamnei Pop este vechi.", "Pop", ANA, "TITLE_LEFT"], ["de", "Dann ging Frau Ana Pop.", "Ana Pop", ANA, "TITLE_LEFT"],
    ["en", "We saw the Ana Pop of old.", "Ana Pop", ANA, "TWO_ARTICLES"], ["de", "Das Haus der Ana Pop ist alt.", "Ana Pop", ANA, "TWO_ARTICLES"],
    ["en", "Her tenant Ana Pop kept it.", "Ana Pop", ANA, "ROLE_TWICE"], ["en", "Her tenant, Ana Pop, who left, kept it.", "Ana Pop", ANA, "ROLE_TWICE"], ["en", "Ana Pop, the tenant, kept it.", "Ana Pop", ANA, "ROLE_TWICE"], ["ro", "Chiriașa Ana Pop a plecat.", "Ana Pop", ANA, "ROLE_TWICE"], ["en", "The other tenant and Ana Pop left.", "Ana Pop", ANA, "ROLE_TWICE"], ["en", "Then Ana Pop and the tenant left.", "Ana Pop", ANA, "ROLE_TWICE"],
    ["en", "Edna Fairlop, the mayor, closed it.", "Edna Fairlop", EDNA, "HOLDS_AN_OFFICE"], ["ro", "Edna Fairlop, primarul, l-a închis.", "Edna Fairlop", EDNA, "HOLDS_AN_OFFICE"], ["en", "Edna Fairlop, the mayor's tenant, left.", "Edna Fairlop", EDNA, "Someone, the mayor's tenant, left."]
  ] as const)("in %s: %s", (language, text, words, one, code) => { expect(became(text, [[words, one, 1]], language)).toBe(code); });
  it("a body, a verb and a wife are neither an office nor a title", () => {
    expect(became("She told the court Ana Pop lied.", [["Ana Pop", ANA, 1]])).toBe("She told the court the tenant lied.");
    expect(became("Then I miss Ana Pop.", [["Ana Pop", ANA, 1]])).toBe("Then I miss the tenant.");
    expect(became("Dann kam meine Frau Ana Pop.", [["Ana Pop", ANA, 1]], "de")).toBe("Dann kam meine Frau die Mieterin.");
    expect(became("Then Mrs Ana Pop left.", [["Mrs Ana Pop", ANA, 1]])).toBe("Then the tenant left.");
  });
});

describe("what an AI could try", () => {
  it.each([
    ["another person's stand-in", "Dan says Ana Pop stole the money.", [["Ana Pop", DAN, 1]], "NAMES_NO_DETAIL"],
    ["one of two people with one surname for the other", "Then Ana Pop hit Dan Pop.", [["Ana Pop", detail(["Dan Pop"], "NEIGHBOUR", "d2"), 1], ["Dan Pop", ANA, 1]], "ANOTHER_DETAIL"],
    ["words that are no detail", "The landlord cheated Ana Pop.", [["landlord", ANA, 1]], "HOLDS_OTHER_WORDS"],
    ["a name that is no detail", "Edna Fairlop met Ana Pop.", [["Edna Fairlop", ANA, 1]], "NAMES_NO_DETAIL"],
    ["a surname beside another first name", "Then Radu Pop left.", [["Pop", ANA, 1]], "NAMES_NO_DETAIL"],
    ["a surname of two words beside another first name", "Then Radu Pop-Lunca left.", [["Lunca", detail(["Ana Lunca"]), 1]], "NAMES_NO_DETAIL"],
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
    ["Ana Pop 1,200 euros", "HOLDS_AN_AMOUNT"], ["Ana Pop EUR 5,000", "HOLDS_AN_AMOUNT"], ["Ana Pop 40%", "HOLDS_OTHER_SIGNS"], ["Ana Pop 40 percent", "HOLDS_AN_AMOUNT"], ["Ana Pop 2 years", "HOLDS_A_NUMBER"], ["Ana Pop three", "HOLDS_A_NUMBER"], ["Ana Pop 2019", "HOLDS_A_DATE"], ["Ana Pop Guilty", "HOLDS_OTHER_WORDS"], ["ANA POP LIED", "HOLDS_OTHER_WORDS"],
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

/** Each language's stand-ins, as a hash of every role and form in order. Read the whole list of a language before its line here is changed. */
const READ_STAND_INS: Readonly<Record<string, string>> = {
  en: "c0f79beba2598e23", ro: "1b8b93d2fb27869c", de: "058baa7676ee82c9", fr: "0d8d944af71964ed", es: "3e9f31e524fbfae4", it: "ee4e3ac29c810cce",
  pt: "30c7ac87dbc5e80a", nl: "b70f3fec806b0148", sv: "53d6b0480be4db09", da: "453db4db05c4af0a", uk: "e08a2faf4f558910", ru: "b9f0bc25e8257b06",
  pl: "516df1bba2dbd04a", id: "79adb0ecb3ad3a34", vi: "8ebc0808c0a803e6", zh: "84baa354952aa83e", ja: "3d9f7074c161ddea", ko: "124f752e042b061c",
  tr: "faefca92ab48ce9f", bg: "91be0c502686ceea", el: "c18e7cf48de5334b", cs: "9c2c0e038991f47b", sk: "805de322b5b79187", hr: "f8c7b68eec94813c",
  sl: "9ef5b60bf31b5c32", hu: "c43eed1e2ec3724f", lt: "23143a353e5d74f4", lv: "295da637b3bb1801", et: "392aa29ee6b8ffef", fi: "a0696d2e9f0cd25b",
  ga: "2945ae667343bf14", mt: "7dce910535760cbb", ar: "dcdbc437809084fb", he: "ac0d3ada480c4f99", hi: "1f53ca35157a5e2d"
};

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
  it("are the lists that were read by a person: a word that changes in one shows here", () => {
    const hash = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
    expect(Object.fromEntries(STAND_IN_LANGUAGES.map((language) => [language, hash(standInsOf(language))]))).toEqual(READ_STAND_INS);
    // What a detail may hold, and which words say who somebody is.
    expect(hash([ADDRESS_WORDS, STREET_WORDS, CONTACT_WORDS, TITLE_WORDS, ARTICLES, PLACE_LINKS, KIN_WORDS, POSSESSIVES, AND_OR_WORDS, QUESTION_OPENERS, OFFICE_HOLDERS])).toBe("55035999bfeab77e");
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
  it("one text changes in no more places than the limit", () => {
    const places = (count: number): string => became("Then Ana Pop left. ".repeat(count), [["Ana Pop", ANA, 1]]);
    expect(places(CLEAN_LIMITS.placesMax)).toBe("Then the tenant left. ".repeat(CLEAN_LIMITS.placesMax));
    expect(places(CLEAN_LIMITS.placesMax + 1)).toBe("TOO_LONG");
  });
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
  it("a role of another kind than the words is refused", () => {
    for (const [forms, role] of [[["14 Elm Street"], "TENANT"], [["Elm Street"], "PERSON"], [["0722 123 456"], "TENANT"], [["ana.pop@mail.example"], "TENANT"], [["Ana Pop"], "PHONE"], [["Ana Pop"], "NUMBER"], [["Ana Pop"], "EMAIL"]] as const) {
      expect(joinedDetails([], detail(forms, role), "en"), `${forms[0]} ${role}`).toEqual({ ok: false, problem: "ROLE_OF_ANOTHER_KIND" });
    }
    for (const [forms, role] of [[["Ana Pop of 14 Elm Street"], "TENANT"], [["Ana Pop", "ana.pop@mail.example"], "TENANT"], [["Dr. Helen Marrow of Quill Street"], "DOCTOR"], [["Exampleford"], "TOWN"], [["ana pop"], "TENANT"]] as const) {
      expect(joinedDetails([], detail(forms, role), "en").ok, `${forms[0]} ${role}`).toBe(true);
    }
  });
  it("in German, where every noun has a capital, a form that holds the name and more is none", () => {
    // Also where the AI lists the longer words as a form.
    for (const [words, after] of [["Ana Pop Betrug", "HOLDS_OTHER_WORDS"], ["Diebstahl der Ana Pop", "HOLDS_OTHER_WORDS"], ["Frau Ana Pop", "Man kennt die Mieterin gut."], ["Ana Pop, Musterstraße 5", "Man kennt die Mieterin gut."]] as const) {
      expect(became(`Man kennt ${words} gut.`, [[words, detail(["Ana Pop", words]), 1]], "de"), words).toBe(after);
    }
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
    expect(role.SOURCE.every(({ path }) => /(?:sources|builds_on)\[\]\./u.test(path))).toBe(true);
    expect(role.SOURCE).toHaveLength(CHECKED_TEXT_PATHS.filter(({ path }) => /(?:sources|builds_on)\[\]/u.test(path)).length);
    expect(role.MAY_GO.map(({ path }) => path).toSorted()).toEqual(["answer.nodes[].claim", "answer.nodes[].review.reasons[]", "answer.residual_objections[]", "branches.also_raised[]",
      "branches.paths[].outcome.what_changed[]", "contributions[].dig_paths[].points[]", "contributions[].what_changed[]", "map_view.also_raised[]", "reports[].paths[].dig.changed[]",
      "reports[].paths[].points[].text", "reports[].story.still_open[]"]);
    expect(role.STAYS.map(({ path }) => path)).toEqual(expect.arrayContaining(["question", "branches.paths[].question", "answer.summary_segments[].text", "story_short.headline"]));
    expect(CHECKED_TEXT_PATHS).toHaveLength(role.FIXED.length + role.SOURCE.length + role.MAY_GO.length + role.STAYS.length);
  });
  it("a page the thing asked for builds on is one web source, whole: none of its title, site and link is a sentence an AI may rewrite", () => {
    const page = { title: "The flat of Ana Pop", site: "paper.example", link: "https://paper.example/ana-pop" };
    const plain = { title: "Rents", site: "stats.example", link: "https://stats.example/rents" };
    const read = cleanPageOf({ end_game: { title: "A letter", builds_on: [page, plain] }, reports: [{ end_game: { title: "A letter", builds_on: [page] } }] }, CHECKED_TEXT_PATHS, "en");
    expect(read.sources.map(({ pointer, link, texts }) => ({ pointer, link, texts }))).toEqual([
      { pointer: "/end_game/builds_on/0", link: page.link, texts: page }, { pointer: "/end_game/builds_on/1", link: plain.link, texts: plain },
      { pointer: "/reports/0/end_game/builds_on/0", link: page.link, texts: page }]);
    expect(read.texts.map(({ text }) => text)).toEqual(["A letter", "A letter"]);
    for (const builds_on of [[], null]) expect(cleanPageOf({ end_game: { title: "A letter", builds_on } }, CHECKED_TEXT_PATHS, "en").sources).toEqual([]);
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
