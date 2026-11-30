import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthMethodsResponseSchema, EMAIL_SIGN_IN_CODE_LIFETIME_SECONDS, LoginContinuationResponseSchema, StepUpResponseSchema } from '@debateai/contract';
import { createPool, migrate, outsideRequestScope, PostgresConsumerAuthRepository, PostgresConsumerSecurityRepository, PostgresEmailSignInMailRepository, PostgresEmailSignInRepository,
  PostgresSessionRepository, runInRequestScope, setRequestCredential, type Pool } from '@debateai/db';
import { Argon2WorkerPool, createEmailBlindIndex, encrypt, generateRecoveryCode, generateTotpSecret, hashPassword, hashRecoveryCode, hashToken, totpCodeAtStep, type AuditContextHasher } from '@debateai/crypto';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { ConsumerSecurityService } from '../../apps/api/src/consumer-security.js';
import { ConsumerWebAuthnService } from '../../apps/api/src/consumer-webauthn.js';
import { EmailSignInMailWorker } from '../../apps/api/src/email-sign-in-mail.js';
import type { ConsumerSecurityNoticeKind } from '../../apps/api/src/mail-channel.js';
import { SessionService, type AuthenticatedSession } from '../../apps/api/src/sessions.js';
import { withMailLocale } from '../../packages/db/src/mail-locale.js';
import { consumerFixture, origin, rpId, b64 } from '../support/consumerWebAuthnFixtures.js';
import { createSystemTwin } from '../support/rls-logins.js';
import { startTestDatabase, type TestDatabase } from '../support/testDatabase.js';

/**
 * 0200 on real PostgreSQL: after the password, a code mailed to the account's sign-in address finishes the sign-in. The
 * services run as the API runs them (the authorization login inside a request, its system twin for the mail worker), the
 * code is read from the mail the worker hands its sender, and the database's own rows are checked: the code's keyed hash
 * and limits, the sign-in's end, the "new sign-in" notices, the Settings switch and its confirmation, and the row that
 * says what signed each session in. Times are moved in the database; nothing sleeps.
 */
let db: TestDatabase, runtime: Pool, runtimeSystem: Pool, scopedRuntime: Pool, argon2: Argon2WorkerPool, passwordHash: string;
const PASSWORD = 'Strong fixture password 123!';
const audit = { hashSourceIp: async () => 'ab'.repeat(32), hashUserAgent: async () => 'cd'.repeat(32) } as unknown as AuditContextHasher;
const mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value), authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), blindKey = Buffer.alloc(32, 7);
const sessionPolicy = sessionPolicyFromValue(SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);
const deks = new Map<string, Buffer>();
const users = { load: async (id: string) => { const dek = deks.get(id); if (dek === undefined) throw new Error('NO_DEK'); return Buffer.from(dek); } };
type SentCode = Readonly<{ to: string; templateId: string; locale: string; params: Readonly<Record<string, string>>; messageId?: string }>;
type SentNotice = Readonly<{ recipient: string; eventKind: ConsumerSecurityNoticeKind; happenedAt: Date }>;
const sentCodes: SentCode[] = [], sentNotices: SentNotice[] = [], diagnostics: string[] = [];
let worker: EmailSignInMailWorker;
let sequence = 0;
const token = () => b64(randomBytes(32));
const inRequest = <T>(sessionToken: string, work: () => Promise<T>): Promise<T> => runInRequestScope(() => { setRequestCredential(sessionToken); return work(); });
const anonymous = <T>(work: () => Promise<T>): Promise<T> => runInRequestScope(work);

beforeAll(async () => {
  db = await startTestDatabase();
  await migrate(db.pool);
  await db.pool.query("CREATE ROLE emailed_code_runtime LOGIN PASSWORD 'emailed-code-test-only' IN ROLE debateai_authorization_runtime");
  const url = new URL(db.connectionString);
  url.username = 'emailed_code_runtime';
  url.password = 'emailed-code-test-only';
  runtime = createPool(url.toString());
  runtimeSystem = createPool(await createSystemTwin(db, 'emailed_code_runtime_system', ['debateai_authorization_runtime']));
  scopedRuntime = createPool(url.toString(), { crossAccount: runtimeSystem });
  argon2 = new Argon2WorkerPool({ workers: 1 });
  await argon2.ready();
  passwordHash = await hashPassword(argon2, PASSWORD, authPolicy.password.argon2id);
  worker = new EmailSignInMailWorker({ repository: new PostgresEmailSignInMailRepository(runtimeSystem), users: users as never,
    codeSender: { sendTemplated: async (mail) => { sentCodes.push(mail as SentCode); } },
    noticeSender: { sendConsumerSecurityNotice: async (mail) => { sentNotices.push(mail); } },
    leaseMs: 10_000, reportDiagnostic: (code) => { diagnostics.push(code); } });
}, 120000);
afterAll(async () => { await argon2?.close(); await scopedRuntime?.end(); await runtimeSystem?.end(); await runtime?.end(); await db?.stop(); });

type Options = Readonly<{ passkey?: boolean; totp?: boolean; recoveryCode?: boolean }>;
/** An active account with a password, a verified sign-in address and a verified recovery address, and the methods asked for. */
async function account(options: Options = {}) {
  const userId = randomUUID(), dek = randomBytes(32), email = `emailed-code-${userId}@example.test`, backup = `backup-${userId}@example.test`, first = consumerFixture();
  deks.set(userId, dek);
  const source = { ip: `198.51.100.${(++sequence % 250) + 1}`, userAgent: `emailed-code-${sequence}`, requestId: randomUUID(), countryCode: 'RO', mailLocale: 'en' };
  const aad = (field: string) => ['identity', field, userId, 'run:none', userId, `user-dek:${userId}`, '1'] as const;
  const cipher = encrypt(dek, Buffer.from(email), [...aad('user.email_ciphertext')]);
  const backupCipher = encrypt(dek, Buffer.from(backup), [...aad('user.recovery_email_ciphertext')]);
  const ownerRef = (await db.pool.query(`INSERT INTO identity."user"(user_id,email_blind_index,email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at) VALUES($1::uuid,$2,$3,$4,$1::text,'active',now()) RETURNING owner_ref`,
    [userId, createEmailBlindIndex(blindKey, email), cipher, passwordHash])).rows[0].owner_ref as string;
  await db.pool.query(`INSERT INTO identity.channel_binding(channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,$2,'email',$3,'verified',now(),now()),($4,$2,'recovery_email',$5,'verified',now(),now())`,
    [randomUUID(), userId, cipher, randomUUID(), backupCipher]);
  const code = generateRecoveryCode(1);
  if (options.recoveryCode !== false) {
    await db.pool.query('INSERT INTO identity.recovery_code(recovery_code_id,user_id,code_slot,code_hash,created_at) VALUES($1,$2,1,$3,now())',
      [randomUUID(), userId, await hashRecoveryCode(argon2, code, mfaPolicy.recoveryCodes.argon2id)]);
  }
  if (options.passkey !== false) {
    await db.pool.query('INSERT INTO identity.consumer_passkey_subject VALUES($1,$2)', [userId, first.handle]);
    await withMailLocale(db.pool, 'en', (c) => c.query(`INSERT INTO identity.consumer_passkey_credential(user_id,credential_id,public_key,signature_counter,device_type,backed_up,rp_id,origin) VALUES($1,$2,$3,0,'multiDevice',true,$4,$5)`,
      [userId, first.credentialId, b64(first.k.wire), rpId, origin]));
  }
  const secret = generateTotpSecret(), factorId = randomUUID();
  if (options.totp === true) {
    const secretCiphertext = encrypt(dek, secret, ['identity', 'mfa_factor.secret_ciphertext', factorId, 'run:none', userId, `user-dek:${userId}`, '1']);
    await withMailLocale(db.pool, 'en', (c) => c.query("INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at) VALUES($1,$2,'totp',$3,'active',now()-interval '1 minute',now()-interval '1 minute')",
      [factorId, userId, JSON.stringify(secretCiphertext)]));
  }
  // The notices the fixture's own inserts queued are not this step's.
  await db.pool.query('DELETE FROM identity.consumer_security_notice WHERE user_id=$1', [userId]);
  const queued: number[] = [];
  const sessions = await SessionService.create({ repository: new PostgresSessionRepository(scopedRuntime, audit), riskSignals: { recordForSession: async () => 'recorded' } as never,
    onRiskSignalFailure: () => undefined, dekStore: users as never, argon2, authPolicy, mfaPolicy, sessionPolicy, blindIndexKey: blindKey, dummyPasswordHash: passwordHash,
    emailCodes: { repository: new PostgresEmailSignInRepository(scopedRuntime, audit), onQueued: () => { queued.push(Date.now()); } } });
  const emailCodes = new PostgresEmailSignInRepository(scopedRuntime, audit);
  const passkeys = new ConsumerWebAuthnService(new PostgresConsumerAuthRepository(scopedRuntime, audit), sessions.consumerProducer(), { publicAppUrl: origin });
  const security = new ConsumerSecurityService(new PostgresConsumerSecurityRepository(scopedRuntime, audit), sessions.consumerProducer(),
    { publicAppUrl: origin, argon2, mfaPolicy, authPolicy, emailCodes });
  const auditToken = (await db.pool.query('SELECT audit_token::text t FROM identity."user" WHERE user_id=$1', [userId])).rows[0].t as string;
  return { userId, ownerRef, auditToken, email, backup, code, first, secret, factorId, source, sessions, emailCodes, passkeys, security, queued };
}
type Account = Awaited<ReturnType<typeof account>>;

const begin = (a: Account, source = a.source) => anonymous(() => a.sessions.beginLogin({ email: a.email, password: PASSWORD }, source));
const send = (a: Account, challengeToken: string, source = a.source) => anonymous(() => a.sessions.sendEmailCode({ challengeToken }, source));
const complete = (a: Account, challengeToken: string, code: string, source = a.source) => anonymous(() => a.sessions.completeEmailCodeLogin({ challengeToken, code }, source));
/** The worker's pass, then the last code mailed to the account's sign-in address. */
async function mailedCode(a: Account): Promise<string> {
  await worker.reconcile();
  const mail = sentCodes.filter((entry) => entry.to === a.email).at(-1);
  if (mail === undefined) throw new Error('NO_CODE_MAILED');
  return mail.params.code!;
}
/** The authenticator's code now, accepted once more: a test signs in and confirms within one 30-second step. */
async function freshTotp(a: Account): Promise<string> {
  await db.pool.query('UPDATE identity.mfa_factor SET last_accepted_step=NULL WHERE mfa_factor_id=$1', [a.factorId]);
  return totpCodeAtStep(a.secret, Math.floor(Date.now() / 30_000));
}
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');
const challengeRow = async (challengeToken: string) => (await db.pool.query('SELECT login_challenge_id::text id,created_at,expires_at,consumed_at FROM identity.login_challenge WHERE token_hash=$1',
  [hashToken('login-challenge', challengeToken)])).rows[0];
const codeRows = async (userId: string) => (await db.pool.query('SELECT code_id::text,login_challenge_id::text,code_hash,sent_at,expires_at,tries,ended_at,end_reason FROM identity.email_sign_in_code WHERE user_id=$1 ORDER BY sent_at',
  [userId])).rows;
const mailRows = async (userId: string) => (await db.pool.query(`SELECT m.kind,b.channel_type,m.payload_ciphertext,m.sent_at,m.dead_at FROM identity.email_sign_in_mail m JOIN identity.channel_binding b USING(channel_binding_id)
  WHERE m.user_id=$1 ORDER BY m.created_at,b.channel_type`, [userId])).rows;
const stepOf = async (sessionId: string) => (await db.pool.query('SELECT first_step,second_step,passkey_id::text FROM identity.session_sign_in_step WHERE session_id=$1', [sessionId])).rows[0] ?? null;
const sessionIdOf = async (sessionToken: string) => (await db.pool.query('SELECT session_id::text id FROM identity.session WHERE token_hash=$1', [hashToken('session', sessionToken)])).rows[0]?.id as string;
const auditCount = async (actor: string, eventType: string, justification?: string) => (await db.pool.query(
  'SELECT count(*)::int n FROM identity.audit_event WHERE actor_key_ref=$1 AND event_type=$2 AND ($3::text IS NULL OR justification=$3)', [actor, eventType, justification ?? null])).rows[0].n as number;
async function signInWithTotp(a: Account): Promise<Readonly<{ token: string; csrf: string; session: AuthenticatedSession }>> {
  const begun = await begin(a);
  const code = await freshTotp(a);
  const done = await anonymous(() => a.sessions.completeLogin({ challengeToken: begun.challengeToken, code }, a.source));
  const session = await inRequest(done.sessionToken, () => a.sessions.authenticate(done.sessionToken, a.source));
  if (session === null) throw new Error('NO_SESSION');
  return { token: done.sessionToken, csrf: done.csrfToken, session };
}
async function signInWithCode(a: Account): Promise<Readonly<{ token: string; session: AuthenticatedSession }>> {
  const begun = await begin(a);
  await send(a, begun.challengeToken);
  const done = await complete(a, begun.challengeToken, await mailedCode(a));
  const session = await inRequest(done.sessionToken, () => a.sessions.authenticate(done.sessionToken, a.source));
  if (session === null) throw new Error('NO_SESSION');
  return { token: done.sessionToken, session };
}

describe('0200: the methods offered after the password', () => {
  it('offers email_code last, to every account with a password, and never in place of the others', async () => {
    const a = await account({ totp: true });
    const begun = await begin(a);
    expect(begun.availableMethods).toEqual(['passkey', 'totp', 'recovery_code', 'email_code']);
    expect(LoginContinuationResponseSchema.parse({ status: 'mfa_required', challenge_token: begun.challengeToken, available_methods: begun.availableMethods }).available_methods).toHaveLength(4);
  });

  it('lets an account whose only way in is an emailed code sign in with one', async () => {
    const a = await account({ passkey: false, recoveryCode: false });
    const begun = await begin(a);
    expect(begun.availableMethods).toEqual(['email_code']);
    // No authenticator app: the sign-in's row names none, and a six-digit guess at the authenticator branch is refused as before.
    expect((await db.pool.query('SELECT mfa_factor_id FROM identity.login_challenge WHERE token_hash=$1', [hashToken('login-challenge', begun.challengeToken)])).rows[0].mfa_factor_id).toBeNull();
    await expect(anonymous(() => a.sessions.completeLogin({ challengeToken: begun.challengeToken, code: '123456' }, a.source))).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    const fresh = await begin(a);
    await send(a, fresh.challengeToken);
    const done = await complete(a, fresh.challengeToken, await mailedCode(a));
    expect(await stepOf(await sessionIdOf(done.sessionToken))).toEqual({ first_step: 'PASSWORD', second_step: 'EMAIL_CODE', passkey_id: null });
    // An account whose sign-in address is not a verified one is never offered a code: it would prove no mailbox.
    await db.pool.query("UPDATE identity.channel_binding SET address_ciphertext='{}'::jsonb WHERE user_id=$1 AND channel_type='email'", [a.userId]);
    expect((await db.pool.query('SELECT identity.email_code_state_internal($1) s', [a.userId])).rows[0].s).toBe('not_offered');
    expect((await runtime.query('SELECT identity.read_secure_login_identity_v2($1) v', [createEmailBlindIndex(blindKey, a.email)])).rows[0].v).toBeNull();
  });

  it('never offers or sends a code to an account that is or was staff', async () => {
    const a = await account({ totp: true });
    await db.pool.query("INSERT INTO identity.staff_webauthn_metadata(mfa_factor_id,user_id,user_handle_sha256) VALUES($1,$2,$3)", [a.factorId, a.userId, `sha256:${'5'.repeat(64)}`]);
    const begun = await begin(a);
    expect(begun.availableMethods).not.toContain('email_code');
    await expect(send(a, begun.challengeToken)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(await codeRows(a.userId)).toEqual([]);
    const s = await signInWithTotp(a);
    expect((await inRequest(s.token, () => a.security.authMethods(s.session))).email_codes).toBe('not_offered');
  });

  it('the older reader and first row are unchanged, for the release before', async () => {
    const a = await account({ totp: true });
    expect((await runtime.query('SELECT identity.read_secure_login_identity($1) v', [createEmailBlindIndex(blindKey, a.email)])).rows[0].v.availableMethods).toEqual(['passkey', 'totp', 'recovery_code']);
    const only = await account({ passkey: false, recoveryCode: false });
    expect((await runtime.query('SELECT identity.read_secure_login_identity($1) v', [createEmailBlindIndex(blindKey, only.email)])).rows[0].v).toBeNull();
  });
});

describe('0200: asking for a code', () => {
  it('is refused, alike and with nothing written, for a provider first step, a held account, codes switched off, and a spent, expired or other browser\'s sign-in', async () => {
    const refused = async (a: Account, challengeToken: string, source = a.source) => {
      await expect(send(a, challengeToken, source)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
      expect(await codeRows(a.userId)).toEqual([]);
      expect(await mailRows(a.userId)).toEqual([]);
    };
    // A provider's first step: the mailbox is often that same provider account.
    const a = await account();
    const social = randomUUID(), providerToken = token();
    await db.pool.query(`INSERT INTO identity.social_identity(social_identity_id,user_id,provider,issuer,app_scope,subject,configuration) VALUES($1,$2,'google','https://accounts.google.com','app',$3,$4)`,
      [social, a.userId, `subject-${social}`, `sha256:${'a'.repeat(64)}`]);
    const binding = (a.sessions.consumerProducer()).bindingHash(a.source);
    await db.pool.query(`INSERT INTO identity.login_challenge(login_challenge_id,user_id,token_hash,binding_hash,password_hash_snapshot,created_at,expires_at,first_step,social_identity_id,social_configuration,social_cookie_hash,social_security_epoch)
      VALUES($1,$2,$3,$4,NULL,clock_timestamp(),clock_timestamp()+interval '5 minutes','PROVIDER',$5,$6,$7,0)`,
      [randomUUID(), a.userId, hashToken('login-challenge', providerToken), binding, social, `sha256:${'a'.repeat(64)}`, `sha256:${'b'.repeat(64)}`]);
    await refused(a, providerToken);
    // A held account.
    const b = await account(), held = await begin(b);
    await db.pool.query('INSERT INTO identity.account_security_hold(user_id,held,security_epoch) VALUES($1,true,1)', [b.userId]);
    await refused(b, held.challengeToken);
    // Codes switched off in Settings.
    const c = await account({ totp: true }), s = await signInWithTotp(c), off = await begin(c);
    expect(await inRequest(s.token, () => c.security.switchOffEmailCodes({}, s.session, c.source))).toEqual({ email_codes: 'off' });
    await refused(c, off.challengeToken);
    expect((await begin(c)).availableMethods).not.toContain('email_code');
    // A spent sign-in, an expired one, another browser's, and a made-up token.
    const d = await account({ totp: true }), spent = await begin(d);
    const dCode = await freshTotp(d);
    await anonymous(() => d.sessions.completeLogin({ challengeToken: spent.challengeToken, code: dCode }, d.source));
    await refused(d, spent.challengeToken);
    const e = await account(), expired = await begin(e);
    await db.pool.query("UPDATE identity.login_challenge SET created_at=created_at-interval '6 minutes',expires_at=clock_timestamp()-interval '1 second' WHERE token_hash=$1", [hashToken('login-challenge', expired.challengeToken)]);
    await refused(e, expired.challengeToken);
    const f = await account(), elsewhere = await begin(f);
    await refused(f, elsewhere.challengeToken, { ...f.source, userAgent: 'another browser' });
    await refused(f, token());
    // The same sign-in from its own browser is sent a code: the refusals above were the conditions, not the fixture.
    expect((await send(f, elsewhere.challengeToken)).expiresAt).toBeInstanceOf(Date);
  });

  it('keeps only a keyed hash, ties the code to its sign-in, seals it for the mail, wakes the worker, and erases the sealed copy once sent', async () => {
    const a = await account();
    const begun = await begin(a), before = await challengeRow(begun.challengeToken);
    const sent = await send(a, begun.challengeToken);
    expect(a.queued).toHaveLength(1);
    const [row] = await codeRows(a.userId);
    expect(row.login_challenge_id).toBe(before.id);
    expect(row.code_hash).toHaveLength(32);
    expect(row.tries).toBe(0);
    // The sign-in now ends with its code, 10 minutes after the send.
    const after = await challengeRow(begun.challengeToken);
    expect(after.expires_at.getTime()).toBe(row.expires_at.getTime());
    expect(row.expires_at.getTime() - row.sent_at.getTime()).toBe(EMAIL_SIGN_IN_CODE_LIFETIME_SECONDS * 1000);
    expect(sent.expiresAt.getTime()).toBe(row.expires_at.getTime());
    expect(sent.resendAfter!.getTime() - row.sent_at.getTime()).toBe(60_000);
    // One mail, to the sign-in address only, its code sealed until the worker sends it.
    const queuedMail = await mailRows(a.userId);
    expect(queuedMail.map((m) => [m.kind, m.channel_type, m.payload_ciphertext === null, m.sent_at === null])).toEqual([['CODE', 'email', false, true]]);
    expect(Object.keys(queuedMail[0].payload_ciphertext).sort()).toEqual(['ct', 'keyId', 'nonce', 'tag', 'v']);
    const code = await mailedCode(a);
    expect(code).toMatch(/^\d{6}$/u);
    expect(JSON.stringify(queuedMail[0].payload_ciphertext)).not.toContain(code);
    expect(sentCodes.filter((m) => m.to === a.email)).toEqual([expect.objectContaining({ templateId: 'SIGN_IN_CODE', locale: 'en', params: { code } })]);
    expect(sentCodes.some((m) => m.to === a.backup)).toBe(false);
    const done = await mailRows(a.userId);
    expect(done.map((m) => [m.kind, m.payload_ciphertext, m.sent_at === null])).toEqual([['CODE', null, false]]);
    // The audit row of the send names the account, not the code.
    expect(await auditCount(a.auditToken, 'identity.login.email_code_sent')).toBe(1);
  });

  it('moves the sign-in\'s end with each code and never past 20 minutes after the sign-in began', async () => {
    const a = await account();
    const begun = await begin(a);
    await db.pool.query("UPDATE identity.login_challenge SET created_at=created_at-interval '15 minutes' WHERE token_hash=$1", [hashToken('login-challenge', begun.challengeToken)]);
    const sent = await send(a, begun.challengeToken);
    const row = await challengeRow(begun.challengeToken), [code] = await codeRows(a.userId);
    expect(row.expires_at.getTime()).toBe(row.created_at.getTime() + 20 * 60_000);
    expect(code.expires_at.getTime()).toBe(row.expires_at.getTime());
    expect(code.expires_at.getTime() - code.sent_at.getTime()).toBeLessThan(10 * 60_000);
    // Less than a minute would be left at the next send: no resend is offered.
    expect(sent.resendAfter === null || sent.resendAfter.getTime() < sent.expiresAt.getTime()).toBe(true);
  });

  it('answers 60 seconds apart at most, three codes a sign-in and ten an account a day; a new code ends the one before', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    const firstCode = await mailedCode(a);
    // Too soon.
    await expect(send(a, begun.challengeToken)).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    const move = () => db.pool.query("UPDATE identity.email_sign_in_code SET sent_at=sent_at-interval '61 seconds',expires_at=expires_at-interval '61 seconds' WHERE user_id=$1", [a.userId]);
    await move();
    const second = await send(a, begun.challengeToken);
    expect(second.resendAfter).not.toBeNull();
    const rows = await codeRows(a.userId);
    expect(rows.map((r) => r.end_reason)).toEqual(['REPLACED', null]);
    // The first code no longer works: only the newest is compared.
    const secondCode = await mailedCode(a);
    if (secondCode !== firstCode) await expect(complete(a, begun.challengeToken, firstCode)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await move();
    const third = await send(a, begun.challengeToken);
    expect(third.resendAfter).toBeNull();
    await move();
    await expect(send(a, begun.challengeToken)).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    expect(await codeRows(a.userId)).toHaveLength(3);
    // Ten an account in any 24 hours: seven more from earlier sign-ins today make ten, so a new sign-in is refused.
    for (let index = 0; index < 7; index++) {
      await db.pool.query(`WITH t AS (SELECT clock_timestamp()-make_interval(hours=>$5) AS at)
        INSERT INTO identity.email_sign_in_code(code_id,user_id,login_challenge_id,code_hash,sent_at,expires_at,ended_at,end_reason)
        SELECT $1,$2,$3,$4,at,at+interval '10 minutes',at,'REPLACED' FROM t`,
        [randomUUID(), a.userId, randomUUID(), randomBytes(32), index + 1]);
    }
    const next = await begin(a);
    await expect(send(a, next.challengeToken)).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    // A day later the oldest no longer counts.
    await db.pool.query("UPDATE identity.email_sign_in_code SET sent_at=sent_at-interval '24 hours',expires_at=expires_at-interval '24 hours',ended_at=coalesce(ended_at,clock_timestamp()-interval '24 hours'),end_reason=coalesce(end_reason,'REPLACED') WHERE user_id=$1 AND sent_at<clock_timestamp()-interval '6 hours'", [a.userId]);
    expect((await send(a, next.challengeToken)).expiresAt).toBeInstanceOf(Date);
  });
});

describe('0200: finishing the sign-in with the code', () => {
  it('signs in with the right code: one session marked EMAIL_CODE, the code and the sign-in spent, and "a new sign-in" to both addresses', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    const code = await mailedCode(a);
    const done = await complete(a, begun.challengeToken, code);
    expect(done.status).toBe('authenticated');
    expect(done.session).toMatchObject({ asker_id: `owner:${a.ownerRef}`, ownership_provenance: 'server_session' });
    const sessionId = await sessionIdOf(done.sessionToken);
    expect(await inRequest(done.sessionToken, () => a.sessions.authenticate(done.sessionToken, a.source))).not.toBeNull();
    expect(await stepOf(sessionId)).toEqual({ first_step: 'PASSWORD', second_step: 'EMAIL_CODE', passkey_id: null });
    // The same lifetimes as every sign-in: the session's last full proof is now.
    const session = (await db.pool.query('SELECT created_at,last_mfa_at,idle_expires_at,absolute_expires_at FROM identity.session WHERE session_id=$1', [sessionId])).rows[0];
    expect(session.last_mfa_at.getTime()).toBe(session.created_at.getTime());
    expect(session.absolute_expires_at.getTime()).toBeLessThanOrEqual(session.created_at.getTime() + 720 * 3600_000);
    expect((await codeRows(a.userId)).map((r) => [r.end_reason, r.tries])).toEqual([['USED', 1]]);
    expect((await challengeRow(begun.challengeToken)).consumed_at).not.toBeNull();
    expect(await auditCount(a.auditToken, 'identity.session.created', 'EMAIL_CODE')).toBe(1);
    // The notices: one per verified address, sent by the worker, with the sign-in's time.
    expect((await mailRows(a.userId)).filter((m) => m.kind === 'NEW_SIGN_IN').map((m) => m.channel_type)).toEqual(['email', 'recovery_email']);
    expect(a.queued.length).toBe(2);
    await worker.reconcile();
    const notices = sentNotices.filter((n) => n.recipient === a.email || n.recipient === a.backup);
    expect(notices.map((n) => [n.recipient, n.eventKind]).sort()).toEqual([[a.backup, 'NEW_SIGN_IN'], [a.email, 'NEW_SIGN_IN']].sort());
    expect(Math.abs(notices[0]!.happenedAt.getTime() - session.created_at.getTime())).toBeLessThan(1000);
    // Spent: the code and the sign-in work once.
    await expect(complete(a, begun.challengeToken, code)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await expect(send(a, begun.challengeToken)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
  });

  it('refuses the code in another browser, and a code after its 10 minutes', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    const code = await mailedCode(a);
    await expect(complete(a, begun.challengeToken, code, { ...a.source, userAgent: 'another browser' })).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await db.pool.query("UPDATE identity.email_sign_in_code SET sent_at=sent_at-interval '11 minutes',expires_at=expires_at-interval '11 minutes' WHERE user_id=$1", [a.userId]);
    await expect(complete(a, begun.challengeToken, code)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(await db.pool.query('SELECT 1 FROM identity.session WHERE user_id=$1', [a.userId])).toMatchObject({ rowCount: 0 });
  });

  it('ends a code at its fifth wrong try, so the sixth try, with the right code, fails', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    const code = await mailedCode(a);
    for (let index = 0; index < 4; index++) await expect(complete(a, begun.challengeToken, wrong(code))).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await expect(complete(a, begun.challengeToken, wrong(code))).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    expect((await codeRows(a.userId)).map((r) => [r.tries, r.end_reason])).toEqual([[5, 'TOO_MANY_TRIES']]);
    await expect(complete(a, begun.challengeToken, code)).rejects.toMatchObject({ code: expect.stringMatching(/^(?:AUTH_CREDENTIALS_INVALID|MFA_RATE_LIMITED)$/u) });
    expect(await db.pool.query('SELECT 1 FROM identity.session WHERE user_id=$1', [a.userId])).toMatchObject({ rowCount: 0 });
    expect(await auditCount(a.auditToken, 'identity.session.created', 'EMAIL_CODE')).toBe(0);
  });

  it('counts each try before it compares, so a burst of parallel wrong tries never passes five', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    const binding = a.sessions.consumerProducer().bindingHash(a.source), challengeHash = hashToken('login-challenge', begun.challengeToken);
    const material = () => ({ sessionId: randomUUID(), sessionTokenHash: hashToken('session', token()), csrfTokenHash: hashToken('csrf', token()),
      sessionBindingContext: { user_agent_hash: binding }, idleExpiresAt: new Date(Date.now() + 3600_000), absoluteExpiresAt: new Date(Date.now() + 7200_000) });
    const results = await Promise.all(Array.from({ length: 12 }, () => anonymous(() => a.emailCodes.completeLogin({ challengeHash, bindingHash: binding,
      codeHash: randomBytes(32).toString('hex'), material: material() }, a.source))));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 'WRONG')).toHaveLength(4);
    expect(statuses.filter((s) => s === 'TOO_MANY_TRIES')).toHaveLength(1);
    expect(statuses.filter((s) => s === 'INVALID')).toHaveLength(7);
    expect((await codeRows(a.userId)).map((r) => [r.tries, r.end_reason])).toEqual([[5, 'TOO_MANY_TRIES']]);
  });

  it('still signs in with the authenticator app while an emailed code of the same sign-in is waiting', async () => {
    const a = await account({ totp: true });
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    await mailedCode(a);
    const totp = await freshTotp(a);
    const done = await anonymous(() => a.sessions.completeLogin({ challengeToken: begun.challengeToken, code: totp }, a.source));
    expect(await stepOf(await sessionIdOf(done.sessionToken))).toEqual({ first_step: 'PASSWORD', second_step: 'TOTP', passkey_id: null });
    // The sign-in is spent, so its code is useless now.
    await expect(complete(a, begun.challengeToken, await mailedCode(a))).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(await db.pool.query('SELECT 1 FROM identity.session WHERE user_id=$1', [a.userId])).toMatchObject({ rowCount: 1 });
  });
});

describe('0200: what signed each session in', () => {
  it('marks a session made by a recovery code, by an authenticator app, by a passkey after the password and by a passkey alone', async () => {
    const a = await account({ totp: true });
    const recovery = await begin(a);
    const byCode = await anonymous(() => a.sessions.completeLogin({ challengeToken: recovery.challengeToken, code: a.code }, a.source));
    expect(await stepOf(await sessionIdOf(byCode.sessionToken))).toEqual({ first_step: 'PASSWORD', second_step: 'RECOVERY_CODE', passkey_id: null });
    const b = await account({ totp: true });
    const byApp = await signInWithTotp(b);
    expect(await stepOf(byApp.session.session.session_id)).toEqual({ first_step: 'PASSWORD', second_step: 'TOTP', passkey_id: null });
    const passkeyId = (await db.pool.query('SELECT consumer_credential_id::text id FROM identity.consumer_passkey_credential WHERE user_id=$1', [b.userId])).rows[0].id as string;
    // A passkey after the password.
    const continuation = await begin(b);
    const options = await anonymous(() => b.passkeys.beginPasskeyLogin({ continuation_token: continuation.challengeToken }, b.source));
    const viaPassword = await anonymous(() => b.passkeys.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential: b.first.assertion(options.options.challenge, { counter: 1 }) }, b.source));
    expect(await stepOf(await sessionIdOf(viaPassword.sessionToken))).toEqual({ first_step: 'PASSWORD', second_step: 'PASSKEY', passkey_id: passkeyId });
    // A passkey alone.
    const discoverable = await anonymous(() => b.passkeys.beginPasskeyLogin({}, b.source));
    const alone = await anonymous(() => b.passkeys.completePasskeyLogin({ challenge_handle: discoverable.challenge_handle, credential: b.first.assertion(discoverable.options.challenge, { counter: 2 }) }, b.source));
    expect(await stepOf(await sessionIdOf(alone.sessionToken))).toEqual({ first_step: 'PASSKEY', second_step: 'PASSKEY', passkey_id: passkeyId });
    // The database's reader for the next step answers the same; an older session (no row) answers null.
    expect((await db.pool.query('SELECT identity.read_session_sign_in_step_internal($1) v', [await sessionIdOf(alone.sessionToken)])).rows[0].v).toMatchObject({ firstStep: 'PASSKEY', secondStep: 'PASSKEY', passkeyId });
    const older = randomUUID();
    await db.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
      VALUES($1,$2,$3,$4,'{}',now(),now(),now()+interval '1 hour',now()+interval '1 day',now())`, [older, b.userId, hashToken('session', token()), hashToken('csrf', token())]);
    expect((await db.pool.query('SELECT identity.read_session_sign_in_step_internal($1) v', [older])).rows[0].v).toBeNull();
  });

  it('cannot be written or changed by any login, and keeps its row as written', async () => {
    const a = await account();
    const { session } = await signInWithCode(a);
    for (const role of ['debateai_runtime', 'debateai_authorization_runtime', 'debateai_billing_runtime', 'debateai_rls_all_accounts', 'debateai_erasure_runtime', 'debateai_data_export_worker']) {
      for (const table of ['identity.session_sign_in_step', 'identity.email_sign_in_code', 'identity.email_sign_in_mail', 'identity.email_code_grant', 'identity.email_code_setting']) {
        expect((await db.pool.query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') v", [role, table])).rows[0].v, `${role} ${table}`).toBe(false);
      }
      expect((await db.pool.query("SELECT has_function_privilege($1,'identity.record_session_sign_in_internal(uuid,text,text,uuid)','EXECUTE') v", [role])).rows[0].v, role).toBe(false);
      expect((await db.pool.query("SELECT has_function_privilege($1,'identity.read_session_sign_in_step_internal(uuid)','EXECUTE') v", [role])).rows[0].v, role).toBe(false);
    }
    await expect(db.pool.query("UPDATE identity.session_sign_in_step SET second_step='PASSKEY' WHERE session_id=$1", [session.session.session_id])).rejects.toThrow(/rejects UPDATE/u);
  });
});

describe('0200: the switch in Settings', () => {
  it('switches off with the session alone, ends a live code and stops offering codes', async () => {
    const a = await account({ totp: true });
    const s = await signInWithTotp(a);
    expect((await inRequest(s.token, () => a.security.authMethods(s.session))).email_codes).toBe('on');
    // A code waiting in another browser's sign-in.
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    const code = await mailedCode(a);
    const answer = await inRequest(s.token, () => a.security.switchOffEmailCodes({}, s.session, a.source));
    expect(answer).toEqual({ email_codes: 'off' });
    expect((await codeRows(a.userId)).map((r) => r.end_reason)).toEqual(['SWITCHED_OFF']);
    await expect(complete(a, begun.challengeToken, code)).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect((await begin(a)).availableMethods).toEqual(['passkey', 'totp', 'recovery_code']);
    const methods = await inRequest(s.token, () => a.security.authMethods(s.session));
    expect(AuthMethodsResponseSchema.parse(methods).email_codes).toBe('off');
    expect(await auditCount(a.auditToken, 'identity.consumer_security.EMAIL_CODES_OFF')).toBe(1);
    // A second switch-off changes nothing.
    const changed = (await db.pool.query('SELECT changed_at FROM identity.email_code_setting WHERE user_id=$1', [a.userId])).rows[0].changed_at;
    expect(await inRequest(s.token, () => a.security.switchOffEmailCodes({}, s.session, a.source))).toEqual({ email_codes: 'off' });
    expect((await db.pool.query('SELECT changed_at FROM identity.email_code_setting WHERE user_id=$1', [a.userId])).rows[0].changed_at).toEqual(changed);
  });

  it('switches back on only with an ENABLE_EMAIL_CODES grant from a password and authenticator code confirmation', async () => {
    const a = await account({ totp: true });
    const s = await signInWithTotp(a);
    await inRequest(s.token, () => a.security.switchOffEmailCodes({}, s.session, a.source));
    // No grant, a made-up one, and another action's grant: all refused, still off.
    await expect(inRequest(s.token, () => a.security.switchOnEmailCodes({ step_up_grant: token() }, s.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    await expect(inRequest(s.token, () => a.security.switchOnEmailCodes({}, s.session, a.source))).rejects.toMatchObject({ code: 'AUTH_INPUT_INVALID' });
    const otherCode = await freshTotp(a);
    const other = await inRequest(s.token, () => a.sessions.stepUp({ session: s.session, password: PASSWORD, code: otherCode, authorization: { action: 'ADD_PASSKEY' } }, a.source));
    const otherSession = await inRequest(other.sessionToken, () => a.sessions.authenticate(other.sessionToken, a.source));
    await expect(inRequest(other.sessionToken, () => a.security.switchOnEmailCodes({ step_up_grant: other.grantToken }, otherSession!, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    expect((await db.pool.query('SELECT enabled FROM identity.email_code_setting WHERE user_id=$1', [a.userId])).rows[0].enabled).toBe(false);
    // The confirmation for ENABLE_EMAIL_CODES.
    const confirmCode = await freshTotp(a);
    const confirmed = await inRequest(other.sessionToken, () => a.sessions.stepUp({ session: otherSession!, password: PASSWORD,
      code: confirmCode, authorization: { action: 'ENABLE_EMAIL_CODES' } }, a.source));
    expect(confirmed.grantToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    const grant = (await db.pool.query('SELECT proof,issuing_session_token_hash,expires_at-issued_at AS life FROM identity.email_code_grant WHERE token_hash=$1', [hashToken('step-up-grant', confirmed.grantToken!)])).rows[0];
    expect(grant).toMatchObject({ proof: 'PASSWORD_TOTP', issuing_session_token_hash: hashToken('session', confirmed.sessionToken) });
    const rotated = await inRequest(confirmed.sessionToken, () => a.sessions.authenticate(confirmed.sessionToken, a.source));
    // The grant is this session's and works once.
    const c = await account({ totp: true }), stranger = await signInWithTotp(c);
    await expect(inRequest(stranger.token, () => c.security.switchOnEmailCodes({ step_up_grant: confirmed.grantToken! }, stranger.session, c.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    expect(await inRequest(confirmed.sessionToken, () => a.security.switchOnEmailCodes({ step_up_grant: confirmed.grantToken! }, rotated!, a.source))).toEqual({ email_codes: 'on' });
    await expect(inRequest(confirmed.sessionToken, () => a.security.switchOnEmailCodes({ step_up_grant: confirmed.grantToken! }, rotated!, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    expect((await begin(a)).availableMethods).toContain('email_code');
    expect(await auditCount(a.auditToken, 'identity.consumer_security.EMAIL_CODES_ON')).toBe(1);
  });

  it('switches back on with a passkey confirmation too, and refuses a grant past its 5 minutes', async () => {
    const a = await account({ totp: true });
    const s = await signInWithTotp(a);
    await inRequest(s.token, () => a.security.switchOffEmailCodes({}, s.session, a.source));
    const begun = await inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization: { action: 'ENABLE_EMAIL_CODES' } }, s.session, a.source));
    const confirmed = await inRequest(s.token, () => a.security.completePasskeyStepUp({ challenge_handle: begun.challenge_handle, credential: a.first.assertion(begun.options.challenge, { counter: 3 }) }, s.session, a.source));
    expect(StepUpResponseSchema.parse(confirmed.response).step_up_grant).toMatchObject({ action: 'ENABLE_EMAIL_CODES' });
    const rotated = await inRequest(confirmed.sessionToken, () => a.sessions.authenticate(confirmed.sessionToken, a.source));
    const grantToken = confirmed.response.step_up_grant!.token;
    expect((await db.pool.query('SELECT proof FROM identity.email_code_grant WHERE token_hash=$1', [hashToken('step-up-grant', grantToken)])).rows[0].proof).toBe('PASSKEY');
    // Never in identity.step_up_grant, whose CHECK the release before keeps.
    expect((await db.pool.query('SELECT count(*)::int n FROM identity.step_up_grant WHERE token_hash=$1', [hashToken('step-up-grant', grantToken)])).rows[0].n).toBe(0);
    await db.pool.query("UPDATE identity.email_code_grant SET issued_at=issued_at-interval '6 minutes',expires_at=expires_at-interval '6 minutes' WHERE token_hash=$1", [hashToken('step-up-grant', grantToken)]);
    await expect(inRequest(confirmed.sessionToken, () => a.security.switchOnEmailCodes({ step_up_grant: grantToken }, rotated!, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    // The older confirmation functions refuse the new action: the release before cannot be used to earn it.
    const again = await inRequest(confirmed.sessionToken, () => a.security.beginPasskeyStepUp({ authorization: { action: 'ENABLE_EMAIL_CODES' } }, rotated!, a.source));
    expect(again.challenge_handle).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect((await db.pool.query("SELECT identity.valid_consumer_authorization_internal('{\"action\":\"ENABLE_EMAIL_CODES\"}'::jsonb) v")).rows[0].v).toBe(false);
  });
});

describe('0200: the mail worker, the sweeper and the grants', () => {
  it('never sends a code that is no longer usable, and the sweeper forgets codes after 24 hours', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    // The code ran out before the worker came by.
    await db.pool.query("UPDATE identity.email_sign_in_code SET sent_at=sent_at-interval '11 minutes',expires_at=expires_at-interval '11 minutes' WHERE user_id=$1", [a.userId]);
    const before = sentCodes.length;
    await worker.reconcile();
    expect(sentCodes.slice(before).filter((m) => m.to === a.email)).toEqual([]);
    expect((await mailRows(a.userId)).map((m) => [m.payload_ciphertext, m.dead_at === null])).toEqual([[null, false]]);
    await db.pool.query("UPDATE identity.email_sign_in_code SET sent_at=sent_at-interval '1 day',expires_at=expires_at-interval '1 day' WHERE user_id=$1", [a.userId]);
    await worker.reconcile();
    expect(await codeRows(a.userId)).toEqual([]);
    expect(await mailRows(a.userId)).toEqual([]);
  });

  it('gives the request login the sign-in steps, the marker the worker, the export worker its reader, and nothing to the erasure login', async () => {
    const grantees = async (fn: string) => (await db.pool.query(`SELECT array_agg(r.rolname::text ORDER BY r.rolname) g FROM pg_roles r WHERE r.rolname LIKE 'debateai\\_%'
      AND has_function_privilege(r.oid,$1,'EXECUTE') AND NOT r.rolsuper AND r.rolname NOT IN(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid=to_regprocedure($1))`, [fn])).rows[0].g as string[] | null;
    const direct = async (fn: string) => (await db.pool.query(`SELECT array_agg(coalesce(pg_get_userbyid(nullif(a.grantee,0))::text,'PUBLIC') ORDER BY 1) g FROM pg_proc p,aclexplode(p.proacl) a
      WHERE p.oid=to_regprocedure($1) AND a.grantee<>p.proowner`, [fn])).rows[0].g as string[] | null;
    for (const fn of ['identity.read_email_code_challenge(jsonb)', 'identity.request_email_sign_in_code(jsonb,jsonb)', 'identity.complete_email_code_login(jsonb,jsonb)',
      'identity.switch_off_email_codes(jsonb,jsonb)', 'identity.switch_on_email_codes(jsonb,jsonb)', 'identity.read_consumer_auth_methods_v3(jsonb)', 'identity.read_secure_login_identity_v2(bytea)']) {
      expect(await direct(fn), fn).toEqual(['debateai_authorization_runtime']);
    }
    for (const fn of ['identity.claim_email_sign_in_mail(integer)', 'identity.finish_email_sign_in_mail(uuid,uuid,boolean,integer,integer)', 'identity.prune_email_sign_in(integer)',
      'identity.complete_consumer_passkey_login_v2(jsonb,jsonb)']) {
      expect(await direct(fn), fn).toEqual(['debateai_rls_all_accounts']);
    }
    expect(await direct('identity.read_data_export_email_sign_in(uuid,uuid)')).toEqual(['debateai_data_export_worker']);
    for (const fn of ['identity.record_session_sign_in_internal(uuid,text,text,uuid)', 'identity.email_code_state_internal(uuid)', 'identity.lock_email_code_challenge_internal(jsonb)']) {
      expect(await direct(fn), fn).toBeNull();
    }
    expect(await grantees('identity.request_email_sign_in_code(jsonb,jsonb)')).not.toContain('debateai_erasure_runtime');
    // The request login reaches no worker function.
    await expect(runtime.query('SELECT identity.claim_email_sign_in_mail(1000)')).rejects.toMatchObject({ code: '42501' });
  });

  it('sends at once when a request wakes it: outside the request\'s scope its statements reach the system login, as the API wires it', async () => {
    const a = await account();
    const begun = await begin(a);
    await send(a, begun.challengeToken);
    // The API's authorization pool, whose cross-account target is its system login (main.ts setCrossAccountTarget).
    const woken = new EmailSignInMailWorker({ repository: new PostgresEmailSignInMailRepository(scopedRuntime), users: users as never,
      codeSender: { sendTemplated: async (mail) => { sentCodes.push(mail as SentCode); } }, noticeSender: { sendConsumerSecurityNotice: async () => undefined },
      leaseMs: 10_000, reportDiagnostic: () => undefined });
    // Inside a request the pool runs as the request's login, which may not lease a mail.
    await expect(anonymous(() => woken.reconcile())).rejects.toMatchObject({ code: '42501' });
    const before = sentCodes.length;
    await anonymous(() => outsideRequestScope(() => woken.reconcile()));
    expect(sentCodes.slice(before).map((mail) => mail.to)).toEqual([a.email]);
  });

  it('takes the account\'s rows with it when the account is deleted', async () => {
    const a = await account();
    await signInWithCode(a);
    expect((await mailRows(a.userId)).length).toBeGreaterThan(0);
    await db.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [a.userId]);
    for (const table of ['identity.email_sign_in_code', 'identity.email_sign_in_mail', 'identity.session_sign_in_step', 'identity.email_code_setting', 'identity.email_code_grant']) {
      expect((await db.pool.query(`SELECT count(*)::int n FROM ${table} WHERE user_id=$1`, [a.userId])).rows[0].n, table).toBe(0);
    }
  });
});
