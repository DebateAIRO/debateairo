/**
 * THE REPORT FAMILY'S CALL SITES. The calls that write or check what a dig and a closing give back, on the story lane:
 *  - the final report and its kin (`INVESTIGATION_REPORT:`, a public debate's `PUBLIC_REPORT:`, and the main-answer update's
 *    `ANSWER_UPDATE:`, which has no story): its answer writer (ANSWER, ANSWER_ASKED), its answer check (ANSWER_CHECK), its story
 *    writer (STORY) and its story check (STORY_CHECK), rounds 1 to 4; the update's result rebuild and its repair (`ANSWER_UPDATE:RESULT:1`,
 *    `ANSWER_UPDATE:RESULT_REPAIR:1`), writers;
 *  - a dig's path rewrite and the climb's rewrite of a path above (`PATH_REWRITE:`, `PATH_CLIMB:`): the writer and the checker,
 *    rounds 1 to 4;
 *  - the AI check on a contribution to a public debate (`CONTRIBUTION_CHECK:CHECKER:1` and `:2`).
 * A checker's key may carry the backup checker's suffix (backup-checker-key.ts), read as its first checker's; the contribution
 * check never does (its second checker has a key of its own), and neither does a writer.
 *
 * The packages that build these keys (@debateai/story investigation-report.ts and path-rewrite.ts) define the same patterns; a
 * test pins this reader against their role readers, so the two cannot drift. Nothing here decides who may call: the runner's
 * story scope does that. The preview's call policy reads it to give these calls the repair try every other structured step has.
 *
 * `sizedAs` names the length step whose start words size the answer's room when a reply is cut off at its limit (the preview's
 * length retry, packages/providers `previewLengthRetryOf`): the report's answer and a rewrite are sized as the answer writer, its
 * story as the storyteller, and every check as the answer checker or the story checker. It is NOT the step `lengthCallStepOf`
 * reads: these keys have no length step there, and none is added, because that reader also picks a call's tier, its final-writer
 * role and its thinking step.
 */
import { readWithBackupCheckerKey } from "./backup-checker-key.js";

export type ReportFamilySite = "WRITER" | "CHECKER";
export type ReportFamilySizedAs = "answer_writer" | "answer_checker" | "story_writer" | "story_checker";
export type ReportFamilyCall = Readonly<{ site: ReportFamilySite; sizedAs: ReportFamilySizedAs }>;

const REPORT_KEY = /^(?:INVESTIGATION_REPORT|PUBLIC_REPORT):(ANSWER|ANSWER_ASKED|ANSWER_CHECK|STORY|STORY_CHECK):[1-4]$/u;
// Intent first, part 3a (Task 8 review, fix 2): after a dig the update builds the result again (RESULT:1) and repairs it once
// (RESULT_REPAIR:1), each a writer sized as the answer writer, as the first build's RESULT: keys are.
const ANSWER_UPDATE_KEY = /^ANSWER_UPDATE:(?:(ANSWER|ANSWER_ASKED|ANSWER_CHECK):[1-4]|(RESULT|RESULT_REPAIR):1)$/u;
const REWRITE_KEY = /^(?:PATH_REWRITE|PATH_CLIMB):(WRITER|CHECKER):[1-4]$/u;
const CONTRIBUTION_CHECK_KEY = /^CONTRIBUTION_CHECK:CHECKER:[1-2]$/u;

const REPORT_SITES: Readonly<Record<string, ReportFamilyCall>> = Object.freeze({
  ANSWER: Object.freeze({ site: "WRITER", sizedAs: "answer_writer" }),
  ANSWER_ASKED: Object.freeze({ site: "WRITER", sizedAs: "answer_writer" }),
  ANSWER_CHECK: Object.freeze({ site: "CHECKER", sizedAs: "answer_checker" }),
  STORY: Object.freeze({ site: "WRITER", sizedAs: "story_writer" }),
  STORY_CHECK: Object.freeze({ site: "CHECKER", sizedAs: "story_checker" }),
  RESULT: Object.freeze({ site: "WRITER", sizedAs: "answer_writer" }),
  RESULT_REPAIR: Object.freeze({ site: "WRITER", sizedAs: "answer_writer" }),
  WRITER: Object.freeze({ site: "WRITER", sizedAs: "answer_writer" }),
  CHECKER: Object.freeze({ site: "CHECKER", sizedAs: "answer_checker" })
} satisfies Record<string, ReportFamilyCall>);

function familyCallOfKey(callSiteKey: string): ReportFamilyCall | null {
  const update = ANSWER_UPDATE_KEY.exec(callSiteKey);
  const site = REPORT_KEY.exec(callSiteKey)?.[1] ?? update?.[1] ?? update?.[2] ?? REWRITE_KEY.exec(callSiteKey)?.[1];
  return site === undefined ? null : REPORT_SITES[site]!;
}

/**
 * The report family's call a key names on the story lane, or null for any other key or lane (a structure-repair call's key
 * included: that call is the repair model's own). A backup checker's key is its first checker's call; a writer's key with the
 * suffix, and the contribution check's, name nothing.
 */
export function reportFamilyCallOf(callSiteKey: string, lane: string | undefined): ReportFamilyCall | null {
  if (lane !== "story" || typeof callSiteKey !== "string") return null;
  if (CONTRIBUTION_CHECK_KEY.test(callSiteKey)) return REPORT_SITES.CHECKER!;
  return readWithBackupCheckerKey(callSiteKey, familyCallOfKey, (call) => call.site === "CHECKER");
}
