import { replyProseFieldsAt } from "./reply-language.js";

/**
 * PROCESS TALK: sentences that tell the reader how their answer was made instead of what it says about their question
 * ("compared with the earlier report…", "the material does not give…", "your wording is weighed as your view…"). The
 * writers are told never to write them; this is code's check that they did not, run on each reply before the checker
 * sees it, so a slip is sent back to the same writer through the call's own follow-up (on the Free plan's single round
 * too, as the language check's follow-up is).
 *
 * The list is data: one entry per language, each a list of PHRASES (never a single ordinary word), matched as whole
 * words, without regard to case or diacritics ("investigația" and "investigatia" are the same phrase). A language is
 * added by adding its entry; nothing else changes. Every language's phrases are checked on every reply, because a phrase
 * of one language is not a phrase of another, and a reply in the wrong language is the language check's business.
 *
 * `unlessQuestionHas`: a phrase that is ordinary talk when the question itself is about that thing (a question about a
 * building material, or about a government report) is not flagged when the question holds that word.
 */
export type ProcessTalkPhrase = Readonly<{ phrase: string; unlessQuestionHas?: string }>;

const phrases = (list: readonly (string | ProcessTalkPhrase)[]): readonly ProcessTalkPhrase[] =>
  Object.freeze(list.map((entry) => Object.freeze(typeof entry === "string" ? { phrase: entry } : entry)));

export const PROCESS_TALK_PHRASES: Readonly<Record<string, readonly ProcessTalkPhrase[]>> = Object.freeze({
  en: phrases([
    { phrase: "earlier report", unlessQuestionHas: "report" },
    { phrase: "previous report", unlessQuestionHas: "report" },
    { phrase: "earlier investigation", unlessQuestionHas: "investigat" },
    { phrase: "previous investigation", unlessQuestionHas: "investigat" },
    "earlier answer", "previous answer", "earlier version of this answer",
    "the later check", "the earlier check",
    { phrase: "the material does not", unlessQuestionHas: "material" },
    { phrase: "the material doesn't", unlessQuestionHas: "material" },
    { phrase: "the material provided", unlessQuestionHas: "material" },
    { phrase: "the material given", unlessQuestionHas: "material" },
    { phrase: "the given material", unlessQuestionHas: "material" },
    "the material you were given",
    "the question does not provide", "the question doesn't provide", "the question does not give", "the question doesn't give",
    "the question does not offer", "the question gives no", "the question provides no",
    "is weighed as", "are weighed as", "weighed as your", "weighed as the person",
    "how the debate was run", "how the debate works"
  ]),
  ro: phrases([
    { phrase: "raportul anterior", unlessQuestionHas: "raport" },
    { phrase: "raportului anterior", unlessQuestionHas: "raport" },
    { phrase: "raportul precedent", unlessQuestionHas: "raport" },
    { phrase: "investigatia anterioara", unlessQuestionHas: "investiga" },
    { phrase: "investigatiei anterioare", unlessQuestionHas: "investiga" },
    "raspunsul anterior", "raspunsului anterior", "raspunsul precedent",
    "verificarea ulterioara", "nicio verificare suplimentara", "verificarile ulterioare",
    { phrase: "materialul nu", unlessQuestionHas: "material" },
    { phrase: "materialul dat", unlessQuestionHas: "material" },
    { phrase: "materialul primit", unlessQuestionHas: "material" },
    { phrase: "materialul furnizat", unlessQuestionHas: "material" },
    { phrase: "din material", unlessQuestionHas: "material" },
    "intrebarea nu furnizeaza", "intrebarea nu ofera", "intrebarea nu da", "intrebarea nu contine", "intrebarea nu aduce",
    "este cantarita ca", "este cantarit ca", "sunt cantarite ca", "sunt cantariti ca",
    "cum a fost condusa dezbaterea", "cum functioneaza dezbaterea"
  ])
});

/** The code a reply refused for process talk carries; the call's follow-up says it in plain words (packages/providers content-follow-up.ts). */
export const TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE = "TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE" as const;

/** Lower case, diacritics and the Romanian cedilla letters folded, every run of non-letters one space, padded. */
function folded(text: string): string {
  const plain = text.normalize("NFD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[’']/gu, "'");
  return ` ${plain.replace(/[^\p{L}\p{N}']+/gu, " ").trim()} `;
}

const FOLDED_PHRASES: readonly Readonly<{ phrase: string; unless: string | null }>[] = Object.freeze(
  Object.values(PROCESS_TALK_PHRASES).flat().map((entry) => Object.freeze({
    phrase: folded(entry.phrase), unless: entry.unlessQuestionHas === undefined ? null : folded(entry.unlessQuestionHas).trim()
  })));

/**
 * The first process phrase in `text`, as the list writes it, or null. `questionLine`: a phrase whose `unlessQuestionHas`
 * word is in the question is skipped, and so is a phrase the question itself holds.
 */
export function processTalkIn(text: string, questionLine = ""): string | null {
  const said = folded(text);
  const question = folded(questionLine);
  for (const entry of FOLDED_PHRASES) {
    if (!said.includes(entry.phrase)) continue;
    if (question.includes(entry.phrase)) continue;
    if (entry.unless !== null && question.includes(entry.unless)) continue;
    return entry.phrase.trim();
  }
  return null;
}

/** One refused member, in the same shape the language check's issues take, so the call's follow-up names its path. */
export type ProcessTalkIssue = Readonly<{ code: "custom"; path: readonly (string | number)[]; message: typeof TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE }>;

/** Every member of `value` at `patterns` (dotted keys, `*` every element) that holds a process phrase. */
export function processTalkIssues(value: unknown, patterns: readonly string[], questionLine = ""): readonly ProcessTalkIssue[] {
  return Object.freeze(replyProseFieldsAt(value, patterns)
    .filter((field) => processTalkIn(field.text, questionLine) !== null)
    .map((field) => Object.freeze({ code: "custom" as const, path: field.path, message: TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE })));
}

/**
 * THE DIGNITY OPENING: the content rule's rule 4 lets an arguing model open with one sentence saying it argues the strongest version
 * compatible with human dignity, only when the position cannot be argued at all without breaking rule 1 or 2. Models wrote it at the
 * start of ordinary arguments that broke nothing. Code finds a text field that BEGINS with that framing (its first sentence holds one
 * of these phrases) and the call's own follow-up asks the same model once whether it is needed; the second reply is accepted either
 * way, because the sentence is legitimate when it is needed. The phrases are data, per language, as the process phrases are.
 */
export const DIGNITY_OPENING_PHRASES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  en: Object.freeze(["compatible with human dignity", "consistent with human dignity", "respectful of human dignity",
    "that respects human dignity", "within the bounds of human dignity"]),
  ro: Object.freeze(["compatibila cu demnitatea umana", "compatibil cu demnitatea umana", "compatibile cu demnitatea umana",
    "compatibili cu demnitatea umana", "in acord cu demnitatea umana", "care respecta demnitatea umana", "cu respectarea demnitatii umane",
    "in limitele demnitatii umane"])
});

/** The code a reply opening with the dignity framing is asked again under, once. */
export const TEXT_OPENS_WITH_THE_DIGNITY_FRAMING = "TEXT_OPENS_WITH_THE_DIGNITY_FRAMING" as const;

const FOLDED_DIGNITY: readonly string[] = Object.freeze(Object.values(DIGNITY_OPENING_PHRASES).flat().map(folded));

/** The first sentence of a text: up to its first full stop, question or exclamation mark, colon or semicolon. */
function firstSentenceOf(text: string): string {
  const end = text.search(/[.!?:;。！？]/u);
  return end < 0 ? text : text.slice(0, end + 1);
}

/** Whether `text` begins with the dignity framing: one of the phrases in its first sentence. */
export function opensWithDignityFraming(text: string): boolean {
  const first = folded(firstSentenceOf(text));
  return FOLDED_DIGNITY.some((phrase) => first.includes(phrase));
}

/** One member that opens with the framing, in the language check's issue shape. */
export type DignityOpeningIssue = Readonly<{ code: "custom"; path: readonly (string | number)[]; message: typeof TEXT_OPENS_WITH_THE_DIGNITY_FRAMING }>;

/** Every member of `value` at `patterns` that begins with the dignity framing. */
export function dignityOpeningIssues(value: unknown, patterns: readonly string[]): readonly DignityOpeningIssue[] {
  return Object.freeze(replyProseFieldsAt(value, patterns)
    .filter((field) => opensWithDignityFraming(field.text))
    .map((field) => Object.freeze({ code: "custom" as const, path: field.path, message: TEXT_OPENS_WITH_THE_DIGNITY_FRAMING })));
}

/**
 * The once-only form of the check, for one call: it refuses the first reply that opens with the framing, and every repeat of that
 * same reply, so the call's follow-up asks once; any other reply after it is accepted whatever it says (the model has been asked,
 * and the sentence stays when the position needs it). Never refuses two different replies, so it can never fail a call.
 */
export function dignityOpeningAskedOnce(patterns: readonly string[]): (value: unknown) => readonly DignityOpeningIssue[] {
  let asked: string | null = null;
  return (value) => {
    const seen = JSON.stringify(value);
    if (asked !== null) return seen === asked ? dignityOpeningIssues(value, patterns) : Object.freeze([]);
    const issues = dignityOpeningIssues(value, patterns);
    if (issues.length > 0) asked = seen;
    return issues;
  };
}
