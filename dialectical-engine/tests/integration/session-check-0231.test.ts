import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '@debateai/db';
import { createEmailBlindIndex, hashToken } from '@debateai/crypto';
import { startTestDatabase, type TestDatabase } from '../support/testDatabase.js';

/**
 * 0231 on real PostgreSQL, on the API's authorization login. A session used within the last minute is answered from its
 * stored row: the same row 0203's v2 answers, with nothing written and no lock taken (another connection holding the
 * account's locks and the session row does not hold it up). A session last used over a minute ago is written as v2 writes
 * it. Every refusal is seen on the very next request, with the last use fresh: a revoked session, one past its idle or
 * absolute end, an account no longer active or held. An unknown token gets nothing.
 */
let db: TestDatabase;
let runtime: pg.Pool;
const blindKey = Buffer.alloc(32, 7);
const V3 = 'identity.authenticate_session_t9_v3';
const V2 = 'identity.authenticate_session_t9_v2';

beforeAll(async () => {
  db = await startTestDatabase();
  await migrate(db.pool);
  await db.pool.query("CREATE ROLE session_check_runtime LOGIN PASSWORD 'session-check-test-only' IN ROLE debateai_authorization_runtime");
  const url = new URL(db.connectionString);
  url.username = 'session_check_runtime';
  url.password = 'session-check-test-only';
  runtime = new pg.Pool({ connectionString: url.toString(), max: 4 });
}, 120000);
afterAll(async () => { await runtime?.end(); await db?.stop(); });

/** An active account with nothing else. */
async function account(): Promise<Readonly<{ userId: string; ownerRef: string }>> {
  const userId = randomUUID(), email = `session-check-${userId}@example.test`;
  const ownerRef = (await db.pool.query(`INSERT INTO identity."user"(user_id,email_blind_index,email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1::uuid,$2,'{}'::jsonb,'fixture-password-hash',$1::text,'active',now()) RETURNING owner_ref`, [userId, createEmailBlindIndex(blindKey, email)])).rows[0].owner_ref as string;
  return { userId, ownerRef };
}

type Ends = Readonly<{ seen?: string; revoked?: boolean; idle?: string; absolute?: string; created?: string }>;
/** A session; its times are database intervals from now. By default made an hour ago and last used 5 seconds ago. */
async function session(userId: string, ends: Ends = {}): Promise<Readonly<{ tokenHash: string; csrfHash: string; sessionId: string }>> {
  const tokenHash = hashToken('session', randomBytes(32).toString('base64url')), csrfHash = hashToken('csrf', randomBytes(32).toString('base64url'));
  const sessionId = randomUUID();
  await db.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at)
    VALUES($1,$2,$3,$4,'{}'::jsonb,clock_timestamp()+$5::interval,clock_timestamp()+$6::interval,clock_timestamp()+$7::interval,clock_timestamp()+$8::interval,clock_timestamp()+$5::interval,
      CASE WHEN $9 THEN clock_timestamp() END)`,
    [sessionId, userId, tokenHash, csrfHash, ends.created ?? '-1 hour', ends.seen ?? '-5 seconds', ends.idle ?? '1 hour', ends.absolute ?? '7 days', ends.revoked === true]);
  return { tokenHash, csrfHash, sessionId };
}

type Row = Readonly<{ xmin: string; last_seen_at: Date; idle_expires_at: Date }>;
const stored = async (sessionId: string): Promise<Row> =>
  (await db.pool.query<Row>('SELECT xmin::text,last_seen_at,idle_expires_at FROM identity.session WHERE session_id=$1', [sessionId])).rows[0]!;

/** One lookup on the authorization login, on its own connection; the idle end it asks for is 14 days ahead. */
async function lookup(fn: string, tokenHash: string, client?: pg.PoolClient): Promise<Array<Record<string, unknown>>> {
  const sql = `SELECT * FROM ${fn}($1,clock_timestamp(),clock_timestamp()+interval '14 days')`;
  return (client === undefined ? await runtime.query(sql, [tokenHash]) : await client.query(sql, [tokenHash])).rows;
}

describe('0231: a session checked without a lock or a write when it was seen within the minute', () => {
  it('answers a session used within the minute with the row v2 answers, and writes nothing', async () => {
    const a = await account(), s = await session(a.userId);
    const before = await stored(s.sessionId);
    const [quick, ...rest] = await lookup(V3, s.tokenHash);
    expect(rest).toEqual([]);
    expect(quick).toEqual({
      session_id: s.sessionId, user_id: a.userId, owner_ref: a.ownerRef, csrf_token_hash: s.csrfHash,
      created_at: expect.any(Date), last_seen_at: before.last_seen_at, idle_expires_at: before.idle_expires_at,
      absolute_expires_at: expect.any(Date), last_mfa_at: expect.any(Date)
    });
    // Nothing written: the same row version, the same last use and idle end.
    expect(await stored(s.sessionId)).toEqual(before);
    // v2 answers the same row but for the two columns it writes.
    const [full] = await lookup(V2, s.tokenHash);
    const { last_seen_at: _seen, idle_expires_at: _idle, ...same } = full!;
    const { last_seen_at: _quickSeen, idle_expires_at: _quickIdle, ...quickSame } = quick!;
    expect(quickSame).toEqual(same);
    expect(await stored(s.sessionId)).not.toEqual(before);
  });

  it('takes no lock: another connection holding the account and the session row does not hold it up, while v2 waits', async () => {
    const a = await account(), s = await session(a.userId);
    const before = await stored(s.sessionId);
    const blocker = await db.pool.connect(), reader = await runtime.connect();
    try {
      await blocker.query('BEGIN');
      // What v2 takes: the account's advisory lock, its address, account and token rows (lock_account_t9_internal), and the session row.
      await blocker.query('SELECT * FROM identity.lock_account_t9_internal($1,true)', [a.userId]);
      await blocker.query('SELECT 1 FROM identity."user" WHERE user_id=$1 FOR UPDATE', [a.userId]);
      await blocker.query('SELECT 1 FROM identity.session WHERE session_id=$1 FOR UPDATE', [s.sessionId]);
      await reader.query("SET lock_timeout='200ms'");
      expect(await lookup(V3, s.tokenHash, reader)).toMatchObject([{ session_id: s.sessionId, owner_ref: a.ownerRef }]);
      // The same wait refuses v2, so the locks above are the ones it would have waited for.
      await expect(lookup(V2, s.tokenHash, reader)).rejects.toMatchObject({ code: '55P03' });
    } finally {
      await blocker.query('ROLLBACK');
      await reader.query('RESET lock_timeout');
      blocker.release(); reader.release();
    }
    expect(await stored(s.sessionId)).toEqual(before);
  });

  it('writes the last use and the idle end as v2 does once the last use is over a minute old, then answers quickly again', async () => {
    const a = await account(), s = await session(a.userId, { seen: '-61 seconds' });
    const before = await stored(s.sessionId);
    const [row] = await lookup(V3, s.tokenHash);
    const after = await stored(s.sessionId);
    expect(after.xmin).not.toBe(before.xmin);
    expect(after.last_seen_at.getTime()).toBeGreaterThan(before.last_seen_at.getTime() + 60_000);
    // The idle end slid from an hour ahead to 14 days ahead, as v2 slides it (capped by the absolute end, 7 days).
    expect(after.idle_expires_at.getTime()).toBeGreaterThan(before.idle_expires_at.getTime() + 86_400_000);
    expect(row).toMatchObject({ session_id: s.sessionId, last_seen_at: after.last_seen_at, idle_expires_at: after.idle_expires_at });
    // Used a moment ago now: the next request is answered from the row as it is.
    expect(await lookup(V3, s.tokenHash)).toMatchObject([{ session_id: s.sessionId, last_seen_at: after.last_seen_at }]);
    expect(await stored(s.sessionId)).toEqual(after);
  });

  it('refuses at once, with the last use fresh, every session v2 refuses, and writes nothing', async () => {
    const live = await account();
    const cases: Array<readonly [string, string, string]> = [];
    const add = async (label: string, userId: string, ends: Ends = {}): Promise<void> => {
      const s = await session(userId, ends); cases.push([label, s.tokenHash, s.sessionId]);
    };
    await add('revoked', live.userId, { revoked: true });
    await add('past its idle end', live.userId, { seen: '-2 seconds', idle: '-1 second' });
    // A row's idle end is never after its absolute end, so a stored absolute end in the past has both behind it.
    await add('past its stored absolute end', live.userId, { seen: '-3 seconds', idle: '-2 seconds', absolute: '-1 second' });
    // The absolute end with the idle end still ahead: 0099's cap, never more than 30 days after it was made.
    await add('past 30 days', live.userId, { created: '-31 days', absolute: '60 days' });
    for (const state of ['pending_verification', 'pending_mfa', 'suspended', 'deleted', 'age_frozen']) {
      const x = await account();
      await add(`of a ${state} account`, x.userId);
      await db.pool.query('UPDATE identity."user" SET state=$2 WHERE user_id=$1', [x.userId, state]);
    }
    const held = await account();
    await add('of a held account', held.userId);
    await db.pool.query('INSERT INTO identity.account_security_hold(user_id,held) VALUES($1,true)', [held.userId]);
    for (const [label, tokenHash, sessionId] of cases) {
      const before = await stored(sessionId);
      expect(await lookup(V3, tokenHash), label).toEqual([]);
      expect(await lookup(V2, tokenHash), label).toEqual([]);
      expect(await stored(sessionId), label).toEqual(before);
    }
    // A hold that was lifted is no hold.
    const lifted = await account(), liftedSession = await session(lifted.userId);
    await db.pool.query('INSERT INTO identity.account_security_hold(user_id,held) VALUES($1,false)', [lifted.userId]);
    expect(await lookup(V3, liftedSession.tokenHash)).toMatchObject([{ session_id: liftedSession.sessionId }]);
    // A session row without a CSRF hash, or an account without its audit token, cannot exist: the database refuses both.
    const s = await session(live.userId);
    await expect(db.pool.query('UPDATE identity.session SET csrf_token_hash=NULL WHERE session_id=$1', [s.sessionId])).rejects.toMatchObject({ code: '23502' });
    await expect(db.pool.query('UPDATE identity."user" SET audit_token=NULL WHERE user_id=$1', [live.userId])).rejects.toMatchObject({ code: '23502' });
    // A token no session has.
    expect(await lookup(V3, hashToken('session', randomBytes(32).toString('base64url')))).toEqual([]);
  });

  it('sees a sign-out, a hold, a suspension and a deletion on the very next request after a quick answer', async () => {
    const changes: Array<readonly [string, (userId: string, sessionId: string) => Promise<unknown>]> = [
      ['signed out', (_userId, sessionId) => db.pool.query('UPDATE identity.session SET revoked_at=clock_timestamp() WHERE session_id=$1', [sessionId])],
      ['held', (userId) => db.pool.query('INSERT INTO identity.account_security_hold(user_id,held) VALUES($1,true)', [userId])],
      ['suspended', (userId) => db.pool.query(`UPDATE identity."user" SET state='suspended' WHERE user_id=$1`, [userId])],
      ['deleted', (userId) => db.pool.query(`UPDATE identity."user" SET state='deleted' WHERE user_id=$1`, [userId])]
    ];
    for (const [label, change] of changes) {
      const a = await account(), s = await session(a.userId);
      expect(await lookup(V3, s.tokenHash), label).toMatchObject([{ session_id: s.sessionId }]);
      await change(a.userId, s.sessionId);
      expect(await lookup(V3, s.tokenHash), label).toEqual([]);
    }
  });

  it('has v2\'s owner, definer settings and volatility, and the API\'s authorization login alone may call it', async () => {
    const facts = (await db.pool.query(`SELECT p.oid::regprocedure::text signature,pg_get_userbyid(p.proowner) owner,p.prosecdef,p.proconfig,p.provolatile,
        (SELECT array_agg(pg_get_userbyid(x.grantee)::text ORDER BY pg_get_userbyid(x.grantee)::text) FROM aclexplode(p.proacl) x WHERE x.grantee<>p.proowner) grantees
      FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`,
    [['identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)', 'identity.authenticate_session_t9_v3(text,timestamptz,timestamptz)']])).rows;
    expect(facts).toHaveLength(2);
    expect(facts[0].owner).toBe(facts[1].owner);
    for (const row of facts) {
      expect(row, row.signature).toMatchObject({ prosecdef: true, proconfig: ['search_path=pg_catalog'], provolatile: 'v', grantees: ['debateai_authorization_runtime'] });
    }
    for (const role of ['debateai_runtime', 'debateai_billing_runtime', 'debateai_erasure_runtime', 'debateai_replay', 'debateai_staff_security_owner']) {
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL ROLE ${role}`);
        await expect(client.query(`SELECT * FROM ${V3}('x',clock_timestamp(),clock_timestamp())`), role).rejects.toMatchObject({ code: '42501' });
      } finally { await client.query('ROLLBACK'); client.release(); }
    }
  });
});
