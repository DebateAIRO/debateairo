"use client";

import { Fragment, type ReactNode } from "react";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { pathPlanRows, pathPlanToAsk, type PathPlan, type PathPlanRow, type PlanPath } from "@/lib/v4/pathPlan";
import { aiMark } from "./V4PathRow";

/*
 * What Start would do with the ticked list, in the page's bar: one mark for each ticked path and each place left, how much room
 * there is, and one sentence that names the paths, the linked ones together. Under it the one thing to know before the press:
 * nothing is ticked, more is ticked than the person's plan allows, or an AI still has to write a joined path, which counts.
 * A dig says the same under its cards, without the marks (how much room it has is its cards' as well as its paths') and without what
 * an AI still has to write, which its button says beside it.
 */

/** Stands in for the names while the sentence around them is read from the catalogue. */
const NAMES = "\u2063\u2063";

/** A catalogue sentence with `inside` in the place of its names. */
function around(sentence: string, inside: ReactNode): ReactNode {
  const [before = "", after = ""] = sentence.split(NAMES);
  return <>{before}{inside}{after}</>;
}

const Title = ({ path }: Readonly<{ path: PlanPath }>) => <span dir="auto" data-ai-generated={aiMark(path)}>{path.title}</span>;

function Name({ row, catalog }: Readonly<{ row: PathPlanRow; catalog: MessageCatalog }>) {
  if (row.kind === "PATH") return <Title path={row.path} />;
  return (
    <span className="pk-saidJoin">
      {around(t(catalog, "v4.start.ticked.together", { names: NAMES }), row.from.map((path, at) => (
        <Fragment key={path.key}>{at === 0 ? null : " + "}<Title path={path} /></Fragment>
      )))}
    </span>
  );
}

export type V4TickedPathsProps = Readonly<{
  plan: PathPlan;
  /** The most paths the person's plan allows. */
  max: number;
  /** The linked paths an AI's words are here for, or on their way: Start asks for none of them. */
  asked: ReadonlySet<string>;
  catalog: MessageCatalog;
  locale: string;
  /** A dig's cards; `wholePath`: with none ticked its button digs the whole path, so nothing asks for a tick. */
  dig?: Readonly<{ wholePath: boolean }>;
}>;

export function V4TickedPaths({ plan, max, asked, catalog, locale, dig }: V4TickedPathsProps) {
  const rows = pathPlanRows(plan).filter((row) => row.n !== null);
  const count = rows.length;
  const over = count - max;
  const toWrite = pathPlanToAsk(plan, asked).length;
  const room = over > 0 ? tPlural(catalog, "v4.start.ticked.over", over, locale)
    : over === 0 ? t(catalog, "v4.start.ticked.full", { count: max }) : tPlural(catalog, "v4.start.ticked.room", -over, locale);
  const line = count === 0 ? dig === undefined ? t(catalog, "v4.start.ticked.none") : dig.wholePath ? null : t(catalog, "v4.cards.none")
    : over > 0 ? tPlural(catalog, "v4.start.ticked.overLine", over, locale, { max })
      : toWrite > 0 && dig === undefined ? tPlural(catalog, "v4.start.ticked.written", toWrite, locale) : null;
  // The marks say the list is full where there are any; a dig says it in words.
  const full = dig !== undefined && over === 0 ? room : null;
  return (
    <div className={dig === undefined ? "pk-said" : "pk-said pk-said--page"}>
      {dig !== undefined ? null : <p className="pk-pips">
        <span aria-hidden="true">
          {rows.map((row, at) => (
            <i key={row.key} className={[row.kind === "LINKED" ? "j" : "", at >= max ? "x" : ""].filter((one) => one !== "").join(" ") || undefined}>
              {row.kind === "LINKED" ? row.from.map((path) => <u key={path.key} />) : null}
            </i>
          ))}
          {Array.from({ length: Math.max(0, -over) }, (_, at) => <i key={`e${at}`} className="e" />)}
        </span>
        {room}
      </p>}
      {count === 0 || over > 0 ? null : (
        <p className="a4StartBarGet">
          {around(tPlural(catalog, dig === undefined ? "v4.start.ticked.paths" : "v4.pick.digPaths", count, locale, { names: NAMES }), rows.map((row, at) => (
            <Fragment key={row.key}>{at === 0 ? null : ", "}<Name row={row} catalog={catalog} /></Fragment>
          )))}
        </p>
      )}
      {full === null ? null : <p className="pk-saidNote" data-dig-full="">{full}</p>}
      <p className="pk-saidNote" role="status">{line}</p>
    </div>
  );
}
