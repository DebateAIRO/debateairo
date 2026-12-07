import { normalizeManualPhone } from '@debateai/kernel/manualPhone';
import { emailShape, signInEmailShape } from './emailShape.js';
export type SignupField = 'email' | 'phone' | 'password' | 'age' | 'privacy' | 'terms';
export type SignupFieldErrors = Partial<Record<SignupField, string>>;
// The address shapes live in lib/emailShape.ts (a form that checks only an address reads them from there).
export { emailShape, signInEmailShape };
export function validateSignup(input: {
    email: string;
    phone: string;
    password?: string;
    /** The "I am 18 or over." box. */
    age: boolean;
    privacy: boolean;
    terms: boolean;
}): SignupFieldErrors {
    const errors: SignupFieldErrors = {};
    if (!emailShape(input.email))
        errors.email = 'auth.invalidEmail';
    // Optional (owner ruling 2026-10-09): an empty field is fine; a typed number must parse.
    if (input.phone.trim() !== '') {
        try {
            normalizeManualPhone(input.phone);
        }
        catch {
            errors.phone = 'auth.phone.invalid';
        }
    }
    if (input.password !== undefined && (input.password.length < 8 || input.password.length > 1024))
        errors.password = 'auth.signUp.passwordInvalid';
    if (!input.age)
        errors.age = 'auth.age.required';
    if (!input.privacy)
        errors.privacy = 'auth.signUp.privacyRequired';
    if (!input.terms)
        errors.terms = 'auth.signUp.termsRequired';
    return errors;
}
