// tests/integration/past-refusal-reasons-database.test.ts
// The owner's past refusal reasons on real PostgreSQL, with the real content cipher. Refused replies are sealed by the ledger's own
// writer under their debates' keys, as before the refusal record (0233): no codes in the clear. The command reads them through its own
// read-only connections, opens each record under its debate's key and content lease, keeps only the check's note, and prints the same
// codes the refusal record writes for that note, by kind of call, AI and class; a record sealed without the note by its status only;
// an erased debate's record and one written in the clear are counted as not opened; a reply after the first one with codes is left
// out unless its day is asked for; the cap and the dry run open no more than they should; and no row of the database changes. Words
// and ids are made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { configureContentEncryption, type Pool } from "@debateai/db";
import { refusalIssuesOfRefusal } from "@debateai/providers";
import { LedgerRepository, refusalIssuesOf } from "@debateai/ledger";
import { PostgresPastRefusalsSource, openRefusalDetailOn, type OpenRefusalDetail } from "../../apps/runner/src/past-refusal-reasons.js";
import {
  assertPastRefusalsConnection,
  openPastRefusalsPool,
  runPastRefusalsCli,
  type OpenPastRefusals
} from "../../apps/runner/src/past-refusal-reasons-cli.js";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";

let fixture: ContentRunFixture;
/** The command's own pool on the same database: read-only, with a statement timeout, holding the fixture's key store. */
let pool: Pool;
const db = (): Pool => fixture.database.pool;

const REPLY = "{\"verdict_body\": \"Marisol rang the harbour bell twice at dawn\"}";
const NOTE = JSON.stringify([
  { code: "invalid_type", expected: "boolean", received: "Marisol rang the harbour bell", path: ["verdict_body"],
    message: "Invalid input: expected boolean, received string" },
  { code: "custom", path: ["verdict_body", 2, "gullwing_secret"], message: "TEXT_NOT_IN_QUESTION_LANGUAGE" },
  { code: "invalid_type", expected: "string", received: "seventeen", path: ["lantern_count"], message: "Invalid input: expected string" }
]);
const PARSER_NOTE = "Unexpected token 'M', \"Marisol rang the harbour bell\" is not valid JSON";
const SECRETS = ["Marisol", "harbour", "dawn", "seventeen", "verdict_body", "lantern_count", "gullwing_secret", "Invalid input", "Unexpected"];
const ids: string[] = [];

/**
 * One model call: its reply sealed by the ledger's own writer under the run's key (in the clear for a run without one), and the
 * ledger entry that names it, finished at `at`. `coded` writes the refusal record as the gateway has since 0233.
 */
async function send(input: Readonly<{
  runId: string; at: string; site: string; parse: "PARSED" | "PARSE_FAILED" | "SCHEMA_FAILED"; note: string | null;
  failureClass?: string | null; provider?: string; coded?: boolean;
}>): Promise<string> {
  const artifactId = randomUUID(), attemptId = randomUUID(), provider = input.provider ?? "preview:glm-test";
  const refusalIssues = input.coded === true
    ? refusalIssuesOfRefusal({ parseStatus: input.parse, parseError: input.note, names: new Set(["verdict_body", "lantern_count"]) })
    : undefined;
  await new LedgerRepository(db()).appendRawArtifact({ artifactId, attemptId, runId: input.runId, providerRef: provider,
    provider: "openai-compatible-http", model: "model-x", maker: "Maker X", modelVersion: "v1", rawText: REPLY,
    metadata: { finish_reason: "stop", token_ceiling: 8192 }, parseStatus: input.parse, parseError: input.note,
    inputHash: "1".repeat(64), contractHash: "2".repeat(64), contentHash: "3".repeat(64), replyFailureClass: input.failureClass ?? null,
    ...(refusalIssues === undefined ? {} : { refusalIssues }) });
  await db().query(`INSERT INTO ledger.ledger_entry (sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id,
      stance_at_action, outcome, actor_ref, input_hash, contract_hash, raw_artifact_ref, started_at, finished_at)
    VALUES (ledger.allocate_sequence(),$1,$2,'MODEL_CALL',$3,'subject','UNASSIGNED',$4,$5,'input','contract',$6,$7::timestamptz,$7::timestamptz)`,
    [input.runId, attemptId, input.site, input.parse === "PARSED" ? "OK" : "FAILED", provider, artifactId, input.at]);
  ids.push(artifactId, attemptId);
  return artifactId;
}

/** Everything the command could have changed, as one digest per table. */
async function snapshot(): Promise<unknown[]> {
  return (await db().query(`SELECT
      (SELECT pg_catalog.md5(COALESCE(pg_catalog.string_agg(t::text, '|' ORDER BY t.at_seq), '')) FROM ledger.raw_artifact AS t) AS artifacts,
      (SELECT pg_catalog.md5(COALESCE(pg_catalog.string_agg(t::text, '|' ORDER BY t.sequence), '')) FROM ledger.ledger_entry AS t) AS entries,
      (SELECT pg_catalog.md5(COALESCE(pg_catalog.string_agg(t::text, '|' ORDER BY t.run_id), '')) FROM core.run AS t) AS runs`)).rows;
}

/** The command over the real read and the real opening; `opened` counts the records it opened. */
async function command(args: readonly string[]): Promise<{ code: number; stdout: string; stderr: string; opened: number }> {
  let opened = 0;
  const realOpening = openRefusalDetailOn(pool);
  const openDetail: OpenRefusalDetail = async (record) => { opened += 1; return realOpening(record); };
  const open: OpenPastRefusals = async (dryRun) => ({
    source: new PostgresPastRefusalsSource(pool), openDetail: dryRun ? null : openDetail, close: async () => undefined
  });
  const stdout: string[] = [], stderr: string[] = [];
  const code = await runPastRefusalsCli(args, { stdout: (text) => { stdout.push(text); }, stderr: (text) => { stderr.push(text); } }, open);
  return { code, stdout: stdout.join(""), stderr: stderr.join(""), opened };
}

let coded: string;
let runA: string;
let runErased: string;
let runPlain: string;

beforeAll(async () => {
  fixture = await startContentRunFixture("past-refusals");
  runA = await fixture.createEncryptedRun("Which harbour is safest in winter?");
  runErased = await fixture.createEncryptedRun("Which bell is loudest?");
  runPlain = await fixture.createLegacyRun("Which lantern is brightest?");
  ids.push(runA, runErased, runPlain);
  // Before the refusal record: refused replies with their notes sealed, no codes in the clear.
  await send({ runId: runA, at: "2026-11-03T08:00:00Z", site: `JUDGE:review:${randomUUID()}`, parse: "SCHEMA_FAILED", note: NOTE, failureClass: "CONTENT" });
  await send({ runId: runA, at: "2026-11-04T09:00:00Z", site: "STORY:STORYTELLER:1", parse: "PARSE_FAILED", note: PARSER_NOTE, failureClass: "STRUCTURE", provider: "nano:luna" });
  await send({ runId: runA, at: "2026-11-04T10:00:00Z", site: `JUDGE:review:${randomUUID()}`, parse: "SCHEMA_FAILED", note: null, failureClass: "CONTENT" });
  await send({ runId: runA, at: "2026-11-04T11:00:00Z", site: "STORY:STORYTELLER:1", parse: "PARSED", note: null });
  await send({ runId: runErased, at: "2026-11-05T12:00:00Z", site: "JUDGE:review:0", parse: "SCHEMA_FAILED", note: NOTE, failureClass: "CONTENT" });
  await send({ runId: runPlain, at: "2026-11-05T13:00:00Z", site: "JUDGE:review:0", parse: "SCHEMA_FAILED", note: NOTE, failureClass: "CONTENT" });
  // The first reply with codes in the clear, then one more without: after the line, so left out unless its day is asked for.
  coded = await send({ runId: runA, at: "2026-12-08T12:00:00Z", site: `JUDGE:review:${randomUUID()}`, parse: "SCHEMA_FAILED", note: NOTE, failureClass: "CONTENT", coded: true });
  await send({ runId: runA, at: "2026-12-09T09:00:00Z", site: `JUDGE:review:${randomUUID()}`, parse: "SCHEMA_FAILED", note: NOTE, failureClass: "CONTENT" });
  await fixture.eraseRunContent(runErased);
  pool = await openPastRefusalsPool(fixture.database.connectionString, false);
  configureContentEncryption(pool, fixture.cipher);
}, 600_000);

afterAll(async () => {
  await pool?.end();
  await fixture?.stop();
});

describe("the past refusal reasons over a real database", () => {
  it("opens each past refused reply under its debate's key and prints the codes the refusal record writes for the same note", async () => {
    const before = await snapshot();
    const { code, stdout, stderr, opened } = await command([]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(opened).toBe(4);
    expect(stdout).toBe([
      "Past refusal reasons: why AI replies were refused before the rule codes were kept in the clear. Counts only.",
      "Covered: 2026-11-03 to 2026-11-05 (UTC days); asked: the first day to before the first reply with rule codes in the clear (2026-12-08) | considered 5 | opened 3 | not opened 2",
      "Sealed without the check's note: 1 reply, shown by its status only, never as a rule.",
      "Rule codes outside the known list: 0 different, counted as OTHER.",
      "",
      "By kind of call, AI, failure class and rule (replies with the check's note; each rule counted once per reply)",
      "Kind               AI                Class      Rule                           Replies",
      "JUDGE:review       preview:glm-test  CONTENT    TEXT_NOT_IN_QUESTION_LANGUAGE        1",
      "JUDGE:review       preview:glm-test  CONTENT    invalid_type                         1",
      "STORY:STORYTELLER  nano:luna         STRUCTURE  PARSE_FAILED                         1",
      "",
      "By rule",
      "Rule                           Replies",
      "PARSE_FAILED                         1",
      "TEXT_NOT_IN_QUESTION_LANGUAGE        1",
      "invalid_type                         1",
      "",
      "Sealed without the check's note, by kind of call, AI, failure class and status (no rule can be read)",
      "Kind          AI                Class    Status         Replies",
      "JUDGE:review  preview:glm-test  CONTENT  SCHEMA_FAILED        1",
      "",
      "Not opened, by reason",
      "Reason                  Replies",
      "NOT_SEALED                    1",
      "PRIVATE_CONTENT_ERASED        1",
      "",
      "Totals: 3 replies opened, 2 with the check's note, 3 rule mentions (one reply can break more than one rule).",
      ""
    ].join("\n"));
    // The same note, written since 0233 with the answer form's names: the same codes, each once.
    const column = (await db().query("SELECT refusal_issues FROM ledger.raw_artifact WHERE raw_artifact_id=$1", [coded])).rows[0]?.refusal_issues;
    expect([...new Set(refusalIssuesOf(column)!.map((issue) => issue.code))]).toEqual(["invalid_type", "TEXT_NOT_IN_QUESTION_LANGUAGE"]);
    for (const secret of [...SECRETS, ...ids]) expect(stdout, secret).not.toContain(secret);
    expect(await snapshot()).toEqual(before);
  });

  it("takes a reply after the first one with codes when its day is asked for", async () => {
    const { code, stdout } = await command(["--from", "2026-12-01", "--to", "2026-12-09"]);
    expect(code).toBe(0);
    expect(stdout).toContain("Covered: 2026-12-09 to 2026-12-09 (UTC days); asked: 2026-12-01 to 2026-12-09 | considered 1 | opened 1 | not opened 0");
    expect(stdout).toContain("JUDGE:review  preview:glm-test  CONTENT  TEXT_NOT_IN_QUESTION_LANGUAGE        1");
  });

  it("opens the oldest records up to the cap and counts the rest", async () => {
    const { code, stdout, opened } = await command(["--max", "2"]);
    expect(code).toBe(0);
    expect(opened).toBe(2);
    expect(stdout).toContain("| considered 5 | opened 2 | not opened 3");
    expect(stdout).toContain("OVER_CAP        3");
  });

  it("a dry run reads the clear columns only and opens nothing", async () => {
    const before = await snapshot();
    const { code, stdout, opened } = await command(["--dry-run"]);
    expect(code).toBe(0);
    expect(opened).toBe(0);
    expect(stdout).toBe([
      "Past refusal reasons, dry run: nothing was opened. Counts only.",
      "Covered: 2026-11-03 to 2026-11-05 (UTC days); asked: the first day to before the first reply with rule codes in the clear (2026-12-08) | considered 5 | sealed 4 | not sealed 1 | a real run opens at most 5",
      "",
      "By kind of call, AI and failure class",
      "Kind               AI                Class      Replies",
      "JUDGE:review       preview:glm-test  CONTENT          4",
      "STORY:STORYTELLER  nano:luna         STRUCTURE        1",
      ""
    ].join("\n"));
    expect(await snapshot()).toEqual(before);
  });

  it("reads only on read-only connections with a statement timeout, and refuses any other", async () => {
    await expect(assertPastRefusalsConnection(pool, false)).resolves.toBeUndefined();
    await expect(assertPastRefusalsConnection(db(), false)).rejects.toThrowError(/^PAST_REFUSALS_CONNECTION_NOT_READ_ONLY$/u);
    // Both of the command's connections refuse a write.
    const [one, two] = [await pool.connect(), await pool.connect()];
    try {
      for (const client of [one, two]) {
        await expect(client.query("UPDATE core.run SET question_line = question_line WHERE false"))
          .rejects.toThrowError(/read-only transaction/u);
        expect((await client.query("SELECT current_setting('statement_timeout') AS timeout")).rows[0]?.timeout).toBe("30s");
      }
    } finally {
      one.release();
      two.release();
    }
  });
});
