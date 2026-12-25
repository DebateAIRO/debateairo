// Root-only release staging tool for the v3 preview (Linux, Node v26.8.2).
//
// Plain words: the reviewed preview operator (deploy/preview-auth-dev/v1) knows how to hash a
// release, build its website and check every plan, but it had no command line, so releases were
// staged with throwaway scripts and hand-edited JSON. This file is that missing command line.
// It only calls the reviewed functions, derives every changed field from the files they
// produced, runs the reviewed checks before writing, and never overwrites a file.
//
//   release-artifacts.mjs source-manifest --repository <clean git clone> --root <release root> --role api|ui|runner --out <file>
//   release-artifacts.mjs build-env --release-key <key> [--models glm-only|multi-model|all-models] [--origin <listed public origin>]
//       (--origin names the public name ui.env answers as, one of public-origins.mjs; default the test name. The website
//        reads neither PUBLIC_APP_URL nor TURNSTILE_SITE_KEY when it is built, so one build serves either name)
//   release-artifacts.mjs ui-build --source <ui source manifest> --release-key <key> [--models glm-only|multi-model|all-models] --out <file>
//       (--models picks the website's public model list; default glm-only, the legacy GLM-only list)
//       (--release-key names the release the website is built for, r<site version>-<first 12 hex of the UI source's
//        revision>: side-by-side spec §1, §7; ui-build refuses a key of another revision)
//   release-artifacts.mjs verify --source <source manifest> [--ui-build <ui build manifest>]
//   release-artifacts.mjs operator-digest --source <source manifest>
//   release-artifacts.mjs launch-plan --service api|ui|runner --slot A|B --from <existing plan> --root <release root>
//       (--slot alone names the ports, --root alone names the env file <service>-<label>.env: side-by-side spec §6, §10)
//       (--service runner may name the API plan as --from: the runner's identity then comes from its OS account)
//       --source-manifest <file> [--ui-build <file>] --native-attestation <file> [--publication <publish output>] --out <file>
//   release-artifacts.mjs native-plan --operation apply-and-plan|plan|publish|verify --from <existing native plan>
//       --source-manifest <candidate api source manifest> [--proposal <plan output> --approved-delta-sha256 <owner's yes>]
//       [--publication <publish output>] [--checker glm|deepseek --deepseek-enabled-on-gate yes] --out <file>
//       [--role-rotation on|off] [--call-concurrency '<JSON object>'] [--debate-shape off|'<JSON object>'] [--question-language '<JSON object>']
//       [--length-guidance '<JSON object>'] [--engine-version '<JSON object>'] [--line-up <line-up file>] [--answer-seats '<JSON object>']
//       [--hosted-billing '<JSON object>'] [--panel-scoring per-path|per-argument] [--end-game on|off]
//       [--ask-clarify-policy '<JSON object>']
//       (--checker, --role-rotation, --call-concurrency and --hosted-billing only with --operation plan; publish carries the plan's choices;
//        defaults glm, on and the base's call-concurrency row kept as it is (or none); --role-rotation off publishes the rotation row disabled: the preview's rollback;
//        --call-concurrency '{"perDebate":12,"perModelPerDebate":3,"perModelPerRunner":{"default":50}}' publishes that row;
//        --hosted-billing '{"billing":"off","perRunCeilingMicros":…,"dailyCeilingMicros":…,"askRoomReads":{"limit":…,"windowMs":…,"capacity":…}}'
//        composes a HOSTED version with kit v3 (the owner's values); verify and apply-and-plan carry it from --from)
//       (--debate-shape only with --operation plan; publish carries the plan's choice; default: the base's debate shape
//        row kept as it is, or none; --debate-shape off publishes the row disabled: the preview's rollback)
//       (--question-language only with --operation plan; publish carries the plan's choice; default: the base's
//        question-language row kept as it is, or none (the code's start values); no off word: '"fastCheck": null' in the
//        policy switches the fast language check off)
//       (--length-guidance only with --operation plan; publish carries the plan's choice; default: the base's length-guidance row
//        kept as it is, or none)
//       (--ask-clarify-policy only with --operation plan; publish carries the plan's choice; default: the base's askClarifyPolicy row
//        kept as it is, or none: the clarifying call may take 120 s and the person may go on after 15 s)
//       (--panel-scoring only with --operation plan; publish carries the plan's choice; default: the base's panelScoringPolicy row
//        kept as it is, or none, which is one panel call per argument and model; per-path scores a path debate's round in one call
//        per grading model; per-argument publishes the row back to one call per argument: the way back, no code change)
//       (--end-game only with --operation plan; publish carries the plan's choice; default: the debate shape row stays as the base
//        (or --debate-shape) has it, so an answer that is the thing a person asked for never comes on, or goes off, by itself;
//        on: the version writes such answers; off: it writes none, in a row every earlier release can read)
//       (--engine-version only with --operation plan; publish carries the plan's choice; default: the base's engine row kept as it is;
//        no off word: the kit refuses a version without the engine row in force (engine-row-required). The row needs the length row beside it)
//       (--line-up and --answer-seats only with --operation plan; publish carries the plan's choices (side-by-side spec §13
//        addition D23): --line-up names a root-owned 0644 JSON file in the artifacts folder holding the plan member that
//        check-thinking-levels.ts --print-line-up prints ({"lineUp":{…}}) or the bare line-up; default: the base's
//        previewLineUpPolicy row kept as it is, or none (the env's line-up). --answer-seats '{"writer":"preview:…","checker":
//        "preview:…"}' (optional "storyteller", "storyChecker") chooses the four answer seats, never beside --checker and
//        never with the writer as its own checker; default: today's seats)
//   release-artifacts.mjs database-ahead --older-source-manifest <old candidate api manifest> --newer-source-manifest <new candidate api manifest>
//       --out <artifacts folder>/database-ahead-<older label>.json
//       (side-by-side spec §5: the database steps the newer release adds, each with both n1 header lines, and the newer
//        release's own chain; root installs it as /etc/debateai-v3-preview/auth-dev-v1/database-ahead-<older label>.json and
//        pins it with prestart.mjs accept-ahead, so the older release can restart beside the newer database)
//   release-artifacts.mjs site-inputs --operation report|compose --from <the live settings version's verify plan> --site '<JSON object>'
//       [--change '<input names>'] [--limits '<plan ids>'] [--out <artifacts folder>/site-inputs.json]
//       (the site's numbers for an upload, site-inputs.mjs: --site is the owner's server file as one JSON object, compared
//        input by input with the hosted inputs of --from. report prints the lines only (which input, plan and member
//        differs, and whether a number went up or down; never an amount). compose also needs --out, and writes the new
//        version's hosted inputs there: the live version's, with exactly the inputs --change names taken from the file. It
//        refuses unless --change names every input that differs and no other, and --limits names every plan whose limits
//        change, up or down, for the people already on it, and no other)
//   release-artifacts.mjs team-funding-env --site '<JSON object>'
//       (the eight INTERNAL_ALLOWANCE_* lines of the API file that switch team funding on with the limits of --site's
//        `teamFunding`, native-operator.mjs teamFundingEnvironmentLines; --site is the owner's server file as one JSON
//        object. Unlike every other command, it prints the owner's four limits: they are the API file's own values.
//        Refuses TEAM_FUNDING_ABSENT when the file has no `teamFunding`, SITE_INPUTS_REFUSED when its limits break the rules)
//
// It reads only root-owned 0644 JSON files (so never an env file or a secret: those are 0640/0600)
// and writes only new root-owned 0644 compact JSON files below the fixed artifacts folder.
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readFile, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize } from 'node:path';
import { pathToFileURL } from 'node:url';
import { protectedPath, sha256, strictJson, withPrivateBytes } from '../../preview-auth-dev/v1/custody.mjs';
import { generateSourceManifest, operatorFiles, operatorManifestSha256, verifySourceManifest } from '../../preview-auth-dev/v1/source-manifest.mjs';
import { buildUiArtifact, verifyUiBuildManifest } from '../../preview-auth-dev/v1/ui-build.mjs';
import { PREVIEW_ENV_ROOT, PREVIEW_SLOTS, labelOfSourceRoot, parsePublicArtifactBytes, previewEnvironmentPath, validateLaunchPlan } from '../../preview-auth-dev/v1/launch-plan.mjs';
import { validateNativeAttestation } from '../../preview-auth-dev/v1/native-attestation.mjs';
import { validatePublication } from '../../preview-auth-dev/v1/runtime-receipt.mjs';
import { PREVIEW_ORIGIN, PREVIEW_SITE_KEY } from '../../preview-auth-dev/v1/turnstile-custody.mjs';
import { publicSiteOf } from '../../preview-auth-dev/v1/public-origins.mjs';
import { PREVIEW_MODEL_ROSTER_FLAGS, RELEASE_KEY_PATTERN } from '../../preview-auth-dev/v1/environment.mjs';
import { runBounded } from '../../preview-lifecycle/v1/common.mjs';
import { addedMigrations, n1Headers } from '../../preview-lifecycle/v1/migration-steps.mjs';
import { DATABASE_AHEAD_MAX_BYTES, DATABASE_AHEAD_MAX_CHAIN_BYTES, DATABASE_AHEAD_MAX_STEPS, DATABASE_AHEAD_SCHEMA, validateDatabaseAheadFile } from '../../preview-auth-dev/v1/database-ahead.mjs';
import { SiteInputsRefusal, compareSiteInputs, composeSiteInputs } from './site-inputs.mjs';

/** The fixed server folders the reviewed launchers already require (launch-plan.mjs: ROOT, the artifact file pattern, prepareLaunch's plan path). */
export const LAYOUT = Object.freeze({
  artifactsRoot: '/opt/debateai-v3-preview/artifacts',
  releasesRoot: '/opt/debateai-v3-preview/releases',
  // prestart.mjs writes here on every start; a release plan must never be written into it.
  currentDir: '/opt/debateai-v3-preview/artifacts/lifecycle-current',
  ownerUid: 0,
  ownerGid: 0
});

/** The reviewed public model lists, by stage name (environment.mjs PREVIEW_MODEL_ROSTER_FLAGS); glm-only is the default. */
export const UI_MODEL_ROSTERS = Object.freeze(Object.keys(PREVIEW_MODEL_ROSTER_FLAGS));
const DEFAULT_MODEL_ROSTER = 'glm-only';
/**
 * The RELEASE_KEY of the build-value template below. It is never a release key: every build and every build-env names
 * its own (`--release-key`), and a build given this text refuses (apps/ui/release-edge.mjs: RELEASE_KEY_INVALID).
 */
export const RELEASE_KEY_NOT_GIVEN = 'RELEASE_KEY_NOT_GIVEN';
const publicBuildValues = (flag, releaseKey) => Object.freeze({ NODE_ENV: 'production', PUBLIC_APP_URL: PREVIEW_ORIGIN, NEXT_PUBLIC_PREVIEW_FREE_MODEL_IDS_JSON: flag, TURNSTILE_SITE_KEY: PREVIEW_SITE_KEY, RELEASE_KEY: releaseKey });
/**
 * Public values the website is BUILT with. Each one is a value the reviewed runtime gate
 * (environment.mjs narrowEnvironment, service ui) admits from ui.env, imported from the same
 * constants, so the build and the running site cannot disagree. Nothing here is read from ui.env.
 * PUBLIC_APP_URL and TURNSTILE_SITE_KEY are the test name's: the website reads neither when it is
 * built (the site key is read per request, the public name only by the ask proxy at run time), so
 * the same build serves the other listed name too; build-env --origin gives that name's values.
 * The model list is one of the reviewed lists, picked by stage name (`--models`); the build records
 * which one (ui-build.mjs), and the UI launcher demands that ui.env names the same list.
 * RELEASE_KEY is the release the build is for (side-by-side spec §1, §7): the website bakes its code part in and
 * refuses to serve under another release's key; the UI launcher demands ui.env's key be the plan's.
 */
export function uiPublicBuildValues(releaseKey, models = DEFAULT_MODEL_ROSTER) {
  if (typeof models !== 'string' || !UI_MODEL_ROSTERS.includes(models)) refuse('ARGUMENTS_REFUSED', ['--models']);
  if (typeof releaseKey !== 'string' || !RELEASE_KEY_PATTERN.test(releaseKey)) refuse('RELEASE_KEY_REFUSED', ['--release-key']);
  return publicBuildValues(PREVIEW_MODEL_ROSTER_FLAGS[models], releaseKey);
}
/** The default (glm-only) public build values, with RELEASE_KEY_NOT_GIVEN where each build puts its own key. */
export const UI_PUBLIC_BUILD_VALUES = publicBuildValues(PREVIEW_MODEL_ROSTER_FLAGS[DEFAULT_MODEL_ROSTER], RELEASE_KEY_NOT_GIVEN);
/** The complete environment of the build child: the public values plus fixed tool settings. */
export const UI_BUILD_ENVIRONMENT = Object.freeze({
  PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8', LC_ALL: 'C.UTF-8', TZ: 'UTC', CI: 'true', NEXT_TELEMETRY_DISABLED: '1',
  ...UI_PUBLIC_BUILD_VALUES
});
/**
 * pnpm, next and the route check start `node` from PATH. Put the running Node's own folder first
 * (as prestart.mjs nativeVerifyArgv does), so the build runs on the Node the manifest records.
 */
export const buildEnvironment = (releaseKey, execPath = process.execPath, models = DEFAULT_MODEL_ROSTER) => ({ ...UI_BUILD_ENVIRONMENT, ...uiPublicBuildValues(releaseKey, models), PATH: `${dirname(execPath)}:${UI_BUILD_ENVIRONMENT.PATH}` });
/**
 * The owner's early use (tools/source-map-hotfix.mjs, approved 2026-11-01): the release root was installed through that
 * helper, so pnpm recorded its exemption; the build's own `pnpm` re-checks the install, and without the same exemption it
 * recreates node_modules and refuses the young versions (R22 staging, 2026-11-02). The helper decides from the root's own
 * workspace and lockfile: the same exact versions, each only until its seven days are up, and nothing once all are.
 */
async function readPackagePolicy(sourceRoot) {
  const root = join(sourceRoot, 'dialectical-engine');
  return { workspace: await readFile(join(root, 'pnpm-workspace.yaml'), 'utf8'), lock: await readFile(join(root, 'pnpm-lock.yaml'), 'utf8') };
}
/**
 * The whole environment of the website build for the release root <sourceRoot>: buildEnvironment plus the owner's early
 * use, as the helper decides it from the root's own package rules. ui-build uses it, and so does the pre-upload checker
 * (tools/upload-check/website-build.mjs), so the Mac builds with exactly what the server will. A missing or tampered
 * package rule refuses UI_BUILD_PACKAGE_POLICY_REFUSED. <now> and <readPackagePolicy> are there for tests.
 */
export async function uiBuildEnvironment(sourceRoot, releaseKey, execPath = process.execPath, { models = DEFAULT_MODEL_ROSTER, now = Date.now(), readPackagePolicy: read = readPackagePolicy } = {}) {
  const base = buildEnvironment(releaseKey, execPath, models);
  const policy = await read(sourceRoot).catch(() => refuse('UI_BUILD_PACKAGE_POLICY_REFUSED'));
  // Loaded here only: the shared server-tools folder (operator/lifecycle-v1) holds deploy/ alone, and caddy-slots.mjs
  // imports this file, so a top-level import of tools/ stopped release-switch.mjs there (R22 staging, 2026-11-02).
  try {
    const { childEnvironment } = await import('../../../tools/source-map-hotfix.mjs');
    return childEnvironment({ environment: base, now, workspace: policy.workspace, lock: policy.lock });
  } catch { return refuse('UI_BUILD_PACKAGE_POLICY_REFUSED'); }
}

const MAX_PUBLIC_ARTIFACT_BYTES = 16_777_216; // readPublicArtifact's bound
const MAX_PLAN_BYTES = 32_768; // prepareLaunch, prestart and native-operator read plans up to this size
const ROLES = ['api', 'ui', 'runner'];
const ACTOR_ENV = ['PATH', 'LANG', 'LC_ALL', 'TZ'];
const COMMANDS = Object.freeze({
  'source-manifest': { required: ['--repository', '--root', '--role', '--out'], optional: [] },
  'build-env': { required: ['--release-key'], optional: ['--models', '--origin'] },
  'ui-build': { required: ['--source', '--release-key', '--out'], optional: ['--models'] },
  verify: { required: ['--source'], optional: ['--ui-build'] },
  'operator-digest': { required: ['--source'], optional: [] },
  'launch-plan': { required: ['--service', '--slot', '--from', '--root', '--source-manifest', '--native-attestation', '--out'], optional: ['--ui-build', '--publication'] },
  'native-plan': { required: ['--operation', '--from', '--source-manifest', '--out'], optional: ['--proposal', '--approved-delta-sha256', '--publication', '--checker', '--deepseek-enabled-on-gate', '--role-rotation', '--call-concurrency', '--debate-shape', '--question-language', '--length-guidance', '--engine-version', '--line-up', '--answer-seats', '--hosted-billing', '--end-game', '--panel-scoring', '--ask-clarify-policy'] },
  'database-ahead': { required: ['--older-source-manifest', '--newer-source-manifest', '--out'], optional: [] },
  'site-inputs': { required: ['--operation', '--from', '--site'], optional: ['--change', '--limits', '--out'] },
  'team-funding-env': { required: ['--site'], optional: [] }
});

export class Refusal extends Error {
  constructor(code, fields) { super(code); this.code = code; if (fields) this.fields = fields; }
}
const refuse = (code, fields) => { throw new Refusal(code, fields); };
const escape = text => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const absolute = path => typeof path === 'string' && isAbsolute(path) && normalize(path) === path && !path.endsWith('/') && !/[\0-\x1f\x7f]/.test(path);
const releasePattern = layout => new RegExp(`^${escape(layout.releasesRoot)}/auth-dev-(candidate|fallback)-[a-z0-9-]{1,80}$`);
const artifactPattern = layout => new RegExp(`^${escape(layout.artifactsRoot)}/[a-z0-9-]+/[a-z0-9-]+\\.json$`);
const plainObject = value => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;

/** Exactly one subcommand, then known `--flag value` pairs: unknown, repeated or missing flags refuse. */
export function parseArguments(argv) {
  if (!Array.isArray(argv) || argv.length < 1 || !Object.hasOwn(COMMANDS, argv[0]) || (argv.length - 1) % 2 !== 0) refuse('ARGUMENTS_REFUSED');
  const spec = COMMANDS[argv[0]], allowed = [...spec.required, ...spec.optional], options = Object.create(null);
  for (let index = 1; index < argv.length; index += 2) {
    const flag = argv[index], value = argv[index + 1];
    if (!allowed.includes(flag) || flag in options || typeof value !== 'string' || !value || value.startsWith('-') || /[\0-\x1f\x7f]/.test(value)) refuse('ARGUMENTS_REFUSED', [flag]);
    options[flag] = value;
  }
  const missing = spec.required.filter(flag => !(flag in options));
  if (missing.length) refuse('ARGUMENTS_REFUSED', missing);
  return { command: argv[0], options };
}

/** Root on Linux with the measured Node, umask 022 and an emptied environment (env -i PATH=...). */
export function assertActor({ platform = process.platform, uid = process.getuid?.(), version = process.version, umask = process.umask(), env = process.env } = {}) {
  if (platform !== 'linux' || uid !== 0 || version !== 'v26.8.2' || umask !== 0o022 || Object.keys(env).some(key => !ACTOR_ENV.includes(key))) refuse('ACTOR_REFUSED');
}

/** A real, root-only directory: absolute, no link anywhere in its own name, owner + no group/other write. */
async function assertDirectory(path, layout, flag) {
  try {
    if (!absolute(path)) throw new Error('path');
    const stat = await lstat(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== layout.ownerUid || (stat.mode & 0o022) !== 0 || await realpath(path) !== path) throw new Error('dir');
  } catch { refuse('DIRECTORY_REFUSED', [flag]); }
}

/** Git, running as root, obeys the clone's own config (e.g. core.fsmonitor runs a program): it must be root-only too. */
async function assertRepository(path, layout) {
  await assertDirectory(path, layout, '--repository');
  try {
    for (const [name, directory] of [['.git', true], ['.git/config', false]]) {
      const stat = await lstat(join(path, name));
      if (stat.isSymbolicLink() || stat.isDirectory() !== directory || (!directory && !stat.isFile()) || stat.uid !== layout.ownerUid || (stat.mode & 0o022) !== 0) throw new Error(name);
    }
  } catch { refuse('DIRECTORY_REFUSED', ['--repository']); }
}

/**
 * Reads one root-owned 0644 JSON file through the reviewed custody reader (no-follow, single link,
 * bounded, root-owned non-writable parent). `kind` selects the reviewed public-inventory parser.
 */
async function readJson(path, { layout, flag, maxBytes, kind, artifact = true }) {
  if (!absolute(path) || !path.endsWith('.json') || (artifact && !artifactPattern(layout).test(path))) refuse('INPUT_PATH_REFUSED', [flag]);
  try {
    return await withPrivateBytes(path, { root: dirname(path), uid: layout.ownerUid, mode: 0o644, maxBytes },
      raw => ({ path, sha256: sha256(raw), value: kind === undefined ? strictJson(raw) : parsePublicArtifactBytes(raw, kind) }));
  } catch { return refuse('INPUT_REFUSED', [flag]); }
}

/** A source manifest the launchers would accept: root-owned, known role, a release root, git ids. */
async function readSource(path, { layout, flag }) {
  const file = await readJson(path, { layout, flag, maxBytes: MAX_PUBLIC_ARTIFACT_BYTES, kind: 'source' });
  const value = file.value;
  if (value.uid !== layout.ownerUid || !ROLES.includes(value.role) || !releasePattern(layout).test(value.sourceRoot ?? '')
    || !/^[a-f0-9]{40}$/.test(value.sourceRevision ?? '') || !/^[a-f0-9]{40}$/.test(value.sourceTree ?? '') || !Array.isArray(value.files)) refuse('SOURCE_MANIFEST_REFUSED', [flag]);
  return file;
}
/** What verifySourceManifest must find: the manifest's own binding plus the exact bytes on disk. */
const sourceBinding = file => ({ sourceRevision: file.value.sourceRevision, sourceTree: file.value.sourceTree, sourceRoot: file.value.sourceRoot, role: file.value.role, manifestSha256: file.sha256 });

/** Checked before any long work (and again by writeArtifact): the shape, the folders, and that nothing is there yet. */
export async function assertOutputFree(path, { layout = LAYOUT, name } = {}) {
  if (!absolute(path) || !artifactPattern(layout).test(path) || dirname(path) === layout.currentDir || (name !== undefined && !path.endsWith(`/${name}`))) refuse('OUTPUT_PATH_REFUSED');
  try { await protectedPath(path, { root: layout.artifactsRoot, uid: layout.ownerUid }); } catch { refuse('OUTPUT_PATH_REFUSED'); }
  const present = await lstat(path).then(() => true, error => (error?.code === 'ENOENT' ? false : refuse('OUTPUT_PATH_REFUSED')));
  if (present) refuse('OUTPUT_EXISTS');
}

/**
 * Compact JSON, no trailing newline, created with O_EXCL|O_NOFOLLOW (never replaces anything),
 * root:root 0644, fsynced, then read back through the reviewed custody reader.
 */
export async function writeArtifact(path, value, { layout = LAYOUT, maxBytes = MAX_PUBLIC_ARTIFACT_BYTES, name } = {}) {
  const bytes = Buffer.from(JSON.stringify(value));
  if (bytes.length < 1 || bytes.length > maxBytes) refuse('OUTPUT_TOO_LARGE');
  if (!absolute(path) || !artifactPattern(layout).test(path) || dirname(path) === layout.currentDir || (name !== undefined && !path.endsWith(`/${name}`))) refuse('OUTPUT_PATH_REFUSED');
  try { await protectedPath(path, { root: layout.artifactsRoot, uid: layout.ownerUid }); } catch { refuse('OUTPUT_PATH_REFUSED'); }
  let handle, written = false;
  try {
    handle = await open(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o644);
  } catch (error) { refuse(error?.code === 'EEXIST' ? 'OUTPUT_EXISTS' : 'OUTPUT_PATH_REFUSED'); }
  try {
    await handle.chown(layout.ownerUid, layout.ownerGid);
    await handle.chmod(0o644);
    for (let offset = 0; offset < bytes.length;) offset += (await handle.write(bytes, offset)).bytesWritten;
    await handle.sync();
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== layout.ownerUid || stat.gid !== layout.ownerGid || (stat.mode & 0o7777) !== 0o644 || stat.nlink !== 1 || stat.size !== bytes.length) throw new Error('stat');
    await handle.close(); handle = undefined;
    const folder = await open(dirname(path), constants.O_RDONLY);
    try { await folder.sync(); } catch { /* Some platforms refuse fsync on a directory. */ } finally { await folder.close(); }
    written = true;
  } catch { /* handled below */ }
  const digest = sha256(bytes);
  const readBack = written ? await withPrivateBytes(path, { root: dirname(path), uid: layout.ownerUid, gid: layout.ownerGid, mode: 0o644, maxBytes: bytes.length }, raw => sha256(raw)).catch(() => null) : null;
  if (readBack !== digest) {
    await handle?.close().catch(() => undefined);
    // This process created the file a moment ago (O_EXCL) in a root-only folder: remove the bad copy.
    await unlink(path).catch(() => undefined);
    refuse(written ? 'OUTPUT_READBACK_REFUSED' : 'OUTPUT_WRITE_REFUSED');
  }
  return { path, sha256: digest, bytes: bytes.length };
}

async function sourceManifestCommand(options, { layout, deps }) {
  const role = options['--role'], root = options['--root'], repository = options['--repository'];
  if (!ROLES.includes(role)) refuse('ARGUMENTS_REFUSED', ['--role']);
  if (!releasePattern(layout).test(root)) refuse('RELEASE_ROOT_REFUSED');
  await assertRepository(repository, layout);
  await assertDirectory(root, layout, '--root');
  if (repository === root || repository.startsWith(`${root}/`) || root.startsWith(`${repository}/`)) refuse('RELEASE_ROOT_REFUSED');
  await assertOutputFree(options['--out'], { layout });
  const manifest = await (deps.generateSourceManifest ?? generateSourceManifest)({ repositoryRoot: repository, sourceRoot: root, role, uid: layout.ownerUid });
  if (manifest?.sourceRoot !== root || manifest.role !== role || manifest.uid !== layout.ownerUid) refuse('SOURCE_MANIFEST_REFUSED');
  return writeArtifact(options['--out'], manifest, { layout });
}

/**
 * The public build values (for one reviewed model list and one release key) and their sha256, for comparing with ui.env
 * without printing it. <origin> is the listed public name ui.env answers as (public-origins.mjs; default the test name):
 * its origin and site key replace the build's, and any other text refuses.
 */
export function buildEnvironmentReport(releaseKey, models = DEFAULT_MODEL_ROSTER, origin = PREVIEW_ORIGIN) {
  const site = publicSiteOf(origin);
  if (!site) refuse('ARGUMENTS_REFUSED', ['--origin']);
  const values = { ...uiPublicBuildValues(releaseKey, models), PUBLIC_APP_URL: site.origin, TURNSTILE_SITE_KEY: site.turnstileSiteKey };
  return { schema: 'preview-release-ui-build-values-v1', values: Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value, sha256: sha256(value) }])) };
}

async function uiBuildCommand(options, { layout, deps }) {
  const models = options['--models'] ?? DEFAULT_MODEL_ROSTER, releaseKey = options['--release-key'];
  uiPublicBuildValues(releaseKey, models);
  const source = await readSource(options['--source'], { layout, flag: '--source' });
  if (source.value.role !== 'ui') refuse('SOURCE_ROLE_REFUSED');
  // Side-by-side spec §1, §7: the build bakes the key's code part in, so it must be this source's revision.
  if (releaseKey.slice(releaseKey.indexOf('-') + 1) !== source.value.sourceRevision.slice(0, 12)) refuse('RELEASE_KEY_REFUSED', ['--release-key']);
  await assertOutputFree(options['--out'], { layout });
  // A fresh build only: a folder that already has a build may be the one the live site serves.
  const buildRoot = join(source.value.sourceRoot, 'dialectical-engine/apps/ui/.next');
  if (await lstat(buildRoot).then(() => true, error => (error?.code === 'ENOENT' ? false : refuse('UI_BUILD_EXISTS')))) refuse('UI_BUILD_EXISTS');
  const verifySource = deps.verifySourceManifest ?? verifySourceManifest;
  // Before: the root is exactly what the manifest inventoried. After: the build changed none of it.
  await verifySource(source.value, sourceBinding(source));
  const environment = await uiBuildEnvironment(source.value.sourceRoot, releaseKey, deps.execPath, { models, now: deps.now ?? Date.now(), readPackagePolicy: deps.readPackagePolicy ?? readPackagePolicy });
  const build = await (deps.buildUiArtifact ?? buildUiArtifact)(source.value, environment);
  await verifySource(source.value, sourceBinding(source));
  await (deps.verifyUiBuildManifest ?? verifyUiBuildManifest)(JSON.parse(JSON.stringify(build)), source.value);
  return writeArtifact(options['--out'], build, { layout });
}

async function verifyCommand(options, { layout, deps }) {
  const source = await readSource(options['--source'], { layout, flag: '--source' });
  await (deps.verifySourceManifest ?? verifySourceManifest)(source.value, sourceBinding(source));
  let uiBuild = null;
  if (options['--ui-build'] !== undefined) {
    if (source.value.role !== 'ui') refuse('SOURCE_ROLE_REFUSED');
    const build = await readJson(options['--ui-build'], { layout, flag: '--ui-build', maxBytes: MAX_PUBLIC_ARTIFACT_BYTES, kind: 'ui-build' });
    await (deps.verifyUiBuildManifest ?? verifyUiBuildManifest)(build.value, source.value);
    uiBuild = { path: build.path, sha256: build.sha256 };
  }
  const { sourceRevision, sourceTree, sourceRoot, role } = source.value;
  return { event: 'PREVIEW_RELEASE_VERIFIED', role, sourceRoot, sourceRevision, sourceTree, source: { path: source.path, sha256: source.sha256 }, uiBuild };
}

async function operatorDigestCommand(options, { layout }) {
  const source = await readSource(options['--source'], { layout, flag: '--source' });
  return { operatorManifestSha256: operatorManifestSha256(source.value), operatorFileCount: operatorFiles(source.value).length, role: source.value.role, sourceRevision: source.value.sourceRevision, source: { path: source.path, sha256: source.sha256 } };
}

/** The runner's OS account; its passwd entry is the only source of the runner plan's UID/GID. */
export const RUNNER_OS_ACCOUNT = 'debateai-preview-runner';
const NO_LOGIN_SHELLS = ['/usr/sbin/nologin', '/sbin/nologin', '/bin/false', '/usr/bin/false'];
const accountId = value => (/^[0-9]{1,10}$/.test(value ?? '') ? Number(value) : NaN);
/**
 * `getent passwd` and `getent group` lines for the runner account (getpwnam/getgrnam through NSS):
 * exactly that name, a real uid and primary gid that are neither root's (0) nor nobody's (65534),
 * a group of the same name with that same gid, and a shell nobody can log in with.
 */
export function parseRunnerAccount(passwdText, groupText) {
  const one = text => { const lines = String(text).split('\n').filter(Boolean); return lines.length === 1 ? lines[0].split(':') : []; };
  const [name, , uidText, gidText, , , shell, ...restPasswd] = one(passwdText);
  const [groupName, , groupGidText, , ...restGroup] = one(groupText);
  const uid = accountId(uidText), gid = accountId(gidText);
  if (name !== RUNNER_OS_ACCOUNT || restPasswd.length || shell === undefined || groupName !== RUNNER_OS_ACCOUNT || restGroup.length
    || !(uid >= 1 && uid < 4294967295) || !(gid >= 1 && gid < 4294967295) || uid === 65534 || gid === 65534
    || accountId(groupGidText) !== gid || !NO_LOGIN_SHELLS.includes(shell)) refuse('RUNNER_ACCOUNT_REFUSED');
  return { uid, gid };
}
export async function lookupRunnerAccount({ run = runBounded, getent = '/usr/bin/getent' } = {}) {
  const ask = async database => {
    const result = await run([getent, database, RUNNER_OS_ACCOUNT], { env: {}, timeoutMs: 5000, maxOutputBytes: 4096 });
    if (result.timedOut || result.overflow || result.error || result.stderr?.length) refuse('RUNNER_ACCOUNT_REFUSED');
    if (result.code === 2) refuse('RUNNER_ACCOUNT_MISSING');
    if (result.code !== 0) refuse('RUNNER_ACCOUNT_REFUSED');
    return result.stdout.toString('utf8');
  };
  return parseRunnerAccount(await ask('passwd'), await ask('group'));
}

async function launchPlanCommand(options, { layout, deps }) {
  const service = options['--service'], root = options['--root'];
  const validatePlan = deps.validateLaunchPlan ?? validateLaunchPlan;
  if (!ROLES.includes(service)) refuse('ARGUMENTS_REFUSED', ['--service']);
  // Side-by-side spec §6: the slot alone names the ports (the reviewed table, never --from's).
  const ports = Object.hasOwn(PREVIEW_SLOTS, options['--slot']) ? PREVIEW_SLOTS[options['--slot']] : refuse('ARGUMENTS_REFUSED', ['--slot']);
  const kind = releasePattern(layout).exec(root)?.[1] ?? refuse('RELEASE_ROOT_REFUSED');
  // Side-by-side spec §10: the root ends in its service and carries the release label, which names its env file.
  let label;
  try { label = labelOfSourceRoot(root, service); } catch { refuse('RELEASE_ROOT_REFUSED'); }
  await assertOutputFree(options['--out'], { layout, name: `${service}-launch.json` });
  const from = await readJson(options['--from'], { layout, flag: '--from', maxBytes: MAX_PLAN_BYTES, artifact: false });
  // --from is checked by the reviewed rules with its env path set to its own release's file: that field is never copied
  // (this command derives it from --root), and a plan written before side-by-side (R19: /etc/…/api.env) still names a
  // valid base. Every other field must pass as it stands (side-by-side spec §10, the transition).
  try {
    const fromPath = previewEnvironmentPath(from.value.service, labelOfSourceRoot(from.value.sourceRoot, from.value.service));
    validatePlan({ ...from.value, environment: { ...from.value.environment, path: fromPath } });
  } catch { refuse('FROM_PLAN_INVALID'); }
  // The first runner plan has no runner plan to copy: it is derived from the API plan (below).
  const derivedRunner = service === 'runner' && from.value.service === 'api';
  if (from.value.service !== service && !derivedRunner) refuse('FROM_PLAN_INVALID');
  const source = await readSource(options['--source-manifest'], { layout, flag: '--source-manifest' });
  if (source.value.role !== service || source.value.sourceRoot !== root) refuse('SOURCE_MANIFEST_MISMATCH');
  let uiBuild = null, build = null;
  if ((service === 'ui') !== (options['--ui-build'] !== undefined)) refuse('ARGUMENTS_REFUSED', ['--ui-build']);
  if (service === 'ui') {
    build = await readJson(options['--ui-build'], { layout, flag: '--ui-build', maxBytes: MAX_PUBLIC_ARTIFACT_BYTES, kind: 'ui-build' });
    if (!['sourceRoot', 'sourceRevision', 'sourceTree', 'contractSha256'].every(key => build.value[key] === source.value[key])) refuse('UI_BUILD_MISMATCH');
    uiBuild = { path: build.path, sha256: build.sha256 };
  }
  // A new register publication (after native-plan publish) replaces the old plan's; otherwise it is carried over.
  const publication = options['--publication'] === undefined ? from.value.publication
    : (await readPublishedPublication(options['--publication'], { layout })).publication;
  const native = await readJson(options['--native-attestation'], { layout, flag: '--native-attestation', maxBytes: MAX_PUBLIC_ARTIFACT_BYTES });
  // The base plan's proof only has to be the right proof: prestart replaces it with a fresh one on
  // every start, and the launcher checks its age. So check the binding at the proof's own time.
  try {
    validateNativeAttestation(native.value, { sourceRevision: source.value.sourceRevision, sourceTree: source.value.sourceTree, nativeSourceSha256: source.value.nativeSha256, publication }, Date.parse(native.value?.verifiedAt));
  } catch { refuse('NATIVE_ATTESTATION_MISMATCH'); }
  const envPath = previewEnvironmentPath(service, label);
  let { serviceUid, serviceGid } = from.value, environment = { ...from.value.environment, path: envPath };
  if (derivedRunner) {
    ({ uid: serviceUid, gid: serviceGid } = await (deps.lookupRunnerAccount ?? lookupRunnerAccount)());
    environment = { path: envPath, root: PREVIEW_ENV_ROOT, uid: 0, gid: serviceGid, mode: 0o640, parentUid: 0 };
  }
  const plan = {
    schema: from.value.schema, service, artifact: kind, sourceRoot: root, sourceRevision: source.value.sourceRevision, sourceTree: source.value.sourceTree,
    serviceUid, serviceGid,
    sourceManifest: { path: source.path, sha256: source.sha256 }, nativeAttestation: { path: native.path, sha256: native.sha256 }, uiBuild,
    publication, operatorManifestSha256: operatorManifestSha256(source.value), environment,
    apiPort: ports.apiPort, uiPort: ports.uiPort, mailExecutable: join(root, 'dialectical-engine/deploy/preview-auth-dev/v1/mail-handoff.mjs'), mailFrom: from.value.mailFrom
  };
  try { validatePlan(plan); } catch { refuse('LAUNCH_PLAN_INVALID'); }
  // Last and slowest: the release folder still matches its manifests byte for byte (as the launcher will check).
  await (deps.verifySourceManifest ?? verifySourceManifest)(source.value, sourceBinding(source));
  if (build) await (deps.verifyUiBuildManifest ?? verifyUiBuildManifest)(build.value, source.value);
  return writeArtifact(options['--out'], plan, { layout, maxBytes: MAX_PLAN_BYTES, name: `${service}-launch.json` });
}

const HEX64 = /^[a-f0-9]{64}$/;
const GIT40 = /^[a-f0-9]{40}$/;
const PROPOSAL_KEYS = ['schema', 'composer', 'runtimeObservedAt', 'sourceRevision', 'sourceTree', 'operatorManifestSha256', 'baseRegisterVersion', 'baseSnapshotSha256',
  'snapshotSha256', 'deltaSha256', 'rowCount', 'rowKeys', 'addedKeys', 'changedKeys', 'delta'];
const DELTA_KEYS = ['rowKey', 'change', 'reason', 'oldValueJsonText', 'newValueJsonText', 'oldSourceRef', 'newSourceRef', 'oldValueSha256', 'newValueSha256', 'oldSourceRefSha256', 'newSourceRefSha256'];
const sameKeySet = (value, keys) => plainObject(value) && Object.keys(value).sort().join('\0') === [...keys].sort().join('\0');
const sameList = (a, b) => Array.isArray(a) && a.length === b.length && a.every((item, index) => item === b[index]);

/**
 * The snapshot proposal the native operator printed for `plan` (schema v2), checked against the
 * plan that produced it. Every hash it shows is recomputed here from the values it shows, so the
 * delta the owner read is exactly the delta `deltaSha256` names. Returns the publish approval.
 */
export function proposalApproval(proposal, plan) {
  const bad = () => refuse('PROPOSAL_REFUSED');
  // A plan with the owner's hosted-billing inputs was composed by kit v3; every other plan by kit v2 (native-operator.mjs).
  const composer = Object.hasOwn(plan, 'hostedBilling') ? 'preview-register-composer-v3' : 'preview-register-composer-v2';
  if (!sameKeySet(proposal, PROPOSAL_KEYS) || proposal.schema !== 'preview-auth-dev-snapshot-proposal-v2' || proposal.composer !== composer) bad();
  if (proposal.sourceRevision !== plan.sourceRevision || proposal.sourceTree !== plan.sourceTree || proposal.operatorManifestSha256 !== plan.operatorManifestSha256
    || proposal.baseRegisterVersion !== plan.selectedBaseRegisterVersion || proposal.baseSnapshotSha256 !== plan.selectedBaseSnapshotSha256) refuse('PROPOSAL_MISMATCH');
  if (!GIT40.test(proposal.sourceRevision) || !GIT40.test(proposal.sourceTree) || ![proposal.baseSnapshotSha256, proposal.snapshotSha256, proposal.deltaSha256].every(value => HEX64.test(value ?? ''))
    || typeof proposal.runtimeObservedAt !== 'string' || !Number.isFinite(Date.parse(proposal.runtimeObservedAt))
    || new Date(proposal.runtimeObservedAt).toISOString() !== proposal.runtimeObservedAt) bad();
  const { rowKeys, delta } = proposal;
  if (!Array.isArray(rowKeys) || rowKeys.length < 1 || rowKeys.length !== proposal.rowCount || rowKeys.some(key => typeof key !== 'string' || !key)
    || new Set(rowKeys).size !== rowKeys.length || !Array.isArray(delta)) bad();
  const seen = new Set();
  for (const entry of delta) {
    if (!sameKeySet(entry, DELTA_KEYS) || typeof entry.rowKey !== 'string' || !rowKeys.includes(entry.rowKey) || seen.has(entry.rowKey)
      || !['added', 'changed'].includes(entry.change) || typeof entry.reason !== 'string'
      || typeof entry.newValueJsonText !== 'string' || typeof entry.newSourceRef !== 'string'
      || entry.newValueSha256 !== sha256(entry.newValueJsonText) || entry.newSourceRefSha256 !== sha256(entry.newSourceRef)) bad();
    seen.add(entry.rowKey);
    if (entry.change === 'added') {
      if (entry.oldValueJsonText !== null || entry.oldSourceRef !== null || entry.oldValueSha256 !== null || entry.oldSourceRefSha256 !== null) bad();
    } else if (typeof entry.oldValueJsonText !== 'string' || typeof entry.oldSourceRef !== 'string'
      || entry.oldValueSha256 !== sha256(entry.oldValueJsonText) || entry.oldSourceRefSha256 !== sha256(entry.oldSourceRef)
      || (entry.oldValueJsonText === entry.newValueJsonText && entry.oldSourceRef === entry.newSourceRef)) bad();
  }
  if (!sameList(proposal.addedKeys, delta.filter(entry => entry.change === 'added').map(entry => entry.rowKey))
    || !sameList(proposal.changedKeys, delta.filter(entry => entry.change === 'changed').map(entry => entry.rowKey))
    || sha256(JSON.stringify(delta)) !== proposal.deltaSha256) bad();
  // The runtime time is the one measured into nodeRuntimeVersion's source reference (publish-register-v2.ts buildPreviewSourceRowsV2):
  // a time edited after review would refuse only at the operator, mid-downtime; refuse it here.
  const runtimeEntry = delta.find(entry => entry.rowKey === 'nodeRuntimeVersion');
  if (runtimeEntry && !runtimeEntry.newSourceRef.includes(`; measured ${proposal.runtimeObservedAt}; source ${proposal.sourceRevision}/${proposal.sourceTree}; operator sha256:${proposal.operatorManifestSha256}`)) bad();
  return {
    runtimeObservedAt: proposal.runtimeObservedAt, baseRegisterVersion: proposal.baseRegisterVersion, baseSnapshotSha256: proposal.baseSnapshotSha256,
    snapshotSha256: proposal.snapshotSha256, deltaSha256: proposal.deltaSha256
  };
}

/** The receipt a native-operator `publish` printed (a native attestation whose `publication` is the new version). */
async function readPublishedPublication(path, { layout }) {
  const file = await readJson(path, { layout, flag: '--publication', maxBytes: MAX_PUBLIC_ARTIFACT_BYTES });
  const value = file.value;
  try {
    validateNativeAttestation(value, { sourceRevision: value?.sourceRevision, sourceTree: value?.sourceTree, nativeSourceSha256: value?.nativeSourceSha256, publication: value?.publication }, Date.parse(value?.verifiedAt));
  } catch { refuse('PUBLICATION_REFUSED'); }
  return { path: file.path, sha256: file.sha256, sourceRevision: value.sourceRevision, sourceTree: value.sourceTree, publication: value.publication };
}

async function nativePlanCommand(options, { layout, deps }) {
  const operation = options['--operation'];
  if (!['apply-and-plan', 'plan', 'publish', 'verify'].includes(operation)) refuse('ARGUMENTS_REFUSED', ['--operation']);
  if ((operation === 'publish') !== (options['--proposal'] !== undefined)) refuse('ARGUMENTS_REFUSED', ['--proposal']);
  // The owner's yes names the delta they read; a re-run plan (new runtime time, new hash) needs a new yes.
  if ((operation === 'publish') !== (options['--approved-delta-sha256'] !== undefined) || (operation === 'publish' && !HEX64.test(options['--approved-delta-sha256']))) refuse('ARGUMENTS_REFUSED', ['--approved-delta-sha256']);
  if (options['--publication'] !== undefined && operation !== 'verify') refuse('ARGUMENTS_REFUSED', ['--publication']);
  // The register's checker stays GLM unless the operator chooses DeepSeek for a new `plan` AND states that
  // the gate's GO switches DeepSeek on (publish-register-v2.ts previewCheckerRoleRef checks it again).
  const checker = options['--checker'], acknowledged = options['--deepseek-enabled-on-gate'];
  if (checker !== undefined && !['glm', 'deepseek'].includes(checker)) refuse('ARGUMENTS_REFUSED', ['--checker']);
  if ((checker !== undefined || acknowledged !== undefined) && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--checker']);
  if (checker === 'deepseek' && acknowledged !== 'yes') refuse('CHECKER_DEEPSEEK_NOT_ENABLED_ON_GATE');
  if (acknowledged !== undefined && checker !== 'deepseek') refuse('ARGUMENTS_REFUSED', ['--deepseek-enabled-on-gate']);
  // Role rotation stays on unless the operator says off for a new `plan` (publish-register-v2.ts checks it again).
  const roleRotation = options['--role-rotation'];
  if (roleRotation !== undefined && (!['on', 'off'].includes(roleRotation) || operation !== 'plan')) refuse('ARGUMENTS_REFUSED', ['--role-rotation']);
  // The call-concurrency row changes only when the operator gives the policy for a new `plan`, as one JSON object
  // (native-operator.mjs validateCallConcurrencyChoice below, and publish-register-v2.ts checks it again);
  // without it the kit keeps the base version's row unchanged, or builds none if the base has none (R19).
  // Grouped panel scoring changes only when the operator names a mode for a new `plan` (publish-register-v2.ts builds the row).
  const panelScoringText = options['--panel-scoring'];
  if (panelScoringText !== undefined && (!['per-path', 'per-argument'].includes(panelScoringText) || operation !== 'plan')) refuse('ARGUMENTS_REFUSED', ['--panel-scoring']);
  // The end game changes only when the operator says on or off for a new `plan` (publish-register-v2.ts sourceRowsWithEndGameChoice).
  const endGameWord = options['--end-game'];
  if (endGameWord !== undefined && (!['on', 'off'].includes(endGameWord) || operation !== 'plan')) refuse('ARGUMENTS_REFUSED', ['--end-game']);
  const concurrencyText = options['--call-concurrency'];
  if (concurrencyText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--call-concurrency']);
  let concurrencyValue;
  if (concurrencyText !== undefined) try { concurrencyValue = strictJson(Buffer.from(concurrencyText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--call-concurrency']); }
  // Debate shape (P2b Task 6): changes only when the operator gives it for a new `plan`, as the word off or one JSON
  // object (native-operator.mjs validateDebateShapeChoice below; either kit, v2 or v3, runs the register's parser
  // through publish-register-v2.ts's builder); without it the kit keeps the base version's row unchanged, or builds
  // none if the base has none (R19).
  const shapeText = options['--debate-shape'];
  if (shapeText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--debate-shape']);
  let shapeValue;
  if (shapeText === 'off') shapeValue = 'off';
  else if (shapeText !== undefined) try { shapeValue = strictJson(Buffer.from(shapeText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--debate-shape']); }
  // Question language (P2L Task 12): the same plumbing, one JSON object only (no off word: the policy's
  // "fastCheck": null switches the fast check off); native-operator.mjs validateQuestionLanguageChoice below, and the
  // register's own parser in either kit before any row is built.
  const languageText = options['--question-language'];
  if (languageText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--question-language']);
  let languageValue;
  if (languageText !== undefined) try { languageValue = strictJson(Buffer.from(languageText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--question-language']); }
  // Length guidance (LG-C): the same plumbing, one JSON object only (a version without the row is the rollback);
  // native-operator.mjs validateLengthGuidanceChoice below, and the register's own parser in either kit.
  const lengthText = options['--length-guidance'];
  if (lengthText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--length-guidance']);
  let lengthValue;
  if (lengthText !== undefined) try { lengthValue = strictJson(Buffer.from(lengthText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--length-guidance']); }
  // The clarifying call's two waits (stage 1 repairs, 2026-12-24): the same plumbing, one JSON object only; native-operator.mjs
  // validateAskClarifyPolicyChoice below, and the register's own parser in either kit.
  const clarifyText = options['--ask-clarify-policy'];
  if (clarifyText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--ask-clarify-policy']);
  let clarifyValue;
  if (clarifyText !== undefined) try { clarifyValue = strictJson(Buffer.from(clarifyText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--ask-clarify-policy']); }
  // The engine row (owner E5: engine 2 goes on with R22): for a new `plan` only, one JSON object (validateEngineVersionChoice below refuses the word off).
  const engineText = options['--engine-version'];
  if (engineText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--engine-version']);
  let engineValue;
  if (engineText === 'off') engineValue = 'off';
  else if (engineText !== undefined) try { engineValue = strictJson(Buffer.from(engineText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--engine-version']); }
  // Line-up and answer seats (side-by-side spec §13, addition D23): for a new `plan` only. --line-up names a JSON file (read
  // below); --answer-seats is one JSON object, one way to set the checker (never beside --checker). native-operator.mjs
  // validateLineUpChoice / validateAnswerSeatsChoice below; the kit's parsers check the values again before any row is built.
  const lineUpPath = options['--line-up'];
  if (lineUpPath !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--line-up']);
  const seatsText = options['--answer-seats'];
  if (seatsText !== undefined && (operation !== 'plan' || checker !== undefined)) refuse('ARGUMENTS_REFUSED', ['--answer-seats']);
  let seatsValue;
  if (seatsText !== undefined) try { seatsValue = strictJson(Buffer.from(seatsText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--answer-seats']); }
  // The hosted preview (owner rulings 2026-10-13): the owner's billing switch, ceilings and room-read budget, as one JSON
  // object, for a new `plan` only (native-operator.mjs validateHostedBillingChoice below; publish-register-v3.ts checks it again).
  const hostedText = options['--hosted-billing'];
  if (hostedText !== undefined && operation !== 'plan') refuse('ARGUMENTS_REFUSED', ['--hosted-billing']);
  let hostedValue;
  if (hostedText !== undefined) try { hostedValue = strictJson(Buffer.from(hostedText, 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--hosted-billing']); }
  await assertOutputFree(options['--out'], { layout });
  // Lazy: native-operator.mjs loads tsx and pg, which exist only in an installed release root.
  const nativeOperator = () => import('../../preview-auth-dev/v1/native-operator.mjs');
  const validateNativePlan = deps.validateNativePlan ?? (await nativeOperator()).validateNativePlan;
  let concurrencyChoice;
  if (concurrencyText !== undefined) {
    const check = deps.validateCallConcurrencyChoice ?? (await nativeOperator()).validateCallConcurrencyChoice;
    try { concurrencyChoice = check(concurrencyValue); } catch { refuse('ARGUMENTS_REFUSED', ['--call-concurrency']); }
  }
  let shapeChoice;
  if (shapeText !== undefined) {
    const check = deps.validateDebateShapeChoice ?? (await nativeOperator()).validateDebateShapeChoice;
    try { shapeChoice = check(shapeValue); } catch { refuse('ARGUMENTS_REFUSED', ['--debate-shape']); }
  }
  let languageChoice;
  if (languageText !== undefined) {
    const check = deps.validateQuestionLanguageChoice ?? (await nativeOperator()).validateQuestionLanguageChoice;
    try { languageChoice = check(languageValue); } catch { refuse('ARGUMENTS_REFUSED', ['--question-language']); }
  }
  let lengthChoice;
  if (lengthText !== undefined) {
    const check = deps.validateLengthGuidanceChoice ?? (await nativeOperator()).validateLengthGuidanceChoice;
    try { lengthChoice = check(lengthValue); } catch { refuse('ARGUMENTS_REFUSED', ['--length-guidance']); }
  }
  let clarifyChoice;
  if (clarifyText !== undefined) {
    const check = deps.validateAskClarifyPolicyChoice ?? (await nativeOperator()).validateAskClarifyPolicyChoice;
    try { clarifyChoice = check(clarifyValue); } catch { refuse('ARGUMENTS_REFUSED', ['--ask-clarify-policy']); }
  }
  let engineChoice;
  if (engineText !== undefined) {
    const check = deps.validateEngineVersionChoice ?? (await nativeOperator()).validateEngineVersionChoice;
    try { engineChoice = check(engineValue); } catch { refuse('ARGUMENTS_REFUSED', ['--engine-version']); }
  }
  let lineUpChoice;
  if (lineUpPath !== undefined) {
    // The plan member --print-line-up prints ({"lineUp":{…}}, exactly that one key) or the bare line-up; anything else refuses.
    const file = await readJson(lineUpPath, { layout, flag: '--line-up', maxBytes: MAX_PLAN_BYTES });
    const value = plainObject(file.value) && Object.keys(file.value).length === 1 && Object.hasOwn(file.value, 'lineUp') ? file.value.lineUp : file.value;
    const check = deps.validateLineUpChoice ?? (await nativeOperator()).validateLineUpChoice;
    try { lineUpChoice = check(value); } catch { refuse('ARGUMENTS_REFUSED', ['--line-up']); }
  }
  let seatsChoice;
  if (seatsText !== undefined) {
    const check = deps.validateAnswerSeatsChoice ?? (await nativeOperator()).validateAnswerSeatsChoice;
    try { seatsChoice = check(seatsValue); } catch { refuse('ARGUMENTS_REFUSED', ['--answer-seats']); }
  }
  let hostedChoice;
  if (hostedText !== undefined) {
    const check = deps.validateHostedBillingChoice ?? (await nativeOperator()).validateHostedBillingChoice;
    try { hostedChoice = check(hostedValue); } catch { refuse('ARGUMENTS_REFUSED', ['--hosted-billing']); }
  }
  const from = await readJson(options['--from'], { layout, flag: '--from', maxBytes: MAX_PLAN_BYTES, artifact: false });
  try { validateNativePlan(from.value); } catch { refuse('FROM_PLAN_INVALID'); }
  const source = await readSource(options['--source-manifest'], { layout, flag: '--source-manifest' });
  if (source.value.role !== 'api') refuse('SOURCE_ROLE_REFUSED');
  // The native operator, prestart and pin accept only a candidate root (native-operator.mjs, prestart.mjs checkNativePlan).
  if (releasePattern(layout).exec(source.value.sourceRoot)?.[1] !== 'candidate') refuse('NATIVE_ROOT_NOT_CANDIDATE');
  const operatorDigest = operatorManifestSha256(source.value);
  let approval = null, publicationId = from.value.publicationId;
  let selectedBaseRegisterVersion = from.value.selectedBaseRegisterVersion, selectedBaseSnapshotSha256 = from.value.selectedBaseSnapshotSha256;
  if (operation === 'plan') {
    // Publish kit v2 composes from the CURRENT published version: the publication the live verify
    // plan (and so every pinned launch plan) runs on. Derived, never typed.
    if (from.value.operation !== 'verify') refuse('FROM_PLAN_INVALID');
    // A live version composed by kit v3 (hosted) can only be the base of another v3 plan: kit v2 refuses billing on.
    if (Object.hasOwn(from.value, 'hostedBilling') && hostedChoice === undefined) refuse('HOSTED_BILLING_REQUIRED');
    const live = from.value.approval?.publication;
    try { validatePublication(live); } catch { refuse('NATIVE_APPROVAL_REQUIRED'); }
    selectedBaseRegisterVersion = live.registerVersion;
    selectedBaseSnapshotSha256 = live.snapshotSha256;
  } else if (operation === 'publish') {
    // The plan that printed the proposal, for this very release; the approval is copied from the
    // checked proposal and the publication gets a fresh id (a re-run of this plan replays it).
    if (from.value.operation !== 'plan' || from.value.approval !== null) refuse('FROM_PLAN_INVALID');
    if (from.value.sourceRoot !== source.value.sourceRoot || from.value.sourceRevision !== source.value.sourceRevision || from.value.sourceTree !== source.value.sourceTree
      || from.value.sourceManifest?.sha256 !== source.sha256 || from.value.operatorManifestSha256 !== operatorDigest) refuse('PROPOSAL_MISMATCH');
    const proposal = await readJson(options['--proposal'], { layout, flag: '--proposal', maxBytes: MAX_PUBLIC_ARTIFACT_BYTES });
    approval = proposalApproval(proposal.value, from.value);
    if (approval.deltaSha256 !== options['--approved-delta-sha256']) refuse('PROPOSAL_NOT_APPROVED');
    publicationId = (deps.randomUUID ?? randomUUID)();
  } else if (operation === 'verify' && options['--publication'] !== undefined) {
    // After a publish: verify the publication that plan wrote (and only that one).
    if (from.value.operation !== 'publish' || !plainObject(from.value.approval)) refuse('FROM_PLAN_INVALID');
    const published = await readPublishedPublication(options['--publication'], { layout });
    const { publication } = published;
    if (published.sourceRevision !== from.value.sourceRevision || published.sourceTree !== from.value.sourceTree
      || publication.publicationId !== from.value.publicationId || publication.baseRegisterVersion !== from.value.selectedBaseRegisterVersion
      || publication.snapshotSha256 !== from.value.approval.snapshotSha256) refuse('PUBLICATION_MISMATCH');
    const { runtimeObservedAt, baseRegisterVersion, baseSnapshotSha256, snapshotSha256, deltaSha256 } = from.value.approval;
    approval = { runtimeObservedAt, baseRegisterVersion, baseSnapshotSha256, snapshotSha256, deltaSha256, publication };
  } else if (operation === 'verify') {
    // verify uses approval.runtimeObservedAt (a string) and approval.publication (the live receipt,
    // which pin compares with the launch plans). Carried over unchanged from --from.
    approval = from.value.approval;
    if (!plainObject(approval) || typeof approval.runtimeObservedAt !== 'string') refuse('NATIVE_APPROVAL_REQUIRED');
    try { validatePublication(approval.publication); } catch { refuse('NATIVE_APPROVAL_REQUIRED'); }
  }
  // publish recomposes the snapshot the owner approved, so it carries the plan's checker choice unchanged.
  const checkerChoice = operation === 'plan' ? (checker === 'deepseek' ? { checker: 'deepseek', deepseekEnabledOnGate: true } : undefined)
    : operation === 'publish' ? from.value.checkerChoice : undefined;
  // The same for the rotation switch: only 'off' is carried ('on' is the default, no field).
  const rotationChoice = operation === 'plan' ? (roleRotation === 'off' ? 'off' : undefined)
    : operation === 'publish' ? from.value.roleRotation : undefined;
  // The same for the call-concurrency policy: present only when the plan's operator gave one.
  const callConcurrency = operation === 'plan' ? concurrencyChoice
    : operation === 'publish' ? from.value.callConcurrency : undefined;
  // The same for the debate shape choice (P2b Task 6): the word off or the policy object the plan's operator gave.
  const debateShape = operation === 'plan' ? shapeChoice : operation === 'publish' ? from.value.debateShape : undefined;
  // The same for the question-language policy (P2L Task 12): the policy object the plan's operator gave.
  const questionLanguage = operation === 'plan' ? languageChoice : operation === 'publish' ? from.value.questionLanguage : undefined;
  // The same for the length-guidance policy (LG-C): the policy object the plan's operator gave.
  const lengthGuidance = operation === 'plan' ? lengthChoice : operation === 'publish' ? from.value.lengthGuidance : undefined;
  // The same for the engine row (owner E5): the policy object the plan's operator gave.
  const engineVersion = operation === 'plan' ? engineChoice : operation === 'publish' ? from.value.engineVersion : undefined;
  // The same for the line-up and the answer seats (addition D23): the values the plan's operator gave.
  const lineUp = operation === 'plan' ? lineUpChoice : operation === 'publish' ? from.value.lineUp : undefined;
  const answerSeats = operation === 'plan' ? seatsChoice : operation === 'publish' ? from.value.answerSeats : undefined;
  // The same for grouped panel scoring: the mode the plan's operator named, as the row writes it.
  const panelScoring = operation === 'plan' ? (panelScoringText === undefined ? undefined : panelScoringText === 'per-path' ? 'PER_PATH' : 'PER_ARGUMENT')
    : operation === 'publish' ? from.value.panelScoring : undefined;
  // The same for the clarifying call's two waits: the policy object the plan's operator gave.
  const askClarifyPolicy = operation === 'plan' ? clarifyChoice : operation === 'publish' ? from.value.askClarifyPolicy : undefined;
  // The same for the end game: the word the plan's operator gave.
  const endGame = operation === 'plan' ? endGameWord : operation === 'publish' ? from.value.endGame : undefined;
  // The hosted inputs: a new plan's own; every other operation carries the --from plan's, so publish recomposes the
  // approved snapshot and verify and apply-and-plan load kit v3 from a hosted base (neither composes a version).
  const hostedBilling = operation === 'plan' ? hostedChoice : from.value.hostedBilling;
  const plan = {
    schema: from.value.schema, operation, sourceRoot: source.value.sourceRoot, sourceRevision: source.value.sourceRevision, sourceTree: source.value.sourceTree,
    sourceManifest: { path: source.path, sha256: source.sha256 }, operatorManifestSha256: operatorDigest,
    selectedBaseRegisterVersion, selectedBaseSnapshotSha256, publicationId, approval,
    ...(checkerChoice === undefined ? {} : { checkerChoice }),
    ...(rotationChoice === undefined ? {} : { roleRotation: rotationChoice }),
    ...(callConcurrency === undefined ? {} : { callConcurrency }),
    ...(debateShape === undefined ? {} : { debateShape }),
    ...(questionLanguage === undefined ? {} : { questionLanguage }),
    ...(lengthGuidance === undefined ? {} : { lengthGuidance }),
    ...(engineVersion === undefined ? {} : { engineVersion }),
    ...(lineUp === undefined ? {} : { lineUp }),
    ...(answerSeats === undefined ? {} : { answerSeats }),
    ...(panelScoring === undefined ? {} : { panelScoring }),
    ...(askClarifyPolicy === undefined ? {} : { askClarifyPolicy }),
    ...(endGame === undefined ? {} : { endGame }),
    ...(hostedBilling === undefined ? {} : { hostedBilling })
  };
  try { validateNativePlan(plan); } catch { refuse('NATIVE_PLAN_INVALID'); }
  await (deps.verifySourceManifest ?? verifySourceManifest)(source.value, sourceBinding(source));
  const written = await writeArtifact(options['--out'], plan, { layout, maxBytes: MAX_PLAN_BYTES });
  // For publish, echo what the owner approved so it can be compared with the reviewed proposal.
  return operation === 'publish' ? { ...written, publicationId, approval } : written;
}

/** One migration's bytes, as the release folder holds them (root-owned 0644, no link, bounded). */
async function readMigration(sourceRoot, name, layout) {
  const path = join(sourceRoot, 'dialectical-engine/migrations', name);
  try { return await withPrivateBytes(path, { root: dirname(path), uid: layout.ownerUid, mode: 0o644, maxBytes: MAX_PUBLIC_ARTIFACT_BYTES }, raw => Buffer.from(raw)); } catch { return refuse('MIGRATION_UNREADABLE', [name]); }
}

/** The account the newer release's chain is described as: no files, no group, no database (D5 review). */
export const DESCRIBE_CHAIN_ACCOUNT = 'nobody';
const DESCRIBE_CHAIN_TOOLS = Object.freeze({ runuser: '/usr/sbin/runuser', env: '/usr/bin/env' });
/** The child's whole program: import the module named by its one argument and print its chain as JSON. */
export const DESCRIBE_CHAIN_SCRIPT = "const {pathToFileURL}=await import('node:url');const ahead=await import(pathToFileURL(process.argv[1]).href);process.stdout.write(JSON.stringify(await ahead.describeForwardSteps()));";
/**
 * The child that prints the newer release's whole forward chain, as its own code describes it
 * (packages/db/src/migration-ahead.ts describeForwardSteps), side-by-side spec §5. Root never loads that code itself
 * (D5 review): the child runs as `nobody` (runuser, then env -i), from the verified engine folder, through that folder's
 * own tsx loader, with exactly PATH, TSX_DISABLE_CACHE=1 (no compile cache in a shared temp folder) and
 * TSX_TSCONFIG_PATH=<engine>/tsconfig.json (no tsconfig found by walking up from somewhere else): the environment the
 * generated-contract proof uses (source-manifest.mjs proveGeneratedContract).
 */
export function describeChainArgv({ sourceRoot, execPath = process.execPath }) {
  const engine = join(sourceRoot, 'dialectical-engine');
  return [DESCRIBE_CHAIN_TOOLS.runuser, '-u', DESCRIBE_CHAIN_ACCOUNT, '--', DESCRIBE_CHAIN_TOOLS.env, '-i',
    `PATH=${dirname(execPath)}:/usr/bin:/bin`, 'TSX_DISABLE_CACHE=1', `TSX_TSCONFIG_PATH=${join(engine, 'tsconfig.json')}`,
    execPath, '--import', join(engine, 'node_modules/tsx/dist/loader.mjs'), '--input-type=module', '-e', DESCRIBE_CHAIN_SCRIPT,
    join(engine, 'packages/db/src/migration-ahead.ts')];
}
/**
 * Runs that child, bounded (60 s, and the longest chain the file may carry: DATABASE_AHEAD_MAX_CHAIN_BYTES): any failure,
 * any stderr or output that is not one strict JSON value refuses DATABASE_AHEAD_CHAIN_UNREADABLE. The caller checks the
 * chain itself (validateDatabaseAheadFile).
 */
async function describeForwardSteps(sourceRoot, { run = runBounded, execPath = process.execPath } = {}) {
  const result = await run(describeChainArgv({ sourceRoot, execPath }), { cwd: join(sourceRoot, 'dialectical-engine'), env: {}, timeoutMs: 60_000, maxOutputBytes: DATABASE_AHEAD_MAX_CHAIN_BYTES });
  if (result.timedOut || result.overflow || result.error || result.code !== 0 || result.stderr?.length) refuse('DATABASE_AHEAD_CHAIN_UNREADABLE');
  try { return strictJson(result.stdout); } catch { return refuse('DATABASE_AHEAD_CHAIN_UNREADABLE'); }
}

/**
 * Side-by-side spec §5 ("database ahead"; plan D task D5): the file the older release's native verify reads to accept a
 * database the newer release moved forward (database-ahead.mjs). Both manifests are candidate API manifests of two
 * releases; the steps are the migrations the newer adds (migration-steps.mjs addedMigrations: never a dropped or edited
 * one); each step's bytes come from the verified newer folder, must hash to the manifest's sha256 and must carry both
 * `-- n1: expand` and `-- n1: keeps-verifier` in their leading comment block (else MIGRATION_NOT_N1_EXPAND naming every
 * such step: that upload takes the drained path). No added step: DATABASE_AHEAD_NOT_NEEDED, nothing written.
 */
async function databaseAheadCommand(options, { layout, deps }) {
  const older = await readSource(options['--older-source-manifest'], { layout, flag: '--older-source-manifest' });
  const newer = await readSource(options['--newer-source-manifest'], { layout, flag: '--newer-source-manifest' });
  if (older.value.role !== 'api' || newer.value.role !== 'api') refuse('SOURCE_ROLE_REFUSED');
  // The native operator and prestart run only from a candidate API folder (native-operator.mjs, prestart.mjs checkNativePlan).
  if ([older, newer].some(file => releasePattern(layout).exec(file.value.sourceRoot)?.[1] !== 'candidate')) refuse('NATIVE_ROOT_NOT_CANDIDATE');
  let olderLabel, newerLabel;
  try { olderLabel = labelOfSourceRoot(older.value.sourceRoot, 'api'); newerLabel = labelOfSourceRoot(newer.value.sourceRoot, 'api'); } catch { refuse('RELEASE_ROOT_REFUSED'); }
  if (olderLabel === newerLabel) refuse('DATABASE_AHEAD_LABELS_REFUSED');
  await assertOutputFree(options['--out'], { layout, name: `database-ahead-${olderLabel}.json` });
  let steps;
  try { steps = addedMigrations(older.value, newer.value); } catch (error) { refuse(['DATABASE_AHEAD_NOT_A_SUPERSET', 'MIGRATION_MANIFEST_REFUSED'].includes(error?.code) ? error.code : 'DATABASE_AHEAD_REFUSED'); }
  if (steps.length === 0) refuse('DATABASE_AHEAD_NOT_NEEDED');
  if (steps.length > DATABASE_AHEAD_MAX_STEPS) refuse('DATABASE_AHEAD_TOO_MANY_STEPS');
  // The newer folder is exactly what its manifest inventoried before anything is read from it, or loaded.
  await (deps.verifySourceManifest ?? verifySourceManifest)(newer.value, sourceBinding(newer));
  const read = deps.readMigration ?? ((root, name) => readMigration(root, name, layout));
  const undeclared = [];
  for (const step of steps) {
    const bytes = await read(newer.value.sourceRoot, step.name);
    if (sha256(bytes) !== step.sha256) refuse('MIGRATION_BYTES_MISMATCH', [step.name]);
    const header = n1Headers(bytes.toString('utf8'));
    if (!header.expand || !header.keepsVerifier) undeclared.push(step.name);
  }
  if (undeclared.length) refuse('MIGRATION_NOT_N1_EXPAND', undeclared);
  const newerChain = await describeForwardSteps(newer.value.sourceRoot, { run: deps.runBounded, execPath: deps.execPath });
  const file = {
    schema: DATABASE_AHEAD_SCHEMA, olderLabel, olderSourceRevision: older.value.sourceRevision, newerLabel, newerSourceRevision: newer.value.sourceRevision,
    newerSourceManifest: { path: newer.path, sha256: newer.sha256 }, steps: steps.map(({ name, sha256: digest }) => ({ name, sha256: digest })),
    newerChain: Array.isArray(newerChain) ? newerChain.map(entry => ({ ...entry })) : null
  };
  // The newer chain's last steps must be exactly these, declared expand and keeps-verifier (PREVIEW_DATABASE_AHEAD_REFUSED).
  validateDatabaseAheadFile(file);
  return writeArtifact(options['--out'], file, { layout, maxBytes: DATABASE_AHEAD_MAX_BYTES, name: `database-ahead-${olderLabel}.json` });
}

/** The record `site-inputs --operation compose` writes: what was compared, what the owner named, and the hosted inputs chosen. */
export const SITE_INPUTS_SCHEMA = 'preview-site-inputs-v1';

/**
 * The site's numbers for an upload (site-inputs.mjs; release guide SB3). `--from` is the verify plan of the live settings
 * version, so its hosted inputs are the ones that version sealed; `--site` is the owner's server file, as one JSON
 * object. `report` reads and prints lines, never an amount. `compose` writes the new version's hosted inputs to `--out`
 * (the plan that follows carries the same values in the same folder) and prints only names and the file's hash.
 */
async function siteInputsCommand(options, { layout, deps }) {
  const operation = options['--operation'];
  if (!['report', 'compose'].includes(operation)) refuse('ARGUMENTS_REFUSED', ['--operation']);
  const composing = operation === 'compose';
  if (composing !== (options['--out'] !== undefined)) refuse('ARGUMENTS_REFUSED', ['--out']);
  // The two lists are the owner's decision for a compose; a report decides nothing.
  for (const flag of ['--change', '--limits']) if (!composing && options[flag] !== undefined) refuse('ARGUMENTS_REFUSED', [flag]);
  let site;
  try { site = strictJson(Buffer.from(options['--site'], 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--site']); }
  if (composing) await assertOutputFree(options['--out'], { layout, name: 'site-inputs.json' });
  const from = await readJson(options['--from'], { layout, flag: '--from', maxBytes: MAX_PLAN_BYTES, artifact: false });
  if (!plainObject(from.value) || from.value.operation !== 'verify' || !Object.hasOwn(from.value, 'hostedBilling')) refuse('FROM_PLAN_INVALID');
  try { validatePublication(from.value.approval?.publication); } catch { refuse('NATIVE_APPROVAL_REQUIRED'); }
  const guarded = work => { try { return work(); } catch (error) { return error instanceof SiteInputsRefusal ? refuse(error.code, error.fields) : refuse('SITE_INPUTS_REFUSED'); } };
  if (!composing) {
    const { lines, differing, limitPlans } = guarded(() => compareSiteInputs(from.value.hostedBilling, site));
    return { event: 'PREVIEW_SITE_INPUTS', operation, lines, differing, limitPlans };
  }
  // Lazy, as in native-plan: native-operator.mjs loads tsx and pg, which exist only in an installed release root.
  const nativeOperator = () => import('../../preview-auth-dev/v1/native-operator.mjs');
  try { (deps.validateNativePlan ?? (await nativeOperator()).validateNativePlan)(from.value); } catch { refuse('FROM_PLAN_INVALID'); }
  const composed = guarded(() => composeSiteInputs(from.value.hostedBilling, site, { change: options['--change'], limits: options['--limits'] }));
  // The mix of the two sides must itself be lawful hosted inputs (a per-debate ceiling from the file above the live day's refuses here).
  let hostedBilling;
  try { hostedBilling = (deps.validateHostedBillingChoice ?? (await nativeOperator()).validateHostedBillingChoice)(composed.hostedBilling); } catch { refuse('SITE_INPUTS_REFUSED', ['--site']); }
  const { change, limits, lines } = composed;
  const written = await writeArtifact(options['--out'], {
    schema: SITE_INPUTS_SCHEMA, from: { path: from.path, sha256: from.sha256 }, baseRegisterVersion: from.value.approval.publication.registerVersion,
    change, limits, lines, hostedBilling
  }, { layout, maxBytes: MAX_PLAN_BYTES, name: 'site-inputs.json' });
  return { ...written, change, limits };
}

/**
 * The API file's eight team funding lines for the limits in the owner's server file (`--site`, one JSON object, the
 * same text site-inputs takes). Only its `teamFunding` is read, checked by the native operator's own rule; the lines are
 * what the API needs for the policy kit v3 seals from the same limits.
 */
async function teamFundingEnvironmentCommand(options, { deps }) {
  let site;
  try { site = strictJson(Buffer.from(options['--site'], 'utf8')); } catch { refuse('ARGUMENTS_REFUSED', ['--site']); }
  if (!plainObject(site) || !Object.hasOwn(site, 'teamFunding')) refuse('TEAM_FUNDING_ABSENT', ['--site']);
  // Lazy, as in native-plan: native-operator.mjs loads tsx and pg, which exist only in an installed release root.
  const lines = deps.teamFundingEnvironmentLines ?? (await import('../../preview-auth-dev/v1/native-operator.mjs')).teamFundingEnvironmentLines;
  try { return { event: 'PREVIEW_TEAM_FUNDING_ENV', lines: lines(site.teamFunding) }; } catch { return refuse('SITE_INPUTS_REFUSED', ['--site']); }
}

/** Parse, then run one subcommand. `layout`/`deps` exist for the unit tests' throwaway roots. */
export async function runCommand(argv, { layout = LAYOUT, deps = {} } = {}) {
  const { command, options } = parseArguments(argv);
  const context = { layout, deps };
  switch (command) {
    case 'source-manifest': return sourceManifestCommand(options, context);
    case 'build-env': return buildEnvironmentReport(options['--release-key'], options['--models'], options['--origin']);
    case 'ui-build': return uiBuildCommand(options, context);
    case 'verify': return verifyCommand(options, context);
    case 'operator-digest': return operatorDigestCommand(options, context);
    case 'launch-plan': return launchPlanCommand(options, context);
    case 'database-ahead': return databaseAheadCommand(options, context);
    case 'site-inputs': return siteInputsCommand(options, context);
    case 'team-funding-env': return teamFundingEnvironmentCommand(options, context);
    default: return nativePlanCommand(options, context);
  }
}

/** A stable reason code only: reviewed refusals carry their code as the message; nothing else is echoed. */
export function reasonOf(error) {
  if (error instanceof Refusal) return error.code;
  return typeof error?.message === 'string' && /^PREVIEW_[A-Z0-9_]{1,80}$/.test(error.message) ? error.message : 'UNEXPECTED';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assertActor();
    process.stdout.write(`${JSON.stringify(await runCommand(process.argv.slice(2)))}\n`);
  } catch (error) {
    process.stderr.write(`${JSON.stringify({ event: 'PREVIEW_RELEASE_REFUSED', reason: reasonOf(error), ...(error?.fields ? { fields: error.fields } : {}) })}\n`);
    process.exitCode = 1;
  }
}
