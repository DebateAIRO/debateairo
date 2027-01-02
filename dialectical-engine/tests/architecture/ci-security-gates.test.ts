// tests/architecture/ci-security-gates.test.ts
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
const gitRoot = resolve(import.meta.dirname, "../../..");
const read = (p: string) => readFileSync(resolve(gitRoot, p), "utf8");
const workflowFiles = () => readdirSync(resolve(gitRoot, ".github/workflows")).filter((name) => /\.ya?ml$/.test(name)).sort()
  .map((name) => `.github/workflows/${name}`);
const { commandArguments } = await import(pathToFileURL(resolve(gitRoot, "dialectical-engine/tools/source-map-hotfix.mjs")).href) as {
  commandArguments: (label: string) => string[];
};

function executableGateCommands(workflow: string): string[] {
  return [...workflow.matchAll(/^      - run: ([^\n]+)$/gm)].map((match) => {
    const run = match[1]!.replace(/\s+#.*$/, "").trim();
    const wrapper = /^node tools\/source-map-hotfix\.mjs ([a-z]+)$/.exec(run);
    if (run.startsWith("node tools/source-map-hotfix.mjs") && !wrapper) throw new Error("CI_WRAPPER_COMMAND_INVALID");
    return wrapper ? ["pnpm", ...commandArguments(wrapper[1]!)].join(" ") : run;
  });
}

/**
 * The single Node version humans and CI install. Since dev's 932ed6b5 `engines.node` is a
 * RANGE, not an exact version — an exact single-patch pin names one host's Homebrew bottle,
 * which V's 2026-09-17 rule forbids — so the version to install is the range's FLOOR, and
 * that is the one number `.nvmrc` and the workflow may carry.
 */
function declaredNodeFloor(): string {
  const engines = JSON.parse(read("dialectical-engine/package.json")).engines.node as string;
  const match = /^>=(\d+\.\d+\.\d+) <\d+$/.exec(engines);
  expect(match, `engines.node must be a ">=x.y.z <major" range, got ${engines}`).not.toBeNull();
  return match![1]!;
}

/**
 * The dependency audit must be able to stop a pull request. One line in the workflow is enough to take that away, and every command stays as it
 * was: `continue-on-error: true` or `if: false` under the step, an `env:` that makes pnpm look at less, a step before it that writes such a
 * variable. So the job that runs the audit, and the last job that reads its result, are held here word for word.
 *
 * To change one of the two jobs on purpose (a newer action, a new Node version, another step), change its text here in the same commit. The
 * audit stays the whole of its step, with nothing under it.
 */
const HELD_JOBS: Record<string, string> = {
  "verify-static": `  verify-static:
    runs-on: ubuntu-latest
    defaults: { run: { working-directory: dialectical-engine } }
    steps:
      - uses: actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0
      - uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4.3.0
        with: { version: 11.20.0 }
      - uses: actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0
        with: { node-version: 26.8.2, cache: pnpm, cache-dependency-path: dialectical-engine/pnpm-lock.yaml }
      - run: node tools/source-map-hotfix.mjs install # pnpm install --frozen-lockfile
      - run: node tools/source-map-hotfix.mjs generate # pnpm run generate:contract
      - run: node tools/source-map-hotfix.mjs typecheck # pnpm run typecheck
      - run: node tools/source-map-hotfix.mjs audit # pnpm audit --audit-level=moderate
`,
  verify: `  verify:
    needs: [verify-static, verify-tests]
    if: always()
    runs-on: ubuntu-latest
    steps:
      - name: The static checks and all four test parts passed
        env:
          STATIC_CHECKS: \${{ needs.verify-static.result }}
          TEST_PARTS: \${{ needs.verify-tests.result }}
        run: |
          echo "verify-static: $STATIC_CHECKS, verify-tests: $TEST_PARTS"
          [ "$STATIC_CHECKS" = "success" ] && [ "$TEST_PARTS" = "success" ]
`
};
const CHANGE_BOTH = "the job in .github/workflows/security.yml and HELD_JOBS in this file must say the same; change both, and leave nothing under the audit step";
/**
 * The job `name` of a workflow: from its name to the next node that is indented as little. A comment may sit at any column and ends nothing, so
 * only the comments after the job's last line, which belong to the next job, are left out.
 */
function jobText(workflow: string, name: string): string {
  const lines = workflow.split("\n");
  const start = lines.indexOf(`  ${name}:`);
  if (start === -1) return "";
  const length = lines.slice(start + 1).findIndex((line) => /^ {0,2}[^\s#]/.test(line));
  const job = lines.slice(start, length === -1 ? lines.length : start + 1 + length);
  return `${job.slice(0, job.findLastIndex((line) => /^\s*[^\s#]/.test(line)) + 1).join("\n")}\n`;
}
/** What in this workflow could keep the audit from stopping a pull request. */
function auditWeakenings(workflow: string): string[] {
  const top = workflow.split(/\r\n?|\n/u).filter((line) => /^[^\s#]/.test(line)).map((line) => line.replace(/:.*$/, ""));
  return [
    ...Object.entries(HELD_JOBS).filter(([name, text]) => jobText(workflow, name) !== text).map(([name]) => name),
    ...(top.join() === "name,on,permissions,concurrency,jobs" ? [] : ["top of the file"])
  ];
}

describe("CI security gates (F-03)", () => {
  it("ships the workflow, dependabot and gitleaks config", () => {
    for (const p of [".github/workflows/security.yml", ".github/dependabot.yml", ".gitleaks.toml"]) expect(existsSync(resolve(gitRoot, p)), p).toBe(true);
  });
  it("pins the ruled Node and runs every gate", () => {
    const wf = read(".github/workflows/security.yml");
    for (const needle of [`node-version: ${declaredNodeFloor()}`, "gitleaks", "github/codeql-action/analyze"]) expect(wf).toContain(needle);
    expect(executableGateCommands(wf)).toEqual([
      // job verify-static
      "pnpm install --frozen-lockfile", "pnpm run generate:contract", "pnpm run typecheck", "pnpm audit --audit-level=moderate",
      // job verify-tests, once per part
      "pnpm install --frozen-lockfile", "pnpm run generate:contract", "pnpm run test:ci-gate",
      // job auth-integration-tests (2026-10-09), once per part; the registration suite has its own workflow (see below)
      "pnpm install --frozen-lockfile", "pnpm run generate:contract", "pnpm run test:ci-integration"
    ]);
  });
  // 2026-11-01: side by side halves verify's test step, but test runs in parallel have frozen a 16 GB Mac. So it is a
  // setting on CI steps only, off everywhere else. The auth-integration step has it too: each of its files starts a
  // PostgreSQL of its own, and one at a time they made the slowest required check. The registration suite's timing
  // bounds need the machine to themselves, so its workflow never sets it.
  it("runs test files side by side only in the two test steps of the security workflow", () => {
    const wf = read(".github/workflows/security.yml");
    const setting = 'env:\n          CI_TEST_FILES_SIDE_BY_SIDE: "1"\n          CI_TEST_PART: "${{ matrix.part }}/4"\n          CI_CHANGED_SINCE: ' +
      "${{ github.event_name == 'pull_request' && github.base_ref == 'dev' && github.event.pull_request.base.sha || '' }}";
    const verify = wf.slice(wf.indexOf("\n  verify-tests:\n"), wf.indexOf("\n  verify:\n"));
    const integration = wf.slice(wf.indexOf("\n  auth-integration-tests:\n"), wf.indexOf("\n  auth-integration:\n"));
    expect(wf.split("CI_TEST_FILES_SIDE_BY_SIDE")).toHaveLength(3);
    expect(verify).toContain(`- run: node tools/source-map-hotfix.mjs tests # pnpm run test:ci-gate\n        ${setting}\n`);
    expect(`${integration}\n`).toContain(`- run: node tools/source-map-hotfix.mjs integration # pnpm run test:ci-integration\n        ${setting}\n`);
    expect(read(".github/workflows/registration-integration.yml")).not.toContain("CI_TEST_FILES_SIDE_BY_SIDE");
    expect(read("dialectical-engine/vitest.config.ts")).toContain('fileParallelism: process.env.CI_TEST_FILES_SIDE_BY_SIDE === "1",');
  });
  // 2026-10-09 (review of PR #82): the integration suites are the only real proof of the sign-in and account-security
  // rules, and `verify` never ran tests/integration. A separate job runs the curated list through the same gate.
  it("runs the curated auth/security integration suites in their own job, through the known-red gate", async () => {
    const wf = read(".github/workflows/security.yml");
    const job = wf.slice(wf.indexOf("\n  auth-integration-tests:\n"), wf.indexOf("\n  auth-integration:\n"));
    expect(wf).toMatch(/^  pull_request: \{ branches: \[main, dev\] \}$/m);
    expect(wf).not.toContain("registration-integration:");
    expect(job).toContain("runs-on: ubuntu-latest");
    expect(job).toContain(`node-version: ${declaredNodeFloor()}`);
    expect(executableGateCommands(job)).toEqual(["pnpm install --frozen-lockfile", "pnpm run generate:contract", "pnpm run test:ci-integration"]);
    const scripts = JSON.parse(read("dialectical-engine/package.json")).scripts as Record<string, string>;
    expect(scripts["test:ci-integration"]).toBe("node tools/ci-known-red.mjs @tests/ci-integration-auth.txt");
    const { expandTargets } = await import(pathToFileURL(resolve(gitRoot, "dialectical-engine/tools/ci-known-red.mjs")).href) as {
      expandTargets: (args: string[]) => { targets: string[]; invalid: string[] };
    };
    expect(scripts["test:ci-integration-registration"]).toBe("node tools/ci-known-red.mjs @tests/ci-integration-registration.txt");
    const { targets, invalid } = expandTargets(["@tests/ci-integration-auth.txt", "@tests/ci-integration-registration.txt"]);
    expect(invalid).toEqual([]);
    for (const file of targets) expect(file).toMatch(/^tests\/integration\/[\w.-]+\.test\.ts$/);
    // The suites the review named as the only real proof of each rule stay on the list.
    for (const name of ["verification-send-budget", "session-database", "phone-profile-database", "recovery-email-database",
      "backup-email-database", "password-reset-flow", "email-mfa-flow", "mfa-recovery-database", "consumer-recovery-journey",
      "registration-database", "account-flow-release-upgrade", "staff-access-database", "staff-http-database",
      "staff-security-acceptance", "staff-disable-races", "staff-webauthn-database"]) {
      expect(targets, name).toContain(`tests/integration/${name}.test.ts`);
    }
  });
  // The two required checks are named `verify` and `auth-integration`. Each runs its tests as parts on several
  // machines, so three things must hold or a pull request could merge with tests that ran nowhere: the parts in the
  // matrix are exactly 1..N for the N the test step divides by; the job with the required name waits for the parts;
  // and it runs whatever happened to them (a skipped job counts as passed for a required check) and passes only on
  // their success.
  it("splits each required check into parts that cover every file, behind a last job that keeps the required name", () => {
    const wf = read(".github/workflows/security.yml");
    const jobNames = [...wf.matchAll(/^  ([\w-]+):$/gm)].map((match) => match[1]);
    const body = (name: string): string => {
      const start = wf.indexOf(`\n  ${name}:\n`);
      const next = jobNames[jobNames.indexOf(name) + 1];
      expect(start, name).toBeGreaterThanOrEqual(0);
      return wf.slice(start, next === undefined ? wf.length : wf.indexOf(`\n  ${next}:\n`));
    };
    for (const [required, parts, others] of [["verify", "verify-tests", ["verify-static"]], ["auth-integration", "auth-integration-tests", []]] as const) {
      expect(jobNames.filter((name) => name === required), required).toHaveLength(1);
      const tests = body(parts);
      const matrix = /^    strategy: \{ fail-fast: false, matrix: \{ part: \[([\d, ]+)\] \} \}$/m.exec(tests)?.[1]?.split(", ").map(Number);
      const divisor = Number(/CI_TEST_PART: "\$\{\{ matrix\.part \}\}\/(\d+)"/.exec(tests)?.[1]);
      expect(divisor, parts).toBeGreaterThanOrEqual(2);
      expect(matrix, parts).toEqual(Array.from({ length: divisor }, (_, index) => index + 1));
      expect(tests.split('CI_TEST_PART: "')).toHaveLength(2);
      const last = body(required);
      expect(last).toContain(`\n    needs: [${[...others, parts].join(", ")}]\n    if: always()\n`);
      for (const needed of [...others, parts]) expect(last).toContain(`\${{ needs.${needed}.result }}`);
      const script = last.slice(last.indexOf("        run: |\n") + "        run: |\n".length).split("\n");
      const lastLine = script.filter((line, index) => script.slice(0, index + 1).every((earlier) => earlier.startsWith("          "))).at(-1);
      expect(lastLine?.trim()).toBe(
        others.length === 0 ? '[ "$TEST_PARTS" = "success" ]' : '[ "$STATIC_CHECKS" = "success" ] && [ "$TEST_PARTS" = "success" ]'
      );
    }
  });
  // A text-only pull request (legal texts, documents) runs only the tests that can notice it. That is safe only while
  // the whole suite still runs somewhere: the setting must be empty on a push, so dev runs everything after the merge,
  // and it applies to pull requests into dev alone. Both test steps need the base commit in their checkout to compare.
  it("narrows the tests only for a pull request into dev, and never on a push", () => {
    const wf = read(".github/workflows/security.yml");
    const setting = "CI_CHANGED_SINCE: ${{ github.event_name == 'pull_request' && github.base_ref == 'dev' && github.event.pull_request.base.sha || '' }}";
    expect(wf.split("          CI_CHANGED_SINCE: ")).toHaveLength(3);
    expect(wf.split(`          ${setting}\n`)).toHaveLength(3);
    for (const [from, to] of [["verify-tests", "verify"], ["auth-integration-tests", "auth-integration"]] as const) {
      const job = wf.slice(wf.indexOf(`\n  ${from}:\n`), wf.indexOf(`\n  ${to}:\n`));
      expect(job, from).toContain(setting);
      expect(job, from).toContain("# v4.4.0\n        with: { fetch-depth: 0 }\n");
    }
    for (const workflow of workflowFiles().filter((name) => !name.endsWith("/security.yml"))) expect(read(workflow), workflow).not.toContain("CI_CHANGED_SINCE");
  });
  // 2026-10-09: the registration/verification-mail suite alone takes ~34 minutes, so it is NOT run on every pull request.
  // Its own workflow runs it when a path that can change its outcome changes, nightly against dev, and by hand.
  it("runs the long registration suite only on relevant changes, nightly against dev and by hand", () => {
    const wf = read(".github/workflows/registration-integration.yml");
    expect(executableGateCommands(wf)).toEqual(["pnpm install --frozen-lockfile", "pnpm run generate:contract", "pnpm run test:ci-integration-registration"]);
    expect(wf).toContain("runs-on: ubuntu-latest");
    expect(wf).toContain(`node-version: ${declaredNodeFloor()}`);
    expect(wf).toMatch(/^    timeout-minutes: 120$/m);
    expect(wf).toMatch(/^  schedule: \[\{ cron: "30 3 \* \* \*" \}\]$/m);
    expect(wf).toMatch(/^  workflow_dispatch:$/m);
    expect(wf).toContain(`ref: "\${{ github.event_name == 'schedule' && 'dev' || '' }}"`);
    expect(wf).not.toMatch(/^  push:/m);
    const pullRequest = wf.slice(wf.indexOf("\n  pull_request:\n"), wf.indexOf("\n  schedule:"));
    expect(pullRequest).toContain("branches: [main, dev]");
    const paths = [...pullRequest.matchAll(/^      - "([^"]+)"$/gm)].map((match) => match[1]);
    for (const path of ["dialectical-engine/migrations/**", "dialectical-engine/packages/db/**", "dialectical-engine/apps/api/src/registration*",
      "dialectical-engine/apps/api/src/sessions.ts", "dialectical-engine/apps/api/src/turnstile.ts",
      "dialectical-engine/tests/integration/registration-database.test.ts",
      "dialectical-engine/tests/ci-integration-registration.txt", "dialectical-engine/tools/ci-known-red.mjs",
      ".github/workflows/registration-integration.yml"]) expect(paths, path).toContain(path);
    // The suite's helpers are listed one by one, never as the whole folder: tests/support holds the helpers of every
    // other suite, and a new one there used to start this 50-minute run. The list must hold every helper the suite
    // loads, directly or through another helper, and the master-key list its guard reads.
    expect(paths).not.toContain("dialectical-engine/tests/support/**");
    const product = resolve(gitRoot, "dialectical-engine");
    const loaded = new Set<string>();
    const pending = ["tests/integration/registration-database.test.ts"];
    while (pending.length > 0) {
      const file = pending.pop()!;
      if (loaded.has(file)) continue;
      loaded.add(file);
      for (const match of read(`dialectical-engine/${file}`).matchAll(/\b(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/gu)) {
        const target = relative(product, resolve(product, dirname(file), match[1]!)).split(sep).join("/").replace(/\.js$/u, ".ts");
        if (target.startsWith("tests/support/") && existsSync(resolve(product, target))) pending.push(target);
      }
    }
    const helpers = [...loaded].filter((file) => file.startsWith("tests/support/")).sort();
    expect(helpers).toContain("tests/support/testDatabase.ts");
    expect(helpers).toContain("tests/support/master-key-guard.ts");
    for (const helper of [...helpers, "tests/support/master-key-files.txt"]) expect(paths, helper).toContain(`dialectical-engine/${helper}`);
    expect(paths.filter((path) => path!.startsWith("dialectical-engine/tests/support/")).sort())
      .toEqual([...helpers, "tests/support/master-key-files.txt"].map((helper) => `dialectical-engine/${helper}`).sort());
    // Every listed path names something that exists, so a rename cannot silently stop the trigger.
    const scripts = JSON.parse(read("dialectical-engine/package.json")).scripts as Record<string, string>;
    expect(scripts["test:ci-integration-registration"]).toBe("node tools/ci-known-red.mjs @tests/ci-integration-registration.txt");
    for (const path of paths) {
      const fixed = path!.replace(/\/\*\*$/, "").replace(/\*$/, "");
      const existing = path!.endsWith("*") && !path!.endsWith("/**")
        ? readdirSync(resolve(gitRoot, dirname(fixed))).some((entry) => entry.startsWith(basename(fixed)))
        : existsSync(resolve(gitRoot, fixed));
      expect(existing, path).toBe(true);
    }
  });
  it("cannot satisfy an executable gate with a comment or removed step", () => {
    const wf = read(".github/workflows/security.yml");
    const auditLine = /^      - run: node tools\/source-map-hotfix\.mjs audit[^\n]*$/m;
    for (const changed of [wf.replace(auditLine, "      # pnpm audit --audit-level=moderate"), wf.replace(auditLine, "")]) {
      expect(executableGateCommands(changed)).not.toContain("pnpm audit --audit-level=moderate");
    }
    expect(() => executableGateCommands(wf.replace("mjs audit", "mjs audit extra"))).toThrow("CI_WRAPPER_COMMAND_INVALID");
  });
  it("holds the job that runs the dependency audit, and the job that reads its result, word for word", () => {
    const wf = read(".github/workflows/security.yml");
    for (const [name, text] of Object.entries(HELD_JOBS)) expect(jobText(wf, name), CHANGE_BOTH).toBe(text);
    expect(HELD_JOBS["verify-static"]!.endsWith("\n      - run: node tools/source-map-hotfix.mjs audit # pnpm audit --audit-level=moderate\n")).toBe(true);
    expect(auditWeakenings(wf), "nothing but name, on, permissions, concurrency and jobs at the top of the file: an env or defaults there reaches the audit").toEqual([]);
  });
  const AUDIT_STEP = "      - run: node tools/source-map-hotfix.mjs audit # pnpm audit --audit-level=moderate\n";
  const STATIC_JOB = "  verify-static:\n";
  const RESULT_STEP = "      - name: The static checks and all four test parts passed\n";
  it.each([
    ["verify-static", "a failed audit that does not count", AUDIT_STEP, `${AUDIT_STEP}        continue-on-error: true\n`],
    ["verify-static", "an audit that never runs", AUDIT_STEP, `${AUDIT_STEP}        if: false\n`],
    ["verify-static", "a variable on the step", AUDIT_STEP, `${AUDIT_STEP}        env: { pnpm_config_only: production }\n`],
    ["verify-static", "a comment between the step and a line under it", AUDIT_STEP, `${AUDIT_STEP}\n        # why\n        continue-on-error: true\n`],
    ["verify-static", "a comment at the start of the line between them", AUDIT_STEP, `${AUDIT_STEP}# why\n        continue-on-error: true\n`],
    ["verify-static", "a variable on the job", STATIC_JOB, `${STATIC_JOB}    env: { NODE_OPTIONS: --require ./x.cjs }\n`],
    ["verify-static", "a job that never runs", STATIC_JOB, `${STATIC_JOB}    if: false\n`],
    ["verify-static", "a job whose failure does not count", STATIC_JOB, `${STATIC_JOB}    continue-on-error: true\n`],
    ["verify-static", "a step that writes a variable for the steps after it", AUDIT_STEP, `      - run: echo pnpm_config_only=production >> "$GITHUB_ENV"\n${AUDIT_STEP}`],
    ["verify-static", "another folder for the audit", AUDIT_STEP, `${AUDIT_STEP}        working-directory: elsewhere\n`],
    ["verify-static", "no job of that name", STATIC_JOB, "  another-name:\n"],
    ["verify", "a last job that passes whatever the audit said", RESULT_STEP, `${RESULT_STEP}        continue-on-error: true\n`],
    ["top of the file", "a variable for every job", "jobs:\n", "env: { pnpm_config_only: production }\njobs:\n"],
    ["top of the file", "a variable for every job, at the end", "jobs:\n", "jobs:\n  nothing: {}\nenv:\n  pnpm_config_registry: https://elsewhere.invalid/\n"]
  ])("notices in %s: %s", (place, _what, from, to) => {
    const wf = read(".github/workflows/security.yml");
    expect(wf.split(from)).toHaveLength(2);
    expect(auditWeakenings(wf.replace(from, () => to))).toContain(place);
  });
  it("runs the recorded known-red gate, not a raw vitest sweep (B31)", () => {
    const wf = read(".github/workflows/security.yml");
    expect(executableGateCommands(wf)).toContain("pnpm run test:ci-gate");
    expect(wf).not.toContain("vitest run tests/unit tests/architecture");
    const scripts = JSON.parse(read("dialectical-engine/package.json")).scripts as Record<string, string>;
    // tests/render joined the gate by V's ruling of 2026-09-28: it is the only
    // suite that draws the pages, and the review marks and library frame it
    // pinned were lost for weeks while CI never ran it.
    expect(scripts["test:ci-gate"]).toBe("node tools/ci-known-red.mjs tests/unit tests/architecture tests/render");
    expect(existsSync(resolve(gitRoot, "dialectical-engine/tests/ci-known-red.txt"))).toBe(true);
  });
  it("dependabot watches npm and actions weekly", () => {
    const db = read(".github/dependabot.yml");
    expect(db).toContain('package-ecosystem: "npm"'); expect(db).toContain('directory: "/dialectical-engine"');
    expect(db).toContain('package-ecosystem: "github-actions"'); expect(db.match(/interval: "weekly"/g)?.length).toBe(2);
  });
  // V-2 item 3 (ruled 2026-09-22): the update bot waits out this repository's OWN release-age
  // cooldown. Without it Dependabot would open pull requests for versions `pnpm install` then
  // refuses to resolve — and a version hours old is exactly what a registry hijack ships. The two
  // numbers live in two files, so they are read from both and compared here and can never drift:
  // pnpm's `minimumReleaseAge` is in MINUTES, Dependabot's `cooldown.default-days` in DAYS.
  // Syntax verified against docs.github.com, two pages, both read 2026-09-22. "Dependabot options
  // reference" (/en/code-security/reference/supply-chain-security/dependabot-options-reference)
  // gives the shape: `cooldown` is a mapping under an `updates` entry, `default-days` is its key,
  // and both the npm and the github-actions ecosystems support it. That page does NOT state a day
  // range; "The number of cooldown days must be between 1 and 90" is from the tutorial
  // /en/code-security/tutorials/secure-your-dependencies/optimizing-pr-creation-version-updates,
  // heading "Setting up a cooldown period for dependency updates" — which is the only claim the
  // 1-90 assertion below rests on. An invalid file stops the bot in silence, so the shape is
  // pinned exactly as documented.
  it("makes the update bot wait out the workspace's own cooldown (V-2.3)", () => {
    const minutes = Number(read("dialectical-engine/pnpm-workspace.yaml").match(/^minimumReleaseAge: (\d+)$/m)?.[1]);
    expect(Number.isInteger(minutes) && minutes > 0, "minimumReleaseAge (minutes) in pnpm-workspace.yaml").toBe(true);
    const days = minutes / 1440;
    expect(Number.isInteger(days), `minimumReleaseAge ${minutes} min is not a whole number of days`).toBe(true);
    const cited = "docs.github.com, optimizing-pr-creation-version-updates: \"The number of cooldown days must be between 1 and 90\"";
    expect(days, cited).toBeGreaterThanOrEqual(1);
    expect(days, cited).toBeLessThanOrEqual(90);
    const entries = read(".github/dependabot.yml").split(/^updates:$/m)[1]?.split(/^ {2}- /m).slice(1) ?? [];
    expect(entries.length, "updates entries parsed from .github/dependabot.yml").toBeGreaterThanOrEqual(2);
    for (const entry of entries) {
      const ecosystem = entry.match(/package-ecosystem: "([^"]+)"/)?.[1] ?? "(unnamed entry)";
      expect(entry, `${ecosystem}: no cooldown mapping`).toMatch(/^ {4}cooldown:$/m);
      expect(entry.match(/^ {6}default-days: (\d+)$/m)?.[1], `${ecosystem}: cooldown.default-days`).toBe(String(days));
    }
  });
  it("ships SECURITY.md with a disclosure route", () => {
    expect(existsSync(resolve(gitRoot, "SECURITY.md"))).toBe(true);
    expect(read("SECURITY.md")).toContain("Report a vulnerability");
  });
  it("dependabot targets dev, the live integration branch (L6-F4)", () => {
    // main is the GitHub default branch but is 285 commits stale and has no /dialectical-engine tree.
    const db = read(".github/dependabot.yml");
    expect(db.match(/target-branch: "dev"/g)?.length).toBe(2);
  });
  // DL6-F3 (delta audit 2026-09-18): the secret gate must SEE the directories where agent
  // seats paste command output. Whole-tree exemptions for tests/, docs/ and .hermes/ made it
  // blind to 88 % of the delta's new files; exemptions are per named fixture file instead.
  it("never exempts a whole tree from the secret scan (DL6-F3)", () => {
    const config = read(".gitleaks.toml");
    const paths = config.slice(config.indexOf("paths = ["), config.indexOf("]", config.indexOf("paths = [")));
    expect(paths).not.toMatch(/tests\/\.\*/);
    expect(paths).not.toMatch(/docs\/\.\*/);
    expect(paths).not.toMatch(/hermes\/\.\*/);
    for (const entry of paths.split("\n").filter((line) => line.trim().startsWith("'''"))) {
      expect(entry, entry).toMatch(/\\\.(ts|mjs|json|md)''',?$/);
    }
  });

  // B7b, AMENDED 2026-09-23 (the first CI run of the synced branch): the BLOCKING scan
  // covers the change under review — a pull request's base..head, a push's before..after
  // (a brand-new branch falls back to every ref) — and the weekly schedule keeps scanning
  // every ref as the history audit. With --all on every run, 253 findings that live in
  // OTHER branches' histories blocked a pull request that added none of them. Findings are
  // printed redacted and verbose (file, commit, rule — never the value), and every
  // .gitleaksignore fingerprint carries its reason above it.
  it("runs gitleaks as a pinned, sha256-verified binary, not the licensed action (B7b)", () => {
    const wf = read(".github/workflows/security.yml");
    expect(wf).not.toContain("gitleaks-action");
    expect(wf).not.toContain("GITLEAKS_LICENSE");
    expect(wf).toMatch(/GITLEAKS_VERSION: \d+\.\d+\.\d+/);
    expect(wf).toMatch(/GITLEAKS_SHA256: [0-9a-f]{64}/);
    expect(wf).toMatch(/curl -sSfL[^\n]*gitleaks_\$\{GITLEAKS_VERSION\}_linux_x64\.tar\.gz/);
    expect(wf).toMatch(/sha256sum (--check|-c)/);
    expect(wf).toMatch(/gitleaks" git [^\n]*--redact[^\n]*--verbose[^\n]*--config \.gitleaks\.toml[^\n]*--log-opts="\$LOG_OPTS"/);
    expect(wf).toContain("fetch-depth: 0");
  });

  it("scopes the blocking secret scan to the change under review and keeps every ref on the schedule (B7b, 2026-09-23)", () => {
    const wf = read(".github/workflows/security.yml");
    expect(wf).toMatch(/pull_request\) LOG_OPTS="\$PR_BASE_SHA\.\.\$HEAD_SHA"/);
    expect(wf).toMatch(/push\)[\s\S]*LOG_OPTS="\$PUSH_BEFORE_SHA\.\.\$HEAD_SHA"[\s\S]*LOG_OPTS="--all"/);
    expect(wf).toMatch(/\*\) LOG_OPTS="--all"/);
    expect(wf).toMatch(/PUSH_BEFORE_SHA" != "0{40}"/);
    expect(wf).toMatch(/schedule: \[\{ cron: "[^"]+" \}\]/);
    const ignore = read(".gitleaksignore").split("\n");
    const fingerprints = ignore.filter((line) => /^[0-9a-f]{40}:/.test(line));
    expect(fingerprints.length).toBeGreaterThan(0);
    for (const [index, line] of ignore.entries()) {
      if (!/^[0-9a-f]{40}:/.test(line)) continue;
      const above = ignore.slice(0, index).reverse().find((candidate) => candidate.trim() !== "");
      expect(above, `a reason above ${line.slice(0, 48)}`).toMatch(/^#/);
    }
  });
  // L6-F13, AMENDED 2026-09-22 (DEV-SYNC). Humans and CI must still install exactly one
  // Node version and it must be the one the project declares — now the floor of the
  // engines range rather than an exact engines string.
  //
  // The rule's third leg is STRUCK, mirroring dev's 53a09658: it used to demand that
  // register.bootstrap.json's nodeRuntimeVersion equal the declared runtime. That file is
  // the description of SEALED register version 1. Its nodeRuntimeVersion is a DATED
  // measurement ("node --version on 2026-08-07"), not a declaration of today's runtime,
  // and editing it moves the v1 snapshot hash that the production runbook tells the
  // operator to confirm against the deployed database — dev tried it in 7e9a85a0 and
  // reverted it for exactly that reason. A new runtime pin is a NEW register version
  // (dev's open ticket F-BOOTSTRAP-REGISTER-V2-RUNTIME-PINS), never an edit to a sealed
  // one. What the project DECLARES is engines. So the sealed row is pinned UNCHANGED
  // below, which turns this leg from a demand to edit a seal into a guard on it.
  it("pins one Node version for humans, CI and the register (L6-F13)", () => {
    const floor = declaredNodeFloor();
    expect(existsSync(resolve(gitRoot, ".nvmrc")), ".nvmrc at the git root").toBe(true);
    expect(read(".nvmrc").trim()).toBe(floor);
    for (const workflow of workflowFiles()) {
      const nodeVersions = read(workflow).match(/node-version: [^,}\s]+/g) ?? [];
      for (const pin of nodeVersions) expect(pin, workflow).toBe(`node-version: ${floor}`);
    }
    expect(read(".github/workflows/security.yml")).toContain(`node-version: ${floor}`);
    expect(JSON.parse(read("dialectical-engine/register.bootstrap.json")).values.nodeRuntimeVersion).toBe("v22.23.1");
  });
  it("pins every action to a full commit SHA with its release tag as a comment (L6-F7)", () => {
    // n1-compatibility.yml: side-by-side spec §5, plan A task A10 (pinned and checked in tests/architecture/n1-baseline.test.ts).
    expect(workflowFiles()).toEqual([
      ".github/workflows/limits-check.yml", ".github/workflows/n1-compatibility.yml", ".github/workflows/registration-integration.yml", ".github/workflows/security.yml"
    ]);
    for (const workflow of workflowFiles()) {
      const uses = read(workflow).split("\n").filter((line) => /^\s*-?\s*uses:/.test(line));
      expect(uses.length, workflow).toBeGreaterThan(0);
      for (const line of uses) expect(line, workflow).toMatch(/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });
});
