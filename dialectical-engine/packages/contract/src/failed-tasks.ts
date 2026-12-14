import { z } from "zod";

/**
 * Failed debates and digs (migration 0257). The AI problems tab lists them under "Debates and digs that did not finish": one line per
 * debate or dig that stopped on our side, with its failures (when, code, step, path, call, the place in our program, the support email's
 * state), how many of its person's Continues failed, its state, until when its texts are kept, whether its person asked for an email, and
 * the team's Reopens. Ids, codes, positions, counts and times: never the account, the question, a page or a reply. Whoever may read the
 * list (`may_press`: the Owner, or a member given "may read AI work" while it is offered) may press Reopen, one debate at a time or every
 * one waiting with the same code (at most 20 a press). Migration 0261: they may also end one that cannot be continued ("End: cannot be
 * continued", with one reason from a fixed list), which is final. Migration 0268: the AI turns skipped because our own code failed on them
 * while their debate went on, listed apart under "Turns skipped" (`skipped_turns`): a skipped turn is never a failed debate, so nothing
 * there offers Reopen or End.
 */
const FailedTaskInstantSchema = z.iso.datetime({ offset: true });
const RunCodeSchema = z.string().regex(/^[0-9A-Z_]{1,64}(:[0-9A-Z_]{1,64}){0,2}$/u);

/**
 * Where a debate or dig stands, read from its newest work item, its failures, its person's Continues and the team's Reopens:
 * trying again by itself (its one automatic retry), failed with Continue still offered to its person, failed and waiting for the team's
 * Reopen, a team Reopen waiting for room in its person's month, running again (after a Reopen, or after its person's Continue),
 * finished (after a Reopen, or otherwise), failed again after a Reopen, deleted, stopped by something that is not ours, or not
 * continuable for another reason. Migration 0261: or ended, by a member of the team or by itself (it can never go on).
 */
export const FailedTaskStateSchema = z.enum(["RETRYING", "CAN_CONTINUE", "WAITING_FOR_REOPEN", "WAITING_FOR_ROOM", "RUNNING_AFTER_REOPEN",
  "RUNNING_AFTER_CONTINUE", "FINISHED_AFTER_REOPEN", "FINISHED", "FAILED_AGAIN_AFTER_REOPEN", "DELETED", "NOT_OURS", "NOT_CONTINUABLE", "ENDED"]);
export type FailedTaskState = z.infer<typeof FailedTaskStateSchema>;
/** Why a debate cannot be continued: its texts or the debate are gone, its account is closed or closing, the stop was not ours, or another rule. */
export const FailedTaskWhySchema = z.enum(["GONE", "ACCOUNT", "NOT_OURS", "NOT_CONTINUABLE"]);
export const FailedTaskFailureSchema = z.object({
  failure_no: z.number().int().min(1).max(10_000), work_item_id: z.uuid(), failed_at: FailedTaskInstantSchema,
  outcome: z.enum(["PARKED", "FAILED", "NOT_RECORDED"]), code: RunCodeSchema,
  step: z.string().regex(/^[A-Z][A-Z_]{1,31}$/u).nullable(), path_ref: z.string().min(1).max(150).nullable(),
  call_site_key: z.string().min(1).max(200).nullable(),
  // The place in our program: at most eight frames of `file:line function`, one a line.
  place: z.string().max(2048),
  // As stored, except a set-up failure's QUEUED, which reads SETUP_WAITING: set-up failures have their own share of the day's emails (0267).
  mail_state: z.enum(["QUEUED", "SENT", "FAILED", "SKIPPED", "SETUP_WAITING"]).nullable(),
  // As stored, except a set-up failure's NOT_OURS (RUN_SETUP_FAILED:…), which the API reads by its code: not a fault (SETUP_NOT_A_FAULT),
  // a code that cannot tell a fault from a refusal (SETUP_UNCLEAR), a waiting debate's restart that failed (SETUP_STAND_IN), or a fault the older rule skipped (SETUP_OLDER_RULE: a row
  // written before migration 0267, or by the release before while both ran).
  mail_skipped_reason: z.enum(["BEFORE_STEP", "SET_ASIDE", "NOT_OURS", "NOT_RECORDED", "TOO_OLD", "SETUP_NOT_A_FAULT", "SETUP_UNCLEAR",
    "SETUP_OLDER_RULE", "SETUP_STAND_IN"]).nullable()
}).strict();
export const FailedTaskReopenSchema = z.object({
  press_no: z.number().int().min(1).max(10_000), pressed_at: FailedTaskInstantSchema, staff_id: z.uuid(),
  state: z.enum(["REOPENED", "WAITING", "DROPPED"]), reopened_at: FailedTaskInstantSchema.nullable(),
  room_expected_at: FailedTaskInstantSchema.nullable(),
  dropped_reason: z.enum(["GONE", "ACCOUNT", "NOT_FAILED", "NOT_CONTINUABLE", "NOT_OURS"]).nullable()
}).strict();
/**
 * Migration 0261: why the team ended a debate or a dig, one of a fixed list (never free text): the cause cannot be fixed for it, its saved
 * record cannot be read back, an AI it was set to use is no longer offered, this release cannot run its settings, or it is not worth fixing.
 */
export const FailedTaskEndReasonSchema = z.enum(["NO_FIX", "RECORD_BROKEN", "MODEL_GONE", "SETTINGS_GONE", "TEAM_DECISION"]);
export type FailedTaskEndReason = z.infer<typeof FailedTaskEndReasonSchema>;
/**
 * Migration 0261: an ended debate's or dig's end: when, by whom (TEAM: a member, `staff_id`; or by itself, with no member: FIFTH_REOPEN when
 * its fifth Reopen failed, YEAR when it still waited once its failure records were 12 months old), and its reason.
 */
export const FailedTaskEndSchema = z.object({
  ended_at: FailedTaskInstantSchema, ended_by: z.enum(["TEAM", "FIFTH_REOPEN", "YEAR"]), staff_id: z.uuid().nullable(),
  reason: z.enum([...FailedTaskEndReasonSchema.options, "FIFTH_REOPEN_FAILED", "WAITED_A_YEAR"])
}).strict();
export const FailedTaskItemSchema = z.object({
  run_id: z.uuid(),
  // The debate a dig was dug from (the debate itself for a debate).
  debate_run_id: z.uuid(), dig: z.boolean(),
  state: FailedTaskStateSchema, why: FailedTaskWhySchema.nullable(),
  newest_failure_at: FailedTaskInstantSchema,
  failures: z.array(FailedTaskFailureSchema).max(30),
  failed_continues: z.number().int().min(0).max(10_000),
  team_presses: z.number().int().min(0).max(10_000),
  texts_kept_until: FailedTaskInstantSchema.nullable(),
  finished_mail: z.boolean(),
  reopens: z.array(FailedTaskReopenSchema).max(20),
  // Reopen is offered: the list's reader may press, it is failed on our side, its person's two Continues failed, nothing runs or waits,
  // and its five Reopens are not used.
  may_reopen: z.boolean(),
  // Migration 0261, last: its end (null: not ended), and whether "End: cannot be continued" is offered: the list's reader may press, it is
  // failed on our side, its person's two Continues failed, nothing runs, and it is not ended (a press that waits for room is dropped by it).
  end: FailedTaskEndSchema.nullable().optional(),
  may_end: z.boolean().optional(),
  // Migration 0261: true when it has no failure record because it failed before they were written (0254), so its failures are empty;
  // `stored_code` is then its work item's stored reason when that is a code (after the runner's prefix), else null.
  failed_before_records: z.literal(true).optional(),
  stored_code: RunCodeSchema.nullable().optional()
}).strict();
export type FailedTaskItem = z.infer<typeof FailedTaskItemSchema>;
/**
 * Migration 0268: one AI turn skipped because our own code failed on it, while its debate went on: which debate (and the debate a dig belongs
 * to), the row's number, when, the step, the cause (IN_TURN: our code failed while the turn was prepared, sent or read; NOT_SAVED: the AI
 * answered and our code could not file its answer), the error's code, the path, the turn's call-site key and the place in our program.
 */
export const SkippedTurnSchema = z.object({
  run_id: z.uuid(), debate_run_id: z.uuid().optional(), dig: z.boolean().optional(),
  skip_no: z.number().int().min(1).max(10_000), skipped_at: FailedTaskInstantSchema,
  step: z.enum(["MAKER_POSITION", "EXPANSION", "REVIEW"]), cause: z.enum(["IN_TURN", "NOT_SAVED"]), code: RunCodeSchema,
  path_ref: z.string().min(1).max(150).nullable(), call_site_key: z.string().min(1).max(200),
  // The place in our program: at most eight frames of `file:line function`, one a line.
  place: z.string().max(2048)
}).strict();
export type SkippedTurn = z.infer<typeof SkippedTurnSchema>;
export const FailedTasksPageSchema = z.object({
  items: z.array(FailedTaskItemSchema).max(200),
  may_press: z.boolean(),
  // For "Reopen all with this code": each newest failure's code and how many failed debates and digs waiting for a Reopen carry it.
  codes: z.array(z.object({ code: RunCodeSchema, count: z.number().int().min(1).max(200) }).strict()).max(200),
  // Migration 0268, last: the turns skipped in the same days, newest first (the API always sends it; absent from a server before it).
  skipped_turns: z.array(SkippedTurnSchema).max(500).optional()
}).strict();
export type FailedTasksPage = z.infer<typeof FailedTasksPageSchema>;
export const FailedTasksQuerySchema = z.object({
  // The spans the AI problems tab offers: today, the last 7 and the last 30 UTC days.
  days: z.coerce.number().int().refine((days) => days === 1 || days === 7 || days === 30).default(7)
}).strict();
export const FailedTaskReopenParamsSchema = z.object({ run: z.uuid() }).strict();
export const FailedTaskReopenRequestSchema = z.object({ operation_id: z.uuid() }).strict();
/**
 * A press's outcome: STARTED (the runner takes it on its next pass), WAITING_FOR_ROOM (its person's month has no room: it starts by itself
 * when there is, `room_expected_at` when known), ALREADY_RUNNING, NOT_FAILED, NOT_CONTINUABLE (`why`), DAY_LIMIT (the site's daily
 * limit), SWITCHING (an update is switching over), USED_UP (its five Reopens), CHANGED (it changed since it was read: read again),
 * CAN_CONTINUE (its person may still press Continue: Reopen is only for a debate whose two Continues failed), BULK_FULL ("Reopen all":
 * 20 were started in the last minute). Migration 0261: ENDED (it was ended: End is final).
 */
export const FailedTaskReopenOutcomeSchema = z.enum(["STARTED", "WAITING_FOR_ROOM", "ALREADY_RUNNING", "NOT_FAILED", "NOT_CONTINUABLE",
  "DAY_LIMIT", "SWITCHING", "USED_UP", "CHANGED", "CAN_CONTINUE", "BULK_FULL", "ENDED"]);
export const FailedTaskReopenResponseSchema = z.object({
  outcome: FailedTaskReopenOutcomeSchema, why: FailedTaskWhySchema.nullable(), room_expected_at: FailedTaskInstantSchema.nullable()
}).strict();
export type FailedTaskReopenResponse = z.infer<typeof FailedTaskReopenResponseSchema>;
export const FailedTaskReopenCodeRequestSchema = z.object({ code: RunCodeSchema }).strict();
export const FailedTaskReopenCodeResponseSchema = z.object({
  results: z.array(FailedTaskReopenResponseSchema.extend({ run_id: z.uuid() }).strict()).max(20)
}).strict();
export type FailedTaskReopenCodeResponse = z.infer<typeof FailedTaskReopenCodeResponseSchema>;
/** Migration 0261: one press of "End: cannot be continued", with its one reason. */
export const FailedTaskEndRequestSchema = z.object({ operation_id: z.uuid(), reason: FailedTaskEndReasonSchema }).strict();
/**
 * A press's outcome: ENDED (its page now says it cannot continue, and its AI calls were taken out of its person's month), ALREADY_ENDED,
 * ALREADY_RUNNING, NOT_FAILED, NOT_CONTINUABLE (`why`: its page never promised to go on), CHANGED (read again), CAN_CONTINUE (its person
 * may still press Continue), SET_ASIDE (an update set it aside: End does not apply; Reopen moves it to this release where it can).
 */
export const FailedTaskEndOutcomeSchema = z.enum(["ENDED", "ALREADY_ENDED", "ALREADY_RUNNING", "NOT_FAILED", "NOT_CONTINUABLE", "CHANGED", "CAN_CONTINUE",
  "SET_ASIDE"]);
export const FailedTaskEndResponseSchema = z.object({ outcome: FailedTaskEndOutcomeSchema, why: FailedTaskWhySchema.nullable() }).strict();
export type FailedTaskEndResponse = z.infer<typeof FailedTaskEndResponseSchema>;

/** The person's "Email me when it has finished" tick, on a debate or dig whose page no longer offers Continue. */
export const FinishedMailRequestSchema = z.object({ on: z.boolean() }).strict();
export const FinishedMailResponseSchema = z.object({ on: z.boolean() }).strict();
export type FinishedMailResponse = z.infer<typeof FinishedMailResponseSchema>;
