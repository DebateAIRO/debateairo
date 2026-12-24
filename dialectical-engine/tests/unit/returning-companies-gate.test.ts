/**
 * The looks of returning-companies.ts can never be what stops a gate: the real module against the gate's own code
 * (packages/providers/ops/preview_budget_authority.py, run offline by returning_companies_gate_bridge.py), on a clock the cases
 * drive. A gate halts at five calls in a row that never reached its vendor, and is then lost to every debate until the Owner opens it.
 *  - The looks of one runner bring that count to two at most, from wherever it stands, for one debate or sixteen, through restarts.
 *  - Two runners that look in the same second, or one that crashes under its probes again and again, bring it to three at most.
 *  - So only other calls ever halt a gate, and at least three of them in a row; without the looks it is five.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PROVIDER_PROBE_UNBILLED_REFUSAL, parsePreviewGateState, type PreviewGateState, type ProviderProbeObservation } from "@debateai/providers";
import { computeStructuralCeilingBasis, debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { createCallScheduler } from "../../apps/runner/src/call-scheduler.js";
import { createReturningCompanies, type ReturningCompanies, type ReturningCompanyWatch } from "../../apps/runner/src/returning-companies.js";

const MINUTE = 60_000;
const OWN = "zai-org/GLM-5.3-Flash";
const MISSING = ["deepseek-ai/DeepSeek-V4.1-Flash-1017", "XiaomiMiMo/MiMo-V2.6-Pro", "Qwen/Qwen3.8-Flash"];
const TARGETS = [OWN, ...MISSING].map((model) => Object.freeze({ providerRef: `ref:${model}`, maker: `maker of ${model}`, model }));
const ONE_COMPANY = computeStructuralCeilingBasis({ maxDepth: 5, judgeMaxAttempts: 3, organMaxAttempts: 3, finalRetryAttempts: 1, maxRecompose: 1,
  maxCooldownHoldsPerRun: 2, branchingFactor: 2, compositionSegmentCap: 3, fixedOrgansPerComposition: 5, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, panelSize: 1, depth: 1, oneCompany: true,
  shapeV2: { ...resolveDebateShapeV2(debateShapePolicyStartValues(), "plus", { depthMode: "adaptive", scrutiny: "standard",
    answerLength: "standard", paths: 3, pathsSource: "MENU" }, 2), graders: 0, closeCallExtraGraders: 0 } });

type Answer = "unreached" | "busy" | "server_error" | "ok";
type Truth = Readonly<{ state: string; reason: string | null; streak: number; booked: number; unbilled: number }>;

let python: ChildProcessWithoutNullStreams;
let waiting: ((line: string) => void)[] = [];
let time = 0;
let calls = 0;
let stderr = "";
beforeAll(() => {
  python = spawn("/usr/bin/python3", [resolve("tests/unit/returning_companies_gate_bridge.py")], { env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
  python.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
  createInterface({ input: python.stdout }).on("line", (line) => { if (line.startsWith("> ")) waiting.shift()?.(line.slice(2)); });
});
afterAll(async () => {
  const ended = new Promise((done) => { python.once("exit", done); });
  python.stdin.end();
  await ended;
  expect(stderr).toBe("");
});
beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => undefined); });

/** One order to the gate, answered in turn. */
const gateDoes = async (op: string, more: Readonly<Record<string, unknown>> = {}): Promise<unknown> => {
  const line = new Promise<string>((answer) => { waiting.push(answer); });
  python.stdin.write(`${JSON.stringify({ op, at: time, ...more })}\n`);
  return JSON.parse(await line) as unknown;
};
const truth = async (): Promise<Truth> => {
  const [state, reason, streak, booked, unbilled] = await gateDoes("truth") as [string, string | null, number, number, number];
  return { state, reason, streak, booked, unbilled };
};
/** Lets every look under way run to its end. */
const quiet = async (): Promise<void> => {
  for (let still = 0; still < 25;) {
    await new Promise((turn) => { setImmediate(turn); });
    still = waiting.length === 0 ? still + 1 : 0;
  }
};
const freshGate = async (streak: number): Promise<void> => { time = 0; await gateDoes("new", { streak }); };
const at = (minutes: number): void => { time = Math.max(time, minutes * MINUTE); };

/** What the site knows of the AIs; it outlives a runner. */
type Site = { rows: ProviderProbeObservation[] };
/**
 * One runner process. `vendor` is how a call ends; a `crashing` one dies under its probe: nothing recorded, the call still out;
 * `betweenReadAndCall` happens after a probe read the gate's state and before its call is out.
 */
function runner(site: Site, vendor: (model: string) => Answer, options: Readonly<{ unguarded?: boolean; missing?: readonly string[]; crashing?: string[]; betweenReadAndCall?: () => Promise<void> }> = {}) {
  const asked: number[] = [];
  const companies: ReturningCompanies = createReturningCompanies({
    targets: TARGETS,
    seatedModelsOf: () => [OWN, ...(options.missing ?? MISSING)],
    probes: {
      readLatest: async (refs) => refs.flatMap((ref) => site.rows.filter((row) => row.providerRef === ref).slice(-1)),
      record: async (row) => { site.rows.push(row); }
    },
    observe: async (target) => {
      const probedAt = new Date(time);
      const id = `look-${String(calls += 1)}`;
      asked.push(time / MINUTE);
      await gateDoes("begin", { id, model: target.model });
      if (options.crashing !== undefined) { options.crashing.push(id); return new Promise<never>(() => undefined); }
      time += 40;
      const code = await gateDoes("finish", { id, answer: vendor(target.model) });
      return { probeEvidenceRef: id, providerRef: target.providerRef, maker: target.maker, state: code === "OK" ? "HEALTHY" : "ABSENT",
        modelId: code === "OK" ? target.model : null, failureCode: code === "OK" ? null : code === "PROVIDER_CHARGE_BOOKED_MAX" ? "PROVIDER_PROBE_NOT_ANSWERED" : PROVIDER_PROBE_UNBILLED_REFUSAL, probedAt };
    },
    scheduler: createCallScheduler({ policy: { perDebate: 12, perModelPerDebate: 3, perModelPerRunner: { default: 50 } } }),
    subjects: { subjectOf: (ref) => ({ model: ref.slice(4), vendor: "deepinfra", gate: "deepinfra" }) },
    gateState: async (): Promise<PreviewGateState> => {
      const said = parsePreviewGateState(await gateDoes("state"));
      await options.betweenReadAndCall?.();
      if (said === undefined) throw new Error("test: the gate's answer does not parse");
      // The control: a module that never looks at the gate's counts.
      return options.unguarded === true ? { ...said, counts: { ...said.counts, unsent_streak: 0 } } : said;
    },
    now: () => time,
    pause: async (ms) => { time += ms; }
  });
  let debates = 0;
  return { asked, pickup: (): ReturningCompanyWatch =>
    companies.pickup({ runId: `made-up-run-${String(debates += 1)}`, envelopeBasis: ONE_COMPANY, panel: [{ maker: TARGETS[0]!.maker }] }) };
}
/** Somebody's Start asking the missing AIs; together they count once at the gate, so one call stands for them. */
const start = async (answer: Answer): Promise<void> => {
  const id = `start-${String(calls += 1)}`;
  await gateDoes("begin", { id, model: MISSING[0] });
  time += 40;
  await gateDoes("finish", { id, answer });
};
/** The site's record of a Start that reached nobody, some seconds ago. */
const startRecord = (): ProviderProbeObservation[] => TARGETS.slice(1).map((target) => ({ probeEvidenceRef: `start:${target.model}:${String(time)}`,
  providerRef: target.providerRef, maker: target.maker, state: "ABSENT" as const, modelId: null, failureCode: PROVIDER_PROBE_UNBILLED_REFUSAL, probedAt: new Date(time - 20_000) }));

describe("no sequence of looks alone halts a gate whose vendor cannot be reached", () => {
  it("the control: looks that did not read the gate's count would halt it, at the 20th minute of one debate that misses one AI", async () => {
    await freshGate(1);
    const watch = runner({ rows: startRecord() }, () => "unreached", { unguarded: true, missing: [MISSING[0]!] }).pickup();
    let haltedAt: number | null = null;
    for (let minute = 0; minute <= 60 && haltedAt === null; minute += 1) {
      at(minute); watch.reachableNow(); await quiet();
      if ((await truth()).state === "halted") haltedAt = minute;
    }
    expect(haltedAt).toBe(20);
    expect((await truth()).reason).toBe("provider_unreachable");
  }, 60_000);

  it("one debate, from every count the gate may stand at: two at most, for twelve hours", async () => {
    for (const from of [0, 1, 2, 3, 4]) {
      await freshGate(from);
      const one = runner({ rows: [] }, () => "unreached");
      const watch = one.pickup();
      for (let minute = 0; minute <= 720; minute += 5) { at(minute); watch.reachableNow(); await quiet(); }
      expect(await truth(), String(from)).toMatchObject({ state: "active", streak: Math.max(from, 2) });
      expect(one.asked.length, String(from)).toBe(Math.max(0, 2 - from));
    }
  }, 120_000);

  it("sixteen debates at different minutes: two at most", async () => {
    for (const from of [0, 1]) {
      await freshGate(from);
      const one = runner({ rows: [] }, () => "unreached");
      const watches: ReturningCompanyWatch[] = [];
      for (let minute = 0; minute <= 360; minute += 1) {
        at(minute);
        if (minute % 3 === 0 && watches.length < 16) watches.push(one.pickup());
        for (const watch of watches) watch.reachableNow();
        await quiet();
      }
      expect(await truth()).toMatchObject({ state: "active", streak: 2 });
    }
  }, 120_000);

  it("a restart every minute, the record kept or lost: two at most", async () => {
    for (const kept of [true, false]) {
      await freshGate(0);
      let site: Site = { rows: [] };
      for (let minute = 0; minute <= 90; minute += 1) {
        at(minute);
        if (!kept) site = { rows: [] };
        runner(site, () => "unreached").pickup();
        await quiet();
      }
      expect(await truth()).toMatchObject({ state: "active", streak: 2 });
    }
  }, 120_000);

  it("a crash under every probe, twice a minute: three at most, whenever the dead runner's call ends", async () => {
    const highest: Record<string, number> = {};
    for (const when of ["before the next runner reads", "between its read and its call", "after its call is out"]) {
      await freshGate(1);
      highest[when] = 1;
      let out: string[] = [];
      const end = async (ids: string[]): Promise<void> => { for (const id of ids.splice(0)) { time += 1; await gateDoes("finish", { id, answer: "unreached" }); } };
      for (let life = 0; life < 40; life += 1) {
        at(life / 2);
        const dead = out;
        out = [];
        if (when === "before the next runner reads") await end(dead);
        runner({ rows: [] }, () => "unreached", { crashing: out, betweenReadAndCall: async () => { if (when === "between its read and its call") await end(dead); } }).pickup();
        await quiet();
        await end(dead);
        const now = await truth();
        expect(now.state, when).toBe("active");
        highest[when] = Math.max(highest[when]!, now.streak);
      }
      await end(out);
      expect((await truth()).streak, when).toBeLessThanOrEqual(3);
    }
    expect(highest).toEqual({ "before the next runner reads": 2, "between its read and its call": 3, "after its call is out": 2 });
  }, 120_000);

  it("two runners, an old release's beside the new one's, one failing while the other is between its read and its call: three at most", async () => {
    await freshGate(1);
    const fresh = runner({ rows: [] }, () => "unreached");
    let other: ReturningCompanyWatch | null = null;
    const old = runner({ rows: [] }, () => "unreached", { betweenReadAndCall: async () => {
      if (other !== null) return;
      other = fresh.pickup();
      while (fresh.asked.length === 0 || (await truth()).streak < 2) await new Promise((turn) => { setImmediate(turn); });
    } });
    const watch = old.pickup();
    await quiet();
    expect((await truth()).streak).toBe(3);
    for (let minute = 1; minute <= 240; minute += 1) { at(minute); watch.reachableNow(); other!.reachableNow(); await quiet(); }
    expect(await truth()).toMatchObject({ state: "active", streak: 3 });
    expect([old.asked.length, fresh.asked.length]).toEqual([1, 1]);
  }, 120_000);
});

describe("the looks beside other people's Starts", () => {
  it("only a Start ever halts the gate, and never fewer than three in a row; five without the looks", async () => {
    let seed = 11;
    const roll = (sides: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % sides; };
    let fewest = 5;
    for (let trial = 0; trial < 25; trial += 1) {
      await freshGate(0);
      const site: Site = { rows: [] };
      let one = runner(site, () => "unreached");
      let watches = [one.pickup()];
      await quiet();
      let starts = 0;
      for (let step = 0; step < 60; step += 1) {
        at(time / MINUTE + 1 + roll(12));
        const event = roll(6);
        if (event === 0) { one = runner(site, () => "unreached"); watches = [one.pickup()]; }
        else if (event === 1 && watches.length < 16) watches.push(one.pickup());
        else if (event === 2) {
          await start("unreached");
          starts += 1;
          if ((await truth()).state === "halted") break;
          continue;
        } else for (const watch of watches) watch.reachableNow();
        await quiet();
        expect(await truth()).toMatchObject({ state: "active" });
      }
      const end = await truth();
      if (end.state === "halted") fewest = Math.min(fewest, starts);
      else expect(starts).toBeLessThan(5);
    }
    expect(fewest).toBe(3);
    await freshGate(0);
    for (let number = 1; number <= 5; number += 1) { time += MINUTE; await start("unreached"); expect((await truth()).state).toBe(number < 5 ? "active" : "halted"); }
  }, 120_000);

  it("one Start that is answered lets the looks ask again, and a company that is back is noticed", async () => {
    await freshGate(1);
    let vendor: Answer = "unreached";
    const one = runner({ rows: startRecord() }, () => vendor);
    const watch = one.pickup();
    for (let minute = 0; minute <= 60; minute += 1) { at(minute); watch.reachableNow(); await quiet(); }
    expect((await truth()).streak).toBe(2);
    vendor = "ok";
    for (let minute = 61; minute <= 90; minute += 1) { at(minute); watch.reachableNow(); await quiet(); }
    expect(watch.reachableNow()).toEqual([]);
    await start("ok");
    for (let minute = 91; minute <= 120; minute += 1) { at(minute); watch.reachableNow(); await quiet(); }
    expect(watch.reachableNow().map((ai) => ai.model)).toEqual(MISSING);
  }, 120_000);
});

describe("what the gate emails the owner about", () => {
  it("one company's server errors all day, sixteen debates looking: one booked call an hour, the gate stays open, and the others behind it are noticed", async () => {
    await freshGate(0);
    await start("server_error");
    let othersBack = false;
    const one = runner({ rows: startRecord() }, (model) => model !== MISSING[0] && othersBack ? "ok" : "server_error");
    const watches = [one.pickup()];
    const seenBy = new Map<string, number>();
    // Within one of the gate's own days: its counts start again at the next.
    for (let minute = 0; minute <= 20 * 60; minute += 1) {
      at(minute);
      if (minute === 300) othersBack = true;
      if (minute % 30 === 0 && watches.length < 16) watches.push(one.pickup());
      for (const watch of watches) for (const ai of watch.reachableNow()) if (!seenBy.has(ai.model)) seenBy.set(ai.model, minute);
      await quiet();
    }
    const end = await truth();
    expect(end).toMatchObject({ state: "active", streak: 0 });
    // The Start's own, six at first for each of the three, then one an hour: for five hours of the two that come back, for twenty of the one that does not.
    expect(end.booked).toBeLessThanOrEqual(1 + 3 * 6 + 2 * 5 + 20);
    expect([...seenBy.keys()].sort()).toEqual([...MISSING.slice(1)].sort());
    for (const minute of seenBy.values()) expect(minute).toBeLessThanOrEqual(300 + 66);
  }, 300_000);

  it("one timeout or server error, whoever's: the company that is back is noticed at the next look, and so are the others behind that gate", async () => {
    for (const whose of ["a Start's", "the look's own"]) {
      await freshGate(0);
      if (whose === "a Start's") await start("server_error");
      let vendor: Answer = whose === "a Start's" ? "ok" : "server_error";
      const one = runner({ rows: startRecord() }, () => vendor);
      const watch = one.pickup();
      for (let minute = 0; minute <= 12; minute += 1) {
        at(minute);
        watch.reachableNow();
        await quiet();
        if (one.asked.length > 0) vendor = "ok";
      }
      expect(watch.reachableNow().map((ai) => ai.model), whose).toEqual(MISSING);
      expect((await truth()).booked, whose).toBeGreaterThan(0);
    }
  }, 120_000);

  it("a gate at two calls that never got through: no look all day, and the first look after somebody's call gets through finds who is back", async () => {
    await freshGate(2);
    const one = runner({ rows: startRecord() }, () => "ok");
    const watch = one.pickup();
    for (let minute = 0; minute <= 16 * 60; minute += 5) { at(minute); watch.reachableNow(); await quiet(); }
    expect(one.asked).toEqual([]);
    expect(await truth()).toMatchObject({ state: "active", streak: 2 });
    at(16 * 60 + 1);
    await start("ok");
    for (let minute = 16 * 60 + 2; minute <= 16 * 60 + 7; minute += 1) { at(minute); watch.reachableNow(); await quiet(); }
    expect(watch.reachableNow().map((ai) => ai.model)).toEqual(MISSING);
  }, 120_000);

  it("a busy vendor: the looks stop at half of the hundred refusals a day the owner is told of", async () => {
    await freshGate(0);
    const one = runner({ rows: [] }, () => "busy");
    const watches: ReturningCompanyWatch[] = [];
    let firstDay = 0;
    for (let minute = 0; minute <= 20 * 60; minute += 5) {
      at(minute);
      if (watches.length < 16) watches.push(one.pickup());
      for (const watch of watches) watch.reachableNow();
      await quiet();
      firstDay = Math.max(firstDay, (await truth()).unbilled);
    }
    expect(firstDay).toBe(50);
    expect(await truth()).toMatchObject({ state: "active", streak: 0, booked: 0 });
  }, 120_000);
});
