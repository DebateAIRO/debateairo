/**
 * A runner process with one AI call over a real PostgreSQL, for tests/integration/runner-asked-stop.test.ts: the recording gateway, the money
 * guard, the counter and the stop as apps/runner/src/main.ts puts them together, and a pretend AI that is a page on the test's machine.
 */
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import { createPool } from "@debateai/db";
import { buildFramedPrompt, type ProviderCallRequest } from "@debateai/providers";
import { createPostgresProviderGateway } from "../../apps/runner/src/index.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { createRunnerAskedStop, RUNNER_ASKED_STOP_TIMING } from "../../apps/runner/src/asked-stop.js";
import { countModelCalls, createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";

const plan = JSON.parse(process.env.STOP_PLAN!) as Readonly<{ url: string; ai: string; run: string; limitMs: number }>;
setTimeout(() => process.exit(97), 90_000).unref();
const pool = createPool(plan.url, { max: 12 });
pool.on("error", () => undefined);
pool.on("connect", (client) => { client.on("error", () => undefined); });
const calls = createModelCallCounter();
const stop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(),
  timing: { ...RUNNER_ASKED_STOP_TIMING, limitMs: plan.limitMs }, log: (line) => { process.stderr.write(`${JSON.stringify(line)}\n`); }, end: () => { process.exit(0); } });
process.on("SIGTERM", () => { stop.ask(); });
const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(pool), policy: { perRunCeilingMicros: 1_000_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER,
  serveReserveBasisPoints: 8_000, serveOverrunBasisPoints: 0 }, inFlight: createRunInFlight() });
const gateway = countModelCalls(createPostgresProviderGateway(pool, { endpoint: plan.ai, model: "vendor/model-1", maker: "vendor", fetchImplementation: stop.heldFetch(fetch),
  buildCostEnvelopeSeam: (id: string, phase: never, sharedWall: never) => guard.providerSeam({ runId: id, price: { inputMicrosPerMillionTokens: 1_000_000,
    outputMicrosPerMillionTokens: 1_000_000 }, requireReportedUsage: true, phase, sharedWall }) } as never), calls, stop);
const request: ProviderCallRequest = { runId: plan.run, subjectItemId: "work-item:stop", callSiteKey: "JUDGE:seat:main", role: "JUDGE", lane: "served",
  bound: { maxAttempts: 2, tokenCeiling: 400, deadlineMs: 60_000 }, contractHash: "contract:stop", providerRef: "vendor:ref",
  packet: buildFramedPrompt({ contract: { contractId: "test.stop.v1", instruction: "Judge it.", answerForm: "Return JSON." }, material: [{ name: "question_line", content: "Q?" }] }).packet,
  classifyContent: () => ({ parseStatus: "PARSED", parseError: null }) };
gateway.call(request).then(() => { process.stdout.write("ANSWERED\n"); }, () => { process.stdout.write("FAILED\n"); });
process.stdout.write("READY\n");
await stop.untilEnded(new Promise(() => undefined));
