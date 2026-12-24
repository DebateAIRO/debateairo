import { describe, expect, it } from "vitest";
import { asUsual, barTicks, carriesMoreSince, gapsOf, hintsOf, isFailing, isUncounted, lineRows, lineTicks, marksOf, verdictOf } from "../../apps/ui/lib/rightNow.js";
import { RightNowPageSchema, type RightNowAction, type RightNowCompany, type RightNowPage } from "@debateai/contract";
import { at, RIGHT_NOW_SCENES, rightNowPage, type RightNowScene } from "../../tools/v4-mock-api/right-now-seed.js";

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
const UNUSED = rightNowPage("UNUSED");
const hints = (page: RightNowPage) => hintsOf(page).map((hint) => `${hint.when} ${hint.kind}${hint.company === null ? "" : ` ${hint.company.company}`}`);
const company = (page: RightNowPage, name: string): RightNowCompany => page.companies.find((each) => each.company === name)!;
const act = (when: RightNowAction["when"], kind: RightNowAction["kind"], name: RightNowAction["company"], changes: Partial<RightNowAction> = {}): RightNowAction =>
  ({ when, kind, company: name, reason: null, last_check: null, days_at_limit: null, brings: null, ...changes });
const upload = (clock: string): RightNowPage["changes"][number] => ({ at: at(clock), kind: "UPLOAD", company: null, reason: null, still_answering: [], email: null, until: null });

it("every example page is one the server could send", () => {
  const pages = RIGHT_NOW_SCENES.filter((scene): scene is Exclude<RightNowScene, "LOCKED" | "REFUSED"> => scene !== "LOCKED" && scene !== "REFUSED");
  expect(pages).toHaveLength(11);
  for (const scene of pages) expect(RightNowPageSchema.parse(rightNowPage(scene))).toEqual(rightNowPage(scene));
});

describe("the headline's state", () => {
  it("each scene has its own", () => {
    expect([LINE, rightNowPage("PLANS"), rightNowPage("NONE"), WELL, LIMIT, SLOW, STOPPED, OLD].map(verdictOf)).toEqual(["ONE_COMPANY", "ONE_COMPANY", "BLOCKED", "WELL", "WEAKER", "WEAKER", "WEAKER", "UNKNOWN"]);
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
    expect(verdictOf({ ...WELL, verdict: { ...WELL.verdict, state: "ONE_COMPANY" } })).toBe("ONE_COMPANY");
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
  const off = UNUSED.companies.at(-1)!;
  it("is no fault, whatever it says: all is well, and there is nothing to do", () => {
    expect([off.company, off.in_use, isFailing(off), verdictOf(UNUSED), hints(UNUSED)]).toEqual(["nanogpt", false, false, "WELL", []]);
  });
  it("does not look like the company whose calls the others took over", () => {
    // It went before the others' busier half hour, which a failing company would explain.
    const page = { ...WELL, companies: [...LINE.companies.filter((each) => each.company === "deepinfra"), { ...off, since: at("13:42") }] };
    expect(carriesMoreSince(page, page.companies[0]!)).toBeNull();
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
  it("is the server's own forecast, whatever the companies would add up to", () => {
    expect(hintsOf(LINE)[0]!.brings).toEqual({ kind: "ENOUGH", state: "ONLY_JUST", plans: ["free", "premium"] });
    expect(hintsOf(rightNowPage("NONE")).map((hint) => hint.brings?.kind)).toEqual(["ONE_TOO_FEW", "ONE_TOO_FEW", "ONE_TOO_FEW", undefined]);
    const odd = { kind: "ONE_TOO_FEW" as const, state: "CANNOT_START" as const, plans: [] };
    expect(hintsOf({ ...LINE, actions: [act("NOW", "RAISE_LIMIT_TODAY", "anthropic", { brings: odd })] })[0]!.brings).toEqual(odd);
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
