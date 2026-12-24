// The door of the one-company debate, on a real database: a signed-in person's ask through PostgresAskApplication.submit, with the
// start step on and an encrypted owner (tests/support/contentRunFixture.ts), the receipt minted by the register's own
// computeStructuralCeilingBasis as admission composes it (admission-settings.ts).
//  (a) one company reachable, no sign: 409 ASK_ONE_COMPANY_NOTICE_REQUIRED; nothing written, queued, held or charged (counted before
//      and after: runs, work items, waiting places, the pre-Start charges' links, money spent);
//  (b) the same ask with the sign: admitted; the stored receipt parses as the one valid one-company shape; the run read serves the
//      fact, the totals count its models;
//  (d) several companies with the sign: an ordinary receipt, no member;
//  (e) a dig both ways: a one-company dig of a several-company debate and a several-company dig of a one-company debate each carry
//      their own receipt's fact on their own run read;
//  (f) an unfinished one-company debate, read back by the estimate's own SQL, does not refuse the person's next ask.
// The runner running such a receipt to its answer is walked by one-company-run, one-company-web and one-company-final-steps, whose
// harness now mints the receipt with the same door call. Integration suites are skipped by the CI gate: run this file alone.
// Every question is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresAskApplication, buildApi, type Dispatcher, type RunCreationSettings } from "@debateai/api";
import { ONE_COMPANY_RECEIPT_MEMBER, parseCostEnvelopeBasis, receiptIsOneCompany } from "@debateai/budget";
import { PLAN_TIER_ROSTERS, type AskRequest, type Session } from "@debateai/contract";
import { PostgresStartPathsStore } from "@debateai/db";
import { PREVIEW_UNFINISHED_RUNS_SQL, assertPreviewBudgetAdmits, previewUnfinishedRunFrom, type PreviewBudgetGateSettings } from
  "../../apps/api/src/preview-budget-estimate.js";
import { postgresPurposeLines } from "../../apps/api/src/purpose-lines.js";
import { readCompaniesShown } from "../../apps/api/src/one-company-tree.js";
import { readRunTotals, readRunTotalsRows } from "@debateai/serve";
import {
  computeStructuralCeilingBasis, debateShapePolicyStartValues, debateShapeStartStepStartValues, engineVersionPolicyStartValues,
  lengthGuidancePolicyStartValues
} from "@debateai/register";
import type { PreviewGateRemaining } from "@debateai/providers";
import { startContentRunFixture, type ContentRunFixture } from "../support/contentRunFixture.js";
import { testReleaseKey } from "../support/releaseKey.js";
import { createTestAskAdmissionPoolFacades } from "../support/testDatabase.js";
import { TEST_APP_ORIGIN, testHttpIdentity, testSessionApplication, testSessionHeaders, type TestHttpIdentity } from "../support/httpSession.js";

const CEILING_TERMS = Object.freeze({ judgeMaxAttempts: 3, organMaxAttempts: 3, maxRecompose: 1, maxCooldownHoldsPerRun: 1,
  finalRetryAttempts: 1, branchingFactor: 2, compositionSegmentCap: 4, fixedOrgansPerComposition: 6, reviewerCallsPerNode: 1,
  synthesizerMaxRounds: 3, evaluatorMaxRounds: 3, maxDepth: 5 });
/** The free plan's roster off the preview (PLAN_TIER_ROSTERS.free): its two models, made by one company or by two. */
const [FIRST, SECOND] = PLAN_TIER_ROSTERS.free as readonly [string, string];
/** One company: both models of one maker. */
const ONE_COMPANY = Object.freeze([["provider:oca:1", "OneMaker", FIRST], ["provider:oca:2", "OneMaker", SECOND]] as const);
/** Several companies: each model its own maker. */
const SEVERAL = Object.freeze([["provider:oca:1", "OneMaker", FIRST], ["provider:oca:2", "OtherMaker", SECOND]] as const);
const DS = "deepseek-ai/DeepSeek-V4.1-Flash";
const DS17 = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const GLM = "zai-org/GLM-5.3-Flash";

let fixture: ContentRunFixture;
beforeAll(async () => { fixture = await startContentRunFixture("one-company-ask"); }, 600_000);
afterAll(async () => { await fixture?.stop(); });

const panelOf = (members: readonly (readonly [string, string, string])[]) => members.map(([provider_ref, maker, model_id]) => Object.freeze({
  provider_ref, maker, model_id, probe_evidence_ref: randomUUID(), probed_at: "2026-12-21T00:00:00.000Z" }));

/** A version with the start step on, as admission composes it: the register's own minting, the one-company flag passed on. */
function applicationWith(members: readonly (readonly [string, string, string])[], dispatched: string[] = []): PostgresAskApplication {
  const settings: RunCreationSettings = {
    strangerSampleRate: 0, registerVersion: 11, releaseKey: testReleaseKey(11), batteryVersion: "one-company-ask",
    settlementWatchHandle: "one-company-ask",
    resolveDiscoveredPanel: async () => panelOf(members),
    resolveEnvelopeBasis: async ({ depthParams, panelSize, backupSequencesProvisioned, shape, shapeV2, length, engine, web, oneCompany }) =>
      computeStructuralCeilingBasis({ ...CEILING_TERMS, panelSize, depth: Number(depthParams.depth), backupSequencesProvisioned,
        ...(shape === null ? {} : { shape }), ...(shapeV2 == null ? {} : { shapeV2 }), ...(length === null ? {} : { length }),
        engine, ...(web === null ? {} : { web }), ...(oneCompany === true ? { oneCompany } : {}) }),
    resolveRisk: (effectiveRiskTier, tierSource, tierProvenanceRef) => ({
      effectiveRiskTier, tierSource: tierSource as "ASKER" | "MACHINE_DEFAULT" | "DEPLOYMENT_POLICY", tierProvenanceRef }),
    debateShapePolicy: { ...debateShapePolicyStartValues(), startStep: debateShapeStartStepStartValues() },
    lengthGuidancePolicy: lengthGuidancePolicyStartValues(),
    engineVersionPolicy: engineVersionPolicyStartValues(),
    startPaths: new PostgresStartPathsStore(fixture.database.pool),
    purposeLines: postgresPurposeLines(fixture.database.pool)
  };
  const dispatcher: Dispatcher = { dispatch: async ({ runId }) => { dispatched.push(runId); } };
  return new PostgresAskApplication(fixture.database.pool, dispatcher, settings, undefined, fixture.database.pool,
    createTestAskAdmissionPoolFacades(fixture.database.pool));
}

const ask = (extra: Partial<AskRequest> = {}): AskRequest => ({
  question_line: `Should the village keep its lake fair ${randomUUID().replace(/[a-f-]/gu, "")}?`, risk_tier: "casual", tier_source: "ASKER",
  tier_provenance_ref: "asker-declaration:one-company-ask", composition_budget_tier: "low", plan_tier: "free",
  depth_params: { depth: 1, depthMode: "adaptive", scrutiny: "standard", answerLength: "standard" },
  decision_scope: "one-company door integration test", as_of: "2026-12-21T00:00:00.000Z", steering_presets: [], steering_annotations: [],
  ...extra
}) as AskRequest;

function owner() {
  const session = { asker_id: `owner:${fixture.ownerRef}`, session_id: fixture.authSessionId, caller_scope: "ASKER",
    ownership_provenance: "server_session", provisional_identity_model: false } as unknown as Session;
  const principal = { kind: "server" as const, userId: fixture.userId, ownerRef: fixture.ownerRef };
  const ownership = Object.freeze({ ownerRef: fixture.ownerRef, legacyAskerId: null });
  return { session, principal, ownership };
}

/** Everything a refused ask must leave as it was. */
async function footprint() {
  const one = async (sql: string) => (await fixture.database.pool.query<{ n: number }>(sql)).rows[0]!.n;
  return {
    runs: await one("SELECT count(*)::int AS n FROM core.run"),
    workItems: await one("SELECT count(*)::int AS n FROM core.work_item"),
    waiting: await one("SELECT count(*)::int AS n FROM core.run_waiting_v"),
    preStartLinked: await one("SELECT count(*)::int AS n FROM identity.pre_start_try WHERE run_id IS NOT NULL"),
    spend: await one("SELECT count(*)::int AS n FROM ledger.model_spend"),
    startSets: await one("SELECT count(*)::int AS n FROM core.start_path_set")
  };
}

const receiptOf = async (runId: string) => (await fixture.database.pool.query<{ basis: Readonly<Record<string, unknown>> }>(
  "SELECT envelope_basis AS basis FROM core.run WHERE run_id = $1", [runId])).rows[0]!.basis;

describe("the one-company door, on the database", () => {
  let oneCompanyRun = "";
  let severalRun = "";

  it("(a) one company reachable, no sign: 409's code, and nothing written, queued, held or charged", async () => {
    const before = await footprint();
    const { session, principal } = owner();
    const dispatched: string[] = [];
    await expect(applicationWith(ONE_COMPANY, dispatched).submit(ask(), session, principal))
      .rejects.toMatchObject({ name: "AskRefusal", code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    expect(await footprint()).toEqual(before);
    expect(dispatched).toEqual([]);
  });

  it("(a2) the roster names two companies and the other one's model is missing: 409's code without the sign, one company with it", async () => {
    const left = Object.freeze([["provider:oca:1", "OneMaker", FIRST]] as const);
    const { session, principal } = owner();
    const before = await footprint();
    await expect(applicationWith(left).submit(ask(), session, principal)).rejects.toMatchObject({ code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    expect(await footprint()).toEqual(before);
    const accepted = await applicationWith(left).submit(ask({ one_company_notice: true }), session, principal);
    expect(await receiptOf(accepted.run_ref)).toMatchObject({ panel_size: 1, [ONE_COMPANY_RECEIPT_MEMBER]: true, no_structure_repair: true });
    // No company at all: today's refusal, the sign or not.
    for (const extra of [{}, { one_company_notice: true as const }]) {
      await expect(applicationWith([]).submit(ask(extra), session, principal)).rejects.toMatchObject({ code: "ASK_PLAN_TIER_MODEL_UNAVAILABLE" });
    }
  });

  it("(b) the same ask with the sign: admitted on one company; the receipt is the one valid shape; the run read serves the fact", async () => {
    const { session, principal, ownership } = owner();
    const dispatched: string[] = [];
    const application = applicationWith(ONE_COMPANY, dispatched);
    const accepted = await application.submit(ask({ one_company_notice: true }), session, principal);
    oneCompanyRun = accepted.run_ref;
    expect(dispatched).toEqual([oneCompanyRun]);
    const basis = await receiptOf(oneCompanyRun);
    const parsed = parseCostEnvelopeBasis(basis);
    expect(receiptIsOneCompany(basis)).toBe(true);
    expect(parsed.shapeV2).toMatchObject({ graders: 0, closeCallExtraGraders: 0, plan: "free", pathsSource: "RUN_BUILT" });
    expect(basis).toMatchObject({ formula_version: "DR-185-shape-v2", panel_size: 2, call_sites: { panel: 0 }, no_structure_repair: true,
      [ONE_COMPANY_RECEIPT_MEMBER]: true });
    // The run read: the fact from the run's own receipt.
    expect(await application.readRun(oneCompanyRun, session, ownership)).toMatchObject({ run_ref: oneCompanyRun, one_company: true });
    // The totals: no call yet, so nothing counted; with two of its models' calls, two models of one company.
    expect(await readRunTotals(fixture.database.pool, oneCompanyRun)).not.toHaveProperty("models");
  });

  it("(d) several companies with the sign: an ordinary path receipt, no member, and the run read says nothing of one company", async () => {
    const { session, principal, ownership } = owner();
    const application = applicationWith(SEVERAL);
    const accepted = await application.submit(ask({ one_company_notice: true }), session, principal);
    severalRun = accepted.run_ref;
    const basis = await receiptOf(severalRun);
    expect(basis).toMatchObject({ formula_version: "DR-185-shape-v2" });
    expect(basis).not.toHaveProperty(ONE_COMPANY_RECEIPT_MEMBER);
    expect(basis).not.toHaveProperty("no_structure_repair");
    expect(parseCostEnvelopeBasis(basis).shapeV2!.graders).toBeGreaterThanOrEqual(1);
    expect(await application.readRun(severalRun, session, ownership)).not.toHaveProperty("one_company");
  });

  it("(e) a dig both ways: each dig carries its own receipt's fact, refused without the sign when it is one company", async () => {
    const { session, principal, ownership } = owner();
    const digOf = (parentRunId: string, extra: Partial<AskRequest> = {}) => ask({ parent: { parent_run_id: parentRunId, places: ["w"], mode: "quick", picks: [] },
      ...extra } as Partial<AskRequest>);
    // A one-company dig of the several-company debate: refused without the sign, admitted with it.
    await expect(applicationWith(ONE_COMPANY).submit(digOf(severalRun), session, principal))
      .rejects.toMatchObject({ code: "ASK_ONE_COMPANY_NOTICE_REQUIRED" });
    const oneCompanyDig = await applicationWith(ONE_COMPANY).submit(digOf(severalRun, { one_company_notice: true }), session, principal);
    expect(receiptIsOneCompany(await receiptOf(oneCompanyDig.run_ref))).toBe(true);
    expect(await applicationWith(ONE_COMPANY).readRun(oneCompanyDig.run_ref, session, ownership)).toMatchObject({ one_company: true });
    // A several-company dig of the one-company debate: no sign asked, no member.
    const severalDig = await applicationWith(SEVERAL).submit(digOf(oneCompanyRun), session, principal);
    expect(receiptIsOneCompany(await receiptOf(severalDig.run_ref))).toBe(false);
    expect(await applicationWith(SEVERAL).readRun(severalDig.run_ref, session, ownership)).not.toHaveProperty("one_company");
    // The parent's read is unchanged by its digs.
    expect(await applicationWith(SEVERAL).readRun(oneCompanyRun, session, ownership)).toMatchObject({ one_company: true });
  });

  it("(f) the unfinished one-company debate, read back by the estimate's own SQL, does not refuse the next several-company ask", async () => {
    const rows = (await fixture.database.pool.query(PREVIEW_UNFINISHED_RUNS_SQL, [true, 3600])).rows;
    const read = rows.map((row) => previewUnfinishedRunFrom(row as never)).filter((run) => receiptIsOneCompany(run.basis));
    expect(read.map((run) => run.basis)).toContainEqual(await receiptOf(oneCompanyRun));
    // Held as read, its panel taken as the preview's DeepSeek models (the stored panel here is this test's off-preview roster).
    const preview = (models: readonly string[]) => models.map((model_id, at) => Object.freeze({ provider_ref: `preview:oca-${String(at)}`, model_id }));
    const held = read.map((run) => Object.freeze({ ...run, panel: preview([DS, DS17]) }));
    const up: PreviewGateRemaining = Object.freeze({ state: "active", windowOpen: true, remainingNanoUsd: 10n ** 15n, remainingCalls: 10_000_000,
      maxConcurrentCalls: 0, largestReservationNanoUsd: 0n, enabledModels: [DS, DS17, GLM, "claude-haiku-5-5"] });
    const terms = Object.freeze({ roleModels: { answerWriter: GLM, answerChecker: DS17, storyteller: GLM, storyChecker: DS17 },
      roleProviderRefs: [], storyRounds: 2, callOutputTokens: { debate: 8192, storyteller: 32_768, storytellerRetry: 65_536, storyChecker: 8192 },
      maxCooldownHoldsPerRun: 1 });
    const gate: PreviewBudgetGateSettings = Object.freeze({ remaining: { deepinfra: async () => up, anthropic: async () => up }, ...terms,
      askProbeModelIds: [], readUnfinishedRuns: async () => held, termsForVersion: async () => terms });
    await expect(assertPreviewBudgetAdmits(gate, { basis: await receiptOf(severalRun), panel: preview([DS17, GLM]) })).resolves.toBeUndefined();
  });
});

// The owner's rule for later digs ("drop the notes"), on the owner's own reads: a first debate on one company is shown as one company
// until a dig of several companies in its tree (any depth) has served an answer; a dig's own read keeps its own receipt's fact. The tree
// (identity.investigation, as the asks route's join writes it) and a served answer (serve.answer, as the runner seals it) are seeded.
describe("later digs: the first debate's one-company fact drops once a several-company dig has served", () => {
  const who = () => owner();
  const asSuperuser = (sql: string, values: readonly unknown[]) => fixture.database.pool.query(sql, [...values]);
  const digOf = (parentRunId: string, extra: Partial<AskRequest> = {}) =>
    ask({ parent: { parent_run_id: parentRunId, places: ["w"], mode: "quick" }, ...extra } as Partial<AskRequest>);
  async function treeOf(root: string, digs: readonly (readonly [string, string])[]): Promise<void> {
    const investigation = randomUUID();
    await asSuperuser("INSERT INTO identity.investigation (investigation_id, owner_ref, root_run_id, state) VALUES ($1, $2, $3, 'open')",
      [investigation, fixture.ownerRef, root]);
    await asSuperuser("INSERT INTO identity.investigation_member (run_id, investigation_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, NULL, '{}', NULL)",
      [root, investigation, fixture.ownerRef]);
    for (const [run, parent] of digs) {
      await asSuperuser("INSERT INTO identity.investigation_member (run_id, investigation_id, owner_ref, parent_run_id, places, mode) VALUES ($1, $2, $3, $4, '{}', 'quick')",
        [run, investigation, fixture.ownerRef, parent]);
    }
  }
  /** An answer served for `runId`, sealed under its key, as the runner's own sealing writes one (the shape tests/integration/delete-takes-the-digs-0247 seeds). */
  async function served(runId: string): Promise<void> {
    const answerId = randomUUID(), workId = randomUUID(), bundleId = randomUUID();
    const cipher = await fixture.cipher.prepareRun(runId);
    try {
      await asSuperuser(`INSERT INTO core.work_item (work_item_id,run_id,battery_row_id,node_set,command_key,state,created_at_seq)
        VALUES ($1,$2,'seed','[]'::jsonb,$3,'READY',ledger.allocate_sequence())`, [workId, runId, randomUUID()]);
      const bundle = cipher.encrypt("serve.fact_bundle", bundleId, { facts: [], residual_objections: [] });
      await asSuperuser(`INSERT INTO serve.fact_bundle (fact_bundle_id,run_id,facts,residual_objections,content_hash,version,content_ciphertext,content_attestation)
        VALUES ($1,$2,'[]'::jsonb,'[]'::jsonb,'seed',1,$3::jsonb,$4)`,
        [bundleId, runId, JSON.stringify(bundle), cipher.attestEnvelope("serve.fact_bundle", bundleId, "content_ciphertext", bundle)]);
      const sealed = cipher.encrypt("serve.answer", `${answerId}:1`, { answer_form: {}, condition_marks: [] });
      await asSuperuser(`INSERT INTO serve.answer (answer_id,answer_version,run_id,work_item_id,terminal,serve_state,
        verdict_state,answer_form,condition_marks,fact_bundle_id,sealed_at_seq,content_ciphertext,content_attestation)
        VALUES ($1,1,$2,$3,'SERVED','COMPOSED','CONTESTED','{"ciphertext":true,"v":1}'::jsonb,'[]'::jsonb,$4,ledger.allocate_sequence(),$5::jsonb,$6)`,
        [answerId, runId, workId, bundleId, JSON.stringify(sealed), cipher.attestEnvelope("serve.answer", `${answerId}:1`, "content_ciphertext", sealed)]);
    } finally {
      cipher.close();
    }
  }
  const shown = async (runId: string) => (await applicationWith(SEVERAL).readRun(runId, who().session, who().ownership))?.one_company === true;
  const totalsSay = async (runId: string) => (await readRunTotalsRows(fixture.database.pool, runId)).oneCompany === true;

  it("a one-company dig served, a several-company dig running: still one company; once the several-company dig serves: not, and never again", async () => {
    const { session, principal } = who();
    const root = (await applicationWith(ONE_COMPANY).submit(ask({ one_company_notice: true }), session, principal)).run_ref;
    const sameCompany = (await applicationWith(ONE_COMPANY).submit(digOf(root, { one_company_notice: true }), session, principal)).run_ref;
    const otherCompanies = (await applicationWith(SEVERAL).submit(digOf(root), session, principal)).run_ref;
    expect(await shown(root)).toBe(true);
    await treeOf(root, [[sameCompany, root], [otherCompanies, root]]);
    await served(sameCompany);
    expect(await shown(root)).toBe(true);
    expect(await totalsSay(root)).toBe(true);
    // What another company's AIs checked is asked of the debate and of its one-company dig that served, never of the other one.
    const asked: unknown[] = [];
    const counted = { query: async (sql: string, values: unknown[]) => { if (sql.includes("STORY:CHECKER")) asked.push(values); return fixture.database.pool.query(sql, values); } };
    expect(await readCompaniesShown(counted as never, root)).toEqual({ one_company: true });
    expect(asked).toEqual([[root, [root, sameCompany]]]);
    await served(otherCompanies);
    expect([await readCompaniesShown(counted as never, root), asked.length]).toEqual([{}, 1]);
    expect(await shown(root)).toBe(false);
    expect(await totalsSay(root)).toBe(false);
    // Each dig's own read keeps its own receipt's fact.
    expect(await shown(sameCompany)).toBe(true);
    expect(await shown(otherCompanies)).toBe(false);
  });

  it("nested: a several-company dig served two levels down drops the first debate's fact; the one-company dig above it keeps its own", async () => {
    const { session, principal } = who();
    const root = (await applicationWith(ONE_COMPANY).submit(ask({ one_company_notice: true }), session, principal)).run_ref;
    const middle = (await applicationWith(ONE_COMPANY).submit(digOf(root, { one_company_notice: true }), session, principal)).run_ref;
    const deep = (await applicationWith(SEVERAL).submit(digOf(middle), session, principal)).run_ref;
    await treeOf(root, [[middle, root], [deep, middle]]);
    await served(middle);
    expect(await shown(root)).toBe(true);
    await served(deep);
    expect(await shown(root)).toBe(false);
    expect(await shown(middle)).toBe(true);
  });

  it("a several-company first debate is never shown as one company, whatever its digs", async () => {
    const { session, principal } = who();
    const root = (await applicationWith(SEVERAL).submit(ask(), session, principal)).run_ref;
    const sameCompany = (await applicationWith(ONE_COMPANY).submit(digOf(root, { one_company_notice: true }), session, principal)).run_ref;
    await treeOf(root, [[sameCompany, root]]);
    await served(sameCompany);
    expect(await shown(root)).toBe(false);
    expect(await shown(sameCompany)).toBe(true);
  });
});

// The 409 through the HTTP boundary (buildApi's POST /v1/asks), over the real PostgresAskApplication on the same database: the status and
// the body the page reads (apps/ui/lib/v4/oneCompany.ts: status 409 and the body's `error` field) and the mock API sends
// (tools/v4-mock-api/server.ts: `{ error, message }`, both the code).
describe("the 409 through the HTTP boundary", () => {
  function identityOfOwner(): TestHttpIdentity {
    const base = testHttpIdentity("one-company-ask");
    return Object.freeze({ ...base, authenticated: Object.freeze({ ...base.authenticated, userId: fixture.userId, ownerRef: fixture.ownerRef,
      session: Object.freeze({ ...base.authenticated.session, asker_id: `owner:${fixture.ownerRef}`, session_id: fixture.authSessionId }) }) });
  }
  const MOCK_BODY = { error: "ASK_ONE_COMPANY_NOTICE_REQUIRED", message: "ASK_ONE_COMPANY_NOTICE_REQUIRED" };

  // The accepted ask and the dig are walked by (b) and (e) through `submit` itself: through the route, each reads or writes the database
  // inside the request on this harness's superuser pool, which the master-key guard (tests/support/master-key-guard.ts) refuses there
  // (R21_SUPERUSER_POOL_IN_REQUEST). The first ask's refusal reads and writes nothing in the request, so the route is composed for it.
  it("a first ask, one company and no sign: 409, the mock API's very body, and nothing written", async () => {
    const identity = identityOfOwner();
    const api = buildApi({
      application: applicationWith(ONE_COMPANY),
      sessions: { ...testSessionApplication([identity]), readSensitiveDataConsent: async () => "given" as const },
      allowedOrigin: TEST_APP_ORIGIN,
      questionCheck: { check: async () => ({ outcome: "PASS" as const }) }
    } as never);
    try {
      const before = await footprint();
      const post = (payload: AskRequest) => api.inject({ method: "POST", url: "/v1/asks", headers: testSessionHeaders(identity, true), payload });
      const refused = await post(ask());
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json()).toEqual(MOCK_BODY);
      expect(await footprint()).toEqual(before);
    } finally {
      await api.close();
    }
  });
});
