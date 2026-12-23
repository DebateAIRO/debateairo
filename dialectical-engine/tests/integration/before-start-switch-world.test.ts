// tests/integration/before-start-switch-world.test.ts
// The calls before Start on the whole site (tests/support/r22-world.ts): the page's own requests, the real clarifying port and start step, the
// real AskApplication, the product's own logins and the real runner. A person presses Next, reads the paths and presses Start: every call made
// on the way is charged once, at once, and is that debate's; it stays charged when the debate is written, and it comes back when the debate's
// setup fails though the page only got an error. No vendor is contacted; all data is made up.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PostgresModelSpendStore, readRunQuotaUsed } from "@debateai/budget";
import { ask, panelAgrees } from "../support/r22-pages.js";
import { startR22World, type R22Account, type R22World } from "../support/r22-world.js";
import { driveStartStep, topPathsChoice } from "../support/start-step-cases.js";

let world: R22World;
beforeAll(async () => { world = await startR22World({ startStep: "ON" }); world.setScript(panelAgrees); }, 900_000);
afterAll(async () => { await world?.stop(); });

type Call = Readonly<{ id: string; micros: number; run: string | null }>;
/** Every call before Start charged to them, with the debate it was given to last. */
const callsOf = async (who: R22Account): Promise<readonly Call[]> => (await world.database.pool.query<{ id: string; micros: string; run: string | null }>(
  `SELECT call.charge_id AS id, call.charge_micros::text AS micros,
     coalesce((SELECT link.run_id FROM identity.before_start_link AS link WHERE link.charge_id=call.charge_id ORDER BY link.link_no DESC LIMIT 1),
       (SELECT listed.run_id FROM identity.pre_start_try AS listed WHERE listed.charge_id=call.charge_id)) AS run
   FROM (SELECT charge_id, charge_micros, recorded_at FROM identity.ask_clarify_charge WHERE owner_ref=$1
     UNION ALL SELECT charge_id, charge_micros, recorded_at FROM identity.pre_start_charge WHERE owner_ref=$1) AS call ORDER BY call.recorded_at`, [who.ownerRef]))
  .rows.map((row) => ({ ...row, micros: Number(row.micros) }));
const sum = (calls: readonly Call[]): number => calls.reduce((total, call) => total + call.micros, 0);
const thisMonth = (who: R22Account): Promise<number> => new PostgresModelSpendStore(world.runnerPool).readOwnerSpentMicros(who.ownerRef, new Date(Date.now() - 86_400_000), new Date(Date.now() + 60_000));
const quota = (who: R22Account, runId: string) => readRunQuotaUsed(world.runnerPool, { ownerRef: who.ownerRef, runId });

/** Next and step 2 as the page does them: the clarifying questions, the lists and their merges, all for one question. */
async function shaped(who: R22Account, question: string) {
  const beforeStartId = randomUUID();
  const before = new Set((await callsOf(who)).map((call) => call.id));
  expect((await who.client.clarifyAsk({ question_line: question, before_start_id: beforeStartId })).source).toBe("AI");
  const drive = await driveStartStep(who.client, { questionLine: question, siteLanguage: "en", readingLevel: "plain", beforeStartId });
  const startPaths = topPathsChoice(drive, 3)!;
  const calls = (await callsOf(who)).filter((call) => !before.has(call.id));
  // One clarifying call, the angles, the lists and a merge at least; none of them any debate's yet.
  expect(calls.length).toBeGreaterThanOrEqual(4);
  expect(calls.every((call) => call.micros > 0 && call.run === null)).toBe(true);
  return { calls, start: () => ask(who, question, { startLane: { startCheck: { ref: drive.check!.check_ref }, startPaths, beforeStartId } }) };
}
const givenTo = async (who: R22Account, calls: readonly Call[]): Promise<readonly (string | null)[]> => {
  const ids = new Set(calls.map((call) => call.id));
  return [...new Set((await callsOf(who)).filter((call) => ids.has(call.id)).map((call) => call.run))];
};

describe("the calls before Start on the whole site", () => {
  it("count at once, are the debate's from Start on, and stay counted when it is written", async () => {
    const ana = await world.account("ana", "PLUS");
    const question = await shaped(ana, "Should Harbour Town build a second ferry pier?");
    expect(await thisMonth(ana)).toBe(sum(question.calls));
    const { id: runId } = await question.start();
    expect(await givenTo(ana, question.calls)).toEqual([runId]);
    expect((await world.settle()).map((done) => (done.result as { kind?: string }).kind)).toEqual(["COMPLETED"]);
    const own = Number((await world.database.pool.query<{ total: string }>("SELECT coalesce(sum(charge_micros),0)::text AS total FROM ledger.model_spend WHERE run_id=$1", [runId])).rows[0]!.total);
    expect(own).toBeGreaterThan(0);
    // The debate's own calls and the ones before it, each once.
    expect(await thisMonth(ana)).toBe(own + sum(await callsOf(ana)));
    expect(await quota(ana, runId)).toBe("SOME");
  }, 900_000);

  it("a debate whose setup fails after it was made: the page gets an error, and its calls come back; the next question's do not", async () => {
    const ion = await world.account("ion", "PLUS");
    const question = await shaped(ion, "Should Harbour Town run a winter ferry?");
    expect(await thisMonth(ion)).toBe(sum(question.calls));
    const { queue } = world;
    queue.push = () => { throw new Error("the job system cannot be reached"); };
    try { await expect(question.start()).rejects.toThrow(); } finally { Reflect.deleteProperty(queue, "push"); }
    const { rows: [failed] } = await world.database.pool.query<{ run_id: string; terminal_reason: string }>(`SELECT item.run_id, item.terminal_reason FROM core.work_item AS item
      JOIN core.run AS run ON run.run_id=item.run_id WHERE run.asker_id=$1`, [`owner:${ion.ownerRef}`]);
    expect(failed!.terminal_reason).toBe("RUN_SETUP_FAILED:DISPATCH");
    expect(await givenTo(ion, question.calls)).toEqual([failed!.run_id]);
    expect(await thisMonth(ion)).toBe(0);
    expect(await quota(ion, failed!.run_id)).toBe("NONE");
    const next = await shaped(ion, "Should Harbour Town paint its old pier?");
    expect(await thisMonth(ion)).toBe(sum(next.calls));
  }, 900_000);
});
