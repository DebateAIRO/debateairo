import { describe, expect, it, vi } from 'vitest';
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Every path the alert code hands to node:fs/promises, so a test can prove which files it touched.
const touched = vi.hoisted(() => [] as string[]);
vi.mock('node:fs/promises', async original => {
  const real = await original<typeof import('node:fs/promises')>();
  const record = <F extends (...args: any[]) => any>(fn: F) => ((...args: any[]) => { touched.push(String(args[0])); if (args.length > 1 && typeof args[1] === 'string') touched.push(args[1]); return fn(...args); }) as F;
  const wrapped = { ...real, lstat: record(real.lstat), stat: record(real.stat), open: record(real.open), readFile: record(real.readFile), realpath: record(real.realpath), link: record(real.link), rename: record(real.rename) };
  return { ...wrapped, default: wrapped };
});

const alert = await import('../../deploy/' + 'preview-lifecycle/v1/alert.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');

const me = { uid: process.getuid!(), gid: process.getgid!() };
// Made-up example.invalid addresses only, never a real one and never a fingerprint of one. The real
// owner list lives only in the root-only server file /etc/debateai-v3-preview/lifecycle/owner-alert-digests.json.
const owner = ['owner', 'example.invalid'].join('@');
const secondOwner = ['second-owner', 'example.invalid'].join('@');
const stranger = ['stranger', 'example.invalid'].join('@');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const ownerList = (addresses: string[] = [owner]) => JSON.stringify({ version: 1, ownerSha256: addresses.map(digest) });
const unit = 'debateai-preview-api.service';
// The account-mail allow-list the alert used to read. It must never be touched again.
const ACCOUNT_ALLOW_LIST = 'preview-mail-recipient-installation';

/** A throwaway server: the lifecycle folders, the recipient file and the owner list, all owned by the test user. */
function server(recipient = `${owner}\n`, mode = 0o600, { list = ownerList() as string | null, listMode = 0o600 } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'lifecycle-alert-')));
  const lockRoot = join(base, 'lifecycle');
  const layout = { ...common.LAYOUT, ownerUid: me.uid, ownerGid: me.gid, lockRoot, alertRecipientPath: join(lockRoot, 'alert-recipient'), stateDir: join(base, 'state'),
    ownerAlertDigestsPath: join(lockRoot, 'owner-alert-digests.json') };
  mkdirSync(layout.lockRoot); chmodSync(layout.lockRoot, 0o755);
  mkdirSync(layout.stateDir); chmodSync(layout.stateDir, 0o700);
  if (list !== null) { writeFileSync(layout.ownerAlertDigestsPath, list); chmodSync(layout.ownerAlertDigestsPath, listMode); }
  writeFileSync(layout.alertRecipientPath, recipient); chmodSync(layout.alertRecipientPath, mode);
  return layout;
}
const gaveUp = { result: 'start-limit-hit', nRestarts: 3, activeState: 'failed', subState: 'failed' };
const restarting = { result: 'exit-code', nRestarts: 1, activeState: 'activating', subState: 'auto-restart' };
function harness(layout: any, overrides: Record<string, unknown> = {}) {
  const sent: string[] = [], logged: any[] = [];
  let clock = Date.parse('2026-10-09T10:00:00Z');
  const deps = {
    now: () => clock, readUnitState: async () => gaveUp,
    readJournal: async () => ['2026-10-09T09:59:58+0000 host node[1]: PREVIEW_API_STARTUP_REFUSED', '2026-10-09T09:59:59+0000 host systemd[1]: debateai-preview-api.service: Failed with result exit-code.'],
    sendmail: async (message: Buffer) => { sent.push(message.toString('utf8')); },
    log: (event: unknown) => logged.push(event), ...overrides
  };
  return { sent, logged, deps, advance: (ms: number) => { clock += ms; } };
}

describe('failure alert', () => {
  it('sends one plain message with the unit, both clocks and the redacted journal tail', async () => {
    const layout = server();
    const h = harness(layout);
    await alert.runAlert({ unit, layout, deps: h.deps });
    expect(h.sent).toHaveLength(1);
    const mail = h.sent[0]!, split = mail.indexOf('\r\n\r\n'), head = mail.slice(0, split), body = mail.slice(split + 4);
    expect(head.split('\r\n')).toEqual(expect.arrayContaining([`To: ${owner}`, 'From: noreply@dezbatere.ro', `Subject: Preview: ${unit} gave up after 3 restarts`, 'Content-Type: text/plain; charset=UTF-8', 'Auto-Submitted: auto-generated']));
    expect(body).toContain('systemd gave up after 3 automatic restarts (start limit reached)');
    expect(body).toContain(`Unit: ${unit}`);
    expect(body).toContain('Time (UTC): 2026-10-09 10:00:00 UTC');
    expect(body).toContain('Time (Bucharest): 2026-10-09 13:00:00');
    expect(body).toContain('PREVIEW_API_STARTUP_REFUSED');
    expect(h.logged).toEqual([{ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit }]);
    expect(JSON.stringify(h.logged)).not.toContain(owner);
    const state = readdirSync(join(layout.stateDir, 'alert-state'));
    expect(state).toHaveLength(1);
    expect(statSync(join(layout.stateDir, 'alert-state', state[0]!)).mode & 0o777).toBe(0o600);
  });

  it('reads the failed unit\'s Result, NRestarts and state with systemctl show, argv only, no shell', async () => {
    const seen: any[] = [];
    const run = async (argv: string[], options: any) => { seen.push({ argv, options }); return { code: 0, timedOut: false, overflow: false, stdout: Buffer.from('Result=start-limit-hit\nNRestarts=3\nActiveState=failed\nSubState=failed\n'), stderr: Buffer.alloc(0) }; };
    await expect(alert.readUnitState(unit, { layout: common.LAYOUT, run })).resolves.toEqual(gaveUp);
    expect(seen[0].argv).toEqual(['/usr/bin/systemctl', 'show', unit, '--property=Result,NRestarts,ActiveState,SubState', '--no-pager']);
    expect(seen[0].options.env).toEqual({});
    const odd = async () => ({ code: 0, timedOut: false, overflow: false, stdout: Buffer.from('Result=x y\nNRestarts=3\n'), stderr: Buffer.alloc(0) });
    await expect(alert.readUnitState(unit, { layout: common.LAYOUT, run: odd })).resolves.toBeNull();
    await expect(alert.readUnitState(unit, { layout: common.LAYOUT, run: async () => ({ code: 1, timedOut: false, overflow: false, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }) })).resolves.toBeNull();
  });

  it('does not email while systemd is still restarting the unit after a crash, and does not use up the 30 minutes', async () => {
    const layout = server();
    const h = harness(layout, { readUnitState: async () => restarting });
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SKIPPED', unit, state: 'restarting', restarts: 1 });
    expect(h.sent).toEqual([]);
    expect(existsSync(join(layout.stateDir, 'alert-state'))).toBe(false);
  });

  // RestartMode=direct: systemd never starts OnFailure= on an automatic restart, so a crash-count
  // email could never fire. There is no such option; self-healing crashes are seen in the journal.
  it('never emails while systemd is still restarting the unit, however many restarts so far', async () => {
    const layout = server();
    const h = harness(layout, { readUnitState: async () => ({ ...restarting, nRestarts: 50 }) });
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SKIPPED', unit, state: 'restarting', restarts: 50 });
    expect(h.sent).toEqual([]);
    expect(alert.classifyFailure({ ...restarting, nRestarts: 99 })).toEqual({ kind: 'restarting', send: false, restarts: 99 });
  });

  it('still emails when the unit state cannot be read (an alert must not be lost)', async () => {
    const layout = server();
    const h = harness(layout, { readUnitState: async () => null });
    await alert.runAlert({ unit, layout, deps: h.deps });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]).toContain(`Subject: Preview: ${unit} failed`);
    expect(h.sent[0]).toContain('could not be read');
  });

  it('words a unit that fails with no automatic restart (backup, team unlock) plainly', () => {
    expect(alert.classifyFailure({ result: 'exit-code', nRestarts: 0, activeState: 'failed', subState: 'failed' })).toEqual({ kind: 'gave-up', send: true, restarts: 0, result: 'exit-code' });
    const text = alert.composeAlert({ unit: 'debateai-preview-backup.service', at: new Date('2026-01-15T10:00:00Z'), lines: [], from: 'noreply@dezbatere.ro', to: owner, failure: { kind: 'gave-up', send: true, restarts: 0, result: 'exit-code' } }).toString();
    expect(text).toContain('Subject: Preview: debateai-preview-backup.service failed and stayed down');
    expect(text).toContain('result: exit-code');
  });

  it('takes the unit or a test send from the command line, nothing else (no repeated-crash option)', () => {
    expect(alert.parseAlertArgs(['--unit', unit])).toEqual({ unit, test: false });
    expect(alert.parseAlertArgs(['--test'])).toEqual({ unit: 'debateai-preview-alert-test.service', test: true });
    for (const argv of [[], ['--unit'], ['--unit', unit, '--crash-alert-after', '3'], ['--unit', unit, '--crash-alert-after', '0'], ['--unit', unit, '--extra'], ['--test', '--unit', unit]]) expect(alert.parseAlertArgs(argv)).toBeNull();
  });

  it('a test send ignores the unit state and says plainly that nothing failed', async () => {
    const layout = server();
    const h = harness(layout, { readUnitState: async () => { throw new Error('must not be asked'); } });
    await expect(alert.runAlert({ unit: 'debateai-preview-alert-test.service', test: true, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: 'debateai-preview-alert-test.service' });
    expect(h.sent[0]).toContain('Subject: Preview: test alert (nothing failed)');
  });

  it('uses winter time for Bucharest outside daylight saving', () => {
    const text = alert.composeAlert({ unit, at: new Date('2026-01-15T10:00:00Z'), lines: [], from: 'noreply@dezbatere.ro', to: owner }).toString();
    expect(text).toContain('Time (Bucharest): 2026-01-15 12:00:00');
  });

  it('rate-limits to one message per unit per 30 minutes, per unit', async () => {
    const layout = server();
    const h = harness(layout);
    await alert.runAlert({ unit, layout, deps: h.deps });
    h.advance(29 * 60 * 1000);
    await alert.runAlert({ unit, layout, deps: h.deps });
    expect(h.sent).toHaveLength(1);
    expect(h.logged[1]).toMatchObject({ event: 'PREVIEW_LIFECYCLE_ALERT_SUPPRESSED', unit });
    await alert.runAlert({ unit: 'debateai-preview-ui.service', layout, deps: h.deps });
    expect(h.sent).toHaveLength(2);
    h.advance(60 * 1000 + 1);
    await alert.runAlert({ unit, layout, deps: h.deps });
    expect(h.sent).toHaveLength(3);
  });

  it('logs its own MAIL_FAILED line with the sendmail exit, and keeps the next alert allowed', async () => {
    const layout = server();
    const run = async () => ({ code: 75, signal: null, timedOut: false, overflow: false, stdout: Buffer.alloc(0), stderr: Buffer.from('temporary failure') });
    const h = harness(layout, { sendmail: (bytes: Buffer) => alert.submitMail(bytes, { layout, run }) });
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED', unit, reason: 'MAIL_FAILED', exitCode: 75, signal: null, timedOut: false });
    expect(h.logged).toEqual([{ event: 'PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED', unit, reason: 'MAIL_FAILED', exitCode: 75, signal: null, timedOut: false }]);
    expect(existsSync(join(layout.stateDir, 'alert-state'))).toBe(false);
    const g = harness(server(), { sendmail: async () => { throw new Error('postfix down'); } });
    await expect(alert.runAlert({ unit, layout, deps: g.deps })).resolves.toMatchObject({ event: 'PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED', reason: 'MAIL_FAILED' });
  });

  it.each([
    ['two addresses', `${owner}, ${stranger}\n`],
    ['a header injection', `${owner}\r\nBcc: ${stranger}\n`],
    ['two lines', `${owner}\n${stranger}\n`],
    ['an address that is not on the owner list', `${stranger}\n`],
    ['no address', '\n']
  ])('refuses a recipient file with %s', async (_name, text) => {
    const layout = server(text);
    const h = harness(layout);
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toMatchObject({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', reason: 'RECIPIENT_REFUSED' });
    expect(h.sent).toEqual([]);
  });

  it('names the mode when the recipient file is readable by others (an editor that saves by rename can do that)', async () => {
    const layout = server(`${owner}\n`, 0o644);
    const h = harness(layout);
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit, reason: 'RECIPIENT_FILE_MODE_REFUSED', mode: '0644' });
    expect(h.sent).toEqual([]);
  });

  it.each(['x\r\nBcc: y.service', '../etc/passwd', '', 'debateai preview.service'])('refuses unit name %j', async name => {
    const layout = server();
    const h = harness(layout);
    await expect(alert.runAlert({ unit: name, layout, deps: h.deps })).resolves.toMatchObject({ reason: 'UNIT_REFUSED' });
    expect(h.sent).toEqual([]);
  });

  it.each([
    ['database URL password', 'connect postgresql://debateai_prod_staff_recovery:3f9a2b@127.0.0.1:5434/debateai', 'connect postgresql://[REDACTED]@127.0.0.1:5434/debateai'],
    ['key=value secret', 'PASSWORD=hunter2 token: abc123 api_key="zzz"', 'PASSWORD=[REDACTED] token: [REDACTED] api_key="[REDACTED]"'],
    ['bearer header', 'Authorization: Bearer abc.def.ghi', 'Authorization: [REDACTED]'],
    ['email address', 'sent to someone@example.org ok', 'sent to [EMAIL] ok'],
    ['public IPv4 but not loopback', 'from 203.0.113.7 to 127.0.0.1:3101', 'from [IP] to 127.0.0.1:3101'],
    ['long hex', `sha ${'ab'.repeat(32)} done`, 'sha [HEX] done'],
    ['random token', 'cookie-free value Zx9qL2mN8pR4tV6wY1aB3cD5eF7gH0jK end', 'cookie-free value [TOKEN] end'],
    ['JWT', 'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl x', 'jwt [REDACTED] x'],
    ['a JSON password', '{"password":"hunter2pass"}', '{"password":"[REDACTED]"}'],
    ['a JSON token', '{"token":"tok_live_abc"}', '{"token":"[REDACTED]"}'],
    ['a JSON session and DSN with spaces', '{"session": "s%3Aabc", "dsn" : "postgres://u:p@h/db"}', '{"session": "[REDACTED]", "dsn" : "[REDACTED]"}'],
    ['DB_PASSWORD=', 'DB_PASSWORD=hunter2pass', 'DB_PASSWORD=[REDACTED]'],
    ['PGPASSWORD=', 'PGPASSWORD=hunter2pass psql', 'PGPASSWORD=[REDACTED] psql'],
    ['client_secret=', 'client_secret=abc123&grant_type=client_credentials', 'client_secret=[REDACTED]&grant_type=client_credentials'],
    ['access_token=', 'access_token=ya29.a0AfH6', 'access_token=[REDACTED]'],
    ['NETOPIA_API_KEY=', 'NETOPIA_API_KEY=nk_9fA2', 'NETOPIA_API_KEY=[REDACTED]'],
    ['an x-api-key header', 'x-api-key: abc123', 'x-api-key: [REDACTED]'],
    ['a token-only URL userinfo', 'clone https://ghp_abc123@github.example/x', 'clone https://[REDACTED]@github.example/x'],
    ['a Basic credential', 'header Basic dXNlcjpwYXNzd29yZA== sent', 'header Basic [REDACTED] sent'],
    ['long hex right after an underscore', `digest_${'ab'.repeat(32)} ok`, 'digest_[HEX] ok'],
    ['a padded base64 blob', 'blob dGhpcyBpcyBhIHNlY3JldCB2YWx1ZSBmb3IgdGVzdHM= end', 'blob [TOKEN] end'],
    ['a base64 blob with + and /', 'blob ab+/CDef0123456789ab+/CDef0123456789xy== end', 'blob [TOKEN] end'],
    ["a single-quoted password=", "password='hunter2 pass' ok", "password='[REDACTED]' ok"],
    ["a single-quoted PGPASSWORD=", "PGPASSWORD='hunter2' psql", "PGPASSWORD='[REDACTED]' psql"],
    ['an SQL PASSWORD literal', "ALTER ROLE r PASSWORD 'hunter2' VALID UNTIL 'x'", "ALTER ROLE r PASSWORD '[REDACTED]' VALID UNTIL 'x'"],
    ['an SQL PASSWORD literal in double quotes', 'ALTER ROLE r PASSWORD "hunter2" ok', 'ALTER ROLE r PASSWORD "[REDACTED]" ok'],
    ['a --password flag with a space', 'tool --password hunter2 --verbose', 'tool --password [REDACTED] --verbose'],
    ['a --db-password flag with a quoted value', "tool --db-password 'a b' --verbose", "tool --db-password '[REDACTED]' --verbose"],
    ['a -p flag with a word', 'mysql -u root -p hunter2 db', 'mysql -u root -p [REDACTED] db'],
    ['URL-encoded JSON', 'body=%7B%22password%22%3A%22hunter2%22%7D', 'body={"password":"[REDACTED]"}'],
    ['malformed percent escapes next to an encoded secret', 'q=%E0%A4%22password%22%3A%22hunter2%22 %zz', 'q=%E0%A4"password":"[REDACTED]" %zz'],
    ['URL userinfo with spaces', 'connect postgres://user:pa ss@db.internal/x', 'connect postgres://[REDACTED]@db.internal/x'],
    ['an encoded slash or @ in a URL password (checked before decoding)', 'a postgres://u:p%2Fss@db.internal/x b postgres://u:p%40ss@db.internal/y', 'a postgres://[REDACTED]@db.internal/x b postgres://[REDACTED]@db.internal/y'],
    ['a JSON password with spaces', '{"password": "a b c"}', '{"password": "[REDACTED]"}'],
    ['a JSON password with escaped quotes', '{"password":"a\\"b","x":1}', '{"password":"[REDACTED]","x":1}'],
    ['a JSON password cut before its closing quote', '{"password": "abc', '{"password": "[REDACTED]']
  ])('redacts %s', (_name, line, expected) => {
    expect(alert.redactLine(line)).toBe(expected);
  });

  it('keeps ordinary unit names, release folders and codes readable', () => {
    const line = 'debateai-preview-ui.service: /opt/debateai-v3-preview/releases/auth-dev-candidate-556d79afe7b4-task12-v1-ui PREVIEW_UI_STARTUP_REFUSED';
    expect(alert.redactLine(line)).toBe(line);
  });

  it.each([
    'debateai-preview-api.service: Main process exited, code=exited, status=1/FAILURE',
    'Started debateai-preview-api.service - DebateAI V3 private preview API.',
    '{"event":"PREVIEW_LIFECYCLE_PRESTART_READY","service":"api","registerVersion":"12","verifyMs":12000,"totalMs":13500}',
    'password reset email queued; token bucket refilled after 30s',
    'Consumed 1.234s CPU time, 120.5M memory peak.',
    'pg_isready -h /run/debateai-v3-preview/postgresql -p 5434 accepting connections',
    'mkdir -p /var/backups/debateai-v3-preview done'
  ])('leaves ordinary log text alone: %s', line => {
    expect(alert.redactLine(line)).toBe(line);
  });

  it('never shows the start of a secret token cut at the examined-length limit', () => {
    // Ten long tokens shrink to [TOKEN] each, so the cut tail would land inside the 300 characters shown.
    const secret = ['skZx9qL2mN8pR4tV6wY', '1aB3cD5eF7gH0jKLmNoP'].join('');
    const line = `${`${'xY3'.repeat(66)}xY `.repeat(10)}abcdefghijklmnopq ${secret}`;
    expect(line.indexOf(secret)).toBe(2028);
    const shown = alert.redactLine(line);
    expect(shown).not.toContain(secret.slice(0, 6));
    expect(shown).toBe(`${'[TOKEN] '.repeat(10)}abcdefghijklmnopq`);
  });

  it.each([
    ['a_ run', 'a_'.repeat(1024)],
    ['escaped quotes after a JSON key', `"password":"${'\\"'.repeat(1020)}`],
    ['URL userinfo without @', `postgres://${'a '.repeat(1020)}`],
    ['repeated schemes', 'a://'.repeat(512)],
    ['percent escapes', '%22'.repeat(682)],
    ['malformed percent escapes', '%E0'.repeat(682)],
    ['password words', 'password '.repeat(227)],
    ['password flags', '--password '.repeat(186)],
    ['-p flags', '-p '.repeat(682)],
    ['open single quotes', "password='".repeat(204)],
    ['a long address-like run', 'a.'.repeat(1024)]
  ])('stays under 50 ms on a hostile 2048-character line: %s', (_name, line) => {
    alert.redactLine(line);
    const started = performance.now();
    alert.redactLine(line.slice(0, 2048));
    expect(performance.now() - started).toBeLessThan(50);
  });

  it('stays fast on a hostile, very long identifier', () => {
    const started = Date.now();
    alert.redactLine(`${'a_'.repeat(30000)}password`);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('strips control characters and bounds each line', () => {
    expect(alert.redactLine(`q\u0007r${'x'.repeat(500)}`)).toBe(`qr${'x'.repeat(298)}`);
    expect(alert.redactLine('a\u001b[31mred')).toBe('a[31mred');
  });

  it('submits through sendmail with recipients taken from the headers, never from argv', async () => {
    const seen: any[] = [];
    const run = async (argv: string[], options: any) => { seen.push({ argv, options }); return { code: 0, timedOut: false, overflow: false, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }; };
    await alert.submitMail(Buffer.from(`To: ${owner}\r\n\r\nx`), { layout: common.LAYOUT, run });
    // -odi: deliver before sendmail exits, so the process-group kill after exit cannot cut a background delivery.
    expect(seen[0].argv).toEqual(['/usr/sbin/sendmail', '-t', '-i', '-odi', '-f', 'noreply@dezbatere.ro']);
    expect(seen[0].argv.join(' ')).not.toContain(owner);
    expect(seen[0].options.env).toEqual({ PATH: '/usr/sbin:/usr/bin:/bin' });
    await expect(alert.submitMail(Buffer.from('x'), { layout: common.LAYOUT, run: async () => ({ code: 75, timedOut: false, overflow: false, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }) })).rejects.toThrow();
  });

  it('reads the one owner fingerprint only from its own root-only owner list (0600 or 0400)', async () => {
    const layout = server(`${owner}\n`, 0o600, { listMode: 0o400 });
    const digests = await alert.loadOwnerDigests({ layout });
    expect([...digests]).toEqual([digest(owner)]);
    expect(common.LAYOUT.ownerAlertDigestsPath).toBe('/etc/debateai-v3-preview/lifecycle/owner-alert-digests.json');
  });

  it('carries no address list of its own in the source tree, and no trace of the account-mail allow-list', () => {
    const source = readFileSync(new URL('../../deploy/preview-lifecycle/v1/alert.mjs', import.meta.url), 'utf8');
    const layoutSource = readFileSync(new URL('../../deploy/preview-lifecycle/v1/common.mjs', import.meta.url), 'utf8');
    expect(source).not.toMatch(/recipient-bindings|[0-9a-f]{64}/);
    for (const text of [source, layoutSource]) expect(text).not.toMatch(/preview-mail\/|preview-mail-recipient-installation|mailRecipientInstallationPath|recipientPolicyFromInstallation/);
    expect(Object.keys(common.LAYOUT)).not.toContain('mailRecipientInstallationPath');
  });

  it('never opens or even looks at the account-mail allow-list file, even when one sits next door', async () => {
    const layout = server();
    // A planted allow-list beside the owner list, and the old layout key pointing at it.
    const planted = join(layout.lockRoot, `${ACCOUNT_ALLOW_LIST}.json`);
    writeFileSync(planted, '{}'); chmodSync(planted, 0o600);
    const legacy = { ...layout, mailRecipientInstallationPath: planted };
    touched.length = 0;
    const h = harness(legacy);
    await alert.runAlert({ unit, layout: legacy, deps: h.deps });
    await alert.runAlert({ unit: alert.TEST_UNIT, test: true, layout: server(), deps: h.deps });
    expect(h.sent).toHaveLength(2);
    expect(touched).toContain(layout.ownerAlertDigestsPath);
    expect(touched).toContain(layout.alertRecipientPath);
    expect(touched.filter(path => path.includes(ACCOUNT_ALLOW_LIST) || path.startsWith('/etc/debateai/'))).toEqual([]);
  });

  it.each([
    ['missing', { list: null }],
    ['readable by others', { listMode: 0o644 }],
    ['readable by its group', { listMode: 0o640 }],
    ['executable', { listMode: 0o700 }],
    ['empty', { list: '' }],
    ['not JSON', { list: '{"version":1,"ownerSha256":' }],
    ['another version', { list: JSON.stringify({ version: 2, ownerSha256: [digest(owner)] }) }],
    ['a version written as text', { list: JSON.stringify({ version: '1', ownerSha256: [digest(owner)] }) }],
    ['an extra key', { list: JSON.stringify({ version: 1, ownerSha256: [digest(owner)], to: owner }) }],
    ['a duplicate key', { list: `{"version":1,"ownerSha256":["${'0'.repeat(64)}"],"ownerSha256":["${digest(owner)}"]}` }],
    ['an empty list', { list: JSON.stringify({ version: 1, ownerSha256: [] }) }],
    ['two fingerprints, even with the owner\'s among them', { list: ownerList([owner, secondOwner]) }],
    ['three fingerprints', { list: ownerList([owner, secondOwner, stranger]) }],
    ['a fingerprint that is not a string', { list: JSON.stringify({ version: 1, ownerSha256: [1] }) }],
    ['the same fingerprint twice', { list: JSON.stringify({ version: 1, ownerSha256: [digest(owner), digest(owner)] }) }],
    ['an upper-case fingerprint', { list: JSON.stringify({ version: 1, ownerSha256: [digest(owner).toUpperCase()] }) }],
    ['a short fingerprint', { list: JSON.stringify({ version: 1, ownerSha256: [digest(owner).slice(1)] }) }],
    ['a plain address instead of a fingerprint', { list: JSON.stringify({ version: 1, ownerSha256: [owner] }) }],
    ['over 1 KiB', { list: `${ownerList()}${' '.repeat(1024)}` }]
  ])('sends nothing and logs its own reason when the owner list is %s', async (_name, options) => {
    const layout = server(`${owner}\n`, 0o600, options as any);
    const h = harness(layout);
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit, reason: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    expect(h.sent).toEqual([]);
  });

  it('refuses a recipient whose fingerprint is not on the owner list, even when the list is otherwise perfect', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: ownerList([secondOwner]) });
    const h = harness(layout);
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit, reason: 'RECIPIENT_REFUSED' });
    expect(h.sent).toEqual([]);
    expect(JSON.stringify(h.logged)).not.toContain(owner);
    expect(JSON.stringify(h.logged)).not.toContain(digest(owner));
  });

  it('a test send also needs the owner list (README step 2 test)', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: null });
    const h = harness(layout);
    await expect(alert.runAlert({ unit: alert.TEST_UNIT, test: true, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit: alert.TEST_UNIT, reason: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    expect(h.sent).toEqual([]);
  });

  it('refuses an owner list reached through a symlink, with a second link, in a folder others can write, or owned by someone else', async () => {
    const linked = server();
    const elsewhere = join(linked.stateDir, 'list.json');
    writeFileSync(elsewhere, ownerList()); chmodSync(elsewhere, 0o600);
    // The real list moved away, a symlink in its place.
    const { unlinkSync } = await import('node:fs');
    unlinkSync(linked.ownerAlertDigestsPath); symlinkSync(elsewhere, linked.ownerAlertDigestsPath);
    await expect(alert.loadOwnerDigests({ layout: linked })).rejects.toMatchObject({ code: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    const twoLinks = server();
    linkSync(twoLinks.ownerAlertDigestsPath, join(twoLinks.stateDir, 'second-name.json'));
    await expect(alert.loadOwnerDigests({ layout: twoLinks })).rejects.toMatchObject({ code: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    const open = server();
    chmodSync(open.lockRoot, 0o777);
    await expect(alert.loadOwnerDigests({ layout: open })).rejects.toMatchObject({ code: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    chmodSync(open.lockRoot, 0o775);
    await expect(alert.loadOwnerDigests({ layout: open })).rejects.toMatchObject({ code: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    const other = server();
    await expect(alert.loadOwnerDigests({ layout: { ...other, ownerUid: me.uid + 1 } })).rejects.toMatchObject({ code: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    await expect(alert.loadOwnerDigests({ layout: { ...other, ownerGid: me.gid + 1 } })).rejects.toMatchObject({ code: 'OWNER_ALERT_LIST_UNAVAILABLE' });
  });
});

describe('owner list install helper (alert.mjs --install-owner-list)', () => {
  /** Runs the helper with its real output path (process.stdout) and captures both streams. */
  async function install(layout: any, deps: Record<string, unknown> = {}) {
    const out: string[] = [], err: string[] = [];
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: any) => { out.push(String(chunk)); return true; }) as any);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(((chunk: any) => { err.push(String(chunk)); return true; }) as any);
    try { return { result: await alert.installOwnerList({ layout, deps }), out: out.join(''), err: err.join('') }; } finally { stdout.mockRestore(); stderr.mockRestore(); }
  }
  const neverShows = (text: string) => {
    for (const secret of [owner, digest(owner), secondOwner, digest(secondOwner), 'example.invalid']) expect(text).not.toContain(secret);
    expect(text).not.toMatch(/[0-9a-f]{64}|@/i);
  };

  it('is its own command-line form, with nothing else on the line', () => {
    expect(alert.parseAlertArgs(['--install-owner-list'])).toEqual({ installOwnerList: true });
    for (const argv of [['--install-owner-list', owner], ['--install-owner-list', '--test'], ['--unit', unit, '--install-owner-list']]) expect(alert.parseAlertArgs(argv)).toBeNull();
  });

  it('builds the list from the recipient file, root-only 0600, and prints only a fixed code and the mode', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: null });
    const { result, out, err } = await install(layout);
    expect(result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_INSTALLED', mode: '0600' });
    expect(out).toBe('{"event":"PREVIEW_LIFECYCLE_OWNER_LIST_INSTALLED","mode":"0600"}\n');
    expect(err).toBe('');
    neverShows(out);
    const stat = statSync(layout.ownerAlertDigestsPath);
    expect([stat.mode & 0o777, stat.uid, stat.gid, stat.nlink]).toEqual([0o600, me.uid, me.gid, 1]);
    expect(JSON.parse(readFileSync(layout.ownerAlertDigestsPath, 'utf8'))).toEqual({ version: 1, ownerSha256: [digest(owner)] });
    // No temporary file left behind next to it.
    expect(readdirSync(layout.lockRoot).sort()).toEqual(['alert-recipient', 'owner-alert-digests.json']);
    // And the alert now sends to that owner.
    const h = harness(layout);
    await alert.runAlert({ unit, layout, deps: h.deps });
    expect(h.sent).toHaveLength(1);
  });

  it('a second run with the same recipient changes nothing and says so', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: null });
    await install(layout);
    const before = statSync(layout.ownerAlertDigestsPath);
    const { result, out, err } = await install(layout);
    expect(result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_ALREADY_INSTALLED', mode: '0600' });
    expect(err).toBe('');
    neverShows(out);
    expect(statSync(layout.ownerAlertDigestsPath).ino).toBe(before.ino);
  });

  it('never replaces a list that holds a different owner, and never says whose', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: ownerList([secondOwner]) });
    const original = readFileSync(layout.ownerAlertDigestsPath);
    const { result, out, err } = await install(layout);
    expect(result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: 'OWNER_ALERT_LIST_EXISTS' });
    neverShows(out); expect(err).toBe('');
    expect(readFileSync(layout.ownerAlertDigestsPath)).toEqual(original);
  });

  it.each([
    ['readable by others', `${owner}\n`, 0o644, { reason: 'RECIPIENT_FILE_MODE_REFUSED', mode: '0644' }],
    ['read-only (0400)', `${owner}\n`, 0o400, { reason: 'RECIPIENT_FILE_MODE_REFUSED', mode: '0400' }],
    ['holding two addresses', `${owner}, ${secondOwner}\n`, 0o600, { reason: 'RECIPIENT_REFUSED' }],
    ['holding a header injection', `${owner}\r\nBcc: ${secondOwner}\n`, 0o600, { reason: 'RECIPIENT_REFUSED' }],
    ['empty', '', 0o600, { reason: 'RECIPIENT_REFUSED' }]
  ])('writes nothing when the recipient file is %s', async (_name, text, mode, expected) => {
    const layout = server(text, mode, { list: null });
    const { result, out, err } = await install(layout);
    expect(result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', ...expected });
    neverShows(out); expect(err).toBe('');
    expect(existsSync(layout.ownerAlertDigestsPath)).toBe(false);
    expect(readdirSync(layout.lockRoot)).toEqual(['alert-recipient']);
  });

  it('writes nothing when the recipient file is a symlink, has a second link, or is missing', async () => {
    const linked = server(`${owner}\n`, 0o600, { list: null });
    const target = join(linked.stateDir, 'recipient');
    writeFileSync(target, `${owner}\n`); chmodSync(target, 0o600);
    const { unlinkSync } = await import('node:fs');
    unlinkSync(linked.alertRecipientPath); symlinkSync(target, linked.alertRecipientPath);
    const twoLinks = server(`${owner}\n`, 0o600, { list: null });
    linkSync(twoLinks.alertRecipientPath, join(twoLinks.stateDir, 'recipient-copy'));
    const missing = server(`${owner}\n`, 0o600, { list: null });
    unlinkSync(missing.alertRecipientPath);
    for (const layout of [linked, twoLinks, missing]) {
      const { result, out, err } = await install(layout);
      expect(result).toMatchObject({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED' });
      expect(['RECIPIENT_REFUSED', 'RECIPIENT_FILE_MODE_REFUSED']).toContain(result.reason);
      neverShows(out); expect(err).toBe('');
      expect(existsSync(layout.ownerAlertDigestsPath)).toBe(false);
    }
  });

  it('writes nothing in a folder others can write, and never writes through a symlink left at the list path', async () => {
    // The recipient file in a safe folder of its own, so the list folder's own check is what refuses.
    const open = server(`${owner}\n`, 0o600, { list: null });
    const safe = join(open.stateDir, 'recipient-folder');
    mkdirSync(safe); chmodSync(safe, 0o755);
    const listFolder = join(open.stateDir, 'list-folder');
    mkdirSync(listFolder); chmodSync(listFolder, 0o777);
    const split = { ...open, alertRecipientPath: join(safe, 'alert-recipient'), ownerAlertDigestsPath: join(listFolder, 'owner-alert-digests.json') };
    writeFileSync(split.alertRecipientPath, `${owner}\n`); chmodSync(split.alertRecipientPath, 0o600);
    const first = await install(split);
    expect(first.result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: 'OWNER_ALERT_LIST_WRITE_REFUSED' });
    neverShows(first.out); expect(first.err).toBe('');
    expect(readdirSync(listFolder)).toEqual([]);
    const trap = server(`${owner}\n`, 0o600, { list: null });
    const victim = join(trap.stateDir, 'victim.json');
    symlinkSync(victim, trap.ownerAlertDigestsPath);
    const second = await install(trap);
    expect(second.result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    neverShows(second.out); expect(second.err).toBe('');
    expect(existsSync(victim)).toBe(false);
  });

  it('never overwrites a list that appears between its check and its link, and leaves no temporary file', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: null });
    const racer = async () => { writeFileSync(layout.ownerAlertDigestsPath, ownerList([secondOwner])); chmodSync(layout.ownerAlertDigestsPath, 0o600); throw Object.assign(new Error('exists'), { code: 'EEXIST' }); };
    const { result, out, err } = await install(layout, { link: racer });
    expect(result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: 'OWNER_ALERT_LIST_EXISTS' });
    neverShows(out); expect(err).toBe('');
    expect(JSON.parse(readFileSync(layout.ownerAlertDigestsPath, 'utf8')).ownerSha256).toEqual([digest(secondOwner)]);
    expect(readdirSync(layout.lockRoot).sort()).toEqual(['alert-recipient', 'owner-alert-digests.json']);
  });

  it('says the list was written when only the clean-up after the link failed (never "nothing was written")', async () => {
    const layout = server(`${owner}\n`, 0o600, { list: null });
    const { result, out, err } = await install(layout, { unlink: async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } });
    expect(result).toEqual({ event: 'PREVIEW_LIFECYCLE_OWNER_LIST_FAILED', reason: 'OWNER_ALERT_LIST_INSTALLED_CLEANUP_FAILED' });
    neverShows(out); expect(err).toBe('');
    expect(existsSync(layout.ownerAlertDigestsPath)).toBe(true);
    // The leftover second name makes the list unusable (two links): the alert refuses, never sends elsewhere.
    const h = harness(layout);
    await expect(alert.runAlert({ unit, layout, deps: h.deps })).resolves.toMatchObject({ reason: 'OWNER_ALERT_LIST_UNAVAILABLE' });
    expect(h.sent).toEqual([]);
  });
});

describe('spending-gate notices', () => {
  const halted = 'debateai-preview-notice@gate-halted-provider_unreachable.service';
  const mismatch = 'debateai-preview-notice@gate-addresses-mismatch.service';
  const notMe = { readUnitState: async () => { throw new Error('a notice never asks systemd for a unit state'); } };

  it('takes only the two notice kinds with a lowercase code', () => {
    expect(alert.parseAlertArgs(['--notice', 'gate-halted-provider_unreachable'])).toEqual({ unit: halted, test: false, notice: { kind: 'gate-halted', code: 'provider_unreachable', unit: halted } });
    expect(alert.parseAlertArgs(['--notice', 'gate-addresses-mismatch'])).toMatchObject({ unit: mismatch, notice: { kind: 'gate-addresses', code: 'mismatch' } });
    for (const argv of [['--notice'], ['--notice', 'gate-halted-'], ['--notice', 'gate-halted-PROVIDER'], ['--notice', 'gate-halted-a b'], ['--notice', 'gate-halted-x.service'],
      ['--notice', 'other-kind-x'], ['--notice', 'gate-halted-x', '--unit', unit], ['--notice', `gate-halted-${'x'.repeat(65)}`]]) expect(alert.parseAlertArgs(argv)).toBeNull();
  });

  it('a halt notice names the reason and the one command that re-opens the gate, with no journal lines or amounts', async () => {
    const layout = server();
    const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a halt notice reads no journal'); } });
    const args = alert.parseAlertArgs(['--notice', 'gate-halted-provider_unreachable']);
    await expect(alert.runAlert({ ...args, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: halted });
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: spending gate stopped: provider_unreachable');
    expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/deepinfra-budget-v3/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-deepinfra-authority-v3 --go /etc/debateai-v3-preview/provider-deepinfra-go-v3.json');
    expect(mail).toContain('systemctl status debateai-preview-provider-budget.service');
    expect(mail).not.toContain('journal lines');
    expect(mail).not.toMatch(/\$|usd/i);
  });

  it('an address notice carries the address check journal and the one command that updates the list', async () => {
    const layout = server();
    const asked: string[] = [];
    const h = harness(layout, { ...notMe, readJournal: async (name: string) => { asked.push(name); return ['{"status": "refused", "error": "DEEPINFRA_ADDRESSES_CHANGED", "new": ["38.101.151.31"]}']; } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-addresses-mismatch']), layout, deps: h.deps });
    expect(asked).toEqual(['debateai-preview-gate-addresses.service']);
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: spending gate address list needs an update (mismatch)');
    expect(mail).toContain('DEEPINFRA_ADDRESSES_CHANGED');
    expect(mail).not.toContain('38.101.151.31'); // The alert blanks addresses; the email says how to see them.
    expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/deepinfra-budget-v3/deepinfra_addresses.py update --dropin /etc/systemd/system/debateai-preview-provider-budget.service.d/50-deepinfra-addresses.conf && systemctl restart debateai-preview-provider-budget');
  });

  it('refuses a notice whose unit name does not match it, and rate-limits each notice name on its own', async () => {
    const layout = server();
    const h = harness(layout, notMe);
    await expect(alert.runAlert({ unit, notice: { kind: 'gate-halted', code: 'x' }, layout, deps: h.deps })).resolves.toMatchObject({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', reason: 'NOTICE_REFUSED' });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-halted-provider_unreachable']), layout, deps: h.deps });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-halted-provider_unreachable']), layout, deps: h.deps });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-halted-uncertain_charge']), layout, deps: h.deps });
    expect(h.sent.map(mail => mail.match(/^Subject: (.*)$/m)![1])).toEqual(['Preview: spending gate stopped: provider_unreachable', 'Preview: spending gate stopped: uncertain_charge']);
  });

  it('the Google gate has its own two notices, each with the Google gate\'s own command (PR C)', async () => {
    const googleHalted = 'debateai-preview-notice@google-halted-charge_overrun.service';
    expect(alert.parseAlertArgs(['--notice', 'google-halted-charge_overrun'])).toEqual({ unit: googleHalted, test: false, notice: { kind: 'google-halted', code: 'charge_overrun', unit: googleHalted } });
    expect(alert.parseAlertArgs(['--notice', 'google-addresses-mismatch'])).toMatchObject({ notice: { kind: 'google-addresses', code: 'mismatch' } });
    expect(alert.parseAlertArgs(['--notice', 'other-halted-x'])).toBeNull();
    const layout = server();
    const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a halt notice reads no journal'); } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'google-halted-charge_overrun']), layout, deps: h.deps });
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: Google spending gate stopped: charge_overrun');
    expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/google-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-google-authority-v1 --go /etc/debateai-v3-preview/provider-google-go-v1.json');
    expect(mail).toContain('systemctl status debateai-preview-google-budget.service');
    expect(mail).not.toMatch(/\$|usd/i);
    const asked: string[] = [];
    const second = server();
    const g = harness(second, { ...notMe, readJournal: async (name: string) => { asked.push(name); return ['{"status": "refused", "error": "GOOGLE_ADDRESSES_CHANGED", "new": ["142.250.1.1"]}']; } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'google-addresses-mismatch']), layout: second, deps: g.deps });
    expect(asked).toEqual(['debateai-preview-google-addresses.service']);
    const update = g.sent[0]!;
    expect(update).toContain('Subject: Preview: Google gate address list needs an update (mismatch)');
    expect(update).not.toContain('142.250.1.1');
    expect(update).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/google-budget-v1/google_addresses.py update --dropin /etc/systemd/system/debateai-preview-google-budget.service.d/50-google-addresses.conf && systemctl restart debateai-preview-google-budget');
  });

  it('the Anthropic gate has its own two notices, each naming its own unit and command (PR B)', async () => {
    const halted = 'debateai-preview-notice@anthropic-halted-uncertain_charge.service';
    expect(alert.parseAlertArgs(['--notice', 'anthropic-halted-uncertain_charge'])).toEqual({ unit: halted, test: false, notice: { kind: 'anthropic-halted', code: 'uncertain_charge', unit: halted } });
    expect(alert.parseAlertArgs(['--notice', 'anthropic-addresses-mismatch'])).toMatchObject({ notice: { kind: 'anthropic-addresses', code: 'mismatch' } });
    expect(alert.parseAlertArgs(['--notice', 'anthropic-halted-Bad'])).toBeNull();
    const layout = server();
    const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a halt notice reads no journal'); } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'anthropic-halted-uncertain_charge']), layout, deps: h.deps });
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: Anthropic spending gate stopped: uncertain_charge');
    expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/anthropic-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-anthropic-authority-v1 --go /etc/debateai-v3-preview/provider-anthropic-go-v1.json');
    expect(mail).toContain('systemctl status debateai-preview-anthropic-budget.service');
    expect(mail).not.toContain('deepinfra');
    expect(mail).not.toMatch(/\$|usd/i);
    const asked: string[] = [];
    const second = server();
    const g = harness(second, { ...notMe, readJournal: async (name: string) => { asked.push(name); return ['{"status": "refused", "error": "ANTHROPIC_ADDRESSES_OUTSIDE_RANGE", "outside": ["203.0.113.9"]}']; } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'anthropic-addresses-mismatch']), layout: second, deps: g.deps });
    expect(asked).toEqual(['debateai-preview-anthropic-addresses.service']);
    const update = g.sent[0]!;
    expect(update).toContain('Subject: Preview: Anthropic gate addresses are outside its allowed range (mismatch)');
    expect(update).not.toContain('203.0.113.9');
    expect(update).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/anthropic-budget-v1/anthropic_addresses.py check');
  });

  it('the Perplexity web search gate has its own four notices, each naming its own unit and command (plan task W1-1)', async () => {
    const halted = 'debateai-preview-notice@perplexity-halted-uncertain_charge.service';
    expect(alert.parseAlertArgs(['--notice', 'perplexity-halted-uncertain_charge'])).toEqual({ unit: halted, test: false, notice: { kind: 'perplexity-halted', code: 'uncertain_charge', unit: halted } });
    expect(alert.parseAlertArgs(['--notice', 'perplexity-addresses-mismatch'])).toMatchObject({ notice: { kind: 'perplexity-addresses', code: 'mismatch' } });
    expect(alert.parseAlertArgs(['--notice', 'perplexity-unbilled-3_2026_10_30'])).toMatchObject({ notice: { kind: 'perplexity-unbilled', code: '3_2026_10_30' } });
    expect(alert.parseAlertArgs(['--notice', 'perplexity-booked-1_2026_10_30'])).toMatchObject({ notice: { kind: 'perplexity-booked', code: '1_2026_10_30' } });
    for (const name of ['perplexity-halted-Bad', 'perplexity-unbilled-x_2026_10_30', 'perplexity-booked-1_2026_02_31', 'perplexity-other-x']) {
      expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
    }
    const layout = server();
    const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a halt notice reads no journal'); } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'perplexity-halted-uncertain_charge']), layout, deps: h.deps });
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: Perplexity web search gate stopped: uncertain_charge');
    expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/perplexity-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-perplexity-authority-v1 --go /etc/debateai-v3-preview/provider-perplexity-go-v1.json');
    expect(mail).toContain('systemctl status debateai-preview-perplexity-budget.service');
    expect(mail).not.toMatch(/\$|usd|deepinfra|anthropic/i);
    const asked: string[] = [];
    const second = server();
    const g = harness(second, { ...notMe, readJournal: async (name: string) => { asked.push(name); return ['{"status": "refused", "error": "PERPLEXITY_ADDRESSES_CHANGED", "new": ["203.0.113.9"]}']; } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'perplexity-addresses-mismatch']), layout: second, deps: g.deps });
    expect(asked).toEqual(['debateai-preview-perplexity-addresses.service']);
    const update = g.sent[0]!;
    expect(update).toContain('Subject: Preview: Perplexity gate address list needs an update (mismatch)');
    expect(update).not.toContain('203.0.113.9');
    expect(update).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/perplexity-budget-v1/perplexity_addresses.py update --dropin /etc/systemd/system/debateai-preview-perplexity-budget.service.d/50-perplexity-addresses.conf && systemctl restart debateai-preview-perplexity-budget');
    const third = server();
    const b = harness(third, { ...notMe, readJournal: async () => { throw new Error('a booked notice reads no journal'); } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'perplexity-booked-1_2026_10_30']), layout: third, deps: b.deps });
    expect(b.sent[0]!).toContain('Subject: Preview: Perplexity gate: 1 call booked at its maximum today (2026-10-30)');
    expect(b.sent[0]!).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/perplexity-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-perplexity-authority-v1');
  });

  it('the removed Amazon Bedrock gate has no notices any more: each of its kinds is refused, so nothing is mailed', async () => {
    for (const name of ['bedrock-halted-uncertain_charge', 'bedrock-addresses-mismatch', 'bedrock-unbilled-3_2026_11_20', 'bedrock-booked-1_2026_11_20',
      'bedrock-undelivered-1_2026_12_05', 'bedrock-reminder-3d_provider_key_refused', 'bedrock-reopened-1_2026_12_06']) {
      expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      expect(alert.parseNotice(name), name).toBeNull();
    }
    const layout = server();
    const h = harness(layout, notMe);
    const unit = 'debateai-preview-notice@bedrock-halted-uncertain_charge.service';
    await expect(alert.runAlert({ unit, notice: { kind: 'bedrock-halted', code: 'uncertain_charge', unit }, layout, deps: h.deps }))
      .resolves.toMatchObject({ reason: 'NOTICE_REFUSED' });
    expect(h.sent).toEqual([]);
  });

  it('on the command line, as the notice unit runs it, a removed gate\'s notice says so, and every other case prints as before', () => {
    // The server's path: the notice unit runs `alert.mjs --notice <name>` as root. Nothing is mailed and it exits 0.
    expect(alert.alertCommandRefusal(['--notice', 'bedrock-addresses-mismatch'], true))
      .toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit: null, reason: 'NOTICE_OF_A_REMOVED_GATE' });
    expect(alert.alertCommandRefusal(['--notice', 'bedrock-halted-uncertain_charge'], true)).toMatchObject({ reason: 'NOTICE_OF_A_REMOVED_GATE' });
    // Not root, an unknown name, or a malformed one: ACTOR_REFUSED, exactly as before.
    for (const [argv, actor] of [[['--notice', 'bedrock-addresses-mismatch'], false], [['--notice', 'nobody-halted-x'], true], [['--notice', 'bedrock-'], true],
      [['--whatever'], true], [[], true]] as const) {
      expect(alert.alertCommandRefusal([...argv], actor), argv.join(' ')).toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', unit: null, reason: 'ACTOR_REFUSED' });
    }
    // A kind the tools know runs as before: nothing to refuse.
    expect(alert.alertCommandRefusal(['--notice', 'nanogpt-addresses-mismatch'], true)).toBeNull();
    // The real program, run here (not root): one line, exit 0, no mail.
    const run = spawnSync(process.execPath, [join(import.meta.dirname, '../../deploy/preview-lifecycle/v1/alert.mjs'), '--notice', 'bedrock-addresses-mismatch'], { encoding: 'utf8' });
    expect([run.status, run.stdout.trim()]).toEqual([0, '{"event":"PREVIEW_LIFECYCLE_ALERT_FAILED","unit":null,"reason":"ACTOR_REFUSED"}']);
  });

  it('the NanoGPT gate has its own four notices, and no credit or a refused key says what to do first', async () => {
    const halted = 'debateai-preview-notice@nanogpt-halted-uncertain_charge.service';
    expect(alert.parseAlertArgs(['--notice', 'nanogpt-halted-uncertain_charge'])).toEqual({ unit: halted, test: false, notice: { kind: 'nanogpt-halted', code: 'uncertain_charge', unit: halted } });
    expect(alert.parseAlertArgs(['--notice', 'nanogpt-addresses-mismatch'])).toMatchObject({ notice: { kind: 'nanogpt-addresses', code: 'mismatch' } });
    expect(alert.parseAlertArgs(['--notice', 'nanogpt-unbilled-3_2026_11_28'])).toMatchObject({ notice: { kind: 'nanogpt-unbilled', code: '3_2026_11_28' } });
    expect(alert.parseAlertArgs(['--notice', 'nanogpt-booked-1_2026_11_28'])).toMatchObject({ notice: { kind: 'nanogpt-booked', code: '1_2026_11_28' } });
    for (const name of ['nanogpt-halted-Bad', 'nanogpt-unbilled-x_2026_11_28', 'nanogpt-booked-1_2026_02_31', 'nanogpt-other-x']) {
      expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
    }
    const activate = '  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1 --go /etc/debateai-v3-preview/provider-nanogpt-go-v1.json';
    const mailOf = async (code: string) => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a halt notice reads no journal'); } });
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', `nanogpt-halted-${code}`]), layout, deps: h.deps });
      return h.sent[0]!;
    };
    const mail = await mailOf('uncertain_charge');
    expect(mail).toContain('Subject: Preview: NanoGPT spending gate stopped: uncertain_charge');
    expect(mail.replace(/\s+/g, ' ')).toContain('One answer from NanoGPT came back in a form the gate could not put a price on, so its full set-aside amount was counted. Reason code: uncertain_charge.');
    expect(mail.replace(/\s+/g, ' ')).toContain('Before re-opening, check NanoGPT\'s usage page for the minute of the halt');
    expect(mail).not.toContain('Check the reason first');
    expect(mail).not.toMatch(/run out of credit|refused the key/);
    expect(mail).toContain(activate);
    expect(mail).toContain('systemctl status debateai-preview-nanogpt-budget.service');
    expect(mail).not.toMatch(/\$|usd|deepinfra|anthropic|perplexity|bedrock|amazon/i);
    // NanoGPT is paid in advance: the halt for no credit says, in plain words, to add credit first and then re-open.
    const credit = (await mailOf('provider_no_credit')).replace(/\s+/g, ' ');
    expect(credit).toContain('Subject: Preview: NanoGPT spending gate stopped: provider_no_credit');
    expect(credit).toContain('The NanoGPT account has run out of credit. Reason code: provider_no_credit.');
    expect(credit).not.toContain('says the account\'s prepaid credit has run out');
    expect(credit).toContain('First add credit in the NanoGPT account (deploy/preview-gate/v3/README-nanogpt.md, "Add credit").');
    expect(credit).toContain('Then re-open it with the one command below.');
    expect(credit).not.toContain('Check the reason first');
    expect(credit).not.toMatch(/\$|usd/i);
    const key = (await mailOf('provider_key_refused')).replace(/\s+/g, ' ');
    expect(key).toContain('NanoGPT refused the key: it is wrong or was deleted. Reason code: provider_key_refused.');
    expect(key).toContain('other models are not affected. Put a new key in first');
    expect(key).toContain('"A new key"');
    expect(key).not.toContain('run out of credit');
    for (const text of [credit, key]) expect(text).toContain(activate.trim());
    const asked: string[] = [];
    const second = server();
    const g = harness(second, { ...notMe, readJournal: async (name: string) => { asked.push(name); return ['{"status": "refused", "error": "NANOGPT_ADDRESSES_CHANGED", "new": ["203.0.113.9"]}']; } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'nanogpt-addresses-mismatch']), layout: second, deps: g.deps });
    expect(asked).toEqual(['debateai-preview-nanogpt-addresses.service']);
    const update = g.sent[0]!;
    expect(update).toContain('Subject: Preview: NanoGPT gate address list needs an update (mismatch)');
    expect(update).not.toContain('203.0.113.9');
    expect(update).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/nanogpt_addresses.py update --dropin /etc/systemd/system/debateai-preview-nanogpt-budget.service.d/50-nanogpt-addresses.conf && systemctl restart debateai-preview-nanogpt-budget');
    const third = server();
    const b = harness(third, { ...notMe, readJournal: async () => { throw new Error('a booked notice reads no journal'); } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'nanogpt-booked-1_2026_11_28']), layout: third, deps: b.deps });
    expect(b.sent[0]!).toContain('Subject: Preview: NanoGPT gate: 1 call booked at its maximum today (2026-11-28)');
    expect(b.sent[0]!).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1');
  });

  it('the OpenAI gate has its own notices: a refused key says what to do first, and its unbilled e-mail says the month\'s credit may be used up and where to look', async () => {
    const halted = 'debateai-preview-notice@openai-halted-uncertain_charge.service';
    expect(alert.parseAlertArgs(['--notice', 'openai-halted-uncertain_charge'])).toEqual({ unit: halted, test: false, notice: { kind: 'openai-halted', code: 'uncertain_charge', unit: halted } });
    for (const [name, kind, code] of [['openai-addresses-mismatch', 'openai-addresses', 'mismatch'], ['openai-unbilled-20_2026_12_15', 'openai-unbilled', '20_2026_12_15'],
      ['openai-booked-1_2026_12_15', 'openai-booked', '1_2026_12_15'], ['openai-undelivered-1_2026_12_15', 'openai-undelivered', '1_2026_12_15'],
      ['openai-reopened-1_2026_12_15', 'openai-reopened', '1_2026_12_15'], ['openai-reminder-25h_provider_key_refused', 'openai-reminder', '25h_provider_key_refused']] as const) {
      expect(alert.parseAlertArgs(['--notice', name]), name).toMatchObject({ notice: { kind, code } });
    }
    for (const name of ['openai-halted-Bad', 'openai-unbilled-x_2026_12_15', 'openai-booked-1_2026_02_31', 'openai-other-x', 'openai-unbilled-0_2026_12_15']) {
      expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
    }
    const mailOf = async (name: string) => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('this notice reads no journal'); } });
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', name]), layout, deps: h.deps });
      return h.sent[0]!;
    };
    const activate = '  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-openai-authority-v1 --go /etc/debateai-v3-preview/provider-openai-go-v1.json';
    const status = '  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-openai-authority-v1';
    const mail = await mailOf('openai-halted-uncertain_charge');
    expect(mail).toContain('Subject: Preview: OpenAI spending gate stopped: uncertain_charge');
    expect(mail.replace(/\s+/g, ' ')).toContain('The preview\'s OpenAI spending gate stopped taking paid GPT-6 Luna calls. One answer from OpenAI came back in a form the gate could not put a price on, so its full set-aside amount was counted. Reason code: uncertain_charge.');
    expect(mail.replace(/\s+/g, ' ')).toContain("While it is halted, debates go on with the other AIs in Luna's seats, as long as the settings version's answer-role rotation is on; with the rotation off, debates that seat Luna do not start until it is re-opened.");
    expect(mail).toContain(activate);
    expect(mail).toContain('systemctl status debateai-preview-openai-budget.service');
    expect(mail).not.toMatch(/\$|usd|deepinfra|anthropic|perplexity|bedrock|amazon|nanogpt/i);
    // A refused key: 401 or 403, the country case named, and what to do first.
    const key = (await mailOf('openai-halted-provider_key_refused')).replace(/\s+/g, ' ');
    expect(key).toContain('OpenAI refused the key (HTTP 401 or 403): it is wrong or was deleted, it lacks the permission to ask the model, or OpenAI refused the server\'s country or region. Reason code: provider_key_refused.');
    expect(key).toContain('If the record\'s error says "country, region, or territory not supported", it is the last case: a new key does not help');
    expect(key).toContain('Otherwise put a new key in first (deploy/preview-gate/v3/README-openai.md, "A new key")');
    expect(key).toContain(activate.trim());
    // No credit is no halt for OpenAI: a provider_no_credit code (none is written for it) gets only the general sentence.
    expect((await mailOf('openai-halted-provider_no_credit')).replace(/\s+/g, ' ')).not.toContain('Add credit');
    // The daily unbilled e-mail: the common words, then the month's credit or a spend limit, where to look, and the codes.
    const unbilled = (await mailOf('openai-unbilled-20_2026_12_15')).replace(/\s+/g, ' ');
    expect(unbilled).toContain('Subject: Preview: OpenAI gate: 20 unbilled refusals today (2026-12-15)');
    expect(unbilled).toContain('Today (2026-12-15, Bucharest day) OpenAI refused 20 of the preview\'s model calls without billing them');
    for (const text of ['With OpenAI this may mean that the month\'s credit is used up, or that a spend limit was reached',
      'The gate does not stop for that. Luna rests a few minutes at a time and comes back by itself as soon as OpenAI answers again, and the debates go on with the other AIs meanwhile, so there is nothing to re-open.',
      'sign in at platform.openai.com and look at Settings, Billing (the credit balance and the monthly budget), then at the site\'s own project there (Settings, the project, Limits: its monthly spend limit)',
      '(deploy/preview-gate/v3/README-openai.md, "Monthly credit")', 'as vendor_error.code of the day\'s entries in the state released_unbilled: insufficient_quota',
      'rate_limit_exceeded says OpenAI was only busy',
      'cat /var/lib/debateai-v3-preview/provider-openai-authority-v1/team-ledger-2026-12-15*.json | jq -r \'.entries[] | select(.state == "released_unbilled") | "\\(.http_status) \\(.vendor_error.code)"\' | sort | uniq -c'])
      expect(unbilled, text).toContain(text);
    expect(unbilled).toContain(status.trim());
    expect(unbilled).not.toMatch(/\$|usd/i);
    // The other gates' unbilled e-mails keep their words: no credit paragraph.
    expect((await mailOf('nanogpt-unbilled-20_2026_12_15')).replace(/\s+/g, ' ')).not.toContain('platform.openai.com');
    // Its address list, its bookings, its re-opens and its reminders name its own unit and commands.
    const asked: string[] = [];
    const layout = server();
    const g = harness(layout, { ...notMe, readJournal: async (name: string) => { asked.push(name); return ['{"status": "refused", "error": "OPENAI_ADDRESSES_CHANGED", "new": ["203.0.113.9"]}']; } });
    await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'openai-addresses-mismatch']), layout, deps: g.deps });
    expect(asked).toEqual(['debateai-preview-openai-addresses.service']);
    expect(g.sent[0]!).toContain('Subject: Preview: OpenAI gate address list needs an update (mismatch)');
    expect(g.sent[0]!).not.toContain('203.0.113.9');
    expect(g.sent[0]!).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/openai-budget-v1/openai_addresses.py update --dropin /etc/systemd/system/debateai-preview-openai-budget.service.d/50-openai-addresses.conf && systemctl restart debateai-preview-openai-budget');
    expect(await mailOf('openai-booked-1_2026_12_15')).toContain('Subject: Preview: OpenAI gate: 1 call booked at its maximum today (2026-12-15)');
    expect(await mailOf('openai-undelivered-1_2026_12_15')).toContain(status);
    const reopened = (await mailOf('openai-reopened-1_2026_12_15')).replace(/\s+/g, ' ');
    expect(reopened).toContain('systemctl stop debateai-preview-openai-budget.service; deploy/preview-gate/v3/README-openai.md, "Emergency off", level 2');
    const reminder = (await mailOf('openai-reminder-25h_provider_key_refused')).replace(/\s+/g, ' ');
    expect(reminder).toContain('Subject: Preview: reminder: OpenAI spending gate still stopped after 25 hours: provider_key_refused');
    expect(reminder).toContain('OpenAI refused the key (HTTP 401 or 403)');
  });

  // 2026-10-12 ruling: a high daily count of unbilled refusals ALERTS (once a day per gate), never halts.
  describe('daily unbilled-refusal alert', () => {
    const deepinfra = 'debateai-preview-notice@gate-unbilled-100_2026_10_12.service';
    const anthropic = 'debateai-preview-notice@anthropic-unbilled-1_2026_10_12.service';

    it('takes only <count>_<YYYY>_<MM>_<DD> codes for the two unbilled kinds, and none for Google', () => {
      expect(alert.parseAlertArgs(['--notice', 'gate-unbilled-100_2026_10_12'])).toEqual({ unit: deepinfra, test: false, notice: { kind: 'gate-unbilled', code: '100_2026_10_12', unit: deepinfra } });
      expect(alert.parseAlertArgs(['--notice', 'anthropic-unbilled-1_2026_10_12'])).toEqual({ unit: anthropic, test: false, notice: { kind: 'anthropic-unbilled', code: '1_2026_10_12', unit: anthropic } });
      expect(alert.parseAlertArgs(['--notice', 'gate-unbilled-100000_2026_12_31'])).toMatchObject({ notice: { kind: 'gate-unbilled' } });
      for (const name of ['gate-unbilled-100', 'gate-unbilled-provider_unreachable', 'gate-unbilled-0100_2026_10_12', 'gate-unbilled-0_2026_10_12',
        'gate-unbilled-100_2026_13_12', 'gate-unbilled-100_2026_10_32', 'gate-unbilled-100_2026_02_31', 'gate-unbilled-100_2026_10_12_x', 'gate-unbilled-100_26_10_12',
        'gate-unbilled-1000000000_2026_10_12', 'gate-unbilled-100-2026-10-12', 'gate-unbilled-', 'google-unbilled-100_2026_10_12', 'anthropic-unbilled-x_2026_10_12']) {
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      }
    });

    it('the DeepInfra email names the gate, the count and the day, says nothing was halted, and gives the read-only status command', async () => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('an unbilled notice reads no journal'); } });
      await expect(alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-unbilled-100_2026_10_12']), layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: deepinfra });
      const mail = h.sent[0]!;
      expect(mail).toContain('Subject: Preview: DeepInfra gate: 100 unbilled refusals today (2026-10-12)');
      expect(mail).toContain('Nothing was halted');
      expect(mail).toContain("DeepInfra's billing page");
      expect(mail).toContain('today_unbilled_releases');
      expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/deepinfra-budget-v3/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-deepinfra-authority-v3');
      expect(mail).toContain('systemctl status debateai-preview-provider-budget.service');
      expect(mail).not.toContain(' activate ');
      expect(mail).not.toContain('journal lines');
      expect(mail).not.toMatch(/\$|usd|anthropic/i);
    });

    it('the Anthropic email names its own gate, billing page and status command; one refusal reads as one', async () => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('an unbilled notice reads no journal'); } });
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'anthropic-unbilled-1_2026_10_12']), layout, deps: h.deps });
      const mail = h.sent[0]!;
      expect(mail).toContain('Subject: Preview: Anthropic gate: 1 unbilled refusal today (2026-10-12)');
      expect(mail).toContain('Nothing was halted');
      expect(mail).toContain("Anthropic's billing page");
      expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/anthropic-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-anthropic-authority-v1');
      expect(mail).toContain('systemctl status debateai-preview-anthropic-budget.service');
      expect(mail).not.toMatch(/\$|usd|deepinfra/i);
    });

    it('refuses an unbilled notice whose unit name does not match it', async () => {
      const layout = server();
      const h = harness(layout, notMe);
      await expect(alert.runAlert({ unit: deepinfra, notice: { kind: 'gate-unbilled', code: '99_2026_10_12' }, layout, deps: h.deps })).resolves.toMatchObject({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', reason: 'NOTICE_REFUSED' });
      await expect(alert.runAlert({ unit: 'debateai-preview-notice@gate-unbilled-x.service', notice: { kind: 'gate-unbilled', code: 'x' }, layout, deps: h.deps })).resolves.toMatchObject({ event: 'PREVIEW_LIFECYCLE_ALERT_FAILED', reason: 'NOTICE_REFUSED' });
      expect(h.sent).toEqual([]);
    });
  });

  // Owner ruling 2026-10-12 ("Book max cost, keep going"): a call whose vendor connection failed or timed out after it
  // was sent is booked at its full reservation and the gate keeps working; the owner gets one email per new booking.
  describe('booked-at-maximum alert', () => {
    const deepinfra = 'debateai-preview-notice@gate-booked-1_2026_10_12.service';
    const anthropic = 'debateai-preview-notice@anthropic-booked-2_2026_10_12.service';

    it('takes only <count>_<YYYY>_<MM>_<DD> codes for the two booked kinds, and none for Google', () => {
      expect(alert.parseAlertArgs(['--notice', 'gate-booked-1_2026_10_12'])).toEqual({ unit: deepinfra, test: false, notice: { kind: 'gate-booked', code: '1_2026_10_12', unit: deepinfra } });
      expect(alert.parseAlertArgs(['--notice', 'anthropic-booked-2_2026_10_12'])).toEqual({ unit: anthropic, test: false, notice: { kind: 'anthropic-booked', code: '2_2026_10_12', unit: anthropic } });
      for (const name of ['gate-booked-1', 'gate-booked-transport_failure', 'gate-booked-0_2026_10_12', 'gate-booked-01_2026_10_12',
        'gate-booked-1_2026_02_31', 'gate-booked-1_2026_10_12_x', 'google-booked-1_2026_10_12', 'anthropic-booked-x_2026_10_12', 'gate-booked-']) {
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      }
    });

    it('the DeepInfra email says the call was booked at its maximum, the gate keeps working, and gives the read-only status command', async () => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a booked notice reads no journal'); } });
      await expect(alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-booked-1_2026_10_12']), layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: deepinfra });
      const mail = h.sent[0]!;
      expect(mail).toContain('Subject: Preview: DeepInfra gate: 1 call booked at its maximum today (2026-10-12)');
      expect(mail).toContain('Nothing was halted');
      expect(mail).toContain('settled_reserved_max');
      // Owner ruling 2026-10-15 and owner answer M3: a server error without a bill and an answer without a bill count are booked too.
      expect(mail).toContain('or DeepInfra answered with a server error (HTTP 500 to 599) that carried no bill');
      expect(mail).toContain('or with an answer that carried no bill count it could price');
      expect(mail).toContain("DeepInfra's billing page");
      expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/deepinfra-budget-v3/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-deepinfra-authority-v3');
      expect(mail).not.toContain(' activate ');
      expect(mail).not.toMatch(/\$|usd|anthropic/i);
    });

    it('the Anthropic email names its own gate; two bookings read as two calls', async () => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a booked notice reads no journal'); } });
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'anthropic-booked-2_2026_10_12']), layout, deps: h.deps });
      const mail = h.sent[0]!;
      expect(mail).toContain('Subject: Preview: Anthropic gate: 2 calls booked at their maximum today (2026-10-12)');
      expect(mail).toContain('or Anthropic answered with a server error (HTTP 500 to 599) that carried no bill, or with an answer that carried no bill count it could price');  // Owner answer M3, ruling R1 (2026-10-16).
      expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/anthropic-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-anthropic-authority-v1');
      expect(mail).not.toMatch(/\$|usd|deepinfra/i);
    });

    it('says how many came after the last such email, and that there is at most one an hour for each gate', async () => {
      const mailOf = async (notice: string) => {
        const layout = server();
        const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a booked notice reads no journal'); } });
        await alert.runAlert({ ...alert.parseAlertArgs(['--notice', notice]), layout, deps: h.deps });
        return h.sent[0]!.replace(/\s+/g, ' ');
      };
      const later = await mailOf('openai-booked-11of12_2026_12_24');
      expect(later).toContain('Subject: Preview: OpenAI gate: 12 calls booked at their maximum today (2026-12-24)');
      expect(later).toContain('11 of them came after the last such email. You get at most one such email an hour for each gate; it counts every call since the one before.');
      const first = await mailOf('openai-booked-12_2026_12_24');
      expect(first).not.toContain('came after the last such email');
      expect(first).toContain('You get at most one such email an hour for each gate');
      for (const name of ['gate-booked-12of12_2026_12_24', 'gate-booked-13of12_2026_12_24', 'gate-booked-0of12_2026_12_24', 'gate-booked-of12_2026_12_24',
        'gate-booked-1of2of3_2026_12_24', 'gate-booked-11of12_2026_02_31', 'gate-undelivered-1of2_2026_12_24', 'gate-unbilled-1of2_2026_12_24'])
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
    });

    it('also names a request the vendor refused without a bill and a call that was out when the gate\'s process stopped', async () => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a booked notice reads no journal'); } });
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'nanogpt-booked-1_2026_12_05']), layout, deps: h.deps });
      const mail = h.sent[0]!.replace(/\s+/g, ' ');
      expect(mail).toContain('or NanoGPT refused the request (an HTTP 400-family answer) with no bill in it, or the gate\'s process stopped while the call was out');
      expect(mail).toContain('Nothing was halted: this is only a warning.');
      expect(mail).toContain('the third time in one Bucharest day that a request is refused this way or the gate\'s process stops with a call out, the gate halts (refused_or_lost_calls_limit); the same request refused again counts once.');
      expect(mail).not.toMatch(/\$|usd/i);
    });
  });

  // An answer priced and recorded whose caller was gone: the gate stays on, the owner gets one email per rise of the day's count.
  describe('undelivered-answer alert', () => {
    const nanogpt = 'debateai-preview-notice@nanogpt-undelivered-1_2026_12_05.service';

    it('takes only <count>_<YYYY>_<MM>_<DD> codes for each gate\'s undelivered kind, and none for Google', () => {
      expect(alert.parseAlertArgs(['--notice', 'nanogpt-undelivered-1_2026_12_05'])).toEqual({ unit: nanogpt, test: false, notice: { kind: 'nanogpt-undelivered', code: '1_2026_12_05', unit: nanogpt } });
      for (const kind of ['gate', 'anthropic', 'perplexity', 'openai']) {
        expect(alert.parseAlertArgs(['--notice', `${kind}-undelivered-4_2026_12_05`]), kind).toMatchObject({ notice: { kind: `${kind}-undelivered`, code: '4_2026_12_05' } });
      }
      for (const name of ['nanogpt-undelivered-0_2026_12_05', 'nanogpt-undelivered-01_2026_12_05', 'nanogpt-undelivered-1_2026_02_31', 'nanogpt-undelivered-1',
        'nanogpt-undelivered-ipc_or_delivery_failure', 'google-undelivered-1_2026_12_05', 'nanogpt-undelivered-']) {
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      }
    });

    it('says in plain words that the answer was paid for and recorded but its caller was gone, the gate is on, how many, and when it halts', async () => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('an undelivered notice reads no journal'); } });
      await expect(alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'nanogpt-undelivered-1_2026_12_05']), layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: nanogpt });
      const mail = h.sent[0]!.replace(/\s+/g, ' ');
      expect(mail).toContain('Subject: Preview: NanoGPT gate: 1 answer not handed over today (2026-12-05)');
      expect(mail).toContain('one answer from NanoGPT was paid for and recorded by the gate, but could not be handed over: the call that asked for it was gone');
      expect(mail).toContain('the site\'s API or runner restarted while the call was out');
      expect(mail).toContain('The gate is still on');
      expect(mail).toContain('If five answers in a row cannot be handed over, with none handed over in between, the gate halts');
      expect(mail).toContain('today_undelivered');
      expect(mail).toContain('/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1');
      expect(mail).not.toContain(' activate ');
      expect(mail).not.toMatch(/\$|usd|deepinfra|anthropic|perplexity|bedrock/i);
      const second = server();
      const g = harness(second, notMe);
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'gate-undelivered-3_2026_12_05']), layout: second, deps: g.deps });
      expect(g.sent[0]!).toContain('Subject: Preview: DeepInfra gate: 3 answers not handed over today (2026-12-05)');
      expect(g.sent[0]!.replace(/\s+/g, ' ')).toContain('3 answers from DeepInfra were paid for and recorded by the gate');
      expect(g.sent[0]!).toContain('/opt/debateai-v3-preview/operator/deepinfra-budget-v3/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-deepinfra-authority-v3');
    });
  });

  // While a gate stays halted: a reminder an hour after the halt email, then once a day.
  describe('halt reminder', () => {
    const reminder = 'debateai-preview-notice@nanogpt-reminder-25h_vendor_cost_unreported.service';
    const mailOf = async (name: string) => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a reminder reads no journal'); } });
      const args = alert.parseAlertArgs(['--notice', name]);
      await expect(alert.runAlert({ ...args, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: args.unit });
      return h.sent[0]!;
    };

    it('takes a span in whole hours or days and the halt\'s reason code, for each gate but Google', () => {
      expect(alert.parseAlertArgs(['--notice', 'nanogpt-reminder-25h_vendor_cost_unreported'])).toEqual({ unit: reminder, test: false, notice: { kind: 'nanogpt-reminder', code: '25h_vendor_cost_unreported', unit: reminder } });
      for (const kind of ['gate', 'anthropic', 'perplexity']) {
        expect(alert.parseAlertArgs(['--notice', `${kind}-reminder-3d_uncertain_charge`]), kind).toMatchObject({ notice: { kind: `${kind}-reminder`, code: '3d_uncertain_charge' } });
      }
      expect(alert.parseAlertArgs(['--notice', `gate-reminder-9999d_${'r'.repeat(58)}`])).not.toBeNull();
      for (const name of ['gate-reminder-0h_x', 'gate-reminder-01h_x', 'gate-reminder-10000d_x', 'gate-reminder-1w_x', 'gate-reminder-1h', 'gate-reminder-1h_',
        'gate-reminder-x_1h', 'gate-reminder-1h_X', `gate-reminder-1h_${'r'.repeat(62)}`, 'google-reminder-1h_x', 'gate-reminder-']) {
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      }
    });

    it('says it is a reminder and how long, then carries the gate\'s halt email with its reason and re-open command', async () => {
      const mail = (await mailOf('nanogpt-reminder-25h_vendor_cost_unreported')).replace(/\s+/g, ' ');
      expect(mail).toContain('Subject: Preview: reminder: NanoGPT spending gate still stopped after 25 hours: vendor_cost_unreported');
      expect(mail).toContain('This is a reminder: the gate below has been halted for 25 hours and has not been re-opened.');
      expect(mail).toContain('Reason code: vendor_cost_unreported.');
      expect(mail).toContain('Five answers in a row came without NanoGPT\'s own cost figure.');
      expect(mail).toContain('/usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py activate --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1 --go /etc/debateai-v3-preview/provider-nanogpt-go-v1.json');
      expect(mail).toContain('systemctl status debateai-preview-nanogpt-budget.service');
      expect(mail).not.toMatch(/\$|usd/i);
      const one = (await mailOf('gate-reminder-1h_provider_unreachable')).replace(/\s+/g, ' ');
      expect(one).toContain('Subject: Preview: reminder: spending gate still stopped after 1 hour: provider_unreachable');
      expect(one).toContain('halted for 1 hour and');
      expect(one).toContain('Check the reason first (deploy/preview-gate/v3/README.md');
      expect(one).toContain('/opt/debateai-v3-preview/operator/deepinfra-budget-v3/preview_budget_authority.py activate');
      const days = (await mailOf('nanogpt-reminder-3d_provider_key_refused')).replace(/\s+/g, ' ');
      expect(days).toContain('Subject: Preview: reminder: NanoGPT spending gate still stopped after 3 days: provider_key_refused');
      expect(days).toContain('NanoGPT refused the key');
      for (const [name, subject] of [['anthropic-reminder-1d_x', 'Preview: reminder: Anthropic spending gate still stopped after 1 day: x'],
        ['perplexity-reminder-2d_x', 'Preview: reminder: Perplexity web search gate still stopped after 2 days: x']] as const) {
        expect(await mailOf(name)).toContain(`Subject: ${subject}`);
      }
    });

    it('each reminder is its own notice name, so the 30-minute limit never swallows one', async () => {
      const layout = server();
      const h = harness(layout, notMe);
      for (const name of ['nanogpt-halted-vendor_cost_unreported', 'nanogpt-reminder-1h_vendor_cost_unreported']) {
        await alert.runAlert({ ...alert.parseAlertArgs(['--notice', name]), layout, deps: h.deps });
      }
      expect(h.sent).toHaveLength(2);
    });
  });

  // A gate halted because its company could not be reached, while it still tries by itself.
  describe('a gate that tries by itself', () => {
    const mailOf = async (name: string) => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('these notices read no journal'); } });
      const args = alert.parseAlertArgs(['--notice', name]);
      await expect(alert.runAlert({ ...args, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: args.unit });
      // The notice's own unit name is a line of the email; the rest is what a person reads.
      return h.sent[0]!.replace(args.unit, '').replace(/\s+/g, ' ');
    };
    const gates = [['gate', 'DeepInfra', 'deepinfra-budget-v3'], ['anthropic', 'Anthropic', 'anthropic-budget-v1'], ['perplexity', 'Perplexity', 'perplexity-budget-v1'],
      ['nanogpt', 'NanoGPT', 'nanogpt-budget-v1'], ['openai', 'OpenAI', 'openai-budget-v1']] as const;

    it('the halt email says so, that nothing has to be done, and still gives the command and the gate\'s own reason', async () => {
      for (const [kind, vendor, folder] of gates) {
        const mail = await mailOf(`${kind}-halted-provider_unreachable_retrying`);
        expect(mail, kind).toContain(`Five calls in a row never reached ${vendor}, the last one the gate's own trial call. Nothing was charged for them. The gate now tries again by itself, with one small call: 2, 6, 14 and 29 minutes after it stopped, then every 15 minutes. When ${vendor} answers, the gate opens by itself. You do not have to do anything. To open it sooner, use the command below.`);
        expect(mail, kind).toContain('Reason code: provider_unreachable. ');
        expect(mail, kind).toMatch(/Subject: Preview: [^:]* stopped: provider_unreachable /);
        expect(mail, kind).toContain(`/${folder}/preview_budget_authority.py activate `);
        expect(mail, kind).toContain('the page may offer a button that re-opens the gate');
        expect(mail, kind).not.toMatch(/retrying|Then re-open it|Check the reason first|no plain sentence/);
      }
    });

    it('a halt that waits for a person keeps its words, and never says that nothing has to be done', async () => {
      for (const name of ['gate-halted-provider_unreachable', 'gate-reminder-1h_provider_unreachable', 'gate-halted-operator_stop']) {
        const mail = await mailOf(name);
        expect(mail, name).toContain('Then re-open it with the one command below.');
        expect(mail, name).not.toMatch(/by itself|do not have to do anything/);
      }
    });

    it('the reminder says how long, that it still tries, and that nothing has to be done', async () => {
      const mail = await mailOf('nanogpt-reminder-25h_provider_unreachable_retrying');
      expect(mail).toContain('Subject: Preview: reminder: NanoGPT spending gate still stopped after 25 hours: provider_unreachable');
      expect(mail).toContain('This is a reminder: the gate below has been shut for 25 hours. It still tries by itself every 15 minutes, and NanoGPT has not answered yet.');
      expect(mail).toContain('You do not have to do anything. To open it sooner, use the command below.');
      expect(mail).not.toMatch(/retrying|has not been re-opened|Then re-open it|Five calls/);
    });

    it('says when the gate opened by itself, in Bucharest time, with the read-only command', async () => {
      for (const [kind, vendor, folder] of gates) {
        const mail = await mailOf(`${kind}-selfopened-2026_12_24_0114`);
        expect(mail, kind).toContain(`Subject: Preview: ${vendor} gate opened by itself at 2026-12-24 03:14 (Bucharest)`);
        expect(mail, kind).toContain(`The gate of ${vendor} opened by itself at 2026-12-24 03:14 (Bucharest): ${vendor} answers again. You do not have to do anything.`);
        expect(mail, kind).toContain(`/${folder}/preview_budget_authority.py status `);
        expect(mail, kind).not.toMatch(/ activate |\$|usd/i);
      }
    });

    it('takes only a real minute, and none for Google', () => {
      for (const name of ['gate-selfopened-2026_02_31_0114', 'gate-selfopened-2026_12_24_2414', 'gate-selfopened-2026_12_24_0160', 'gate-selfopened-2026_13_01_0114',
        'gate-selfopened-2026_12_24', 'gate-selfopened-1_2026_12_24', 'google-selfopened-2026_12_24_0114']) {
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      }
    });
  });

  // The two halts that count events over several calls each get their own sentence on every gate.
  describe('halts that count events', () => {
    const mailOf = async (name: string) => {
      const layout = server();
      const h = harness(layout, notMe);
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', name]), layout, deps: h.deps });
      return h.sent[0]!.replace(/\s+/g, ' ');
    };

    it('vendor_cost_unreported: five answers without the vendor\'s cost figure, priced from token counts; check its usage page and prices', async () => {
      const mail = await mailOf('nanogpt-halted-vendor_cost_unreported');
      expect(mail).toContain('Subject: Preview: NanoGPT spending gate stopped: vendor_cost_unreported');
      expect(mail).toContain('Five answers in a row came without NanoGPT\'s own cost figure. Reason code: vendor_cost_unreported.');
    expect(mail).toContain('other models are not affected. The gate priced each one from its token counts at list prices');
      expect(mail).toContain('check NanoGPT\'s usage page and its current prices (deploy/preview-gate/v3/README-nanogpt.md, "Re-open after a halt")');
      expect(mail).toContain('Then re-open it with the one command below.');
      expect(mail).not.toContain('Check the reason first');
      expect(mail).not.toMatch(/\$|usd|run out of credit/i);
    });

    it('refused_or_lost_calls_limit: three refused or lost calls in a day, each counted at its full set-aside amount', async () => {
      for (const [name, vendor, guide] of [['gate-halted-refused_or_lost_calls_limit', 'DeepInfra', 'README.md'],
        ['anthropic-halted-refused_or_lost_calls_limit', 'Anthropic', 'README-anthropic.md'],
        ['perplexity-halted-refused_or_lost_calls_limit', 'Perplexity', 'README-perplexity.md'],
        ['nanogpt-halted-refused_or_lost_calls_limit', 'NanoGPT', 'README-nanogpt.md'],
        ['openai-halted-refused_or_lost_calls_limit', 'OpenAI', 'README-openai.md'],
        ['google-halted-refused_or_lost_calls_limit', 'Google', 'README-google.md']] as const) {
        const mail = await mailOf(name);
        expect(mail, name).toContain(`Three times in one Bucharest day, ${vendor} refused a request without a bill in it, or the gate's process stopped while a call was out. Reason code: refused_or_lost_calls_limit.`);
        expect(mail, name).toContain('Each such call was counted at its full set-aside amount (the same request refused again counts once toward the three).');
        expect(mail, name).toContain(`look at what ${vendor} refuses and, if the gate's process stopped, why it stopped (deploy/preview-gate/v3/${guide}, "Re-open after a halt")`);
        expect(mail, name).not.toContain('Check the reason first');
        expect(mail, name).not.toMatch(/\$|usd/i);
      }
    });
  });

  // Every halt email says why in one plain sentence before its reason code, and links to the Gates tab of the Team page.
  describe('plain reason and the link to the Team page', () => {
    const page = 'https://dezbatere.ro/admin/team?tab=gates';
    const general = 'The gate gave a reason this email has no plain sentence for.';
    const gates = ['gate', 'anthropic', 'perplexity', 'nanogpt', 'openai'] as const;
    const reopenable = ['provider_unreachable', 'provider_no_credit', 'operator_stop', 'refused_or_lost_calls_limit'];
    const mailOf = async (name: string) => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a halt notice reads no journal'); } });
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', name]), layout, deps: h.deps });
      return h.sent[0]!;
    };
    /** Every halt reason the gate's own code writes, read from its source, so a new one cannot go out without a sentence. */
    const gateReasons = () => {
      const text = readFileSync(new URL('../../packages/providers/ops/preview_budget_authority.py', import.meta.url), 'utf8');
      const found = new Set<string>();
      for (const m of text.matchAll(/\b_?halt\((?:control|private), '([a-z_]+)'(?: if [^\n]*? else '([a-z_]+)')?/g)) { found.add(m[1]!); if (m[2]) found.add(m[2]); }
      for (const m of text.matchAll(/halt_reason = '([a-z_]+)'/g)) found.add(m[1]!);
      for (const m of text.matchAll(/^[A-Z_]+_HALT = '([a-z_]+)'/gm)) found.add(m[1]!);
      for (const m of text.matchAll(/'([a-z_]+)', (?:budget, now, slots\)|None, None\))/g)) found.add(m[1]!);
      return [...found].sort();
    };
    // The sentences the owner reads, as the NanoGPT gate writes them.
    const NANOGPT_WHY: Record<string, string> = {
      uncertain_charge: 'One answer from NanoGPT came back in a form the gate could not put a price on, so its full set-aside amount was counted.',
      charge_overrun: 'A call cost more than the gate had set aside for it, or today\'s spending went over the gate\'s daily limit.',
      provider_error_or_model_identity: 'An answer from NanoGPT named another model than the one asked for, or it was priced but was not a normal answer.',
      provider_key_refused: 'NanoGPT refused the key: it is wrong or was deleted.',
      provider_no_credit: 'The NanoGPT account has run out of credit.',
      provider_unreachable: 'Five calls in a row never reached NanoGPT, so nothing was charged for them.',
      vendor_cost_unreported: 'Five answers in a row came without NanoGPT\'s own cost figure.',
      refused_or_lost_calls_limit: 'Three times in one Bucharest day, NanoGPT refused a request without a bill in it, or the gate\'s process stopped while a call was out.',
      ipc_or_delivery_failure: 'Five answers in a row could not be handed over to the site, or the gate\'s own code failed after it had set money aside for a call.',
      settlement_failure: 'The gate could not write the outcome of a call into its own record.',
      settlement_state_invalid: 'The gate\'s own record of a call does not add up.',
      uncertain_entry_unrecorded: 'The gate\'s record holds a call whose charge is not known, and no earlier halt names it.',
      interrupted_probe: 'A test call made on the server stopped before it was finished, with its call still out.',
      interrupted_call_uncertain: 'A test call made on the server was cut off with its call still out, so its charge is not known.',
      interrupted_after_settlement: 'The gate\'s process, or a test call made on the server, was cut off with a call out after the call\'s charge was worked out.',
      open_window_expired: 'The gate\'s 31 days ended.',
      operator_stop: 'Someone stopped the gate by hand on the server.'
    };

    it('the site\'s address is one constant beside the sender', () => {
      expect(common.LAYOUT.siteOrigin).toBe('https://dezbatere.ro');
      expect(common.LAYOUT.mailFrom).toBe('noreply@dezbatere.ro');
    });

    it('has one plain sentence for every halt reason the gate writes, said before the reason code', async () => {
      expect(gateReasons()).toEqual(Object.keys(NANOGPT_WHY).sort());
      for (const [reason, why] of Object.entries(NANOGPT_WHY)) {
        const mail = (await mailOf(`nanogpt-halted-${reason}`)).replace(/\s+/g, ' ');
        expect(mail, reason).toContain(`The preview's NanoGPT spending gate stopped taking paid GPT-6 Luna calls. ${why} Reason code: ${reason}.`);
        expect(mail, reason).not.toMatch(/\$|usd/i);
      }
      // Every other gate has a sentence for each of them too, never the general one.
      for (const kind of [...gates, 'google']) {
        for (const reason of gateReasons()) {
          const mail = (await mailOf(`${kind}-halted-${reason}`)).replace(/\s+/g, ' ');
          expect(mail, `${kind} ${reason}`).not.toContain(general);
          expect(mail, `${kind} ${reason}`).toMatch(new RegExp(`(calls|searches)\\. [^]+\\. Reason code: ${reason}\\.`));
        }
      }
    });

    it('says a code it does not know in a general sentence, still before the code', async () => {
      const mail = (await mailOf('gate-halted-some_new_reason')).replace(/\s+/g, ' ');
      expect(mail).toContain(`The preview spending gate stopped taking paid model calls. ${general} Reason code: some_new_reason.`);
      expect(mail).toContain('Check the reason first (deploy/preview-gate/v3/README.md, "Re-open after a halt"');
    });

    it('uncertain_charge says to check the vendor\'s usage page for that minute before re-opening, on every gate', async () => {
      for (const [kind, vendor] of [['gate', 'DeepInfra'], ['anthropic', 'Anthropic'], ['perplexity', 'Perplexity'], ['nanogpt', 'NanoGPT'], ['openai', 'OpenAI']] as const) {
        const mail = (await mailOf(`${kind}-halted-uncertain_charge`)).replace(/\s+/g, ' ');
        expect(mail, kind).toContain(`One answer from ${vendor} came back in a form the gate could not put a price on, so its full set-aside amount was counted. Reason code: uncertain_charge.`);
        expect(mail, kind).toContain(`Before re-opening, check ${vendor}'s usage page for the minute of the halt`);
      }
    });

    it('names as re-openable from the page exactly the halts the gate lets the website re-open, three a day', () => {
      const source = readFileSync(new URL('../../packages/providers/ops/preview_budget_authority.py', import.meta.url), 'utf8');
      const listed = /^REOPENABLE_REASONS = frozenset\(\{([^}]*)\}\)$/m.exec(source)?.[1]?.match(/[a-z_]+/g) ?? [];
      expect([...listed].sort()).toEqual([...reopenable].sort());
      expect(source).toMatch(/^WEB_REOPEN_DAY_LIMIT = 3$/m);
    });

    it('links to the Gates tab once, after the reason and before the command, saying whether the page may re-open this halt', async () => {
      for (const kind of gates) {
        for (const reason of [...gateReasons(), 'some_new_reason']) {
          const mail = await mailOf(`${kind}-halted-${reason}`);
          const lines = mail.split('\r\n');
          const link = lines.filter(line => line.includes(page));
          expect(link, `${kind} ${reason}`).toHaveLength(1);
          expect(link[0]!.endsWith(`Team page: ${page}`), `${kind} ${reason}`).toBe(true);
          expect(link[0], `${kind} ${reason}`).toContain(reopenable.includes(reason)
            ? 'The gate\'s record is on the Team page. For this halt the page may offer a button that re-opens the gate with your passkey, instead of the command below.'
            : 'The gate\'s record is on the Team page. For this halt the page has no re-open button: the gate is re-opened on the server, with the command below.');
          const at = lines.indexOf(link[0]!);
          expect(lines[at - 2], `${kind} ${reason}`).toContain(`Reason code: ${reason}.`);
          expect(lines[at + 2], `${kind} ${reason}`).toBe('The one command (as root on the server):');
        }
      }
    });

    it('the parked Google gate keeps its halt email without the link: it is not on the page', async () => {
      const mail = await mailOf('google-halted-provider_unreachable');
      expect(mail).toContain('Five calls in a row never reached Google, so nothing was charged for them. Reason code: provider_unreachable.');
      expect(mail).not.toContain('dezbatere.ro/admin');
      expect(mail).not.toContain('Team page');
    });

    it('a reminder repeats the plain reason and the link', async () => {
      const mail = await mailOf('nanogpt-reminder-25h_uncertain_charge');
      const flat = mail.replace(/\s+/g, ' ');
      expect(flat).toContain('This is a reminder: the gate below has been halted for 25 hours and has not been re-opened.');
      expect(flat).toContain(`${NANOGPT_WHY.uncertain_charge} Reason code: uncertain_charge.`);
      expect(mail).toContain(`For this halt the page has no re-open button: the gate is re-opened on the server, with the command below. Team page: ${page}`);
      const operator = await mailOf('gate-reminder-2d_operator_stop');
      expect(operator.replace(/\s+/g, ' ')).toContain('Someone stopped the gate by hand on the server. Reason code: operator_stop.');
      expect(operator).toContain(`For this halt the page may offer a button that re-opens the gate with your passkey, instead of the command below. Team page: ${page}`);
    });
  });

  // A re-open from the website's Team page: one email each time the day's count goes up.
  describe('website re-open notice', () => {
    const nanogpt = 'debateai-preview-notice@nanogpt-reopened-2_2026_12_06.service';
    const mailOf = async (name: string) => {
      const layout = server();
      const h = harness(layout, { ...notMe, readJournal: async () => { throw new Error('a re-open notice reads no journal'); } });
      const args = alert.parseAlertArgs(['--notice', name]);
      await expect(alert.runAlert({ ...args, layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: args.unit });
      return h.sent[0]!;
    };

    it('takes only <count>_<YYYY>_<MM>_<DD> codes for each gate\'s re-opened kind, and none for Google', () => {
      expect(alert.parseAlertArgs(['--notice', 'nanogpt-reopened-2_2026_12_06'])).toEqual({ unit: nanogpt, test: false, notice: { kind: 'nanogpt-reopened', code: '2_2026_12_06', unit: nanogpt } });
      for (const kind of ['gate', 'anthropic', 'perplexity', 'openai']) {
        expect(alert.parseAlertArgs(['--notice', `${kind}-reopened-1_2026_12_06`]), kind).toMatchObject({ notice: { kind: `${kind}-reopened`, code: '1_2026_12_06' } });
      }
      for (const name of ['nanogpt-reopened-0_2026_12_06', 'nanogpt-reopened-01_2026_12_06', 'nanogpt-reopened-1_2026_02_31', 'nanogpt-reopened-1',
        'nanogpt-reopened-provider_unreachable', 'google-reopened-1_2026_12_06', 'nanogpt-reopened-']) {
        expect(alert.parseAlertArgs(['--notice', name]), name).toBeNull();
      }
    });

    it('says the gate was re-opened from the Team page, how many times of three, and what to do if it was not the owner', async () => {
      const mail = await mailOf('nanogpt-reopened-2_2026_12_06');
      const flat = mail.replace(/\s+/g, ' ');
      expect(mail).toContain('Subject: Preview: NanoGPT gate re-opened from the Team page (2 of 3 today, 2026-12-06)');
      expect(flat).toContain('The NanoGPT spending gate was re-opened from the Team page on the website, with the Owner\'s passkey, after a halt (2026-12-06, Bucharest day).');
      expect(flat).toContain('It has been re-opened there 2 times today. The page allows 3 a day: after the third, it has no re-open button for this gate until the next day.');
      expect(flat).toContain('If this was not you, stop the gate\'s service on the server (systemctl stop debateai-preview-nanogpt-budget.service; deploy/preview-gate/v3/README-nanogpt.md, "Emergency off", level 2): the page cannot undo that.');
      expect(flat).toContain('today_web_reopens');
      expect(mail).toContain(`The gate's record, with its re-opens from the website, is on the Team page: https://dezbatere.ro/admin/team?tab=gates`);
      expect(mail).toContain('To see the gate (read-only, as root on the server):');
      expect(mail).toContain('  /usr/bin/python3 -I /opt/debateai-v3-preview/operator/nanogpt-budget-v1/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-nanogpt-authority-v1');
      expect(mail).not.toContain(' activate ');
      expect(mail).not.toMatch(/\$|usd|deepinfra|anthropic|perplexity|bedrock/i);
      const once = (await mailOf('gate-reopened-1_2026_12_06')).replace(/\s+/g, ' ');
      expect(once).toContain('Subject: Preview: DeepInfra gate re-opened from the Team page (1 of 3 today, 2026-12-06)');
      expect(once).toContain('It has been re-opened there once today.');
      expect(once).toContain('(systemctl stop debateai-preview-provider-budget.service; deploy/preview-gate/v3/README.md, "Emergency off", level 2)');
      expect(once).toContain('/opt/debateai-v3-preview/operator/deepinfra-budget-v3/preview_budget_authority.py status --private /var/lib/debateai-v3-preview/provider-deepinfra-authority-v3');
    });
  });
});

// Side-by-side spec §4: root's retirement tools (release-retire.mjs) email the owner through the same notice path.
describe('release notices', () => {
  const notMe = { readUnitState: async () => { throw new Error('a notice never asks systemd for a unit state'); }, readJournal: async () => { throw new Error('a release notice reads no journal'); } };

  it('takes the three release notices with a lowercase underscore code', () => {
    for (const kind of ['release-retire', 'release-forced', 'release-stranded']) {
      const unitName = `debateai-preview-notice@${kind}-old_v1.service`;
      expect(alert.parseNotice(`${kind}-old_v1`)).toEqual({ kind, code: 'old_v1', unit: unitName });
      expect(alert.parseAlertArgs(['--notice', `${kind}-old_v1`])).toEqual({ unit: unitName, test: false, notice: { kind, code: 'old_v1', unit: unitName } });
    }
    // The code must read back as a release label: no leading or trailing dash once `_` becomes `-`.
    for (const name of ['release-retire-_x', 'release-forced-x_', 'release-stranded-_', 'release-retire-old-v1', 'release-retire-Old_v1', 'release-retire-', `release-retire-${'a'.repeat(65)}`, 'release-other-old_v1', 'release-forced-old_v1.service'])
      expect(alert.parseNotice(name), name).toBeNull();
  });

  it('accepts an instance unit name for a failure alert', () => {
    expect(alert.parseAlertArgs(['--unit', 'debateai-preview-runner@old-v1.service'])).toEqual({ unit: 'debateai-preview-runner@old-v1.service', test: false });
    expect(alert.parseAlertArgs(['--unit', 'debateai-preview-runner-retire-check@old-v1.service'])).toEqual({ unit: 'debateai-preview-runner-retire-check@old-v1.service', test: false });
  });

  it('the retire notice names the release and how to watch its runner, with no amounts', async () => {
    const layout = server();
    const h = harness(layout, notMe);
    await expect(alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'release-retire-old_v1']), layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: 'debateai-preview-notice@release-retire-old_v1.service' });
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: release old-v1 was asked to retire');
    expect(mail).toContain('no quota use');
    expect(mail).toContain('  journalctl -u debateai-preview-runner@old-v1 -n 50 --no-pager');
    expect(mail).toContain('systemctl status debateai-preview-runner@old-v1.service');
    expect(mail).not.toContain('journal lines');
    expect(mail).not.toMatch(/\$|usd|systemctl start/i);
  });

  it('the forced and stranded notices give the one command that starts the runner again', async () => {
    for (const [kind, subject] of [['release-forced', "Subject: Preview: release old-v1's runner was stopped 25 minutes after the retire request"], ['release-stranded', "Subject: Preview: release old-v1's runner stopped before it retired"]] as const) {
      const layout = server();
      const h = harness(layout, notMe);
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', `${kind}-old_v1`]), layout, deps: h.deps });
      const mail = h.sent[0]!;
      expect(mail, kind).toContain(subject);
      expect(mail).toContain('  systemctl start debateai-preview-runner@old-v1');
      expect(mail).toContain('it closes its unfinished debates with a plain sentence and no quota use');
      if (kind === 'release-forced') expect(mail).toContain('re-opened when possible; if not, or if a gate\'s state could not be read, you get a separate failure email');
      // After a reboot no runner starts by itself, the current release's neither (final fix wave X1).
      if (kind === 'release-stranded') expect(mail).toContain('After a server restart the current release\'s runner is stopped too (no runner starts at boot): start it the same way');
      expect(mail).toContain('systemctl status debateai-preview-runner@old-v1.service');
      expect(mail).not.toMatch(/\$|usd/i);
    }
  });
});

// The health watch's notices (health-watch.mjs sends them itself through runAlert, with its own lines).
describe('health notices', () => {
  const lines = ['{"event":"PREVIEW_HEALTH_WATCH_CHECK","check":"units","ok":false,"notActive":["debateai-preview-hatchet-gateway.service: failed"],"failed":[]}'];
  const watchLines = { readUnitState: async () => { throw new Error('a notice never asks systemd for a unit state'); }, readJournal: async () => lines };

  it('takes the three kinds, with known check names in their fixed order, each once', () => {
    for (const code of ['database', 'program', 'connections', 'units', 'apierrors', 'planned', 'forced', 'database_program', 'units_apierrors', 'units_planned', 'database_program_connections_units_apierrors_planned_forced']) {
      expect(alert.parseNotice(`health-failed-${code}`)).toEqual({ kind: 'health-failed', code, unit: `debateai-preview-notice@health-failed-${code}.service` });
      expect(alert.parseNotice(`health-recovered-${code}`)).toEqual({ kind: 'health-recovered', code, unit: `debateai-preview-notice@health-recovered-${code}.service` });
    }
    expect(alert.parseNotice('health-update-waiting')).toEqual({ kind: 'health-update', code: 'waiting', unit: 'debateai-preview-notice@health-update-waiting.service' });
    for (const name of ['health-failed-', 'health-failed-nope', 'health-failed-program_database', 'health-failed-units_units', 'health-failed-database__units', 'health-failed-_units',
      'health-recovered-Database', 'health-update-other', 'health-update-waiting_x', 'health-other-database', 'health-failed-units.service'])
      expect(alert.parseNotice(name), name).toBeNull();
    expect(Object.keys(alert.HEALTH_CHECKS)).toEqual(['database', 'program', 'connections', 'units', 'apierrors', 'planned', 'forced']);
    expect(alert.parseNotice('health-failed-planned_units')).toBeNull();
  });

  it('a failed email names what failed in plain words, says what to do first, and carries the watch\'s lines', async () => {
    const layout = server();
    const h = harness(layout, watchLines);
    await expect(alert.runAlert({ ...alert.parseAlertArgs(['--notice', 'health-failed-database_units']), layout, deps: h.deps })).resolves.toEqual({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT', unit: 'debateai-preview-notice@health-failed-database_units.service' });
    const mail = h.sent[0]!;
    expect(mail).toContain('Subject: Preview: the site does not work as it should (the database, the services)');
    expect(mail).toContain('The health watch found a problem on two checks in a row, five minutes apart: it did not heal by itself.');
    expect(mail).toContain('The database does not take a new connection that runs a line of its own language');
    expect(mail).toContain('A service of the site does not run, or has failed: the lines below name it.');
    expect(mail).toContain('You get one email when it is over.');
    // The database comes first: its step is the one to run.
    expect(mail).toContain('"The database\'s program and its updates"):\r\n  DBUPDATE_LOOK, then DBUPDATE as a detached run, on your yes. When the database refuses new connections, first: systemctl restart debateai-preview-postgresql');
    expect(mail).toContain('"notActive":["debateai-preview-hatchet-gateway.service: failed"]');
    expect(mail).toContain('systemctl status debateai-preview-health-watch.service');
    expect(mail).not.toMatch(/usd|\$\d/i);
  });

  it('the API alone points at the API\'s journal, the services alone at the failed list, the test at the watch\'s own lines, each read-only', async () => {
    for (const [code, command] of [['apierrors', "  journalctl -u 'debateai-preview-api@*' --since -15min -o cat --no-pager"], ['units', '  systemctl list-units --failed --no-pager'], ['forced', '  journalctl -u debateai-preview-health-watch.service -n 20 -o cat --no-pager'],
      ['connections', '  runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -XAt -c "SELECT usename, count(*) FROM pg_stat_activity WHERE backend_type = \'client backend\' GROUP BY 1 ORDER BY 2 DESC"'],
      ['planned', "  ls -l /etc/debateai-v3-preview/lifecycle/; systemctl list-units 'ms-step-*' --no-pager"]] as const) {
      const layout = server();
      const h = harness(layout, watchLines);
      await alert.runAlert({ ...alert.parseAlertArgs(['--notice', `health-failed-${code}`]), layout, deps: h.deps });
      expect(h.sent[0], code).toContain(`To look first (read-only, as root on the server; the lifecycle guide (deploy/preview-lifecycle/v1/README.md), "The health watch", says what each check means):\r\n${command}`);
    }
  });

  it('the recovered email says it is over; the forced test says nothing was broken; the update email says why it waits', async () => {
    const layout = server();
    const h = harness(layout, watchLines);
    for (const name of ['health-recovered-database_units', 'health-failed-forced', 'health-recovered-forced', 'health-update-waiting']) await alert.runAlert({ ...alert.parseAlertArgs(['--notice', name]), layout, deps: h.deps });
    const [recovered, test, testOver, update] = h.sent as [string, string, string, string];
    expect(recovered).toContain('Subject: Preview: the site works again (the database, the services)');
    expect(recovered).toContain('this one says it is over. Nothing needs doing');
    expect(recovered).toContain('  journalctl -u debateai-preview-health-watch.service --since -1day -o cat --no-pager');
    expect(test).toContain('Subject: Preview: the site does not work as it should (a test)');
    expect(test).toContain('to try this email: nothing is broken');
    expect(test).not.toContain('two checks in a row');
    expect(testOver).toContain('Subject: Preview: the site works again (a test)');
    expect(update).toContain('Subject: Preview: a newer version of the database\'s program waits (DBUPDATE)');
    expect(update).toContain('installing them while the database runs makes every new connection fail until the database restarts');
    expect(update).toContain('  DBUPDATE_LOOK, then DBUPDATE as a detached run, on your yes');
    // Each is its own notice name, so the 30-minute rule never swallows a recovered email after its failed one.
    expect(new Set(['health-failed-database_units', 'health-recovered-database_units'].map(name => alert.parseNotice(name).unit)).size).toBe(2);
  });
});
