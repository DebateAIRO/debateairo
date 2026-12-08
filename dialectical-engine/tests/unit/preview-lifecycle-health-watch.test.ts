// The health watch (deploy/preview-lifecycle/v1/health-watch.mjs): every 5 minutes, root reads whether the site's
// database takes a new connection that runs its own language, runs its program from disk, whether every unit of the site
// runs, and whether the API answers without a burst of errors; one email when a check fails on two runs in a row, one
// when every check passes again. These tests hand it a whole fake server through `deps` (systemctl, psql through runuser,
// /proc's link to the running program, dpkg-query, apt-cache, the API's journal, the state file and the mail) and play
// the morning it was built for, then each check alone, the pauses, the forced test and the update notice. The emails
// themselves are composed by alert.mjs's real path, and must carry no address, no secret and none of the database's or
// the API's own text.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const watch = await import('../../deploy/' + 'preview-lifecycle/v1/health-watch.mjs');
const alert = await import('../../deploy/' + 'preview-lifecycle/v1/alert.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');
const switcher = await import('../../deploy/' + 'preview-lifecycle/v1/release-switch.mjs');

const H = watch.HEALTH;
const L = common.LAYOUT;
const LABEL = '23402d10e-r42-v1';
const API = `debateai-preview-api@${LABEL}.service`, WEB = `debateai-preview-ui@${LABEL}.service`, RUNNER = `debateai-preview-runner@${LABEL}.service`;
// How the lines name an instance: without its suffix, so the email's address filter leaves it readable.
const SHOWN_WEB = `debateai-preview-ui@${LABEL}`, SHOWN_RUNNER = `debateai-preview-runner@${LABEL}`;
const GATEWAY = 'debateai-preview-hatchet-gateway.service';
const UNITS = [...H.core, API, WEB, RUNNER];
const PROGRAM = '/usr/lib/postgresql/18/bin/postgres';
const NEW = '18.7-0ubuntu0.26.04.1';
// Made-up values that must never reach a line or an email.
const ADDRESS = ['10', '200', '0', '5'].join('.');
const REQUEST_ID = 'req-7f3a9c';
const SYMBOL = 'pg_some_new_symbol_of_a_newer_program';
const START = Date.parse('2026-12-08T07:05:00Z');
const MINUTE = 60_000;

const apiFailed = (diagnostic = 'DEPENDENCY_SQL_58_SYSTEM') => JSON.stringify({ event: 'api.request.failed', requestId: REQUEST_ID, method: 'POST', route: '/v1/auth/login', diagnostic });
const policy = (installed: string, candidate: string) => `postgresql-18:\n  Installed: ${installed}\n  Candidate: ${candidate}\n  Version table:\n *** ${installed} 500\n        500 http://archive.example.invalid/ubuntu resolute-security/main amd64 Packages\n`;
const LIBRARY_ERROR = `psql: error: connection to server on socket "/run/debateai-v3-preview/postgresql/.s.PGSQL.5434" failed: FATAL:  could not load library "/usr/lib/postgresql/18/lib/plpgsql.so": /usr/lib/postgresql/18/lib/plpgsql.so: undefined symbol: ${SYMBOL} (from ${ADDRESS})`;

/** A healthy server: every unit active, the database on its program from disk, no API error, nothing waiting. */
function server() {
  return {
    now: START,
    files: new Map<string, string>([[H.targetDropin, switcher.renderTargetDropin(LABEL)]]),
    present: new Set<string>(),
    steps: '',
    afterRestart: 'inactive',
    newConnection: { code: 0, stdout: `new connection ok 41 500 18.7 (Ubuntu ${NEW})\n`, stderr: '', timedOut: false },
    pid: '4242',
    exe: PROGRAM as string | null,
    installed: NEW,
    states: Object.fromEntries(UNITS.map(unit => [unit, 'active'])) as Record<string, string>,
    failed: [] as string[],
    failedListCode: 0,
    apiLines: [] as string[],
    apiJournalCode: 0,
    policy: policy(NEW, NEW),
    // dpkg-query's list of the installed packages DBHOLD holds; it ends with 1 when one pattern matches nothing.
    held: 'ii |postgresql-18\n',
    unwritableMarked: false,
    state: null as any,
    stateFound: false,
    writes: 0,
    writeFails: false,
    mails: [] as { name: string; lines: string[] }[],
    mailResult: 'PREVIEW_LIFECYCLE_ALERT_SENT',
    calls: [] as string[][],
    logged: [] as any[]
  };
}
type World = ReturnType<typeof server>;
const done = (stdout: string, code = 0, extra: Record<string, unknown> = {}) => ({ code, timedOut: false, overflow: false, error: undefined, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), ...extra });

/** The fake server's commands, by their argv. Anything the watch was not meant to run fails the test. */
function commands(w: World) {
  return async (argv: string[]) => {
    w.calls.push(argv);
    const [command, verb] = argv;
    if (command === L.systemctl && verb === 'list-units' && argv.includes('ms-step-*')) return done(w.steps);
    if (command === L.systemctl && verb === 'list-units' && argv.includes('--failed')) {
      expect(argv.slice(-H.failedPatterns.length)).toEqual([...H.failedPatterns]);
      return done(w.failed.map(unit => `${unit} loaded failed failed A unit\n`).join(''), w.failedListCode);
    }
    if (command === L.systemctl && verb === 'is-active' && argv.length === 3) { expect(argv[2]).toBe(H.afterRestartUnit); return done(`${w.afterRestart}\n`, w.afterRestart === 'active' ? 0 : 3); }
    if (command === L.systemctl && verb === 'is-active') {
      const units = argv.slice(3);
      expect(units).toEqual(UNITS);
      return done(units.map(unit => `${w.states[unit] ?? 'inactive'}\n`).join(''), units.every(unit => w.states[unit] === 'active') ? 0 : 3);
    }
    if (command === L.systemctl && verb === 'show') { expect(argv).toEqual([L.systemctl, 'show', H.databaseUnit, '--property=MainPID', '--value', '--no-pager']); return done(`${w.pid}\n`); }
    if (command === L.runuser) {
      // Exactly the database check: as postgres, no environment but PATH and the connect limit, the site's socket, read-only.
      expect(argv.slice(0, 13)).toEqual([L.runuser, '-u', 'postgres', '--', L.env, '-i', 'PATH=/usr/bin:/bin', 'PGCONNECT_TIMEOUT=10', `${L.pgBin}/psql`, `--host=${L.pgSocketDir}`, `--port=${L.pgPort}`, `--dbname=${L.database}`, '-qXAt']);
      expect(argv.filter((_, index) => argv[index - 1] === '-c')).toEqual([...watch.NEW_CONNECTION_SQL]);
      const c = w.newConnection;
      return { ...done(c.stdout, c.code), stderr: Buffer.from(c.stderr), timedOut: c.timedOut };
    }
    if (command === H.dpkgQuery && argv[2] === '-f=${Version}') { expect(argv).toEqual([H.dpkgQuery, '-W', '-f=${Version}', 'postgresql-18']); return done(w.installed); }
    if (command === H.dpkgQuery) { expect(argv).toEqual([H.dpkgQuery, '-W', `-f=${H.heldFormat}`, ...H.heldPatterns]); return done(w.held, 1); }
    if (command === L.journalctl) {
      expect(argv.slice(0, 3)).toEqual([L.journalctl, '-u', API]);
      expect(argv[3]).toBe(`--since=@${Math.floor((w.now - 5 * MINUTE) / 1000)}`);
      return done(w.apiLines.map(line => `${line}\n`).join(''), w.apiJournalCode);
    }
    if (command === H.aptCache) { expect(argv).toEqual([H.aptCache, 'policy', ...watch.parseHeld(w.held)]); return done(w.policy); }
    throw new Error(`unexpected command: ${argv.join(' ')}`);
  };
}

async function run(w: World, options: { forced?: boolean; mail?: (name: string, lines: string[]) => Promise<any> } = {}) {
  return watch.runHealthWatch({ forced: options.forced === true, deps: {
    run: commands(w), now: () => w.now, log: (event: unknown) => w.logged.push(event),
    readText: async (path: string) => w.files.get(path) ?? null,
    readLink: async (path: string) => { expect(path).toBe(`/proc/${w.pid}/exe`); if (w.exe === null) throw new Error('EACCES'); return w.exe; },
    exists: async (path: string) => w.present.has(path),
    readState: async () => ({ value: w.state, found: w.stateFound }),
    writeState: async (value: unknown) => { if (w.writeFails) throw Object.assign(new Error('LIFECYCLE_WRITE_REFUSED'), { code: 'LIFECYCLE_WRITE_REFUSED' }); w.state = value; w.stateFound = true; w.writes += 1; },
    markUnwritable: async () => { if (w.unwritableMarked) return false; w.unwritableMarked = true; return true; },
    clearUnwritable: async () => { w.unwritableMarked = false; },
    mail: options.mail ?? (async (name: string, lines: string[]) => { w.mails.push({ name, lines }); return { event: w.mailResult, unit: `debateai-preview-notice@${name}.service` }; })
  } });
}
/** The next timer run, five minutes later. */
async function next(w: World, options: Parameters<typeof run>[1] = {}) { w.now += 5 * MINUTE; return run(w, options); }
const checksOf = (w: World) => w.logged.filter(event => event.event === 'PREVIEW_HEALTH_WATCH_CHECK');

/** The morning of 8 December: an update replaced the database's program on disk while the old one kept running. */
function brokenDatabase(w: World) {
  w.newConnection = { code: 2, stdout: '', stderr: LIBRARY_ERROR, timedOut: false };
  w.exe = `${PROGRAM} (deleted)`;
  w.apiLines = Array.from({ length: 40 }, () => apiFailed());
}

describe('the morning it was built for', () => {
  it('a healthy server: five checks pass, nothing is mailed, and the state is written (each run proves it still can)', async () => {
    const w = server();
    await expect(run(w)).resolves.toMatchObject({ outcome: 'ok', failing: [], exitCode: 0 });
    expect(checksOf(w).map(event => [event.check, event.ok])).toEqual([['database', true], ['program', true], ['connections', true], ['units', true], ['apierrors', true]]);
    expect(checksOf(w).find(event => event.check === 'connections')).toEqual({ event: 'PREVIEW_HEALTH_WATCH_CHECK', check: 'connections', ok: true, connections: 41, limit: 500 });
    expect(w.logged.at(-1)).toEqual({ event: 'PREVIEW_HEALTH_WATCH_OK', checks: 5 });
    expect(w.mails).toEqual([]);
    expect(w.writes).toBe(1);
    expect(w.state).toEqual({ version: 1, announced: [], pending: [], pendingAt: null, pausedSince: null, updateAnnounced: null });
  });

  it('the database breaks: nothing on the first run, one email on the second, nothing while it stays broken', async () => {
    const w = server();
    brokenDatabase(w);
    await run(w);
    expect(w.mails).toEqual([]);
    expect(w.state).toMatchObject({ announced: [], pending: ['database', 'program', 'apierrors'], pendingAt: START });
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-database_program_apierrors']);
    const lines = w.mails[0]!.lines.join('\n');
    expect(lines).toContain('"check":"database","ok":false,"why":"LIBRARY_LOAD_FAILED"');
    expect(lines).toContain(`"check":"program","ok":false,"why":"PROGRAM_REPLACED_ON_DISK","program":"${PROGRAM} (deleted)"`);
    expect(lines).toContain('"check":"apierrors","ok":false,"failures":40,"codes":["DEPENDENCY_SQL_58_SYSTEM"]');
    // The database's own error text and the API's request lines stay out: only fixed codes and counts.
    for (const foreign of ['plpgsql.so', SYMBOL, REQUEST_ID, '/v1/auth/login', ADDRESS]) expect(lines).not.toContain(foreign);
    // Without a connection there is nothing to count: no connections line.
    expect(lines).not.toContain('"check":"connections"');
    for (let i = 0; i < 4; i++) await next(w);
    expect(w.mails).toHaveLength(1);
  });

  it('after the restart by hand, the three services that stayed down are mailed on their own, then one email says it is over', async () => {
    const w = server();
    brokenDatabase(w);
    await run(w); await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-database_program_apierrors']);
    // systemctl restart debateai-preview-postgresql: the database is right again, but the gateway failed and the website
    // and the runner stopped.
    w.newConnection = server().newConnection; w.exe = PROGRAM; w.apiLines = [];
    w.states[GATEWAY] = 'failed'; w.states[WEB] = 'inactive'; w.states[RUNNER] = 'inactive'; w.failed = [GATEWAY];
    await next(w);
    expect(w.mails).toHaveLength(1);
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-database_program_apierrors', 'health-failed-units']);
    const units = checksOf(w).filter(event => event.check === 'units').at(-1);
    expect(units).toEqual({ event: 'PREVIEW_HEALTH_WATCH_CHECK', check: 'units', ok: false, notActive: [`${GATEWAY}: failed`, `${SHOWN_WEB}: inactive`, `${SHOWN_RUNNER}: inactive`], failed: [GATEWAY] });
    // The gateway, the website and the runner started by hand (or by DBUPDATE): one email that it is over, naming all.
    w.states[GATEWAY] = 'active'; w.states[WEB] = 'active'; w.states[RUNNER] = 'active'; w.failed = [];
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-database_program_apierrors', 'health-failed-units', 'health-recovered-database_program_units_apierrors']);
    expect(w.state).toEqual({ version: 1, announced: [], pending: [], pendingAt: null, pausedSince: null, updateAnnounced: null });
    await next(w);
    expect(w.mails).toHaveLength(3);
  });
});

describe('each check alone', () => {
  const cases: [string, (w: World) => void, string, Record<string, unknown>][] = [
    ['the library of 8 December', w => { w.newConnection = { code: 2, stdout: '', stderr: LIBRARY_ERROR, timedOut: false }; }, 'database', { why: 'LIBRARY_LOAD_FAILED' }],
    ['a database that does not answer', w => { w.newConnection = { code: 2, stdout: '', stderr: 'psql: error: connection to server on socket "/run/x/.s.PGSQL.5434" failed: No such file or directory', timedOut: false }; }, 'database', { why: 'CONNECTION_FAILED' }],
    ['a refusal of its own language', w => { w.newConnection = { code: 3, stdout: '', stderr: 'ERROR:  language "plpgsql" does not exist', timedOut: false }; }, 'database', { why: 'REFUSED' }],
    ['no answer in time', w => { w.newConnection = { code: 0, stdout: '', stderr: '', timedOut: true }; }, 'database', { why: 'NO_ANSWER_IN_TIME' }],
    ['a strange answer', w => { w.newConnection = { code: 0, stdout: 'something else\n', stderr: '', timedOut: false }; }, 'database', { why: 'UNEXPECTED_ANSWER' }],
    ['the program replaced on disk', w => { w.exe = `${PROGRAM} (deleted)`; }, 'program', { why: 'PROGRAM_REPLACED_ON_DISK' }],
    ['another version reported than installed', w => { w.installed = '18.8-0ubuntu0.26.04.1'; }, 'program', { why: 'VERSION_DIFFERS', running: '18.7', installed: '18.8' }],
    ['the database not running', w => { w.pid = '0'; }, 'program', { why: 'NOT_RUNNING' }],
    ['its program unreadable', w => { w.exe = null; }, 'program', { why: 'PROGRAM_UNREAD' }],
    ['a core unit not active', w => { w.states['caddy.service'] = 'inactive'; }, 'units', { notActive: ['caddy.service: inactive'], failed: [] }],
    ['the runner gone', w => { w.states[RUNNER] = 'failed'; w.failed = [RUNNER]; }, 'units', { notActive: [`${SHOWN_RUNNER}: failed`], failed: [SHOWN_RUNNER] }],
    ['a failed unit of the site', w => { w.failed = ['debateai-preview-gate-halt-watch.service']; }, 'units', { notActive: [], failed: ['debateai-preview-gate-halt-watch.service'] }],
    ['the failed list unread', w => { w.failedListCode = 1; }, 'units', { why: 'FAILED_LIST_UNREAD' }],
    ['three API errors', w => { w.apiLines = [apiFailed('INTERNAL_X'), 'PREVIEW_API_STARTED {}', apiFailed('INTERNAL_X'), apiFailed('DEPENDENCY_SQL_58_SYSTEM')]; }, 'apierrors', { failures: 3, codes: ['INTERNAL_X', 'DEPENDENCY_SQL_58_SYSTEM'] }],
    ['the API journal unread', w => { w.apiJournalCode = 1; }, 'apierrors', { why: 'API_JOURNAL_UNREAD' }],
    ['connections above three quarters of the limit', w => { w.newConnection = { ...w.newConnection, stdout: `new connection ok 376 500 18.7 (Ubuntu ${NEW})\n` }; }, 'connections', { why: 'ABOVE_THREE_QUARTERS', connections: 376, limit: 500 }],
    ['an ssh instance failed: its name, which can carry an address, is blanked', w => { w.failed = [`sshd@3-${ADDRESS}:22-${ADDRESS}:51234.service`]; }, 'units', { notActive: [], failed: ['sshd@<instance>'] }]
  ];
  it.each(cases)('%s: failing on two runs in a row, then mailed by name', async (_name, spoil, check, fields) => {
    const w = server();
    spoil(w);
    await run(w);
    expect(w.mails).toEqual([]);
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual([`health-failed-${check}`]);
    expect(checksOf(w).filter(event => event.check === check).at(-1)).toMatchObject({ ok: false, ...fields });
    // Nothing the watch logs or mails carries the made-up address.
    expect(JSON.stringify([w.logged, w.mails])).not.toContain(ADDRESS);
  });

  it('three quarters of the limit is still room; one more is not', () => {
    expect(watch.judgeConnections({ used: 375, limit: 500 })).toEqual({ ok: true, connections: 375, limit: 500 });
    expect(watch.judgeConnections({ used: 376, limit: 500 })).toEqual({ ok: false, why: 'ABOVE_THREE_QUARTERS', connections: 376, limit: 500 });
  });

  it('two API errors are no burst; a boot target that names no release fails units and the API check', async () => {
    const w = server();
    w.apiLines = [apiFailed(), apiFailed()];
    await run(w); await next(w);
    expect(w.mails).toEqual([]);
    const v = server();
    v.files.delete(H.targetDropin);
    await run(v); await next(v);
    expect(v.mails.map(mail => mail.name)).toEqual(['health-failed-units_apierrors']);
    // Without a release it asks systemd and the journal nothing about one.
    expect(v.calls.some(argv => argv[1] === 'is-active' && argv.length > 3)).toBe(false);
    expect(v.calls.some(argv => argv[0] === L.journalctl)).toBe(false);
  });

  it('a crash that heals itself within a run never emails, and its first sighting is forgotten', async () => {
    const w = server();
    w.states[API] = 'activating';
    await run(w);
    expect(w.state.pending).toEqual(['units']);
    w.states[API] = 'active';
    await next(w);
    expect(w.mails).toEqual([]);
    expect(w.state).toEqual({ version: 1, announced: [], pending: [], pendingAt: null, pausedSince: null, updateAnnounced: null });
  });

  it('a first sighting older than 15 minutes does not count: the machine was off, so it is seen again first', async () => {
    const w = server();
    w.exe = `${PROGRAM} (deleted)`;
    await run(w);
    w.now += 20 * MINUTE;
    await run(w);
    expect(w.mails).toEqual([]);
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-program']);
  });
});

describe('planned work, the forced test and the update notice', () => {
  it.each([
    ['MT1\'s maintenance flag', (w: World) => w.present.add(H.maintenanceFlag), 'maintenance-flag'],
    ['a detached step', (w: World) => { w.steps = 'ms-step-101010.service loaded active running /bin/bash /root/ms-step.sh\n'; }, 'detached-step'],
    ['the runner\'s start after a restart', (w: World) => { w.afterRestart = 'activating'; }, 'runner-after-restart'],
    ['the planned-work mark', (w: World) => w.present.add(H.plannedMark), 'planned-work-mark']
  ])('%s pauses it: nothing is counted or mailed, and a first sighting before it is forgotten', async (_name, pause, why) => {
    const w = server();
    brokenDatabase(w);
    await run(w);
    expect(w.state.pending).toHaveLength(3);
    pause(w);
    const before = w.calls.length;
    await expect(next(w)).resolves.toMatchObject({ outcome: 'paused', exitCode: 0 });
    expect(w.logged.at(-1)).toMatchObject({ event: 'PREVIEW_HEALTH_WATCH_PAUSED', why });
    expect(w.mails).toEqual([]);
    expect(w.state).toMatchObject({ pending: [], pendingAt: null });
    // While paused it reads nothing of the database, the units or the API.
    expect(w.calls.slice(before).some(argv => argv[0] === L.runuser || argv[0] === L.journalctl || argv[0] === H.aptCache || argv.includes('--failed'))).toBe(false);
  });

  it('a pause never sends the recovered email, and a broken site already announced stays announced through it', async () => {
    const w = server();
    brokenDatabase(w);
    await run(w); await next(w);
    w.present.add(H.maintenanceFlag);
    await next(w);
    expect(w.state.announced).toEqual(['database', 'program', 'apierrors']);
    w.present.clear();
    w.newConnection = server().newConnection; w.exe = PROGRAM; w.apiLines = [];
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-database_program_apierrors', 'health-recovered-database_program_apierrors']);
  });

  it('unread signs of planned work do not pause it: a pause hides an outage, so it needs evidence', async () => {
    const w = server();
    const base = commands(w);
    w.exe = `${PROGRAM} (deleted)`;
    const runner = async (argv: string[]) => (argv.includes('ms-step-*') ? done('', 1) : base(argv));
    await watch.runHealthWatch({ deps: { run: runner, now: () => w.now, log: (e: unknown) => w.logged.push(e), readText: async (p: string) => w.files.get(p) ?? null, readLink: async () => w.exe, exists: async () => false, readState: async () => ({ value: null, found: false }), writeState: async () => undefined, markUnwritable: async () => true, clearUnwritable: async () => undefined, mail: async () => ({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT' }) } });
    expect(w.logged.some(event => event.event === 'PREVIEW_HEALTH_WATCH_PAUSED')).toBe(false);
    expect(checksOf(w)).toHaveLength(5);
  });

  it('a failure forced by hand is mailed at once, as a test, and the next timer run says it is over', async () => {
    const w = server();
    await expect(run(w, { forced: true })).resolves.toMatchObject({ outcome: 'failing', failing: ['forced'], exitCode: 0 });
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-forced']);
    expect(w.logged).toContainEqual({ event: 'PREVIEW_HEALTH_WATCH_CHECK', check: 'forced', ok: false, why: 'FORCED_BY_HAND', note: 'a test: nothing is broken' });
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-forced', 'health-recovered-forced']);
    expect(watch.parseHealthArgs([])).toEqual({ forced: false });
    expect(watch.parseHealthArgs(['--force-failure'])).toEqual({ forced: true });
    for (const argv of [['--force'], ['--force-failure', 'x'], ['--test']]) expect(watch.parseHealthArgs(argv)).toBeNull();
  });

  it('a newer version of any held package that waits is mailed once per set of versions, each with both versions', async () => {
    const w = server();
    // An installed extension built for the PostgreSQL 18 program is held too, and looked at too.
    w.held = 'ii |postgresql-18\nii |postgresql-18-pgvector\nrc |postgresql-18-old\n';
    const both = (one: string, two: string) => `${policy(NEW, one)}postgresql-18-pgvector:\n  Installed: 0.8.0-1\n  Candidate: ${two}\n  Version table:\n`;
    w.policy = both('18.8-0ubuntu0.26.04.1', '0.8.0-1');
    await run(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-update-waiting']);
    expect(w.mails[0]!.lines.join('\n')).toContain(`"event":"PREVIEW_HEALTH_WATCH_UPDATE_WAITING","packages":[{"package":"postgresql-18","installed":"${NEW}","candidate":"18.8-0ubuntu0.26.04.1"}]`);
    expect(w.state.updateAnnounced).toBe('postgresql-18=18.8-0ubuntu0.26.04.1');
    await next(w); await next(w);
    expect(w.mails).toHaveLength(1);
    // The extension alone gets a newer version: a new set, one more email.
    w.policy = both('18.8-0ubuntu0.26.04.1', '0.8.1-1');
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-update-waiting', 'health-update-waiting']);
    expect(w.mails[1]!.lines.join('\n')).toContain('{"package":"postgresql-18-pgvector","installed":"0.8.0-1","candidate":"0.8.1-1"}');
    // Installed: no more email; an unread list is said, never mailed.
    w.policy = `${policy('18.8-0ubuntu0.26.04.1', '18.8-0ubuntu0.26.04.1')}postgresql-18-pgvector:\n  Installed: 0.8.1-1\n  Candidate: 0.8.1-1\n`;
    w.installed = '18.8-0ubuntu0.26.04.1'; w.newConnection = { ...w.newConnection, stdout: 'new connection ok 41 500 18.8 (Ubuntu)\n' };
    await next(w);
    w.policy = 'nothing here';
    await next(w);
    expect(w.mails).toHaveLength(2);
    expect(w.logged.at(-1)).toEqual({ event: 'PREVIEW_HEALTH_WATCH_OK', checks: 5 });
    expect(w.logged).toContainEqual({ event: 'PREVIEW_HEALTH_WATCH_UPDATE_UNREAD', held: ['postgresql-18', 'postgresql-18-pgvector'], read: [] });
  });

  it('a pause lasts at most 2 hours: then the watch checks again, and its email says planned work was marked too long', async () => {
    const w = server();
    w.present.add(H.plannedMark);
    w.states[RUNNER] = 'inactive';
    await run(w);
    expect(w.state.pausedSince).toBe(START);
    // A test by hand during the pause leaves the pause's start as it was.
    w.now += MINUTE;
    await run(w, { forced: true });
    expect(w.state.pausedSince).toBe(START);
    w.mails.length = 0;
    w.now = START + 2 * 60 * MINUTE;
    await run(w);
    expect(w.logged.at(-1)).toMatchObject({ event: 'PREVIEW_HEALTH_WATCH_PAUSED', why: 'planned-work-mark', markedMinutes: 120 });
    await next(w);
    expect(checksOf(w).filter(event => event.check === 'planned').at(-1)).toEqual({ event: 'PREVIEW_HEALTH_WATCH_CHECK', check: 'planned', ok: false, why: 'MARKED_FOR_TOO_LONG', mark: 'planned-work-mark', markedHours: 2 });
    expect(w.mails).toEqual([]);
    await next(w);
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-units_planned']);
    // The work is over: the mark goes and the runner runs again; one email that it is over.
    w.present.clear(); w.states[RUNNER] = 'active';
    await next(w);
    // The test by hand during the pause was announced too, so the email that it is over names it with the rest.
    expect(w.mails.map(mail => mail.name)).toEqual(['health-failed-units_planned', 'health-recovered-units_planned_forced']);
    expect(w.state.pausedSince).toBeNull();
  });
});

describe('the state is written first, then the email goes', () => {
  it('an email that did not go out fails the run once, and is not tried again by the next run', async () => {
    const w = server();
    w.exe = `${PROGRAM} (deleted)`;
    w.mailResult = 'PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED';
    await run(w);
    await expect(next(w)).resolves.toMatchObject({ exitCode: 1, sent: [{ notice: 'health-failed-program', mailed: false }] });
    expect(w.state.announced).toEqual(['program']);
    w.mailResult = 'PREVIEW_LIFECYCLE_ALERT_SENT';
    await expect(next(w)).resolves.toMatchObject({ exitCode: 0, sent: [] });
    expect(w.mails).toHaveLength(1);
    // The 30-minute rule's suppression counts as gone out.
    const v = server();
    v.exe = `${PROGRAM} (deleted)`; v.mailResult = 'PREVIEW_LIFECYCLE_ALERT_SUPPRESSED';
    await run(v);
    await expect(next(v)).resolves.toMatchObject({ exitCode: 0 });
  });

  it('a state that cannot be written (a full disk) mails nothing and fails the run once, not every 5 minutes', async () => {
    const w = server();
    w.exe = `${PROGRAM} (deleted)`;
    w.writeFails = true;
    await expect(run(w)).resolves.toMatchObject({ outcome: 'failed', exitCode: 1 });
    expect(w.logged.at(-1)).toEqual({ event: 'PREVIEW_HEALTH_WATCH_FAILED', reason: 'STATE_UNWRITABLE' });
    // The next runs end quietly: the alert path, which cannot record its own sends on a full disk either, is started once.
    for (let i = 0; i < 3; i++) await expect(next(w)).resolves.toMatchObject({ outcome: 'failed', exitCode: 0 });
    expect(w.logged.at(-1)).toEqual({ event: 'PREVIEW_HEALTH_WATCH_FAILED', reason: 'STATE_UNWRITABLE', alreadyReported: true });
    expect(w.mails).toEqual([]);
    // Room again: the state is written, the mark goes, and a later failure to write is reported once more.
    w.writeFails = false;
    await expect(next(w)).resolves.toMatchObject({ exitCode: 0 });
    expect(w.unwritableMarked).toBe(false);
    w.writeFails = true;
    await expect(next(w)).resolves.toMatchObject({ exitCode: 1 });
  });

  it('the /run mark is made once: the second call finds it there', async () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'health-watch-run-')));
    const config = { ...H, unwritableMark: join(dir, 'unwritable') };
    const w = server();
    w.writeFails = true;
    const deps = { run: commands(w), now: () => w.now, log: (event: unknown) => w.logged.push(event), readText: async (path: string) => w.files.get(path) ?? null, readLink: async () => w.exe, exists: async () => false,
      readState: async () => ({ value: null, found: false }), writeState: async () => { if (w.writeFails) throw new Error('ENOSPC'); }, mail: async () => ({ event: 'PREVIEW_LIFECYCLE_ALERT_SENT' }) };
    await expect(watch.runHealthWatch({ config, deps })).resolves.toMatchObject({ exitCode: 1 });
    await expect(watch.runHealthWatch({ config, deps })).resolves.toMatchObject({ exitCode: 0 });
    expect(statSync(config.unwritableMark).isFile()).toBe(true);
    w.writeFails = false;
    await watch.runHealthWatch({ config, deps });
    expect(() => statSync(config.unwritableMark)).toThrow();
  });

  it('a state file of another shape starts again from nothing announced, and says so', async () => {
    const w = server();
    w.stateFound = true; w.state = null;
    await run(w);
    expect(w.logged[0]).toMatchObject({ event: 'PREVIEW_HEALTH_WATCH_STATE_RESET' });
    expect(w.state).toEqual({ version: 1, announced: [], pending: [], pendingAt: null, pausedSince: null, updateAnnounced: null });
    const fresh = { version: 1, announced: [], pending: [], pendingAt: null, pausedSince: null, updateAnnounced: null };
    for (const bad of [{}, { ...fresh, version: 2 }, { ...fresh, announced: ['nope'] }, { ...fresh, announced: ['units', 'units'] }, { ...fresh, pendingAt: 1.5 }, { ...fresh, pausedSince: -1 },
      { ...fresh, updateAnnounced: 'a b' }, { ...fresh, updateAnnounced: '18.8-1' }, { ...fresh, more: 1 }, { version: 1, announced: [], pending: [], pendingAt: null, updateAnnounced: null }])
      expect(watch.stateOf(bad), JSON.stringify(bad)).toBeNull();
    expect(watch.stateOf({ ...fresh, announced: ['units', 'database'], pendingAt: 5, pausedSince: 3, updateAnnounced: 'postgresql-18=1:18.8-1 postgresql-18-jit=1:18.8-1' }))
      .toEqual({ ...fresh, announced: ['database', 'units'], pendingAt: 5, pausedSince: 3, updateAnnounced: 'postgresql-18=1:18.8-1 postgresql-18-jit=1:18.8-1' });
  });

  it('on disk: root-only 0600 in a 0700 folder, read back exactly; a file others may read is not trusted', async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'health-watch-')));
    const layout = { ...L, stateDir: join(base, 'lifecycle'), ownerUid: process.getuid!(), ownerGid: process.getgid!() };
    await expect(watch.readState(layout)).resolves.toEqual({ value: null, found: false });
    const value = { version: 1, announced: ['units'], pending: ['units'], pendingAt: START, pausedSince: null, updateAnnounced: `postgresql-18=${NEW}` };
    await watch.writeState(layout, value);
    const path = join(layout.stateDir, 'health-watch.json');
    expect((statSync(path).mode & 0o777).toString(8)).toBe('600');
    expect((statSync(layout.stateDir).mode & 0o777).toString(8)).toBe('700');
    await expect(watch.readState(layout)).resolves.toEqual({ value, found: true });
    chmodSync(path, 0o644);
    await expect(watch.readState(layout)).resolves.toEqual({ value: null, found: true });
    chmodSync(path, 0o600);
    writeFileSync(path, '{"version":1,"version":1}');
    await expect(watch.readState(layout)).resolves.toEqual({ value: null, found: true });
  });
});

describe('the emails, through alert.mjs\'s own owner-only path', () => {
  const me = { uid: process.getuid!(), gid: process.getgid!() };
  const owner = ['owner', 'example.invalid'].join('@');
  /** A throwaway alert folder (recipient file and owner list), and a mail function that composes each email as runAlert does. */
  function mailbox(w: World) {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'health-watch-mail-')));
    const lockRoot = join(base, 'lifecycle');
    mkdirSync(lockRoot); chmodSync(lockRoot, 0o755);
    mkdirSync(join(base, 'state')); chmodSync(join(base, 'state'), 0o700);
    const layout = { ...L, ownerUid: me.uid, ownerGid: me.gid, lockRoot, alertRecipientPath: join(lockRoot, 'alert-recipient'), stateDir: join(base, 'state'), ownerAlertDigestsPath: join(lockRoot, 'owner-alert-digests.json') };
    writeFileSync(layout.ownerAlertDigestsPath, JSON.stringify({ version: 1, ownerSha256: [createHash('sha256').update(owner).digest('hex')] })); chmodSync(layout.ownerAlertDigestsPath, 0o600);
    writeFileSync(layout.alertRecipientPath, `${owner}\n`); chmodSync(layout.alertRecipientPath, 0o600);
    const sent: string[] = [];
    const mail = async (name: string, lines: string[]) => {
      const notice = alert.parseNotice(name);
      expect(notice, name).not.toBeNull();
      return alert.runAlert({ unit: notice.unit, notice, layout, deps: { now: () => w.now, readJournal: async () => lines, readUnitState: async () => { throw new Error('a notice reads no unit state'); }, sendmail: async (bytes: Buffer) => { sent.push(bytes.toString('utf8')); }, log: () => undefined } });
    };
    return { sent, mail };
  }
  const body = (mail: string) => mail.slice(mail.indexOf('\r\n\r\n'));

  it('the morning of 8 December and after: plain subjects, what to do first, the watch\'s lines, and no address, secret or foreign text', async () => {
    const w = server();
    const box = mailbox(w);
    brokenDatabase(w);
    await run(w, box); await next(w, box);
    w.newConnection = server().newConnection; w.exe = PROGRAM; w.apiLines = [];
    await next(w, box);
    w.policy = policy(NEW, '18.8-0ubuntu0.26.04.1');
    await next(w, box);
    expect(box.sent).toHaveLength(3);
    const [failed, recovered, update] = box.sent as [string, string, string];
    expect(failed).toContain('Subject: Preview: the site does not work as it should (the database, the database\'s program, the API)');
    expect(failed).toContain('The health watch found a problem on two checks in a row, five minutes apart');
    expect(failed).toContain('  DBUPDATE_LOOK, then DBUPDATE as a detached run, on your yes. When the database refuses new connections, first: systemctl restart debateai-preview-postgresql');
    expect(failed).toContain('"why":"LIBRARY_LOAD_FAILED"');
    expect(failed).toContain('systemctl status debateai-preview-health-watch.service');
    expect(recovered).toContain('Subject: Preview: the site works again (the database, the database\'s program, the API)');
    expect(recovered).toContain('Nothing needs doing, unless its cause is still to be understood.');
    expect(update).toContain('Subject: Preview: a newer version of the database\'s program waits (DBUPDATE)');
    expect(update).toContain('"candidate":"18.8-0ubuntu0.26.04.1"');
    expect(update).toContain('You get this email once for each new set of versions.');
    for (const mail of box.sent) {
      // The notice's own unit line (debateai-preview-notice@<name>.service) is the one '@' the email carries.
      const text = body(mail).split('\r\n').filter(line => !line.startsWith('Unit: debateai-preview-notice@health-')).join('\n');
      expect(text).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/);
      expect(text).not.toMatch(/\b(?:\d{1,3}\.){3}\d{1,3}\b/);
      for (const foreign of [SYMBOL, 'plpgsql.so', REQUEST_ID, '/v1/auth/login', '[EMAIL]', '[IP]']) expect(text).not.toContain(foreign);
    }
  });

  it('a units failure and the forced test say what to look at, read-only', async () => {
    const w = server();
    const box = mailbox(w);
    w.states[GATEWAY] = 'failed'; w.failed = [GATEWAY];
    await run(w, box); await next(w, box);
    expect(box.sent[0]).toContain('Subject: Preview: the site does not work as it should (the services)');
    expect(box.sent[0]).toContain('"The health watch", says what each check means');
    expect(box.sent[0]).toContain('  systemctl list-units --failed --no-pager');
    expect(box.sent[0]).toContain(`${GATEWAY}: failed`);
    // An instance keeps its name in the email: the address filter does not blank it.
    const u = server();
    const runnerBox = mailbox(u);
    u.states[RUNNER] = 'failed';
    await run(u, runnerBox); await next(u, runnerBox);
    expect(runnerBox.sent[0]).toContain(`${SHOWN_RUNNER}: failed`);
    expect(runnerBox.sent[0]).not.toContain('[EMAIL]');
    const v = server();
    const test = mailbox(v);
    await run(v, { forced: true, mail: test.mail }); await next(v, test);
    expect(test.sent[0]).toContain('Subject: Preview: the site does not work as it should (a test)');
    expect(test.sent[0]).toContain('to try this email: nothing is broken');
    expect(test.sent[1]).toContain('Subject: Preview: the site works again (a test)');
    expect(test.sent[1]).toContain('The watch and its two emails work.');
  });
});

const guideText = () => readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/README.md'), 'utf8');
describe('the watch\'s lists and thresholds, against the guide', () => {
  const guide = guideText();
  const look = (() => { const at = guide.indexOf('# RESTART_LOOK: '); return guide.slice(at, guide.indexOf('```', at)); })();

  it('its core units are RESTART_LOOK\'s core list, with the current release\'s API and website added by label', () => {
    const list = /for KU in (core:[^;]*); do/.exec(look)![1]!.split(' ').map(entry => entry.replace(/^"|"$/g, ''));
    const core = list.filter(entry => entry.startsWith('core:')).map(entry => entry.slice(5));
    expect([...H.core]).toEqual(core.filter(unit => !unit.startsWith('$')));
    expect(core.filter(unit => unit.startsWith('$'))).toEqual(['$API.service', '$WEB.service']);
    // The runner is RESTART_LOOK's "hand" unit: started by hand, then it runs; the watch wants it running.
    expect(list).toContain('hand:$RUN.service');
    // RESTART_LOOK knows the watch's own timer.
    expect(list).toContain('seen:debateai-preview-health-watch.timer');
  });

  it('its failed list covers the units RESTART_GO records as the site\'s', () => {
    const go = (() => { const at = guide.indexOf('# RESTART_GO: '); return guide.slice(at, guide.indexOf('```', at)); })();
    const record = /systemctl list-units --type=service,timer,socket,target --state=active --no-legend --plain ([^|]*)\|/.exec(go)![1]!.trim().split(' ').map(entry => entry.replace(/'/g, ''));
    expect([...H.failedPatterns]).toEqual(record);
    // Its own oneshot is never recorded as a unit that ran before (RESTART_GO, DBLIMIT and DBUPDATE).
    expect(guide.match(/-\(halt-watch\|addresses\|health-watch\)\\\.service\$/g)).toHaveLength(3);
    expect(guide).not.toContain('-(halt-watch|addresses)\\.service$');
  });

  it('the thresholds are the ones the guide gives, and the timer runs every 5 minutes, first 10 minutes after a boot', () => {
    expect(watch.LIMITS).toEqual({ apiWindowMs: 300_000, apiFailuresAt: 3, pendingFreshMs: 900_000, maxPauseMs: 7_200_000, connectionsShare: 0.75 });
    const timer = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/systemd/debateai-preview-health-watch.timer'), 'utf8');
    expect(timer).toMatch(/^OnUnitActiveSec=5min$/m);
    expect(timer).toMatch(/^OnBootSec=10min$/m);
    const section = guide.slice(guide.indexOf('## The health watch (HEALTHWATCH)'), guide.indexOf('## The runner after an unplanned restart')).replace(/\s+/g, ' ');
    expect(section).toContain('3 `api.request.failed` in 5 minutes: a healthy day has none');
    expect(section).toContain('A check must fail on two runs in a row, about five minutes apart, before it is mailed.');
    expect(section).toContain('the first run 10 minutes after a boot');
    for (const code of ['LIBRARY_LOAD_FAILED', 'CONNECTION_FAILED', 'REFUSED', 'NO_ANSWER_IN_TIME']) expect(section).toContain(`\`${code}\``);
  });

  it('the database check is read-only, one line of its own language, and bounded in time; it also counts connections', () => {
    expect(watch.NEW_CONNECTION_SQL).toEqual(["SET statement_timeout = '10s'", 'SET default_transaction_read_only = on', "DO LANGUAGE plpgsql 'BEGIN PERFORM 1; END'",
      "SELECT 'new connection ok ' || (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend') || ' ' || current_setting('max_connections') || ' ' || current_setting('server_version')"]);
    // The count is the connection budget's own alert query.
    const budget = readFileSync(resolve(import.meta.dirname, '../../docs/operations/2026-10-10-database-connection-budget.md'), 'utf8');
    expect(budget).toContain("SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend';");
    expect(budget).toContain('**Connections in use above 375** (three quarters of 500');
    expect(watch.judgeNewConnection(done('new connection ok 41 500 18.7 (Ubuntu 18.7-1)\n'))).toEqual({ ok: true, running: '18.7', used: 41, limit: 500 });
    expect(watch.judgeNewConnection(done('new connection ok 18.7 (Ubuntu 18.7-1)\n'))).toMatchObject({ ok: false, why: 'UNEXPECTED_ANSWER' });
    expect(watch.upstreamVersion('1:18.7-0ubuntu0.26.04.1')).toBe('18.7');
    expect(watch.upstreamVersion('18.7')).toBe('18.7');
    expect(watch.upstreamVersion('a b')).toBeNull();
    expect(watch.parseHeld('ii |postgresql-18\nrc |postgresql-18-old\nii |postgresql-18-jit\nun |x\n')).toEqual(['postgresql-18', 'postgresql-18-jit']);
    expect([...watch.parsePolicies(policy('(none)', '18.7-1'))]).toEqual([['postgresql-18', { installed: '(none)', candidate: '18.7-1' }]]);
    expect(watch.waitingOf(['postgresql-18'], watch.parsePolicies(policy('(none)', '18.7-1')))).toEqual([]);
    expect(watch.decideUpdate({ state: { updateAnnounced: null }, waiting: [] })).toEqual({ next: { updateAnnounced: null }, mail: false });
  });

  it('a unit\'s instance is shown only when it is a release label, and never with its suffix', () => {
    expect(watch.shownUnit(`debateai-preview-runner@${LABEL}.service`)).toBe(`debateai-preview-runner@${LABEL}`);
    expect(watch.shownUnit(`sshd@7-${ADDRESS}:22-${ADDRESS}:4242.service`)).toBe('sshd@<instance>');
    expect(watch.shownUnit('postfix@-.service')).toBe('postfix@<instance>');
    expect(watch.shownUnit('caddy.service')).toBe('caddy.service');
  });

  it('one run\'s outside calls, at worst, take 175 s: well under the unit\'s limit of 300 s', () => {
    const sum = Object.values(watch.RUN_LIMITS_MS).reduce((total: number, ms) => total + (ms as number), 0);
    expect(sum).toBe(175_000);
    const unit = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/systemd/debateai-preview-health-watch.service'), 'utf8');
    expect(Number(/^TimeoutStartSec=(\d+)$/m.exec(unit)![1]) * 1000).toBeGreaterThanOrEqual(sum + 120_000);
    expect(unit).toContain('175 s');
    // Two emails, each bounded by alert.mjs's own sendmail limit.
    expect(watch.RUN_LIMITS_MS.mails).toBe(2 * 15_000);
    expect(readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/alert.mjs'), 'utf8')).toMatch(/sendmail, '-t', '-i', '-odi', '-f', layout\.mailFrom\], \{ env: \{ PATH: '\/usr\/sbin:\/usr\/bin:\/bin' \}, stdin: message, timeoutMs: 15000,/);
  });

  it('the held packages are read with the same format and names as DBHOLD and DBUPDATE read them', () => {
    expect(guideText()).toContain(`dpkg-query -W -f='${H.heldFormat}' ${H.heldPatterns.map((name: string) => `'${name}'`).join(' ')}`);
  });
});

describe('the guide\'s install, test and off switch', () => {
  const guide = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/README.md'), 'utf8');
  const section = guide.slice(guide.indexOf('\n## The health watch (HEALTHWATCH)\n'), guide.indexOf('\n## The runner after an unplanned restart\n'));
  const blocks = [...section.matchAll(/```sh\n([\s\S]*?)```/g)].map(match => match[1]!.replace(/\n$/, '').split('\n'));
  const INSTALL = blocks.find(lines => lines.some(line => line.startsWith('# HEALTHWATCH: ')))!;
  const unitFile = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/systemd/debateai-preview-health-watch.service'), 'utf8');
  const execStart = /^ExecStart=(.*)$/m.exec(unitFile)![1]!;

  it('HEALTHWATCH is a step of the runbook\'s form: it parses, names itself, ends with its DONE line, and stops only with its own NOT_DONE line', () => {
    expect(INSTALL[0]).toBe('set -euo pipefail');
    expect(INSTALL[1]).toMatch(/^# HEALTHWATCH: \S/);
    expect(INSTALL.slice(-2)).toEqual(['echo HEALTHWATCH_DONE', 'exit 0']);
    expect(spawnSync('bash', ['-n'], { input: INSTALL.join('\n') }).status).toBe(0);
    for (const [index, line] of INSTALL.entries()) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('HEALTHWATCH');
      if (line.includes('_NOT_DONE')) expect(`${line}\n${INSTALL[index + 1] ?? ''}`, line).toMatch(/exit 1/);
      expect(line, line).not.toMatch(/\|\s*grep -[a-zA-Z]*q/);
    }
    // The timer is switched on only after a first run by hand ended with its own line.
    const at = (start: string) => INSTALL.findIndex(line => line.startsWith(start));
    expect(at('systemctl start "$U.service"')).toBeLessThan(at('systemctl enable --now "$U.timer"'));
    expect(at('if [ "$(journalctl -u "$U" --since "@$T1"')).toBeLessThan(at('systemctl enable --now "$U.timer"'));
  });

  it('a service stopped on purpose: the guide says an email follows unless the planned-work mark is set, and how to set and clear it', () => {
    const flat = section.replace(/\s+/g, ' ');
    expect(flat).toContain('**A runner, or any other service, stopped by hand on purpose** is mailed like a crash: one email about 10 minutes later (two runs in a row), unless the planned-work mark is set.');
    expect(section).toContain(`install -o root -g root -m 0600 /dev/null ${H.plannedMark}`);
    expect(section).toContain(`mv ${H.plannedMark} "/root/preview-archive/planned-work.done-$(date -u +%Y%m%dT%H%M%SZ)"`);
    expect(flat).toContain('A pause lasts at most **2 hours** from when the watch first sees the mark.');
    // Beside the one step of these guides that stops the runner by hand outside a detached run: the whole-server restore.
    const back = guide.slice(guide.indexOf('### If it does not come back'), guide.indexOf('### What the first restart taught')).replace(/\s+/g, ' ');
    expect(back).toContain("`systemctl stop 'debateai-preview-ui@*' 'debateai-preview-api@*' 'debateai-preview-runner@*'`, then each gate's `stop` (MAIN-SITE.md 6.5 (a)), so the gates stay halted. Where the health watch is installed, it emails about 10 minutes later that these do not run, unless the planned-work mark is set first");
    // DBUPDATE says plainly that it starts a runner that was stopped on purpose, and prints what it will start first.
    const database = guide.slice(guide.indexOf("## The database's program and its updates"), guide.indexOf('## The health watch (HEALTHWATCH)')).replace(/\s+/g, ' ');
    expect(database).toContain('It starts the runner too when the runner was stopped on purpose: stop it again afterwards if it must stay stopped.');
    expect(database).toContain('**The order.** Install the health watch first (HEALTHWATCH, at the next upload), then DBHOLD.');
  });

  it('the test by hand runs the unit\'s own command with --force-failure, and the off switch and the way out are there', () => {
    expect(section).toContain(`${execStart} --force-failure`);
    expect(section).toContain('`systemctl disable --now debateai-preview-health-watch.timer`');
    expect(section).toContain('mv /etc/systemd/system/debateai-preview-health-watch.service "/root/preview-archive/debateai-preview-health-watch.service.out-$(date -u +%Y%m%dT%H%M%SZ)"');
    const flat = section.replace(/\s+/g, ' ');
    expect(flat).toContain('"Preview: the site does not work as it should (a test)"');
    expect(flat).toContain('"Preview: the site works again (a test)"');
  });
});
