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
 * What it refuses:
 *  - an email address (upper or lower case, and with spaces around the `@`);
 *  - an IBAN whose check digits hold, at its country's length (upper or lower case, grouped by spaces);
 *  - a Romanian personal numeric code whose date, county and check digit hold (plain, or grouped by spaces or dots);
 *  - a card number whose Luhn digit holds, written as a card (15 or 16 digits starting 2 to 6, plain or in groups of four,
 *    or 4-6-5, split by spaces or dashes);
 *  - a Romanian mobile number (07 and eight more digits; or +40 or 0040 and nine digits starting with 7) in its usual groupings,
 *    split by spaces, dots, hyphens, en dashes or slashes;
 *  - a number written with `+` and a country code, ten to fifteen digits in all, that is not a figure grouped in thousands;
 *  - an identity document's number with the words that make it one (seria, CI, buletin, carte de identitate, pașaport,
 *    passport), a US social security number, a UK national insurance number.
 * What it leaves to the judge: landlines, short numbers and 08xx/09xx service numbers (usually an institution's), a number
 * without the leading 0 or country code, an address spelled out in words, a card number with dots, a bare run of letters and
 * digits (a patent, an ISIN, a company's tax code, a product code), and any figure, date, range or decimal.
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

/* ------------------------------------------------------------------------------------------------ the identifiers, each alone */

/** No digit, letter or `+` right before; no digit right after: a match never starts or ends inside a longer token. */
const BEFORE = "(?<![\\p{L}\\p{N}+])";
const AFTER = "(?!\\p{N})";

const EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64} ?@ ?[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,8}\.\p{L}{2,24}(?![\p{L}\p{N}])/iu;

/** The IBAN length of each country that issues one (the IBAN registry). */
const IBAN_LENGTHS: Readonly<Record<string, number>> = Object.freeze({
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BI: 27, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28, CZ: 24,
  DE: 22, DJ: 27, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FK: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18, GR: 27,
  GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20,
  LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MN: 20, MR: 27, MT: 31, MU: 30, NI: 28, NL: 18, NO: 15, OM: 23, PK: 24, PL: 28,
  PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, RU: 33, SA: 24, SC: 31, SD: 18, SE: 24, SI: 19, SK: 24, SM: 27, SO: 23, ST: 25, SV: 28,
  TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20
});
const IBAN_START = /(?<![\p{L}\p{N}])[A-Za-z]{2}\d{2}(?=[ ]?[A-Za-z0-9])/gu;

function ibanValid(compact: string): boolean {
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (const character of rearranged) {
    const value = character >= "A" && character <= "Z" ? String(character.charCodeAt(0) - 55) : character;
    for (const digit of value) remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function hasIban(text: string): boolean {
  for (const match of text.matchAll(IBAN_START)) {
    const country = match[0].slice(0, 2).toUpperCase();
    const length = IBAN_LENGTHS[country];
    if (length === undefined) continue;
    // The characters from the start, single spaces between groups allowed, up to the country's length.
    let compact = "";
    for (let at = match.index; at < text.length && compact.length < length; at += 1) {
      const character = text[at]!;
      if (/[A-Za-z0-9]/u.test(character)) compact += character.toUpperCase();
      else if (!(character === " " && /[A-Za-z0-9]/u.test(text[at + 1] ?? "") && /[A-Za-z0-9]/u.test(text[at - 1] ?? ""))) break;
    }
    if (compact.length === length && /^[A-Z]{2}\d{2}[A-Z0-9]+$/u.test(compact) && ibanValid(compact)) return true;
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
/** Thirteen digits, plain or split into groups by single spaces or dots, never a figure grouped in thousands. */
const CNP_CANDIDATE = new RegExp(`${BEFORE}\\d(?:[ .]?\\d){12}${AFTER}`, "gu");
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
/** A card as one is written: 15 or 16 digits from 2 to 6, plain; four groups of four; or 4-6-5; split by spaces or dashes. */
const CARD = new RegExp(`${BEFORE}[2-6](?:\\d{14,15}|\\d{3}(?:[ -]\\d{4}){3}|\\d{3}[ -]\\d{6}[ -]\\d{5})${AFTER}`, "gu");
function hasCard(text: string): boolean {
  for (const match of text.matchAll(CARD)) if (luhnValid(match[0].replace(/\D/gu, ""))) return true;
  return false;
}

/** Between a phone number's groups: a space, a dot, a hyphen, an en dash or a slash, with spaces around a slash or a dash. */
const SEP = "(?: ?[\\-–/] ?| |\\.)";
/** A Romanian mobile number: 07xx and six more digits, or +40/0040 and nine digits starting with 7, in its usual groupings. */
const RO_MOBILE = new RegExp(`${BEFORE}(?:(?:\\+|00)40${SEP}?(?:\\(0\\)${SEP}?)?7\\d{2}|07\\d{2})(?:${SEP}?\\d{6}|${SEP}?\\d{3}${SEP}?\\d{3}|${SEP}?\\d{2}${SEP}?\\d{2}${SEP}?\\d{2})${AFTER}`, "u");
/** A number written with `+` and a country code: digits split by spaces, dots, hyphens, en dashes, slashes or brackets. */
const INTERNATIONAL = new RegExp(`(?<![\\p{L}\\p{N}])\\+\\d(?:[ .\\-–/()]{0,2}\\d){6,16}${AFTER}`, "gu");
function hasPhone(text: string): boolean {
  if (RO_MOBILE.test(text)) return true;
  for (const match of text.matchAll(INTERNATIONAL)) {
    const rest = match[0].slice(1);
    const digits = rest.replace(/\D/gu, "");
    if (digits.length < 10 || digits.length > 15) continue;
    // A figure grouped in thousands ("+1 600 000 000") is a number, not a phone.
    if (THOUSANDS.test(rest)) continue;
    return true;
  }
  return false;
}

/** An identity document's number, only with the words that make it one. */
const ROMANIAN_ID = /(?<![\p{L}\p{N}])(?:seri[ae]|ci|c\.i\.|bi|buletin(?:ul|ului)?|carte(?:a)? de identitate)(?![\p{L}])[\s:,.]*(?:seri[ae]\s+)?([a-z]{2})(?![\p{L}])[\s:,.]*(?:(?:nr|num[aă]r(?:ul)?|no)\.?\s*)?\d{6}(?!\p{N})/giu;
/** Two-letter words that follow "serie" or "CI" in ordinary sentences ("o serie de 100000 de teste"): never a document's series. */
const NOT_A_SERIES: ReadonlySet<string> = new Set(["de", "la", "cu", "pe", "si", "in", "un", "ca", "ce", "nu", "of", "to", "at", "on", "an", "as", "by", "is", "it", "or", "so", "up", "we", "no"]);
const PASSPORT = /(?<![\p{L}\p{N}])(?:pa[sș]aport(?:ul|ului)?|passport)(?![\p{L}])[\s:,.]*(?:(?:nr|num[aă]r(?:ul)?|no|number)\.?\s*)?[a-z]{0,3}\d{6,9}(?!\p{N})/iu;
const US_SOCIAL_SECURITY = /(?<![\p{L}\p{N}-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\p{N}-])/u;
const UK_INSURANCE_NUMBER = /(?<![\p{L}\p{N}])[A-CEGHJ-PR-TW-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D](?![\p{L}\p{N}])/u;
function hasIdentityNumber(text: string): boolean {
  const romanian = [...text.matchAll(ROMANIAN_ID)].some(match => !NOT_A_SERIES.has(match[1]!.toLowerCase()));
  return romanian || PASSPORT.test(text) || US_SOCIAL_SECURITY.test(text) || UK_INSURANCE_NUMBER.test(text);
}

const FINDERS: Readonly<Record<Exclude<PublicationPersonalDetailKind, "IDENTIFIES_PRIVATE_PERSON">, (text: string) => boolean>> = Object.freeze({
  EMAIL: (text: string) => EMAIL.test(text),
  PHONE: hasPhone, IBAN: hasIban, CARD: hasCard, NATIONAL_ID: hasCnp, ID_NUMBER: hasIdentityNumber
});

/** The kinds of personal identifier in a text the person typed, each once, in the statement's order. The matched text never leaves. */
export function personalDetailKinds(text: string): readonly PublicationPersonalDetailKind[] {
  return PUBLICATION_PERSONAL_DETAIL_KINDS.filter(kind => kind !== "IDENTIFIES_PRIVATE_PERSON" && FINDERS[kind](text));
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
