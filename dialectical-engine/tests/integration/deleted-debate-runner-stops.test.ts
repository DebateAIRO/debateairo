// A DEBATE ITS PERSON DELETED ASKS THE RUNNER'S AIS NOTHING MORE. Real PostgreSQL, the REAL runner, scripted vendors, the deletion as the site
// writes it: deleted while its pickup asks whether its AIs answer; deleted before one of its checks reads the gate, in an ordinary debate and in
// one of a single company.
// Integration suites are skipped by the CI gate: run this file by hand, alone. Every question is made up.
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { migrate, privateContentStays } from "@debateai/db";
import { mayStillBeAsked } from "../../apps/runner/src/leaving-stop.js";
import type { OwnCompanyChecks } from "../../apps/runner/src/own-company-checks.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { checksSpareGatesOf, gateStateFor, ownCompanyChecksOf } from "../support/other-company-gates.js";
import { previewDebateHarness } from "../support/preview-debate-harness.js";
import { reviewArtifact, withRequestDerivedBearings } from "../support/reviewBearings.js";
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
  await database?.stop();
  if (owner !== undefined) await releaseStoryEncryptedOwner(owner);
}, 600_000);

const DEEPSEEK_REF = "preview:deepseek-v4-1-flash-1017";
const MIMO_REF = "preview:mimo-v2-6-pro";
const HAIKU_REF = "preview:claude-haiku-5-5";
const CHECKS = /REVIEW|CHECK|EVALUATOR|ATTACK/u;
const deletedNow = async (runId: string): Promise<void> => {
  await database.pool.query(`INSERT INTO serve.private_run_key_cleanup_intent (request_ref,user_id,run_id,requested_at,cleanup_publication_refs)
    VALUES ($1,$2,$3,now(),'{}')`, [randomUUID(), owner!.userId, runId]);
};
/** Its person's Delete, kept while something still reads the debate: its text is there, and it is leaving. */
const keptNow = async (runId: string): Promise<void> => {
  await database.pool.query(`INSERT INTO debate_deletion.request (run_id,owner_ref,user_id,session_id,grant_id,asked_at,next_try_at)
    VALUES ($1,$2,$3,$4,$4,now(),now())`, [runId, owner!.ownerRef, owner!.userId, randomUUID()]);
  await database.pool.query("INSERT INTO debate_deletion.member (run_id,request_run_id,own) VALUES ($1,$1,true)", [runId]);
  expect(await privateContentStays(database.pool, runId)).toBe(true);
};

/** One debate picked up once: `asked`, what its AIs were asked, the pickup's small calls as PROBE; `optionsOf` gets its run id once it is admitted. */
async function pickedUp(label: string, base: Partial<PathsDebateOptions>, optionsOf: (runId: string) => Partial<PathsDebateOptions>) {
  const options: PathsDebateOptions = { label: `deleted-${label}`, owner: owner!, question: `preview-deleted-debate-${label}`, resilience: true, ...base };
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  const { gates, composed } = await composedPathsRunner(harness, debate, { ...options,
    before: (request, chat) => request.kind === "REVIEW" ? { content: withRequestDerivedBearings(reviewArtifact("agree", ["It was read once more."]), chat) } : null,
    ...optionsOf(debate.runId) });
  const code = await composed.runner.executeWorkItem(debate.workItemId).then(() => null, (error: unknown) => String((error as { code?: unknown }).code));
  return { code, asked: gates.requests.map((request) => request.kind as string) };
}

describe("a debate deleted under the runner", () => {
  it.each([["deleted", deletedNow], ["kept for deletion, and still read by something", keptNow]] as const)(
    "%s while its pickup asks its first AI: the next AIs are not asked, and nothing else is", async (way, now) => {
    const seen: string[] = [];
    const { code, asked } = await pickedUp(`pickup-${way.length}`, { makers: 3, panelRefs: [DEEPSEEK_REF, MIMO_REF, HAIKU_REF] }, (runId) => ({ atPickup: async (providerRef) => {
      seen.push(providerRef);
      if (seen.length === 1) await now(runId);
    } }));
    expect([seen.length, asked, code]).toEqual([1, ["PROBE"], "PRIVATE_CONTENT_ERASED"]);
  }, 900_000);

  /**
   * Asks whether the debate is still there through `stays`, and deletes it at the third question. Each question is asked right before one look at
   * a gate, and the looks at one gate take turns: one that was allowed may come a moment after the Delete, so all looks are counted, and there
   * are never more than questions answered with yes.
   */
  function deletedAtTheThirdQuestion() {
    const seen = { questions: 0, deleted: false, reads: 0 };
    return { seen, ask: async (runId: string, stays: () => Promise<boolean>): Promise<boolean> => {
      seen.questions += 1;
      if (seen.questions === 3) {
        await deletedNow(runId);
        seen.deleted = true;
      }
      return seen.questions < 3 || stays();
    }, readGate: async (gate: string) => {
      seen.reads += 1;
      return gateStateFor(gate);
    } };
  }
  const checksOf = (asked: readonly string[]) => asked.filter((kind) => CHECKS.test(kind)).length;

  it("while an ordinary debate's checks leave: those after it are not sent, and read no gate", async () => {
    const { seen, ask, readGate } = deletedAtTheThirdQuestion();
    const { code, asked } = await pickedUp("ordinary", { makers: 3, panelRefs: [DEEPSEEK_REF, MIMO_REF, HAIKU_REF] }, () => ({
      checksSpareGates: checksSpareGatesOf(readGate, Date.now, (runId) => ask(runId, () => mayStillBeAsked(database.pool, runId))) }));
    expect([seen.deleted, seen.reads <= 2, checksOf(asked) <= 2, code]).toEqual([true, true, true, "PRIVATE_CONTENT_ERASED"]);
  }, 900_000);

  it("while a one-company debate's checks leave: the same", async () => {
    const { seen, ask, readGate } = deletedAtTheThirdQuestion();
    const { code, asked } = await pickedUp("one-company", { panelRefs: [DEEPSEEK_REF], oneCompany: true, noRotation: true }, (runId) => {
      const checks = ownCompanyChecksOf(readGate);
      return { ownChecks: { ...checks, ofDebate: (checkOf, stays) => checks.ofDebate(checkOf, () => ask(runId, stays!)) } satisfies OwnCompanyChecks };
    });
    expect([seen.deleted, seen.reads <= 2, checksOf(asked) <= 2, code]).toEqual([true, true, true, "PRIVATE_CONTENT_ERASED"]);
  }, 900_000);
});
