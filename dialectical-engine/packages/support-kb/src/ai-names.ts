import { SUPPORT_AI_PAGE_NAMES } from "./ui-labels.js";

/**
 * The names an answer of the assistant may not carry: the AI companies the site has called, the makers of their models, and the names and
 * model numbers that belong to them alone, in the spellings a reader still takes for the name (other capitals, a space, a hyphen or a
 * line's end inside it, a grammatical ending, a web address, another alphabet).
 *
 * Names that are also ordinary words or people's names (Luna, Haiku, Sonnet, Opus, Gemini, Mistral, Llama) count only with what makes them a
 * model, such as a version. "Mimo" is a word in Czech, Slovak and Lithuanian, "perplexity" one in English. Companies people sign in or
 * browse with (Google, Apple, Amazon, Microsoft) are left out. A good answer must not be lost to one of them.
 */

/** Between the parts of a name: nothing, a space, a line's end, a hyphen, a dot or an underscore. */
const GAP = "[-_. \\n]?";
/** The letters around a name are looked at as Latin ones, so it is found inside Japanese or Chinese text, which has no spaces. */
const START = "(?<![A-Za-z0-9])";
const END = "(?![A-Za-z])";
/** A name goes on in many languages ("Claudem", "Anthropicu", "DeepSeeku"), and in names of products ("ClaudeAI"). */
const ENDING = "[a-z]{0,5}";

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu,"\\$&");

/**
 * The names that begin with "AI" and that a person can be told to open: the site's own, and those the help articles and the legal texts
 * write out in the languages in which "open" is a verb (English and Dutch).
 */
const PAGE_NAMES: readonly string[] = [...SUPPORT_AI_PAGE_NAMES,
  "AI Provider Register","AI providers and international transfers","AI-aanbieders en internationale doorgiften"];

/** Each letter in both capitals, for a pattern that elsewhere looks at capitals. */
const anyCapitals = (value: string) => value.replace(/\p{L}/gu,(letter) => {
  const [small,big] = [letter.toLowerCase(),letter.toUpperCase()];
  return small === big ? letter : `[${small}${big}]`;
});
/** What follows "AI" in some of those names, whatever its capitals and wherever the line breaks. */
const restOf = (names: readonly string[]) => names.map((name) => {
  const rest = name.slice("AI".length).split(/[ -]+/u).map((word) => anyCapitals(escaped(word))).join("[- \\n]*");
  return /[A-Za-z]$/u.test(name) ? `${rest}${END}` : rest;
}).join("|");
const REST_OF_A_PAGE_NAME = restOf(PAGE_NAMES);
/** Without the fold "AI calls": "... then Open AI calls are made" are calls to the company. */
const REST_OF_A_PAGE = restOf(PAGE_NAMES.filter((name) => !/^AI(?: calls|-aanroepen)$/u.test(name)));

const eitherCapital = (words: string) => words.split("|").map((word) => `[${word[0]!.toUpperCase()}${word[0]!}]${word.slice(1)}`).join("|");
/**
 * After these words "Open", inside a sentence, is something to press or choose. English and Dutch only: in no other language of the site is
 * "open" the word on a button. "press" and "dan" are other words too ("the press", "beter dan"), and "we choose" tells the person nothing, so
 * some count only where an instruction stands: at the start, after a mark, or after a word such as "and" or "can".
 */
const PRESS = `(?<!(?<!\\p{L})(?:${eitherCapital("the|a|de|we|they|wij|ze")}) )(?:${eitherCapital("click|click on|tap|tap on|press|press on|klik|klik op|klikt u op|tik op|druk op")})`;
const CHOOSE = `(?:(?<![\\p{L}\\p{N}'’] ?)(?:${eitherCapital("choose|select|pick|kies|selecteer|dan")})`
  + `|(?<=(?<!\\p{L})(?:${eitherCapital("and|or|then|can|to|should|must|may|please|now|just|you|en|of|dan|nu|kunt u|kun je")}) )(?:${eitherCapital("choose|select|pick|kies|selecteer|dan")})`
  + `|${eitherCapital("then|daarna|vervolgens")})`;

/**
 * Where the name of a page ends inside a sentence: before a mark, a line's end, or a word with which an instruction goes on. Before any other
 * word it is part of a longer name or the subject of a sentence, and then the company's ("Open AI transparency standards", "... rules apply").
 * So it is before the rest of an address, the sign of a trade mark, and another name ("... and Google").
 */
const NAME_ENDS = `(?: (?:page|link|button|pagina|knop)(?!\\p{L}))?(?![*_\`]*(?:['’./]\\p{L}|-?[\\p{L}\\p{N}]| ?(?:[®©]|\\((?:TM|R|C)\\))|(?: |\\n(?=\\p{Ll}))(?!(?:`
  + "(?:and|or|en)(?! (?!AI )\\p{Lu})|from|in|at|on|under|below|near|to|for|if|when|next|here|there|now|again|onderaan|bovenaan|onder|op|bij|via|vanuit|aan|om|voor|naar|als|hier|daar|nu"
  + ")(?!\\p{L}))[\\p{L}\\p{N}]))";

/** In one word, with a hyphen, a dot or an underscore, "OpenAI" is always the company. "IA" is how Spanish, French and others write "AI". */
const JOINED = "(?: ?[-_]|[-_] ?|\\.)?";

/*
 * Two patterns, one for each way to look at capitals. Never one pattern with the capitals switched off for a part of it, "(?i:...)": the
 * engine that runs this (seen on Node 26.8.2) compiles such a part wrongly once the process has compiled much pattern code of any kind, and
 * then misses "DeepSeek" and "Qwen".
 */
const IN_ANY_CASE = new RegExp(`${START}(?:${[
  `open${JOINED}(?:ai|ia)`,
  // In two words it is the company wherever it stands, unless the words that follow make it the way to one of our own pages: "Open AI
  // transparency" is an instruction; "Open AI models", "Open AI is ..." and "Open AI" alone are the name.
  `open (?:ai|ia)(?!${REST_OF_A_PAGE_NAME})`,
  // "anthropic" is an English adjective in one expression; with a capital it is the company there too.
  `anthropic(?! principle${END})${ENDING}`,
  // Claudette and Claudel are people.
  `claude(?!tt|l${END}|ll)${ENDING}`,
  `deep${GAP}(?:infra|seek)|deepinfr[a-z]{1,3}|deepseek${ENDING}`,
  `[a-z]{0,12}${GAP}g\\.?p\\.?t${ENDING}`,
  `glm${GAP}\\d`,
  "(?:qwen|tongyi|qianwen)[a-z]*",
  `(?:xiaomi|zhipu|alibaba)(?:mimo|${ENDING})`,
  "z\\.ai|zai-org",
  // In small letters only the model number tells it from the everyday "mimo" ("mimo v 2 případech").
  "mimo[- ]?v\\d",
  `perplexity${GAP}(?:ai|api|com|search|sonar)`,
  // A decimal version or a hyphenated one: "Sonnet 18" is a poem, "Opus 5" a piece of music.
  "(?:haiku|sonnet|opus)(?:[- ]?\\d{1,2}[.,]\\d|-\\d)"
].join("|")})${END}`,"iu");

const AS_WRITTEN = new RegExp(`${START}(?:${[
  "Anthropic|ANTHROPIC",
  // An ending only after the capitals: "openair" is an adjective.
  `(?:Open|OPEN|open)(?:${JOINED}| )(?:AI|IA)[a-z]{1,5}`,
  // "OpenAl", with the small letter that looks like a capital I.
  "OpenAl",
  "[A-Za-z]{0,12}GLM",
  "Mi[- ]?Mo(?:[Vv]\\d)?",
  // "from A to Z AI ..." is no company; neither is "... to Z. AI models ...", nor "Gen Z AI ...".
  "(?<!\\bA(?:-| - | \\p{L}{1,3} )|\\b[Gg]en\\p{L}{0,8}[- ])Z[- ]?AI",
  `Perplexity(?:AI|${ENDING})|PERPLEXITY`,
  "(?:Meta|Google)[- ](?:Llama|Gemini|AI)|Mistral[- ]AI|(?:Gemini|Mistral|Grok)[- ]\\d|Llama(?:[- ]?\\d{1,2}[.,]\\d|-\\d)"
].join("|")})${END}`,"u");

/**
 * "Open AI" with its capital inside a sentence. A capital there is a name's, so it is the company even before one of our page names
 * ("The Open AI transparency hub"), unless the words around it tell the person to open that page.
 * (A Hindi word may end in a sign that is no letter.)
 */
const INSIDE_A_SENTENCE = new RegExp(`${START}(?<=[\\p{L}\\p{M}] ?)(?:${[
  `(?<!(?<!\\p{L})(?:${PRESS}|${CHOOSE}) )Open (?:AI|IA)`,
  `Open (?:AI|IA)(?!(?:${REST_OF_A_PAGE_NAME})${NAME_ENDS})`,
  `(?<=(?<!\\p{L})${CHOOSE} )Open (?:AI|IA)(?!${REST_OF_A_PAGE})`
].join("|")})${END}`,"u");

/**
 * Words after which even a small "open" is no instruction, on the same line only: a new line begins a new sentence or step ("Log in", then
 * "Open AI transparency"). "in" alone may belong to "log in", and "of" is Dutch for "or", so they do not count.
 */
const NO_INSTRUCTION = "(?<=\\b(?:by|from|through|via|with|using|uses?|(?:sent|made|written|used) in) )";
const AFTER_A_SMALL_WORD = new RegExp(`${NO_INSTRUCTION}open (?:ai|ia)${END}`,"iu");
/** A line that ends in "by" or "from" can also be broken inside a sentence, so there our page's name must end as it does inside one. */
const AFTER_A_LINE_WITH_BY = new RegExp(`(?<=\\b(?:[Bb]y|[Ff]rom)\\n)(?:[Oo]pen|OPEN) (?:[Aa]i|AI)${END}(?!(?:${REST_OF_A_PAGE_NAME})${NAME_ENDS})`,"u");
const OPEN_ON_TWO_LINES = new RegExp(`(?<![A-Za-z])open\\n(?=(?:ai|ia)(?![- ]*\\p{L}|'\\p{L}))|(?:${NO_INSTRUCTION}|(?<=\\b(?:by|from)\\n))open\\n(?=(?:ai|ia))`,"giu");

/** The same names as other alphabets write them. A word of a script with spaces stands whole, with the endings of its language. */
const OTHER_SCRIPTS = new RegExp([
  "(?<!\\p{L})(?:оу?п[еъ]?н[ -]?(?:AI|(?:[эе]й[ -]?)?(?:а[иійІ]|ии))|клод(?:а|у|е|ом|ът|ові)?|[аэе]нтроп[иі]к\\p{L}{0,2}|д[иі]п[ -]?(?:с[иі]к|[иі]нфра)\\p{L}{0,2}|перплекс[иі]т[иі]"
    + "|(?:чат|нано)?[ -]?(?:гпт|дж[иі][ -]?п[иі][ -]?т[иі])|ал[иі]баб\\p{L}{1,2}|[сш]яом[иі]|шаом[иі]|чжипу)(?!\\p{L})",
  "(?<!\\p{L})(?:κλοντ|κλωντ|ανθρ[οό]πικ|ντ[ιί]π[ -]?σικ)(?!\\p{L})",
  "(?:[أا]وبن[ -]?(?:[إاأ]يه?|AI)[ -]?(?:[آاأ]ي)?|كلود|[أا]نثروبي?ك|ديب[ -]?سيك|ديب[ -]?[إا]نفرا|بي?ربلي?كسيتي|جي[ -]?بي[ -]?تي|علي[ -]?بابا|شاومي)(?!\\p{L})",
  "(?:אופן[ -]?איי[ -]?איי|קלוד|אנתרופיק|דיפ[ -]?סיק|פרפלקסיטי|ג['׳]?י[ -]?פי[ -]?טי|עלי[ -]?באבא|שיאומי)(?!\\p{L})",
  "(?:ओपन[ -]?(?:एआई|ए\\.? ?आई|AI)|क्लॉड|ए[ंन]्?थ्रॉ?ो?पिक|डीप[ -]?(?:सीक|इन्फ्रा)|परप्लेक्सिटी|जी[ -]?पी[ -]?टी|अलीबाबा|शाओमी)(?![\\p{L}\\p{M}])",
  "オープン[ ・-]?(?:AI|エーアイ)|クロード|アン[ソス]ロピック|ディープ[ ・-]?(?:シーク|インフラ)|パープレキシティ|ジーピーティー|アリババ|シャオミ",
  "오픈[ -]?(?:AI|에이아이)|클로드|앤[트스]로픽|딥[ -]?(?:시크|씨크|인프라)|퍼플렉시티|지피티|알리바바|샤오미|큐[원웬]",
  "克[劳勞]德|深度求索|通[义義]千[问問]|千[问問](?![题題])|阿里巴巴|阿里[云雲]|智[谱譜]|小米"
].join("|"),"iu");

/** Greek and Cyrillic letters that look the same as Latin ones: "ОpenAI" with a Cyrillic "О" reads as the company. */
const LOOKALIKES: Readonly<Record<string,string>> = Object.freeze(Object.fromEntries([
  ..."АA ВB ЕE КK МM НH ОO РP СC ТT УY ХX ІI ЅS аa еe оo рp сc уy хx іi ѕs ӏl".split(" "),
  ..."ΑA ΒB ΕE ΖZ ΗH ΙI ΚK ΜM ΝN ΟO ΡP ΤT ΥY ΧX οo".split(" ")
].map(([other,latin]) => [other!,latin!])));
const LOOKALIKE = new RegExp(`[${Object.keys(LOOKALIKES).join("")}]`,"gu");

/** One way to write dashes, spaces and line ends, so that a pattern need not know them all. */
const tidy = (text: string) => text
  // A long dash with a space beside it parts two clauses. Every other dash as "-": "GPT‑6" is written with a non-breaking hyphen as often as not.
  .replace(/(?<!\S)[\u2014\u2015]|[\u2014\u2015](?!\S)/gu," , ").replace(/[\p{Pd}\u2212]/gu,"-")
  // One space for any run of them; one line's end stays (a name may go on after it), an empty line parts two paragraphs.
  .replace(/[^\S\n]+/gu," ").replace(/ ?\n ?/gu,"\n").replace(/\n{2,}/gu,"\n\n")
  // A line may end inside "Open AI" after a capital. After a small letter only where nothing goes on: "... stays open" and "AI models ..."
  // on the next line are two sentences.
  .replace(/(?<![A-Za-z])(Open|OPEN)\n(?=A[Ii.]|IA)/gu,"$1 ")
  .replace(OPEN_ON_TWO_LINES,"open ")
  .replace(/(?<![A-Za-z])(?:A[. ]I|a\.i)\b\.?/gu,"AI");

/**
 * Whether an answer names an AI company or model. The assistant never does: any AI provider on the Provider Register may do any job, so a
 * name in an answer is a guess, and the Register is the one place that names them.
 */
export function namesAiProduct(text: string): boolean {
  const written = tidy(text.normalize("NFKC").replace(/\p{Cf}/gu,""));
  // Without the signs of a trade mark, and the marks of bold or code that may stand around half a name.
  const bare = tidy(text.replace(/[™®℠©]/gu," ").normalize("NFKC").replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}*`]/gu,""));
  const latin = (value: string) => value.replace(LOOKALIKE,(letter) => LOOKALIKES[letter]!);
  // A page's name in bold or in quotes is no longer inside the sentence, so these rules read the text with its marks.
  return [written,latin(written)].some((value) => INSIDE_A_SENTENCE.test(value) || AFTER_A_SMALL_WORD.test(value) || AFTER_A_LINE_WITH_BY.test(value))
    || [written,bare,latin(written),latin(bare)].some((value) => IN_ANY_CASE.test(value) || AS_WRITTEN.test(value))
    || OTHER_SCRIPTS.test(bare);
}
