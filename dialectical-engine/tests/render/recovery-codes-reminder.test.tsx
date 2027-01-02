// @vitest-environment jsdom
// Right after a sign-in, an account with no unused recovery code is reminded once, on the sign-in page: why codes
// matter, "Make recovery codes" (the same step Settings uses) and "Not now". An account that has codes never sees it,
// a sign-in that offers "Add a passkey on this device" shows that card alone, and nothing is asked before signing in.
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import auth from '../../apps/ui/messages/en/auth.json';
import { mount, unmount, click, input } from './task11-harness.js';
vi.mock('@/components/support/sessionChange', async original => ({ ...await original<object>(), announceSessionChange: vi.fn() }));
import { LoginFlow } from '../../apps/ui/components/LoginFlow.js';
import { SocialCompleteFlow } from '../../apps/ui/components/auth/SocialCompleteFlow.js';
import { hasNoRecoveryCodes } from '../../apps/ui/lib/lockoutRisk.js';

const TITLE = 'You have no recovery codes';
const WHY = 'If you lose your phone or your passkey, a recovery code gets you back in straight away. Without one you have to ask our team for help, and that takes at least three days.';
const WHY_EMAIL = 'If you lose your phone or passkey and cannot open your email, a recovery code gets you back in straight away. Without one you have to ask our team for help, and that takes at least three days.';
const MAKE = 'Make recovery codes';
const NOT_NOW = 'Not now';
const row = (type: 'passkey' | 'totp') => ({ factor_id: type === 'passkey' ? '11111111-1111-4111-8111-111111111111' : '22222222-2222-4222-8222-222222222222', type, label: null, created_at: '2026-10-01T10:00:00Z', last_used_at: null, removable: false });
type Account = Partial<{ codes: number; passkey: boolean; emailCodes: 'on' | 'off' | 'not_offered' }>;
const account = ({ codes = 0, passkey = false, emailCodes }: Account = {}) => ({
  methods: [...(passkey ? [row('passkey')] : []), row('totp')], recovery_codes_remaining: codes,
  available_step_up_methods: ['password_totp'], step_up_providers: [], ...(emailCodes ? { email_codes: emailCodes } : {})
});
const proof = (action: string) => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { token: 'g'.repeat(43), action, expires_at: new Date(Date.now() + 300000).toISOString() } });

function setup(over: Account & { platform?: boolean; methods?: readonly string[] } = {}) {
  const client = {
    beginLogin: vi.fn().mockResolvedValue({ status: 'mfa_required', challenge_token: 'b'.repeat(43), available_methods: over.methods ?? ['totp', 'recovery_code'] }),
    completeLogin: vi.fn().mockResolvedValue({ status: 'authenticated' }),
    authMethods: vi.fn().mockResolvedValue(account(over)),
    stepUp: vi.fn(async (_password: string, _code: string, authorization: { action: string }) => proof(authorization.action)),
    regenerateRecoveryCodes: vi.fn().mockResolvedValue({ codes: Array.from({ length: 10 }, (_, i) => `CODE-${i}-XXXX-XXXX`) }),
    passkeyGrantAfterSignIn: vi.fn(), beginPasskeyEnrollment: vi.fn(), completePasskeyEnrollment: vi.fn()
  };
  // A device that cannot hold a passkey is offered none after signing in, so the reminder is the only card.
  const browser = { supportsConditional: vi.fn().mockResolvedValue(false), authenticate: vi.fn(), register: vi.fn(), cancel: vi.fn(), supportsPlatformPasskey: vi.fn().mockResolvedValue(over.platform ?? false) };
  return { client, browser, done: vi.fn() };
}
type Setup = ReturnType<typeof setup>;
const open = (s: Setup) => mount(<LoginFlow client={s.client as never} browser={s.browser as never} onAuthenticated={s.done}/>);
async function signIn(host: HTMLElement, code = '123456') {
  await input(host, '[name=email]', 'person@example.com');
  await input(host, '[name=password]', 'password');
  await act(async () => host.querySelector('form')!.requestSubmit());
  if (code !== '123456' && [...host.querySelectorAll('button')].some(b => b.textContent === 'Use a recovery code')) await click(host, 'Use a recovery code');
  await input(host, '[name=code]', code);
  // Six digits from an authenticator app send themselves; a recovery code is sent with the form.
  if (code !== '123456') await act(async () => host.querySelector('form')!.requestSubmit());
}
const heading = (host: HTMLElement) => host.querySelector('h1')?.textContent;
const button = (host: HTMLElement, text: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.trim() === text);
afterEach(() => { vi.useRealTimers(); window.history.replaceState(null, '', '/'); });

describe('the rule', () => {
  it('holds only for an account with no unused recovery code', () => {
    expect(hasNoRecoveryCodes({ recovery_codes_remaining: 0 })).toBe(true);
    for (const left of [1, 9, 10]) expect(hasNoRecoveryCodes({ recovery_codes_remaining: left })).toBe(false);
  });
});

describe('the reminder after a sign-in', () => {
  it('shows for an account with no recovery codes, and the site waits for an answer', async () => {
    const s = setup();
    const { host, root } = await open(s);
    try {
      await signIn(host);
      expect(heading(host)).toBe(TITLE);
      expect(host.textContent).toContain(WHY);
      expect(button(host, MAKE)).toBeDefined();
      expect(button(host, NOT_NOW)).toBeDefined();
      // One button, as the card promises: no second offer beside the codes.
      expect(button(host, auth['auth.lockout.addPasskey'])).toBeUndefined();
      expect(document.activeElement).toBe(host.querySelector('h1'));
      expect(host.querySelector('form')).toBeNull();
      expect(s.done).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  });
  it.each([1, 10])('does not show for an account with %i unused codes, which goes straight on', async codes => {
    const s = setup({ codes });
    const { host, root } = await open(s);
    try {
      await signIn(host);
      expect(host.textContent).not.toContain(TITLE);
      expect(host.textContent).not.toContain(MAKE);
      expect(s.done).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
  it('shows for an account with a passkey and an authenticator app too: both may be on the one lost phone', async () => {
    const s = setup({ passkey: true });
    const { host, root } = await open(s);
    try {
      await signIn(host);
      expect(heading(host)).toBe(TITLE);
      expect(s.done).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  });
  it('says the sentence that is true for an account that can also sign in with an emailed code', async () => {
    const s = setup({ emailCodes: 'on' });
    const { host, root } = await open(s);
    try {
      await signIn(host);
      expect(host.textContent).toContain(WHY_EMAIL);
      expect(host.textContent).not.toContain(WHY);
    } finally { await unmount(root, host); }
  });
  it('"Not now" goes on to the site once and changes nothing', async () => {
    const s = setup();
    const { host, root } = await open(s);
    try {
      await signIn(host);
      await click(host, NOT_NOW);
      expect(s.done).toHaveBeenCalledOnce();
      expect(s.client.stepUp).not.toHaveBeenCalled();
      expect(s.client.regenerateRecoveryCodes).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  });
  it('"Make recovery codes" asks to confirm it is you, shows the ten codes, and Continue goes on once', async () => {
    const s = setup();
    const { host, root } = await open(s);
    try {
      await signIn(host);
      await click(host, MAKE);
      expect(s.client.regenerateRecoveryCodes).not.toHaveBeenCalled();
      await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => /^Password/u.test(b.textContent ?? ''))!.click());
      await input(host, 'input[type=password]', 'long password');
      await input(host, 'input[autocomplete=one-time-code]', '123456');
      expect(s.client.stepUp).toHaveBeenCalledWith('long password', '123456', { action: 'REGENERATE_RECOVERY_CODES' });
      expect(s.client.regenerateRecoveryCodes).toHaveBeenCalledWith('g'.repeat(43));
      expect(host.querySelectorAll('.authRecoveryCode li')).toHaveLength(10);
      expect(s.done).not.toHaveBeenCalled();
      await click(host, 'Continue');
      expect(s.done).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
  it('is skipped at a sign-in that offers a passkey on this device: one card per sign-in', async () => {
    const s = setup({ platform: true, methods: ['passkey', 'totp', 'recovery_code'], passkey: true });
    const { host, root } = await open(s);
    try {
      await signIn(host, 'saved-code');
      expect(heading(host)).toBe(auth['auth.afterSignIn.title']);
      await click(host, NOT_NOW);
      expect(host.textContent).not.toContain(TITLE);
      expect(s.client.authMethods).not.toHaveBeenCalled();
      expect(s.done).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
  it('never holds the person back when the account cannot be read', async () => {
    const s = setup();
    s.client.authMethods.mockRejectedValue(new Error('PRIVATE'));
    const { host, root } = await open(s);
    try {
      await signIn(host);
      expect(host.textContent).not.toContain(TITLE);
      expect(s.done).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
  it('goes on after five seconds when the account check does not answer', async () => {
    const s = setup();
    s.client.authMethods.mockReturnValue(new Promise(() => { }));
    // The test holds the clock, so the five seconds pass when it says so.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { host, root } = await open(s);
    try {
      await signIn(host);
      // The screen that signed the person in stays up, its controls off, while the account is checked: another title
      // there was on screen for a moment before every sign-in that needs no card.
      expect(heading(host)).toBe(auth['auth.login.twoStepVerification']);
      expect([...host.querySelectorAll<HTMLInputElement | HTMLButtonElement>('form input, form button')].every(control => control.disabled)).toBe(true);
      expect(host.textContent).toContain(auth['auth.lockout.checking']);
      expect(s.done).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(4999); });
      expect(s.done).not.toHaveBeenCalled();
      await act(async () => { vi.advanceTimersByTime(1); });
      expect(s.done).toHaveBeenCalledOnce();
      expect(host.textContent).not.toContain(TITLE);
    } finally { await unmount(root, host); }
  });
  it('asks nothing about any account before the sign-in is complete', async () => {
    const s = setup();
    const { host, root } = await open(s);
    try {
      expect(s.client.authMethods).not.toHaveBeenCalled();
      await input(host, '[name=email]', 'person@example.com');
      await input(host, '[name=password]', 'password');
      await act(async () => host.querySelector('form')!.requestSubmit());
      // Email and password are right, the second step is still to do: nobody is signed in yet.
      expect(s.client.authMethods).not.toHaveBeenCalled();
      expect(host.textContent).not.toContain(TITLE);
    } finally { await unmount(root, host); }
  });
});

describe('the reminder after a sign-in that began with Google', () => {
  // The second step of such a sign-in is done on its own page; the same card follows it.
  async function googleSignIn(codes: number) {
    window.history.replaceState(null, '', '/social/complete#kind=login&token=' + 'a'.repeat(43));
    const done = vi.fn();
    const client = {
      socialLoginStatus: vi.fn().mockResolvedValue({ expires_at: new Date(Date.now() + 300000).toISOString(), available_methods: ['totp', 'recovery_code'] }),
      completeLogin: vi.fn().mockResolvedValue({ status: 'authenticated' }),
      authMethods: vi.fn().mockResolvedValue(account({ codes }))
    };
    const mounted = await mount(<SocialCompleteFlow client={client as never} onAuthenticated={done}/>);
    await input(mounted.host, '[name=code]', '123456');
    return { ...mounted, done };
  }
  it('shows for an account with no recovery codes, and "Not now" goes on once', async () => {
    const { host, root, done } = await googleSignIn(0);
    try {
      expect(heading(host)).toBe(TITLE);
      expect(host.textContent).toContain(WHY);
      expect(done).not.toHaveBeenCalled();
      await click(host, NOT_NOW);
      expect(done).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
  it('does not show for an account that has codes', async () => {
    const { host, root, done } = await googleSignIn(7);
    try {
      expect(host.textContent).not.toContain(TITLE);
      expect(done).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
});
