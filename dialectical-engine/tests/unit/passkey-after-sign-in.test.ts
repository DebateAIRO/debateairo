import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AuthMethodsResponseSchema, contractInventory, createContractClient, PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS, PasskeyAfterSignInRequestSchema, StepUpResponseSchema } from '@debateai/contract';
import { hashToken } from '@debateai/crypto';
import { PostgresConsumerSecurityRepository } from '@debateai/db';
import { buildApi } from '@debateai/api';
import { AUTH_POLICY_REGISTER_ROWS, authPolicyFromRegisterRows, MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue, SESSION_POLICY_REGISTER_ROW, sessionPolicyFromValue } from '@debateai/register';
import { ConsumerSecurityService, consumerSecuritySession } from '../../apps/api/src/consumer-security.js';
import { SessionService } from '../../apps/api/src/sessions.js';
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders } from '../support/httpSession.js';

/**
 * The server half of "Add a passkey on this device" right after a sign-in: the contract, the service in front of
 * migration 0199's grant, and its route. The database's own rule (the window, the session, the account) is
 * tests/integration/passkey-after-sign-in-0199.test.ts.
 */
const ROUTE = '/v1/auth/passkeys/after-sign-in';
const factorId = 'c699bf9c-cf7f-4aaa-bec2-69bad787fe67';
const httpIdentity = testHttpIdentity('passkey-after-sign-in');
const identity = httpIdentity.authenticated;
const source = { ip: '192.0.2.61', userAgent: 'synthetic-after-sign-in', requestId: 'after-sign-in' };
const dependencies = { publicAppUrl: 'https://example.test', argon2: {} as never, mfaPolicy: mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value), authPolicy: authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS) };
const expiresAt = '2026-11-30T12:05:00.000Z';

async function producer() {
  const sessions = await SessionService.create({ repository: { recordLoginFailure: async () => undefined } as never, riskSignals: {} as never, onRiskSignalFailure: () => undefined,
    dekStore: {} as never, argon2: {} as never, blindIndexKey: Buffer.alloc(32, 3), dummyPasswordHash: 'fixture', authPolicy: authPolicyFromRegisterRows(AUTH_POLICY_REGISTER_ROWS),
    mfaPolicy: mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value), sessionPolicy: sessionPolicyFromValue(SESSION_POLICY_REGISTER_ROW.value, SESSION_POLICY_REGISTER_ROW.sourceRef) });
  const actual = sessions.consumerProducer();
  return { ...actual, admit: vi.fn(actual.admit) };
}
function repository(answer: () => Promise<unknown> = async () => ({ authorization: { action: 'ADD_PASSKEY' }, expiresAt })) {
  return { grantPasskeyAfterSignIn: vi.fn(answer), authMethods: vi.fn(), readPasswordState: vi.fn(async () => null) };
}

describe('the contract of a passkey added right after a sign-in', () => {
  it('takes an empty body, answers with the step-up shape, and names its route', () => {
    expect(PasskeyAfterSignInRequestSchema.safeParse({}).success).toBe(true);
    expect(PasskeyAfterSignInRequestSchema.safeParse({ authorization: { action: 'ADD_PASSKEY' } }).success).toBe(false);
    expect(StepUpResponseSchema.safeParse({ status: 'step_up_complete', csrf_token: 'c'.repeat(43),
      step_up_grant: { action: 'ADD_PASSKEY', token: 'g'.repeat(43), expires_at: expiresAt } }).success).toBe(true);
    expect(contractInventory.routes).toContain(`POST ${ROUTE}`);
  });

  it('keeps the window as one number, the same as the database\'s', () => {
    expect(PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS).toBe(600);
    const sql = readFileSync('migrations/0199_passkey_after_sign_in.sql', 'utf8');
    const windows = [...sql.matchAll(/v_proof<t-interval '(\d+) minutes'/gu)].map((match) => Number(match[1]) * 60);
    expect(windows).toEqual([PASSKEY_AFTER_SIGN_IN_WINDOW_SECONDS]);
  });

  it('reads synced as true, false or null, and still reads an answer without it', () => {
    const method = { factor_id: factorId, type: 'passkey', label: null, created_at: expiresAt, last_used_at: null, removable: true };
    const answer = (methods: unknown[]) => ({ methods, recovery_codes_remaining: 9, available_step_up_methods: ['passkey'], step_up_providers: [] });
    for (const synced of [true, false, null]) expect(AuthMethodsResponseSchema.safeParse(answer([{ ...method, synced }])).success, String(synced)).toBe(true);
    expect(AuthMethodsResponseSchema.safeParse(answer([method])).success).toBe(true);
    expect(AuthMethodsResponseSchema.safeParse(answer([{ ...method, synced: 'yes' }])).success).toBe(false);
  });

  it('gives the page one client method that posts an empty body to the route', async () => {
    const calls: { path: string; method: string; body: unknown }[] = [];
    const fetchImplementation = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      calls.push({ path: url.pathname, method: init?.method ?? 'GET', body: init?.body === undefined ? undefined : JSON.parse(String(init.body)) });
      return Response.json({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { action: 'ADD_PASSKEY', token: 'g'.repeat(43), expires_at: expiresAt } });
    }) as typeof fetch;
    const client = createContractClient('https://api.debateai.test', fetchImplementation);
    await expect(client.passkeyGrantAfterSignIn()).resolves.toMatchObject({ step_up_grant: { action: 'ADD_PASSKEY' } });
    expect(calls).toEqual([{ path: ROUTE, method: 'POST', body: {} }]);
  });
});

describe('ConsumerSecurityService.grantPasskeyAfterSignIn', () => {
  it('refuses a body with anything in it before the budget or the database', async () => {
    const sessions = await producer(), repo = repository();
    const service = new ConsumerSecurityService(repo as never, sessions, dependencies);
    await expect(service.grantPasskeyAfterSignIn({ step_up_grant: 'g'.repeat(43) }, identity, source)).rejects.toThrow('AUTH_INPUT_INVALID');
    await expect(service.grantPasskeyAfterSignIn(undefined, identity, source)).rejects.toThrow('AUTH_INPUT_INVALID');
    expect(sessions.admit).not.toHaveBeenCalled();
    expect(repo.grantPasskeyAfterSignIn).not.toHaveBeenCalled();
  });

  it('spends the account-security budget, then asks the database for a grant whose token only the answer carries', async () => {
    const sessions = await producer(), repo = repository();
    const service = new ConsumerSecurityService(repo as never, sessions, dependencies);
    const grant = await service.grantPasskeyAfterSignIn({}, identity, source);
    expect(sessions.admit).toHaveBeenCalledWith('PASSKEY_AFTER_SIGN_IN', identity.userId, source);
    expect(grant).toEqual({ action: 'ADD_PASSKEY', token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expires_at: expiresAt });
    // The database is handed the session and only the grant's hash, the one the enrollment will look it up by.
    expect(repo.grantPasskeyAfterSignIn).toHaveBeenCalledWith(consumerSecuritySession(identity), hashToken('step-up-grant', grant.token), source);
  });

  it('is refused by the shared budget before the database, as its neighbours are', async () => {
    const sessions = await producer(), repo = repository();
    for (let i = 0; i < 20; i++) await sessions.admit('LOGIN_BEGIN', randomBytes(32).toString('base64url'), source);
    const service = new ConsumerSecurityService(repo as never, sessions, dependencies);
    await expect(service.grantPasskeyAfterSignIn({}, identity, source)).rejects.toThrow('MFA_RATE_LIMITED');
    expect(repo.grantPasskeyAfterSignIn).not.toHaveBeenCalled();
  });

  it('passes the database\'s refusal on unchanged', async () => {
    const sessions = await producer(), repo = repository(async () => { throw new Error('CONSUMER_SECURITY_INVALID'); });
    const service = new ConsumerSecurityService(repo as never, sessions, dependencies);
    await expect(service.grantPasskeyAfterSignIn({}, identity, source)).rejects.toThrow('CONSUMER_SECURITY_INVALID');
  });

  it('passes synced through from the reader', async () => {
    const sessions = await producer(), repo = repository();
    repo.authMethods.mockResolvedValue({ methods: [
      { factor_id: factorId, type: 'passkey', label: null, created_at: '2026-11-30 10:00:00+00', last_used_at: null, removable: false, synced: false },
      { factor_id: '0b9f2d0a-9a51-4a5e-8f43-5a8a6bfc1d10', type: 'totp', label: null, created_at: '2026-11-30 10:01:00+00', last_used_at: null, removable: true, synced: null }
    ], recovery_codes_remaining: 9, available_step_up_methods: ['passkey'], step_up_providers: [] });
    const service = new ConsumerSecurityService(repo as never, sessions, dependencies);
    expect((await service.authMethods(identity)).methods.map((method) => method.synced)).toEqual([false, null]);
  });
});

describe(`POST ${ROUTE}`, () => {
  async function api(answer?: () => Promise<unknown>) {
    const sessions = await producer(), repo = repository(answer);
    const audit = { hashSourceIp: async () => 'a'.repeat(64), hashUserAgent: async () => 'b'.repeat(64) };
    // The real repository class over a pool that answers only the grant, so the SQL name the route reaches is checked too.
    const queries: string[] = [];
    const client = { query: async (sql: string) => { queries.push(sql); if (sql.includes('grant_passkey_after_sign_in')) { const value = await (answer ?? (async () => ({ authorization: { action: 'ADD_PASSKEY' }, expiresAt })))(); return { rows: [{ value }] }; } return { rows: [] }; }, release: () => undefined };
    const pool = { query: async () => { throw new Error('UNEXPECTED_QUERY'); }, connect: async () => client };
    const service = new ConsumerSecurityService(new PostgresConsumerSecurityRepository(pool as never, audit as never), sessions, dependencies);
    const app = buildApi({ application: {} as never, consumerSecurity: service, sessions: testSessionApplication([httpIdentity]), allowedOrigin: TEST_APP_ORIGIN });
    return { app, sessions, repo, queries };
  }

  it('answers the step-up shape with the CSRF token the request carried and leaves the session cookie as it was', async () => {
    const { app, queries } = await api();
    try {
      const response = await app.inject({ method: 'POST', url: ROUTE, remoteAddress: source.ip, headers: testSessionHeaders(httpIdentity, true), payload: {} });
      expect(response.statusCode).toBe(200);
      const body = StepUpResponseSchema.parse(response.json());
      expect(body).toEqual({ status: 'step_up_complete', csrf_token: httpIdentity.rawCsrfToken,
        step_up_grant: { action: 'ADD_PASSKEY', token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/), expires_at: expiresAt } });
      // No rotation: whatever cookie the answer sets carries the same session token.
      const cookies = [response.headers['set-cookie'] ?? []].flat().map(String);
      for (const cookie of cookies.filter((value) => value.startsWith('__Host-debateai-session='))) expect(cookie).toContain(`__Host-debateai-session=${httpIdentity.rawSessionToken};`);
      // 0201's function, which gives 0199's grant and writes it down in a weak session.
      expect(queries).toContain('SELECT identity.grant_passkey_after_sign_in_v2($1,$2) AS value');
    } finally { await app.close(); }
  });

  it('turns the database\'s refusal into the generic 401, the window having passed included', async () => {
    const { app } = await api(async () => { throw new Error('CONSUMER_SECURITY_INVALID'); });
    try {
      const response = await app.inject({ method: 'POST', url: ROUTE, remoteAddress: source.ip, headers: testSessionHeaders(httpIdentity, true), payload: {} });
      expect(response.statusCode).toBe(401);
      expect(response.json().error).toBe('AUTH_CREDENTIALS_INVALID');
    } finally { await app.close(); }
  });

  it('refuses a request without its CSRF token, or with a body, before the budget', async () => {
    const { app, sessions } = await api();
    try {
      const noCsrf = await app.inject({ method: 'POST', url: ROUTE, remoteAddress: source.ip, headers: testSessionHeaders(httpIdentity, false), payload: {} });
      expect(noCsrf.statusCode).toBe(403);
      const withBody = await app.inject({ method: 'POST', url: ROUTE, remoteAddress: source.ip, headers: testSessionHeaders(httpIdentity, true), payload: { action: 'ADD_PASSKEY' } });
      expect(withBody.statusCode).toBe(400);
      expect(withBody.json().error).toBe('AUTH_INPUT_INVALID');
      expect(sessions.admit).not.toHaveBeenCalled();
      const signedOut = await app.inject({ method: 'POST', url: ROUTE, remoteAddress: source.ip, headers: { origin: TEST_APP_ORIGIN }, payload: {} });
      expect(signedOut.statusCode).toBe(401);
    } finally { await app.close(); }
  });
});
