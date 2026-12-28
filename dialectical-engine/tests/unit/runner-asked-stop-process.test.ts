import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

/** A runner that is asked to stop, as a real process with real signals, the real launcher and a pretend AI on this machine. */
const LAUNCHER = resolve("deploy/preview-auth-dev/v1/launch-runner.mjs");
const closers: (() => void)[] = [];
afterEach(() => { for (const close of closers.splice(0)) close(); });

type Ai = Readonly<{ url: string; requests(): number; closedEarly(): number; answer(): void }>;
async function pretendAi(): Promise<Ai> {
  const waiting: ServerResponse[] = [];
  let requests = 0, closedEarly = 0;
  const server: Server = createServer((_request, response) => {
    requests += 1;
    waiting.push(response);
    response.on("close", () => { if (!response.writableEnded) closedEarly += 1; });
  });
  await new Promise<void>((done) => { server.listen(0, "127.0.0.1", done); });
  closers.push(() => { server.closeAllConnections(); server.close(); });
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, requests: () => requests, closedEarly: () => closedEarly,
    answer: () => { for (const response of waiting.splice(0)) response.end("answer"); } };
}

function runner(plan: Readonly<Record<string, unknown>>) {
  const record = join(mkdtempSync(join(tmpdir(), "asked-stop-")), "record.txt");
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", resolve("tests/support/asked-stop-child.ts")], {
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", FAKE_PLAN: JSON.stringify(plan), FAKE_RECORD: record, FAKE_LAUNCHER: LAUNCHER }
  });
  let out = "", err = "";
  child.stdout!.on("data", (chunk: Buffer) => { out += chunk.toString(); });
  child.stderr!.on("data", (chunk: Buffer) => { err += chunk.toString(); });
  const guard = setTimeout(() => child.kill("SIGKILL"), 30_000);
  const closed = new Promise<{ code: number | null; signal: string | null }>((done) => {
    child.on("close", (code, signal) => { clearTimeout(guard); done({ code, signal }); });
  });
  closers.push(() => { child.kill("SIGKILL"); });
  const until = async (what: () => boolean, name: string): Promise<void> => {
    const by = Date.now() + 20_000;
    while (!what()) {
      if (Date.now() > by) throw new Error(`${name} did not come; out: ${out}; err: ${err}`);
      await new Promise((done) => { setTimeout(done, 10); });
    }
  };
  return { child, closed, out: () => out, err: () => err, until, said: (text: string) => until(() => out.includes(text) || err.includes(text), text),
    record: () => existsSync(record) ? readFileSync(record, "utf8").split("\n").filter(Boolean) : [] };
}
const RECORDED_ONCE = ["prompt 1", "reply 1", "charge 1", "record 1"];
const pause = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });

describe("a runner that is asked to stop (a real process, real signals)", () => {
  for (const work of ["SWEEP", "TASK"] as const) {
    it(`${work}: waits for the call it sent, records it, sends no other, and ends as an asked stop`, async () => {
      const ai = await pretendAi();
      const run = runner({ ai: ai.url, work });
      await run.said("READY\n");
      await run.until(() => ai.requests() === 1, "the call");
      run.child.kill("SIGTERM");
      await run.said("RUNNER_STOPPING");
      await pause(700);
      expect(run.child.exitCode).toBeNull();
      ai.answer();
      expect(await run.closed).toEqual({ code: 0, signal: null });
      expect(run.record()).toEqual(RECORDED_ONCE);
      expect(ai.requests()).toBe(1);
      expect(ai.closedEarly()).toBe(0);
      expect(run.out()).toContain("PREVIEW_RUNNER_STOPPED\n");
      expect(run.err()).toContain("RUNNER_STOP_CALLS_RECORDED");
    }, 60_000);
  }

  // What the worker library does by itself, and what the runner did until it had its own stop: the reason for `handleKill: false`.
  it("with the worker ending the process, a sweep's call is cut on its way", async () => {
    const ai = await pretendAi();
    const run = runner({ ai: ai.url, work: "SWEEP", workerEndsProcess: true });
    await run.said("READY\n");
    await run.until(() => ai.requests() === 1, "the call");
    run.child.kill("SIGTERM");
    expect(await run.closed).toEqual({ code: 0, signal: null });
    expect(run.record()).toEqual(["prompt 1"]);
    await run.until(() => ai.closedEarly() === 1, "the cut");
  }, 60_000);

  it("a call that would ask again after its reply records that reply and does not ask", async () => {
    const ai = await pretendAi();
    const run = runner({ ai: ai.url, work: "SWEEP", tries: 2 });
    await run.said("READY\n");
    await run.until(() => ai.requests() === 1, "the call");
    run.child.kill("SIGTERM");
    await run.said("RUNNER_STOPPING");
    ai.answer();
    expect(await run.closed).toEqual({ code: 0, signal: null });
    expect(run.record()).toEqual(RECORDED_ONCE);
    expect(ai.requests()).toBe(1);
  }, 60_000);

  it("an AI that never answers is cut at the limit, and the last line says how many", async () => {
    const ai = await pretendAi();
    const run = runner({ ai: ai.url, work: "TASK", limitMs: 600 });
    await run.said("READY\n");
    await run.until(() => ai.requests() === 1, "the call");
    run.child.kill("SIGTERM");
    expect(await run.closed).toEqual({ code: 0, signal: null });
    expect(run.err()).toContain('{"kind":"DEBATEAI_RUNNER_STOP","event":"RUNNER_STOP_CALLS_CUT","calls":1,"recorded":0,"notWritten":0,"onCostPage":0}');
    expect(run.record()).toEqual(["prompt 1"]);
  }, 60_000);

  it("a second signal ends it at once and says the call was cut; two signals together are one", async () => {
    const ai = await pretendAi();
    const run = runner({ ai: ai.url, work: "SWEEP" });
    await run.said("READY\n");
    await run.until(() => ai.requests() === 1, "the call");
    run.child.kill("SIGTERM");
    run.child.kill("SIGINT");
    await pause(600);
    expect(run.child.exitCode).toBeNull();
    expect(run.err()).not.toContain("RUNNER_STOP_CALLS_CUT");
    run.child.kill("SIGTERM");
    expect(await run.closed).toEqual({ code: 0, signal: null });
    expect(run.err()).toContain("RUNNER_STOP_CALLS_CUT");
  }, 60_000);

  it("with nothing to do it ends at once", async () => {
    const run = runner({ ai: "http://127.0.0.1:9/", work: "NONE" });
    await run.said("READY\n");
    run.child.kill("SIGTERM");
    expect(await run.closed).toEqual({ code: 0, signal: null });
    expect(run.out()).toContain("PREVIEW_RUNNER_STOPPED\n");
  }, 60_000);

  for (const startFails of [false, true]) {
    it(`a stop during start-up${startFails ? ", which then fails," : ""} records the call already sent and is no failure`, async () => {
      const ai = await pretendAi();
      const run = runner({ ai: ai.url, work: "SWEEP", ready: false, startFails });
      await run.said("STARTING\n");
      await run.until(() => ai.requests() === 1, "the call");
      run.child.kill("SIGTERM");
      await run.said("RUNNER_STOPPING");
      ai.answer();
      expect(await run.closed).toEqual({ code: 0, signal: null });
      expect(run.record()).toEqual(RECORDED_ONCE);
      expect(run.err()).not.toContain("PREVIEW_RUNNER_STOPPED_ON_FAILURE");
      expect(run.out()).not.toContain("READY\n");
    }, 60_000);
  }
});
