// Root's launcher for the trial of the two AI checks (deploy/preview-lifecycle/v1/check-trial.mjs): what it reads, what it
// runs and as whom, what it refuses, and how it reads a trial's end. Fake runners for the server's commands; real child
// processes for the ways a trial can end. No server, no database, no gate, no AI call. Values are made up.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
const launcher = await import('../../deploy/' + 'preview-lifecycle/v1/check-trial.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');
const settings = await import('../../deploy/' + 'preview-lifecycle/v1/settings-version.mjs');
const trialModule = await import('../../tools/check-trial/trial.js');

const { CHECK_TRIAL_LAUNCH_EXIT: EXIT, ENDED_WORDS, GATE_PART_KEY, POLICIES_SQL, TRIAL_ENTRY, TRIAL_IMPORTS, TRIAL_TIMEOUT_MS, main, parseArguments,
  readCheckPolicies, superviseTrial, trialOutcome } = launcher;
const LAYOUT = common.LAYOUT;
const FOLDER = join(import.meta.dirname, '../../deploy/preview-lifecycle/v1');
const NODE = '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin/node';
const LABEL = 'abc123def-r42-v1';
const ROOT = `/opt/debateai-v3-preview/releases/auth-dev-candidate-${LABEL}-api`;
const ENGINE = `${ROOT}/dialectical-engine`;
const API = { uid: 994, gid: 993 };
const GATE_PART = JSON.stringify({ deployment: 'v3-preview', budget_socket: '/run/debateai-v3-preview/deepinfra-budget-v3.sock',
  anthropic_budget_socket: '/run/debateai-v3-preview/anthropic-budget-v1.sock', requested_thinking_level: 'high', scope_id: 'preview-team-fixture' });
// The API file holds much more than the trial needs; none of it may reach the trial. Secrets are built from pieces.
const API_FILE = {
  NODE_ENV: 'production', REGISTER_VERSION: '21', [GATE_PART_KEY]: GATE_PART,
  DATABASE_URL: ['postgres://api', 'not-a-real-password@db/x'].join(':'), NETOPIA_API_KEY_PATH: '/etc/made-up/netopia.key',
  MAIL_FROM: 'noreply@example.test', PUBLIC_APP_URL: 'https://v3-preview.example.test'
};
const ROWS = { publication: { value: { kind: 'PUBLICATION_CHECK_POLICY', deadline_ms: 60000 }, source: 'code-owned' },
  question: { value: { kind: 'QUESTION_CHECK_POLICY', deadline_ms: 15000 }, source: 'code-owned' } };

type Result = { code: number | null; signal: null; error: undefined; timedOut: boolean; overflow: boolean; stdout: Buffer; stderr: Buffer };
const result = (code: number | null, stdout = ''): Result =>
  ({ code, signal: null, error: undefined, timedOut: false, overflow: false, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0) });
type Ended = { code: number | null; signal: string | null; timedOut: boolean; stages: string[]; lastLine: string | null };
type Supervised = { argv: string[]; opts: { cwd: string; env: Record<string, string>; stdin: Buffer } };
const ended = (code: number | null, lastLine: string | null, stages: string[] = ['LOADED', 'IMPORTED', 'RUNNING'], timedOut = false): Ended =>
  ({ code, signal: null, timedOut, stages, lastLine });

/** A fake server: the lock's API entry, the guard, the API file, the database's two rows and how the trial ends. */
function host(options: Partial<{ trial: Ended; rows: string; guardFails: boolean; file: Record<string, string> | null; identity: typeof API }> = {}) {
  const runs: string[][] = [], supervised: Supervised[] = [], guarded: string[][] = [];
  const deps = {
    nodePath: NODE,
    run: async (argv: string[]) => {
      runs.push(argv);
      if (argv[0] === LAYOUT.runuser) return result(0, options.rows ?? `${JSON.stringify(ROWS)}\n`);
      throw new Error(`unexpected ${argv.join(' ')}`);
    },
    supervise: async (argv: string[], opts: Supervised['opts']) => { supervised.push({ argv, opts }); return options.trial ?? ended(0, 'CHECK TRIAL: PASS'); },
    loadPinned: async ({ service, label }: { service: string; label: string }) => {
      expect([service, label]).toEqual(['api', LABEL]);
      const identity = options.identity ?? API;
      return { entry: { sourceRoot: ROOT, serviceUid: identity.uid, serviceGid: identity.gid }, plan: { sourceRoot: ROOT } };
    },
    guard: async ({ importPaths, role }: { importPaths: string[]; role: string }) => {
      guarded.push([role, ...importPaths]);
      if (options.guardFails) throw Object.assign(new Error('RELEASE_PATH_NOT_ROOT_ONLY'), { code: 'RELEASE_PATH_NOT_ROOT_ONLY' });
    },
    readEnvironment: async (path: string, gid: number) => {
      expect([path, gid]).toEqual([`/etc/debateai-v3-preview/auth-dev-v1/api-${LABEL}.env`, API.gid]);
      if (options.file === null) throw Object.assign(new Error('PREVIEW_ENVIRONMENT_REFUSED'), { code: 'PREVIEW_ENVIRONMENT_REFUSED' });
      return options.file ?? API_FILE;
    }
  };
  return { deps, runs, supervised, guarded };
}
async function launch(argv: string[], options: Parameters<typeof host>[0] = {}, platform = 'linux', uid = 0) {
  const server = host(options);
  const out: string[] = [], err: string[] = [];
  const code = await main(argv, { platform, uid, deps: server.deps, stdout: { write: (text: string) => out.push(text) }, stderr: { write: (text: string) => err.push(text) } });
  return { code, out: out.join(''), err: err.join(''), ...server };
}

describe('check-trial.mjs runs the trial from the release, as the API, with two lines of the API file', () => {
  it('checks the release first, reads two lines of the API file and the two rows, then runs the trial as the API with nothing else', async () => {
    const { code, supervised, runs, guarded, out } = await launch([LABEL, '--confirm']);
    expect(code).toBe(EXIT.PASS);
    expect(out).toBe('');
    // The guard covers the loader and the trial's three files, before anything of the release runs.
    expect(guarded).toEqual([['api', ...TRIAL_IMPORTS.map((path: string) => `${ENGINE}/${path}`)]]);
    expect(TRIAL_IMPORTS).toEqual([settings.TSX_LOADER, 'tools/check-trial/start.ts', 'tools/check-trial/cli.ts', 'tools/check-trial/trial.ts']);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.slice(0, 4)).toEqual([LAYOUT.runuser, '-u', 'postgres', '--']);
    expect(runs[0]).toContain('register_version=21');
    expect(supervised).toHaveLength(1);
    const trial = supervised[0]!;
    expect(trial.argv).toEqual([LAYOUT.setpriv, '--reuid=994', '--regid=993', '--init-groups', '--inh-caps=-all', '--no-new-privs', '--',
      NODE, `--import=${pathToFileURL(`${ENGINE}/node_modules/tsx/dist/loader.mjs`).href}`, `${ENGINE}/${TRIAL_ENTRY}`, '--confirm']);
    expect(trial.opts.cwd).toBe(ENGINE);
    expect(trial.opts.env).toEqual({ PATH: '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC', TSX_DISABLE_CACHE: '1' });
    expect(JSON.parse(trial.opts.stdin.toString('utf8'))).toEqual({ previewConfig: GATE_PART, policies: ROWS });
    const handed = `${trial.opts.stdin.toString('utf8')}${trial.argv.join(' ')}${JSON.stringify(trial.opts.env)}`;
    for (const [key, value] of Object.entries(API_FILE)) {
      if (key === GATE_PART_KEY) continue;
      expect(handed, key).not.toContain(key);
      if (key !== 'REGISTER_VERSION' && key !== 'NODE_ENV') expect(handed, key).not.toContain(value);
    }
  });

  it('passes the flags on as given', async () => {
    const one = await launch([LABEL, '--only=question', '--from=question:3-ro', '--confirm']);
    expect(one.supervised[0]!.argv.slice(-3)).toEqual(['--only=question', '--from=question:3-ro', '--confirm']);
    const look = await launch([LABEL, '--cases=publication:49-en,question:2-ro']);
    expect(look.supervised[0]!.argv.at(-1)).toBe('--cases=publication:49-en,question:2-ro');
  });

  it('its exit codes are the trial\'s, none of them one Node uses by itself, and they are the trial\'s own numbers', () => {
    expect(EXIT).toEqual({ PASS: 0, FAIL: 20, NOT_STARTED: 21, STOPPED: 22, ENDED: 23 });
    expect(trialModule.CHECK_TRIAL_EXIT).toEqual({ PASS: 0, FAIL: 20, NOT_STARTED: 21, STOPPED: 22 });
  });
});

describe('the trial\'s end counts only when its own last line says it', () => {
  it.each([
    ['PASS', ended(0, 'CHECK TRIAL: PASS'), EXIT.PASS, null],
    ['PASS of a continued run', ended(0, 'CHECK TRIAL: PASS (for the cases of this run; the earlier run\'s rows count too)'), EXIT.PASS, null],
    ['FAIL', ended(20, 'CHECK TRIAL: FAIL'), EXIT.FAIL, null],
    ['NOT STARTED', ended(21, 'CHECK TRIAL: NOT STARTED: nothing was called; run it again with --confirm, after the owner\'s yes', ['LOADED', 'IMPORTED']), EXIT.NOT_STARTED, null],
    ['STOPPED', ended(22, 'CHECK TRIAL: STOPPED: the gate will not serve more now: …; to continue: --from=question:3-ro'), EXIT.STOPPED, null],
    ['NOT FINISHED', ended(22, 'CHECK TRIAL: NOT FINISHED: every answer held, but some calls got no answer; ask again …'), EXIT.STOPPED, null],
    ['a crash that exits 1 with no stage line: node or the loader', ended(1, null, []), EXIT.ENDED, 'TRIAL_LOADER_FAILED'],
    ['a crash after LOADED: the trial\'s code', ended(1, null, ['LOADED']), EXIT.ENDED, 'TRIAL_IMPORT_FAILED'],
    ['a crash after IMPORTED: while setting up', ended(1, null, ['LOADED', 'IMPORTED']), EXIT.ENDED, 'TRIAL_SETUP_FAILED'],
    ['a crash after RUNNING, with rows above', ended(1, '| 3 | en | a phone number | … | yes |'), EXIT.ENDED, 'TRIAL_FAILED_WHILE_CALLING'],
    ['the FAIL line with Node\'s own code 1', ended(1, 'CHECK TRIAL: FAIL'), EXIT.ENDED, 'TRIAL_FAILED_WHILE_CALLING'],
    ['code 20 without the FAIL line', ended(20, 'VERDICT'), EXIT.ENDED, 'TRIAL_FAILED_WHILE_CALLING'],
    ['the PASS line with another code', ended(22, 'CHECK TRIAL: PASS'), EXIT.ENDED, 'TRIAL_FAILED_WHILE_CALLING'],
    ['a trial past its time limit, even with its last line', ended(22, 'CHECK TRIAL: STOPPED: a person asked it to stop; …', ['LOADED', 'IMPORTED', 'RUNNING'], true), EXIT.ENDED, 'TRIAL_TIMED_OUT']
  ] as const)('%s', async (_name, trial, code, reason) => {
    expect(trialOutcome(trial)).toEqual({ code, reason });
    const run = await launch([LABEL, '--confirm'], { trial });
    expect(run.code).toBe(code);
    if (reason === null) expect(run.out).toBe('');
    else {
      expect(run.out).toBe(`CHECK TRIAL: ENDED WITHOUT ITS LAST LINE: ${ENDED_WORDS[reason]} (${reason})\n`);
      expect(JSON.parse(run.err)).toEqual({ event: 'PREVIEW_CHECK_TRIAL_ENDED', label: LABEL, reason });
    }
  });
});

describe('superviseTrial runs a real child, passes its lines on as they come, keeps its stage lines, and never shows its errors', () => {
  const script = (source: string) => [process.execPath, '--input-type=module', '-e', source];
  const supervise = (source: string, extra: Record<string, unknown> = {}) => {
    const out: string[] = [];
    return superviseTrial(script(source), { cwd: '/', env: { PATH: '/usr/bin:/bin' }, stdin: Buffer.from('{}'), write: (text: string) => out.push(text), signals: [], ...extra })
      .then((value: Ended) => ({ ...value, out: out.join('') }));
  };
  const SECRET = ['made-up', 'secret-in-an-error'].join('-');

  it('a loader that does not load: Node ends with 1 and no stage line', async () => {
    const out: string[] = [];
    const value = await superviseTrial([process.execPath, '--import=/nonexistent/loader.mjs', '-e', 'console.log("never")'],
      { cwd: '/', env: { PATH: '/usr/bin:/bin' }, stdin: Buffer.alloc(0), write: (text: string) => out.push(text), signals: [] });
    expect([value.code, value.stages, out.join('')]).toEqual([1, [], '']);
    expect(trialOutcome(value).reason).toBe('TRIAL_LOADER_FAILED');
  });

  it('an import that fails, a failure while setting up, and an unhandled rejection while calling: each by its stage, none of its error shown', async () => {
    const imported = await supervise(`process.stdout.write("CHECK_TRIAL_STAGE LOADED\\n"); await import("/nonexistent/${SECRET}.js");`);
    expect([imported.code, trialOutcome(imported).reason, imported.out]).toEqual([1, 'TRIAL_IMPORT_FAILED', '']);
    const setup = await supervise(`process.stdout.write("CHECK_TRIAL_STAGE LOADED\\nCHECK_TRIAL_STAGE IMPORTED\\n"); throw new Error("${SECRET}");`);
    expect([setup.code, trialOutcome(setup).reason, setup.out]).toEqual([1, 'TRIAL_SETUP_FAILED', '']);
    const calling = await supervise(`process.stdout.write("CHECK_TRIAL_STAGE LOADED\\nCHECK_TRIAL_STAGE IMPORTED\\nCHECK TRIAL: plan\\nCHECK_TRIAL_STAGE RUNNING\\n| 45 | en | a topic | passes | ALLOW | yes |\\n");
      process.stderr.write("${SECRET}\\n"); Promise.reject(new Error("${SECRET}"));`);
    expect([calling.code, trialOutcome(calling).reason]).toEqual([1, 'TRIAL_FAILED_WHILE_CALLING']);
    expect(calling.out).toBe('CHECK TRIAL: plan\n| 45 | en | a topic | passes | ALLOW | yes |\n');
    expect(calling.lastLine).toBe('| 45 | en | a topic | passes | ALLOW | yes |');
    for (const value of [imported, setup, calling]) expect(value.out).not.toContain(SECRET);
  });

  it('a person\'s stop reaches the trial as one SIGTERM, and the trial\'s own stop line ends it', async () => {
    const handlers: Array<() => void> = [];
    const value = await supervise(`process.on("SIGTERM", () => { process.stdout.write("CHECK TRIAL: STOPPED: a person asked it to stop; to continue: --from=question:2-en\\n"); process.exit(22); });
      process.stdout.write("CHECK_TRIAL_STAGE RUNNING\\nready\\n"); setInterval(() => undefined, 1000);`,
    { signals: ['SIGINT'], onSignal: (_name: string, handler: () => void) => { handlers.push(handler); setTimeout(handler, 300); }, offSignal: () => undefined });
    expect(handlers).toHaveLength(1);
    expect(trialOutcome(value)).toEqual({ code: EXIT.STOPPED, reason: null });
  });

  it('past its time limit it is asked to stop, and killed if it does not', async () => {
    const polite = await supervise(`process.on("SIGTERM", () => { process.stdout.write("CHECK TRIAL: STOPPED: a person asked it to stop\\n"); process.exit(22); }); setInterval(() => undefined, 1000);`,
      { timeoutMs: 200 });
    expect([polite.timedOut, polite.code, trialOutcome(polite).reason]).toEqual([true, 22, 'TRIAL_TIMED_OUT']);
    const stubborn = await supervise('process.on("SIGTERM", () => undefined); setInterval(() => undefined, 1000);', { timeoutMs: 200, graceMs: 200 });
    expect([stubborn.timedOut, stubborn.signal]).toEqual([true, 'SIGKILL']);
    expect(TRIAL_TIMEOUT_MS).toBe(6 * 60 * 60 * 1000);
  });
});

describe('check-trial.mjs refuses before the trial (21), and then nothing of the release runs', () => {
  it.each([
    ['not on the server as root', [LABEL, '--confirm'], {}, 'darwin', 0, 'ACTOR_REFUSED', 'it runs on the server, as root', 0],
    ['not as root', [LABEL, '--confirm'], {}, 'linux', 1000, 'ACTOR_REFUSED', 'it runs on the server, as root', 0],
    ['a release whose files are not the pinned ones', [LABEL, '--confirm'], { guardFails: true }, 'linux', 0, 'RELEASE_UNVERIFIED',
      'the release\'s files are not the ones pinned and checked: nothing of it was run', 0],
    ['an API file it cannot read', [LABEL, '--confirm'], { file: null }, 'linux', 0, 'ENVIRONMENT_UNREADABLE',
      'the release\'s api file cannot be read as root\'s 0640 file in the API\'s group', 0],
    ['an API file without the gate part', [LABEL, '--confirm'], { file: { REGISTER_VERSION: '21' } }, 'linux', 0, 'GATE_PART_MISSING',
      `the release's api file has no ${GATE_PART_KEY} line: no gate to judge through`, 0],
    ['an API file without its register version', [LABEL, '--confirm'], { file: { [GATE_PART_KEY]: GATE_PART } }, 'linux', 0, 'REGISTER_VERSION_UNREAD',
      'the release\'s api file has no REGISTER_VERSION line the trial can read', 0],
    ['a version without one of the two rows', [LABEL, '--confirm'], { rows: `${JSON.stringify({ ...ROWS, question: null })}\n` }, 'linux', 0, 'POLICIES_UNREADABLE',
      'the two checks\' deadline rows could not be read at the api file\'s register version', 1],
    ['an API identity of root', [LABEL, '--confirm'], { identity: { uid: 0, gid: 0 } }, 'linux', 0, 'RELEASE_IDENTITY_UNREAD',
      'the lock gives the release\'s API no identity other than root', 0],
    ['two --only flags', [LABEL, '--only=question', '--only=publication'], {}, 'linux', 0, 'ARGUMENTS_REFUSED', launcher.REFUSAL_WORDS.ARGUMENTS_REFUSED, 0],
    ['--from and --cases together', [LABEL, '--from=question:1-en', '--cases=question:2-en'], {}, 'linux', 0, 'ARGUMENTS_REFUSED', launcher.REFUSAL_WORDS.ARGUMENTS_REFUSED, 0],
    ['a case in another form', [LABEL, '--from=question:1'], {}, 'linux', 0, 'ARGUMENTS_REFUSED', launcher.REFUSAL_WORDS.ARGUMENTS_REFUSED, 0],
    ['a flag it does not know', [LABEL, '--yes'], {}, 'linux', 0, 'ARGUMENTS_REFUSED', launcher.REFUSAL_WORDS.ARGUMENTS_REFUSED, 0]
  ] as const)('%s', async (_name, argv, options, platform, uid, reason, words, psqlCalls) => {
    const { code, out, err, runs, supervised } = await launch([...argv], options, platform, uid);
    expect(code).toBe(EXIT.NOT_STARTED);
    expect(out).toBe(`CHECK TRIAL: NOT STARTED: ${words}; nothing was called\n`);
    expect(JSON.parse(err)).toMatchObject({ event: 'PREVIEW_CHECK_TRIAL_REFUSED', reason });
    expect(supervised).toEqual([]);
    expect(runs).toHaveLength(psqlCalls);
  });

  it('takes a label and its flags, each at most once', () => {
    expect(parseArguments([LABEL])).toEqual({ label: LABEL, flags: [] });
    for (const argv of [[], ['Bad Label'], [LABEL, '--confirm', '--confirm'], ['--confirm', LABEL]]) expect(() => parseArguments(argv)).toThrow('ARGUMENTS_REFUSED');
  });
});

describe('what it reads and writes', () => {
  it('the rows: one read-only transaction of two fixed rows, the version only as a variable', async () => {
    expect(POLICIES_SQL).toContain('BEGIN READ ONLY;');
    expect(POLICIES_SQL).not.toMatch(/\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|GRANT|TRUNCATE|COPY)\b/u);
    expect(POLICIES_SQL.match(/:'register_version'/gu)).toHaveLength(2);
    await expect(readCheckPolicies({ version: '21; DROP', run: async () => result(0) })).rejects.toMatchObject({ code: 'REGISTER_VERSION_UNREAD' });
    await expect(readCheckPolicies({ version: '21', run: async () => result(0, 'not json\n') })).rejects.toMatchObject({ code: 'POLICIES_UNREADABLE' });
    await expect(readCheckPolicies({ version: '21', run: async () => result(1, '') })).rejects.toMatchObject({ code: 'POLICIES_UNREADABLE' });
    expect(await readCheckPolicies({ version: '21', run: async () => result(0, `${JSON.stringify(ROWS)}\n`) })).toEqual(ROWS);
  });

  it('writes nothing: the file has no way to write a file, a folder or a row', () => {
    const source = readFileSync(join(FOLDER, 'check-trial.mjs'), 'utf8');
    expect(source).not.toMatch(/\b(atomicWrite|writeFile|appendFile|mkdir|ensureDirectory|rename|unlink|createWriteStream|INSERT|UPDATE|DELETE)\b/u);
  });

  it('loads and refuses cleanly with no environment but PATH, as lc runs it from the operator folder', () => {
    const run = spawnSync('/usr/bin/env', ['-i', 'PATH=/usr/sbin:/usr/bin:/sbin:/bin', process.execPath, join(FOLDER, 'check-trial.mjs'), LABEL, '--confirm'], { encoding: 'utf8' });
    expect(run.status).toBe(EXIT.NOT_STARTED);
    expect(run.stdout).toBe('CHECK TRIAL: NOT STARTED: it runs on the server, as root; nothing was called\n');
    expect(JSON.parse(run.stderr.trim())).toEqual({ event: 'PREVIEW_CHECK_TRIAL_REFUSED', label: LABEL, reason: 'ACTOR_REFUSED' });
    // It loads only the lifecycle's own files and the preview-auth-dev helpers: all in the operator folder.
    const source = readFileSync(join(FOLDER, 'check-trial.mjs'), 'utf8');
    expect([...source.matchAll(/^import .* from '([^']+)';$/gmu)].map(match => match[1])).toEqual(['node:child_process', 'node:url',
      '../../preview-auth-dev/v1/environment.mjs', './common.mjs', './prestart.mjs', './release-guard.mjs', './release-table.mjs', './settings-version.mjs']);
  });

  it('is listed with the lifecycle\'s files, and its tests with the tests', () => {
    const guide = readFileSync(join(FOLDER, 'README.md'), 'utf8');
    expect(guide.slice(guide.indexOf('## Files'), guide.indexOf('## Install (operator'))).toContain('check-trial.mjs');
    for (const test of ['preview-check-trial', 'check-trial', 'check-trial-packets', 'check-trial-writes-nothing']) expect(guide).toContain(`tests/unit/${test}.test.ts`);
  });
});
