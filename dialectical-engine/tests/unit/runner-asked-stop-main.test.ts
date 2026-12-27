// The runner's own lines around a stop someone asks for, run as they stand in apps/runner/src/main.ts. main.ts is a whole program that cannot be
// loaded in a test, so each statement is taken out of its file and run with pretend parts around it.
import { readFileSync } from "node:fs";
import ts from "typescript-classic";
import { describe, expect, it, vi } from "vitest";
import { createRunnerAskedStop } from "../../apps/runner/src/asked-stop.js";
import { createModelCallCounter, createRunnerRetirementSignal, createTaskExecutionCounter } from "../../apps/runner/src/runner-retirement.js";

const source = readFileSync(new URL("../../apps/runner/src/main.ts", import.meta.url), "utf8");
const file = ts.createSourceFile("main.ts", source, ts.ScriptTarget.ES2022, true);

/** Runs main.ts's own `const <name> = …;` with `parts` as every name it reads, and gives back its value. */
async function runLine(name: string, parts: Readonly<Record<string, unknown>>): Promise<unknown> {
  const found = file.statements.filter((statement) => ts.isVariableStatement(statement)
    && statement.declarationList.declarations.some((declaration) => declaration.name.getText(file) === name));
  expect(found).toHaveLength(1);
  const text = ts.transpileModule(found[0]!.getText(file), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const AsyncFunction = (async () => undefined).constructor as new (...text: string[]) => (...parts: unknown[]) => Promise<unknown>;
  return new AsyncFunction(...Object.keys(parts), `${text}\nreturn { value: ${name} };`)(...Object.values(parts)).then((made) => (made as { value: unknown }).value);
}
const settle = async () => { for (let turn = 0; turn < 20; turn += 1) await Promise.resolve(); };

describe("main.ts makes the stop", () => {
  for (const readyAnnounced of [false, true]) {
    it(`the team's alarms are written before the process ends (${readyAnnounced ? "after" : "before"} its ready line)`, async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
      try {
        const order: string[] = [];
        let written: () => void = () => undefined;
        const closeTeamAlarmRows = vi.fn(() => { order.push("alarms asked for"); return new Promise<void>((done) => { written = () => { order.push("alarms written"); done(); }; }); });
        // A real exit does not come back, so only the first one counts.
        const exit = vi.fn(() => { if (!order.includes("exit")) order.push("exit"); });
        const stop = await runLine("askedStop", { createRunnerAskedStop, retirementSignal: createRunnerRetirementSignal(), sentCalls: createModelCallCounter(), executions: createTaskExecutionCounter(),
          console: { warn: () => undefined }, closeTeamAlarmRows, readyAnnounced, process: { exit }, setTimeout }) as ReturnType<typeof createRunnerAskedStop>;
        stop.ask();
        await vi.advanceTimersByTimeAsync(4_000);
        expect(order).toEqual(["alarms asked for"]);
        written();
        await vi.advanceTimersByTimeAsync(2_000);
        expect(order).toEqual(["alarms asked for", "alarms written", "exit"]);
        expect(closeTeamAlarmRows).toHaveBeenCalledTimes(1);
      } finally { vi.useRealTimers(); }
    });
  }
});

describe("main.ts hands over the work left from before its start", () => {
  const failure = new Error("connection terminated");
  function start(retireRequestStanding = false) {
    let fail: () => void = () => undefined, done: () => void = () => undefined;
    const processEnds = vi.fn();
    const calls = createModelCallCounter();
    const askedStop = createRunnerAskedStop({ signal: createRunnerRetirementSignal(), calls, executions: createTaskExecutionCounter(), log: () => undefined, end: processEnds,
      clock: { now: () => 0, wait: () => new Promise<void>(() => undefined) } });
    const reconcile = vi.fn(() => new Promise((resolve, reject) => { done = () => { resolve({ dispatched: 3 }); }; fail = () => { reject(failure); }; }));
    const line = runLine("startupReconciliation", { retireRequestStanding, askedStop, reconcileRunnerStartupWork: reconcile,
      WorkItemRepository: class { }, pool: {}, workFence: {}, hatchet: {}, taskName: "task", console: { warn: () => undefined } });
    let settled = false;
    void line.then(() => { settled = true; }, () => { settled = true; });
    return { askedStop, line, reconcile, processEnds, settled: () => settled, fail: () => { fail(); }, done: () => { done(); } };
  }

  it("it works, or fails, by itself when nobody asked for a stop", async () => {
    const good = start();
    await settle(); good.done();
    await expect(good.line).resolves.toEqual({ dispatched: 3 });
    const bad = start();
    await settle(); bad.fail();
    await expect(bad.line).rejects.toBe(failure);
  });

  it("asked to stop, its failure is not the program's: the calls on their way are still waited for", async () => {
    const s = start();
    await settle();
    s.askedStop.ask();
    s.fail();
    await settle();
    // Were it to fail here, main would fail with it and the process would end under its calls.
    expect([s.settled(), s.processEnds.mock.calls.length]).toEqual([false, 0]);
  });

  it("a release that is retiring hands nothing over", async () => {
    const s = start(true);
    await expect(s.line).resolves.toEqual({ dispatched: 0 });
    expect(s.reconcile).not.toHaveBeenCalled();
  });
});
