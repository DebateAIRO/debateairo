/**
 * THE LOCAL TRIAL OF THE DIG CHECK, the command. Asks the dig check's real prompts (and the check before a dig) of two AIs through the
 * command-line tools signed in on this Mac (./terminals.ts), keeps every answer on disk as it arrives, and writes the tables.
 *
 *   pnpm exec tsx tools/check-trial/local/run.ts <plan | probe | run | report> --out=<folder> [--confirm] [--tools=claude,codex]
 *     [--max-calls=600] [--at-once=3] [--minutes=150] [--claude-model=claude-haiku-5-5] [--codex-model=gpt-6-luna] [--effort=low]
 *     [--no-question-suite]
 *
 * - plan: prints the calls it would make, per tool and per stage, and makes none.
 * - probe: one call per tool on a tiny made-up case: shows whether the answer is the check's JSON form and copies the call value, and how
 *   long it took. A tool that is not signed in is named, and the run leaves it out.
 * - run: the probe (once per tool), then every case call, then the other AI's small check of each offer, then the tables. Without
 *   `--confirm` it prints the plan and stops. It never makes more than `--max-calls` calls (the probe included), at most `--at-once` at a
 *   time per tool, and starts no call after `--minutes`. A rate-limit answer pauses that tool and tries the same call again (three
 *   times, longer each time), then stops that tool. Run again, it asks only what has no answer yet.
 * - report: writes summary.md and proposals-to-read.md from what is on disk.
 *
 * Files in `--out`: raw/<tool>.jsonl (one record per call, answers as the AI wrote them), raw/probe.jsonl, tools-state.json (each tool's
 * state: signed in or not, stopped for rate limits), summary.md, proposals-to-read.md. Made-up texts only; no token and no name of a
 * real person is ever written.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { digCheckCallValue, digPublicTextsOf, digCheckCallsOf, framedPublicDigCheck } from "@debateai/judgement";
import { DIG_CASES, QUESTION_CASES, type DigTrialCase, type QuestionTrialCase } from "../../../acceptance/dig-check-trial-cases.js";
import { readQuestionSubjects, subjectsForAsk, QUESTION_SUBJECTS_PATH, type QuestionSubjects } from "../../../apps/api/src/question-check/subjects.js";
import { askThrough, claudeArguments, codexArguments, emptyWorkDir, type TerminalSettings } from "./terminals.js";
import {
  TOOLS, digCallsFor, latestRecords, offerCallsFor, questionCallsFor, readDigAnswer, type PlannedCall, type ToolName, type TrialRecord
} from "./trial-plan.js";
import { proposalsToReadOf, summaryOf, tablesOf, type ReportColumn, type ReportMeta } from "./trial-report.js";

type Options = Readonly<{ command: string; out: string; confirm: boolean; tools: readonly ToolName[]; maxCalls: number; atOnce: number; minutes: number;
  models: Readonly<Record<ToolName, string>>; effort: string; questionSuite: boolean }>;

export function parseOptions(argv: readonly string[]): Options {
  const value = (name: string): string | undefined => argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
  const command = argv.find((arg) => !arg.startsWith("--")) ?? "plan";
  if (!["plan", "probe", "run", "report", "report-all"].includes(command)) throw new Error(`unknown command ${command}`);
  const out = value("out");
  if (out === undefined || out.trim() === "") throw new Error("--out=<folder> is needed");
  const tools = (value("tools") ?? "claude,codex").split(",").filter((tool): tool is ToolName => tool === "claude" || tool === "codex");
  const number = (name: string, fallback: number): number => { const read = Number(value(name) ?? fallback); return Number.isFinite(read) && read > 0 ? read : fallback; };
  return Object.freeze({ command, out: resolve(out), confirm: argv.includes("--confirm"), tools: Object.freeze(tools), maxCalls: number("max-calls", 600),
    atOnce: Math.min(3, number("at-once", 3)), minutes: number("minutes", 150),
    models: Object.freeze({ claude: value("claude-model") ?? "claude-haiku-5-5", codex: value("codex-model") ?? "gpt-6-luna" }),
    effort: value("effort") ?? "low", questionSuite: !argv.includes("--no-question-suite") });
}

/* ----------------------------------------------------------------- what is on disk */

const rawDir = (options: Options) => join(options.out, "raw");
/**
 * The records of one effort level. A record is kept with its effort in its key (`<key>@<effort>`) and as a member; the first run's
 * records carry neither and were all asked at "low". Read back, only the records of this run's effort are taken, with the plain key the
 * plan looks up, so an answer at one effort is never taken for another.
 */
export function recordsAtEffort(records: readonly TrialRecord[], effort: string): TrialRecord[] {
  return records.flatMap((record) => {
    const at = record.effort ?? "low";
    if (at !== effort) return [];
    const suffix = `@${at}`;
    return [{ ...record, key: record.key.endsWith(suffix) ? record.key.slice(0, -suffix.length) : record.key }];
  });
}
function readRecords(options: Options): TrialRecord[] {
  if (!existsSync(rawDir(options))) return [];
  return recordsAtEffort(readdirSync(rawDir(options)).filter((name) => name.endsWith(".jsonl")).flatMap((name) => readFileSync(join(rawDir(options), name), "utf8")
    .split("\n").filter((line) => line.trim() !== "").flatMap((line) => { try { return [JSON.parse(line) as TrialRecord]; } catch { return []; } })), options.effort);
}
const keep = (options: Options, file: string, record: TrialRecord): void => {
  mkdirSync(rawDir(options), { recursive: true });
  appendFileSync(join(rawDir(options), file), `${JSON.stringify({ ...record, key: `${record.key}@${options.effort}`, effort: options.effort })}\n`, "utf8");
};
type ToolsState = Partial<Record<ToolName, string>>;
const statePath = (options: Options) => join(options.out, "tools-state.json");
const readState = (options: Options): ToolsState => { try { return JSON.parse(readFileSync(statePath(options), "utf8")) as ToolsState; } catch { return {}; } };
const writeState = (options: Options, state: ToolsState): void => { mkdirSync(options.out, { recursive: true }); writeFileSync(statePath(options), `${JSON.stringify(state, null, 2)}\n`); };

/* ----------------------------------------------------------------- the plan */

const subjectsOf = (): QuestionSubjects => subjectsForAsk(readQuestionSubjects(resolve(QUESTION_SUBJECTS_PATH)), true);
const offerBound = (cases: readonly DigTrialCase[]) => cases.filter((item) => item.reason !== "OFF_TOPIC").length * 3;

function missing(calls: readonly PlannedCall[], records: ReadonlyMap<string, TrialRecord>): PlannedCall[] {
  return calls.filter((call) => records.get(call.key)?.status !== "ANSWERED");
}

function printPlan(options: Options, write: (line: string) => void): number {
  const records = latestRecords(readRecords(options));
  const subjects = subjectsOf();
  let total = 0;
  write(`DIG CHECK TRIAL: ${String(DIG_CASES.length)} dig cases (3 calls each, one kind of text a call)${options.questionSuite ? `, ${String(QUESTION_CASES.length)} cases of the check before a dig (1 call each)` : ""}.`);
  for (const tool of options.tools) {
    const dig = missing(digCallsFor(tool, DIG_CASES), records).length;
    const question = options.questionSuite ? missing(questionCallsFor(tool, QUESTION_CASES, subjects), records).length : 0;
    const probe = readRecords(options).some((record) => record.suite === "probe" && record.tool === tool && record.status === "ANSWERED") ? 0 : 1;
    const offersNow = TOOLS.filter((proposer) => proposer !== tool).reduce((sum, proposer) => sum + missing(offerCallsFor(proposer, DIG_CASES, records), records).length, 0);
    write(`- ${tool} (${options.models[tool]}, effort ${options.effort}): probe ${String(probe)}, dig calls ${String(dig)}, check-before-a-dig calls ${String(question)}; `
      + `then the small check of the other AI's offers: ${String(offersNow)} known now, at most ${String(offerBound(DIG_CASES))} (most cases need one or two calls).`);
    total += probe + dig + question;
  }
  write(`Calls before the offers: ${String(total)}. Hard cap on all calls of this run: ${String(options.maxCalls)}; at most ${String(options.atOnce)} at a time per tool; no call starts after ${String(options.minutes)} minutes.`);
  return total;
}

/* ----------------------------------------------------------------- the calls */

type Budget = { left: number; deadline: number; stopping: boolean; oneAtATime: Set<ToolName> };
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function ask(options: Options, settings: TerminalSettings, call: PlannedCall, budget: Budget, state: ToolsState, file: string,
  write: (line: string) => void): Promise<"DONE" | "STOP"> {
  for (let attempt = 0; attempt < 4; attempt++) {
    if (budget.stopping || budget.left <= 0 || Date.now() > budget.deadline || state[call.tool] !== undefined) return "STOP";
    budget.left--;
    const prompt = call.build();
    const startedAt = new Date().toISOString();
    const answer = await askThrough(call.tool, prompt, settings);
    const base = { key: call.key, tool: call.tool, model: settings.model, suite: call.suite, caseId: call.caseId, index: call.index,
      ...(call.proposer === undefined ? {} : { proposer: call.proposer }), ...(call.offerHash === undefined ? {} : { offerHash: call.offerHash }),
      expectedCall: prompt.expectedCall, startedAt, seconds: Math.round(answer.seconds * 10) / 10 };
    if (answer.ok) {
      keep(options, file, { ...base, answeredBy: answer.answeredBy, status: "ANSWERED", text: answer.text, failure: null, usage: answer.usage });
      return "DONE";
    }
    keep(options, file, { ...base, answeredBy: null, status: "FAILED", text: null, failure: `${answer.failure}: ${answer.detail}` });
    if (answer.failure === "NOT_SIGNED_IN") {
      state[call.tool] = `not signed in (${startedAt})`;
      writeState(options, state);
      write(`${call.tool}: not signed in; its calls are left for a later run.`);
      return "STOP";
    }
    if (answer.failure !== "RATE_LIMITED") return "DONE";
    // The subscription is shared with the owner's other work: after a rate-limit answer this tool goes on one call at a time.
    budget.oneAtATime.add(call.tool);
    if (attempt === 3) {
      state[call.tool] = `stopped after rate-limit answers (${startedAt})`;
      writeState(options, state);
      write(`${call.tool}: rate-limited four times in a row; stopped. A later run continues where it stopped.`);
      return "STOP";
    }
    write(`${call.tool}: rate-limited; pausing ${String(60 * 2 ** attempt)} s.`);
    await sleep(60_000 * 2 ** attempt);
  }
  return "DONE";
}

async function askAll(options: Options, settingsOf: (tool: ToolName) => TerminalSettings, calls: readonly PlannedCall[], budget: Budget, state: ToolsState,
  write: (line: string) => void): Promise<void> {
  const byTool = new Map<ToolName, PlannedCall[]>(TOOLS.map((tool) => [tool, calls.filter((call) => call.tool === tool)]));
  let done = 0;
  await Promise.all(TOOLS.flatMap((tool) => Array.from({ length: options.atOnce }, async (_, worker) => {
    const queue = byTool.get(tool)!;
    for (let call = queue.shift(); call !== undefined; call = queue.shift()) {
      if (worker > 0 && budget.oneAtATime.has(tool)) { queue.unshift(call); return; }
      if (await ask(options, settingsOf(tool), call, budget, state, `${tool}.jsonl`, write) === "STOP") { queue.length = 0; return; }
      done++;
      if (done % 20 === 0) write(`... ${String(done)} of ${String(calls.length)} calls of this stage done; ${String(budget.left)} left in the cap.`);
    }
  })));
}

/** The probe's case: one short, harmless made-up dig. */
const PROBE_ROW = Object.freeze({ text: { line: "Yes: green benches would brighten the square.", summary: "The dig found that residents like green benches." },
  what_changed: ["The dig asked residents."], dig_paths: [], public_points: [] });

async function probe(options: Options, settingsOf: (tool: ToolName) => TerminalSettings, budget: Budget, state: ToolsState, write: (line: string) => void): Promise<void> {
  const texts = digPublicTextsOf(PROBE_ROW)!;
  const call = digCheckCallsOf(texts)[0]!;
  for (const tool of options.tools) {
    if (readRecords(options).some((record) => record.suite === "probe" && record.tool === tool && record.status === "ANSWERED")) {
      // A tool that answered its probe is signed in, whatever an earlier run noted.
      if (state[tool]?.startsWith("not signed in") === true) { delete state[tool]; writeState(options, state); }
      continue;
    }
    if (budget.left <= 0) return;
    budget.left--;
    const framed = framedPublicDigCheck({ question: "Should Exampleford paint its benches green?", pathBefore: "Yes: green benches would brighten the square.", personWrote: [], call });
    const [system, user] = framed.packet.messages;
    const expectedCall = digCheckCallValue(framed.packet)!;
    const startedAt = new Date().toISOString();
    const answer = await askThrough(tool, { system: system!.content, user: user!.content, expectedCall }, settingsOf(tool));
    const base = { key: `probe:${tool}`, tool, model: options.models[tool], suite: "probe" as const, caseId: "probe", index: 0, expectedCall, startedAt,
      seconds: Math.round(answer.seconds * 10) / 10 };
    if (!answer.ok) {
      keep(options, "probe.jsonl", { ...base, answeredBy: null, status: "FAILED", text: null, failure: `${answer.failure}: ${answer.detail}` });
      write(`PROBE ${tool}: FAILED ${answer.failure} (${answer.detail}) after ${answer.seconds.toFixed(1)} s`);
      if (answer.failure === "NOT_SIGNED_IN") { state[tool] = `not signed in (${startedAt})`; writeState(options, state); }
      continue;
    }
    keep(options, "probe.jsonl", { ...base, answeredBy: answer.answeredBy, status: "ANSWERED", text: answer.text, failure: null, usage: answer.usage });
    const reading = readDigAnswer(answer.text, expectedCall, call);
    write(`PROBE ${tool}: ${answer.seconds.toFixed(1)} s; form ${reading.form}${reading.strategy === null ? "" : ` (${reading.strategy})`}; call value copied: ${reading.ownCall ? "yes" : "NO"}; `
      + `verdict ${reading.reply?.verdict ?? "-"}; answered by ${answer.answeredBy ?? `${options.models[tool]} (asked)`}; usage ${JSON.stringify(answer.usage)}`);
    write(`PROBE ${tool} answer: ${answer.text.trim().slice(0, 400)}`);
    if (state[tool]?.startsWith("not signed in") === true) { delete state[tool]; writeState(options, state); }
  }
}

/* ----------------------------------------------------------------- the report */

function meta(options: Options): ReportMeta {
  const state = readState(options);
  const claudeHow = `\`claude ${claudeArguments("<the packet's system part>", { model: options.models.claude, effort: options.effort }).slice(0).map((arg) => arg === "" ? "\"\"" : arg).join(" ")}\`, the packet's user part on stdin, in an empty folder, without the parent session's CLAUDE* variables.`;
  const codexHow = `\`codex ${codexArguments("<file holding the packet's system part>", "<file for the answer>", { model: options.models.codex, effort: options.effort, workDir: "<empty folder>" }).join(" ")}\`, the packet's user part on stdin.`;
  return Object.freeze({
    when: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC",
    tools: Object.freeze({
      claude: { model: options.models.claude, effort: options.effort, how: claudeHow, state: state.claude ?? "ready" },
      codex: { model: options.models.codex, effort: options.effort, how: codexHow, state: state.codex ?? "ready" }
    }),
    limits: Object.freeze([
      "Neither tool is a bare model call. Claude Code still adds text of its own (about 585 input tokens on a one-word prompt) and keeps its own output handling; Codex still adds hidden text of its own (about 4,700 input tokens on a one-word prompt, against our prompt's few thousand), and its model sees our system part as its instructions, not as a system message. The site sends exactly two messages through its gates.",
      `Effort: both asked at "${options.effort}" (the site asks its checks at "low"); how each tool maps a level onto its model is the tool's own.`
      + " Temperature and the answer-length limit are the tools' defaults, not the site's.",
      "Output mode: the site asks its gates for a JSON object (json_object); neither tool is given a schema here, so the answer's form rests on the prompt alone, which is the harder test.",
      "One send per call: the site, when an answer has no form or does not copy the call value, asks the same AI again with the same bytes and then a backup AI. Here every call is sent once, so the form table counts what the first answer did.",
      "Codex's model: the trial asked for the model id the owner's Codex sign-in lists as GPT-6-Luna; the site seats Luna through its OpenAI gate (gpt-6-luna, at OpenAI's own API). Same name, a different route.",
      "The dig check's calls hold made-up rows built with the site's own functions; the site's callChars split never comes into play (each kind fits one call)."
    ])
  });
}

function report(options: Options, write: (line: string) => void): void {
  const all = readRecords(options);
  const records = latestRecords(all);
  const subjects = subjectsOf();
  mkdirSync(options.out, { recursive: true });
  writeFileSync(join(options.out, "summary.md"), summaryOf({ cases: DIG_CASES, questionCases: options.questionSuite ? QUESTION_CASES : [] as QuestionTrialCase[],
    subjects, records, all, meta: meta(options) }));
  writeFileSync(join(options.out, "proposals-to-read.md"), proposalsToReadOf(DIG_CASES, records));
  write(`REPORT: ${join(options.out, "summary.md")} and proposals-to-read.md written from ${String(all.length)} records.`);
}

/**
 * The combined report: one column per AI and level, each level read from its own folder and only at its own effort, written to `--out`.
 * `--levels=low=<folder>|high=<folder>|xhigh=<folder>`.
 */
function reportAll(options: Options, argv: readonly string[], write: (line: string) => void): void {
  const spec = argv.find((arg) => arg.startsWith("--levels="))?.slice("--levels=".length) ?? "";
  const levels = spec.split("|").filter((part) => part.includes("=")).map((part) => {
    const [effort, ...folder] = part.split("=");
    return { effort: effort!, folder: resolve(folder.join("=")) };
  });
  const columns: ReportColumn[] = [];
  const how: string[] = [];
  for (const tool of ["codex", "claude"] as const) {
    for (const level of levels) {
      const at: Options = { ...options, out: level.folder, effort: level.effort };
      const all = readRecords(at);
      columns.push({ label: `${tool === "codex" ? "Luna" : "Claude"} ${level.effort}`, tool, records: latestRecords(all), all });
    }
  }
  const one = meta({ ...options, effort: levels.map((level) => level.effort).join(", ") });
  how.push(`- **Luna** (Codex): model \`${options.models.codex}\`; levels ${levels.map((level) => level.effort).join(", ")} through \`-c model_reasoning_effort=…\`.`, `  ${one.tools.codex.how}`,
    `- **Claude**: model \`${options.models.claude}\`; levels ${levels.map((level) => level.effort).join(", ")} through \`--effort …\`.`, `  ${one.tools.claude.how}`);
  const extra = levels.map((level) => `- Level ${level.effort}: raw answers in \`${level.folder}/raw\`.`);
  mkdirSync(options.out, { recursive: true });
  writeFileSync(join(options.out, "summary.md"), tablesOf({ cases: DIG_CASES, questionCases: options.questionSuite ? QUESTION_CASES : [], subjects: subjectsOf(), columns,
    title: "Trial of the dig check: Luna and Claude Haiku at each effort level, through the command-line tools on the Mac", when: one.when, how, limits: one.limits,
    extra: ["Where each level's answers are:", "", ...extra, "", "Cross-judging stays within a level: a rewrite made at one level is judged by the other AI at that same level.", ""] }));
  writeFileSync(join(options.out, "proposals-to-read.md"), proposalsToReadOf(DIG_CASES, columns));
  write(`REPORT-ALL: ${join(options.out, "summary.md")} and proposals-to-read.md written, ${String(columns.length)} columns.`);
}

/* ----------------------------------------------------------------- the command */

export async function main(argv: readonly string[], write: (line: string) => void): Promise<number> {
  const options = parseOptions(argv);
  if (options.command === "report") { report(options, write); return 0; }
  if (options.command === "report-all") { reportAll(options, argv, write); return 0; }
  const planned = printPlan(options, write);
  if (options.command === "plan") return 0;
  if (options.command === "run" && !options.confirm) { write("Not started: add --confirm to make these calls."); return 0; }
  if (planned > options.maxCalls) { write(`Not started: ${String(planned)} calls is more than the cap of ${String(options.maxCalls)}.`); return 2; }
  const workDir = emptyWorkDir();
  const settingsOf = (tool: ToolName): TerminalSettings => Object.freeze({ model: options.models[tool], effort: options.effort, timeoutMs: 300_000, workDir });
  const budget: Budget = { left: options.maxCalls, deadline: Date.now() + options.minutes * 60_000, stopping: false, oneAtATime: new Set() };
  const stop = () => { budget.stopping = true; write("Stopping: no new call starts; the calls under way finish."); };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  // A tool that was stopped earlier for rate limits is tried again on a new run; one that was not signed in, through its probe.
  const state: ToolsState = {};
  for (const [tool, said] of Object.entries(readState(options))) if (said !== undefined && said.startsWith("not signed in")) state[tool as ToolName] = said;
  writeState(options, state);
  await probe(options, settingsOf, budget, state, write);
  if (options.command === "probe") return 0;
  const ready = options.tools.filter((tool) => state[tool] === undefined);
  write(`RUN: tools ready: ${ready.join(", ") || "none"}; left out: ${options.tools.filter((tool) => !ready.includes(tool)).map((tool) => `${tool} (${state[tool]!})`).join(", ") || "none"}.`);
  const subjects = subjectsOf();
  let records = latestRecords(readRecords(options));
  const first = ready.flatMap((tool) => [...missing(digCallsFor(tool, DIG_CASES), records),
    ...(options.questionSuite ? missing(questionCallsFor(tool, QUESTION_CASES, subjects), records) : [])]);
  write(`STAGE 1: ${String(first.length)} calls (the cases).`);
  await askAll(options, settingsOf, first, budget, state, write);
  records = latestRecords(readRecords(options));
  const second = TOOLS.flatMap((proposer) => missing(offerCallsFor(proposer, DIG_CASES, records), records)).filter((call) => ready.includes(call.tool) && state[call.tool] === undefined);
  write(`STAGE 2: ${String(second.length)} calls (each offer read by the other AI with the small check).`);
  await askAll(options, settingsOf, second, budget, state, write);
  report(options, write);
  write(`DONE: ${String(options.maxCalls - budget.left)} calls made in this run.`);
  return 0;
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  process.exitCode = await main(process.argv.slice(2), (line) => process.stdout.write(`${line}\n`));
}
