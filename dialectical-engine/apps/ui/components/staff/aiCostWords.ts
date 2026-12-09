import { formatNumber, t, type MessageCatalog } from "../../lib/i18n/translate.js";

/*
 * What the Team page's "AI cost" tab writes: money, shares, the plan, a step's name, a short id and the id found in pasted
 * text. Pure functions, kept beside AiCostPanel so the panel only draws.
 */
const K = "staff.aiCost";
const MICROS_PER_DOLLAR = 1_000_000;

/**
 * An amount in dollars from whole millionths. Many AI calls cost well under a cent, and the cent rounding of the other
 * staff groups would write them all as $0.00. So: two decimals from one dollar up, four under one dollar, and six (every
 * millionth) under a hundredth of a cent, so even the smallest charge keeps a digit that means something.
 */
export function formatCost(locale: string, micros: number): string {
  const digits = micros === 0 || micros >= MICROS_PER_DOLLAR ? 2 : micros >= 100 ? 4 : 6;
  return formatNumber(locale, micros / MICROS_PER_DOLLAR, { style: "currency", currency: "USD", minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** A part of a whole as a percentage with one decimal at most ("12.5%"); null when the whole is nothing. */
export function formatShare(locale: string, part: number, whole: number): string | null {
  if (whole <= 0) return null;
  return formatNumber(locale, part / whole, { style: "percent", maximumFractionDigits: 1 });
}

/** A ratio of two amounts with two decimals ("1.07"), as the reader's language writes it. */
export function formatRatio(locale: string, ratio: number): string {
  return formatNumber(locale, ratio, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** A count as the reader's language writes it ("1,234"). */
export function formatCount(locale: string, count: number): string {
  return formatNumber(locale, count);
}

/** The first id (a uuid) in what was pasted: a bare id, or a page's address that holds one. Null when there is none. */
export function firstId(text: string): string | null {
  const match = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu.exec(text);
  return match === null ? null : match[0].toLowerCase();
}

/**
 * What a table cell calls a step: its short name, else its plain words, else its code. The Owner's two tabs, AI cost and AI
 * problems, name a step the same way, so a step reads the same on both.
 */
export function shownStepName(name: string | null, words: string | null, code: string): string {
  return name ?? words ?? code;
}

/** The first eight characters of an id, enough to tell the rows of one table apart. */
export function shortId(id: string): string {
  return id.slice(0, 8);
}

/** The plan as the server gives it: Free and premium in plain words, anything else printed as it is, null as nothing. */
export function planWords(plan: string | null, catalog: MessageCatalog): string | null {
  if (plan === null) return null;
  if (plan === "free" || plan === "premium") return t(catalog, `${K}.plan.${plan}`);
  return plan;
}

/**
 * The line that holds what the charges were charged against their list price: how much less (or more) as a percentage
 * of the list price. Null when no charge has a known list price.
 */
export function listLine(locale: string, catalog: MessageCatalog, totals: Readonly<{ list_micros: number; listed_charge_micros: number; listed_charges: number }>): string | null {
  if (totals.listed_charges <= 0) return null;
  const values = { list: formatCost(locale, totals.list_micros), charged: formatCost(locale, totals.listed_charge_micros) };
  const gap = totals.list_micros - totals.listed_charge_micros;
  if (gap === 0) return t(catalog, `${K}.list.same`, values);
  // A list price of nothing has no percentage to give.
  if (totals.list_micros <= 0) return t(catalog, `${K}.list.plain`, values);
  const percent = formatShare(locale, Math.abs(gap), totals.list_micros)!;
  return t(catalog, gap > 0 ? `${K}.list.less` : `${K}.list.more`, { ...values, percent });
}
