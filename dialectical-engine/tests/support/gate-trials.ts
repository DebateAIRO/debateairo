/**
 * Many REAL spending gates at once on the real clock (gate_trials_worker.py), for what no stand-in shows: calls that leave together and are
 * refused within a millisecond each count, for the gate takes the next one in only after it counted the one before. Offline.
 */
import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { GATE_COUNT, PreviewGateUnsent, ProviderCallFailedError, parsePreviewGateState, type PreviewGateState, type ProviderCallResult } from "@debateai/providers";

const RESULT = { content: "{}" } as unknown as ProviderCallResult;

export interface TrialGate {
  /** A call its company answers, or refuses `after` milliseconds after it was reached for. Throws as the gateway does when it was not delivered. */
  call(model: string, reached: boolean, after: number): Promise<ProviderCallResult>;
  readGate(): Promise<PreviewGateState>;
  figures(): Promise<Readonly<{ state: string; reason: string | null; count: number }>>;
  /** How many calls left for it, and how many of them were not delivered. */
  readonly sent: { all: number; lost: number };
  close(): Promise<void>;
}

export function gateTrials() {
  const worker = spawn("/usr/bin/python3", [resolve("tests/support/gate_trials_worker.py")], { stdio: ["pipe", "pipe", "pipe"],
    env: { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" } });
  const waiting = new Map<number, { resolve(told: unknown): void; reject(error: Error): void }>();
  let said = "";
  let last = 0;
  worker.stderr.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
  worker.on("exit", () => { for (const one of waiting.values()) one.reject(new Error(`the gates ended: ${said.slice(-2_000)}`)); waiting.clear(); });
  createInterface({ input: worker.stdout }).on("line", (line) => {
    const { id, told, failed } = JSON.parse(line) as { id: number; told?: unknown; failed?: string };
    const one = waiting.get(id);
    waiting.delete(id);
    if (failed === undefined) one?.resolve(told);
    else one?.reject(new Error(`the gate's worker failed: ${failed}`));
  });
  const ask = <T>(question: object): Promise<T> => new Promise((done, reject) => {
    const id = last += 1;
    waiting.set(id, { resolve: done as (told: unknown) => void, reject });
    worker.stdin.write(`${JSON.stringify({ id, ...question })}\n`);
  });
  const open = async (): Promise<TrialGate> => {
    const gate = await ask<number>({ op: "open" });
    const sent = { all: 0, lost: 0 };
    return Object.freeze({
      sent,
      call: async (model: string, reached: boolean, after: number) => {
        sent.all += 1;
        const told = await ask<string>({ op: "call", gate, model, reached, after });
        if (told === "ANSWERED") return RESULT;
        if (told !== "PROVIDER_NOT_REACHED") throw new Error(`the gate refused: ${told}`);
        sent.lost += 1;
        throw new ProviderCallFailedError(new PreviewGateUnsent(), 1, "FAILED", "row");
      },
      readGate: async () => {
        const state = parsePreviewGateState(await ask<unknown>({ op: "state", gate }));
        if (state === undefined) throw new Error("not a gate's state");
        return state;
      },
      figures: () => ask<Awaited<ReturnType<TrialGate["figures"]>>>({ op: "figures", gate }),
      close: () => ask<void>({ op: "close", gate })
    });
  };
  return { open, close: (): void => { worker.stdin.end(); } };
}

/**
 * `trials` of them, each on a gate of its own, a few at a time: how many gates closed, the counts they ended at, and how many were `spent`: closed,
 * or past the most a road may leave them counting. A gate at four holds everybody's calls back and makes one of its own before it closes, and
 * no server makes that call here: so `closed` alone would stay at none however the calls are sent, and `spent` is what tells them apart.
 */
export async function trialsOf(gates: ReturnType<typeof gateTrials>, trials: number, one: (gate: TrialGate) => Promise<void>) {
  const ends: { closed: boolean; count: number; lost: number }[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(8, trials) }, async () => {
    while ((next += 1) <= trials) {
      const gate = await gates.open();
      try {
        await one(gate);
        const { state, count } = await gate.figures();
        ends.push({ closed: state !== "active", count, lost: gate.sent.lost });
      } finally {
        await gate.close();
      }
    }
  }));
  return { closed: ends.filter((end) => end.closed).length, spent: ends.filter((end) => end.closed || end.count > GATE_COUNT.leaveAtMost).length, of: ends.length, most: Math.max(...ends.map((end) => end.count)),
    lost: Math.max(...ends.map((end) => end.lost)) };
}
