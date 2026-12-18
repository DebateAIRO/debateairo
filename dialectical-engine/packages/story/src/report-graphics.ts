import { z } from "zod";
import {
  REPORT_GRAPHIC_COLUMN_KINDS, REPORT_GRAPHIC_KINDS, REPORT_GRAPHIC_KIND_NAMES, REPORT_GRAPHIC_LIMITS, ReportGraphicSchema,
  type ReportGraphic, type ReportGraphicEntry, type ReportGraphicKind
} from "@debateai/contract";
import {
  ANTHROPIC_TOKEN_COUNT, buildFramedPrompt, buildFramedRepairPrompt, decodeModelJson, decodedRepairsOf, parsedWithRepairs, schemaFailureLocator,
  type ContentClassification, type FramedMaterialField, type ModelReplyFacts, type PromptContract, type PromptPacket, type ProviderCallRequest,
  type RejectedProviderContent, type SentPacketCount
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import { FORBIDDEN_CHARACTERS, normalised } from "./charts.js";
import { investigationReportCallSiteKey, type ReportLanguageCheck } from "./investigation-report.js";

/**
 * THE REPORT'S GRAPHICS (design 2026-12-17, docs/superpowers/specs/2026-12-17-report-graphics-design.md). One call to the report's writer,
 * after the story: it names the kind of graphic that fits the finished answer and fills its blanks, each with the words of the answer it
 * rests on. Nothing checks it but code, so code is strict: whatever the answer does not say costs the graphic, whole. The report never
 * depends on it: a call that fails, or a reply with nothing valid in it, leaves the report as it is, with no graphic.
 */
export const REPORT_GRAPHIC_V1_CONTRACT_ID = "report.graphic.v1" as const;

/** DRAFT WORDING (the owner's before it is called final), tried on 36 answers in seven languages. */
export const REPORT_GRAPHIC_V1_INSTRUCTION = `You choose and fill the graphic of a finished report. The fields question, short_answer, answer, would_change and still_open hold what the reader reads. The graphic stands near the top of page 1, so that a busy reader sees the answer's main point at a glance. Choose it from what the answer says, never from the topic or from how the question is worded.

First ask what the answer mostly is, then take the kind that shows that:
How much is it?
- key_number: one figure is the answer, and the text gives no second figure to set beside it.
- bars: 2 to 6 figures of the same measure in the same unit, for different things. Leave out a figure that is part of another one, and one the text gives as two numbers ("5 or 6 percent").
- range: the figures are from-to figures, such as "90 to 98 percent". A from-to figure is never two bars.
- people: a share of people or things, such as "1 in 10" or "30 percent of patients".
- parts: shares that do not overlap and together make the whole (about 100 percent).
How did it change?
- trend: the same measure at 3 or more dates.
- change: the same measure before and after.
Which one?
- options: 2 to 4 named options compared on at least 2 things the text talks about.
- ranking: 3 or more options the text puts in an order.
- two_sides: real reasons on both sides (for and against, raises and lowers), and no options table fits.
It depends:
- fork: the answer turns on one condition, and the text itself says what follows in each case. Never make up the other case. A vague outcome such as "things change" is no case.
What do I do, and when?
- steps: things to do in an order the text gives. Ways to choose from are not steps.
- checklist: things to check, ask or do, in no order.
- timeline: 3 or more dated events or deadlines.
What is known?
- known: the text separates what is known from what is not known.
- claims: the question asks whether something people say is true, or rests on such a claim, and the text finds it true, partly true or false. Never for a question about what to do, when to do it, how to do it or which option to take: those have kinds of their own above.
Why, and what comes next?
- causes: several causes together explain one thing.
- chain: one thing leads to the next, then to the next.
- outlook: a look ahead, where the text separates what is already under way from what is still open.

Usually one graphic is enough. Add a second only when the text holds figures or a comparison that the first does not show, and take it from another group. Give none when the answer is about taste, right and wrong, a single plain fact or the meaning of a word, or when nothing above fits well. A missing graphic is better than a wrong one.

What you write:
- Only what the text says. No new fact, figure, case, option, date or advice. Never estimate, convert, round or add up.
- Keep every doubt. When the text says "may", "looks", "probably", "about", "for most", your words say so too.
- The title says the point of the graphic in one short sentence, not its topic.
- Each entry has a quote: 5 to 25 words in one unbroken piece, copied character for character from short_answer, answer, would_change or still_open that say what the entry says. Never use the same words for two entries.
- A figure is copied exactly as the text writes it, with its unit and with "about", "up to" or "more than" when the text has it, and it stands inside the entry's quote. It has at most 5 words.
- caution: when the text gives a warning, an exception or a limit that a reader of the graphic alone would miss, such as when to get help sooner or whom it does not fit, say it here. Otherwise leave it empty.
- Leave a table cell null when the text does not say. If more than one cell in four would be null, take another kind.
- Short, everyday words, every one of them in the language of the answer: the rows' names and the heads too.`;

/** DRAFT WORDING: the answer form, mirrored by `readReportGraphics`. */
export const REPORT_GRAPHIC_V1_ANSWER_FORM = `Return only one JSON object with exactly this form, with no text before or after it and no code fence. Every string is plain text.
{
  "graphics": [{
    "kind": ${REPORT_GRAPHIC_KIND_NAMES.map((kind) => `"${kind}"`).join(" | ")},
    "title": string of at most 14 words,
    "measure": string: for figures, what is measured, where and when, and whose figures they are when the text says; otherwise "",
    "heads": [string, ...],
    "entries": [{ "name": string, "text": string, "number": string, "number_to": string, "side": 1 | 2 | 3, "cells": [string or null, ...], "quote": string }, ...],
    "result": string of at most 20 words, or "",
    "caution": string of at most 25 words, or ""
  }]
}
graphics has 0, 1 or 2 entries. An entry holds "name", "quote" and the members its kind uses, and no others. A name has at most 8 words, a text at most 16, a cell at most 8, a head at most 4. Each kind below says how many entries it takes: when the text gives fewer, take another kind or none.
- key_number: 1 entry. name: what the figure counts. number: the figure.
- bars (2 to 6 entries), parts (2 to 5): one entry per bar or share. name: what it is. number: its figure.
- range (1 to 5): name: what it is. number: the whole from-to figure, such as "90 to 98%".
- people: 1 or 2 entries. name: who. number: the share, such as "1 in 10" or "30%".
- trend (3 to 8): one entry per date, earliest first. name: the date. number: the figure then.
- change (1 to 3): heads: the two moments. name: what changed. number: the figure before. number_to: the figure after.
- options (2 to 5): heads: the 2 to 4 options' names. One entry per thing compared. name: the thing. cells: one per option, in the order of heads.
- ranking (3 to 6): best first. name: the option. text: why it stands there.
- two_sides (2 to 6): heads: the two sides. name: the reason. text: what the text says about it, or "". side: 1 or 2.
- fork (2 to 4): name: the case, as a condition ("If you rent"). text: what follows. The title names the condition everything turns on.
- steps (3 to 6): in order. name: what to do. text: how or when, or "".
- checklist (3 to 6): name: the thing. text: why, or "".
- timeline (3 to 6): earliest first. name: the date. text: what happens.
- known (2 to 6): heads: the two columns, known first. name: the thing. text: a short reason, or "". side: 1 known, 2 not known.
- claims (1 to 5): name: the claim. text: what the text finds. side: 1 it holds, 2 it holds in part, 3 it does not hold.
- causes (2 to 5): name: the cause. text: what it does, or "".
- chain (3 to 5): in order. name: what happens. text: how it leads on, or "".
- outlook (2 to 6): heads: the two columns, already under way first. name: the thing. text: a short reason, or "". side: 1 under way, 2 still open.
result is the text's own overall finding, with its doubt: for options, ranking and two_sides where the text leans; for claims and causes the main finding. It is required for those five kinds.
Any quotation mark inside a string is escaped.`;

export const REPORT_GRAPHIC_V1_PROMPT_CONTRACT: PromptContract = Object.freeze({
  contractId: REPORT_GRAPHIC_V1_CONTRACT_ID, instruction: REPORT_GRAPHIC_V1_INSTRUCTION, answerForm: REPORT_GRAPHIC_V1_ANSWER_FORM
});
/** Sealed by apps/runner engine-contracts.ts, after everything before it. */
export const REPORT_GRAPHIC_SEALED_CONTRACTS: readonly PromptContract[] = Object.freeze([REPORT_GRAPHIC_V1_PROMPT_CONTRACT]);

/** The texts of a reply a reader meets, for the language check. */
export const REPORT_GRAPHIC_PROSE = Object.freeze(["graphics.*.title", "graphics.*.result", "graphics.*.caution", "graphics.*.entries.*.text"] as const);

/* ----------------------------------------------------------------- reading the reply */

const loose = z.string().nullish().transform((value) => (value ?? "").trim());
/** The outer shape only: each graphic is read on its own, so one bad graphic never costs the other. */
export const ReportGraphicReplySchema = z.object({ graphics: z.array(z.unknown()).max(8) });
const ReplyEntry = z.object({
  name: loose, text: loose, number: loose, number_to: loose, side: z.number().nullish(), cells: z.array(z.string().nullable()).nullish(), quote: loose
});
const ReplyGraphic = z.object({
  kind: z.enum(REPORT_GRAPHIC_KIND_NAMES), title: loose, measure: loose, heads: z.array(z.string()).nullish(), entries: z.array(ReplyEntry).min(1).max(12),
  result: loose, caution: loose
});
type ReplyGraphic = z.infer<typeof ReplyGraphic>;

/** Why a graphic was left out: a code, never the model's text. */
export type ReportGraphicDropCode = "GRAPHIC_SHAPE" | "GRAPHIC_OVER_LIMIT" | "GRAPHIC_SAME_GROUP" | "GRAPHIC_CHARACTERS" | "GRAPHIC_QUOTE_NOT_IN_TEXT"
  | "GRAPHIC_QUOTE_TWICE" | "GRAPHIC_NUMBER_NOT_IN_TEXT" | "GRAPHIC_FIGURE_NOT_IN_QUOTE" | "GRAPHIC_FIGURE_UNREADABLE" | "GRAPHIC_UNITS_DIFFER"
  | "GRAPHIC_NOT_A_WHOLE" | "GRAPHIC_NOTHING_TO_COMPARE" | "GRAPHIC_EMPTY_CELLS" | "GRAPHIC_SAME_WORDS" | "GRAPHIC_LANGUAGE";

export type ReportGraphicsReading = Readonly<{ graphics: readonly ReportGraphic[]; dropped: readonly ReportGraphicDropCode[] }>;

/** A text as it is compared: one kind of space, quote mark, apostrophe and dash, Western digits, no capitals. */
function comparable(text: string): string {
  return normalised(text.normalize("NFKC")).replace(/[‘’ʼ`´]/gu, "'").replace(/[“”„«»‟]/gu, "\"").replace(/[‐‑‒–—−]/gu, "-")
    .replace(/\p{Nd}/gu, (digit) => String(digitOf(digit))).toLowerCase();
}
/** A decimal digit of any script as 0 to 9: every script's ten digits stand in a row in Unicode, zero first. */
function digitOf(digit: string): number {
  let zero = digit.codePointAt(0)!;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1)) && digit.codePointAt(0)! - zero < 9) zero -= 1;
  return digit.codePointAt(0)! - zero;
}
const digitRuns = (text: string): readonly string[] => comparable(text).match(/\d+/gu) ?? [];

type Figure = Readonly<{ value: number; at: number; end: number }>;
/**
 * The numbers a figure states. A comma, a dot or a space before exactly three digits parts thousands ("12,000", "12.000", "12 000"), unless
 * the number opens with 0 ("0.125"); any other comma or dot is the decimal one ("2,5"). A digit that ends a Latin word is the word's ("CO2").
 */
export function graphicFiguresOf(text: string): readonly Figure[] {
  const plain = comparable(text);
  const all = [...plain.matchAll(/\d{1,3}(?:[ .,']\d{3})+(?!\d)(?:[.,]\d{1,2}(?!\d))?|\d+(?:[.,]\d+)?/gu)].map((match) => {
    const written = match[0];
    const grouped = /^[1-9]\d{0,2}(?:[ .,']\d{3})+/u.exec(written);
    const value = grouped === null ? Number(written.replace(/[ ']/gu, "").replace(",", "."))
      : Number(`${grouped[0].replace(/\D/gu, "")}${written.slice(grouped[0].length).replace(",", ".")}`);
    return { value, at: match.index, end: match.index + written.length };
  });
  const apart = all.filter((figure) => !/\p{Script=Latin}$/u.test(plain.slice(0, figure.at)));
  return apart.length === 0 ? all : apart;
}
/** The unit after and before the figures: a sign as it stands, a word by its opening letters (its ending may change with the number). */
function unitOf(text: string, figures: readonly Figure[]): string {
  const plain = comparable(text);
  const sign = /[%‰]|\p{Sc}/u.exec(plain)?.[0] ?? "";
  if (sign !== "") return `${sign}${scaleOf(plain, figures)}`;
  return scaleOf(plain, figures);
}
const scaleOf = (plain: string, figures: readonly Figure[]): string =>
  Array.from(/^[\s-]*(\p{L}[\p{L}\p{M}]*)/u.exec(plain.slice(figures.at(-1)!.end))?.[1] ?? "").slice(0, 2).join("");

/**
 * Words that loosen a figure, put back as a sign when a figure drops them. They are read only right before the figure. A language with no
 * entry here loses nothing but this repair: the instruction asks every language to keep them.
 */
const LOOSE_WORDS: readonly (readonly [string, string])[] = Object.freeze([
  ["≈", "about|around|roughly|approximately|nearly|almost|some|circa|ca|c|etwa|rund|ungefähr|fast|knapp|environ|près de|presque|autour de|aproximativ|circa|cam|"
    + "aproape|vreo|în jur de|alrededor de|unos|unas|aproximadamente|casi|cerca de|quase|circa|intorno al|quasi|ongeveer|bijna|rond|około|prawie|ok|asi|přibližně|"
    + "zhruba|téměř|približne|takmer|okolo|oko|otprilike|približno|skoro|körülbelül|mintegy|közel|noin|lähes|melkein|omkring|cirka|ungefär|nästan|næsten|"
    + "περίπου|σχεδόν|около|почти|близо|близько|майже|приблизно|примерно|yaklaşık|neredeyse|sekitar|hampir|लगभग|करीब|约|約|大约|およそ|ほぼ|약|거의|حوالي|نحو|تقريبا|כ|כמעט|בערך"],
  [">", "more than|over|at least|above|mehr als|über|mindestens|plus de|au moins|peste|cel puțin|mai mult de|más de|al menos|mais de|pelo menos|più di|oltre|almeno|"
    + "meer dan|ten minste|ponad|co najmniej|więcej niż|více než|nejméně|alespoň|viac ako|najmenej|više od|najmanje|több mint|legalább|yli|vähintään|mere end|mindst|"
    + "mer än|minst|över|πάνω από|τουλάχιστον|над|повече от|поне|понад|більше|більш ніж|более|свыше|lebih dari|en az|超过|超過|至少|以上"],
  ["<", "less than|under|below|at most|up to|fewer than|weniger als|unter|höchstens|bis zu|moins de|au plus|jusqu'à|sub|cel mult|până la|mai puțin de|menos de|hasta|"
    + "como máximo|até|no máximo|meno di|fino a|al massimo|minder dan|tot|hoogstens|poniżej|mniej niż|najwyżej|do|méně než|nejvýše|až|menej ako|najviac|manje od|najviše|"
    + "kevesebb mint|legfeljebb|alle|enintään|mindre end|højst|op til|mindre än|högst|upp till|κάτω από|έως|μέχρι|το πολύ|под|до|най-много|менше|не більше|менее|kurang dari|hingga|en fazla|不到|以下"]
]);
/** The sign of the loosening word right before `at` in a compared text, or null. */
function looseSignBefore(text: string, at: number): string | null {
  const before = text.slice(0, at).replace(/[\s("$£€]+$/u, "");
  for (const [sign, words] of LOOSE_WORDS) {
    if (words.split("|").some((word) => word !== "" && before.endsWith(word) && !/[\p{L}\p{M}]/u.test(before.charAt(before.length - word.length - 1)))) return sign;
  }
  return null;
}
const LOOSE_SIGN = /[~≈<>≤≥±]/u;

class Dropped extends Error { constructor(readonly code: ReportGraphicDropCode) { super(code); } }
const refuse = (code: ReportGraphicDropCode): never => { throw new Dropped(code); };

/**
 * A from-to figure as printed, "90–98 percent": the words around it ("between 90 and 98 percent") are the sentence's, and half of them
 * ("90 and 98 percent") would read as two figures. One joining word only, and nothing before it but a sign: anything else stays as written.
 */
function spanOf(number: string, plain: string, figures: readonly Figure[]): string {
  const [low, high] = figures as [Figure, Figure];
  const joint = /^(\s?[%‰])?\s*(?:-|[\p{L}\p{M}]+)\s*(\p{Sc}\s?)?$/u.exec(plain.slice(low.end, high.at));
  if (joint === null || low.value >= high.value || plain.length !== number.length) return number;
  const lead = plain.slice(0, low.at).trim();
  const opening = lead === "" || /^\p{Sc}$/u.test(lead) ? number.slice(0, low.end)
    : /^[\p{L}\p{M}]+$/u.test(lead) && looseSignBefore(plain, low.at) === null ? number.slice(low.at, low.end) : null;
  return opening === null ? number : `${opening}${joint[1] ?? ""}–${joint[2] ?? ""}${number.slice(high.at)}`;
}

/** One figure as printed: copied from the quote, with the loosening sign the model left out. */
function printedFigure(number: string, quote: string, span: boolean): Readonly<{ text: string; figures: readonly Figure[]; unit: string }> {
  const figures = graphicFiguresOf(number);
  // A figure below zero has no bar here; a dash between two figures is a from-to one.
  if (figures.length === 0 || /(?:^|[\s(])-\s?\d/u.test(comparable(number))) refuse("GRAPHIC_FIGURE_UNREADABLE");
  const said = comparable(quote);
  const inQuote = graphicFiguresOf(quote);
  // The figure's numbers stand in the quote, in the same order, side by side.
  const at = inQuote.findIndex((_, start) => figures.every((figure, step) => inQuote[start + step]?.value === figure.value));
  if (at < 0) refuse("GRAPHIC_FIGURE_NOT_IN_QUOTE");
  const unit = unitOf(number, figures);
  const plain = comparable(number);
  // The words beside the number are the quote's too: "25 million" is never copied from "25 thousand".
  const word = /\p{L}[\p{L}\p{M}]*/u.exec(plain.slice(figures.at(-1)!.end))?.[0] ?? "";
  if (word !== "" && !said.includes(word)) refuse("GRAPHIC_FIGURE_NOT_IN_QUOTE");
  const text = span && figures.length === 2 ? spanOf(number, plain, figures) : number;
  const sign = LOOSE_SIGN.test(number) || looseSignBefore(plain, figures[0]!.at) !== null ? null : looseSignBefore(said, inQuote[at]!.at);
  return Object.freeze({ text: sign === null ? text : `${sign} ${text}`, figures, unit });
}

/** The dots a share is drawn with: "1 in 10" as it is written, a percentage out of 100. */
function shareOf(figures: readonly Figure[], unit: string): Readonly<{ value: number; value_to: number }> {
  if (unit.startsWith("%") || (figures.length === 1 && figures[0]!.value <= 100)) {
    if (figures.length !== 1 || !unit.startsWith("%") && !/^(?:pe|pr|la|po)/u.test(unit)) return refuse("GRAPHIC_FIGURE_UNREADABLE");
    const value = Math.round(figures[0]!.value);
    return value >= 1 && value <= 100 ? { value, value_to: 100 } : refuse("GRAPHIC_FIGURE_UNREADABLE");
  }
  const [part, whole] = figures;
  if (figures.length !== 2 || !Number.isInteger(part!.value) || !Number.isInteger(whole!.value)) return refuse("GRAPHIC_FIGURE_UNREADABLE");
  // "10人中1人" names the whole first.
  const [low, high] = part!.value <= whole!.value ? [part!.value, whole!.value] : [whole!.value, part!.value];
  return low >= 1 && high >= 2 && high <= 100 ? { value: low, value_to: high } : refuse("GRAPHIC_FIGURE_UNREADABLE");
}

type ReportText = Readonly<{ said: string; digits: ReadonlySet<string> }>;

function checkedGraphic(reply: ReplyGraphic, text: ReportText): ReportGraphic {
  const { kind } = reply;
  const rule = REPORT_GRAPHIC_KINDS[kind];
  const heads = rule.heads === null ? [] : (reply.heads ?? []).map((head) => head.trim());
  const words = [reply.title, reply.measure, reply.result, reply.caution, ...heads,
    ...reply.entries.flatMap((entry) => [entry.name, entry.text, entry.number, entry.number_to, ...(entry.cells ?? []).map((cell) => cell ?? "")])];
  if (words.some((word) => FORBIDDEN_CHARACTERS.test(word) || /[\n\t]/u.test(word))) refuse("GRAPHIC_CHARACTERS");
  if (words.some((word) => digitRuns(word).some((run) => !text.digits.has(run)))) refuse("GRAPHIC_NUMBER_NOT_IN_TEXT");

  const quotes = reply.entries.map((entry) => comparable(entry.quote).replace(/^["'.… ]+|["'.…, ]+$/gu, ""));
  // Short texts of scripts with no spaces count letters, not words.
  if (quotes.some((quote) => Array.from(quote.replace(/[^\p{L}\p{N}]/gu, "")).length < 6 || !text.said.includes(quote))) refuse("GRAPHIC_QUOTE_NOT_IN_TEXT");
  // Figures may share a sentence ("40% rent, 25% own"), and so may a table's rows; a case, a step or a claim rests on words of its own.
  if (rule.figures === null && kind !== "options" && quotes.some((quote, at) => quotes.some((other, place) => place !== at && other.includes(quote)))) {
    refuse("GRAPHIC_QUOTE_TWICE");
  }
  const names = reply.entries.map((entry) => comparable(entry.name));
  if (new Set(names).size !== names.length || new Set(heads.map(comparable)).size !== heads.length) refuse("GRAPHIC_SAME_WORDS");

  const units = new Set<string>();
  const entries = reply.entries.map((entry): ReportGraphicEntry => {
    const base = { name: entry.name, ...(entry.text === "" ? {} : { text: entry.text }) };
    if (rule.figures !== null) {
      const first = printedFigure(entry.number, entry.quote, rule.figures === "RANGE");
      units.add(first.unit);
      if (rule.figures === "SHARE") return { ...base, number: first.text, ...shareOf(first.figures, first.unit) };
      if (rule.figures === "RANGE") {
        const [low, high] = first.figures;
        if (first.figures.length !== 2 || low!.value >= high!.value) refuse("GRAPHIC_FIGURE_UNREADABLE");
        return { ...base, number: first.text, value: low!.value, value_to: high!.value };
      }
      if (first.figures.length !== 1) refuse("GRAPHIC_FIGURE_UNREADABLE");
      if (rule.figures === "ONE") return { ...base, number: first.text, value: first.figures[0]!.value };
      const second = printedFigure(entry.number_to, entry.quote, false);
      units.add(second.unit);
      if (second.figures.length !== 1 || second.figures[0]!.value === first.figures[0]!.value) refuse("GRAPHIC_NOTHING_TO_COMPARE");
      return { ...base, number: first.text, value: first.figures[0]!.value, number_to: second.text, value_to: second.figures[0]!.value };
    }
    const side = entry.side === 1 || entry.side === 2 || (entry.side === 3 && kind === "claims") ? entry.side : undefined;
    const cells = (entry.cells ?? []).map((cell) => (cell === null || cell.trim() === "" ? null : cell.trim()));
    return { ...base, ...(REPORT_GRAPHIC_COLUMN_KINDS.has(kind) || kind === "claims" ? { side } : {}), ...(kind === "options" ? { cells } : {}) } as ReportGraphicEntry;
  });

  const values = entries.map((entry) => entry.value ?? 0);
  // Each pair of a before-and-after has a scale of its own; every other figure shares one.
  if (rule.figures !== null && rule.figures !== "SHARE" && units.size > 1) refuse("GRAPHIC_UNITS_DIFFER");
  if (kind === "parts") {
    const whole = values.reduce((sum, value) => sum + value, 0);
    if (![...units][0]!.startsWith("%") && ![...units][0]!.startsWith("pe") && ![...units][0]!.startsWith("pr") || whole < 97 || whole > 103) refuse("GRAPHIC_NOT_A_WHOLE");
  }
  if (kind === "options") {
    const cells = entries.flatMap((entry) => entry.cells ?? []);
    if (cells.filter((cell) => cell === null).length * 4 > cells.length) refuse("GRAPHIC_EMPTY_CELLS");
    if (entries.every((entry) => new Set((entry.cells ?? []).map((cell) => comparable(cell ?? ""))).size === 1)) refuse("GRAPHIC_NOTHING_TO_COMPARE");
  }
  const parsed = ReportGraphicSchema.safeParse({ kind, title: reply.title, ...(reply.measure === "" ? {} : { measure: reply.measure }),
    ...(heads.length === 0 ? {} : { heads }), entries, ...(reply.result === "" ? {} : { result: reply.result }), ...(reply.caution === "" ? {} : { caution: reply.caution }) });
  return parsed.success ? parsed.data : refuse("GRAPHIC_SHAPE");
}

/** The graphics that passed every check, at most two and of different groups, with why each other was left out. */
export function readReportGraphics(value: unknown, reportTexts: readonly string[], question: string, inQuestionLanguage?: ReportLanguageCheck): ReportGraphicsReading {
  const dropped: ReportGraphicDropCode[] = [];
  const graphics: ReportGraphic[] = [];
  const outer = ReportGraphicReplySchema.safeParse(value);
  if (!outer.success) return Object.freeze({ graphics, dropped: ["GRAPHIC_SHAPE" as const] });
  const text: ReportText = { said: reportTexts.map(comparable).join("\n"), digits: new Set([question, ...reportTexts].flatMap(digitRuns)) };
  for (const one of outer.data.graphics) {
    const reply = ReplyGraphic.safeParse(one);
    if (!reply.success) { dropped.push("GRAPHIC_SHAPE"); continue; }
    if (graphics.length === REPORT_GRAPHIC_LIMITS.graphicsMax) { dropped.push("GRAPHIC_OVER_LIMIT"); continue; }
    const group = (kind: ReportGraphicKind) => REPORT_GRAPHIC_KINDS[kind].group;
    if (graphics.some((kept) => group(kept.kind) === group(reply.data.kind))) { dropped.push("GRAPHIC_SAME_GROUP"); continue; }
    try {
      const graphic = checkedGraphic(reply.data, text);
      if ((inQuestionLanguage?.({ graphics: [graphic] }) ?? []).length > 0) refuse("GRAPHIC_LANGUAGE");
      graphics.push(graphic);
    } catch (error) {
      if (!(error instanceof Dropped)) throw error;
      dropped.push(error.code);
    }
  }
  return Object.freeze({ graphics: Object.freeze(graphics), dropped: Object.freeze(dropped) });
}

/** The reply's JSON, or null when there is none to read. */
export function decodedReportGraphics(content: string, reply?: ModelReplyFacts): unknown {
  const decoded = decodeModelJson(content, reply);
  return decoded.ok ? decoded.value : null;
}

/** How the reply classifies: its outer shape only; what each graphic says is read by `readReportGraphics`. */
export function classifyReportGraphicContent(content: string, reply?: ModelReplyFacts): ContentClassification {
  const decoded = decodeModelJson(content, reply);
  if (!decoded.ok) return { parseStatus: "PARSE_FAILED", parseError: decoded.error };
  const parsed = ReportGraphicReplySchema.safeParse(decoded.value);
  return parsed.success ? parsedWithRepairs(decodedRepairsOf(decoded)) : { parseStatus: "SCHEMA_FAILED", parseError: parsed.error.message };
}

/* ----------------------------------------------------------------- the one call */

export type ReportGraphicCall = Readonly<{
  runId: string; subjectItemId: string; contractHash: string; providerRef: string;
  material: readonly FramedMaterialField[];
  guard: (packet: PromptPacket, count?: SentPacketCount) => Promise<PromptPacket>;
}>;

/** The report's one graphic call: sent once (`graphicBound`), never repaired or asked again. Its fence is its own: it shares no material. */
export function reportGraphicRequest(call: ReportGraphicCall): ProviderCallRequest {
  const framed = buildFramedPrompt({ contract: REPORT_GRAPHIC_V1_PROMPT_CONTRACT, material: call.material });
  return Object.freeze({
    runId: call.runId, subjectItemId: call.subjectItemId, callSiteKey: investigationReportCallSiteKey("GRAPHIC", 1),
    role: "SYNTHESIZER" as const, lane: "story" as const, preferredResponseFormat: "json_object" as const,
    bound: { ...INVESTIGATION_REPORT_POLICY.graphicBound }, contractHash: call.contractHash, providerRef: call.providerRef, packet: framed.packet,
    sentInputTokensBelow: ANTHROPIC_TOKEN_COUNT.line,
    classifyContent: classifyReportGraphicContent,
    buildRepairPacket: (rejected: RejectedProviderContent) => buildFramedRepairPrompt(framed, schemaFailureLocator(rejected)),
    vendorPacketOf: (recorded: PromptPacket, count?: SentPacketCount) => call.guard(recorded, count)
  });
}
