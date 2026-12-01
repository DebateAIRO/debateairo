// @vitest-environment jsdom
// After email and password, an account may finish signing in with a 6-digit code we email ("Email me a code"), the last
// of the ways and only when the site offers it. The code step says where the code went (the address typed), how long it
// works, sends six digits at once, lets the person ask for a new code once its wait is over, and says plainly what went
// wrong. After such a sign-in a device that can make a passkey is offered one, with the honest sentence about its wait.
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { ContractHttpError } from '@debateai/contract';
import auth from '../../apps/ui/messages/en/auth.json';
import { mount, unmount, click, input } from './task11-harness.js';
const announced = vi.hoisted(() => vi.fn());
vi.mock('@/components/support/sessionChange', async original => ({ ...await original<object>(), announceSessionChange: announced }));
import { LoginFlow } from '../../apps/ui/components/LoginFlow.js';

const CHOICE = auth['auth.emailCode.choice'];
const TOKEN = 'b'.repeat(43);
const grantToken = 'g'.repeat(43);
const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const sent = (resendAfter: string | null = minutes(1)) => ({ status: 'code_sent', expires_at: minutes(10), resend_after: resendAfter });
const grant = () => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { action: 'ADD_PASSKEY', token: grantToken, expires_at: minutes(5) } });

function setup({ methods = ['passkey', 'totp', 'recovery_code', 'email_code'] as readonly string[], platform = false } = {}) {
  const client = {
    beginLogin: vi.fn().mockResolvedValue({ status: 'mfa_required', challenge_token: TOKEN, available_methods: methods }),
    completeLogin: vi.fn().mockResolvedValue({ status: 'authenticated' }),
    beginPasskeyLogin: vi.fn().mockResolvedValue({ challenge_handle: 'a'.repeat(43), options: {} }),
    completePasskeyLogin: vi.fn().mockResolvedValue({ status: 'authenticated' }),
    sendEmailSignInCode: vi.fn().mockResolvedValue(sent()),
    completeEmailSignInCode: vi.fn().mockResolvedValue({ status: 'authenticated' }),
    passkeyGrantAfterSignIn: vi.fn().mockResolvedValue(grant()),
    beginPasskeyEnrollment: vi.fn().mockResolvedValue({ challenge_handle: 'p'.repeat(43), options: { user: { id: 'dXNlcg' } } }),
    completePasskeyEnrollment: vi.fn().mockResolvedValue({ status: 'enrolled' }),
    authMethods: vi.fn().mockResolvedValue({ methods: [
      { factor_id: '11111111-1111-4111-8111-111111111111', type: 'passkey', label: null, created_at: '2026-10-01T10:00:00.000Z', last_used_at: null, removable: true, trusted_from: null },
      { factor_id: '22222222-2222-4222-8222-222222222222', type: 'passkey', label: null, created_at: '2026-12-01T10:00:00.000Z', last_used_at: null, removable: true, trusted_from: '2026-12-08T10:00:00.000Z' }
    ], recovery_codes_remaining: 8, available_step_up_methods: ['passkey'], step_up_providers: [] })
  };
  const browser = {
    supportsConditional: vi.fn().mockResolvedValue(false),
    authenticate: vi.fn().mockResolvedValue({ id: 'credential-id', rawId: 'AQI', type: 'public-key', response: { clientDataJSON: 'Aw', authenticatorData: 'BA', signature: 'BQ' }, clientExtensionResults: {} }),
    register: vi.fn().mockResolvedValue({}),
    cancel: vi.fn(),
    supportsPlatformPasskey: vi.fn().mockResolvedValue(platform)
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
const buttons = (host: HTMLElement) => [...host.querySelectorAll<HTMLButtonElement>('button')];
const button = (host: HTMLElement, text: string) => buttons(host).find(b => b.textContent === text);
const heading = (host: HTMLElement) => host.querySelector('h1')?.textContent;
const alert = (host: HTMLElement) => host.querySelector('[role=alert]')?.textContent;
const codeField = (host: HTMLElement) => host.querySelector<HTMLInputElement>('[name=email-code]');
async function openEmailCode(host: HTMLElement) {
  await emailAndPassword(host);
  await click(host, CHOICE);
}
afterEach(() => { announced.mockClear(); vi.useRealTimers(); });

it('"Email me a code" is offered only when the site offers it, as the last of the ways', async () => {
  const without = setup({ methods: ['passkey', 'totp', 'recovery_code'] });
  let { host, root } = await open(without);
  try {
    await emailAndPassword(host);
    expect(host.textContent).not.toContain(CHOICE);
  } finally { await unmount(root, host); }
  const offered = setup();
  ({ host, root } = await open(offered));
  try {
    await emailAndPassword(host);
    const text = host.textContent!;
    expect(text).toContain(CHOICE);
    // After the passkey and after the code field.
    expect(text.indexOf(CHOICE)).toBeGreaterThan(text.indexOf('Log in with a passkey'));
    expect(text.indexOf(CHOICE)).toBeGreaterThan(text.indexOf(auth['auth.login.authenticationCodeLabel']));
    expect(offered.client.sendEmailSignInCode).not.toHaveBeenCalled();
  } finally { await unmount(root, host); }
});

it('an account whose only ways are a passkey and an emailed code shows both and no empty code form', async () => {
  const s = setup({ methods: ['passkey', 'email_code'] });
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    expect(host.querySelector('[name=code]')).toBeNull();
    expect(host.querySelector('form')).toBeNull();
    expect(host.textContent).toContain('Log in with a passkey');
    expect(host.textContent).toContain(CHOICE);
  } finally { await unmount(root, host); }
});

it('sends a code, says where it went and for how long, and six digits sign in, once', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    expect(s.client.sendEmailSignInCode).toHaveBeenCalledWith(TOKEN);
    expect(heading(host)).toBe(auth['auth.emailCode.title']);
    expect(host.textContent).toContain('We sent a 6-digit code to person@example.com. It works for 10 minutes, and only in this browser.');
    const field = codeField(host)!;
    expect(field.getAttribute('autocomplete')).toBe('one-time-code');
    expect(document.activeElement).toBe(field);
    await input(host, '[name=email-code]', '123 45');
    expect(s.client.completeEmailSignInCode).not.toHaveBeenCalled();
    await input(host, '[name=email-code]', '123 456');
    expect(s.client.completeEmailSignInCode).toHaveBeenCalledOnce();
    expect(s.client.completeEmailSignInCode).toHaveBeenCalledWith(TOKEN, '123456');
    expect(s.done).toHaveBeenCalledOnce();
    expect(announced).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('a wrong code says so, empties the field and puts focus back; typing again tries again', async () => {
  const s = setup();
  s.client.completeEmailSignInCode.mockRejectedValueOnce(new ContractHttpError('UNAUTHORIZED', 401, 'refused', 'AUTH_CREDENTIALS_INVALID'));
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    await input(host, '[name=email-code]', '111111');
    expect(alert(host)).toBe(auth['auth.emailCode.wrong']);
    expect(codeField(host)!.value).toBe('');
    expect(document.activeElement).toBe(codeField(host));
    expect(s.done).not.toHaveBeenCalled();
    expect(announced).not.toHaveBeenCalled();
    await input(host, '[name=email-code]', '111111');
    expect(s.client.completeEmailSignInCode).toHaveBeenCalledTimes(2);
    expect(s.done).toHaveBeenCalledOnce();
    expect(announced).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('too many tries says to ask for a new code; too many codes says to wait', async () => {
  const s = setup();
  s.client.completeEmailSignInCode.mockRejectedValue(new ContractHttpError('TOO_MANY_REQUESTS', 429, 'limited', 'MFA_RATE_LIMITED'));
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    await input(host, '[name=email-code]', '222222');
    expect(alert(host)).toBe(auth['auth.emailCode.tooManyTries']);
    expect(codeField(host)!.value).toBe('');
  } finally { await unmount(root, host); }
  const limited = setup();
  limited.client.sendEmailSignInCode.mockRejectedValue(new ContractHttpError('TOO_MANY_REQUESTS', 429, 'limited', 'MFA_RATE_LIMITED'));
  const second = await open(limited);
  try {
    await openEmailCode(second.host);
    expect(alert(second.host)).toBe(auth['auth.emailCode.tooManyCodes']);
    // Still on the two-step screen, where the other ways are.
    expect(heading(second.host)).toBe(auth['auth.login.twoStepVerification']);
  } finally { await unmount(second.root, second.host); }
});

it('"Send a new code" waits for its time, with one line saying how long, then sends a new code', async () => {
  const s = setup();
  s.client.sendEmailSignInCode.mockResolvedValueOnce(sent(new Date(Date.now() + 300).toISOString()));
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    const resend = button(host, auth['auth.emailCode.resend'])!;
    expect(resend.disabled).toBe(true);
    expect(host.textContent).toContain(auth['auth.emailCode.resendWaitMinute']);
    const wait = host.querySelector(`#${resend.getAttribute('aria-describedby')}`);
    expect(wait?.textContent).toBe(auth['auth.emailCode.resendWaitMinute']);
    // Not a live region: the wait is not announced again and again.
    expect(wait?.closest('[aria-live]')).toBeNull();
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(button(host, auth['auth.emailCode.resend'])!.disabled).toBe(false);
    expect(host.textContent).not.toContain(auth['auth.emailCode.resendWaitMinute']);
    await click(host, auth['auth.emailCode.resend']);
    expect(s.client.sendEmailSignInCode).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(codeField(host));
  } finally { await unmount(root, host); }
});

it('"Send a new code" is not drawn when no more codes may be sent', async () => {
  const s = setup();
  s.client.sendEmailSignInCode.mockResolvedValue(sent(null));
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    expect(button(host, auth['auth.emailCode.resend'])).toBeUndefined();
    expect(codeField(host)).not.toBeNull();
  } finally { await unmount(root, host); }
});

it('Back returns to the two-step screen, and the choice reopens the same code without sending another', async () => {
  const s = setup();
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    await click(host, auth['auth.emailCode.back']);
    expect(heading(host)).toBe(auth['auth.login.twoStepVerification']);
    expect(host.querySelector('[name=code]')).not.toBeNull();
    await click(host, CHOICE);
    expect(heading(host)).toBe(auth['auth.emailCode.title']);
    expect(s.client.sendEmailSignInCode).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('a sign-in that has ended says to start again, and Start again shows the email and password form', async () => {
  const s = setup();
  s.client.sendEmailSignInCode.mockRejectedValue(new ContractHttpError('UNAUTHORIZED', 401, 'refused', 'AUTH_CREDENTIALS_INVALID'));
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    expect(alert(host)).toBe(auth['auth.emailCode.ended']);
    const again = button(host, auth['auth.emailCode.startAgain'])!;
    expect(document.activeElement).toBe(again);
    await click(host, auth['auth.emailCode.startAgain']);
    expect(host.querySelector('[name=password]')).not.toBeNull();
    expect(alert(host)).toBeUndefined();
  } finally { await unmount(root, host); }
  // A refused code after the code's time is the same ended sign-in, not a wrong code.
  const late = setup();
  late.client.sendEmailSignInCode.mockResolvedValue({ status: 'code_sent', expires_at: new Date(Date.now() + 200).toISOString(), resend_after: null });
  late.client.completeEmailSignInCode.mockImplementation(() => new Promise((_resolve, reject) => setTimeout(() => reject(new ContractHttpError('UNAUTHORIZED', 401, 'refused', 'AUTH_CREDENTIALS_INVALID')), 300)));
  const second = await open(late);
  try {
    await openEmailCode(second.host);
    await input(second.host, '[name=email-code]', '333333');
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 400)); });
    expect(alert(second.host)).toBe(auth['auth.emailCode.ended']);
  } finally { await unmount(second.root, second.host); }
});

it('a passkey prompt that ends without a passkey points to "Email me a code" when it is offered', async () => {
  const s = setup();
  s.browser.authenticate.mockRejectedValue(new DOMException('closed', 'NotAllowedError'));
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    await click(host, 'Log in with a passkey');
    expect(alert(host)).toBe(auth['auth.passkey.notOnThisDeviceEmail'].replace('{action}', CHOICE));
  } finally { await unmount(root, host); }
  const without = setup({ methods: ['passkey', 'recovery_code'] });
  without.browser.authenticate.mockRejectedValue(new DOMException('closed', 'NotAllowedError'));
  const second = await open(without);
  try {
    await emailAndPassword(second.host);
    await click(second.host, 'Log in with a passkey');
    expect(alert(second.host)).toBe(auth['auth.passkey.notOnThisDevice']);
  } finally { await unmount(second.root, second.host); }
});

it('after an emailed-code sign-in a device that can make a passkey is offered one, with the 7-day sentence', async () => {
  const s = setup({ platform: true });
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    await input(host, '[name=email-code]', '444444');
    expect(heading(host)).toBe(auth['auth.afterSignIn.title']);
    expect(host.textContent).toContain(auth['auth.afterSignIn.lede']);
    expect(host.textContent).toContain(auth['auth.afterSignIn.ledeWaits']);
    expect(s.done).not.toHaveBeenCalled();
    expect(announced).toHaveBeenCalledOnce();
    await click(host, auth['auth.afterSignIn.add']);
    // The address typed names the passkey; the line after says from when it confirms account changes.
    expect(s.browser.register).toHaveBeenCalledWith({ user: { id: 'dXNlcg' } }, undefined, 'person@example.com');
    expect(s.client.authMethods).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('It can confirm account changes, like changing your email, from 8 December 2026.');
    expect(host.textContent).toContain('Pressing “It was me” on a device where you were already signed in ends the wait.');
    await click(host, 'Continue');
    expect(s.done).toHaveBeenCalledOnce();
    expect(announced).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('without the date, the line after the add says "after 7 days"', async () => {
  const s = setup({ platform: true });
  s.client.authMethods.mockRejectedValue(new Error('offline'));
  const { host, root } = await open(s);
  try {
    await openEmailCode(host);
    await input(host, '[name=email-code]', '555555');
    await click(host, auth['auth.afterSignIn.add']);
    expect(host.textContent).toContain('It can confirm account changes, like changing your email, after 7 days.');
  } finally { await unmount(root, host); }
});

it('a sign-in with an authenticator code says nothing about a wait, and a device without passkeys goes straight on after an emailed code', async () => {
  const s = setup({ platform: true });
  const { host, root } = await open(s);
  try {
    await emailAndPassword(host);
    await input(host, '[name=code]', '123456');
    expect(heading(host)).toBe(auth['auth.afterSignIn.title']);
    expect(host.textContent).not.toContain(auth['auth.afterSignIn.ledeWaits']);
  } finally { await unmount(root, host); }
  const plain = setup({ platform: false });
  const second = await open(plain);
  try {
    await openEmailCode(second.host);
    await input(second.host, '[name=email-code]', '666666');
    expect(plain.done).toHaveBeenCalledOnce();
    expect(announced).toHaveBeenCalledOnce();
  } finally { await unmount(second.root, second.host); }
});
