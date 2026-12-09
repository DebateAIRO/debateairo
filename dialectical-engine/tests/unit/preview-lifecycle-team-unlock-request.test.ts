// Root's request service for the team unlock (deploy/preview-lifecycle/v1/team-unlock-request.mjs): one instance per
// connection to its socket. These tests hand it a whole fake server through `deps` (systemctl, psql through runuser, the
// connection's bytes and the one line back) and check that it trusts nothing the site sends, starts the unlock only when the
// database answers TAKEN, never on a stale or missing note, and answers one strict line every time. Then the two systemd files,
// the guide's KEYTOUCH step and the notes in MAIN-SITE.md 5.7.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { TOOLS_UNLOCK, toolsUnlockAnswerOf } from '../../apps/api/src/staff/tools-unlock.js';

const tool = await import('../../deploy/' + 'preview-lifecycle/v1/team-unlock-request.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');
const R = tool.REQUEST;
const L = common.LAYOUT;
const folder = resolve(import.meta.dirname, '../../deploy/preview-lifecycle/v1');
const NOTE_ID = 'a1000000-0000-4000-8000-000000000001';

type Event = readonly unknown[];
const ran = (stdout: string, code = 0) => ({ code, signal: null, error: undefined, timedOut: false, overflow: false, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0) });
const taken = (fields: Record<string, unknown> = {}) => ran(`${JSON.stringify({ outcome: 'TAKEN', requestId: NOTE_ID, takenAt: '2026-12-09T10:00:00+00:00', usedToday: 3, dayLimit: 10, ...fields })}\n`);

/** A fake server: `unit` is systemctl is-active's word (exit code as systemctl gives it), `take` psql's answer, `start` the start's. */
function server(input: Readonly<{ unit?: string | null; take?: ReturnType<typeof ran> | Error; start?: ReturnType<typeof ran>; input?: () => Promise<unknown> }> = {}) {
  const events: Event[] = [], lines: string[] = [], logs: Record<string, unknown>[] = [];
  const deps = {
    readInput: input.input ?? (async () => { events.push(['input']); return 7; }),
    unitState: async () => { events.push(['unitState']); const word = input.unit === undefined ? 'inactive' : input.unit; return word === null ? ran('', 4) : ran(`${word}\n`, word === 'active' ? 0 : 3); },
    take: async () => { events.push(['take']); if (input.take instanceof Error) throw input.take; return input.take ?? taken(); },
    start: async () => { events.push(['start']); return input.start ?? ran(''); },
    write: async (line: string) => { lines.push(line); },
    log: (event: Record<string, unknown>) => { logs.push(event); }
  };
  return { deps, events, lines, logs };
}

describe('the decision', () => {
  it('a fresh note the database takes: the unlock is started, without waiting, and the site reads STARTED', async () => {
    const here = server();
    expect(await tool.answerRequest({ deps: here.deps, instance: '3-4711-994' })).toEqual({ outcome: 'STARTED' });
    expect(here.events.map(event => event[0])).toEqual(['input', 'unitState', 'take', 'start']);
    expect(here.lines).toEqual(['{"outcome":"STARTED"}\n']);
    expect(here.logs).toEqual([{ event: 'PREVIEW_TEAM_UNLOCK_REQUEST', outcome: 'STARTED', unit: R.unlockUnit, usedToday: 3, dayLimit: 10, peerUid: 994 }]);
    // The line the site reads back is one of its three shapes.
    expect(toolsUnlockAnswerOf(here.lines[0]!.trim())).toEqual({ outcome: 'STARTED' });
  });

  it('the unlock already runs, starts or stops: RUNNING, and neither the database nor systemd is asked to do anything', async () => {
    for (const unit of ['active', 'activating', 'reloading', 'deactivating']) {
      const here = server({ unit });
      expect(await tool.answerRequest({ deps: here.deps, instance: '1-2-994' })).toEqual({ outcome: 'RUNNING' });
      expect(here.events.map(event => event[0])).toEqual(['input', 'unitState']);
    }
    // A failed unlock may be started again; the database decides whether a note asks for it.
    const failed = server({ unit: 'failed' });
    expect(await tool.answerRequest({ deps: failed.deps, instance: '1-2-994' })).toEqual({ outcome: 'STARTED' });
  });

  it('no fresh note, the day\'s limit, or an hour already starting: nothing is started', async () => {
    for (const [answer, expected] of [
      [{ outcome: 'NO_REQUEST' }, { outcome: 'REFUSED', code: 'NO_REQUEST' }],
      [{ outcome: 'DAY_LIMIT' }, { outcome: 'REFUSED', code: 'DAY_LIMIT' }],
      [{ outcome: 'STARTING' }, { outcome: 'RUNNING' }]
    ] as const) {
      const here = server({ take: ran(`${JSON.stringify(answer)}\n`) });
      expect(await tool.answerRequest({ deps: here.deps, instance: '1-2-994' })).toEqual(expected);
      expect(here.events.filter(event => event[0] === 'start')).toEqual([]);
      expect(here.lines).toEqual([`${JSON.stringify(expected)}\n`]);
    }
  });

  it('an unreadable database, systemd or start refuses with its own code; a database answer it does not know starts nothing', async () => {
    const unknownWords = [ran('', 2), ran('{"outcome":"TAKEN"}\n'), ran('{"outcome":"TAKEN","usedToday":11,"dayLimit":10}\n'),
      ran('{"outcome":"OPEN"}\n'), ran('not json\n'), ran('{"outcome":"NO_REQUEST"}\n{"outcome":"TAKEN","usedToday":1,"dayLimit":10}\n'),
      { ...taken(), timedOut: true }, { ...taken(), overflow: true }];
    for (const take of unknownWords) {
      const here = server({ take });
      expect(await tool.answerRequest({ deps: here.deps, instance: '1-2-994' })).toEqual({ outcome: 'REFUSED', code: 'DATABASE_UNREAD' });
      expect(here.events.filter(event => event[0] === 'start')).toEqual([]);
    }
    for (const unit of [null, 'maintenance', '']) {
      const here = server({ unit });
      expect(await tool.answerRequest({ deps: here.deps, instance: '1-2-994' })).toEqual({ outcome: 'REFUSED', code: 'UNIT_UNREAD' });
      expect(here.events.map(event => event[0])).toEqual(['input', 'unitState']);
    }
    const notStarted = server({ start: ran('', 5) });
    expect(await tool.answerRequest({ deps: notStarted.deps, instance: '1-2-994' })).toEqual({ outcome: 'REFUSED', code: 'START_FAILED' });
    expect(notStarted.logs[0]).toMatchObject({ outcome: 'REFUSED', code: 'START_FAILED', taken: true });
    const thrown = server({ take: new Error('the database said something') });
    expect(await tool.answerRequest({ deps: thrown.deps, instance: '1-2-994' })).toEqual({ outcome: 'REFUSED', code: 'UNEXPECTED' });
    expect(JSON.stringify(thrown.logs)).not.toContain('the database said');
  });

  it('nothing the site sends counts, a connection that sends nothing is answered all the same, and the journal never names a note', async () => {
    const silent = server({ input: async () => { throw new Error('closed'); } });
    expect(await tool.answerRequest({ deps: silent.deps, instance: 'not-an-instance' })).toEqual({ outcome: 'STARTED' });
    expect(silent.logs[0]).not.toHaveProperty('peerUid');
    expect(JSON.stringify(silent.logs)).not.toContain(NOTE_ID);
  });

  it('reads the connection\'s bytes only up to its limits, and drops them', async () => {
    const flood = new PassThrough();
    const read = tool.drainInput(flood, { maxBytes: 16, ms: 1_000 });
    flood.write(Buffer.alloc(64, 0x41));
    expect(await read).toBeGreaterThanOrEqual(16);
    const ended = new PassThrough();
    const quick = tool.drainInput(ended, { maxBytes: 256, ms: 1_000 });
    ended.end('unlock\n');
    expect(await quick).toBe(7);
    const started = Date.now();
    expect(await tool.drainInput(new PassThrough(), { maxBytes: 256, ms: 50 })).toBe(0);
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it('systemd\'s instance name gives the connecting account\'s number; anything else gives none', () => {
    expect(tool.parsePeer('12-4711-994')).toEqual({ connection: 12, pid: 4711, uid: 994 });
    for (const bad of ['', '12-4711', '12-4711-994-1', 'a-b-c', '12-4711-994\n', undefined]) expect(tool.parsePeer(bad)).toBeNull();
  });
});

describe('the real server\'s commands', () => {
  it('psql as postgres on the server\'s own socket with its own time limits, systemctl by absolute path, the start without waiting', () => {
    const deps = tool.realDeps({ stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    expect(Object.keys(deps).sort()).toEqual(['log', 'readInput', 'start', 'take', 'unitState', 'write']);
    const source = readFileSync(join(folder, 'team-unlock-request.mjs'), 'utf8');
    expect(source).toContain("const SQL = 'SELECT staff.take_tools_unlock_request()::text';");
    expect(source).toContain("const psql = [layout.runuser, '-u', 'postgres', '--', layout.env, '-i', 'PATH=/usr/bin:/bin', 'PGCONNECT_TIMEOUT=5',");
    expect(source).toContain("'PGOPTIONS=-c statement_timeout=8000 -c lock_timeout=5000', `${layout.pgBin}/psql`, `--host=${layout.pgSocketDir}`,");
    expect(source).toContain("runBounded([layout.systemctl, 'is-active', config.unlockUnit]");
    expect(source).toContain("runBounded([layout.systemctl, 'start', '--no-block', config.unlockUnit]");
    // Its lines go to stderr (the journal); stdout is the connection and carries the one answer only.
    expect(source).toContain('log: event => logLine(stderr, event)');
    expect(R.unlockUnit).toBe('debateai-preview-team-unlock.service');
    expect(L.pgSocketDir).toBe('/run/debateai-v3-preview/postgresql');
  });

  it('answers within the site\'s wait: the sum of its own limits is under the API\'s, and under the instance\'s limit', () => {
    const { input, unitState, take, start } = R.limitsMs;
    expect(input + unitState + take + start).toBeLessThan(TOOLS_UNLOCK.pokeTimeoutMs);
    const service = readFileSync(join(folder, 'systemd/debateai-preview-team-unlock-request@.service'), 'utf8');
    expect(Number(/^RuntimeMaxSec=(\d+)$/m.exec(service)?.[1]) * 1000).toBeGreaterThan(input + unitState + take + start);
  });

  it('the guide\'s check connects once and prints the one line back, or nothing', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'team-unlock-')), 'r.sock'), received: string[] = [];
    const listener = createServer((socket: Socket) => { socket.on('data', chunk => received.push(chunk.toString())); socket.end('{"outcome":"REFUSED","code":"NO_REQUEST"}\n'); });
    await new Promise<void>(done => listener.listen(path, done));
    expect(await tool.pokeSocket(path, { timeoutMs: 2_000 })).toBe('{"outcome":"REFUSED","code":"NO_REQUEST"}');
    listener.close();
    expect(await tool.pokeSocket(join(tmpdir(), 'no-such-team-unlock.sock'), { timeoutMs: 500 })).toBeNull();
  });
});

describe('the two systemd files', () => {
  const unit = (name: string) => readFileSync(join(folder, 'systemd', name), 'utf8');
  const values = (text: string) => Object.fromEntries(text.split('\n').filter(line => /^[A-Za-z]+=/.test(line)).map(line => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));

  it('the socket: the fixed path, anyone may connect (no connection is trusted), one connection at a time, a flood stops it and emails', () => {
    const socket = values(unit('debateai-preview-team-unlock-request.socket'));
    expect(socket).toMatchObject({ ListenStream: R.socketPath, SocketUser: 'root', SocketGroup: 'root', SocketMode: '0666', Accept: 'yes', MaxConnections: '1',
      TriggerLimitIntervalSec: '60s', TriggerLimitBurst: '60', RemoveOnStop: 'yes', OnFailure: 'debateai-preview-alert@%n.service', WantedBy: 'sockets.target' });
    expect(R.socketPath).toBe('/run/debateai-v3-preview/team-unlock-request.sock');
  });

  it('the instance: root runs node with PATH only, the connection is stdin and stdout, its own lines go to the journal', () => {
    const text = unit('debateai-preview-team-unlock-request@.service');
    const service = values(text);
    expect(service).toMatchObject({
      ExecStart: '/usr/bin/env -i PATH=/usr/sbin:/usr/bin:/sbin:/bin /opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node /opt/debateai-v3-preview/operator/lifecycle-v1/dialectical-engine/deploy/preview-lifecycle/v1/team-unlock-request.mjs answer %i',
      StandardInput: 'socket', StandardOutput: 'socket', StandardError: 'journal', NoNewPrivileges: 'true', UMask: '0077', CollectMode: 'inactive-or-failed'
    });
    // Started by its socket only: no [Install], no restart.
    expect(text).not.toMatch(/^\[Install\]/m);
    expect(text).not.toMatch(/^Restart=/m);
  });
});

describe('the lifecycle guide and MAIN-SITE.md 5.7', () => {
  const guide = readFileSync(join(folder, 'README.md'), 'utf8');
  const HEADING = '## The key touch starts the hour (KEYTOUCH)';
  const section = guide.slice(guide.indexOf(`\n${HEADING}\n`), guide.indexOf('\n## Pinning a NEW release\n'));
  const blocks = section.split('\n```').filter((_, index) => index % 2 === 1).map(block => block.split('\n').slice(1).filter(line => line !== ''));
  const KEYTOUCH = blocks.find(lines => lines.some(line => line.startsWith('# KEYTOUCH: ')))!;

  it('has its section after STAFFHBA, right before "Pinning a NEW release"', () => {
    const headings = guide.split('\n').filter(line => line.startsWith('## '));
    expect(headings.indexOf(HEADING)).toBe(headings.indexOf('## Pinning a NEW release') - 1);
    expect(headings.indexOf(HEADING) - 1).toBe(headings.indexOf("## The staff recovery login's line in pg_hba.conf (STAFFHBA)"));
  });

  it('KEYTOUCH is a step of the runbook\'s form: it parses, names itself, ends with its DONE line, and stops only with its own NOT_DONE line', () => {
    expect(KEYTOUCH[0]).toBe('set -euo pipefail');
    expect(KEYTOUCH[1]).toMatch(/^# KEYTOUCH: \S/);
    expect(KEYTOUCH.slice(-2)).toEqual(['echo KEYTOUCH_DONE', 'exit 0']);
    expect(spawnSync('bash', ['-n'], { input: KEYTOUCH.join('\n') }).status).toBe(0);
    for (const line of KEYTOUCH) {
      for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], line).toBe('KEYTOUCH');
      if (line.includes('_NOT_DONE')) expect(line).toMatch(/exit 1; \}$/);
    }
  });

  it('KEYTOUCH copies the two files, switches the socket on and asks it once, and never starts the unlock or touches the API or the database', () => {
    const text = KEYTOUCH.join('\n');
    expect(text).toContain('S=debateai-preview-team-unlock-request.socket; U=debateai-preview-team-unlock-request@.service; K=/run/debateai-v3-preview/team-unlock-request.sock');
    expect(text).toContain('install -o root -g root -m 0644 "$L/systemd/$S" /etc/systemd/system/');
    expect(text).toContain('install -o root -g root -m 0644 "$L/systemd/$U" /etc/systemd/system/');
    expect(text).toContain('systemctl daemon-reload');
    expect(text).toContain('systemctl enable --now "$S"');
    expect(text).toContain('"$L/team-unlock-request.mjs" poke');
    // It looks before it asks: no note may wait, so the one question starts nothing.
    expect(text.indexOf("taken_at IS NULL AND requested_at > clock_timestamp() - interval '2 minutes'")).toBeLessThan(text.indexOf('systemctl enable --now'));
    // What it runs, with every quoted message left out: no start, restart or stop of anything, no write to the database.
    const commands = text.replace(/"[^"\n]*"/g, '""');
    expect(commands).not.toMatch(/systemctl (start|restart|stop)\b/);
    expect(commands).not.toMatch(/debateai-preview-api|INSERT|UPDATE|DELETE|\brm\b/);
    // The fallback writer is named, with what to do before REKEY.
    expect(text).toContain("grep -c 'PREVIEW_LIFECYCLE_STAFF_WRITER=interim-recovery-login'");
  });

  it('the way out moves both files aside, never deletes them; the API\'s line names the socket the tool listens on', () => {
    const out = blocks.find(lines => lines.some(line => line.startsWith('mv /etc/systemd/system/debateai-preview-team-unlock-request.socket ')))!;
    expect(out.map(line => line.split(' ')[0])).toEqual(['systemctl', 'mv', 'mv', 'systemctl']);
    expect(out.join('\n')).not.toMatch(/\brm\b/);
    const flat = section.replace(/\s+/g, ' ');
    expect(flat).toContain(`STAFF_TOOLS_UNLOCK_SOCKET_PATH=${R.socketPath}`);
    for (const needle of ['at most ten', 'UNLOCK', 'REKEY', 'systemctl stop debateai-preview-team-unlock-request.socket', 'peerUid', 'NO_REQUEST',
      'DAY_LIMIT', 'DATABASE_UNREAD', 'UNIT_UNREAD', 'START_FAILED', 'A key touch asked to unlock the team tools',
      'If the site\'s program is down for the whole hour, the row and its email are written at the next unlock within a day.',
      'Root\'s journal line `STARTED` is the other record.'])
      expect(flat, needle).toContain(needle);
  });

  it('lists the tool, the two systemd files and this test', () => {
    const files = guide.slice(guide.indexOf('## Files'), guide.indexOf('## Install (operator'));
    for (const name of ['team-unlock-request.mjs', 'systemd/debateai-preview-team-unlock-request.socket', 'systemd/debateai-preview-team-unlock-request@.service']) expect(files).toContain(name);
    expect(guide.slice(guide.indexOf('## Unit tests (this repository)'))).toContain('tests/unit/preview-lifecycle-team-unlock-request.test.ts');
  });

  it('every place that teaches the stop of the unlock says how to lock now and keep the tools locked: the request socket first, in one line', () => {
    const LINE = 'systemctl stop debateai-preview-team-unlock-request.socket debateai-preview-team-unlock';
    const SENTENCE = `To lock now and keep them locked, stop the request socket first, then the unlock, in one line: \`${LINE}\`; \`systemctl start debateai-preview-team-unlock-request.socket\` gives the key touch back.`;
    const flat = (text: string) => text.replace(/\s+/g, ' ');
    expect(flat(section)).toContain(SENTENCE);
    const main = readFileSync(resolve(folder, '../../preview-auth-dev/v1/MAIN-SITE.md'), 'utf8');
    // Both places MAIN-SITE.md teaches the stop: 5.7's last step and the buyers' list.
    const stops = main.split('\n').map((line, index) => [line, index] as const).filter(([line]) => line.includes('`systemctl stop debateai-preview-team-unlock`'));
    expect(stops).toHaveLength(2);
    for (const [, index] of stops) expect(flat(main.split('\n').slice(index, index + 6).join('\n')), String(index)).toContain(SENTENCE);
    // The unit's own header, and KEYTOUCH's closing lines.
    const header = flat(readFileSync(join(folder, 'systemd/debateai-preview-team-unlock.service'), 'utf8').split('\n').filter(line => line.startsWith('#')).map(line => line.replace(/^#\s*/, '')).join(' '));
    expect(header).toContain(`to lock now and keep them locked, stop the request socket first, then the unlock, in one line: ${LINE}`);
    expect(KEYTOUCH.at(-3)).toBe('echo "to lock now and keep them locked, stop the request socket first, then the unlock, in one line:  systemctl stop $S debateai-preview-team-unlock ; systemctl start $S  gives the key touch back"');
  });

  it('MAIN-SITE.md 5.7 says the key touch starts the hour where KEYTOUCH is installed, that UNLOCK still works, and what to do before REKEY with the fallback', () => {
    const main = readFileSync(resolve(folder, '../../preview-auth-dev/v1/MAIN-SITE.md'), 'utf8');
    const part = main.slice(main.indexOf('### 5.7 The staff screens on dezbatere.ro'), main.indexOf('### 5.7b')).replace(/\s+/g, ' ');
    for (const needle of ['the key touch that opens the Team page starts this same hour by itself', 'KEYTOUCH', 'UNLOCK below works exactly as before',
      'systemctl stop debateai-preview-team-unlock-request.socket', 'systemctl start debateai-preview-team-unlock-request.socket'])
      expect(part, needle).toContain(needle);
  });
});
