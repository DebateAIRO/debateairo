import { foldLookAlike } from "./public-dig-check-prompt.js";

/**
 * WHAT CODE KNOWS OF WORDS when it holds a cleaned version of a debate to its rules (cleaned-version-guards.ts): how a text splits into
 * words, which words turn a claim round ("not"), which are numbers, which name a public office, and how a name bends in a language.
 *
 * The lists are short and will miss words. They are not what keeps a claim whole: the guard that does (every word outside a named detail
 * stays, and a new word comes only from the detail's stand-in) needs no list and works in every language. The lists only catch what an AI
 * could hide INSIDE a detail it names.
 */

/** A language tag's first part, lower case: "ro-RO" reads as "ro". */
export const languageOf = (tag: string): string => tag.toLowerCase().split(/[-_]/u)[0] ?? "";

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
/** One word as compared: compatibility form, lower case, no accents, look-alike letters as their Latin twin, digits of any script as 0 to 9. */
export const foldWord = (word: string): string => /^[\x20-\x7e]*$/u.test(word) ? word.toLowerCase() : word.normalize("NFKC").toLocaleLowerCase("und").normalize("NFD").replace(LOOSE_MARKS, "").normalize("NFC")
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
const NOT_AN_OFFICE = new Set(list("courtesy courteous courtyard judgement judgment jugement судно судьба primară primare"));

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
  const contracted = own !== "en" ? [] : [...text.matchAll(/\p{L}+n['’]t(?!\p{L})/giu)].map((match): HeavyWord => ({ kind: "NEGATION", fold: "nt", start: match.index, end: match.index + match[0].length }));
  return Object.freeze([...found, ...contracted].sort((a, b) => a.start - b.start));
}

/** Money, percentages and measures: a figure beside one of these is part of what the debate says, never a personal detail. */
export const AMOUNT = /(?:[$€£¥₴₽₹₪₩]\s?\p{Nd}[\p{Nd}.,\s]*)|(?:\p{Nd}[\p{Nd}.,\s]*(?:%|[$€£¥₴₽₹₪₩]|(?:percent|per cent|la sută|lei|leu|ron|eur|euro|euros|usd|dollars?|dolari|pounds?|грн|гривень|гривні|元|円|kg|km|m²|mp)(?![\p{L}])))/giu;

/**
 * The words that may come or go beside a detail, because a stand-in needs another article or another "in" than a name does: articles and
 * plain words of place. Never one that says who does what to whom ("to", "by", "for") or how sure a thing is ("may"). In a language that is
 * not here, none may.
 */
const SMALL_WORDS = table({
  en: "a an the at in on", ro: "un o unui unei unor al a ai ale lui la din în", de: "der die das den dem des ein eine einer eines einem einen in im am an",
  es: "el la los las un una unos unas en al del", pt: "o a os as um uma em do da no na ao", it: "il lo la i gli le un uno una in al allo alla del dello della nel nella",
  fr: "le la les l un une des du de d à au en dans", nl: "de het een in op", sv: "en ett den det i på", da: "en et den det i på", hu: "a az egy",
  el: "ο η το οι τα του της τον την στο στη στην ένας έναν ενός μια", bg: "в във", uk: "у в на", ru: "в на", pl: "w we na", cs: "v ve na", sk: "v vo na", hr: "u na", sl: "v na", zh: "的 在", ja: "の"
});
export const isSmallWord = (word: Word, language: string): boolean => SMALL_WORDS.get(languageOf(language))?.has(word.fold) === true;

/**
 * How a name bends, by language: endings written after the whole name (`after`) and endings that take the place of its last vowel (`swap`:
 * "Ana", "Anei"). Only the common ones; a name whose middle changes ("Petar", "Petra") is not found, so the AI is asked for every form it sees.
 */
type Bends = Readonly<{ after: readonly string[]; swap: readonly string[] }>;
const bends = (after: string, swap: string): Bends => Object.freeze({ after: after === "" ? [] : list(after), swap: swap === "" ? [] : list(swap) });
const SLAVIC = bends("a u e i y om em ovi ov ova ové ou ě em", "y i e u o ou om ie ę ą ej ě í ii");
const CYRILLIC = bends("а у ом ем ові еві ов ова е я ю і и", "и і у ю о е ою ею єю ій ої й я ы ей");
const BENDS: ReadonlyMap<string, Bends> = new Map(Object.entries({
  en: bends("s", ""), de: bends("s ens", ""), sv: bends("s", ""), da: bends("s", ""), nl: bends("s", ""), ro: bends("ul ului ui ule lui i ii ilor", "ei ii i e o ă a iei ie"),
  hu: bends("t nak nek val vel hoz hez ban ben ba be ra re rol ról tól ért et ot at ék éval jának jára", "át ának ával ára ának án áról ától áért é ének ével ét"),
  fi: bends("n a ä lla llä lle lta ltä ssa ssä sta stä in en ia iin", ""), et: bends("i t le l lt s st ga ta le", ""), tr: bends("in ın un ün nin nın nun nün e a ye ya i ı yi yı de da den dan le la yla yle", ""),
  ko: bends("은 는 이 가 을 를 의 에게 와 과 도 씨 씨는 씨가 씨의 님", ""), pl: SLAVIC, cs: SLAVIC, sk: SLAVIC, hr: SLAVIC, sl: SLAVIC, bg: CYRILLIC, uk: CYRILLIC, ru: CYRILLIC,
  el: bends("", "α ας η ης ο ος ου ον ε ες"), lt: bends("", "o ui ą e ai os ės ei ę io iui į y"), lv: bends("", "a am u ā as ai e es ei ē i im ī"), mt: bends("", ""), ga: bends("", "")
}));
const PLAIN_BENDS = bends("s", "");
/** Whether a word is a name's word, bent or not. A figure is only itself. */
export function sameWord(word: string, name: string, language: string): boolean {
  if (word === name) return true;
  // No name here bends in its first letter, and most words of a page end the comparison at it.
  if (word[0] !== name[0] || /[0-9]/u.test(name) || [...name].length < 2) return false;
  const own = BENDS.get(languageOf(language)) ?? PLAIN_BENDS;
  if (word.startsWith(name) && own.after.includes(word.slice(name.length))) return true;
  if (own.swap.length === 0) return false;
  // The Greek eta is an "n" once look-alike letters are folded.
  const stem = name.replace(languageOf(language) === "el" ? /^(.{2,}?)[aeiounω]σ?$/u : /^(.{2,}?)[aeiouyиыіюяє]s?$/u, "$1");
  return stem !== name && word.startsWith(stem) && own.swap.includes(word.slice(stem.length));
}

/** The Romanian word before a man's name in the genitive ("lui Ion"): it goes and comes with the name. */
export const ARTICLE_BEFORE_A_NAME: ReadonlyMap<string, ReadonlySet<string>> = new Map([["ro", new Set(["lui"])]]);
