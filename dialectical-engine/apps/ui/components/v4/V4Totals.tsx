"use client";

import type { RunTotals } from "@debateai/contract";
import { formatNumber, t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { useRunCalls } from "@/lib/v4/runCalls";

/*
 * What went into an answer, the first debate and every dig made on it counted together, as one plain line:
 * "5 AIs, each from a different company · 198 AI calls · 16 web searches · 47 pages read". Counts only, never an amount, a
 * model or a company's name. A part with nothing to say is left out; a debate that sent no search says "not checked on the
 * web" in place of the two web counts. With no totals (an older debate, a public copy published before them) or no call,
 * there is no line at all.
 */

/** The line's parts, in their order; empty when there is nothing to say. */
export function totalsParts(totals: RunTotals | null | undefined, catalog: MessageCatalog, locale: string): readonly string[] {
  if (totals === null || totals === undefined || totals.calls === 0) return [];
  const part = (key: string, count: number): string => tPlural(catalog, `v4.totals.${key}`, count, locale, { n: formatNumber(locale, count) });
  return [
    ...(totals.ais > 0 ? [part("ais", totals.ais)] : []),
    part("calls", totals.calls),
    ...(totals.searches === 0
      ? [t(catalog, "v4.totals.noWeb")]
      : [part("searches", totals.searches), ...(totals.pages > 0 ? [part("pages", totals.pages)] : [])]),
    ...(totals.digs > 0 ? [part("digs", totals.digs)] : [])
  ];
}

export function V4Totals(props: Readonly<{ totals: RunTotals | null | undefined; catalog: MessageCatalog; locale: string; className?: string }>) {
  const parts = totalsParts(props.totals, props.catalog, props.locale);
  if (parts.length === 0) return null;
  return (
    <p className={`sm mut m4Totals${props.className === undefined ? "" : ` ${props.className}`}`} data-v4-totals="">
      <span className="sr">{t(props.catalog, "v4.totals.label")} </span>
      {parts.join(" · ")}
    </p>
  );
}

/**
 * The owner's line for one of their own debates or digs, read once its answer stands (GET /v1/runs/{id}/calls, the same
 * read the paths' calls come from). Nothing while it is read, or when it cannot be.
 */
export function V4RunTotals(props: Readonly<{ runId: string | null; ready: boolean; catalog: MessageCatalog; locale: string; className?: string }>) {
  const calls = useRunCalls(props.runId, props.ready);
  return (
    <V4Totals totals={calls?.totals} catalog={props.catalog} locale={props.locale}
      {...(props.className === undefined ? {} : { className: props.className })} />
  );
}
