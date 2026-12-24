// @vitest-environment jsdom
// The steps of signing in, taken apart from the sign-in page (components/auth/signInSteps.ts, SignInStepParts.tsx): a
// small screen that is not the page takes only some of them, with its own frame and its own words. Each step then asks
// the site exactly what it asks inside the page, in the same order, draws the same form, and leaves what follows the
// sign-in to the screen.
import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContractHttpError, type AuthenticationResponse, type LoginContinuationResponse } from '@debateai/contract';
import auth from '../../apps/ui/messages/en/auth.json';
import { mount, unmount, click, input } from './task11-harness.js';
const said = vi.hoisted(() => ({ announced: vi.fn(), cleared: vi.fn() }));
vi.mock('@/components/support/sessionChange', async original => ({ ...await original<object>(), announceSessionChange: said.announced }));
vi.mock('@/components/support/conversation', async original => ({ ...await original<object>(), clearStoredSupportConversation: said.cleared }));
import { LoginFlow } from '../../apps/ui/components/LoginFlow.js';
import { signInRefusalText, usePasskeyFromEmailBox, usePasskeyStep, usePasswordStep, useSecondStep, useSignInRun, type SignInProof, type SignInRefusal } from '../../apps/ui/components/auth/signInSteps.js';
import { CodeForm, EmailCodeChoice, EmailedCode, OtherCodes, PasskeyChoice, PasswordForm, SignInEnded } from '../../apps/ui/components/auth/SignInStepParts.js';

const TOKEN = 'b'.repeat(43), HANDLE = 'a'.repeat(43);
const ALL = ['passkey', 'totp', 'recovery_code', 'email_code'] as const;
const minutes = (n: number) => new Date(Date.now() + n * 60_000).toISOString();
const refused = (status: number, serverCode: string | null = null) => new ContractHttpError(status === 401 ? 'UNAUTHORIZED' : 'SERVER_FAILURE', status, 'refused', serverCode);
const assertion = { id: 'credential-id', rawId: 'AQI', type: 'public-key', response: { clientDataJSON: 'Aw', authenticatorData: 'BA', signature: 'BQ' }, clientExtensionResults: {}, authenticatorAttachment: 'platform' };

/** A site and a browser that write down everything asked of them, in one list. */
function setup({ methods = ALL as readonly string[], conditional = false } = {}) {
  const asked: string[] = [];
  const answer = (name: string, value: unknown) => vi.fn(async (...args: unknown[]) => { asked.push(`${name} ${JSON.stringify(args)}`); return value; });
  const client = {
    beginLogin: answer('beginLogin', { status: 'mfa_required', challenge_token: TOKEN, available_methods: methods }),
    completeLogin: answer('completeLogin', { status: 'authenticated' }),
    beginPasskeyLogin: answer('beginPasskeyLogin', { challenge_handle: HANDLE, options: {} }),
    completePasskeyLogin: answer('completePasskeyLogin', { status: 'authenticated' }),
    sendEmailSignInCode: answer('sendEmailSignInCode', { status: 'code_sent', expires_at: minutes(10), resend_after: minutes(1) }),
    completeEmailSignInCode: answer('completeEmailSignInCode', { status: 'authenticated' })
  };
  const browser = {
    supportsConditional: vi.fn().mockResolvedValue(conditional),
    authenticate: vi.fn(async (_options: unknown, request?: { mediation?: string }) => {
      asked.push(`browser.authenticate ${request?.mediation ?? 'press'}`);
      return request?.mediation === 'conditional' ? new Promise(() => {}) : assertion;
    }),
    register: vi.fn(), cancel: vi.fn()
  };
  return { asked, client, browser, finished: vi.fn<(result: AuthenticationResponse, proof: SignInProof) => void>() };
}
type Setup = ReturnType<typeof setup>;
type Take = Readonly<{ passkey?: boolean; password?: boolean; second?: boolean; emailBox?: boolean }>;

/** A dialog with its own frame and words, holding only the steps it is told to take. */
function Dialog({ s, take, words, onSecondStep }: { s: Setup; take: Take; words?: (refusal: SignInRefusal) => string; onSecondStep?: (c: LoginContinuationResponse) => void }) {
  const run = useSignInRun({ client: s.client, browser: s.browser as any });
  const client = s.client as any;
  const finish = (result: AuthenticationResponse, proof: SignInProof) => { run.end(); second.clear(); password.clearPassword(); s.finished(result, proof); };
  const password = usePasswordStep(run, { client, catalog: auth, locale: 'en', finish, secondStep: c => { second.begin(c); onSecondStep?.(c); } });
  const second = useSecondStep(run, { client, catalog: auth, address: password.email, finish });
  const passkey = usePasskeyStep(run, { client, finish, continuation: second.continuation });
  const frame = (children: ReactNode) => <div role="dialog" aria-label="Sign in to go on">
    {run.refusal ? <p data-refusal={run.refusal}>{(words ?? (r => signInRefusalText(auth, r)))(run.refusal)}</p> : null}
    {children}{second.emailAnnouncement}
    {take.emailBox ? <FromEmailBox s={s} run={run} finish={finish}/> : null}
  </div>;
  if (second.continuation && second.signInEnded)
    return frame(<SignInEnded step={second} catalog={auth}/>);
  if (second.continuation && second.emailOpen)
    return frame(<EmailedCode run={run} step={second} catalog={auth}/>);
  if (second.continuation && take.second)
    return frame(<>
      <PasskeyChoice run={run} step={passkey} catalog={auth} lead/>
      <CodeForm run={run} step={second} catalog={auth}/>
      <EmailCodeChoice run={run} step={second} catalog={auth}/>
      <OtherCodes run={run} step={second} catalog={auth}/>
    </>);
  return frame(<>
    {take.passkey ? <PasskeyChoice run={run} step={passkey} catalog={auth}/> : null}
    {take.password ? <PasswordForm run={run} step={password} catalog={auth}/> : null}
  </>);
}
function FromEmailBox({ s, run, finish }: { s: Setup; run: ReturnType<typeof useSignInRun>; finish: (result: AuthenticationResponse, proof: SignInProof) => void }) {
  usePasskeyFromEmailBox(run, { client: s.client as any, finish });
  return null;
}

const page = (s: Setup) => mount(<LoginFlow client={s.client as any} browser={s.browser as any} onAuthenticated={() => {}}/>);
const dialog = (s: Setup, take: Take, more: Partial<Parameters<typeof Dialog>[0]> = {}) => mount(<Dialog s={s} take={take} {...more}/>);
const PASSKEY = auth['auth.passkey.signIn'], EMAIL_ME = auth['auth.emailCode.choice'], RECOVERY = auth['auth.login.useRecoveryCode'];
/** Presses the button or choice whose words start with `text`. */
async function press(host: HTMLElement, text: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.trim().startsWith(text));
  if (!button) throw new Error(`no button "${text}"`);
  await act(async () => button.click());
}
async function emailAndPassword(host: HTMLElement) {
  await input(host, '[name=email]', 'person@example.com');
  await input(host, '[name=password]', 'not-a-real-one');
  await act(async () => host.querySelector('form')!.requestSubmit());
}
const refusal = (host: HTMLElement) => host.querySelector('[data-refusal]')?.getAttribute('data-refusal') ?? null;
const proofs = (s: Setup) => s.finished.mock.calls.map(call => call[1]);
afterEach(() => { said.announced.mockClear(); said.cleared.mockClear(); vi.useRealTimers(); });

describe('a step alone does what it does inside the page', () => {
  const roads: ReadonlyArray<readonly [string, Take, (host: HTMLElement) => Promise<void>, SignInProof]> = [
    ['the passkey', { passkey: true }, async host => press(host, PASSKEY), { kind: 'passkey', attachment: 'platform' }],
    ['email and password, then the passkey', { password: true, second: true }, async host => { await emailAndPassword(host); await press(host, PASSKEY); }, { kind: 'passkey', attachment: 'platform' }],
    ['email and password, then the app’s code', { password: true, second: true }, async host => { await emailAndPassword(host); await input(host, '[name=code]', '123 456'); }, { kind: 'code', accountHasPasskey: true, address: 'person@example.com' }],
    ['email and password, then the app’s code on a device to remember', { password: true, second: true }, async host => { await emailAndPassword(host); await act(async () => host.querySelector<HTMLInputElement>('[name=remember_device]')!.click()); await input(host, '[name=code]', '123456'); }, { kind: 'code', accountHasPasskey: true, address: 'person@example.com' }],
    ['email and password, then a recovery code', { password: true, second: true }, async host => { await emailAndPassword(host); await press(host, RECOVERY); await input(host, '[name=code]', ' AAAA-BBBB '); await act(async () => host.querySelector('form')!.requestSubmit()); }, { kind: 'code', accountHasPasskey: true, address: 'person@example.com' }],
    ['email and password, then an emailed code', { password: true, second: true }, async host => { await emailAndPassword(host); await press(host, EMAIL_ME); await input(host, '[name=email-code]', '123456'); }, { kind: 'email', address: 'person@example.com' }]
  ];
  it.each(roads)('%s: the same requests in the same order', async (_name, take, walk, proof) => {
    const inPage = setup(), alone = setup();
    const first = await page(inPage);
    try { await walk(first.host); } finally { await unmount(first.root, first.host); }
    const other = await dialog(alone, take);
    try { await walk(other.host); } finally { await unmount(other.root, other.host); }
    expect(inPage.asked.length).toBeGreaterThan(1);
    expect(alone.asked).toEqual(inPage.asked);
    expect(proofs(alone)).toEqual([proof]);
  });

  it('draws the same forms', async () => {
    const inPage = setup(), alone = setup();
    const first = await page(inPage), other = await dialog(alone, { password: true, second: true });
    const same = (step: string) => {
      const [a, b] = [first.host, other.host].map(host => host.querySelector('form')!.outerHTML);
      expect(b, step).toBe(a);
    };
    try {
      same('email and password');
      for (const host of [first.host, other.host]) await emailAndPassword(host);
      same('the app’s code');
      for (const host of [first.host, other.host]) await press(host, RECOVERY);
      same('a recovery code');
      for (const host of [first.host, other.host]) await press(host, EMAIL_ME);
      expect(other.host.querySelector('[name=email-code]')).not.toBeNull();
      same('an emailed code');
    } finally { await unmount(first.root, first.host); await unmount(other.root, other.host); }
  });
});

describe('the passkey alone', () => {
  it('asks the site nothing until it is pressed, and tells only the screen that the person is signed in', async () => {
    const s = setup({ conditional: true });
    const { host, root } = await dialog(s, { passkey: true });
    try {
      expect(s.asked).toEqual([]);
      expect(host.querySelector('form, input')).toBeNull();
      await press(host, PASSKEY);
      expect(proofs(s)).toEqual([{ kind: 'passkey', attachment: 'platform' }]);
      // What the rest of the site is told, and what the help chat keeps, is the screen's to decide.
      expect(said.announced).not.toHaveBeenCalled();
      expect(said.cleared).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  });

  it('offers a passkey from the email box only to a screen that takes that too', async () => {
    const s = setup({ conditional: true });
    const { host, root } = await dialog(s, { password: true, emailBox: true });
    try {
      expect(s.asked).toEqual(['beginPasskeyLogin []', 'browser.authenticate conditional']);
      // The browser lists the passkey only in a box that says it takes one.
      expect(host.querySelector<HTMLInputElement>('[name=email]')!.autocomplete).toBe('username webauthn');
      const signal = (s.browser.authenticate.mock.calls[0]![1] as { signal?: AbortSignal }).signal!;
      await input(host, '[name=email]', 'p');
      expect(signal.aborted).toBe(true);
    } finally { await unmount(root, host); }
  });

  it('a closed prompt is said in the screen’s own words, and the button works again', async () => {
    const s = setup();
    s.browser.authenticate.mockRejectedValueOnce(new DOMException('x', 'NotAllowedError'));
    const { host, root } = await dialog(s, { passkey: true }, { words: r => `own words for ${r}` });
    try {
      await press(host, PASSKEY);
      expect(host.textContent).toContain('own words for passkey-closed');
      expect(s.finished).not.toHaveBeenCalled();
      await press(host, PASSKEY);
      expect(refusal(host)).toBeNull();
      expect(s.finished).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });

  it('closing the screen while the browser asks drops the prompt, and a late answer signs nobody in', async () => {
    const s = setup();
    let answer: (credential: unknown) => void = () => {};
    s.browser.authenticate.mockReturnValueOnce(new Promise(resolve => { answer = resolve; }) as never);
    const { host, root } = await dialog(s, { passkey: true });
    await press(host, PASSKEY);
    const before = s.browser.cancel.mock.calls.length;
    await unmount(root, host);
    expect(s.browser.cancel.mock.calls.length).toBeGreaterThan(before);
    await act(async () => answer(assertion));
    expect(s.client.completePasskeyLogin).not.toHaveBeenCalled();
    expect(s.finished).not.toHaveBeenCalled();
  });

  it('an answer that never reached the page may be a sign-in, so the help chat is cleared; a refusal keeps it', async () => {
    const s = setup();
    s.client.completePasskeyLogin.mockRejectedValueOnce(refused(401, 'AUTH_CREDENTIALS_INVALID')).mockRejectedValueOnce(new Error('offline'));
    const { host, root } = await dialog(s, { passkey: true });
    try {
      await press(host, PASSKEY);
      expect(said.cleared).not.toHaveBeenCalled();
      await press(host, PASSKEY);
      expect(said.cleared).toHaveBeenCalledOnce();
    } finally { await unmount(root, host); }
  });
});

describe('email and password alone', () => {
  it('a remembered browser is signed in by the password itself', async () => {
    const s = setup();
    s.client.beginLogin.mockResolvedValueOnce({ status: 'authenticated' } as never);
    const { host, root } = await dialog(s, { password: true });
    try {
      await emailAndPassword(host);
      expect(proofs(s)).toEqual([{ kind: 'device' }]);
      expect(host.querySelector<HTMLInputElement>('[name=password]')!.value).toBe('');
    } finally { await unmount(root, host); }
  });

  it('hands the second step to the screen, with the password gone and the address kept', async () => {
    const s = setup(), onSecondStep = vi.fn();
    const { host, root } = await dialog(s, { password: true }, { onSecondStep });
    try {
      await emailAndPassword(host);
      expect(onSecondStep).toHaveBeenCalledExactlyOnceWith({ status: 'mfa_required', challenge_token: TOKEN, available_methods: ALL });
      expect(host.querySelector<HTMLInputElement>('[name=email]')!.value).toBe('person@example.com');
      expect(host.querySelector<HTMLInputElement>('[name=password]')!.value).toBe('');
      expect(s.finished).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  });

  it('counts what the browser filled in without telling the page', async () => {
    const s = setup();
    const { host, root } = await dialog(s, { password: true });
    try {
      const value = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!;
      value.set!.call(host.querySelector('[name=email]'), ' person@example.com ');
      value.set!.call(host.querySelector('[name=password]'), 'not-a-real-one');
      await act(async () => host.querySelector('form')!.requestSubmit());
      expect(s.client.beginLogin.mock.calls).toEqual([['person@example.com', 'not-a-real-one']]);
    } finally { await unmount(root, host); }
  });

  it('asks nothing while a field is wrong, says why and puts the cursor there', async () => {
    const s = setup();
    const { host, root } = await dialog(s, { password: true });
    try {
      await act(async () => host.querySelector('form')!.requestSubmit());
      expect(host.textContent).toContain(auth['auth.password.required']);
      expect(document.activeElement).toBe(host.querySelector('[name=email]'));
      await input(host, '[name=email]', 'person@example.com');
      await act(async () => host.querySelector('form')!.requestSubmit());
      expect(document.activeElement).toBe(host.querySelector('[name=password]'));
      expect(s.asked).toEqual([]);
    } finally { await unmount(root, host); }
  });

  it.each([
    ['credentials', refused(401, 'AUTH_CREDENTIALS_INVALID')], ['password-tries', refused(429, 'MFA_RATE_LIMITED')], ['sign-in-failed', refused(503)], ['sign-in-failed', new Error('offline')],
    ['country', refused(451, 'COUNTRY_SERVICE_UNAVAILABLE')], ['bot-check-rejected', refused(403, 'TURNSTILE_REJECTED')], ['bot-check-unavailable', refused(503, 'TURNSTILE_UNAVAILABLE')]
  ] as const)('tells the screen the reason apart: %s', async (reason, failure) => {
    const s = setup();
    s.client.beginLogin.mockRejectedValueOnce(failure);
    const { host, root } = await dialog(s, { password: true });
    try {
      await emailAndPassword(host);
      expect(refusal(host)).toBe(reason);
      expect(host.querySelector<HTMLInputElement>('[name=password]')!.value).toBe('not-a-real-one');
    } finally { await unmount(root, host); }
  });

  it('one press at a time across the steps: a passkey pressed while the password is checked does nothing', async () => {
    const s = setup();
    s.client.beginLogin.mockReturnValueOnce(new Promise(() => {}) as never);
    const { host, root } = await dialog(s, { passkey: true, password: true });
    try {
      await emailAndPassword(host);
      const choice = [...host.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent!.startsWith(PASSKEY))!;
      expect(choice.disabled).toBe(true);
      expect(s.client.beginPasskeyLogin).not.toHaveBeenCalled();
    } finally { await unmount(root, host); }
  });
});

describe('the second step alone', () => {
  const open = async (s: Setup) => { const view = await dialog(s, { password: true, second: true }); await emailAndPassword(view.host); s.asked.length = 0; return view; };

  it('an emailed code: a wrong one empties the field and keeps the cursor, and the next one is sent', async () => {
    const s = setup();
    s.client.completeEmailSignInCode.mockRejectedValueOnce(refused(401, 'AUTH_CREDENTIALS_INVALID'));
    const { host, root } = await open(s);
    try {
      await press(host, EMAIL_ME);
      const field = () => host.querySelector<HTMLInputElement>('[name=email-code]')!;
      await input(host, '[name=email-code]', '000000');
      expect(refusal(host)).toBe('email-code');
      expect(field().value).toBe('');
      expect(document.activeElement).toBe(field());
      await input(host, '[name=email-code]', '123456');
      expect(s.client.completeEmailSignInCode.mock.calls).toEqual([[TOKEN, '000000'], [TOKEN, '123456']]);
      expect(proofs(s)).toEqual([{ kind: 'email', address: 'person@example.com' }]);
    } finally { await unmount(root, host); }
  });

  it('an emailed code: Back shows the other ways, and the choice reopens the same code without sending another', async () => {
    const s = setup();
    const { host, root } = await open(s);
    try {
      await press(host, EMAIL_ME);
      await click(host, auth['auth.emailCode.back']);
      expect(host.querySelector('[name=code]')).not.toBeNull();
      await press(host, EMAIL_ME);
      expect(host.querySelector('[name=email-code]')).not.toBeNull();
      expect(s.client.sendEmailSignInCode).toHaveBeenCalledExactlyOnceWith(TOKEN);
    } finally { await unmount(root, host); }
  });

  it.each([['email-code-limit', refused(429, 'MFA_RATE_LIMITED')], ['email-code-not-sent', refused(503)]] as const)('a code that could not be sent: %s', async (reason, failure) => {
    const s = setup();
    s.client.sendEmailSignInCode.mockRejectedValueOnce(failure);
    const { host, root } = await open(s);
    try {
      await press(host, EMAIL_ME);
      expect(refusal(host)).toBe(reason);
      expect(host.querySelector('[name=email-code]')).toBeNull();
    } finally { await unmount(root, host); }
  });

  it('a sign-in the site has ended offers only to start again, from the email and password', async () => {
    const s = setup();
    s.client.sendEmailSignInCode.mockRejectedValueOnce(refused(401, 'AUTH_CREDENTIALS_INVALID'));
    const { host, root } = await open(s);
    try {
      await press(host, EMAIL_ME);
      expect(host.textContent).toContain(auth['auth.emailCode.ended']);
      await click(host, auth['auth.emailCode.startAgain']);
      expect(host.querySelector<HTMLInputElement>('[name=email]')!.value).toBe('person@example.com');
      expect(refusal(host)).toBeNull();
    } finally { await unmount(root, host); }
  });

  it('the code and the sign-in end together after the code’s ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const s = setup();
    s.client.sendEmailSignInCode.mockResolvedValueOnce({ status: 'code_sent', expires_at: minutes(10), resend_after: null });
    const { host, root } = await open(s);
    try {
      await press(host, EMAIL_ME);
      await act(async () => { await vi.advanceTimersByTimeAsync(9 * 60_000); });
      expect(host.querySelector('[name=email-code]')).not.toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(61_000); });
      expect(host.textContent).toContain(auth['auth.emailCode.ended']);
    } finally { await unmount(root, host); }
  });

  it.each([['app-code', false, refused(401)], ['recovery-code', true, refused(401)], ['code-tries', false, refused(429)], ['code-not-checked', false, refused(503)]] as const)('a typed code: %s', async (reason, recovery, failure) => {
    const s = setup();
    s.client.completeLogin.mockRejectedValueOnce(failure);
    const { host, root } = await open(s);
    try {
      if (recovery) await press(host, RECOVERY);
      await input(host, '[name=code]', '123456');
      if (recovery) await act(async () => host.querySelector('form')!.requestSubmit());
      expect(refusal(host)).toBe(reason);
      expect(host.querySelector<HTMLInputElement>('[name=code]')!.value).toBe('');
      expect(document.activeElement).toBe(host.querySelector('[name=code]'));
      expect(said.cleared).toHaveBeenCalledTimes(reason === 'code-not-checked' ? 1 : 0);
    } finally { await unmount(root, host); }
  });

  it('a refused code gives the cursor back to its field, wherever it went while the answer was awaited', async () => {
    const s = setup();
    let refuse: (failure: unknown) => void = () => {};
    s.client.completeLogin.mockReturnValueOnce(new Promise((_, no) => { refuse = no; }) as never);
    const { host, root } = await open(s);
    try {
      await input(host, '[name=code]', '123456');
      // A browser takes the cursor away from a field that is switched off while the site checks; here it is moved by hand.
      const elsewhere = host.appendChild(document.createElement('button'));
      elsewhere.focus();
      expect(document.activeElement).toBe(elsewhere);
      await act(async () => refuse(refused(401)));
      expect(document.activeElement).toBe(host.querySelector('[name=code]'));
    } finally { await unmount(root, host); }
  });

  it('changing to a recovery code empties the field, and never asks to remember the device', async () => {
    const s = setup();
    const { host, root } = await open(s);
    try {
      await act(async () => host.querySelector<HTMLInputElement>('[name=remember_device]')!.click());
      await input(host, '[name=code]', '123');
      await press(host, RECOVERY);
      expect(host.querySelector<HTMLInputElement>('[name=code]')!.value).toBe('');
      expect(host.querySelector('[name=remember_device]')).toBeNull();
      await input(host, '[name=code]', 'AAAA-BBBB');
      await act(async () => host.querySelector('form')!.requestSubmit());
      expect(s.client.completeLogin.mock.calls).toEqual([[TOKEN, 'AAAA-BBBB']]);
    } finally { await unmount(root, host); }
  });

  it('a passkey closed after the password points to the emailed code only when the account may use one', async () => {
    for (const [methods, reason] of [[ALL, 'passkey-not-here-email-offered'], [['passkey', 'totp'], 'passkey-not-here']] as const) {
      const s = setup({ methods });
      s.browser.authenticate.mockRejectedValueOnce(new DOMException('x', 'NotAllowedError'));
      const { host, root } = await open(s);
      try {
        await press(host, PASSKEY);
        expect(s.asked[0]).toBe(`beginPasskeyLogin ${JSON.stringify([{ continuation_token: TOKEN }])}`);
        expect(refusal(host)).toBe(reason);
      } finally { await unmount(root, host); }
    }
  });
});

it('the page says every refusal in its own catalogue’s sentence', () => {
  const sentences: Readonly<Record<SignInRefusal, string>> = {
    'passkey-closed': auth['auth.passkey.cancelled'],
    'passkey-not-here': auth['auth.passkey.notOnThisDevice'],
    'passkey-not-here-email-offered': auth['auth.passkey.notOnThisDeviceEmail'].replace('{action}', EMAIL_ME),
    'credentials': auth['auth.login.signInFailed'],
    'password-tries': auth['auth.login.signInFailed'],
    'sign-in-failed': auth['auth.login.signInFailed'],
    'bot-check-rejected': auth['auth.botCheck.rejected'],
    'bot-check-unavailable': auth['auth.botCheck.unavailable'],
    'country': auth['auth.signUp.countryUnavailable'],
    'app-code': auth['auth.login.authenticationCodeRejected'],
    'recovery-code': auth['auth.login.recoveryCodeRejected'],
    'code-tries': auth['auth.login.tooManyAttempts'],
    'code-not-checked': auth['auth.login.verificationFailed'],
    'email-code': auth['auth.emailCode.wrong'],
    'email-code-tries': auth['auth.emailCode.tooManyTries'],
    'email-code-not-checked': auth['auth.emailCode.checkFailed'],
    'email-code-limit': auth['auth.emailCode.tooManyCodes'],
    'email-code-not-sent': auth['auth.emailCode.sendFailed']
  };
  for (const [reason, sentence] of Object.entries(sentences))
    expect(signInRefusalText(auth, reason as SignInRefusal), reason).toBe(sentence);
});
