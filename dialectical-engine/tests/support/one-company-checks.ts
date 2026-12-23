import { randomUUID } from "node:crypto";
import { vi } from "vitest";
import { PostgresPathResultsRepository, type Pool } from "@debateai/db";
import { LedgerRepository } from "@debateai/ledger";
import { recordNodeReviewAlone } from "./unsafeReviewWrites.js";

/**
 * While `work` runs a one-company path debate, every point it has saved gets one check that agrees, by an AI of the company `makerOf` names
 * from the writer's (the same one, or another); null: no check. The checks land whenever a path's chain first reads its stored answer: that
 * path's points are all saved and nothing of it is read yet. No step of the runner checks a point of a one-company debate, so the test
 * lands the checks, through the product's own writers and the database's own rule about who may check.
 */
export async function withPointsChecked<T>(pool: Pool, makerOf: ((writer: string) => string) | null, work: () => Promise<T>): Promise<T> {
  if (makerOf === null) return work();
  const read = PostgresPathResultsRepository.prototype.readPathOutcomes;
  let turn: Promise<void> = Promise.resolve();
  const checkAll = async (runId: string): Promise<void> => {
    const open = (await pool.query<{ node_id: string; author: string; maker: string }>(`SELECT node.node_id::text AS node_id,
        node.provenance_ref::text AS author, artifact.maker
      FROM core.node AS node JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = node.provenance_ref
      WHERE node.run_id = $1 AND NOT EXISTS (SELECT 1 FROM ledger.node_review AS review WHERE review.node_id = node.node_id)
      ORDER BY node.node_id`, [runId])).rows;
    for (const node of open) {
      const maker = makerOf(node.maker);
      const reviewRawArtifactRef = randomUUID();
      await new LedgerRepository(pool).appendRawArtifact({ artifactId: reviewRawArtifactRef, attemptId: randomUUID(), runId,
        providerRef: `provider:${maker}`, provider: "test-layer", model: `model:${maker}`, maker, modelVersion: `model:${maker}`, rawText: "{}",
        metadata: {}, parseStatus: "PARSED", inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64) });
      await recordNodeReviewAlone(pool, { runId, nodeId: node.node_id, authorRawArtifactRef: node.author, reviewRawArtifactRef,
        outcome: "agree", reasons: ["It holds."] });
    }
  };
  const spy = vi.spyOn(PostgresPathResultsRepository.prototype, "readPathOutcomes")
    .mockImplementation(async function (this: PostgresPathResultsRepository, runId: string) {
      turn = turn.then(() => checkAll(runId));
      await turn;
      return read.call(this, runId);
    });
  try {
    return await work();
  } finally {
    spy.mockRestore();
  }
}
