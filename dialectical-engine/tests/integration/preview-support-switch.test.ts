// tests/integration/preview-support-switch.test.ts
// SUPPORTON / SUPPORTOFF (MAIN-SITE.md 5.11): the kit's support-switch.ts prints the SQL the step runs as the postgres
// administrator in the support-config operator's role. Here that SQL runs against a real migrated database, and the API's
// own support configuration reader then sees the help chat on, naming the Anthropic gate's ref, or off. Data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as databaseApi from "../../packages/db/src/index.js";
import {
  SUPPORT_CONFIGURATION_KEYS, createPostgresRegisterPublicationPort, createSupportConfigurationPort, parseRegisterVersionText
} from "../../packages/register/src/index.js";
import { SUPPORT_GATE_MODEL_REF } from "../../apps/api/src/support/gate-model.js";
import {
  PREVIEW_SUPPORT_CONFIGURATION, SUPPORT_API_READ_ON, SUPPORT_API_READ_STATEMENTS, SUPPORT_STATUS_SQL, parseStatusLine,
  planSupportSwitch, publicationSql
} from "../../deploy/preview-auth-dev/v1/support-switch.js";
import { importHistoricalRegisterFixture, registerFixtureRow } from "../support/registerFixtures.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;

beforeAll(async () => {
  database = await startTestDatabase();
  await databaseApi.migrate(database.pool);
  await importHistoricalRegisterFixture(database.pool, 4,
    [registerFixtureRow("fixtureBaseRow", { kind: "fixture" }, "fixture:preview-support-switch")]);
}, 240_000);

afterAll(async () => {
  await database?.stop();
});

/** The step's first query, as psql -XAt prints it: the status line, or nothing. */
async function statusLine(): Promise<string> {
  const client = await database.pool.connect();
  try {
    const results = await client.query(SUPPORT_STATUS_SQL) as unknown as readonly { rows: Record<string, unknown>[] }[];
    const row = results.at(-1)!.rows[0];
    return row === undefined ? "" : String(Object.values(row)[0]);
  } finally {
    await client.query("RESET ROLE");
    client.release();
  }
}

/** The step's second query: the publication's SQL, as psql runs it. */
async function run(want: "on" | "off"): Promise<string> {
  const plan = planSupportSwitch(want, parseStatusLine(await statusLine()), "4", randomUUID());
  if (plan.publication !== null) {
    const client = await database.pool.connect();
    try { await client.query(publicationSql(plan.publication)); } finally { client.release(); }
  }
  return plan.say;
}

/** SUPPORTON's last check, statement by statement as psql -c runs them: the one line, or nothing when nothing comes back. */
async function apiRead(): Promise<string> {
  const client = await database.pool.connect();
  try {
    let line = "";
    for (const statement of SUPPORT_API_READ_STATEMENTS) {
      const row = (await client.query(statement)).rows[0] as Record<string, unknown> | undefined;
      if (row !== undefined) line = String(Object.values(row)[0]);
    }
    return line;
  } finally {
    await client.query("ROLLBACK").catch(() => undefined);
    client.release();
  }
}

async function current() {
  // The reader ends its pool when closed, so it gets its own, as the API's does.
  const port = createSupportConfigurationPort(databaseApi.createPool(database.connectionString));
  try {
    const state = await port.current();
    return state.kind === "AVAILABLE"
      ? { kind: state.kind, enabled: state.snapshot.values.supportEnabled, modelRef: state.snapshot.values.supportModelRef }
      : { kind: state.kind, code: state.code };
  } finally {
    await port.close();
  }
}

describe("the help chat switched on and off on the test server", () => {
  it("off on a server where it was never set up changes nothing", async () => {
    expect(await statusLine()).toBe("");
    expect(await run("off")).toMatch(/never set up/u);
    expect(await current()).toEqual({ kind: "DISABLED", code: "SUPPORT_CONFIG_UNINITIALIZED" });
  });

  it("on sets up all sixteen settings, switched on, naming the gate's ref; the API's reader sees it", async () => {
    expect(Object.keys(PREVIEW_SUPPORT_CONFIGURATION).sort()).toEqual([...SUPPORT_CONFIGURATION_KEYS].sort());
    expect(await apiRead()).toBe("");
    expect(await run("on")).toMatch(/set up for the first time/u);
    expect(await current()).toEqual({ kind: "AVAILABLE", enabled: true, modelRef: SUPPORT_GATE_MODEL_REF });
    expect(await apiRead()).toBe(SUPPORT_API_READ_ON);
    expect(SUPPORT_GATE_MODEL_REF).toBe("anthropic");
  });

  it("on again changes nothing; off publishes one change; on again only switches it back", async () => {
    expect(await run("on")).toMatch(/on already/u);
    const before = await createPostgresRegisterPublicationPort(database.pool).readSupportStatus();
    expect(await run("off")).toMatch(/switched off/u);
    expect(await current()).toEqual({ kind: "AVAILABLE", enabled: false, modelRef: SUPPORT_GATE_MODEL_REF });
    expect(await apiRead()).toBe("1\ttrue\tfalse");
    expect(await run("on")).toMatch(/^the help chat is switched on \(/u);
    expect(await current()).toEqual({ kind: "AVAILABLE", enabled: true, modelRef: SUPPORT_GATE_MODEL_REF });
    const after = await createPostgresRegisterPublicationPort(database.pool).readSupportStatus();
    expect(after!.changedKeys).toEqual(["support_enabled"]);
    expect(BigInt(after!.supportRegisterVersion)).toBeGreaterThan(BigInt(before!.supportRegisterVersion));
  });

  it("a server set up for another model is renamed to the gate when switched on", () => {
    const rows = new Map(SUPPORT_CONFIGURATION_KEYS.map((key) => [key, key === "support_model_ref" ? "\"development:claude-cli\"" : key === "support_enabled" ? "false" : "1"]));
    const plan = planSupportSwitch("on", { supportRegisterVersion: parseRegisterVersionText("9"), baseRegisterVersion: parseRegisterVersionText("4"), rows }, "4", randomUUID());
    expect(plan.publication!.patch.map((row) => row.key)).toEqual(["support_enabled", "support_model_ref"]);
    expect(plan.say).toMatch(/named Claude Haiku 5\.5 through the Anthropic gate/u);
  });
});
