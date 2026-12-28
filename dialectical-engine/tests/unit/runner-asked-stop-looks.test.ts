// What leaves the runner's process around a stop someone asks for (apps/runner/src/asked-stop.ts), watched at the last fetch: every kind of
// request it makes, and above all the small questions to an AI ("are you there?").
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANTHROPIC_MESSAGES_BASE_URL, buildFramedPrompt, createAnthropicTokenCounter, createPerplexitySearchPort, observeClaimTimeTarget, observeProviderTarget,
  OpenAICompatibleProviderGateway, parseProviderDiscoveryTargets, previewModelRowForRef, previewTargetJsonRow, PreviewUnbilledRefusal,
  type PreviewGateState, type ProviderCallRequest
} from "@debateai/providers";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING, type RunnerAskedStop } from "../../apps/runner/src/asked-stop.js";
import { createGateBook } from "../../apps/runner/src/gate-book.js";
import { createPickupChecks } from "../../apps/runner/src/pickup-checks.js";
import { countedBriefly, PROBE_HOLDS_RELEASE_MS } from "../../apps/runner/src/returning-companies.js";
import { countModelCalls, createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";
import { realGates } from "../support/other-company-gates.js";

const gateOf = (ref: string) => previewModelRowForRef(ref)!.provider as "deepinfra" | "anthropic";
const subjects = { subjectOf: (ref: string) => ({ model: previewModelRowForRef(ref)!.model, vendor: gateOf(ref), gate: gateOf(ref) }) };
const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
let gates: ReturnType<typeof realGates> | undefined;
afterEach(() => { gates?.close(); gates = undefined; vi.useRealTimers(); });

function stopOf() {
  const calls = createModelCallCounter(), lines: Readonly<Record<string, string | number>>[] = [], end = vi.fn();
  const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(), log: (line) => { lines.push(line); }, end });
  return { stop, calls, lines, end };
}

describe("a pickup's look that waits for its turn at a gate when the stop is asked for", () => {
  for (const clears of [false, true]) {
    it(`never leaves, and is not waited for, at a gate that ${clears ? "brings its count back by itself" : "does not bring its count back"}`, async () => {
      gates = realGates();
      const { stop, calls } = stopOf();
      const sent: string[] = [];
      const [A, B] = ["preview:deepseek-v4-1-flash-1017", "preview:mimo-v2-6-pro"];
      await gates.alreadyAt("deepinfra", previewModelRowForRef(A)!.model, 1);
      await pause(1_200);
      let answerFirst: () => void = () => undefined;
      const first = new Promise<void>((done) => { answerFirst = done; });
      const book = createGateBook({ readGate: async (gate) => clears ? ({ ...await gates!.readGate(gate), trials: { clearsFrom: 1 } } as PreviewGateState) : gates!.readGate(gate) });
      const wire = (async (_address: unknown, init: { body: string }) => {
        sent.push(init.body);
        if (init.body === A) await first;
        await gates!.call("deepinfra", previewModelRowForRef(init.body)!.model, true);
        return new Response("{}");
      }) as unknown as typeof fetch;
      // Put together as main.ts does: held where the look starts, and again at the last fetch, after its wait for a turn.
      const checks = createPickupChecks({ subjects, book, gates: { deepinfra: { places: async () => 10 } }, mayTryLast: () => true, fetch: stop.heldFetch(wire),
        observe: (ref, through) => stop.look(through, async (send) => {
          await send("http://gate.test/", { body: ref });
          return { state: "HEALTHY", modelId: previewModelRowForRef(ref)!.model, failureCode: null };
        }) });
      void checks.one(A, async () => true);
      await pause(1_500);
      void checks.one(B, async () => true);
      await pause(1_500);
      expect(sent).toEqual([A]);
      stop.ask();
      answerFirst();
      await pause(4_000);
      expect(sent).toEqual([A]);
      expect(calls.count()).toBe(0);
    }, 60_000);
  }
});

describe("a look for a company that was missing", () => {
  it("is waited for until it ends, though a retiring release stops counting it after two minutes", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    const { stop, calls, lines, end } = stopOf();
    const modelCalls = createModelCallCounter();
    let answer: () => void = () => undefined;
    void countedBriefly(modelCalls, () => stop.look(fetch, () => new Promise<void>((done) => { answer = done; })));
    stop.ask();
    await vi.advanceTimersByTimeAsync(PROBE_HOLDS_RELEASE_MS + 60_000);
    expect([modelCalls.count(), calls.count()]).toEqual([0, 1]);
    expect(end).not.toHaveBeenCalled();
    answer();
    await vi.advanceTimersByTimeAsync(RUNNER_ASKED_STOP_TIMING.quietMs + 1_000);
    expect(end).toHaveBeenCalledTimes(1);
    expect(lines.at(-1)).toMatchObject({ event: "RUNNER_STOP_CALLS_RECORDED", calls: 0 });
  }, 30_000);

  it("one that never answers is cut at the limit, and the last line counts it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance", "Date"] });
    const { stop, lines, end } = stopOf();
    void stop.look(fetch, () => new Promise<void>(() => undefined));
    stop.ask();
    await vi.advanceTimersByTimeAsync(RUNNER_ASKED_STOP_TIMING.limitMs + RUNNER_ASKED_STOP_TIMING.cutMs + 1_000);
    expect(end).toHaveBeenCalledTimes(1);
    expect(lines.at(-1)).toMatchObject({ event: "RUNNER_STOP_CALLS_CUT", calls: 1, onCostPage: 0 });
  }, 30_000);
});

const REF = "preview:deepseek-v4-1-flash-1017";
const TARGET = parseProviderDiscoveryTargets(JSON.stringify([previewTargetJsonRow(REF)]), [{ providerRef: REF, maker: "DeepSeek" }])[0]!;
const { packet } = buildFramedPrompt({ contract: { contractId: "test.stop.v1", instruction: "Judge it.", answerForm: "Return JSON." }, material: [{ name: "question_line", content: "Q?" }] });
const chat = (content: string) => new Response(JSON.stringify({ id: "c", model: TARGET.model, usage: { prompt_tokens: 12, completion_tokens: 8, total_tokens: 20 },
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
const search = (request: "START" | "DIG") => ({ query: "nurse net salary Germany", mode: request, afterDate: null, language: "en", country: null }) as const;
type Parts = Readonly<{ stop: RunnerAskedStop; calls: ReturnType<typeof createModelCallCounter>; send: typeof fetch }>;
const callOf = ({ stop, calls, send }: Parts, sentInputTokensBelow?: number) => {
  const count = stop.heldCount(createAnthropicTokenCounter({ endpoint: ANTHROPIC_MESSAGES_BASE_URL, model: "claude-haiku-5-5", fetchImplementation: send }), "INSIDE_A_CALL");
  const gateway = countModelCalls(new OpenAICompatibleProviderGateway({ endpoint: "http://127.0.0.1:9/v1", model: TARGET.model, maker: "vendor", fetchImplementation: send,
    assertNoOpenWriteTransaction: async () => undefined, persistRawArtifact: async () => "artifact", appendLedgerEntry: async () => "entry", sleepImplementation: async () => undefined, countInputTokens: count } as never), calls, stop);
  return gateway.call({ runId: null, subjectItemId: "item", callSiteKey: "JUDGE:seat:main", role: "JUDGE", lane: "served", bound: { maxAttempts: sentInputTokensBelow === undefined ? 2 : 1, tokenCeiling: 400, deadlineMs: 5_000 },
    contractHash: "contract:stop", providerRef: "vendor:ref", packet, ...(sentInputTokensBelow === undefined ? {} : { sentInputTokensBelow }),
    classifyContent: () => ({ parseStatus: "PARSE_FAILED", parseError: "not good" }) } as unknown as ProviderCallRequest);
};

/** Every kind of request the runner sends to an AI or a search company, by the code that makes it; `replies`: what the wire answers, in turn. */
const KINDS: Readonly<Record<string, Readonly<{ replies: readonly (() => Response)[]; ask(parts: Parts): Promise<unknown> }>>> = {
  "an AI call and its next try": { replies: [() => chat("bad"), () => chat("bad")], ask: (parts) => callOf(parts) },
  "the free count inside a call, then the call": { replies: [() => new Response(JSON.stringify({ input_tokens: 5 })), () => chat("bad")], ask: (parts) => callOf(parts, 10) },
  "a free count by itself, twice": { replies: [() => new Response(JSON.stringify({ input_tokens: 5 })), () => new Response(JSON.stringify({ input_tokens: 5 }))],
    ask: async ({ stop, send }) => {
      const count = stop.heldCount(createAnthropicTokenCounter({ endpoint: ANTHROPIC_MESSAGES_BASE_URL, model: "claude-haiku-5-5", fetchImplementation: send }), "BY_ITSELF")!;
      await count({ packet }); await count({ packet });
    } },
  "a look at an AI, and its resend a minute after a refusal that cost nothing": { replies: [() => { throw new PreviewUnbilledRefusal(); }, () => chat("OK")],
    ask: ({ stop, calls, send }) => {
      const leave = calls.enter();
      return observeClaimTimeTarget({ preview: true, target: TARGET, timeoutMs: 5_000, clock: () => new Date(), sleep: async () => undefined,
        ...stop.holdingFetch({ fetchImplementation: send }, leave) }).finally(leave);
    } },
  "a look for a company that was missing, twice": { replies: [() => chat("OK"), () => chat("OK")],
    ask: async ({ stop, send }) => { for (let at = 0; at < 2; at += 1) await stop.look(send, (through) => observeProviderTarget({ target: TARGET, timeoutMs: 5_000, clock: () => new Date(), fetchImplementation: through })); } },
  "a web search, twice": { replies: [() => new Response(JSON.stringify({ id: "s", results: [], server_time: null })), () => new Response(JSON.stringify({ id: "s", results: [], server_time: null }))],
    ask: async ({ stop, send }) => {
      const port = stop.countedSearches(createPerplexitySearchPort({ fetch: send, selectPages: (() => { throw new Error("no page"); }) as never }));
      await port.search(search("START")); await port.search(search("DIG"));
    } }
};

describe("nothing leaves the process once the stop was asked for", () => {
  for (const [kind, { replies, ask }] of Object.entries(KINDS)) {
    for (const askedAfter of [0, 1, null]) {
      it(`${kind}: ${askedAfter === null ? "both leave with no stop" : askedAfter === 0 ? "none leaves after a stop" : "the second does not leave after a stop during the first"}`, async () => {
        const { stop, calls } = stopOf();
        let sent = 0;
        const wire = (async () => {
          const reply = replies[sent]!;
          sent += 1;
          if (sent === askedAfter) stop.ask();
          await pause(5);
          return reply();
        }) as unknown as typeof fetch;
        let heard = false;
        if (askedAfter === 0) stop.ask();
        const asked = ask({ stop, calls, send: stop.heldFetch(wire) }).then(() => { heard = true; }, () => { heard = true; });
        if (askedAfter === null) await asked;
        else await pause(300);
        expect(sent).toBe(askedAfter ?? 2);
        // Held, it hears no failure, and nobody waits for it.
        expect([heard, calls.count()]).toEqual([askedAfter === null, 0]);
      });
    }
  }

  it("the runner has one last fetch, and every maker of a request gets that one", () => {
    const main = readFileSync(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gmu, "");
    expect(main).toContain("const previewFetch = askedStop.heldFetch(wireFetch);");
    // The bare fetch and the guarded one are named where that last fetch is made, and nowhere else.
    expect(main.match(/\bwireFetch\b/gu)).toHaveLength(2);
    expect(main.match(/(?<![.\w])fetch\b(?!:)/gu)).toHaveLength(3);
    expect(main).toContain('createRegisterOnlyFetch(fetch) : fetch;');
    expect(main).toMatch(/through\?: typeof fetch\)/u);
    expect(main.match(/heldCount\(targetTokenCounter\(/gu)).toHaveLength(2);
    expect(main.match(/targetTokenCounter\(/gu)).toHaveLength(2);
    expect(main).toContain("modelCalls, look: askedStop.look,");
  });
});
