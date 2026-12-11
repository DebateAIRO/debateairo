/**
 * THE LOCAL TRIAL OF THE DIG CHECK: one call to an AI through a command-line tool signed in on this Mac, made as close to a bare model
 * call as the tool allows.
 *
 * - `claude -p`: our system part replaces the tool's own (`--system-prompt`), no tools (`--tools ""`), no settings files
 *   (`--setting-sources ""`), no MCP servers (`--strict-mcp-config` with an empty list), no slash commands, no session kept, effort low,
 *   one JSON result. The user part goes on stdin.
 * - `codex exec`: our system part is the model's instructions (`model_instructions_file`, in place of the tool's base instructions);
 *   the user config and rules are not loaded (plugins, MCP servers, notify), the extra instruction blocks are off (permissions, apps,
 *   collaboration mode, environment context, project docs), web search is off, the shell, code and agent tools are switched off, the
 *   sandbox is read-only, effort low, no session kept. The user part goes on stdin.
 * Both run in an empty folder made for the trial outside any repository, with the environment of a plain terminal: every variable a
 * parent Claude session sets for a nested run (its names start with CLAUDE) is unset first (PLAIN_TERMINAL), so the child is a run of its own.
 *
 * What the tools still add that a bare call would not have is listed in the trial's summary (their own hidden text, output mode).
 * Nothing here reads, prints or keeps a token or a sign-in file: the tools read their own sign-in.
 */
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ToolName, TrialPrompt } from "./trial-plan.js";

/** How one call ended. A failure names its kind only; `detail` is a short, cleaned line for the record. */
export type TerminalAnswer =
  | Readonly<{ ok: true; text: string; seconds: number; answeredBy: string | null; usage: Readonly<Record<string, number>> }>
  | Readonly<{ ok: false; failure: "RATE_LIMITED" | "NOT_SIGNED_IN" | "TIMEOUT" | "TOOL_ERROR" | "EMPTY"; detail: string; seconds: number }>;

export type TerminalSettings = Readonly<{ model: string; effort: string; timeoutMs: number;
  /** An empty folder outside any repository, the child's working folder. */
  workDir: string }>;

/**
 * How a child is started: through a shell that first unsets every variable whose name starts with CLAUDE (those a parent Claude session
 * sets for a nested run), then runs the tool with the rest of the environment as it is. The shell does it, so this code never reads the
 * environment itself (only the register loader may).
 */
export const PLAIN_TERMINAL: readonly string[] = Object.freeze(["/bin/zsh", "-fc",
  "for name in ${(k)parameters[(I)CLAUDE*]}; do unset $name; done; exec \"$@\"", "dig-check-trial"]);

/** An empty working folder for the children, in the system's temporary folder. */
export const emptyWorkDir = (): string => mkdtempSync(join(tmpdir(), "dig-check-trial-"));

const RATE_LIMIT = /rate.?limit|usage limit|too many requests|\b429\b|overloaded|quota|limit (?:reached|exceeded)|try again (?:later|in)/iu;
/** A short line for the record: no email address, no long text. */
export const cleanDetail = (text: string): string => text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gu, "<email>").replace(/\s+/gu, " ").trim().slice(0, 300);

type Run = Readonly<{ code: number | null; stdout: string; stderr: string; seconds: number; timedOut: boolean }>;

function run(command: string, args: readonly string[], input: string, settings: TerminalSettings): Promise<Run> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(PLAIN_TERMINAL[0]!, [...PLAIN_TERMINAL.slice(1), command, ...args], { cwd: settings.workDir, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGTERM"); setTimeout(() => child.kill("SIGKILL"), 5000).unref(); }, settings.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString("utf8"); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString("utf8"); });
    child.on("error", (error) => { stderr += String(error.message); });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, seconds: (Date.now() - started) / 1000, timedOut });
    });
    child.stdin.end(input);
  });
}

/** The arguments of one `claude -p` call (exported for the record and the test). */
export function claudeArguments(system: string, settings: Pick<TerminalSettings, "model" | "effort">): readonly string[] {
  return Object.freeze(["-p", "--model", settings.model, "--system-prompt", system, "--tools", "", "--setting-sources", "", "--strict-mcp-config",
    "--mcp-config", "{\"mcpServers\":{}}", "--no-session-persistence", "--disable-slash-commands", "--effort", settings.effort, "--output-format", "json"]);
}

/** The features of `codex exec` switched off: every tool that runs something, reads the web, or starts an agent. */
export const CODEX_FEATURES_OFF = Object.freeze(["shell_tool", "unified_exec", "apps", "plugins", "multi_agent", "multi_agent_v2", "image_generation", "view_image",
  "skill_search", "tool_suggest", "sleep_tool", "goals", "hooks", "browser_use", "computer_use", "code_mode", "code_mode_host", "collaboration_modes",
  "default_mode_request_user_input", "request_permissions_tool", "memories"]);

/** The arguments of one `codex exec` call (exported for the record and the test). */
export function codexArguments(instructionsFile: string, lastMessageFile: string, settings: Pick<TerminalSettings, "model" | "effort" | "workDir">): readonly string[] {
  return Object.freeze(["exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--skip-git-repo-check", "-C", settings.workDir, "-m", settings.model,
    "-s", "read-only", "-c", `model_reasoning_effort="${settings.effort}"`, "-c", `model_instructions_file="${instructionsFile}"`,
    "-c", "include_permissions_instructions=false", "-c", "include_apps_instructions=false", "-c", "include_collaboration_mode_instructions=false",
    "-c", "include_environment_context=false", "-c", "web_search=\"disabled\"", "-c", "project_doc_max_bytes=0",
    ...CODEX_FEATURES_OFF.flatMap((feature) => ["--disable", feature]), "--json", "-o", lastMessageFile, "-"]);
}

async function askClaude(prompt: TrialPrompt, settings: TerminalSettings): Promise<TerminalAnswer> {
  const done = await run("claude", claudeArguments(prompt.system, settings), prompt.user, settings);
  if (done.timedOut) return { ok: false, failure: "TIMEOUT", detail: "no answer in time", seconds: done.seconds };
  const last = done.stdout.trim().split("\n").at(-1) ?? "";
  let value: Record<string, unknown> | null = null;
  try { value = JSON.parse(last) as Record<string, unknown>; } catch { value = null; }
  if (value === null) {
    const detail = cleanDetail(`${done.stderr} ${done.stdout}`);
    return { ok: false, failure: RATE_LIMIT.test(detail) ? "RATE_LIMITED" : "TOOL_ERROR", detail, seconds: done.seconds };
  }
  const result = typeof value.result === "string" ? value.result : "";
  if (value.is_error === true || value.subtype !== "success") {
    const detail = cleanDetail(`${result} ${String(value.api_error_status ?? "")}`);
    if (/not logged in|please run \/login|invalid api key|authentication/iu.test(detail)) return { ok: false, failure: "NOT_SIGNED_IN", detail, seconds: done.seconds };
    return { ok: false, failure: RATE_LIMIT.test(detail) ? "RATE_LIMITED" : "TOOL_ERROR", detail, seconds: done.seconds };
  }
  if (result.trim() === "") return { ok: false, failure: "EMPTY", detail: "empty answer", seconds: done.seconds };
  const usage = typeof value.usage === "object" && value.usage !== null ? value.usage as Record<string, unknown> : {};
  const models = typeof value.modelUsage === "object" && value.modelUsage !== null ? Object.keys(value.modelUsage) : [];
  const numbers: Record<string, number> = {};
  for (const name of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) {
    if (typeof usage[name] === "number") numbers[name] = usage[name];
  }
  const details = typeof usage.output_tokens_details === "object" && usage.output_tokens_details !== null ? usage.output_tokens_details as Record<string, unknown> : {};
  if (typeof details.thinking_tokens === "number") numbers.thinking_tokens = details.thinking_tokens;
  if (typeof value.duration_api_ms === "number") numbers.api_ms = value.duration_api_ms;
  return { ok: true, text: result, seconds: done.seconds, answeredBy: models.length === 0 ? null : models.join(","), usage: numbers };
}

async function askCodex(prompt: TrialPrompt, settings: TerminalSettings): Promise<TerminalAnswer> {
  const scratch = mkdtempSync(join(tmpdir(), "dig-check-trial-io-"));
  const instructions = join(scratch, "instructions.txt");
  const lastMessage = join(scratch, "last-message.txt");
  writeFileSync(instructions, prompt.system, "utf8");
  try {
    const done = await run("codex", codexArguments(instructions, lastMessage, settings), prompt.user, settings);
    if (done.timedOut) return { ok: false, failure: "TIMEOUT", detail: "no answer in time", seconds: done.seconds };
    const events = done.stdout.split("\n").flatMap((line) => { try { return [JSON.parse(line) as Record<string, unknown>]; } catch { return []; } });
    const errors = events.filter((event) => event.type === "error" || event.type === "turn.failed").map((event) => JSON.stringify(event));
    let text = "";
    try { text = readFileSync(lastMessage, "utf8"); } catch { text = ""; }
    const usageEvent = events.find((event) => event.type === "turn.completed");
    const usage = usageEvent !== undefined && typeof usageEvent.usage === "object" && usageEvent.usage !== null ? usageEvent.usage as Record<string, unknown> : {};
    const numbers: Record<string, number> = {};
    for (const [name, number] of Object.entries(usage)) if (typeof number === "number") numbers[name] = number;
    // Any tool the model called shows as an item other than its message; with every tool off there should be none.
    const toolItems = events.filter((event) => event.type === "item.completed" && typeof event.item === "object" && event.item !== null
      && !["agent_message", "reasoning", "error"].includes(String((event.item as Record<string, unknown>).type))).length;
    if (toolItems > 0) numbers.tool_items = toolItems;
    if (done.code !== 0 || text.trim() === "") {
      const detail = cleanDetail(`${errors.join(" ")} ${done.stderr}`);
      if (/not logged in|login|unauthori[sz]ed|401/iu.test(detail)) return { ok: false, failure: "NOT_SIGNED_IN", detail, seconds: done.seconds };
      return { ok: false, failure: RATE_LIMIT.test(detail) ? "RATE_LIMITED" : text.trim() === "" && done.code === 0 ? "EMPTY" : "TOOL_ERROR", detail, seconds: done.seconds };
    }
    return { ok: true, text, seconds: done.seconds, answeredBy: null, usage: numbers };
  } finally {
    for (const file of [instructions, lastMessage]) { try { unlinkSync(file); } catch { /* already gone */ } }
  }
}

export function askThrough(tool: ToolName, prompt: TrialPrompt, settings: TerminalSettings): Promise<TerminalAnswer> {
  return tool === "claude" ? askClaude(prompt, settings) : askCodex(prompt, settings);
}
