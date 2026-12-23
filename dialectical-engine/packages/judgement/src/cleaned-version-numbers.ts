import { AMOUNT, endsAsAStreet, foldWord, heavyWordsOf, isContactWord, isPlaceLink, isSpaceless, isStreetWord, languageOf, monthsOf, wordsOf, type Word } from "./cleaned-version-words.js";

/**
 * WHICH FIGURES MAY GO WITH A DETAIL of a cleaned version (cleaned-version-guards.ts). Only the kinds a person is known by: a phone number, an
 * identity or account number, and the house number, flat or postcode of an address. A date, a year, a sum, a share or a count is what the
 * debate says. Where the figures alone do not tell which it is, they stay, and that place is left for the person's own words.
 * A birth date is a date here: no figure says whose it is.
 */
export type NumberProblem = "HOLDS_A_DATE" | "HOLDS_AN_AMOUNT" | "HOLDS_A_NUMBER";

/** Figures as people write one number: groups with a space, a dot, a dash, a slash or a bracket between. */
const FIGURES = /\p{Nd}(?:[\s().\-/\u2010-\u2015]{0,2}\p{Nd})*/gu;
/** An international account number: two letters, two figures, then groups of four. */
const ACCOUNT = /(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,3})?(?![\p{L}\p{N}])/gu;
const words = (line: string): ReadonlySet<string> => new Set(line.split(" ").map(foldWord));
/** Words that say a figure is somebody's own number, in any language they are used in. */
const IDENTITY_WORDS = words("iban cnp ssn pesel nif nie dni bsn oib pps jmbg cpr ahv inn инн снилс ипн id passport pașaport pașaportul reisepass paspoort pasaporte passeport passaporto passaporte paszport паспорт account cont contul konto kontonummer compte cuenta conto conta rekening рахунок счет buletin buletinul ausweis personnummer whatsapp fax telephone phone tel mobile");
/** Signs for "number" and "flat": a short figure right after one is never a year or a count. */
const NUMBER_SIGNS = words("no nr number numărul număr nummer numéro número núm numero n номер numer číslo č broj br številka št αριθμός αρ szám sz numeris numurs numro nro uimhir numru numara nomor số رقم מספר नंबर apt ap apartment apartament apartamentul flat bl bloc sc scara et etaj top кв");
/** What may stand between such a word and its figures. */
const BETWEEN = words("is este e est es ist è é ser seria");
/** Things people count: "Elm Street 5000 people". */
const COUNTED = words([
  "years year months month weeks week days day hours hour minutes times people persons men women children tenants flats houses rooms families degrees points votes", "ani an luni lună săptămâni zile zi ore oră minute ori persoane oameni copii chiriași apartamente case camere familii grade puncte voturi",
  "jahre jahr monate wochen tage stunden mal personen menschen kinder mieter wohnungen häuser zimmer", "ans an année années mois semaines jours heures fois personnes gens enfants locataires maisons pièces", "años año meses semanas días horas veces personas niños casas habitaciones",
  "anni anno mesi settimane giorni ore volte persone bambini case stanze", "anos ano meses semanas dias horas vezes pessoas crianças casas quartos", "jaar jaren maanden weken dagen uur keer personen mensen kinderen woningen kamers", "år månader veckor dagar timmar gånger personer människor barn hus måneder uger dage timer gange mennesker børn",
  "роки років рік місяців тижнів днів годин разів людей осіб дітей квартир", "лет год года месяцев недель дней часов раз человек детей квартир", "lat lata rok miesięcy tygodni dni godzin razy osób ludzi dzieci mieszkań"
].join(" "));

const digitsOf = (text: string): string => foldWord(text).replace(/[^0-9]/gu, "");
const hasFigure = (text: string): boolean => /\p{Nd}/u.test(text);
const isYear = (group: string): boolean => /^(?:19|20)\d\d$/u.test(group);
const upTo = (group: string, most: number): boolean => group.length <= 2 && Number(group) >= 1 && Number(group) <= most;
const dayAndMonth = (a: string, b: string): boolean => (upTo(a, 31) && upTo(b, 12)) || (upTo(a, 12) && upTo(b, 31));

/** Whether groups of figures read as a date, a year, or a span of years. */
function readsAsADate(groups: readonly string[]): boolean {
  if (groups.every(isYear)) return true;
  const [a, b, c] = groups;
  // "19900403", "03041990".
  if (groups.length === 1) return a!.length === 8 && ((isYear(a!.slice(0, 4)) && dayAndMonth(a!.slice(4, 6), a!.slice(6))) || (isYear(a!.slice(4)) && dayAndMonth(a!.slice(0, 2), a!.slice(2, 4))));
  if (groups.length === 2) return (isYear(a!) && b!.length === 2) || (upTo(a!, 12) && isYear(b!));
  if (groups.length === 3 && dayAndMonth(a!, b!) && c!.length === 2) return true;
  // A whole date inside a longer run: "12.03.2021 - 15.04.2022".
  return groups.some((group, at) => isYear(group) && ((at > 1 && dayAndMonth(groups[at - 2]!, groups[at - 1]!)) || (at + 2 < groups.length && dayAndMonth(groups[at + 1]!, groups[at + 2]!))));
}
/** Whether figures are a sum by the way they are written: "100 000", "1.500", "5000000". A number that starts with 0 is none. */
const readsAsASum = (groups: readonly string[]): boolean => !groups[0]!.startsWith("0")
  && ((groups.length > 1 && groups[0]!.length <= 3 && groups.slice(1).every((group) => group.length === 3)) || groups.join("").endsWith("000"));

/** A phone or an identity number: named as one by the word before it, or too long to be anything else. */
function isSomebodysNumber(groups: readonly string[], international: boolean, named: boolean): boolean {
  const digits = groups.join("");
  if (digits.length > 20) return false;
  if (international || digits.startsWith("0")) return digits.length >= 7 || (named && digits.length >= 5);
  if (readsAsASum(groups)) return named && groups.length > 1 && digits.length >= 9 && !digits.endsWith("000");
  return digits.length >= (named ? 5 : 10);
}
/** Whether the words before a figure say that it is somebody's number: "phone 612 345 678", "CNP: 199…", "account number is …". */
export function namedBefore(before: string, language: string): boolean {
  const near = before.slice(-60);
  for (const word of [...wordsOf(near, language)].reverse()) {
    if (IDENTITY_WORDS.has(word.fold) || isContactWord(word.fold, language)) return !/[!?;\n]/u.test(near.slice(word.end));
    if (!NUMBER_SIGNS.has(word.fold) && !BETWEEN.has(word.fold)) return false;
  }
  return false;
}
/** Whether a text names some figures as somebody's number, at one of the places they stand. */
export function numberIsNamed(text: string, figures: string, language: string): boolean {
  if (!/^[+(]{0,2}\p{Nd}/u.test(figures)) return false;
  for (let at = text.indexOf(figures); at >= 0; at = text.indexOf(figures, at + figures.length)) if (namedBefore(text.slice(Math.max(0, at - 60), at), language)) return true;
  return false;
}

/** The parts of a span between commas, with their places. */
function partsOf(span: string): readonly Readonly<{ start: number; end: number }>[] {
  const parts: Array<Readonly<{ start: number; end: number }>> = [];
  let start = 0;
  for (let at = 0; at <= span.length; at++) if (at === span.length || /[,;()]/u.test(span[at]!)) { parts.push({ start, end: at }); start = at + 1; }
  return parts;
}
/**
 * Whether a run of short figures is part of an address: in the same part as a street's word ("Elm Street 5"), in a part after it
 * ("Calle Mayor, 5"), or alone right before it ("14, rue des Lilas"). "Ana Pop, 71, of Teasel Court" gives an age.
 */
function inAnAddress(span: string, all: readonly Word[], start: number, end: number, groups: readonly string[], language: string): boolean {
  const streets = all.filter((word) => isStreetWord(word.fold, language) || endsAsAStreet(word.fold, language));
  if (streets.length === 0) return false;
  if (!isSpaceless(language)) {
    const parts = partsOf(span);
    const at = parts.findIndex((part) => start >= part.start && start < part.end);
    const inPart = (part: Readonly<{ start: number; end: number }> | undefined) => part !== undefined && streets.some((word) => word.start >= part.start && word.end <= part.end);
    const alone = !all.some((word) => word.start >= parts[at]!.start && word.end <= parts[at]!.end && !hasFigure(span.slice(word.start, word.end)));
    if (!parts.slice(0, at).some(inPart) && !inPart(parts[at]) && !(alone && inPart(parts[at + 1]))) return false;
    // "71 of Elm Street", "71, of Elm Street": a count or an age, not a number of the street.
    const after = all.find((word) => word.start >= end);
    if (after !== undefined && isPlaceLink(after.fold, language) && !streets.some((word) => word.end <= start)) return false;
  }
  const before = all.filter((word) => word.end <= start).at(-1);
  const signed = before !== undefined && NUMBER_SIGNS.has(before.fold);
  const shortElsewhere = [...span.matchAll(FIGURES)].some((run) => run.index !== start && digitsOf(run[0]).length <= 4);
  return groups.every((group, at) => {
    if (group.length <= 3) return true;
    // "Elm Street 5000": a long house number or five thousand of something.
    if (group.length === 4) return signed || before === undefined || at > 0 || !/^\s+$/u.test(span.slice(before.end, start));
    return group.length <= 6 && shortElsewhere && !group.endsWith("000");
  });
}

/**
 * Why the figures of a span may not go with it, or null. `named`: the text says right before the span that a number of somebody's follows.
 * `skip`: words whose figures are part of an email address.
 */
export function numberProblem(span: string, language: string, named: boolean, skip: (word: Word) => boolean): NumberProblem | null {
  if (!hasFigure(span)) return null;
  // "1,200" and "10:30" are no part of an address: there a comma has a space after it.
  if (/\p{Nd},\p{Nd}/u.test(span)) return "HOLDS_AN_AMOUNT";
  if (/\p{Nd}:\p{Nd}/u.test(span)) return "HOLDS_A_DATE";
  const all = wordsOf(span, language);
  const accounts = [...span.matchAll(ACCOUNT)].filter((run) => digitsOf(run[0]).length >= 8).map((run) => [run.index, run.index + run[0].length] as const);
  for (const run of span.matchAll(FIGURES)) {
    const [start, end] = [run.index, run.index + run[0].length];
    if (accounts.some(([from, to]) => from <= start && end <= to) || all.some((word) => word.start <= start && end <= word.end && skip(word))) continue;
    const groups = foldWord(run[0]).split(/[^0-9]+/u).filter((group) => group !== "");
    const before = all.filter((word) => word.end <= start).at(-1);
    // "nr. 2021", "flat 1999": a sign says that it is a number.
    const signed = groups.length === 1 && before !== undefined && NUMBER_SIGNS.has(before.fold);
    if (!signed && readsAsADate(groups)) return "HOLDS_A_DATE";
    if (besideAMonth(span, start, end, language)) return "HOLDS_A_DATE";
    const own = all.find((word) => word.start <= start && end <= word.end);
    // A document's number: "AB123456".
    if (own !== undefined && /^\p{Lu}{1,3}\p{Nd}{6,12}$/u.test(span.slice(own.start, own.end))) continue;
    if (isSomebodysNumber(groups, /\+\(?$/u.test(span.slice(Math.max(0, start - 2), start)), named && all[0]!.start >= start || namedBefore(span.slice(0, start), language))) continue;
    if (groups.length > 1 && groups.some((group) => group.length > 2) && readsAsASum(groups)) return "HOLDS_AN_AMOUNT";
    if (!inAnAddress(span, all, start, end, groups, language)) return "HOLDS_A_NUMBER";
  }
  return null;
}
/** Whether a month stands right before or after some figures: "12 March", "March 12", "3月". */
function besideAMonth(text: string, start: number, end: number, language: string): boolean {
  if (/^\s?[年月日년월일]/u.test(text.slice(end, end + 2)) && ["zh", "ja", "ko"].includes(languageOf(language))) return true;
  const known = monthsOf(language);
  const [lead, tail] = [text.slice(Math.max(0, start - 30), start), text.slice(end, end + 30)];
  const near = [wordsOf(lead, language).at(-1), wordsOf(tail, language).find((word) => !["of", "de", "del", "di"].includes(word.fold))];
  const [before, after] = near;
  return (before !== undefined && known.has(before.fold) && /^[\s.,]*$/u.test(lead.slice(before.end))) || (after !== undefined && known.has(after.fold) && !/[,;()]/u.test(tail.slice(0, after.start)));
}

/**
 * Why the figures at the edge of some words may not go, seen in the text the words stand in: they are half of a longer number, or an amount,
 * a count or a date that goes on outside ("Elm Street 5000 euros").
 */
export function numberBeside(text: string, start: number, end: number, language: string): NumberProblem | null {
  const [first, last] = [hasFigure(text.slice(start, start + 2)), hasFigure(text.slice(end - 1, end))];
  if (!first && !last) return null;
  const from = Math.max(0, start - 30);
  const near = text.slice(from, end + 40);
  if (last && /^(?:[.,:/\-\u2010-\u2015]|\s)\p{Nd}/u.test(text.slice(end, end + 2))) return "HOLDS_A_NUMBER";
  if (first && /\p{Nd}[\s.,:/\-\u2010-\u2015]?[+(]?$/u.test(text.slice(Math.max(0, start - 3), start))) return "HOLDS_A_NUMBER";
  for (const amount of near.matchAll(AMOUNT)) {
    const [a, b] = [Math.max(from + amount.index, start), Math.min(from + amount.index + amount[0].length, end)];
    if (a < b && hasFigure(text.slice(a, b))) return "HOLDS_AN_AMOUNT";
  }
  // "Elm Street 5 people", "Elm Street 5 of them", "strada Lungă 5 mii", "5 Elm Street flats".
  const after = text.slice(end, end + 30);
  const next = wordsOf(after, language)[0];
  if (next !== undefined && /^\s+$/u.test(after.slice(0, next.start)) && (COUNTED.has(next.fold) || (last && (next.fold === "of" || heavyWordsOf(next.fold, language).some((word) => word.kind === "NUMBER"))))) return "HOLDS_A_NUMBER";
  let edge = end;
  while (edge > start && hasFigure(text[edge - 1]!)) edge--;
  let head = start;
  while (head < end && /[\p{Nd}+(]/u.test(text[head]!)) head++;
  return (last && besideAMonth(text, edge, end, language)) || (first && besideAMonth(text, start, head, language)) ? "HOLDS_A_DATE" : null;
}
