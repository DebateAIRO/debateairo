import { describe, expect, it } from "vitest";
import { asUsual, barTicks, bringsOf, carriesMoreSince, gapsOf, hintsOf, isFailing, isUncounted, isUnused, lineRows, lineTicks, marksOf, verdictOf } from "../../apps/ui/lib/rightNow.js";
import type { RightNowAction, RightNowCompany, RightNowPage } from "@debateai/contract";
import { at, rightNowPage } from "../../tools/v4-mock-api/right-now-seed.js";

/*
 * The rules of the Team page's "Right now" tab, on the made-up scenes the mock API shows: which headline the facts give, and
 * which hints, in which order, each combination of facts gives.
 */
const LINE = rightNowPage("LINE");
const WELL = rightNowPage("WELL");
const LIMIT = rightNowPage("LIMIT");
const SLOW = rightNowPage("SLOW");
const STOPPED = rightNowPage("STOPPED");
const OLD = rightNowPage("OLD");
const hints = (page: RightNowPage) => hintsOf(page).map((hint) => `${hint.when} ${hint.kind}${hint.company === null ? "" : ` ${hint.company.company}`}`);
const company = (page: RightNowPage, name: string): RightNowCompany => page.companies.find((each) => each.company === name)!;
const act = (when: RightNowAction["when"], kind: RightNowAction["kind"], name: RightNowAction["company"], changes: Partial<RightNowAction> = {}): RightNowAction =>
  ({ when, kind, company: name, reason: null, last_check: null, days_at_limit: null, ...changes });
const upload = (clock: string): RightNowPage["changes"][number] => ({ at: at(clock), kind: "UPLOAD", company: null, reason: null, still_answering: [], email: null, until: null });

describe("the headline's state", () => {
  it("each scene has its own", () => {
    expect([LINE, WELL, LIMIT, SLOW, STOPPED, OLD].map(verdictOf)).toEqual(["BLOCKED", "WELL", "WEAKER", "WEAKER", "WEAKER", "UNKNOWN"]);
  });
  it("old counts give no verdict, whatever they say", () => {
    expect(verdictOf({ ...LINE, stale: true })).toBe("UNKNOWN");
    expect(verdictOf({ ...WELL, verdict: { ...WELL.verdict, state: "UNKNOWN" } })).toBe("UNKNOWN");
  });
  it("a state it has no headline for is not known, never well", () => {
    expect(verdictOf({ ...WELL, verdict: { ...WELL.verdict, state: "A_NEW_ONE" as never } })).toBe("UNKNOWN");
  });
  it("whether debates can start is the server's to say, also where the companies would add up to something else", () => {
    // Two companies answer in each plan and the server says none can start; none answers and it says that all can.
    expect(verdictOf({ ...WELL, verdict: { ...WELL.verdict, state: "CANNOT_START" } })).toBe("BLOCKED");
    expect(verdictOf({ ...WELL, verdict: { ...WELL.verdict, plans: WELL.verdict.plans.map((plan) => ({ ...plan, makers_answering: [] })) } })).toBe("WELL");
  });
  it("one plan that cannot start is said, and so are people who wait while every plan can start", () => {
    const [free, paid] = LIMIT.verdict.plans;
    expect(verdictOf({ ...LIMIT, verdict: { ...LIMIT.verdict, plans: [{ ...free!, can_start: false }, paid!] } })).toBe("PARTLY");
    expect(verdictOf({ ...WELL, waiting: { ...WELL.waiting, debates: 1 } })).toBe("WAITING");
  });
  it("being one failure away from a wait is no warning by itself, and neither is a company nobody asked", () => {
    expect(verdictOf({ ...WELL, verdict: { ...WELL.verdict, state: "ONLY_JUST" }, companies: [{ ...WELL.companies[0]!, status: "NO_CALLS" }, ...WELL.companies.slice(1)] })).toBe("WELL");
  });
});

describe("a gate that no plan uses", () => {
  /** A gate the settings still name though it was switched off: silent, without a call, with an AI of a maker another gate serves. */
  const off: RightNowCompany = { ...company(WELL, "deepinfra"), company: "nanogpt", ais: [], status: "GATE_SILENT", since: null, seconds: { usual: null, now: null },
    bars: company(WELL, "deepinfra").bars.map((bar) => ({ ...bar, answered: 0, not_answered: 0 })), last_hour: { answered: 0, not_answered: 0, why: [] },
    limit: { ...company(WELL, "deepinfra").limit, used_percent: null, forecast: { kind: "UNKNOWN", at: null } } };
  const withOff = (page: RightNowPage, gate: RightNowCompany = off): RightNowPage =>
    ({ ...page, companies: [gate, ...page.companies], actions: [act("NOW", "LOOK_AT_THE_GATE", "nanogpt", { reason: gate.status }), ...page.actions] });
  it("silent, it is no fault: all is well, and there is nothing to do", () => {
    const page = withOff(WELL);
    expect([isUnused(page, page.companies[0]!), isFailing(page, page.companies[0]!), verdictOf(page), hints(page)]).toEqual([true, false, "WELL", []]);
    // It may still name the AI it served before, now that another gate serves that maker.
    expect(verdictOf(withOff(WELL, { ...off, ais: [{ model: "vendor/example-other-model", maker: "OpenAI" }] }))).toBe("WELL");
  });
  it("while another company fails, only that one is named and only that one has advice", () => {
    expect(hints(withOff(LINE))).toEqual(hints(LINE));
    expect(verdictOf(withOff(LINE))).toBe("BLOCKED");
  });
  it("a silent gate a plan misses something through is a fault, and so is one that was called within the hour", () => {
    const silent = (page: RightNowPage, name: string, changes: Partial<RightNowCompany> = {}): RightNowPage =>
      ({ ...page, companies: page.companies.map((each) => each.company === name ? { ...each, status: "GATE_SILENT", last_hour: { answered: 0, not_answered: 0, why: [] }, ...changes } : each) });
    const used = (page: RightNowPage, name: string) => !isUnused(page, company(page, name)) && isFailing(page, company(page, name));
    // Its maker does not answer, and it serves it.
    expect(used(silent(LIMIT, "anthropic"), "anthropic")).toBe(true);
    // Its maker does not answer, and no gate says that it serves it: this one, whose AIs are not known yet, may be it.
    expect(used(silent(LIMIT, "anthropic", { ais: [] }), "anthropic")).toBe(true);
    expect(used(withOff(WELL, { ...off, last_hour: { answered: 0, not_answered: 1, why: [{ why: "FAILED", calls: 1 }] } }), "nanogpt")).toBe(true);
    expect(used(silent(WELL, "perplexity"), "perplexity")).toBe(true);
  });
  it("only silence is excused, and only when the plans are known", () => {
    for (const status of ["GATE_STOPPED", "GATE_CLOSED", "AT_LIMIT", "FAILING"] as const) expect(isUnused(withOff(WELL, { ...off, status }), { ...off, status })).toBe(false);
    expect(isUnused({ ...withOff(WELL), verdict: { ...WELL.verdict, plans: [] } }, off)).toBe(false);
  });
});

describe("what the team can do, from the facts", () => {
  it("nothing wrong: no hint; and none from old counts", () => {
    expect(hints(WELL)).toEqual([]);
    expect(hints({ ...LINE, stale: true })).toEqual([]);
  });
  it("a limit used up and a slow company: raise, wait (with the new day said once), then next time", () => {
    expect(hints(LINE)).toEqual(["NOW RAISE_LIMIT_TODAY anthropic", "SELF WAIT_FOR_COMPANY openai", "NEXT MORE_ROOM_FOR_GOOD anthropic"]);
    expect(hintsOf(LINE)[1]!.newDayFor?.map((each) => each.company)).toEqual(["anthropic"]);
  });
  it("a limit used up alone: the new day is what may fix itself", () => {
    expect(hints(LIMIT)).toEqual(["NOW RAISE_LIMIT_TODAY anthropic", "SELF WAIT_FOR_NEW_DAY", "NEXT MORE_ROOM_FOR_GOOD anthropic"]);
  });
  it("a slow company alone, with another past the early mark that will not last the day: wait, then what is ahead", () => {
    expect(hints(SLOW)).toEqual(["SELF WAIT_FOR_COMPANY openai", "AHEAD RAISE_BEFORE anthropic"]);
    expect(hintsOf(SLOW)[0]!.newDayFor).toBeUndefined();
  });
  it("past the early mark but lasting the day, or not past it: nothing ahead", () => {
    const with_ = (changes: Partial<RightNowCompany["limit"]>) => hints({ ...SLOW, companies: SLOW.companies.map((each) => each.company === "anthropic" ? { ...each, limit: { ...each.limit, ...changes } } : each) });
    expect(with_({ forecast: { kind: "LASTS_THE_DAY", at: null } })).toEqual(["SELF WAIT_FOR_COMPANY openai"]);
    expect(with_({ used_percent: 79 })).toEqual(["SELF WAIT_FOR_COMPANY openai"]);
  });
  it("a stopped gate and an upload within the hour: reopen, then the upload", () => {
    expect(hints(STOPPED)).toEqual(["NOW REOPEN_GATE anthropic", "LOOK LOOK_AT_UPLOAD"]);
  });
  it("an upload is worth a look for one hour, and only when something is wrong", () => {
    expect(hints({ ...STOPPED, changes: [upload("13:11")] })).toContain("LOOK LOOK_AT_UPLOAD");
    expect(hints({ ...STOPPED, changes: [upload("13:09")] })).not.toContain("LOOK LOOK_AT_UPLOAD");
    expect(hints({ ...WELL, changes: [upload("14:00")] })).toEqual([]);
  });
  it("everything at once, in the page's order: now, a look at the upload, by itself, what is ahead, next time", () => {
    const page = { ...LINE, changes: [upload("13:30")], companies: LINE.companies.map((each) => each.company === "deepinfra" ? { ...each, limit: { ...each.limit, used_percent: 85 } } : each) };
    expect(hints(page)).toEqual(["NOW RAISE_LIMIT_TODAY anthropic", "LOOK LOOK_AT_UPLOAD", "SELF WAIT_FOR_COMPANY openai", "AHEAD RAISE_BEFORE deepinfra", "NEXT MORE_ROOM_FOR_GOOD anthropic"]);
  });
  it("somebody waits though every plan can start: the line itself", () => {
    expect(hints({ ...WELL, waiting: { ...WELL.waiting, digs: 2 } })).toEqual(["SELF LINE_STARTS"]);
  });
  it("keeps the server's order among what fixes it now, and leaves out a company the page does not hold", () => {
    const page = { ...LINE, actions: [act("NOW", "REOPEN_GATE", "openai"), act("NOW", "RAISE_LIMIT_TODAY", "anthropic"), act("NOW", "LOOK_AT_THE_STOP", "deepinfra"), act("NOW", "LOOK_AT_THE_GATE", "nanogpt")] };
    expect(hints(page).filter((each) => each.startsWith("NOW"))).toEqual(["NOW REOPEN_GATE openai", "NOW RAISE_LIMIT_TODAY anthropic", "NOW LOOK_AT_THE_STOP deepinfra"]);
  });
});

describe("what a company brings back", () => {
  it("a second maker is enough; none answering, one is still too few; every plan starting already, it is one more", () => {
    expect(bringsOf(LINE, company(LINE, "anthropic"))).toBe("ENOUGH");
    const none = { ...LINE, verdict: { ...LINE.verdict, plans: LINE.verdict.plans.map((plan) => ({ ...plan, makers_answering: [] })) } };
    expect(bringsOf(none, company(none, "anthropic"))).toBe("ONE_TOO_FEW");
    expect(bringsOf(LIMIT, company(LIMIT, "anthropic"))).toBe("ONE_MORE");
    expect(bringsOf(LINE, company(LINE, "perplexity"))).toBe("SEARCH");
  });
  it("counts makers, not gates: one gate with two makers of the plan is enough by itself", () => {
    const two = { ...company(LINE, "deepinfra"), ais: [{ model: "a", maker: "Z.AI" }, { model: "b", maker: "OpenAI" }] };
    const none = { ...LINE, verdict: { ...LINE.verdict, plans: LINE.verdict.plans.map((plan) => ({ ...plan, makers_answering: [] })) } };
    expect(bringsOf(none, two)).toBe("ENOUGH");
    // A maker that is not in the plan's debates does not count.
    expect(bringsOf(none, { ...two, ais: [{ model: "a", maker: "Z.AI" }, { model: "b", maker: "Somebody else" }] })).toBe("ONE_TOO_FEW");
  });
});

describe("what the graphs show", () => {
  it("an answering company carries more calls since the first other one went, only when it does", () => {
    expect(carriesMoreSince(LINE, company(LINE, "deepinfra"))).toBe(at("13:42"));
    expect(carriesMoreSince(LINE, company(LINE, "perplexity"))).toBeNull();
    expect(carriesMoreSince(LINE, company(LINE, "openai"))).toBeNull();
    expect(carriesMoreSince(WELL, company(WELL, "deepinfra"))).toBeNull();
    expect(carriesMoreSince({ ...LINE, companies: LINE.companies.map((each) => ({ ...each, since: null })) }, company(LINE, "deepinfra"))).toBeNull();
  });
  it("more calls means at least a quarter more", () => {
    const since = (after: number) => {
      const steady = company(LINE, "deepinfra");
      return carriesMoreSince(LINE, { ...steady, bars: steady.bars.map((bar, index) => ({ ...bar, answered: index < 6 ? 20 : after, not_answered: 0 })) });
    };
    expect([since(25), since(24)]).toEqual([at("13:42"), null]);
  });
  it("as usual is within a quarter", () => {
    expect([asUsual(20, 25), asUsual(20, 26), asUsual(20, 15), asUsual(20, 14)]).toEqual([true, false, true, false]);
  });
  it("a gap runs from the first minute not counted to the next one counted, or to the end", () => {
    expect(gapsOf(rightNowPage("GAP").line.points)).toEqual([{ from: at("13:20"), to: at("13:35") }]);
    expect(gapsOf(OLD.line.points)).toEqual([{ from: at("13:50"), to: at("14:10") }]);
    expect(gapsOf(WELL.line.points)).toEqual([]);
  });
  it("a bar is not counted only when none of its minutes was; no calls in counted minutes stay no calls", () => {
    const GAP = rightNowPage("GAP");
    const uncounted = (page: RightNowPage, name: string) => company(page, name).bars.flatMap((bar, index) => isUncounted(page, bar) ? [index] : []);
    expect(uncounted(GAP, "anthropic")).toEqual([2, 3, 4]);
    expect(uncounted(LINE, "anthropic")).toEqual([]);
    const oneMinute = { ...GAP, line: { ...GAP.line, points: GAP.line.points.map((point) => point.at === at("13:22") ? { ...point, waiting: 0 } : point) } };
    expect(uncounted(oneMinute, "anthropic")).toEqual([3, 4]);
  });
  it("minutes without counts never make a company look busier afterwards", () => {
    const GAP = rightNowPage("GAP");
    const page = { ...GAP, companies: GAP.companies.map((each) => each.company === "anthropic" ? { ...each, status: "TOO_SLOW" as const, since: at("13:35") } : each) };
    expect(carriesMoreSince(page, company(page, "openai"))).toBeNull();
  });
  it("the marks are the changes inside the hour that say why, numbered in order, the newest six", () => {
    expect([...marksOf(LINE)].map(([change, number]) => [number, change.kind])).toEqual([[1, "LIMIT_REACHED"], [2, "STOPPED_ANSWERING"], [3, "EMAIL_SENT"]]);
    const many = { ...LINE, changes: Array.from({ length: 9 }, (_, index) => upload(`13:${String(20 + index)}`)) };
    expect([...marksOf(many)].map(([change, number]) => [number, change.at])).toEqual([1, 2, 3, 4, 5, 6].map((number) => [number, at(`13:${String(22 + number)}`)]));
  });
  it("the numbers of the line leave out no minute at which the number changed", () => {
    const rows = lineRows(LINE.line.points).map((point) => point.waiting);
    expect(rows).toEqual([0, 0, 0, 0, 0, 1, 1, 2, 3, 4, 5, 6, 6]);
    expect(lineRows(rightNowPage("GAP").line.points).map((point) => point.at)).toContain(at("13:35"));
  });
  it("the scales hold the largest value, in whole numbers", () => {
    expect(lineTicks(6)).toEqual([0, 2, 4, 6, 8]);
    expect(lineTicks(0)).toEqual([0, 1]);
    for (const largest of [1, 3, 4, 7, 9, 19, 44, 130, 999]) {
      const ticks = lineTicks(largest);
      expect(ticks.length).toBeLessThanOrEqual(5);
      expect(ticks.at(-1)!).toBeGreaterThan(largest);
    }
    expect(barTicks(LINE.companies)).toEqual([0, 15, 30]);
    expect(barTicks([])).toEqual([0, 1, 2]);
    const scale = (answered: number) => barTicks([{ ...LINE.companies[0]!, bars: [{ from: at("13:10"), answered, not_answered: 0 }] }]);
    expect([scale(3), scale(9), scale(21), scale(31), scale(130)]).toEqual([[0, 2, 4], [0, 5, 10], [0, 15, 30], [0, 20, 40], [0, 100, 200]]);
  });
});
