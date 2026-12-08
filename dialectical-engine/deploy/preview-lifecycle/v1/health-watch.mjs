// debateai-preview-health-watch.service, started every 5 minutes by its .timer: root's read-only look at whether the
// site works, with one email to the owner when it does not and one when it works again. Linux, Node v26.8.2, as root,
// through `env -i` with PATH only.
//
// Plain words: when an update replaces the database's program on disk while the old program keeps running, every new
// connection to the database fails. The pages still load, but sign-in and most of the API answer an error, and no unit
// fails, so no other alert fires. This watch looks for that, and for what a database restart can leave behind:
//   database   a new connection to the site's database runs one line of its own language (PL/pgSQL), read-only;
//   program    the database's running program is the file on disk (/proc/<pid>/exe does not end in "(deleted)"), and the
//              version it reports is the installed package's;
//   units      every unit the lifecycle guide's RESTART_LOOK lists as "core", and the current release's runner, is active,
//              and no unit of the site is failed;
//   apierrors  the current release's API logged fewer than 3 "api.request.failed" lines in the last 5 minutes (a healthy
//              day has none).
// A check is mailed only once it failed on two runs in a row, so a crash that heals itself within a few minutes never
// emails, as the preview alerts' own rule says. Then one "health-failed-…" email, and nothing more while it stays like
// that, unless another check fails too; once every check passes, one "health-recovered-…" email. What it announces is
// written down first (health-watch.json, root-only), then the email goes, so a failed email is not tried again on the next
// run (the gates' watchers do the same); the run then exits 1 and the unit's OnFailure= alert tries the mail path once more.
// While planned work runs it counts nothing and mails nothing: MT1's maintenance flag, a detached step (ms-step-*), or the
// runner's one start after a restart.
// It also emails once for each newer version of the database's program that waits: the daily automatic upgrade leaves it
// for DBUPDATE (the lifecycle guide's DBHOLD).
// It starts and stops nothing, writes only its own state file, and prints no address, amount or key: the API's journal
// gives it counts and error codes only, and the database's own error text is reduced to a fixed code.
import { lstat, readlink } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { strictJson, withPrivateBytes } from '../../preview-auth-dev/v1/custody.mjs';
import { HEALTH_CHECKS, parseNotice, runAlert } from './alert.mjs';
import { LAYOUT, atomicWrite, ensureDirectory, logLine, runBounded, unitNameFor } from './common.mjs';
import { AFTER_RESTART, bootTargetLabel, readText } from './runner-after-restart.mjs';

/** The fixed things this watch reads, beside LAYOUT's. */
export const HEALTH = Object.freeze({
  stateName: 'health-watch.json',
  maintenanceFlag: AFTER_RESTART.maintenanceFlag,
  targetDropin: AFTER_RESTART.targetDropin,
  afterRestartUnit: AFTER_RESTART.unit,
  databaseUnit: 'debateai-preview-postgresql.service',
  // The package whose files are the database's program and the libraries it loads while it runs (DBHOLD holds it).
  databasePackage: 'postgresql-18',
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

/** The thresholds: a burst of API errors, and how long a first sighting waits for the second. */
export const LIMITS = Object.freeze({
  apiWindowMs: 300_000, // the API's journal is read for the last 5 minutes, the timer's own period
  apiFailuresAt: 3, // a healthy day has no api.request.failed at all; one or two can be one person's broken click
  pendingFreshMs: 900_000 // a first sighting counts for the next run only if that run comes within 15 minutes
});

/** The SQL of the database check: read-only, a 10-second limit, one line of PL/pgSQL, then the version the database reports. */
export const NEW_CONNECTION_SQL = Object.freeze([
  "SET statement_timeout = '10s'",
  'SET default_transaction_read_only = on',
  "DO LANGUAGE plpgsql 'BEGIN PERFORM 1; END'",
  "SELECT 'new connection ok ' || current_setting('server_version')"
]);
const CHECK_ORDER = Object.keys(HEALTH_CHECKS);
const VERSION = /^[0-9]+(?:\.[0-9]+){0,3}$/;
const PACKAGE_VERSION = /^[A-Za-z0-9.+~:-]{1,64}$/;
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

/** The database check's psql output -> { ok, running } ('new connection ok 18.7 (Ubuntu …)' -> running '18.7'). */
export function judgeNewConnection(result) {
  if (result?.timedOut) return { ok: false, why: 'NO_ANSWER_IN_TIME', running: null };
  if (!ok(result)) {
    const said = `${String(result?.stderr ?? '')}\n${text(result)}`;
    // The database's own error text can name paths and symbols: only a fixed code is kept.
    return { ok: false, running: null, why: /could not load library/i.test(said) ? 'LIBRARY_LOAD_FAILED' : /connection to server|could not connect|no such file or directory/i.test(said) ? 'CONNECTION_FAILED' : 'REFUSED' };
  }
  const match = /^new connection ok ([0-9][0-9.]*)(?:\s|$)/.exec(text(result).trim());
  return match && VERSION.test(match[1]) ? { ok: true, running: match[1] } : { ok: false, why: 'UNEXPECTED_ANSWER', running: null };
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
 * A unit's name as the lines show it: an instance without its suffix ('debateai-preview-runner@<label>'), because the
 * email's own filter would blank 'name@label.service' as if it were an email address.
 */
export const shownUnit = unit => (unit.includes('@') ? unit.replace(/\.(service|timer|socket|target|mount|path)$/, '') : unit);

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

/** `apt-cache policy <package>` with LC_ALL=C -> { installed, candidate }, or null when unread. */
export function parsePolicy(output) {
  const field = name => (new RegExp(`^\\s*${name}:\\s*(\\S+)\\s*$`, 'm').exec(String(output)) ?? [])[1];
  const installed = field('Installed'), candidate = field('Candidate');
  return installed && candidate && (PACKAGE_VERSION.test(installed) || installed === '(none)') && (PACKAGE_VERSION.test(candidate) || candidate === '(none)') ? { installed, candidate } : null;
}

const FRESH = Object.freeze({ version: 1, announced: [], pending: [], pendingAt: null, updateAnnounced: null });
/** A state file's value, or null when it is not exactly this watch's shape. */
export function stateOf(value) {
  const names = list => Array.isArray(list) && list.every(name => CHECK_ORDER.includes(name)) && new Set(list).size === list.length;
  if (value === null || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'announced,pending,pendingAt,updateAnnounced,version') return null;
  if (value.version !== 1 || !names(value.announced) || !names(value.pending)) return null;
  if (value.pendingAt !== null && !Number.isSafeInteger(value.pendingAt)) return null;
  if (value.updateAnnounced !== null && !(typeof value.updateAnnounced === 'string' && PACKAGE_VERSION.test(value.updateAnnounced))) return null;
  return { version: 1, announced: ordered(value.announced), pending: ordered(value.pending), pendingAt: value.pendingAt, updateAnnounced: value.updateAnnounced };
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

/** The update rule (pure): one email for each newer version of the database's program that waits. */
export function decideUpdate({ state, policy }) {
  const waiting = policy !== null && policy.installed !== '(none)' && policy.candidate !== '(none)' && policy.candidate !== policy.installed;
  if (!waiting || state.updateAnnounced === policy.candidate) return { next: state, mail: false, waiting };
  return { next: { ...state, updateAnnounced: policy.candidate }, mail: true, waiting };
}

function withDefaults(layout, deps) {
  return {
    run: deps.run ?? runBounded,
    now: deps.now ?? Date.now,
    log: deps.log ?? (event => logLine(process.stdout, event)),
    readText: deps.readText ?? readText,
    readLink: deps.readLink ?? (path => readlink(path)),
    // Only a flag that is there pauses the watch: a pause hides an outage, so it needs evidence.
    exists: deps.exists ?? (path => lstat(path).then(() => true, () => false)),
    readState: deps.readState ?? (() => readState(layout)),
    writeState: deps.writeState ?? (value => writeState(layout, value)),
    mail: deps.mail ?? ((name, lines) => {
      const notice = parseNotice(name);
      return runAlert({ unit: notice.unit, notice, layout, deps: { readJournal: async () => lines, log: deps.log } });
    })
  };
}

const statePath = layout => join(layout.stateDir, HEALTH.stateName);
/** The state file, read as root reads every root file here (owner, mode 0600, one link, no symlink); null when there is none or it is not right. */
export async function readState(layout = LAYOUT) {
  const path = statePath(layout);
  if (!await lstat(path).then(() => true, () => false)) return { value: null, found: false };
  try {
    return { value: await withPrivateBytes(path, { root: layout.stateDir, uid: layout.ownerUid ?? 0, mode: 0o600, maxBytes: 4096 }, raw => stateOf(strictJson(raw))), found: true };
  } catch { return { value: null, found: true }; }
}
export async function writeState(layout, value) {
  const uid = layout.ownerUid ?? 0;
  await ensureDirectory(layout.stateDir, { mode: 0o700, uid });
  await atomicWrite(statePath(layout), Buffer.from(`${JSON.stringify(value)}\n`), { mode: 0o600, uid, gid: layout.ownerGid ?? 0 });
}

/**
 * Whether planned work runs now: MT1's flag, a detached step, or the runner's start after a restart. Null when none, and
 * null too when it cannot be read: a pause hides an outage, so only what is seen pauses the watch.
 */
async function plannedWork(io, layout, config) {
  if (await io.exists(config.maintenanceFlag)) return 'maintenance-flag';
  const steps = await io.run([layout.systemctl, 'list-units', 'ms-step-*', '--no-legend', '--plain', '--no-pager', '--state=active,activating,deactivating'], { env: {}, timeoutMs: 10_000, maxOutputBytes: 65_536 });
  if (ok(steps) && text(steps).trim() !== '') return 'detached-step';
  const after = await io.run([layout.systemctl, 'is-active', config.afterRestartUnit], { env: {}, timeoutMs: 10_000, maxOutputBytes: 4096 });
  return ['active', 'activating', 'deactivating'].includes(text(after).trim()) ? 'runner-after-restart' : null;
}

/** The whole run. Returns { outcome, failing, sent, exitCode }; every line it logs is kept too, and the emails carry them. */
export async function runHealthWatch({ layout = LAYOUT, config = HEALTH, limits = LIMITS, forced = false, deps = {} } = {}) {
  const io = withDefaults(layout, deps);
  const lines = [];
  const say = event => { lines.push(JSON.stringify(event)); io.log(event); };
  try {
    const now = io.now();
    const read = await io.readState();
    const before = read.value ?? { ...FRESH };
    let state = before;
    const reset = read.found && read.value === null;
    if (reset) say({ event: 'PREVIEW_HEALTH_WATCH_STATE_RESET', note: 'the state file was not this watch\'s shape: it starts again from nothing announced' });
    const keep = async value => { if (reset || JSON.stringify(value) !== JSON.stringify(before)) await io.writeState(value); };

    const paused = forced ? null : await plannedWork(io, layout, config);
    if (paused !== null) {
      say({ event: 'PREVIEW_HEALTH_WATCH_PAUSED', why: paused, note: 'planned work runs: nothing is counted and nothing is mailed' });
      // A first sighting before the pause does not count after it.
      await keep({ ...state, pending: [], pendingAt: null });
      return { outcome: 'paused', failing: [], sent: [], exitCode: 0 };
    }

    const failing = [];
    const check = (name, result) => { say({ event: 'PREVIEW_HEALTH_WATCH_CHECK', check: name, ...result }); if (!result.ok) failing.push(name); };

    // database: a new connection runs one line of PL/pgSQL.
    const psql = [layout.runuser, '-u', 'postgres', '--', layout.env, '-i', 'PATH=/usr/bin:/bin', 'PGCONNECT_TIMEOUT=10', `${layout.pgBin}/psql`, `--host=${layout.pgSocketDir}`,
      `--port=${layout.pgPort}`, `--dbname=${layout.database}`, '-qXAt', '-v', 'ON_ERROR_STOP=1', ...NEW_CONNECTION_SQL.flatMap(sql => ['-c', sql])];
    const connection = judgeNewConnection(await io.run(psql, { env: {}, timeoutMs: 30_000, maxOutputBytes: 65_536 }));
    check('database', connection.ok ? { ok: true, reports: connection.running } : { ok: false, why: connection.why });

    // program: the running file and its version against the installed package.
    const mainPid = await io.run([layout.systemctl, 'show', config.databaseUnit, '--property=MainPID', '--value', '--no-pager'], { env: {}, timeoutMs: 10_000, maxOutputBytes: 4096 });
    const pid = ok(mainPid) && /^[0-9]{1,9}$/.test(text(mainPid).trim()) ? Number(text(mainPid).trim()) : null;
    const exe = pid !== null && pid > 0 ? await io.readLink(`/proc/${pid}/exe`).catch(() => null) : null;
    const installedResult = await io.run([config.dpkgQuery, '-W', '-f=${Version}', config.databasePackage], { env: {}, timeoutMs: 10_000, maxOutputBytes: 4096 });
    const installed = ok(installedResult) ? text(installedResult).trim() : null;
    check('program', judgeProgram({ pid, exe, running: connection.running, installed }));

    // units: the core units, the current release's three (named by the boot target's drop-in), and nothing of the site failed.
    const label = bootTargetLabel(await io.readText(config.targetDropin, 65_536).catch(() => null));
    if (label === null) {
      check('units', { ok: false, why: 'BOOT_TARGET_NAMES_NO_RELEASE' });
      check('apierrors', { ok: false, why: 'BOOT_TARGET_NAMES_NO_RELEASE' });
    } else {
      const units = [...config.core, unitNameFor(layout, 'api', label), unitNameFor(layout, 'ui', label), unitNameFor(layout, 'runner', label)];
      const active = await io.run([layout.systemctl, 'is-active', '--no-pager', ...units], { env: {}, timeoutMs: 20_000, maxOutputBytes: 65_536 });
      const failedList = await io.run([layout.systemctl, 'list-units', '--failed', '--no-legend', '--plain', '--no-pager', ...config.failedPatterns], { env: {}, timeoutMs: 20_000, maxOutputBytes: 65_536 });
      const states = active && !active.timedOut && !active.error && !active.overflow ? text(active).split('\n').filter(Boolean) : null;
      const failed = ok(failedList) ? text(failedList).split('\n').map(line => line.trim().split(/\s+/)[0]).filter(Boolean) : null;
      check('units', failed === null ? { ok: false, why: 'FAILED_LIST_UNREAD' } : judgeUnits({ units, states, failed }));

      // apierrors: the current release's API, the last 5 minutes.
      const since = Math.floor((now - limits.apiWindowMs) / 1000);
      const journal = await io.run([layout.journalctl, '-u', unitNameFor(layout, 'api', label), `--since=@${since}`, '-o', 'cat', '-q', '--no-pager'], { env: {}, timeoutMs: 30_000, maxOutputBytes: 4 * 1024 * 1024 });
      const readable = journal && !journal.timedOut && !journal.error && (journal.code === 0 || journal.overflow);
      check('apierrors', readable ? { ...judgeApiErrors(text(journal).split('\n'), { at: limits.apiFailuresAt, capped: journal.overflow === true }), window: '5 minutes' } : { ok: false, why: 'API_JOURNAL_UNREAD' });
    }
    if (forced) check('forced', { ok: false, why: 'FORCED_BY_HAND', note: 'a test: nothing is broken' });

    // A newer version of the database's program that waits for DBUPDATE (apt-cache reads the package lists only).
    const policyResult = await io.run([config.aptCache, 'policy', config.databasePackage], { env: { LC_ALL: 'C' }, timeoutMs: 30_000, maxOutputBytes: 65_536 });
    const policy = ok(policyResult) ? parsePolicy(text(policyResult)) : null;
    if (policy === null) say({ event: 'PREVIEW_HEALTH_WATCH_UPDATE_UNREAD', package: config.databasePackage });

    // The decisions are written down first, then mailed.
    const { next, mail } = decide({ state, failing, now, pendingFreshMs: limits.pendingFreshMs });
    const update = decideUpdate({ state: next, policy });
    if (update.waiting) say({ event: 'PREVIEW_HEALTH_WATCH_UPDATE_WAITING', package: config.databasePackage, installed: policy.installed, candidate: policy.candidate });
    state = update.next;
    await keep(state);
    if (failing.length === 0) say({ event: 'PREVIEW_HEALTH_WATCH_OK', checks: CHECK_ORDER.filter(name => name !== 'forced').length });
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
    // The state could not be written (so nothing was mailed), or something unexpected: the unit fails and its alert emails.
    io.log({ event: 'PREVIEW_HEALTH_WATCH_FAILED', reason: error?.code === 'LIFECYCLE_WRITE_REFUSED' || error?.code === 'LIFECYCLE_DIRECTORY_REFUSED' ? 'STATE_UNWRITABLE' : 'UNEXPECTED' });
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
