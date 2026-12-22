import { z } from "zod";
import { GATE_NAMES } from "./gate-names.js";

/**
 * "What is going on right now", the team page's read (GET /v1/admin/right-now): whether a debate can start, how many wait, which company
 * answers, how much of its day each company's gate has used, what changed today, and the facts behind what the team can do. It is made
 * from the counts the site writes once a minute, and from nothing else: opening the page never asks a company or a gate. No question, no
 * person, no debate and no amount of money; a gate's use of its day is a share. Every moment is an instant in UTC.
 */
export const RIGHT_NOW_STATUSES = Object.freeze(["ANSWERING", "NO_CALLS", "AT_LIMIT", "TOO_SLOW", "BUSY", "FAILING", "GATE_STOPPED", "GATE_CLOSED",
  "GATE_SILENT"] as const);
export const RightNowStatusSchema = z.enum(RIGHT_NOW_STATUSES);
export type RightNowStatus = z.infer<typeof RightNowStatusSchema>;
/** Why calls were not answered, by what became of them and by what the gate itself said in that minute. */
export const RightNowNotAnsweredSchema = z.enum(["AT_LIMIT", "GATE_STOPPED", "TOO_SLOW", "BUSY", "FAILED"]);
export type RightNowNotAnswered = z.infer<typeof RightNowNotAnsweredSchema>;
export const RightNowMailKindSchema = z.enum(["EARLY", "TEN_MINUTES", "ONE_HOUR", "DAILY", "ALL_CLEAR"]);
export type RightNowMailKind = z.infer<typeof RightNowMailKindSchema>;
/** `earlyPercent`: the share of a gate's day at which the early email goes out, and where the page draws its mark. `makersNeeded`: a debate needs answers from this many makers. */
export const RIGHT_NOW_LIMITS = Object.freeze({ earlyPercent: 80, makersNeeded: 2 });

const InstantSchema = z.iso.datetime();
const CountSchema = z.number().int().min(0).max(1_000_000_000);
const PercentSchema = z.number().int().min(0).max(100);
const CompanySchema = z.enum(GATE_NAMES);
const NameSchema = z.string().min(1).max(200);
const CodeSchema = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/u);
const LastCheckSchema = z.object({
  at: InstantSchema, answered: z.boolean(), why: z.enum(["TOO_SLOW", "BUSY", "AT_LIMIT", "GATE", "FAILED"]).nullable()
}).strict();

export const RightNowCompanySchema = z.object({
  company: CompanySchema,
  kind: z.enum(["AI", "WEB_SEARCH"]),
  ais: z.array(z.object({ model: NameSchema, maker: NameSchema }).strict()).max(64),
  status: RightNowStatusSchema,
  since: InstantSchema.nullable(),
  stop_reason: CodeSchema.nullable(),
  bars: z.array(z.object({ from: InstantSchema, answered: CountSchema, not_answered: CountSchema }).strict()).length(12),
  last_hour: z.object({
    answered: CountSchema, not_answered: CountSchema, why: z.array(z.object({ why: RightNowNotAnsweredSchema, calls: CountSchema }).strict()).max(5)
  }).strict(),
  seconds: z.object({ usual: CountSchema.nullable(), now: CountSchema.nullable() }).strict(),
  last_check: LastCheckSchema.nullable(),
  limit: z.object({
    used_percent: PercentSchema.nullable(), at_limit: z.boolean(), reached_at: InstantSchema.nullable(), early_percent: PercentSchema,
    forecast: z.object({ kind: z.enum(["USED_UP", "RUNS_OUT", "LASTS_THE_DAY", "UNKNOWN"]), at: InstantSchema.nullable() }).strict(),
    days_at_limit: z.number().int().min(0).max(7)
  }).strict()
}).strict();
export type RightNowCompany = z.infer<typeof RightNowCompanySchema>;

export const RightNowChangeSchema = z.object({
  at: InstantSchema,
  kind: z.enum(["UPLOAD", "LIMIT_80", "LIMIT_REACHED", "LIMIT_ROOM_AGAIN", "STOPPED_ANSWERING", "ANSWERING_AGAIN", "GATE_STOPPED", "GATE_REOPENED",
    "LINE_STARTED", "LINE_EMPTY", "EMAIL_SENT", "NO_COUNTS"]),
  company: CompanySchema.nullable(),
  reason: CodeSchema.nullable(),
  still_answering: z.array(CompanySchema).max(GATE_NAMES.length),
  email: RightNowMailKindSchema.nullable(),
  until: InstantSchema.nullable()
}).strict();
export type RightNowChange = z.infer<typeof RightNowChangeSchema>;

export const RightNowActionSchema = z.object({
  when: z.enum(["NOW", "MAY_FIX_ITSELF", "NEXT_TIME"]),
  kind: z.enum(["RAISE_LIMIT_TODAY", "REOPEN_GATE", "LOOK_AT_THE_STOP", "LOOK_AT_THE_GATE", "WAIT_FOR_COMPANY", "MORE_ROOM_FOR_GOOD"]),
  company: CompanySchema,
  reason: CodeSchema.nullable(),
  last_check: LastCheckSchema.nullable(),
  days_at_limit: z.number().int().min(0).max(7).nullable()
}).strict();
export type RightNowAction = z.infer<typeof RightNowActionSchema>;

const KindsSchema = z.object({ debates: CountSchema, digs: CountSchema }).strict();
export const RightNowPageSchema = z.object({
  read_at: InstantSchema,
  as_of: InstantSchema.nullable(),
  stale: z.boolean(),
  day: z.iso.date(),
  resets_at: InstantSchema,
  verdict: z.object({
    state: z.enum(["CANNOT_START", "ONLY_JUST", "CAN_START", "UNKNOWN"]),
    needed: z.number().int().min(1).max(10),
    plans: z.array(z.object({ plan: z.enum(["free", "premium"]), can_start: z.boolean(), makers: z.array(NameSchema).max(64), makers_answering: z.array(NameSchema).max(64) }).strict()).max(2),
    companies_answering: z.array(CompanySchema).max(GATE_NAMES.length),
    companies_not_answering: z.array(CompanySchema).max(GATE_NAMES.length)
  }).strict(),
  waiting: z.object({
    debates: CountSchema, digs: CountSchema, people: CountSchema, oldest_since: InstantSchema.nullable(), ten_minutes_ago: CountSchema.nullable(),
    trend: z.enum(["GROWING", "SHRINKING", "STEADY", "EMPTY"]), for_other_reasons: KindsSchema
  }).strict(),
  running: z.object({ now: CountSchema, places: CountSchema }).strict().nullable(),
  line: z.object({ from: InstantSchema, to: InstantSchema, points: z.array(z.object({ at: InstantSchema, waiting: CountSchema.nullable() }).strict()).length(61) }).strict(),
  companies: z.array(RightNowCompanySchema).max(GATE_NAMES.length),
  changes: z.array(RightNowChangeSchema).max(100),
  actions: z.array(RightNowActionSchema).max(20),
  gates_stopped: z.number().int().min(0).max(GATE_NAMES.length)
}).strict();
export type RightNowPage = z.infer<typeof RightNowPageSchema>;
