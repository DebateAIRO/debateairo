// The trial of the two AI checks (tools/check-trial) sends the judge, byte for byte, the packets the API's own checks build for
// the same text: the publication check of a debate whose question is that text, and the question check of an ask whose text
// will be public and of every other ask. The one-time values in each frame come from node:crypto's randomBytes, so here they
// are made the same on both sides by counting; nothing else is stood in for on the API's side. No model is called.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { createPreviewRemainingRpcPort } from "../../packages/providers/src/index.js";
import { CASES } from "../../acceptance/question-check-personal-details-cases.js";
import { createPublicationContentCheck } from "../../apps/api/src/publication-check/check.js";
import { contentCheckRouteFor, createPreviewPublicationJudgeTransport } from "../../apps/api/src/publication-check/gate-transport.js";
import { createPreviewGateFetches } from "../../apps/api/src/preview-gate-fetches.js";
import { composeQuestionCheck } from "../../apps/api/src/question-check/compose.js";
import { readQuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import { main } from "../../tools/check-trial/cli.js";
import { readPublicationTrialCases } from "../../tools/check-trial/trial.js";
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
/** Any answer will do: only the bytes sent are compared. */
const anyAnswer = (call: GateCall) => ({ text: JSON.stringify({ call: call.call, subject: "NONE", healthy: true }) });
const REPLY = new Response(JSON.stringify({ id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", stop_reason: "end_turn",
  content: [{ type: "text", text: "{}" }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });

const gates: StandInGate[] = [];
afterEach(async () => { for (const gate of gates.splice(0)) await gate.close(); });

/** The trial's first `count` calls, as the gate receives them, counting from 0. */
async function trialBodies(only: "publication" | "question", count: number): Promise<string[]> {
  const gate = await startStandInGate({ texts: [...PUBLICATION.map(item => item.text), ...CASES.map(item => item.text)], reply: anyAnswer });
  gates.push(gate);
  counter.next = 0;
  await main([`--only=${only}`, "--confirm"], {
    readHandOver: async () => HAND_OVER, write: () => undefined,
    fetchesFor: gatePart => createPreviewGateFetches({ ...gatePart, anthropic_budget_socket: gate.socket }),
    remainingFor: (_socket, scopeId) => createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: scopeId })
  });
  return gate.calls.slice(0, count).map(call => call.requestBody);
}

/** A fetch that keeps each body the API's check sends and answers every call. */
function capture(): { fetch: typeof fetch; sent: string[] } {
  const sent: string[] = [];
  return { sent, fetch: (async (_url: unknown, init?: RequestInit) => { sent.push(String(init?.body)); return REPLY.clone(); }) as typeof fetch };
}

describe("the trial's packets are the API's own, byte for byte", () => {
  it("the publication check: the trial's call for a case is the call the API's check makes for a debate whose question is that text", async () => {
    const trial = await trialBodies("publication", 1);
    const api = capture();
    counter.next = 0;
    const route = contentCheckRouteFor({ fetch: api.fetch, anthropicSocket: SOCKET });
    if (route.kind !== "GATE") throw new Error("expected the gate route");
    await createPublicationContentCheck({
      judge: () => createPreviewPublicationJudgeTransport({ fetch: route.fetch }),
      recorder: { record: async () => undefined }, clock: () => new Date(), deadlineMs: 60_000
    }).check({ runId: "11111111-1111-4111-8111-111111111111", snapshot: { question: PUBLICATION[0]!.text } as unknown as PublicDebate });
    expect(api.sent).toHaveLength(1);
    expect(trial).toEqual(api.sent);
  });

  it("the question check: the trial's two packets for a question are the API's check's for an ask whose text will be public, then for any other ask", async () => {
    const trial = await trialBodies("question", 2);
    const api = capture();
    counter.next = 0;
    const check = await composeQuestionCheck({
      mode: "hosted", apiPort: 3101, target: undefined, readAuthorizationHeader: () => "", reportDiagnostic: () => undefined,
      policy: { deadlineMs: 15_000 }, subjects: readQuestionSubjects(),
      spend: { writerPresent: async () => true, record: async () => undefined }, dayPot: null, clock: () => new Date(), report: () => undefined,
      preview: { fetch: api.fetch, anthropicSocket: SOCKET }
    });
    await check.check(CASES[0]!.text, { textGoesPublic: true });
    await check.check(CASES[0]!.text);
    expect(api.sent).toHaveLength(2);
    expect(trial).toEqual(api.sent);
    // The two packets differ: only the public one carries the new subject.
    expect(trial[0]).toContain("PERSONAL_DETAILS");
    expect(trial[1]).not.toContain("PERSONAL_DETAILS");
  });
});
