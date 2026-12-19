// SUPPORTON and SUPPORTOFF in the owner's runbook (deploy/preview-auth-dev/v1/MAIN-SITE.md 5.11): the help chat switched on,
// answering through the Anthropic gate, and off again. The steps live only in the runbook, so they run here in bash, with
// the names file, the database and the site stood in for; the kit's support-switch.ts runs for real from this checkout.
// tests/integration/preview-support-switch.test.ts runs the SQL it prints against a real database. Data is made up.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  planSupportSwitch, publicationSql, SUPPORT_API_READ_ON, SUPPORT_API_READ_STATEMENTS, SUPPORT_STATUS_SQL
} from '../../deploy/preview-auth-dev/v1/support-switch.js';

const ROOT = resolve(import.meta.dirname, '../..');
const runbook = readFileSync(resolve(ROOT, 'deploy/preview-auth-dev/v1/MAIN-SITE.md'), 'utf8');

function fencedBlocks(text: string): string[] {
  const out: string[] = [];
  let open: string[] | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) {
      if (open === null) open = [];
      else { out.push(open.join('\n')); open = null; }
    } else if (open !== null) open.push(line);
  }
  return out;
}
function script(step: string): string {
  const found = fencedBlocks(runbook).filter(block => block.split('\n').some(line => line.startsWith(`# ${step}: `)));
  if (found.length !== 1) throw new Error(`${found.length} blocks name ${step}`);
  return found[0]!;
}
function swapped(text: string, swaps: Readonly<Record<string, string>>): string {
  let out = text;
  for (const [from, to] of Object.entries(swaps)) {
    expect(out, from).toContain(from);
    out = out.split(from).join(to);
  }
  return out;
}

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type Server = Readonly<{
  /** The running release answers the help chat through the gate (it holds gate-model.ts and the kit's support-switch.ts). */
  release?: boolean;
  /** The API file names the Anthropic gate's socket (names.sh's aion). */
  gate?: boolean;
  /** The status line the database gives, '' when the help chat's settings were never set up. */
  status?: string;
  /** The configuration kind the API's status route reads after the change, or an HTTP status other than 200. */
  api?: string | number;
  /** The code a 403 from the status route carries; the country check's by default. */
  refusal?: string;
  /** What the API's own read prints, or how it fails: its 700 ms limit ran out, or another error. */
  read?: string | 'TIMEOUT' | 'ERROR';
}>;

const ROW = (key: string, value: string) => ({ row_key: key, value_json_text: value, source_ref: 'fixture' });
const SET_UP_ON = ['9', '4', JSON.stringify([ROW('support_enabled', 'true'), ROW('support_model_ref', '"anthropic"')])].join('\t');

function run(step: 'SUPPORTON' | 'SUPPORTOFF', server: Server = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'main-site-support-')));
  dirs.push(dir);
  const capi = join(dir, 'release');
  mkdirSync(capi);
  if (server.release === false) mkdirSync(join(capi, 'dialectical-engine'));
  else symlinkSync(ROOT, join(capi, 'dialectical-engine'));
  writeFileSync(join(dir, 'api.env'), 'PUBLIC_APP_URL=https://dezbatere.ro\nREGISTER_VERSION=4\n');
  writeFileSync(join(dir, 'status'), server.status ?? '');
  const api = server.api ?? 'AVAILABLE';
  const apiRead = server.read ?? SUPPORT_API_READ_ON;
  writeFileSync(join(dir, 'read'), apiRead === 'TIMEOUT' || apiRead === 'ERROR' ? '' : `${apiRead}\n`);
  const readFails = apiRead === 'TIMEOUT' ? 'echo "ERROR:  canceling statement due to statement timeout" >&2; return 1'
    : apiRead === 'ERROR' ? 'echo "ERROR:  permission denied for function read_support_configuration_status" >&2; return 1' : '';
  const names = [
    `D='${dir}'; A="$D/api.env"; CAPI='${capi}'; N='${process.execPath}'; HOST=dezbatere.ro`,
    `aion() { ${server.gate === false ? 'return 1' : 'return 0'}; }`,
    'sleep() { :; }',
    api === 403 ? `curl() { printf '{"outcome":"DISABLED","code":"%s"}\\n403' ${server.refusal ?? 'COUNTRY_SERVICE_UNAVAILABLE'}; }`
      : typeof api === 'number' ? `curl() { printf '\\n%s' ${api}; }` : `curl() { printf '{"configuration":{"kind":"%s"}}\\n200' ${api}; }`
  ].join('\n');
  const fakeSp = [
    'SP() { printf "%s\\n" "$*" >> "$D/calls"; if [ "$1" = -c ] && [ "$2" = "BEGIN TRANSACTION READ ONLY" ]; then '
      + 'printf "%s\\0" "$@" > "$D/read-args"; ' + (readFails === '' ? 'cat "$D/read"; ' : `${readFails}; `) + 'return 0; fi; '
      + 'if [ "$1" = -c ]; then printf "%s\\n" "$2" > "$D/status-sql"; cat "$D/status"; else cat > "$D/published.sql"; echo "12|support_enabled"; fi; }'
  ].join('\n');
  const text = swapped(script(step), {
    '. /root/preview-archive/main-site/names.sh': names,
    'SP() { runuser -u postgres -- /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAtq -v ON_ERROR_STOP=1 "$@"; }': fakeSp
  });
  const out = spawnSync('bash', ['-c', text], { encoding: 'utf8', cwd: dir, timeout: 60_000 });
  const read = (name: string) => existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : null;
  const all = `${out.stdout}${out.stderr}`.trim().split('\n');
  const readArgs = existsSync(join(dir, 'read-args')) ? readFileSync(join(dir, 'read-args'), 'utf8').split('\0').slice(0, -1) : null;
  return { status: out.status, all, last: out.stdout.trim().split('\n').at(-1), published: read('published.sql'), statusSql: read('status-sql'), calls: read('calls'), readArgs };
}

describe('SUPPORTON: the help chat switched on through the Anthropic gate', () => {
  it('on a server where it was never set up, writes all sixteen settings naming the gate, and the API reads them', () => {
    const result = run('SUPPORTON');
    expect(result.last).toBe('SUPPORTON_DONE');
    expect(result.all).toContain('the help chat\'s settings are set up for the first time, switched on, naming Claude Haiku 5.5 through the Anthropic gate (base settings version 4)');
    expect(result.all).toContain('written: the help chat\'s settings version 12 (changed: support_enabled)');
    expect(result.all).toContain('the API reads the help chat\'s settings: AVAILABLE');
    expect(result.published).toContain('SET LOCAL ROLE debateai_support_config_operator;');
    expect(result.published).toContain('register.publish_support_configuration(');
    expect(result.published).toContain('\\"anthropic\\"');
    expect(result.published).toMatch(/NULL,\n {2}\$v\$4\$v\$::bigint, 1,/u);
  });

  it('reads the status with the same query the kit documents', () => {
    expect(run('SUPPORTON').statusSql?.trim()).toBe(SUPPORT_STATUS_SQL.replace(/E'\\\\t'/gu, "E'\\t'"));
  });

  it('on already: writes nothing, and still checks what the API reads', () => {
    const result = run('SUPPORTON', { status: SET_UP_ON });
    expect(result.last).toBe('SUPPORTON_DONE');
    expect(result.all).toContain('the help chat is on already, naming the Anthropic gate; nothing changed');
    expect(result.published).toBeNull();
  });

  it('refuses, changing nothing, on a release that cannot answer through the gate, or with no gate socket', () => {
    for (const server of [{ release: false }, { gate: false }] as const) {
      const result = run('SUPPORTON', server);
      expect(result.status).toBe(1);
      expect(result.last).toMatch(/^SUPPORTON_NOT_DONE: .*nothing changed/u);
      expect(result.calls).toBeNull();
    }
  });

  it('says so when the API still reads the settings as off, or cannot be asked', () => {
    expect(run('SUPPORTON', { api: 'DISABLED' }).last).toBe('SUPPORTON_NOT_DONE: the settings are written, but the API still reads them as DISABLED: ask');
    expect(run('SUPPORTON', { api: 502 }).last).toBe('SUPPORTON_NOT_DONE: the settings are written, but https://dezbatere.ro/api/v1/support/status answered 502: ask');
    const behind = run('SUPPORTON', { api: 401 });
    expect(behind.last).toBe('SUPPORTON_DONE');
    expect(behind.all).toContain('the API\'s answer is behind the site password: try the help chat in the browser (below)');
  });

  it('makes the API\'s own read, in the API\'s role and inside its 700 ms, and passes on it from the server itself', () => {
    const result = run('SUPPORTON');
    expect(result.readArgs).toEqual(SUPPORT_API_READ_STATEMENTS.flatMap((statement) => ['-c', statement]));
    expect(result.all).toContain('the API\'s own read of the help chat\'s settings: sound and on, within its 700 ms');
    // The server's own address gets the country check's 403 from the public route: expected there, not a fault.
    const own = run('SUPPORTON', { api: 403 });
    expect(own.last).toBe('SUPPORTON_DONE');
    expect(own.all).toContain('the API does not serve the help chat to this server\'s own address (the country check): try the help chat in the browser (below)');
    expect(run('SUPPORTON', { api: 403, refusal: 'CSRF_VALIDATION_FAILED' }).last)
      .toBe('SUPPORTON_NOT_DONE: the settings are written, but https://dezbatere.ro/api/v1/support/status answered 403 without the country code: ask');
  });

  it('fails when the API\'s own read runs past 700 ms, fails, or reads the settings as unsound or off', () => {
    expect(run('SUPPORTON', { read: 'TIMEOUT' }).last).toBe('SUPPORTON_NOT_DONE: the settings are written, but the API\'s own read of them takes longer than the 700 ms the API waits, so the API counts the help chat as off: ask');
    expect(run('SUPPORTON', { read: 'ERROR' }).last).toBe('SUPPORTON_NOT_DONE: the settings are written, but the API\'s own read of them failed: ERROR:  permission denied for function read_support_configuration_status: ask');
    for (const [line, shown] of [['1\tfalse\ttrue', '1\tfalse\ttrue'], ['1\ttrue\tfalse', '1\ttrue\tfalse'], ['', 'nothing']] as const) {
      const result = run('SUPPORTON', { read: line });
      expect(result.status).toBe(1);
      expect(result.last).toBe(`SUPPORTON_NOT_DONE: the settings are written, but the API's own read of them gives '${shown}' (expected: schema 1, sound, on): ask`);
    }
  });
});

describe('SUPPORTOFF: the help chat\'s own brake', () => {
  it('writes one change with the help chat off', () => {
    const result = run('SUPPORTOFF', { status: SET_UP_ON });
    expect(result.last).toBe('SUPPORTOFF_DONE');
    expect(result.all).toContain('the help chat is switched off (support settings version 9 before)');
    expect(result.published).toContain('support_enabled');
    expect(result.published).toContain('$v$9$v$::bigint,\n  $v$9$v$::bigint, 1,');
  });

  it('never set up: off already, nothing written', () => {
    const result = run('SUPPORTOFF');
    expect(result.last).toBe('SUPPORTOFF_DONE');
    expect(result.all).toContain('the help chat was never set up on this server: it is off already; nothing changed');
    expect(result.published).toBeNull();
  });
});

describe('the publication SQL quotes any text whole', () => {
  it.each(['plain', 'x$', 'ends in $v', 'holds $v$ and ends in $vv', "$v$::text); SELECT 1; --"])('%s', (text) => {
    const { publication } = planSupportSwitch('on', null, '4', '00000000-0000-4000-8000-000000000001');
    const sql = publicationSql({ ...publication!, sourceRef: text });
    // As PostgreSQL reads a dollar-quoted literal: it closes at the FIRST repeat of its opening tag.
    const argument = sql.slice(sql.lastIndexOf('::jsonb, ') + '::jsonb, '.length);
    const tag = /^\$v+\$/u.exec(argument)![0];
    const end = argument.indexOf(tag, tag.length);
    expect(argument.slice(tag.length, end)).toBe(text);
    expect(argument.slice(end + tag.length)).toBe('::text);\nCOMMIT;\n');
  });
});
