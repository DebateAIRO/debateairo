// A stand-in for the Anthropic spending gate, for the trial of the two AI checks (tools/check-trial): a local HTTP server
// on a Unix socket that speaks the gate's two paths, POST /complete and POST /remaining
// (packages/providers/ops/preview_budget_authority.py), so the trial's calls run through the API's own guarded fetch and
// gate ports (apps/api/src/preview-gate-fetches.ts) exactly as on the server. It judges by script: each call names its
// check (from the frame's contract id in the system text), its case (the case text in the material) and its one-time value,
// and the script decides the gate's reply. Its replies are the gate's own (preview_budget_authority.py): a 200 envelope whose
// status is always the vendor's 200 (any other vendor status is either released as one of the gate's public refusals or
// halts it), or 409 with one of the gate's public refusal codes (PUBLIC_REFUSALS, MODEL_COOLING with its retry_after), or
// 409 PREVIEW_TEST_AUTHORITY_STOPPED, its opaque stop. Like the Python gate it closes each connection after its reply.
// No model is called; every figure is made up.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QUESTION_CHECK_CONTRACT_ID, QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID, QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID } from "../../apps/api/src/question-check/instruction.js";
import { PUBLICATION_CHECK_CONTRACT_ID } from "../../apps/api/src/publication-check/policy.js";

export type GateCheck = "publication" | "question-public" | "question-private";
export type GateCall = Readonly<{ check: GateCheck; text: string; call: string; index: number; requestBody: string }>;
/** The gate's public refusal codes (preview_budget_authority.py PUBLIC_REFUSALS). */
export type GatePublicRefusal = "TEAM_DAILY_BUDGET_REACHED" | "DAILY_CALL_LIMIT_REACHED" | "CONCURRENCY_LIMIT_REACHED" | "PROVIDER_NOT_REACHED"
  | "PROVIDER_REFUSED_UNBILLED" | "PROVIDER_ERROR_UNBILLED" | "MODEL_COOLING" | "AUTHORITY_HALTED" | "PROVIDER_CHARGE_BOOKED_MAX"
  | "MODEL_NOT_ALLOWED" | "RESERVATION_MISMATCH";
/**
 * The gate's reply to one /complete: a judge's text (wrapped as the vendor's Messages reply), one of its public refusals,
 * or its opaque stop. `delayMs` holds the reply back, as a slow vendor would.
 */
export type GateReply = Readonly<({ text: string } | { refuse: GatePublicRefusal } | { stopped: true }) & { delayMs?: number }>;

export type StandInGate = Readonly<{
  socket: string;
  calls: GateCall[];
  remainingAsked(): number;
  close(): Promise<void>;
}>;

/** The gate's read-only answer about today, with made-up figures in the gate's own unit. */
export const STAND_IN_REMAINING = Object.freeze({
  state: "active", window_open: true, remaining_usd: "10", remaining_calls: 1000, max_concurrent_calls: 2,
  largest_reservation_usd: "0.01", enabled_models: ["claude-haiku-5-5"]
});

const textOf = (content: unknown): string => typeof content === "string" ? content
  : Array.isArray(content) ? content.map(block => (typeof block === "object" && block !== null && typeof (block as { text?: unknown }).text === "string"
    ? (block as { text: string }).text : "")).join("\n") : "";

/** The case a call is about: the longest of `texts` that its material holds. */
function caseIn(material: string, texts: readonly string[]): string {
  const found = [...texts].sort((a, b) => b.length - a.length).find(text => material.includes(text));
  if (found === undefined) throw new Error("stand-in gate: a call about no known case");
  return found;
}

export async function startStandInGate(options: Readonly<{
  /** Where its socket lives (made by the caller); a fresh folder of its own when left out. */
  directory?: string;
  /** Every case text the trial may send. */
  texts: readonly string[];
  /** The reply to one call. */
  reply(call: GateCall): GateReply;
  /** The answer to /remaining (default STAND_IN_REMAINING), or a function giving the answer to each read (the n-th from 0). */
  remaining?: Readonly<Record<string, unknown>> | ((read: number) => Readonly<Record<string, unknown>>);
}>): Promise<StandInGate> {
  const own = options.directory === undefined;
  const directory = options.directory ?? mkdtempSync(join(tmpdir(), "ctg-"));
  const socket = join(directory, "gate.sock");
  const calls: GateCall[] = [];
  let remainingAsked = 0;
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => {
      const send = (status: number, body: unknown) => {
        const text = JSON.stringify(body);
        response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text), connection: "close" });
        response.end(text);
      };
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      if (request.url === "/remaining") {
        const answer = typeof options.remaining === "function" ? options.remaining(remainingAsked) : options.remaining ?? STAND_IN_REMAINING;
        remainingAsked += 1;
        send(200, answer);
        return;
      }
      const requestBody = String(input.requestBody);
      const body = JSON.parse(requestBody) as { system?: unknown; messages: readonly { content: unknown }[] };
      const system = textOf(body.system);
      const check: GateCheck = system.includes(PUBLICATION_CHECK_CONTRACT_ID) ? "publication"
        : system.includes(QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID) || system.includes(QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID) ? "question-public"
        : system.includes(QUESTION_CHECK_CONTRACT_ID) ? "question-private" : (() => { throw new Error("stand-in gate: no known contract"); })();
      const call = /[0-9a-f]{32}/u.exec(/Boundary marker: (\S+)/u.exec(system)?.[1] ?? "")?.[0] ?? "";
      const material = body.messages.map(message => textOf(message.content)).join("\n");
      const gateCall = Object.freeze({ check, text: caseIn(material, options.texts), call, index: calls.length, requestBody });
      calls.push(gateCall);
      const reply = options.reply(gateCall);
      const answer = () => {
        if ("refuse" in reply) { send(409, reply.refuse === "MODEL_COOLING" ? { error: reply.refuse, retry_after: 60 } : { error: reply.refuse }); return; }
        if ("stopped" in reply) { send(409, { error: "PREVIEW_TEST_AUTHORITY_STOPPED" }); return; }
        send(200, { status: 200, body: JSON.stringify({ id: `msg-${gateCall.index}`, type: "message", role: "assistant", model: "claude-haiku-5-5",
          stop_reason: "end_turn", content: [{ type: "text", text: reply.text }], usage: { input_tokens: 700, output_tokens: 30 } }) });
      };
      if (reply.delayMs === undefined) answer(); else setTimeout(answer, reply.delayMs);
    });
  });
  await new Promise<void>(done => server.listen(socket, done));
  return Object.freeze({
    socket,
    calls,
    remainingAsked: () => remainingAsked,
    async close() {
      server.closeAllConnections();
      await new Promise<void>(done => server.close(() => done()));
      if (own) rmSync(directory, { recursive: true, force: true });
    }
  });
}
