// @vitest-environment jsdom
// Settings → Security: a passkey still waiting before it confirms account changes says so quietly, with "It was me" and
// "Remove it" as this session may do them (at once, after confirming it is you, or not from here). The "Emailed sign-in
// codes" section switches them off with the owner's words, warns when one passkey would be the only way in, switches them
// back on only after a confirmation, and says plainly when the account cannot have them.
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import settings from '../../apps/ui/messages/en/settings.json';
import auth from '../../apps/ui/messages/en/auth.json';
import publicCatalog from '../../apps/ui/messages/en/public.json';
const webAuthn = vi.hoisted(() => ({ register: vi.fn().mockResolvedValue({}), authenticate: vi.fn().mockResolvedValue({}), cancel: vi.fn() }));
vi.mock('@/lib/consumerWebAuthn', () => ({ createConsumerWebAuthnBrowser: () => webAuthn }));
import { SecuritySettings } from '../../apps/ui/components/SecuritySettings.js';

let root: Root;
const OLD = '11111111-1111-4111-8111-111111111111';
const NEW = '22222222-2222-4222-8222-222222222222';
const inAWeek = new Date(Date.now() + 6 * 86_400_000).toISOString();
const passkey = (factor_id: string, trusted_from: string | null = null, created_at = '2026-10-01T10:00:00.000Z') => ({ factor_id, type: 'passkey', label: null, created_at, last_used_at: null, removable: true, synced: true, trusted_from });
type Actions = { trust: 'now' | 'after_confirmation' | 'not_available'; remove: 'now' | 'after_confirmation' | 'not_available' };
const methods = ({ actions = { trust: 'now', remove: 'now' } as Actions, emailCodes = 'on' as string | null, list = [passkey(OLD), passkey(NEW, inAWeek, '2026-12-01T09:00:00.000Z')], codes = 8 } = {}) => ({
  methods: list, recovery_codes_remaining: codes, available_step_up_methods: ['passkey'], step_up_providers: [],
  ...(emailCodes === null ? {} : { email_codes: emailCodes }), new_passkey_actions: actions
});
const proof = (action: string, target: Record<string, string> = {}) => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { token: 'g'.repeat(43), action, ...target, expires_at: new Date(Date.now() + 300_000).toISOString() } });
function client(answer = methods()) {
  return {
    authMethods: vi.fn().mockResolvedValue(answer),
    phoneProfile: vi.fn().mockResolvedValue({ phone_present: false, phone_masked: null, phone_verified: false, updated_at: null }),
    recoveryEmail: vi.fn().mockResolvedValue({ state: 'absent', email: null, pending: null }),
    authProviders: vi.fn().mockResolvedValue({ providers: [] }), linkedSocialProviders: vi.fn().mockResolvedValue({ providers: [] }),
    removeAuthMethod: vi.fn().mockResolvedValue(undefined), listSessions: vi.fn().mockResolvedValue({ sessions: [] }),
    logout: vi.fn(), revokeAllSessions: vi.fn(), revokeSession: vi.fn(),
    pendingMfaRecovery: vi.fn().mockResolvedValue({ pending: null }), cancelPendingMfaRecovery: vi.fn(),
    readAccountEmail: vi.fn().mockResolvedValue({ email: 'person@example.com', recovery_email: null, pending: null }),
    trustNewPasskey: vi.fn().mockResolvedValue(undefined), removeNewPasskey: vi.fn().mockResolvedValue(undefined),
    switchOffEmailCodes: vi.fn().mockResolvedValue({ email_codes: 'off' }), switchOnEmailCodes: vi.fn().mockResolvedValue({ email_codes: 'on' }),
    beginPasskeyStepUp: vi.fn().mockResolvedValue({ options: {}, challenge_handle: 'a'.repeat(43) }),
    completePasskeyStepUp: vi.fn()
  };
}
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById('root')!); });
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/'); });
async function mount(c: ReturnType<typeof client>) {
  await act(async () => root.render(<StrictMode><SecuritySettings client={c as any} catalog={settings} authCatalog={auth} publicCatalog={publicCatalog} locale="en"/></StrictMode>));
}
const body = () => document.body.textContent ?? '';
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === text);
const press = async (text: string) => { await act(async () => button(text)!.click()); };
const dialog = () => document.querySelector('[role=dialog]');
const newLine = () => document.querySelector(`#passkey-${NEW}`);

it('a new passkey says when it was added and from when it confirms account changes; the older one says nothing', async () => {
  await mount(client());
  expect(document.querySelectorAll('[data-new-passkey]')).toHaveLength(1);
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(inAWeek));
  expect(newLine()?.textContent).toBe(`New passkey, added on 1 December 2026. It can confirm account changes from ${date}.`);
  // Its own two buttons take the place of the plain Remove; the older passkey keeps Remove.
  expect(document.querySelectorAll('[data-remove-factor]')).toHaveLength(1);
  expect(button(auth['auth.newPasskey.itWasMe'])?.getAttribute('aria-describedby')).toBe(`passkey-${NEW}`);
});

it('"It was me" and "Remove it" act at once when the session may, then the page reads the account again', async () => {
  const c = client();
  await mount(c);
  const reads = c.authMethods.mock.calls.length;
  await press(auth['auth.newPasskey.itWasMe']);
  expect(c.trustNewPasskey).toHaveBeenCalledWith(NEW);
  expect(dialog()).toBeNull();
  expect(body()).toContain(settings['settings.security.newPasskeyTrusted']);
  expect(c.authMethods.mock.calls.length).toBeGreaterThan(reads);
  await press(auth['auth.newPasskey.removeIt']);
  expect(c.removeNewPasskey).toHaveBeenCalledWith(NEW);
  expect(c.removeAuthMethod).not.toHaveBeenCalled();
  expect(body()).toContain(settings['settings.security.newPasskeyRemoved']);
});

it('after a confirmation, "It was me" asks to confirm it is you for that passkey and then sends the grant', async () => {
  const c = client(methods({ actions: { trust: 'after_confirmation', remove: 'after_confirmation' } }));
  c.completePasskeyStepUp.mockResolvedValue(proof('TRUST_PASSKEY', { target_factor_id: NEW }));
  await mount(c);
  await press(auth['auth.newPasskey.itWasMe']);
  expect(c.trustNewPasskey).not.toHaveBeenCalled();
  expect(dialog()).not.toBeNull();
  await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Use a passkey')!.click());
  expect(c.beginPasskeyStepUp).toHaveBeenCalledWith({ action: 'TRUST_PASSKEY', target_factor_id: NEW });
  expect(c.trustNewPasskey).toHaveBeenCalledWith(NEW, 'g'.repeat(43));
  expect(body()).toContain(settings['settings.security.newPasskeyTrusted']);
});

it('after a confirmation, "Remove it" confirms the removal of that passkey and removes it the new-passkey way', async () => {
  const c = client(methods({ actions: { trust: 'after_confirmation', remove: 'after_confirmation' } }));
  c.completePasskeyStepUp.mockResolvedValue(proof('REMOVE_AUTH_METHOD', { target_factor_id: NEW }));
  await mount(c);
  await press(auth['auth.newPasskey.removeIt']);
  await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Use a passkey')!.click());
  expect(c.beginPasskeyStepUp).toHaveBeenCalledWith({ action: 'REMOVE_AUTH_METHOD', target_factor_id: NEW });
  expect(c.removeNewPasskey).toHaveBeenCalledWith(NEW, 'g'.repeat(43));
  expect(c.removeAuthMethod).not.toHaveBeenCalled();
});

it('when neither can be done from here, there are no buttons and one line says where they can be done', async () => {
  const c = client(methods({ actions: { trust: 'not_available', remove: 'not_available' } }));
  await mount(c);
  expect(button(auth['auth.newPasskey.itWasMe'])).toBeUndefined();
  expect(button(auth['auth.newPasskey.removeIt'])).toBeUndefined();
  const date = new Intl.DateTimeFormat('en-GB', { dateStyle: 'long' }).format(new Date(inAWeek));
  expect(document.querySelector('[data-new-passkey-elsewhere]')?.textContent).toBe(`To say it was you or to remove it, use a device signed in with an older passkey, an authenticator code or a recovery code. From ${date} it is trusted on its own.`);
});

it('opened from the notice, the new passkey’s line takes focus', async () => {
  window.history.replaceState(null, '', `/settings/security#passkey-${NEW}`);
  await mount(client(methods({ actions: { trust: 'after_confirmation', remove: 'after_confirmation' } })));
  expect(document.activeElement).toBe(newLine());
});

it('emailed codes on: what they do, and the owner’s words switch them off at once', async () => {
  const c = client();
  await mount(c);
  expect(document.querySelector('#h-emailcodes')?.textContent).toBe(settings['settings.security.emailCodes.title']);
  expect(body()).toContain(settings['settings.security.emailCodes.on']);
  // Two passkeys and recovery codes: no warning.
  expect(body()).not.toContain(settings['settings.security.emailCodes.lockout']);
  c.authMethods.mockResolvedValue(methods({ emailCodes: 'off' }));
  await press(settings['settings.security.emailCodes.switchOff']);
  expect(c.switchOffEmailCodes).toHaveBeenCalledOnce();
  expect(dialog()).toBeNull();
  expect(body()).toContain(settings['settings.security.emailCodes.switchedOff']);
  expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('off');
});

it('switching off warns when one passkey would be the only way in, and still lets the person do it', async () => {
  const c = client(methods({ list: [passkey(OLD)], codes: 0 }));
  await mount(c);
  expect(body()).toContain(settings['settings.security.emailCodes.lockout']);
  expect(button(settings['settings.security.emailCodes.switchOff'])!.getAttribute('aria-describedby')).toBe('email-codes-lockout');
  await press(settings['settings.security.emailCodes.switchOff']);
  expect(c.switchOffEmailCodes).toHaveBeenCalledOnce();
});

it('emailed codes off: "Allow emailed codes again" asks to confirm it is you first, without a provider', async () => {
  const c = client(methods({ emailCodes: 'off' }));
  c.completePasskeyStepUp.mockResolvedValue(proof('ENABLE_EMAIL_CODES'));
  await mount(c);
  expect(body()).toContain(settings['settings.security.emailCodes.off']);
  await press(settings['settings.security.emailCodes.switchOn']);
  expect(c.switchOnEmailCodes).not.toHaveBeenCalled();
  expect(dialog()).not.toBeNull();
  c.authMethods.mockResolvedValue(methods({ emailCodes: 'on' }));
  await act(async () => [...dialog()!.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === 'Use a passkey')!.click());
  expect(c.beginPasskeyStepUp).toHaveBeenCalledWith({ action: 'ENABLE_EMAIL_CODES' });
  expect(c.switchOnEmailCodes).toHaveBeenCalledWith('g'.repeat(43));
  expect(body()).toContain(settings['settings.security.emailCodes.switchedOn']);
  expect(document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes')).toBe('on');
});

it('an account that cannot have emailed codes gets one quiet line and no button; a server that does not say shows nothing', async () => {
  await mount(client(methods({ emailCodes: 'not_offered' })));
  expect(body()).toContain(settings['settings.security.emailCodes.notOffered']);
  expect(button(settings['settings.security.emailCodes.switchOff'])).toBeUndefined();
  expect(button(settings['settings.security.emailCodes.switchOn'])).toBeUndefined();
  await act(async () => root.unmount());
  root = createRoot(document.getElementById('root')!);
  await mount(client(methods({ emailCodes: null })));
  expect(document.querySelector('#emailcodes')).toBeNull();
});
