// apps/runner/src/failure-site.ts
/**
 * WHERE A RUN FAILED: the facts a failure of a run's work carries from the place it happened to the task's catch, and the
 * place in our program it was thrown from. Codes, keys, step names and positions only: nothing here ever reads an error's
 * message, which can hold a person's words, a page's text or an AI's reply.
 *
 * - The call a failure was on (`markFailureCall`): set by the gateway at the bottom of every call and by the replaying
 *   gateway, so a failure while a call was being built or made names its call-site key (such as `WEB:read1:2:0`).
 * - The step the run was in (`markFailureStep`): set by the run's own catch from its step marks (`runFailureSteps`): a
 *   path debate's or a dig's path step (FINDING_SOURCES, ARGUING, CHECKING) and the path, where known.
 * - The refused prompt kept for it (`markRefusedPrompt`): that prompt's own id (refused-prompt.ts).
 *
 * Each fact is set once, by the first place that knows it (the innermost), as a property of the thrown object itself, never
 * in a variable shared between runs: several debates run in one process at once.
 */
import type { PathProgressMarks } from "./path-progress.js";
import type { PathId } from "@debateai/contract";
import type { PathStep } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { seatBaseCallSiteKey } from "@debateai/serve";
import { RECORDED_CODES } from "./recorded-codes.js";

/** The shape of every code on the runtime list: capitals, digits and underscores, at most 64. */
export const FAILURE_CODE_PATTERN = /^[0-9A-Z_]{1,64}$/u;
/** A call-site key as the records keep it: printable characters without blanks, at most 200. */
const CALL_SITE_KEY_PATTERN = /^[\x21-\x7e]{1,200}$/u;
/** A step name: capitals and underscores, at most 32. */
const STEP_PATTERN = /^[A-Z][A-Z_]{1,31}$/u;
/** A path reference as the web store keeps one (0132's path_ref rule). */
const PATH_REF_PATTERN = /^[\x21\x23-\x5b\x5d-\x7e]{1,150}$/u;

/**
 * A typed error's own code when it is on the runtime list (recorded-codes.ts), else null. Only a listed code is ever stored or
 * logged: a code built from data, however code-shaped, is not on the list.
 */
export function typedFailureCodeOf(error: unknown): string | null {
  return error instanceof TypedDomainError && RECORDED_CODES.has(error.code) ? error.code : null;
}

/**
 * One code for a background lane's log line: our typed error's own code when it is code-shaped (as these lines printed it before),
 * else a database or system error's five-character code (`SQLSTATE_<code>`), else the error's class name, else UNTYPED. Never its
 * message. What is stored (the work item's reason, a failure's row and its line) reads the runtime list instead (`typedFailureCodeOf`).
 */
export function logCodeOf(error: unknown): string {
  if (error instanceof TypedDomainError && FAILURE_CODE_PATTERN.test(error.code)) return error.code;
  if (error instanceof TypedDomainError) return "TYPED_DOMAIN_ERROR";
  const code = typeof error === "object" && error !== null ? (error as { readonly code?: unknown }).code : undefined;
  if (typeof code === "string" && /^[0-9A-Z]{5}$/u.test(code)) return `SQLSTATE_${code}`;
  if (error instanceof Error && /^[A-Za-z][A-Za-z0-9_]{0,63}$/u.test(error.name)) return error.name;
  return "UNTYPED";
}

const SITE = Symbol("debateai.failure-site");
type SiteMarks = {
  callSiteKey?: string; step?: string; pathRef?: string; refusedPromptId?: string;
  /** The recorded code and the place of the failure a general code of ours wraps (`markFailureCause`). */
  causeCode?: string; causePlace?: readonly string[];
};

function marksOf(error: unknown): SiteMarks | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const marks = (error as { readonly [SITE]?: unknown })[SITE];
  return typeof marks === "object" && marks !== null ? marks as SiteMarks : undefined;
}

/** Sets the facts not set yet; an object that takes no new property (frozen) or a value that is no object stays as it is. */
function mark(error: unknown, facts: SiteMarks): void {
  if (typeof error !== "object" || error === null) return;
  try {
    let marks = marksOf(error);
    if (marks === undefined) {
      if (!Object.isExtensible(error)) return;
      marks = {};
      Object.defineProperty(error, SITE, { value: marks, enumerable: false, configurable: false, writable: false });
    }
    for (const [name, value] of Object.entries(facts) as [keyof SiteMarks, SiteMarks[keyof SiteMarks]][]) {
      if (value !== undefined && marks[name] === undefined) (marks as Record<string, unknown>)[name] = value;
    }
  } catch {
    // A fact that cannot be set leaves the failure as it is.
  }
}

/** The call a failure was on, by its call-site key; a key the records would not keep is not set. */
export function markFailureCall(error: unknown, callSiteKey: string): void {
  if (typeof callSiteKey === "string" && CALL_SITE_KEY_PATTERN.test(callSiteKey)) mark(error, { callSiteKey });
}

/**
 * A general code of ours that wraps a failure it cannot name (an untyped error inside a stage of the run) keeps what that failure was:
 * its recorded code (`code`, from the runner's own list), the place in our program it came from, and the facts it carried (its call,
 * its step and path, its refused prompt). The failure's row then names the real cause and place; the work item keeps the general code.
 */
export function markFailureCause(error: unknown, cause: unknown, code: string): void {
  if (!FAILURE_CODE_PATTERN.test(code.replace(/:/gu, "_"))) return;
  const site = failureSiteOf(cause);
  const carried = failureCauseOf(cause);
  mark(error, {
    ...(site.callSiteKey === null ? {} : { callSiteKey: site.callSiteKey }),
    ...(site.step === null ? {} : { step: site.step }),
    ...(site.pathRef === null ? {} : { pathRef: site.pathRef }),
    ...(site.refusedPromptId === null ? {} : { refusedPromptId: site.refusedPromptId }),
    causeCode: carried?.code ?? code,
    causePlace: Object.freeze([...(carried?.place ?? failurePlaceOf(cause))])
  });
}

/** The cause a general code of ours wraps (`markFailureCause`), or null. */
export function failureCauseOf(error: unknown): Readonly<{ code: string; place: readonly string[] }> | null {
  const marks = marksOf(error);
  return marks?.causeCode === undefined ? null : Object.freeze({ code: marks.causeCode, place: marks.causePlace ?? Object.freeze([]) });
}

/** The step the run was in and its path, as far as known. */
export function markFailureStep(error: unknown, at: Readonly<{ step: string | null; pathRef: string | null }>): void {
  mark(error, {
    ...(at.step !== null && STEP_PATTERN.test(at.step) ? { step: at.step } : {}),
    ...(at.pathRef !== null && PATH_REF_PATTERN.test(at.pathRef) ? { pathRef: at.pathRef } : {})
  });
}

/** The refused prompt kept for this failure, by its own id (refused-prompt.ts). */
export function markRefusedPrompt(error: unknown, promptId: string): void {
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(promptId)) mark(error, { refusedPromptId: promptId });
}

export type FailureSite = Readonly<{ callSiteKey: string | null; step: string | null; pathRef: string | null; refusedPromptId: string | null }>;

/** What a failure carries: each fact or null. */
export function failureSiteOf(error: unknown): FailureSite {
  const marks = marksOf(error);
  return Object.freeze({
    callSiteKey: marks?.callSiteKey ?? null,
    step: marks?.step ?? null,
    pathRef: marks?.pathRef ?? null,
    refusedPromptId: marks?.refusedPromptId ?? null
  });
}

/** The place in our program: at most this many frames, together at most this many bytes. */
const FAILURE_PLACE_FRAMES_MAX = 8;
const FAILURE_PLACE_BYTES_MAX = 2048;
/** One V8 stack line: `    at name (location:line:column)` or `    at location:line:column`. */
const STACK_FRAME = /^\s*at (?:(.+?) \()?((?:file:\/\/)?[^\s()]+?):(\d+):\d+\)?$/u;
/** A function name as a frame names it: identifiers, dots, `#`, `<anonymous>`, `new ` and brackets. */
const FRAME_FUNCTION = /^[A-Za-z0-9_$.#<> [\]]{1,120}$/u;
/** A character of a path inside this repository. */
const REPOSITORY_PATH_CHARACTER = /^[A-Za-z0-9_.\-/]$/u;
/** The first `apps/` or `packages/` folder of a path, and of a tail that does not open its path (there it follows a slash). */
const REPOSITORY_FOLDER = /(?:^|\/)(?:apps|packages)\//u;
const REPOSITORY_FOLDER_AFTER_SLASH = /\/(?:apps|packages)\//u;
/** The file endings a frame of ours can name. */
const REPOSITORY_FILE_ENDING = /\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u;

/**
 * A path inside this repository: from its first `apps/` or `packages/` folder on, never a dependency. Only the path's tail made
 * of path characters is read, found by one pass from its end, so a long or odd location costs one look at each character.
 */
function repositoryPathOf(location: string): string | null {
  const path = location.startsWith("file://") ? location.slice("file://".length) : location;
  if (path.includes("/node_modules/")) return null;
  let tailStart = path.length;
  while (tailStart > 0 && REPOSITORY_PATH_CHARACTER.test(path.charAt(tailStart - 1))) tailStart -= 1;
  const tail = path.slice(tailStart);
  const at = tail.search(tailStart > 0 ? REPOSITORY_FOLDER_AFTER_SLASH : REPOSITORY_FOLDER);
  if (at < 0) return null;
  const inside = tail.slice(tail.startsWith("/", at) ? at + 1 : at);
  const ending = REPOSITORY_FILE_ENDING.exec(inside);
  if (ending === null) return null;
  const folder = inside.indexOf("/") + 1;
  return ending.index > folder ? inside : null;
}

/**
 * The place in our program a failure was thrown from: the top frames of the error's own stack that lie in this repository,
 * each `file:line function` with the path from `apps/` or `packages/` on, at most FAILURE_PLACE_FRAMES_MAX frames and
 * FAILURE_PLACE_BYTES_MAX bytes together. A frame names a file and a function only. The stack opens with the error's name and
 * message, which can hold a person's words: everything up to the end of the message is left out, and an error whose stack
 * does not hold its message gives no place at all. An error with no stack, or a thrown value that is no object, gives none.
 */
export function failurePlaceOf(error: unknown): readonly string[] {
  if (typeof error !== "object" || error === null) return Object.freeze([]);
  let stack: unknown;
  let message: unknown;
  try {
    stack = (error as { readonly stack?: unknown }).stack;
    message = (error as { readonly message?: unknown }).message;
  } catch {
    return Object.freeze([]);
  }
  if (typeof stack !== "string") return Object.freeze([]);
  let frames: string;
  if (typeof message === "string" && message !== "") {
    const at = stack.indexOf(message);
    if (at < 0) return Object.freeze([]);
    frames = stack.slice(at + message.length);
  } else {
    const end = stack.indexOf("\n");
    frames = end < 0 ? "" : stack.slice(end + 1);
  }
  const place: string[] = [];
  let bytes = 0;
  for (const line of frames.split("\n")) {
    const frame = STACK_FRAME.exec(line);
    if (frame === null) continue;
    const file = repositoryPathOf(frame[2]!);
    if (file === null) continue;
    const name = frame[1]?.replace(/^async /u, "");
    const entry = name !== undefined && FRAME_FUNCTION.test(name) ? `${file}:${frame[3]!} ${name}` : `${file}:${frame[3]!}`;
    const added = Buffer.byteLength(entry, "utf8") + (place.length === 0 ? 0 : 1);
    if (bytes + added > FAILURE_PLACE_BYTES_MAX) break;
    place.push(entry);
    bytes += added;
    if (place.length === FAILURE_PLACE_FRAMES_MAX) break;
  }
  return Object.freeze(place);
}

/**
 * A RUN'S STEPS, as its catch reads them: the step each path last reached (the path progress marks, `trackingPathMarks`) and
 * which path each root argues (`rootPaths`, root i is path i). `at(callSiteKey)` answers the step and the path of a failure
 * on that call: a root's call (`JUDGE`, `JUDGE:root:secondary`, `JUDGE:root:<n>`, a judge's leg `JUDGE:<role>:root<n>:…`) or a
 * path's panel (`PANEL:path:<ref>:…`) names its path; any other call, or none, reads the step and path the run marked last.
 * A run with no path marks (a debate with no paths) answers nulls.
 */
export type RunFailureSteps = Readonly<{
  step(pathRef: string, step: string): void;
  rootPaths(pathRefs: readonly string[]): void;
  at(callSiteKey: string | null): Readonly<{ step: string | null; pathRef: string | null }>;
}>;

function pathOfCallSiteKey(key: string, roots: readonly string[]): string | null {
  const base = seatBaseCallSiteKey(key);
  const panel = /^PANEL:path:([^:]+):/u.exec(base);
  if (panel !== null) return panel[1]!;
  const root = base === "JUDGE" ? 0 : base === "JUDGE:root:secondary" || base.startsWith("JUDGE:root:secondary:") ? 1
    : Number(/^JUDGE:root:(\d{1,3})(?::|$)/u.exec(base)?.[1] ?? /^JUDGE:[a-z-]+:root(\d{1,3}):/u.exec(base)?.[1] ?? Number.NaN);
  return Number.isInteger(root) ? roots[root] ?? null : null;
}

export function runFailureSteps(): RunFailureSteps {
  const steps = new Map<string, string>();
  let roots: readonly string[] = [];
  let last: Readonly<{ step: string; pathRef: string }> | null = null;
  return Object.freeze({
    step: (pathRef: string, step: string): void => {
      steps.set(pathRef, step);
      last = Object.freeze({ step, pathRef });
    },
    rootPaths: (pathRefs: readonly string[]): void => {
      roots = Object.freeze([...pathRefs]);
    },
    at: (callSiteKey: string | null) => {
      const pathRef = callSiteKey === null ? null : pathOfCallSiteKey(callSiteKey, roots);
      if (pathRef !== null) return Object.freeze({ step: steps.get(pathRef) ?? null, pathRef });
      return Object.freeze({ step: last?.step ?? null, pathRef: last?.pathRef ?? null });
    }
  });
}

/** The path progress marks, each step also noted for the run's catch. */
export function trackingPathMarks(marks: PathProgressMarks, steps: RunFailureSteps): PathProgressMarks {
  return Object.freeze({
    ...marks,
    step: (pathId: PathId, step: PathStep): void => {
      steps.step(pathId, step);
      marks.step(pathId, step);
    }
  });
}
