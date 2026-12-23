// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RIGHT_NOW_EVERY_MS, RIGHT_NOW_REST_AFTER_MS, RightNowPanel } from "../../apps/ui/components/staff/RightNowPanel.js";
import { TeamTab } from "../../apps/ui/components/staff/TeamNav.js";
import type { RightNowCompany, RightNowPage } from "@debateai/contract";
import { createRightNowClient } from "../../apps/ui/lib/rightNowApi.js";
import english from "../../apps/ui/messages/en/staff.json";
import romanian from "../../apps/ui/messages/ro/staff.json";
import { at, rightNowAnswer, rightNowPage, type RightNowScene } from "../../tools/v4-mock-api/right-now-seed.js";
import { CSRF_COOKIE, holdReadableCookies, STAFF_CSRF_COOKIE } from "../support/sessionCookie.js";

/*
 * The Team page's "Right now" tab through its real client over a fake server, on the made-up scenes the mock API shows. The
 * gates carry the drawn page's company names, so its sentences can be compared word for word.
 */
/** The state in a word while one company is left. */
const ONE = "New debates have to wait or start with one company";
const S = english as Readonly<Record<string, string>>;
const NAMES = { ...english, "staff.gates.name.anthropic": "Alder", "staff.gates.name.openai": "Birch", "staff.gates.name.deepinfra": "Cedar", "staff.gates.name.perplexity": "Dune (web search)" };
const PHONE = 271;
const DESKTOP = 700;

beforeEach(() => holdReadableCookies(CSRF_COOKIE, STAFF_CSRF_COOKIE).drop);
let root: Root;
let host: HTMLDivElement;
let width = DESKTOP;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  width = DESKTOP;
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); document.body.replaceChildren(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type Answer = Readonly<{ status: number; body: unknown }>;
/** A server that answers each read with the next answer, then goes on with the last one. */
function server(...answers: readonly (Answer | RightNowPage)[]) {
  const calls: string[] = [];
  const fetchImplementation = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const next = answers[Math.min(calls.length, answers.length - 1)]!;
    calls.push(`${init?.method ?? "GET"} ${String(input).slice(String(input).indexOf("/v1/"))}`);
    const { status, body } = "status" in next ? next : { status: 200, body: next };
    return Response.json(body, { status });
  }) as typeof fetch;
  return { calls, client: createRightNowClient({ fetchImplementation }) };
}
const settle = async () => { for (let turn = 0; turn < 12; turn += 1) await Promise.resolve(); };
async function mount(api: ReturnType<typeof server>, catalog: Readonly<Record<string, string>> = NAMES) {
  await act(async () => { root.render(<TeamTab id="access"><RightNowPanel client={api.client} catalog={catalog}/></TeamTab>); await settle(); });
}
const scene = async (name: RightNowScene) => { const api = server(rightNowAnswer(name)); await mount(api); return api; };
const wait = async (time: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(time); await settle(); }); };
const all = (selector: string) => [...host.querySelectorAll<HTMLElement>(selector)];
const one = (selector: string) => host.querySelector<HTMLElement>(selector)!;
const text = (selector: string) => one(selector)?.textContent;
const verdict = () => ({ state: text("[data-right-now-verdict] .rn-tag"), head: text("#rn-verdict"), why: text("[data-right-now-why]") });
const hints = () => all("[data-hint]").map((hint) => [hint.querySelector(".rn-when")!.textContent, hint.querySelector("h4")!.textContent, hint.querySelector("p")?.textContent]);
const row = (company: string) => one(`[data-company=${company}]`);
const rows = (table: Element) => [...table.querySelectorAll("tbody tr")].map((each) => [...each.children].map((cell) => cell.textContent));

describe("the drawn page: one company left, and a line that grows", () => {
  it("the headline says what is wrong and since when, in the drawn page's words", async () => {
    await scene("LINE");
    expect(verdict()).toEqual({ state: "New debates have to wait or start with one company", head: "4 debates and 2 digs are waiting, and the line is growing",
      why: "Only one company answers, Z.AI (through Cedar). A new debate waits for the others, unless its person chooses to start with one company. Alder has used up its limit for today, since 13:42. Birch has been too slow to answer since 13:56. Debates that already run go on as far as they can." });
    expect(all("[data-right-now-why] b").map((name) => name.textContent)).toEqual(["Alder", "Birch"]);
    expect(text("[data-as-of]")).toBe("As of 14:10, Tuesday, Bucharest time.");
    expect(text("[data-updates]")).toBe("It updates by itself every 30 seconds.");
    expect(all("[data-tile]").map((tile) => [...tile.children].map((part) => part.textContent))).toEqual([
      ["Waiting", "6", "10 minutes ago: 1"], ["The oldest has waited", "12 min", "since 13:58"],
      ["People waiting", "5", "they were told it starts by itself"], ["Running now", "9 of 16", "7 places are free, so that is not the cause"]]);
  });
  it("a maker answering through a gate of the same name is said once", async () => {
    await mount(server(rightNowPage("LINE")), { ...NAMES, "staff.gates.name.deepinfra": "Z.AI" });
    expect(verdict().why).toMatch(/^Only one company answers, Z\.AI\. A new debate waits/u);
  });
  it("what you can do: the fix with its steps, what may fix itself, next time; nothing on it is a button", async () => {
    await scene("LINE");
    expect(hints()).toEqual([
      ["Fixes it now", "Raise Alder's limit for today", "Then two companies answer again, and the line starts by itself within a minute or two."],
      ["May fix itself", "Wait for Birch", "The site keeps checking it. Last check at 14:09: no answer in time. Alder's own limit starts again at 00:00."],
      ["For next time", "Raise Alder's limit for good, or add an AI of another company", "Alder reached its limit on 3 of the last 7 days. A new AI needs an upload."]]);
    const steps = one("[data-hint=RAISE_LIMIT_TODAY] details");
    expect((steps as HTMLDetailsElement).open).toBe(false);
    expect(steps.querySelector("summary")?.firstChild?.textContent).toBe("Show the steps");
    expect([...steps.querySelectorAll("li")].map((step) => step.textContent)).toEqual(["Check that our account at Alder has room for more calls today.",
      "On the server, raise the day's limit in Alder's gate and open the gate with it.", "Look here again. Alder should say \"Answering\"."]);
    expect(text("[data-none-stopped]")).toBe("No gate is stopped, so there is nothing to reopen.");
    expect(all("button, input, form")).toEqual([]);
  });
  it("who answers: each company's state, how long it takes, and its calls with the reasons", async () => {
    await scene("LINE");
    const said = (company: string) => [row(company).querySelector("h4")!.textContent, row(company).querySelector(".rn-tag")!.textContent, row(company).querySelector("[data-company-says]")?.textContent, row(company).querySelector("[data-company-calls]")!.textContent];
    expect(said("anthropic")).toEqual(["Alder", "At its limit for today", "Has used up its limit since 13:42.", "170 of 208 calls answered. Not answered: 37 at its limit, 1 too slow."]);
    expect(said("openai")).toEqual(["Birch", "Slow", "An answer usually takes 21 seconds. In the last 15 minutes: 96 seconds.", "193 of 243 calls answered. Not answered: 34 too slow, 16 busy."]);
    expect(said("deepinfra")).toEqual(["Cedar", "Answering", "An answer takes 14 seconds, as usual. It gets more calls since 13:42.", "238 of 239 calls answered. Not answered: 1 too slow."]);
    // How long a search takes is not recorded, so no time is said.
    expect(said("perplexity")).toEqual(["Dune (web search)", "Answering", "Web searches are answered.", "90 of 90 calls answered."]);
  });
  it("today's limits and what changed today", async () => {
    await scene("LINE");
    expect(all("[data-limit]").map((limit) => [limit.querySelector("h4")!.textContent, limit.querySelector("b")!.textContent, limit.querySelector("p")!.textContent])).toEqual([
      ["Alder", "100%", "Used up at 13:42. Starts again in 9 h 50 min."], ["Birch", "61%", "At this pace it lasts the day."],
      ["Cedar", "58%", "At this pace it is used up at about 20:30."], ["Dune (web search)", "23%", "At this pace it lasts the day."]]);
    expect(all("[data-limit] .rn-bar").map((bar) => [bar.hasAttribute("data-hot"), bar.querySelector("span")!.style.width, bar.querySelector("i")!.style.left])).toEqual(
      [[true, "100%", "80%"], [false, "61%", "80%"], [false, "58%", "80%"], [false, "23%", "80%"]]);
    expect(all("[data-change]").map((change) => [change.querySelector("time")!.textContent, change.querySelector("p")!.textContent])).toEqual([
      ["09:12", "A new version of the site went live."], ["12:55", "Alder passed 80% of its limit for today. The early email went out."],
      ["13:42", "1Alder used up its limit for today. Debates still started, with Birch and Cedar."], ["13:56", "2Birch stopped answering in time. Only Cedar was left."],
      ["13:58", "The first debate began to wait."], ["14:08", "3The 10-minute email went out."]]);
    expect(all("[data-line-legend] li").map((mark) => mark.textContent)).toEqual(["1Alder at its limit", "2Birch too slow", "3Email sent"]);
  });
  it("says that it never shows a question, a person or an amount, and shows none", async () => {
    await scene("LINE");
    expect(text(".rn-foot")).toBe("This page holds counts, times and the names of AIs and companies. It never shows a question, an answer, a person or an amount of money.");
    expect(host.textContent).not.toMatch(/[$€£]|USD|EUR|RON|[0-9a-f]{8}-[0-9a-f]{4}/u);
  });
});

describe("the server's own answer", () => {
  /** What the read answers at 14:10 of the scripted afternoon, from a real database (tests/integration/right-now-counts-0280.test.ts holds it to the letter). */
  const REAL: unknown = JSON.parse(readFileSync(resolve(import.meta.dirname, "../fixtures/right-now-read-1410.json"), "utf8"));
  it("draws the drawn page's headline and figures, with the real names", async () => {
    await mount(server({ status: 200, body: REAL }), english);
    expect(verdict()).toEqual({ state: "New debates have to wait or start with one company", head: "4 debates and 2 digs are waiting, and the line is growing",
      why: "Only one company answers, OpenAI. A new debate waits for the others, unless its person chooses to start with one company. DeepInfra has used up its limit for today, since 13:42. Anthropic has been too slow to answer since 13:56. Debates that already run go on as far as they can." });
    expect(text("[data-as-of]")).toBe("As of 14:10, Wednesday, Bucharest time.");
    expect(all("[data-tile]").map((tile) => [...tile.children].map((part) => part.textContent))).toEqual([
      ["Waiting", "6", "10 minutes ago: 1"], ["The oldest has waited", "12 min", "since 13:58"],
      ["People waiting", "5", "they were told it starts by itself"], ["Running now", "9 of 16", "7 places are free, so that is not the cause"]]);
    expect(hints().map(([when, title]) => [when, title])).toEqual([["Fixes it now", "Raise DeepInfra's limit for today"], ["May fix itself", "Wait for Anthropic"],
      ["For next time", "Raise DeepInfra's limit for good, or add an AI of another company"]]);
    expect(one("[data-line-chart]").getAttribute("aria-label")).toContain("nobody until 13:58, at most 6, 6 now");
    expect(all("[data-line-legend] li").map((mark) => mark.textContent)).toEqual(["1DeepInfra at its limit", "2Anthropic too slow", "3Email sent"]);
    expect(all("[data-company]").map((each) => [each.querySelector("h4")!.textContent, each.querySelector(".rn-tag")!.textContent, each.querySelector("[data-company-says]")!.textContent, each.querySelector("[data-company-calls]")!.textContent])).toEqual([
      ["DeepInfra", "At its limit for today", "Has used up its limit since 13:42.", "170 of 208 calls answered. Not answered: 37 at its limit, 1 too slow."],
      ["Anthropic", "Slow", "An answer usually takes 21 seconds. In the last 15 minutes: 96 seconds.", "193 of 243 calls answered. Not answered: 34 too slow, 16 busy."],
      ["OpenAI", "Answering", "An answer takes 14 seconds, as usual. It gets more calls since 13:42.", "238 of 239 calls answered. Not answered: 1 too slow."],
      [S["staff.gates.name.perplexity"], "Answering", "Web searches are answered.", "90 of 90 calls answered."]]);
    expect(all("[data-limit]").map((limit) => [limit.querySelector("b")!.textContent, limit.querySelector("p")!.textContent])).toEqual([
      ["100%", "Used up at 13:42. Starts again in 9 h 50 min."], ["61%", "At this pace it lasts the day."], ["58%", "At this pace it is used up at about 20:30."], ["23%", "At this pace it lasts the day."]]);
    expect(all("[data-change]").map((change) => `${change.querySelector("time")!.textContent} ${change.dataset.change!}`)).toEqual(
      ["09:12 UPLOAD", "12:55 LIMIT_80", "13:42 LIMIT_REACHED", "13:56 STOPPED_ANSWERING", "13:58 LINE_STARTED", "14:08 EMAIL_SENT"]);
  });
  it("draws the same with nobody in the line, as long as nothing counts one", async () => {
    const page = REAL as RightNowPage;
    await mount(server({ ...page, waiting: { ...page.waiting, debates: 0, digs: 0, people: 0, oldest_since: null, ten_minutes_ago: 0, trend: "EMPTY" },
      line: { ...page.line, points: page.line.points.map((point) => ({ ...point, waiting: 0 })) }, changes: page.changes.filter((change) => change.kind !== "LINE_STARTED") }), english);
    expect(verdict().state).toBe("New debates have to wait or start with one company");
    expect(verdict().head).toBe("Nobody is waiting yet, but a new debate would have to wait or start with one company");
    expect(all("[data-tile]").map((tile) => tile.dataset.tile)).toEqual(["waiting", "running"]);
  });
});

describe("the other states", () => {
  it("all is well", async () => {
    await scene("WELL");
    expect(verdict()).toEqual({ state: "All is well", head: "Everything is answering. Nobody is waiting.", why: "" });
    expect(text("[data-right-now-do] p")).toBe("There is nothing to do right now.");
    expect(hints()).toEqual([]);
    expect(all("[data-tile]").map((tile) => tile.dataset.tile)).toEqual(["waiting", "running"]);
    expect(text("[data-tile=running] .rn-d")).toBe("7 places are free");
  });
  it("nobody waiting reads as calm, also while something does not answer", async () => {
    await scene("LIMIT");
    expect(one("[data-tile=waiting]").textContent).toBe("Waiting010 minutes ago: 0");
    expect(all("[data-tile]").map((tile) => tile.dataset.tile)).toEqual(["waiting", "running"]);
    expect(verdict().head).toBe("Nobody is waiting");
    expect(one("[data-line-chart]").getAttribute("aria-label")).toContain("nobody waited");
    expect(host.textContent).not.toMatch(/the line is|starts by itself/u);
  });
  it("a company nobody asked: nothing fails, and the page does not claim that everything answers", async () => {
    const page = rightNowPage("WELL");
    await mount(server({ ...page, companies: page.companies.map((each, index): RightNowCompany => index === 0 ? { ...each, status: "NO_CALLS", seconds: { usual: 18, now: null }, last_hour: { answered: 0, not_answered: 0, why: [] } } : each) }));
    expect(verdict().head).toBe("Nothing is failing. Nobody is waiting.");
    expect(row("anthropic").querySelector(".rn-tag")!.textContent).toBe("Too few calls to tell");
    expect(row("anthropic").querySelector("[data-company-calls]")!.textContent).toBe("No calls in the last hour.");
  });
  it("one gate at its limit: debates still start", async () => {
    await scene("LIMIT");
    expect(verdict()).toEqual({ state: "Debates still start", head: "Nobody is waiting",
      why: "Alder has used up its limit for today, since 13:42. Debates still start, with OpenAI (through Birch) and Z.AI (through Cedar). If one more stops answering, some new debates have to wait or start with one company." });
    expect(hints().map(([, title, body]) => [title, body]).slice(0, 2)).toEqual([["Raise Alder's limit for today", "Debates start without it too. This gives them one more company."],
      ["Wait until 00:00", "Alder's own limit starts again at 00:00."]]);
  });
  it("one slow, and another that will not last the day", async () => {
    await scene("SLOW");
    expect(verdict().why).toMatch(/^Birch has been too slow to answer since 13:56\. Debates still start, with Anthropic \(through Alder\) and Z\.AI \(through Cedar\)\./u);
    expect(hints().map(([when, title, body]) => [when, title, body])).toEqual([["May fix itself", "Wait for Birch", "The site keeps checking it. Last check at 14:09: no answer in time."],
      ["Before it happens", "Raise Alder's limit for today before 16:20", "It has used 86%. At this pace it is used up at about 16:20."]]);
  });
  it("a gate stopped: why, what to do, and the way to the Gates tab only for someone who has it", async () => {
    await scene("STOPPED");
    expect(verdict().why).toMatch(/^Alder's gate has been stopped since 13:50\./u);
    expect(row("anthropic").querySelector("[data-company-says]")!.textContent).toBe(`Its gate has been stopped since 13:50. ${S["staff.gates.halt.provider_unreachable.why"]}`);
    expect(hints().map(([when, title]) => [when, title])).toEqual([["Fixes it now", "Reopen Alder's gate"], ["Worth a look", "The last upload may be the cause"]]);
    expect(host.textContent).toContain(`Press "${S["staff.gates.reopen.button"]}" there and touch your key.`);
    expect(one("[data-none-stopped]")).toBeNull();
    expect(host.querySelector("a")).toBeNull();
  });
  it("the Gates tab's link opens that tab in place, without a reload that would ask for the key again", async () => {
    const pressed = vi.fn((event: Event) => event.preventDefault());
    const aside = document.createElement("div");
    aside.innerHTML = '<a id="sf-tab-gates-tab" href="?tab=gates">Gates</a><div data-team-tab="gates"><p>gates</p></div>';
    document.body.append(aside);
    aside.querySelector("a")!.addEventListener("click", pressed);
    await scene("STOPPED");
    const link = one("[data-hint=REOPEN_GATE] a") as HTMLAnchorElement;
    expect([link.textContent, link.getAttribute("href")]).toEqual(["Go to the Gates tab", "?tab=gates"]);
    const press = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => { link.dispatchEvent(press); });
    expect(press.defaultPrevented).toBe(true);
    expect(pressed).toHaveBeenCalledTimes(1);
    expect(document.activeElement?.id).toBe("sf-tab-gates-tab");
  });
  it("a gate that no plan uses is said to be out of use, and all is well", async () => {
    await scene("UNUSED");
    expect(verdict()).toEqual({ state: "All is well", head: "Nothing is failing. Nobody is waiting.", why: "" });
    expect(hints()).toEqual([]);
    const gate = row("nanogpt");
    expect([gate.querySelector(".rn-tag")!.className, gate.querySelector(".rn-tag")!.textContent, gate.querySelector("[data-company-says]")!.textContent]).toEqual(["rn-tag none", "Not in use", "No plan uses it now."]);
    expect(text("[data-limit=nanogpt] p")).toBe("No plan uses it now.");
    // The company its AIs belong to answers through the gate that is in use.
    await act(async () => root.unmount()); root = createRoot(host);
    const page = rightNowPage("LIMIT");
    await mount(server({ ...page, companies: [{ ...rightNowPage("UNUSED").companies.at(-1)!, ais: [{ model: "a-model", maker: "OpenAI" }] }, ...page.companies] }));
    expect(verdict().why).toContain("Debates still start, with OpenAI (through Birch) and Z.AI (through Cedar).");
  });
  it("no company answers: no debate can start, and one that comes back is not said to be enough", async () => {
    await scene("NONE");
    expect(verdict()).toEqual({ state: "New debates cannot start", head: "Nobody is waiting yet, but a new debate would have to wait",
      why: "No company answers, and a debate needs two. Alder has used up its limit for today, since 13:42. Birch has been too slow to answer since 13:56. Cedar's gate has not answered us since 14:02." });
    expect(hints().slice(0, 2)).toEqual([["Fixes it now", "Raise Alder's limit for today", "Then one more company answers again."],
      ["Fixes it now", "Look at Cedar's gate on the server", "It does not answer the site. Its service may have stopped. Then one more company answers again."]]);
    expect(text("[data-limit=deepinfra] p")).toBe("The gate did not answer us.");
  });
  it("a limit: used up; nearly there; what the running calls may add, once it matters; and no share yet in the day's first minute", async () => {
    const page = rightNowPage("LINE");
    const says = async (company: string, limit: Partial<RightNowCompany["limit"]>, since: string | null = at("13:42")) => {
      await act(async () => root.unmount()); root = createRoot(host);
      await mount(server({ ...page, companies: page.companies.map((each) => each.company === company ? { ...each, since, limit: { ...each.limit, ...limit } } : each) }));
      return [row(company).querySelector("[data-company-says]")!.textContent, text(`[data-limit=${company}] p`)];
    };
    expect((await says("anthropic", {}))[0]).toBe("Has used up its limit since 13:42.");
    expect((await says("anthropic", {}, null))[0]).toBe("Has used up its limit.");
    const cedar = async (limit: Partial<RightNowCompany["limit"]>) => (await says("deepinfra", limit))[1];
    expect(await cedar({ with_running_percent: 97, nearly: true })).toBe("It is nearly at its limit for today. Up to 97% with the calls still running. At this pace it is used up at about 20:30.");
    expect(await cedar({ with_running_percent: 97, nearly: true, forecast: { kind: "LASTS_THE_DAY", at: null } })).toBe("It is nearly at its limit for today. Up to 97% with the calls still running. It starts again in 9 h 50 min.");
    expect(await cedar({ with_running_percent: 58, nearly: true })).toBe("It is nearly at its limit for today. At this pace it is used up at about 20:30.");
    expect(await cedar({ with_running_percent: 70, nearly: true })).toContain("Up to 70% with the calls still running.");
    expect(await cedar({ with_running_percent: 79 })).toBe("At this pace it is used up at about 20:30.");
    expect(await cedar({ with_running_percent: 80, forecast: { kind: "LASTS_THE_DAY", at: null } })).toBe("Up to 80% with the calls still running. At this pace it lasts the day.");
    // The bar and its number stay with what is used for sure.
    expect([text("[data-limit=deepinfra] b"), one("[data-limit=deepinfra] .rn-bar span").style.width, one("[data-limit=deepinfra] .rn-bar").hasAttribute("data-hot")]).toEqual(["58%", "58%", false]);
    expect(await cedar({ used_percent: null, with_running_percent: null, forecast: { kind: "UNKNOWN", at: null } })).toBe("It starts again in 9 h 50 min.");
  });
  it("plans that differ are named apart, in the state, the headline, the reasons and what a repair brings", async () => {
    await scene("PLANS");
    expect(verdict()).toEqual({ state: "Free debates cannot start, and Paid debates have to wait or start with one company",
      head: "Nobody is waiting yet. A new Free debate would have to wait, and a new Paid debate would have to wait or start with one company.",
      why: "Free debates cannot start now: none of their AIs answers. Paid debates have to wait or start with one company: of their AIs only those of OpenAI (through Birch) answer. Alder has used up its limit for today, since 13:42. Cedar's gate has not answered us since 14:02. Debates that already run go on as far as they can." });
    expect(hints().slice(0, 2)).toEqual([["Fixes it now", "Raise Alder's limit for today", "Then two companies answer again for Paid debates, and these can start."],
      ["Fixes it now", "Look at Cedar's gate on the server", "It does not answer the site. Its service may have stopped. Then two companies answer again, and new debates can start."]]);
  });
  it("a repair that brings back one plan, while the other starts already, names that plan", async () => {
    const page = rightNowPage("LIMIT");
    const [free, paid] = page.verdict.plans;
    await mount(server({ ...page, verdict: { ...page.verdict, plans: [{ ...free!, can_start: false, can_start_with_one: true, makers_answering: ["OpenAI"] }, paid!] },
      actions: [{ ...page.actions[0]!, brings: { kind: "ENOUGH", state: "CAN_START", plans: ["free"] } }] }));
    expect(hints()[0]).toEqual(["Fixes it now", "Raise Alder's limit for today", "Then two companies answer again for Free debates, and these can start."]);
  });
  it("a company that fails and is nearly at its limit: both are said, and that raising the limit may help", async () => {
    await scene("NEARLY");
    expect([row("openai").querySelector(".rn-tag")!.textContent, row("openai").querySelector("[data-company-says]")!.textContent]).toEqual(["Failing", "Most calls have failed since 13:56."]);
    expect(text("[data-limit=openai] p")).toBe("It is nearly at its limit for today. Up to 97% with the calls still running. At this pace it is used up at about 20:30.");
    expect(hints()).toEqual([["May fix itself", "Wait for Birch", "The site keeps checking it. Last check at 14:09: its gate let nothing through. It is also nearly at its limit for today: raising it may help."]]);
  });
  it("just after 00:00 a limit used up the day before is about to start again, not a day away", async () => {
    const line = rightNowPage("LINE");
    const read = (as_of: string, read_at: string, resets_at: string) => mount(server({ ...line, as_of, read_at, resets_at }));
    await read(at("23:59"), "2026-12-22T22:00:40.000Z", "2026-12-22T22:00:00.000Z");
    expect(text("[data-limit=anthropic] p")).toBe("Used up at 13:42. Starts again in 1 min.");
    await act(async () => root.unmount()); root = createRoot(host);
    await read("2026-12-22T22:00:00.000Z", "2026-12-22T22:01:10.000Z", "2026-12-23T22:00:00.000Z");
    expect(text("[data-limit=anthropic] p")).toBe("Used up at 13:42. Starts again in 23 h 59 min.");
  });
  it("minutes without counts are left open in the graph and said, never drawn as nobody waiting", async () => {
    await scene("GAP");
    expect(all("[data-line-stretch]")).toHaveLength(2);
    expect(all("[data-line-gap]")).toHaveLength(1);
    expect(text("[data-line-gap-words]")).toBe("Nothing was counted from 13:20 to 13:35. The site was not running then, or could not write.");
    expect(rows(one("[data-right-now-line] table"))).toEqual([["13:10", "0"], ["13:20", "Not counted"], ["13:30", "Not counted"], ["13:35", "0"], ["13:40", "0"], ["13:50", "0"], ["14:00", "0"], ["14:10", "0"]]);
    // The companies' bars say it too: shaded, named in the legend, and in the numbers.
    expect(row("anthropic").querySelectorAll("[data-bar-gap]")).toHaveLength(3);
    expect(rows(row("anthropic").querySelector("table")!).slice(1, 6)).toEqual([["13:15", "26", "0"], ...["13:20", "13:25", "13:30"].map((from) => [from, "Not counted", "Not counted"]), ["13:35", "29", "0"]]);
    expect(text("[data-right-now-who] .rn-legend")).toContain("Not counted");
    expect(text("[data-change=NO_COUNTS] p")).toBe("Nothing was counted from here to 13:35.");
  });
  it("old counts: the page says so and draws no verdict and no advice", async () => {
    await scene("OLD");
    expect(verdict()).toEqual({ state: "Not known right now", head: "We cannot tell right now whether new debates can start", why: "The newest counts are from 13:50. What is shown below may be out of date." });
    expect(all("[data-tile], [data-hint], [data-none-stopped]")).toEqual([]);
    expect(text("[data-right-now-do] p")).toBe("The counts are too old to say what to do.");
    const none = server({ ...rightNowPage("OLD"), as_of: null });
    await act(async () => root.unmount()); root = createRoot(host);
    await mount(none);
    expect(verdict().why).toBe("No counts are kept yet. They are written once a minute.");
  });
  it("one plan that cannot start: with one company, or not at all; and those who wait for another reason", async () => {
    const page = rightNowPage("LINE");
    const [free, paid] = page.verdict.plans;
    const both = { ...paid!, can_start: true, can_start_with_one: false, makers_answering: ["Z.AI", "OpenAI"] };
    const none = { ...free!, can_start_with_one: false, makers_answering: [] };
    const draw = async (verdictChanges: Partial<RightNowPage["verdict"]>, waiting: Partial<RightNowPage["waiting"]> = {}) => {
      await act(async () => root.unmount()); root = createRoot(host);
      await mount(server({ ...page, verdict: { ...page.verdict, ...verdictChanges }, waiting: { ...page.waiting, ...waiting } }));
    };
    await draw({ state: "ONLY_JUST", plans: [free!, both] }, { debates: 1, digs: 0, trend: "SHRINKING", for_other_reasons: { debates: 2, digs: 0 } });
    expect(verdict().state).toBe("Some new debates have to wait or start with one company");
    expect(verdict().head).toBe("1 debate is waiting, and the line is getting shorter");
    expect(verdict().why).toMatch(/^Free debates have to wait or start with one company: of their AIs only those of Z\.AI \(through Cedar\) answer\. Alder/u);
    expect(text("[data-right-now-others]")).toBe("2 debates more wait for another reason: the site is full, an upload is under way, or their own plan has no room.");
    await draw({ state: "ONLY_JUST", plans: [free!, both] }, { debates: 0, digs: 0, trend: "EMPTY" });
    expect(verdict().head).toBe("Nobody is waiting yet, but some new debates would have to wait or start with one company");
    await draw({ state: "ONLY_JUST", plans: [none, both] }, { debates: 0, digs: 0, trend: "EMPTY" });
    expect(verdict()).toMatchObject({ state: "Some new debates cannot start", head: "Nobody is waiting yet, but some new debates would have to wait" });
    expect(verdict().why).toMatch(/^Free debates cannot start now: none of their AIs answers\. Alder/u);
    // One company is left in each plan, but not the same one; or in one plan only.
    await draw({ plans: [free!, { ...paid!, makers_answering: ["OpenAI"] }] });
    expect(verdict().state).toBe(ONE);
    expect(verdict().why).toMatch(/^Free debates have to wait or start with one company: .* Z\.AI \(through Cedar\) answer\. Paid debates have to wait or start with one company: .* OpenAI answer\. Alder/u);
    await draw({ plans: [none, paid!] });
    expect(verdict().state).toBe("Free debates cannot start, and Paid debates have to wait or start with one company");
    expect(verdict().why).toMatch(/^Free debates cannot start now: none of their AIs answers\. Paid debates have to wait or start with one company: /u);
  });
  it("every state, reason and change the server may send has its own words, in both catalogues", async () => {
    const page = rightNowPage("LINE");
    const statuses = ["AT_LIMIT", "TOO_SLOW", "BUSY", "FAILING", "GATE_STOPPED", "GATE_CLOSED", "GATE_SILENT", "NOT_IN_USE"] as const;
    const kinds = ["UPLOAD", "LIMIT_80", "LIMIT_REACHED", "LIMIT_ROOM_AGAIN", "STOPPED_ANSWERING", "ANSWERING_AGAIN", "GATE_STOPPED", "GATE_REOPENED", "LINE_STARTED", "LINE_EMPTY", "EMAIL_SENT", "NO_COUNTS"] as const;
    for (const catalog of [english, romanian]) {
      for (const status of statuses) for (const since of [null, at("13:42")]) {
        const companies = page.companies.map((each): RightNowCompany => ({ ...each, status, since, stop_reason: status === "GATE_STOPPED" ? "a_code_nobody_knows" : null, seconds: { usual: null, now: null },
          last_hour: { answered: 1, not_answered: 5, why: (["AT_LIMIT", "GATE_STOPPED", "TOO_SLOW", "BUSY", "FAILED"] as const).map((why) => ({ why, calls: 1 })) }, limit: { ...each.limit, used_percent: null } }));
        const actions = (["RAISE_LIMIT_TODAY", "REOPEN_GATE", "LOOK_AT_THE_STOP", "LOOK_AT_THE_GATE", "WAIT_FOR_COMPANY", "MORE_ROOM_FOR_GOOD"] as const).map((kind) =>
          ({ when: "NOW" as const, kind, company: "anthropic" as const, reason: status, last_check: { at: at("14:09"), answered: false, why: "GATE" as const }, days_at_limit: 2, brings: { kind: "ONE_MORE" as const, state: "ONLY_JUST" as const, plans: [] } }));
        const changes = kinds.flatMap((kind) => ["TOO_SLOW", "BUSY", "FAILING", "GATE_SILENT", "GATE_CLOSED"].map((reason) => ({ at: at("13:50"), kind, company: "openai" as const, reason, still_answering: [], email: "DAILY" as const, until: null })));
        await act(async () => root.unmount()); root = createRoot(host);
        await mount(server({ ...page, companies, actions, changes }), catalog);
        expect(host.textContent).not.toMatch(/staff\.|\{[a-zA-Z]+\}/u);
        expect(all("[data-company]")).toHaveLength(4);
      }
    }
  });
});

describe("each graph can be read without seeing it", () => {
  it("each has its numbers as a table, with named columns", async () => {
    await scene("LINE");
    const names = all("[data-numbers]").map((numbers) => numbers.querySelector("summary")!.textContent);
    expect(names).toEqual(["Show as numbers", "Show Alder as numbers", "Show Birch as numbers", "Show Cedar as numbers", "Show Dune (web search) as numbers"]);
    expect(all("svg[role=img]")).toHaveLength(names.length);
    expect(rows(one("[data-right-now-line] table")).slice(-3)).toEqual([["14:07", "5"], ["14:09", "6"], ["14:10", "6"]]);
    const alder = row("anthropic").querySelector("table")!;
    expect([...alder.querySelectorAll("th[scope=col]")].map((head) => head.textContent)).toEqual(["From", "Answered", "Not answered"]);
    expect(rows(alder)).toHaveLength(12);
    expect(rows(alder)[6]).toEqual(["13:40", "11", "14"]);
  });
  it("each says in its name what it shows", async () => {
    await scene("LINE");
    expect(one("[data-line-chart]").getAttribute("aria-label")).toBe("Waiting line from 13:10 to 14:10: nobody until 13:58, at most 6, 6 now. Use the arrow keys to read each minute.");
    expect(one("[data-company-chart=openai]").getAttribute("aria-label")).toBe("Birch, 193 calls answered and 50 not, in 5-minute bars from 13:10. Use the arrow keys to read each bar.");
  });
  it("the arrow keys walk along it from the newest point, and what they reach is said aloud", async () => {
    await scene("LINE");
    const chart = one("[data-line-chart]") as unknown as SVGSVGElement;
    const said = () => chart.parentElement!.querySelector("[aria-live]")!.textContent;
    const key = async (name: string) => { const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }); await act(async () => { chart.dispatchEvent(event); }); return event.defaultPrevented; };
    expect(chart.getAttribute("tabindex")).toBe("0");
    await act(async () => { chart.focus(); });
    expect(said()).toBe("14:10: 6 waiting");
    await key("ArrowLeft"); await key("ArrowLeft");
    expect(said()).toBe("14:08: 5 waiting");
    await key("Home"); await key("ArrowLeft");
    expect(said()).toBe("13:10: 0 waiting");
    expect(await key("Tab")).toBe(false);
    await act(async () => { chart.blur(); });
    expect(said()).toBe("");
  });
  it.each([["a phone", PHONE], ["a desktop", DESKTOP]])("on %s every mark stays inside the graph, and no two numbers cover each other", async (_name, room) => {
    width = room;
    const page = rightNowPage("LINE");
    // Four moments in the last two minutes: the hardest place for their numbers.
    const close = ["14:08", "14:08", "14:09", "14:10"].map((clock) => ({ ...page.changes.at(-1)!, at: at(clock) }));
    await mount(server({ ...page, changes: [...page.changes.slice(0, 5), ...close] }));
    for (const chart of all("svg[role=img]")) expect(chart.getAttribute("viewBox")!.split(" ")[2]).toBe(String(room));
    const circles = all("[data-line-mark] circle").map((circle) => Number(circle.getAttribute("cx")));
    expect(circles).toHaveLength(6);
    circles.forEach((circle, index) => {
      expect(circle).toBeGreaterThanOrEqual(10);
      expect(circle).toBeLessThanOrEqual(room - 10);
      if (index > 0) expect(circle - circles[index - 1]!).toBeGreaterThanOrEqual(20);
    });
  });
  it("each state has its words and a shape, not a colour alone, and nothing on the tab moves by itself", async () => {
    await scene("LINE");
    // One company left is as serious as none: a new debate has to wait, or its person settles for less.
    expect(one("[data-right-now-verdict] .rn-tag").className).toBe("rn-tag bad");
    const shapes = new Map(all("[data-company] .rn-tag").map((tag) => [tag.textContent, tag.querySelector("path")!.getAttribute("d")]));
    expect(new Set(shapes.values()).size).toBe(shapes.size);
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/60-staff.css"), "utf8").split("\n").filter((line) => /\.rn/u.test(line)).join("\n");
    expect(css).toContain(".rn-tag");
    expect(css).not.toMatch(/animation|transition/u);
  });
});

describe("who sees it, and how it keeps itself up to date", () => {
  it("draws nothing for someone the server refuses, nor where the server has no such read: the tab is then not listed", async () => {
    for (const status of [401, 403, 404]) {
      await mount(server({ status, body: { error: "STAFF_REQUEST_REFUSED" } }));
      expect(one("[data-team-tab]").childElementCount).toBe(0);
      await act(async () => root.unmount()); root = createRoot(host);
    }
  });
  it("asks nothing before the team sign-in, then reads once", async () => {
    document.cookie = `${STAFF_CSRF_COOKIE}=; Max-Age=0; Path=/; Secure`;
    holdReadableCookies(CSRF_COOKIE);
    vi.spyOn(document, "cookie", "get").mockReturnValue("");
    const api = server(rightNowPage("WELL"));
    await mount(api);
    expect(api.calls).toEqual([]);
    await act(async () => { window.dispatchEvent(new CustomEvent("debateai:staff-authority-changed", { detail: { capabilities: ["TEAM_READ"] } })); await settle(); });
    expect(api.calls).toEqual(["GET /v1/admin/right-now"]);
    await act(async () => { window.dispatchEvent(new CustomEvent("debateai:staff-authority-changed", { detail: { capabilities: [] } })); await settle(); });
    expect(one("[data-team-tab]").childElementCount).toBe(0);
  });
  it("when the unlock is needed it says so, and comes back by itself once it is given", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    await mount(server(rightNowAnswer("LOCKED"), rightNowPage("WELL")));
    expect(text("[data-right-now-said]")).toBe("Team tools are locked, so this cannot be read now. It comes back by itself once they are unlocked.");
    expect(one("[data-right-now-verdict]")).toBeNull();
    await wait(RIGHT_NOW_EVERY_MS);
    expect(text("[data-right-now-said]")).toBe("");
    expect(verdict().state).toBe("All is well");
  });
  it("reads again every 30 seconds in place: what was opened stays open, and nobody is asked to reload", async () => {
    // The page's sentence says these numbers, so they are pinned beside it.
    expect([RIGHT_NOW_EVERY_MS, RIGHT_NOW_REST_AFTER_MS]).toEqual([30_000, 15 * 60_000]);
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const api = server(rightNowPage("LINE"), rightNowPage("LIMIT"));
    await mount(api);
    const steps = one("[data-hint=RAISE_LIMIT_TODAY] details") as HTMLDetailsElement;
    steps.open = true;
    await wait(RIGHT_NOW_EVERY_MS - 1);
    expect(api.calls).toHaveLength(1);
    await wait(1);
    expect(api.calls).toHaveLength(2);
    expect(verdict().head).toBe("Nobody is waiting");
    expect(one("[data-hint=RAISE_LIMIT_TODAY] details")).toBe(steps);
    expect(steps.open).toBe(true);
    expect(host.textContent).not.toMatch(/reload/iu);
  });
  it("says when its updates rest, and goes on with the first move", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const api = server(rightNowPage("WELL"));
    await mount(api);
    await wait(RIGHT_NOW_REST_AFTER_MS);
    const before = api.calls.length;
    expect(text("[data-updates]")).toBe("Updates are waiting, because nobody has used this page for 15 minutes. Move the pointer, tap or press a key and they go on.");
    await act(async () => { window.dispatchEvent(new Event("pointermove")); await settle(); });
    expect(api.calls).toHaveLength(before + 1);
    expect(text("[data-updates]")).toBe("It updates by itself every 30 seconds.");
  });
  it("a read that fails keeps the last answer and says from when it is; the next good one takes the line away", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    await mount(server(rightNowPage("LINE"), { status: 503, body: { error: "STAFF_UNAVAILABLE" } }, rightNowPage("LINE")));
    await wait(RIGHT_NOW_EVERY_MS);
    expect(text("[data-right-now-said]")).toBe("This could not be read just now. What is shown is from 14:10. The page tries again by itself every 30 seconds.");
    expect(verdict().state).toBe(ONE);
    await wait(RIGHT_NOW_EVERY_MS);
    expect(text("[data-right-now-said]")).toBe("");
  });
  it("a first read that fails says so and tries again; a body of another shape draws nothing from itself", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    await mount(server({ status: 200, body: { companies: [] } }, rightNowPage("WELL")));
    expect(text("[data-right-now-said]")).toBe("This could not be read just now. The page tries again by itself every 30 seconds.");
    await wait(RIGHT_NOW_EVERY_MS);
    expect(verdict().state).toBe("All is well");
  });
  it("an answer that does not fit the contract is a read that failed, never half a page", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const page = rightNowPage("LINE");
    const odd = [{ ...page, extra: 1 }, { ...page, companies: [{ ...page.companies[0], status: "A_NEW_ONE" }] }, { ...page, verdict: { ...page.verdict, state: "A_NEW_ONE" } }, { ...page, line: { ...page.line, points: page.line.points.slice(1) } }, null];
    for (const body of odd) {
      await mount(server({ status: 200, body }));
      expect(text("[data-right-now-said]")).toMatch(/^This could not be read just now\./u);
      expect(one("[data-right-now-verdict]")).toBeNull();
      await act(async () => root.unmount()); root = createRoot(host);
    }
    await mount(server(page, { status: 200, body: odd[1] }));
    await wait(RIGHT_NOW_EVERY_MS);
    expect(text("[data-right-now-said]")).toContain("What is shown is from 14:10.");
    expect(all("[data-company]")).toHaveLength(4);
  });
  const refusal = (status: number) => ({ status, body: { error: "STAFF_REQUEST_REFUSED" } });
  const KEPT = "This could not be read just now. What is shown is from 14:10. The page tries again by itself every 30 seconds.";
  it.each([401, 403, 404])("one %i between good answers keeps the last one on screen, says it was not read, and goes on reading", async (status) => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const api = server(rightNowPage("LINE"), refusal(status), rightNowPage("WELL"), refusal(status), rightNowPage("WELL"));
    await mount(api);
    await wait(RIGHT_NOW_EVERY_MS);
    expect([text("[data-right-now-said]"), verdict().state]).toEqual([KEPT, ONE]);
    await wait(RIGHT_NOW_EVERY_MS);
    expect([text("[data-right-now-said]"), verdict().state]).toEqual(["", "All is well"]);
    // A good answer in between starts the count anew: the next single refusal is again only one.
    await wait(RIGHT_NOW_EVERY_MS);
    expect([text("[data-right-now-said]"), verdict().state]).toEqual([KEPT, "All is well"]);
    await wait(RIGHT_NOW_EVERY_MS);
    expect(text("[data-right-now-said]")).toBe("");
    expect(api.calls).toHaveLength(5);
  });
  it.each([403, 404])("refused twice in a row with %i, the tab is gone and nothing more is asked", async (status) => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const api = server(rightNowPage("WELL"), refusal(status));
    await mount(api);
    await wait(RIGHT_NOW_EVERY_MS);
    expect(one("[data-right-now-verdict]")).not.toBeNull();
    await wait(RIGHT_NOW_EVERY_MS);
    expect(one("[data-team-tab]").childElementCount).toBe(0);
    await wait(10 * RIGHT_NOW_EVERY_MS);
    expect(api.calls).toHaveLength(3);
  });
  it("a server that cannot answer is never a refusal, however often, and a refusal after it is again only one", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const down = { status: 503, body: { error: "STAFF_UNAVAILABLE" } };
    await mount(server(rightNowPage("LINE"), refusal(403), down, down, refusal(403), down));
    for (let turn = 0; turn < 6; turn += 1) {
      await wait(RIGHT_NOW_EVERY_MS);
      expect([text("[data-right-now-said]"), verdict().state]).toEqual([KEPT, ONE]);
    }
  });
  it("a first read refused leaves no tab and asks nothing more, also after a first read that failed", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const api = server(refusal(403), rightNowPage("WELL"));
    await mount(api);
    await wait(10 * RIGHT_NOW_EVERY_MS);
    expect([one("[data-team-tab]").childElementCount, api.calls.length]).toEqual([0, 1]);
    await act(async () => root.unmount()); root = createRoot(host);
    await mount(server({ status: 503, body: { error: "STAFF_UNAVAILABLE" } }, refusal(403)));
    expect(text("[data-right-now-said]")).toMatch(/^This could not be read just now\./u);
    await wait(RIGHT_NOW_EVERY_MS);
    expect(one("[data-team-tab]").childElementCount).toBe(0);
  });
  it("after a sign-out the next session's first read decides anew: refused once, it sees no tab", async () => {
    const api = server(rightNowPage("WELL"), refusal(403));
    await mount(api);
    const authority = async (capabilities: string[]) => { await act(async () => { window.dispatchEvent(new CustomEvent("debateai:staff-authority-changed", { detail: { capabilities } })); await settle(); }); };
    await authority([]);
    await authority(["TEAM_READ"]);
    expect([api.calls.length, one("[data-team-tab]").childElementCount]).toEqual([2, 0]);
  });
  it("a finger can hit every link and every \"Show\" line on the tab", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/design/screens/60-staff.css"), "utf8");
    expect(css).toMatch(/^\.rn a\.link\{display:inline-flex;align-items:center;min-height:44px\}$/mu);
    expect(css).toMatch(/^\.rn-more > summary\{min-height:44px;/mu);
  });
  it("a team session that ends while the page is read is said at the second refusal, and nothing more is asked", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-22T12:10:20Z") });
    const api = server(rightNowPage("WELL"), { status: 401, body: { error: "STAFF_AUTHORITY_INVALID" } });
    await mount(api);
    await wait(2 * RIGHT_NOW_EVERY_MS);
    // The access card still says "Verified" then and offers no way to verify, so the tab says so and has the way itself.
    expect(text("[data-right-now-said] p")).toBe("Your team session has ended, so this tab no longer updates. \"Your access\" may still say \"Verified\": that is from before.");
    const again = one("[data-right-now-said] a");
    expect([again.textContent, again.getAttribute("href")]).toEqual(["Verify your security key again", "/admin/team?tab=right-now"]);
    expect(one("[data-right-now-verdict]")).toBeNull();
    await wait(10 * RIGHT_NOW_EVERY_MS);
    expect(api.calls).toHaveLength(3);
  });
  it("the state is announced when it changes, never the counts that move with each read", async () => {
    await scene("LINE");
    const live = all("[role=status]").map((each) => each.textContent);
    expect(live).toEqual(["", ONE]);
  });
});
