import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import {
  AuthMethodsResponseSchema, ContractHttpError, contractInventory, createContractClient, EmailConfirmCodeCompleteRequestSchema, EmailConfirmCodeSendRequestSchema,
  EVERYDAY_CONFIRMATION_ACTIONS, NEW_PASSKEY_VOUCH_WINDOW_SECONDS, NEW_PASSKEY_WAIT_SECONDS, NewPasskeyDecisionRequestSchema, NewPasskeysResponseSchema,
  PasskeyNotYetTrustedSchema, StepUpAuthorizationRequestSchema, StepUpGrantResponseSchema, StepUpResponseSchema
} from '@debateai/contract';
import { decrypt, encrypt, hashToken } from '@debateai/crypto';
import { PasskeyNotYetTrustedError, passkeyWaitingRefusal, PostgresConsumerAuthRepository, PostgresConsumerSecurityRepository } from '@debateai/db';
import { renderMail } from '@debateai/mail-templates';
import { buildApi } from '@debateai/api';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { ConsumerSecurityService, consumerSecuritySession } from '../../apps/api/src/consumer-security.js';
import { EmailSignInMailWorker } from '../../apps/api/src/email-sign-in-mail.js';
import { emailConfirmCodeAad, SessionService, type EmailConfirmCodeRepository } from '../../apps/api/src/sessions.js';
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from '../support/httpSession.js';

/**
 * The server half of a new passkey's wait (migration 0201): the contract, the services in front of the database's rules
 * ("It was me", "Remove it", the light reader, the emailed confirmation code), the routes, the refusal told apart from a
 * wrong passkey, the mail worker's new mail and its words. The database's own rules are
 * tests/integration/new-passkey-wait-0201.test.ts.
 */
const authPolicy = authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS), mfaPolicy = mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value);
const dependencies = { publicAppUrl: 'https://example.test', argon2: {} as never, mfaPolicy, authPolicy };
const sql = readFileSync('migrations/0201_new_passkey_wait.sql', 'utf8');
const httpIdentity = testHttpIdentity('new-passkey-wait'), identity = httpIdentity.authenticated;
const factorId = 'c699bf9c-cf7f-4aaa-bec2-69bad787fe67', runId = '2d1c3b4a-5f6e-4a7b-8c9d-0e1f2a3b4c5d';
const trustedFrom = '2026-12-08T10:00:00.000Z', expiresAt = '2026-12-01T10:10:00.000Z';
const dek = randomBytes(32);
let sourceSequence = 0;
const source = () => ({ ip: `192.0.2.${(++sourceSequence % 250) + 1}`, userAgent: 'synthetic-new-passkey', requestId: randomUUID() });
const token = () => randomBytes(32).toString('base64url');

async function producer() {
  const sessions = await SessionService.create({ repository: { recordLoginFailure: async () => undefined } as never, riskSignals: {} as never, onRiskSignalFailure: () => undefined,
    dekStore: {} as never, argon2: {} as never, blindIndexKey: Buffer.alloc(32, 3), dummyPasswordHash: 'fixture', authPolicy, mfaPolicy,
    sessionPolicy: sessionPolicyFromValue(SESSION_POLICY_REGISTER_ROW.value, SESSION_POLICY_REGISTER_ROW.sourceRef) });
  const actual = sessions.consumerProducer();
  return { ...actual, admit: vi.fn(actual.admit) };
}

describe('the contract of a new passkey', () => {
  it('names the 7 days, the 10 minutes and the everyday actions once each, and they are the database\'s', () => {
    expect(NEW_PASSKEY_WAIT_SECONDS).toBe(7 * 24 * 3600);
    expect(NEW_PASSKEY_VOUCH_WINDOW_SECONDS).toBe(600);
    expect([...sql.matchAll(/identity\.new_passkey_wait_internal\(\) RETURNS interval\nLANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS \$\$ SELECT interval '(\d+) days' \$\$/gu)]
      .map((match) => Number(match[1]) * 24 * 3600)).toEqual([NEW_PASSKEY_WAIT_SECONDS]);
    expect([...sql.matchAll(/identity\.new_passkey_vouch_window_internal\(\) RETURNS interval\nLANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path=pg_catalog AS \$\$ SELECT interval '(\d+) minutes' \$\$/gu)]
      .map((match) => Number(match[1]) * 60)).toEqual([NEW_PASSKEY_VOUCH_WINDOW_SECONDS]);
    // Nowhere else does the step spell either length out.
    expect(sql.match(/interval '7 days'/gu)).toHaveLength(1);
    expect([...EVERYDAY_CONFIRMATION_ACTIONS].sort()).toEqual(['DELETE_PRIVATE_DEBATE', 'EXPORT_DATA', 'PUBLISH']);
    expect(sql).toContain(`SELECT COALESCE(p_action IN(${EVERYDAY_CONFIRMATION_ACTIONS.map((action) => `'${action}'`).join(',')}),false)`);
  });

  it('adds TRUST_PASSKEY for one factor to the confirmations, and its grant', () => {
    expect(StepUpAuthorizationRequestSchema.safeParse({ action: 'TRUST_PASSKEY', target_factor_id: factorId }).success).toBe(true);
    expect(StepUpAuthorizationRequestSchema.safeParse({ action: 'TRUST_PASSKEY' }).success).toBe(false);
    expect(StepUpGrantResponseSchema.safeParse({ action: 'TRUST_PASSKEY', target_factor_id: factorId, token: token(), expires_at: expiresAt }).success).toBe(true);
  });

  it('reads trusted_from, email_code and new_passkey_actions on the sign-in methods, and still reads an answer without them', () => {
    const method = { factor_id: factorId, type: 'passkey', label: null, created_at: expiresAt, last_used_at: null, removable: true, synced: true };
    const answer = { methods: [{ ...method, trusted_from: trustedFrom }], recovery_codes_remaining: 9, available_step_up_methods: ['passkey', 'password_totp', 'provider', 'email_code'],
      step_up_providers: [], email_codes: 'on', new_passkey_actions: { trust: 'after_confirmation', remove: 'now' } };
    expect(AuthMethodsResponseSchema.safeParse(answer).success).toBe(true);
    expect(AuthMethodsResponseSchema.safeParse({ ...answer, methods: [{ ...method, trusted_from: null }] }).success).toBe(true);
    expect(AuthMethodsResponseSchema.safeParse({ methods: [method], recovery_codes_remaining: 9, available_step_up_methods: ['passkey'], step_up_providers: [] }).success).toBe(true);
    expect(AuthMethodsResponseSchema.safeParse({ ...answer, new_passkey_actions: { trust: 'later', remove: 'now' } }).success).toBe(false);
  });

  it('lets an emailed code ask for the everyday actions only, with their targets, and takes six digits', () => {
    for (const authorization of [{ action: 'PUBLISH', target_run_id: runId }, { action: 'DELETE_PRIVATE_DEBATE', target_run_id: runId }, { action: 'EXPORT_DATA' }]) {
      expect(EmailConfirmCodeSendRequestSchema.safeParse({ authorization }).success, authorization.action).toBe(true);
    }
    for (const authorization of [{ action: 'CHANGE_EMAIL' }, { action: 'ADD_PASSKEY' }, { action: 'PUBLISH' }, { action: 'EXPORT_DATA', target_run_id: runId },
      { action: 'REMOVE_AUTH_METHOD', target_factor_id: factorId }, { action: 'TRUST_PASSKEY', target_factor_id: factorId }]) {
      expect(EmailConfirmCodeSendRequestSchema.safeParse({ authorization }).success, JSON.stringify(authorization)).toBe(false);
    }
    expect(EmailConfirmCodeCompleteRequestSchema.safeParse({ code: '012345' }).success).toBe(true);
    expect(EmailConfirmCodeCompleteRequestSchema.safeParse({ code: '12345' }).success).toBe(false);
    expect(NewPasskeyDecisionRequestSchema.safeParse({ factor_id: factorId }).success).toBe(true);
    expect(NewPasskeyDecisionRequestSchema.safeParse({ factor_id: factorId, step_up_grant: token() }).success).toBe(true);
    expect(NewPasskeyDecisionRequestSchema.safeParse({ factor_id: 'nope' }).success).toBe(false);
  });

  it('names the five routes', () => {
    for (const route of ['GET /v1/account/new-passkeys', 'POST /v1/account/new-passkeys/trust', 'POST /v1/account/new-passkeys/remove',
      'POST /v1/auth/step-up/email-code/send', 'POST /v1/auth/step-up/email-code/complete']) {
      expect(contractInventory.routes, route).toContain(route);
    }
  });

  it('gives the page five client methods with the right bodies, and reads the refusal\'s date', async () => {
    const seen: { url: string; method: string; body: unknown }[] = [];
    const fetcher = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
      const url = String(input), body = init?.body === undefined ? undefined : JSON.parse(String(init.body));
      seen.push({ url: new URL(url).pathname, method: init?.method ?? 'GET', body });
      if (url.endsWith('/v1/account/new-passkeys')) return new Response(JSON.stringify({ passkeys: [], actions: { trust: 'now', remove: 'now' } }), { status: 200 });
      if (url.endsWith('/send')) return new Response(JSON.stringify({ status: 'code_sent', expires_at: expiresAt, resend_after: null }), { status: 200 });
      if (url.endsWith('/complete')) return new Response(JSON.stringify({ error: 'PASSKEY_NOT_YET_TRUSTED', message: 'PASSKEY_NOT_YET_TRUSTED', trusted_from: trustedFrom }), { status: 409 });
      return new Response(null, { status: 204 });
    });
    const client = createContractClient('https://api.example.test', fetcher as typeof fetch);
    expect(await client.readNewPasskeys()).toEqual({ passkeys: [], actions: { trust: 'now', remove: 'now' } });
    await client.trustNewPasskey(factorId);
    await client.removeNewPasskey(factorId, 'g'.repeat(43));
    expect(await client.sendEmailConfirmCode({ action: 'EXPORT_DATA' })).toEqual({ status: 'code_sent', expires_at: expiresAt, resend_after: null });
    const refused = await client.completeEmailConfirmCode('012345').then(() => null, (error: unknown) => error);
    expect(refused).toBeInstanceOf(ContractHttpError);
    expect(refused).toMatchObject({ status: 409, serverCode: 'PASSKEY_NOT_YET_TRUSTED', passkeyTrustedFrom: trustedFrom });
    expect(seen).toEqual([
      { url: '/v1/account/new-passkeys', method: 'GET', body: undefined },
      { url: '/v1/account/new-passkeys/trust', method: 'POST', body: { factor_id: factorId } },
      { url: '/v1/account/new-passkeys/remove', method: 'POST', body: { factor_id: factorId, step_up_grant: 'g'.repeat(43) } },
      { url: '/v1/auth/step-up/email-code/send', method: 'POST', body: { authorization: { action: 'EXPORT_DATA' } } },
      { url: '/v1/auth/step-up/email-code/complete', method: 'POST', body: { code: '012345' } }
    ]);
  });
});

describe('the database\'s refusal of a new passkey', () => {
  it('becomes a PasskeyNotYetTrustedError with its time; anything else passes as it was', () => {
    const refusal = passkeyWaitingRefusal(Object.assign(new Error('CONSUMER_SECURITY_PASSKEY_WAITING'), { detail: '2026-12-08T12:00:00.123456+02:00' }));
    expect(refusal).toBeInstanceOf(PasskeyNotYetTrustedError);
    expect((refusal as PasskeyNotYetTrustedError).trustedFrom.toISOString()).toBe(trustedFrom.replace('.000Z', '.123Z'));
    const other = new Error('CONSUMER_SECURITY_INVALID');
    expect(passkeyWaitingRefusal(other)).toBe(other);
    const undated = Object.assign(new Error('CONSUMER_SECURITY_PASSKEY_WAITING'), { detail: 'soon' });
    expect(passkeyWaitingRefusal(undated)).toBe(undated);
  });

  it('is raised by the repository for a confirmation\'s beginning and end, which call the step\'s functions', async () => {
    const audit = { hashSourceIp: async () => 'a'.repeat(64), hashUserAgent: async () => 'b'.repeat(64) };
    const queries: string[] = [];
    const waiting = () => Object.assign(new Error('CONSUMER_SECURITY_PASSKEY_WAITING'), { detail: trustedFrom });
    const client = { query: async (text: string) => { queries.push(text); if (text.includes('step_up_v2')) throw waiting(); return { rows: [] }; }, release: () => undefined };
    const pool = { query: async (text: string) => { queries.push(text); if (text.includes('step_up_v2')) throw waiting(); return { rows: [] }; }, connect: async () => client };
    const repository = new PostgresConsumerSecurityRepository(pool as never, audit as never);
    const session = consumerSecuritySession(identity);
    await expect(repository.beginStepUp({ ...session, authorization: { action: 'CHANGE_EMAIL' } } as never)).rejects.toBeInstanceOf(PasskeyNotYetTrustedError);
    await expect(repository.completeStepUp({ ...session, authorization: { action: 'CHANGE_EMAIL' } } as never, source())).rejects.toBeInstanceOf(PasskeyNotYetTrustedError);
    expect(queries).toContain('SELECT identity.begin_consumer_security_step_up_v2($1) AS value');
    expect(queries).toContain('SELECT identity.complete_consumer_security_step_up_v2($1,$2) AS value');
    expect(queries.some((text) => /begin_email_codes_step_up|complete_email_codes_step_up|complete_consumer_security_step_up\(/u.test(text))).toBe(false);
  });

  it('runs the passkey enrollment through the step\'s functions, which carry the mark of a weak session\'s grant to the passkey', async () => {
    const audit = { hashSourceIp: async () => 'a'.repeat(64), hashUserAgent: async () => 'b'.repeat(64) };
    const queries: string[] = [];
    const answer = (text: string) => text.includes('prepare_consumer_passkey_enrollment') ? { expiresAt }
      : text.includes('complete_consumer_passkey_enrollment') ? { userId: identity.userId, ownerRef: identity.ownerRef, sessionId: null, optionsContext: { expiresAt }, trustedFrom }
      : null;
    const client = { query: async (text: string) => { queries.push(text); return { rows: [{ value: answer(text) }] }; }, release: () => undefined };
    const pool = { query: async (text: string) => { queries.push(text); return { rows: [] }; }, connect: async () => client };
    const repository = new PostgresConsumerAuthRepository(pool as never, audit as never);
    await repository.beginEnrollment({ challengeCapacity: 8 } as never, [], source(), async () => 'options');
    const committed = await repository.completeEnrollment({} as never, [], source(), async () => undefined);
    expect(queries).toContain('SELECT identity.begin_consumer_passkey_enrollment_v2($1,$2,$3)');
    expect(queries).toContain('SELECT identity.complete_consumer_passkey_enrollment_v3($1,$2,$3) AS value');
    expect(committed).toEqual({ userId: identity.userId, ownerRef: identity.ownerRef, sessionId: null });
    // The after-sign-in grant goes through the step's function too.
    const grantQueries: string[] = [];
    const grantClient = { query: async (text: string) => { grantQueries.push(text); return { rows: [{ value: { authorization: { action: 'ADD_PASSKEY' }, expiresAt, newPasskeyWaits: true } }] }; }, release: () => undefined };
    const grants = new PostgresConsumerSecurityRepository({ query: async () => ({ rows: [] }), connect: async () => grantClient } as never, audit as never);
    expect((await grants.grantPasskeyAfterSignIn(consumerSecuritySession(identity), hashToken('step-up-grant', token()), source())).newPasskeyWaits).toBe(true);
    expect(grantQueries).toContain('SELECT identity.grant_passkey_after_sign_in_v2($1,$2) AS value');
  });
});

describe('ConsumerSecurityService: the light reader, "It was me" and "Remove it"', () => {
  function repository() {
    return {
      newPasskeys: vi.fn(async () => ({ passkeys: [{ factor_id: factorId, label: null, created_at: '2026-12-01 10:00:00+00', trusted_from: '2026-12-08 10:00:00+00', synced: true }],
        actions: { trust: 'now', remove: 'now' } })),
      trustNewPasskey: vi.fn(async () => ({ trustedFrom: expiresAt })),
      removeNewPasskey: vi.fn(async () => ({ endedSessions: 2 })),
      readPasswordState: vi.fn(async () => null)
    };
  }

  it('answers the new passkeys in the contract\'s shape, with ISO times', async () => {
    const repo = repository(), security = new ConsumerSecurityService(repo as never, await producer(), dependencies);
    const answer = await security.newPasskeys(identity);
    expect(NewPasskeysResponseSchema.parse(answer)).toEqual({ passkeys: [{ factor_id: factorId, label: null, created_at: '2026-12-01T10:00:00.000Z', trusted_from: trustedFrom, synced: true }],
      actions: { trust: 'now', remove: 'now' } });
    expect(repo.newPasskeys).toHaveBeenCalledWith(consumerSecuritySession(identity));
  });

  it('checks the input, takes the account-security budget, then hands the database the grant\'s hash or none', async () => {
    const sessions = await producer(), repo = repository(), security = new ConsumerSecurityService(repo as never, sessions, dependencies);
    const at = source(), grant = token();
    await security.trustNewPasskey({ factor_id: factorId }, identity, at);
    expect(repo.trustNewPasskey).toHaveBeenLastCalledWith(consumerSecuritySession(identity), factorId, null, at);
    await security.trustNewPasskey({ factor_id: factorId, step_up_grant: grant }, identity, at);
    expect(repo.trustNewPasskey).toHaveBeenLastCalledWith(consumerSecuritySession(identity), factorId, hashToken('step-up-grant', grant), at);
    await security.removeNewPasskey({ factor_id: factorId, step_up_grant: grant }, identity, at);
    expect(repo.removeNewPasskey).toHaveBeenLastCalledWith(consumerSecuritySession(identity), factorId, hashToken('step-up-grant', grant),
      { admittedProviders: [], passwordHashSnapshot: null, passwordUsable: false }, at);
    expect(sessions.admit.mock.calls.map(([operation]) => operation)).toEqual(['NEW_PASSKEY_DECISION', 'NEW_PASSKEY_DECISION', 'NEW_PASSKEY_DECISION']);
    const calls = sessions.admit.mock.calls.length;
    await expect(security.trustNewPasskey({ factor_id: factorId, extra: true }, identity, at)).rejects.toThrow('AUTH_INPUT_INVALID');
    await expect(security.removeNewPasskey({}, identity, at)).rejects.toThrow('AUTH_INPUT_INVALID');
    expect(sessions.admit.mock.calls.length).toBe(calls);
  });
});

describe('SessionService: the emailed code that confirms an everyday action', () => {
  const codeId = randomUUID();
  type Requested = Parameters<EmailConfirmCodeRepository['requestConfirmCode']>[0];
  function confirmCodes(overrides: Partial<{ open: unknown; request: unknown; complete: unknown }> = {}) {
    return {
      readConfirmCode: vi.fn(async () => ('open' in overrides ? overrides.open : { codeId }) as never),
      requestConfirmCode: vi.fn(async (_input: Requested) => (overrides.request ?? { status: 'SENT', expiresAt, resendAfter: null }) as never),
      completeConfirmCode: vi.fn(async (_input: Parameters<EmailConfirmCodeRepository['completeConfirmCode']>[0]) =>
        (overrides.complete ?? { status: 'CONFIRMED', authorization: { action: 'EXPORT_DATA' }, expiresAt }) as never)
    };
  }
  async function service(repository: ReturnType<typeof confirmCodes>) {
    const onQueued = vi.fn();
    const sessions = await SessionService.create({ repository: { recordLoginFailure: async () => undefined } as never, riskSignals: {} as never, onRiskSignalFailure: () => undefined,
      dekStore: { load: async () => Buffer.from(dek) } as never, argon2: {} as never, blindIndexKey: Buffer.alloc(32, 3), dummyPasswordHash: 'fixture', authPolicy, mfaPolicy,
      sessionPolicy: sessionPolicyFromValue(SESSION_POLICY_REGISTER_ROW.value, SESSION_POLICY_REGISTER_ROW.sourceRef), emailConfirmCodes: { repository, onQueued } });
    return { sessions, onQueued };
  }
  const sealed = (input: Requested) => (JSON.parse(decrypt(dek, input.envelope, emailConfirmCodeAad(identity.userId, input.codeId)).toString('utf8')) as { code: string }).code;

  it('makes six digits, seals them for the mail and hands the database only a hash tied to the code\'s own row, then wakes the worker', async () => {
    const repository = confirmCodes(), { sessions, onQueued } = await service(repository);
    const sent = await sessions.sendEmailConfirmCode({ session: identity, authorization: { action: 'PUBLISH', target_run_id: runId } }, source());
    expect(sent).toEqual({ expiresAt: new Date(expiresAt), resendAfter: null });
    const input = repository.requestConfirmCode.mock.calls[0]![0];
    expect(input).toMatchObject({ userId: identity.userId, sessionId: identity.session.session_id, tokenHash: identity.tokenHash, authorization: { action: 'PUBLISH', target_run_id: runId } });
    const code = sealed(input);
    expect(code).toMatch(/^\d{6}$/u);
    expect(input.codeHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(JSON.stringify(input)).not.toContain(`"${code}"`);
    expect(onQueued).toHaveBeenCalledTimes(1);
  });

  it('answers a database limit as MFA_RATE_LIMITED, a refusal as the generic one, and wakes no worker', async () => {
    for (const [status, code] of [['LIMITED', 'MFA_RATE_LIMITED'], ['INVALID', 'AUTH_CREDENTIALS_INVALID']] as const) {
      const { sessions, onQueued } = await service(confirmCodes({ request: { status } }));
      await expect(sessions.sendEmailConfirmCode({ session: identity, authorization: { action: 'EXPORT_DATA' } }, source())).rejects.toMatchObject({ code });
      expect(onQueued).not.toHaveBeenCalled();
    }
  });

  it('confirms with the database\'s grant for the code\'s action, tying the typed code to the open row', async () => {
    const repository = confirmCodes(), { sessions } = await service(repository);
    const done = await sessions.completeEmailConfirmCode({ session: identity, code: '012345' }, source());
    expect(done.authorization).toEqual({ action: 'EXPORT_DATA' });
    expect(done.grantToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
    expect(done.grantExpiresAt).toEqual(new Date(expiresAt));
    const input = repository.completeConfirmCode.mock.calls[0]![0];
    expect(input).toMatchObject({ codeId, grantHash: hashToken('step-up-grant', done.grantToken) });
    // The same digits typed for another row hash differently.
    const other = confirmCodes({ open: { codeId: randomUUID() } }), second = await service(other);
    await second.sessions.completeEmailConfirmCode({ session: identity, code: '012345' }, source());
    expect(other.completeConfirmCode.mock.calls[0]![0].codeHash).not.toBe(input.codeHash);
  });

  it('refuses a wrong code alike, a code out of tries as MFA_RATE_LIMITED, and asks nothing for a malformed code or no open code', async () => {
    for (const [status, code] of [['WRONG', 'AUTH_CREDENTIALS_INVALID'], ['INVALID', 'AUTH_CREDENTIALS_INVALID'], ['TOO_MANY_TRIES', 'MFA_RATE_LIMITED']] as const) {
      const { sessions } = await service(confirmCodes({ complete: { status } }));
      await expect(sessions.completeEmailConfirmCode({ session: identity, code: '012345' }, source())).rejects.toMatchObject({ code });
    }
    const none = confirmCodes({ open: null }), quiet = await service(none);
    await expect(quiet.sessions.completeEmailConfirmCode({ session: identity, code: '012345' }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    await expect(quiet.sessions.completeEmailConfirmCode({ session: identity, code: '12345' }, source())).rejects.toMatchObject({ code: 'AUTH_CREDENTIALS_INVALID' });
    expect(none.completeConfirmCode).not.toHaveBeenCalled();
    expect(none.readConfirmCode).toHaveBeenCalledTimes(1);
  });

  it('takes the account-security budget: a sixth send in five minutes is refused before the database', async () => {
    const repository = confirmCodes(), { sessions } = await service(repository), at = source();
    for (let index = 0; index < 5; index++) await sessions.sendEmailConfirmCode({ session: identity, authorization: { action: 'EXPORT_DATA' } }, at);
    await expect(sessions.sendEmailConfirmCode({ session: identity, authorization: { action: 'EXPORT_DATA' } }, at)).rejects.toMatchObject({ code: 'MFA_RATE_LIMITED' });
    expect(repository.requestConfirmCode).toHaveBeenCalledTimes(5);
  });
});

describe('the routes', () => {
  async function api(overrides: Partial<{ newPasskeys: () => Promise<unknown>; trust: () => Promise<void>; remove: () => Promise<void>; send: () => Promise<unknown>; complete: () => Promise<unknown> }> = {}) {
    const security = {
      newPasskeys: vi.fn(overrides.newPasskeys ?? (async () => ({ passkeys: [], actions: { trust: 'now', remove: 'now' } }))),
      trustNewPasskey: vi.fn(overrides.trust ?? (async () => undefined)),
      removeNewPasskey: vi.fn(overrides.remove ?? (async () => undefined))
    };
    const sendEmailConfirmCode = vi.fn(overrides.send ?? (async () => ({ expiresAt: new Date(expiresAt), resendAfter: null })));
    const completeEmailConfirmCode = vi.fn(overrides.complete ?? (async () => ({ authorization: { action: 'PUBLISH', target_run_id: runId }, grantToken: 'g'.repeat(43), grantExpiresAt: new Date(expiresAt) })));
    const sessions = { ...testSessionApplication([httpIdentity]), sendEmailConfirmCode, completeEmailConfirmCode };
    const app = buildApi({ application: {} as never, consumerSecurity: security as never, sessions: sessions as never, allowedOrigin: TEST_APP_ORIGIN });
    return { app, security, sendEmailConfirmCode, completeEmailConfirmCode };
  }
  const call = (app: Awaited<ReturnType<typeof api>>['app'], method: 'GET' | 'POST', url: string, payload?: unknown, csrf = true) =>
    app.inject({ method, url, remoteAddress: '192.0.2.91', headers: testSessionHeaders(httpIdentity, csrf), ...(payload === undefined ? {} : { payload: payload as never }) });

  it('reads the new passkeys, and answers "It was me" and "Remove it" with 204', async () => {
    const { app, security } = await api();
    try {
      const read = await call(app, 'GET', '/v1/account/new-passkeys');
      expect(read.statusCode).toBe(200);
      expect(NewPasskeysResponseSchema.parse(read.json())).toEqual({ passkeys: [], actions: { trust: 'now', remove: 'now' } });
      expect((await call(app, 'POST', '/v1/account/new-passkeys/trust', { factor_id: factorId })).statusCode).toBe(204);
      expect((await call(app, 'POST', '/v1/account/new-passkeys/remove', { factor_id: factorId })).statusCode).toBe(204);
      expect(security.trustNewPasskey).toHaveBeenCalledWith({ factor_id: factorId }, identity, expect.anything());
      expect((await call(app, 'POST', '/v1/account/new-passkeys/trust', { factor_id: factorId }, false)).statusCode).toBe(403);
      const signedOut = await app.inject({ method: 'GET', url: '/v1/account/new-passkeys', remoteAddress: '192.0.2.91' });
      expect(signedOut.statusCode).toBe(401);
    } finally { await app.close(); }
  });

  it('answers a new passkey\'s refusal 409 PASSKEY_NOT_YET_TRUSTED with its date, apart from the generic 401', async () => {
    const { app } = await api({ trust: async () => { throw new PasskeyNotYetTrustedError(new Date(trustedFrom)); }, remove: async () => { throw new Error('CONSUMER_SECURITY_INVALID'); } });
    try {
      const waiting = await call(app, 'POST', '/v1/account/new-passkeys/trust', { factor_id: factorId });
      expect(waiting.statusCode).toBe(409);
      expect(PasskeyNotYetTrustedSchema.parse(waiting.json())).toEqual({ error: 'PASSKEY_NOT_YET_TRUSTED', message: 'PASSKEY_NOT_YET_TRUSTED', trusted_from: trustedFrom });
      const refused = await call(app, 'POST', '/v1/account/new-passkeys/remove', { factor_id: factorId });
      expect(refused.statusCode).toBe(401);
      expect(refused.json().error).toBe('AUTH_CREDENTIALS_INVALID');
    } finally { await app.close(); }
  });

  it('sends a confirmation code for an everyday action and answers its grant in the step-up shape with the CSRF token the request carried', async () => {
    const { app, sendEmailConfirmCode, completeEmailConfirmCode } = await api();
    try {
      const sent = await call(app, 'POST', '/v1/auth/step-up/email-code/send', { authorization: { action: 'PUBLISH', target_run_id: runId } });
      expect(sent.statusCode).toBe(200);
      expect(sent.json()).toEqual({ status: 'code_sent', expires_at: expiresAt, resend_after: null });
      expect(sendEmailConfirmCode).toHaveBeenCalledWith({ session: identity, authorization: { action: 'PUBLISH', target_run_id: runId } }, expect.anything());
      const done = await call(app, 'POST', '/v1/auth/step-up/email-code/complete', { code: '012345' });
      expect(done.statusCode).toBe(200);
      expect(StepUpResponseSchema.parse(done.json())).toEqual({ status: 'step_up_complete', csrf_token: httpIdentity.rawCsrfToken,
        step_up_grant: { action: 'PUBLISH', target_run_id: runId, token: 'g'.repeat(43), expires_at: expiresAt } });
      expect(completeEmailConfirmCode).toHaveBeenCalledWith({ session: identity, code: '012345' }, expect.anything());
      const calls = sendEmailConfirmCode.mock.calls.length;
      expect((await call(app, 'POST', '/v1/auth/step-up/email-code/send', { authorization: { action: 'CHANGE_EMAIL' } })).statusCode).toBe(400);
      expect((await call(app, 'POST', '/v1/auth/step-up/email-code/complete', { code: '1234567' })).statusCode).toBe(400);
      expect((await call(app, 'POST', '/v1/auth/step-up/email-code/send', { authorization: { action: 'EXPORT_DATA' } }, false)).statusCode).toBe(403);
      expect(sendEmailConfirmCode.mock.calls.length).toBe(calls);
    } finally { await app.close(); }
  });
});

describe('the confirmation code\'s mail', () => {
  it('is opened with the account\'s key and sent as CONFIRM_CODE to the sign-in address in the row\'s language', async () => {
    const userId = randomUUID(), codeId = randomUUID();
    const address = encrypt(dek, Buffer.from('person@example.test'), ['identity', 'user.email_ciphertext', userId, 'run:none', userId, `user-dek:${userId}`, '1']);
    const claim = { mailId: codeId, leaseId: randomUUID(), userId, kind: 'CONFIRM_CODE' as const, codeId, channelId: randomUUID(), channelType: 'email' as const,
      addressCiphertext: address, payload: encrypt(dek, Buffer.from(JSON.stringify({ code: '004321' })), emailConfirmCodeAad(userId, codeId)),
      happenedAt: '2026-12-01T10:00:00.000Z', expiresAt, mailLocale: 'ro' };
    const wrongSeal = { ...claim, mailId: randomUUID(), payload: encrypt(dek, Buffer.from(JSON.stringify({ code: '004321' })), emailConfirmCodeAad(userId, randomUUID())) };
    const queue: unknown[] = [claim, wrongSeal];
    const repository = { claim: vi.fn(async () => (queue.shift() ?? null) as never), finish: vi.fn(async () => true), prune: vi.fn(async () => 0) };
    const codeSender = { sendTemplated: vi.fn(async () => undefined) };
    await new EmailSignInMailWorker({ repository, users: { load: async () => Buffer.from(dek) } as never, codeSender, noticeSender: { sendConsumerSecurityNotice: vi.fn() },
      leaseMs: 10_000, reportDiagnostic: () => undefined }).reconcile();
    expect(codeSender.sendTemplated).toHaveBeenCalledTimes(1);
    expect(codeSender.sendTemplated).toHaveBeenCalledWith({ to: 'person@example.test', templateId: 'CONFIRM_CODE', locale: 'ro', params: { code: '004321' }, messageId: codeId });
    expect(repository.finish.mock.calls.map((args) => (args as unknown[])[1])).toEqual([true, false]);
  });

  it('says "confirm what you are doing", never "sign in", with the code in the body only', () => {
    const mail = renderMail('CONFIRM_CODE', 'en', { code: '012345' });
    expect(mail.subject).toBe('Your Dialectical Engine confirmation code');
    expect(mail.subject).not.toMatch(/\d/u);
    expect(mail.text).toContain('To confirm what you are doing, type this code on the page that asked for it: 012345');
    expect(mail.text).toContain('publishing a debate, deleting a private debate or downloading a copy of your data, and nothing else');
    expect(mail.text).not.toMatch(/sign-in code|finish signing in/iu);
    expect(renderMail('CONFIRM_CODE', 'ro', { code: '012345' }).text).toContain('012345');
  });
});
