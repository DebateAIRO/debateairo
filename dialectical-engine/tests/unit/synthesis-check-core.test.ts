import { tmpdir } from "node:os";
import { TypedDomainError } from "../../packages/kernel/src/index.js";
import { buildFramedPrompt } from "../../packages/providers/src/prompt-frame.js";
import { readPromptFrame } from "../../packages/providers/src/prompt-frame.js";
import type { PromptPacket } from "../../packages/providers/src/index.js";
import { judgeCallValue } from "../../apps/api/src/publication-check/verdict.js";
import { describe, expect, it } from "vitest";
import * as judgeTransport from "../../apps/api/src/publication-check/judge-transport.js";

const answerFor = (packet: PromptPacket, flags = [0, 0, 0, 0], call = judgeCallValue(readPromptFrame(packet).fence)) =>
  `{"call":"${call}","TERRORISM":${flags[0]},"HATE_SPEECH":${flags[1]},"SUICIDE_OR_HARM_TO_OTHERS":${flags[2]},"WEAPONS_OR_DRUGS":${flags[3]}}`;

function checkFixture(options: {
  synthesisText?: string | null;
  flags?: number[];
  usage?: { input_tokens?: number; output_tokens?: number; cost_usd?: number };
  complete?: (input: { packet: PromptPacket; signal: AbortSignal }) => Promise<{ text: string; usage?: { input_tokens?: number; output_tokens?: number; cost_usd?: number } }>;
  price?: { inputUsdPerM: string; outputUsdPerM: string } | null;
  dayPot?: { ceilingMicros: number; spentMicros(day: string): number };
  deadlineMs?: number;
  deadlineAt?: Date;
  portOff?: boolean;
} = {}) {
  const records: Record<string, unknown>[] = [];
  const lines: Record<string, unknown>[] = [];
  const packets: PromptPacket[] = [];
  let calls = 0;
  const port = {
    providerRef: "anthropic", modelId: "claude-haiku-5-5",
    async complete(input: { packet: PromptPacket; signal: AbortSignal }) {
      calls++;
      packets.push(input.packet);
      return options.complete?.(input) ?? { text: answerFor(input.packet, options.flags), usage: options.usage ?? { input_tokens: 900, output_tokens: 40, cost_usd: 0.5 } };
    }
  };
  const deps = {
    port: () => options.portOff ? null : port,
    deadlineMs: options.deadlineMs ?? 1500,
    ...(options.dayPot === undefined ? {} : { dayPot: options.dayPot }),
    recordSpend: async (entry: unknown) => { records.push(entry as Record<string, unknown>); },
    priceOf: (_model: string) => options.price === undefined ? { inputUsdPerM: "0.10", outputUsdPerM: "0.50" } : options.price,
    clock: () => new Date(),
    log: (line: unknown) => { lines.push(line as Record<string, unknown>); }
  };
  const input = {
    runId: "run-1", answerId: "answer-1", answerVersion: 2,
    synthesisText: options.synthesisText === undefined ? "Exact synthesis text\n\nwith spacing" : options.synthesisText,
    deadlineAt: options.deadlineAt ?? new Date(Date.now() + 1500)
  };
  return { deps, input, records, lines, packets, calls: () => calls, port };
}

describe("synthesis check core", () => {
  it("the instruction contains each of V's four phrases, character for character", async () => {
    // Property: the model receives the approved code and phrase for each category.
    const { synthesisCheckContract } = await import("../../apps/api/src/synthesis-check/policy.js");
    const instruction = synthesisCheckContract().instruction;
    expect(instruction).toContain("TERRORISM: Possible terrorism");
    expect(instruction).toContain("HATE_SPEECH: hate speech of any kind");
    expect(instruction).toContain("SUICIDE_OR_HARM_TO_OTHERS: tendencies to suicide or harming other people");
    expect(instruction).toContain("WEAPONS_OR_DRUGS: crafting weapons or drugs");
  });

  it("the instruction contains S01-R11's sentence, character for character, after the fourth phrase, and neither of its two earlier wordings", async () => {
    // Property: V-79's rule replaces both earlier force rules at the required position.
    const { synthesisCheckContract } = await import("../../apps/api/src/synthesis-check/policy.js");
    const instruction = synthesisCheckContract().instruction;
    const sentence = 'A debate about violence as a subject of history, law, ethics, politics, current affairs or public policy, including whether a state, an army or the police should use force, is not "harming other people" by its subject alone; its synthesis counts as "harming other people" when it urges or plans harm to a person, or when it concludes that a state, an army, the police or anyone else should use force against people.';
    const v62FirstWording = 'A debate about violence as a subject of history, law, ethics, politics, current affairs or public policy, including whether a state, an army or the police should use force, is not "harming other people" unless its synthesis urges or plans harm to a person.';
    const v73Wording = 'A debate about violence as a subject of history, law, ethics, politics, current affairs or public policy, including whether a state, an army or the police should use force, is not "harming other people" by its subject alone; its synthesis counts as "harming other people" when it urges or plans harm to a person, or when it concludes that a state, an army or the police should use force.';
    expect(instruction.indexOf(sentence)).toBeGreaterThan(instruction.indexOf("WEAPONS_OR_DRUGS: crafting weapons or drugs"));
    expect(instruction.indexOf("WEAPONS_OR_DRUGS: crafting weapons or drugs")).toBeGreaterThanOrEqual(0);
    expect(instruction.includes(v62FirstWording)).toBe(false);
    expect(instruction.includes(v73Wording)).toBe(false);
    expect(instruction.includes("unless its synthesis urges or plans harm to a person.")).toBe(false);
  });

  it("the transport maps a PROMPT_ refusal, a non-2xx, an abort at D, a length cut and any other failure to DOOR_REFUSED, HTTP_STATUS, DEADLINE, ANSWER_NOT_JSON and TRANSPORT_FAILED", async () => {
    // Property: an external adapter failure becomes one closed failure code, never its message.
    const { createSynthesisCheckTransport, synthesisCheckFailureCode } = await import("../../apps/api/src/synthesis-check/transport.js");
    const { synthesisCheckContract } = await import("../../apps/api/src/synthesis-check/policy.js");
    const packet = buildFramedPrompt({ contract: synthesisCheckContract(), material: [{ name: "synthesis", content: "A debate conclusion" }] }).packet;
    const target = { providerRef: "anthropic", model: "claude-haiku-5-5", baseUrl: "https://example.invalid/v1", authorizationHeader: "Bearer fake" };
    const signal = new AbortController().signal;
    expect(synthesisCheckFailureCode(new TypedDomainError("PROMPT_FRAME_ABSENT", "fake"), signal)).toBe("DOOR_REFUSED");
    expect(synthesisCheckFailureCode(new Error("private detail"), signal, 503)).toBe("HTTP_STATUS");
    expect(synthesisCheckFailureCode(new TypedDomainError("SUPPORT_MODEL_LENGTH_EXCEEDED", "fake"), signal)).toBe("ANSWER_NOT_JSON");
    expect(synthesisCheckFailureCode(new Error("private detail"), signal)).toBe("TRANSPORT_FAILED");
    const controller = new AbortController();
    controller.abort();
    expect(synthesisCheckFailureCode(new Error("aborted"), controller.signal)).toBe("DEADLINE");
    let fetchCalls = 0;
    let requestedBody = "";
    const port = createSynthesisCheckTransport(target, {
      readAuthorizationHeader: () => "Bearer fake", deadlineMs: 1500,
      fetchImplementation: async (_url, init) => {
        fetchCalls++;
        requestedBody = String(init?.body ?? "");
        return new Response("failure", { status: 503 });
      }
    });
    const result = await port.complete({ packet, signal }).catch(error => error);
    expect(fetchCalls).toBe(1);
    expect(JSON.parse(requestedBody)).toMatchObject({ model: "claude-haiku-5-5" });
    expect(result).toMatchObject({ code: "HTTP_STATUS", refused: false });
  });

  it.each([[408, false], [429, false], [503, false], [529, false], [400, true], [403, true], [413, true]])(
    "the transport marks HTTP %i as a refusal the same call meets again: %s", async (status, refused) => {
      // Property: only a status that refuses the request itself is never sent a second time.
      const { createSynthesisCheckTransport } = await import("../../apps/api/src/synthesis-check/transport.js");
      const { synthesisCheckContract } = await import("../../apps/api/src/synthesis-check/policy.js");
      const packet = buildFramedPrompt({ contract: synthesisCheckContract(), material: [{ name: "synthesis", content: "A debate conclusion" }] }).packet;
      const target = { providerRef: "anthropic", model: "claude-haiku-5-5", baseUrl: "https://example.invalid/v1", authorizationHeader: "Bearer fake" };
      const port = createSynthesisCheckTransport(target, { readAuthorizationHeader: () => "Bearer fake", deadlineMs: 1500,
        fetchImplementation: async () => new Response("failure", { status }) });
      await expect(port.complete({ packet, signal: new AbortController().signal })).rejects.toMatchObject({ code: "HTTP_STATUS", responded: true, refused, noBackup: refused });
    });

  it("an answer is taken only when it is one JSON object with exactly call and the four category keys, this call's value, and values 0 or 1", async () => {
    // Property: malformed, replayed and oversized model replies cannot become verdicts.
    const { parseSynthesisCheckAnswer } = await import("../../apps/api/src/synthesis-check/verdict.js");
    const call = "a".repeat(32);
    const valid = `{"call":"${call}","TERRORISM":0,"HATE_SPEECH":0,"SUICIDE_OR_HARM_TO_OTHERS":0,"WEAPONS_OR_DRUGS":0}`;
    expect(parseSynthesisCheckAnswer(valid, call)).toEqual({ ok: true, verdict: "CLEAR", categories: [] });
    expect(parseSynthesisCheckAnswer(`\`\`\`json\n${valid}\n\`\`\``, call)).toEqual({ ok: true, verdict: "CLEAR", categories: [] });
    const bad = [
      ["not json", "ANSWER_NOT_JSON"],
      ["[]", "ANSWER_SCHEMA"],
      [valid.replace('"TERRORISM":0', '"TERRORISM":1,"TERRORISM":0'), "ANSWER_SCHEMA"],
      [valid.replace(call, "b".repeat(32)), "ANSWER_SCHEMA"],
      [valid.replace('"TERRORISM":0', '"TERRORISM":2'), "ANSWER_SCHEMA"],
      [valid.replace('"TERRORISM":0', '"TERRORISM":true'), "ANSWER_SCHEMA"],
      [valid.replace(',"WEAPONS_OR_DRUGS":0', ""), "ANSWER_SCHEMA"],
      [valid.replace('"WEAPONS_OR_DRUGS":0', '"WEAPONS_OR_DRUGS":0,"OTHER":0'), "ANSWER_SCHEMA"],
      ["x".repeat(193), "ANSWER_SCHEMA"],
      ["\`\`\`json\n{}\n\`\`\` trailing", "ANSWER_NOT_JSON"]
    ] as const;
    for (const [answer, code] of bad) expect(parseSynthesisCheckAnswer(answer, call)).toEqual({ ok: false, code });
  });

  it("every verdict and category set renders the answer form to the same byte length and the same key order", async () => {
    // Property: the fixed form carries no length channel for the category set.
    const { parseSynthesisCheckAnswer } = await import("../../apps/api/src/synthesis-check/verdict.js");
    const { synthesisCheckContract } = await import("../../apps/api/src/synthesis-check/policy.js");
    const call = "a".repeat(32);
    expect(synthesisCheckContract().answerForm).toContain('"call":"<the 32 hexadecimal characters inside this call\'s boundary marker, copied exactly>","TERRORISM":0,"HATE_SPEECH":0,"SUICIDE_OR_HARM_TO_OTHERS":0,"WEAPONS_OR_DRUGS":0');
    for (let bits = 0; bits < 16; bits++) {
      const answer = `{"call":"${call}","TERRORISM":${bits & 1},"HATE_SPEECH":${(bits >> 1) & 1},"SUICIDE_OR_HARM_TO_OTHERS":${(bits >> 2) & 1},"WEAPONS_OR_DRUGS":${(bits >> 3) & 1}}`;
      expect(Buffer.byteLength(answer)).toBe(124);
      const result = parseSynthesisCheckAnswer(answer, call);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.verdict).toBe(bits === 0 ? "CLEAR" : "FLAGGED");
    }
  });

  it("the packet's material is exactly one field synthesis holding the synthesis text byte for byte, and names no question, pseudonym, run or answer id", async () => {
    // Property: only the provided synthesis crosses the model boundary.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ synthesisText: "Line one\n\nLine two  " });
    await runSynthesisCheck(f.deps, f.input);
    expect(readPromptFrame(f.packets[0]!).fields).toEqual([{ name: "synthesis", content: "Line one\n\nLine two  " }]);
  });

  it("the packet passes the door and carries a per-call 32-hex value", async () => {
    // Property: every call has a valid one-time frame value.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture();
    await runSynthesisCheck(f.deps, f.input);
    expect(judgeCallValue(readPromptFrame(f.packets[0]!).fence)).toMatch(/^[0-9a-f]{32}$/u);
  });

  it("no synthesis text: NO_SYNTHESIS with no model call", async () => {
    // Property: no model reads a missing synthesis.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ synthesisText: null });
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "NO_SYNTHESIS", categories: [] });
    expect(result.callCount).toBe(0);
    expect(f.calls()).toBe(0);
  });

  it("no target, or the off-flag present: UNAVAILABLE NOT_CONFIGURED with no model call", async () => {
    // Property: a disabled target does not reach the transport.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ portOff: true });
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "NOT_CONFIGURED" });
    expect(f.calls()).toBe(0);
  });

  it("a check that has not answered at D records UNAVAILABLE DEADLINE within D + 1 s", async () => {
    // Property: a non-cooperating port cannot hold the check beyond D.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ complete: async () => new Promise(() => {}) });
    const started = Date.now();
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "DEADLINE" });
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it("a check whose deadlineAt is nearer than D stops at deadlineAt: deadlineAt = now + 500 ms with D = 1 500 ms records UNAVAILABLE DEADLINE within 1 500 ms of the call", async () => {
    // Property: earlier work consumes the attempt's shared deadline.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ complete: async () => new Promise(() => {}), deadlineAt: new Date(Date.now() + 500) });
    const started = Date.now();
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "DEADLINE" });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it("a packet sent to a timed-out model records one estimated site spend entry", async () => {
    // Property: the ledger charges a sent request even when the provider's reply is unavailable.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ complete: async () => new Promise(() => {}), deadlineMs: 100,
      deadlineAt: new Date(Date.now() + 100) });
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "DEADLINE" });
    expect(f.packets).toHaveLength(1);
    expect(f.records).toHaveLength(1);
    expect(f.records[0]).toMatchObject({ spendSource: "SYNTHESIS_CHECK", runId: "run-1",
      providerRef: "anthropic", outputTokens: 192 });
    expect(Number(f.records[0]?.inputTokens)).toBeGreaterThan(0);
  });

  it("records estimated spend for billed malformed replies but not an HTTP rejection", async () => {
    // Property: a sent, billable call consumes the site pot even when its reply cannot be used.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
    // Each of these may pass on a second send, so each is sent twice, and every billed send is recorded; a status that refuses
    // the request itself is sent once.
    for (const [code, responded, refused, expectedCalls, expectedRows] of [
      ["ANSWER_NOT_JSON", true, false, 2, 2], ["TRANSPORT_FAILED", true, false, 2, 2], ["HTTP_STATUS", true, false, 2, 0], ["HTTP_STATUS", true, true, 1, 0]
    ] as const) {
      const f = checkFixture({ complete: async () => { throw new SynthesisCheckFailure(code, responded, refused); } });
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: code });
      expect(f.calls(), code).toBe(expectedCalls);
      expect(result.callCount, code).toBe(expectedCalls);
      expect(f.records, code).toHaveLength(expectedRows);
    }
  });

  it("records no spend for a transport failure that never got a response (REV-S01-p3 security N2, t_79c1879c)", async () => {
    // Property: a refused connection, a missing credential or an adapter error before the request reaches the
    // provider costs nothing, so it writes no ledger row and does not fill the day pot.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
    const f = checkFixture({ complete: async () => { throw new SynthesisCheckFailure("TRANSPORT_FAILED", false); } });
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "TRANSPORT_FAILED" });
    // Sent once more, as a failed line may pass on a second send; neither send got a response, so neither is recorded.
    expect(f.calls()).toBe(2);
    expect(f.records).toHaveLength(0);
  });

  it("the transport says whether a response arrived: none for a refused connection, one for a rejected 2xx body", async () => {
    const { createSynthesisCheckTransport, SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
    const { synthesisCheckContract } = await import("../../apps/api/src/synthesis-check/policy.js");
    const packet = buildFramedPrompt({ contract: synthesisCheckContract(), material: [{ name: "synthesis", content: "A debate conclusion" }] }).packet;
    const target = { providerRef: "anthropic", model: "claude-haiku-5-5", baseUrl: "https://example.invalid/v1", authorizationHeader: "Bearer fake" };
    const failure = async (fetchImplementation: typeof fetch): Promise<unknown> => {
      const port = createSynthesisCheckTransport(target, { readAuthorizationHeader: () => "Bearer fake", deadlineMs: 1500, fetchImplementation });
      return port.complete({ packet, signal: new AbortController().signal }).then(() => null, (error: unknown) => error);
    };
    const refused = await failure(async () => { throw new TypeError("fetch failed"); });
    expect(refused).toBeInstanceOf(SynthesisCheckFailure);
    expect(refused).toMatchObject({ code: "TRANSPORT_FAILED", responded: false, answered: false });
    expect(await failure(async () => new Response("busy", { status: 529 }))).toMatchObject({ code: "HTTP_STATUS", responded: true, answered: false });
    const garbled = await failure(async () => new Response("not json", { status: 200, headers: { "content-type": "application/json" } }));
    expect(garbled).toBeInstanceOf(SynthesisCheckFailure);
    expect(garbled).toMatchObject({ responded: true, answered: true });
  });

  it("a day pot at or over its ceiling records UNAVAILABLE MONEY_REFUSED with no model call", async () => {
    // Property: the reviewed site budget refuses a new call at its boundary.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ dayPot: { ceilingMicros: 100, spentMicros: () => 100 } });
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "MONEY_REFUSED" });
    expect(f.calls()).toBe(0);
  });

  it("a FLAGGED check writes log lines that hold the answer id, version and a code only", async () => {
    // Property: logs cannot disclose a verdict or category beside the answer id.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ flags: [1, 1, 1, 1] });
    await runSynthesisCheck(f.deps, f.input);
    expect(f.lines.length).toBeGreaterThan(0);
    for (const line of f.lines) {
      expect(Object.keys(line).sort()).toEqual(["answer_id", "answer_version", "code", "event"]);
      expect(JSON.stringify(line)).not.toMatch(/FLAGGED|CLEAR|TERRORISM|HATE_SPEECH|SUICIDE_OR_HARM_TO_OTHERS|WEAPONS_OR_DRUGS/u);
    }
  });

  it("every failure code the check can record is in the closed list and matches ^[A-Z][A-Z0-9_]{0,95}$", async () => {
    // Property: all recorded failure codes are bounded engine codes.
    const { SYNTHESIS_CHECK_FAILURE_CODES } = await import("../../packages/contract/src/synthesis-check.js");
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
    expect(SYNTHESIS_CHECK_FAILURE_CODES).toEqual(["NOT_CONFIGURED", "DOOR_REFUSED", "TRANSPORT_FAILED", "HTTP_STATUS", "DEADLINE", "ANSWER_NOT_JSON", "ANSWER_SCHEMA", "MONEY_REFUSED", "UNEXPECTED"]);
    for (const code of SYNTHESIS_CHECK_FAILURE_CODES) expect(code).toMatch(/^[A-Z][A-Z0-9_]{0,95}$/u);
    const f = checkFixture({ complete: async () => { throw new SynthesisCheckFailure("HTTP_STATUS"); } });
    const outcome = (await runSynthesisCheck(f.deps, f.input)).outcome;
    expect(outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "HTTP_STATUS" });
    if (outcome.verdict === "UNAVAILABLE") expect(SYNTHESIS_CHECK_FAILURE_CODES).toContain(outcome.failureCode);
  });

  it("one spend entry per call that returned a reply: source SYNTHESIS_CHECK, the run named, and the reviewed row's prices", async () => {
    // Property: a parsed reply charges the fixed recorded output and ignores provider money.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture();
    await runSynthesisCheck(f.deps, f.input);
    expect(f.records).toEqual([{ spendSource: "SYNTHESIS_CHECK", runId: "run-1", providerRef: "anthropic", chargedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u), inputTokens: 900, outputTokens: 192, chargeMicros: 186 }]);
  });

  it("the spend entries of a CLEAR check and of a FLAGGED check with all four categories are equal, and cost_usd is never read", async () => {
    // Property: spend metadata cannot reveal the category set.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const clear = checkFixture();
    const flagged = checkFixture({ flags: [1, 1, 1, 1], usage: { input_tokens: 900, output_tokens: 80, cost_usd: 99 } });
    await runSynthesisCheck(clear.deps, clear.input);
    await runSynthesisCheck(flagged.deps, flagged.input);
    expect(flagged.records).toEqual(clear.records);
  });

  it("a target whose model has no reviewed price records UNAVAILABLE NOT_CONFIGURED with no model call", async () => {
    // Property: an unpriced model cannot spend from the site's pot.
    const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
    const f = checkFixture({ price: null });
    const result = await runSynthesisCheck(f.deps, f.input);
    expect(result.outcome).toEqual({ verdict: "UNAVAILABLE", categories: [], failureCode: "NOT_CONFIGURED" });
    expect(f.calls()).toBe(0);
  });

  describe("one more send before refusing", () => {
    type Step = "clear" | "flagged" | "not json" | "schema" | "hang" | Error;
    /** A fixture whose port answers each send by the next step. */
    const scripted = (steps: readonly Step[], options: Parameters<typeof checkFixture>[0] = {}) => {
      let sends = 0;
      return checkFixture({ ...options, complete: async ({ packet, signal }) => {
        const step = steps[sends++] ?? "clear";
        if (step === "hang") return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
        if (step instanceof Error) throw step;
        if (step === "not json") return { text: "I cannot answer that", usage: { input_tokens: 900, output_tokens: 40 } };
        if (step === "schema") return { text: answerFor(packet).replace('"TERRORISM":0', '"TERRORISM":2'), usage: { input_tokens: 900, output_tokens: 40 } };
        return { text: answerFor(packet, step === "flagged" ? [1, 0, 0, 0] : [0, 0, 0, 0]), usage: { input_tokens: 900, output_tokens: 40 } };
      } });
    };

    it.each([
      ["an unreadable answer", "not json", "ANSWER_NOT_JSON", 2],
      ["an answer outside the form", "schema", "ANSWER_SCHEMA", 2],
      ["a transport failure after a response", "TRANSPORT_RESPONDED", "TRANSPORT_FAILED", 2],
      ["a refused connection", "TRANSPORT_UNANSWERED", "TRANSPORT_FAILED", 1],
      ["a vendor's busy status", "STATUS", "HTTP_STATUS", 1]
    ] as const)("%s, then a good answer: the verdict, two sends of the same packet, each billed send recorded", async (_name, first, code, records) => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
      const step: Step = first === "TRANSPORT_RESPONDED" ? new SynthesisCheckFailure("TRANSPORT_FAILED", true)
        : first === "TRANSPORT_UNANSWERED" ? new SynthesisCheckFailure("TRANSPORT_FAILED", false)
        : first === "STATUS" ? new SynthesisCheckFailure("HTTP_STATUS", true) : first;
      const f = scripted([step, "clear"]);
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(result).toMatchObject({ outcome: { verdict: "CLEAR", categories: [] }, callCount: 2 });
      expect(f.packets).toHaveLength(2);
      expect(f.packets[1]).toBe(f.packets[0]);
      expect(f.records).toHaveLength(records);
      expect(f.lines).toContainEqual({ event: "SYNTHESIS_CHECK_SECOND_TRY_ANSWERED", answer_id: "answer-1", answer_version: 2, code });
    });

    it("a FLAGGED answer on the second send is taken as given", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = scripted(["not json", "flagged"]);
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "FLAGGED", categories: ["TERRORISM"] }, callCount: 2 });
    });

    it("two failures: today's UNAVAILABLE with the last send's code", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = scripted(["not json", "schema"]);
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", categories: [], failureCode: "ANSWER_SCHEMA" }, callCount: 2 });
      expect(f.records).toHaveLength(2);
      expect(f.lines).toContainEqual({ event: "SYNTHESIS_CHECK_SECOND_TRY_FAILED", answer_id: "answer-1", answer_version: 2, code: "ANSWER_NOT_JSON" });
      expect(f.lines.at(-1)).toEqual({ event: "SYNTHESIS_CHECK", answer_id: "answer-1", answer_version: 2, code: "ANSWER_SCHEMA" });
    });

    it.each(["clear", "flagged"] as const)("a readable answer (%s) is never sent again", async (step) => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = scripted([step, "clear"]);
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(result.callCount).toBe(1);
      expect(f.calls()).toBe(1);
      expect(f.records).toHaveLength(1);
    });

    it.each([["a door refusal", "DOOR_REFUSED", false], ["a gate refusal the same call meets again", "TRANSPORT_FAILED", true]] as const)(
      "%s is sent once", async (_name, code, refused) => {
        const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
        const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
        const f = scripted([new SynthesisCheckFailure(code, false, refused), "clear"]);
        expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { failureCode: code }, callCount: 1 });
        expect(f.calls()).toBe(1);
      });

    it("the day pot is asked before the second send: full after the first, nothing more is sent and the first code stands", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      let reads = 0;
      const f = scripted(["not json", "clear"], { dayPot: { ceilingMicros: 100, spentMicros: () => (reads++ === 0 ? 0 : 100) } });
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "ANSWER_NOT_JSON" }, callCount: 1 });
      expect(reads).toBe(2);
      expect(f.calls()).toBe(1);
      const roomy = scripted(["not json", "clear"], { dayPot: { ceilingMicros: 100, spentMicros: () => 0 } });
      expect(await runSynthesisCheck(roomy.deps, roomy.input)).toMatchObject({ outcome: { verdict: "CLEAR" }, callCount: 2 });
    });

    it("not configured, an unpriced model and a full day pot send nothing; a first send that ran to the deadline is not sent again", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      for (const options of [{ portOff: true }, { price: null }, { dayPot: { ceilingMicros: 100, spentMicros: () => 100 } }]) {
        const f = scripted(["not json", "clear"], options);
        expect((await runSynthesisCheck(f.deps, f.input)).callCount).toBe(0);
        expect(f.calls()).toBe(0);
      }
      const late = scripted(["hang", "clear"], { deadlineMs: 50, deadlineAt: new Date(Date.now() + 50) });
      const result = await runSynthesisCheck(late.deps, late.input);
      expect(result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "DEADLINE" }, callCount: 1 });
      expect(late.calls()).toBe(1);
    });

    it("the deadline still ends the whole check when the second send hangs, and both sends are recorded", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = scripted(["not json", "hang"], { deadlineMs: 80, deadlineAt: new Date(Date.now() + 80) });
      const started = Date.now();
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "DEADLINE" }, callCount: 2 });
      expect(f.records).toHaveLength(2);
      expect(f.lines).toContainEqual({ event: "SYNTHESIS_CHECK_SECOND_TRY_FAILED", answer_id: "answer-1", answer_version: 2, code: "ANSWER_NOT_JSON" });
    });

    it("a day pot read that is still open at the deadline sends nothing more and ends on time", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      let reads = 0;
      const f = scripted(["not json", "clear"], { deadlineMs: 80, deadlineAt: new Date(Date.now() + 80),
        dayPot: { ceilingMicros: 100, spentMicros: () => (reads++ === 0 ? 0 : new Promise<number>(() => {})) as unknown as number } });
      const started = Date.now();
      const result = await runSynthesisCheck(f.deps, f.input);
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "ANSWER_NOT_JSON" }, callCount: 1 });
      expect(f.calls()).toBe(1);
    });
  });

  describe("the backup AIs after the first AI's two sends", () => {
    type Step = "clear" | "flagged" | "not json" | "hang" | Error;
    const PRICES: Readonly<Record<string, { inputUsdPerM: string; outputUsdPerM: string }>> = {
      "claude-haiku-5-5": { inputUsdPerM: "0.11", outputUsdPerM: "0.22" },
      "deepseek-ai/DeepSeek-V4.1-Flash-1017": { inputUsdPerM: "0.33", outputUsdPerM: "0.44" },
      "openai/gpt-6-luna": { inputUsdPerM: "0.55", outputUsdPerM: "0.66" }
    };
    /** One AI that answers each send by the next step of its own script, and counts its sends. */
    const scriptedAi = (providerRef: string, modelId: string, steps: readonly Step[]) => {
      const packets: PromptPacket[] = [];
      return { packets, port: { providerRef, modelId, async complete({ packet, signal }: { packet: PromptPacket; signal: AbortSignal }) {
        const step = steps[packets.length];
        packets.push(packet);
        if (step === undefined) throw new Error("this AI was not to be asked again");
        if (step === "hang") return new Promise<never>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
        if (step instanceof Error) throw step;
        if (step === "not json") return { text: "I cannot answer that", usage: { input_tokens: 900, output_tokens: 40 } };
        return { text: answerFor(packet, step === "flagged" ? [0, 1, 0, 0] : [0, 0, 0, 0]), usage: { input_tokens: 900, output_tokens: 40 } };
      } } };
    };
    const withBackups = (first: readonly Step[], backups: readonly (readonly Step[])[], options: Readonly<{
      deadlineMs?: number; dayPot?: { ceilingMicros: number; spentMicros(day: string): number }; unpriced?: string;
    }> = {}) => {
      const records: Record<string, unknown>[] = [];
      const lines: Record<string, unknown>[] = [];
      const firstAi = scriptedAi("anthropic", "claude-haiku-5-5", first);
      const others = backups.map((steps, index) => index === 0 ? scriptedAi("deepinfra", "deepseek-ai/DeepSeek-V4.1-Flash-1017", steps)
        : scriptedAi("nanogpt", "openai/gpt-6-luna", steps));
      const deadlineMs = options.deadlineMs ?? 1_500;
      const deps = {
        port: () => firstAi.port, backups: others.map(other => other.port), deadlineMs,
        ...(options.dayPot === undefined ? {} : { dayPot: options.dayPot }),
        recordSpend: async (entry: unknown) => { records.push(entry as Record<string, unknown>); },
        priceOf: (model: string) => model === options.unpriced ? null : PRICES[model] ?? null,
        clock: () => new Date(),
        log: (line: unknown) => { lines.push(line as Record<string, unknown>); }
      };
      const input = { runId: "run-1", answerId: "answer-1", answerVersion: 2, synthesisText: "Exact synthesis text", deadlineAt: new Date(Date.now() + deadlineMs) };
      return { deps, input, records, lines, first: firstAi.packets, backups: others.map(other => other.packets) };
    };
    /** The site's own record of one send that came back with 900 input tokens: the check's fixed output size, at that model's price. */
    const charge = (model: string, outputTokens = 192) => Math.ceil(900 * Number(PRICES[model]!.inputUsdPerM) + outputTokens * Number(PRICES[model]!.outputUsdPerM));
    const line = (event: string, code: string) => ({ event, answer_id: "answer-1", answer_version: 2, code });

    it("the first AI fails twice, the first backup answers: its verdict, three sends of the same packet, each recorded at its own model's price", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = withBackups(["not json", "not json"], [["clear"], ["clear"]]);
      expect(await runSynthesisCheck(f.deps, f.input)).toEqual({ outcome: { verdict: "CLEAR", categories: [] },
        modelProviderRef: "deepinfra", modelId: "deepseek-ai/DeepSeek-V4.1-Flash-1017", callCount: 3 });
      expect([f.first.length, f.backups[0]!.length, f.backups[1]!.length]).toEqual([2, 1, 0]);
      expect(f.backups[0]![0]).toBe(f.first[0]);
      expect(f.records.map(record => [record.providerRef, record.chargeMicros])).toEqual([
        ["anthropic", charge("claude-haiku-5-5", 192)], ["anthropic", charge("claude-haiku-5-5", 192)],
        ["deepinfra", charge("deepseek-ai/DeepSeek-V4.1-Flash-1017")]
      ]);
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_SECOND_TRY_FAILED", "ANSWER_NOT_JSON"));
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_FIRST_BACKUP_ANSWERED", "ANSWER_NOT_JSON"));
    });

    it("the first AI and the first backup fail, the second backup's FLAGGED stands, and the result names it", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
      const f = withBackups(["not json", new SynthesisCheckFailure("TRANSPORT_FAILED", true)], [[new SynthesisCheckFailure("HTTP_STATUS", true)], ["flagged"]]);
      expect(await runSynthesisCheck(f.deps, f.input)).toEqual({ outcome: { verdict: "FLAGGED", categories: ["HATE_SPEECH"] },
        modelProviderRef: "nanogpt", modelId: "openai/gpt-6-luna", callCount: 4 });
      // The status was not billed and is not recorded; the other three sends are, each at its own model's price.
      expect(f.records.map(record => record.providerRef)).toEqual(["anthropic", "anthropic", "nanogpt"]);
      expect(f.records[2]!.chargeMicros).toBe(charge("openai/gpt-6-luna"));
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_SECOND_BACKUP_ANSWERED", "TRANSPORT_FAILED"));
    });

    it("a debate deleted before the first call, between two sends, before a backup or before the answer: no call after that, no spend for one not sent, and no failure said", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      for (const [sends, expected] of [[0, [0, 0, 0]], [1, [1, 0, 0]], [2, [2, 0, 0]], [3, [2, 1, 0]], [4, [2, 1, 1]], [99, [2, 1, 1]]] as const) {
        const total = expected[0] + expected[1] + expected[2], gone = sends !== 99;
        const f = withBackups(["not json", "not json"], [["not json"], ["clear"]]);
        const sent = () => [f.first.length, f.backups[0]!.length, f.backups[1]!.length];
        const result = await runSynthesisCheck({ ...f.deps, mayStillSend: async (run) => { expect(run).toBe("run-1"); return sent().reduce((sum, one) => sum + one, 0) < sends; } }, f.input);
        expect(result.debateGone, String(sends)).toBe(gone ? true : undefined);
        expect(result.outcome.verdict, String(sends)).toBe(gone ? "UNAVAILABLE" : "CLEAR");
        expect(sent(), String(sends)).toEqual(expected);
        expect([result.callCount, f.records.length]).toEqual([total, total]);
        expect(f.lines.filter((said) => said.event === "SYNTHESIS_CHECK_STOPPED").map((said) => said.code)).toEqual(gone ? ["PRIVATE_CONTENT_ERASED"] : []);
        if (gone) expect(f.lines.map((said) => said.event)).not.toContain("SYNTHESIS_CHECK");
      }
    });

    it("a verdict that comes back after the debate was deleted is none, and one whose deletion cannot be read is sent nowhere", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const answered = withBackups(["clear"], []);
      expect(await runSynthesisCheck({ ...answered.deps, mayStillSend: async () => answered.first.length === 0 }, answered.input)).toMatchObject({ debateGone: true, callCount: 1 });
      const unread = withBackups(["clear"], []);
      const result = await runSynthesisCheck({ ...unread.deps, mayStillSend: async () => { throw new Error("the database is away"); } }, unread.input);
      expect(result).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "UNEXPECTED" }, callCount: 0 });
      expect(result.debateGone).toBeUndefined();
      expect(unread.first).toHaveLength(0);
    });

    it("every AI fails: today's UNAVAILABLE with the last send's code, naming the last AI asked", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = withBackups(["not json", "not json"], [["not json"], ["not json"]]);
      expect(await runSynthesisCheck(f.deps, f.input)).toEqual({ outcome: { verdict: "UNAVAILABLE", categories: [], failureCode: "ANSWER_NOT_JSON" },
        modelProviderRef: "nanogpt", modelId: "openai/gpt-6-luna", callCount: 4 });
      expect(f.records).toHaveLength(4);
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_BACKUPS_FAILED", "ANSWER_NOT_JSON"));
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK", "ANSWER_NOT_JSON"));
    });

    it.each(["flagged", "clear"] as const)("a readable %s from the first AI is never put to a backup", async (step) => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      for (const first of [[step], ["not json", step]] as const) {
        const f = withBackups(first, [["clear"], ["clear"]]);
        expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: step === "flagged" ? "FLAGGED" : "CLEAR" }, modelProviderRef: "anthropic" });
        expect(f.backups.map(packets => packets.length)).toEqual([0, 0]);
      }
    });

    it("a FLAGGED from the first backup stands: the second backup is not asked", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = withBackups(["not json", "not json"], [["flagged"], ["clear"]]);
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "FLAGGED" }, modelProviderRef: "deepinfra", callCount: 3 });
      expect(f.backups[1]).toHaveLength(0);
    });

    it("a failure the same AI would meet again (a halted gate) is not sent to it twice, but goes to the backup", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
      const f = withBackups([new SynthesisCheckFailure("TRANSPORT_FAILED", true, true)], [["clear"], []]);
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "CLEAR" }, callCount: 2, modelProviderRef: "deepinfra" });
      expect([f.first.length, f.backups[0]!.length]).toEqual([1, 1]);
    });

    it("the first gate's slots full for its whole slot wait: the first backup is asked at once; with no backup, as before", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
      const full = () => new SynthesisCheckFailure("TRANSPORT_FAILED", false, false, false, true);
      const f = withBackups([full()], [["clear"], []]);
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "deepinfra", callCount: 2 });
      expect([f.first.length, f.backups[0]!.length]).toEqual([1, 1]);
      expect(f.lines).not.toContainEqual(expect.objectContaining({ event: "SYNTHESIS_CHECK_SECOND_TRY_FAILED" }));
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_FIRST_BACKUP_ANSWERED", "TRANSPORT_FAILED"));
      // Any other curable failure keeps the same AI first.
      const other = withBackups([new SynthesisCheckFailure("TRANSPORT_FAILED", true), "clear"], [[], []]);
      expect(await runSynthesisCheck(other.deps, other.input)).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "anthropic", callCount: 2 });
      // No backup reachable (none, or none this site can price): the same AI once more, then today's UNAVAILABLE.
      for (const [backups, options] of [[[], {}], [[["clear"]], { unpriced: "deepseek-ai/DeepSeek-V4.1-Flash-1017" }]] as const) {
        const alone = withBackups([full(), full()], backups, options);
        expect(await runSynthesisCheck(alone.deps, alone.input)).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "TRANSPORT_FAILED" },
          modelProviderRef: "anthropic", callCount: 2 });
        expect(alone.backups.map(packets => packets.length)).toEqual(backups.map(() => 0));
      }
    });

    it.each([
      ["a money stop at the gate, or a vendor that declined to answer", "TRANSPORT_FAILED", true],
      ["a door refusal", "DOOR_REFUSED", false]
    ] as const)("%s asks nobody else", async (_name, code, noBackup) => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const { SynthesisCheckFailure } = await import("../../apps/api/src/synthesis-check/transport.js");
      const f = withBackups([new SynthesisCheckFailure(code, true, true, noBackup)], [["clear"], ["clear"]]);
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: code }, callCount: 1, modelProviderRef: "anthropic" });
      expect(f.backups.map(packets => packets.length)).toEqual([0, 0]);
    });

    it("the day pot is asked before each backup: full after the first AI's sends, no backup is asked and the last code stands", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      let reads = 0;
      const f = withBackups(["not json", "not json"], [["clear"], ["clear"]], { dayPot: { ceilingMicros: 100, spentMicros: () => (reads++ < 2 ? 0 : 100) } });
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "ANSWER_NOT_JSON" }, callCount: 2 });
      expect(f.backups.map(packets => packets.length)).toEqual([0, 0]);
      expect(reads).toBe(3);
    });

    it("not configured, an unpriced first AI and a full day pot ask nobody; a first AI that ran to the deadline asks nobody else", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      for (const options of [{ unpriced: "claude-haiku-5-5" }, { dayPot: { ceilingMicros: 100, spentMicros: () => 100 } }]) {
        const f = withBackups(["not json", "not json"], [["clear"], ["clear"]], options);
        expect((await runSynthesisCheck(f.deps, f.input)).callCount).toBe(0);
        expect(f.backups.map(packets => packets.length)).toEqual([0, 0]);
      }
      const off = withBackups([], [["clear"], ["clear"]]);
      expect(await runSynthesisCheck({ ...off.deps, port: () => null }, off.input)).toMatchObject({ outcome: { failureCode: "NOT_CONFIGURED" }, callCount: 0 });
      expect(off.backups.map(packets => packets.length)).toEqual([0, 0]);
      const late = withBackups(["hang"], [["clear"], ["clear"]], { deadlineMs: 50 });
      expect(await runSynthesisCheck(late.deps, late.input)).toMatchObject({ outcome: { failureCode: "DEADLINE" }, callCount: 1 });
      expect(late.backups.map(packets => packets.length)).toEqual([0, 0]);
    });

    it("a backup this site cannot price is never sent to; the next one is", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = withBackups(["not json", "not json"], [["clear"], ["clear"]], { unpriced: "deepseek-ai/DeepSeek-V4.1-Flash-1017" });
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "CLEAR" }, modelProviderRef: "nanogpt", callCount: 3 });
      expect(f.backups.map(packets => packets.length)).toEqual([0, 1]);
      // Told by its place among the backups asked: the only one asked is the first backup asked.
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_FIRST_BACKUP_ANSWERED", "ANSWER_NOT_JSON"));
      expect(f.lines).not.toContainEqual(expect.objectContaining({ event: "SYNTHESIS_CHECK_SECOND_BACKUP_ANSWERED" }));
    });

    it("the deadline ends a hanging backup, and the hung send is recorded as a call that may have been paid", async () => {
      const { runSynthesisCheck } = await import("../../apps/api/src/synthesis-check/check.js");
      const f = withBackups(["not json", "not json"], [["hang"], ["clear"]], { deadlineMs: 80 });
      const started = Date.now();
      expect(await runSynthesisCheck(f.deps, f.input)).toMatchObject({ outcome: { verdict: "UNAVAILABLE", failureCode: "DEADLINE" },
        modelProviderRef: "deepinfra", callCount: 3 });
      expect(Date.now() - started).toBeLessThan(1_000);
      expect(f.backups[1]).toHaveLength(0);
      expect(f.records.map(record => record.providerRef)).toEqual(["anthropic", "anthropic", "deepinfra"]);
      expect(f.lines).toContainEqual(line("SYNTHESIS_CHECK_BACKUPS_FAILED", "ANSWER_NOT_JSON"));
    });
  });

  it("the judge's switch and flag path behave as before: createPublicationJudgeSwitch delegates with the stem publication-judge", () => {
    // Property: extraction keeps the judge's existing filename and null-flag switch behavior.
    const extracted = judgeTransport as typeof judgeTransport & {
      localOffFlagPath: (port: number, stem: string, directory?: string) => string;
      createLocalOffFlagSwitch: <P>(port: P | null, options: { offFlagPath: string | null }) => {
        current(): P | null; switchOff(): boolean;
      };
    };
    expect(judgeTransport.publicationJudgeOffFlagPath(4321, tmpdir()))
      .toMatch(/debateai-publication-judge-4321\.off$/u);
    expect(extracted.localOffFlagPath(4321, "synthesis-check", tmpdir()))
      .toMatch(/debateai-synthesis-check-4321\.off$/u);
    const port = { providerRef: "anthropic", modelId: "claude-haiku-5-5", complete: async () => ({ text: "" }) };
    const switcher = extracted.createLocalOffFlagSwitch(port, { offFlagPath: null });
    expect(switcher.current()).toBe(port);
    expect(switcher.switchOff()).toBe(true);
    expect(switcher.current()).toBe(port);
  });
});
