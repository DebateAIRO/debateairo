// NO CHECK OF AN ORDINARY DEBATE CLOSES A GATE. Whole path debates of several companies on real PostgreSQL with the REAL runner, call policy, lane
// and sit-out book, scripted vendors, every call counted by the REAL gate program (offline), and a stand-in that refuses as a closed gate
// does once that program closed: a company whose checks, or whose every call, cannot be reached; two of them; three debates at once; a gate that
// already counts four; one that cannot be read. Beside each, who checked every point.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question and figure is made up.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { PurposeLines } from "@debateai/contract";
import { PostgresPathResultsRepository, migrate } from "@debateai/db";
import { firstCheckerKeyOfBackup } from "@debateai/kernel";
import { isCheckingCall } from "../../apps/runner/src/checks-spare-gates.js";
import { runPathsDebate, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { checksSpareGatesOf, gateStateFor, realGates, type RealGate } from "../support/other-company-gates.js";
import { framedField, readFramedMaterial, wirePacket } from "../support/framed-packet.js";
import { HAIKU, MIMO, previewDebateHarness } from "../support/preview-debate-harness.js";
import type { GateOverride, GateRequest } from "../support/preview-gate-stubs.js";
import { reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

let database: TestDatabase;
let owner: StoryEncryptedOwner | undefined;
let gates: ReturnType<typeof realGates>;
const stubClosers: (() => Promise<void>)[] = [];
const harness = previewDebateHarness({ pool: () => database.pool, database: () => database, stubClosers });
beforeAll(async () => {
  database = await startTestDatabase();
  await migrate(database.pool);
  owner = await provisionStoryEncryptedOwner(database.pool);
}, 600_000);
afterEach(async () => {
  gates?.close();
  await Promise.all(stubClosers.splice(0).map((close) => close()));
});
afterAll(async () => {
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
}, 600_000);

const HAIKU_REF = "preview:claude-haiku-5-5";
const MIMO_REF = "preview:mimo-v2-6-pro";
const DEEPSEEK_REF = "preview:deepseek-v4-1-flash-1017";
const THREE = [DEEPSEEK_REF, MIMO_REF, HAIKU_REF];
const CHECKS = /REVIEW|PANEL|CHECK|EVALUATOR|ATTACK/u;
type Down = (request: GateRequest) => boolean;
const checksOf = (...models: string[]): Down => (request) => models.includes(request.model) && CHECKS.test(request.kind);

/** Every call counted by its real gate; `down`: its company could not be reached. Once a gate closed, it refuses as a closed gate does.
 * `twice`: right after each lost call another of that company is lost too, made by somebody else. */
function counting(down: Down, twice = false) {
  gates = realGates();
  const closed = new Set<string>();
  const most: Record<string, number> = { anthropic: 0, deepinfra: 0 };
  const asked: { model: string; kind: string; lost: boolean }[] = [];
  const before: NonNullable<PathsDebateOptions["before"]> = (request, chat) => {
    if (closed.has(request.provider)) return { gateRefuses: "AUTHORITY_HALTED" };
    const lost = request.kind !== "PROBE" && down(request);
    if (request.kind !== "PROBE") {
      const gate = request.provider as RealGate;
      asked.push({ model: request.model, kind: request.kind, lost });
      void gates.call(gate, request.model, !lost);
      if (lost && twice) void gates.call(gate, request.model, false);
      void gates.figures(gate).then(({ state, count }) => {
        most[gate] = Math.max(most[gate]!, count);
        if (state !== "active") closed.add(gate);
      }, () => undefined);
    }
    const agreed: GateOverride | null = request.kind === "REVIEW"
      ? { content: withRequestDerivedBearings(reviewArtifact("agree", ["It was read once more."]), chat) } : null;
    return lost ? { gateRefuses: "PROVIDER_NOT_REACHED" } : agreed;
  };
  return { before, most, asked, closed };
}
type Run = Awaited<ReturnType<typeof runPathsDebate>>;
const rows = async (sql: string, runId: string) => (await database.pool.query(sql, [runId])).rows;
const writersAt = (run: Run, step: RegExp): readonly string[] =>
  [...new Set(run.calls.filter((call) => step.test(call.call_site_key) && call.outcome === "OK").map((call) => call.actor_ref as string))];
async function checkedBy(run: Run) {
  const runId = run.debate.runId;
  const points = await rows(`SELECT writer.provider_ref AS writer, checker.provider_ref AS checker FROM core.node AS node
      JOIN ledger.raw_artifact AS writer ON writer.raw_artifact_id = node.provenance_ref
      LEFT JOIN ledger.node_review AS review ON review.node_id = node.node_id
      LEFT JOIN ledger.raw_artifact AS checker ON checker.raw_artifact_id = review.review_raw_artifact_ref
     WHERE node.run_id=$1 AND node.generation_status <> 'stale'`, runId) as { writer: string; checker: string | null }[];
  const checks = run.calls.filter((call) => /^(PATH_OUTCOME:CHECKER|POST_COMPOSE_R9:EVALUATOR|STORY:CHECKER):/u.test(call.call_site_key) && call.outcome === "OK");
  return {
    points, unchecked: points.filter((point) => point.checker === null).length,
    answersChecked: checks.some((call) => !call.call_site_key.startsWith("STORY:")), storyChecked: checks.some((call) => call.call_site_key.startsWith("STORY:")),
    answerWriters: writersAt(run, /^(?:PATH_OUTCOME:WRITER|COMPOSER:SYNTHESIZER):/u), storyWriters: writersAt(run, /^STORY:STORYTELLER:/u),
    answers: new Set(checks.map((call) => firstCheckerKeyOfBackup(call.call_site_key) ?? call.call_site_key)).size,
    checkers: new Set([...points.map((point) => point.checker), ...checks.map((call) => call.actor_ref as string)]),
    paths: (await rows("SELECT state FROM core.path_outcome WHERE run_id=$1 ORDER BY path_id", runId)).map((row) => row.state as string),
    served: (await rows("SELECT terminal FROM serve.answer WHERE run_id=$1", runId)).map((row) => row.terminal as string),
    story: (await rows("SELECT outcome FROM serve.answer_story WHERE run_id=$1", runId)).map((row) => row.outcome as string)
  };
}
/** The rule over the gates as they count, a minute it waits passing for them too: `away`, the gates whose own call reaches nobody. */
const sparing = (away: readonly RealGate[], now?: () => number) => checksSpareGatesOf(gates.readNow, now, undefined, gates.wait(away));
const debateOf = (label: string, extra: Partial<PathsDebateOptions>) => runPathsDebate(harness, database.pool,
  { label: `spare-${label}`, owner: owner!, question: `preview-checks-spare-${label}`, resilience: true, panelScoring: "PER_PATH", ...extra });
const figures = async (name: string, seen: ReturnType<typeof counting>, runs: readonly Run[]) => {
  const by = await Promise.all(runs.map(checkedBy));
  const told = { name, lost: { anthropic: gates.unreached("anthropic"), deepinfra: gates.unreached("deepinfra") }, most: { ...seen.most }, closed: [...seen.closed],
    lostKinds: Object.fromEntries([...new Set(seen.asked.filter((call) => call.lost).map((call) => call.kind))].map((kind) =>
      [kind, seen.asked.filter((call) => call.lost && call.kind === kind).length])),
    paths: by.map((one) => one.paths), story: by.map((one) => one.story), points: by.map((one) => one.points.length), unchecked: by.map((one) => one.unchecked), checkers: by.map((one) => [...one.checkers]) };
  if (process.env.CHECKS_SPARE_GATES_FIGURES === "1") console.log(JSON.stringify(told));
  return { ...told, by };
};
/** Every point checked by somebody, every path answered, the main answer and its story served. */
function expectWhole(by: Awaited<ReturnType<typeof checkedBy>>, name: string): void {
  expect(by.points.length, name).toBeGreaterThan(10);
  expect([by.unchecked, by.answers, by.paths, by.served, by.story], name).toEqual([0, 5, ["READY", "READY", "READY"], ["SERVED"], ["READY"]]);
}

it("the rule for which calls are checks agrees with what the scripted vendors were asked for", async () => {
  const seen = counting(() => false);
  const run = await debateOf("kinds", { before: seen.before, checksSpareGates: checksSpareGatesOf(gates.readNow) });
  const checks = run.calls.filter((call) => isCheckingCall({ callSiteKey: call.call_site_key, ...(/^STORY:/u.test(call.call_site_key) ? { lane: "story" } : {}) })).length;
  expect(checks).toBeGreaterThan(10);
  expect(seen.asked.filter((call) => CHECKS.test(call.kind)).length).toBe(checks);
  // Its receipt has no answer that is attacked before it is shown: none of those calls is made.
  expect([seen.asked.filter((call) => call.kind.startsWith("END_GAME")), run.calls.filter((call) => call.call_site_key.startsWith("ENDGAME:"))]).toEqual([[], []]);
  gates.close();
  // With every company there the rule changes nothing: the same calls by the same AIs as without it. Which AI reviews a point is left out: the
  // reviewers' turn starts at the run's own id, so it differs between any two debates.
  const without = await debateOf("kinds", { before: counting(() => false).before });
  const calls = (one: Run) => one.calls.map((call) => `${call.call_site_key.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, "id")} ${call.call_site_key.startsWith("JUDGE:review:") ? "a reviewer" : String(call.actor_ref)} ${call.outcome}`).sort();
  expect(calls(run)).toEqual(calls(without));
}, 900_000);

describe("an answer that is checked and attacked before it is shown", () => {
  const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
    result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
  const ASKED = { endGameAttackers: 3, purposeLines: RESULT_LINES };
  const attacksOf = (run: Run) => run.calls.filter((call) => call.call_site_key.startsWith("ENDGAME:ATTACK:"));
  const written = async (run: Run) => await new PostgresPathResultsRepository(database.pool).readEndGame(run.debate.runId, "first") !== null;

  it("its check and its attacks are checks to the rule; the calls that write it are not", async () => {
    const seen = counting(() => false);
    const run = await debateOf("asked-for", { ...ASKED, before: seen.before, checksSpareGates: checksSpareGatesOf(gates.readNow) });
    expect([await written(run), attacksOf(run).map((call) => call.outcome)]).toEqual([true, ["OK", "OK", "OK"]]);
    const checks = run.calls.filter((call) => isCheckingCall({ callSiteKey: call.call_site_key, ...(/^STORY:/u.test(call.call_site_key) ? { lane: "story" } : {}) })).length;
    expect(seen.asked.filter((call) => CHECKS.test(call.kind)).length).toBe(checks);
  }, 900_000);

  it("the gates count two when it is written: neither its check nor an attack is sent, and it is served all the same", async () => {
    let counted = 0;
    const seen = counting(() => false);
    const run = await debateOf("asked-for-at-two", { ...ASKED, checksSpareGates: checksSpareGatesOf(async (gate) => gateStateFor(gate, { unsent: counted })),
      before: (request, chat) => { if (request.kind === "END_GAME_WRITE") counted = 2; return seen.before(request, chat); } });
    expect(seen.asked.filter((call) => /^END_GAME_(?:CHECK|ATTACK)$/u.test(call.kind))).toEqual([]);
    expect([counted, await written(run), (await checkedBy(run)).served]).toEqual([2, true, ["SERVED"]]);
  }, 900_000);

  it("the companies go away for checks once it is written: its gates never count four and stay open, and it is served", async () => {
    let away = false;
    const seen = counting((request) => { away ||= request.kind === "END_GAME_WRITE"; return away && CHECKS.test(request.kind); });
    const run = await debateOf("asked-for-outage", { ...ASKED, before: seen.before, checksSpareGates: checksSpareGatesOf(gates.readNow) });
    const told = await figures("asked-for-outage", seen, [run]);
    expect([told.closed, told.most.anthropic! <= 3, told.most.deepinfra! <= 3]).toEqual([[], true, true]);
    expect(told.lost.anthropic + told.lost.deepinfra).toBeGreaterThan(0);
    expect([await written(run), told.by[0]!.served]).toEqual([true, ["SERVED"]]);
  }, 900_000);
});

describe("checks that cannot reach their company", () => {
  it("one AI, two AIs, a company with a gate of its own: the gate never counts four, stays open, and every point is checked", async () => {
    for (const [name, down, away, gone] of [
      ["one", checksOf(MIMO), [MIMO_REF], []],
      ["one-with-its-own-gate", checksOf(HAIKU), [HAIKU_REF], ["anthropic"]],
      ["two", checksOf(HAIKU, MIMO), [HAIKU_REF, MIMO_REF], ["anthropic"]]
    ] as const) {
      const seen = counting(down);
      const run = await debateOf(name, { before: seen.before, checksSpareGates: sparing(gone) });
      const told = await figures(name, seen, [run]);
      expect([told.closed, told.most.anthropic! <= 3, told.most.deepinfra! <= 3], name).toEqual([[], true, true]);
      expect(told.lost.anthropic + told.lost.deepinfra, name).toBeGreaterThan(0);
      expectWhole(told.by[0]!, name);
      for (const ref of away) expect(told.by[0]!.checkers.has(ref), name).toBe(false);
      gates.close();
    }
  }, 2_700_000);

  it("three debates at once, one count between them: the same", async () => {
    const seen = counting(checksOf(HAIKU, MIMO));
    const checksSpareGates = sparing(["anthropic"]);
    // Each to its end, also beside one that fails: nothing of them is left running when the test says so.
    const ends = await Promise.allSettled(["a", "b", "c"].map((label) => debateOf(`together-${label}`, { checksSpareGates, before: seen.before })));
    const runs = ends.map((end) => { if (end.status === "rejected") throw end.reason; return end.value; });
    const told = await figures("three", seen, runs);
    expect([told.closed, told.most.anthropic! <= 3, told.most.deepinfra! <= 3]).toEqual([[], true, true]);
    for (const by of told.by) expectWhole(by, "three");
  }, 2_700_000);

  it("the healthy AIs' gate counts two calls lost in a row: they wait, the gate asks its company itself, and every point is checked", async () => {
    const seen = counting(checksOf(HAIKU, MIMO), true);
    const told = await figures("two-in-a-row", seen, [await debateOf("two-in-a-row", { before: seen.before, checksSpareGates: sparing(["anthropic"]) })]);
    expect([told.closed, told.lost.deepinfra > 0, told.most.anthropic! <= 3, told.most.deepinfra! <= 3]).toEqual([[], true, true, true]);
    expectWhole(told.by[0]!, "two-in-a-row");
  }, 900_000);

  it("a gate that counts four before the debate starts, and one that cannot be read: it stays open, and every point is checked", async () => {
    for (const [name, already] of [["already-four", 4], ["unreadable", 0]] as const) {
      const seen = counting(checksOf(HAIKU));
      if (already > 0) await gates.alreadyAt("anthropic", HAIKU, already);
      const readGate = already > 0 ? gates.readNow : async () => { throw new Error("test: the gate gives no answer"); };
      const told = await figures(name, seen, [await debateOf(name, { before: seen.before, checksSpareGates: checksSpareGatesOf(readGate) })]);
      // At four the gate itself lets nobody through until its own call is answered, so its count stays where it was.
      expect([told.closed, told.most.anthropic! <= Math.max(3, already)], name).toEqual([[], true]);
      expectWhole(told.by[0]!, name);
      gates.close();
    }
  }, 1_800_000);

  it("an hour in every few seconds, the later tries included: the gate still never counts four", async () => {
    const seen = counting(checksOf(HAIKU, MIMO));
    const told = await figures("later-tries", seen, [await debateOf("later-tries", { before: seen.before,
      checksSpareGates: sparing(["anthropic"], () => Date.now() * 1_000) })]);
    expect([told.closed, told.most.anthropic! <= 3, told.most.deepinfra! <= 3]).toEqual([[], true, true]);
    expectWhole(told.by[0]!, "later-tries");
  }, 900_000);

  it("without the rule the same outage closes the gate: at four it asks its company itself, and is not answered either", async () => {
    const seen = counting(checksOf(HAIKU));
    const told = await figures("without-the-rule", seen, [await debateOf("without", { before: seen.before })]);
    expect([told.closed, told.most.anthropic]).toEqual([["anthropic"], 5]);
  }, 900_000);
});

it("nobody is left for the points of one AI, the others away or sitting out: they end unreviewed, the arguing goes on, and what another AI wrote is still served whole", async () => {
  const healthy = await checkedBy(await debateOf("nobody-left-healthy", { makers: 3, panelRefs: THREE, before: counting(() => false).before }));
  // Which of the two is asked first for a point follows the run's id: a debate where no point met the one after the other says nothing here.
  for (let turn = 1, met = false; !met; turn += 1) {
    expect(turn, "no debate asked the one that sits out after the one that is away").toBeLessThan(21);
    gates.close();
    const seen = counting((request) => request.model === HAIKU && request.kind === "REVIEW");
    // The third AI checks until it is asked for a point the first could not be reached for: its model cools off there, and it sits out from then on.
    const lost = new Set<string>();
    const told = await figures("nobody-left", seen, [await debateOf(`nobody-left-${String(turn)}`, { makers: 3, panelRefs: THREE,
      checksSpareGates: checksSpareGatesOf(gates.readNow),
      before: (request, chat) => {
        if (request.kind === "REVIEW") {
          const point = framedField(readFramedMaterial(wirePacket(chat)), "statement");
          if (request.model === HAIKU) lost.add(point);
          if (request.model === MIMO && (met ||= lost.has(point))) return { gateRefuses: "MODEL_COOLING" };
        }
        return seen.before(request, chat);
      } })]);
    const by = told.by[0]!;
    if (met) expect(by.unchecked).toBeGreaterThan(0);
    expect(by.points.filter((point) => point.checker === null).map((point) => point.writer)).toEqual(Array(by.unchecked).fill(DEEPSEEK_REF));
    // The run's id picks who writes the answers and the story too. Written by that one AI, they have nobody left to check them: then no path has an
    // answer, what the debate has is served in parts, never as a checked answer, and a story nobody checked is not shown.
    if (!by.answersChecked) {
      expect(met, "answers went unchecked while the third AI could still check them").toBe(true);
      expect([by.answerWriters, by.paths]).toEqual([[DEEPSEEK_REF], ["FAILED", "FAILED", "FAILED"]]);
    }
    if (!by.storyChecked) {
      expect(met, "the story went unchecked while the third AI could still check it").toBe(true);
      expect(by.storyWriters).toEqual([DEEPSEEK_REF]);
    }
    expect([by.points.length > healthy.points.length / 2, by.served, by.story])
      .toEqual([true, [by.answersChecked ? "SERVED" : "COMPONENTS_ONLY"], [by.storyChecked ? "READY" : "FAILED"]]);
  }
}, 1_800_000);

it("a company none of whose calls arrive, those that write included: the debate ends as it does without the rule, with no point left unchecked", async () => {
  const ends: (readonly [unchecked: number, ...rest: unknown[]])[] = [];
  for (const [name, spared] of [["whole-company-without-the-rule", false], ["whole-company", true]] as const) {
    const seen = counting((request) => request.model === HAIKU);
    // The calls that write are not held back: they alone may bring the gate to the count at which it lets nobody through (checks-spare-gates.ts).
    const { by } = await figures(name, seen, [await debateOf("whole-company", { before: seen.before,
      ...(spared ? { checksSpareGates: checksSpareGatesOf(gates.readNow) } : {}) })]);
    ends.push([by[0]!.unchecked, by[0]!.paths, by[0]!.served, by[0]!.story]);
    gates.close();
  }
  const [without, withIt] = ends as [(typeof ends)[number], (typeof ends)[number]];
  expect(withIt.slice(1)).toEqual(without.slice(1));
  expect(withIt[0]).toBe(0);
}, 1_800_000);
