import { describe, expect, it } from "vitest";
import {
  CLEAN_KINDS, cleanPageOf, cleanRoleOf, detailHitsOf, detailProblem, detailsAcrossTexts, editProblem, editedTextOf, holdsDetail, joinedDetails,
  type CleanDetail, type CleanDetailReason, type CleanEdit, type CleanText
} from "@debateai/judgement";
import { PUBLICATION_PART_KINDS } from "@debateai/contract";
import { CHECKED_TEXT_PATHS, extractCheckedText } from "../../apps/api/src/publication-check/material.js";
import { correctedPiece } from "../../apps/api/src/public-tree.js";
import { heavyWordsOf, sameWord, wordsOf } from "../../packages/judgement/src/cleaned-version-words.js";
import { publicReadsDebate } from "../support/publicPageReadsFixture.js";

/**
 * The guards on a cleaned version: a replacement takes a detail out or says it more generally, and does nothing else. Each case names what an
 * AI could try. Every person and place is made up.
 */
const detail = (forms: readonly string[], standIn: string, reason: CleanDetailReason = "PRIVATE_PERSON", id = "d1"): CleanDetail => ({ id, reason, forms, standIn });
const ANA = detail(["Ana Pop", "Anei Pop"], "the tenant");
const PHARMACY = detail(["the Unirea pharmacy in Cluj"], "a pharmacy", "PRIVATE_PERSON", "d2");
const EN = [ANA, PHARMACY];
const RO = [detail(["Ana Pop"], "chiriașa"), detail(["farmacia Unirea din Cluj"], "o farmacie", "PRIVATE_PERSON", "d2"), detail(["Ion Petrescu"], "administratorul", "PRIVATE_PERSON", "d3"),
  detail(["Vasile Lunca, str. Izvorului Inventat 8"], "un cunoscut", "PRIVATE_PERSON", "d4")];
const edit = (words: string, put: string): CleanEdit => ({ words, put });
const problemOf = (words: string, put: string, details = EN, language = "en") => editProblem(edit(words, put), details, language);
const surely = (text: string, details: readonly CleanDetail[], language: string): boolean => holdsDetail(text, details, language);

describe("a replacement that only takes a detail out", () => {
  it.each([
    ["the owner's own example", "my sister Ana Pop, who works at the Unirea pharmacy in Cluj", "my sister, who works in a pharmacy"],
    ["a name for its stand-in, opening a sentence", "Ana Pop has a written contract", "The tenant has a written contract"],
    ["a name gone with nothing in its place", "my sister Ana Pop says", "my sister says"],
    ["a possessive", "Ana Pop's contract", "The tenant's contract"]
  ])("passes: %s", (_what, words, put) => { expect(problemOf(words, put)).toBeNull(); });
  it.each([
    ["the owner's example", "sora mea, Ana Pop, care lucrează la farmacia Unirea din Cluj,", "sora mea, care lucrează la o farmacie,"],
    ["the genitive", "Contractul Anei Pop este scris", "Contractul chiriașei este scris"],
    ["a man's name with its article", "Decizia lui Ion Petrescu a", "Decizia administratorului a"],
    ["an address with a full stop inside", "la Vasile Lunca, str. Izvorului Inventat 8, după 3 ani", "la un cunoscut, după 3 ani"],
    ["an article bent with its noun", "farmacia Unirea din Cluj a închis", "o farmacie a închis"]
  ])("passes in Romanian: %s", (_what, words, put) => { expect(problemOf(words, put, RO, "ro")).toBeNull(); });
});

describe("a replacement that does anything else is refused, by name", () => {
  it.each([
    ["adds a not", "Ana Pop signed the contract", "The tenant not signed the contract", "NEGATION_CHANGED"],
    ["drops a not", "Ana Pop did not sign", "The tenant did sign", "NEGATION_CHANGED"],
    ["drops a contracted not", "Ana Pop didn't sign", "The tenant did sign", "NEGATION_CHANGED"],
    ["drops never", "Ana Pop never paid", "The tenant paid", "NEGATION_CHANGED"],
    ["changes a number", "Ana Pop paid 3 rents", "The tenant paid 4 rents", "NUMBER_CHANGED"],
    ["changes a number written in other digits", "Ana Pop paid 3 rents", "The tenant paid ４ rents", "NUMBER_CHANGED"],
    ["drops a number that is no detail", "Ana Pop paid 3 rents", "The tenant paid rents", "NUMBER_CHANGED"],
    ["changes a number word", "Ana Pop paid three rents", "The tenant paid two rents", "NUMBER_CHANGED"],
    ["changes a date", "Ana Pop moved on 4 March", "The tenant moved on 5 March", "NUMBER_CHANGED"],
    ["changes a month", "Ana Pop moved on 4 March", "The tenant moved on 4 April", "WORDS_LOST"],
    ["swaps two numbers", "Ana Pop owes 2 of 5 rents", "The tenant owes 5 of 2 rents", "NUMBER_CHANGED"],
    ["changes an amount's currency", "Ana Pop owes 1,200 euros", "The tenant owes 1,200 dollars", "AMOUNT_CHANGED"],
    ["changes a percentage into a number", "Ana Pop owns 40% of it", "The tenant owns 40 of it", "AMOUNT_CHANGED"],
    ["changes a public office", "Ana Pop wrote to the mayor", "The tenant wrote to the minister", "OFFICE_CHANGED"],
    ["drops a public office", "Ana Pop wrote to the court", "The tenant wrote to them", "OFFICE_CHANGED"],
    ["adds a claim", "Ana Pop has a contract", "The dishonest tenant has a contract", "WORDS_ADDED"],
    ["makes it stronger", "Ana Pop has a contract", "The tenant certainly has a contract", "WORDS_ADDED"],
    ["drops a doubt", "Ana Pop perhaps has a contract", "The tenant has a contract", "WORDS_LOST"],
    ["changes who did it", "the landlord sued Ana Pop", "the tenant sued the landlord", "WORDS_LOST"],
    ["turns a payment round", "rent paid to Ana Pop", "rent paid by the tenant", "WORDS_LOST"],
    ["makes a doubt a fact", "Ana Pop may be right", "The tenant is right", "WORDS_LOST"],
    ["makes an employer an employee", "Ana Pop, the employer, left", "The tenant, the employee, left", "WORDS_LOST"],
    ["changes something that is no detail", "a written contract", "a contract", "NAMES_NO_DETAIL"],
    ["changes nothing", "Ana Pop", "Ana Pop", "NOTHING_CHANGES"],
    ["is far longer than the name", "Ana Pop", "the tenant the tenant the tenant the tenant", "TOO_LONG"],
    ["brings a link", "Ana Pop has a contract", "The tenant has a contract www.x.example", "NEW_DETAIL"],
    ["brings a sign nobody sees", "Ana Pop has a contract", "The ten\u200bant has a contract", "HIDDEN_CHARACTERS"],
    ["brings another name", "Ana Pop has a contract", "Eva Lup has a contract", "WORDS_ADDED"]
  ])("%s", (_what, words, put, problem) => { expect(problemOf(words, put)).toBe(problem); });
  it.each([
    ["adjusts nu", "Ana Pop nu a plătit", "chiriașa a plătit", "NEGATION_CHANGED"],
    ["adjusts n-a", "Ana Pop n-a plătit", "chiriașa a plătit", "NEGATION_CHANGED"],
    ["a number word", "Ana Pop a plătit două chirii", "chiriașa a plătit trei chirii", "NUMBER_CHANGED"],
    ["an amount in lei", "Ana Pop datorează 1.500 de lei", "chiriașa datorează 1.600 de lei", "NUMBER_CHANGED"],
    ["an office", "Ana Pop a scris primarului", "chiriașa a scris prefectului", "OFFICE_CHANGED"],
    ["a claim", "Ana Pop are contract", "chiriașa vinovată are contract", "WORDS_ADDED"]
  ])("in Romanian: %s", (_what, words, put, problem) => { expect(problemOf(words, put, RO, "ro")).toBe(problem); });

  it("two people keep their places", () => {
    const two = [ANA, detail(["Eva Lup"], "the neighbour", "PRIVATE_PERSON", "d2")];
    expect(problemOf("Ana Pop sued Eva Lup", "the tenant sued the neighbour", two)).toBeNull();
    expect(problemOf("Ana Pop sued Eva Lup", "the neighbour sued the tenant", two)).toBe("WHO_CHANGED");
    expect(problemOf("Ana Pop sued Eva Lup", "the tenant sued", two)).toBeNull();
  });
  it("what code cannot tell, so the second AI is asked: a claim named as a detail, and a stand-in that judges", () => {
    expect(problemOf("Ana Pop who lied to us has a contract", "the tenant has a contract", [detail(["Ana Pop who lied to us"], "the tenant")])).toBeNull();
    expect(problemOf("Ana Pop has a contract", "the thief has a contract", [detail(["Ana Pop"], "the thief")])).toBeNull();
  });
  it("in a script without spaces, and in Cyrillic: the same rule", () => {
    const zh = [detail(["王小明"], "租客")];
    expect(problemOf("王小明没有付房租", "租客没有付房租", zh, "zh")).toBeNull();
    expect(problemOf("王小明没有付房租", "租客付房租", zh, "zh")).toBe("NEGATION_CHANGED");
    expect(problemOf("王小明付了三个月", "租客付了四个月", zh, "zh")).toBe("NUMBER_CHANGED");
    const uk = [detail(["Олена Кринична"], "орендарка")];
    expect(problemOf("Олени Криничної договір", "орендарки договір", uk, "uk")).toBeNull();
    expect(problemOf("Олена Кринична не платила", "орендарка платила", uk, "uk")).toBe("NEGATION_CHANGED");
    expect(problemOf("Олена Кринична платила вчасно", "орендарка платила погано", uk, "uk")).toBe("WORDS_LOST");
    const ar = [detail(["ليلى منصور"], "المستأجرة")];
    expect(problemOf("ليلى منصور لم تدفع", "المستأجرة لم تدفع", ar, "ar")).toBeNull();
    expect(problemOf("ليلى منصور لم تدفع", "المستأجرة تدفع", ar, "ar")).toBe("NEGATION_CHANGED");
  });
  it("in a language the word lists do not know, a word outside the detail still cannot go or come", () => {
    const sw = [detail(["Juma Bakari"], "mpangaji")];
    expect(problemOf("Juma Bakari hakulipa kodi", "mpangaji hakulipa kodi", sw, "sw")).toBeNull();
    expect(problemOf("Juma Bakari hakulipa kodi", "mpangaji alilipa kodi", sw, "sw")).toBe("WORDS_LOST");
  });
});

describe("what a detail and its stand-in may be", () => {
  const words = new Set(["exampleford"]);
  const problem = (one: CleanDetail, language = "en") => detailProblem(one, language, words);
  it("a name, an address with its number, a phone and an identity number are details", () => {
    for (const form of ["Ana Pop", "14 Larkspur Lane", "0722 123 456", "no. 5, Elm Street", "born on 3 May 1987"]) expect(problem(detail([form], "the tenant")), form).toBeNull();
    expect(problem(detail(["Ana Pop"], ""))).toBeNull();
    expect(problem(detail(["Ana Pop"], "the tenant in Exampleford"))).toBeNull();
  });
  it.each([
    ["no form", detail([], "x"), "NO_FORM"], ["an empty form", detail(["  "], "x"), "NO_FORM"],
    ["a whole sentence", detail(["one a b c d e f g h i j k l m n o p"], ""), "FORM_TOO_LONG"],
    ["a claim with a not hidden in a form", detail(["Ana Pop, who never paid"], "the tenant"), "HOLDS_A_NEGATION"],
    ["a sum hidden in a form", detail(["Ana Pop's debt of 1,200 euros"], "the debt"), "HOLDS_AN_AMOUNT"],
    ["an office hidden in a form", detail(["the mayor of Exampleford"], "someone"), "HOLDS_AN_OFFICE"],
    ["a number hidden in rule-breaking words", detail(["4 liars"], "", "CONTENT_RULES"), "HOLDS_A_NUMBER"],
    ["a stand-in with a number", detail(["Ana Pop"], "tenant 5"), "STAND_IN_ADDS_A_NUMBER"],
    ["a stand-in with a number word", detail(["Ana Pop"], "two tenants"), "STAND_IN_ADDS_A_NUMBER"],
    ["a stand-in with a not", detail(["Ana Pop"], "the tenant without rights"), "STAND_IN_ADDS_A_NEGATION"],
    ["a stand-in with an office", detail(["Ana Pop"], "a judge"), "STAND_IN_ADDS_AN_OFFICE"],
    ["a stand-in with another name", detail(["Ana Pop"], "Eva Lup"), "STAND_IN_ADDS_A_NAME"],
    ["a stand-in that is part of the name", detail(["Ana Pop"], "Ana"), "STAND_IN_IS_THE_DETAIL"],
    ["a stand-in that is the name, spelled apart", detail(["Marrow Hill"], "mar row hill"), "STAND_IN_IS_THE_DETAIL"],
    ["a stand-in that is a sentence", detail(["Ana Pop"], "the tenant. She lied"), "STAND_IN_NOT_PLAIN"],
    ["a stand-in with a sign nobody sees", detail(["Ana Pop"], "the ten\u200bant"), "STAND_IN_NOT_PLAIN"],
    ["a long stand-in", detail(["Ana Pop"], "the tenant of the flat on the second floor there"), "STAND_IN_TOO_LONG"]
  ])("%s is refused", (_what, one, code) => { expect(problem(one)).toBe(code); });
  it("in Romanian too", () => {
    expect(problem(detail(["Ana Pop, care nu a plătit"], "chiriașa"), "ro")).toBe("HOLDS_A_NEGATION");
    expect(problem(detail(["primarul din Exemplești"], "cineva"), "ro")).toBe("HOLDS_AN_OFFICE");
    expect(problem(detail(["Ana Pop"], "chiriașa fără contract"), "ro")).toBe("STAND_IN_ADDS_A_NEGATION");
  });
});

describe("finding a detail however it is written", () => {
  it.each([
    ["as it is", "asked Ana Pop today", "en"], ["in capitals", "ANA POP", "en"], ["the other way round", "Pop, Ana", "en"], ["written together", "write to AnaPop", "en"],
    ["letter by letter", "A n a P o p", "en"], ["with dots", "ana.pop", "en"], ["with a sign nobody sees", "An\u200ba P\u00adop", "en"], ["with accents", "Ána Póp", "en"],
    ["with Cyrillic look-alikes", "Аnа Рор", "en"], ["in wide letters", "Ａｎａ Ｐｏｐ", "en"], ["possessive", "Ana Pop's", "en"], ["bent", "contractul Anei Pop", "ro"], ["over a line end", "Ana\nPop", "en"]
  ])("surely: %s", (_what, text, language) => { expect(surely(text, [detail(["Ana Pop"], "")], language)).toBe(true); });
  it.each([
    ["inside other words", "a banana popped", "en"], ["over the end of a sentence", "He called Ana. Pop music played", "en"], ["another first name", "Anca Pop", "ro"], ["another surname", "Ana Popa", "ro"],
    ["ordinary words", "anii pop", "ro"]
  ])("not surely: %s", (_what, text, language) => { expect(surely(text, [detail(["Ana Pop"], "")], language)).toBe(false); });
  it("one word of the name alone is a maybe, for an AI to decide", () => {
    expect(detailHitsOf("Ms Pop agreed", [ANA], "en")).toEqual([{ id: "d1", start: 3, end: 6, sure: false }]);
    expect(detailHitsOf("pop music", [ANA], "en")).toEqual([]);
    // One ordinary word named as a detail is a maybe everywhere, never a must.
    expect(detailHitsOf("the baker", [detail(["baker"], "")], "en").map((hit) => hit.sure)).toEqual([false]);
  });
  it("names bend: Romanian, Ukrainian, Hungarian, Polish, Turkish, Greek, Korean", () => {
    for (const [name, text, language] of [["Ion Petrescu", "decizia lui Ion Petrescu", "ro"], ["Maria Popescu", "casa Mariei Popescu", "ro"], ["Олена Кринична", "з Оленою Криничною", "uk"],
      ["Anna Kovács", "Anna Kovácsnak", "hu"], ["Anna Nowak", "dom Anny Nowak", "pl"], ["Ayşe Demir", "Ayşe Demir'in evi", "tr"], ["Νίκος Παππάς", "του Νίκου Παππά", "el"], ["김민수", "김민수는", "ko"],
      ["田中花子", "昨日田中花子さんが", "ja"]] as const) expect(surely(text, [detail([name], "")], language), text).toBe(true);
  });
  it("the Romanian article before a man's name goes with it", () => {
    const text = "Decizia lui Ion Petrescu a fost";
    const [hit] = detailHitsOf(text, [detail(["Ion Petrescu"], "administratorul")], "ro");
    expect(text.slice(hit!.start, hit!.end)).toBe("lui Ion Petrescu");
  });
  it("a phone number is one number in every spelling, and another number is not", () => {
    const phone = [detail(["0722 123 456"], "")];
    for (const text of ["0722.123.456", "+40 722 123 456", "0722123456", "(0722) 123-456", "٠٧٢٢ ١٢٣ ٤٥٦"]) expect(surely(text, phone, "ro"), text).toBe(true);
    expect(surely("0722 123 457", phone, "ro")).toBe(false);
    expect(surely("in 2024 there were 456", phone, "ro")).toBe(false);
  });
  it("what code cannot see: a nickname, initials, a name whose middle changes", () => {
    expect(surely("nea Ionel", [detail(["Ion Petrescu"], "")], "ro")).toBe(false);
    expect(surely("A.P. agreed", [ANA], "en")).toBe(false);
    expect(surely("knjiga Petra Horvata", [detail(["Petar Horvat"], "")], "hr")).toBe(false);
  });
  it("a detail split over two texts of one list is found in both", () => {
    const text = (ref: string, pointer: string, words: string): CleanText => ({ ref, pointer, kind: "SUMMARY", text: words, mayGo: false });
    const split = [text("t1", "/answer/summary_segments/0/text", "This was said by Ana."), text("t2", "/answer/summary_segments/1/text", "Pop, who works there."), text("t3", "/answer/reversal_point", "Nothing.")];
    expect([...detailsAcrossTexts(split, [ANA], "en")]).toEqual(["t1", "t2"]);
    expect([...detailsAcrossTexts([split[0]!, { ...split[1]!, pointer: "/answer/reversal_point" }], [ANA], "en")]).toEqual([]);
  });
});

describe("one whole text", () => {
  it("only the named words change, everywhere they stand, and a detail left over refuses the text", () => {
    const text = "Ana Pop asked twice. Then Ana Pop left.";
    expect(editedTextOf(text, [edit("Ana Pop", "the tenant")], EN, "en")).toMatchObject({ ok: true, text: "the tenant asked twice. Then the tenant left." });
    expect(editedTextOf(`${text} ANA-POP lied.`, [edit("Ana Pop", "the tenant")], EN, "en")).toEqual({ ok: false, problem: "DETAIL_LEFT" });
  });
  it("words that went leave no gap", () => {
    expect(editedTextOf("Call Ana Pop, or write a long letter to them.", [edit("Ana Pop", "")], EN, "en")).toMatchObject({ text: "Call, or write a long letter to them." });
    expect(editedTextOf("My sister Ana Pop pays the rent.", [edit("Ana Pop", "")], EN, "en")).toMatchObject({ text: "My sister pays the rent." });
  });
  it.each([
    ["words that are not there", "Ana Pop has a contract", [edit("Ana  Pop", "the tenant")], "WORDS_NOT_THERE"],
    ["half a word", "Ana Popescu has a contract", [edit("Ana Pop", "the tenant")], "WORDS_NOT_THERE"],
    ["two replacements over the same words", "my sister Ana Pop pays", [edit("sister Ana Pop", "sister"), edit("Ana Pop pays", "pays")], "OVERLAPS"],
    ["words inside a quotation", "The report says “the tenant Ana Pop paid nothing for months”.", [edit("Ana Pop", "")], "QUOTE_CHANGED"],
    ["a quotation made up", "Ana Pop agreed", [edit("Ana Pop agreed", "“the tenant Pop agreed” a")], "NEW"],
    ["almost nothing left", "Ana Pop at the Unirea pharmacy in Cluj, yes", [edit("Ana Pop at the Unirea pharmacy in Cluj, yes", "yes")], "NOTHING_LEFT"],
    ["no replacement at all", "Ana Pop", [], "NOTHING_CHANGES"]
  ])("%s", (_what, text, edits, problem) => {
    const read = editedTextOf(text, edits, EN, "en");
    expect(read.ok).toBe(false);
    if (problem !== "NEW") expect(read).toEqual({ ok: false, problem });
  });
  it("a name in quotation marks is a name, not somebody's words", () => {
    expect(editedTextOf("lucrează la „Unirea” din Cluj de mult timp", [edit("„Unirea” din Cluj", "o farmacie")], [detail(["Unirea din Cluj"], "o farmacie")], "ro")).toMatchObject({ ok: true });
  });
  it("the text refused before may not come back, however it is cased or spaced", () => {
    const refused = new Set(["the tenant has a contract"]);
    expect(editedTextOf("Ana Pop has a contract", [edit("Ana Pop", "The tenant")], EN, "en", refused)).toEqual({ ok: false, problem: "ALREADY_REFUSED" });
  });
});

describe("the details of several answers", () => {
  const known = [ANA];
  it("the same detail keeps its stand-in and gains the new forms", () => {
    const joined = joinedDetails(known, detail(["ana pop", "Ms Pop"], ""), "en");
    expect(joined).toMatchObject({ ok: true, id: "d1" });
    expect(joined.ok && joined.details).toEqual([{ ...ANA, forms: ["Ana Pop", "Anei Pop", "Ms Pop"] }]);
  });
  it("one person under two stand-ins, or two under one, is refused", () => {
    expect(joinedDetails(known, detail(["Ana Pop"], "my sister"), "en")).toEqual({ ok: false, problem: "STAND_IN_CHANGED" });
    expect(joinedDetails(known, detail(["Eva Lup"], "the tenant"), "en")).toEqual({ ok: false, problem: "STAND_IN_SHARED" });
    expect(joinedDetails(known, detail(["Ms Pop"], "the tenant"), "en")).toMatchObject({ ok: true });
    expect(joinedDetails(known, detail(["Eva Lup"], ""), "en")).toMatchObject({ ok: true, id: "d2" });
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
