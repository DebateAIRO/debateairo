import { findPersonalData, type PersonalDataKind } from "../../../../packages/kernel/src/index.js";
import {
  PUBLICATION_PART_KINDS, PUBLICATION_PERSONAL_DETAIL_KINDS,
  type PublicDebate, type PublicationPartKind, type PublicationPersonalDetailKind
} from "../../../../packages/contract/src/index.js";
import type { CheckedText } from "./material.js";

/**
 * The detector before the publication check's AI calls: the kernel's pattern-and-check-digit scan (`findPersonalData`), run
 * only on what the person typed, the texts that go public word for word. A hit refuses under rule 3 at once, with no AI call.
 * AI-written text, sources, quotes and links are left to the judge: a source's link with a query string, or any long figure an
 * AI quotes, would hit.
 *
 * The scan was built to hold back an AI's web search, where a false alarm costs one search; here a false alarm keeps a
 * person's debate private, so only what is plainly an identifier counts:
 *  - always: an email address, and the kinds whose check digits hold (an IBAN, a Romanian personal numeric code);
 *  - a card number written as one (13 to 19 digits, plain or in groups of four to six, never with dots), whose Luhn digit holds;
 *  - a phone number written as one: with a leading `+`, `(` or `0`, and not a figure, a range of figures, a decimal, a
 *    year range or a date (`(1990-2000)`, `+1.500.000`, `0.000000001`, `01.01.2020-31.12.2023`);
 *  - an identity number of a known shape: an identity card's series and number (`RX 123456`), a US social security
 *    number, a UK national insurance number, or capital letters followed by six or more digits (a passport number).
 * Not counted: the scan's "any other run of 9 or more digits" (a budget of 1250000000 lei), a word that is a number with its
 * unit (150000km), and a web address's query string (https://example.org/page?id=3). The judge reads all of these as well.
 */

/** The authors whose path title and question are the person's own words (start-paths-at-ask.ts storedPathOf). */
const PERSON_AUTHORS: ReadonlySet<string> = new Set(["PERSON_EDITED", "PERSON_OWN_VIEW"]);

const strings = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const records = (value: unknown): Record<string, unknown>[] =>
  Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => item !== null && typeof item === "object" && !Array.isArray(item)) : [];
const recordOf = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

/**
 * What the person typed, each beside the part kind it is judged under (material.ts CHECKED_TEXT_PATHS): the question; a path the
 * person wrote or edited (its title and question) and every viewpoint marked `own`, under QUESTION; and their own words inside a
 * report (`reports[].paths[].dig.own_words[]`, `reports[].paths[].own.own_words[]`), under ARGUMENTS.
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
  for (const report of records(root.reports)) {
    for (const path of records(report.paths)) {
      for (const text of [...strings(recordOf(path.dig)?.own_words), ...strings(recordOf(path.own)?.own_words)]) out.push({ kind: "ARGUMENTS", text });
    }
  }
  return out;
}

const YEAR = /^(?:19|20)\d\d$/u;
const DATE = /(?:^|\D)(?:0?[1-9]|[12]\d|3[01])\.(?:0?[1-9]|1[0-2])\.(?:19|20)\d\d(?:\D|$)/u;
const DECIMAL = /^\d+\.\d+$/u;
const GROUPED_BY_DOTS = /^[1-9]\d{0,2}(?:\.\d{3})+$/u;
const GROUPED = /^[1-9]\d{0,2}(?:([ .])\d{3})(?:\1\d{3})*$/u;
/** One figure of a range: a plain whole number, a figure grouped in thousands, a year, a decimal or a date. */
function figure(piece: string): boolean {
  return /^(?:0|[1-9]\d*)$/u.test(piece) || GROUPED.test(piece) || YEAR.test(piece) || DECIMAL.test(piece) || DATE.test(piece);
}

function writtenAsPhone(span: string): boolean {
  const prefix = /^(?:\(\+?|\+)/u.exec(span)?.[0] ?? "";
  const rest = span.slice(prefix.length);
  if (prefix === "" && !rest.startsWith("0")) return false;
  const groups = rest.split(/\D+/u).filter(group => group !== "");
  if (groups.every(group => YEAR.test(group))) return false;
  if (DATE.test(rest) || DECIMAL.test(rest) || GROUPED_BY_DOTS.test(rest)) return false;
  if (prefix === "(" && GROUPED.test(rest)) return false;
  const pieces = rest.split(/\s*[-–]\s*/u);
  if (pieces.length > 1 && pieces.every(figure)) return false;
  return true;
}

function writtenAsCard(span: string): boolean {
  return /^\d{13,19}$/u.test(span) || /^\d{4,6}(?:[ -]\d{4,6})+$/u.test(span);
}

function shapedAsIdentityNumber(span: string): boolean {
  return /^\d{3}-\d{2}-\d{4}$/u.test(span)
    || /^[A-Z]{2} ?\d{6}$/u.test(span)
    || /^[A-Z]{2} ?\d{2} ?\d{2} ?\d{2} ?[A-D]$/u.test(span)
    || /^\p{Lu}{1,3}\d{6,}$/u.test(span);
}

/** For each kind the scan finds, whether a finding of that kind, read from its own span, counts on what the person typed. */
const COUNTS: Readonly<Record<PersonalDataKind, (span: string) => boolean>> = Object.freeze({
  EMAIL: () => true, IBAN: () => true, NATIONAL_ID: () => true,
  CARD: writtenAsCard, PHONE: writtenAsPhone, ID_NUMBER: shapedAsIdentityNumber,
  URL_QUERY: () => false
});

/** The kinds of personal detail in a text the person typed, each once, in the statement's order. The matched text never leaves. */
export function personalDetailKinds(text: string): readonly PublicationPersonalDetailKind[] {
  const found = new Set<string>(findPersonalData(text)
    .filter(finding => COUNTS[finding.kind](text.slice(finding.start, finding.end)))
    .map(finding => finding.kind));
  return PUBLICATION_PERSONAL_DETAIL_KINDS.filter(kind => found.has(kind));
}

export type PersonTypedDetails = Readonly<{ partKinds: readonly PublicationPartKind[]; details: readonly PublicationPersonalDetailKind[] }>;

/** Where, and of which kinds, the person's own text carries a personal detail; null when it carries none. */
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
