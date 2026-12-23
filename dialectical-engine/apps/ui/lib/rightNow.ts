import type { RightNowAction, RightNowChange, RightNowCompany, RightNowPage } from "@debateai/contract";

type Bar = RightNowCompany["bars"][number];
export type LinePoint = RightNowPage["line"]["points"][number];

/*
 * The rules the Team page's "Right now" tab reads its facts by: what its headline is, what the team can do and in which
 * order, which moments the line's graph marks, and the graphs' scales. Pure functions, so each can be tried on its own; the
 * words are in components/staff/rightNowWords.ts and the drawing in RightNowPanel.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ms = (at: string): number => Date.parse(at);

/**
 * A gate that is silent because the site no longer uses it: its settings still name it, no call went to it within the hour, and
 * no plan misses anything through it. Every AI company of every plan either answers, or is one that another gate serves and
 * this one never did. In doubt the gate counts as used, so that a fault is never taken for a gate out of use.
 */
export function isUnused(page: RightNowPage, company: RightNowCompany): boolean {
  if (company.kind !== "AI" || company.status !== "GATE_SILENT" || page.verdict.plans.length === 0) return false;
  if (company.last_hour.answered + company.last_hour.not_answered > 0) return false;
  const serves = (one: RightNowCompany, maker: string): boolean => one.ais.some((ai) => ai.maker === maker);
  return page.verdict.plans.every((plan) => plan.makers.every((maker) => plan.makers_answering.includes(maker)
    || (!serves(company, maker) && page.companies.some((other) => serves(other, maker)))));
}
/** Does not answer now. A company with too few calls to tell counts as able to answer: nothing says that it would not. */
export const isFailing = (page: RightNowPage, company: RightNowCompany): boolean =>
  company.status !== "ANSWERING" && company.status !== "NO_CALLS" && !isUnused(page, company);
export const failing = (page: RightNowPage): readonly RightNowCompany[] => page.companies.filter((company) => isFailing(page, company));
export const waitingCount = (page: RightNowPage): number => page.waiting.debates + page.waiting.digs;

/**
 * UNKNOWN: the counts are too old, or say too little. BLOCKED: no new debate can start. PARTLY: those of one plan cannot.
 * WAITING: every plan can start, yet somebody waits for AIs. WEAKER: something does not answer, and debates still start.
 * That one more failure would stop a plan (ONLY_JUST) is no warning by itself while everything answers: with few companies
 * it is so on every good day. Whether debates can start is the server's to say, in `state` and in each plan's `can_start`:
 * nothing here counts companies to decide it. A state that has no headline here is not known, never taken for a good one.
 */
export type Verdict = "UNKNOWN" | "BLOCKED" | "PARTLY" | "WAITING" | "WEAKER" | "WELL";
export function verdictOf(page: RightNowPage): Verdict {
  if (page.stale) return "UNKNOWN";
  const { state } = page.verdict;
  switch (state) {
    case "CANNOT_START": return "BLOCKED";
    case "ONLY_JUST": case "CAN_START": break;
    case "UNKNOWN": return "UNKNOWN";
    default: state satisfies never; return "UNKNOWN";
  }
  if (page.verdict.plans.some((plan) => !plan.can_start)) return "PARTLY";
  if (waitingCount(page) > 0) return "WAITING";
  return failing(page).length > 0 ? "WEAKER" : "WELL";
}

/** The makers that answer in any plan, each once. */
export const makersAnswering = (page: RightNowPage): readonly string[] => [...new Set(page.verdict.plans.flatMap((plan) => plan.makers_answering))];

/**
 * What it brings when this company answers again. SEARCH: web searches. ENOUGH: a plan that cannot start now can again.
 * ONE_TOO_FEW: still not enough for any plan. ONE_MORE: debates start without it.
 */
export type Brings = "SEARCH" | "ENOUGH" | "ONE_TOO_FEW" | "ONE_MORE";
export function bringsOf(page: RightNowPage, company: RightNowCompany): Brings {
  if (company.kind === "WEB_SEARCH") return "SEARCH";
  const blocked = page.verdict.plans.filter((plan) => !plan.can_start);
  if (blocked.length === 0) return "ONE_MORE";
  const makers = company.ais.map((ai) => ai.maker);
  const enough = blocked.some((plan) => new Set([...plan.makers_answering, ...makers.filter((maker) => plan.makers.includes(maker))]).size >= page.verdict.needed);
  return enough ? "ENOUGH" : page.verdict.state === "CANNOT_START" ? "ONE_TOO_FEW" : "ONE_MORE";
}

/** What the team can do. The page SAYS it; nothing here is a button. The first six kinds are the server's own. */
export type HintKind = RightNowAction["kind"] | "LOOK_AT_UPLOAD" | "WAIT_FOR_NEW_DAY" | "LINE_STARTS" | "RAISE_BEFORE";
export type HintWhen = "NOW" | "LOOK" | "SELF" | "AHEAD" | "NEXT";
export type Hint = Readonly<{
  kind: HintKind;
  when: HintWhen;
  company: RightNowCompany | null;
  brings?: Brings;
  /** The gate's code, or the status, that the server gives as the reason. */
  reason?: string | null;
  lastCheck?: RightNowAction["last_check"];
  days?: number;
  /** When the thing it speaks of happened, or will. */
  at?: string;
  /** Companies at their limit, whose limit starts again by itself: said once, with the first thing that may fix itself. */
  newDayFor?: readonly RightNowCompany[];
}>;
const WHEN: Readonly<Record<RightNowAction["when"], HintWhen>> = { NOW: "NOW", MAY_FIX_ITSELF: "SELF", NEXT_TIME: "NEXT" };

/**
 * The hints in the page's order. The server's actions keep the order it gives them; the page adds what its other facts say:
 *   NOW     the server's (reopen, raise today's limit, look at a stop or at a gate);
 *   LOOK    the last upload, when it went live within the hour and something is wrong;
 *   SELF    the server's (wait for a company), with the new day for every company at its limit; the new day alone when there is
 *           no company to wait for; the line itself when every plan can start and somebody still waits;
 *   AHEAD   a company past the early mark whose limit will not last the day;
 *   NEXT    the server's (more room for good).
 * While the counts are too old there are none: they would speak of a moment that has passed. A gate out of use has none either.
 */
export function hintsOf(page: RightNowPage): readonly Hint[] {
  const verdict = verdictOf(page);
  if (verdict === "UNKNOWN") return [];
  const own = page.actions.flatMap((action): Hint[] => {
    const company = page.companies.find((each) => each.company === action.company);
    return company === undefined || isUnused(page, company) ? [] : [{ kind: action.kind, when: WHEN[action.when], company, reason: action.reason, lastCheck: action.last_check,
      ...(action.days_at_limit === null ? {} : { days: action.days_at_limit }), ...(action.when === "NOW" ? { brings: bringsOf(page, company) } : {}) }];
  });
  const of = (when: HintWhen) => own.filter((hint) => hint.when === when);

  const upload = [...page.changes].reverse().find((change) => change.kind === "UPLOAD");
  const look: Hint[] = upload !== undefined && ms(page.read_at) - ms(upload.at) <= HOUR && verdict !== "WELL"
    ? [{ kind: "LOOK_AT_UPLOAD", when: "LOOK", company: null, at: upload.at }] : [];

  const used = page.companies.filter((company) => company.status === "AT_LIMIT");
  const self = of("SELF");
  if (used.length > 0) {
    if (self.length > 0) self[0] = { ...self[0]!, newDayFor: used };
    else self.push({ kind: "WAIT_FOR_NEW_DAY", when: "SELF", company: null, newDayFor: used });
  }
  if (verdict === "WAITING") self.push({ kind: "LINE_STARTS", when: "SELF", company: null });

  const ahead = page.companies.flatMap((company): Hint[] => {
    const { used_percent, early_percent, at_limit, forecast } = company.limit;
    return !at_limit && used_percent !== null && used_percent >= early_percent && forecast.kind === "RUNS_OUT" && forecast.at !== null
      ? [{ kind: "RAISE_BEFORE", when: "AHEAD", company, at: forecast.at }] : [];
  });
  return [...of("NOW"), ...look, ...self, ...ahead, ...of("NEXT")];
}

/**
 * Since when an answering company has carried more calls because another stopped answering: the first time another company's
 * AIs went, when this one's five minutes held at least a quarter more calls after it than before. Null otherwise. The bar in
 * which it happened counts for neither side, and each side needs two bars, so one busy bar is not a change.
 */
export function carriesMoreSince(page: RightNowPage, company: RightNowCompany): string | null {
  if (company.kind === "WEB_SEARCH" || company.status !== "ANSWERING") return null;
  const first = failing(page).filter((other) => other.kind === "AI" && other.since !== null).map((other) => other.since!).sort((a, b) => ms(a) - ms(b))[0];
  if (first === undefined) return null;
  const mean = (bars: readonly Bar[]): number | null => bars.length < 2 ? null
    : bars.reduce((sum, bar) => sum + bar.answered + bar.not_answered, 0) / bars.length;
  const counted = company.bars.filter((bar) => !isUncounted(page, bar));
  const before = mean(counted.filter((bar) => ms(bar.from) + 5 * MINUTE <= ms(first)));
  const after = mean(counted.filter((bar) => ms(bar.from) >= ms(first)));
  return before !== null && after !== null && before > 0 && after >= before * 1.25 ? first : null;
}

/** "As usual": within a quarter of the usual time either way. */
export const asUsual = (usual: number, now: number): boolean => now <= usual * 1.25 && now >= usual * 0.75;

/** The stretches in which nothing was counted: from the first missing minute to the next counted one. */
export function gapsOf(points: readonly LinePoint[]): readonly Readonly<{ from: string; to: string }>[] {
  const gaps: { from: string; to: string }[] = [];
  let from: string | null = null;
  for (const point of points) {
    if (point.waiting === null) from ??= point.at;
    else if (from !== null) { gaps.push({ from, to: point.at }); from = null; }
  }
  if (from !== null) gaps.push({ from, to: points[points.length - 1]!.at });
  return gaps;
}

/** A five-minute bar in none of whose minutes anything was counted: it is not "no calls", nobody knows. */
export function isUncounted(page: RightNowPage, bar: Bar): boolean {
  if (bar.answered + bar.not_answered > 0) return false;
  const inside = page.line.points.filter((point) => ms(point.at) >= ms(bar.from) && ms(point.at) < ms(bar.from) + 5 * MINUTE);
  return inside.length > 0 && inside.every((point) => point.waiting === null);
}

/** The changes the line's graph marks with a number: those inside its hour that may say why the line moves, the newest six. */
const UNMARKED: ReadonlySet<RightNowChange["kind"]> = new Set(["LINE_STARTED", "LINE_EMPTY", "NO_COUNTS"]);
const MARKS_AT_MOST = 6;
export function marksOf(page: RightNowPage): ReadonlyMap<RightNowChange, number> {
  const inside = page.changes.filter((change) => !UNMARKED.has(change.kind) && ms(change.at) >= ms(page.line.from) && ms(change.at) <= ms(page.line.to));
  return new Map(inside.slice(-MARKS_AT_MOST).map((change, index) => [change, index + 1]));
}

/** The line as numbers without losing any: every tenth minute, the last one, and each minute at which the number changed. */
export function lineRows(points: readonly LinePoint[]): readonly LinePoint[] {
  return points.filter((point, index) => index % 10 === 0 || index === points.length - 1 || point.waiting !== points[index - 1]!.waiting);
}

/** The round steps a scale may take, smallest first: 1, 2, 5, 10, 20, 50 and so on. */
const roundStep = (nth: number): number => (nth % 3 === 0 ? 1 : nth % 3 === 1 ? 2 : 5) * 10 ** Math.floor(nth / 3);
/** The marks up the side of the line's graph: whole numbers from 0, at most five of them, with room above the largest value. */
export function lineTicks(largest: number): readonly number[] {
  for (let nth = 0; ; nth++) {
    const step = roundStep(nth);
    const top = Math.floor(largest / step) + 1;
    if (top <= 4) return Array.from({ length: top + 1 }, (_, index) => index * step);
  }
}
/** Three marks for the companies' bars, one scale for all of them: 0, a half and the top. */
export function barTicks(companies: readonly RightNowCompany[]): readonly [number, number, number] {
  const largest = Math.max(0, ...companies.flatMap((company) => company.bars.map((bar) => bar.answered + bar.not_answered)));
  for (let nth = 0; ; nth++) {
    const step = roundStep(nth);
    if (largest <= 2 * step) return [0, step, 2 * step];
    // Between 10 and 20 there is also 15, so the bars do not shrink to half their room.
    if (nth % 3 === 0 && step > 1 && largest <= 3 * step) return [0, 1.5 * step, 3 * step];
  }
}
