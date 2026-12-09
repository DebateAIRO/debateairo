// A run content lease that has been given back never uses its connection again: the connection is back in the pool and
// may serve someone else, who may even be waiting on the caller's own locks. Asked there from inside a transaction, a
// liveness check queued behind that caller and waited for ever (a copy of a debate that ended while its graph write was
// still open). The database side is pinned in tests/integration/aborted-copy-graph-write.test.ts; here, on stand-in
// connections, what each check sends, and to which connection.
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import {
  acquireRunContentLease,
  prepareLeasedContentEncryptionForRun,
  withRunContentLease,
  withWriteTransaction,
  type Pool
} from "@debateai/db";
import { OpenAICompatibleProviderGateway, type ProviderCostEnvelopeSeam } from "@debateai/providers";
import { framedFixturePacket } from "../support/framed-packet.js";

/**
 * A stand-in pool of `max` connections that waits `connectionTimeoutMillis` for one: each checkout is a new connection
 * that answers the lease's statements and logs what it was sent; `out` is how many are checked out now, `peak` the most
 * at once. `faults` makes the next checkout fail, or the next lease's unlock throw.
 */
function standInPool(max = 10, connectionTimeoutMillis = 5_000) {
  const connections: { readonly id: number; readonly sent: string[]; released: boolean }[] = [];
  const count = { out: 0, peak: 0 };
  const faults = { connect: false, unlock: false };
  const pool = {
    options: { max, connectionTimeoutMillis },
    connect: async () => {
      // A checkout is not answered at once, as a real pool's is not: other work runs in between.
      await new Promise((resolve) => { setTimeout(resolve, 1); });
      if (faults.connect) {
        faults.connect = false;
        throw new Error("timeout exceeded when trying to connect");
      }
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
          if (sql.includes("pg_advisory_unlock_shared") && faults.unlock) {
            faults.unlock = false;
            throw new Error("the connection broke while the lease was given back");
          }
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
  return { pool, connections, count, faults };
}

const LIVENESS = "SELECT run.run_id, CASE";

/**
 * A copy of a debate on `pool`: `started` runs inside its lease and goes on once the copy has given that lease back (the
 * returned `end`), as the work a copy started does.
 */
async function copyThatEnds<T>(pool: Pool, runIds: readonly string[], started: () => Promise<T>) {
  const ended = deferred();
  let late: Promise<T> | undefined;
  await withRunContentLease(pool, runIds, async () => {
    late = (async () => {
      await ended.promise;
      return started();
    })();
    late.catch(() => undefined);
  });
  return { end: () => { ended.resolve(); return late!; } };
}

/** Holds `count` late-lease turns of `pool`, until `letGo`: late writers stuck in their work. */
async function stuckLateWriters(pool: Pool, runId: string, count: number) {
  const stuck = deferred();
  const inside: Promise<void>[] = [];
  const writers: Promise<unknown>[] = [];
  for (let writer = 0; writer < count; writer += 1) {
    const entered = deferred();
    inside.push(entered.promise);
    const copy = await copyThatEnds(pool, [runId], () => withRunContentLease(pool, [runId], async () => {
      entered.resolve();
      await stuck.promise;
    }));
    writers.push(copy.end());
  }
  await Promise.all(inside);
  return { letGo: async () => { stuck.resolve(); await Promise.all(writers); } };
}

/** One late write that should get a turn at once: it settles well inside the pool's wait for a connection. */
async function aLateWriteGetsATurn(pool: Pool, runId: string): Promise<boolean> {
  const copy = await copyThatEnds(pool, [runId], () => withRunContentLease(pool, [runId], async () => true));
  return copy.end();
}

afterEach(() => {
  vi.restoreAllMocks();
});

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

  it("seven late writers stuck in their turns: an eighth late receipt fails within the pool's wait, one line says so, and its call is charged as unanswered", async () => {
    const { pool } = standInPool(56, 200);
    const runId = randomUUID();
    const stuck = await stuckLateWriters(pool, runId, 7);
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); });
    // The gateway as the runner composes it: the receipt is written through the run's content lease.
    const unanswered: string[] = [];
    const charged: string[] = [];
    const seam: ProviderCostEnvelopeSeam = {
      assertCallAllowed: () => undefined,
      recordCall: (observed) => { charged.push(observed.attemptId ?? ""); },
      recordUnanswered: async (observed) => { unanswered.push(observed.attemptId); },
      assertUsageReported: () => undefined
    };
    const ledger: string[] = [];
    const gateway = new OpenAICompatibleProviderGateway({
      endpoint: "http://fixture/v1", model: "configured/model", maker: "fixture",
      fetchImplementation: async () => new Response(JSON.stringify({
        id: "fixture-1", model: "configured/model", usage: { prompt_tokens: 11, completion_tokens: 22 },
        choices: [{ message: { content: "{\"ok\":true}" }, finish_reason: "stop" }]
      }), { status: 200, headers: { "content-type": "application/json" } }),
      sleepImplementation: async () => undefined,
      persistRawArtifact: (artifact) => withRunContentLease(pool, [runId], async () => artifact.artifactId),
      appendLedgerEntry: async (entry) => { ledger.push(entry.outcome); return `ledger:${String(ledger.length)}`; },
      assertNoOpenWriteTransaction: () => undefined
    });
    const copy = await copyThatEnds(pool, [runId], () => gateway.call({
      runId, subjectItemId: "node:test", callSiteKey: "fixture:judge", role: "JUDGE" as const, lane: "served" as const,
      bound: { maxAttempts: 1, tokenCeiling: 64, deadlineMs: 5_000 }, contractHash: "contract:test",
      providerRef: "provider:test", packet: framedFixturePacket("q"), costEnvelope: seam
    }));
    const started = Date.now();
    await expect(copy.end()).rejects.toThrowError(expect.objectContaining({ code: "PROVIDER_CALL_FAILED" }));
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(190);
    expect(waited).toBeLessThan(2_000);
    // Charged as sent and never answered, not lost; and recorded as a failed attempt.
    expect(unanswered).toHaveLength(1);
    expect(charged).toEqual([]);
    expect(ledger).toEqual(["FAILED"]);
    const timedOut = lines.filter((line) => line.includes("\"LATE_TURN_TIMED_OUT\""));
    expect(timedOut.map((line) => JSON.parse(line) as unknown)).toEqual([
      { kind: "DEBATEAI_CONTENT_LEASE", event: "LATE_TURN_TIMED_OUT", waiting: 1, turns: 7, waitedMs: 200 }
    ]);
    await stuck.letGo();
    expect(await aLateWriteGetsATurn(pool, runId)).toBe(true);
  });

  it("late work that holds a turn never queues for a second: a lease it holds that covers the runs serves; one that does not fails at once", async () => {
    // One turn, and a long wait for it: a request that queued would wait the full two seconds and then fail.
    const { pool } = standInPool(8, 2_000);
    const runA = randomUUID();
    const runB = randomUUID();
    // Prepared after the copy gave its lease (over both runs) back, then checked inside late work's own lease of run A.
    const covered = await copyThatEnds(pool, [runA], async () => {
      const leased = await prepareLeasedContentEncryptionForRun(pool, runA);
      return withRunContentLease(pool, [runA], async () => {
        await leased.assertLive();
        return "SERVED";
      });
    });
    expect(await covered.end()).toBe("SERVED");
    const uncovered = await copyThatEnds(pool, [runA, runB], async () => {
      const leased = await prepareLeasedContentEncryptionForRun(pool, runB);
      return withRunContentLease(pool, [runA], async () => {
        await leased.assertLive();
        return "SERVED";
      });
    });
    const started = Date.now();
    await expect(uncovered.end()).rejects.toThrowError(expect.objectContaining({ code: "CONTENT_LEASE_TURN_UNAVAILABLE" }));
    expect(Date.now() - started).toBeLessThan(500);
    // Its turn was given back.
    expect(await aLateWriteGetsATurn(pool, runA)).toBe(true);
  });

  it("work a turn's work left running, which asks after the turn was given back, waits for a turn of its own; the holder itself still fails at once", async () => {
    // One turn, and a long wait for it.
    const { pool } = standInPool(8, 2_000);
    const runA = randomUUID();
    const runB = randomUUID();
    const turnGivenBack = deferred();
    let leftRunning: Promise<string> | undefined;
    const copy = await copyThatEnds(pool, [runA, runB], async () => {
      const leased = await prepareLeasedContentEncryptionForRun(pool, runB);
      return withRunContentLease(pool, [runA], async () => {
        // Started inside the turn and not awaited: it asks for late work once the turn has been given back.
        leftRunning = (async () => {
          await turnGivenBack.promise;
          return withRunContentLease(pool, [runA], async () => "LANDED");
        })();
        leftRunning.catch(() => undefined);
        // The holder, still inside its turn, never queues for a second one.
        return leased.assertLive().then(() => "SERVED", (error: unknown) => String((error as { code?: unknown }).code));
      });
    });
    const started = Date.now();
    expect(await copy.end()).toBe("CONTENT_LEASE_TURN_UNAVAILABLE");
    expect(Date.now() - started).toBeLessThan(500);
    turnGivenBack.resolve();
    expect(await leftRunning).toBe("LANDED");
  });

  it("a turn is given back however its work ends: the work throws, the connection cannot be had, the lease's release throws", async () => {
    // One turn, and a short wait for it: a turn that leaked would make the next late write fail after 300 ms.
    const { pool, faults } = standInPool(8, 300);
    const runId = randomUUID();
    const throwing = await copyThatEnds(pool, [runId], () => withRunContentLease(pool, [runId], async () => {
      throw new Error("the receipt's write failed");
    }));
    await expect(throwing.end()).rejects.toThrow("the receipt's write failed");
    expect(await aLateWriteGetsATurn(pool, runId)).toBe(true);
    const noConnection = await copyThatEnds(pool, [runId], () => withRunContentLease(pool, [runId], async () => true));
    faults.connect = true;
    await expect(noConnection.end()).rejects.toThrow("timeout exceeded when trying to connect");
    expect(await aLateWriteGetsATurn(pool, runId)).toBe(true);
    const brokenRelease = await copyThatEnds(pool, [runId], () => withRunContentLease(pool, [runId], async () => true));
    faults.unlock = true;
    await expect(brokenRelease.end()).rejects.toThrow("the connection broke while the lease was given back");
    expect(await aLateWriteGetsATurn(pool, runId)).toBe(true);
    // And the short check of a given-back lease: its turn too comes back after the check fails.
    const failingCheck = await copyThatEnds(pool, [runId], async () => {
      const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
      faults.connect = true;
      await leased.assertLive();
    });
    await expect(failingCheck.end()).rejects.toThrow("timeout exceeded when trying to connect");
    expect(await aLateWriteGetsATurn(pool, runId)).toBe(true);
  });

  it("a healthy copy never takes or waits for a turn, even while every turn is held", async () => {
    const { pool } = standInPool(8, 2_000);
    const stuckRun = randomUUID();
    const stuck = await stuckLateWriters(pool, stuckRun, 1);
    const lines: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => { lines.push(args.map(String).join(" ")); });
    const runId = randomUUID();
    const started = Date.now();
    const answer = await withRunContentLease(pool, [runId], async () => {
      await withRunContentLease(pool, [runId], async () => undefined);
      const leased = await prepareLeasedContentEncryptionForRun(pool, runId);
      await leased.assertLive();
      await leased.close();
      await withWriteTransaction(pool, async () => {
        const inside = await prepareLeasedContentEncryptionForRun(pool, runId);
        await inside.assertLive();
        await inside.close();
      });
      return "DONE";
    });
    expect(answer).toBe("DONE");
    expect(Date.now() - started).toBeLessThan(500);
    expect(lines).toEqual([]);
    await stuck.letGo();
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
