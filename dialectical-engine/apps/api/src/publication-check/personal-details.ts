import {
  PUBLICATION_PART_KINDS, PUBLICATION_PERSONAL_DETAIL_KINDS,
  type PublicDebate, type PublicationPartKind, type PublicationPersonalDetailKind
} from "../../../../packages/contract/src/index.js";
import type { CheckedText } from "./material.js";

/**
 * The detector before the publication check's AI calls: it reads only what the person typed, the texts that go public word for
 * word, and refuses under the personal-details rule, with no AI call, only what is on its face a personal identifier. Anything
 * doubtful is left to the judge, which reads every text anyway: a refusal here keeps a debate private for good, and a question
 * refused at the ask never starts, so a false alarm costs far more than a miss.
 *
 * What it refuses, looked for in the text made plain (plainText: one kind of space, plain digits, no invisible characters, no links):
 *  - a private email address: one unbroken address, not a file name, an SSH remote, a role mailbox or a public authority's;
 *  - an IBAN of its country's length whose check digits hold: one unbroken token, or groups of four split by spaces or hyphens;
 *  - a Romanian personal numeric code whose date, county and check digit hold (plain, or split by spaces, dots or hyphens);
 *  - a card number whose Luhn digit holds, written as a card: groups of four, or 4-6-5, split by spaces or hyphens;
 *  - a Romanian mobile number (07 and eight more digits; or +40 or 0040 and nine digits starting with 7) in its usual groupings;
 *  - one number written with "+" and a country code, ten to fifteen digits, that is not a figure, a list or a range;
 *  - an identity document's number in a document's shape after the words that make it one, a passport's number, and a US social
 *    security or UK national insurance number with their own words.
 * What it leaves to the judge: landlines, short numbers and service numbers (usually an institution's), a number without the
 * leading 0 or country code, an address spelled out in words or with spaces around the "@", an institution's address, a plain run
 * of digits (a card or a post's number read the same), a card with dots, a bare run of letters and digits (a patent, an ISIN, a
 * tax code, a product code), anything inside a link, and any figure, date, range, list or decimal.
 */

/** The authors whose path title and question are the person's own words (start-paths-at-ask.ts storedPathOf). */
const PERSON_AUTHORS: ReadonlySet<string> = new Set(["PERSON_EDITED", "PERSON_OWN_VIEW"]);

const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object" && !Array.isArray(item)) : [];
const recordOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

/**
 * What the person typed and is new with this publication, each beside the part kind it is judged under (material.ts
 * CHECKED_TEXT_PATHS): the question (with the answers to the clarifying questions in it); a path the person wrote or edited (its
 * title and question); and every viewpoint marked `own`. A report on a public debate carries no text its writer typed: its own
 * words are those of the debate's owner and of its digs, already on the page or already judged by the contribution check, so the
 * detector does not read them again (the judge reads them as it reads the rest of the report).
 */
export function extractPersonTypedText(snapshot: PublicDebate): readonly CheckedText[] {
  const root = snapshot as unknown as Record<string, unknown>;
  const out: CheckedText[] = [];
  if (typeof root.question === "string") out.push({ kind: "QUESTION", text: root.question });
  for (const path of records(recordOf(root.branches)?.paths)) {
    if (typeof path.author === "string" && PERSON_AUTHORS.has(path.author)) {
      for (const text of [path.title, path.question]) if (typeof text === "string") out.push({ kind: "QUESTION", text });
    }
    for (const viewpoint of records(path.viewpoints)) {
      if (viewpoint.own !== true) continue;
      for (const text of [viewpoint.title, viewpoint.question]) if (typeof text === "string") out.push({ kind: "QUESTION", text });
    }
  }
  return out;
}

/* ------------------------------------------------------------------------------------------------ the text, made plain */

/**
 * The text the identifiers are looked for in: the same characters a reader sees, written one way. Full-width and Arabic-Indic
 * digits and the full-width "@" become their plain forms, characters that take no room (zero-width spaces and joiners, soft
 * hyphens) go, every kind of space and a tab become one plain space, "(0722)" loses its brackets, a label glued to its number
 * ("tel0722…", "CNP2850…", "IBANRO09…") gets a space, and web addresses are blanked out: a link is left to the judge.
 */
function plainText(text: string): string {
  let plain = text.normalize("NFKC")
    .replace(/[٠-٩]/gu, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/gu, (digit) => String(digit.charCodeAt(0) - 0x06F0))
    .replace(/[­​-‍⁠﻿]/gu, "")
    .replace(/[\t   -   　]/gu, " ")
    .replace(/ {2,}/gu, " ")
    .replace(/\((0\d{3})\)/gu, "$1")
    .replace(/(?<![\p{L}\p{N}])(tel|telefon|mobil|phone|cnp|iban)(?=\d|\+\d|[A-Za-z]{2}\d{2})/giu, "$1 ");
  // The scheme is bounded and starts a token, so a long run of letters costs one pass.
  plain = plain.replace(/(?<![a-z0-9+.-])(?:[a-z][a-z0-9+.-]{0,30}:\/\/|www\.)\S+/giu, (link) => " ".repeat(link.length));
  return plain;
}

/* ------------------------------------------------------------------------------------------------ the identifiers, each alone */

/** Nothing of a longer token right before: no letter or digit, and no digit with a decimal sign. */
const START = "(?<![\\p{L}\\p{N}])(?<!\\p{N}[.,])";

/**
 * A private email address: one unbroken address (no spaces around the "@"), not a file name ("logo@2x.png"), not an SSH remote
 * ("git@github.com:org/repo.git"), not an institution's: a role mailbox (ROLE_MAILBOXES) or a public authority's domain
 * (PUBLIC_DOMAIN). Those, and addresses spelled out in words, are left to the judge.
 */
const EMAIL = /(?<![\p{L}\p{N}._%+-])([\p{L}\p{N}._%+-]{1,64})@([\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,8}\.(\p{L}{2,24}))(?![\p{L}\p{N}]|:[^\s])/gu;
const FILE_EXTENSIONS: ReadonlySet<string> = new Set(["png", "jpg", "jpeg", "gif", "svg", "webp", "ico", "pdf", "txt", "md", "json", "js", "ts", "py", "rb", "go", "java", "css", "html", "htm", "xml", "yml", "yaml", "zip", "gz", "tar", "exe", "dll", "so", "git", "sh", "csv", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "mp3", "mp4", "wav", "mov", "avi"]);
const ROLE_MAILBOXES: ReadonlySet<string> = new Set(["contact", "office", "info", "secretariat", "registratura", "relatii", "relatiipublice", "relatii.publice", "relatii-publice",
  "presa", "press", "media", "comunicare", "petitii", "cabinet", "support", "suport", "help", "admin", "administrator", "webmaster", "hello", "dpo", "gdpr", "privacy",
  "juridic", "legal", "sales", "vanzari", "noreply", "no-reply"]);
const PUBLIC_DOMAIN = /(?:^|\.)(?:gov(?:\.[a-z]{2})?|edu(?:\.[a-z]{2})?|europa\.eu|int|mil)$/iu;
function hasPrivateEmail(text: string): boolean {
  for (const match of text.matchAll(EMAIL)) {
    const [, local, domain, top] = match as unknown as [string, string, string, string];
    if (FILE_EXTENSIONS.has(top.toLowerCase()) || /^\p{N}/u.test(domain)) continue;
    if (ROLE_MAILBOXES.has(local.toLowerCase()) || PUBLIC_DOMAIN.test(domain)) continue;
    return true;
  }
  return false;
}

/** The IBAN length of each country that issues one (the IBAN registry). */
const IBAN_LENGTHS: Readonly<Record<string, number>> = Object.freeze({
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28,
  PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20
});
const IBAN_START = /(?<![\p{L}\p{N}])[A-Za-z]{2}\d{2}/gu;
const ALNUM = /^[A-Za-z0-9]$/u;

function ibanValid(compact: string): boolean {
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const character of rearranged) {
    const value = character >= "A" && character <= "Z" ? String(character.charCodeAt(0) - 55) : character;
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}
/**
 * The IBAN written from `at` (just after its country and check digits), exactly `rest` more characters long: one unbroken
 * token, or groups of four split by one kind of separator (a space or a hyphen) at the group boundaries only. Never a word
 * after it: the next character after the IBAN is no letter or digit.
 */
function ibanAt(text: string, at: number, rest: number): string | null {
  for (const separator of ["", " ", "-"]) {
    let cursor = at, compact = "", ok = true;
    for (let read = 0; read < rest; read += 1) {
      if (separator !== "" && read % 4 === 0) {
        if (text[cursor] !== separator) { ok = false; break; }
        cursor += 1;
      }
      const character = text[cursor] ?? "";
      if (!ALNUM.test(character)) { ok = false; break; }
      compact += character;
      cursor += 1;
    }
    if (ok && !ALNUM.test(text[cursor] ?? "") && !/[\p{L}\p{N}]/u.test(text[cursor] ?? "")) return compact;
  }
  return null;
}
function hasIban(text: string): boolean {
  for (const match of text.matchAll(IBAN_START)) {
    const head = match[0].toUpperCase(), length = IBAN_LENGTHS[head.slice(0, 2)];
    if (length === undefined) continue;
    const rest = ibanAt(text, match.index + 4, length - 4);
    if (rest !== null && ibanValid(head + rest.toUpperCase())) return true;
  }
  return false;
}

const CNP_KEY = "279146358279";
/** A personal numeric code: a sex and century digit, a real date, a county (01 to 46, 51, 52) and its check digit. */
function cnpValid(digits: string): boolean {
  if (!/^[1-8]\d{12}$/u.test(digits)) return false;
  const month = Number(digits.slice(3, 5)), day = Number(digits.slice(5, 7)), county = Number(digits.slice(7, 9));
  if (month < 1 || month > 12 || day < 1 || day > 31 || county < 1 || (county > 46 && county !== 51 && county !== 52)) return false;
  let sum = 0;
  for (let index = 0; index < 12; index += 1) sum += Number(digits[index]) * Number(CNP_KEY[index]);
  return (sum % 11 === 10 ? 1 : sum % 11) === Number(digits[12]);
}
/** Thirteen digits, plain or split by single spaces, dots or hyphens, never a figure grouped in thousands. */
const CNP_CANDIDATE = new RegExp(`${START}\\d(?:[ .-]?\\d){12}(?!\\p{N})(?![.,]\\p{N})`, "gu");
const THOUSANDS = /^[1-9]\d{0,2}(?:([ .,])\d{3})(?:\1\d{3})*$/u;
function hasCnp(text: string): boolean {
  for (const match of text.matchAll(CNP_CANDIDATE)) {
    if (THOUSANDS.test(match[0])) continue;
    if (cnpValid(match[0].replace(/\D/gu, ""))) return true;
  }
  return false;
}

function luhnValid(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 1) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  return sum % 10 === 0;
}
/**
 * A card as one is written: four groups of four starting 2 to 6, or 4-6-5 starting 34 or 37, split by spaces or by hyphens, not
 * inside a longer token, not a row of years. A plain run of digits is left to the judge: a post's or an order's number reads the same.
 */
const CARD = /(?<![\p{L}\p{N}/.,-])(?:[2-6]\d{3}([ -])\d{4}\1\d{4}\1\d{4}|3[47]\d{2}([ -])\d{6}\2\d{5})(?!\p{N})(?![-.,/]\p{N})/gu;
function hasCard(text: string): boolean {
  for (const match of text.matchAll(CARD)) {
    const groups = match[0].split(/[ -]/u);
    if (groups.every((group) => /^(?:19|20)\d\d$/u.test(group))) continue;
    if (luhnValid(groups.join(""))) return true;
  }
  return false;
}

/** Between a phone number's groups: a space, a dot, a hyphen, an en dash or a slash, with spaces around a slash or a dash. */
const SEP = "(?: ?[\\-–/] ?| |\\.)";
/** A Romanian mobile number: 07xx and six more digits, or +40/0040 and nine digits starting with 7, in its usual groupings. */
const RO_MOBILE = new RegExp(`(?<![\\p{L}\\p{N}+])(?<!\\p{N}[.,])(?:(?:\\+|00)40${SEP}?(?:\\(0\\)${SEP}?)?7\\d{2}|07\\d{2})(?:${SEP}?\\d{6}|${SEP}?\\d{3}${SEP}?\\d{3}|${SEP}?\\d{2}${SEP}?\\d{2}${SEP}?\\d{2})(?!\\p{N})(?![.,]\\p{N})`, "u");
/** A number written with "+": digits split by spaces or by hyphens (one kind), nothing else. */
const PLUS_NUMBER = /(?<![\p{L}\p{N}.,+-])\+\d(?:[ -]?\d)*/gu;
/**
 * A phone written with "+" and a country code: ONE number of 10 to 15 digits, at most one kind of separator, no decimal point,
 * not all groups of three after the country code (a figure in thousands), and not the first figure of a list or a range.
 */
function plusPhone(text: string, match: RegExpMatchArray): boolean {
  const number = match[0], after = text.slice(match.index! + number.length);
  const digits = number.replace(/\D/gu, "");
  if (digits.length < 10 || digits.length > 15) return false;
  if (number.includes(" ") && number.includes("-")) return false;
  if (/^[.,]\p{N}/u.test(after) || /^\s*[-–/]\s*[+-]?\p{N}/u.test(after) || /^\s+[+-]\p{N}/u.test(after)) return false;
  const groups = number.slice(1).split(/[ -]/u);
  if (groups.length > 1 && groups.slice(1).every((group) => group.length === 3)) return false;
  return true;
}
function hasPhone(text: string): boolean {
  if (RO_MOBILE.test(text)) return true;
  for (const match of text.matchAll(PLUS_NUMBER)) if (plusPhone(text, match)) return true;
  return false;
}

/**
 * An identity document's number, only with the words that make it one and only in a document's shape: a series of two letters
 * and six digits after "seria", "buletin", "carte de identitate", or the capitals "CI" / "BI"; the series in capitals, as printed,
 * unless "nr." or "numărul" says it is a number. A passport's number after the word, with "nr."/"no."/"number" or with letters in it.
 * A US social security number or a UK national insurance number only with their own words beside them.
 */
const DOC_SHAPE = "[\\s:.,-]*(?:[Ss]eri[ae]\\s+)?([A-Za-z]{2})(?![\\p{L}])[\\s:.,-]*((?:nr|NR|Nr|num[aă]r(?:ul)?|no)\\.?\\s*)?\\d{6}(?!\\p{N})";
const ID_BY_WORD = new RegExp(`(?<![\\p{L}\\p{N}])(?:[Ss]eri[ae]|[Bb]uletin(?:ul|ului)?|BULETIN|[Cc]artea? de identitate)(?![\\p{L}])${DOC_SHAPE}`, "gu");
const ID_BY_LETTERS = new RegExp(`(?<![\\p{L}\\p{N}])(?:CI|BI|C\\.I\\.|B\\.I\\.)(?![\\p{L}])${DOC_SHAPE}`, "gu");
const PASSPORT = /(?<![\p{L}\p{N}])(?:pa[sș]aport(?:ul|ului)?|passport)(?![\p{L}])[\s:]*(?:(?:nr|no|number|num[aă]r(?:ul)?)\.?\s*[a-z]{0,3}\d{6,9}|[a-z]{1,3}\d{6,9})(?!\p{N})/iu;
const US_SOCIAL_SECURITY = /(?:\bSSN\b|[Ss]ocial [Ss]ecurity)[^.?!\n]{0,40}?(?<![\p{N}-])(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}(?![\p{N}-])|(?<![\p{N}-])(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}(?![\p{N}-])[^.?!\n]{0,40}?(?:\bSSN\b|[Ss]ocial [Ss]ecurity)/u;
const UK_INSURANCE_NUMBER = /(?:[Nn]ational [Ii]nsurance|\bNINO\b|\bNI\b)[^.?!\n]{0,40}?(?<![\p{L}\p{N}])[A-CEGHJ-PR-TW-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D](?![\p{L}\p{N}])/u;
function hasIdentityNumber(text: string): boolean {
  const shaped = (pattern: RegExp) => [...text.matchAll(pattern)].some((match) => /^[A-Z]{2}$/u.test(match[1]!) || match[2] !== undefined);
  return shaped(ID_BY_WORD) || shaped(ID_BY_LETTERS) || PASSPORT.test(text) || US_SOCIAL_SECURITY.test(text) || UK_INSURANCE_NUMBER.test(text);
}

const FINDERS: Readonly<Record<Exclude<PublicationPersonalDetailKind, "IDENTIFIES_PRIVATE_PERSON">, (text: string) => boolean>> = Object.freeze({
  EMAIL: hasPrivateEmail, PHONE: hasPhone, IBAN: hasIban, CARD: hasCard, NATIONAL_ID: hasCnp, ID_NUMBER: hasIdentityNumber
});

/** The kinds of personal identifier in a text the person typed, each once, in the statement's order. The matched text never leaves. */
export function personalDetailKinds(text: string): readonly PublicationPersonalDetailKind[] {
  const plain = plainText(text);
  return PUBLICATION_PERSONAL_DETAIL_KINDS.filter(kind => kind !== "IDENTIFIES_PRIVATE_PERSON" && FINDERS[kind](plain));
}

export type PersonTypedDetails = Readonly<{ partKinds: readonly PublicationPartKind[]; details: readonly PublicationPersonalDetailKind[] }>;

/** Where, and of which kinds, the person's own text carries a personal identifier; null when it carries none. */
export function personTypedDetails(snapshot: PublicDebate): PersonTypedDetails | null {
  const parts = new Set<PublicationPartKind>(), kinds = new Set<PublicationPersonalDetailKind>();
  for (const leaf of extractPersonTypedText(snapshot)) {
    const found = personalDetailKinds(leaf.text);
    if (found.length === 0) continue;
    parts.add(leaf.kind);
    for (const kind of found) kinds.add(kind);
  }
  if (parts.size === 0) return null;
  return Object.freeze({
    partKinds: PUBLICATION_PART_KINDS.filter(kind => parts.has(kind)),
    details: PUBLICATION_PERSONAL_DETAIL_KINDS.filter(kind => kinds.has(kind))
  });
}
