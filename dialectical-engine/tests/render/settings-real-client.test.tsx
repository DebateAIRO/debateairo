// @vitest-environment jsdom
// Settings through the site's own client, in front of a small made-up server that keeps its own state and answers from what
// is true when a request reaches it. A client made for one test shares no request, so only this shows what happens when an
// answer from before a change is still on its way.
import { act, StrictMode, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import settings from '../../apps/ui/messages/en/settings.json';
import auth from '../../apps/ui/messages/en/auth.json';
import publicCatalog from '../../apps/ui/messages/en/public.json';
import billing from '../../apps/ui/messages/en/billing.json';
import v4 from '../../apps/ui/messages/en/v4.json';
import { holdSessionCookies } from '../support/sessionCookie.js';
vi.mock('@/lib/consumerWebAuthn', () => ({ createConsumerWebAuthnBrowser: () => ({ register: vi.fn(), authenticate: vi.fn(), cancel: vi.fn() }) }));
vi.mock('@/components/BackupEmailVerification', () => ({ BackupEmailVerification: () => null }));
import { createBrowserContractClient, heldSessionCookie } from '../../apps/ui/lib/contractClient.js';
import { accountOfPage, pageLoaded } from '../../apps/ui/lib/pageAccount.js';
import { SecuritySettings } from '../../apps/ui/components/SecuritySettings.js';
import { SessionControls } from '../../apps/ui/components/SessionControls.js';
import { SubscriptionControls } from '../../apps/ui/components/billing/SubscriptionControls.js';

const OLD = '11111111-1111-4111-8111-111111111111', NEW = '22222222-2222-4222-8222-222222222222', THIRD = '33333333-3333-4333-8333-333333333333';
const ANA = 'owner:44444444-4444-4444-8444-444444444444', BOGDAN = 'owner:55555555-5555-4555-8555-555555555555';
const NOW = new Date('2026-10-03T12:00:00.000Z');
const inAWeek = () => new Date(Date.now() + 6 * 86_400_000).toISOString();
const proof = (authorization: object) => ({ status: 'step_up_complete', csrf_token: 'c'.repeat(43), step_up_grant: { token: 'g'.repeat(43), ...authorization, expires_at: new Date(Date.now() + 300_000).toISOString() } });

function site() {
  const state = {
    keys: [[OLD, 'Old key', null], [NEW, 'New key', inAWeek()]] as Array<[string, string, string | null]>, codes: 2, codesMade: 0, emailCodes: 'on',
    devices: [OLD, NEW, THIRD], cancelled: false, plan: 'PRO' as string | null, next: null as string | null, signedIn: ANA
  };
  let reads: 'ok' | 'lost' | 'hold' = 'ok', changes: 'ok' | 'hold' = 'ok';
  const held: Array<() => void> = [], sent: string[] = [];
  const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const read = (path: string): unknown => {
    if (path === '/v1/account/auth-methods') return { methods: state.keys.map(([factor_id, label, trusted_from]) => ({ factor_id, type: 'passkey', label, created_at: '2026-10-01T10:00:00.000Z', last_used_at: null, removable: true, trusted_from })),
      recovery_codes_remaining: state.codes, available_step_up_methods: ['passkey'], step_up_providers: [], email_codes: state.emailCodes, new_passkey_actions: { trust: 'now', remove: 'now' } };
    if (path === '/v1/auth/providers' || path === '/v1/account/social-providers') return { providers: [] };
    if (path === '/v1/account/recovery-email') return { state: 'absent', email: null, pending: null };
    if (path === '/v1/auth/sessions') return { sessions: state.devices.map((session_id, n) => ({ session_id, created_at: '2026-11-30T10:00:00.000Z', last_seen_at: '2026-11-30T10:00:00.000Z', idle_expires_at: inAWeek(), absolute_expires_at: inAWeek(), last_mfa_at: '2026-11-30T10:00:00.000Z', current: n === 0 })) };
    if (path === '/v1/billing/subscription') return { subscription: state.plan === null ? null : { plan_id: state.plan, status: 'ACTIVE', cancel_requested: state.cancelled, current_period_end: '2026-10-29T10:00:00.000Z', renews_on: state.cancelled ? null : '2026-10-29T10:00:00.000Z', renewal_total: state.cancelled ? null : state.next === null ? '60.50' : '24.20', currency: 'USD',
      scheduled_downgrade_plan_id: state.next, withdrawal_open_until: '2026-10-13T21:00:00.000Z', withdrawal_last_day: '2026-10-13', started_on: '2026-09-29', can_upgrade: true, can_change_card: true, can_revoke_cancel: state.cancelled, can_buy_new: false } };
    if (path === '/v1/session') return { asker_id: state.signedIn, session_id: OLD, caller_scope: 'ASKER', ownership_provenance: 'server_session', provisional_identity_model: false };
    if (path === '/v1/billing/invoices') return { invoices: [] };
    if (path === '/v1/billing/plans') return { currency: 'USD', place: { country: null, status: 'COUNTRY_NEEDED' }, tax: null, plans: [{ plan_id: 'PLUS', net_prices: { USD: '20.00', EUR: '20.00', RON: '100.00' }, total_price: null, allowance_vs_plus: '1' }] };
    return null;
  };
  const change = (path: string, given: { factor_id?: string }): Response => {
    if (path === '/v1/account/new-passkeys/remove') state.keys = state.keys.filter(([id]) => id !== given.factor_id);
    else if (path === '/v1/account/new-passkeys/trust') state.keys = state.keys.map(([id, label, from]) => [id, label, id === given.factor_id ? null : from]);
    else if (path === '/v1/account/email-codes/off') { state.emailCodes = 'off'; return json({ email_codes: 'off' }); }
    else if (path.startsWith('/v1/auth/sessions/')) state.devices = state.devices.filter((id) => !path.includes(id));
    else if (path.includes('recovery-codes')) { state.codes = 10; const set = 'ABCD'[state.codesMade++]!.repeat(4); return json({ codes: Array.from({ length: 10 }, (_, n) => `${set}-EFGH-${String(n).padStart(4, 'J')}`) }); }
    else if (path === '/v1/billing/subscription/cancel') state.cancelled = true;
    else if (path === '/v1/billing/subscription/downgrade') state.next = 'PLUS';
    else if (path === '/v1/billing/subscription/withdraw') { if (state.plan === null) return json({ error: 'NOT_SUBSCRIBED' }, 409); state.plan = null; return json({ refund: '18.00', currency: 'USD' }); }
    else return json({ error: 'NOT_FOUND' }, 404);
    return json(null, 204);
  };
  const answer = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const path = String(input).replace(/^\/api/u, ''), method = (init?.method ?? 'GET').toUpperCase();
    sent.push(`${method} ${path}`);
    if (method !== 'GET') {
      const done = change(path, JSON.parse(String(init?.body ?? '{}') || '{}') as { factor_id?: string });
      return changes === 'hold' ? new Promise((resolve) => { held.push(() => resolve(done)); }) : done;
    }
    const now = read(path);
    if (now === null) return json({ error: 'NOT_FOUND' }, 404);
    if (reads === 'lost') throw new TypeError('Failed to fetch');
    return reads === 'hold' ? new Promise((resolve) => { held.push(() => resolve(json(now))); }) : json(now);
  };
  return {
    state, held, client: createBrowserContractClient(answer as typeof fetch), changesSent: () => sent.filter((line) => !line.startsWith('GET')).map((line) => line.replace('/v1/', '')), sent,
    reads: (now: typeof reads) => { reads = now; }, changes: (now: typeof changes) => { changes = now; }, release: () => act(async () => { for (const go of held.splice(0)) go(); })
  };
}
type Site = ReturnType<typeof site>;

let root: Root, cookies: { drop(): void } | null = null;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); vi.useFakeTimers({ shouldAdvanceTime: false }); cookies = holdSessionCookies(); document.body.innerHTML = '<div id="root"></div>'; root = createRoot(document.getElementById('root')!); });
afterEach(async () => { await act(async () => root.unmount()); cookies?.drop(); cookies = null; vi.useRealTimers(); vi.unstubAllGlobals(); });
const later = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const show = async (element: ReactElement) => { await act(async () => root.render(<StrictMode>{element}</StrictMode>)); await later(10); };
const body = () => (document.body.textContent ?? '').replace(/\s+/g, ' ');
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;
const press = async (text: string) => { await act(async () => button(text).click()); await later(1); };
const live = () => [...document.querySelectorAll<HTMLButtonElement>('button')].filter((b) => !b.disabled).map((b) => b.textContent);
const emailCodes = () => document.querySelector('[data-email-codes]')?.getAttribute('data-email-codes');
const security = (s: Site, authorization?: object) => show(<SecuritySettings client={s.client} catalog={settings} authCatalog={auth} publicCatalog={publicCatalog} locale="en" resume={authorization ? { authorization, initialProof: proof(authorization) } as never : null}/>);
const card = (s: Site) => show(<SubscriptionControls client={s.client} catalog={billing} now={() => NOW}/>);
const switchOff = () => press(settings['settings.security.emailCodes.switchOff']);
const cancelPlan = async () => { await press(billing['billing.subscription.cancel']); await press(billing['billing.subscription.cancelYes']); };

describe('an answer from before a change is on its way while the change is made', () => {
  it('emailed codes stay off', async () => {
    const s = site(); await security(s);
    s.reads('lost'); await press(auth['auth.newPasskey.itWasMe']);
    s.reads('hold'); await later(3_000);
    expect(s.held.length).toBeGreaterThan(0);
    s.reads('ok'); await switchOff();
    expect(s.state.emailCodes).toBe('off');
    await s.release(); await later(600_000);
    expect(body()).toContain(settings['settings.security.emailCodes.switchedOff']);
    expect(emailCodes()).toBe('off');
  });
  it('a removed passkey stays away', async () => {
    const s = site(); await security(s);
    s.reads('lost'); await switchOff();
    s.reads('hold'); await later(3_000);
    expect(s.held.length).toBeGreaterThan(0);
    s.reads('ok'); await press(auth['auth.newPasskey.removeIt']);
    expect(s.state.keys.map(([, label]) => label)).toEqual(['Old key']);
    await s.release(); await later(600_000);
    expect(body()).toContain(settings['settings.security.newPasskeyRemoved']);
    expect(body()).not.toContain('New key');
  });
  it('a device that was signed out stays off the list', async () => {
    const s = site(); await show(<SessionControls client={s.client} catalog={settings}/>);
    const signOut = async (id: string) => { await act(async () => document.querySelector<HTMLButtonElement>(`button[aria-label$="${id}"]`)!.click()); await later(1); };
    s.reads('lost'); await signOut(NEW);
    s.reads('hold'); await later(3_000);
    expect(s.held.length).toBeGreaterThan(0);
    s.reads('ok'); await signOut(THIRD);
    expect(s.state.devices).toEqual([OLD]);
    await s.release(); await later(600_000);
    expect(document.querySelector(`button[aria-label$="${THIRD}"]`)).toBeNull();
  });
  it('a plan that was cancelled does not renew again on the page', async () => {
    const s = site(); s.reads('hold'); await card(s);
    // The first reading has had no answer; the card is opened again beside it, as another part of the page would read it.
    s.reads('ok');
    await act(async () => { await s.client.cancelSubscription(); });
    const after = s.client.getBillingSubscription();
    await s.release(); await later(1);
    expect((await after).subscription?.cancel_requested).toBe(true);
    expect(body()).toContain('Your plan ends on 29 October 2026.');
  });
});

describe('the reading after a change never ends', () => {
  it('the buttons of the security page come back, and the change stays told', async () => {
    const s = site(); await security(s);
    s.reads('hold'); await press(auth['auth.newPasskey.removeIt']);
    expect(button(settings['settings.security.emailCodes.switchOff']).disabled).toBe(true);
    await later(20_000);
    expect(button(settings['settings.security.emailCodes.switchOff']).disabled).toBe(false);
    expect(body()).toContain(settings['settings.security.newPasskeyRemoved']);
    expect(body()).not.toContain('New key');
  });
  it('the buttons of the list of devices come back too', async () => {
    const s = site(); await show(<SessionControls client={s.client} catalog={settings}/>);
    const signOut = (id: string) => document.querySelector<HTMLButtonElement>(`button[aria-label$="${id}"]`);
    s.reads('hold'); await act(async () => signOut(NEW)!.click()); await later(1);
    expect(signOut(THIRD)!.disabled).toBe(true);
    await later(20_000);
    expect(signOut(THIRD)!.disabled).toBe(false);
    expect(signOut(NEW)).toBeNull();
  });
});

describe('the plan after a change, when it cannot be read', () => {
  const RENEWS = 'Renews on 29 October 2026', ENDS = 'Your plan ends on 29 October 2026.', LOST = v4['v4.debate.reconnecting'], SIGNED_OUT = v4['v4.signInAgain.text'];
  it('a reading that never answers is given up, and the plan comes once the connection is good again', async () => {
    const s = site(); await card(s);
    await press(billing['billing.subscription.cancel']);
    s.reads('hold');
    await press(billing['billing.subscription.cancelYes']);
    expect(live()).toEqual([]);
    s.reads('ok');
    await later(60_000);
    expect(body()).toContain(ENDS);
    expect(live().length).toBeGreaterThan(0);
    // The answer comes after all, from no later than the change: nothing on the page moves.
    await s.release(); await later(1);
    expect(body()).toContain(ENDS);
    expect(s.changesSent()).toEqual(['POST billing/subscription/cancel']);
  });
  it('says that it lost touch and tries again, until the plan comes', async () => {
    const s = site(); await card(s);
    s.reads('lost'); await cancelPlan();
    await later(60_000);
    expect(body()).toContain(LOST);
    expect(body()).not.toContain(SIGNED_OUT);
    expect(document.querySelector('a[href^="/login"]')).toBeNull();
    s.reads('ok'); await later(60_000);
    expect(body()).toContain(ENDS);
    expect(body()).not.toContain(LOST);
  });
  it('signed out meanwhile: says so, with the way to log in, asks nothing, and goes on once someone is signed in again', async () => {
    const s = site(); await card(s);
    s.reads('lost'); await cancelPlan();
    cookies!.drop(); cookies = null;
    await later(60_000);
    expect(body()).toContain(SIGNED_OUT);
    expect(body()).not.toContain(LOST);
    expect(document.querySelector('a[href="/login?next=%2Fsettings"]')?.textContent).toBe('Log in');
    expect(live()).toEqual([]);
    const asked = s.sent.length;
    await later(600_000);
    expect(s.sent.length).toBe(asked);
    cookies = holdSessionCookies(); s.reads('ok');
    await later(5_000);
    expect(body()).toContain(ENDS);
    expect(body()).not.toContain(SIGNED_OUT);
  });
  it('a withdrawal: the old plan line and its buttons are gone, and it cannot be sent again', async () => {
    const s = site(); await card(s);
    s.reads('lost');
    await press(billing['billing.subscription.withdraw']); await press(billing['billing.subscription.withdrawConfirm']);
    expect(body()).toContain("We've received your withdrawal.");
    expect(body()).toContain('$18.00');
    expect(body()).not.toContain(RENEWS);
    expect(live()).toEqual([]);
    s.reads('ok'); await later(60_000);
    expect(body()).toContain("We've received your withdrawal.");
    expect(body()).toContain(billing['billing.subscription.free']);
    expect(s.changesSent()).toEqual(['POST billing/subscription/withdraw']);
  });
  it('a move to a lower plan: the old plan line and its buttons are gone until the plan is read', async () => {
    const s = site(); await card(s);
    await press(billing['billing.subscription.changePlan']); await press('Move to Plus at renewal');
    s.reads('lost'); await press('Yes, move to Plus');
    expect(body()).toContain("Done. You'll move to Plus on 29 October 2026.");
    expect(body()).not.toContain(RENEWS);
    expect(live()).toEqual([]);
    s.reads('ok'); await later(60_000);
    expect(body()).toContain("Done. You'll move to Plus on 29 October 2026.");
    expect(live()).toContain(billing['billing.subscription.cancel']);
    expect(s.changesSent()).toEqual(['POST billing/subscription/downgrade']);
  });
});

describe('new recovery codes', () => {
  const make = async (s: Site) => { await security(s, { action: 'REGENERATE_RECOVERY_CODES' }); s.changes('hold'); await act(async () => document.querySelector<HTMLButtonElement>('[data-resumed-confirm]')!.click()); await later(1); expect(s.state.codes).toBe(10); };
  it('are shown when they arrive, although the dialog was closed while they were made', async () => {
    const s = site(); await make(s);
    expect(s.state.codes).toBe(10);
    await press(auth['auth.security.cancel']);
    expect(document.querySelector('[role=dialog]')).toBeNull();
    await s.release(); await later(1_000);
    expect(body()).toContain('AAAA-EFGH');
    expect(body()).toContain('Recovery codes: 10');
    expect(s.changesSent()).toHaveLength(1);
  });
  it('are not shown to whoever is there after a log-out', async () => {
    const s = site(); await make(s);
    await act(async () => { window.dispatchEvent(new CustomEvent('debateai:staff-session-ended', { detail: { ended: true } })); });
    await s.release(); await later(1_000);
    expect(body()).not.toContain('AAAA-EFGH');
  });
  /** Ana's page, as the site opens it: the server has named her, and her new codes are being made. */
  const anasPage = async (closed: boolean) => {
    pageLoaded(heldSessionCookie, '/settings/security');
    const s = site();
    await act(async () => { await s.client.readSession(); });
    expect(accountOfPage()).toBe(ANA);
    await make(s);
    if (closed) await press(auth['auth.security.cancel']);
    return s;
  };
  /** The browser holds another session now; `who` it belongs to is the server's to say. */
  const sessionIs = (s: Site, session: number, who: string) => { cookies!.drop(); cookies = holdSessionCookies(session); s.state.signedIn = who; };
  const askedWho = (s: Site) => s.sent.filter((line) => line === 'GET /v1/session').length;
  const arrive = async (s: Site) => { await s.release(); await later(1_000); };

  it.each([['open', false], ['closed', true]] as const)('are shown to the same person after her session was renewed, the dialog %s', async (_name, closed) => {
    const s = await anasPage(closed);
    sessionIs(s, 2, ANA); await arrive(s);
    expect(body()).toContain('AAAA-EFGH');
    expect(body()).toContain('Recovery codes: 10');
  });
  it('are shown without a question when her session is the one that asked', async () => {
    const s = await anasPage(false), asked = askedWho(s);
    await arrive(s);
    expect(body()).toContain('AAAA-EFGH');
    expect(askedWho(s)).toBe(asked);
  });
  it.each([['open', false], ['closed', true]] as const)('are not shown when another person signed in, in another tab, while they were made: the dialog %s', async (_name, closed) => {
    const s = await anasPage(closed);
    sessionIs(s, 2, BOGDAN); await arrive(s); await later(600_000);
    expect(body()).not.toContain('AAAA-EFGH');
  });
  it('are not shown when another person signs in while the page asks who is there', async () => {
    const s = await anasPage(false), asked = askedWho(s);
    sessionIs(s, 2, ANA); s.changes('ok'); s.reads('hold'); await s.release(); await later(1);
    expect(askedWho(s)).toBe(asked + 1);
    expect(body()).not.toContain('AAAA-EFGH');
    // The answer that says Ana is on its way; by the time it comes, the browser holds Bogdan's session.
    sessionIs(s, 3, BOGDAN); s.reads('ok'); await arrive(s); await later(600_000);
    expect(body()).not.toContain('AAAA-EFGH');
  });
  it('are not shown when another person holds the browser as the last of the three questions is answered with her name', async () => {
    const s = await anasPage(false), asked = askedWho(s);
    sessionIs(s, 2, ANA); s.changes('ok'); s.reads('hold'); await s.release(); await later(1);
    for (const session of [3, 4]) { sessionIs(s, session, ANA); await s.release(); await later(1); }
    expect(askedWho(s)).toBe(asked + 3);
    // Each question was answered "Ana" after the session it was asked with had changed; the last change is Bogdan's sign-in.
    sessionIs(s, 5, BOGDAN); s.reads('ok'); await arrive(s); await later(600_000);
    expect(body()).not.toContain('AAAA-EFGH');
  });
  it.each([
    ['another person signed in, the dialog open', BOGDAN, false], ['another person signed in, the dialog closed', BOGDAN, true],
    ['her own session was renewed, which the page cannot know', ANA, false], ['nobody is signed in any more', null, false]
  ] as const)('are not shown on a page that never learned whose it is: %s', async (_name, who, closed) => {
    pageLoaded(heldSessionCookie, '/settings/security');
    const s = site(); await make(s);
    expect(accountOfPage()).toBeNull();
    if (closed) await press(auth['auth.security.cancel']);
    if (who === null) { cookies!.drop(); cookies = null; } else sessionIs(s, 2, who);
    await arrive(s); await later(600_000);
    expect(body()).not.toContain('AAAA-EFGH');
    expect(accountOfPage()).toBeNull();
  });
  it('are shown when her session is renewed once more while the page asks who is there', async () => {
    const s = await anasPage(false);
    sessionIs(s, 2, ANA); s.changes('ok'); s.reads('hold'); await s.release(); await later(1);
    sessionIs(s, 3, ANA); s.reads('ok'); await arrive(s);
    expect(body()).toContain('AAAA-EFGH');
  });
  it('are not shown when nobody is signed in any more, and nobody is asked for', async () => {
    const s = await anasPage(false), asked = askedWho(s);
    cookies!.drop(); cookies = null;
    await arrive(s);
    expect(body()).not.toContain('AAAA-EFGH');
    expect(askedWho(s)).toBe(asked);
  });
  it('are not shown while the server has not said who is signed in: they come with a late answer, and never when it is lost', async () => {
    for (const how of ['hold', 'lost'] as const) {
      await act(async () => root.unmount()); root = createRoot(document.getElementById('root')!);
      cookies?.drop(); cookies = holdSessionCookies();
      const s = await anasPage(false);
      sessionIs(s, 2, ANA); s.changes('ok'); s.reads(how); await s.release(); await later(60_000);
      expect(body(), how).not.toContain('AAAA-EFGH');
      // Nothing else waits for it: the count is told and the buttons are there.
      expect(body(), how).toContain('Recovery codes: 10');
      expect(button(settings['settings.security.regenerate']).disabled, how).toBe(false);
      s.reads('ok'); await arrive(s);
      if (how === 'hold') expect(body()).toContain('AAAA-EFGH'); else expect(body()).not.toContain('AAAA-EFGH');
    }
  });
  it('are not shown after a log-out on this page, although the same person is signed in again when the server answers', async () => {
    const s = await anasPage(false);
    sessionIs(s, 2, ANA); s.changes('ok'); s.reads('hold'); await s.release(); await later(1);
    await act(async () => { window.dispatchEvent(new CustomEvent('debateai:staff-session-ended', { detail: { ended: true } })); });
    await arrive(s);
    expect(body()).not.toContain('AAAA-EFGH');
  });
  it('made twice: the first ones, arriving last, do not take the place of the second', async () => {
    const s = site(); await make(s);
    const first = s.held.splice(0);
    await press(auth['auth.security.cancel']);
    s.changes('ok');
    const again = { action: 'REGENERATE_RECOVERY_CODES' }, second = proof(again); second.step_up_grant.token = 'h'.repeat(43);
    await show(<SecuritySettings client={s.client} catalog={settings} authCatalog={auth} publicCatalog={publicCatalog} locale="en" resume={{ authorization: again, initialProof: second } as never}/>);
    await act(async () => document.querySelector<HTMLButtonElement>('[data-resumed-confirm]')!.click()); await later(1);
    expect(body()).toContain('BBBB-EFGH');
    await act(async () => { for (const go of first) go(); }); await later(1_000);
    expect(body()).toContain('BBBB-EFGH');
    expect(body()).not.toContain('AAAA-EFGH');
  });
});

it('a connection that comes and goes, with presses in between, sends each change once', async () => {
  const s = site(); await security(s);
  for (let n = 0; n < 6; n += 1) {
    s.reads(n % 2 === 1 ? 'ok' : 'lost');
    const pressed = n === 0 ? auth['auth.newPasskey.removeIt'] : n === 2 ? settings['settings.security.emailCodes.switchOff'] : null;
    if (pressed !== null) await act(async () => { const b = button(pressed); b.click(); b.click(); });
    await later(4_000);
    await act(async () => window.dispatchEvent(new Event('online')));
  }
  s.reads('ok'); await later(600_000);
  expect(s.changesSent().sort()).toEqual(['POST account/email-codes/off', 'POST account/new-passkeys/remove']);
  const asked = s.sent.length; await later(600_000);
  expect(s.sent.length).toBe(asked);
  expect(emailCodes()).toBe('off');
  expect(body()).not.toContain('New key');
});
