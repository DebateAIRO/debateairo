import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { migrate, PostgresInternalAllowanceRepository } from '@debateai/db';
import {
  loadBootstrapRegister, createPostgresRegisterPublicationPort, canonicalRegisterJson, parseCanonicalRegisterJson, parseRegisterVersionText,
  readBillingPolicy, readCostEnvelopePolicy, readAdmissionPolicy, readStoryPolicyFromRegister, readCostEstimateStartPolicy, costEnvelopeBand,
  readProductRolePolicyAsConfigured, readStaffAccessPolicy, engineVersionPolicyStartValues, lengthGuidancePolicyStartValues
} from '@debateai/register';
import { STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW } from '../../packages/register/src/staff-access-policy.js';
import { parseStaffAccessEnvironment } from '../../packages/register/src/runtime-environment.js';
import { PREVIEW_REVIEWED_PROVIDER_REFS, previewTargetJsonRow } from '../../packages/providers/src/preview-models.js';
import { verifyHostedBootReadiness } from '../support/hostedBootReadiness.js';
import { buildPreviewSourceRowsV2 } from '../../deploy/preview-auth-dev/v1/publish-register-v2.js';
import { buildPreviewSourceRowsV3, composePreviewSnapshotV3, publishPreviewRegisterV3, readSealedSnapshot } from '../../deploy/preview-auth-dev/v1/publish-register-v3.js';
import { startTestDatabase } from '../support/testDatabase.js';
import { TEST_OWNER_LIMIT_ROWS } from '../support/hostedRegisterRows.js';

const observation = { nodeVersion: 'v26.8.2', pnpmVersion: '11.20.0', sourceRevision: 'a'.repeat(40), sourceTree: 'b'.repeat(40), operatorSha256: 'c'.repeat(64), observedAt: '2026-10-13T12:00:00.000Z' };
const approvalOf = (s: { baseRegisterVersion: string; baseSnapshotSha256: string; snapshotSha256: string; deltaSha256: string }) =>
  ({ baseRegisterVersion: s.baseRegisterVersion, baseSnapshotSha256: s.baseSnapshotSha256, snapshotSha256: s.snapshotSha256, deltaSha256: s.deltaSha256 });
/** Made-up owner's inputs: the ceilings, the kit's example room-read budget, and his plans and abuse limits (R22 decision 18). */
const OFF = { billing: 'off', perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS } as const;
const ON = { ...OFF, billing: 'on' } as const;
/** The preview's own provider targets, as the hosted boot reads them (every reviewed ref, priced, https). */
const TARGETS = JSON.stringify(PREVIEW_REVIEWED_PROVIDER_REFS.map(previewTargetJsonRow));

describe('publish kit v3 on PostgreSQL 18 (source evidence, not the Linux operator)', () => {
  it('publishes provider-only, then billing on, over the local register-12 shape; each version passes the hosted API\'s boot questions', async () => {
    const db = await startTestDatabase();
    try {
      await migrate(db.pool);
      const pool = db.pool;
      const bootstrap = await loadBootstrapRegister();
      const owned = [STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW].map(row => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef }));
      // The live register 12 shape (imported as historical version 4, the highest an import takes): kit v2's local rows (billing off) and the two base-owned rows. Synthetic fixture setup only.
      // As every live version since the new grading, it carries the engine row and the length row it needs (the start values): a runner boots on no version without them.
      await createPostgresRegisterPublicationPort(pool).importHistorical({ registerVersion: parseRegisterVersionText('4'), rows: [...await buildPreviewSourceRowsV2(bootstrap, observation, undefined, 'on', null, null, null, lengthGuidancePolicyStartValues(), engineVersionPolicyStartValues()), ...owned] });
      const v4 = await readSealedSnapshot(pool, '4');
      // The local version does not pass the hosted boot: no room-read budget beside the band.
      await expect(verifyHostedBootReadiness(pool, parseRegisterVersionText('4'), TARGETS)).rejects.toThrow();

      // 1. Provider-only: hosted rows, billing off.
      const first = composePreviewSnapshotV3({ sourceRows: await buildPreviewSourceRowsV3(bootstrap, observation, OFF), baseRows: v4.rows, baseRegisterVersion: '4', baseSnapshotSha256: v4.snapshotSha256 });
      expect(first.addedKeys).toEqual(['costEstimateStartPolicy', 'storyCostEnvelopePolicy']);
      const firstInput = { publicationId: randomUUID(), sourceRef: 'publish kit v3 fixture', snapshot: first, approval: approvalOf(first) };
      const v5 = await publishPreviewRegisterV3(pool, firstInput);
      expect(v5).toMatchObject({ registerVersion: '5', baseRegisterVersion: '4', rowCount: v4.rows.length + 2, snapshotSha256: first.snapshotSha256 });
      expect(await publishPreviewRegisterV3(pool, firstInput)).toEqual(v5);
      await verifyHostedBootReadiness(pool, parseRegisterVersionText('5'), TARGETS);
      expect((await readBillingPolicy(pool, 5))?.enabled).toBe(false);
      const envelope = await readCostEnvelopePolicy(pool, 5);
      expect([envelope.perRunCeilingMicros, envelope.dailyCeilingMicros]).toEqual([3_300_000, 11_000_000]);
      expect(costEnvelopeBand(envelope)).not.toBeNull();
      expect((await readAdmissionPolicy(pool, 5)).askRoomReads).toEqual({ key: 'owner', limit: 60, windowMs: 60_000, capacity: 65_536 });
      expect((await readStoryPolicyFromRegister(pool, 5))?.perStoryCeilingMicros).toBe(50_000);
      // Fresh-site estimate (owner rulings 2026-10-22): the API's cost-estimate-start-policy stage reads the sealed figures.
      expect((await readCostEstimateStartPolicy(pool, 5))?.minSamples).toBe(5);

      // 2. Billing on, over the provider-only version: the billing row alone changes.
      const current = await readSealedSnapshot(pool, '5');
      const second = composePreviewSnapshotV3({ sourceRows: await buildPreviewSourceRowsV3(bootstrap, observation, ON), baseRows: current.rows, baseRegisterVersion: '5', baseSnapshotSha256: current.snapshotSha256 });
      expect(second.changedKeys).toEqual(['billingPolicy']);
      const v6 = await publishPreviewRegisterV3(pool, { publicationId: randomUUID(), sourceRef: 'publish kit v3 fixture', snapshot: second, approval: approvalOf(second) });
      expect(v6).toMatchObject({ registerVersion: '6', baseRegisterVersion: '5' });
      await verifyHostedBootReadiness(pool, parseRegisterVersionText('6'), TARGETS);
      const billing = await readBillingPolicy(pool, 6);
      expect(billing?.enabled).toBe(true);
      expect(billing?.withdrawalCountries).toContain('US');

      // 3. A plan made on v5 is stale once v6 exists; sealed versions were never edited.
      await expect(publishPreviewRegisterV3(pool, { publicationId: randomUUID(), sourceRef: 'publish kit v3 fixture', snapshot: second, approval: approvalOf(second) })).rejects.toThrow('PREVIEW_REGISTER_BASE_NOT_CURRENT');
      expect(await readSealedSnapshot(pool, '4')).toEqual(v4);
      expect(await readSealedSnapshot(pool, '5')).toEqual(current);
    } finally { await db.stop(); }
  }, 180000);

  it('team funding: the database\'s funding reader takes the kit\'s exact rows, as the same policy the API file\'s eight lines make', async () => {
    const operator = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
    const environment = await import('../../deploy/' + 'preview-auth-dev/v1/environment.mjs');
    /** Made-up limits: a grant of at most 7, at most 2 a day and 5 a week (dollars), for at most 7 days. */
    const FUNDING = { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 };
    const STAFF = {
      STAFF_ACCESS_POLICY_VERSION: '2', PUBLIC_APP_URL: 'https://admin.example.test', STAFF_WEBAUTHN_ORIGIN: 'https://admin.example.test', STAFF_WEBAUTHN_RP_ID: 'admin.example.test',
      STAFF_INDEPENDENT_ALERT_CONFIG_PATH: '/private/fixture/alert.json', STAFF_ALERT_OPERATOR_MODULE_PATH: '/private/fixture/operator.mjs', STAFF_ALERT_OPERATOR_MODULE_SHA256: 'a'.repeat(64)
    };
    const canonical = (value: unknown) => parseCanonicalRegisterJson(Buffer.from(JSON.stringify(value)));
    const db = await startTestDatabase();
    try {
      await migrate(db.pool);
      const pool = db.pool;
      const bootstrap = await loadBootstrapRegister();
      const owned = [STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW].map(row => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst), sourceRef: row.sourceRef }));
      // The live shape before team funding (synthetic fixture setup only): kit v2's local rows and the two code-owned staff
      // rows; like every live version from 20 to 50, with the engine row in force and its length row (engine-row-required).
      await createPostgresRegisterPublicationPort(pool).importHistorical({ registerVersion: parseRegisterVersionText('4'), rows: [...await buildPreviewSourceRowsV2(bootstrap, observation, undefined, 'on', null, null, null,
        lengthGuidancePolicyStartValues(), engineVersionPolicyStartValues()), ...owned] });
      const v4 = await readSealedSnapshot(pool, '4');
      const allowances = new PostgresInternalAllowanceRepository(pool);

      // 1. Billing and team funding on, in one version the kit composes and publishes.
      const on = composePreviewSnapshotV3({ sourceRows: await buildPreviewSourceRowsV3(bootstrap, observation, { ...ON, teamFunding: FUNDING }), baseRows: v4.rows, baseRegisterVersion: '4', baseSnapshotSha256: v4.snapshotSha256 });
      expect(on.changedKeys).toEqual(expect.arrayContaining(['internalAllowancePolicy', 'productRolePolicy', 'staffAccessPolicy']));
      expect(await publishPreviewRegisterV3(pool, { publicationId: randomUUID(), sourceRef: 'publish kit v3 fixture', snapshot: on, approval: approvalOf(on) })).toMatchObject({ registerVersion: '5' });
      // Nothing is selected yet: funding stays off until the selection names the version.
      expect(await allowances.readPolicy()).toBeNull();
      // The selection, written as the funding fixture writes it (tests/support/internalFundingFixture.ts).
      await pool.query('INSERT INTO staff.funding_policy_selection(singleton,register_version) VALUES(true,5) ON CONFLICT(singleton) DO UPDATE SET register_version=5');
      const selected = await allowances.readPolicy();
      expect(selected).toMatchObject({ registerVersion: 5, policy: { enabled: true, maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 } });
      expect(await allowances.readPolicyAt(5)).toEqual(selected);

      // 2. The API file's eight lines, read by the API's own parser, make the very policy a new grant is checked against.
      const file = environment.parseEnvironmentText(`${operator.teamFundingEnvironmentLines(FUNDING).join('\n')}\n`);
      const settings = parseStaffAccessEnvironment({ ...STAFF, ...file });
      if (settings.policyVersion !== 2 || settings.internalAllowancePolicy === undefined) throw new Error('team funding expected in the parsed settings');
      expect(canonical(selected!.policy)).toBe(canonical(settings.internalAllowancePolicy));

      // 3. The API's start-up reads of the role and staff rows, with team funding in its settings, take the version.
      expect(await readProductRolePolicyAsConfigured(pool, 5, true)).toMatchObject({ policyVersion: 2, fundingPolicyVersion: 1 });
      expect(await readStaffAccessPolicy(pool, 5, 1)).toMatchObject({ policyVersion: 2, fundingPolicyVersion: 1 });
      // Without team funding in its settings the API refuses this version, as it should.
      await expect(readProductRolePolicyAsConfigured(pool, 5, false)).rejects.toMatchObject({ code: 'PRODUCT_ROLE_POLICY_INVALID' });

      // 4. A plan without teamFunding over it switches funding off: no funding publication at the new version.
      const current = await readSealedSnapshot(pool, '5');
      const off = composePreviewSnapshotV3({ sourceRows: await buildPreviewSourceRowsV3(bootstrap, observation, ON), baseRows: current.rows, baseRegisterVersion: '5', baseSnapshotSha256: current.snapshotSha256 });
      expect(off.changedKeys).toEqual(['internalAllowancePolicy', 'productRolePolicy', 'staffAccessPolicy']);
      expect(await publishPreviewRegisterV3(pool, { publicationId: randomUUID(), sourceRef: 'publish kit v3 fixture', snapshot: off, approval: approvalOf(off) })).toMatchObject({ registerVersion: '6' });
      expect(await allowances.readPolicyAt(6)).toBeNull();
      expect(await readProductRolePolicyAsConfigured(pool, 6, false)).toMatchObject({ policyVersion: 1 });
      expect(await readStaffAccessPolicy(pool, 6)).not.toHaveProperty('fundingPolicyVersion');
    } finally { await db.stop(); }
  }, 180000);
});
