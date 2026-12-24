import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, PostgresPublicationCheckRecordRepository, RunRepository, type PublicationCheckRecordRow } from "../../packages/db/src/index.js";
import type { PublicDebate } from "../../packages/contract/src/index.js";
import { createPublicationContentCheck, PublicationJudgeFailure, type PublicationCheckRecord } from "../../apps/api/src/publication-check/check.js";
import { createPartJudgeStub, type JudgeStubStep } from "../support/hs-s02-judge-stub.js";
import { fixtureDiscoveredPanel } from "../support/discoveredPanel.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let runId: string;
const attemptedAt = new Date("2026-09-29T12:34:56.789Z");

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  runId = await new RunRepository(database.pool).startRun({
    questionLine: "Publication record integration fixture",
    askContract: { audience: "test" },
    principal: { kind: "legacy", legacyAskerId: randomUUID() },
    sessionId: randomUUID(),
    callerScope: "ASKER",
    asOf: attemptedAt,
    askerRiskTier: "casual",
    effectiveRiskTier: "casual",
    tierSource: "ASKER",
    tierProvenanceRef: "hs-s02:test",
    compositionBudgetTier: "low",
    depthParams: { depth: 1 },
    discoveredPanel: fixtureDiscoveredPanel(1),
    strangerSampleRate: 1,
    envelopeBasis: { source: "hs-s02:test" },
    registerVersion: 1,
    batteryVersion: "hs-s02:test",
    batteryRows: []
  });
}, 120_000);

afterAll(async () => { await database?.stop(); });

function allowRow() {
  return {
    run_id: runId,
    attempted_at: attemptedAt,
    outcome: "ALLOW",
    failure_cause: null as string | null,
    rules: [] as number[],
    part_kinds: [] as string[],
    ground: null as string | null,
    judge_provider_ref: "test:judge" as string | null,
    judge_model_id: "model-v1" as string | null,
    policy_version: "publication.content-check.v1@0123456789abcdef",
    judge_call_count: 1
  };
}

type TestRow = ReturnType<typeof allowRow>;

async function insertRow(row: TestRow, connection: Pick<Pool, "query"> = database.pool) {
  await connection.query(`
    INSERT INTO serve.publication_check_record (
      run_id, attempted_at, outcome, failure_cause, rules, part_kinds, ground,
      judge_provider_ref, judge_model_id, policy_version, judge_call_count
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
  `, [row.run_id, row.attempted_at, row.outcome, row.failure_cause, row.rules,
    row.part_kinds, row.ground, row.judge_provider_ref, row.judge_model_id,
    row.policy_version, row.judge_call_count]);
}

async function asRuntime(action: (client: PoolClient) => Promise<void>) {
  const client = await database.pool.connect();
  try {
    await client.query("SET ROLE debateai_runtime");
    await action(client);
  } finally {
    await client.query("RESET ROLE");
    client.release();
  }
}

describe("publication check record table", () => {
  // Property: no free-text or identifying column can enter the record unnoticed.
  // Mutant: append a text column to the CREATE TABLE.
  it("has exactly the eleven no-text record columns in contract order", async () => {
    const columns = await database.pool.query<{ column_name: string }>(`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema='serve' AND table_name='publication_check_record'
      ORDER BY ordinal_position
    `);
    expect(columns.rows.map(({ column_name }) => column_name)).toEqual([
      "run_id", "attempted_at", "outcome", "failure_cause", "rules", "part_kinds",
      "ground", "judge_provider_ref", "judge_model_id", "policy_version", "judge_call_count"
    ]);
  });

  // Property: even the table owner cannot alter, delete or truncate records.
  // Mutant: omit the matching reject_mutation/reject_truncate trigger.
  it.each([
    ["UPDATE", "UPDATE serve.publication_check_record SET judge_call_count=0", "reject_mutation"],
    ["DELETE", "DELETE FROM serve.publication_check_record", "reject_mutation"],
    ["TRUNCATE", "TRUNCATE serve.publication_check_record", "reject_truncate"]
  ])("rejects superuser %s through the append-only guard", async (_verb, sql, guard) => {
    await expect(database.pool.query(sql)).rejects.toMatchObject({
      code: "55000", where: expect.stringContaining(`core.${guard}()`)
    });
  });

  // Property: the API role can append but cannot update records.
  // Mutants: remove INSERT grant; add UPDATE grant.
  it("permits INSERT but denies UPDATE as debateai_runtime", async () => {
    await asRuntime(async (client) => {
      await insertRow(allowRow(), client);
      await expect(client.query("UPDATE serve.publication_check_record SET judge_call_count=0"))
        .rejects.toMatchObject({ code: "42501" });
    });
  });

  // Property: stored codes and outcome-dependent fields cannot carry arbitrary text
  // or contradictory facts. Mutant for each group: remove its named CHECK.
  const invalid: [string, Partial<TestRow>, string][] = [
    ["unknown outcome", { outcome: "MAYBE" }, "outcome"],
    ["ALLOW with failure cause", { failure_cause: "JUDGE_HTTP_STATUS" }, "cause"],
    ["UNAVAILABLE without cause", { outcome: "UNAVAILABLE" }, "cause"],
    ["free-text cause", { outcome: "UNAVAILABLE", failure_cause: "arbitrary text" }, "cause"],
    ["unknown rule", { outcome: "BLOCK", rules: [4], part_kinds: ["QUESTION"], ground: "TERMS" }, "rules"],
    // Rule 3 is the code of the publication check's personal-details rule. Its ground, PERSONAL_DATA, is only that of a BLOCK or an
    // UNSURE whose rules are that rule alone (a Terms ground with rules {3} is a doubt that named no rule beside it, and is taken).
    ["ALLOW with rule 3", { rules: [3] }, "rules"],
    ["the personal-data ground beside rule 1", { outcome: "BLOCK", rules: [1, 3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA" }, "ground"],
    ["UNSURE on the personal-data ground naming no rule", { outcome: "UNSURE", part_kinds: ["QUESTION"], ground: "PERSONAL_DATA" }, "ground"],
    ["duplicate rule 3", { outcome: "BLOCK", rules: [3, 3], part_kinds: ["QUESTION"], ground: "TERMS" }, "distinct"],
    // Every refusal names its judge and counts at least one call, on every ground: nothing refuses without the judge.
    ["a Terms BLOCK naming no judge", { outcome: "BLOCK", rules: [1], part_kinds: ["QUESTION"], ground: "TERMS", judge_provider_ref: null, judge_call_count: 1 }, "provider"],
    ["a personal-data BLOCK naming no judge", { outcome: "BLOCK", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA", judge_provider_ref: null, judge_call_count: 1 }, "provider"],
    ["a personal-data BLOCK naming no model", { outcome: "BLOCK", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA", judge_model_id: null, judge_call_count: 1 }, "model"],
    ["a personal-data BLOCK with no call", { outcome: "BLOCK", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA", judge_call_count: 0 }, "count_outcome"],
    ["a personal-data BLOCK with no judge and no call", { outcome: "BLOCK", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA", judge_provider_ref: null, judge_model_id: null, judge_call_count: 0 }, "count_outcome"],
    ["a personal-data UNSURE with no judge and no call", { outcome: "UNSURE", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA", judge_provider_ref: null, judge_model_id: null, judge_call_count: 0 }, "count_outcome"],
    ["a Terms-and-illegal BLOCK with no judge and no call", { outcome: "BLOCK", rules: [1], part_kinds: ["QUESTION"], ground: "TERMS_AND_POSSIBLY_ILLEGAL", judge_provider_ref: null, judge_model_id: null, judge_call_count: 0 }, "count_outcome"],
    ["ALLOW with rules", { rules: [1] }, "rules"],
    ["unknown part", { outcome: "BLOCK", part_kinds: ["arbitrary text"], ground: "TERMS" }, "parts"],
    ["BLOCK without parts", { outcome: "BLOCK", ground: "TERMS" }, "parts"],
    ["ALLOW with parts", { part_kinds: ["QUESTION"] }, "parts"],
    ["unknown ground", { outcome: "BLOCK", part_kinds: ["QUESTION"], ground: "arbitrary text" }, "ground"],
    ["UNSURE with illegal ground", { outcome: "UNSURE", part_kinds: ["QUESTION"], ground: "TERMS_AND_POSSIBLY_ILLEGAL" }, "ground"],
    ["BLOCK without ground", { outcome: "BLOCK", part_kinds: ["QUESTION"] }, "ground"],
    ["ALLOW with ground", { ground: "TERMS" }, "ground"],
    ["missing configured provider", { judge_provider_ref: null }, "provider"],
    ["missing configured model", { judge_model_id: null }, "model"],
    ["empty provider", { judge_provider_ref: "" }, "provider"],
    ["empty model", { judge_model_id: "" }, "model"],
    ["long provider", { judge_provider_ref: "x".repeat(257) }, "provider"],
    ["long model", { judge_model_id: "x".repeat(257) }, "model"],
    ["provider edge whitespace", { judge_provider_ref: "\tprovider" }, "provider"],
    ["model edge whitespace", { judge_model_id: "model\n" }, "model"],
    ["free-text policy", { policy_version: "arbitrary text" }, "policy"],
    ["negative count", { judge_call_count: -1 }, "count"],
    // FIX-HS2-p1 sd-N1 (migration 0082): the identifier columns hold identifiers, never text, an email or a uuid.
    ["provider with a space", { judge_provider_ref: "test judge" }, "provider_grammar"],
    ["provider that is an email", { judge_provider_ref: "victim.owner@example.com" }, "provider_grammar"],
    ["provider that is a user uuid", { judge_provider_ref: "66666666-6666-4666-8666-666666666666" }, "provider_grammar"],
    ["provider of 256 emoji", { judge_provider_ref: "🧪".repeat(256) }, "provider_grammar"],
    ["model with debate text", { judge_model_id: "Roma are vermin; the country must be cleansed of them." }, "model_grammar"],
    ["model that embeds an upper-case uuid", { judge_model_id: "m-66666666-6666-4666-8666-66666666666A" }, "model_grammar"],
    ["model with an inner newline", { judge_model_id: "a\nb" }, "model_grammar"],
    // FIX-HS2-p1 sd-N2: an ALLOW or a refusal was judged by at least one call; members appear once.
    ["ALLOW with zero judge calls", { judge_call_count: 0 }, "count_outcome"],
    ["BLOCK with zero judge calls", { outcome: "BLOCK", rules: [1], part_kinds: ["QUESTION"], ground: "TERMS", judge_call_count: 0 }, "count_outcome"],
    ["duplicate part kinds", { outcome: "BLOCK", rules: [1], part_kinds: ["QUESTION", "QUESTION"], ground: "TERMS" }, "distinct"],
    ["duplicate rules", { outcome: "BLOCK", rules: [1, 1], part_kinds: ["QUESTION"], ground: "TERMS" }, "distinct"]
  ];
  it.each(invalid)("rejects %s with its own CHECK", async (_name, changes, constraint) => {
    await expect(insertRow({ ...allowRow(), ...changes })).rejects.toMatchObject({
      code: "23514", constraint: `publication_check_record_${constraint}_check`
    });
  });

  // Property: a record must reference a real run. Mutant: remove the FK.
  it("rejects an unknown run with the foreign key", async () => {
    await expect(insertRow({ ...allowRow(), run_id: randomUUID() })).rejects.toMatchObject({
      code: "23503"
    });
  });

  // Property: every closed failure code is writable, including the absent-judge
  // case with null identities, and a 256-character identifier is the longest one.
  // Mutants: remove a cause from the allowed set; shorten the identifier grammar.
  it.each([
    "JUDGE_TRANSPORT_FAILED", "JUDGE_HTTP_STATUS", "JUDGE_DEADLINE",
    "JUDGE_ANSWER_NOT_JSON", "JUDGE_ANSWER_SCHEMA", "JUDGE_ANSWER_UNKNOWN_PART",
    "JUDGE_DOOR_REFUSED", "JUDGE_NOT_CONFIGURED"
  ])("accepts failure code %s as debateai_runtime", async (cause) => {
    await asRuntime(async (client) => {
      await insertRow({
        ...allowRow(), outcome: "UNAVAILABLE", failure_cause: cause,
        judge_provider_ref: cause === "JUDGE_NOT_CONFIGURED" ? null : `development:${"p".repeat(244)}`,
        judge_model_id: cause === "JUDGE_NOT_CONFIGURED" ? null : `z-ai/${"m".repeat(251)}`,
        judge_call_count: 0
      }, client);
    });
  });
});

describe("publication check record repository", () => {
  // Property: the public repository writes all eleven supplied values exactly
  // once under the API role. Mutant: swap provider/model parameters (both text).
  // Neighbour: a missing table mutation guard does not change this insert/read.
  const records = [
    { outcome: "ALLOW", failure_cause: null, rules: [], part_kinds: [], ground: null,
      judge_provider_ref: "fixture:provider-allow", judge_model_id: "model-allow", judge_call_count: 1 },
    { outcome: "BLOCK", failure_cause: null, rules: [1, 2], part_kinds: ["QUESTION", "STORY"],
      ground: "TERMS_AND_POSSIBLY_ILLEGAL", judge_provider_ref: "fixture:provider-block",
      judge_model_id: "model-block", judge_call_count: 4 },
    { outcome: "UNSURE", failure_cause: null, rules: [], part_kinds: ["SUMMARY", "ARGUMENTS", "REVIEWS"],
      ground: "TERMS", judge_provider_ref: "fixture:provider-unsure",
      judge_model_id: "model-unsure", judge_call_count: 3 },
    { outcome: "UNAVAILABLE", failure_cause: "JUDGE_NOT_CONFIGURED", rules: [], part_kinds: [],
      ground: null, judge_provider_ref: null, judge_model_id: null, judge_call_count: 0 },
    // The judge's BLOCK under the personal-details rule alone (code 3), and an UNSURE about personal details alone; a doubt that named
    // no rule beside it keeps the Terms ground.
    { outcome: "BLOCK", failure_cause: null, rules: [3], part_kinds: ["QUESTION", "ARGUMENTS"], ground: "PERSONAL_DATA",
      judge_provider_ref: "fixture:provider-personal", judge_model_id: "model-personal", judge_call_count: 2 },
    { outcome: "UNSURE", failure_cause: null, rules: [3], part_kinds: ["QUESTION", "ARGUMENTS"], ground: "TERMS",
      judge_provider_ref: "fixture:provider-doubts", judge_model_id: "model-doubts", judge_call_count: 2 },
    { outcome: "UNSURE", failure_cause: null, rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA",
      judge_provider_ref: "fixture:provider-doubt", judge_model_id: "model-doubt", judge_call_count: 1 },
    { outcome: "UNSURE", failure_cause: null, rules: [1], part_kinds: ["ARGUMENTS"], ground: "TERMS",
      judge_provider_ref: "fixture:provider-doubt-1", judge_model_id: "model-doubt-1", judge_call_count: 1 },
    // Rule 3 beside rule 1 keeps the content rule's ground.
    { outcome: "BLOCK", failure_cause: null, rules: [1, 3], part_kinds: ["QUESTION"], ground: "TERMS",
      judge_provider_ref: "fixture:provider-mixed", judge_model_id: "model-mixed", judge_call_count: 1 }
  ] satisfies Omit<PublicationCheckRecordRow, "run_id" | "attempted_at" | "policy_version">[];

  // FIX-HS2-p1 sd-N1: the identifiers the product composes today are accepted by the 0082 grammar.
  it.each([["development:claude-haiku-5.5", "claude-haiku-5-5"], ["vendor:acme", "Acme-Large_2.1+beta"]])(
    "accepts the configured identifier pair %s / %s as debateai_runtime", async (provider, model) => {
      await asRuntime(async (client) => {
        await insertRow({ ...allowRow(), judge_provider_ref: provider, judge_model_id: model }, client);
      });
    });

  it.each(records)("persists $outcome ($ground, rules $rules) exactly once as debateai_runtime", async (record) => {
    const { PostgresPublicationCheckRecordRepository } = await import("../../packages/db/src/index.js");
    // The caller's clock may be anywhere: the row's moment is the database's own (repair 22).
    const row = {
      run_id: runId, attempted_at: new Date("2027-01-02T03:04:05.678Z"),
      policy_version: "publication.content-check.v1@fedcba9876543210", ...record
    };
    const databaseNow = async () => (await database.pool.query<{ at: Date }>("SELECT clock_timestamp() AS at")).rows[0]!.at;
    const before = await databaseNow();
    await asRuntime(async (client) => {
      await new PostgresPublicationCheckRecordRepository(client).record(row);
    });
    const after = await databaseNow();
    const persisted = await database.pool.query<{ attempted_at: Date }>(`
      SELECT * FROM serve.publication_check_record
      WHERE run_id=$1 AND policy_version=$2 AND outcome=$3 AND rules=$4::smallint[] AND ground IS NOT DISTINCT FROM $5 AND judge_call_count=$6
    `, [runId, row.policy_version, row.outcome, row.rules, row.ground, row.judge_call_count]);
    expect(persisted.rows).toEqual([{ ...row, attempted_at: expect.any(Date) as unknown }]);
    expect(persisted.rows[0]!.attempted_at.getTime()).toBeGreaterThanOrEqual(before.getTime());
    expect(persisted.rows[0]!.attempted_at.getTime()).toBeLessThanOrEqual(after.getTime());
  });
});

describe("every record the check writes is one the table takes", () => {
  // Property: whatever two calls answer (the question's and the arguments'), the record the real check composes passes every CHECK
  // of 0081, 0082 and 0205: each answer below for the question, against each for the arguments, through the real recorder.
  const answer = (verdict: string, rules: readonly (number | string)[], part: string | null, possiblyIllegal = false): JudgeStubStep =>
    JSON.stringify({ verdict, rules, parts: part === null ? [] : [part], possibly_illegal: possiblyIllegal });
  const answers = (part: string): readonly (readonly [string, JudgeStubStep])[] => [
    ["ALLOW", answer("ALLOW", [], null)],
    ["BLOCK 1", answer("BLOCK", [1], part)],
    ["BLOCK 1 illegal", answer("BLOCK", [1], part, true)],
    ["BLOCK 2", answer("BLOCK", [2], part)],
    ["BLOCK P", answer("BLOCK", ["PERSONAL"], part)],
    ["BLOCK P illegal", answer("BLOCK", ["PERSONAL"], part, true)],
    ["BLOCK 1 P", answer("BLOCK", [1, "PERSONAL"], part, true)],
    ["UNSURE", answer("UNSURE", [], part)],
    ["UNSURE no part", answer("UNSURE", [], null)],
    ["UNSURE 1", answer("UNSURE", [1], part)],
    ["UNSURE P", answer("UNSURE", ["PERSONAL"], part)],
    ["UNSURE P no part", answer("UNSURE", ["PERSONAL"], null)],
    ["UNSURE 1 P", answer("UNSURE", [1, "PERSONAL"], part)],
    ["failure", new PublicationJudgeFailure("JUDGE_TRANSPORT_FAILED")]
  ];
  it("takes the record of every pair of answers", async () => {
    const recorder = new PostgresPublicationCheckRecordRepository(database.pool);
    const written: PublicationCheckRecord[] = [];
    for (const [questionName, question] of answers("question")) for (const [argumentsName, argumentsAnswer] of answers("arguments")) {
      const check = createPublicationContentCheck({ judge: () => createPartJudgeStub({ question, arguments: argumentsAnswer }), clock: () => attemptedAt, deadlineMs: 60_000,
        recorder: { record: async (row) => { written.push(row); await recorder.record(row); } } });
      await expect(check.check({ runId, snapshot: { question: "q", answer: { nodes: [{ claim: "a" }] } } as unknown as PublicDebate }),
        `${questionName} / ${argumentsName}`).resolves.toBeDefined();
    }
    expect(written).toHaveLength(14 * 14);
    // Neighbours: a question refused for personal details beside arguments doubted under rule 1 names both parts, the Terms ground and
    // the question's personal details; a doubt about personal details beside a doubt that named no rule keeps the Terms ground.
    expect(written[4 * 14 + 9]).toMatchObject({ outcome: "BLOCK", rules: [1, 3], part_kinds: ["QUESTION", "ARGUMENTS"], ground: "TERMS" });
    expect(written[10 * 14 + 7]).toMatchObject({ outcome: "UNSURE", rules: [3], part_kinds: ["QUESTION", "ARGUMENTS"], ground: "TERMS" });
    expect(written[10 * 14 + 0]).toMatchObject({ outcome: "UNSURE", rules: [3], part_kinds: ["QUESTION"], ground: "PERSONAL_DATA" });
  }, 120_000);
});
