// A PLACE STAYS WITH THE AI THAT FILLED IT. A path debate of several companies loses its copy partway and is picked up again with fewer AIs
// than it had, or with other ones. What an AI wrote before stays where it stands, is handed back from the record, and is never asked or
// charged a second time. On real PostgreSQL, with the REAL runner composed as main.ts composes it on the preview, scripted gates and a
// hosted runner's money guard. Calls are compared, not only results: a branch bought again would look like an ordinary debate. Every
// question and figure is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { CostEnvelopeGuard, PostgresModelSpendStore } from "@debateai/budget";
import type { PurposeLines } from "@debateai/contract";
import { migrate, PostgresDigPicksRepository, PostgresInvestigationRepository, type Pool } from "@debateai/db";
import type { ProviderCostEnvelopeSeam } from "@debateai/providers";
import { createRunInFlight } from "../../apps/runner/src/run-in-flight.js";
import { placeOf } from "../../apps/runner/src/run-replay.js";
import { PICKS } from "../support/dig-run-harness.js";
import { OBJECTION } from "../support/investigation-close-world.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import {
  DEEPSEEK, FIVE_MAKER_REFS, GLM, HAIKU, MIMO, QWEN, TARGETS, previewDebateHarness, type AdmittedRun, type PreviewRunnerMoney
} from "../support/preview-debate-harness.js";
import { GONE, lostAfterSomeCalls } from "../support/stopped-debate-harness.js";
import type { GateRequest } from "../support/preview-gate-stubs.js";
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

type Picked = Readonly<{ before: readonly Call[]; after: readonly Call[]; pointsBefore: readonly string[]; pointsAfter: readonly string[];
  /**
   * What the copy was answered at a place answered before (a panel has several places, one for each of its graders), the grades it was given
   * by anybody new for a point already saved, and what it asked of an AI that was away.
   */
  boughtAgain: readonly string[]; newGraders: readonly string[]; askedOfTheAway: readonly string[] }>;
/** The debate's next copy, to its end, with the models of `away` gone; what it asked is set beside what the copies before it were answered. */
async function pickedUp(debate: AdmittedRun, options: PathsDebateOptions, away: readonly string[] = []): Promise<Picked> {
  const before = await callsOf(debate.runId);
  const pointsBefore = await pointsOf(debate.runId);
  const savedPlaces = await savedPlacesOf(debate.runId);
  const { gates, composed } = await composedPathsRunner(harness, debate, { ...options, probeScripts: Object.fromEntries(away.map((model) => [model, GONE])) });
  expect((await harness.completedRun(composed, debate, gates)).kind).toBe("COMPLETED");
  const last = before.at(-1)!.sequence;
  const after = (await callsOf(debate.runId)).filter((call) => call.sequence > last);
  const placeAt = (call: Call): string => { const place = placeOf(call.site, call.actor);
    return `${call.subject}|${place}${place.startsWith("PANEL:") ? `|${call.actor}` : ""}`; };
  const answered = new Set(before.filter((call) => call.ok).map(placeAt));
  const pointsAfter = await pointsOf(debate.runId);
  const boughtAgain = after.filter((call) => call.ok && answered.has(placeAt(call))).map((call) => `${call.site}|${call.actor}`);
  const newGraders = after.filter((call) => call.site.startsWith("PANEL:") && savedPlaces.has(placeOf(call.site, call.actor).slice("PANEL:".length)))
    .map((call) => `${call.site}|${call.actor}`);
  const askedOfTheAway = gates.arrivals.filter((arrival) => arrival.kind !== "PROBE" && away.includes(arrival.model)).map((arrival) => `${arrival.kind}|${arrival.model}`);
  console.info(JSON.stringify({ label: options.label, answeredInCopy1: before.filter((call) => call.ok).length,
    arguingAnsweredInCopy1: before.filter((call) => call.ok && ARGUING.test(call.site)).length, askedInCopy2: after.length,
    arguingAskedInCopy2: after.filter((call) => ARGUING.test(call.site)).length, boughtAgainAtAPlaceAnsweredBefore: boughtAgain.length, again: boughtAgain, newGraders,
    points: pointsBefore.length, pointsKept: pointsBefore.filter((point) => pointsAfter.includes(point)).length, pointsAfter: pointsAfter.length,
    askedOfTheAway: askedOfTheAway.length,
    charged: { before: before.filter((call) => call.charged > 0).length, after: after.filter((call) => call.charged > 0).length },
    takenOverByTheSite: (await callsOf(debate.runId)).filter((call) => call.waived > 0).length }));
  expect(askedOfTheAway).toEqual([]);
  expect(await olderThanTheirParent(debate.runId)).toBe(0);
  return { before, after, pointsBefore, pointsAfter, boughtAgain, newGraders, askedOfTheAway };
}
/** What the earlier copies were answered is kept: nothing is asked again, no saved point is graded by anybody new, every point saved stands. */
function answersKept(picked: Picked): void {
  expect(picked.boughtAgain).toEqual([]);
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
