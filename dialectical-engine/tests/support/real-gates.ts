/** The two real spending gate programs behind the AIs before Start (real_gates_worker.py), as a test's ports and vendors. Offline. */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { parsePreviewGateState } from "../../packages/providers/src/preview-gate-state.js";
import type { StandInGates } from "./before-start-server.js";

export type RealGate = "anthropic" | "deepinfra";
const ANY_MODEL: Readonly<Record<RealGate, string>> = { anthropic: "claude-haiku-5-5", deepinfra: "zai-org/GLM-5.3-Flash" };

export function realGates() {
  const worker = spawn("/usr/bin/python3", [resolve("tests/support/real_gates_worker.py")], { stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
  const waiting: { resolve(answer: unknown): void; reject(error: Error): void }[] = [];
  let said = "";
  worker.stderr.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
  worker.on("exit", () => { for (const one of waiting.splice(0)) one.reject(new Error(`the gates ended: ${said.slice(-2_000)}`)); });
  createInterface({ input: worker.stdout }).on("line", (line) => { waiting.shift()!.resolve(JSON.parse(line)); });
  const ask = (question: object): Promise<unknown> => new Promise((done, reject) => {
    waiting.push({ resolve: done, reject });
    worker.stdin.write(`${JSON.stringify(question)}\n`);
  });
  const started = Date.now();
  const at = (): number => Date.now() - started;
  const sent = async (gate: RealGate, model: string, reached: boolean): Promise<string> =>
    await ask({ op: "call", gate, at: at(), reached, model }) as string;
  const port = (gate: RealGate) => ({ state: async () => {
    const state = parsePreviewGateState(await ask({ op: "state", gate, at: at() }));
    if (state === undefined) throw new Error("not a gate's state");
    return state;
  } });
  return {
    sent: async (provider, model, reached) => { await sent(provider as RealGate, model, reached); },
    ports: { anthropic: port("anthropic"), deepinfra: port("deepinfra") },
    /** The worker's own number (Served: max_concurrent_calls). */
    places: 8,
    /** An ordinary call of somebody else, now: "ANSWERED", or the gate's refusal. */
    ordinary: (gate: RealGate, reached = true): Promise<string> => sent(gate, ANY_MODEL[gate], reached),
    /** The gate's own next call, which its server makes thirty seconds after the fourth failure: what came of it, or null when none was due. */
    own: async (gate: RealGate, reached = true) => await ask({ op: "own", gate, at: at(), reached }) as string | null,
    figures: async (gate: RealGate) => await ask({ op: "figures", gate }) as Readonly<{ state: string; reason: string | null; count: number }>,
    close: (): void => { worker.stdin.end(); }
  } satisfies StandInGates & Record<string, unknown>;
}
export type RealGates = ReturnType<typeof realGates>;
