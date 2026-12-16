"use client";

import { flushSync } from "react-dom";
import { I } from "@/components/ui/kit";
import { t, tPlural } from "@/lib/i18n/translate";
import type { PathPlanAction } from "@/lib/v4/pathPlan";
import type { StartPlanProps } from "./V4StartRow";

/*
 * UX review finding 21, "the thread and the pile" (owner, 16 Dec 2026; draft ui_designs/paths-thread-pile-draft.html): the
 * well under the choosing card's paths, where the thread from the first picked row ends. Each path pressed lands here as a
 * strip (its number and title, in the order pressed); a path pressed again leaves. One strip: "Press one more." Two or more:
 * the one blue button, "Join 3 into one", and what joining frees (as a share of the day, or of the month on the Free plan,
 * when the page has one). Join sends the plan's combine for every picked path at once; done, the strips are gone (the model
 * clears the picks) and focus is on the joined path, where the picked paths began; a refusal goes to `onRefusal` (the card
 * says why) and the picks stay. This replaces 16b's combine line, which was drawn for exactly two ticks.
 */

/** The picked paths in the order they were pressed (the plan's selection; a chip is never picked on the choosing card). */
function pickedInOrder(props: StartPlanProps): readonly Readonly<{ key: string; n: number; title: string; ai: boolean }>[] {
  const { plan } = props;
  return plan.selected.flatMap((key) => {
    const at = plan.paths.findIndex((path) => path.key === key);
    const path = plan.paths[at];
    return path === undefined ? [] : [{ key, n: at + 1, title: path.title, ai: path.wording !== "PERSON" }];
  });
}

export function V4StartPile(props: StartPlanProps) {
  const { plan, catalog, locale, dispatch, onRefusal, share } = props;
  const picked = pickedInOrder(props);
  const count = picked.length;
  const freed = count - 1;
  const frees = count < 2 ? null : share === null
    ? tPlural(catalog, "v4.start.pile.frees", freed, locale)
    : tPlural(catalog, "v4.start.combineFreesShare", freed, locale, {
      share: t(catalog, plan.freePlan ? "v4.start.share.month" : "v4.start.share.day", { percent: Math.abs(share.delta) })
    });
  const join = (): void => {
    const first = Math.min(...picked.map((one) => one.n - 1));
    const action: PathPlanAction = { type: "COMBINE_SELECTED" };
    // The page is drawn again before focus moves: the strips go with the picks, and the joined path is a new row.
    const refusal = flushSync(() => dispatch(action));
    if (refusal !== null) {
      onRefusal(refusal, action);
      return;
    }
    document.querySelectorAll<HTMLElement>(".a4StartList .a4StartRowButton")[first]?.focus();
  };
  return (
    <section className={count > 0 ? "ap-pile a4StartPile a4StartPile--on" : "ap-pile a4StartPile"} aria-label={t(catalog, "v4.start.pile.label")}>
      {count === 0 ? <p className="sm t2 a4StartPileEmpty">{t(catalog, "v4.start.pile.empty")}</p> : (
        <ol className="ap-strips a4StartPileStrips">
          {picked.map((one) => (
            <li key={one.key} className="ap-strip a4StartPileStrip">
              <b aria-hidden="true">{one.n}</b>
              <span dir="auto" data-ai-generated={one.ai ? "true" : undefined}>{one.title}</span>
            </li>
          ))}
        </ol>
      )}
      {count === 0 ? null : (
        <div className="ap-pileSide a4StartPileSide">
          {count === 1 ? <p className="sm t2 a4StartPileOneMore">{t(catalog, "v4.start.pile.oneMore")}</p> : (
            <>
              {/* The count is in the key, so the button gives a small bump each time a path joins the pile. */}
              <button key={count} type="button" className="ap-join a4StartPileJoin" onClick={join}>
                <span className="ap-joinDot" aria-hidden="true"><I.map /></span>
                {tPlural(catalog, "v4.start.pile.join", count, locale)}
              </button>
              {frees === null ? null : <p className="sm t2 a4StartPileFrees">{frees}</p>}
            </>
          )}
        </div>
      )}
    </section>
  );
}
