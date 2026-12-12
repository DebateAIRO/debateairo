import { z } from "zod";

/**
 * The door to a failed task's content (migration 0257), on the Team page's "AI problems" tab. The Owner, or a team member the Owner
 * allowed to read AI work while the server offers the reading, first reads what a debate or a dig that stopped on our side holds, by
 * ids and kinds only (not audited), then opens one item at a time; each opening is written in the staff audit trail (reference
 * `failed-task-read:<run>:<kind>:<item>`) before it is opened, and the item is shown on the page only, answered with no-store.
 *
 * "Failed" means: the task's newest work item is failed now, it failed in the last 30 days, its failure is recorded, and the stop was
 * ours. With its person's "Help us improve" off, nothing opens (`TURNED_OFF`); the list may still be read.
 */
const InstantSchema = z.iso.datetime({ offset: true });
const CountSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
/** A code, a call-site key or an AI's name as the ledger keeps it: printable, no space. */
const CodeSchema = z.string().min(1).max(400);

export const FailedTaskItemKindSchema = z.enum(["PROMPT", "REPLY", "PAGE", "REFUSED_PROMPT"]);
export type FailedTaskItemKind = z.infer<typeof FailedTaskItemKindSchema>;
export const FailedTaskContentParamsSchema = z.object({ run: z.uuid() }).strict();
export const FailedTaskOpenParamsSchema = z.object({ run: z.uuid(), kind: FailedTaskItemKindSchema, item: z.uuid() }).strict();
export const FailedTaskOpenRequestSchema = z.object({}).strict();

/**
 * What a failed task holds. `state`: OPEN (items may be opened), TURNED_OFF (its person turned "Help us improve" off: nothing opens),
 * NOT_OURS (it stopped for a reason that is not ours: nothing opens), NOT_FAILED (not failed now, failed more than 30 days ago, or no
 * such task) or GONE (deleted, its key gone, its account closed or closing). The lists are filled only for OPEN and TURNED_OFF; every
 * other state lists nothing. A call is one attempt: its kept prompt (`prompt`) and its reply (`reply_ref`), either of which may be
 * missing. Ids, codes, counts and times only.
 */
export const FailedTaskContentSchema = z.object({
    run_id: z.uuid(),
    state: z.enum(["OPEN", "TURNED_OFF", "NOT_OURS", "NOT_FAILED", "GONE"]),
    /** Whether the server offers the reading; off, nothing opens for anyone. */
    offered: z.boolean(),
    work_item_id: z.uuid().nullable(), failed_at: InstantSchema.nullable(), holds_until: InstantSchema.nullable(),
    /** The work item's stop, as recorded: a code. */
    stop_code: CodeSchema.nullable(),
    failures: CountSchema, calls_total: CountSchema,
    calls: z.array(z.object({
        attempt_id: z.uuid(), at: InstantSchema.nullable(), site: CodeSchema.nullable(), model: CodeSchema.nullable(), outcome: CodeSchema.nullable(),
        prompt: z.boolean(), reply_ref: z.uuid().nullable()
    }).strict()).max(1000),
    pages: z.array(z.object({ page_id: z.uuid(), at: InstantSchema, chars: CountSchema.nullable(), quotes: CountSchema }).strict()).max(500),
    refused_prompts: z.array(z.object({
        prompt_id: z.uuid(), refusal_no: CountSchema, at: InstantSchema, code: CodeSchema, site: CodeSchema, kept: z.boolean()
    }).strict()).max(200)
}).strict();
export type FailedTaskContent = z.infer<typeof FailedTaskContentSchema>;

/**
 * One item, opened: its text as it was stored (the message sent to the AI, the AI's reply, the page's text, or the message our check
 * stopped), the check's own words on a refused reply (`detail`), a page's quotes, and the facts kept beside it. Never logged, cached or
 * stored elsewhere.
 */
export const FailedTaskOpenedSchema = z.object({
    kind: FailedTaskItemKindSchema, item_id: z.uuid(), opened_at: InstantSchema,
    text: z.string().max(8_000_000), detail: z.string().max(200_000).nullable(),
    quotes: z.array(z.object({ label: z.string().min(1).max(16), text: z.string().max(200_000) }).strict()).max(500),
    facts: z.object({
        site: CodeSchema.nullable(), model: CodeSchema.nullable(), outcome: CodeSchema.nullable(), code: CodeSchema.nullable(), at: InstantSchema.nullable(),
        chars: CountSchema.nullable(), parse_status: CodeSchema.nullable()
    }).strict()
}).strict();
export type FailedTaskOpened = z.infer<typeof FailedTaskOpenedSchema>;

/**
 * Why an item was not opened, each answered as `{ error: code }`; nothing was opened in any of them: FAILED_TASK_READ_NOT_OFFERED (the
 * server does not offer the reading), FAILED_TASK_READ_NOT_FAILED (not failed now, failed more than 30 days ago, or it ran again
 * meanwhile), FAILED_TASK_READ_NOT_OURS (it stopped for a reason that is not ours), FAILED_TASK_READ_NOT_FOUND (no such item of this
 * task), FAILED_TASK_READ_GONE (deleted, its key gone, its account closed or closing), FAILED_TASK_READ_TURNED_OFF (its person turned
 * "Help us improve" off, now or while it was being opened), FAILED_TASK_READ_EXPIRED (the opening took too long; ask again).
 */
export const FAILED_TASK_READ_REFUSALS = Object.freeze(["FAILED_TASK_READ_NOT_OFFERED", "FAILED_TASK_READ_NOT_FAILED", "FAILED_TASK_READ_NOT_OURS",
    "FAILED_TASK_READ_NOT_FOUND", "FAILED_TASK_READ_GONE", "FAILED_TASK_READ_TURNED_OFF", "FAILED_TASK_READ_EXPIRED"] as const);
export type FailedTaskReadRefusalCode = typeof FAILED_TASK_READ_REFUSALS[number];

/**
 * Team alarms (migration 0257): each time one of our own checks let paid work go on in a softer way, kept 90 days. The spans offered:
 * today, the last 7, 30 and 90 UTC days. A burst past the day's cap is counted, not listed (`counted`). A member's list carries no
 * amount of money (`money` false). Codes, ids, whole numbers and yes or no only.
 */
export const TEAM_ALARM_SPANS = Object.freeze([1, 7, 30, 90] as const);
export const TeamAlarmsQuerySchema = z.object({
    days: z.coerce.number().int().refine((days) => (TEAM_ALARM_SPANS as readonly number[]).includes(days)).default(7)
}).strict();
const TeamAlarmNameSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,95}$/u);
export const TeamAlarmsPageSchema = z.object({
    alarms: z.array(z.object({
        at: InstantSchema, alarm: TeamAlarmNameSchema, run_id: z.uuid().nullable(), source: z.enum(["RUNNER", "API"]),
        facts: z.record(z.string().regex(/^[a-z][A-Za-z0-9]{0,63}$/u), z.union([z.string().max(200), z.number().int(), z.boolean(), z.null()]))
    }).strict()).max(500),
    counted: z.array(z.object({ day: z.iso.date(), alarm: TeamAlarmNameSchema, count: z.number().int().min(1) }).strict()).max(10_000),
    money: z.boolean()
}).strict();
export type TeamAlarmsPage = z.infer<typeof TeamAlarmsPageSchema>;
