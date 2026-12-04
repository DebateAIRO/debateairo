// @vitest-environment jsdom
// Remember this device (0208). On the second step after a password, "Remember this device for 30 days" sits above the code
// it applies to (both codes send on their sixth digit), unticked, with why not to tick it on a shared computer. It is sent
// with an authenticator or emailed code only when ticked, and never with a recovery code. On a remembered browser the
// password alone signs in: no second step, and no passkey offer. Settings → Active sessions shows how many browsers are
// remembered and forgets them all.
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import auth from '../../apps/ui/messages/en/auth.json';
import settings from '../../apps/ui/messages/en/settings.json';
import { mount, unmount, click, input } from './task11-harness.js';
const announced = vi.hoisted(() => vi.fn());
vi.mock('@/components/support/sessionChange', async original => ({ ...await original<object>(), announceSessionChange: announced }));
import { LoginFlow } from '../../apps/ui/components/LoginFlow.js';
import { SessionControls } from '../../apps/ui/components/SessionControls.js';

const REMEMBER = auth['auth.login.rememberDevice'];
const TOKEN = 'b'.repeat(43);
const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const authenticated = { status: 'authenticated', csrf_token: 'c'.repeat(43), session: { asker_id: 'owner:x', session_id: '33333333-3333-4333-8333-333333333333', caller_scope: 'ASKER', ownership_provenance: 'server_session', provisional_identity_model: false } };

function setup(first: unknown = { status: 'mfa_required', challenge_token: TOKEN, available_methods: ['totp', 'recovery_code', 'email_code'] }) {
  const client = {
    beginLogin: vi.fn().mockResolvedValue(first),
    completeLogin: vi.fn().mockResolvedValue(authenticated),
    sendEmailSignInCode: vi.fn().mockResolvedValue({ status: 'code_sent', expires_at: minutes(10), resend_after: minutes(1) }),
    completeEmailSignInCode: vi.fn().mockResolvedValue(authenticated),
    passkeyGrantAfterSignIn: vi.fn(),
    beginPasskeyEnrollment: vi.fn(),
    completePasskeyEnrollment: vi.fn()
  };
  const browser = {
    supportsConditional: vi.fn().mockResolvedValue(false), authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn(),
    // A device that could make a passkey: a remembered browser is still not offered one at every password.
    supportsPlatformPasskey: vi.fn().mockResolvedValue(true)
  };
  return { client, browser, done: vi.fn() };
}
type Setup = ReturnType<typeof setup>;
const open = (s: Setup) => mount(<LoginFlow client={s.client as any} browser={s.browser as any} onAuthenticated={s.done}/>);
async function emailAndPassword(host: HTMLElement) {
  await input(host, '[name=email]', 'person@example.com');
  await input(host, '[name=password]', 'password');
  await act(async () => host.querySelector('form')!.requestSubmit());
}
const tick = (host: HTMLElement) => act(async () => host.querySelector<HTMLInputElement>('[name=remember_device]')!.click());
const box = (host: HTMLElement) => host.querySelector<HTMLInputElement>('[name=remember_device]');
afterEach(() => { announced.mockClear(); });

it('shows the tick unticked above the authenticator code, says why not on a shared computer, and sends nothing extra when left alone', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    const remember = box(host)!;
    expect(remember.checked).toBe(false);
    expect(remember.closest('label')!.textContent).toContain(REMEMBER);
    expect(host.querySelector(`#${remember.getAttribute('aria-describedby')}`)!.textContent).toBe(auth['auth.login.rememberDeviceHint']);
    // Above the code field: both send on their sixth digit, so the tick must come first.
    expect(remember.compareDocumentPosition(host.querySelector('[name=code]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await input(host, '[name=code]', '123456');
    expect(s.client.completeLogin).toHaveBeenCalledWith(TOKEN, '123456');
    expect(s.done).toHaveBeenCalledTimes(1);
  } finally { await unmount(root, host); }
});

it('sends remember with the authenticator code when ticked, and never offers it with a recovery code', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    await tick(host);
    expect(box(host)!.checked).toBe(true);
    await click(host, auth['auth.login.useRecoveryCode']);
    expect(box(host)).toBeNull();
    await click(host, auth['auth.login.useAuthenticatorCode']);
    expect(box(host)!.checked).toBe(true);
    await input(host, '[name=code]', '654321');
    expect(s.client.completeLogin).toHaveBeenCalledWith(TOKEN, '654321', true);
  } finally { await unmount(root, host); }
});

it('sends remember with the emailed code when ticked on its step', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    await click(host, auth['auth.emailCode.choice']);
    expect(box(host)!.checked).toBe(false);
    await tick(host);
    await input(host, '[name=email-code]', '246810');
    expect(s.client.completeEmailSignInCode).toHaveBeenCalledWith(TOKEN, '246810', true);
  } finally { await unmount(root, host); }
});

it('on a remembered browser the password alone signs in: no second step and no passkey offer', async () => {
  const s = setup(authenticated);
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    expect(s.done).toHaveBeenCalledTimes(1);
    expect(announced).toHaveBeenCalled();
    expect(host.querySelector('[name=code]')).toBeNull();
    expect(s.client.passkeyGrantAfterSignIn).not.toHaveBeenCalled();
    expect(s.client.completeLogin).not.toHaveBeenCalled();
  } finally { await unmount(root, host); }
});

function sessionsClient(remembered: number) {
  return {
    listSessions: vi.fn().mockResolvedValue({ sessions: [] }),
    logout: vi.fn(), revokeSession: vi.fn(), revokeAllSessions: vi.fn(),
    readRememberedDevices: vi.fn().mockResolvedValue({ remembered }),
    forgetRememberedDevices: vi.fn().mockResolvedValue({ forgotten: remembered })
  };
}

it('Settings shows how many browsers are remembered and forgets them all; nothing is shown when there are none', async () => {
  const none = sessionsClient(0);
  let { host, root } = await mount(<SessionControls client={none as any}/>);
  try {
    expect(host.querySelector('[data-remembered-devices]')).toBeNull();
    expect(host.textContent).not.toContain(settings['settings.sessions.forgetRemembered']);
  } finally { await unmount(root, host); }
  const two = sessionsClient(2);
  ({ host, root } = await mount(<SessionControls client={two as any}/>));
  try {
    expect(host.querySelector('[data-remembered-devices]')!.textContent).toContain(settings['settings.sessions.remembered'].replace('{count}', '2'));
    await click(host, settings['settings.sessions.forgetRemembered']);
    expect(two.forgetRememberedDevices).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[data-remembered-devices]')).toBeNull();
    expect(host.querySelector('[role=status]')!.textContent).toBe(settings['settings.sessions.rememberedForgotten']);
  } finally { await unmount(root, host); }
});
