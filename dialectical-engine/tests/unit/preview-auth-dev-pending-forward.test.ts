import { describe, expect, it } from 'vitest';
import { readFile, readdir } from 'node:fs/promises';
import type { Pool } from 'pg';
import { loadMigrationPlan, type MigrationPlan } from '../../packages/db/src/migration-lineage.js';
import { FORWARD_STEPS } from '../support/forward-chain-steps.js';
import { NativeVerifyPendingForwardStepError, pendingForwardSteps, refusePendingForwardSteps } from '../../deploy/preview-auth-dev/v1/verify-native.js';

// The preview's verify never applies a database step (ruling PR-57): a step the database lacks is refused before
// migrate() runs; only the native operator's apply-and-plan applies one. F10 (PR-58): dev's 0110 is applied by
// migrate() too (applyForward110). F11 (PR-59): the guard is general: every numbered migration the source holds (the
// list loadMigrationPlan checks for SOURCE_INVENTORY: the recipe's sources, 0108, 0110 and the chain) must be recorded
// in the ledger or as a resolution's logical name, or it is pending.
const NETOPIA_STEP = '0111_billing_netopia.sql';
const DEV_STEP = '0110_account_erasure_public_debates.sql';
const LEDGER = 'SELECT name FROM public.debateai_schema_migration';
const RESOLUTION_TABLE = "SELECT to_regclass('public.debateai_schema_migration_resolution') IS NOT NULL present";
const RESOLUTIONS = 'SELECT logical_name FROM public.debateai_schema_migration_resolution';
type GuardPlan = Parameters<typeof pendingForwardSteps>[0];
const planOf = (sources: string[], ...chain: string[]) => ({ manifest: { order: sources }, forward108: { name: '0108_x.sql' }, forward110: { name: '0110_dev.sql' },
 forwardChain: chain.map(name => ({ name })) }) as unknown as GuardPlan;
const chainOf = (...names: string[]) => planOf(['0001_a.sql', '0002_b.sql'], ...names);
const BASE = ['0001_a.sql', '0002_b.sql', '0108_x.sql'];
// A fake pool answering the guard's three read-only SELECTs; resolutions === null means the table does not exist.
const fakePool = (names: readonly string[], resolutions: readonly string[] | null = []) => {
 const queries: string[] = [];
 const pool = { query: async (sql: string) => {
  queries.push(sql);
  if (sql === LEDGER) return { rows: names.map(name => ({ name })) };
  if (sql === RESOLUTION_TABLE) return { rows: [{ present: resolutions !== null }] };
  if (sql === RESOLUTIONS && resolutions !== null) return { rows: resolutions.map(logical_name => ({ logical_name })) };
  throw new Error(`unexpected query: ${sql}`);
 } } as unknown as Pool;
 return { pool, queries };
};
const sourceNames = (plan: MigrationPlan) => [...plan.manifest.order, plan.forward108.name, plan.forward110.name, ...plan.forwardChain.map(step => step.name)];

describe('pendingForwardSteps', () => {
 it('returns the missing names in the plan\'s apply order: the recipe\'s sources, 0108, 0110, then the chain', () => {
  const chain = chainOf('0111_a.sql', '0112_b.sql', '0113_c.sql');
  expect(pendingForwardSteps(chain, new Set([...BASE, '0110_dev.sql', '0112_b.sql']))).toEqual(['0111_a.sql', '0113_c.sql']);
  expect(pendingForwardSteps(chain, new Set())).toEqual(['0001_a.sql', '0002_b.sql', '0108_x.sql', '0110_dev.sql', '0111_a.sql', '0112_b.sql', '0113_c.sql']);
  expect(pendingForwardSteps(chain, new Set(['0002_b.sql', '0110_dev.sql', '0111_a.sql', '0112_b.sql', '0113_c.sql']))).toEqual(['0001_a.sql', '0108_x.sql']);
 });
 it('returns dev\'s 0110 first when the database lacks it', () => {
  expect(pendingForwardSteps(chainOf('0111_a.sql'), new Set([...BASE, '0111_a.sql']))).toEqual(['0110_dev.sql']);
 });
 it('returns none when every name is applied', () => {
  expect(pendingForwardSteps(chainOf('0111_a.sql', '0112_b.sql'), new Set([...BASE, '0110_dev.sql', '0111_a.sql', '0112_b.sql']))).toEqual([]);
 });
 it('reads this source\'s plan: 0110, 0111, 0112, 0113, 0114, 0115, 0116, 0117, 0118, 0119, 0120, 0121, 0122, 0123, 0124, 0125, 0126, 0127, 0128, 0129, 0130 to 0170 are pending, in that order, on a database complete through 0108', async () => {
  const plan = await loadMigrationPlan();
  expect(plan.forward110.name).toBe(DEV_STEP);
  expect(plan.forwardChain.map(step => step.name)).toEqual([...FORWARD_STEPS]);
  expect(pendingForwardSteps(plan, new Set([...plan.manifest.order, plan.forward108.name]))).toEqual([DEV_STEP, ...FORWARD_STEPS]);
 });
 it('reads this source\'s plan: only the chain (0111, 0112, 0113, 0114, 0115, 0116, 0117, 0118, 0119, 0120, 0121, 0122, 0123, 0124, 0125, 0126, 0127, 0128, 0129, 0130) is pending on a database complete through dev\'s 0110', async () => {
  const plan = await loadMigrationPlan();
  for (let applied = 0; applied <= FORWARD_STEPS.length; applied += 1) {
    expect(pendingForwardSteps(plan, new Set([...plan.manifest.order, plan.forward108.name, DEV_STEP, ...FORWARD_STEPS.slice(0, applied)])))
      .toEqual(FORWARD_STEPS.slice(applied));
  }
 });
 it('reads this source\'s plan: a recipe source the database lacks is pending, in apply order before 0108', async () => {
  const plan = await loadMigrationPlan();
  const missing = plan.manifest.order[3]!;
  expect(pendingForwardSteps(plan, new Set(sourceNames(plan).filter(name => name !== missing && name !== NETOPIA_STEP)))).toEqual([missing, NETOPIA_STEP]);
 });
 it('covers exactly the numbered migrations the source holds (the SOURCE_INVENTORY list)', async () => {
  const plan = await loadMigrationPlan();
  const discovered = (await readdir(new URL('../../migrations/', import.meta.url))).filter(name => /^\d+.*\.sql$/.test(name)).sort();
  expect([...pendingForwardSteps(plan, new Set())].sort()).toEqual(discovered);
  expect(pendingForwardSteps(plan, new Set())).toEqual(sourceNames(plan));
 });
});

describe('refusePendingForwardSteps', () => {
 it('refuses, naming 0111, 0112, 0113, 0114, 0115, 0116, 0117, 0118, 0119, 0120, 0121, 0122, 0123, 0124 and 0125, when the database lacks them, with read-only SELECTs only', async () => {
  const plan = await loadMigrationPlan();
  const { pool, queries } = fakePool([...plan.manifest.order, plan.forward108.name, plan.forward110.name]);
  const refusal = await refusePendingForwardSteps(pool, plan).then(() => undefined, (error: unknown) => error);
  expect(refusal).toBeInstanceOf(NativeVerifyPendingForwardStepError);
  const error = refusal as NativeVerifyPendingForwardStepError;
  expect(error.code).toBe('PREVIEW_NATIVE_VERIFY_PENDING_FORWARD_STEP');
  expect(error.name).toBe('NativeVerifyPendingForwardStepError');
  expect(error.pending).toEqual([...FORWARD_STEPS]);
  expect(Object.isFrozen(error.pending)).toBe(true);
  expect(error.message).toBe(`PREVIEW_NATIVE_VERIFY_PENDING_FORWARD_STEP: not applied yet: ${error.pending.join(', ')}. Verify never applies a migration; run the native operator with operation apply-and-plan first.`);
  expect(queries).toEqual([LEDGER, RESOLUTION_TABLE, RESOLUTIONS]);
 });
 it('refuses, naming 0110, 0111, 0112, 0113, 0114, 0115, 0116, 0117, 0118, 0119, 0120, 0121, 0122, 0123, 0124, 0125, 0126, 0127, 0128, 0129, 0130 to 0170 in that order, on a database complete through 0108 (a plan carrying forward110 not applied)', async () => {
  const plan = await loadMigrationPlan();
  const { pool } = fakePool([...plan.manifest.order, plan.forward108.name]);
  await expect(refusePendingForwardSteps(pool, plan)).rejects.toMatchObject({ code: 'PREVIEW_NATIVE_VERIFY_PENDING_FORWARD_STEP', pending: [DEV_STEP, ...FORWARD_STEPS] });
 });
 it('refuses, naming 0110, when only 0110 is missing', async () => {
  const plan = await loadMigrationPlan();
  const { pool } = fakePool(sourceNames(plan).filter(name => name !== DEV_STEP));
  await expect(refusePendingForwardSteps(pool, plan)).rejects.toMatchObject({ pending: [DEV_STEP] });
 });
 it('refuses a recipe source recorded in neither the ledger nor the resolutions', async () => {
  const plan = await loadMigrationPlan();
  const missing = plan.manifest.compatibility.logicalName;
  const { pool } = fakePool(sourceNames(plan).filter(name => name !== missing));
  await expect(refusePendingForwardSteps(pool, plan)).rejects.toMatchObject({ pending: [missing] });
 });
 it('counts a resolved logical name as present (the compatibility and the fresh-resolutions lineages)', async () => {
  const plan = await loadMigrationPlan();
  const compatibility = [plan.manifest.compatibility.logicalName];
  const wrappers = plan.manifest.transactionBodies.map(({ logicalName }) => logicalName);
  for (const resolved of [compatibility, wrappers]) {
   const { pool, queries } = fakePool(sourceNames(plan).filter(name => !resolved.includes(name)), resolved);
   await expect(refusePendingForwardSteps(pool, plan)).resolves.toBeUndefined();
   expect(queries).toEqual([LEDGER, RESOLUTION_TABLE, RESOLUTIONS]);
  }
 });
 it('treats a missing resolution table as empty and does not read it', async () => {
  const plan = await loadMigrationPlan();
  const complete = fakePool(sourceNames(plan), null);
  await expect(refusePendingForwardSteps(complete.pool, plan)).resolves.toBeUndefined();
  expect(complete.queries).toEqual([LEDGER, RESOLUTION_TABLE]);
  const wrappers = plan.manifest.transactionBodies.map(({ logicalName }) => logicalName);
  const lacking = fakePool(sourceNames(plan).filter(name => !wrappers.includes(name)), null);
  await expect(refusePendingForwardSteps(lacking.pool, plan)).rejects.toMatchObject({ pending: wrappers });
 });
 it('resolves when every name is applied', async () => {
  const plan = await loadMigrationPlan();
  const { pool, queries } = fakePool(sourceNames(plan));
  await expect(refusePendingForwardSteps(pool, plan)).resolves.toBeUndefined();
  expect(queries).toEqual([LEDGER, RESOLUTION_TABLE, RESOLUTIONS]);
 });
 it('loads the source plan itself when none is given', async () => {
  const plan = await loadMigrationPlan();
  await expect(refusePendingForwardSteps(fakePool([]).pool)).rejects.toMatchObject({ code: 'PREVIEW_NATIVE_VERIFY_PENDING_FORWARD_STEP', pending: sourceNames(plan) });
 });
});

describe('verifyNativeState refuses a pending forward step before migrate() runs', () => {
 it('calls refusePendingForwardSteps after the 0108 check and before migrate(', async () => {
  const text = await readFile(new URL('../../deploy/preview-auth-dev/v1/verify-native.ts', import.meta.url), 'utf8');
  const start = text.indexOf('export async function verifyNativeState(');
  expect(start).toBeGreaterThan(-1);
  const body = text.slice(start);
  const check108 = body.indexOf("name='0108_preview_recovery_verified_bindings.sql'");
  const refusal = body.indexOf('await refusePendingForwardSteps(pool,plan);');
  // Side-by-side spec §5 (D5 review): one replay for every database; on a database ahead it carries the pinned newer chain.
  const replay = body.indexOf('const replayed=await migrate(pool,ahead===null?{}:{newerChain:ahead.newerChain});');
  expect(check108).toBeGreaterThan(-1);
  expect(refusal).toBeGreaterThan(check108);
  expect(replay).toBeGreaterThan(refusal);
  expect(body.indexOf('migrate(')).toBe(replay+'const replayed=await '.length); // the first migrate( of verifyNativeState
  expect(body.split('migrate(')).toHaveLength(2); // and its only one
  // Nothing it applied counts as a verify: a replay that applied a step refuses.
  expect(body).toContain('if(replayed.appliedSteps.length!==0||!sameSteps(replayed.extraSteps,extra))fail();');
 });
});

// The native operator (ruling PR-57, aligned byte for byte with the v3-preview session's 051e77964): only apply-and-plan
// applies SQL; publish refuses a pending forward step before it writes a register version; the command line prints the
// pending-step line and keeps every other failure opaque.
describe('the native operator refuses a pending forward step and names it', () => {
 const operatorPath = new URL('../../deploy/preview-auth-dev/v1/native-operator.mjs', import.meta.url);
 it('prints the pending-step refusal as its one line', async () => {
  const operator = await import('../../deploy/'+'preview-auth-dev/v1/native-operator.mjs');
  const error = new NativeVerifyPendingForwardStepError([NETOPIA_STEP]);
  expect(operator.operatorRefusalLine(error)).toBe(`${error.message}\n`);
 });
 it('keeps every other failure opaque', async () => {
  const operator = await import('../../deploy/'+'preview-auth-dev/v1/native-operator.mjs');
  // A two-line message whose first line is a genuine refusal: the whole message must be that one line.
  const genuine = new NativeVerifyPendingForwardStepError([NETOPIA_STEP]).message;
  const forged = Object.assign(new Error(`${genuine}\nsecond line`), { code: 'PREVIEW_NATIVE_VERIFY_PENDING_FORWARD_STEP' });
  for (const other of [new TypeError('PREVIEW_NATIVE_VERIFICATION_REFUSED'), forged, undefined]) {
   expect(operator.operatorRefusalLine(other)).toBe('PREVIEW_NATIVE_OPERATION_REFUSED\n');
  }
 });
 it('refuses a pending step in publish before it writes, and migrates only in apply-and-plan', async () => {
  const text = await readFile(operatorPath, 'utf8');
  const start = text.indexOf('export async function runNativeOperator(');
  expect(start).toBeGreaterThan(-1);
  const body = text.slice(start);
  const planReturn = body.indexOf("if(plan.operation==='plan')return snapshotProposal({runtimeObservedAt,source,plan,snapshot});");
  const preCheck = body.indexOf("if(plan.operation==='publish')await verify.refusePendingForwardSteps(pool);");
  const publish = body.indexOf('publisher.publishPreviewRegisterV2('); // publish kit v2 (publish-register-v2.ts)
  expect(planReturn).toBeGreaterThan(-1);
  expect(preCheck).toBeGreaterThan(planReturn);
  expect(publish).toBeGreaterThan(preCheck);
  expect(text.split('migrate(')).toHaveLength(2); // the file's only migrate(
  expect(text).toContain("if(plan.operation==='apply-and-plan')await db.migrate(pool);");
  const applyLine = "if(plan.operation==='apply-and-plan')await db.migrate(pool);";
  expect(text.indexOf('migrate(')).toBe(text.indexOf(applyLine) + applyLine.indexOf('migrate('));
 });
 // Only plan and publish make a settings version. apply-and-plan and verify run from plans that carry no line-up and no
 // checker choice, so a composition from their base would re-check rows an older code sealed (a base that seats a model
 // this code no longer seats) and stop the migrations' step and every start of the release.
 it('composes a settings version only for plan and publish: apply-and-plan and verify never build source rows', async () => {
  const operator = await import('../../deploy/'+'preview-auth-dev/v1/native-operator.mjs');
  const calls: string[] = [];
  const base = { registerVersion: '5', snapshotSha256: 'b'.repeat(64), rows: [] };
  const publication = { publicationId: '11111111-1111-4111-8111-111111111111', publicationKind: 'GENERAL', baseRegisterVersion: '5', registerVersion: '6',
   requestSha256: 'c'.repeat(64), snapshotSha256: 'd'.repeat(64), rowCount: 75, recordedAt: '2026-12-01T10:00:00.000Z' };
  const replaced = 'PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:replaced';
  const modules = {
   db: { migrate: async () => { calls.push('migrate'); return { appliedSteps: [], extraSteps: [] }; } },
   register: { loadBootstrapRegister: async () => { calls.push('bootstrap'); return {}; } },
   publisher: {
    readSealedSnapshot: async () => { calls.push('base'); return base; },
    assertBaseIsActive: async () => { calls.push('active'); },
    // The base seats a model this code no longer seats: any composition from it refuses, as kit v3 does.
    buildPreviewSourceRowsV3: async () => { calls.push('source'); return []; },
    composePreviewSnapshotV3: () => { calls.push('compose'); throw new TypeError(replaced); },
    publishPreviewRegisterV3: async () => { calls.push('publish'); return publication; }
   },
   verify: {
    refusePendingForwardSteps: async () => { calls.push('pending'); },
    verifyNativeState: async (_pool: unknown, binding: { publication: unknown }) => { calls.push('verified'); return { verified: binding.publication }; }
   }
  };
  const source = { sourceRevision: 'a'.repeat(40), sourceTree: 'b'.repeat(40), pnpmVersion: '11.20.0', nativeSha256: '9'.repeat(64) };
  const plan = (operation: string, approval: unknown) => ({ schema: 'preview-auth-dev-native-plan-v1', operation, selectedBaseRegisterVersion: '5', selectedBaseSnapshotSha256: base.snapshotSha256,
   operatorManifestSha256: 'f'.repeat(64), publicationId: publication.publicationId, approval, hostedBilling: { billing: 'on' } });
  const run = (operation: string, approval: unknown = null) => { calls.length = 0; return operator.runNativeOperation({}, { plan: plan(operation, approval), source, hosted: true, databaseAhead: null, modules }); };
  // apply-and-plan: the migrations, the base read, and its line; nothing composed.
  expect(await run('apply-and-plan')).toEqual({ schema: operator.APPLIED_SCHEMA, sourceRevision: source.sourceRevision, sourceTree: source.sourceTree,
   operatorManifestSha256: 'f'.repeat(64), baseRegisterVersion: '5', baseSnapshotSha256: base.snapshotSha256 });
  expect(calls).toEqual(['migrate', 'base']);
  // verify: the base read, then the published version and the database proved; nothing composed.
  expect(await run('verify', { runtimeObservedAt: '2026-12-01T10:00:00.000Z', publication })).toEqual({ verified: publication });
  expect(calls).toEqual(['base', 'verified']);
  // A drifted base still refuses both, before anything else.
  const drifted = { ...plan('verify', { runtimeObservedAt: '2026-12-01T10:00:00.000Z', publication }), selectedBaseSnapshotSha256: 'e'.repeat(64) };
  await expect(operator.runNativeOperation({}, { plan: drifted, source, hosted: true, databaseAhead: null, modules })).rejects.toThrow('PREVIEW_SELECTED_BASE_DRIFT');
  // plan and publish compose, so the kit's refusal stops them, before any publication statement; the line names it.
  for (const [operation, approval] of [['plan', null], ['publish', { runtimeObservedAt: '2026-12-01T10:00:00.000Z', baseRegisterVersion: '5', baseSnapshotSha256: base.snapshotSha256, snapshotSha256: 'd'.repeat(64), deltaSha256: 'e'.repeat(64) }]] as const) {
   const thrown = await run(operation, approval).then(() => undefined, (error: unknown) => error);
   expect(thrown, operation).toMatchObject({ message: replaced });
   expect(calls, operation).toEqual(['base', 'active', 'bootstrap', 'source', 'compose']);
   expect(operator.operatorRefusalLine(thrown)).toBe(`${replaced}\n`);
  }
 });
 // Stage 1 repairs (2026-12-24): the clarifying call's two waits are a setting, so the operator's plan can name them. What the kits make of the
 // argument at that place (v2's thirteenth, v3's fourteenth) is their own tests'.
 it.each([['v2', false, 12], ['v3', true, 13]] as const)('hands the plan\'s askClarifyPolicy to the builder of kit %s, and null when the plan names none', async (kit, hosted, place) => {
  const operator = await import('../../deploy/'+'preview-auth-dev/v1/native-operator.mjs');
  const given: unknown[][] = [];
  const base = { registerVersion: '5', snapshotSha256: 'b'.repeat(64), rows: [] };
  const modules = {
   db: {}, verify: {}, register: { loadBootstrapRegister: async () => ({}) },
   publisher: {
    readSealedSnapshot: async () => base, assertBaseIsActive: async () => undefined, assertBaseIsCurrent: async () => undefined,
    [`buildPreviewSourceRows${kit.toUpperCase()}`]: async (...args: unknown[]) => { given.push(args); return []; },
    [`composePreviewSnapshot${kit.toUpperCase()}`]: () => ({ rows: [] })
   }
  };
  const source = { sourceRevision: 'a'.repeat(40), sourceTree: 'b'.repeat(40), pnpmVersion: '11.20.0', nativeSha256: '9'.repeat(64) };
  const plan = { schema: 'preview-auth-dev-native-plan-v1', operation: 'plan', selectedBaseRegisterVersion: '5', selectedBaseSnapshotSha256: base.snapshotSha256,
   operatorManifestSha256: 'f'.repeat(64), publicationId: '11111111-1111-4111-8111-111111111111', approval: null, ...(hosted ? { hostedBilling: { billing: 'on' } } : {}) };
  const policy = { kind: 'ASK_CLARIFY_POLICY', version: 1, call_limit_ms: 90_000, go_on_ms: 12_000 };
  for (const one of [{ ...plan, askClarifyPolicy: policy }, plan]) await operator.runNativeOperation({}, { plan: one, source, hosted, databaseAhead: null, modules });
  expect(given.map(args => [args.length, args[place]])).toEqual([[place + 1, policy], [place + 1, null]]);
 });
});
