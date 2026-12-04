// A stand-in for the Anthropic spending gate, for the trial of the two AI checks (tools/check-trial): a local HTTP server
// on a Unix socket that speaks the gate's two paths, POST /complete and POST /remaining
// (packages/providers/ops/preview_budget_authority.py), so the trial's calls run through the API's own guarded fetch and
// gate ports (apps/api/src/preview-gate-fetches.ts) exactly as on the server. It judges by script: each call names its
// check (from the frame's contract id in the system text), its case (the case text in the material) and its one-time value,
// and the script decides the gate's reply. No model is called; every figure is made up.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QUESTION_CHECK_CONTRACT_ID, QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID } from "../../apps/api/src/question-check/instruction.js";
import { PUBLICATION_CHECK_CONTRACT_ID } from "../../apps/api/src/publication-check/policy.js";

export type GateCheck = "publication" | "question-public" | "question-private";
export type GateCall = Readonly<{ check: GateCheck; text: string; call: string; index: number; requestBody: string }>;
/** The gate's reply to one /complete: a judge's text (wrapped as a Messages reply), the vendor's own status, or the gate's refusal. */
export type GateReply = Readonly<{ text: string }> | Readonly<{ vendorStatus: number }> | Readonly<{ refuse: string }>;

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
  /** Every case text the trial may send. */
  texts: readonly string[];
  /** The reply to one call. */
  reply(call: GateCall): GateReply;
  /** The answer to /remaining (default STAND_IN_REMAINING). */
  remaining?: Readonly<Record<string, unknown>>;
}>): Promise<StandInGate> {
  const directory = mkdtempSync(join(tmpdir(), "ctg-"));
  const socket = join(directory, "gate.sock");
  const calls: GateCall[] = [];
  let remainingAsked = 0;
  const server: Server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => { chunks.push(chunk); });
    request.on("end", () => {
      const send = (status: number, body: unknown) => {
        const text = JSON.stringify(body);
        response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(text) });
        response.end(text);
      };
      const input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
      if (request.url === "/remaining") {
        remainingAsked += 1;
        send(200, options.remaining ?? STAND_IN_REMAINING);
        return;
      }
      const requestBody = String(input.requestBody);
      const body = JSON.parse(requestBody) as { system?: unknown; messages: readonly { content: unknown }[] };
      const system = textOf(body.system);
      const check: GateCheck = system.includes(PUBLICATION_CHECK_CONTRACT_ID) ? "publication"
        : system.includes(QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID) ? "question-public"
        : system.includes(QUESTION_CHECK_CONTRACT_ID) ? "question-private" : (() => { throw new Error("stand-in gate: no known contract"); })();
      const call = /[0-9a-f]{32}/u.exec(/Boundary marker: (\S+)/u.exec(system)?.[1] ?? "")?.[0] ?? "";
      const material = body.messages.map(message => textOf(message.content)).join("\n");
      const gateCall = Object.freeze({ check, text: caseIn(material, options.texts), call, index: calls.length, requestBody });
      calls.push(gateCall);
      const reply = options.reply(gateCall);
      if ("refuse" in reply) { send(409, { error: reply.refuse }); return; }
      if ("vendorStatus" in reply) { send(200, { status: reply.vendorStatus, body: "{}" }); return; }
      send(200, { status: 200, body: JSON.stringify({ id: `msg-${gateCall.index}`, type: "message", role: "assistant", model: "claude-haiku-5-5",
        stop_reason: "end_turn", content: [{ type: "text", text: reply.text }], usage: { input_tokens: 700, output_tokens: 30 } }) });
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
      rmSync(directory, { recursive: true, force: true });
    }
  });
}
