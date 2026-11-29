"use client";

import { useEffect, useRef, useState } from "react";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { stepStates, type DigFinding, type DigProgress } from "@/lib/v4/digProgress";
import { TrustWord as TrustChip, type Trust } from "@/components/ui/kit";
import type { DigView, TrustWord } from "@/lib/v4/types";
import { PanelFold } from "./V4Sources";
import { V4WaitCard } from "./V4WaitCard";

/** The design's trust chip for a trust word. */
const TRUST_KIND: Readonly<Record<TrustWord, Trust>> = { SURE: "sure", SURE_FOR_CASE: "case", STILL_ARGUED: "argued", DIDNT_HOLD: "failed" };

/*
 * Owner's screen review, 3 Nov 2026: a running dig's own panel (dig-d1 B, which includes A; dig-f32). Top to bottom:
 *  1. the one waiting card (journey-d2, wave 1's V4WaitCard, inline): the one true state line "Looking into it" with its
 *     slow pulse, "Started 14:31", the mode word (left out on Free, dig-f8) and, when the server reports them, the steps
 *     "✓ Finding sources › ✓ Reading › Checking › Writing what changed" (done ones ticked, the current one in bold; with no
 *     web search "Arguing for and against › Checking › Writing what changed"); then "You can leave this page. It keeps
 *     going." (the account-wide "Email me when it's done?" will sit there once the server keeps that choice, journey-f9);
 *  2. "Checked so far": each finding the moment it passes its checks, with its trust word; before the first, "Findings
 *     show here once they pass their checks." Nothing unchecked is ever shown;
 *  3. "This path says now ▾", folded: the path's current text, so the change has something to be compared with later.
 * With no progress read from the server (today's API), part 1 is the calm line alone and part 2 is left out: the page
 * never shows a step it is only guessing (journey-f3). While the path is being rewritten it then says so in today's words.
 *
 * Motion (journey-d1 and the chat answer "Six moves"): a finding that arrives while the panel is open flies in (the shared
 * --v4-move-fly, under 0.5 s) with the 1-second soft highlight; one already there when the panel opened does not move. A
 * step that moves on changes at once with the highlight. Under reduced motion the fly is instant; the highlight and the
 * words stay. No sound. Screen readers hear each new finding once (a polite live list) and the state line as before.
 */

/** The 1-second soft highlight of a step that moved on (the owner's motion rule; .v4Highlight in app/design/base.css). */
const HIGHLIGHT_MS = 1_000;

/** True for one second after `value` changes (never on the first show). */
function useChanged(value: string): boolean {
  const previous = useRef(value);
  const [lit, setLit] = useState(false);
  useEffect(() => {
    if (previous.current === value) return;
    previous.current = value;
    setLit(true);
    const timer = window.setTimeout(() => setLit(false), HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [value]);
  return lit;
}

function DigSteps(props: Readonly<{ progress: DigProgress; catalog: MessageCatalog }>) {
  const { progress, catalog } = props;
  const moved = useChanged(progress.now ?? "");
  return (
    // The design's steps of a dig (`.mp-flowSteps`): a filled dot for each step done, the one now in ink.
    <ol className="mp-flowSteps m4DigSteps" aria-label={t(catalog, "v4.digLive.stepsLabel")} data-dig-steps="">
      {stepStates(progress).map(({ step, state }) => (
        <li
          key={step}
          className={`${state === "DONE" ? "done " : state === "NOW" ? "on " : ""}m4DigStep m4DigStep-${state}${state === "NOW" && moved ? " v4Highlight" : ""}`}
          aria-current={state === "NOW" ? "step" : undefined}
          data-step={step}
          data-step-state={state}
        >
          <span>{t(catalog, `v4.digLive.step.${step}`)}</span>
          {state === "DONE" ? <span className="sr"> {t(catalog, "v4.digLive.stepDone")}</span> : null}
        </li>
      ))}
    </ol>
  );
}

function DigFindings(props: Readonly<{ findings: readonly DigFinding[]; catalog: MessageCatalog }>) {
  const { findings, catalog } = props;
  // The findings already there when the panel opened are not news: only later ones fly in.
  const [before] = useState<ReadonlySet<string>>(() => new Set(findings.map((finding) => finding.id)));
  return (
    <section className="mp-sec m4DigFound" data-dig-found="">
      <h3 className="h-sec m4PanelH3">{t(catalog, "v4.digLive.found")}</h3>
      {findings.length === 0 ? <p className="t2 m4DigFoundNone">{t(catalog, "v4.digLive.foundNone")}</p> : null}
      {/* Always in the page, so a screen reader hears each finding as it is added. */}
      <ol className="mp-pPts m4DigFindings" aria-live="polite" aria-relevant="additions">
        {findings.map((finding) => (
          <li
            key={finding.id}
            className={`mp-pt m4DigFinding m4DigFinding${finding.trust}${before.has(finding.id) ? "" : " mp-pNew m4DigFindingNew"}`}
            data-finding={finding.id}
          >
            <span className="mp-pChip">
              <TrustChip kind={TRUST_KIND[finding.trust]}><span className={`m4MapTrust m4MapTrust${finding.trust}`}>{t(catalog, `v4.trust.${finding.trust}`)}</span></TrustChip>
            </span>
            <p className="m4DigFindingText" data-ai-generated="true">{finding.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export type V4DigRunningProps = Readonly<{
  /** The dig, while it works: running, or done and rewriting the path it came from. */
  dig: DigView;
  /** What the server reported of its steps and checked findings (lib/v4/digProgress.ts); null: none. */
  progress: DigProgress | null;
  /** The current text of the path the dig came from (AI text); null for a dig under the question itself. */
  pathLine: string | null;
  /** Owner N13: false on Free, which has no Quick look / Thorough choice (no mode word). */
  showMode: boolean;
  /** When a check last answered (the reduced-motion "Still working · checked 14:09"); null before one. */
  checkedAt: number | null;
  catalog: MessageCatalog;
  locale: string;
}>;

export function V4DigRunning(props: V4DigRunningProps) {
  const { dig, progress, catalog } = props;
  const rewriting = dig.state === "DONE" && dig.rewrite?.state === "WRITING";
  const steps = progress !== null && progress.steps.length > 0 ? progress : null;
  const pathLine = props.pathLine?.trim() ?? "";
  return (
    // The design's running dig (`digPanel`): its state line and "You can leave this page" (the waiting card, drawn plain in the
    // panel), the steps, "Checked so far", then the fold "This path says now".
    <div className="mp-pLive m4DigLive" data-dig-live="">
      <div className="mp-pLiveWait">
        <V4WaitCard
          variant="inline"
          state={{ kind: "LOOKING" }}
          startedAt={dig.link.startedAt}
          checkedAt={props.checkedAt}
          catalog={catalog}
          locale={props.locale}
        >
          {props.showMode && dig.link.mode !== null
            ? <p className="mp-pTagLine m4PanelText"><span className="tag m4PanelModeTag">{t(catalog, `v4.digMode.${dig.link.mode}`)}</span></p>
            : null}
          {steps === null && rewriting ? <p className="sm t2 m4PanelText m4DigLiveRewriting">{t(catalog, "v4.rewrite.digCard.REWRITING")}</p> : null}
        </V4WaitCard>
      </div>
      {steps !== null ? <DigSteps progress={steps} catalog={catalog} /> : null}
      {progress !== null ? <DigFindings findings={progress.findings} catalog={catalog} /> : null}
      {pathLine.length > 0 ? (
        <div>
          <PanelFold className="m4DigPathNow" head={t(catalog, "v4.digLive.pathNow")}>
            <p className="m4PanelText" data-ai-generated="true">{pathLine}</p>
          </PanelFold>
        </div>
      ) : null}
    </div>
  );
}
