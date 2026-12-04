// The trial of the two AI checks (tools/check-trial) writes nothing anywhere and starts nothing: no database is opened, no
// file or folder is made, changed or removed, no process is started. The stand-in gate (a local socket that answers as the
// real gate does) is set up before the spies, so only the trial's own work is watched. Then the command is run the way the
// server runs it, under tsx with its cache off, and the folders tsx would cache in stay empty.
import { spawnSync } from "node:child_process";
import fs, { mkdtempSync, readdirSync, rmSync } from "node:fs";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createPreviewRemainingRpcPort } from "../../packages/providers/src/index.js";
import { CASES } from "../../acceptance/question-check-personal-details-cases.js";
import { createPreviewGateFetches } from "../../apps/api/src/preview-gate-fetches.js";
import { main } from "../../tools/check-trial/cli.js";
import { CHECK_TRIAL_EXIT, readPublicationTrialCases } from "../../tools/check-trial/trial.js";
import { startStandInGate, type GateCall } from "../support/stand-in-anthropic-gate.js";

const ROOT = resolve(import.meta.dirname, "../..");
const SOCKET = "/run/debateai-v3-preview/anthropic-budget-v1.sock";
const HAND_OVER = JSON.stringify({
  previewConfig: JSON.stringify({ deployment: "v3-preview", budget_socket: "/run/debateai-v3-preview/deepinfra-budget-v3.sock",
    anthropic_budget_socket: SOCKET, requested_thinking_level: "high", scope_id: "preview-team-fixture" }),
  policies: { publication: { value: { kind: "PUBLICATION_CHECK_POLICY", deadline_ms: 60_000 }, source: "fixture" },
    question: { value: { kind: "QUESTION_CHECK_POLICY", deadline_ms: 15_000 }, source: "fixture" } }
});
const PUBLICATION = readPublicationTrialCases();
/** Any well-formed answer: only what the trial does on the side is watched here. */
const anyAnswer = (call: GateCall) => ({ text: JSON.stringify(call.check === "publication"
  ? { call: call.call, verdict: "ALLOW", rules: [], parts: [], possibly_illegal: false } : { call: call.call, subject: "NONE", healthy: true }) });

/** Every node:fs and node:fs/promises function that can make, change or remove a file or a folder. */
const FS_WRITERS = ["writeFile", "writeFileSync", "appendFile", "appendFileSync", "write", "writeSync", "writev", "writevSync",
  "mkdir", "mkdirSync", "mkdtemp", "mkdtempSync", "rename", "renameSync", "unlink", "unlinkSync", "rm", "rmSync", "rmdir", "rmdirSync",
  "copyFile", "copyFileSync", "cp", "cpSync", "createWriteStream", "symlink", "symlinkSync", "link", "linkSync", "truncate", "truncateSync",
  "ftruncate", "ftruncateSync", "utimes", "utimesSync", "futimes", "futimesSync", "lutimes", "lutimesSync", "chmod", "chmodSync",
  "fchmod", "fchmodSync", "lchmod", "lchmodSync", "chown", "chownSync", "fchown", "fchownSync", "lchown", "lchownSync"] as const;
const PROMISE_WRITERS = ["writeFile", "appendFile", "mkdir", "mkdtemp", "rename", "unlink", "rm", "rmdir", "copyFile", "cp", "symlink", "link",
  "truncate", "utimes", "lutimes", "chmod", "lchmod", "chown", "lchown"] as const;
const SPAWNERS = ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"] as const;
/** The flags of an open that only reads. */
const READ_ONLY = new Set<unknown>([undefined, "r", fs.constants.O_RDONLY]);

afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

describe("the trial writes nothing and starts nothing", () => {
  it("in a whole run: no database, no file or folder made, changed or removed, no process, and every file it opens it opens to read", async () => {
    const gate = await startStandInGate({ texts: [...PUBLICATION.map(item => item.text), ...CASES.map(item => item.text)], reply: anyAnswer });
    try {
      const database = [vi.spyOn(pg.Client.prototype, "connect"), vi.spyOn(pg.Client.prototype, "query"),
        vi.spyOn(pg.Pool.prototype, "connect"), vi.spyOn(pg.Pool.prototype, "query")];
      const fsObject = fs as unknown as Record<string, unknown>;
      const promises = fs.promises as unknown as Record<string, unknown>;
      const cp = childProcess as unknown as Record<string, unknown>;
      const writers = FS_WRITERS.filter(name => typeof fsObject[name] === "function").map(name => vi.spyOn(fsObject as never, name as never));
      const promiseWriters = PROMISE_WRITERS.filter(name => typeof promises[name] === "function").map(name => vi.spyOn(promises as never, name as never));
      const spawners = SPAWNERS.map(name => vi.spyOn(cp as never, name as never));
      const opens = [vi.spyOn(fs, "open"), vi.spyOn(fs, "openSync"), vi.spyOn(fs.promises, "open")];
      syncBuiltinESMExports();
      // The spies stand behind the named imports the product's modules use, not only behind the module objects.
      const named = await import("node:fs");
      expect([named.mkdtempSync, named.writeSync, named.open]).toEqual([fs.mkdtempSync, fs.writeSync, fs.open]);
      expect((await import("node:fs/promises")).mkdtemp).toBe(fs.promises.mkdtemp);
      expect((await import("node:child_process")).spawn).toBe(childProcess.spawn);
      expect(writers.length).toBeGreaterThan(40);

      const lines: string[] = [];
      const code = await main(["--confirm"], {
        readHandOver: async () => HAND_OVER, write: line => { lines.push(line); },
        fetchesFor: gatePart => createPreviewGateFetches({ ...gatePart, anthropic_budget_socket: gate.socket }),
        remainingFor: (_socket, scopeId) => createPreviewRemainingRpcPort({ budget_socket: gate.socket, scope_id: scopeId })
      });
      expect([code, lines.at(-1)]).toEqual([CHECK_TRIAL_EXIT.FAIL, "CHECK TRIAL: FAIL"]);
      expect(gate.calls).toHaveLength(268);
      for (const spy of [...database, ...writers, ...promiseWriters, ...spawners]) expect(spy, spy.getMockName()).not.toHaveBeenCalled();
      for (const spy of opens) for (const [, flags] of spy.mock.calls) expect(READ_ONLY.has(flags), String(flags)).toBe(true);
    } finally {
      vi.restoreAllMocks();
      syncBuiltinESMExports();
      await gate.close();
    }
  });

  it("the spies would see a write: a control through the same named imports", async () => {
    const spy = vi.spyOn(fs, "mkdtempSync").mockImplementation(() => "/nowhere");
    syncBuiltinESMExports();
    const { mkdtempSync: named } = await import("node:fs");
    named("x");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("run as the server runs it: under tsx with its cache off", () => {
  /** start.ts under the release's own tsx loader, with stdin the hand-over, and only the environment the launcher gives it. */
  function runUnderTsx(cacheOff: boolean) {
    const home = mkdtempSync(join(tmpdir(), "ctc-"));
    try {
      const result = spawnSync(process.execPath, [`--import=./node_modules/tsx/dist/loader.mjs`, "tools/check-trial/start.ts", "--confirm"], {
        cwd: ROOT, input: HAND_OVER, encoding: "utf8", timeout: 120_000,
        env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", TMPDIR: `${home}/`, HOME: home, ...(cacheOff ? { TSX_DISABLE_CACHE: "1" } : {}) }
      });
      return { status: result.status, lines: result.stdout.trim().split("\n"), left: readdirSync(home) };
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  }

  it("loads, says each stage, refuses without a gate, and leaves the folders tsx would cache in empty", () => {
    const result = runUnderTsx(true);
    expect(result.lines.slice(0, 2)).toEqual(["CHECK_TRIAL_STAGE LOADED", "CHECK_TRIAL_STAGE IMPORTED"]);
    expect(result.lines.at(-1)).toBe("CHECK TRIAL: NOT STARTED: the Anthropic gate did not answer its read-only question (/remaining); nothing was called");
    expect(result.status).toBe(CHECK_TRIAL_EXIT.NOT_STARTED);
    expect(result.left).toEqual([]);
  });

  it("a control: with the cache on, tsx would write there", () => {
    expect(runUnderTsx(false).left.some(name => name.startsWith("tsx-"))).toBe(true);
  });
});
