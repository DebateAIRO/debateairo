/**
 * UX review finding 24, design C at the foot of every page (apps/ui/lib/v4/runDock.ts): what the bar says and draws for a running
 * debate. Only real things are counted: a path is ready once its argument is done, a path that did not finish is shown, the answer
 * piece breathes only once every path is done, and nothing breathes while the debate waits. "Usually ready by" is the server's
 * measured time; "Taking longer than usual" only once the page's last read came after it. Every run and time is made up.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { RunProjection } from "@debateai/contract";
import { answerStepWords, dockMeterOf, dockWordsOf, ownDebateOf, runStillOpen } from "../../apps/ui/lib/v4/runDock.js";

const EN = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../apps/ui/messages/en/v4.json"), "utf8")) as Record<string, string>;
const START = new Date(2026, 11, 14, 14, 31).getTime();
const READY_BY = new Date(2026, 11, 14, 14, 38);

type Branch = "LOOKING" | "ARGUED" | "FAILED";
type Step = "FINDING_SOURCES" | "ARGUING" | "CHECKING" | null;

/** A running path debate whose paths are as given (made up; only the members the bar reads). */
function run(paths: ReadonlyArray<readonly [Branch, Step]>, extra: Partial<RunProjection> = {}): RunProjection {
  return {
    run_ref: "55555555-5555-4555-8555-555555550024", question_line: "Should the library open on Sundays?", state: "RUNNING",
    terminal_reason: null, hold_until: null,
    branches: { source: "MENU", width: paths.length, more: [], also_raised: [], main_trust: null, carry_on_to_report: false,
      paths: paths.map(([state], index) => ({ path_id: `b${String(index + 1)}`, order: index + 1, title: "A path", question: "A path?",
        author: "AI", viewpoints: [], state, root_node_id: null, outcome: null })) },
    path_progress: paths.map(([, step], index) => ({ path_id: `b${String(index + 1)}`, step, points: [], findings: [] })),
    ...extra
  } as unknown as RunProjection;
}

const cells = (meter: ReturnType<typeof dockMeterOf>) => meter.map((segment) => segment.kind === "PATH" ? segment.cells.join("|")
  : segment.kind === "FELL" ? "fell" : `answer:${segment.cell}`);

describe("the bar's meter", () => {
  it("draws three pieces per path, the step being worked on breathing, then the answer", () => {
    expect(cells(dockMeterOf(run([["LOOKING", "FINDING_SOURCES"], ["LOOKING", "FINDING_SOURCES"], ["LOOKING", "FINDING_SOURCES"]]))))
      .toEqual(["now||", "now||", "now||", "answer:"]);
    expect(cells(dockMeterOf(run([["ARGUED", null], ["LOOKING", "ARGUING"], ["LOOKING", "CHECKING"]]))))
      .toEqual(["on|on|on", "on|now|", "on|on|now", "answer:"]);
  });

  it("the answer breathes once every path is done, a path that did not finish is striped, and a finished debate is full", () => {
    expect(cells(dockMeterOf(run([["ARGUED", null], ["FAILED", null], ["ARGUED", null]])))).toEqual(["on|on|on", "fell", "on|on|on", "answer:now"]);
    const settled = dockMeterOf(run([["ARGUED", null], ["ARGUED", null]], { state: "SETTLED" }));
    expect(settled.at(-1)).toEqual({ kind: "ANSWER", cell: "on", full: true });
  });

  it("nothing breathes while it waits, and a path the read does not name yet has not started", () => {
    const waiting = run([["LOOKING", "ARGUING"], ["LOOKING", null]], { state: "WAITING", waits_for: "OWN_DEBATES" } as Partial<RunProjection>);
    expect(cells(dockMeterOf(waiting))).toEqual(["on||", "on|on|on", "answer:"]);
    const unnamed = { ...run([["LOOKING", null]]), path_progress: [] } as RunProjection;
    expect(cells(dockMeterOf(unnamed))).toEqual(["||", "answer:"]);
  });

  it("a debate with no paths is its answer alone; while the AIs still choose the paths, nothing is being written yet", () => {
    const plain = { ...run([]), branches: undefined, path_progress: undefined } as unknown as RunProjection;
    expect(cells(dockMeterOf(plain))).toEqual(["answer:now"]);
    expect(cells(dockMeterOf(run([])))).toEqual(["answer:"]);
  });
});

describe("the bar's words", () => {
  const now = START + 120_000;
  it("counts the paths in words, then says the answer is being written", () => {
    const a = dockWordsOf(run([["LOOKING", "FINDING_SOURCES"], ["LOOKING", "FINDING_SOURCES"], ["LOOKING", "FINDING_SOURCES"]]), EN, "en", now);
    expect([a.line, a.count, a.working]).toEqual(["Looking into 3 paths", "Looking into 3 paths", true]);
    expect(a.meterLabel).toBe("Looking into 3 paths. Still working: Finding sources");
    const b = dockWordsOf(run([["ARGUED", null], ["LOOKING", "ARGUING"], ["LOOKING", "CHECKING"]]), EN, "en", now);
    expect([b.line, b.meterLabel]).toEqual(["1 of 3 paths ready", "1 of 3 paths ready. Still working: Arguing for and against, Checking each point"]);
    const c = dockWordsOf(run([["ARGUED", null], ["ARGUED", null], ["ARGUED", null]]), EN, "en", now);
    expect([c.line, c.count, c.meterLabel]).toEqual(["Writing your answer", "3 of 3 paths ready · Writing your answer",
      "3 of 3 paths ready · Writing your answer. Every path is done"]);
    const one = dockWordsOf(run([["LOOKING", "ARGUING"]]), EN, "en", now);
    expect(one.line).toBe("Looking into 1 path");
  });

  it("an answer that is the thing asked for: says it is being written, then that other AIs check it", () => {
    const done: ReadonlyArray<readonly [Branch, Step]> = [["ARGUED", null], ["FAILED", null], ["ARGUED", null]];
    const writing = dockWordsOf(run(done, { answer_step: "WRITING" }), EN, "en", now);
    expect([writing.line, writing.count]).toEqual(["Writing what you asked for", "2 of 3 paths ready · Writing what you asked for"]);
    const checking = dockWordsOf(run(done, { answer_step: "CHECKING" }), EN, "en", now);
    expect([checking.line, checking.meterLabel]).toEqual(["Other AIs are checking it",
      "2 of 3 paths ready · Other AIs are checking it. Every path is done"]);
    // While it waits for its turn, the state's own words stand.
    const waiting = run(done, { state: "WAITING", waits_for: "OWN_DEBATES", answer_step: "WRITING" } as Partial<RunProjection>);
    expect(dockWordsOf(waiting, EN, "en", now).line).not.toMatch(/Writing/u);
    expect(answerStepWords(waiting, EN)).toBeNull();
    expect(answerStepWords(run(done), EN)).toBeNull();
  });

  it("only one company's AIs take part: it says that they check it, or, with a single model, that it is checked once more", () => {
    const done: ReadonlyArray<readonly [Branch, Step]> = [["ARGUED", null], ["ARGUED", null]];
    const line = (more: Partial<RunProjection>) => dockWordsOf(run(done, { one_company: true, ...more }), EN, "en", now).line;
    expect(line({ answer_step: "WRITING" })).toBe("Writing what you asked for");
    expect(line({ answer_step: "CHECKING" })).toBe("The same company's AIs are checking it");
    expect(line({ answer_step: "CHECKING", single_model: true })).toBe("It is being checked once more");
  });

  it("the bar's words travel with every page: the layout hands it every line", () => {
    const layout = readFileSync(resolve(import.meta.dirname, "../../apps/ui/app/layout.tsx"), "utf8");
    const keys = new RegExp(/const DOCK_KEYS = \/(.+)\/u;/u.exec(layout)![1]!, "u");
    for (const key of ["v4.paths.writingAnswer", "v4.paths.writingEndGame", "v4.paths.checkingEndGame", "v4.oneCompany.checking.same", "v4.oneCompany.checking.onceMore"]) expect(keys.test(key), key).toBe(true);
    for (const key of ["v4.paths.decides", "v4.oneCompany.trust"]) expect(keys.test(key), key).toBe(false);
  });

  it("says how many paths did not finish", () => {
    const f = dockWordsOf(run([["ARGUED", null], ["FAILED", null], ["ARGUED", null]]), EN, "en", now);
    expect([f.line, f.count, f.fell]).toEqual(["Writing your answer", "2 of 3 paths ready · Writing your answer", 1]);
  });

  it("says when it is usually ready as a clock time, and that it takes longer only once the last read came after it", () => {
    const ahead = dockWordsOf(run([["LOOKING", "CHECKING"]], { ready_by: READY_BY.toISOString() }), EN, "en", now);
    expect([ahead.when, ahead.longer]).toEqual(["Usually ready by 14:38", false]);
    const past = dockWordsOf(run([["LOOKING", "CHECKING"]], { ready_by: READY_BY.toISOString() }), EN, "en", READY_BY.getTime() + 1);
    expect([past.when, past.longer]).toEqual(["Taking longer than usual", true]);
    // No measured time: nothing is said, never a guess.
    expect(dockWordsOf(run([["LOOKING", "CHECKING"]]), EN, "en", now).when).toBeNull();
  });

  it("while it waits, the state word, still, and no time", () => {
    const waiting = dockWordsOf(run([["LOOKING", "ARGUING"]], { state: "WAITING", waits_for: "OWN_DEBATES" } as Partial<RunProjection>), EN, "en", now);
    expect([waiting.line, waiting.working, waiting.when]).toEqual(["Waiting for your other question to finish first", false, null]);
  });
});

describe("where the bar is", () => {
  it("knows a debate's own page by its address, and which runs are still open", () => {
    expect(ownDebateOf("/debates/abc")).toBe("abc");
    expect(ownDebateOf("/debates/abc/")).toBe("abc");
    expect(ownDebateOf("/debates/abc/report")).toBeNull();
    expect(ownDebateOf("/debates")).toBeNull();
    expect(ownDebateOf(null)).toBeNull();
    expect(["QUEUED", "WAITING", "CLAIMED", "RUNNING", "HOLDING"].every((state) => runStillOpen(state as RunProjection["state"]))).toBe(true);
    expect(runStillOpen("SETTLED") || runStillOpen("FAILED")).toBe(false);
  });

  it("its words are in the catalogue, each count with its plural forms", () => {
    for (const key of ["label", "readyBy", "longer", "open", "done", "finished", "read", "close", "path", "stillWorking", "allPathsDone",
      "looking.one", "looking.other", "ready.one", "ready.other", "fell.one", "fell.other"]) {
      expect(EN[`v4.dock.${key}`], key).toBeTypeOf("string");
    }
  });
});
