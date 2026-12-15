import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { verifyOidcIdentity } from '../../apps/api/src/social-providers/oidc.js';
const key = generateKeyPairSync('rsa', { modulusLength: 2048 }), other = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...key.publicKey.export({ format: 'jwk' }), kid: 'key-one', use: 'sig', alg: 'RS256' };
const now = new Date('2026-10-05T04:00:00.000Z'), seconds = now.getTime() / 1000;
const expected = { provider: 'google' as const, clientId: 'our-client', nonce: 'transaction-nonce', now };
const claims = { iss: 'https://accounts.google.com', aud: 'our-client', sub: 'immutable-subject', iat: seconds - 10, exp: seconds + 300, nonce: 'transaction-nonce', email: 'User@gmail.com', email_verified: true, name: 'A person' };
function jwt(overrides: Record<string, unknown> = {}, header: Record<string, unknown> = {}, signingKey = key.privateKey) {
    const input = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'key-one', ...header })).toString('base64url') + '.' + Buffer.from(JSON.stringify({ ...claims, ...overrides })).toString('base64url');
    return input + '.' + sign('RSA-SHA256', Buffer.from(input), signingKey).toString('base64url');
}
describe('real signed provider identity assertions', () => {
    it('returns immutable canonical identity and only minimal prefill from a genuinely signed Google token', () => {
        expect(verifyOidcIdentity(jwt({ picture: 'https://ignored.example/avatar', phone_number: '+12025550123' }), { keys: [jwk] }, expected)).toEqual({ provider: 'google', issuer: 'https://accounts.google.com', subject: 'immutable-subject', email: 'user@gmail.com', name: 'A person', emailTrust: 'google-authoritative' });
    });
    it.each([
        [{ iss: 'https://attacker.example' }, {}], [{ aud: 'another-client' }, {}], [{ aud: ['our-client', 'another-client'] }, {}],
        [{ azp: 'another-client' }, {}], [{ nonce: 'other-transaction' }, {}], [{ exp: seconds }, {}], [{ iat: seconds + 61 }, {}],
        [{ sub: '' }, {}], [{}, { alg: 'none' }], [{}, { kid: 'unknown' }], [{}, { jku: 'https://attacker.example/keys' }], [{}, { x5u: 'https://attacker.example/cert' }]
    ])('rejects claim/header substitution %#', (payload, header) => {
        expect(() => verifyOidcIdentity(jwt(payload, header), { keys: [jwk] }, expected)).toThrow('SOCIAL_PROOF_INVALID');
    });
    it('rejects forged signatures and ambiguous or private JWKS entries', () => {
        expect(() => verifyOidcIdentity(jwt({}, {}, other.privateKey), { keys: [jwk] }, expected)).toThrow('SOCIAL_PROOF_INVALID');
        expect(() => verifyOidcIdentity(jwt(), { keys: [jwk, jwk] }, expected)).toThrow('SOCIAL_PROOF_INVALID');
        expect(() => verifyOidcIdentity(jwt(), { keys: [{ ...jwk, d: 'AA' }] }, expected)).toThrow('SOCIAL_PROOF_INVALID');
    });
    it('accepts a correctly rotated key only from the fixed-operation returned JWKS', () => {
        const rotated = { ...other.publicKey.export({ format: 'jwk' }), kid: 'key-two', alg: 'RS256', use: 'sig' };
        expect(verifyOidcIdentity(jwt({}, { kid: 'key-two' }, other.privateKey), { keys: [rotated] }, expected)).toMatchObject({ subject: 'immutable-subject' });
    });
    it.each([
        [{ email: 'user@third-party.test', email_verified: true }, 'local'],
        [{ email: 'user@company.test', email_verified: true, hd: 'company.test' }, 'google-authoritative'],
        [{ email: 'user@company.test', email_verified: false, hd: 'company.test' }, 'local'],
        [{ email: 'user@gmail.com', email_verified: 'true' }, 'local'],
        [{ email: undefined, email_verified: true }, 'local']
    ])('does not treat all verified Google email as current mailbox authority %#', (payload, trust) => {
        expect(verifyOidcIdentity(jwt(payload), { keys: [jwk] }, expected)).toMatchObject({ emailTrust: trust });
    });
    it('refuses a token Apple signed, since Google is the one company the site signs in with', () => {
        expect(() => verifyOidcIdentity(jwt({ iss: 'https://appleid.apple.com', email: 'hidden@privaterelay.appleid.com', email_verified: true }), { keys: [jwk] }, expected)).toThrow('SOCIAL_PROOF_INVALID');
    });
});
import { SocialProviders, socialAuthorizationUrl, socialConfigurations } from '../../apps/api/src/social-providers/provider.js';
it('sends Google the same exact sign-in address as before: openid email profile, the nonce and S256 PKCE', () => {
    const c = socialConfigurations(JSON.stringify([{ provider: 'google', clientId: 'our-client', appScope: 'scope', access: 'existing-approved' }]), 'https://app.example.test')[0]!;
    // The configuration binding is unchanged, so the Google links and flows already stored still match it.
    expect(c.configuration).toBe('sha256:38fde70d4a96eef0d7ab3fe12712d40030bbaed25edcfa2830db0119683befb0');
    expect(socialAuthorizationUrl(c, 's'.repeat(43), 'n'.repeat(43), 'v'.repeat(43))).toBe('https://accounts.google.com/o/oauth2/v2/auth?client_id=our-client&redirect_uri=https%3A%2F%2Fapp.example.test%2Fv1%2Fauth%2Fsocial%2Fgoogle%2Fcallback&response_type=code&state=' + 's'.repeat(43) + '&scope=openid+email+profile&nonce=' + 'n'.repeat(43) + '&code_challenge=' + createHash('sha256').update('v'.repeat(43)).digest('base64url') + '&code_challenge_method=S256');
});
it.each(['apple', 'facebook', 'x'])('refuses the whole sign-in settings line when it names %s, as it refuses an unknown company, so no company is offered', (removed) => {
    for (const provider of [removed, 'github']) {
        expect(() => socialConfigurations(JSON.stringify([{ provider: 'google', clientId: 'our-client', appScope: 'scope', access: 'existing-approved' }, { provider, clientId: 'other', appScope: 'other', access: 'existing-approved' }]), 'https://app.example.test')).toThrow('SOCIAL_CONFIGURATION_INVALID');
        expect(() => socialConfigurations(JSON.stringify([{ provider, clientId: 'other', appScope: 'other', access: 'existing-approved' }]), 'https://app.example.test')).toThrow('SOCIAL_CONFIGURATION_INVALID');
    }
});
it('keeps Google working when the relay also lists a company it still has credentials for', async () => {
    const [google] = socialConfigurations(JSON.stringify([{ provider: 'google', clientId: 'our-client', appScope: 'scope', access: 'existing-approved' }]), 'https://app.example.test');
    const listed = [{ provider: 'google', clientId: 'our-client', appScope: 'scope', callback: google!.callback }, { provider: 'apple', clientId: 'apple-client', appScope: 'TEAM.apple-client', callback: 'https://app.example.test/v1/auth/social/apple/callback' }, { provider: 'x', clientId: 'x-client', appScope: 'x-client', callback: 'https://app.example.test/v1/auth/social/x/callback' }];
    expect(await new SocialProviders([google!], { operation: async () => ({ providers: listed }) }).available()).toEqual([google]);
    // A name the relay itself does not know is still a broken answer, as before: nothing is offered.
    expect(await new SocialProviders([google!], { operation: async () => ({ providers: [...listed, { provider: 'github', clientId: 'g', appScope: 'g', callback: 'https://app.example.test/v1/auth/social/github/callback' }] }) }).available()).toEqual([]);
});
it('never activates providers from a transport success without matching public configuration and worker custody/access capability', async () => {
    const c = socialConfigurations(JSON.stringify([{ provider: 'google', clientId: 'our-client', appScope: 'scope', access: 'existing-approved' }]), 'https://app.example.test');
    expect(await new SocialProviders(c).available()).toEqual([]);
    expect(await new SocialProviders(c, { operation: async () => ({ providers: [{ provider: 'google', clientId: 'wrong', appScope: 'scope', callback: c[0]!.callback }] }) }).available()).toEqual([]);
    expect(await new SocialProviders(c, { operation: async () => ({ providers: c.map(p => ({ provider: p.provider, clientId: p.clientId, appScope: p.appScope, callback: p.callback })) }) }).available()).toEqual([c[0]]);
    expect(() => socialConfigurations('[{"provider":"google","clientId":"x","appScope":"x","access":"existing-approved","clientSecret":"must-not-enter-api"}]', 'https://app.example.test')).toThrow();
});
it('bounds unknown-kid refreshes and accepts actual rotation only after the refresh budget opens', async () => {
    let clock = now.getTime(), requests = 0, second = false;
    const c = socialConfigurations(JSON.stringify([{ provider: 'google', clientId: 'our-client', appScope: 'scope', access: 'existing-approved' }]), 'https://app.example.test')[0]!;
    const provider = new SocialProviders([c], { operation: async (p) => {
            if (p.operation === 'google.keys') {
                requests++;
                return { keys: second ? [{ ...other.publicKey.export({ format: 'jwk' }), kid: 'two', alg: 'RS256' }] : [jwk] };
            }
            return { id_token: second ? jwt({}, { kid: 'two' }, other.privateKey) : jwt() };
        } }, () => new Date(clock));
    await provider.verify(c, 'code', 'transaction-nonce', 'v'.repeat(43));
    second = true;
    for (let i = 0; i < 4; i++)
        await expect(provider.verify(c, 'other-code', 'transaction-nonce', 'v'.repeat(43))).rejects.toThrow('SOCIAL_PROOF_INVALID');
    expect(requests).toBe(1);
    clock += 31000;
    expect(await provider.verify(c, 'fresh-code', 'transaction-nonce', 'v'.repeat(43))).toMatchObject({ subject: 'immutable-subject' });
    expect(requests).toBe(2);
});
