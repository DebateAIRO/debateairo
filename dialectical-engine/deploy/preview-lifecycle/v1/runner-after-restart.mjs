// Root's one start of the current release's runner after an UNPLANNED restart of the server
// (debateai-preview-runner-after-restart.service: a oneshot that debateai-preview.target wants and that runs once the
// target's own start jobs are done). Linux, Node v26.8.2, as root, through `env -i` with PATH only.
//
// Plain words: a planned restart (RESTART_GO, then RESTART_UP) starts the runner by hand after proving that everything
// is as before. When the host switches the server off and on, there is no such record, so nobody started the runner and
// every new debate waited. This script runs the checks a person would run then, in a fixed order, and stops at the first
// one that fails without starting anything:
//   0. once per boot (a stamp under /run);
//   1. not a planned restart: MT1's maintenance flag is not there, and RESTART_GO's newest record is not one RESTART_UP
//      still has to run on (or ran on in this boot); a planned restart stays with RESTART_UP, and nothing is mailed;
//   2. PostgreSQL answers (up to 3 minutes); the boot target's drop-in names one release's API and website, and both
//      run (up to 20 minutes, the API's own retries);
//   3. the release table (release-check.mjs status, nothing else): no STAGED release (an upload), no DRAINING release
//      and an empty `bad` list (a drain needs SB14b and a person), exactly one CURRENT release, the one the boot started;
//   4. the database's list of steps is the one the current release expects: its API's start in this boot logged the
//      root prestart's passed database check (the reviewed verifier) and its start line, and the ledger still holds the
//      number of steps that check's proof counted;
//   5. the runner is cleanly stopped (inactive, Result=success): an active runner is left alone and nothing is mailed;
//      a failed or starting one is never touched;
//   6. Hatchet: its unit runs, its one container runs, and the container's address is in the gateway's allow list;
//   7. every spending gate the boot target wants, and always the DeepInfra and Anthropic gates: the unit active, the
//      gate active with its window open;
//   8. no package upgrade runs, and the server's name is the target host every one of those gates' GO files names;
//   9. only now the first action: when the boot left Hatchet's gateway stopped, the gateway witness must say PASS, then
//      the gateway is started (its failed state reset first) and must run;
//  10. the runner, checked again, is started once; its first line must be PREVIEW_RUNNER_STARTED naming the CURRENT
//      release's key with "startupDispatched":0; 20 seconds later its journal holds no refusal line of SB11's kinds
//      (the old debates' settings lines below excepted) and it runs with NRestarts=0.
// The owner gets one email either way, through alert.mjs's notice path: "runner-started-…" or "runner-refused-<check>…",
// carrying this run's own lines. Exit 0 after a start or a refusal that was mailed (a deliberate refusal is not a failed
// unit); exit 1 only when the mail itself failed, so the unit fails and OnFailure= tries the alert path once more.
//
// It never retries, never starts a draining release's runner, runs release-check.mjs with `status` only, prints no
// address, amount or key, and changes nothing but the gateway's and the runner's start (and its own stamp).
import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import { hostname as osHostname } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { RELEASE_KEY_PATTERN } from '../../preview-auth-dev/v1/environment.mjs';
import { RUNNER_AFTER_RESTART_CHECKS, parseNotice, runAlert } from './alert.mjs';
import { LAYOUT, RELEASE_LABEL, currentDirFor, logLine, runBounded, unitNameFor } from './common.mjs';

/** The fixed places this script reads, beside LAYOUT's. Each is the one the guides' own steps read. */
export const AFTER_RESTART = Object.freeze({
  unit: 'debateai-preview-runner-after-restart.service',
  // /run is emptied at every boot, so the stamp says "this boot's run happened".
  stampPath: '/run/debateai-preview-runner-after-restart.stamp',
  // MT1's flag (release-switch.mjs MAINTENANCE_PENDING_NAME in the lock folder): RESTART_GO sets it, RESTART_UP moves it.
  maintenanceFlag: '/etc/debateai-v3-preview/lifecycle/maintenance-pending',
  // RESTART_GO's record of the state before (the lifecycle guide, "Restarting the server").
  restartLast: '/root/preview-archive/main-site/restart/last',
  restartRecord: /^\/root\/preview-archive\/main-site\/restart\/[0-9]{8}T[0-9]{6}Z$/,
  bootIdPath: '/proc/sys/kernel/random/boot_id',
  uptimePath: '/proc/uptime',
  target: 'debateai-preview.target',
  // release-switch.mjs TARGET_DROPIN: what the boot starts of the current release.
  targetDropin: '/etc/systemd/system/debateai-preview.target.d/60-current-release.conf',
  releaseCheck: join(dirname(fileURLToPath(import.meta.url)), 'release-check.mjs'),
  hatchetUnit: 'debateai-preview-hatchet.service',
  gatewayUnit: 'debateai-preview-hatchet-gateway.service',
  docker: '/usr/bin/docker',
  hatchetFilters: Object.freeze(['label=com.docker.compose.project=debateai-v3-preview', 'label=com.docker.compose.service=hatchet-lite']),
  hatchetNetwork: 'debateai-v3-preview-internal',
  // The gateway witness exactly as RESTART_UP and the release guide run it (its output may name an address: never printed).
  witness: Object.freeze(['/usr/bin/env', '-i', 'PATH=/usr/local/bin:/usr/bin:/bin', '/usr/local/bin/node', '/opt/debateai-v3-preview/operator/gateway/gateway-route-witness.mjs', 'check']),
  python: '/usr/bin/python3',
  pgrep: '/usr/bin/pgrep',
  // The five gates, named and placed as their units and the names file name them. `needed`: the runner cannot work
  // without it (SB14B and RESTART_UP hold the runner on these two), so it must run even if the target did not want it.
  gates: Object.freeze([
    Object.freeze({ name: 'deepinfra', unit: 'debateai-preview-provider-budget.service', folder: '/opt/debateai-v3-preview/operator/deepinfra-budget-v3', privateDir: '/var/lib/debateai-v3-preview/provider-deepinfra-authority-v3', go: '/etc/debateai-v3-preview/provider-deepinfra-go-v3.json', needed: true }),
    Object.freeze({ name: 'anthropic', unit: 'debateai-preview-anthropic-budget.service', folder: '/opt/debateai-v3-preview/operator/anthropic-budget-v1', privateDir: '/var/lib/debateai-v3-preview/provider-anthropic-authority-v1', go: '/etc/debateai-v3-preview/provider-anthropic-go-v1.json', needed: true }),
    Object.freeze({ name: 'perplexity', unit: 'debateai-preview-perplexity-budget.service', folder: '/opt/debateai-v3-preview/operator/perplexity-budget-v1', privateDir: '/var/lib/debateai-v3-preview/provider-perplexity-authority-v1', go: '/etc/debateai-v3-preview/provider-perplexity-go-v1.json', needed: false }),
    Object.freeze({ name: 'bedrock', unit: 'debateai-preview-bedrock-budget.service', folder: '/opt/debateai-v3-preview/operator/bedrock-budget-v1', privateDir: '/var/lib/debateai-v3-preview/provider-bedrock-authority-v1', go: '/etc/debateai-v3-preview/provider-bedrock-go-v1.json', needed: false }),
    Object.freeze({ name: 'nanogpt', unit: 'debateai-preview-nanogpt-budget.service', folder: '/opt/debateai-v3-preview/operator/nanogpt-budget-v1', privateDir: '/var/lib/debateai-v3-preview/provider-nanogpt-authority-v1', go: '/etc/debateai-v3-preview/provider-nanogpt-go-v1.json', needed: false })
  ])
});

/** How long each wait lasts, at most. The unit's TimeoutStartSec=3600 covers them all, with the calls between them. */
export const LIMITS = Object.freeze({
  postgresMs: 180_000, // RESTART_UP's wait: 90 tries, 2 s apart
  frontMs: 1_200_000, // the API's own retries: 4 tries in 15 minutes, each up to 300 s
  gatesSettleMs: 180_000, // RESTART_UP's wait for the boot's gate starts to finish their checks
  containerMs: 60_000, // RESTART_UP's wait for Hatchet's container
  gatewayMs: 30_000,
  firstLineMs: 240_000, // SB11's wait for the runner's first line: 80 tries, 3 s apart
  settleMs: 20_000, // SB11's 20 seconds
  pollMs: 3000
});

/** The runner's first line, any kind (SB11's wait). */
const FIRST_LINE = /PREVIEW_RUNNER_(STARTED|STARTUP_REFUSED|STOPPED_ON_FAILURE|RETIRED)|PREVIEW_LIFECYCLE_PRESTART_REFUSED/;
/** SB11's refusal, capacity and login lines, and RESTART_UP's live outsider claim. */
export const REFUSAL_LINE = /GATE_CAPACITY_UNREAD|UNAUTHENTICATED|STARTUP_REFUSED|PRESTART_REFUSED|STOPPED_ON_FAILURE|RUNNER_PREVIEW_OUTSIDER_CLAIM_LIVE|_MISMATCH|_UNSEALED|ENGINE_REQUIRES|ENGINE_[A-Z_]*REFUSED|REGISTER_[A-Z_]*REFUSED/;
const STARTED_PREFIX = 'PREVIEW_RUNNER_STARTED ';
const BOOT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION = /^[1-9][0-9]{0,15}$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])$/;
const CONTAINER_ID = /^[0-9a-f]{64}$/;
const INVOCATION_ID = /^[0-9a-f]{32}$/;
const UNIT_STATES = Object.freeze(['active', 'reloading', 'inactive', 'failed', 'activating', 'deactivating', 'maintenance', 'refreshing']);
/** The one settings code the old debates' lines may carry (their versions were sealed before the prompt contract moved). */
const OLD_DEBATES_CODE = 'REGISTER_PROMPT_CONTRACT_HASH_MISMATCH';

class Stop extends Error { constructor(check, fields) { super(check); this.check = check; this.fields = fields ?? {}; } }
const stop = (check, fields) => { throw new Stop(check, fields); };
const isLabel = value => typeof value === 'string' && RELEASE_LABEL.test(value);
const parseJson = text => { try { return JSON.parse(text); } catch { return undefined; } };
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sameKeys = (value, keys) => Object.keys(value).sort().join(',') === [...keys].sort().join(',');

/**
 * 1. Whether this boot belongs to a planned restart, from the files alone; null when it does not. `record` is RESTART_GO's
 * newest record ({ bootIdBefore, upRuns }, upRuns null when RESTART_UP never ran on it), or null when there is none or it
 * cannot be read (RESTART_UP itself refuses such a record). A record written in an earlier boot is this boot's when
 * RESTART_UP has not run on it yet, or ran on it in this boot; one RESTART_UP ran on in an earlier boot is an older
 * restart's (the night this was built, the record was a week old).
 */
export function plannedRestart({ flag, record, bootId, bootAtSeconds }) {
  if (flag) return 'maintenance-flag';
  if (record === null || record.bootIdBefore === bootId) return null;
  if (record.upRuns === null) return 'restart-record-before-restart-up';
  if (record.upRuns.some(at => at === null || at >= bootAtSeconds)) return 'restart-up-in-this-boot';
  return null;
}

/** The release the boot target's drop-in starts: exactly one `Wants=` line naming one label's API and website. */
export function bootTargetLabel(text) {
  if (typeof text !== 'string') return null;
  const wants = text.split('\n').map(line => line.trim()).filter(line => line.startsWith('Wants='));
  if (wants.length !== 1) return null;
  const match = /^Wants=debateai-preview-api@([a-z0-9-]+)\.service debateai-preview-ui@([a-z0-9-]+)\.service$/.exec(wants[0]);
  return match && match[1] === match[2] && isLabel(match[1]) ? match[1] : null;
}

/** 3. The release table as `release-check.mjs status` prints it (exit 0, or 2 with a `bad` list). */
export function judgeReleaseTable({ code, stdout }, bootLabel) {
  if (code !== 0 && code !== 2) stop('releasetable', { exit: code });
  const lines = String(stdout).trim().split('\n');
  const status = parseJson(lines.at(-1) ?? '');
  if (!plainObject(status) || status.event !== 'PREVIEW_RELEASE_STATUS' || !Array.isArray(status.releases) || !Array.isArray(status.bad)) stop('releasetable', { read: false });
  const states = status.releases.map(row => (plainObject(row) ? row.state : undefined));
  if (states.includes('STAGED')) stop('staged', { staged: status.releases.filter(row => row?.state === 'STAGED').map(row => row.label) });
  if (states.includes('DRAINING') || status.bad.length > 0) stop('draining', { draining: status.releases.filter(row => row?.state === 'DRAINING').map(row => row.label), bad: status.bad.length });
  const current = status.releases.filter(row => plainObject(row) && row.state === 'CURRENT');
  if (code !== 0 || current.length !== 1) stop('releasetable', { current: current.length });
  const [row] = current;
  if (!isLabel(row.label) || row.label !== bootLabel || typeof row.releaseKey !== 'string' || !RELEASE_KEY_PATTERN.test(row.releaseKey)) stop('releasetable', { currentIsBootPair: row.label === bootLabel });
  return { label: row.label, releaseKey: row.releaseKey };
}

/**
 * 4. The database check the current release's own API start ran in this boot: the root prestart's ready line and the
 * launcher's start line, both naming this release's key, in the API's current invocation; and the ledger counted now
 * equals the count in that check's proof (`api-native.json`, written in this boot), so no step was added since.
 */
export function judgeDatabase({ apiLines, label, releaseKey, proof, ledgerCount, bootAtMs }) {
  const json = apiLines.map(line => parseJson(line)).filter(plainObject);
  const ready = json.some(event => event.event === 'PREVIEW_LIFECYCLE_PRESTART_READY' && event.service === 'api' && event.label === label && event.releaseKey === releaseKey);
  const started = apiLines.some(line => line.startsWith('PREVIEW_API_STARTED ') && parseJson(line.slice('PREVIEW_API_STARTED '.length))?.releaseKey === releaseKey);
  if (!ready || !started) stop('database', { prestartReady: ready, apiStarted: started });
  const verifiedAt = Date.parse(proof?.verifiedAt ?? '');
  if (!plainObject(proof) || !Number.isSafeInteger(proof.ledgerCount) || !Number.isFinite(verifiedAt)) stop('database', { proof: 'unread' });
  if (verifiedAt < bootAtMs) stop('database', { proof: 'older than this boot' });
  if (proof.ledgerCount !== ledgerCount) stop('database', { proof: 'the ledger changed since the check', stepsInProof: proof.ledgerCount, stepsNow: ledgerCount });
  return { steps: ledgerCount };
}

/**
 * The old debates' settings lines that are not a stop when they are the only such lines: exactly the cache's
 * per-version line (`version`, `code`) or the per-debate "settings today" line (`runId`, `ownVersion`, `usedVersion`,
 * `switchedOnVersion`, `code`, no `switchedOnCode`: the version it ran on was fine), with the prompt-contract code, for
 * a version older than the release's own (`selectedRegisterVersion` of its start line). Nothing else, not even the
 * same kind with another code, a newer version or one more field.
 */
export function isOldDebatesLine(line, currentVersion) {
  const value = parseJson(line);
  if (!plainObject(value) || value.code !== OLD_DEBATES_CODE || !Number.isSafeInteger(currentVersion)) return false;
  let version;
  if (value.kind === 'DEBATEAI_RUNNER_SETTINGS_UNSUPPORTED' && sameKeys(value, ['kind', 'version', 'code'])) version = value.version;
  else if (value.kind === 'DEBATEAI_RUNNER_RUN_SETTINGS_TODAY' && sameKeys(value, ['kind', 'runId', 'ownVersion', 'usedVersion', 'switchedOnVersion', 'code'])
    && typeof value.runId === 'string' && VERSION.test(value.usedVersion) && VERSION.test(value.switchedOnVersion)) version = value.ownVersion;
  else return false;
  return typeof version === 'string' && VERSION.test(version) && Number(version) < currentVersion;
}

/** The content-free codes of a refusal line (upper-case words with underscores), at most eight; never its other text. */
export function lineCodes(line) {
  return [...new Set(String(line).match(/[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+/g) ?? [])].slice(0, 8);
}

/** 10. The runner's lines since its start: its start line naming the key with nothing re-sent, and no refusal but the old debates'. */
export function judgeRunnerLines(lines, releaseKey) {
  const startLine = lines.find(line => line.startsWith(STARTED_PREFIX) && parseJson(line.slice(STARTED_PREFIX.length))?.releaseKey === releaseKey);
  const started = startLine === undefined ? null : parseJson(startLine.slice(STARTED_PREFIX.length));
  const currentVersion = started && VERSION.test(started.selectedRegisterVersion ?? '') ? Number(started.selectedRegisterVersion) : null;
  const refusals = lines.filter(line => REFUSAL_LINE.test(line));
  const known = refusals.filter(line => isOldDebatesLine(line, currentVersion));
  const unknown = refusals.filter(line => !known.includes(line));
  const codes = [...new Set(unknown.flatMap(lineCodes))].slice(0, 20);
  if (started === null) stop(unknown.length ? 'refusal' : 'startline', { codes });
  if (started.startupDispatched !== 0) stop('dispatched', { startupDispatched: Number.isSafeInteger(started.startupDispatched) ? started.startupDispatched : null });
  if (unknown.length) stop('refusal', { codes });
  return { version: currentVersion, oldDebatesLines: known.length };
}

/** The notice name for alert.mjs: `<kind>-<head>_<label with dashes as underscores>`, the label left out past 64 characters. */
export function noticeName(kind, head, label) {
  const withLabel = isLabel(label) ? `${head}_${label.replace(/-/g, '_')}` : head;
  return `${kind}-${withLabel.length <= 64 ? withLabel : head}`;
}

function withDefaults(layout, config, deps) {
  return {
    run: deps.run ?? runBounded,
    now: deps.now ?? Date.now,
    sleep: deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
    hostname: deps.hostname ?? osHostname,
    nodePath: deps.nodePath ?? process.execPath,
    log: deps.log ?? (event => logLine(process.stdout, event)),
    readText: deps.readText ?? readText,
    exists: deps.exists ?? exists,
    claimStamp: deps.claimStamp ?? claimStamp,
    mail: deps.mail ?? ((name, lines) => {
      const notice = parseNotice(name);
      return runAlert({ unit: notice.unit, notice, layout, deps: { readJournal: async () => lines, log: deps.log } });
    })
  };
}

/** A small file's text, or null when it does not exist; read without following a link, at most `maxBytes`. */
async function readText(path, maxBytes = 65536) {
  let handle;
  try { handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
  try {
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0;
    for (;;) { const { bytesRead } = await handle.read(buffer, size, buffer.length - size, null); if (bytesRead === 0) break; size += bytesRead; if (size > maxBytes) throw new Error('FILE_TOO_LARGE'); }
    return buffer.subarray(0, size).toString('utf8');
  } finally { await handle.close(); }
}
/** A path that cannot be read counts as present: the maintenance flag fails closed (as release-check.mjs reads it). */
async function exists(path) { try { await lstat(path); return true; } catch (error) { return error?.code !== 'ENOENT'; } }
/** The stamp, created only if it is not there yet; false when it is (this boot's run happened). */
async function claimStamp(path, text) {
  let handle;
  try { handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); } catch (error) { if (error?.code === 'EEXIST') return false; throw error; }
  try { await handle.write(text); } finally { await handle.close(); }
  return true;
}

const ok = result => result && !result.timedOut && !result.overflow && !result.error && result.code === 0;
const text = result => String(result?.stdout ?? '');

/** A unit's load state, state, result, restarts and invocation, as systemd reports them; null when unread. */
async function unitFacts(io, layout, unit) {
  const result = await io.run([layout.systemctl, 'show', unit, '--property=LoadState,ActiveState,Result,NRestarts,InvocationID', '--no-pager'], { env: {}, timeoutMs: 10_000, maxOutputBytes: 16_384 });
  if (!ok(result)) return null;
  const shown = {};
  for (const line of text(result).split('\n').filter(Boolean)) { const at = line.indexOf('='); if (at > 0) shown[line.slice(0, at)] = line.slice(at + 1); }
  return UNIT_STATES.includes(shown.ActiveState) ? shown : null;
}
async function showValue(io, layout, unit, property) {
  const result = await io.run([layout.systemctl, 'show', unit, `--property=${property}`, '--value', '--no-pager'], { env: {}, timeoutMs: 10_000, maxOutputBytes: 65_536 });
  return ok(result) ? text(result).trim() : null;
}
async function systemctl(io, layout, verb, unit, timeoutMs) {
  return io.run([layout.systemctl, verb, unit], { env: {}, timeoutMs, maxOutputBytes: 65_536 });
}
/** Polls `probe` until it returns something other than undefined, at most `limitMs`. */
async function until(io, limitMs, intervalMs, probe) {
  const startedAt = io.now();
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (io.now() - startedAt + intervalMs > limitMs) return undefined;
    await io.sleep(intervalMs);
  }
}

/** RESTART_GO's newest record, as plannedRestart reads it; null when there is none or it cannot be read. */
async function readRestartRecord(io, config) {
  const last = (await io.readText(config.restartLast, 4096))?.trim() ?? null;
  if (last === null || !config.restartRecord.test(last)) return null;
  const bootIdBefore = (await io.readText(join(last, 'boot-id-before'), 4096))?.trim() ?? null;
  if (bootIdBefore === null || !BOOT_ID.test(bootIdBefore)) return null;
  const runs = await io.readText(join(last, 'up-runs'), 65_536);
  const upRuns = runs === null ? null : runs.split('\n').filter(Boolean).map(line => (/^[0-9]{1,12}$/.test(line) ? Number(line) : null));
  return { bootIdBefore, upRuns };
}

/**
 * The whole run (see the top of this file). Returns { outcome, check?, exitCode }; every line it logs is also kept, in
 * order, and the mail carries them.
 */
export async function runAfterRestart({ layout = LAYOUT, config = AFTER_RESTART, limits = LIMITS, deps = {} } = {}) {
  const io = withDefaults(layout, config, deps);
  const lines = [];
  const say = event => { lines.push(JSON.stringify(event)); io.log(event); };
  const passed = (check, fields = {}) => say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_CHECK', check, result: 'ok', ...fields });
  let label = null, bootAtMs = null, startedRunner = false;
  try {
    // 0. Once per boot.
    const bootId = (await io.readText(config.bootIdPath, 4096))?.trim() ?? '';
    if (!BOOT_ID.test(bootId)) stop('unexpected', { reason: 'BOOT_ID_UNREAD' });
    const uptime = Number.parseFloat((await io.readText(config.uptimePath, 4096)) ?? '');
    if (!Number.isFinite(uptime) || uptime < 0) stop('unexpected', { reason: 'UPTIME_UNREAD' });
    bootAtMs = io.now() - Math.round(uptime * 1000);
    if (!await io.claimStamp(config.stampPath, `${bootId} ${new Date(io.now()).toISOString()}\n`)) {
      say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_ALREADY_RAN', note: 'this unit runs once per boot; nothing was done' });
      return { outcome: 'already-ran', exitCode: 0 };
    }

    // 1. Not a planned restart.
    const planned = plannedRestart({ flag: await io.exists(config.maintenanceFlag), record: await readRestartRecord(io, config), bootId, bootAtSeconds: Math.floor(bootAtMs / 1000) });
    if (planned !== null) {
      say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_PLANNED', why: planned, note: 'a planned restart: RESTART_UP starts the runner; nothing was done and nothing is mailed' });
      return { outcome: 'planned', exitCode: 0 };
    }
    passed('unplanned', { bootAt: new Date(bootAtMs).toISOString() });

    // 2. PostgreSQL, then the boot's pair of the current release.
    const pgReady = [`${layout.pgBin}/pg_isready`, `--host=${layout.pgSocketDir}`, `--port=${layout.pgPort}`, `--dbname=${layout.database}`, '--timeout=2', '--quiet'];
    const pgStart = io.now();
    if (await until(io, limits.postgresMs, 2000, async () => (ok(await io.run(pgReady, { env: {}, timeoutMs: 5000, maxOutputBytes: 4096 })) ? true : undefined)) !== true) stop('postgres');
    passed('postgres', { waitedSeconds: Math.round((io.now() - pgStart) / 1000) });
    const bootLabel = bootTargetLabel(await io.readText(config.targetDropin, 65_536));
    if (bootLabel === null) stop('boottarget');
    label = bootLabel;
    passed('boottarget', { label });
    const api = unitNameFor(layout, 'api', label), web = unitNameFor(layout, 'ui', label), runner = unitNameFor(layout, 'runner', label);
    const frontStart = io.now();
    const front = await until(io, limits.frontMs, limits.pollMs, async () => {
      const states = [await unitFacts(io, layout, api), await unitFacts(io, layout, web)].map(facts => facts?.ActiveState ?? 'unread');
      if (states.every(state => state === 'active')) return 'active';
      return states.includes('failed') ? `api ${states[0]}, website ${states[1]}` : undefined;
    });
    if (front !== 'active') stop('frontpair', { state: front ?? 'not active in time' });
    passed('frontpair', { waitedSeconds: Math.round((io.now() - frontStart) / 1000) });

    // 3. The release table, read with `status` only.
    const status = await io.run([io.nodePath, config.releaseCheck, 'status'], { env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin' }, timeoutMs: 120_000, maxOutputBytes: 1024 * 1024 });
    let releaseKey;
    try { ({ releaseKey } = judgeReleaseTable({ code: ok(status) ? 0 : status?.timedOut || status?.error ? null : status?.code, stdout: text(status) }, label)); } catch (error) {
      // Which release is current is then unknown: the email names none rather than the boot's.
      if (error instanceof Stop && error.check === 'releasetable') label = null;
      throw error;
    }
    passed('releasetable', { label, releaseKey });

    // 4. The database's list of steps.
    const apiInvocation = (await unitFacts(io, layout, api))?.InvocationID ?? '';
    if (!INVOCATION_ID.test(apiInvocation)) stop('database', { apiInvocation: 'unread' });
    const apiJournal = await io.run([layout.journalctl, '-o', 'cat', '--no-pager', `_SYSTEMD_INVOCATION_ID=${apiInvocation}`], { env: {}, timeoutMs: 30_000, maxOutputBytes: 4 * 1024 * 1024 });
    if (!ok(apiJournal)) stop('database', { apiJournal: 'unread' });
    const proofText = await io.readText(join(currentDirFor(layout, label), 'api-native.json'), 1024 * 1024).catch(() => null);
    const counted = await io.run([layout.runuser, '-u', 'postgres', '--', layout.env, '-i', 'PATH=/usr/bin:/bin', `${layout.pgBin}/psql`, `--host=${layout.pgSocketDir}`, `--port=${layout.pgPort}`, `--dbname=${layout.database}`, '-XAt', '-c', 'SELECT count(*) FROM public.debateai_schema_migration'],
      { env: {}, timeoutMs: 30_000, maxOutputBytes: 4096 });
    const ledgerCount = ok(counted) && /^[0-9]{1,9}$/.test(text(counted).trim()) ? Number(text(counted).trim()) : null;
    if (ledgerCount === null) stop('database', { ledger: 'unread' });
    const { steps } = judgeDatabase({ apiLines: text(apiJournal).split('\n'), label, releaseKey, proof: proofText === null ? null : parseJson(proofText), ledgerCount, bootAtMs });
    passed('database', { steps });

    // 5. The runner is cleanly stopped; an active one is left alone.
    const runnerBefore = await unitFacts(io, layout, runner);
    if (runnerBefore?.LoadState === 'loaded' && runnerBefore.ActiveState === 'active') {
      say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_ALREADY_RUNNING', runner, note: 'the runner runs already: nothing was done and nothing is mailed' });
      return { outcome: 'already-running', exitCode: 0 };
    }
    if (runnerBefore?.LoadState !== 'loaded' || runnerBefore.ActiveState !== 'inactive' || runnerBefore.Result !== 'success') stop('runnerstate', { load: runnerBefore?.LoadState ?? 'unread', state: runnerBefore?.ActiveState ?? 'unread', result: runnerBefore?.Result ?? 'unread' });
    passed('runnerstate', { runner, state: 'inactive', result: 'success' });

    // 6. Hatchet: the unit, its one container, the container's address in the gateway's allow list (never printed).
    if ((await unitFacts(io, layout, config.hatchetUnit))?.ActiveState !== 'active') stop('hatchet', { hatchet: 'not active' });
    const container = await until(io, limits.containerMs, 2000, async () => {
      const ps = await io.run([config.docker, 'ps', '-q', '--no-trunc', ...config.hatchetFilters.flatMap(filter => ['--filter', filter])], { env: {}, timeoutMs: 30_000, maxOutputBytes: 65_536 });
      const ids = ok(ps) ? text(ps).split('\n').filter(Boolean) : [];
      return ids.length === 1 && CONTAINER_ID.test(ids[0]) ? ids[0] : ids.length > 1 ? null : undefined;
    });
    if (typeof container !== 'string') stop('hatchet', { container: container === null ? 'more than one' : 'not running' });
    const inspected = await io.run([config.docker, 'inspect', container, '--format', `{{(index .NetworkSettings.Networks "${config.hatchetNetwork}").IPAddress}}`], { env: {}, timeoutMs: 30_000, maxOutputBytes: 4096 });
    const address = ok(inspected) ? text(inspected).trim() : '';
    const allow = (await showValue(io, layout, config.gatewayUnit, 'IPAddressAllow')) ?? '';
    if (!IPV4.test(address)) stop('hatchet', { address: 'unread' });
    if (!allow.split(/\s+/).some(entry => entry === address || entry === `${address}/32`)) stop('hatchet', { address: 'not in the gateway allow list' });
    passed('hatchet', { container: 'one, running', address: 'in the gateway allow list' });

    // 7. The gates: every one the boot target wants, and always the two the runner needs.
    const wants = ((await showValue(io, layout, config.target, 'Wants')) ?? '').split(/\s+/);
    const gates = config.gates.filter(gate => gate.needed || wants.includes(gate.unit));
    await until(io, limits.gatesSettleMs, limits.pollMs, async () => {
      for (const gate of gates) if (['activating', 'deactivating', 'reloading'].includes((await unitFacts(io, layout, gate.unit))?.ActiveState)) return undefined;
      return true;
    });
    for (const gate of gates) {
      const state = (await unitFacts(io, layout, gate.unit))?.ActiveState ?? 'unread';
      if (state !== 'active') stop('gates', { gate: gate.name, unit: state });
      // The gate's own read-only status, read for its state and window only (it also holds amounts: never printed).
      const gs = await io.run([config.python, '-I', `${gate.folder}/preview_budget_authority.py`, 'status', '--private', gate.privateDir], { env: { PATH: '/usr/bin:/bin' }, timeoutMs: 30_000, maxOutputBytes: 1024 * 1024 });
      const value = ok(gs) ? parseJson(text(gs).trim()) : undefined;
      if (!plainObject(value) || value.state !== 'active' || value.window_open !== true) stop('gates', { gate: gate.name, state: plainObject(value) && typeof value.state === 'string' ? value.state : 'unread', windowOpen: plainObject(value) && typeof value.window_open === 'boolean' ? value.window_open : 'unread' });
    }
    passed('gates', { gates: gates.map(gate => gate.name) });

    // 8. No package upgrade runs (RESTART_GO's four looks); the server's name is each of those gates' GO target host.
    for (const look of [['-f', '[/]usr/bin/unattended-upgrade'], ['-x', 'dpkg'], ['-x', 'apt-get'], ['-x', 'apt']]) {
      const found = await io.run([config.pgrep, ...look], { env: {}, timeoutMs: 10_000, maxOutputBytes: 65_536 });
      if (!found || found.timedOut || found.error || found.code !== 1) stop('packages', { running: found?.code === 0 ? look[1] : 'unread' });
    }
    passed('packages');
    const host = io.hostname();
    for (const gate of gates) {
      const go = parseJson((await io.readText(gate.go, 65_536).catch(() => null)) ?? '');
      if (!plainObject(go) || typeof go.target_host !== 'string' || go.target_host !== host) stop('hostname', { gate: gate.name, go: plainObject(go) && typeof go.target_host === 'string' ? 'another name' : 'unread' });
    }
    passed('hostname', { gates: gates.map(gate => gate.name) });

    // 9. The first action: the gateway, when the boot left it stopped, after the witness says PASS.
    const gatewayState = await until(io, limits.gatewayMs, 2000, async () => {
      const state = (await unitFacts(io, layout, config.gatewayUnit))?.ActiveState ?? 'unread';
      return ['active', 'inactive', 'failed'].includes(state) ? state : undefined;
    });
    if (gatewayState === undefined) stop('gateway', { gateway: 'neither running nor stopped' });
    if (gatewayState !== 'active') {
      const witness = await io.run([...config.witness], { env: {}, timeoutMs: 60_000, maxOutputBytes: 65_536 });
      if (!ok(witness) || !/\bPASS\b/.test(`${text(witness)}\n${String(witness?.stderr ?? '')}`)) stop('witness', { gateway: gatewayState });
      say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_GATEWAY', witness: 'PASS', before: gatewayState, action: 'reset-failed, then start' });
      await systemctl(io, layout, 'reset-failed', config.gatewayUnit, 10_000);
      await systemctl(io, layout, 'start', config.gatewayUnit, 120_000);
      const up = await until(io, limits.gatewayMs, 2000, async () => ((await unitFacts(io, layout, config.gatewayUnit))?.ActiveState === 'active' ? true : undefined));
      if (up !== true) stop('gateway', { gateway: (await unitFacts(io, layout, config.gatewayUnit))?.ActiveState ?? 'unread' });
    }
    passed('gateway', { started: gatewayState !== 'active' });

    // 10. The runner, checked again, started once, and read as SB11 reads it.
    const runnerNow = await unitFacts(io, layout, runner);
    if (runnerNow?.LoadState === 'loaded' && runnerNow.ActiveState === 'active') {
      say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_ALREADY_RUNNING', runner, note: 'the runner was started meanwhile: nothing more was done and nothing is mailed' });
      return { outcome: 'already-running', exitCode: 0 };
    }
    if (runnerNow?.LoadState !== 'loaded' || runnerNow.ActiveState !== 'inactive' || runnerNow.Result !== 'success') stop('runnerstate', { load: runnerNow?.LoadState ?? 'unread', state: runnerNow?.ActiveState ?? 'unread', result: runnerNow?.Result ?? 'unread' });
    await io.sleep(1000);
    const since = Math.floor(io.now() / 1000);
    say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_STARTING', runner, releaseKey });
    startedRunner = true;
    const start = await systemctl(io, layout, 'start', runner, 330_000);
    if (!ok(start)) say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_START_RETURNED', code: Number.isInteger(start?.code) ? start.code : null, timedOut: start?.timedOut === true });
    const readRunner = async () => {
      const journal = await io.run([layout.journalctl, '-u', runner, `--since=@${since}`, '-o', 'cat', '--no-pager'], { env: {}, timeoutMs: 30_000, maxOutputBytes: 4 * 1024 * 1024 });
      return ok(journal) ? text(journal).split('\n').filter(Boolean) : [];
    };
    await until(io, limits.firstLineMs, limits.pollMs, async () => ((await readRunner()).some(line => FIRST_LINE.test(line)) ? true : undefined));
    judgeRunnerLines(await readRunner(), releaseKey);
    await io.sleep(limits.settleMs);
    const { version, oldDebatesLines } = judgeRunnerLines(await readRunner(), releaseKey);
    const after = await unitFacts(io, layout, runner);
    if (after?.ActiveState !== 'active' || after.NRestarts !== '0') stop('notrunning', { state: after?.ActiveState ?? 'unread', restarts: after?.NRestarts ?? 'unread' });
    say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_STARTED', runner, releaseKey, startupDispatched: 0, registerVersion: String(version), oldDebatesLines });
    const at = new Date(bootAtMs).toISOString().slice(11, 16).replace(':', '');
    return finish(io, noticeName('runner-started', at, label), lines, { outcome: 'started' });
  } catch (error) {
    const check = error instanceof Stop ? error.check : 'unexpected';
    say({ event: 'PREVIEW_RUNNER_AFTER_RESTART_REFUSED', check, ...(error instanceof Stop ? error.fields : { reason: 'UNEXPECTED' }), runnerStarted: startedRunner,
      next: label === null ? 'systemctl start debateai-preview-runner@<label>, once the cause is settled' : `systemctl start ${unitNameFor(layout, 'runner', label).replace(/\.service$/, '')}, once the cause is settled` });
    return finish(io, noticeName('runner-refused', Object.hasOwn(RUNNER_AFTER_RESTART_CHECKS, check) ? check : 'unexpected', label), lines, { outcome: 'refused', check });
  }
}

/** The one email, through alert.mjs; exit 1 only when it did not go out (a recent same email counts as gone out). */
async function finish(io, name, lines, result) {
  let event;
  try { event = await io.mail(name, lines.slice(-20)); } catch { event = null; }
  const mailed = event?.event === 'PREVIEW_LIFECYCLE_ALERT_SENT' || event?.event === 'PREVIEW_LIFECYCLE_ALERT_SUPPRESSED';
  return { ...result, notice: name, mailed, exitCode: mailed ? 0 : 1 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.platform !== 'linux' || process.getuid?.() !== 0 || process.argv.length !== 2) {
    logLine(process.stdout, { event: 'PREVIEW_RUNNER_AFTER_RESTART_REFUSED', check: 'unexpected', reason: 'ACTOR_REFUSED' });
    process.exitCode = 1;
  } else process.exitCode = (await runAfterRestart()).exitCode;
}
