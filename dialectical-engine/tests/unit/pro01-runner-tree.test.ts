import type { Pool } from "pg";
import { describe, expect, it, vi } from "vitest";
import {
  buildCrossRootExchangePlan,
  buildUnservedMakerPositionRecord,
  buildDigestFollowingServeNodes,
  buildFixedSingleRootServeNodes,
  buildMultiMakerExpansionPlan,
  createPostgresProviderGateway,
  partitionServedSegments,
  resolveExpansionDepth
} from "@debateai/runner";
import { fixtureStructuralCeiling } from "../support/discoveredPanel.js";
import { framedFixturePacket } from "../support/framed-packet.js";

describe("PANEL-01 multi-maker root authorship", () => {
  it("keeps discovery N-generic beyond the historical two-maker ceiling", () => {
    expect(buildMultiMakerExpansionPlan(1, 4)).toHaveLength(8);
    expect(buildCrossRootExchangePlan(4)).toHaveLength(12);
  });

  it("grows each maker-authored root through its own B3-B tree", () => {
    expect(buildMultiMakerExpansionPlan(1, 2)).toEqual([
      { round: 1, rootIndex: 0, parentIndex: 0, childIndex: 2, polarity: "support", authorIndex: 1 },
      { round: 1, rootIndex: 0, parentIndex: 0, childIndex: 3, polarity: "attack", authorIndex: 1 },
      { round: 1, rootIndex: 1, parentIndex: 1, childIndex: 4, polarity: "support", authorIndex: 0 },
      { round: 1, rootIndex: 1, parentIndex: 1, childIndex: 5, polarity: "attack", authorIndex: 0 }
    ]);
  });

  it("has no FAIR-illegal one-maker branch in the multi-maker planner", () => {
    expect(() => buildMultiMakerExpansionPlan(1, 1)).toThrowError(expect.objectContaining({
      code: "MULTI_MAKER_PLAN_REQUIRES_MULTIPLE_MAKERS"
    }));
  });

  it("plans one ordered cross-root attack-and-defence exchange per maker", () => {
    expect(buildCrossRootExchangePlan(2)).toEqual([
      { authorIndex: 0, authorRootIndex: 0, targetRootIndex: 1 },
      { authorIndex: 1, authorRootIndex: 1, targetRootIndex: 0 }
    ]);
  });

  it("scales the tree walk, ordered exchange set, and unserved disclosure over the configured maker count", () => {
    const threeMakerPlan = buildMultiMakerExpansionPlan(1, 3);
    expect(threeMakerPlan).toHaveLength(6);
    expect(new Set(threeMakerPlan.map((leg) => leg.rootIndex))).toEqual(new Set([0, 1, 2]));
    expect(threeMakerPlan.map((leg) => leg.authorIndex)).toEqual([1, 1, 2, 2, 0, 0]);
    expect(buildCrossRootExchangePlan(3)).toEqual([
      { authorIndex: 0, authorRootIndex: 0, targetRootIndex: 1 },
      { authorIndex: 0, authorRootIndex: 0, targetRootIndex: 2 },
      { authorIndex: 1, authorRootIndex: 1, targetRootIndex: 0 },
      { authorIndex: 1, authorRootIndex: 1, targetRootIndex: 2 },
      { authorIndex: 2, authorRootIndex: 2, targetRootIndex: 0 },
      { authorIndex: 2, authorRootIndex: 2, targetRootIndex: 1 }
    ]);

    const roots = [
      { nodeId: "node:openai", maker: "OpenAI" },
      { nodeId: "node:anthropic", maker: "Anthropic" },
      { nodeId: "node:xai", maker: "xAI" }
    ] as const;
    expect(buildUnservedMakerPositionRecord(roots, roots[0])).toMatchObject({
      mark: "UNSERVED-MAKER-POSITION",
      subjectRef: "node:openai",
      affectedNodeIds: ["node:openai", "node:anthropic", "node:xai"]
    });
    expect(buildUnservedMakerPositionRecord(roots, roots[0]).reason).toContain(
      "Anthropic position node:anthropic, xAI position node:xai remain graph-visible but unserved"
    );

    // DR-162-A mutation: remove the third roster member and all M=2 outputs
    // remain the existing two-root/two-exchange/one-unserved shape.
    expect(buildCrossRootExchangePlan(roots.slice(0, 2).length)).toHaveLength(2);
    expect(buildUnservedMakerPositionRecord(roots.slice(0, 2), roots[0]).affectedNodeIds)
      .toEqual(["node:openai", "node:anthropic"]);
    // Reachable RESIL-01 exclusion path: the first root is class H, so the
    // second root is served. Preserve the pre-GROK-01 [served, unserved] bytes.
    expect(buildUnservedMakerPositionRecord(roots.slice(0, 2), roots[1]).affectedNodeIds)
      .toEqual(["node:anthropic", "node:openai"]);
  });

  it("observes DR-159 B2-A independently of the fixed-single-root guard", () => {
    const authoredRoots = [
      {
        nodeId: "node:primary",
        statement: "Primary position",
        wayOfKnowing: "REASONING" as const,
        provenanceRef: "artifact:primary",
        locator: null,
        restatementStatus: "PASS" as const
      },
      {
        nodeId: "node:secondary",
        statement: "Secondary position",
        wayOfKnowing: "REASONING" as const,
        provenanceRef: "artifact:secondary",
        locator: null,
        restatementStatus: "PASS" as const
      }
    ];

    expect(buildFixedSingleRootServeNodes(authoredRoots, "node:primary")).toEqual([{
      nodeId: "node:primary",
      text: "Primary position",
      wayOfKnowing: "REASONING",
      provenanceRef: "artifact:primary",
      locator: null,
      restatementStatus: "PASS",
      loadBearing: true
    }]);
    expect(() => buildFixedSingleRootServeNodes(authoredRoots, "node:absent")).toThrowError(
      expect.objectContaining({ code: "FIXED_SINGLE_ROOT_SERVE_VIOLATED" })
    );
  });

  /**
   * J23 / T9: the citable set follows the DIGEST, and DR-159 B2-A clause 1 —
   * exactly ONE maker position is SERVED — survives the widening. Before this,
   * the serve set held one node and the composer could cite only "primary", so
   * the way-of-knowing basis was structurally incapable of being fractional.
   */
  it("widens the CITABLE set to every materialized node while serving exactly one root", () => {
    const authored = [
      {
        nodeId: "node:primary", statement: "Primary position", wayOfKnowing: "REASONING" as const,
        provenanceRef: "artifact:primary", locator: null, restatementStatus: "PASS" as const
      },
      {
        nodeId: "node:secondary", statement: "Secondary position", wayOfKnowing: "LOOKED_UP" as const,
        provenanceRef: "artifact:secondary", locator: "https://example.invalid/j23", restatementStatus: "PASS" as const
      },
      {
        nodeId: "node:measurement", statement: "A measured objection", wayOfKnowing: "RAN" as const,
        provenanceRef: "artifact:measurement", locator: null, restatementStatus: "PASS" as const
      }
    ];
    const nodes = buildDigestFollowingServeNodes({ authored, servedRootNodeId: "node:primary" });

    // MEMBERSHIP follows the digest source: every materialized node is citable.
    expect(nodes.map((node) => node.nodeId))
      .toEqual(["node:primary", "node:secondary", "node:measurement"]);
    // DR-159 B2-A clause 1: exactly one served root, and it is the selected one.
    expect(nodes.filter((node) => node.loadBearing).map((node) => node.nodeId)).toEqual(["node:primary"]);
    // The citable nodes carry their REAL way of knowing, which is the whole
    // point: a mixed-way citation can now produce a fractional share once the
    // basis reads the cited set.
    expect(nodes.map((node) => node.wayOfKnowing)).toEqual(["REASONING", "LOOKED_UP", "RAN"]);
    expect(new Set(nodes.map((node) => node.wayOfKnowing)).size).toBe(3);
    // The guard still refuses a served root that is not in the authored set.
    expect(() => buildDigestFollowingServeNodes({ authored, servedRootNodeId: "node:absent" }))
      .toThrowError(expect.objectContaining({ code: "FIXED_SINGLE_ROOT_SERVE_VIOLATED" }));
    // ...and refuses a duplicated materialized node rather than serving it twice.
    expect(() => buildDigestFollowingServeNodes({
      authored: [...authored, authored[1]!], servedRootNodeId: "node:primary"
    })).toThrowError(expect.objectContaining({ code: "SERVE_NODE_IDS_NOT_UNIQUE" }));
  });
});

describe("PRO-01 depth-driven pro/con expansion", () => {
  it("reads the ruled depth from the pinned envelope basis and refuses an invalid value loudly", () => {
    expect(resolveExpansionDepth({ depth: 3 })).toBe(3);
    expect(() => resolveExpansionDepth({ depth: 0 })).toThrowError(expect.objectContaining({
      code: "RUN_DEPTH_PARAMS_INVALID"
    }));
    expect(() => resolveExpansionDepth({ depth: 6 })).toThrowError(expect.objectContaining({
      code: "RUN_DEPTH_PARAMS_INVALID"
    }));
    expect(() => resolveExpansionDepth({})).toThrowError(expect.objectContaining({
      code: "RUN_DEPTH_PARAMS_INVALID"
    }));
  });

  it("persists typed memory disclosure without adding a third conformance segment", () => {
    const composed = [
      { segmentId: "verdict", text: "Verdict", loadBearing: false, assertedNodeRefs: ["node:root"], servedNumberRefs: [] },
      { segmentId: "next", text: "Next", loadBearing: false, assertedNodeRefs: [], servedNumberRefs: [] }
    ] as const;

    const partitioned = partitionServedSegments(composed, "This answer builds on a prior answer.");

    expect(partitioned.conformanceSegments).toEqual(composed);
    expect(partitioned.persistedSegments).toHaveLength(3);
    expect(partitioned.persistedSegments[2]).toMatchObject({
      segmentId: "memory:disclosure",
      text: "This answer builds on a prior answer."
    });
  });

  it("stops a defender call loudly on the pinned RUN_COST_ENVELOPE_EXHAUSTED path", async () => {
    const envelope = fixtureStructuralCeiling(2, 2, 2);
    const pool = {
      query: vi.fn(async (sql: string) => {
        if (sql.includes("debate_deletion.is_leaving")) return { rows: [{ leaving: false }] };
        if (sql.includes("SELECT envelope_basis")) return { rows: [{ envelope_basis: envelope }] };
        if (sql.includes("SELECT count(*)::text")) return { rows: [{ count: "2" }] };
        throw new Error(`UNEXPECTED_QUERY:${sql}`);
      }),
      connect: vi.fn(async () => ({
        query: vi.fn(async (sql: string, values?: readonly unknown[]) => {
          // `acquireRunContentLease` acquires with pg_TRY_advisory_lock and reads
          // `acquired` off the row. That form is pinned by
          // tests/architecture/s6-content-encryption-contract.test.ts, which also
          // forbids the blocking `pg_advisory_lock(hashtextextended($1,0))` this
          // stub used to answer. Answering with no row reads as CONTENTION and
          // sends the lease into its unlock-and-retry loop instead of the
          // envelope check this row is about.
          if (sql.includes("pg_try_advisory_lock")) return { rows: [{ acquired: true }] };
          if (sql.includes("run_private_content_is_live")) return {
            rows: [{ run_id: String((values?.[0] as readonly string[])[0]), live: true }]
          };
          if (sql.includes("pg_advisory_unlock")) return { rows: [{ unlocked: true }] };
          throw new Error(`UNEXPECTED_CLIENT_QUERY:${sql}`);
        }),
        release: vi.fn()
      }))
    } as unknown as Pool;
    const gateway = createPostgresProviderGateway(pool, {
      endpoint: "http://127.0.0.1:1",
      model: "test/model",
      maker: "test-maker"
    });

    await expect(gateway.call({
      runId: "run:depth-2",
      subjectItemId: "work:depth-2",
      callSiteKey: "JUDGE:defender:r2:p1",
      role: "JUDGE",
      lane: "served",
      bound: { maxAttempts: 3, tokenCeiling: 64, deadlineMs: 1_000 },
      contractHash: "a".repeat(64),
      providerRef: "provider:test",
      // A REAL framed packet (V-11 addendum, layer 1). The run-ceiling refusal
      // under test is raised before the gateway's door, so a hand-built packet
      // passed here by accident -- and would have started measuring the door,
      // silently, the day the two checks changed order.
      packet: framedFixturePacket("defend")
    })).rejects.toMatchObject({ code: "RUN_COST_ENVELOPE_EXHAUSTED" });
  });
});
