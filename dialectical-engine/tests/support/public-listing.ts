import { readFile } from "node:fs/promises";
import type { Pool } from "pg";

/**
 * 0232's fill statements, read from the step's own file: they rebuild serve.public_listing and its count from the visibility
 * events. A test that writes visibility events with `session_replication_role = 'replica'` (which switches every ordinary
 * trigger off, 0232's included) calls this after its seed, so the public list sees what it seeded. The product never writes
 * in replica mode.
 */
export async function refreshPublicListing(pool: Pick<Pool, "query">): Promise<void> {
  const sql = await readFile(new URL("../../migrations/0232_public_listing.sql", import.meta.url), "utf8");
  const start = sql.indexOf("DELETE FROM serve.public_listing_change;");
  const end = sql.indexOf("-- The public list's read (site X10)");
  if (start < 0 || end < start) throw new Error("PUBLIC_LISTING_FILL_NOT_FOUND");
  await pool.query(`BEGIN;\n${sql.slice(start, end)}\nCOMMIT;`);
}
