// The trial of the two AI checks (tools/check-trial) sends the judge, byte for byte, the packets the API's own checks build for
// the same text: for every case, the publication check of a debate whose question is that text, and the question check of an
// ask whose text will be public and of every other ask, in the trial's order. It also gives each check the time limit and the
// calls at once the API's own functions give it. The one-time values in each frame come from node:crypto's randomBytes, so
// here they are made the same on both sides by counting; nothing else is stood in for on the API's side. No model is called.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { createPreviewRemainingRpcPort, PREVIEW_GATE_SLOT_WAIT_MS } from "../../packages/providers/src/index.js";
import { CASES, REPEATS } from "../../acceptance/question-check-personal-details-cases.js";
import { createPublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import {
  contentCheckBackgroundDeadlineMs, contentCheckCallsAtOnce, contentCheckRouteFor, createPreviewPublicationJudgeTransport
} from "../../apps/api/src/publication-check/gate-transport.js";
import { createPreviewGateFetches } from "../../apps/api/src/preview-gate-fetches.js";
import { composeQuestionCheck } from "../../apps/api/src/question-check/compose.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import { main } from "../../tools/check-trial/cli.js";
import { readPublicationTrialCases, trialJudgesThrough } from "../../tools/check-trial/trial.js";
import { startStandInGate, type GateCall, type StandInGate } from "../support/stand-in-anthropic-gate.js";

const counter = vi.hoisted(() => ({ next: 0 }));
vi.mock("node:crypto", async importOriginal => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  // Each value is a count: the same calls in the same order draw the same values on either side.
  const randomBytes = (size: number) => {
    counter.next += 1;
    const bytes = Buffer.alloc(size, 0x5a);
    bytes.writeUInt32BE(counter.next, size - 4);
    return bytes;
  };
  return { ...actual, randomBytes, default: { ...actual, randomBytes } };
});

const SOCKET = "/run/debateai-v3-preview/anthropic-budget-v1.sock";
const HAND_OVER = JSON.stringify({
  previewConfig: JSON.stringify({ deployment: "v3-preview", budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock",
    anthropic_budget_socket: SOCKET, requested_thinking_level: "high", scope_id: "preview-team-fixture" }),
  policies: { publication: { value: { kind: "PUBLICATION_CHECK_POLICY", deadline_ms: 60_000 }, source: "fixture" },
    question: { value: { kind: "QUESTION_CHECK_POLICY", deadline_ms: 15_000 }, source: "fixture" } }
});
const PUBLICATION = readPublicationTrialCases();
/**
 * Only the bytes sent are compared, but the answer must be one each check can read: the site's checks send a call a second time
 * when its answer cannot be read, and the trial never does, so an unreadable answer would add calls on one side only.
 */
const readableAnswer = (check: "publication" | "question", call: string): string => check === "publication"
  ? JSON.stringify({ call, verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false })
  : JSON.stringify({ call, subject: "NONE", healthy: true });
const anyAnswer = (call: GateCall) => ({ text: readableAnswer(call.check === "publication" ? "publication" : "question", call.call) });
const REPLY = new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn",
  content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });

const gates: StandInGate[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const gate of gates.splice(0)) await gate.close();
});

async function standIn(): Promise<StandInGate> {
  const gate = await startStandInGate({ texts: [...PUBLICATION.map(item => item.text), ...CASES.map(item => item.text)], reply: anyAnswer });
  gates.push(gate);
  return gate;
}

/** Every call of the trial, as the gate receives it, counting from 0. */
async function trialBodies(only: "publication" | "question"): Promise<string[]> {
  const gate = await standIn();
  counter.next = 0;
  await main([`--only=${only}`, "--confirm"], {
    readHandOver: async () => HAND_OVER, write: () => undefined,
    fetchesFor: gatePart => createPreviewGateFetches({ ...gatePart, anthropic_budget_socket: gate.socket }),
    remainingFor: (_socket, scopeId) => createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: scopeId })
  });
  return gate.calls.map(call => call.requestBody);
}

/** A fetch that keeps each body the API's check sends and answers every call as the stand-in gate does (readableAnswer). */
function capture(check: "publication" | "question"): { fetch: typeof fetch; sent: string[] } {
  const sent: string[] = [];
  return { sent, fetch: (async (_url: unknown, init?: RequestInit) => {
    const body = String(init?.body);
    sent.push(body);
    const call = /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(body)![1]!;
    return new Response(JSON.stringify({ ...JSON.parse(await REPLY.clone().text()) as object,
      content: [{ type: "text", text: readableAnswer(check, call) }] }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch };
}

/** The question check exactly as main.ts composes it on a site with the gate (the plain fetch, as the API gives it). */
function apiQuestionCheck(gateFetch: typeof globalThis.fetch) {
  return composeQuestionCheck({
    mode: "hosted", apiPort: 3101, target: undefined, readAuthorizationHeader: () => "", reportDiagnostic: () => undefined,
    policy: { deadlineMs: 15_000 }, subjects: readQuestionSubjects(),
    spend: { writerPresent: async () => true, record: async () => undefined }, dayPot: null, clock: () => new Date(), report: () => undefined,
    preview: { fetch: gateFetch, anthropicSocket: SOCKET }
  });
}

describe("the trial's packets are the API's own, byte for byte, for every case", () => {
  it("the publication check: each case's call is the call the API's check makes for a debate whose question is that text", async () => {
    const trial = await trialBodies("publication");
    const api = capture("publication");
    counter.next = 0;
    const route = contentCheckRouteFor({ fetch: api.fetch, anthropicSocket: SOCKET });
    if (route.kind !== "GATE") throw new Error("expected the gate route");
    const check = createPublicationContentCheck({ judge: () => createPreviewPublicationJudgeTransport({ fetch: route.fetch }),
      recorder: { record: async () => undefined }, clock: () => new Date(), deadlineMs: 60_000 });
    for (const item of PUBLICATION) {
      await check.check({ runId: "11111111-1111-4111-8111-111111111111", snapshot: { question: item.text } as unknown as PublicDebate });
    }
    expect(api.sent).toHaveLength(16);
    expect(trial).toEqual(api.sent);
  });

  it("the question check: each question's six calls are the API's check's, for an ask whose text will be public, then for any other, three times", async () => {
    const trial = await trialBodies("question");
    const api = capture("question");
    counter.next = 0;
    const check = await apiQuestionCheck(api.fetch);
    for (const item of CASES) {
      for (let round = 0; round < REPEATS; round += 1) {
        await check.check(item.text, { textGoesPublic: true });
        await check.check(item.text);
      }
    }
    expect(api.sent).toHaveLength(252);
    expect(trial).toEqual(api.sent);
    // The two packets differ: only the public one carries the new subject.
    expect(trial.filter((_body, index) => index % 2 === 0).every(body => body.includes("PERSONAL_DETAILS"))).toBe(true);
    expect(trial.filter((_body, index) => index % 2 === 1).some(body => body.includes("PERSONAL_DETAILS"))).toBe(false);
  });
});

describe("the time limits and the calls at once are the API's own", () => {
  it("the publication check: a sweep's time limit and calls at once, from the API's functions, and the signal it is given is that limit", async () => {
    const gate = await standIn();
    const fetches = createPreviewGateFetches({ deployment: "v3-preview", requested_thinking_level: "high", budget_socket: "/unused.sock", scope_id: "s", anthropic_budget_socket: gate.socket });
    const judges = await trialJudgesThrough({ fetches, anthropicSocket: gate.socket, remaining: createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: "s" }),
      policies: { publication: { deadlineMs: 60_000 }, question: { deadlineMs: 15_000 } }, subjects: readQuestionSubjects() });
    const route = contentCheckRouteFor({ fetch: fetches.halfCloseFetch, anthropicSocket: gate.socket });
    expect(judges.publication.deadlineMs).toBe(contentCheckBackgroundDeadlineMs(route, 60_000));
    expect(judges.publication.deadlineMs).toBe(60_000 + PREVIEW_GATE_SLOT_WAIT_MS);
    expect({ maxConcurrentCalls: judges.publication.maxConcurrentCalls }).toEqual(contentCheckCallsAtOnce(route, "BACKGROUND"));
    expect(judges.publication.maxConcurrentCalls).toBe(1);
    expect(judges.questionDeadlineMs).toBe(15_000 + PREVIEW_GATE_SLOT_WAIT_MS);
    // In a run, every publication call's signal is that limit.
    const signals = vi.spyOn(AbortSignal, "timeout");
    await trialBodies("publication");
    expect(signals.mock.calls.map(call => call[0])).toEqual(Array(16).fill(60_000 + PREVIEW_GATE_SLOT_WAIT_MS));
  });

  it("the question check: the trial's check and the API's own run with the same time limit (the policy's plus the gate's slot wait)", async () => {
    const gate = await standIn();
    const fetches = createPreviewGateFetches({ deployment: "v3-preview", requested_thinking_level: "high", budget_socket: "/unused.sock", scope_id: "s", anthropic_budget_socket: gate.socket });
    const judges = await trialJudgesThrough({ fetches, anthropicSocket: gate.socket, remaining: createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: "s" }),
      policies: { publication: { deadlineMs: 60_000 }, question: { deadlineMs: 15_000 } }, subjects: readQuestionSubjects() });
    const delays = async (check: () => Promise<unknown>) => {
      const timers = vi.spyOn(globalThis, "setTimeout");
      await check();
      const seen = timers.mock.calls.map(call => call[1]);
      timers.mockRestore();
      return seen;
    };
    const trial = await delays(() => judges.question.check(CASES[0]!.text, { textGoesPublic: true }));
    const api = capture("question");
    const own = await apiQuestionCheck(api.fetch);
    const site = await delays(() => own.check(CASES[0]!.text, { textGoesPublic: true }));
    expect(trial).toContain(75_000);
    expect(site).toContain(75_000);
  });
});
