import {
  RIGHT_NOW_LIMITS, RightNowPageSchema, type GateName, type RightNowAction, type RightNowChange, type RightNowCompany,
  type RightNowMailKind, type RightNowNotAnswered, type RightNowPage, type RightNowStatus
} from "@debateai/contract";
import type { RightNowFacts, RightNowReadGate } from "@debateai/db";
import { exhaustive } from "@debateai/kernel";

/**
 * "What is going on right now", made from the counts of each minute (migration 0282): the page the team reads and the facts the alarm
 * emails print come from the same functions here, so they can never tell two stories. Nothing here asks a gate, a company or a clock: the
 * counts and the moment are handed in.
 */
const MINUTE = 60_000;
/** Counts older than this are said to be old, and no verdict is drawn from them. */
export const RIGHT_NOW_STALE_MS = 3 * MINUTE;
/** The web search's gate: it serves no AI and seats nobody in a debate. */
export const WEB_SEARCH_GATE: GateName = "perplexity";
/** A gate in one of these can take a debate's call as far as we know. */
const ABLE: ReadonlySet<string> = new Set<RightNowStatus>(["ANSWERING", "NO_CALLS"]);
/** The company's own trouble, or the gate's silence: reasons to say it stopped answering. */
const TROUBLE: ReadonlySet<string> = new Set<RightNowStatus>(["TOO_SLOW", "BUSY", "FAILING", "GATE_SILENT", "GATE_CLOSED"]);
export const ableToAnswer = (status: string): boolean => ABLE.has(status);

/** What the page must know beside the counts: the order of the gates, each AI's maker and gate, and each plan's AIs. */
export type RightNowLineUp = Readonly<{
  gates: readonly GateName[];
  modelOf: (model: string) => Readonly<{ maker: string; gate: GateName }> | undefined;
  plans: readonly Readonly<{ plan: "free" | "premium"; models: readonly string[] }>[];
}>;

const iso = (value: string | number | Date): string => new Date(value).toISOString();
const isoOrNull = (value: string | null): string | null => value === null ? null : iso(value);
const ms = (value: string): number => new Date(value).getTime();
/** To the nearest five minutes: a pace is an estimate, and must not read as a promise. */
const toFiveMinutes = (at: number): number => Math.round(at / (5 * MINUTE)) * 5 * MINUTE;

/**
 * When a gate's day is used up, at the pace of the last hour: the same straight line on, through what the calls that have ended used. It
 * needs ten minutes of counts of the gate's present day. A share that did not grow, or that would reach the end only after the day starts
 * again, lasts the day; one that fell (the limit was raised, or a fresh process knows less of the running calls) tells no pace.
 */
export function limitForecastOf(input: Readonly<{
  usedShare: number | null; atLimit: boolean; hourAgo: Readonly<{ at: string; used_share: number }> | null; asOf: number; resetsAt: number;
}>): RightNowCompany["limit"]["forecast"] {
  if (input.atLimit) return { kind: "USED_UP", at: null };
  if (input.usedShare === null || input.hourAgo === null || input.asOf - ms(input.hourAgo.at) < 10 * MINUTE) return { kind: "UNKNOWN", at: null };
  const grew = input.usedShare - input.hourAgo.used_share;
  if (grew < 0) return { kind: "UNKNOWN", at: null };
  if (grew === 0) return { kind: "LASTS_THE_DAY", at: null };
  const at = input.asOf + (10_000 - input.usedShare) * (input.asOf - ms(input.hourAgo.at)) / grew;
  return at >= input.resetsAt ? { kind: "LASTS_THE_DAY", at: null } : { kind: "RUNS_OUT", at: iso(toFiveMinutes(at)) };
}

const lastCheckOf = (gate: RightNowReadGate): RightNowCompany["last_check"] =>
  gate.check_at === null || gate.check_answered === null ? null
    : { at: iso(gate.check_at), answered: gate.check_answered, why: gate.check_why as never };

const percentOf = (gate: RightNowReadGate, share: number | null): number | null => gate.at_limit ? 100 : share === null ? null : Math.floor(share / 100);

/** The calls of a stretch of time: answered, not answered, and why not, the most frequent reason first. */
export function callsOf(facts: RightNowFacts, gate: string, from: number, to: number): RightNowCompany["last_hour"] {
  const why = new Map<RightNowNotAnswered, number>();
  let answered = 0;
  const add = (reason: RightNowNotAnswered, calls: number): void => { if (calls > 0) why.set(reason, (why.get(reason) ?? 0) + calls); };
  for (const row of facts.calls) {
    if (row.gate !== gate || ms(row.minute) < from || ms(row.minute) >= to) continue;
    answered += row.answered;
    add("TOO_SLOW", row.timed_out);
    add("BUSY", row.refused);
    // The call record does not tell a used-up day or a stopped gate from the company's own failure; the gate's state in that minute does.
    add(row.gate_said ?? "FAILED", row.failed);
  }
  const reasons = [...why].map(([reason, calls]) => ({ why: reason, calls })).sort((a, b) => b.calls - a.calls);
  return { answered, not_answered: reasons.reduce((sum, reason) => sum + reason.calls, 0), why: reasons };
}

/**
 * Whether any plan offered now has an AI behind this gate, by the site's settings. One that has none may still be named in them, as a gate
 * that was switched off is. Every debate searches the web, whatever its plan.
 */
export function gateInUse(lineUp: RightNowLineUp, gate: string): boolean {
  return gate === WEB_SEARCH_GATE || lineUp.plans.some(({ models }) => models.some((model) => lineUp.modelOf(model)?.gate === gate));
}

/** What changed from `from` on, oldest first. */
export function rightNowChangesOf(facts: RightNowFacts, gates: readonly GateName[], from: number): RightNowChange[] {
  const changes: RightNowChange[] = [];
  const known = new Set<string>(gates);
  const status = new Map<string, string>();
  /** The gates that stopped answering and were not seen to answer since, quiet minutes in between included. */
  const troubled = new Set<string>();
  const steps = facts.gate_changes.filter((change) => known.has(change.gate));
  let next = 0;
  /** The AI companies that answer once every change up to and including `at` has happened. */
  const answeringAt = (at: number): GateName[] => {
    while (next < steps.length && ms(steps[next]!.minute) <= at) { status.set(steps[next]!.gate, steps[next]!.status); next += 1; }
    return gates.filter((gate) => gate !== WEB_SEARCH_GATE && ableToAnswer(status.get(gate) ?? ""));
  };
  type Draft = Readonly<{ at: number; kind: RightNowChange["kind"]; company?: string; reason?: string | null; email?: RightNowMailKind | null; until?: number }>;
  const drafts: Draft[] = [];
  const before = new Map<string, string>();
  for (const step of steps) {
    const was = before.get(step.gate);
    before.set(step.gate, step.status);
    if (step.first) { if (TROUBLE.has(step.status)) troubled.add(step.gate); continue; }
    const at = ms(step.minute);
    const add = (kind: Draft["kind"], reason: string | null = null): void => { drafts.push({ at, kind, company: step.gate, reason }); };
    if (was === "GATE_STOPPED" && step.status !== "GATE_STOPPED") add("GATE_REOPENED");
    if (was === "AT_LIMIT" && step.status !== "AT_LIMIT") add("LIMIT_ROOM_AGAIN");
    if (step.status === "GATE_STOPPED") add("GATE_STOPPED", step.stop_reason);
    else if (step.status === "AT_LIMIT") { if (was !== "AT_LIMIT") add("LIMIT_REACHED"); }
    else if (TROUBLE.has(step.status)) { if (!TROUBLE.has(was ?? "")) add("STOPPED_ANSWERING", step.status); }
    else if (step.status === "ANSWERING" && troubled.has(step.gate)) add("ANSWERING_AGAIN");
    if (TROUBLE.has(step.status)) troubled.add(step.gate);
    else if (step.status !== "NO_CALLS") troubled.delete(step.gate);
  }
  for (const gate of facts.gates) {
    // A gate that jumped straight to its limit has one change to tell, not two.
    if (!known.has(gate.gate) || gate.passed_80_at === null || gate.passed_80_at === gate.reached_at) continue;
    const mailed = facts.mails.some((mail) => mail.kind === "EARLY" && mail.gate === gate.gate && ms(mail.at) >= ms(facts.day_start));
    drafts.push({ at: ms(gate.passed_80_at), kind: "LIMIT_80", company: gate.gate, email: mailed ? "EARLY" : null });
  }
  for (const change of facts.line_changes) {
    const at = ms(change.minute), last = ms(change.before);
    if (at - last >= 3 * MINUTE) drafts.push({ at: last + MINUTE, kind: "NO_COUNTS", until: at });
    if (change.release_changed) drafts.push({ at, kind: "UPLOAD" });
    if (change.waits_changed) drafts.push({ at, kind: change.waits ? "LINE_STARTED" : "LINE_EMPTY" });
  }
  for (const mail of facts.mails) if (mail.kind !== "EARLY") drafts.push({ at: ms(mail.at), kind: "EMAIL_SENT", email: mail.kind as RightNowMailKind });
  drafts.sort((a, b) => a.at - b.at);
  for (const draft of drafts) {
    const still = answeringAt(draft.at);
    if (draft.at < from) continue;
    changes.push({ at: iso(draft.at), kind: draft.kind, company: (draft.company ?? null) as GateName | null, reason: draft.reason ?? null,
      still_answering: draft.kind === "UPLOAD" || draft.kind === "NO_COUNTS" ? [] : still, email: draft.email ?? null,
      until: draft.until === undefined ? null : iso(draft.until) });
  }
  return changes;
}

/** The makers of `models` that `able` says can answer. One gate may serve several makers, and a debate counts makers. */
function makersOf(lineUp: RightNowLineUp, models: readonly string[], able: (gate: GateName, model: string) => boolean): string[] {
  return [...new Set(models.flatMap((model) => {
    const row = lineUp.modelOf(model);
    return row !== undefined && able(row.gate, model) ? [row.maker] : [];
  }))];
}

/** The plans whose debates could start if exactly these gates answered. */
export function plansThatStart(facts: RightNowFacts, lineUp: RightNowLineUp, answering: ReadonlySet<GateName>): ("free" | "premium")[] {
  const serves = (gate: GateName, model: string): boolean =>
    answering.has(gate) && facts.gates.some((row) => row.gate === gate && row.models.includes(model));
  return lineUp.plans.filter(({ models }) => makersOf(lineUp, models, serves).length >= RIGHT_NOW_LIMITS.makersNeeded).map(({ plan }) => plan);
}

/**
 * The plans no debate of which can start with two makers, if exactly these gates answered, while one maker does answer: the site offers
 * the person to start with that one, or to wait for the others.
 */
export function plansThatStartWithOne(facts: RightNowFacts, lineUp: RightNowLineUp, answering: ReadonlySet<GateName>): ("free" | "premium")[] {
  const serves = (gate: GateName, model: string): boolean =>
    answering.has(gate) && facts.gates.some((row) => row.gate === gate && row.models.includes(model));
  return lineUp.plans.filter(({ models }) => makersOf(lineUp, models, serves).length === 1).map(({ plan }) => plan);
}

function verdictOf(facts: RightNowFacts, lineUp: RightNowLineUp, stale: boolean): RightNowPage["verdict"] {
  const gates = new Map(facts.gates.filter((gate) => gateInUse(lineUp, gate.gate)).map((gate) => [gate.gate, gate]));
  const ai = lineUp.gates.filter((gate) => gate !== WEB_SEARCH_GATE && gates.has(gate));
  const answering = ai.filter((gate) => ableToAnswer(gates.get(gate)!.status));
  const start = new Set(plansThatStart(facts, lineUp, new Set(answering))), withOne = new Set(plansThatStartWithOne(facts, lineUp, new Set(answering)));
  const plans = lineUp.plans.map(({ plan, models }) => ({
    plan, can_start: start.has(plan), can_start_with_one: withOne.has(plan), makers: makersOf(lineUp, models, () => true),
    makers_answering: makersOf(lineUp, models, (gate, model) => answering.includes(gate) && gates.get(gate)!.models.includes(model))
  }));
  /** One more company that fails would stop a plan. */
  const narrow = answering.some((lost) => plansThatStart(facts, lineUp, new Set(answering.filter((gate) => gate !== lost))).length < plans.length);
  const state = stale || plans.length === 0 ? "UNKNOWN" : start.size === 0 ? (withOne.size > 0 ? "ONE_COMPANY" : "CANNOT_START") : start.size < plans.length || narrow ? "ONLY_JUST" : "CAN_START";
  return { state, needed: RIGHT_NOW_LIMITS.makersNeeded, plans, companies_answering: answering, companies_not_answering: ai.filter((gate) => !answering.includes(gate)) };
}

export function rightNowCompanyOf(facts: RightNowFacts, gate: RightNowReadGate, lineUp: RightNowLineUp, asOf: number, resetsAt: number): RightNowCompany {
  const from = asOf - 60 * MINUTE;
  return {
    company: gate.gate as GateName,
    kind: gate.gate === WEB_SEARCH_GATE ? "WEB_SEARCH" : "AI",
    ais: gate.gate === WEB_SEARCH_GATE ? [] : gate.models.flatMap((model) => {
      const row = lineUp.modelOf(model);
      return row === undefined ? [] : [{ model, maker: row.maker }];
    }),
    in_use: gateInUse(lineUp, gate.gate),
    status: gateInUse(lineUp, gate.gate) ? gate.status as RightNowStatus : "NOT_IN_USE",
    since: isoOrNull(gate.status_since),
    stop_reason: gate.stop_reason,
    bars: Array.from({ length: 12 }, (_, index) => {
      const start = from + index * 5 * MINUTE;
      const { answered, not_answered } = callsOf(facts, gate.gate, start, start + 5 * MINUTE);
      return { from: iso(start), answered, not_answered };
    }),
    last_hour: callsOf(facts, gate.gate, from, asOf),
    seconds: { usual: gate.usual_seconds, now: gate.now_seconds },
    last_check: lastCheckOf(gate),
    limit: {
      used_percent: percentOf(gate, gate.used_share), with_running_percent: percentOf(gate, gate.held_share),
      at_limit: gate.at_limit, nearly: gate.near_limit,
      reached_at: gate.at_limit ? isoOrNull(gate.reached_at) : null, early_percent: RIGHT_NOW_LIMITS.earlyPercent,
      forecast: limitForecastOf({ usedShare: gate.used_share, atLimit: gate.at_limit, hourAgo: gate.hour_ago, asOf, resetsAt }),
      days_at_limit: gate.days_at_limit
    }
  };
}

/** What follows if this company alone answers again: the same verdict, drawn from the same counts with that one changed. */
function bringsOf(facts: RightNowFacts, lineUp: RightNowLineUp, now: RightNowPage["verdict"], company: RightNowCompany): RightNowAction["brings"] {
  if (now.state === "UNKNOWN") return null;
  if (company.kind === "WEB_SEARCH") return { kind: "SEARCH", state: now.state, plans: [] };
  // A gate that never said which AIs it serves is taken to serve the plans' own.
  const itsModels = lineUp.plans.flatMap(({ models }) => models.filter((model) => lineUp.modelOf(model)?.gate === company.company));
  const then = verdictOf({ ...facts, gates: facts.gates.map((gate) => gate.gate !== company.company ? gate
    : { ...gate, status: "ANSWERING", models: gate.models.length === 0 ? itsModels : gate.models }) }, lineUp, false);
  const plans = then.plans.filter((plan, index) => plan.can_start && !now.plans[index]!.can_start).map(({ plan }) => plan);
  return { kind: plans.length > 0 ? "ENOUGH" : now.plans.some((plan) => plan.can_start) ? "ONE_MORE" : "ONE_TOO_FEW", state: then.state, plans };
}

/** What the team can do, in the order to do it: facts only, the page has the words. */
export function rightNowActionsOf(companies: readonly RightNowCompany[], mayReopen: (company: GateName) => boolean, brings: (company: RightNowCompany) => RightNowAction["brings"]): RightNowAction[] {
  const act = (company: RightNowCompany, when: RightNowAction["when"], kind: RightNowAction["kind"], more: Partial<RightNowAction> = {}): RightNowAction =>
    ({ when, kind, company: company.company, reason: company.stop_reason ?? company.status, last_check: null, days_at_limit: null,
      brings: when === "NEXT_TIME" ? null : brings(company), ...more });
  const now = companies.flatMap((company): RightNowAction[] => {
    switch (company.status) {
      case "AT_LIMIT": return [act(company, "NOW", "RAISE_LIMIT_TODAY")];
      case "GATE_STOPPED": return [act(company, "NOW", mayReopen(company.company) ? "REOPEN_GATE" : "LOOK_AT_THE_STOP")];
      case "GATE_SILENT": case "GATE_CLOSED": return [act(company, "NOW", "LOOK_AT_THE_GATE")];
      case "ANSWERING": case "NO_CALLS": case "TOO_SLOW": case "BUSY": case "FAILING": case "NOT_IN_USE": return [];
      default: return exhaustive(company.status);
    }
  });
  const later = companies.filter((company) => company.status === "TOO_SLOW" || company.status === "BUSY" || company.status === "FAILING")
    .map((company) => act(company, "MAY_FIX_ITSELF", "WAIT_FOR_COMPANY", { last_check: company.last_check }));
  // Once is an unusual day; twice in a week is a limit that is too small.
  const forGood = companies.filter((company) => company.status !== "NOT_IN_USE" && company.limit.days_at_limit >= 2)
    .map((company) => act(company, "NEXT_TIME", "MORE_ROOM_FOR_GOOD", { reason: "AT_LIMIT", days_at_limit: company.limit.days_at_limit }));
  return [...now, ...later, ...forGood];
}

export function rightNowPageOf(facts: RightNowFacts, lineUp: RightNowLineUp, now: Date, resetsAt: Date): RightNowPage {
  const asOf = facts.as_of === null ? Math.floor(now.getTime() / MINUTE) * MINUTE : ms(facts.as_of);
  const stale = facts.as_of === null || now.getTime() - asOf > RIGHT_NOW_STALE_MS;
  const waitingAt = new Map(facts.line.map((point) => [ms(point.minute), point.waiting]));
  const points = Array.from({ length: 61 }, (_, index) => {
    const at = asOf - (60 - index) * MINUTE;
    return { at: iso(at), waiting: waitingAt.get(at) ?? null };
  });
  const forAis = facts.waiting.find((row) => row.reason === "AIS") ?? { debates: 0, digs: 0, people: 0, oldest_seconds: null };
  const others = facts.waiting.filter((row) => row.reason !== "AIS");
  const total = forAis.debates + forAis.digs;
  const earlier = points[50]!.waiting;
  const order = (gate: string): number => lineUp.gates.indexOf(gate as GateName);
  // The companies that do not answer first, the web search after the AIs, and last a gate that is not in use.
  const companies = facts.gates.filter((gate) => order(gate.gate) >= 0)
    .map((gate) => rightNowCompanyOf(facts, gate, lineUp, asOf, resetsAt.getTime()))
    .sort((a, b) => Number(a.status === "NOT_IN_USE") - Number(b.status === "NOT_IN_USE") || Number(a.kind === "WEB_SEARCH") - Number(b.kind === "WEB_SEARCH")
      || Number(ableToAnswer(a.status)) - Number(ableToAnswer(b.status)) || order(a.company) - order(b.company));
  const verdict = verdictOf(facts, lineUp, stale);
  const reopenable = new Set(facts.gates.filter((gate) => gate.may_reopen).map((gate) => gate.gate));
  return RightNowPageSchema.parse({
    read_at: iso(now), as_of: isoOrNull(facts.as_of), stale, day: facts.day, resets_at: iso(resetsAt),
    verdict: verdict,
    waiting: {
      debates: forAis.debates, digs: forAis.digs, people: forAis.people,
      oldest_since: total === 0 || forAis.oldest_seconds === null ? null : iso(asOf - forAis.oldest_seconds * 1000),
      ten_minutes_ago: earlier,
      trend: total === 0 ? "EMPTY" : earlier === null || earlier === total ? "STEADY" : earlier < total ? "GROWING" : "SHRINKING",
      for_other_reasons: { debates: others.reduce((sum, row) => sum + row.debates, 0), digs: others.reduce((sum, row) => sum + row.digs, 0) }
    },
    running: facts.minute === null || facts.minute.running === null || facts.minute.places === null ? null : { now: facts.minute.running, places: facts.minute.places },
    line: { from: points[0]!.at, to: points[60]!.at, points },
    companies,
    changes: rightNowChangesOf(facts, lineUp.gates.filter((gate) => gateInUse(lineUp, gate)), ms(facts.day_start)).slice(-100),
    actions: rightNowActionsOf(companies, (company) => reopenable.has(company), (company) => bringsOf(facts, lineUp, verdict, company)).slice(0, 20),
    gates_stopped: companies.filter((company) => company.status === "GATE_STOPPED").length
  });
}
