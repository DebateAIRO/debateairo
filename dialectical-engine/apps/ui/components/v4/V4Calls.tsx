"use client";

import { CALL_KINDS, type CallCount, type CallKind, type PublicDigCalls } from "@debateai/contract";
import { Fold } from "@/components/ui/live";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { callsTotal, mergedCallCounts } from "@/lib/v4/runCalls";
import { PanelFold } from "./V4Sources";

/*
 * How many AI calls a path (or a dig) made, and what for, so a person sees what their credits paid for. Closed it is one
 * line, so it never stands between the reader and the text: "AI calls: 38". Open, each kind of work is
 * a group of small marks, one per call, with a bar, its name and its count, in the home page's strip's language. A call
 * made again after a try failed is a faded mark, kept apart from the first tries. Counts only, never an amount. The marks are
 * hidden from screen readers; each group's words say the same.
 */

const MARKS_SHOWN_MAX = 120;

function KindGroup({ one, catalog }: Readonly<{ one: CallCount; catalog: MessageCatalog }>) {
  const count = one.calls + one.retries;
  const kind = t(catalog, `v4.calls.kind.${one.kind}`);
  const shown = Math.min(count, MARKS_SHOWN_MAX);
  const calls = Math.min(one.calls, shown);
  return (
    <li className="m4Calls-kind" data-kind={one.kind} style={{ flexGrow: Math.max(count, 6) }}>
      <span className="m4Calls-marks" aria-hidden="true">
        {Array.from({ length: shown }, (_, at) => <span key={at} className={at < calls ? "m4Calls-m" : "m4Calls-m again"} />)}
      </span>
      <span className="m4Calls-bar" aria-hidden="true" />
      <span className="m4Calls-meta">
        <span className="m4Calls-name" aria-hidden="true">{kind}</span>
        <span className="m4Calls-n" aria-hidden="true">{count}</span>
        <span className="sr">
          {t(catalog, "v4.calls.kindCount", { kind, count })}
          {one.retries > 0 ? ` ${t(catalog, "v4.calls.kindAgain", { count: one.retries })}` : ""}
        </span>
      </span>
    </li>
  );
}

/** The open picture: the caption, one group per kind in their order, and the faded marks' line when there are any. */
export function V4CallsPicture(props: Readonly<{ counts: readonly CallCount[]; scope: "path" | "dig"; catalog: MessageCatalog }>) {
  const { catalog } = props;
  const counts = CALL_KINDS.flatMap((kind: CallKind) => props.counts.filter((one) => one.kind === kind));
  const again = counts.some((one) => one.retries > 0);
  return (
    <div className="m4Calls" data-v4-calls>
      <p className="m4Calls-cap">{t(catalog, props.scope === "dig" ? "v4.calls.captionDig" : "v4.calls.caption")}</p>
      <ul className="m4Calls-strip" aria-label={t(catalog, "v4.calls.listLabel")}>
        {counts.map((one) => <KindGroup key={one.kind} one={one} catalog={catalog} />)}
      </ul>
      {again ? (
        <p className="m4Calls-again">
          <span className="m4Calls-m again" aria-hidden="true" />
          <span>{t(catalog, "v4.calls.againNote")}</span>
        </p>
      ) : null}
    </div>
  );
}

/**
 * The one line that opens the picture: the panel's fold on the owner's page, the public page's small fold there. Nothing
 * when there are no calls to show.
 */
export function V4CallsFold(props: Readonly<{
  counts: readonly CallCount[] | null | undefined;
  scope: "path" | "dig";
  catalog: MessageCatalog;
  look: "panel" | "public";
}>) {
  const counts = props.counts === null || props.counts === undefined ? [] : mergedCallCounts([props.counts]);
  const total = callsTotal(counts);
  if (total === 0) return null;
  const head = t(props.catalog, "v4.calls.head", { count: total });
  const picture = <V4CallsPicture counts={counts} scope={props.scope} catalog={props.catalog} />;
  return props.look === "panel"
    ? <PanelFold className="m4PanelCalls" headClassName="m4PanelCallsHead" head={head}>{picture}</PanelFold>
    : <Fold className="pd-mini pd-miniS pd-calls" head={head}>{picture}</Fold>;
}

/**
 * A dig's own AI calls on the public page, under the dig: the same fold as the debate's own paths there, opening to the dig's calls
 * by kind. A dig whose page copy kept only its total says the closed line alone, with nothing to open; one with no count says nothing.
 */
export function V4PublicDigCalls(props: Readonly<{ calls: PublicDigCalls | null | undefined; catalog: MessageCatalog }>) {
  const { calls } = props;
  if (calls === null || calls === undefined) return null;
  if (calls.counts !== undefined) return <V4CallsFold counts={calls.counts} scope="dig" catalog={props.catalog} look="public" />;
  return calls.total > 0
    ? <p className="sm mut pd-callsTotal" data-public-dig-calls-total>{t(props.catalog, "v4.calls.head", { count: calls.total })}</p>
    : null;
}
