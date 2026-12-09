// A run content lease that has been given back never uses its connection again: the connection is back in the pool and
// may serve someone else, who may even be waiting on the caller's own locks. Asked there from inside a transaction, a
// liveness check queued behind that caller and waited for ever (a copy of a debate that ended while its graph write was
// still open). The database side is pinned in tests/integration/aborted-copy-graph-write.test.ts; here, on stand-in
// connections, what each check sends, and to which connection.
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { PoolClient } from "pg";
import {
  acquireRunContentLease,
  prepareLeasedContentEncryptionForRun,
  withRunContentLease,
  withWriteTransaction,
  type Pool
} from "@debateai/db";

/**
 * A stand-in pool of `max` connections: each checkout is a new connection that answers the lease's statements and logs
 * what it was sent; `out` is how many are checked out now, `peak` the most at once.
 */
function standInPool(max = 10) {
  const connections: { readonly id: number; readonly sent: string[]; released: boolean }[] = [];
  const count = { out: 0, peak: 0 };
  const pool = {
    options: { max },
    connect: async () => {
      // A checkout is not answered at once, as a real pool's is not: other work runs in between.
      await new Promise((resolve) => { setTimeout(resolve, 1); });
      const connection = { id: connections.length, sent: [] as string[], released: false };
      connections.push(connection);
      count.out += 1;
      count.peak = Math.max(count.peak, count.out);
      return {
        query: async (sql: string, values?: readonly unknown[]) => {
          connection.sent.push(sql.trim().split(/\s+/u).slice(0, 3).join(" "));
          // Each statement takes a turn of the event loop, so writers working at once overlap as on a real database.
          await new Promise((resolve) => { setTimeout(resolve, 0); });
          if (sql.includes("pg_try_advisory_lock_shared")) return { rows: [{ acquired: true }] };
          if (sql.includes("pg_advisory_unlock_shared")) return { rows: [{ unlocked: true }] };
          if (sql.includes("run_private_content_is_live")) {
            return { rows: (values![0] as string[]).map((runId) => ({ run_id: runId, live: true })) };
          }
          if (sql.includes("content_encryption_version")) return { rows: [{ enabled: false }] };
          return { rows: [] };
        },
        release: () => {
          connection.released = true;
          count.out -= 1;
        }
      } as unknown as PoolClient;
    }
  } as unknown as Pool;
  return { pool, connections, count };
}

const LIVENESS = "SELECT run.run_id, CASE";

describe("a run content lease once given back", () => {
  it("fails its liveness check at once and sends nothing on its old connection", async () => {
    const { pool, connections } = standInPool();
    const lease = await acquireRunContentLease(pool, [randomUUID()]);
    await lease.assertLive();
    await lease.release();
    const sent = connections[0]!.sent.length;
    await expect(lease.assertLive()).rejects.toThrow("PRIVATE_STREAM_CLOSED");
    expect(connections[0]!.sent).toHaveLength(sent);
  });

  it("a borrower inside a write transaction fails at once, and its transaction rolls back", async () => {
    const { pool, connections } = standInPool();
    const runId = randomUUID();
    const given = deferred();
    let written: Promise<void> | undefined;
    await withRunContentLease(pool, [runId], async () => {
      const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
      written = withWriteTransaction(pool, async (client) => {
        await client.query("INSERT INTO core.node DEFAULT VALUES");
        await given.promise;
        await leased.assertLive();
      });
      written.catch(() => undefined);
    });
    const leaseConnection = connections[0]!;
    const sent = leaseConnection.sent.length;
    given.resolve();
    await expect(written!).rejects.toThrow("PRIVATE_STREAM_CLOSED");
    expect(leaseConnection.sent).toHaveLength(sent);
    expect(connections[1]!.sent).toEqual(["BEGIN", "INSERT INTO core.node", "ROLLBACK"]);
    // Nothing else was asked for: no connection was taken while the transaction was open.
    expect(connections).toHaveLength(2);
  });

  it("a borrower outside a transaction checks under a lease of its own, never on the old connection", async () => {
    const { pool, connections } = standInPool();
    const runId = randomUUID();
    const given = deferred();
    let checked: Promise<void> | undefined;
    await withRunContentLease(pool, [runId], async () => {
      const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
      checked = (async () => {
        await given.promise;
        await leased.assertLive();
      })();
      checked.catch(() => undefined);
    });
    const sent = connections[0]!.sent.length;
    given.resolve();
    await checked;
    expect(connections[0]!.sent).toHaveLength(sent);
    expect(connections).toHaveLength(2);
    expect(connections[1]!.sent.filter((statement) => statement === LIVENESS).length).toBeGreaterThan(0);
    expect(connections[1]!.released).toBe(true);
  });

  it("prepared content that starts after the lease was given back keeps no connection; each check takes a short lease", async () => {
    const { pool, connections, count } = standInPool();
    const runId = randomUUID();
    const given = deferred();
    let checked: Promise<number> | undefined;
    await withRunContentLease(pool, [runId], async () => {
      checked = (async () => {
        await given.promise;
        const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
        // Between its checks it holds nothing.
        const heldBetween = count.out;
        await leased.assertLive();
        await leased.close();
        return heldBetween;
      })();
      checked.catch(() => undefined);
    });
    const sent = connections[0]!.sent.length;
    given.resolve();
    expect(await checked).toBe(0);
    expect(connections[0]!.sent).toHaveLength(sent);
    expect(count.out).toBe(0);
    // Its preparation's checks and its own check, each on a short lease of its own.
    expect(connections.slice(1).every((connection) => connection.released
      && connection.sent[0] === "SELECT pg_try_advisory_lock_shared(hashtextextended($1,0)) AS")).toBe(true);
    expect(connections.length).toBeGreaterThan(2);
  });

  it("late work inside a write transaction fails at once instead of waiting for another connection", async () => {
    const { pool, connections } = standInPool();
    const runId = randomUUID();
    const given = deferred();
    let written: Promise<void> | undefined;
    await withRunContentLease(pool, [runId], async () => {
      written = (async () => {
        await given.promise;
        await withWriteTransaction(pool, async () => {
          await withRunContentLease(pool, [runId], async () => undefined);
        });
      })();
      written.catch(() => undefined);
    });
    given.resolve();
    await expect(written!).rejects.toThrow("PRIVATE_STREAM_CLOSED");
    // The given-back lease's connection and the transaction's: no third was asked for.
    expect(connections).toHaveLength(2);
    expect(connections[1]!.sent).toEqual(["BEGIN", "ROLLBACK"]);
  });

  it("many late writers at once: an eighth of the pool in leases, so never more than a quarter of it held, and all of them land", async () => {
    for (const max of [8, 56]) {
      const { pool, count } = standInPool(max);
      const runId = randomUUID();
      const given = deferred();
      const writers: Promise<void>[] = [];
      let written = 0;
      await withRunContentLease(pool, [runId], async () => {
        for (let writer = 0; writer < 60; writer += 1) {
          const late = (async () => {
            await given.promise;
            // As a receipt does: its lease, then its transaction beside it.
            await withRunContentLease(pool, [runId], async () => {
              await withWriteTransaction(pool, async (client) => {
                await client.query("INSERT INTO ledger.raw_artifact DEFAULT VALUES");
              });
            });
            written += 1;
          })();
          late.catch(() => undefined);
          writers.push(late);
        }
      });
      count.peak = 0;
      given.resolve();
      await Promise.all(writers);
      expect(written).toBe(60);
      expect(count.peak).toBeLessThanOrEqual(2 * Math.floor(max / 8));
      expect(count.peak).toBeLessThanOrEqual(max / 4);
      expect(count.out).toBe(0);
    }
  });

  it("work that starts after its holder gave the lease back takes a lease of its own", async () => {
    const { pool, connections } = standInPool();
    const runId = randomUUID();
    const given = deferred();
    let late: Promise<unknown> | undefined;
    await withRunContentLease(pool, [runId], async (held) => {
      late = (async () => {
        await given.promise;
        return withRunContentLease(pool, [runId], async (lease) => lease !== held);
      })();
      late.catch(() => undefined);
    });
    given.resolve();
    expect(await late).toBe(true);
    expect(connections).toHaveLength(2);
    expect(connections[1]!.released).toBe(true);
  });
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((settle) => { resolve = settle; });
  return { promise, resolve };
}
