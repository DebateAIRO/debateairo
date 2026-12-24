// HOW A ONE-COMPANY DEBATE ASKS ITS OWN COMPANY'S AIs TO CHECK (apps/runner/src/own-company-checks.ts), over the REAL gate program (offline): a
// company with three models A, B and C behind one gate. A check of another model than the writer's goes first alone, so one that is away
// adds one undelivered call, none while the gate counts one; once it answered, the checks take the time they take without the guard; the last one left keeps one resend, shared by every debate; and no check is ever the call that closes the gate.
import { afterEach, describe, expect, it, vi } from "vitest";
import { PreviewGateUnsent, ProviderCallFailedError, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import { checkNotDelivered, createOwnCompanyChecks, type CompanyChecksOfDebate } from "../../apps/runner/src/own-company-checks.js";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { laneGateway } from "../../apps/runner/src/call-lane-gateway.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

// The gate serves these three; that one company makes them all is made up.
const MODEL: Readonly<Record<string, string>> = { A: "deepseek-ai/DeepSeek-V4.1-Flash-1017", B: "XiaomiMiMo/MiMo-V2.6-Pro", C: "Qwen/Qwen3.8-Flash" };
const subjects = { subjectOf: (ref: string) => ({ model: MODEL[ref]!, vendor: "deepinfra", gate: "deepinfra" }) } as never;
const RESULT = { content: "{}" } as unknown as ProviderCallResult;
const unsent = () => new ProviderCallFailedError(new PreviewGateUnsent(), 1, "FAILED", "row");
/** A check of a point `writer` wrote (`check`) or of an answer (`answer`), or any other call. */
const check = (writer: string) => ({ callSiteKey: `check:${writer}` }) as unknown as ProviderCallRequest;
const answer = (writer: string) => ({ callSiteKey: `answer:${writer}` }) as unknown as ProviderCallRequest;
const OTHER_CALL = { callSiteKey: "write" } as unknown as ProviderCallRequest;
const checkOf = (request: ProviderCallRequest) => {
  const [, kind, writerRef] = /^(check|answer|last):(.)$/u.exec(request.callSiteKey) ?? [];
  return writerRef === undefined ? null : { writerRef, writerIsLast: kind === "answer", ...(kind === "last" ? { lastOffer: true as const } : {}) };
};

let gates: ReturnType<typeof realGates>;
afterEach(() => { gates?.close(); vi.useRealTimers(); });

function world(down: ReadonlySet<string>, over: Partial<Parameters<typeof createOwnCompanyChecks>[0]> = {}) {
  gates = realGates();
  const sent: string[] = [];
  let most = 0;
  const waits: number[] = [];
  const book = createOwnCompanyChecks({ subjects, readGate: gates.readNow, sleep: async (ms) => { waits.push(ms); }, ...over });
  const through = (ref: string): ProviderGateway => ({ call: async (request) => {
    sent.push(ref);
    expect(request.undeliveredOnce).toBe(checkOf(request) === null ? undefined : true);
    const answered = await gates.call("deepinfra", MODEL[ref]!, !down.has(ref));
    most = Math.max(most, (await gates.figures("deepinfra")).count);
    if (answered !== "ANSWERED") throw unsent();
    return RESULT;
  } });
  const ask = (debate: CompanyChecksOfDebate, ref: string, request: ProviderCallRequest) => debate.inTurn(ref, debate.guarded(ref, through(ref))).call(request)
    .then(() => "ANSWERED", (error: unknown) => error instanceof ProviderCallFailedError && error.cause instanceof PreviewGateUnsent ? "NOT_REACHED"
      : checkNotDelivered(error as ProviderCallFailedError) ? "NOT_SENT" : String(error));
  /** A debate of `refs`: the runner guards each of its AIs when the debate starts. */
  const debate = (refs = "ABC"): CompanyChecksOfDebate => {
    const one = book.ofDebate(checkOf);
    for (const ref of refs) one.guarded(ref, through(ref));
    return one;
  };
  return { book, debate, ask, sent, waits, most: () => most };
}

describe("a debate its person deleted", () => {
  const GONE = "Private content is no longer available";
  const inDebate = (book: ReturnType<typeof world>["book"], stays: () => Promise<boolean>, refs = "ABC"): CompanyChecksOfDebate => {
    const one = book.ofDebate(checkOf, stays);
    for (const ref of refs) one.guarded(ref, { call: async () => RESULT });
    return one;
  };

  it("sends no check, and neither reads a gate nor waits for one", async () => {
    let read = 0;
    const { book, ask, sent, waits } = world(new Set(), { readGate: async () => { read += 1; return gateStateFor("deepinfra"); } });
    const one = inDebate(book, async () => false);
    for (const request of [check("A"), check("B")]) expect(await ask(one, "B", request)).toContain(GONE);
    expect([sent, waits, read]).toEqual([[], [], 0]);
    // What is no check is not this rule's.
    expect(await ask(one, "B", OTHER_CALL)).toBe("ANSWERED");
  });

  it("deleted while its check waits for the second try: it is not sent again, and another debate's check that waited for it is", async () => {
    const down = new Set(["A"]);
    let there = true;
    let over = (): void => undefined;
    const minute = new Promise<void>((resolve) => { over = resolve; });
    const { book, ask, sent } = world(down, { sleep: () => minute });
    const [gone, other] = [inDebate(book, async () => there, "A"), inDebate(book, async () => true, "A")];
    const first = ask(gone, "A", check("A"));
    await vi.waitFor(() => { expect(sent).toEqual(["A"]); });
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    const waiting = ask(other, "A", check("A"));
    there = false;
    down.clear();
    over();
    expect(await first).toContain(GONE);
    expect([await waiting, sent]).toEqual(["ANSWERED", ["A", "A"]]);
  }, 20_000);

  it("does not wait out the minute of another debate's second try", async () => {
    const minute = new Promise<void>(() => undefined);
    const { book, ask, sent } = world(new Set(["A"]), { sleep: () => minute });
    void ask(inDebate(book, async () => true, "A"), "A", check("A"));
    await vi.waitFor(() => { expect(sent).toEqual(["A"]); });
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    expect(await ask(inDebate(book, async () => false, "A"), "A", check("A"))).toContain(GONE);
  }, 5_000);

  it("one that cannot be read stops that check alone, as one not sent", async () => {
    const { book, ask, sent } = world(new Set());
    let reads = 0;
    const one = inDebate(book, async () => { reads += 1; if (reads === 1) throw new Error("no database"); return true; });
    expect([await ask(one, "B", check("A")), await ask(one, "B", check("A")), sent]).toEqual(["NOT_SENT", "ANSWERED", ["B"]]);
  });
});

describe("another model than the writer's", () => {
  it("is sent once when it cannot be delivered, however many checks want it at once; then it is passed over in that debate", async () => {
    const { debate, ask, sent, most } = world(new Set(["B"]));
    const one = debate();
    const ends = await Promise.all(Array.from({ length: 12 }, () => ask(one, "B", check("A"))));
    expect([ends.filter((end) => end === "NOT_REACHED").length, ends.filter((end) => end === "NOT_SENT").length, sent.length, most()]).toEqual([1, 11, 1, 1]);
    expect(one.passedOver("B", "A")).toBe(true);
    expect(await ask(one, "A", OTHER_CALL)).toBe("ANSWERED");
    expect([one.passedOver("C", "A"), one.passedOver("A", "C"), one.passedOver("A", "A")]).toEqual([false, false, false]);
  });

  it("two of three models out of reach: one undelivered call each, never two in a row, and none of the second while the gate counts the first", async () => {
    const { debate, ask, sent, most } = world(new Set(["B", "C"]));
    const one = debate();
    expect(await ask(one, "B", check("A"))).toBe("NOT_REACHED");
    expect(await ask(one, "C", check("A"))).toBe("NOT_SENT");
    expect(await ask(one, "A", check("A"))).toBe("ANSWERED");
    await new Promise((resolve) => { setTimeout(resolve, 1_150); });
    expect(await ask(one, "C", check("A"))).toBe("NOT_REACHED");
    expect(await ask(one, "A", check("A"))).toBe("ANSWERED");
    for (let again = 0; again < 5; again += 1) for (const ref of ["B", "C"]) expect(await ask(one, ref, check("A"))).toBe("NOT_SENT");
    expect([sent, most()]).toEqual([["B", "A", "C", "A"], 1]);
  });

  it("is not asked while the gate counts an undelivered call or is closed, and is asked when the gate cannot be read", async () => {
    for (const [state, end] of [[gateStateFor("deepinfra", { unsent: 1 }), "NOT_SENT"], [gateStateFor("deepinfra", { state: "halted" }), "NOT_SENT"],
      [gateStateFor("deepinfra", { windowOpen: false }), "NOT_SENT"], [gateStateFor("deepinfra"), "ANSWERED"], [null, "ANSWERED"]] as const) {
      const { debate, ask } = world(new Set(), { readGate: async () => { if (state === null) throw new Error("no answer"); return state; } });
      expect(await ask(debate(), "B", check("A"))).toBe(end);
      gates.close();
    }
  });

  it("another company's undelivered call at the same gate holds it back at once, before the gate's own answer can show it", async () => {
    let now = 1_000_000;
    const { book, debate, ask } = world(new Set(), { now: () => now, readGate: async () => gateStateFor("deepinfra") });
    const one = debate();
    book.undelivered("C");
    expect(await ask(one, "B", check("A"))).toBe("NOT_SENT");
    now += 1_100;
    expect(await ask(one, "B", check("A"))).toBe("ANSWERED");
  });

  it("one lost check: the model is asked again once it answered any call, and goes on checking; the next checks meanwhile, even while the gate counts", async () => {
    const down = new Set(["B"]);
    let now = 1_000_000;
    const { debate, ask, sent } = world(down, { now: () => now });
    const one = debate("AB");
    // The other model's check is not sent while the gate counts a call, so the writer's own model is asked, once.
    await gates.alreadyAt("deepinfra", MODEL.C!, 1);
    expect([await ask(one, "A", check("B")), await ask(one, "B", check("B")), sent]).toEqual(["NOT_SENT", "NOT_REACHED", ["B"]]);
    // The gate's answer may be a second old: a check of another's words waits that long after a loss.
    now += 1_100;
    expect(await ask(one, "A", check("B"))).toBe("ANSWERED");
    down.clear();
    expect([await ask(one, "B", check("A")), await ask(one, "B", check("B")), one.passedOver("B", "A")]).toEqual(["NOT_SENT", "NOT_SENT", true]);
    expect([await ask(one, "B", OTHER_CALL), one.passedOver("B", "A")]).toEqual(["ANSWERED", false]);
    for (let again = 0; again < 3; again += 1) expect([await ask(one, "B", check("A")), await ask(one, "B", answer("A"))]).toEqual(["ANSWERED", "ANSWERED"]);
    // A later loss is a first one again: a check was answered in between.
    down.add("B");
    expect(await ask(one, "B", check("A"))).toBe("NOT_REACHED");
    down.clear();
    now += 1_100;
    expect([await ask(one, "A", OTHER_CALL), await ask(one, "B", OTHER_CALL), await ask(one, "B", check("A"))]).toEqual(["ANSWERED", "ANSWERED", "ANSWERED"]);
  });

  it("an answer to a call that had left before the loss says nothing: the model is not asked again for it", async () => {
    const down = new Set<string>();
    let now = 1_000_000;
    const { debate, ask } = world(down, { now: () => now });
    const one = debate("AB");
    let heard = (): void => undefined;
    const write = one.guarded("B", { call: () => new Promise((resolve) => { heard = () => { resolve(RESULT); }; }) }).call(OTHER_CALL);
    down.add("B");
    expect(await ask(one, "B", check("A"))).toBe("NOT_REACHED");
    down.clear();
    now += 1_100;
    heard();
    await write;
    expect([await ask(one, "A", OTHER_CALL), await ask(one, "B", check("A")), one.passedOver("B", "A")]).toEqual(["ANSWERED", "NOT_SENT", true]);
    expect([await ask(one, "B", OTHER_CALL), await ask(one, "B", check("A"))]).toEqual(["ANSWERED", "ANSWERED"]);
  });

  it("nor does the answer to a check that was already under way at the loss", async () => {
    const { debate } = world(new Set(), { readGate: async () => gateStateFor("deepinfra") });
    const one = debate("AB");
    let left = 0;
    const asked = (reply: Promise<ProviderCallResult>) => one.inTurn("B", one.guarded("B", { call: () => { left += 1; return reply; } })).call(check("A")).then(() => "ANSWERED", () => "LOST");
    let answer = (): void => undefined;
    let lose = (): void => undefined;
    const ends = [asked(new Promise((resolve) => { setTimeout(resolve, 20, RESULT); })), asked(new Promise((resolve) => { answer = () => { resolve(RESULT); }; })),
      asked(new Promise((_resolve, reject) => { lose = () => { reject(unsent()); }; }))];
    await expect.poll(() => left, { timeout: 10_000 }).toBe(3);
    lose();
    expect([await ends[2], one.passedOver("B", "A")]).toEqual(["LOST", true]);
    answer();
    expect([await ends[1], one.passedOver("B", "A")]).toEqual(["ANSWERED", true]);
  });

  it("a model that answers other calls and misses the checks: a second check is tried, and no third; the gate never counts two", async () => {
    const down = new Set(["B"]);
    let now = 1_000_000;
    const { debate, ask, sent, most } = world(down, { now: () => now });
    const one = debate("AB");
    const answersAnother = async () => { now += 1_100; down.clear(); expect(await ask(one, "B", OTHER_CALL)).toBe("ANSWERED"); down.add("B"); };
    const ends: string[] = [];
    for (let again = 0; again < 5; again += 1) { ends.push(await ask(one, "B", check("A"))); await answersAnother(); }
    expect(ends).toEqual(["NOT_REACHED", "NOT_REACHED", "NOT_SENT", "NOT_SENT", "NOT_SENT"]);
    expect([sent.length, most(), one.passedOver("B", "A")]).toEqual([7, 1, true]);
    // Another debate asks it again.
    down.clear();
    expect(await ask(debate("AB"), "B", check("A"))).toBe("ANSWERED");
  });
});

describe("the last one left", () => {
  it("keeps its one resend after a minute; out of reach, it is asked for no check until it answers, or ten minutes passed", async () => {
    let now = 1_000_000;
    const down = new Set(["A"]);
    const { debate, ask, sent, waits, most } = world(down, { now: () => now });
    const [one, two] = [debate("A"), debate("A")];
    const ends = await Promise.all([one, two].flatMap((debateOf) => Array.from({ length: 6 }, () => ask(debateOf, "A", check("A")))));
    expect(ends.filter((end) => end === "NOT_REACHED").length).toBeLessThanOrEqual(2);
    expect(sent.length).toBeLessThanOrEqual(3);
    expect(most()).toBeLessThanOrEqual(3);
    expect(waits).toEqual([60_000]);
    const before = sent.length;
    expect(await ask(debate("A"), "A", check("A"))).toBe("NOT_SENT");
    down.clear();
    expect([await ask(one, "A", OTHER_CALL), await ask(one, "A", check("A"))]).toEqual(["ANSWERED", "ANSWERED"]);
    expect(sent.length).toBe(before + 2);
    down.add("A");
    expect(await ask(one, "A", check("A"))).toBe("NOT_REACHED");
    now += 600_000;
    down.clear();
    expect(await ask(one, "A", check("A"))).toBe("ANSWERED");
  });

  it("one undelivered call, then the company is back: the check is answered by the resend", async () => {
    const down = new Set(["A"]);
    const { debate, ask, sent } = world(down, { sleep: async () => { down.clear(); } });
    expect([await ask(debate("A"), "A", check("A")), sent]).toEqual(["ANSWERED", ["A", "A"]]);
  });

  it("lost while others wait to leave: they wait for its resend too, and all of them are answered", async () => {
    const down = new Set<string>();
    let sentWhileDown = 0;
    const { debate, ask, sent } = world(down, { sleep: async () => { sentWhileDown = sent.length; await new Promise((resolve) => { setTimeout(resolve, 1_300); }); down.clear(); } });
    const one = debate("A");
    // Another debate's model behind the gate has answered nothing yet: the first check is alone, and its answer lets the others go.
    const first = ask(one, "A", check("A"));
    const others = Array.from({ length: 8 }, () => ask(one, "A", check("A")));
    void first.then(() => { down.add("A"); });
    expect(await Promise.all([first, ...others])).toEqual(Array(9).fill("ANSWERED"));
    // One lost, sent once more; nobody else left while the company was away.
    expect([sentWhileDown, sent.length]).toEqual([2, 10]);
  }, 60_000);

  it("offered to everybody once more, a check has nobody behind it, whatever the writer's model answered since", async () => {
    const { debate, ask, sent } = world(new Set());
    await gates.alreadyAt("deepinfra", MODEL.C!, 1);
    const one = debate("AB");
    expect(await ask(one, "A", check("B"))).toBe("NOT_SENT");
    expect([await ask(one, "A", { callSiteKey: "last:B" } as unknown as ProviderCallRequest), sent]).toEqual(["ANSWERED", ["A"]]);
  });

  it("while the writer's own model cannot be reached, another model is the last one left: it is asked although the gate counts a call", async () => {
    const { debate, ask, sent } = world(new Set(["B"]));
    const one = debate();
    expect(await ask(one, "B", OTHER_CALL)).toBe("NOT_REACHED");
    expect([one.passedOver("A", "B"), await ask(one, "A", check("B")), sent]).toEqual([false, "ANSWERED", ["B", "A"]]);
  });

  it("no check is sent, first or again, that could leave the gate counting four; the gate at two takes one, at three none", async () => {
    for (const [counted, sends] of [[1, 2], [2, 1], [3, 0], [4, 0]] as const) {
      const { debate, ask, sent } = world(new Set(["A"]));
      await gates.alreadyAt("deepinfra", MODEL.C!, counted);
      expect(await ask(debate("A"), "A", check("A")), String(counted)).toBe(sends === 0 ? "NOT_SENT" : "NOT_REACHED");
      expect([sent.length, await gates.figures("deepinfra")], String(counted)).toMatchObject([sends, { state: "active", count: counted + sends }]);
      gates.close();
    }
  });

  it("the writer of an answer is the last one whoever was not sent before it: it keeps its resend", async () => {
    const down = new Set(["A"]);
    const { debate, ask, sent } = world(down, { sleep: async () => { down.clear(); } });
    await gates.alreadyAt("deepinfra", MODEL.C!, 1);
    const one = debate("AB");
    expect([await ask(one, "B", answer("A")), await ask(one, "A", answer("A")), sent]).toEqual(["NOT_SENT", "ANSWERED", ["A", "A"]]);
  });
});

describe("no check closes the gate, whatever its answer cannot show yet", () => {
  /** A gate's state as its server gives it: one answer is used for a second. */
  function keptASecond(): (gate: string) => Promise<ReturnType<typeof gateStateFor>> {
    let kept: { at: number; state: Promise<ReturnType<typeof gateStateFor>> } | null = null;
    return (gate) => {
      if (kept === null || Date.now() - kept.at >= 1_000) kept = { at: Date.now(), state: gates.readNow(gate) };
      return kept.state;
    };
  }
  /** Debates at once whose checks nobody can be reached for, each asked down its list; every one of them ends. */
  async function allLost(over: { debates: number; down: string; readGate: (gate: string) => Promise<ReturnType<typeof gateStateFor>> }) {
    const { debate, ask, sent } = world(new Set(over.down), { readGate: over.readGate });
    await Promise.all(Array.from({ length: over.debates }, async () => {
      const one = debate("AB");
      for (let n = 0; n < 6; n += 1) for (const ref of ["B", "A"]) if (await ask(one, ref, check("A")) === "ANSWERED") break;
      for (let n = 0; n < 3; n += 1) for (const ref of ["B", "A"]) if (await ask(one, ref, answer("A")) === "ANSWERED") break;
    }));
    return { lost: sent.filter((ref) => over.down.includes(ref)).length, now: await gates.figures("deepinfra") };
  }

  it("three debates, both models out of reach, the gate's answer up to a second old: it stays open", async () => {
    const { lost, now } = await allLost({ debates: 3, down: "AB", readGate: keptASecond() });
    expect(lost).toBeGreaterThan(0);
    expect(now).toMatchObject({ state: "active" });
    expect(now.count).toBeLessThanOrEqual(4);
  }, 60_000);

  it("eight debates at once, the first check of each lost: they do not all leave on one look at the gate", async () => {
    const { lost, now } = await allLost({ debates: 8, down: "B", readGate: keptASecond() });
    expect(lost).toBeGreaterThan(0);
    expect(now).toMatchObject({ state: "active", count: 0 });
  }, 60_000);

  it("an answer heard only after later calls were lost does not hide them", async () => {
    // The gate's answer to a look stays what it was before the losses.
    const { debate, ask, sent } = world(new Set(["B"]), { readGate: async () => gateStateFor("deepinfra") });
    let heard = (): void => undefined;
    const write = debate("AB").guarded("A", { call: async () => {
      await gates.call("deepinfra", MODEL.A!, true);
      await new Promise<void>((resolve) => { heard = resolve; });
      return RESULT;
    } }).call(OTHER_CALL);
    for (let n = 0; n < 4; n += 1) expect(await ask(debate("AB"), "B", OTHER_CALL)).toBe("NOT_REACHED");
    heard();
    await write;
    const checked = ask(debate("AB"), "A", check("A"));
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    expect(sent.filter((ref) => ref === "A")).toEqual([]);
    expect(await checked).toBe("ANSWERED");
  });

  it("a gate that cannot be read: what was lost here is its count, and an answer clears it", async () => {
    const unread = () => Promise.reject(new Error("no answer"));
    const { lost, now } = await allLost({ debates: 3, down: "AB", readGate: unread });
    expect([lost, now.state, now.count]).toEqual([3, "active", 3]);
    gates.close();
    const down = new Set(["A"]);
    const { debate, ask } = world(down, { readGate: unread });
    for (let n = 0; n < 4; n += 1) expect(await ask(debate("A"), "A", OTHER_CALL)).toBe("NOT_REACHED");
    expect(await ask(debate("A"), "A", check("A"))).toBe("NOT_SENT");
    down.clear();
    expect([await ask(debate("A"), "A", OTHER_CALL), await ask(debate("A"), "A", check("A"))]).toEqual(["ANSWERED", "ANSWERED"]);
  }, 60_000);
});

describe("how fast the checks leave", () => {
  const TURN = 7_000;
  const after = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
  /** One debate's checks through the real scheduler and lane, on a clock moved by hand: each call takes `takes`, and how it ends. */
  function timed(over: { takes: number; state?: () => ReturnType<typeof gateStateFor> | null; lost?: (ref: string) => boolean }) {
    vi.useFakeTimers({ now: 1_800_000_000_000 });
    const start = Date.now();
    const at = () => Math.round((Date.now() - start) / 100) / 10;
    const left: { ref: string; key: string; at: number }[] = [];
    const running: Record<string, number> = { A: 0, B: 0 };
    let most = 0;
    const scheduler = createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } as never });
    const lane = scheduler.openLane("debate");
    const book = createOwnCompanyChecks({ subjects, readGate: async () => {
      const state = over.state === undefined ? gateStateFor("deepinfra") : over.state();
      if (state === null) throw new Error("no answer");
      return state;
    } });
    const debate = book.ofDebate(checkOf);
    const vendor = (ref: string): ProviderGateway => ({ call: async (request) => {
      left.push({ ref, key: request.callSiteKey, at: at() });
      running[ref]! += 1;
      most = Math.max(most, running[ref]!);
      await after(over.takes);
      running[ref]! -= 1;
      if (over.lost?.(ref) === true) throw unsent();
      return RESULT;
    } });
    const through = (ref: string, guard: boolean): ProviderGateway => {
      const lanes = (provider: ProviderGateway) => laneGateway({ lane, scheduler, subject: (subjects as { subjectOf(of: string): never }).subjectOf(ref), provider });
      return guard ? debate.inTurn(ref, lanes(debate.guarded(ref, vendor(ref)))) : lanes(vendor(ref));
    };
    const gateway = Object.fromEntries(["A", "B"].flatMap((ref) => [[ref, through(ref, true)], [`${ref} unguarded`, through(ref, false)]])) as Record<string, ProviderGateway>;
    /** Every call asked now; when the last of them ended, in seconds. */
    const all = async (calls: readonly (readonly [string, ProviderCallRequest])[]): Promise<number> => {
      let last = 0;
      const ended = Promise.all(calls.map(([ref, request]) => gateway[ref]!.call(request).then(() => undefined, () => undefined).then(() => { last = at(); })));
      await vi.advanceTimersByTimeAsync(3_600_000);
      await ended;
      return last;
    };
    return { gateway, all, left, most: () => most };
  }
  /** `count` points, half by each model, each checked by the other. */
  const points = (count: number, how = "") => Array.from({ length: count }, (_, n) => n % 2 === 0 ? [`B${how}`, check("A")] as const : [`A${how}`, check("B")] as const);

  it("a healthy company's checks end a turn and a few seconds after the same calls without the guard, each AI's first alone, the others a quarter of a second apart; never more at once than the lane lets", async () => {
    for (const [count, takes, turns] of [[15, 8_000, 1], [15, 20_000, 1], [15, 40_000, 1], [30, 20_000, 2]] as const) {
      const unguarded = await timed({ takes }).all(points(count, " unguarded"));
      const guarded = timed({ takes });
      const ended = await guarded.all(points(count));
      expect(ended - unguarded, `${String(count)} of ${String(takes)}`).toBeLessThanOrEqual((turns * TURN) / 1_000 + 5.1);
      for (const ref of ["A", "B"]) {
        const checks = guarded.left.filter((call) => call.ref === ref).map((call) => call.at);
        expect(checks.every((at, n) => n === 0 || at - checks[n - 1]! >= 0.15), `${ref}, ${String(count)} of ${String(takes)}`).toBe(true);
      }
      expect(guarded.most()).toBe(3);
    }
  });

  it("the checks that wait for the first one hold no place: the debate's writing calls by that model leave at once", async () => {
    const { gateway, left } = timed({ takes: 5_000 });
    const checks = Array.from({ length: 10 }, () => gateway.B!.call(check("A")));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(left).toHaveLength(1);
    const writes = [0, 1].map(() => gateway.B!.call(OTHER_CALL));
    await vi.advanceTimersByTimeAsync(0);
    expect(left.slice(1)).toEqual([{ ref: "B", key: "write", at: 1 }, { ref: "B", key: "write", at: 1 }]);
    // Answered, the first lets the others go, a quarter of a second apart, as far as there are places.
    await vi.advanceTimersByTimeAsync(4_000);
    expect(left.filter((call) => call.key !== "write").length).toBe(2);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(left.filter((call) => call.key !== "write").map((call) => call.at)).toEqual([0, 5, 6, 6.3]);
    await vi.advanceTimersByTimeAsync(3_600_000);
    await Promise.all([...checks, ...writes]);
  });

  it("while the gate counts an undelivered call, or cannot be read, the last one left goes one by one although it answers", async () => {
    for (const [state, leaves] of [[() => gateStateFor("deepinfra", { unsent: 1 }), [0, 7, 20, 27]], [() => null, [0, 7, 14, 21]]] as const) {
      const { all, left } = timed({ takes: 20_000, state });
      await all(Array.from({ length: 4 }, () => ["A", answer("A")] as const));
      // Beside a count of one the third waits for the first to end: were all three lost, the last try would not be left to a person's press.
      expect(left.map((call) => call.at)).toEqual(leaves);
    }
  });

  it("a company that goes away under the checks: only those under way are lost, and no other check of that model leaves", async () => {
    let away = false;
    const { gateway, left } = timed({ takes: 5_000, lost: (ref) => ref === "B" && away });
    const checks = Array.from({ length: 12 }, () => gateway.B!.call(check("A")).then(() => "ANSWERED", () => "NOT"));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(left).toHaveLength(4);
    away = true;
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect([left.length, (await Promise.all(checks)).filter((end) => end === "ANSWERED").length]).toEqual([4, 1]);
  });

  it("two checks lost together are one miss; once the model answered again the next check goes alone, although an earlier one is still under way", async () => {
    let now = 1_000_000;
    const { debate, ask } = world(new Set(), { now: () => now, readGate: async () => gateStateFor("deepinfra") });
    const one = debate("AB");
    let left = 0;
    const held = () => {
      let answer = (): void => undefined;
      let lose = (): void => undefined;
      const reply = new Promise<ProviderCallResult>((resolve, reject) => { answer = () => { resolve(RESULT); }; lose = () => { reject(unsent()); }; });
      const ended = one.inTurn("B", one.guarded("B", { call: () => { left += 1; return reply; } })).call(check("A")).then(() => "ANSWERED", () => "LOST");
      return { answer, lose, ended };
    };
    const soon = () => new Promise((resolve) => { setTimeout(resolve, 20); });
    const [first, long, lost, lostToo] = [held(), held(), held(), held()];
    await soon();
    expect(left).toBe(1);
    first.answer();
    await expect.poll(() => left, { timeout: 10_000 }).toBe(4);
    lost.lose();
    lostToo.lose();
    expect([await lost.ended, await lostToo.ended, one.passedOver("B", "A")]).toEqual(["LOST", "LOST", true]);
    now += 1_100;
    expect([await ask(one, "B", OTHER_CALL), one.passedOver("B", "A")]).toEqual(["ANSWERED", false]);
    const next = [held(), held(), held()];
    await soon();
    expect(left).toBe(5);
    for (const each of next) each.answer();
    long.answer();
    expect(await Promise.all([...next, long].map((each) => each.ended))).toEqual(Array(4).fill("ANSWERED"));
  });

  it("the real gate counts what is lost together as one, whatever the number", async () => {
    gates = realGates();
    expect(await gates.lostTogether("deepinfra", ["A", "B", "A", "B", "A", "B"].map((ref) => MODEL[ref]!))).toEqual(Array(6).fill("PROVIDER_NOT_REACHED"));
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 1 });
    await gates.alreadyAt("deepinfra", MODEL.A!, 1);
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 2 });
  });
});
