import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  API_DATABASE_POOLS,
  LEASE_LOCK_WAITS,
  RUNNER_DATABASE_POOLS,
  RUNNER_CAPACITY,
  SUPPORT_CONTROL_PLANE_POOL,
  type DatabasePoolBudget
} from "../../packages/db/src/pool-budget.js";

/**
 * Pre-launch connection budget (2026-10-10). The owner asked "when will we have
 * a database connection problem?". Measured on the preview server: Postgres
 * allows 200 connections, 3 of them kept for the superuser; Hatchet's role may
 * hold 50. The API opened eleven pools, nine of them at node-postgres's default
 * of 10 with no limit on the wait — about 104 connections — and the runner one
 * pool of 10 while accepting up to 100 debates at once, each holding 2.
 *
 * Owner rulings the same day: size for ONE API process (the server runs exactly
 * one, deploy/vps/README.md "Exactly one API unit"), and let the runner run at
 * most 8 debates at once (16 since the site has sixteen places). The plan and the arithmetic in words:
 * docs/operations/2026-10-10-database-connection-budget.md.
 */

const API_MAIN = "apps/api/src/main.ts";
const RUNNER_MAIN = "apps/runner/src/main.ts";

// The server's limit as provisioned by deploy/postgres: 500 since the site has 16 places (320 for the side-by-side
// transition before that, 200 at first). A raise takes effect only at a Postgres restart.
const POSTGRES_MAX_CONNECTIONS = 500;
const SUPERUSER_RESERVED = 3; // PostgreSQL's default; backups (pg_dump as postgres) use these
const HATCHET_ROLE_LIMIT = 50; // deploy/postgres/bootstrap.sql: debateai_prod_hatchet CONNECTION LIMIT 50
const MIGRATOR_ROLE_LIMIT = 3; // deploy/postgres/bootstrap.sql: debateai_prod_migrator CONNECTION LIMIT 3
const OPERATOR_COMMANDS = 10; // billing, support and owner commands, run by hand, one at a time
// Left free on top of every ceiling: a guarded query that is cancelled opens a
// short extra connection outside its pool (packages/db/src/private-stream.ts),
// and the owner needs room to log in during an incident. 25 until 2026-10-12;
// parallel AI calls (spec 2026-10-12-parallel-calls-design.md §3.6) gave the
// runner 14 more (20 -> 34), and the data export worker (mission data-export
// S01) took 1 on the API, which left 21. Side by side (spec §9) two live releases each run one API and one runner:
// 2 × (79 + 34) = 226 at most. With Hatchet, the migrator and the operator's commands that was 289 of the 317 the server
// allows (320 less the superuser's 3), so 28 stayed free. The release watcher's own pool (final fix wave P1: 1 per API,
// so a burst of page reads on the runtime pool can never make /readyz DATABASE_UNREACHABLE) makes it 2 × (80 + 34) = 228
// and 291, so 26 stay free. Row-level security S01 (DECISIONS D50): the API's two system pools (api-system 6,
// api-authorization-system 2; every statement outside a request runs on them) and the support relay lease pool's removal
// (synthesis-flag S05, 18) make one API 70 and two releases 2 × (70 + 34) = 208, 271 in all, so 46 stayed free. The security
// review's 0171 runs each paid call's record of the site's day and the room's count of the site's holds on api-system inside
// requests too (X30 to X33, X23), so api-system is 8, and a passkey's sign-in, a recovery's proof and the recovery mail's lease,
// held through its send, on api-authorization-system (X36), so that is 4: one API 74, two releases 2 × (74 + 34) = 216, 279 in
// all, so 38 stayed free of 320. Sixteen places make the runner 58 and two releases 2 × (74 + 58) = 264, 327 in all; of
// the 497 the server now allows (500 less the superuser's 3), 170 stay free: the same 38 as before, and 132 that more
// places may take later without a further Postgres restart (6 for each place: 3 in each of two releases).
const SPARE = 170;
const SPARE_KEPT_FREE = 38;
// Two releases live at once during the side-by-side transition (spec §9): the old one keeps its drained debates while
// the new one takes new work, and each release has its own API and its own runner.
const LIVE_RELEASES = 2;

function poolCalls(source: string): readonly string[] {
  return [...source.matchAll(/createPool\([^)]*\)/gu)].map((match) => match[0]);
}

function budgetKeys(source: string, table: "API_DATABASE_POOLS" | "RUNNER_DATABASE_POOLS"): readonly string[] {
  const calls = poolCalls(source);
  const pattern = new RegExp(`^createPool\\(environment\\.[A-Z_]+!?, ${table}\\.([A-Za-z]+)\\)`, "u");
  return calls.map((call) => {
    const key = pattern.exec(call)?.[1];
    if (key === undefined) throw new TypeError(`POOL_WITHOUT_BUDGET: ${call}`);
    return key;
  });
}

function rows(table: Readonly<Record<string, DatabasePoolBudget>>): readonly DatabasePoolBudget[] {
  return Object.values(table);
}

function sum(table: Readonly<Record<string, DatabasePoolBudget>>, except: readonly string[] = []): number {
  return Object.entries(table)
    .filter(([key]) => !except.includes(key))
    .reduce((total, [, row]) => total + row.max, 0);
}

describe("every always-on pool has a size and a bounded wait", () => {
  it("opens every API pool from the budget table, each row exactly once", async () => {
    const keys = budgetKeys(await readFile(API_MAIN, "utf8"), "API_DATABASE_POOLS");
    // Sanity: the sweep found the pools, or this row could never fail.
    expect(keys.length).toBeGreaterThanOrEqual(10);
    expect([...keys].sort()).toEqual(Object.keys(API_DATABASE_POOLS).sort());
  });

  it("opens the runner's pool from the budget table", async () => {
    const keys = budgetKeys(await readFile(RUNNER_MAIN, "utf8"), "RUNNER_DATABASE_POOLS");
    expect([...keys].sort()).toEqual(Object.keys(RUNNER_DATABASE_POOLS).sort());
  });

  it("builds the support settings pool from its budget row", async () => {
    const database = await readFile("packages/db/src/index.ts", "utf8");
    const start = database.indexOf("export function createSupportControlPlanePool(");
    const body = database.slice(start, database.indexOf("\n}\n", start));
    expect(start).toBeGreaterThan(-1);
    expect(body).toContain("max: SUPPORT_CONTROL_PLANE_POOL.max");
    expect(body).toContain("connectionTimeoutMillis: SUPPORT_CONTROL_PLANE_POOL.connectionTimeoutMillis");
    expect(body).toContain("application_name: SUPPORT_CONTROL_PLANE_POOL.name");
  });

  it("gives every row a whole-number size, a wait of a few seconds and a unique name", () => {
    const all = [...rows(API_DATABASE_POOLS), ...rows(RUNNER_DATABASE_POOLS)];
    for (const row of all) {
      expect(Number.isSafeInteger(row.max) && row.max >= 1 && row.max <= 100, row.name).toBe(true);
      expect(Number.isSafeInteger(row.connectionTimeoutMillis), row.name).toBe(true);
      expect(row.connectionTimeoutMillis, row.name).toBeGreaterThanOrEqual(1_000);
      expect(row.connectionTimeoutMillis, row.name).toBeLessThanOrEqual(15_000);
      expect(row.name).toMatch(/^(?:api|runner):[a-z-]+$/u);
    }
    const names = [...all.map((row) => row.name), SUPPORT_CONTROL_PLANE_POOL.name];
    expect(new Set(names).size).toBe(names.length);
  });

  it("bounds every lease lock wait below the waits of the pools that host leases", () => {
    // Security fixes run 3, K10 (NV-21): a shared (reader) publication lease backs off with its connection returned for
    // at most sharedMs; an exclusive one (key destruction, account erasure) waits under lock_timeout exclusiveMs.
    for (const host of [API_DATABASE_POOLS.runtime, API_DATABASE_POOLS.publicationCleanup, API_DATABASE_POOLS.erasure]) {
      expect(LEASE_LOCK_WAITS.exclusiveMs, host.name).toBeLessThan(host.connectionTimeoutMillis);
    }
    expect(LEASE_LOCK_WAITS.exclusiveMs).toBeGreaterThan(0);
    expect(LEASE_LOCK_WAITS.exclusiveMs).toBeLessThanOrEqual(LEASE_LOCK_WAITS.sharedMs);
    expect(LEASE_LOCK_WAITS.sharedMs).toBeLessThan(5_000);
  });
});

describe("no pool is smaller than what one of its flows holds at once", () => {
  it("keeps every API pool at or above its measured floor", async () => {
    // Each floor is "flows that may overlap × connections one flow holds at
    // once + 1 free", from the 2026-10-10 audit (the plan document, table 2).
    const floors: Readonly<Record<keyof typeof API_DATABASE_POOLS, number>> = {
      // A content lease holds one connection and its body's queries run on it
      // (packages/db/src/index.ts routeLeaseBodyQueries, NV-31); a write
      // transaction inside a lease takes a second: 8 overlapping leased writes.
      runtime: 8 * 2 + 1,
      // Every signed-in request and a check every 250 ms per open debate page
      // (apps/api/src/staff/access.ts). The recovery mail's lease, which holds
      // one across a send of up to 5 s, is api:authorization-system's since
      // 0171 (X36, below).
      authorization: 8,
      // The 30 s timer runs both cleanups at once, each a lease plus a query
      // (on the lease's connection when routed, NV-31; the floor keeps the unrouted case).
      publicationCleanup: 2 * 2,
      contentProvision: 1,
      serverAskAdmission: 2,
      legacyAskAdmission: 2,
      // One decision holds the day lock; the others wait on this pool, never on
      // the pool that decision needs (packages/budget/src/spend-lock.ts).
      roomDecision: 4,
      // The erasure timer holds the notice lease plus one more; one delete runs one statement and never waits (NV-30).
      erasure: 2 + 1,
      evaluatorDevMenu: 1,
      // No support flow holds two connections: an incident answer is one statement (apps/api/src/support/incidents.ts),
      // and a help chat save since 0252 is its look-up and then its save, one after the other (packages/db/src/help-chat.ts).
      // Two overlapping ones, plus the erasure timer's support shred and its readback, one connection at a time (C-1),
      // plus the daily deletion of conversations past their 12 months, call by call, plus 1 free.
      support: 2 * 1 + 1 + 1 + 1,
      // One export build at a time (single-flight timer) on one connection (V-43): its lease renewal queues behind its snapshot read.
      dataExport: 1,
      // The release watcher's reads chain (one at a time, never overlapping; apps/api/src/release-state.ts).
      releaseWatch: 1,
      // Row-level security S01 (DECISIONS D50): no flow audit exists for api-system yet, so its floor is its size.
      system: 8,
      // The security review's 0171 (X36) runs inside requests on this login what hands out a sign-in's secret: one for the
      // consumer security notice loop's lease held across a send (packages/db/src/consumer-security-mail.ts), one for a
      // recovery mail's lease held across a send of up to 5 s (packages/db/src/consumer-recovery.ts withDeliveryLease), one
      // for a passkey's credential read and sign-in and a recovery's proof read and proof, plus 1 free.
      authorizationSystem: 1 + 1 + 1 + 1
    };
    for (const [key, floor] of Object.entries(floors)) {
      expect(API_DATABASE_POOLS[key as keyof typeof API_DATABASE_POOLS].max, key).toBeGreaterThanOrEqual(floor);
    }
  });

  it("routes lease-body queries on the API's runtime and publication-cleanup pools, never the runner's", async () => {
    // Security fixes run 3, K10 (NV-31): a leased read's queries run on its lease's connection
    // (packages/db/src/index.ts routeLeaseBodyQueries). The runner's debates write side by side by design.
    const api = await readFile(API_MAIN, "utf8");
    const runtime = "const pool = boot.hold(createPool(environment.DATABASE_URL, API_DATABASE_POOLS.runtime));";
    expect(api).toContain(runtime);
    expect(api.indexOf("routeLeaseBodyQueries(pool);")).toBeGreaterThan(api.indexOf(runtime));
    expect(api).toContain("if (publicationCleanupPool !== pool) routeLeaseBodyQueries(publicationCleanupPool);");
    expect(await readFile(RUNNER_MAIN, "utf8")).not.toContain("routeLeaseBodyQueries");
  });

  it("lets the export's lease renewal wait out its snapshot read on one connection", () => {
    // V-43: one connection. The worker renews its 45 s lease every 15 s; on one connection that renewal queues behind
    // the snapshot read and must wait the full 15 s, so a read of up to ~30 s keeps its lease (measured, ARCH-FIX r17).
    expect(API_DATABASE_POOLS.dataExport.max).toBe(1);
    expect(API_DATABASE_POOLS.dataExport.connectionTimeoutMillis).toBe(15_000);
  });

  it("gives the release watcher a pool of its own: one connection, a one-second wait (final fix wave P1)", () => {
    // Side-by-side spec §6: /readyz is DATABASE_UNREACHABLE when the watcher's last read is older than 5 s. On the shared
    // runtime pool (20 connections, a 5 s wait) a burst of page reads could starve those reads and Caddy would mark the
    // only front pair down. Its own pool of one never waits behind page reads; its reads chain, so one is enough, and a
    // read that cannot get it within 1 s fails at once and the next poll tries again.
    expect(API_DATABASE_POOLS.releaseWatch).toEqual({ name: "api:release-watch", max: 1, connectionTimeoutMillis: 1_000 });
  });

  it("caps the runner's debates so each one has its three connections, and claim renewal its own two", async () => {
    // A running debate holds its content lease for the whole debate and takes
    // a second connection for its spend and memory reads
    // (apps/runner/src/index.ts withDisclosureContentLease); with its AI calls
    // in flight at once (spec 2026-10-12-parallel-calls-design.md §3.6) their
    // ledger and spend writes overlap, so a third. 8 more serve the claim, the
    // start-up reconciliation, the story writer and bursts.
    expect(RUNNER_CAPACITY.concurrentRuns).toBe(16);
    expect(RUNNER_DATABASE_POOLS.runtime.max).toBe(RUNNER_CAPACITY.concurrentRuns * 3 + 8);
    expect(RUNNER_DATABASE_POOLS.runtime.max).toBe(56);
    // Claim renewal never waits behind a burst of a debate's writes: its own pool.
    expect(RUNNER_DATABASE_POOLS.keepAlive.max).toBe(2);
    expect(RUNNER_DATABASE_POOLS.keepAlive.name).toBe("runner:keep-alive");
    const runner = await readFile(RUNNER_MAIN, "utf8");
    // Without slots the job system hands one runner up to 100 debates at once
    // (@hatchet-dev/typescript-sdk DEFAULT_DEFAULT_SLOTS).
    expect(runner).toContain(
      "hatchet.worker(environment.HATCHET_WORKER_NAME, { slots: RUNNER_CAPACITY.concurrentRuns, handleKill: false })"
    );
  });

  it("lets a debate wait for a free place longer than the job system's 5 minutes", async () => {
    const runner = await readFile("apps/runner/src/index.ts", "utf8");
    const start = runner.indexOf("export function declareHatchetWalkingSkeletonTask(");
    const declaration = runner.slice(start, runner.indexOf("fn: async (", start));
    expect(start).toBeGreaterThan(-1);
    expect(declaration).toContain("scheduleTimeout: RUNNER_QUEUE_WAIT_LIMIT,");
    expect(runner).toContain('export const RUNNER_QUEUE_WAIT_LIMIT = "30m" as const;');
  });
});

describe("the whole server stays under Postgres's limit", () => {
  it("never lets the evaluator dev menu's pool exist outside development", async () => {
    const environment = await readFile("packages/register/src/runtime-environment.ts", "utf8");
    expect(environment).toContain(
      'if (environment.EVALUATOR_DEV_MENU_ENABLED === "true" && environment.NODE_ENV !== "development") {'
    );
  });

  it("fits two live releases, Hatchet, the migrator and the operator with room to spare", () => {
    const api = sum(API_DATABASE_POOLS, ["evaluatorDevMenu"]) + SUPPORT_CONTROL_PLANE_POOL.max;
    const runner = sum(RUNNER_DATABASE_POOLS);
    expect(api).toBeLessThanOrEqual(74);
    expect(runner).toBe(58);
    const ceiling = LIVE_RELEASES * (api + runner) + HATCHET_ROLE_LIMIT + MIGRATOR_ROLE_LIMIT + OPERATOR_COMMANDS;
    expect(ceiling + SPARE).toBeLessThanOrEqual(POSTGRES_MAX_CONNECTIONS - SUPERUSER_RESERVED);
  });

  it("S2.6-a one API holds at most 74 connections and two releases 327 of 497", () => {
    const api = sum(API_DATABASE_POOLS, ["evaluatorDevMenu"]) + SUPPORT_CONTROL_PLANE_POOL.max;
    expect(api).toBe(74);
    expect(API_DATABASE_POOLS.system).toEqual({ name: "api:system", max: 8, connectionTimeoutMillis: 5_000 });
    expect(API_DATABASE_POOLS.authorizationSystem)
      .toEqual({ name: "api:authorization-system", max: 4, connectionTimeoutMillis: 5_000 });
    const ceiling = LIVE_RELEASES * (api + sum(RUNNER_DATABASE_POOLS))
      + HATCHET_ROLE_LIMIT + MIGRATOR_ROLE_LIMIT + OPERATOR_COMMANDS;
    expect(ceiling).toBe(327);
    expect(ceiling + SPARE).toBe(POSTGRES_MAX_CONNECTIONS - SUPERUSER_RESERVED);
  });

  it("keeps 38 connections free at any number of places the limit can carry, and says how many places that is", () => {
    // One more place is 3 connections in each of two releases. The room above the 38 kept free carries 22 more places
    // (38 in all) before the limit must move again.
    const perPlace = LIVE_RELEASES * 3;
    const morePlaces = Math.floor((SPARE - SPARE_KEPT_FREE) / perPlace);
    expect(morePlaces).toBe(22);
    expect(RUNNER_CAPACITY.concurrentRuns + morePlaces).toBe(38);
    expect(SPARE - morePlaces * perPlace).toBeGreaterThanOrEqual(SPARE_KEPT_FREE);
  });

  it("the upload's check asks for the limit and the free connections a release with these pools needs", async () => {
    // deploy/preview-lifecycle/v1/release-check.mjs (CONNECTIONS): a second release starts beside the first only on a
    // server that allows this budget's limit and has room for one more API and runner.
    const check = await readFile("deploy/preview-lifecycle/v1/release-check.mjs", "utf8");
    const match = /export const MIN_MAX_CONNECTIONS = (\d+), MIN_FREE_CONNECTIONS = (\d+);/u.exec(check);
    expect(match).not.toBeNull();
    const oneRelease = sum(API_DATABASE_POOLS, ["evaluatorDevMenu"]) + SUPPORT_CONTROL_PLANE_POOL.max + sum(RUNNER_DATABASE_POOLS);
    expect(oneRelease).toBe(132);
    expect(Number(match![1])).toBe(POSTGRES_MAX_CONNECTIONS);
    expect(Number(match![2])).toBeGreaterThanOrEqual(oneRelease);
  });

  it("the server config allows the budget", async () => {
    // The limit the budget is checked against must be the one the server's config file sets, and the file sets it once.
    const conf = await readFile("deploy/postgres/postgresql.hardening.conf", "utf8");
    expect(conf).toMatch(new RegExp(`^max_connections = ${POSTGRES_MAX_CONNECTIONS}$`, "mu"));
    expect(conf.match(/^max_connections = /gmu)).toHaveLength(1);
  });
});
