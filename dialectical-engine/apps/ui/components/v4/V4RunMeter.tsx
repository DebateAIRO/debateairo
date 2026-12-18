import { t, type MessageCatalog } from "@/lib/i18n/translate";
import type { DockSegment } from "@/lib/v4/runDock";

/*
 * UX review finding 24, design C: one meter for a running debate, one piece for each step of each path and one for the answer
 * (lib/v4/runDock.ts dockMeterOf). The bar at the foot of every page draws it (components/v4/V4RunDock.tsx), and so does the debate's
 * own pinned bar on a phone. Its labels show where there is room (the opened bar); the slim line hides them. It is one image to a
 * screen reader, which hears `label`.
 */
export function V4RunMeter({ segments, label, catalog }: Readonly<{ segments: readonly DockSegment[]; label: string; catalog: MessageCatalog }>) {
  return (
    <span className="rdMeter" role="img" aria-label={label}>
      {segments.map((segment) => {
        if (segment.kind === "FELL") {
          return (
            <span key={`p${String(segment.n)}`} className="rdSeg fell">
              <span className="rdBar"><i /></span>
              <span className="rdLab" title={t(catalog, "v4.dock.path", { n: segment.n })}>{t(catalog, "v4.state.DIDNT_FINISH")}</span>
            </span>
          );
        }
        if (segment.kind === "ANSWER") {
          return (
            <span key="answer" className={`rdSeg ans${segment.full ? " full" : ""}`}>
              <span className="rdBar"><i className={segment.cell} /></span>
              <span className="rdLab">{t(catalog, "v4.paths.carryOn.ANSWER")}</span>
            </span>
          );
        }
        return (
          <span key={`p${String(segment.n)}`} className={`rdSeg${segment.full ? " full" : ""}`}>
            <span className="rdBar">{segment.cells.map((cell, index) => <i key={index} className={cell} />)}</span>
            <span className="rdLab">{t(catalog, "v4.dock.path", { n: segment.n })}</span>
          </span>
        );
      })}
    </span>
  );
}
