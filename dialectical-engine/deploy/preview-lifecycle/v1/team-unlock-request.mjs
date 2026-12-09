// debateai-preview-team-unlock-request@.service, one instance per connection to the socket of
// debateai-preview-team-unlock-request.socket (Accept=yes, one connection at a time). Linux, Node v26.8.2, as root, through
// `env -i` with PATH only; the connection is its stdin and stdout, and its own lines go to the journal (stderr).
//
// Plain words: a team member touched the security key on the Team page, and the site wrote a note in its database asking for
// the hour of unlocked team tools. The site then opens this socket. Whatever it sends is ignored: it is not trusted for anything.
// This tool asks the server for itself:
//   1. Is the unlock service (debateai-preview-team-unlock) already running? Then it answers RUNNING and touches nothing.
//   2. It asks the database, as the postgres administrator on the server's own socket, to take the newest note
//      (staff.take_tools_unlock_request, migration 0245): a note asked at most 2 minutes ago by a team member who is still
//      active, with the staff session of that key touch still current, taken once; none while an hour is starting; at most ten
//      a UTC day.
//   3. Only when the database answers TAKEN does it start the unlock service, without waiting for it (systemctl start
//      --no-block), and answers STARTED. Every other case answers REFUSED with a code and starts nothing.
// One line goes back to the site: {"outcome":"STARTED"}, {"outcome":"RUNNING"} or {"outcome":"REFUSED","code":"…"}.
// Every step has its own time limit; the socket admits one connection at a time, so two answers never race (the database's own
// lock orders them too). The journal line names the outcome and the connecting account's number (from systemd's instance
// name), never a note, a person or an address.
//
//   team-unlock-request.mjs answer <instance>   (the socket's service; <instance> is systemd's %i: <n>-<pid>-<uid>)
//   team-unlock-request.mjs poke                (the guide's check: one connection to the socket, its answer printed)
import { connect } from 'node:net';
import { pathToFileURL } from 'node:url';
import { LAYOUT, logLine, runBounded } from './common.mjs';

/** The fixed things this tool reads and starts, beside LAYOUT's. */
export const REQUEST = Object.freeze({
  unlockUnit: 'debateai-preview-team-unlock.service',
  socketPath: '/run/debateai-v3-preview/team-unlock-request.sock',
  /** What the site sends is read and thrown away: at most this much, for at most inputMs. */
  maxInputBytes: 256,
  limitsMs: Object.freeze({ input: 2_000, unitState: 3_000, take: 10_000, start: 8_000, poke: 25_000 })
});
/** The unit states in which the hour is running, starting or ending: nothing is taken and nothing is started. */
const RUNNING_STATES = new Set(['active', 'activating', 'reloading', 'deactivating', 'refreshing']);
/** The states in which the hour may be started. */
const STOPPED_STATES = new Set(['inactive', 'failed']);
const TAKE_OUTCOMES = new Set(['TAKEN', 'NO_REQUEST', 'STARTING', 'DAY_LIMIT']);
const SQL = 'SELECT staff.take_tools_unlock_request()::text';

/** systemd's instance name for a Unix connection: "<connection>-<pid>-<uid>". Anything else is null. */
export function parsePeer(instance) {
  const match = typeof instance === 'string' ? /^([0-9]{1,10})-([0-9]{1,10})-([0-9]{1,10})$/.exec(instance) : null;
  return match === null ? null : { connection: Number(match[1]), pid: Number(match[2]), uid: Number(match[3]) };
}

/** `systemctl is-active <unit>`'s one word (it exits non-zero for every state but active), or null when it says nothing usable. */
export function judgeUnitState(result) {
  if (result?.timedOut || result?.overflow || result?.error) return null;
  const word = result?.stdout?.toString('utf8').trim() ?? '';
  return RUNNING_STATES.has(word) || STOPPED_STATES.has(word) ? word : null;
}

/** The database's answer to the take, read strictly from psql's one line; anything else is null. */
export function judgeTake(result) {
  if (result?.code !== 0 || result.timedOut || result.overflow) return null;
  const lines = result.stdout.toString('utf8').split('\n').map(line => line.trim()).filter(line => line !== '');
  if (lines.length !== 1) return null;
  let value;
  try { value = JSON.parse(lines[0]); } catch { return null; }
  if (value === null || typeof value !== 'object' || Array.isArray(value) || !TAKE_OUTCOMES.has(value.outcome)) return null;
  if (value.outcome !== 'TAKEN') return { outcome: value.outcome };
  const counts = [value.usedToday, value.dayLimit];
  if (!counts.every(count => Number.isInteger(count) && count >= 0) || value.usedToday > value.dayLimit) return null;
  return { outcome: 'TAKEN', usedToday: value.usedToday, dayLimit: value.dayLimit };
}

/**
 * The decision, with every outside thing injected so it can be tested: `deps.readInput()` (the site's bytes, thrown away),
 * `deps.unitState()` (systemctl is-active), `deps.take()` (psql), `deps.start()` (systemctl start --no-block), `deps.write(line)`
 * (the one line back) and `deps.log(event)` (the journal). Returns the answer it wrote.
 */
export async function answerRequest({ deps, instance, config = REQUEST }) {
  const peer = parsePeer(instance);
  const say = async (answer, facts = {}) => {
    deps.log({ event: 'PREVIEW_TEAM_UNLOCK_REQUEST', ...answer, ...facts, ...(peer === null ? {} : { peerUid: peer.uid }) });
    await deps.write(`${JSON.stringify(answer)}\n`);
    return answer;
  };
  const refused = code => ({ outcome: 'REFUSED', code });
  try {
    // Nothing the site sends is trusted: it is read only so the connection can close cleanly.
    await deps.readInput().catch(() => undefined);
    const state = judgeUnitState(await deps.unitState());
    if (state === null) return await say(refused('UNIT_UNREAD'));
    if (RUNNING_STATES.has(state)) return await say({ outcome: 'RUNNING' }, { unitState: state });
    const taken = judgeTake(await deps.take());
    if (taken === null) return await say(refused('DATABASE_UNREAD'));
    // Root took a note moments ago and the unit has not shown it yet: the hour is on its way.
    if (taken.outcome === 'STARTING') return await say({ outcome: 'RUNNING' }, { database: 'STARTING' });
    if (taken.outcome !== 'TAKEN') return await say(refused(taken.outcome));
    const start = await deps.start();
    if (start?.code !== 0 || start.timedOut || start.overflow || start.error) return await say(refused('START_FAILED'), { taken: true, unit: config.unlockUnit });
    return await say({ outcome: 'STARTED' }, { unit: config.unlockUnit, usedToday: taken.usedToday, dayLimit: taken.dayLimit });
  } catch {
    deps.log({ event: 'PREVIEW_TEAM_UNLOCK_REQUEST_FAILED', reason: 'UNEXPECTED', ...(peer === null ? {} : { peerUid: peer.uid }) });
    try { await deps.write(`${JSON.stringify(refused('UNEXPECTED'))}\n`); } catch { /* the site reads no answer and says so */ }
    return refused('UNEXPECTED');
  }
}

/** Reads and drops at most `maxBytes` of the stream, for at most `ms`; ends at its end, its error, or the limit. */
export function drainInput(stream, { maxBytes = REQUEST.maxInputBytes, ms = REQUEST.limitsMs.input } = {}) {
  return new Promise(resolve => {
    let size = 0, done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stream.removeListener('data', data);
      stream.removeListener('end', finish);
      stream.removeListener('error', finish);
      stream.pause?.();
      resolve(size);
    };
    const data = chunk => { size += chunk.length; if (size >= maxBytes) finish(); };
    const timer = setTimeout(finish, ms);
    stream.on('data', data);
    stream.once('end', finish);
    stream.once('error', finish);
  });
}

/** The real server: systemctl and psql (as postgres, on the server's own socket) by absolute path, each with its own time limit. */
export function realDeps({ layout = LAYOUT, config = REQUEST, stdin = process.stdin, stdout = process.stdout, stderr = process.stderr } = {}) {
  const psql = [layout.runuser, '-u', 'postgres', '--', layout.env, '-i', 'PATH=/usr/bin:/bin', 'PGCONNECT_TIMEOUT=5',
    'PGOPTIONS=-c statement_timeout=8000 -c lock_timeout=5000', `${layout.pgBin}/psql`, `--host=${layout.pgSocketDir}`,
    `--port=${layout.pgPort}`, `--dbname=${layout.database}`, '-qXAt', '-v', 'ON_ERROR_STOP=1', '-c', SQL];
  return {
    readInput: () => drainInput(stdin),
    unitState: () => runBounded([layout.systemctl, 'is-active', config.unlockUnit], { env: {}, timeoutMs: config.limitsMs.unitState, maxOutputBytes: 4096 }),
    take: () => runBounded(psql, { env: {}, timeoutMs: config.limitsMs.take, maxOutputBytes: 65_536 }),
    start: () => runBounded([layout.systemctl, 'start', '--no-block', config.unlockUnit], { env: {}, timeoutMs: config.limitsMs.start, maxOutputBytes: 65_536 }),
    write: line => new Promise(resolve => { stdout.write(line, () => resolve()); }),
    log: event => logLine(stderr, event)
  };
}

/** The guide's check: one connection, one short line out, the one line back (or NO_ANSWER). */
export function pokeSocket(path = REQUEST.socketPath, { timeoutMs = REQUEST.limitsMs.poke } = {}) {
  return new Promise(resolve => {
    let bytes = Buffer.alloc(0), done = false;
    const socket = connect({ path });
    const finish = line => { if (done) return; done = true; clearTimeout(timer); socket.destroy(); resolve(line); };
    const timer = setTimeout(() => finish(null), timeoutMs);
    socket.once('connect', () => socket.end('check\n'));
    socket.on('data', chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      const end = bytes.indexOf(0x0a);
      if (end >= 0) finish(bytes.subarray(0, end).toString('utf8'));
      else if (bytes.length > 512) finish(null);
    });
    socket.once('error', () => finish(null));
    socket.once('close', () => finish(null));
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, instance, ...rest] = process.argv.slice(2);
  if (process.platform !== 'linux' || process.getuid?.() !== 0 || rest.length > 0 || !(mode === 'answer' && typeof instance === 'string') && !(mode === 'poke' && instance === undefined)) {
    logLine(process.stderr, { event: 'PREVIEW_TEAM_UNLOCK_REQUEST_FAILED', reason: 'ACTOR_REFUSED' });
    process.exitCode = 1;
  } else if (mode === 'poke') {
    const line = await pokeSocket();
    process.stdout.write(`${line ?? 'NO_ANSWER'}\n`);
    process.exitCode = line === null ? 1 : 0;
  } else {
    await answerRequest({ deps: realDeps(), instance });
    // The answer is written (its callback ran); the connection is not read any further.
    process.stdin.destroy();
    process.exit(0);
  }
}
