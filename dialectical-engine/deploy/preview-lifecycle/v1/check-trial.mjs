// Root's launcher for the trial of the two AI checks on the site (tools/check-trial, whose trial.ts says what it judges).
// Linux, Node v26.8.2, run by the operator as root. Node built-ins only: this file is installed in the root-owned operator
// directory, which has no node_modules of its own. Run it from the NEW release's own folder, right after that release
// serves (MAIN-SITE.md part 2.3, CHECKTRIAL):
//
//   check-trial.mjs <label> [--only=publication | --only=question] [--confirm]
//
// Plain words: the trial asks the real judge, through the Anthropic gate, the made-up cases of the two checks' newest rule,
// exactly as the API of release <label> asks it, and prints a table and a verdict. This file only sets it up, in the style of
// settings-version.mjs's check:
//   1. the lock's pinned API entry of <label> (prestart.mjs loadPinnedRelease: its folder and its unit's pinned identity),
//      and, before any of that release's code runs, the release guard (release-guard.mjs: the pinned manifest byte for
//      byte, and the loader and the trial's two files root-only up to `/`);
//   2. the release's api-<label>.env (root's, 0640, the API's group), of which it takes two lines and nothing else: the gate
//      part, PREVIEW_PROVIDER_TEST_CONFIG_JSON (the gate sockets and the scope: what the API's route to the gate is built
//      from), and REGISTER_VERSION. No key, password or address of that file leaves this process, and the trial never sees
//      the file;
//   3. the two check deadlines' register rows at that version (publicationCheckPolicy, questionCheckPolicy), which the API
//      reads at its start: read-only, in a READ ONLY transaction, as postgres over the server's own socket (the release
//      table's psql, release-table.mjs psqlArgv). The register is the site's settings, never a person's data;
//   4. the trial, from the release's own API folder, as the API's pinned identity (setpriv, no new privileges), so the gate,
//      which admits only its GO's allowed_peer_uids, admits it as it admits the API. Its environment is PATH, locale, TZ
//      and tsx's no-cache (so nothing is written for the loader) alone; the gate part and the two rows reach it on stdin,
//      never on a command line. Its output goes straight to this process's stdout, line by line, as it judges.
//
// Nothing here writes a file or a row. Exit codes: the trial's (0 PASS, 1 FAIL, 2 NOT STARTED, 3 STOPPED); a refusal here,
// before the trial, is 2 (nothing was called), and a trial that ran past its time limit is 3. A refusal here prints one
// plain `CHECK TRIAL: NOT STARTED: …` line on stdout and one JSON line on stderr, each naming a code, never a value.
import { pathToFileURL } from 'node:url';
import { readEnvironmentFile } from '../../preview-auth-dev/v1/environment.mjs';
import { LAYOUT, RELEASE_LABEL, envPathFor, logLine, runBounded } from './common.mjs';
import { loadPinnedRelease } from './prestart.mjs';
import { verifyReleaseForImport } from './release-guard.mjs';
import { psqlArgv } from './release-table.mjs';
import { TSX_LOADER, checkHalfEnvironment } from './settings-version.mjs';

/** The trial's command and core inside a release's engine folder. */
export const TRIAL_ENTRY = 'tools/check-trial/cli.ts';
export const TRIAL_IMPORTS = Object.freeze([TSX_LOADER, TRIAL_ENTRY, 'tools/check-trial/trial.ts']);
/** The two lines of the API's env file the trial needs; nothing else of it is read on. */
export const GATE_PART_KEY = 'PREVIEW_PROVIDER_TEST_CONFIG_JSON';
export const REGISTER_VERSION_KEY = 'REGISTER_VERSION';
/**
 * The longest the trial may take: every call at its whole time limit (the publication check's at most 60 s plus the gate's
 * 60 s slot wait, the question check's at most 15 s plus the same), 16 + 252 calls, is under 5 h 50 min. Past this the
 * trial is stopped, and says nothing more.
 */
export const TRIAL_TIMEOUT_MS = 6 * 60 * 60 * 1000;
const POLICIES_TIMEOUT_MS = 15_000;
const MAX_OUTPUT_BYTES = 64 * 1024;
const VERSION = /^[1-9][0-9]{0,15}$/;
const CODE = /^[A-Z][A-Z0-9_]{0,63}$/;
const FLAGS = Object.freeze(['--only=publication', '--only=question', '--confirm']);

/**
 * The register rows, fixed text, the version only as a psql variable after its pattern check. One line of JSON:
 * {"publication": {"value": …, "source": "…"} | null, "question": … | null}.
 */
export const POLICIES_SQL = [
  "SET statement_timeout = '10s';",
  "SET lc_messages = 'C';",
  'BEGIN READ ONLY;',
  "SELECT json_build_object("
    + "'publication', (SELECT json_build_object('value', value_json, 'source', source_ref) FROM register.register_row WHERE register_version = :'register_version' AND row_key = 'publicationCheckPolicy'), "
    + "'question', (SELECT json_build_object('value', value_json, 'source', source_ref) FROM register.register_row WHERE register_version = :'register_version' AND row_key = 'questionCheckPolicy'))::text;",
  'COMMIT;',
  ''
].join('\n');

/** What a refusal here says, in plain words; a code with no line here says only its code. */
export const REFUSAL_WORDS = Object.freeze({
  ARGUMENTS_REFUSED: 'usage: check-trial.mjs <label> [--only=publication | --only=question] [--confirm]',
  ACTOR_REFUSED: 'it runs on the server, as root',
  RELEASE_LOCK_RELEASE_MISSING: 'the lock pins no such release',
  RELEASE_IDENTITY_UNREAD: 'the lock gives the release\'s API no identity other than root',
  RELEASE_UNVERIFIED: 'the release\'s files are not the ones pinned and checked: nothing of it was run',
  ENVIRONMENT_UNREADABLE: 'the release\'s api file cannot be read as root\'s 0640 file in the API\'s group',
  GATE_PART_MISSING: `the release's api file has no ${GATE_PART_KEY} line: no gate to judge through`,
  REGISTER_VERSION_UNREAD: `the release's api file has no ${REGISTER_VERSION_KEY} line the trial can read`,
  POLICIES_UNREADABLE: 'the two checks\' deadline rows could not be read at the api file\'s register version'
});

class CheckTrialLaunchRefusal extends Error { constructor(code) { super(code); this.name = 'CheckTrialLaunchRefusal'; this.code = code; } }
const refuse = code => { throw new CheckTrialLaunchRefusal(code); };
const codeOf = error => (typeof error?.code === 'string' && CODE.test(error.code) ? error.code : 'UNEXPECTED');
const finished = result => Boolean(result) && !result.error && !result.timedOut && !result.overflow && Number.isInteger(result.code);

/** `<label>`, then each flag at most once, `--only` once at most. */
export function parseArguments(argv) {
  const [label, ...flags] = Array.isArray(argv) ? argv : [];
  if (typeof label !== 'string' || !RELEASE_LABEL.test(label)) refuse('ARGUMENTS_REFUSED');
  if (!flags.every(flag => FLAGS.includes(flag)) || new Set(flags).size !== flags.length
    || flags.filter(flag => flag.startsWith('--only=')).length > 1) refuse('ARGUMENTS_REFUSED');
  return Object.freeze({ label, flags: Object.freeze([...flags]) });
}

/**
 * setpriv --reuid=<uid> --regid=<gid> --init-groups --inh-caps=-all --no-new-privs -- <node> --import=<tsx loader> <engine>/<trial entry> <flags…>
 * The API's pinned identity (settings-version.mjs checkHalfArgv's rule): the user's own groups, no capability, no new privilege.
 */
export function trialArgv({ layout, nodePath, engine, identity, flags }) {
  if (!Number.isSafeInteger(identity?.uid) || identity.uid < 1 || !Number.isSafeInteger(identity?.gid) || identity.gid < 1) refuse('RELEASE_IDENTITY_UNREAD');
  return [layout.setpriv, `--reuid=${identity.uid}`, `--regid=${identity.gid}`, '--init-groups', '--inh-caps=-all', '--no-new-privs', '--',
    nodePath, `--import=${pathToFileURL(`${engine}/${TSX_LOADER}`).href}`, `${engine}/${TRIAL_ENTRY}`, ...flags];
}
/** The trial's environment: PATH, locale, TZ and tsx's no-cache only (settings-version.mjs's, given no env file values). */
export const trialEnvironment = nodePath => checkHalfEnvironment({}, nodePath);

/** The two register rows at `version`, read-only; refuses POLICIES_UNREADABLE unless both are there. */
export async function readCheckPolicies({ version, layout = LAYOUT, run = runBounded }) {
  if (typeof version !== 'string' || !VERSION.test(version)) refuse('REGISTER_VERSION_UNREAD');
  let result;
  try {
    result = await run(psqlArgv(layout, [['register_version', version]]), { env: {}, stdin: Buffer.from(POLICIES_SQL, 'utf8'), timeoutMs: POLICIES_TIMEOUT_MS, maxOutputBytes: MAX_OUTPUT_BYTES });
  } catch { refuse('POLICIES_UNREADABLE'); }
  if (!finished(result) || result.code !== 0 || !Buffer.isBuffer(result.stdout)) refuse('POLICIES_UNREADABLE');
  const lines = result.stdout.toString('utf8').split('\n').filter(Boolean);
  let value = null;
  try { value = lines.length === 1 ? JSON.parse(lines[0]) : null; } catch { value = null; }
  const row = name => {
    const found = value?.[name];
    return found !== null && typeof found === 'object' && !Array.isArray(found) && Object.hasOwn(found, 'value') && typeof found.source === 'string'
      ? Object.freeze({ value: found.value, source: found.source }) : refuse('POLICIES_UNREADABLE');
  };
  return Object.freeze({ publication: row('publication'), question: row('question') });
}

/** The dependencies with the server's defaults; tests replace them. */
function withDefaults(layout, deps) {
  const run = deps.run ?? runBounded;
  return {
    run,
    nodePath: deps.nodePath ?? process.execPath,
    stdoutFd: deps.stdoutFd ?? 1,
    loadPinned: deps.loadPinned ?? (({ service, label }) => loadPinnedRelease({ service, label, layout })),
    guard: deps.guard ?? verifyReleaseForImport,
    // A per-release env file: root-owned 0640 with the service's group (deploy/preview-auth-dev/v1/README.md).
    readEnvironment: deps.readEnvironment ?? ((path, serviceGid) => readEnvironmentFile(path, { root: layout.nativePlanRoot, uid: layout.ownerUid ?? 0, gid: serviceGid, mode: 0o640 })),
    readPolicies: deps.readPolicies ?? (version => readCheckPolicies({ version, layout, run }))
  };
}

/** Steps 1 to 4 of the header; resolves the trial's exit code. */
export async function runCheckTrial({ label, flags, layout = LAYOUT, deps = {} }) {
  const io = withDefaults(layout, deps);
  const pinned = await io.loadPinned({ service: 'api', label });
  const entry = pinned?.entry;
  if (typeof entry?.sourceRoot !== 'string') refuse('RELEASE_LOCK_RELEASE_MISSING');
  const identity = { uid: entry.serviceUid, gid: entry.serviceGid };
  if (!Number.isSafeInteger(identity.uid) || identity.uid < 1 || !Number.isSafeInteger(identity.gid) || identity.gid < 1) refuse('RELEASE_IDENTITY_UNREAD');
  const engine = `${entry.sourceRoot}/dialectical-engine`;
  try {
    await io.guard({ plan: pinned.plan, role: 'api', importPaths: TRIAL_IMPORTS.map(path => `${engine}/${path}`) });
  } catch { refuse('RELEASE_UNVERIFIED'); }
  let values;
  try { values = await io.readEnvironment(envPathFor(layout, 'api', label), identity.gid); } catch { refuse('ENVIRONMENT_UNREADABLE'); }
  const gatePart = values?.[GATE_PART_KEY];
  if (typeof gatePart !== 'string' || gatePart === '') refuse('GATE_PART_MISSING');
  const version = values?.[REGISTER_VERSION_KEY];
  if (typeof version !== 'string' || !VERSION.test(version)) refuse('REGISTER_VERSION_UNREAD');
  const policies = await io.readPolicies(version);
  const handOver = Buffer.from(JSON.stringify({ previewConfig: gatePart, policies }), 'utf8');
  const result = await io.run(trialArgv({ layout, nodePath: io.nodePath, engine, identity, flags }),
    { cwd: engine, env: trialEnvironment(io.nodePath), stdin: handOver, stdoutFd: io.stdoutFd, timeoutMs: TRIAL_TIMEOUT_MS, maxOutputBytes: MAX_OUTPUT_BYTES });
  if (result?.timedOut) return Object.freeze({ code: 3, reason: 'TRIAL_TIMED_OUT' });
  if (!finished(result) || ![0, 1, 2, 3].includes(result.code)) return Object.freeze({ code: 3, reason: 'TRIAL_ENDED_UNREAD' });
  return Object.freeze({ code: result.code, reason: null });
}

/** The command; returns its exit code. */
export async function main(argv, { platform = process.platform, uid = process.getuid?.(), layout = LAYOUT, deps = {}, stdout = process.stdout, stderr = process.stderr } = {}) {
  let args = null;
  try {
    args = parseArguments(argv);
    if (platform !== 'linux' || uid !== 0) refuse('ACTOR_REFUSED');
    const outcome = await runCheckTrial({ label: args.label, flags: args.flags, layout, deps });
    if (outcome.reason !== null) {
      // The trial said nothing more: say why it ended, by code (its table so far is above).
      stdout.write(`CHECK TRIAL: STOPPED: ${outcome.reason === 'TRIAL_TIMED_OUT' ? 'it ran past its time limit' : 'it ended without its last line'}; nothing more was sent\n`);
      logLine(stderr, { event: 'PREVIEW_CHECK_TRIAL_STOPPED', label: args.label, reason: outcome.reason });
    }
    return outcome.code;
  } catch (error) {
    const code = codeOf(error);
    stdout.write(`CHECK TRIAL: NOT STARTED: ${Object.hasOwn(REFUSAL_WORDS, code) ? REFUSAL_WORDS[code] : code}; nothing was called\n`);
    logLine(stderr, { event: 'PREVIEW_CHECK_TRIAL_REFUSED', ...(args?.label ? { label: args.label } : {}), reason: code });
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
