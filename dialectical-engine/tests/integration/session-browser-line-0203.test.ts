import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, migrate, PostgresSessionRepository, runInRequestScope, setRequestCredential, type Pool } from '@debateai/db';
import { Argon2WorkerPool, createEmailBlindIndex, encrypt, generateDek, generateTotpSecret, hashPassword, hashToken, totpCodeAtStep, type AuditContextHasher } from '@debateai/crypto';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { SessionService } from '../../apps/api/src/sessions.js';
import { createSystemTwin } from '../support/rls-logins.js';
import { startTestDatabase, type TestDatabase } from '../support/testDatabase.js';

/**
 * 0203 on real PostgreSQL, on the API's authorization login. A session made in a browser whose User-Agent line was A is
 * still the person's when the line becomes B (a phone's "Desktop site", a browser update): the request is accepted and the
 * session's idle end slides on, as before. Everything else that ends a session still ends it, with either line: revoked,
 * past its idle end, past its absolute end, an account no longer active. The status page's lookup while an account waits
 * to be deleted accepts B the same way and refuses everything it refused before. The two older lookups are unchanged (the
 * release before calls them during an upload), and the two steps of a sign-in are still tied to one browser line.
 */
let db: TestDatabase, runtime: Pool, runtimeSystem: Pool, scopedRuntime: Pool, argon2: Argon2WorkerPool;
let sessions: SessionService;
const audit = { hashSourceIp: async () => 'ab'.repeat(32), hashUserAgent: async () => 'cd'.repeat(32) } as unknown as AuditContextHasher;
const authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value);
const sessionPolicy = sessionPolicyFromValue(SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);
const blindKey = Buffer.alloc(32, 9);
const deks = new Map<string, Buffer>();
const PASSWORD = 'Browser line fixture password 123!';
let passwordHash: string;
const LINE_A = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36';
const LINE_B = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36';
let sequence = 0;
const sourceOf = (userAgent: string) => ({ ip: '198.51.100.23', userAgent, requestId: randomUUID(), countryCode: 'RO', mailLocale: 'en' });
const A = () => sourceOf(LINE_A), B = () => sourceOf(LINE_B);
const lineHash = (userAgent: string) => sessions.consumerProducer().bindingHash(sourceOf(userAgent));
const inRequest = <T>(token: string, work: () => Promise<T>): Promise<T> => runInRequestScope(() => { setRequestCredential(token); return work(); });
const anonymous = <T>(work: () => Promise<T>): Promise<T> => runInRequestScope(work);
const OLD_SESSION = 'identity.authenticate_session_t9(text,text,timestamptz,timestamptz)';
const OLD_STATUS = 'identity.authenticate_account_erasure_status_session(text,text,timestamptz)';
const NEW_SESSION = 'identity.authenticate_session_t9_v2(text,timestamptz,timestamptz)';
const NEW_STATUS = 'identity.authenticate_account_erasure_status_session_v2(text,timestamptz)';

beforeAll(async () => {
  db = await startTestDatabase();
  await migrate(db.pool);
  await db.pool.query("CREATE ROLE browser_line_runtime LOGIN PASSWORD 'browser-line-test-only' IN ROLE debateai_authorization_runtime");
  const url = new URL(db.connectionString);
  url.username = 'browser_line_runtime';
  url.password = 'browser-line-test-only';
  runtime = createPool(url.toString());
  runtimeSystem = createPool(await createSystemTwin(db, 'browser_line_runtime_system', ['debateai_authorization_runtime']));
  scopedRuntime = createPool(url.toString(), { crossAccount: runtimeSystem });
  argon2 = new Argon2WorkerPool({ workers: 1 });
  await argon2.ready();
  passwordHash = await hashPassword(argon2, PASSWORD, authPolicy.password.argon2id);
  sessions = await SessionService.create({ repository: new PostgresSessionRepository(scopedRuntime, audit), riskSignals: { recordForSession: async () => 'recorded' } as never,
    onRiskSignalFailure: () => undefined, dekStore: { load: async (id: string) => { const dek = deks.get(id); if (dek === undefined) throw new Error('NO_DEK'); return Buffer.from(dek); } } as never,
    argon2, authPolicy, mfaPolicy, sessionPolicy, blindIndexKey: blindKey, dummyPasswordHash: passwordHash });
}, 120000);
afterAll(async () => { await argon2?.close(); await scopedRuntime?.end(); await runtimeSystem?.end(); await runtime?.end(); await db?.stop(); });

/** An active account with nothing else. */
async function account(): Promise<Readonly<{ userId: string; ownerRef: string; email: string }>> {
  const userId = randomUUID(), email = `browser-line-${userId}@example.test`;
  const ownerRef = (await db.pool.query(`INSERT INTO identity."user"(user_id,email_blind_index,email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at)
    VALUES($1::uuid,$2,'{}'::jsonb,$3,$1::text,'active',now()) RETURNING owner_ref`, [userId, createEmailBlindIndex(blindKey, email), passwordHash])).rows[0].owner_ref as string;
  return { userId, ownerRef, email };
}
/** Suspends an account after its sessions are made, as a scheduled deletion does (no session may be added to a suspended one). */
const suspend = async (userId: string): Promise<void> => { await db.pool.query(`UPDATE identity."user" SET state='suspended' WHERE user_id=$1`, [userId]); };

type Ends = Readonly<{ revoked?: boolean; idle?: string; absolute?: string; created?: string }>;
/** A session made in a browser with the given line; its ends are database intervals from now. */
async function session(userId: string, userAgent: string, ends: Ends = {}): Promise<Readonly<{ token: string; sessionId: string }>> {
  const token = randomBytes(32).toString('base64url'), sessionId = randomUUID();
  await db.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at,revoked_at)
    VALUES($1,$2,$3,$4,$5::jsonb,clock_timestamp()+$6::interval,clock_timestamp()+$6::interval,clock_timestamp()+$7::interval,clock_timestamp()+$8::interval,clock_timestamp()+$6::interval,
      CASE WHEN $9 THEN clock_timestamp() END)`,
    [sessionId, userId, hashToken('session', token), hashToken('csrf', randomBytes(32).toString('base64url')), JSON.stringify({ user_agent_hash: lineHash(userAgent) }),
      ends.created ?? '-1 minute', ends.idle ?? '1 hour', ends.absolute ?? '7 days', ends.revoked === true]);
  return { token, sessionId };
}
const authenticate = (token: string, source: ReturnType<typeof sourceOf>) => inRequest(token, () => sessions.authenticate(token, source));
const authenticateStatus = (token: string, source: ReturnType<typeof sourceOf>) => inRequest(token, () => sessions.authenticateErasureStatus(token, source));
const stored = async (sessionId: string) => (await db.pool.query<{ idle: Date; seen: Date }>('SELECT idle_expires_at idle,last_seen_at seen FROM identity.session WHERE session_id=$1', [sessionId])).rows[0]!;

/** A deletion of the account scheduled by the given session: prepared (the status page's case), or only scheduled, cancelled or committed. */
async function deletion(userId: string, sessionId: string, state: 'prepared' | 'scheduled' | 'cancelled' | 'committed' = 'prepared'): Promise<void> {
  const prepared = state === 'prepared' || state === 'committed';
  await db.pool.query(`INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at,schedule_session_id,cancelled_at,prepared_at,
      prepared_run_ids,prepared_legacy_run_ids,prepared_published_run_ids,prepared_current_publication_refs,prepared_cleanup_publication_refs,committed_at)
    VALUES($1,clock_timestamp()-interval '8 days',clock_timestamp()-interval '1 day',$2,CASE WHEN $3 THEN clock_timestamp() END,CASE WHEN $4 THEN clock_timestamp()-interval '1 hour' END,
      CASE WHEN $4 THEN '{}'::uuid[] END,CASE WHEN $4 THEN '{}'::uuid[] END,CASE WHEN $4 THEN '{}'::uuid[] END,CASE WHEN $4 THEN '{}'::uuid[] END,CASE WHEN $4 THEN '{}'::uuid[] END,
      CASE WHEN $5 THEN clock_timestamp() END)`, [userId, sessionId, state === 'cancelled', prepared, state === 'committed']);
}

/** Runs one statement as the API's authorization login. */
async function asAuthorization<T extends Record<string, unknown>>(sql: string, values: unknown[]): Promise<T[]> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE debateai_authorization_runtime');
    const rows = (await client.query<T>(sql, values)).rows;
    await client.query('ROLLBACK');
    return rows;
  } finally { client.release(); }
}

describe('0203: a session survives a change of its browser line', () => {
  it('accepts a session made with line A on a request with line B, and its idle end still slides', async () => {
    const a = await account(), s = await session(a.userId, LINE_A);
    expect(lineHash(LINE_A)).not.toBe(lineHash(LINE_B));
    const before = await stored(s.sessionId);
    const onB = await authenticate(s.token, B());
    expect(onB).toMatchObject({ userId: a.userId, ownerRef: a.ownerRef, tokenHash: hashToken('session', s.token), authKind: 'cookie' });
    const after = await stored(s.sessionId);
    // The idle end moved from an hour ahead to the policy's idle time ahead (capped by the absolute end), and last use moved.
    expect(after.idle.getTime()).toBeGreaterThan(before.idle.getTime() + 30 * 60_000);
    expect(after.seen.getTime()).toBeGreaterThan(before.seen.getTime());
    // Line A still works, and the row still keeps line A's hash: nothing rewrites it.
    expect(await authenticate(s.token, A())).toMatchObject({ userId: a.userId });
    expect((await db.pool.query("SELECT binding_context->>'user_agent_hash' h FROM identity.session WHERE session_id=$1", [s.sessionId])).rows[0].h).toBe(lineHash(LINE_A));
    // An empty line (no User-Agent header at all) is one more line: accepted too.
    expect(await authenticate(s.token, sourceOf(''))).toMatchObject({ userId: a.userId });
  });

  it('still refuses, with line A and with line B, a revoked session, one past its idle end, one past its absolute end and one of an account no longer active', async () => {
    const live = await account();
    const cases: Array<readonly [string, Readonly<{ token: string; sessionId: string }>]> = [
      ['revoked', await session(live.userId, LINE_A, { revoked: true })],
      ['past its idle end', await session(live.userId, LINE_A, { idle: '-1 second' })],
      // A row's idle end is never after its absolute end (a CHECK), so a stored absolute end in the past has both behind it.
      ['past its stored absolute end', await session(live.userId, LINE_A, { idle: '-2 seconds', absolute: '-1 second' })],
      // The absolute end with the idle end still ahead: 0099's cap, never more than 30 days after it was made.
      ['past 30 days', await session(live.userId, LINE_A, { created: '-31 days', idle: '1 hour', absolute: '60 days' })]
    ];
    const held = await account(), heldSession = await session(held.userId, LINE_A);
    await suspend(held.userId);
    cases.push(['of a suspended account', heldSession]);
    for (const [label, s] of cases) {
      const before = await stored(s.sessionId);
      expect(await authenticate(s.token, A()), `${label} A`).toBeNull();
      expect(await authenticate(s.token, B()), `${label} B`).toBeNull();
      expect(await stored(s.sessionId), label).toEqual(before);
    }
    // A token no session has, and one that is not a token.
    expect(await authenticate(randomBytes(32).toString('base64url'), B())).toBeNull();
    expect(await anonymous(() => sessions.authenticate('not a token', B()))).toBeNull();
  });

  it('the status page accepts line B for the session that scheduled a suspended account\'s deletion, and refuses everything it refused before', async () => {
    const a = await account(), s = await session(a.userId, LINE_A);
    // Another session of the same account: not the one that scheduled it.
    const other = await session(a.userId, LINE_A);
    await suspend(a.userId);
    await deletion(a.userId, s.sessionId);
    const before = await stored(s.sessionId);
    expect(await authenticateStatus(s.token, B())).toMatchObject({ userId: a.userId, ownerRef: a.ownerRef, tokenHash: hashToken('session', s.token) });
    expect(await authenticateStatus(s.token, A())).toMatchObject({ userId: a.userId });
    // It changes nothing: no refresh, no last use.
    expect(await stored(s.sessionId)).toEqual(before);
    // The ordinary lookup still refuses the suspended account's session with either line.
    expect(await authenticate(s.token, B())).toBeNull();
    expect(await authenticateStatus(other.token, A())).toBeNull();
    expect(await authenticateStatus(other.token, B())).toBeNull();
    const refused: Array<readonly [string, string]> = [];
    // An active account; a deletion only scheduled, cancelled or committed; and the scheduling session revoked, idle, past its end.
    { const x = await account(), y = await session(x.userId, LINE_A); await deletion(x.userId, y.sessionId); refused.push(['active account', y.token]); }
    for (const state of ['scheduled', 'cancelled', 'committed'] as const) {
      const x = await account(), y = await session(x.userId, LINE_A); await suspend(x.userId); await deletion(x.userId, y.sessionId, state); refused.push([state, y.token]);
    }
    for (const [label, ends] of [['revoked', { revoked: true }], ['idle', { idle: '-1 second' }], ['absolute', { idle: '-2 seconds', absolute: '-1 second' }],
      ['past 30 days', { created: '-31 days', absolute: '60 days' }]] as const) {
      const x = await account(), y = await session(x.userId, LINE_A, ends); await suspend(x.userId); await deletion(x.userId, y.sessionId); refused.push([label, y.token]);
    }
    for (const [label, token] of refused) {
      expect(await authenticateStatus(token, A()), `${label} A`).toBeNull();
      expect(await authenticateStatus(token, B()), `${label} B`).toBeNull();
    }
  });

  it('leaves the two older lookups as they were: the release before still refuses line B with them', async () => {
    const a = await account(), s = await session(a.userId, LINE_A);
    const tokenHash = hashToken('session', s.token);
    expect(await asAuthorization(`SELECT session_id FROM ${OLD_SESSION.slice(0, OLD_SESSION.indexOf('('))}($1,$2,clock_timestamp(),clock_timestamp()+interval '1 hour')`, [tokenHash, lineHash(LINE_B)])).toEqual([]);
    expect(await asAuthorization(`SELECT session_id FROM ${OLD_SESSION.slice(0, OLD_SESSION.indexOf('('))}($1,$2,clock_timestamp(),clock_timestamp()+interval '1 hour')`, [tokenHash, lineHash(LINE_A)])).toEqual([{ session_id: s.sessionId }]);
    expect(await asAuthorization(`SELECT session_id FROM ${NEW_SESSION.slice(0, NEW_SESSION.indexOf('('))}($1,clock_timestamp(),clock_timestamp()+interval '1 hour')`, [tokenHash])).toEqual([{ session_id: s.sessionId }]);
    const d = await account(), t = await session(d.userId, LINE_A);
    await suspend(d.userId);
    await deletion(d.userId, t.sessionId);
    const statusHash = hashToken('session', t.token);
    expect(await asAuthorization(`SELECT session_id FROM ${OLD_STATUS.slice(0, OLD_STATUS.indexOf('('))}($1,$2,clock_timestamp())`, [statusHash, lineHash(LINE_B)])).toEqual([]);
    expect(await asAuthorization(`SELECT session_id FROM ${OLD_STATUS.slice(0, OLD_STATUS.indexOf('('))}($1,$2,clock_timestamp())`, [statusHash, lineHash(LINE_A)])).toEqual([{ session_id: t.sessionId }]);
    expect(await asAuthorization(`SELECT session_id FROM ${NEW_STATUS.slice(0, NEW_STATUS.indexOf('('))}($1,clock_timestamp())`, [statusHash])).toEqual([{ session_id: t.sessionId }]);
  });

  it('each new lookup is its older twin without the comparison of the line: same body otherwise, same owner, settings and grant', async () => {
    const definition = async (signature: string) => (await db.pool.query<{ d: string }>('SELECT pg_get_functiondef($1::regprocedure) d', [signature])).rows[0]!.d;
    const comparison = "    AND session.binding_context->>'user_agent_hash'=p_binding_hash\n";
    for (const [older, newer, name] of [[OLD_SESSION, NEW_SESSION, 'authenticate_session_t9'], [OLD_STATUS, NEW_STATUS, 'authenticate_account_erasure_status_session']] as const) {
      const before = await definition(older);
      expect(before.split(comparison)).toHaveLength(2);
      expect(await definition(newer)).toBe(before.replace(comparison, '').replace(`identity.${name}(`, `identity.${name}_v2(`).replace('p_binding_hash text, ', ''));
    }
    const facts = (await db.pool.query(`SELECT p.oid::regprocedure::text signature,pg_get_userbyid(p.proowner) owner,p.prosecdef,p.proconfig,p.provolatile,
        has_function_privilege('debateai_authorization_runtime',p.oid,'EXECUTE') auth,has_function_privilege('debateai_runtime',p.oid,'EXECUTE') runtime,
        has_function_privilege('debateai_billing_runtime',p.oid,'EXECUTE') billing,has_function_privilege('debateai_erasure_runtime',p.oid,'EXECUTE') erasure,
        has_function_privilege('debateai_replay',p.oid,'EXECUTE') replay,has_function_privilege('debateai_staff_security_owner',p.oid,'EXECUTE') staff,
        EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x WHERE x.grantee=0) public,
        (SELECT array_agg(pg_get_userbyid(x.grantee)::text ORDER BY pg_get_userbyid(x.grantee)::text) FROM aclexplode(p.proacl) x WHERE x.grantee<>p.proowner) grantees
      FROM pg_proc p WHERE p.oid = ANY($1::regprocedure[]) ORDER BY 1`, [[OLD_SESSION, NEW_SESSION, OLD_STATUS, NEW_STATUS]])).rows;
    expect(facts).toHaveLength(4);
    const owners = new Set(facts.map((row) => row.owner));
    expect(owners.size).toBe(1);
    for (const row of facts) {
      expect(row, row.signature).toMatchObject({ prosecdef: true, proconfig: ['search_path=pg_catalog'], auth: true, runtime: false, billing: false, erasure: false,
        replay: false, staff: false, public: false, grantees: ['debateai_authorization_runtime'] });
    }
    const volatility = Object.fromEntries(facts.map((row) => [row.signature, row.provolatile]));
    expect(volatility).toEqual({
      'identity.authenticate_account_erasure_status_session(text,text,timestamp with time zone)': 's',
      'identity.authenticate_account_erasure_status_session_v2(text,timestamp with time zone)': 's',
      'identity.authenticate_session_t9(text,text,timestamp with time zone,timestamp with time zone)': 'v',
      'identity.authenticate_session_t9_v2(text,timestamp with time zone,timestamp with time zone)': 'v'
    });
    // The request logins other than the authorization one may not call the new ones.
    for (const role of ['debateai_runtime', 'debateai_billing_runtime', 'debateai_erasure_runtime']) {
      const client = await db.pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`SET LOCAL ROLE ${role}`);
        await expect(client.query("SELECT * FROM identity.authenticate_session_t9_v2('x',clock_timestamp(),clock_timestamp())"), role).rejects.toMatchObject({ code: '42501' });
      } finally { await client.query('ROLLBACK'); client.release(); }
    }
  });

  it('still ties the two steps of a sign-in to one browser line: a sign-in begun with line A and finished with line B is refused; the session made with A then works with B', async () => {
    const a = await account(), dek = generateDek(), secret = generateTotpSecret(), factorId = randomUUID();
    deks.set(a.userId, dek);
    const secretCiphertext = encrypt(dek, secret, ['identity', 'mfa_factor.secret_ciphertext', factorId, 'run:none', a.userId, `user-dek:${a.userId}`, '1']);
    await db.pool.query(`INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at)
      VALUES($1,$2,'totp',$3::jsonb,'active',now()-interval '1 minute',now()-interval '1 minute')`, [factorId, a.userId, JSON.stringify(secretCiphertext)]);
    const step = Number((await db.pool.query('SELECT floor(extract(epoch FROM clock_timestamp())/30)::bigint AS step')).rows[0].step);
    const sourceA = { ...A(), ip: `198.51.100.${(++sequence % 200) + 30}` };
    const begun = await anonymous(() => sessions.beginLogin({ email: a.email, password: PASSWORD }, sourceA));
    await expect(anonymous(() => sessions.completeLogin({ challengeToken: begun.challengeToken, code: totpCodeAtStep(secret, step) }, { ...sourceA, userAgent: LINE_B })))
      .rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect((await db.pool.query('SELECT count(*)::int n FROM identity.session WHERE user_id=$1', [a.userId])).rows[0].n).toBe(0);
    const done = await anonymous(() => sessions.completeLogin({ challengeToken: begun.challengeToken, code: totpCodeAtStep(secret, step) }, sourceA));
    expect(done.status).toBe('authenticated');
    if (done.status !== 'authenticated') throw new Error('NOT_SIGNED_IN');
    expect((await db.pool.query("SELECT binding_context->>'user_agent_hash' h FROM identity.session WHERE user_id=$1", [a.userId])).rows).toEqual([{ h: lineHash(LINE_A) }]);
    expect(await authenticate(done.sessionToken, { ...sourceA, userAgent: LINE_B })).toMatchObject({ userId: a.userId });
    secret.fill(0);
  }, 60000);
});
