// debateai-preview-health-watch.service, started every 5 minutes by its .timer: root's read-only look at whether the
// site works, with one email to the owner when it does not and one when it works again. Linux, Node v26.8.2, as root,
// through `env -i` with PATH only.
//
// Plain words: when an update replaces the database's program on disk while the old program keeps running, every new
// connection to the database fails. The pages still load, but sign-in and most of the API answer an error, and no unit
// fails, so no other alert fires. This watch looks for that, and for what a database restart can leave behind:
//   database     a new connection to the site's database runs one line of its own language (PL/pgSQL), read-only;
//   program      the database's running program is the file on disk (/proc/<pid>/exe does not end in "(deleted)"), and
//                the version it reports is the installed package's;
//   connections  at most three quarters of the database's connections are in use (the connection budget's alert line);
//   units        every unit the lifecycle guide's RESTART_LOOK lists as "core", and the current release's runner, is
//                active, and no unit of the site is failed;
//   apierrors    the current release's API logged fewer than 3 "api.request.failed" lines in the last 5 minutes (a
//                healthy day has none);
//   planned      planned work has not been marked for more than 2 hours.
// A check is mailed only once it failed on two runs in a row, so a crash that heals itself within a few minutes never
// emails, as the preview alerts' own rule says. Then one "health-failed-…" email, and nothing more while it stays like
// that, unless another check fails too; once every check passes, one "health-recovered-…" email. What it announces is
// written down first (health-watch.json, root-only), then the email goes, so a failed email is not tried again on the next
// run (the gates' watchers do the same); the run then exits 1 and the unit's OnFailure= alert tries the mail path once more.
// When its own state cannot be written (a full disk), it mails nothing itself, and exits 1 once only: a mark under /run
// remembers that it said so, so the alert path mails "the watch is broken" once, not every 5 minutes.
// While planned work runs it counts nothing and mails nothing, for at most 2 hours: MT1's maintenance flag, the
// planned-work mark a person sets while a service is stopped on purpose, a detached step (ms-step-*), or the runner's one
// start after a restart.
// It also emails once for each newer set of versions of the packages DBHOLD holds that waits for DBUPDATE.
// It starts and stops nothing, writes only its own state file and its mark under /run, and prints no address, amount or
// key: the API's journal gives it counts and error codes only, the database's own error text is reduced to a fixed code,
// and a unit's instance name is shown only when it is a release label (an ssh instance can carry an address).
import { constants } from 'node:fs';
import { lstat, open, readlink, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strictJson, withPrivateBytes } from '../../preview-auth-dev/v1/custody.mjs';
import { HEALTH_CHECKS, parseNotice, runAlert } from './alert.mjs';
import { LAYOUT, RELEASE_LABEL, atomicWrite, ensureDirectory, logLine, runBounded, unitNameFor } from './common.mjs';
import { AFTER_RESTART, bootTargetLabel, readText } from './runner-after-restart.mjs';

/** The fixed things this watch reads, beside LAYOUT's. */
export const HEALTH = Object.freeze({
  stateName: 'health-watch.json',
  maintenanceFlag: AFTER_RESTART.maintenanceFlag,
  // The planned-work mark: a person sets it while a service is stopped on purpose (the guide's "The health watch"); only
  // this watch reads it.
  plannedMark: '/etc/debateai-v3-preview/lifecycle/planned-work',
  // In /run, which lives in memory: a full disk cannot keep it from being written, and a boot clears it.
  unwritableMark: '/run/debateai-preview-health-watch.unwritable',
  targetDropin: AFTER_RESTART.targetDropin,
  afterRestartUnit: AFTER_RESTART.unit,
  databaseUnit: 'debateai-preview-postgresql.service',
  // The package whose files are the database's program and the libraries it loads while it runs (DBHOLD holds it).
  databasePackage: 'postgresql-18',
  // Every installed package DBHOLD holds, read as DBHOLD and DBUPDATE read it (the same format and names).
  heldFormat: '${db:Status-Abbrev}|${Package}\\n',
  heldPatterns: Object.freeze(['postgresql-18', 'postgresql-18-*']),
  dpkgQuery: '/usr/bin/dpkg-query',
  aptCache: '/usr/bin/apt-cache',
  // RESTART_LOOK's "core" units: they run now and come back by themselves. The current release's API and website are
  // added by their label, and its runner too (RESTART_LOOK's "hand": started by hand, and then it runs).
  core: Object.freeze([
    'debateai-preview-postgresql.service', 'debateai-preview-hatchet.service', 'debateai-preview-hatchet-gateway.service',
    'debateai-preview-provider-budget.service', 'debateai-preview-anthropic-budget.service', 'debateai-preview-turnstile.service',
    'debateai-preview-egress.service', 'debateai-preview-backup.timer', 'debateai-preview-gate-halt-watch.timer',
    'debateai-preview-gate-addresses.timer', 'debateai-preview-anthropic-halt-watch.timer', 'debateai-preview-anthropic-addresses.timer',
    'caddy.service', 'docker.service', 'postfix.service', 'systemd-resolved.service'
  ]),
  // The units RESTART_GO records as the site's: none of them may be failed.
  failedPatterns: Object.freeze(['debateai-*', 'caddy*', 'docker*', 'containerd*', 'postfix*', 'opendkim*', 'opendmarc*', 'ssh*', 'systemd-resolved*'])
});

/** The thresholds, each with its reason. */
export const LIMITS = Object.freeze({
  apiWindowMs: 300_000, // the API's journal is read for the last 5 minutes, the timer's own period
  apiFailuresAt: 3, // a healthy day has no api.request.failed at all; one or two can be one person's broken click
  pendingFreshMs: 900_000, // a first sighting counts for the next run only if that run comes within 15 minutes
  // Planned work pauses the watch for at most 2 hours. The longest planned work in the guides fits inside it with room: a
  // planned restart (a boot of a few minutes, then RESTART_UP, up to about 20 minutes), DBLIMIT (about 6 minutes), the
  // runner's start after a restart (an hour at most, its unit's own limit). A mark older than that means the work stopped
  // half way, or the mark was forgotten.
  maxPauseMs: 7_200_000,
  // The connection budget's own alert line (docs/operations/2026-10-10-database-connection-budget.md, section 5): more
  // than three quarters of the limit in use, 375 of 500. One release's pools hold 132 at most, two side by side 327.
  connectionsShare: 0.75
});

/**
 * The longest each outside call of one run may take. At worst a run takes their sum, 175 s, well under the unit's
 * TimeoutStartSec of 300 s. `mails`: two emails at most, each bounded by alert.mjs's own 15 s sendmail limit.
 */
export const RUN_LIMITS_MS = Object.freeze({
  steps: 5000, afterRestart: 5000, newConnection: 30_000, mainPid: 5000, installed: 10_000, active: 10_000,
  failed: 10_000, journal: 30_000, held: 10_000, policy: 30_000, mails: 30_000
});

/**
 * The SQL of the database check: read-only, a 10-second limit, one line of PL/pgSQL, then the connections in use, the
 * limit and the version the database reports. It connects as the administrator, who keeps a few reserved connections: so
 * the count beside it says whether ordinary logins still have room.
 */
export const NEW_CONNECTION_SQL = Object.freeze([
  "SET statement_timeout = '10s'",
  'SET default_transaction_read_only = on',
  "DO LANGUAGE plpgsql 'BEGIN PERFORM 1; END'",
  "SELECT 'new connection ok ' || (SELECT count(*) FROM pg_stat_activity WHERE backend_type = 'client backend') || ' ' || current_setting('max_connections') || ' ' || current_setting('server_version')"
]);
const CHECK_ORDER = Object.keys(HEALTH_CHECKS);
const VERSION = /^[0-9]+(?:\.[0-9]+){0,3}$/;
const PACKAGE = /^[a-z0-9][a-z0-9.+-]{0,63}$/;
const PACKAGE_VERSION = /^[A-Za-z0-9.+~:-]{1,64}$/;
const UPDATE_KEY = /^[a-z0-9][a-z0-9.+-]{0,63}=[A-Za-z0-9.+~:-]{1,64}(?: [a-z0-9][a-z0-9.+-]{0,63}=[A-Za-z0-9.+~:-]{1,64}){0,31}$/;
const DIAGNOSTIC = /^[A-Z][A-Z0-9_]{0,63}$/;
const API_FAILED = '"event":"api.request.failed"';
const ordered = names => CHECK_ORDER.filter(name => names.includes(name));
const ok = result => result && !result.timedOut && !result.overflow && !result.error && result.code === 0;
const text = result => String(result?.stdout ?? '');
const parseJson = value => { try { return JSON.parse(value); } catch { return undefined; } };

/** A package version's upstream part: no epoch, no Debian revision ('1:18.7-0ubuntu1' -> '18.7'). */
export function upstreamVersion(version) {
  if (typeof version !== 'string' || !PACKAGE_VERSION.test(version)) return null;
  const noEpoch = version.replace(/^[0-9]+:/, '');
  const at = noEpoch.lastIndexOf('-');
  return at > 0 ? noEpoch.slice(0, at) : noEpoch;
}

/** The database check's psql output -> { ok, running, used, limit } ('new connection ok 41 500 18.7 (Ubuntu …)'). */
export function judgeNewConnection(result) {
  if (result?.timedOut) return { ok: false, why: 'NO_ANSWER_IN_TIME', running: null };
  if (!ok(result)) {
    const said = `${String(result?.stderr ?? '')}\n${text(result)}`;
    // The database's own error text can name paths and symbols: only a fixed code is kept.
    return { ok: false, running: null, why: /could not load library/i.test(said) ? 'LIBRARY_LOAD_FAILED' : /connection to server|could not connect|no such file or directory/i.test(said) ? 'CONNECTION_FAILED' : 'REFUSED' };
  }
  const match = /^new connection ok ([0-9]{1,6}) ([0-9]{1,6}) ([0-9][0-9.]*)(?:\s|$)/.exec(text(result).trim());
  return match && VERSION.test(match[3]) ? { ok: true, running: match[3], used: Number(match[1]), limit: Number(match[2]) } : { ok: false, why: 'UNEXPECTED_ANSWER', running: null };
}

/** The connections check: a fixed code and two numbers, never a name. */
export function judgeConnections({ used, limit, share = LIMITS.connectionsShare }) {
  return used <= limit * share ? { ok: true, connections: used, limit } : { ok: false, why: 'ABOVE_THREE_QUARTERS', connections: used, limit };
}

/** The program check: the running file is the one on disk, and the reported version is the installed package's. */
export function judgeProgram({ pid, exe, running, installed }) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return { ok: false, why: 'NOT_RUNNING' };
  if (typeof exe !== 'string') return { ok: false, why: 'PROGRAM_UNREAD' };
  if (exe.endsWith(' (deleted)')) return { ok: false, why: 'PROGRAM_REPLACED_ON_DISK', program: exe };
  const packaged = upstreamVersion(installed);
  if (running !== null && packaged !== null && running !== packaged) return { ok: false, why: 'VERSION_DIFFERS', running, installed: packaged };
  return { ok: true, program: exe, running, installed: packaged };
}

/**
 * A unit's name as the lines show it: an instance keeps its name only when it is a release label
 * ('debateai-preview-runner@<label>'), else it is blanked ('sshd@<instance>': an ssh instance can carry an address); and
 * no suffix after an instance, because the email's own filter would blank 'name@label.service' as if it were an address.
 */
export function shownUnit(unit) {
  const match = /^([^@]+)@(.*?)(?:\.(?:service|timer|socket|target|mount|path))?$/.exec(unit);
  if (match === null) return unit;
  return `${match[1]}@${RELEASE_LABEL.test(match[2]) ? match[2] : '<instance>'}`;
}

/** `systemctl is-active` of the core units (one state per line, in order) and the failed list -> the units check. */
export function judgeUnits({ units, states, failed }) {
  if (!Array.isArray(states) || states.length !== units.length) return { ok: false, why: 'UNITS_UNREAD' };
  const notActive = units.map((unit, index) => [unit, states[index]]).filter(([, state]) => state !== 'active').map(([unit, state]) => `${shownUnit(unit)}: ${state}`);
  return notActive.length === 0 && failed.length === 0 ? { ok: true, units: units.length } : { ok: false, notActive, failed: failed.map(shownUnit) };
}

/** The API's journal lines -> how many api.request.failed, and their error codes (content-free, at most five). */
export function judgeApiErrors(lines, { at = LIMITS.apiFailuresAt, capped = false } = {}) {
  const failures = lines.filter(line => line.includes(API_FAILED));
  const codes = [...new Set(failures.map(line => parseJson(line)?.diagnostic).filter(code => typeof code === 'string' && DIAGNOSTIC.test(code)))].slice(0, 5);
  return { ok: failures.length < at, failures: failures.length, ...(capped ? { atLeast: true } : {}), codes };
}

/** `dpkg-query -W -f='<heldFormat>' <patterns>` -> the installed packages' names ('ii |postgresql-18'). */
export function parseHeld(output) {
  return [...new Set(String(output).split('\n').map(line => /^ii[^|]*\|(\S+)$/.exec(line)?.[1]).filter(name => typeof name === 'string' && PACKAGE.test(name)))].sort();
}

/** `apt-cache policy <names…>` with LC_ALL=C -> name -> { installed, candidate } for each block it could read. */
export function parsePolicies(output) {
  const out = new Map();
  let name = null;
  for (const line of String(output).split('\n')) {
    const head = /^([a-z0-9][a-z0-9.+-]{0,63}):$/.exec(line);
    if (head) { name = head[1]; out.set(name, {}); continue; }
    const field = /^\s+(Installed|Candidate):\s*(\S+)\s*$/.exec(line);
    if (field && name !== null) out.get(name)[field[1].toLowerCase()] = field[2];
  }
  for (const [key, value] of out) {
    const fine = version => typeof version === 'string' && (PACKAGE_VERSION.test(version) || version === '(none)');
    if (!fine(value.installed) || !fine(value.candidate)) out.delete(key);
  }
  return out;
}

/** The held packages that wait: installed, with a candidate other than the installed version. */
export function waitingOf(held, policies) {
  return held.map(name => ({ name, ...policies.get(name) })).filter(entry => entry.installed !== undefined && entry.installed !== '(none)' && entry.candidate !== '(none)' && entry.candidate !== entry.installed);
}

const STATE_KEYS = ['announced', 'pausedSince', 'pending', 'pendingAt', 'updateAnnounced', 'version'];
const FRESH = Object.freeze({ version: 1, announced: [], pending: [], pendingAt: null, pausedSince: null, updateAnnounced: null });
/** A state file's value, or null when it is not exactly this watch's shape. */
export function stateOf(value) {
  const names = list => Array.isArray(list) && list.every(name => CHECK_ORDER.includes(name)) && new Set(list).size === list.length;
  const time = at => at === null || (Number.isSafeInteger(at) && at >= 0);
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== STATE_KEYS.join(',')) return null;
  if (value.version !== 1 || !names(value.announced) || !names(value.pending) || !time(value.pendingAt) || !time(value.pausedSince)) return null;
  if (value.updateAnnounced !== null && !(typeof value.updateAnnounced === 'string' && UPDATE_KEY.test(value.updateAnnounced))) return null;
  return { version: 1, announced: ordered(value.announced), pending: ordered(value.pending), pendingAt: value.pendingAt, pausedSince: value.pausedSince, updateAnnounced: value.updateAnnounced };
}

/**
 * The rule (pure). `failing`: the checks failing now. A check is confirmed when the run before, at most `pendingFreshMs`
 * ago, saw it failing too (a forced test failure is confirmed at once). A confirmed check not announced yet sends one
 * "failed" email naming every confirmed check that fails now; the announced list only grows until everything passes, and
 * then one "recovered" email names it and the list starts again. Returns { next, mail: { kind, checks } | null }.
 */
export function decide({ state, failing, now, pendingFreshMs = LIMITS.pendingFreshMs }) {
  const current = ordered(failing);
  if (current.length === 0) {
    const next = { ...state, announced: [], pending: [], pendingAt: null };
    return { next, mail: state.announced.length > 0 ? { kind: 'health-recovered', checks: state.announced } : null };
  }
  const fresh = state.pendingAt !== null && now - state.pendingAt >= 0 && now - state.pendingAt <= pendingFreshMs;
  const confirmed = current.filter(name => name === 'forced' || (fresh && state.pending.includes(name)));
  const announced = ordered([...state.announced, ...confirmed]);
  const next = { ...state, announced, pending: current, pendingAt: now };
  const fresher = confirmed.filter(name => !state.announced.includes(name));
  return { next, mail: fresher.length > 0 ? { kind: 'health-failed', checks: current.filter(name => announced.includes(name)) } : null };
}

/** The update rule (pure): one email for each new set of held packages that wait, each with its newer version. */
export function decideUpdate({ state, waiting }) {
  const key = waiting.map(entry => `${entry.name}=${entry.candidate}`).join(' ');
  if (key === '' || !UPDATE_KEY.test(key) || state.updateAnnounced === key) return { next: state, mail: false };
  return { next: { ...state, updateAnnounced: key }, mail: true };
}

function withDefaults(layout, config, deps) {
  return {
    run: deps.run ?? runBounded,
    now: deps.now ?? Date.now,
    log: deps.log ?? (event => logLine(process.stdout, event)),
    readText: deps.readText ?? readText,
    readLink: deps.readLink ?? (path => readlink(path)),
    // Only a mark that is there pauses the watch: a pause hides an outage, so it needs evidence.
    exists: deps.exists ?? (path => lstat(path).then(() => true, () => false)),
    readState: deps.readState ?? (() => readState(layout)),
    writeState: deps.writeState ?? (value => writeState(layout, value)),
    markUnwritable: deps.markUnwritable ?? (() => markOnce(config.unwritableMark)),
    clearUnwritable: deps.clearUnwritable ?? (() => unlink(config.unwritableMark).catch(error => { if (error?.code !== 'ENOENT') throw error; })),
    mail: deps.mail ?? ((name, lines) => {
      const notice = parseNotice(name);
      return runAlert({ unit: notice.unit, notice, layout, deps: { readJournal: async () => lines, log: deps.log } });
    })
  };
}

/** Creates the mark when it is not there yet: true when this call made it, false when it was there already. */
async function markOnce(path) {
  let handle;
  try { handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); } catch (error) { if (error?.code === 'EEXIST') return false; throw error; }
  await handle.close();
  return true;
}

const statePath = layout => join(layout.stateDir, HEALTH.stateName);
/** The state file, read as root reads every root file here (owner, mode 0600, one link, no symlink); null when there is none or it is not right. */
export async function readState(layout = LAYOUT) {
  const path = statePath(layout);
  if (!await lstat(path).then(() => true, () => false)) return { value: null, found: false };
  try {
    return { value: await withPrivateBytes(path, { root: layout.stateDir, uid: layout.ownerUid ?? 0, mode: 0o600, maxBytes: 8192 }, raw => stateOf(strictJson(raw))), found: true };
  } catch { return { value: null, found: true }; }
}
export async function writeState(layout, value) {
  const uid = layout.ownerUid ?? 0;
  await ensureDirectory(layout.stateDir, { mode: 0o700, uid });
  await atomicWrite(statePath(layout), Buffer.from(`${JSON.stringify(value)}\n`), { mode: 0o600, uid, gid: layout.ownerGid ?? 0 });
}

/**
 * Which planned work runs now: MT1's maintenance flag, the planned-work mark, a detached step, or the runner's start after a
 * restart. Null when none, and null too when it cannot be read: a pause hides an outage, so only what is seen pauses.
 */
async function plannedWork(io, layout, config) {
  if (await io.exists(config.maintenanceFlag)) return 'maintenance-flag';
  if (await io.exists(config.plannedMark)) return 'planned-work-mark';
  const steps = await io.run([layout.systemctl, 'list-units', 'ms-step-*', '--no-legend', '--plain', '--no-pager', '--state=active,activating,deactivating'], { env: {}, timeoutMs: RUN_LIMITS_MS.steps, maxOutputBytes: 65_536 });
  if (ok(steps) && text(steps).trim() !== '') return 'detached-step';
  const after = await io.run([layout.systemctl, 'is-active', config.afterRestartUnit], { env: {}, timeoutMs: RUN_LIMITS_MS.afterRestart, maxOutputBytes: 4096 });
  return ['active', 'activating', 'deactivating'].includes(text(after).trim()) ? 'runner-after-restart' : null;
}

class Unwritable extends Error { constructor() { super('STATE_UNWRITABLE'); this.code = 'STATE_UNWRITABLE'; } }

/** The whole run. Returns { outcome, failing, sent, exitCode }; every line it logs is kept too, and the emails carry them. */
export async function runHealthWatch({ layout = LAYOUT, config = HEALTH, limits = LIMITS, forced = false, deps = {} } = {}) {
  const io = withDefaults(layout, config, deps);
  const lines = [];
  const say = event => { lines.push(JSON.stringify(event)); io.log(event); };
  try {
    const now = io.now();
    const read = await io.readState();
    let state = read.value ?? { ...FRESH };
    if (read.found && read.value === null) say({ event: 'PREVIEW_HEALTH_WATCH_STATE_RESET', note: 'the state file was not this watch\'s shape: it starts again from nothing announced' });
    // Every run writes its state, so every run proves that it still can; a write that works again clears the mark.
    const keep = async value => {
      try { await io.writeState(value); } catch { throw new Unwritable(); }
      await io.clearUnwritable().catch(() => undefined);
    };

    // Planned work pauses the watch, for at most maxPauseMs from when this watch first saw it. A forced test by hand
    // never pauses, and leaves the pause's start as it was.
    const mark = forced ? null : await plannedWork(io, layout, config);
    const pausedSince = forced ? state.pausedSince : mark === null ? null : (state.pausedSince ?? now);
    state = { ...state, pausedSince };
    if (mark !== null && now - pausedSince <= limits.maxPauseMs) {
      say({ event: 'PREVIEW_HEALTH_WATCH_PAUSED', why: mark, markedMinutes: Math.floor((now - pausedSince) / 60_000), note: 'planned work runs: nothing is counted and nothing is mailed' });
      // A first sighting before the pause does not count after it.
      await keep({ ...state, pending: [], pendingAt: null });
      return { outcome: 'paused', failing: [], sent: [], exitCode: 0 };
    }

    const failing = [];
    const check = (name, result) => { say({ event: 'PREVIEW_HEALTH_WATCH_CHECK', check: name, ...result }); if (!result.ok) failing.push(name); };

    // database: a new connection runs one line of PL/pgSQL; connections: how many are in use, against the limit.
    const psql = [layout.runuser, '-u', 'postgres', '--', layout.env, '-i', 'PATH=/usr/bin:/bin', 'PGCONNECT_TIMEOUT=10', `${layout.pgBin}/psql`, `--host=${layout.pgSocketDir}`,
      `--port=${layout.pgPort}`, `--dbname=${layout.database}`, '-qXAt', '-v', 'ON_ERROR_STOP=1', ...NEW_CONNECTION_SQL.flatMap(sql => ['-c', sql])];
    const connection = judgeNewConnection(await io.run(psql, { env: {}, timeoutMs: RUN_LIMITS_MS.newConnection, maxOutputBytes: 65_536 }));
    check('database', connection.ok ? { ok: true, reports: connection.running } : { ok: false, why: connection.why });

    // program: the running file and its version against the installed package.
    const mainPid = await io.run([layout.systemctl, 'show', config.databaseUnit, '--property=MainPID', '--value', '--no-pager'], { env: {}, timeoutMs: RUN_LIMITS_MS.mainPid, maxOutputBytes: 4096 });
    const pid = ok(mainPid) && /^[0-9]{1,9}$/.test(text(mainPid).trim()) ? Number(text(mainPid).trim()) : null;
    const exe = pid !== null && pid > 0 ? await io.readLink(`/proc/${pid}/exe`).catch(() => null) : null;
    const installedResult = await io.run([config.dpkgQuery, '-W', '-f=${Version}', config.databasePackage], { env: {}, timeoutMs: RUN_LIMITS_MS.installed, maxOutputBytes: 4096 });
    const installed = ok(installedResult) ? text(installedResult).trim() : null;
    check('program', judgeProgram({ pid, exe, running: connection.running, installed }));
    // Without a connection there is nothing to count: the database line says what failed.
    if (connection.ok) check('connections', judgeConnections({ used: connection.used, limit: connection.limit, share: limits.connectionsShare }));

    // units: the core units, the current release's three (named by the boot target's drop-in), and nothing of the site failed.
    const label = bootTargetLabel(await io.readText(config.targetDropin, 65_536).catch(() => null));
    if (label === null) {
      check('units', { ok: false, why: 'BOOT_TARGET_NAMES_NO_RELEASE' });
      check('apierrors', { ok: false, why: 'BOOT_TARGET_NAMES_NO_RELEASE' });
    } else {
      const units = [...config.core, unitNameFor(layout, 'api', label), unitNameFor(layout, 'ui', label), unitNameFor(layout, 'runner', label)];
      const active = await io.run([layout.systemctl, 'is-active', '--no-pager', ...units], { env: {}, timeoutMs: RUN_LIMITS_MS.active, maxOutputBytes: 65_536 });
      const failedList = await io.run([layout.systemctl, 'list-units', '--failed', '--no-legend', '--plain', '--no-pager', ...config.failedPatterns], { env: {}, timeoutMs: RUN_LIMITS_MS.failed, maxOutputBytes: 65_536 });
      const states = active && !active.timedOut && !active.error && !active.overflow ? text(active).split('\n').filter(Boolean) : null;
      const failed = ok(failedList) ? text(failedList).split('\n').map(line => line.trim().split(/\s+/)[0]).filter(Boolean) : null;
      check('units', failed === null ? { ok: false, why: 'FAILED_LIST_UNREAD' } : judgeUnits({ units, states, failed }));

      // apierrors: the current release's API, the last 5 minutes.
      const since = Math.floor((now - limits.apiWindowMs) / 1000);
      const journal = await io.run([layout.journalctl, '-u', unitNameFor(layout, 'api', label), `--since=@${since}`, '-o', 'cat', '-q', '--no-pager'], { env: {}, timeoutMs: RUN_LIMITS_MS.journal, maxOutputBytes: 4 * 1024 * 1024 });
      const readable = journal && !journal.timedOut && !journal.error && (journal.code === 0 || journal.overflow);
      check('apierrors', readable ? { ...judgeApiErrors(text(journal).split('\n'), { at: limits.apiFailuresAt, capped: journal.overflow === true }), window: '5 minutes' } : { ok: false, why: 'API_JOURNAL_UNREAD' });
    }
    // planned: the mark is older than the longest pause; the watch checked the site again, and says so.
    if (mark !== null) check('planned', { ok: false, why: 'MARKED_FOR_TOO_LONG', mark, markedHours: Math.floor((now - pausedSince) / 3_600_000) });
    if (forced) check('forced', { ok: false, why: 'FORCED_BY_HAND', note: 'a test: nothing is broken' });

    // Every installed package DBHOLD holds, and a newer version of any of them that waits for DBUPDATE (dpkg-query and
    // apt-cache read the package lists only). dpkg-query ends with 1 when one pattern matches nothing: its lines still count.
    const heldResult = await io.run([config.dpkgQuery, '-W', `-f=${config.heldFormat}`, ...config.heldPatterns], { env: {}, timeoutMs: RUN_LIMITS_MS.held, maxOutputBytes: 65_536 });
    const held = heldResult && !heldResult.timedOut && !heldResult.error && !heldResult.overflow && (heldResult.code === 0 || heldResult.code === 1) ? parseHeld(text(heldResult)) : [];
    const policyResult = held.length === 0 ? null : await io.run([config.aptCache, 'policy', ...held], { env: { LC_ALL: 'C' }, timeoutMs: RUN_LIMITS_MS.policy, maxOutputBytes: 1024 * 1024 });
    const policies = ok(policyResult) ? parsePolicies(text(policyResult)) : new Map();
    if (held.length === 0 || held.some(name => !policies.has(name))) say({ event: 'PREVIEW_HEALTH_WATCH_UPDATE_UNREAD', held, read: held.filter(name => policies.has(name)) });
    const waiting = waitingOf(held, policies);

    // The decisions are written down first, then mailed.
    const { next, mail } = decide({ state, failing, now, pendingFreshMs: limits.pendingFreshMs });
    const update = decideUpdate({ state: next, waiting });
    if (waiting.length > 0) say({ event: 'PREVIEW_HEALTH_WATCH_UPDATE_WAITING', packages: waiting.map(entry => ({ package: entry.name, installed: entry.installed, candidate: entry.candidate })) });
    state = update.next;
    await keep(state);
    if (failing.length === 0) say({ event: 'PREVIEW_HEALTH_WATCH_OK', checks: lines.filter(line => line.includes('"event":"PREVIEW_HEALTH_WATCH_CHECK"')).length });
    else say({ event: 'PREVIEW_HEALTH_WATCH_FAILING', failing: ordered(failing), announced: state.announced, waitingForASecondRun: ordered(failing).filter(name => !state.announced.includes(name)) });

    let exitCode = 0;
    const send = async name => {
      let event;
      try { event = await io.mail(name, lines.slice(-20)); } catch { event = null; }
      const mailed = event?.event === 'PREVIEW_LIFECYCLE_ALERT_SENT' || event?.event === 'PREVIEW_LIFECYCLE_ALERT_SUPPRESSED';
      if (!mailed) exitCode = 1;
      return { notice: name, mailed };
    };
    const sent = [];
    if (mail !== null) sent.push(await send(`${mail.kind}-${mail.checks.join('_')}`));
    if (update.mail) sent.push(await send('health-update-waiting'));
    if (sent.length > 0) io.log({ event: 'PREVIEW_HEALTH_WATCH_MAILED', sent });
    return { outcome: failing.length === 0 ? 'ok' : 'failing', failing: ordered(failing), sent, exitCode };
  } catch (error) {
    if (error instanceof Unwritable) {
      // Nothing was mailed: it could not have kept from mailing again. The run fails once, so the alert path mails that
      // the watch is broken; while the mark stays, later runs end quietly instead of failing every 5 minutes.
      const first = await io.markUnwritable().catch(() => true);
      io.log({ event: 'PREVIEW_HEALTH_WATCH_FAILED', reason: 'STATE_UNWRITABLE', ...(first ? {} : { alreadyReported: true }) });
      return { outcome: 'failed', failing: [], sent: [], exitCode: first ? 1 : 0 };
    }
    io.log({ event: 'PREVIEW_HEALTH_WATCH_FAILED', reason: 'UNEXPECTED' });
    return { outcome: 'failed', failing: [], sent: [], exitCode: 1 };
  }
}

/** `health-watch.mjs` (the timer) or `health-watch.mjs --force-failure` (the guide's test by hand); anything else is null. */
export function parseHealthArgs(argv) {
  if (argv.length === 0) return { forced: false };
  if (argv.length === 1 && argv[0] === '--force-failure') return { forced: true };
  return null;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = parseHealthArgs(process.argv.slice(2));
  if (process.platform !== 'linux' || process.getuid?.() !== 0 || args === null) {
    logLine(process.stdout, { event: 'PREVIEW_HEALTH_WATCH_FAILED', reason: 'ACTOR_REFUSED' });
    process.exitCode = 1;
  } else process.exitCode = (await runHealthWatch({ forced: args.forced })).exitCode;
}
