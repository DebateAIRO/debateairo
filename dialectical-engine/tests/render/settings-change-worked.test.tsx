// @vitest-environment jsdom
// Settings: a change the site has made is never told as failed because the page could not read the account again right
// after it. The result shows, the reading is repeated quietly until it comes, and the change itself is sent once. A
// change the site refused, or one whose answer was lost, still says that it did not work.
import { act, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import settings from '../../apps/ui/messages/en/settings.json';
import auth from '../../apps/ui/messages/en/auth.json';
import publicCatalog from '../../apps/ui/messages/en/public.json';
import billing from '../../apps/ui/messages/en/billing.json';
import chrome from '../../apps/ui/messages/en/chrome.json';
import v4 from '../../apps/ui/messages/en/v4.json';
import { ContractHttpError } from '../../packages/contract/src/http-error.js';
import { holdSessionCookies } from '../support/sessionCookie.js';
const webAuthn = vi.hoisted(() => ({ register: vi.fn().mockResolvedValue({}), authenticate: vi.fn().mockResolvedValue({}), cancel: vi.fn() }));
vi.mock('@/lib/consumerWebAuthn', () => ({ createConsumerWebAuthnBrowser: () => webAuthn }));
// Its own section, with its own client and its own reading: not what is tested here.
vi.mock('@/components/BackupEmailVerification', () => ({ BackupEmailVerification: () => null }));
import { SecuritySettings } from '../../apps/ui/components/SecuritySettings.js';
import { PhoneProfileCard } from '../../apps/ui/components/PhoneProfileCard.js';
import { SessionControls } from '../../apps/ui/components/SessionControls.js';
import { EmailSettingsCard } from '../../apps/ui/components/EmailSettings.js';
import { SubscriptionControls } from '../../apps/ui/components/billing/SubscriptionControls.js';

const OLD = '11111111-1111-4111-8111-111111111111';
const NEW = '22222222-2222-4222-8222-222222222222';
const FAILED = settings['settings.email.actionFailed'];
const inAWeek = new Date(Date.now() + 6 * 86_400_000).toISOString();
const GRANT = 'g'.repeat(43);
const passkey = (factor_id: string, label: string, trusted_from: string | null = null) => ({ factor_id, type: 'passkey', label, created_at: '2026-10-01T10:00:00.000Z', last_used_at: null, removable: true, trusted_from });
const account = (over: object = {}) => ({
  methods: [passkey(OLD, 'Old key'), passkey(NEW, 'New key', inAWeek)], recovery_codes_remaining: 2, available_step_up_methods: ['passkey'], step_up_providers: [],
  email_codes: 'on', new_passkey_actions: { trust: 'now', remove: 'now' }, ...over
});
const proof = (authorization: object) => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { token: GRANT, ...authorization, expires_at: new Date(Date.now() + 300_000).toISOString() } });
const lostConnection = () => new TypeError('PRIVATE_NETWORK_TEXT');
function securityClient() {
  return {
    authMethods: vi.fn().mockResolvedValue(account()),
    phoneProfile: vi.fn().mockResolvedValue({ phone_present: true, phone_masked: '+40 ••• 678', phone_verified: false, updated_at: null }),
    recoveryEmail: vi.fn().mockResolvedValue({ state: 'verified', email: 'old@example.com', pending: null }),
    authProviders: vi.fn().mockResolvedValue({ providers: [{ id: 'google', name: 'Google' }] }),
    linkedSocialProviders: vi.fn().mockResolvedValue({ providers: [{ provider: 'google', removable: true }] }),
    listSessions: vi.fn().mockResolvedValue({ sessions: [] }), logout: vi.fn(), revokeAllSessions: vi.fn(), revokeSession: vi.fn(),
    pendingMfaRecovery: vi.fn().mockResolvedValue({ pending: null }), cancelPendingMfaRecovery: vi.fn(),
    readAccountEmail: vi.fn().mockResolvedValue({ email: 'person@example.com', recovery_email: null, pending: null }),
    removeAuthMethod: vi.fn().mockResolvedValue(undefined), trustNewPasskey: vi.fn().mockResolvedValue(undefined), removeNewPasskey: vi.fn().mockResolvedValue(undefined),
    switchOffEmailCodes: vi.fn().mockResolvedValue({ email_codes: 'off' }), switchOnEmailCodes: vi.fn().mockResolvedValue({ email_codes: 'on' }),
    regenerateRecoveryCodes: vi.fn().mockResolvedValue({ codes: Array.from({ length: 10 }, (_, n) => `code-${n}`) }),
    requestRecoveryEmail: vi.fn().mockResolvedValue({ state: 'verified', email: 'old@example.com', pending: { email: 'next@example.com', expires_at: inAWeek } }),
    removeRecoveryEmail: vi.fn().mockResolvedValue(undefined), unlinkSocialProvider: vi.fn().mockResolvedValue(undefined),
    beginPasskeyEnrollment: vi.fn().mockResolvedValue({ challenge_handle: 'p'.repeat(43), options: {} }), completePasskeyEnrollment: vi.fn().mockResolvedValue({ status: 'enrolled' })
  };
}
type SecurityClient = ReturnType<typeof securityClient>;
const READS = ['authMethods', 'authProviders', 'linkedSocialProviders', 'recoveryEmail'] as const;
/** The connection drops for every reading of the account; `back` brings it back with what the site then says. */
const drop = (c: SecurityClient) => READS.forEach(name => c[name].mockRejectedValue(lostConnection()));
function back(c: SecurityClient, now: { methods?: object; links?: object; recovery?: object } = {}) {
  c.authMethods.mockResolvedValue(now.methods ?? account());
  c.authProviders.mockResolvedValue({ providers: [{ id: 'google', name: 'Google' }] });
  c.linkedSocialProviders.mockResolvedValue(now.links ?? { providers: [{ provider: 'google', removable: true }] });
  c.recoveryEmail.mockResolvedValue(now.recovery ?? { state: 'verified', email: 'old@example.com', pending: null });
}

let root: Root;
let cookies: { drop(): void } | null = null;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ shouldAdvanceTime: false });
  cookies = holdSessionCookies();
  document.body.innerHTML = '<div id="root"></div>';
  root = createRoot(document.getElementById('root')!);
});
afterEach(async () => { await act(async () => root.unmount()); cookies?.drop(); cookies = null; vi.useRealTimers(); vi.unstubAllGlobals(); });
const show = (element: ReactElement) => act(async () => root.render(<StrictMode>{element}</StrictMode>));
const mount = (c: SecurityClient, authorization?: object) => show(<SecuritySettings client={c as any} catalog={settings} authCatalog={auth} publicCatalog={publicCatalog} locale="en"
  resume={authorization ? { authorization, initialProof: proof(authorization) } as any : null}/>);
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const body = () => document.body.textContent ?? '';
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === text)!;
const press = (text: string) => act(async () => button(text).click());
const confirm = () => act(async () => document.querySelector<HTMLButtonElement>('[data-resumed-confirm]')!.click());
const alerts = () => [...document.querySelectorAll('[role=alert]')].map(node => node.textContent).join('');
/** What must not be on the page after a change that worked. */
function nothingFailed() {
  expect(body()).not.toContain(FAILED);
  expect(body()).not.toContain('Reload the page');
  expect(alerts()).toBe('');
  expect(body()).not.toContain('PRIVATE_NETWORK_TEXT');
}

/** Every change of Settings → Security that reads the account again: how it is made, what was sent, and what the page then shows. */
const CHANGES: ReadonlyArray<Readonly<{
  name: string; authorization?: object; before?: object; make: () => Promise<unknown>;
  sent: (c: SecurityClient) => ReturnType<typeof vi.fn>; with: readonly unknown[]; shows: () => void; then?: Parameters<typeof back>[1];
}>> = [
  { name: 'removing a new passkey at once', make: () => press(auth['auth.newPasskey.removeIt']), sent: c => c.removeNewPasskey, with: [NEW],
    shows: () => { expect(body()).toContain(settings['settings.security.newPasskeyRemoved']); expect(body()).not.toContain('New key'); expect(body()).toContain('Old key'); }, then: { methods: account({ methods: [passkey(OLD, 'Old key')] }) } },
  { name: '"It was me"', make: () => press(auth['auth.newPasskey.itWasMe']), sent: c => c.trustNewPasskey, with: [NEW],
    shows: () => { expect(body()).toContain(settings['settings.security.newPasskeyTrusted']); expect(document.querySelector('[data-new-passkey]')).toBeNull(); expect(body()).toContain('New key'); }, then: { methods: account({ methods: [passkey(OLD, 'Old key'), passkey(NEW, 'New key')] }) } },
  { name: 'switching emailed codes off', make: () => press(settings['settings.security.emailCodes.switchOff']), sent: c => c.switchOffEmailCodes, with: [],
    shows: () => { expect(body()).toContain(settings['settings.security.emailCodes.switchedOff']); expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('off'); }, then: { methods: account({ email_codes: 'off' }) } },
  { name: 'removing an old passkey after the identity check', authorization: { action: 'REMOVE_AUTH_METHOD', target_factor_id: OLD }, make: confirm, sent: c => c.removeAuthMethod, with: [OLD, GRANT],
    shows: () => { expect(body()).not.toContain('Old key'); expect(body()).toContain('New key'); }, then: { methods: account({ methods: [passkey(NEW, 'New key', inAWeek)] }) } },
  { name: 'removing a new passkey after the identity check', authorization: { action: 'REMOVE_AUTH_METHOD', target_factor_id: NEW }, make: confirm, sent: c => c.removeNewPasskey, with: [NEW, GRANT],
    shows: () => { expect(body()).toContain(settings['settings.security.newPasskeyRemoved']); expect(body()).not.toContain('New key'); }, then: { methods: account({ methods: [passkey(OLD, 'Old key')] }) } },
  { name: 'new recovery codes', authorization: { action: 'REGENERATE_RECOVERY_CODES' }, make: confirm, sent: c => c.regenerateRecoveryCodes, with: [GRANT],
    shows: () => { expect(body()).toContain('code-0'); expect(body()).toContain('code-9'); expect(body()).toContain('Recovery codes: 10'); }, then: { methods: account({ recovery_codes_remaining: 10 }) } },
  { name: 'removing the recovery address', authorization: { action: 'CHANGE_RECOVERY_EMAIL' }, make: async () => { await act(async () => document.querySelector<HTMLButtonElement>('[role=dialog] .st-lb')!.click()); await confirm(); }, sent: c => c.removeRecoveryEmail, with: [{ grantToken: GRANT }],
    shows: () => { expect(body()).not.toContain('old@example.com'); }, then: { recovery: { state: 'absent', email: null, pending: null } } },
  { name: 'a new recovery address', authorization: { action: 'CHANGE_RECOVERY_EMAIL' }, make: async () => {
      const field = document.querySelector<HTMLInputElement>('#security-recovery-email')!;
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'next@example.com'); field.dispatchEvent(new Event('input', { bubbles: true })); });
      await confirm();
    }, sent: c => c.requestRecoveryEmail, with: [{ email: 'next@example.com', grantToken: GRANT }],
    shows: () => { expect(body()).toContain('old@example.com'); expect(body()).toContain('next@example.com'); }, then: { recovery: { state: 'verified', email: 'old@example.com', pending: { email: 'next@example.com', expires_at: inAWeek } } } },
  { name: 'taking Google away from the ways to sign in', authorization: { action: 'UNLINK_PROVIDER', target_provider: 'google' }, make: confirm, sent: c => c.unlinkSocialProvider, with: ['google', GRANT],
    shows: () => { expect(document.querySelector('#ways ul')).toBeNull(); }, then: { links: { providers: [] } } }
];

describe('a change that worked, then a reading of the account that fails', () => {
  it.each(CHANGES)('$name shows its result, not a failure, and is sent once', async change => {
    const c = securityClient();
    await mount(c, change.authorization);
    drop(c);
    await change.make();
    expect(change.sent(c)).toHaveBeenCalledTimes(1);
    expect(change.sent(c)).toHaveBeenCalledWith(...change.with);
    nothingFailed();
    change.shows();
    // Still no connection: the page keeps asking, less and less often, and says nothing false.
    const before = c.authMethods.mock.calls.length;
    await later(60_000);
    expect(c.authMethods.mock.calls.length).toBeGreaterThan(before);
    expect(c.authMethods.mock.calls.length).toBeLessThan(before + 10);
    nothingFailed();
    change.shows();
    // The connection is back: the page reads what is true, then stops asking.
    back(c, change.then);
    await later(60_000);
    change.shows();
    const read = c.authMethods.mock.calls.length;
    await later(600_000);
    expect(c.authMethods.mock.calls.length).toBe(read);
    expect(change.sent(c)).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['"It was me" after the identity check', account({ new_passkey_actions: { trust: 'after_confirmation', remove: 'after_confirmation' } }), auth['auth.newPasskey.itWasMe'], { action: 'TRUST_PASSKEY', target_factor_id: NEW },
      'trustNewPasskey', [NEW, GRANT], settings['settings.security.newPasskeyTrusted'], () => expect(document.querySelector('[data-new-passkey]')).toBeNull()],
    ['switching emailed codes on after the identity check', account({ email_codes: 'off' }), settings['settings.security.emailCodes.switchOn'], { action: 'ENABLE_EMAIL_CODES' },
      'switchOnEmailCodes', [GRANT], settings['settings.security.emailCodes.switchedOn'], () => expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('on')]
  ] as const)('%s shows its result, not a failure, and is sent once', async (_name, before, opens, authorization, sent, given, done, shows) => {
    const c = Object.assign(securityClient(), { beginPasskeyStepUp: vi.fn().mockResolvedValue({ options: {}, challenge_handle: 'a'.repeat(43) }), completePasskeyStepUp: vi.fn().mockResolvedValue(proof(authorization)) });
    c.authMethods.mockResolvedValue(before);
    await mount(c);
    await press(opens);
    drop(c);
    await press('Use a passkey');
    expect(c[sent]).toHaveBeenCalledTimes(1);
    expect(c[sent]).toHaveBeenCalledWith(...given);
    expect(body()).toContain(done);
    nothingFailed();
    shows();
    await later(600_000);
    nothingFailed();
    shows();
    expect(c[sent]).toHaveBeenCalledTimes(1);
  });

  it('the page is usable while it goes on reading', async () => {
    const c = securityClient();
    await mount(c);
    drop(c);
    await press(auth['auth.newPasskey.removeIt']);
    expect(button(auth['auth.passkey.create']).disabled).toBe(false);
  });

  it('a new passkey is said to be added, and its row comes when the account can be read', async () => {
    const c = securityClient();
    await mount(c, { action: 'ADD_PASSKEY' });
    await confirm();
    drop(c);
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>('section[aria-label="Protect your account"] button')].find(b => b.textContent === 'Create a passkey')!.click());
    expect(c.completePasskeyEnrollment).toHaveBeenCalledTimes(1);
    expect(body()).toContain(auth['auth.enroll.methodAdded']);
    nothingFailed();
    back(c, { methods: account({ methods: [passkey(OLD, 'Old key'), passkey(NEW, 'Just added')] }) });
    await later(60_000);
    expect(body()).toContain('Just added');
    expect(body()).toContain(auth['auth.enroll.methodAdded']);
    expect(c.beginPasskeyEnrollment).toHaveBeenCalledTimes(1);
    expect(c.completePasskeyEnrollment).toHaveBeenCalledTimes(1);
  });

  it('a slow reading from before a second change does not bring back what that change removed', async () => {
    const c = securityClient();
    await mount(c);
    drop(c);
    await press(auth['auth.newPasskey.itWasMe']);
    // The next quiet reading leaves, and its answer (from before the removal) is held.
    let answer!: (value: unknown) => void;
    c.authMethods.mockReset().mockReturnValueOnce(new Promise(resolve => { answer = resolve; })).mockRejectedValue(lostConnection());
    await later(3_000);
    expect(c.authMethods).toHaveBeenCalledTimes(1);
    await press(settings['settings.security.emailCodes.switchOff']);
    expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('off');
    await act(async () => answer(account()));
    expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('off');
    back(c, { methods: account({ email_codes: 'off' }) });
    await later(60_000);
    expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('off');
    expect(c.switchOffEmailCodes).toHaveBeenCalledTimes(1);
  });

  it('asks nothing while nobody is signed in, nor once the page is left', async () => {
    const c = securityClient();
    await mount(c);
    drop(c);
    await press(auth['auth.newPasskey.removeIt']);
    cookies!.drop(); cookies = null;
    await later(60_000);
    const signedOut = c.authMethods.mock.calls.length;
    await later(600_000);
    expect(c.authMethods.mock.calls.length).toBe(signedOut);
    cookies = holdSessionCookies();
    await act(async () => root.render(null));
    await later(600_000);
    expect(c.authMethods.mock.calls.length).toBe(signedOut);
  });

  it('stops asking when the person logs out', async () => {
    const c = securityClient();
    await mount(c);
    drop(c);
    await press(auth['auth.newPasskey.removeIt']);
    const read = c.authMethods.mock.calls.length;
    await act(async () => { window.dispatchEvent(new CustomEvent('debateai:staff-session-ended', { detail: { ended: true } })); });
    await later(600_000);
    expect(c.authMethods.mock.calls.length).toBe(read);
  });
});

describe('a change that did not work still says so', () => {
  const refusals = [['the site refused it', () => new ContractHttpError('FORBIDDEN', 403, 'refused', 'STEP_UP_REQUIRED')], ['its answer was lost', lostConnection]] as const;
  it.each(CHANGES.flatMap(change => refusals.map(([why, failure]) => ({ ...change, why, failure }))))('$name: $why, and the page shows nothing as done', async change => {
    const c = securityClient();
    await mount(c, change.authorization);
    const before = { ways: document.querySelector('#ways')!.textContent, emailCodes: document.querySelector('[data-email-codes]')!.getAttribute('data-email-codes'), waiting: document.querySelectorAll('[data-new-passkey]').length };
    const stands = () => {
      expect({ ways: document.querySelector('#ways')!.textContent, emailCodes: document.querySelector('[data-email-codes]')!.getAttribute('data-email-codes'), waiting: document.querySelectorAll('[data-new-passkey]').length }).toEqual(before);
      for (const still of ['Old key', 'New key', 'Recovery codes: 2', 'old@example.com']) expect(body()).toContain(still);
      for (const done of ['code-0', 'next@example.com', settings['settings.security.newPasskeyRemoved'], settings['settings.security.newPasskeyTrusted'], settings['settings.security.emailCodes.switchedOff']]) expect(body()).not.toContain(done);
    };
    stands();
    let fail!: (failure: Error) => void;
    change.sent(c).mockReset().mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    await change.make();
    expect(change.sent(c)).toHaveBeenCalledTimes(1);
    // Sent, and not answered yet: nothing is done so far as the page knows.
    if (!document.querySelector('[role=dialog]')) stands();
    await act(async () => fail(change.failure()));
    expect(alerts()).toBe(FAILED);
    stands();
    await later(600_000);
    expect(change.sent(c)).toHaveBeenCalledTimes(1);
    expect(alerts()).toBe(FAILED);
    stands();
  });
  it.each(refusals)('at once: %s', async (_why, failure) => {
    const c = securityClient();
    c.removeNewPasskey.mockRejectedValue(failure());
    await mount(c);
    await press(auth['auth.newPasskey.removeIt']);
    expect(alerts()).toBe(FAILED);
    expect(body()).toContain('New key');
    expect(body()).not.toContain(settings['settings.security.newPasskeyRemoved']);
    await later(600_000);
    expect(c.removeNewPasskey).toHaveBeenCalledTimes(1);
    expect(alerts()).toBe(FAILED);
  });
  it.each(refusals)('after the identity check: %s', async (_why, failure) => {
    const c = securityClient();
    c.removeAuthMethod.mockRejectedValue(failure());
    await mount(c, { action: 'REMOVE_AUTH_METHOD', target_factor_id: OLD });
    await confirm();
    expect(alerts()).toBe(FAILED);
    expect(body()).toContain('Old key');
    await later(600_000);
    expect(c.removeAuthMethod).toHaveBeenCalledTimes(1);
  });
});

describe('the phone number', () => {
  const phoneClient = () => ({ phoneProfile: vi.fn().mockResolvedValue({ phone_present: true, phone_masked: '+40 ••• 678', phone_verified: false, updated_at: null }), revealPhoneProfile: vi.fn(),
    updatePhoneProfile: vi.fn().mockResolvedValue({ phone_present: true, phone_masked: '+40 ••• 999', phone_verified: false, updated_at: null }) });
  async function change(c: ReturnType<typeof phoneClient>, onUpdated: () => Promise<void>) {
    const authorization = { action: 'CHANGE_PHONE_PROFILE' };
    await show(<PhoneProfileCard client={c as any} catalog={settings} authCatalog={auth} resume={{ authorization, initialProof: proof(authorization) } as any} onUpdated={onUpdated}/>);
    const field = document.querySelector<HTMLInputElement>('[role=dialog] input[type=tel]')!;
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, '+40712345999'); field.dispatchEvent(new Event('input', { bubbles: true })); });
    await confirm();
  }
  it('a number that was changed is shown, whatever becomes of the step after it', async () => {
    const c = phoneClient();
    await change(c, vi.fn().mockRejectedValue(lostConnection()));
    expect(c.updatePhoneProfile).toHaveBeenCalledTimes(1);
    expect(body()).toContain('+40 ••• 999');
    nothingFailed();
    expect(document.querySelector('[role=dialog]')).toBeNull();
    expect(button(settings['settings.phone.change']).disabled).toBe(false);
  });
  it('a number that was not changed says so, and the step after it does not run', async () => {
    const c = phoneClient(), after = vi.fn().mockResolvedValue(undefined);
    c.updatePhoneProfile.mockRejectedValue(lostConnection());
    await change(c, after);
    expect(alerts()).toBe(FAILED);
    expect(body()).toContain('+40 ••• 678');
    expect(after).not.toHaveBeenCalled();
  });
});

describe('signing out another device', () => {
  const session = (session_id: string, current: boolean) => ({ session_id, created_at: '2026-11-30T10:00:00.000Z', last_seen_at: '2026-11-30T10:00:00.000Z', idle_expires_at: inAWeek, absolute_expires_at: inAWeek, last_mfa_at: '2026-11-30T10:00:00.000Z', current });
  const sessionsClient = () => ({ listSessions: vi.fn().mockResolvedValue({ sessions: [session(OLD, true), session(NEW, false)] }), revokeSession: vi.fn().mockResolvedValue(undefined), logout: vi.fn(), revokeAllSessions: vi.fn() });
  const revoke = () => act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label$="${NEW}"]`)!.click());
  it('takes it off the list, says nothing failed, and reads the list again until it comes', async () => {
    const c = sessionsClient();
    await show(<SessionControls client={c as any} catalog={settings}/>);
    c.listSessions.mockRejectedValue(lostConnection());
    await revoke();
    expect(c.revokeSession).toHaveBeenCalledTimes(1);
    expect(document.querySelector(`button[aria-label$="${NEW}"]`)).toBeNull();
    nothingFailed();
    c.listSessions.mockResolvedValue({ sessions: [session(OLD, true)] });
    await later(60_000);
    nothingFailed();
    const read = c.listSessions.mock.calls.length;
    await later(600_000);
    expect(c.listSessions.mock.calls.length).toBe(read);
    expect(c.revokeSession).toHaveBeenCalledTimes(1);
  });
  it('a slow reading from before a second sign-out does not bring that device back', async () => {
    const THIRD = '33333333-3333-4333-8333-333333333333', c = sessionsClient();
    c.listSessions.mockResolvedValue({ sessions: [session(OLD, true), session(NEW, false), session(THIRD, false)] });
    await show(<SessionControls client={c as any} catalog={settings}/>);
    c.listSessions.mockRejectedValue(lostConnection());
    await revoke();
    let answer!: (value: unknown) => void;
    c.listSessions.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    await later(3_000);
    await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label$="${THIRD}"]`)!.click());
    await act(async () => answer({ sessions: [session(OLD, true), session(THIRD, false)] }));
    expect(document.querySelector(`button[aria-label$="${THIRD}"]`)).toBeNull();
    expect(c.revokeSession.mock.calls).toEqual([[NEW], [THIRD]]);
  });
  it('a device that was not signed out stays on the list', async () => {
    const c = sessionsClient();
    c.revokeSession.mockRejectedValue(new Error('refused'));
    await show(<SessionControls client={c as any} catalog={settings}/>);
    await revoke();
    expect(document.querySelector(`button[aria-label$="${NEW}"]`)).not.toBeNull();
    expect(alerts()).toBe(settings['settings.sessions.operationFailed']);
  });
  it('a failure is told in the section\'s own sentence, never in the text of the error', async () => {
    const SAYS = settings['settings.sessions.operationFailed'];
    const c = { ...sessionsClient(), readRememberedDevices: vi.fn().mockResolvedValue({ remembered: 2 }), forgetRememberedDevices: vi.fn().mockRejectedValue(lostConnection()) };
    c.logout.mockRejectedValue(lostConnection()); c.revokeAllSessions.mockRejectedValue(lostConnection());
    c.listSessions.mockRejectedValueOnce(lostConnection()).mockRejectedValueOnce(lostConnection());
    await show(<SessionControls client={c as any} catalog={settings}/>);
    expect(alerts()).toBe(SAYS);
    await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
    await show(<SessionControls client={c as any} catalog={settings}/>);
    expect(alerts()).toBe('');
    for (const [name, call] of [['settings.sessions.revokeAll', c.revokeAllSessions], ['settings.sessions.logOut', c.logout], ['settings.sessions.forgetRemembered', c.forgetRememberedDevices]] as const) {
      await press(settings[name]);
      expect(call, name).toHaveBeenCalledTimes(1);
      expect(alerts(), name).toBe(SAYS);
      expect(body(), name).not.toContain('PRIVATE_NETWORK_TEXT');
    }
  });
});

describe('a change of the email address that was sent', () => {
  it('is said even while the address cannot be read, and the address comes by itself', async () => {
    const c = { readAccountEmail: vi.fn().mockRejectedValue(lostConnection()), resendEmailChange: vi.fn(), cancelEmailChange: vi.fn() };
    await show(<EmailSettingsCard client={c as any} catalog={settings} notice={settings['settings.email.requested']} onChange={vi.fn()}/>);
    expect(body()).toContain(settings['settings.email.requested']);
    expect(body()).not.toContain(settings['settings.email.unavailable']);
    c.readAccountEmail.mockResolvedValue({ email: 'person@example.com', recovery_email: null, pending: { new_email: 'next@example.com', expires_at: inAWeek } });
    await later(60_000);
    expect(body()).toContain('next@example.com');
    expect(body()).toContain(settings['settings.email.requested']);
    const read = c.readAccountEmail.mock.calls.length;
    await later(600_000);
    expect(c.readAccountEmail.mock.calls.length).toBe(read);
  });
  it('opening Settings without a change still says when the address cannot be read', async () => {
    const c = { readAccountEmail: vi.fn().mockRejectedValue(lostConnection()), resendEmailChange: vi.fn(), cancelEmailChange: vi.fn() };
    await show(<EmailSettingsCard client={c as any} catalog={settings} onChange={vi.fn()}/>);
    expect(body()).toContain(settings['settings.email.unavailable']);
  });
});

describe('the paid plan', () => {
  const NOW = new Date('2026-10-03T12:00:00.000Z'), PLAN_FAILED = billing['billing.subscription.actionFailed'], LOADING = chrome['v4.common.loading'], LOST_TOUCH = v4['v4.debate.reconnecting'];
  const plan = (over: object = {}) => ({
    plan_id: 'PLUS', status: 'ACTIVE', cancel_requested: false, current_period_end: '2026-10-29T10:00:00.000Z', renews_on: '2026-10-29T10:00:00.000Z', renewal_total: '24.20', currency: 'USD',
    scheduled_downgrade_plan_id: null, withdrawal_open_until: '2026-10-13T21:00:00.000Z', withdrawal_last_day: '2026-10-13', started_on: '2026-09-29',
    can_upgrade: true, can_change_card: true, can_revoke_cancel: false, can_buy_new: false, ...over
  });
  const CANCELLED = { cancel_requested: true, renews_on: null, renewal_total: null, can_revoke_cancel: true };
  const billingClient = (now: object) => ({
    getBillingSubscription: vi.fn().mockResolvedValue({ subscription: plan(now) }), getBillingInvoices: vi.fn().mockResolvedValue({ invoices: [] }),
    cancelSubscription: vi.fn().mockResolvedValue(undefined), revokeSubscriptionCancel: vi.fn().mockResolvedValue(undefined)
  });
  const card = (c: object) => show(<SubscriptionControls client={c as any} catalog={billing} now={() => NOW}/>);
  const said = () => body().replace(/\s+/g, ' ');
  const on = () => [...document.querySelectorAll<HTMLButtonElement>('button')].filter(b => !b.disabled).map(b => b.textContent);
  const cancel = async () => { await press(billing['billing.subscription.cancel']); await press(billing['billing.subscription.cancelYes']); };
  const undo = () => press(billing['billing.subscription.revoke']);
  const RENEWS = 'Renews on 29 October 2026', ENDS = 'Your plan ends on 29 October 2026.', FREE = billing['billing.subscription.free'], PAST_DUE = billing['billing.subscription.pastDue'];
  /** Each: the plan before, the press, the plan the site then has, the old line that no longer holds, and what the page says once it has read. */
  const PLANS = [
    { name: 'cancelling a plan that ends on a date', before: {}, make: cancel, sent: 'cancelSubscription', now: plan(CANCELLED), old: RENEWS, then: ENDS },
    { name: 'cancelling a plan that ends the same day, its payment having failed', before: { status: 'PAST_DUE', can_upgrade: false }, make: cancel, sent: 'cancelSubscription', now: null, old: PAST_DUE, then: FREE },
    { name: 'cancelling a plan that ends the same day, its month being over', before: { current_period_end: '2026-10-03T09:00:00.000Z', renews_on: '2026-10-03T09:00:00.000Z' }, make: cancel, sent: 'cancelSubscription', now: null, old: billing['billing.subscription.renewalProcessing'], then: FREE },
    { name: 'cancelling a plan with a move to a lower one waiting', before: { plan_id: 'PRO', scheduled_downgrade_plan_id: 'PLUS' }, make: cancel, sent: 'cancelSubscription', now: plan({ ...CANCELLED, plan_id: 'PRO' }), old: 'to Plus on 29 October 2026', then: ENDS },
    { name: 'undoing the cancellation', before: CANCELLED, make: undo, sent: 'revokeSubscriptionCancel', now: plan(), old: ENDS, then: RENEWS }
  ] as const;
  it.each(PLANS)('$name: nothing is told as failed, the buttons wait, and the plan is read again until it comes', async ({ before, make, sent, now, old, then }) => {
    const c = billingClient(before);
    await card(c);
    expect(said()).toContain(old);
    c.getBillingSubscription.mockRejectedValue(lostConnection());
    await make();
    const waits = () => {
      expect(c[sent]).toHaveBeenCalledTimes(1);
      expect(body()).not.toContain(PLAN_FAILED);
      nothingFailed();
      expect(on()).toEqual([]);
      // The line that was true before the change is not left standing, and something says that the page is still at it.
      expect(said()).not.toContain(old);
      expect([...document.querySelectorAll('[role=status]')].map(node => node.textContent)).toContain(LOST_TOUCH);
    };
    waits();
    await later(600_000);
    waits();
    c.getBillingSubscription.mockResolvedValue({ subscription: now });
    await later(60_000);
    expect(said()).toContain(then);
    expect(body()).not.toContain(LOST_TOUCH);
    expect([...document.querySelectorAll<HTMLButtonElement>('button')].every(b => !b.disabled)).toBe(true);
    const read = c.getBillingSubscription.mock.calls.length;
    await later(600_000);
    expect(c.getBillingSubscription.mock.calls.length).toBe(read);
    expect(c[sent]).toHaveBeenCalledTimes(1);
  });
  it.each(PLANS)('$name: while the first reading is on its way the old line is gone and the buttons wait', async ({ before, make, sent, now, old, then }) => {
    const c = billingClient(before);
    await card(c);
    let answer!: (value: unknown) => void;
    c.getBillingSubscription.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }));
    await make();
    expect(said()).not.toContain(old);
    expect(body()).toContain(LOADING);
    expect(on()).toEqual([]);
    await act(async () => answer({ subscription: now }));
    expect(said()).toContain(then);
    expect(body()).not.toContain(LOADING);
    expect(c[sent]).toHaveBeenCalledTimes(1);
  });
  it.each(PLANS)('$name: a list of invoices that cannot be read is not told as its failure', async ({ before, make, now, then }) => {
    const c = billingClient(before);
    await card(c);
    c.getBillingSubscription.mockResolvedValue({ subscription: now });
    c.getBillingInvoices.mockRejectedValue(lostConnection());
    await make();
    expect(said()).toContain(then);
    expect(body()).not.toContain(PLAN_FAILED);
  });
  it.each(PLANS)('$name: refused, or with its answer lost, it still says that it did not work, and the plan stands as it was', async ({ before, make, sent, old }) => {
    for (const failure of [new ContractHttpError('SERVER_FAILURE', 503, 'refused'), lostConnection()]) {
      const c = billingClient(before);
      await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
      await card(c);
      const read = c.getBillingSubscription.mock.calls.length;
      c[sent].mockRejectedValue(failure);
      await make();
      expect(body()).toContain(PLAN_FAILED);
      expect(said()).toContain(old);
      expect(on().length).toBeGreaterThan(0);
      await later(600_000);
      expect(c[sent]).toHaveBeenCalledTimes(1);
      expect(c.getBillingSubscription.mock.calls.length).toBe(read);
    }
  });
  it('after an undo read late, Cancel takes the focus Undo had, and not from a person who has moved on', async () => {
    for (const moved of [false, true]) {
      const c = billingClient(CANCELLED);
      await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
      await card(c);
      c.getBillingSubscription.mockRejectedValue(lostConnection());
      button(billing['billing.subscription.revoke']).focus();
      await undo();
      const elsewhere = document.querySelector<HTMLAnchorElement>('a[href="/settings/card"]')!;
      if (moved) elsewhere.focus();
      c.getBillingSubscription.mockResolvedValue({ subscription: plan() });
      await later(60_000);
      expect(document.activeElement).toBe(moved ? elsewhere : button(billing['billing.subscription.cancel']));
    }
  });
  it('an upgrade whose payment went through is not told as failed: the buttons wait, and the plan is read again until it comes', async () => {
    const c = {
      ...billingClient({}), getBillingCharge: vi.fn().mockResolvedValue({ state: 'SUCCEEDED', kind: 'UPGRADE', reason_code: null }),
      quoteSubscriptionUpgrade: vi.fn().mockResolvedValue({ quote_ref: 'quote', total: '30.00', recurring_total: '60.50', currency: 'USD', renews_on: '2026-10-29T10:00:00.000Z', undoes_cancel: false }),
      upgradeSubscription: vi.fn().mockResolvedValue({ state: 'PENDING', charge_ref: '0123456789abcdef0123456789abcdef' })
    };
    await show(<SubscriptionControls client={c as any} catalog={billing} now={() => NOW} renewalConsent={{ version: 'consent-renewal-1', sha256: 'a'.repeat(64) }}/>);
    await press(billing['billing.subscription.changePlan']); await press('Upgrade to Pro');
    await act(async () => document.querySelector<HTMLInputElement>('#upgrade-agreement')!.click());
    c.getBillingSubscription.mockRejectedValue(lostConnection());
    await press('Upgrade and pay $30.00');
    const waits = () => {
      expect(said()).toContain("You're on Pro now.");
      expect(body()).not.toContain(PLAN_FAILED);
      nothingFailed();
      expect(on()).toEqual([]);
      expect(said()).not.toContain(RENEWS);
      expect(body()).toContain(LOST_TOUCH);
    };
    waits();
    await later(600_000);
    waits();
    c.getBillingSubscription.mockResolvedValue({ subscription: plan({ plan_id: 'PRO', renewal_total: '60.50' }) });
    await later(60_000);
    expect(said()).toContain('Plan: Pro');
    expect(said()).toContain(RENEWS);
    expect(body()).not.toContain(LOST_TOUCH);
    expect(on()).toContain(billing['billing.subscription.changePlan']);
    const read = c.getBillingSubscription.mock.calls.length, asked = c.getBillingCharge.mock.calls.length;
    await later(600_000);
    expect(c.getBillingSubscription.mock.calls.length).toBe(read);
    expect(c.getBillingCharge.mock.calls.length).toBe(asked);
    expect(c.upgradeSubscription).toHaveBeenCalledTimes(1);
  });
  it('an upgrade whose payment failed is not told as paid: the plan stands as it was, with its buttons', async () => {
    const c = {
      ...billingClient({}), getBillingCharge: vi.fn().mockResolvedValue({ state: 'FAILED', kind: 'UPGRADE', reason_code: null }),
      quoteSubscriptionUpgrade: vi.fn().mockResolvedValue({ quote_ref: 'quote', total: '30.00', recurring_total: '60.50', currency: 'USD', renews_on: '2026-10-29T10:00:00.000Z', undoes_cancel: false }),
      upgradeSubscription: vi.fn().mockResolvedValue({ state: 'PENDING', charge_ref: '0123456789abcdef0123456789abcdef' })
    };
    await show(<SubscriptionControls client={c as any} catalog={billing} now={() => NOW} renewalConsent={{ version: 'consent-renewal-1', sha256: 'a'.repeat(64) }}/>);
    await press(billing['billing.subscription.changePlan']); await press('Upgrade to Pro');
    await act(async () => document.querySelector<HTMLInputElement>('#upgrade-agreement')!.click());
    const read = c.getBillingSubscription.mock.calls.length;
    c.getBillingSubscription.mockRejectedValue(lostConnection());
    await press('Upgrade and pay $30.00');
    await later(600_000);
    expect(c.getBillingCharge).toHaveBeenCalled();
    expect(said()).not.toContain("You're on Pro now.");
    expect(said()).toContain('Plan: Plus');
    expect(said()).toContain(RENEWS);
    expect(on().length).toBeGreaterThan(0);
    expect(c.getBillingSubscription.mock.calls.length).toBe(read);
    expect(c.upgradeSubscription).toHaveBeenCalledTimes(1);
  });
  it.each([
    { name: 'a withdrawal', before: {}, make: async () => { await press(billing['billing.subscription.withdraw']); await press(billing['billing.subscription.withdrawConfirm']); }, sent: 'withdrawSubscription', says: "We've received your withdrawal." },
    { name: 'a move to a lower plan', before: { plan_id: 'PRO' }, make: async () => { await press(billing['billing.subscription.changePlan']); await press('Move to Plus at renewal'); await press('Yes, move to Plus'); }, sent: 'downgradeSubscription', says: "Done. You'll move to Plus on 29 October 2026." }
  ] as const)('$name that went through says so when the plan cannot be read, and the old plan line and its buttons are gone', async ({ before, make, sent, says }) => {
    const c = {
      ...billingClient(before), withdrawSubscription: vi.fn().mockResolvedValue({ refund: '18.00', currency: 'USD' }), downgradeSubscription: vi.fn().mockResolvedValue(undefined),
      getBillingPlans: vi.fn().mockResolvedValue({ currency: 'USD', plans: [{ plan_id: 'PLUS', net_prices: { USD: '20.00', EUR: '20.00', RON: '100.00' }, allowance_vs_plus: '1' }] }),
      getBillingCardDetails: vi.fn().mockRejectedValue(lostConnection()), readAccountEmail: vi.fn().mockRejectedValue(lostConnection())
    };
    await card(c);
    c.getBillingSubscription.mockRejectedValue(lostConnection());
    await make();
    for (const wait of [0, 600_000]) {
      await later(wait);
      expect(said()).toContain(says);
      expect(body()).not.toContain(PLAN_FAILED);
      expect(said()).not.toContain(RENEWS);
      expect(said()).toContain(LOST_TOUCH);
      expect(on()).toEqual([]);
    }
    expect(c[sent]).toHaveBeenCalledTimes(1);
  });
});
