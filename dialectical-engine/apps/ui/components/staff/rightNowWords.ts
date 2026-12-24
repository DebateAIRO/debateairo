import { dateLocale, formatDate, formatNumber, t, tPlural, type MessageCatalog } from "../../lib/i18n/translate.js";
import { CLOCK_24H } from "../../lib/v4/clock.js";
import { RIGHT_NOW_LIMITS, type RightNowChange, type RightNowCompany, type RightNowPage } from "@debateai/contract";
import { asUsual, carriesMoreSince, gapsOf, isFailing, makersAnswering, verdictOf, waitingCount, type Hint, type LinePoint } from "../../lib/rightNow.js";
import { gateName, haltWhy } from "./gateWords.js";

/*
 * The sentences of the Team page's "Right now" tab, built from its facts. The words themselves are in the staff catalogue.
 * Every time is written in Bucharest time, where the limits' day begins and ends, whatever the reader's own time zone is.
 */
export const RIGHT_NOW = "staff.rightNow";
const K = RIGHT_NOW;
const BUCHAREST = "Europe/Bucharest";
const MINUTE = 60_000;

/** A sentence that names one company, which the page writes in bold: its key, the name and its other values. */
export type Named = Readonly<{ key: string; company?: string; vars?: Readonly<Record<string, string | number>> }>;

export function rightNowWords(catalog: MessageCatalog, locale: string) {
  const say = (key: string, vars?: Readonly<Record<string, string | number>>): string => t(catalog, `${K}.${key}`, vars);
  const many = (key: string, count: number, vars?: Readonly<Record<string, string | number>>): string => tPlural(catalog, `${K}.${key}`, count, locale, vars);
  const clock = (at: string): string => formatDate(locale, at, { ...CLOCK_24H, timeZone: BUCHAREST });
  const percent = (whole: number): string => formatNumber(locale, whole / 100, { style: "percent" });
  const list = (items: readonly string[]): string => new Intl.ListFormat(dateLocale(locale), { type: "conjunction" }).format(items);
  const name = (company: RightNowCompany["company"]): string => gateName(catalog, company);

  /** "12 min", "2 h", "9 h 50 min". */
  function span(minutes: number): string {
    const whole = Math.max(0, minutes);
    const hours = Math.floor(whole / 60);
    if (hours === 0) return say("wait.minutes", { minutes: whole });
    return whole % 60 === 0 ? say("wait.hours", { hours }) : say("wait.hoursMinutes", { hours, minutes: whole % 60 });
  }
  const waited = (page: RightNowPage, since: string): string => span(Math.floor((Date.parse(page.read_at) - Date.parse(since)) / MINUTE));
  /**
   * How long until the limits start again. Just after 00:00 the newest counts are still the day before's, and so is the reset
   * they speak of, which has just passed: the wait then runs from those counts, as every other number of the page does.
   */
  const untilReset = ({ as_of, read_at, resets_at }: RightNowPage): string =>
    span(Math.ceil((Date.parse(resets_at) - Date.parse(as_of !== null && Date.parse(read_at) >= Date.parse(resets_at) ? as_of : read_at)) / MINUTE));

  /** "4 debates and 2 digs", "1 debate"; a kind with none is left out. */
  function kinds({ debates, digs }: Readonly<{ debates: number; digs: number }>): string {
    if (digs === 0) return many("debates", debates);
    if (debates === 0) return many("digs", digs);
    return say("both", { debates: many("debates", debates), digs: many("digs", digs) });
  }

  /** Of the plans that cannot start, each can with one company, if its person chooses so. The server says which can. */
  const canStartWithOne = (page: RightNowPage): boolean => page.verdict.plans.every((plan) => plan.can_start || plan.can_start_with_one);
  const planNames = (plans: readonly RightNowPage["verdict"]["plans"][number]["plan"][]): string => list(plans.map((plan) => t(catalog, `staff.aiCost.plan.${plan}`)));
  /** One company left, in some plans only: the plans that cannot start at all, and those that can start with one, by name. Null when all plans are alike. */
  function apart(page: RightNowPage): Readonly<{ none: string; one: string }> | null {
    if (verdictOf(page) !== "ONE_COMPANY" || canStartWithOne(page)) return null;
    const named = (withOne: boolean) => planNames(page.verdict.plans.filter((plan) => plan.can_start_with_one === withOne).map(({ plan }) => plan));
    return { none: named(false), one: named(true) };
  }
  function tag(page: RightNowPage): string {
    const verdict = verdictOf(page), plans = apart(page);
    if (plans !== null) return say("oneCompany.apart.tag", plans);
    if (verdict === "ONE_COMPANY") return say("oneCompany.tag");
    return say(verdict === "PARTLY" && canStartWithOne(page) ? "oneCompany.some.tag" : `tag.${verdict}`);
  }

  function headline(page: RightNowPage): string {
    const verdict = verdictOf(page);
    const count = waitingCount(page);
    if (verdict === "UNKNOWN") return say("head.UNKNOWN");
    if (count > 0) return many(`waiting.${page.waiting.trend === "EMPTY" ? "STEADY" : page.waiting.trend}`, count, { what: kinds(page.waiting) });
    const plans = apart(page);
    if (plans !== null) return say("oneCompany.apart.head", plans);
    if (verdict === "ONE_COMPANY") return say("oneCompany.head");
    if (verdict === "PARTLY" && canStartWithOne(page)) return say("oneCompany.some.head");
    return say(verdict === "WELL" && page.companies.some((company) => company.status !== "ANSWERING") ? "head.WELL.quiet" : `head.${verdict}`);
  }

  /** A maker's name, with the gate it answers through when that is another name. */
  function maker(page: RightNowPage, makerName: string): string {
    const through = page.companies.find((company) => !isFailing(company) && company.in_use && company.ais.some((ai) => ai.maker === makerName));
    return through === undefined || name(through.company) === makerName ? makerName : say("why.through", { maker: makerName, company: name(through.company) });
  }

  /** The headline's reasons, a sentence each: how many companies answer, then each one that does not and since when, then what it means. */
  function why(page: RightNowPage): readonly Named[] {
    const verdict = verdictOf(page);
    if (verdict === "UNKNOWN") {
      if (!page.stale) return [];
      return [page.as_of === null ? { key: "why.countsNone" } : { key: "why.countsOld", vars: { time: clock(page.as_of) } }];
    }
    const said: Named[] = [];
    const makers = makersAnswering(page);
    if (verdict === "BLOCKED") said.push({ key: "why.none" });
    if (verdict === "ONE_COMPANY" && canStartWithOne(page) && makers.length === 1) said.push({ key: "oneCompany.why", vars: { company: maker(page, makers[0]!) } });
    // The plans do not have the same company left, or one has none: each plan's own reason.
    else if (verdict === "ONE_COMPANY" || verdict === "PARTLY") {
      for (const plan of page.verdict.plans) {
        if (plan.can_start) continue;
        const planName = planNames([plan.plan]);
        said.push(!plan.can_start_with_one ? { key: "why.plan.none", vars: { plan: planName } }
          : { key: "oneCompany.why.plan", vars: { plan: planName, company: list(plan.makers_answering.map((each) => maker(page, each))) } });
      }
    }
    for (const company of page.companies) {
      if (!isFailing(company)) continue;
      const key = `why.${company.status}`;
      said.push(company.since === null ? { key: `${key}.noTime`, company: name(company.company) } : { key, company: name(company.company), vars: { time: clock(company.since) } });
    }
    if (verdict === "ONE_COMPANY") said.push({ key: "oneCompany.carryOn" });
    if (verdict === "WAITING") said.push({ key: "why.startsSoon" });
    if (verdict === "WEAKER" && makers.length > 0) {
      said.push({ key: "why.stillStart", vars: { companies: list(makers.map((each) => maker(page, each))) } });
      if (page.verdict.state === "ONLY_JUST") said.push({ key: "oneCompany.onlyJust" });
    }
    return said;
  }

  /** Those who wait, but not for AIs; null when there are none. */
  function others(page: RightNowPage): string | null {
    const { debates, digs } = page.waiting.for_other_reasons;
    return debates + digs === 0 ? null : many("why.others", debates + digs, { what: kinds({ debates, digs }) });
  }

  function tiles(page: RightNowPage): readonly Readonly<{ id: string; name: string; value: string; more: string }>[] {
    const count = waitingCount(page);
    const { waiting, running } = page;
    const rows = [{ id: "waiting", name: say("tile.waiting"), value: formatNumber(locale, count),
      more: waiting.ten_minutes_ago === null ? say("tile.before.none") : say("tile.before", { count: formatNumber(locale, waiting.ten_minutes_ago) }) }];
    if (count > 0 && waiting.oldest_since !== null) {
      rows.push({ id: "oldest", name: say("tile.oldest"), value: waited(page, waiting.oldest_since), more: say("tile.since", { time: clock(waiting.oldest_since) }) });
    }
    if (count > 0) rows.push({ id: "people", name: say("tile.people"), value: formatNumber(locale, waiting.people), more: say("tile.told") });
    if (running !== null) {
      const free = running.places - running.now;
      rows.push({ id: "running", name: say("tile.running"), value: say("tile.runningOf", { running: running.now, places: running.places }),
        more: free <= 0 ? say("tile.full") : many(count > 0 ? "tile.freeNotCause" : "tile.free", free) });
    }
    return rows;
  }

  /** One hint in words: its title, what it brings or why, and its steps when there are any. */
  function hint(page: RightNowPage, { kind, company, brings, reason = null, lastCheck = null, days, at, newDayFor = [] }: Hint): Readonly<{ title: string; body: string; steps: readonly string[] }> {
    const named = company === null ? "" : name(company.company);
    // Enough for some of the plans only, the others starting already or still not: it says for which.
    const forSome = brings?.kind === "ENOUGH" && page.verdict.plans.some((plan) => !brings.plans.includes(plan.plan));
    const bringsWords = brings == null ? "" : forSome ? say("do.brings.ENOUGH.plan", { plan: planNames(brings.plans) })
      : say(`do.brings.${brings.kind}${brings.kind === "ENOUGH" && waitingCount(page) > 0 ? ".line" : ""}`);
    const again = say("do.lookAgain", { company: named, answering: say("status.ANSWERING") });
    const newDay = newDayFor.map((each) => say("do.newDay", { company: name(each.company), time: clock(page.resets_at) }));
    const body = (...parts: readonly string[]): string => parts.filter((part) => part !== "").join(" ");
    switch (kind) {
      case "RAISE_LIMIT_TODAY":
        return { title: say("do.RAISE_LIMIT_TODAY", { company: named }), body: bringsWords,
          steps: [say("do.RAISE_LIMIT_TODAY.step1", { company: named }), say("do.RAISE_LIMIT_TODAY.step2", { company: named }), again] };
      case "REOPEN_GATE":
        return { title: say("do.REOPEN_GATE", { company: named }), body: body(reason === null ? "" : haltWhy(catalog, reason), bringsWords),
          steps: [say("do.REOPEN_GATE.step1"), say("do.REOPEN_GATE.step2", { button: t(catalog, "staff.gates.reopen.button") }), again] };
      case "LOOK_AT_THE_STOP":
        return { title: say("do.LOOK_AT_THE_STOP", { company: named }), body: body(reason === null ? "" : haltWhy(catalog, reason), say("do.LOOK_AT_THE_STOP.body")),
          steps: [say("do.LOOK_AT_THE_STOP.step1"), say("do.LOOK_AT_THE_STOP.step2"), again] };
      case "LOOK_AT_THE_GATE":
        return { title: say("do.LOOK_AT_THE_GATE", { company: named }), steps: [],
          body: body(reason === "GATE_SILENT" || reason === "GATE_CLOSED" ? say(`do.LOOK_AT_THE_GATE.${reason}`) : "", bringsWords) };
      case "LOOK_AT_UPLOAD":
        return { title: say("do.LOOK_AT_UPLOAD"), body: say("do.LOOK_AT_UPLOAD.body", { time: clock(at!) }), steps: [] };
      case "WAIT_FOR_COMPANY": {
        const result = lastCheck === null ? null : lastCheck.answered ? say("do.check.answered") : say(`do.check.${lastCheck.why ?? "FAILED"}`);
        return { title: say("do.WAIT_FOR_COMPANY", { company: named }), steps: [],
          body: body(say("do.checks"), result === null ? "" : say("do.lastCheck", { time: clock(lastCheck!.at), result }), company!.limit.nearly ? say("do.alsoNearly") : "", ...newDay) };
      }
      case "WAIT_FOR_NEW_DAY":
        return { title: say("do.WAIT_FOR_NEW_DAY", { time: clock(page.resets_at) }), body: body(...newDay), steps: [] };
      case "LINE_STARTS":
        return { title: say("do.LINE_STARTS"), body: say("do.LINE_STARTS.body"), steps: [] };
      case "RAISE_BEFORE":
        return { title: say("do.RAISE_BEFORE", { company: named, time: clock(at!) }), steps: [],
          body: say("do.RAISE_BEFORE.body", { percent: percent(company!.limit.used_percent!), time: clock(at!) }) };
      case "MORE_ROOM_FOR_GOOD":
        return { title: say("do.MORE_ROOM_FOR_GOOD", { company: named }), body: days === undefined ? "" : say("do.MORE_ROOM_FOR_GOOD.body", { company: named, days }), steps: [] };
    }
  }

  /** What the line's graph shows, for a reader who does not see it. */
  function lineLabel(page: RightNowPage): string {
    const { points, from, to } = page.line;
    const counted = points.filter((point): point is LinePoint & { waiting: number } => point.waiting !== null);
    const most = Math.max(0, ...counted.map((point) => point.waiting));
    const first = counted.find((point) => point.waiting > 0);
    const now = counted.at(-1)?.waiting ?? 0;
    const story = first === undefined ? say("line.story.nobody") : first === counted[0] ? say("line.story.most", { most, now })
      : say("line.story.nobodyUntil", { time: clock(first.at), most, now });
    return say("line.label", { from: clock(from), to: clock(to), story: gapsOf(points).length === 0 ? story : say("line.story.gap", { story }) });
  }

  /** What a company's row says under its name: how it is, then how long an answer takes, then that it carries more. */
  function companySays(page: RightNowPage, company: RightNowCompany): string {
    const { status, since, seconds } = company;
    if (status === "NOT_IN_USE") return say("say.NOT_IN_USE");
    const told: string[] = [];
    const timed = seconds.usual !== null;
    if (isFailing(company) && !(status === "TOO_SLOW" && timed && seconds.now !== null)) {
      told.push(since === null ? say(`say.${status}.noTime`) : say(`say.${status}`, { time: clock(since) }));
      if (status === "GATE_STOPPED" && company.stop_reason !== null) told.push(haltWhy(catalog, company.stop_reason));
    }
    if (timed && (status === "ANSWERING" || status === "NO_CALLS" || status === "TOO_SLOW")) {
      if (seconds.now !== null && status !== "TOO_SLOW" && asUsual(seconds.usual!, seconds.now)) told.push(many("say.usual", seconds.now));
      else {
        told.push(many("say.usually", seconds.usual!));
        if (seconds.now !== null) told.push(many("say.lately", seconds.now));
      }
    }
    if (company.kind === "WEB_SEARCH" && status === "ANSWERING") told.push(say("say.search"));
    const more = carriesMoreSince(page, company);
    if (more !== null) told.push(say("say.more", { time: clock(more) }));
    const makers = [...new Set(company.ais.map((ai) => ai.maker))];
    if (makers.length > 1) told.push(say("who.makers", { makers: list(makers) }));
    return told.join(" ");
  }
  function companyCalls({ last_hour }: RightNowCompany): string {
    const all = last_hour.answered + last_hour.not_answered;
    if (all === 0) return say("calls.none");
    const reasons = last_hour.why.filter((each) => each.calls > 0).map((each) => say(`reason.${each.why}`, { count: each.calls }));
    const calls = many("calls", all, { answered: last_hour.answered });
    return reasons.length === 0 ? calls : `${calls} ${say("calls.why", { reasons: reasons.join(", ") })}`;
  }

  function limitLine(page: RightNowPage, { status, limit }: RightNowCompany): string {
    const wait = untilReset(page);
    if (status === "GATE_SILENT" && limit.used_percent === null) return say("limits.silent");
    if (status === "NOT_IN_USE" && limit.used_percent === null) return say("say.NOT_IN_USE");
    if (limit.at_limit || limit.forecast.kind === "USED_UP") return limit.reached_at === null ? say("limits.USED_UP.noTime", { wait }) : say("limits.USED_UP", { time: clock(limit.reached_at), wait });
    // The bar and its number are what is used for sure. What the running calls may add is said only once it matters.
    const { used_percent: used, with_running_percent: held } = limit;
    const running = used !== null && held !== null && held > used && (limit.nearly || held >= limit.early_percent) ? say("limits.withRunning", { percent: percent(held) }) : "";
    const then = limit.forecast.kind === "RUNS_OUT" && limit.forecast.at !== null ? say("limits.RUNS_OUT", { time: clock(limit.forecast.at) })
      : limit.forecast.kind === "LASTS_THE_DAY" && !limit.nearly ? say("limits.LASTS_THE_DAY") : say("limits.UNKNOWN", { wait });
    return [limit.nearly ? say("limits.nearly") : "", running, then].filter((part) => part !== "").join(" ");
  }

  const earlyPercent = (page: RightNowPage, company: RightNowChange["company"]): string =>
    percent((page.companies.find((each) => each.company === company) ?? page.companies[0])?.limit.early_percent ?? RIGHT_NOW_LIMITS.earlyPercent);
  /** A change in one line of the day's list: what happened, and who still answered after it. */
  function change(page: RightNowPage, { kind, company, reason, still_answering, email, until: ended }: RightNowChange): string {
    const vars = { company: company === null ? "" : name(company), percent: earlyPercent(page, company) };
    if (kind === "EMAIL_SENT") return say(`email.${email ?? "DAILY"}`);
    if (kind === "NO_COUNTS") return ended === null ? say("change.NO_COUNTS.noTime") : say("change.NO_COUNTS", { time: clock(ended) });
    const what = say(kind === "STOPPED_ANSWERING" && reason !== null && `${K}.change.${reason}` in catalog ? `change.${reason}` : `change.${kind}`, vars);
    if (kind === "LIMIT_80" && email === "EARLY") return `${what} ${say("email.EARLY")}`;
    // The web search is not among the companies a debate needs: who is left does not change with it.
    const search = page.companies.find((each) => each.company === company)?.kind === "WEB_SEARCH";
    if (search || (kind !== "LIMIT_REACHED" && kind !== "STOPPED_ANSWERING" && kind !== "GATE_STOPPED")) return what;
    const left = still_answering.map(name);
    return `${what} ${left.length === 0 ? say("left.none") : left.length === 1 ? say("left.one", { company: left[0]! }) : say("left.some", { companies: list(left) })}`;
  }
  /** The same change in a few words, for the numbers under the line's graph. */
  function mark(page: RightNowPage, { kind, company, reason }: RightNowChange): string {
    return say(kind === "STOPPED_ANSWERING" && reason === "TOO_SLOW" ? "mark.TOO_SLOW" : `mark.${kind}`, { company: company === null ? "" : name(company), percent: earlyPercent(page, company) });
  }

  return Object.freeze({ say, clock, percent, name, tag, headline, why, others, tiles, hint, lineLabel, companySays, companyCalls, limitLine, change, mark,
    asOf: (at: string) => say("asOf", { time: clock(at), day: formatDate(locale, at, { weekday: "long", timeZone: BUCHAREST }) }) });
}
export type RightNowWords = ReturnType<typeof rightNowWords>;
