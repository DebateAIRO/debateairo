"use client";

import { V4CancelWaiting } from "./V4CancelWaiting";
import { V4FinishedMailTick } from "./V4FinishedMailTick";
import type { CancelWaitingOutcome } from "@/lib/v4/cancelWaiting";
import { useRef, type ReactNode } from "react";
import type { CarryOnPart, RunProjection } from "@debateai/contract";
import { t, type MessageCatalog } from "@/lib/i18n/translate";
import { CARRY_ON_BUILT } from "@/lib/v4/carryOn";
import { pauseOfRun } from "@/lib/v4/monthPause";
import { answerStepWords } from "@/lib/v4/runDock";
import { waitStateOfRun } from "@/lib/v4/stateWords";
import { useBrowserLayoutEffect } from "@/lib/v4/useBrowserLayoutEffect";
import type { V4Map, V4Selection } from "@/lib/v4/types";
import { V4MonthPause } from "./V4MonthPause";
import { V4MapCarryOnLine, V4PathCard } from "./V4MapTree";
import { V4WaitCard } from "./V4WaitCard";

/*
 * V4 start step, Task 62 (spec 2026-11-03 §2 item 7; items wait-d1, journey-d2, wait-f16, wait-f5): what sits under the map's
 * first card while the debate runs. The page draws it under the question's card (the tree's and the outline's `rootExtra`) on a
 * computer and a tablet, and inside the question's own screen on a phone:
 *   - while the AIs are still choosing what to look into ("Just answer it"), "The AIs are choosing what to look into";
 *   - the other session's waiting card (V4WaitCard) with its one state line, the start time when the page knows it, the
 *     lost-touch line and no choices of its own (the paths are right beside it). Paused at the month wall, the one pause block
 *     (V4MonthPause) stands in its place: the waiting card always draws its state line, so the pause is said once (wait-f5).
 *     Neither draws "Open in the classic view": the header's account menu holds it (the owner's answer 12 B, Task 76j);
 *   - the carry-on line, when the box was ticked and the behaviour is built (under the "choosing" line while there is one);
 *   - on a phone, "Your paths": one compact row per path (the same V4PathCard), each opening that path's screen.
 * Once the answer is served only the carry-on line stays. Nothing here reads, keeps or sends anything.
 */

/** Task 62 (wait-f16): while the carry-on line shows on the served map, the owner's run read is asked again this often. */
export const CARRY_ON_REPORT_POLL_MS = 60_000;

/** How long the waiting card takes to glide up into the room the "choosing" line leaves (ms). */
const CHOSEN_GLIDE_MS = 220;

/** The AIs work on it right now: the run is claimed or running and not paused at the month wall (the pulses run only then). */
export function runIsRunning(run: RunProjection | null): boolean {
  return run !== null && (run.state === "CLAIMED" || run.state === "RUNNING") && pauseOfRun(run) === null;
}

export function V4RunRoot(props: Readonly<{
  /** The map drawn now (the run read's, or the served one); null for an R22 run read, which has no map yet. */
  map: V4Map | null;
  /** The debate's run read; null once the answer is served. */
  run: RunProjection | null;
  /** It is a dig's own page. */
  dig?: boolean;
  startedAt: string | null;
  reconnecting: boolean;
  /** The part of a carry-on debate the server says is running (`carry_on_part`); null: none. */
  carryOn: CarryOnPart | null;
  free: boolean;
  layout: "phone" | "mid" | "desktop";
  selected: V4Selection;
  onSelect(selection: V4Selection, viaKeyboard: boolean): void;
  catalog: MessageCatalog;
  locale: string;
  /** W2L-4: where focus goes when the pause block goes with Continue held (the first card's question); absent: nowhere. */
  pauseFocusAfter?: () => HTMLElement | null;
  /** While the run is live: what its own work used so far beside what it was expected to take (V4LiveShare.tsx); absent: nothing. */
  usage?: ReactNode;
  /** Told what a press of Cancel came to, on a run that waits for its turn; absent: no Cancel. */
  onCancelOutcome?: (outcome: CancelWaitingOutcome) => void;
}>) {
  const { map, run, catalog, locale } = props;
  // Task 61's rule (V4MapCarryOnLine): the line shows only once built, on a map whose box was ticked, with the running part.
  const showsCarryOn = map !== null && CARRY_ON_BUILT && map.carryOnToReport === true && props.carryOn !== null;
  const carryOn = !showsCarryOn ? null : <V4MapCarryOnLine map={map} part={props.carryOn} free={props.free} catalog={catalog} />;
  // One that waits for its turn has no AI choosing anything yet.
  const pending = run !== null && map?.pending === true && run.state !== "WAITING";
  // The "choosing" line goes the moment the paths are named, and the waiting card under it used to jump up by the line's height in
  // that one frame. The card still ends where it ended; it glides there (its place under the line is known from the paint before, so
  // it starts from it), and stands at once for a person who asked for less motion.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const placed = useRef(new WeakMap<Element, number>());
  const wasPending = useRef(pending);
  useBrowserLayoutEffect(() => {
    const root = rootRef.current;
    const named = wasPending.current && !pending;
    wasPending.current = pending;
    if (root === null) return;
    const top = root.getBoundingClientRect().top;
    const glides = named && typeof window.matchMedia === "function" && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const part of Array.from(root.children)) {
      const at = part.getBoundingClientRect().top - top;
      const before = placed.current.get(part);
      placed.current.set(part, at);
      if (glides && before !== undefined && Math.abs(before - at) >= 1 && typeof part.animate === "function") {
        part.animate([{ transform: `translateY(${String(before - at)}px)` }, { transform: "none" }], { duration: CHOSEN_GLIDE_MS, easing: "ease-out" });
      }
    }
  });
  if (run === null) return carryOn === null ? null : <div className="stack g8 mp-sRunRoot m4RunRoot" data-run-root="">{carryOn}</div>;
  const pause = pauseOfRun(run);
  const running = runIsRunning(run);
  const paths = props.layout === "phone" && map !== null ? map.paths : [];
  return (
    <div ref={rootRef} className="stack g12 mp-sRunRoot m4RunRoot" data-run-root="">
      {pending ? (
        <p className="state run mp-sChoosing m4RunChoosing" role="status">
          <i aria-hidden="true" /><span>{t(catalog, "v4.paths.choosing")}</span>
        </p>
      ) : null}
      {pending ? carryOn : null}
      {pause !== null ? (
        <>
          <V4MonthPause
            runId={run.run_ref}
            pause={pause}
            catalog={catalog}
            locale={locale}
            look="page"
            {...(props.pauseFocusAfter === undefined ? {} : { focusAfter: props.pauseFocusAfter })}
          />
          {/* Review of Tasks 60-62: what the waiting card carries at its foot stays with the block that stands in its place, as on
              the paused screen it replaced: the lost-touch line (wait-f19). Task 76j (the owner's answer 12 B, 5 Nov): "Open in
              the classic view" is in the header's account menu only, so neither this block nor the waiting card draws it. */}
          {props.reconnecting ? <p className="sm t2 m4WaitReconnect m4Muted" data-wait-reconnecting="">{t(catalog, "v4.debate.reconnecting")}</p> : null}
        </>
      ) : (
        <V4WaitCard
          state={waitStateOfRun(run)}
          dig={props.dig === true}
          word={answerStepWords(run, catalog)}
          variant="card"
          startedAt={props.startedAt}
          reconnecting={props.reconnecting}
          // MapRunning: the carry-on line sits at the waiting card's foot, under a rule.
          foot={pending ? null : carryOn}
          catalog={catalog}
          locale={locale}
        >
          {/* A dig's own page may be of a dig on somebody else's debate, which takes no email; the panel of its own debate has the tick. */}
          {run.waits_for_ais !== undefined && props.dig !== true
            ? <V4FinishedMailTick runId={run.run_ref} initial={run.finished_mail === true} catalog={catalog} /> : null}
          {run.state === "WAITING" && props.onCancelOutcome !== undefined
            ? <V4CancelWaiting runId={run.run_ref} onOutcome={props.onCancelOutcome} catalog={catalog} /> : null}
        </V4WaitCard>
      )}
      {props.usage ?? null}
      {paths.length === 0 ? null : (
        <section className="stack g12 m4RunPhonePaths" aria-labelledby="v4-run-your-paths">
          <h3 className="h-sec m4PanelH3" id="v4-run-your-paths">{t(catalog, "v4.paths.yourPaths")}</h3>
          <ul className="cards mp-phList m4RunPhoneRows">
            {paths.map((path) => (
              <li key={path.id} className="m4RunPhoneRow">
                <V4PathCard
                  path={path}
                  selected={props.selected === `path:${path.id}`}
                  changed={false}
                  phase="RUN"
                  running={running}
                  compact
                  onSelect={(keyboard) => props.onSelect(`path:${path.id}`, keyboard)}
                  catalog={catalog}
                  locale={locale}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
