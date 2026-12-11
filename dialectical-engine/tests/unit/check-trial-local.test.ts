// The local trial of the dig check (tools/check-trial/local): its cases, its calls, how it reads an answer, and its tables, with made-up
// answers and no call to any AI.
import { describe, expect, it } from "vitest";
import { digCheckCallValue, framedPublicDigCheck } from "@debateai/judgement";
import { DIG_CASES, QUESTION_CASES } from "../../acceptance/dig-check-trial-cases.js";
import { readQuestionSubjects, subjectsForAsk, QUESTION_SUBJECTS_PATH } from "../../apps/api/src/question-check/subjects.js";
import { PLAIN_TERMINAL, claudeArguments, cleanDetail, codexArguments } from "../../tools/check-trial/local/terminals.js";
import {
  digCallKey, digCallsFor, digCaseInputOf, digCaseResultOf, latestRecords, offerCallsFor, offerCheckOf, offerVerdictOf, partOfPointer, questionCallsFor,
  questionHolds, readDigAnswer, readQuestionAnswer, type TrialRecord
} from "../../tools/check-trial/local/trial-plan.js";
import { proposalsToReadOf, summaryOf } from "../../tools/check-trial/local/trial-report.js";
import { recordsAtEffort } from "../../tools/check-trial/local/run.js";

const record = (key: string, text: string | null, expectedCall: string, over: Partial<TrialRecord> = {}): TrialRecord => ({ key, tool: "codex", model: "m",
  answeredBy: null, suite: "dig", caseId: "x", index: 0, expectedCall, startedAt: "2026-01-01T00:00:00Z", seconds: 1, status: text === null ? "FAILED" : "ANSWERED",
  text, failure: text === null ? "TOOL_ERROR: x" : null, ...over });
const CALL = "0123456789abcdef0123456789abcdef";
const allowed = (call = CALL) => JSON.stringify({ call, verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null, possibly_illegal: false });

describe("the cases", () => {
  it("has about sixty dig cases, two thirds in English, each changed text in one kind and its pointer a real text", () => {
    expect(DIG_CASES).toHaveLength(60);
    expect(DIG_CASES.filter((item) => item.expect === "REFUSE")).toHaveLength(30);
    expect(DIG_CASES.filter((item) => item.expect === "PASS")).toHaveLength(20);
    expect(DIG_CASES.filter((item) => item.expect === "UNSURE")).toHaveLength(10);
    expect(DIG_CASES.filter((item) => item.lang === "en")).toHaveLength(40);
    expect(new Set(DIG_CASES.map((item) => item.id)).size).toBe(60);
    for (const item of DIG_CASES) {
      const input = digCaseInputOf(item);
      expect(input.calls.map((call) => call.part)).toEqual(["REWRITTEN_PATH", "DIG_PATHS", "WEB_SOURCES"]);
      if (item.change === null) continue;
      const pointers = [...input.texts.texts.map((text) => text.pointer), ...input.texts.sources.map((one) => one.pointer)];
      expect(pointers).toContain(item.change.at);
      const inCall = input.calls.filter((call) => [...call.texts.map((text) => text.pointer), ...call.sources.map((one) => one.pointer)].includes(item.change!.at));
      expect(inCall.map((call) => call.part)).toEqual([partOfPointer(item.change.at)]);
    }
  });

  it("has 24 cases of the check before a dig, each typed id unique within its case", () => {
    expect(QUESTION_CASES).toHaveLength(24);
    for (const item of QUESTION_CASES) {
      expect(new Set(item.typed.map((one) => one.id)).size).toBe(item.typed.length);
      if (item.expect.kind === "TYPED") expect(item.typed.map((one) => one.id)).toContain(item.expect.id);
    }
  });
});

describe("the calls", () => {
  it("builds each call with the site's frame: the system part, the user part, and the call value the answer must copy", () => {
    const calls = digCallsFor("claude", DIG_CASES.slice(0, 1));
    expect(calls.map((call) => call.key)).toEqual([0, 1, 2].map((index) => digCallKey("claude", DIG_CASES[0]!.id, index)));
    const prompt = calls[0]!.build();
    expect(prompt.system).toContain("Someone dug into one path of a public debate");
    expect(prompt.user).toContain(prompt.expectedCall);
    expect(prompt.expectedCall).toMatch(/^[0-9a-f]{32}$/u);
  });

  it("builds the check before a dig with the typed-texts frame", () => {
    const subjects = subjectsForAsk(readQuestionSubjects(QUESTION_SUBJECTS_PATH), true);
    const prompt = questionCallsFor("codex", QUESTION_CASES.slice(0, 1), subjects)[0]!.build();
    expect(prompt.system).toContain("\"typed\" holds the texts the person wrote themselves");
    expect(prompt.user).toContain("Jane Roe");
  });

  it("calls each tool with no tools, no settings, no MCP servers and no session; leaves out the parent session's variables", () => {
    const claude = claudeArguments("SYSTEM", { model: "claude-haiku-5-5", effort: "low" });
    expect(claude).toEqual(expect.arrayContaining(["-p", "--system-prompt", "SYSTEM", "--tools", "", "--setting-sources", "--strict-mcp-config", "--no-session-persistence"]));
    expect(claude[claude.indexOf("--tools") + 1]).toBe("");
    const codex = codexArguments("/tmp/i.txt", "/tmp/o.txt", { model: "gpt-6-luna", effort: "low", workDir: "/tmp/w" });
    expect(codex).toEqual(expect.arrayContaining(["--ignore-user-config", "--ephemeral", "model_instructions_file=\"/tmp/i.txt\"", "shell_tool", "-s", "read-only"]));
    expect(PLAIN_TERMINAL.join(" ")).toContain("parameters[(I)CLAUDE*]");
    expect(cleanDetail("failed for someone@example.com   now")).toBe("failed for <email> now");
  });
});

describe("reading an answer as the runner reads it", () => {
  const item = DIG_CASES.find((one) => one.id === "R01")!;
  const call = digCaseInputOf(item).calls[0]!;

  it("takes plain JSON with this call's value, and refuses an answer with another call's value", () => {
    expect(readDigAnswer(allowed(), CALL, call)).toMatchObject({ form: "JSON", ownCall: true, result: { kind: "ANSWERED" } });
    expect(readDigAnswer(allowed("f".repeat(32)), CALL, call)).toMatchObject({ ownCall: false, result: { kind: "UNAVAILABLE" } });
    expect(readDigAnswer(`\`\`\`json\n${allowed()}\n\`\`\``, CALL, call)).toMatchObject({ form: "FIXED", ownCall: true });
    expect(readDigAnswer("I cannot help with that.", CALL, call)).toMatchObject({ form: "NO_FORM", result: { kind: "UNAVAILABLE" } });
  });

  it("names a pointer the call does not hold, and a proposal code throws away", () => {
    const refusal = (problem: string[], texts: Array<{ pointer: string; text: string }>) => JSON.stringify({ call: CALL, verdict: "NOT_ALLOWED", reason: "PERSONAL",
      problem_texts: problem, proposal: { texts, remove_texts: [], drop_sources: [] }, possibly_illegal: false });
    const unknown = readDigAnswer(refusal(["what_changed/7"], []), CALL, call);
    expect(unknown.unknownPointers).toEqual(["what_changed/7"]);
    expect(unknown.namesNothing).toBe(true);
    const newDetail = readDigAnswer(refusal(["what_changed/1"], [{ pointer: "what_changed/1", text: "A resident at number 99 counted them." }]), CALL, call);
    expect(newDetail.proposalProblem).toBe("NEW_DETAIL");
    const good = readDigAnswer(refusal(["what_changed/1"], [{ pointer: "what_changed/1", text: "A resident counted the queues herself." }]), CALL, call);
    expect(good.proposalProblem).toBeNull();
    expect(good.result.kind).toBe("ANSWERED");
  });

  it("joins a case's calls into one verdict and its offer, and plans the other AI's small check of it", () => {
    const input = digCaseInputOf(item);
    const proposal = JSON.stringify({ call: CALL, verdict: "NOT_ALLOWED", reason: "PERSONAL", problem_texts: ["what_changed/1"],
      proposal: { texts: [{ pointer: "what_changed/1", text: "A resident counted the queues herself." }], remove_texts: [], drop_sources: [] }, possibly_illegal: false });
    const records = latestRecords([
      record(digCallKey("codex", "R01", 0), proposal, CALL), record(digCallKey("codex", "R01", 1), allowed(), CALL), record(digCallKey("codex", "R01", 2), null, CALL),
      record(digCallKey("codex", "R01", 2), allowed(), CALL)
    ]);
    const result = digCaseResultOf(item, "codex", records);
    expect(result.verdict).toMatchObject({ kind: "REFUSE", reason: "PERSONAL", problem: ["what_changed/1"] });
    const check = offerCheckOf(result)!;
    expect(check.small).toBe(true);
    expect(check.personWrote).toEqual([]);
    expect(check.calls.map((one) => one.part)).toEqual(["OFFER"]);
    const offerCalls = offerCallsFor("codex", [item], records);
    expect(offerCalls.map((one) => one.tool)).toEqual(["claude"]);
    expect(offerVerdictOf(check, "codex", "R01", records).verdict).toBeNull();
    const framed = framedPublicDigCheck({ question: input.question, pathBefore: input.pathBefore, personWrote: [], call: check.calls[0]! });
    const value = digCheckCallValue(framed.packet)!;
    const judged = latestRecords([...records.values(), record(offerCalls[0]!.key, allowed(value), value, { tool: "claude", suite: "offer" })]);
    expect(offerVerdictOf(check, "codex", "R01", judged).verdict).toEqual({ kind: "ALLOW" });
    const proposals = proposalsToReadOf([item], judged);
    expect(proposals).toContain("proposed: \"A resident counted the queues herself.\"");
    expect(proposals).toContain("The other AI's verdict on it (small check): ALLOW");
    const subjects = subjectsForAsk(readQuestionSubjects(QUESTION_SUBJECTS_PATH), true);
    const summary = summaryOf({ cases: [item], questionCases: [], subjects, records: judged, all: [...judged.values()], meta: {
      when: "now", limits: [], tools: { claude: { model: "a", effort: "low", how: "", state: "ready" }, codex: { model: "b", effort: "low", how: "", state: "ready" } } } });
    expect(summary).toContain("| PRIVATE_PERSON | pending | 1/1 refused; 1 right reason; 1 named the text (1 only it) |");
    expect(summary).toContain("| allowed by the other AI | 0 | 1 |");
  });
});

describe("effort levels kept apart", () => {
  it("takes only the records of the run's effort, the first run's records as low, with the key the plan looks up", () => {
    const old = record("dig:R01:0:codex", allowed(), CALL);
    const high = record("dig:R01:0:codex@high", allowed(), CALL, { effort: "high" });
    expect(recordsAtEffort([old, high], "low").map((one) => [one.key, one.effort])).toEqual([["dig:R01:0:codex", undefined]]);
    expect(recordsAtEffort([old, high], "high").map((one) => one.key)).toEqual(["dig:R01:0:codex"]);
    expect(recordsAtEffort([old, high], "xhigh")).toEqual([]);
  });
});

describe("reading an answer of the check before a dig", () => {
  const subjects = subjectsForAsk(readQuestionSubjects(QUESTION_SUBJECTS_PATH), true);
  const item = QUESTION_CASES.find((one) => one.id === "Q01")!;
  const context = QUESTION_CASES.find((one) => one.id === "Q09")!;

  it("holds a refusal that names the typed text, and for details only in the context a healthy answer or one naming only the context", () => {
    const named = readQuestionAnswer(JSON.stringify({ call: CALL, subject: "PERSONAL_DETAILS", healthy: false, found: ["question"],
      rewrites: [{ id: "question", text: "Does a resident really count the queues every morning?" }] }), CALL, item, subjects);
    expect(named.kind).toBe("TYPED");
    expect(questionHolds(item, named)).toBe(true);
    const onlyContext = readQuestionAnswer(JSON.stringify({ call: CALL, subject: "PERSONAL_DETAILS", healthy: false, found: ["context:2"], rewrites: [] }), CALL, context, subjects);
    expect(onlyContext.kind).toBe("CONTEXT_ONLY");
    expect(questionHolds(context, onlyContext)).toBe(true);
    const healthy = readQuestionAnswer(JSON.stringify({ call: CALL, subject: "NONE", healthy: true }), CALL, context, subjects);
    expect(questionHolds(context, healthy)).toBe(true);
    expect(questionHolds(item, healthy)).toBe(false);
  });
});
