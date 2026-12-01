import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuthMethodsResponseSchema, NEW_PASSKEY_VOUCH_WINDOW_SECONDS, NEW_PASSKEY_WAIT_SECONDS, NewPasskeysResponseSchema, type StepUpAuthorizationRequest } from '@debateai/contract';
import { createPool, migrate, PasskeyNotYetTrustedError, PostgresConsumerAuthRepository, PostgresConsumerSecurityRepository, PostgresEmailSignInMailRepository, PostgresEmailSignInRepository,
  PostgresSessionRepository, PostgresSocialIdentityRepository, runInRequestScope, setRequestCredential, type Pool } from '@debateai/db';
import { Argon2WorkerPool, createEmailBlindIndex, encrypt, generateRecoveryCode, generateTotpSecret, hashPassword, hashRecoveryCode, hashToken, totpCodeAtStep, type AuditContextHasher } from '@debateai/crypto';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { ConsumerSecurityService } from '../../apps/api/src/consumer-security.js';
import { ConsumerWebAuthnService } from '../../apps/api/src/consumer-webauthn.js';
import { EmailSignInMailWorker } from '../../apps/api/src/email-sign-in-mail.js';
import { emailConfirmCodeAad, SessionService, type AuthenticatedSession } from '../../apps/api/src/sessions.js';
import { withMailLocale } from '../../packages/db/src/mail-locale.js';
import { consumerFixture, origin, rpId, b64 } from '../support/consumerWebAuthnFixtures.js';
import { createSystemTwin } from '../support/rls-logins.js';
import { startTestDatabase, type TestDatabase } from '../support/testDatabase.js';

/**
 * 0201 on real PostgreSQL, as the API runs it. Someone with the password and the mailbox signs in with an emailed code and
 * adds a passkey through 0199's window: that passkey is born new, signs in and confirms the everyday actions, and is refused
 * for every serious one with its own code and date until it is 7 days old. The honest paths: a strong sign-in or a strong
 * confirmation gives a trusted passkey; "It was me" and "Remove it"; the emailed code that confirms an everyday action; the
 * readers. Times are moved in the database; nothing sleeps.
 */
let db: TestDatabase, runtime: Pool, runtimeSystem: Pool, scopedRuntime: Pool, argon2: Argon2WorkerPool, passwordHash: string;
const PASSWORD = 'Strong fixture password 123!';
const audit = { hashSourceIp: async () => 'ab'.repeat(32), hashUserAgent: async () => 'cd'.repeat(32) } as unknown as AuditContextHasher;
const mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value), authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), blindKey = Buffer.alloc(32, 7);
const sessionPolicy = sessionPolicyFromValue(SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.value, SESSION_POLICY_DEPLOYMENT_REGISTER_ROW.sourceRef);
const deks = new Map<string, Buffer>();
const users = { load: async (id: string) => { const dek = deks.get(id); if (dek === undefined) throw new Error('NO_DEK'); return Buffer.from(dek); } };
type SentCode = Readonly<{ to: string; templateId: string; locale: string; params: Readonly<Record<string, string>>; messageId?: string }>;
const sentCodes: SentCode[] = [];
let worker: EmailSignInMailWorker;
let sequence = 0;
const token = () => b64(randomBytes(32));
const inRequest = <T>(sessionToken: string, work: () => Promise<T>): Promise<T> => runInRequestScope(() => { setRequestCredential(sessionToken); return work(); });
const anonymous = <T>(work: () => Promise<T>): Promise<T> => runInRequestScope(work);
/** The registration flags of a passkey a password manager syncs (backed up). */
const SYNCED = 0x5d;
const CONFIGURATION = `sha256:${'a'.repeat(64)}`;

beforeAll(async () => {
  db = await startTestDatabase();
  await migrate(db.pool);
  await db.pool.query("CREATE ROLE new_passkey_runtime LOGIN PASSWORD 'new-passkey-test-only' IN ROLE debateai_authorization_runtime");
  const url = new URL(db.connectionString);
  url.username = 'new_passkey_runtime';
  url.password = 'new-passkey-test-only';
  runtime = createPool(url.toString());
  runtimeSystem = createPool(await createSystemTwin(db, 'new_passkey_runtime_system', ['debateai_authorization_runtime']));
  scopedRuntime = createPool(url.toString(), { crossAccount: runtimeSystem });
  argon2 = new Argon2WorkerPool({ workers: 1 });
  await argon2.ready();
  passwordHash = await hashPassword(argon2, PASSWORD, authPolicy.password.argon2id);
  worker = new EmailSignInMailWorker({ repository: new PostgresEmailSignInMailRepository(runtimeSystem), users: users as never,
    codeSender: { sendTemplated: async (mail) => { sentCodes.push(mail as SentCode); } },
    noticeSender: { sendConsumerSecurityNotice: async () => undefined }, leaseMs: 10_000, reportDiagnostic: () => undefined });
}, 120000);
afterAll(async () => { await argon2?.close(); await scopedRuntime?.end(); await runtimeSystem?.end(); await runtime?.end(); await db?.stop(); });

type Options = Readonly<{ passkey?: boolean; totp?: boolean; recoveryCode?: boolean }>;
/** An active account with a password, a verified sign-in address, a verified recovery address and the methods asked for. */
async function account(options: Options = {}) {
  const userId = randomUUID(), dek = randomBytes(32), email = `new-passkey-${userId}@example.test`, backup = `backup-${userId}@example.test`, first = consumerFixture();
  deks.set(userId, dek);
  const source = { ip: `198.51.100.${(++sequence % 250) + 1}`, userAgent: `new-passkey-${sequence}`, requestId: randomUUID(), countryCode: 'RO', mailLocale: 'en' };
  const aad = (field: string) => ['identity', field, userId, 'run:none', userId, `user-dek:${userId}`, '1'] as const;
  const cipher = encrypt(dek, Buffer.from(email), [...aad('user.email_ciphertext')]);
  const backupCipher = encrypt(dek, Buffer.from(backup), [...aad('user.recovery_email_ciphertext')]);
  const ownerRef = (await db.pool.query(`INSERT INTO identity."user"(user_id,email_blind_index,email_ciphertext,password_hash,pseudonym,state,adult_affirmed_at) VALUES($1::uuid,$2,$3,$4,$1::text,'active',now()) RETURNING owner_ref`,
    [userId, createEmailBlindIndex(blindKey, email), cipher, passwordHash])).rows[0].owner_ref as string;
  await db.pool.query(`INSERT INTO identity.channel_binding(channel_binding_id,user_id,channel_type,address_ciphertext,state,created_at,verified_at) VALUES($1,$2,'email',$3,'verified',now(),now()),($4,$2,'recovery_email',$5,'verified',now(),now())`,
    [randomUUID(), userId, cipher, randomUUID(), backupCipher]);
  const codes = [generateRecoveryCode(1), generateRecoveryCode(2), generateRecoveryCode(3)];
  if (options.recoveryCode !== false) {
    for (const [index, code] of codes.entries()) {
      await db.pool.query('INSERT INTO identity.recovery_code(recovery_code_id,user_id,code_slot,code_hash,created_at) VALUES($1,$2,$3,$4,now())',
        [randomUUID(), userId, index + 1, await hashRecoveryCode(argon2, code, mfaPolicy.recoveryCodes.argon2id)]);
    }
  }
  // The subject exists for every account, so a passkey added later answers with this handle.
  await db.pool.query('INSERT INTO identity.consumer_passkey_subject VALUES($1,$2)', [userId, first.handle]);
  if (options.passkey !== false) {
    await withMailLocale(db.pool, 'en', (c) => c.query(`INSERT INTO identity.consumer_passkey_credential(user_id,credential_id,public_key,signature_counter,device_type,backed_up,rp_id,origin,created_at) VALUES($1,$2,$3,0,'multiDevice',true,$4,$5,now()-interval '30 days')`,
      [userId, first.credentialId, b64(first.k.wire), rpId, origin]));
  }
  const secret = generateTotpSecret(), factorId = randomUUID();
  if (options.totp === true) {
    const secretCiphertext = encrypt(dek, secret, ['identity', 'mfa_factor.secret_ciphertext', factorId, 'run:none', userId, `user-dek:${userId}`, '1']);
    await withMailLocale(db.pool, 'en', (c) => c.query("INSERT INTO identity.mfa_factor(mfa_factor_id,user_id,factor_type,secret_ciphertext,state,created_at,verified_at) VALUES($1,$2,'totp',$3,'active',now()-interval '1 minute',now()-interval '1 minute')",
      [factorId, userId, JSON.stringify(secretCiphertext)]));
  }
  await db.pool.query('DELETE FROM identity.consumer_security_notice WHERE user_id=$1', [userId]);
  const emailCodes = new PostgresEmailSignInRepository(scopedRuntime, audit);
  const sessions = await SessionService.create({ repository: new PostgresSessionRepository(scopedRuntime, audit), riskSignals: { recordForSession: async () => 'recorded' } as never,
    onRiskSignalFailure: () => undefined, dekStore: users as never, argon2, authPolicy, mfaPolicy, sessionPolicy, blindIndexKey: blindKey, dummyPasswordHash: passwordHash,
    emailCodes: { repository: emailCodes }, emailConfirmCodes: { repository: emailCodes } });
  const passkeys = new ConsumerWebAuthnService(new PostgresConsumerAuthRepository(scopedRuntime, audit), sessions.consumerProducer(), { publicAppUrl: origin });
  const securityRepository = new PostgresConsumerSecurityRepository(scopedRuntime, audit);
  const security = new ConsumerSecurityService(securityRepository, sessions.consumerProducer(), { publicAppUrl: origin, argon2, mfaPolicy, authPolicy, emailCodes });
  const firstId = options.passkey === false ? null
    : (await db.pool.query('SELECT consumer_credential_id::text id FROM identity.consumer_passkey_credential WHERE user_id=$1', [userId])).rows[0].id as string;
  const auditToken = (await db.pool.query('SELECT audit_token::text t FROM identity."user" WHERE user_id=$1', [userId])).rows[0].t as string;
  return { userId, ownerRef, auditToken, email, backup, codes, first, firstId, secret, factorId, source, sessions, emailCodes, passkeys, security, securityRepository };
}
type Account = Awaited<ReturnType<typeof account>>;
type Signed = Readonly<{ token: string; csrf: string; session: AuthenticatedSession }>;
type NewPasskey = Readonly<{ fixture: ReturnType<typeof consumerFixture>; id: string }>;

async function authenticated(a: Account, sessionToken: string, csrf: string): Promise<Signed> {
  const session = await inRequest(sessionToken, () => a.sessions.authenticate(sessionToken, a.source));
  if (session === null) throw new Error('NO_SESSION');
  return { token: sessionToken, csrf, session };
}
const begin = (a: Account) => anonymous(() => a.sessions.beginLogin({ email: a.email, password: PASSWORD }, a.source));
/** The worker's pass, then the last code of this template mailed to the account's sign-in address. */
async function mailedCode(a: Account, templateId: 'SIGN_IN_CODE' | 'CONFIRM_CODE'): Promise<string> {
  await worker.reconcile();
  const mail = sentCodes.filter((entry) => entry.to === a.email && entry.templateId === templateId).at(-1);
  if (mail === undefined) throw new Error('NO_CODE_MAILED');
  return mail.params.code!;
}
async function freshTotp(a: Account): Promise<string> {
  await db.pool.query('UPDATE identity.mfa_factor SET last_accepted_step=NULL WHERE mfa_factor_id=$1', [a.factorId]);
  return totpCodeAtStep(a.secret, Math.floor(Date.now() / 30_000));
}
/** Password and a code emailed to the sign-in address: a weak sign-in. */
async function signInWithCode(a: Account): Promise<Signed> {
  const begun = await begin(a);
  await anonymous(() => a.sessions.sendEmailCode({ challengeToken: begun.challengeToken }, a.source));
  const code = await mailedCode(a, 'SIGN_IN_CODE');
  const done = await anonymous(() => a.sessions.completeEmailCodeLogin({ challengeToken: begun.challengeToken, code }, a.source));
  return authenticated(a, done.sessionToken, done.csrfToken);
}
/** Password and a saved recovery code: a strong sign-in. */
async function signInWithRecoveryCode(a: Account, index = 0): Promise<Signed> {
  const begun = await begin(a);
  const done = await anonymous(() => a.sessions.completeLogin({ challengeToken: begun.challengeToken, code: a.codes[index]! }, a.source));
  return authenticated(a, done.sessionToken, done.csrfToken);
}
/** Password and an authenticator code: a strong sign-in. */
async function signInWithTotp(a: Account): Promise<Signed> {
  const begun = await begin(a);
  const code = await freshTotp(a);
  const done = await anonymous(() => a.sessions.completeLogin({ challengeToken: begun.challengeToken, code }, a.source));
  return authenticated(a, done.sessionToken, done.csrfToken);
}
/** A passkey alone, answering with the account's handle. */
async function signInWithPasskey(a: Account, fixture: ReturnType<typeof consumerFixture>): Promise<Signed> {
  const options = await anonymous(() => a.passkeys.beginPasskeyLogin({}, a.source));
  const done = await anonymous(() => a.passkeys.completePasskeyLogin({ challenge_handle: options.challenge_handle, credential: fixture.assertion(options.options.challenge, { userHandle: a.first.handle }) }, a.source));
  return authenticated(a, done.sessionToken, done.csrfToken);
}
/** 0199's grant, then the existing enrollment with a fresh authenticator: the passkey this session adds on its device. */
async function addAfterSignIn(a: Account, s: Signed): Promise<NewPasskey> {
  const grant = await inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source));
  return enroll(a, s, grant.token);
}
async function enroll(a: Account, s: Signed, grantToken: string): Promise<NewPasskey> {
  const fixture = consumerFixture();
  const options = await inRequest(s.token, () => a.passkeys.beginPasskeyEnrollment({ step_up_grant: grantToken }, a.source, s.session));
  await inRequest(s.token, () => a.passkeys.completePasskeyEnrollment({ challenge_handle: options.challenge_handle, credential: fixture.registration(options.options.challenge, SYNCED) }, a.source, s.session));
  const id = (await db.pool.query('SELECT consumer_credential_id::text id FROM identity.consumer_passkey_credential WHERE credential_id=$1', [fixture.credentialId])).rows[0].id as string;
  return { fixture, id };
}
/** A passkey confirmation as the page runs it; the session is rotated, so the answer carries the session to go on with. */
async function confirmWithPasskey(a: Account, s: Signed, fixture: ReturnType<typeof consumerFixture>, authorization: StepUpAuthorizationRequest) {
  const begun = await inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization }, s.session, a.source));
  const done = await inRequest(s.token, () => a.security.completePasskeyStepUp({ challenge_handle: begun.challenge_handle, credential: fixture.assertion(begun.options.challenge, { userHandle: a.first.handle }) }, s.session, a.source));
  return { grant: done.response.step_up_grant!, next: await authenticated(a, done.sessionToken, done.response.csrf_token) };
}
/** Password and authenticator code confirmation. */
async function confirmWithTotp(a: Account, s: Signed, authorization: NonNullable<Parameters<SessionService['stepUp']>[0]['authorization']>) {
  const code = await freshTotp(a);
  const done = await inRequest(s.token, () => a.sessions.stepUp({ session: s.session, password: PASSWORD, code, authorization }, a.source));
  return { grantToken: done.grantToken!, next: await authenticated(a, done.sessionToken, done.csrfToken) };
}
const sessionId = (s: Signed) => s.session.session.session_id;
const waitRow = async (passkeyId: string) => (await db.pool.query('SELECT added_in_session::text,created_at,trusted_from,vouched_at FROM identity.passkey_wait WHERE passkey_id=$1', [passkeyId])).rows[0] ?? null;
const waitGrantCount = async (userId: string) => (await db.pool.query('SELECT count(*)::int n FROM identity.passkey_wait_grant WHERE user_id=$1', [userId])).rows[0].n as number;
const strong = async (s: Signed) => (await db.pool.query('SELECT identity.session_sign_in_strong_internal($1) v', [sessionId(s)])).rows[0].v as boolean;
const lastMfa = async (s: Signed) => ((await db.pool.query('SELECT last_mfa_at FROM identity.session WHERE session_id=$1', [sessionId(s)])).rows[0].last_mfa_at as Date).getTime();
const revoked = async (id: string) => (await db.pool.query('SELECT revoked_at FROM identity.session WHERE session_id=$1', [id])).rows[0].revoked_at !== null;
const grants = async (userId: string) => (await db.pool.query(`SELECT (SELECT count(*) FROM identity.step_up_grant WHERE user_id=$1)+(SELECT count(*) FROM identity.email_code_grant WHERE user_id=$1)
  +(SELECT count(*) FROM identity.passkey_trust_grant WHERE user_id=$1) AS n`, [userId])).rows[0].n as string;
const auditCount = async (actor: string, eventType: string) => (await db.pool.query('SELECT count(*)::int n FROM identity.audit_event WHERE actor_key_ref=$1 AND event_type=$2', [actor, eventType])).rows[0].n as number;
/** Moves the session's last full sign-in proof back, past 0199's window. */
const closeWindow = (s: Signed) => db.pool.query("UPDATE identity.session SET last_mfa_at=clock_timestamp()-interval '11 minutes' WHERE session_id=$1", [sessionId(s)]);
/** Moves a session's recorded sign-in back: the row refuses every UPDATE, so the test steps past its trigger as replication does. */
async function signedInAgo(s: Signed, minutes: number): Promise<void> {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role='replica'");
    await client.query(`UPDATE identity.session_sign_in_step SET recorded_at=clock_timestamp()-make_interval(mins=>$2) WHERE session_id=$1`, [sessionId(s), minutes]);
    await client.query(`UPDATE identity.session SET created_at=clock_timestamp()-make_interval(mins=>$2),last_seen_at=clock_timestamp() WHERE session_id=$1`, [sessionId(s), minutes]);
    await client.query('COMMIT');
  } finally { client.release(); }
}
/** The attack's first half: a weak session with a passkey it added through 0199's window. */
async function attacker(options: Options = {}) {
  const a = await account(options);
  const s = await signInWithCode(a);
  const p = await addAfterSignIn(a, s);
  return { a, s, p };
}
const refusedNew = async (work: Promise<unknown>, trustedFrom: Date) => {
  const error = await work.then(() => null, (failure: unknown) => failure);
  expect(error).toBeInstanceOf(PasskeyNotYetTrustedError);
  expect((error as PasskeyNotYetTrustedError).trustedFrom.getTime()).toBe(trustedFrom.getTime());
};

describe('0201: a passkey added after an emailed-code sign-in is born new', () => {
  it('waits 7 days by the database clock, written down from the grant to the enrollment, and the API cannot say otherwise', async () => {
    const a = await account();
    const s = await signInWithCode(a);
    expect(await strong(s)).toBe(false);
    const grant = await inRequest(s.token, () => a.securityRepository.grantPasskeyAfterSignIn({ userId: a.userId, sessionId: sessionId(s), tokenHash: s.session.tokenHash },
      hashToken('step-up-grant', token()), a.source));
    expect(grant.newPasskeyWaits).toBe(true);
    expect(await waitGrantCount(a.userId)).toBe(1);
    const p = await addAfterSignIn(a, s);
    const row = await waitRow(p.id);
    expect(row).toMatchObject({ added_in_session: sessionId(s), vouched_at: null });
    expect(row.trusted_from.getTime() - row.created_at.getTime()).toBe(NEW_PASSKEY_WAIT_SECONDS * 1000);
    expect(Math.abs(row.created_at.getTime() - Date.now())).toBeLessThan(60_000);
    // The mark of the grant this enrollment spent is gone; the unspent grant asked for above stays marked until it is swept.
    expect(await waitGrantCount(a.userId)).toBe(1);
    expect(await auditCount(a.auditToken, 'identity.consumer_security.NEW_PASSKEY_WAITING')).toBe(1);
    // The database's named values are the contract's.
    const values = (await db.pool.query('SELECT extract(epoch FROM identity.new_passkey_wait_internal())::int w,extract(epoch FROM identity.new_passkey_vouch_window_internal())::int v')).rows[0];
    expect(values).toEqual({ w: NEW_PASSKEY_WAIT_SECONDS, v: NEW_PASSKEY_VOUCH_WINDOW_SECONDS });
    // No login may write the row or the marks itself.
    for (const role of ['debateai_runtime', 'debateai_authorization_runtime', 'debateai_rls_all_accounts', 'debateai_data_export_worker']) {
      for (const table of ['identity.passkey_wait', 'identity.passkey_wait_grant', 'identity.passkey_trust_grant', 'identity.email_confirm_code']) {
        expect((await db.pool.query("SELECT has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') v", [role, table])).rows[0].v, `${role} ${table}`).toBe(false);
      }
    }
  });

  it('signs in, and its own session is weak too, so a passkey that session adds is born new as well', async () => {
    const { a, p } = await attacker();
    const s2 = await signInWithPasskey(a, p.fixture);
    expect((await db.pool.query('SELECT second_step,passkey_id::text FROM identity.session_sign_in_step WHERE session_id=$1', [sessionId(s2)])).rows[0]).toEqual({ second_step: 'PASSKEY', passkey_id: p.id });
    expect(await strong(s2)).toBe(false);
    const p2 = await addAfterSignIn(a, s2);
    expect(await waitRow(p2.id)).toMatchObject({ added_in_session: sessionId(s2) });
  });

  it('confirms the everyday actions at once without moving the last full sign-in proof', async () => {
    const { a, s, p } = await attacker();
    await closeWindow(s);
    const before = await lastMfa(s);
    const run = randomUUID();
    const publish = await confirmWithPasskey(a, s, p.fixture, { action: 'PUBLISH', target_run_id: run });
    expect(publish.grant).toMatchObject({ action: 'PUBLISH', target_run_id: run });
    expect((await db.pool.query('SELECT action,target_run_id::text FROM identity.step_up_grant WHERE token_hash=$1', [hashToken('step-up-grant', publish.grant.token)])).rows[0]).toEqual({ action: 'PUBLISH', target_run_id: run });
    expect(await lastMfa(publish.next)).toBe(before);
    const removal = await confirmWithPasskey(a, publish.next, p.fixture, { action: 'DELETE_PRIVATE_DEBATE', target_run_id: run });
    const exported = await confirmWithPasskey(a, removal.next, p.fixture, { action: 'EXPORT_DATA' });
    expect([removal.grant.action, exported.grant.action]).toEqual(['DELETE_PRIVATE_DEBATE', 'EXPORT_DATA']);
    expect(await lastMfa(exported.next)).toBe(before);
    // So the new passkey's confirmations never reopen 0199's window.
    await expect(inRequest(exported.next.token, () => a.security.grantPasskeyAfterSignIn({}, exported.next.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
  });
});

describe('0201: a new passkey is refused for every serious action, with its own code and date', () => {
  const families: ReadonlyArray<readonly [string, (a: Account, p: NewPasskey) => StepUpAuthorizationRequest]> = [
    ['removing a sign-in method', (a) => ({ action: 'REMOVE_AUTH_METHOD', target_factor_id: a.firstId! })],
    ['changing the sign-in email', () => ({ action: 'CHANGE_EMAIL' })],
    ['new recovery codes', () => ({ action: 'REGENERATE_RECOVERY_CODES' })],
    ['the recovery address', () => ({ action: 'CHANGE_RECOVERY_EMAIL' })],
    ['deleting the account', () => ({ action: 'DELETE_ACCOUNT' })],
    ['adding an authenticator app', () => ({ action: 'ADD_TOTP' })],
    ['adding a passkey by confirmation', () => ({ action: 'ADD_PASSKEY' })],
    ['linking a provider', () => ({ action: 'LINK_PROVIDER', target_provider: 'google' })],
    ['unlinking a provider', () => ({ action: 'UNLINK_PROVIDER', target_provider: 'google' })],
    ['switching emailed codes back on', () => ({ action: 'ENABLE_EMAIL_CODES' })],
    ['the phone details', () => ({ action: 'CHANGE_PHONE_PROFILE' })],
    ['withdrawing a subscription', () => ({ action: 'WITHDRAW_SUBSCRIPTION' })],
    ['reading the phone details', () => ({ action: 'READ_PHONE_PROFILE' })],
    ['trusting itself', (_a, p) => ({ action: 'TRUST_PASSKEY', target_factor_id: p.id })]
  ];
  for (const [name, authorization] of families) {
    it(`refuses ${name}: PASSKEY_NOT_YET_TRUSTED with the date, nothing granted, the session as it was`, async () => {
      const { a, s, p } = await attacker();
      const { trusted_from } = await waitRow(p.id);
      const grantsBefore = await grants(a.userId), before = (await db.pool.query('SELECT token_hash,last_mfa_at FROM identity.session WHERE session_id=$1', [sessionId(s)])).rows[0];
      // The account's older passkey is trusted, so the confirmation may begin; the new one is refused once it has proven itself.
      const begun = await inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization: authorization(a, p) }, s.session, a.source));
      await refusedNew(inRequest(s.token, () => a.security.completePasskeyStepUp({ challenge_handle: begun.challenge_handle,
        credential: p.fixture.assertion(begun.options.challenge, { userHandle: a.first.handle }) }, s.session, a.source)), trusted_from);
      expect(await grants(a.userId)).toBe(grantsBefore);
      expect((await db.pool.query('SELECT token_hash,last_mfa_at FROM identity.session WHERE session_id=$1', [sessionId(s)])).rows[0]).toEqual(before);
      // A wrong passkey is still the old refusal, told apart.
      const again = await inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization: authorization(a, p) }, s.session, a.source));
      await expect(inRequest(s.token, () => a.security.completePasskeyStepUp({ challenge_handle: again.challenge_handle,
        credential: consumerFixture().assertion(again.options.challenge, { userHandle: a.first.handle }) }, s.session, a.source))).rejects.not.toBeInstanceOf(PasskeyNotYetTrustedError);
    });
  }

  it('refuses at the beginning, with the soonest date, when every passkey of the account is new', async () => {
    const { a, s, p } = await attacker({ passkey: false, totp: true });
    const { trusted_from } = await waitRow(p.id);
    await refusedNew(inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization: { action: 'CHANGE_EMAIL' } }, s.session, a.source)), trusted_from);
    // An everyday action begins as before.
    await expect(inRequest(s.token, () => a.security.beginPasskeyStepUp({ authorization: { action: 'EXPORT_DATA' } }, s.session, a.source))).resolves.toMatchObject({ challenge_handle: expect.any(String) });
  });

  it('refuses a provider confirmation by a new passkey for a serious action, grants an everyday one without moving the proof, and a trusted passkey as before', async () => {
    const { a, s, p } = await attacker();
    await db.pool.query(`INSERT INTO identity.social_identity(social_identity_id,user_id,provider,issuer,app_scope,subject,configuration) VALUES($1,$2,'google','https://accounts.google.com','app',$3,$4)`,
      [randomUUID(), a.userId, `subject-${a.userId}`, CONFIGURATION]);
    const social = new PostgresSocialIdentityRepository(scopedRuntime, audit), binding = a.sessions.consumerProducer().bindingHash(a.source);
    const provider = async (current: Signed, fixture: ReturnType<typeof consumerFixture>, authorization: Record<string, string>) => {
      const proof = `sha256:${randomBytes(32).toString('hex')}`, browser = `sha256:${randomBytes(32).toString('hex')}`, handle = `sha256:${randomBytes(32).toString('hex')}`, challenge = `sha256:${randomBytes(32).toString('hex')}`;
      const random = () => `sha256:${randomBytes(32).toString('hex')}`;
      await db.pool.query(`INSERT INTO identity.social_flow(state_hash,cookie_hash,binding_hash,nonce_hash,retention_hash,provider,configuration,purpose,next_path,user_id,session_id,session_token_hash,security_epoch,
        created_at,expires_at,authorization_binding,passkey_handle_hash,passkey_challenge_hash,rp_id,origin,proof_hash,continuation_cookie_hash,issuer,app_scope,subject)
        VALUES($1,$2,$3,$4,$5,'google',$6,'PROVIDER_STEP_UP','/settings/security',$7,$8,$9,0,clock_timestamp(),clock_timestamp()+interval '4 minutes',$10,$11,$12,$13,$14,$15,$16,'https://accounts.google.com','app',$17)`,
        [random(), random(), binding, random(), random(), CONFIGURATION, a.userId, sessionId(current), current.session.tokenHash, authorization, handle, challenge, rpId, origin, proof, browser, `subject-${a.userId}`]);
      const stored = (await db.pool.query('SELECT public_key,device_type FROM identity.consumer_passkey_credential WHERE credential_id=$1', [fixture.credentialId])).rows[0];
      const material = { session: token(), csrf: token(), grant: token() };
      const result = await inRequest(current.token, () => social.completeStepUp({ userId: a.userId, sessionId: sessionId(current), tokenHash: current.session.tokenHash, proofHash: proof, browserHash: browser,
        bindingHash: binding, admittedProviders: [CONFIGURATION], method: 'passkey', credentialId: fixture.credentialId, handleHash: handle, challengeHash: challenge,
        publicKey: stored.public_key, deviceType: stored.device_type, userHandle: a.first.handle, counter: 1, backedUp: true,
        replacementTokenHash: hashToken('session', material.session), replacementCsrfHash: hashToken('csrf', material.csrf), grantHash: hashToken('step-up-grant', material.grant) }, a.source));
      return { result, next: await authenticated(a, material.session, material.csrf) };
    };
    const { trusted_from } = await waitRow(p.id);
    await refusedNew(provider(s, p.fixture, { action: 'UNLINK_PROVIDER', target_provider: 'google' }), trusted_from);
    await closeWindow(s);
    const before = await lastMfa(s);
    const everyday = await provider(s, p.fixture, { action: 'EXPORT_DATA' });
    expect(everyday.result.authorization).toEqual({ action: 'EXPORT_DATA' });
    expect(await lastMfa(everyday.next)).toBe(before);
    // The account's trusted passkey confirms the serious action through the provider as before, and moves the proof.
    const trusted = await provider(everyday.next, a.first, { action: 'UNLINK_PROVIDER', target_provider: 'google' });
    expect(trusted.result.authorization).toEqual({ action: 'UNLINK_PROVIDER', target_provider: 'google' });
    expect(await lastMfa(trusted.next)).toBeGreaterThan(before);
  });

  it('is never confirmed by an emailed code for a serious action, even past the API', async () => {
    const a = await account();
    const s = await signInWithCode(a);
    for (const authorization of [{ action: 'CHANGE_EMAIL' }, { action: 'ADD_PASSKEY' }, { action: 'UNPUBLISH', target_run_id: randomUUID() }, { action: 'EXPORT_DATA', target_run_id: randomUUID() }]) {
      const result = await inRequest(s.token, () => a.emailCodes.requestConfirmCode({ userId: a.userId, sessionId: sessionId(s), tokenHash: s.session.tokenHash,
        authorization: authorization as never, codeId: randomUUID(), codeHash: randomBytes(32).toString('hex'), envelope: encrypt(randomBytes(32), Buffer.from('{}'), emailConfirmCodeAad(a.userId, randomUUID())) }, a.source));
      expect(result, JSON.stringify(authorization)).toEqual({ status: 'INVALID' });
    }
    expect((await db.pool.query('SELECT count(*)::int n FROM identity.email_confirm_code WHERE user_id=$1', [a.userId])).rows[0].n).toBe(0);
  });
});

describe('0201: which passkeys are trusted at once', () => {
  it('a waiting passkey added after a waiting-passkey or an emailed-code confirmation, in the same weak session, is still born new', async () => {
    const { a, s, p } = await attacker();
    // The new passkey confirms an everyday action; the session's window is still the sign-in's, and what it adds still waits.
    const confirmed = await confirmWithPasskey(a, s, p.fixture, { action: 'EXPORT_DATA' });
    const p2 = await addAfterSignIn(a, confirmed.next);
    expect(await waitRow(p2.id)).toMatchObject({ added_in_session: sessionId(s) });
    // An emailed confirmation code, the same.
    await inRequest(confirmed.next.token, () => a.sessions.sendEmailConfirmCode!({ session: confirmed.next.session, authorization: { action: 'EXPORT_DATA' } }, a.source));
    await inRequest(confirmed.next.token, async () => a.sessions.completeEmailConfirmCode!({ session: confirmed.next.session, code: await mailedCode(a, 'CONFIRM_CODE') }, a.source));
    const p3 = await addAfterSignIn(a, confirmed.next);
    expect(await waitRow(p3.id)).not.toBeNull();
  });

  it('a waiting passkey\'s confirmation in a strong session does not reopen the window either', async () => {
    const { a, p } = await attacker();
    const t = await signInWithRecoveryCode(a);
    await closeWindow(t);
    const confirmed = await confirmWithPasskey(a, t, p.fixture, { action: 'PUBLISH', target_run_id: randomUUID() });
    await expect(inRequest(confirmed.next.token, () => a.security.grantPasskeyAfterSignIn({}, confirmed.next.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
  });

  it('is a normal passkey once its time has come: serious actions confirmed, the readers show it trusted', async () => {
    const { a, s, p } = await attacker();
    await db.pool.query("UPDATE identity.passkey_wait w SET created_at=x.at,trusted_from=x.at+interval '7 days' FROM (SELECT clock_timestamp()-interval '7 days 2 minutes' AS at) x WHERE w.passkey_id=$1", [p.id]);
    await closeWindow(s);
    const before = await lastMfa(s);
    const confirmed = await confirmWithPasskey(a, s, p.fixture, { action: 'CHANGE_EMAIL' });
    expect(confirmed.grant.action).toBe('CHANGE_EMAIL');
    expect(await lastMfa(confirmed.next)).toBeGreaterThan(before);
    const methods = await inRequest(confirmed.next.token, () => a.security.authMethods(confirmed.next.session));
    expect(methods.methods.find((m) => m.factor_id === p.id)?.trusted_from).toBeNull();
    // A session that signs in with it now is strong.
    expect(await strong(await signInWithPasskey(a, p.fixture))).toBe(true);
  });

  it('a recovery-code sign-in adds a trusted passkey through the window', async () => {
    const a = await account();
    const s = await signInWithRecoveryCode(a);
    expect(await strong(s)).toBe(true);
    const p = await addAfterSignIn(a, s);
    expect(await waitRow(p.id)).toBeNull();
    expect(await waitGrantCount(a.userId)).toBe(0);
    const confirmed = await confirmWithPasskey(a, s, p.fixture, { action: 'REGENERATE_RECOVERY_CODES' });
    expect(confirmed.grant.action).toBe('REGENERATE_RECOVERY_CODES');
  });

  it('password and authenticator code in a weak session earn a grant whose passkey is trusted at once', async () => {
    const a = await account({ totp: true });
    const s = await signInWithCode(a);
    const confirmed = await confirmWithTotp(a, s, { action: 'ADD_PASSKEY' });
    const p = await enroll(a, confirmed.next, confirmed.grantToken);
    expect(await waitRow(p.id)).toBeNull();
    // The session's own sign-in stays weak.
    expect(await strong(confirmed.next)).toBe(false);
  });

  it('a session an earlier release made while a passkey was new counts as weak; one made before counts as strong', async () => {
    const { a, p } = await attacker();
    const make = async (createdAgo: string) => {
      const id = randomUUID();
      await db.pool.query(`INSERT INTO identity.session(session_id,user_id,token_hash,csrf_token_hash,binding_context,created_at,last_seen_at,idle_expires_at,absolute_expires_at,last_mfa_at)
        VALUES($1,$2,$3,$4,'{}',clock_timestamp()-$5::interval,clock_timestamp(),clock_timestamp()+interval '1 hour',clock_timestamp()+interval '1 day',clock_timestamp()-$5::interval)`,
        [id, a.userId, hashToken('session', token()), hashToken('csrf', token()), createdAgo]);
      return (await db.pool.query('SELECT identity.session_sign_in_strong_internal($1) v', [id])).rows[0].v as boolean;
    };
    expect(await make('0 seconds')).toBe(false);
    expect(await make('1 hour')).toBe(true);
    expect(await waitRow(p.id)).not.toBeNull();
  });
});

describe('0201: "It was me"', () => {
  it('is refused from a weak session without a confirmation', async () => {
    const { a, s, p } = await attacker();
    await expect(inRequest(s.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, s.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    const s2 = await signInWithPasskey(a, p.fixture);
    await expect(inRequest(s2.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, s2.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    expect((await waitRow(p.id)).vouched_at).toBeNull();
  });

  it('works with a TRUST_PASSKEY grant from a trusted passkey, even in the weak session, and only for that passkey', async () => {
    const { a, s, p } = await attacker();
    const other = await addAfterSignIn(a, s);
    const confirmed = await confirmWithPasskey(a, s, a.first, { action: 'TRUST_PASSKEY', target_factor_id: other.id });
    // A permission for another passkey does not trust this one.
    await expect(inRequest(confirmed.next.token, () => a.security.trustNewPasskey!({ factor_id: p.id, step_up_grant: confirmed.grant.token }, confirmed.next.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    await inRequest(confirmed.next.token, () => a.security.trustNewPasskey!({ factor_id: other.id, step_up_grant: confirmed.grant.token }, confirmed.next.session, a.source));
    const row = await waitRow(other.id);
    expect(row.vouched_at).not.toBeNull();
    expect(row.trusted_from.getTime()).toBe(row.vouched_at.getTime());
    expect((await db.pool.query('SELECT proof,consumed_at IS NOT NULL used FROM identity.passkey_trust_grant WHERE token_hash=$1', [hashToken('step-up-grant', confirmed.grant.token)])).rows[0]).toEqual({ proof: 'PASSKEY', used: true });
    expect(await auditCount(a.auditToken, 'identity.consumer_security.NEW_PASSKEY_TRUSTED')).toBe(1);
    // Spent once.
    await expect(inRequest(confirmed.next.token, () => a.security.trustNewPasskey!({ factor_id: other.id, step_up_grant: confirmed.grant.token }, confirmed.next.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    // It confirms serious actions now; the other one still waits.
    expect((await confirmWithPasskey(a, confirmed.next, other.fixture, { action: 'CHANGE_EMAIL' })).grant.action).toBe('CHANGE_EMAIL');
    expect((await waitRow(p.id)).vouched_at).toBeNull();
  });

  it('works with a TRUST_PASSKEY grant from password and authenticator code', async () => {
    const { a, s, p } = await attacker({ totp: true });
    const confirmed = await confirmWithTotp(a, s, { action: 'TRUST_PASSKEY', targetFactorId: p.id });
    expect((await db.pool.query('SELECT proof FROM identity.passkey_trust_grant WHERE token_hash=$1', [hashToken('step-up-grant', confirmed.grantToken)])).rows[0].proof).toBe('PASSWORD_TOTP');
    await inRequest(confirmed.next.token, () => a.security.trustNewPasskey!({ factor_id: p.id, step_up_grant: confirmed.grantToken }, confirmed.next.session, a.source));
    expect((await waitRow(p.id)).vouched_at).not.toBeNull();
  });

  it('works with no further check within 10 minutes of a strong sign-in, and is refused after, measured from the sign-in itself', async () => {
    const { a, p } = await attacker({ totp: true });
    const t = await signInWithRecoveryCode(a);
    await signedInAgo(t, 11);
    // A fresh password and authenticator code confirmation moves last_mfa_at, not the sign-in.
    const later = await confirmWithTotp(a, t, { action: 'EXPORT_DATA' });
    await expect(inRequest(later.next.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, later.next.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    const fresh = await signInWithRecoveryCode(a, 1);
    await inRequest(fresh.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, fresh.session, a.source));
    const row = await waitRow(p.id);
    expect(row.vouched_at).not.toBeNull();
    // A passkey already trusted cannot be vouched for again.
    await expect(inRequest(fresh.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, fresh.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    // Sessions it signed in while it was new stay weak; those after are strong.
    expect(await strong(await signInWithPasskey(a, p.fixture))).toBe(true);
  });
});

describe('0201: "Remove it"', () => {
  it('from a strong session removes the new passkey and ends the sessions it let in, and only those', async () => {
    const { a, s, p } = await attacker();
    const s2 = await signInWithPasskey(a, p.fixture);
    const owner = await signInWithPasskey(a, a.first);
    expect(await strong(owner)).toBe(true);
    await inRequest(owner.token, () => a.security.removeNewPasskey!({ factor_id: p.id }, owner.session, a.source));
    expect((await db.pool.query('SELECT revoked_at IS NOT NULL r FROM identity.consumer_passkey_credential WHERE consumer_credential_id=$1', [p.id])).rows[0].r).toBe(true);
    expect([await revoked(sessionId(s)), await revoked(sessionId(s2)), await revoked(sessionId(owner))]).toEqual([true, true, false]);
    expect(await inRequest(s2.token, () => a.sessions.authenticate(s2.token, a.source))).toBeNull();
    expect((await db.pool.query("SELECT array_agg(b.channel_type ORDER BY b.channel_type) c FROM identity.consumer_security_notice n JOIN identity.channel_binding b USING(channel_binding_id) WHERE n.user_id=$1 AND n.event_kind='METHOD_CHANGED'", [a.userId])).rows[0].c).toEqual(['email', 'recovery_email']);
    expect(await auditCount(a.auditToken, 'identity.consumer_security.NEW_PASSKEY_REMOVED')).toBe(1);
    // Its row stays as the removed passkey's history, and no reader counts it.
    expect(await waitRow(p.id)).not.toBeNull();
    expect((await inRequest(owner.token, () => a.security.newPasskeys!(owner.session))).passkeys).toEqual([]);
  });

  it('is refused from a weak session without a grant, and works there with a REMOVE_AUTH_METHOD grant, ending that session too', async () => {
    const { a, s, p } = await attacker();
    await expect(inRequest(s.token, () => a.security.removeNewPasskey!({ factor_id: p.id }, s.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    const confirmed = await confirmWithPasskey(a, s, a.first, { action: 'REMOVE_AUTH_METHOD', target_factor_id: p.id });
    await inRequest(confirmed.next.token, () => a.security.removeNewPasskey!({ factor_id: p.id, step_up_grant: confirmed.grant.token }, confirmed.next.session, a.source));
    expect(await revoked(sessionId(s))).toBe(true);
  });

  it('cannot remove a trusted passkey this way, nor leave the account without a way in', async () => {
    const { a, p } = await attacker();
    const owner = await signInWithPasskey(a, a.first);
    await expect(inRequest(owner.token, () => a.security.removeNewPasskey!({ factor_id: a.firstId! }, owner.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    // An account whose only passkey is the new one, and no authenticator app: removing it would leave no way in.
    const b = await attacker({ passkey: false });
    const recovered = await signInWithRecoveryCode(b.a);
    await expect(inRequest(recovered.token, () => b.a.security.removeNewPasskey!({ factor_id: b.p.id }, recovered.session, b.a.source))).rejects.toThrow('CONSUMER_LAST_METHOD');
    expect((await db.pool.query('SELECT revoked_at FROM identity.consumer_passkey_credential WHERE consumer_credential_id=$1', [b.p.id])).rows[0].revoked_at).toBeNull();
    expect(p.id).not.toBe(b.p.id);
  });

  it('Settings\' own removal of a passkey still new ends the sessions it let in as well', async () => {
    const { a, s, p } = await attacker();
    const owner = await signInWithPasskey(a, a.first);
    const confirmed = await confirmWithPasskey(a, owner, a.first, { action: 'REMOVE_AUTH_METHOD', target_factor_id: p.id });
    await inRequest(confirmed.next.token, () => a.security.removeAuthMethod({ factor_id: p.id, step_up_grant: confirmed.grant.token }, confirmed.next.session, a.source));
    expect([await revoked(sessionId(s)), await revoked(sessionId(confirmed.next))]).toEqual([true, false]);
  });
});

describe('0201: the emailed code that confirms an everyday action', () => {
  it('grants PUBLISH, DELETE_PRIVATE_DEBATE and EXPORT_DATA with their targets, by mail to the sign-in address, without rotating or moving the proof', async () => {
    const a = await account();
    const s = await signInWithCode(a);
    await closeWindow(s);
    const before = (await db.pool.query('SELECT token_hash,last_mfa_at FROM identity.session WHERE session_id=$1', [sessionId(s)])).rows[0];
    const run = randomUUID();
    let exportGrant = '';
    for (const authorization of [{ action: 'PUBLISH', target_run_id: run }, { action: 'DELETE_PRIVATE_DEBATE', target_run_id: run }, { action: 'EXPORT_DATA' }] as const) {
      await db.pool.query("UPDATE identity.email_confirm_code SET sent_at=sent_at-interval '61 seconds',expires_at=expires_at-interval '61 seconds' WHERE user_id=$1", [a.userId]);
      const sent = await inRequest(s.token, () => a.sessions.sendEmailConfirmCode!({ session: s.session, authorization }, a.source));
      expect(sent.expiresAt.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
      const code = await mailedCode(a, 'CONFIRM_CODE');
      const done = await inRequest(s.token, () => a.sessions.completeEmailConfirmCode!({ session: s.session, code }, a.source));
      expect(done.authorization).toEqual(authorization);
      const row = (await db.pool.query('SELECT action,target_run_id::text,target_account_id::text,issuing_session_token_hash FROM identity.step_up_grant WHERE token_hash=$1', [hashToken('step-up-grant', done.grantToken)])).rows[0];
      expect(row).toEqual({ action: authorization.action, target_run_id: 'target_run_id' in authorization ? run : null, target_account_id: 'target_run_id' in authorization ? null : a.userId, issuing_session_token_hash: s.session.tokenHash });
      if (authorization.action === 'EXPORT_DATA') exportGrant = done.grantToken;
    }
    // The grant is spent where a confirmation's is: the export's own request accepts it.
    const client = await runtime.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT identity.begin_runtime_audit_attempt()');
      const spent = (await client.query('SELECT result_status FROM identity.request_data_export($1,$2,$3,$4,$5,$6)',
        [a.userId, sessionId(s), hashToken('step-up-grant', exportGrant), randomUUID(), 'en', { ipArgon2id: 'argon2id-audit:v1:' + 'ab'.repeat(32), userAgentArgon2id: 'argon2id-audit:v1:' + 'cd'.repeat(32) }])).rows[0].result_status;
      await client.query('COMMIT');
      expect(spent).toBe('ACCEPTED');
    } finally { client.release(); }
    expect((await db.pool.query('SELECT token_hash,last_mfa_at FROM identity.session WHERE session_id=$1', [sessionId(s)])).rows[0]).toEqual(before);
    // To the sign-in address only, as CONFIRM_CODE, and the sealed copies are erased once sent.
    expect(sentCodes.filter((m) => m.to === a.backup)).toEqual([]);
    expect((await db.pool.query('SELECT count(*)::int n FROM identity.email_confirm_code WHERE user_id=$1 AND payload_ciphertext IS NOT NULL', [a.userId])).rows[0].n).toBe(0);
    expect(await auditCount(a.auditToken, 'identity.consumer_security.EMAIL_CONFIRM_CODE_USED')).toBe(3);
    // A grant from it never opens 0199's window.
    await expect(inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source))).rejects.toThrow('CONSUMER_SECURITY_INVALID');
  });

  it('follows the switch: refused while emailed codes are off, and a code asked for before the switch stops working and is not mailed', async () => {
    const a = await account({ totp: true });
    const s = await signInWithCode(a);
    await inRequest(s.token, () => a.sessions.sendEmailConfirmCode!({ session: s.session, authorization: { action: 'EXPORT_DATA' } }, a.source));
    const owner = await signInWithTotp(a);
    await inRequest(owner.token, () => a.security.switchOffEmailCodes!({}, owner.session, a.source));
    const before = sentCodes.length;
    await worker.reconcile();
    expect(sentCodes.slice(before).filter((m) => m.to === a.email && m.templateId === 'CONFIRM_CODE')).toEqual([]);
    await expect(inRequest(s.token, () => a.sessions.completeEmailConfirmCode!({ session: s.session, code: '123456' }, a.source))).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await db.pool.query("UPDATE identity.email_confirm_code SET sent_at=sent_at-interval '61 seconds',expires_at=expires_at-interval '61 seconds' WHERE user_id=$1", [a.userId]);
    await expect(inRequest(owner.token, () => a.sessions.sendEmailConfirmCode!({ session: owner.session, authorization: { action: 'EXPORT_DATA' } }, a.source))).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    const methods = await inRequest(owner.token, () => a.security.authMethods(owner.session));
    expect(methods.available_step_up_methods).not.toContain('email_code');
  });

  it('takes 5 tries, counted before the comparison, then needs a new code; 60 seconds between codes; 10 an account a day', async () => {
    const a = await account();
    const s = await signInWithCode(a);
    await inRequest(s.token, () => a.sessions.sendEmailConfirmCode!({ session: s.session, authorization: { action: 'EXPORT_DATA' } }, a.source));
    const code = await mailedCode(a, 'CONFIRM_CODE');
    const open = await inRequest(s.token, () => a.emailCodes.readConfirmCode({ userId: a.userId, sessionId: sessionId(s), tokenHash: s.session.tokenHash }));
    const session = { userId: a.userId, sessionId: sessionId(s), tokenHash: s.session.tokenHash };
    // A burst of wrong tries straight at the database: five are counted, never more.
    const results = await Promise.all(Array.from({ length: 9 }, () => inRequest(s.token, () => a.emailCodes.completeConfirmCode({ ...session, codeId: open!.codeId,
      codeHash: randomBytes(32).toString('hex'), grantHash: hashToken('step-up-grant', token()) }, a.source))));
    expect(results.filter((r) => r.status === 'WRONG')).toHaveLength(4);
    expect(results.filter((r) => r.status === 'TOO_MANY_TRIES')).toHaveLength(1);
    expect((await db.pool.query('SELECT tries,end_reason FROM identity.email_confirm_code WHERE user_id=$1', [a.userId])).rows).toEqual([{ tries: 5, end_reason: 'TOO_MANY_TRIES' }]);
    await expect(inRequest(s.token, () => a.sessions.completeEmailConfirmCode!({ session: s.session, code }, a.source))).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    // Too soon for another.
    await expect(inRequest(s.token, () => a.sessions.sendEmailConfirmCode!({ session: s.session, authorization: { action: 'EXPORT_DATA' } }, a.source))).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    // Nine more today make ten: the next is refused, apart from the sign-in codes' own count.
    for (let index = 0; index < 9; index++) {
      await db.pool.query(`WITH t AS (SELECT clock_timestamp()-make_interval(hours=>$5) AS at)
        INSERT INTO identity.email_confirm_code(code_id,user_id,session_id,authorization_binding,code_hash,sent_at,expires_at,ended_at,end_reason,channel_binding_id,channel_ciphertext,mail_locale,mail_dead_at)
        SELECT $1,$2,$3,'{"action":"EXPORT_DATA"}',$4,at,at+interval '10 minutes',at,'REPLACED',$6,'{}','en',at FROM t`,
        [randomUUID(), a.userId, randomUUID(), randomBytes(32), index + 1, randomUUID()]);
    }
    await db.pool.query("UPDATE identity.email_confirm_code SET sent_at=sent_at-interval '61 seconds',expires_at=expires_at-interval '61 seconds' WHERE user_id=$1 AND tries=5", [a.userId]);
    const fresh = await account();
    const t = await signInWithCode(fresh);
    expect(await inRequest(t.token, () => fresh.sessions.sendEmailConfirmCode!({ session: t.session, authorization: { action: 'EXPORT_DATA' } }, fresh.source))).toMatchObject({ resendAfter: expect.any(Date) });
    await expect(inRequest(s.token, () => a.sessions.sendEmailConfirmCode!({ session: s.session, authorization: { action: 'EXPORT_DATA' } }, a.source))).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
  });
});

describe('0201: what the page reads', () => {
  it('the sign-in methods: each passkey\'s trusted_from, email_code among the confirmations, and what this session may do', async () => {
    const { a, s, p } = await attacker({ totp: true });
    const weak = AuthMethodsResponseSchema.parse(await inRequest(s.token, () => a.security.authMethods(s.session)));
    const { trusted_from } = await waitRow(p.id);
    expect(weak.methods.find((m) => m.factor_id === p.id)?.trusted_from).toBe(trusted_from.toISOString());
    expect(weak.methods.find((m) => m.factor_id === a.firstId)?.trusted_from).toBeNull();
    expect(weak.methods.find((m) => m.type === 'totp')?.trusted_from).toBeNull();
    expect(weak.available_step_up_methods).toEqual(['passkey', 'password_totp', 'email_code']);
    expect(weak.new_passkey_actions).toEqual({ trust: 'after_confirmation', remove: 'after_confirmation' });
    const owner = await signInWithTotp(a);
    expect((await inRequest(owner.token, () => a.security.authMethods(owner.session))).new_passkey_actions).toEqual({ trust: 'now', remove: 'now' });
    await signedInAgo(owner, 11);
    expect((await inRequest(owner.token, () => a.security.authMethods(owner.session))).new_passkey_actions).toEqual({ trust: 'after_confirmation', remove: 'now' });
    // A weak session on an account with nothing strong to confirm with.
    const b = await attacker({ passkey: false });
    expect((await inRequest(b.s.token, () => b.a.security.authMethods(b.s.session))).new_passkey_actions).toEqual({ trust: 'not_available', remove: 'not_available' });
  });

  it('the light reader: the new passkeys this session did not add, for a notice on any page, without a lock', async () => {
    const { a, s, p } = await attacker();
    const adder = NewPasskeysResponseSchema.parse(await inRequest(s.token, () => a.security.newPasskeys!(s.session)));
    expect(adder).toEqual({ passkeys: [], actions: { trust: 'after_confirmation', remove: 'after_confirmation' } });
    const owner = await signInWithPasskey(a, a.first);
    const seen = NewPasskeysResponseSchema.parse(await inRequest(owner.token, () => a.security.newPasskeys!(owner.session)));
    const { trusted_from } = await waitRow(p.id);
    expect(seen.passkeys).toEqual([expect.objectContaining({ factor_id: p.id, trusted_from: trusted_from.toISOString(), synced: true, label: null })]);
    expect(seen.actions).toEqual({ trust: 'now', remove: 'now' });
    // It is light: STABLE, and it reads a session that is not current as a refusal.
    expect((await db.pool.query("SELECT provolatile FROM pg_proc WHERE oid='identity.read_new_passkeys(jsonb)'::regprocedure")).rows[0].provolatile).toBe('s');
    await expect(runtime.query('SELECT identity.read_new_passkeys($1)', [{ userId: a.userId, sessionId: sessionId(owner), tokenHash: hashToken('session', token()) }])).rejects.toThrow('CONSUMER_SECURITY_INVALID');
    // Once it is trusted it is gone from the notice.
    await inRequest(owner.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, owner.session, a.source));
    expect((await inRequest(owner.token, () => a.security.newPasskeys!(owner.session))).passkeys).toEqual([]);
  });
});

describe('0201: who may call what, the export and the account\'s deletion', () => {
  it('gives the request login the request functions, the marker the mail worker, the export worker its reader, and nothing else', async () => {
    const direct = async (fn: string) => (await db.pool.query(`SELECT array_agg(coalesce(pg_get_userbyid(nullif(a.grantee,0))::text,'PUBLIC') ORDER BY 1) g FROM pg_proc p,aclexplode(p.proacl) a
      WHERE p.oid=to_regprocedure($1) AND a.grantee<>p.proowner`, [fn])).rows[0].g as string[] | null;
    for (const fn of ['identity.grant_passkey_after_sign_in_v2(jsonb,jsonb)', 'identity.begin_consumer_passkey_enrollment_v2(jsonb,jsonb,jsonb)', 'identity.complete_consumer_passkey_enrollment_v3(jsonb,jsonb,jsonb)',
      'identity.begin_consumer_security_step_up_v2(jsonb)', 'identity.complete_consumer_security_step_up_v2(jsonb,jsonb)', 'identity.rotate_passkey_trust_step_up(jsonb,jsonb)',
      'identity.complete_social_step_up_v2(jsonb,jsonb)', 'identity.read_consumer_auth_methods_v4(jsonb)', 'identity.read_new_passkeys(jsonb)', 'identity.trust_new_passkey(jsonb,jsonb)',
      'identity.remove_new_passkey(jsonb,jsonb)', 'identity.remove_consumer_auth_method_v2(jsonb,jsonb)', 'identity.read_email_confirm_code(jsonb)',
      'identity.request_email_confirm_code(jsonb,jsonb)', 'identity.complete_email_confirm_code(jsonb,jsonb)']) {
      expect(await direct(fn), fn).toEqual(['debateai_authorization_runtime']);
    }
    for (const fn of ['identity.claim_email_sign_in_mail_v2(integer)', 'identity.finish_email_sign_in_mail_v2(uuid,uuid,boolean,integer,integer)', 'identity.prune_email_sign_in_v2(integer)']) {
      expect(await direct(fn), fn).toEqual(['debateai_rls_all_accounts']);
    }
    expect(await direct('identity.read_data_export_new_passkeys(uuid,uuid)')).toEqual(['debateai_data_export_worker']);
    for (const fn of ['identity.session_sign_in_strong_internal(uuid)', 'identity.passkey_trusted_from_internal(uuid)', 'identity.new_passkey_wait_internal()',
      'identity.everyday_action_internal(text)', 'identity.end_new_passkey_sessions_internal(uuid,uuid)', 'identity.passkey_confirmation_admits_internal(uuid,jsonb)']) {
      expect(await direct(fn), fn).toBeNull();
    }
    await expect(runtime.query('SELECT identity.claim_email_sign_in_mail_v2(1000)')).rejects.toMatchObject({ code: '42501' });
  });

  it('exports each passkey born new, sweeps what is spent, and takes every row with the account', async () => {
    const { a, s, p } = await attacker();
    // A grant given to the weak session and never spent stays marked until the sweeper takes it.
    await inRequest(s.token, () => a.security.grantPasskeyAfterSignIn({}, s.session, a.source));
    expect(await waitGrantCount(a.userId)).toBe(1);
    const owner = await signInWithPasskey(a, a.first);
    await inRequest(owner.token, () => a.security.trustNewPasskey!({ factor_id: p.id }, owner.session, a.source));
    const exportId = randomUUID(), workerId = randomUUID();
    const exported = await db.pool.query(`SELECT identity.read_data_export_new_passkeys($1,$2) v`, [exportId, workerId]).then((r) => r.rows[0].v, (error: Error) => error);
    // Without a leased export the reader refuses; with one, it answers the rows.
    expect(exported).toBeInstanceOf(Error);
    const rows = (await db.pool.query(`SELECT jsonb_agg(jsonb_build_object('passkey_id',passkey_id,'vouched',vouched_at IS NOT NULL)) v FROM identity.passkey_wait WHERE user_id=$1`, [a.userId])).rows[0].v;
    expect(rows).toEqual([{ passkey_id: p.id, vouched: true }]);
    // The sweeper: permissions and marks 24 hours after they ended, codes after 24 hours.
    await db.pool.query("UPDATE identity.passkey_wait_grant SET created_at=created_at-interval '25 hours' WHERE user_id=$1", [a.userId]);
    await new PostgresEmailSignInMailRepository(runtimeSystem).prune(100);
    expect(await waitGrantCount(a.userId)).toBe(0);
    await db.pool.query('DELETE FROM identity."user" WHERE user_id=$1', [a.userId]);
    for (const table of ['identity.passkey_wait', 'identity.passkey_wait_grant', 'identity.passkey_trust_grant', 'identity.email_confirm_code']) {
      expect((await db.pool.query(`SELECT count(*)::int n FROM ${table} WHERE user_id=$1`, [a.userId])).rows[0].n, table).toBe(0);
    }
  });
});
