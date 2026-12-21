// The database half of team funding's steps in the owner's runbook (deploy/preview-auth-dev/v1/MAIN-SITE.md, 5.7b), on
// real PostgreSQL with every migration applied. Publish kit v3 seals a settings version with team funding on; then
// FUNDCHOICE, FUNDCHECK and FUNDOFF run as the runbook has them, in bash, with only the server's commands stood in for:
// each query the block asks is run here on the database and its answer handed back, as psql -XAt prints it, and the
// block's one transaction is run here as the superuser the server's psql connects as, with the block's own
// SET LOCAL ROLE. Limits are made up and small.
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, PostgresInternalAllowanceRepository } from "@debateai/db";
import { canonicalRegisterJson, createPostgresRegisterPublicationPort, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, loadBootstrapRegister, parseCanonicalRegisterJson, parseRegisterVersionText } from "@debateai/register";
import { INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW, STAFF_ACCESS_POLICY_REGISTER_ROW } from "../../packages/register/src/staff-access-policy.js";
import { parseStaffAccessEnvironment } from "../../packages/register/src/runtime-environment.js";
import { buildPreviewSourceRowsV2 } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";
import { buildPreviewSourceRowsV3, composePreviewSnapshotV3, publishPreviewRegisterV3, readSealedSnapshot } from "../../deploy/preview-auth-dev/v1/publish-register-v3.js";
import { TEST_OWNER_LIMIT_ROWS } from "../support/hostedRegisterRows.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

const RUNBOOK = readFileSync(resolve(import.meta.dirname, "../../deploy/preview-auth-dev/v1/MAIN-SITE.md"), "utf8");
const operator = await import("../../deploy/" + "preview-auth-dev/v1/native-operator.mjs");
const environment = await import("../../deploy/" + "preview-auth-dev/v1/environment.mjs");

/** Made-up limits: a quota of at most 7 dollars, 2 a day, 5 a week, for at most 7 days. */
const FUNDING = { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 };
const OTHER = { ...FUNDING, maximumDayMicros: 1_000_000 };
const AMOUNT = /\b(7000000|2000000|5000000|1000000|604800000|4000000)\b/;
const observation = { nodeVersion: "v26.8.2", pnpmVersion: "11.20.0", sourceRevision: "a".repeat(40), sourceTree: "b".repeat(40), operatorSha256: "c".repeat(64), observedAt: "2026-10-13T12:00:00.000Z" };
const HOSTED = { billing: "on", perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS } as const;
const STAFF = {
  STAFF_ACCESS_POLICY_VERSION: "2", PUBLIC_APP_URL: "https://admin.example.test", STAFF_WEBAUTHN_ORIGIN: "https://admin.example.test", STAFF_WEBAUTHN_RP_ID: "admin.example.test",
  STAFF_INDEPENDENT_ALERT_CONFIG_PATH: "/private/fixture/alert.json", STAFF_ALERT_OPERATOR_MODULE_PATH: "/private/fixture/operator.mjs", STAFF_ALERT_OPERATOR_MODULE_SHA256: "a".repeat(64)
};

/** The one block with a line `# <step>: …`. */
function script(step: string): string {
  const at = RUNBOOK.indexOf(`\n# ${step}: `);
  expect(at, step).toBeGreaterThan(0);
  expect(RUNBOOK.indexOf(`\n# ${step}: `, at + 1), step).toBe(-1);
  return RUNBOOK.slice(RUNBOOK.lastIndexOf("```sh\n", at) + 6, RUNBOOK.indexOf("\n```", at));
}
function swapped(text: string, swaps: Readonly<Record<string, string>>): string {
  let out = text;
  for (const [from, to] of Object.entries(swaps)) {
    expect(out, from).toContain(from);
    out = out.replace(from, to);
  }
  return out;
}

let database: TestDatabase;
let folder: string;
const VERSION = 5;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  folder = realpathSync(mkdtempSync(join(tmpdir(), "main-site-team-funding-")));
  // The live shape before team funding (imported as historical version 4; like every live version from 20 to 50, with the
  // engine row in force and its length row, engine-row-required), then the upload's version 5 with team funding on.
  const bootstrap = await loadBootstrapRegister();
  const owned = [STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW].map(row => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef }));
  await createPostgresRegisterPublicationPort(database.pool).importHistorical({ registerVersion: parseRegisterVersionText("4"), rows: [...await buildPreviewSourceRowsV2(bootstrap, observation, undefined, "on", null, null, null,
    lengthGuidancePolicyStartValues(), engineVersionPolicyStartValues()), ...owned] });
  const base = await readSealedSnapshot(database.pool, "4");
  const funded = composePreviewSnapshotV3({ sourceRows: await buildPreviewSourceRowsV3(bootstrap, observation, { ...HOSTED, teamFunding: FUNDING }), baseRows: base.rows, baseRegisterVersion: "4", baseSnapshotSha256: base.snapshotSha256 });
  const approval = { baseRegisterVersion: funded.baseRegisterVersion, baseSnapshotSha256: funded.baseSnapshotSha256, snapshotSha256: funded.snapshotSha256, deltaSha256: funded.deltaSha256 };
  expect(await publishPreviewRegisterV3(database.pool, { publicationId: randomUUID(), sourceRef: "team funding runbook fixture", snapshot: funded, approval })).toMatchObject({ registerVersion: String(VERSION) });
}, 300_000);

afterAll(async () => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  await database?.stop();
});

/** The current release's API file: its settings version, the staff screens on, and team funding's lines for `limits`. */
function apiFile(limits: typeof FUNDING | null): void {
  const lines = ["PUBLIC_APP_URL=https://dezbatere.ro", `REGISTER_VERSION=${VERSION}`, "STAFF_ACCESS_POLICY_VERSION=2", ...(limits === null ? [] : operator.teamFundingEnvironmentLines(limits) as string[])];
  writeFileSync(join(folder, "api-cur.env"), `${lines.join("\n")}\n`);
}

/** What psql -XAt prints for a query: one line per row, columns joined by `|`, NULL as nothing. */
async function psql(sql: string): Promise<string> {
  const result = await database.pool.query({ text: sql, rowMode: "array" });
  return (result.rows as unknown[][]).map(row => row.map(value => (value === null ? "" : String(value))).join("|")).join("\n");
}
/** The transaction's printed line: the value of its one SELECT, as psql -qXAt prints it (the statement tags are quiet). */
async function transaction(sql: string): Promise<string> {
  const results = await database.pool.query(sql) as unknown as { command: string; rows: Record<string, unknown>[] }[];
  const select = results.filter(result => result.command === "SELECT");
  expect(select).toHaveLength(1);
  const value = Object.values(select[0]!.rows[0]!)[0];
  return value === null ? "" : String(value);
}

/**
 * Runs `step` in bash as the runbook has it, with the release table, journalctl and systemctl stood in for and psql
 * answered from the database: a pass that asks a query not answered yet stops there; the query is run here and the
 * step runs again with the answer. The transaction, when the step reaches it, is run here once, the same way.
 */
async function replay(step: string): Promise<Readonly<{ lines: string[]; transaction: string | null }>> {
  const answers: string[] = [];
  let tx: { sql: string; out: string } | null = null;
  for (let pass = 0; pass < 20; pass++) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), "main-site-team-funding-pass-")));
    try {
      answers.forEach((answer, index) => writeFileSync(join(dir, `a${index + 1}`), answer));
      if (tx !== null) writeFileSync(join(dir, "tx-out"), tx.out);
      const swaps: Record<string, string> = {
        'psqlq() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }':
          `D='${dir}'; psqlq() { local n; n=$(( $(cat "$D/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$D/n"; printf '%s' "$1" > "$D/q$n"; [ -f "$D/a$n" ] || return 7; cat "$D/a$n"; }`
      };
      if (step !== "FUNDOFF") {
        swaps['lc() { /usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node "$L/$1" "${@:2}"; }'] =
          `lc() { echo '{"releases":[{"label":"cur","state":"CURRENT"}]}'; }; journalctl() { :; }; systemctl() { echo none; }`;
        swaps["E=/etc/debateai-v3-preview/auth-dev-v1"] = `E='${folder}'`;
      }
      if (step !== "FUNDCHECK") swaps['psqltx() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -qXAt -c "$1"; }'] =
        'psqltx() { printf \'%s\' "$1" > "$D/tx"; [ -f "$D/tx-out" ] || return 7; cat "$D/tx-out"; }';
      const run = spawnSync("bash", ["-c", swapped(script(step), swaps)], { encoding: "utf8" });
      const lines = run.stdout.trim().split("\n");
      const asked = answers.length + 1;
      if (existsSync(join(dir, `q${asked}`)) && !existsSync(join(dir, `a${asked}`))) { answers.push(await psql(readFileSync(join(dir, `q${asked}`), "utf8"))); continue; }
      if (tx === null && existsSync(join(dir, "tx"))) { const sql = readFileSync(join(dir, "tx"), "utf8"); tx = { sql, out: await transaction(sql) }; continue; }
      return { lines, transaction: tx?.sql ?? null };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }
  throw new Error(`${step} asked more than twenty queries`);
}

const allowances = () => new PostgresInternalAllowanceRepository(database.pool);
const canonical = (value: unknown) => parseCanonicalRegisterJson(Buffer.from(JSON.stringify(value)));

describe("team funding's runbook steps on the real schema", () => {
  it("FUNDCHECK before the choice: the rows funded, no choice, and its verdict names FUNDCHOICE; no amount printed", async () => {
    apiFile(FUNDING);
    const check = await replay("FUNDCHECK");
    expect(check.lines.at(-1)).toBe("FUNDCHECK_DONE");
    expect(check.lines).toContain(`settings version ${VERSION}: team funding rows funded, a funding version`);
    expect(check.lines).toContain("the database's funding choice: no choice");
    expect(check.lines).toContain("the team's month limit: never set");
    expect(check.lines.at(-2)).toBe("team funding: on but not usable yet: no funding choice (FUNDCHOICE)");
    for (const line of check.lines) expect(line).not.toMatch(AMOUNT);
    expect(check.transaction).toBeNull();
  }, 120_000);

  it("FUNDCHOICE refuses an API file whose lines carry other limits than the sealed version, and writes nothing", async () => {
    apiFile(OTHER);
    const refused = await replay("FUNDCHOICE");
    expect(refused.lines.at(-1)).toBe(`FUNDCHOICE_NOT_DONE: the limits sealed in settings version ${VERSION} are not the API file's eight lines (run FUNDCHECK, then ask); nothing changed`);
    expect(refused.transaction).toBeNull();
    expect(await allowances().readPolicy()).toBeNull();
  }, 120_000);

  it("FUNDCHOICE's own transaction, as the owning role, makes the database's funding reader return the policy the API file's lines make", async () => {
    apiFile(FUNDING);
    const chosen = await replay("FUNDCHOICE");
    expect(chosen.lines).toEqual([`the database's funding choice names settings version ${VERSION} (before: none); new quotas can be given (5.7b, on the site)`, "FUNDCHOICE_DONE"]);
    expect(chosen.transaction).toContain("SET LOCAL ROLE debateai_staff_security_owner;");
    const selected = await allowances().readPolicy();
    expect(selected).toMatchObject({ registerVersion: VERSION, policy: { enabled: true, maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000 } });
    const file = environment.parseEnvironmentText(readFileSync(join(folder, "api-cur.env"), "utf8"));
    const settings = parseStaffAccessEnvironment({ ...file, ...STAFF });
    if (settings.policyVersion !== 2 || settings.internalAllowancePolicy === undefined) throw new Error("team funding expected in the file's settings");
    expect(canonical(selected!.policy)).toBe(canonical(settings.internalAllowancePolicy));
    // The choice is the role's: the row it wrote is the database's one choice.
    expect((await database.pool.query("SELECT register_version::text AS v FROM staff.funding_policy_selection")).rows).toEqual([{ v: String(VERSION) }]);
  }, 120_000);

  it("FUNDCHECK then names the month limit, and says on and usable once one is set above zero", async () => {
    const before = await replay("FUNDCHECK");
    expect(before.lines).toContain(`the database's funding choice: names settings version ${VERSION}; its limits: SAME as the API file's lines`);
    expect(before.lines.at(-2)).toBe("team funding: on but not usable yet: the team's month limit is not set above zero (Spending limits, on the Team page)");
    // A made-up month limit, as the Team page writes it.
    await database.pool.query("INSERT INTO staff.team_limit_event(revision,amount_micros,actor_staff_id,operation_id) VALUES(1,4000000,gen_random_uuid(),gen_random_uuid())");
    const after = await replay("FUNDCHECK");
    expect(after.lines).toContain("the team's month limit: set 1 time(s); the latest is above zero");
    expect(after.lines.at(-2)).toBe("team funding: on and usable");
    for (const line of [...before.lines, ...after.lines]) expect(line).not.toMatch(AMOUNT);
    // Other limits in the file than the choice's: SAME no longer holds, and the verdict says so.
    apiFile(OTHER);
    expect((await replay("FUNDCHECK")).lines.at(-2)).toBe("team funding: on but not usable yet: the funding choice is not this release's limits (FUNDCHOICE)");
    apiFile(FUNDING);
  }, 120_000);

  it("FUNDOFF's own transaction takes the choice away: the funding reader returns nothing, and a second run changes nothing", async () => {
    const off = await replay("FUNDOFF");
    expect(off.lines).toEqual([`the funding choice (settings version ${VERSION}) is taken away: no debate is paid from a quota until FUNDCHOICE runs again`, "FUNDOFF_DONE"]);
    expect(off.transaction).toContain("DELETE FROM staff.funding_policy_selection WHERE singleton;");
    expect(await allowances().readPolicy()).toBeNull();
    expect(await allowances().readPolicyAt(VERSION)).not.toBeNull();
    const again = await replay("FUNDOFF");
    expect(again.lines).toEqual(["there is no funding choice: team funding is off in the database already; nothing changed", "FUNDOFF_DONE"]);
    expect(again.transaction).toBeNull();
    expect((await replay("FUNDCHECK")).lines.at(-2)).toBe("team funding: on but not usable yet: no funding choice (FUNDCHOICE)");
  }, 120_000);
});
