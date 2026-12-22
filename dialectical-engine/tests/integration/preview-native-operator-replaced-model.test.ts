import { describe, expect, it } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { migrate } from '@debateai/db';
import { canonicalRegisterJson, createPostgresRegisterPublicationPort, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues, loadBootstrapRegister, parseCanonicalRegisterJson, parseRegisterVersionText, type RegisterPublicationRow } from '@debateai/register';
import { STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW } from '../../packages/register/src/staff-access-policy.js';
import * as kit from '../../deploy/preview-auth-dev/v1/publish-register-v3.js';
import * as verify from '../../deploy/preview-auth-dev/v1/verify-native.js';
import { startTestDatabase } from '../support/testDatabase.js';
import { seedInstalledAuth106 } from '../support/auth106.js';
import { TEST_OWNER_LIMIT_ROWS } from '../support/hostedRegisterRows.js';
const operator = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
const tool = await import('../../deploy/' + 'preview-release/v1/release-artifacts.mjs');
const manifests = await import('../../deploy/' + 'preview-auth-dev/v1/source-manifest.mjs');

// An upload of the code that marks DeepSeek's older build replaced, over a live release (r38 on the server) whose own
// settings version, and the one below it, still seat that build in both lists of AIs and as the answer checker. Every
// plan is written by the release tool as the guide's steps write it (SB3, SB8, SB9, SB10); the native operator's
// database part runs each one on a real database with this code's modules.

type Row = { rowKey: string; valueJsonText: string; sourceRef: string };
const OLDER = 'deepseek-ai/DeepSeek-V4.1-Flash', NEWER = 'deepseek-ai/DeepSeek-V4.1-Flash-1017';
const OLDER_REF = 'preview:deepseek-v4-1-flash', NEWER_REF = 'preview:deepseek-v4-1-flash-1017';
const GLM = 'zai-org/GLM-5.3-Flash', MIMO = 'XiaomiMiMo/MiMo-V2.6-Pro', HAIKU = 'claude-haiku-5-5';
/** The live line-up with DeepSeek's newer build: what LINEUP1017 writes as SB3's LINEUP. */
const LINE_UP = { free_model_ids: [GLM, NEWER, HAIKU], premium_model_ids: [GLM, NEWER, MIMO, HAIKU], thinking_levels: { [NEWER]: { level: 'none' } } };
/** Made-up owner's inputs, billing on (the live preview's shape). */
const HOSTED = { billing: 'on', perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS };
const OLD_REVISION = '1'.repeat(40), OLD_TREE = '2'.repeat(40), NEW_REVISION = 'a'.repeat(40), NEW_TREE = 'b'.repeat(40);
const OLD_ROOT = '/opt/debateai-v3-preview/releases/auth-dev-candidate-old-v1-api', NEW_ROOT = '/opt/debateai-v3-preview/releases/auth-dev-candidate-new-v1-api';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const sorted = (rows: readonly Row[]) => [...rows].sort((a, b) => a.rowKey.localeCompare(b.rowKey, 'en'));
const refusalLine = async (run: () => Promise<unknown>) => run().then(() => 'no refusal', (error: unknown) => operator.operatorRefusalLine(error));

/**
 * A settings version as the code before the replaced mark sealed it: this code's hosted rows with the DeepSeek checker
 * and the line-up above, then the newer build put back to the older one in the line-up and both checker seats, and the
 * newer build's ref left out of the provider set and its family (a register written before that ref).
 */
async function olderVersionRows(observedAt: string): Promise<RegisterPublicationRow[]> {
  const observation = { nodeVersion: process.version, pnpmVersion: '11.20.0', sourceRevision: OLD_REVISION, sourceTree: OLD_TREE, operatorSha256: 'f'.repeat(64), observedAt };
  // With the engine row in force and its length row, as every live version from 20 to 50 (engine-row-required).
  const built = [...await kit.buildPreviewSourceRowsV3(await loadBootstrapRegister(), observation, HOSTED, { checker: 'deepseek', deepseekEnabledOnGate: true }, 'on',
    null, null, null, lengthGuidancePolicyStartValues(), engineVersionPolicyStartValues(), LINE_UP as never, null, null)] as Row[];
  const owned = [STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW].map(row => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef }));
  const older = (row: Row): Row => {
    const value = JSON.parse(row.valueJsonText);
    const canonical = (next: unknown) => ({ ...row, valueJsonText: parseCanonicalRegisterJson(Buffer.from(JSON.stringify(next))) as string });
    switch (row.rowKey) {
      case 'previewLineUpPolicy': return { ...row, valueJsonText: row.valueJsonText.replaceAll(`"${NEWER}"`, `"${OLDER}"`) };
      case 'evaluatorRoleRef': case 'storyCheckerRoleRef': return canonical({ ...value, providerRef: OLDER_REF });
      case 'configuredProviderSet': return canonical({ ...value, providers: value.providers.filter((p: { providerRef: string }) => p.providerRef !== NEWER_REF) });
      case 'providerFamilyMap': return canonical({ ...value, families: value.families.map((f: { providerRefs: string[] }) => ({ ...f, providerRefs: f.providerRefs.filter(ref => ref !== NEWER_REF) })) });
      default: return row;
    }
  };
  const rows = sorted([...built.map(older), ...owned]);
  expect(rows.find(row => row.rowKey === 'previewLineUpPolicy')!.valueJsonText).not.toContain(NEWER);
  expect(JSON.stringify(rows)).not.toContain(NEWER_REF);
  return rows as unknown as RegisterPublicationRow[];
}

/** A throwaway artifacts folder the release tool accepts (owned by the test user, as root's is on the server). */
function artifacts() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'replaced-model-')));
  const layout = { ...tool.LAYOUT, artifactsRoot: join(base, 'artifacts'), currentDir: join(base, 'artifacts', 'lifecycle-current'), ownerUid: process.getuid!(), ownerGid: process.getgid!() };
  const art = join(layout.artifactsRoot, 'auth-dev-new-v1');
  for (const dir of [layout.artifactsRoot, art]) { mkdirSync(dir, { recursive: true }); chmodSync(dir, 0o755); }
  const write = (name: string, value: unknown) => { const path = join(art, name), bytes = `${JSON.stringify(value)}\n`; writeFileSync(path, bytes); chmodSync(path, 0o644); return path; };
  const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
  return { base, layout, art, write, read };
}

describe('an upload whose code marks a seated model replaced, over a live version that seats it', () => {
  it('SB8\'s apply-and-plan and SB10\'s verify pass over a base that seats it; a plan or a publish that would seat it still refuses, by its code', async () => {
    const db = await startTestDatabase();
    const folder = artifacts();
    let pool: pg.Pool | undefined;
    try {
      // The native operator's database: the migrator role owns the ledger and the billing schema (verify-native.ts).
      await db.pool.query('CREATE ROLE debateai_prod_migrator LOGIN SUPERUSER CREATEROLE CREATEDB INHERIT NOBYPASSRLS');
      pool = new pg.Pool({ connectionString: db.connectionString, options: '-c role=debateai_prod_migrator', max: 2 });
      await seedInstalledAuth106(pool);
      await migrate(pool);
      const port = createPostgresRegisterPublicationPort(pool);

      // The live state: version 4 (r37's on the server) and version 5 (r38's own site version, on top of it), both sealed
      // by the older code with the older build seated.
      await port.importHistorical({ registerVersion: parseRegisterVersionText('4'), rows: await olderVersionRows('2026-11-28T10:00:00.000Z') });
      const v4 = await kit.readSealedSnapshot(pool, '4');
      const v5 = await port.publishGeneral({ publicationId: randomUUID(), baseRegisterVersion: parseRegisterVersionText('4'), rows: await olderVersionRows('2026-11-30T10:00:00.000Z'), sourceRef: 'the older code', deployment: 'local' });
      const v5Rows = (await kit.readSealedSnapshot(pool, '5')).rows as readonly Row[];
      expect(v5Rows.find(row => row.rowKey === 'evaluatorRoleRef')!.valueJsonText).toContain(`"${OLDER_REF}"`);

      // r38's verify plan, as its own SB10 wrote it: base 4, the live publication 5, the hosted inputs, no choices.
      const oldVerify = folder.write('native-plan.before.json', {
        schema: 'preview-auth-dev-native-plan-v1', operation: 'verify', sourceRoot: OLD_ROOT, sourceRevision: OLD_REVISION, sourceTree: OLD_TREE,
        sourceManifest: { path: '/opt/debateai-v3-preview/artifacts/auth-dev-old-v1/candidate-api-source.json', sha256: 'e'.repeat(64) }, operatorManifestSha256: 'f'.repeat(64),
        selectedBaseRegisterVersion: '4', selectedBaseSnapshotSha256: v4.snapshotSha256, publicationId: v5.publicationId,
        approval: { runtimeObservedAt: '2026-11-30T10:00:00.000Z', baseRegisterVersion: '4', baseSnapshotSha256: v4.snapshotSha256, snapshotSha256: v5.snapshotSha256, deltaSha256: 'd'.repeat(64), publication: v5 },
        hostedBilling: HOSTED
      });
      // This release's candidate API manifest (what the operator reads as `source`).
      const source = { schema: 'preview-auth-dev-source-v3', sourceRevision: NEW_REVISION, sourceTree: NEW_TREE, sourceRoot: NEW_ROOT, role: 'api', uid: process.getuid!(), nodeVersion: 'v26.8.2', pnpmVersion: '11.20.0',
        files: [{ path: 'dialectical-engine/deploy/preview-auth-dev/v1/native-operator.mjs', sha256: '3'.repeat(64), mode: 0o644 }],
        packageLinks: [], dependencyInventory: [], generatedContract: null, nativeSha256: '9'.repeat(64), contractSha256: '8'.repeat(64), promptStoryProviderSha256: '7'.repeat(64), packageLockSha256: '6'.repeat(64) };
      const sourcePath = folder.write('candidate-api-source.json', source);
      const lineUpPath = folder.write('line-up.json', { lineUp: LINE_UP });
      const rel = async (operation: string, out: string, extra: string[] = [], from = oldVerify) => {
        await tool.runCommand(['native-plan', '--operation', operation, '--from', from, '--source-manifest', sourcePath, ...extra, '--out', join(folder.art, out)],
          { layout: folder.layout, deps: { verifySourceManifest: async () => true } });
        return folder.read(join(folder.art, out));
      };
      const nat = (plan: Record<string, unknown>) => operator.runNativeOperation(pool, { plan, source, hosted: Object.hasOwn(plan, 'hostedBilling'), databaseAhead: null,
        modules: { db: { migrate }, register: { loadBootstrapRegister }, publisher: kit, verify } });
      // Every sealed version, in order: what each step may (or may not) have written.
      const versions = async () => (await pool!.query('SELECT register_version::text v FROM register.register_version ORDER BY register_version')).rows.map(row => row.v as string);

      const ledger = async () => (await pool!.query('SELECT count(*)::int n FROM public.debateai_schema_migration')).rows[0].n as number;
      const withChecker = ['--checker', 'deepseek', '--deepseek-enabled-on-gate', 'yes', '--hosted-billing', JSON.stringify(HOSTED)];

      // What still refuses: no new version may seat the older build. A plan from the active version 5 without a line-up
      // carries 5's and checks it again; one that names the older ref as a seat refuses on its own rule. The operator now
      // prints each code in full, and nothing is written.
      const carried = await rel('plan', 'native-plan-no-line-up.json', withChecker);
      expect(await refusalLine(() => nat(carried))).toBe('PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:replaced\n');
      const oldSeat = await rel('plan', 'native-plan-old-seat.json', ['--answer-seats', JSON.stringify({ writer: 'preview:claude-haiku-5-5', checker: OLDER_REF }), '--hosted-billing', JSON.stringify(HOSTED), '--line-up', lineUpPath]);
      expect(await refusalLine(() => nat(oldSeat))).toBe('PREVIEW_REGISTER_SNAPSHOT_REFUSED: answer-seat-replaced\n');
      expect(await versions()).toEqual(['4', '5']);

      // SB8: apply-and-plan from r38's verify plan (base 4, no line-up, no checker choice): the migrations' step, nothing
      // composed, so the base that seats the older build no longer stops it.
      const applyPlan = await rel('apply-and-plan', 'native-plan-apply-and-plan.json');
      expect(applyPlan).toMatchObject({ operation: 'apply-and-plan', selectedBaseRegisterVersion: '4', approval: null });
      expect(Object.keys(applyPlan)).not.toContain('lineUp');
      expect(Object.keys(applyPlan)).not.toContain('checkerChoice');
      const steps = await ledger();
      expect(await nat(applyPlan)).toEqual({ schema: 'preview-auth-dev-native-applied-v1', sourceRevision: NEW_REVISION, sourceTree: NEW_TREE,
        operatorManifestSha256: applyPlan.operatorManifestSha256, baseRegisterVersion: '4', baseSnapshotSha256: v4.snapshotSha256 });
      expect(await ledger()).toBe(steps);

      // SB3: the plan from the active version 5 with the newer build's line-up and the DeepSeek checker; its proposal.
      const plan = await rel('plan', 'native-plan-plan.json', [...withChecker, '--line-up', lineUpPath]);
      expect(plan).toMatchObject({ operation: 'plan', selectedBaseRegisterVersion: '5', lineUp: LINE_UP, checkerChoice: { checker: 'deepseek', deepseekEnabledOnGate: true } });
      const proposal = await nat(plan) as { deltaSha256: string; changedKeys: string[] };
      expect(proposal.changedKeys).toEqual(expect.arrayContaining(['previewLineUpPolicy', 'evaluatorRoleRef', 'storyCheckerRoleRef', 'configuredProviderSet']));
      const proposalPath = folder.write('register-proposal.json', proposal);

      // SB9: publish; the new version 6 seats only the newer build. The same approval without the plan's line-up cannot
      // publish: publish composes again, carries 5's line-up and refuses before it writes.
      const publishPlan = await rel('publish', 'native-plan-publish.json', ['--proposal', proposalPath, '--approved-delta-sha256', proposal.deltaSha256], join(folder.art, 'native-plan-plan.json'));
      expect(publishPlan).toMatchObject({ operation: 'publish', lineUp: LINE_UP, checkerChoice: { checker: 'deepseek', deepseekEnabledOnGate: true } });
      const { lineUp: _lineUp, ...withoutLineUp } = publishPlan;
      expect(operator.validateNativePlan(withoutLineUp)).toEqual(withoutLineUp);
      expect(await refusalLine(() => nat(withoutLineUp))).toBe('PREVIEW_LINE_UP_POLICY_INVALID:free_model_ids:replaced\n');
      expect(await versions()).toEqual(['4', '5']);
      const published = await nat(publishPlan) as { publication: { registerVersion: string; snapshotSha256: string } };
      expect(published.publication.registerVersion).toBe('6');
      const v6Rows = (await kit.readSealedSnapshot(pool, '6')).rows as readonly Row[];
      expect(v6Rows.find(row => row.rowKey === 'previewLineUpPolicy')!.valueJsonText).not.toContain(`"${OLDER}"`);
      expect(v6Rows.find(row => row.rowKey === 'evaluatorRoleRef')!.valueJsonText).toContain(`"${NEWER_REF}"`);
      const publishedPath = folder.write('register-published.json', published);

      // SB10's first proof, and every later start of the API, website and runner (prestart runs the same verify plan): the
      // verify plan from the publish plan carries the publication and the hosted inputs, never the line-up or the checker
      // choice (validateNativePlan refuses them on verify). Its base, 5, seats the older build; verify composes nothing and
      // proves version 6 and the database.
      const verifyPlan = await rel('verify', 'native-plan-verify.json', ['--publication', publishedPath], join(folder.art, 'native-plan-publish.json'));
      expect(verifyPlan).toMatchObject({ operation: 'verify', selectedBaseRegisterVersion: '5', approval: { publication: { registerVersion: '6' } } });
      expect(Object.keys(verifyPlan)).not.toContain('lineUp');
      expect(Object.keys(verifyPlan)).not.toContain('checkerChoice');
      expect(() => operator.validateNativePlan({ ...verifyPlan, lineUp: LINE_UP })).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
      for (const start of ['first proof', 'a restart']) {
        const proof = await nat(verifyPlan) as { publication: unknown; currentContractVerified: boolean };
        expect(proof.publication, start).toEqual(verifyPlan.approval.publication);
        expect(proof.publication, start).toMatchObject({ registerVersion: '6', snapshotSha256: published.publication.snapshotSha256 });
        expect(proof.currentContractVerified, start).toBe(true);
      }

      // Later, a settings activation on this release adds GPT-6 Luna at OpenAI (SV1, SV2): the plan composes from the
      // active version 6, whose line-up is clean, with the checker the release's publish plan named; then its own verify plan.
      // (Luna through NanoGPT may no longer be seated by a new version: its row carries the not-served mark.)
      const LUNA = 'gpt-6-luna';
      const withLuna = folder.write('line-up-luna.json', { lineUp: { ...LINE_UP, free_model_ids: [...LINE_UP.free_model_ids, LUNA], premium_model_ids: [...LINE_UP.premium_model_ids, LUNA] } });
      const kept = await rel('plan', 'native-plan-sv-kept.json', withChecker, join(folder.art, 'native-plan-verify.json'));
      expect(((await nat(kept)) as { changedKeys: string[] }).changedKeys).toEqual(['nodeRuntimeVersion']);
      const svPlan = await rel('plan', 'native-plan-sv.json', [...withChecker, '--line-up', withLuna], join(folder.art, 'native-plan-verify.json'));
      expect(svPlan).toMatchObject({ selectedBaseRegisterVersion: '6' });
      const svProposal = await nat(svPlan) as { deltaSha256: string; changedKeys: string[] };
      expect(svProposal.changedKeys).toEqual(['nodeRuntimeVersion', 'previewLineUpPolicy']);
      const svProposalPath = folder.write('register-proposal-sv.json', svProposal);
      const svPublish = await rel('publish', 'native-plan-sv-publish.json', ['--proposal', svProposalPath, '--approved-delta-sha256', svProposal.deltaSha256], join(folder.art, 'native-plan-sv.json'));
      const svPublished = await nat(svPublish) as { publication: { registerVersion: string } };
      expect(svPublished.publication.registerVersion).toBe('7');
      const svVerify = await rel('verify', 'native-plan-sv-verify.json', ['--publication', folder.write('register-published-sv.json', svPublished)], join(folder.art, 'native-plan-sv-publish.json'));
      expect(((await nat(svVerify)) as { currentContractVerified: boolean }).currentContractVerified).toBe(true);
      // The release's own verify plan still proves its site version.
      expect(((await nat(verifyPlan)) as { currentContractVerified: boolean }).currentContractVerified).toBe(true);
      expect(await versions()).toEqual(['4', '5', '6', '7']);
    } finally {
      await pool?.end().catch(() => {});
      await db.stop();
      rmSync(folder.base, { recursive: true, force: true });
    }
  }, 300000);
});
