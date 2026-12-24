// THE HEALTH CHECKS OF A PICKED-UP DEBATE READ THEIR GATE'S COUNT FIRST (apps/runner/src/pickup-checks.ts), over the REAL gate program
// (offline), which closes at five undelivered calls in a row: none leaves from a count of two on; one pickup loses two calls at a gate at
// most, and asks the other AIs of a gate that lost one last; an AI that was not asked is out of the debate with a failure of its own.
import { afterEach, describe, expect, it } from "vitest";
import { PreviewGateUnsent, PreviewVendorRefusedUnbilled, PROVIDER_PROBE_UNBILLED_REFUSAL, previewModelRowForRef } from "@debateai/providers";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { createPickupChecks, PICKUP_CHECK_NOT_SENT, type PickupCheck } from "../../apps/runner/src/pickup-checks.js";
import { gateStateFor, realGates } from "../support/other-company-gates.js";

/** Three AIs behind DeepInfra's gate, one behind Anthropic's. */
const DEEPSEEK = "preview:deepseek-v4-1-flash-1017";
const MIMO = "preview:mimo-v2-6-pro";
const GLM = "preview:qwen-3-8-flash";
const HAIKU = "preview:claude-haiku-5-5";
const gateOf = (ref: string) => previewModelRowForRef(ref)!.provider as "deepinfra" | "anthropic";
const subjects = { subjectOf: (ref: string) => ({ model: previewModelRowForRef(ref)!.model, vendor: gateOf(ref), gate: gateOf(ref) }) };
const settled = () => new Promise((resolve) => { setTimeout(resolve, 1_150); });

let gates: ReturnType<typeof realGates>;
afterEach(() => { gates?.close(); });

function world(over: { readGate?: Parameters<typeof createGateBook>[0]["readGate"] } = {}) {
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
    const book = createGateBook({ readGate: over.readGate ?? gates.readGate });
    const checks = createPickupChecks({ subjects, book, sleep,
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

describe("a debate that is picked up", () => {
  it("all well: each AI is asked once, in the panel's order, with no wait", async () => {
    const { checks, asked, waits, said } = world();
    expect(said(await checks.panel([DEEPSEEK, HAIKU, MIMO, GLM]))).toEqual({ [DEEPSEEK]: "ANSWERED", [HAIKU]: "ANSWERED", [MIMO]: "ANSWERED", [GLM]: "ANSWERED" });
    expect([asked, waits]).toEqual([[DEEPSEEK, HAIKU, MIMO, GLM], []]);
  });

  it("no network at all: two calls lost at a gate at most, the AIs that were not asked say so, and a second debate at once sends none there", async () => {
    const { checks, runner, away, asked, waits, said, count } = world();
    for (const ref of [DEEPSEEK, MIMO, GLM, HAIKU]) away.add(ref);
    const all = await checks.panel([DEEPSEEK, MIMO, GLM, HAIKU]);
    expect(said(all)).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ABSENT", [GLM]: "NOT_ASKED", [HAIKU]: "ABSENT" });
    expect(all.get(GLM)).toEqual({ state: "ABSENT", modelId: null, failureCode: PICKUP_CHECK_NOT_SENT, notAsked: true });
    expect([asked, waits]).toEqual([[DEEPSEEK, HAIKU, MIMO, HAIKU], [60_000]]);
    expect([await count("deepinfra"), await count("anthropic")]).toEqual([2, 2]);
    await settled();
    expect(new Set(Object.values(said(await runner().checks.panel([DEEPSEEK, MIMO, GLM, HAIKU]))))).toEqual(new Set(["NOT_ASKED"]));
    expect(asked).toHaveLength(4);
  }, 20_000);

  it("one AI alone away: another of its gate answers, which clears the count, so the rest are asked too, and the one away once more", async () => {
    const { checks, away, asked, said, count } = world();
    away.add(DEEPSEEK);
    expect(said(await checks.panel([DEEPSEEK, MIMO, GLM]))).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ANSWERED", [GLM]: "ANSWERED" });
    expect(asked).toEqual([DEEPSEEK, MIMO, GLM, DEEPSEEK]);
    expect(await count("deepinfra")).toBe(1);
  });

  it("back within the minute: everybody takes part", async () => {
    const { checks, away, minute, said } = world();
    for (const ref of [DEEPSEEK, MIMO, HAIKU]) away.add(ref);
    minute.then = () => away.clear();
    expect(new Set(Object.values(said(await checks.panel([DEEPSEEK, MIMO, HAIKU]))))).toEqual(new Set(["ANSWERED"]));
  });

  it("a gate at two from others' calls gets no check, the other gate all of its own", async () => {
    const { checks, asked, said, count } = world();
    await gates.alreadyAt("anthropic", previewModelRowForRef(HAIKU)!.model, 2);
    await settled();
    expect(said(await checks.panel([HAIKU, DEEPSEEK, MIMO]))).toEqual({ [HAIKU]: "NOT_ASKED", [DEEPSEEK]: "ANSWERED", [MIMO]: "ANSWERED" });
    expect([asked, await count("anthropic")]).toEqual([[DEEPSEEK, MIMO], 2]);
  }, 20_000);

  it("the second sending reads the count again: others' losses in that minute stop it", async () => {
    const { checks, away, asked, minute, count } = world();
    away.add(HAIKU);
    minute.then = async () => { await gates.alreadyAt("anthropic", previewModelRowForRef(HAIKU)!.model, 1); await settled(); };
    expect((await checks.one(HAIKU)).state).toBe("ABSENT");
    expect([asked, await count("anthropic")]).toEqual([[HAIKU], 2]);
  }, 20_000);

  it("an AI that is only busy is asked once more after the minute, and holds nobody of its gate back", async () => {
    const { checks, busy, asked, minute, said } = world();
    busy.add(DEEPSEEK);
    minute.then = () => busy.clear();
    expect(said(await checks.panel([DEEPSEEK, MIMO]))).toEqual({ [DEEPSEEK]: "ANSWERED", [MIMO]: "ANSWERED" });
    expect(asked).toEqual([DEEPSEEK, DEEPSEEK, MIMO]);
  });

  it("loses two at a gate at most, though another call was answered there in the minute and the count began again", async () => {
    const { checks, away, asked, minute, said } = world();
    for (const ref of [DEEPSEEK, MIMO, GLM]) away.add(ref);
    minute.then = async () => { await gates.call("deepinfra", previewModelRowForRef(DEEPSEEK)!.model, true); await settled(); };
    expect(said(await checks.panel([DEEPSEEK, MIMO, GLM]))).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ABSENT", [GLM]: "NOT_ASKED" });
    expect(asked).toEqual([DEEPSEEK, MIMO]);
  });

  it("pickups that want the same AI at the same moment share one question, a lost one too; the next pickup asks again", async () => {
    const { checks, asked, away, count, said } = world();
    const three = () => Promise.all([checks.panel([DEEPSEEK]), checks.panel([DEEPSEEK]), checks.one(DEEPSEEK)]);
    expect((await three()).slice(0, 2).map((all) => said(all as ReadonlyMap<string, PickupCheck>))).toEqual([{ [DEEPSEEK]: "ANSWERED" }, { [DEEPSEEK]: "ANSWERED" }]);
    expect(asked).toEqual([DEEPSEEK]);
    await checks.one(DEEPSEEK);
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
    await Promise.all(Array.from({ length: 8 }, (_, no) => (no % 2 === 0 ? one : two).panel([DEEPSEEK, MIMO, GLM])));
    expect(await count("deepinfra")).toBeLessThanOrEqual(3);
  }, 60_000);

  it("a gate that cannot be read is counted from what was lost here; one that is shut refuses by itself", async () => {
    const unread = world({ readGate: async () => { throw new Error("test: no answer"); } });
    for (const ref of [DEEPSEEK, MIMO, GLM]) unread.away.add(ref);
    expect(unread.said(await unread.checks.panel([DEEPSEEK, MIMO, GLM]))).toEqual({ [DEEPSEEK]: "ABSENT", [MIMO]: "ABSENT", [GLM]: "NOT_ASKED" });
    gates.close();
    const shut = world({ readGate: async (gate) => gateStateFor(gate, { state: "halted", unsent: 5 }) });
    await shut.checks.one(HAIKU);
    expect(shut.asked).toEqual([HAIKU]);
  });
});
