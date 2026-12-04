import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  AuthMethodsResponseSchema, contractInventory, createContractClient, EMAIL_SIGN_IN_CODE_LIFETIME_SECONDS, EMAIL_SIGN_IN_CODE_PATTERN, EMAIL_SIGN_IN_CODE_RESEND_SECONDS,
  EMAIL_SIGN_IN_CODE_TRIES, EMAIL_SIGN_IN_CODES_PER_DAY, EMAIL_SIGN_IN_CODES_PER_SIGN_IN, EmailCodesOnRequestSchema, EmailCodesResponseSchema, EmailSignInCodeCompleteRequestSchema,
  EmailSignInCodeSendRequestSchema, EmailSignInCodeSentResponseSchema, LoginContinuationResponseSchema, SocialLoginStatusResponseSchema, StepUpAuthorizationRequestSchema, StepUpResponseSchema
} from '@debateai/contract';
import { decrypt, encrypt, hashToken } from '@debateai/crypto';
import { copyOf, renderMail } from '@debateai/mail-templates';
import { buildApi } from '@debateai/api';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { renderAccountEmail } from '../../apps/api/src/account-mail-template.mjs';
import { accountMailDress } from '../../apps/api/src/account-mail-dress.js';
import { ConsumerSecurityService, consumerSecuritySession } from '../../apps/api/src/consumer-security.js';
import { EmailSignInMailWorker } from '../../apps/api/src/email-sign-in-mail.js';
import { emailSignInCodeAad, SessionService, type EmailCodeRepository } from '../../apps/api/src/sessions.js';
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from '../support/httpSession.js';

/**
 * The server half of sign in with an emailed code: the contract, the session service's two steps in front of migration
 * 0200 (the code made, sealed and hashed; the try; the generic refusals), the Settings switch, the four routes, the mail
 * worker and the two mails. The database's own rules are tests/integration/emailed-sign-in-code-0200.test.ts.
 */
const userId = '5b0f4d55-58b4-4f43-8f43-6a0b5c2d1e01', challengeId = '2d1c3b4a-5f6e-4a7b-8c9d-0e1f2a3b4c5d', ownerRef = '7a6b5c4d-3e2f-4a1b-9c8d-7e6f5a4b3c2d';
const auditToken = randomUUID();
const dek = randomBytes(32);
const expiresAt = '2026-12-01T10:10:00.000Z', resendAfter = '2026-12-01T10:01:00.000Z';
let sourceSequence = 0;
const source = () => ({ ip: `192.0.${Math.floor(++sourceSequence / 250)}.${sourceSequence % 250}`, userAgent: 'synthetic-emailed-code', requestId: randomUUID() });
const token = () => randomBytes(32).toString('base64url');
const authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value);

type Requested = Parameters<EmailCodeRepository['requestCode']>[0];
function codes(overrides: Partial<{ challenge: unknown; request: unknown; complete: unknown }> = {}) {
  const repository = {
    readChallenge: vi.fn(async () => ('challenge' in overrides ? overrides.challenge : { userId, challengeId, auditToken }) as never),
    requestCode: vi.fn(async (_input: Requested) => (overrides.request ?? { status: 'SENT', expiresAt, resendAfter }) as never),
    completeLogin: vi.fn(async (_input: Parameters<EmailCodeRepository['completeLogin']>[0]) => (overrides.complete ?? { status: 'SIGNED_IN', userId, ownerRef, sessionId: randomUUID() }) as never)
  };
  return repository;
}
async function service(repository: ReturnType<typeof codes>, onQueued = vi.fn()) {
  const failures: string[] = [], risk = vi.fn(async () => 'recorded');
  const sessions = await SessionService.create({
    repository: { recordLoginFailure: async (input: { reason: string }) => { failures.push(input.reason); } } as never,
    riskSignals: { recordForSession: risk } as never, onRiskSignalFailure: () => undefined,
    dekStore: { load: async () => Buffer.from(dek) } as never, argon2: {} as never, blindIndexKey: Buffer.alloc(32, 3), dummyPasswordHash: 'fixture', authPolicy, mfaPolicy,
    sessionPolicy: sessionPolicyFromValue(SESSION_POLICY_REGISTER_ROW.value, SESSION_POLICY_REGISTER_ROW.sourceRef),
    emailCodes: { repository, onQueued }
  });
  return { sessions, failures, risk, onQueued };
}
/** The code a send sealed for its mail, opened as the worker opens it. */
function sealedCode(input: Requested): string {
  return (JSON.parse(decrypt(dek, input.envelope, emailSignInCodeAad(userId, input.codeId)).toString('utf8')) as { code: string }).code;
}

describe('the contract of sign in with an emailed code', () => {
  it('names its numbers once, and they are the database\'s', () => {
    const sql = readFileSync('migrations/0200_emailed_sign_in_code.sql', 'utf8');
    expect(EMAIL_SIGN_IN_CODE_LIFETIME_SECONDS).toBe(600);
    expect(sql).toContain("exp:=LEAST(t+interval '10 minutes',c.created_at+interval '20 minutes');");
    expect(EMAIL_SIGN_IN_CODE_RESEND_SECONDS).toBe(60);
    expect(sql).toContain("v_last>t-interval '60 seconds'");
    expect(EMAIL_SIGN_IN_CODES_PER_SIGN_IN).toBe(3);
    expect(EMAIL_SIGN_IN_CODES_PER_DAY).toBe(10);
    expect(sql).toContain('IF v_count>=3 OR v_day>=10 OR');
    expect(EMAIL_SIGN_IN_CODE_TRIES).toBe(5);
    expect(sql).toContain('tries integer NOT NULL DEFAULT 0 CHECK(tries BETWEEN 0 AND 5)');
    expect(sql).toContain('IF k.tries+1>=5 THEN');
  });

  it('offers email_code after a password among four methods, never after a provider', () => {
    const continuation = (available_methods: unknown) => LoginContinuationResponseSchema.safeParse({ status: 'mfa_required', challenge_token: token(), available_methods });
    expect(continuation(['passkey', 'totp', 'recovery_code', 'email_code']).success).toBe(true);
    expect(continuation(['email_code']).success).toBe(true);
    expect(continuation(['passkey', 'totp', 'recovery_code', 'email_code', 'email_code']).success).toBe(false);
    expect(SocialLoginStatusResponseSchema.safeParse({ expires_at: expiresAt, available_methods: ['email_code'] }).success).toBe(false);
  });

  it('takes the challenge, then six digits; answers when the code ends and when another may be asked for', () => {
    expect(EmailSignInCodeSendRequestSchema.safeParse({ challenge_token: token() }).success).toBe(true);
    expect(EmailSignInCodeSendRequestSchema.safeParse({ challenge_token: token(), email: 'x@example.test' }).success).toBe(false);
    for (const code of ['000123', '999999']) expect(EmailSignInCodeCompleteRequestSchema.safeParse({ challenge_token: token(), code }).success, code).toBe(true);
    for (const code of ['12345', '1234567', '12345a', ' 123456', 123456]) expect(EmailSignInCodeCompleteRequestSchema.safeParse({ challenge_token: token(), code }).success, String(code)).toBe(false);
    expect(EMAIL_SIGN_IN_CODE_PATTERN.test('012345')).toBe(true);
    expect(EmailSignInCodeSentResponseSchema.safeParse({ status: 'code_sent', expires_at: expiresAt, resend_after: null }).success).toBe(true);
    expect(EmailSignInCodeSentResponseSchema.safeParse({ status: 'code_sent', expires_at: expiresAt, resend_after: resendAfter, email: 'x' }).success).toBe(false);
  });

  it('adds ENABLE_EMAIL_CODES to the step-up, the switch\'s shapes, and email_codes to the sign-in methods (optional)', () => {
    expect(StepUpAuthorizationRequestSchema.safeParse({ action: 'ENABLE_EMAIL_CODES' }).success).toBe(true);
    expect(StepUpResponseSchema.safeParse({ status: 'step_up_complete', csrf_token: token(), step_up_grant: { action: 'ENABLE_EMAIL_CODES', token: token(), expires_at: expiresAt } }).success).toBe(true);
    expect(EmailCodesOnRequestSchema.safeParse({ step_up_grant: token() }).success).toBe(true);
    expect(EmailCodesOnRequestSchema.safeParse({}).success).toBe(false);
    expect(EmailCodesResponseSchema.safeParse({ email_codes: 'not_offered' }).success).toBe(true);
    const methods = { methods: [], recovery_codes_remaining: 0, available_step_up_methods: [], step_up_providers: [] };
    expect(AuthMethodsResponseSchema.safeParse(methods).success).toBe(true);
    for (const email_codes of ['on', 'off', 'not_offered']) expect(AuthMethodsResponseSchema.safeParse({ ...methods, email_codes }).success).toBe(true);
    expect(AuthMethodsResponseSchema.safeParse({ ...methods, email_codes: true }).success).toBe(false);
    for (const route of ['POST /v1/auth/login/email-code/send', 'POST /v1/auth/login/email-code/complete', 'POST /v1/account/email-codes/off', 'POST /v1/account/email-codes/on']) {
      expect(contractInventory.routes).toContain(route);
    }
  });

  it('gives the page four client methods with the right bodies', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const answers: Record<string, unknown> = {
      '/v1/auth/login/email-code/send': { status: 'code_sent', expires_at: expiresAt, resend_after: resendAfter },
      '/v1/auth/login/email-code/complete': { status: 'authenticated', session: { asker_id: `owner:${ownerRef}`, session_id: randomUUID(), caller_scope: 'ASKER', ownership_provenance: 'server_session', provisional_identity_model: false } },
      '/v1/account/email-codes/off': { email_codes: 'off' }, '/v1/account/email-codes/on': { email_codes: 'on' }
    };
    const fetchImplementation = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      calls.push({ path: url.pathname, body: JSON.parse(String(init?.body)) });
      return Response.json(answers[url.pathname]);
    }) as typeof fetch;
    const client = createContractClient('https://api.debateai.test', fetchImplementation);
    const challenge = token(), grant = token();
    await expect(client.sendEmailSignInCode(challenge)).resolves.toMatchObject({ status: 'code_sent' });
    await client.completeEmailSignInCode(challenge, '012345').catch(() => undefined);
    await expect(client.switchOffEmailCodes()).resolves.toEqual({ email_codes: 'off' });
    await expect(client.switchOnEmailCodes(grant)).resolves.toEqual({ email_codes: 'on' });
    expect(calls).toEqual([{ path: '/v1/auth/login/email-code/send', body: { challenge_token: challenge } }, { path: '/v1/auth/login/email-code/complete', body: { challenge_token: challenge, code: '012345' } },
      { path: '/v1/account/email-codes/off', body: {} }, { path: '/v1/account/email-codes/on', body: { step_up_grant: grant } }]);
  });
});

describe('SessionService.sendEmailCode', () => {
  it('makes six digits, seals them for the mail under the account\'s key and hands the database only a hash tied to the sign-in', async () => {
    const repository = codes(), { sessions, onQueued } = await service(repository);
    const challengeToken = token(), at = source();
    const answer = await sessions.sendEmailCode({ challengeToken }, at);
    expect(answer).toEqual({ expiresAt: new Date(expiresAt), resendAfter: new Date(resendAfter) });
    expect(repository.readChallenge).toHaveBeenCalledWith(hashToken('login-challenge', challengeToken), expect.stringMatching(/^sha256:[0-9a-f]{64}$/u));
    const input = repository.requestCode.mock.calls[0]![0];
    const code = sealedCode(input);
    expect(code).toMatch(/^\d{6}$/u);
    expect(input.codeHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(JSON.stringify(input)).not.toContain(`"${code}"`);
    expect(input.challengeHash).toBe(hashToken('login-challenge', challengeToken));
    // The hash is keyed: the bare HMAC of the code under no secret, or a plain digest, is not it.
    expect(input.codeHash).not.toBe(createHmac('sha256', Buffer.alloc(0)).update(code).digest('hex'));
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it('hashes the same code to the same value for its sign-in, and to another value for another sign-in', async () => {
    const repository = codes(), { sessions } = await service(repository);
    await sessions.sendEmailCode({ challengeToken: token() }, source());
    const first = repository.requestCode.mock.calls[0]![0], code = sealedCode(first);
    // Finishing with that code sends the same hash; another sign-in's id gives another one.
    await sessions.completeEmailCodeLogin({ challengeToken: token(), code }, source());
    expect(repository.completeLogin.mock.calls[0]![0]).toMatchObject({ codeHash: first.codeHash });
    repository.readChallenge.mockResolvedValueOnce({ userId, challengeId: randomUUID(), auditToken } as never);
    await sessions.completeEmailCodeLogin({ challengeToken: token(), code }, source());
    expect(repository.completeLogin.mock.calls[1]![0].codeHash).not.toBe(first.codeHash);
  });

  it('draws uniformly with leading zeros kept', async () => {
    const repository = codes(), { sessions } = await service(repository);
    for (let index = 0; index < 400; index++) await sessions.sendEmailCode({ challengeToken: token() }, source());
    const drawn = repository.requestCode.mock.calls.map(([input]) => sealedCode(input));
    expect(drawn.every((code) => /^\d{6}$/u.test(code))).toBe(true);
    expect(drawn.some((code) => code.startsWith('0'))).toBe(true);
    expect(new Set(drawn).size).toBeGreaterThan(390);
  });

  it('refuses a sign-in the database does not admit, alike and before any code is made', async () => {
    const repository = codes({ challenge: null }), { sessions, failures, onQueued } = await service(repository);
    await expect(sessions.sendEmailCode({ challengeToken: token() }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await expect(sessions.sendEmailCode({ challengeToken: 'not a token' }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(repository.requestCode).not.toHaveBeenCalled();
    expect(onQueued).not.toHaveBeenCalled();
    expect(failures).toEqual(['AUTH_MFA_INVALID', 'AUTH_MFA_INVALID']);
  });

  it('answers a database limit as MFA_RATE_LIMITED and a late refusal as the generic one, and wakes no worker', async () => {
    const limited = codes({ request: { status: 'LIMITED' } }), first = await service(limited);
    await expect(first.sessions.sendEmailCode({ challengeToken: token() }, source())).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    expect(first.failures).toEqual(['AUTH_RATE_LIMITED']);
    const invalid = codes({ request: { status: 'INVALID' } }), second = await service(invalid);
    await expect(second.sessions.sendEmailCode({ challengeToken: token() }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(first.onQueued).not.toHaveBeenCalled();
    expect(second.onQueued).not.toHaveBeenCalled();
  });

  it('takes the per-source budget before the database', async () => {
    const repository = codes(), { sessions } = await service(repository), at = source();
    let refused = 0;
    for (let index = 0; index < 25; index++) await sessions.sendEmailCode({ challengeToken: token() }, at).catch((error: { code?: string }) => { if (error.code === 'MFA_RATE_LIMITED') refused++; });
    expect(refused).toBeGreaterThan(0);
    expect(repository.readChallenge.mock.calls.length).toBeLessThan(25);
  });
});

describe('SessionService.completeEmailCodeLogin', () => {
  it('signs in with the database\'s session, records the sign-in\'s risk signal and wakes the notice worker', async () => {
    const repository = codes(), { sessions, risk, onQueued } = await service(repository);
    const result = await sessions.completeEmailCodeLogin({ challengeToken: token(), code: '004211' }, source());
    expect(result).toMatchObject({ status: 'authenticated', session: { asker_id: `owner:${ownerRef}` } });
    const input = repository.completeLogin.mock.calls[0]![0];
    expect(input.material.sessionTokenHash).toBe(hashToken('session', result.sessionToken));
    expect(input.material.csrfTokenHash).toBe(hashToken('csrf', result.csrfToken));
    expect(input.material.absoluteExpiresAt.getTime()).toBeGreaterThan(input.material.idleExpiresAt.getTime() - 1);
    expect(risk).toHaveBeenCalledWith(expect.objectContaining({ kind: 'LOGIN_SUCCESS', tokenHash: hashToken('session', result.sessionToken) }));
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it('refuses a wrong code with the generic answer and a code out of tries with MFA_RATE_LIMITED', async () => {
    const wrong = codes({ complete: { status: 'WRONG' } }), one = await service(wrong);
    await expect(one.sessions.completeEmailCodeLogin({ challengeToken: token(), code: '123456' }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(one.failures).toEqual(['AUTH_MFA_INVALID']);
    const spent = codes({ complete: { status: 'TOO_MANY_TRIES' } }), two = await service(spent);
    await expect(two.sessions.completeEmailCodeLogin({ challengeToken: token(), code: '123456' }, source())).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    expect(two.failures).toEqual(['AUTH_RATE_LIMITED']);
    expect(one.risk).not.toHaveBeenCalled();
  });

  it('never asks the database about anything but six digits of an admitted sign-in', async () => {
    const repository = codes(), { sessions } = await service(repository);
    for (const code of ['12345', '1234567', 'abcdef', '']) await expect(sessions.completeEmailCodeLogin({ challengeToken: token(), code }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    const notAdmitted = codes({ challenge: null }), other = await service(notAdmitted);
    await expect(other.sessions.completeEmailCodeLogin({ challengeToken: token(), code: '123456' }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(repository.completeLogin).not.toHaveBeenCalled();
    expect(notAdmitted.completeLogin).not.toHaveBeenCalled();
  });

  it('shares the sign-in\'s budget with the other second steps: a sixth try of one sign-in is refused before the database', async () => {
    const repository = codes({ complete: { status: 'WRONG' } }), { sessions } = await service(repository), challengeToken = token(), at = source();
    const answers: string[] = [];
    for (let index = 0; index < 6; index++) await sessions.completeEmailCodeLogin({ challengeToken, code: '123456' }, at).catch((error: { code: string }) => { answers.push(error.code); });
    expect(answers.at(-1)).toBe('MFA_RATE_LIMITED');
    expect(repository.completeLogin.mock.calls.length).toBeLessThan(6);
  });
});

describe('the Settings switch', () => {
  const dependencies = { publicAppUrl: 'https://example.test', argon2: {} as never, mfaPolicy, authPolicy };
  const httpIdentity = testHttpIdentity('emailed-code-switch'), identity = httpIdentity.authenticated;
  async function producer() {
    const { sessions } = await service(codes());
    const actual = sessions.consumerProducer();
    return { ...actual, admit: vi.fn(actual.admit) };
  }

  it('switches off with the session alone and on with the grant\'s hash, each after the account-security budget', async () => {
    const sessions = await producer(), emailCodes = { switchOff: vi.fn(async () => 'off' as const), switchOn: vi.fn(async () => 'on' as const) };
    const security = new ConsumerSecurityService({} as never, sessions, { ...dependencies, emailCodes });
    const at = source(), grant = token();
    expect(await security.switchOffEmailCodes({}, identity, at)).toEqual({ email_codes: 'off' });
    expect(emailCodes.switchOff).toHaveBeenCalledWith(consumerSecuritySession(identity), at);
    expect(await security.switchOnEmailCodes({ step_up_grant: grant }, identity, at)).toEqual({ email_codes: 'on' });
    expect(emailCodes.switchOn).toHaveBeenCalledWith(consumerSecuritySession(identity), hashToken('step-up-grant', grant), at);
    expect(sessions.admit.mock.calls.map(([operation]) => operation)).toEqual(['EMAIL_CODES_SWITCH', 'EMAIL_CODES_SWITCH']);
    await expect(security.switchOffEmailCodes({ enabled: false }, identity, at)).rejects.toThrow('AUTH_INPUT_INVALID');
    await expect(security.switchOnEmailCodes({}, identity, at)).rejects.toThrow('AUTH_INPUT_INVALID');
  });

  it('answers the routes with the state, refuses without CSRF, and turns the database\'s refusal into 401', async () => {
    const sessions = await producer();
    const emailCodes = { switchOff: vi.fn(async () => 'off' as const), switchOn: vi.fn(async () => { throw new Error('CONSUMER_SECURITY_INVALID'); }) };
    const security = new ConsumerSecurityService({} as never, sessions, { ...dependencies, emailCodes });
    const app = buildApi({ application: {} as never, consumerSecurity: security, sessions: testSessionApplication([httpIdentity]), allowedOrigin: TEST_APP_ORIGIN });
    try {
      const off = await app.inject({ method: 'POST', url: '/v1/account/email-codes/off', remoteAddress: '192.0.2.71', headers: testSessionHeaders(httpIdentity, true), payload: {} });
      expect(off.statusCode).toBe(200);
      expect(EmailCodesResponseSchema.parse(off.json())).toEqual({ email_codes: 'off' });
      const noCsrf = await app.inject({ method: 'POST', url: '/v1/account/email-codes/off', remoteAddress: '192.0.2.71', headers: testSessionHeaders(httpIdentity, false), payload: {} });
      expect(noCsrf.statusCode).toBe(403);
      const on = await app.inject({ method: 'POST', url: '/v1/account/email-codes/on', remoteAddress: '192.0.2.71', headers: testSessionHeaders(httpIdentity, true), payload: { step_up_grant: token() } });
      expect(on.statusCode).toBe(401);
      expect(on.json().error).toBe('AUTH_CREDENTIALS_INVALID');
      const signedOut = await app.inject({ method: 'POST', url: '/v1/account/email-codes/off', remoteAddress: '192.0.2.71', headers: { origin: TEST_APP_ORIGIN }, payload: {} });
      expect(signedOut.statusCode).toBe(401);
    } finally { await app.close(); }
  });
});

describe('POST /v1/auth/login/email-code/send and /complete', () => {
  const httpIdentity = testHttpIdentity('emailed-code-routes');
  async function api(overrides: Partial<{ send: () => Promise<unknown>; complete: () => Promise<unknown> }> = {}) {
    const sendEmailCode = vi.fn(overrides.send ?? (async () => ({ expiresAt: new Date(expiresAt), resendAfter: null })));
    const completeEmailCodeLogin = vi.fn(overrides.complete ?? (async () => ({ status: 'authenticated', sessionToken: token(), csrfToken: token(),
      session: { asker_id: `owner:${ownerRef}`, session_id: randomUUID(), caller_scope: 'ASKER', ownership_provenance: 'server_session', provisional_identity_model: false } })));
    const sessions = { ...testSessionApplication([httpIdentity]), sendEmailCode, completeEmailCodeLogin };
    return { app: buildApi({ application: {} as never, sessions: sessions as never, allowedOrigin: TEST_APP_ORIGIN }), sendEmailCode, completeEmailCodeLogin };
  }
  const post = (app: Awaited<ReturnType<typeof api>>['app'], url: string, payload: unknown) =>
    app.inject({ method: 'POST', url, remoteAddress: '192.0.2.81', headers: { origin: TEST_APP_ORIGIN, 'user-agent': 'synthetic-browser' }, payload: payload as never });

  it('answers code_sent with the code\'s end and no address, and signs in with cookies as the login does', async () => {
    const { app, sendEmailCode, completeEmailCodeLogin } = await api();
    try {
      const challenge = token();
      const sent = await post(app, '/v1/auth/login/email-code/send', { challenge_token: challenge });
      expect(sent.statusCode).toBe(200);
      expect(EmailSignInCodeSentResponseSchema.parse(sent.json())).toEqual({ status: 'code_sent', expires_at: expiresAt, resend_after: null });
      expect(sendEmailCode).toHaveBeenCalledWith({ challengeToken: challenge }, expect.objectContaining({ userAgent: 'synthetic-browser' }));
      const done = await post(app, '/v1/auth/login/email-code/complete', { challenge_token: challenge, code: '000777' });
      expect(done.statusCode).toBe(200);
      expect(done.json()).toMatchObject({ status: 'authenticated' });
      expect([done.headers['set-cookie'] ?? []].flat().map(String).some((cookie) => cookie.startsWith('__Host-debateai-session='))).toBe(true);
      expect(completeEmailCodeLogin).toHaveBeenCalledWith({ challengeToken: challenge, code: '000777' }, expect.anything());
    } finally { await app.close(); }
  });

  it('answers a refusal 401, a limit 429 and a malformed body 400, and needs the site\'s own origin', async () => {
    const { AuthFlowError } = await import('../../apps/api/src/registration.js');
    const { app, sendEmailCode } = await api({ send: async () => { throw new AuthFlowError('MFA_RATE_LIMITED'); }, complete: async () => { throw new AuthFlowError('AUTH_CREDENTIALS_INVALID'); } });
    try {
      expect((await post(app, '/v1/auth/login/email-code/send', { challenge_token: token() })).statusCode).toBe(429);
      const wrong = await post(app, '/v1/auth/login/email-code/complete', { challenge_token: token(), code: '123456' });
      expect(wrong.statusCode).toBe(401);
      expect(wrong.json().error).toBe('AUTH_CREDENTIALS_INVALID');
      expect((await post(app, '/v1/auth/login/email-code/complete', { challenge_token: token(), code: '12345' })).statusCode).toBe(400);
      expect((await post(app, '/v1/auth/login/email-code/send', { challenge_token: token(), email: 'someone@example.test' })).statusCode).toBe(400);
      const calls = sendEmailCode.mock.calls.length;
      const foreign = await app.inject({ method: 'POST', url: '/v1/auth/login/email-code/send', remoteAddress: '192.0.2.81', headers: { origin: 'https://evil.example' }, payload: { challenge_token: token() } });
      expect(foreign.statusCode).toBe(403);
      expect(sendEmailCode.mock.calls.length).toBe(calls);
    } finally { await app.close(); }
  });
});

describe('the mail worker and the two mails', () => {
  const codeId = randomUUID(), channelId = randomUUID();
  const address = (field: string, value: string) => encrypt(dek, Buffer.from(value), ['identity', field, userId, 'run:none', userId, `user-dek:${userId}`, '1']);
  function claim(kind: 'CODE' | 'NEW_SIGN_IN', overrides: Record<string, unknown> = {}) {
    return { mailId: randomUUID(), leaseId: randomUUID(), userId, kind, codeId: kind === 'CODE' ? codeId : null, channelId,
      channelType: 'email' as const, addressCiphertext: address('user.email_ciphertext', 'person@example.test'),
      payload: kind === 'CODE' ? encrypt(dek, Buffer.from(JSON.stringify({ code: '009876' })), emailSignInCodeAad(userId, codeId)) : null,
      happenedAt: '2026-12-01T10:00:00.000Z', expiresAt: kind === 'CODE' ? expiresAt : null, mailLocale: 'ro', ...overrides };
  }
  function worker(claims: unknown[], failSend = false) {
    const queue = [...claims];
    const repository = { claim: vi.fn(async () => (queue.shift() ?? null) as never), finish: vi.fn(async (_claim: unknown, _sent: boolean, _retryMs: number, _max: number) => true),
      prune: vi.fn(async () => 0) };
    const codeSender = { sendTemplated: vi.fn(async () => { if (failSend) throw new Error('MAIL_TRANSPORT_FAILED'); }) };
    const noticeSender = { sendConsumerSecurityNotice: vi.fn(async () => undefined) };
    const diagnostics: string[] = [];
    return { repository, codeSender, noticeSender, diagnostics,
      worker: new EmailSignInMailWorker({ repository, users: { load: async () => Buffer.from(dek) } as never, codeSender, noticeSender, leaseMs: 10_000, reportDiagnostic: (code) => { diagnostics.push(code); } }) };
  }

  it('opens the code with the account\'s key and sends the SIGN_IN_CODE mail in the row\'s language, then settles it as sent', async () => {
    const code = claim('CODE'), run = worker([code]);
    await run.worker.reconcile();
    expect(run.codeSender.sendTemplated).toHaveBeenCalledWith({ to: 'person@example.test', templateId: 'SIGN_IN_CODE', locale: 'ro', params: { code: '009876' }, messageId: code.mailId });
    expect(run.repository.finish).toHaveBeenCalledWith(code, true, 30_000, 3);
    expect(run.repository.prune).toHaveBeenCalledTimes(1);
  });

  it('sends the notice to each address as a security notice with the sign-in\'s time', async () => {
    const notice = claim('NEW_SIGN_IN', { channelType: 'recovery_email', addressCiphertext: address('user.recovery_email_ciphertext', 'backup@example.test') }), run = worker([notice]);
    await run.worker.reconcile();
    expect(run.noticeSender.sendConsumerSecurityNotice).toHaveBeenCalledWith({ recipient: 'backup@example.test', messageId: notice.mailId, eventKind: 'NEW_SIGN_IN',
      happenedAt: new Date('2026-12-01T10:00:00.000Z'), display: { locale: 'ro', timeZone: null } });
    expect(run.codeSender.sendTemplated).not.toHaveBeenCalled();
  });

  it('never sends a code to a recovery address or one sealed for another code, and settles a failed send for a retry', async () => {
    const run = worker([claim('CODE', { channelType: 'recovery_email', addressCiphertext: address('user.recovery_email_ciphertext', 'backup@example.test') }),
      claim('CODE', { codeId: randomUUID() }), claim('CODE')], true);
    await run.worker.reconcile();
    expect(run.codeSender.sendTemplated).toHaveBeenCalledTimes(1);
    expect(run.repository.finish.mock.calls.map(([, sent]) => sent)).toEqual([false, false, false]);
    expect(run.diagnostics.filter((code) => code === 'EMAIL_SIGN_IN_MAIL_PENDING')).toHaveLength(3);
    expect(run.diagnostics.join(' ')).not.toMatch(/\d{6}/u);
  });

  it('writes the code mail in plain words, with the code in the body only', () => {
    const mail = renderMail('SIGN_IN_CODE', 'en', { code: '012345' });
    expect(mail.subject).toBe('Your sign-in code');
    // Mail servers log subjects, so the code is never there; it stands large on its own line, then what to do with it.
    expect(mail.subject).not.toMatch(/\d/u);
    expect(mail.text.startsWith("Here's your sign-in code\n\n012345\n\nType it on the sign-in page to finish signing in.\n\n")).toBe(true);
    expect(mail.html).toContain('<span>012</span><span style="padding-left:0.4em">345</span>');
    expect(mail.text).toContain('10 minutes, and only in the browser where you typed your password');
    expect(mail.text).toContain("Wasn't you?\nThen someone knows your password");
    expect(mail.text).toContain("Don't give it to anyone.");
    expect(mail.text).toContain('Settings → Security');
    // Every language has the sentences (English until a release).
    expect(renderMail('SIGN_IN_CODE', 'ro', { code: '012345' }).text).toContain('012345');
  });

  it('writes the new sign-in notice with its time and what to do', () => {
    const mail = renderAccountEmail({ template: 'security-new-sign-in-v1', recipient: 'person@example.test', expiresAt: new Date('2026-12-01T10:00:00Z'),
      messageId: '11111111-1111-4111-8111-111111111111', copy: (key: string) => copyOf('en', key), ...accountMailDress() });
    expect(mail.subject).toBe('New sign-in to your account');
    expect(mail.text).toContain('Someone signed in on 1 December 2026, 10:00 (UTC) with your password and a code we emailed');
    expect(mail.text).toContain("If that was you, you're all set.");
    expect(mail.text).toContain('switch off emailed codes');
  });

  it('tells every reader that the code went to the sign-in address, because the notice also reaches a recovery address', () => {
    // The notice goes to every verified address of the account (migration 0200: channel types email and
    // recovery_email), while the code is only ever mailed to the sign-in address. A recovery address must not read
    // that the code came to it.
    const mail = renderAccountEmail({ template: 'security-new-sign-in-v1', recipient: 'person@example.test', expiresAt: new Date('2026-12-01T10:00:00Z'),
      messageId: '11111111-1111-4111-8111-111111111111', copy: (key: string) => copyOf('en', key), ...accountMailDress() });
    expect(mail.text).toContain('a code we emailed to your sign-in address');
    expect(mail.text).not.toContain('a code we emailed to this address');
  });
});
