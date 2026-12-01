// @vitest-environment jsdom
// Every signed-in page reads once whether a passkey was added to the account from another device after an emailed-code
// sign-in, and says so under the top bar with "It was me" and "Remove it". A failed read, an empty answer or a signed-out
// page shows nothing and reserves no space; each answer is said once; after "Remove it" the person is told what to do.
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import chrome from '../../apps/ui/messages/en/chrome.json';
import { holdSessionCookies } from '../support/sessionCookie.js';
import { mount, unmount } from './task11-harness.js';
import { NewPasskeyNotice } from '../../apps/ui/components/NewPasskeyNotice.js';

const NEW = '22222222-2222-4222-8222-222222222222';
type Action = 'now' | 'after_confirmation' | 'not_available';
const answer = (trust: Action = 'now', remove: Action = trust) => ({
  passkeys: [{ factor_id: NEW, label: null, created_at: '2026-12-01T09:00:00.000Z', trusted_from: '2026-12-08T09:00:00.000Z', synced: true }],
  actions: { trust, remove }
});
function client(read: Promise<unknown> = Promise.resolve(answer())) {
  return {
    readNewPasskeys: vi.fn().mockReturnValue(read),
    trustNewPasskey: vi.fn().mockResolvedValue(undefined),
    removeNewPasskey: vi.fn().mockResolvedValue(undefined),
    authMethods: vi.fn().mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: [], step_up_providers: [], email_codes: 'on' }),
    switchOffEmailCodes: vi.fn().mockResolvedValue({ email_codes: 'off' })
  };
}
let drop: () => void;
let region: HTMLElement;
beforeEach(() => {
  drop = holdSessionCookies().drop;
  region = document.createElement('div');
  region.id = 'app-announcer';
  document.body.append(region);
});
afterEach(() => { drop(); region.remove(); vi.useRealTimers(); });
const TITLE = 'A passkey was added to your account on 1 December 2026.';
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
const press = async (host: HTMLElement, text: string) => { await act(async () => [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent === text)!.click()); };
const notice = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-new-passkey-notice]');

it('a new passkey is shown with when it was added and both buttons, and said once', async () => {
  const c = client();
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    expect(c.readNewPasskeys).toHaveBeenCalledOnce();
    expect(notice(host)?.textContent).toContain(TITLE);
    expect(notice(host)?.textContent).toContain('If it was you, choose “It was me”. If not, choose “Remove it”.');
    expect(notice(host)?.getAttribute('aria-label')).toBe(chrome['chrome.newPasskey.label']);
    expect(region.textContent).toBe(TITLE);
  } finally { await unmount(root, host); }
});

it('a failed read, an empty answer, a signed-out page and a browser without a session show nothing', async () => {
  for (const [hint, read] of [['IN', Promise.reject(new Error('offline'))], ['IN', Promise.resolve({ passkeys: [], actions: { trust: 'now', remove: 'now' } })]] as const) {
    const c = client(read as Promise<unknown>);
    const { host, root } = await mount(<NewPasskeyNotice sessionHint={hint} client={c as any}/>);
    try {
      await settle();
      expect(host.innerHTML).toBe('');
      expect(region.textContent).toBe('');
    } finally { await unmount(root, host); }
  }
  const out = client();
  let mounted = await mount(<NewPasskeyNotice sessionHint="OUT" client={out as any}/>);
  try { await settle(); expect(out.readNewPasskeys).not.toHaveBeenCalled(); expect(mounted.host.innerHTML).toBe(''); }
  finally { await unmount(mounted.root, mounted.host); }
  drop();
  const none = client();
  mounted = await mount(<NewPasskeyNotice sessionHint="IN" client={none as any}/>);
  try { await settle(); expect(none.readNewPasskeys).not.toHaveBeenCalled(); }
  finally { await unmount(mounted.root, mounted.host); }
});

it('"It was me" at once: says the passkey is now trusted, takes focus to that line, then goes', async () => {
  const c = client();
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    vi.useFakeTimers();
    await press(host, 'It was me');
    expect(c.trustNewPasskey).toHaveBeenCalledWith(NEW);
    expect(notice(host)?.textContent).toBe(chrome['chrome.newPasskey.trusted']);
    expect(document.activeElement?.textContent).toBe(chrome['chrome.newPasskey.trusted']);
    await act(async () => { vi.advanceTimersByTime(100); });
    expect(region.textContent).toBe(chrome['chrome.newPasskey.trusted']);
    await act(async () => { vi.advanceTimersByTime(8_000); });
    expect(notice(host)).toBeNull();
  } finally { vi.useRealTimers(); await unmount(root, host); }
});

it('"Remove it" at once: says what happened and to switch off emailed codes, whose button does it', async () => {
  const c = client();
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    await press(host, 'Remove it');
    expect(c.removeNewPasskey).toHaveBeenCalledWith(NEW);
    expect(notice(host)?.textContent).toContain(chrome['chrome.newPasskey.removed']);
    expect(notice(host)?.textContent).toContain(chrome['chrome.newPasskey.removedAdvice']);
    expect(document.activeElement?.textContent).toContain(chrome['chrome.newPasskey.removed']);
    await press(host, chrome['chrome.newPasskey.switchOff']);
    expect(c.switchOffEmailCodes).toHaveBeenCalledOnce();
    expect(notice(host)?.textContent).toContain(chrome['chrome.newPasskey.switchedOff']);
    await press(host, chrome['chrome.newPasskey.close']);
    expect(notice(host)).toBeNull();
  } finally { await unmount(root, host); }
});

it('after "Remove it" with emailed codes already off, the advice has no switch', async () => {
  const c = client();
  c.authMethods.mockResolvedValue({ methods: [], recovery_codes_remaining: 0, available_step_up_methods: [], step_up_providers: [], email_codes: 'off' });
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    await press(host, 'Remove it');
    expect(notice(host)?.textContent).toContain(chrome['chrome.newPasskey.removedAdviceOff']);
    expect([...host.querySelectorAll('button')].map(b => b.textContent)).toEqual([chrome['chrome.newPasskey.close']]);
  } finally { await unmount(root, host); }
});

it('when confirming comes first, both buttons lead to the passkey’s row in Settings → Security', async () => {
  const c = client(Promise.resolve(answer('after_confirmation')));
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    const links = [...host.querySelectorAll('a')];
    expect(links.map(a => [a.textContent, a.getAttribute('href')])).toEqual([
      ['It was me', `/settings/security#passkey-${NEW}`],
      ['Remove it', `/settings/security#passkey-${NEW}`]
    ]);
    expect(host.querySelectorAll('button')).toHaveLength(0);
    expect(notice(host)?.textContent).toContain('Both are in Settings → Security.');
  } finally { await unmount(root, host); }
});

it('when neither can be done from here, the notice still shows, with a link to Settings → Security', async () => {
  const c = client(Promise.resolve(answer('not_available')));
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    expect(notice(host)?.textContent).toContain(TITLE);
    expect(notice(host)?.textContent).toContain(chrome['chrome.newPasskey.askElsewhere']);
    expect([...host.querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href')])).toEqual([[chrome['chrome.newPasskey.openSettings'], `/settings/security#passkey-${NEW}`]]);
    expect(host.querySelectorAll('button')).toHaveLength(0);
  } finally { await unmount(root, host); }
});

it('a refused answer says so and keeps both buttons', async () => {
  const c = client();
  c.trustNewPasskey.mockRejectedValue(new Error('refused'));
  const { host, root } = await mount(<NewPasskeyNotice sessionHint="IN" client={c as any}/>);
  try {
    await settle();
    await press(host, 'It was me');
    expect(host.querySelector('[role=alert]')?.textContent).toBe(chrome['chrome.newPasskey.failed']);
    expect([...host.querySelectorAll('button')].map(b => b.textContent)).toEqual(['It was me', 'Remove it']);
  } finally { await unmount(root, host); }
});
