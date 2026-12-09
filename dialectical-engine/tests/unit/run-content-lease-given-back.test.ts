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

/** A stand-in pool: each checkout is a new connection that answers the lease's statements and logs what it was sent. */
function standInPool() {
  const connections: { readonly id: number; readonly sent: string[]; released: boolean }[] = [];
  const pool = {
    connect: async () => {
      const connection = { id: connections.length, sent: [] as string[], released: false };
      connections.push(connection);
      return {
        query: async (sql: string, values?: readonly unknown[]) => {
          connection.sent.push(sql.trim().split(/\s+/u).slice(0, 3).join(" "));
          if (sql.includes("pg_try_advisory_lock_shared")) return { rows: [{ acquired: true }] };
          if (sql.includes("pg_advisory_unlock_shared")) return { rows: [{ unlocked: true }] };
          if (sql.includes("run_private_content_is_live")) {
            return { rows: (values![0] as string[]).map((runId) => ({ run_id: runId, live: true })) };
          }
          if (sql.includes("content_encryption_version")) return { rows: [{ enabled: false }] };
          return { rows: [] };
        },
        release: () => { connection.released = true; }
      } as unknown as PoolClient;
    }
  } as unknown as Pool;
  return { pool, connections };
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
