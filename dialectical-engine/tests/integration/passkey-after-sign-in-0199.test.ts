import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthMethodsResponseSchema, PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS, StepUpResponseSchema } from '@debateai/contract';
import { createPool, migrate, PostgresConsumerAuthRepository, PostgresConsumerSecurityNoticeRepository, PostgresConsumerSecurityRepository, PostgresSessionRepository, runInRequestScope, setRequestCredential, type Pool } from '@debateai/db';
import { Argon2WorkerPool, createEmailBlindIndex, encrypt, generateRecoveryCode, hashPassword, hashRecoveryCode, hashToken, type AuditContextHasher } from '@debateai/crypto';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { ConsumerSecurityService } from '../../apps/api/src/consumer-security.js';
import { ConsumerWebAuthnService } from '../../apps/api/src/consumer-webauthn.js';
import { SessionService, type AuthenticatedSession } from '../../apps/api/src/sessions.js';
import { withMailLocale } from '../../packages/db/src/mail-locale.js';
import { consumerFixture, origin, rpId, b64 } from '../support/consumerWebAuthnFixtures.js';
import { createSystemTwin } from '../support/rls-logins.js';
import { startTestDatabase, type TestDatabase } from '../support/testDatabase.js';

/**
 * 0199 on real PostgreSQL: a passkey-only account signs in on a second device with email, password and a recovery code,
 * and that session may add its own passkey without a second check while its sign-in is at most 10 minutes old. The
 * grant is a confirmation's ADD_PASSKEY grant, spent by the existing enrollment, and the passkey it adds queues the same
 * security notice as one added from Settings. The sign-in methods' reader says whether each passkey syncs.
 */
let db: TestDatabase, runtime: Pool, runtimeSystem: Pool, scopedRuntime: Pool, argon2: Argon2WorkerPool, passwordHash: string;
const PASSWORD = 'Strong fixture password 123!';
const audit = { hashSourceIp: async () => 'ab'.repeat(32), hashUserAgent: async () => 'cd'.repeat(32) } as unknown as AuditContextHasher;
const auditSource = { ipArgon2id: 'argon2id-audit:v1:' + 'ab'.repeat(32), userAgentArgon2id: 'argon2id-audit:v1:' + 'cd'.repeat(32) };
const mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value), authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), blindKey = Buffer.alloc(32, 7);
/** The flags of a registration: a passkey the authenticator backs up (synced) and one that stays on its device. */
const SYNCED_FLAGS = 0x5d, ONE_DEVICE_FLAGS = 0x45;
let sequence = 0;
const token = () => b64(randomBytes(32));
const inRequest = <T>(sessionToken: string, work: () => Promise<T>): Promise<T> => runInRequestScope(() => { setRequestCredential(sessionToken); return work(); });

beforeAll(async () => {
  db = await startTestDatabase();
  await migrate(db.pool);
  await db.pool.query("CREATE ROLE after_sign_in_runtime LOGIN PASSWORD 'after-sign-in-test-only' IN ROLE debateai_authorization_runtime");
  const url = new URL(db.connectionString);
  url.username = 'after_sign_in_runtime';
  url.password = 'after-sign-in-test-only';
  runtime = createPool(url.toString());
  // The authorization pool as main.ts wires it: its own login inside a request, its system twin (the cross-account marker) outside one.
  runtimeSystem = createPool(await createSystemTwin(db, 'after_sign_in_runtime_system', ['debateai_authorization_runtime']));
  scopedRuntime = createPool(url.toString(), { crossAccount: runtimeSystem });
  argon2 = new Argon2WorkerPool({ workers: 1 });
  await argon2.ready();
  passwordHash = await hashPassword(argon2, PASSWORD, authPolicy.password.argon2id);
}, 120000);
afterAll(async () => { await argon2?.close(); await scopedRuntime?.end(); await runtimeSystem?.end(); await runtime?.end(); await db?.stop(); });

/** A passkey-only account (one synced passkey, no authenticator app) with a password, one recovery code and two verified addresses. */
async function account() {
  const userId = randomUUID(), dek = randomBytes(32), email = `after-sign-in-${userId}@example.test`, first = consumerFixture();
  const code = generateRecoveryCode(1), codeHash = await hashRecoveryCode(argon2, code, mfaPolicy.recoveryCodes.argon2id);
  const source = { ip: `198.51.100.${++sequence}`, userAgent: 'passkey-after-sign-in', requestId: randomUUID(), countryCode: 'RO' };
  const cipher = encrypt(dek, Buffer.from(email), ['identity', 'user.email_ciphertext', userId, 'run:none', userId, `user-dek:${userId}`, '1']);
  const ownerRef = (await db.pool.query(`INSERT INTO identity."user"(user_id,email_blind_index,email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at) VALUES($1::uuid,$2,$3,$4,$1::text,'active',now()) RETURNING owner_ref`,
    [userId, createEmailBlindIndex(blindKey, email), cipher, passwordHash])).rows[0].owner_ref as string;
  await db.pool.query('INSERT INTO identity.recovery_code(recovery_code_id,user_id,code_slot,code_hash,created_at) VALUES($1,$2,1,$3,now())', [randomUUID(), userId, codeHash]);
  await db.pool.query('INSERT INTO identity.consumer_passkey_subject VALUES($1,$2)', [userId, first.handle]);
  // The first device's passkey is stored before the addresses exist, so no notice is waiting when a test starts.
  await withMailLocale(db.pool, 'en', (c) => c.query(`INSERT INTO identity.consumer_passkey_credential(user_id,credential_id,public_key,signature_counter,device_type,backed_up,rp_id,origin) VALUES($1,$2,$3,0,'multiDevice',true,$4,$5)`,
    [userId, first.credentialId, b64(first.k.wire), rpId, origin]));
  await db.pool.query(`INSERT INTO identity.channel_binding(channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,$2,'email',$3,'verified',now(),now()),($4,$2,'recovery_email','{}','verified',now(),now())`,
    [randomUUID(), userId, cipher, randomUUID()]);
  const users = { load: async (id: string) => { if (id !== userId) throw new Error('WRONG_DEK'); return Buffer.from(dek); } };
  const sessions = await SessionService.create({ repository: new PostgresSessionRepository(scopedRuntime, audit), riskSignals: { recordForSession: async () => 'recorded' } as never,
    onRiskSignalFailure: () => undefined, dekStore: users as never, argon2, authPolicy, mfaPolicy,
    sessionPolicy: sessionPolicyFromValue(SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef), blindIndexKey: blindKey, dummyPasswordHash: passwordHash });
  const passkeys = new ConsumerWebAuthnService(new PostgresConsumerAuthRepository(scopedRuntime, audit), sessions.consumerProducer(), { publicAppUrl: origin });
  const securityRepository = new PostgresConsumerSecurityRepository(scopedRuntime, audit);
  const security = new ConsumerSecurityService(securityRepository, sessions.consumerProducer(), { publicAppUrl: origin, argon2, mfaPolicy, authPolicy });
  const auditToken = (await db.pool.query('SELECT audit_token::text t FROM identity."user" WHERE user_id=$1', [userId])).rows[0].t as string;
  return { userId, ownerRef, auditToken, email, code, first, source, sessions, passkeys, security, securityRepository };
}
type Account = Awaited<ReturnType<typeof account>>;

/** The second device's sign-in: email and password, then the recovery code, as the API runs it. */
async function signInWithRecoveryCode(a: Account): Promise<Readonly<{ token: string; csrf: string; session: AuthenticatedSession }>> {
  const begun = await runInRequestScope(() => a.sessions.beginLogin({ email: a.email, password: PASSWORD }, a.source));
  // A passkey-only account: no authenticator app, so this device can answer only with a recovery code (or, since 0200, a
  // code emailed to its sign-in address).
  expect([...begun.availableMethods].sort()).toEqual(['email_code', 'passkey', 'recovery_code']);
  const done = await runInRequestScope(() => a.sessions.completeLogin({ challengeToken: begun.challengeToken, code: a.code }, a.source));
  const session = await inRequest(done.sessionToken, () => a.sessions.authenticate(done.sessionToken, a.source));
  if (session === null) throw new Error('NO_SESSION');
  return { token: done.sessionToken, csrf: done.csrfToken, session };
}
const sessionRow = async (sessionId: string) => (await db.pool.query('SELECT token_hash,csrf_token_hash,last_mfa_at,revoked_at FROM identity.session WHERE session_id=$1', [sessionId])).rows[0];
const grantRow = async (grantToken: string) => (await db.pool.query(`SELECT user_id::text,session_id::text,action,target_account_id::text,target_run_id,target_factor_id,target_provider,issuing_session_token_hash,
  issued_at,expires_at,consumed_at,extract(epoch FROM expires_at-issued_at)*1000 AS lifetime_ms FROM identity.step_up_grant WHERE token_hash=$1`, [hashToken('step-up-grant', grantToken)])).rows[0];
const grantsOf = async (userId: string) => (await db.pool.query('SELECT count(*)::int n FROM identity.step_up_grant WHERE user_id=$1', [userId])).rows[0].n as number;
const auditCount = async (actor: string, eventType: string) => (await db.pool.query('SELECT count(*)::int n FROM identity.audit_event WHERE actor_key_ref=$1 AND event_type=$2', [actor, eventType])).rows[0].n as number;
const notices = async (userId: string) => (await db.pool.query(`SELECT b.channel_type,n.event_kind,n.revision::int FROM identity.consumer_security_notice n JOIN identity.channel_binding b USING(channel_binding_id)
  WHERE n.user_id=$1 ORDER BY b.channel_type,n.event_kind`, [userId])).rows as { channel_type: string; event_kind: string; revision: number }[];
const activePasskeys = async (userId: string) => (await db.pool.query('SELECT count(*)::int n FROM identity.consumer_passkey_credential WHERE user_id=$1 AND revoked_at IS NULL', [userId])).rows[0].n as number;
/** The notice loop's own claim and delivery on the system login: every waiting notice is sent, and each account's are returned. */
async function deliverNotices(): Promise<Map<string, string[]>> {
  const repository = new PostgresConsumerSecurityNoticeRepository(runtimeSystem), sent = new Map<string, string[]>();
  for (let round = 0; round < 10; round++) {
    const claims = await repository.claim(100);
    if (claims.length === 0) break;
    for (const claim of claims) {
      expect(await repository.deliver(claim, async (notice) => {
        sent.set(notice.userId, [...(sent.get(notice.userId) ?? []), `${notice.channelType}:${notice.eventKind}`].sort());
      })).toBe(true);
    }
  }
  return sent;
}
async function addSecondPasskey(a: Account, s: Readonly<{ token: string; session: AuthenticatedSession }>, grantToken: string, flags: number) {
  const options = await inRequest(s.token, () => a.passkeys.beginPasskeyEnrollment({ step_up_grant: grantToken }, a.source, s.session));
  const result = await inRequest(s.token, () => a.passkeys.completePasskeyEnrollment({ challenge_handle: options.challenge_handle, credential: consumerFixture().registration(options.options.challenge, flags) }, a.source, s.session));
  return { options, result };
}

describe('0199: a passkey added right after a sign-in', () => {
  it('gives a session just signed in with a recovery code the ADD_PASSKEY grant, bound to it, and the existing enrollment spends it once', async () => {
    const a = await account(), s = await signInWithRecoveryCode(a), sessionId = s.session.session.session_id;
    const before = await sessionRow(sessionId);
    const grant = await inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source));
    // The shape every confirmation answers with, as the route sends it.
    expect(StepUpResponseSchema.parse({ status: 'step_up_complete', csrf_token: s.csrf, step_up_grant: grant }).step_up_grant).toEqual(grant);
    expect(grant).toMatchObject({ action: 'ADD_PASSKEY', token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) });
    // Written and bound as a confirmation's grant: this session, its current token, the account, single use, 5 minutes.
    const row = await grantRow(grant.token);
    expect(row).toMatchObject({ user_id: a.userId, session_id: sessionId, action: 'ADD_PASSKEY', target_account_id: a.userId, target_run_id: null,
      target_factor_id: null, target_provider: null, issuing_session_token_hash: s.session.tokenHash, consumed_at: null });
    expect(Number(row.lifetime_ms)).toBeGreaterThan(299_000);
    expect(Number(row.lifetime_ms)).toBeLessThanOrEqual(300_000);
    expect(Date.parse(grant.expires_at)).toBe(row.expires_at.getTime());
    // No rotation: the same token, CSRF and sign-in time, so asking again never moves the window.
    expect(await sessionRow(sessionId)).toEqual(before);
    expect(await inRequest(s.token, () => a.sessions.authenticate(s.token, a.source))).not.toBeNull();
    // Its own audit kind, apart from a passkey confirmation's and a password-and-code confirmation's.
    expect(await auditCount(a.auditToken, 'identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN')).toBe(1);
    expect(await auditCount(a.auditToken, 'identity.consumer_security.STEP_UP')).toBe(0);
    expect(await auditCount(a.auditToken, 'identity.session.step_up')).toBe(0);
    const noticesBefore = await notices(a.userId);
    expect(noticesBefore.filter((n) => n.event_kind === 'METHOD_CHANGED')).toEqual([]);
    // The existing enrollment path, unchanged: begin spends the grant, a second begin with it is refused, complete adds the passkey.
    const options = await inRequest(s.token, () => a.passkeys.beginPasskeyEnrollment({ step_up_grant: grant.token }, a.source, s.session));
    expect((await grantRow(grant.token)).consumed_at).not.toBeNull();
    await expect(inRequest(s.token, () => a.passkeys.beginPasskeyEnrollment({ step_up_grant: grant.token }, a.source, s.session))).rejects.toThrow();
    const result = await inRequest(s.token, () => a.passkeys.completePasskeyEnrollment({ challenge_handle: options.challenge_handle,
      credential: consumerFixture().registration(options.options.challenge, ONE_DEVICE_FLAGS) }, a.source, s.session));
    expect(result).toEqual({ status: 'enrolled' });
    expect(await activePasskeys(a.userId)).toBe(2);
    // Every verified address gets "a sign-in method was added".
    expect((await notices(a.userId)).filter((n) => n.event_kind === 'METHOD_CHANGED').map((n) => n.channel_type)).toEqual(['email', 'recovery_email']);
    expect((await deliverNotices()).get(a.userId)?.filter((sent) => sent.endsWith(':METHOD_CHANGED'))).toEqual(['email:METHOD_CHANGED', 'recovery_email:METHOD_CHANGED']);
  });

  it('queues the same notice as a passkey added from Settings after a passkey confirmation', async () => {
    const a = await account(), s = await signInWithRecoveryCode(a);
    // Settings: confirm with the first device's passkey for ADD_PASSKEY (this rotates the session), then enroll.
    const begun = await inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization: { action: 'ADD_PASSKEY' } }, s.session, a.source));
    const confirmed = await inRequest(s.token, () => a.security.completePasskeyStepUp({ challenge_handle: begun.challenge_handle, credential: a.first.assertion(begun.options.challenge) }, s.session, a.source));
    const rotated = await inRequest(confirmed.sessionToken, () => a.sessions.authenticate(confirmed.sessionToken, a.source));
    if (rotated === null || confirmed.response.step_up_grant === undefined) throw new Error('NO_CONFIRMATION');
    expect((await addSecondPasskey(a, { token: confirmed.sessionToken, session: rotated }, confirmed.response.step_up_grant.token, ONE_DEVICE_FLAGS)).result).toEqual({ status: 'enrolled' });
    const settings = (await notices(a.userId)).filter((n) => n.event_kind === 'METHOD_CHANGED').map((n) => n.channel_type);
    // After a sign-in: the same rows for the same addresses.
    const b = await account(), t = await signInWithRecoveryCode(b);
    const grant = await inRequest(t.token, () => b.security.grantPasskeyAfterSignIn({}, t.session, b.source));
    expect((await addSecondPasskey(b, t, grant.token, ONE_DEVICE_FLAGS)).result).toEqual({ status: 'enrolled' });
    const afterSignIn = (await notices(b.userId)).filter((n) => n.event_kind === 'METHOD_CHANGED').map((n) => n.channel_type);
    expect(afterSignIn).toEqual(settings);
    expect(afterSignIn).toEqual(['email', 'recovery_email']);
    const sent = await deliverNotices(), changed = (userId: string) => sent.get(userId)?.filter((entry) => entry.endsWith(':METHOD_CHANGED'));
    expect(changed(b.userId)).toEqual(changed(a.userId));
    expect(changed(b.userId)).toEqual(['email:METHOD_CHANGED', 'recovery_email:METHOD_CHANGED']);
  });

  it('gives a person who asks at minute 9 the full time to finish, and refuses once the 10 minutes are over', async () => {
    const a = await account(), s = await signInWithRecoveryCode(a), sessionId = s.session.session.session_id;
    await db.pool.query("UPDATE identity.session SET last_mfa_at=clock_timestamp()-interval '9 minutes' WHERE session_id=$1", [sessionId]);
    const proof = (await sessionRow(sessionId)).last_mfa_at as Date, windowEnd = proof.getTime() + PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS * 1000;
    const late = await inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source));
    // Asked at minute 9, it still lives its 5 minutes, and so does the enrollment it starts, well past the 10-minute mark.
    expect(Date.parse(late.expires_at)).toBeGreaterThan(windowEnd + 3 * 60_000);
    const { options, result } = await addSecondPasskey(a, s, late.token, ONE_DEVICE_FLAGS);
    expect(Date.parse(options.expires_at)).toBeGreaterThan(windowEnd + 3 * 60_000);
    expect(result).toEqual({ status: 'enrolled' });
    // Past the window: refused, with the same code as every other refusal, and nothing written.
    await db.pool.query("UPDATE identity.session SET last_mfa_at=clock_timestamp()-interval '10 minutes 1 second' WHERE session_id=$1", [sessionId]);
    const grants = await grantsOf(a.userId), audits = await auditCount(a.auditToken, 'identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN');
    await expect(inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    expect(await grantsOf(a.userId)).toBe(grants);
    expect(await auditCount(a.auditToken, 'identity.consumer_security.ADD_PASSKEY_AFTER_SIGN_IN')).toBe(audits);
  });

  it('refuses a revoked session, a replaced token, another account\'s session, a held account and one being erased, all alike', async () => {
    const refuse = async (a: Account, session: Readonly<{ userId: string; sessionId: string; tokenHash: string }>, sessionToken: string) => {
      const grants = await grantsOf(a.userId);
      await expect(inRequest(sessionToken, () => a.securityRepository.grantPasskeyAfterSignIn(session, hashToken('step-up-grant', token()), a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
      expect(await grantsOf(a.userId)).toBe(grants);
    };
    const own = (s: Readonly<{ session: AuthenticatedSession }>) => ({ userId: s.session.userId, sessionId: s.session.session.session_id, tokenHash: s.session.tokenHash });
    // A revoked session.
    const a = await account(), s = await signInWithRecoveryCode(a);
    await db.pool.query('UPDATE identity.session SET revoked_at=clock_timestamp() WHERE session_id=$1', [s.session.session.session_id]);
    await refuse(a, own(s), s.token);
    // A token the session no longer has.
    const b = await account(), t = await signInWithRecoveryCode(b);
    await refuse(b, { ...own(t), tokenHash: hashToken('session', token()) }, t.token);
    // Another account's session, either way round.
    const c = await account(), u = await signInWithRecoveryCode(c);
    await refuse(b, { ...own(u), userId: b.userId }, t.token);
    await refuse(c, { ...own(t), userId: c.userId }, u.token);
    // A held account.
    const d = await account(), v = await signInWithRecoveryCode(d);
    await db.pool.query('INSERT INTO identity.account_security_hold(user_id,held,security_epoch) VALUES($1,true,1)', [d.userId]);
    await refuse(d, own(v), v.token);
    // An account whose erasure was asked for.
    const e = await account(), w = await signInWithRecoveryCode(e);
    await db.pool.query("INSERT INTO identity.account_erasure_request(user_id,requested_at,execute_at) VALUES($1,clock_timestamp(),clock_timestamp()+interval '30 days')", [e.userId]);
    await refuse(e, own(w), w.token);
    // The same session, live and fresh, is given the grant: the refusals above were the conditions, not the fixture.
    const f = await account(), x = await signInWithRecoveryCode(f);
    expect(await inRequest(x.token, () => f.securityRepository.grantPasskeyAfterSignIn(own(x), hashToken('step-up-grant', token()), f.source))).toMatchObject({ authorization: { action: 'ADD_PASSKEY' } });
  });

  it('is the authorization login\'s alone, owned and pinned like its neighbours, and checks its audit source', async () => {
    for (const fn of ['identity.grant_passkey_after_sign_in(jsonb,jsonb)', 'identity.read_consumer_auth_methods_v2(jsonb)']) {
      for (const role of ['debateai_runtime', 'debateai_billing_runtime', 'debateai_erasure_runtime', 'debateai_replay', 'debateai_data_export_worker', 'debateai_staff_security_owner']) {
        expect((await db.pool.query("SELECT has_function_privilege($1,$2,'EXECUTE') allowed", [role, fn])).rows[0].allowed, `${role} ${fn}`).toBe(false);
      }
      expect((await db.pool.query("SELECT has_function_privilege('debateai_authorization_runtime',$1,'EXECUTE') allowed", [fn])).rows[0].allowed).toBe(true);
      const meta = (await db.pool.query("SELECT prosecdef,proconfig FROM pg_proc WHERE oid=to_regprocedure($1)", [fn])).rows[0];
      expect(meta).toEqual({ prosecdef: true, proconfig: ['search_path=pg_catalog'] });
    }
    // A source that is not the audit hasher's shape is refused before anything is read or written.
    const a = await account(), s = await signInWithRecoveryCode(a), grants = await grantsOf(a.userId);
    const client = await runtime.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT identity.begin_runtime_audit_attempt()');
      await expect(client.query('SELECT identity.grant_passkey_after_sign_in($1,$2)', [{ userId: a.userId, sessionId: s.session.session.session_id, tokenHash: s.session.tokenHash,
        grantHash: hashToken('step-up-grant', token()) }, { ...auditSource, extra: 'x' }])).rejects.toThrow('CONSUMER_SECURITY_AUDIT_INVALID');
    } finally { await client.query('ROLLBACK'); client.release(); }
    expect(await grantsOf(a.userId)).toBe(grants);
  });

  it('says where each passkey lives: synced for a backed-up passkey, one device for the other, nothing for an authenticator app', async () => {
    const a = await account(), s = await signInWithRecoveryCode(a);
    const grant = await inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source));
    expect((await addSecondPasskey(a, s, grant.token, ONE_DEVICE_FLAGS)).result).toEqual({ status: 'enrolled' });
    const synced = await inRequest(s.token, async () => {
      const again = await a.security.grantPasskeyAfterSignIn({}, s.session, a.source);
      return addSecondPasskey(a, s, again.token, SYNCED_FLAGS);
    });
    expect(synced.result).toEqual({ status: 'enrolled' });
    const totpId = randomUUID();
    await withMailLocale(db.pool, 'en', (c) => c.query("INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at) VALUES($1,$2,'totp','{}','active',now(),now())", [totpId, a.userId]));
    const stored = (await db.pool.query('SELECT consumer_credential_id::text id,device_type,backed_up FROM identity.consumer_passkey_credential WHERE user_id=$1 AND revoked_at IS NULL', [a.userId])).rows as { id: string; device_type: string; backed_up: boolean }[];
    expect(stored.map((row) => row.backed_up).sort()).toEqual([false, true, true]);
    // The service's answer, parsed by the contract: synced is the stored backed_up for each passkey and null for the app.
    const methods = await inRequest(s.token, () => a.security.authMethods(s.session));
    expect(AuthMethodsResponseSchema.parse(methods)).toEqual(methods);
    expect(methods.methods).toHaveLength(4);
    for (const method of methods.methods) {
      if (method.type === 'totp') expect(method).toMatchObject({ factor_id: totpId, synced: null });
      else expect(method.synced).toBe(stored.find((row) => row.id === method.factor_id)!.backed_up);
    }
    expect(methods.methods.filter((method) => method.synced === false).map((method) => stored.find((row) => row.id === method.factor_id)!.device_type)).toEqual(['singleDevice']);
    // The older reader, which the release before calls, answers as it did: the same methods without the new field.
    const input = { userId: a.userId, sessionId: s.session.session.session_id, tokenHash: s.session.tokenHash, passwordHashSnapshot: passwordHash, passwordUsable: true, admittedProviders: [] };
    const older = (await runtime.query('SELECT identity.read_consumer_auth_methods($1) value', [input])).rows[0].value;
    const newer = (await runtime.query('SELECT identity.read_consumer_auth_methods_v2($1) value', [input])).rows[0].value;
    expect(older.methods.every((method: Record<string, unknown>) => !('synced' in method))).toBe(true);
    expect({ ...newer, methods: newer.methods.map(({ synced: _synced, ...rest }: Record<string, unknown>) => rest) }).toEqual(older);
    // Both readers refuse a session that is not current.
    await expect(runtime.query('SELECT identity.read_consumer_auth_methods_v2($1) value', [{ ...input, tokenHash: hashToken('session', token()) }])).rejects.toThrow('CONSUMER_SECURITY_INVALID');
  });
});
