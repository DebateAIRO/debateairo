import type { Pool, PoolClient } from 'pg';
import type { Argon2AuditPriority, AuditContextHasher, CryptoEnvelope } from '@debateai/crypto';
import type { AuthSourceContext } from './identity.js';
import { MAIL_LOCALE_SETTING } from './mail-locale.js';
import { crossAccount } from './account-context.js';
export type ConsumerLegalPair = Readonly<{
    kind: 'TERMS' | 'PRIVACY';
    locale: string;
    version: string;
    sha256: string;
}>;
export type ConsumerChallenge = Readonly<{
    challengeHash: string;
    purpose: 'INITIAL_ENROLLMENT' | 'ADD_PASSKEY' | 'LOGIN';
    rpId: string;
    origin: string;
    userId: string | null;
    expiresAt: string;
}>;
export type ConsumerCredential = Readonly<{
    credentialId: string;
    publicKey: string;
    counter: number;
    deviceType: 'singleDevice' | 'multiDevice';
    backedUp: boolean;
    userHandle: string;
    userId: string;
    ownerRef: string;
    passwordHash: string|null;
    securityEpoch: number;
}>;
/** One passkey a sign-in may name to the browser: its credential id and the transports it registered with. */
export type ConsumerAllowCredential = Readonly<{
    id: string;
    transports: readonly string[];
}>;
export type ConsumerSessionCommit = Readonly<{
    userId: string;
    ownerRef: string;
    sessionId: string | null;
}>;
export type ConsumerSessionPersistence = Readonly<{
    sessionId: string;
    sessionTokenHash: string;
    csrfTokenHash: string;
    sessionBindingContext: Readonly<{
        user_agent_hash: string;
    }>;
    idleExpiresAt: Date;
    absoluteExpiresAt: Date;
}>;
export type ConsumerCeremonySeed = Readonly<{
    retentionKey: string;
    socialEnrollmentHash?:string;browserHash?:string;admittedProviders?:readonly string[];
    challengeCapacity: number;
    challengesPerScope: number;
    handleHash: string;
    challengeHash: string;
    bindingHash: string;
    rpId: string;
    origin: string;
}>;
export type ConsumerEnrollmentAuthority = Readonly<{
    enrollmentTokenHash: string;
    socialEnrollmentHash?:string;browserHash?:string;admittedProviders?:readonly string[];
}> | Readonly<{
    userId: string;
    sessionId: string;
    tokenHash: string;
    grantHash: string;
}>;
export type ConsumerEnrollmentSeed = ConsumerCeremonySeed & ConsumerEnrollmentAuthority & Readonly<{
    userHandle: string;
    optionsBaseBytes: number;
}>;
export type ConsumerEnrollmentOptions = Readonly<{
    userHandle: string;
    expiresAt: string;
    excludeCredentials: readonly {
        id: string;
        type: 'public-key';
        transports: readonly string[];
    }[];
}>;
export type ConsumerVerifiedRegistration = Readonly<{
    credentialId: string;
    publicKey: string;
    counter: number;
    deviceType: 'singleDevice' | 'multiDevice';
    backedUp: boolean;
    transports: readonly string[];
}>;
export type ConsumerEnrollmentCompletion = ConsumerVerifiedRegistration & Readonly<{
    handleHash: string;
    challengeHash: string;
    bindingHash: string;
    browserHash?:string;admittedProviders?:readonly string[];
    label?: string;
    sessionId?: string;
    tokenHash?: string;
    material?: ConsumerSessionPersistence;
}>;
export type ConsumerLoginCompletion = ConsumerCredential & Readonly<{
    browserHash?:string;admittedProviders?:readonly string[];
    handleHash: string;
    challengeHash: string;
    bindingHash: string;
    material: ConsumerSessionPersistence;
}>;
export type TotpEnrollmentAuthority = Readonly<{ enrollmentTokenHash: string;socialEnrollmentHash?:string;browserHash?:string;bindingHash?:string;admittedProviders?:readonly string[] }> | Readonly<{ userId: string; sessionId: string; tokenHash: string; grantHash: string }>;
export type SecureTotpEnrollment = Readonly<{ passwordHash:string|null;userId:string; pseudonym:string; factorId:string; secretCiphertext:CryptoEnvelope; lastAcceptedStep:number|null; purpose:'INITIAL_ENROLLMENT'|'ADD_TOTP'; expiresAt:string }>;
export type TotpEnrollmentLookup = Readonly<{ enrollmentTokenHash:string;socialEnrollmentHash?:string;browserHash?:string;admittedProviders?:readonly string[]; additionHandleHash:string; bindingHash:string; sessionId?:string; tokenHash?:string }>;
/** Execute-only authority. Cleanup commits first; audit reduction holds no connection and precedes its owning transaction/locks. */
export class PostgresConsumerAuthRepository {
    constructor(private readonly pool: Pool, private readonly auditContext: AuditContextHasher) { }
    private async audited<T>(source: AuthSourceContext, operation: (client: PoolClient, prepared: Readonly<Record<string, string>>) => Promise<T>, priority: Argon2AuditPriority = 'ordinary'): Promise<T> {
        const normalize = (value: unknown, max: number) => (typeof value === 'string' && value.trim() !== '' ? value.trim() : 'unknown').slice(0, max);
        // K09/NV-42: only passkey completeLogin passes 'login' (reserved audit capacity).
        const ip = await this.auditContext.hashSourceIp(normalize(source.ip, 64), priority);
        const ua = await this.auditContext.hashUserAgent(normalize(source.userAgent, 256), priority);
        if (!/^[0-9a-f]{64}$/.test(ip) || !/^[0-9a-f]{64}$/.test(ua))
            throw new TypeError('AUDIT_CONTEXT_DIGEST_INVALID');
        const prepared = { ipArgon2id: 'argon2id-audit:v1:' + ip, userAgentArgon2id: 'argon2id-audit:v1:' + ua };
        const client = await this.pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('SELECT identity.begin_runtime_audit_attempt()');
            // C07.3 (R-11, R-14, D-56): the request's mail language, set for this transaction only. A request with no language is en (R-08).
            await client.query('SELECT set_config($1, $2, true)', [MAIL_LOCALE_SETTING, source.mailLocale ?? 'en']);
            const result = await operation(client, prepared);
            await client.query('COMMIT');
            return result;
        }
        catch (error) {
            await client.query('ROLLBACK');
            throw error;
        }
        finally {
            client.release();
        }
    }
    async prepareTotpEnrollment(input:TotpEnrollmentAuthority):Promise<Readonly<{userId:string;pseudonym:string;expiresAt:string}>|null> {
        const result=await this.pool.query('SELECT identity.prepare_secure_totp_enrollment($1) AS value',[input]);
        return result.rows[0]!.value;
    }
    async beginTotpEnrollment(input:TotpEnrollmentAuthority & Readonly<{factorId:string;secretCiphertext:CryptoEnvelope;handleHash?:string;bindingHash:string;retentionKey:string;challengeCapacity:number;challengesPerScope:number}>,source:AuthSourceContext):Promise<Readonly<{expiresAt:string}>> {
        const candidates=await this.pool.query<{user_id:string}>('SELECT user_id FROM identity.expired_totp_addition_candidates($1)',[input.challengesPerScope]);
        for(const candidate of candidates.rows) await this.pool.query('SELECT identity.prune_totp_addition($1)',[candidate.user_id]);
        return this.audited(source,async(client,prepared)=>{
            const result=await client.query('SELECT identity.begin_secure_totp_enrollment($1,$2) AS value',[input,prepared]);
            return result.rows[0]!.value;
        });
    }
    async readTotpEnrollment(input:TotpEnrollmentLookup):Promise<SecureTotpEnrollment|null> {
        const result=await this.pool.query('SELECT identity.read_secure_totp_enrollment($1) AS value',[input]);
        return result.rows[0]!.value;
    }
    async completeTotpEnrollment(input:TotpEnrollmentLookup & Readonly<{userId:string;factorId:string;secretCiphertext:CryptoEnvelope;acceptedStep:number;passwordHashSnapshot?:string|null;passwordUsable?:boolean;material?:ConsumerSessionPersistence}>,currentLegal:readonly ConsumerLegalPair[],source:AuthSourceContext):Promise<ConsumerSessionCommit> {
        return this.audited(source,async(client,prepared)=>{
            const result=await client.query('SELECT identity.complete_secure_totp_enrollment_v2($1,$2,$3) AS value',[input,JSON.stringify(currentLegal),prepared]);
            return result.rows[0]!.value;
        });
    }
    async beginEnrollment<T>(input: ConsumerEnrollmentSeed, currentLegal: readonly ConsumerLegalPair[], source: AuthSourceContext, validateOptions: (candidate: ConsumerEnrollmentOptions) => Promise<T>): Promise<T> {
        // A separate transaction prevents cleanup challenge-row locks from being
        // retained while preflight waits for an account held by a completion.
        // NV-41 (0178): the cleanup also gives up the heaviest anonymous source's oldest rows when the store is full.
        await this.pool.query('SELECT identity.prune_consumer_passkey_challenges_evicting($1)', [input.challengeCapacity]);
        return this.audited(source, async (client, prepared) => {
            const preflight = await client.query<{
                value: ConsumerEnrollmentOptions;
            }>('SELECT identity.prepare_consumer_passkey_enrollment($1,$2) AS value', [input, JSON.stringify(currentLegal)]);
            const candidate = preflight.rows[0]!.value;
            const response = await validateOptions(candidate);
            // 0201: an enrollment that spends 0199's grant given to a weak session is written down, so its passkey is born new.
            await client.query('SELECT identity.begin_consumer_passkey_enrollment_v2($1,$2,$3)', [{ ...input, optionsExpiresAt: candidate.expiresAt }, JSON.stringify(currentLegal), prepared]);
            return response;
        });
    }
    async beginLogin(input: ConsumerCeremonySeed & Readonly<{
        continuationHash?: string;
    }>): Promise<Readonly<{
        expiresAt: string;
    }>> {
        await this.pool.query('SELECT identity.prune_consumer_passkey_challenges_evicting($1)', [input.challengeCapacity]);
        const result = await this.pool.query('SELECT identity.begin_consumer_passkey_login($1) AS value', [input]);
        return result.rows[0].value;
    }
    async readChallenge(handleHash: string, purpose: 'ENROLLMENT' | 'LOGIN', bindingHash: string): Promise<ConsumerChallenge | null> {
        const result = await this.pool.query('SELECT identity.read_consumer_passkey_challenge($1,$2,$3) AS value', [handleHash, purpose, bindingHash]);
        return result.rows[0].value;
    }
    /**
     * The passkeys the account a sign-in challenge is bound to may answer it with: id and transports only, oldest first.
     * A challenge is bound to an account only after the first step (email and password, or a provider) was proved, so a
     * challenge begun without one reads none. The system login's alone (X36), as readCredential.
     */
    async readAllowCredentials(handleHash: string, bindingHash: string): Promise<readonly ConsumerAllowCredential[]> {
        const result = await crossAccount("X36", () => this.pool.query('SELECT identity.read_consumer_passkey_allow_credentials($1,$2) AS value', [handleHash, bindingHash]));
        return result.rows[0].value;
    }
    /** A passkey's stored credential, before any session: the system login's alone (0171, X36), as the request's challenge is its own to begin. */
    async readCredential(handleHash: string, credentialId: string, bindingHash: string): Promise<ConsumerCredential | null> {
        const result = await crossAccount("X36", () => this.pool.query('SELECT identity.read_consumer_passkey_credential($1,$2,$3) AS value', [handleHash, credentialId, bindingHash]));
        return result.rows[0].value;
    }
    async completeEnrollment(input: ConsumerEnrollmentCompletion, currentLegal: readonly ConsumerLegalPair[], source: AuthSourceContext, validateFutureOptions: (candidate: ConsumerEnrollmentOptions) => Promise<unknown>): Promise<ConsumerSessionCommit> {
        return this.audited(source, async (client, prepared) => {
            const result = await client.query<{
                value: ConsumerSessionCommit & {
                    optionsContext: ConsumerEnrollmentOptions;
                    trustedFrom?: string | null;
                };
            }>('SELECT identity.complete_consumer_passkey_enrollment_v3($1,$2,$3) AS value', [input, JSON.stringify(currentLegal), prepared]);
            // 0201's `trustedFrom` (a passkey born new) is read from the sign-in methods, not carried on the session's commit.
            const { optionsContext, trustedFrom: _trustedFrom, ...committed } = result.rows[0]!.value;
            await validateFutureOptions(optionsContext);
            return committed;
        });
    }
    /** Opens the session the API verified the assertion for: the system login's alone (0171, X36), as no secret the database holds gates it. */
    async completeLogin(input: ConsumerLoginCompletion, source: AuthSourceContext): Promise<ConsumerSessionCommit> {
        return crossAccount("X36", () => this.audited(source, async (client, prepared) => { const result = await client.query<{
            value: ConsumerSessionCommit;
        }>('SELECT identity.complete_consumer_passkey_login_v2($1,$2) AS value', [input, prepared]); return result.rows[0]!.value; }, 'login'));
    }
}
