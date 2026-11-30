import type { Pool } from 'pg';
import type { AuditContextHasher } from '@debateai/crypto';
import type { AuthSourceContext } from './identity.js';
import { ProfileTransactions, type ProfileSession } from './account-profile.js';
import type { ConsumerCeremonySeed, ConsumerCredential } from './consumer-auth.js';
export type ConsumerPasswordPath = Readonly<{
    passwordHashSnapshot: string | null;
    passwordUsable: boolean;
    admittedProviders?:readonly string[];
}>;
export type ConsumerSecurityAssertion = Omit<ConsumerCredential, 'ownerRef' | 'passwordHash'> & Readonly<{
    authorization: Readonly<Record<string, string>>;
    challengeHash: string;
    rpId: string;
    origin: string;
}>;
export class PostgresConsumerSecurityRepository {
    private readonly transactions: ProfileTransactions;
    constructor(private readonly pool: Pool, audit: AuditContextHasher) { this.transactions = new ProfileTransactions(pool, audit); }
    async readPasswordState(session: ProfileSession): Promise<string | null> { return (await this.pool.query('SELECT identity.read_consumer_security_password_state($1) value', [session])).rows[0].value; }
    /**
     * The sign-in methods, each with `synced` (0199): whether a passkey is kept in a syncing password manager; null for an
     * authenticator app. And `email_codes` (0200): on, off, or not_offered.
     */
    async authMethods(session: ProfileSession, password: ConsumerPasswordPath): Promise<unknown> { return (await this.pool.query('SELECT identity.read_consumer_auth_methods_v3($1) AS value', [{ ...session, ...password }])).rows[0].value; }
    /**
     * The single-use ADD_PASSKEY grant for a session whose last full sign-in is at most 10 minutes old by the database clock
     * (0199), bound to the session and its current token like a confirmation's grant. The database refuses everything else.
     */
    async grantPasskeyAfterSignIn(session: ProfileSession, grantHash: string, source: AuthSourceContext): Promise<{
        authorization: Readonly<Record<string, string>>;
        expiresAt: string;
    }> { return this.mutate('grant_passkey_after_sign_in', { ...session, grantHash }, source); }
    /** Owner ruling 2026-10-09: the authenticator recovery waiting its 24 hours, as Settings shows it, and its cancel. */
    async pendingMfaRecovery(session: ProfileSession): Promise<Readonly<{ notBefore: string; waitingAt: string }> | null> { return (await this.pool.query('SELECT identity.mfa_recovery_pending_read($1) AS value', [session])).rows[0].value; }
    async cancelPendingMfaRecovery(session: ProfileSession, source: AuthSourceContext): Promise<'CANCELLED' | 'INVALID'> { return this.mutate('mfa_recovery_pending_cancel', session, source); }
    async removeAuthMethod(session: ProfileSession, factorId: string, grantHash: string, password: ConsumerPasswordPath, source: AuthSourceContext): Promise<void> { await this.mutate('remove_consumer_auth_method', { ...session, ...password, factorId, grantHash }, source); }
    async regenerateRecoveryCodes(session: ProfileSession, grantHash: string, hashes: readonly string[], source: AuthSourceContext): Promise<void> { await this.mutate('regenerate_consumer_recovery_codes', { ...session, grantHash, hashes }, source); }
    async beginStepUp(input: ConsumerCeremonySeed & ProfileSession & Readonly<{
        authorization: Readonly<Record<string, string>>;
    }>): Promise<{
        expiresAt: string;
    }> {
        await this.pool.query('SELECT identity.prune_consumer_security_challenges($1)', [input.challengeCapacity]);
        // 0200: the confirmation for ENABLE_EMAIL_CODES has its own beginning, which writes the same challenge row.
        const begin = input.authorization.action === 'ENABLE_EMAIL_CODES' ? 'begin_email_codes_step_up' : 'begin_consumer_security_step_up';
        return (await this.pool.query(`SELECT identity.${begin}($1) AS value`, [input])).rows[0].value;
    }
    async readStepUp(input: ProfileSession & Readonly<{
        handleHash: string;
        bindingHash: string;
        credentialId: string;
    }>): Promise<ConsumerSecurityAssertion | null> { return (await this.pool.query('SELECT identity.read_consumer_security_step_up($1) AS value', [input])).rows[0].value; }
    async completeStepUp(input: ProfileSession & ConsumerSecurityAssertion & Readonly<{
        handleHash: string;
        bindingHash: string;
        replacementTokenHash: string;
        replacementCsrfHash: string;
        grantHash: string;
    }>, source: AuthSourceContext): Promise<{
        authorization: Readonly<Record<string, string>>;
        expiresAt: string;
    }> { return this.mutate(input.authorization.action === 'ENABLE_EMAIL_CODES' ? 'complete_email_codes_step_up' : 'complete_consumer_security_step_up', input, source); }
    private async mutate<T>(name: 'remove_consumer_auth_method' | 'regenerate_consumer_recovery_codes' | 'complete_consumer_security_step_up' | 'complete_email_codes_step_up' | 'mfa_recovery_pending_cancel' | 'grant_passkey_after_sign_in', input: unknown, source: AuthSourceContext): Promise<T> {
        return this.transactions.audited(source, async (c, context) => (await c.query(`SELECT identity.${name}($1,$2) AS value`, [input, context])).rows[0].value as T);
    }
}
