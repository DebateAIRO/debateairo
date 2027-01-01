/**
 * The server's own passes over the readings that stopped, and a person's own presses, against the REAL spending gate programs
 * (tests/support/real-gates.ts). At four calls in a row that never reach a vendor its gate holds every other back, and its own
 * next call decides whether it stops; neither may ever be what stops it. The server is the real one (before-start-server.ts),
 * a pass is made each minute as in main.ts, and every call of it goes through the real gate program, answered or never reaching its vendor. Offline; every question is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PreStartChargeEntry } from "@debateai/budget";
import type { SavedQuestionDoc, StartCombineResponse, StartListsEvent } from "@debateai/contract";
import { START_STEP_TIMING } from "@debateai/map";
import {
  PREVIEW_GLM_DEADLINE_MS, PREVIEW_REVIEWED_PROVIDER_REFS, PreviewGateUnsent, parsePreviewProviderTestConfig, parseProviderDiscoveryTargets, previewModelRow,
  previewProbeControls, previewTargetJsonRow
} from "@debateai/providers";
import { debateShapePolicyStartValues, debateShapeStartStepStartValues } from "@debateai/register";
import { clarifyForAsk } from "../../apps/api/src/ask-clarify.js";
import { createProviderDiscoveryResolver, type ProviderDiscoveryProbeStore } from "../../apps/api/src/provider-discovery.js";
import { pressPublicFlag, type PublicFlagPorts } from "../../apps/api/src/public-flag.js";
import { createContentCheckGateCall, createPreviewPublicationJudgeTransport } from "../../apps/api/src/publication-check/gate-transport.js";
import type { SavedQuestionFinished } from "../../apps/api/src/saved-questions/service.js";
import { PERSON_GATE, createPersonGates } from "@debateai/providers";
import { createStartCharges } from "../../apps/api/src/start-step/charge.js";
import { createStartGates } from "../../apps/api/src/start-step/gates.js";
import { newStartStepKey, newStartTryRef } from "../../apps/api/src/start-step/signing.js";
import { createStartStep } from "../../apps/api/src/start-step/step.js";
import { createStartTransport } from "../../apps/api/src/start-step/transport.js";
import { supportDraftAnswerInstruction } from "../../apps/api/src/support/answer.js";
import { createSupportGateModel } from "../../apps/api/src/support/gate-model.js";
import { buildSupportDraftAnswerPrompt } from "../../apps/api/src/support/prompt.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { realGates, type RealGate, type RealGates } from "../support/real-gates.js";
import { SAVED_ACTIVE, savedDocOf, savedScopeOf, savedSigner } from "../support/saved-questions.js";

const MINUTE = 60_000;
const ANGLES = [{ angleId: "g1", kind: "OPPOSITE_CASE" as const, label: "The case against", focus: "Why it could be a mistake." },
  { angleId: "g2", kind: "PRACTICAL" as const, label: "What it would take", focus: "What building it would need." }];
let server: BeforeStartServer;
let gates: RealGates;

/** The gates answer their state from a reading up to a second old: a wait here moves the clock as a real one would. */
const gatePause = async (ms: number): Promise<void> => { vi.setSystemTime(Date.now() + ms); };
/** One lock for every server of a test, as the database has one. */
function oneLock() {
  const state = { taken: false, ran: 0 };
  return { state, oneAtATime: async <T>(pass: (mine: () => boolean) => Promise<T>): Promise<T | null> => {
    if (state.taken) return null;
    state.taken = true;
    state.ran += 1;
    try {
      return await pass(() => true);
    } finally {
      state.taken = false;
    }
  } };
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T09:00:00.000Z") });
  gates = realGates();
  server = await beforeStartServer({ gates, gatePause });
});
afterEach(async () => {
  await server.close();
  gates.close();
  vi.useRealTimers();
});

/** `count` questions of one account whose reading stopped with the server: before its plan had come, or before its lists had. */
async function stopped(count: number, before: "PLAN" | "LISTS"): Promise<void> {
  const { ownerRef, userId } = server.maria.authenticated;
  const who = { ownerRef, userId };
  const binding = { ownerScope: savedScopeOf(who), planKey: "premium" as const };
  const gate = { teamAdmits: true, consentGiven: async () => true, bindingOf: async () => binding };
  for (let at = 0; at < count; at += 1) {
    const questionLine = `Should the town build pier number ${String(at + 1)} by the harbour?`;
    const signs = savedSigner(server.key, who);
    const tryRef = newStartTryRef();
    const made = savedDocOf(signs, { check: { tryRef, questionLine }, menu: null, late: [], readLine: questionLine });
    const doc = { ...made, reading: { ...made.reading, end: "LEFT_EARLY" } } as SavedQuestionDoc;
    await server.service.create(who, { doc }, gate);
    expect(await server.service.finish(who, binding, { kind: "LISTS", readLine: questionLine, readingLevel: "plain", checkRef: signs.check({ tryRef, questionLine }),
      askedFor: { line: questionLine, answers: [] }, lists: [], angles: before === "PLAN" ? [] : ANGLES, failed: [], ended: false, noneReason: null } as SavedQuestionFinished)).toBe("KEPT");
  }
}
const marks = async (): Promise<number> => (await server.keys.listUnfinished()).length;
/** A pass each minute; the highest count each gate had after any of them. */
async function passes(minutes: number): Promise<Record<RealGate, number>> {
  const most = { anthropic: 0, deepinfra: 0 };
  for (let minute = 0; minute < minutes; minute += 1) {
    vi.setSystemTime(Date.now() + MINUTE);
    await server.resumeTick();
    for (const gate of ["anthropic", "deepinfra"] as const) most[gate] = Math.max(most[gate], (await gates.figures(gate)).count);
  }
  return most;
}
const ACTIVE = { state: "active", reason: null };

describe("the stand-ins count as the real thing does", () => {
  it("four calls that never reach the vendor make the real gate hold every other back; its own call is the fifth that stops it", async () => {
    for (let call = 1; call <= 4; call += 1) {
      expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count: call - 1 });
      expect(await gates.ordinary("anthropic", false)).not.toBe("ANSWERED");
    }
    expect(await gates.ordinary("anthropic")).toBe("CONCURRENCY_LIMIT_REACHED");
    expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count: 4 });
    expect(await gates.own("anthropic", false)).toBe("not_reached");
    expect(await gates.figures("anthropic")).toEqual({ state: "halted", reason: "provider_unreachable", count: 5 });
    expect(await gates.ordinary("anthropic")).toBe("AUTHORITY_HALTED");
    expect(await gates.ordinary("deepinfra")).toBe("ANSWERED");
  });
});

describe("the server's own passes with a vendor out of reach for five hours", () => {
  for (const count of [1, 2, 3, 6]) {
    for (const [name, out, before, reached] of [
      ["every vendor out, the plans missing", ["anthropic", "deepinfra"], "PLAN", { anthropic: 2, deepinfra: 0 }],
      ["every vendor out, the lists missing", ["anthropic", "deepinfra"], "LISTS", { anthropic: 2, deepinfra: 2 }],
      ["one vendor out, the lists missing", ["deepinfra"], "LISTS", { anthropic: 0, deepinfra: 2 }],
      ["the other vendor out, the plans missing", ["anthropic"], "PLAN", { anthropic: 2, deepinfra: 0 }]
    ] as const) {
      it(`${String(count)} question(s), ${name}: one call and an hour later one try are all each gate gets, which stays open; with the vendor back all of them end`, async () => {
        await stopped(count, before);
        for (const vendor of out) server.outOfReach.add(vendor);
        expect(await passes(5 * 60)).toEqual(reached);
        expect(server.unanswered()).toBe(reached.anthropic + reached.deepinfra);
        for (const gate of ["anthropic", "deepinfra"] as const) expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: reached[gate] });
        expect(await marks()).toBe(count);
        // The vendor is back: an ordinary call passes, and from then on so do the server's own.
        server.outOfReach.clear();
        for (const gate of ["anthropic", "deepinfra"] as const) expect(await gates.ordinary(gate)).toBe("ANSWERED");
        await passes(30);
        expect(await marks()).toBe(0);
        // Each question's plan and lists and last step, once: never more than its own Next would have asked.
        expect([server.asked("ANGLES"), server.asked("LIST"), server.asked("MERGE")]).toEqual([before === "PLAN" ? count : 0, 5 * count, count]);
      }, 120_000);
    }
  }

  it("a vendor that comes and goes: two calls more at the most after each answered one", async () => {
    await stopped(3, "LISTS");
    server.outOfReach.add("deepinfra");
    for (let round = 0; round < 4; round += 1) {
      expect((await passes(60)).deepinfra).toBeLessThanOrEqual(2);
      expect(await gates.ordinary("deepinfra")).toBe("ANSWERED");
    }
    // Four hours, four openings.
    expect(server.unanswered()).toBeLessThanOrEqual(2 * 4);
    expect((await gates.figures("deepinfra")).state).toBe("active");
  }, 120_000);
});

describe("a quiet night after an outage, with nobody else on the site", () => {
  const both = ["anthropic", "deepinfra"] as const;
  const counts = async () => ({ anthropic: (await gates.figures("anthropic")).count, deepinfra: (await gates.figures("deepinfra")).count });

  it("the vendors are back within the hour: the one try finds them, and every question ends then, each call of it made once", async () => {
    await stopped(3, "LISTS");
    for (const vendor of both) server.outOfReach.add(vendor);
    // The first calls go out at the third minute, when a reading counts as stopped, and are not answered.
    await passes(20);
    expect(await counts()).toEqual({ anthropic: 1, deepinfra: 1 });
    server.outOfReach.clear();
    await passes(42);
    expect([await marks(), server.asked()]).toEqual([3, 0]);
    await passes(3);
    expect(await marks()).toBe(0);
    expect(await counts()).toEqual({ anthropic: 0, deepinfra: 0 });
    expect([server.asked("LIST"), server.asked("MERGE"), server.unanswered()]).toEqual([15, 3, 2]);
  }, 120_000);

  it("they are out for a whole day: no gate ever counts more than two, and nothing given is lost; one answered call of anybody's, and every question ends", async () => {
    await stopped(3, "LISTS");
    for (const vendor of both) server.outOfReach.add(vendor);
    const most = await passes(23 * 60);
    expect(most).toEqual({ anthropic: 2, deepinfra: 2 });
    expect([server.unanswered(), server.asked(), await marks()]).toEqual([4, 0, 3]);
    // Back: nothing goes out by itself.
    server.outOfReach.clear();
    await passes(30);
    expect([server.unanswered(), server.asked(), await marks()]).toEqual([4, 0, 3]);
    for (const vendor of both) expect(await gates.ordinary(vendor)).toBe("ANSWERED");
    await passes(5);
    expect(await marks()).toBe(0);
    expect([server.asked("LIST"), server.asked("MERGE")]).toEqual([15, 3]);
  }, 600_000);

  it("a count that others left at one: the try comes an hour after the first pass found it, also in a server that has just started", async () => {
    await stopped(1, "LISTS");
    await gates.ordinary("deepinfra", false);
    await passes(50);
    expect(server.asked()).toBe(0);
    await server.close();
    const { maria, store, keys, key } = server;
    server = await beforeStartServer({ gates, gatePause, from: { maria, store, keys, key } });
    await passes(59);
    expect(server.asked()).toBe(0);
    await passes(5);
    expect(await marks()).toBe(0);
    expect(await counts()).toEqual({ anthropic: 0, deepinfra: 0 });
  }, 120_000);
});

describe("several servers of the site in the same second", () => {
  it("one of them makes the pass and the others none; no gate counts more than one after it, and never more than two", async () => {
    await stopped(6, "LISTS");
    const lock = oneLock();
    const { maria, store, keys, key } = server;
    const three = await Promise.all([1, 2, 3].map(() => beforeStartServer({ gates, gatePause, oneAtATime: lock.oneAtATime, from: { maria, store, keys, key } })));
    for (const one of three) for (const vendor of ["anthropic", "deepinfra"] as const) one.outOfReach.add(vendor);
    const together = async (minutes: number): Promise<void> => {
      for (let minute = 0; minute < minutes; minute += 1) {
        vi.setSystemTime(Date.now() + MINUTE);
        await Promise.all(three.map((one) => one.resumeTick()));
        for (const gate of ["anthropic", "deepinfra"] as const) expect((await gates.figures(gate)).count).toBeLessThanOrEqual(2);
      }
    };
    try {
      await together(2);
      expect(lock.state.ran).toBe(0);
      await together(1);
      expect(lock.state.ran).toBe(1);
      expect(three.filter((one) => one.unanswered() > 0)).toHaveLength(1);
      expect([(await gates.figures("anthropic")).count, (await gates.figures("deepinfra")).count]).toEqual([1, 1]);
      await together(4 * 60);
      expect(three.reduce((sum, one) => sum + one.unanswered(), 0)).toBe(4);
      for (const one of three) one.outOfReach.clear();
      for (const vendor of ["anthropic", "deepinfra"] as const) expect(await gates.ordinary(vendor)).toBe("ANSWERED");
      await together(30);
      expect(await marks()).toBe(0);
      expect(three.reduce((sum, one) => sum + one.asked("LIST"), 0)).toBe(30);
      expect(three.reduce((sum, one) => sum + one.asked("MERGE"), 0)).toBe(6);
    } finally {
      for (const one of three) await one.close();
    }
  }, 300_000);
});

describe("a gate whose count is not zero before the pass", () => {
  for (const already of [2, 4]) {
    for (const vendor of ["anthropic", "deepinfra"] as const) {
      it(`${vendor} at ${String(already)}: the passes add nothing to it, also after a restart of the server, and open no question`, async () => {
        await stopped(2, "LISTS");
        for (let call = 0; call < already; call += 1) await gates.ordinary(vendor, false);
        server.outOfReach.add(vendor);
        const opened = server.opens.length;
        await passes(60);
        expect([server.opens.length, server.unanswered(), server.asked()]).toEqual([opened, 0, 0]);
        // Another process, which remembers nothing of the passes before.
        await server.close();
        const { maria, store, keys, key } = server;
        server = await beforeStartServer({ gates, gatePause, from: { maria, store, keys, key } });
        server.outOfReach.add(vendor);
        await passes(120);
        expect([server.opens.length, server.unanswered(), server.asked()]).toEqual([0, 0, 0]);
        expect(await gates.figures(vendor)).toEqual({ ...ACTIVE, count: already });
        expect((await server.keys.listUnfinished()).map((one) => one.tries)).toEqual([0, 0]);
        // An answered call puts the count back to zero: both questions then end. At four only the gate's own call goes.
        server.outOfReach.clear();
        if (already === 4) {
          expect(await gates.ordinary(vendor)).toBe("CONCURRENCY_LIMIT_REACHED");
          expect(await gates.own(vendor)).toBe("answered");
        } else expect(await gates.ordinary(vendor)).toBe("ANSWERED");
        await passes(10);
        expect(await marks()).toBe(0);
      }, 120_000);
    }
  }

  it("a stopped gate: nothing is asked of any vendor, and no question opened", async () => {
    await stopped(2, "LISTS");
    for (let call = 0; call < 4; call += 1) await gates.ordinary("deepinfra", false);
    expect(await gates.own("deepinfra", false)).toBe("not_reached");
    expect((await gates.figures("deepinfra")).state).toBe("halted");
    const opened = server.opens.length;
    await passes(60);
    expect([server.asked(), server.unanswered(), server.opens.length]).toEqual([0, 0, opened]);
    expect(await marks()).toBe(2);
  }, 60_000);
});

describe("a person's own presses with a vendor out of reach", () => {
  const both = ["anthropic", "deepinfra"] as const;
  type Vendors = readonly RealGate[];
  /** The highest count each gate had after any call. */
  let most: Record<RealGate, number>;
  /** The calls each gate was given that never reached its vendor. */
  let missed: Record<RealGate, number>;
  const lineOf = (at: number): string => `Should the town build pier number ${String(at)} by the harbour?`;
  const personOf = () => {
    const { ownerRef } = server.maria.authenticated;
    return { ownerRef, ownerScope: savedScopeOf({ ownerRef }), funding: null, planKey: "premium" as const, settingsVersion: SAVED_ACTIVE, country: "RO", textGoesPublic: false };
  };
  const note = async (): Promise<void> => { for (const gate of both) most[gate] = Math.max(most[gate], (await gates.figures(gate)).count); };
  /** Next: the language check beside the question check, which has its backup at the other vendor. The signed check, or null. */
  async function next(at: number, events: { event: string }[]): Promise<string | null> {
    let signed: string | null = null;
    await server.step.check({ question_line: lineOf(at), site_language: "en", reading_level: "plain", ...personOf() }, (event) => {
      events.push(event);
      if (event.event === "check") signed = event.data.check_ref;
    }, new AbortController().signal);
    await note();
    return signed;
  }
  /** "Show me the paths", or "Write the paths again" with another answer: the check of the question with its answers, the plan and the lists. */
  async function paths(at: number, check: string, answer: string, events: { event: string }[]): Promise<void> {
    await server.step.lists({ question_line: lineOf(at), check, site_language: "en", reading_level: "plain", box_line: lineOf(at),
      said: { answers: [{ question: "Until when?", answer }] }, ...personOf() }, (event) => { events.push(event); }, new AbortController().signal);
    await note();
  }
  /** One press after the other as the page makes them: Next, the clarifying questions, "Show me the paths". */
  async function press(at: number): Promise<StartListsEvent[]> {
    const events: StartListsEvent[] = [];
    const check = await next(at, events);
    if (check === null) return events;
    events.length = 0;
    await server.askClarify.read(personOf().ownerRef, lineOf(at), null, { tryRef: null }).catch(() => undefined);
    await paths(at, check, "Up to 2030", events);
    return events;
  }
  const endOf = (events: readonly StartListsEvent[]): unknown => events.at(-1)?.event;
  beforeEach(async () => {
    await server.close();
    server = await beforeStartServer({ gates, gatePause, checksAsk: true });
    most = { anthropic: 0, deepinfra: 0 };
    missed = { anthropic: 0, deepinfra: 0 };
    const sent = gates.sent.bind(gates);
    vi.spyOn(gates, "sent").mockImplementation(async (gate, model, reached) => {
      if (!reached) missed[gate as RealGate] += 1;
      await sent(gate, model, reached);
    });
  });

  for (const [name, out] of [["every vendor", both], ["the vendor of most lists", ["deepinfra"]], ["the vendor of the checks and the plan", ["anthropic"]]] as const) {
    for (const [how, presses] of [["one press", 1], ["five presses, one a minute", 5], ["five presses in the same second", 5], ["fifty presses, one a minute", 50],
      ["fifty presses in the same second", 50]] as const) {
      it(`${name} out of reach, ${how}: no gate ever counts five, each stays open, every press ends, and with the vendor back the next one finds everything again`, async () => {
        for (const vendor of out) server.outOfReach.add(vendor);
        const all: StartListsEvent[][] = [];
        if (how.endsWith("same second")) all.push(...await Promise.all(Array.from({ length: presses }, (_, at) => press(at))));
        else for (let at = 0; at < presses; at += 1) { all.push(await press(at)); vi.setSystemTime(Date.now() + MINUTE); }
        expect(all.map(endOf)).toEqual(all.map(() => "end"));
        expect(server.unanswered()).toBeGreaterThan(0);
        for (const gate of both) {
          expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: most[gate] });
          // Only the presses of more than half an hour come to four.
          const atMost = how === "fifty presses, one a minute" ? 4 : 3;
          expect(most[gate]).toBeLessThanOrEqual(atMost);
          expect(missed[gate]).toBeLessThanOrEqual(atMost);
          if (!out.includes(gate as never)) expect(most[gate]).toBe(0);
        }
        // Back: a gate at a count of four takes nobody's call until its own was answered.
        server.outOfReach.clear();
        for (const gate of out) {
          if (most[gate] === 4) expect(await gates.own(gate)).toBe("answered");
          expect(await gates.ordinary(gate)).toBe("ANSWERED");
        }
        vi.setSystemTime(Date.now() + 5 * MINUTE);
        const before = [server.asked("ANGLES"), server.asked("LIST")];
        const events = await press(100);
        expect([server.asked("ANGLES"), server.asked("LIST")].map((count, at) => count - before[at]!)).toEqual([1, 5]);
        expect(events.filter((event) => event.event === "list" || event.event === "late_list")).toHaveLength(5);
        for (const gate of both) expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: 0 });
      }, 120_000);
    }
  }

  /** A public debate somebody reports, as the Report button's check reads it. */
  const QUOTE = "Queues at the pier run long at rush hour.";
  const PAGE = { question: "Should the town build a pier?", answer: { summary_segments: [{ text: "Yes, on balance." }], nodes: [{ claim: QUOTE }] } };
  const RUN = "11111111-1111-4111-8111-111111111111";
  /** The Report button's shipped check over this fetch, the database's part stood in: what the person hears. */
  function reportOver(fetchImplementation: typeof fetch): () => Promise<string> {
    const judge = createPreviewPublicationJudgeTransport({ fetch: fetchImplementation });
    const ports = {
      repository: { readTarget: async () => RUN, open: async () => "CHECK" }, seal: async () => ({}), readPublicDebate: async () => PAGE, judge: () => judge,
      settlement: { settle: async (row: { verdict: string }) => row.verdict === "AGREE" ? "HIDDEN" : "QUEUED" }, limits: { personHour: 1, debateDay: 1, siteDay: 1 }
    } as unknown as PublicFlagPorts;
    return () => pressPublicFlag({ ownerRef: RUN, publicationRef: RUN, flagId: RUN, where: "The question", claim: "It names a private person." }, ports);
  }
  /** One question to the support chat over this fetch. */
  function chatOver(fetchImplementation: typeof fetch): () => Promise<string> {
    const model = createSupportGateModel({ send: createContentCheckGateCall({ fetch: fetchImplementation }), cutOff: () => false });
    const { packet } = buildSupportDraftAnswerPrompt({ instruction: supportDraftAnswerInstruction("[S1] Open the new debate page.", "en"), visitorMessage: "How do I start?" });
    return () => model.complete({ packet, language: "en" }).then(() => "ANSWERED", (error: { code: string }) => error.code);
  }
  /** The gates' fetch with these vendors out of reach, and how many calls it was given. */
  const vendorFetch = (out: Vendors): typeof fetch => (async (_url: unknown, init: RequestInit) => {
    const { model } = JSON.parse(String(init.body)) as { model: string };
    const gate = previewModelRow(model)!.provider as RealGate;
    await gates.sent(gate, model, !out.includes(gate));
    most[gate] = Math.max(most[gate], (await gates.figures(gate)).count);
    if (out.includes(gate)) throw new PreviewGateUnsent();
    const text = String(init.body).includes("report_claim") ? JSON.stringify({ verdict: "AGREE", reason: "PERSONAL", quote: QUOTE }) : "OK";
    return new Response(JSON.stringify(gate === "anthropic"
      ? { id: "msg_1", type: "message", role: "assistant", model, stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 9, output_tokens: 1 } }
      : { id: "c_1", object: "chat.completion", model, choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "OK" } }],
        usage: { prompt_tokens: 9, completion_tokens: 1, total_tokens: 10, estimated_cost: 0 } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  const LINE_UP = ["claude-haiku-5-5", "zai-org/GLM-5.3-Flash", "Qwen/Qwen3.8-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017", "XiaomiMiMo/MiMo-V2.6-Pro"];
  /** Start's own look at which AIs answer: the site's discovery, over this fetch. How many of the five answered. */
  function lookOver(fetchImplementation: typeof fetch): () => Promise<number> {
    const refs = PREVIEW_REVIEWED_PROVIDER_REFS.filter((ref) => LINE_UP.includes(String(previewTargetJsonRow(ref).model)));
    const configuredProviders = refs.map((providerRef) => {
      const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
      return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
    });
    const kept = new Map<string, Parameters<ProviderDiscoveryProbeStore["record"]>[0]>();
    const look = createProviderDiscoveryResolver({ configuredProviders, targets: parseProviderDiscoveryTargets(JSON.stringify(refs.map(previewTargetJsonRow)), configuredProviders),
      probes: { readLatest: async () => [...kept.values()], record: async (one) => { kept.set(one.providerRef, one); } }, probeFreshnessMs: 10 * MINUTE,
      probeTimeoutMs: PREVIEW_GLM_DEADLINE_MS, probeControlsFor: previewProbeControls, fetchImplementation, previewRound: true });
    return async () => new Set((await look(LINE_UP)).map((member) => member.model_id)).size;
  }
  const START_JOURNEYS: readonly (readonly [string, readonly (readonly ["next" | "start", number])[], number])[] = [
    ["one Next, Start three minutes later, then Start again on the notice", [["next", 0], ["start", 3], ["start", 3.3]], 3],
    ["five Starts, one a minute, and no Next", [0, 1, 2, 3, 4].map((at) => ["start", at] as const), 3],
    ["fifty Nexts, one a minute, then Start and Start again", [...Array.from({ length: 50 }, (_, at) => ["next", at] as const), ["start", 51], ["start", 51.3]], 4]
  ];
  for (const [name, journey, atMost] of START_JOURNEYS) for (const out of [["deepinfra"], ["anthropic"], both] as const) {
    it(`${out.join(" and ")} out of reach, ${name}: no gate counts more than ${String(atMost)}, and Start still learns which AIs answer`, async () => {
      for (const vendor of out) server.outOfReach.add(vendor);
      const look = lookOver(server.personGates.behind(vendorFetch(out)));
      const began = Date.now();
      for (const [what, minute] of journey) {
        vi.setSystemTime(Math.max(Date.now(), began + minute * MINUTE));
        if (what === "next") await press(minute);
        else expect(await look()).toBe(out.length === 2 ? 0 : out[0] === "deepinfra" ? 1 : 4);
      }
      for (const gate of both) {
        expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: most[gate] });
        expect(most[gate]).toBeLessThanOrEqual(atMost);
      }
    }, 120_000);
  }

  // Everything a person can press before a debate runs, in the order the page offers it, and "Just answer it" on another question.
  for (const out of [["deepinfra"], ["anthropic"], both] as const) for (const [name, people] of [["one person", 1], ["ten people, one a minute", 10]] as const) {
    it(`${out.join(" and ")} out of reach, ${name}: Next, the questions, the paths, the paths again, Start, Start on the notice, "Just answer it": no gate counts more than three`, async () => {
      for (const vendor of out) server.outOfReach.add(vendor);
      const look = lookOver(server.personGates.behind(vendorFetch(out)));
      const start = async (): Promise<number> => { await server.questionCheck.check(); return look(); };
      for (let at = 0; at < people; at += 1) {
        const events: { event: string }[] = [];
        const check = await next(at, events);
        // With one vendor out the check is the other one's; with both out nobody has read the question.
        expect(check !== null || out.length === 2, String(at)).toBe(true);
        if (check !== null) {
          await server.askClarify.read(personOf().ownerRef, lineOf(at), null, { tryRef: null }).catch(() => undefined);
          for (const answer of ["Up to 2030", "Up to 2050"]) {
            await paths(at, check, answer, events);
            vi.setSystemTime(Date.now() + 5_000);
          }
        }
        const answering = out.length === 2 ? 0 : out[0] === "deepinfra" ? 1 : 4;
        expect(await start()).toBe(answering);
        expect(await start()).toBe(answering);
        await clarifyForAsk({ owner: { ownerRef: personOf().ownerRef, funding: null }, questionLine: `And ${lineOf(at)}`, madeFor: { tryRef: null }, signal: new AbortController().signal, port: server.askClarify, withOutcome: true });
        expect(await start()).toBe(answering);
        await note();
        vi.setSystemTime(Date.now() + MINUTE);
      }
      for (const gate of both) {
        expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: most[gate] });
        expect(most[gate]).toBeLessThanOrEqual(3);
        expect(missed[gate]).toBeLessThanOrEqual(3);
      }
    }, 120_000);
  }

  it("the same five Starts without the guard bring the gate to the count at which only its own call decides: what they are measured against", async () => {
    const look = lookOver(vendorFetch(["deepinfra"]));
    for (let at = 0; at < 5; at += 1) { await look(); vi.setSystemTime(Date.now() + MINUTE); }
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 4 });
    expect(await gates.own("deepinfra", false)).toBe("not_reached");
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "halted", count: 5 });
  }, 60_000);

  it("Start's look with every vendor up finds all five, also when one gate counted a stray failure or two", async () => {
    for (const count of [0, 1, 2]) {
      const look = lookOver(server.personGates.behind(vendorFetch([])));
      for (const gate of both) for (let call = 0; call < count; call += 1) await gates.ordinary(gate, false);
      vi.setSystemTime(Date.now() + 5 * MINUTE);
      expect(await look()).toBe(5);
      for (const gate of both) expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: 0 });
    }
  }, 60_000);

  for (const [name, pressed, count] of [["alone", false, 2], ["beside a press every ten minutes", true, 4]] as const) it(`a content check made every minute for five hours, ${name}: the gate comes to ${String(count)} and never stops`, async () => {
    const send = createContentCheckGateCall({ fetch: server.personGates.behind(vendorFetch(["anthropic"]), PERSON_GATE.othersUpTo) });
    const { packet } = buildSupportDraftAnswerPrompt({ instruction: supportDraftAnswerInstruction("[S1] Open the new debate page.", "en"), visitorMessage: "How do I start?" });
    server.outOfReach.add("anthropic");
    const ends = new Set<string>();
    for (let at = 0; at < 5 * 60; at += 1) {
      vi.setSystemTime(Date.now() + MINUTE);
      await send({ packet, signal: new AbortController().signal }).then(() => ends.add("answered"), (error: { kind: string; billed: boolean }) => ends.add(`${error.kind} ${String(error.billed)}`));
      if (pressed && at % 10 === 0) await press(at);
    }
    expect([...ends]).toEqual(["REFUSED false"]);
    expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count });
  }, 120_000);

  // The support chat and the Report button have one AI and no backup: with nobody else on the site only their own calls can find it back.
  const ALONE = [["the support chat", ["chat"], "SUPPORT_MODEL_UNAVAILABLE"], ["the Report button", ["report"], "WITH_A_PERSON"], ["both", ["chat", "report"], "SUPPORT_MODEL_UNAVAILABLE"]] as const;
  for (const [name, roads, unavailable] of ALONE) for (const outFor of [3, 10, 25]) for (const every of [1, 5]) {
    it(`${name} alone, one press every ${String(every)} minute(s), the vendor out for ${String(outFor)} minutes: the gate stays open, and at most half an hour after the vendor is back they are answered again`, async () => {
      const out: RealGate[] = ["anthropic"];
      const send = server.personGates.behind(vendorFetch(out));
      const ask = { chat: chatOver(send), report: reportOver(send) };
      const began = Date.now();
      let answeredAfter: number | null = null;
      const heard: string[] = [];
      for (let minute = 0; minute <= outFor + 40; minute += every) {
        vi.setSystemTime(Math.max(Date.now(), began + minute * MINUTE));
        if (minute >= outFor) out.length = 0;
        for (const road of roads) {
          const said = await ask[road]();
          const answered = said === "ANSWERED" || said === "HIDDEN";
          if (answered) answeredAfter ??= minute - outFor;
          else heard.push(said);
          // Once one of them was answered, every later one is.
          expect(answered, `${road} at minute ${String(minute)}`).toBe(answeredAfter !== null);
        }
      }
      expect(heard).toContain(unavailable);
      expect(answeredAfter).not.toBeNull();
      expect(answeredAfter!).toBeLessThanOrEqual(30 + every);
      expect(most.anthropic).toBeLessThanOrEqual(3);
      expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count: 0 });
    }, 60_000);
  }

  for (const [name, roads] of ALONE) it(`${name} alone, pressed every minute for five hours with the vendor out: the gate comes to four and is never stopped`, async () => {
    const send = server.personGates.behind(vendorFetch(["anthropic"]));
    const ask = { chat: chatOver(send), report: reportOver(send) };
    for (let at = 0; at < 5 * 60; at += 1) { for (const road of roads) await ask[road](); vi.setSystemTime(Date.now() + MINUTE); }
    expect(missed.anthropic).toBe(4);
    expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count: 4 });
  }, 120_000);

  for (const out of [["deepinfra"], ["anthropic"], both] as const) for (const people of [10, 60]) {
    it(`${out.join(" and ")} out of reach, ${String(people)} people, one a minute, through everything before Start, each with a chat question and a report beside: no gate is stopped`, async () => {
      for (const vendor of out) server.outOfReach.add(vendor);
      const send = server.personGates.behind(vendorFetch(out));
      const [look, chat, report] = [lookOver(send), chatOver(send), reportOver(send)];
      for (let at = 0; at < people; at += 1) {
        await Promise.all([press(at), chat(), report()]);
        await Promise.all([server.questionCheck.check().then(look), chat(), report()]);
        await note();
        vi.setSystemTime(Date.now() + MINUTE);
      }
      for (const gate of both) {
        expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: most[gate] });
        // Only an outage of more than half an hour comes to four.
        expect(most[gate]).toBeLessThanOrEqual(people > 30 ? 4 : 3);
      }
    }, 120_000);
  }

  it("twenty-five minutes with every vendor out, a press each minute, and nobody else on the site: no gate comes to four, and the presses themselves find the vendors back", async () => {
    for (const vendor of both) server.outOfReach.add(vendor);
    for (let at = 0; at < 25; at += 1) { await press(at); vi.setSystemTime(Date.now() + MINUTE); }
    expect(most).toEqual({ anthropic: 3, deepinfra: 3 });
    server.outOfReach.clear();
    let minutes = 0;
    let events = await press(100);
    while (events.filter((event) => event.event === "list" || event.event === "late_list").length < 5 && minutes < 60) {
      vi.setSystemTime(Date.now() + MINUTE);
      minutes += 1;
      events = await press(100 + minutes);
    }
    expect(minutes).toBeLessThanOrEqual(30);
    for (const gate of both) expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: 0 });
  }, 300_000);

  it("a gate at four with its vendor back: no press calls it, however long, until the gate's own call is answered", async () => {
    for (const gate of both) for (let call = 0; call < 4; call += 1) await gates.ordinary(gate, false);
    for (let hour = 0; hour < 12; hour += 1) {
      vi.setSystemTime(Date.now() + 60 * MINUTE);
      expect((await press(hour)).at(-1)).toMatchObject({ event: "end", data: { reason: "NONE" } });
    }
    expect([server.asked(), server.unanswered()]).toEqual([0, 0]);
    for (const gate of both) expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: 4 });
    for (const gate of both) expect(await gates.own(gate)).toBe("answered");
    vi.setSystemTime(Date.now() + 5 * MINUTE);
    await press(100);
    expect([server.asked("ANGLES"), server.asked("LIST")]).toEqual([1, 5]);
  }, 120_000);

  for (const [vendor, lists] of [["anthropic", 4], ["deepinfra", 1]] as const) {
    it(`${vendor} alone at four: the press gets its paths from the ${String(lists)} AI(s) of the other vendor, and nobody sees an error`, async () => {
      for (let call = 0; call < 4; call += 1) await gates.ordinary(vendor, false);
      const events = await press(1);
      expect(events.filter((event) => event.event === "list" || event.event === "late_list")).toHaveLength(lists);
      expect([events.some((event) => event.event === "none"), events.at(-1)]).toEqual([false, { event: "end", data: { reason: "DONE" } }]);
      expect(await gates.figures(vendor)).toEqual({ ...ACTIVE, count: 4 });
    }, 60_000);
  }

  for (const count of [1, 2]) {
    it(`a gate left at ${String(count)} by others, its vendor back: the press's own first call is the try, and all its calls go`, async () => {
      for (const gate of both) for (let call = 0; call < count; call += 1) await gates.ordinary(gate, false);
      vi.setSystemTime(Date.now() + MINUTE);
      const events = await press(1);
      expect([server.asked("ANGLES"), server.asked("LIST"), server.checksAsked(), endOf(events)]).toEqual([1, 5, 3, "end"]);
      for (const gate of both) expect(await gates.figures(gate)).toEqual({ ...ACTIVE, count: 0 });
    }, 60_000);
  }

  it("every vendor up: ten presses in the same second ask what ten readings ask, each once", async () => {
    const all = await Promise.all(Array.from({ length: 10 }, (_, at) => press(at)));
    expect([server.unanswered(), server.checksAsked(), server.asked("CLARIFY"), server.asked("ANGLES"), server.asked("LIST")]).toEqual([0, 30, 10, 10, 50]);
    expect(all.map(endOf)).toEqual(all.map(() => "end"));
  }, 120_000);
});

describe("the points of a dig on somebody else's debate put together: one call behind both guards, wanted for fifteen seconds", () => {
  const HAIKU = "claude-haiku-5-5";
  const LIMIT = START_STEP_TIMING.combineDeadlineMs;
  const targets = parseProviderDiscoveryTargets(JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow)), PREVIEW_REVIEWED_PROVIDER_REFS.map((providerRef) => {
    const row = previewModelRow(previewTargetJsonRow(providerRef).model)!;
    return { providerRef, maker: row.maker, adapterKind: row.adapterKind };
  }));
  const CONFIG = parsePreviewProviderTestConfig(JSON.stringify({ deployment: "v3-preview", requested_thinking_level: "high", scope_id: "joined-path-fixture",
    budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
    free_model_ids: [HAIKU, "zai-org/GLM-5.3-Flash"], premium_model_ids: [HAIKU, "zai-org/GLM-5.3-Flash"] }))!;

  /** The shipped step, transport and both guards over the real gate programs, with every wait on one clock that the test moves; the gate says it has no free place. */
  function world() {
    const waits: { at: number; go(): void }[] = [];
    const pause = (ms: number): Promise<void> => new Promise((go) => { waits.push({ at: Date.now() + ms, go }); });
    /** Questions the gate program has not answered yet: the clock stands still for them. */
    let asking = 0;
    const answerOf = <T>(question: Promise<T>): Promise<T> => { asking += 1; return question.finally(() => { asking -= 1; }); };
    const ports = { anthropic: { state: () => answerOf(gates.ports.anthropic.state()) } };
    /** The clock moves in steps shorter than the guard's looks. */
    const pass = async (ms: number): Promise<void> => {
      const until = Date.now() + ms;
      for (;;) {
        for (const due of waits.filter((one) => one.at <= Date.now())) { waits.splice(waits.indexOf(due), 1); due.go(); }
        do await new Promise((resolve) => { setTimeout(resolve, 2); }); while (asking > 0);
        if (Date.now() >= until) return;
        vi.setSystemTime(Math.min(until, Date.now() + 200));
      }
    };
    const personGates = createPersonGates({ anthropic: { ...ports.anthropic, places: async () => 0 } }, pause);
    /** When each joined path's call went out. */
    const went: number[] = [];
    const vendor = (async (_url: unknown, init: RequestInit) => {
      went.push(Date.now());
      const { model } = JSON.parse(String(init.body)) as { model: string };
      await answerOf(gates.sent("anthropic", model, true));
      const text = JSON.stringify({ title: "Winters and crews", question: "Would the winters and the crews' hours, taken together, decide it?" });
      return new Response(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model, stop_reason: "end_turn", content: [{ type: "text", text }],
        usage: { input_tokens: 90, output_tokens: 20 } }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const charged: PreStartChargeEntry[] = [];
    const step = createStartStep({ route: "PREVIEW", key: newStartStepKey(), transport: createStartTransport({ fetch: personGates.behind(vendor), targets }), report: () => undefined,
      charges: createStartCharges({ record: async (entry) => { charged.push(entry); }, recordSite: async () => undefined, clock: () => new Date(), report: () => undefined,
        priceOf: () => ({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 2_000_000 }) }),
      questionCheck: undefined, settingsFor: async () => ({ debateShapePolicy: { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() }, previewConfig: CONFIG,
        questionLanguage: { decide: async () => { throw new Error("not asked here"); } } }) as never,
      clock: { now: () => Date.now(), date: () => new Date(), sleep: (ms) => pause(ms) } });
    const digGates = createStartGates(ports, pause);
    const { ownerRef } = server.maria.authenticated;
    /** One press of "Put these together"; `said`: what the person is told, and when. */
    const press = (other: string) => {
      const pressed = Date.now();
      const said: { answer?: StartCombineResponse; afterMs?: number } = {};
      void step.combine({ context: { kind: "PUBLIC_DIG", public_ref: "1a2b3c4d-5e6f-4a70-8b81-c2d3e4f50617", places: ["path:b2"] }, reading_level: "plain",
        members: ["Would the winters change it?", other].map((question, at) => ({ viewpoint_id: null, pick_no: at + 1, title: null, question })),
        ownerRef, ownerScope: savedScopeOf({ ownerRef }), funding: null, planKey: "premium", settingsVersion: SAVED_ACTIVE,
        digParent: { questionLine: "Does the ferry pay?", language: { code: "en", name: "English" } },
        publicDig: { parentRunId: "5f0c2a7e-91d4-4b3a-8e6f-2c1d0b9a8f7e", gates: digGates.pass() } }, new AbortController().signal)
        .then((answer) => { said.answer = answer; said.afterMs = Date.now() - pressed; });
      return said;
    };
    /** Other calls of the site at that gate, in its queue until the test ends them, neither answered nor counted. */
    const others = (count: number): (() => void) => {
      const ends: (() => void)[] = [];
      for (let at = 0; at < count; at += 1) {
        void personGates.send("anthropic", () => new Promise((_resolve, reject) => { ends.push(() => { reject(new Error("ended by its own caller")); }); })).catch(() => undefined);
      }
      return () => { for (const end of ends.splice(0)) end(); };
    };
    return { pass, press, others, went, charged };
  }

  for (const count of [3, 4]) {
    it(`${String(count)} other calls out at a full gate for longer than that: the person is told "no AI" after fifteen seconds, the call never goes and nothing is charged; the next press goes`, async () => {
      const w = world();
      const end = w.others(count);
      await w.pass(200);
      const said = w.press("Would the crews' hours change it?");
      await w.pass(LIMIT + 1_000);
      expect(said.answer).toEqual({ source: "NONE", reason: "DEADLINE" });
      expect(said.afterMs).toBeLessThanOrEqual(LIMIT + 500);
      await w.pass(2 * MINUTE);
      expect([w.went, w.charged]).toEqual([[], []]);
      end();
      const next = w.press("Would the fares change it?");
      await w.pass(3_000);
      expect(next.answer?.source).toBe("AI");
      expect([w.went.length, w.charged.length]).toEqual([1, 1]);
      expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count: 0 });
    }, 60_000);
  }

  it("the others end after ten seconds: the call goes within the fifteen, and is answered and charged once", async () => {
    const w = world();
    const end = w.others(3);
    await w.pass(200);
    const pressed = Date.now();
    const said = w.press("Would the crews' hours change it?");
    await w.pass(10_000);
    expect([said.answer, w.went]).toEqual([undefined, []]);
    end();
    await w.pass(3_000);
    expect(said.answer?.source).toBe("AI");
    expect([w.went.length, w.charged.length]).toEqual([1, 1]);
    expect(w.went[0]! - pressed).toBeLessThan(LIMIT);
  }, 60_000);

  it("a gate that counted one, its hourly try due, and somebody else's try out: the call that was kept back did not use the try up, and the next press is it", async () => {
    const w = world();
    await gates.ordinary("anthropic", false);
    const early = w.press("Would the crews' hours change it?");
    await w.pass(1_000);
    expect(early.answer).toEqual({ source: "NONE", reason: "TRANSPORT" });
    vi.setSystemTime(Date.now() + 60 * MINUTE);
    const end = w.others(1);
    await w.pass(200);
    const kept = w.press("Would the fares change it?");
    await w.pass(LIMIT + 1_000);
    expect([kept.answer, w.went, w.charged]).toEqual([{ source: "NONE", reason: "DEADLINE" }, [], []]);
    end();
    expect((await gates.figures("anthropic")).count).toBe(1);
    const next = w.press("Would the tides change it?");
    await w.pass(3_000);
    expect([next.answer?.source, w.went.length, w.charged.length]).toEqual(["AI", 1, 1]);
    expect(await gates.figures("anthropic")).toEqual({ ...ACTIVE, count: 0 });
  }, 60_000);
});
