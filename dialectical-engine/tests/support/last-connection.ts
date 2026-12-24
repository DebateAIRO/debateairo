import type { Pool } from "pg";

/**
 * A pool that ends says so before its connections have closed. A test's own pool has nobody who hears a connection's error, so one that is
 * still open when the test's database stops is an error of the whole file, although every test passed. Told of a pool before its first use,
 * the answer waits, once the pool has ended, until its last connection is closed.
 */
export function lastConnectionOf(pool: Pool): () => Promise<void> {
  let open = 0;
  let told = (): void => undefined;
  pool.on("connect", () => { open += 1; });
  pool.on("remove", () => { open -= 1; if (open <= 0) told(); });
  return () => open <= 0 ? Promise.resolve() : new Promise((resolve) => { told = resolve; });
}
