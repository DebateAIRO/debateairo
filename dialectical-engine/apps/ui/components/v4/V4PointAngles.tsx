"use client";

import { useId } from "react";
import { cx, I } from "@/components/ui/kit";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { V4PointAngles } from "@/lib/v4/usePointAngles";

/*
 * A point's angles, above its dig button. A dig of one point starts small: by default it looks into one angle. Where the
 * path's AI suggestions rest on this point, they are listed here in the AIs' order with the first one ticked, and the
 * person may tick up to `most` of them; each ticked angle is one path of the dig, and the button's share follows the count
 * (lib/v4/digQuota.ts quotaByPaths). With no angle offered, or none ticked, one line says the AIs choose the one angle that
 * suits the point best. The boxes are the panel's own pick boxes (the design's drawn box beside the words). While this
 * point's dig counts down its Undo window, the boxes are closed, so what is sent is what was shown. Nothing here fetches
 * or keeps anything; the page keeps the ticks (lib/v4/usePointAngles.ts).
 */
export function V4PointAngles(props: Readonly<{
  angles: V4PointAngles;
  /** The point's dig waits in its Undo window: nothing may change. */
  locked: boolean;
  onToggle: (suggestionId: string) => void;
  catalog: MessageCatalog;
}>) {
  const { angles, catalog } = props;
  const headingId = useId();
  const hintId = useId();
  if (angles.angles.length === 0) {
    return <p className="sm t2 m4PanelHint m4PointAnglesNone">{t(catalog, "v4.pointDig.aiChooses")}</p>;
  }
  const full = angles.chosen.length >= angles.most;
  return (
    <section className="m4PointAngles" aria-labelledby={headingId} aria-describedby={hintId}>
      <p id={headingId} className="sm b m4PointAnglesHead">{t(catalog, "v4.pointDig.heading")}</p>
      <p id={hintId} className="sm t2 m4PanelHint">{t(catalog, "v4.pointDig.hint", { count: angles.most })}</p>
      <ul className="mp-pRows m4PanelRows">
        {angles.angles.map((angle) => {
          const ticked = angles.chosen.includes(angle.suggestion_id);
          const closed = props.locked || (!ticked && full);
          return (
            <li key={angle.suggestion_id} className={cx("mp-pSug m4SugRow", ticked && "m4SugPicked")}>
              <div className="mp-pOpen m4SugRowHead">
                <label className={cx("chk", ticked && "on", "m4PanelPick")}>
                  <input type="checkbox" className="sr" checked={ticked} disabled={closed} onChange={() => props.onToggle(angle.suggestion_id)} />
                  <span className="chkBox" aria-hidden="true"><I.tick /></span>
                  <span className="sr">
                    {t(catalog, "v4.suggest.pick", { text: angle.text })}
                    {!ticked && full ? ` ${t(catalog, "v4.suggest.full")}` : null}
                  </span>
                </label>
                <p className="mp-pOpenB m4SugRowText"><span data-ai-generated="true">{angle.text}</span></p>
              </div>
            </li>
          );
        })}
      </ul>
      {/* A greyed box always has its reason in sight (dig-f22). */}
      {full && angles.chosen.length < angles.angles.length ? <p className="sm t2 m4PanelHint">{t(catalog, "v4.suggest.full")}</p> : null}
      {angles.chosen.length === 0 ? <p className="sm t2 m4PanelHint">{t(catalog, "v4.pointDig.aiChooses")}</p> : null}
    </section>
  );
}
