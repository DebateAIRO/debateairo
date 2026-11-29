"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";

/*
 * V4 screen review (owner's picks, 3 Nov 2026), journey-f18 / read-f25: ONE step marker for every V4 page, with the same four
 * steps everywhere, "Your question · What we'll look into · The map · Your report", and the step the person is on marked.
 * A dig's page is on the map step and shows all four as well (it used to drop the second step). The shapes:
 *   "line"  the small marker at the top of a page (step 1, step 2, the waiting screens, the map, the report): the names on
 *           a computer; on a phone the design's rule shows only the current one's name;
 *   "dots"  the knots alone, the names kept for screen readers.
 * Each carries its own name ("Where you are"). The map's old rail shapes ("list", "marks") went with the redesign: the map
 * draws the same "line" at its top (12-map.js).
 */

export const V4_STEPS = Object.freeze(["question", "look", "map", "report"] as const);
export type V4StepId = (typeof V4_STEPS)[number];

const STEP_KEYS: Readonly<Record<V4StepId, string>> = Object.freeze({
  question: "v4.rail.stepQuestion",
  look: "v4.rail.stepRead",
  map: "v4.rail.stepMap",
  report: "v4.rail.stepReport"
});

export type V4StepsShape = "line" | "dots";

export type V4StepsProps = Readonly<{
  /** The step the person is on. */
  current: V4StepId;
  /** Where a step leads, for the steps the person can go to from here (the report from the map, the map from the report). */
  hrefs?: Readonly<Partial<Record<V4StepId, string>>>;
  /**
   * journey-f17: a mark after the report's name, e.g. the map's "New" dot while a report it saw being written is ready and
   * not opened ("line"; the dots have no room for it).
   */
  reportMark?: ReactNode;
  shape: V4StepsShape;
  catalog: MessageCatalog;
}>;

type Place = "done" | "here" | "ahead";

function placeOf(step: V4StepId, current: V4StepId): Place {
  const at = V4_STEPS.indexOf(step);
  const here = V4_STEPS.indexOf(current);
  return at < here ? "done" : at === here ? "here" : "ahead";
}

const SMALL_PLACE_CLASS: Readonly<Record<Place, string>> = Object.freeze({ done: "a4StepsDone", here: "a4StepsHere", ahead: "a4StepsAhead" });
const STEPS_CLASS: Readonly<Record<Place, string>> = Object.freeze({ done: "done", here: "on", ahead: "" });

/**
 * The small shapes ("line", "dots"): the design's four steps (build/app/kit.js steps), a knot per step and its name. The
 * line names them on a computer (the design's own rule hides the names but the current one on a phone); the dots keep the
 * names for screen readers only. The a4Steps* classes are hooks, styled by nothing.
 */
function SmallStep(props: Readonly<{ step: V4StepId; place: Place; href: string | undefined; rail: V4StepsProps }>) {
  const { step, place, href, rail } = props;
  const words = t(rail.catalog, STEP_KEYS[step]);
  const nameClass = rail.shape === "dots" ? "stepT sr a4StepsName" : "stepT a4StepsName";
  return (
    <li className={`a4StepsStep ${SMALL_PLACE_CLASS[place]}${STEPS_CLASS[place] === "" ? "" : ` ${STEPS_CLASS[place]}`}`} {...(place === "here" ? { "aria-current": "step" as const } : {})}>
      <span className="knot a4StepsDot" aria-hidden="true" />
      {href === undefined || place === "here" ? <span className={nameClass}>{words}</span> : <Link className={`${nameClass} a4StepsLink`} href={href}>{words}</Link>}
      {step === "report" && rail.shape === "line" ? rail.reportMark : null}
    </li>
  );
}

export function V4Steps(props: V4StepsProps) {
  const { current, hrefs, shape, catalog } = props;
  return (
    // The design's steps (kit.steps, an <ol class="steps">) inside the named landmark the page has always had.
    <nav className={`a4Steps a4Steps-${shape}`} aria-label={t(catalog, "v4.rail.label")}>
      <ol className="steps a4StepsList">
        {V4_STEPS.map((step) => (
          <SmallStep key={step} step={step} place={placeOf(step, current)} href={hrefs?.[step]} rail={props} />
        ))}
      </ol>
    </nav>
  );
}
