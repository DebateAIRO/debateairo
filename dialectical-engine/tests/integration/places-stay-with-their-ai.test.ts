// A PLACE STAYS WITH THE AI THAT FILLED IT. A path debate of several companies loses its copy partway and is picked up again with fewer AIs
// than it had, or with other ones. What an AI wrote before stays where it stands, is handed back from the record, and is never asked or
// charged a second time. On real PostgreSQL, with the REAL runner composed as main.ts composes it on the preview, scripted gates and a
// hosted runner's money guard. Calls are compared, not only results: a branch bought again would look like an ordinary debate. Every
// question and figure is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import type { DebateShapeSettings, PurposeLines } from "@debateai/contract";
import { migrate, PostgresDigPicksRepository, PostgresInvestigationRepository, PostgresPathResultsRepository, PostgresStartPathsStore, type Pool } from "@debateai/db";
import type { RotatedRoles } from "@debateai/scorecard";
import { ServeRepository } from "@debateai/serve";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { debateShapePolicyStartValues, resolveDebateShapeV2 } from "@debateai/register";
import { cheapestFirst } from "../../apps/runner/src/cheapest-first.js";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { placeOf } from "../../apps/runner/src/run-replay.js";
import { PICKS } from "../support/dig-run-harness.js";
import { OBJECTION } from "../support/investigation-close-world.js";
import { PATHS_SETTINGS, admittedPathsRun, composedPathsRunner, storedPathsOf, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { newGradingReceipt } from "../support/newGradingSettings.js";
import {
  DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, INCIDENT_PIN, MIMO, QWEN, TARGETS, olderReleaseWording, rotationPick, previewDebateHarness, type AdmittedRun, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import { GONE, lostAfterSomeCalls } from "../support/stopped-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { groupedNodesOf } from "../support/scripted-answers.js";
import { requestedReviewEdges, reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
const world = { harness, pool: () => database.pool, personal: (): Pool => database.pool };
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => { await Promise.all(stubClosers.splice(0).map((close) => close())); });
afterAll(async () => {
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
});

const PRICE = Object.freeze({ inputMicrosPerMillionTokens: 1_000_000, outputMicrosPerMillionTokens: 1_000_000 });
/** A hosted runner's money, as main.ts composes it; the story goes through a stand-in seam that charges nobody. */
function hostedMoney(): PreviewRunnerMoney {
  const guard = new CostEnvelopeGuard({ store: new PostgresModelSpendStore(database.pool),
    policy: { perRunCeilingMicros: 50_000_000, dailyCeilingMicros: Number.MAX_SAFE_INTEGER }, inFlight: createRunInFlight() });
  const storySeam: ProviderCostEnvelopeSeam = { assertCallAllowed: () => undefined, recordCall: () => undefined, assertUsageReported: () => undefined };
  return {
    buildCostEnvelopeSeam: () => (runId, phase, sharedWall) => guard.providerSeam({ runId, price: PRICE, requireReportedUsage: true, phase, sharedWall }),
    buildStoryCostEnvelopeSeam: () => () => storySeam,
    providerPrices: new Map(TARGETS.map((target) => [target.providerRef, PRICE]))
  };
}

type Call = Readonly<{ subject: string; site: string; actor: string; ok: boolean; sequence: number; charged: number; waived: number }>;
/** Every AI call of a run the ledger holds, with whether it was charged and whether the site took the charge over. */
const callsOf = async (runId: string): Promise<readonly Call[]> => (await database.pool.query<Omit<Call, "sequence"> & { sequence: string }>(
  `SELECT entry.subject_item_id AS subject, entry.call_site_key AS site, entry.actor_ref AS actor, entry.outcome = 'OK' AS ok, entry.sequence::text AS sequence,
          (SELECT count(*)::int FROM ledger.model_spend AS spend WHERE spend.run_id = entry.run_id AND spend.attempt_id = entry.attempt_id) AS charged,
          (SELECT count(*)::int FROM ledger.model_spend_call_waiver AS waived WHERE waived.attempt_id = entry.attempt_id) AS waived
     FROM ledger.ledger_entry AS entry WHERE entry.run_id=$1 AND entry.action_kind='MODEL_CALL' ORDER BY entry.sequence`, [runId])).rows
  .map((row) => ({ ...row, sequence: Number(row.sequence) }));
/** The points in force: the reply each was saved from, its place in the debate and who wrote it. */
const pointsOf = async (runId: string): Promise<readonly string[]> => (await database.pool.query<{ point: string }>(
  `SELECT node.provenance_ref::text || '|' || coalesce(node.child_kind, 'root') || '|' || node.depth || '|' || reply.maker AS point
     FROM core.node AS node JOIN ledger.raw_artifact AS reply ON reply.raw_artifact_id = node.provenance_ref::uuid
    WHERE node.run_id=$1 AND node.generation_status <> 'stale' ORDER BY 1`, [runId])).rows.map((row) => row.point);
/** The debate's arguing: its points, their reviews, their grades and the reading of the web. The answers come after it. */
const ARGUING = /^(?:REPAIR:STRUCTURE:)?(?:JUDGE|PANEL|WEB|VERDICT)(?::|$)/u;

/** The places of the points a run has saved: each was graded to its end by then. */
const savedPlacesOf = async (runId: string): Promise<ReadonlySet<string>> => new Set((await database.pool.query<{ site: string; actor: string }>(
  `SELECT said.call_site_key AS site, said.actor_ref AS actor FROM core.node AS node JOIN ledger.ledger_entry AS said
      ON said.run_id = node.run_id AND said.raw_artifact_ref::text = node.provenance_ref::text AND said.action_kind = 'MODEL_CALL'
    WHERE node.run_id=$1`, [runId])).rows.map((row) => placeOf(row.site, row.actor)));
/** Every point in force was saved from a reply that came after the reply its parent was saved from: no old answer hangs under new words. */
const olderThanTheirParent = async (runId: string): Promise<number> => (await database.pool.query<{ n: number }>(
  `SELECT count(*)::int AS n FROM core.node AS child
     JOIN core.node AS parent ON parent.node_id = child.parent_node_id
     JOIN ledger.ledger_entry AS said ON said.run_id = child.run_id AND said.raw_artifact_ref::text = child.provenance_ref::text AND said.action_kind = 'MODEL_CALL'
     JOIN ledger.ledger_entry AS answered ON answered.run_id = parent.run_id AND answered.raw_artifact_ref::text = parent.provenance_ref::text AND answered.action_kind = 'MODEL_CALL'
    WHERE child.run_id=$1 AND child.generation_status <> 'stale' AND said.sequence < answered.sequence`, [runId])).rows[0]!.n;

/** Each point in force with its number and whose grades it was worked out from. */
const gradesOf = async (runId: string): Promise<ReadonlyMap<string, string>> => new Map((await database.pool.query<{ point: string; grade: string }>(
  `SELECT node.provenance_ref::text AS point, coalesce(grade.tau::text, 'none') || ' of ' || coalesce((SELECT string_agg(voice ->> 'memberRole', '+' ORDER BY voice ->> 'memberRole')
             FROM jsonb_array_elements(grade.disagreement -> 'panel' -> 'members') AS voice), 'nobody') AS grade
     FROM core.node AS node
     JOIN LATERAL (SELECT tau, disagreement FROM ledger.reduced_judgement AS reduced WHERE reduced.node_id = node.node_id ORDER BY at_seq DESC LIMIT 1) AS grade ON true
    WHERE node.run_id=$1 AND node.generation_status <> 'stale'`, [runId])).rows.map((row) => [row.point, row.grade] as const));
/** Each path's answer so far: how it ended. */
const pathStates = async (runId: string): Promise<readonly string[]> => (await database.pool.query<{ state: string }>(
  "SELECT state FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id", [runId])).rows.map((row) => row.state);

type Picked = Readonly<{ before: readonly Call[]; after: readonly Call[]; pointsBefore: readonly string[]; pointsAfter: readonly string[];
  /**
   * What the copy was answered at a place answered before (a panel has several places, one for each of its graders), the grades it was given
   * by anybody new for a point already saved, and what it asked of an AI that was away.
   */
  regraded: readonly string[]; boughtAgain: readonly string[]; newGraders: readonly string[]; askedOfTheAway: readonly string[] }>;
/** The debate's next copy, to its end, with the models of `away` gone; what it asked is set beside what the copies before it were answered. */
async function pickedUp(debate: AdmittedRun, options: PathsDebateOptions, away: readonly string[] = []): Promise<Picked> {
  const before = await callsOf(debate.runId);
  const pointsBefore = await pointsOf(debate.runId);
  const savedPlaces = await savedPlacesOf(debate.runId);
  const gradesBefore = await gradesOf(debate.runId);
  const { gates, composed } = await composedPathsRunner(harness, debate, { ...options, probeScripts: Object.fromEntries(away.map((model) => [model, GONE])) });
  expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
  const last = before.at(-1)!.sequence;
  const after = (await callsOf(debate.runId)).filter((call) => call.sequence > last);
  const placeAt = (call: Call): string => { const place = placeOf(call.site, call.actor);
    return `${call.subject}|${place}${place.startsWith("PANEL:") ? `|${call.actor}` : ""}`; };
  const answered = new Set(before.filter((call) => call.ok).map(placeAt));
  const pointsAfter = await pointsOf(debate.runId);
  const gradesAfter = await gradesOf(debate.runId);
  const regraded = [...gradesBefore].flatMap(([point, was]) => { const is = gradesAfter.get(point); return is === undefined || is === was ? [] : [`${was} -> ${is}`]; });
  const boughtAgain = after.filter((call) => call.ok && answered.has(placeAt(call))).map((call) => `${call.site}|${call.actor}`);
  const newGraders = after.filter((call) => call.site.startsWith("PANEL:") && savedPlaces.has(placeOf(call.site, call.actor).slice("PANEL:".length)))
    .map((call) => `${call.site}|${call.actor}`);
  const askedOfTheAway = gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && away.includes(arrival.model)).map((arrival) => `${arrival.kind}|${arrival.model}`);
  console.info(JSON.stringify({ label: options.label, answeredInCopy1: before.filter((call) => call.ok).length,
    arguingAnsweredInCopy1: before.filter((call) => call.ok && ARGUING.test(call.site)).length, askedInCopy2: after.length,
    arguingAskedInCopy2: after.filter((call) => ARGUING.test(call.site)).length, boughtAgainAtAPlaceAnsweredBefore: boughtAgain.length, again: boughtAgain, newGraders, regraded,
    points: pointsBefore.length, pointsKept: pointsBefore.filter((point) => pointsAfter.includes(point)).length, pointsAfter: pointsAfter.length,
    askedOfTheAway: askedOfTheAway.length,
    charged: { before: before.filter((call) => call.charged > 0).length, after: after.filter((call) => call.charged > 0).length },
    takenOverByTheSite: (await callsOf(debate.runId)).filter((call) => call.waived > 0).length }));
  expect(askedOfTheAway).toEqual([]);
  expect(await olderThanTheirParent(debate.runId)).toBe(0);
  return { before, after, pointsBefore, pointsAfter, regraded, boughtAgain, newGraders, askedOfTheAway };
}
/** What the earlier copies were answered is kept: nothing is asked again, no saved point is graded by anybody new, every point saved stands with its number. */
function answersKept(picked: Picked): void {
  expect(picked.boughtAgain).toEqual([]);
  expect(picked.regraded).toEqual([]);
  expect(picked.newGraders).toEqual([]);
  expect(picked.pointsBefore.filter((point) => !picked.pointsAfter.includes(point))).toEqual([]);
}
/** And the arguing was over: nothing of it is asked, and the points are the same. */
function allKept(picked: Picked): void {
  answersKept(picked);
  expect(picked.after.filter((call) => ARGUING.test(call.site)).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
  expect(picked.pointsAfter).toEqual(picked.pointsBefore);
}

const FIVE = { panelRefs: FIVE_MAKER_REFS, gateDebate: { unbilled: [] }, resilience: true as const };
const optionsOf = (label: string, more: Partial<PathsDebateOptions> = {}): PathsDebateOptions =>
  ({ label, owner: owner!, question: `preview-${label}`, money: hostedMoney(), ...FIVE, ...more });
/** The first copy is lost at the third answer so far it writes: its chains, their reviews and their grades are on record by then. */
const LATE = { kind: "PATH_OUTCOME_WRITER", nth: 3 } as const;
const shortOf = (model: string | undefined): string => String(model ?? "none").replace(/[^A-Za-z]/gu, "");
const AWAY = [["all five", []], ["four of the five", [MIMO]], ["another four of the five", [DEEPSEEK]], ["two of the five", [GLM, DEEPSEEK, HAIKU]]] as const;

describe("a debate lost after its reviews and picked up with fewer AIs", () => {
  for (const [name, away] of AWAY) {
    it(`with ${name}: no call answered before is bought again, and the points are the same`, async () => {
      const opts = optionsOf(`places-stay-${String(away.length)}-${shortOf(away[0])}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, opts, LATE);
      const picked = await pickedUp(debate, opts, away);
      expect(picked.before.some((call) => call.ok && call.site.startsWith("JUDGE:review:"))).toBe(true);
      allKept(picked);
    }, 900_000);
  }

  it("argued two rounds deep, with two away: the replies to replies stay too", async () => {
    const opts = optionsOf("places-stay-deep", { depth: 2 });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    const picked = await pickedUp(debate, opts, [MIMO, GLM]);
    expect(picked.pointsBefore.some((point) => point.includes("|2|"))).toBe(true);
    allKept(picked);
  }, 900_000);

  it("with the points graded a path at a time: the grades stay with their graders", async () => {
    const opts = optionsOf("places-stay-grouped", { panelScoring: "PER_PATH" });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    const picked = await pickedUp(debate, opts, [DEEPSEEK]);
    expect(picked.before.some((call) => call.ok && call.site.startsWith("PANEL:path:"))).toBe(true);
    allKept(picked);
  }, 900_000);

  it("with its web pages read: the plan and the pages stay with who planned and read them", async () => {
    const opts = optionsOf("places-stay-web", { web: { webPlan: "PLUS", planSearch: true } });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    const readers = new Set((await callsOf(debate.runId)).filter((call) => call.ok && call.site.startsWith("WEB:")).map((call) => call.actor));
    expect(readers.size).toBeGreaterThan(0);
    // The AIs that worked on the web go away, as many as can while two companies are left.
    const gone = TARGETS.filter((target) => readers.has(target.providerRef)).map((target) => target.model).slice(0, 3);
    const picked = await pickedUp(debate, opts, gone);
    allKept(picked);
  }, 900_000);
});

describe("a debate lost in the middle of its arguing", () => {
  for (const [name, away] of AWAY) {
    it(`with ${name} back: what was answered stays, and only what was never answered is asked, of an AI that is there`, async () => {
      const opts = optionsOf(`places-half-${String(away.length)}-${shortOf(away[0])}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, opts, 40);
      const picked = await pickedUp(debate, opts, away);
      expect(picked.after.some((call) => ARGUING.test(call.site))).toBe(true);
      answersKept(picked);
    }, 900_000);
  }

  it("one AI sat out halfway and is back: its replacement keeps the places it took", async () => {
    const opts = optionsOf("places-sat-out");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    let asked = 0;
    await lostAfterSomeCalls(world, debate, { ...opts, before: (request) => {
      if (request.kind !== "PROBE") asked += 1;
      return request.model === DEEPSEEK && request.kind !== "PROBE" && asked > 12 ? { unbilled: true } : null;
    } }, LATE);
    const picked = await pickedUp(debate, opts);
    expect(picked.before.filter((call) => !call.ok && call.actor.includes("deepseek")).length).toBeGreaterThan(0);
    // The leg it could not write in the first copy is written now, so that one path's answer is written over it; nothing else is asked again.
    expect(picked.boughtAgain.filter((call) => !call.startsWith("PATH_OUTCOME:"))).toEqual([]);
    expect(picked.newGraders).toEqual([]);
    expect(picked.pointsBefore.filter((point) => !picked.pointsAfter.includes(point))).toEqual([]);
  }, 900_000);

  for (const model of [MIMO, DEEPSEEK, HAIKU, GLM]) {
    it(`${shortOf(model)} was away when the debate began and is there at the pickup: nobody gives a place back to it`, async () => {
      const opts = optionsOf(`places-came-later-${shortOf(model)}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [model]: GONE } }, LATE);
      allKept(await pickedUp(debate, opts));
    }, 900_000);
  }

  it("three copies, each with other AIs: every answer still stands where it was given", async () => {
    const opts = optionsOf("places-three-copies");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, 40);
    await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [MIMO]: GONE, [DEEPSEEK]: GONE } }, LATE);
    allKept(await pickedUp(debate, opts, [GLM, QWEN]));
  }, 900_000);
});

/** The copy ended between the last check of this path's answer and its storing: the calls are on record, the path's answer is not. */
async function neverStored(debate: AdmittedRun, pathId: string): Promise<void> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    expect((await seed.query("DELETE FROM core.path_outcome WHERE run_id=$1 AND path_id=$2", [debate.runId, pathId])).rowCount).toBe(1);
    await seed.query("COMMIT");
  } finally {
    seed.release();
  }
}

/** The copy ended after the checks of its paths' answers and before any of those answers was stored. */
async function noPathStored(debate: AdmittedRun): Promise<void> {
  const { rows } = await database.pool.query<{ path_id: string }>("SELECT path_id FROM core.path_outcome WHERE run_id=$1", [debate.runId]);
  expect(rows).toHaveLength(3);
  for (const row of rows) await neverStored(debate, row.path_id);
}

/** The answer at `site` is on record for a prompt nobody asks now. Whose it was. */
async function askedOtherwise(debate: AdmittedRun, site: string, laterRelease = false): Promise<string> {
  const seed = await database.pool.connect();
  try {
    await seed.query("BEGIN");
    await seed.query("SET LOCAL session_replication_role = 'replica'");
    const answered = (await seed.query<{ attempt_id: string; actor_ref: string }>(`SELECT attempt_id::text, actor_ref FROM ledger.ledger_entry
      WHERE run_id=$1 AND call_site_key=$2 AND outcome='OK' AND action_kind='MODEL_CALL'`, [debate.runId, site])).rows;
    expect(answered).toHaveLength(1);
    await seed.query("UPDATE ledger.call_prompt SET content_ciphertext=NULL, prompt_fingerprint=$2, prompt_text='[]' WHERE attempt_id=$1",
      [answered[0]!.attempt_id, "0".repeat(64)]);
    // Every other answer was asked under an earlier release, whose answers stand although the prompts of now read otherwise.
    if (laterRelease) await seed.query("UPDATE ledger.ledger_entry SET contract_hash=$3 WHERE run_id=$1 AND action_kind='MODEL_CALL' AND attempt_id::text<>$2",
      [debate.runId, answered[0]!.attempt_id, "1".repeat(64)]);
    await seed.query("COMMIT");
    return answered[0]!.actor_ref;
  } catch (error) { await seed.query("ROLLBACK"); throw error; } finally { seed.release(); }
}

describe("two AIs began a debate, and one of them is away", () => {
  for (const [name, stillGone] of [["three more are", []], ["one more is", [MIMO, QWEN]]] as const) it(`the other one opened two paths; ${name} back: enough are left to argue, so the arguing goes on`, async () => {
    const opts = optionsOf(`places-two-began-${String(stillGone.length)}`);
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [DEEPSEEK]: GONE, [MIMO]: GONE, [QWEN]: GONE } }, 14);
    const openers = (await callsOf(debate.runId)).filter((call) => call.ok && /^JUDGE(?::root:(?:secondary|2))?$/u.test(placeOf(call.site, call.actor))).map((call) => call.actor);
    expect(openers).toHaveLength(3);
    const [away] = TARGETS.filter((target) => openers.filter((opener) => opener === target.providerRef).length === 1).map((target) => target.model);
    const picked = await pickedUp(debate, opts, [away!, ...stillGone]);
    answersKept(picked);
    expect(picked.pointsAfter).toHaveLength(15);
    expect(await pathStates(debate.runId)).toEqual(["READY", "READY", "READY"]);
  }, 900_000);
});

describe("a point whose words are new", () => {
  // The second path's opening is asked anew while its AI is away: another AI opens the path in other words.
  it("two rounds deep: a reply to a reply is never read under words it was not written for", async () => {
    const opts = optionsOf("places-new-words-deep", { depth: 2 });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    // A point of the second path that has replies of its own.
    const site = String((await database.pool.query(`SELECT said.call_site_key AS site FROM core.node AS point
        JOIN ledger.ledger_entry AS said ON said.run_id=point.run_id AND said.raw_artifact_ref::text=point.provenance_ref::text AND said.action_kind='MODEL_CALL'
      WHERE point.run_id=$1 AND said.call_site_key LIKE 'JUDGE:%:root1:r1:%' AND EXISTS (SELECT 1 FROM core.node AS reply WHERE reply.parent_node_id=point.node_id)
      ORDER BY 1 LIMIT 1`, [debate.runId])).rows[0]!.site);
    const writer = await askedOtherwise(debate, site, true);
    const picked = await pickedUp(debate, opts, TARGETS.filter((target) => target.providerRef === writer).map((target) => target.model));
    const again = picked.boughtAgain.filter((call) => call.startsWith("JUDGE:") && !call.startsWith("JUDGE:review:"));
    // The point itself and what stands under it, all on its path; `pickedUp` has checked that nothing older hangs under it.
    expect(again.some((call) => call.startsWith(`${site}|`))).toBe(true);
    expect(picked.pointsBefore.filter((point) => !picked.pointsAfter.includes(point)).length).toBeGreaterThan(1);
    expect(again.filter((call) => !/^JUDGE:[a-z]+:root1:/u.test(call))).toEqual([]);
  }, 900_000);

  for (const laterRelease of [false, true]) {
    it(`one path is opened anew${laterRelease ? " by a later release" : ""}: what stands under it is asked again, no old answer hangs under the new words, the other paths stay`, async () => {
      const opts = optionsOf(`places-new-words${laterRelease ? "-release" : ""}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, opts, LATE);
      const opener = await askedOtherwise(debate, "JUDGE:root:secondary", laterRelease);
      const picked = await pickedUp(debate, opts, TARGETS.filter((target) => target.providerRef === opener).map((target) => target.model));
      const again = picked.boughtAgain.filter((call) => call.startsWith("JUDGE:") && !call.startsWith("JUDGE:review:"));
      expect(again.some((call) => call.startsWith("JUDGE:root:secondary"))).toBe(true);
      expect(again.length).toBeGreaterThan(1);
      // Only that path: every point asked again is its opening or stands under it.
      expect(again.filter((call) => !/^JUDGE:(?:root:secondary|[a-z]+:root1:)/u.test(call))).toEqual([]);
      expect(picked.pointsBefore.filter((point) => picked.pointsAfter.includes(point)).length).toBe(picked.pointsBefore.length - again.length);
    }, 900_000);
  }
});

describe("a grade or a review that cannot be handed back", () => {
  it("its grader is away and has none for what is asked now: another company's AI grades the point instead, once", async () => {
    const opts = optionsOf("places-grade-anew");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    const graded = (await callsOf(debate.runId)).find((call) => call.ok && call.site.startsWith("PANEL:JUDGE:root:secondary"))!;
    const point = placeOf(graded.site, graded.actor);
    const others = (await callsOf(debate.runId)).filter((call) => call.ok && call.actor !== graded.actor
      && (placeOf(call.site, call.actor) === point || call.site === "JUDGE:root:secondary")).map((call) => call.actor);
    await askedOtherwise(debate, graded.site);
    const picked = await pickedUp(debate, opts, TARGETS.filter((target) => target.providerRef === graded.actor).map((target) => target.model));
    const now = picked.after.filter((call) => call.site.startsWith("PANEL:"));
    expect(now.map((call) => [placeOf(call.site, call.actor), call.ok])).toEqual([[point, true]]);
    // Neither who was away, nor who wrote the point, nor who graded it already.
    expect([graded.actor, ...others]).not.toContain(now[0]!.actor);
    expect(picked.pointsBefore.filter((kept) => !picked.pointsAfter.includes(kept))).toEqual([]);
  }, 900_000);

  it("its reviewer is away and has none for what is asked now: another company's AI reviews the point instead, once", async () => {
    const opts = optionsOf("places-review-anew");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    // The review of the second path's opening, whose writer is on record.
    const calls = await callsOf(debate.runId);
    const writer = calls.find((call) => call.ok && call.site === "JUDGE:root:secondary")!;
    const site = String((await database.pool.query(`SELECT 'JUDGE:review:' || node.node_id::text AS site FROM core.node AS node
        JOIN ledger.ledger_entry AS said ON said.run_id=node.run_id AND said.raw_artifact_ref::text=node.provenance_ref::text
      WHERE node.run_id=$1 AND said.call_site_key='JUDGE:root:secondary' AND said.action_kind='MODEL_CALL'`, [debate.runId])).rows[0]!.site);
    const reviewer = await askedOtherwise(debate, site);
    const picked = await pickedUp(debate, opts, TARGETS.filter((target) => target.providerRef === reviewer).map((target) => target.model));
    const now = picked.after.filter((call) => call.site.startsWith("JUDGE:review:"));
    expect(now.map((call) => [call.site, call.ok])).toEqual([[site, true]]);
    expect([reviewer, writer.actor]).not.toContain(now[0]!.actor);
    expect(picked.pointsBefore.filter((kept) => !picked.pointsAfter.includes(kept))).toEqual([]);
  }, 900_000);
});

describe("the points nobody could judge", () => {
  // Every point's review cannot tell, so each path has its own looked into, by an AI that neither wrote nor reviewed it.
  const untold = (request: GateRequest, chat: string) => request.kind === "REVIEW" && requestedReviewEdges(chat).length > 0
    ? { content: withRequestDerivedBearings(reviewArtifact("cannot-assess", ["The reviewer could not tell whether this point holds."]), chat) } : null;
  const lookedInto = (calls: readonly Call[]) => calls.filter((call) => call.ok && call.site.startsWith("VERDICT:investigate:"));
  const modelOf = (actor: string): string => TARGETS.find((target) => target.providerRef === actor)!.model;

  it("whoever looked into a point keeps it, though it is away", async () => {
    const opts = optionsOf("places-looked-into", { before: untold });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    const looked = lookedInto(await callsOf(debate.runId));
    expect(looked.length).toBeGreaterThan(0);
    allKept(await pickedUp(debate, opts, [modelOf(looked[0]!.actor)]));
  }, 900_000);

  it("one that is away and has no answer for what is asked now gives its place to another, once", async () => {
    const opts = optionsOf("places-looked-into-anew", { before: untold });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, { kind: "PATH_OUTCOME_WRITER", nth: 1 });
    const looked = lookedInto(await callsOf(debate.runId))[0]!;
    await askedOtherwise(debate, looked.site);
    const picked = await pickedUp(debate, opts, [modelOf(looked.actor)]);
    const now = picked.after.filter((call) => call.site === looked.site);
    expect(now.map((call) => call.ok)).toEqual([true]);
    expect(now[0]!.actor).not.toBe(looked.actor);
    expect(picked.boughtAgain.filter((call) => !call.startsWith("PATH_OUTCOME:") && !call.startsWith(`${looked.site}|`))).toEqual([]);
  }, 900_000);
});

const THING: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A plan I can follow",
  result: true, brief: "A plan for the quay with each step in order." }] }) as PurposeLines;
/** Every tester finds something, so the answer is repaired. */
const FAULT_FOUND = (request: GateRequest) => request.kind !== "END_GAME_ATTACK" ? null
  : { content: JSON.stringify({ found: "The second step has no measure.", why: "Nobody can follow it as it is.", fix: "Say how long the second step takes.", line: "L1" }) };

describe("the answers after the arguing", () => {
  for (const [name, away] of [["its writer", [HAIKU]], ["its checker", [GLM]], ["the writer and the checker", [HAIKU, GLM]]] as const) {
    it(`a thing asked for, written and checked, without ${name}: who wrote, tested and checked is not asked again`, async () => {
      const opts = optionsOf(`places-thing-${String(away.length)}-${shortOf(away[0])}`, { purposeLines: THING, endGameAttackers: 2 });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      // The copy is lost at the answer's repair.
      await lostAfterSomeCalls(world, debate, { ...opts, before: FAULT_FOUND }, "END_GAME_REPAIR");
      const picked = await pickedUp(debate, opts, away);
      expect(picked.before.filter((call) => call.ok && call.site.startsWith("ENDGAME")).length).toBeGreaterThan(0);
      expect(picked.before.some((call) => call.ok && call.site.startsWith("COMPOSER:"))).toBe(true);
      allKept(picked);
    }, 900_000);
  }
});

describe("an answer written while the usual writer or checker was away", () => {
  for (const [name, model] of [["writer", HAIKU], ["checker", GLM]] as const) {
    it(`the ${name} is back while the main answer is repaired: whoever wrote and checked it keeps that place`, async () => {
      const opts = optionsOf(`places-main-${name}-back`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      // Its check objects, and the copy is lost while it is written the second time.
      await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [model]: GONE },
        before: (request) => request.kind === "REPORT_ANSWER_CHECK" ? { content: OBJECTION } : null }, { kind: "REPORT_ANSWER", nth: 2 });
      const picked = await pickedUp(debate, opts);
      for (const step of ["COMPOSER:", "POST_COMPOSE_R9:"]) expect(picked.before.some((call) => call.ok && call.site.startsWith(step))).toBe(true);
      allKept(picked);
    }, 900_000);

    it(`the ${name} is back while a thing asked for is tested: whoever wrote, checked and tested it keeps that place`, async () => {
      const opts = optionsOf(`places-thing-${name}-back`, { purposeLines: THING, endGameAttackers: 2 });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [model]: GONE }, before: FAULT_FOUND }, "END_GAME_REPAIR");
      const picked = await pickedUp(debate, opts);
      expect(picked.before.some((call) => call.ok && call.site.startsWith("ENDGAME"))).toBe(true);
      allKept(picked);
    }, 900_000);
  }
});

/** Each company grades otherwise, so a point is a close call, and a voice left out shows in its number. */
const GRADES: Readonly<Record<string, number>> = { [HAIKU]: 0.9, [GLM]: 0.7, [DEEPSEEK]: 0.55, [MIMO]: 0.35, [QWEN]: 0.2 };
const DISAGREEING = (request: GateRequest, chat: string): GateOverride | null => {
  const grade = GRADES[request.model];
  if (request.kind !== "PANEL" || grade === undefined) return null;
  const nodes = groupedNodesOf(chat);
  const graded = {
    steelman: { summary: "The point holds as far as it goes.", fidelity: 1 },
    critic: { summary: "It may fail in winter.", counterargumentStrength: 1 - grade, basis: "PLAUSIBLE_COUNTER" },
    evidence: { quality: grade, relevance: grade }, context: { fit: grade, ambiguityFlags: [] }, fallacy: { severity: 0, fatalFlags: [] } };
  return { content: JSON.stringify(nodes === null ? graded : { assessments: nodes.map((node) => ({ node: node.id, ...graded })) }) };
};
/** As `admittedPathsRun`, for a debate whose person chose more rounds for the points that need them. */
async function withExtraRounds(opts: PathsDebateOptions): Promise<AdmittedRun> {
  const settings = { ...PATHS_SETTINGS, scrutiny: "deep" } as DebateShapeSettings;
  const shapeV2 = resolveDebateShapeV2(debateShapePolicyStartValues(), "plus", { ...settings, paths: 3, pathsSource: "MENU" }, 5);
  const { length, engine } = newGradingReceipt({ makers: 5, mapOpening: false, plan: "plus", answerLength: PATHS_SETTINGS.answerLength });
  const debate = await harness.admittedRun(opts.label, { panelRefs: opts.panelRefs!, depth: 1, shapeV2, settings, length, engine, owner: opts.owner, question: opts.question! });
  expect(await new PostgresStartPathsStore(database.pool).recordStartPaths(storedPathsOf(debate.runId, 3))).toBe("RECORDED");
  return debate;
}

describe("graders that disagree", () => {
  /** Who wrote the points that were a close call, those that more AIs graded than a point's own panel (`panel`) holds, each AI once, by model. */
  const closeCallWriters = async (runId: string, panel: number): Promise<readonly string[]> => {
    const calls = (await callsOf(runId)).filter((call) => call.ok);
    const graders = new Map<string, number>();
    for (const call of calls) if (call.site.startsWith("PANEL:")) graders.set(placeOf(call.site, call.actor), (graders.get(placeOf(call.site, call.actor)) ?? 0) + 1);
    // How many of a debate's points are a close call follows its own number: some, or every one.
    expect(Math.max(...graders.values())).toBeGreaterThan(panel);
    const writers = calls.filter((call) => call.site.startsWith("JUDGE:") && (graders.get(`PANEL:${placeOf(call.site, call.actor)}`) ?? 0) > panel).map((call) => call.actor);
    return TARGETS.filter((target) => writers.includes(target.providerRef)).map((target) => target.model);
  };
  for (const [name, count] of [["nobody away", 0], ["who wrote one of them away", 1], ["who wrote two of them away", 2], ["who wrote three of them away", 3]] as const) {
    it(`${name}: every point keeps its grades, those of its close call too, and its number`, async () => {
      // The turns of the graders follow the debate's own number, so three debates.
      for (const at of [1, 2, 3]) {
        const opts = optionsOf(`places-disagree-${String(count)}-${String(at)}`, { before: DISAGREEING });
        const { debate, shape } = await admittedPathsRun(harness, database.pool, opts);
        await lostAfterSomeCalls(world, debate, opts, LATE);
        allKept(await pickedUp(debate, opts, (await closeCallWriters(debate.runId, shape.graders)).slice(0, count)));
      }
    }, 900_000);
  }

  it("an AI that was away at the start is back: every point keeps its grades and its number", async () => {
    for (const model of [HAIKU, MIMO, QWEN]) {
      const opts = optionsOf(`places-disagree-back-${shortOf(model)}`, { before: DISAGREEING });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [model]: GONE } }, LATE);
      allKept(await pickedUp(debate, opts));
    }
  }, 900_000);

  it("graded a path at a time, with one or two away: the grades and the numbers stay", async () => {
    for (const at of [1, 2, 3]) {
      const opts = optionsOf(`places-disagree-grouped-${String(at)}`, { before: DISAGREEING, panelScoring: "PER_PATH" });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, opts, LATE);
      allKept(await pickedUp(debate, opts, at === 3 ? [MIMO] : [GLM, DEEPSEEK].slice(0, at)));
    }
  }, 900_000);

  it("with more rounds for the points that need them: the same points need them, and nothing is argued again", async () => {
    const opts = optionsOf("places-disagree-rounds", { before: DISAGREEING });
    const debate = await withExtraRounds(opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    allKept(await pickedUp(debate, opts, [HAIKU, GLM]));
  }, 900_000);
});

const PATH_OBJECTION = JSON.stringify({ satisfied: false, problem: "It calls the winter question settled.", part: "summary" });
const PATH_OBJECTS = (request: GateRequest): GateOverride | null => request.kind === "PATH_OUTCOME_CHECKER" ? { content: PATH_OBJECTION } : null;
const ANSWER_OBJECTS = (request: GateRequest): GateOverride | null => request.kind === "REPORT_ANSWER_CHECK" ? { content: OBJECTION } : null;
const refOf = (model: string): string => TARGETS.find((target) => target.model === model)!.providerRef;

const answeredAt = (calls: readonly Call[], step: string): readonly Call[] => calls.filter((call) => call.ok && call.site.startsWith(step));
/**
 * The step of an answer a call is for, whoever takes it: a check by a stand-in is the check, a main answer's third and fourth rounds its first
 * two, by a stand-in, and a page's reading or a plan by the runner-up is that reading or plan.
 */
const roundOf = (call: Call): string => `${call.subject}|${call.site.replace(/(?::backup|:seat:runnerUp)$/iu, "").replace(/^COMPOSER:SYNTHESIZER:RETRY:3$/u, "COMPOSER:SYNTHESIZER:INITIAL:1")
  .replace(/^COMPOSER:SYNTHESIZER:RETRY:4$/u, "COMPOSER:SYNTHESIZER:RETRY:2").replace(/^POST_COMPOSE_R9:EVALUATOR:([34])$/u, (_, round) => `POST_COMPOSE_R9:EVALUATOR:${String(Number(round) - 2)}`)}`;

describe("whoever wrote an answer is away, and what it wrote cannot stand as it is", () => {
  for (const away of [[HAIKU], [HAIKU, GLM], [HAIKU, GLM, MIMO]] as const) {
    it(`a later release asks for the paths' answers in other words, without ${away.map(shortOf).join(" and ")}: every path gets its answer from an AI that is there`, async () => {
      const opts = optionsOf(`places-path-release-${String(away.length)}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, reword: olderReleaseWording }, { kind: "PATH_OUTCOME_WRITER", nth: 1 });
      await pickedUp(debate, opts, away);
      expect(await pathStates(debate.runId)).toEqual(["READY", "READY", "READY"]);
    }, 900_000);
  }

  it("a later release asks for the thing in other words, and its writer and two of its testers are away: whoever is there writes it", async () => {
    const opts = optionsOf("places-thing-release", { purposeLines: THING, endGameAttackers: 3 });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, reword: olderReleaseWording, before: FAULT_FOUND }, "END_GAME_REPAIR");
    const testers = [...new Set((await callsOf(debate.runId)).filter((call) => call.ok && call.site.startsWith("ENDGAME:")).map((call) => call.actor))];
    expect(testers).toHaveLength(3);
    // Those asked first in another's place are the ones that are away.
    const inTurn = cheapestFirst(TARGETS.filter((target) => testers.includes(target.providerRef)), (target) => target.model).map((target) => target.model);
    await pickedUp(debate, opts, [HAIKU, ...inTurn.slice(0, 2)]);
    expect(await new PostgresPathResultsRepository(database.pool).readEndGame(debate.runId, "first")).not.toBeNull();
  }, 900_000);

  // Two AIs at most are asked in its checker's place, so one that is away must not use one of those turns up.
  it("a thing asked for waits for its second check, its checker gives none, and two of its testers are away: the one left checks it", async () => {
    const opts = optionsOf("places-thing-unchecked", { purposeLines: THING, endGameAttackers: 3 });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, before: FAULT_FOUND }, "END_GAME_REPAIR");
    const testers = (await callsOf(debate.runId)).filter((call) => call.ok && call.site.startsWith("ENDGAME:")).map((call) => call.actor);
    expect(new Set(testers)).toEqual(new Set([GLM, DEEPSEEK, QWEN].map(refOf)));
    const picked = await pickedUp(debate, { ...opts, before: (request) => request.kind === "END_GAME_CHECK" && request.model === GLM ? { unbilled: true } : null },
      [DEEPSEEK, QWEN]);
    allKept(picked);
    expect(answeredAt(picked.after, "POST_COMPOSE_R9:").map((call) => call.actor)).toEqual([refOf(MIMO)]);
  }, 900_000);

  it("a path's answer has a known problem: another AI, never the checker's, corrects it, and the answer is checked again", async () => {
    const opts = optionsOf("places-path-corrected");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, before: PATH_OBJECTS }, "PATH_OUTCOME_CHECKER");
    const picked = await pickedUp(debate, opts, [HAIKU]);
    const corrected = picked.after.filter((call) => call.ok && /^PATH_OUTCOME:WRITER:\d+:2$/u.test(call.site));
    expect(corrected.length).toBeGreaterThan(0);
    for (const call of corrected) expect([refOf(HAIKU), refOf(GLM)]).not.toContain(call.actor);
    expect(await pathStates(debate.runId)).toEqual(["READY", "READY", "READY"]);
    allKept(picked);
  }, 900_000);

  it("the main answer has a known problem: another AI, never the checker's, corrects it, and the answer is checked again", async () => {
    const opts = optionsOf("places-main-corrected");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, before: ANSWER_OBJECTS }, "REPORT_ANSWER_CHECK");
    const picked = await pickedUp(debate, opts, [HAIKU]);
    const corrected = picked.after.filter((call) => call.ok && call.site === "COMPOSER:SYNTHESIZER:RETRY:2");
    expect(corrected).toHaveLength(1);
    expect([refOf(HAIKU), refOf(GLM)]).not.toContain(corrected[0]!.actor);
    expect(picked.after.filter((call) => call.ok && call.site === "POST_COMPOSE_R9:EVALUATOR:2")).toHaveLength(1);
    allKept(picked);
  }, 900_000);

  it("a thing asked for has a known problem: another AI, never the checker's, corrects it, and it is read once more", async () => {
    const opts = optionsOf("places-thing-corrected", { purposeLines: THING, endGameAttackers: 2 });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, before: FAULT_FOUND }, "END_GAME_ATTACK");
    const picked = await pickedUp(debate, { ...opts, before: FAULT_FOUND }, [HAIKU]);
    const corrected = picked.after.filter((call) => call.ok && call.site === "COMPOSER:SYNTHESIZER:RETRY:2");
    expect(corrected).toHaveLength(1);
    expect([refOf(HAIKU), refOf(GLM)]).not.toContain(corrected[0]!.actor);
    expect(picked.after.filter((call) => call.ok && call.site === "POST_COMPOSE_R9:EVALUATOR:2")).toHaveLength(1);
    allKept(picked);
  }, 900_000);
});

describe("another AI corrected an answer, and its writer is back", () => {
  for (const [name, more, objects, lost, next] of [
    ["a path's answer", {}, PATH_OBJECTS, "PATH_OUTCOME_CHECKER", "PATH_OUTCOME_WRITER"],
    ["the main answer", {}, ANSWER_OBJECTS, "REPORT_ANSWER_CHECK", "REPORT_ANSWER"],
    ["a thing asked for", { purposeLines: THING, endGameAttackers: 2 }, FAULT_FOUND, "END_GAME_ATTACK", "END_GAME_REPAIR"]
  ] as const) {
    it(`${name}: the correction stands, and nobody is asked for it again`, async () => {
      const opts = optionsOf(`places-corrected-back-${shortOf(name)}`, more);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: objects }, lost);
      await lostAfterSomeCalls(world, debate, { ...opts, ...(objects === FAULT_FOUND ? { before: FAULT_FOUND } : {}), probeScripts: { [HAIKU]: GONE } }, next);
      const corrections = (await callsOf(debate.runId)).filter((call) => call.ok && /^(?:PATH_OUTCOME:WRITER:\d+:2|COMPOSER:SYNTHESIZER:RETRY:2)$/u.test(call.site));
      expect(corrections.length).toBeGreaterThan(0);
      allKept(await pickedUp(debate, { ...opts, ...(objects === FAULT_FOUND ? { before: FAULT_FOUND } : {}) }));
    }, 900_000);
  }
});

describe("the main answer was asked for in other words, and another AI wrote it while its writer was away", () => {
  it("the writer is back: the newer text stands, and nobody writes a third one", async () => {
    const opts = optionsOf("places-main-release-back");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, "REPORT_ANSWER");
    await askedOtherwise(debate, "COMPOSER:SYNTHESIZER:INITIAL:1");
    await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [HAIKU]: GONE } }, "REPORT_ANSWER");
    expect(answeredAt(await callsOf(debate.runId), "COMPOSER:")).toHaveLength(2);
    const picked = await pickedUp(debate, opts);
    expect(answeredAt(picked.after, "COMPOSER:")).toEqual([]);
  }, 900_000);
});

/** The AIs answer nothing of these kinds. */
const silentAt = (models: readonly string[], kinds: readonly GateRequest["kind"][], otherwise: (request: GateRequest) => GateOverride | null = () => null) =>
  (request: GateRequest): GateOverride | null => models.includes(request.model) && kinds.includes(request.kind) ? { unbilled: true } : otherwise(request);
/** Nothing an earlier copy was answered at `step` is asked again, of anybody, and the person pays each of those answers, once. */
async function handedBack(debate: AdmittedRun, picked: Picked, step: RegExp): Promise<void> {
  const answered = picked.before.filter((call) => call.ok && step.test(call.site));
  expect(answered.length).toBeGreaterThan(0);
  const steps = new Set(answered.map(roundOf));
  expect(picked.after.filter((call) => call.ok && step.test(call.site) && steps.has(roundOf(call))).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
  expect(picked.boughtAgain).toEqual([]);
  expect((await callsOf(debate.runId)).filter((call) => call.ok && (call.charged !== 1 || call.waived > 0) && !call.site.startsWith("STORY:")).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
}
/** No step among these calls is paid by the person twice, whoever answered it and in whichever seat. */
function paidOnce(calls: readonly Call[]): void {
  const paid = calls.filter((call) => call.ok && call.charged > 0 && call.waived === 0).map(roundOf);
  expect(paid.filter((step, at) => paid.indexOf(step) !== at)).toEqual([]);
}
/** Nobody checked a text of an answer that its own AI wrote. */
async function nobodyCheckedItself(debate: AdmittedRun): Promise<void> {
  const calls = (await callsOf(debate.runId)).filter((call) => call.ok);
  const wrote = new Set(calls.filter((call) => /^(?:COMPOSER:|PATH_OUTCOME:WRITER:)/u.test(call.site)).map((call) => `${call.subject}|${/^PATH_OUTCOME:WRITER:(\d+)/u.exec(call.site)?.[1] ?? ""}|${call.actor}`));
  expect(calls.filter((call) => /^(?:POST_COMPOSE_R9:EVALUATOR:|PATH_OUTCOME:CHECKER:)/u.test(call.site)
    && wrote.has(`${call.subject}|${/^PATH_OUTCOME:CHECKER:(\d+)/u.exec(call.site)?.[1] ?? ""}|${call.actor}`)).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
}
const namesOf = (models: readonly string[]): string => models.length === 0 ? "everybody is back" : `away: ${models.map(shortOf).join(" and ")}`;
const EVERYBODY = [HAIKU, GLM, DEEPSEEK, MIMO, QWEN];
const ANSWER_STEPS = /^(?:COMPOSER:|POST_COMPOSE_R9:|PATH_OUTCOME:|ENDGAME:)/u;

describe("an AI stopped answering in the middle of an answer", () => {
  const THING_ASKED = { purposeLines: THING, endGameAttackers: 2 };
  for (const [name, more, silent, kind, otherwise, lost, step] of [
    ["the main answer's writer", {}, HAIKU, "REPORT_ANSWER", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 4 }, "COMPOSER:"],
    ["the main answer's writer, before any check of it", {}, HAIKU, "REPORT_ANSWER", ANSWER_OBJECTS, "REPORT_ANSWER_CHECK", "COMPOSER:"],
    ["the main answer's checker", {}, GLM, "REPORT_ANSWER_CHECK", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 2 }, "POST_COMPOSE_R9:"],
    ["a path's writer", {}, HAIKU, "PATH_OUTCOME_WRITER", undefined, { kind: "PATH_OUTCOME_CHECKER", nth: 1 }, "PATH_OUTCOME:WRITER:"],
    ["a path's checker", {}, GLM, "PATH_OUTCOME_CHECKER", PATH_OBJECTS, { kind: "PATH_OUTCOME_WRITER", nth: 4 }, "PATH_OUTCOME:CHECKER:"],
    ["the writer of a thing asked for", THING_ASKED, HAIKU, "END_GAME_WRITE", FAULT_FOUND, "END_GAME_REPAIR", "COMPOSER:"],
    ["the checker of a thing asked for", THING_ASKED, GLM, "END_GAME_CHECK", FAULT_FOUND, "END_GAME_REPAIR", "POST_COMPOSE_R9:"]
  ] as const) for (const gone of [[], [silent], ...EVERYBODY.filter((model) => model !== silent).map((model) => [silent, model])]) {
    it(`${name}, ${namesOf(gone)}: whoever stood in keeps the place, and nobody is asked for it again`, async () => {
      const opts = optionsOf(`places-silent-${shortOf(name)}-${gone.map(shortOf).join("-")}`, more);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: silentAt([silent], [kind], otherwise) }, lost);
      expect(answeredAt(await callsOf(debate.runId), step).length).toBeGreaterThan(0);
      const picked = await pickedUp(debate, opts, gone);
      await handedBack(debate, picked, ANSWER_STEPS);
      allKept(picked);
      await nobodyCheckedItself(debate);
    }, 900_000);
  }

  for (const gone of [[], [HAIKU], [GLM], [HAIKU, GLM], [HAIKU, GLM, MIMO], [HAIKU, GLM, QWEN]])
    it(`the main answer's writer and its checker, ${namesOf(gone)}: both answers given in their place are used, and the correction is checked`, async () => {
      const opts = optionsOf(`places-silent-both-${gone.map(shortOf).join("-")}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: silentAt([HAIKU, GLM], ["REPORT_ANSWER", "REPORT_ANSWER_CHECK"], ANSWER_OBJECTS) }, { kind: "REPORT_ANSWER", nth: 4 });
      const picked = await pickedUp(debate, opts, gone);
      await handedBack(debate, picked, ANSWER_STEPS);
      await nobodyCheckedItself(debate);
      expect(answeredAt(picked.after, "POST_COMPOSE_R9:EVALUATOR:")).toHaveLength(1);
    }, 900_000);

  for (const gone of [[HAIKU], [HAIKU, GLM], [HAIKU, DEEPSEEK], [HAIKU, MIMO]])
    it(`the main answer's writer, then who stood in was away while another AI corrected, and is back, ${namesOf(gone)}: the correction stands`, async () => {
      const opts = optionsOf(`places-silent-corrected-${gone.map(shortOf).join("-")}`);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: silentAt([HAIKU], ["REPORT_ANSWER"], ANSWER_OBJECTS) }, "REPORT_ANSWER_CHECK");
      const wrote = answeredAt(await callsOf(debate.runId), "COMPOSER:SYNTHESIZER:RETRY:3")[0]!.actor;
      const model = TARGETS.find((target) => target.providerRef === wrote)!.model;
      await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [HAIKU]: GONE, [model]: GONE }, before: ANSWER_OBJECTS }, "REPORT_ANSWER");
      await handedBack(debate, await pickedUp(debate, opts, gone), ANSWER_STEPS);
    }, 900_000);

  // Its replies are read, charged and of no use, so they count as failed tries.
  const spoiled = (silent: string, kind: GateRequest["kind"], otherwise: (request: GateRequest) => GateOverride | null) =>
    (request: GateRequest): GateOverride | null => request.model === silent && request.kind === kind ? { content: "not an answer" } : otherwise(request);
  for (const [name, more, silent, kind, otherwise, lost] of [
    ["the main answer's writer", {}, HAIKU, "REPORT_ANSWER", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 4 }],
    ["the main answer's checker", {}, GLM, "REPORT_ANSWER_CHECK", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 2 }],
    ["the writer of a thing asked for", THING_ASKED, HAIKU, "END_GAME_WRITE", FAULT_FOUND, "END_GAME_REPAIR"],
    ["the checker of a thing asked for", THING_ASKED, GLM, "END_GAME_CHECK", FAULT_FOUND, "END_GAME_REPAIR"]
  ] as const) it(`${name} answered nothing of use: the person pays what a debate that was never lost costs, whether that AI is back or away`, async () => {
    const paid: string[][] = [];
    for (const copies of ["never lost", "back", "away"] as const) {
      const opts = optionsOf(`places-paid-${shortOf(name)}`, { ...more, before: otherwise });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      const failing = { ...opts, before: spoiled(silent, kind, otherwise) };
      if (copies !== "never lost") await lostAfterSomeCalls(world, debate, failing, lost);
      if (copies === "never lost") {
        const { gates, composed } = await composedPathsRunner(harness, debate, failing);
        expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
      } else await handedBack(debate, await pickedUp(debate, opts, copies === "away" ? [silent] : []), ANSWER_STEPS);
      paid.push((await callsOf(debate.runId)).filter((call) => call.charged > 0 && call.waived === 0 && /^(?:COMPOSER:|POST_COMPOSE_R9:|ENDGAME:)/u.test(call.site))
        .map((call) => `${roundOf(call).split("|")[1]!}${call.ok ? "" : " failed"}`).sort());
    }
    expect(paid[0]!.filter((call) => call.endsWith(" failed")).length).toBeGreaterThan(0);
    expect(paid[1]).toEqual(paid[0]);
    expect(paid[2]).toEqual(paid[0]);
  }, 900_000);

  for (const [name, silent, kind, lost] of [["the planner of the web's reading", HAIKU, "WEB_DIG_PLAN", { kind: "WEB_READ_TOP", nth: 1 }], ["a reader of the best pages", DEEPSEEK, "WEB_READ_TOP", { kind: "WEB_READ_TOP", nth: 6 }]] as const)
    for (const release of [{}, { reword: olderReleaseWording }] as const) for (const gone of [[], [silent]])
      it(`${name}, ${namesOf(gone)}${"reword" in release ? ", and a later release asks in other words" : ""}: what was planned and read in its place is used, and paid once`, async () => {
      // An AI that is away takes part only where it answered something before, so debates are begun until the silent one had.
      for (let at = 1; ; at += 1) {
        expect(at, "the silent AI never answered anything").toBeLessThan(12);
        const opts = optionsOf(`places-silent-web-${shortOf(kind)}-${gone.map(shortOf).join("-")}-${String(at)}${"reword" in release ? "-release" : ""}`, { web: { webPlan: "PLUS", planSearch: true } });
        const { debate } = await admittedPathsRun(harness, database.pool, opts);
        await lostAfterSomeCalls(world, debate, { ...opts, ...release, before: silentAt([silent], [kind]) }, lost);
        const calls = (await callsOf(debate.runId)).filter((call) => call.ok);
        expect(calls.some((call) => call.site.endsWith(":seat:runnerUp"))).toBe(true);
        if (!calls.some((call) => call.actor === refOf(silent))) continue;
        const picked = await pickedUp(debate, opts, gone);
        if (!("reword" in release)) await handedBack(debate, picked, /^WEB:/u);
        else {
          // The plans stand. The second and third reader of a path are one step, whose readings stand only when both were read before; else both
          // read again, and the site pays what was read.
          expect(answeredAt(picked.before, "WEB:plan").length).toBeGreaterThan(0);
          expect(answeredAt(picked.after, "WEB:plan")).toEqual([]);
          paidOnce((await callsOf(debate.runId)).filter((call) => call.site.startsWith("WEB:")));
        }
        return;
      }
    }, 900_000);
});

/** Who writes and who checks an answer whose usual writer is away: drawn when a debate is admitted, so each order is tried by name. */
const drawn = (writer: string, checker: string): RotatedRoles => Object.freeze({ ...INCIDENT_PIN, answerWriter: rotationPick(refOf(writer)), answerChecker: rotationPick(refOf(checker)) });
const ORDERS = [[GLM, QWEN], [DEEPSEEK, GLM], [MIMO, DEEPSEEK], [QWEN, MIMO], [HAIKU, DEEPSEEK]] as const;

describe("a path's answer was written by one AI and checked by another, and the usual writer and the one that wrote are away", () => {
  for (const [who, silent] of [["the usual checker", [HAIKU]], ["another AI in the checker's place", [HAIKU, GLM]]] as const) for (const objects of [false, true]) for (const [writer, checker] of ORDERS)
    it(`checked by ${who}${objects ? ", which objected, and corrected" : ""}, and ${shortOf(writer)} is drawn to write now and ${shortOf(checker)} to check: every text and check stands, and nobody is asked for one again`, async () => {
      const opts = optionsOf(`places-path-checked-${String(silent.length)}-${objects ? "objected-" : ""}${shortOf(writer)}`, { pin: drawn(writer, checker) });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: silentAt(silent, ["PATH_OUTCOME_WRITER", "PATH_OUTCOME_CHECKER"], objects ? PATH_OBJECTS : undefined) }, "REPORT_ANSWER");
      const wrote = new Set(answeredAt(await callsOf(debate.runId), "PATH_OUTCOME:WRITER:").map((call) => call.actor));
      expect(wrote.size).toBe(1);
      expect(answeredAt(await callsOf(debate.runId), "PATH_OUTCOME:CHECKER:")).toHaveLength(objects ? 6 : 3);
      await noPathStored(debate);
      const picked = await pickedUp(debate, opts, [HAIKU, ...EVERYBODY.filter((model) => wrote.has(refOf(model)))]);
      await handedBack(debate, picked, ANSWER_STEPS);
      await nobodyCheckedItself(debate);
      expect(await pathStates(debate.runId)).toEqual(Array(3).fill(objects ? "READY_WITH_RESERVATION" : "READY"));
    }, 900_000);
});

describe("another AI stood in for an answer, and a later release asks for it in other words", () => {
  for (const [name, silent] of [["writer", [HAIKU]], ["checker", [GLM]], ["writer and checker", [HAIKU, GLM]]] as const) for (const [writer, checker] of ORDERS)
    it(`the main answer's ${name}, away now, and ${shortOf(writer)} is drawn to write and ${shortOf(checker)} to check: every text and every check stands, paid once`, async () => {
      const opts = optionsOf(`places-release-main-${shortOf(name)}-${shortOf(writer)}`, { pin: drawn(writer, checker) });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      // Lost while its correction is written: by then the draft and its check are on record.
      await lostAfterSomeCalls(world, debate, { ...opts, reword: olderReleaseWording,
        before: silentAt(silent, ["REPORT_ANSWER", "REPORT_ANSWER_CHECK"], ANSWER_OBJECTS) }, { kind: "REPORT_ANSWER", nth: name === "checker" ? 2 : 4 });
      for (const step of ["COMPOSER:", "POST_COMPOSE_R9:"]) expect(answeredAt(await callsOf(debate.runId), step).length).toBeGreaterThan(0);
      const picked = await pickedUp(debate, opts, silent);
      await handedBack(debate, picked, /^(?:COMPOSER:|POST_COMPOSE_R9:)/u);
      await nobodyCheckedItself(debate);
    }, 900_000);

  // Its lines name each other, so an older release's thing is made anew as a whole: the site pays what was made before.
  for (const [name, silent, kind] of [["writer", HAIKU, "END_GAME_WRITE"], ["checker", GLM, "END_GAME_CHECK"]] as const) for (const [writer, checker] of ORDERS.slice(0, 4))
    it(`the ${name} of a thing asked for, away now, and ${shortOf(writer)} is drawn to write and ${shortOf(checker)} to check: it is made anew, and the person pays each step once`, async () => {
      const opts = optionsOf(`places-release-thing-${name}-${shortOf(writer)}`, { pin: drawn(writer, checker), purposeLines: THING, endGameAttackers: 2 });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, reword: olderReleaseWording, before: silentAt([silent], [kind], FAULT_FOUND) }, "END_GAME_REPAIR");
      const picked = await pickedUp(debate, { ...opts, before: FAULT_FOUND }, [silent]);
      const made = (calls: readonly Call[]) => calls.filter((call) => call.ok && /^(?:COMPOSER:|POST_COMPOSE_R9:|ENDGAME:)/u.test(call.site));
      expect(made(picked.before).length).toBeGreaterThan(0);
      const calls = made(await callsOf(debate.runId));
      const older = new Set(made(picked.before).map((call) => call.sequence));
      expect(calls.filter((call) => call.charged !== 1 || (call.waived > 0) !== older.has(call.sequence)).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
      paidOnce(calls);
      expect(await new PostgresPathResultsRepository(database.pool).readEndGame(debate.runId, "first")).not.toBeNull();
    }, 900_000);
});

describe("a debate of one company whose AIs stopped answering one after another", () => {
  const COMPANYS_OWN = ["preview:deepseek-v4-1-flash-1017", "preview:deepseek-v4-1-flash"] as const;
  const OTHERS = [HAIKU, MIMO, QWEN].map((name) => { const { providerRef, maker, model } = TARGETS.find((target) => target.model === name)!; return { providerRef, maker, model }; });
  const ONE_COMPANY: Partial<PathsDebateOptions> = { panelRefs: COMPANYS_OWN, oneCompany: true, otherCheckers: () => OTHERS,
    enabledModels: { deepinfra: [GLM, DEEPSEEK, "deepseek-ai/DeepSeek-V4.1-Flash", MIMO, QWEN], anthropic: [HAIKU] } };
  for (const [name, kind, objects, lost, step] of [
    ["a path's answer", "PATH_OUTCOME_CHECKER", PATH_OBJECTS, { kind: "PATH_OUTCOME_WRITER", nth: 4 }, "PATH_OUTCOME:CHECKER:"],
    ["the main answer", "REPORT_ANSWER_CHECK", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 2 }, "POST_COMPOSE_R9:EVALUATOR:"],
    ["a thing asked for", "END_GAME_CHECK", FAULT_FOUND, "END_GAME_REPAIR", "POST_COMPOSE_R9:EVALUATOR:"]
  ] as const) for (const [who, silent, gone] of [["one gave none and is back", [HAIKU], []], ["two gave none and are back", [HAIKU, MIMO], []],
    ["one gave none and is back, and who checked is away", [HAIKU], [MIMO]], ["one gave none and is away", [HAIKU], [HAIKU]],
    ["two gave none and one is away", [HAIKU, MIMO], [HAIKU]], ["two gave none and are away", [HAIKU, MIMO], [HAIKU, MIMO]]] as const) {
    it(`${name}, ${who}: whoever checked it in their place keeps it, and nobody else is asked`, async () => {
      const opts = optionsOf(`places-one-company-${shortOf(name)}-${String(silent.length)}-${gone.map(shortOf).join("-")}`,
        { ...ONE_COMPANY, ...(kind === "END_GAME_CHECK" ? { purposeLines: THING, endGameAttackers: 2 } : {}) });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: (request) =>
        request.kind === kind && silent.some((model) => model === request.model) ? { unbilled: true } : objects(request) }, lost);
      const checked = answeredAt(await callsOf(debate.runId), step);
      expect(checked.length).toBeGreaterThan(0);
      expect(checked.filter((call) => silent.some((model) => call.actor === refOf(model)))).toEqual([]);
      const picked = await pickedUp(debate, { ...opts, otherCheckers: () => OTHERS.filter((other) => !gone.some((model) => model === other.model)) }, gone);
      await handedBack(debate, picked, ANSWER_STEPS);
    }, 900_000);
  }
  for (const [name, more, kind, objects, lost] of [["the main answer", {}, "REPORT_ANSWER", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 4 }],
    ["a thing asked for", { purposeLines: THING, endGameAttackers: 2 }, "END_GAME_WRITE", FAULT_FOUND, "END_GAME_REPAIR"]] as const) {
    it(`${name}: the company's usual writer gave no text and is away, and what the other one wrote is used`, async () => {
      const opts = optionsOf(`places-one-company-writer-${shortOf(name)}`, { ...ONE_COMPANY, ...more });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, before: silentAt([DEEPSEEK], [kind], objects) }, lost);
      await handedBack(debate, await pickedUp(debate, opts, [DEEPSEEK]), ANSWER_STEPS);
    }, 900_000);
  }

  for (const gone of [[], [HAIKU], [HAIKU, QWEN], [MIMO]])
    it(`the main answer, one gave no check, ${namesOf(gone)}, and a later release asks in other words: the check and the text stand, paid once`, async () => {
      const opts = optionsOf(`places-one-company-release-${gone.map(shortOf).join("-")}`, ONE_COMPANY);
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      await lostAfterSomeCalls(world, debate, { ...opts, reword: olderReleaseWording, before: silentAt([HAIKU], ["REPORT_ANSWER_CHECK"], ANSWER_OBJECTS) }, { kind: "REPORT_ANSWER", nth: 2 });
      expect(answeredAt(await callsOf(debate.runId), "POST_COMPOSE_R9:EVALUATOR:").map((call) => call.actor)).toEqual([refOf(MIMO)]);
      const picked = await pickedUp(debate, { ...opts, otherCheckers: () => OTHERS.filter((other) => !gone.some((model) => model === other.model)) }, gone);
      await handedBack(debate, picked, /^(?:COMPOSER:|POST_COMPOSE_R9:)/u);
    }, 900_000);

  const OTHER_MODEL = "deepseek-ai/DeepSeek-V4.1-Flash";
  for (const [name, kind, objects, lost, checks, second] of [
    ["a path's answer", "PATH_OUTCOME_CHECKER", PATH_OBJECTS, { kind: "PATH_OUTCOME_WRITER", nth: 4 }, "PATH_OUTCOME:CHECKER:", /^PATH_OUTCOME:CHECKER:\d+:2(?::BACKUP)?$/iu],
    ["the main answer", "REPORT_ANSWER_CHECK", ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 2 }, "POST_COMPOSE_R9:EVALUATOR:", /^POST_COMPOSE_R9:EVALUATOR:2(?::BACKUP)?$/iu],
    ["a thing asked for", "END_GAME_CHECK", FAULT_FOUND, "END_GAME_REPAIR", "POST_COMPOSE_R9:EVALUATOR:", /^POST_COMPOSE_R9:EVALUATOR:2(?::BACKUP)?$/iu]
  ] as const) for (const [whose, silent] of [["the company's other model", [HAIKU, MIMO, QWEN]], ["the writer's own model", [HAIKU, MIMO, QWEN, OTHER_MODEL]]] as const)
    for (const [now, still] of [["the others are back", []], ["the others are back and the first of them gives none again", [HAIKU]]] as const)
      it(`${name}, checked by ${whose} while the others gave none, and ${now}: its check is used, and another company checks the corrected text`, async () => {
        const opts = optionsOf(`places-one-company-own-${shortOf(name)}-${String(silent.length)}-${String(still.length)}`,
          { ...ONE_COMPANY, ...(kind === "END_GAME_CHECK" ? { purposeLines: THING, endGameAttackers: 2 } : {}) });
        const answering = (models: readonly string[]) => (request: GateRequest): GateOverride | null =>
          request.kind === kind && models.includes(request.model) ? { unbilled: true } : objects(request);
        const { debate } = await admittedPathsRun(harness, database.pool, opts);
        await lostAfterSomeCalls(world, debate, { ...opts, before: answering(silent) }, lost);
        const checked = answeredAt(await callsOf(debate.runId), checks);
        expect(checked.length).toBeGreaterThan(0);
        const others = OTHERS.map((other) => other.providerRef);
        expect(checked.filter((call) => others.includes(call.actor))).toEqual([]);
        const picked = await pickedUp(debate, { ...opts, before: answering(still) });
        await handedBack(debate, picked, ANSWER_STEPS);
        const corrected = picked.after.filter((call) => call.ok && second.test(call.site));
        expect(corrected.length).toBeGreaterThan(0);
        expect(corrected.filter((call) => !others.includes(call.actor)).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
      }, 900_000);

  for (const [name, more, objects, lost, checks, second] of [
    ["a path's answer", {}, PATH_OBJECTS, { kind: "PATH_OUTCOME_WRITER", nth: 4 }, "PATH_OUTCOME:CHECKER:", /^PATH_OUTCOME:CHECKER:\d+:2(?::BACKUP)?$/iu],
    ["the main answer", {}, ANSWER_OBJECTS, { kind: "REPORT_ANSWER", nth: 2 }, "POST_COMPOSE_R9:EVALUATOR:", /^POST_COMPOSE_R9:EVALUATOR:2(?::BACKUP)?$/iu],
    ["a thing asked for", { purposeLines: THING, endGameAttackers: 2 }, FAULT_FOUND, "END_GAME_REPAIR", "POST_COMPOSE_R9:EVALUATOR:", /^POST_COMPOSE_R9:EVALUATOR:2(?::BACKUP)?$/iu]
  ] as const) for (const release of name === "the main answer" ? [{}, { reword: olderReleaseWording }] : [{}])
    it(`${name}, checked within the company while nobody else was there, and the others are there now${"reword" in release ? " and a later release asks in other words" : ""}: its check is used, and another company checks the corrected text`, async () => {
    const opts = optionsOf(`places-one-company-alone-${shortOf(name)}${"reword" in release ? "-release" : ""}`, { ...ONE_COMPANY, ...more, before: objects });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, ...release, otherCheckers: () => [] }, lost);
    const others = OTHERS.map((other) => other.providerRef);
    const checked = answeredAt(await callsOf(debate.runId), checks);
    expect(checked.length).toBeGreaterThan(0);
    expect(checked.filter((call) => others.includes(call.actor))).toEqual([]);
    const picked = await pickedUp(debate, opts);
    await handedBack(debate, picked, "reword" in release ? /^(?:COMPOSER:|POST_COMPOSE_R9:)/u : ANSWER_STEPS);
    const corrected = picked.after.filter((call) => call.ok && second.test(call.site));
    expect(corrected.length).toBeGreaterThan(0);
    expect(corrected.filter((call) => !others.includes(call.actor)).map((call) => `${call.site}|${call.actor}`)).toEqual([]);
  }, 900_000);

  it("a path's answer, two AIs stood in, one for each text, and the copy ended before the path was stored: both checks are used, and nobody is asked for them again", async () => {
    // How far the paths are when the copy is lost follows their timing, so debates are begun until one path has both checks.
    for (let at = 1; ; at += 1) {
      expect(at, "no path was checked by two AIs in another's place").toBeLessThan(7);
      const opts = optionsOf(`places-one-company-two-stand-ins-${String(at)}`, { ...ONE_COMPANY, before: PATH_OBJECTS });
      const { debate } = await admittedPathsRun(harness, database.pool, opts);
      const checkedOnce = new Set<string>();
      // The other company's AI that stands in is off the list once all the others are there, and checks the first text of each path alone.
      await lostAfterSomeCalls(world, debate, { ...opts, otherCheckers: () => OTHERS.filter((other) => other.model !== MIMO), before: (request, chat) => {
        if (request.kind === "PATH_OUTCOME_CHECKER" && request.model === QWEN) {
          const title = /"title":"([^"]*)"/u.exec(chat.replace(/\\+"/gu, '"'))?.[1] ?? "";
          if (checkedOnce.has(title)) return { unbilled: true };
          checkedOnce.add(title);
        }
        return silentAt([HAIKU], ["PATH_OUTCOME_CHECKER"], PATH_OBJECTS)(request);
      } }, { kind: "PATH_OUTCOME_CHECKER", nth: 7 });
      const stoodIn = (await callsOf(debate.runId)).filter((call) => call.ok && /^PATH_OUTCOME:CHECKER:\d+:\d+:BACKUP$/iu.test(call.site));
      const pathOf = (call: Call): string => call.site.split(":")[2]!;
      const both = stoodIn.find((first) => first.actor === refOf(QWEN) && stoodIn.some((second) => pathOf(second) === pathOf(first) && second.actor !== first.actor));
      if (both === undefined) continue;
      await neverStored(debate, `b${pathOf(both)}`);
      await handedBack(debate, await pickedUp(debate, opts), ANSWER_STEPS);
      return;
    }
  }, 1_800_000);

  it("another company's AI stops answering in a later copy: the reviews it gave before are used, and nobody reviews those points again", async () => {
    const opts = optionsOf("places-one-company-review", ONE_COMPANY);
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, opts, LATE);
    const reviews = answeredAt(await callsOf(debate.runId), "JUDGE:review:").filter((call) => call.actor === refOf(HAIKU));
    expect(reviews.length).toBeGreaterThan(2);
    // Its first review is for words nobody asks now, so it is asked anew there, and gives nothing any more.
    await askedOtherwise(debate, reviews[0]!.site);
    const picked = await pickedUp(debate, { ...opts, before: silentAt([HAIKU], ["REVIEW"]) });
    expect(answeredAt(picked.after, "JUDGE:review:").map((call) => call.site)).toEqual([reviews[0]!.site]);
    const kept = new Set(reviews.slice(1).map((call) => call.site));
    expect((await callsOf(debate.runId)).filter((call) => call.ok && kept.has(call.site)).map((call) => [call.actor, call.charged, call.waived])).toEqual(reviews.slice(1).map((call) => [call.actor, 1, 0]));
  }, 900_000);
});

describe("the usual checker's company wrote an answer, and the usual writer is back", () => {
  for (const [name, lost, written] of [["a path's answer", "PATH_OUTCOME_CHECKER", /^PATH_OUTCOME:WRITER:\d+:1$/u], ["the main answer", "REPORT_ANSWER", /^COMPOSER:SYNTHESIZER:INITIAL:1$/u]] as const) {
    it(`${name}: what was written stands, and another company checks it`, async () => {
      // Who of the two that are there writes follows the debate's own turn, so debates are begun until the usual checker did.
      for (let at = 1; ; at += 1) {
        expect(at, "the usual checker never wrote").toBeLessThan(12);
        const opts = optionsOf(`places-checker-wrote-${shortOf(name)}-${String(at)}`);
        const { debate } = await admittedPathsRun(harness, database.pool, opts);
        await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [HAIKU]: GONE, [DEEPSEEK]: GONE, [MIMO]: GONE } }, lost);
        const wrote = (await callsOf(debate.runId)).filter((call) => call.ok && written.test(call.site));
        if (!wrote.some((call) => call.actor === refOf(GLM))) continue;
        const picked = await pickedUp(debate, opts);
        allKept(picked);
        // Nobody checked what its own company wrote.
        const written1 = [...picked.before, ...picked.after].filter((call) => call.ok && written.test(call.site));
        for (const answer of written1) for (const check of picked.after.filter((call) => call.ok && call.subject === answer.subject
          && /^(?:PATH_OUTCOME:CHECKER:\d+:1|POST_COMPOSE_R9:EVALUATOR:1)(?::BACKUP|:backup)?$/u.test(call.site))) expect(check.actor).not.toBe(answer.actor);
        return;
      }
    }, 1_800_000);
  }
});

describe("a dig", () => {
  it("lost after its reviews and picked up without two of its AIs keeps its places as a debate does", async () => {
    const parentOpts = optionsOf("places-dig-parent");
    const { debate: parent } = await admittedPathsRun(harness, database.pool, parentOpts);
    const ran = await composedPathsRunner(harness, parent, parentOpts);
    expect((await harness.completedRun(ran.composed, parent, ran.gates)).kind).toBe("COMPLETED");
    const opts = optionsOf("places-dig", { source: "DIG_PICKS" });
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    expect(await new PostgresInvestigationRepository(database.pool).join({ ownerRef: owner!.ownerRef, parentRunId: parent.runId,
      childRunId: debate.runId, places: ["path:b1"], mode: "quick" })).toMatchObject({ outcome: "JOINED" });
    expect(await new PostgresDigPicksRepository(database.pool).record({ ownerRef: owner!.ownerRef, runId: debate.runId, parentRunId: parent.runId, positionRef: "b1",
      picks: PICKS.map((text, at) => ({ kind: "NEEDS_MORE_WEB" as const, suggestionId: `sg-${String(at + 1)}`, place: "path:b1", author: "AI_SUGGESTION" as const, text }))
    })).toBe("RECORDED");
    await lostAfterSomeCalls(world, debate, opts, LATE);
    allKept(await pickedUp(debate, opts, [MIMO, DEEPSEEK]));
  }, 900_000);
});

describe("what the debate says of the AIs that were not there to its end", () => {
  const recordsOf = async (debate: AdmittedRun) => {
    const { rows } = await database.pool.query<{ id: string }>("SELECT answer_id::text AS id FROM serve.answer WHERE run_id=$1", [debate.runId]);
    return (await new ServeRepository(database.pool).readAnswerProjection(rows[0]!.id, { ownerRef: owner!.ownerRef, legacyAskerId: null }))!.condition_mark_records;
  };
  it("one that took part and is away stopped answering; one that was never there could not be reached", async () => {
    const opts = optionsOf("places-notes");
    const { debate } = await admittedPathsRun(harness, database.pool, opts);
    await lostAfterSomeCalls(world, debate, { ...opts, probeScripts: { [MIMO]: GONE } }, 40);
    await pickedUp(debate, opts, [GLM, MIMO]);
    const records = await recordsOf(debate);
    const reasons = records.map((record) => record.reason).filter((reason) => reason.includes("PANEL_REVISED"));
    // No point says that an AI that checks it gave no answer: whoever could be asked took the place.
    expect(records.filter((record) => record.scope !== "answer")).toEqual([]);
    expect(reasons.map((reason) => reason.replace(/=[A-Z0-9_]+/gu, ""))).toEqual([`CLAIM_PANEL_REVISED:${refOf(MIMO)}|RUN_PANEL_REVISED:${refOf(GLM)}`]);
  }, 900_000);
});
