import { isMailAddress } from '@debateai/kernel';
/**
 * The two address shapes the forms check. They have a file of their own so that sign-in and recovery, which check
 * only an address, do not download the phone-number rules that sign-up's checks need (lib/authFormValidation.ts).
 */
/** The server's own address rule (packages/kernel/src/mail-address.ts), so the form never accepts what sign-up refuses. */
export const emailShape = (email: string) => isMailAddress(email.trim());
/**
 * Sign-in and recovery LOOK UP an existing account, so they keep the older, wider shape: an account created before
 * the shared rule (2026-10-09) must still be able to sign in and ask for help, even if its address is now refused
 * for new sign-ups and mail.
 */
export const signInEmailShape = (email: string) => email.length <= 254 && /^[^\s@,;]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email.trim());
/** An address shortened for a screen others may see: "an•••@example.org", enough for its own person to know it. */
export function shortEmail(email: string): string {
    const at = email.lastIndexOf('@');
    if (at < 1)
        return email;
    const name = Array.from(email.slice(0, at));
    return `${name.slice(0, name.length > 2 ? 2 : 1).join('')}•••${email.slice(at)}`;
}
