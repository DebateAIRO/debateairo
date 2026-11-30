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
/**
 * A passkey born new (database step 0201) was proven, but confirms only the everyday actions until `trustedFrom`; or, when a
 * confirmation began, every passkey of the account is still new and `trustedFrom` is the soonest one becomes trusted.
 */
export class PasskeyNotYetTrustedError extends Error {
    constructor(readonly trustedFrom: Date) { super('PASSKEY_NOT_YET_TRUSTED'); this.name = 'PasskeyNotYetTrustedError'; }
}
/** The database's CONSUMER_SECURITY_PASSKEY_WAITING refusal, its detail the time, as a PasskeyNotYetTrustedError; anything else as it was. */
export function passkeyWaitingRefusal(error: unknown): unknown {
    if (typeof error !== 'object' || error === null || (error as { message?: unknown }).message !== 'CONSUMER_SECURITY_PASSKEY_WAITING') return error;
    const at = new Date(String((error as { detail?: unknown }).detail ?? ''));
    return Number.isNaN(at.getTime()) ? error : new PasskeyNotYetTrustedError(at);
}
/** What this session may do about a new passkey: at once, after a fresh confirmation, or not at all (0201). */
export type NewPasskeyAction = 'now' | 'after_confirmation' | 'not_available';
export type NewPasskeyActions = Readonly<{ trust: NewPasskeyAction; remove: NewPasskeyAction }>;
/** The account's new passkeys that this session did not add, for a notice on any page, and what this session may do. */
export type NewPasskeysRecord = Readonly<{
    passkeys: readonly Readonly<{ factor_id: string; label: string | null; created_at: string; trusted_from: string; synced: boolean }>[];
    actions: NewPasskeyActions;
}>;
export class PostgresConsumerSecurityRepository {
    private readonly transactions: ProfileTransactions;
    constructor(private readonly pool: Pool, audit: AuditContextHasher) { this.transactions = new ProfileTransactions(pool, audit); }
    async readPasswordState(session: ProfileSession): Promise<string | null> { return (await this.pool.query('SELECT identity.read_consumer_security_password_state($1) value', [session])).rows[0].value; }
    /**
     * The sign-in methods, each with `synced` (0199): whether a passkey is kept in a syncing password manager; null for an
     * authenticator app. `email_codes` (0200): on, off, or not_offered. And 0201's: each passkey's `trusted_from` (null once
     * trusted), `email_code` among the confirmation methods while emailed codes are on, and `new_passkey_actions`.
     */
    async authMethods(session: ProfileSession, password: ConsumerPasswordPath): Promise<unknown> { return (await this.pool.query('SELECT identity.read_consumer_auth_methods_v4($1) AS value', [{ ...session, ...password }])).rows[0].value; }
    /**
     * The single-use ADD_PASSKEY grant for a session whose last full sign-in is at most 10 minutes old by the database clock
     * (0199), bound to the session and its current token like a confirmation's grant. In a session whose sign-in was weak
     * the database writes the grant down, so the passkey it adds is born new (0201). The database refuses everything else.
     */
    async grantPasskeyAfterSignIn(session: ProfileSession, grantHash: string, source: AuthSourceContext): Promise<{
        authorization: Readonly<Record<string, string>>;
        expiresAt: string;
        newPasskeyWaits: boolean;
    }> { return this.mutate('grant_passkey_after_sign_in_v2', { ...session, grantHash }, source); }
    /** Owner ruling 2026-10-09: the authenticator recovery waiting its 24 hours, as Settings shows it, and its cancel. */
    async pendingMfaRecovery(session: ProfileSession): Promise<Readonly<{ notBefore: string; waitingAt: string }> | null> { return (await this.pool.query('SELECT identity.mfa_recovery_pending_read($1) AS value', [session])).rows[0].value; }
    async cancelPendingMfaRecovery(session: ProfileSession, source: AuthSourceContext): Promise<'CANCELLED' | 'INVALID'> { return this.mutate('mfa_recovery_pending_cancel', session, source); }
    /** Removing a passkey that is still new also ends the sessions it let in (0201). */
    async removeAuthMethod(session: ProfileSession, factorId: string, grantHash: string, password: ConsumerPasswordPath, source: AuthSourceContext): Promise<void> { await this.mutate('remove_consumer_auth_method_v2', { ...session, ...password, factorId, grantHash }, source); }
    async regenerateRecoveryCodes(session: ProfileSession, grantHash: string, hashes: readonly string[], source: AuthSourceContext): Promise<void> { await this.mutate('regenerate_consumer_recovery_codes', { ...session, grantHash, hashes }, source); }
    /** The account's new passkeys this session did not add, and what it may do about them: one read, no lock (0201). */
    async newPasskeys(session: ProfileSession): Promise<NewPasskeysRecord> { return (await this.pool.query('SELECT identity.read_new_passkeys($1) AS value', [session])).rows[0].value; }
    /**
     * "It was me": one new passkey trusted from now. With `grantHash`, the session's TRUST_PASSKEY grant for it; without, only
     * from a session whose sign-in was strong and at most 10 minutes old. The database refuses everything else.
     */
    async trustNewPasskey(session: ProfileSession, factorId: string, grantHash: string | null, source: AuthSourceContext): Promise<{ trustedFrom: string }> {
        return this.mutate('trust_new_passkey', { ...session, factorId, ...(grantHash === null ? {} : { grantHash }) }, source);
    }
    /**
     * "Remove it": one new passkey removed and the sessions it let in ended. With `grantHash`, the session's REMOVE_AUTH_METHOD
     * grant for it; without, only from a session whose sign-in was strong. The account keeps a way in (CONSUMER_LAST_METHOD).
     */
    async removeNewPasskey(session: ProfileSession, factorId: string, grantHash: string | null, password: ConsumerPasswordPath, source: AuthSourceContext): Promise<{ endedSessions: number }> {
        return this.mutate('remove_new_passkey', { ...session, ...password, factorId, ...(grantHash === null ? {} : { grantHash }) }, source);
    }
    /**
     * Every passkey confirmation begins here (0201): the consumer actions, ENABLE_EMAIL_CODES and TRUST_PASSKEY. A serious
     * action on an account whose every passkey is new is a PasskeyNotYetTrustedError.
     */
    async beginStepUp(input: ConsumerCeremonySeed & ProfileSession & Readonly<{
        authorization: Readonly<Record<string, string>>;
    }>): Promise<{
        expiresAt: string;
    }> {
        await this.pool.query('SELECT identity.prune_consumer_security_challenges($1)', [input.challengeCapacity]);
        try { return (await this.pool.query('SELECT identity.begin_consumer_security_step_up_v2($1) AS value', [input])).rows[0].value; }
        catch (error) { throw passkeyWaitingRefusal(error); }
    }
    async readStepUp(input: ProfileSession & Readonly<{
        handleHash: string;
        bindingHash: string;
        credentialId: string;
    }>): Promise<ConsumerSecurityAssertion | null> { return (await this.pool.query('SELECT identity.read_consumer_security_step_up($1) AS value', [input])).rows[0].value; }
    /**
     * Every passkey confirmation ends here (0201); the grant goes where its action lives. A new passkey proven for a serious
     * action is a PasskeyNotYetTrustedError, and its confirmation never moves the session's last full sign-in proof.
     */
    async completeStepUp(input: ProfileSession & ConsumerSecurityAssertion & Readonly<{
        handleHash: string;
        bindingHash: string;
        replacementTokenHash: string;
        replacementCsrfHash: string;
        grantHash: string;
    }>, source: AuthSourceContext): Promise<{
        authorization: Readonly<Record<string, string>>;
        expiresAt: string;
    }> {
        try { return await this.mutate('complete_consumer_security_step_up_v2', input, source); }
        catch (error) { throw passkeyWaitingRefusal(error); }
    }
    private async mutate<T>(name: 'remove_consumer_auth_method_v2' | 'regenerate_consumer_recovery_codes' | 'complete_consumer_security_step_up_v2' | 'mfa_recovery_pending_cancel' | 'grant_passkey_after_sign_in_v2' | 'trust_new_passkey' | 'remove_new_passkey', input: unknown, source: AuthSourceContext): Promise<T> {
        return this.transactions.audited(source, async (c, context) => (await c.query(`SELECT identity.${name}($1,$2) AS value`, [input, context])).rows[0].value as T);
    }
}
