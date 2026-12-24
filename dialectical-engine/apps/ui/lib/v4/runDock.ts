import type { RunPathStep, RunProjection } from "@debateai/contract";
import { t, tPlural, type MessageCatalog } from "../i18n/translate.js";
import { isWorking, stateWordText, waitStateOfRun, whenText } from "./stateWords.js";

/*
 * UX review finding 24, design C as the owner picked it on 14 Dec 2026 ("Build it as drawn"): while a person's debate runs, a bar at
 * the foot of every page they visit counts its paths in words, draws one meter (three pieces for each path: finding sources, arguing
 * for and against, checking each point; then one for the answer) and says when it is usually ready, a clock time the server measured
 * (`ready_by`: its first AI call plus the high minutes of five or more finished debates of its kind). Only real things are counted: a
 * path is ready when its argument is done, a path that did not finish is shown, never hidden, and nothing ticks: the clock time is
 * compared with when the page last heard from the server. This file is the pure part (components/v4/V4RunDock.tsx draws it); the
 * debate's own page on a phone draws the same meter in its own pinned bar. Nothing is kept in the browser.
 */

/** One piece of a path's meter: still to come, done, or the step being worked on now (it breathes). */
export type DockCell = "" | "on" | "now";

export type DockSegment =
  /** A path still at work or done: its three steps, and `full` once its argument is done. */
  | Readonly<{ kind: "PATH"; n: number; cells: readonly [DockCell, DockCell, DockCell]; full: boolean }>
  /** A path that did not finish: striped, labelled so. */
  | Readonly<{ kind: "FELL"; n: number }>
  /** The answer: being written once every path is done, full once ready. */
  | Readonly<{ kind: "ANSWER"; cell: DockCell; full: boolean }>;

/** A run state the bar follows: it has not ended. */
export function runStillOpen(state: RunProjection["state"]): boolean {
  return state !== "SETTLED" && state !== "FAILED";
}

const STEP_CELLS: Readonly<Record<RunPathStep, readonly [DockCell, DockCell, DockCell]>> = Object.freeze({
  FINDING_SOURCES: ["now", "", ""],
  ARGUING: ["on", "now", ""],
  CHECKING: ["on", "on", "now"]
});

/** A path's branch state, its step (null: its own checks are done, or not started), and whether the read names its progress. */
type PathFacts = Readonly<{ state: "LOOKING" | "ARGUED" | "FAILED"; step: RunPathStep | null; known: boolean }>;

/** Each path of the run in its order. */
function pathsOf(run: RunProjection): readonly PathFacts[] {
  const paths = run.branches?.paths ?? [];
  const steps = new Map((run.path_progress ?? []).map((progress) => [progress.path_id, progress] as const));
  return paths.map((path) => {
    const progress = steps.get(path.path_id);
    return { state: path.state, step: progress === undefined ? null : progress.step, known: progress !== undefined };
  });
}

/** True once every path is argued or did not finish, and there is at least one. */
function everyPathDone(paths: readonly PathFacts[]): boolean {
  return paths.length > 0 && paths.every((path) => path.state !== "LOOKING");
}

/** The meter's pieces for a run, as its read says: one piece per step of each path, then the answer. */
export function dockMeterOf(run: RunProjection): readonly DockSegment[] {
  const working = isWorking(waitStateOfRun(run)) && runStillOpen(run.state);
  const paths = pathsOf(run);
  const segments: DockSegment[] = paths.map((path, index): DockSegment => {
    const n = index + 1;
    if (path.state === "FAILED") return { kind: "FELL", n };
    if (path.state === "ARGUED") return { kind: "PATH", n, cells: ["on", "on", "on"], full: true };
    // A path whose progress the read does not name yet has not started; one whose own checks are done waits for its argument.
    const cells: readonly [DockCell, DockCell, DockCell] = path.step !== null ? STEP_CELLS[path.step] : path.known ? ["on", "on", "on"] : ["", "", ""];
    // While nothing runs (it waits, or is paused), the step being worked on does not breathe.
    return { kind: "PATH", n, cells: working ? cells : [still(cells[0]), still(cells[1]), still(cells[2])], full: false };
  });
  const settled = run.state === "SETTLED";
  // A debate without paths (an older shape) is its answer alone, being worked on; a path debate still choosing its paths writes nothing yet.
  const writing = working && (run.branches === undefined ? true : everyPathDone(paths));
  segments.push({ kind: "ANSWER", cell: settled ? "on" : writing ? "now" : "", full: settled });
  return segments;
}

function still(cell: DockCell): DockCell {
  return cell === "now" ? "" : cell;
}

/**
 * What a running debate says while its answer is being checked: other AIs check it, or, in a debate of one company, only that it is checked
 * once more. Who checks there is not said: no read knows it while the check runs, since another company's AI may be back, or gone again.
 * It stands here, not in oneCompany.ts: the bar is on every page, and that file would bring the contract's schemas to every page with it.
 */
function checkingAnswerKey(run: Readonly<{ one_company?: true | undefined }>): string {
  return run.one_company === true ? "v4.oneCompany.checking.onceMore" : "v4.paths.checkingEndGame";
}

/**
 * Where the writing of the thing the person asked for stands, in words ("Writing what you asked for", then "Other AIs are checking it", or
 * "It is being checked once more" in a debate of one company), as the server says it (`answer_step`); null while the debate waits, and for every debate whose read names no step.
 */
export function answerStepWords(run: RunProjection, catalog: MessageCatalog): string | null {
  if (run.answer_step === undefined || !isWorking(waitStateOfRun(run))) return null;
  return t(catalog, run.answer_step === "WRITING" ? "v4.paths.writingEndGame" : checkingAnswerKey(run));
}

/** What the bar says about one run: its words at rest, its count opened, the meter's spoken label and its clock time. */
export type DockWords = Readonly<{
  /** The slim line's words: the count, or "Writing your answer" once every path is done, or the state word while it waits. */
  line: string;
  /** The opened band's words: the count, with " · Writing your answer" once every path is done. */
  count: string;
  /** True while the AIs work on it (the pulsing dot); false while it waits (a still, hollow dot). */
  working: boolean;
  /** What a screen reader hears for the meter: the count, then the steps still being worked on. */
  meterLabel: string;
  /** "Usually ready by 14:38", "Taking longer than usual", or null when the server cannot say when it is usually ready. */
  when: string | null;
  /** True once the page's last read came after the measured time. */
  longer: boolean;
  /** How many paths did not finish (the opened band says so in one line). */
  fell: number;
}>;

/**
 * The words for a run. `checkedAt`: when the page last heard from the server (ms), which "taking longer than usual" compares with,
 * so nothing ticks between reads.
 */
export function dockWordsOf(run: RunProjection, catalog: MessageCatalog, locale: string, checkedAt: number): DockWords {
  const state = waitStateOfRun(run);
  const working = isWorking(state);
  const paths = pathsOf(run);
  const ready = paths.filter((path) => path.state === "ARGUED").length;
  const fell = paths.filter((path) => path.state === "FAILED").length;
  const writing = working && everyPathDone(paths);
  const writingWords = answerStepWords(run, catalog) ?? t(catalog, "v4.paths.writingAnswer");
  let count: string;
  if (!working) count = stateWordText(state, catalog, locale, checkedAt);
  else if (paths.length === 0) count = t(catalog, "v4.state.LOOKING");
  else if (ready === 0 && fell === 0) count = tPlural(catalog, "v4.dock.looking", paths.length, locale);
  else count = tPlural(catalog, "v4.dock.ready", paths.length, locale, { ready });
  const line = writing ? writingWords : count;
  const opened = writing ? `${count} · ${writingWords}` : count;
  const left = paths.filter((path) => path.state === "LOOKING" && path.step !== null).map((path) => t(catalog, `v4.paths.step.${path.step!}`));
  const steps = !working ? "" : left.length > 0 ? t(catalog, "v4.dock.stillWorking", { steps: [...new Set(left)].join(", ") })
    : paths.length > 0 && everyPathDone(paths) ? t(catalog, "v4.dock.allPathsDone") : "";
  const readyBy = run.ready_by === undefined || !working ? null : new Date(run.ready_by).getTime();
  const longer = readyBy !== null && !Number.isNaN(readyBy) && checkedAt > readyBy;
  const time = readyBy === null || Number.isNaN(readyBy) ? null : whenText(readyBy, locale, checkedAt);
  const when = longer ? t(catalog, "v4.dock.longer") : time === null ? null : t(catalog, "v4.dock.readyBy", { time });
  return { line, count: opened, working, meterLabel: steps === "" ? `${opened}.` : `${opened}. ${steps}`, when, longer, fell };
}

/** The address of a debate's own page, and the run on it when the address is one: "/debates/<id>". */
export function ownDebateOf(pathname: string | null): string | null {
  const match = /^\/debates\/([^/?#]+)\/?$/u.exec(pathname ?? "");
  return match === null ? null : decodeURIComponent(match[1]!);
}
