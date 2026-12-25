import { detectArgumentLanguage, foreignLatinLetterCount, matrixClause, quotedSpans } from "./argument-language.js";
import { letterPatternScore } from "./reply-language-letters.js";

/**
 * REPLY LANGUAGE (2026-10-12). Every structured step is told to write its natural-language fields in the question's
 * language (`argumentLanguageDirective`), and until now nothing checked that it did. In two practice debates on an
 * English question MiMo-V2.6-Pro answered 9 of its 71 replies in Polish, French, Spanish, Catalan, German or
 * Portuguese; seven were accepted as normal, and a German position became material for three other models, the answer
 * writer and the story. No other model drifted.
 *
 * This file decides, with no model and no network, whether a reply's prose is in the question's language. It answers
 * "is this the expected language?", not "which language is this?", from evidence that works for every interface
 * language: the writing system first (a Latin-script reply to a Greek question), then the letters only one of a
 * script's languages uses (Russian ы/э against Ukrainian і/ї/є; kana in Japanese), then, for Latin-script languages, the
 * small words every sentence of a language is made of. A check that cannot tell says nothing: only clear evidence of
 * another language refuses a reply. A refusal is a typed issue at each failing member's machine path, so the step's
 * existing repair (the short follow-up, then the full re-ask) asks the model for the same answer in the question's
 * language. Nothing here translates or edits what a model wrote.
 *
 * STRAY LETTERS (2026-10-21). One rule reads letters rather than languages: Chinese characters, Japanese kana or Korean
 * Hangul inside a member whose expected script is another one (`replyTextHasStrayScript`). The R19 practice debate
 * served readers an English story whose paragraph said "hidden system costs are大于 the renewables camp admits", and
 * practice runs from 2026-10-14 on held seven more such slips, in English and Romanian, from four makers: GLM-5.3-Flash,
 * MiMo-V2.6-Pro, Qwen3.8-Flash and Claude Haiku 5.5 (a map statement, judges' attacks, summaries and flags), so about
 * eight slips in some 3,200 replies; the language reading above found each one EXPECTED, since a few foreign letters
 * never outweigh a sentence. Prose in a language written in another script never borrows these four scripts
 * unchanged, and a name from Chinese, Japanese or Korean is written in the reader's own letters, so one such letter is
 * enough. A quoted span is not read (a reply may quote a term), and the rule is off when the question line itself holds
 * such letters (`questionHasStrayScript`). The refusal reuses TEXT_NOT_IN_QUESTION_LANGUAGE, so the existing short
 * follow-up asks the model for that member again. Every other script keeps the rule above: names, sources and figures
 * in it are fine.
 */
export const TEXT_NOT_IN_QUESTION_LANGUAGE = "TEXT_NOT_IN_QUESTION_LANGUAGE" as const;

export type ReplyScript = "Latin" | "Cyrillic" | "Greek" | "Arabic" | "Hebrew" | "Devanagari" | "Hangul" | "CJK" | "Other";

/** What a reply is checked against: the question's language when the detector named it, else only its script. */
export interface ReplyLanguageExpectation {
  /** The question's language tag (`detectArgumentLanguage`), or "und". */
  readonly tag: string;
  /** The question's writing system, or null when the question is too short or too mixed to say. */
  readonly script: ReplyScript | null;
  /**
   * Present (2026-10-21) only when the question line holds Chinese, Japanese or Korean letters while its expected script
   * is another one: the question uses such a term, so a reply may too, and the stray-letter rule is off.
   */
  readonly questionHasStrayScript?: true;
}

/** One natural-language member of a reply, at its machine path (keys and array indices). */
export interface ReplyProseField {
  readonly path: readonly (string | number)[];
  readonly text: string;
}

/**
 * One refusal, in the form the story's and the answer writer's content checks already use (a zod-like issue whose
 * `message` is the code): the patch follow-up reads `message`, the practice reports read `code`.
 */
export interface ReplyLanguageIssue {
  readonly code: typeof TEXT_NOT_IN_QUESTION_LANGUAGE;
  readonly path: readonly (string | number)[];
  readonly message: typeof TEXT_NOT_IN_QUESTION_LANGUAGE;
}

export type ReplyLanguageVerdict = "EXPECTED" | "OTHER" | "UNSURE";

const SCRIPT_OF_TAG: Readonly<Record<string, ReplyScript>> = Object.freeze({
  ar: "Arabic", he: "Hebrew", hi: "Devanagari", ko: "Hangul", ja: "CJK", zh: "CJK", el: "Greek",
  ru: "Cyrillic", uk: "Cyrillic", bg: "Cyrillic"
});

/** The writing system a language tag's own table names (Russian → Cyrillic), or undefined for the rest. */
export function replyScriptOfTag(tag: string): ReplyScript | undefined {
  return Object.hasOwn(SCRIPT_OF_TAG, tag) ? SCRIPT_OF_TAG[tag] : undefined;
}

const SCRIPT_PATTERNS: readonly (readonly [ReplyScript, RegExp])[] = Object.freeze([
  ["Latin", /\p{Script=Latin}/gu],
  ["Cyrillic", /\p{Script=Cyrillic}/gu],
  ["Greek", /\p{Script=Greek}/gu],
  ["Arabic", /\p{Script=Arabic}/gu],
  ["Hebrew", /\p{Script=Hebrew}/gu],
  ["Devanagari", /\p{Script=Devanagari}/gu],
  ["Hangul", /\p{Script=Hangul}/gu],
  ["CJK", /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu]
]);

/**
 * The small words a Latin-script language's prose is made of: articles, prepositions, conjunctions, pronouns and
 * auxiliaries, for each Latin-script interface language. They are read only as evidence for a whole reply or one
 * long member, never for a question (the question's detector keeps its own conservative lists). Words two languages
 * share are fine: a verdict needs one language's evidence to outweigh the expected language's several times over.
 */
const REPLY_FUNCTION_WORDS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  cs: ["a", "ale", "bez", "by", "být", "do", "i", "jako", "je", "jeho", "jejich", "jen", "již", "jsou", "k", "když", "má", "mezi", "může", "na", "nebo", "není", "o", "od", "po", "pro", "protože", "při", "s", "se", "také", "tak", "tento", "této", "to", "v", "však", "z", "za", "že", "která", "které", "který"],
  da: ["af", "alle", "at", "bør", "da", "de", "deres", "den", "det", "efter", "eller", "en", "er", "et", "for", "fra", "har", "hvor", "i", "ikke", "kan", "med", "men", "mere", "mod", "når", "og", "også", "om", "på", "sig", "skal", "som", "så", "til", "uden", "under", "var", "være", "vil"],
  de: ["aber", "als", "am", "an", "auch", "auf", "aus", "bei", "bis", "das", "dass", "dem", "den", "der", "des", "die", "durch", "ein", "eine", "einem", "einen", "einer", "es", "für", "hat", "im", "in", "ist", "kann", "mit", "nach", "nicht", "noch", "oder", "sich", "sie", "sind", "sollte", "um", "und", "von", "vor", "weil", "wenn", "werden", "wie", "wird", "zu", "zum", "zur", "über"],
  en: ["a", "about", "also", "an", "and", "are", "as", "at", "be", "because", "been", "but", "by", "can", "could", "does", "for", "from", "has", "have", "if", "in", "into", "is", "it", "its", "may", "more", "must", "not", "of", "on", "only", "or", "other", "should", "such", "than", "that", "the", "their", "there", "these", "they", "this", "those", "to", "was", "were", "what", "when", "which", "while", "who", "will", "with", "would"],
  es: ["a", "al", "como", "con", "cuando", "de", "debe", "del", "donde", "el", "en", "entre", "es", "esta", "este", "está", "están", "hay", "la", "las", "le", "lo", "los", "muy", "más", "no", "o", "para", "pero", "por", "porque", "puede", "que", "se", "ser", "si", "sin", "sobre", "son", "su", "sus", "también", "un", "una", "y", "ya"],
  et: ["aga", "ainult", "et", "ja", "juba", "ka", "kas", "kes", "kui", "kuid", "kõik", "mida", "mis", "nagu", "nad", "ning", "nii", "oli", "oma", "on", "peab", "peaks", "pole", "seda", "see", "selle", "sest", "siis", "tema", "veel", "või", "võib", "ei", "üle"],
  fi: ["ei", "eli", "että", "he", "hän", "ja", "jo", "joka", "jos", "jotka", "kaikki", "koska", "kuin", "kun", "mikä", "mukaan", "mutta", "myös", "niin", "nyt", "oli", "olla", "on", "ovat", "pitäisi", "se", "sekä", "sen", "siitä", "sitä", "tai", "tämä", "vain", "vielä", "voi"],
  fr: ["a", "au", "aussi", "aux", "avec", "ce", "ces", "cette", "comme", "dans", "de", "des", "doit", "du", "elle", "en", "entre", "est", "et", "il", "la", "le", "les", "leur", "leurs", "mais", "ne", "nous", "ou", "par", "pas", "peut", "plus", "pour", "que", "qui", "sa", "sans", "se", "ses", "si", "son", "sont", "sur", "très", "un", "une", "vous", "à", "être"],
  ga: ["a", "ach", "ag", "agus", "an", "aon", "ar", "as", "atá", "bheith", "bhí", "chun", "de", "do", "faoi", "féidir", "gach", "go", "gur", "i", "idir", "is", "le", "mar", "na", "nach", "ní", "níos", "nó", "seo", "siad", "sin", "sé", "sí", "tá", "ó"],
  hr: ["a", "ako", "ali", "bez", "bi", "biti", "da", "do", "također", "će", "iz", "ili", "između", "je", "jer", "kada", "kao", "koja", "koje", "koji", "može", "mora", "na", "ne", "o", "od", "po", "pri", "s", "sa", "se", "samo", "su", "svoje", "što", "to", "u", "za"],
  hu: ["a", "akkor", "az", "azt", "csak", "de", "egy", "el", "ez", "ezt", "ha", "hogy", "is", "kell", "kellene", "ki", "lehet", "lesz", "már", "meg", "mert", "még", "mint", "minden", "nagyon", "nem", "nélkül", "pedig", "sem", "szerint", "után", "vagy", "van", "volt", "és", "között"],
  id: ["ada", "adalah", "akan", "antara", "atau", "bahwa", "bisa", "dalam", "dan", "dapat", "dari", "dengan", "di", "harus", "ini", "itu", "jika", "juga", "karena", "kami", "ke", "kita", "lebih", "mereka", "namun", "oleh", "pada", "saja", "sebagai", "seperti", "sudah", "tanpa", "tetapi", "tidak", "untuk", "yang"],
  it: ["a", "al", "alla", "anche", "che", "come", "con", "da", "dei", "del", "della", "delle", "deve", "di", "e", "essere", "gli", "i", "il", "in", "la", "le", "lo", "ma", "molto", "nel", "nella", "non", "o", "per", "perché", "più", "può", "questa", "questo", "se", "senza", "si", "sono", "sua", "suo", "tra", "un", "una", "è"],
  lt: ["apie", "ar", "be", "bet", "buvo", "būti", "dar", "gali", "iš", "ir", "jei", "jo", "jos", "jų", "kad", "kai", "kaip", "kuri", "kuris", "labai", "ne", "nes", "o", "per", "prie", "savo", "su", "ši", "šis", "tai", "taip", "tarp", "tik", "turi", "turėtų", "už", "yra", "į"],
  lv: ["ar", "arī", "bet", "bez", "būt", "ir", "ja", "jo", "jābūt", "ka", "kas", "kā", "kura", "kurš", "lai", "nav", "no", "par", "pie", "pēc", "savu", "savas", "starp", "tas", "tikai", "tā", "un", "uz", "vai", "vajadzētu", "var", "vēl", "viņa", "viņu", "ļoti", "šis", "šī"],
  mt: ["aktar", "bejn", "biex", "bħala", "dan", "dawn", "din", "fil", "fuq", "għal", "għandha", "għandu", "għax", "hemm", "hija", "huwa", "il", "iżda", "jekk", "jew", "jista", "jistgħu", "kif", "kull", "li", "ma", "meta", "mhux", "minn", "ta", "tagħhom", "tal", "u", "ukoll", "wara"],
  nl: ["aan", "al", "als", "bij", "dan", "dat", "de", "deze", "die", "dit", "door", "een", "en", "er", "geen", "het", "hun", "in", "is", "kan", "maar", "meer", "met", "moet", "naar", "niet", "nog", "of", "om", "omdat", "ook", "op", "te", "uit", "van", "voor", "wel", "wordt", "worden", "zijn", "zou"],
  pl: ["a", "ale", "bez", "być", "co", "czy", "dla", "do", "gdy", "i", "ich", "jak", "jego", "jej", "jest", "jeśli", "już", "lub", "ma", "może", "na", "nie", "o", "od", "oraz", "po", "ponieważ", "powinno", "przez", "przy", "się", "są", "także", "tak", "ten", "to", "tylko", "w", "więc", "z", "za", "że", "która", "które", "który"],
  pt: ["a", "ao", "as", "com", "como", "da", "das", "de", "deve", "do", "dos", "e", "em", "entre", "essa", "esse", "esta", "este", "está", "isso", "mais", "mas", "muito", "na", "nas", "no", "nos", "não", "o", "os", "ou", "para", "pela", "pelo", "pode", "por", "quando", "que", "se", "sem", "ser", "seu", "sua", "são", "também", "um", "uma", "à", "é"],
  ro: ["a", "acest", "această", "al", "ale", "ar", "au", "ca", "care", "ce", "cu", "că", "când", "dacă", "dar", "de", "din", "este", "fi", "foarte", "fără", "iar", "la", "lor", "mai", "nu", "o", "pe", "pentru", "poate", "prin", "sau", "se", "sunt", "să", "trebui", "un", "unei", "unui", "între", "în", "și"],
  sk: ["a", "ako", "ale", "bez", "by", "byť", "do", "i", "ich", "je", "jeho", "k", "keď", "len", "medzi", "má", "môže", "na", "nie", "o", "od", "po", "pre", "pretože", "pri", "s", "sa", "sú", "tak", "tento", "tiež", "to", "táto", "už", "v", "z", "za", "že", "ktorá", "ktoré", "ktorý", "alebo"],
  sl: ["ali", "bi", "biti", "brez", "da", "do", "ga", "iz", "in", "je", "jih", "kadar", "ker", "ki", "kot", "lahko", "le", "med", "mora", "na", "ne", "o", "od", "pa", "po", "pri", "s", "se", "so", "ta", "ter", "to", "tudi", "v", "vendar", "z", "za", "zato", "če"],
  sv: ["alla", "att", "av", "bör", "de", "deras", "dess", "den", "det", "där", "efter", "eller", "en", "ett", "för", "från", "har", "i", "inte", "kan", "med", "men", "mer", "mot", "när", "och", "också", "om", "på", "sig", "ska", "skulle", "som", "så", "till", "under", "utan", "var", "vid", "är"],
  tr: ["ama", "ancak", "bir", "bu", "bunun", "çok", "çünkü", "da", "daha", "de", "değil", "eğer", "gerekir", "gibi", "göre", "her", "ile", "ise", "için", "kadar", "mi", "mı", "ne", "olabilir", "olan", "olarak", "olması", "onun", "sonra", "şey", "var", "ve", "veya", "ya", "yok"],
  vi: ["bị", "cho", "các", "có", "của", "cũng", "khi", "không", "là", "một", "như", "nhưng", "nên", "nếu", "này", "người", "những", "rất", "sẽ", "theo", "thì", "trong", "tại", "từ", "và", "vì", "với", "về", "đã", "đến", "để", "được", "hoặc", "hơn"]
});

/**
 * THE EXPECTED LANGUAGE'S OWN ABBREVIATIONS that are another language's small word once lowercased: its word for AI ("DI" is
 * Lithuanian for AI and Italian for "of", "MI" Latvian and Hungarian for AI and Turkish for "is it?", "KI" German for AI and
 * Hungarian for "who", "SI" Polish for AI and Spanish for "if"), for the EU ("ES", "EL": Spanish "is" and "the") and for the USA
 * ("SUA": Italian "his"). A good reply that repeats one ("DI nauda didelė, DI rizika valdoma, DI kaina krenta.") was refused as
 * Italian for it. `ownAbbreviationsExplain` says when an entry is not counted. A language is listed only with a letter table
 * (`REPLY_LETTER_PATTERNS`), and an entry only when good texts were really refused for it and the language's own word list above
 * does not have it.
 */
export const OWN_ABBREVIATIONS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  de: Object.freeze(["KI"]),
  et: Object.freeze(["EL"]),
  hu: Object.freeze(["MI"]),
  lt: Object.freeze(["DI", "ES"]),
  lv: Object.freeze(["MI", "ES"]),
  pl: Object.freeze(["SI"]),
  ro: Object.freeze(["SUA"])
});

/** Letters outside the expected alphabet are clear evidence from this many on, and from 1 in 100 Latin letters. */
const MIN_FOREIGN_LETTERS = 4;

const REPLY_VOCABULARY: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  Object.entries(REPLY_FUNCTION_WORDS).map(([tag, words]) => [tag, new Set(words)])
);

/**
 * Too little text to judge on its own: the writing system needs this many letters (a short member wholly in another
 * script is still clear), the finer checks this many letters, and the Latin word checks this many words.
 */
const MIN_SCRIPT_LETTERS = 12;
const MIN_LETTERS = 20;
const MIN_LATIN_WORDS = 6;
/** Another language outweighs the expected one when it has at least this many hits and 3x + 2 the expected one's. */
const MIN_OTHER_HITS = 3;
/** A Cyrillic text this long with none of its language's own letters is in another Cyrillic language. */
const LONG_CYRILLIC_LETTERS = 200;
/** A text is in another writing system only when less than this share of its letters is in the expected one. */
const EXPECTED_SCRIPT_MIN_SHARE = 0.15;

/**
 * The Latin-script words of a text, lowercased: runs of letters that touch no digit, so a code, an id or a key
 * ("sk-ant-xxY7Y7", "B2B", "n12") is not read as words ("y" is Spanish for "and").
 */
function latinWords(text: string): readonly string[] {
  return text.normalize("NFC").toLocaleLowerCase("en-US").match(/(?<![\p{L}\p{M}\p{N}])\p{Script=Latin}+(?![\p{L}\p{M}\p{N}])/gu) ?? [];
}

function letterCount(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0;
}

function count(text: string, pattern: RegExp): number {
  return text.match(pattern)?.length ?? 0;
}

/** How many of a text's letters are in `script` ("Other": in none of the listed writing systems). */
function scriptLetterCount(text: string, script: ReplyScript): number {
  if (script !== "Other") return count(text, SCRIPT_PATTERNS.find(([name]) => name === script)![1]);
  return SCRIPT_PATTERNS.reduce((rest, [, pattern]) => rest - count(text, pattern), letterCount(text));
}

/** The writing system more than half of a text's letters are in, or null when none is. */
export function majorityScript(text: string): ReplyScript | null {
  const letters = letterCount(text);
  if (letters === 0) return null;
  for (const [script] of [...SCRIPT_PATTERNS, ["Other"] as const]) {
    if (scriptLetterCount(text, script) * 2 > letters) return script;
  }
  return null;
}

/**
 * The letters the stray-letter rule reads (2026-10-21): Chinese characters, Japanese kana and Korean Hangul. Other
 * scripts are left to the language reading, where a name or a symbol in them is fine (Газпром, σ).
 */
const STRAY_SCRIPT_LETTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** The rule reads only members whose expected script is known and is not one of its own. */
function strayScriptRuleApplies(expected: ReplyLanguageExpectation): boolean {
  return expected.script !== null && expected.script !== "CJK" && expected.script !== "Hangul";
}

/**
 * The expectation for a question line, with `questionHasStrayScript` set (2026-10-21) when the whole line, quotes
 * included, holds a Chinese, Japanese or Korean letter while the rule applies; `expected` itself otherwise.
 */
export function withQuestionStrayScript(expected: ReplyLanguageExpectation, questionLine: string): ReplyLanguageExpectation {
  if (!strayScriptRuleApplies(expected) || !STRAY_SCRIPT_LETTER.test(questionLine)) return expected;
  return Object.freeze({ ...expected, questionHasStrayScript: true });
}

/**
 * Whether a member holds a Chinese, Japanese or Korean letter outside its quotes while its expected script is another
 * one (2026-10-21, R19's served story). Off for an unknown script, a CJK or Hangul expectation, and a question that holds
 * such letters itself.
 */
export function replyTextHasStrayScript(expected: ReplyLanguageExpectation, text: string): boolean {
  if (!strayScriptRuleApplies(expected) || expected.questionHasStrayScript === true) return false;
  return STRAY_SCRIPT_LETTER.test(matrixClause(text.normalize("NFC")));
}

/**
 * MIXED LETTERS IN ONE WORD. A word whose letters are partly Latin and partly Cyrillic or Greek is a slip, never a
 * spelling: "Contra-pозиția" (a Romanian word with Cyrillic о, з, и, ц) was served to readers, and a few such letters
 * never outweigh a sentence in the language reading above. A word wholly in another script (a name such as Газпром, a
 * symbol such as σ) is not touched. Words of up to three letters may mix Latin with Greek, as units and symbols do (μm,
 * kΩ, Δx); Cyrillic never mixes in any length. A word here is a run of letters: a hyphen, an apostrophe or a digit ends it.
 */
const LETTER_RUN = /[\p{L}\p{M}]+/gu;
const SHORT_SYMBOL_LETTERS = 3;
export function replyTextHasMixedScriptWord(text: string): boolean {
  for (const word of matrixClause(text.normalize("NFC")).match(LETTER_RUN) ?? []) {
    if (!/\p{Script=Latin}/u.test(word)) continue;
    if (/\p{Script=Cyrillic}/u.test(word)) return true;
    if (/\p{Script=Greek}/u.test(word) && [...word].filter((letter) => /\p{L}/u.test(letter)).length > SHORT_SYMBOL_LETTERS) return true;
  }
  return false;
}

/**
 * A QUOTED SENTENCE IN ANOTHER LANGUAGE. The verdicts above blank quoted spans, so that a reply may quote a term or a
 * name; a reply that copies whole sentences of a source in another language ("„EWIs do not provide reliable and
 * consistent signals”" in a Romanian point) passed. A quoted span of at least six words is a problem with its member
 * when it reads, on its own, as clearly another language than the expected one (the same verdict, `OTHER`). A title is
 * kept as written: a span whose every word of four or more letters starts with a capital letter is not read
 * ("The Structure of Scientific Revolutions"). Formulas, codes and figures are not words (letter runs that touch a
 * digit do not count).
 */
const FOREIGN_QUOTE_MIN_WORDS = 6;
const TITLE_WORD_MIN_LETTERS = 4;
function quotedWords(span: string): readonly string[] {
  return span.match(/(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}]+(?![\p{L}\p{M}\p{N}])/gu) ?? [];
}
function readsAsTitle(words: readonly string[]): boolean {
  const long = words.filter((word) => [...word].length >= TITLE_WORD_MIN_LETTERS);
  return long.length > 0 && long.every((word) => /^\p{Lu}/u.test(word));
}
/** A quoted span copied from another language needs only this many of that language's own small words. */
const FOREIGN_QUOTE_MIN_HITS = 2;
/**
 * Whether one quoted span is in another language. Read more closely than a whole member, because a quotation is copied
 * text, never the reply's own grammar: another writing system that reads as prose; or, in a Latin-script language, another
 * language's own small words (two or more, three times the expected language's own) in a span whose letters that language
 * writes ("do not ... and" with no Romanian word reads as English; "că", "și" or "ă" keep a span Romanian).
 */
function quotedSpanIsForeign(expected: ReplyLanguageExpectation, span: string): boolean {
  const body = span.normalize("NFC");
  const letters = letterCount(body);
  if (letters === 0 || expected.script === null) return false;
  const majority = majorityScript(body);
  if (majority !== null && majority !== expected.script) return majority !== "Latin" || readsAsLatinProse(body);
  if (expected.script !== "Latin") return false;
  const own = REPLY_VOCABULARY.get(expected.tag);
  if (own === undefined) return false;
  const words = latinWords(body);
  const hits = (has: (word: string) => boolean): number => words.reduce((n, word) => n + (has(word) ? 1 : 0), 0);
  for (const [otherTag, vocabulary] of REPLY_VOCABULARY) {
    if (otherTag === expected.tag || foreignLatinLetterCount(body, otherTag) > 0) continue;
    const ownOnly = hits((word) => own.has(word) && !vocabulary.has(word));
    const otherOnly = hits((word) => vocabulary.has(word) && !own.has(word));
    if (otherOnly >= FOREIGN_QUOTE_MIN_HITS && otherOnly >= 3 * ownOnly + 2
      && !ownAbbreviationsExplain(expected.tag, otherTag, body, otherOnly)) return true;
  }
  return false;
}

export function replyTextHasForeignQuote(expected: ReplyLanguageExpectation, text: string): boolean {
  if (expected.script === null) return false;
  return quotedSpans(text.normalize("NFC")).some((span) => {
    const words = quotedWords(span);
    if (words.length < FOREIGN_QUOTE_MIN_WORDS || readsAsTitle(words)) return false;
    return quotedSpanIsForeign(expected, span);
  });
}

/**
 * What a reply to `questionLine` is checked against. The language is the question detector's own
 * (`detectArgumentLanguage`, the same reading that stored the run's language tag); when it could not name one, only the
 * question's writing system is expected.
 */
export function replyLanguageExpectation(questionLine: string): ReplyLanguageExpectation {
  const detected = detectArgumentLanguage(questionLine);
  if (detected.tag !== "und") {
    return withQuestionStrayScript(Object.freeze({ tag: detected.tag, script: SCRIPT_OF_TAG[detected.tag] ?? "Latin" }), questionLine);
  }
  const clause = matrixClause(questionLine);
  const text = letterCount(clause) >= 12 ? clause : questionLine;
  return withQuestionStrayScript(Object.freeze({ tag: "und", script: letterCount(text) >= 12 ? majorityScript(text) : null }), questionLine);
}

/** The text a verdict reads: quoted spans blanked (a reply may quote another language), unless little is left. */
function readableBody(text: string): string {
  const clause = matrixClause(text);
  return letterCount(clause) >= MIN_SCRIPT_LETTERS ? clause : text;
}

/**
 * Russian, Ukrainian and Bulgarian share one alphabet but not all its letters: ы and э are frequent in Russian alone,
 * і, ї and є in Ukrainian alone, and Bulgarian has none of the five. A long text with none of its own letters (about
 * two in a hundred Russian letters are ы or э) is not in that language either.
 */
function cyrillicVerdict(tag: string, text: string): ReplyLanguageVerdict {
  const lower = text.toLocaleLowerCase("ru");
  const letters = letterCount(lower);
  const ukrainian = count(lower, /[іїєґ]/gu);
  const russian = count(lower, /[ыэё]/gu);
  if ((tag === "ru" && ((ukrainian >= 3 && russian === 0) || (letters >= LONG_CYRILLIC_LETTERS && russian === 0)))
    || (tag === "uk" && ((russian >= 3 && ukrainian === 0) || (letters >= LONG_CYRILLIC_LETTERS && ukrainian === 0)))
    || (tag === "bg" && (russian >= 3 || ukrainian >= 3))) return "OTHER";
  return "EXPECTED";
}

function cjkVerdict(tag: string, text: string): ReplyLanguageVerdict {
  const kana = count(text, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  const all = count(text, /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu);
  if (all < MIN_LETTERS) return "UNSURE";
  if (tag === "ja" && kana === 0) return "OTHER";
  if (tag === "zh" && kana * 10 > all) return "OTHER";
  return "EXPECTED";
}

/** No single word counts against a text by more than this: one strange word, a name perhaps, must not decide alone. */
const WORD_SCORE_MIN = -4;
/** Words that follow each other read as another language from this score down: two clearly foreign ones do. */
const FOREIGN_RUN_SCORE = -5;
/** So do this many words in a row that score this little together: a longer passage of plainly spelled foreign words. */
const PASSAGE_WORDS = 5;
const FOREIGN_PASSAGE_SCORE = -3;
/** The text's foreign evidence, spread over all its words, stays under this: foreign words set one by one among good ones do not. */
const FOREIGN_SCORE_PER_WORD = 0.8;

/** A text's words of letters alone. */
function plainWords(text: string): readonly string[] {
  return text.match(/(?<![\p{L}\p{M}\p{N}])[\p{L}\p{M}]+(?![\p{L}\p{M}\p{N}])/gu) ?? [];
}

/**
 * Whether these words are spelled the way `tag`'s language spells, read letter by letter (`letterPatternScore`): no words that
 * follow each other read as another language ("COSTO DI GESTIONE" after a good Lithuanian sentence does), nor do foreign words
 * set one by one among good ones. Capitals are read as small letters, so a passage in capitals is read like any other.
 */
function spelledAsExpectedThroughout(tag: string, words: readonly string[]): boolean {
  const scores = words.map((word) => letterPatternScore(tag, word.toLocaleLowerCase("en-US")));
  let run = 0;
  let passage = 0;
  let foreign = 0;
  for (const [index, score] of scores.entries()) {
    const bounded = Math.max(WORD_SCORE_MIN, score);
    run = Math.min(0, run + bounded);
    foreign -= Math.min(0, bounded);
    passage += score - (scores[index - PASSAGE_WORDS] ?? 0);
    if (run <= FOREIGN_RUN_SCORE || (index >= PASSAGE_WORDS - 1 && passage <= FOREIGN_PASSAGE_SCORE)) return false;
  }
  return foreign < FOREIGN_SCORE_PER_WORD * scores.length;
}

/**
 * What the different words of a text must score together before their spelling is trusted, by expected language. Each limit
 * stands above every list that can be picked from 65 everyday words of any other language, even one by one for looking most
 * like the expected one; Lithuanian words for Latvian need `SISTER_MARGIN` too. A lower limit lets such lists through.
 */
export const ENOUGH_EVIDENCE: Readonly<Record<string, number>> = Object.freeze({ de: 15.5, et: 15.5, hu: 11, lt: 12, lv: 15, pl: 12, ro: 11 });
/**
 * Lithuanian is spelled so much like Latvian that a list of its words can pass any limit good Latvian lines reach. The words must
 * therefore also speak for Latvian by this much more than for Lithuanian: good lines do, no list of those Lithuanian words does.
 */
export const SISTER_MARGIN: Readonly<Record<string, { readonly sister: string; readonly margin: number }>> = Object.freeze({ lv: { sister: "lt", margin: 22 } });

/** How strongly the different words speak for `tag`'s language together; a word repeated says nothing new. */
function spellingEvidence(tag: string, words: readonly string[]): number {
  return [...new Set(words.map((word) => word.toLocaleLowerCase("en-US")))].reduce((sum, word) => sum + letterPatternScore(tag, word), 0);
}

/** Whether the words speak for `tag`'s language strongly enough to trust their spelling. */
function enoughEvidence(tag: string, words: readonly string[]): boolean {
  const evidence = spellingEvidence(tag, words);
  if (evidence < ENOUGH_EVIDENCE[tag]!) return false;
  const close = Object.hasOwn(SISTER_MARGIN, tag) ? SISTER_MARGIN[tag]! : null;
  return close === null || evidence - spellingEvidence(close.sister, words) >= close.margin;
}

/** The abbreviations whose neighbours may make up for missing evidence; every other one needs `enoughEvidence`. */
const NEIGHBOUR_ABBREVIATIONS: Readonly<Record<string, string>> = Object.freeze({ lt: "di", lv: "mi" });
/** A word in small letters, its first letter perhaps a capital ("Mūsų", "paslaugų"), never one all in capitals. */
const SMALL_LETTER_WORD = /^\p{Lu}?\p{Ll}+$/u;
/** So many words on each side of an abbreviation must hold the letters that only the expected language writes. */
const TELLING_WORDS = 2;
/** How many of a text's abbreviations may stand among own words without such letters. */
const MAX_PLAIN_ABBREVIATIONS = 1;

/** Whether a passage's letters rule out every Latin-script interface language but `tag`'s, capitalised names not read. */
function onlyThisLanguageWrites(tag: string, passage: string): boolean {
  return [...REPLY_VOCABULARY.keys()].every((other) => other === tag || foreignLatinLetterCount(passage, other) > 0);
}

/**
 * Whether all `hits` in a text are the expected language's word for AI standing among its own words. The word before and the
 * word after, in the same clause, are in small letters the expected language writes, and one of them has a letter the other
 * language never writes ("Mūsų DI paslaugų"). A close language may share most letters (Latvian writes š, ž and ū as Lithuanian
 * does), so the two words on each side must also hold, for every other language, a letter that it never writes. One
 * abbreviation may lack these letters ("valdo DI modelius") in a clause where another has them. One hit of any other kind, or
 * one small-letter word with a letter the expected language never writes, and the answer is no.
 */
function neighboursExplain(tag: string, otherTag: string, text: string, hits: number): boolean {
  const abbreviation = Object.hasOwn(NEIGHBOUR_ABBREVIATIONS, tag) ? NEIGHBOUR_ABBREVIATIONS[tag]! : null;
  if (abbreviation === null || !REPLY_VOCABULARY.get(otherTag)!.has(abbreviation) || foreignLatinLetterCount(text, tag) > 0) return false;
  const isOwn = (word: string): boolean => SMALL_LETTER_WORD.test(word) && foreignLatinLetterCount(word.toLocaleLowerCase("en-US"), tag) === 0;
  const isNeverOther = (word: string): boolean => foreignLatinLetterCount(word.toLocaleLowerCase("en-US"), otherTag) > 0;
  let marked = 0;
  let plain = 0;
  for (const clause of text.split(/[.!?\n,;:()–—]/u)) {
    const words = clause.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    let markedHere = 0;
    let plainHere = 0;
    words.forEach((word, index) => {
      if (!/^\p{Lu}+$/u.test(word) || word.toLocaleLowerCase("en-US") !== abbreviation) return;
      const neighbours = [words[index - 1], words[index + 1]].filter((neighbour) => neighbour !== undefined);
      if (!neighbours.every(isOwn)) return;
      const around = words.slice(Math.max(0, index - TELLING_WORDS), index + TELLING_WORDS + 1).join(" ");
      if (neighbours.some(isNeverOther) && onlyThisLanguageWrites(tag, around)) markedHere += 1;
      else plainHere += 1;
    });
    if (markedHere === 0) continue;
    marked += markedHere;
    plain += plainHere;
  }
  return marked + Math.min(plain, MAX_PLAIN_ABBREVIATIONS) === hits;
}

/** Of so many words, one may be another language's small word by chance ("kita" is Lithuanian for "another", Indonesian for "we"). */
const WORDS_PER_CHANCE_HIT = 20;

/**
 * Whether the small words of `otherTag`'s language found in a text (`hits`, those the expected language does not have) are the
 * expected language's own abbreviations, in a text that is the expected language throughout. Capitals alone do not tell the two
 * apart (an Italian passage in capitals is full of "DI", also after a good Lithuanian sentence), so the rest of the text must.
 * A list of a few words is often too little for that ("ES rizika | ES nauda | ES kaina" is Lithuanian and looks Latvian):
 * without enough evidence FOR the expected language the neighbours of each abbreviation must show it too
 * (`neighboursExplain`).
 */
function ownAbbreviationsExplain(tag: string, otherTag: string, text: string, hits: number): boolean {
  if (!Object.hasOwn(OWN_ABBREVIATIONS, tag)) return false;
  const vocabulary = REPLY_VOCABULARY.get(otherTag)!;
  const shared = new Set(OWN_ABBREVIATIONS[tag]!.filter((word) => vocabulary.has(word.toLocaleLowerCase("en-US"))));
  const all = plainWords(text);
  const words = all.filter((word) => !OWN_ABBREVIATIONS[tag]!.includes(word));
  const explained = all.filter((word) => shared.has(word)).length;
  return explained > 0 && (hits - explained) * WORDS_PER_CHANCE_HIT <= words.length && spelledAsExpectedThroughout(tag, words)
    && (enoughEvidence(tag, words) || neighboursExplain(tag, otherTag, text, hits));
}

/**
 * Each other language is weighed against the expected one on the words only ONE of the two has, so neighbours that
 * share half their small words (Spanish and French "de la que", Czech and Slovak "a v na") are told apart by the rest
 * ("el los y" against "le les et"). A language whose own words outnumber the expected language's own words three to
 * one (and by at least two) is clear evidence, unless they are the expected language's own abbreviations in a text that is
 * the expected language throughout (`ownAbbreviationsExplain`).
 */
function latinVerdict(tag: string, text: string): ReplyLanguageVerdict {
  const expected = REPLY_VOCABULARY.get(tag);
  if (expected === undefined) return "EXPECTED";
  const normalized = text.normalize("NFC");
  const foreign = foreignLatinLetterCount(normalized, tag);
  if (foreign >= MIN_FOREIGN_LETTERS && foreign * 100 >= count(normalized, /\p{Script=Latin}/gu)) return "OTHER";
  const words = latinWords(normalized);
  if (words.length < MIN_LATIN_WORDS) return "UNSURE";
  const hits = (has: (word: string) => boolean): number => words.reduce((n, word) => n + (has(word) ? 1 : 0), 0);
  const own = hits((word) => expected.has(word));
  let strongestOther = 0;
  for (const [otherTag, vocabulary] of REPLY_VOCABULARY) {
    if (otherTag === tag) continue;
    const ownOnly = hits((word) => expected.has(word) && !vocabulary.has(word));
    const otherOnly = hits((word) => vocabulary.has(word) && !expected.has(word));
    if (otherOnly >= MIN_OTHER_HITS && otherOnly >= 3 * ownOnly + 2
      && !ownAbbreviationsExplain(tag, otherTag, normalized, otherOnly)) return "OTHER";
    strongestOther = Math.max(strongestOther, hits((word) => vocabulary.has(word)));
  }
  return own >= 2 && own >= strongestOther ? "EXPECTED" : "UNSURE";
}

/** Latin words that are sentences rather than names: at least six, and one in seven of them some language's small word. */
function readsAsLatinProse(text: string): boolean {
  const words = latinWords(text);
  if (words.length < MIN_LATIN_WORDS) return false;
  let best = 0;
  for (const vocabulary of REPLY_VOCABULARY.values()) {
    best = Math.max(best, words.reduce((n, word) => n + (vocabulary.has(word) ? 1 : 0), 0));
  }
  return best >= MIN_OTHER_HITS && best * 7 >= words.length;
}

/**
 * Whether one text is in the expected language: OTHER only on clear evidence of another language or script, UNSURE
 * when the text is too short or the evidence too thin, EXPECTED otherwise.
 */
export function replyTextLanguageVerdict(expected: ReplyLanguageExpectation, text: string): ReplyLanguageVerdict {
  const body = readableBody(text);
  const letters = letterCount(body);
  if (letters < MIN_SCRIPT_LETTERS || expected.script === null) return "UNSURE";
  // Names, sources and figures in another script are fine here; a text with almost nothing in the question's is not.
  // (Chinese, Japanese and Korean letters inside another script's prose are the stray-letter rule's, not this one's.)
  if (scriptLetterCount(body, expected.script) < EXPECTED_SCRIPT_MIN_SHARE * letters) return "OTHER";
  if (letters < MIN_LETTERS) return "UNSURE";
  const majority = majorityScript(body);
  if (majority !== null && majority !== expected.script) {
    // A Latin majority inside a non-Latin language is often names, addresses and sources: other only when it reads as
    // prose, made of some language's small words.
    if (majority !== "Latin" || readsAsLatinProse(body)) return "OTHER";
    return "UNSURE";
  }
  if (expected.tag === "und") return "EXPECTED";
  if (expected.script === "Cyrillic") return cyrillicVerdict(expected.tag, body);
  if (expected.script === "CJK") return cjkVerdict(expected.tag, body);
  if (expected.script === "Latin") return latinVerdict(expected.tag, body);
  return "EXPECTED";
}

const pathKey = (path: readonly (string | number)[]): string => path.map(String).join(".");

/**
 * The members of a reply that are not in the question's language, as typed issues at their machine paths; empty when
 * the reply is fine or the evidence is not clear. Two readings:
 *  · the whole reply (every field's text together, the strongest evidence): when it is in another language and no
 *    member is clearly in the expected one, every member is refused, short ones included;
 *  · each member alone: a long member clearly in another language is refused even inside an otherwise good reply.
 * Then (2026-10-21) every member with a stray Chinese, Japanese or Korean letter (`replyTextHasStrayScript`) is refused
 * too; that rule never feeds the two readings, so a stray member never changes which members they refuse. So is every
 * member with a word of mixed Latin and Cyrillic or Greek letters (`replyTextHasMixedScriptWord`) or a quoted sentence
 * in another language (`replyTextHasForeignQuote`), in the same way.
 * Every element of a string array refused at once is refused as the array (`context.ambiguityFlags`), so the short
 * follow-up names one member for it.
 */
export function replyLanguageIssues(
  expected: ReplyLanguageExpectation,
  fields: readonly ReplyProseField[]
): readonly ReplyLanguageIssue[] {
  const prose = fields.filter((field) => typeof field.text === "string" && field.text.trim() !== "");
  if (prose.length === 0) return Object.freeze([]);
  const verdicts = prose.map((field) => replyTextLanguageVerdict(expected, field.text));
  // A reply with any member clearly in the expected language is mixed: only its members clearly in another are refused.
  const whole = verdicts.includes("EXPECTED") ? "MIXED" : replyTextLanguageVerdict(expected, prose.map((field) => field.text).join("\n"));
  let refused = prose.filter((_, index) => whole === "OTHER" ? verdicts[index] !== "EXPECTED" : verdicts[index] === "OTHER");
  if (whole === "OTHER" && refused.length === 0) refused = prose;
  refused = prose.filter((field) => refused.includes(field) || replyTextHasStrayScript(expected, field.text)
    || replyTextHasMixedScriptWord(field.text) || replyTextHasForeignQuote(expected, field.text));
  if (refused.length === 0) return Object.freeze([]);
  const refusedKeys = new Set(refused.map((field) => pathKey(field.path)));
  const paths: (readonly (string | number)[])[] = [];
  const seen = new Set<string>();
  for (const field of refused) {
    const last = field.path.at(-1);
    const parent = field.path.slice(0, -1);
    const siblings = typeof last === "number" && parent.length > 0
      ? prose.filter((other) => other.path.length === field.path.length && typeof other.path.at(-1) === "number"
        && pathKey(other.path.slice(0, -1)) === pathKey(parent))
      : [];
    const path = siblings.length > 0 && siblings.every((sibling) => refusedKeys.has(pathKey(sibling.path))) ? parent : field.path;
    const key = pathKey(path);
    if (seen.has(key)) continue;
    seen.add(key);
    paths.push(Object.freeze([...path]));
  }
  return Object.freeze(paths.map((path) => Object.freeze({
    code: TEXT_NOT_IN_QUESTION_LANGUAGE,
    path,
    message: TEXT_NOT_IN_QUESTION_LANGUAGE
  })));
}

/**
 * The string members of `value` at `patterns` (dotted keys; `*` is every element of an array), in pattern order, as
 * prose fields. A member that is missing or not a string is skipped: the step's schema has already judged the shape.
 */
export function replyProseFieldsAt(value: unknown, patterns: readonly string[]): readonly ReplyProseField[] {
  const fields: ReplyProseField[] = [];
  const walk = (node: unknown, segments: readonly string[], path: readonly (string | number)[]): void => {
    if (segments.length === 0) {
      if (typeof node === "string") fields.push(Object.freeze({ path: Object.freeze([...path]), text: node }));
      return;
    }
    const [head, ...rest] = segments;
    if (head === "*") {
      if (Array.isArray(node)) node.forEach((element, index) => walk(element, rest, [...path, index]));
      return;
    }
    if (typeof node === "object" && node !== null && !Array.isArray(node) && Object.hasOwn(node, head!)) {
      walk((node as Record<string, unknown>)[head!], rest, [...path, head!]);
    }
  };
  for (const pattern of patterns) walk(value, pattern.split("."), []);
  return Object.freeze(fields);
}

/**
 * A step's language check, ready for its content classifier: the reply's prose at `patterns`, checked against the
 * question's language. The expectation is read once, from the question line the step was given.
 */
export function replyLanguageCheck(questionLine: string, patterns: readonly string[]): (value: unknown) => readonly ReplyLanguageIssue[] {
  const expected = replyLanguageExpectation(questionLine);
  return (value) => replyLanguageIssues(expected, replyProseFieldsAt(value, patterns));
}
