// tests/unit/end-game-report.test.ts
// The end game, stage 1, Task 12 (design 2026-12-22): THE REPORT IS TOLD THE DEBATE'S ANSWER, AND OPENS WITH IT. The report's answer writer and
// its check read the end game of the version in force and ask the contracts told of it; its story, the graphics and a debate without one keep
// today's bytes. The version keeps the end game it was told of beside its content, once; its owner's read serves it, or the line that the
// answer is no professional advice. No call is added, and a copy that goes on buys nothing twice. Data made up.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CorrectedEndGameSchema, EndGameSchema, InvestigationReportsSchema, type EndGame, type PathOutcome
} from "@debateai/contract";
import type { PathId } from "@debateai/kernel";
import {
  ANTHROPIC_TOKEN_COUNT, readPromptFrame, type ProviderCallRequest, type ProviderCallResult, type TokenCounter
} from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  ANSWER_ASKED_FOR_FIELD, REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT, endGameText, reportAnswerEndGameContract, writeOverallAnswer,
  type OverallAnswerCall, type ReportAnswerDraft
} from "@debateai/story";
import { readInvestigationReports, type InvestigationReportPorts } from "../../apps/api/src/investigation-report.js";
import { publicReportCopyOf } from "../../apps/api/src/public-tree.js";
import { engineContractHash, engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import { closeInvestigation, type InvestigationCloseSettings } from "../../apps/runner/src/investigation-close.js";
import { buildInvestigationDossier, dossierFieldsOf, investigationReportGuard, type Dossier, type DossierInput } from "../../apps/runner/src/investigation-dossier.js";
import { pathsDossierInput, type PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import { contractIdOf, createReplayBook, recordedCalls, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { fitDossierToTokenLine } from "../../apps/runner/src/token-line.js";
import * as wayBack from "../fixtures/way-back-835a6d892/strict-shapes.js";
import { INVESTIGATION, ROOT, closingOf, contractOf, fieldsOf, memoryReports, satisfiedCheck, settingsOver, team } from "../support/investigation-close-world.js";

const FIELD = "answer_asked_for";
const line = (text: string, over: Partial<EndGame["parts"][number]["lines"][number]> = {}) =>
  ({ text, state: "SETTLED" as const, other: null, why: null, unargued_amount: false, ...over });
const END_GAME: EndGame = EndGameSchema.parse({ asked_for: "A timetable", title: "The timetable for the pier", parts: [{ heading: "Harbour",
  lines: [line("Boats: 4 an hour"), line("Last boat at 23", { state: "STILL_OPEN", why: "The two paths did not agree." })] }], choices: [],
  reasons: { why_this_version: "It carries the morning crowd.", stands_against: "", what_next: "Vote on it." }, open: [], set_aside: [],
  checking_changed: null, builds_on: null, harm: true });
const TEXT = endGameText(END_GAME);
/** The end game of another version of the same debate. */
const OLDER: EndGame = { ...END_GAME, title: "The timetable of the version before" };

type Logged = Array<{ event: string; detail: Record<string, unknown> }>;
/** One closing: what each AI was sent, what the version stored and what it logged. */
async function reportOver(over: Partial<Parameters<typeof settingsOver>[0]> = {}, change: Partial<InvestigationCloseSettings> = {}) {
  const store = over.store ?? memoryReports();
  const vendors = over.vendors ?? team();
  const logged: Logged = [];
  const outcome = await closeInvestigation({ ...settingsOver({ store, vendors, logged, ...over }), ...change }, closingOf());
  const asked = [...vendors.haiku.requests, ...vendors.glm.requests];
  const callOf = (key: string): ProviderCallRequest => asked.find((request) => request.callSiteKey === `INVESTIGATION_REPORT:${key}`)!;
  const events = () => logged.map((entry) => entry.event);
  return { store, vendors, logged, outcome, asked, callOf, events, record: store.records[0]!, content: [...store.contents.values()][0] as Record<string, unknown> };
}
/** The bytes an AI reads, its packet's own random fence and canary named in their place. */
const bytesOf = (request: ProviderCallRequest): string => {
  const frame = readPromptFrame({ messages: request.packet.messages.slice(0, 2) });
  return JSON.stringify(request.packet.messages).split(frame.fence).join("<FENCE>").split(frame.canary).join("<CANARY>");
};
const packetsOf = (vendors: ReturnType<typeof team>) => [...vendors.haiku.requests, ...vendors.haiku.graphicRequests, ...vendors.glm.requests]
  .map((request) => [request.callSiteKey, request.contractHash, bytesOf(request)] as const);

/* ----------------------------------------------------------------- what the report's AIs are told */

describe("a report on a debate with an end game", () => {
  it("its answer's writer and check ask the contracts told of the end game, and read it, as text, right after the dossier's shared fields", async () => {
    const report = await reportOver({ endGame: END_GAME });
    expect(report.outcome).toBe("RECORDED");
    const [writer, check] = [report.callOf("ANSWER:1"), report.callOf("ANSWER_CHECK:1")];
    expect([contractOf(writer.packet), contractOf(check.packet)]).toEqual(["report.answer.follow-ups.end-game.v1", "report.answer-check.end-game.v1"]);
    expect(ANSWER_ASKED_FOR_FIELD).toBe(FIELD);
    for (const request of [writer, check]) expect(fieldsOf(request.packet).get(FIELD)).toBe(TEXT);
    expect([...fieldsOf(writer.packet).keys()]).toEqual(["question", "first_debate", "follow_ups", "views", "sources", FIELD, "answer_length"]);
    expect([...fieldsOf(check.packet).keys()]).toEqual(["question", "first_debate", "follow_ups", "views", "sources", FIELD, "candidate_answer"]);
  });

  it("adds no call, and its story, the story's check and the graphics read today's bytes", async () => {
    const [report, today] = [await reportOver({ endGame: END_GAME }), await reportOver()];
    const notTheAnswer = ([key]: readonly [string, ...unknown[]]) => !/:ANSWER(?:_CHECK)?:/u.test(key);
    const [told, plain] = [packetsOf(report.vendors), packetsOf(today.vendors)];
    expect(told.map(([key]) => key)).toEqual(plain.map(([key]) => key));
    expect(told.filter(notTheAnswer)).toEqual(plain.filter(notTheAnswer));
    expect(told.filter(notTheAnswer)).toHaveLength(3);
  });

  it("a check that names the segments sends the writer back, with the end game still before both", async () => {
    let checked = 0;
    const vendors = team({ glm: (packet, call) => {
      if (!contractOf(packet).startsWith("report.answer-check.")) return satisfiedCheck(packet, call);
      checked += 1;
      return checked === 1 ? "{\"satisfied\":false,\"problem\":\"It claims more than the debate supports.\",\"part\":\"segments\"}" : "{\"satisfied\":true,\"problem\":null,\"part\":null}";
    } });
    const report = await reportOver({ vendors, endGame: END_GAME });
    expect(report.record.outcome).toBe("READY");
    for (const key of ["ANSWER:2", "ANSWER_CHECK:2"]) expect(fieldsOf(report.callOf(key).packet).get(FIELD)).toBe(TEXT);
    expect(contractOf(report.callOf("ANSWER:2").packet)).toBe("report.answer.follow-ups.end-game.v1");
  });
});

describe("a report that is told of none sends today's bytes", () => {
  // Today's bytes themselves are pinned by hash in result-after-dig.test.ts, over the same closing.
  it("a public debate's report: its AIs are told nothing and its version keeps none, whatever the read hands over", async () => {
    const publicReport = { callSiteOf: (site: string, round: number) => `PUBLIC_REPORT:${site}:${String(round)}` };
    const [report, today] = [await reportOver({ endGame: END_GAME }, { publicReport }), await reportOver({}, { publicReport })];
    expect(packetsOf(report.vendors)).toEqual(packetsOf(today.vendors));
    expect(report.store.endGames.size).toBe(0);
  });

  it("one the dossier cannot hold is left out, and the report is written as for a debate without one", async () => {
    const large: EndGame = { ...END_GAME, reasons: { ...END_GAME.reasons, stands_against: "words ".repeat(120_000) } };
    const [report, today] = [await reportOver({ endGame: large }), await reportOver()];
    expect(report.outcome).toBe("RECORDED");
    expect(packetsOf(report.vendors)).toEqual(packetsOf(today.vendors));
    expect(report.store.endGames.size).toBe(0);
    expect(report.logged.filter((entry) => entry.event === "INVESTIGATION_REPORT_END_GAME_LEFT_OUT").map((entry) => Object.keys(entry.detail))).toEqual([["runId", "bodyBytes"]]);
  });
});

/* ----------------------------------------------------------------- the material and its fit */

const RUN = "55555555-5555-4555-8555-555555555555";
const pathOf = (no: number): PathsDossierPath => Object.freeze({
  pathId: `b${String(no)}` as PathId, rootNodeId: `root-${String(no)}`, title: `Path ${String(no)}`, question: `What does path ${String(no)} ask?`, ownWords: [],
  outcome: Object.freeze({ state: "READY", text: { line: `Path ${String(no)} holds up.`, summary: "The arguing showed why.", fate: "HELD_UP" }, what_changed: ["It changed."],
    view: null, trust: "SURE", rests_on: [] }) as PathOutcome,
  points: [Object.freeze({ id: `n${String(no)}-1`, text: `Boats run half empty in winter (${String(no)}).`, onId: null, side: "for" as const, trust: "SURE", disputed: false })],
  sources: [{ pointId: `n${String(no)}-1`, site: "ferries.example", link: null, title: "Winter counts", quote: `Crossings fell by ${String(no + 2)} in ten.`, line: null }]
});
const inputWith = (text: string | null): DossierInput => Object.freeze({
  ...pathsDossierInput({ runId: RUN, question: { line: "Give me a timetable.", place: null, time: null, purpose: null, readingLevel: null, language: null },
    paths: [pathOf(1), pathOf(2)], answerWords: 200 }), ...(text === null ? {} : { answerAskedFor: text }) });
const dossierOf = (input: DossierInput): Dossier => {
  const built = buildInvestigationDossier(input);
  if (built.kind !== "BUILT") throw new Error("test: the dossier did not fit");
  return built;
};
const ANSWER: ReportAnswerDraft = Object.freeze({ segments: [{ text: "This version keeps four boats.", rests_on: ["A1"] }] });
const namesOf = (fields: readonly Readonly<{ name: string }>[]) => fields.map((entry) => entry.name);

describe("the dossier with an end game", () => {
  it("the field stands after the shared fields for the writer and the check, never for the story; the dossier's own fields stay the same bytes", () => {
    const [today, built] = [dossierOf(inputWith(null)), dossierOf(inputWith(TEXT))];
    const shared = today.material.sharedFieldCount!;
    const dossier = namesOf(today.material.answerWriter.slice(0, shared));
    expect(built.material.sharedFieldCount).toBe(shared);
    expect(namesOf(built.material.answerWriter)).toEqual([...dossier, FIELD, "answer_length"]);
    expect(built.material.answerWriter[shared]).toEqual({ name: FIELD, content: TEXT });
    expect(namesOf(built.material.answerCheckerOf(ANSWER))).toEqual([...dossier, FIELD, "candidate_answer"]);
    expect(dossierFieldsOf(built)).toEqual(dossierFieldsOf(today));
    expect(built.material.storyWriterOf(ANSWER)).toEqual(today.material.storyWriterOf(ANSWER));
    expect(built.fingerprint).toBe(today.fingerprint);
    for (const fields of [today.material.answerWriter, today.material.answerCheckerOf(ANSWER)]) expect(namesOf(fields)).not.toContain(FIELD);
  });

  it("the fit counts it, by bytes and, near the line, by the real count", async () => {
    const big = "Boats: 4 an hour, all winter\n".repeat(2_000);
    expect(dossierOf(inputWith(big)).bodyBytes - dossierOf(inputWith(null)).bodyBytes).toBeGreaterThanOrEqual(Buffer.byteLength(big, "utf8"));
    const counted: string[][] = [];
    const count: TokenCounter = async ({ packet }) => { counted.push(namesOf(readPromptFrame(packet).fields)); return 1_000; };
    expect((await fitDossierToTokenLine(inputWith(big), count, () => undefined)).kind).toBe("BUILT");
    expect(counted[0]).toContain(FIELD);
    expect(ANTHROPIC_TOKEN_COUNT.fromEstimate).toBe(60_000);
  });
});

describe("the answer's step", () => {
  const asked = async (over: Partial<OverallAnswerCall>, input = inputWith(TEXT)) => {
    const vendors = team();
    const material = dossierOf(input).material;
    await writeOverallAnswer({ runId: RUN, subjectItemId: "s", contractHash: "hash", maxRounds: 1, later: false,
      writer: { provider: vendors.haiku.provider, providerRef: "ref-haiku" }, checker: { provider: vendors.glm.provider, providerRef: "ref-glm" }, backupCandidates: [],
      material: { ...material, index: { ...material.index, cardRefs: over.update === true ? [] : material.index.cardRefs } },
      send: (maker, request) => maker.provider.call(request), guard: investigationReportGuard, log: () => undefined, ...over });
    return [...vendors.haiku.requests, ...vendors.glm.requests].map((request) => contractOf(request.packet));
  };

  it("asks the first or the later version's contract, each checked by the one told of the end game; an update and an answer without one ask today's", async () => {
    expect(await asked({ endGame: true })).toEqual(["report.answer.end-game.v1", "report.answer-check.end-game.v1"]);
    expect(await asked({ endGame: true, later: true })).toEqual(["report.answer.later.end-game.v1", "report.answer-check.end-game.v1"]);
    expect(await asked({ endGame: true, update: true })).toEqual(["answer-update.v1", "answer-update-check.v1"]);
    expect(await asked({}, inputWith(null))).toEqual(["report.answer.v6", "report.answer-check.v5"]);
  });

  it("each contract is one of the sealed ones", () => {
    const sealed = new Set(engineSealedContracts());
    for (const followUps of [false, true]) for (const later of [false, true]) expect(sealed.has(reportAnswerEndGameContract({ followUps, later }))).toBe(true);
    expect(sealed.has(REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT)).toBe(true);
  });
});

/* ----------------------------------------------------------------- what the version keeps */

describe("the version keeps the end game it was told of", () => {
  it("beside its content, which the release before reads strictly and the page's copy never holds", async () => {
    const report = await reportOver({ endGame: END_GAME });
    expect([...report.store.endGames]).toEqual([[report.record.reportId, END_GAME]]);
    expect(report.content).not.toHaveProperty("end_game");
    expect(wayBack.InvestigationReportContentSchema.safeParse(report.content).success).toBe(true);
    expect(publicReportCopyOf(report.content)).not.toHaveProperty("end_game");
  });

  it("is written with it or not at all: when the write fails nothing is kept, and a later run writes both", async () => {
    const store = memoryReports();
    const offered: unknown[] = [];
    const failing = await reportOver({ store, endGame: END_GAME }, { reports: { ...settingsOver({ store, vendors: team() }).reports,
      record: async (_record, endGame) => { offered.push(endGame); throw new Error("test: the statement fails"); } } });
    expect([failing.outcome, store.records.length, store.endGames.size]).toEqual(["NOT_RECORDED", 0, 0]);
    expect(offered).toEqual([{ runId: ROOT, sealed: { envelope: END_GAME, attestation: Buffer.from("e") } }]);
    expect(JSON.stringify(failing.logged)).not.toContain("the statement fails");
    const again = await reportOver({ store, endGame: END_GAME });
    expect([again.outcome, [...store.endGames]]).toEqual(["RECORDED", [[store.records[0]!.reportId, END_GAME]]]);
  });

  it("a version that stands is never given the end game of a later moment", async () => {
    const [told, plain] = [memoryReports(), memoryReports()];
    await reportOver({ store: told, endGame: END_GAME });
    await reportOver({ store: plain });
    for (const store of [told, plain]) expect((await reportOver({ store, endGame: OLDER })).outcome).toBe("ALREADY");
    expect([[...told.endGames.values()], plain.endGames.size]).toEqual([[END_GAME], 0]);
  });

  it("a report nobody could write keeps none", async () => {
    const report = await reportOver({ endGame: END_GAME, vendors: team({ haiku: () => "This is not an answer." }) });
    expect([report.record.outcome, report.store.endGames.size]).toEqual(["FAILED", 0]);
  });
});

/* ----------------------------------------------------------------- a copy that goes on */

type Sent = Readonly<{ request: ProviderCallRequest; content: string }>;
const bookOf = (sent: readonly Sent[]) => createReplayBook({ earlierNodes: [], calls: recordedCalls(sent.map(({ request, content }, at): RecordedAttempt => ({
  callSiteKey: request.callSiteKey, actorRef: request.providerRef, outcome: "OK", ledgerEntryRef: `ledger-${String(at)}`, rawArtifactRef: `raw:${request.callSiteKey}`,
  thinkingLevel: null, promptFingerprint: canonicalPromptFingerprint(request.packet.messages), contractId: contractIdOf(JSON.stringify(request.packet.messages)),
  artifact: { rawText: JSON.stringify({ id: "x", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    choices: [{ message: { content }, finish_reason: "stop" }] }), provider: "openai-compatible-http", modelId: "m", maker: "x", modelVersion: "1", thinkingTokens: null, attempt: 1 } }))) });

describe("a report whose copy was lost buys nothing twice", () => {
  /** One copy, with its own random fence: `sent` is each call an AI really got. */
  const copyOf = async (seed: number, answered: readonly Sent[]) => {
    const sent: Sent[] = [];
    const report = await reportOver({ endGame: END_GAME, rolesOf: (members) => {
      const recording = members.map((member) => ({ ...member, provider: { call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
        const result = await member.provider.call(request);
        sent.push({ request, content: result.content });
        return result;
      } } }));
      return { resolveProvider: (ref) => recording.find((member) => member.providerRef === ref) ?? null, backupCandidates: recording,
        backupMakers: recording.map(({ providerRef, maker }) => ({ providerRef, maker })) };
    } }, { closingSeed: () => Buffer.alloc(32, seed), replayBookOf: async () => bookOf(answered) });
    return { ...report, sent, keys: sent.map(({ request }) => request.callSiteKey) };
  };

  it.each([["the writer", 1], ["the check", 2], ["every call", 5]] as const)("after %s: only what is left is asked, and the same version is stored", async (_when, answered) => {
    const whole = await copyOf(7, []);
    const KEYS = ["ANSWER:1", "ANSWER_CHECK:1", "STORY:1", "STORY_CHECK:1", "GRAPHIC:1"].map((key) => `INVESTIGATION_REPORT:${key}`);
    expect(whole.keys).toEqual(KEYS);
    const resumed = await copyOf(9, whole.sent.slice(0, answered));
    expect(resumed.keys).toEqual(KEYS.slice(answered));
    expect([resumed.content, resumed.record.outcome, [...resumed.store.endGames.values()]]).toEqual([whole.content, whole.record.outcome, [END_GAME]]);
  });
});

/* ----------------------------------------------------------------- the owner's read */

afterEach(() => { vi.restoreAllMocks(); });

describe("the owner's report read", () => {
  const OWNER = "c3000000-0000-4000-8000-000000000003";
  const ids = ["C4000000-0000-4000-8000-000000000004", "c5000000-0000-4000-8000-000000000005", "c6000000-0000-4000-8000-000000000006"];
  const CONTENT = Object.freeze({ v: 1, answer: { segments: ["Plan the pier for rush hour."] }, story: null, sources: [], shortened: false });
  /** Versions 1 to 3, by outcome; `kept`: what the store hands back for each report's id. `asked`: how often the line was asked for. */
  const readOf = async (over: Partial<InvestigationReportPorts>, outcomes: readonly ("READY" | "READY_WITH_RESERVATION" | "FAILED")[] = ["READY", "READY", "READY"]) => {
    const ports: InvestigationReportPorts = {
      reports: { read: async () => ({ investigation: { investigation_id: INVESTIGATION, root_run_id: ROOT, state: "closed", members: [],
        closings: outcomes.map((_, at) => ({ report_version: at + 1, closed_at: "2026-12-10T10:00:00Z", reopened_at: null })) },
        reports: outcomes.map((outcome, at) => ({ report_version: at + 1, report_id: ids[at]!, outcome, story_outcome: "READY", failure_code: null,
          recorded_at: "2026-12-10T10:10:00Z", content: outcome === "FAILED" ? null : { sealed: ids[at]! } })), waiting: 0 }) as never },
      investigations: {} as never, owns: async () => true, openRootContent: async (_root, items) => items.map(() => CONTENT),
      readReportEndGames: async () => new Map(), readAdviceLine: async () => null, ...over };
    const read = (await readInvestigationReports({ ownerRef: OWNER, runId: ROOT }, ports))!;
    expect(InvestigationReportsSchema.parse(read)).toEqual(read);
    return read.versions;
  };
  const kept = (...held: readonly (unknown | undefined)[]) => async () =>
    new Map(held.flatMap((endGame, at) => (endGame === undefined ? [] : [[ids[at]!.toLowerCase(), endGame as EndGame] as const])));
  const saying = (word: boolean | null) => { const asked: string[] = []; return { asked, readAdviceLine: async (root: string) => { asked.push(root); return word; } }; };
  const membersOf = (versions: Awaited<ReturnType<typeof readOf>>) => versions.map((version) =>
    ["end_game" in version ? version.end_game : undefined, "advice_line" in version ? version.advice_line : undefined]);

  it("serves the end game each version was told of, as it was then; a version without one says the line when its debate can harm", async () => {
    const line = saying(true);
    const versions = await readOf({ readReportEndGames: kept(OLDER, undefined, END_GAME), readAdviceLine: line.readAdviceLine });
    expect(membersOf(versions)).toEqual([[OLDER, undefined], [undefined, true], [END_GAME, undefined]]);
    expect(line.asked).toEqual([ROOT]);
  });

  it("hands out no end game with the marks that are the owner's page's alone: which lines a dig changed, where their digs start (stage 2, Task 31b)", async () => {
    const marked = { ...END_GAME, parts: END_GAME.parts.map((part) => ({ ...part, lines: part.lines.map((line) => ({ ...line, changed: true as const })) })),
      open: END_GAME.open.map((item) => ({ ...item, dig: { ref: "N1", path_id: null, only_you: true as const } })) };
    const [version] = await readOf({ readReportEndGames: kept(marked) }, ["READY"]);
    expect(membersOf([version!])).toEqual([[END_GAME, undefined]]);
  });

  it("says no line on a debate whose lines name no harm, nor on one that asked for no thing: today's members", async () => {
    const today = await readOf({});
    expect(membersOf(today)).toEqual([[undefined, undefined], [undefined, undefined], [undefined, undefined]]);
    for (const word of [false, null]) expect(await readOf({ readReportEndGames: kept(), readAdviceLine: saying(word).readAdviceLine })).toEqual(today);
  });

  it("does not ask for the line when every written version has its end game, nor when none is written", async () => {
    const line = saying(true);
    await readOf({ readReportEndGames: kept(OLDER, END_GAME), readAdviceLine: line.readAdviceLine }, ["READY", "READY_WITH_RESERVATION", "FAILED"]);
    const failed = await readOf({ readReportEndGames: kept(), readAdviceLine: line.readAdviceLine }, ["FAILED"]);
    expect(line.asked).toEqual([]);
    expect(membersOf(failed)).toEqual([[undefined, undefined]]);
  });

  const thrown = async (): Promise<never> => { throw Object.assign(new Error("test: the store is down"), { code: "57P01" }); };
  const toldUnread = { event: "serve.end_game_unread", run_id: ROOT, diagnostic: "57P01" };
  const errorsTold = () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    return () => errors.mock.calls.map((call) => JSON.parse(String(call[0])) as unknown);
  };

  it("is never refused: an end game that is none, or a read of them that fails, leaves the version with the line", async () => {
    const told = errorsTold();
    const said = [undefined, true];
    expect(membersOf(await readOf({ readReportEndGames: kept({ title: "not one" }), readAdviceLine: saying(true).readAdviceLine }, ["READY"]))).toEqual([said]);
    expect(told()).toEqual([]);
    expect(membersOf(await readOf({ readReportEndGames: thrown, readAdviceLine: saying(true).readAdviceLine }, ["READY"]))).toEqual([said]);
    expect(told()).toEqual([toldUnread]);
  });

  it("one as staff corrected it is a public page's alone: kept on a private report it is not served as its end game, and the line is said", async () => {
    const told = errorsTold();
    const corrected = CorrectedEndGameSchema.parse({ harm: true, corrected: { answer: ["A corrected timetable"], details: ["A corrected reason."] } });
    const versions = await readOf({ readReportEndGames: kept(corrected, END_GAME), readAdviceLine: saying(true).readAdviceLine }, ["READY", "READY"]);
    expect(membersOf(versions)).toEqual([[undefined, true], [END_GAME, undefined]]);
    expect(JSON.stringify(versions)).not.toContain("A corrected");
    expect(told()).toEqual([]);
  });

  it("a line that cannot be asked for is said only where the debate is known to have had an end game, never on a judgement debate's report", async () => {
    const told = errorsTold();
    expect(membersOf(await readOf({ readReportEndGames: kept(), readAdviceLine: thrown }, ["READY"]))).toEqual([[undefined, undefined]]);
    expect(told()).toEqual([toldUnread]);
    expect(membersOf(await readOf({ readReportEndGames: kept(OLDER), readAdviceLine: thrown }, ["READY", "READY"]))).toEqual([[OLDER, undefined], [undefined, true]]);
    expect((await readOf({ readReportEndGames: thrown, readAdviceLine: thrown }, ["READY"])).map((version) => version.state)).toEqual(["READY"]);
    expect(told()).toHaveLength(4);
  });
});

/* ----------------------------------------------------------------- the seal */

describe("the seal without the older result machinery", () => {
  /** Computed over the contracts as they were with the fourteen, the fourteen and the end game's twelve left out, before they left. */
  const HASH_BEFORE_THE_14_RESULT_CONTRACTS = "a3a29000f7232b19181b7c62b514ca07510b09b67aadf6c8161013c0dbdbf959";
  const GONE = ["result.build.v1", "result.test.v1", "result.repair.v1", "report.answer.result.v1", "report.answer.follow-ups.result.v1", "report.answer.later.result.v1",
    "report.answer.later.follow-ups.result.v1", "report.answer-check.result.v1", "answer-update.result.v1", "answer-update.follow-ups.result.v1",
    "answer-update.later.result.v1", "answer-update.later.follow-ups.result.v1", "answer-update-check.result.v1", "story.paths.result.v1"];

  it("holds none of the fourteen, and every other contract byte for byte, in its order", () => {
    const sealed = engineSealedContracts();
    expect(engineContractHash(sealed.filter((contract) => !GONE.includes(contract.contractId)).slice(0, -55))).toBe(HASH_BEFORE_THE_14_RESULT_CONTRACTS);
    expect(sealed.map((contract) => contract.contractId).filter((id) => GONE.includes(id))).toEqual([]);
    expect(sealed).toHaveLength(212);
    // The end game's twelve, right before stage 2's forty-three.
    expect(sealed.slice(-55, -43).every((contract) => contract.contractId.includes("end-game"))).toBe(true);
  });
});
