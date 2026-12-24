/** A real spending gate server (served_gate_worker.py) and the stand-in company behind it, for the app's own ports. Offline. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

export const SERVED_GATE_SCOPE = "preview-team-synthetic";
export const SERVED_GATE_MODEL = "zai-org/GLM-5.3-Flash";
/** Nothing listens; it takes the call and says nothing; it answers a server error; it answers. */
export type CompanyMood = "down" | "slow" | "broken" | "back";
const WORKER = resolve("tests/support/served_gate_worker.py");
const ENV = { PATH: "/usr/bin:/bin", PYTHONDONTWRITEBYTECODE: "1" };

export async function standInCompany() {
  const received: { messages: { content: string }[]; max_tokens: number }[] = [];
  let mood: CompanyMood = "down";
  let server: Server | null = null;
  const listen = async (port: number): Promise<number> => {
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        received.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        if (mood === "slow") return;
        response.writeHead(mood === "broken" ? 500 : 200, { "content-type": "application/json" });
        response.end(JSON.stringify(mood === "broken" ? { error: { message: "inference failed" } }
          : { model: SERVED_GATE_MODEL, choices: [{ message: { content: "OK" } }], usage: { prompt_tokens: 20, completion_tokens: 5, estimated_cost: "0.00001" } }));
      });
    });
    await new Promise<void>((done) => server!.listen(port, "127.0.0.1", done));
    return (server.address() as AddressInfo).port;
  };
  const stop = async (): Promise<void> => {
    const open = server;
    server = null;
    if (open !== null) await new Promise<void>((done) => { open.close(() => done()); open.closeAllConnections(); });
  };
  const port = await listen(0);
  await stop();
  return { port, received, async is(next: CompanyMood) {
    mood = next;
    if (next === "down") await stop();
    else if (server === null) await listen(port);
  }, stop };
}

/** `ownCallAfter`: seconds from the fourth failure to the gate's own call. `ops`: the folder of the two gate files; a test of this release names none. */
export function servedGate(companyPort: number, ownCallAfter = 0.4, ops = resolve("packages/providers/ops"), callsADay = 1_000, clearsAfter = 3_600) {
  const made = spawnSync("/usr/bin/python3", [WORKER, "make", ops, String(callsADay)], { encoding: "utf8", env: ENV, timeout: 30_000 });
  if (made.status !== 0) throw new Error(`the gate was not made: ${made.stderr.slice(-2_000)}`);
  const paths = JSON.parse(made.stdout.trim().split("\n").pop()!) as { root: string; socket: string };
  let running: ChildProcess | null = null;
  const end = async (signal: NodeJS.Signals): Promise<void> => {
    const process = running;
    running = null;
    if (process === null || process.exitCode !== null) return;
    await new Promise<void>((done) => { process.once("exit", () => done()); process.kill(signal); });
  };
  return {
    socket: paths.socket,
    async start(): Promise<void> {
      const process = spawn("/usr/bin/python3", [WORKER, "serve", ops, JSON.stringify(paths), String(companyPort), String(ownCallAfter), String(clearsAfter)], { env: ENV, stdio: ["ignore", "pipe", "pipe"] });
      running = process;
      let said = "";
      process.stderr.on("data", (chunk: Buffer) => { said += chunk.toString("utf8"); });
      await new Promise<void>((done, reject) => {
        process.once("exit", () => reject(new Error(`the gate ended: ${said.slice(-2_000)}`)));
        createInterface({ input: process.stdout }).on("line", (line) => { if (line.includes('"serving"')) done(); });
      });
    },
    /** The process dies at once, as in a crash. */
    crash: () => end("SIGKILL"),
    async close(): Promise<void> { await end("SIGTERM"); await rm(paths.root, { recursive: true, force: true }); }
  };
}
export type ServedGate = ReturnType<typeof servedGate>;

/** An ordinary call as the app sends it, with the hold the gate expects for these bytes. */
export function ordinaryCall(operationId: string) {
  const requestBody = JSON.stringify({ model: SERVED_GATE_MODEL, max_tokens: 8192, reasoning_effort: "high",
    messages: [{ role: "user", content: "Offline synthetic test" }] });
  return { operationId, requestBody, requestSha256: createHash("sha256").update(requestBody).digest("hex"),
    reservedUsd: (((Buffer.byteLength(requestBody) + 2048) * 15 + 32768 * 50) / 1e8).toFixed(8) };
}
