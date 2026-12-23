/**
 * The Team page's "Right now" tab (/admin/team?tab=right-now): made-up counts for one afternoon, one scene at a time. The
 * render tests use the same scenes. No question, answer, person, debate or amount is anywhere, as in the real answer.
 *
 *   LINE      14:10 on a busy day: one company at its limit since 13:42, one too slow since 13:56, so only one company is
 *             left, a debate waits or starts with that one, and a line grows (the drawn page's own example).
 *   NONE      no company answers, so no debate can start.
 *   PLANS     one company is left in one plan and none in the other, so the plans are named apart.
 *   WELL      everything answers and nobody waits.
 *   LIMIT     one company at its limit, and debates still start with the other two.
 *   SLOW      one company too slow, and debates still start.
 *   NEARLY    most calls to one company fail, and the calls still running may use up its limit too.
 *   STOPPED   one gate stopped, which the Gates tab may open again; a new version went live within the hour.
 *   UNUSED    all is well beside a gate that was switched off, which the settings still name.
 *   GAP       the site was down from 13:20 to 13:35: those minutes were not counted.
 *   OLD       nothing was counted since 13:50: no verdict.
 *   LOCKED    the server asks for the team tools' unlock before it answers.
 *   REFUSED   the server refuses this person: no tab.
 */
import type { RightNowAction, RightNowChange, RightNowCompany, RightNowPage } from "@debateai/contract";

export const RIGHT_NOW_SCENES = ["LINE", "NONE", "PLANS", "WELL", "LIMIT", "SLOW", "NEARLY", "STOPPED", "UNUSED", "GAP", "OLD", "LOCKED", "REFUSED"] as const;
export type RightNowScene = (typeof RIGHT_NOW_SCENES)[number];

/** A clock time of that afternoon in Bucharest (UTC+2 in December), as an instant. */
export const at = (clock: string): string => new Date(Date.parse(`2026-12-22T${clock}:00.000Z`) - 2 * 3_600_000).toISOString();
const later = (instant: string, minutes: number): string => new Date(Date.parse(instant) + minutes * 60_000).toISOString();
const FROM = at("13:10");
const sum = (values: readonly number[]): number => values.reduce((all, value) => all + value, 0);

type Calls = Readonly<{ yes: readonly number[]; no: readonly number[]; why: RightNowCompany["last_hour"]["why"] }>;
const calls = ({ yes, no, why }: Calls): Pick<RightNowCompany, "bars" | "last_hour"> => ({
  bars: yes.map((answered, index) => ({ from: later(FROM, index * 5), answered, not_answered: no[index]! })),
  last_hour: { answered: sum(yes), not_answered: sum(no), why }
});
const NONE = Array.from({ length: 12 }, () => 0);
const limit = (used_percent: number, forecast: RightNowCompany["limit"]["forecast"], changes: Partial<RightNowCompany["limit"]> = {}): RightNowCompany["limit"] =>
  ({ used_percent, with_running_percent: used_percent, at_limit: false, nearly: false, reached_at: null, early_percent: 80, forecast, days_at_limit: 0, ...changes });
const LASTS = { kind: "LASTS_THE_DAY", at: null } as const;

const USED_UP: RightNowCompany = {
  company: "anthropic", kind: "AI", ais: [{ model: "example-small-model", maker: "Anthropic" }], in_use: true, status: "AT_LIMIT", since: at("13:42"), stop_reason: null,
  ...calls({ yes: [24, 26, 25, 28, 27, 29, 11, 0, 0, 0, 0, 0], no: [0, 0, 1, 0, 0, 0, 14, 9, 8, 6, 0, 0], why: [{ why: "AT_LIMIT", calls: 37 }, { why: "TOO_SLOW", calls: 1 }] }),
  seconds: { usual: 18, now: null }, last_check: null,
  limit: limit(100, { kind: "USED_UP", at: null }, { at_limit: true, reached_at: at("13:42"), days_at_limit: 3 })
};
const SLOW: RightNowCompany = {
  company: "openai", kind: "AI", ais: [{ model: "example-other-model", maker: "OpenAI" }], in_use: true, status: "TOO_SLOW", since: at("13:56"), stop_reason: null,
  ...calls({ yes: [18, 20, 19, 21, 20, 22, 21, 19, 14, 8, 6, 5], no: [0, 1, 0, 0, 1, 0, 1, 3, 7, 13, 13, 11], why: [{ why: "TOO_SLOW", calls: 34 }, { why: "BUSY", calls: 16 }] }),
  seconds: { usual: 21, now: 96 }, last_check: { at: at("14:09"), answered: false, why: "TOO_SLOW" }, limit: limit(61, LASTS)
};
const STEADY: RightNowCompany = {
  company: "deepinfra", kind: "AI", ais: [{ model: "example/model-one", maker: "Z.AI" }], in_use: true, status: "ANSWERING", since: null, stop_reason: null,
  ...calls({ yes: [15, 16, 15, 17, 16, 18, 17, 22, 24, 26, 25, 27], no: [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], why: [{ why: "TOO_SLOW", calls: 1 }] }),
  seconds: { usual: 14, now: 14 }, last_check: null, limit: limit(58, { kind: "RUNS_OUT", at: at("20:30") })
};
const SEARCH: RightNowCompany = {
  company: "perplexity", kind: "WEB_SEARCH", ais: [], in_use: true, status: "ANSWERING", since: null, stop_reason: null,
  ...calls({ yes: [9, 8, 10, 9, 11, 10, 9, 8, 6, 4, 3, 3], no: NONE, why: [] }), seconds: { usual: null, now: null }, last_check: null, limit: limit(23, LASTS)
};
const WELL_A: RightNowCompany = { ...USED_UP, status: "ANSWERING", since: null, ...calls({ yes: [24, 26, 25, 28, 27, 29, 25, 26, 24, 27, 26, 28], no: NONE, why: [] }), seconds: { usual: 18, now: 17 }, limit: limit(44, LASTS) };
const WELL_B: RightNowCompany = { ...SLOW, status: "ANSWERING", since: null, ...calls({ yes: [18, 20, 19, 21, 20, 22, 21, 19, 20, 18, 21, 20], no: [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], why: [{ why: "BUSY", calls: 1 }] }), seconds: { usual: 21, now: 22 }, last_check: null };
const WELL_C: RightNowCompany = { ...STEADY, ...calls({ yes: [15, 16, 15, 17, 16, 18, 17, 16, 15, 17, 16, 15], no: NONE, why: [] }), limit: limit(41, LASTS) };

const change = (clock: string, kind: RightNowChange["kind"], changes: Partial<RightNowChange> = {}): RightNowChange =>
  ({ at: at(clock), kind, company: null, reason: null, still_answering: [], email: null, until: null, ...changes });
const action = (when: RightNowAction["when"], kind: RightNowAction["kind"], company: RightNowCompany, changes: Partial<RightNowAction> = {}): RightNowAction =>
  ({ when, kind, company: company.company, reason: company.status, last_check: null, days_at_limit: null, brings: null, ...changes });
const points = (waiting: (minute: number) => number | null): RightNowPage["line"] =>
  ({ from: FROM, to: later(FROM, 60), points: Array.from({ length: 61 }, (_, minute) => ({ at: later(FROM, minute), waiting: waiting(minute) })) });
const nobody: RightNowPage["waiting"] = { debates: 0, digs: 0, people: 0, oldest_since: null, ten_minutes_ago: 0, trend: "EMPTY", for_other_reasons: { debates: 0, digs: 0 } };
const plans = (...answering: string[]): RightNowPage["verdict"]["plans"] => (["free", "premium"] as const).map((plan) =>
  ({ plan, can_start: answering.length >= 2, can_start_with_one: answering.length === 1, makers: ["Anthropic", "OpenAI", "Z.AI"], makers_answering: answering }));
const UPLOAD = change("09:12", "UPLOAD");

const WELL: RightNowPage = {
  read_at: "2026-12-22T12:10:20.000Z", as_of: at("14:10"), stale: false, day: "2026-12-22", resets_at: "2026-12-22T22:00:00.000Z",
  verdict: { state: "CAN_START", needed: 2, plans: plans("Anthropic", "OpenAI", "Z.AI"), companies_answering: ["anthropic", "openai", "deepinfra"], companies_not_answering: [] },
  waiting: nobody, running: { now: 9, places: 16 }, line: points(() => 0), companies: [WELL_A, WELL_B, WELL_C, SEARCH], changes: [UPLOAD], actions: [], gates_stopped: 0
};
/** The minutes, from 13:10, at which one more began to wait in the LINE scene. */
const JOINED = [48, 51, 53, 55, 57, 59];
const EARLY = change("12:55", "LIMIT_80", { company: "anthropic", still_answering: ["anthropic", "openai", "deepinfra"], email: "EARLY" });
const REACHED = change("13:42", "LIMIT_REACHED", { company: "anthropic", still_answering: ["openai", "deepinfra"] });
/** What follows if the company of an action answers again: a second company, a first one, or one more than two. */
const ENOUGH: RightNowAction["brings"] = { kind: "ENOUGH", state: "ONLY_JUST", plans: ["free", "premium"] };
const TOO_FEW: RightNowAction["brings"] = { kind: "ONE_TOO_FEW", state: "ONE_COMPANY", plans: [] };
const ONE_MORE: RightNowAction["brings"] = { kind: "ONE_MORE", state: "CAN_START", plans: [] };
const RAISE = (brings: RightNowAction["brings"]) => action("NOW", "RAISE_LIMIT_TODAY", USED_UP, { brings });
const FOR_GOOD = action("NEXT_TIME", "MORE_ROOM_FOR_GOOD", USED_UP, { days_at_limit: 3 });
const WAIT_SLOW = (brings: RightNowAction["brings"]) => action("MAY_FIX_ITSELF", "WAIT_FOR_COMPANY", SLOW, { last_check: SLOW.last_check, brings });
const HALTED: RightNowCompany = { ...WELL_A, status: "GATE_STOPPED", since: at("13:50"), stop_reason: "provider_unreachable",
  ...calls({ yes: [24, 26, 25, 28, 27, 29, 25, 20, 0, 0, 0, 0], no: [0, 0, 0, 0, 0, 0, 0, 5, 6, 4, 3, 5], why: [{ why: "GATE_STOPPED", calls: 18 }, { why: "FAILED", calls: 5 }] }), seconds: { usual: 18, now: null } };
const SILENT: RightNowCompany = { ...STEADY, status: "GATE_SILENT", since: at("14:02"),
  ...calls({ yes: [15, 16, 15, 17, 16, 18, 17, 16, 15, 17, 5, 0], no: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 4], why: [{ why: "FAILED", calls: 10 }] }), seconds: { usual: 14, now: null },
  limit: { ...limit(0, { kind: "UNKNOWN", at: null }), used_percent: null, with_running_percent: null } };
/** One gate with every AI of a plan behind it: two makers, gone together. */
const TWO_MAKERS: RightNowCompany = { ...SILENT, ais: [...SILENT.ais, { model: "example/model-two", maker: "DeepSeek" }] };
const FULL_HOUSE: RightNowCompany = { ...SLOW, status: "FAILING", last_hour: { ...SLOW.last_hour, why: [{ why: "FAILED", calls: 50 }] }, seconds: { usual: 21, now: null },
  last_check: { at: at("14:09"), answered: false, why: "GATE" }, limit: limit(61, { kind: "RUNS_OUT", at: at("20:30") }, { with_running_percent: 97, nearly: true }) };
const SWITCHED_OFF: RightNowCompany = { ...STEADY, company: "nanogpt", ais: [], in_use: false, status: "NOT_IN_USE", ...calls({ yes: NONE, no: NONE, why: [] }), seconds: { usual: null, now: null },
  limit: SILENT.limit };

/** The same companies with nothing counted in some of the hour's bars. */
const without = (uncounted: (bar: number) => boolean): RightNowCompany[] => WELL.companies.map((company) => {
  const kept = (values: readonly number[]) => values.map((value, bar) => uncounted(bar) ? 0 : value);
  return { ...company, ...calls({ yes: kept(company.bars.map((bar) => bar.answered)), no: kept(company.bars.map((bar) => bar.not_answered)), why: company.last_hour.why }) };
});

const SCENES: Readonly<Record<Exclude<RightNowScene, "LOCKED" | "REFUSED">, RightNowPage>> = {
  WELL,
  LINE: {
    ...WELL,
    verdict: { state: "ONE_COMPANY", needed: 2, plans: plans("Z.AI"), companies_answering: ["deepinfra"], companies_not_answering: ["anthropic", "openai"] },
    waiting: { ...nobody, debates: 4, digs: 2, people: 5, oldest_since: at("13:58"), ten_minutes_ago: 1, trend: "GROWING" },
    line: points((minute) => JOINED.filter((joined) => joined <= minute).length), companies: [USED_UP, SLOW, STEADY, SEARCH],
    changes: [UPLOAD, EARLY, REACHED, change("13:56", "STOPPED_ANSWERING", { company: "openai", reason: "TOO_SLOW", still_answering: ["deepinfra"] }),
      change("13:58", "LINE_STARTED", { still_answering: ["deepinfra"] }), change("14:08", "EMAIL_SENT", { email: "TEN_MINUTES", still_answering: ["deepinfra"] })],
    actions: [RAISE(ENOUGH), WAIT_SLOW(ENOUGH), FOR_GOOD]
  },
  NONE: {
    ...WELL,
    verdict: { state: "CANNOT_START", needed: 2, plans: plans(), companies_answering: [], companies_not_answering: ["anthropic", "openai", "deepinfra"] },
    companies: [USED_UP, SLOW, SILENT, SEARCH],
    changes: [UPLOAD, EARLY, REACHED, change("13:56", "STOPPED_ANSWERING", { company: "openai", reason: "TOO_SLOW", still_answering: ["deepinfra"] }),
      change("14:02", "STOPPED_ANSWERING", { company: "deepinfra", reason: "GATE_SILENT" })],
    actions: [RAISE(TOO_FEW), action("NOW", "LOOK_AT_THE_GATE", SILENT, { brings: TOO_FEW }), WAIT_SLOW(TOO_FEW), FOR_GOOD]
  },
  PLANS: {
    ...WELL,
    verdict: {
      state: "ONE_COMPANY", needed: 2, companies_answering: ["openai"], companies_not_answering: ["anthropic", "deepinfra"],
      plans: [{ plan: "free", can_start: false, can_start_with_one: false, makers: ["Z.AI", "DeepSeek"], makers_answering: [] }, plans("OpenAI")[1]!]
    },
    companies: [USED_UP, TWO_MAKERS, WELL_B, SEARCH],
    changes: [UPLOAD, EARLY, REACHED, change("14:02", "STOPPED_ANSWERING", { company: "deepinfra", reason: "GATE_SILENT", still_answering: ["openai"] })],
    actions: [RAISE({ kind: "ENOUGH", state: "ONLY_JUST", plans: ["premium"] }), action("NOW", "LOOK_AT_THE_GATE", TWO_MAKERS, { brings: ENOUGH }), FOR_GOOD]
  },
  NEARLY: {
    ...WELL,
    verdict: { state: "ONLY_JUST", needed: 2, plans: plans("Anthropic", "Z.AI"), companies_answering: ["anthropic", "deepinfra"], companies_not_answering: ["openai"] },
    companies: [FULL_HOUSE, WELL_A, WELL_C, SEARCH],
    changes: [UPLOAD, change("13:56", "STOPPED_ANSWERING", { company: "openai", reason: "FAILING", still_answering: ["anthropic", "deepinfra"] })],
    actions: [action("MAY_FIX_ITSELF", "WAIT_FOR_COMPANY", FULL_HOUSE, { last_check: FULL_HOUSE.last_check, brings: ONE_MORE })]
  },
  UNUSED: { ...WELL, companies: [...WELL.companies, SWITCHED_OFF] },
  LIMIT: {
    ...WELL,
    verdict: { state: "ONLY_JUST", needed: 2, plans: plans("OpenAI", "Z.AI"), companies_answering: ["openai", "deepinfra"], companies_not_answering: ["anthropic"] },
    companies: [USED_UP, WELL_B, STEADY, SEARCH], changes: [UPLOAD, EARLY, REACHED], actions: [RAISE(ONE_MORE), FOR_GOOD]
  },
  SLOW: {
    ...WELL,
    verdict: { state: "ONLY_JUST", needed: 2, plans: plans("Anthropic", "Z.AI"), companies_answering: ["anthropic", "deepinfra"], companies_not_answering: ["openai"] },
    companies: [{ ...WELL_A, limit: limit(86, { kind: "RUNS_OUT", at: at("16:20") }) }, SLOW, WELL_C, SEARCH],
    changes: [UPLOAD, change("13:40", "LIMIT_80", { company: "anthropic", still_answering: ["anthropic", "openai", "deepinfra"], email: "EARLY" }),
      change("13:56", "STOPPED_ANSWERING", { company: "openai", reason: "TOO_SLOW", still_answering: ["anthropic", "deepinfra"] })],
    actions: [WAIT_SLOW(ONE_MORE)]
  },
  STOPPED: {
    ...WELL,
    verdict: { state: "ONLY_JUST", needed: 2, plans: plans("OpenAI", "Z.AI"), companies_answering: ["openai", "deepinfra"], companies_not_answering: ["anthropic"] },
    companies: [HALTED, WELL_B, WELL_C, SEARCH],
    changes: [change("13:35", "UPLOAD"), change("13:50", "GATE_STOPPED", { company: "anthropic", reason: "provider_unreachable", still_answering: ["openai", "deepinfra"] })],
    actions: [action("NOW", "REOPEN_GATE", HALTED, { reason: "provider_unreachable", brings: ONE_MORE })], gates_stopped: 1
  },
  GAP: { ...WELL, companies: without((bar) => bar >= 2 && bar < 5), line: points((minute) => minute >= 10 && minute < 25 ? null : 0), changes: [UPLOAD, change("13:20", "NO_COUNTS", { until: at("13:35") })] },
  OLD: { ...WELL, as_of: at("13:50"), stale: true, verdict: { ...WELL.verdict, state: "UNKNOWN" }, companies: without((bar) => bar >= 8), line: points((minute) => minute >= 40 ? null : 0) }
};

/** What the read answers in this scene: a status and its body. */
export function rightNowAnswer(scene: RightNowScene): Readonly<{ status: number; body: unknown }> {
  if (scene === "LOCKED") return { status: 503, body: { error: "STAFF_ALERT_UNAVAILABLE" } };
  if (scene === "REFUSED") return { status: 403, body: { error: "STAFF_REQUEST_REFUSED" } };
  return { status: 200, body: SCENES[scene] };
}
export const rightNowPage = (scene: Exclude<RightNowScene, "LOCKED" | "REFUSED">): RightNowPage => SCENES[scene];
