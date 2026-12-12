import { z } from "zod";

/**
 * Failed debates and digs (migration 0257). The AI problems tab lists them under "Debates and digs that did not finish": one line per
 * debate or dig that stopped on our side, with its failures (when, code, step, path, call, the place in our program, the support email's
 * state), how many of its person's Continues failed, its state, until when its texts are kept, whether its person asked for an email, and
 * the team's Reopens. Ids, codes, positions, counts and times: never the account, the question, a page or a reply. Whoever may read the
 * list (`may_press`: the Owner, or a member given "may read AI work" while it is offered) may press Reopen, one debate at a time or every
 * one waiting with the same code (at most 20 a press).
 */
const FailedTaskInstantSchema = z.iso.datetime({ offset: true });
const RunCodeSchema = z.string().regex(/^[0-9A-Z_]{1,64}(:[0-9A-Z_]{1,64}){0,2}$/u);

/**
 * Where a debate or dig stands, read from its newest work item, its failures, its person's Continues and the team's Reopens:
 * trying again by itself (its one automatic retry), failed with Continue still offered to its person, failed and waiting for the team's
 * Reopen, a team Reopen waiting for room in its person's month, running again (after a Reopen, or after its person's Continue),
 * finished (after a Reopen, or otherwise), failed again after a Reopen, deleted, stopped by something that is not ours, or not
 * continuable for another reason.
 */
export const FailedTaskStateSchema = z.enum(["RETRYING", "CAN_CONTINUE", "WAITING_FOR_REOPEN", "WAITING_FOR_ROOM", "RUNNING_AFTER_REOPEN",
  "RUNNING_AFTER_CONTINUE", "FINISHED_AFTER_REOPEN", "FINISHED", "FAILED_AGAIN_AFTER_REOPEN", "DELETED", "NOT_OURS", "NOT_CONTINUABLE"]);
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
  mail_state: z.enum(["QUEUED", "SENT", "FAILED", "SKIPPED"]).nullable(),
  mail_skipped_reason: z.enum(["BEFORE_STEP", "SET_ASIDE", "NOT_OURS", "NOT_RECORDED", "TOO_OLD"]).nullable()
}).strict();
export const FailedTaskReopenSchema = z.object({
  press_no: z.number().int().min(1).max(10_000), pressed_at: FailedTaskInstantSchema, staff_id: z.uuid(),
  state: z.enum(["REOPENED", "WAITING", "DROPPED"]), reopened_at: FailedTaskInstantSchema.nullable(),
  room_expected_at: FailedTaskInstantSchema.nullable(),
  dropped_reason: z.enum(["GONE", "ACCOUNT", "NOT_FAILED", "NOT_CONTINUABLE", "NOT_OURS"]).nullable()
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
  may_reopen: z.boolean()
}).strict();
export type FailedTaskItem = z.infer<typeof FailedTaskItemSchema>;
export const FailedTasksPageSchema = z.object({
  items: z.array(FailedTaskItemSchema).max(200),
  may_press: z.boolean(),
  // For "Reopen all with this code": each newest failure's code and how many failed debates and digs waiting for a Reopen carry it.
  codes: z.array(z.object({ code: RunCodeSchema, count: z.number().int().min(1).max(200) }).strict()).max(200)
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
 * 20 were started in the last minute).
 */
export const FailedTaskReopenOutcomeSchema = z.enum(["STARTED", "WAITING_FOR_ROOM", "ALREADY_RUNNING", "NOT_FAILED", "NOT_CONTINUABLE",
  "DAY_LIMIT", "SWITCHING", "USED_UP", "CHANGED", "CAN_CONTINUE", "BULK_FULL"]);
export const FailedTaskReopenResponseSchema = z.object({
  outcome: FailedTaskReopenOutcomeSchema, why: FailedTaskWhySchema.nullable(), room_expected_at: FailedTaskInstantSchema.nullable()
}).strict();
export type FailedTaskReopenResponse = z.infer<typeof FailedTaskReopenResponseSchema>;
export const FailedTaskReopenCodeRequestSchema = z.object({ code: RunCodeSchema }).strict();
export const FailedTaskReopenCodeResponseSchema = z.object({
  results: z.array(FailedTaskReopenResponseSchema.extend({ run_id: z.uuid() }).strict()).max(20)
}).strict();
export type FailedTaskReopenCodeResponse = z.infer<typeof FailedTaskReopenCodeResponseSchema>;

/** The person's "Email me when it has finished" tick, on a debate or dig whose page no longer offers Continue. */
export const FinishedMailRequestSchema = z.object({ on: z.boolean() }).strict();
export const FinishedMailResponseSchema = z.object({ on: z.boolean() }).strict();
export type FinishedMailResponse = z.infer<typeof FinishedMailResponseSchema>;
