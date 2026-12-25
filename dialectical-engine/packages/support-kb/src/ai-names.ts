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

/** What follows "AI" in one of those names, wherever its line breaks. */
const REST_OF_A_PAGE_NAME = PAGE_NAMES.map((name) => {
  const rest = name.slice("AI".length).split(/[ -]+/u).map(escaped).join("[- \\n]*");
  return /[A-Za-z]$/u.test(name) ? `${rest}${END}` : rest;
}).join("|");

/** In one word, with a hyphen, a dot or an underscore, "OpenAI" is always the company. "IA" is how Spanish, French and others write "AI". */
const JOINED = "(?: ?[-_]|[-_] ?|\\.)?";

/*
 * Two patterns, one for each way to look at capitals. Never one pattern with the capitals switched off for a part of it, "(?i:...)": the
 * engine that runs this compiles such a part wrongly once the pattern has been used a few times, and then misses "DeepSeek" and "Qwen".
 */
const IN_ANY_CASE = new RegExp(`${START}(?:${[
  `open${JOINED}(?:ai|ia)`,
  // In two words it is the company wherever it stands, unless the words that follow make it the way to one of our own pages: "Open AI
  // transparency" is an instruction; "Open AI models", "Open AI is ..." and "Open AI" alone are the name.
  `open (?:ai|ia)(?!${REST_OF_A_PAGE_NAME})`,
  // "anthropic" is an English adjective in one expression.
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
  // An ending only after the capitals: "openair" is an adjective.
  `(?:Open|OPEN|open)(?:${JOINED}| )(?:AI|IA)[a-z]{1,5}`,
  // "OpenAl", with the small letter that looks like a capital I.
  "OpenAl",
  "[A-Za-z]{0,12}GLM",
  "Mi[- ]?Mo(?:[Vv]\\d)?",
  // "from A to Z AI ..." is no company; neither is "... to Z. AI models ...".
  "(?<!\\bA(?:-| - | \\p{L}{1,3} ))Z[- ]?AI",
  `Perplexity(?:AI|${ENDING})|PERPLEXITY`,
  "(?:Meta|Google)[- ](?:Llama|Gemini|AI)|Mistral[- ]AI|(?:Gemini|Mistral|Grok)[- ]\\d|Llama(?:[- ]?\\d{1,2}[.,]\\d|-\\d)"
].join("|")})${END}`,"u");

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

/**
 * Whether an answer names an AI company or model. The assistant never does: any AI provider on the Provider Register may do any job, so a
 * name in an answer is a guess, and the Register is the one place that names them.
 */
export function namesAiProduct(text: string): boolean {
  const value = text.normalize("NFKC")
    // Nothing invisible, and no marks of bold or code around half a name.
    .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}*`]/gu,"")
    // A long dash parts two clauses. Every other dash as "-": "GPT‑6" is written with a non-breaking hyphen as often as not.
    .replace(/[\u2014\u2015]/gu," , ").replace(/[\p{Pd}\u2212]/gu,"-")
    // One space for any run of them; one line's end stays (a name may go on after it), an empty line parts two paragraphs.
    .replace(/[^\S\n]+/gu," ").replace(/ ?\n ?/gu,"\n").replace(/\n{2,}/gu,"\n\n")
    // A line may end inside "Open AI" only after a capital: "... stays open" and "AI models ..." on the next line are two sentences.
    .replace(/(?<![A-Za-z])(Open|OPEN)\n(?=A[Ii.]|IA)/gu,"$1 ")
    .replace(/(?<![A-Za-z])(?:A[. ]I|a\.i)\b\.?/gu,"AI");
  const latin = value.replace(LOOKALIKE,(letter) => LOOKALIKES[letter]!);
  return [value,latin].some((written) => IN_ANY_CASE.test(written) || AS_WRITTEN.test(written)) || OTHER_SCRIPTS.test(value);
}
