import type { z } from "zod";
import type { GateName } from "@debateai/contract";
import { API_BASE, createSameOriginFetch } from "./api.js";
import { privateAdminRequester } from "./teamLimitApi.js";

/*
 * The read behind the Team page's "Right now" tab, and the one place that knows its shape: everything else on the tab takes
 * `RightNowPage` from here. The shape is the API's `GET /v1/admin/right-now`, whose schema the contract package will hold
 * (`RightNowPageSchema`); until it does, the types below say the same thing and `pageOf` looks at the frame of the answer.
 */
export type NowStatus = "ANSWERING" | "NO_CALLS" | "AT_LIMIT" | "TOO_SLOW" | "BUSY" | "FAILING" | "GATE_STOPPED" | "GATE_CLOSED" | "GATE_SILENT";
export type NotAnswered = "AT_LIMIT" | "GATE_STOPPED" | "TOO_SLOW" | "BUSY" | "FAILED";
export type LastCheck = Readonly<{ at: string; answered: boolean; why: "TOO_SLOW" | "BUSY" | "AT_LIMIT" | "GATE" | "FAILED" | null }>;
export type NowPlan = Readonly<{ plan: "free" | "premium"; can_start: boolean; makers: readonly string[]; makers_answering: readonly string[] }>;
export type NowBar = Readonly<{ from: string; answered: number; not_answered: number }>;
export type NowCompany = Readonly<{
  company: GateName;
  kind: "AI" | "WEB_SEARCH";
  ais: readonly Readonly<{ model: string; maker: string }>[];
  status: NowStatus;
  since: string | null;
  stop_reason: string | null;
  bars: readonly NowBar[];
  last_hour: Readonly<{ answered: number; not_answered: number; why: readonly Readonly<{ why: NotAnswered; calls: number }>[] }>;
  seconds: Readonly<{ usual: number | null; now: number | null }>;
  last_check: LastCheck | null;
  limit: Readonly<{
    used_percent: number | null; at_limit: boolean; reached_at: string | null; early_percent: number;
    forecast: Readonly<{ kind: "USED_UP" | "RUNS_OUT" | "LASTS_THE_DAY" | "UNKNOWN"; at: string | null }>;
    days_at_limit: number;
  }>;
}>;
export type NowPoint = Readonly<{ at: string; waiting: number | null }>;
export type NowChange = Readonly<{
  at: string;
  kind: "UPLOAD" | "LIMIT_80" | "LIMIT_REACHED" | "LIMIT_ROOM_AGAIN" | "STOPPED_ANSWERING" | "ANSWERING_AGAIN" | "GATE_STOPPED" | "GATE_REOPENED"
    | "LINE_STARTED" | "LINE_EMPTY" | "EMAIL_SENT" | "NO_COUNTS";
  company: GateName | null;
  reason: string | null;
  still_answering: readonly GateName[];
  email: "EARLY" | "TEN_MINUTES" | "ONE_HOUR" | "DAILY" | "ALL_CLEAR" | null;
  until: string | null;
}>;
export type NowAction = Readonly<{
  when: "NOW" | "MAY_FIX_ITSELF" | "NEXT_TIME";
  kind: "RAISE_LIMIT_TODAY" | "REOPEN_GATE" | "LOOK_AT_THE_STOP" | "LOOK_AT_THE_GATE" | "WAIT_FOR_COMPANY" | "MORE_ROOM_FOR_GOOD";
  company: GateName;
  reason: string | null;
  last_check: LastCheck | null;
  days_at_limit: number | null;
}>;
export type RightNowPage = Readonly<{
  read_at: string;
  /** The minute the newest counts are from; null while nothing was counted yet. */
  as_of: string | null;
  /** No counts, or none for a few minutes: the page then draws no verdict. */
  stale: boolean;
  day: string;
  resets_at: string;
  verdict: Readonly<{
    state: "CANNOT_START" | "ONLY_JUST" | "CAN_START" | "UNKNOWN";
    needed: number;
    /** By maker, because one gate can serve the AIs of several makers. */
    plans: readonly NowPlan[];
    companies_answering: readonly GateName[];
    companies_not_answering: readonly GateName[];
  }>;
  waiting: Readonly<{
    debates: number; digs: number; people: number; oldest_since: string | null; ten_minutes_ago: number | null;
    trend: "GROWING" | "SHRINKING" | "STEADY" | "EMPTY";
    for_other_reasons: Readonly<{ debates: number; digs: number }>;
  }>;
  running: Readonly<{ now: number; places: number }> | null;
  line: Readonly<{ from: string; to: string; points: readonly NowPoint[] }>;
  companies: readonly NowCompany[];
  changes: readonly NowChange[];
  actions: readonly NowAction[];
  gates_stopped: number;
}>;

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
/** The answer's frame: its objects and lists are there. A body without them is not this page, and nothing is drawn from it. */
function pageOf(value: unknown): RightNowPage {
  const whole = isObject(value)
    && typeof value.read_at === "string" && typeof value.resets_at === "string" && typeof value.stale === "boolean"
    && isObject(value.verdict) && Array.isArray(value.verdict.plans) && Array.isArray(value.verdict.companies_answering)
    && isObject(value.waiting) && isObject(value.waiting.for_other_reasons) && isObject(value.line) && Array.isArray(value.line.points)
    && Array.isArray(value.companies) && value.companies.every((row) => isObject(row) && Array.isArray(row.bars) && isObject(row.last_hour) && isObject(row.seconds) && isObject(row.limit))
    && Array.isArray(value.changes) && Array.isArray(value.actions);
  if (!whole) throw new Error("RIGHT_NOW_ANSWER_INVALID");
  return value as RightNowPage;
}
const PageSchema = { parse: pageOf } as unknown as z.ZodType<RightNowPage>;

export type RightNowClient = ReturnType<typeof createRightNowClient>;

/** What is going on right now, for the whole team: counts, times and the names of companies and AIs. Reads only. */
export function createRightNowClient({ fetchImplementation = fetch, apiBase = API_BASE }: { fetchImplementation?: typeof fetch; apiBase?: string } = {}) {
  const transport = createSameOriginFetch(apiBase, fetchImplementation);
  const origin = typeof window === "undefined" ? "http://localhost" : window.location.origin;
  let generation = 0;
  const request = privateAdminRequester("/v1/admin/right-now", transport, origin, () => generation);
  return Object.freeze({
    cancel() { generation++; },
    read: (): Promise<RightNowPage> => request("", PageSchema)
  });
}
