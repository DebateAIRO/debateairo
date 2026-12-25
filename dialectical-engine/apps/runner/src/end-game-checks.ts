import {
  END_GAME_LIMITS, PATH_RESULT_LIMITS, PathIdSchema, endGamePlainTexts, oneLineText, settlesBytesOf, type EndGame, type Notebook, type NotebookEntry, type PathSettles
} from "@debateai/contract";
import { withEarlierItemsPutBack, type EarlierItems, type EndGameDraft, type EndGameGapKind, type ItemsThatMayGo, type PathSettlesDraft } from "@debateai/story";
import { amountRunsOf } from "./result-amounts.js";

/**
 * CODE'S OWN CHECKS OF A WRITTEN ANSWER (design 2026-12-22, part 7, step 1), with no AI call: does the draft take in what the notebook
 * settled, show what is open, place the examples, account for every entry, and give no amount that nothing it rests on holds
 * (`endGameGaps`); and the draft turned into the end game as stored (`finishEndGame`), which never drops an entry.
 *
 * COVERED: what an entry needs, by its status, read on the draft as the writer gave it:
 *  - settled, with an amount: a line that rests on it and holds its name and all its amounts, or a still-open line that rests on it;
 *  - settled without an amount, argued, found: a line that rests on it, or the writer's word that it was used (code cannot check more);
 *  - open, not argued: a line that rests on it and is itself still open or not argued, so a dispute never disappears under a settled line;
 *  - an objection its path took: also where an item that rests on it is taken in;
 *  - any of them but what two AIs argued without agreeing: a choice that rests on it, or being set aside with a reason;
 *  - the brief, whatever its own path set aside or could not be read in full, and a leftover nobody argued: nothing. The answer always lists
 *    the last two (`finishEndGame`), so a writer that names them nowhere is asked for no repair.
 */

type DraftLine = EndGameDraft["parts"][number]["lines"][number];

/** `entry`: the notebook entry's ref; `line`: the draft's line (L1, L2, … over all parts). Null when the gap concerns none. */
export type EndGameGap = Readonly<{ kind: EndGameGapKind; entry: string | null; line: string | null }>;
/** What the checker or an attacker still objects to after the repair, in words a person can read. */
export type EndGameStanding = Readonly<{ line: string | null; entry: string | null; text: string }>;

// "NAME: AMOUNT". The page's rule (`resultRowOf` in apps/ui/lib/v4/endGameModel.ts, where each constant is explained), copied because the
// runner cannot import from the page; tests/support/end-game-samples.ts holds both to the same lines.
const AMOUNT_SIDE_MAX = 32;
const LEADER = /^(.*?)[ \t]*(?:\.{3,}|…+|\t)(?:[ \t…]|\.(?!\p{Nd}))*(.*)$/u;
const COLON = /^([^:：]*?)[ \t]*(?:[:：][ \t]+|(?<!\p{Nd})：|：(?!\p{Nd}))(.*)$/u;
const AMOUNT_START = /^[~≈<>±]?(?:\.?\p{Nd}|[\u00BC-\u00BE\u2150-\u215E])/u;

/**
 * A list marker at the very start of a text, with the spaces after it: a bullet (a dash or an asterisk is one only before a space), or a
 * number written "1.", "1)", "1.)", "1、" or "(1)", its signs full-width or not, with no digit after it. So "1.5 l tin", "2 eggs",
 * "(180 g)" and "2、3 分钟" start with none. Texts are stored with their markers.
 *
 * Many languages write a date or a week the same way ("24. Dezember", "1. Woche"), so a number is left out of a comparison only where it
 * counts a list: `NumberedLine.listed` for an answer's line, `namedItemsOf` for a settled item's name.
 */
const BULLET = /^\s*(?:[•‣◦▪●]\s*|[-–—*]\s+)(?=\S)/u;
const LEADING_NUMBER = /^\s*(?:(\p{Nd}+)(?:[.．]?[)）]|[.．、](?![)）]))|[(（](\p{Nd}+)[)）])(?!\p{Nd})\s*(?=[^\s:])/u;

/** A text's leading number in ASCII digits, or null, and the text after its marker. */
function leadOf(text: string): Readonly<{ number: string | null; rest: string }> {
  const numbered = LEADING_NUMBER.exec(text);
  return numbered === null ? { number: null, rest: text.replace(BULLET, "") }
    : { number: amountRunsOf(numbered[1] ?? numbered[2]!)[0]!, rest: text.slice(numbered[0].length) };
}
const numberedText = (number: string, rest: string): string => `${number}. ${rest}`;

type Item = Readonly<{ name: string; amounts: readonly string[] }>;

/** A line's name, as written, and its amount side, or null when it is one plain line: the page's rule. */
function sidesOf(line: string): Readonly<{ name: string; tail: string }> | null {
  for (const rule of [LEADER, COLON]) {
    const match = rule.exec(line);
    if (match === null) continue;
    const name = match[1]!.trim();
    const tail = match[2]!.trim();
    if (name !== "" && AMOUNT_START.test(tail) && [...tail].length <= AMOUNT_SIDE_MAX) return { name, tail };
  }
  return null;
}
/**
 * A line as a name, without its list marker, and the amounts of its tail (none for "½ cup"), or null when it is one plain line. The marker
 * has no say in whether the line is an item, which stays the page's rule.
 */
export function itemOf(line: string): Item | null {
  const sides = sidesOf(line);
  return sides === null ? null : { name: leadOf(sides.name).rest, amounts: amountRunsOf(sides.tail) };
}
/** The numbers of an item's amount side, in order, each read whole: "1.5" is one, and the same as "1,5". None for a plain line. */
export const itemNumbersOf = (line: string): readonly string[] =>
  [...(sidesOf(line)?.tail ?? "").matchAll(NUMBERS)].map((match) => amountRunsOf(match[0]).join("."));

/** A text as names are compared: one form of each character, no upper or lower case, no dot leaders, single spaces. */
export const nameForm = (text: string): string =>
  text.normalize("NFKC").toUpperCase().toLowerCase().replace(/\.{3,}/gu, " ").replace(/\s+/gu, " ").trim();
const isDigitAt = (text: string, at: number): boolean => /^\p{Nd}$/u.test(text.charAt(at));

/** Whether `text` holds `name`. A name with a number at its edge ("Week 1") is not found inside a longer number ("Week 10"). */
function holdsName(text: string, name: string): boolean {
  const { number, rest } = leadOf(text);
  const within = nameForm(number === null ? rest : numberedText(number, rest));
  const sought = nameForm(name);
  for (let at = within.indexOf(sought); at !== -1; at = within.indexOf(sought, at + 1)) {
    const end = at + sought.length;
    const cutsNumber = (isDigitAt(sought, 0) && isDigitAt(within, at - 1)) || (isDigitAt(sought, sought.length - 1) && isDigitAt(within, end));
    if (!cutsNumber) return true;
  }
  return false;
}

/** Whether a text says the name of an item, "NAME: AMOUNT". */
export function namesItsName(text: string, item: string): boolean {
  const named = itemOf(item);
  return named !== null && holdsName(text, named.name);
}

const APOSTROPHES = /[\u2018\u2019\u201B\u02BC]/gu;
const DASHES = /[\u2010-\u2015\u2212]/gu;
const COMMAS = /[\u060C\u3001]/gu;
const END_SIGNS = /[\s.,;:!\u2026\u3002\u061B\u06D4\u0964\u0965\u0589\u17D4\u104B\u1362]+$/u;
/** A settled item as two versions of it are compared: as names are, with one form of apostrophe, dash and comma, and without the signs a text ends on. */
export const itemForm = (text: string): string =>
  nameForm(text).replace(APOSTROPHES, "'").replace(DASHES, "-").replace(COMMAS, ",").replace(END_SIGNS, "");

const WORD_SEGMENTER = new Intl.Segmenter("und", { granularity: "word" });
/** A text's words in any language, in order: the host's own word breaks, a text with no spaces included. */
export function textWordsOf(text: string): readonly string[] {
  const words: string[] = [];
  for (const segment of WORD_SEGMENTER.segment(text.normalize("NFKC").toLocaleLowerCase("und"))) {
    if (segment.isWordLike === true) words.push(segment.segment);
  }
  return words;
}

/* A settled item as it is looked for in a later reply: its name, without its list marker; the same with the number before it, which may tell two
   items of one name apart; and what stands before its colon or its dots, whether or not an amount follows. */
const itemNameOf = (text: string): string => itemForm(itemOf(text)?.name ?? leadOf(text).rest);
const numberedItemNameOf = (text: string): string => {
  const { number } = leadOf(text);
  return number === null ? itemNameOf(text) : itemForm(numberedText(number, itemNameOf(text)));
};
const labelOf = (text: string): string | null => {
  const { rest } = leadOf(text);
  const name = (LEADER.exec(rest) ?? COLON.exec(rest))?.[1]?.trim() ?? "";
  return name === "" ? null : itemForm(name);
};
const NUMBERS = /[~≈<>±]?\p{Nd}+(?:[.,:/⁄]\p{Nd}+)*/gu;

/** Whether both are "NAME: AMOUNT" with the same name and the same amounts, each amount with the same unit where both give one. */
export function sameNameAndAmounts(one: string, other: string): boolean {
  const [left, right] = [itemOf(one), itemOf(other)];
  if (left === null || right === null || left.amounts.length === 0 || itemForm(left.name) !== itemForm(right.name)
    || left.amounts.length !== right.amounts.length || left.amounts.some((amount, at) => amount !== right.amounts[at])) return false;
  // Past the shared name, one says the other's words and perhaps more ("180 g", "180 g, melted"), so "1 kg" is not "1 cup".
  const [short, long] = [amountWordsOf(one), amountWordsOf(other)].sort((a, b) => a.length - b.length) as [readonly string[], readonly string[]];
  return short.every((word, at) => word === long[at]);
}
/** Whether `what`, of a refusal, names a settled item: by its whole text, or by its name with the same amounts. */
export const namesItem = (what: string, item: string): boolean => itemForm(what) === itemForm(item) || sameNameAndAmounts(what, item);
/** From how many characters on a text is an item's beginning, and not a few words that happen to begin it. */
const BEGINNING_LEAST_CHARS = 60;
/** Whether `what` is the beginning of an item too long for a refusal to say whole (`settlesWhatMaxChars`): as its AI cut it, or as it is stored (`pathSettlesOf`). */
export const beginsItem = (what: string, item: string): boolean => item.length > PATH_RESULT_LIMITS.settlesWhatMaxChars
  && itemForm(what).length >= BEGINNING_LEAST_CHARS && itemForm(item).startsWith(itemForm(what));
/**
 * Those of `items` a refusal is about: the one whose whole words it says; else those it names (`namesItem`); else, where it begins one too long for a
 * refusal (`beginsItem`), every one it begins, however short. More than one: it may be about any of them, and names none (`refusesTheItem`).
 */
export function itemsNamedBy(what: string, items: readonly string[]): readonly string[] {
  const whole = items.filter((item) => itemForm(what) === itemForm(item));
  if (whole.length > 0) return whole;
  const named = items.filter((item) => namesItem(what, item));
  if (named.length > 0) return named;
  return items.some((item) => beginsItem(what, item)) ? items.filter((item) => itemForm(item).startsWith(itemForm(what))) : [];
}
/**
 * Whether `item`, which stands now, is the one a refusal of an earlier dig or reply set aside, come back. By its whole words always; by its name or its
 * beginning only where it did not stand `before`: one that did is another item, which stood beside it.
 */
export const isBackAs = (what: string, item: string, before: readonly string[]): boolean => itemForm(what) === itemForm(item)
  || ((namesItem(what, item) || beginsItem(what, item)) && !before.some((text) => itemForm(text) === itemForm(item)));
/** A text's words, a figure parted from its unit: "180g" is "180 g". */
const partedWordsOf = (text: string): readonly string[] => textWordsOf(text.replace(/(\p{Nd})(?=\p{L})/gu, "$1 "));
/** Whether two texts are the same words in the same order, whatever signs are among them. That finds a pair, and says nothing of whether it is one item. */
function hasSameWords(one: string, other: string): boolean {
  const [words, others] = [partedWordsOf(one), partedWordsOf(other)];
  return words.length > 0 && words.length === others.length && words.every((word, at) => word === others[at]);
}
/** A long dash that parts a name from what follows it, no figure or colon before it: "Butter – 180 g". */
const DASH_AFTER_NAME = /^([^\p{Nd}:]*\p{L}\)?\s+)[\u2013\u2014](?=\s)/u;
/**
 * A text with every sign in it but those that carry no weight (colon, comma, semicolon, full stop, bracket, dash), a figure parted from its unit. One of
 * those counts too where it may belong to a figure: between two, a point or comma right before one, or a minus before one or before its sign ("- $5").
 */
function signedFormOf(text: string): string {
  const form = itemForm(text.replace(DASH_AFTER_NAME, "$1")).replace(/(\p{Nd})(?=\p{L})/gu, "$1 ");
  return form.replace(/[:;,.()[\]{}-]/gu, (sign: string, at: number) => {
    const [before, after] = [form.slice(0, at), form.slice(at + 1)];
    return (sign === "-" && /^[\s.,\p{S}]*\p{Nd}/u.test(after)) || (/[.,]/u.test(sign) && /^\p{Nd}/u.test(after))
      || (/\p{Nd}[\s:;,.()[\]{}-]*$/u.test(before) && /^[\s:;,.()[\]{}-]*\p{Nd}/u.test(after)) ? sign : " ";
  }).replace(/\s+/gu, " ").replace(/ ?([^\p{L}\p{M}\p{N} ]) ?/gu, "$1").trim();
}
/**
 * Whether two texts are the same words and signs in the same order, written a little differently: a space, a colon or dash between name and amount, a
 * capital. "€500" is not "$500", ".5 g" not "5 g". In doubt they are not: that costs one ask at most, and a correction is never lost.
 */
const isRespelt = (one: string, other: string): boolean => textWordsOf(one).length > 0 && signedFormOf(one) === signedFormOf(other);
/**
 * `sameNameAndAmounts`, each amount with its signs too: ".5 g" is not "5 g", "<8 g" not "8 g", "5 %" not "5 €". The one amount may still have more words
 * after it ("180 g, melted"). So a correction of a sign alone is told as one.
 */
export function sameNameAmountsAndSigns(one: string, other: string): boolean {
  if (!sameNameAndAmounts(one, other)) return false;
  const [short, long] = [one, other].map((text) => signedFormOf(sidesOf(text)!.tail)).sort((a, b) => a.length - b.length) as [string, string];
  return long === short || long.startsWith(`${short} `);
}
/** Whether two texts say one item: `namesItem`, signs included. */
export const isSaidAs = (one: string, other: string): boolean => itemForm(one) === itemForm(other) || sameNameAmountsAndSigns(one, other);
/**
 * Whether a line of an answer says what an earlier one said: the same words and signs, spelled or ordered differently. A word or a sign that came, went or
 * is another one, or another amount, says something else: "180 g, melted" too, which `settlesChanged` takes for the same item of a path. Where two
 * amounts have one unit the order counts, for they may have changed places ("butter 100 g, sugar 200 g").
 */
export function isSaidBefore(now: string, before: string): boolean {
  if (itemForm(now) === itemForm(before) || isRespelt(now, before)) return true;
  const [words, wordsBefore] = [now, before].map((text) => signedFormOf(text).split(" ").sort().join(" "));
  const [amounts, amountsBefore] = [now, before].map((text) => figuresOf(text).map(({ figure, unit }) => `${figure} ${unit ?? ""}`).sort().join("|"));
  const units = figuresOf(now).map(({ unit }) => unit);
  return textWordsOf(now).length > 0 && words === wordsBefore && amounts === amountsBefore && new Set(units).size === units.length;
}
const amountWordsOf = (text: string): readonly string[] => {
  const words = partedWordsOf(leadOf(text).rest);
  return words.slice(words.findIndex((word) => /\p{Nd}/u.test(word)));
};

/** Of the words an item is told by, how many the item that takes its place must hold too: two of three. */
const SHARED_WORDS_LEAST = 2 / 3;
/** The words an item is told by: not its figures, nor the word right after one, which is mostly a unit ("180 g", "30 minutes"). */
function tellingWordsOf(text: string): ReadonlySet<string> {
  const words = partedWordsOf(text);
  const isFigure = (word: string | undefined): boolean => word !== undefined && /\p{Nd}/u.test(word);
  return new Set(words.filter((word, at) => !isFigure(word) && !isFigure(words[at - 1])));
}
/** Whether `now` may be `before` changed: it holds most of its words; of two items with an amount only one of name and amount may have changed. */
function mayBeChanged(before: string, now: string): boolean {
  const [was, is] = [itemOf(before), itemOf(now)];
  if (was !== null && is !== null && was.amounts.join() !== is.amounts.join()) return false;
  const [sought, held] = [tellingWordsOf(before), new Set(textWordsOf(now))];
  return sought.size > 0 && [...sought].filter((word) => held.has(word)).length >= sought.size * SHARED_WORDS_LEAST;
}

/** The figures of a text, each whole, with the word right after it (null: none, or a sign between them), which is mostly its unit. */
const figuresOf = (text: string): readonly Readonly<{ figure: string; unit: string | null }>[] => {
  const said = text.normalize("NFKC");
  return [...said.matchAll(NUMBERS)].map((match) => ({ figure: amountRunsOf(match[0]).join("."),
    unit: /^[\s\u00B0]*(\p{L}+)/u.exec(said.slice(match.index + match[0].length))?.[1]?.toLowerCase() ?? null }));
};
/** A unit cut short is the same one ("min", "minutes"), from three letters on: "m" is not "ml". */
const sameUnit = (one: string | null, other: string | null): boolean => one === null || other === null || one === other
  || (Math.min(one.length, other.length) >= 3 && (one.startsWith(other) || other.startsWith(one)));
/** Whether two texts give the same amounts, in whatever order and words. */
function sameAmounts(one: string, other: string): boolean {
  const left = [...figuresOf(other)];
  return figuresOf(one).every(({ figure, unit }) => {
    const at = left.findIndex((held) => held.figure === figure && sameUnit(held.unit, unit));
    if (at !== -1) left.splice(at, 1);
    return at !== -1;
  }) && left.length === 0;
}
/** The signs of an amount side: what its signed form keeps beside its words. */
const amountSignsOf = (tail: string): string => signedFormOf(tail).replace(/[\p{L}\p{M}]+/gu, " ").replace(/\s+/gu, " ").trim();
/** Whether two items give the same amounts, their signs too, whatever other words stand beside them: "180 g" and "180 g, cold", but not ".5 g" and "5 g". */
export function sameItemAmounts(one: string, other: string): boolean {
  const [left, right] = [sidesOf(one), sidesOf(other)];
  return left !== null && right !== null && sameAmounts(left.tail, right.tail) && amountSignsOf(left.tail) === amountSignsOf(right.tail);
}
/**
 * Whether `now` may be `before` said again in other words: the same amounts, the same dispute with the same other side, and no point under it that was
 * not there. So it is no finding of a dig, and nothing shows that the words say the same either: the earlier ones are kept (`replacementsNotProven`).
 */
export const saidAgain = (before: PathItem, now: PathItem): boolean => before.disputed === now.disputed && itemForm(before.other ?? "") === itemForm(now.other ?? "")
  && now.rests_on.every((id) => before.rests_on.includes(id)) && sameAmounts(before.item, now.item);

/**
 * What a rewrite's AI may say of the items the path held (`ItemsThatMayGo`), as code judges it: those items, the refs of the dig's points that held up
 * (`heldUp`: neither left disputed nor answered in the dig), those of the points the dig itself left disputed (`leftDisputed`; none on a level above it),
 * what the path below a level settles now, one item to a line (`below`, as `settledTextOf` writes it; none on the dug path), and each ref's id.
 */
export type ItemsMayGo = Readonly<{ items: readonly PathItem[]; heldUp: ReadonlySet<string>; leftDisputed: ReadonlySet<string>; below: readonly string[];
  idOf: (ref: string) => string | undefined }>;

/**
 * WHERE EACH ITEM A PATH HELD STANDS IN A LATER REPLY (`EarlierItems.placesIn`), each item of the reply answering for one of them at most. An
 * item is found by its text (`itemForm`), else by its name ("Butter: 170 g" is "Butter: 180 g" changed; "Butter: none" too). One with no amount
 * after its name ("Bake 30 minutes at 230 °C") has no name apart from its words, so there an item with the same words and other numbers is the
 * same one changed, only when it rests on a point of the dig (`digRefs`), as a changed item must. NOT_TAKEN: a refusal says the whole item, or
 * its name with the same amounts; a refusal of the bare name, or of another amount, is about something else. Last, when one item alone is still
 * missing and one item alone that is new rests on a point of the dig, the new one is the missing one changed, if it holds most of its words.
 * Anything less sure is null, so that at worst an item stands twice.
 *
 * `mayGo`, for a rewrite whose AI may say why an item goes and what replaces it: right after an item's own text, one is found by the same words in
 * the same order (`hasSameWords`), then by the item that says it `replaces` it, word for word: at once where that is it (`isTheReplaced`), else after
 * every item that has its name; and a refusal answers for an item only with a point of the dig that held up, and
 * only for the one item it names. Which item stands in an earlier one's place is all this says: whether it may is `replacementsNotProven`'s to say.
 * `refuses`: whether a refusal's words are an item's; a stored one's may be cut.
 */
export function earlierItemsIn(earlier: readonly Readonly<{ item: string }>[], draft: PathSettlesDraft, digRefs: ReadonlySet<string>,
  mayGo?: ItemsMayGo, refuses: (what: string, item: string) => boolean = namesItem): ReturnType<EarlierItems["placesIn"]> {
  const places: (number | "NOT_TAKEN" | null)[] = earlier.map(() => null);
  const free = new Set(draft.items.keys());
  const restsOnTheDig = (index: number): boolean => draft.items[index]!.rests_on.some((ref) => digRefs.has(ref));
  const find = (same: (before: string, now: string) => boolean, may: (index: number, at: number) => boolean = () => true): void => {
    earlier.forEach((one, at) => {
      if (places[at] !== null) return;
      const found = [...free].find((index) => may(index, at) && same(one.item, draft.items[index]!.item));
      if (found === undefined) return;
      free.delete(found);
      places[at] = found;
    });
  };
  const by = (form: (text: string) => string | null) => (before: string, now: string): boolean => form(before) !== null && form(before) === form(now);
  const texts = earlier.map((one) => one.item);
  const goes = (what: string, point: string, item: string): boolean => (mayGo === undefined ? refuses(what, item) : refusesTheItem(mayGo, texts, { what, point }, item));
  find(by(itemForm));
  if (mayGo !== undefined) {
    find(hasSameWords);
    find(() => true, (index, at) => isTheReplaced(draft, digRefs, mayGo, index, at));
  }
  find(by(numberedItemNameOf));
  find(by(itemNameOf));
  find((before, now) => (itemOf(before) !== null || itemOf(now) !== null) && by(labelOf)(before, now));
  find(by((text) => itemForm(text).replace(NUMBERS, "#")), restsOnTheDig);
  if (mayGo !== undefined) find(() => true, (index, at) => saysItReplaces(draft, mayGo, index, at));
  earlier.forEach((one, at) => {
    if (places[at] === null && draft.not_taken.some((refusal) => goes(refusal.what, refusal.point, one.item))) places[at] = "NOT_TAKEN";
  });
  const missing = places.flatMap((place, at) => (place === null ? [at] : []));
  const changed = [...free].filter(restsOnTheDig);
  if (missing.length === 1 && changed.length === 1 && mayBeChanged(earlier[missing[0]!]!.item, draft.items[changed[0]!]!.item)) places[missing[0]!] = changed[0]!;
  return Object.freeze(places);
}

/** Whether a refusal of a reply lets an item go: its point is one of the dig's that held up, and that item is the one it names (`itemsNamedBy`). */
const refusesTheItem = (mayGo: ItemsMayGo, texts: readonly string[], refusal: Readonly<{ what: string; point: string }>, item: string): boolean =>
  mayGo.heldUp.has(refusal.point) && (namesItem(refusal.what, item) || beginsItem(refusal.what, item))
  && itemsNamedBy(refusal.what, texts).every((text) => itemForm(text) === itemForm(item));
/** Whether a disputed item's other side is the earlier item: its whole text, its name with its amounts, or its amounts alone ("180 g" for "Butter: 180 g"). */
function givesTheOldItem(other: string, item: string): boolean {
  if (namesItem(other, item)) return true;
  const [held, said] = [itemOf(item), partedWordsOf(other)];
  return held !== null && said.length > 0 && said.length <= amountWordsOf(item).length && sameNameAndAmounts(`${held.name}: ${other}`, item);
}
/** Whether an item stands in what the path below a level settles, settled or disputed there. */
const standsBelow = (below: readonly string[], item: string): boolean =>
  below.some((line) => itemForm(line) === itemForm(item) || nameForm(line).startsWith(`${nameForm(item)} (`));
/** Whether the path below a level settles an item now, word for word: as it is said, or disputed there too. */
const settledBelow = (below: readonly string[], now: Said): boolean =>
  now.disputed ? standsBelow(below, now.item) : below.some((line) => itemForm(line) === itemForm(now.item));
/**
 * Whether an item of a reply may stand in the place of the earlier one at `at` in other words or with another amount, whatever found the two: a point of
 * the dig that held up stands under it or shows that the earlier one goes; or a point of the dig left it disputed with the earlier one as its other
 * side; or, on a level above the dig, the path below settles it now and the earlier one stands there no more, settled or disputed: the points a level
 * is shown are not the dig's.
 */
function isProven(draft: PathSettlesDraft, digRefs: ReadonlySet<string>, mayGo: ItemsMayGo, index: number, at: number): boolean {
  const { rests_on: refs, ...now } = draft.items[index]!;
  const [texts, before] = [mayGo.items.map((one) => one.item), mayGo.items[at]!];
  return refs.some((ref) => mayGo.heldUp.has(ref)) || draft.not_taken.some((refusal) => refusesTheItem(mayGo, texts, refusal, before.item))
    || (now.disputed && refs.some((ref) => digRefs.has(ref)) && now.other !== null && givesTheOldItem(now.other, before.item))
    || (settledBelow(mayGo.below, now) && !standsBelow(mayGo.below, before.item));
}
/** Whether an item of a reply says that it `replaces` this earlier one, word for word. That finds the pair, and proves nothing. */
const saysItReplaces = (draft: PathSettlesDraft, mayGo: ItemsMayGo, index: number, at: number): boolean => {
  const [replaces, before] = [draft.items[index]!.replaces, mayGo.items[at]];
  return before !== undefined && typeof replaces === "string" && itemForm(replaces) === itemForm(before.item);
};
/** Whether such an item is that earlier one before its name is looked at: proven, or it may say the same in other words (`saidAgain`). */
function isTheReplaced(draft: PathSettlesDraft, digRefs: ReadonlySet<string>, mayGo: ItemsMayGo, index: number, at: number): boolean {
  const { rests_on: refs, ...now } = draft.items[index]!;
  return saysItReplaces(draft, mayGo, index, at)
    && (isProven(draft, digRefs, mayGo, index, at) || saidAgain(mayGo.items[at]!, { ...now, rests_on: refs.map((ref) => mayGo.idOf(ref) ?? ref) }));
}
/** An item with its doubt, as `settledTextOf` writes it. */
const lineOf = (one: Said): string => (one.disputed ? `${one.item} (${one.other ?? "?"})` : one.item);
/**
 * Whether the same item may stand with another doubt than it had (`stays`): dropped, put on it, or with another other side. A point of the dig that held
 * up stands under it; or it is left disputed on a point of the dig; or, on a level above the dig, the path below has it so now and no more as it was.
 */
const isDoubtProven = (now: Said, refs: readonly string[], stays: Said, digRefs: ReadonlySet<string>, { heldUp, below }: ItemsMayGo): boolean =>
  refs.some((ref) => heldUp.has(ref)) || (now.disputed && refs.some((ref) => digRefs.has(ref)))
  || (!below.some((line) => itemForm(line) === itemForm(lineOf(stays)))
    && (below.some((line) => itemForm(line) === itemForm(lineOf(now))) || (now.other === null && settledBelow(below, now))));
/**
 * The items of a reply that stand in an earlier one's place in other words, with another amount or with another doubt and prove nothing (`isProven`,
 * `isDoubtProven`): `place` in the reply, `at` among the earlier ones, and that one as it stays (`own`): in its own words, on no point here (what it
 * rested on is given back when it is stored), and disputed where all the dig has under the new words is a point it left disputed. `respelt`: it is the
 * same item in the same words, written a little differently (`isRespelt`), on the points the reply names. `prior`: the reply this one revises, as code
 * kept it: what code marked disputed there (the mark: no other side, no point) may stay so.
 */
export function replacementsNotProven(draft: PathSettlesDraft, digRefs: ReadonlySet<string>, mayGo: ItemsMayGo, prior: PathSettlesDraft | null = null): ReturnType<ItemsThatMayGo["notProven"]> {
  return Object.freeze(earlierItemsIn(mayGo.items, draft, digRefs, mayGo).flatMap((place, at): ReturnType<ItemsThatMayGo["notProven"]> => {
    if (typeof place !== "number") return [];
    const { item, disputed, other } = mayGo.items[at]!;
    const { rests_on: refs, ...now } = draft.items[place]!;
    const sameText = itemForm(now.item) === itemForm(item);
    const isMark = (one: PathSettlesDraft["items"][number]): boolean => !disputed && itemForm(one.item) === itemForm(item) && one.disputed && one.other === null && one.rests_on.length === 0;
    const marked = prior?.items.some(isMark) === true;
    const sameOther = now.disputed === disputed && itemForm(now.other ?? "") === itemForm(other ?? "");
    if (sameText && (sameOther || (marked && isMark(draft.items[place]!)))) return [];
    if ((sameText || isRespelt(now.item, item)) && now.disputed === disputed && (sameOther || (now.other !== null && other !== null && isRespelt(now.other, other)))) {
      return [{ place, at, own: { item, rests_on: refs, disputed, other }, respelt: true }];
    }
    if (sameText || isRespelt(now.item, item) ? isDoubtProven(now, refs, { item, disputed, other }, digRefs, mayGo) : isProven(draft, digRefs, mayGo, place, at)) return [];
    const marks = !disputed && (marked || refs.some((ref) => mayGo.leftDisputed.has(ref)));
    return [{ place, at, own: { item, rests_on: [], ...(marks ? { disputed: true, other: null } : { disputed, other }) } }];
  }));
}

type Said = Pick<PathItem, "item" | "disputed" | "other">;
type PathItem = PathSettles["items"][number];
/** What a version's `remove_texts` name that takes an item away, or the reason one went. */
const ITEM_OR_REASON = /^(?:items\/\d+\/item|not_taken\/\d+\/(?:what|why))$/u;
const draftOf = (settles: PathSettles): PathSettlesDraft => ({ ...settles, not_taken: settles.not_taken.map(({ path_id: path, ...one }) => ({ ...one, path })) });

/**
 * A PATH'S ITEMS ONCE THE DIGGER'S VERSION TOOK A TEXT OUT: every item of `earlier` (the page's, from before the dig) still stands there. `row`: what
 * the judged row settles; `removed`: the texts the version takes out; `refused`: whether an earlier item's own words are ones the check refused, which
 * never come back; `digPoints`: the ids of the dig's own points, as the stored items name them; `edited`: the row's texts an earlier version changed.
 * An item that stands nowhere in the judged row, and whose reason it may not name (`replaces` is stored nowhere), stays gone, since the dig took it
 * out; unless the version takes out a new item or a reason, which may be the one it went for, or an earlier version changed the words of a new
 * item, which may be the old one.
 *  - `before`: for the place of an item taken out, the earlier item that stood there, changed or not (`earlierItemsIn`); null where there is none.
 *  - `whole`: the row's items with the version applied (`applyDigVersion`, given `before`), and each earlier item that stands nowhere in them put back
 *    as it was, right after the one it followed: the digger's own words may have taken its place before, or its reason for going was refused. `back`: how
 *    many; `left`: how many could not (refused, or no room); `gone`: the places taken out where nothing stands now; `placeOf`: where an item went.
 * An item whose words the version itself changes stands where it stood. Where it may be either, an item may stand twice, never go unnoticed.
 */
export function itemsOfAVersion({ earlier, row, removed, refused, digPoints, edited }: Readonly<{ earlier: readonly PathItem[]; row: PathSettles; removed: readonly string[];
  refused: (one: PathItem) => boolean; digPoints: ReadonlySet<string>; edited: readonly string[] }>) {
  const out = new Set(removed.filter((pointer) => ITEM_OR_REASON.test(pointer)));
  const isOut = (place: number): boolean => out.has(`items/${String(place)}/item`);
  const found = earlierItemsIn(earlier, draftOf({ ...row, not_taken: row.not_taken.filter((_, at) => !out.has(`not_taken/${String(at)}/what`) && !out.has(`not_taken/${String(at)}/why`)) }), digPoints,
    undefined, (what, item) => namesItem(what, item) || beginsItem(what, item));
  const mayBeBack = [...out].some((pointer) => pointer.startsWith("not_taken/"))
    || row.items.some((_, place) => !found.includes(place) && (isOut(place) || edited.includes(`items/${String(place)}/item`)));
  const places = found.map((place) => (place === null && !mayBeBack ? "NOT_TAKEN" as const : place));
  const stoodAt = (place: number): PathItem | null => earlier[places.indexOf(place)] ?? null;
  const goesBack = (one: PathItem | null): one is PathItem => one !== null && !refused(one);
  // With no item left a path says nothing in items any more, its reasons included: so the first that stands nowhere takes the first place.
  const firstOut = row.items.every((_, place) => isOut(place) && !goesBack(stoodAt(place))) && row.items.length > 0
    ? earlier.find((one, at) => found[at] === null && goesBack(one)) ?? null : null;
  const before = (place: number): PathItem | null => {
    const one = place === 0 && firstOut !== null ? firstOut : stoodAt(place);
    return goesBack(one) ? one : null;
  };
  const whole = (after: PathSettles) => {
    const now = new Map<number, number>();
    let next = 0;
    row.items.forEach((_, place) => {
      if (!isOut(place) || (before(place) !== null && after.items[next] === before(place))) { now.set(place, next); next += 1; }
    });
    const standing = earlier.map((one, at): number | "NOT_TAKEN" | null => {
      const place = places[at]!;
      if (place === "NOT_TAKEN") return place;
      const kept = place === null ? undefined : now.get(place);
      if (kept !== undefined) return kept;
      const same = after.items.findIndex((other) => itemForm(other.item) === itemForm(one.item));
      return same === -1 ? null : same;
    });
    const stays = standing.map((place, at) => (place === null && !goesBack(earlier[at]!) ? "NOT_TAKEN" as const : place));
    const { draft, putBack } = withEarlierItemsPutBack(draftOf(after), { path: "", items: earlier, placesIn: () => stays }, (id) => id);
    const back = putBack.map((at) => earlier[at]!);
    const items = draft.items.map((one) => (after.items.includes(one) ? one : { ...one, rests_on: back.find((other) => other.item === one.item)!.rests_on }));
    const full: PathSettles = { ...after, items, nothing_settled: null };
    const left = standing.filter((place) => place === null).length - back.length;
    // An item taken out was the dig's own only when every earlier item is known to stand elsewhere, or to have gone for its reason.
    const known = !places.includes(null);
    const gone = row.items.flatMap((_, place) => {
      if (!isOut(place) || now.has(place)) return [];
      const was = stoodAt(place);
      if (was === null) return known || left > 0 ? [{ place, madeByTheDig: known }] : [];
      return standing[earlier.indexOf(was)] === null ? [{ place, madeByTheDig: false }] : [];
    });
    return Object.freeze({ settles: back.length === 0 ? after : settlesBytesOf(full) <= PATH_RESULT_LIMITS.settlesMaxBytes ? full : { ...full, items: draft.items },
      back: back.length, left, gone, placeOf: (at: number) => draft.items.indexOf(after.items[at]!) });
  };
  return Object.freeze({ before, takesOut: out.size > 0, whole });
}

/** `runs` with each of `taken` left out once. */
function runsWithout(runs: readonly string[], taken: readonly string[]): string[] {
  const left = [...runs];
  for (const run of taken) {
    const at = left.indexOf(run);
    if (at !== -1) left.splice(at, 1);
  }
  return left;
}

/** An item with an amount, as an entry of the notebook holds it. `number`: the number before it, or null. `toldByNumber`: that number is part
 *  of `name`; else it only counts a list. */
type NamedItem = Item & Readonly<{ number: string | null; toldByNumber: boolean }>;

/**
 * Those of the entries that are an item with an amount, by their ref. The number before an item is part of its name when the same path has
 * another item of that name under another number ("1. Woche", "2. Woche"): there it tells the two apart.
 */
export function namedItemsOf(entries: readonly NotebookEntry[]): ReadonlyMap<string, NamedItem> {
  const read = entries.flatMap((entry) => {
    const item = itemOf(entry.text);
    return item === null ? [] : [{ entry, item, form: nameForm(item.name), number: leadOf(entry.text).number }];
  });
  return new Map(read.filter(({ item }) => item.amounts.length > 0).map((one): [string, NamedItem] => {
    const toldApart = read.some((other) => other.entry.path_id === one.entry.path_id && other.form === one.form
      && other.number !== null && other.number !== one.number);
    return [one.entry.ref, one.number !== null && toldApart
      ? { name: numberedText(one.number, one.item.name), amounts: one.item.amounts, number: one.number, toldByNumber: true }
      : { ...one.item, number: one.number, toldByNumber: false }];
  }));
}

const settledNamedItems = (notebook: Notebook): ReadonlyMap<string, NamedItem> => namedItemsOf(notebook.entries.filter((entry) => entry.status === "SETTLED"));

/**
 * Whether a line that holds the item's name holds all its amounts too. The name's own numbers ("Weeks 1 and 2") are not amounts, nor is the
 * number before the line, which `name` holds already when it tells the item apart.
 */
function holdsAmounts(line: DraftLine, item: NamedItem): boolean {
  const before = item.toldByNumber ? null : leadOf(line.text).number;
  const runs = runsWithout(amountRunsOf(line.text), [...(before === null ? [] : [before]), ...amountRunsOf(item.name)]);
  return item.amounts.every((amount) => runs.includes(amount));
}

/** A text that says something, trimmed, or null. */
const said = (text: string | null): string | null => (text === null || text.trim() === "" ? null : text.trim());
const setAsideWhy = (draft: EndGameDraft, ref: string): string | null => {
  for (const item of draft.entries) {
    const why = item.entry === ref && !item.used ? said(item.why) : null;
    if (why !== null) return why;
  }
  return null;
};
const linesRestingOn = (draft: EndGameDraft, ref: string): DraftLine[] =>
  draft.parts.flatMap((part) => part.lines).filter((line) => line.rests_on.includes(ref));
const isRestedOn = (draft: EndGameDraft, ref: string): boolean => linesRestingOn(draft, ref).length > 0 || draft.choices.some((choice) => choice.rests_on.includes(ref));
const isUnreadExample = (entry: NotebookEntry): boolean => entry.kind === "EXAMPLE" && entry.status === "SET_ASIDE";
/**
 * A leftover no round argued: always told as not checked, whatever the writer says or chose (Ruling 59). One its own path refused is set aside
 * with that reason, and an example nobody used follows the examples' own rule: neither has this status.
 */
const isUnargued = (entry: NotebookEntry): boolean => entry.leftover !== undefined && entry.argument === undefined && entry.status === "NOT_ARGUED";
/**
 * A page's example the two AIs of the extra step did not agree on: its entry holds nothing either said (./notebook.ts `notebookWithArgued`), so its
 * status alone tells that it was argued. No other example is open.
 */
export const isRefusedExample = (entry: NotebookEntry): boolean => entry.kind === "EXAMPLE" && entry.leftover !== undefined && entry.status === "OPEN";
/** A leftover on which the two AIs of the extra step did not agree: listed as still open unless a line shows it so, whatever the writer chose or set aside, and no gap. */
const isDisagreed = (entry: NotebookEntry): boolean => isRefusedExample(entry) || (entry.status === "OPEN" && entry.argument !== undefined);

/** The items that rest on an objection their path took: where one of them stands in the answer, so does the objection. */
const itemsMadeOf = (notebook: Notebook, objection: NotebookEntry): NotebookEntry[] =>
  objection.kind !== "ATTACK" || objection.status !== "ARGUED" || objection.attack !== null || objection.argument !== undefined || objection.node_ids.length === 0 ? []
    : notebook.entries.filter((entry) => entry.kind === "SETTLED" && entry.path_id === objection.path_id
      && entry.node_ids.some((id) => id.toLowerCase() === objection.node_ids[0]!.toLowerCase()));

function isCovered(draft: EndGameDraft, notebook: Notebook, entry: NotebookEntry, items: ReadonlyMap<string, NamedItem>): boolean {
  if (entry.kind === "BRIEF" || entry.status === "SET_ASIDE" || isUnargued(entry)) return true;
  if (!isDisagreed(entry) && (setAsideWhy(draft, entry.ref) !== null || draft.choices.some((choice) => choice.rests_on.includes(entry.ref)))) return true;
  const resting = linesRestingOn(draft, entry.ref);
  if (entry.status === "OPEN" || entry.status === "NOT_ARGUED") return resting.some((line) => line.state !== "SETTLED");
  const item = items.get(entry.ref);
  if (item !== undefined) return resting.some((line) => line.state === "STILL_OPEN" || (holdsName(line.text, item.name) && holdsAmounts(line, item)));
  return resting.length > 0 || draft.entries.some((named) => named.entry === entry.ref && named.used)
    || itemsMadeOf(notebook, entry).some((made) => isCovered(draft, notebook, made, items));
}
const uncoveredEntries = (draft: EndGameDraft, notebook: Notebook, items: ReadonlyMap<string, NamedItem>): NotebookEntry[] =>
  notebook.entries.filter((entry) => !isCovered(draft, notebook, entry, items));

/** `listed`: the number before the line counts a list, so it is no amount. */
type Numbered<Line> = Readonly<{ ref: string; line: Line; listed: boolean }>;
type NumberedLine = Numbered<DraftLine>;

/**
 * The list a part holds, as the first and last of its numbers: its lines' leading numbers run, in any order, from 1 or, in a part without a
 * 1, on from `before`, the highest list number of the parts before it. Null when they start anywhere else.
 */
function listOf(lines: readonly Readonly<{ text: string }>[], before: number): Readonly<{ first: number; last: number }> | null {
  const numbers = new Set(lines.map((line) => Number(leadOf(line.text).number ?? Number.NaN)));
  const first = numbers.has(1) ? 1 : before + 1;
  if (!numbers.has(first)) return null;
  let last = first;
  while (numbers.has(last + 1)) last += 1;
  return { first, last };
}

/** An answer's parts, their lines numbered L1, L2, … over all parts. */
function numberedParts<Line extends Readonly<{ text: string }>>(answer: Readonly<{ parts: readonly Readonly<{ heading: string | null; lines: readonly Line[] }>[] }>):
  { heading: string | null; lines: Numbered<Line>[] }[] {
  let count = 0;
  let highest = 0;
  return answer.parts.map((part) => {
    const list = listOf(part.lines, highest);
    highest = Math.max(highest, list?.last ?? 0);
    return { heading: part.heading, lines: part.lines.map((line) => {
      count += 1;
      const number = Number(leadOf(line.text).number ?? Number.NaN);
      return { ref: `L${String(count)}`, line, listed: list !== null && number >= list.first && number <= list.last };
    }) };
  });
}

type AmountSources = Readonly<{ textsOfRef: ReadonlyMap<string, readonly string[]>; alwaysArgued: readonly string[] }>;
const wordsOf = ({ line, listed }: Pick<NumberedLine, "listed"> & Readonly<{ line: Readonly<{ text: string }> }>): string => (listed ? leadOf(line.text).rest : line.text);
/** Every line of an answer, in order, with what it says: without its bullet, and without its number where that counts a list. */
export const lineTextsOf = <Line extends Readonly<{ text: string }>>(parts: readonly Readonly<{ heading: string | null; lines: readonly Line[] }>[])
  : readonly Readonly<{ heading: string | null; line: Line; text: string }>[] => numberedParts({ parts }).flatMap(({ heading, lines }) =>
  lines.map((one) => ({ heading, line: one.line, text: wordsOf(one).replace(BULLET, "") })));
/** The amounts a line shows; its other option is shown only on an open line. */
const amountsOfLine = (numbered: NumberedLine, open: boolean): string[] =>
  [wordsOf(numbered), open ? numbered.line.other ?? "" : ""].flatMap(amountRunsOf);

/**
 * Whether a line gives an amount that no text of what it rests on holds, nor any of `alwaysArgued`. When the line names a settled item and
 * gives another amount of it, the number before the item is not taken for that amount ("3. Eggs: 2" does not argue "Eggs: 3").
 */
function amountNotFound(numbered: NumberedLine, open: boolean, sources: AmountSources, items: ReadonlyMap<string, NamedItem>): boolean {
  const { line } = numbered;
  if (line.state === "NOT_ARGUED") return false;
  let amounts = amountsOfLine(numbered, open);
  const texts = [...sources.alwaysArgued];
  for (const ref of new Set(line.rests_on)) {
    const held = sources.textsOfRef.get(ref) ?? [];
    const item = items.get(ref);
    const number = item?.number ?? null;
    if (item === undefined || number === null || !holdsName(line.text, item.name) || holdsAmounts(line, item)) {
      texts.push(...held);
      continue;
    }
    // The line may still say the number with the name ("Am 24. Dezember …"): said so, it is the item's own.
    if (holdsName(wordsOf(numbered), item.toldByNumber ? item.name : numberedText(number, item.name))) amounts = runsWithout(amounts, [number]);
    texts.push(...held.map((text) => (leadOf(text).number === number ? leadOf(text).rest : text)));
  }
  const argued = new Set(texts.flatMap(amountRunsOf));
  return amounts.some((amount) => !argued.has(amount));
}

/** The gap an uncovered entry makes, the first that applies, or null (a gap point and an unanswered attack are only listed, Ruling 8; so is
 *  what two AIs argued without agreeing). */
function gapOfEntry(draft: EndGameDraft, entry: NotebookEntry, lines: readonly NumberedLine[],
  items: ReadonlyMap<string, NamedItem>): EndGameGap | null {
  if (entry.kind === "GAP" || entry.attack === "UNANSWERED" || isDisagreed(entry)) return null;
  const item = items.get(entry.ref);
  if (item !== undefined) {
    const differs = lines.find(({ line }) => line.rests_on.includes(entry.ref) && holdsName(line.text, item.name));
    return differs === undefined ? { kind: "SETTLED_MISSING", entry: entry.ref, line: null }
      : { kind: "SETTLED_AMOUNT_DIFFERS", entry: entry.ref, line: differs.ref };
  }
  if (entry.status === "OPEN") return { kind: "OPEN_NOT_SHOWN", entry: entry.ref, line: null };
  if (entry.kind === "EXAMPLE") return { kind: "EXAMPLE_NOT_PLACED", entry: entry.ref, line: null };
  return draft.entries.some((named) => named.entry === entry.ref) ? null : { kind: "ENTRY_NOT_ACCOUNTED", entry: entry.ref, line: null };
}

/**
 * What code finds wrong with a draft: at most one gap per entry, in the notebook's order, then one per line with an amount nothing holds.
 * `textsOfRef`: the texts behind every ref a line may rest on, the notebook's entries included. `alwaysArgued`: texts whose amounts count
 * as argued on every line, whatever the line names (what the person typed; after a dig, the earlier answer's argued lines).
 */
export function endGameGaps(input: Readonly<{ draft: EndGameDraft; notebook: Notebook } & AmountSources>): readonly EndGameGap[] {
  const lines = numberedParts(input.draft).flatMap((part) => part.lines);
  const items = settledNamedItems(input.notebook);
  return [
    ...uncoveredEntries(input.draft, input.notebook, items).flatMap((entry) => gapOfEntry(input.draft, entry, lines, items) ?? []),
    ...lines.filter((numbered) => amountNotFound(numbered, numbered.line.state === "STILL_OPEN", input, items))
      .map(({ ref }): EndGameGap => ({ kind: "AMOUNT_NOT_FOUND", entry: null, line: ref }))
  ];
}

type OpenItem = EndGame["open"][number];
/**
 * Ruling 8: the mark of an entry the answer leaves out, by its status alone. One SET_ASIDE stands under what was set aside with its reason
 * (`setAsideOf`), so it has a mark here only when it has none, which code never makes: then too it is not dropped.
 */
const LEFT_OUT_MARK = Object.freeze({
  OPEN: "STILL_OPEN",
  NOT_ARGUED: "NOT_CHECKED",
  SETTLED: "SETTLED_LEFT_OUT",
  ARGUED: "SETTLED_LEFT_OUT",
  FOUND: "FOUND_LEFT_OUT",
  SET_ASIDE: "FOUND_LEFT_OUT"
} as const satisfies Record<NotebookEntry["status"], OpenItem["mark"]>);

/** A text with the other side's version after it, as a settled text writes one (packages/contract `settledTextOf`). */
export const withOther = (text: string, other: string | null | undefined): string => (other === null || other === undefined ? text : `${text} (${other})`);
const withReason = (text: string, why: string | null): string => (why === null ? text : `${text} — ${why}`);

/** The first-level path a dig from an entry starts on: the one it belongs to, else its own. Null for one a dig added, which no dig can name as its parent. */
function digPathOf(entry: NotebookEntry | undefined): string | null {
  const path = PathIdSchema.safeParse(entry?.belongs_to ?? entry?.path_id);
  return path.success ? path.data : null;
}

/** The page an example was found on, as far as an entry tells it: by its address, or, with none known, by its site and title. Null: not told. */
const pageOf = ({ page }: NotebookEntry): string | null => (page === null || (page.link === null && page.title === null) ? null
  : JSON.stringify(page.link === null ? [page.site, page.title] : [page.link]));
/** What a list says of the notebook's entries, without a line that repeats another word for word about the same page: the first one stays. */
function saidOnce<T>(told: readonly Readonly<{ entry: NotebookEntry; item: T }>[], wordsOf: (item: T) => readonly unknown[]): T[] {
  const seen = new Set<string>();
  return told.filter(({ entry, item }) => {
    const page = pageOf(entry);
    if (page === null) return true;
    const line = JSON.stringify([page, ...wordsOf(item)]);
    return !seen.has(line) && seen.add(line) !== undefined;
  }).map(({ item }) => item);
}

/**
 * What its own path refused, with the reason it gave. A notebook the first part of stage 2 wrote says so by the reason alone, on an objection
 * it calls argued or not argued; it has no `leftover`, so one that belongs to another path has no mark there and reads as refused, as it did then.
 */
const refusedByItsPath = (entry: NotebookEntry): boolean => entry.reason !== null
  && (entry.status === "SET_ASIDE" || (entry.kind === "ATTACK" && entry.status !== "OPEN" && entry.leftover === undefined));
/**
 * What the answer set aside: the writer's reasons; the examples that were not read in full, whatever the writer says of those; and what a path
 * refused, with that path's reason, unless a line or a choice rests on it. The writer's bare "used" shows nobody anything, so it takes nothing
 * from the list. An objection is named in a few words where it has them. What nobody argued, or two AIs without agreeing, is open: no reason sets it aside.
 */
const setAsideOf = (draft: EndGameDraft, notebook: Notebook): EndGame["set_aside"] =>
  saidOnce(notebook.entries.flatMap((entry): { entry: NotebookEntry; item: EndGame["set_aside"][number] }[] => {
    if (entry.kind === "BRIEF" || isUnargued(entry) || isDisagreed(entry)) return [];
    if (isUnreadExample(entry)) return [{ entry, item: { what: entry.text, why: null, reason: "NOT_READ_IN_FULL" } }];
    const why = setAsideWhy(draft, entry.ref) ?? (refusedByItsPath(entry) && !isRestedOn(draft, entry.ref) ? entry.reason : null);
    return why === null ? [] : [{ entry, item: { what: entry.what ?? entry.text, why, reason: null } }];
  }), (item) => [item.what, item.why, item.reason]);

/** A text's words with each figure apart from its unit, so "200g" and "200 g" are the same two. */
const sayingWordsOf = (text: string): readonly string[] => textWordsOf(text.replace(/(\p{Nd})(?=\p{L})/gu, "$1 "));
/** Whether a line's words already hold everything `what` says. */
function says(line: string, what: string): boolean {
  const held = new Set(sayingWordsOf(line));
  return sayingWordsOf(what).every((word) => held.has(word));
}
const FitsALine = oneLineText(END_GAME_LIMITS.noteMaxChars);

/** `onLine`: the other option code puts on a line, by the line's ref; `beside`: one too long for its line, told whole with it in `open`; `whole`: the entries told by themselves there. */
type OtherSides = Readonly<{ onLine: ReadonlyMap<string, string>; beside: ReadonlyMap<string, string>; whole: ReadonlySet<string> }>;
/**
 * WHERE THE OTHER SIDE OF AN OPEN ENTRY IS TOLD when no open line that rests on the entry says it. The first such line that has no other option,
 * and no second entry like it under it, gets it: as its other option when it is one line of at most 600 characters and there is `room` left in
 * the answer's text, else whole in that line's item of `open` (Ruling 126). With no such line the entry is told whole by itself there, as is
 * one whose lines say only the other side. What the writer put on a line as the other option of its one such entry stands, in its own words.
 */
function otherSidesOf(openLines: readonly NumberedLine[], notebook: Notebook, room: number): OtherSides {
  const [onLine, beside, whole] = [new Map<string, string>(), new Map<string, string>(), new Set<string>()];
  const disputed = new Map(notebook.entries.flatMap((entry): [string, { text: string; other: string }][] =>
    (entry.status === "OPEN" && entry.other !== undefined ? [[entry.ref, { text: entry.text, other: entry.other }]] : [])));
  const disputedUnder = (line: DraftLine): string[] => [...new Set(line.rests_on)].filter((ref) => disputed.has(ref));
  let left = room;
  for (const [ref, { text, other }] of disputed) {
    const under = openLines.filter(({ line }) => line.rests_on.includes(ref));
    if (under.length === 0) continue;
    const whatIsSaid = under.map(({ line }) => `${line.text} ${line.other ?? ""}`).join(" ");
    if (under.some(({ line }) => said(line.other) !== null && disputedUnder(line).length === 1)) continue;
    if (says(whatIsSaid, other)) {
      if (!says(whatIsSaid, text)) whole.add(ref);
      continue;
    }
    const place = under.find(({ line }) => said(line.other) === null && disputedUnder(line).length === 1);
    if (place === undefined) {
      whole.add(ref);
      continue;
    }
    const added = withOther("", other).length;
    const fits = FitsALine.safeParse(other).success && added <= left;
    (fits ? onLine : beside).set(place.ref, other);
    if (fits) left -= added;
  }
  return { onLine, beside, whole };
}

/**
 * How many texts on what an open point would change code refused, and how many points still open or not argued the writer named nowhere. A
 * point it said would change nothing is neither. For the log: numbers, never a text.
 */
export function wouldChangeCountsOf(draft: EndGameDraft, notebook: Notebook): Readonly<{ refused: number; forgotten: number }> {
  const named = new Set([...draft.would_change.map((one) => one.entry), ...draft.would_change_refused]);
  return { refused: draft.would_change_refused.length,
    forgotten: notebook.entries.filter((entry) => (entry.status === "OPEN" || entry.status === "NOT_ARGUED") && !named.has(entry.ref)).length };
}

/**
 * The end game as stored, and the notebook with what each line rests on. It never throws and never drops an entry: one the draft does not
 * cover is listed in `open`, or, when its own path refused it with a reason, in `set_aside`.
 *  - A line with an amount nothing holds is marked, and is not argued when the writer called it settled.
 *  - A line the writer called settled that rests on nothing is not argued either, also when its amounts are the person's own: a number the
 *    person typed shows where the amount is from (so it is not marked), not that the debate argued the line.
 *  - A standing finding opens its line and is its reason; when the line has one already, or there is no such line, it is an item of `open`.
 *  - An open line that rests on a disputed entry and gives no other option gets the entry's other side (`otherSidesOf`).
 *  - `open`: the open lines, then those findings, then the entries left out, a leftover nobody argued always among them. A line's own reason is
 *    in neither plain text, so its item carries it for a person on the previous release. An entry left disputed is told with its other side.
 *    Each says what it would change, when the writer said so of its entry, and where a dig from it starts; what the debate settled is no place
 *    to dig. For a line both come from the first entry under it that has such a word, else from the first one not settled.
 *  - `set_aside`: what the writer gave a reason for, and what a path refused with one (`setAsideOf`).
 * No sentence written for an AI goes in: `standing` holds the checker's and the attackers' findings, never code's gaps.
 * `closed`: the entries of the open point this very version settled: `open` lists none of them by itself, named by the draft or not.
 */
export function finishEndGame(input: Readonly<{ draft: EndGameDraft; notebook: Notebook; standing: readonly EndGameStanding[]; askedFor: string;
  harm: boolean; buildsOn: EndGame["builds_on"]; closed?: ReadonlySet<string> } & AmountSources>): Readonly<{ endGame: EndGame; notebook: Notebook }> {
  const { draft, notebook } = input;
  const numbered = numberedParts(draft);
  const items = settledNamedItems(notebook);
  const lines = numbered.flatMap((part) => part.lines);
  const lineOf = new Map<string, DraftLine>(lines.map(({ ref, line }) => [ref, line]));
  const whyOf = new Map<string, string | null>([...lineOf].map(([ref, line]) => [ref, said(line.why)]));
  const entryOf = new Map(notebook.entries.map((entry) => [entry.ref, entry]));
  const wouldChange = new Map(draft.would_change.map(({ entry, text }) => [entry, said(text)]));
  const entriesUnder = (line: DraftLine | undefined): NotebookEntry[] => (line?.rests_on ?? []).flatMap((ref) => entryOf.get(ref) ?? []);

  const opened = new Set<string>();
  const findingItems: OpenItem[] = [];
  for (const finding of input.standing) {
    const line = finding.line === null ? undefined : lineOf.get(finding.line);
    const itemWith = (text: string): OpenItem => ({ text, mark: "STILL_OPEN", would_change: null, dig: { ref: null, path_id: digPathOf(entriesUnder(line)[0]) } });
    if (finding.line === null || line === undefined) {
      findingItems.push(itemWith(finding.text));
      continue;
    }
    opened.add(finding.line);
    if ((whyOf.get(finding.line) ?? null) === null) whyOf.set(finding.line, finding.text);
    else findingItems.push(itemWith(withReason(line.text, finding.text)));
  }

  // A line that rests on nothing but examples the two AIs did not agree on is open, whatever the writer calls it: nothing there was settled.
  const onRefusedAlone = (line: DraftLine): boolean => {
    const under = entriesUnder(line);
    return under.length > 0 && under.every(isRefusedExample);
  };
  const isOpen = ({ ref, line }: NumberedLine): boolean => opened.has(ref) || line.state === "STILL_OPEN" || onRefusedAlone(line);
  const partsWith = (others: ReadonlyMap<string, string>): EndGame["parts"] => numbered.map((part) => ({ heading: part.heading, lines: part.lines.map((one) => {
    const { ref, line } = one;
    const shownOpen = isOpen(one);
    const notFound = amountNotFound(one, shownOpen, input, items);
    const kept = line.state === "SETTLED" && (notFound || line.rests_on.length === 0) ? "NOT_ARGUED" : line.state;
    return { text: line.text, state: shownOpen ? "STILL_OPEN" : kept, other: shownOpen ? others.get(ref) ?? said(line.other) : null, why: shownOpen ? whyOf.get(ref) ?? null : null,
      unargued_amount: notFound || (line.state === "NOT_ARGUED" && amountsOfLine(one, shownOpen).length > 0) };
  }) }));
  const told: EndGame = {
    asked_for: input.askedFor,
    title: draft.title,
    parts: partsWith(new Map()),
    choices: draft.choices.map(({ choice, why }) => ({ choice, why })),
    reasons: { why_this_version: draft.why_this_version, stands_against: draft.stands_against, what_next: draft.what_next },
    open: [],
    set_aside: setAsideOf(draft, notebook),
    checking_changed: draft.checking_changed,
    builds_on: input.buildsOn,
    harm: input.harm
  };
  // An answer that fits its text's limit is never made too long by what code adds: the writer would be asked again for it.
  const { onLine, beside, whole } = otherSidesOf(lines.filter(isOpen), notebook, END_GAME_LIMITS.plainTextMaxChars - endGamePlainTexts(told)[0].length);

  const lineItem = ({ ref, line }: NumberedLine): OpenItem => {
    const under = entriesUnder(line);
    const telling = under.find((entry) => (wouldChange.get(entry.ref) ?? null) !== null);
    const from = telling ?? under.find((entry) => entry.status === "OPEN" || entry.status === "NOT_ARGUED");
    return { text: withReason(withOther(line.text, onLine.get(ref) ?? beside.get(ref) ?? said(line.other)), whyOf.get(ref) ?? null), mark: "STILL_OPEN",
      would_change: telling === undefined ? null : wouldChange.get(telling.ref)!, dig: { ref: from?.ref ?? null, path_id: digPathOf(from ?? under[0]) } };
  };
  const isListed = (entry: NotebookEntry): boolean => input.closed?.has(entry.ref) !== true && (isUnargued(entry) || whole.has(entry.ref) || (!isCovered(draft, notebook, entry, items) && !refusedByItsPath(entry))
    || (entry.status === "SET_ASIDE" && entry.reason === null && !isUnreadExample(entry) && setAsideWhy(draft, entry.ref) === null && !isRestedOn(draft, entry.ref)));
  const entryItem = (entry: NotebookEntry): OpenItem => {
    const mark = LEFT_OUT_MARK[entry.status];
    return { text: withOther(entry.text, entry.other), mark, would_change: wouldChange.get(entry.ref) ?? null,
      ...(mark === "SETTLED_LEFT_OUT" ? {} : { dig: { ref: entry.ref, path_id: digPathOf(entry) } }) };
  };
  return {
    endGame: { ...told, parts: partsWith(onLine), open: [...lines.filter(isOpen).map(lineItem), ...findingItems,
      ...saidOnce(notebook.entries.filter(isListed).map((entry) => ({ entry, item: entryItem(entry) })), (item) => [item.text, item.mark, item.would_change])] },
    notebook: { ...notebook, rests_on: draft.parts.flatMap((part, partAt) => part.lines.map((line, lineAt) =>
      ({ part: partAt, line: lineAt, refs: [...line.rests_on] }))) }
  };
}
