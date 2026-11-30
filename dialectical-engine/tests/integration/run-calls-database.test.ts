import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, readRunCallRows } from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import { ServeRepository } from "@debateai/serve";
import { createLegacyStoryRun } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * How many AI calls a debate's paths made, read from a real database (packages/db run-calls.ts, packages/serve
 * run-calls.ts): one row per model-call try whatever entries its attempt has, a check filed under the path of the root
 * above its point, a root moved to a later copy still on its path, and nothing for another account's debate.
 * Integration suites are skipped by the CI gate: run this file by hand, alone.
 */

let database: TestDatabase;
const query = (sql: string, values: unknown[] = []) => database.pool.query(sql, values);
const marker = (): string => `CALLS${randomUUID().replaceAll("-", "")}`;

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
}, 240_000);
afterAll(async () => { await database?.stop(); });

/** One ledger entry of a model-call try; a later entry for the same attempt gets a higher sequence. */
async function entry(runId: string, callSiteKey: string, attemptId: string = randomUUID(), actionKind = "MODEL_CALL"): Promise<string> {
  await query(`INSERT INTO ledger.ledger_entry (
      sequence, run_id, attempt_id, action_kind, call_site_key, subject_item_id, stance_at_action, outcome, actor_ref,
      input_hash, contract_hash, raw_artifact_ref, started_at, finished_at, model_role
    ) VALUES (ledger.allocate_sequence(),$1,$2,$3,$4,'subject','UNASSIGNED','OK','provider:a','input','contract',NULL,
      clock_timestamp(),clock_timestamp(),NULL)`, [runId, attemptId, actionKind, callSiteKey]);
  return attemptId;
}

async function nodes(runId: string, label: string): Promise<Readonly<{ root: string; child: string; grandchild: string }>> {
  return new GraphRepository(database.pool).withGraphWrite(runId, async (writer) => {
    const node = (parentNodeId: string | null, text: string, ordinal: number) => writer.addNode({
      runId, claimType: "unknown", generationStatus: "complete", pathStatus: "active", explorationDecision: "continue",
      wayOfKnowing: "REASONING", locator: null, valueLaden: false, statementText: text, parentNodeId,
      childKind: parentNodeId === null ? null : "support", siblingOrdinal: ordinal, provenanceRef: null
    });
    const root = await node(null, `${label} root`, 0);
    const child = await node(root, `${label} child`, 1);
    const grandchild = await node(child, `${label} grandchild`, 1);
    return { root, child, grandchild };
  });
}

async function position(runId: string, answerId: string, rootIndex: number, rootNodeId: string): Promise<void> {
  await query(`INSERT INTO core.map_position (run_id, answer_id, root_index, root_node_id, maker, recorded_at)
    VALUES ($1,$2,$3,$4,'maker-0',clock_timestamp())`, [runId, answerId, rootIndex, rootNodeId]);
}

describe("a debate's calls over the ledger", () => {
  it("reads each try once, oldest first, and each point's root place", async () => {
    const asker = `asker:${marker()}`;
    const runId = await createLegacyStoryRun(database.pool, `calls ${marker()}`, asker);
    const first = await nodes(runId, "first");
    const second = await nodes(runId, "second");
    await position(runId, "a1", 0, first.root);
    await position(runId, "a2", 1, second.root);

    await entry(runId, "WEB:plan:2");
    await entry(runId, "JUDGE");
    // An attempt written twice, first at another call site: its newest model-call entry is its record, and it counts once.
    const twice = await entry(runId, "JUDGE:root:9");
    await entry(runId, "JUDGE:root:secondary", twice);
    // An entry that is not a model call is no try.
    await entry(runId, "STOPPING:round:1", randomUUID(), "BUDGET_SKIP");
    await entry(runId, `JUDGE:review:${second.grandchild}`);
    await entry(runId, `JUDGE:review:${second.grandchild}`);
    await entry(runId, `JUDGE:review:${first.child}`);
    await entry(runId, "STORY:STORYTELLER:1");

    const rows = await readRunCallRows(database.pool, runId);
    expect(rows.tries.map((one) => one.callSiteKey)).toEqual([
      "WEB:plan:2", "JUDGE", "JUDGE:root:secondary",
      `JUDGE:review:${second.grandchild}`, `JUDGE:review:${second.grandchild}`, `JUDGE:review:${first.child}`, "STORY:STORYTELLER:1"
    ]);
    expect(rows.rootPlaceOf.get(second.grandchild)).toBe(1);
    expect(rows.rootPlaceOf.get(first.child)).toBe(0);
    expect(rows.rootPlaceOf.get(first.root)).toBe(0);

    const calls = await new ServeRepository(database.pool).readRunCallsProjection(runId, { ownerRef: null, legacyAskerId: asker });
    expect(calls).toEqual({
      run_ref: runId,
      paths: [
        { path_id: "b1", counts: [{ kind: "ARGUING", calls: 1, retries: 0 }, { kind: "CHECKING", calls: 1, retries: 0 }] },
        { path_id: "b2", counts: [
          { kind: "WEB", calls: 1, retries: 0 }, { kind: "ARGUING", calls: 1, retries: 0 }, { kind: "CHECKING", calls: 1, retries: 1 }
        ] }
      ],
      whole: [{ kind: "STORY", calls: 1, retries: 0 }]
    });
    // Another asker's read of the same debate: nothing.
    expect(await new ServeRepository(database.pool).readRunCallsProjection(runId, { ownerRef: null, legacyAskerId: `asker:${marker()}` }))
      .toBeNull();
  });

  it("keeps a point on its path when its root was moved to a later copy", async () => {
    const runId = await createLegacyStoryRun(database.pool, `calls ${marker()}`, `asker:${marker()}`);
    const dead = await nodes(runId, "dead");
    await position(runId, "a1", 0, dead.root);
    await position(runId, "a2", 1, (await nodes(runId, "other")).root);
    const live = await nodes(runId, "live");
    await query(`UPDATE core.node SET generation_status='stale' WHERE run_id=$1 AND node_id = ANY($2::uuid[])`,
      [runId, [dead.root, dead.child, dead.grandchild]]);
    await query(`INSERT INTO core.map_position_repoint (run_id, answer_id, from_root_node_id, root_node_id, maker) VALUES ($1,'a1',$2,$3,'maker-1')`,
      [runId, dead.root, live.root]);
    const rows = await readRunCallRows(database.pool, runId);
    expect(rows.rootPlaceOf.get(live.grandchild)).toBe(0);
    expect(rows.rootPlaceOf.get(dead.grandchild)).toBe(0);
  });
});
