import type { AuthMethodsResponse } from '@debateai/contract';

/**
 * What an account still lacks so that losing one sign-in step does not lock the person out:
 * - 'none': it has unused recovery codes, or both an authenticator app and a passkey (either one gets them back in);
 * - 'codes': it has a passkey and no authenticator app, so a saved recovery code is the only way back if the passkey
 *   is lost;
 * - 'codes-or-passkey': anything else (an authenticator app alone, or nothing yet), where recovery codes or a passkey
 *   would each help.
 * The rule of the "Don't get locked out" card at sign-up, and of which sentence the line in Settings → Security says.
 */
export type LockoutNeed = 'none' | 'codes' | 'codes-or-passkey';

export function lockoutNeed(account: Pick<AuthMethodsResponse, 'methods' | 'recovery_codes_remaining'>): LockoutNeed {
    if (account.recovery_codes_remaining > 0) return 'none';
    const passkey = account.methods.some(method => method.type === 'passkey');
    const authenticator = account.methods.some(method => method.type === 'totp');
    if (passkey && authenticator) return 'none';
    return passkey ? 'codes' : 'codes-or-passkey';
}

/**
 * Whether the account has no unused recovery code: the rule of the reminder after a sign-in and of the line in
 * Settings → Security. It holds whatever sign-in steps the account has, because a passkey and an authenticator app
 * often live on one phone, and losing it without a saved code means asking the team for help, which takes days.
 */
export function hasNoRecoveryCodes(account: Pick<AuthMethodsResponse, 'recovery_codes_remaining'>): boolean {
    return account.recovery_codes_remaining === 0;
}
