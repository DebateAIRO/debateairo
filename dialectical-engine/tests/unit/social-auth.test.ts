import { describe, expect, it } from 'vitest';
import { buildApi, type AskApplication } from '../../apps/api/src/index.js';
describe('social sign-in availability boundary', () => {
    it('advertises no provider when no validated social configuration or worker is composed', async () => {
        const api = buildApi({ application: {} as AskApplication, allowedOrigin: 'https://app.example.test' });
        try {
            const response = await api.inject({ method: 'GET', url: '/v1/auth/providers' });
            expect(response.statusCode).toBe(200);
            expect(response.json()).toEqual({ providers: [] });
            expect(response.headers['cache-control']).toBe('no-store');
        }
        finally {
            await api.close();
        }
    });
    it('refuses unavailable provider initiation after normal exact-Origin validation', async () => {
        const api = buildApi({ application: {} as AskApplication, allowedOrigin: 'https://app.example.test' });
        try {
            const denied = await api.inject({ method: 'POST', url: '/v1/auth/social/google/begin', headers: { origin: 'https://evil.example' }, payload: {} });
            expect(denied.statusCode).toBe(403);
            const unavailable = await api.inject({ method: 'POST', url: '/v1/auth/social/google/begin', headers: { origin: 'https://app.example.test' }, payload: {} });
            expect(unavailable.statusCode).toBe(503);
            expect(unavailable.json()).toMatchObject({ error: 'SOCIAL_PROVIDER_UNAVAILABLE' });
            expect(unavailable.headers['set-cookie']).toBeUndefined();
        }
        finally {
            await api.close();
        }
    });
});
import type { SocialAuthApplication } from '../../apps/api/src/social-auth.js';
import { SocialAuthError } from '../../apps/api/src/social-auth.js';
/**
 * Google is the one company the site signs people in with. Apple, Facebook and X were taken out: every address that
 * named one of them answers exactly as an address naming a company the site never knew ("github"), and the service
 * behind them is never reached.
 */
describe('the companies the site no longer signs in with', () => {
    const app = 'https://app.example.test';
    const outcome = async (response: { statusCode: number; body: string; headers: Record<string, unknown> }) => ({ status: response.statusCode, body: response.body, cookie: response.headers['set-cookie'] });
    function stubbedApi() {
        const reached: string[] = [];
        const social = {
            authProviders: async () => ({ providers: [{ id: 'google', name: 'Google' }] }),
            begin: async (provider: string) => { reached.push('begin:' + provider); return { authorization_url: 'https://accounts.google.com/o/oauth2/v2/auth', flowCookie: 'f'.repeat(43), expiresAt: new Date(Date.now() + 120000).toISOString() }; },
            callback: async (provider: string) => { reached.push('callback:' + provider); throw new SocialAuthError('SOCIAL_PROOF_INVALID'); }
        } as unknown as SocialAuthApplication;
        return { api: buildApi({ application: {} as AskApplication, allowedOrigin: app, socialAuth: social }), reached };
    }
    it.each(['apple', 'facebook', 'x'])('refuses a sign-in begun with %s as it refuses an unknown company', async (provider) => {
        const { api, reached } = stubbedApi();
        try {
            const removed = await api.inject({ method: 'POST', url: `/v1/auth/social/${provider}/begin`, headers: { origin: app }, payload: {} });
            const unknown = await api.inject({ method: 'POST', url: '/v1/auth/social/github/begin', headers: { origin: app }, payload: {} });
            expect(removed.statusCode).toBe(400);
            expect(removed.json()).toEqual({ error: 'SOCIAL_PROOF_INVALID', message: 'SOCIAL_PROOF_INVALID' });
            expect(await outcome(removed)).toEqual(await outcome(unknown));
            expect(reached).toEqual([]);
        }
        finally {
            await api.close();
        }
    });
    it.each(['apple', 'facebook', 'x'])('answers the return address of %s as the return address of an unknown company', async (provider) => {
        const { api, reached } = stubbedApi();
        try {
            const query = '?state=' + 'a'.repeat(43) + '&code=c';
            const removed = await api.inject({ method: 'GET', url: `/v1/auth/social/${provider}/callback${query}`, headers: { cookie: `__Host-debateai-social-flow=${'b'.repeat(43)}` } });
            const unknown = await api.inject({ method: 'GET', url: `/v1/auth/social/github/callback${query}`, headers: { cookie: `__Host-debateai-social-flow=${'b'.repeat(43)}` } });
            expect(removed.statusCode).toBe(400);
            expect(await outcome(removed)).toEqual(await outcome(unknown));
            expect(reached).toEqual([]);
        }
        finally {
            await api.close();
        }
    });
    it('no longer takes a form post at the old Apple return address, and form bodies stay refused everywhere', async () => {
        const { api, reached } = stubbedApi();
        try {
            const form = { origin: 'https://appleid.apple.com', 'content-type': 'application/x-www-form-urlencoded', cookie: `__Host-debateai-social-apple=${'b'.repeat(43)}` };
            const payload = new URLSearchParams({ state: 'a'.repeat(43), code: 'c' }).toString();
            const removed = await api.inject({ method: 'POST', url: '/v1/auth/social/apple/callback', headers: form, payload });
            const unknown = await api.inject({ method: 'POST', url: '/v1/auth/social/github/callback', headers: form, payload });
            expect(removed.statusCode).toBe(404);
            expect(await outcome(removed)).toEqual(await outcome(unknown));
            expect((await api.inject({ method: 'POST', url: '/v1/auth/social/google/begin', headers: { ...form, origin: app }, payload })).statusCode).toBe(415);
            expect((await api.inject({ method: 'POST', url: '/v1/auth/social/google/begin', headers: { origin: 'https://appleid.apple.com' }, payload: {} })).statusCode).toBe(403);
            expect(reached).toEqual([]);
        }
        finally {
            await api.close();
        }
    });
    it('begins a Google sign-in with the one flow cookie, SameSite=Lax', async () => {
        const { api, reached } = stubbedApi();
        try {
            const begun = await api.inject({ method: 'POST', url: '/v1/auth/social/google/begin', headers: { origin: app }, payload: {} });
            expect(begun.statusCode).toBe(200);
            expect(begun.headers['set-cookie']).toMatch(/^__Host-debateai-social-flow=f{43}; Path=\/; Max-Age=\d+; HttpOnly; Secure; SameSite=Lax$/);
            expect(reached).toEqual(['begin:google']);
        }
        finally {
            await api.close();
        }
    });
});
import { AuthMethodsResponseSchema, AuthProvidersResponseSchema, SocialLinksResponseSchema, SocialProviderSchema, StepUpAuthorizationRequestSchema, UnlinkSocialProviderRequestSchema } from '@debateai/contract';
it('the contract knows Google alone as a company to sign in with', () => {
    expect(SocialProviderSchema.options).toEqual(['google']);
    expect(AuthProvidersResponseSchema.safeParse({ providers: [{ id: 'google', name: 'Google' }] }).success).toBe(true);
    for (const provider of ['apple', 'facebook', 'x', 'github']) {
        expect(SocialProviderSchema.safeParse(provider).success, provider).toBe(false);
        expect(AuthProvidersResponseSchema.safeParse({ providers: [{ id: provider, name: 'Google' }] }).success, provider).toBe(false);
        expect(StepUpAuthorizationRequestSchema.safeParse({ action: 'LINK_PROVIDER', target_provider: provider }).success, provider).toBe(false);
        expect(UnlinkSocialProviderRequestSchema.safeParse({ provider, step_up_grant: 'g'.repeat(43) }).success, provider).toBe(false);
        expect(SocialLinksResponseSchema.safeParse({ providers: [{ provider, linked_at: '2026-12-16T00:00:00.000Z', removable: true }] }).success, provider).toBe(false);
        expect(AuthMethodsResponseSchema.safeParse({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ['provider'], step_up_providers: [provider] }).success, provider).toBe(false);
    }
    expect(StepUpAuthorizationRequestSchema.safeParse({ action: 'UNLINK_PROVIDER', target_provider: 'google' }).success).toBe(true);
});
import { SocialAuthService } from '../../apps/api/src/social-auth.js';
import type { SocialProviders } from '../../apps/api/src/social-providers/provider.js';
it('lists only the Google link in Settings when the database also holds a link to a company the site no longer signs in with', async () => {
    const stored = { providers: [{ provider: 'apple', linked_at: '2026-10-01T00:00:00.000Z', removable: true }, { provider: 'google', linked_at: '2026-10-02T00:00:00Z', removable: false }, { provider: 'x', linked_at: '2026-10-03T00:00:00.000Z', removable: true }] };
    const repository = { linked: async () => stored };
    const security = { readPasswordState: async () => null };
    const social = new SocialAuthService(repository as never, { available: async () => [] } as unknown as SocialProviders, {} as never, { registration: {} as never, security: security as never, authPolicy: { password: {} } as never, blindIndexKey: Buffer.alloc(32, 7) });
    const session = { userId: '11111111-1111-4111-8111-111111111111', session: { session_id: '22222222-2222-4222-8222-222222222222' }, tokenHash: 'sha256:' + 'a'.repeat(64) };
    expect(await social.linked(session as never)).toEqual({ providers: [{ provider: 'google', linked_at: '2026-10-02T00:00:00.000Z', removable: false }] });
});
import { vi } from 'vitest';
import { MfaEnrollmentService } from '../../apps/api/src/mfa.js';
import { MFA_POLICY_REGISTER_ROW, mfaPolicyFromValue } from '@debateai/register';
it.each(['begin', 'complete'])('charges shared source admission before provider-capability network work during TOTP %s', async (operation) => {
    const socialBindings = vi.fn(async () => []), service = new MfaEnrollmentService({ repository: {} as never, consumerRepository: {} as never, sessions: { admit: async () => { throw new Error('SOURCE_REFUSED'); }, bindingHash: () => 'sha256:' + 'a'.repeat(64), socialBindings } as never, dekStore: {} as never, argon2: {} as never, policy: mfaPolicyFromValue(MFA_POLICY_REGISTER_ROW.value) });
    const input = { enrollmentToken: 'a'.repeat(43), code: '123456' }, source = { ip: '198.51.100.1', userAgent: 'test', requestId: 'test' };
    await expect(operation === 'begin' ? service.beginTotp(input, source) : service.verifyTotp(input, source)).rejects.toThrow('SOURCE_REFUSED');
    expect(socialBindings).not.toHaveBeenCalled();
});
