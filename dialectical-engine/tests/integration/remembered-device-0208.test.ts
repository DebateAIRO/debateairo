import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, migrate, PostgresConsumerSecurityRepository, PostgresEmailSignInMailRepository, PostgresEmailSignInRepository, PostgresRememberedDeviceRepository,
  PostgresSessionRepository, runInRequestScope, setRequestCredential, type Pool } from '@debateai/db';
import { Argon2WorkerPool, createEmailBlindIndex, encrypt, generateRecoveryCode, generateTotpSecret, hashPassword, hashRecoveryCode, hashToken, totpCodeAtStep, type AuditContextHasher } from '@debateai/crypto';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { ConsumerSecurityService } from '../../apps/api/src/consumer-security.js';
import { EmailSignInMailWorker } from '../../apps/api/src/email-sign-in-mail.js';
import { SessionService, type AuthenticatedSession, type LoginResult } from '../../apps/api/src/sessions.js';
import { withMailLocale } from '../../packages/db/src/mail-locale.js';
import { createSystemTwin } from '../support/rls-logins.js';
import { startTestDatabase, type TestDatabase } from '../support/testDatabase.js';

/**
 * 0208 on real PostgreSQL: "Remember this device for 30 days". After a password and an authenticator or emailed code the
 * browser is remembered; on it, the password alone then finishes the sign-in, and the session it makes says the second
 * step the device stands for. The services run as the API runs them (the authorization login inside a request). The
 * database's own rows are checked: only the token's keyed hash is kept, 30 days at most, 10 per account, and every way a
 * device ends (a changed password, emailed codes switched off, forgotten in Settings, sign out everywhere, its end). Times
 * are moved in the database; nothing sleeps.
 */
let db: TestDatabase, runtime: Pool, runtimeSystem: Pool, scopedRuntime: Pool, argon2: Argon2WorkerPool, passwordHash: string;
const PASSWORD = 'Remembered device fixture password 123!';
const audit = { hashSourceIp: async () => 'ab'.repeat(32), hashUserAgent: async () => 'cd'.repeat(32) } as unknown as AuditContextHasher;
const mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value), authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), blindKey = Buffer.alloc(32, 5);
const sessionPolicy = sessionPolicyFromValue(SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);
const deks = new Map<string, Buffer>();
const users = { load: async (id: string) => { const dek = deks.get(id); if (dek === undefined) throw new Error('NO_DEK'); return Buffer.from(dek); } };
type SentCode = Readonly<{ to: string; params: Readonly<Record<string, string>> }>;
const sentCodes: SentCode[] = [];
let worker: EmailSignInMailWorker;
let sequence = 0;
const inRequest = <T>(sessionToken: string, work: () => Promise<T>): Promise<T> => runInRequestScope(() => { setRequestCredential(sessionToken); return work(); });
const anonymous = <T>(work: () => Promise<T>): Promise<T> => runInRequestScope(work);

beforeAll(async () => {
  db = await startTestDatabase();
  await migrate(db.pool);
  await db.pool.query("CREATE ROLE remembered_device_runtime LOGIN PASSWORD 'remembered-device-test-only' IN ROLE debateai_authorization_runtime");
  const url = new URL(db.connectionString);
  url.username = 'remembered_device_runtime';
  url.password = 'remembered-device-test-only';
  runtime = createPool(url.toString());
  runtimeSystem = createPool(await createSystemTwin(db, 'remembered_device_runtime_system', ['debateai_authorization_runtime']));
  scopedRuntime = createPool(url.toString(), { crossAccount: runtimeSystem });
  argon2 = new Argon2WorkerPool({ workers: 1 });
  await argon2.ready();
  passwordHash = await hashPassword(argon2, PASSWORD, authPolicy.password.argon2id);
  worker = new EmailSignInMailWorker({ repository: new PostgresEmailSignInMailRepository(runtimeSystem), users: users as never,
    codeSender: { sendTemplated: async (mail) => { sentCodes.push(mail as SentCode); } },
    noticeSender: { sendConsumerSecurityNotice: async () => undefined },
    leaseMs: 10_000, reportDiagnostic: () => undefined });
}, 120000);
afterAll(async () => { await argon2?.close(); await scopedRuntime?.end(); await runtimeSystem?.end(); await runtime?.end(); await db?.stop(); });

/** An active account with a password, a verified sign-in address, an authenticator app and one recovery code. */
async function account() {
  const userId = randomUUID(), dek = randomBytes(32), email = `remembered-${userId}@example.test`;
  deks.set(userId, dek);
  const source = { ip: `198.51.100.${(++sequence % 250) + 1}`, userAgent: `remembered-device-${sequence}`, requestId: randomUUID(), countryCode: 'RO', mailLocale: 'en' };
  const cipher = encrypt(dek, Buffer.from(email), ['identity', 'user.email_ciphertext', userId, 'run:none', userId, `user-dek:${userId}`, '1']);
  const ownerRef = (await db.pool.query(`INSERT INTO identity."user"(user_id,email_blind_index,email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at) VALUES($1::uuid,$2,$3,$4,$1::text,'active',now()) RETURNING owner_ref`,
    [userId, createEmailBlindIndex(blindKey, email), cipher, passwordHash])).rows[0].owner_ref as string;
  await db.pool.query(`INSERT INTO identity.channel_binding(channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,$2,'email',$3,'verified',now(),now())`,
    [randomUUID(), userId, cipher]);
  const recoveryCode = generateRecoveryCode(1);
  await db.pool.query('INSERT INTO identity.recovery_code(recovery_code_id,user_id,code_slot,code_hash,created_at) VALUES($1,$2,1,$3,now())',
    [randomUUID(), userId, await hashRecoveryCode(argon2, recoveryCode, mfaPolicy.recoveryCodes.argon2id)]);
  const secret = generateTotpSecret(), factorId = randomUUID();
  const secretCiphertext = encrypt(dek, secret, ['identity', 'mfa_factor.secret_ciphertext', factorId, 'run:none', userId, `user-dek:${userId}`, '1']);
  await withMailLocale(db.pool, 'en', (c) => c.query("INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at) VALUES($1,$2,'totp',$3,'active',now()-interval '1 minute',now()-interval '1 minute')",
    [factorId, userId, JSON.stringify(secretCiphertext)]));
  const emailCodes = new PostgresEmailSignInRepository(scopedRuntime, audit);
  // A new service for each sign-in: the per-account sign-in budget is the service's own, in memory, and this test signs one
  // account in more often in a minute than that budget allows a person.
  const service = () => SessionService.create({ repository: new PostgresSessionRepository(scopedRuntime, audit), riskSignals: { recordForSession: async () => 'recorded' } as never,
    onRiskSignalFailure: () => undefined, dekStore: users as never, argon2, authPolicy, mfaPolicy, sessionPolicy, blindIndexKey: blindKey, dummyPasswordHash: passwordHash,
    emailCodes: { repository: emailCodes }, rememberedDevices: new PostgresRememberedDeviceRepository(scopedRuntime, audit) });
  const sessions = await service();
  const security = new ConsumerSecurityService(new PostgresConsumerSecurityRepository(scopedRuntime, audit), sessions.consumerProducer(),
    { publicAppUrl: 'https://debate.example.test', argon2, mfaPolicy, authPolicy, emailCodes });
  const auditToken = (await db.pool.query('SELECT audit_token::text t FROM identity."user" WHERE user_id=$1', [userId])).rows[0].t as string;
  return { userId, ownerRef, auditToken, email, recoveryCode, secret, factorId, source, sessions, service, security };
}
type Account = Awaited<ReturnType<typeof account>>;

/** The password step on a new service, which the rest of that sign-in uses. */
async function begin(a: Account, source = a.source, password = PASSWORD) {
  const sessions = await a.service();
  const begun = await anonymous(() => sessions.beginLogin({ email: a.email, password }, source));
  return { ...begun, sessions };
}
async function freshTotp(a: Account): Promise<string> {
  await db.pool.query('UPDATE identity.mfa_factor SET last_accepted_step=NULL WHERE mfa_factor_id=$1', [a.factorId]);
  return totpCodeAtStep(a.secret, Math.floor(Date.now() / 30_000));
}
/** Password and authenticator code, as the sign-in page sends them. */
async function signInWithTotp(a: Account, source = a.source): Promise<LoginResult> {
  const begun = await begin(a, source);
  const code = await freshTotp(a);
  return anonymous(() => begun.sessions.completeLogin({ challengeToken: begun.challengeToken, code }, source));
}
/** Password and a code mailed to the sign-in address. */
async function signInWithEmailCode(a: Account, source = a.source): Promise<LoginResult> {
  const begun = await begin(a, source);
  await anonymous(() => begun.sessions.sendEmailCode({ challengeToken: begun.challengeToken }, source));
  await worker.reconcile();
  const code = sentCodes.filter((entry) => entry.to === a.email).at(-1)!.params.code!;
  return anonymous(() => begun.sessions.completeEmailCodeLogin({ challengeToken: begun.challengeToken, code }, source));
}
const remember = (a: Account, result: LoginResult, replaces: string | null = null, source = a.source) =>
  anonymous(() => a.sessions.rememberDevice({ result, replacesDeviceToken: replaces }, source));
/** The password on a remembered browser: the session made, or null and the sign-in goes on to its second step. */
async function passwordOnDevice(a: Account, deviceToken: string, source = a.source): Promise<Readonly<{ result: LoginResult | null; challengeToken: string; sessions: SessionService }>> {
  const begun = await begin(a, source);
  const result = await anonymous(() => begun.sessions.finishOnRememberedDevice({ challengeToken: begun.challengeToken, deviceToken }, source));
  return { result, challengeToken: begun.challengeToken, sessions: begun.sessions };
}
async function authenticated(a: Account, result: LoginResult): Promise<AuthenticatedSession> {
  const session = await inRequest(result.sessionToken, () => a.sessions.authenticate(result.sessionToken, a.source));
  if (session === null) throw new Error('NO_SESSION');
  return session;
}
const deviceRows = async (userId: string) => (await db.pool.query('SELECT device_id::text,token_hash,password_hash_snapshot,second_step,mfa_factor_id::text,created_at,expires_at,last_used_at FROM identity.remembered_device WHERE user_id=$1 ORDER BY created_at',
  [userId])).rows;
const stepOf = async (sessionId: string) => (await db.pool.query('SELECT first_step,second_step FROM identity.session_sign_in_step WHERE session_id=$1', [sessionId])).rows[0] ?? null;
const auditCount = async (actor: string, eventType: string, justification?: string) => (await db.pool.query(
  'SELECT count(*)::int n FROM identity.audit_event WHERE actor_key_ref=$1 AND event_type=$2 AND ($3::text IS NULL OR justification=$3)', [actor, eventType, justification ?? null])).rows[0].n as number;
const challengeConsumed = async (challengeToken: string) => (await db.pool.query('SELECT consumed_at FROM identity.login_challenge WHERE token_hash=$1',
  [hashToken('login-challenge', challengeToken)])).rows[0].consumed_at !== null;

describe('0208: remembering a browser', () => {
  it('after a password and an authenticator code: the password alone then signs in on that browser, as a weak session that cannot remember another', async () => {
    const a = await account();
    const first = await signInWithTotp(a);
    const device = await remember(a, first);
    expect(device).not.toBeNull();
    expect(device!.deviceToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    // Only the token's keyed hash, under the password it was remembered with; 30 days from now.
    const [row] = await deviceRows(a.userId);
    expect(row.token_hash).toBe(hashToken('remembered-device', device!.deviceToken));
    expect(JSON.stringify(await deviceRows(a.userId))).not.toContain(device!.deviceToken);
    expect(row.password_hash_snapshot).toBe(passwordHash);
    expect(row.second_step).toBe('TOTP');
    expect(row.mfa_factor_id).toBe(a.factorId);
    expect(row.expires_at.getTime() - row.created_at.getTime()).toBe(30 * 86_400_000);
    expect(Math.abs(device!.expiresAt.getTime() - row.expires_at.getTime())).toBeLessThan(1000);
    expect(await auditCount(a.auditToken, 'identity.consumer_security.DEVICE_REMEMBERED', 'TOTP')).toBe(1);

    const { result, challengeToken } = await passwordOnDevice(a, device!.deviceToken);
    expect(result).toMatchObject({ status: 'authenticated', session: { asker_id: `owner:${a.ownerRef}` } });
    expect(await challengeConsumed(challengeToken)).toBe(true);
    const session = await authenticated(a, result!);
    const sessionId = session.session.session_id;
    // No second step today: written as the weak step every later rule knows, with the truth kept apart.
    expect(await stepOf(sessionId)).toEqual({ first_step: 'PASSWORD', second_step: 'EMAIL_CODE' });
    expect((await db.pool.query('SELECT device_id::text d FROM identity.remembered_device_session WHERE session_id=$1', [sessionId])).rows[0].d).toBe(row.device_id);
    expect((await db.pool.query('SELECT identity.session_sign_in_strong_internal($1) s', [sessionId])).rows[0].s).toBe(false);
    // Its last full sign-in proof is older than 0199's 10 minutes: no passkey without a confirmation.
    const proof = (await db.pool.query("SELECT last_mfa_at<clock_timestamp()-interval '10 minutes' old FROM identity.session WHERE session_id=$1", [sessionId])).rows[0].old;
    expect(proof).toBe(true);
    expect(await auditCount(a.auditToken, 'identity.session.created', 'REMEMBERED_DEVICE')).toBe(1);
    expect((await deviceRows(a.userId))[0].last_used_at).not.toBeNull();
    // A session made on a remembered browser cannot remember another, so a device cannot renew itself.
    expect(await remember(a, result!)).toBeNull();
    expect(await inRequest(result!.sessionToken, () => a.sessions.countRememberedDevices(session))).toBe(1);
  });

  it('after a password and an emailed code: the session says EMAIL_CODE, and switching emailed codes off ends the device', async () => {
    const a = await account();
    const first = await signInWithEmailCode(a);
    const device = await remember(a, first);
    expect((await deviceRows(a.userId))[0].second_step).toBe('EMAIL_CODE');
    const signedIn = await passwordOnDevice(a, device!.deviceToken);
    const session = await authenticated(a, signedIn.result!);
    expect((await deviceRows(a.userId))[0].mfa_factor_id).toBeNull();
    // The person stops trusting their mailbox: a browser remembered by a mailed code no longer skips the second step.
    await inRequest(signedIn.result!.sessionToken, () => a.security.switchOffEmailCodes({}, session, a.source));
    const after = await passwordOnDevice(a, device!.deviceToken);
    expect(after.result).toBeNull();
    expect(await challengeConsumed(after.challengeToken)).toBe(false);
  });

  it('never remembers a browser for a recovery code, for an older session, for a session not of this sign-in, or for staff', async () => {
    const a = await account();
    // A recovery code: the way in for a lost authenticator, not a second step to remember.
    const begun = await begin(a);
    const byRecovery = await anonymous(() => begun.sessions.completeLogin({ challengeToken: begun.challengeToken, code: a.recoveryCode }, a.source));
    expect(await remember(a, byRecovery)).toBeNull();
    // A session signed in more than 5 minutes ago.
    const old = await signInWithTotp(a);
    await db.pool.query("UPDATE identity.session SET created_at=created_at-interval '6 minutes',last_seen_at=last_seen_at-interval '6 minutes',last_mfa_at=last_mfa_at-interval '6 minutes' WHERE token_hash=$1",
      [hashToken('session', old.sessionToken)]);
    expect(await remember(a, old)).toBeNull();
    // A forged session token for a real session id.
    const real = await signInWithTotp(a);
    expect(await remember(a, { ...real, sessionToken: randomBytes(32).toString('base64url') })).toBeNull();
    expect(await deviceRows(a.userId)).toEqual([]);
    // Staff, now or ever.
    const s = await account();
    await db.pool.query("INSERT INTO identity.staff_webauthn_metadata(mfa_factor_id,user_id,user_handle_sha256) VALUES($1,$2,$3)", [s.factorId, s.userId, `sha256:${'6'.repeat(64)}`]);
    expect(await remember(s, await signInWithTotp(s))).toBeNull();
    expect(await deviceRows(s.userId)).toEqual([]);
  });

  it('keeps at most 10 per account, and replaces the browser\'s earlier token', async () => {
    const a = await account();
    const tokens: string[] = [];
    for (let i = 0; i < 11; i += 1) {
      const device = await remember(a, await signInWithTotp(a));
      tokens.push(device!.deviceToken);
      // Distinct creation times, so the oldest is the first.
      await db.pool.query("UPDATE identity.remembered_device SET created_at=created_at-make_interval(secs=>$2::int),expires_at=expires_at-make_interval(secs=>$2::int) WHERE token_hash=$1",
        [hashToken('remembered-device', device!.deviceToken), 100 - i]);
    }
    const rows = await deviceRows(a.userId);
    expect(rows).toHaveLength(10);
    expect(rows.map((row) => row.token_hash)).not.toContain(hashToken('remembered-device', tokens[0]!));
    expect((await passwordOnDevice(a, tokens[0]!)).result).toBeNull();
    // The same browser ticking the box again: its earlier token goes, the new one stands.
    const again = await remember(a, await signInWithTotp(a), tokens[10]!);
    const after = (await deviceRows(a.userId)).map((row) => row.token_hash);
    expect(after).toHaveLength(10);
    expect(after).not.toContain(hashToken('remembered-device', tokens[10]!));
    expect(after).toContain(hashToken('remembered-device', again!.deviceToken));
  });
});

describe('0208: what a remembered browser cannot do', () => {
  it('does not sign in another account, nor from another browser line, nor after its end; the sign-in then goes on as before', async () => {
    const a = await account(), b = await account();
    const device = (await remember(a, await signInWithTotp(a)))!;
    // Another account's password on the same browser: B still needs its second step, and its challenge is left unspent.
    const other = await passwordOnDevice(b, device.deviceToken);
    expect(other.result).toBeNull();
    expect(await challengeConsumed(other.challengeToken)).toBe(false);
    const code = await freshTotp(b);
    expect(await anonymous(() => other.sessions.completeLogin({ challengeToken: other.challengeToken, code }, b.source))).toMatchObject({ status: 'authenticated' });
    // A browser update changes its line (0203): the device is tied to no line, so it keeps working. The token is the thing
    // held, which is why its cookie is HttpOnly, Secure and SameSite=Strict, and why the password is still asked.
    const updated = { ...a.source, userAgent: 'the-same-browser-after-an-update' };
    expect((await passwordOnDevice(a, device.deviceToken, updated)).result).toMatchObject({ status: 'authenticated' });
    // A wrong password never reaches the device at all.
    await expect(begin(a, a.source, `${PASSWORD}!`)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    // Past its 30 days.
    await db.pool.query("UPDATE identity.remembered_device SET created_at=created_at-interval '31 days',expires_at=expires_at-interval '31 days',last_used_at=NULL WHERE user_id=$1", [a.userId]);
    expect((await passwordOnDevice(a, device.deviceToken)).result).toBeNull();
    // A token that was never issued, or of the wrong shape.
    expect((await passwordOnDevice(a, randomBytes(32).toString('base64url'))).result).toBeNull();
    expect((await passwordOnDevice(a, 'short')).result).toBeNull();
  });

  it('ends when the password changes, when it is forgotten in Settings, and when every session is signed out', async () => {
    const a = await account();
    const one = (await remember(a, await signInWithTotp(a)))!;
    // A new password: the device was remembered under the old one.
    const newHash = await hashPassword(argon2, `${PASSWORD} new`, authPolicy.password.argon2id);
    await db.pool.query('UPDATE identity."user" SET password_hash=$2 WHERE user_id=$1', [a.userId, newHash]);
    const afterChange = await begin(a, a.source, `${PASSWORD} new`);
    expect(await anonymous(() => afterChange.sessions.finishOnRememberedDevice({ challengeToken: afterChange.challengeToken, deviceToken: one.deviceToken }, a.source))).toBeNull();
    await db.pool.query('UPDATE identity."user" SET password_hash=$2 WHERE user_id=$1', [a.userId, passwordHash]);

    // Forgotten from Settings: every device of the account, and the count says none.
    const signedIn = await signInWithTotp(a);
    const two = (await remember(a, signedIn))!;
    const session = await authenticated(a, signedIn);
    expect(await inRequest(signedIn.sessionToken, () => a.sessions.countRememberedDevices(session))).toBe(2);
    expect(await inRequest(signedIn.sessionToken, () => a.sessions.forgetRememberedDevices(session, 'FORGOTTEN', a.source))).toBe(2);
    expect(await deviceRows(a.userId)).toEqual([]);
    expect((await passwordOnDevice(a, two.deviceToken)).result).toBeNull();
    expect(await auditCount(a.auditToken, 'identity.consumer_security.DEVICES_FORGOTTEN', 'FORGOTTEN')).toBe(1);

    // Sign out everywhere: the devices go first, then every session.
    const again = await signInWithTotp(a);
    const three = (await remember(a, again))!;
    const againSession = await authenticated(a, again);
    await inRequest(again.sessionToken, () => a.sessions.revokeAllSessions(againSession, a.source));
    expect(await deviceRows(a.userId)).toEqual([]);
    expect((await passwordOnDevice(a, three.deviceToken)).result).toBeNull();
    expect(await auditCount(a.auditToken, 'identity.consumer_security.DEVICES_FORGOTTEN', 'SIGNED_OUT_EVERYWHERE')).toBe(1);
  });

  it('ends when the authenticator it stands for is removed or replaced, when any authenticator is revoked, when the sign-in address changes, after a recovery starts and after a hold', async () => {
    const ends = async (label: string, change: (a: Account) => Promise<void>) => {
      const a = await account();
      const device = (await remember(a, await signInWithTotp(a)))!;
      expect((await passwordOnDevice(a, device.deviceToken)).result, `${label} before`).not.toBeNull();
      await change(a);
      expect((await passwordOnDevice(a, device.deviceToken)).result, label).toBeNull();
    };
    // Removed (Settings, or a recovery, which revokes every authenticator and keeps the password).
    await ends('authenticator revoked', async (a) => {
      await withMailLocale(db.pool, 'en', (c) => c.query("UPDATE identity.mfa_factor SET state='revoked',revoked_at=clock_timestamp() WHERE mfa_factor_id=$1", [a.factorId]));
    });
    // Replaced: a new active authenticator, the old one revoked.
    await ends('authenticator replaced', async (a) => {
      const dek = deks.get(a.userId)!, factorId = randomUUID();
      const secretCiphertext = encrypt(dek, generateTotpSecret(), ['identity', 'mfa_factor.secret_ciphertext', factorId, 'run:none', a.userId, `user-dek:${a.userId}`, '1']);
      await withMailLocale(db.pool, 'en', (c) => c.query("UPDATE identity.mfa_factor SET state='revoked',revoked_at=clock_timestamp() WHERE mfa_factor_id=$1", [a.factorId]));
      await withMailLocale(db.pool, 'en', (c) => c.query("INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at) VALUES($1,$2,'totp',$3,'active',now(),now())",
        [factorId, a.userId, JSON.stringify(secretCiphertext)]));
    });
    // A new sign-in address.
    await ends('sign-in address changed', async (a) => {
      await db.pool.query(`UPDATE identity."user" SET email_ciphertext=$2 WHERE user_id=$1`,
        [a.userId, encrypt(deks.get(a.userId)!, Buffer.from(`moved-${a.userId}@example.test`), ['identity', 'user.email_ciphertext', a.userId, 'run:none', a.userId, `user-dek:${a.userId}`, '1'])]);
    });
    // A recovery started (and ended) since: the gate's epoch moved on.
    await ends('recovery since', async (a) => {
      await db.pool.query('INSERT INTO identity.consumer_recovery_gate(user_id,epoch,active) VALUES($1,1,false) ON CONFLICT(user_id) DO UPDATE SET epoch=identity.consumer_recovery_gate.epoch+1', [a.userId]);
    });
    // A hold since, even once lifted.
    await ends('hold since', async (a) => {
      await db.pool.query('INSERT INTO identity.account_security_hold(user_id,held,security_epoch) VALUES($1,false,1) ON CONFLICT(user_id) DO UPDATE SET security_epoch=identity.account_security_hold.security_epoch+1', [a.userId]);
    });
  });

  it('is held to the account: a held account is never signed in by it (a recovery and an erasure are asked in the same reader)', async () => {
    const a = await account();
    const device = (await remember(a, await signInWithTotp(a)))!;
    await db.pool.query('INSERT INTO identity.account_security_hold(user_id,held,changed_at) VALUES($1,true,now()) ON CONFLICT(user_id) DO UPDATE SET held=true', [a.userId]);
    const ready = async () => (await db.pool.query('SELECT identity.remembered_device_ready_internal($1) r', [a.userId])).rows[0].r as boolean;
    expect(await ready()).toBe(false);
    // A held account's password step itself may be refused; either way the device signs nothing in.
    const held = await begin(a).then(
      (begun) => anonymous(() => begun.sessions.finishOnRememberedDevice({ challengeToken: begun.challengeToken, deviceToken: device.deviceToken }, a.source)),
      () => null);
    expect(held).toBeNull();
  });
});

describe('0208: logins', () => {
  it('grants the API\'s authorization login the four steps, the export worker its reader, and nobody the table or the internals', async () => {
    const holders = async (signature: string) => (await db.pool.query(`SELECT coalesce(pg_get_userbyid(nullif(a.grantee,0)),'PUBLIC') grantee FROM pg_proc p,
      aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure($1) AND a.privilege_type='EXECUTE' AND a.grantee<>p.proowner ORDER BY 1`, [signature])).rows.map((row) => row.grantee as string);
    for (const signature of ['identity.remember_device(jsonb,jsonb)', 'identity.complete_remembered_device_login(jsonb,jsonb)', 'identity.forget_remembered_devices(jsonb,jsonb)', 'identity.read_remembered_devices(jsonb)'])
      expect(await holders(signature), signature).toEqual(['debateai_authorization_runtime']);
    expect(await holders('identity.read_data_export_remembered_devices(uuid,uuid)')).toEqual(['debateai_data_export_worker']);
    expect(await holders('identity.remembered_device_ready_internal(uuid)')).toEqual([]);
    expect(await holders('identity.lock_remembered_device_challenge_internal(jsonb)')).toEqual([]);
    await expect(runtime.query('SELECT count(*) FROM identity.remembered_device')).rejects.toThrow(/permission denied/u);
  });
});
