"use client";

import type { RunTotals } from "@debateai/contract";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { useRunCalls } from "@/lib/v4/runCalls";
import { totalsParts } from "@/lib/v4/runTotals";

/*
 * What went into an answer, the first debate and every dig made on it counted together, as one plain line under it
 * (lib/v4/runTotals.ts says the words). With no totals (an older debate, a public copy published before them) or no call,
 * there is no line at all. Each part is a box of its own that keeps the dot after it ("198 AI calls ·"), so the line wraps only
 * between parts and a dot never starts a line; a part wider than the line wraps inside its box.
 */

export function V4Totals(props: Readonly<{ totals: RunTotals | null | undefined; catalog: MessageCatalog; locale: string; className?: string }>) {
  const parts = totalsParts(props.totals, props.catalog, props.locale);
  if (parts.length === 0) return null;
  return (
    <p className={`sm mut m4Totals${props.className === undefined ? "" : ` ${props.className}`}`} data-v4-totals="">
      <span className="sr">{t(props.catalog, "v4.totals.label")} </span>
      {parts.map((part, at) => (
        <span key={at}>
          <span className="m4TotalsPart">{at < parts.length - 1 ? `${part} ·` : part}</span>
          {at < parts.length - 1 ? " " : null}
        </span>
      ))}
    </p>
  );
}

/**
 * The owner's line for one of their own debates or digs, read once its answer stands (GET /v1/runs/{id}/calls, the same
 * read the paths' calls come from). Nothing while it is read, or when it cannot be.
 *
 * `first` (phone loading, 6 Dec 2026): the totals as the page's server read them with the debate, shown until the page's
 * own read answers. With them the line is in the page the server sends; without, it arrived once the scripts had run and
 * pushed the answer down under a reader who had already begun it.
 */
export function V4RunTotals(props: Readonly<{
  runId: string | null; ready: boolean; catalog: MessageCatalog; locale: string; className?: string; first?: RunTotals | null;
}>) {
  const calls = useRunCalls(props.runId, props.ready);
  return (
    <V4Totals totals={calls?.totals ?? (props.ready ? props.first : null)} catalog={props.catalog} locale={props.locale}
      {...(props.className === undefined ? {} : { className: props.className })} />
  );
}
