// tests/unit/end-game-run.test.ts
// The end game, stage 1, Task 9 (design 2026-12-22): THE RUN WRITES ONE ANSWER. Its calls' keys and turns; who may attack; the material every
// call reads, what is cut from it over the size line and what never is; an example read whole or said not to be; what is stored, once, and
// read back; and what a failure leaves. The instructions are the sealed ones, the AIs are stand-ins. Data made up.
import { describe, expect, it } from "vitest";
import { EndGameSchema, NotebookSchema, endGamePlainTexts, type EndGame, type Notebook, type NotebookEntry, type PathOutcome } from "@debateai/contract";
import { TypedDomainError, type PathId } from "@debateai/kernel";
import {
  ProviderCallFailedError, ProviderContentUnacceptedError, readPromptFrame, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway
} from "@debateai/providers";
import { INVESTIGATION_REPORT_POLICY } from "@debateai/register";
import {
  END_GAME_ATTACK_CONTRACT_ID, END_GAME_CHECK_CONTRACT_ID, END_GAME_REPAIR_CONTRACT_ID, END_GAME_WRITE_CONTRACT_ID, endGameAttackKey,
  type StoryBackupCandidate
} from "@debateai/story";
import {
  END_GAME_WRITE_FAILED, buildsOnOf, endGameAnsweredBy, endGameAttackersFor, endGameLastAttackerFor, endGameCallSiteKey, endGameLastTryOf, endGameMaterialOf, endGameStoredMeanwhile,
  endGameTurnOf, ordinaryAnswerOnRecord, pageLinkReaderOf, runEndGame, type EndGameRunInput, type EndGameServed
} from "../../apps/runner/src/end-game.js";
import { contractIdOf, createReplayBook, recordedCalls, replayingGateway, type RecordedAttempt, type ReplayBook } from "../../apps/runner/src/run-replay.js";
import { attackerSeats } from "../../apps/runner/src/end-game-seats.js";
import { engineContractHash } from "../../apps/runner/src/engine-contracts.js";
import { PATHS_MAIN_ANSWER_SUBJECT, pathsDossierInput, type PathsDossierPath } from "../../apps/runner/src/paths-main-answer.js";
import { pathRewriteBodyBytes, pathRewriteBodyFits, type PathRewritePoint, type PathRewriteQuestion } from "../../apps/runner/src/path-rewrite-material.js";
import { fitDossierToTokenLine } from "../../apps/runner/src/token-line.js";
import { debateWebPacks, type WebPack, type WebPackPage } from "../../apps/runner/src/web-packs.js";

/* ----------------------------------------------------------------- the debate */

const RUN = "44444444-4444-4444-8444-444444444444";
const Q = "Give me a panettone recipe I can bake at home this weekend.";
const QUESTION: PathRewriteQuestion = Object.freeze({ line: Q, place: null, time: null, purpose: null, readingLevel: null, language: null });
const BRIEF = "A full recipe with amounts, steps and times for one large panettone.";
const ASKED_FOR = "A complete recipe";
const [WRITER, CHECKER, THIRD, FOURTH, FIFTH] = ["ref-writer", "ref-checker", "ref-third", "ref-fourth", "ref-fifth"] as const;
const COMPANY: Readonly<Record<string, string>> = { [WRITER]: "Company 1", [CHECKER]: "Company 2", [THIRD]: "Company 3", [FOURTH]: "Company 4", [FIFTH]: "Company 5" };

const settling = (settled: string | undefined, over: Partial<PathOutcome> = {}): PathOutcome => ({
  state: "READY", text: { line: "A cold rise holds up.", summary: "The arguing showed why.", fate: "HELD_UP" }, what_changed: [], view: null,
  trust: "SURE", rests_on: ["p-1"], ...(settled === undefined ? {} : { settled }), ...over
});
const point = (id: string, text: string, over: Partial<PathRewritePoint> = {}): PathRewritePoint =>
  ({ id, text, onId: null, side: "against", trust: "SURE", disputed: false, ...over });
const path = (no: number, over: Partial<PathsDossierPath> = {}): PathsDossierPath => ({
  pathId: `b${String(no)}` as PathId, rootNodeId: `root-${String(no)}`, title: `Path ${String(no)}`, question: `What does path ${String(no)} ask?`,
  ownWords: [], outcome: settling(`Item of path ${String(no)}`), points: [], sources: [], ...over
});
/** `text` with words that hold no digit after it, `chars` long. */
const padded = (text: string, chars: number): string => `${text} ${"rest ".repeat(Math.ceil(chars / 5))}`.slice(0, chars - 1) + ".";
const page = (pageId: string, over: Partial<WebPackPage> = {}): WebPackPage =>
  ({ pageId, rank: 1, title: `Page ${pageId}`, site: "bakery.example", date: null, readDepth: "whole", ...over });
const pack = (pathRef: string, pages: readonly (readonly [WebPackPage, readonly string[]])[]): WebPack => ({
  pathRef, pages: pages.map(([held]) => held),
  extracts: pages.flatMap(([held, quotes]) => quotes.map((quote, at) => ({ label: `S${pathRef.slice(1)}-${String(held.rank * 10 + at)}`, pageId: held.pageId, quote })))
});
const PATHS: readonly PathsDossierPath[] = [
  path(1, { outcome: settling("Butter: 180 g\nCold rise: 12 hours"), points: [point("p-1", "Butter in three additions.", { side: "for" }),
    point("a-1", "The rise is too short."), point("r-1", "Give it 14 hours then.", { onId: "a-1", side: "for" })] }),
  path(2, { outcome: settling("Sugar: 120 g", { rests_on: ["p-2"] }), points: [point("p-2", "Sugar feeds the yeast.", { side: "for" })] })
];

/* ----------------------------------------------------------------- the stand-in AIs */

const line = (text: string, over: Record<string, unknown> = {}) => ({ text, state: "settled", other: null, why: null, rests_on: ["N2"], ...over });
const ANSWER = {
  title: "One large panettone",
  parts: [{ heading: "Dough", lines: [line("Butter: 180 g"), line("Cold rise: 12 hours", { rests_on: ["N3", "A1"] }), line("Sugar: 120 g", { rests_on: ["N5", "P4"] })] }],
  choices: [], entries: ["N1", "N2", "N3", "N4", "N5"].map((entry) => ({ entry, used: true, why: null })),
  why_this_version: "It stays soft the longest.", stands_against: "", what_next: "Buy strong flour first."
};
const REPAIRED = { ...ANSWER, title: "One large panettone, repaired", checking_changed: "The oven temperature was added." };
const GAP = { gap: "The oven temperature is missing.", entry: "N2", line: "L1", change: "Add a line about baking at one hundred and seventy degrees." };
const ATTACK = { found: "The base will burn.", why: "A thin tin burns the base first.", fix: "Put a tray under the tin.", line: "L2" };
const NOTHING = { found: null, why: null, fix: null, line: null };
const down = (): never => { throw new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:down"); };
const STOP = new TypedDomainError("RUNNER_CLAIM_LOST", "this copy of the run must stop");
type Says = (key: string, ref: string) => unknown;

/** What the stand-in AIs say, by the step a key names; `over` first. */
const says = (over: Says = () => undefined): Says => (key, ref) => {
  const own = over(key, ref);
  if (own !== undefined) return own;
  if (key.startsWith("ENDGAME:ATTACK:")) return NOTHING;
  if (key.startsWith("POST_COMPOSE_R9:")) return { gaps: [] };
  return Number(key.split(":")[3]) % 2 === 1 ? ANSWER : REPAIRED;
};
/**
 * The gateway of one copy over `book`, what every copy so far got answered (key and AI to reply): an answered call comes back from it, nobody
 * asked. A refused reply is sent back once, then refused for good.
 */
function gatewayOf(script: Says, book = new Map<string, string>()) {
  const requests: ProviderCallRequest[] = [];
  const bought: string[] = [];
  const gateway: ProviderGateway = { async call(request): Promise<ProviderCallResult> {
    requests.push(request);
    await request.vendorPacketOf?.(request.packet);
    const at = `${request.callSiteKey} ${request.providerRef}`;
    const answered = (content: string): ProviderCallResult => ({ rawArtifactRef: `raw:${at}`, ledgerEntryRef: "ledger", content,
      provider: "openai-compatible-http", model: `${request.providerRef}/model`, maker: COMPANY[request.providerRef]!, modelVersion: "test" });
    const recorded = book.get(at);
    if (recorded !== undefined) { request.classifyContent!(recorded, { finishReason: "stop" }); return answered(recorded); }
    bought.push(at);
    const content = JSON.stringify(script(request.callSiteKey, request.providerRef));
    for (let attempt = 1; ; attempt += 1) {
      const read = request.classifyContent!(content, { finishReason: "stop" });
      if (read.parseStatus === "PARSED") { book.set(at, content); return answered(content); }
      if (attempt === 2) throw new ProviderContentUnacceptedError(attempt, read.parseStatus, read.parseError, "raw:refused", "ledger:refused");
    }
  } };
  return { gateway, requests, bought, book, keys: () => requests.map((request) => request.callSiteKey) };
}
const answeredIn = (book: ReadonlyMap<string, string>) => (matches: (key: string) => boolean): readonly string[] =>
  [...book.keys()].map((at) => at.split(" ") as [string, string]).filter(([key]) => matches(key)).map(([, ref]) => ref);

/** The store of one debate: what it holds, and what it answers a write with. */
function storeOf(recordEndGame: "RECORDS" | "ALREADY" | "RUN_ERASED" | Error = "RECORDS", held: { endGame: EndGame | null; notebook: Notebook | null } = { endGame: null, notebook: null }) {
  const written: { endGame: EndGame; notebook: Notebook }[] = [];
  const store: EndGameRunInput["store"] = {
    recordEndGame: async ({ version, endGame, notebook }) => {
      if (recordEndGame instanceof Error) throw recordEndGame;
      expect(version).toBe("first");
      // The code under test only ever hands over a row its readers accept; the real store does not check that itself.
      const row = { endGame: EndGameSchema.parse(endGame), notebook: NotebookSchema.parse(notebook) };
      if (recordEndGame !== "RECORDS") return recordEndGame;
      if (held.endGame !== null) return "ALREADY";
      Object.assign(held, row);
      written.push(row);
      return "RECORDED";
    },
    readEndGame: async () => held.endGame, readNotebook: async () => held.notebook
  };
  return { store, written, held };
}

type Plan = "free" | "plus" | "pro";
const ATTACKERS: Readonly<Record<Plan, number>> = { free: 0, plus: 2, pro: 3 };
/** One copy of the run. `book`: what earlier copies got answered; `record`: the same as the real replay book holds it, read through it. */
function copyOf(options: Readonly<{ script?: Says; book?: Map<string, string>; record?: ReplayBook; plan?: Plan; store?: EndGameRunInput["store"]; over?: Partial<EndGameRunInput>;
  now?: number; ofCompany?: Readonly<Record<string, string>> }> = {}) {
  const team = gatewayOf(options.script ?? says(), options.book);
  const logged: string[] = [];
  const waived: string[] = [];
  const answeredBy = options.record === undefined ? answeredIn(new Map(team.book)) : endGameAnsweredBy(options.record);
  const gateway = options.record === undefined ? team.gateway : replayingGateway(options.record, team.gateway);
  const turn = endGameTurnOf(answeredBy, options.now ?? 0);
  const members: StoryBackupCandidate[] = Object.keys(COMPANY).map((providerRef) => ({ provider: gateway, providerRef, maker: COMPANY[providerRef]! }));
  const backups = { candidates: members, makers: members.map(({ providerRef, maker }) => ({ providerRef, maker })) };
  const input: EndGameRunInput = {
    runId: RUN, free: options.plan === "free", answerWords: 300, question: QUESTION, paths: PATHS, gateway, tokenCount: undefined,
    seats: { writer: { providerRef: WRITER, model: "m1", maker: COMPANY[WRITER]! }, checker: { providerRef: CHECKER, model: "m2", maker: COMPANY[CHECKER]! } },
    writerBackups: backups, checkerBackups: backups, log: (event, detail) => { logged.push(JSON.stringify({ event, ...detail })); },
    brief: BRIEF, askedFor: ASKED_FOR, harm: false, gap: null, packs: null, pageLinkOf: async () => null, rootStatements: new Map(),
    attackersFor: endGameAttackersFor({ backups, count: ATTACKERS[options.plan ?? "plus"], turn, answeredBy, oneCompany: false, modelOf: (ref) => ref }),
    turn, answeredBy, waiveTurn: async (key) => { waived.push(key); }, store: options.store ?? storeOf().store, endsCopy: (error) => error === STOP, ...options.over
  };
  /** The served answer of a debate whose material fits. */
  const run = async (): Promise<EndGameServed> => {
    const served = await runEndGame(input);
    expect(served).not.toBeNull();
    return served!;
  };
  return { ...team, input, logged, waived, run };
}
const fieldOf = (built: Awaited<ReturnType<typeof endGameMaterialOf>>, name: string): string =>
  built!.material.shared.find((entry) => entry.name === name)?.content ?? "";
const examplesOf = (notebook: Notebook): readonly NotebookEntry[] => notebook.entries.filter((entry) => entry.kind === "EXAMPLE");
const materialOf = (over: Partial<EndGameRunInput>) => endGameMaterialOf({ ...copyOf().input, ...over });

/* ----------------------------------------------------------------- the calls' keys and turns */

describe("the end game's calls", () => {
  it("are the main answer's own keys, a backup writer on rounds 3 and 4, a backup checker beside the check", () => {
    expect([endGameCallSiteKey("WRITE", false, 0), endGameCallSiteKey("REPAIR", false, 0), endGameCallSiteKey("WRITE", true, 0), endGameCallSiteKey("REPAIR", true, 0)])
      .toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:2", "COMPOSER:SYNTHESIZER:RETRY:3", "COMPOSER:SYNTHESIZER:RETRY:4"]);
    expect([endGameCallSiteKey("CHECK", false, 0), endGameCallSiteKey("CHECK_AGAIN", false, 0), endGameCallSiteKey("CHECK", true, 0), endGameCallSiteKey("CHECK_AGAIN", true, 0)])
      .toEqual(["POST_COMPOSE_R9:EVALUATOR:1", "POST_COMPOSE_R9:EVALUATOR:2", "POST_COMPOSE_R9:EVALUATOR:1:BACKUP", "POST_COMPOSE_R9:EVALUATOR:2:BACKUP"]);
    expect([endGameCallSiteKey("WRITE", false, 1), endGameCallSiteKey("CHECK", false, 1), endGameCallSiteKey("WRITE", false, 2)])
      .toEqual(["COMPOSER:SYNTHESIZER:RETRY:5", "POST_COMPOSE_R9:EVALUATOR:5", "COMPOSER:SYNTHESIZER:RETRY:9"]);
  });

  it("never share a key between two steps or two turns", () => {
    const keys = [0, 1, 2, 3].flatMap((turn) => (["WRITE", "REPAIR", "CHECK", "CHECK_AGAIN"] as const).flatMap((step) =>
      [endGameCallSiteKey(step, false, turn), endGameCallSiteKey(step, true, turn)]));
    expect(new Set(keys).size).toBe(keys.length);
    expect(() => endGameCallSiteKey("WRITE", false, -1)).toThrow(RangeError);
  });

  it("stay in the turn whose writer already answered, else start the debate's next one", () => {
    const holding = (...keys: string[]) => (matches: (key: string) => boolean) => (keys.some(matches) ? ["ref"] : []);
    expect(endGameTurnOf(holding(), 0)).toBe(0);
    expect(endGameTurnOf(holding(), 2)).toBe(2);
    expect(endGameTurnOf(holding("COMPOSER:SYNTHESIZER:INITIAL:1"), 1)).toBe(0);
    expect(endGameTurnOf(holding("COMPOSER:SYNTHESIZER:RETRY:7"), 3)).toBe(1);      // a backup writer's
    // A check alone is no answer to go on from.
    expect(endGameTurnOf(holding("POST_COMPOSE_R9:EVALUATOR:1"), 1)).toBe(1);
  });
});

describe("who attacks the answer", () => {
  const backups = { candidates: [CHECKER, THIRD, FOURTH, FIFTH, WRITER].map((providerRef): StoryBackupCandidate =>
    ({ provider: gatewayOf(says()).gateway, providerRef, maker: COMPANY[providerRef]! })) };
  const seatsFor = (count: number, held: Readonly<Record<string, string>> = {}, turn = 0) => {
    const named = endGameAttackersFor({ backups, count, turn, oneCompany: false, modelOf: (ref) => ref,
      answeredBy: (matches) => Object.entries(held).filter(([key]) => matches(key)).map(([, ref]) => ref) });
    return (writerRef: string, failedRefs: readonly string[] = []) => named(writerRef, failedRefs).map(({ n, seat }) => [n, seat.providerRef]);
  };

  it("never the writer, no AI that failed on this answer, and never more than the receipt's number", () => {
    expect(seatsFor(2)(WRITER)).toEqual([[1, CHECKER], [2, THIRD]]);
    expect(seatsFor(2)(WRITER, [CHECKER])).toEqual([[1, THIRD], [2, FOURTH]]);
    expect(seatsFor(2)(THIRD, [WRITER])).toEqual([[1, CHECKER], [2, FOURTH]]);       // a backup writer wrote: it does not attack its own answer
    expect(seatsFor(0)(WRITER)).toEqual([]);
    expect(seatsFor(3)(WRITER, [CHECKER, THIRD, FOURTH])).toEqual([[1, FIFTH]]);     // fewer than the receipt's number is no error
  });

  it("keeps an AI at the seat its attack is recorded at, also when it failed since at another step, and only within the turn", () => {
    expect(seatsFor(2, { "ENDGAME:ATTACK:1": FOURTH })(WRITER)).toEqual([[1, FOURTH], [2, CHECKER]]);
    expect(seatsFor(2, { "ENDGAME:ATTACK:2": THIRD })(WRITER, [THIRD])).toEqual([[1, CHECKER], [2, THIRD]]);
    expect(seatsFor(2, { "ENDGAME:ATTACK:1": FOURTH }, 1)(WRITER)).toEqual([[1, CHECKER], [2, THIRD]]);
    expect(seatsFor(2, { "ENDGAME:ATTACK:4": FOURTH }, 1)(WRITER)).toEqual([[1, FOURTH], [2, CHECKER]]);
  });

  it("once the repair of this turn is bought: only those whose attack is recorded, so the repair is asked in the same words and never bought twice", () => {
    expect(seatsFor(2, { "ENDGAME:ATTACK:2": THIRD, "COMPOSER:SYNTHESIZER:RETRY:2": WRITER })(WRITER)).toEqual([[2, THIRD]]);
    expect(seatsFor(2, { "COMPOSER:SYNTHESIZER:RETRY:4": THIRD })(THIRD)).toEqual([]);                      // a backup writer's repair
    expect(seatsFor(2, { "COMPOSER:SYNTHESIZER:RETRY:2": WRITER }, 1)(WRITER)).toEqual([[1, CHECKER], [2, THIRD]]);   // an earlier turn's is another answer's
  });

  it("in a one-company debate each other model once, so fewer seats than the receipt's number; the writer when it is alone", () => {
    const two = { candidates: backups.candidates.slice(0, 2) };
    const named = endGameAttackersFor({ backups: two, count: 3, turn: 0, answeredBy: () => [], oneCompany: true, modelOf: (ref) => ref });
    expect(named(CHECKER, []).map(({ n, seat }) => [n, seat.providerRef])).toEqual([[1, THIRD]]);
    expect(named(CHECKER, [THIRD]).map(({ n, seat }) => [n, seat.providerRef])).toEqual([[1, CHECKER]]);
  });

  it("no attack came back: the writer's own, even when it failed at another step; never once the repair of this turn is bought", () => {
    const two = { candidates: backups.candidates.slice(0, 2) };
    const lost = [{ n: 1, providerRef: THIRD, error: new Error("lost") }];
    const lastFor = (recorded: readonly string[], turn = 0) => endGameLastAttackerFor({ backups: two, count: 2, turn, modelOf: (ref) => ref,
      answeredBy: (matches) => recorded.filter((key) => matches(key)).map(() => CHECKER) })(CHECKER, lost);
    expect(lastFor([])).toMatchObject({ n: 2, seat: { providerRef: CHECKER } });
    for (const repair of ["COMPOSER:SYNTHESIZER:RETRY:2", "COMPOSER:SYNTHESIZER:RETRY:4"]) expect(lastFor([repair]), repair).toBeNull();
    expect(lastFor(["COMPOSER:SYNTHESIZER:RETRY:2"], 1)).toMatchObject({ n: 2 });
  });
});

describe("what is on record at the answer's keys", () => {
  /** An earlier copy's book: each answered call as the ledger keeps it, `[key, AI, the contract its prompt names]`. */
  const bookOf = (...held: readonly (readonly [string, string, string | null])[]) => createReplayBook({ earlierNodes: [], calls: recordedCalls(held.map(([callSiteKey, actorRef,
    contractId], at): RecordedAttempt => ({ callSiteKey, actorRef, contractId, contractHash: engineContractHash(), outcome: "OK", ledgerEntryRef: `ledger:${String(at)}`, rawArtifactRef: `raw:${String(at)}`,
    thinkingLevel: null, promptFingerprint: `fp:${String(at)}`, artifact: null }))) });
  const [FIRST, SECOND] = ["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:2"] as const;
  const seated = (book: ReturnType<typeof bookOf>): number => endGameAttackersFor({ turn: 0, oneCompany: false, modelOf: (ref) => ref, count: 2, answeredBy: endGameAnsweredBy(book),
    backups: { candidates: [CHECKER, THIRD, FOURTH].map((providerRef) => ({ provider: gatewayOf(says()).gateway, providerRef, maker: COMPANY[providerRef]! })) } })(WRITER, []).length;

  it("an ordinary answer's second round is never read as the end game's own repair, nor its first as the end game's writer", () => {
    const ordinary = bookOf([FIRST, WRITER, "report.answer.v6"], [SECOND, WRITER, "report.answer.v6"]);
    expect([seated(ordinary), endGameTurnOf(endGameAnsweredBy(ordinary), 1), ordinaryAnswerOnRecord(ordinary)]).toEqual([2, 1, true]);
    const own = bookOf([FIRST, WRITER, END_GAME_WRITE_CONTRACT_ID], [SECOND, WRITER, END_GAME_REPAIR_CONTRACT_ID]);
    expect([seated(own), endGameTurnOf(endGameAnsweredBy(own), 1), ordinaryAnswerOnRecord(own)]).toEqual([0, 0, false]);
    // A prompt that was not kept is nobody's.
    const unknown = bookOf([SECOND, WRITER, null]);
    expect([seated(unknown), ordinaryAnswerOnRecord(unknown)]).toEqual([2, false]);
  });

  it("reads the contract from the prompt as it was sent, for each call of the end game", async () => {
    const copy = copyOf({ script: says((key) => (key.startsWith("POST_COMPOSE_R9:EVALUATOR:1") ? { gaps: [GAP] } : undefined)) });
    await copy.run();
    expect(copy.requests.map((request) => contractIdOf(JSON.stringify(request.packet.messages)))).toEqual([END_GAME_WRITE_CONTRACT_ID, END_GAME_CHECK_CONTRACT_ID,
      END_GAME_ATTACK_CONTRACT_ID, END_GAME_ATTACK_CONTRACT_ID, END_GAME_REPAIR_CONTRACT_ID, END_GAME_CHECK_CONTRACT_ID]);
    for (const text of [null, "", "not json", "[]"]) expect(contractIdOf(text)).toBeNull();
  });
});

// Repairs of stage 1, Task 16: a debate that stopped inside its final answer and goes on under another release's words.
describe("an end game another release began", () => {
  const OLDER = "contract:another-release";
  const [WRITTEN, REPAIR, ATTACK_ONE] = ["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:2", "ENDGAME:ATTACK:1"] as const;
  const [FIRST_CHECK, BACKUP_CHECK] = ["POST_COMPOSE_R9:EVALUATOR:1", "POST_COMPOSE_R9:EVALUATOR:1:BACKUP"] as const;
  type Held = readonly [key: string, ref: string, contractId: string, reply: unknown];
  const OLD_WRITING: Held = [WRITTEN, WRITER, END_GAME_WRITE_CONTRACT_ID, ANSWER];
  const OLD_REPAIR: Held = [REPAIR, WRITER, END_GAME_REPAIR_CONTRACT_ID, REPAIRED];
  const OLD_ATTACK: Held = [ATTACK_ONE, THIRD, END_GAME_ATTACK_CONTRACT_ID, NOTHING];
  /** The real book over those answered calls, each asked in other words than this copy's. `seal`: what they were asked under. */
  const recordOf = (seal: string, ...held: readonly Held[]): ReplayBook => createReplayBook({ earlierNodes: [], calls: recordedCalls(held.map(([callSiteKey, actorRef,
    contractId, said], at): RecordedAttempt => ({ callSiteKey, actorRef, contractId, contractHash: seal, outcome: "OK", ledgerEntryRef: `ledger:${String(at)}`,
    rawArtifactRef: `raw:old:${String(at)}`, thinkingLevel: null, promptFingerprint: `old-words:${String(at)}`, artifact: { rawText: JSON.stringify({ id: "x", model: "m",
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }, choices: [{ message: { role: "assistant", content: JSON.stringify(said) }, finish_reason: "stop" }] }),
    provider: "openai-compatible-http", modelId: "m", maker: "x", modelVersion: "1", thinkingTokens: null, attempt: 1 } }))) });
  const boughtKeys = (copy: ReturnType<typeof copyOf>): readonly string[] => copy.bought.map((at) => at.split(" ")[0]!);

  it("all writers fail once after an upload: the next try asks them again in its own turn", async () => {
    const failing = copyOf({ record: recordOf(OLDER, OLD_WRITING), now: 1, script: says((key) => (key.startsWith("COMPOSER:") ? down() : undefined)) });
    await expect(failing.run()).rejects.toMatchObject({ code: END_GAME_WRITE_FAILED });
    // The planned writer at turn 1's own name, then the backup writers there: never a name of turn 0.
    expect(new Set(boughtKeys(failing))).toEqual(new Set(["COMPOSER:SYNTHESIZER:RETRY:5", "COMPOSER:SYNTHESIZER:RETRY:7"]));
    const next = copyOf({ record: recordOf(OLDER, OLD_WRITING), now: 2 });
    const served = await next.run();
    expect(boughtKeys(next)).toEqual(["COMPOSER:SYNTHESIZER:RETRY:9", "POST_COMPOSE_R9:EVALUATOR:9", "ENDGAME:ATTACK:7", "ENDGAME:ATTACK:8"]);
    expect([served.endGame.title, served.served.checked]).toEqual([ANSWER.title, true]);
    // The same record under this seal steers as today: the turn whose writer answered goes on.
    const own = copyOf({ record: recordOf(engineContractHash(), OLD_WRITING), now: 2 });
    await own.run();
    expect(boughtKeys(own)[0]).toBe(WRITTEN);
  });

  it("an old repair on record: every attacker of the plan is asked", async () => {
    const held = [OLD_WRITING, OLD_REPAIR, OLD_ATTACK] as const;
    const attacksOf = (copy: ReturnType<typeof copyOf>) => boughtKeys(copy).filter((key) => key.startsWith("ENDGAME:"));
    const copy = copyOf({ record: recordOf(OLDER, ...held) });
    await copy.run();
    expect(attacksOf(copy)).toEqual([ATTACK_ONE, "ENDGAME:ATTACK:2"]);
    const own = copyOf({ record: recordOf(engineContractHash(), ...held) });
    await own.run();
    expect(attacksOf(own)).toEqual([ATTACK_ONE]);
  });

  it("an old repair without a check on record: the first check is asked, with its backups", async () => {
    const script = says((key) => (key === FIRST_CHECK ? down() : undefined));
    const copy = copyOf({ record: recordOf(OLDER, OLD_WRITING, OLD_REPAIR), script });
    const served = await copy.run();
    expect(boughtKeys(copy).filter((key) => key.startsWith("POST_COMPOSE_R9:"))).toEqual([FIRST_CHECK, BACKUP_CHECK]);
    expect(served.served.checked).toBe(true);
    expect(served.endGame).not.toHaveProperty("unchecked");
    const own = copyOf({ record: recordOf(engineContractHash(), OLD_WRITING, OLD_REPAIR), script });
    await own.run();
    expect(boughtKeys(own).filter((key) => key.startsWith("POST_COMPOSE_R9:"))).toEqual([]);
  });

  it("a recorded call that names no seal steers nothing", () => {
    const { contractHash: _seal, ...unsealed } = { contractHash: "", callSiteKey: WRITTEN, actorRef: WRITER, contractId: END_GAME_WRITE_CONTRACT_ID, outcome: "OK",
      ledgerEntryRef: "ledger", rawArtifactRef: "raw", thinkingLevel: null, promptFingerprint: "words", artifact: null } satisfies RecordedAttempt;
    const book = createReplayBook({ earlierNodes: [], calls: recordedCalls([unsealed]) });
    expect([endGameAnsweredBy(book)(() => true), ordinaryAnswerOnRecord(book)]).toEqual([[], false]);
    expect(endGameAnsweredBy(recordOf(OLDER, OLD_WRITING), OLDER)(() => true)).toEqual([WRITER]);
  });
});

describe("whether a debate whose end game failed is tried again", () => {
  const may = async (): Promise<void> => undefined;
  const turnOf = (turn: number, retried: boolean, reopened: boolean, failedContinues: number | null) => ({ turn, retried, reopened, failedContinues });

  it("the first turn, its retry and the first Continue are; the second Continue is the last, and so is a retry nobody can continue", async () => {
    for (const again of [turnOf(0, false, false, 0), turnOf(0, false, false, null), turnOf(1, true, false, 0), turnOf(2, true, true, 0)]) expect(await endGameLastTryOf(again, may)).toBeNull();
    for (const last of [turnOf(3, true, true, 1), turnOf(4, true, true, 2), turnOf(1, true, false, null)]) expect(await endGameLastTryOf(last, may)).toBe("LAST_TURN");
  });

  it("none is once the run used every attempt its receipt allows, on any turn; any other error leaves as it came", async () => {
    const refusing = (error: Error) => async (): Promise<void> => { throw error; };
    expect(await endGameLastTryOf(turnOf(0, false, false, 0), refusing(new TypedDomainError("RUN_COST_ENVELOPE_EXHAUSTED", "test-layer")))).toBe("ATTEMPT_CEILING");
    await expect(endGameLastTryOf(turnOf(3, true, true, 1), refusing(STOP))).rejects.toBe(STOP);
  });
});

/* ----------------------------------------------------------------- the material */

/** A path with `count` points of `chars` characters each. */
const heavyPath = (no: number, count: number, chars: number): PathsDossierPath => path(no, {
  points: Array.from({ length: count }, (_, at) => point(`q-${String(no)}-${String(at)}`, padded(`Point ${String(at)} of path ${String(no)}.`, chars), { side: "for" }))
});
const longestAttackText = padded("The dough tears when the butter goes in too warm.", 9_000);
const example = (name: string, chars: number): string => padded(`${name}: flour 500 g, butter 180 g, sugar 120 g, 4 eggs.`, chars);
/** One path cites the page "cited" (site and title, as a point's source names it); nobody the other. */
const LARGE: Partial<EndGameRunInput> = {
  paths: [path(1, { points: [...heavyPath(1, 12, 60_000).points, point("a-9", longestAttackText)],
    sources: [{ pointId: "q-1-0", site: "bakery.example", link: null, title: "Page cited", quote: "flour 500 g", line: null }] }), heavyPath(2, 12, 60_000)],
  packs: debateWebPacks([
    pack("b1", [[page("cited"), [example("Cited", 16_000)]], [page("plain", { rank: 2 }), [padded("A passing fact.", 11_000)]]]),
    pack("b2", [[page("uncited"), [example("Uncited", 90_000)]]])
  ])
};

/**
 * A wide debate as the AIs really write one: `count` paths, each with its answer, about 1,200 characters settled in 12 lines, and `attacks`
 * objections of `chars` characters, each with its answer. An amount in every settled line.
 */
const LATIN = "The dough needs a longer rest here because the butter slows the yeast and the crumb stays tight unless it warms. ";
const CYRILLIC = "Тесту нужен более долгий отдых, потому что масло замедляет дрожжи и мякиш остаётся плотным, если он не согрет. ";
const wide = (count: number, words: string, attacks: number, chars: number): readonly PathsDossierPath[] => Array.from({ length: count }, (_, at) => {
  const no = String(at + 1);
  const long = (start: string, length: number): string => `${start}: ${words.repeat(Math.ceil(length / words.length))}`.slice(0, length - 1) + ".";
  const each = <T,>(times: number, of: (row: string) => T): T[] => Array.from({ length: times }, (__, row) => of(`${no}-${String(row)}`));
  return path(at + 1, { title: long(`T${no}`, 60), question: long(`Q${no}`, 150),
    outcome: settling(Array.from({ length: 12 }, (__, row) => long(`${String(100 * (at + 1) + row)} g`, 100)).join("\n"),
      { text: { line: long(`L${no}`, 160), summary: long(`S${no}`, 600), fate: "HELD_UP" }, rests_on: [`a-${no}-0`] }),
    points: [...each(attacks, (id) => point(`a-${id}`, long(`A${id}`, chars))), ...each(attacks, (id) => point(`r-${id}`, long(`R${id}`, chars), { onId: `a-${id}`, side: "for" }))] });
});

describe("endGameMaterialOf", () => {
  it("gives the main answer's dossier, then what was asked for, the notebook, the pages and the length line, the same on every call", async () => {
    const built = (await materialOf({ packs: debateWebPacks([pack("b1", [[page("p1"), [example("One", 600)]]])]) }))!;
    const names = built.material.shared.map((entry) => entry.name);
    expect(names.slice(-4)).toEqual(["wanted", "notebook", "pages", "answer_length"]);
    expect(names.slice(0, 2)).toEqual(["question", "first_debate"]);
    expect(fieldOf(built, "wanted")).toBe(BRIEF);
    expect(JSON.parse(fieldOf(built, "pages"))).toEqual([{ path: "A1",
      pages: [{ ref: "W1", title: "Page p1", site: "bakery.example", date: null, extracts: [example("One", 600)] }] }]);
    expect([...built.material.refs].sort()).toEqual(["A1", "A2", "N1", "N2", "N3", "N4", "N5", "N6", "P1", "P2", "P3", "P4", "W1"]);
    expect(built.cuts).toEqual([]);
    expect([built.nodesOfRef.get("A1"), built.nodesOfRef.get("P2"), built.nodesOfRef.get("N4"), built.nodesOfRef.get("W1")])
      .toEqual([["root-1"], ["a-1"], ["a-1", "r-1"], undefined]);
  });

  it("has no pages field in a debate that kept none", async () => {
    expect((await materialOf({}))!.material.shared.map((entry) => entry.name)).not.toContain("pages");
  });

  it("holds the texts behind every ref: a path's root statement, an entry's own, an answered attack's fix, an example's extract", async () => {
    const built = (await materialOf({ rootStatements: new Map([["b1", "The root says 38 hours."]]),
      packs: debateWebPacks([pack("b2", [[page("p1"), [example("One", 600)]]])]) }))!;
    expect(built.textsOfRef.get("A1")).toContain("The root says 38 hours.");
    expect(built.textsOfRef.get("N2")).toEqual(["Butter: 180 g"]);
    expect(built.textsOfRef.get("N4")).toContain("Give it 14 hours then.");
    expect(built.textsOfRef.get(examplesOf(built.notebook)[0]!.ref)).toEqual(["Page p1", example("One", 600)]);
    expect([...built.material.refs].filter((ref) => !built.textsOfRef.has(ref))).toEqual([]);
  });

  it("cuts, over the size line, the points to six a path, then all of them, then page texts, then examples nobody cites; never an entry", async () => {
    const built = await materialOf(LARGE);
    expect(built!.cuts).toEqual(["POINTS_SIX", "NO_POINTS", "PAGE_TEXTS", "UNUSED_EXAMPLES"]);
    expect(fieldOf(built, "notebook")).toContain(longestAttackText);
    expect(fieldOf(built, "pages")).toContain(example("Cited", 16_000));
    expect(fieldOf(built, "pages")).not.toContain("Uncited:");
    // What was argued counts for the amounts check, whatever the calls were given.
    expect(built!.textsOfRef.get("A2")!.filter((text) => text.startsWith("Point "))).toHaveLength(12);
    // Every page still has its place, and the refs of the points are the same whatever was cut.
    expect((JSON.parse(fieldOf(built, "pages")) as { pages: unknown[] }[]).map((entry) => entry.pages.length)).toEqual([2, 1]);
  });

  it("names only the cuts it made", async () => {
    // The points come back as far as the room a later cut made lets them: nothing is cut that need not be.
    const pagesOnly = (await materialOf({ ...LARGE, paths: PATHS }))!;
    expect(pagesOnly.cuts).toEqual(["PAGE_TEXTS", "UNUSED_EXAMPLES"]);
    expect([...pagesOnly.material.refs].filter((ref) => ref.startsWith("P"))).toEqual(["P1", "P2", "P3", "P4"]);
    expect((await materialOf({ paths: [heavyPath(1, 12, 7_000), heavyPath(2, 12, 7_000)] }))!.cuts).toEqual(["POINTS_SIX"]);
  });

  it("is null when the notebook alone is too large, also without the room for code's gaps, and says the sizes only", async () => {
    const logged: [string, Record<string, unknown>][] = [];
    expect(await materialOf({ ...LARGE, brief: padded("A recipe.", 300_000), log: (event, detail) => { logged.push([event, detail]); } })).toBeNull();
    expect(logged).toEqual([["END_GAME_MATERIAL_TOO_LARGE", { paths: 2, entries: expect.any(Number), bodyBytes: expect.any(Number), addedBytes: expect.any(Number) }]]);
  });

  it("a wide debate of realistic length still fits: past every cut, only the room for code's gaps is given up, and that is told in sizes", async () => {
    for (const [paths, chars] of [[wide(7, LATIN, 3, 900), "Latin"], [wide(6, CYRILLIC, 2, 900), "Cyrillic"]] as const) {
      const logged: [string, Record<string, unknown>][] = [];
      const built = await materialOf({ paths, log: (event, detail) => { logged.push([event, detail]); } });
      expect([chars, built === null]).toEqual([chars, false]);
      expect(logged).toEqual([["END_GAME_GAP_ROOM_GIVEN_UP", { paths: paths.length, entries: built!.notebook.entries.length, gapRoomBytes: expect.any(Number) }]]);
      // No entry is cut.
      for (const entry of built!.notebook.entries) expect(fieldOf(built, "notebook")).toContain(JSON.stringify(entry.text).slice(1, -1));
    }
    // A debate that fits with that room keeps it, and says nothing.
    const quiet: string[] = [];
    expect(await materialOf({ paths: wide(3, LATIN, 3, 900), log: (event) => { quiet.push(event); } })).not.toBeNull();
    expect(quiet).toEqual([]);
  });

  it("the widest debate in a wider script has no material, while the ordinary answer's still fits", async () => {
    const paths = wide(7, CYRILLIC, 3, 1_500);
    expect(await materialOf({ paths })).toBeNull();
    const { input } = copyOf({ over: { paths } });
    expect((await fitDossierToTokenLine(pathsDossierInput(input), undefined, () => undefined)).kind).toBe("BUILT");
  });

  it("says of every example either that it was found, and gives its text, or that it was set aside", async () => {
    const dropped = (await materialOf(LARGE))!;
    expect(examplesOf(dropped.notebook).map((entry) => [entry.text, entry.status])).toEqual([["Page cited", "FOUND"], ["Page uncited", "SET_ASIDE"]]);
    expect(fieldOf(dropped, "notebook")).toContain("\"status\":\"set aside\"");
    expect(dropped.textsOfRef.get(examplesOf(dropped.notebook)[1]!.ref)).toEqual(["Page uncited"]);
  });

  it("puts an example the pack's own size left out back whole", async () => {
    const theWholeExtract = example("Long", 20_000);                                     // a pack shows 12,000 bytes
    const built = (await materialOf({ packs: debateWebPacks([pack("b1", [[page("p1"), [padded("A fact.", 900)]], [page("p2", { rank: 2 }), [theWholeExtract]]])]) }))!;
    expect(fieldOf(built, "pages")).toContain(theWholeExtract);
    expect(fieldOf(built, "pages")).toContain("A fact.");
    expect(examplesOf(built.notebook).map((entry) => entry.status)).toEqual(["FOUND"]);
  });

  it("asks the address of each page that holds an example, and only of those, and names it", async () => {
    const asked: string[] = [];
    const built = (await materialOf({ pageLinkOf: async (pageId) => { asked.push(pageId); return `https://bakery.example/${pageId}`; },
      packs: debateWebPacks([pack("b1", [[page("p1"), [example("One", 600)]], [page("p2", { rank: 2 }), ["A fact."]]]), pack("b2", [[page("p1"), [example("One", 600)]]])]) }))!;
    expect(asked).toEqual(["p1"]);
    expect(examplesOf(built.notebook).map((entry) => entry.page)).toEqual([{ title: "Page p1", site: "bakery.example", link: "https://bakery.example/p1" }]);
  });

  it("leaves room so the check and the repair, which read the answer and what was found too, stay under the size line", async () => {
    // A notebook of 60 settled lines and 24 attacks, nobody's entry accounted for: code's gaps then repeat every one of them.
    const settled = Array.from({ length: 60 }, (_, at) => `Item ${String.fromCharCode(97 + (at % 26))}${"x".repeat(at)}: ${String(at + 1)} g`).join("\n");
    const attacks = Array.from({ length: 24 }, (_, at) => point(`t-${String(at)}`, padded(`Attack ${String(at)}.`, 900), { disputed: true }));
    const paths = [path(1, { outcome: settling(settled), points: [...attacks, ...heavyPath(1, 40, 900).points] }), heavyPath(2, 40, 900)];
    const longAnswer = { ...ANSWER, entries: [], parts: [{ heading: null, lines: Array.from({ length: 25 }, () => line(padded("A step.", 390), { rests_on: ["A1"] })) }],
      why_this_version: padded("Because.", 3_900), stands_against: padded("Still.", 3_900), what_next: padded("Next.", 3_900) };
    const copy = copyOf({ plan: "pro", over: { paths }, script: says((key) => (key.startsWith("ENDGAME:") ? { found: padded("Burns.", 3_900), why: padded("Thin.", 3_900), fix: padded("Tray.", 3_900), line: null }
      : key.startsWith("POST_") ? { gaps: Array.from({ length: 5 }, () => ({ gap: padded("Missing.", 900), entry: null, line: null, change: padded("Add.", 900) })) }
        : key.endsWith(":1") ? longAnswer : { ...longAnswer, checking_changed: "It changed." })) });
    await copy.run();
    expect(copy.keys()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "ENDGAME:ATTACK:1", "ENDGAME:ATTACK:2", "ENDGAME:ATTACK:3",
      "COMPOSER:SYNTHESIZER:RETRY:2", "POST_COMPOSE_R9:EVALUATOR:2"]);
    const findings = readPromptFrame(copy.requests[5]!.packet).fields.find((entry) => entry.name === "findings")!.content;
    expect((JSON.parse(findings) as unknown[]).length).toBeGreaterThan(80);
    expect(copy.requests.map((request) => pathRewriteBodyFits(pathRewriteBodyBytes(request.packet)))).toEqual(copy.requests.map(() => true));
  });
});

/* ----------------------------------------------------------------- the run */

describe("runEndGame", () => {
  it("writes the answer, stores it with its notebook and serves its two plain texts", async () => {
    const { store, written } = storeOf();
    const copy = copyOf({ store });
    const served = await copy.run();
    expect(copy.keys()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "ENDGAME:ATTACK:1", "ENDGAME:ATTACK:2"]);
    expect(copy.requests.map((request) => [request.subjectItemId, request.lane, request.role, request.bound])).toEqual([
      [PATHS_MAIN_ANSWER_SUBJECT, "served", "SYNTHESIZER", INVESTIGATION_REPORT_POLICY.answerBound],
      ...[1, 2, 3].map(() => [PATHS_MAIN_ANSWER_SUBJECT, "served", "EVALUATOR", INVESTIGATION_REPORT_POLICY.firstDebateCheckerBound])]);
    expect(copy.requests.map((request) => readPromptFrame(request.packet).contractId)).toEqual([END_GAME_WRITE_CONTRACT_ID, END_GAME_CHECK_CONTRACT_ID,
      END_GAME_ATTACK_CONTRACT_ID, END_GAME_ATTACK_CONTRACT_ID]);
    expect(copy.requests.map((request) => request.providerRef)).toEqual([WRITER, CHECKER, CHECKER, THIRD]);
    expect(served.segments.map((segment) => segment.text)).toEqual([...endGamePlainTexts(written[0]!.endGame)]);
    expect(served.segments.map((segment) => [segment.segmentId, segment.loadBearing, segment.assertedNodeRefs])).toEqual([
      ["s1", true, ["p-1", "root-1", "p-2"]], ["s2", false, ["p-1", "a-1", "r-1", "p-2"]]]);
    expect(served.served).toEqual({ artifactRef: `raw:COMPOSER:SYNTHESIZER:INITIAL:1 ${WRITER}`, attempt: 1,
      checkRefs: [`raw:POST_COMPOSE_R9:EVALUATOR:1 ${CHECKER}`], checked: true });
    expect(written[0]!.notebook.written).toEqual({ artifact_ref: served.served.artifactRef, attempt: 1, check_refs: served.served.checkRefs, checked: true });
    expect(written[0]!.endGame).toMatchObject({ asked_for: ASKED_FOR, title: "One large panettone", builds_on: null, harm: false, open: [], checking_changed: null });
    expect(served.endGame.parts[0]!.lines.map((one) => [one.state, one.unargued_amount])).toEqual([["SETTLED", false], ["SETTLED", false], ["SETTLED", false]]);
    expect(written[0]!.endGame).not.toHaveProperty("unchecked");
  });

  it("an answer nobody could check says so in what is stored and served, once; a backup checker's check is a check", async () => {
    const noCheck = says((key) => (key.startsWith("POST_COMPOSE_R9:EVALUATOR:1") ? down() : undefined));
    const { store, written, held } = storeOf();
    const served = await copyOf({ store, script: noCheck }).run();
    expect(served.served.checked).toBe(false);
    expect(written[0]!.endGame.unchecked).toBe(true);
    expect(served.endGame).toEqual(held.endGame);
    expect(served.endGame.unchecked).toBe(true);
    // Its text says nothing of it: what a page should say is not decided.
    const { unchecked: _mark, ...same } = served.endGame;
    expect(served.segments.map((segment) => segment.text)).toEqual([...endGamePlainTexts(same)]);
    // Read back by the next copy, it still says so.
    expect((await copyOf({ store }).run()).endGame.unchecked).toBe(true);
    const backup = await copyOf({ script: says((key) => (key === "POST_COMPOSE_R9:EVALUATOR:1" ? down() : undefined)) }).run();
    expect(backup.served.checked).toBe(true);
    expect(backup.endGame).not.toHaveProperty("unchecked");
  });

  it("an answer nobody could check is asked about before it is stored: a copy that has to wait stores nothing; a checked one is not asked about", async () => {
    const noCheck = says((key) => (key.startsWith("POST_COMPOSE_R9:EVALUATOR:1") ? down() : undefined));
    const asked: string[] = [];
    const { store, written } = storeOf();
    await expect(copyOf({ store, script: noCheck, over: { companiesAway: { ensureEnough: (moment) => { asked.push(moment); return Promise.reject(STOP); } } } }).run())
      .rejects.toBe(STOP);
    expect([asked, written]).toEqual([["RESULT"], []]);
    // Going on, it is stored as it always was.
    await copyOf({ store, script: noCheck, over: { companiesAway: { ensureEnough: () => null } } }).run();
    expect(written[0]!.endGame.unchecked).toBe(true);
    await copyOf({ over: { companiesAway: { ensureEnough: (moment) => { asked.push(moment); return null; } } } }).run();
    expect(asked).toEqual(["RESULT"]);
  });

  it("makes exactly the most calls the price counts: three on Free, six with two attackers, seven with three", async () => {
    const finding = says((key) => (key.startsWith("ENDGAME:") ? ATTACK : key === "POST_COMPOSE_R9:EVALUATOR:1" ? { gaps: [GAP] } : undefined));
    for (const [plan, calls] of [["free", 3], ["plus", 6], ["pro", 7]] as const) {
      const copy = copyOf({ plan, script: finding });
      await copy.run();
      expect([plan, copy.requests.length]).toEqual([plan, calls]);
    }
  });

  it("serves the very structure and texts its row reads back as, also with a space at the edge of what it holds", async () => {
    // A page's title cut after a space, on an example the answer neither uses nor sets aside.
    const packs = debateWebPacks([pack("b1", [[page("p1", { title: "A panettone recipe cut after a word " }), [example("One", 600)]]])]);
    const { store, held } = storeOf();
    const served = await copyOf({ store, over: { packs, askedFor: ` ${ASKED_FOR} ` } }).run();
    expect(held.endGame!.open.map((item) => item.text)).toContain("A panettone recipe cut after a word");
    expect(served.endGame).toEqual(held.endGame);
    expect(served.segments.map((segment) => segment.text)).toEqual([...endGamePlainTexts(held.endGame!)]);
  });

  it("reads a stored answer back and asks nobody, with the same segments and the same reference", async () => {
    const { store } = storeOf();
    const first = await copyOf({ store }).run();
    const second = copyOf({ store });
    expect(await second.run()).toEqual(first);
    expect(second.requests).toEqual([]);
  });

  it("a copy that comes back after any answered call buys none of them again and seats the same AI at the same key", async () => {
    // Copy 1: the planned checker is down, so another AI checks and the third company takes seat 1; then the copy ends.
    const book = new Map<string, string>();
    const first = copyOf({ book, script: says((key, ref) => (key === "POST_COMPOSE_R9:EVALUATOR:1" ? down() : key === "ENDGAME:ATTACK:2" ? (() => { throw STOP; })()
      : key === "ENDGAME:ATTACK:1" && ref === CHECKER ? down() : undefined)) });
    await expect(first.run()).rejects.toBe(STOP);
    const attacker = answeredIn(book)((key) => key === "ENDGAME:ATTACK:1");
    expect(attacker).toEqual([THIRD]);
    // Copy 2: the planned checker answers now, so nobody failed; without the record it would take seat 1 itself.
    const second = copyOf({ book });
    await second.run();
    expect(second.requests.filter((request) => request.callSiteKey === "ENDGAME:ATTACK:1").map((request) => request.providerRef)).toEqual([THIRD]);
    expect(second.bought).toEqual([`POST_COMPOSE_R9:EVALUATOR:1 ${CHECKER}`, `ENDGAME:ATTACK:2 ${CHECKER}`]);
  });

  it("stops with END_GAME_WRITE_FAILED, storing nothing, when no AI could write; a stop of this copy leaves as it came", async () => {
    const { store, written } = storeOf();
    const failed = copyOf({ store, script: says((key) => (key.startsWith("COMPOSER:") ? down() : undefined)) });
    await expect(failed.run()).rejects.toMatchObject({ code: END_GAME_WRITE_FAILED });
    expect(failed.keys()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:3", "COMPOSER:SYNTHESIZER:RETRY:3"]);
    await expect(copyOf({ store, script: says(() => { throw STOP; }) }).run()).rejects.toBe(STOP);
    expect(written).toEqual([]);
  });

  it("is none, asking nobody and storing nothing, when the material is too large whatever is given up; the same in every copy and turn", async () => {
    const { store, written } = storeOf();
    for (const over of [{ ...LARGE, brief: padded("A recipe.", 300_000) }, { paths: wide(7, CYRILLIC, 3, 1_500) }]) {
      for (const now of [0, 0, 2]) {
        const copy = copyOf({ over, store, now });
        expect(await runEndGame(copy.input)).toBeNull();
        expect([copy.requests, copy.waived]).toEqual([[], []]);
        expect(copy.logged.map((entry) => Object.keys(JSON.parse(entry) as object))).toEqual([["event", "runId", "paths", "entries", "bodyBytes", "addedBytes"]]);
        expect(copy.logged[0]).toContain("END_GAME_MATERIAL_TOO_LARGE");
      }
    }
    expect(written).toEqual([]);
  });

  it("a wide debate is written, checked and repaired like any other once code's room is given up", async () => {
    const paths = wide(7, LATIN, 3, 900);
    const entries = (await materialOf({ paths }))!.notebook.entries;
    const whole = { ...ANSWER, parts: paths.map((of) => ({ heading: null, lines: entries.filter((entry) => entry.kind === "SETTLED" && entry.path_id === of.pathId)
      .map((entry) => line(entry.text, { rests_on: [entry.ref] })) })), entries: entries.map((entry) => ({ entry: entry.ref, used: true, why: null })) };
    const copy = copyOf({ over: { paths }, script: says((key) => (key.startsWith("COMPOSER:") ? key.endsWith(":2") ? { ...whole, checking_changed: "The oven was added." } : whole
      : key === "POST_COMPOSE_R9:EVALUATOR:1" ? { gaps: [GAP] } : undefined)) });
    const served = await copy.run();
    expect([served.served.attempt, served.served.checked]).toEqual([2, true]);
    expect(copy.keys()).toEqual(["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "ENDGAME:ATTACK:1", "ENDGAME:ATTACK:2", "COMPOSER:SYNTHESIZER:RETRY:2",
      "POST_COMPOSE_R9:EVALUATOR:2"]);
  });

  it("a repair too large once code's room is given up is never sent: the first answer is served with what was found", async () => {
    // A long answer that accounts for nothing, so code's gaps repeat every entry.
    const { store, written } = storeOf();
    const copy = copyOf({ store, over: { paths: wide(7, LATIN, 3, 1_500) }, script: says((key) => (key === "COMPOSER:SYNTHESIZER:INITIAL:1"
      ? { ...ANSWER, parts: [{ heading: null, lines: Array.from({ length: 25 }, () => line(padded("A step.", 390), { rests_on: ["A1"] })) }], entries: [],
        why_this_version: padded("Because.", 3_900), stands_against: padded("Still.", 3_900), what_next: padded("Next.", 3_900) } : key.startsWith("POST_") ? { gaps: [{ ...GAP, entry: null }] } : undefined)) });
    const served = await copy.run();
    expect(served.served.attempt).toBe(1);
    expect(copy.bought.some((at) => at.startsWith("COMPOSER:SYNTHESIZER:RETRY:2"))).toBe(false);
    expect(copy.logged.some((entry) => entry.includes("END_GAME_REPAIR_FAILED"))).toBe(true);
    expect(written).toHaveLength(1);
    expect(served.endGame.parts[0]!.lines[0]).toMatchObject({ state: "STILL_OPEN", why: GAP.gap });
    // Nothing is lost: every settled line and every objection is in the answer's open list.
    expect(served.endGame.open.filter((entry) => entry.mark === "SETTLED_LEFT_OUT")).toHaveLength(105);
  });

  it("writes in the next turn after a failed one, and hands the failed turns' calls to the site once its writer answered", async () => {
    const copy = copyOf({ now: 2 });
    const served = await copy.run();
    expect(copy.keys()).toEqual(["COMPOSER:SYNTHESIZER:RETRY:9", "POST_COMPOSE_R9:EVALUATOR:9", "ENDGAME:ATTACK:7", "ENDGAME:ATTACK:8"]);
    expect(served.served.attempt).toBe(1);
    expect(copy.waived).toHaveLength(22);
    expect(copy.waived).toEqual(expect.arrayContaining(["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:8", "POST_COMPOSE_R9:EVALUATOR:5:BACKUP", "ENDGAME:ATTACK:6"]));
    expect(copy.waived.filter((key) => copy.keys().includes(key))).toEqual([]);
    const failed = copyOf({ now: 1, script: says((key) => (key.startsWith("COMPOSER:") ? down() : undefined)) });
    await expect(failed.run()).rejects.toMatchObject({ code: END_GAME_WRITE_FAILED });
    expect(failed.waived).toEqual([]);
  });

  it("goes on in the turn whose writer answered when the store failed, and buys nothing again", async () => {
    const book = new Map<string, string>();
    const broken = new Error("the database is away");
    await expect(copyOf({ book, store: storeOf(broken).store }).run()).rejects.toBe(broken);
    const { store, written } = storeOf();
    const next = copyOf({ book, store, now: 1 });
    await next.run();
    expect([next.bought, next.waived, written.length]).toEqual([[], [], 1]);
  });

  it("serves the answer another copy stored first; the one just written when that row does not read, or the debate was erased", async () => {
    const theirs = storeOf();
    await copyOf({ store: theirs.store, script: says((key) => (key.startsWith("COMPOSER:") ? { ...ANSWER, title: "Their panettone" } : undefined)) }).run();
    let reads = 0;
    const late: EndGameRunInput["store"] = { ...theirs.store, readEndGame: async (...args) => ((reads += 1) === 1 ? null : theirs.store.readEndGame(...args)) };
    expect((await copyOf({ store: late }).run()).endGame.title).toBe("Their panettone");
    for (const outcome of ["ALREADY", "RUN_ERASED"] as const) expect((await copyOf({ store: storeOf(outcome).store }).run()).endGame.title).toBe("One large panettone");
    // Its notebook does not read, or names no reply: the texts are still the stored ones, with the replies of this writing.
    for (const notebook of [null, { ...theirs.held.notebook!, written: null }]) {
      const served = await copyOf({ store: storeOf("ALREADY", { endGame: theirs.held.endGame, notebook }).store }).run();
      expect(served.endGame.title).toBe("Their panettone");
      expect(served.segments.map((segment) => segment.text)).toEqual([...endGamePlainTexts(theirs.held.endGame!)]);
      expect(served.segments[0]!.assertedNodeRefs).toEqual(["p-1", "root-1", "p-2"]);
      expect(served.served).toMatchObject({ artifactRef: `raw:COMPOSER:SYNTHESIZER:INITIAL:1 ${WRITER}`, attempt: 1, checked: true });
    }
  });

  it("an end game another copy stored while the ordinary answer was written is what is served, also when its notebook does not read", async () => {
    const theirs = storeOf();
    const first = await copyOf({ store: theirs.store }).run();
    const ordinary = { artifactRef: "raw:ordinary", attempt: 2, checkRefs: ["raw:check"] };
    const read = (store: EndGameRunInput["store"]) => endGameStoredMeanwhile({ runId: RUN, question: QUESTION, paths: PATHS, answerWords: 300, store }, ordinary);
    expect(await read(storeOf().store)).toBeNull();
    expect(await read(theirs.store)).toEqual(first);
    for (const notebook of [null, { ...theirs.held.notebook!, written: null }]) {
      const told = (await read(storeOf("ALREADY", { endGame: theirs.held.endGame, notebook }).store))!;
      expect(told.endGame).toEqual(first.endGame);
      expect(told.segments.map((segment) => [segment.text, segment.assertedNodeRefs])).toEqual([...endGamePlainTexts(first.endGame)].map((text) => [text, ["root-1", "root-2"]]));
      expect(told.segments.filter((segment) => segment.loadBearing)).toHaveLength(1);
      expect(told.served).toEqual({ ...ordinary, checked: false });
    }
  });

  it("buys one repair for a debate whose check nobody answered: a copy that comes back after the repair asks no new check for it", async () => {
    // Copy 1: every checker is down, an attack is found, the repair is bought; then the copy ends.
    const book = new Map<string, string>();
    const attacks = (key: string) => (key.startsWith("ENDGAME:") ? ATTACK : undefined);
    const first = copyOf({ book, script: says((key) => (key.startsWith("POST_COMPOSE_R9:EVALUATOR:1") ? down()
      : key.startsWith("POST_COMPOSE_R9:EVALUATOR:2") ? (() => { throw STOP; })() : attacks(key))) });
    await expect(first.run()).rejects.toBe(STOP);
    expect([...book.keys()].filter((at) => at.startsWith("COMPOSER:"))).toEqual([`COMPOSER:SYNTHESIZER:INITIAL:1 ${WRITER}`, `COMPOSER:SYNTHESIZER:RETRY:2 ${WRITER}`]);
    // Copy 2: the checkers answer now, and would find something else to repair.
    const second = copyOf({ book, script: says((key) => (key.startsWith("POST_COMPOSE_R9:EVALUATOR:1") ? { gaps: [GAP] } : attacks(key))) });
    const repairs = () => second.requests.filter((request) => request.callSiteKey === "COMPOSER:SYNTHESIZER:RETRY:2").map((request) => request.packet);
    const served = await second.run();
    expect(second.bought).toEqual([`POST_COMPOSE_R9:EVALUATOR:2 ${CHECKER}`]);
    // Nobody was asked for the first check, and the log says that once: no check failed and no backup checker was used.
    const checksIn = (logged: readonly string[]) => logged.map((entry) => JSON.parse(entry) as { event: string }).filter(({ event }) => /CHECK/u.test(event));
    expect(checksIn(second.logged)).toEqual([{ event: "END_GAME_CHECK_NOT_ASKED", runId: RUN, step: "CHECK", readBack: false }]);
    const sent = first.requests.find((request) => request.callSiteKey === "COMPOSER:SYNTHESIZER:RETRY:2")!.packet;
    expect(repairs().map((packet) => readPromptFrame(packet).fields)).toEqual([readPromptFrame(sent).fields]);
    expect(served.served.attempt).toBe(2);
    // A check that is recorded, a backup checker's here, is handed back.
    const held = new Map<string, string>();
    await expect(copyOf({ book: held, script: says((key) => (key === "POST_COMPOSE_R9:EVALUATOR:1" ? down() : key === "POST_COMPOSE_R9:EVALUATOR:1:BACKUP" ? { gaps: [GAP] }
      : key.startsWith("POST_COMPOSE_R9:EVALUATOR:2") ? (() => { throw STOP; })() : undefined)) }).run()).rejects.toBe(STOP);
    const back = copyOf({ book: held });
    await back.run();
    expect(back.bought.map((at) => at.split(" ")[0])).toEqual(["POST_COMPOSE_R9:EVALUATOR:2:BACKUP"]);
    expect(checksIn(back.logged)).toEqual([{ event: "END_GAME_CHECK_NOT_ASKED", runId: RUN, step: "CHECK", readBack: true }]);
  });

  it("ends an answer too large for its row as one nobody could write, and any other store error as it came", async () => {
    const copy = copyOf({ store: storeOf(new TypedDomainError("END_GAME_PART_TOO_LARGE", "test-layer")).store });
    await expect(copy.run()).rejects.toMatchObject({ code: END_GAME_WRITE_FAILED });
    expect(copy.logged.some((entry) => entry.includes("END_GAME_PART_TOO_LARGE"))).toBe(true);
  });

  it("stores what still stands in words for a person: what was found and why, never the change asked for nor code's sentence for an AI", async () => {
    // A settled item nobody shows (code's gap), a checker's gap, an attack; and the repair fails, so everything stands.
    const { store, written } = storeOf();
    const lines = [line("Butter: 180 g"), line("Cold rise: 12 hours", { rests_on: ["N3"] })];
    const copy = copyOf({ store, script: says((key) => (key === "COMPOSER:SYNTHESIZER:INITIAL:1" ? { ...ANSWER, parts: [{ heading: null, lines }], entries: [] }
      : key === "COMPOSER:SYNTHESIZER:RETRY:2" ? { broken: true } : key.startsWith("ENDGAME:") ? ATTACK : { gaps: [GAP] })) });
    const served = await copy.run();
    const repair = readPromptFrame(copy.requests.find((request) => request.callSiteKey === "COMPOSER:SYNTHESIZER:RETRY:2")!.packet);
    expect(repair.contractId).toBe(END_GAME_REPAIR_CONTRACT_ID);
    expect(repair.fields.find((entry) => entry.name === "findings")!.content).toMatch(/The notebook settled this and the answer leaves it out: Sugar: 120 g/u);
    const stored = JSON.stringify(written[0]);
    expect(stored).not.toMatch(/The notebook (settled|leaves|holds)/u);
    expect(stored).not.toMatch(/one hundred and seventy|Put a tray/u);
    expect(served.endGame.parts[0]!.lines.map((one) => [one.state, one.why])).toEqual([["STILL_OPEN", GAP.gap],
      ["STILL_OPEN", `${ATTACK.found} ${ATTACK.why}`]]);
    expect(served.endGame.open).toContainEqual({ text: "Sugar: 120 g", mark: "SETTLED_LEFT_OUT", would_change: null });
  });

  it("a mark in what still stands is told in the words it stands for: a line's own, an entry's, a path's; the writer reads the attacker's own words", async () => {
    const { store, written } = storeOf();
    const found = "L2 leaves out N2, and A1 says so.";
    const copy = copyOf({ store, script: says((key) => (key === "COMPOSER:SYNTHESIZER:RETRY:2" ? { broken: true }
      : key.startsWith("ENDGAME:ATTACK:1") ? { ...ATTACK, found, line: "Cold rise: 12 hours" } : undefined)) });
    const served = await copy.run();
    const repair = readPromptFrame(copy.requests.find((request) => request.callSiteKey === "COMPOSER:SYNTHESIZER:RETRY:2")!.packet);
    expect(JSON.parse(repair.fields.find((entry) => entry.name === "findings")!.content)).toMatchObject([{ line: "L2", found }]);
    const words = (await materialOf({}))!.textsOfRef.get("A1")![0]!;
    expect(served.endGame.parts[0]!.lines[1]).toMatchObject({ state: "STILL_OPEN",
      why: `"Cold rise: 12 hours" leaves out "Butter: 180 g", and "${words}" says so. ${ATTACK.why}` });
    expect(JSON.stringify(written[0]!.endGame)).not.toMatch(/\b[LNA]\d\b[^"]* says so/u);
  });

  it("takes an amount the person typed as argued on every line", async () => {
    const gapsOfRun = async (question: string, text: string): Promise<boolean> => {
      const copy = copyOf({ over: { question: { ...QUESTION, line: question } }, script: says((key) => (key === "COMPOSER:SYNTHESIZER:INITIAL:1"
        ? { ...ANSWER, parts: [...ANSWER.parts, { heading: null, lines: [line(text, { rests_on: ["A2"] })] }] } : undefined)) });
      await copy.run();
      return copy.keys().includes("COMPOSER:SYNTHESIZER:RETRY:2");
    };
    expect(await gapsOfRun("A panettone from 7 kg of dough", "For 7 kg of dough")).toBe(false);
    expect(await gapsOfRun("A panettone from my dough", "For 7 kg of dough")).toBe(true);
  });

  it("names the pages the answer rests on, an example it used among them", async () => {
    const packs = debateWebPacks([pack("b2", [[page("p1"), [example("One", 600)]], [page("p2", { rank: 2 }), ["A fact."]]])]);
    const copy = copyOf({ over: { packs, pageLinkOf: async (pageId) => (pageId === "p1" ? "https://bakery.example/p1" : null) },
      script: says((key) => (key === "COMPOSER:SYNTHESIZER:INITIAL:1" ? { ...ANSWER,
        parts: [{ heading: null, lines: [...ANSWER.parts[0]!.lines, line("Fold the dough twice", { rests_on: ["W2"] })] }],
        entries: [...ANSWER.entries, { entry: "N6", used: true, why: null }] } : undefined)) });
    expect((await copy.run()).endGame.builds_on).toEqual([{ title: "Page p2", site: "bakery.example", link: null },
      { title: "Page p1", site: "bakery.example", link: "https://bakery.example/p1" }]);
  });

  it("says in its log how many paths have an answer without what it settled, and never a text of a person or an AI", async () => {
    const copy = copyOf({ over: { paths: [path(1, { outcome: settling(undefined) }), PATHS[1]!] },
      script: says((key) => (key.startsWith("COMPOSER:") ? { ...ANSWER, parts: [{ heading: null, lines: [line("Sugar: 120 g")] }], entries: ANSWER.entries.slice(0, 2), ...(key.endsWith(":2") ? { checking_changed: "Yes." } : {}) } : undefined)) });
    await copy.run();
    expect(copy.logged).toContain(JSON.stringify({ event: "END_GAME_PATHS_WITHOUT_SETTLED", runId: RUN, paths: 1 }));
    expect(copy.logged.join("\n")).not.toMatch(/panettone|Butter|Sugar|soft/u);
  });
});

describe("buildsOnOf", () => {
  const source = (title: string | null, link: string | null, pageId?: string) => ({ title, site: "bakery.example", link, ...(pageId === undefined ? {} : { pageId }) });
  it("names a page once, by its address when one of its two names has it, at most twelve, and none when no page was given", async () => {
    const sources = new Map([["W1", source("One", "https://bakery.example/1")], ["W2", source("One", null, "p1")],
      ...Array.from({ length: 14 }, (_, at) => [`W${String(at + 3)}`, source(`Other ${String(at)}`, null)] as const)]);
    const named = await buildsOnOf([...sources.keys(), "A1"], { pages: true, sources }, async () => null);
    expect(named).toHaveLength(12);
    expect(named![0]).toEqual({ title: "One", site: "bakery.example", link: "https://bakery.example/1" });
    expect(await buildsOnOf(["W1"], { pages: false, sources }, async () => null)).toBeNull();
    expect(await buildsOnOf(["W1"], { pages: false, sources, afterDig: { buildsOn: null } }, async () => null)).toEqual([named![0]]);
    expect(await buildsOnOf([], { pages: false, sources, afterDig: { buildsOn: null } }, async () => null)).toBeNull();
  });
});

describe("pageLinkReaderOf", () => {
  it("reads the debate's pages again after a read that failed, once for every page asked while a read is on its way", async () => {
    let reads = 0;
    const pool = { query: async () => { reads += 1; throw new Error("the database is away"); }, connect: async () => { reads += 1; throw new Error("the database is away"); } };
    const linkOf = pageLinkReaderOf(pool as never, RUN);
    expect(await Promise.all([linkOf("p1"), linkOf("p2")])).toEqual([null, null]);
    const first = reads;
    expect(first).toBeGreaterThan(0);
    expect(await linkOf("p1")).toBeNull();
    expect(reads).toBe(2 * first);
  });
});

it("a seat's key is the attackers' own (Task 7)", () => {
  expect(endGameAttackKey(1, 0)).toBe("ENDGAME:ATTACK:1");
  expect(attackerSeats({ candidates: [] }, WRITER, 2)).toEqual([]);
});
