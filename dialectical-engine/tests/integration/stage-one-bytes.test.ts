// tests/integration/stage-one-bytes.test.ts: STAGE ONE'S OWN BYTES (the end game, stage 2, Task 23b). Two debates that never stopped, argued in stage
// 1's words, send what stage 1 itself sent (tests/support/stage-one-bytes.ts). Here a mock of ./run-words.ts gives those words.
//
// WHAT THIS DOES NOT HOLD: neither debate has web pages, so nothing here speaks of them or of their readers. The hash of the calls that argue leaves
// out WHICH AI argues: a seat that moved stays green here, though a continued debate would then ask that call again. Put `providerRef` into `legs`,
// as `judged` has it, when the hashes are next measured. Nor are the AIs' settings and limits, the paths' answers and the final answer compared.
//
// TO MEASURE AGAIN, on another commit of stage 1: a throwaway worktree at that commit with its packages installed; copy in this file,
// tests/support/stage-one-bytes.ts, tests/support/paths-run-harness.ts and tests/support/preview-debate-harness.ts, nothing else; run this file there,
// twice. That commit has no run-words.ts, so the mock below touches nothing and the words are its own. Green: nothing moved. Red: the two hashes it
// received are the new ones, if both runs agree; put them and the commit into stage-one-bytes.ts.
//
// The REAL runner, scripted gates, a migrated embedded PostgreSQL, one encrypted owner (tests/support/paths-run-harness.ts); no real AI. CI's
// integration job runs this file on every change (tests/ci-integration-auth.txt). Every name and question is made up.
import { createHash } from "node:crypto";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import type { DebateShapeSettings, PurposeLines } from "@debateai/contract";
import { migrate } from "@debateai/db";
import { readPromptFrame, type ProviderCallRequest } from "@debateai/providers";
import { ROLE_ROTATION_RULE, canonicalPromptFingerprint, type RotatedRoles } from "@debateai/scorecard";
import { DEEPSEEK, HAIKU, MIMO, QWEN, previewDebateHarness, rotationPick } from "../support/preview-debate-harness.js";
import { admittedPathsRun, composedPathsRunner, type PathsDebateOptions } from "../support/paths-run-harness.js";
import { STAGE_ONE_BYTES, STAGE_ONE_COMMIT } from "../support/stage-one-bytes.js";
import { provisionStoryEncryptedOwner, releaseStoryEncryptedOwner, type StoryEncryptedOwner } from "../support/storyEncryptedOwner.js";
import { startTestDatabase, type TestDatabase } from "../support/testDatabase.js";

/** The run ids are fixed: the engine seats its AIs by them, so the same debate is argued by the same AIs on every run. */
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  const { randomUUIDWithFixedRunId } = await import("../support/fixed-run-id.js");
  return { ...actual, default: actual, randomUUID: randomUUIDWithFixedRunId(actual.randomUUID) };
});
/** Stage 1's words, on a commit that has others beside them; the rest of that file stays the real one. Stage 1 itself never loads it. */
vi.mock("../../apps/runner/src/run-words.js", async (original) =>
  ({ ...await original<typeof import("../../apps/runner/src/run-words.js")>(), runWordsOf: () => ({ arguing: "STAGE_ONE", wanted: null, from: "COPY" }) }));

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

/* The debates of continued-debate-words.test.ts, run 20 and run 21, to the letter: another question, seat or setting is another debate. */
const ROLES: RotatedRoles = Object.freeze({
  rule: ROLE_ROTATION_RULE,
  answerWriter: rotationPick("preview:qwen-3-8-flash"), answerChecker: rotationPick("preview:deepseek-v4-1-flash-1017"),
  storyteller: rotationPick("preview:claude-haiku-5-5"), storyChecker: rotationPick("preview:deepseek-v4-1-flash-1017"),
  opener: rotationPick("preview:deepseek-v4-1-flash-1017"), eligibleModelIds: Object.freeze([DEEPSEEK, MIMO, QWEN, HAIKU])
});
const THOROUGH: DebateShapeSettings = Object.freeze({ depthMode: "fixed", scrutiny: "deep", answerLength: "standard" });
const RESULT_LINES: PurposeLines = Object.freeze({ answers: [{ question: "What should the debate give you?", answer: "A recipe I can bake",
  result: true, brief: "A full panettone recipe with amounts, steps and times." }] }) as PurposeLines;
const optionsOf = (label: string, runNo: number): PathsDebateOptions => ({ label: `continued-${label}`, owner: owner!, paths: 2, depth: 3, settings: THOROUGH,
  pin: ROLES, question: `preview-busy-model-continued-${String(runNo)}`, runId: `23b00000-0000-4000-8000-${String(runNo).padStart(12, "0")}`,
  askContract: { decision_scope: "personal" }, purposeLines: RESULT_LINES, endGameAttackers: 2 });

const OPENINGS: ReadonlyMap<string, number> = new Map([["JUDGE", 0], ["JUDGE:root:secondary", 1]]);
const placeOf = (site: string): number => OPENINGS.get(site) ?? Number(/:p(\d+)$/u.exec(site)![1]);
const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const countedBy = (calls: readonly ProviderCallRequest[]): Readonly<Record<string, number>> => {
  const counts: Record<string, number> = {};
  for (const call of calls) {
    const kind = readPromptFrame(call.packet).contractId.replace(/(?:\.consideration)?(?:\.(?:unknown|resolved))(?:\.length)?\.v\d+$/u, "");
    counts[kind] = (counts[kind] ?? 0) + 1;
  }
  return counts;
};

it.each(Object.values(STAGE_ONE_BYTES))(`the debate "$label" sends stage 1's own bytes, measured at ${STAGE_ONE_COMMIT}`, async ({ label, runNo, legs, judged }) => {
  const options = optionsOf(label, runNo);
  const { debate } = await admittedPathsRun(harness, database.pool, options);
  const sent: ProviderCallRequest[] = [];
  const { gates, composed } = await composedPathsRunner(harness, debate, { ...options, reword: (request) => { sent.push(request); return request; } });
  await harness.completedRun(composed, debate, gates);
  const fingerprintOf = (call: ProviderCallRequest): string => canonicalPromptFingerprint(call.packet.messages);
  const arguing = sent.filter(({ callSiteKey }) => OPENINGS.has(callSiteKey) || /^JUDGE:(?:defender|critic):/u.test(callSiteKey))
    .sort((left, right) => placeOf(left.callSiteKey) - placeOf(right.callSiteKey));
  const others = sent.filter(({ callSiteKey }) => /^(?:JUDGE:review:|PANEL:|MAP:gap-paths:)/u.test(callSiteKey));
  expect(countedBy(arguing)).toEqual({ "judge.path-root.result": 2, "judge.support.result": 4, "judge.attack.result": 4, "judge.attack": 56 });
  expect(countedBy(others)).toEqual({ "judge.review.length.v1": 66, "judge.panel.length.v1": 198, "map.gap-paths.v1": 2 });
  expect({ legs: digest(arguing.map((call) => [call.callSiteKey, fingerprintOf(call)])), judged: digest(others.map((call) => `${call.providerRef} ${fingerprintOf(call)}`).sort()) })
    .toEqual({ legs, judged });
}, 900_000);
