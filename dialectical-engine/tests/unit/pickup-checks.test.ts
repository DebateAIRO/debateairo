// THE HEALTH CHECKS OF A PICKED-UP DEBATE READ THEIR GATE'S COUNT FIRST (apps/runner/src/pickup-checks.ts), over the REAL gate program
// (offline), which closes at five undelivered calls in a row: none leaves from a count of two on; one pickup loses two calls at a gate at
// most, and asks the other AIs of a gate that lost one last; an AI that was not asked is out of the debate with a failure of its own.
import { afterEach, describe, expect, it } from "vitest";
import { PERSON_GATE, PreviewGateUnsent, PreviewVendorRefusedUnbilled, PROVIDER_PROBE_NOT_ON_REGISTER, PROVIDER_PROBE_UNBILLED_REFUSAL, createPersonGates, createPreviewGuardedFetch, observeProviderTarget, previewModelRowForRef, type PreviewGateState } from "@debateai/providers";
import { GONE_AT_PICKUP } from "../../apps/runner/src/back-in-line.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { createPickupChecks, PICKUP_CHECK_NOT_SENT, type PickupCheck } from "../../apps/runner/src/pickup-checks.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

/** Three AIs behind DeepInfra's gate, one behind Anthropic's. */
const DEEPSEEK = "preview:deepseek-v4-1-flash-1017";
const MIMO = "preview:mimo-v2-6-pro";
const GLM = "preview:fixture-a";
const HAIKU = "preview:claude-haiku-5-5";
const gateOf = (ref: string) => previewModelRowForRef(ref)!.provider as "deepinfra" | "anthropic";
const subjects = { subjectOf: (ref: string) => ({ model: previewModelRowForRef(ref)!.model, vendor: gateOf(ref), gate: gateOf(ref) }) };
const settled = () => new Promise((resolve) => { setTimeout(resolve, 1_150); });

const PLACES = { places: async () => 10 };
const THERE = async (): Promise<boolean> => true;
/** The real gate's answer with its own word that it brings a count back by itself, as the runner's reader asks for it; and a gate from before that. */
const clearing = async (gate: string): Promise<PreviewGateState> => ({ ...await gates.readGate(gate), trials: { clearsFrom: 1 } } as PreviewGateState);
const withoutTrials = (gate: string): Promise<PreviewGateState> => gates.readGate(gate);
/** A reader of a gate, and the moment after its nth answer in which whoever read it has gone on as far as it goes without more news. */
function told(read: typeof clearing) {
  const waiting: Array<{ nth: number; go: () => void }> = [];
  let given = 0;
  return {
    readGate: async (gate: string): Promise<PreviewGateState> => { const state = await read(gate); given += 1; for (const one of waiting) if (one.nth === given) one.go(); return state; },
    after: async (nth: number): Promise<void> => { await new Promise<void>((go) => { if (given >= nth) go(); else waiting.push({ nth, go }); }); await new Promise((resolve) => { setImmediate(resolve); }); }
  };
}

let gates: ReturnType<typeof realGates>;
afterEach(() => { gates?.close(); });

function world(over: { readGate?: Parameters<typeof createGateBook>[0]["readGate"]; lastTry?: boolean } = {}) {
  gates = realGates();
  const away = new Set<string>();
  const busy = new Set<string>();
  const asked: string[] = [];
  const waits: number[] = [];
  /** What happens in the minute before a second sending. */
  const minute: { then: () => Promise<void> | void } = { then: () => undefined };
  const sleep = async (ms: number) => { waits.push(ms); await minute.then(); };
  /** One runner's checks; every runner here sends through the same gates. */
  const runner = () => {
    let next = "";
    const book = createGateBook({ readGate: over.readGate ?? clearing });
    const checks = createPickupChecks({ subjects, book, sleep, gates: { deepinfra: PLACES, anthropic: PLACES }, mayTryLast: () => over.lastTry !== false,
      fetch: (async () => {
        const ref = next;
        asked.push(ref);
        if (busy.has(ref)) throw new PreviewVendorRefusedUnbilled();
        const reached = !away.has(ref);
        const answer = await gates.call(gateOf(ref), previewModelRowForRef(ref)!.model, reached);
        if (answer !== "ANSWERED") throw new PreviewGateUnsent();
        return new Response("{}");
      }) as typeof fetch,
      observe: async (ref, through) => {
        next = ref;
        try {
          await through("http://gate.test/");
          return { state: "HEALTHY", modelId: previewModelRowForRef(ref)!.model, failureCode: null };
        } catch {
          return { state: "ABSENT", modelId: null, failureCode: PROVIDER_PROBE_UNBILLED_REFUSAL };
        }
      } });
    return { book, checks };
  };
  const { book, checks } = runner();
  const count = async (gate: "deepinfra" | "anthropic") => (await gates.figures(gate)).count;
  const said = (all: ReadonlyMap<string, PickupCheck>) => Object.fromEntries([...all].map(([ref, check]) =>
    [ref, check.state === "HEALTHY" ? "ANSWERED" : check.notAsked === true ? "NOT_ASKED" : "ABSENT"]));
  return { away, busy, asked, waits, minute, runner, book, checks, count, said };
}

describe("an AI whose company the Provider Register does not list", () => {
  it("is out of the debate at once by a failure of its own: its gate is not even read, nothing leaves, nobody waits, no gate counts", async () => {
    const [NANOGPT, QWEN] = ["preview:gpt-6-luna-nanogpt", "preview:qwen-3-8-flash"];
    const read: string[] = [];
    const reached: string[] = [];
    const waits: number[] = [];
    const port = (gate: string) => ({ execute: async () => { reached.push(gate); return { status: 200, body: "{}" }; } });
    const guarded = createPreviewGuardedFetch({ deepinfra: port("deepinfra"), nanogpt: port("nanogpt") });
    // The gates are away altogether, as a stopped one is: reading them would hold the check back and let the debate wait for this AI.
    const book = createGateBook({ readGate: async (gate) => { read.push(gate); throw new Error("no answer"); } });
    const checks = createPickupChecks({ subjects, book, sleep: async (ms) => { waits.push(ms); }, fetch: guarded, gates: { deepinfra: PLACES },
      observe: (ref, through) => { const row = previewModelRowForRef(ref)!;
        return observeProviderTarget({ target: { providerRef: ref, maker: row.maker, baseUrl: row.baseUrl, model: row.model }, timeoutMs: 1_000,
          fetchImplementation: through, clock: () => new Date() }); } });
    const refused = { state: "ABSENT", modelId: null, failureCode: PROVIDER_PROBE_NOT_ON_REGISTER };
    expect(Object.fromEntries(await checks.panel([NANOGPT, QWEN], THERE))).toEqual({ [NANOGPT]: refused, [QWEN]: refused });
    expect(await checks.one(NANOGPT, THERE)).toEqual(refused);
    expect([read, reached, waits]).toEqual([[], [], []]);
    // It does not come back by waiting, so a debate left with too few others is stopped instead of going back in line for it.
    expect(GONE_AT_PICKUP.has(refused.failureCode)).toBe(true);
  });
});

describe("a debate that is picked up", () => {
  it("all well: each AI is asked once, in the panel's order, with no wait", async () => {
    const { checks, asked, waits, said } = world();
    expect(said(await checks.panel([DEEPSEEK, HAIKU, MIMO, GLM], THERE))).toEqual({ [DEEPSEEK]: "ANSWERED", [HAIKU]: "ANSWERED", [MIMO]: "ANSWERED", [GLM]: "ANSWERED" });
    expect([asked, waits]).toEqual([[DEEPSEEK, HAIKU, MIMO, GLM], []]);
  });

  it("no network at all: two calls lost at a gate at most, the AIs that were not asked say so, and a second debate at once sends none there", async () => {
    const { checks, runner, away, asked, waits, said, count } = world();
    for (const ref of [DEEPSEEK, MIMO, GLM, HAIKU]) away.add(ref);
    const all = await checks.panel([DEEPSEEK, MIMO, GLM, HAIKU], THERE);
    expect(said(all)).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ABSENT", [GLM]: "NOT_ASKED", [HAIKU]: "ABSENT" });
    expect(all.get(GLM)).toEqual({ state: "ABSENT", modelId: null, failureCode: PICKUP_CHECK_NOT_SENT, notAsked: true });
    expect([asked, waits]).toEqual([[DEEPSEEK, HAIKU, MIMO, HAIKU], [60_000]]);
    expect([await count("deepinfra"), await count("anthropic")]).toEqual([2, 2]);
    await settled();
    expect(new Set(Object.values(said(await runner().checks.panel([DEEPSEEK, MIMO, GLM, HAIKU], THERE))))).toEqual(new Set(["NOT_ASKED"]));
    expect(asked).toHaveLength(4);
  }, 20_000);

  it("one AI alone away: another of its gate answers, which clears the count, so the rest are asked too, and the one away once more", async () => {
    const { checks, away, asked, said, count } = world();
    away.add(DEEPSEEK);
    expect(said(await checks.panel([DEEPSEEK, MIMO, GLM], THERE))).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ANSWERED", [GLM]: "ANSWERED" });
    expect(asked).toEqual([DEEPSEEK, MIMO, GLM, DEEPSEEK]);
    expect(await count("deepinfra")).toBe(1);
  });

  it("back within the minute: everybody takes part", async () => {
    const { checks, away, minute, said } = world();
    for (const ref of [DEEPSEEK, MIMO, HAIKU]) away.add(ref);
    minute.then = () => away.clear();
    expect(new Set(Object.values(said(await checks.panel([DEEPSEEK, MIMO, HAIKU], THERE))))).toEqual(new Set(["ANSWERED"]));
  });

  it("a gate at two from others' calls gets no check, the other gate all of its own", async () => {
    const { checks, asked, said, count } = world();
    await gates.alreadyAt("anthropic", previewModelRowForRef(HAIKU)!.model, 2);
    await settled();
    expect(said(await checks.panel([HAIKU, DEEPSEEK, MIMO], THERE))).toEqual({ [HAIKU]: "NOT_ASKED", [DEEPSEEK]: "ANSWERED", [MIMO]: "ANSWERED" });
    expect([asked, await count("anthropic")]).toEqual([[DEEPSEEK, MIMO], 2]);
  }, 20_000);

  it("the second sending reads the count again: others' losses in that minute stop it", async () => {
    const { checks, away, asked, minute, count } = world();
    away.add(HAIKU);
    minute.then = async () => { await gates.alreadyAt("anthropic", previewModelRowForRef(HAIKU)!.model, 1); await settled(); };
    expect((await checks.one(HAIKU, THERE)).state).toBe("ABSENT");
    expect([asked, await count("anthropic")]).toEqual([[HAIKU], 2]);
  }, 20_000);

  it("an AI that is only busy is asked once more after the minute, and holds nobody of its gate back", async () => {
    const { checks, busy, asked, minute, said } = world();
    busy.add(DEEPSEEK);
    minute.then = () => busy.clear();
    expect(said(await checks.panel([DEEPSEEK, MIMO], THERE))).toEqual({ [DEEPSEEK]: "ANSWERED", [MIMO]: "ANSWERED" });
    expect(asked).toEqual([DEEPSEEK, DEEPSEEK, MIMO]);
  });

  it("loses two at a gate at most, though another call was answered there in the minute and the count began again", async () => {
    const { checks, away, asked, minute, said } = world();
    for (const ref of [DEEPSEEK, MIMO, GLM]) away.add(ref);
    minute.then = async () => { await gates.call("deepinfra", previewModelRowForRef(DEEPSEEK)!.model, true); await settled(); };
    expect(said(await checks.panel([DEEPSEEK, MIMO, GLM], THERE))).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ABSENT", [GLM]: "NOT_ASKED" });
    expect(asked).toEqual([DEEPSEEK, MIMO]);
  });

  it("pickups that want the same AI at the same moment share one question, a lost one too; the next pickup asks again", async () => {
    const { checks, asked, away, count, said } = world();
    const three = () => Promise.all([checks.panel([DEEPSEEK], THERE), checks.panel([DEEPSEEK], THERE), checks.one(DEEPSEEK, THERE)]);
    expect((await three()).slice(0, 2).map((all) => said(all as ReadonlyMap<string, PickupCheck>))).toEqual([{ [DEEPSEEK]: "ANSWERED" }, { [DEEPSEEK]: "ANSWERED" }]);
    expect(asked).toEqual([DEEPSEEK]);
    await checks.one(DEEPSEEK, THERE);
    expect(asked).toEqual([DEEPSEEK, DEEPSEEK]);
    away.add(DEEPSEEK);
    await three();
    // One question and one second sending for all three, not three of each.
    expect(asked).toHaveLength(4);
    expect(await count("deepinfra")).toBe(2);
  });

  it("eight debates picked up at one moment without a network, in two runners: the gate stays open", async () => {
    const { runner, away, count } = world();
    for (const ref of [DEEPSEEK, MIMO, GLM]) away.add(ref);
    const [one, two] = [runner().checks, runner().checks];
    await Promise.all(Array.from({ length: 8 }, (_, no) => (no % 2 === 0 ? one : two).panel([DEEPSEEK, MIMO, GLM], THERE)));
    expect(await count("deepinfra")).toBeLessThanOrEqual(3);
  }, 60_000);

  it("a gate that cannot be read is sent nothing; one that is shut refuses by itself", async () => {
    const unread = world({ readGate: async () => { throw new Error("test: no answer"); } });
    expect(unread.said(await unread.checks.panel([DEEPSEEK, MIMO], THERE))).toEqual({ [DEEPSEEK]: "NOT_ASKED", [MIMO]: "NOT_ASKED" });
    expect(unread.asked).toEqual([]);
    gates.close();
    const shut = world({ readGate: async (gate) => gateStateFor(gate, { state: "halted", unsent: 5 }) });
    await shut.checks.one(HAIKU, THERE);
    expect(shut.asked).toEqual([HAIKU]);
  });

  it("a gate that does not bring its count back by itself: at two a check is the try, as a press is, and one loss more leaves it at three", async () => {
    const { checks, away, asked, said, count } = world({ readGate: withoutTrials });
    for (const ref of [DEEPSEEK, MIMO, GLM]) away.add(ref);
    await gates.alreadyAt("deepinfra", previewModelRowForRef(DEEPSEEK)!.model, 2);
    await settled();
    expect(said(await checks.panel([DEEPSEEK, MIMO, GLM], THERE))).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "NOT_ASKED", [GLM]: "NOT_ASKED" });
    expect([asked, await count("deepinfra")]).toEqual([[DEEPSEEK], 3]);
  }, 30_000);

  it("the same gate with its company back: the try is answered, the count is gone and everybody takes part", async () => {
    const { checks, asked, said, count } = world({ readGate: withoutTrials });
    await gates.alreadyAt("deepinfra", previewModelRowForRef(DEEPSEEK)!.model, 2);
    await settled();
    expect(said(await checks.panel([DEEPSEEK, MIMO], THERE))).toEqual({ [DEEPSEEK]: "ANSWERED", [MIMO]: "ANSWERED" });
    expect([asked, await count("deepinfra")]).toEqual([[DEEPSEEK, MIMO], 0]);
  }, 30_000);

  it("a debate deleted before or while its AIs are asked: nothing more is asked for it, and the pickup hears so", async () => {
    const { checks, asked, away, minute } = world();
    await expect(checks.panel([DEEPSEEK, MIMO], async () => false)).rejects.toMatchObject({ code: "PRIVATE_CONTENT_ERASED" });
    expect(asked).toEqual([]);
    let there = true;
    away.add(DEEPSEEK);
    minute.then = () => { there = false; };
    await expect(checks.panel([DEEPSEEK, MIMO], async () => there)).rejects.toMatchObject({ code: "PRIVATE_CONTENT_ERASED" });
    expect(asked).toEqual([DEEPSEEK]);
  }, 20_000);

  it("a debate deleted while its check waits for its turn waits no longer than the next news of the gate", async () => {
    const gate = told(clearing);
    const { checks, book, asked } = world({ readGate: gate.readGate });
    // The second place is never given back and is young for a minute: only the first one's end can be the news.
    const [first] = [book.take("deepinfra", 60_000), book.take("deepinfra", 60_000)];
    let there = true;
    const heard = checks.panel([DEEPSEEK], async () => there).catch((error: unknown) => (error as { code?: string }).code);
    await gate.after(1);
    there = false;
    const news = Date.now();
    first!();
    expect([await heard, asked]).toEqual(["PRIVATE_CONTENT_ERASED", []]);
    // The limit below is for a slow start; the news itself is heard at once.
    expect(Date.now() - news).toBeLessThan(5_000);
  }, 20_000);

  it("a debate deleted while its check waits as a press does: the check does not leave", async () => {
    const gate = told(withoutTrials);
    const { checks, book, asked } = world({ readGate: gate.readGate });
    const over = book.take("deepinfra", 60_000);
    let there = true;
    const heard = checks.panel([DEEPSEEK], async () => there).catch((error: unknown) => (error as { code?: string }).code);
    // Once to see which rule holds at this gate, once by the rule of a press.
    await gate.after(2);
    there = false;
    const news = Date.now();
    over();
    expect([await heard, asked]).toEqual(["PRIVATE_CONTENT_ERASED", []]);
    // The limit below is for a slow start; the news itself is heard at once.
    expect(Date.now() - news).toBeLessThan(5_000);
  }, 20_000);

  it("a question two debates share, one of them deleted before it leaves: the other debate asks for itself, once", async () => {
    const { checks, book, asked, said } = world();
    const over = book.take("deepinfra", 60_000);
    let there = true;
    const [gone, stays] = [checks.panel([DEEPSEEK, MIMO], async () => there), checks.panel([DEEPSEEK], THERE)];
    const heard = gone.catch((error: unknown) => (error as { code?: string }).code);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    there = false;
    over();
    expect([said(await stays), await heard, asked]).toEqual([{ [DEEPSEEK]: "ANSWERED" }, "PRIVATE_CONTENT_ERASED", [DEEPSEEK]]);
  }, 20_000);
});

describe("a check at a gate that does not bring its count back by itself, by the rule of a press", () => {
  const [, SECOND, THIRD] = PERSON_GATE.tryAfterMs;
  /** One such gate and its count, on a clock moved by hand; `inFlight`: calls of others that are out. */
  function oldGate(unsent: number, inFlight = 0) {
    const gate = { unsent, inFlight, inFront: true, away: true, asked: 0 };
    let now = 1_800_000_000_000;
    const readGate = async () => { const { counts, ...rest } = gateStateFor("deepinfra", { unsent: gate.unsent }); return { ...rest, counts: { ...counts, in_flight: gate.inFlight } }; };
    const book = createGateBook({ readGate, now: () => now });
    const checks = createPickupChecks({ subjects, book, gates: { deepinfra: PLACES }, mayTryLast: () => gate.inFront, sleep: async () => undefined,
      pause: async (ms) => { now += ms; }, now: () => now,
      fetch: (async () => {
        gate.asked += 1;
        if (gate.away) { gate.unsent += 1; throw new PreviewGateUnsent(); }
        gate.unsent = 0;
        return new Response("{}");
      }) as typeof fetch,
      observe: async (_ref, through) => through("http://gate.test/").then(() => ({ state: "HEALTHY" as const, modelId: "m", failureCode: null }),
        () => ({ state: "ABSENT" as const, modelId: null, failureCode: "LOST" })) });
    const ask = async (): Promise<string> => { const said = await checks.one(DEEPSEEK, THERE); return said.notAsked === true ? "NOT_ASKED" : said.failureCode ?? "ANSWERED"; };
    return { gate, book, ask, later: (ms: number) => { now += ms; } };
  }

  it("at one it goes at once, at two after two minutes, at three after half an hour, at four never", async () => {
    const { gate, ask, later } = oldGate(0);
    expect([await ask(), await ask(), await ask()]).toEqual(["LOST", "LOST", "NOT_ASKED"]);
    later(SECOND);
    expect([await ask(), await ask()]).toEqual(["LOST", "NOT_ASKED"]);
    later(SECOND);
    expect(await ask()).toBe("NOT_ASKED");
    later(THIRD);
    expect(await ask()).toBe("LOST");
    later(2 * THIRD);
    expect([await ask(), gate.unsent, gate.asked]).toEqual(["NOT_ASKED", 4, 4]);
  }, 30_000);

  it("the last try goes only from the release in front and while nothing else is out to that gate; answered, everybody may go", async () => {
    const { gate, ask, later } = oldGate(3, 1);
    gate.away = false;
    expect(await ask()).toBe("NOT_ASKED");
    later(THIRD);
    expect(await ask()).toBe("NOT_ASKED");
    [gate.inFlight, gate.inFront] = [0, false];
    expect(await ask()).toBe("NOT_ASKED");
    gate.inFront = true;
    expect([await ask(), await ask(), gate.asked]).toEqual(["ANSWERED", "ANSWERED", 2]);
  }, 60_000);

  it("what this process just lost is counted before the gate's own answer shows it", async () => {
    const { gate, book, ask } = oldGate(1);
    // Somebody else's loss is the gate's second; its answer shows it a second later.
    book.lost("deepinfra", new PreviewGateUnsent());
    setTimeout(() => { gate.unsent = 2; }, 900);
    expect([await ask(), gate.asked]).toEqual(["NOT_ASKED", 0]);
  }, 30_000);

  it("waits out the moment after another check left for the same gate", async () => {
    const { gate, book, ask } = oldGate(0);
    gate.away = false;
    const over = book.take("deepinfra", 60_000);
    const asked = ask();
    await new Promise((resolve) => { setTimeout(resolve, 50); });
    expect(gate.asked).toBe(0);
    over();
    expect([await asked, gate.asked]).toEqual(["ANSWERED", 1]);
  });

  // With presses, a gate of the new kind does stop in such an outage, by design: a press after half an hour may be the fourth lost call, the gate
  // then holds everybody and makes its own call, and that one is the fifth. It opens again by itself. Here the gate makes none of its own.
  it("130 minutes away, a pickup every six and a person's press every seven, at a gate that makes no call of its own: ours come to four at most, never the fifth", async () => {
    gates = realGates();
    let now = 1_800_000_000_000;
    const pause = async (ms: number) => { now += ms; };
    const readGate = async (gate: string) => { const { counts, ...rest } = await gates.readNow(gate); return { ...rest, counts: { ...counts, in_flight: 0 } }; };
    const lose = async (): Promise<never> => { await gates.call("deepinfra", previewModelRowForRef(MIMO)!.model, false); throw new PreviewGateUnsent(); };
    const checks = createPickupChecks({ subjects, book: createGateBook({ readGate, now: () => now }), gates: { deepinfra: PLACES }, pause, now: () => now,
      sleep: async (ms) => { now += ms; await settled(); }, fetch: lose as typeof fetch,
      observe: async (_ref, through) => through("http://gate.test/").then(() => ({ state: "HEALTHY" as const, modelId: "m", failureCode: null }),
        () => ({ state: "ABSENT" as const, modelId: null, failureCode: "LOST" })) });
    const presses = createPersonGates({ deepinfra: { ...PLACES, state: () => readGate("deepinfra") } }, pause, () => now);
    const started = now;
    const counts: number[] = [];
    for (let minute = 0; minute <= 130; minute += 1) {
      if (minute % 6 !== 0 && minute % 7 !== 0) continue;
      now = Math.max(now, started + minute * 60_000);
      if (minute % 6 === 0) { await checks.one(MIMO, THERE); await settled(); }
      if (minute % 7 === 0) { await presses.send("deepinfra", lose).catch(() => undefined); await settled(); }
      counts.push((await gates.figures("deepinfra")).count);
    }
    expect(Math.max(...counts)).toBe(4);
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 4 });
  }, 240_000);

  it("a company away for over an hour and a pickup every six minutes: the real gate program counts four at most and stays open", async () => {
    gates = realGates();
    let now = 1_800_000_000_000;
    // Every call has ended before the next pickup; readNow says nothing of trials.
    const readGate = async (gate: string) => { const { counts, ...rest } = await gates.readNow(gate); return { ...rest, counts: { ...counts, in_flight: 0 } }; };
    const book = createGateBook({ readGate, now: () => now });
    const checks = createPickupChecks({ subjects, book, gates: { deepinfra: PLACES }, pause: async (ms) => { now += ms; }, now: () => now,
      // The minute before the second sending.
      sleep: async (ms) => { now += ms; await settled(); },
      fetch: (async () => { await gates.call("deepinfra", previewModelRowForRef(MIMO)!.model, false); throw new PreviewGateUnsent(); }) as typeof fetch,
      observe: async (_ref, through) => through("http://gate.test/").then(() => ({ state: "HEALTHY" as const, modelId: "m", failureCode: null }),
        () => ({ state: "ABSENT" as const, modelId: null, failureCode: PROVIDER_PROBE_UNBILLED_REFUSAL })) });
    const counts: number[] = [];
    for (let pickup = 0; pickup < 13; pickup += 1) {
      const started = now;
      await checks.panel([MIMO], THERE);
      await settled();
      now = Math.max(now, started + 360_000);
      counts.push((await gates.figures("deepinfra")).count);
    }
    expect(await gates.figures("deepinfra")).toMatchObject({ state: "active", count: 4 });
    expect([counts.slice(0, 5), counts.at(-1)]).toEqual([[2, 3, 3, 3, 3], 4]);
  }, 120_000);
});
