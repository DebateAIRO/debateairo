import type { Pool } from "pg";

/**
 * A background pass that one server at a time makes for the whole site: `pass` runs while this process holds the session advisory lock on
 * `key`, and null is the answer when another holds it (nothing waits for its turn). The lock is of one pinned connection, so it goes with
 * a server that dies. When that connection breaks in the middle another server may take the lock: `mine` is then false, and the pass has to
 * stop. The lock is released before the connection goes back to its pool; one that cannot confirm it is closed instead.
 */
export async function onePassAtATime<T>(pool: Pool, key: string, pass: (mine: () => boolean) => Promise<T>): Promise<T | null> {
  const client = await pool.connect();
  let broken: Error | undefined;
  const breaks = (error?: Error): void => { broken ??= error ?? new Error("ONE_PASS_CONNECTION_ENDED"); };
  const asked = async (sql: string): Promise<boolean> => {
    try {
      return (await client.query<{ yes: boolean }>(sql, [key])).rows[0]?.yes === true;
    } catch (error) {
      breaks(error instanceof Error ? error : undefined);
      throw error;
    }
  };
  client.on("error", breaks);
  client.on("end", breaks);
  try {
    if (!await asked("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS yes")) return null;
    try {
      return await pass(() => broken === undefined);
    } finally {
      if (broken === undefined && !await asked("SELECT pg_advisory_unlock(hashtextextended($1,0)) AS yes").catch(() => false)) {
        breaks(new Error("ONE_PASS_UNLOCK_FAILED"));
      }
    }
  } finally {
    client.removeListener("error", breaks);
    client.removeListener("end", breaks);
    client.release(broken);
  }
}
