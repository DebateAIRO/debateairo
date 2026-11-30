// @vitest-environment jsdom
// Right after a sign-in that did not use a passkey this device holds, the sign-in page offers "Add a passkey on this
// device" (no second check, inside the minutes after the sign-in). Whatever happens there, the person reaches the site
// exactly once, and the sign-in is announced to the other tabs exactly once.
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContractHttpError } from '@debateai/contract';
import auth from '../../apps/ui/messages/en/auth.json';
import { mount, unmount, click, input } from './task11-harness.js';
const announced = vi.hoisted(() => vi.fn());
vi.mock('@/components/support/sessionChange', async original => ({ ...await original<object>(), announceSessionChange: announced }));
import { LoginFlow } from '../../apps/ui/components/LoginFlow.js';

const TITLE = auth['auth.afterSignIn.title'];
const ADD = auth['auth.afterSignIn.add'];
const NOT_NOW = auth['auth.afterSignIn.notNow'];
const ADDED = 'This device now has a passkey. Next time choose “Log in with a passkey”.';
const grantToken = 'g'.repeat(43);
const grant = () => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { action: 'ADD_PASSKEY', token: grantToken, expires_at: new Date(Date.now() + 300000).toISOString() } });
const assertion = (attachment?: 'platform' | 'cross-platform') => ({ id: 'credential-id', rawId: 'AQI', type: 'public-key', response: { clientDataJSON: 'Aw', authenticatorData: 'BA', signature: 'BQ' }, clientExtensionResults: {}, ...(attachment ? { authenticatorAttachment: attachment } : {}) });
const passkeyOnly = ['passkey', 'recovery_code'] as const;

function setup({ methods = passkeyOnly as readonly string[], platform = true, attachment }: { methods?: readonly string[]; platform?: boolean | null; attachment?: 'platform' | 'cross-platform' } = {}) {
  const client = {
    beginLogin: vi.fn().mockResolvedValue({ status: 'mfa_required', challenge_token: 'b'.repeat(43), available_methods: methods }),
    completeLogin: vi.fn().mockResolvedValue({ status: 'authenticated' }),
    beginPasskeyLogin: vi.fn().mockResolvedValue({ challenge_handle: 'a'.repeat(43), options: {} }),
    completePasskeyLogin: vi.fn().mockResolvedValue({ status: 'authenticated' }),
    passkeyGrantAfterSignIn: vi.fn().mockResolvedValue(grant()),
    beginPasskeyEnrollment: vi.fn().mockResolvedValue({ challenge_handle: 'p'.repeat(43), options: { user: { id: 'dXNlcg' } } }),
    completePasskeyEnrollment: vi.fn().mockResolvedValue({ status: 'enrolled' })
  };
  const browser = {
    supportsConditional: vi.fn().mockResolvedValue(false),
    authenticate: vi.fn().mockResolvedValue(assertion(attachment)),
    register: vi.fn().mockResolvedValue({}),
    cancel: vi.fn(),
    // null: an older stand-in without the check at all.
    ...(platform === null ? {} : { supportsPlatformPasskey: vi.fn().mockResolvedValue(platform) })
  };
  return { client, browser, done: vi.fn() };
}
type Setup = ReturnType<typeof setup>;
async function open(s: Setup) {
  announced.mockClear();
  return mount(<LoginFlow client={s.client as any} browser={s.browser as any} onAuthenticated={s.done}/>);
}
async function emailAndPassword(host: HTMLElement) {
  await input(host, '[name=email]', 'person@example.com');
  await input(host, '[name=password]', 'password');
  await act(async () => host.querySelector('form')!.requestSubmit());
}
async function recoveryCode(host: HTMLElement) {
  await emailAndPassword(host);
  // A passkey-only account is asked for a recovery code at once; one with an authenticator app switches to it.
  if ([...host.querySelectorAll('button')].some(b => b.textContent === 'Use a recovery code')) await click(host, 'Use a recovery code');
  await input(host, '[name=code]', 'saved-code');
  await act(async () => host.querySelector('form')!.requestSubmit());
}
const heading = (host: HTMLElement) => host.querySelector('h1')?.textContent;
const alert = (host: HTMLElement) => host.querySelector('[role=alert]')?.textContent;
afterEach(() => { announced.mockClear(); });

it('after a recovery-code sign-in the offer shows instead of moving on, the sign-in announced once', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    expect(s.client.completeLogin).toHaveBeenCalledWith('b'.repeat(43), 'saved-code');
    expect(heading(host)).toBe(TITLE);
    expect(host.textContent).toContain(auth['auth.afterSignIn.lede']);
    expect(host.textContent).toContain(ADD);
    expect(host.textContent).toContain(NOT_NOW);
    expect(document.activeElement).toBe(host.querySelector('h1'));
    expect(s.done).not.toHaveBeenCalled();
    expect(announced).toHaveBeenCalledOnce();
    expect(host.querySelector('form')).toBeNull();
  } finally { await unmount(root, host); }
});

it('after a passkey from another device (a phone or a security key) the offer shows', async () => {
  const s = setup({ attachment: 'cross-platform' });
  const { host, root } = await open(s);
  try {
    await click(host, 'Log in with a passkey');
    expect(heading(host)).toBe(TITLE);
    expect(s.done).not.toHaveBeenCalled();
  } finally { await unmount(root, host); }
});

it('after a passkey this device holds, the person goes straight on', async () => {
  for (const attachment of ['platform', undefined] as const) {
    const s = setup({ attachment });
    const { host, root } = await open(s);
    try {
      await click(host, 'Log in with a passkey');
      expect(s.done).toHaveBeenCalledOnce();
      expect(host.textContent).not.toContain(ADD);
      expect(s.client.passkeyGrantAfterSignIn).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  }
});

it('after an authenticator code, only an account that already uses a passkey is offered one', async () => {
  const withPasskey = setup({ methods: ['passkey', 'totp', 'recovery_code'] });
  let { host, root } = await open(withPasskey);
  try {
    await emailAndPassword(host);
    await input(host, '[name=code]', '123456');
    expect(heading(host)).toBe(TITLE);
    expect(withPasskey.done).not.toHaveBeenCalled();
  } finally { await unmount(root, host); }
  const authenticatorOnly = setup({ methods: ['totp', 'recovery_code'] });
  ({ host, root } = await open(authenticatorOnly));
  try {
    await emailAndPassword(host);
    await input(host, '[name=code]', '123456');
    expect(authenticatorOnly.done).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain(ADD);
  } finally { await unmount(root, host); }
});

it('an account with an authenticator app alone is not offered a passkey after a recovery code either', async () => {
  const s = setup({ methods: ['totp', 'recovery_code'] });
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    expect(s.done).toHaveBeenCalledOnce();
    expect(host.textContent).not.toContain(ADD);
  } finally { await unmount(root, host); }
});

it('a device that cannot make a passkey of its own is offered nothing', async () => {
  for (const platform of [false, null]) {
    const s = setup({ platform });
    const { host, root } = await open(s);
    try {
      await recoveryCode(host);
      expect(s.done).toHaveBeenCalledOnce();
      expect(host.textContent).not.toContain(ADD);
    } finally { await unmount(root, host); }
  }
});

it('Not now goes on exactly once and asks the site for nothing', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    const notNow = [...host.querySelectorAll('button')].find(b => b.textContent === NOT_NOW)!;
    await act(async () => { notNow.click(); notNow.click(); });
    expect(s.done).toHaveBeenCalledOnce();
    expect(s.client.passkeyGrantAfterSignIn).not.toHaveBeenCalled();
    expect(announced).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('Add asks for the permission, makes the passkey with it from the same press, says so, and Continue goes on once', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    await click(host, ADD);
    expect(s.client.passkeyGrantAfterSignIn).toHaveBeenCalledOnce();
    expect(s.client.beginPasskeyEnrollment).toHaveBeenCalledWith({ step_up_grant: grantToken });
    // The address the person signed in with names the new passkey in the browser.
    expect(s.browser.register).toHaveBeenCalledWith({ user: { id: 'dXNlcg' } }, undefined, 'person@example.com');
    expect(s.client.completePasskeyEnrollment).toHaveBeenCalledWith({ challenge_handle: 'p'.repeat(43), credential: {} });
    expect(host.textContent).toContain(ADDED);
    expect(alert(host)).toBeUndefined();
    expect(s.done).not.toHaveBeenCalled();
    const next = [...host.querySelectorAll('button')].find(b => b.textContent === 'Continue')!;
    await act(async () => { next.click(); next.click(); });
    expect(s.done).toHaveBeenCalledOnce();
    expect(announced).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('a refused permission says the time ran out and where to add one, and Continue goes on once', async () => {
  const s = setup();
  s.client.passkeyGrantAfterSignIn.mockRejectedValue(new ContractHttpError('UNAUTHORIZED', 401, 'refused', 'AUTH_CREDENTIALS_INVALID'));
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    await click(host, ADD);
    expect(alert(host)).toBe(auth['auth.afterSignIn.timeOver']);
    expect(alert(host)).toContain('Settings → Security');
    expect(s.client.beginPasskeyEnrollment).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain(ADD);
    await click(host, 'Continue');
    expect(s.done).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it.each([
  ['too many tries', (s: Setup) => s.client.passkeyGrantAfterSignIn.mockRejectedValue(new ContractHttpError('TOO_MANY_REQUESTS', 429, 'limited', 'MFA_RATE_LIMITED'))],
  ['a network failure', (s: Setup) => s.client.passkeyGrantAfterSignIn.mockRejectedValue(new Error('offline'))],
  ['a refused passkey', (s: Setup) => s.client.completePasskeyEnrollment.mockRejectedValue(new ContractHttpError('UNAUTHORIZED', 401, 'refused', 'AUTH_CREDENTIALS_INVALID'))],
  ['a grant for something else', (s: Setup) => s.client.passkeyGrantAfterSignIn.mockResolvedValue({ ...grant(), step_up_grant: { ...grant().step_up_grant, action: 'ADD_TOTP' } })]
] as const)('%s says a passkey could not be added, and Continue goes on once', async (_name, fail) => {
  const s = setup();
  fail(s);
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    await click(host, ADD);
    expect(alert(host)).toBe(auth['auth.afterSignIn.failed']);
    await click(host, 'Continue');
    expect(s.done).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('a closed browser prompt leaves the offer up: try again, or Not now goes on once', async () => {
  const s = setup();
  s.browser.register.mockRejectedValueOnce(new DOMException('closed', 'NotAllowedError'));
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    await click(host, ADD);
    expect(alert(host)).toBe('No passkey was added. You can try again, or choose “Not now” to carry on.');
    expect(s.client.completePasskeyEnrollment).not.toHaveBeenCalled();
    await click(host, ADD);
    expect(s.client.passkeyGrantAfterSignIn).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain(ADDED);
    await click(host, 'Continue');
    expect(s.done).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
  const again = setup();
  again.browser.register.mockRejectedValue(new DOMException('closed', 'NotAllowedError'));
  const second = await open(again);
  try {
    await recoveryCode(second.host);
    await click(second.host, ADD);
    await click(second.host, NOT_NOW);
    expect(again.done).toHaveBeenCalledOnce();
  } finally { await unmount(second.root, second.host); }
});

it('Not now while the browser prompt is open drops the prompt and goes on once', async () => {
  const s = setup();
  s.browser.register.mockReturnValue(new Promise(() => {}));
  const { host, root } = await open(s);
  try {
    await recoveryCode(host);
    await click(host, ADD);
    expect(s.browser.register).toHaveBeenCalledOnce();
    s.browser.cancel.mockClear();
    await click(host, NOT_NOW);
    expect(s.browser.cancel).toHaveBeenCalled();
    expect(s.done).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('the two-step screen says how to use a passkey kept on a phone, under the passkey choice', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    const hint = host.querySelector('#login-passkey-phone');
    expect(hint?.textContent).toBe(auth['auth.passkey.phoneHint']);
    const choice = [...host.querySelectorAll('button')].find(b => b.textContent === 'Log in with a passkey')!;
    expect(choice.getAttribute('aria-describedby')).toBe('login-passkey-phone');
  } finally { await unmount(root, host); }
});
