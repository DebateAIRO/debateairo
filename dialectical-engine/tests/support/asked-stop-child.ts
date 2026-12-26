/**
 * A runner process as apps/runner/src/main.ts puts it together around a stop, for tests/unit/runner-asked-stop-process.test.ts: the real
 * stop, the real counter around a gateway, the worker library's own class with its real signal handlers (over a pretend client), and a
 * pretend AI that is a page on this machine. Each call writes what the runner writes, one line a step, to FAKE_RECORD.
 */
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import type { ProviderCallRequest, ProviderGateway } from "@debateai/providers";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING } from "../../apps/runner/src/asked-stop.js";
import { countModelCalls, createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";

type Plan = Readonly<{
  ai: string;
  /** SWEEP: a call with no task. TASK: a debate's task with its call. NONE: nothing. */
  work: "SWEEP" | "TASK" | "NONE";
  /** The call asks again after its first reply, as after a refused answer. */
  tries?: number;
  limitMs?: number;
  /** The worker ends the process by itself, as it does with its own default. */
  workerEndsProcess?: boolean;
  ready?: boolean;
  startFails?: boolean;
}>;
const plan = JSON.parse(process.env.FAKE_PLAN!) as Plan;
const wrote = (line: string): void => { appendFileSync(process.env.FAKE_RECORD!, `${line}\n`); };
setTimeout(() => process.exit(97), 25_000).unref();

const calls = createModelCallCounter(), executions = createTaskExecutionCounter(), signal = createRunnerRetirementSignal();
let ready = false;
const stop = createRunnerAskedStop({
  signal, calls, executions,
  timing: { ...RUNNER_ASKED_STOP_TIMING, checkMs: 20, quietMs: 100, tasksMs: 300, secondSignalMs: 300, ...(plan.limitMs === undefined ? {} : { limitMs: plan.limitMs }) },
  log: (line) => { process.stderr.write(`${JSON.stringify(line)}\n`); },
  end: () => {
    if (!ready) process.exit(0);
    setTimeout(() => process.exit(0), 1_000).unref();
  }
});
for (const name of ["SIGTERM", "SIGINT"] as const) process.on(name, () => { stop.ask(); });

const gateway: ProviderGateway = countModelCalls({
  async call(request) {
    let answer = "";
    for (let attempt = 1; attempt <= (plan.tries ?? 1); attempt += 1) {
      await request.admitAttempt?.({} as never);
      wrote(`prompt ${attempt}`);
      const reply = fetch(plan.ai);
      process.stdout.write(`SENT ${attempt}\n`);
      answer = await (await reply).text();
      wrote(`reply ${attempt}`);
      await new Promise((resolve) => { setTimeout(resolve, 30); });
      wrote(`charge ${attempt}`);
      await new Promise((resolve) => { setTimeout(resolve, 30); });
      wrote(`record ${attempt}`);
    }
    return { content: answer } as never;
  }
}, calls, stop.beforeSend);
const work = async (): Promise<void> => {
  await gateway.call({} as ProviderCallRequest);
  await gateway.call({} as ProviderCallRequest);
};

const main = async (): Promise<Readonly<{ event: object; running: Promise<unknown> }>> => {
  // The worker library's own class, for its own signal handlers and its own wait for tasks.
  const require = createRequire(new URL("../../apps/runner/package.json", import.meta.url));
  const { InternalWorker } = require("@hatchet-dev/typescript-sdk/v1/client/worker/worker-internal.js") as Record<string, new (...input: unknown[]) => {
    futures: Record<string, unknown>; listener: unknown;
  }>;
  const quiet = { info: () => undefined, error: () => undefined, debug: () => undefined, warn: () => undefined, green: () => undefined };
  let unregistered: () => void = () => undefined;
  const listening = new Promise<void>((resolve) => { unregistered = resolve; });
  const worker = new InternalWorker!({ config: { log_level: "OFF", logger: () => quiet, namespace: "" }, workers: { pause: async () => undefined },
    durableListener: { stop: async () => undefined } }, { name: "asked-stop-child", handleKill: plan.workerEndsProcess === true });
  worker.listener = { unregister: async () => { unregistered(); } };
  if (plan.work === "TASK") {
    const leave = executions.enter();
    worker.futures.task = { inner: work().finally(leave) };
  }
  if (plan.work === "SWEEP") void work();
  const keepsUp = setInterval(() => undefined, 1_000);
  const started = stop.untilEnded(listening.finally(() => { clearInterval(keepsUp); }));
  if (plan.ready === false) {
    process.stdout.write("STARTING\n");
    await stop.untilEnded(new Promise<void>((_resolve, reject) => { if (plan.startFails === true) process.once("SIGTERM", () => { reject(new Error("the engine went away")); }); }));
  }
  ready = true;
  process.stdout.write("READY\n");
  return { event: {}, running: started };
};
const { startRunner } = await import(pathToFileURL(process.env.FAKE_LAUNCHER!).href) as { startRunner(argv: readonly string[], launch: () => Promise<unknown>): Promise<unknown> };
await startRunner([], main);
