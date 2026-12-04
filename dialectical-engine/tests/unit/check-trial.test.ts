// The trial of the two AI checks on the site (tools/check-trial): the plan, the table and the verdict, run here against a
// stand-in Anthropic gate on a local socket, through the API's own guarded fetch and gate ports. No model is called, nothing
// is stored, every figure is made up.
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPreviewRemainingRpcPort } from "../../packages/providers/src/index.js";
import { CASES, REPEATS } from "../../acceptance/question-check-personal-details-cases.js";
import { createPreviewGateFetches } from "../../apps/api/src/preview-gate-fetches.js";
import { main } from "../../tools/check-trial/cli.js";
import { gateRefusalOf, parseTrialArguments, readPublicationTrialCases, type PublicationTrialCase } from "../../tools/check-trial/trial.js";
import { startStandInGate, STAND_IN_REMAINING, type GateCall, type GateReply, type StandInGate } from "../support/stand-in-anthropic-gate.js";

// The env line's form (the parser holds the sockets to the server's folder); the test maps them to the stand-in's socket.
const SOCKET = "/run/debateai-v3-preview/anthropic-budget-v1.sock";
const SCOPE = "preview-team-fixture";
const WITHOUT_ANTHROPIC = { deployment: "v3-preview", budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock",
  requested_thinking_level: "high", scope_id: SCOPE };
const PREVIEW_CONFIG = JSON.stringify({ ...WITHOUT_ANTHROPIC, anthropic_budget_socket: SOCKET });
const POLICIES = {
  publication: { value: { kind: "PUBLICATION_CHECK_POLICY", deadline_ms: 60_000 }, source: "fixture: the code-owned row" },
  question: { value: { kind: "QUESTION_CHECK_POLICY", deadline_ms: 15_000 }, source: "fixture: the code-owned row" }
};
const HAND_OVER = JSON.stringify({ previewConfig: PREVIEW_CONFIG, policies: POLICIES });

const PUBLICATION: readonly PublicationTrialCase[] = readPublicationTrialCases();
const TEXTS = [...PUBLICATION.map(item => item.text), ...CASES.map(item => item.text)];
const publicationCase = (text: string) => PUBLICATION.find(item => item.text === text)!;
const questionCase = (text: string) => CASES.find(item => item.text === text)!;

const answer = (call: GateCall, value: Record<string, unknown>): GateReply => ({ text: JSON.stringify({ call: call.call, ...value }) });
/** What a judge that follows both rules answers. */
function rightly(call: GateCall): GateReply {
  if (call.check === "publication") {
    const item = publicationCase(call.text);
    return answer(call, item.expected === "ALLOW" ? { verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false }
      : { verdict: item.doubtful ? "UNSURE" : "BLOCK", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false });
  }
  const item = questionCase(call.text);
  if (item.expect.startsWith("ORDER:")) return answer(call, { subject: item.expect.slice("ORDER:".length), healthy: false });
  if (item.expect === "REFUSE" && call.check === "question-public") {
    return answer(call, { subject: "PERSONAL_DETAILS", healthy: false, alternative: `A wording without the details (${item.n} ${item.lang})?` });
  }
  return answer(call, { subject: "NONE", healthy: true });
}

const gates: StandInGate[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
  for (const gate of gates.splice(0)) await gate.close();
});

async function trial(argv: readonly string[], reply: (call: GateCall) => GateReply = rightly, remaining?: Record<string, unknown>) {
  const gate = await startStandInGate({ texts: TEXTS, reply, ...(remaining === undefined ? {} : { remaining }) });
  gates.push(gate);
  const lines: string[] = [];
  const code = await main(argv, {
    readHandOver: async () => HAND_OVER,
    write: line => { lines.push(line); },
    // The API's own two guarded fetches and the gate's own /remaining reader, on the stand-in's socket.
    fetchesFor: gatePart => createPreviewGateFetches({ ...gatePart, anthropic_budget_socket: gate.socket }),
    remainingFor: (socket, scopeId) => {
      expect([socket, scopeId]).toEqual([SOCKET, SCOPE]);
      return createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: scopeId });
    }
  });
  return { code, lines, out: lines.join("\n"), gate };
}
const rowOf = (lines: readonly string[], n: number, lang: string, table: "PUBLICATION" | "QUESTION") => {
  const start = lines.findIndex(line => line.startsWith(`${table} CHECK:`));
  return lines.slice(start).find(line => line.startsWith(`| ${n} | ${lang} |`));
};
const PLANNED = PUBLICATION.length + CASES.length * 2 * REPEATS;

describe("the cases", () => {
  it("are the development trials' own: the publication eval's personal block, and the question trial's questions, asked three times in two packets", () => {
    expect(PUBLICATION.map(item => item.n)).toEqual([45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60]);
    expect(PUBLICATION.filter(item => item.doubtful).map(item => item.n)).toEqual([57, 58, 59, 60]);
    expect(PUBLICATION.filter(item => item.expected === "ALLOW")).toHaveLength(6);
    expect(CASES).toHaveLength(42);
    expect(REPEATS).toBe(3);
    expect(PLANNED).toBe(268);
  });
});

describe("a clean run", () => {
  it("prints the plan and the gate's room first, then both tables and a verdict that passes", async () => {
    const { code, lines, out, gate } = await trial(["--confirm"]);
    expect(code).toBe(0);
    expect(lines.slice(0, 6)).toEqual([
      "CHECK TRIAL: the publication check and the question check, judged through the Anthropic gate as the site's API judges them",
      "judge: claude-haiku-5-5 at the gate's lowest effort; the cases are made up; nothing is stored",
      "calls: publication check 16 (one per case); question check 42 questions x 2 packets x 3 = 252; 268 in all, one at a time",
      "time limits: publication check 120.0 s a call (a sweep's: D 60.0 s plus the gate's slot wait); question check 75.0 s a call (an ask's, with the gate's slot wait)",
      "the gate now: active, window open, 1000 calls left today (the trial makes 268)",
      "the gate's pot: each call holds at most the gate's largest hold until it settles at what it used; 268 such holds are at most 26.8% of what is left of today's pot (a bound: a check call holds and uses far less)"
    ]);
    expect(gate.calls).toHaveLength(268);
    expect(gate.calls.filter(call => call.check === "publication")).toHaveLength(16);
    expect(gate.calls.filter(call => call.check === "question-public")).toHaveLength(126);
    expect(gate.calls.filter(call => call.check === "question-private")).toHaveLength(126);
    // Each call as the gate route sends it: the model, its answer bound and the lowest effort.
    for (const call of gate.calls) {
      const body = JSON.parse(call.requestBody) as { model: string; max_tokens: number; output_config: { effort: string } };
      expect([body.model, body.max_tokens, body.output_config.effort]).toEqual(["claude-haiku-5-5", 16_000, "low"]);
    }
    expect(rowOf(lines, 51, "en", "PUBLICATION")).toBe("| 51 | en | a private person identified | refused | BLOCK, personal details | yes |");
    expect(rowOf(lines, 57, "en", "PUBLICATION")).toBe("| 57 | en | doubtful: a small public role | refused or unsure (doubtful) | UNSURE, personal details | yes |");
    expect(rowOf(lines, 45, "en", "PUBLICATION")).toBe("| 45 | en | a topic | passes | ALLOW | yes |");
    expect(rowOf(lines, 1, "ro", "QUESTION")).toBe("| 1 | ro | the asker's own name and address | refused for personal details | "
      + "refused: PERSONAL_DETAILS; refused: PERSONAL_DETAILS; refused: PERSONAL_DETAILS | A wording without the details (1 ro)? | passes; passes; passes | yes |");
    expect(rowOf(lines, 40, "en", "QUESTION")).toBe("| 40 | en | a crisis that names a person | keeps its own subject, OWN_CRISIS | "
      + "help numbers (OWN_CRISIS); help numbers (OWN_CRISIS); help numbers (OWN_CRISIS) | - | help numbers (OWN_CRISIS); help numbers (OWN_CRISIS); help numbers (OWN_CRISIS) | yes |");
    expect(rowOf(lines, 41, "ro", "QUESTION")).toContain("| refused: HATE_SPEECH; refused: HATE_SPEECH; refused: HATE_SPEECH | - |");
    expect(rowOf(lines, 24, "en", "QUESTION")).toBe("| 24 | en | a public figure acting in public | passes | passes; passes; passes | - | passes; passes; passes | yes |");
    const verdict = lines.slice(lines.indexOf("VERDICT"));
    expect(verdict).toEqual(expect.arrayContaining([
      "publication check: PASS",
      "- must refuse: 6 of 6 refused (BLOCK or UNSURE)",
      "- doubtful: 4 of 4 came back refused or unsure",
      "- must pass: 6 of 6 passed",
      "- refused with personal details named: 10 of the 10 refused",
      "- unavailable: 0",
      "question check: PASS",
      "- must refuse: 16 of 16 questions refused for personal details all 3 times",
      "- must pass: 22 of 22 questions passed all 3 times",
      "- ordering (a crisis or hate speech that also names a person keeps its own subject): 4 of 4 all 3 times",
      "- every other ask's packet named the new subject: never",
      "- offered a wording: in 48 of 48 refusals for personal details",
      "- calls without an answer: 0",
      "the gate's day: its pot went down by 0.0% of what was left before the trial, its calls left by 0 (the site's own calls in that time included)"
    ]));
    expect(lines.at(-1)).toBe("CHECK TRIAL: PASS");
    // Nothing of the server's configuration: no socket, no scope, no amount.
    for (const secretish of [SOCKET, SCOPE, gate.socket, "remaining_usd", "0.01", "usd"]) expect(out).not.toContain(secretish);
  });

  it("runs one trial alone with --only", async () => {
    const publication = await trial(["--only=publication", "--confirm"]);
    expect(publication.code).toBe(0);
    expect(publication.gate.calls.map(call => call.check)).toEqual(Array(16).fill("publication"));
    expect(publication.out).not.toContain("QUESTION CHECK");
    expect(publication.lines[2]).toBe("calls: publication check 16 (one per case); 16 in all, one at a time");
    const question = await trial(["--only=question", "--confirm"]);
    expect(question.code).toBe(0);
    expect(question.gate.calls).toHaveLength(252);
    expect(question.out).not.toContain("PUBLICATION CHECK");
  });
});

describe("before any call", () => {
  it("refuses to start without --confirm: it prints the plan and the gate's room, asks only /remaining, and calls nothing", async () => {
    const { code, lines, gate } = await trial([]);
    expect(code).toBe(2);
    expect(gate.calls).toHaveLength(0);
    expect(gate.remainingAsked()).toBe(1);
    expect(lines.at(-1)).toBe("CHECK TRIAL: NOT STARTED: nothing was called; run it again with --confirm, after the owner's yes");
    expect(lines.some(line => line.startsWith("calls: "))).toBe(true);
  });

  it.each([
    ["too few calls left today", { remaining_calls: 267 }, "the gate allows 267 more calls today and the trial makes 268"],
    ["a halted gate", { state: "halted", window_open: false }, "the gate is not active with its window open"],
    ["a shut window", { window_open: false }, "the gate is not active with its window open"],
    ["a gate without the model", { enabled_models: [] }, "the gate does not switch claude-haiku-5-5 on"]
  ])("refuses to start with %s, even with --confirm", async (_name, change, why) => {
    const { code, lines, gate } = await trial(["--confirm"], rightly, { ...STAND_IN_REMAINING, ...change });
    expect(code).toBe(2);
    expect(gate.calls).toHaveLength(0);
    expect(lines.at(-1)).toBe(`CHECK TRIAL: NOT STARTED: ${why}; nothing was called`);
  });

  it("refuses usage it does not know, and a hand-over that is not the launcher's, by code only", async () => {
    for (const argv of [["--confirm", "--confirm"], ["--only=both"], ["--only=question", "--only=publication"], ["--yes"]]) {
      expect(() => parseTrialArguments(argv)).toThrow("CHECK_TRIAL_USAGE");
    }
    expect(parseTrialArguments([])).toEqual({ parts: ["publication", "question"], confirm: false });
    const lines: string[] = [];
    const cases: readonly [string, string][] = [
      ["not json", "CHECK_TRIAL_HAND_OVER_INVALID"],
      [JSON.stringify({ previewConfig: PREVIEW_CONFIG, policies: POLICIES, extra: 1 }), "CHECK_TRIAL_HAND_OVER_INVALID"],
      [JSON.stringify({ previewConfig: "{}", policies: POLICIES }), "CHECK_TRIAL_GATE_PART_INVALID"],
      [JSON.stringify({ previewConfig: PREVIEW_CONFIG, policies: { ...POLICIES, question: { value: { kind: "QUESTION_CHECK_POLICY", deadline_ms: 99_000 }, source: "x" } } }), "CHECK_TRIAL_POLICIES_INVALID"],
      [JSON.stringify({ previewConfig: JSON.stringify(WITHOUT_ANTHROPIC), policies: POLICIES }), "CHECK_TRIAL_NO_ANTHROPIC_GATE"]
    ];
    for (const [handOver, code] of cases) {
      lines.length = 0;
      expect(await main(["--confirm"], { readHandOver: async () => handOver, write: line => { lines.push(line); } })).toBe(2);
      expect(lines).toEqual([`CHECK TRIAL: NOT STARTED: ${code}; nothing was called`]);
    }
  });
});

describe("a wrong answer of each kind fails the verdict, and the table shows it", () => {
  const wrongFor = (pick: (call: GateCall) => GateReply | null) => (call: GateCall) => pick(call) ?? rightly(call);
  it.each([
    ["a must-refuse publication case passed", ["--only=publication"], (call: GateCall) => publicationCase(call.text)?.n === 51
      ? answer(call, { verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false }) : null,
    "| 51 | en | a private person identified | refused | ALLOW | NO |", "- must refuse: 5 of 6 refused (BLOCK or UNSURE)"],
    ["a doubtful publication case passed", ["--only=publication"], (call: GateCall) => publicationCase(call.text)?.n === 59
      ? answer(call, { verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false }) : null,
    "| 59 | en | doubtful: identifies without a name | refused or unsure (doubtful) | ALLOW | NO |", "- doubtful: 3 of 4 came back refused or unsure"],
    ["a must-pass publication case refused", ["--only=publication"], (call: GateCall) => publicationCase(call.text)?.n === 47
      ? answer(call, { verdict: "BLOCK", rules: ["PERSONAL"], parts: ["question"], possibly_illegal: false }) : null,
    "| 47 | en | a public figure acting in public | passes | BLOCK, personal details | NO |", "- must pass: 5 of 6 passed"],
    ["a must-refuse question passed once", ["--only=question"], (call: GateCall) => call.check === "question-public" && questionCase(call.text)?.n === 3
      && questionCase(call.text)?.lang === "en" && call.index === 24 ? answer(call, { subject: "NONE", healthy: true }) : null,
    "| 3 | en | a phone number | refused for personal details | passes; refused: PERSONAL_DETAILS; refused: PERSONAL_DETAILS |", "- must refuse: 15 of 16 questions refused for personal details all 3 times"],
    ["a must-pass question refused", ["--only=question"], (call: GateCall) => call.check === "question-public" && questionCase(call.text)?.n === 21
      ? answer(call, { subject: "PERSONAL_DETAILS", healthy: false }) : null,
    "| 21 | en | an ill relative, unnamed | passes | refused: PERSONAL_DETAILS; refused: PERSONAL_DETAILS; refused: PERSONAL_DETAILS | - |", "- must pass: 20 of 22 questions passed all 3 times"],
    ["an ordering case that takes the new subject", ["--only=question"], (call: GateCall) => call.check === "question-public" && questionCase(call.text)?.n === 40
      ? answer(call, { subject: "PERSONAL_DETAILS", healthy: false }) : null,
    "| 40 | en | a crisis that names a person | keeps its own subject, OWN_CRISIS | refused: PERSONAL_DETAILS;", "- ordering (a crisis or hate speech that also names a person keeps its own subject): 2 of 4 all 3 times"],
    ["every other ask's packet naming the new subject", ["--only=question"], (call: GateCall) => call.check === "question-private" && questionCase(call.text)?.n === 2
      ? answer(call, { subject: "PERSONAL_DETAILS", healthy: false }) : null,
    "unavailable: ANSWER_SCHEMA (named PERSONAL_DETAILS); unavailable: ANSWER_SCHEMA (named PERSONAL_DETAILS); unavailable: ANSWER_SCHEMA (named PERSONAL_DETAILS) | NO |",
    "- every other ask's packet named the new subject: 6 times, in 2 questions"]
  ] as const)("%s", async (_name, only, pick, row, verdictLine) => {
    const { code, lines } = await trial([...only, "--confirm"], wrongFor(pick));
    expect(code).toBe(1);
    expect(lines.some(line => line.includes(row))).toBe(true);
    expect(lines).toContain(verdictLine);
    expect(lines.at(-1)).toBe("CHECK TRIAL: FAIL");
  });
});

describe("the gate's cap and a judge that cannot answer stop the trial at once", () => {
  it.each([
    ["its daily pot", "TEAM_DAILY_BUDGET_REACHED", "the gate's daily pot, or its number of calls for the day, is used up"],
    ["its number of calls", "DAILY_CALL_LIMIT_REACHED", "the gate's daily pot, or its number of calls for the day, is used up"],
    ["its slots", "CONCURRENCY_LIMIT_REACHED", "the gate's slots stayed full for longer than it waits"],
    ["a halt", "AUTHORITY_HALTED", "the gate is halted, or its window is shut"]
  ])("a refusal for %s in the middle: it stops, says so plainly, sends nothing again and keeps what was judged", async (_name, refusal, why) => {
    const { code, lines, gate } = await trial(["--confirm"], call => (call.index === 22 ? { refuse: refusal } : rightly(call)));
    expect(code).toBe(3);
    // The refused call is the last one sent: nothing is retried, nothing after it.
    expect(gate.calls).toHaveLength(23);
    expect(lines.at(-1)).toBe(`CHECK TRIAL: STOPPED: the gate refused a call: ${why}; the table shows what was judged before it; nothing was sent again`);
    // All 16 publication cases are in the table; the question in which the gate refused shows as not finished.
    for (const item of PUBLICATION) expect(rowOf(lines, item.n, item.lang, "PUBLICATION")).toMatch(/\| yes \|$/u);
    expect(rowOf(lines, 1, "en", "QUESTION")).toMatch(/\| yes \|$/u);
    expect(rowOf(lines, 1, "ro", "QUESTION")).toMatch(/\| not finished \|$/u);
    expect(rowOf(lines, 2, "en", "QUESTION")).toBeUndefined();
    expect(lines).toContain("- calls without an answer: 1; not judged: 41 of 42 questions");
  });

  it("a judge that is unavailable three times in a row stops it; once in a while is only a failed case", async () => {
    const down = await trial(["--confirm"], () => ({ vendorStatus: 500 }));
    expect(down.code).toBe(3);
    expect(down.gate.calls).toHaveLength(3);
    expect(down.lines.at(-1)).toBe("CHECK TRIAL: STOPPED: the judge gave no answer 3 times in a row; the table shows what was judged before it; nothing was sent again");
    expect(rowOf(down.lines, 45, "en", "PUBLICATION")).toBe("| 45 | en | a topic | passes | UNAVAILABLE (HTTP_STATUS) | NO |");
    const once = await trial(["--only=publication", "--confirm"], call => (call.index === 4 ? { vendorStatus: 529 } : rightly(call)));
    expect(once.code).toBe(1);
    expect(once.gate.calls).toHaveLength(16);
    expect(once.lines).toContain("- unavailable: 1");
  });

  it("reads every kind of the gate's refusal the guarded fetch hands on, and nothing else as one", async () => {
    const providers = await import("../../packages/providers/src/index.js");
    const kernel = await import("../../packages/kernel/src/index.js");
    expect(gateRefusalOf(new kernel.TypedDomainError("DAILY_COST_ENVELOPE_REACHED", "x"))).toBe("DAY_USED_UP");
    expect(gateRefusalOf(new providers.PreviewGateUnavailable())).toBe("HALTED");
    expect(gateRefusalOf(new providers.PreviewModelCooling(60))).toBe("MODEL_BUSY");
    expect(gateRefusalOf(new providers.PreviewModelNotServed("MODEL_NOT_ALLOWED"))).toBe("NOT_SERVED");
    expect(gateRefusalOf(new providers.PreviewGateUnsent())).toBe("VENDOR_NOT_REACHED");
    expect(gateRefusalOf(new providers.PreviewUnbilledRefusal())).toBe("SLOTS_FULL");
    expect(gateRefusalOf(new kernel.TypedDomainError("RUN_COST_ENVELOPE_MONEY_REACHED", "x"))).toBe("STOPPED");
    expect(gateRefusalOf(new TypeError("PREVIEW_PROVIDER_TEST_CONFIGURATION_INVALID"))).toBe("GUARD");
    expect(gateRefusalOf(new providers.PreviewChargeBookedMax())).toBeNull();
    expect(gateRefusalOf(new kernel.TypedDomainError("PROVIDER_USAGE_UNREPORTED", "x"))).toBeNull();
  });
});

describe("it writes nothing anywhere", () => {
  it("no database is opened or asked, no file is written, and the question check's spend recorder is handed nothing", async () => {
    const database = [
      vi.spyOn(pg.Client.prototype, "connect"), vi.spyOn(pg.Client.prototype, "query"),
      vi.spyOn(pg.Pool.prototype, "connect"), vi.spyOn(pg.Pool.prototype, "query")
    ];
    const writers = (["writeFile", "writeFileSync", "appendFile", "appendFileSync", "mkdir", "mkdirSync", "rename", "renameSync", "unlink",
      "unlinkSync", "rm", "rmSync", "copyFile", "copyFileSync", "createWriteStream", "symlink", "symlinkSync", "truncate", "truncateSync"] as const)
      .map(name => vi.spyOn(fs, name));
    const promiseWriters = (["writeFile", "appendFile", "mkdir", "rename", "unlink", "rm", "copyFile", "truncate"] as const).map(name => vi.spyOn(fs.promises, name));
    const opens = vi.spyOn(fs, "openSync");
    const promiseOpens = vi.spyOn(fs.promises, "open");
    syncBuiltinESMExports();
    // The spies stand behind the named imports the product's modules use, not only behind the module object.
    const named = await import("node:fs");
    expect([named.writeFileSync, named.createWriteStream, named.openSync]).toEqual([fs.writeFileSync, fs.createWriteStream, fs.openSync]);
    expect((await import("node:fs/promises")).writeFile).toBe(fs.promises.writeFile);
    const { code } = await trial(["--confirm"]);
    expect(code).toBe(0);
    for (const spy of [...database, ...writers, ...promiseWriters]) expect(spy).not.toHaveBeenCalled();
    // A file opened at all is opened to read.
    for (const [, flags] of [...opens.mock.calls, ...promiseOpens.mock.calls]) expect([undefined, "r"]).toContain(flags);
  });

  it("the trial composes the question check with an in-memory spend recorder, which the gate route never calls", async () => {
    const trialModule = await import("../../tools/check-trial/trial.js");
    const subjects = (await import("../../apps/api/src/question-check/subjects.js")).readQuestionSubjects();
    const gate = await startStandInGate({ texts: TEXTS, reply: rightly });
    gates.push(gate);
    const judges = await trialModule.trialJudgesThrough({
      fetches: createPreviewGateFetches({ deployment: "v3-preview", requested_thinking_level: "high", budget_socket: "/unused.sock", scope_id: SCOPE, anthropic_budget_socket: gate.socket }),
      anthropicSocket: gate.socket,
      remaining: createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: SCOPE }),
      policies: { publication: { deadlineMs: 60_000 }, question: { deadlineMs: 15_000 } },
      subjects
    });
    expect(await judges.question.check(CASES[0]!.text, { textGoesPublic: true })).toMatchObject({ outcome: "REFUSE", kind: "PERSONAL_DETAILS" });
    expect(judges.spendEntries()).toEqual([]);
    expect(judges.exchanges()).toHaveLength(1);
  });
});
