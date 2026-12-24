import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AskClarifyResponseSchema, AskRequestSchema, assumedPurposeAnswersOf, askQuestionMaxBytes, FREE_PUBLIC_NOTICE_REQUIRED, PurposeAnswerSchema, SignedStartMenuSchema, START_PATHS_INVALID,
  START_PATHS_NARROWED, START_PATHS_STALE, StartCheckEventSchema, StartCheckRequestSchema, StartCombineResponseSchema, StartFitResponseSchema,
  StartListsEventSchema, StartListsRequestSchema, StartMergeEventSchema, StartStepRoomSchema,
  type AskRequest, type SignedStartList, type SignedStartMenu, type StartCheckEvent, type StartListsEvent, type StartListsRequest
} from "../../packages/contract/src/index.js";
import { parseStartStepFrames } from "../../packages/contract/src/client.js";
import { ASK_CLARIFY_GO_ON_MS } from "../../apps/ui/lib/v4/clarifyWait.js";

/*
 * V4 start step, Task 80 (items ask-f9, choose-d2, ask-f2; owner answers Q8 and Q14; Task 76d's clarify members; 4 Nov night: ask-d3,
 * read-f1, read-f3): the mock API plays the step before Start for the click-test. The module is read fresh for each case (its
 * readings, counters and room scene are the mock's life). The routes run on a stand-in request and answer, under fake timers, as the
 * mock's server hands them over; server.ts listens when it is imported, so its wiring is read as source, as v4-mock-api does.
 */
type Mock = typeof import("../../tools/v4-mock-api/start-step.js");
type Timed = Readonly<{ atMs: number; event: StartListsEvent }>;
const T0 = Date.parse("2026-11-06T10:00:00.000Z");
const QUESTION = "Should towns close their centres to cars at weekends?";
const LISTS = "/v1/asks/paths/lists";

let mock: Mock;
beforeEach(async () => {
  vi.stubEnv("MOCK_QUIET", "1");
  vi.resetModules();
  mock = await import("../../tools/v4-mock-api/start-step.js");
  vi.useFakeTimers({ now: T0, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

/** A posted body, handed over once the route listens for its end (as a socket's arrives). */
function fakeRequest(body: unknown): IncomingMessage {
  const request = new EventEmitter() as EventEmitter & { method: string; url: string; headers: Record<string, string>; destroy(): void };
  Object.assign(request, { method: "POST", url: "/", headers: {}, destroy: () => undefined });
  const on = request.on.bind(request);
  request.on = ((event: string, listener: (...args: unknown[]) => void) => {
    on(event, listener);
    if (event === "end") void Promise.resolve().then(() => { request.emit("data", Buffer.from(JSON.stringify(body))); request.emit("end"); });
    return request;
  }) as typeof request.on;
  return request as unknown as IncomingMessage;
}

class FakeResponse extends EventEmitter {
  statusCode = 0;
  headers: Record<string, unknown> = {};
  text = "";
  headersSent = false;
  writableEnded = false;
  destroyed = false;
  writeHead(status: number, headers: Record<string, unknown> = {}): this {
    this.statusCode = status;
    this.headers = headers;
    this.headersSent = true;
    return this;
  }
  write(chunk: string): boolean {
    this.text += chunk;
    return true;
  }
  end(chunk?: string): this {
    if (chunk !== undefined) this.text += chunk;
    this.writableEnded = true;
    this.emit("close");
    return this;
  }
}

/** One POST through the mock's start-step routes, run on for `runMs` of fake time. */
async function post(path: string, body: unknown, runMs: number, plan: "PLUS" | "FREE" = "PLUS"): Promise<FakeResponse> {
  const res = new FakeResponse();
  const handled = mock.routeStartStep(fakeRequest(body), res as unknown as ServerResponse, path, "POST", { plan });
  await vi.advanceTimersByTimeAsync(runMs);
  expect(await handled).toBe(true);
  return res;
}
const framesOf = (res: FakeResponse): readonly Readonly<{ event: string; data: unknown }>[] => parseStartStepFrames(`${res.text}\n\n`).events;
const listEventsOf = (res: FakeResponse): StartListsEvent[] => framesOf(res).map((one) => StartListsEventSchema.parse(one));
const checkEventsOf = (res: FakeResponse): StartCheckEvent[] => framesOf(res).map((one) => StartCheckEventSchema.parse(one));
const jsonOf = (res: FakeResponse): unknown => JSON.parse(res.text);

/*
 * Intent first (plan 2026-12-21, Task 9): the check at Next is its own call (POST /v1/asks/paths/check), and the lists are posted later
 * with the signed check, the question box as it stands and every answer (`StartListsRequestSchema`).
 */
const CHECK = "/v1/asks/paths/check";
/** The check at Next for a line: its signed check token (the check comes first, then one end DONE). */
async function checkOf(line: string, plan: "PLUS" | "FREE" = "PLUS", extra: Readonly<Record<string, unknown>> = {}): Promise<string> {
  const events = checkEventsOf(await post(CHECK, StartCheckRequestSchema.parse({ question_line: line, reading_level: "plain", ...extra }), 2_000, plan));
  expect(events.map((one) => one.event)).toEqual(["check", "end"]);
  expect(events[1]).toEqual({ event: "end", data: { reason: "DONE" } });
  return events[0]!.event === "check" ? events[0]!.data.check_ref : "";
}
/** The lists body, as the page posts it at "Show me the paths": by default the box holds the bare line and no answer was given. */
const listsBody = (line: string, check: string, extra: Readonly<Record<string, unknown>> = {}): StartListsRequest =>
  StartListsRequestSchema.parse({ question_line: line, check, reading_level: "plain", box_line: line, said: { answers: [] }, ...extra });
const viewpointTitlesOf = (events: readonly StartListsEvent[]): string[] => events.flatMap((one) =>
  (one.event === "list" || one.event === "late_list" ? one.data.list.list.viewpoints.map((viewpoint) => viewpoint.title) : []));

const listsOf = (script: readonly Timed[], name: "list" | "late_list"): SignedStartList[] =>
  script.flatMap((one) => (one.event.event === name ? [one.event.data.list] : []));
const checkRefOf = (script: readonly Timed[]): string => {
  const first = script[0]!.event;
  if (first.event !== "check") throw new Error("the check comes first");
  return first.data.check_ref;
};
const BASE_ASK = {
  question_line: QUESTION, risk_tier: "standard", tier_source: "MACHINE_DEFAULT", tier_provenance_ref: "test:v4-mock-start-step",
  composition_budget_tier: "medium", depth_params: { depth: 1, answerLength: "short" }, decision_scope: "personal",
  as_of: "2026-11-06T10:00:00.000Z", steering_presets: [], plan_tier: "premium", steering_annotations: [], site_language: "en"
};
function askWithPaths(input: Readonly<{ line: string; checkRef: string; menu: SignedStartMenu; count: number; width: number }>): AskRequest {
  return AskRequestSchema.parse({
    ...BASE_ASK, question_line: input.line, start_check: { ref: input.checkRef },
    start_paths: { source: "MENU", menu: input.menu, width: input.width, chosen_by: "PERSON",
      paths: input.menu.menu.paths.slice(0, input.count).map((path) => ({ title: path.title, question: path.question,
        members: path.viewpoint_ids.map((viewpoint_id) => ({ viewpoint_id })) })) }
  });
}

describe("V4 mock API: the lists before Start (Task 80)", () => {
  it("each scene keeps the stream's order: the check first, one end last, at most one cut after a list, no list after the cut", () => {
    for (const plan of ["PLUS", "FREE"] as const) {
      for (const scene of ["", " #slowpaths", " #failpaths", " #fewpaths"]) {
        const label = `${plan}${scene}`;
        const script = mock.mockStartListsScript(`${QUESTION}${scene}`, plan);
        for (const one of script) expect(StartListsEventSchema.safeParse(one.event).success, label).toBe(true);
        const names = script.map((one) => one.event.event);
        expect(script.map((one) => one.atMs), label).toEqual([...script.map((one) => one.atMs)].sort((a, b) => a - b));
        expect(names[0], label).toBe("check");
        expect(names.filter((name) => name === "end"), label).toEqual(["end"]);
        expect(names.at(-1), label).toBe("end");
        const cuts = names.flatMap((name, at) => (name === "cut" ? [at] : []));
        expect(cuts.length, label).toBeLessThanOrEqual(1);
        if (cuts.length === 1) {
          expect(names.indexOf("list"), label).toBeGreaterThan(-1);
          expect(names.indexOf("list"), label).toBeLessThan(cuts[0]!);
          expect(names.slice(cuts[0]), label).not.toContain("list");
        } else {
          expect(names, label).not.toContain("late_list");
        }
        const check = script[0]!.event;
        const seats = scene === " #fewpaths" ? 1 : plan === "PLUS" ? 4 : 2;
        expect(check.event === "check" ? check.data.seats : null, label).toBe(seats);
      }
    }
  });

  it("the default scene: the check at 600 ms, lists at 2, 4 and 6 s, the cut at 6 s and a late list at 12 s; Free has two seats", () => {
    const plus = mock.mockStartListsScript(QUESTION, "PLUS");
    expect(plus.filter((one) => one.event.event !== "progress").map((one) => [one.event.event, one.atMs])).toEqual([
      ["check", 600], ["list", 2_000], ["list", 4_000], ["list", 6_000], ["cut", 6_000], ["late_list", 12_000], ["end", 12_000]]);
    expect(plus.find((one) => one.event.event === "cut")!.event).toEqual({ event: "cut", data: { lists_in: 3 } });
    expect(plus.filter((one) => one.event.event === "progress").map((one) => one.event.data)).toEqual(
      [1, 2, 3, 4].map((answered) => ({ answered, of: 4 })));
    const free = mock.mockStartListsScript(QUESTION, "FREE");
    expect(free[0]!.event).toMatchObject({ event: "check", data: { seats: 2 } });
    expect(listsOf(free, "list").map((one) => one.list.list_no)).toEqual([1, 2]);
    expect(listsOf(free, "late_list")).toEqual([]);
  });

  it("#slowpaths waits 20, 40, 70 and 95 s with the cut at 30 s; #failpaths ends NO_LISTS at 3 s; #fewpaths has one seat", () => {
    const slow = mock.mockStartListsScript(`${QUESTION} #slowpaths`, "PLUS");
    expect(slow.filter((one) => ["list", "cut", "late_list", "end"].includes(one.event.event)).map((one) => [one.event.event, one.atMs])).toEqual([
      ["list", 20_000], ["cut", 30_000], ["late_list", 40_000], ["late_list", 70_000], ["late_list", 95_000], ["end", 95_000]]);
    const fail = mock.mockStartListsScript(`${QUESTION} #failpaths`, "PLUS");
    expect(fail.slice(-2).map((one) => [one.event, one.atMs])).toEqual([
      [{ event: "none", data: { reason: "NO_LISTS" } }, 3_000], [{ event: "end", data: { reason: "NONE" } }, 3_000]]);
    expect(fail.map((one) => one.event.event)).not.toContain("list");
    const few = mock.mockStartListsScript(`${QUESTION} #fewpaths`, "FREE");
    expect(listsOf(few, "list")).toHaveLength(1);
    expect(few.find((one) => one.event.event === "cut")!.event).toEqual({ event: "cut", data: { lists_in: 1 } });
  });
});

describe("V4 mock API: the merge, combine and fit (Task 80)", () => {
  it("menus parse; a late revision keeps every earlier path byte for byte and adds new ones at the end", () => {
    const script = mock.mockStartListsScript(QUESTION, "PLUS");
    const first = mock.mockStartMenu(listsOf(script, "list"), null);
    expect(first.source).toBe("AI");
    expect(SignedStartMenuSchema.safeParse(first.menu).success).toBe(true);
    expect(first.menu.menu.revision).toBe(1);
    expect(first.menu.menu.paths.some((path) => path.put_together)).toBe(true);
    expect(first.menu.menu.repeats.length).toBeGreaterThan(0);
    expect(first.menu.menu.paths.length).toBeGreaterThanOrEqual(7);
    const late = listsOf(script, "late_list");
    expect(late).toHaveLength(1);
    const second = mock.mockStartMenu(late, first.menu);
    expect(SignedStartMenuSchema.safeParse(second.menu).success).toBe(true);
    expect(second.menu.menu.revision).toBe(2);
    expect(second.menu.menu.menu_id).toBe(first.menu.menu.menu_id);
    const before = first.menu.menu.paths;
    expect(JSON.stringify(second.menu.menu.paths.slice(0, before.length))).toBe(JSON.stringify(before));
    const added = second.menu.menu.paths.slice(before.length);
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((path) => path.is_new)).toBe(true);
    expect(JSON.stringify(second.menu.menu.cards)).toBe(JSON.stringify(first.menu.menu.cards));
  });

  it("one list is merged by the AI too, with cards and suggestions", () => {
    const few = mock.mockStartListsScript(`${QUESTION} #fewpaths`, "PLUS");
    const merged = mock.mockStartMenu(listsOf(few, "list"), null);
    expect(merged.source).toBe("AI");
    expect(SignedStartMenuSchema.safeParse(merged.menu).success).toBe(true);
    expect(merged.menu.menu.paths.some((path) => path.put_together)).toBe(true);
    expect(merged.menu.menu.cards.length).toBeGreaterThan(0);
    expect(merged.menu.menu.suggestions.length).toBeGreaterThan(0);
  });

  it("combine: the AI's words with a signed reference, or NONE with #failcombine", () => {
    const script = mock.mockStartListsScript(QUESTION, "PLUS");
    const checkRef = checkRefOf(script);
    const members = [
      { viewpoint_id: "pt11", pick_no: null, title: "The cost over ten years", question: "What would it cost?" },
      { viewpoint_id: null, pick_no: null, title: null, question: "My own worry: the shops in the centre." }
    ];
    const context = { kind: "MENU" as const, question_line: QUESTION, check_ref: checkRef, menu_id: "A".repeat(22) };
    const combined = StartCombineResponseSchema.parse(mock.mockStartCombine({ context, reading_level: "plain", members }));
    expect(combined.source).toBe("AI");
    const none = mock.mockStartCombine({ context: { ...context, question_line: `${QUESTION} #failcombine` }, reading_level: "plain", members });
    expect(StartCombineResponseSchema.parse(none).source).toBe("NONE");
  });

  it("fit: the first path sharing a word of four letters or more, else none", () => {
    const script = mock.mockStartListsScript(QUESTION, "PLUS");
    const request = { question_line: QUESTION, check_ref: checkRefOf(script), reading_level: "plain" as const,
      own_text: "The shops would lose customers, and the cost falls on them.",
      paths: [{ key: "kp01", title: "What it really costs", question: "What would it cost over the years?" },
        { key: "kp02", title: "Who gains and who loses", question: "Who would be better off?" }] };
    expect(StartFitResponseSchema.parse(mock.mockStartFit(request))).toEqual({ source: "AI", fits_key: "kp01" });
    expect(mock.mockStartFit({ ...request, own_text: "Noise at night." })).toEqual({ source: "AI", fits_key: null });
  });
});

describe("V4 mock API: the step's routes (Task 80)", () => {
  it("the same words twice read once: the second post replays the same lists, and no counter or usage moves (ask-f9)", async () => {
    const body = listsBody(QUESTION, await checkOf(QUESTION));
    const first = await post(LISTS, body, 13_000);
    expect(first.statusCode).toBe(200);
    expect(String(first.headers["content-type"])).toContain("text/event-stream");
    const events = listEventsOf(first);
    expect(events[0]!.event).toBe("check");
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(mock.startStepCounters()).toEqual({ lists: 1, merges: 0, combines: 0, fits: 0 });
    const used = mock.startStepUsedPercent();
    expect(used).toBeGreaterThan(0);
    const again = await post(LISTS, body, 0);
    expect(listEventsOf(again)).toEqual(events);
    expect(mock.startStepCounters().lists).toBe(1);
    expect(mock.startStepUsedPercent()).toBe(used);
  });

  it("the merge streams its menu and ends DONE; the same merge again is not counted; combine and fit answer JSON and count", async () => {
    const lists = await post(LISTS, listsBody(QUESTION, await checkOf(QUESTION)), 13_000);
    const events = listEventsOf(lists);
    const checkRef = events[0]!.event === "check" ? events[0]!.data.check_ref : "";
    const inByCut = events.flatMap((one) => (one.event === "list" ? [one.data.list] : []));
    const merge = { question_line: QUESTION, check_ref: checkRef, reading_level: "plain", lists: inByCut };
    const menuRes = await post("/v1/asks/paths/merge", merge, 5_000);
    const frames = framesOf(menuRes).map((one) => StartMergeEventSchema.parse(one));
    expect(frames.map((one) => one.event)).toEqual(["menu", "end"]);
    expect(frames[1]).toEqual({ event: "end", data: { reason: "DONE" } });
    await post("/v1/asks/paths/merge", merge, 5_000);
    expect(mock.startStepCounters().merges).toBe(1);
    const menu = frames[0]!.event === "menu" ? frames[0]!.data.menu : null;
    const combine = await post("/v1/asks/paths/combine", { context: { kind: "MENU", question_line: QUESTION, check_ref: checkRef, menu_id: menu!.menu.menu_id },
      reading_level: "plain", members: [{ viewpoint_id: "pt12", pick_no: null, title: "Who gains and who loses", question: "Who gains?" },
        { viewpoint_id: "pt14", pick_no: null, title: "What the evidence says so far", question: "What do studies say?" }] }, 5_000);
    expect(StartCombineResponseSchema.parse(jsonOf(combine)).source).toBe("AI");
    const fit = await post("/v1/asks/paths/fit", { question_line: QUESTION, check_ref: checkRef, reading_level: "plain", own_text: "What studies say",
      paths: [{ key: "kp04", title: "What the evidence says so far", question: "What do studies say?" }] }, 5_000);
    expect(StartFitResponseSchema.parse(jsonOf(fit))).toEqual({ source: "AI", fits_key: "kp04" });
    expect(mock.startStepCounters()).toEqual({ lists: 1, merges: 1, combines: 1, fits: 1 });
  });

  it("#mix: the check at Next asks for the language first, the choice is checked again, and the lists read under it", async () => {
    const offered = checkEventsOf(await post(CHECK, { question_line: `${QUESTION} #mix`, reading_level: "plain" }, 2_000));
    expect(offered.map((one) => one.event)).toEqual(["language_offer", "end"]);
    expect(offered[1]).toEqual({ event: "end", data: { reason: "LANGUAGE_CHOICE" } });
    const offer = offered[0]!.event === "language_offer" ? offered[0]!.data.offer : null;
    const choice = { question_language_choice: { check_ref: offer!.check_ref, choice: "USE_REWRITE", original_question_line: `${QUESTION} #mix` } };
    const check = await checkOf(offer!.proposed_question, "PLUS", choice);
    expect(mock.startStepCounters().lists).toBe(0);
    const chosen = listEventsOf(await post(LISTS, listsBody(offer!.proposed_question, check, choice), 13_000));
    expect(chosen[0]).toMatchObject({ event: "check", data: { check_ref: check } });
    expect(chosen.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(mock.startStepCounters().lists).toBe(1);
  });

  it("the check at Next is its own call: the signed check and one end, no list, nothing counted; the same words get the same check", async () => {
    const res = await post(CHECK, { question_line: QUESTION, reading_level: "plain" }, 2_000);
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-type"])).toContain("text/event-stream");
    const events = checkEventsOf(res);
    expect(events).toEqual([{ event: "check", data: { check_ref: expect.any(String), language: { code: "en", name: "English" }, seats: 4 } },
      { event: "end", data: { reason: "DONE" } }]);
    expect(mock.startStepCounters()).toEqual({ lists: 0, merges: 0, combines: 0, fits: 0 });
    expect(mock.startStepUsedPercent()).toBe(0);
    expect(await checkOf(QUESTION)).toBe(events[0]!.event === "check" ? events[0]!.data.check_ref : null);
    // Free has two seats, #fewpaths one; another line gets another check.
    expect(checkEventsOf(await post(CHECK, { question_line: QUESTION, reading_level: "plain" }, 2_000, "FREE"))[0]).toMatchObject({ data: { seats: 2 } });
    expect(checkEventsOf(await post(CHECK, { question_line: `${QUESTION} #fewpaths`, reading_level: "plain" }, 2_000))[0]).toMatchObject({ data: { seats: 1 } });
    expect(await checkOf(`${QUESTION} Really?`)).not.toBe(await checkOf(QUESTION));
  });

  it("the check refuses a body that is not the contract's: the lists' members (box_line) are not the check's", async () => {
    const res = await post(CHECK, { question_line: QUESTION, reading_level: "plain", box_line: QUESTION }, 2_000);
    expect(res.statusCode).toBe(400);
    expect(jsonOf(res)).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
  });

  it("the lists need the signed check, the box line and what was said: the body read at Next alone is refused 400", async () => {
    const check = await checkOf(QUESTION);
    const whole = listsBody(QUESTION, check);
    for (const without of ["check", "box_line", "said"] as const) {
      const { [without]: _left, ...body } = whole;
      const res = await post(LISTS, body, 2_000);
      expect(res.statusCode, without).toBe(400);
      expect(jsonOf(res), without).toEqual({ error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" });
    }
    expect((await post(LISTS, { question_line: QUESTION, reading_level: "plain" }, 2_000)).statusCode).toBe(400);
    expect(mock.startStepCounters().lists).toBe(0);
  });

  it("the posted check is read back before the stream: another line's or another plan's is STALE (409), one the mock never wrote INVALID (400)", async () => {
    const check = await checkOf(QUESTION);
    const otherLine = await post(LISTS, listsBody(`${QUESTION} Really?`, check), 2_000);
    expect([otherLine.statusCode, jsonOf(otherLine)]).toEqual([409, { error: START_PATHS_STALE, message: START_PATHS_STALE }]);
    const otherPlan = await post(LISTS, listsBody(QUESTION, check), 2_000, "FREE");
    expect([otherPlan.statusCode, jsonOf(otherPlan)]).toEqual([409, { error: START_PATHS_STALE, message: START_PATHS_STALE }]);
    const notOurs = await post(LISTS, listsBody(QUESTION, "AAAA.other"), 2_000);
    expect([notOurs.statusCode, jsonOf(notOurs)]).toEqual([400, { error: START_PATHS_INVALID, message: START_PATHS_INVALID }]);
    // A list's reference is not a check.
    const script = mock.mockStartListsScript(QUESTION, "PLUS");
    const listRef = listsOf(script, "list")[0]!.ref;
    expect((await post(LISTS, listsBody(QUESTION, listRef), 2_000)).statusCode).toBe(400);
    expect(mock.startStepCounters().lists).toBe(0);
  });

  it("the lists read the answers: one viewpoint's title holds the first answer said, the lists stream echoes the posted check", async () => {
    const check = await checkOf(QUESTION);
    const answers = [PurposeAnswerSchema.parse({ question: "What do you want the answer for?", answer: "To decide how to vote" }),
      PurposeAnswerSchema.parse({ question: "Over what time?", answer: "The next 25 years", assumed: true })];
    const box = `${QUESTION} I want it to decide how to vote.`;
    const said = listEventsOf(await post(LISTS, listsBody(QUESTION, check, { box_line: box, said: { answers } }), 13_000));
    expect(said[0]).toEqual({ event: "check", data: { check_ref: check, language: { code: "en", name: "English" }, seats: 4 } });
    expect(said.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(viewpointTitlesOf(said).filter((title) => title.includes("To decide how to vote"))).toHaveLength(1);
    expect(viewpointTitlesOf(said).some((title) => title.includes("The next 25 years"))).toBe(false);
    // With nothing said, no title holds an answer; the lists are another reading.
    const plain = listEventsOf(await post(LISTS, listsBody(QUESTION, check), 13_000));
    expect(viewpointTitlesOf(plain).some((title) => title.includes("To decide how to vote"))).toBe(false);
    expect(mock.startStepCounters().lists).toBe(2);
    // The same box and answers again: replayed, not counted; another first answer: a new reading that holds it.
    expect(listEventsOf(await post(LISTS, listsBody(QUESTION, check, { box_line: box, said: { answers } }), 0))).toEqual(said);
    expect(mock.startStepCounters().lists).toBe(2);
    const other = [{ question: "What do you want the answer for?", answer: "To write about it" }];
    const changed = listEventsOf(await post(LISTS, listsBody(QUESTION, check, { box_line: box, said: { answers: other } }), 13_000));
    expect(viewpointTitlesOf(changed).filter((title) => title.includes("To write about it"))).toHaveLength(1);
    expect(mock.startStepCounters().lists).toBe(3);
    // A long answer is cut to a title's length at a word edge; every event is still the contract's.
    const long = [{ question: "What do you want the answer for?", answer: `To ${"really ".repeat(30)}decide` }];
    const cut = listEventsOf(await post(LISTS, listsBody(QUESTION, check, { said: { answers: long } }), 13_000));
    expect(viewpointTitlesOf(cut).some((title) => title.includes("To really really"))).toBe(true);
  });

  it("an outcome answer with its result mark and brief is read as any answer (the page sends it as it sends it at Start)", async () => {
    const reply = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: QUESTION, with_outcome: true }).body);
    if (reply.source !== "AI" || reply.outcome === undefined) throw new Error("an outcome question");
    const at = reply.outcome.briefs.findIndex((brief) => brief !== null);
    const answer = PurposeAnswerSchema.parse({ question: reply.outcome.text, answer: reply.outcome.answers[at]!, result: true, brief: reply.outcome.briefs[at]! });
    const check = await checkOf(QUESTION);
    const events = listEventsOf(await post(LISTS, listsBody(QUESTION, check, { said: { answers: [answer] } }), 13_000));
    expect(events.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(viewpointTitlesOf(events).filter((title) => title.includes(reply.outcome!.answers[at]!))).toHaveLength(1);
  });

  it("a Free person's box line or answers saying #personal are refused as the check refuses them, before any list and with no check first", async () => {
    const refused = { event: "refused", data: { status: 422, body: { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED",
      kind: "PERSONAL_DETAILS", screen: "REFUSE", emergency_number: false } } };
    const check = await checkOf(QUESTION, "FREE");
    const inBox = listEventsOf(await post(LISTS, listsBody(QUESTION, check, { box_line: `${QUESTION} My neighbour #personal(Ask it plainly.)` }), 5_000, "FREE"));
    // The wording offered instead is left out: no box holds the text the lists would read.
    expect(inBox).toEqual([refused, { event: "end", data: { reason: "REFUSED" } }]);
    const answers = [{ question: "Who is this about?", answer: "My neighbour", brief: "Name them #personal", result: true }];
    expect(listEventsOf(await post(LISTS, listsBody(QUESTION, check, { said: { answers } }), 5_000, "FREE"))).toEqual(
      [refused, { event: "end", data: { reason: "REFUSED" } }]);
    expect(mock.startStepCounters().lists).toBe(0);
    // A paid person's text is not public: read as before.
    const paid = await checkOf(QUESTION, "PLUS");
    expect(listEventsOf(await post(LISTS, listsBody(QUESTION, paid, { box_line: `${QUESTION} #personal` }), 13_000))[0]!.event).toBe("check");
  });

  it("the merge reads lists of one box material only: lists written for other answers beside them are STALE (409)", async () => {
    const check = await checkOf(QUESTION);
    const listsFor = async (answer: string): Promise<SignedStartList[]> => listEventsOf(await post(LISTS, listsBody(QUESTION, check,
      { said: { answers: [{ question: "What do you want the answer for?", answer }] } }), 13_000)).flatMap((one) => (one.event === "list" ? [one.data.list] : []));
    const vote = await listsFor("To decide how to vote");
    const write = await listsFor("To write about it");
    const merge = (lists: readonly SignedStartList[]) => ({ question_line: QUESTION, check_ref: check, reading_level: "plain", lists });
    const mixed = await post("/v1/asks/paths/merge", merge([vote[0]!, write[1]!]), 5_000);
    expect([mixed.statusCode, jsonOf(mixed)]).toEqual([409, { error: START_PATHS_STALE, message: START_PATHS_STALE }]);
    expect(mock.startStepCounters().merges).toBe(0);
    const one = framesOf(await post("/v1/asks/paths/merge", merge(vote), 5_000)).map((frame) => StartMergeEventSchema.parse(frame));
    expect(one.map((frame) => frame.event)).toEqual(["menu", "end"]);
    // A late merge whose menu was written from other answers is STALE too.
    const menu = one[0]!.event === "menu" ? one[0]!.data.menu : null;
    const late = await post("/v1/asks/paths/merge", { ...merge([write[2]!]), prior_menu: menu }, 5_000);
    expect(late.statusCode).toBe(409);
    expect(mock.startStepCounters().merges).toBe(1);
  });

  it("answers no other route", async () => {
    const res = new FakeResponse();
    expect(await mock.routeStartStep(fakeRequest({}), res as unknown as ServerResponse, "/v1/asks/room", "GET")).toBe(false);
    expect(res.headersSent).toBe(false);
  });

  it("the merged menu gives the viewpoint that says the first answer back a path of its own", async () => {
    const check = await checkOf(QUESTION);
    const said = listEventsOf(await post(LISTS, listsBody(QUESTION, check,
      { said: { answers: [{ question: "What do you want the answer for?", answer: "To decide how to vote" }] } }), 13_000));
    const lists = said.flatMap((one) => (one.event === "list" ? [one.data.list] : []));
    const frames = framesOf(await post("/v1/asks/paths/merge", { question_line: QUESTION, check_ref: check, reading_level: "plain", lists }, 5_000))
      .map((frame) => StartMergeEventSchema.parse(frame));
    const menu = frames[0]!.event === "menu" ? frames[0]!.data.menu.menu : null;
    const echoed = menu!.paths.filter((path) => path.viewpoint_ids.includes("pt16"));
    expect(echoed).toEqual([expect.objectContaining({ viewpoint_ids: ["pt16"], put_together: false, is_new: false })]);
    expect(echoed[0]!.title).toContain("To decide how to vote");
  });
});

/*
 * Fix round 1 (Task 9): the merge and the combine read their references back as the API's do (signing.ts verifyStartMergeRequest and
 * verifyStartCheck), before anything is counted: the status and the reason the API answers.
 */
describe("V4 mock API: the merge and combine verify the check as the API does (Task 9, fix round 1)", () => {
  const MERGE = "/v1/asks/paths/merge";
  const COMBINE = "/v1/asks/paths/combine";
  const invalid = [400, { error: START_PATHS_INVALID, message: START_PATHS_INVALID }];
  const stale = [409, { error: START_PATHS_STALE, message: START_PATHS_STALE }];
  const answered = (res: FakeResponse) => [res.statusCode, jsonOf(res)];
  /** A reading as the page has it: its check and the lists in by the cut, from the mock's own routes. */
  async function reading(line = QUESTION): Promise<Readonly<{ check: string; lists: SignedStartList[] }>> {
    const check = await checkOf(line);
    const events = listEventsOf(await post(LISTS, listsBody(line, check), 13_000));
    return { check, lists: events.flatMap((one) => (one.event === "list" ? [one.data.list] : [])) };
  }
  const mergeOf = (check: string, lists: readonly SignedStartList[], extra: Readonly<Record<string, unknown>> = {}) =>
    ({ question_line: QUESTION, check_ref: check, reading_level: "plain", lists, ...extra });
  const nothingCounted = () => expect([mock.startStepCounters().merges, mock.startStepCounters().combines]).toEqual([0, 0]);

  it("a merge whose check the mock never wrote, or that is not a check, is INVALID (400)", async () => {
    const { check, lists } = await reading();
    expect(answered(await post(MERGE, mergeOf("AAAA.other", lists), 5_000))).toEqual(invalid);
    expect(answered(await post(MERGE, mergeOf(lists[0]!.ref, lists), 5_000))).toEqual(invalid);
    // A list whose reference is the check's is not a list.
    expect(answered(await post(MERGE, mergeOf(check, [{ ...lists[0]!, ref: check }]), 5_000))).toEqual(invalid);
    nothingCounted();
  });

  it("a merge whose check is for another line, or another plan, is STALE (409)", async () => {
    const { check, lists } = await reading();
    expect(answered(await post(MERGE, mergeOf(check, lists, { question_line: `${QUESTION} Really?` }), 5_000))).toEqual(stale);
    expect(answered(await post(MERGE, mergeOf(check, lists), 5_000, "FREE"))).toEqual(stale);
    // Lists of another line's reading beside this line's check.
    const other = await reading(`${QUESTION} Really?`);
    expect(answered(await post(MERGE, mergeOf(check, other.lists), 5_000))).toEqual(stale);
    nothingCounted();
  });

  it("lists, or a menu so far, of another settings version than the check's are STALE (409)", async () => {
    const { check, lists } = await reading();
    // The site moves to the next version (#siteupdated, long ago); lists written now carry it, the check does not.
    mock.setStartRoomScene("SITEUPDATED", T0 - 60_000);
    const newer = mock.mockStartListsScript(QUESTION, "PLUS");
    expect(mock.mockStartRefOf(listsOf(newer, "list")[0]!.ref)!.version).toBe(21);
    expect(answered(await post(MERGE, mergeOf(check, listsOf(newer, "list")), 5_000))).toEqual(stale);
    const newerMenu = mock.mockStartMenu(listsOf(newer, "list"), null).menu;
    expect(answered(await post(MERGE, mergeOf(check, lists.slice(0, 1), { prior_menu: newerMenu }), 5_000))).toEqual(stale);
    nothingCounted();
  });

  it("a list number sent twice is INVALID (400)", async () => {
    const { check, lists } = await reading();
    expect(answered(await post(MERGE, mergeOf(check, [lists[0]!, lists[0]!]), 5_000))).toEqual(invalid);
    nothingCounted();
  });

  it("a late list the menu so far already holds is INVALID (400); one it does not hold is merged", async () => {
    const { check, lists } = await reading();
    const first = framesOf(await post(MERGE, mergeOf(check, lists.slice(0, 2)), 5_000)).map((frame) => StartMergeEventSchema.parse(frame));
    const menu = first[0]!.event === "menu" ? first[0]!.data.menu : null;
    expect(answered(await post(MERGE, mergeOf(check, [lists[1]!], { prior_menu: menu }), 5_000))).toEqual(invalid);
    expect(mock.startStepCounters().merges).toBe(1);
    const late = framesOf(await post(MERGE, mergeOf(check, [lists[2]!], { prior_menu: menu }), 5_000)).map((frame) => StartMergeEventSchema.parse(frame));
    expect(late[0]).toMatchObject({ event: "menu", data: { menu: { menu: { revision: 2 } } } });
    expect(mock.startStepCounters().merges).toBe(2);
  });

  it("a combine on the menu reads its check: one the mock never wrote is INVALID (400), another line's or plan's STALE (409); a dig's points carry none", async () => {
    const { check } = await reading();
    const members = [{ viewpoint_id: "pt12", pick_no: null, title: "Who gains and who loses", question: "Who gains?" },
      { viewpoint_id: "pt14", pick_no: null, title: "What the evidence says so far", question: "What do studies say?" }];
    const combineOf = (checkRef: string, line = QUESTION) => ({ context: { kind: "MENU", question_line: line, check_ref: checkRef, menu_id: "A".repeat(22) },
      reading_level: "plain", members });
    expect(answered(await post(COMBINE, combineOf("AAAA.other"), 5_000))).toEqual(invalid);
    expect(answered(await post(COMBINE, combineOf(check, `${QUESTION} Really?`), 5_000))).toEqual(stale);
    expect(answered(await post(COMBINE, combineOf(check), 5_000, "FREE"))).toEqual(stale);
    nothingCounted();
    expect(StartCombineResponseSchema.parse(jsonOf(await post(COMBINE, combineOf(check), 5_000))).source).toBe("AI");
    const dig = await post(COMBINE, { context: { kind: "DIG", parent_run_id: "33333333-3333-4333-8333-333333333333" }, reading_level: "plain", members }, 5_000);
    expect(StartCombineResponseSchema.parse(jsonOf(dig)).source).toBe("AI");
    expect(mock.startStepCounters().combines).toBe(2);
  });

  it("a question line or box line past the API's size is refused 400 MALFORMED_REQUEST at the check and at the lists", async () => {
    const long = `Should towns ${"close ".repeat(1_400)}their centres?`;
    expect(Buffer.byteLength(long, "utf8")).toBeGreaterThan(askQuestionMaxBytes());
    const malformed = [400, { error: "MALFORMED_REQUEST", message: "MALFORMED_REQUEST" }];
    expect(answered(await post(CHECK, { question_line: long, reading_level: "plain" }, 2_000))).toEqual(malformed);
    const check = await checkOf(QUESTION);
    expect(answered(await post(LISTS, listsBody(QUESTION, check, { box_line: long }), 2_000))).toEqual(malformed);
    expect(answered(await post(LISTS, listsBody(long, check), 2_000))).toEqual(malformed);
    expect(mock.startStepCounters().lists).toBe(0);
  });
});

describe("V4 mock API: the room and POST /v1/asks (Task 80)", () => {
  it("the room's start step: How wide and each path count's share, by plan and depth (made-up shares)", () => {
    const plusFirst = { lists: "ON", widths: { options: [3, 5, 7], default: 5 }, share_by_paths: [6, 9, 12, 15, 18, 21, 24] };
    expect(mock.startStepRoomPart("PLUS", 1)).toEqual(plusFirst);
    expect(mock.startStepRoomPart("PLUS", 2)).toEqual({ ...plusFirst, share_by_paths: [11, 16, 21, 26, 31, 36, 41] });
    expect(mock.startStepRoomPart("PLUS", 3).share_by_paths).toEqual([11, 16, 21, 26, 31, 36, 41]);
    const free = { lists: "ON", widths: { options: [3], default: 3 }, share_by_paths: [8, 12, 16] };
    expect(mock.startStepRoomPart("FREE", 1)).toEqual(free);
    expect(mock.startStepRoomPart("FREE", 2)).toEqual(free);
    for (const plan of ["PLUS", "FREE"] as const) for (const depth of [1, 2]) expect(StartStepRoomSchema.safeParse(mock.startStepRoomPart(plan, depth)).success).toBe(true);
  });

  it("a Free new question without the notice is refused 403 while the room has the start step; with it, it goes on (ask-f2, Q14)", () => {
    const ask = AskRequestSchema.parse({ ...BASE_ASK, plan_tier: "free" });
    expect(mock.startStepRoomPart("FREE", 1).lists).toBe("ON");
    expect(mock.startAskRefusal({ ask, newQuestion: true, plan: "FREE" })).toEqual({ status: 403, error: FREE_PUBLIC_NOTICE_REQUIRED });
    expect(mock.startAskRefusal({ ask: { ...ask, free_public_notice: true }, newQuestion: true, plan: "FREE" })).toBeNull();
    // A dig is never held, and a paid person never sees the notice.
    expect(mock.startAskRefusal({ ask, newQuestion: false, plan: "FREE" })).toBeNull();
    expect(mock.startAskRefusal({ ask, newQuestion: true, plan: "PLUS" })).toBeNull();
  });

  it("personal details in text that will be public: #personal is refused as the API refuses it, only where the text will be public", () => {
    const refused = { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergency_number: false };
    const ask = AskRequestSchema.parse({ ...BASE_ASK, plan_tier: "free", free_public_notice: true, question_line: `${QUESTION} #personal` });
    expect(mock.startAskPersonalRefusal({ ask, newQuestion: true, plan: "FREE", publicDig: false })).toEqual(refused);
    // A paid person's own question, and a dig of a private debate: as before.
    expect(mock.startAskPersonalRefusal({ ask, newQuestion: true, plan: "PLUS", publicDig: false })).toBeNull();
    expect(mock.startAskPersonalRefusal({ ask, newQuestion: false, plan: "FREE", publicDig: false })).toBeNull();
    // A dig on a public debate, on any plan, with the marker in an own view.
    const dig = AskRequestSchema.parse({ ...BASE_ASK, plan_tier: "premium", question_line: QUESTION, public_parent: { public_ref: "33333333-3333-4333-8333-333333333333",
      places: ["path:p-fares"], mode: "quick", picks: [{ kind: "OWN_VIEW", suggestion_id: null, place: "path:p-fares", text: "Ask him #personal" }] } });
    expect(mock.startAskPersonalRefusal({ ask: dig, newQuestion: false, plan: "PLUS", publicDig: true })).toEqual(refused);
    expect(mock.startAskPersonalRefusal({ ask: { ...ask, question_line: QUESTION }, newQuestion: true, plan: "FREE", publicDig: false })).toBeNull();
  });

  it("words in brackets after the marker play the wording offered instead: from a new question, and from a dig's one own view only", () => {
    const refused = { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergency_number: false };
    const ask = AskRequestSchema.parse({ ...BASE_ASK, plan_tier: "free", free_public_notice: true,
      question_line: `${QUESTION} #personal(Should the city fund the tram line?)` });
    expect(mock.startAskPersonalRefusal({ ask, newQuestion: true, plan: "FREE", publicDig: false }))
      .toEqual({ ...refused, alternative: "Should the city fund the tram line?" });
    const view = (text: string) => ({ kind: "OWN_VIEW" as const, suggestion_id: null, place: "path:p-fares", text });
    const digWith = (views: readonly ReturnType<typeof view>[]) => AskRequestSchema.parse({ ...BASE_ASK, plan_tier: "premium", question_line: QUESTION,
      public_parent: { public_ref: "33333333-3333-4333-8333-333333333333", places: ["path:p-fares"], mode: "quick", picks: [...views] } });
    expect(mock.startAskPersonalRefusal({ ask: digWith([view("Ask him #personal(Ask the landlord.)")]), newQuestion: false, plan: "PLUS", publicDig: true }))
      .toEqual({ ...refused, alternative: "Ask the landlord." });
    expect(mock.startAskPersonalRefusal({ ask: digWith([view("Ask him #personal(Ask the landlord.)"), view("A second view.")]), newQuestion: false,
      plan: "PLUS", publicDig: true })).toEqual(refused);
  });

  it("the check at Next plays the question check's refusal for a Free person's #personal line, and checks a paid person's as before", async () => {
    const free = await post(CHECK, { question_line: `${QUESTION} #personal`, reading_level: "plain" }, 5_000, "FREE");
    expect(checkEventsOf(free)).toEqual([{ event: "refused", data: { status: 422, body: { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED",
      kind: "PERSONAL_DETAILS", screen: "REFUSE", emergency_number: false } } }, { event: "end", data: { reason: "REFUSED" } }]);
    const offered = await post(CHECK, { question_line: `${QUESTION} #personal(A wording without the details?)`, reading_level: "plain" }, 5_000, "FREE");
    expect(checkEventsOf(offered)[0]).toEqual({ event: "refused", data: { status: 422, body: { error: "QUESTION_NOT_STARTED", message: "QUESTION_NOT_STARTED",
      kind: "PERSONAL_DETAILS", screen: "REFUSE", emergency_number: false, alternative: "A wording without the details?" } } });
    const paid = await checkOf(`${QUESTION} #personal`, "PLUS");
    expect(listEventsOf(await post(LISTS, listsBody(`${QUESTION} #personal`, paid), 13_000, "PLUS"))[0]!.event).toBe("check");
  });

  it("an edited question line with references signed for the line read at Next goes on (choose-d2); another plan's are stale", () => {
    const script = mock.mockStartListsScript(QUESTION, "PLUS");
    const menu = mock.mockStartMenu(listsOf(script, "list"), null).menu;
    const ask = askWithPaths({ line: `${QUESTION} I mean the next 25 years. A typo fixed.`, checkRef: checkRefOf(script), menu, count: 5, width: 5 });
    expect(mock.startAskRefusal({ ask, newQuestion: true, plan: "PLUS" })).toBeNull();
    // The plan changed since Next (the Free lock comes first, so this Free ask shows the notice).
    expect(mock.startAskRefusal({ ask: { ...ask, free_public_notice: true }, newQuestion: true, plan: "FREE" })).toEqual({ status: 409, error: START_PATHS_STALE });
  });

  it("#siteupdated: 30 s after the first room read the room names the next version and paid widths [3, 5]; older paths go on with 5 and are NARROWED with 7", () => {
    const script = mock.mockStartListsScript(QUESTION, "PLUS");
    const menu = mock.mockStartMenu(listsOf(script, "list"), null).menu;
    mock.setStartRoomScene("SITEUPDATED");
    expect(mock.startRoomReadOutcome(T0)).toBe("ANSWER");
    expect(mock.startSettingsVersion(T0 + 29_999)).toBe(20);
    expect(mock.startStepRoomPart("PLUS", 1, T0 + 29_999).widths.options).toEqual([3, 5, 7]);
    expect(mock.startSettingsVersion(T0 + 30_000)).toBe(21);
    expect(mock.startStepRoomPart("PLUS", 1, T0 + 30_000)).toEqual({ lists: "ON", widths: { options: [3, 5], default: 5 }, share_by_paths: [6, 9, 12, 15, 18] });
    expect(StartStepRoomSchema.safeParse(mock.startStepRoomPart("PLUS", 2, T0 + 30_000)).success).toBe(true);
    expect(mock.startStepRoomPart("FREE", 1, T0 + 30_000).widths.options).toEqual([3]);
    const ask = (count: number) => askWithPaths({ line: QUESTION, checkRef: checkRefOf(script), menu, count, width: 7 });
    expect(mock.startAskRefusal({ ask: ask(5), newQuestion: true, plan: "PLUS", now: T0 + 30_000 })).toBeNull();
    expect(mock.startAskRefusal({ ask: ask(7), newQuestion: true, plan: "PLUS", now: T0 + 30_000 })).toEqual({ status: 409, error: START_PATHS_NARROWED });
    // Before the update, seven go on.
    expect(mock.startAskRefusal({ ask: ask(7), newQuestion: true, plan: "PLUS", now: T0 + 29_999 })).toBeNull();
  });

  it("#siteupdated typed in the question starts the 30 s at Next (the check)", async () => {
    await post(CHECK, { question_line: `${QUESTION} #siteupdated`, reading_level: "plain" }, 2_000);
    expect(mock.startRoomScene()).toBe("SITEUPDATED");
    expect(mock.startSettingsVersion(T0 + 29_999)).toBe(20);
    expect(mock.startSettingsVersion(T0 + 30_000)).toBe(21);
  });

  it("#planfails fails the first two room reads and answers the third; #planfailsall fails every one (read-f3)", () => {
    expect(mock.startRoomReadOutcome()).toBe("ANSWER");
    mock.setStartRoomScene("PLANFAILS");
    expect([1, 2, 3, 4].map(() => mock.startRoomReadOutcome())).toEqual(["FAIL", "FAIL", "ANSWER", "ANSWER"]);
    mock.setStartRoomScene("PLANFAILSALL");
    expect([1, 2, 3, 4, 5].map(() => mock.startRoomReadOutcome())).toEqual(["FAIL", "FAIL", "FAIL", "FAIL", "FAIL"]);
    mock.setStartRoomScene("NONE");
    expect(mock.startRoomReadOutcome()).toBe("ANSWER");
  });
});

describe("V4 mock API: the clarifying questions (Task 80)", () => {
  it("carries version 2's members: each answer's sentence, the place question marked, and \"What do you care about most?\"", async () => {
    const res = await post("/v1/asks/clarify", { question_line: QUESTION }, 1_000);
    expect(res.statusCode).toBe(200);
    const reply = AskClarifyResponseSchema.parse(jsonOf(res));
    if (reply.source !== "AI") throw new Error("an AI reply");
    expect(reply.questions.every((question) => question.sentences?.length === question.answers.length)).toBe(true);
    expect(reply.questions.filter((question) => question.about_place === true)).toHaveLength(1);
    expect(reply.cares?.text).toBe("What do you care about most?");
    expect(reply.cares?.sentences?.length).toBe(reply.cares?.answers.length);
    expect(reply.questions.find((question) => question.text === "Over what time?")!.answers.length).toBeGreaterThanOrEqual(3);
  });

  it("#late answers at 9_000 ms and not before; #slow 5 s after the person may go on without it; #fail has none for a page that only listens", async () => {
    const late = new FakeResponse();
    const handled = mock.routeStartStep(fakeRequest({ question_line: `${QUESTION} #late` }), late as unknown as ServerResponse, "/v1/asks/clarify", "POST");
    await vi.advanceTimersByTimeAsync(8_999);
    expect(late.writableEnded).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await handled).toBe(true);
    expect(late.statusCode).toBe(200);
    expect(AskClarifyResponseSchema.safeParse(jsonOf(late)).success).toBe(true);
    const slow = new FakeResponse();
    const slowHandled = mock.routeStartStep(fakeRequest({ question_line: `${QUESTION} #slow` }), slow as unknown as ServerResponse, "/v1/asks/clarify", "POST");
    await vi.advanceTimersByTimeAsync(ASK_CLARIFY_GO_ON_MS + 4_999);
    expect(slow.writableEnded).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await slowHandled).toBe(true);
    expect(jsonOf(slow)).toMatchObject({ source: "AI" });
    expect(mock.mockClarify({ question_line: `${QUESTION} #fail` }).status).toBe(503);
    expect(mock.mockClarify({ question_line: `${QUESTION} #fail`, join_only: true })).toMatchObject({ status: 200, body: { source: "NONE" } });
  });

  it("a second, different line after a first reading with questions gets them reworded: \"By when?\" keeps the answers but the last (read-f1)", () => {
    const first = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: QUESTION }).body);
    const again = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: QUESTION }).body);
    expect(again).toEqual(first);
    const second = mock.mockClarify({ question_line: "Should my town close its centre to cars on Saturdays?" });
    expect(second.status).toBe(200);
    const reworded = AskClarifyResponseSchema.parse(second.body);
    if (first.source !== "AI" || reworded.source !== "AI") throw new Error("AI replies");
    const when = first.questions.find((question) => question.text === "Over what time?")!;
    const byWhen = reworded.questions.find((question) => question.text === "By when?")!;
    expect(byWhen.answers).toEqual(when.answers.slice(0, -1));
    expect(byWhen.sentences).toEqual(when.sentences!.slice(0, -1));
    expect(reworded.questions.map((question) => question.text)).not.toContain("Over what time?");
    expect(reworded.cares).toEqual(first.cares);
  });

  it("every AI reply says the question back in one sentence that fits its own questions (Design Document v2, 16b); #noread leaves it out", () => {
    // Intent first (Task 1): a part may also stand for the outcome question.
    type About = number | "purpose" | "cares" | "outcome";
    type Part = Readonly<{ text: string }> | Readonly<{ about: About; phrases: readonly string[]; assumed: number }>;
    const read = (line: string) => {
      const reply = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: line }).body);
      if (reply.source !== "AI") throw new Error("an AI reply");
      const parts: readonly Part[] = reply.restatement?.parts ?? [];
      const slots = parts.flatMap((part) => ("about" in part ? [part] : []));
      const questionOf = (about: About) => about === "purpose" ? reply.purpose! : about === "cares" ? reply.cares!
        : about === "outcome" ? reply.outcome! : reply.questions[about]!;
      // The sentence as the page first shows it: each answer part by its assumed answer's words.
      const sentence = parts.map((part) => ("about" in part ? part.phrases[part.assumed] : part.text)).join("");
      return { reply, slots, questionOf, sentence };
    };
    const first = read(QUESTION);
    expect(first.slots.map((slot) => slot.about)).toEqual([0, 1, "purpose", "cares"]);
    for (const slot of first.slots) expect(slot.phrases).toHaveLength(first.questionOf(slot.about).answers.length);
    expect(first.sentence).toBe(`You asked: “${QUESTION}” We read it as a question about any country, in general, looking at the next 25 years, `
      + "asked so that you can explain it to someone, with the cost mattering most to you.");

    // A scene's name is never quoted; each reply's sentence holds a part for each question it has, and no other.
    const noPurpose = read(`${QUESTION} #nopurpose`);
    expect(noPurpose.slots.map((slot) => slot.about)).toEqual([0, 1, "cares"]);
    expect(noPurpose.sentence).not.toContain("#");
    for (const slot of noPurpose.slots) expect(slot.phrases).toHaveLength(noPurpose.questionOf(slot.about).answers.length);
    const purposeOnly = read(`${QUESTION} #purposeonly`);
    expect(purposeOnly.slots.map((slot) => slot.about)).toEqual(["purpose"]);
    expect(purposeOnly.sentence).toBe(`You asked: “${QUESTION}” We read it as asked so that you can explain it to someone.`);

    // read-f1's reworded reading: "By when?" has two answers, so its part has two phrases.
    const reworded = read("Should my town close its centre to cars on Sundays?");
    const byWhen = reworded.slots.find((slot) => slot.about === 1)!;
    expect(reworded.questionOf(1).text).toBe("By when?");
    expect(byWhen.phrases).toEqual(["the next 5 years", "the next 25 years"]);

    // A very long question is quoted cut, so every part of plain words stays within the contract's length.
    const long = read(`Should the town ${"really ".repeat(200)}close its centre to cars?`);
    expect(long.sentence).toContain("…” We read it as");

    const noRead = read(`${QUESTION} #noread`);
    expect(noRead.reply.restatement).toBeUndefined();
    expect(noRead.reply.questions).toHaveLength(2);
    expect(noRead.reply.cares?.text).toBe("What do you care about most?");
    expect(mock.mockClarify({ question_line: `${QUESTION} #none` }).body).toEqual({ source: "NONE" });
    expect(mock.mockClarify({ question_line: `${QUESTION} #fail` }).status).toBe(503);
  });

  it("asked with_outcome, the reply has the outcome question: one brief per answer, one of them null, an assumed answer, and its part in the sentence", async () => {
    const res = await post("/v1/asks/clarify", { question_line: QUESTION, with_outcome: true }, 1_000);
    expect(res.statusCode).toBe(200);
    const reply = AskClarifyResponseSchema.parse(jsonOf(res));
    if (reply.source !== "AI" || reply.outcome === undefined) throw new Error("an AI reply with the outcome question");
    const outcome = reply.outcome;
    expect(outcome.briefs).toHaveLength(outcome.answers.length);
    expect(outcome.sentences).toHaveLength(outcome.answers.length);
    expect(outcome.briefs.filter((brief) => brief === null)).toHaveLength(1);
    expect(outcome.answers.length).toBeGreaterThanOrEqual(3);
    expect(outcome.assumed).toBeGreaterThanOrEqual(1);
    // The sentence's part for it assumes the same answer (counted from 0 there, from 1 in the block), as the API's version 5 writes it.
    const slot = (reply.restatement?.parts ?? []).find((part) => "about" in part && part.about === "outcome");
    expect(slot).toMatchObject({ about: "outcome", assumed: outcome.assumed! - 1 });
    // The other questions are those of the reply without it.
    const without = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: QUESTION }).body);
    if (without.source !== "AI") throw new Error("an AI reply");
    expect(without.outcome).toBeUndefined();
    expect(reply.questions).toEqual(without.questions);
    expect([reply.purpose, reply.cares]).toEqual([without.purpose, without.cares]);
    // Each scene keeps its meaning: #none is none, #noread has no sentence but the outcome question, #purposeonly the purpose and it.
    const asked = (line: string) => AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: line, with_outcome: true }).body);
    expect(asked(`${QUESTION} #none`)).toEqual({ source: "NONE" });
    const noRead = asked(`${QUESTION} #noread`);
    expect(noRead.source === "AI" && noRead.restatement === undefined && noRead.outcome !== undefined).toBe(true);
    const purposeOnly = asked(`${QUESTION} #purposeonly`);
    expect(purposeOnly.source === "AI" && purposeOnly.questions.length === 0 && purposeOnly.purpose !== undefined && purposeOnly.outcome !== undefined).toBe(true);
  });
});

describe("V4 mock API: server.ts serves the step (Task 80)", () => {
  const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");

  it("the startup self-check passes every body the step can send, and moves no counter", () => {
    expect(mock.startStepSelfCheck()).toBeGreaterThan(50);
    expect(mock.startStepCounters()).toEqual({ lists: 0, merges: 0, combines: 0, fits: 0 });
    expect(mock.startStepUsedPercent()).toBe(0);
  });
  const between = (from: string, to: string): string => server.slice(server.indexOf(from), server.indexOf(to, server.indexOf(from)));

  it("routes the step and the clarifying questions through start-step.ts, before POST /v1/asks", () => {
    expect(server).toContain('from "./start-step.js";');
    const routed = server.indexOf("if (await routeStartStep(req, res, path, method, { plan: planMode })) return;");
    expect(routed).toBeGreaterThan(-1);
    expect(routed).toBeLessThan(server.indexOf('if (path === "/v1/asks" && method === "POST") return postAsk(req, res);'));
    expect(server).not.toContain("postClarify");
  });

  it("the room read: the scenes' failures, the version, the start step on a new question's read with its depth", () => {
    const room = between('if (path === "/v1/asks/room" && isGet) {', 'if (path === "/v1/asks" && method === "POST")');
    expect(room).toContain('if (startRoomReadOutcome() === "FAIL") return sendJson(req, res, 503,');
    expect(room).toContain("query.data.depth");
    const read = between("function roomRead(", "/** GET /v1/billing/subscription");
    expect(read).toContain("settings_version: startSettingsVersion(now)");
    expect(read).toContain('...("start_share_percent" in share ? { start_step: withTypicalShares(startStepRoomPart(plan_id, depth, now), plan_id, depth, answerLength) } : {})');
  });

  it("the usage that moves, the state's counters, the startup self-check and the room scene switch", () => {
    expect(between("function billingUsage(", "/** The register's default plans")).toContain("startStepUsedPercent()");
    expect(between("function mockState(", "function positiveInt(")).toContain("...startStepCounters()");
    expect(between("function startupCheck(", "const CHECKED = startupCheck();")).toContain("startStepSelfCheck()");
    expect(between('if (parts[1] === "set"', 'if (parts[1] === "sign-in"')).toContain('url.searchParams.get("roomscene")');
  });

  it("POST /v1/asks refuses as the step says before anything starts", () => {
    const ask = between("async function postAsk(", "function sendProgress(");
    expect(ask).toContain("startAskRefusal({ ask: parsed.data, newQuestion: parent === null && publicParent === undefined, plan: planMode })");
    expect(ask.indexOf("startAskRefusal(")).toBeLessThan(ask.indexOf("const runRef = randomUUID();"));
  });

  it("POST /v1/asks plays the question check's refusal of personal details before anything starts, after a dig's own refusals", () => {
    const ask = between("async function postAsk(", "function sendProgress(");
    expect(ask).toContain("startAskPersonalRefusal({ ask: parsed.data, newQuestion: parent === null && publicParent === undefined, plan: planMode,");
    expect(ask.indexOf("startAskPersonalRefusal(")).toBeLessThan(ask.indexOf("const runRef = randomUUID();"));
    // The API admits the dig first: a parent it cannot find (404 RUN_NOT_FOUND) and one too deep (409 DIG_TOO_DEEP) answer before it.
    expect(ask.indexOf("RUN_NOT_FOUND")).toBeLessThan(ask.indexOf("startAskPersonalRefusal("));
    expect(ask.indexOf("DIG_TOO_DEEP")).toBeLessThan(ask.indexOf("startAskPersonalRefusal("));
  });
});

describe("final review A9: the mock shows what the click test needs to see", () => {
  it("#thing: the AI assumes the outcome answer that asks for a thing, so changing nothing sends it marked `result` with its brief", () => {
    const reply = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: `${QUESTION} #thing`, with_outcome: true }).body);
    if (reply.source !== "AI" || reply.outcome === undefined) throw new Error("an AI reply with the outcome question");
    const at = reply.outcome.assumed! - 1;
    expect(reply.outcome.briefs[at]).not.toBeNull();
    // As the API's assumed answers read (the page sends exactly these when the person changes nothing).
    expect(assumedPurposeAnswersOf(reply).find((one) => one.question === reply.outcome!.text))
      .toEqual({ question: reply.outcome.text, answer: reply.outcome.answers[at], assumed: true, result: true, brief: reply.outcome.briefs[at] });
    // The sentence's part assumes the same answer.
    expect((reply.restatement?.parts ?? []).find((part) => "about" in part && part.about === "outcome")).toMatchObject({ assumed: at });
    // Without the scene the AI assumes the judgement answer, as before (no result).
    const plain = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: QUESTION, with_outcome: true }).body);
    if (plain.source !== "AI" || plain.outcome === undefined) throw new Error("an AI reply with the outcome question");
    expect(plain.outcome.briefs[plain.outcome.assumed! - 1]).toBeNull();
    expect(assumedPurposeAnswersOf(plain).some((one) => one.result === true)).toBe(false);
  });

  it("#checkdown: the first lists post finds the check unavailable, with no check first and nothing counted; the next press reads the lists", async () => {
    const line = `${QUESTION} #checkdown`;
    const body = listsBody(line, await checkOf(line));
    const first = listEventsOf(await post(LISTS, body, 2_000));
    expect(first).toEqual([{ event: "none", data: { reason: "CHECK_UNAVAILABLE" } }, { event: "end", data: { reason: "NONE" } }]);
    expect(mock.startStepCounters().lists).toBe(0);
    const again = listEventsOf(await post(LISTS, body, 13_000));
    expect(again[0]!.event).toBe("check");
    expect(again.some((one) => one.event === "list")).toBe(true);
    expect(again.at(-1)).toEqual({ event: "end", data: { reason: "DONE" } });
    expect(mock.startStepCounters().lists).toBe(1);
  });
});

describe("final review A9 (c): Start asks the clarifying call itself when the page sent no answers (step 1's \"Just answer it\")", () => {
  const bare = (line: string, extra: Readonly<Record<string, unknown>> = {}): AskRequest => AskRequestSchema.parse({ ...BASE_ASK, question_line: line, ...extra });

  it("a bare new question takes the answers the AI assumed; under #thing one asks for a thing, so the debate builds a result", () => {
    const plain = mock.mockStartPurposeLines(bare(QUESTION));
    const thing = mock.mockStartPurposeLines(bare(`${QUESTION} #thing`));
    const plainAnswers = plain?.answers ?? [];
    const thingAnswers = thing?.answers ?? [];
    expect(plainAnswers.length).toBeGreaterThan(0);
    expect(plainAnswers.every((one) => one.assumed === true)).toBe(true);
    expect(plainAnswers.some((one) => one.result === true)).toBe(false);
    expect(thingAnswers.filter((one) => one.result === true)).toEqual([
      { question: "What should the answer give you?", answer: "A plan I can follow", assumed: true, result: true, brief: "Every step in order, with who does it and by when." }]);
    // The same answers the page would send from step 2's reply, when the person changes nothing.
    const reply = AskClarifyResponseSchema.parse(mock.mockClarify({ question_line: `${QUESTION} #thing`, with_outcome: true }).body);
    expect(thingAnswers).toEqual(assumedPurposeAnswersOf(reply));
  });

  it("lines sent, or a page that came by step 2, keep what was sent; #none, #fail and the call the Start's 15 s end give none; one of 9 s is waited for", () => {
    const sent = { answers: [{ question: "Which region?", answer: "The north." }] };
    expect(mock.mockStartPurposeLines(bare(QUESTION, { purpose_lines: sent }))).toEqual(sent);
    expect(mock.mockStartPurposeLines(bare(QUESTION, { start_check: { ref: "x.mock" } }))).toBeUndefined();
    for (const scene of [" #none", " #fail", " #slow"]) expect(mock.mockStartPurposeLines(bare(`${QUESTION}${scene}`)), scene).toBeUndefined();
    expect(mock.mockStartPurposeLines(bare(`${QUESTION} #late`))?.answers?.length).toBeGreaterThan(0);
  });

  it("server.ts asks it for a signed-in person's new question only, and refuses a stranger's clarifying call (401)", () => {
    const server = readFileSync(resolve(import.meta.dirname, "../../tools/v4-mock-api/server.ts"), "utf8");
    expect(server).toContain("const startLines = newQuestion && !sessionOut ? mockStartPurposeLines(ask) : ask.purpose_lines;");
    expect(server).toContain("const askedEndGame = newQuestion ? askedEndGameOf(startLines, web) : null;");
    expect(server).toContain("if (sessionOut && path === \"/v1/asks/clarify\" && method === \"POST\") return sendJson(req, res, 401, { error: \"SESSION_REQUIRED\" });");
    expect(server.indexOf("path === \"/v1/asks/clarify\" && method === \"POST\") return sendJson(req, res, 401"))
      .toBeLessThan(server.indexOf("if (await routeStartStep(req, res, path, method, { plan: planMode })) return;"));
  });
});
