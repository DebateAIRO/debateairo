/**
 * The owner's thinking levels on the private preview (spec 2026-10-12 §4.2–§4.4).
 *
 * Plain words: the owner picks how hard each AI thinks, a usual level per AI and, if wanted, a different level for
 * named steps (for example a lighter story writer). Only levels on the AI's reviewed menu (preview-models.ts, the gate
 * holds the same menu) are accepted; anything else stops the app at boot. A step the table does not name runs at the
 * level the code sets for it, if any (PREVIEW_CODE_STEP_LEVELS), else at its AI's usual level, and an AI the table does
 * not name runs at its row's default, which is exactly today's request.
 */
import { THINKING_LEVEL_DEFAULT_ONLY, debateRoleFromCallSiteKey, exhaustive, lengthCallStepOf, readWithBackupCheckerKey } from "@debateai/kernel";
import { previewModelRow, type PreviewEffort, type PreviewModelRow } from "./preview-models.js";

/**
 * The steps a table may name a level for (slip_fix is the copy call's, a structure-repair call's). The web step's four come
 * after the first ten: the planner, reader 1 reading every page, the top-3 pick, and readers 2 and 3 on the top pages (the
 * line-up's thinking table sets them low).
 */
export const PREVIEW_THINKING_STEPS = Object.freeze(["opening", "pros_cons", "cross_exchange", "judge_panel", "reviewer",
  "answer_writer", "answer_checker", "story_writer", "story_checker", "slip_fix",
  "web_planner", "web_reader", "web_pick", "web_reader_top", "path_rewrite_writer", "path_rewrite_checker",
  // The one check on a dig of a public debate (CONTRIBUTION_CHECK:CHECKER:*): its AIs think at "high" unless the owner's table names the step.
  "dig_check",
  // The report PDF's graphics (design 2026-12-17): the one call that picks and fills them, at "low" unless the owner's table names the step.
  "report_graphic",
  // V4 start step (Task 23): the step before Start's calls (START:*), at each AI's lowest level unless the owner's table names the step.
  "start_step"] as const);
/** Spec 2026-10-12 §4.3: one step name (see PREVIEW_THINKING_STEPS). */
export type PreviewThinkingStep = typeof PREVIEW_THINKING_STEPS[number];
/** Spec 2026-10-12 §4.2: one AI's entry in the table: its usual level and optional per-step levels. */
export type PreviewThinkingChoice = Readonly<{ level?: PreviewEffort; steps?: Readonly<Partial<Record<PreviewThinkingStep, PreviewEffort>>> }>;
/** Spec 2026-10-12 §4.2: the table, keyed by reviewed model id. */
export type PreviewThinkingLevels = Readonly<Record<string, PreviewThinkingChoice>>;
/** Spec 2026-10-12 §4.2: the one plain error the API and the runner refuse to boot with on a bad table. */
export const PREVIEW_THINKING_LEVELS_INVALID = "PREVIEW_THINKING_LEVELS_INVALID" as const;

function invalid(detail: string): never { throw new TypeError(`${PREVIEW_THINKING_LEVELS_INVALID}:${detail}`); }
/** One detail part as it may stand in a refusal code (the settings caches' alphabet); a part outside it is dropped. */
const CODE_PART = /^[A-Za-z0-9_./-]{1,200}$/u;
/**
 * Ruling R65 (SA10 fix round 1): a refusal's detail is code-shaped, `<what>[:<model>[:<step>]]`, so check-version records
 * the boot's own refusal as a code (a detail with a space made the half fail to check). A model or step name outside the
 * code alphabet is left out (the detail then names only what is printable).
 */
function codeDetail(what: string, ...parts: string[]): string {
  const printable: string[] = [];
  for (const part of parts) { if (!CODE_PART.test(part)) break; printable.push(part); }
  return [what, ...printable].join(":");
}
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function onMenu(row: PreviewModelRow, value: unknown, where: string): PreviewEffort {
  if (typeof value !== "string" || !(row.efforts as readonly string[]).includes(value)) invalid(where);
  return value as PreviewEffort;
}

/**
 * Spec 2026-10-12 §4.2: the table as the owner wrote it, checked against every named AI's reviewed menu. Throws
 * `PREVIEW_THINKING_LEVELS_INVALID:<detail>` for an unknown model, step or level, an empty object, or any other key;
 * the detail is code-shaped (ruling R65): `table`, `model:<model>`, `entry:<model>`, `level:<model>`, `steps:<model>`,
 * `step:<model>:<step>` or `level:<model>:<step>`.
 */
export function parsePreviewThinkingLevels(value: unknown): PreviewThinkingLevels {
  if (!isPlainObject(value) || Object.keys(value).length === 0) invalid("table");
  const table: Record<string, PreviewThinkingChoice> = {};
  for (const [model, choice] of Object.entries(value)) {
    const row = previewModelRow(model) ?? invalid(codeDetail("model", model));
    if (!isPlainObject(choice) || Object.keys(choice).length === 0
      || Object.keys(choice).some(key => key !== "level" && key !== "steps")) invalid(codeDetail("entry", model));
    const level = choice.level === undefined ? undefined : onMenu(row, choice.level, codeDetail("level", model));
    let steps: Partial<Record<PreviewThinkingStep, PreviewEffort>> | undefined;
    if (choice.steps !== undefined) {
      if (!isPlainObject(choice.steps) || Object.keys(choice.steps).length === 0) invalid(codeDetail("steps", model));
      steps = {};
      for (const [step, stepLevel] of Object.entries(choice.steps)) {
        if (!(PREVIEW_THINKING_STEPS as readonly string[]).includes(step)) invalid(codeDetail("step", model, step));
        steps[step as PreviewThinkingStep] = onMenu(row, stepLevel, codeDetail("level", model, step));
      }
    }
    table[model] = Object.freeze({ ...(level === undefined ? {} : { level }), ...(steps === undefined ? {} : { steps: Object.freeze(steps) }) });
  }
  return Object.freeze(table);
}

/**
 * Spec 2026-10-12 §4.3: the step a call belongs to, from its call-site key (any `:seat:main|runnerUp` suffix removed) and,
 * for the two story sites, its lane. Any other call (health checks, the dormant evaluator lane) has no step: null.
 */
export function previewThinkingStepOf(request: Readonly<{ callSiteKey: string; lane?: string }>): PreviewThinkingStep | null {
  // LG-A (L32): the structure-repair call runs at the repair model's `slip_fix` level (owner's table; absent: its usual level).
  if (lengthCallStepOf(request.callSiteKey) === "structure_repair") return "slip_fix";
  // A backup checker runs at its first checker's step, so the owner's table gives it the same level.
  return readWithBackupCheckerKey(request.callSiteKey, (callSiteKey) => thinkingStepOfKey(callSiteKey, request.lane),
    (step) => PREVIEW_CHECKER_STEPS.has(step));
}

/** The checkers' steps: the only steps a backup checker's call site can be at. */
const PREVIEW_CHECKER_STEPS: ReadonlySet<PreviewThinkingStep> = new Set<PreviewThinkingStep>(["story_checker", "path_rewrite_checker", "answer_checker"]);

function thinkingStepOfKey(callSiteKey: string, lane: string | undefined): PreviewThinkingStep | null {
  const request = { callSiteKey, lane };
  if (request.lane === "story" && /^STORY:STORYTELLER:[1-8]$/u.test(request.callSiteKey)) return "story_writer";
  if (request.lane === "story" && /^STORY:CHECKER:[1-8]$/u.test(request.callSiteKey)) return "story_checker";
  // Dig-model revision W3-7: a dig's path rewrite, on the story lane (packages/story PATH_REWRITE_CALL_SITE; its step names
  // are packages/register PATH_REWRITE_THINKING's).
  // R22 decision 2: the climb is the same writer and checker at the same steps.
  const rewriteSite = /^(?:PATH_REWRITE|PATH_CLIMB):(WRITER|CHECKER):[1-4]$/u.exec(request.callSiteKey);
  if (request.lane === "story" && rewriteSite !== null) return rewriteSite[1] === "WRITER" ? "path_rewrite_writer" : "path_rewrite_checker";
  // W4-3: the suggestions on a dig's own paths are written by the rewrite's writer, right after it, at the same low level.
  if (request.lane === "story" && /^PATH_REWRITE:SUGGEST:[0-9]{1,2}$/u.test(request.callSiteKey)) return "path_rewrite_writer";
  // W5-1: the final report over an investigation (packages/story INVESTIGATION_REPORT_CALL_SITE) runs at the owner's four
  // final steps: its answer at answer_writer / answer_checker, its story at story_writer / story_checker.
  const reportSite = /^INVESTIGATION_REPORT:(ANSWER|ANSWER_ASKED|ANSWER_CHECK|STORY|STORY_CHECK):[1-4]$/u.exec(request.callSiteKey);
  if (request.lane === "story" && reportSite !== null) {
    return reportSite[1] === "ANSWER" || reportSite[1] === "ANSWER_ASKED" ? "answer_writer" : reportSite[1] === "ANSWER_CHECK" ? "answer_checker"
      : reportSite[1] === "STORY" ? "story_writer" : "story_checker";
  }
  if (request.lane === "story" && request.callSiteKey === "INVESTIGATION_REPORT:GRAPHIC:1") return "report_graphic";
  // R22 decision 3: the automatic main-answer update is the report's answer step, at the same two steps.
  const updateSite = /^ANSWER_UPDATE:(ANSWER|ANSWER_ASKED|ANSWER_CHECK):[1-4]$/u.exec(request.callSiteKey);
  if (request.lane === "story" && updateSite !== null) return updateSite[1] === "ANSWER" || updateSite[1] === "ANSWER_ASKED" ? "answer_writer" : "answer_checker";
  // Intent first, part 3a, Task 8: after a dig the update builds the result again and may repair it once (packages/story
  // ANSWER_UPDATE_CALL_SITE, round 1 only): answer writing, as the result's own build and repairs.
  if (request.lane === "story" && /^ANSWER_UPDATE:(?:RESULT|RESULT_REPAIR):1$/u.test(request.callSiteKey)) return "answer_writer";
  // The one check on a dig of a public debate, on the story lane (apps/runner public-contribution.ts CHECK_SITE), its first AI and its backups.
  if (request.lane === "story" && /^CONTRIBUTION_CHECK:CHECKER:[1-4]$/u.test(request.callSiteKey)) return "dig_check";
  // V4 start step (Task 23): every call of the step before Start (packages/map START_CALL_SITE_PREFIX: the angle planner, the list
  // writers, the merges, the combine and the fit) is one step of its own.
  if (/^START:/u.test(request.callSiteKey)) return "start_step";
  // V4 start step (Task 52): each path's answer so far (packages/story PATH_OUTCOME_CALL_SITE: path 1-8, round 1-2, on the served lane)
  // is written and checked like a dig's rewrite, so it runs at the rewrite's two steps, the writer's and the checker's.
  const outcomeSite = /^PATH_OUTCOME:(WRITER|CHECKER):[1-8]:[1-2]$/u.exec(request.callSiteKey);
  if (outcomeSite !== null) return outcomeSite[1] === "WRITER" ? "path_rewrite_writer" : "path_rewrite_checker";
  // Intent first, part 3a (packages/story RESULT_CALL_SITE_PREFIX, on the served lane): the result's build and repairs are answer writing,
  // its testers check, so they run at the answer's two steps.
  const resultSite = /^RESULT:(?:(BUILD)|(TEST):[1-3]|(REPAIR):[1-2])$/u.exec(request.callSiteKey);
  if (resultSite !== null) return resultSite[2] === "TEST" ? "answer_checker" : "answer_writer";
  // Debate shape (merge of dev into Phase 2, 2026-10-13): the map's calls (MAP:angles, MAP:list:N, MAP:merge, MAP:gap:N,
  // MAP:choose; packages/map) build the debate's opening, so they run at the owner's `opening` level, the closest step.
  if (/^MAP:/u.test(request.callSiteKey)) return "opening";
  // Web search (W1-5): the web step's call sites (@debateai/judgement's web-prompts.ts builds them), a seat suffix allowed.
  const webSite = /^WEB:(plan(?::\d+)?|read1:\d+:\d+|pick:\d+|read-top:\d+:[23]|prepick:\d+)(?::seat:(?:main|runnerUp))?$/u.exec(request.callSiteKey);
  if (webSite !== null) {
    const site = webSite[1]!;
    return site.startsWith("plan") ? "web_planner" : site.startsWith("read1:") ? "web_reader" : site.startsWith("pick:") || site.startsWith("prepick:") ? "web_pick" : "web_reader_top";
  }
  // W4-4: "Add to researched" is the same readers at the same low level.
  const researched = /^WEB_RESEARCHED:(read1|read-top:[23](?::seat:runnerUp)?)$/u.exec(request.callSiteKey);
  if (researched !== null) return researched[1] === "read1" ? "web_reader" : "web_reader_top";
  const role = debateRoleFromCallSiteKey(request.callSiteKey);
  if (role === null) return null;
  switch (role) {
    case "POSITION": return "opening";
    case "SUPPORT_ATTACK": return "pros_cons";
    case "CROSS_EXCHANGE": return "cross_exchange";
    case "JUDGE": return "judge_panel";
    case "REVIEWER": return "reviewer";
    case "ANSWER_WRITER": return "answer_writer";
    case "ANSWER_CHECKER": return "answer_checker";
    default: return exhaustive(role);
  }
}

/**
 * Spec 2026-10-12 §4.4: the level a call runs at, as the step's override in the table, else the level the code sets for
 * the step (PREVIEW_CODE_STEP_LEVELS), else the AI's usual level, else the row's reviewed default. A null step (no step
 * for the call) skips the overrides.
 */
export function previewThinkingLevelFor(levels: PreviewThinkingLevels | undefined, row: PreviewModelRow, step: PreviewThinkingStep | null): PreviewEffort {
  const choice = levels?.[row.model];
  return (step === null ? undefined : choice?.steps?.[step]) ?? codeStepLevel(row, step) ?? choice?.level ?? row.defaultEffort;
}

/**
 * The steps whose level the code sets. The owner's step override in the table still wins; an AI without the level on its
 * menu keeps its usual one.
 * - The final steps of a dig think low (packages/register PATH_REWRITE_THINKING, the owner's rule).
 * - Reader 1 and its pick think low (apps/runner web-reader-all.ts WEB_READER_ONE_THINKING). Without this the AI's usual
 *   level in the table applied to them: Claude Haiku's "medium", whose thinking alone filled a reader call's output room.
 * - The one check on a dig of a public debate thinks high (the owner's choice after a trial at three levels: at "low" some answers
 *   did not copy the call's one-time value).
 */
export const PREVIEW_CODE_STEP_LEVELS: Readonly<Partial<Record<PreviewThinkingStep, PreviewEffort>>> = Object.freeze({
  path_rewrite_writer: "low", path_rewrite_checker: "low", web_reader: "low", web_pick: "low", dig_check: "high", report_graphic: "low"
});
function codeStepLevel(row: PreviewModelRow, step: PreviewThinkingStep | null): PreviewEffort | undefined {
  // V4 start step (Task 23): the step before Start runs at the AI's lowest level, the last of its strength order (every row has one).
  if (step === "start_step") return row.effortsByStrength.at(-1);
  const level = step === null ? undefined : PREVIEW_CODE_STEP_LEVELS[step];
  return level !== undefined && (row.efforts as readonly string[]).includes(level) ? level : undefined;
}

/**
 * The `slip_fix` level the owner set for this AI, or undefined: the copy call's level (a structure-repair
 * call's step is `slip_fix`, `previewThinkingStepOf`, read like any step's). A follow-up inside a call runs at the call's own
 * level, so its request keeps the first send's start and the vendor's cache serves it.
 */
export function previewSlipFixLevel(levels: PreviewThinkingLevels | undefined, row: PreviewModelRow): PreviewEffort | undefined {
  return levels?.[row.model]?.steps?.slip_fix;
}

/**
 * Length guidance L25 (spec 2026-10-15 §3.3): the level one below `level` on the row's strength order, or null when it is
 * the lowest (or not on the row's menu). A retry after thinking ate the answer's room runs at it.
 */
export function previewThinkingLevelBelow(row: PreviewModelRow, level: PreviewEffort): PreviewEffort | null {
  const at = row.effortsByStrength.indexOf(level);
  return at < 0 || at === row.effortsByStrength.length - 1 ? null : row.effortsByStrength[at + 1]!;
}

/**
 * Spec 2026-10-12 §4.4: a level as the request carries it. "default" travels as DEFAULT_ONLY, which the gateway sends as
 * no effort member at all (the vendor's own default).
 */
export function previewThinkingLevelOnRequest(level: PreviewEffort): string {
  return level === "default" ? THINKING_LEVEL_DEFAULT_ONLY : level;
}
