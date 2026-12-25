// The upload tooling knows the private copies switch, PRIVATE_COPY_OFFERED, for all three programs, and every example
// it ships holds it off. The runner's and the API's come from their own settings shapes (the test site's kit takes its
// API and runner keys from them); the website's from the kit's UI list. Turning one on is the owner's line in the
// server's own file, in the order runner, API, website (MAIN-SITE.md 5.12): no file in this tree turns it on.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { API_ENVIRONMENT_KEYS, RUNNER_ENVIRONMENT_KEYS } from "../../packages/register/src/runtime-environment.js";

const ROOT = resolve(import.meta.dirname, "../..");
const SETTING = "PRIVATE_COPY_OFFERED";
const read = (path: string) => readFileSync(resolve(ROOT, path), "utf8");
const EXAMPLES = ["deploy/vps/env/api.env.example", "deploy/vps/env/runner.env.example", "deploy/vps/env/ui.env.example", "apps/ui/.env.local.example"] as const;

function filesUnder(folder: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) { if (name !== "node_modules") out.push(...filesUnder(path)); }
    else out.push(path);
  }
  return out;
}

describe("the private copies switch is known to the upload tooling, and off everywhere", () => {
  it("the API's and the runner's settings shapes know it, as an optional setting", () => {
    expect(API_ENVIRONMENT_KEYS.optional).toContain(SETTING);
    expect(RUNNER_ENVIRONMENT_KEYS.optional).toContain(SETTING);
  });

  it("the test site's website starter lets it through, and names the website's start refusal", () => {
    const environment = read("deploy/preview-auth-dev/v1/environment.mjs");
    const list = /^const UI=\[(.*)\];$/m.exec(environment)?.[1];
    expect(list?.split(",")).toContain(`'${SETTING}'`);
    expect(read("deploy/preview-auth-dev/v1/startup-refusals.mjs")).toContain("/^PRIVATE_COPY_OFFERED_INVALID$/");
  });

  it.each(EXAMPLES)("%s holds the line once, set to false", (example) => {
    const lines = read(example).split("\n").filter((line) => line.startsWith(`${SETTING}=`));
    expect(lines).toEqual([`${SETTING}=false`]);
  });

  it("no file under deploy/ holds the switch on", () => {
    const on = filesUnder(resolve(ROOT, "deploy"))
      .filter((path) => new RegExp(`(^|[^A-Z_])${SETTING}=(?!false\\b)`, "mu").test(readFileSync(path, "utf8")))
      .map((path) => relative(ROOT, path));
    expect(on).toEqual([]);
  });

  it("the order, runner then API then website, is written in the examples and in the owner's runbook", () => {
    expect(read("deploy/vps/env/runner.env.example").replace(/#\s*/gu, "").replace(/\s+/gu, " ")).toContain("The order when they go on: this one first, then the API's PRIVATE_COPY_OFFERED, then the website's.");
    expect(read("deploy/vps/env/api.env.example").replace(/#\s*/gu, "").replace(/\s+/gu, " "))
      .toContain("the runner's PRIVATE_COPY_OFFERED first (it writes the copies), then this one (it takes the digs), then the website's (it shows the box).");
    expect(read("deploy/vps/env/ui.env.example").replace(/#\s*/gu, "").replace(/\s+/gu, " ")).toContain("Set it to true only after the runner's and then the API's PRIVATE_COPY_OFFERED are on");
    const runbook = read("deploy/preview-auth-dev/v1/MAIN-SITE.md");
    const start = runbook.indexOf("### 5.12 Private copies of public debates: three switches, all off");
    expect(start).toBeGreaterThan(runbook.indexOf("### 5.11 "));
    expect(start).toBeLessThan(runbook.indexOf("## 6. Friends' test"));
    const section = runbook.slice(start, runbook.indexOf("## 6. Friends' test")).replace(/\s+/gu, " ");
    expect(section).toContain("On: the runner first, then the API, then the website.");
    expect(section).toContain("Off again: the other way round, the website first, then the API, then the runner.");
    expect(section).toContain("Today none of the files holds the line, so all three are off.");
    // The owner's answer of 24 December 2026: on after the next upload, by the operator, never during one.
    expect(section).not.toContain("No step of this document turns the switches on yet");
    expect(section).toContain("After the upload is finished and checked, never during one");
    // An older release refuses the name in all three programs, without naming it; the one order SAME refuses.
    expect(section).toContain("A release from before private copies refuses the name in all three programs, even as `false`");
    expect(section).toContain("never into `api.env`, `runner.env`, `ui.env` or an older release's file");
    expect(section).toContain("`BAD ORDER_API_RUNNER_PRIVATE_COPY_OFFERED:<label>` (a line absent counts as off)");
  });

  it("part 10 of the owner's runbook has a row for each code of the switch, and of the logo id beside it", () => {
    const runbook = read("deploy/preview-auth-dev/v1/MAIN-SITE.md");
    const part10 = runbook.slice(runbook.indexOf("## 10. Every named refusal code of these locks"));
    for (const code of ["PRIVATE_COPY_OFFERED_INVALID", "NETOPIA_LOGO_ID_INVALID", "BAD UI_PRIVATE_COPY_OFFERED:<label>",
      "BAD UI_NETOPIA_LOGO_ID:<label>", "BAD ORDER_API_RUNNER_PRIVATE_COPY_OFFERED:<label>"]) expect(part10, code).toContain(`| \`${code}\` |`);
    // The rows sit above the last five, the per-request and per-mail rows.
    const rows = part10.split("\n").filter((line) => line.startsWith("| `") || line.startsWith("| bare ") || line.startsWith("| a plain "));
    const last = rows.findIndex((line) => line.startsWith("| `PREVIEW_TEAM_ONLY`"));
    expect(rows.length - last).toBe(5);
    expect(rows.findIndex((line) => line.startsWith("| `BAD ORDER_API_RUNNER_PRIVATE_COPY_OFFERED:"))).toBeLessThan(last);
  });
});
