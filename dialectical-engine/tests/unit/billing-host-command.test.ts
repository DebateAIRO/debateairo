import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BILLING_TOOL_FILES, hostCommand, hostLayoutOf, refundDoneCommand } from "../../apps/api/src/billing/refunds.js";
import { ON_HOST } from "../support/runbookHostCommands.js";

const read = (path: string): string => readFileSync(resolve(path), "utf8");
const CHARGE = "0123456789abcdef0123456789abcdef";
const NAMES_FILE = "/root/preview-archive/main-site/names.sh";

describe("an owner command, as it runs on the server the process runs on", () => {
  it("reads the server from the folder the process was started in", () => {
    expect(hostLayoutOf("/opt/debateai-v3-preview/releases/auth-dev-candidate-0bec2701c-r37-v1-api/dialectical-engine")).toBe("MAIN_SITE");
    expect(hostLayoutOf("/opt/debateai/dialectical-engine")).toBe("RUNBOOK");
    expect(hostLayoutOf(process.cwd())).toBe("RUNBOOK");
    // The release root the main site's launcher itself requires.
    expect(read("deploy/preview-auth-dev/v1/launch-plan.mjs")).toContain("^/opt/debateai-v3-preview/releases/auth-dev-");
  });

  it("keeps the runbook's form where the runbook's folders exist", () => {
    expect(hostCommand("billing:check", "RUNBOOK")).toBe(`${ON_HOST} billing:check`);
    expect(hostCommand("billing:check")).toBe(`${ON_HOST} billing:check`);
  });

  it("names the guide's names file and RUNAPI with the tool's file on the main site", () => {
    const printed = hostCommand(`billing:refund-done --charge ${CHARGE} --amount 97.49`, "MAIN_SITE");
    expect(printed).toBe(`bash -euo pipefail -c '. ${NAMES_FILE}; RUNAPI "$@"' RUNAPI`
      + ` apps/api/src/billing/refund-done-cli.ts --charge ${CHARGE} --amount 97.49`);
    expect(printed).not.toContain("/etc/debateai/api.env");
    expect(printed).not.toContain("/opt/debateai/dialectical-engine");
    expect(hostCommand("billing:check", "MAIN_SITE")).toBe(`bash -euo pipefail -c '. ${NAMES_FILE}; RUNAPI "$@"' RUNAPI apps/api/src/billing/check-cli.ts`);
    expect(() => hostCommand("billing:no-such-tool --flag", "MAIN_SITE")).toThrow("BILLING_HOST_COMMAND_UNKNOWN");
  });

  it("runs the same tool with the same words as the guide's REFUNDDONE step", () => {
    const guide = read("deploy/preview-auth-dev/v1/MAIN-SITE.md");
    expect(guide).toContain(`. ${NAMES_FILE}\n# REFUNDDONE:`);
    expect(guide).toContain("RUNAPI apps/api/src/billing/refund-done-cli.ts --charge '<the charge reference");
    expect(guide).toContain("RUNAPI() { systemd-run ");
  });

  it("hands every word after RUNAPI to the tool, a flag added at the end included", () => {
    const folder = mkdtempSync(join(tmpdir(), "host-command-"));
    try {
      const names = join(folder, "names.sh");
      writeFileSync(names, "RUNAPI() { printf '%s\\n' \"$@\"; }\n");
      const line = `${hostCommand(`billing:refund-done --charge ${CHARGE} --amount 97.49`, "MAIN_SITE").replace(NAMES_FILE, names)} --confirm`;
      const printed = execFileSync("bash", ["-c", line], { encoding: "utf8" });
      expect(printed.trim().split("\n")).toEqual([
        "apps/api/src/billing/refund-done-cli.ts", "--charge", CHARGE, "--amount", "97.49", "--confirm"
      ]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it("knows the file of every billing tool a text names, as package.json runs it", () => {
    const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
    for (const [name, file] of Object.entries(BILLING_TOOL_FILES)) expect(scripts[name]).toBe(`tsx ${file}`);
    const named = new Set<string>();
    for (const entry of readdirSync(resolve("apps/api/src/billing"))) {
      if (!entry.endsWith(".ts")) continue;
      for (const match of read(`apps/api/src/billing/${entry}`).matchAll(/hostCommand\([`"](billing:[a-z-]+)/gu)) named.add(match[1]!);
    }
    expect(named.size).toBeGreaterThan(5);
    for (const name of named) expect(Object.keys(BILLING_TOOL_FILES)).toContain(name);
  });

  it("writes the refund command without --confirm: run as given it only shows what it would record", () => {
    expect(refundDoneCommand(CHARGE, 97_490_000)).toBe(`${ON_HOST} billing:refund-done --charge ${CHARGE} --amount 97.49`);
  });
});
