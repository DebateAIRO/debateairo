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
const KIT = readFileSync(resolve(import.meta.dirname, '../../deploy/vps/Caddyfile'), 'utf8');
/** The live server's file as recorded, after the two changes the release guide made to it. */
const LIVE = (slots.addPaymentMarks(slots.transformCaddyfile(LIVE_PREVIEW)) as string).replaceAll('v3-preview.dezbatere.ro', 'dezbatere.ro');

const hasCaddy = spawnSync('caddy', ['version']).status === 0;
const DEBATE = '11111111-2222-4333-8444-555555555555';
const TOKEN = 'pAAAAAAAAAAAAAAAAAAAAAA';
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
    if (/\/live(\?|$)/.test(url)) { response.writeHead(200, { 'content-type': 'text/event-stream' }); response.write(': alive\n\n'); return; }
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
  writeFileSync(join(dir, 'secret'), 's'.repeat(43));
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
  it('the kit\'s file writes these routes under one name and leaves the two headers that would tell out', () => {
    const options = /^\{\n([\s\S]*?)^\}$/m.exec(KIT)?.[1] ?? '';
    const [, pattern, name] = /^\t\t\trequest>uri regexp `([^`]+)` (\S+)$/m.exec(options) ?? [];
    expect(name).toBe('/api/v1/live-line');
    const uri = new RegExp(pattern!);
    for (const line of [...LINES, `/api/v1/live/?run=${DEBATE}`, `/api/v1/public/debates/${DEBATE}/live?once=1`]) expect(line.replace(uri, name!), line).toBe(name);
    for (const other of [`/public/debate/${DEBATE}`, `/api/v1/public/debates/${DEBATE}`, `/api/v1/runs/${DEBATE}/events`, '/api/v1/lively', `/api/v1/public/debates/${DEBATE}/lives`]) {
      expect(other.replace(uri, name!), other).toBe(other);
    }
    expect(options).toMatch(/^\t\t\trequest>headers>Last-Event-Id delete$/m);
    expect(options).toMatch(/^\t\t\trequest>headers>Referer delete$/m);
    // One logger and one filter: a second one, or an access log in a site, would write past it.
    expect(KIT.match(/^\s*log\b.*$/gm)).toEqual(['\tlog default {']);
    expect(options.match(/^\t\tformat .*$/gm)).toEqual(['\t\tformat filter {']);
  });

  it('the recorded live file throws every line away, and the release tools keep it so', () => {
    const options = /^\{\n([\s\S]*?)^\}$/m.exec(LIVE)?.[1] ?? '';
    expect(options).toContain('\tlog {\n\t\toutput discard\n\t}\n');
    expect(LIVE.match(/^\s*log\b.*$/gm)).toEqual(['\tlog {']);
  });

  it.skipIf(!hasCaddy)('run for real, the kit\'s file: a cut line, and a line no website answers, name no debate; another page\'s line is as before', async () => {
    const caddy = await front(KIT, 'localhost');
    for (const line of LINES) expect(await caddy.ask(line, true), line).toBe(200);
    const cut = await caddy.requestLines(LINES.length);
    expect(cut.map(({ uri }) => uri)).toEqual(LINES.map(() => '/api/v1/live-line'));
    expect(await caddy.ask(`/slow/${DEBATE}`, true)).toBe(200);
    caddy.stopWebsite();
    for (const line of LINES) expect(await caddy.ask(line), line).toBeGreaterThanOrEqual(502);
    const all = await caddy.requestLines(LINES.length * 2 + 1);
    expect(all).toHaveLength(LINES.length * 2 + 1);
    const lives = all.filter(({ uri }) => uri === '/api/v1/live-line');
    expect(lives).toHaveLength(LINES.length * 2);
    for (const { line } of lives) for (const tells of [DEBATE, TOKEN, 'Referer']) expect(line, tells).not.toContain(tells);
    expect(all.filter(({ uri }) => uri === `/slow/${DEBATE}`)).toHaveLength(1);
  }, 60_000);

  it.skipIf(!hasCaddy)('run for real, the recorded live file: not one line, whatever is cut or fails', async () => {
    const caddy = await front(LIVE, 'dezbatere.ro');
    for (const line of [...LINES, `/slow/${DEBATE}`]) expect(await caddy.ask(line, true), line).toBe(200);
    caddy.stopWebsite();
    for (const line of LINES) expect(await caddy.ask(line), line).toBeGreaterThanOrEqual(502);
    await wait(1_000);
    expect(caddy.written()).toBe('');
  }, 60_000);
});

describe('the operator\'s read-only looks', () => {
  const guide = readFileSync(resolve(import.meta.dirname, '../../deploy/preview-release/v1/README.md'), 'utf8');
  const handbook = readFileSync(resolve(import.meta.dirname, '../../deploy/vps/README.md'), 'utf8');
  const look = /```sh\n([^`]*?echo LINELOOK_DONE\n)```/.exec(guide)![1]!;
  const reader = (uri: string) => JSON.stringify({ msg: 'aborting with incomplete response', request: { remote_ip: '203.0.113.7', uri } });
  const discard = { logging: { logs: { default: { writer: { output: 'discard' } } } }, apps: { http: { servers: { srv0: {} } } } };

  type Server = Readonly<{ adapted?: unknown; running?: string; startedAt?: number; now?: string; all?: string; journalFails?: boolean }>;
  /** LINELOOK by bash with the server answered: Caddy's reading of its file, its unit, the file's time (100) and the journal. */
  const run = ({ adapted = discard, running = 'active', startedAt = 100, now = '', all = now, journalFails = false }: Server) => {
    const stand = [
      'C=/live/Caddyfile', `cad() { [ "$*" = 'adapt --config /live/Caddyfile --adapter caddyfile' ] && printf '%s' "$ADAPTED"; }`,
      `systemctl() { case "$*" in 'is-active caddy') echo "$RUNNING";; 'show -p ActiveEnterTimestamp --value caddy') echo since;; 'show -p InvocationID --value caddy') echo abc;; *) return 9;; esac; }`,
      `date() { [ "$*" = '-d since +%s' ] && echo "$STARTED"; }`, `stat() { [ "$*" = '-c %Y /live/Caddyfile' ] && echo 100; }`,
      `journalctl() { [ -z "$FAILS" ] || return 1; case "$*" in '_SYSTEMD_INVOCATION_ID=abc --no-pager -o cat') printf '%s\\n' "$NOW_LINES";; '-u caddy --no-pager -o cat') printf '%s\\n' "$ALL_LINES";; *) return 9;; esac; }`
    ].join('\n');
    const result = spawnSync('bash', ['-c', look.replace('. /root/preview-archive/rNN-names.sh', () => stand)], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ADAPTED: JSON.stringify(adapted), RUNNING: running, STARTED: String(startedAt), FAILS: journalFails ? 'yes' : '', NOW_LINES: now, ALL_LINES: all }
    });
    return { status: result.status, out: result.stdout, last: result.stdout.trim().split('\n').at(-1) };
  };

  it('LINELOOK passes on the live file\'s settings, names only counts, and does not stop on lines from before them', () => {
    expect(run({})).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
    const old = run({ all: [reader(`/api/v1/live?run=${DEBATE}`), reader('/'), '{"msg":"serving"}'].join('\n') });
    expect(old).toMatchObject({ status: 0, last: 'LINELOOK_DONE' });
    expect(old.out).toContain('since Caddy\'s last start 0; in all the journal keeps 2');
    for (const tells of [DEBATE, '203.0.113.7']) expect(old.out).not.toContain(tells);
  });

  it.each<[string, Server, string]>([
    ['Caddy\'s lines go to the journal', { adapted: { apps: { http: { servers: { srv0: {} } } } } }, 'does not throw Caddy\'s lines away'],
    ['a second logger writes', { adapted: { ...discard, logging: { logs: { ...discard.logging.logs, log0: { writer: { output: 'file' } } } } } }, 'does not throw Caddy\'s lines away'],
    ['a site has an access log', { adapted: { ...discard, apps: { http: { servers: { srv0: { logs: {} } } } } } }, 'does not throw Caddy\'s lines away'],
    ['Caddy started before the file was written', { startedAt: 99 }, 'may run an older file'],
    ['Caddy does not run', { running: 'inactive' }, 'may run an older file'],
    ['a reader was written down since the start', { now: reader('/') }, 'wrote readers\' addresses'],
    ['the journal cannot be read', { journalFails: true }, 'the journal could not be read']
  ])('LINELOOK stops when %s', (_name, server, says) => {
    const answer = run(server);
    expect(answer.status).toBe(1);
    expect(answer.last).toMatch(/^LINELOOK_NOT_DONE: /);
    expect(answer.last).toContain(says);
  });

  it('LINELOOK only reads, and both upload tables name it before the owner\'s yes', () => {
    for (const line of look.split('\n').filter(text => !text.startsWith('#'))) {
      expect(line, line).not.toMatch(/(^|[\s;&|(])(cp|mv|rm|install|chown|chmod|tee|systemctl (?!is-active |show ))\b/);
      expect(line.replace(/2?>\s*\/dev\/null/g, ''), line).not.toMatch(/[^<2&]>{1,2}\s*["$/\w]/);
    }
    const lines = guide.split('\n');
    const rows = lines.flatMap((line, index) => (line.startsWith('| LINELOOK |') ? [index] : []));
    expect(rows.map(index => lines[index + 1]!.split('|')[1]!.trim())).toEqual(['SB6', 'PRECHECK']);
  });

  it('the kit\'s check after a restart counts a live line that names a debate, and nothing else', () => {
    const awk = /^journalctl "_SYSTEMD_INVOCATION_ID=.*\| (awk '.*')$/m.exec(handbook)![1]!;
    const count = (uris: readonly string[]) => execFileSync('bash', ['-c', awk], { encoding: 'utf8', input: uris.map(uri => `${reader(uri)}\n`).join('') }).trim();
    expect(count(LINES)).toBe(String(LINES.length));
    expect(count(['/api/v1/live-line', `/public/debate/${DEBATE}`, `/api/v1/public/debates/${DEBATE}`])).toBe('0');
  });
});
