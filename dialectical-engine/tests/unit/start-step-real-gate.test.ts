/**
 * The server's own passes over the readings that stopped, against the REAL spending gate programs (tests/support/real-gates.ts). Five calls
 * in a row that never reach a vendor stop its gate until the Owner opens it by hand; the passes may never be what does it. The server is the
 * real one (before-start-server.ts), a pass is made each minute as in main.ts, and every call of it goes through the real gate program,
 * answered or never reaching its vendor. Offline; every question is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SavedQuestionDoc } from "@debateai/contract";
import type { SavedQuestionFinished } from "../../apps/api/src/saved-questions/service.js";
import { newStartTryRef } from "../../apps/api/src/start-step/signing.js";
import { beforeStartServer, type BeforeStartServer } from "../support/before-start-server.js";
import { realGates, type RealGate, type RealGates } from "../support/real-gates.js";
import { savedDocOf, savedScopeOf, savedSigner } from "../support/saved-questions.js";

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
