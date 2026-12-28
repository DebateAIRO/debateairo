import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPool, type Pool } from "@debateai/db";
import { onePassAtATime } from "../../packages/db/src/one-pass.js";
import { programClaimOn } from "../../apps/runner/src/program-claim.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/**
 * A runner program's claims in real PostgreSQL: all of them on one connection, kept apart inside the program as between two, gone at once
 * and for every holder when that connection breaks, and the same locks as a program that takes a connection for each claim.
 */
let database: TestDatabase;
/** One program, and a second one beside it. */
let one: Pool;
let other: Pool;

beforeAll(async () => {
  database = await startTestDatabase();
}, 300_000);
afterAll(async () => { await database?.stop(); });
beforeEach(() => {
  one = createPool(database.connectionString, { max: 5 });
  other = createPool(database.connectionString, { max: 5 });
  return async () => { await Promise.all([one.end(), other.end()]); };
});

const keyOf = (what: string): string => `debateai:swept-dig:v1:${what}`;
const inUse = (pool: Pool): number => pool.totalCount - pool.idleCount;
/** The connections that hold the claim on `what`; a lock taken twice on one connection is one row here. */
const holders = async (what: string): Promise<readonly number[]> => (await database.pool.query<{ pid: number }>(`SELECT pid FROM pg_locks
  WHERE locktype = 'advisory' AND granted AND objsubid = 1 AND (classid::bigint << 32 | objid::bigint) = hashtextextended($1,0)`, [keyOf(what)])).rows.map((row) => row.pid);
const until = async (told: () => boolean | Promise<boolean>): Promise<void> => {
  for (let tries = 0; tries < 200 && !await told(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 25));
  expect(await told()).toBe(true);
};

/** Work that holds its claim until it is told to end; `had`: what the claim gave it at the end. */
function held(claim: ReturnType<typeof programClaimOn>, what: string) {
  let end!: () => void;
  const ends = new Promise<void>((resolve) => { end = resolve; });
  let began!: () => void;
  const begun = new Promise<void>((resolve) => { began = resolve; });
  const state: { mine: () => boolean } = { mine: () => false };
  const had = claim(what, async (mine) => {
    state.mine = mine;
    began();
    await ends;
    return mine() ? "mine to the end" : "lost";
  });
  return { begun, end, had, mine: () => state.mine() };
}

describe("a runner program's claims on one connection", () => {
  it("inside one program the sweep and a dig's own copy never both get the same dig, and each claim is given back once", async () => {
    const [sweep, ownCopy] = [programClaimOn(one), programClaimOn(one, undefined, "GO_ON")];
    // Another dig's claim keeps the connection open from the first round to the last.
    const beside = held(sweep, "another dig");
    await beside.begun;
    for (const [first, second] of [[sweep, ownCopy], [ownCopy, sweep], [ownCopy, ownCopy]] as const) {
      const at = held(first, "a dig");
      await at.begun;
      expect(await second("A DIG", async () => "both")).toBeNull();
      expect(await holders("a dig")).toHaveLength(1);
      at.end();
      expect(await at.had).toBe("mine to the end");
      // One lock, one unlock: nothing is left on the connection, though it stays open, and the other program can take the dig.
      expect(await holders("a dig")).toEqual([]);
      expect(await programClaimOn(other)("a dig", async () => "worked")).toBe("worked");
    }
    // Two that ask at the very same moment.
    expect((await Promise.all([sweep("a dig", async () => "worked"), ownCopy("a dig", async () => "worked")])).filter((had) => had !== null)).toEqual(["worked"]);
    await expect(sweep("a dig", async () => { throw new Error("made up"); })).rejects.toThrow("made up");
    expect(await ownCopy("a dig", async () => "worked")).toBe("worked");
    beside.end();
    await beside.had;
    expect([inUse(one), await holders("another dig")]).toEqual([0, []]);
  });

  it("twenty claims at once cost one connection, none is held between claims, and none waits behind another's work", async () => {
    const claim = programClaimOn(one);
    const works = Array.from({ length: 20 }, (_, at) => held(claim, `dig ${String(at)}`));
    await Promise.all(works.map((work) => work.begun));
    expect([one.totalCount, inUse(one)]).toEqual([1, 1]);
    // While the twenty work: a claim, its work and its end take no longer than their own two statements.
    expect(await claim("a short one", async () => "worked")).toBe("worked");
    works[7]!.end();
    expect(await works[7]!.had).toBe("mine to the end");
    expect(await programClaimOn(other)("dig 7", async () => "worked")).toBe("worked");
    expect(await programClaimOn(other)("dig 8", async () => "worked")).toBeNull();
    for (const work of works) work.end();
    await Promise.all(works.map((work) => work.had));
    expect(inUse(one)).toBe(0);
  });

  it("the connection breaks under three claims: each holder knows it, the other program takes all three, and later claims stand on a new one", async () => {
    const claim = programClaimOn(one, undefined, "GO_ON");
    const works = ["dig a", "dig b", "dig c"].map((what) => held(claim, what));
    await Promise.all(works.map((work) => work.begun));
    const pids = [...new Set((await Promise.all(["dig a", "dig b", "dig c"].map(holders))).flat())];
    expect(pids).toHaveLength(1);
    await database.pool.query("SELECT pg_terminate_backend($1)", [pids[0]]);
    await until(() => works.every((work) => !work.mine()));
    await until(async () => (await Promise.all(["dig a", "dig b", "dig c"].map(holders))).flat().length === 0);
    // The broken connection's place in the pool is free at once, not when the last of the three ends.
    await until(() => inUse(one) === 0);
    // Inside the program the three are still at work, so none of its own gets them; the other program does.
    expect(await claim("dig a", async () => "both")).toBeNull();
    const taken = ["dig a", "dig b", "dig c"].map((what) => held(programClaimOn(other), what));
    await Promise.all(taken.map((work) => work.begun));
    // A later claim stands, and those of before stay lost though the program has a connection again.
    const later = held(claim, "dig d");
    await later.begun;
    expect([later.mine(), ...works.map((work) => work.mine())]).toEqual([true, false, false, false]);
    for (const work of works) work.end();
    expect(await Promise.all(works.map((work) => work.had))).toEqual(["lost", "lost", "lost"]);
    // Their end gives back nothing of the new connection's.
    expect([later.mine(), await holders("dig d")]).toEqual([true, [expect.any(Number)]]);
    expect(await claim("dig a", async () => "both")).toBeNull();
    for (const work of [...taken, later]) work.end();
    expect(await Promise.all([...taken, later].map((work) => work.had))).toEqual(Array.from({ length: 4 }, () => "mine to the end"));
    expect(await claim("dig a", async () => "worked")).toBe("worked");
    expect([inUse(one), (await one.query("SELECT 1 AS yes")).rows]).toEqual([0, [{ yes: 1 }]]);
  });

  it("a program with a connection for each claim and one with all on one exclude each other, both ways", async () => {
    const separate = <T>(what: string, work: () => Promise<T>) => onePassAtATime(other, keyOf(what), work);
    const shared = programClaimOn(one);
    expect(await shared("a dig", () => separate("a dig", async () => "both"))).toBeNull();
    expect(await separate("a dig", () => shared("a dig", async () => "both"))).toBeNull();
    expect(await shared("a dig", () => separate("another dig", async () => "worked"))).toBe("worked");
    expect([await separate("a dig", async () => "worked"), await shared("a dig", async () => "worked")]).toEqual(["worked", "worked"]);
  });

  it("no connection is free to open one: a sweep leaves the dig, its own copy goes on; once one is open, a full pool keeps no claim from it", async () => {
    const small = createPool(database.connectionString, { max: 2 });
    try {
      const [sweep, ownCopy] = [programClaimOn(small), programClaimOn(small, undefined, "GO_ON")];
      const busy = await Promise.all([small.connect(), small.connect()]);
      expect(await sweep("a dig", async () => "worked")).toBeNull();
      // Without a claim it is still kept from the program's own sweep.
      expect(await ownCopy("a dig", async () => await sweep("a dig", async () => "both") ?? "alone")).toBe("alone");
      expect(small.waitingCount).toBe(0);
      busy[0]!.release();
      const open = held(sweep, "a dig");
      await open.begun;
      expect([small.idleCount, small.totalCount]).toEqual([0, 2]);
      expect(await sweep("another dig", async () => await programClaimOn(other)("another dig", async () => "both") ?? "claimed")).toBe("claimed");
      open.end();
      await open.had;
      busy[1]!.release();
    } finally {
      await small.end();
    }
  });

  it("a connection is free, though another caller takes one at the same moment: the claim is asked for", async () => {
    const small = createPool(database.connectionString, { max: 2 });
    try {
      await small.query("SELECT 1");
      expect([small.idleCount, small.totalCount]).toEqual([1, 1]);
      const [, had] = await Promise.all([small.query("SELECT 1"),
        programClaimOn(small, undefined, "GO_ON")("a dig", async () => await programClaimOn(other)("a dig", async () => "both") ?? "claimed")]);
      expect(had).toBe("claimed");
    } finally {
      await small.end();
    }
  });

  it("a connection that does not answer counts as broken: a dig's own copy goes on without a claim after ten seconds at most", async () => {
    const logged: string[] = [];
    const connect = one.connect.bind(one) as () => Promise<{ query: (config: object) => Promise<unknown> }>;
    Object.defineProperty(one, "connect", { configurable: true, value: async () => {
      const client = await connect();
      const query = client.query.bind(client);
      client.query = (config) => query({ ...config, text: "SELECT pg_sleep(60) IS NULL OR $1::text IS NULL AS yes" });
      return client;
    } });
    const started = Date.now();
    expect(await programClaimOn(one, (event) => { logged.push(event); }, "GO_ON")("a dig", async (mine) => mine())).toBe(true);
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(logged).toEqual(["DIG_CLAIM_NOT_ASKED"]);
    Reflect.deleteProperty(one, "connect");
    Object.defineProperty(one, "connect", { configurable: true, value: connect });
    expect([inUse(one), await programClaimOn(one)("a dig", async (mine) => mine())]).toEqual([0, true]);
  }, 30_000);
});
