// A copy of a debate that ends (its claim lost, its time limit reached) gives its content lease back: the lease's database
// connection goes back to the copy's pool, where anyone may take it next. Work the copy started can still be finishing then.
// A graph write between its inserts and its last liveness check holds the run's graph-write lock and the ledger's one
// sequence row; when that check was asked on the connection the lease had given back, it queued behind whoever held that
// connection now, and when that was the next writer waiting for the same lock, neither ever moved. Postgres cannot see
// such a wait (one half of it is a queue inside node-postgres), so it never ends it. Here the order is forced step by
// step, never left to timing: the copy's pool hands its one idle connection, the given-back lease's, to the next writer.
// Then the work that runs on after a copy ended: never on the given-back connection, and its own leases taken in turns, so
// a burst of late receipts cannot take the whole pool.
// Integration suites are skipped by the CI gate; this one runs in CI's integration job (tests/ci-integration-auth.txt).
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrate, prepareLeasedContentEncryptionForRun, withRunContentLease, type RunContentLease } from "@debateai/db";
import { GraphRepository } from "@debateai/graph";
import { LedgerRepository } from "@debateai/ledger";
import { createLegacyStoryRun } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/** The copy's pool's sessions carry this name, so the file can find them in pg_stat_activity and end them if one is stuck. */
const COPY = "aborted-copy-graph-write";
/** How long a step may take before the test calls it stuck: far longer than any of these statements needs. */
const STUCK_MS = 5_000;

let database: TestDatabase;
let copyPool: pg.Pool;
/** Every statement the copy's pool's connections were sent, in order: which connection, and the statement. */
const sent: { readonly connection: number; readonly statement: string }[] = [];

beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  copyPool = new pg.Pool({ connectionString: database.connectionString, max: 4, application_name: COPY });
  let connections = 0;
  copyPool.on("connect", (client) => {
    // A session this file ends while it is checked out reports on its client: heard here, never an unhandled error.
    client.on("error", () => undefined);
    const connection = connections++;
    const query = client.query.bind(client) as (...args: unknown[]) => unknown;
    (client as unknown as { query: (...args: unknown[]) => unknown }).query = (...args: unknown[]) => {
      const text = typeof args[0] === "string" ? args[0] : String((args[0] as { text?: unknown } | undefined)?.text ?? "");
      sent.push({ connection, statement: text.replace(/\s+/gu, " ").trim() });
      return query(...args);
    };
  });
  copyPool.on("error", () => undefined);
}, 240_000);

afterAll(async () => {
  await endCopySessions();
  await copyPool?.end().catch(() => undefined);
  await database?.stop();
});

/** Ends every session of the copy's pool: what a stuck copy leaves behind is undone, so the file can finish. */
async function endCopySessions(): Promise<void> {
  await database?.pool.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1", [COPY]);
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

type Settled<T> = { readonly state: "FULFILLED"; readonly value: T } | { readonly state: "REJECTED"; readonly message: string }
  | { readonly state: "PENDING" };

/** How `promise` stands after at most `ms`: what it gave, why it failed, or still pending. */
function settledWithin<T>(promise: Promise<T>, ms: number): Promise<Settled<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise.then((value): Settled<T> => ({ state: "FULFILLED", value }),
      (error: unknown): Settled<T> => ({ state: "REJECTED", message: error instanceof Error ? error.message : String(error) })),
    new Promise<Settled<T>>((resolve) => { timer = setTimeout(() => resolve({ state: "PENDING" }), ms); })
  ]).finally(() => clearTimeout(timer));
}

/** Waits until one session of the copy's pool is waiting for a lock (at most STUCK_MS). */
async function untilACopySessionWaitsOnALock(): Promise<void> {
  for (const until = Date.now() + STUCK_MS; Date.now() < until;) {
    const waiting = await database.pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'", [COPY]);
    if ((waiting.rowCount ?? 0) > 0) return;
    await new Promise((resolve) => { setTimeout(resolve, 20); });
  }
  throw new Error("test: no session of the copy's pool waited on a lock");
}

/**
 * For each liveness check sent from place `from` of the log on: whether its connection held a run's lease at that moment
 * (it had taken one and not given it back). A check on a given-back lease's connection holds none.
 */
function checksUnderALease(from: number): boolean[] {
  const holding = new Map<number, number>();
  const checks: boolean[] = [];
  sent.forEach((entry, place) => {
    if (entry.statement.includes("pg_try_advisory_lock_shared")) holding.set(entry.connection, (holding.get(entry.connection) ?? 0) + 1);
    else if (entry.statement.includes("pg_advisory_unlock_shared")) holding.set(entry.connection, (holding.get(entry.connection) ?? 0) - 1);
    else if (place >= from && entry.statement.includes("run_private_content_is_live")) checks.push((holding.get(entry.connection) ?? 0) > 0);
  });
  return checks;
}

const receiptOf = (runId: string) => ({
  artifactId: randomUUID(), attemptId: randomUUID(), runId, providerRef: "provider:ferry",
  provider: "test-layer", model: "model:ferry", maker: "maker:ferry", modelVersion: "model:ferry",
  rawText: "{}", metadata: {}, parseStatus: "PARSED" as const,
  inputHash: "a".repeat(64), contractHash: "b".repeat(64), contentHash: "c".repeat(64)
});

const nodesOf = async (runId: string): Promise<number> => Number((await database.pool.query<{ nodes: string }>(
  "SELECT count(*)::text AS nodes FROM core.node WHERE run_id=$1", [runId])).rows[0]!.nodes);

const rootInput = (runId: string, text: string) => ({
  runId, statementText: text, claimType: "unknown" as const, parentNodeId: null, childKind: null, siblingOrdinal: 0,
  generationStatus: "complete" as const, pathStatus: "active" as const, explorationDecision: "continue" as const,
  provenanceRef: null, wayOfKnowing: "REASONING" as const, locator: null, valueLaden: false
});

describe("a copy that ended while its work was still finishing", () => {
  it("a graph write between its inserts and its liveness check: the check fails at once, the write rolls back, and the next writer gets the run's lock", async () => {
    const runId = await createLegacyStoryRun(database.pool, "Should the north quay be rebuilt?", "asker:aborted-copy-graph");
    const graph = new GraphRepository(copyPool);
    const inserted = deferred();
    const resume = deferred();
    let given: RunContentLease | undefined;
    let write: Promise<string> | undefined;
    // The copy: its debate runs under the run's content lease. A save it started has inserted its node (it holds the run's
    // graph-write lock and the sequence row) when the copy ends and gives the lease back; the save is not awaited.
    await withRunContentLease(copyPool, [runId], async (lease) => {
      given = lease;
      write = graph.withGraphWrite(runId, async (writer) => {
        const nodeId = await writer.addNode(rootInput(runId, "The quay carries the harbour's whole trade."));
        inserted.resolve();
        await resume.promise;
        return nodeId;
      });
      write.catch(() => undefined);
      await inserted.promise;
    });
    // The given-back lease's connection is the pool's one idle connection now, so the next writer of the run gets it, and
    // waits there for the run's graph-write lock, as the next copy's first graph write does.
    const next = await copyPool.connect();
    try {
      expect(next).toBe(given!.client);
      await next.query("BEGIN");
      const nextLock = next.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [runId]);
      nextLock.catch(() => undefined);
      await untilACopySessionWaitsOnALock();
      // The ended copy's save goes on to its last liveness check, inside its transaction.
      resume.resolve();
      const saved = await settledWithin(write!, STUCK_MS);
      expect(saved, "the ended copy's save is still waiting: its check queued behind the next writer").not.toEqual({ state: "PENDING" });
      expect(saved).toEqual({ state: "REJECTED", message: "PRIVATE_STREAM_CLOSED" });
      // Its transaction rolled back: the next writer holds the lock, and nothing of the save was kept.
      expect((await settledWithin(nextLock, STUCK_MS)).state).toBe("FULFILLED");
      expect(await nodesOf(runId)).toBe(0);
      await next.query("COMMIT");
    } finally {
      // Stuck (the fault this file pins): end the copy's sessions, so the file ends instead of waiting for ever.
      if ((await settledWithin(write!, 0)).state === "PENDING") await endCopySessions();
      next.release(true);
    }
  }, 30_000);

  it("a write that entered the copy's lease and is still working when the lease is given back lands; its last check is made under a lease of its own", async () => {
    const runId = await createLegacyStoryRun(database.pool, "Should the ferry run at night?", "asker:aborted-copy-receipt");
    const ledger = new LedgerRepository(copyPool);
    const entered = deferred();
    const resume = deferred();
    let landed: Promise<string> | undefined;
    // As a call already sent when the copy ends writes its receipt: it starts under the copy's lease (borrowing it) and
    // finishes after the copy has given that lease back.
    await withRunContentLease(copyPool, [runId], async () => {
      landed = withRunContentLease(copyPool, [runId], async () => {
        entered.resolve();
        await resume.promise;
        return ledger.appendRawArtifact(receiptOf(runId));
      });
      landed.catch(() => undefined);
      await entered.promise;
    });
    const givenBackAt = sent.length;
    resume.resolve();
    const written = await settledWithin(landed!, STUCK_MS);
    expect(written.state).toBe("FULFILLED");
    const artifacts = await database.pool.query("SELECT 1 FROM ledger.raw_artifact WHERE run_id=$1", [runId]);
    expect(artifacts.rowCount).toBe(1);
    // Every check made once the copy's lease was given back (the receipt's own and the borrower's last) ran on a
    // connection that held a lease of the run at that moment, never on the given-back connection holding none.
    const checks = checksUnderALease(givenBackAt);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks).not.toContain(false);
  }, 30_000);

  it("work that starts after the copy gave its lease back never uses the given-back connection: each check is made under a lease of its own", async () => {
    const runId = await createLegacyStoryRun(database.pool, "Should the lighthouse be lit again?", "asker:aborted-copy-late");
    const ended = deferred();
    let given: RunContentLease | undefined;
    let late: Promise<void> | undefined;
    await withRunContentLease(copyPool, [runId], async (lease) => {
      given = lease;
      // Started inside the copy's lease, running on once the copy has ended (as the copy's own async work does).
      late = (async () => {
        await ended.promise;
        const leased = await prepareLeasedContentEncryptionForRun(copyPool, runId);
        try {
          await leased.assertLive();
        } finally {
          await leased.close();
        }
      })();
      late.catch(() => undefined);
    });
    const givenBackAt = sent.length;
    ended.resolve();
    expect((await settledWithin(late!, STUCK_MS)).state).toBe("FULFILLED");
    const checks = checksUnderALease(givenBackAt);
    expect(checks.length).toBeGreaterThan(0);
    expect(checks).not.toContain(false);
    await expect(given!.assertLive()).rejects.toThrow("PRIVATE_STREAM_CLOSED");
  }, 30_000);

  it("forty receipts that land at once after their copy ended: all are written, and late leases never hold more than their part of the pool", async () => {
    const runId = await createLegacyStoryRun(database.pool, "Should the canal be dredged?", "asker:aborted-copy-burst");
    // A small pool with a short wait for a connection, as the runner's has one: eight connections, an eighth of them for
    // late leases, so one late lease and its transaction at a time; the others wait their turn holding nothing.
    const burstPool = new pg.Pool({ connectionString: database.connectionString, max: 8, connectionTimeoutMillis: 3_000,
      application_name: COPY });
    burstPool.on("connect", (client) => { client.on("error", () => undefined); });
    burstPool.on("error", () => undefined);
    const count = { out: 0, peak: 0 };
    burstPool.on("acquire", () => { count.out += 1; count.peak = Math.max(count.peak, count.out); });
    burstPool.on("release", () => { count.out -= 1; });
    try {
      const ledger = new LedgerRepository(burstPool);
      const ended = deferred();
      const receipts: Promise<string>[] = [];
      await withRunContentLease(burstPool, [runId], async () => {
        for (let call = 0; call < 40; call += 1) {
          const receipt = (async () => {
            await ended.promise;
            return ledger.appendRawArtifact(receiptOf(runId));
          })();
          receipt.catch(() => undefined);
          receipts.push(receipt);
        }
      });
      count.peak = count.out;
      ended.resolve();
      const outcome = await settledWithin(Promise.allSettled(receipts), 60_000);
      expect(outcome.state).toBe("FULFILLED");
      const failures = (outcome as { value: PromiseSettledResult<string>[] }).value
        .flatMap((settled) => settled.status === "rejected" ? [String((settled.reason as Error)?.message ?? settled.reason)] : []);
      expect(failures).toEqual([]);
      const artifacts = await database.pool.query("SELECT 1 FROM ledger.raw_artifact WHERE run_id=$1", [runId]);
      expect(artifacts.rowCount).toBe(40);
      expect(count.peak).toBeLessThanOrEqual(2);
    } finally {
      await burstPool.end().catch(() => undefined);
    }
  }, 120_000);
});
