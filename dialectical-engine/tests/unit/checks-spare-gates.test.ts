// EVERY CHECK OF THE RUNNER READS ITS GATE'S COUNT FIRST (apps/runner/src/checks-spare-gates.ts), over the REAL gate program (offline), which
// closes at five undelivered calls in a row: which calls are checks; one check after another, a moment apart, and further apart while the gate
// counts one; none from two on, which leaves the last tries to a person's press; one more send at most; and what happens when the gate cannot
// be read or is closed.
import { readFile } from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STRUCTURE_REPAIR_CALL_SITE_PREFIX } from "@debateai/kernel";
import {
  GATE_COUNT, PreviewGateUnsent, ProviderCallFailedError, previewModelRowForRef, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { laneGateway } from "../../apps/runner/src/call-lane-gateway.js";
import { createChecksSpareGates, isCheckingCall } from "../../apps/runner/src/checks-spare-gates.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { checkNotDelivered } from "../../apps/runner/src/own-company-checks.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

const REF = "preview:deepseek-v4-1-flash-1017";
const MODEL = previewModelRowForRef(REF)!.model;
/** Another company's AI behind the same gate. */
const BESIDE = "preview:mimo-v2-6-pro";
const modelOf = (ref: string) => previewModelRowForRef(ref)!.model;
const subjects = { subjectOf: (ref: string) => ({ model: modelOf(ref), vendor: "deepinfra", gate: "deepinfra" }) };
const RESULT = { content: "{}" } as unknown as ProviderCallResult;
const CHECK = { callSiteKey: "JUDGE:review:n1" } as unknown as ProviderCallRequest;
const RESCUE = { callSiteKey: `${STRUCTURE_REPAIR_CALL_SITE_PREFIX}JUDGE` } as unknown as ProviderCallRequest;
const WRITING = { callSiteKey: "JUDGE" } as unknown as ProviderCallRequest;
const MINUTE = 60_000;

/** Questions to the real gate that are not answered yet. */
let unanswered = 0;
const answered = <T>(question: Promise<T>): Promise<T> => {
  unanswered += 1;
  return question.finally(() => { unanswered -= 1; });
};
/** Until the gate has answered everything it was asked and the runner has done all it does with that: from there only the clock brings anything new. */
const quiet = async (): Promise<void> => {
  for (let calm = 0; calm < 2; calm = unanswered === 0 ? calm + 1 : 0) await new Promise((resolve) => { setImmediate(resolve); });
};
/**
 * The test's own clock, the runner's and the gate's too: it goes from one timer to the next, and only once all is quiet. So nothing here
 * depends on how fast the machine is, and the rule's minutes are whole ones.
 */
const during = async <T>(work: Promise<T>): Promise<T> => {
  let ended = false;
  const end = (): void => { ended = true; };
  work.then(end, end);
  for (;;) {
    await quiet();
    if (ended) return work;
    if (vi.getTimerCount() === 0) throw new Error("it waits for nothing the clock brings");
    await vi.advanceTimersToNextTimerAsync();
  }
};
const passes = (milliseconds: number): Promise<void> => during(new Promise((resolve) => { setTimeout(resolve, milliseconds); }));
/** Longer than a gate's answer may be old. */
const settled = (): Promise<void> => passes(1_150);
/** The gate's server: every ten seconds it looks whether its own call is due, and that call takes a while. */
const looksByItself = (firstLook: number, takes: number, reached = true): void => {
  const look = (): void => {
    setTimeout(() => { void answered(gates.ownCall("deepinfra", reached)).catch(() => undefined); }, takes);
    setTimeout(look, 10_000);
  };
  setTimeout(look, firstLook);
};
type ReadGate = (gate: string) => Promise<ReturnType<typeof gateStateFor>>;

let gates: ReturnType<typeof realGates>;
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => { unanswered = 0; vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); });
afterEach(() => { vi.useRealTimers(); gates?.close(); });

/** `newsAfter`: how long the runner hears later of what its gate counted. */
function world(over: { down?: boolean; readGate?: ReadGate; newsAfter?: number; sleep?: (ms: number) => Promise<void>; stays?: (runId: string) => Promise<boolean> } = {}) {
  gates = realGates();
  const company = { down: over.down ?? false, beside: false };
  const sent: ProviderCallRequest[] = [];
  const waits: number[] = [];
  let lost = 0;
  let most = 0;
  const book = createGateBook({ readGate: over.readGate ?? ((gate) => answered(gates.readGate(gate))) });
  const guard = createChecksSpareGates({ subjects, book, ...(over.stays === undefined ? {} : { stays: over.stays }), sleep: over.sleep ?? (async (ms) => {
    waits.push(ms);
    await new Promise((resolve) => { setTimeout(resolve, ms); });
  }) });
  const vendorOf = (ref: string): ProviderGateway => ({ call: async (request) => {
    sent.push(request);
    const reached = !(ref === REF ? company.down : company.beside);
    const told = await answered(gates.call("deepinfra", modelOf(ref), reached));
    most = Math.max(most, (await answered(gates.figures("deepinfra"))).count);
    if (over.newsAfter !== undefined) await new Promise((resolve) => { setTimeout(resolve, over.newsAfter); });
    if (told === "ANSWERED") return RESULT;
    if (!reached) lost += 1;
    throw new ProviderCallFailedError(new PreviewGateUnsent(), 1, "FAILED", "row");
  } });
  const gateway = guard.gateway(REF, vendorOf(REF));
  const beside = guard.gateway(BESIDE, vendorOf(BESIDE));
  const ask = (request = CHECK, through = gateway) => through.call(request).then(() => "ANSWERED", (error: unknown) =>
    error instanceof ProviderCallFailedError && error.cause instanceof PreviewGateUnsent ? "NOT_REACHED"
      : error instanceof ProviderCallFailedError && checkNotDelivered(error) ? "NOT_SENT" : String((error as { code?: unknown }).code ?? error));
  return { ask, company, sent, waits, gateway, beside, guard, vendorOf, book, lost: () => lost, most: () => most };
}

it("which calls are checks: everything that grades, checks or rescues words, first asked or as a backup; nothing that writes, reads or searches", () => {
  const story = (callSiteKey: string) => isCheckingCall({ callSiteKey, lane: "story" });
  const plain = (callSiteKey: string) => isCheckingCall({ callSiteKey });
  for (const key of ["JUDGE:review:n1", "JUDGE:review:n1:seat:runnerUp", "PANEL:n1:m1", "MAP:check", "VERDICT:judge:1", "VERDICT:investigate:1", "PATH_OUTCOME:CHECKER:1:1", "POST_COMPOSE_R9:EVALUATOR:1",
    "ENDGAME:ATTACK:1", "ENDGAME:ATTACK:9",
    `${STRUCTURE_REPAIR_CALL_SITE_PREFIX}JUDGE`]) expect(plain(key), key).toBe(true);
  for (const key of ["STORY:CHECKER:1", "PATH_REWRITE:CHECKER:1", "PATH_CLIMB:CHECKER:1", "INVESTIGATION_REPORT:ANSWER_CHECK:1", "INVESTIGATION_REPORT:STORY_CHECK:1",
    "ANSWER_UPDATE:ANSWER_CHECK:1", "PUBLIC_REPORT:ANSWER_CHECK:1", "PUBLIC_REPORT:STORY_CHECK:2", "CONTRIBUTION_CHECK:CHECKER:1"]) expect(story(key), key).toBe(true);
  for (const key of ["JUDGE", "JUDGE:0", "MAP:angles", "MAP:choose", "PATH_OUTCOME:WRITER:1:1", "POST_COMPOSE_R9:SYNTHESIZER:1", "COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:2", "WEB:plan", "WEB:read1:0:0", "START:fit"]) {
    expect(plain(key), key).toBe(false);
  }
  for (const key of ["STORY:STORYTELLER:1", "PATH_REWRITE:WRITER:1", "PATH_REWRITE:SUGGEST:1", "PUBLIC_REPORT:ANSWER:1", "PUBLIC_REPORT:STORY:1", "ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_ASKED:1", "STORY:CHARTS:1", "INVESTIGATION_REPORT:STORY:1", "INVESTIGATION_REPORT:ANSWER:1",
    "INVESTIGATION_REPORT:GRAPHIC:1"]) expect(story(key), key).toBe(false);
});

describe("a gate that counts nothing", () => {
  it("every check is sent, one after another and with no minute's wait, asked to come back undelivered only once; a call that writes leaves as it came", async () => {
    const { ask, sent, waits } = world();
    expect(await during(Promise.all(Array.from({ length: 12 }, () => ask())))).toEqual(Array(12).fill("ANSWERED"));
    expect(await during(ask(WRITING))).toBe("ANSWERED");
    expect([sent.length, sent.filter((request) => request.undeliveredOnce === true).length, sent.at(-1) === WRITING, waits]).toEqual([13, 12, true, []]);
  });

  // The next check leaves a quarter of a second after the one before: news that takes longer finds it gone too, and no third one follows.
  it.each([[200, 1], [240, 1], [260, 2], [400, 2]])("its company goes away under twelve checks at once, the news of it %i ms late: %i lost, and the others wait for a try", async (newsAfter, lostThen) => {
    const { ask, most, sent } = world({ down: true, newsAfter });
    const ends = Promise.all(Array.from({ length: 12 }, () => ask()));
    await passes(2_500);
    expect([sent.length, most()]).toEqual([lostThen, lostThen]);
    void ends;
  });
});

describe("a debate its person deleted", () => {
  const OF_RUN = { ...CHECK, runId: "run-1" } as ProviderCallRequest;

  it("sends no check, and neither reads a gate nor waits for one, whatever the gate counts", async () => {
    let read = 0;
    const { ask, sent, waits } = world({ stays: async () => false, readGate: async () => { read += 1; return gateStateFor("deepinfra", { unsent: 2 }); } });
    expect([await during(ask(OF_RUN)), sent, waits, read]).toEqual(["PRIVATE_CONTENT_ERASED", [], [], 0]);
  });

  it("deleted while its check waits for the minute after a loss: it is not sent again", async () => {
    let there = true;
    let over = (): void => undefined;
    const minute = new Promise<void>((resolve) => { over = resolve; });
    const { ask, sent, company } = world({ down: true, stays: async () => there, sleep: () => minute });
    const asked = ask(OF_RUN);
    await settled();
    there = false;
    company.down = false;
    over();
    expect([await during(asked), sent.length]).toEqual(["PRIVATE_CONTENT_ERASED", 1]);
  });

  it("one that cannot be read stops that check alone, as one not sent; a call of no debate is not asked about", async () => {
    let reads = 0;
    const { ask, sent } = world({ stays: async (runId) => { expect(runId).toBe("run-1"); reads += 1; if (reads === 1) throw new Error("no database"); return true; } });
    expect([await during(ask(OF_RUN)), await during(ask(OF_RUN)), await during(ask({ ...CHECK, runId: null } as ProviderCallRequest)), sent.length]).toEqual(["NOT_SENT", "ANSWERED", "ANSWERED", 2]);
  });
});

describe("a company that cannot be reached", () => {
  it("forty checks through an hour of it: it never counts more than three, and each check ends", async () => {
    const { ask, lost, most } = world({ down: true });
    const ends: string[] = [];
    for (let round = 0; round < 5; round += 1) {
      ends.push(...await during(Promise.all(Array.from({ length: 8 }, () => ask()))));
      await passes(12 * MINUTE);
    }
    expect(ends.filter((end) => end !== "NOT_SENT" && end !== "NOT_REACHED")).toEqual([]);
    expect([lost(), most(), (await gates.figures("deepinfra")).state]).toEqual([2, 2, "active"]);
    // One more try, lost too, of a road in another process: it is still not the call that closes the gate.
    await gates.alreadyAt("deepinfra", MODEL, 1);
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active" });
  });

  it("one check: sent, and once more a minute after; another that comes then is not sent", async () => {
    const { ask, sent, waits, most } = world({ down: true });
    expect(await during(ask())).toBe("NOT_REACHED");
    expect([sent.length, most()]).toEqual([2, 2]);
    expect(await during(ask())).toBe("NOT_SENT");
    expect([sent.length, waits.length]).toEqual([2, 1]);
  });

  it("checks that meet a count of one wait for the minute and go on when the try is answered", async () => {
    const { ask, sent, company, waits } = world({ down: true });
    await gates.figures("deepinfra");
    const first = ask();
    await settled();
    company.down = false;
    const others = Array.from({ length: 6 }, () => ask());
    await passes(MINUTE - 2_000);
    expect(sent.length).toBe(1);
    expect(await during(Promise.all([first, ...others]))).toEqual(Array(7).fill("ANSWERED"));
    expect([sent.length, waits.length > 0]).toEqual([8, true]);
  });

  it.each([[1, 1], [2, 0], [3, 0], [4, 0]])("a gate that already counts %i: %i sent, and it stays open", async (count, sends) => {
    const { ask, sent } = world({ down: true });
    await gates.alreadyAt("deepinfra", MODEL, count);
    expect(await during(ask())).toBe(count > 1 ? "NOT_SENT" : "NOT_REACHED");
    expect([sent.length, await gates.figures("deepinfra")]).toEqual([sends, { state: "active", reason: null, count: count + sends }]);
  });

  it("an AI in good standing behind the same gate goes on checking beside one that is away, which is asked again later each time", async () => {
    const { ask, beside, sent, lost, most } = world({ down: true });
    const ends: string[] = [];
    for (let round = 0; round < 6; round += 1) {
      const [away, here] = await during(Promise.all([Promise.all([ask(), ask()]), Promise.all([ask(CHECK, beside), ask(CHECK, beside)])]));
      expect(here).toEqual(["ANSWERED", "ANSWERED"]);
      ends.push(...away);
    }
    // The first two tries come within minutes; from then on it is five minutes, then fifteen.
    expect(ends.slice(4)).toContain("NOT_SENT");
    expect([lost() <= 5, most(), sent.length - lost()]).toEqual([true, 1, 12]);
  });

  it("while another AI behind its gate is in good standing and the gate counts one, an AI that is away gets no second try", async () => {
    const { ask, beside, sent, most } = world({ down: true });
    expect(await during(ask(CHECK, beside))).toBe("ANSWERED");
    expect(await during(ask())).toBe("NOT_REACHED");
    expect([sent.length, most()]).toEqual([2, 1]);
  });

  it("a check of an AI in good standing that meets a count of two waits, and leaves once an answered call that writes brought it back", async () => {
    const { ask, beside, sent } = world({ down: true });
    expect(await during(ask())).toBe("NOT_REACHED");
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 2 });
    const held = ask(CHECK, beside);
    await settled();
    expect(sent.length).toBe(2);
    expect(await during(ask(WRITING, beside))).toBe("ANSWERED");
    expect([await during(held), sent.length]).toEqual(["ANSWERED", 4]);
  });

  // The gate counts two then, and from there on it is left alone: the check of the healthy AI is not sent, and whoever asked for it goes to the next AI.
  it("the news of its neighbour's loss takes longer than the next check waits: two are lost, and an AI in good standing waits a minute and a half for an answered call, then is not sent", async () => {
    for (const [answeredMeanwhile, end] of [[false, "NOT_SENT"], [true, "ANSWERED"]] as const) {
      const { ask, beside, sent, most } = world({ down: true, newsAfter: 260 });
      const asked = Date.now();
      const away = [ask(), ask()];
      const here = Promise.all([ask(CHECK, beside), ask(CHECK, beside)]);
      await passes(30_000);
      expect([sent.length, most()]).toEqual([2, 2]);
      if (answeredMeanwhile) expect(await during(ask(WRITING, beside))).toBe("ANSWERED");
      expect(await during(here)).toEqual([end, end]);
      if (!answeredMeanwhile) expect([sent.length, Math.round((Date.now() - asked) / 1_000)]).toEqual([2, 91]);
      await during(Promise.all(away));
      gates.close();
    }
  });

  // The gate makes that call 60 seconds after the loss at the earliest, looks for it every ten, and it may take some seconds: 85 at the latest here.
  it.each([[0, 1], [5_000, 6], [9_900, 15]])("nobody writes at a gate that counts two, and it clears the count itself (first look after %i ms, answered in %i s): ten checks of an AI in good standing all go then", async (firstLook, takes) => {
    const { ask, beside, sent } = world({ down: true });
    expect(await during(ask())).toBe("NOT_REACHED");
    const lostAt = Date.now();
    looksByItself(firstLook, takes * 1_000);
    const held = Promise.all(Array.from({ length: 10 }, () => ask(CHECK, beside)));
    await passes(MINUTE);
    // A minute would be too short: the count is still two, and none has been sent.
    expect([sent.length, (await gates.figures("deepinfra")).count]).toEqual([2, 2]);
    expect(await during(held)).toEqual(Array(10).fill("ANSWERED"));
    expect([sent.length, Date.now() - lostAt]).toEqual([12, 90_000]);
  });

  it("the gate's own call is not answered either: the ten checks end unsent a minute and a half after the loss, none later", async () => {
    const { ask, beside, sent } = world({ down: true });
    expect(await during(ask())).toBe("NOT_REACHED");
    const lostAt = Date.now();
    looksByItself(0, 1_000, false);
    expect(await during(Promise.all(Array.from({ length: 10 }, () => ask(CHECK, beside))))).toEqual(Array(10).fill("NOT_SENT"));
    expect([sent.length, Date.now() - lostAt, await during(ask(CHECK, beside)), Date.now() - lostAt]).toEqual([2, 90_000, "NOT_SENT", 90_000]);
  });

  it.each([["clears the count itself", true, "ANSWERED"], ["is not answered either", false, "NOT_SENT"]])("two calls were lost that this process did not hear of, and the gate %s: a check waits a minute and a half from when it met the count, and the next does not wait again", async (_, reached, end) => {
    const { ask, sent, waits } = world();
    await gates.alreadyAt("deepinfra", MODEL, 2);
    const metAt = Date.now();
    looksByItself(9_900, 15_000, reached);
    const held = Promise.all(Array.from({ length: 10 }, () => ask()));
    await passes(MINUTE);
    expect(sent.length).toBe(0);
    expect(await during(held)).toEqual(Array(10).fill(end));
    expect([Date.now() - metAt, sent.length]).toEqual([90_000, reached ? 10 : 0]);
    const waitedSoFar = waits.length;
    expect([await during(ask()), Date.now() - metAt, waits.length]).toEqual([end, 90_000, waitedSoFar]);
  });

  it("such a count that dropped and came again starts the wait anew", async () => {
    const { ask, sent } = world();
    await gates.alreadyAt("deepinfra", MODEL, 2);
    expect(await during(ask())).toBe("NOT_SENT");
    expect(await during(ask(WRITING))).toBe("ANSWERED");
    await settled();
    expect(await during(ask())).toBe("ANSWERED");
    await gates.alreadyAt("deepinfra", MODEL, 2);
    await settled();
    const metAt = Date.now();
    expect([await during(ask()), Date.now() - metAt, sent.length]).toEqual(["NOT_SENT", 90_000, 2]);
  });

  it("two companies behind one gate are away at once: never a fifth in a row", async () => {
    const { ask, beside, company, most, lost } = world({ down: true });
    company.beside = true;
    for (let round = 0; round < 4; round += 1) await during(Promise.all([ask(), ask(CHECK, beside), ask(), ask(CHECK, beside)]));
    expect([lost() > 1, most() <= 3, (await gates.figures("deepinfra")).state]).toEqual([true, true, "active"]);
  });

  it("the copy that rescues a broken reply waits for its try, and at a count of two for an answer that brings it back; without one it is not sent", async () => {
    const { ask, sent, company, waits } = world({ down: true });
    await gates.figures("deepinfra");
    expect(await during(ask())).toBe("NOT_REACHED");
    expect([await during(ask()), sent.length]).toEqual(["NOT_SENT", 2]);
    company.down = false;
    const rescued = ask(RESCUE);
    expect(await during(ask(WRITING))).toBe("ANSWERED");
    expect([await during(rescued), sent.length, waits.length > 0]).toEqual(["ANSWERED", 4, true]);
    await gates.alreadyAt("deepinfra", MODEL, 2);
    await settled();
    expect([await during(ask(RESCUE)), sent.length]).toEqual(["NOT_SENT", 4]);
  });

  it("a gate that counts three is brought back by an answered call that writes: checks leave again", async () => {
    const { ask, sent } = world();
    // At four the gate lets only its own call go.
    await gates.alreadyAt("deepinfra", MODEL, 3);
    expect([await during(ask()), sent.length]).toEqual(["NOT_SENT", 0]);
    expect(await during(ask(WRITING))).toBe("ANSWERED");
    await settled();
    expect([await during(ask()), (await gates.figures("deepinfra")).count]).toEqual(["ANSWERED", 0]);
  });

  it("at a count of one the next check leaves seven seconds after the one before, when that one has not ended", async () => {
    const { ask, sent, guard } = world();
    await gates.alreadyAt("deepinfra", MODEL, 1);
    const started = Date.now();
    void guard.gateway(REF, { call: () => new Promise<ProviderCallResult>(() => undefined) }).call(CHECK);
    await passes(100);
    const next = ask();
    await passes(6_000);
    expect(sent.length).toBe(0);
    expect(await during(next)).toBe("ANSWERED");
    expect(Date.now() - started).toBe(7_000);
  });

  it("an AI that is away is asked again a minute, then five, then fifteen minutes after its last undelivered call, also at a gate that counts nothing", async () => {
    const { ask, beside, sent, lost } = world({ down: true });
    expect([await during(ask()), sent.length]).toEqual(["NOT_REACHED", 2]);
    for (const wait of [5, 15, 15]) {
      expect(await during(ask(WRITING, beside))).toBe("ANSWERED");
      await passes((wait - 0.5) * MINUTE);
      expect([wait, await during(ask())]).toEqual([wait, "NOT_SENT"]);
      await passes(MINUTE);
      expect([wait, await during(ask())]).toEqual([wait, "NOT_REACHED"]);
    }
    expect(lost()).toBe(5);
  });

  it("a check at a count of one does not leave beside another that left a moment ago", async () => {
    let release = (): void => undefined;
    const { ask, sent, vendorOf, guard } = world({ down: true });
    await gates.alreadyAt("deepinfra", MODEL, 1);
    const slow = guard.gateway(REF, { call: async (request) => {
      await new Promise<void>((resolve) => { release = resolve; });
      return vendorOf(REF).call(request);
    } }).call(CHECK).catch(() => "LOST");
    await passes(100);
    const waiting = ask();
    await passes(300);
    expect(sent.length).toBe(0);
    release();
    await during(slow);
    expect([await during(waiting), sent.length]).toEqual(["NOT_SENT", 1]);
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 2 });
  });
});

it("a gate that cannot be read: what was lost here is its count, and it stays open", async () => {
  const { ask, most, lost } = world({ down: true, readGate: async () => { throw new Error("no answer"); } });
  await gates.figures("deepinfra");
  for (let round = 0; round < 4; round += 1) {
    await during(Promise.all(Array.from({ length: 6 }, () => ask())));
    await passes(12 * MINUTE);
  }
  expect([lost() > 1, lost() <= 3, most() <= 3, (await gates.figures("deepinfra")).state]).toEqual([true, true, true, "active"]);
});

it("a closed gate, or one whose day is over, refuses by itself: the check is sent and nothing waits", async () => {
  for (const over of [{ state: "halted", unsent: 5 }, { windowOpen: false, unsent: 4 }]) {
    const { ask, sent, waits } = world({ readGate: async (gate) => gateStateFor(gate, over) });
    expect([await during(ask()), sent.length, waits]).toEqual(["ANSWERED", 1, []]);
    gates.close();
  }
});

it("a check that a one-company debate already holds back by its own rule leaves as it came, and its loss is known here", async () => {
  for (const mark of [{ undeliveredOnce: true }, { singleSend: true }]) {
    const { ask, sent, book } = world({ down: true });
    const marked = { ...CHECK, ...mark } as ProviderCallRequest;
    expect([await during(ask(marked)), sent.length, sent[0] === marked]).toEqual(["NOT_REACHED", 1, true]);
    expect(await book.look("deepinfra", (seen) => [seen.lost > 0, seen.unsettled])).toEqual([true, true]);
    gates.close();
  }
});

it("the shared numbers are the gate program's own, and one road leaves room for one more try", async () => {
  const program = await readFile("packages/providers/ops/preview_budget_authority.py", "utf8");
  expect(/^UNSENT_HALT_STREAK = (\d+)$/mu.exec(program)?.[1]).toBe(String(GATE_COUNT.closesAt));
  expect([GATE_COUNT.leaveAtMost + 1 < GATE_COUNT.closesAt, GATE_COUNT.checksStopAt < GATE_COUNT.leaveAtMost]).toEqual([true, true]);
});

it("a debate that stops while its check waits for the minute: the check never leaves", async () => {
  const { gateway, sent, company } = world({ down: true });
  await gates.figures("deepinfra");
  const scheduler = createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } as never });
  const lane = scheduler.openLane("one");
  const throughLane = laneGateway({ lane, scheduler, subject: subjects.subjectOf(REF), provider: gateway });
  const ended = throughLane.call(CHECK).catch((error: { code?: string }) => error.code);
  await settled();
  company.down = false;
  lane.stop();
  expect([await during(ended), sent.length]).toEqual(["CALL_LANE_STOPPED", 1]);
  lane.close();
});
