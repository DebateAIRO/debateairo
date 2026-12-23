import { foldLookAlike } from "./public-dig-check-prompt.js";
import {
  ADDRESS_WORDS, AND_OR_WORDS, ARTICLES, CONTACT_WORDS, KIN_WORDS, OFFICE_HOLDERS, PLACE_LINKS, POSSESSIVES, QUESTION_OPENERS, STAND_IN_LANGUAGES, STREET_WORDS, TITLE_WORDS, isPersonRole, standInsOf, type StandInRole
} from "./cleaned-version-stand-ins.js";
import { BEFORE_A_DAY, BEFORE_A_MONTH, COMMON_FIRST_NAMES, DONE_TO_A_PERSON, GERMAN_NOUNS_BEFORE_A_NAME, IN_A_PLACE, NAMES_IN_ING, NAMES_THAT_ARE_WORDS, OPENING_WORDS_ACT, ROMANIAN_WHO_ACTS, SENTENCE_OPENERS, WHO_DOES_IT } from "./cleaned-version-name-words.js";

/**
 * WHAT CODE KNOWS OF WORDS when it holds a cleaned version of a debate to its rules (cleaned-version-guards.ts): how a text splits into
 * words, which words turn a claim round ("not"), which are numbers, which name a public office, and how a name bends in a language.
 *
 * The lists are short and will miss words. They are not what keeps a claim whole: code replaces only the detail itself, so every sign outside
 * it stays in every language. The lists catch what an AI could hide INSIDE a detail it names.
 */

let lastTag = { tag: "", own: "" };
/** A language tag's first part, lower case: "ro-RO" reads as "ro". Asked for every word of a page, nearly always with the tag just asked. */
export const languageOf = (tag: string): string => {
  if (lastTag.tag !== tag) lastTag = { tag, own: tag.toLowerCase().split(/[-_]/u)[0] ?? "" };
  return lastTag.own;
};

/** Languages written without spaces between words. */
const SPACELESS: ReadonlySet<string> = new Set(["zh", "ja", "th"]);
export const isSpaceless = (language: string): boolean => SPACELESS.has(languageOf(language));

/** Accents and vowel points a writer may leave out. The vowel signs of other scripts are letters there and stay. */
const LOOSE_MARKS = /[\u0300-\u036f\u0591-\u05bd\u05bf-\u05c7\u064b-\u065f\u0670]/gu;
/** Letters whose stroke is part of the letter, so no accent rule takes it off, and the Greek sigma that ends a word. */
const PLAIN: Readonly<Record<string, string>> = Object.freeze({ ł: "l", ø: "o", đ: "d", ð: "d", ħ: "h", ı: "i", ß: "ss", æ: "ae", œ: "oe", ς: "σ" });
const zeroOf = (digit: string): number => {
  let at = digit.codePointAt(0)!;
  const own = at;
  while (/^\p{Nd}$/u.test(String.fromCodePoint(at - 1)) && own - at < 9) at--;
  return at;
};
/** Marks piled on one letter: no script needs more than these, and sorting a long pile takes the square of its length. */
const TOO_MANY_MARKS = /(\p{M}{8})\p{M}+/gu;
/** One word as compared: compatibility form, lower case, no accents, look-alike letters as their Latin twin, digits of any script as 0 to 9. */
export const foldWord = (word: string): string => /^[\x20-\x7e]*$/u.test(word) ? word.toLowerCase() : word.replace(TOO_MANY_MARKS, "$1").normalize("NFKC").toLocaleLowerCase("und").normalize("NFD").replace(LOOSE_MARKS, "").normalize("NFC")
  .replace(/./gsu, (letter) => PLAIN[letter] ?? foldLookAlike(letter))
  .replace(/\p{Nd}/gu, (digit) => /[0-9]/u.test(digit) ? digit : String(digit.codePointAt(0)! - zeroOf(digit)));

/** One word of a text: where it stands, its folded form, and whether it starts with a capital. */
export type Word = Readonly<{ start: number; end: number; fold: string; capital: boolean }>;

const segmenters = new Map<string, Intl.Segmenter>();
const segmenterOf = (language: string): Intl.Segmenter => {
  const known = segmenters.get(language) ?? new Intl.Segmenter(language, { granularity: "word" });
  segmenters.set(language, known);
  return known;
};
let kept: Map<string, readonly Word[]> | null = null;
/**
 * One piece of work that asks for the same texts' words many times: each text is split once, and nothing of it is kept after the work ends.
 * The work never waits for anything, so no other work sees its words.
 */
export function withWordsKept<T>(work: () => T): T {
  if (kept !== null) return work();
  kept = new Map();
  try { return work(); } finally { kept = null; }
}
/** A text's words in order. An apostrophe or a hyphen ends a word ("l'Ana" is "l" and "Ana"); so does a mark nobody sees. */
export function wordsOf(text: string, language: string): readonly Word[] {
  if (kept === null) return splitWords(text, language);
  const key = `${language}\n${text}`;
  const words = kept.get(key) ?? splitWords(text, language);
  kept.set(key, words);
  return words;
}
function splitWords(text: string, language: string): readonly Word[] {
  const word = (start: number, raw: string): Word => Object.freeze({ start, end: start + raw.length, fold: foldWord(raw), capital: /^\p{Lu}/u.test(raw) });
  if (isSpaceless(language)) {
    return Object.freeze([...segmenterOf(languageOf(language)).segment(text)].filter((part) => /[\p{L}\p{N}]/u.test(part.segment))
      .map((part) => word(part.index, part.segment)));
  }
  return Object.freeze([...text.matchAll(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu)].map((match) => word(match.index, match[0])));
}

const list = (words: string): readonly string[] => Object.freeze(words.split(" ").map(foldWord));
const table = (rows: Readonly<Record<string, string>>): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(Object.entries(rows).map(([language, words]) => [language, new Set(list(words))]));

/**
 * Words that turn a claim round, for every language a debate can be in. In languages that write "not" onto the verb (Czech, Latvian,
 * Turkish, Japanese and others) only the common whole words are here.
 */
const NEGATIONS = table({
  ar: "لا لم لن ليس ليست ليسوا غير بدون دون", bg: "не нито никога никой нищо няма нямат без", cs: "ne není nejsou nikdy nikdo nic žádný žádná bez nemá nebyl nebyla ani",
  da: "ikke ej aldrig ingen intet uden hverken", de: "nicht kein keine keinen keiner keinem keines nie niemals niemand nichts ohne weder",
  el: "δεν δε μη μην όχι χωρίς ούτε κανείς κανένας ποτέ τίποτα", en: "not no never none nobody nothing neither nor without cannot",
  es: "no ni nunca jamás nadie nada ningún ninguna ninguno sin tampoco", et: "ei ära mitte pole kunagi keegi ilma", fi: "ei en et emme ette eivät älä ilman eikä koskaan",
  fr: "ne n pas non jamais rien aucun aucune personne sans ni", ga: "ní níl níor nach nár cha gan ná", he: "לא אין אל בלי ללא מעולם אינו אינה",
  hi: "नहीं न ना मत बिना कभी", hr: "ne nije nisu nema nemaju nikad nikada nitko ništa bez ni niti", hu: "nem ne sem se nincs nincsenek sincs soha senki semmi nélkül",
  id: "tidak bukan jangan belum tanpa tak", it: "non no né mai nessuno nessuna niente nulla senza", ja: "ない ません なく なかっ ず 無 不 非",
  ko: "안 못 않는 않다 않은 않았다 없다 없는 없이 아니다 아닌", lt: "ne nėra nebuvo niekada niekas be nei", lv: "ne nē nav nebija nekad neviens nekas bez",
  mt: "mhux ma m mhumiex qatt ħadd xejn mingħajr", nl: "niet geen nooit niemand niets zonder noch", pl: "nie nigdy nikt nic żaden żadna bez ani brak",
  pt: "não nem nunca jamais ninguém nada nenhum nenhuma sem", ro: "nu n niciodată nimeni nimic niciun nicio nici fără", ru: "не ни нет никогда никто ничего без нельзя",
  sk: "nie ne nikdy nikto nič žiadny žiadna bez nemá nebol nebola ani", sl: "ne ni niso nima nimajo nikoli nihče nič brez niti", sv: "inte ej aldrig ingen inget inga utan varken",
  tr: "değil yok hiç asla hayır ne", uk: "не ні немає ніколи ніхто нічого без нема", vi: "không chẳng chưa đừng chả", zh: "不 没 沒 没有 沒有 无 無 未 非 别 否 不是 不会 不能"
});

/** Number words, in the languages the lists know. An article that is also "one" ("un", "ein") is left out; "ять" is what is left of "п'ять". */
const NUMBER_WORDS = table({
  en: "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred hundreds thousand thousands million millions billion half double twice once first second third dozen",
  ro: "doi două trei patru cinci șase șapte opt nouă zece unsprezece doisprezece douăsprezece treisprezece paisprezece cincisprezece șaisprezece șaptesprezece optsprezece nouăsprezece douăzeci treizeci patruzeci cincizeci șaizeci șaptezeci optzeci nouăzeci sută sute mie mii milion milioane miliard miliarde jumătate dublu triplu primul prima",
  de: "zwei drei vier fünf sechs sieben acht neun zehn elf zwölf zwanzig dreißig vierzig fünfzig hundert tausend million millionen milliarde hälfte doppelt",
  es: "dos tres cuatro cinco seis siete ocho nueve diez once doce veinte treinta cuarenta cincuenta cien cientos mil millón millones mitad doble",
  fr: "deux trois quatre cinq six sept huit neuf dix onze douze vingt trente quarante cinquante cent cents mille million millions milliard moitié double",
  it: "due tre quattro cinque sei sette otto nove dieci undici dodici venti trenta quaranta cinquanta cento mille mila milione milioni metà doppio",
  uk: "два дві три чотири ять шість сім вісім десять двадцять тридцять сорок ятдесят сто тисяча тисячі тисяч мільйон мільйони половина", ru: "два две три четыре пять шесть семь восемь девять десять двадцать тридцать сорок пятьдесят сто тысяча тысячи тысяч миллион миллионы половина",
  zh: "一 二 两 兩 三 四 五 六 七 八 九 十 百 千 万 萬 亿 億 半", ja: "一 二 三 四 五 六 七 八 九 十 百 千 万 億 半"
});

/** Words that name a public office or a public body, by their beginning, so that "minister" and "ministerul" are both seen; with "=", the word alone. */
const OFFICES: ReadonlyMap<string, readonly string[]> = new Map(Object.entries({
  en: "mayor minister ministry president parliament senat government judge court tribunal police prosecutor governor council commission embassy ambassador ombudsman",
  ro: "primar primăr ministr minister președin parlament senat guvern judecăt judecat tribunal curte curții poliți procuror parchet prefect consiliu consilier comisi ambasad avocatul",
  de: "bürgermeister minister präsident parlament bundestag regierung richter gericht polizei staatsanwalt", es: "alcald ministr president parlament senad gobierno juez jueza tribunal policía fiscal",
  fr: "maire ministr ministèr président parlement sénat gouvernement juge tribunal police procureur préfet préfecture", it: "sindac ministr president parlament senat governo giudic tribunal polizia procurator prefett",
  uk: "мер= міністр президент парламент уряд суд поліці прокур губернатор", ru: "мэр министр президент парламент правительств суд полици прокур губернатор", zh: "市长 部长 总统 主席 法院 法官 政府 警察 检察", ja: "市長 大臣 首相 知事 裁判所 裁判官 政府 警察 検察"
}).map(([language, words]) => [language, list(words)]));
/** Beginnings of ordinary words that OFFICES would take for an office. */
const NOT_AN_OFFICE = new Set(list("courtesy courteous courtyard judged judgement judgment jugement судно судьба primară primare"));

export type HeavyKind = "NEGATION" | "NUMBER" | "OFFICE";
export type HeavyWord = Readonly<{ kind: HeavyKind; fold: string; start: number; end: number }>;
/** The words of a text that carry a claim by themselves, in order: its negations, its numbers (in digits or words) and its public offices. */
export function heavyWordsOf(text: string, language: string): readonly HeavyWord[] {
  const own = languageOf(language);
  const negations = NEGATIONS.get(own);
  const numbers = NUMBER_WORDS.get(own);
  const offices = OFFICES.get(own) ?? [];
  const found = wordsOf(text, language).flatMap((word): readonly HeavyWord[] => {
    const at = { fold: word.fold, start: word.start, end: word.end };
    if (/[0-9]/u.test(word.fold)) return [{ kind: "NUMBER", ...at }];
    // "no. 5" is a number's own sign, not a "no".
    if (word.fold === "no" && /^\.?\s*\p{Nd}/u.test(text.slice(word.end))) return [];
    if (negations?.has(word.fold) === true) return [{ kind: "NEGATION", ...at }];
    if (numbers?.has(word.fold) === true) return [{ kind: "NUMBER", ...at }];
    if (!NOT_AN_OFFICE.has(word.fold) && offices.some((office) => office.endsWith("=") ? word.fold === office.slice(0, -1) : word.fold.startsWith(office))) return [{ kind: "OFFICE", ...at }];
    return [];
  });
  // "isn't", "won't": the English negation written onto the verb.
  const contracted = own !== "en" ? [] : [...text.matchAll(/(?<=\p{L})n['’]t(?!\p{L})/giu)].map((match): HeavyWord => ({ kind: "NEGATION", fold: "nt", start: match.index, end: match.index + match[0].length }));
  return Object.freeze([...found, ...contracted].sort((a, b) => a.start - b.start));
}

const CURRENCY = "lei|leu|ron|eur|euros?|usd|gbp|chf|dollars?|dolari|dolar|pounds?|lire|zł|pln|kč|czk|eurot|forint|ft|huf|kr|sek|dkk|лв|bgn|грн|гривень|гривні|uah|руб|рублей|元|円|원|₺|try|tl|rp|idr";
/** Money, percentages and measures: a figure beside one of these is part of what the debate says, never a personal detail. */
export const AMOUNT = new RegExp(`(?:[$€£¥₴₽₹₪₩₺]|(?<![\\p{L}])(?:${CURRENCY})(?![\\p{L}]))\\s?\\p{Nd}|\\p{Nd}[\\p{Nd}.,\\u00a0\\u202f]{0,24}\\s?(?:[%$€£¥₴₽₹₪₩₺]|(?:de\\s)?(?:percent|per cent|la sută|${CURRENCY}|kg|km|m²|mp)(?![\\p{L}]))`, "giu");

const inLanguage = (rows: Readonly<Record<string, string>>): ((word: string, language: string) => boolean) => {
  const words = new Map(Object.entries(rows).map(([language, line]) => [language, new Set(line === "" ? [] : list(line))]));
  return (word, language) => words.get(languageOf(language))?.has(word) === true;
};
/** Each takes a folded word. */
export const isArticle = inLanguage(ARTICLES);
export const isPlaceLink = inLanguage(PLACE_LINKS);
export const isAddressWord = inLanguage(ADDRESS_WORDS);
export const isStreetWord = inLanguage(STREET_WORDS);
export const isContactWord = inLanguage(CONTACT_WORDS);
export const isAndOrWord = inLanguage(AND_OR_WORDS);
/** Whether code knows how a language goes on with a list. */
export const knowsAndOr = (language: string): boolean => AND_OR_WORDS[languageOf(language)] !== undefined;
export const opensAQuestion = inLanguage(QUESTION_OPENERS);
const isTitleWord = inLanguage(TITLE_WORDS);
const HOLDERS: ReadonlyMap<string, readonly string[]> = new Map(Object.entries(OFFICE_HOLDERS).map(([language, words]) => [language, list(words)]));
/** Whether a word names somebody by a public office: "Mayor", "ministrul". */
export const isOfficeHolder = (word: string, language: string): boolean => !NOT_AN_OFFICE.has(word)
  && (HOLDERS.get(languageOf(language)) ?? []).some((office) => office.endsWith("=") ? word === office.slice(0, -1) : word.startsWith(office));
/** Languages that write "street" onto the street's name: "Musterstraße 5". */
const STREET_ENDINGS = table({ de: "straße strasse str weg platz gasse allee ring ufer", nl: "straat laan weg plein kade gracht", sv: "gatan gata vägen väg torget", da: "gade vej allé plads stræde", fi: "katu tie kuja" });
export const endsAsAStreet = (word: string, language: string): boolean => [...(STREET_ENDINGS.get(languageOf(language)) ?? [])].some((ending) => word.length > ending.length + 1 && word.endsWith(ending));
export const isPossessive = inLanguage(POSSESSIVES);
/**
 * Whether the last of some words is a title that belongs to the name after it: "Mrs", "doamna". In English only with its capital ("I miss Ana").
 * A word that is also a relative's ("meine Frau Ana") is a title only where nothing says whose.
 */
export function endsWithATitle(before: readonly Word[], language: string): boolean {
  const word = before.at(-1);
  if (word === undefined || !isTitleWord(word.fold, language) || isArticle(word.fold, language) || (languageOf(language) === "en" && !word.capital)) return false;
  return !isKin(word.fold, language) || (word.capital && !isPossessive(before.at(-2)?.fold ?? "", language) && languageOf(language) === "de");
}
const isKin = inLanguage(KIN_WORDS);
/** The word each form of a role ends with: "the tenant", "chiriașei". */
const endingWords = (forms: readonly string[]): readonly string[] => forms.flatMap((form) => foldWord(form).split(/[\s'’]+/u).at(-1) ?? []);
/** Whether a word is one of a role's own words: "landlord" says the role LANDLORD. */
export const saysTheRole = (word: string, role: StandInRole, language: string): boolean => endingWords(standInsOf(languageOf(language))[role] ?? []).includes(word);
const ROLE_WORDS = new Map(STAND_IN_LANGUAGES.map((language) => [language, new Set(Object.entries(standInsOf(language)).filter(([role]) => isPersonRole(role as StandInRole))
  .flatMap(([, forms]) => endingWords(forms)))]));
export const isKinWord = isKin;
/** Whether a word says who a person is by role or family: "my sister", "the tenant", "vecina". */
export const isRoleWord = (word: string, language: string): boolean => isKin(word, language) || ROLE_WORDS.get(languageOf(language))?.has(word) === true;

const actsInRomanian: ReadonlySet<string> = new Set(list(ROMANIAN_WHO_ACTS));
const openingWordsAct: ReadonlySet<string> = new Set(OPENING_WORDS_ACT.split(" "));
/**
 * Whether a word for a relative or a role, opening a sentence, can only be who the sentence says something about. "Surorii mele Ana Pop i-a
 * furat banii": there the bent word is whom Ana Pop stole from. Where code cannot tell the form of the word, the answer is no.
 */
export const opensAsWhoActs = (word: string, language: string): boolean => openingWordsAct.has(languageOf(language)) || (languageOf(language) === "ro" && actsInRomanian.has(word));

/* ----------------------------------------------------------------- a first word before a surname */

const isOpener = inLanguage(SENTENCE_OPENERS);
export const knowsOpeners = (language: string): boolean => SENTENCE_OPENERS[languageOf(language)] !== undefined;
const namesEverywhere: ReadonlySet<string> = new Set(list(NAMES_THAT_ARE_WORDS["*"]!));
const isNameOfItsLanguage = inLanguage(NAMES_THAT_ARE_WORDS);
/** Whether a word is a first name too, whatever else it means: "Mark", "Will", "Rosa". */
export const isAlsoAName = (word: string, language: string): boolean => namesEverywhere.has(word) || isNameOfItsLanguage(word, language);
/** English and German questions open with these ("Will Popescu pay?"); any other sentence that does opens with a name. */
const ONLY_IN_A_QUESTION: ReadonlySet<string> = new Set(["will", "may"]);
const namesInIng: ReadonlySet<string> = new Set(NAMES_IN_ING.split(" "));
/** Whether a word is one that sentences begin with, and no first name: "Did", "Dacă", "Knowing". */
export const opensSentences = (word: string, language: string, isQuestion: boolean): boolean => ONLY_IN_A_QUESTION.has(word) ? isQuestion && isOpener(word, language)
  : isOpener(word, language) || (languageOf(language) === "en" && word.length > 4 && word.endsWith("ing") && !namesInIng.has(word));
const firstNames: ReadonlySet<string> = new Set(list(COMMON_FIRST_NAMES));
/** Whether a word is a common first name and no other word. */
export const isAFirstName = (word: string): boolean => firstNames.has(word);
const isDoneToAPerson = inLanguage(DONE_TO_A_PERSON);
const whoDoesIt: ReadonlySet<string> = new Set(WHO_DOES_IT.split(" "));
/** Whether a word typed small says what somebody does to the person named after it: "evict". `before`: the word before it. */
export const saysWhatIsDone = (word: string, before: string | undefined, language: string): boolean => isDoneToAPerson(word, language) && (!isAlsoAName(word, language) || (before !== undefined && whoDoesIt.has(before)));
const germanNouns: readonly string[] = list(GERMAN_NOUNS_BEFORE_A_NAME);
/** Whether a German noun says what the person named after it is, or what of theirs is meant: "Rechtsanwalt", "Fall". */
export const isGermanNounBeforeAName = (word: string): boolean => germanNouns.some((noun) => word === noun || (noun.length > 5 && word.endsWith(noun)));
/** "In March", "în Cluj": a month or a town follows, never a person. */
export const isInAPlace = inLanguage(IN_A_PLACE);
/** "Last June", "bulan Juli": a month follows. "On Sunday", "hari Kamis": a day does. */
export const comesBeforeAMonth = inLanguage(BEFORE_A_MONTH);
export const comesBeforeADay = inLanguage(BEFORE_A_DAY);

/**
 * How a name bends, by language: endings written after the whole name (`after`) and endings that take the place of its last vowel (`swap`:
 * "Ana", "Anei"). Only the common ones; a name whose middle changes ("Petar", "Petra") is not found, so the AI is asked for every form it sees.
 */
type Bends = Readonly<{ after: readonly string[]; swap: readonly string[] }>;
const bends = (after: string, swap: string): Bends => Object.freeze({ after: after === "" ? [] : list(after), swap: swap === "" ? [] : list(swap) });
const SLAVIC = bends("a u e i y om em ovi ov ova ové ou ě em", "a y i e u o ou om ie ę ą ej ě í ii á é ova ové ovou");
const CYRILLIC = bends("а у ом ем ові еві ов ова е я ю і и", "а и і у ю о е ою ею єю ій ої й я ы ей ой ую юю ая яя");
const BENDS: ReadonlyMap<string, Bends> = new Map(Object.entries({
  en: bends("s", ""), de: bends("s ens", ""), sv: bends("s", ""), da: bends("s", ""), nl: bends("s", ""), ro: bends("ul ului ui ule lui i ii ilor", "ei ii i e o ă a iei ie"),
  hu: bends("t nak nek val vel hoz hez ban ben ba be ra re rol ról tól ért et ot at ék éval jának jára", "át ának ával ára ának án áról ától áért é ének ével ét"),
  fi: bends("n a ä lla llä lle lta ltä ssa ssä sta stä in en ia iin", ""), et: bends("i t le l lt s st ga ta le", ""), tr: bends("in ın un ün nin nın nun nün e a ye ya i ı yi yı de da den dan le la yla yle", ""),
  ko: bends("은 는 이 가 을 를 의 에게 와 과 도 씨 씨는 씨가 씨의 님", ""), pl: SLAVIC, cs: SLAVIC, sk: SLAVIC, hr: SLAVIC, sl: SLAVIC, bg: CYRILLIC, uk: CYRILLIC, ru: CYRILLIC,
  el: bends("", "α ας η ης ο ος ου ον ε ες"), lt: bends("", "o ui ą e ai os ės ei ę io iui į y"), lv: bends("", "a am u ā as ai e es ei ē i im ī"), mt: bends("", ""), ga: bends("", "")
}));
const PLAIN_BENDS = bends("s", "");
/** Whether a language writes who does something and to whom onto the noun: there the same word before a name may be either. */
export const bendsItsNouns = (language: string): boolean => { const own = BENDS.get(languageOf(language)) ?? PLAIN_BENDS; return own.after.length + own.swap.length > FEW_BENDS; };
/** Whether a word is a name's word, bent or not. A figure is only itself. */
export function sameWord(word: string, name: string, language: string): boolean {
  if (word === name) return true;
  // No name here bends in its first letter, and most words of a page end the comparison at it.
  if (word[0] !== name[0] || /[0-9]/u.test(name) || [...name].length < 2) return false;
  const own = BENDS.get(languageOf(language)) ?? PLAIN_BENDS;
  if (word.startsWith(name) && own.after.includes(word.slice(name.length))) return true;
  // "Popescu", "Popeștii", "Popeștilor": a Romanian family.
  if (languageOf(language) === "ro" && name.endsWith("escu") && ["esti", "estii", "estilor"].includes(word.slice(name.length - 4)) && word.startsWith(name.slice(0, -4))) return true;
  // A language that writes many endings onto a name: the AI may have named only a bent form, so both words may be bent.
  if (own.after.length + own.swap.length <= FEW_BENDS) return false;
  let shared = 1;
  while (shared < word.length && word[shared] === name[shared]) shared++;
  for (let stem = shared; stem >= Math.max(2, shared - LONGEST_BEND); stem--) {
    const [ending, other] = [word.slice(stem), name.slice(stem)];
    if (own.swap.includes(ending) && own.swap.includes(other)) return true;
    if (stem > 2 && (ending === "" || own.after.includes(ending)) && (other === "" || own.after.includes(other))) return true;
  }
  return false;
}
/** English "s" and the like: there a name that ends in "s" ("Mills") is no bent "Mill". */
const FEW_BENDS = 2;
const LONGEST_BEND = 5;

/** Words after a comma that need it: "my sister, who ...", "my sister, and ...". A language that is not here keeps its comma. */
const NEEDS_THE_COMMA = table({
  en: "who whom whose which that where when while and or but nor so because if as although", ro: "care cui ce pe a al ai ale și sau dar iar ci ori unde când deși fiindcă pentru dacă deoarece", fr: "qui que qu dont où et ou mais ni car lequel laquelle",
  es: "que quien quienes cuyo cuya donde y e o u pero ni porque", it: "che chi cui dove e ed o ma né perché", pt: "que quem cujo cuja onde e ou mas nem porque",
  de: "der die das den dem dessen deren denen welche welcher welches wo und oder aber sondern weil dass ob wenn als", nl: "die dat wie waar en of maar want omdat als toen"
});
export const commaMayGoBefore = (word: Word | undefined, language: string): boolean => {
  const needs = NEEDS_THE_COMMA.get(languageOf(language));
  // In Romanian "mea" and the like follow their noun, and without its accent "să" reads like one of them.
  const possessive = word !== undefined && languageOf(language) !== "ro" && isPossessive(word.fold, language);
  return word !== undefined && needs !== undefined && !word.capital && !needs.has(word.fold) && !isArticle(word.fold, language) && !possessive && !/[0-9]/u.test(word.fold);
};

/**
 * The names of the months as a language writes them alone and in a date ("березень", "березня"), whole and short, folded.
 * They come from the runtime's own calendar, so that every language of the site has them.
 */
export function monthsOf(language: string): ReadonlySet<string> {
  const own = languageOf(language);
  const known = months.get(own);
  if (known !== undefined) return known;
  const found = new Set<string>();
  for (const length of ["long", "short"] as const) {
    for (const options of [{ month: length }, { month: length, day: "numeric" }] as const) {
      const format = new Intl.DateTimeFormat(own, { ...options, timeZone: "UTC", calendar: "gregory" });
      for (let month = 0; month < 12; month++) {
        const name = format.formatToParts(Date.UTC(2021, month, 5)).find((part) => part.type === "month")?.value ?? "";
        for (const word of wordsOf(name, own)) if (!/[0-9]/u.test(word.fold)) found.add(word.fold);
      }
    }
  }
  months.set(own, found);
  return found;
}
const months = new Map<string, ReadonlySet<string>>();
/** The names of the days of the week, whole, folded. */
export function weekdaysOf(language: string): ReadonlySet<string> {
  const own = languageOf(language);
  const known = weekdays.get(own);
  if (known !== undefined) return known;
  const format = new Intl.DateTimeFormat(own, { weekday: "long", timeZone: "UTC", calendar: "gregory" });
  const found = new Set(Array.from({ length: 7 }, (_, day) => format.format(Date.UTC(2021, 0, day + 1))).flatMap((name) => wordsOf(name, own).map((word) => word.fold)));
  weekdays.set(own, found);
  return found;
}
const weekdays = new Map<string, ReadonlySet<string>>();
/** Whether a word after a comma belongs to what stands before it: "my sister, who works". */
export const goesOnAfterAComma = (word: string, language: string): boolean => NEEDS_THE_COMMA.get(languageOf(language))?.has(word) === true;

/** The Romanian word before a man's name in the genitive ("lui Ion"): it goes and comes with the name. */
export const ARTICLE_BEFORE_A_NAME: ReadonlyMap<string, ReadonlySet<string>> = new Map([["ro", new Set(["lui"])]]);
