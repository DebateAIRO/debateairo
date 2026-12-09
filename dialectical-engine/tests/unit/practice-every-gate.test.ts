// The practice reaches every model gate the settings name: DeepInfra and Anthropic always, NanoGPT (GPT-6 Luna) and
// Amazon Bedrock when the line-up seats an AI there. A formats `--levels` run of every seated AI goes through the tool's
// own entry point (runPractice) against the stand-in gates on local unix sockets (tests/support/preview-gate-stubs.ts),
// with the app's real gate ports, guarded fetch, gateways and prompt builders: each stand-in sees that AI's own thinking
// member and answer-limit member at the level asked, the report says the level each request REALLY carried and "not
// reported" for a thinking count the vendor left out, a level off an AI's menu is refused before any gate is asked, a
// gate with too little room refuses the run before the first call, and the side-by-side page's blind copy hides every run
// label behind a letter, its key apart. No vendor is contacted; every figure is made up.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PREVIEW_REVIEWED_PROVIDER_REFS, previewModelRow, previewTargetJsonRow } from "@debateai/providers";
import { loadStoryPack, resolveStoryPackDir } from "@debateai/story";
import { practiceLevelSent } from "../../tools/preview-practice/practice-gate-observer.js";
import { practiceFormatsGateNeeds } from "../../tools/preview-practice/practice-gate-room.js";
import { practiceRunGates } from "../../tools/preview-practice/practice-gates.js";
import { practiceBlindLetters, practiceSideBySideHtml } from "../../tools/preview-practice/practice-side-by-side.js";
import type { PracticeLevelJobRow } from "../../tools/preview-practice/practice-report.js";
import { parsePracticeLevels } from "../../tools/preview-practice/practice-levels.js";
import { parsePracticeArgs, runPractice } from "../../tools/preview-practice/practice.js";
import { startPreviewGateStubs, type GateRecord, type PreviewGateStubs, type StubExtraGate, type StubRemainingFigures } from "../support/preview-gate-stubs.js";

const GLM = "zai-org/GLM-5.3-Flash";
const DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const MIMO = "XiaomiMiMo/MiMo-V2.6-Pro";
const HAIKU = "claude-haiku-5-5";
const LUNA = "openai/gpt-6-luna";
const LUNA_ON_BEDROCK = "us.openai.gpt-6-luna";
const PACK = loadStoryPack(resolveStoryPackDir({ env: {}, moduleUrl: import.meta.url }));

/** Every seated AI with every level on its own menu: the whole menu of each, once. */
const LEVELS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  [GLM]: ["high", "low"], [DEEPSEEK]: ["high", "low", "none"], [MIMO]: ["default", "none"], [HAIKU]: ["high", "medium", "low"],
  [LUNA]: ["high", "medium", "low", "none"]
});
const levelsFlag = (levels: Readonly<Record<string, readonly string[]>>) =>
  Object.entries(levels).map(([model, list]) => `${model}=${list.join(",")}`).join(";");

/** The settings' gate part as the server names it: every gate's socket, Bedrock's too though nothing is seated there. */
const GATE = Object.freeze({ deployment: "v3-preview", requested_thinking_level: "high",
  budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock", anthropic_budget_socket: "/run/debateai-v3-preview/anthropic-budget-v1.sock",
  nanogpt_budget_socket: "/run/debateai-v3-preview/nanogpt-budget-v1.sock", bedrock_budget_socket: "/run/debateai-v3-preview/bedrock-budget-v1.sock",
  scope_id: "preview-practice-every-gate" });
/** Today's line-up: the four DeepInfra and Anthropic AIs and GPT-6 Luna through NanoGPT. */
const LINE_UP = Object.freeze({ free_model_ids: [GLM, DEEPSEEK], premium_model_ids: [GLM, DEEPSEEK, MIMO, HAIKU, LUNA], thinking_levels: null });

/** The live settings file's shape (README S-2): `config` is the configuration line (the gate part, or an old form with rosters). */
function settingsText(config: Readonly<Record<string, unknown>>): string {
  return [
    `PREVIEW_PROVIDER_TEST_CONFIG_JSON=${JSON.stringify(config)}`,
    `PROVIDER_DISCOVERY_TARGETS_JSON=${JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow))}`,
    "REGISTER_VERSION=5", "DEBATEAI_DEPLOYMENT_MODE=local", "NODE_ENV=production", "CLAIM_MS=4000000", "CLAIM_MARGIN_MS=60000",
    "MAX_RECOMPOSE=1", "JUDGEMENT_NUMBER_KIND=base-probability", "JUDGEMENT_PRODUCER=judgement:preview-practice-test",
    "PROPAGATION_NUMBER_KIND=propagated-probability", "PROPAGATION_PRODUCER=propagation:preview-practice-test",
    "PROVIDER_PROBE_TIMEOUT_MS=5000", "PROVIDER_REF=preview:fixture-a", "STRANGER_SAMPLE_RATE=0", "BATTERY_VERSION=s00",
    "SETTLEMENT_WATCH_HANDLE=settlement-watch:preview-practice-test", ""].join("\n");
}

let folder: string;
const closers: (() => Promise<void>)[] = [];
beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "practice-every-gate-"));
  writeFileSync(join(folder, "settings.env"), settingsText(GATE));
  writeFileSync(join(folder, "line-up.json"), JSON.stringify(LINE_UP));
  writeFileSync(join(folder, "status.json"), JSON.stringify({ state: "active", unsent_streak: 0, halts: 0 }));
});
afterEach(async () => { await Promise.all(closers.splice(0).map((close) => close())); });
afterAll(() => { if (folder !== undefined) rmSync(folder, { recursive: true, force: true }); });

let outs = 0;
/**
 * The stand-in gates (the extra ones asked for) and the run's flags and environment. Every reply reports 20 thinking tokens
 * of its 50 output tokens, except NanoGPT's, which names no thinking count at all.
 */
async function scenario(extraGates: readonly StubExtraGate[], remaining?: Readonly<Partial<Record<StubExtraGate, StubRemainingFigures>>>) {
  const stubs = await startPreviewGateStubs({ storyDefaultShape: PACK.defaultShape, extraGates,
    usage: (request) => request.provider === "nanogpt" ? { input: 100, output: 50 } : { input: 100, output: 50, reasoning: 20 },
    ...(remaining === undefined ? {} : { remaining }) });
  closers.push(stubs.close);
  outs += 1;
  const out = join(folder, `out-${String(outs)}`);
  const status = join(folder, "status.json");
  const env: Record<string, string> = { PRACTICE_ACK: "spends-real-money", PRACTICE_DEEPINFRA_SOCKET: stubs.sockets.deepinfra,
    PRACTICE_ANTHROPIC_SOCKET: stubs.sockets.anthropic,
    ...(stubs.sockets.nanogpt === undefined ? {} : { PRACTICE_NANOGPT_SOCKET: stubs.sockets.nanogpt }),
    ...(stubs.sockets.bedrock === undefined ? {} : { PRACTICE_BEDROCK_SOCKET: stubs.sockets.bedrock }) };
  const common = ["--settings", join(folder, "settings.env"), "--gate-status-deepinfra", status, "--gate-status-anthropic", status,
    ...(stubs.sockets.nanogpt === undefined ? [] : ["--gate-status-nanogpt", status]),
    ...(stubs.sockets.bedrock === undefined ? [] : ["--gate-status-bedrock", status]),
    "--lanes", "PANEL", "--samples", "1", "--gap-ms", "0", "--out", out];
  return { stubs, env, common, out };
}

async function practise(argv: readonly string[], env: Readonly<Record<string, string | undefined>>) {
  const logged: string[] = [];
  const outcome = await runPractice(["formats", ...argv], env, { sleep: async () => undefined, log: (line) => logged.push(line) });
  return { outcome, logged };
}

/** The thinking level a stand-in saw on a request, read as that vendor reads it ("default": no member at all). */
function levelSeen(record: GateRecord): string {
  const body = record.body as Record<string, unknown>;
  if (record.provider === "anthropic") return (body.output_config as { effort?: string } | undefined)?.effort ?? "default";
  return typeof body.reasoning_effort === "string" ? body.reasoning_effort : "default";
}
/** Nothing at all was asked of any gate: no call and no "what is left today". */
function nothingAsked(stubs: PreviewGateStubs): void {
  expect(stubs.requests).toEqual([]);
  expect(stubs.remainingReads).toEqual([]);
  expect(stubs.extraRemainingReads).toEqual([]);
}

describe("a --levels run with every seated AI, NanoGPT's included, against the stand-in gates", () => {
  let run: Awaited<ReturnType<typeof scenario>>;
  let result: Awaited<ReturnType<typeof practise>>;
  beforeAll(async () => {
    run = await scenario(["nanogpt"]);
    result = await practise([...run.common, "--line-up", join(folder, "line-up.json"), "--levels", levelsFlag(LEVELS)], run.env);
  }, 120_000);

  it("passes, every job answered, and nothing reached the Bedrock gate, where nothing is seated", () => {
    expect(result.outcome.report).toMatchObject({ verdict: "PASS", exitCode: 0 });
    expect(run.stubs.requests.length).toBe(Object.values(LEVELS).flat().length);
    expect(run.stubs.requests.every((request) => request.answer === "OK" && request.kind === "PANEL")).toBe(true);
    expect(run.stubs.sockets.bedrock).toBeUndefined();
    const report = JSON.parse(readFileSync(join(run.out, "report.json"), "utf8")) as { gates: Record<string, unknown> };
    expect(Object.keys(report.gates)).toEqual(["deepinfra", "anthropic", "nanogpt"]);
  });

  it("each stand-in received that AI's own thinking member and answer-limit member, at each level asked", () => {
    for (const [model, levels] of Object.entries(LEVELS)) {
      const mine = run.stubs.requests.filter((request) => request.model === model);
      expect([...mine.map(levelSeen)].sort(), model).toEqual([...levels].sort());
      const provider = previewModelRow(model)!.provider;
      for (const request of mine) {
        expect(request.provider, model).toBe(provider);
        const body = request.body as Record<string, unknown>;
        if (model === LUNA) {
          // GPT-6 Luna through NanoGPT: the answer limit as `max_completion_tokens`, the level as `reasoning_effort`.
          expect(body).toHaveProperty("max_completion_tokens");
          expect(body).not.toHaveProperty("max_tokens");
          expect(body).toHaveProperty("reasoning_effort");
        } else {
          expect(body).toHaveProperty("max_tokens");
          expect(body).not.toHaveProperty("max_completion_tokens");
        }
        if (model === HAIKU) expect(body).not.toHaveProperty("reasoning_effort");
        // MiMo's reviewed sampling travels on every request, as the site sends it.
        if (model === MIMO) for (const [key, value] of Object.entries(previewModelRow(MIMO)!.sampling ?? {})) expect(body[key]).toBe(value);
      }
    }
  });

  it("the report records every job alike: the level really sent, thinking and visible output, \"not reported\" where NanoGPT left it out", () => {
    const report = JSON.parse(readFileSync(join(run.out, "report.json"), "utf8")) as { levelJobs: PracticeLevelJobRow[]; levels: Record<string, unknown> };
    expect(report.levelJobs).toHaveLength(Object.values(LEVELS).flat().length);
    expect(Object.keys(report.levels).sort()).toEqual(Object.keys(LEVELS).sort());
    for (const row of report.levelJobs) {
      expect(row.levelSent, `${row.model} ${row.run}`).toBe(row.levelAsked);
      expect(row).toMatchObject({ lane: "PANEL", firstTry: true, repairedBy: null, cutOff: false, ruleCodes: [], outputTokens: 50 });
      if (row.model === LUNA) {
        expect(row).toMatchObject({ gate: "nanogpt", thinkingTokens: "not reported", visibleOutputTokens: "not reported" });
      } else {
        expect(row).toMatchObject({ thinkingTokens: 20, visibleOutputTokens: 30 });
      }
    }
    const markdown = readFileSync(join(run.out, "report.md"), "utf8");
    expect(markdown).toContain(`| ${LUNA} | none#1 | PANEL | 1 |`);
    expect(markdown).toMatch(/\| openai\/gpt-6-luna \| none#1 \| PANEL \| 1 \| [^|]+ \| none \| none \| not reported \| not reported \| 50 \| no \|/u);
    expect(markdown).toContain(`- ${MIMO} default#1 (asked default): sent default ×1`);
    expect(markdown).toContain(`- ${LUNA} medium#1 (asked medium): sent medium ×1`);
  });

  it("prints what the run may take on each gate it uses, beside what that gate has left, before the first call", () => {
    const rooms = result.logged.filter((line) => line.startsWith("room: "));
    expect(rooms.map((line) => line.split(" ")[1])).toEqual(["deepinfra", "anthropic", "nanogpt"]);
    expect(rooms[2]).toMatch(/^room: nanogpt \(openai\/gpt-6-luna\): this run may take up to \$\d+\.\d{9} and \d+ calls there .*; the gate has \$9\.500000000 and 1900 calls left today$/u);
    const firstJob = result.logged.findIndex((line) => / PANEL #1 /u.test(line));
    expect(firstJob).toBeGreaterThan(result.logged.findIndex((line) => line.startsWith("room: nanogpt")));
    const start = JSON.parse(readFileSync(join(run.out, "samples.jsonl"), "utf8").split("\n")[0]!) as { remainingBefore: object; unsentStreakAtStart: object };
    expect(Object.keys(start.remainingBefore)).toEqual(["deepinfra", "anthropic", "nanogpt"]);
    expect(Object.keys(start.unsentStreakAtStart)).toEqual(["deepinfra", "anthropic", "nanogpt"]);
  });

  it("the blind copy holds no run label, and its key maps every letter to its run", async () => {
    const page = join(folder, "page");
    const logged: string[] = [];
    const made = await runPractice(["report", "--side-by-side", join(run.out, "samples.jsonl"), "--lanes", "PANEL", "--out", page, "--blind"], {},
      { log: (line) => logged.push(line) });
    expect(made.exitCode).toBe(0);
    const plain = readFileSync(join(page, "side-by-side.html"), "utf8");
    expect(plain).toContain("level sent: none");
    expect(plain).toContain("high#1");
    const blind = readFileSync(join(page, "side-by-side-blind.html"), "utf8");
    const key = JSON.parse(readFileSync(join(page, "side-by-side-blind-key.json"), "utf8")) as { models: Record<string, Record<string, string>> };
    expect(Object.keys(key.models).sort()).toEqual(Object.keys(LEVELS).sort());
    for (const [model, levels] of Object.entries(LEVELS)) {
      const runs = levels.map((level) => `${level}#1`);
      // Every run behind exactly one letter, the letters A, B, C, ... with none missing.
      expect(Object.values(key.models[model]!).sort()).toEqual([...runs].sort());
      expect(Object.keys(key.models[model]!).sort()).toEqual(["A", "B", "C", "D"].slice(0, runs.length));
      for (const run of runs) expect(blind, `${model} ${run}`).not.toContain(run);
    }
    for (const letter of ["A", "B", "C", "D"]) expect(blind).toContain(`Answer ${letter}`);
    for (const hidden of ["server setting", "level sent", "level:", "<dt>Run</dt>", "<dt>Thinking</dt>", "<dt>Time</dt>", "<dt>Cost</dt>"]) {
      expect(blind).not.toContain(hidden);
    }
    expect(logged.some((line) => line.endsWith("side-by-side-blind-key.json"))).toBe(true);
  });
});

describe("refused before any gate is asked", () => {
  it("a level an AI does not have, in plain words, whatever the AI's gate", async () => {
    const run = await scenario(["nanogpt"]);
    for (const [part, words] of [[`${LUNA}=xhigh`, `${LUNA} has no thinking level "xhigh"; its levels are high, medium, low, none`],
      [`${HAIKU}=none`, `${HAIKU} has no thinking level "none"; its levels are high, medium, low`],
      [`${MIMO}=low`, `${MIMO} has no thinking level "low"; its levels are default, none`]] as const) {
      const { outcome, logged } = await practise([...run.common, "--line-up", join(folder, "line-up.json"), "--levels", part], run.env);
      expect(outcome.report.reasons).toEqual(["HARNESS_ERROR:PRACTICE_LEVELS_INVALID"]);
      expect(logged).toContain(`practice could not run: PRACTICE_LEVELS_INVALID: ${words}`);
    }
    nothingAsked(run.stubs);
  });

  it("a run that seats an AI on the NanoGPT gate without its socket or its status; a status flag of a gate the run does not use", async () => {
    const run = await scenario(["nanogpt"]);
    const lineUp = ["--line-up", join(folder, "line-up.json")];
    const noSocket = await practise([...run.common, ...lineUp], { ...run.env, PRACTICE_NANOGPT_SOCKET: undefined });
    expect(noSocket.outcome.report.reasons).toEqual(["HARNESS_ERROR:PRACTICE_SOCKET_MISSING"]);
    expect(noSocket.logged.join("\n")).toContain("PRACTICE_SOCKET_MISSING: PRACTICE_NANOGPT_SOCKET (this run seats an AI on the nanogpt gate");
    const withoutStatus = run.common.filter((flag, index, all) => flag !== "--gate-status-nanogpt" && all[index - 1] !== "--gate-status-nanogpt");
    const noStatus = await practise([...withoutStatus, ...lineUp], run.env);
    expect(noStatus.logged.join("\n")).toContain("PRACTICE_FLAG_REQUIRED: --gate-status-nanogpt");
    const stray = await practise([...run.common, ...lineUp, "--gate-status-bedrock", join(folder, "status.json")], run.env);
    expect(stray.logged.join("\n")).toContain("PRACTICE_FLAG_VALUE_INVALID: --gate-status-bedrock (this run seats no AI on the bedrock gate)");
    nothingAsked(run.stubs);
  });
});

describe("a gate with too little room refuses the run before the first call", () => {
  it("NanoGPT's money or calls left today below what the run may take: refused, naming the gate; the room was printed first", async () => {
    for (const figures of [{ usd: "0.000110000", calls: 1980 }, { usd: "9.900000000", calls: 1 }]) {
      const run = await scenario(["nanogpt"], { nanogpt: { ...figures, maxConcurrentCalls: 4, largestReservationUsd: "0.011000000" } });
      const { outcome, logged } = await practise([...run.common, "--line-up", join(folder, "line-up.json"), "--levels", levelsFlag(LEVELS)], run.env);
      expect(outcome.report.reasons).toEqual(["HARNESS_ERROR:PRACTICE_GATE_ROOM_TOO_SMALL"]);
      expect(logged.find((line) => line.startsWith("room: nanogpt"))).toMatch(/NOT ENOUGH$/u);
      expect(logged.join("\n")).toMatch(/PRACTICE_GATE_ROOM_TOO_SMALL: nanogpt: the run may take up to \$/u);
      expect(logged.some((line) => line.startsWith("room: deepinfra") && line.endsWith("NOT ENOUGH"))).toBe(false);
      // The NanoGPT gate's own "what is left today" was read; not a single call was sent, and no samples log was opened.
      expect(run.stubs.extraRemainingReads.map((read) => read.provider)).toContain("nanogpt");
      expect(run.stubs.requests).toEqual([]);
      expect(existsSync(join(run.out, "samples.jsonl"))).toBe(false);
    }
  });
});

describe("an AI seated on the Amazon Bedrock gate is reached through that gate", () => {
  it("its socket and status are needed, and its requests carry its own members", async () => {
    // An older settings form with the lists of AIs, the Bedrock row seated (no new version may seat it today).
    writeFileSync(join(folder, "settings-bedrock.env"), settingsText({ ...GATE, free_model_ids: [GLM, DEEPSEEK],
      premium_model_ids: [GLM, DEEPSEEK, HAIKU, LUNA_ON_BEDROCK] }));
    const run = await scenario(["bedrock"]);
    const argv = [...run.common.map((flag) => flag === join(folder, "settings.env") ? join(folder, "settings-bedrock.env") : flag),
      "--models", `${LUNA_ON_BEDROCK},${HAIKU}`, "--levels", `${LUNA_ON_BEDROCK}=low,none`];
    const { outcome } = await practise(argv, run.env);
    expect(outcome.report).toMatchObject({ verdict: "PASS" });
    const luna = run.stubs.requests.filter((request) => request.model === LUNA_ON_BEDROCK);
    expect(luna.map((request) => request.provider)).toEqual(["bedrock", "bedrock"]);
    expect(luna.map(levelSeen).sort()).toEqual(["low", "none"]);
    for (const request of luna) {
      expect(request.body).toHaveProperty("max_completion_tokens");
      expect(request.body).not.toHaveProperty("max_tokens");
    }
    const report = JSON.parse(readFileSync(join(run.out, "report.json"), "utf8")) as { gates: Record<string, unknown> };
    expect(Object.keys(report.gates)).toEqual(["deepinfra", "anthropic", "bedrock"]);
  }, 120_000);
});

describe("the README's thinking-level commands", () => {
  const readme = readFileSync(new URL("../../tools/preview-practice/README.md", import.meta.url), "utf8").split("\n");
  const argvOf = (line: string): string[] => line.slice(line.indexOf("practice.ts ") + "practice.ts ".length).trim().split(/\s+/u)
    .map((word) => word.replace(/^"(.*)"$/u, "$1"));
  it("each --levels run with GPT-6 Luna forwards the NanoGPT socket and its status, and every level is on its AI's menu", () => {
    const runs = readme.filter((line) => line.includes("tools/preview-practice/practice.ts formats ") && line.includes("--levels"));
    expect(runs.length).toBeGreaterThanOrEqual(3);
    for (const line of runs) {
      const args = parsePracticeArgs(argvOf(line));
      const levels = args.flags.get("--levels")!;
      expect(() => parsePracticeLevels(levels, LINE_UP.premium_model_ids)).not.toThrow();
      if (levels.includes(LUNA)) {
        expect(line).toContain('PRACTICE_NANOGPT_SOCKET="$D/nanogpt.sock" ');
        expect(args.flags.get("--gate-status-nanogpt")).toBe("$P/nanogpt-status.json");
        expect(args.flags.get("--line-up")).toBe("$P/line-up.json");
      }
    }
  });
  it("the blind page's command parses, and the relay and forward name the NanoGPT gate's socket", () => {
    const blind = readme.filter((line) => line.startsWith("node_modules/.bin/tsx tools/preview-practice/practice.ts report --side-by-side ")
      && line.endsWith(" --blind"));
    expect(blind).toHaveLength(1);
    expect(parsePracticeArgs(argvOf(blind[0]!)).switches.has("--blind")).toBe(true);
    expect(readme.some((line) => line.startsWith("systemd-run --unit=debateai-preview-practice-relay ")
      && line.endsWith(" --nanogpt-gate /run/debateai-v3-preview/nanogpt-budget-v1.sock"))).toBe(true);
    expect(readme.some((line) => line.startsWith("ssh -N ") && line.includes('-L "$D/nanogpt.sock:/run/debateai-practice/nanogpt.sock"'))).toBe(true);
    expect(readme.some((line) => line.includes("nanogpt-budget-v1/preview_budget_authority.py status --private "
      + "/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1 > /root/practice/nanogpt-status.json"))).toBe(true);
  });
});

describe("the pieces", () => {
  it("the level a request carried, read from its body as each gate's vendor reads it", () => {
    expect(practiceLevelSent("deepinfra", JSON.stringify({ model: GLM, reasoning_effort: "low" }))).toBe("low");
    expect(practiceLevelSent("nanogpt", JSON.stringify({ model: LUNA, reasoning_effort: "none" }))).toBe("none");
    expect(practiceLevelSent("bedrock", JSON.stringify({ model: LUNA_ON_BEDROCK }))).toBe("default");
    expect(practiceLevelSent("anthropic", JSON.stringify({ model: HAIKU, output_config: { effort: "medium" } }))).toBe("medium");
    expect(practiceLevelSent("anthropic", JSON.stringify({ model: HAIKU }))).toBe("default");
    // Anthropic carries no reasoning_effort: a stray one is not its level.
    expect(practiceLevelSent("anthropic", JSON.stringify({ model: HAIKU, reasoning_effort: "high" }))).toBe("default");
    expect(practiceLevelSent("deepinfra", "not json")).toBeNull();
  });

  it("the gates a run uses: the two always, a seated AI's gate, a web reader's only where the settings name it", () => {
    const sockets = (extra: Record<string, string>) => ({ deployment: "v3-preview" as const, requested_thinking_level: "high" as const,
      budget_socket: GATE.budget_socket, anthropic_budget_socket: GATE.anthropic_budget_socket, scope_id: GATE.scope_id, ...extra });
    expect(practiceRunGates(sockets({}), [GLM])).toEqual(["deepinfra", "anthropic"]);
    expect(practiceRunGates(sockets({ nanogpt_budget_socket: GATE.nanogpt_budget_socket }), [GLM, LUNA])).toEqual(["deepinfra", "anthropic", "nanogpt"]);
    expect(practiceRunGates(sockets({ nanogpt_budget_socket: GATE.nanogpt_budget_socket }), [GLM], [LUNA])).toEqual(["deepinfra", "anthropic", "nanogpt"]);
    expect(practiceRunGates(sockets({}), [GLM], [LUNA])).toEqual(["deepinfra", "anthropic"]);
    expect(() => practiceRunGates(sockets({}), [LUNA])).toThrow("PRACTICE_GATE_NOT_IN_SETTINGS: nanogpt");
  });

  it("each gate's need counts its own AIs' jobs, once per --levels run, with the 15% margin", () => {
    const needs = practiceFormatsGateNeeds({ models: [GLM, HAIKU, LUNA], lanes: ["PANEL", "REVIEW"], samples: 2,
      levels: { [LUNA]: [{ model: LUNA, level: "high", run: "high#1" }, { model: LUNA, level: "low", run: "low#1" }] },
      judgeTokenCeiling: 8_192, storyRounds: 2 });
    expect(needs.map((need) => [need.gate, need.modelIds, need.expectedCalls, need.callsWithMargin])).toEqual([
      ["deepinfra", [GLM], 4, 5], ["anthropic", [HAIKU], 4, 5], ["nanogpt", [LUNA], 8, 10]]);
    // Luna's two runs cost twice its one-run share; every figure is above zero.
    expect(needs.every((need) => need.callsNanoUsd > 0n)).toBe(true);
  });

  it("the blind letters: every run of an AI behind exactly one letter, in an order the random draw decides", () => {
    const samples = ["high#1", "high#2", "low#1"].map((run, index) => ({ model: GLM, lane: "PANEL", sample: 1, questionId: "en", status: "PARSED",
      levelRun: run, answerText: `answer number ${String(index)}`, latencyMs: 1, costNanoUsd: "1", reasoningTokens: 1 }));
    const letters = practiceBlindLetters(samples as never, () => 0);
    const first = letters.get(GLM)!;
    const last = practiceBlindLetters(samples as never, (below) => below - 1).get(GLM)!;
    expect([...first.values()].sort()).toEqual(["A", "B", "C"]);
    expect([...first.keys()].sort()).toEqual(["high#1", "high#2", "low#1"]);
    expect([...first.entries()]).not.toEqual([...last.entries()]);
    const html = practiceSideBySideHtml(samples as never, { blind: letters });
    for (const run of ["high#1", "high#2", "low#1"]) expect(html).not.toContain(run);
    expect(html.indexOf("Answer A")).toBeLessThan(html.indexOf("Answer B"));
  });
});
