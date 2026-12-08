// The database's connection limit, in the lifecycle guide (deploy/preview-lifecycle/v1/README.md, "The database's
// connection limit"): DBLIMIT_LOOK (read-only) and DBLIMIT, which stops the site, changes the one max_connections line,
// restarts PostgreSQL and starts everything again. A step that restarts the live database cannot be tried on it first,
// so DBLIMIT is run here whole, in bash, against stand-ins: a names file, systemctl, docker, journalctl and the rest are
// small scripts that keep their state in a throwaway folder, and PostgreSQL's limit changes only when its stand-in
// "starts", as the real one's does. The block itself runs unchanged but for four absolute paths the stand-ins replace.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const lifecycle = readFileSync(resolve(ROOT, 'deploy/preview-lifecycle/v1/README.md'), 'utf8');
const HEADING = "## The database's connection limit (DBLIMIT_LOOK, DBLIMIT)";
const NAMES_LINE = '. /root/preview-archive/main-site/names.sh';

function section(): string {
  const at = lifecycle.indexOf(`\n${HEADING}\n`);
  if (at < 0) throw new Error('the section is missing');
  const end = lifecycle.indexOf('\n## ', at + HEADING.length + 2);
  return lifecycle.slice(at, end);
}
function block(step: string): string[] {
  const found = [...section().matchAll(/```sh\n([\s\S]*?)```/g)].map(match => match[1]!.split('\n')).filter(lines => lines.some(line => line.startsWith(`# ${step}: `)));
  if (found.length !== 1) throw new Error(`${found.length} blocks name ${step}`);
  return found[0]!;
}
const LOOK = block('DBLIMIT_LOOK');
const GO = block('DBLIMIT');
const hasJq = spawnSync('jq', ['--version']).status === 0;

const worlds: string[] = [];
afterEach(() => { for (const world of worlds.splice(0)) rmSync(world, { recursive: true, force: true }); });

const CONFIG = ["listen_addresses = '127.0.0.1'", 'port = 5434', '# max_connections = 100 (the packaged default)', 'max_connections = 320', "password_encryption = scram-sha-256", ''].join('\n');
const UNITS = ['api', 'web', 'runner', 'caddy', 'debateai-preview-postgresql', 'debateai-preview-hatchet', 'debateai-preview-hatchet-gateway',
  'debateai-preview-provider-budget', 'debateai-preview-anthropic-budget', 'debateai-preview-perplexity-budget', 'debateai-preview-capture'];

/** A throwaway server: every stand-in reads and writes its state under `w`. */
function world(): string {
  const w = mkdtempSync(join(tmpdir(), 'dblimit-'));
  worlds.push(w);
  for (const folder of ['bin', 'units', 'pg', 'main-site', 'flags']) mkdirSync(join(w, folder));
  for (const unit of UNITS) writeFileSync(join(w, 'units', unit), 'active\n');
  writeFileSync(join(w, 'units', 'debateai-preview-backup.timer'), 'inactive\n');
  writeFileSync(join(w, 'pg', 'postgresql.conf'), CONFIG);
  writeFileSync(join(w, 'pg', 'live-max'), '320\n');
  writeFileSync(join(w, 'work'), '0\n');
  writeFileSync(join(w, 'log'), '');
  writeFileSync(join(w, 'runner.env'), 'PREVIEW_PROVIDER_TEST_CONFIG_JSON={"perplexity_budget_socket":"/run/x.sock"}\n');
  const script = (name: string, lines: string[]) => { writeFileSync(join(w, 'bin', name), ['#!/bin/bash', `WORLD='${w}'`, ...lines, ''].join('\n')); chmodSync(join(w, 'bin', name), 0o755); };
  // The names file: the values and functions the block takes from it.
  writeFileSync(join(w, 'names.sh'), [
    `WORLD='${w}'; M=$WORLD/main-site; API=api; WEB=web; RUN=runner; KEY=rX-key; RF=$WORLD/runner.env`,
    'GD=x; PD=x; GAN=x; PAN=x; GPX=x; PPX=x; GBR=x; PBR=x; GNG=x; PNG=x',
    'pgup() { [ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ]; }',
    'psqlq() { pgup || return 1; case "$1" in',
    '  "SHOW config_file") echo "$WORLD/pg/postgresql.conf";;',
    '  "SHOW max_connections") cat "$WORLD/pg/live-max";;',
    '  *sourcefile*) echo "$WORLD/pg/postgresql.conf";;',
    '  *work_item*) if [ -e "$WORLD/flags/admit-during-stop" ] && [ "$(cat "$WORLD/units/web")" != active ]; then echo 1; else cat "$WORLD/work"; fi;;',
    '  *debateai_schema_migration*) echo "251|0232_public_listing.sql";;',
    '  *) echo 0;; esac; }',
    'lc() { return 0; }',
    'gs() { echo \'{"state":"active","window_open":true,"in_flight":0}\'; }',
    'gatesok() { return 0; }',
    'apistart() { echo "apistart" >> "$WORLD/log"; echo active > "$WORLD/units/api"; echo "the API runs"; }',
    'webup() { echo "webup" >> "$WORLD/log"; echo active > "$WORLD/units/web"; echo "the website runs"; }',
    'edgekey() { echo "200 $KEY"; }',
    ''].join('\n'));
  script('systemctl', [
    'verb=$1; shift',
    'case "$verb" in',
    '  is-active) s=$(cat "$WORLD/units/${1%.service}" 2>/dev/null || echo inactive); echo "$s"; [ "$s" = active ];;',
    '  stop) echo "stop $*" >> "$WORLD/log"; for u in "$@"; do echo inactive > "$WORLD/units/${u%.service}"; done;;',
    '  start) echo "start $*" >> "$WORLD/log"; for u in "$@"; do u=${u%.service}',
    '      [ ! -e "$WORLD/flags/no-start-$u" ] || exit 1',
    '      if [ "$u" = debateai-preview-backup ]; then continue; fi',
    '      if [ "$u" = debateai-preview-postgresql ]; then',
    '        max=$(sed -n \'s/^max_connections = \\([0-9]*\\).*/\\1/p\' "$WORLD/pg/postgresql.conf")',
    '        if [ "$max" = 500 ] && [ -e "$WORLD/flags/pg-refuses-500" ]; then continue; fi',
    '        echo "$max" > "$WORLD/pg/live-max"',
    '      fi',
    '      echo active > "$WORLD/units/$u"; done;;',
    '  show) case "$*" in *IPAddressAllow*) echo "10.9.8.7/32";; *) echo "";; esac;;',
    '  list-units) case "$*" in *ms-step*|*runner-retire*) ;; *) for f in "$WORLD"/units/*; do [ "$(cat "$f")" = active ] && echo "$(basename "$f") loaded active running"; done;; esac;;',
    'esac']);
  script('docker', ['case "$1" in ps) [ "$(cat "$WORLD/units/debateai-preview-hatchet")" = active ] && cat "$WORLD/flags/container" 2>/dev/null || { [ "$(cat "$WORLD/units/debateai-preview-hatchet")" = active ] && echo cid-one; };; inspect) echo 10.9.8.7;; esac; exit 0']);
  script('journalctl', ['case "$*" in *backup*) echo \'{"event":"PREVIEW_BACKUP_OK","file":"dump-1.sql"}\';; *) echo \'{"event":"PREVIEW_RUNNER_STARTED"}\';; esac']);
  script('pg_isready', ['[ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ]']);
  // A witness that fails names an address in its output, as the real one may.
  script('witness', ['if [ -e "$WORLD/flags/witness-fails" ]; then echo "route to 10.9.8.7 refused"; exit 1; fi; echo "gateway route witness: PASS"']);
  script('pgrep', ['exit 1']);
  script('df', ['echo Avail; echo " 58G"']);
  script('sleep', ['exit 0']);
  script('install', ['for last; do :; done; mkdir -p "$last"']);
  script('stat', ['echo "644 root:root"']);
  // BSD sed (the Mac) wants a suffix after -i; the server's and CI's GNU sed do not.
  if (process.platform === 'darwin') script('sed', ['if [ "$1" = -i ]; then shift; exec /usr/bin/sed -i \'\' "$@"; fi; exec /usr/bin/sed "$@"']);
  return w;
}

/** The DBLIMIT block with the four absolute paths the stand-ins replace, and (unless `attached`) as a detached run. */
function run(w: string, options: { attached?: boolean } = {}) {
  const swap = (line: string): string => {
    if (line === NAMES_LINE) return `. '${w}/names.sh'`;
    if (line.startsWith('SELF=') && !options.attached) return 'SELF=ms-step-101010.service';
    return line
      .replace('READY=/usr/lib/postgresql/18/bin/pg_isready', `READY='${w}/bin/pg_isready'`)
      .replace('/usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check', `'${w}/bin/witness' check`)
      .replace('[ -r /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs ]', `[ -r '${w}/bin/witness' ]`)
      .replace('/etc/debateai-v3-preview/lifecycle/maintenance-pending', `${w}/flags/maintenance-pending`);
  };
  const lines = GO.map(swap);
  expect(lines.filter((line, index) => line !== GO[index]).length).toBe(options.attached ? 5 : 6);
  writeFileSync(join(w, 'log'), '');
  const out = spawnSync('bash', ['-c', lines.join('\n')], { encoding: 'utf8', env: { ...process.env, PATH: `${w}/bin:${process.env.PATH ?? ''}` } });
  const printed = out.stdout.trim().split('\n');
  return { status: out.status, printed, last: printed.at(-1)!, err: out.stderr, log: readFileSync(join(w, 'log'), 'utf8').trim().split('\n').filter(Boolean) };
}
const config = (w: string) => readFileSync(join(w, 'pg', 'postgresql.conf'), 'utf8');
const live = (w: string) => readFileSync(join(w, 'pg', 'live-max'), 'utf8').trim();
const unit = (w: string, name: string) => readFileSync(join(w, 'units', name), 'utf8').trim();
const down = (w: string) => UNITS.filter(name => unit(w, name) !== 'active');
const flag = (w: string, name: string, text = '') => writeFileSync(join(w, 'flags', name), text);
const marked = (w: string) => existsSync(join(w, 'main-site', 'dblimit', 'unfinished'));

describe('the guide\'s two steps, as text', () => {
  it('both blocks parse, start from the names file, name themselves and end with their own DONE line', () => {
    for (const [name, lines] of [['DBLIMIT_LOOK', LOOK], ['DBLIMIT', GO]] as const) {
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, name).toBe(0);
      expect(lines.slice(0, 2)).toEqual(['set -euo pipefail', NAMES_LINE]);
      expect(lines.filter(line => line.startsWith('# ')).at(0)!.startsWith(`# ${name}: `)).toBe(true);
      expect(lines.join('\n')).toContain(`echo ${name}_DONE`);
    }
  });

  it('the look changes nothing: no stop, start, write or edit', () => {
    const text = LOOK.join('\n').replace(/2>\/dev\/null/g, '');
    expect(text).not.toMatch(/systemctl (start|stop|restart|reload|kill)|sed -i|\binstall\b|\bcp\b|\bmv\b|\brm\b|\btee\b/);
    expect(text).not.toMatch(/(^|[^-=<|])>(?!=)/m);
  });

  it('DBLIMIT stops with its own NOT_DONE lines only, each saying whether the site is up, and prints no address', () => {
    const text = GO.join('\n');
    expect(text).toContain('nogo() { echo "DBLIMIT_NOT_DONE: $1 (nothing changed; the site is up)"; exit 1; }');
    expect(text).toContain('down() { echo "DBLIMIT_NOT_DONE: $1; the site is DOWN or partly up: run DBLIMIT again as a detached run (it only brings everything back up), then ask"; exit 1; }');
    for (const line of GO.filter(line => /\bexit 1\b/.test(line))) expect(line, line).toMatch(/DBLIMIT_NOT_DONE|nogo\(\)|down\(\)/);
    // Hatchet's address goes into its own file and into quiet comparisons, never to the screen.
    for (const line of GO.filter(line => /\$IP0?\b/.test(line))) expect(line, line).not.toMatch(/echo "[^"]*\$IP0?[^"]*"\s*(;|$)/);
    // The gateway witness's output may name an address: it is never printed, only whether it said PASS.
    expect(text).not.toMatch(/echo "\$W"|cut -c1-400/);
    // The figures are the budget's: the limit the connection budget names, and the one before it.
    expect(text).toContain('OLD=320; NEW=500');
    expect(readFileSync(resolve(ROOT, 'deploy/postgres/postgresql.hardening.conf'), 'utf8')).toMatch(/^max_connections = 500$/m);
  });

  it('the section says how to run both steps and what a stop means', () => {
    const text = section().replace(/\s+/g, ' ');
    for (const sentence of ['DBLIMIT_LOOK the ordinary way, DBLIMIT as a detached run only', 'If PostgreSQL does not come back with 500, the copy of the file goes back and PostgreSQL starts on 320',
      'Run DBLIMIT again as a detached run: it finds its own unfinished run and does one thing only', 'It changes no limit on that second run',
      'Its output is never printed, because it may name an address. Root reads it by running the witness by hand']) expect(text).toContain(sentence);
  });
});

describe.skipIf(!hasJq)('DBLIMIT, run whole against stand-ins', () => {
  it('raises the limit: one line changed, everything stopped and started in order, every unit back', () => {
    const w = world();
    const result = run(w);
    expect(result.status, result.printed.join('\n') + result.err).toBe(0);
    expect(result.last).toBe('DBLIMIT_DONE');
    expect(config(w)).toBe(CONFIG.replace('max_connections = 320', 'max_connections = 500'));
    expect(live(w)).toBe('500');
    expect(down(w)).toEqual([]);
    expect(marked(w)).toBe(false);
    expect(result.log).toEqual(['start debateai-preview-backup.service', 'stop web api', 'stop runner',
      'stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql', 'start debateai-preview-postgresql',
      'start debateai-preview-hatchet', 'start debateai-preview-hatchet-gateway.service', 'apistart', 'webup', 'start runner']);
    expect(result.printed).toContain('PostgreSQL runs with max_connections 500');
    expect(result.printed).toContain('the gateway witness: PASS');
    expect(result.printed.filter(line => /^DOWNTIME (START|END) /.test(line))).toHaveLength(2);
    // The record keeps the file as it was.
    const record = join(w, 'main-site', 'dblimit', readdirSync(join(w, 'main-site', 'dblimit')).find(name => /^\d{8}T\d{6}Z$/.test(name))!);
    expect(readFileSync(join(record, 'postgresql.conf.before'), 'utf8')).toBe(CONFIG);
    // A second run finds the limit there and stops nothing.
    const again = run(w);
    expect(again.last).toBe('DBLIMIT_NOT_DONE: max_connections is 500 already: there is nothing to do (nothing changed; the site is up)');
    expect(again.log).toEqual([]);
  });

  it('PostgreSQL that does not come back with 500 gets its file back, and the site comes up on 320', () => {
    const w = world();
    flag(w, 'pg-refuses-500');
    const result = run(w);
    expect(result.status).toBe(1);
    expect(config(w)).toBe(CONFIG);
    expect(live(w)).toBe('320');
    expect(down(w)).toEqual([]);
    expect(result.printed).toContain('PostgreSQL did not come back with max_connections 500: the config file is back at 320');
    expect(result.last).toMatch(/^DBLIMIT_NOT_DONE: the site is up on rX-key, but max_connections is 320, not 500 /);
    expect(marked(w)).toBe(false);
  });

  it('every guard refuses before anything stops', () => {
    const cases: [string, (w: string) => void, RegExp][] = [
      ['a debate at work', w => writeFileSync(join(w, 'work'), '1\n'), /a debate is queued or running: pick a quieter time \(nothing changed; the site is up\)$/],
      ['a unit that does not run', w => writeFileSync(join(w, 'units', 'caddy'), 'inactive\n'), /caddy does not run now: DBLIMIT_LOOK first \(nothing changed/],
      ['a restart under way', w => flag(w, 'maintenance-pending'), /the maintenance flag is there/],
      ['two lines that set the limit', w => writeFileSync(join(w, 'pg', 'postgresql.conf'), `${CONFIG}max_connections = 320\n`), /does not hold exactly one line 'max_connections = 320'/],
      ['another limit than the one expected', w => { writeFileSync(join(w, 'pg', 'live-max'), '200\n'); }, /max_connections is 200, not 320: DBLIMIT_LOOK, then ask/],
      ['no Hatchet container', w => writeFileSync(join(w, 'units', 'debateai-preview-hatchet'), 'inactive\n'), /debateai-preview-hatchet does not run now/]
    ];
    for (const [name, spoil, line] of cases) {
      const w = world();
      spoil(w);
      const result = run(w);
      expect(result.status, name).toBe(1);
      expect(result.last, name).toMatch(line);
      expect(result.last, name).toMatch(/^DBLIMIT_NOT_DONE: /);
      expect(result.log.filter(entry => entry.startsWith('stop ')), name).toEqual([]);
      expect(marked(w), name).toBe(false);
      expect(live(w), name).not.toBe('500');
    }
  });

  it('refuses outside a detached run, where a lost ssh window would leave the site down halfway', () => {
    const w = world();
    const result = run(w, { attached: true });
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^DBLIMIT_NOT_DONE: this step runs only as a detached run .* \(nothing changed; the site is up\)$/);
    expect(result.log).toEqual([]);
  });

  it('a stop with the site down says so, and a second run only brings everything back up', () => {
    const w = world();
    flag(w, 'no-start-debateai-preview-hatchet');
    const first = run(w);
    expect(first.status).toBe(1);
    expect(first.last).toBe('DBLIMIT_NOT_DONE: Hatchet did not start; the site is DOWN or partly up: run DBLIMIT again as a detached run (it only brings everything back up), then ask');
    expect(marked(w)).toBe(true);
    expect(live(w)).toBe('500');
    expect(down(w)).toEqual(expect.arrayContaining(['api', 'web', 'runner', 'debateai-preview-hatchet']));
    rmSync(join(w, 'flags', 'no-start-debateai-preview-hatchet'));
    const before = config(w);
    const second = run(w);
    expect(second.status, second.printed.join('\n') + second.err).toBe(0);
    expect(second.last).toBe('DBLIMIT_DONE');
    expect(second.printed[0]).toMatch(/^an unfinished DBLIMIT run \(.*\): bringing everything back up, nothing else$/);
    expect(second.log).toEqual(['start debateai-preview-hatchet', 'start debateai-preview-hatchet-gateway.service', 'apistart', 'webup', 'start runner']);
    expect(config(w)).toBe(before);
    expect(down(w)).toEqual([]);
    expect(marked(w)).toBe(false);
  });

  it('a Hatchet container that is not the one before the stop keeps the gateway stopped', () => {
    const fresh = world();
    writeFileSync(join(fresh, 'bin', 'docker'), ['#!/bin/bash', `WORLD='${fresh}'`,
      'case "$1" in ps) [ "$(cat "$WORLD/units/debateai-preview-hatchet")" = active ] || exit 0; if grep -q "^stop .*hatchet" "$WORLD/log"; then echo cid-two; else echo cid-one; fi;; inspect) echo 10.9.8.7;; esac; exit 0', ''].join('\n'));
    const changed = run(fresh);
    expect(changed.status).toBe(1);
    expect(changed.last).toMatch(/^DBLIMIT_NOT_DONE: the Hatchet container or its address is not the one before the stop; the gateway is NOT started; the site is DOWN or partly up: /);
    expect(unit(fresh, 'debateai-preview-hatchet-gateway')).toBe('inactive');
    expect(changed.log).not.toContain('apistart');
  });

  it('a witness that does not say PASS keeps the gateway stopped, and its output (which may name an address) stays unprinted', () => {
    const w = world();
    flag(w, 'witness-fails');
    const result = run(w);
    expect(result.status).toBe(1);
    expect(result.last).toBe('DBLIMIT_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started; the site is DOWN or partly up: run DBLIMIT again as a detached run (it only brings everything back up), then ask');
    expect(unit(w, 'debateai-preview-hatchet-gateway')).toBe('inactive');
    expect(result.log).not.toContain('apistart');
    expect(result.printed.join('\n') + result.err).not.toContain('10.9.8.7');
    expect(marked(w)).toBe(true);
  });

  it('a debate admitted during the stop brings the site back at once, with the limit unchanged', () => {
    const w = world();
    flag(w, 'admit-during-stop');
    const result = run(w);
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^DBLIMIT_NOT_DONE: a debate was admitted during the stop; the site is up again and max_connections is still 320: pick a quieter time/);
    expect(result.log).toEqual(['start debateai-preview-backup.service', 'stop web api', 'apistart', 'webup']);
    expect(config(w)).toBe(CONFIG);
    expect(down(w)).toEqual([]);
    expect(marked(w)).toBe(false);
  });

  it('a unit that ran before and does not run after is named, and the step does not say DONE', () => {
    const w = world();
    // The capture service stops with PostgreSQL here and nothing starts it again.
    const systemctl = readFileSync(join(w, 'bin', 'systemctl'), 'utf8').replace(
      '  stop) echo "stop $*" >> "$WORLD/log"; for u in "$@"; do echo inactive > "$WORLD/units/${u%.service}"; done;;',
      '  stop) echo "stop $*" >> "$WORLD/log"; for u in "$@"; do echo inactive > "$WORLD/units/${u%.service}"; [ "${u%.service}" != debateai-preview-postgresql ] || echo inactive > "$WORLD/units/debateai-preview-capture"; done;;');
    writeFileSync(join(w, 'bin', 'systemctl'), systemctl);
    const result = run(w);
    expect(result.status).toBe(1);
    expect(result.last).toBe('DBLIMIT_NOT_DONE: the site is up on rX-key (max_connections 500), but these ran before the stop and do not run now: debateai-preview-capture : ask');
    expect(live(w)).toBe('500');
  });
});
