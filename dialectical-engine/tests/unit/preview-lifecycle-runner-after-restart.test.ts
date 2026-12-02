// The runner's one start after an unplanned restart (deploy/preview-lifecycle/v1/runner-after-restart.mjs). The script
// gathers every fact through commands and small files it is handed (`deps`), so these tests give it a whole fake server:
// systemctl (unit states, starts), journalctl (the API's and the runner's lines), pg_isready, release-check.mjs status,
// psql's ledger count, docker, the gateway witness, the gates' status, pgrep, the files under /proc, /etc and /root, and
// the mail. Each test changes one fact of the night it was built for and reads what the script started and mailed.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const after = await import('../../deploy/' + 'preview-lifecycle/v1/runner-after-restart.mjs');
const alert = await import('../../deploy/' + 'preview-lifecycle/v1/alert.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');
const switcher = await import('../../deploy/' + 'preview-lifecycle/v1/release-switch.mjs');

const C = after.AFTER_RESTART;
const L = common.LAYOUT;
const LABEL = '23402d10e-r42-v1';
const KEY = 'r42-23402d10e123';
const OLD_LABEL = '1a2b3c4d5-r41-v1';
const BOOT_ID = '11111111-2222-4333-8444-555555555555';
const EARLIER_BOOT = '99999999-8888-4777-8666-555555555555';
// 21:30 UTC, ten minutes after the boot (the night's restart was at 23:06 Bucharest time, 21:06 UTC).
const NOW = Date.parse('2026-12-02T21:30:00Z');
const BOOT_AT = NOW - 600_000;
const HOST = 'preview-host';
const ADDRESS = ['10', '200', '0', '5'].join('.');
const CONTAINER = 'c'.repeat(64);
const API_INVOCATION = 'a'.repeat(32);
const API = `debateai-preview-api@${LABEL}.service`, WEB = `debateai-preview-ui@${LABEL}.service`, RUNNER = `debateai-preview-runner@${LABEL}.service`;
const GATEWAY = 'debateai-preview-hatchet-gateway.service';
const RECORD = '/root/preview-archive/main-site/restart/20261125T010203Z';
const iso = (ms: number) => new Date(ms).toISOString();

type Facts = { LoadState: string; ActiveState: string; Result: string; NRestarts: string; InvocationID: string };
const unit = (ActiveState: string, Result = 'success', more: Partial<Facts> = {}): Facts => ({ LoadState: 'loaded', ActiveState, Result, NRestarts: '0', InvocationID: 'f'.repeat(32), ...more });
const startedLine = (fields: Record<string, unknown> = {}) => `PREVIEW_RUNNER_STARTED ${JSON.stringify({ schemaVersion: 'preview-auth-dev-runner-startup-v2', service: 'runner', selectedRegisterVersion: '42', releaseKey: KEY, deploymentMode: 'preview', startupDispatched: 0, ...fields })}`;
// The night's two known lines about old debates on settings version 37.
const OLD_VERSION_LINE = JSON.stringify({ kind: 'DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED', version: '37', code: 'REGISTER_PROMPT_CONTRACT_HASH_MISMATCH' });
const OLD_TODAY_LINE = JSON.stringify({ kind: 'DEBATEAI_RUNNER_RUN_SETTINGS_TODAY', runId: 'run-1', ownVersion: '37', usedVersion: '42', switchedOnVersion: '42', code: 'REGISTER_PROMPT_CONTRACT_HASH_MISMATCH' });

/** The night of the restart, as the server stood: everything up but the gateway (failed) and the runner (inactive). */
function night() {
  const gateNames = ['deepinfra', 'anthropic', 'perplexity', 'bedrock', 'nanogpt'];
  const w = {
    now: NOW,
    files: new Map<string, string>([
      [C.bootIdPath, `${BOOT_ID}\n`], [C.uptimePath, '600.00 2400.00\n'],
      [C.targetDropin, switcher.renderTargetDropin(LABEL)],
      [`/opt/debateai-v3-preview/artifacts/lifecycle-current-${LABEL}/api-native.json`, JSON.stringify({ schema: 'x', verifiedAt: iso(BOOT_AT + 120_000), ledgerCount: 190 })],
      // A week-old record that RESTART_UP ran on in its own boot: the night's case, not this boot's.
      [C.restartLast, `${RECORD}\n`], [`${RECORD}/boot-id-before`, `${EARLIER_BOOT}\n`], [`${RECORD}/up-runs`, `${Math.floor(Date.parse('2026-11-25T01:20:00Z') / 1000)}\n`],
      ...C.gates.map((gate: any) => [gate.go, JSON.stringify({ target_host: HOST, allowed_peer_uids: [1001] })] as [string, string])
    ]),
    units: {
      [API]: unit('active', 'success', { InvocationID: API_INVOCATION }), [WEB]: unit('active'), [RUNNER]: unit('inactive'),
      'debateai-preview-hatchet.service': unit('active'), [GATEWAY]: unit('failed', 'exit-code'),
      ...Object.fromEntries(C.gates.map((gate: any) => [gate.unit, unit('active')]))
    } as Record<string, Facts>,
    targetWants: ['debateai-preview-postgresql.service', 'debateai-preview-hatchet.service', GATEWAY, API, WEB, 'debateai-preview-runner-after-restart.service', ...C.gates.map((gate: any) => gate.unit)],
    allow: `127.0.0.1/32 ${ADDRESS}/32`,
    pgReady: true,
    statusCode: 0,
    status: { event: 'PREVIEW_RELEASE_STATUS', releases: [
      { label: OLD_LABEL, releaseKey: 'r41-1a2b3c4d5e6f', slot: 'A', state: 'RETIRED', units: { api: 'inactive', ui: 'inactive', runner: 'inactive' }, openWork: 0 },
      { label: LABEL, releaseKey: KEY, slot: 'B', state: 'CURRENT', units: { api: 'active', ui: 'active', runner: 'inactive' }, openWork: 0 }
    ] as any[], bad: [] as any[] },
    apiLines: [JSON.stringify({ event: 'PREVIEW_LIFECYCLE_PRESTART_READY', service: 'api', label: LABEL, releaseKey: KEY, registerVersion: '42' }), `PREVIEW_API_STARTED ${JSON.stringify({ releaseKey: KEY, pid: 4242 })}`],
    ledger: 190,
    containers: [CONTAINER],
    address: ADDRESS,
    witness: { code: 0, stdout: 'gateway route witness: PASS\n' },
    gates: Object.fromEntries(gateNames.map(name => [name, { state: 'active', window_open: true, today_spend_usd: 1.25 }])) as Record<string, any>,
    upgrading: [] as string[],
    hostname: HOST,
    gatewayAfterStart: 'active',
    runnerLines: [JSON.stringify({ event: 'PREVIEW_LIFECYCLE_PRESTART_READY', service: 'runner', label: LABEL, releaseKey: KEY }), OLD_VERSION_LINE, startedLine(), OLD_TODAY_LINE],
    runnerAfterStart: unit('active', 'success'),
    runnerJournal: [] as string[],
    stamp: false,
    mailResult: 'PREVIEW_LIFECYCLE_ALERT_SENT',
    calls: [] as string[][], logged: [] as any[], mails: [] as { name: string; lines: string[] }[]
  };
  return w;
}
type World = ReturnType<typeof night>;

const done = (stdout: string, code = 0) => ({ code, timedOut: false, overflow: false, error: undefined, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0) });
const notFound: Facts = { LoadState: 'not-found', ActiveState: 'inactive', Result: 'success', NRestarts: '0', InvocationID: '' };

/** The fake server's commands, by their argv. Anything the script was not meant to run fails the test. */
function commands(w: World) {
  return async (argv: string[]) => {
    w.calls.push(argv);
    const [command, verb, target] = argv;
    if (command === L.systemctl && verb === 'show') {
      const property = argv.find(part => part.startsWith('--property='))!.slice('--property='.length);
      if (argv.includes('--value')) return done(`${property === 'IPAddressAllow' ? w.allow : property === 'Wants' && target === C.target ? w.targetWants.join(' ') : ''}\n`);
      const facts = w.units[target!] ?? notFound;
      return done(property.split(',').map(key => `${key}=${(facts as any)[key]}`).join('\n') + '\n');
    }
    if (command === L.systemctl && verb === 'reset-failed') return done('');
    if (command === L.systemctl && verb === 'start') {
      if (target === GATEWAY) w.units[GATEWAY] = unit(w.gatewayAfterStart, w.gatewayAfterStart === 'active' ? 'success' : 'exit-code');
      else if (target === RUNNER) { w.units[RUNNER] = w.runnerAfterStart; w.runnerJournal = w.runnerLines; }
      else throw new Error(`unexpected start of ${target}`);
      return done('');
    }
    if (command === L.journalctl) {
      if (argv.includes(`_SYSTEMD_INVOCATION_ID=${API_INVOCATION}`)) return done(`${w.apiLines.join('\n')}\n`);
      if (argv[1] === '-u' && argv[2] === RUNNER) return done(w.runnerJournal.map(line => `${line}\n`).join(''));
    }
    if (command === `${L.pgBin}/pg_isready`) return done('', w.pgReady ? 0 : 2);
    if (command === '/node' && verb === C.releaseCheck) {
      expect(argv).toEqual(['/node', C.releaseCheck, 'status']);
      return done(`${JSON.stringify(w.status)}\n`, w.statusCode);
    }
    if (command === L.runuser && argv.at(-1) === 'SELECT count(*) FROM public.debateai_schema_migration') return done(`${w.ledger}\n`);
    if (command === C.docker && verb === 'ps') return done(w.containers.map(id => `${id}\n`).join(''));
    if (command === C.docker && verb === 'inspect' && target === CONTAINER) return done(`${w.address}\n`);
    if (argv.join(' ') === C.witness.join(' ')) return done(w.witness.stdout, w.witness.code);
    if (command === C.python && argv[3] === 'status') {
      const gate = C.gates.find((one: any) => argv[2] === `${one.folder}/preview_budget_authority.py` && argv[5] === one.privateDir);
      return done(`${JSON.stringify(w.gates[gate.name])}\n`);
    }
    if (command === C.pgrep) return done('', w.upgrading.includes(argv[2]!) ? 0 : 1);
    throw new Error(`unexpected command: ${argv.join(' ')}`);
  };
}

async function run(w: World) {
  const result = await after.runAfterRestart({ deps: {
    run: commands(w), now: () => w.now, sleep: async (ms: number) => { w.now += ms; }, hostname: () => w.hostname, nodePath: '/node',
    log: (event: unknown) => w.logged.push(event), readText: async (path: string) => w.files.get(path) ?? null, exists: async (path: string) => w.files.has(path),
    claimStamp: async () => { if (w.stamp) return false; w.stamp = true; return true; },
    mail: async (name: string, lines: string[]) => { w.mails.push({ name, lines }); return { event: w.mailResult, unit: `debateai-preview-notice@${name}.service` }; }
  } });
  return result;
}
/** The units the script started, in order (reset-failed is not a start). */
const started = (w: World) => w.calls.filter(argv => argv[0] === L.systemctl && argv[1] === 'start').map(argv => argv[2]);
const refusedWith = (w: World) => w.logged.find(event => event.event === 'PREVIEW_RUNNER_AFTER_RESTART_REFUSED');
const STARTED_NOTICE = `runner-started-2120_${LABEL.replace(/-/g, '_')}`;
const refusedNotice = (check: string) => `runner-refused-${check}_${LABEL.replace(/-/g, '_')}`;

describe('the night it was built for', () => {
  it('gateway failed, runner inactive: the witness says PASS, the gateway starts, the runner starts once, and the owner gets the success email', async () => {
    const w = night();
    await expect(run(w)).resolves.toMatchObject({ outcome: 'started', exitCode: 0, mailed: true, notice: STARTED_NOTICE });
    expect(started(w)).toEqual([GATEWAY, RUNNER]);
    // The witness runs before the gateway's failed state is reset, and that before its start.
    const at = (match: (argv: string[]) => boolean) => w.calls.findIndex(match);
    const witness = at(argv => argv.join(' ') === C.witness.join(' '));
    const reset = at(argv => argv[1] === 'reset-failed' && argv[2] === GATEWAY);
    expect(witness).toBeGreaterThan(-1);
    expect(witness).toBeLessThan(reset);
    expect(reset).toBeLessThan(at(argv => argv[1] === 'start' && argv[2] === GATEWAY));
    expect(w.logged.at(-1)).toEqual({ event: 'PREVIEW_RUNNER_AFTER_RESTART_STARTED', runner: RUNNER, releaseKey: KEY, startupDispatched: 0, registerVersion: '42', oldDebatesLines: 2 });
    expect(w.mails).toHaveLength(1);
    expect(w.mails[0]!.name).toBe(STARTED_NOTICE);
    expect(w.mails[0]!.lines.join('\n')).toContain('PREVIEW_RUNNER_AFTER_RESTART_GATEWAY');
    // Never an address, an amount or the witness's own output in what it logs or mails.
    const said = JSON.stringify([w.logged, w.mails]);
    expect(said).not.toContain(ADDRESS);
    expect(said).not.toMatch(/usd|1\.25|witness: PASS/);
  });

  it('runs release-check.mjs with `status` alone, and changes nothing but the two starts', async () => {
    const w = night();
    await run(w);
    expect(w.calls.filter(argv => argv.includes(C.releaseCheck))).toEqual([['/node', C.releaseCheck, 'status']]);
    expect(w.calls.filter(argv => argv[0] === L.systemctl && !['show', 'start'].includes(argv[1]!))).toEqual([[L.systemctl, 'reset-failed', GATEWAY]]);
  });

  it('a gateway the boot started leaves the witness unasked and the gateway alone', async () => {
    const w = night();
    w.units[GATEWAY] = unit('active');
    await expect(run(w)).resolves.toMatchObject({ outcome: 'started' });
    expect(started(w)).toEqual([RUNNER]);
    expect(w.calls.some(argv => argv.join(' ') === C.witness.join(' '))).toBe(false);
  });
});

describe('it starts nothing and emails why', () => {
  const cases: [string, (w: World) => void, string][] = [
    ['the witness does not say PASS', w => { w.witness = { code: 0, stdout: 'gateway route witness: FAIL\n' }; }, 'witness'],
    ['the witness refuses', w => { w.witness = { code: 1, stdout: 'PASS\n' }; }, 'witness'],
    ['a release is STAGED (an upload)', w => { w.status.releases.push({ label: 'f00ba4000-r43-v1', releaseKey: 'r43-f00ba4000000', state: 'STAGED' }); }, 'staged'],
    ['a release is DRAINING', w => { w.status.releases[0]!.state = 'DRAINING'; }, 'draining'],
    ['the bad list names a stopped draining runner', w => { w.status.bad.push({ code: 'DRAINING_RUNNER_STOPPED', label: OLD_LABEL }); w.statusCode = 2; }, 'draining'],
    ['the release table refuses', w => { w.statusCode = 1; }, 'releasetable'],
    ['the current release is not the one the boot started', w => {
      w.files.set(C.targetDropin, switcher.renderTargetDropin(OLD_LABEL));
      w.units[`debateai-preview-api@${OLD_LABEL}.service`] = unit('active'); w.units[`debateai-preview-ui@${OLD_LABEL}.service`] = unit('active');
    }, 'releasetable'],
    ['no release is current', w => { w.status.releases[1]!.state = 'RETIRED'; }, 'releasetable'],
    ['the DeepInfra gate is down', w => { w.units['debateai-preview-provider-budget.service'] = unit('failed', 'exit-code'); }, 'gates'],
    ['the Anthropic gate is halted', w => { w.gates.anthropic = { state: 'halted', window_open: true }; }, 'gates'],
    ['a gate the target wants has its window closed', w => { w.gates.nanogpt = { state: 'active', window_open: false }; }, 'gates'],
    ['a gate the target wants is inactive', w => { w.units['debateai-preview-perplexity-budget.service'] = unit('inactive'); }, 'gates'],
    ['PostgreSQL does not answer', w => { w.pgReady = false; }, 'postgres'],
    ['the API gave up', w => { w.units[API] = unit('failed', 'start-limit-hit'); }, 'frontpair'],
    ['the website never comes up', w => { w.units[WEB] = unit('activating'); }, 'frontpair'],
    ['the boot target names no pair', w => { w.files.delete(C.targetDropin); }, 'boottarget'],
    ['a step was added since the API\'s database check', w => { w.ledger = 191; }, 'database'],
    ['the API logged no passed database check', w => { w.apiLines = w.apiLines.slice(1); }, 'database'],
    ['the database check\'s proof is from before this boot', w => { w.files.set(`/opt/debateai-v3-preview/artifacts/lifecycle-current-${LABEL}/api-native.json`, JSON.stringify({ verifiedAt: iso(BOOT_AT - 1000), ledgerCount: 190 })); }, 'database'],
    ['Hatchet\'s address is not in the gateway allow list', w => { w.allow = '127.0.0.1/32'; }, 'hatchet'],
    ['Hatchet\'s container does not run', w => { w.containers = []; }, 'hatchet'],
    ['Hatchet runs twice', w => { w.containers = [CONTAINER, 'd'.repeat(64)]; }, 'hatchet'],
    ['Hatchet\'s unit is not active', w => { w.units['debateai-preview-hatchet.service'] = unit('failed', 'exit-code'); }, 'hatchet'],
    ['a package upgrade runs', w => { w.upgrading = ['dpkg']; }, 'packages'],
    ['the server\'s name is not the gates\' target host', w => { w.hostname = 'another-host'; }, 'hostname'],
    ['the runner is failed', w => { w.units[RUNNER] = unit('failed', 'exit-code'); }, 'runnerstate'],
    ['the runner is starting', w => { w.units[RUNNER] = unit('activating'); }, 'runnerstate'],
    ['the runner\'s instance does not load', w => { w.units[RUNNER] = notFound; delete w.units[RUNNER]; }, 'runnerstate']
  ];
  it.each(cases)('%s', async (_name, change, check) => {
    const w = night();
    change(w);
    await expect(run(w)).resolves.toMatchObject({ outcome: 'refused', check, exitCode: 0, mailed: true });
    // The gateway is started only after every read-only check passed, and the runner never.
    expect(started(w)).toEqual([]);
    expect(w.calls.some(argv => argv[1] === 'reset-failed')).toBe(false);
    expect(refusedWith(w)).toMatchObject({ check, runnerStarted: false });
    // Before the boot target is read, or when the release table does not confirm it, the current release is not known,
    // and the email names none.
    expect(w.mails.map(mail => mail.name)).toEqual([['postgres', 'boottarget', 'releasetable'].includes(check) ? `runner-refused-${check}` : refusedNotice(check)]);
    expect(alert.parseNotice(w.mails[0]!.name)).not.toBeNull();
  });

  it('the gateway does not come up after its start: the runner stays stopped', async () => {
    const w = night();
    w.gatewayAfterStart = 'failed';
    await expect(run(w)).resolves.toMatchObject({ outcome: 'refused', check: 'gateway' });
    expect(started(w)).toEqual([GATEWAY]);
  });
});

describe('the runner\'s first lines, read as SB11 reads them', () => {
  const runnerCases: [string, (w: World) => void, string][] = [
    ['it prints STARTUP_REFUSED', w => { w.runnerLines = [`PREVIEW_RUNNER_STARTUP_REFUSED ${JSON.stringify({ reason: 'REGISTER_VERSION_REFUSED' })}`]; w.runnerAfterStart = unit('failed', 'exit-code'); }, 'refusal'],
    ['its prestart refuses', w => { w.runnerLines = [JSON.stringify({ event: 'PREVIEW_LIFECYCLE_PRESTART_REFUSED', service: 'runner', reason: 'NATIVE_VERIFY_REFUSED' })]; w.runnerAfterStart = unit('failed', 'exit-code'); }, 'refusal'],
    ['it re-sends debates at its start', w => { w.runnerLines = [startedLine({ startupDispatched: 1 })]; }, 'dispatched'],
    ['its start line names another release', w => { w.runnerLines = [startedLine({ releaseKey: 'r41-1a2b3c4d5e6f' })]; }, 'startline'],
    ['it prints nothing', w => { w.runnerLines = []; }, 'startline'],
    ['a capacity line comes after the start line', w => { w.runnerLines = [startedLine(), JSON.stringify({ kind: 'GATE_CAPACITY_UNREAD', gate: 'anthropic' })]; }, 'refusal'],
    ['an old-debates line has another code', w => { w.runnerLines = [startedLine(), JSON.stringify({ kind: 'DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED', version: '37', code: 'ENGINE_CONTRACT_HASH_MISMATCH' })]; }, 'refusal'],
    ['a settings line names the release\'s own version', w => { w.runnerLines = [startedLine(), JSON.stringify({ kind: 'DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED', version: '42', code: 'REGISTER_PROMPT_CONTRACT_HASH_MISMATCH' })]; }, 'refusal'],
    ['it is not running 20 seconds later', w => { w.runnerAfterStart = unit('failed', 'exit-code'); }, 'notrunning'],
    ['it restarted meanwhile', w => { w.runnerAfterStart = unit('active', 'success', { NRestarts: '1' }); }, 'notrunning']
  ];
  it.each(runnerCases)('%s: an email names it, and nothing is started again', async (_name, change, check) => {
    const w = night();
    change(w);
    await expect(run(w)).resolves.toMatchObject({ outcome: 'refused', check, exitCode: 0, mailed: true });
    expect(started(w)).toEqual([GATEWAY, RUNNER]);
    expect(refusedWith(w)).toMatchObject({ check, runnerStarted: true });
    expect(w.mails.map(mail => mail.name)).toEqual([refusedNotice(check)]);
  });

  it('the refusal email carries the refusal\'s name, never the rest of its line', async () => {
    const w = night();
    w.runnerLines = [`PREVIEW_RUNNER_STARTUP_REFUSED ${JSON.stringify({ reason: 'REGISTER_VERSION_REFUSED', host: ADDRESS })}`];
    w.runnerAfterStart = unit('failed', 'exit-code');
    await run(w);
    const mailed = w.mails[0]!.lines.join('\n');
    expect(mailed).toContain('PREVIEW_RUNNER_STARTUP_REFUSED');
    expect(mailed).toContain('REGISTER_VERSION_REFUSED');
    expect(mailed).not.toContain(ADDRESS);
  });

  it('only the two old-debates lines of version 37: started, and both counted', async () => {
    const w = night();
    w.runnerLines = [OLD_VERSION_LINE, startedLine(), OLD_TODAY_LINE];
    await expect(run(w)).resolves.toMatchObject({ outcome: 'started' });
    expect(w.logged.at(-1)).toMatchObject({ oldDebatesLines: 2 });
  });
});

describe('it does nothing, and emails nothing', () => {
  it('a second run in the same boot', async () => {
    const w = night();
    await run(w);
    const before = { calls: w.calls.length, mails: w.mails.length };
    await expect(run(w)).resolves.toEqual({ outcome: 'already-ran', exitCode: 0 });
    expect(w.calls.length).toBe(before.calls);
    expect(w.mails.length).toBe(before.mails);
  });

  it('the runner runs already', async () => {
    const w = night();
    w.units[RUNNER] = unit('active');
    await expect(run(w)).resolves.toEqual({ outcome: 'already-running', exitCode: 0 });
    expect(started(w)).toEqual([]);
    expect(w.calls.some(argv => argv.join(' ') === C.witness.join(' '))).toBe(false);
    expect(w.mails).toEqual([]);
  });

  it.each([
    ['MT1\'s maintenance flag is there (RESTART_GO set it)', (w: World) => { w.files.set(C.maintenanceFlag, ''); }, 'maintenance-flag'],
    ['RESTART_GO\'s fresh record, RESTART_UP not run yet', (w: World) => { w.files.delete(`${RECORD}/up-runs`); }, 'restart-record-before-restart-up'],
    ['RESTART_GO\'s record, RESTART_UP already running in this boot', (w: World) => { w.files.set(`${RECORD}/up-runs`, `${Math.floor((BOOT_AT + 120_000) / 1000)}\n`); }, 'restart-up-in-this-boot']
  ])('a planned restart: %s', async (_name, change, why) => {
    const w = night();
    change(w);
    await expect(run(w)).resolves.toEqual({ outcome: 'planned', exitCode: 0 });
    expect(w.calls).toEqual([]);
    expect(w.mails).toEqual([]);
    expect(w.logged.at(-1)).toMatchObject({ event: 'PREVIEW_RUNNER_AFTER_RESTART_PLANNED', why });
  });
});

describe('the exit', () => {
  it('is 1 only when the email did not go out; a recent same email counts as gone out', async () => {
    for (const [result, exit] of [['PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED', 1], ['PREVIEW_LIFECYCLE_ALERT_FAILED', 1], ['PREVIEW_LIFECYCLE_ALERT_SUPPRESSED', 0]] as const) {
      const w = night();
      w.witness = { code: 1, stdout: '' };
      w.mailResult = result;
      await expect(run(w), result).resolves.toMatchObject({ outcome: 'refused', check: 'witness', exitCode: exit });
    }
    const w = night();
    w.mailResult = 'PREVIEW_LIFECYCLE_ALERT_MAIL_FAILED';
    await expect(run(w)).resolves.toMatchObject({ outcome: 'started', exitCode: 1 });
  });

  it('an unexpected error is a refusal that is mailed, not a crash', async () => {
    const w = night();
    w.files.delete(C.bootIdPath);
    await expect(run(w)).resolves.toMatchObject({ outcome: 'refused', check: 'unexpected', exitCode: 0 });
    expect(w.mails.map(mail => mail.name)).toEqual(['runner-refused-unexpected']);
  });
});

describe('the pure parts', () => {
  it('reads a planned restart from the flag and RESTART_GO\'s record only', () => {
    const bootAtSeconds = 1000;
    expect(after.plannedRestart({ flag: true, record: null, bootId: BOOT_ID, bootAtSeconds })).toBe('maintenance-flag');
    expect(after.plannedRestart({ flag: false, record: null, bootId: BOOT_ID, bootAtSeconds })).toBeNull();
    // A record written in this very boot (RESTART_GO stopped before its restart): not this boot's restart.
    expect(after.plannedRestart({ flag: false, record: { bootIdBefore: BOOT_ID, upRuns: null }, bootId: BOOT_ID, bootAtSeconds })).toBeNull();
    expect(after.plannedRestart({ flag: false, record: { bootIdBefore: EARLIER_BOOT, upRuns: null }, bootId: BOOT_ID, bootAtSeconds })).toBe('restart-record-before-restart-up');
    expect(after.plannedRestart({ flag: false, record: { bootIdBefore: EARLIER_BOOT, upRuns: [999] }, bootId: BOOT_ID, bootAtSeconds })).toBeNull();
    expect(after.plannedRestart({ flag: false, record: { bootIdBefore: EARLIER_BOOT, upRuns: [999, 1000] }, bootId: BOOT_ID, bootAtSeconds })).toBe('restart-up-in-this-boot');
    // An up-runs line that does not read as a time: a person decides.
    expect(after.plannedRestart({ flag: false, record: { bootIdBefore: EARLIER_BOOT, upRuns: [null] }, bootId: BOOT_ID, bootAtSeconds })).toBe('restart-up-in-this-boot');
  });

  it('reads the boot target\'s pair exactly as the switch writes it', () => {
    expect(after.bootTargetLabel(switcher.renderTargetDropin(LABEL))).toBe(LABEL);
    expect(after.bootTargetLabel(`[Unit]\nWants=debateai-preview-api@${LABEL}.service debateai-preview-ui@${OLD_LABEL}.service\n`)).toBeNull();
    expect(after.bootTargetLabel(`${switcher.renderTargetDropin(LABEL)}Wants=debateai-preview-api@x.service debateai-preview-ui@x.service\n`)).toBeNull();
    expect(after.bootTargetLabel(null)).toBeNull();
  });

  it('takes as old-debates lines only the two kinds, the one code, exact keys and a version older than the release\'s', () => {
    expect(after.isOldDebatesLine(OLD_VERSION_LINE, 42)).toBe(true);
    expect(after.isOldDebatesLine(OLD_TODAY_LINE, 42)).toBe(true);
    expect(after.isOldDebatesLine(OLD_VERSION_LINE, 37)).toBe(false);
    expect(after.isOldDebatesLine(OLD_VERSION_LINE, null)).toBe(false);
    const parsed = JSON.parse(OLD_TODAY_LINE);
    for (const line of [
      JSON.stringify({ ...JSON.parse(OLD_VERSION_LINE), runId: 'run-1' }), // the per-debate set-aside line
      JSON.stringify({ ...parsed, switchedOnCode: 'REGISTER_PROMPT_CONTRACT_HASH_MISMATCH' }),
      JSON.stringify({ ...parsed, code: 'ENGINE_CONTRACT_HASH_MISMATCH' }),
      JSON.stringify({ ...parsed, ownVersion: '0037' }),
      JSON.stringify({ ...parsed, kind: 'DEBATEAI_RUNNER_SETTINGS' }),
      `prefix ${OLD_VERSION_LINE}`
    ]) expect(after.isOldDebatesLine(line, 42), line).toBe(false);
  });

  it('every refusal pattern of SB11 is one the script reads', () => {
    for (const code of ['STARTUP_REFUSED', 'PRESTART_REFUSED', 'STOPPED_ON_FAILURE', 'X_MISMATCH', 'X_UNSEALED', 'ENGINE_REQUIRES_X', 'ENGINE_X_REFUSED', 'REGISTER_X_REFUSED', 'GATE_CAPACITY_UNREAD', 'UNAUTHENTICATED', 'RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE'])
      expect(after.REFUSAL_LINE.test(code), code).toBe(true);
    const guide = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-release/v1/README.md'), 'utf8');
    const sb11 = guide.split('\n').find(line => line.startsWith('BADL=') && line.includes('"$RU" --since "@$T0"'))!;
    const pattern = /grep -E '([^']+)'/.exec(sb11)![1]!;
    for (const part of pattern.split('|')) expect(after.REFUSAL_LINE.source.split('|'), part).toContain(part);
  });

  it('names its email so alert.mjs reads it back, the label left out past 64 characters', () => {
    expect(after.noticeName('runner-refused', 'witness', LABEL)).toBe(`runner-refused-witness_${LABEL.replace(/-/g, '_')}`);
    expect(after.noticeName('runner-refused', 'postgres', null)).toBe('runner-refused-postgres');
    const long = `${'a'.repeat(60)}-v1`;
    expect(after.noticeName('runner-refused', 'witness', long)).toBe('runner-refused-witness');
    for (const check of Object.keys(alert.RUNNER_AFTER_RESTART_CHECKS)) {
      expect(check).toMatch(/^[a-z]+$/);
      expect(alert.parseNotice(after.noticeName('runner-refused', check, LABEL)), check).not.toBeNull();
    }
    expect(alert.parseNotice('runner-refused-nosuchcheck_x')).toBeNull();
    expect(alert.parseNotice('runner-started-2460_x')).toBeNull();
    expect(alert.parseNotice('runner-started-2306_-x')).toBeNull();
  });
});

describe('the places it reads are the guides\' own', () => {
  it('the flag, the boot drop-in, the gates and the witness', () => {
    expect(C.maintenanceFlag).toBe(`${L.lockRoot}/${switcher.MAINTENANCE_PENDING_NAME}`);
    expect(C.targetDropin).toBe(switcher.TARGET_DROPIN);
    for (const gate of L.gates) expect(C.gates.find((one: any) => one.name === gate.name)).toMatchObject({ folder: gate.folder, privateDir: gate.privateDir, go: gate.go });
    expect(C.gates.filter((gate: any) => gate.needed).map((gate: any) => gate.name)).toEqual(['deepinfra', 'anthropic']);
    const lifecycle = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/README.md'), 'utf8');
    // RESTART_UP's witness line, argument for argument.
    expect(lifecycle).toContain(`W=$(${C.witness.join(' ')} 2>&1) || WX=$?`);
    for (const gate of C.gates) expect(lifecycle).toContain(gate.unit.replace(/^debateai-preview-/, '').replace(/\.service$/, ''));
    for (const gate of C.gates) {
      const unitFile = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-gate/v3/systemd', gate.unit), 'utf8');
      expect(unitFile, gate.unit).toContain(`${gate.folder}/preview_budget_authority.py serve --private ${gate.privateDir} --go ${gate.go}`);
    }
  });
});

describe('the two emails, as alert.mjs writes them', () => {
  const owner = ['owner', 'example.invalid'].join('@');
  function mailServer() {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'runner-after-restart-mail-')));
    const lockRoot = join(base, 'lifecycle');
    const me = { uid: process.getuid!(), gid: process.getgid!() };
    const layout = { ...L, ownerUid: me.uid, ownerGid: me.gid, lockRoot, alertRecipientPath: join(lockRoot, 'alert-recipient'), stateDir: join(base, 'state'), ownerAlertDigestsPath: join(lockRoot, 'owner-alert-digests.json') };
    mkdirSync(lockRoot); chmodSync(lockRoot, 0o755);
    mkdirSync(layout.stateDir); chmodSync(layout.stateDir, 0o700);
    writeFileSync(layout.ownerAlertDigestsPath, JSON.stringify({ version: 1, ownerSha256: [createHash('sha256').update(owner).digest('hex')] })); chmodSync(layout.ownerAlertDigestsPath, 0o600);
    writeFileSync(layout.alertRecipientPath, `${owner}\n`); chmodSync(layout.alertRecipientPath, 0o600);
    return layout;
  }
  async function mail(name: string, lines: string[]) {
    const sent: string[] = [];
    const notice = alert.parseNotice(name);
    const event = await alert.runAlert({ unit: notice.unit, notice, layout: mailServer(), deps: { now: () => NOW, readJournal: async () => lines, sendmail: async (bytes: Buffer) => { sent.push(bytes.toString('utf8')); }, log: () => undefined,
      readUnitState: async () => { throw new Error('a notice never asks systemd'); } } });
    expect(event.event).toBe('PREVIEW_LIFECYCLE_ALERT_SENT');
    return sent[0]!;
  }

  it('success: started by itself after a restart at HH:MM UTC, with the check\'s own lines', async () => {
    const w = night();
    await run(w);
    const text = await mail(w.mails[0]!.name, w.mails[0]!.lines);
    expect(text).toContain('Subject: Preview: the runner was started by itself after a restart at 21:20 UTC');
    expect(text).toContain(`the runner of release ${LABEL} was started by itself, once`);
    expect(text).toContain(`  systemctl status debateai-preview-runner@${LABEL}`);
    expect(text).toContain('journalctl -u debateai-preview-runner-after-restart.service -n 100');
    expect(text).toContain('PREVIEW_RUNNER_AFTER_RESTART_STARTED');
    expect(text).not.toContain(ADDRESS);
  });

  it('refusal: NOT started, because the first failed check; the site answers; the one command', async () => {
    const w = night();
    w.witness = { code: 0, stdout: 'FAIL\n' };
    await run(w);
    const text = await mail(w.mails[0]!.name, w.mails[0]!.lines);
    expect(text).toContain('Subject: Preview: the runner was NOT started after a restart (the gateway witness did not say PASS)');
    expect(text.replace(/\s+/g, ' ')).toContain(`the runner of release ${LABEL} was NOT started by itself, because Hatchet's gateway did not run after the boot, and the gateway witness did not say PASS, so the gateway was not started. The site answers, but every new debate and dig waits. No debate will run until the runner is started by hand`);
    expect(text).toContain(`  systemctl start debateai-preview-runner@${LABEL}`);
    expect(text).toContain('"check":"witness"');
  });

  it('a drain and an upload say what comes first', async () => {
    expect(await mail(after.noticeName('runner-refused', 'draining', LABEL), [])).toContain('First the release guide\'s SB14b');
    expect(await mail(after.noticeName('runner-refused', 'staged', LABEL), [])).toContain('Only once the upload is over or given up');
    expect(await mail('runner-refused-postgres', [])).toContain('systemctl start debateai-preview-runner@<the CURRENT release\'s label in release-check.mjs status>');
  });

  it('a start that was not clean says so, and how to read the runner\'s journal', async () => {
    const text = await mail(after.noticeName('runner-refused', 'refusal', LABEL), ['{"event":"PREVIEW_RUNNER_AFTER_RESTART_REFUSED","check":"refusal","codes":["PREVIEW_RUNNER_STARTUP_REFUSED"]}']);
    expect(text).toContain('Subject: Preview: the runner was started after a restart, but its start was not clean (a refusal line)');
    expect(text).toContain(`  journalctl -u debateai-preview-runner@${LABEL} -b -n 100 --no-pager`);
    expect(text).toContain('PREVIEW_RUNNER_STARTUP_REFUSED');
    expect(text).not.toContain('NOT started');
  });
});

describe('the lifecycle guide', () => {
  const guide = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1/README.md'), 'utf8');
  const HEADING = '## The runner after an unplanned restart';
  const headings = guide.split('\n').filter(line => line.startsWith('## '));
  const section = guide.slice(guide.indexOf(`\n${HEADING}\n`), guide.indexOf('\n## Files\n'));
  /** The fenced blocks of the section, each as its lines. */
  const blocks = section.split('\n```').filter((_, index) => index % 2 === 1).map(block => block.split('\n').slice(1).filter(line => line !== ''));
  const RUNNERBOOT = blocks.find(lines => lines.some(line => line.startsWith('# RUNNERBOOT: ')))!;

  it('has its section after the restart steps and right before "Files", and the boot sequence points at it', () => {
    expect(headings.indexOf(HEADING)).toBe(headings.indexOf('## Files') - 1);
    expect(headings.indexOf(HEADING)).toBeGreaterThan(headings.indexOf('## Restarting the server (RESTART_LOOK, RESTART_GO, RESTART_UP)'));
    const boot = guide.slice(guide.indexOf('## Boot sequence'), guide.indexOf('## Restarting the server')).replace(/\s+/g, ' ');
    expect(boot).toContain('4. **The runner starts by itself only after an unplanned restart, and only when every check passes.**');
    expect(boot).toContain('`debateai-preview-runner-after-restart` runs once, after the target\'s own start jobs');
    expect(boot).toContain('"started by itself after a restart at HH:MM UTC"');
    expect(boot).toContain('After an unplanned restart the unit of point 4 does the same without a record of the state before');
  });

  it('names every check the script can refuse on, and what to do on each', () => {
    const flat = section.replace(/\s+/g, ' ');
    for (const check of Object.keys(alert.RUNNER_AFTER_RESTART_CHECKS)) expect(flat, check).toContain(`\`${check}\``);
    for (const line of ['PREVIEW_RUNNER_AFTER_RESTART_REFUSED', 'PREVIEW_RUNNER_AFTER_RESTART_STARTED', 'PREVIEW_RUNNER_AFTER_RESTART_ALREADY_RAN', 'journalctl -u debateai-preview-runner-after-restart -b -o cat', 'REGISTER_PROMPT_CONTRACT_HASH_MISMATCH', 'switchedOnCode'])
      expect(flat, line).toContain(line);
  });

  it('RUNNERBOOT is a step of the runbook\'s form: it parses, names itself, ends with its DONE line, and stops only with its own NOT_DONE line', () => {
    expect(RUNNERBOOT[0]).toBe('set -euo pipefail');
    expect(RUNNERBOOT[1]).toMatch(/^# RUNNERBOOT: \S/);
    expect(RUNNERBOOT.slice(-2)).toEqual(['echo RUNNERBOOT_DONE', 'exit 0']);
    expect(spawnSync('bash', ['-n'], { input: RUNNERBOOT.join('\n') }).status).toBe(0);
    for (const line of RUNNERBOOT) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('RUNNERBOOT');
      if (line.includes('_NOT_DONE')) expect(line).toMatch(/exit 1; \}$/);
    }
    // It copies the two repository files to their places, reloads, and starts nothing.
    const text = RUNNERBOOT.join('\n');
    expect(text).toContain('install -o root -g root -m 0644 "$L/systemd/$U" /etc/systemd/system/');
    expect(text).toContain('install -o root -g root -m 0644 "$L/systemd/debateai-preview.target.d/$F" "$D/"');
    expect(text).toContain('systemctl daemon-reload');
    expect(text).not.toMatch(/systemctl (start|restart|enable)\b/);
    expect(text).toContain(`U=${C.unit};`);
    expect(text).toContain('F=70-runner-after-restart.conf');
  });

  it('the way out moves both files aside, never deletes them', () => {
    const out = blocks.find(lines => lines.some(line => line.startsWith('mv /etc/systemd/system/debateai-preview.target.d/70-runner-after-restart.conf ')))!;
    expect(out.map(line => line.split(' ')[0])).toEqual(['mv', 'mv', 'systemctl']);
    expect(out.join('\n')).not.toMatch(/\brm\b/);
  });

  it('lists the script, the two systemd files and this test', () => {
    const files = guide.slice(guide.indexOf('## Files'), guide.indexOf('## Install (operator'));
    for (const name of ['runner-after-restart.mjs', `systemd/${C.unit}`, 'systemd/debateai-preview.target.d/70-runner-after-restart.conf']) expect(files).toContain(name);
    expect(guide.slice(guide.indexOf('## Unit tests (this repository)'))).toContain('tests/unit/preview-lifecycle-runner-after-restart.test.ts');
  });
});
