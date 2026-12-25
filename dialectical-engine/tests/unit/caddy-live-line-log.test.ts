// An open page keeps a line to the site, and Caddy writes the whole request down whenever an answer is cut short, which is
// how that line ends each time a reader closes the tab. These tests run the real Caddy on the two files the repository
// knows, cut lines the way a closed tab does, and read what Caddy wrote: nothing may join a reader with a debate. Where
// Caddy is not installed the runs are reported as skipped; the lines themselves are pinned as text either way.
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { connect } from 'node:http2';
import { createServer as createSocketServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { LIVE_PREVIEW } from '../support/recorded-live-caddyfile.js';

const slots = await import('../../deploy/' + 'preview-release/v1/caddy-slots.mjs');
/** The live server's file has a `log` in its global options and one in each of its two sites, https and http, and each throws its lines away. */
const withSiteLogs = (text: string, output = 'discard') => text.replaceAll(/^(?:http:\/\/)?v3-preview\.dezbatere\.ro \{$/gm, head => `${head}\n\tlog {\n\t\toutput ${output}\n\t}`);
const KIT = readFileSync(resolve(import.meta.dirname, '../../deploy/vps/Caddyfile'), 'utf8');
/** The live server's file as recorded, after the two changes the release guide made to it. */
const LIVE = (slots.addPaymentMarks(slots.transformCaddyfile(LIVE_PREVIEW)) as string).replaceAll('v3-preview.dezbatere.ro', 'dezbatere.ro');

const hasCaddy = spawnSync('caddy', ['version']).status === 0;
const DEBATE = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'pAAAAAAAAAAAAAAAAAAAAAA';
const SECRET = 's'.repeat(43);
const wait = (ms: number) => new Promise<void>(done => { setTimeout(done, ms); });

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const cleanup of cleanups.splice(0).reverse()) await cleanup(); });

async function freePort(): Promise<number> {
  const server = createSocketServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** A website that is ready, keeps every live line open and leaves the page /slow unfinished. */
async function website(): Promise<Server> {
  const server = createServer((request, response) => {
    const url = request.url ?? '';
    if (/\/(live|events)(\?|$)/.test(url)) { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.write(': alive\n\n'); return; }
    if (url.startsWith('/slow')) { response.writeHead(200, { 'content-type': 'text/html' }); response.write('x'.repeat(60_000)); return; }
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('ok');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

/** The real Caddy on `text`, with only what a local run needs changed: ports, the secret's place, a local certificate and a short wait for a slot. */
async function front(text: string, host: string) {
  const dir = mkdtempSync(join(tmpdir(), 'caddy-live-'));
  cleanups.push(() => { rmSync(dir, { recursive: true, force: true }); });
  const web = await website();
  cleanups.push(() => { web.closeAllConnections(); web.close(); });
  const [slotB, http, https, loopback] = [await freePort(), await freePort(), await freePort(), await freePort()];
  const slotA = (web.address() as AddressInfo).port;
  writeFileSync(join(dir, 'secret'), SECRET);
  const local = text
    .replaceAll(/\{file\.[^}]+\}/g, `{file.${join(dir, 'secret')}}`)
    .replaceAll(/127\.0\.0\.1:(481|3100)(?!\d)/g, `127.0.0.1:${slotA}`).replaceAll(/127\.0\.0\.1:(482|3200)(?!\d)/g, `127.0.0.1:${slotB}`)
    .replaceAll(':3090', `:${loopback}`).replace('lb_try_duration 12s', 'lb_try_duration 1s')
    .replace(/^\tadmin off$/m, ['admin off', 'local_certs', 'skip_install_trust', `http_port ${http}`, `https_port ${https}`, 'default_bind 127.0.0.1'].map(line => `\t${line}`).join('\n'));
  writeFileSync(join(dir, 'Caddyfile'), local);
  const hash = spawnSync('caddy', ['hash-password', '--plaintext', 'p'], { encoding: 'utf8' }).stdout.trim();
  const child = spawn('caddy', ['run', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], {
    env: {
      PATH: process.env.PATH, HOME: dir, XDG_DATA_HOME: dir, XDG_CONFIG_HOME: dir, DEBATEAI_PUBLIC_HOSTNAME: host, DEBATEAI_ACME_EMAIL: 'a@example.com',
      PREVIEW_ACME_EMAIL: 'a@example.com', PREVIEW_BASIC_AUTH_USER: 'u', PREVIEW_BASIC_AUTH_HASH: hash
    }
  });
  let written = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { written += String(chunk); });
  cleanups.push(async () => { if (child.exitCode === null) { child.kill('SIGINT'); await once(child, 'exit'); } });

  /** One request over HTTP/2, as a browser makes it; `cut` leaves at the first bytes, as a closed tab does. Answers the status, 0 for no answer. */
  const ask = (path: string, cut = false) => new Promise<number>(done => {
    let status = 0;
    const session = connect(`https://${host}:${https}`, {
      rejectUnauthorized: false, servername: host, lookup: (_name, options, found) => {
        if (options.all) (found as (error: null, all: Array<{ address: string; family: number }>) => void)(null, [{ address: '127.0.0.1', family: 4 }]);
        else found(null, '127.0.0.1', 4);
      }
    });
    session.on('error', () => { done(0); });
    const stream = session.request({
      ':path': path, 'user-agent': 'a-reader', 'last-event-id': TOKEN, referer: `https://${host}/debate/${DEBATE}`,
      authorization: `Basic ${Buffer.from('u:p').toString('base64')}`
    });
    stream.on('response', headers => { status = Number(headers[':status']); });
    stream.on('data', () => { if (cut) stream.close(8); });
    stream.on('error', () => undefined);
    stream.on('close', () => { session.close(); done(status); });
    stream.end();
  });
  let ready = 0;
  for (let tries = 0; tries < 150 && ready !== 200; tries += 1) { ready = await ask('/'); if (ready !== 200) await wait(100); }
  expect(ready, written).toBe(200);
  /** The lines about a request, once there are `atLeast` so many, or what there is after five seconds. */
  const requestLines = async (atLeast: number) => {
    const lines = () => written.split('\n').filter(line => line.includes('"request":')).map(line => ({ line, uri: (JSON.parse(line) as { request: { uri: string } }).request.uri }));
    for (let tries = 0; tries < 50 && lines().length < atLeast; tries += 1) await wait(100);
    return lines();
  };
  return { ask, requestLines, written: () => written, stopWebsite: () => { web.closeAllConnections(); web.close(); } };
}

const LINES = [`/api/v1/public/debates/${DEBATE}/live`, `/api/v1/live?run=${DEBATE}`, `/api/v1/live?publication=${DEBATE}`, '/api/v1/live'];

describe('what Caddy writes about an open page\'s live line', () => {
  it('the kit\'s file writes no reader, no header and no id, whatever the page', () => {
    const options = /^\{\n([\s\S]*?)^\}$/m.exec(KIT)?.[1] ?? '';
    const [, pattern] = /^\t\t\trequest>uri regexp `([^`]+)` -$/m.exec(options) ?? [];
    const written = (uri: string) => uri.replaceAll(new RegExp(pattern!, 'g'), '-');
    expect(LINES.map(written)).toEqual(['/api/v1/public/debates/-/live', '/api/v1/live-', '/api/v1/live-', '/api/v1/live']);
    expect(written(`/api/v1/runs/${DEBATE.toUpperCase()}/events?after=3`)).toBe('/api/v1/runs/-/events-');
    expect(written(`/api/v1/support/cases/${'a_-9'.repeat(11)}/messages`)).toBe('/api/v1/support/cases/-/messages');
    expect(written('/api/v1/billing/netopia/notify')).toBe('/api/v1/billing/netopia/notify');
    for (const field of ['remote_ip', 'remote_port', 'client_ip', 'headers']) expect(options.split('\n'), field).toContain(`\t\t\trequest>${field} delete`);
    expect(options).toMatch(/^\t\t\twrap json$/m);
    // One logger and one filter: a second one, or an access log in a site, would write past it.
    expect(KIT.match(/^\s*log\b.*$/gm)).toEqual(['\tlog default {']);
    expect(options.match(/^\t\tformat .*$/gm)).toEqual(['\t\tformat filter {']);
    expect(KIT).not.toMatch(/^\s*debug\b/m);
  });

  it('the recorded live file throws every line away, and the release tools keep it so', () => {
    const options = /^\{\n([\s\S]*?)^\}$/m.exec(LIVE)?.[1] ?? '';
    expect(options).toContain('\tlog {\n\t\toutput discard\n\t}\n');
    expect(LIVE.match(/^\s*log\b.*$/gm)).toEqual(['\tlog {']);
  });

  it.skipIf(!hasCaddy)('run for real, the kit\'s file: whatever is cut or unanswered, no line holds a reader, an id, a token or the edge secret', async () => {
    const caddy = await front(KIT, 'localhost');
    const pages = [...LINES, `/slow/${DEBATE}`, `/api/v1/runs/${DEBATE}/events`];
    for (const page of pages) expect(await caddy.ask(page, true), page).toBe(200);
    expect(await caddy.requestLines(pages.length)).toHaveLength(pages.length);
    caddy.stopWebsite();
    for (const page of pages) expect(await caddy.ask(page), page).toBeGreaterThanOrEqual(502);
    const all = await caddy.requestLines(pages.length * 2);
    expect(all).toHaveLength(pages.length * 2);
    expect(all.filter(({ uri }) => uri === '/api/v1/public/debates/-/live')).toHaveLength(2);
    expect(all.filter(({ uri }) => uri === '/slow/-')).toHaveLength(2);
    for (const { line } of all) {
      for (const tells of [DEBATE, TOKEN, SECRET, 'a-reader', '"headers"', '_ip"', 'remote_port']) expect(line, tells).not.toContain(tells);
    }
  }, 60_000);

  it.skipIf(!hasCaddy)('run for real, the recorded live file: not one line, whatever is cut or fails', async () => {
    const caddy = await front(LIVE, 'dezbatere.ro');
    for (const line of [...LINES, `/slow/${DEBATE}`, `/api/v1/runs/${DEBATE}/events`]) expect(await caddy.ask(line, true), line).toBe(200);
    caddy.stopWebsite();
    for (const line of LINES) expect(await caddy.ask(line), line).toBeGreaterThanOrEqual(502);
    await wait(1_000);
    expect(caddy.written()).toBe('');
  }, 60_000);
});

describe('the operator\'s read-only looks', () => {
  const read = (path: string) => readFileSync(resolve(import.meta.dirname, '../..', path), 'utf8');
  const guide = read('deploy/preview-release/v1/README.md'), site = read('deploy/preview-auth-dev/v1/MAIN-SITE.md'), handbook = read('deploy/vps/README.md');
  const section = guide.slice(guide.indexOf('\n### What Caddy writes about readers\n'));
  const look = /```sh\n([^`]*?echo LINELOOK_DONE\n)```/.exec(section)![1]!;
  /** Stands for the site password's hash: it is in what Caddy reads out of the live file, and nowhere else. */
  const HASH = 'MADE-UP-PASSWORD-HASH', ADDRESS = '203.0.113.7';
  const discard = {
    logging: { logs: { default: { writer: { output: 'discard' } } } },
    apps: { http: { servers: { srv0: { routes: [{ handle: [{ handler: 'authentication', providers: { http_basic: { accounts: [{ username: 'u', password: HASH }] } } }] }] } } } }
  };
  type Logger = Readonly<{ writer?: { output?: string; [setting: string]: unknown }; include?: string[]; exclude?: string[]; encoder?: object }>;
  const DISCARD: Logger = { writer: { output: 'discard' } };
  /** What Caddy reads out of a file with these loggers, whose servers (https, then http) have these `logs`; undefined for a server without. */
  const adaptedWith = (logs: Readonly<Record<string, Logger>> | undefined, ...ofServers: ReadonlyArray<object | null | undefined>) => JSON.stringify({
    ...(logs && { logging: { logs } }),
    apps: { http: { servers: Object.fromEntries((ofServers.length ? ofServers : [undefined]).map((own, index) => [`srv${index}`, { ...discard.apps.http.servers.srv0, ...(own !== undefined && { logs: own }) }])) } }
  });
  const uses = (name: string) => ({ logger_names: { 'dezbatere.ro': [name] } });
  const own = (name: string, logger: Logger = DISCARD): Logger => ({ ...logger, include: [`http.log.access.${name}`] });
  /** The live file's shape: the global log and one in each of the two sites. */
  const LIVE_LOGS = { default: { ...DISCARD, exclude: ['http.log.access.log0', 'http.log.access.log1'] }, log0: own('log0'), log1: own('log1') };
  const entry = (day: string, message: string) => `${day}T10:00:00+0200 host caddy[7]: ${message}`;
  const reader = (uri: string, headers: object = {}) => JSON.stringify({ msg: 'aborting with incomplete response', request: { remote_ip: ADDRESS, uri, headers } });
  const STARTED = '2026-12-24T09:00:00+0200 host systemd[1]: Started caddy.service - Caddy.';

  type Server = Readonly<{ adapted?: string; running?: string; startedAt?: number; process?: string; now?: string; all?: string; journal?: 'answers' | 'fails' | 'hangs' }>;
  /** LINELOOK by bash with the server answered: Caddy's reading of its file, its unit and process, the file's time (100) and the journal. */
  const run = ({ adapted = JSON.stringify(discard), running = 'active', startedAt = 100, process: args = '/usr/bin/caddy run --environ --config /live/Caddyfile --adapter caddyfile', now = STARTED, all = now, journal = 'answers' }: Server) => {
    const stand = [
      'C=/live/Caddyfile', `cad() { [ "$*" = 'adapt --config /live/Caddyfile --adapter caddyfile' ] && printf '%s' "$ADAPTED"; }`,
      `systemctl() { case "$*" in 'is-active caddy') echo "$RUNNING";; 'show -p ActiveEnterTimestamp --value caddy') echo since;; 'show -p InvocationID --value caddy') echo abc;; 'show -p MainPID --value caddy') echo 77;; *) return 9;; esac; }`,
      `date() { [ "$*" = '-d since +%s' ] && echo "$STARTED"; }`, `stat() { [ "$*" = '-c %Y /live/Caddyfile' ] && echo 100; }`,
      `ps() { [ "$*" = '-ww -o args= -p 77' ] && echo "$ARGS"; }`,
      `timeout() { [ "$1" = 120 ] || return 9; shift; [ "$JOURNAL" != hangs ] || return 124; "$@"; }`,
      `journalctl() { [ "$JOURNAL" != fails ] || return 1; case "$*" in '_SYSTEMD_INVOCATION_ID=abc --no-pager -o short-iso') printf '%s\\n' "$NOW_LINES";; '-u caddy --no-pager -o short-iso') printf '%s\\n' "$ALL_LINES";; *) return 9;; esac; }`
    ].join('\n');
    const result = spawnSync('bash', ['-c', look.replace('. /root/preview-archive/rNN-names.sh', () => stand)], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ADAPTED: adapted, RUNNING: running, STARTED: String(startedAt), ARGS: args, JOURNAL: journal, NOW_LINES: now, ALL_LINES: all }
    });
    // Whatever it answers, it shows neither what Caddy read out of its file nor a line of the journal.
    for (const tells of [HASH, 'providers', DEBATE, ADDRESS, SECRET, 'aborting']) expect(result.stdout + result.stderr, tells).not.toContain(tells);
    expect(result.stderr).toBe('');
    return { status: result.status, out: result.stdout, last: result.stdout.trim().split('\n').at(-1) };
  };

  it('LINELOOK passes on the live file\'s settings, and says there are no old lines', () => {
    const clean = run({});
    expect(clean).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
    expect(clean.out).toContain("since Caddy's last start: lines with a reader's address 0, with the edge secret 0\n");
    expect(clean.out).toContain('old lines: none\n');
    // Caddy writes nothing, so no line since the start is as it should be while the unit's older lines are there.
    expect(run({ now: '-- No entries --', all: STARTED })).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
  });

  it.each<[string, string, string]>([
    ['the live file: a log in the global options and one in each site', adaptedWith(LIVE_LOGS, uses('log0'), uses('log1')), 'default discard, log0 discard, log1 discard; servers with an access log: 2'],
    ['only the log in the global options', JSON.stringify(discard), 'default discard; servers with an access log: 0'],
    ['a server names its logger for every host', adaptedWith({ default: DISCARD, log0: own('log0') }, { default_logger_name: 'log0' }), 'default discard, log0 discard; servers with an access log: 1'],
    ['a server names a logger as plain text, as older files do', adaptedWith({ default: DISCARD, log0: own('log0') }, { logger_names: { 'dezbatere.ro': 'log0' } }), 'default discard, log0 discard; servers with an access log: 1'],
    ['a server names no logger, so the default has its lines', adaptedWith({ default: DISCARD }, {}), 'default discard; servers with an access log: 1'],
    ['a server names a logger that is not there, so the default has its lines', adaptedWith({ default: DISCARD }, uses('gone')), 'default discard; servers with an access log: 1']
  ])('LINELOOK passes when every log is thrown away: %s', (_name, adapted, says) => {
    const answer = run({ adapted });
    expect(answer).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
    expect(answer.out).toContain(`Caddy's lines go to: ${says}\n`);
  });

  it.each<[string, string, string]>([
    ['a site writes to a file', adaptedWith({ ...LIVE_LOGS, log1: own('log1', { writer: { output: 'file', filename: '/var/log/caddy/a.log' } }) }, uses('log0'), uses('log1')), 'log1 goes to file, server srv1 uses log1'],
    ['a site\'s log says no writer', adaptedWith({ ...LIVE_LOGS, log0: own('log0', { encoder: { format: 'json' } }) }, uses('log0'), uses('log1')), 'log0 goes to journal, server srv0 uses log0'],
    ...['stdout', 'stderr', 'net', 'journald', 'anything'].map((output): [string, string, string] => [
      `a site writes to ${output}`, adaptedWith({ ...LIVE_LOGS, log0: own('log0', { writer: { output } }) }, uses('log0'), uses('log1')), `log0 goes to ${output}, server srv0 uses log0`]),
    ['the server\'s logger for every host writes', adaptedWith({ default: DISCARD, log0: own('log0', { writer: { output: 'stdout' } }) }, { default_logger_name: 'log0' }), 'log0 goes to stdout, server srv0 uses log0'],
    ['a logger that no server names writes', adaptedWith({ default: DISCARD, extra: { writer: { output: 'stderr' } } }), 'extra goes to stderr'],
    ['the default one writes', adaptedWith({ ...LIVE_LOGS, default: { writer: { output: 'stderr' } } }, uses('log0'), uses('log1')), 'default goes to stderr, server srv0 uses default, server srv1 uses default'],
    ['only the sites throw their lines away', adaptedWith({ ...LIVE_LOGS, default: { exclude: LIVE_LOGS.default.exclude } }, { default_logger_name: 'log0', ...uses('log0') }), 'default goes to journal'],
    ['no logger is the default one, so Caddy makes its own', adaptedWith({ foo: DISCARD }), 'default goes to journal'],
    ['no logger is there at all', adaptedWith(undefined), 'default goes to journal'],
    ['no logger is there, and a server has a log', adaptedWith({}, {}), 'default goes to journal, server srv0 uses default'],
    ['a server names a logger that is not there, and the default one writes', adaptedWith({ default: { writer: { output: 'file' } } }, uses('gone')), 'default goes to file, server srv0 uses default']
  ])('LINELOOK stops and says which log and which server when %s', (_name, adapted, says) => {
    const answer = run({ adapted });
    expect(answer.status).toBe(1);
    expect(answer.last).toBe(`LINELOOK_NOT_DONE: the live Caddyfile does not throw Caddy's lines away (${says}), so it would write who read which debate: ask`);
  });

  it.skipIf(!hasCaddy)('run for real, Caddy\'s own reading of the live file with its site logs passes, and stops as soon as the sites\' logs write', () => {
    const readBy = (text: string) => {
      const dir = mkdtempSync(join(tmpdir(), 'caddy-adapt-'));
      cleanups.push(() => { rmSync(dir, { recursive: true, force: true }); });
      writeFileSync(join(dir, 'Caddyfile'), text);
      return execFileSync('caddy', ['adapt', '--config', join(dir, 'Caddyfile'), '--adapter', 'caddyfile'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
        env: { PATH: process.env.PATH, HOME: dir, PREVIEW_ACME_EMAIL: 'a@example.com', PREVIEW_BASIC_AUTH_USER: 'u', PREVIEW_BASIC_AUTH_HASH: HASH }
      });
    };
    const adapted = readBy(withSiteLogs(LIVE_PREVIEW));
    expect((JSON.parse(adapted) as { logging: unknown }).logging).toEqual({ logs: LIVE_LOGS });
    const live = run({ adapted });
    expect(live).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
    expect(live.out).toContain('Caddy\'s lines go to: default discard, log0 discard, log1 discard; servers with an access log: 2\n');
    const writes = run({ adapted: readBy(withSiteLogs(LIVE_PREVIEW, 'stdout')) });
    expect(writes.status).toBe(1);
    expect(writes.last).toContain('(log0 goes to stdout, log1 goes to stdout, server ');
  });

  it('the guides say what the check reads: every log\'s output is discarded, the file\'s own and each site\'s', () => {
    expect(section.replace(/\s+/g, ' ')).toContain('every log of the web server, the file\'s own and each site\'s, has its output discarded.');
    expect(section).not.toContain('No site in the file has a `log` of its own');
    expect(site.replace(/\s+/g, ' ')).toContain('Expect `Caddy\'s lines go to: default discard, log0 discard, log1 discard; servers with an access log: 2`');
  });

  it('LINELOOK tells of old lines how many name a record, how many hold the edge secret and from which days, and does not stop on them', () => {
    const secret = { 'X-Debateai-Edge-Secret': [SECRET] };
    const old = run({
      all: [
        '-- Boot 1f --', entry('2026-10-02', '{"msg":"serving"}'), entry('2026-10-03', reader('/', secret)), entry('2026-10-03', reader(`/public/debate/${DEBATE}`)),
        entry('2026-10-05', reader(`/api/v1/live?run=${DEBATE}`, secret)), STARTED
      ].join('\n')
    });
    expect(old).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
    expect(old.out).toContain("in all the journal keeps of Caddy (5 lines, from 2026-10-02 on): with a reader's address 3; of those with a debate's or another record's id 2; with the edge secret 2\n");
    expect(old.out).toContain('OLD LINES, the owner decides (below LINELOOK in the guide): from 2026-10-03 (2), 2026-10-05 (1)\n');
    expect(old.out).not.toContain('old lines: none');
  });

  it.each<[string, Server, string]>([
    ['Caddy\'s lines go to the journal', { adapted: JSON.stringify({ apps: discard.apps }) }, 'does not throw Caddy\'s lines away'],
    ['a second logger writes', { adapted: JSON.stringify({ ...discard, logging: { logs: { ...discard.logging.logs, log0: { writer: { output: 'file' } } } } }) }, 'does not throw Caddy\'s lines away'],
    ['Caddy\'s read-out has no web server', { adapted: JSON.stringify({ logging: discard.logging, note: HASH }) }, 'not a web server\'s settings'],
    ['Caddy\'s read-out is garbage', { adapted: `{"${HASH}` }, 'not a web server\'s settings'],
    ['Caddy started before the file was written', { startedAt: 99 }, 'may run an older file'],
    ['Caddy does not run', { running: 'inactive' }, 'may run an older file'],
    ['Caddy was started with another file', { process: '/usr/bin/caddy run --environ --config /etc/caddy/Caddyfile' }, 'was not started with /live/Caddyfile'],
    ['Caddy was started with a file beside it', { process: '/usr/bin/caddy run --config /live/Caddyfile.before' }, 'was not started with /live/Caddyfile'],
    ['a reader was written down since the start', { now: entry('2026-12-24', reader('/')) }, 'wrote readers\' addresses'],
    ['the edge secret was written down since the start', { now: entry('2026-12-24', '{"X-Debateai-Edge-Secret":["x"]}') }, 'or the edge secret'],
    ['the journal answers nothing at all', { now: '', all: '-- No entries --' }, 'nothing was looked at'],
    ['the journal cannot be read', { journal: 'fails' }, 'could not be read within two minutes'],
    ['the journal takes too long', { journal: 'hangs' }, 'could not be read within two minutes']
  ])('LINELOOK stops when %s', (_name, server, says) => {
    const answer = run(server);
    expect(answer.status).toBe(1);
    expect(answer.last).toMatch(/^LINELOOK_NOT_DONE: /);
    expect(answer.last).toContain(says);
  });

  it('LINELOOK only reads', () => {
    for (const line of look.split('\n').filter(text => !text.startsWith('#'))) {
      expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|rm|install|chown|chmod|tee|systemctl (?!is-active |show ))\b/);
      expect(line, line).not.toMatch(/--(vacuum|rotate|flush)/);
      expect(line.replace(/2?>\s*\/dev\/null/g, ''), line).not.toMatch(/[^<2&]>{1,2}\s*["$/\w]/);
    }
  });

  it('both upload tables and the owner\'s steps have it before the yes, and once more after the switch', () => {
    const lines = guide.split('\n');
    const first = (index: number) => lines[index]?.split('|')[1]?.trim();
    const around = (start: string) => lines.flatMap((line, index) => (line.startsWith(start) ? [[first(index - 1), first(index + 1)]] : []));
    expect(around('| LINELOOK |').map(([, next]) => next)).toEqual(['SB6', 'DR2']);
    expect(around('| LINELOOK, once more |').map(([before]) => before)).toEqual(['SB13', 'AFTERDR6']);
    const flat = guide.replace(/\s+/g, ' ');
    for (const text of ['Once more after the switch (after SB13, or after AFTERDR6): open a public debate in a browser, close the tab, wait ten seconds, run it.',
      "AFTERDR6 reads H11 step 3's `INITIALISED` line, and LINELOOK runs once more.", 'then LINELOOK once more, after a closed tab', 'LINELOOK runs once more now, after a closed tab',
      'It comes after `LINELOOK_DONE`', 'When LINELOOK printed `OLD LINES`, the owner has its numbers and days before this yes.']) expect(flat, text).toContain(text);
    const steps = ['**16b. REMOVALSCHECK**', '**16c. LINELOOK**', '**17. Your yes before DR2.**', '- when LINELOOK printed `OLD LINES`', '**25. AFTERDR6**', '**25a. LINELOOK, once more**', '**26. The test debate'].map(mark => site.indexOf(mark));
    expect(steps).not.toContain(-1);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
  });

  it('what happens to old lines is the owner\'s decision: the choices are named, and no step takes a line out', () => {
    for (const choice of ['**Leave them.**', '**Give the journal a time limit**', '**Have them removed now.**', '**When the edge secret is among them:**']) expect(section, choice).toContain(choice);
    expect(section.replace(/\s+/g, ' ')).toContain('do not say that they go by themselves');
    expect(section.match(/```/g)).toHaveLength(2);
    expect(section).not.toMatch(/--vacuum|--rotate|MaxRetentionSec/);
  });

  it('the kit\'s check after a restart counts a line that still holds a reader or the edge secret, and nothing else', () => {
    const awk = /^journalctl "_SYSTEMD_INVOCATION_ID=.*\| (awk '.*')$/m.exec(handbook)![1]!;
    const count = (messages: readonly string[]) => execFileSync('bash', ['-c', awk], { encoding: 'utf8', input: messages.map(message => `${message}\n`).join('') }).trim();
    expect(count([reader('/'), '{"request":{"client_ip":"x"}}', '{"X-Forwarded-For":["x"]}', '{"X-Debateai-Edge-Secret":["x"]}'])).toBe('4');
    expect(count(['{"request":{"uri":"/api/v1/public/debates/-/live","host":"localhost"}}', '{"msg":"serving"}'])).toBe('0');
  });
});
