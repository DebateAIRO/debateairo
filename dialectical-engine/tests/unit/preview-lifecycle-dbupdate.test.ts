// The database's program and its updates, in the lifecycle guide (deploy/preview-lifecycle/v1/README.md): DBHOLD (the
// daily automatic upgrade leaves the database's program alone), DBUPDATE_LOOK (read-only) and DBUPDATE (puts a held
// update in place and restarts the database and the site in order, or only brings back what a restart by hand left
// down). Steps that stop the live database cannot be tried on it first, so each block runs here whole, in bash, against
// stand-ins: a names file, systemctl, docker, journalctl, apt and dpkg, psql through runuser and /proc's link to the
// running program are small scripts that keep their state in a throwaway folder; the database's program changes only
// when its stand-in "starts", as the real one's does. The blocks run unchanged but for the absolute paths the stand-ins
// replace. Lines DBUPDATE shares with DBLIMIT, RESTART_GO, RESTART_UP and the health watch are kept equal to their source.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../..');
const lifecycle = readFileSync(resolve(ROOT, 'deploy/preview-lifecycle/v1/README.md'), 'utf8');
const APT_FILE = readFileSync(resolve(ROOT, 'deploy/preview-lifecycle/v1/apt/51debateai-hold-database'), 'utf8');
const watch = await import('../../deploy/' + 'preview-lifecycle/v1/health-watch.mjs');
const HEADING = "## The database's program and its updates (DBHOLD, DBUPDATE_LOOK, DBUPDATE)";
const NAMES_LINE = '. /root/preview-archive/main-site/names.sh';
const WITNESS = '/usr/local/bin/node /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs check';

/** The text from a `## ` heading to the next one. */
function sectionOf(heading: string): string {
  const at = lifecycle.indexOf(`\n${heading}\n`);
  if (at < 0) throw new Error(`missing heading: ${heading}`);
  const end = lifecycle.indexOf('\n## ', at + heading.length + 2);
  return lifecycle.slice(at, end);
}
/** The one ```sh block of a section with a line `# <step>: …`. */
function block(text: string, step: string): string[] {
  const found = [...text.matchAll(/```sh\n([\s\S]*?)```/g)].map(match => match[1]!.replace(/\n$/, '').split('\n')).filter(lines => lines.some(line => line.startsWith(`# ${step}: `)));
  if (found.length !== 1) throw new Error(`${found.length} blocks name ${step}`);
  return found[0]!;
}
const section = sectionOf(HEADING);
const HOLD = block(section, 'DBHOLD');
const LOOK = block(section, 'DBUPDATE_LOOK');
const GO = block(section, 'DBUPDATE');
const DBLIMIT = block(sectionOf("## The database's connection limit (DBLIMIT_LOOK, DBLIMIT)"), 'DBLIMIT');
const restart = sectionOf('## Restarting the server (RESTART_LOOK, RESTART_GO, RESTART_UP)');
const RESTART_GO = block(restart, 'RESTART_GO');
const RESTART_UP = block(restart, 'RESTART_UP');
const hasJq = spawnSync('jq', ['--version']).status === 0;

/** The one line of a block that starts with `start` (leading spaces ignored). */
function lineOf(lines: readonly string[], start: string): string {
  const found = lines.filter(line => line.trimStart().startsWith(start));
  if (found.length !== 1) throw new Error(`${found.length} lines start with ${start}`);
  return found[0]!.trim();
}
/** A function's lines: `name() {`, then its indented lines, then its lone `}` when it has one. */
function fn(lines: readonly string[], name: string): string[] {
  const at = lines.findIndex(line => line.startsWith(`${name}() {`));
  if (at < 0) throw new Error(`no function ${name}`);
  const out = [lines[at]!];
  for (const line of lines.slice(at + 1)) {
    if (line === '}') { out.push(line); break; }
    if (!line.startsWith('  ')) break;
    out.push(line);
  }
  return out;
}

describe('the section and its three steps, as text', () => {
  it('each block parses, names itself, and stops only with its own NOT_DONE line, each followed by exit 1', () => {
    for (const [step, lines] of [['DBHOLD', HOLD], ['DBUPDATE_LOOK', LOOK], ['DBUPDATE', GO]] as const) {
      expect(lines[0], step).toBe('set -euo pipefail');
      expect(lines.find(line => line.startsWith('# ')), step).toMatch(new RegExp(`^# ${step}: \\S`));
      if (step === 'DBUPDATE_LOOK') expect(lines.at(-1)).toBe('echo DBUPDATE_LOOK_DONE');
      else expect(lines.slice(-2), step).toEqual([`echo ${step}_DONE`, 'exit 0']);
      expect(spawnSync('bash', ['-n'], { input: lines.join('\n') }).status, step).toBe(0);
      for (const [index, line] of lines.entries()) {
        for (const match of line.matchAll(/([A-Z][A-Z0-9_]*)_NOT_DONE/g)) expect(match[1], `${step}: ${line}`).toBe(step);
        if (line.includes('_NOT_DONE')) expect(`${line}\n${lines[index + 1] ?? ''}`, `${step}: ${line}`).toMatch(/exit 1/);
        // Under pipefail a `grep -q` at the end of a pipeline can fail on SIGPIPE although the line is there.
        expect(line, `${step}: ${line}`).not.toMatch(/\|\s*grep -[a-zA-Z]*q/);
      }
    }
    expect(LOOK[1]).toBe(NAMES_LINE);
    expect(GO[1]).toBe(NAMES_LINE);
    expect(HOLD).not.toContain(NAMES_LINE);
  });

  it('DBHOLD writes exactly the reviewed apt file, which holds the program and its extensions only', () => {
    const start = HOLD.indexOf("hold() { cat <<'EOF'");
    const end = HOLD.indexOf('EOF', start + 1);
    expect(`${HOLD.slice(start + 1, end).join('\n')}\n`).toBe(APT_FILE);
    expect(lineOf(HOLD, 'F=')).toBe('F=/etc/apt/apt.conf.d/51debateai-hold-database');
    const entries = [...APT_FILE.matchAll(/^ {4}"([^"]+)";$/gm)].map(match => match[1]);
    expect(entries).toEqual(['postgresql-18$', 'postgresql-18-']);
    expect(lineOf(HOLD, 'HOLD=')).toBe(`HOLD='${entries.join(' ')}'`);
    // Each entry is a regular expression from the start of a name: the program and its extensions, never the client tools or libpq.
    const held = (name: string) => entries.some(entry => new RegExp(`^(?:${entry})`).test(name));
    for (const name of ['postgresql-18', 'postgresql-18-pgvector', 'postgresql-18-jit']) expect(held(name), name).toBe(true);
    for (const name of ['postgresql-client-18', 'libpq5', 'postgresql-common', 'postgresql-client-common', 'postgresql-17', 'postgresql-180']) expect(held(name), name).toBe(false);
    // Only unattended-upgrades reads the list; nothing here holds a package for an install by hand.
    expect(APT_FILE).toMatch(/^Unattended-Upgrade::Package-Blacklist \{$/m);
    expect(lifecycle).not.toMatch(/apt-mark hold [a-z]/);
  });

  it('the look changes nothing: no stop, start, install, write or edit', () => {
    // The one command it names, in the line that says what DBUPDATE would do, is printed for a person, never run.
    const named = 'echo "DBUPDATE would stop at once: the database refuses new connections; first systemctl restart debateai-preview-postgresql, then DBUPDATE"';
    expect(LOOK.join('\n').split(named)).toHaveLength(2);
    const text = LOOK.join('\n').replace(named, 'echo ""').replace(/2>\/dev\/null/g, '');
    expect(text).not.toMatch(/systemctl (start|stop|restart|reload|kill|reset-failed)|apt-get|dpkg -i|sed -i|\binstall -|\bcp\b|\bmv\b|\brm\b|\btee\b|unattended-upgrade/);
    expect(text).not.toMatch(/(^|[^-=<|])>(?!=)/m);
  });

  it('the guide says which packages wait and why, what Ubuntu\'s standard cluster does, and how an update by hand stays possible', () => {
    const text = section.replace(/\s+/g, ' ');
    for (const row of ['| `postgresql-18` | yes |', '| `postgresql-18-<name>` | yes (the pattern `postgresql-18-`) |', '| `postgresql-client-18` | no |', '| `libpq5` | no |', '| `postgresql-common`, `postgresql-client-common` | no |'])
      expect(text).toContain(row);
    expect(text).toContain('**Ubuntu\'s standard cluster.**');
    expect(text).toContain('`apt-mark hold` would also stop the install by hand that DBUPDATE makes');
    expect(text).toContain('**The way back**');
    expect(text).toContain('### When the database already refuses new connections');
    expect(text).toContain('systemctl restart debateai-preview-postgresql');
    expect(text).toContain('### Later: the three services coming back by themselves (not built yet)');
    // The gateway's refusal stays: no guide step repairs a changed address, and the later repair would not either.
    expect(text).toContain('when Hatchet\'s address is not in the allow list, the witness does not pass and nothing starts (no guide step repairs that, and this would not either)');
    expect(sectionOf('## Unit tests (this repository)')).toContain('tests/unit/preview-lifecycle-dbupdate.test.ts');
  });
});

describe('DBUPDATE\'s lines are their sources\' lines', () => {
  const same = (lines: readonly string[]) => lines.map(line => line.trim());

  it('the helpers DBLIMIT has: gates, timers, the database\'s wait and the units not back', () => {
    for (const name of ['gline', 'nextin', 'pgwait', 'notback']) expect(same(fn(GO, name)), name).toEqual(same(fn(DBLIMIT, name)));
  });

  it('the bring-up is DBLIMIT\'s from the ledger on, witness lines included, with a quiet allow-list check and the gateway\'s failed state reset', () => {
    const from = (lines: readonly string[]) => same(fn(lines, 'bringup')).slice(same(fn(lines, 'bringup')).findIndex(line => line.startsWith('[ "$(psqlq "SELECT count(*)||\'|\'||max(name) FROM public.debateai_schema_migration")"')));
    const ours = from(GO), theirs = from(DBLIMIT);
    const OURS_ONLY = [/^grep -qF -e " \$IP\/32 " -e " \$IP " <<<" \$ALLOW " \|\|/, /^systemctl reset-failed debateai-preview-hatchet-gateway\.service/];
    const THEIRS_ONLY = [/^echo " \$ALLOW " \| grep -qF/];
    expect(ours.filter(line => !OURS_ONLY.some(rule => rule.test(line)))).toEqual(theirs.filter(line => !THEIRS_ONLY.some(rule => rule.test(line))));
    expect(ours.filter(line => OURS_ONLY.some(rule => rule.test(line)))).toHaveLength(2);
    expect(theirs.filter(line => THEIRS_ONLY.some(rule => rule.test(line)))).toHaveLength(1);
    // Both run the witness as RESTART_UP runs it, with the same two lines, and never print its output (it may name an address).
    for (const [name, lines] of [['DBUPDATE', GO], ['DBLIMIT', DBLIMIT]] as const) {
      expect(lineOf(lines, "W=''; WX=0; W=$("), name).toBe(lineOf(RESTART_UP, "W=''; WX=0; W=$("));
      expect(lines.join('\n'), name).not.toMatch(/echo "\$W"|cut -c1-400/);
      expect(lineOf(lines, 'if [ "$WX" = 0 ]'), name).toContain('(its output stays unprinted: it may name an address)');
    }
    expect(lineOf(DBLIMIT, 'if [ "$WX" = 0 ]')).toBe(lineOf(GO, 'if [ "$WX" = 0 ]'));
    expect(RESTART_UP.join('\n')).toContain('grep -qF -e " $IP/32 " -e " $IP " <<<" $ALLOW "');
  });

  it('the guards, the fresh dump, the record of units and the stops are DBLIMIT\'s (and RESTART_GO\'s debate guards)', () => {
    const shared = [
      '[ "$(psqlq "SELECT count(*) FROM core.work_item WHERE state IN (\'READY\', \'CLAIMED\')" || echo unread)" = 0 ] || nogo',
      '[ "$(psqlq "SELECT count(*) FROM core.run_waiting_v" || echo unread)" = 0 ] || nogo',
      'gatesok || nogo', '[ "$(gline | awk \'$4 != "0"\' | grep -c . || true)" = 0 ] || nogo', 'BKM=$(nextin debateai-preview-backup.timer)',
      'for T in $(systemctl list-units --all --no-legend --plain --type=timer \'debateai-preview-runner-retire*\'', '[ "$(df --output=avail -BG / | tail -n 1 | tr -dc 0-9)" -ge 5 ] || nogo',
      'T1=$(date +%s); sleep 1', 'systemctl start debateai-preview-backup.service || nogo', 'BO=$(journalctl -u debateai-preview-backup', '[ -n "$BO" ] || nogo', 'echo "a fresh dump before the stop:',
      '{ systemctl list-units --type=service,timer,socket,target --state=active', 'systemctl stop "$WEB" "$API" || down', 'for U in "$WEB" "$API"; do case', 'systemctl stop "$RUN" || down',
      'case "$(systemctl is-active "$RUN" || true)" in inactive|failed) ;; *) down', 'for i in $(seq 1 30); do [ "$(gline', '[ "$(psqlq "SELECT count(*) FROM pg_stat_activity',
      'systemctl stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql || down', '! pgrep -f', 'for U in debateai-preview-team-unlock.service debateai-preview-backup.service',
      '[ ! -e /etc/debateai-v3-preview/lifecycle/maintenance-pending ] || nogo', 'MA=$(lc release-check.mjs maintenance 2>&1)', 'CID0=$(docker ps', 'IP0=$(docker inspect', '[ -n "$CID0" ] && [ -n "$IP0" ] || nogo',
      '[ -x "$READY" ] && [ -r /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs ] || nogo'
    ];
    for (const start of shared) expect(lineOf(GO, start), start).toBe(lineOf(DBLIMIT, start));
    for (const start of shared.slice(0, 2)) expect(lineOf(GO, start), start).toBe(lineOf(RESTART_GO, start));
    // DBLIMIT's "every unit runs" guard, naming DBUPDATE's own look.
    expect(lineOf(GO, 'for U in "$API" "$WEB" "$RUN" caddy')).toBe(lineOf(DBLIMIT, 'for U in "$API" "$WEB" "$RUN" caddy').replace('DBLIMIT_LOOK first', 'DBUPDATE_LOOK first'));
  });

  it('the time-limited database question and the cluster list are the same in the look and the step', () => {
    for (const start of ['psqlq() { timeout 60 ', 'clusters() {']) expect(lineOf(LOOK, start), start).toBe(lineOf(GO, start));
    // The step's own database question has a time limit; the names file's psql line is the same but for it.
    expect(lineOf(GO, 'psqlq() { timeout 60 ')).toBe('psqlq() { timeout 60 runuser -u postgres -- /usr/bin/env -i PATH=/usr/bin:/bin PGCONNECT_TIMEOUT=10 /usr/lib/postgresql/18/bin/psql -h /run/debateai-v3-preview/postgresql -p 5434 -d debateai -XAt -c "$1"; }');
    // A read that gets no answer ends the step with its own NOT_DONE line, never silently under set -e.
    expect(lineOf(GO, 'psqlq "SELECT count(*)||\'|\'||max(name) FROM public.debateai_schema_migration" > "$RD/ledger"')).toMatch(/\|\| nogo "the database's list of steps is unread/);
    // The proof uses the look's own program and connection helpers, and comes before anything that needs the database.
    const bring = fn(GO, 'bringup').map(line => line.trim());
    expect(bring.slice(1, 4)).toEqual(['if [ "$(systemctl is-active debateai-preview-postgresql || true)" != active ]; then systemctl start debateai-preview-postgresql || dbstop "the database\'s unit did not start"; fi', 'pgwait || dbstop "the database does not answer on its socket"', 'dbproof']);
    for (const helper of ['pgexe', 'newconn', 'pgran', 'pgdisk']) expect(fn(GO, 'dbproof').join('\n'), helper).toContain(`$(${helper})`);
  });

  it('the new connection is the health watch\'s database check, the same SQL in the look and in the step', () => {
    const newconn = lineOf(GO, 'newconn() {');
    expect(lineOf(LOOK, 'newconn() {')).toBe(newconn);
    const sql = [...newconn.matchAll(/ -c (?:"([^"]*)"|'([^']*)')/g)].map(match => match[1] ?? match[2]);
    expect(sql).toEqual([...watch.NEW_CONNECTION_SQL.slice(0, 3), 'SELECT \'yes\'']);
    for (const name of ['pgexe', 'pgran', 'pgdisk', 'held', 'waiting', 'gline']) expect(lineOf(LOOK, `${name}() {`), name).toBe(lineOf(GO, `${name}() {`));
    // DBHOLD reads the held packages and their versions with the same lines.
    expect(HOLD.join('\n')).toContain("dpkg-query -W -f='${db:Status-Abbrev}|${Package}\\n' 'postgresql-18' 'postgresql-18-*' 2>/dev/null | awk -F'|' '$1 ~ /^ii/ { print $2 }' | LC_ALL=C sort -u || true");
  });

  it('prints no address: Hatchet\'s address goes only into the root-only record and quiet comparisons, and apt\'s output stays in the record', () => {
    for (const line of [...GO, ...LOOK, ...HOLD].filter(text => /\$\{?(IP0?|ALLOW)\b/.test(text))) expect(line, line).not.toMatch(/echo "[^"]*\$\{?(IP0?|ALLOW)\b/);
    expect(lineOf(GO, 'AX=0; DEBIAN_FRONTEND=noninteractive')).toMatch(/> "\$RD\/apt\.log" 2>&1 \|\| AX=\$\?$/);
  });
});

const worlds: string[] = [];
afterEach(() => { for (const world of worlds.splice(0)) rmSync(world, { recursive: true, force: true }); });

const UNITS = ['api', 'web', 'runner', 'caddy', 'debateai-preview-postgresql', 'debateai-preview-hatchet', 'debateai-preview-hatchet-gateway',
  'debateai-preview-provider-budget', 'debateai-preview-anthropic-budget', 'debateai-preview-perplexity-budget', 'debateai-preview-capture'];
const OLD = '18.6-0ubuntu0.26.04.1', NEW = '18.7-0ubuntu0.26.04.1';
const ADDRESS = '10.9.8.7';

/** A throwaway server: every stand-in reads and writes its state under `w`. The database runs OLD; NEW waits. */
function world(): string {
  const w = mkdtempSync(join(tmpdir(), 'dbupdate-'));
  worlds.push(w);
  for (const folder of ['bin', 'units', 'pg', 'main-site', 'flags', 'apt']) mkdirSync(join(w, folder));
  for (const unit of UNITS) writeFileSync(join(w, 'units', unit), 'active\n');
  writeFileSync(join(w, 'units', 'debateai-preview-backup.timer'), 'inactive\n');
  writeFileSync(join(w, 'pg', 'package'), `${OLD}\n`);
  writeFileSync(join(w, 'pg', 'candidate'), `${NEW}\n`);
  writeFileSync(join(w, 'pg', 'running'), '18.6\n');
  writeFileSync(join(w, 'pg', 'deleted'), '0\n');
  // The database's data folder, with the process file whose first line names the running database's main process.
  mkdirSync(join(w, 'pg', 'data'));
  writeFileSync(join(w, 'pg', 'data', 'postmaster.pid'), '4242\n/var/lib/postgresql/18/v3-preview\n');
  writeFileSync(join(w, 'work'), '0\n');
  writeFileSync(join(w, 'log'), '');
  writeFileSync(join(w, 'runner.env'), 'PREVIEW_PROVIDER_TEST_CONFIG_JSON={"perplexity_budget_socket":"/run/x.sock"}\n');
  const script = (name: string, lines: string[]) => { writeFileSync(join(w, 'bin', name), ['#!/bin/bash', `WORLD='${w}'`, ...lines, ''].join('\n')); chmodSync(join(w, 'bin', name), 0o755); };
  writeFileSync(join(w, 'names.sh'), [
    `WORLD='${w}'; M=$WORLD/main-site; API=api; WEB=web; RUN=runner; KEY=rX-key; RF=$WORLD/runner.env`,
    'GD=x; PD=x; GAN=x; PAN=x; GPX=x; PPX=x; GBR=x; PBR=x; GNG=x; PNG=x',
    'pgup() { [ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ]; }',
    'psqlq() { pgup || return 1; case "$1" in',
    '  "SHOW server_version") echo "$(cat "$WORLD/pg/running") (Ubuntu $(cat "$WORLD/pg/package"))";;',
    '  "SHOW data_directory") echo "$WORLD/pg/data";;',
    '  *work_item*) if [ -e "$WORLD/flags/admit-during-stop" ] && [ "$(cat "$WORLD/units/web")" != active ]; then echo 1; else cat "$WORLD/work"; fi;;',
    '  *debateai_schema_migration*) echo "251|0235_x.sql";;',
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
    '  reset-failed) echo "reset-failed $*" >> "$WORLD/log";;',
    '  start) echo "start $*" >> "$WORLD/log"; for u in "$@"; do u=${u%.service}',
    '      [ ! -e "$WORLD/flags/no-start-$u" ] || exit 1',
    '      if [ "$u" = debateai-preview-backup ]; then continue; fi',
    '      if [ "$u" = debateai-preview-postgresql ] && [ ! -e "$WORLD/flags/reports-old" ]; then v=$(cat "$WORLD/pg/package"); v=${v%-*}; echo "$v" > "$WORLD/pg/running"; echo 0 > "$WORLD/pg/deleted"; fi',
    '      echo active > "$WORLD/units/$u"; done;;',
    '  show) case "$*" in *IPAddressAllow*) echo "' + ADDRESS + '/32";; *MainPID*) if [ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ]; then echo 4242; else echo 0; fi;; *) echo "";; esac;;',
    '  list-units) case "$*" in *--failed*) cat "$WORLD/flags/failed" 2>/dev/null || true;; *ms-step*|*runner-retire*) ;; *) for f in "$WORLD"/units/*; do [ "$(cat "$f")" = active ] && echo "$(basename "$f") loaded active running"; done;; esac;;',
    'esac']);
  script('docker', ['case "$1" in ps) [ "$(cat "$WORLD/units/debateai-preview-hatchet")" = active ] && echo cid-one;; inspect) echo ' + ADDRESS + ';; esac; exit 0']);
  script('journalctl', ['case "$*" in *backup*) echo \'{"event":"PREVIEW_BACKUP_OK","file":"dump-1.sql"}\';; *"-u api"*) cat "$WORLD/flags/api-errors" 2>/dev/null || true;; *) echo \'{"event":"PREVIEW_RUNNER_STARTED"}\';; esac']);
  script('pg_isready', ['[ -e "$WORLD/flags/stray-answers" ] || [ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ]']);
  // Ubuntu's cluster tools: only 18 main, as on the server, unless a flag registers the site's database too.
  script('pg_lsclusters', ['echo "18  main 5432 online postgres /var/lib/postgresql/18/main /var/log/postgresql/postgresql-18-main.log"', '[ ! -e "$WORLD/flags/more-clusters" ] || echo "18  v3-preview 5434 online postgres /var/lib/postgresql/18/v3-preview /var/log/x.log"']);
  script('witness', ['if [ -e "$WORLD/flags/witness-fails" ]; then echo "route to ' + ADDRESS + ' refused"; exit 1; fi; echo "gateway route witness: PASS"']);
  // psql through runuser: the new connection runs its own language unless the program on disk no longer fits the running one.
  script('runuser', ['[ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ] || exit 2', 'if [ "$(cat "$WORLD/pg/deleted")" = 1 ] && [ -e "$WORLD/flags/stale-refuses" ]; then echo "FATAL: could not load library" >&2; exit 2; fi', 'echo yes']);
  script('readlink', ['[ "$1" = /proc/4242/exe ] || exit 1', 'if [ "$(cat "$WORLD/pg/deleted")" = 1 ]; then echo "/usr/lib/postgresql/18/bin/postgres (deleted)"; else echo /usr/lib/postgresql/18/bin/postgres; fi']);
  script('dpkg-query', ['case "$*" in *Package*) echo "ii |postgresql-18"; echo "dpkg-query: no packages found matching postgresql-18-*" >&2; exit 1;; *Status-Abbrev*) printf "%s ii " "$(cat "$WORLD/pg/package")";; *Version*) printf %s "$(cat "$WORLD/pg/package")";; esac']);
  script('apt-cache', ['[ "$1 $2" = "policy postgresql-18" ] || exit 1', 'echo "postgresql-18:"; echo "  Installed: $(cat "$WORLD/pg/package")"; echo "  Candidate: $(cat "$WORLD/pg/candidate")"; echo "  Version table:"']);
  // apt-get puts the candidate in place; a running database keeps its old program in memory, and its file is replaced.
  script('apt-get', ['echo "apt-get(${DEBIAN_FRONTEND:-} ${UCF_FORCE_CONFFOLD:-} ${NEEDRESTART_SUSPEND:-}) $*" >> "$WORLD/log"',
    'case "$*" in *--download-only*) [ ! -e "$WORLD/flags/download-fails" ] || { echo "E: Failed to fetch from ' + ADDRESS + '"; exit 100; }; echo "Get:1 postgresql-18"; exit 0;; esac',
    '[ ! -e "$WORLD/flags/apt-fails" ] || { echo "E: Sub-process /usr/bin/dpkg returned an error code (1)"; exit 100; }',
    // Fails after unpacking: the new files are in place, the package is half configured.
    'if [ -e "$WORLD/flags/apt-fails-after-unpack" ]; then cp "$WORLD/pg/candidate" "$WORLD/pg/package"; echo "The following packages have been unpacked but not yet configured: postgresql-18" > "$WORLD/flags/audit"; echo "E: dpkg was interrupted"; exit 100; fi',
    'cp "$WORLD/pg/candidate" "$WORLD/pg/package"',
    'if [ "$(cat "$WORLD/units/debateai-preview-postgresql")" = active ]; then echo 1 > "$WORLD/pg/deleted"; fi', 'echo "Setting up postgresql-18 ($(cat "$WORLD/pg/package")) ..."']);
  script('apt-config', ['[ "$1" = dump ] || exit 1', '[ -e "$WORLD/flags/apt-ignores" ] && exit 0', 'if [ -e "$WORLD/apt/51debateai-hold-database" ]; then sed -n \'s/^    "\\(.*\\)";$/Unattended-Upgrade::Package-Blacklist:: "\\1";/p\' "$WORLD/apt/51debateai-hold-database"; fi']);
  script('unattended-upgrade', ['echo "Allowed origins are: o=Ubuntu,a=resolute-security"',
    'if [ -e "$WORLD/apt/51debateai-hold-database" ] && [ ! -e "$WORLD/flags/uu-ignores" ]; then echo "Initial blacklist: postgresql-18\\$ postgresql-18-"; fi',
    'if [ -e "$WORLD/flags/uu-would-install" ]; then echo "Packages that will be upgraded: libpq5 postgresql-18 postgresql-client-18"; else echo "Packages that will be upgraded: libpq5 postgresql-client-18"; fi']);
  script('dpkg', ['[ "$1" = --audit ] || exit 1', 'cat "$WORLD/flags/audit" 2>/dev/null || true']);
  script('id', ['echo 0']);
  script('pgrep', ['exit 1']);
  script('df', ['echo Avail; echo " 58G"']);
  script('sleep', ['exit 0']);
  script('install', ['for last; do :; done; mkdir -p "$last"']);
  script('stat', ['echo "644 root:root"']);
  return w;
}

/** A block with the absolute paths the stand-ins replace, and (unless `attached`) as a detached run. */
function run(w: string, lines: readonly string[], options: { attached?: boolean } = {}) {
  const swap = (line: string): string => {
    if (line === NAMES_LINE) return `. '${w}/names.sh'`;
    if (line.startsWith('psqlq() { timeout 60 ')) return ':';
    if (line.startsWith('SELF=') && !options.attached) return 'SELF=ms-step-101010.service';
    return line
      .replace('READY=/usr/lib/postgresql/18/bin/pg_isready', `READY='${w}/bin/pg_isready'`)
      .replace(WITNESS, `'${w}/bin/witness' check`)
      .replace('[ -r /opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs ]', `[ -r '${w}/bin/witness' ]`)
      .replace('/etc/debateai-v3-preview/lifecycle/maintenance-pending', `${w}/flags/maintenance-pending`)
      .replace('F=/etc/apt/apt.conf.d/51debateai-hold-database', `F='${w}/apt/51debateai-hold-database'`)
      .replace('[ -x /usr/bin/unattended-upgrade ]', `[ -x '${w}/bin/unattended-upgrade' ]`);
  };
  writeFileSync(join(w, 'log'), '');
  const out = spawnSync('bash', ['-c', lines.map(swap).join('\n')], { encoding: 'utf8', env: { ...process.env, PATH: `${w}/bin:${process.env.PATH ?? ''}` } });
  const printed = out.stdout.trim().split('\n');
  return { status: out.status, printed, last: printed.at(-1)!, all: out.stdout + out.stderr, log: readFileSync(join(w, 'log'), 'utf8').trim().split('\n').filter(Boolean) };
}
const read = (w: string, path: string) => readFileSync(join(w, path), 'utf8').trim();
const down = (w: string) => UNITS.filter(name => read(w, `units/${name}`) !== 'active');
const flag = (w: string, name: string, text = '') => writeFileSync(join(w, 'flags', name), text);
const set = (w: string, path: string, text: string) => writeFileSync(join(w, path), `${text}\n`);
const marked = (w: string) => existsSync(join(w, 'main-site', 'dbupdate', 'unfinished'));
const DOWNLOAD = 'apt-get(noninteractive  ) -q -y -o DPkg::Lock::Timeout=120 install --only-upgrade --download-only postgresql-18';
const INSTALL = 'apt-get(noninteractive 1 1) -q -y --no-download -o DPkg::Lock::Timeout=120 -o Dpkg::Options::=--force-confold install --only-upgrade postgresql-18';
const STOPS = ['stop web api', 'stop runner', 'stop debateai-preview-hatchet-gateway debateai-preview-hatchet debateai-preview-postgresql'];
const STOPS_AND_INSTALL = ['start debateai-preview-backup.service', ...STOPS];
const PROVEN = (version: string) => `the database is proven: its unit's own process runs its program from disk, version ${version}, and a new connection runs its own language`;
const BACK_UP = ['start debateai-preview-postgresql', 'start debateai-preview-hatchet', 'reset-failed debateai-preview-hatchet-gateway.service', 'start debateai-preview-hatchet-gateway.service', 'apistart', 'webup', 'start runner'];

describe('DBHOLD, run whole against stand-ins', () => {
  it('writes the file, finds both entries in apt\'s reading and in the dry run, and names the held package', () => {
    const w = world();
    const result = run(w, HOLD);
    expect(result.status, result.all).toBe(0);
    expect(readFileSync(join(w, 'apt', '51debateai-hold-database'), 'utf8')).toBe(APT_FILE);
    expect(result.printed).toContain('the daily upgrade\'s list, as apt reads it: postgresql-18$ postgresql-18- ');
    expect(result.printed).toContain(`postgresql-18: installed ${OLD}; ${NEW} waits, and the daily upgrade holds it`);
    expect(result.printed).toContain('packages the dry run would install now: 2');
    expect(result.printed.at(-2)).toBe("NOTE: the health watch does not run yet (HEALTHWATCH): until it does, nobody is told when a newer version of the database's program waits; DBUPDATE_LOOK shows it by hand");
    expect(result.last).toBe('DBHOLD_DONE');
    // Run again: the file is there with the same text, and it only checks.
    expect(run(w, HOLD).printed[0]).toMatch(/^the setting is there already, as in this guide: /);
  });

  it('refuses another file of that name, a list apt does not read, a dry run that does not name it, or one that would install the program', () => {
    const cases: [string, (w: string) => void, RegExp][] = [
      ['another text', w => writeFileSync(join(w, 'apt', '51debateai-hold-database'), '// something else\n'), /is there with another text: ask; nothing changed$/],
      ['apt does not read it', w => flag(w, 'apt-ignores'), /apt does not read postgresql-18\$ in the daily upgrade's list/],
      ['the dry run does not name it', w => flag(w, 'uu-ignores'), /the dry run's 'Initial blacklist' line does not name postgresql-18\$/],
      ['the dry run would install it', w => flag(w, 'uu-would-install'), /the dry run would install postgresql-18 \(.* to .*\): the hold does not work/]
    ];
    for (const [name, spoil, line] of cases) {
      const w = world();
      spoil(w);
      const result = run(w, HOLD);
      expect(result.status, name).toBe(1);
      expect(result.last, name).toMatch(line);
      expect(result.last, name).toMatch(/^DBHOLD_NOT_DONE: /);
    }
  });
});

describe.skipIf(!hasJq)('DBUPDATE, run whole against stand-ins', () => {
  it('an update waits: everything stops in order, the package is put in place while the database is stopped, and everything comes back', () => {
    const w = world();
    const result = run(w, GO);
    expect(result.status, result.all).toBe(0);
    expect(result.last).toBe('DBUPDATE_DONE');
    // The download comes before any stop; the install, with nothing fetched, needrestart told to do nothing and every config
    // file kept, while the database is stopped; the database is proven before anything that needs it starts.
    expect(result.log).toEqual(['start debateai-preview-backup.service', DOWNLOAD, ...STOPS, INSTALL, ...BACK_UP]);
    expect(read(w, 'pg/running')).toBe('18.7');
    expect(read(w, 'pg/deleted')).toBe('0');
    expect(down(w)).toEqual([]);
    expect(marked(w)).toBe(false);
    expect(result.printed).toContain('the gateway witness: PASS');
    expect(result.printed).toContain('fetched, not yet put in place: postgresql-18 ');
    expect(result.printed.find(line => line.startsWith('put in place: '))).toMatch(/^put in place: postgresql-18 \(apt-get exit 0; lines of dpkg --audit: 0; dpkg reports postgresql-18 at 18\.7-0ubuntu0\.26\.04\.1 ii ; apt's output is in .*\/apt\.log\); still waiting: $/);
    const proven = result.printed.indexOf(PROVEN('18.7'));
    expect(proven).toBeGreaterThan(result.printed.findIndex(line => line.startsWith('put in place: ')));
    expect(proven).toBeLessThan(result.printed.indexOf('the gateway witness: PASS'));
    expect(result.printed.at(-2)).toBe('OK: the site is up on rX-key; the database runs version 18.7 from its program on disk and takes new connections; every unit that ran before runs; no unit failed; no update of its packages waits; the API answered no error since this step began');
    expect(result.printed.filter(line => /^DOWNTIME (START|END) /.test(line))).toHaveLength(2);
    // The record keeps apt's output and the state before; nothing printed carries an address.
    const record = join(w, 'main-site', 'dbupdate', readdirSync(join(w, 'main-site', 'dbupdate')).find(name => /^\d{8}T\d{6}Z$/.test(name))!);
    expect(readFileSync(join(record, 'apt.log'), 'utf8')).toContain('Setting up postgresql-18');
    expect(readFileSync(join(record, 'database-before'), 'utf8')).toBe(`mode update\nprogram /usr/lib/postgresql/18/bin/postgres\nreports 18.6\npackage 18.6\nwaiting postgresql-18 \n`);
    expect(result.all).not.toContain(ADDRESS);
    // A second run finds nothing to do and changes nothing.
    const again = run(w, GO);
    expect(again.last).toBe('DBUPDATE_NOT_DONE: there is nothing to do: the database runs its program from disk, no update of its packages waits, and every unit it needs runs (nothing changed)');
    expect(again.log).toEqual([]);
  });

  it('the program on disk is newer than the one running (an install by hand without a restart): a restart, no install', () => {
    const w = world();
    set(w, 'pg/package', NEW); set(w, 'pg/deleted', '1');
    const result = run(w, GO);
    expect(result.status, result.all).toBe(0);
    expect(result.log).toEqual([...STOPS_AND_INSTALL, ...BACK_UP]);
    expect(result.printed).toContain(PROVEN('18.7'));
    expect(result.printed[0]).toBe('the database runs /usr/lib/postgresql/18/bin/postgres (deleted), version 18.6; its package on disk: 18.7; an older copy than the one on disk: yes; held packages with an update waiting: none; not running now: none');
    expect(read(w, 'pg/running')).toBe('18.7');
  });

  it('after the database was restarted by hand: nothing stops, only what does not run starts, in the order that worked', () => {
    const w = world();
    // systemctl restart debateai-preview-postgresql: the database runs the new program; the gateway failed, the website and the runner stopped.
    set(w, 'pg/package', NEW); set(w, 'pg/candidate', NEW); set(w, 'pg/running', '18.7');
    set(w, 'units/debateai-preview-hatchet-gateway', 'failed'); set(w, 'units/web', 'inactive'); set(w, 'units/runner', 'inactive');
    const result = run(w, GO);
    expect(result.status, result.all).toBe(0);
    expect(result.log).toEqual(['reset-failed debateai-preview-hatchet-gateway.service', 'start debateai-preview-hatchet-gateway.service', 'webup', 'start runner']);
    // The same list DBUPDATE_LOOK shows, printed before anything starts; the database is proven first.
    expect(result.printed).toContain('nothing to put in place; DBUPDATE starts what does not run, in order: debateai-preview-hatchet-gateway web runner (a runner stopped on purpose is started too)');
    expect(result.printed.indexOf(PROVEN('18.7'))).toBeGreaterThan(result.printed.findIndex(line => line.startsWith('nothing to put in place; ')));
    expect(result.last).toBe('DBUPDATE_DONE');
    expect(down(w)).toEqual([]);
  });

  it('refuses at once, with the one command, while the database refuses new connections', () => {
    const w = world();
    set(w, 'pg/package', NEW); set(w, 'pg/deleted', '1'); flag(w, 'stale-refuses');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(result.last).toBe('DBUPDATE_NOT_DONE: the database refuses a new connection that runs its own language, so the site is down already: first systemctl restart debateai-preview-postgresql (it starts again on its program from disk), then DBUPDATE again, which brings the rest back in order (nothing changed)');
    expect(result.log).toEqual([]);
  });

  it('every guard refuses before anything stops', () => {
    const cases: [string, (w: string) => void, RegExp][] = [
      ['a debate at work', w => set(w, 'work', '1'), /a debate is queued or running: pick a quieter time \(nothing changed\)$/],
      ['a unit that does not run, for an update', w => set(w, 'units/caddy', 'inactive'), /caddy does not run now: DBUPDATE_LOOK first \(nothing changed\)$/],
      ['a restart under way', w => flag(w, 'maintenance-pending'), /the maintenance flag is there/],
      ['no Hatchet container', w => set(w, 'units/debateai-preview-hatchet', 'inactive'), /the Hatchet container or its address is unread/],
      ['the site\'s database registered with Ubuntu\'s cluster tools', w => flag(w, 'more-clusters'), /Ubuntu's cluster tools list 18 main;18 v3-preview; rather than only 18 main; if the site's database were registered there, the package's scripts would start it outside its own unit: ask \(nothing changed\)$/],
      ['a download that fails', w => flag(w, 'download-fails'), /the download of postgresql-18 failed \(apt-get exit 100; its output is in .*apt-download\.log\)\. When the package lists are older than the mirror: apt-get update, then DBUPDATE_LOOK and DBUPDATE again \(nothing changed\)$/]
    ];
    for (const [name, spoil, line] of cases) {
      const w = world();
      spoil(w);
      const result = run(w, GO);
      expect(result.status, name).toBe(1);
      expect(result.last, name).toMatch(line);
      expect(result.log.filter(entry => /^(stop|apt-get\(noninteractive 1|apistart|webup)/.test(entry) || /^start (?!debateai-preview-backup)/.test(entry)), name).toEqual([]);
      expect(result.all, name).not.toContain(ADDRESS);
      expect(marked(w), name).toBe(false);
      expect(read(w, 'pg/package'), name).toBe(OLD);
    }
  });

  it('refuses outside a detached run, where a lost ssh window would leave the site down halfway', () => {
    const w = world();
    const result = run(w, GO, { attached: true });
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^DBUPDATE_NOT_DONE: this step runs only as a detached run .* \(nothing changed\)$/);
    expect(result.log).toEqual([]);
  });

  it('an install that fails before unpacking: the database proves the program it had, the site comes back, and the last line says what is known', () => {
    const w = world();
    flag(w, 'apt-fails');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(down(w)).toEqual([]);
    expect(read(w, 'pg/running')).toBe('18.6');
    expect(result.printed).toContain(PROVEN('18.6'));
    expect(result.last).toMatch(/^DBUPDATE_NOT_DONE: the site is up on rX-key, but not all is as it should be; an update of these still waits: postgresql-18 ; the install did not end well: apt-get exit 100, 0 line\(s\) of dpkg --audit, dpkg reports postgresql-18 at 18\.6-0ubuntu0\.26\.04\.1 ii ; read .*\/apt\.log and dpkg --audit before anything else: ask$/);
    expect(result.last).not.toMatch(/runs on the program it had/);
    expect(result.all).not.toContain(ADDRESS);
  });

  it('an install that fails after unpacking: the database proves the new program, the site comes back, and the line names the package state to look at', () => {
    const w = world();
    flag(w, 'apt-fails-after-unpack');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(down(w)).toEqual([]);
    expect(read(w, 'pg/running')).toBe('18.7');
    expect(result.last).toMatch(/^DBUPDATE_NOT_DONE: the site is up on rX-key, but not all is as it should be; the install did not end well: apt-get exit 100, 1 line\(s\) of dpkg --audit, dpkg reports postgresql-18 at 18\.7-0ubuntu0\.26\.04\.1 ii ; read .*\/apt\.log and dpkg --audit before anything else: ask$/);
  });

  it('a database that is not proven after the install starts nothing that needs it, and the line says what is known', () => {
    const w = world();
    flag(w, 'apt-fails-after-unpack'); flag(w, 'reports-old');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^DBUPDATE_NOT_DONE: the database reports version 18\.6, its installed package 18\.7 \(the install did not end well: apt-get exit 100, 1 line\(s\) of dpkg --audit, dpkg reports postgresql-18 at 18\.7-0ubuntu0\.26\.04\.1 ii ; read .*\/apt\.log and dpkg --audit before anything else\); the database is not proven to work, so nothing that needs it was started and the site is DOWN or partly up: ask now, with journalctl -u debateai-preview-postgresql -n 40 -o cat$/);
    expect(result.log).toEqual(['start debateai-preview-backup.service', DOWNLOAD, ...STOPS, INSTALL, 'start debateai-preview-postgresql']);
    expect(down(w)).toEqual(expect.arrayContaining(['api', 'web', 'runner', 'debateai-preview-hatchet', 'debateai-preview-hatchet-gateway']));
    expect(marked(w)).toBe(true);
  });

  it('another copy of the database: one that answers while the unit is stopped, or a data folder run by another process, stops the step before anything else starts', () => {
    const answers = world();
    flag(answers, 'stray-answers');
    const first = run(answers, GO);
    expect(first.last).toBe('DBUPDATE_NOT_DONE: something answers on the database\'s socket while its unit is stopped: another copy of the database may run outside its unit; the database is not proven to work, so nothing that needs it was started and the site is DOWN or partly up: ask now, with journalctl -u debateai-preview-postgresql -n 40 -o cat');
    expect(first.log).toEqual(['start debateai-preview-backup.service', DOWNLOAD, ...STOPS, INSTALL]);
    const stray = world();
    set(stray, 'pg/package', NEW); set(stray, 'pg/deleted', '1');
    writeFileSync(join(stray, 'pg', 'data', 'postmaster.pid'), '9999\n');
    const second = run(stray, GO);
    expect(second.last).toMatch(/^DBUPDATE_NOT_DONE: the process that runs the database's data folder is not its unit's main process: another copy of the database may run outside its unit; the database is not proven to work, so nothing that needs it was started/);
    expect(second.log.at(-1)).toBe('start debateai-preview-postgresql');
  });

  it('a database that does not start on the new program leaves the site down and says so; a second run only brings everything back up', () => {
    const w = world();
    flag(w, 'no-start-debateai-preview-postgresql');
    const first = run(w, GO);
    expect(first.status).toBe(1);
    expect(first.last).toBe('DBUPDATE_NOT_DONE: the database\'s unit did not start on the program now on disk; the database is not proven to work, so nothing that needs it was started and the site is DOWN or partly up: ask now, with journalctl -u debateai-preview-postgresql -n 40 -o cat');
    expect(marked(w)).toBe(true);
    rmSync(join(w, 'flags', 'no-start-debateai-preview-postgresql'));
    const second = run(w, GO);
    expect(second.status, second.all).toBe(0);
    expect(second.printed[0]).toMatch(/^an unfinished DBUPDATE run \(.*\): bringing everything back up, nothing else$/);
    expect(second.log).toEqual(BACK_UP);
    expect(second.printed).toContain(PROVEN('18.7'));
    expect(second.last).toBe('DBUPDATE_DONE');
    expect(marked(w)).toBe(false);
  });

  it('a witness that does not say PASS keeps the gateway stopped, and its output stays unprinted', () => {
    const w = world();
    set(w, 'pg/package', NEW); set(w, 'pg/candidate', NEW); set(w, 'pg/running', '18.7');
    set(w, 'units/debateai-preview-hatchet-gateway', 'failed');
    flag(w, 'witness-fails');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(result.last).toBe('DBUPDATE_NOT_DONE: the gateway witness did not say PASS (its output stays unprinted: it may name an address); the gateway is NOT started; the site is DOWN or partly up: run DBUPDATE again as a detached run (it only brings everything back up), then ask');
    expect(read(w, 'units/debateai-preview-hatchet-gateway')).toBe('failed');
    expect(result.all).not.toContain(ADDRESS);
  });

  it('a debate admitted during the stop brings the site back at once, with nothing put in place', () => {
    const w = world();
    flag(w, 'admit-during-stop');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(result.last).toMatch(/^DBUPDATE_NOT_DONE: a debate was admitted during the stop; the site is up again and nothing was put in place: pick a quieter time/);
    expect(result.log).toEqual(['start debateai-preview-backup.service', DOWNLOAD, 'stop web api', 'apistart', 'webup']);
    expect(read(w, 'pg/package')).toBe(OLD);
    expect(marked(w)).toBe(false);
  });

  it('the end names what is not as it should be: a failed unit, or an API error since the step began', () => {
    const w = world();
    flag(w, 'failed', 'debateai-preview-capture.service loaded failed failed Capture\n');
    flag(w, 'api-errors', '{"event":"api.request.failed","requestId":"r1","diagnostic":"DEPENDENCY_SQL_58_SYSTEM"}\n');
    const result = run(w, GO);
    expect(result.status).toBe(1);
    expect(result.last).toBe('DBUPDATE_NOT_DONE: the site is up on rX-key, but not all is as it should be; failed units: debateai-preview-capture.service ; the API answered 1 errors (api.request.failed) since this step began: ask');
  });
});

describe.skipIf(!hasJq)('DBUPDATE_LOOK, run against the same stand-ins', () => {
  it('says what DBUPDATE would do in each case, and changes nothing', () => {
    const cases: [string, (w: string) => void, string][] = [
      ['an update waits', () => undefined, 'DBUPDATE would: put in place postgresql-18 and restart the database and the site in order (a few minutes down)'],
      ['a newer program on disk', w => { set(w, 'pg/package', NEW); set(w, 'pg/deleted', '1'); }, 'DBUPDATE would: put in place no package (the program on disk is newer already) and restart the database and the site in order (a few minutes down)'],
      ['units left down', w => { set(w, 'pg/package', NEW); set(w, 'pg/candidate', NEW); set(w, 'pg/running', '18.7'); set(w, 'units/runner', 'inactive'); }, 'DBUPDATE would: start what does not run, in order: runner (nothing put in place, no database restart; a runner stopped on purpose is started too)'],
      ['more clusters than 18 main', w => flag(w, 'more-clusters'), 'DBUPDATE would stop at once: Ubuntu\'s cluster tools list more than 18 main; ask'],
      ['nothing', w => { set(w, 'pg/package', NEW); set(w, 'pg/candidate', NEW); set(w, 'pg/running', '18.7'); }, 'DBUPDATE would: nothing; everything is as it should be'],
      ['the database refuses', w => { set(w, 'pg/package', NEW); set(w, 'pg/deleted', '1'); flag(w, 'stale-refuses'); }, 'DBUPDATE would stop at once: the database refuses new connections; first systemctl restart debateai-preview-postgresql, then DBUPDATE']
    ];
    for (const [name, setup, line] of cases) {
      const w = world();
      setup(w);
      const before = ['package', 'running', 'deleted'].map(file => read(w, `pg/${file}`));
      const result = run(w, LOOK);
      expect(result.status, `${name}: ${result.all}`).toBe(0);
      expect(result.printed.at(-2), name).toBe(line);
      expect(result.last).toBe('DBUPDATE_LOOK_DONE');
      expect(result.printed).toContain(`Ubuntu's own clusters (version, name, port, status; the site's database must not be among them): 18 main 5432 online;${name === 'more clusters than 18 main' ? '18 v3-preview 5434 online;' : ''}`);
      expect(result.log, name).toEqual([]);
      expect(['package', 'running', 'deleted'].map(file => read(w, `pg/${file}`)), name).toEqual(before);
    }
  });
});
