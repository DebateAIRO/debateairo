// Side-by-side spec §13 "Activating a settings version" (Task S15): the preview's root wiring,
// deploy/preview-lifecycle/v1/settings-version.mjs. Fake runners only: no server, no database, no gate, no AI call.
import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENGINE_ROW_REQUIRED } from '@debateai/register';
const settings = await import('../../deploy/' + 'preview-lifecycle/v1/settings-version.mjs');
const common = await import('../../deploy/' + 'preview-lifecycle/v1/common.mjs');

const { ACTIVE_PAIR_FAIL_LINE, CHECK_HINTS, GATE_CODE_FILES, GATE_HELPER_FILE, HALF_ENTRIES, OPERATOR_ENTRY, OPERATOR_IMPORTS, RECEIPT_SCHEMA, RELEASE_GATE_HELPER, REMAINING_SCRIPT, SEATABLE_ENV_SCHEMA,
  activateSettings, checkHalfArgv, checkSettingsGatesLive, checkSettingsVersion, gateHelperDifferences, gateSockets, hintFor, main, operatorArgv, operatorGroupGid,
  planSettingsForSwitch, readRemaining, remainingArgv, remainingEnvironment, seatableEnvironmentText, settingsStatus } = settings;
const operatorModule = await import('../../tools/settings-version/' + 'settings-operator.js');
const LAYOUT = common.LAYOUT;
const NODE = '/usr/local/lib/nodejs/bin/node';
// Keys are built from pieces (the secret scanner reads r<n>-<12 hex> as a key).
const OLD_KEY = ['r19', 'd50e33165a1b'].join('-');
const NEW_KEY = ['r20', '0123456789ab'].join('-');
const OLD = 'old-v1', NEW = 'new-v1';
const root = (label: string, service: string) => `/opt/debateai-v3-preview/releases/auth-dev-candidate-${label}-${service}`;
const engine = (label: string, service: string) => `${root(label, service)}/dialectical-engine`;
const loader = (label: string, service: string) => `--import=${pathToFileURL(`${engine(label, service)}/node_modules/tsx/dist/loader.mjs`).href}`;
const SNAPSHOT = 'c'.repeat(64);
const checkLine = (half: string, codes: string[] = [], key = NEW_KEY) =>
  `DEBATEAI_SETTINGS_CHECK ${JSON.stringify({ half, releaseKey: key, version: 21, verdict: codes.length ? 'FAIL' : 'PASS', codes, snapshotSha256: SNAPSHOT, checker: 'check-version-v1' })}`;
const ENV_VALUES: Record<string, Record<string, string>> = {
  runner: { NODE_ENV: 'production', RELEASE_KEY: NEW_KEY, DATABASE_URL: ['postgres://runner', 'pw@db/x'].join(':') },
  api: { NODE_ENV: 'production', RELEASE_KEY: NEW_KEY, DATABASE_URL: ['postgres://api', 'pw@db/x'].join(':'),
    PREVIEW_PROVIDER_TEST_CONFIG_JSON: JSON.stringify({ budget_socket: '/run/debateai-v3-preview/deepinfra-budget-v3.sock', anthropic_budget_socket: '/run/debateai-v3-preview/anthropic-budget-v1.sock',
      deployment: 'v3-preview', requested_thinking_level: 'high', scope_id: 'preview-team' }),
    // SA10: root hands the operator each declared target's model (the structure-repair model is seatable when served).
    PROVIDER_DISCOVERY_TARGETS_JSON: JSON.stringify([{ provider_ref: 'preview:fixture-a', model: 'zai-org/GLM-5.3-Flash' },
      { provider_ref: 'preview:fixture-b', model: 'zai-org/GLM-5.3-Flash' }, { provider_ref: 'preview:claude-haiku-5-5', model: 'claude-haiku-5-5' }]) }
};
/**
 * SA10 (addition D21, R65b): one gate code (the helper and the authority), installed in both gate folders, in each
 * release, and recorded by both GO files (helper_sha256, bridge_sha256).
 */
const HELPER = 'print("gate helper v3")\n';
const AUTHORITY = 'print("gate authority v3")\n';
const AUTHORITY_FILE = 'preview_budget_authority.py';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const gateFilesOf = (helper = HELPER, authority = AUTHORITY): Record<string, string> => Object.fromEntries([
  ...LAYOUT.gates.flatMap((gate: { folder: string; go: string }) => [[`${gate.folder}/${GATE_HELPER_FILE}`, helper], [`${gate.folder}/${AUTHORITY_FILE}`, authority],
    [gate.go, JSON.stringify({ helper_sha256: sha(helper), bridge_sha256: sha(authority) })]]),
  ...[OLD, NEW].flatMap(label => [[`${engine(label, 'api')}/${RELEASE_GATE_HELPER}`, helper], [`${engine(label, 'api')}/packages/providers/ops/${AUTHORITY_FILE}`, authority]])
]);
const IDS: Record<string, { uid: number; gid: number }> = { runner: { uid: 1201, gid: 1202 }, api: { uid: 1301, gid: 1302 } };

type Result = { code: number | null; signal: null; error: undefined | Error; timedOut: boolean; overflow: boolean; stdout: Buffer; stderr: Buffer };
const result = (stdout = '', code: number | null = 0, stderr = '', extra: Partial<Result> = {}): Result =>
  ({ code, signal: null, error: undefined, timedOut: false, overflow: false, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr), ...extra });
type Call = { argv: string[]; opts: { cwd?: string; env: Record<string, string>; timeoutMs: number; maxOutputBytes: number } };
type Options = Partial<{
  halves: Record<string, Result>;
  operator: (args: string[]) => Result;
  current: string | null;
  remaining: Record<string, string | null>;
  envFails: string[];
  existing: string[];
  // Fix round 1: the release guard (release-guard.mjs verifyReleaseForImport) refuses these source roots.
  guardFails: string[];
  // Fix round 1: the lock's API source root for a label (the operator's folder comes from the lock).
  apiRoots: Record<string, string>;
  // SA10: the gate files and the releases' own helper, by path (absent = unreadable).
  gateFiles: Record<string, string>;
  // R22 (2026-11-02): the server's own /remaining reader (asked as the API, through `run`), not the stand-in; and the
  // lock's API identity per label.
  realReader: boolean;
  apiIds: Record<string, { uid: number; gid: number }>;
}>;

/** A fake preview host: the lock (two releases), the release table, the env files, the gates, the files root writes, and one runner for every command. */
function host(options: Options = {}) {
  const o = {
    halves: { runner: result(`${checkLine('runner')}\n`, 0), api: result(`> noise\n${checkLine('api')}\n`, 0) } as Record<string, Result>,
    operator: (args: string[]) => (args[0] === 'verdict'
      ? result(`DEBATEAI_SETTINGS_VERDICT ${JSON.stringify({ releaseKey: NEW_KEY, version: '21', verdict: 'PASS', digest: 'd'.repeat(64), codes: [] })}\n`, 0)
      : result(`DEBATEAI_SETTINGS_STATUS {"currentRelease":"${OLD_KEY}","pointer":"19","effectiveActive":"19","passed":["19"]}\n`)),
    current: OLD_KEY as string | null, remaining: { deepinfra: '{"enabled_models":[]}', anthropic: '{"enabled_models":["claude-haiku-5-5"]}' } as Record<string, string | null>,
    envFails: [] as string[], existing: [] as string[], guardFails: [] as string[], apiRoots: {} as Record<string, string>, gateFiles: gateFilesOf(),
    realReader: false, apiIds: {} as Record<string, { uid: number; gid: number }>, ...options
  };
  const calls: Call[] = [], log: string[] = [], files: Record<string, string> = {};
  const lockOf = () => {
    const release = (label: string, key: string) => ({ releaseKey: key, slot: label === OLD ? 'A' : 'B', databaseAhead: null, services: Object.fromEntries(['api', 'runner', 'ui'].map(service =>
      [service, { sourceRoot: service === 'api' ? o.apiRoots[label] ?? root(label, service) : root(label, service),
        ...(service === 'api' && o.apiIds[label] ? { serviceUid: o.apiIds[label]!.uid, serviceGid: o.apiIds[label]!.gid } : { serviceUid: IDS[service]?.uid ?? 1401, serviceGid: IDS[service]?.gid ?? 1402 }) }])) });
    return { schema: 'preview-lifecycle-release-lock-v2', releases: { [OLD]: release(OLD, OLD_KEY), [NEW]: release(NEW, NEW_KEY) } };
  };
  const deps = {
    nodePath: NODE,
    now: () => Date.parse('2026-10-23T01:46:00.123Z'),
    run: async (argv: string[], opts: Call['opts']) => {
      calls.push({ argv, opts });
      if (argv[0] === LAYOUT.setpriv && argv.includes(REMAINING_SCRIPT)) {
        const [socket, scope] = argv.slice(-2);
        const gate = socket!.includes('anthropic') ? 'anthropic' : 'deepinfra';
        log.push(`remaining ${gate} ${scope} as ${argv[1]} ${argv[2]}`);
        const answer = o.remaining[gate];
        return typeof answer === 'string' ? result(answer, 0) : result('', 1);
      }
      if (argv[0] === LAYOUT.setpriv) {
        const half = argv.some(part => part.endsWith(HALF_ENTRIES.runner)) ? 'runner' : 'api';
        log.push(`half ${half}`);
        return o.halves[half]!;
      }
      if (argv[0] === LAYOUT.runuser) {
        const args = argv.slice(argv.findIndex(part => part.endsWith(OPERATOR_ENTRY)) + 1);
        log.push(`operator ${args[0]}`);
        return o.operator(args);
      }
      throw new Error(`unexpected ${argv.join(' ')}`);
    },
    readLock: async () => ({ lock: lockOf(), lockSha256: 'f'.repeat(64) }),
    // prestart.mjs loadPinnedRelease: the lock entry and the release's reviewed launch plan.
    loadPinned: async ({ service, label }: { service: string; label: string }) => {
      const release = lockOf().releases[label as keyof ReturnType<typeof lockOf>['releases']];
      if (!release) throw Object.assign(new Error('missing'), { code: 'RELEASE_LOCK_RELEASE_MISSING' });
      const entry = (release.services as Record<string, { sourceRoot: string; serviceUid: number; serviceGid: number }>)[service]!;
      return { release, entry, plan: { service, sourceRoot: entry.sourceRoot, sourceManifest: { path: `${entry.sourceRoot}.manifest.json` } } };
    },
    guard: async ({ plan, importPaths, role }: { plan: { sourceRoot: string }; importPaths: string[]; role?: string }) => {
      log.push(`guard ${plan.sourceRoot} ${role ?? 'api'} ${importPaths.map(path => path.slice(plan.sourceRoot.length + 1)).join(' ')}`);
      if (o.guardFails.includes(plan.sourceRoot)) throw Object.assign(new Error('guard'), { code: 'RELEASE_PATH_NOT_ROOT_ONLY' });
      return {};
    },
    readCurrentRelease: async () => (o.current === null ? null : { releaseKey: o.current, takeTrafficFrom: '2026-10-22T03:15:05.000Z' }),
    readEnvironment: async (path: string, gid: number) => {
      log.push(`env ${path} gid ${gid}`);
      const service = /\/(api|runner)-[a-z0-9-]+\.env$/.exec(path)![1]!;
      if (o.envFails.includes(service)) throw Object.assign(new Error('refused'), { code: 'PREVIEW_ENVIRONMENT_REFUSED' });
      return ENV_VALUES[service]!;
    },
    pathExists: async (path: string) => o.existing.includes(path),
    readRemaining: async (socket: string, scope: string) => {
      const gate = socket.includes('anthropic') ? 'anthropic' : 'deepinfra';
      log.push(`remaining ${gate} ${scope}`);
      return o.remaining[gate] ?? null;
    },
    writeFile: async (path: string, text: string) => { log.push(`write ${path}`); files[path] = text; },
    ensureCurrentDir: async (path: string) => { log.push(`folder ${path}`); },
    readBytes: async (path: string) => {
      if (!Object.hasOwn(o.gateFiles, path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return Buffer.from(o.gateFiles[path]!);
    }
  };
  if (o.realReader) delete (deps as Partial<typeof deps>).readRemaining;
  return { deps, calls, log, files };
}
const refusal = async (promise: Promise<unknown>) => promise.then(() => { throw new Error('expected a refusal'); }, (error: any) => error);
const operatorCalls = (calls: Call[]) => calls.filter(call => call.argv[0] === LAYOUT.runuser);
const STAMP = '20261023T014600Z';
const CURRENT_NEW = `/opt/debateai-v3-preview/artifacts/lifecycle-current-${NEW}`;

describe('the command lines (side-by-side spec §13, S15)', () => {
  it('runs the operator as postgres through the local socket, from a release folder, with libpq\'s environment only', () => {
    expect(operatorArgv({ layout: LAYOUT, nodePath: NODE, engine: engine(NEW, 'api'), args: ['status'] })).toEqual([
      '/usr/sbin/runuser', '-u', 'postgres', '--', '/usr/bin/env', '-i', 'PATH=/usr/local/lib/nodejs/bin:/usr/local/bin:/usr/bin:/bin', 'LANG=C.UTF-8', 'LC_ALL=C.UTF-8', 'TZ=UTC',
      'TSX_DISABLE_CACHE=1', 'PGHOST=/run/debateai-v3-preview/postgresql', 'PGPORT=5434', 'PGDATABASE=debateai', 'PGUSER=postgres', 'PGCONNECT_TIMEOUT=3',
      NODE, loader(NEW, 'api'), `${engine(NEW, 'api')}/tools/settings-version/cli.ts`, 'status'
    ]);
    expect(() => operatorArgv({ layout: LAYOUT, nodePath: NODE, engine: engine(NEW, 'api'), args: ['a\0b'] })).toThrow(expect.objectContaining({ code: 'ARGUMENTS_REFUSED' }));
  });

  it('runs a half with its unit\'s pinned identity, from its own folder, the version its one argument', () => {
    expect(checkHalfArgv({ layout: LAYOUT, nodePath: NODE, engine: engine(NEW, 'runner'), identity: IDS.runner, half: 'runner', version: 21 })).toEqual([
      '/usr/bin/setpriv', '--reuid=1201', '--regid=1202', '--init-groups', '--inh-caps=-all', '--no-new-privs', '--',
      NODE, loader(NEW, 'runner'), `${engine(NEW, 'runner')}/apps/runner/src/settings-check-cli.ts`, '21'
    ]);
    expect(HALF_ENTRIES).toEqual({ runner: 'apps/runner/src/settings-check-cli.ts', api: 'apps/api/src/settings-check-cli.ts' });
    for (const bad of [{ half: 'ui' }, { identity: { uid: 0, gid: 1 } }, { version: '021' }]) {
      expect(() => checkHalfArgv({ layout: LAYOUT, nodePath: NODE, engine: engine(NEW, 'runner'), identity: IDS.runner, half: 'runner', version: 21, ...bad })).toThrow();
    }
  });

  it('asks a gate\'s /remaining as the API\'s pinned identity, never as root, with PATH, locale and TZ only (R22, 2026-11-02)', () => {
    const socket = '/run/debateai-v3-preview/anthropic-budget-v1.sock';
    expect(remainingArgv({ layout: LAYOUT, nodePath: NODE, identity: IDS.api, socket, scopeId: 'preview-team' })).toEqual([
      '/usr/bin/setpriv', '--reuid=1301', '--regid=1302', '--init-groups', '--inh-caps=-all', '--no-new-privs', '--',
      NODE, '--input-type=module', '-e', REMAINING_SCRIPT, socket, 'preview-team'
    ]);
    expect(remainingEnvironment(NODE)).toEqual({ PATH: '/usr/local/lib/nodejs/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC' });
    for (const bad of [{ identity: { uid: 0, gid: 0 } }, { identity: { uid: 0, gid: 1302 } }, { identity: { uid: 1301, gid: 0 } }, { identity: undefined },
      { socket: 'anthropic-budget-v1.sock' }, { socket: '/run/x.sock --flag' }, { scopeId: 'Preview Team' }, { scopeId: '' }]) {
      expect(() => remainingArgv({ layout: LAYOUT, nodePath: NODE, identity: IDS.api, socket, scopeId: 'preview-team', ...bad }), JSON.stringify(bad))
        .toThrow(expect.objectContaining({ code: 'ARGUMENTS_REFUSED' }));
    }
  });
});

describe('check <label> <version>', () => {
  it('runs both halves from their own folders as their own users with their own env files, keeps the lines, records the verdict', async () => {
    const h = host();
    const r = await checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps });
    expect(r).toEqual({ event: 'PREVIEW_SETTINGS_CHECKED', label: NEW, releaseKey: NEW_KEY, version: '21', verdict: 'PASS', digest: 'd'.repeat(64), codes: [], hints: [],
      warnings: [], receipt: `${CURRENT_NEW}/settings-check-21-${STAMP}.json` });
    const [runner, api] = h.calls.filter(call => call.argv[0] === LAYOUT.setpriv);
    for (const [call, half] of [[runner!, 'runner'], [api!, 'api']] as const) {
      expect(call.argv.slice(1, 3)).toEqual([`--reuid=${IDS[half]!.uid}`, `--regid=${IDS[half]!.gid}`]);
      expect(call.argv).toContain(`${engine(NEW, half)}/${HALF_ENTRIES[half]}`);
      expect(call.opts.cwd).toBe(engine(NEW, half));
      // The env file's values reach the half as its environment, never on its command line.
      expect(call.opts.env).toEqual({ ...ENV_VALUES[half], PATH: '/usr/local/lib/nodejs/bin:/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC', TSX_DISABLE_CACHE: '1' });
      for (const value of Object.values(ENV_VALUES[half]!)) expect(call.argv.join(' ')).not.toContain(value);
    }
    expect(h.log.filter(line => line.startsWith('env '))).toEqual([
      `env /etc/debateai-v3-preview/auth-dev-v1/runner-${NEW}.env gid 1202`, `env /etc/debateai-v3-preview/auth-dev-v1/api-${NEW}.env gid 1302`
    ]);
    const receipt = JSON.parse(h.files[r.receipt]!);
    expect(receipt).toEqual({ schema: RECEIPT_SCHEMA, label: NEW, releaseKey: NEW_KEY, version: 21, recordedAt: '2026-10-23T01:46:00.123Z',
      runner: { half: 'runner', exitCode: 0, lines: [checkLine('runner')], warnings: [], unavailable: null },
      api: { half: 'api', exitCode: 0, lines: [checkLine('api')], warnings: [], unavailable: null } });
    expect(h.files[`${CURRENT_NEW}/settings-check-21-${STAMP}-runner.txt`]).toBe(`${checkLine('runner')}\n`);
    expect(h.files[`${CURRENT_NEW}/settings-check-21-${STAMP}-api.txt`]).toBe(`${checkLine('api')}\n`);
    const [verdict] = operatorCalls(h.calls);
    expect(verdict!.argv.slice(-5)).toEqual(['verdict', '--runner', `${CURRENT_NEW}/settings-check-21-${STAMP}-runner.txt`, '--api', `${CURRENT_NEW}/settings-check-21-${STAMP}-api.txt`]);
    expect(verdict!.argv.slice(0, 4)).toEqual(['/usr/sbin/runuser', '-u', 'postgres', '--']);
    expect([verdict!.opts.cwd, verdict!.opts.env]).toEqual([engine(NEW, 'api'), {}]);
    const LOADER = 'dialectical-engine/node_modules/tsx/dist/loader.mjs';
    expect(h.log).toEqual([
      // The release guard first, for both folders, before any half or operator run (release-guard.mjs rule).
      `guard ${root(NEW, 'runner')} runner ${LOADER} dialectical-engine/apps/runner/src/settings-check-cli.ts`,
      `guard ${root(NEW, 'api')} api ${LOADER} dialectical-engine/apps/api/src/settings-check-cli.ts dialectical-engine/tools/settings-version/cli.ts dialectical-engine/tools/settings-version/settings-operator.ts`,
      // A drained upload checks before the first start, when prestart has not made the folder yet (R22, 2026-11-02).
      `folder ${CURRENT_NEW}`,
      `env /etc/debateai-v3-preview/auth-dev-v1/runner-${NEW}.env gid 1202`, 'half runner', `env /etc/debateai-v3-preview/auth-dev-v1/api-${NEW}.env gid 1302`, 'half api',
      `write ${r.receipt}`, `write ${CURRENT_NEW}/settings-check-21-${STAMP}-runner.txt`, `write ${CURRENT_NEW}/settings-check-21-${STAMP}-api.txt`, 'operator verdict'
    ]);
  });

  it('makes the release\'s current folder before any half runs; a folder it cannot make refuses CURRENT_DIRECTORY_REFUSED with nothing run or written', async () => {
    const h = host();
    h.deps.ensureCurrentDir = async () => { throw Object.assign(new Error('x'), { code: 'LIFECYCLE_DIRECTORY_REFUSED' }); };
    expect((await refusal(checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps }))).code).toBe('CURRENT_DIRECTORY_REFUSED');
    expect(h.log.filter(line => /^(half|write|operator)/.test(line))).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it('a FAIL lists every code with one plain hint each', async () => {
    const codes = ['SETTINGS_HASH_UNDECLARED:mapContractHash', 'SETTINGS_SITE_MEMBER_DIFFERS:costEnvelopePolicy.daily_ceiling_micros', 'SOMETHING_NEW'];
    const h = host({
      halves: { runner: result(`${checkLine('runner', codes.slice(0, 2))}\n`, 1), api: result(`${checkLine('api', codes.slice(2))}\n`, 1) },
      operator: () => result(`DEBATEAI_SETTINGS_VERDICT ${JSON.stringify({ releaseKey: NEW_KEY, version: '21', verdict: 'FAIL', digest: 'e'.repeat(64), codes })}\n`, 1)
    });
    const r = await checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps });
    expect(r.verdict).toBe('FAIL');
    expect(r.hints).toEqual([
      { code: codes[0], hint: CHECK_HINTS.SETTINGS_HASH_UNDECLARED },
      { code: codes[1], hint: 'a site rule changed: that needs an upload' },
      { code: codes[2], hint: CHECK_HINTS.DEFAULT }
    ]);
    expect(hintFor('SETTINGS_NEEDS_ENV_CHANGE:ROLE_REF:preview:x')).toBe('the release\'s environment would have to change: that needs an upload');
    expect(hintFor('DEFAULT')).toBe(CHECK_HINTS.DEFAULT);
    // A version that seats an AI it may not seat gets a hint that says which kind, and what to do.
    expect(hintFor('SETTINGS_GATE_NOT_SERVED_TO_US:made-up/model')).toBe('the version seats an AI its provider does not serve to the site\'s account: take it out of the line-up and the answer seats');
    expect(hintFor('SETTINGS_GATE_PARTNER_SERVED:Qwen/Qwen3.8-Flash')).toContain('take that AI out of the line-up and the answer seats');
    expect(hintFor('SETTINGS_GATE_REPLACED:deepseek-ai/DeepSeek-V4.1-Flash')).toBe('the version seats an AI\'s older build, which a newer build replaces (DeepSeek\'s, now its -1017 build): put the newer build in its place in the line-up and the answer seats');
  });

  it('V4 start step, Task 42: keeps a half\'s notes with their hints; the verdict stays PASS, the receipt keeps them, the operator never sees them', async () => {
    const note = (code: unknown) => `DEBATEAI_SETTINGS_WARNING ${JSON.stringify({ half: 'api', code })}`;
    const spent = 'GATE_POT_SPENT_TODAY:deepinfra';
    const apiOut = [note(spent), note('not a code'), note(7), 'DEBATEAI_SETTINGS_WARNING {not json', 'DEBATEAI_SETTINGS_WARNING null',
      note('GATE_POT_SPENT_TODAY:anthropic'), note(spent), checkLine('api')].join('\n');
    const h = host({ halves: { runner: result(`${checkLine('runner')}\n`, 0), api: result(`${apiOut}\n`, 0) } });
    const r = await checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps });
    expect(r).toMatchObject({ verdict: 'PASS', codes: [], hints: [], warnings: [
      { code: spent, hint: CHECK_HINTS.GATE_POT_SPENT_TODAY }, { code: 'GATE_POT_SPENT_TODAY:anthropic', hint: CHECK_HINTS.GATE_POT_SPENT_TODAY }] });
    const receipt = JSON.parse(h.files[r.receipt]!);
    expect(receipt.api).toEqual({ half: 'api', exitCode: 0, lines: [checkLine('api')], warnings: [spent, 'GATE_POT_SPENT_TODAY:anthropic'], unavailable: null });
    expect(receipt.runner.warnings).toEqual([]);
    // The operator's verdict reads the report lines only.
    expect(h.files[`${CURRENT_NEW}/settings-check-21-${STAMP}-api.txt`]).toBe(`${checkLine('api')}\n`);
    // The command's one line carries them; a PASS with notes still exits 0.
    const printed: string[] = [];
    const out = await main(['check', NEW, '21'], { platform: 'linux', uid: 0, layout: LAYOUT, deps: host({ halves: { runner: result(`${checkLine('runner')}\n`, 0),
      api: result(`${apiOut}\n`, 0) } }).deps, stdout: { write: (text: string) => { printed.push(text); return true; } }, stderr: { write: () => true } });
    expect(out).toBe(0);
    expect(JSON.parse(printed.join('')).warnings).toEqual(r.warnings);
  });

  it('no database write when a half could not run: the receipt says why, the operator is never asked', async () => {
    const cases: [Options, Record<string, string>][] = [
      [{ halves: { runner: result('', 2, 'SETTINGS_CHECK_UNAVAILABLE:ECONNREFUSED\n'), api: result(`${checkLine('api')}\n`) } }, { runner: 'ECONNREFUSED' }],
      [{ halves: { runner: result(`${checkLine('runner')}\n`), api: result('', null, '', { timedOut: true }) } }, { api: 'TIMEOUT' }],
      [{ halves: { runner: result('nothing\n', 0), api: result(`${checkLine('api')}\n${checkLine('api')}\n`, 0) } }, { runner: 'REPORT_LINE_MISSING', api: 'REPORT_LINE_COUNT' }],
      [{ envFails: ['api'] }, { api: 'ENVIRONMENT_UNREADABLE' }]
    ];
    for (const [options, halves] of cases) {
      const h = host(options);
      const error = await refusal(checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps }));
      expect(error).toMatchObject({ code: 'SETTINGS_CHECK_HALF_UNAVAILABLE', fields: { halves, receipt: `${CURRENT_NEW}/settings-check-21-${STAMP}.json` } });
      expect(operatorCalls(h.calls)).toEqual([]);
      expect(Object.keys(h.files)).toEqual([`${CURRENT_NEW}/settings-check-21-${STAMP}.json`]);
    }
    // Ruling R77: a FAIL on the active pair is refused by the operator (exit 5): its code, the check's codes with their hints.
    const codes = ['SETTINGS_NEEDS_ENV_CHANGE:TARGET:claude-haiku-5-5'];
    const activePair = host({ halves: { runner: result(`${checkLine('runner', codes)}\n`, 1), api: result(`${checkLine('api')}\n`, 0) },
      operator: () => result('', 5, `DEBATEAI_SETTINGS_REFUSED {"command":"verdict","code":"SETTINGS_VERDICT_ACTIVE_PAIR","codes":${JSON.stringify(codes)}}\n${ACTIVE_PAIR_FAIL_LINE}\n`) });
    expect(await refusal(checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: activePair.deps }))).toMatchObject({ code: 'SETTINGS_VERDICT_ACTIVE_PAIR',
      fields: { receipt: `${CURRENT_NEW}/settings-check-21-${STAMP}.json`, codes, hints: [{ code: codes[0], hint: CHECK_HINTS.SETTINGS_NEEDS_ENV_CHANGE }] } });
    // A bad report (the operator refuses it): its code, nothing recorded.
    const bad = host({ operator: () => result('', 2, 'DEBATEAI_SETTINGS_REFUSED {"command":"verdict","code":"SETTINGS_CHECK_REPORT_INVALID"}\n') });
    expect((await refusal(checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: bad.deps }))).code).toBe('SETTINGS_CHECK_REPORT_INVALID');
    // An unpinned label refuses before anything runs.
    const unknown = host();
    expect((await refusal(checkSettingsVersion({ label: 'other-v1', version: 21, layout: LAYOUT, deps: unknown.deps }))).code).toBe('RELEASE_LOCK_RELEASE_MISSING');
    expect(unknown.calls).toEqual([]);
  });
});

describe('activate and status', () => {
  it('activate reads both gates\' /remaining from the current release\'s API env sockets, saves each answer, hands them to the operator', async () => {
    const h = host({ operator: () => result(`DEBATEAI_SETTINGS_ACTIVATED {"version":"21","previous":"19","releaseKey":"${OLD_KEY}","activationSeq":"4"}\n`) });
    const out = await activateSettings({ version: 21, by: 'owner', reason: 'longer answers', layout: LAYOUT, deps: h.deps });
    expect(out.code).toBe(0);
    expect(out.stdout).toEqual([`DEBATEAI_SETTINGS_ACTIVATED {"version":"21","previous":"19","releaseKey":"${OLD_KEY}","activationSeq":"4"}`]);
    const folder = `/opt/debateai-v3-preview/artifacts/lifecycle-current-${OLD}`;
    expect(h.log).toEqual([
      `guard ${root(OLD, 'api')} api dialectical-engine/node_modules/tsx/dist/loader.mjs dialectical-engine/tools/settings-version/cli.ts dialectical-engine/tools/settings-version/settings-operator.ts`,
      `env /etc/debateai-v3-preview/auth-dev-v1/api-${OLD}.env gid 1302`,
      `folder ${folder}`,
      `write ${folder}/settings-activate-${STAMP}-seatable-env.json`,
      'remaining deepinfra preview-team', `write ${folder}/settings-activate-${STAMP}-deepinfra-remaining.json`,
      'remaining anthropic preview-team', `write ${folder}/settings-activate-${STAMP}-anthropic-remaining.json`,
      'operator activate'
    ]);
    expect(h.files[`${folder}/settings-activate-${STAMP}-anthropic-remaining.json`]).toBe('{"enabled_models":["claude-haiku-5-5"]}');
    // SA10: the release's line-up (the env text as it is) and its target models, for the operator's seatable set.
    expect(JSON.parse(h.files[`${folder}/settings-activate-${STAMP}-seatable-env.json`]!)).toEqual({ schema: SEATABLE_ENV_SCHEMA,
      previewConfig: ENV_VALUES.api!.PREVIEW_PROVIDER_TEST_CONFIG_JSON, declaredModels: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'] });
    const [call] = operatorCalls(h.calls);
    expect(call!.opts.cwd).toBe(engine(OLD, 'api'));
    expect(call!.argv.slice(call!.argv.indexOf(`${engine(OLD, 'api')}/${OPERATOR_ENTRY}`) + 1)).toEqual(['activate', '21', '--by', 'owner', '--reason', 'longer answers',
      '--seatable-env', `${folder}/settings-activate-${STAMP}-seatable-env.json`,
      '--gate-remaining', `deepinfra=${folder}/settings-activate-${STAMP}-deepinfra-remaining.json`, '--gate-remaining', `anthropic=${folder}/settings-activate-${STAMP}-anthropic-remaining.json`]);
  });

  it('a gate that does not answer gets no file (the operator\'s condition 6 refuses its models); the operator\'s exit code passes through', async () => {
    const h = host({ remaining: { deepinfra: '{"x":1}', anthropic: null },
      operator: () => result('', 1, 'DEBATEAI_SETTINGS_REFUSED {"command":"activate","code":"SETTINGS_GATE_LIVE_CHECK_FAILED","codes":["SETTINGS_GATE_UNANSWERED:anthropic"]}\n') });
    const out = await activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: h.deps });
    expect(out.code).toBe(1);
    const [call] = operatorCalls(h.calls);
    expect(call!.argv.filter(part => part.startsWith('anthropic='))).toEqual([]);
    expect(call!.argv.filter(part => part.startsWith('deepinfra='))).toHaveLength(1);
    expect(gateSockets(ENV_VALUES.api!.PREVIEW_PROVIDER_TEST_CONFIG_JSON!, LAYOUT.gates)).toEqual({ scopeId: 'preview-team',
      sockets: { deepinfra: '/run/debateai-v3-preview/deepinfra-budget-v3.sock', anthropic: '/run/debateai-v3-preview/anthropic-budget-v1.sock' } });
    expect(() => gateSockets('{}', LAYOUT.gates)).toThrow(expect.objectContaining({ code: 'PREVIEW_GATE_SETTINGS_MISSING' }));
    // No current release: nothing is read.
    const none = host({ current: null });
    expect((await refusal(activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: none.deps }))).code).toBe('NO_CURRENT_RELEASE');
    expect(none.calls).toEqual([]);
  });

  it('status is the operator command from the current release\'s API folder', async () => {
    const h = host();
    const out = await settingsStatus({ layout: LAYOUT, deps: h.deps });
    expect(out).toEqual({ code: 0, stdout: [`DEBATEAI_SETTINGS_STATUS {"currentRelease":"${OLD_KEY}","pointer":"19","effectiveActive":"19","passed":["19"]}`], stderr: [] });
    expect(operatorCalls(h.calls)[0]!.opts.cwd).toBe(engine(OLD, 'api'));
  });
});

describe('the gates\' /remaining, asked as the API (R22, 2026-11-02: each gate answers only its GO\'s allowed_peer_uids)', () => {
  const ACTIVATED = `DEBATEAI_SETTINGS_ACTIVATED {"version":"21","previous":"19","releaseKey":"${OLD_KEY}","activationSeq":"4"}\n`;
  const reads = (calls: Call[]) => calls.filter(call => call.argv.includes(REMAINING_SCRIPT));

  it('activate asks each gate as the current release\'s pinned API identity, from /, with no env-file value; a gate that does not answer gets no file', async () => {
    const h = host({ realReader: true, apiIds: { [OLD]: { uid: 994, gid: 995 } }, remaining: { deepinfra: '{"enabled_models":[]}', anthropic: null }, operator: () => result(ACTIVATED) });
    expect((await activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: h.deps })).code).toBe(0);
    expect(h.log.filter(line => line.startsWith('remaining'))).toEqual([
      'remaining deepinfra preview-team as --reuid=994 --regid=995', 'remaining anthropic preview-team as --reuid=994 --regid=995']);
    expect(reads(h.calls).map(call => call.argv)).toEqual(['deepinfra-budget-v3', 'anthropic-budget-v1'].map(name =>
      remainingArgv({ layout: LAYOUT, nodePath: NODE, identity: { uid: 994, gid: 995 }, socket: `/run/debateai-v3-preview/${name}.sock`, scopeId: 'preview-team' })));
    for (const call of reads(h.calls)) expect([call.opts.cwd, call.opts.env, call.opts.timeoutMs, call.opts.maxOutputBytes]).toEqual(['/', remainingEnvironment(NODE), 10000, 64 * 1024]);
    const folder = `/opt/debateai-v3-preview/artifacts/lifecycle-current-${OLD}`;
    expect(h.files[`${folder}/settings-activate-${STAMP}-deepinfra-remaining.json`]).toBe('{"enabled_models":[]}');
    expect(Object.hasOwn(h.files, `${folder}/settings-activate-${STAMP}-anthropic-remaining.json`)).toBe(false);
    expect(operatorCalls(h.calls)[0]!.argv.filter(part => /^(deepinfra|anthropic)=/.test(part))).toEqual([`deepinfra=${folder}/settings-activate-${STAMP}-deepinfra-remaining.json`]);
  });

  it('a forward switch\'s live check asks as the NEW release\'s pinned API identity', async () => {
    const h = host({ realReader: true, apiIds: { [OLD]: { uid: 994, gid: 995 }, [NEW]: { uid: 1994, gid: 1995 } }, operator: () => result('DEBATEAI_SETTINGS_GATES_SERVE {"version":"21"}\n') });
    expect(await checkSettingsGatesLive({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps })).toEqual({ version: 21, checked: true });
    expect(h.log.filter(line => line.startsWith('remaining'))).toEqual([
      'remaining deepinfra preview-team as --reuid=1994 --regid=1995', 'remaining anthropic preview-team as --reuid=1994 --regid=1995']);
    expect(h.files[`${CURRENT_NEW}/settings-switch-${STAMP}-anthropic-remaining.json`]).toBe('{"enabled_models":["claude-haiku-5-5"]}');
  });

  it('the reader itself (real node, a real socket, setpriv left out): a 200 is the body; a refusal, an oversized answer or no gate is null', async () => {
    // A short folder of its own: socket paths stay under the 104-byte limit and inside the socket pattern.
    const dir = await mkdtemp('/tmp/remaining-');
    const socket = join(dir, 'gate.sock');
    const seen: string[] = [];
    let answer: { status: number; body: string } = { status: 200, body: '{"enabled_models":["m"]}' };
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', chunk => { body += chunk; });
      request.on('end', () => { seen.push(`${request.method} ${request.url} ${body}`); response.statusCode = answer.status; response.end(answer.body); });
    });
    const prefixes: string[][] = [];
    // The server's runner, minus the setpriv prefix it would run under (this Mac or CI has no API account).
    const run = (argv: string[], opts: Call['opts']) => { prefixes.push(argv.slice(0, argv.indexOf('--') + 1)); return common.runBounded(argv.slice(argv.indexOf('--') + 1), opts); };
    const ask = () => readRemaining({ socket, scopeId: 'preview-team', identity: IDS.api, layout: LAYOUT, nodePath: process.execPath, run });
    try {
      await new Promise<void>(done => server.listen(socket, done));
      expect(await ask()).toBe('{"enabled_models":["m"]}');
      expect(seen).toEqual(['POST /remaining {"scope_id":"preview-team"}']);
      answer = { status: 403, body: 'PEER_REFUSED' };
      expect(await ask()).toBeNull();
      answer = { status: 200, body: 'x'.repeat(64 * 1024 + 1) };
      expect(await ask()).toBeNull();
      await new Promise<void>(done => server.close(() => done()));
      expect(await ask()).toBeNull();
      expect(seen).toHaveLength(3);
      expect(prefixes).toEqual(Array(4).fill(['/usr/bin/setpriv', '--reuid=1301', '--regid=1302', '--init-groups', '--inh-caps=-all', '--no-new-privs', '--']));
    } finally {
      server.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('a gate with a switch of its own whose boot drop-in is out: left out of the fingerprint, its answer withheld', () => {
  const ACTIVATED = `DEBATEAI_SETTINGS_ACTIVATED {"version":"21","previous":"19","releaseKey":"${OLD_KEY}","activationSeq":"4"}`;
  const gateOf = (name: string) => LAYOUT.gates.find((gate: { name: string }) => gate.name === name)!;
  /** The gate files with this gate not installed (no folder files, no GO). */
  const without = (name: string) => {
    const gate = gateOf(name);
    const files = gateFilesOf();
    for (const path of [`${gate.folder}/${GATE_HELPER_FILE}`, `${gate.folder}/preview_budget_authority.py`, gate.go]) delete files[path];
    return files;
  };
  const withDropIns = (h: ReturnType<typeof host>, inPlace: string[]) => {
    (h.deps as Record<string, unknown>).bootDropInPresent = async (path: string) => inPlace.some(name => gateOf(name).bootDropIn === path);
    return h;
  };

  it('an activation goes on without a gate that is not installed, names it first, and hands the operator no answer of it', async () => {
    const h = withDropIns(host({ gateFiles: without('openai'), operator: () => result(`${ACTIVATED}\n`) }), ['nanogpt']);
    const out = await activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: h.deps });
    expect(out.code).toBe(0);
    expect(out.stdout).toEqual([JSON.stringify({ event: settings.GATES_SKIPPED_EVENT, gates: ['openai'],
      why: 'a switch of its own with its boot drop-in out, and not on this release\'s gate code; this version seats none of its AIs' }), ACTIVATED]);
    const [call] = operatorCalls(h.calls);
    expect(call!.argv.join(' ')).not.toContain('openai=');
    // The command line prints the skipped line, then the operator's.
    const lines: string[] = [];
    const again = withDropIns(host({ gateFiles: without('openai'), operator: () => result(`${ACTIVATED}\n`) }), ['nanogpt']);
    const code = await main(['activate', '21', '--by', 'owner', '--reason', 'x'], { platform: 'linux', uid: 0, layout: LAYOUT, deps: again.deps,
      stdout: { write: (text: string) => lines.push(text) }, stderr: { write: () => undefined } });
    expect([code, lines.join('').split('\n').filter(Boolean).map(line => line.split(' ')[0]!.slice(0, 40))]).toEqual([0, [`{"event":"${settings.GATES_SKIPPED_EVENT}","gates":["openai"],`.slice(0, 40), 'DEBATEAI_SETTINGS_ACTIVATED']]);
  });

  it('the version seats one of its AIs: the operator refuses SETTINGS_GATE_UNANSWERED, and nothing is named as skipped', async () => {
    const refused = `DEBATEAI_SETTINGS_REFUSED {"command":"activate","code":"SETTINGS_GATE_LIVE_CHECK_FAILED","codes":["SETTINGS_GATE_UNANSWERED:openai"]}`;
    const h = withDropIns(host({ gateFiles: without('openai'), operator: () => result('', 1, `${refused}\n`) }), []);
    const out = await activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: h.deps });
    expect([out.code, out.stdout, out.stderr]).toEqual([1, [], [refused]]);
    expect(CHECK_HINTS.SETTINGS_GATE_UNANSWERED).toContain('a gate with a switch of its own whose boot drop-in is out is not asked at all');
  });

  it('a gate whose boot drop-in is in place, or one without a switch of its own, must still run this release\'s gate code', async () => {
    const inPlace = withDropIns(host({ gateFiles: without('openai') }), ['openai', 'nanogpt']);
    expect(await refusal(activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: inPlace.deps })))
      .toMatchObject({ code: 'SETTINGS_GATE_HELPER_DIFFERS', fields: { codes: ['SETTINGS_GATE_HELPER_DIFFERS:openai'] } });
    const plain = withDropIns(host({ gateFiles: without('anthropic') }), []);
    expect(await refusal(activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: plain.deps })))
      .toMatchObject({ code: 'SETTINGS_GATE_HELPER_DIFFERS', fields: { codes: ['SETTINGS_GATE_HELPER_DIFFERS:anthropic'] } });
    expect([operatorCalls(inPlace.calls), operatorCalls(plain.calls)]).toEqual([[], []]);
  });

  it('a switch withholds a gate it found not active, even on this release\'s code; it may name only a gate that may be left out', async () => {
    const h = withDropIns(host({ operator: () => result('DEBATEAI_SETTINGS_GATES_SERVE {"version":"21"}\n') }), []);
    const config = JSON.parse(ENV_VALUES.api!.PREVIEW_PROVIDER_TEST_CONFIG_JSON!);
    h.deps.readEnvironment = async () => ({ ...ENV_VALUES.api!, PREVIEW_PROVIDER_TEST_CONFIG_JSON: JSON.stringify({ ...config, nanogpt_budget_socket: '/run/debateai-v3-preview/nanogpt-budget-v1.sock' }) });
    const asked: string[] = [];
    h.deps.readRemaining = async (socket: string) => { asked.push(socket); return '{"enabled_models":[]}'; };
    expect(await checkSettingsGatesLive({ label: NEW, version: 21, withhold: ['nanogpt'], layout: LAYOUT, deps: h.deps }))
      .toEqual({ version: 21, checked: true, gatesSkipped: ['nanogpt'] });
    expect(asked.some(socket => socket.includes('nanogpt'))).toBe(false);
    expect(asked).toHaveLength(2);
    for (const [withhold, inPlace] of [[['anthropic'], []], [['nanogpt'], ['nanogpt']], ['nanogpt', []]] as [unknown, string[]][]) {
      const bad = withDropIns(host(), inPlace);
      expect((await refusal(checkSettingsGatesLive({ label: NEW, version: 21, withhold: withhold as string[], layout: LAYOUT, deps: bad.deps }))).code, JSON.stringify(withhold)).toBe('ARGUMENTS_REFUSED');
    }
  });
});

describe('which switched-off gates a rollback\'s version needs', () => {
  const answer = (codes: string[], code = 'SETTINGS_GATE_LIVE_CHECK_FAILED') => () => result('', 1, `DEBATEAI_SETTINGS_REFUSED ${JSON.stringify({ command: 'gate-check', code, codes })}\n`);
  const ask = (h: ReturnType<typeof host>, gates: string[] = ['nanogpt']) => settings.settingsGatesNeeded({ label: OLD, version: 19, gates, layout: LAYOUT, deps: h.deps });

  it('asks the older release alone: no gate is asked, and gates on a newer release\'s code are no reason to refuse', async () => {
    const h = host({ gateFiles: {}, operator: answer(['SETTINGS_GATE_UNANSWERED:deepinfra', 'SETTINGS_GATE_UNANSWERED:anthropic', 'SETTINGS_GATE_UNANSWERED:openai']) });
    expect(await ask(h)).toEqual([]);
    expect(h.log.filter(line => line.startsWith('remaining'))).toEqual([]);
    const [call] = operatorCalls(h.calls);
    const file = `/opt/debateai-v3-preview/artifacts/lifecycle-current-${OLD}/settings-rollback-${STAMP}-seatable-env.json`;
    expect(call!.argv.slice(-4)).toEqual(['gate-check', '19', '--seatable-env', file]);
    expect(call!.argv.join(' ')).not.toContain('--gate-remaining');
    expect(JSON.parse(h.files[file]!)).toHaveProperty('declaredModels');
  });

  it('names the asked gates the version seats an AI of, and only those', async () => {
    const h = host({ operator: answer(['SETTINGS_GATE_UNANSWERED:deepinfra', 'SETTINGS_GATE_UNANSWERED:nanogpt']) });
    expect(await ask(h, ['nanogpt', 'openai'])).toEqual(['nanogpt']);
  });

  it('refuses when the answer does not say it: another code, another refusal, no line, or a gate it does not know', async () => {
    for (const operator of [answer(['SETTINGS_GATE_UNANSWERED:deepinfra', 'PREVIEW_LINE_UP_REQUIRED']), answer(['SETTINGS_GATE_UNREVIEWED:preview:x']), answer([]),
      answer(['SETTINGS_GATE_UNANSWERED:deepinfra'], 'SETTINGS_OPERATOR_UNAVAILABLE'), () => result('', 2, ''),
      // An answer about another version is no answer about this one.
      () => result('DEBATEAI_SETTINGS_GATES_SERVE {"version":"21"}\n')]) {
      expect((await refusal(ask(host({ operator })))).code).toBe('SETTINGS_GATES_NEEDED_UNREAD');
    }
    expect(await ask(host({ operator: () => result('DEBATEAI_SETTINGS_GATES_SERVE {"version":"19"}\n') }))).toEqual([]);
    expect((await refusal(ask(host(), ['bedrock']))).code).toBe('ARGUMENTS_REFUSED');
  });
});

describe('the gate-code fingerprint and the live check for a switch (addition D21, ruling R60, SA10)', () => {
  const differs = (gate: string) => `SETTINGS_GATE_HELPER_DIFFERS:${gate}`;
  it('activate refuses SETTINGS_GATE_HELPER_DIFFERS:anthropic when that gate\'s helper file has another sha256: no gate asked, nothing written, the operator never run', async () => {
    const anthropic = LAYOUT.gates.find((gate: { name: string }) => gate.name === 'anthropic')!;
    const h = host({ gateFiles: { ...gateFilesOf(), [`${anthropic.folder}/${GATE_HELPER_FILE}`]: 'print("older gate helper")\n' } });
    const error = await refusal(activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: h.deps }));
    expect(error).toMatchObject({ code: 'SETTINGS_GATE_HELPER_DIFFERS', fields: { codes: [differs('anthropic')],
      hints: [{ code: differs('anthropic'), hint: CHECK_HINTS.SETTINGS_GATE_HELPER_DIFFERS }] } });
    expect([operatorCalls(h.calls), h.files, h.log.filter(line => line.startsWith('remaining') || line.startsWith('env'))]).toEqual([[], {}, []]);
  });

  it('the three digests must agree: the gate folder\'s file, the release\'s own copy and the GO\'s helper_sha256', async () => {
    const io = (files: Record<string, string>) => ({ readBytes: async (path: string) => {
      if (!Object.hasOwn(files, path)) throw new Error('ENOENT');
      return Buffer.from(files[path]!);
    } });
    const deepinfra = LAYOUT.gates.find((gate: { name: string }) => gate.name === 'deepinfra')!;
    const engineOld = engine(OLD, 'api');
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io(gateFilesOf()) })).toEqual([]);
    // An old gate file with its old GO agree with each other, but not with this release.
    const old = gateFilesOf('print("old")\n');
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io({ ...old, [`${engineOld}/${RELEASE_GATE_HELPER}`]: HELPER }) }))
      .toEqual([differs('deepinfra'), differs('anthropic'), differs('nanogpt'), differs('openai')]);
    // The GO names another digest; the GO is unreadable; the release's own copy is missing (every gate differs).
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io({ ...gateFilesOf(), [deepinfra.go]: JSON.stringify({ helper_sha256: 'a'.repeat(64) }) }) }))
      .toEqual([differs('deepinfra')]);
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io({ ...gateFilesOf(), [deepinfra.go]: '{' }) })).toEqual([differs('deepinfra')]);
    const noRelease = gateFilesOf();
    delete noRelease[`${engineOld}/${RELEASE_GATE_HELPER}`];
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io(noRelease) })).toEqual([differs('deepinfra'), differs('anthropic'), differs('nanogpt'), differs('openai')]);
    // R65b: the authority (bridge) file the same way: its installed copy, the release's copy and the GO's bridge_sha256.
    const anthropic = LAYOUT.gates.find((gate: { name: string }) => gate.name === 'anthropic')!;
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io({ ...gateFilesOf(), [`${anthropic.folder}/${AUTHORITY_FILE}`]: 'older' }) }))
      .toEqual([differs('anthropic')]);
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io({ ...gateFilesOf(),
      [anthropic.go]: JSON.stringify({ helper_sha256: sha(HELPER), bridge_sha256: sha('older') }) }) })).toEqual([differs('anthropic')]);
    expect(await gateHelperDifferences({ engine: engineOld, gates: LAYOUT.gates, io: io({ ...gateFilesOf(), [anthropic.go]: JSON.stringify({ helper_sha256: sha(HELPER) }) }) }))
      .toEqual([differs('anthropic')]);
    expect(RELEASE_GATE_HELPER).toBe('packages/providers/ops/preview_budget_helper.py');
    expect(GATE_CODE_FILES).toEqual([{ file: 'preview_budget_helper.py', goMember: 'helper_sha256' }, { file: 'preview_budget_authority.py', goMember: 'bridge_sha256' }]);
  });

  it('the hand-over of the release\'s line-up and target models; an env without readable targets refuses', () => {
    expect(JSON.parse(seatableEnvironmentText(ENV_VALUES.api))).toEqual({ schema: SEATABLE_ENV_SCHEMA,
      previewConfig: ENV_VALUES.api!.PREVIEW_PROVIDER_TEST_CONFIG_JSON, declaredModels: ['zai-org/GLM-5.3-Flash', 'claude-haiku-5-5'] });
    for (const bad of [{ ...ENV_VALUES.api, PROVIDER_DISCOVERY_TARGETS_JSON: undefined }, { ...ENV_VALUES.api, PROVIDER_DISCOVERY_TARGETS_JSON: '[{"provider_ref":"x"}]' },
      { ...ENV_VALUES.api, PREVIEW_PROVIDER_TEST_CONFIG_JSON: undefined }, { ...ENV_VALUES.api, PROVIDER_DISCOVERY_TARGETS_JSON: '[]' }]) {
      expect(() => seatableEnvironmentText(bad)).toThrow(expect.objectContaining({ code: 'SETTINGS_SEATABLE_ENV_UNREADABLE' }));
    }
  });

  it('a forward switch\'s --activate <v>: the NEW release\'s fingerprint, then cli.ts gate-check from its own folder over its own env (read-only)', async () => {
    const h = host({ operator: () => result('DEBATEAI_SETTINGS_GATES_SERVE {"version":"21"}\n') });
    expect(await checkSettingsGatesLive({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps })).toEqual({ version: 21, checked: true });
    expect(h.log).toEqual([
      `guard ${root(NEW, 'api')} api ${OPERATOR_IMPORTS.map((path: string) => `dialectical-engine/${path}`).join(' ')}`,
      `env /etc/debateai-v3-preview/auth-dev-v1/api-${NEW}.env gid 1302`,
      // R65 item 7: the STAGED release's own lifecycle-current folder is made if missing (as prestart makes it), never refused.
      `folder ${CURRENT_NEW}`,
      `write ${CURRENT_NEW}/settings-switch-${STAMP}-seatable-env.json`,
      'remaining deepinfra preview-team', `write ${CURRENT_NEW}/settings-switch-${STAMP}-deepinfra-remaining.json`,
      'remaining anthropic preview-team', `write ${CURRENT_NEW}/settings-switch-${STAMP}-anthropic-remaining.json`,
      'operator gate-check'
    ]);
    const [call] = operatorCalls(h.calls);
    expect(call!.opts.cwd).toBe(engine(NEW, 'api'));
    expect(call!.argv.slice(call!.argv.indexOf(`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`) + 1)).toEqual(['gate-check', '21',
      '--seatable-env', `${CURRENT_NEW}/settings-switch-${STAMP}-seatable-env.json`,
      '--gate-remaining', `deepinfra=${CURRENT_NEW}/settings-switch-${STAMP}-deepinfra-remaining.json`, '--gate-remaining', `anthropic=${CURRENT_NEW}/settings-switch-${STAMP}-anthropic-remaining.json`]);
  });

  it('the switch\'s live check refuses with the operator\'s codes, or the fingerprint\'s, before the switch writes anything; the public server has no gates', async () => {
    const off = host({ operator: () => result('', 1, 'DEBATEAI_SETTINGS_REFUSED {"command":"gate-check","code":"SETTINGS_GATE_LIVE_CHECK_FAILED","codes":["SETTINGS_GATE_MODEL_DISABLED:deepinfra:deepseek-ai/DeepSeek-V4.1-Flash-1017"]}\n') });
    expect(await refusal(checkSettingsGatesLive({ label: NEW, version: 21, layout: LAYOUT, deps: off.deps }))).toMatchObject({ code: 'SETTINGS_GATE_LIVE_CHECK_FAILED',
      fields: { codes: ['SETTINGS_GATE_MODEL_DISABLED:deepinfra:deepseek-ai/DeepSeek-V4.1-Flash-1017'] } });
    const deepinfra = LAYOUT.gates.find((gate: { name: string }) => gate.name === 'deepinfra')!;
    const stale = host({ gateFiles: { ...gateFilesOf(), [`${deepinfra.folder}/${GATE_HELPER_FILE}`]: 'x' } });
    expect(await refusal(checkSettingsGatesLive({ label: NEW, version: 21, layout: LAYOUT, deps: stale.deps }))).toMatchObject({ code: 'SETTINGS_GATE_HELPER_DIFFERS', fields: { codes: [differs('deepinfra')] } });
    expect(operatorCalls(stale.calls)).toEqual([]);
    const silent = host({ operator: () => result('', null, '', { timedOut: true }) });
    expect((await refusal(checkSettingsGatesLive({ label: NEW, version: 21, layout: LAYOUT, deps: silent.deps }))).code).toBe('SETTINGS_OPERATOR_UNAVAILABLE');
    const vps = host();
    expect(await checkSettingsGatesLive({ label: NEW, version: 21, layout: common.VPS_LAYOUT, deps: vps.deps })).toEqual({ version: 21, checked: false });
    expect(vps.calls).toEqual([]);
    // A folder that cannot be made is a refusal before anything is saved or asked.
    const noFolder = host();
    noFolder.deps.ensureCurrentDir = async () => { throw Object.assign(new Error('x'), { code: 'LIFECYCLE_DIRECTORY_REFUSED' }); };
    expect((await refusal(checkSettingsGatesLive({ label: NEW, version: 21, layout: LAYOUT, deps: noFolder.deps }))).code).toBe('CURRENT_DIRECTORY_REFUSED');
    expect([noFolder.files, operatorCalls(noFolder.calls)]).toEqual([{}, []]);
  });

  it('one plain hint line per new code', () => {
    for (const code of ['SETTINGS_GATE_THINKING_UNREVIEWED:Qwen/Qwen3.8-Flash:high', 'SETTINGS_GATE_TOKEN_CEILING:synthesizerCallBound:zai-org/GLM-5.3-Flash',
      'SETTINGS_GATE_HELPER_DIFFERS:anthropic', 'PREVIEW_LINE_UP_REQUIRED', 'SETTINGS_CHECK_DETAIL_UNPRINTABLE',
      'SETTINGS_GATE_MODEL_DISABLED:deepinfra:zai-org/GLM-5.3-Flash', 'SETTINGS_GATE_UNANSWERED:anthropic', 'SETTINGS_GATE_LIVE_CHECK_FAILED',
      // Final fix wave S6: the loaders' line-up and thinking codes the API half reports as they are.
      'PREVIEW_THINKING_LEVELS_INVALID:level:Qwen/Qwen3.8-Flash', 'PREVIEW_LINE_UP_POLICY_INVALID:maker_rule', 'PREVIEW_LINE_UP_ENV_CONFLICT',
      'PREVIEW_SCORECARD_CONFLICT',
      // Condition 6's seating codes say which kind of AI may not be seated, and what to do (NOT_SERVED_TO_US's is pinned above).
      'SETTINGS_GATE_PARTNER_SERVED:Qwen/Qwen3.8-Flash', 'SETTINGS_GATE_REPLACED:deepseek-ai/DeepSeek-V4.1-Flash',
      // V4 start step, Task 42: the pot guard's four codes and the start step that would never run.
      'GATE_POT_BELOW_ONE_DEBATE:anthropic:plus:question:d2:p7:web', 'GATE_POT_SPENT_TODAY:deepinfra', 'GATE_POT_UNREPORTED:anthropic',
      'GATE_POT_UNANSWERED:perplexity', 'START_STEP_UNREACHABLE:plus:SCORECARD',
      // The older grading is retired: a version without the engine row in force fails both halves' loaders.
      'ENGINE_ROW_REQUIRED',
      // Final review B-I1 and E2/E3: the two result notes, each with its own plain hint, never the refusal's.
      'END_GAME_OFF_UNDER_THIS_VERSION', 'END_GAME_OFF_BY_OWNER_SETTING']) {
      const hint = hintFor(code);
      expect(hint, code).not.toBe(CHECK_HINTS.DEFAULT);
      expect(hint, code).toMatch(/^[a-z][^\n]*[a-z)]$/u);
      // No figure in any hint (a pot or a price never reaches the operator's text).
      expect(hint, code).not.toMatch(/\$|\d[.,]\d/u);
    }
    expect([CHECK_HINTS.END_GAME_OFF_UNDER_THIS_VERSION, CHECK_HINTS.END_GAME_OFF_BY_OWNER_SETTING].every((hint) => hint.startsWith('a note, not a failure: '))).toBe(true);
    expect([CHECK_HINTS.GATE_POT_BELOW_ONE_DEBATE, CHECK_HINTS.GATE_POT_SPENT_TODAY, CHECK_HINTS.GATE_POT_UNREPORTED, CHECK_HINTS.GATE_POT_UNANSWERED,
      CHECK_HINTS.START_STEP_UNREACHABLE]).toEqual([
      'one debate at this choice does not fit that spending gate\'s daily pot: raise that pot, or narrow How wide for that plan (the owner decides)',
      'a note, not a failure: that spending gate has already spent too much of today\'s pot for one more debate at the widest choice; it resets at midnight',
      'a spending gate does not report its daily pot: install this release\'s gate code there first (the release guide\'s same-helper steps), then check again',
      'a spending gate did not answer the pot question: check it runs this release\'s gate code, then check again',
      'the start step is switched on for this plan but would not run: the owner decides whether to clear the scorecard or turn the step off for that plan'
    ]);
    // The code the API and the runner throw, word for word, and its hint; no hint names the engine switch any more.
    expect(CHECK_HINTS.ENGINE_ROW_REQUIRED).toBe('the version has no engine row, or its engine row is switched off, and this release runs no debate without one: choose a version whose engine row is on');
    expect(Object.keys(CHECK_HINTS)).toContain(ENGINE_ROW_REQUIRED);
    expect(Object.keys(CHECK_HINTS).filter(code => code.includes('ENGINE_OFF'))).toEqual([]);
    expect(Object.values(CHECK_HINTS).filter(hint => /engine 2/u.test(String(hint)))).toEqual([]);
    expect(hintFor('SETTINGS_NEEDS_ENV_CHANGE:TARGET:claude-haiku-5-5')).toBe(CHECK_HINTS.SETTINGS_NEEDS_ENV_CHANGE);
    expect(hintFor('SETTINGS_NEEDS_ENV_CHANGE:GATE_SOCKET:anthropic')).toBe(CHECK_HINTS.SETTINGS_NEEDS_ENV_CHANGE);
  });
});

describe('the switch\'s settings plan (ruling R12)', () => {
  const plan = (stdout: string, code = 0, stderr = '') => () => result(stdout, code, stderr);
  it('asks the new release\'s own operator first, else the other release\'s; neither: nothing planned, nothing run', async () => {
    const both = host({ existing: [`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`, `${engine(OLD, 'api')}/${OPERATOR_ENTRY}`],
      operator: plan(`DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"${NEW_KEY}","expectedActiveSettings":"19","activate":null}\n`) });
    expect(await planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], layout: LAYOUT, deps: both.deps })).toEqual({ expectedActiveSettings: 19, activate: null, planned: true });
    const [call] = operatorCalls(both.calls);
    expect(call!.opts.cwd).toBe(engine(NEW, 'api'));
    expect(call!.argv.slice(-2)).toEqual(['switch-plan', NEW_KEY]);
    // A rollback to a release that predates §13: the newer release's operator plans it.
    const older = host({ existing: [`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`],
      operator: plan(`DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"${OLD_KEY}","expectedActiveSettings":"20","activate":"19"}\n`) });
    expect(await planSettingsForSwitch({ newKey: OLD_KEY, labels: [OLD, NEW], activate: 'rollback', layout: LAYOUT, deps: older.deps })).toEqual({ expectedActiveSettings: 20, activate: 19, planned: true });
    // Ruling R78: the rollback's choice is the operator's (switch-plan --rollback: keep, last active on that release, site).
    expect(operatorCalls(older.calls)[0]!.argv.slice(-3)).toEqual(['switch-plan', OLD_KEY, '--rollback']);
    expect((await refusal(planSettingsForSwitch({ newKey: OLD_KEY, labels: [OLD, NEW], activate: 'latest-passed', layout: LAYOUT, deps: host().deps }))).code).toBe('ARGUMENTS_REFUSED');
    const pinned = host({ existing: [`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`],
      operator: plan(`DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"${NEW_KEY}","expectedActiveSettings":"19","activate":"21"}\n`) });
    await planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], activate: 21, layout: LAYOUT, deps: pinned.deps });
    expect(operatorCalls(pinned.calls)[0]!.argv.slice(-4)).toEqual(['switch-plan', NEW_KEY, '--activate', '21']);
    for (const [layout, deps] of [[LAYOUT, host().deps], [common.VPS_LAYOUT, host({ existing: [`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`] }).deps]] as const) {
      expect(await planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], layout, deps })).toEqual({ expectedActiveSettings: null, activate: null, planned: false });
    }
  });

  it('a new release that has not passed the pointer refuses with what it passed; any other answer is SETTINGS_PLAN_UNAVAILABLE', async () => {
    const existing = [`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`];
    const refused = host({ existing, operator: plan('', 4, 'warning\nDEBATEAI_SETTINGS_REFUSED {"command":"switch-plan","code":"SETTINGS_VERSION_NOT_PASSED","passed":["20","21"]}\n') });
    expect(await refusal(planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], layout: LAYOUT, deps: refused.deps })))
      .toMatchObject({ code: 'SETTINGS_VERSION_NOT_PASSED', fields: { passed: ['20', '21'] } });
    for (const answer of [plan('', 2), plan(`DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"${OLD_KEY}","expectedActiveSettings":null,"activate":null}\n`),
      plan('DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"x"\n'), plan(`DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"${NEW_KEY}","expectedActiveSettings":"019","activate":null}\n`)]) {
      const h = host({ existing, operator: answer });
      expect((await refusal(planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], layout: LAYOUT, deps: h.deps }))).code).toMatch(/^SETTINGS_(PLAN|OPERATOR)_UNAVAILABLE$/);
    }
    const timedOut = host({ existing, operator: () => result('', null, '', { timedOut: true }) });
    expect((await refusal(planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW], layout: LAYOUT, deps: timedOut.deps }))).code).toBe('SETTINGS_OPERATOR_UNAVAILABLE');
  });
});

describe('the release guard and the lock (fix round 1)', () => {
  it('a release that fails the source check runs nothing: no half, no operator, no write (RELEASE_UNVERIFIED)', async () => {
    for (const failing of [root(NEW, 'runner'), root(NEW, 'api')]) {
      const h = host({ guardFails: [failing] });
      expect(await refusal(checkSettingsVersion({ label: NEW, version: 21, layout: LAYOUT, deps: h.deps }))).toMatchObject({ code: 'RELEASE_UNVERIFIED', fields: { cause: 'RELEASE_PATH_NOT_ROOT_ONLY' } });
      expect([h.calls, h.files]).toEqual([[], {}]);
    }
    const activate = host({ guardFails: [root(OLD, 'api')] });
    expect((await refusal(activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: activate.deps }))).code).toBe('RELEASE_UNVERIFIED');
    expect([activate.calls, activate.log.filter(line => line.startsWith('remaining'))]).toEqual([[], []]);
    const status = host({ guardFails: [root(OLD, 'api')] });
    expect((await refusal(settingsStatus({ layout: LAYOUT, deps: status.deps }))).code).toBe('RELEASE_UNVERIFIED');
    expect(status.calls).toEqual([]);
    const plan = host({ guardFails: [root(NEW, 'api')], existing: [`${engine(NEW, 'api')}/${OPERATOR_ENTRY}`] });
    expect((await refusal(planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], layout: LAYOUT, deps: plan.deps }))).code).toBe('RELEASE_UNVERIFIED');
    expect(plan.calls).toEqual([]);
  });

  it('the operator\'s folder is the lock\'s API source root, and the guard covers the files it loads', async () => {
    const fallback = '/opt/debateai-v3-preview/releases/auth-dev-fallback-new-v1-api';
    const h = host({ apiRoots: { [NEW]: fallback }, existing: [`${fallback}/dialectical-engine/${OPERATOR_ENTRY}`],
      operator: () => result(`DEBATEAI_SETTINGS_SWITCH_PLAN {"releaseKey":"${NEW_KEY}","expectedActiveSettings":"19","activate":null}\n`) });
    await planSettingsForSwitch({ newKey: NEW_KEY, labels: [NEW, OLD], layout: LAYOUT, deps: h.deps });
    expect(operatorCalls(h.calls)[0]!.opts.cwd).toBe(`${fallback}/dialectical-engine`);
    expect(h.log[0]).toBe(`guard ${fallback} api ${OPERATOR_IMPORTS.map((path: string) => `dialectical-engine/${path}`).join(' ')}`);
    expect(OPERATOR_IMPORTS).toEqual(['node_modules/tsx/dist/loader.mjs', 'tools/settings-version/cli.ts', 'tools/settings-version/settings-operator.ts']);
  });

  it('release-guard.mjs verifies a runner release as role runner (its launcher\'s own check); any other role refuses first', async () => {
    const guard = await import('../../deploy/' + 'preview-lifecycle/v1/release-guard.mjs');
    const roles: string[] = [];
    let reads = 0;
    const readArtifact = async () => { reads += 1; return { uid: 0 }; };
    const verifyManifest = async (_source: unknown, expected: { role: string }) => { roles.push(expected.role); throw new Error('stop'); };
    const plan = { sourceManifest: { sha256: 'a'.repeat(64) }, sourceRevision: 'b'.repeat(40), sourceTree: 'c'.repeat(40), sourceRoot: root(NEW, 'runner') };
    for (const role of ['runner', undefined]) {
      await expect(guard.verifyReleaseForImport({ plan, importPaths: ['/x'], ...(role ? { role } : {}), readArtifact, verifyManifest })).rejects.toMatchObject({ code: 'RELEASE_UNVERIFIED' });
    }
    expect(roles).toEqual(['runner', 'api']);
    await expect(guard.verifyReleaseForImport({ plan, importPaths: ['/x'], role: 'ui', readArtifact, verifyManifest })).rejects.toMatchObject({ code: 'RELEASE_UNVERIFIED' });
    expect(reads).toBe(2);
  });

  it('activate with both gates silent still asks the operator, with no answer at all: its condition 6 refuses (ruling R59)', async () => {
    const h = host({ remaining: { deepinfra: null, anthropic: null },
      operator: () => result('', 1, 'DEBATEAI_SETTINGS_REFUSED {"command":"activate","code":"SETTINGS_GATE_LIVE_CHECK_FAILED","codes":["SETTINGS_GATE_UNANSWERED:anthropic","SETTINGS_GATE_UNANSWERED:deepinfra"]}\n') });
    const out = await activateSettings({ version: 21, by: 'owner', reason: 'x', layout: LAYOUT, deps: h.deps });
    expect(out.code).toBe(1);
    expect(operatorCalls(h.calls)[0]!.argv.filter(part => part === '--gate-remaining')).toEqual([]);
  });
});

describe('settings-version.mjs (root CLI)', () => {
  const sink = () => { const lines: string[] = []; return { lines, stream: { write: (text: string) => { lines.push(text); return true; } } }; };
  const cli = async (argv: string[], deps: Record<string, unknown>, actor: { platform?: string; uid?: number } = {}) => {
    const stdout = sink(), stderr = sink();
    const code = await main(argv, { platform: 'linux', uid: 0, layout: LAYOUT, deps, stdout: stdout.stream, stderr: stderr.stream, ...actor });
    return { code, stdout: stdout.lines.join(''), stderr: stderr.lines.join('') };
  };

  it('check exits 0 on PASS and 2 on FAIL with one line; activate and status print the operator\'s own line and exit with its code', async () => {
    const pass = await cli(['check', NEW, '21'], host().deps);
    expect([pass.code, JSON.parse(pass.stdout).event]).toEqual([0, 'PREVIEW_SETTINGS_CHECKED']);
    const failed = host({ operator: () => result(`DEBATEAI_SETTINGS_VERDICT ${JSON.stringify({ releaseKey: NEW_KEY, version: '21', verdict: 'FAIL', digest: 'e'.repeat(64), codes: ['X_Y'] })}\n`, 1) });
    expect((await cli(['check', NEW, '21'], failed.deps)).code).toBe(2);
    const conflict = host({ operator: () => result('', 3, 'tsx warning\nDEBATEAI_SETTINGS_REFUSED {"command":"activate","code":"SETTINGS_ACTIVATION_CONFLICT"}\n') });
    const activate = await cli(['activate', '21', '--by', 'owner', '--reason', 'a b c'], conflict.deps);
    expect([activate.code, activate.stdout, activate.stderr]).toEqual([3, '', 'DEBATEAI_SETTINGS_REFUSED {"command":"activate","code":"SETTINGS_ACTIVATION_CONFLICT"}\n']);
    const status = await cli(['status'], host().deps);
    expect([status.code, status.stdout]).toEqual([0, `DEBATEAI_SETTINGS_STATUS {"currentRelease":"${OLD_KEY}","pointer":"19","effectiveActive":"19","passed":["19"]}\n`]);
  });

  it('refuses any other argument shape, and anyone but root on Linux, before reading anything', async () => {
    for (const argv of [[], ['check', NEW], ['check', 'Bad', '21'], ['check', NEW, '021'], ['activate', '21', '--by', 'root:owner', '--reason', 'x'],
      ['activate', '21', '--by', 'owner', '--reason', ''], ['activate', '21', '--by', 'owner'], ['activate', '21', '--reason', 'x', '--by', 'owner'], ['status', 'x'], ['frobnicate']]) {
      const h = host();
      const out = await cli(argv, h.deps);
      expect([out.code, JSON.parse(out.stderr).reason], argv.join(' ')).toEqual([1, 'ARGUMENTS_REFUSED']);
      expect(h.calls).toEqual([]);
    }
    for (const actor of [{ uid: 1000 }, { platform: 'darwin' }]) {
      const h = host();
      expect(JSON.parse((await cli(['status'], h.deps, actor)).stderr).reason).toBe('ACTOR_REFUSED');
      expect(h.calls).toEqual([]);
    }
  });

  it('ruling R77: a check whose FAIL would hit the active pair prints its refusal with the codes and hints, then the loud plain line; exit 1, nothing recorded', async () => {
    const codes = ['SETTINGS_HASH_UNDECLARED:mapContractHash'];
    const h = host({ halves: { runner: result(`${checkLine('runner', codes)}\n`, 1), api: result(`${checkLine('api')}\n`, 0) },
      operator: () => result('', 5, `DEBATEAI_SETTINGS_REFUSED {"command":"verdict","code":"SETTINGS_VERDICT_ACTIVE_PAIR","codes":${JSON.stringify(codes)}}\n${ACTIVE_PAIR_FAIL_LINE}\n`) });
    const out = await cli(['check', NEW, '21'], h.deps);
    expect([out.code, out.stdout]).toEqual([1, '']);
    const [refused, plain, ...rest] = out.stderr.split('\n');
    expect(JSON.parse(refused!)).toEqual({ event: 'PREVIEW_SETTINGS_CHECK_REFUSED', label: NEW, reason: 'SETTINGS_VERDICT_ACTIVE_PAIR',
      fields: { receipt: `${CURRENT_NEW}/settings-check-21-${STAMP}.json`, codes, hints: [{ code: codes[0], hint: CHECK_HINTS.SETTINGS_HASH_UNDECLARED }] } });
    expect([plain, rest]).toEqual([ACTIVE_PAIR_FAIL_LINE, ['']]);
    // The same plain words as the operator module's (one source of the sentence each side; pinned equal here).
    expect(ACTIVE_PAIR_FAIL_LINE).toBe(operatorModule.ACTIVE_PAIR_FAIL_LINE);
  });
});

describe('the files root hands the operator (final fix wave S11)', () => {
  it('the operator\'s group is postgres\'s primary group, read through getent; anything else refuses OPERATOR_GROUP_UNKNOWN', async () => {
    const runs: string[][] = [];
    const run = (stdout: string, code = 0) => async (argv: string[]) => { runs.push(argv); return result(stdout, code); };
    expect(await operatorGroupGid({ layout: LAYOUT, run: run('postgres:x:105:112:PostgreSQL administrator,,,:/var/lib/postgresql:/bin/bash\n') })).toBe(112);
    expect(runs[0]).toEqual(['/usr/bin/getent', 'passwd', 'postgres']);
    for (const [stdout, code] of [['', 2], ['postgres:x:105:0:root group:/var/lib/postgresql:/bin/bash\n', 0], ['other:x:105:112::/:/bin/sh\n', 0], ['postgres:x:105\n', 0],
      ['postgres:x:105:abc::/:/bin/sh\n', 0]] as const) {
      expect((await refusal(operatorGroupGid({ layout: LAYOUT, run: run(stdout, code) }))).code, stdout).toBe('OPERATOR_GROUP_UNKNOWN');
    }
  });

  it('every file root writes for the operator is 0640, root\'s, in the group the operator runs as (never world-readable)', async () => {
    const uid = process.getuid!(), gid = process.getgid!();
    const artifactsRoot = await mkdtemp(join(tmpdir(), 'finalfix-ops-s11-'));
    const layout = { ...LAYOUT, artifactsRoot, ownerUid: uid, ownerGid: gid };
    const folder = join(artifactsRoot, `lifecycle-current-${NEW}`);
    await mkdir(folder, { mode: 0o755 });
    const h = host();
    let asked = 0;
    const deps: Record<string, unknown> = { ...h.deps, operatorGid: async () => { asked += 1; return gid; } };
    delete deps.writeFile;
    const r = await checkSettingsVersion({ label: NEW, version: 21, layout, deps });
    const written = [r.receipt, `${folder}/settings-check-21-${STAMP}-runner.txt`, `${folder}/settings-check-21-${STAMP}-api.txt`];
    for (const path of written) {
      const info = await stat(path);
      expect([info.mode & 0o777, info.uid, info.gid], path).toEqual([0o640, uid, gid]);
    }
    // The group is read once per command, before the first file.
    expect(asked).toBe(1);
    // The switch's live check: the hand-over and each gate answer the same way.
    const live = host({ operator: () => result('DEBATEAI_SETTINGS_GATES_SERVE {"version":"21"}\n') });
    const liveDeps: Record<string, unknown> = { ...live.deps, operatorGid: async () => gid };
    delete liveDeps.writeFile;
    await checkSettingsGatesLive({ label: NEW, version: 21, layout, deps: liveDeps });
    for (const name of ['seatable-env', 'deepinfra-remaining', 'anthropic-remaining']) {
      const info = await stat(`${folder}/settings-switch-${STAMP}-${name}.json`);
      expect([info.mode & 0o777, info.gid], name).toEqual([0o640, gid]);
    }
  });
});
