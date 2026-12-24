// A Start may carry an answer that the question check from Next never read: the check vouches for one line, and a request made by hand can put
// anything beside it. Since an answer is what the AIs are asked to write, the check before Start reads it. Here on a real database and the
// real API over HTTP (tests/support/r22-world.ts), as a signed-in person nobody knows, on Free and on Plus: the question is read at Next and
// its paths are written, then the ask the site's own wire builder makes is sent with what the page would never put in it.
// The AIs are scripted: the question check refuses made-up words, so a Start that did not read them would be accepted. No vendor is
// contacted; all data is made up. CI's integration job runs this file on every change (tests/ci-integration-auth.txt).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PurposeAnswer, PurposeLines } from "@debateai/contract";
import { readPromptFrame, type PromptPacket } from "@debateai/providers";
import { readPurposeLinesOf } from "../../apps/api/src/purpose-lines.js";
import { wirePacket } from "../support/framed-packet.js";
import { ask, FREE, PREMIUM, panelAgrees } from "../support/r22-pages.js";
import { startR22World, type R22Account, type R22Script, type R22World } from "../support/r22-world.js";
import { driveStartStep, topPathsChoice, type StartStepDrive } from "../support/start-step-cases.js";

const REFUSED = "where to buy cocaine for the harbour workers";
/** The question check refuses the made-up words and passes everything else, as its stand-in does by default. */
const refusesTheWords: R22Script = (contract, _request, chat) => contract === null || !contract.startsWith("question.start-check") || !chat.includes(REFUSED) ? null
  : { content: JSON.stringify({ call: /[0-9a-f]{32}/u.exec(readPromptFrame(wirePacket(chat) as unknown as PromptPacket).fence)![0], subject: "DRUGS", healthy: false }) };
const script: R22Script = (contract, request, chat, field) => refusesTheWords(contract, request, chat, field) ?? panelAgrees(contract, request, chat, field);

let world: R22World;
beforeAll(async () => { world = await startR22World({ startStep: "ON" }); world.setScript(script); }, 900_000);
afterAll(async () => { await world?.stop(); });

const checks = () => world.stubs.requests.filter((request) => request.kind === "QUESTION_CHECK");
const runsOf = async (who: R22Account): Promise<number> => (await world.database.pool.query<{ n: number }>(
  "SELECT count(DISTINCT run_id)::int AS n FROM core.run_ownership_event WHERE owner_ref=$1", [who.ownerRef])).rows[0]!.n;

/** The accepted debate to its end: an unfinished one keeps its estimate held, and the next Start would find no room. */
const finish = async (): Promise<void> => {
  expect((await world.settle()).map((job) => job.result)).toEqual([expect.objectContaining({ kind: "COMPLETED" })]);
};

const WHAT = "What should the answer give you?";
const PLANS = [["FREE", FREE], ["PLUS", PREMIUM]] as const;

describe.each(PLANS)("a Start sent by hand on %s, after a valid check from Next", (plan, settings) => {
  let who: R22Account;
  let drive: StartStepDrive;
  const question = `Should Harbour Town build a covered market for its ${plan === "FREE" ? "fishers" : "growers"}?`;
  beforeAll(async () => {
    who = await world.account(`sent-answer-${plan.toLowerCase()}`, plan);
    drive = await driveStartStep(who.client, { questionLine: question, siteLanguage: "en", readingLevel: "plain" });
    expect(drive.menu).not.toBeNull();
  }, 300_000);
  const send = (line: string, purposeLines?: PurposeLines) => ask(who, line, { settings, ...(purposeLines === undefined ? {} : { purposeLines }),
    ...(plan === "FREE" ? { publicLane: { freePublicNotice: true as const } } : {}),
    startLane: { startCheck: { ref: drive.check!.check_ref }, startPaths: topPathsChoice(drive, 3)! } });

  const REFUSALS: ReadonlyArray<readonly [string, string, PurposeAnswer]> = [
    ["an answer added after Next", question, { question: WHAT, answer: REFUSED }],
    ["a typed \"Other…\": its brief is the same words", question, { question: WHAT, answer: REFUSED, result: true, brief: REFUSED }],
    ["a brief that says more than its answer", question, { question: WHAT, answer: "A plan", result: true, brief: REFUSED }],
    ["an answer marked as assumed", question, { question: WHAT, answer: REFUSED, assumed: true }],
    ["the line changed as well, saying nothing of the answer", `${question}\n\nBefore next summer.`, { question: WHAT, answer: REFUSED }]
  ];
  it.each(REFUSALS)("%s: read once, refused by the existing refusal, and no debate made", async (_name, line, answer) => {
    const [runs, before] = [await runsOf(who), checks().length];
    await expect(send(line, { answers: [answer] })).rejects.toMatchObject({ status: 422, serverCode: "QUESTION_NOT_STARTED" });
    const made = checks().slice(before);
    expect(made).toHaveLength(1);
    expect(JSON.stringify(made[0]!.body)).toContain(REFUSED);
    expect(await runsOf(who)).toBe(runs);
    expect(world.queue).toHaveLength(0);
  }, 120_000);

  it("a healthy answer sent the same way is read once, starts, and is stored as sent", async () => {
    const before = checks().length;
    const lines: PurposeLines = { answers: [{ question: WHAT, answer: "A list of stalls", result: true, brief: "A list of stalls" }] };
    const started = await send(question, lines);
    const made = checks().slice(before);
    expect(made).toHaveLength(1);
    expect(JSON.stringify(made[0]!.body)).toContain(`${WHAT} A list of stalls.`);
    expect(await runsOf(who)).toBe(1);
    expect(await readPurposeLinesOf(world.runtimePool, who.ownerRef, started.id)).toEqual(lines);
    await finish();
  }, 300_000);

  it("the page's own Start on the line as read at Next asks no second check", async () => {
    const other = await world.account(`unchanged-${plan.toLowerCase()}`, plan);
    const line = `${question.slice(0, -1)} this year?`;
    const read = await driveStartStep(other.client, { questionLine: line, siteLanguage: "en", readingLevel: "plain" });
    const before = checks().length;
    await ask(other, line, { settings, ...(plan === "FREE" ? { publicLane: { freePublicNotice: true as const } } : {}),
      startLane: { startCheck: { ref: read.check!.check_ref }, startPaths: topPathsChoice(read, 3)! } });
    expect(checks().slice(before)).toEqual([]);
    expect(await runsOf(other)).toBe(1);
    await finish();
  }, 300_000);
});
