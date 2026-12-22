import type { RunTotals } from "@debateai/contract";
import { formatNumber, t, tPlural, type MessageCatalog } from "../i18n/translate.js";

/*
 * The words of the totals line, what went into an answer with the first debate and its digs counted together:
 * "5 AIs, each from a different company · 198 AI calls · 16 web searches · 47 pages read · including its 3 digs". Counts only,
 * never an amount, a model or a company's name. A part with nothing to say is left out; a debate that sent no search says "not
 * checked on the web" in place of the two web counts. When only its digs searched (the first debate sent none), the line says
 * so: "first debate not checked on the web · 3 web searches in digs". When that cannot be told (totals counted before the first
 * debate's searches were counted apart, with digs that searched), the line says the searches as before.
 * Every place that says the line says it from here, from the `v4.totals.*` words: the debate page and the public page
 * (components/v4/V4Totals.tsx), the lists' cards, and the report's PDF (lib/report/investigationReportModel.ts).
 */

/** How many searches the first debate itself sent, or null when the totals cannot tell. */
function firstSearchesOf(totals: RunTotals): number | null {
  if (totals.first_searches !== undefined) return totals.first_searches;
  return totals.searches === 0 || totals.digs === 0 ? totals.searches : null;
}

/** The line's parts, in their order; empty when there are no totals or no call. */
export function totalsParts(totals: RunTotals | null | undefined, catalog: MessageCatalog, locale: string): readonly string[] {
  if (totals === null || totals === undefined || totals.calls === 0) return [];
  const part = (key: string, count: number): string => tPlural(catalog, `v4.totals.${key}`, count, locale, { n: formatNumber(locale, count) });
  return [
    ...(totals.ais > 0 ? [aisPart(totals, catalog, locale, part)] : []),
    part("calls", totals.calls),
    ...(totals.searches === 0
      ? [t(catalog, "v4.totals.noWeb")]
      : firstSearchesOf(totals) === 0
        ? [t(catalog, "v4.totals.firstNoWeb"), part("digSearches", totals.searches), ...(totals.pages > 0 ? [part("pages", totals.pages)] : [])]
        : [part("searches", totals.searches), ...(totals.pages > 0 ? [part("pages", totals.pages)] : [])]),
    ...(totals.digs > 0 ? [part("digs", totals.digs)] : [])
  ];
}

/**
 * The AIs part. A debate of one company's AIs counts one company (`ais` 1) and, beside it, how many models of that company made the calls
 * (`models`, sent only then): two or more say "{n} AIs, all from one company"; one says "1 AI", as before. Without `models`, as always.
 */
function aisPart(totals: RunTotals, catalog: MessageCatalog, locale: string, part: (key: string, count: number) => string): string {
  const models = totals.models;
  if (models === undefined || models < 2) return part("ais", models ?? totals.ais);
  return t(catalog, "v4.totals.ais.oneCompany", { n: formatNumber(locale, models) });
}

/** The parts as one line, or null when there is nothing to say. */
export function totalsLine(totals: RunTotals | null | undefined, catalog: MessageCatalog, locale: string): string | null {
  const parts = totalsParts(totals, catalog, locale);
  return parts.length === 0 ? null : parts.join(" · ");
}
