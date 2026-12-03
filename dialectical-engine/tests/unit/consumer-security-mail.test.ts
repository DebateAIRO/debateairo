import { describe, it, expect } from 'vitest';
import { renderAccountEmail, serializeAccountMail, type AccountMailInput } from '../../apps/api/src/account-mail-template.mjs';
import { copyOf } from '@debateai/mail-templates';
import { accountMailDress } from '../../apps/api/src/account-mail-dress.js';
const expiresAt = new Date('2026-10-05T12:00:00Z'), recipient = 'primary@example.test';
const english = (key: string): string => copyOf('en', key);
// The frame every mail is drawn in and the company facts it prints, as the API's senders pass them.
const dress = accountMailDress();
describe('consumer recovery and security mail purposes', () => {
    it('renders a separate15minute recovery proof purpose and never calls email alone recovery', () => {
        const input = { template: 'consumer-recovery-v1', recipient, expiresAt, url: new URL('https://preview.dezbatere.ro/recover#token=' + 'a'.repeat(43)), copy: english, ...dress } as AccountMailInput;
        const mail = renderAccountEmail(input);
        expect(mail.text).toContain('15 minutes');
        expect(mail.text).toContain('saved recovery code');
        expect(mail.text).not.toContain('Confirm recovery email');
        expect(serializeAccountMail(input, 'noreply@dezbatere.ro')).toContain('X-Account-Template: consumer-recovery-v1');
    });
    // Every verified email is told when a recovery code is used, and codes are not refilled. The same mail goes out for
    // a sign-in, a security confirmation (step-up) and an account-recovery proof, so it says the code "was used", never
    // what for.
    it('tells the owner in plain words that a recovery code was just used, with no link and no code', () => {
        const input = { template: 'security-recovery-code-used-v1', recipient, expiresAt, messageId: '11111111-1111-4111-8111-111111111111', copy: english, ...dress } as AccountMailInput;
        const mail = renderAccountEmail(input);
        expect(mail.text).toContain('One of your recovery codes was used\r\n');
        expect(mail.text).toContain('It was used on 5 October 2026, 12:00 (UTC). Each code works only once, so that one is now spent.');
        expect(mail.text).not.toContain('to sign in');
        // Another language prints its own catalogue's sentence; only the time is formatted for it.
        const ro = renderAccountEmail({ ...input, display: { locale: 'ro', timeZone: 'Europe/Bucharest' }, copy: (key: string) => copyOf('ro', key) });
        expect(ro.text).toContain(copyOf('ro', 'auth.acc.security-recovery-code-used-v1.subject'));
        expect(ro.text).toContain('5 octombrie 2026');
        expect(mail.text).toContain("Wasn't you?\r\nWrite to support@dezbatere.ro straight away.");
        expect(mail.text).not.toMatch(/https?:\/\//u);
        expect(serializeAccountMail(input, 'noreply@dezbatere.ro')).toContain('X-Account-Template: security-recovery-code-used-v1');
    });
    it('sets the HTML language from the display locale (R-30) and wraps only the localized date in its own language', () => {
        const mail = renderAccountEmail({ template: 'verification-v1', recipient, expiresAt, url: new URL('https://preview.dezbatere.ro/verify-email#token=' + 'a'.repeat(43)), display: { locale: 'ro', timeZone: 'Europe/Bucharest' }, copy: (key: string) => copyOf('ro', key), ...dress });
        expect(mail.html).toContain('<html lang="ro" dir="ltr">');
        expect(mail.html).toContain('<span lang="ro">');
    });
});
