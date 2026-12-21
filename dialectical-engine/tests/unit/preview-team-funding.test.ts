// Team funding on the hosted preview: the owner's optional `hostedBilling.teamFunding` input, checked alike by the
// register kit, the native operator and the site-inputs tool, composed into the three funded rows of one settings
// version (or back to the unfunded ones), and the eight API file lines that make the same policy. Every amount below is
// made up and small; none is a real limit.
import { describe, expect, it } from 'vitest';
import {
  loadBootstrapRegister, canonicalRegisterJson, parseCanonicalRegisterJson, computeRegisterSnapshotSha256,
  engineVersionPolicyRow, engineVersionPolicyStartValues, lengthGuidancePolicyRow, lengthGuidancePolicyStartValues,
  PRODUCT_ROLE_POLICY_REGISTER_ROW, productRolePolicyFromRegisterRows, versionedProductRolePolicyFromRegisterRows, composeStaffPolicyRegisterPublicationRows
} from '@debateai/register';
import {
  STAFF_ACCESS_POLICY_REGISTER_ROW, INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW, PREVIEW_TEAM_FUNDING_SOURCE_REF,
  teamFundingRegisterPublicationRows, staffAccessPolicyFromValue, internalAllowancePolicyFromValue
} from '../../packages/register/src/staff-access-policy.js';
import { parseStaffAccessEnvironment } from '../../packages/register/src/runtime-environment.js';
import { buildPreviewSourceRowsV2 } from '../../deploy/preview-auth-dev/v1/publish-register-v2.js';
import {
  buildPreviewSourceRowsV3, composePreviewSnapshotV3, previewHostedBillingChoice, previewTeamFundingPolicy, assertPreviewTeamFundingRows
} from '../../deploy/preview-auth-dev/v1/publish-register-v3.js';
import { TEST_OWNER_LIMIT_ROWS } from '../support/hostedRegisterRows.js';

const operator = await import('../../deploy/' + 'preview-auth-dev/v1/native-operator.mjs');
const environment = await import('../../deploy/' + 'preview-auth-dev/v1/environment.mjs');
const site = await import('../../deploy/' + 'preview-release/v1/site-inputs.mjs');

type Row = { rowKey: string; valueJsonText: string; sourceRef: string };
const runtime = { nodeVersion: 'v26.8.2', pnpmVersion: '11.20.0', sourceRevision: 'a'.repeat(40), sourceTree: 'b'.repeat(40), operatorSha256: 'c'.repeat(64), observedAt: '2026-10-13T12:00:00.000Z' };
const ON = { billing: 'on', perRunCeilingMicros: 3_300_000, dailyCeilingMicros: 11_000_000, askRoomReads: { limit: 60, windowMs: 60_000, capacity: 65_536 }, ...TEST_OWNER_LIMIT_ROWS } as const;
const OFF = { ...ON, billing: 'off' } as const;
/** Made-up team funding limits: a grant of at most 7, at most 2 a day and 5 a week (dollars), for at most 7 days. */
const FUNDING = { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000, maximumLifetimeMs: 604_800_000 } as const;
const FUNDED = { ...ON, teamFunding: FUNDING } as const;
const THREE = ['internalAllowancePolicy', 'productRolePolicy', 'staffAccessPolicy'];
const canonical = (value: unknown) => parseCanonicalRegisterJson(Buffer.from(JSON.stringify(value))) as string;
const sorted = (rows: readonly Row[]) => [...rows].sort((a, b) => a.rowKey.localeCompare(b.rowKey, 'en'));
const rowOf = (rows: readonly Row[], key: string) => rows.find(row => row.rowKey === key)!;
const asRow = (row: { rowKey: string; valueAst: unknown; sourceRef: string }): Row => ({ rowKey: row.rowKey, valueJsonText: canonicalRegisterJson(row.valueAst as any), sourceRef: row.sourceRef });
const refusal = (run: () => unknown) => { try { run(); } catch (error: any) { return `${error?.code ?? ''} ${error?.message ?? ''}`; } return 'no refusal'; };
const compose = (source: readonly Row[], base: readonly Row[], version: string) => composePreviewSnapshotV3({ sourceRows: source as any, baseRows: base as any, baseRegisterVersion: version, baseSnapshotSha256: computeRegisterSnapshotSha256(base as any) });
const fundedRows = (limits: typeof FUNDING = FUNDING) => teamFundingRegisterPublicationRows(previewTeamFundingPolicy(limits)) as readonly Row[];

/**
 * The engine row in force and the length row it needs (the code's start values), as every live version from 20 to 50
 * carries them: the kits refuse to compose a version without the engine row in force (engine-row-required).
 */
const engineRows = (): Row[] => [engineVersionPolicyRow(engineVersionPolicyStartValues(), 'live versions 20 to 50: the engine row in force (test fixture)'),
  lengthGuidancePolicyRow(lengthGuidancePolicyStartValues(), 'live versions 20 to 50: the length row (test fixture)')].map(row => ({ rowKey: row.rowKey, valueJsonText: row.valueJsonText, sourceRef: row.sourceRef }));

/**
 * The live hosted shape before team funding: kit v2's local rows plus the two code-owned staff rows and the engine and
 * length rows (v12), then a billing-on version over it (v13).
 */
async function fixture() {
  const bootstrap = await loadBootstrapRegister();
  const v12 = sorted([...await buildPreviewSourceRowsV2(bootstrap, runtime), asRow(STAFF_ACCESS_POLICY_REGISTER_ROW), asRow(INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW), ...engineRows()] as Row[]);
  const v13 = [...compose([...await buildPreviewSourceRowsV3(bootstrap, runtime, ON)] as Row[], v12, '12').rows] as Row[];
  const source = async (choice: unknown) => [...await buildPreviewSourceRowsV3(bootstrap, runtime, choice)] as Row[];
  return { bootstrap, v12, v13, source };
}

describe('team funding: the register builds the three rows once', () => {
  it('the staff publication composer and the kit share one builder, byte for byte', () => {
    const policy = previewTeamFundingPolicy(FUNDING);
    const composed = composeStaffPolicyRegisterPublicationRows([asRow(PRODUCT_ROLE_POLICY_REGISTER_ROW)] as any, { policyVersion: 2, internalAllowance: policy });
    expect(composed).toEqual(fundedRows());
    expect(fundedRows().map(row => row.rowKey)).toEqual(['productRolePolicy', 'staffAccessPolicy', 'internalAllowancePolicy']);
    // The role and staff rows keep the register's own source references; the allowance row carries the kit's fixed one.
    expect(fundedRows()[1]!.sourceRef).toBe(STAFF_ACCESS_POLICY_REGISTER_ROW.sourceRef);
    expect(fundedRows()[2]!.sourceRef).toBe(PREVIEW_TEAM_FUNDING_SOURCE_REF);
    expect(JSON.parse(fundedRows()[2]!.valueJsonText)).toEqual({ enabled: true, funding_policy_version: 1, currency: 'USD', maximum_grant_micros: 7_000_000,
      maximum_day_micros: 2_000_000, maximum_week_micros: 5_000_000, maximum_lifetime_ms: 604_800_000, finish_allowance_bp: 10_000 });
  });
});

describe('team funding: the owner\'s input, checked alike everywhere', () => {
  const plan = { schema: 'preview-auth-dev-native-plan-v1', operation: 'plan', sourceRoot: '/opt/debateai-v3-preview/releases/auth-dev-candidate-x-api', sourceRevision: 'a'.repeat(40),
    sourceTree: 'b'.repeat(40), sourceManifest: { path: '/x.json', sha256: 'c'.repeat(64) }, operatorManifestSha256: 'd'.repeat(64), selectedBaseRegisterVersion: '13',
    selectedBaseSnapshotSha256: 'e'.repeat(64), publicationId: '11111111-1111-4111-8111-111111111111', approval: null };
  const GOOD: [string, unknown][] = [
    ['the made-up limits', FUNDING],
    ['day, week and grant all equal, the longest lifetime', { maximumGrantMicros: 1, maximumDayMicros: 1, maximumWeekMicros: 1, maximumLifetimeMs: 2_678_400_000 }],
    ['keys typed in another order', { maximumLifetimeMs: 86_400_000, maximumWeekMicros: 5_000_000, maximumDayMicros: 2_000_000, maximumGrantMicros: 7_000_000 }]
  ];
  const BAD: [string, unknown][] = [
    ['a missing limit', { maximumGrantMicros: 7_000_000, maximumDayMicros: 2_000_000, maximumWeekMicros: 5_000_000 }],
    ['an extra member', { ...FUNDING, finishAllowanceBp: 10_000 }],
    ['the register\'s spelling', { maximum_grant_micros: 7_000_000, maximum_day_micros: 2_000_000, maximum_week_micros: 5_000_000, maximum_lifetime_ms: 604_800_000 }],
    ['a day above the week', { ...FUNDING, maximumDayMicros: 5_000_001 }],
    ['a week above the grant', { ...FUNDING, maximumWeekMicros: 7_000_001 }],
    ['a zero grant', { ...FUNDING, maximumGrantMicros: 0, maximumWeekMicros: 0, maximumDayMicros: 0 }],
    ['a fractional limit', { ...FUNDING, maximumDayMicros: 1_999_999.5 }],
    ['a limit typed as text', { ...FUNDING, maximumGrantMicros: '7000000' }],
    ['a limit past the safe integers', { ...FUNDING, maximumGrantMicros: Number.MAX_SAFE_INTEGER + 1 }],
    ['a lifetime over 31 days', { ...FUNDING, maximumLifetimeMs: 2_678_400_001 }],
    ['a negative lifetime', { ...FUNDING, maximumLifetimeMs: -1 }],
    ['null', null],
    ['an array', [FUNDING]]
  ];

  it('the kit, the native operator\'s plan check and the env lines accept the same limits, and keep them in one key order', () => {
    for (const [name, limits] of GOOD) {
      const choice = { ...ON, teamFunding: limits };
      const kit = previewHostedBillingChoice(choice);
      expect(kit.teamFunding, name).toEqual(limits);
      expect(Object.keys(kit.teamFunding!), name).toEqual(['maximumGrantMicros', 'maximumDayMicros', 'maximumWeekMicros', 'maximumLifetimeMs']);
      expect(operator.validateHostedBillingChoice(choice), name).toEqual(kit);
      expect(Object.keys(operator.validateHostedBillingChoice(choice)), name).toEqual([...Object.keys(ON), 'teamFunding']);
      for (const operation of ['plan', 'publish', 'verify', 'apply-and-plan']) expect(operator.validateNativePlan({ ...plan, operation, hostedBilling: choice }), name).toBeTruthy();
      expect(operator.teamFundingEnvironmentLines(limits), name).toHaveLength(8);
      expect(site.compareSiteInputs(choice, choice).lines, name).toContain('SAME teamFunding');
    }
  });

  it.each(BAD)('the kit, the native operator and the env lines all refuse %s', (_name, limits) => {
    const choice = { ...ON, teamFunding: limits };
    expect(refusal(() => previewHostedBillingChoice(choice))).toMatch(/PREVIEW_REGISTER_SNAPSHOT_REFUSED: hosted-billing-team-funding$|INTERNAL_ALLOWANCE_POLICY_INVALID/);
    expect(() => operator.validateHostedBillingChoice(choice)).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
    expect(() => operator.validateNativePlan({ ...plan, hostedBilling: choice })).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
    expect(() => operator.teamFundingEnvironmentLines(limits)).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
  });

  it('a typing slip in a limit stops at the register\'s own parser, before the review', () => {
    expect(refusal(() => previewHostedBillingChoice({ ...ON, teamFunding: { ...FUNDING, maximumDayMicros: 5_000_001 } }))).toContain('INTERNAL_ALLOWANCE_POLICY_INVALID');
    expect(refusal(() => previewHostedBillingChoice({ ...ON, teamFunding: { ...FUNDING, extra: 1 } }))).toContain('PREVIEW_REGISTER_SNAPSHOT_REFUSED: hosted-billing-team-funding');
  });

  it('team funding with billing off refuses in the kit and in the native operator', async () => {
    const f = await fixture();
    const choice = { ...OFF, teamFunding: FUNDING };
    expect(() => previewHostedBillingChoice(choice)).toThrow('PREVIEW_REGISTER_SNAPSHOT_REFUSED: hosted-billing-team-funding-needs-billing');
    await expect(f.source(choice)).rejects.toThrow('PREVIEW_REGISTER_SNAPSHOT_REFUSED: hosted-billing-team-funding-needs-billing');
    expect(() => operator.validateHostedBillingChoice(choice)).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
    expect(() => operator.validateNativePlan({ ...plan, hostedBilling: choice })).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
  });

  it('every check still takes the six inputs alone, and nothing but teamFunding as a seventh', () => {
    expect(previewHostedBillingChoice(ON)).not.toHaveProperty('teamFunding');
    expect(operator.validateHostedBillingChoice(ON)).not.toHaveProperty('teamFunding');
    for (const extra of [{ teamfunding: FUNDING }, { teamFunding: FUNDING, extra: true }, { internalAllowance: FUNDING }]) {
      const choice = { ...ON, ...extra };
      expect(() => previewHostedBillingChoice(choice), JSON.stringify(Object.keys(extra))).toThrow('PREVIEW_REGISTER_SNAPSHOT_REFUSED: hosted-billing-choice');
      expect(() => operator.validateHostedBillingChoice(choice), JSON.stringify(Object.keys(extra))).toThrow('PREVIEW_NATIVE_PLAN_REFUSED');
      expect(refusal(() => site.compareSiteInputs(ON, choice)), JSON.stringify(Object.keys(extra))).toContain('SITE_INPUTS_REFUSED');
    }
    // The site-inputs tool reads the shape only (the values are the native operator's to check): a teamFunding that is
    // no object refuses there too.
    expect(refusal(() => site.compareSiteInputs(ON, { ...ON, teamFunding: 7 }))).toContain('SITE_INPUTS_REFUSED');
    expect(site.compareSiteInputs(ON, ON).lines).not.toContain('SAME teamFunding');
  });
});

describe('team funding: the site-inputs tool names it like any other input', () => {
  it('switched on, switched off, or the limits that moved; never an amount', () => {
    expect(site.compareSiteInputs(ON, FUNDED)).toMatchObject({ differing: ['teamFunding'] });
    expect(site.compareSiteInputs(ON, FUNDED).lines).toContain('DIFFERENT teamFunding: switched on');
    expect(site.compareSiteInputs(FUNDED, ON).lines).toContain('DIFFERENT teamFunding: switched off');
    const raised = site.compareSiteInputs(FUNDED, { ...ON, teamFunding: { ...FUNDING, maximumDayMicros: 3_000_000 } });
    expect(raised.lines).toContain('DIFFERENT teamFunding: maximumDayMicros higher');
    for (const line of raised.lines) expect(line).not.toMatch(/\d{3,}/);
  });

  it('takes teamFunding from the file only when named, and drops it when named and the file has none', () => {
    expect(() => site.composeSiteInputs(ON, FUNDED)).toThrow(expect.objectContaining({ code: 'SITE_CHANGE_NOT_NAMED', fields: ['teamFunding'] }));
    const on = site.composeSiteInputs(ON, FUNDED, { change: 'teamFunding' });
    expect(on.hostedBilling).toEqual(FUNDED);
    expect(Object.keys(on.hostedBilling)).toEqual([...Object.keys(ON), 'teamFunding']);
    expect(operator.validateHostedBillingChoice(on.hostedBilling)).toEqual(on.hostedBilling);
    const off = site.composeSiteInputs(FUNDED, ON, { change: 'teamFunding' });
    expect(off.hostedBilling).toEqual(ON);
    expect(Object.keys(off.hostedBilling)).toEqual(Object.keys(ON));
    // Kept when not named and the same on both sides; the live version's when only another input is named.
    expect(site.composeSiteInputs(FUNDED, FUNDED).hostedBilling).toEqual(FUNDED);
    expect(site.composeSiteInputs(FUNDED, { ...FUNDED, perRunCeilingMicros: 2_200_000 }, { change: 'perRunCeilingMicros' }).hostedBilling)
      .toEqual({ ...FUNDED, perRunCeilingMicros: 2_200_000 });
  });
});

describe('team funding: kit v3 composes the three rows', () => {
  it('a plan with teamFunding builds the register\'s three funded rows in its source and nothing else differs', async () => {
    const f = await fixture();
    const plain = await f.source(ON), funded = await f.source(FUNDED);
    expect(funded).toHaveLength(plain.length + 2);
    for (const row of fundedRows()) expect(rowOf(funded, row.rowKey)).toEqual(row);
    expect(funded.filter(row => !THREE.includes(row.rowKey))).toEqual(plain.filter(row => !THREE.includes(row.rowKey)));
    // A plan without the input builds today's source: no staff rows, the first role row.
    expect(plain.map(row => row.rowKey)).not.toContain('staffAccessPolicy');
    expect(rowOf(plain, 'productRolePolicy')).toEqual(asRow(PRODUCT_ROLE_POLICY_REGISTER_ROW));
  });

  it('switches team funding on over an unfunded hosted version: the three rows change, each shown as the owner\'s team funding input', async () => {
    const f = await fixture();
    const on = compose(await f.source(FUNDED), f.v13, '13');
    expect(on.addedKeys).toEqual([]);
    expect(on.changedKeys).toEqual(THREE);
    for (const entry of on.delta) expect(entry).toMatchObject({ change: 'changed', reason: 'owner-team-funding-input', oldValueJsonText: rowOf(f.v13, entry.rowKey).valueJsonText });
    for (const row of fundedRows()) expect(rowOf(on.rows as readonly Row[], row.rowKey)).toEqual(row);
    // The API's start-up reads, with team funding in its settings, accept the version.
    const role = rowOf(on.rows as readonly Row[], 'productRolePolicy'), staff = rowOf(on.rows as readonly Row[], 'staffAccessPolicy');
    expect(versionedProductRolePolicyFromRegisterRows([{ rowKey: 'productRolePolicy', value: JSON.parse(role.valueJsonText), sourceRef: role.sourceRef }], 2, { fundingPolicyVersion: 1 })).toMatchObject({ policyVersion: 2, fundingPolicyVersion: 1 });
    expect(staffAccessPolicyFromValue(JSON.parse(staff.valueJsonText), staff.sourceRef).fundingPolicyVersion).toBe(1);
    // From the local shape too: the owner's billing rows and the three funding rows each with their own reason.
    const first = compose(await f.source(FUNDED), f.v12, '12');
    for (const key of THREE) expect(first.delta.find(entry => entry.rowKey === key)!.reason).toBe('owner-team-funding-input');
    expect(first.delta.find(entry => entry.rowKey === 'billingPolicy')!.reason).toBe('owner-hosted-billing-input');
  });

  it('the same input over the funded version changes nothing among the three; another limit changes the allowance row alone', async () => {
    const f = await fixture();
    const v14 = [...compose(await f.source(FUNDED), f.v13, '13').rows] as Row[];
    const again = compose(await f.source(FUNDED), v14, '14');
    expect(again.delta).toEqual([]);
    expect(again.snapshotSha256).toBe(computeRegisterSnapshotSha256(v14 as any));
    const other = compose(await f.source({ ...ON, teamFunding: { ...FUNDING, maximumWeekMicros: 6_000_000 } }), v14, '14');
    expect(other.changedKeys).toEqual(['internalAllowancePolicy']);
    expect(other.delta[0]!.reason).toBe('owner-team-funding-input');
  });

  it('a plan without teamFunding over a funded version switches funding off: the code\'s unfunded rows and the first role row, each in the delta', async () => {
    const f = await fixture();
    const v14 = [...compose(await f.source(FUNDED), f.v13, '13').rows] as Row[];
    const off = compose(await f.source(ON), v14, '14');
    expect(off.changedKeys).toEqual(THREE);
    for (const entry of off.delta) expect(entry.reason).toBe('owner-team-funding-input');
    expect(rowOf(off.rows as readonly Row[], 'staffAccessPolicy')).toEqual(asRow(STAFF_ACCESS_POLICY_REGISTER_ROW));
    expect(rowOf(off.rows as readonly Row[], 'internalAllowancePolicy')).toEqual(asRow(INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW));
    expect(rowOf(off.rows as readonly Row[], 'productRolePolicy')).toEqual(asRow(PRODUCT_ROLE_POLICY_REGISTER_ROW));
    // Exactly the version before funding went on.
    expect(off.snapshotSha256).toBe(computeRegisterSnapshotSha256(f.v13 as any));
  });

  it('without teamFunding on either side, the composition is today\'s: the base\'s staff rows carried, outside the delta', async () => {
    const f = await fixture();
    const same = compose(await f.source(ON), f.v13, '13');
    expect(same.delta).toEqual([]);
    expect(same.rows).toEqual(f.v13);
    // A base whose staff rows are not the code's (an older source reference) keeps them, unchanged, as before.
    const older = f.v13.map(row => row.rowKey === 'staffAccessPolicy' ? { ...row, sourceRef: 'an older source reference' } : row);
    const kept = compose(await f.source(ON), older, '13');
    expect(kept.delta).toEqual([]);
    expect(rowOf(kept.rows as readonly Row[], 'staffAccessPolicy').sourceRef).toBe('an older source reference');
  });

  const swap = (rows: readonly Row[], replacement: Row) => rows.map(row => row.rowKey === replacement.rowKey ? replacement : row);
  it.each([
    ['only the staff row', (rows: Row[]) => rows.filter(row => row.rowKey !== 'internalAllowancePolicy')],
    ['only the allowance row', (rows: Row[]) => rows.filter(row => row.rowKey !== 'staffAccessPolicy')],
    ['the allowance row under another source reference', (rows: Row[]) => swap(rows, { ...rowOf(rows, 'internalAllowancePolicy'), sourceRef: 'test:another-source' })],
    ['the unfunded staff row beside the funded allowance', (rows: Row[]) => swap(rows, asRow(STAFF_ACCESS_POLICY_REGISTER_ROW))],
    ['the first role row beside the funded staff rows', (rows: Row[]) => swap(rows, asRow(PRODUCT_ROLE_POLICY_REGISTER_ROW))],
    ['a switched-off allowance row', (rows: Row[]) => swap(rows, { ...asRow(INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW), sourceRef: PREVIEW_TEAM_FUNDING_SOURCE_REF })]
  ])('refuses a source with %s', async (_name, tamper) => {
    const f = await fixture();
    const source = tamper(await f.source(FUNDED));
    expect(refusal(() => compose(source, f.v13, '13'))).toContain('PREVIEW_REGISTER_SNAPSHOT_REFUSED: base-owned-row-in-source');
  });

  it('refuses composed rows that mix funded and unfunded, as the API\'s start-up would, by name', async () => {
    const f = await fixture();
    const funded = [...compose(await f.source(FUNDED), f.v13, '13').rows] as Row[];
    expect(() => assertPreviewTeamFundingRows(funded as any)).not.toThrow();
    expect(() => assertPreviewTeamFundingRows(f.v13 as any)).not.toThrow();
    const mixes: [string, Row[]][] = [
      ['the first role row', swap(funded, asRow(PRODUCT_ROLE_POLICY_REGISTER_ROW))],
      ['the unfunded staff row', swap(funded, asRow(STAFF_ACCESS_POLICY_REGISTER_ROW))],
      ['the allowance switched off', swap(funded, asRow(INTERNAL_ALLOWANCE_POLICY_REGISTER_ROW))],
      ['the funded role row alone', swap(f.v13, fundedRows()[0]!)],
      ['the funded staff row alone', swap(f.v13, fundedRows()[1]!)],
      ['the funded allowance row alone', swap(f.v13, fundedRows()[2]!)]
    ];
    for (const [name, rows] of mixes) expect(refusal(() => assertPreviewTeamFundingRows(rows as any)), name).toContain('PREVIEW_REGISTER_SNAPSHOT_REFUSED: team-funding-rows-mixed');
    const billingOff = funded.map(row => row.rowKey === 'billingPolicy' ? { ...row, valueJsonText: canonical({ ...JSON.parse(row.valueJsonText), enabled: false }) } : row);
    expect(refusal(() => assertPreviewTeamFundingRows(billingOff as any))).toContain('PREVIEW_REGISTER_SNAPSHOT_REFUSED: team-funding-needs-billing');
    // The unfunded reads stay the API's strict first-row read: a role row of the second, unfunded kind is no unfunded version.
    expect(refusal(() => productRolePolicyFromRegisterRows([{ rowKey: 'productRolePolicy', value: JSON.parse(fundedRows()[0]!.valueJsonText), sourceRef: 'x' }]))).toContain('PRODUCT_ROLE_POLICY_INVALID');
  });
});

describe('team funding: the eight API file lines', () => {
  /** A valid staff v2 environment (the API's own parser needs it before any funding line is read). */
  const STAFF = {
    STAFF_ACCESS_POLICY_VERSION: '2', PUBLIC_APP_URL: 'https://admin.example.test', STAFF_WEBAUTHN_ORIGIN: 'https://admin.example.test', STAFF_WEBAUTHN_RP_ID: 'admin.example.test',
    STAFF_INDEPENDENT_ALERT_CONFIG_PATH: '/private/fixture/alert.json', STAFF_ALERT_OPERATOR_MODULE_PATH: '/private/fixture/operator.mjs', STAFF_ALERT_OPERATOR_MODULE_SHA256: 'a'.repeat(64)
  };

  it('the native operator\'s copies of the register\'s constants are equal to them', () => {
    expect(operator.TEAM_FUNDING_SOURCE_REF).toBe(PREVIEW_TEAM_FUNDING_SOURCE_REF);
    const raw = { enabled: true, funding_policy_version: 1, currency: 'USD', maximum_grant_micros: 1, maximum_day_micros: 1, maximum_week_micros: 1, finish_allowance_bp: 10_000 };
    expect(internalAllowancePolicyFromValue({ ...raw, maximum_lifetime_ms: operator.TEAM_FUNDING_MAX_LIFETIME_MS }, 'x').enabled).toBe(true);
    expect(() => internalAllowancePolicyFromValue({ ...raw, maximum_lifetime_ms: operator.TEAM_FUNDING_MAX_LIFETIME_MS + 1 }, 'x')).toThrow();
  });

  it('prints the eight lines in one order, each one the API file reader takes', () => {
    const lines = operator.teamFundingEnvironmentLines(FUNDING);
    expect(lines).toEqual([
      'INTERNAL_ALLOWANCE_POLICY_VERSION=1',
      'INTERNAL_ALLOWANCE_CURRENCY=USD',
      'INTERNAL_ALLOWANCE_MAXIMUM_GRANT_MICROS=7000000',
      'INTERNAL_ALLOWANCE_MAXIMUM_DAY_MICROS=2000000',
      'INTERNAL_ALLOWANCE_MAXIMUM_WEEK_MICROS=5000000',
      'INTERNAL_ALLOWANCE_MAXIMUM_LIFETIME_MS=604800000',
      'INTERNAL_ALLOWANCE_FINISH_ALLOWANCE_BP=10000',
      `INTERNAL_ALLOWANCE_POLICY_SOURCE_REF=${PREVIEW_TEAM_FUNDING_SOURCE_REF}`
    ]);
    // The preview's API file reader (environment.mjs) reads them back unchanged.
    expect(environment.parseEnvironmentText(`${lines.join('\n')}\n`)).toEqual(Object.fromEntries(lines.map((line: string) => line.split(/=(.*)/s).slice(0, 2))));
  });

  it('read by the API\'s own parser beside a staff v2 environment, they make the policy the kit seals, source_ref included', async () => {
    const f = await fixture();
    const allowance = rowOf(compose(await f.source(FUNDED), f.v13, '13').rows as readonly Row[], 'internalAllowancePolicy');
    const sealed = internalAllowancePolicyFromValue(JSON.parse(allowance.valueJsonText), allowance.sourceRef);
    const file = environment.parseEnvironmentText(`${operator.teamFundingEnvironmentLines(FUNDING).join('\n')}\n`);
    const parsed = parseStaffAccessEnvironment({ ...STAFF, ...file });
    expect(parsed.policyVersion).toBe(2);
    if (parsed.policyVersion !== 2 || parsed.internalAllowancePolicy === undefined) throw new Error('team funding expected in the parsed settings');
    expect(canonical(parsed.internalAllowancePolicy)).toBe(canonical(sealed));
    expect(parsed.internalAllowancePolicy.sourceRef).toBe(PREVIEW_TEAM_FUNDING_SOURCE_REF);
    // Other limits in the file are another policy: a new grant would be refused.
    const other = parseStaffAccessEnvironment({ ...STAFF, ...environment.parseEnvironmentText(`${operator.teamFundingEnvironmentLines({ ...FUNDING, maximumDayMicros: 1_000_000 }).join('\n')}\n`) });
    expect(canonical((other as { internalAllowancePolicy: unknown }).internalAllowancePolicy)).not.toBe(canonical(sealed));
  });
});
