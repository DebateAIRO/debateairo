// Root's launcher for the trial of the two AI checks (deploy/preview-lifecycle/v1/check-trial.mjs): what it reads, what it
// runs and as whom, and what it refuses. Fake runners only: no server, no database, no gate, no AI call. Values are made up.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
const launcher = await import('../../deploy/' + 'preview-lifecycle/v1/check-trial.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');
const settings = await import('../../deploy/' + 'preview-lifecycle/v1/settings-version.mjs');

const { GATE_PART_KEY, POLICIES_SQL, TRIAL_ENTRY, TRIAL_IMPORTS, TRIAL_TIMEOUT_MS, main, parseArguments, readCheckPolicies } = launcher;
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
const result = (code: number | null, stdout = '', extra: Partial<Result> = {}): Result =>
  ({ code, signal: null, error: undefined, timedOut: false, overflow: false, stdout: Buffer.from(stdout), stderr: Buffer.alloc(0), ...extra });
type Call = { argv: string[]; opts: { cwd?: string; env: Record<string, string>; stdin?: Buffer; stdoutFd?: number; timeoutMs: number; maxOutputBytes: number } };

/** A fake server: the lock's API entry, the guard, the API file, the database's two rows and the trial's exit. */
function host(options: Partial<{ trial: Result; rows: string; guardFails: boolean; file: Record<string, string> | null; identity: typeof API }> = {}) {
  const calls: Call[] = [], guarded: string[][] = [];
  const deps = {
    nodePath: NODE,
    run: async (argv: string[], opts: Call['opts']) => {
      calls.push({ argv, opts });
      if (argv[0] === LAYOUT.runuser) return result(0, options.rows ?? `${JSON.stringify(ROWS)}\n`);
      if (argv[0] === LAYOUT.setpriv) return options.trial ?? result(0);
      throw new Error(`unexpected ${argv.join(' ')}`);
    },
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
  return { deps, calls, guarded };
}
async function launch(argv: string[], options: Parameters<typeof host>[0] = {}, platform = 'linux', uid = 0) {
  const server = host(options);
  const out: string[] = [], err: string[] = [];
  const code = await main(argv, { platform, uid, deps: server.deps, stdout: { write: (text: string) => out.push(text) }, stderr: { write: (text: string) => err.push(text) } });
  return { code, out: out.join(''), err: err.join(''), ...server };
}

describe('check-trial.mjs runs the trial from the release, as the API, with one line of the API file', () => {
  it('checks the release first, reads two lines of the API file and the two rows, then runs the trial as the API with nothing else', async () => {
    const { code, calls, guarded, out } = await launch([LABEL, '--confirm']);
    expect(code).toBe(0);
    expect(out).toBe('');
    // The guard covers the loader and the trial's two files, before anything of the release runs.
    expect(guarded).toEqual([['api', ...TRIAL_IMPORTS.map((path: string) => `${ENGINE}/${path}`)]]);
    expect(TRIAL_IMPORTS).toEqual([settings.TSX_LOADER, 'tools/check-trial/cli.ts', 'tools/check-trial/trial.ts']);
    expect(calls).toHaveLength(2);
    const [rows, trial] = calls as [Call, Call];
    // The rows: postgres's own psql over the server's socket, the version as a variable, read-only.
    expect(rows.argv.slice(0, 4)).toEqual([LAYOUT.runuser, '-u', 'postgres', '--']);
    expect(rows.argv).toContain('register_version=21');
    expect(rows.opts.env).toEqual({});
    expect(rows.opts.stdin!.toString('utf8')).toBe(POLICIES_SQL);
    // The trial: the API's pinned identity, no capability, no new privilege, from the release's own folder.
    expect(trial.argv).toEqual([LAYOUT.setpriv, '--reuid=994', '--regid=993', '--init-groups', '--inh-caps=-all', '--no-new-privs', '--',
      NODE, `--import=${pathToFileURL(`${ENGINE}/node_modules/tsx/dist/loader.mjs`).href}`, `${ENGINE}/${TRIAL_ENTRY}`, '--confirm']);
    expect(trial.opts.cwd).toBe(ENGINE);
    expect(trial.opts.env).toEqual({ PATH: '/opt/debateai-toolchain/node-v26.8.2-linux-x64/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC', TSX_DISABLE_CACHE: '1' });
    expect([trial.opts.stdoutFd, trial.opts.timeoutMs]).toEqual([1, TRIAL_TIMEOUT_MS]);
    // stdin: the gate part and the two rows, nothing else of the API file.
    expect(JSON.parse(trial.opts.stdin!.toString('utf8'))).toEqual({ previewConfig: GATE_PART, policies: ROWS });
    const handed = `${trial.opts.stdin!.toString('utf8')}${trial.argv.join(' ')}${JSON.stringify(trial.opts.env)}`;
    for (const [key, value] of Object.entries(API_FILE)) {
      if (key === GATE_PART_KEY) continue;
      expect(handed, key).not.toContain(key);
      if (key !== 'REGISTER_VERSION' && key !== 'NODE_ENV') expect(handed, key).not.toContain(value);
    }
  });

  it('passes the flags on as given, and without --confirm the trial is asked to look only', async () => {
    const look = await launch([LABEL]);
    expect(look.calls[1]!.argv.at(-1)).toBe(`${ENGINE}/${TRIAL_ENTRY}`);
    const one = await launch([LABEL, '--only=question', '--confirm']);
    expect(one.calls[1]!.argv.slice(-2)).toEqual(['--only=question', '--confirm']);
  });

  it.each([[0], [1], [2], [3]])('ends with the trial\'s own exit code %i', async (exit) => {
    const { code, out } = await launch([LABEL, '--confirm'], { trial: result(exit) });
    expect(code).toBe(exit);
    expect(out).toBe('');
  });

  it('a trial past its time limit, or one that ended without its exit, is stopped: 3, and says so', async () => {
    const late = await launch([LABEL, '--confirm'], { trial: result(null, '', { timedOut: true }) });
    expect(late.code).toBe(3);
    expect(late.out).toBe('CHECK TRIAL: STOPPED: it ran past its time limit; nothing more was sent\n');
    expect(JSON.parse(late.err)).toEqual({ event: 'PREVIEW_CHECK_TRIAL_STOPPED', label: LABEL, reason: 'TRIAL_TIMED_OUT' });
    const odd = await launch([LABEL, '--confirm'], { trial: result(7) });
    expect(odd.code).toBe(3);
    expect(odd.out).toBe('CHECK TRIAL: STOPPED: it ended without its last line; nothing more was sent\n');
  });
});

describe('check-trial.mjs refuses before the trial, and then nothing of the release runs', () => {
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
    ['two --only flags', [LABEL, '--only=question', '--only=publication'], {}, 'linux', 0, 'ARGUMENTS_REFUSED',
      'usage: check-trial.mjs <label> [--only=publication | --only=question] [--confirm]', 0],
    ['a flag it does not know', [LABEL, '--yes'], {}, 'linux', 0, 'ARGUMENTS_REFUSED',
      'usage: check-trial.mjs <label> [--only=publication | --only=question] [--confirm]', 0]
  ] as const)('%s', async (_name, argv, options, platform, uid, reason, words, psqlCalls) => {
    const { code, out, err, calls } = await launch([...argv], options, platform, uid);
    expect(code).toBe(2);
    expect(out).toBe(`CHECK TRIAL: NOT STARTED: ${words}; nothing was called\n`);
    expect(JSON.parse(err)).toMatchObject({ event: 'PREVIEW_CHECK_TRIAL_REFUSED', reason });
    // No trial ran; at most the read-only rows were asked.
    expect(calls.filter(call => call.argv[0] === LAYOUT.setpriv)).toEqual([]);
    expect(calls).toHaveLength(psqlCalls);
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
    expect(POLICIES_SQL).toContain("row_key = 'publicationCheckPolicy'");
    expect(POLICIES_SQL).toContain("row_key = 'questionCheckPolicy'");
    await expect(readCheckPolicies({ version: '21; DROP', run: async () => result(0) })).rejects.toMatchObject({ code: 'REGISTER_VERSION_UNREAD' });
    await expect(readCheckPolicies({ version: '21', run: async () => result(0, 'not json\n') })).rejects.toMatchObject({ code: 'POLICIES_UNREADABLE' });
    await expect(readCheckPolicies({ version: '21', run: async () => result(1, '') })).rejects.toMatchObject({ code: 'POLICIES_UNREADABLE' });
    expect(await readCheckPolicies({ version: '21', run: async () => result(0, `${JSON.stringify(ROWS)}\n`) })).toEqual(ROWS);
  });

  it('writes nothing: the file has no way to write a file, a folder or a row', () => {
    const source = readFileSync(join(FOLDER, 'check-trial.mjs'), 'utf8');
    expect(source).not.toMatch(/\b(atomicWrite|writeFile|appendFile|mkdir|ensureDirectory|rename|unlink|rm\(|createWriteStream|INSERT|UPDATE|DELETE)\b/u);
  });

  it('loads and refuses cleanly off the server, with no environment but PATH', () => {
    const run = spawnSync('/usr/bin/env', ['-i', 'PATH=/usr/sbin:/usr/bin:/sbin:/bin', process.execPath, join(FOLDER, 'check-trial.mjs'), LABEL, '--confirm'], { encoding: 'utf8' });
    expect(run.status).toBe(2);
    expect(run.stdout).toBe('CHECK TRIAL: NOT STARTED: it runs on the server, as root; nothing was called\n');
    expect(JSON.parse(run.stderr.trim())).toEqual({ event: 'PREVIEW_CHECK_TRIAL_REFUSED', label: LABEL, reason: 'ACTOR_REFUSED' });
  });

  it('is listed with the lifecycle\'s files, and its test with the tests', () => {
    const guide = readFileSync(join(FOLDER, 'README.md'), 'utf8');
    expect(guide.slice(guide.indexOf('## Files'), guide.indexOf('## Install (operator'))).toContain('check-trial.mjs');
    expect(guide).toContain('tests/unit/preview-check-trial.test.ts');
  });
});
