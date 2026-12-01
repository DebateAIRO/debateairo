// @vitest-environment jsdom
// "Confirm it is you" with a code we email: offered only for the everyday actions (publish, delete a private debate,
// export the data) and only while the account has emailed codes on. Its grant reaches the page exactly as a passkey's
// does. A passkey that is still new and refused for a serious action says from when it can confirm it, not "cancelled".
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ContractHttpError } from '@debateai/contract';
import { SecurityConfirmation } from '../../apps/ui/components/auth/SecurityConfirmation.js';
import { DataExportCard } from '../../apps/ui/components/DataExportCard.js';
import auth from '../../apps/ui/messages/en/auth.json';
import settings from '../../apps/ui/messages/en/settings.json' with { type: 'json' };
import { holdSessionCookies } from '../support/sessionCookie.js';
import { mount, unmount, click, input } from './task11-harness.js';

const run = '11111111-1111-4111-8111-111111111111';
const factor = '22222222-2222-4222-8222-222222222222';
const EMAIL = auth['auth.emailCode.choice'];
const methods = (ways: string[], providers: string[] = []) => ({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: ways, step_up_providers: providers });
const grant = (action: string, target: Record<string, string> = {}) => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { action, ...target, token: 'g'.repeat(43), expires_at: new Date(Date.now() + 300_000).toISOString() } });
const sent = (resendAfter: string | null = new Date(Date.now() + 60_000).toISOString()) => ({ status: 'code_sent', expires_at: new Date(Date.now() + 600_000).toISOString(), resend_after: resendAfter });
function client(ways = ['passkey', 'email_code'], providers: string[] = []) {
  return {
    authMethods: vi.fn().mockResolvedValue(methods(ways, providers)),
    beginPasskeyStepUp: vi.fn().mockResolvedValue({ options: {}, challenge_handle: 'a'.repeat(43) }),
    completePasskeyStepUp: vi.fn().mockResolvedValue(grant('PUBLISH', { target_run_id: run })),
    sendEmailConfirmCode: vi.fn().mockResolvedValue(sent()),
    completeEmailConfirmCode: vi.fn().mockResolvedValue(grant('PUBLISH', { target_run_id: run })),
    stepUp: vi.fn(),
    beginSocialStepUp: vi.fn()
  };
}
const browser = () => ({ authenticate: vi.fn().mockResolvedValue({}), cancel: vi.fn() });
const buttonTexts = (host: HTMLElement) => [...host.querySelectorAll('button')].map(b => b.textContent);
const alert = (host: HTMLElement) => host.querySelector('[role=alert]')?.textContent;
const field = (host: HTMLElement) => host.querySelector<HTMLInputElement>('[name=email-code]');
afterEach(() => { vi.unstubAllGlobals(); });

it('publishing can be confirmed with an emailed code: sent for this debate, six digits, the grant passed on once', async () => {
  const c = client(), done = vi.fn();
  const { host, root } = await mount(<SecurityConfirmation catalog={auth} client={c as any} browser={browser() as any} authorization={{ action: 'PUBLISH', target_run_id: run }} onConfirmed={done}/>);
  try {
    expect(buttonTexts(host)).toContain(EMAIL);
    // The fallback is last among the ways.
    expect(buttonTexts(host).indexOf(EMAIL)).toBeGreaterThan(buttonTexts(host).indexOf('Use a passkey'));
    await click(host, EMAIL);
    expect(c.sendEmailConfirmCode).toHaveBeenCalledWith({ action: 'PUBLISH', target_run_id: run });
    expect(host.textContent).toContain(auth['auth.emailCode.sentToAccount']);
    expect(field(host)?.getAttribute('autocomplete')).toBe('one-time-code');
    expect(document.activeElement).toBe(field(host));
    await input(host, '[name=email-code]', '123456');
    expect(c.completeEmailConfirmCode).toHaveBeenCalledWith('123456');
    expect(done).toHaveBeenCalledOnce();
    expect(done.mock.calls[0]![0].step_up_grant).toMatchObject({ action: 'PUBLISH', target_run_id: run, token: 'g'.repeat(43) });
  } finally { await unmount(root, host); }
});

it('an emailed code is never offered for a serious action, even while emailed codes are on', async () => {
  for (const authorization of [{ action: 'CHANGE_EMAIL' }, { action: 'REMOVE_AUTH_METHOD', target_factor_id: factor }, { action: 'DELETE_ACCOUNT' }, { action: 'ENABLE_EMAIL_CODES' }] as const) {
    const c = client();
    const { host, root } = await mount(<SecurityConfirmation catalog={auth} client={c as any} browser={browser() as any} authorization={authorization as any} onConfirmed={vi.fn()}/>);
    try {
      expect(buttonTexts(host)).toContain('Use a passkey');
      expect(buttonTexts(host)).not.toContain(EMAIL);
    } finally { await unmount(root, host); }
  }
});

it('a wrong code says so, empties the field and puts focus back; too many tries says to ask for a new code', async () => {
  const c = client();
  c.completeEmailConfirmCode.mockRejectedValueOnce(new ContractHttpError('UNAUTHORIZED', 401, 'refused', 'AUTH_CREDENTIALS_INVALID'))
    .mockRejectedValueOnce(new ContractHttpError('TOO_MANY_REQUESTS', 429, 'limited', 'MFA_RATE_LIMITED'));
  const done = vi.fn();
  const { host, root } = await mount(<SecurityConfirmation catalog={auth} client={c as any} browser={browser() as any} authorization={{ action: 'EXPORT_DATA' }} onConfirmed={done} onError={vi.fn()}/>);
  try {
    await click(host, EMAIL);
    expect(c.sendEmailConfirmCode).toHaveBeenCalledWith({ action: 'EXPORT_DATA' });
    await input(host, '[name=email-code]', '111111');
    expect(alert(host)).toBe(auth['auth.emailCode.wrong']);
    expect(field(host)!.value).toBe('');
    expect(document.activeElement).toBe(field(host));
    await input(host, '[name=email-code]', '222222');
    expect(alert(host)).toBe(auth['auth.emailCode.tooManyTries']);
    expect(done).not.toHaveBeenCalled();
  } finally { await unmount(root, host); }
});

it('too many codes says to wait, and "Send a new code" is gone when the day’s codes are spent', async () => {
  const c = client(['email_code']);
  c.sendEmailConfirmCode.mockResolvedValueOnce(sent(null)).mockRejectedValueOnce(new ContractHttpError('TOO_MANY_REQUESTS', 429, 'limited', 'MFA_RATE_LIMITED'));
  const { host, root } = await mount(<SecurityConfirmation catalog={auth} client={c as any} browser={browser() as any} authorization={{ action: 'EXPORT_DATA' }} onConfirmed={vi.fn()} onCancel={vi.fn()}/>);
  try {
    await click(host, EMAIL);
    expect(buttonTexts(host)).not.toContain(auth['auth.emailCode.resend']);
    // Closed and opened again in its time: the same code, nothing sent.
    await click(host, EMAIL);
    expect(field(host)).toBeNull();
    await click(host, EMAIL);
    expect(c.sendEmailConfirmCode).toHaveBeenCalledOnce();
    expect(field(host)).not.toBeNull();
  } finally { await unmount(root, host); }
  const limited = client(['email_code']);
  limited.sendEmailConfirmCode.mockRejectedValue(new ContractHttpError('TOO_MANY_REQUESTS', 429, 'limited', 'MFA_RATE_LIMITED'));
  const second = await mount(<SecurityConfirmation catalog={auth} client={limited as any} browser={browser() as any} authorization={{ action: 'EXPORT_DATA' }} onConfirmed={vi.fn()}/>);
  try {
    await click(second.host, EMAIL);
    expect(alert(second.host)).toBe(auth['auth.emailCode.tooManyCodes']);
  } finally { await unmount(second.root, second.host); }
});

it('deleting a private debate (the radio look) offers the emailed code as a third way', async () => {
  const c = client(['passkey', 'password_totp', 'email_code']);
  c.completeEmailConfirmCode.mockResolvedValue(grant('DELETE_PRIVATE_DEBATE', { target_run_id: run }));
  const done = vi.fn();
  const { host, root } = await mount(<SecurityConfirmation look="radios" destructive catalog={auth} client={c as any} browser={browser() as any} authorization={{ action: 'DELETE_PRIVATE_DEBATE', target_run_id: run }} onConfirmed={done} onCancel={vi.fn()}/>);
  try {
    const radios = [...host.querySelectorAll<HTMLInputElement>('input[type=radio]')];
    expect(radios).toHaveLength(3);
    expect(radios[2]!.closest('label')?.textContent).toBe(EMAIL);
    await act(async () => radios[2]!.click());
    expect(c.sendEmailConfirmCode).not.toHaveBeenCalled();
    await click(host, EMAIL);
    expect(c.sendEmailConfirmCode).toHaveBeenCalledWith({ action: 'DELETE_PRIVATE_DEBATE', target_run_id: run });
    await input(host, '[name=email-code]', '654321');
    expect(done).toHaveBeenCalledOnce();
  } finally { await unmount(root, host); }
});

it('a new passkey refused for a serious action says from when it can confirm it, whoever opened the check', async () => {
  const refusal = new ContractHttpError('SERVER_FAILURE', 409, 'PASSKEY_NOT_YET_TRUSTED', 'PASSKEY_NOT_YET_TRUSTED', null, null, null, null, '2026-12-08T10:00:00.000Z');
  for (const onError of [undefined, vi.fn()]) {
    const c = client(['passkey', 'password_totp']);
    c.completePasskeyStepUp.mockRejectedValue(refusal);
    const done = vi.fn();
    const { host, root } = await mount(<SecurityConfirmation catalog={auth} client={c as any} browser={browser() as any} authorization={{ action: 'CHANGE_EMAIL' }} onConfirmed={done} onError={onError}/>);
    try {
      await click(host, 'Use a passkey');
      expect(alert(host)).toBe('This passkey is new, so it can confirm this from 8 December 2026. An older passkey or your authenticator code works now.');
      expect(alert(host)).not.toContain(auth['auth.passkey.cancelled']);
      if (onError) expect(onError).not.toHaveBeenCalled();
      expect(done).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  }
});

it('"It was me" and switching emailed codes back on are never confirmed through a sign-in provider', async () => {
  for (const authorization of [{ action: 'TRUST_PASSKEY', target_factor_id: factor }, { action: 'ENABLE_EMAIL_CODES' }] as const) {
    const c = client(['passkey', 'provider', 'email_code'], ['google']);
    const { host, root } = await mount(<SecurityConfirmation catalog={auth} client={c as any} browser={browser() as any} authorization={authorization as any} onConfirmed={vi.fn()}/>);
    try {
      expect(buttonTexts(host)).toContain('Use a passkey');
      expect(buttonTexts(host)).not.toContain('Continue with Google');
      expect(buttonTexts(host)).not.toContain(EMAIL);
    } finally { await unmount(root, host); }
  }
});

describe('Export your data', () => {
  beforeEach(() => holdSessionCookies().drop);
  it('an account whose only way is the emailed code gets a working confirmation, not "no method"', async () => {
    const c = {
      readDataExportStatus: vi.fn(async () => ({ status: 'NONE' })),
      requestDataExport: vi.fn(async () => ({ status: 'PREPARING', requested_at: '2026-12-01T10:00:00.000Z' })),
      authMethods: vi.fn(async () => methods(['email_code'])),
      sendEmailConfirmCode: vi.fn(async () => sent()),
      completeEmailConfirmCode: vi.fn(async () => grant('EXPORT_DATA'))
    };
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div'); document.body.append(host); const root: Root = createRoot(host);
    try {
      await act(async () => root.render(<DataExportCard catalog={settings} locale="en" client={c as never}/>));
      await act(async () => { [...host.querySelectorAll('button')].find(b => b.textContent === settings['settings.export.request'])!.click(); });
      expect(host.textContent).not.toContain(settings['settings.export.noMethod']);
      const email = [...document.querySelectorAll<HTMLButtonElement>('.authSecurityActions button')].find(b => b.textContent === EMAIL);
      expect(email).toBeDefined();
      await act(async () => email!.click());
      const code = document.querySelector<HTMLInputElement>('[name=email-code]')!;
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(code, '123456'); code.dispatchEvent(new Event('input', { bubbles: true })); });
      expect(c.requestDataExport).toHaveBeenCalledWith('g'.repeat(43), 'en');
    } finally { await act(async () => root.unmount()); host.remove(); }
  });
});
