// The later AI steps of a debate run on the AIs of one company stay within that company, keyed on the receipt of the run each step
// belongs to: "Write my report" (the investigation's report, on its root's receipt), a dig's rewrite of the path it was dug from and
// the main-answer update it climbs to (on the dig's own receipt). The runner's fixed writer and checker (Haiku, GLM) are unreachable
// here, as in the outage that leaves one company: the steps are written and checked by the company's own models, another model checking
// where there is one, with no backup checker; once another company can be reached again, its AI makes their checks.
// On real PostgreSQL, the REAL runner composed as main.ts composes it on the preview (the
// path rewrite and its climb switched on), the real closing over the real sources, scripted gates and vendors, one encrypted owner.
// The points of the debate and of its dig are checked here, some by the writer's own company and some by another one, all agreeing: no call
// of the report, of the rewrite or of the update is told a trust word, and none of the dig's own answer that it may sound sure.
// A debate of several companies keeps today's writer and checker (v2-paths-report, v2-paths-dig-run).
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every name and question is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PostgresDigPicksRepository, PostgresInvestigationReportRunnerRepository, PostgresInvestigationRepository, PostgresStartPathsStore,
  migrate, type Pool, type StoredPathViewpoint, type StoredStartPathSet } from "@debateai/db";
import { AnswerSchema } from "@debateai/contract";
import { mapPromptContractHash } from "@debateai/map";
import { readPromptFrame, type ProviderCallRequest } from "@debateai/providers";
import { ServeRepository } from "@debateai/serve";
import { readCompaniesShown, versionsCheckedElsewhere, withMainAnswerCompanies } from "../../apps/api/src/one-company-tree.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { closeInvestigation } from "../../apps/runner/src/investigation-close.js";
import { composeInvestigationClose } from "../../apps/runner/src/investigation-close-sources.js";
import { configuredStepRoles, finalStepSeatsOf } from "../../apps/runner/src/final-step-backups.js";
import { PATH_REWRITE_CHECKER_MODEL, PATH_REWRITE_WRITER_MODEL } from "../../apps/runner/src/path-rewrite-composition.js";
import { publicReportRoles } from "../../apps/runner/src/public-contribution.js";
import { scriptedShapeAnswers } from "../support/debate-shape-harness.js";
import { CLOSING_RESERVES, contractOf, fittingAnswer, fittingStory, fittingUpdate, satisfiedCheck, type Script } from "../support/investigation-close-world.js";
import { OTHER_COMPANY, pointChecks } from "../support/one-company-checks.js";
import { DEEPSEEK, GLM, HAIKU, MIMO, OWNER_CALL_CONCURRENCY, PANEL_REFS, QWEN, previewDebateHarness } from "../support/preview-debate-harness.js";
import { otherCompanyCheckersOf } from "../support/other-company-gates.js";
import { PATHS_SETTINGS, materialOf, pathsShapeOf, runPathsDebate, storedPathsOf } from "../support/paths-run-harness.js";
import { newGradingReceipt } from "../support/newGradingSettings.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
  await database?.stop();
});

const DS = "preview:deepseek-v4-1-flash-1017";
const DS_OLDER = "preview:deepseek-v4-1-flash";
const DS_OLDER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
const MIMO_REF = "preview:mimo-v2-6-pro";
/** A step's look is over and nothing dropped out: who is back is what the book of the other companies' AIs names. */
const looked = Object.freeze({ pickup: () => Object.freeze({ reachableNow: () => [], droppedOut: () => undefined, ended: () => undefined, firstLook: Promise.resolve() }) });
const WITH_OLDER_DEEPSEEK = Object.freeze({ deepinfra: [GLM, DEEPSEEK, DS_OLDER_MODEL, MIMO, QWEN], anthropic: [HAIKU] });
/** A trust word or the grey mark anywhere in a call's text, and the member that would carry it. */
const SOUNDS_SURE = /\bSURE(?:_FOR_CASE)?\b|SAME_COMPANY_AGREED/u;
const TRUST_MEMBER = /\\*"trust\\*":/u;
/** Both kinds of check are there: the writer's own company's and another's. */
async function expectCheckedByBoth(runId: string): Promise<void> {
  const makers = await q(database.pool, `SELECT artifact.maker FROM ledger.node_review AS review
    JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = review.review_raw_artifact_ref WHERE review.run_id = $1`, runId);
  expect(new Set(makers.map((row) => String(row.maker)))).toEqual(new Set(["DeepSeek", OTHER_COMPANY]));
}
const q = (pool: Pool, sql: string, id: string) => pool.query(sql, [id]).then((result) => result.rows);

/** One company's parent path debate (two DeepSeek models), argued once for the file, its investigation open. */
let parentMade: Promise<Readonly<{ rootId: string; investigationId: string }>> | null = null;
const parentDebate = () => parentMade ??= (async () => {
  const run = await runPathsDebate(harness, database.pool, { label: "one-company-final-parent", owner: owner!, oneCompany: true,
    question: "preview-one-company-final-parent", panelRefs: [DS, DS_OLDER], enabledModels: WITH_OLDER_DEEPSEEK, ...pointChecks("BOTH") });
  await expectCheckedByBoth(run.debate.runId);
  const investigationId = (await new PostgresInvestigationRepository(database.pool).open(owner!.ownerRef, run.debate.runId))!;
  return { rootId: run.debate.runId, investigationId };
})();

/** A vendor that writes and checks whatever report step it is asked (as Haiku and GLM do in the closing's tests), recording each call. */
function scriptedVendor(model: string, maker: string) {
  const requests: ProviderCallRequest[] = [];
  const script: Script = (packet) => {
    const contract = contractOf(packet);
    if (contract.includes("check")) return satisfiedCheck(packet, 1);
    if (contract.startsWith("report.story")) return fittingStory(packet);
    return contract.startsWith("answer-update.") ? fittingUpdate() : fittingAnswer();
  };
  return { requests, provider: { call: async (request: ProviderCallRequest) => {
    requests.push(request);
    const content = request.callSiteKey === "INVESTIGATION_REPORT:GRAPHIC:1" ? "{\"graphics\":[]}" : script(request.packet, requests.length);
    return Object.freeze({ rawArtifactRef: `artifact-${model}-${String(requests.length)}`, ledgerEntryRef: `ledger-${String(requests.length)}`, content,
      provider: "openai-compatible-http" as const, model, maker, modelVersion: "1" });
  } } };
}
/** A fixed role nobody can reach: every call refused as unreachable, and recorded. */
function unreachable() {
  const requests: ProviderCallRequest[] = [];
  return { requests, provider: { call: async (request: ProviderCallRequest) => {
    requests.push(request);
    throw Object.assign(new Error("not reached"), { code: "PROVIDER_CALL_FAILED" });
  } } };
}

describe("Write my report on a one-company debate", () => {
  it("is written and checked by the company's own two models, the fixed writer and checker never asked, no backup checker", async () => {
    const parent = await parentDebate();
    const investigations = new PostgresInvestigationRepository(database.pool);
    const closed = await investigations.close(owner!.ownerRef, parent.investigationId);
    expect(closed.outcome).toBe("CLOSED");
    const [haiku, glm] = [unreachable(), unreachable()];
    const [ds, older] = [scriptedVendor(DEEPSEEK, "DeepSeek"), scriptedVendor(DS_OLDER_MODEL, "DeepSeek")];
    const composed = composeInvestigationClose({ pool: database.pool,
      targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL },
        { providerRef: DS, model: DEEPSEEK }, { providerRef: DS_OLDER, model: DS_OLDER_MODEL }],
      members: [{ provider: haiku.provider, providerRef: "ref-haiku", maker: "Anthropic" }, { provider: glm.provider, providerRef: "ref-glm", maker: "Z.AI" },
        { provider: ds.provider, providerRef: DS, maker: "DeepSeek" }, { provider: older.provider, providerRef: DS_OLDER, maker: "DeepSeek" }],
      priceOf: () => null, reserveMicros: CLOSING_RESERVES, log: () => undefined })!;
    const closing = (await composed.reports.readUnreported(100)).find((candidate) => candidate.investigationId === parent.investigationId)!;
    expect(await closeInvestigation(composed, closing)).toBe("RECORDED");
    const row = (await new PostgresInvestigationReportRunnerRepository(database.pool).readOfRun(parent.rootId))!.reports
      .find((entry) => entry.report_version === closing.reportVersion)!;
    expect(row.outcome).toBe("READY");
    // No AI of another company: the fixed writer and checker were never asked.
    expect([haiku.requests.length, glm.requests.length]).toEqual([0, 0]);
    // The company's writer writes every step; its other model checks every step; no backup site.
    const writes = ds.requests.filter((request) => !contractOf(request.packet).includes("check"));
    const checks = older.requests.filter((request) => contractOf(request.packet).includes("check"));
    expect(writes.length).toBeGreaterThan(0);
    expect(checks.length).toBeGreaterThan(0);
    expect(ds.requests.filter((request) => contractOf(request.packet).includes("check"))).toEqual([]);
    expect(older.requests.filter((request) => !contractOf(request.packet).includes("check"))).toEqual([]);
    expect([...ds.requests, ...older.requests].filter((request) => request.callSiteKey.endsWith(":BACKUP"))).toEqual([]);
    // The points were checked and agreed with: no call is told a word of it, so none may take one as leave to sound sure.
    for (const request of [...ds.requests, ...older.requests]) {
      const material = JSON.stringify(readPromptFrame(request.packet).fields);
      expect(material, request.callSiteKey).not.toMatch(SOUNDS_SURE);
      expect(material, request.callSiteKey).not.toMatch(TRUST_MEMBER);
    }
  }, 1_800_000);

  it("another company back: its AI checks every step of the report, the company writes them", async () => {
    const parent = await parentDebate();
    const investigations = new PostgresInvestigationRepository(database.pool);
    await investigations.reopen(owner!.ownerRef, parent.investigationId);
    expect((await investigations.close(owner!.ownerRef, parent.investigationId)).outcome).toBe("CLOSED");
    const [ds, older, mimo] = [scriptedVendor(DEEPSEEK, "DeepSeek"), scriptedVendor(DS_OLDER_MODEL, "DeepSeek"), scriptedVendor(MIMO, OTHER_COMPANY)];
    const nobody = unreachable();
    const composed = composeInvestigationClose({ pool: database.pool,
      targets: [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL },
        { providerRef: DS, model: DEEPSEEK }, { providerRef: DS_OLDER, model: DS_OLDER_MODEL }, { providerRef: MIMO_REF, model: MIMO }],
      members: [{ provider: nobody.provider, providerRef: "ref-haiku", maker: "Anthropic" }, { provider: nobody.provider, providerRef: "ref-glm", maker: "Z.AI" },
        { provider: ds.provider, providerRef: DS, maker: "DeepSeek" }, { provider: older.provider, providerRef: DS_OLDER, maker: "DeepSeek" },
        { provider: mimo.provider, providerRef: MIMO_REF, maker: OTHER_COMPANY }],
      returned: { companies: looked, checkers: otherCompanyCheckersOf(() => [{ providerRef: MIMO_REF, maker: OTHER_COMPANY, model: MIMO }]) },
      priceOf: () => null, reserveMicros: CLOSING_RESERVES, log: () => undefined })!;
    const closing = (await composed.reports.readUnreported(100)).find((candidate) => candidate.investigationId === parent.investigationId)!;
    expect(await closeInvestigation(composed, closing)).toBe("RECORDED");
    const row = (await new PostgresInvestigationReportRunnerRepository(database.pool).readOfRun(parent.rootId))!.reports
      .find((entry) => entry.report_version === closing.reportVersion)!;
    expect(row.outcome).toBe("READY");
    const sitesOf = (vendor: ReturnType<typeof scriptedVendor>) => [...new Set(vendor.requests.map((request) => request.callSiteKey.split(":")[1]))].sort();
    expect(sitesOf(mimo)).toEqual(["ANSWER_CHECK", "STORY_CHECK"]);
    expect(sitesOf(ds)).toEqual(expect.arrayContaining(["ANSWER", "STORY"]));
    expect(sitesOf(ds).filter((site) => site!.endsWith("CHECK"))).toEqual([]);
    expect([older.requests, nobody.requests]).toEqual([[], []]);
    // One send a check: somebody else is left on the list.
    expect(mimo.requests.every((request) => request.singleSend === true)).toBe(true);
  }, 1_800_000);
});

/** A dig under one of the parent debate's paths, run on the same one company: one path, the person's own view. */
async function digUnderParent(label: string, under: "b1" | "b2" | "b3") {
  const parent = await parentDebate();
  await new PostgresInvestigationRepository(database.pool).reopen(owner!.ownerRef, parent.investigationId);
  const minted = pathsShapeOf("plus", 1, "DIG_PICKS", 2);
  const { length, engine } = newGradingReceipt({ makers: 1, plan: "plus", answerLength: PATHS_SETTINGS.answerLength });
  const dig = await harness.admittedRun(label, { panelRefs: [DS, DS_OLDER], depth: 1, shapeV2: minted, settings: PATHS_SETTINGS,
    length, engine, owner: owner!, oneCompany: true, question: `preview-${label}` });
  const pick = { kind: "OWN_VIEW" as const, suggestionId: null, place: `path:${under}`, author: "PERSON_OWN_VIEW" as const, text: "The jobs matter more." };
  const viewpoint: StoredPathViewpoint = Object.freeze({ viewpointId: null, pickNo: 1, title: null, question: pick.text, own: true });
  const set: StoredStartPathSet = Object.freeze({ ...storedPathsOf(dig.runId, 1, "DIG_PICKS"), paths: Object.freeze([Object.freeze({
    pathId: "b1" as const, pathNo: 1, author: "PERSON_OWN_VIEW" as const, title: "D1", question: pick.text, viewpoints: Object.freeze([viewpoint]),
    ownWords: Object.freeze([pick.text]) })]) });
  expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(set)).toBe("RECORDED");
  expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: owner!.ownerRef, parentRunId: parent.rootId,
    childRunId: dig.runId, places: [`path:${under}`], mode: "quick" })).toMatchObject({ outcome: "JOINED" });
  expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: owner!.ownerRef, runId: dig.runId, parentRunId: parent.rootId,
    positionRef: under, picks: [pick] })).toBe("RECORDED");
  return { dig, parent };
}

describe("a one-company dig's rewrite and the main-answer update it climbs to", () => {
  it("are written and checked by the dig's company, the fixed writer and checker never reached", async () => {
    const { dig } = await digUnderParent("one-company-dig", "b2");
    // Haiku cannot be reached (GLM is refused by the stubs): the outage that left one company.
    const scripted = scriptedShapeAnswers(dig.question);
    const checks = pointChecks("BOTH");
    const gates = await harness.startGates({}, undefined, (request, chat) => request.model === HAIKU && request.kind !== "PROBE"
      ? { gateRefuses: "PROVIDER_NOT_REACHED" } : checks.before(request, chat) ?? scripted(request, chat), undefined, undefined, WITH_OLDER_DEEPSEEK);
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() }, pathRewrite: true,
      oneCompanyOtherCheckers: otherCompanyCheckersOf(checks.otherCheckers) });
    await harness.completedRun(composed, dig, gates);
    await expectCheckedByBoth(dig.runId);
    const later = gates.requests.filter((request) => ["PATH_REWRITE_WRITER", "PATH_REWRITE_CHECKER", "REPORT_ANSWER", "REPORT_ANSWER_CHECK", "SUGGESTIONS"]
      .includes(request.kind));
    // The rewrite and the update were asked, every one of them of the company's own models, none of Haiku's or GLM's.
    expect(later.filter((request) => request.kind === "PATH_REWRITE_WRITER" && request.answer === "OK").length).toBeGreaterThan(0);
    expect(later.filter((request) => request.kind === "PATH_REWRITE_CHECKER" && request.answer === "OK").length).toBeGreaterThan(0);
    expect(later.filter((request) => request.model === HAIKU || request.model === GLM)).toEqual([]);
    expect(new Set(later.map((request) => request.model))).toEqual(new Set([DEEPSEEK, DS_OLDER_MODEL]));
    const rewrites = await q(database.pool, "SELECT outcome FROM identity.path_rewrite WHERE run_id=$1", dig.runId);
    expect(rewrites.map((row) => row.outcome)).toEqual(["READY"]);
    const updates = await q(database.pool, "SELECT trigger_kind, outcome FROM identity.main_answer_update WHERE trigger_run_id=$1", dig.runId);
    expect(updates).toEqual([{ trigger_kind: "PATH_REWRITE", outcome: "READY" }]);
    // The rewrite and the update are told no trust word; the dig's own main answer and story only that a checked point is still argued.
    const told = gates.requests.filter((request) => request.kind !== "PROBE").map((request) => ({ kind: String(request.kind), contract: materialOf(request).contractId,
      text: JSON.stringify(materialOf(request).fields) }));
    for (const call of told) expect(call.text, call.contract).not.toMatch(SOUNDS_SURE);
    const update = told.filter((call) => call.contract.startsWith("answer-update."));
    expect(update.length).toBeGreaterThan(0);
    const rewrite = told.filter((call) => call.kind.startsWith("PATH_REWRITE"));
    expect(rewrite.length).toBeGreaterThan(1);
    for (const call of [...rewrite, ...update]) expect(call.text, call.contract).not.toMatch(TRUST_MEMBER);
    const own = told.filter((call) => call.kind === "REPORT_ANSWER" && !call.contract.startsWith("answer-update."));
    expect(own.length).toBeGreaterThan(0);
    for (const call of own) expect(call.text, call.contract).toContain("STILL_ARGUED");
    // The update's check, which reads the update's own material, is among the answer checks told no word at all.
    expect(told.filter((call) => call.kind === "REPORT_ANSWER_CHECK" && !TRUST_MEMBER.test(call.text)).length).toBeGreaterThan(0);
    // No AI of another company asked anything in the dig, its own arguing included.
    expect(gates.requests.filter((request) => request.kind !== "PROBE" && (request.model === HAIKU || request.model === GLM))).toEqual([]);
  }, 1_800_000);

  // Each under a path of its own: a rewrite that says what the path already says leads to no new main answer.
  it.each([["during the dig", true, "b1"], ["after the dig ended", false, "b3"]] as const)(
    "another company back %s: its AI checks what comes after, the dig's company writes it, and the pages' reads say so", async (_when, during, under) => {
    const { dig, parent } = await digUnderParent(`one-company-dig-returned-${during ? "during" : "after"}`, under);
    const scripted = scriptedShapeAnswers(dig.question);
    const checks = pointChecks("ANOTHER");
    // Back from the start, or from the moment the dig's own rewrite, its last step, has been written.
    let back = during;
    const gates = await harness.startGates({}, undefined, (request, chat) => {
      if (request.kind === "PATH_REWRITE_CHECKER") back = true;
      return checks.before(request, chat) ?? scripted(request, chat);
    }, undefined, undefined, WITH_OLDER_DEEPSEEK);
    const composed = await harness.previewRunner(gates, "resend", { callConcurrency: OWNER_CALL_CONCURRENCY,
      debateShape: { mapContractHash: mapPromptContractHash() }, engine: { engineContractHash: engineContractHash() }, pathRewrite: true,
      oneCompanyOtherCheckers: otherCompanyCheckersOf(() => back ? checks.otherCheckers() : []), returningCompanies: looked });
    await harness.completedRun(composed, dig, gates);
    const madeBy = async (runId: string, site: string) => (await database.pool.query<{ maker: string }>(`SELECT DISTINCT artifact.maker FROM ledger.ledger_entry AS entry
      JOIN ledger.raw_artifact AS artifact ON artifact.raw_artifact_id = entry.raw_artifact_ref WHERE entry.run_id = $1 AND entry.outcome = 'OK' AND entry.call_site_key LIKE $2`,
    [runId, site])).rows.map((row) => row.maker);
    for (const site of ["PATH_REWRITE:WRITER:%", "ANSWER_UPDATE:ANSWER:%"]) expect(await madeBy(dig.runId, site), site).toEqual(["DeepSeek"]);
    expect(await madeBy(dig.runId, "PATH_REWRITE:CHECKER:%")).toEqual([during ? OTHER_COMPANY : "DeepSeek"]);
    expect(await madeBy(dig.runId, "ANSWER_UPDATE:ANSWER_CHECK:%")).toEqual([OTHER_COMPANY]);
    // The dig's page says it too, after the dig by that one check alone.
    expect(await readCompaniesShown(database.pool, dig.runId)).toEqual({ one_company: true, other_company_checked: during ? "ANSWER" : "SOME" });
    const versions = (await database.pool.query<{ update_id: string; trigger_run_id: string; answer_seq: number }>(
      "SELECT update_id::text, trigger_run_id::text, answer_seq FROM identity.main_answer_update WHERE run_id=$1 ORDER BY answer_seq", [parent.rootId])).rows;
    // The version of the first dig, which the company checked itself, is not among them.
    expect(versions.length).toBeGreaterThan(1);
    const newest = versions.at(-1)!;
    expect(newest.trigger_run_id).toBe(dig.runId);
    const elsewhere = await versionsCheckedElsewhere(database.pool, versions);
    expect([...elsewhere].sort()).toEqual(versions.slice(1).map((version) => version.update_id).sort());
    const ownership = { ownerRef: owner!.ownerRef, legacyAskerId: null };
    const marked = await withMainAnswerCompanies(database.pool, parent.rootId, ownership,
      AnswerSchema.parse(await new ServeRepository(database.pool).readRunAnswerProjection(parent.rootId, ownership)));
    expect(marked?.main_answer?.history.map((version) => [version.version, version.one_company, version.other_company_checked]))
      .toEqual(versions.map((version) => [version.answer_seq, true, elsewhere.has(version.update_id) ? true : undefined]));
    expect(marked?.main_answer?.current).toMatchObject({ version: newest.answer_seq, one_company: true, other_company_checked: true });
  }, 1_800_000);
});

/**
 * A public debate's public report is written on a carrier run, whose receipt is no debate's. It reads the fact of the public debate it is
 * about: the carrier's report row names the publication, the publication its root run (serve.publication_snapshot), and the root's
 * receipt decides. A one-company root: the company's seats; a root of several companies: today's writer and checker. (The closing that
 * then writes with those seats is the one "Write my report" above runs.)
 */
describe("a public report takes its seats from the public debate it is about", () => {
  it("a one-company public debate: the company's two models; a public debate of several companies: the fixed writer and checker", async () => {
    const parent = await parentDebate();
    const several = await harness.admittedRun("several-public", { panelRefs: PANEL_REFS, owner: owner!, depth: 1 });
    const publish = async (runId: string): Promise<string> => {
      const ref = (await database.pool.query<{ ref: string }>("SELECT gen_random_uuid()::text AS ref")).rows[0]!.ref;
      await database.pool.query(`INSERT INTO serve.publication_snapshot (publication_ref, run_id, format_version, content_ciphertext, created_at)
        VALUES ($1::uuid, $2, 1, jsonb_build_object('v', '1', 'keyId', 'publication-snapshot:' || $1::text || ':v1', 'nonce', 'n', 'ct', 'c', 'tag', 't'), now())`,
      [ref, runId]);
      return ref;
    };
    const [oneRef, severalRef] = [await publish(parent.rootId), await publish(several.runId)];
    // Two carrier runs (made up: only their report rows name them), each with the report row the list reads.
    const [oneCarrier, severalCarrier] = ["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"];
    const row = (report: string, carrier: string, publication: string) => [report, Object.freeze({ report_id: report, publication_ref: publication,
      report_version: 1, carrier_run_id: carrier, writer_ref: null, free: true, requested_at: new Date().toISOString() })] as const;
    const rows = new Map([row("33333333-3333-4333-8333-333333333333", oneCarrier, oneRef), row("44444444-4444-4444-8444-444444444444", severalCarrier, severalRef)]);
    const gateway = { call: async () => { throw new Error("unused"); } };
    const members = [{ provider: gateway, providerRef: "ref-haiku", maker: "Anthropic" }, { provider: gateway, providerRef: "ref-glm", maker: "Z.AI" },
      { provider: gateway, providerRef: DS, maker: "DeepSeek" }, { provider: gateway, providerRef: DS_OLDER, maker: "DeepSeek" }];
    const targets = [{ providerRef: "ref-haiku", model: PATH_REWRITE_WRITER_MODEL }, { providerRef: "ref-glm", model: PATH_REWRITE_CHECKER_MODEL },
      { providerRef: DS, model: DEEPSEEK }, { providerRef: DS_OLDER, model: DS_OLDER_MODEL }];
    const roles = publicReportRoles(configuredStepRoles({ members, targets, pool: database.pool }), database.pool, rows);
    const one = await finalStepSeatsOf(roles, oneCarrier, true, "ref-haiku", "ref-glm");
    expect([one.writer?.providerRef, one.checker?.providerRef]).toEqual([DS, DS_OLDER]);
    expect(one.oneCompany).toEqual({ backupSameCompany: true, checkerBackups: { candidates: [] } });
    const kept = await finalStepSeatsOf(roles, severalCarrier, true, "ref-haiku", "ref-glm");
    expect([kept.writer?.providerRef, kept.checker?.providerRef, kept.oneCompany]).toEqual(["ref-haiku", "ref-glm", {}]);
  }, 1_800_000);
});
