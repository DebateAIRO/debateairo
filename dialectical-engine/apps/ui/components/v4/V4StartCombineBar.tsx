"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { t, tPlural, type MessageCatalog } from "@/lib/i18n/translate";
import { isPicking, type PathPlan } from "@/lib/v4/pathPlan";
import { pickedTitle, type StartPlanProps } from "./V4StartRow";

/*
 * V4 start step, Task 72 (choose-d3, choose-f7, owner answer Q7; spec 2026-11-03 §2 items 5 and 6): the combine line while
 * "Combine with…" is picking. It names the picked path and asks for the other one: "Combine “Whole-system costs” with… Pick
 * a path." Beside it, the true share after combining and the change in grey: "Combining frees 1 path (about 15%, −3%)"
 * (Task 69's line; no period named, journey-f8). Cancel, or Escape, combines nothing and puts focus on the first row. The
 * page places it above a slimmer Start bar (Task 75's combineLine). Nothing picked: no line.
 * UX review finding 21 (owner, 16 Dec 2026): the choosing card's picked paths are joined from its pile (V4StartPile), so this
 * line is only "Combine with…" picking, which a dig's ⋯ still offers. Picks without picking show no line.
 */

/** Stands in for the path's title in its sentence, so the title alone is marked as AI text. */
const TITLE_MARK = "\u0000";

/** The paths of the list that are picked (ticked), in list order. */
function pickedPaths(plan: PathPlan): PathPlan["paths"] {
  return plan.paths.filter((path) => plan.selected.includes(path.key));
}

/**
 * How many paths a combine frees, for its share (`StartPlanProps.share`): "Combine with…" joins the picked path with one
 * other, so one; the pile's paths become one path, so one less than their number.
 */
export function startCombineFrees(plan: PathPlan): number {
  return Math.max(1, pickedPaths(plan).length - 1);
}

/** "Combining frees 1 path (about 15%, −3%)", its "−3%" in the grey of a share change; null without a share. */
function freesLine(catalog: MessageCatalog, locale: string, share: StartPlanProps["share"], freed: number): ReactNode {
  if (share === null) return null;
  const delta = Math.abs(share.delta);
  const line = tPlural(catalog, "v4.start.combineFrees", freed, locale, { percent: share.percent, delta });
  const mark = t(catalog, "v4.start.shareDown", { percent: delta });
  const at = line.lastIndexOf(mark);
  if (at < 0) return line;
  return (
    <>
      {line.slice(0, at)}
      <span className="a4ShareChange" dir="ltr">{mark}</span>
      {line.slice(at + mark.length)}
    </>
  );
}

export function V4StartCombineBar(props: StartPlanProps) {
  const { plan, catalog, locale, dispatch, onRefusal, share } = props;
  const first = plan.selected[0];
  const picked = first === undefined ? null : pickedTitle(plan, first);
  if (picked === null) return null;
  const cancel = (): void => {
    dispatch({ type: "CLEAR_SELECTION" });
    document.querySelector<HTMLElement>(".a4StartList .a4StartRowButton")?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    cancel();
  };
  const frees = freesLine(catalog, locale, share, startCombineFrees(plan));
  // Picks without "Combine with…" picking are the pile's (finding 21): no line.
  if (!isPicking(plan)) return null;
  const [before = "", after = ""] = t(catalog, "v4.start.combineWith.pick", { title: TITLE_MARK }).split(TITLE_MARK);
  return (
    <div className="slab row between g12 a4StartCombineBar" style={{ padding: "14px 18px" }} onKeyDown={onKeyDown}>
      <p className="b a4StartCombineBarPick">
        {before}
        <span dir="auto" data-ai-generated={picked.ai ? "true" : undefined}>{picked.text}</span>
        {after}
      </p>
      {frees === null ? null : <p className="sm t2 a4StartCombineBarFrees">{frees}</p>}
      <button type="button" className="btn out sm a4StartCombineBarCancel" onClick={cancel}>{t(catalog, "v4.start.combineWith.cancel")}</button>
    </div>
  );
}
