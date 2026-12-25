// tests/unit/end-game-after-dig.test.ts
// The end game, stage 1, Task 11 (design 2026-12-22): A DIG WRITES THE WHOLE ANSWER AGAIN. The calls it makes and what each reads; the notebook
// it is written from; what the version stores and what it reads back as; what a second copy buys; and what the person has when the version
// cannot be written. Stage 2, Task 33b: the notebook follows its digs item by item. The instructions are the sealed ones, the AIs are stand-ins. Data made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  EndGameSchema, NotebookSchema, PathSettlesSchema, endGamePlainTexts, type CorrectedEndGame, type EndGame, type Notebook, type NotebookEntry, type PathId, type PathOutcome, type PathSettles
} from "@debateai/contract";
import type { EndGameParts, MainAnswerUpdateRead, MainAnswerUpdateRecord, WebSealed } from "@debateai/db";
import { TypedDomainError } from "@debateai/kernel";
import { ProviderCallFailedError, readPromptFrame, type ProviderCallRequest, type ProviderCallResult } from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import {
  END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT, END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT,
  END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, answerUpdateCallSiteKey, answerUpdateCallSiteRole, endGameText
} from "@debateai/story";
import { END_GAME_AFTER_DIG_ORDINARY, notebookOfDig, endGameAfterDigCallSiteKey, settlesOpenPoint, writeEndGameAfterDig, type PathDigFinds } from "../../apps/runner/src/end-game-after-dig.js";
import type { EndGameBasis } from "../../apps/runner/src/investigation-close.js";
import type { DossierDig, DossierInput, DossierPath } from "../../apps/runner/src/investigation-dossier.js";
import {
  advanceTree, climbFrom, mainAnswerSubjectOf, mainAnswerUpdateIdOf, type MainAnswerContent, type TreeUpdatePorts, type TreeUpdateSettings
} from "../../apps/runner/src/path-climb.js";
import { notebookWithPublicDig } from "../../apps/runner/src/notebook.js";
import { picksFoundOn } from "../../apps/runner/src/path-rewrite-sources.js";
import { publicPointDugOf } from "../../apps/runner/src/public-end-game.js";
import { callCreditsOf, contractIdOf, createReplayBook, notebookHashOf, recordedCalls, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { debateWebPacks } from "../../apps/runner/src/web-packs.js";
import { outcomeFixture } from "../support/branchesFixture.js";
import { firstPaths, investigationInput, readyDig, ROOT } from "../support/investigation-close-world.js";

const DIG = "66666666-6666-4666-8666-666666666666";
/** An earlier dig under the main question. */
const EARLIER = "55555555-5555-4555-8555-555555555555";
const FIRST_VERSION = "99999999-9999-4999-8999-999999999999";
const UPDATE_ID = mainAnswerUpdateIdOf(ROOT, "PATH_ADDED", DIG);
const AT = "2026-11-05T10:00:00.000Z";
const QUOTE = "Cook the caramel to 174 degrees, then add warm cream.";
const PAGE = Object.freeze({ title: "Soft caramel", site: "sweets.example", link: "https://sweets.example/caramel" });

/* ----------------------------------------------------------------- the debate as the dig finds it */

const entry = (ref: string, kind: NotebookEntry["kind"], status: NotebookEntry["status"], text: string, over: Partial<NotebookEntry> = {}): NotebookEntry =>
  ({ ref, kind, status, text, path_id: null, path: null, attack: null, page: null, reason: null, node_ids: [], ...over });
const BOOK: Notebook = NotebookSchema.parse({ v: 1, rests_on: [{ part: 0, line: 0, refs: ["N2"] }], written: { artifact_ref: "raw", attempt: 1, check_refs: [], checked: true },
  entries: [entry("N1", "BRIEF", "FOUND", "A timetable the council can vote on."),
    entry("N2", "SETTLED", "SETTLED", "Boats: 4 an hour", { path_id: "b1", path: "The timetable", node_ids: ["p-1"] }),
    entry("N3", "SETTLED", "SETTLED", "Buses: 6 an hour", { path_id: "b2", path: "Buses instead", node_ids: ["p-2"] }),
    entry("N4", "EXAMPLE", "FOUND", "A harbour that did it.", { path_id: "b2", path: "Buses instead", page: PAGE }),
    entry("N5", "GAP", "OPEN", "Nobody argued the winter months.")] });
const NOTHING_OPEN = { settled: "", still_open: null };
const line = (text: string, over: Partial<EndGame["parts"][number]["lines"][number]> = {}) =>
  ({ text, state: "SETTLED" as const, other: null, why: null, unargued_amount: false, ...over });
const BEFORE: EndGame = EndGameSchema.parse({ asked_for: "A timetable", title: "The timetable of today", parts: [{ heading: null,
  lines: [line("Boats: 4 an hour"), line("Last boat at 23", {}), line("Tickets: 77 a day", { unargued_amount: true }), line("Guards: 88", { state: "NOT_ARGUED" })] }],
  choices: [], reasons: { why_this_version: "It holds.", stands_against: "", what_next: "Vote on it." }, open: [], set_aside: [], checking_changed: null,
  builds_on: [PAGE], harm: true });
const [firstPath, secondPath] = firstPaths(1);
const NOW = Object.freeze({ line: "Boats: 5 an hour hold up.", summary: "The arguing showed why.", fate: "HELD_UP" as const });
/** What the tree says of a path a dig under the main question added: the dig's run, the path's id there, what it was dug from. */
const added = (runId: string, pathId: string, over: Partial<NonNullable<DossierPath["added"]>> = {}): NonNullable<DossierPath["added"]> =>
  ({ runId, pathId, name: `${pathId}@${runId}`, question: `Would ${pathId} help?`, places: [], ...over });
/** The path the dig added (in the notebook since before, under the title it has there), and one of the debate's own. */
const PATHS: readonly DossierPath[] = [{ ...firstPath!, ref: "b1", storyLine: "Boats: 4 an hour", current: NOW, added: added(DIG, "b1", { name: "b1" }) },
  { ...secondPath!, ref: "b2", storyLine: "Buses: 6 an hour" }];
const treeInput = (paths: readonly DossierPath[] = PATHS, digs: readonly DossierDig[] = []): DossierInput =>
  investigationInput({ first: { runId: ROOT, answer: null, paths }, digs });
const PACKS = debateWebPacks([{ pathRef: "b2" as PathId, pages: [{ pageId: "page-1", rank: 1, title: PAGE.title, site: PAGE.site, date: null, readDepth: "whole" as const }],
  extracts: [{ label: "S2-1", pageId: "page-1", quote: QUOTE.repeat(12) }] }]);

/* ----------------------------------------------------------------- the stand-in AIs */

const written = (over: Record<string, unknown> = {}) => ({
  title: "The timetable, written again", parts: [{ heading: "Harbour", lines: [{ text: "Boats: 5 an hour", state: "settled", other: null, why: null, rests_on: ["N6"] },
    { text: "Buses: 6 an hour", state: "settled", other: null, why: null, rests_on: ["N3"] }] }],
  choices: [], entries: ["N1", "N3", "N4", "N5", "N6", "N7"].map((name) => (name === "N5" ? { entry: name, used: false, why: "It is not about the timetable." } : { entry: name, used: true, why: null })),
  why_this_version: "Five boats carry the morning crowd.", stands_against: "", what_next: "Vote on it.", moved: "The dig raised the boats to five.", ...NOTHING_OPEN, ...over });
const lineSaying = (text: string, rests_on: readonly string[] = ["N6"]) =>
  written({ parts: [{ heading: null, lines: [{ text, state: "settled", other: null, why: null, rests_on }] }] });
const REPAIRED = written({ title: "The timetable, repaired", checking_changed: "The last boat was added." });
const GAP = { gap: "The last boat is missing.", entry: "N3", line: "L1", change: "Add when the last boat leaves." };
const NO_GAP = { gaps: [] };

type Says = (key: string, ref: string) => unknown;
const says = (over: Says = () => undefined): Says => (key, ref) => {
  const own = over(key, ref);
  if (own !== undefined) return own;
  return key.includes("ANSWER_CHECK") ? NO_GAP : /:[24]$/u.test(key) ? REPAIRED : written();
};
const checking = (gaps: unknown): Says => says((key) => (key === "ANSWER_UPDATE:ANSWER_CHECK:1" ? { gaps } : undefined));
type Sent = Readonly<{ request: ProviderCallRequest; content: string }>;
const fieldsOf = (request: ProviderCallRequest) => new Map(readPromptFrame({ messages: request.packet.messages.slice(0, 2) }).fields.map((held) => [held.name, held.content] as const));

const basisOf = (over: Partial<EndGameBasis> = {}): EndGameBasis => ({ endGame: BEFORE, notebook: BOOK, version: "first", ownersEndGame: BEFORE, ...over });
const MEMBERS = [["ref-haiku", "Anthropic"], ["ref-glm", "Z.AI"], ["ref-qwen", "Alibaba"]] as const;

/** One copy of the tree's runner over a dig that is a first-level path of its debate. `sent`: each call an AI really got. */
function treeOf(input: Readonly<{ script?: Says; basis?: EndGameBasis | null; free?: boolean; paths?: readonly DossierPath[]; digs?: readonly DossierDig[]; book?: ReturnType<typeof createReplayBook>;
  over?: Partial<TreeUpdatePorts>; settings?: Partial<TreeUpdateSettings>; keeps?: (record: MainAnswerUpdateRecord) => void }> = {}) {
  const recorded: (MainAnswerUpdateRecord & Readonly<{ endGameParts?: EndGameParts }>)[] = [];
  const sealed: MainAnswerContent[] = [];
  const parts: Readonly<{ root: string; version: string; endGame: EndGame; notebook: Notebook }>[] = [];
  const logged: string[] = [];
  const sent: Sent[] = [];
  const script = input.script ?? says();
  const seal = (): WebSealed => Object.freeze({ envelope: { sealed: true } as never, attestation: Buffer.from("made-up") });
  const memberOf = (providerRef: string, maker: string) => ({ providerRef, maker, provider: { call: async (request: ProviderCallRequest): Promise<ProviderCallResult> => {
    await request.vendorPacketOf?.(request.packet);
    const content = JSON.stringify(script(request.callSiteKey, providerRef));
    sent.push({ request, content });
    const read = request.classifyContent!(content, { finishReason: "stop" });
    if (read.parseStatus !== "PARSED") throw new TypedDomainError("TEST_REPLY_REFUSED", String(read.parseError));
    return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: "ledger", content, provider: "openai-compatible-http", model: "m", maker, modelVersion: "1" };
  } } });
  const members = MEMBERS.map(([ref, maker]) => memberOf(ref, maker));
  const refused = (what: string) => async (): Promise<never> => { throw new Error(`test: ${what} is not read here`); };
  const ports: TreeUpdatePorts = {
    tree: { takeTurn: refused("takeTurn"), readTurn: refused("readTurn"), record: refused("record"), readLine: async () => [], readClimbNext: async () => null,
      recordMainAnswer: async (record: MainAnswerUpdateRecord) => {
        input.keeps?.(record);
        recorded.push(record);
        return { outcome: "RECORDED" as const, answerSeq: recorded.length };
      },
      readMainAnswers: async () => recorded.map((record, at): MainAnswerUpdateRead => ({ update_id: record.updateId, answer_seq: at + 1, based_on_update_id: null,
        trigger_kind: record.triggerKind, trigger_id: record.triggerId, trigger_run_id: record.triggerRunId, paid_by_owner_ref: null, outcome: record.outcome,
        failure_code: record.failureCode, recorded_at: AT, content: record.content?.envelope ?? null })),
      markDigSettled: async () => undefined },
    digOf: async () => null, ownRewriteOf: async () => null, parentPathOf: refused("parentPathOf"), childOf: refused("childOf"), sealUpdate: refused("sealUpdate"),
    sealMainAnswer: async (_root, _update, content) => { sealed.push(content); return seal(); },
    sealEndGameParts: async (root, version, held) => {
      parts.push({ root, version, endGame: held.endGame, notebook: held.notebook });
      return { endGame: seal(), notebook: seal() };
    },
    pagesOf: async () => ({ packs: PACKS, pageLinkOf: async () => PAGE.link }),
    openMainAnswer: async () => ["The answer before."],
    answerInputOf: async (_root, earlier) => ({ input: { ...treeInput(input.paths, input.digs), earlier }, free: input.free === true, questionLine: treeInput().question.line,
      endGame: input.basis === undefined ? basisOf() : input.basis }),
    payerOf: async () => null, answerSpentMicros: async () => 0,
    addedPathOf: async () => ({ rootRunId: ROOT, positionRef: "b1", free: input.free === true }),
    ...(input.book === undefined ? {} : { replayBookOf: async () => input.book! }), ...input.over
  };
  const settings: TreeUpdateSettings = { ports, writerRoleRef: "ref-haiku", checkerRoleRef: "ref-glm",
    roles: { resolveProvider: (ref: string) => members.find((member) => member.providerRef === ref) ?? null, backupCandidates: members,
      backupMakers: members.map(({ providerRef, maker }) => ({ providerRef, maker })) },
    log: (event, detail) => { logged.push(JSON.stringify({ event, ...detail })); }, ...input.settings };
  const callOf = (key: string): ProviderCallRequest => sent.find((call) => call.request.callSiteKey === key)!.request;
  return { settings, recorded, sealed, parts, logged, sent, callOf, keys: () => sent.map((call) => call.request.callSiteKey), run: () => advanceTree(settings, DIG) };
}
/** What an earlier copy got answered, as the ledger keeps it. */
const attemptsOf = (sent: readonly Sent[]): readonly RecordedAttempt[] => sent.map(({ request, content }, at): RecordedAttempt => ({
  callSiteKey: request.callSiteKey, actorRef: request.providerRef, outcome: "OK", ledgerEntryRef: `ledger-${String(at)}`, rawArtifactRef: `raw:${request.callSiteKey}`, thinkingLevel: null,
  promptFingerprint: canonicalPromptFingerprint(request.packet.messages), contractHash: request.contractHash, contractId: contractIdOf(JSON.stringify(request.packet.messages)),
  artifact: { rawText: JSON.stringify({ id: "x", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    choices: [{ message: { content }, finish_reason: "stop" }] }), provider: "openai-compatible-http", modelId: "m", maker: "x", modelVersion: "1", thinkingTokens: null, attempt: 1 } }));
/** The book of them. `over`: what of them was otherwise (the seal, or the instruction, of another release), the same for each or told of each. */
const bookOf = (sent: readonly Sent[], over: Partial<RecordedAttempt> | ((attempt: RecordedAttempt) => RecordedAttempt) = {}) => createReplayBook({ earlierNodes: [],
  calls: recordedCalls(attemptsOf(sent).map((attempt) => (typeof over === "function" ? over(attempt) : { ...attempt, ...over }))) });

const [WRITE, CHECK, REPAIR, CHECK_AGAIN] = ["ANSWER_UPDATE:ANSWER:1", "ANSWER_UPDATE:ANSWER_CHECK:1", "ANSWER_UPDATE:ANSWER:2", "ANSWER_UPDATE:ANSWER_CHECK:2"] as const;

/* ----------------------------------------------------------------- the calls */

describe("a dig's calls", () => {
  // An ordinary answer: an end game's draft of another seal never stands ("a dig's version begun under another seal is written and checked anew, whole").
  it("are the words of another release's draft of an ordinary answer, which stands, and the answer is sealed as such; one written now is not", async () => {
    const reply = (text: string) => ({ segments: [{ text, rests_on: ["A1"] }], moved: "It moved.", ...NOTHING_OPEN });
    const saying = (text: string): Says => says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : reply(text)));
    const before = treeOf({ script: saying("Drafted before the release."), basis: null });
    await before.run();
    expect(before.keys()).toEqual([WRITE, CHECK]);
    const reused: unknown[] = [];
    const over: Partial<TreeUpdatePorts> = { sealMainAnswer: async (_root, _update, content, old) => {
      reused.push([content.segments, old]);
      return { envelope: { sealed: true } as never, attestation: Buffer.from("made-up") };
    } };
    // A path has moved since, so what is asked now is not what was asked then.
    const moved = { basis: null, over, script: saying("Written now."), paths: [PATHS[0]!, { ...PATHS[1]!, storyLine: "Buses: 9 an hour" }] };
    const after = treeOf({ ...moved, book: bookOf(before.sent, { contractHash: "the release before" }) });
    await after.run();
    expect(after.keys()).toEqual([]);
    const now = treeOf(moved);
    await now.run();
    expect(now.callOf(WRITE).packet.messages).not.toEqual(before.callOf(WRITE).packet.messages);
    expect(reused).toEqual([[["Drafted before the release."], true], [["Written now."], false]]);
  });

  it("are the update's own: one writing and one check, on the dig's run and the update's subject, on the story lane; nobody attacks", async () => {
    const tree = treeOf();
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect(tree.keys()).toEqual([WRITE, CHECK]);
    expect(tree.sent.map(({ request }) => [request.runId, request.lane, request.subjectItemId, request.role, request.providerRef])).toEqual([
      [DIG, "story", mainAnswerSubjectOf(UPDATE_ID), "SYNTHESIZER", "ref-haiku"], [DIG, "story", mainAnswerSubjectOf(UPDATE_ID), "EVALUATOR", "ref-glm"]]);
    expect(tree.sent.map(({ request }) => contractIdOf(JSON.stringify(request.packet.messages)))).toEqual(["end-game.write.after-dig.v2", "end-game.check.v1"]);
  });

  it("with a gap: one repair and, on a paid plan only, one more check", async () => {
    const paid = treeOf({ script: checking([GAP]) });
    await paid.run();
    expect(paid.keys()).toEqual([WRITE, CHECK, REPAIR, CHECK_AGAIN]);
    expect(contractIdOf(JSON.stringify(paid.callOf(REPAIR).packet.messages))).toBe("end-game.repair.after-dig.v2");
    const free = treeOf({ script: checking([GAP]), free: true });
    await free.run();
    expect(free.keys()).toEqual([WRITE, CHECK, REPAIR]);
    expect([paid, free].map((tree) => tree.recorded.map((record) => [record.outcome, record.rounds]))).toEqual([[["READY", 2]], [["READY", 2]]]);
  });

  it("a backup writer writes at 3 and repairs at 4, a backup checker reads under its checker's key", async () => {
    const without = async (down: (key: string, ref: string) => boolean) => {
      const tree = treeOf({ script: says((key, ref) => { if (down(key, ref)) throw new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:failed"); return key.includes("CHECK:1") ? { gaps: [GAP] } : undefined; }) });
      expect(await tree.run()).toBe("ANSWER_UPDATED");
      expect(tree.keys().every((key) => answerUpdateCallSiteRole(key) !== null)).toBe(true);
      return tree.keys();
    };
    expect(await without((key, ref) => ref === "ref-haiku" && !key.includes("CHECK"))).toEqual(["ANSWER_UPDATE:ANSWER:3", CHECK, "ANSWER_UPDATE:ANSWER:4", CHECK_AGAIN]);
    expect(await without((_key, ref) => ref === "ref-glm")).toEqual([WRITE, "ANSWER_UPDATE:ANSWER_CHECK:1:BACKUP", REPAIR, "ANSWER_UPDATE:ANSWER_CHECK:2:BACKUP"]);
    expect((["WRITE", "REPAIR", "CHECK", "CHECK_AGAIN"] as const).map((step) => endGameAfterDigCallSiteKey(step, true)))
      .toEqual(["ANSWER_UPDATE:ANSWER:3", "ANSWER_UPDATE:ANSWER:4", "ANSWER_UPDATE:ANSWER_CHECK:1:BACKUP", "ANSWER_UPDATE:ANSWER_CHECK:2:BACKUP"]);
    expect(() => answerUpdateCallSiteKey("ANSWER", 5)).toThrow();
  });

  it("on one company: its own writer and checker alone", async () => {
    const tree = treeOf();
    const [writer, checker] = (tree.settings.roles.backupCandidates ?? []).filter((member) => member.providerRef !== "ref-glm");
    const roles = { ...tree.settings.roles, oneCompanyOf: async () => ({ writer: { ...writer!, maker: "One" }, checker: { ...checker!, maker: "One" }, members: [writer!, checker!] }) };
    expect(await advanceTree({ ...tree.settings, roles }, DIG)).toBe("ANSWER_UPDATED");
    expect(tree.sent.map(({ request }) => [request.callSiteKey, request.providerRef])).toEqual([[WRITE, "ref-haiku"], [CHECK, "ref-qwen"]]);
  });
});

/* ----------------------------------------------------------------- the material */

describe("what the calls read", () => {
  it("the notebook as the dig changed it, what was asked, the examples' text, the answer before, and this dig", async () => {
    const tree = treeOf();
    await tree.run();
    const fields = fieldsOf(tree.callOf(WRITE));
    expect([...fields.keys()].slice(0, 7)).toEqual(expect.arrayContaining(["question"]));
    expect(fields.get("wanted")).toBe("A timetable the council can vote on.");
    expect(fields.get("earlier_answer")).toBe(endGameText(BEFORE));
    expect(fields.has("earlier_report")).toBe(false);                                       // the answer before is told once
    expect(fields.has("this_dig")).toBe(true);
    expect(fields.get("pages")).toContain("Cook the caramel to 174 degrees");
    expect(fields.get("notebook")).toContain("Boats: 5 an hour hold up.");
    expect(fields.get("notebook")).not.toContain("Boats: 4 an hour");
    // The checker reads the same, with what the writer says the dig changed.
    const check = fieldsOf(tree.callOf(CHECK));
    expect([...fields].filter(([name]) => name !== "answer_length" && name !== "question_language" && name !== "reader").every(([name, content]) => check.get(name) === content)).toBe(true);
    expect(check.get("moved")).toBe("The dig raised the boats to five.");
  });

  it("a corrected answer is read as its two texts; what the page no longer shows reaches no call and no stored part", async () => {
    // The owner's own version before the correction: each text of it may hold what staff took out.
    const owners: EndGame = EndGameSchema.parse({ ...BEFORE, asked_for: "Taken out: asked for", title: "Taken out: title", builds_on: [{ title: "Taken out: page", site: "out.example", link: null }],
      parts: [{ heading: null, lines: [line("Tickets: 4321 a day")] }] });
    const corrected: CorrectedEndGame = { harm: false, corrected: { answer: ["Corrected line."], details: ["Corrected detail."] } };
    const after = treeOf({ basis: basisOf({ endGame: corrected, ownersEndGame: owners }), script: says((key) => (key === WRITE || key === REPAIR ? lineSaying("Tickets: 4321 a day", ["N3"]) : undefined)) });
    expect(await after.run()).toBe("ANSWER_UPDATED");
    expect(fieldsOf(after.callOf(WRITE)).get("earlier_answer")).toBe("Corrected line.\n\nCorrected detail.");
    expect(fieldsOf(after.callOf(CHECK)).get("earlier_answer")).toBe("Corrected line.\n\nCorrected detail.");
    const stored = after.parts[0]!.endGame;
    expect(stored).toMatchObject({ asked_for: treeInput().question.line, harm: false });      // the page's own question, the corrected answer's own mark
    expect(stored.builds_on).toEqual([PAGE]);                                                 // the page this writing itself used, none of the version before
    // Nothing says the amount was argued before: the one version that said so is not read.
    expect(stored.parts[0]!.lines[0]).toMatchObject({ state: "NOT_ARGUED", unargued_amount: true });
    expect(JSON.stringify([after.sent.map(({ request }) => request.packet), after.parts, after.sealed])).not.toContain("Taken out");
  });

  it("a version without a structure is read as its stored text, and the owner's own says what was asked", async () => {
    const ordinary = treeOf({ basis: basisOf({ endGame: null, version: FIRST_VERSION }), over: { answerInputOf: async () => ({ free: false, questionLine: "Q",
      input: { ...treeInput(), earlier: { version: 1, segments: ["Stored one.", "Stored two."] } }, endGame: basisOf({ endGame: null, version: FIRST_VERSION }) }) } });
    await ordinary.run();
    expect(fieldsOf(ordinary.callOf(WRITE)).get("earlier_answer")).toBe("Stored one.\n\nStored two.");
    expect(ordinary.parts[0]!.endGame).toMatchObject({ asked_for: "A timetable", harm: true });       // the owner's own version says what was asked
  });

  it("a dig on the owner's own debate, which nobody corrects, sends and stores the very bytes it did before digs on public pages came, but for the form's line on what an open point would change", async () => {
    const tree = treeOf({ script: checking([GAP]) });
    /** A packet with the writing's two new contracts put back to the ones they replace: their ids and their forms, nothing else. */
    const underStageOne = (messages: ProviderCallRequest["packet"]["messages"]) => messages.map((message) => ({ ...message,
      content: ([[END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT],
        [END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT]] as const)
        .reduce((text, [now, before]) => text.replaceAll(now.contractId, before.contractId).replace(now.answerForm, before.answerForm), message.content) }));
    await tree.run();
    const digest = (value: unknown): string => createHash("sha256").update(JSON.stringify(value)).digest("hex");
    expect(tree.keys()).toEqual([WRITE, CHECK, REPAIR, CHECK_AGAIN]);
    expect([digest(tree.sent.map(({ request }) => [request.callSiteKey, request.providerRef, canonicalPromptFingerprint(underStageOne(request.packet.messages))])),
      digest(tree.parts)]).toEqual(["6b66b38282943196784db381fd7ce4726222215c187254038d150eab632b9700",
      "d22a94d28ed940c4d3b4bda8ca3cf132e58ad96f5abd486706e5d91d0d40173a"]);
  });

  it("an example whose text is not there is said not to be read in full, and one that comes back is read again", async () => {
    const without = treeOf({ over: { pagesOf: async () => ({ packs: null, pageLinkOf: async () => null }) } });
    await without.run();
    expect(fieldsOf(without.callOf(WRITE)).has("pages")).toBe(false);
    const notRead = (tree: typeof without) => tree.parts[0]!.endGame.set_aside.filter((held) => held.reason === "NOT_READ_IN_FULL").length;
    expect(notRead(without)).toBe(1);
    expect(without.parts[0]!.notebook.entries.find((one) => one.ref === "N4")?.status).toBe("SET_ASIDE");
    const back = treeOf({ basis: basisOf({ notebook: { ...BOOK, entries: BOOK.entries.map((one) => (one.ref === "N4" ? { ...one, status: "SET_ASIDE" as const } : one)) } }) });
    await back.run();
    expect(fieldsOf(back.callOf(WRITE)).has("pages")).toBe(true);
    expect(notRead(back)).toBe(0);
  });
});

/* ----------------------------------------------------------------- the notebook after the dig */

describe("the notebook a dig's version is written from", () => {
  const held = (over: Partial<Parameters<typeof notebookOfDig>[0]> = {}) =>
    notebookOfDig({ runId: DIG, input: treeInput(), basis: basisOf(), positionRef: "b1", thisDig: { addsPath: false, dug: null }, ...over });

  it("holds the path's line and summary now, each as an entry, under the path's own title; every other entry is as it was", () => {
    const after = held()!;
    expect(after.entries.filter((one) => one.path_id === "b1").map((one) => [one.ref, one.kind, one.text, one.path]))
      .toEqual([["N6", "SETTLED", NOW.line, "The timetable"], ["N7", "SETTLED", NOW.summary, "The timetable"]]);
    expect(after.entries.slice(0, 4)).toEqual(BOOK.entries.filter((one) => one.ref !== "N2"));
  });

  it("holds what the dig itself left open", () => {
    const dig = readyDig({ runId: DIG, positionRef: "b1", result: { result: "NARROWED", basis: "REASONING", stillOpen: { text: "Whether five boats fit the quay.", would_settle: "A measure of the quay." } } as never });
    expect(held({ input: treeInput(PATHS, [dig]) })!.entries.at(-1)).toMatchObject({ kind: "GAP", status: "OPEN", text: "Whether five boats fit the quay.", path_id: "b1" });
  });

  it("holds each thing the path settles now as an entry of its own, a disputed one open with its other side, beside the path's words", () => {
    const items = [{ item: "Boats: 5 an hour", rests_on: ["p-9"], disputed: false, other: null }, { item: "Last boat: 23:00", rests_on: [], disputed: true, other: "22:00" }];
    const at = (over: Partial<DossierPath>): DossierInput => treeInput([{ ...PATHS[0]!, ...over }, { ...PATHS[1]!, current: { line: "Buses: 9 an hour now.", summary: null, fate: "HELD_UP", items: [{ ...items[0]!, item: "Buses: 9 an hour" }] } }]);
    const after = held({ input: at({ current: { ...NOW, items } }) })!;
    const own = PATHS[0]!.points.map((point) => point.id);
    expect(after.entries.filter((one) => one.path_id === "b1").map((one) => [one.kind, one.status, one.text, one.other, one.node_ids])).toEqual([
      ["SETTLED", "SETTLED", NOW.line, undefined, own], ["SETTLED", "SETTLED", NOW.summary, undefined, own],
      ["SETTLED", "SETTLED", "Boats: 5 an hour", undefined, ["p-9"]], ["SETTLED", "OPEN", "Last boat: 23:00", "22:00", own]]);
    expect(NotebookSchema.parse(after)).toEqual(after);
    // A path an earlier dig changed brings its own; and a later dig's items take the place of these.
    expect(after.entries.filter((one) => one.path_id === "b2" && one.kind === "SETTLED").map((one) => one.text)).toEqual(["Buses: 9 an hour now.", "Buses: 9 an hour"]);
    const later = held({ input: at({ current: { ...NOW, line: "Boats: 6 an hour hold up.", items: [{ ...items[0]!, item: "Boats: 6 an hour" }] } }), basis: basisOf({ notebook: after }) })!;
    expect(later.entries.filter((one) => one.path_id === "b1").map((one) => one.text)).toEqual(["Boats: 6 an hour hold up.", NOW.summary, "Boats: 6 an hour"]);
  });

  it("also takes in a path an earlier dig changed whose own version could not be written, and leaves a path nobody dug as it is", () => {
    const moved = { ...PATHS[1]!, current: { line: "Buses: 9 an hour now.", summary: null, fate: "HELD_UP" as const } };
    const texts = held({ input: treeInput([PATHS[0]!, moved]) })!.entries.filter((one) => one.path_id === "b2" && one.kind === "SETTLED").map((one) => one.text);
    expect(texts).toEqual(["Buses: 9 an hour now."]);
    const same = { ...PATHS[1]!, current: { line: PATHS[1]!.storyLine, summary: null, fate: "HELD_UP" as const } };
    expect(held({ input: treeInput([PATHS[0]!, same]) })!.entries.find((one) => one.ref === "N3")).toEqual(BOOK.entries[2]);
  });

  /** A path a card dig added that has no answer so far: its text is its question. */
  const failedPath = (ref: string, over: Partial<DossierPath> = {}): DossierPath => ({ ...secondPath!, ref, storyLine: `Would ${ref.startsWith("more-") ? "b1" : ref.slice(0, 2)} help?`, storyFate: "SET_ASIDE", sources: [], current: null,
    stored: { pathId: null, trust: null, ownWords: [], view: null } as never, added: added(DIG, ref.slice(0, 2)), ...over });
  const NEW = `b1@${DIG}`;
  /** The debate's paths when none of them is the dig's. */
  const ELSEWHERE = PATHS.map(({ added: _added, ...path }) => path);
  const ANSWER = Object.freeze({ line: "Piers: 2 hold up.", summary: null, fate: "HELD_UP" as const });
  const answeredPath = (ref: string, over: Partial<DossierPath> = {}): DossierPath => failedPath(ref, { storyLine: ANSWER.line, storyFate: "HELD_UP", current: ANSWER, ...over });
  const onPath = (notebook: Notebook, ref: string) => notebook.entries.filter((one) => one.path_id === ref).map((one) => [one.ref, one.kind, one.status, one.text]);

  it("a path the dig added that has no answer is said to have none, never settled: the named one", () => {
    const path = failedPath(NEW);
    const after = held({ input: treeInput([...PATHS, path]), positionRef: NEW, thisDig: { addsPath: true, dug: null } })!;
    expect(onPath(after, NEW)).toEqual([["N8", "PATH_FAILED", "NOT_ARGUED", "Would b1 help?"]]);      // N6 and N7: what an earlier dig changed on b1
    expect(after.entries.at(-1)).toMatchObject({ path: "Would b1 help?", node_ids: path.points.map((point) => point.id) });
    expect(NotebookSchema.parse(after)).toEqual(after);
  });

  it("and any other path of the dig, once: a later dig does not say it a second time", () => {
    const after = held({ input: treeInput([...PATHS, failedPath(NEW)]) })!;
    expect(onPath(after, NEW)).toEqual([["N6", "PATH_FAILED", "NOT_ARGUED", "Would b1 help?"]]);
    expect(onPath(after, "b1").map(([, kind]) => kind)).toEqual(["SETTLED", "SETTLED"]);
    const later = held({ input: treeInput([...PATHS, failedPath(NEW)]), basis: basisOf({ notebook: after }) })!;
    expect(onPath(later, NEW)).toEqual(onPath(after, NEW));
  });

  it("a later dig that gives that path an answer takes the entry away and settles under a new ref, so no ref names two things", () => {
    const after = held({ input: treeInput([...PATHS, failedPath(NEW)]) })!;
    const answered = failedPath(NEW, { current: { line: "A second pier helps.", summary: null, fate: "HELD_UP" } });
    const later = held({ input: treeInput([...PATHS, answered]), basis: basisOf({ notebook: after }), positionRef: NEW })!;
    const highest = Math.max(...after.entries.map((one) => Number(one.ref.slice(1))));
    expect(onPath(later, NEW)).toEqual([[`N${String(highest + 1)}`, "SETTLED", "SETTLED", "A second pier helps."]]);
    expect(new Set(later.entries.map((one) => one.ref)).size).toBe(later.entries.length);
  });

  it("a dig none of whose paths has an answer writes no version: nothing is asked, and the next dig's notebook says so", async () => {
    const paths = [...ELSEWHERE, failedPath(NEW)];
    const tree = treeOf({ paths, over: { addedPathOf: async () => ({ rootRunId: ROOT, positionRef: NEW, free: false }) } });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect([tree.sent, tree.parts]).toEqual([[], []]);
    expect(tree.recorded).toMatchObject([{ outcome: "FAILED", failureCode: "MAIN_ANSWER_INPUT_EMPTY", rounds: 0, content: null }]);
    // An outcome like another, which its stored version says: no person is called to it.
    expect(tree.logged.some((said) => said.includes("DIG_RESULT_NEEDS_A_PERSON"))).toBe(false);
    const next = treeOf({ paths: [PATHS[0]!, PATHS[1]!, failedPath(NEW, { added: added(EARLIER, "b1") })] });
    await next.run();
    expect(onPath(next.parts[0]!.notebook, NEW)).toMatchObject([[expect.any(String), "PATH_FAILED", "NOT_ARGUED", "Would b1 help?"]]);
  });

  it("a dig whose first path has no answer is told by one that has; an ordinary update names its first path, as today", async () => {
    const [first, second] = [{ place: "more-kp07", text: "Would b1 help?" }, { place: "more-kp08", text: "Would a second pier help?" }];
    const paths = [...ELSEWHERE, failedPath("more-kp07", { added: added(DIG, "b1", { name: "more-kp07", places: [first.place], card: first }) }),
      answeredPath("more-kp08", { added: added(DIG, "b2", { name: "more-kp08", places: [second.place], card: second }) })];
    const over = { addedPathOf: async () => ({ rootRunId: ROOT, positionRef: "more-kp07", free: false, card: first }) };
    const tree = treeOf({ paths, over });
    await tree.run();
    // The answered path held up, which settles its card; a question nobody answered would have settled nothing.
    expect(tree.sealed[0]).toMatchObject({ position_ref: "more-kp08", dig_result: { place: "more-kp08", result: "SETTLED" } });
    // Its card is the title of what it settles, and what the writer is told the dig was started from.
    const book = tree.parts[0]!.notebook;
    expect(book.entries.filter((one) => one.path_id === "more-kp08").map((one) => [one.kind, one.path, one.text])).toEqual([["SETTLED", second.text, ANSWER.line]]);
    expect(onPath(book, "more-kp07").map(([, kind, , text]) => [kind, text])).toEqual([["PATH_FAILED", "Would b1 help?"]]);
    expect(fieldsOf(tree.callOf(WRITE)).get("this_dig")).toContain(second.text);
    expect(fieldsOf(tree.callOf(WRITE)).get("this_dig")).not.toContain(first.text);
    const ordinary = treeOf({ paths, over, basis: null,
      script: says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : { segments: [{ text: "Five boats an hour.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN })) });
    await ordinary.run();
    expect(ordinary.sealed[0]).toMatchObject({ position_ref: "more-kp07", dig_result: { place: "more-kp07", result: "UNMOVED" } });
  });

  // Stage 2, Task 31e.
  it.each([["op:0123456789abcdef0123456789abcdef", "a point the answer left open"], ["eg:first:1", "a point the answer left open"], ["w", "what would change the answer"],
    ["o:0", "an objection still standing against the answer"], ["more-kp07", "a path left out before the debate started"]])(
    "a path dug from %s: the writer of the answer, whole or as an update, is told that it was %s", async (place, words) => {
      const card = { place, text: "Butter: 180 g / Butter: 200 g" };
      const paths = [...ELSEWHERE, answeredPath("b1@dig", { added: added(DIG, "b1", { name: "b1@dig", places: [place], card }) })];
      const over = { addedPathOf: async () => ({ rootRunId: ROOT, positionRef: "b1@dig", free: false, card }) };
      const whole = treeOf({ paths, over });
      const ordinary = treeOf({ paths, over, basis: null,
        script: says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : { segments: [{ text: "Five boats an hour.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN })) });
      for (const tree of [whole, ordinary]) {
        expect(await tree.run()).toBe("ANSWER_UPDATED");
        expect(JSON.parse(fieldsOf(tree.callOf(WRITE)).get("this_dig")!)).toMatchObject({ adds_path: true, dug: { kind: words, text: card.text } });
      }
    });

  /** A dig of two left-out items, one path a pick; `answers`: which of the two has an answer so far. */
  const [KP07, KP08] = [Object.freeze({ place: "more-kp07", text: "Would b1 help?" }), Object.freeze({ place: "more-kp08", text: "Would a second pier help?" })];
  const twoPicks = (...answers: readonly [boolean, boolean]): readonly DossierPath[] => [...ELSEWHERE, ...[KP07, KP08].map((card, at) =>
    (answers[at]! ? answeredPath : failedPath)(card.place, { added: added(DIG, `b${String(at + 1)}`, { name: card.place, places: [card.place], card }) }))];
  const firstPick = { addedPathOf: async () => ({ rootRunId: ROOT, positionRef: KP07.place, free: false, card: KP07 }) };

  it("two picks, the second without an answer: the dig is told by the first and its card, and the second is said to have none", async () => {
    const tree = treeOf({ paths: twoPicks(true, false), over: firstPick });
    await tree.run();
    expect(tree.sealed[0]).toMatchObject({ position_ref: KP07.place, dig_result: { place: KP07.place, result: "SETTLED" } });
    const book = tree.parts[0]!.notebook;
    expect(onPath(book, KP07.place).map(([, kind, , text]) => [kind, text])).toEqual([["SETTLED", ANSWER.line]]);
    expect(onPath(book, KP08.place).map(([, kind, status]) => [kind, status])).toEqual([["PATH_FAILED", "NOT_ARGUED"]]);
    expect(fieldsOf(tree.callOf(WRITE)).get("this_dig")).toContain(KP07.text);
    expect(fieldsOf(tree.callOf(WRITE)).get("this_dig")).not.toContain(KP08.text);
  });

  it("a notebook too large, the first pick without an answer: the ordinary update is told by the second pick, its place and its words", async () => {
    const wide: Notebook = { ...BOOK, entries: [...BOOK.entries, ...Array.from({ length: 40 }, (_, at) => entry(`N${String(at + 10)}`, "GAP", "OPEN", `Gap ${String(at)} ${"words ".repeat(2_000)}`))] };
    const reply = { segments: [{ text: "Five boats an hour.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN };
    const tree = treeOf({ paths: twoPicks(false, true), over: firstPick, basis: basisOf({ notebook: wide }),
      script: says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : reply)) });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect(contractIdOf(JSON.stringify(tree.callOf(WRITE).packet.messages))).toMatch(/^answer-update\./u);
    expect([tree.keys(), tree.parts]).toEqual([[WRITE, CHECK], []]);
    expect(tree.sealed[0]).toMatchObject({ position_ref: KP08.place, dig_result: { place: KP08.place, result: "SETTLED" } });
    for (const key of [WRITE, CHECK]) {
      expect(fieldsOf(tree.callOf(key)).get("this_dig")).toContain(KP08.text);
      expect(fieldsOf(tree.callOf(key)).get("this_dig")).not.toContain(KP07.text);
    }
  });

  /** What the tree holds once an item was dug twice, its first dig without an answer; `twice`: what the second dig's path says. */
  const dugAgain = (twice: Partial<DossierPath> = {}, was: Partial<NonNullable<DossierPath["added"]>> = {}, now: Partial<NonNullable<DossierPath["added"]>> = {}): readonly DossierPath[] => {
    const card = { place: "more-kp07", text: "Would b1 help?" };
    const item = { name: "more-kp07", places: [card.place], card };
    return [...ELSEWHERE, failedPath("more-kp07", { added: added(EARLIER, "b1", { ...item, ...was }) }),
      answeredPath("more-kp07#2", { added: added(DIG, "b1", { ...item, ...now }), ...twice })];
  };
  const afterTheFirst = (): Notebook => held({ input: treeInput([...PATHS, dugAgain()[2]!]) })!;
  /** An answer written from `afterTheFirst` once the item has its answer: the entry that said it had none (N6) is gone, its answer is N9. */
  const ofTheSecond = (over: Record<string, unknown> = {}) => ({ ...written(), parts: [{ heading: null, lines: [{ text: ANSWER.line, state: "settled", other: null, why: null, rests_on: ["N9"] }] }],
    entries: ["N1", "N3", "N4", "N5", "N7", "N8", "N9"].map((name) => ({ entry: name, used: true, why: null })), ...over });
  const kindsOn = (notebook: Notebook, ref: string) => onPath(notebook, ref).map(([, kind, , text]) => [kind, text]);

  it("a left-out path without an answer, dug again and answered: the new path is the one that is told, and nothing says any more that it has none", async () => {
    const before = afterTheFirst();
    expect(kindsOn(before, "more-kp07")).toEqual([["PATH_FAILED", "Would b1 help?"]]);
    const over = { addedPathOf: async () => ({ rootRunId: ROOT, positionRef: "more-kp07", free: false, card: { place: "more-kp07", text: "Would b1 help?" } }) };
    const settling = treeOf({ paths: dugAgain(), over, basis: basisOf({ notebook: before }), script: says((key) => (key === WRITE ? ofTheSecond() : undefined)) });
    await settling.run();
    // The word is the new path's: it held up, which settles the item. The version names the item, as the map does.
    expect(settling.sealed[0]).toMatchObject({ position_ref: "more-kp07", dig_result: { place: "more-kp07", result: "SETTLED" } });
    const book = settling.parts[0]!.notebook;
    expect([kindsOn(book, "more-kp07"), kindsOn(book, "more-kp07#2")]).toEqual([[], [["SETTLED", ANSWER.line]]]);
    expect(new Set([...before.entries, ...book.entries].map((one) => one.ref)).size).toBe(before.entries.length + kindsOn(book, "more-kp07#2").length);
    // What it left open is on the new path too.
    const opened = ofTheSecond({ still_open: { text: "Whether it helps in winter.", would_settle: "A winter's count." } });
    const open = treeOf({ paths: dugAgain(), over, basis: basisOf({ notebook: before }), script: says((key) => (key === WRITE ? opened : undefined)) });
    await open.run();
    expect(open.sealed[0]).toMatchObject({ dig_result: { result: "NARROWED" } });
    expect(kindsOn(open.parts[0]!.notebook, "more-kp07#2")).toEqual([["SETTLED", ANSWER.line], ["GAP", "Whether it helps in winter."]]);
    expect(kindsOn(open.parts[0]!.notebook, "more-kp07")).toEqual([]);
    // And it does not come back at the dig after it, though the tree still holds the first dig.
    const later = held({ input: treeInput([PATHS[0]!, PATHS[1]!, ...dugAgain().slice(2)]), basis: basisOf({ notebook: book }) })!;
    expect([kindsOn(later, "more-kp07"), kindsOn(later, "more-kp07#2")]).toEqual([[], [["SETTLED", ANSWER.line]]]);
  });

  it("an item dug three times, answered the third time: only that path settles it, and neither dig before it says any more that it has none", () => {
    const SECOND = "44444444-4444-4444-8444-444444444444";
    const [own, other, first, last] = dugAgain();
    const second = { ...first!, ref: "more-kp07#2", added: { ...first!.added!, runId: SECOND } };
    // Each dig before the last was said to have no answer by the version after it.
    const before = held({ input: treeInput([PATHS[0]!, PATHS[1]!, first!, second]) })!;
    expect(before.entries.filter((one) => one.kind === "PATH_FAILED").map((one) => one.path_id)).toEqual(["more-kp07", "more-kp07#2"]);
    const after = held({ input: treeInput([own!, other!, first!, second, { ...last!, ref: "more-kp07#3" }]), basis: basisOf({ notebook: before }), positionRef: "more-kp07#3" })!;
    expect([kindsOn(after, "more-kp07"), kindsOn(after, "more-kp07#2"), kindsOn(after, "more-kp07#3")]).toEqual([[], [], [["SETTLED", ANSWER.line]]]);
    expect(after.entries.filter((one) => one.kind === "PATH_FAILED")).toEqual([]);
  });

  it("the same for one open point dug twice, and for a card dug again with the very same question; anything else keeps both", () => {
    const [was, now] = [`b1@${EARLIER}`, `b1@${DIG}`];
    const after = (earlier: Partial<NonNullable<DossierPath["added"]>>, later: Partial<NonNullable<DossierPath["added"]>>, twice: Partial<DossierPath> = {}) => {
      const [own, other, first, second] = dugAgain(twice, { name: was, ...earlier }, { name: now, ...later });
      const paths = [own!, other!, { ...first!, ref: was }, { ...second!, ref: now }];
      return kindsOn(held({ input: treeInput(paths), basis: basisOf({ notebook: BOOK }), positionRef: now })!, was).map(([kind]) => kind);
    };
    expect(after({ places: ["o:1"] }, { places: ["o:1"], question: "Another question of it?" })).toEqual([]);
    expect(after({ places: ["o:1"] }, { places: ["o:2"] })).toEqual(["PATH_FAILED"]);
    expect(after({ places: ["w"] }, { places: ["w"] })).toEqual([]);
    expect(after({ places: ["w"] }, { places: ["w"], question: "Would b1 help? " })).toEqual(["PATH_FAILED"]);
    expect(after({ places: ["more-kp07"] }, { places: ["more-kp08"] })).toEqual(["PATH_FAILED"]);
    // Task 36: an open point of a public page's answer is known by its place, which is its words; one of the person's own by its words, for its place names a version.
    const [point, other] = [`op:${"0a".repeat(16)}`, `op:${"0b".repeat(16)}`];
    expect(after({ places: [point] }, { places: [point] })).toEqual([]);
    expect(after({ places: [point] }, { places: [other] })).toEqual(["PATH_FAILED"]);
    const own = (place: string, text?: string) => ({ places: [place], card: text === undefined ? undefined as never : { place, text } });
    expect(after(own("eg:first:1", "Butter: 180 g"), own(`eg:${UPDATE_ID}:0`, "Butter: 180 g"))).toEqual([]);
    expect(after(own("eg:first:1", "Butter: 180 g"), own("eg:first:1", "Salt: 8 g"))).toEqual(["PATH_FAILED"]);
    expect(after(own("eg:first:1"), own("eg:first:1"))).toEqual(["PATH_FAILED"]);                            // nobody knows what they were
    expect(after({ places: [] }, { places: [] })).toEqual(["PATH_FAILED"]);
    // A path combined from two items has its answer only when both were dug again; one that hangs on a point of its own keeps its word.
    expect(after({ places: ["more-kp07", "more-kp08"] }, { places: ["more-kp07"] })).toEqual(["PATH_FAILED"]);
    expect(after({ places: ["more-kp07"] }, { places: ["more-kp07", "more-kp08"] })).toEqual([]);
    expect(after({ places: ["more-kp07", "p:node"] }, { places: ["more-kp07", "p:node"] })).toEqual(["PATH_FAILED"]);
    // Another path of the very same dig answers nothing for it.
    expect(after({ places: ["o:1"], runId: DIG, pathId: "b2" }, { places: ["o:1"] })).toEqual(["PATH_FAILED"]);
  });

  it("an older dig's answer takes nothing from a newer dig that has none", () => {
    const [own, other, failed, answered] = dugAgain();
    const paths = [{ ...own!, ...PATHS[0]! }, other!, { ...answered!, ref: "more-kp07", added: { ...answered!.added!, runId: EARLIER } }, { ...failed!, ref: "more-kp07#2", added: { ...failed!.added!, runId: DIG } }];
    expect(kindsOn(held({ input: treeInput(paths) })!, "more-kp07#2")).toEqual([["PATH_FAILED", "Would b1 help?"]]);
  });

  it("a dig below the second dig of an item climbs to that dig's path, never to the first one's; an ordinary update names the item, as today", async () => {
    const DEEPER = "77777777-7777-4777-8777-777777777777";
    const start = { digRunId: DEEPER, debateRunId: DIG, positionRef: "b1", cause: { kind: "PATH_REWRITE" as const, id: "88888888-8888-4888-8888-888888888888" }, step: 1 };
    const over = { addedPathOf: async () => ({ rootRunId: ROOT, positionRef: "more-kp07", free: false }),
      digOf: async () => ({ parentRunId: DIG, positionRef: "b1", level: 2, free: false, question: treeInput().question, picks: [] }) as never };
    const next = { readClimbNext: async (runId: string) => (runId === DIG ? { parent_run_id: ROOT, root_run_id: ROOT, position_ref: null } : null) };
    const climbed = async (basis?: EndGameBasis | null) => {
      const tree = treeOf({ paths: dugAgain(), over, ...(basis === undefined ? {} : { basis }), ...(basis === null ? { script: says((key) => (key.includes("CHECK")
        ? { satisfied: true, problem: null, part: null } : { segments: [{ text: "Five boats an hour.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN })) }
        : { script: says((key) => (key === WRITE ? ofTheSecond() : undefined)) }) });
      Object.assign(tree.settings.ports.tree, next);
      expect(await climbFrom(tree.settings, start)).toBe("ANSWER_UPDATED");
      return tree;
    };
    const tree = await climbed(basisOf({ notebook: afterTheFirst() }));
    expect(tree.sealed[0]).toMatchObject({ position_ref: "more-kp07", trigger: "PATH_REWRITE" });
    expect(tree.sealed[0]).not.toHaveProperty("dig_result");
    const book = tree.parts[0]!.notebook;
    expect([kindsOn(book, "more-kp07"), kindsOn(book, "more-kp07#2")]).toEqual([[], [["SETTLED", ANSWER.line]]]);
    expect((await climbed(null)).sealed[0]).toMatchObject({ position_ref: "more-kp07" });
  });

  it("a path the material has no line for: nothing is asked, nothing is written, the update fails for good", async () => {
    const tree = treeOf({ paths: [PATHS[1]!] });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect(tree.sent).toEqual([]);
    expect(tree.recorded).toMatchObject([{ outcome: "FAILED", failureCode: "MAIN_ANSWER_INPUT_EMPTY", content: null }]);
    expect(tree.logged.some((said) => said.includes("DIG_RESULT_NEEDS_A_PERSON"))).toBe(true);
    expect(tree.parts).toEqual([]);
  });
});

/* ----------------------------------------------------------------- item by item (stage 2, Task 33b) */

/* Stage 2, Task 36 (Ruling 132): the open point the dig was started from, when no path's items close it. */
describe("the open point a dig was started from", () => {
  const POINT = BOOK.entries[4]!;
  const card = { place: "eg:first:1", text: POINT.text };
  const REF = `b1@${DIG}`;
  const paths = (over: Partial<NonNullable<DossierPath["added"]>> = {}, last: DossierPath = PATHS[1]!): readonly DossierPath[] => [{ ...last, added: undefined as never }, { ...firstPath!, ref: REF, storyLine: "Would b1 help?", storyFate: "HELD_UP", current: NOW,
    added: added(DIG, "b1", { name: REF, places: [card.place], card, point: { path_id: null, text: POINT.text }, ...over }) }];
  const from = (over: Partial<TreeUpdatePorts> = {}): Partial<TreeUpdatePorts> => ({ addedPathOf: async () => ({ rootRunId: ROOT, positionRef: REF, free: false, card }), ...over });
  /** An answer that uses every entry and says nothing of the point (N5), so that code would list it. */
  const silent = (over: Record<string, unknown> = {}) => written({ entries: ["N1", "N3", "N4", "N5", "N6", "N7"].map((name) => ({ entry: name, used: true, why: null })), ...over });
  const saying = (over: Record<string, unknown>, gaps: unknown = []): Says => says((key) => (key.includes("ANSWER_CHECK") ? { gaps } : silent(over)));
  const SETTLES = "The winter boats sail half empty.";
  const listed = (tree: ReturnType<typeof treeOf>): boolean => tree.parts[0]!.endGame.open.some((item) => item.text.includes(POINT.text));
  const point = (tree: ReturnType<typeof treeOf>): NotebookEntry => tree.parts[0]!.notebook.entries.find((one) => one.ref === POINT.ref)!;

  it("the person's own debate: what the reply says it settled closes it; it leaves the list and stands in the notebook as argued", async () => {
    const tree = treeOf({ paths: paths(), over: from(), script: saying({ settled: SETTLES }) });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect([listed(tree), point(tree).status]).toEqual([false, "ARGUED"]);
    expect(tree.sealed[0]).toMatchObject({ dig_result: { place: card.place, settled: SETTLES } });
    expect(NotebookSchema.parse(tree.parts[0]!.notebook)).toEqual(tree.parts[0]!.notebook);
    // The material the writer read still had it open: it was asked to settle it.
    expect(fieldsOf(tree.callOf(WRITE)).get("notebook")).toContain(POINT.text);
    // No call more than any dig makes.
    expect(new Set(tree.keys().filter((key) => ![WRITE, CHECK, REPAIR, CHECK_AGAIN].includes(key as never))).size).toBe(0);
  });

  it("it stays open when nothing was settled, when the check objects to the reply, and when the dig was started from no such point", async () => {
    const objects = [{ gap: "It does not say what moved.", entry: null, line: null, change: "Say it." }];
    for (const tree of [treeOf({ paths: paths(), over: from(), script: saying({ settled: " " }) }), treeOf({ paths: paths(), over: from(), script: saying({ settled: SETTLES }, objects) }),
      treeOf({ paths: paths({ point: undefined as never }), over: from(), script: saying({ settled: SETTLES }) })]) {
      expect(await tree.run()).toBe("ANSWER_UPDATED");
      expect([listed(tree), point(tree).status]).toEqual([true, "OPEN"]);
    }
  });

  it("an answer whose line rests on the point is written all the same, and only that line can still list it", async () => {
    const onIt = (state: string) => ({ settled: SETTLES, parts: [{ heading: null, lines: [...written().parts[0]!.lines, { text: "In winter: half the boats", state, other: null, why: state === "settled" ? null : "Two winters differ.", rests_on: ["N5"] }] }] });
    const settled = treeOf({ paths: paths(), over: from(), script: saying(onIt("settled")) });
    expect(await settled.run()).toBe("ANSWER_UPDATED");
    expect([settled.recorded[0]!.outcome === "FAILED", listed(settled), point(settled).status]).toEqual([false, false, "ARGUED"]);
    const open = treeOf({ paths: paths(), over: from(), script: saying(onIt("still_open")) });
    await open.run();
    expect(open.parts[0]!.endGame.open.map((item) => item.text)).toContain("In winter: half the boats — Two winters differ.");
    expect(listed(open)).toBe(false);
  });

  it("a dig on a path that an earlier dig added closes its point by its own rewrite, never by the reply", async () => {
    const below = (settled: string | null) => {
      const tree = treeOf({ paths: paths({ runId: EARLIER }), script: saying({ settled: settled === null ? SETTLES : "" }), over: { digOf: async () => ({ parentRunId: ROOT, positionRef: REF, level: 1, free: false, question: treeInput().question, picks: [] }) as never,
        addedPathOf: async () => ({ rootRunId: ROOT, positionRef: REF, free: false }), dugEntryOf: async () => ({ path_id: null, text: POINT.text, settled }) } });
      const { ports } = tree.settings;
      const settings = { ...tree.settings, ports: { ...ports, tree: { ...ports.tree, readClimbNext: async () => ({ root_run_id: ROOT, parent_run_id: ROOT, position_ref: null }) as never } } };
      return { tree, run: () => climbFrom(settings, { digRunId: DIG, debateRunId: EARLIER, positionRef: "b1", cause: { kind: "PATH_REWRITE", id: UPDATE_ID }, step: 1 }) };
    };
    const [closes, stays] = [below(SETTLES), below(null)];
    await closes.run();
    await stays.run();
    expect([listed(closes.tree), point(closes.tree).status]).toEqual([false, "ARGUED"]);
    expect([listed(stays.tree), point(stays.tree).status]).toEqual([true, "OPEN"]);
  });

  it("on a public page or a private copy it closes by what the dig's own text settled, whatever the reply says", async () => {
    const on = async (settled: string | null, reply: string, refs: readonly string[] = [POINT.ref]) => {
      const tree = treeOf({ script: saying({ settled: reply }) });
      const { answerInputOf } = tree.settings.ports;
      await advanceTree({ ...tree.settings, ports: { ...tree.settings.ports, answerInputOf: async (...asked) => ({ ...(await answerInputOf(...asked))!, point: { refs, settled } }) } }, DIG);
      return [listed(tree), point(tree).status];
    };
    expect(await on(SETTLES, "")).toEqual([false, "ARGUED"]);
    expect(await on(null, SETTLES)).toEqual([true, "OPEN"]);
    expect(await on(SETTLES, "", [])).toEqual([true, "OPEN"]);
    expect(await on(SETTLES, "", ["N999"])).toEqual([true, "OPEN"]);
  });

  /* A dig that settled the point by confirming what its path says: the path did not change, and its person still sees the point closed. */
  describe("dug on a path that says after it what it said before", () => {
    const REWRITE = "88888888-8888-4888-8888-888888888888";
    const QUAY = "Is the quay deep enough?";
    const book: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries, entry("N6", "GAP", "OPEN", QUAY, { path_id: "b1", path: "The timetable" })] });
    const OWN_PATHS: readonly DossierPath[] = PATHS.map(({ added: _added, ...path }) => path);
    const row = { source: "PATH_REWRITE", entry_id: REWRITE, rewrite_id: REWRITE, run_id: DIG, parent_run_id: ROOT, position_ref: "b1", state: "READY", held: false, hidden: false };
    /** The dig's rewrite of b1 in the very words it had. `settled`: what its rewrite says it settled, as its check left it. `below`: it dug a dig's path, not one of the debate's. */
    const confirmed = (settled: string | null, over: Parameters<typeof treeOf>[0] & Readonly<{ below?: true; dug?: string | null }> = {}) => {
      const reply = written({ entries: ["N1", "N3", "N4", "N5", "N7"].map((name) => ({ entry: name, used: true, why: null })),
        parts: [{ heading: null, lines: [{ text: "Boats: 4 an hour", state: "settled", other: null, why: null, rests_on: ["N7"] },
          { text: "Buses: 6 an hour", state: "settled", other: null, why: null, rests_on: ["N3"] }] }] });
      const dug = over.dug === null ? null : { path_id: "b1", text: over.dug ?? QUAY };
      const tree = treeOf({ paths: OWN_PATHS, basis: basisOf({ notebook: book }), script: says((key) => (key === WRITE ? reply : undefined)), ...over,
        over: { ownRewriteOf: async () => ({ entry: row as never, text: NOW }), parentPathOf: async () => NOW as never, digOf: async () => ({ parentRunId: ROOT, positionRef: "b1", level: 1, free: over.free === true, question: treeInput().question, picks: [] }) as never,
          dugEntryOf: async () => (dug === null ? null : { ...dug, settled }),
          digFindsOf: async () => new Map([["b1", { runId: DIG, settles: PathSettlesSchema.parse({ items: [{ item: "Boats: 4 an hour", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null }), settled, packs: [], dug, privateDigs: [DIG] }]]) } });
      Object.assign(tree.settings.ports.tree, { readLine: async () => [row], readClimbNext: async (run: string) => (over.below === true && run === ROOT ? { root_run_id: EARLIER, parent_run_id: EARLIER, position_ref: "b1" } : null) });
      return tree;
    };
    const stillListed = (tree: ReturnType<typeof treeOf>): boolean => JSON.stringify(tree.parts[0]!.endGame.open).includes(QUAY);

    it("the answer is written again, by one writing and one check and no level above; the point is on its list no more; a resumed run asks nobody again", async () => {
      for (const free of [false, true]) {
        const tree = confirmed("The quay is five metres deep.", { free });
        expect(await tree.run()).toBe("ANSWER_UPDATED");
        expect(tree.keys()).toEqual([WRITE, CHECK]);
        expect(tree.recorded).toMatchObject([{ outcome: "READY", triggerKind: "PATH_REWRITE", triggerId: REWRITE }]);
        expect(stillListed(tree)).toBe(false);
        expect(tree.parts[0]!.notebook.entries.filter((one) => one.text === QUAY && one.status === "OPEN")).toEqual([]);
        expect(await tree.run()).toBe("ANSWER_UPDATED");
        expect([tree.keys().length, tree.recorded.length]).toEqual([2, 1]);
      }
    });

    // The join of 25 Dec 2026, case 4.
    it("the path's other old objections stay as they were, on the list and in the notebook, and no line is marked for them", async () => {
      const OLD = "Run 5 an hour, not fewer.";
      const old = entry("N7", "ATTACK", "NOT_ARGUED", OLD, { path_id: "b1", path: "The timetable", attack: "UNANSWERED", leftover: "UNTAKEN_FIX", node_ids: ["a-1"] });
      const SETTLED = "The quay is five metres deep.";
      const tree = confirmed(SETTLED, { basis: basisOf({ notebook: NotebookSchema.parse({ ...book, entries: [...book.entries, old] }) }),
        digs: [readyDig({ runId: DIG, positionRef: "b1", picks: [], result: { result: "SETTLED", basis: "REASONING", settled: SETTLED, stillOpen: null } })],
        script: says((key) => (key.includes("ANSWER_CHECK") ? undefined : written({ ...(key === REPAIR ? { checking_changed: "Nothing." } : {}), entries: ["N1", "N3", "N4", "N5", "N7", "N8"].map((name) => ({ entry: name, used: true, why: null })),
          parts: [{ heading: null, lines: [["Boats: 4 an hour", "N8"], ["Buses: 6 an hour", "N3"], ["Never fewer boats than that", "N7"]].map(([text, ref]) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] })) }] }))) });
      Object.assign(tree.settings.ports, { ownAnswer: true });
      expect(await tree.run()).toBe("ANSWER_UPDATED");
      const { endGame, notebook } = tree.parts[0]!;
      expect(stillListed(tree)).toBe(false);
      expect(notebook.entries.find((one) => one.ref === "N7")).toEqual(old);
      expect(endGame.open.filter((item) => item.text === OLD).map((item) => item.mark)).toEqual(["NOT_CHECKED"]);
      expect(endGame.parts[0]!.lines.filter((one) => one.changed === true)).toEqual([]);
    });

    it("nothing settled, or refused by its check, or started from no open point, or on a path below a dig: it stops there, with no call and no version", async () => {
      for (const tree of [confirmed(null), confirmed("  "), confirmed("The quay is five metres deep.", { dug: null }), confirmed("The quay is five metres deep.", { below: true })]) {
        expect(await tree.run()).toBe("STOPPED");
        expect([tree.keys(), tree.recorded]).toEqual([[], []]);
        expect(tree.logged.some((said) => said.includes("PATH_CLIMB_NOT_CHANGED"))).toBe(true);
      }
    });
  });
});

describe("the notebook a dig's version is written from, once the digs' finds are read", () => {
  const LATER_DIG = "77777777-7777-4777-8777-777777777777";
  const VISITOR = "33333333-aaaa-4aaa-8aaa-333333333333";
  const settles = (items: readonly (string | Partial<PathSettles["items"][number]>)[], over: Partial<PathSettles> = {}): PathSettles => PathSettlesSchema.parse({ not_taken: [], nothing_settled: null, ...over,
    items: items.map((one) => ({ item: "", rests_on: [], disputed: false, other: null, ...(typeof one === "string" ? { item: one } : one) })) });
  const RECIPE = `Boats: 5 an hour, 80 people a boat, 23 the last. ${"The harbour office wrote it down. ".repeat(40)}`;
  /** A pack the dig read: one page with an example it kept, or, `null`, one it found and could not keep. */
  const digPack = (quote: string | null = RECIPE, dig = DIG): PathDigFinds["packs"][number] => ({ dig, links: new Map([["page-9", "https://harbour.example/five"]]), cited: new Set(),
    pack: { pathRef: "b3", pages: [{ pageId: "page-9", rank: 1, title: "Five boats", site: "harbour.example", date: null, readDepth: "whole", ...(quote === null ? { exampleLost: true as const } : {}) }],
      extracts: quote === null ? [] : [{ label: "S3-1", pageId: "page-9", quote, example: true }] } });
  const finds = (over: Partial<PathDigFinds> = {}): PathDigFinds => ({ runId: DIG, settles: settles(["Boats: 5 an hour"]), settled: "Five boats an hour carry the morning.", packs: [], dug: null, privateDigs: [], ...over });
  /** The debate's own two paths, both dug by now. */
  const OWN: readonly DossierPath[] = PATHS.map(({ added: _added, ...path }) => path);
  const BUSES: DossierPath = { ...OWN[1]!, current: { line: "Buses: 9 an hour now.", summary: null, fate: "HELD_UP" } };
  const after = (digs: Readonly<Record<string, PathDigFinds>>, over: Partial<Parameters<typeof notebookOfDig>[0]> = {}): Notebook => notebookOfDig({ runId: DIG, input: treeInput(OWN), basis: basisOf(), positionRef: "b1",
    thisDig: { addsPath: false, dug: null }, digs: new Map(Object.entries(digs)), packs: PACKS, ...over })!;
  const on = (notebook: Notebook, pathId: string) => notebook.entries.filter((one) => one.path_id === pathId).map((one) => [one.ref, one.kind, one.text]);
  const texts = (notebook: Notebook, pathId: string) => on(notebook, pathId).filter(([, kind]) => kind !== "EXAMPLE").map(([, , text]) => text);

  it("holds the dug path's items and not its words; without the finds, its words as before", () => {
    expect(texts(after({ b1: finds() }), "b1")).toEqual(["Boats: 5 an hour"]);
    expect(texts(notebookOfDig({ runId: DIG, input: treeInput(OWN), basis: basisOf(), positionRef: "b1", thisDig: { addsPath: false, dug: null } })!, "b1")).toEqual([NOW.line, NOW.summary]);
    // A dug path nobody read finds of keeps its words too: a dig on a public page.
    expect(texts(after({}), "b1")).toEqual([NOW.line, NOW.summary]);
  });

  it("a path whose items it holds is not taken in twice at a dig on another path, however often; one whose version was never written is", () => {
    const first = after({ b1: finds() });
    const digs = { b1: finds(), b2: finds({ runId: LATER_DIG, settles: settles(["Buses: 9 an hour"]) }) };
    const second = after(digs, { runId: LATER_DIG, positionRef: "b2", input: treeInput([OWN[0]!, BUSES]), basis: basisOf({ notebook: first }) });
    expect(on(second, "b1")).toEqual(on(first, "b1"));
    expect(texts(second, "b2")).toEqual(["Buses: 9 an hour"]);
    // The version of the dig on b1 was never written: the notebook is the one before it, and its items come in now.
    const missed = after(digs, { runId: LATER_DIG, positionRef: "b2", input: treeInput([OWN[0]!, BUSES]) });
    expect(texts(missed, "b1")).toEqual(["Boats: 5 an hour"]);
    // The same words, and the judges now dispute one: that is news as well.
    const disputed = { ...digs, b1: finds({ settles: settles([{ item: "Boats: 5 an hour", disputed: true, other: "4 an hour" }]) }) };
    expect(after(disputed, { runId: LATER_DIG, positionRef: "b2", input: treeInput([OWN[0]!, BUSES]), basis: basisOf({ notebook: first }) }).entries.filter((one) => one.path_id === "b1")).toMatchObject([{ status: "OPEN", other: "4 an hour" }]);
  });

  it("a dig whose text has no items keeps the path's items and adds what it settled, once: not again at the second and the third dig after it (Ruling 131)", () => {
    const digs = { b1: finds({ settles: null }), b2: finds({ runId: LATER_DIG, settles: settles(["Buses: 9 an hour"]) }) };
    const books = [after({ b1: digs.b1 })];
    expect(texts(books[0]!, "b1")).toEqual(["Boats: 4 an hour", "Five boats an hour carry the morning."]);
    for (const _ of [2, 3]) books.push(after(digs, { runId: LATER_DIG, positionRef: "b2", input: treeInput([OWN[0]!, BUSES]), basis: basisOf({ notebook: books.at(-1)! }) }));
    for (const book of books) expect(on(book, "b1")).toEqual(on(books[0]!, "b1"));
    // Neither in items nor in a text: the path's old items stand, and it is not missing at any later dig.
    const silent = after({ b1: finds({ settles: null, settled: null }) });
    expect(silent.entries).toEqual(BOOK.entries);
  });

  // The owner's rule: a dig's AIs are given, of other people's work, only what the public page shows; the author's own page never rests on a visitor's unshown words.
  it("the objections of a dig that is not known to be the person's own never come in, nor what it left open: not when their own dig is not in the tree, not when that dig itself is the one that runs", () => {
    const objecting = (runId: string, text: string) => readyDig({ runId, positionRef: "b1", result: { result: "NARROWED", basis: "REASONING", stillOpen: { text: `${text} It stays open.`, would_settle: "A count." } },
      ownMaterial: { answer: [], sources: [], paths: [{ positionRef: "b1", statement: "S.", extracts: [], points: [{ id: `p-${runId}`, text, onId: null, side: "against", trust: null, disputed: false }] }] } } as never);
    const [theirs, mine] = [objecting(VISITOR, "Only the visitor said this."), objecting(EARLIER, "The person's own earlier dig said this.")];
    const digs = { b1: finds({ privateDigs: [EARLIER] }), b2: finds({ runId: LATER_DIG, settles: settles(["Buses: 9 an hour"]) }) };
    const elsewhere = (...held: readonly DossierDig[]) => after(digs, { runId: LATER_DIG, positionRef: "b2", input: treeInput([OWN[0]!, BUSES], held) });
    // The dig that wrote the path's newest text is DIG, and the tree does not hold it: a visitor's is the newest it holds there.
    expect(JSON.stringify(elsewhere(theirs))).not.toContain("Only the visitor");
    expect(JSON.stringify(after(digs, { runId: VISITOR, input: treeInput(OWN, [theirs]) }))).not.toContain("Only the visitor");
    // An earlier one of the person's own does stand in, however the visitor's came after it.
    const book = JSON.stringify(elsewhere(mine, theirs));
    expect(book).toContain("The person's own earlier dig said this.");
    expect(book).not.toContain("Only the visitor");
  });

  it("a path that had no answer and has one now, in words alone, is given those words: nothing says any more that it has none", () => {
    const failed: Notebook = { ...BOOK, entries: BOOK.entries.map((one) => (one.ref === "N2" ? { ...one, kind: "PATH_FAILED" as const, status: "NOT_ARGUED" as const } : one)) };
    expect(on(after({ b1: finds({ settles: null, settled: null }) }, { basis: basisOf({ notebook: failed }) }), "b1").map(([, kind, text]) => [kind, text])).toEqual([["SETTLED", NOW.line], ["SETTLED", NOW.summary]]);
  });

  it("a path a dig added keeps its words, whatever stands for it in the finds; of the dig's paths without an answer each is said once", () => {
    const paths: readonly DossierPath[] = [{ ...OWN[0]!, current: null }, OWN[1]!, { ...PATHS[0]!, ref: `b1@${DIG}`, storyLine: NOW.line, added: added(DIG, "b1") },
      { ...secondPath!, ref: `b2@${DIG}`, storyLine: "Would b2 help?", storyFate: "SET_ASIDE", sources: [], current: null, stored: { pathId: null, trust: null, ownWords: [], view: null } as never, added: added(DIG, "b2") }];
    const book = after({ [`b1@${DIG}`]: finds({ packs: [digPack()] }) }, { input: treeInput(paths), positionRef: `b1@${DIG}`, thisDig: { addsPath: true, dug: null } });
    expect(texts(book, `b1@${DIG}`)).toEqual([NOW.line, NOW.summary]);
    expect(book.entries.filter((one) => one.kind === "PATH_FAILED").map((one) => one.path_id)).toEqual([`b2@${DIG}`]);
    expect(book.entries.filter((one) => one.extract?.dig === DIG)).toMatchObject([{ path_id: `b1@${DIG}`, text: "Five boats" }]);
  });

  /** One whole writing over `book`: what its writer read, what is stored, and the calls it made. */
  async function writing(digs: Readonly<Record<string, PathDigFinds>> | null, over: Readonly<{ book?: Notebook; runId?: string; positionRef?: string; paths?: readonly DossierPath[] }> = {}) {
    const tree = treeOf();
    const [writer, checker] = tree.settings.roles.backupCandidates!;
    const common = { runId: over.runId ?? DIG, input: treeInput(over.paths ?? OWN), basis: basisOf(over.book === undefined ? {} : { notebook: over.book }), positionRef: over.positionRef ?? "b1",
      thisDig: { addsPath: false, dug: null }, ...(digs === null ? {} : { digs: new Map(Object.entries(digs)) }), packs: PACKS };
    const from = notebookOfDig(common)!;
    const settled = from.entries.filter((one) => one.kind === "SETTLED" && one.path_id === common.positionRef);
    const reply = written({ parts: [{ heading: null, lines: settled.map((one) => ({ text: one.text, state: "settled", other: null, why: null, rests_on: [one.ref] })) }],
      entries: from.entries.map((one) => ({ entry: one.ref, used: true, why: null })) });
    const calls: ProviderCallRequest[] = [];
    const after = await writeEndGameAfterDig({ ...common, subjectItemId: "subject", contractHash: "contract", free: false, pageLinkOf: async () => PAGE.link, writer: writer!, checker: checker!,
      writerBackups: { candidates: [], makers: [] }, checkerBackups: { candidates: [], makers: [] }, tokenCount: undefined, book: null, log: () => undefined,
      send: async (_maker, request) => {
        const content = JSON.stringify(request.callSiteKey.includes("CHECK") ? NO_GAP : reply);
        calls.push(request);
        expect(request.classifyContent!(content, { finishReason: "stop" }).parseStatus).toBe("PARSED");
        return { rawArtifactRef: `raw:${request.callSiteKey}`, ledgerEntryRef: "ledger", content, provider: "openai-compatible-http", model: "m", maker: "x", modelVersion: "1" };
      } });
    if (after.kind !== "WRITTEN") throw new Error(`test: ${after.kind}`);
    const fields = fieldsOf(calls[0]!);
    return { after, keys: calls.map((call) => call.callSiteKey), pages: fields.get("pages") ?? "", told: fields.get("notebook")!, bytes: Buffer.byteLength(JSON.stringify(calls[0]!.packet.messages)) };
  }
  const onExamples = (notebook: Notebook) => notebook.entries.filter((one) => one.kind === "EXAMPLE").map((one) => [one.text, one.status]);

  it("an example the dig found reaches the writer whole, after that dig and after a later one on another path, under the path's own name and beside the first debate's", async () => {
    const own = await writing({ b1: finds({ packs: [digPack()] }) });
    for (const text of [JSON.stringify(RECIPE).slice(1, -1), "Cook the caramel to 174 degrees"]) expect(own.pages).toContain(text);
    expect(onExamples(own.after.notebook)).toEqual([["A harbour that did it.", "FOUND"], ["Five boats", "FOUND"]]);
    expect(own.after.endGame.builds_on).toContainEqual({ title: "Five boats", site: "harbour.example", link: "https://harbour.example/five" });
    const later = await writing({ b1: finds({ packs: [digPack()] }), b2: finds({ runId: LATER_DIG, settles: settles(["Buses: 9 an hour"]) }) },
      { book: own.after.notebook, runId: LATER_DIG, positionRef: "b2", paths: [OWN[0]!, BUSES] });
    expect(later.pages).toContain(JSON.stringify(RECIPE).slice(1, -1));
    expect(onExamples(later.after.notebook)).toEqual(onExamples(own.after.notebook));
    // Its pages gone since: the example is said not to be read in full.
    const gone = await writing({ b1: finds(), b2: finds({ runId: LATER_DIG, settles: settles(["Buses: 9 an hour"]) }) }, { book: own.after.notebook, runId: LATER_DIG, positionRef: "b2", paths: [OWN[0]!, BUSES] });
    expect(onExamples(gone.after.notebook)).toEqual([["A harbour that did it.", "FOUND"], ["Five boats", "SET_ASIDE"]]);
  });

  it("an example the dig found and could not keep is said not to be read in full, and never comes back as found at a later dig", async () => {
    const own = await writing({ b1: finds({ packs: [digPack(null)] }) });
    expect(onExamples(own.after.notebook)).toEqual([["A harbour that did it.", "FOUND"], ["Five boats", "SET_ASIDE"]]);
    expect(own.after.endGame.set_aside).toContainEqual(expect.objectContaining({ what: "Five boats", reason: "NOT_READ_IN_FULL" }));
    const later = await writing({ b1: finds({ packs: [digPack(null)] }), b2: finds({ runId: LATER_DIG, settles: settles(["Buses: 9 an hour"]) }) },
      { book: own.after.notebook, runId: LATER_DIG, positionRef: "b2", paths: [OWN[0]!, BUSES] });
    expect(onExamples(later.after.notebook)).toEqual(onExamples(own.after.notebook));
    expect(later.pages).not.toContain("Five boats");
  });

  it("on a debate that holds a lost example and an argued disagreement: a dig that settles the same amount takes the disagreement away, any other leaves both as they were", async () => {
    const both: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries, entry("N6", "SETTLED", "SETTLED", "Tickets: 3 euros", { path_id: "b1", path: "The timetable" }),
      entry("N7", "SETTLED", "SETTLED", "Tickets: 4 euros", { path_id: "b2", path: "Buses instead" }),
      entry("N8", "CONFLICT", "ARGUED", "\u2068The timetable — Tickets: 3 euros\u2069 / \u2068Buses instead — Tickets: 4 euros\u2069", { leftover: "CONFLICT", about: ["N6", "N7"], argument: "Three is too few.", reply: "Four pays the crew." }),
      entry("N9", "EXAMPLE", "SET_ASIDE", "A lost page", { path_id: "b1", path: "The timetable", page: { title: "A lost page", site: "lost.example", link: null } })] });
    const left = await writing({ b1: finds({ settles: settles(["Boats: 5 an hour", "Tickets: 3 euros"]) }) }, { book: both });
    expect(left.after.notebook.entries.find((one) => one.ref === "N8")).toMatchObject({ status: "ARGUED", argument: "Three is too few.", reply: "Four pays the crew.", about: [expect.stringMatching(/^N1\d$/u), "N7"] });
    expect(left.told).toContain("Three is too few.");
    const closed = await writing({ b1: finds({ settles: settles(["Boats: 5 an hour", "Tickets: 4 euros"]) }) }, { book: both });
    expect(closed.after.notebook.entries.filter((one) => one.kind === "CONFLICT")).toEqual([]);
    expect(closed.told).not.toContain("Three is too few.");
    for (const { after: { notebook } } of [left, closed]) expect(notebook.entries.find((one) => one.ref === "N9")).toEqual(both.entries.at(-1));
  });

  it("without the finds, the notebook and the packet are letter for letter those of the release before, on every kind of notebook stored so far", async () => {
    const [bare, items] = [{ rests_on: [], disputed: false, other: null }, (text: string) => [{ item: text, rests_on: ["p-9"], disputed: true, other: "7 an hour" }]];
    const dug = readyDig({ runId: DIG, positionRef: "b1", result: { result: "NARROWED", basis: "REASONING", stillOpen: { text: " Whether five boats fit the quay.", would_settle: "A measure." } } as never });
    const stageTwo: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries, entry("N6", "SETTLED", "SETTLED", "Boats: 6 an hour", { path_id: "b2", path: "Buses instead" }),
      entry("N7", "CONFLICT", "ARGUED", "Boats: 4 an hour / Boats: 6 an hour", { leftover: "CONFLICT", about: ["N2", "N6"], argument: "A", reply: "B" }),
      entry("N8", "EXAMPLE", "SET_ASIDE", "A lost page", { path_id: "b1", path: "The timetable", page: { title: "A lost page", site: "lost.example", link: null } }),
      entry("N9", "GAP", "OPEN", "Whether five boats fit the quay", { path_id: "b1", path: "The timetable" }),
      entry("N10", "PATH_FAILED", "NOT_ARGUED", "Would trams help?", { path_id: "b3", path: "Would trams help?", leftover: "MISSING_PART" })] });
    const trees: readonly DossierInput[] = [treeInput(OWN), treeInput(PATHS, [dug]), treeInput([{ ...OWN[0]!, current: { ...NOW, items: items("Boats: 5 an hour") } }, { ...BUSES, current: { ...BUSES.current!, items: [{ ...bare, item: "Buses: 9 an hour" }] } }], [dug]),
      treeInput([{ ...PATHS[0]!, added: added(DIG, "b1", { alsoSettled: ["Two piers hold.", " "] }) }, BUSES], [dug])];
    const books = [BOOK, stageTwo].flatMap((notebook) => trees.map((input) => notebookOfDig({ runId: DIG, input, basis: basisOf({ notebook }), positionRef: "b1", thisDig: { addsPath: false, dug: null } })));
    expect(createHash("sha256").update(JSON.stringify(books)).digest("hex")).toBe("b218acdbd7850ce640141001cb9d16a6afa3b21243b7b254509ca78dd8b6c36d");
    const told = await Promise.all([undefined, stageTwo].map(async (book) => { const { pages, told: notebook, after: { notebook: stored } } = await writing(null, book === undefined ? {} : { book }); return [pages, notebook, stored]; }));
    expect(createHash("sha256").update(JSON.stringify(told)).digest("hex")).toBe("8780ab7cb7941e877def5580b454e5e0d0594343141966980e02486cd334e843");
  });

  it("asks no AI once more for it: the same calls as without the finds; the packet grows by the example and its line, no more", async () => {
    const [before, now] = [await writing(null), await writing({ b1: finds({ packs: [digPack()] }) })];
    expect(now.keys).toEqual(before.keys);
    const grown = now.bytes - before.bytes;
    expect(grown).toBeGreaterThan(RECIPE.length);
    expect(grown).toBeLessThan(RECIPE.length + 1_000);
  });

  it("a notebook the first part of stage 2 wrote reads on after a dig: a refused objection keeps its older form, whichever path is dug", async () => {
    const refused = entry("N6", "ATTACK", "ARGUED", "Boats at night would pay.", { path_id: "b1", path: "The timetable", attack: "ANSWERED", what: "Night boats", reason: "Nobody rides at night.", node_ids: ["n-6", "n-7"] });
    const older: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries, refused] });
    for (const [positionRef, paths] of [["b1", OWN], ["b2", [OWN[0]!, BUSES]]] as const) {
      const { after: { notebook, endGame } } = await writing({ [positionRef]: finds() }, { book: older, positionRef, paths });
      expect(notebook.entries.find((one) => one.ref === "N6")).toEqual(refused);
      expect(endGame.open.map((one) => one.text)).not.toContain("Boats at night would pay.");
      expect(NotebookSchema.parse(notebook)).toEqual(notebook);
    }
  });
});

/* ----------------------------------------------------------------- what is stored */

describe("the version a dig stores", () => {
  it("is the two texts of the structure in its row, and the structure and the notebook beside it, never in it", async () => {
    const tree = treeOf();
    await tree.run();
    const [stored] = tree.parts;
    expect(stored).toMatchObject({ root: ROOT, version: UPDATE_ID, endGame: { title: "The timetable, written again", asked_for: "A timetable", harm: true, builds_on: [PAGE] } });
    expect(EndGameSchema.parse(stored!.endGame)).toEqual(stored!.endGame);
    expect(NotebookSchema.parse(stored!.notebook)).toEqual(stored!.notebook);
    expect(tree.sealed).toEqual([{ v: 1, segments: endGamePlainTexts(stored!.endGame), position_ref: "b1", trigger: "PATH_ADDED", moved: "The dig raised the boats to five.",
      dig_result: expect.objectContaining({ basis: "REASONING" }) as unknown }]);
    expect(tree.recorded).toMatchObject([{ updateId: UPDATE_ID, outcome: "READY", rounds: 1, artifactRefs: [`raw:${WRITE}`, `raw:${CHECK}`], endGameParts: {} }]);
    expect(stored!.notebook.written).toEqual({ artifact_ref: `raw:${WRITE}`, attempt: 1, check_refs: [`raw:${CHECK}`], checked: true });
    // The gap nobody used, with the writer's reason, is set aside; nothing of the notebook is lost.
    expect(JSON.stringify(stored!.endGame)).toContain("Nobody argued the winter months.");
  });

  it("marks the lines the person's own dig changed against the version in force, never the owner's older one; a version for a public page or a private copy marks none", async () => {
    const on = (text: string, ref: string) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] });
    // Said before, though it rests on what the dig brought; new, on that too; new, on what a path said before the dig; new, on the path the dig added.
    const lines = [on("boats ..... 4 an hour", "N6"), on("Boats: 5 an hour", "N6"), on("Buses: 6 an hour", "N3"), on("Boats run every day", "A1")];
    const marked = async (over: Partial<TreeUpdatePorts>, basis: Partial<EndGameBasis> = {}, settled = "Five boats carry the crowd.", gaps: unknown = []) => {
      const tree = treeOf({ over, basis: basisOf(basis), script: says((key) => (key === WRITE || key === REPAIR ? written({ settled, parts: [{ heading: null, lines }], ...(key === REPAIR ? { checking_changed: "Nothing." } : {}) })
        : key.includes("ANSWER_CHECK") ? { gaps } : undefined)) });
      expect(await tree.run()).toBe("ANSWER_UPDATED");
      expect(tree.keys().every((key) => [WRITE, CHECK, REPAIR, CHECK_AGAIN].includes(key as typeof WRITE))).toBe(true);      // the marks ask nobody
      return tree.parts[0]!.endGame.parts[0]!.lines.map((one) => one.changed);
    };
    const none = [undefined, undefined, undefined, undefined];
    expect(await marked({ ownAnswer: true })).toEqual([undefined, true, undefined, true]);
    expect(await marked({})).toEqual(none);
    const visitors: EndGame = { ...BEFORE, parts: [{ heading: null, lines: [line("Boats: 3 an hour"), line("Boats: 5 an hour")] }] };
    expect(await marked({ ownAnswer: true }, { endGame: visitors })).toEqual([true, undefined, undefined, true]);
    // A dig that settled nothing, or whose settling the check refused, changed no line, whatever words the answer came back in.
    expect(await marked({ ownAnswer: true }, {}, " ")).toEqual(none);
    expect(await marked({ ownAnswer: true }, {}, undefined, [{ gap: "Nothing shows that it was settled.", entry: null, line: null, change: "Leave it out." }])).toEqual(none);
    // Staff corrected the answer before: nothing tells what changed.
    expect(await marked({ ownAnswer: true }, { endGame: { harm: false, corrected: { answer: ["Corrected."], details: [] } } })).toEqual(none);
  });

  // The entries as the first part of stage 2 (33cc8d2e17) wrote them, taken from its own `notebookOf`: it had no word for a refused objection but the reason.
  it("on a debate whose notebook the first part of stage 2 wrote, an objection its path refused stays set aside with that reason, answered or not; one the judges dispute stays open", async () => {
    const objection = (ref: string, text: string, over: Partial<NotebookEntry>) => entry(ref, "ATTACK", "NOT_ARGUED", text, { path_id: "b2", path: "Buses instead", attack: "UNANSWERED", node_ids: [`${ref}-p`], ...over });
    const ofTheFirstPart: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries,
      objection("N6", "Buses at night would pay.", { status: "ARGUED", attack: "ANSWERED", what: "Night buses", reason: "Nobody rides at night.", node_ids: ["N6-p", "N6-r"] }),
      objection("N7", "Run them on Sundays too.", { what: "Sunday buses", reason: "The depot is shut." }),
      objection("N8", "The road is too narrow.", { status: "OPEN", attack: "DISPUTED", what: "A narrow road", reason: "It was measured." }),
      objection("N9", "Nobody asked the drivers.", {})] });
    // The writer names none of them, as one may that takes them for done with.
    const named = (over: Record<string, unknown> = {}) => written({ parts: [{ heading: null, lines: [{ text: "Boats: 5 an hour", state: "settled", other: null, why: null, rests_on: ["N10"] },
      { text: "Buses: 6 an hour", state: "settled", other: null, why: null, rests_on: ["N3"] }] }], entries: ["N1", "N3", "N4", "N5", "N10", "N11"].map((name) => ({ entry: name, used: true, why: null })), ...over });
    const tree = treeOf({ basis: basisOf({ notebook: ofTheFirstPart }), script: says((key) => (key === WRITE ? named() : key === REPAIR ? named({ checking_changed: "Nothing." }) : undefined)) });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    const { endGame, notebook } = tree.parts[0]!;
    expect(endGame.set_aside).toEqual([{ what: "Night buses", why: "Nobody rides at night.", reason: null }, { what: "Sunday buses", why: "The depot is shut.", reason: null }]);
    expect(endGame.open.filter((one) => /night|Sundays|narrow|drivers/u.test(one.text)).map((one) => [one.text, one.mark])).toEqual([["The road is too narrow.", "STILL_OPEN"], ["Nobody asked the drivers.", "NOT_CHECKED"]]);
    // Its entries are kept as they were.
    expect(notebook.entries.filter((one) => ["N6", "N7"].includes(one.ref))).toEqual(ofTheFirstPart.entries.filter((one) => ["N6", "N7"].includes(one.ref)));
  });

  it("holds the very texts its structure reads back as, also with a space at the edge of what the notebook holds", async () => {
    const edged: Notebook = { ...BOOK, entries: BOOK.entries.map((one) => (one.ref === "N5" ? { ...one, text: `${one.text} ` } : one)) };
    const tree = treeOf({ basis: basisOf({ notebook: edged }) });
    await tree.run();
    expect(tree.sealed[0]!.segments).toEqual(endGamePlainTexts(EndGameSchema.parse(JSON.parse(JSON.stringify(tree.parts[0]!.endGame)))));
  });

  it("says so when its writer did not get every argument; a version whose writer got them all does not, whatever the answer before said", async () => {
    const crowded = PATHS.map((path) => ({ ...path, points: Array.from({ length: 14 }, (_, at) => ({ ...path.points[0]!, id: `${path.ref}-${String(at)}`, text: `Point ${String(at)} of ${path.ref}. ${"words ".repeat(1_500)}` })) }));
    const short = treeOf({ paths: crowded });
    await short.run();
    expect(short.logged.find((held) => held.includes('"END_GAME_MATERIAL"'))).toContain("POINTS_SIX");
    expect(short.parts[0]!.endGame.shortened).toBe(true);
    const whole = treeOf({ basis: basisOf({ endGame: { ...BEFORE, shortened: true } }) });
    await whole.run();
    expect(whole.parts[0]!.endGame).not.toHaveProperty("shortened");
  });

  it("an amount an earlier answer argued stays argued; one it had as not argued does not", async () => {
    const amountsOf = async (text: string, basis = basisOf()) => {
      const tree = treeOf({ script: says((key) => (key.includes("CHECK") ? undefined : lineSaying(text))), basis });
      await tree.run();
      return tree.parts[0]!.endGame.parts[0]!.lines[0]!.unargued_amount;
    };
    expect(await amountsOf("The last boat leaves at 23")).toBe(false);
    expect(await amountsOf("Sell 77 tickets")).toBe(true);
    expect(await amountsOf("Keep 88 guards")).toBe(true);
    // Argued only in the owner's own version, not in the one in force.
    const other = { ...BEFORE, parts: [{ heading: null, lines: [line("Boats: 4 an hour")] }] };
    expect(await amountsOf("The last boat leaves at 23", basisOf({ endGame: other, version: FIRST_VERSION }))).toBe(false);
    expect(await amountsOf("The last boat leaves at 23", basisOf({ endGame: other, ownersEndGame: other }))).toBe(true);
  });

  it("both amounts of an item a path left disputed count as argued on a line that shows it open", async () => {
    const notebook = { ...BOOK, entries: BOOK.entries.map((one) => (one.ref === "N3" ? { ...one, status: "OPEN" as const, other: "9 an hour" } : one)) };
    const open = { text: "Buses: 6 an hour", state: "still_open", other: "9 an hour", why: "Nobody settled it.", rests_on: ["N3"] };
    const tree = treeOf({ basis: basisOf({ notebook }), script: says((key) => (!key.includes("CHECK") ? written({ parts: [{ heading: null, lines: [open] }] }) : undefined)) });
    await tree.run();
    expect(tree.parts[0]!.endGame.parts[0]!.lines[0]).toMatchObject({ state: "STILL_OPEN", other: "9 an hour", unargued_amount: false });
  });

  it("a finding that still stands is said in the answer, and the version carries a reservation", async () => {
    const tree = treeOf({ script: says((key) => (key.includes("CHECK") ? { gaps: [GAP] } : undefined)) });
    await tree.run();
    expect(tree.recorded).toMatchObject([{ outcome: "READY_WITH_RESERVATION", rounds: 2 }]);
    expect(JSON.stringify(tree.parts[0]!.endGame)).toContain(GAP.gap);
    expect(JSON.stringify(tree.parts[0]!.endGame)).not.toContain(GAP.change);
    expect(tree.sealed[0]!.segments).toEqual(endGamePlainTexts(tree.parts[0]!.endGame));
  });

  const OPEN = { text: "Whether five boats fit the quay in winter.", would_settle: "A measure of the quay." };
  const opening = (over: Says = () => undefined): Says => says((key, ref) => over(key, ref) ?? (key.includes("CHECK") ? undefined
    : { ...(/:[24]$/u.test(key) ? REPAIRED : written()), still_open: OPEN }));

  it("keeps what the dig left open as an open entry of its path in the notebook, for the next dig to read", async () => {
    const tree = treeOf({ script: opening() });
    await tree.run();
    const [stored] = tree.parts;
    expect(tree.sealed[0]).toMatchObject({ dig_result: { still_open: OPEN } });
    expect(stored!.notebook.entries.at(-1)).toMatchObject({ ref: "N8", kind: "GAP", status: "OPEN", text: OPEN.text, path_id: "b1", path: "The timetable" });
    expect(stored!.notebook.written).toMatchObject({ artifact_ref: `raw:${WRITE}` });
    expect(NotebookSchema.parse(stored!.notebook)).toEqual(stored!.notebook);
    expect(tree.sealed[0]!.segments).toEqual(endGamePlainTexts(stored!.endGame));
    // The next dig's writer reads it.
    const next = treeOf({ basis: basisOf({ endGame: stored!.endGame, notebook: stored!.notebook, version: FIRST_VERSION }) });
    await next.run();
    expect(fieldsOf(next.callOf(WRITE)).get("notebook")).toContain(OPEN.text);
    // Said twice in the same words, it is one entry.
    const again = { ...written(), parts: [{ heading: null, lines: [{ text: "Boats: 5 an hour", state: "settled", other: null, why: null, rests_on: ["N9"] }] }],
      entries: ["N1", "N3", "N4", "N5", "N8", "N9", "N10"].map((name) => ({ entry: name, used: true, why: null })), still_open: OPEN };
    const same = treeOf({ script: opening((key) => (key === WRITE ? again : undefined)), basis: basisOf({ notebook: stored!.notebook }) });
    await same.run();
    expect(same.parts[0]!.notebook.entries.filter((one) => one.text === OPEN.text)).toHaveLength(1);
  });

  it("and not when a reading objected to it", async () => {
    const onTheDig = { ...GAP, line: null, entry: null, gap: "The dig left nothing open." };
    const tree = treeOf({ script: opening((key) => (key.includes("CHECK") ? { gaps: [onTheDig] } : undefined)) });
    await tree.run();
    expect(tree.parts[0]!.notebook.entries.some((one) => one.text === OPEN.text)).toBe(false);
    expect(tree.sealed[0]!.dig_result).not.toHaveProperty("still_open");
  });

  it("a finding on a line the repair took away is still on the answer, not on what the dig changed", async () => {
    const onALine = { ...GAP, entry: null, line: "L1" };
    const gone = { ...REPAIRED, parts: [{ heading: null, lines: [{ text: "Buses: 6 an hour", state: "settled", other: null, why: null, rests_on: ["N3"] }] }] };
    const tree = treeOf({ script: says((key) => { if (key === CHECK_AGAIN) throw new Error("down"); return key === CHECK ? { gaps: [onALine] } : key === REPAIR ? { ...gone, still_open: OPEN, settled: "Five boats." } : undefined; }) });
    await tree.run();
    expect(tree.recorded).toMatchObject([{ outcome: "READY_WITH_RESERVATION" }]);
    expect(tree.sealed[0]).toMatchObject({ moved: "The dig raised the boats to five.", dig_result: { settled: "Five boats.", still_open: OPEN } });
  });

  it("what the dig changed is kept only while no reading objects to it", async () => {
    const onTheDig = { ...GAP, line: null, entry: null, gap: "The dig settled more than that." };
    const tree = treeOf({ script: says((key) => (key.includes("CHECK") ? { gaps: [onTheDig] } : undefined)) });
    await tree.run();
    expect(tree.sealed[0]).not.toHaveProperty("moved");
  });
});

/* ----------------------------------------------------------------- a second copy */

describe("a second copy of a dig", () => {
  it("buys only what is missing, wherever the first one stopped, and stores the same version", async () => {
    const whole = treeOf({ script: checking([GAP]) });
    await whole.run();
    expect(whole.keys()).toHaveLength(4);
    for (let answered = 0; answered <= 4; answered += 1) {
      const again = treeOf({ script: checking([GAP]), book: bookOf(whole.sent.slice(0, answered)) });
      expect(await again.run()).toBe("ANSWER_UPDATED");
      expect(again.keys()).toEqual(whole.keys().slice(answered));
      expect([again.sealed, again.parts]).toEqual([whole.sealed, whole.parts]);
    }
  });

  const down = () => { throw new ProviderCallFailedError(new Error("down"), 1, "FAILED", "ledger:failed"); };
  const without = (...refs: readonly string[]): Says => says((key, ref) => (refs.includes(ref) ? down() : key === CHECK || key === `${CHECK}:BACKUP` ? { gaps: [GAP] } : undefined));
  const BACKUP = [`${CHECK}:BACKUP`, `${CHECK_AGAIN}:BACKUP`] as const;
  const MOVED = basisOf({ notebook: { ...BOOK, entries: BOOK.entries.map((one) => (one.ref === "N5" ? { ...one, text: "Another dig came in between." } : one)) } });

  it("reads a backup checker's reading back, whichever of the two it is, though the planned checker is there again", async () => {
    const whole = treeOf({ script: without("ref-glm") });
    await whole.run();
    expect(whole.keys()).toEqual([WRITE, BACKUP[0], REPAIR, BACKUP[1]]);
    for (let answered = 2; answered <= 4; answered += 1) {
      const again = treeOf({ script: without(), book: bookOf(whole.sent.slice(0, answered)) });
      expect(await again.run()).toBe("ANSWER_UPDATED");
      // The check that is left is asked of the AI that made the first one.
      expect(again.keys()).toEqual(whole.keys().slice(answered));
      expect(again.parts).toEqual(whole.parts);
    }
  });

  it("the base moved between two tries: no call made on the older material is handed back, the backups may stand in, and nothing on the newer is bought twice", async () => {
    const older = treeOf({ script: without("ref-glm") });
    await older.run();
    const planned = treeOf({ script: without(), basis: MOVED, book: bookOf(older.sent) });
    expect(await planned.run()).toBe("ANSWER_UPDATED");
    expect(planned.keys()).toEqual([WRITE, CHECK, REPAIR, CHECK_AGAIN]);
    const byGlm = treeOf({ script: without() });
    await byGlm.run();
    const backup = treeOf({ script: without("ref-glm"), basis: MOVED, book: bookOf(byGlm.sent) });
    expect(await backup.run()).toBe("ANSWER_UPDATED");
    expect(backup.keys()).toEqual([WRITE, BACKUP[0], REPAIR, BACKUP[1]]);
    const third = treeOf({ script: without(), basis: MOVED, book: bookOf([...byGlm.sent, ...backup.sent]) });
    await third.run();
    expect([third.keys(), third.parts]).toEqual([[], backup.parts]);
  });

  /**
   * A dig whose earlier copy, of a release with another seal, got the first `answered` of its calls answered: the writing under `writeId`, and
   * its repair in the same version. In stage 1's words a call's bytes are not today's. What this copy then ends in, and what it buys.
   */
  const resumedUpdateWithItsWritingOnRecord = async (writeId: string, answered = 1) => {
    const version = writeId.slice(writeId.lastIndexOf("."));
    const whole = treeOf({ script: checking([GAP]) });
    await whole.run();
    // As the record is read back, each call says which notebook it held (Task 23b): the same one, so the older writing stands.
    const heldNotebook = (key: string): string | null => notebookHashOf(whole.callOf(key).packet.messages);
    const book = bookOf(whole.sent.slice(0, answered), (attempt) => ({ ...attempt, contractHash: "the seal of the release before", notebookHash: heldNotebook(attempt.callSiteKey),
      ...(/:ANSWER:/u.test(attempt.callSiteKey) && version !== ".v2"
        ? { promptFingerprint: `other bytes: ${attempt.callSiteKey}`, contractId: attempt.contractId!.replace(/\.v2$/u, version) } : {}) }));
    expect(book.answeredBy((key, contractId) => key === WRITE && contractId === writeId)).toEqual(["ref-haiku"]);
    const again = treeOf({ script: checking([GAP]), book });
    await again.run();
    return { kind: again.parts.length === 1 ? "WRITTEN" : "NOT WRITTEN", newWritingCalls: again.keys().filter((key) => key === WRITE).length,
      bought: again.keys(), missing: whole.keys().slice(answered), stored: [again.sealed, again.parts], wholeStored: [whole.sealed, whole.parts] };
  };

  it.each(["v1", "v2"] as const)("carries on with a writing on record under the writer's %s words, wherever the first copy stopped: no call answered is bought again", async (version) => {
    for (let answered = 1; answered <= 4; answered += 1) {
      const resumed = await resumedUpdateWithItsWritingOnRecord(`end-game.write.after-dig.${version}`, answered);
      expect(resumed).toMatchObject({ kind: "WRITTEN", newWritingCalls: 0 });
      expect(resumed.bought).toEqual(resumed.missing);
      expect(resumed.stored).toEqual(resumed.wholeStored);
    }
  });

  // Stage 2, Task 34: shown from here on.
  it("what the writer says an open point would change stands beside that point in the version, and nothing else of the version is other than without it", async () => {
    // The writer says nothing of N5's place, so code lists it as open.
    const unplaced = { entries: written().entries.filter((one) => one.entry !== "N5") };
    const saying = { ...unplaced, would_change: [{ entry: "N5", text: "The winter would need fewer boats." }] };
    const treeWith = (over: Record<string, unknown>) => treeOf({ script: says((key) => (key === CHECK ? { gaps: [GAP] } : key === WRITE ? written(over) : key === REPAIR ? { ...REPAIRED, ...over } : undefined)) });
    const [plain, told] = [treeWith(unplaced), treeWith(saying)];
    for (const tree of [plain, told]) expect([await tree.run(), tree.keys()]).toEqual(["ANSWER_UPDATED", [WRITE, CHECK, REPAIR, CHECK_AGAIN]]);
    const openIn = (tree: typeof plain) => tree.parts[0]!.endGame.open.find((one) => one.text === "Nobody argued the winter months.");
    expect(openIn(told)).toEqual({ text: "Nobody argued the winter months.", mark: "STILL_OPEN", would_change: "The winter would need fewer boats.", dig: { ref: "N5", path_id: null } });
    expect(openIn(plain)).toEqual({ ...openIn(told), would_change: null });
    const without = (tree: typeof plain) => tree.parts.map((part) => ({ ...part, endGame: { ...part.endGame, open: part.endGame.open.map((one) => ({ ...one, would_change: null })) } }));
    expect(without(told)).toEqual(without(plain));
    const counted = (tree: typeof plain) => tree.logged.filter((entry) => entry.includes("WOULD_CHANGE"));
    expect([counted(told), counted(plain)]).toEqual([[], [expect.stringContaining("WOULD_CHANGE_FORGOTTEN")]]);
  });

  it("finishes an ordinary update an earlier copy got written, and buys no second writing", async () => {
    const reply = { segments: [{ text: "Five boats an hour carry the crowd.", rests_on: ["A1"] }], moved: "It moved.", ...NOTHING_OPEN };
    const ordinary = says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : reply));
    const first = treeOf({ script: ordinary, basis: null });
    await first.run();
    const again = treeOf({ script: ordinary, book: bookOf(first.sent.slice(0, 1)) });
    expect(await again.run()).toBe("ANSWER_UPDATED");
    expect(again.keys().filter((key) => key === WRITE)).toEqual([]);
    expect([again.parts, again.recorded.map((record) => record.outcome)]).toEqual([[], ["READY"]]);
  });

  /** Of another release, which asked in other words beside another notebook: beside the same one its writing stands. */
  const ofAnotherRelease = (attempt: RecordedAttempt): RecordedAttempt => ({ ...attempt, contractHash: "contract:another-release",
    promptFingerprint: `other words: ${attempt.callSiteKey}`, notebookHash: "f".repeat(64) });

  // Repairs of stage 1, Task 16: the dig stopped, and another release goes on with it.
  it("a dig's version begun under another seal is written and checked anew, whole", async () => {
    const whole = treeOf({ script: checking([GAP]) });
    await whole.run();
    for (let answered = 1; answered <= 4; answered += 1) {
      const again = treeOf({ script: checking([GAP]), book: bookOf(whole.sent.slice(0, answered), ofAnotherRelease) });
      expect(await again.run()).toBe("ANSWER_UPDATED");
      expect(again.keys()).toEqual([WRITE, CHECK, REPAIR, CHECK_AGAIN]);
      expect(again.parts).toEqual(whole.parts);
    }
  });

  it("a writing on record under an end game's instruction this release does not know is never an ordinary update: the version is written anew as an end game, with its parts", async () => {
    const first = treeOf();
    await first.run();
    const again = treeOf({ book: bookOf(first.sent.slice(0, 1), (attempt) => ({ ...ofAnotherRelease(attempt), contractId: "end-game.write.after-dig.v9" })) });
    expect(await again.run()).toBe("ANSWER_UPDATED");
    expect(again.keys()).toEqual([WRITE, CHECK]);
    expect(again.parts).toEqual(first.parts);
    expect(again.parts).toHaveLength(1);
    expect(again.logged.filter((entry) => entry.includes(END_GAME_AFTER_DIG_ORDINARY))).toEqual([]);
  });

  it("a version already stored is not written again", async () => {
    const tree = treeOf();
    await tree.run();
    await tree.run();
    expect([tree.keys(), tree.recorded.length]).toEqual([[WRITE, CHECK], 1]);
  });

  /** `sent` as an older release left it: charged, under its own seal, beside its own notebook or `notebookHash`. */
  const olderUpdate = (sent: readonly Sent[], notebookHash?: string) => {
    const attempts = attemptsOf(sent).map((attempt, at): RecordedAttempt => ({ ...attempt, contractHash: "0".repeat(64), attemptId: `old:${sent[at]!.request.callSiteKey}`, charged: true,
      promptFingerprint: `older:${String(at)}`, notebookHash: notebookHash ?? notebookHashOf(sent[at]!.request.packet.messages) }));
    return createReplayBook({ earlierNodes: [], calls: recordedCalls(attempts), credits: callCreditsOf(attempts) });
  };

  it("under another release: its older writing stands beside the same notebook alone; beside another, the update is written and checked anew", async () => {
    const older = treeOf({ script: checking([GAP]) });
    await older.run();
    const same = treeOf({ script: checking([GAP]), book: olderUpdate(older.sent) });
    expect(await same.run()).toBe("ANSWER_UPDATED");
    expect([same.keys(), same.parts]).toEqual([[], older.parts]);
    const another = treeOf({ book: olderUpdate(older.sent, "f".repeat(64)) });
    expect(await another.run()).toBe("ANSWER_UPDATED");
    expect(another.keys()).toEqual([WRITE, CHECK]);
  });

  it("who pays then: the person the new writing and check, the site every older call, also when another AI writes and nothing needs a repair", async () => {
    const older = treeOf({ script: checking([GAP]) });
    await older.run();
    for (const [away, keys] of [[[], [WRITE, CHECK]], [["ref-haiku"], ["ANSWER_UPDATE:ANSWER:3", CHECK]]] as const) {
      const waived: string[] = [];
      const again = treeOf({ script: says((_key, ref) => ((away as readonly string[]).includes(ref) ? down() : undefined)), book: olderUpdate(older.sent, "f".repeat(64)),
        over: { waiveCalls: async (_runId, ids) => { waived.push(...ids); } } });
      expect(await again.run()).toBe("ANSWER_UPDATED");
      expect(again.keys()).toEqual(keys);
      expect(waived.sort()).toEqual([WRITE, CHECK, REPAIR, CHECK_AGAIN].map((key) => `old:${key}`).sort());
    }
    const waived: string[] = [];
    await treeOf({ script: checking([GAP]), book: olderUpdate(older.sent), over: { waiveCalls: async (_runId, ids) => { waived.push(...ids); } } }).run();
    expect(waived).toEqual([]);
  });
});

/* ----------------------------------------------------------------- when it cannot be written */

describe("when a dig cannot write the version", () => {
  const nobody = says(() => { throw new Error("down"); });

  it("nobody could write: nothing is stored while it can still succeed, and for good the version before stays", async () => {
    const waiting = treeOf({ script: nobody });
    expect(await waiting.run()).toBe("LEFT");
    expect([waiting.recorded, waiting.parts]).toEqual([[], []]);
    const ended = treeOf({ script: nobody, settings: { giveUpMs: 0 } });
    expect(await ended.run()).toBe("ANSWER_UPDATED");
    expect(ended.recorded).toMatchObject([{ outcome: "FAILED", content: null }]);
    expect(ended.recorded[0]).not.toHaveProperty("endGameParts");
  });

  it("nobody could check: it waits, its writing kept, and a later try only has it checked", async () => {
    const first = treeOf({ script: says((key) => { if (key.includes("CHECK")) throw new Error("down"); return undefined; }) });
    expect(await first.run()).toBe("LEFT");
    expect(first.recorded).toEqual([]);
    const later = treeOf({ book: bookOf(first.sent.filter((call) => call.request.callSiteKey === WRITE)) });
    expect(await later.run()).toBe("ANSWER_UPDATED");
    expect([later.keys(), later.recorded.map((record) => record.outcome)]).toEqual([[CHECK], ["READY"]]);
  });

  it("with no reader for its first check it buys no repair, though code found something; and for good it says what was written", async () => {
    // Code finds an amount no entry holds.
    const script = says((key) => { if (key.includes("CHECK")) throw new Error("down"); return key === WRITE ? lineSaying("Boats: 999 an hour") : undefined; });
    const waiting = treeOf({ script });
    expect([await waiting.run(), waiting.keys(), waiting.recorded]).toEqual(["LEFT", [WRITE], []]);
    const ended = treeOf({ script, settings: { giveUpMs: 0 } });
    expect([await ended.run(), ended.keys()]).toEqual(["ANSWER_UPDATED", [WRITE]]);
    expect(ended.recorded).toMatchObject([{ outcome: "FAILED", failureCode: "MAIN_ANSWER_CHECK_UNAVAILABLE", rounds: 1, artifactRefs: [`raw:${WRITE}`], content: null }]);
  });

  it("with no writer to be had it ends as the ordinary update does, no round and no reply to name", async () => {
    const ends = async (basis: EndGameBasis | null) => {
      const tree = treeOf({ script: nobody, basis, settings: { giveUpMs: 0 } });
      await tree.run();
      const { outcome, failureCode, rounds, artifactRefs } = tree.recorded[0]!;
      return { outcome, failureCode, rounds, artifactRefs };
    };
    expect(await ends(basisOf())).toMatchObject({ outcome: "FAILED", rounds: 0, artifactRefs: [] });
    expect(await ends(basisOf())).toEqual(await ends(null));
  });

  it("a debate whose notebooks do not read: the dig waits, and for good the version before stays", async () => {
    const over = { answerInputOf: async () => { throw new TypedDomainError("END_GAME_NOTEBOOK_UNREAD", "test"); } };
    const waiting = treeOf({ over });
    expect([await waiting.run(), waiting.sent, waiting.recorded]).toEqual(["LEFT", [], []]);
    expect(waiting.logged.some((held) => held.includes("END_GAME_NOTEBOOK_UNREAD"))).toBe(true);
    const ended = treeOf({ over, settings: { giveUpMs: 0 } });
    expect([await ended.run(), ended.sent, ended.parts]).toEqual(["ANSWER_UPDATED", [], []]);
    expect(ended.recorded).toMatchObject([{ outcome: "FAILED", content: null }]);
  });

  it.each(["MAIN_ANSWER_COPY_OUTDATED", "MAIN_ANSWER_PAGE_REVIEWED"])("a dig whose own material may not be written from (%s): it ends at once under that code, nothing asked, no later try", async (code) => {
    const tree = treeOf({ over: { answerInputOf: async () => { throw new TypedDomainError(code, "test"); } } });
    expect([await tree.run(), tree.sent, tree.parts]).toEqual(["ANSWER_UPDATED", [], []]);
    expect(tree.recorded).toMatchObject([{ outcome: "FAILED", failureCode: code, rounds: 0, content: null }]);
  });

  it("material too large for an end game: the ordinary update, with no part beside it", async () => {
    const wide: Notebook = { ...BOOK, entries: [...BOOK.entries, ...Array.from({ length: 40 }, (_, at) => entry(`N${String(at + 10)}`, "GAP", "OPEN", `Gap ${String(at)} ${"words ".repeat(2_000)}`))] };
    const reply = { segments: [{ text: "Five boats an hour carry the crowd.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN };
    const tree = treeOf({ basis: basisOf({ notebook: wide }), script: says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : reply)) });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect(contractIdOf(JSON.stringify(tree.callOf(WRITE).packet.messages))).toMatch(/^answer-update\./u);
    expect([tree.keys(), tree.parts, tree.recorded.map((record) => record.outcome)]).toEqual([[WRITE, CHECK], [], ["READY"]]);
    expect(tree.logged.some((held) => held.includes("END_GAME_AFTER_DIG_ORDINARY"))).toBe(true);
    expect(tree.logged.some((held) => held.includes("words words"))).toBe(false);
  });

  it.each(["END_GAME_PART_TOO_LARGE", "END_GAME_PARTS_NOT_KEPT"])("parts that cannot be kept (%s): the version ends as failed, once, and the answer before stays", async (code) => {
    const tree = treeOf({ keeps: (record) => { if (record.outcome !== "FAILED") throw new TypedDomainError(code, "test"); } });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect(tree.recorded).toMatchObject([{ outcome: "FAILED", failureCode: "MAIN_ANSWER_NOT_KEPT", content: null }]);
    expect(tree.recorded[0]).not.toHaveProperty("endGameParts");
  });

  it("an earlier answer that does not read leaves the dig waiting, never stuck", async () => {
    const input = { basis: basisOf({ endGame: null, ownersEndGame: null }) };
    expect(await treeOf(input).run()).toBe("LEFT");
    const ended = treeOf({ ...input, settings: { giveUpMs: 0 } });
    expect(await ended.run()).toBe("ANSWER_UPDATED");
    expect([ended.sent, ended.recorded.map((record) => record.outcome)]).toEqual([[], ["FAILED"]]);
  });
});

describe("a dig that keeps no parts", () => {
  it("a debate without an end game, and a lane that cannot keep parts yet: the ordinary update", async () => {
    const reply = { segments: [{ text: "Five boats an hour carry the crowd.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN };
    const script = says((key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : reply));
    const none = treeOf({ basis: null, script });
    const elsewhere = treeOf({ script });
    const { sealEndGameParts: _none, ...ports } = elsewhere.settings.ports;
    await none.run();
    await advanceTree({ ...elsewhere.settings, ports }, DIG);
    for (const tree of [none, elsewhere]) {
      expect(contractIdOf(JSON.stringify(tree.callOf(WRITE).packet.messages))).toMatch(/^answer-update\./u);
      expect(tree.parts).toEqual([]);
      expect(tree.recorded[0]).not.toHaveProperty("endGameParts");
    }
  });
});

/* ----------------------------------------------------------------- the team takes words off the page meanwhile (review-look.test.ts: a path's rewrite) */

describe("the team takes words off the page while the answer is being written", () => {
  const PAGE_REVIEWED = "MAIN_ANSWER_PAGE_REVIEWED";
  const ordinaryReply = { segments: [{ text: "Five boats an hour carry the crowd.", rests_on: ["A1"] }], moved: "", ...NOTHING_OPEN };
  const ordinary: Says = (key) => (key.includes("CHECK") ? { satisfied: true, problem: null, part: null } : ordinaryReply);
  const objecting: Says = (key) => (key.includes("CHECK") ? { satisfied: false, problem: "It says too much.", part: "segments" } : ordinaryReply);
  /** `during`: the call whose reply comes as the team acts; from then on the look answers `answers`. */
  function reviewedDuring(during: string | null, script: Says, over: Parameters<typeof treeOf>[0] = {}, answers: NonNullable<TreeUpdatePorts["reviewSeen"]> = async () => ({ kind: "ENDS", failureCode: PAGE_REVIEWED })) {
    let [taken, looks] = [false, 0];
    const tree = treeOf({ ...over, script: (key, ref) => {
      taken ||= key === during;
      return script(key, ref);
    }, over: { ...over.over, reviewSeen: async (step) => { looks += 1; return taken ? await answers(step) : null; } } });
    return { tree, looks: () => looks };
  }

  it.each<readonly [string, string, Says, EndGameBasis | null, readonly string[]]>([
    ["an end game, while it is written: not checked", WRITE, says(), basisOf(), [WRITE]],
    ["an end game, while it is checked and a gap is found: no repair, no second check", CHECK, checking([GAP]), basisOf(), [WRITE, CHECK]],
    ["an end game, while it is repaired: not checked again", REPAIR, checking([GAP]), basisOf(), [WRITE, CHECK, REPAIR]],
    ["an end game whose writer gives nothing: no other writer is asked", WRITE, says((key) => { if (key === WRITE) throw new ProviderCallFailedError(new Error("nothing usable"), 1, "FAILED", "ledger:failed"); return undefined; }), basisOf(), []],
    ["an ordinary answer, while it is written: not checked", WRITE, ordinary, null, [WRITE]],
    ["an ordinary answer, while it is checked and objected to: not written again, and the one objected to is not kept", CHECK, objecting, null, [WRITE, CHECK]]
  ])("%s", async (_what, during, script, basis, calls) => {
    const { tree } = reviewedDuring(during, script, { basis });
    expect(await tree.run()).toBe("ANSWER_UPDATED");
    expect(tree.keys()).toEqual(calls);
    expect(tree.recorded.map((record) => [record.outcome, record.failureCode, record.content])).toEqual([["FAILED", PAGE_REVIEWED, null]]);
    expect(tree.recorded[0]).not.toHaveProperty("endGameParts");
    expect([tree.sealed, tree.parts]).toEqual([[], []]);
  }, 20_000);

  it("nothing taken: the same calls, the same version", async () => {
    for (const [script, basis] of [[checking([GAP]), basisOf()], [ordinary, null]] as const) {
      const [plain, { tree, looks }] = [treeOf({ script, basis }), reviewedDuring(null, script, { basis })];
      expect([await plain.run(), await tree.run()]).toEqual(["ANSWER_UPDATED", "ANSWER_UPDATED"]);
      expect(tree.keys()).toEqual(plain.keys());
      expect([tree.sealed, tree.parts, tree.recorded.map((record) => record.outcome)]).toEqual([plain.sealed, plain.parts, plain.recorded.map((record) => record.outcome)]);
      expect(looks()).toBe(tree.sent.length);
    }
  }, 20_000);

  it("a lane that waits or closes its round by itself is told by its own error, and no version is stored", async () => {
    const error = new TypedDomainError("HELD_COPY_MATERIAL_REVIEWED", "reviewed");
    const { tree } = reviewedDuring(WRITE, ordinary, { basis: null, over: { digOf: async () => ({ parentRunId: ROOT, positionRef: "b2", level: 1, free: false, question: treeInput().question, picks: [] }) as never } }, async () => ({ kind: "LEAVES", error }));
    await expect(climbFrom(tree.settings, { digRunId: DIG, debateRunId: ROOT, positionRef: "b2", cause: { kind: "PATH_REWRITE", id: UPDATE_ID }, step: 1 })).rejects.toBe(error);
    expect([tree.keys(), tree.recorded, tree.sealed, tree.parts]).toEqual([[WRITE], [], [], []]);
  }, 20_000);

  it("the look itself fails: the answer is not checked on the old text and waits; a later try buys the check alone", async () => {
    const { tree, looks } = reviewedDuring(WRITE, says(), {}, async () => { throw Object.assign(new Error("connection lost"), { code: "08006" }); });
    expect(await tree.run()).toBe("LEFT");
    expect([tree.keys(), tree.recorded, tree.sealed, looks()]).toEqual([[WRITE], [], [], 2]);
    const later = treeOf({ book: bookOf(tree.sent) });
    expect(await later.run()).toBe("ANSWER_UPDATED");
    expect([later.keys(), later.recorded.map((record) => record.outcome)]).toEqual([[CHECK], ["READY"]]);
  }, 20_000);
});

/* The review of the whole, 25 Dec 2026 (A-I1): one question that three paths have, 4, 5 and 4 euros, is two entries of the notebook. */
describe("a disagreement of three paths, dug once", () => {
  const fare = (ref: string, no: number, text: string) => entry(ref, "SETTLED", "SETTLED", text, { path_id: `b${String(no)}`, path: `Path ${String(no)}`, node_ids: [`f-${String(no)}`] });
  const between = (ref: string, about: [string, string], text: string) => entry(ref, "CONFLICT", "NOT_ARGUED", text, { leftover: "CONFLICT", about });
  const [ONE, OTHER] = ["Path 3 — Fare: 4 euros / Path 4 — Fare: 5 euros", "Path 4 — Fare: 5 euros / Path 5 — Fare: 4 euros"] as const;
  const three: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries, fare("N6", 3, "Fare: 4 euros"), fare("N7", 4, "Fare: 5 euros"), fare("N8", 5, "Fare: 4 euros"),
    between("N9", ["N6", "N7"], ONE), between("N10", ["N7", "N8"], OTHER)] });
  const ON_OTHER = "Every boat costs the same";
  /** The writer names neither entry, as one may of what is not argued; `onOther`: a line of it rests on the half that was not dug. */
  const dug = async (settled: string | null, onOther = false) => {
    const tree = treeOf({ over: { ownAnswer: true }, basis: basisOf({ notebook: three }), script: says((key) => (key.includes("ANSWER_CHECK") ? undefined : written({ entries: ["N1", ...[3, 4, 5, 6, 7, 8, 11, 12].map((no) => `N${String(no)}`)].map((ref) => ({ entry: ref, used: true, why: null })),
      parts: [{ heading: null, lines: [["Boats: 5 an hour", "N11"], ["Buses: 6 an hour", "N3"], ["Fare: 4 euros", "N6"], ["Fare: 5 euros", "N7"], ["Fare: 4 euros", "N8"],
        ...(onOther ? [[ON_OTHER, "N10"], ["Buses: every ten minutes", "N3"]] : [])].map(([text, ref]) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] })) }] }))) });
    const { answerInputOf } = tree.settings.ports;
    await advanceTree({ ...tree.settings, ports: { ...tree.settings.ports, answerInputOf: async (...asked) => ({ ...(await answerInputOf(...asked))!, point: { refs: ["N9"], settled } }) } }, DIG);
    const { endGame, notebook } = tree.parts[0]!;
    return { listed: endGame.open.map((item) => item.text).filter((text) => text.includes("Fare")), status: notebook.entries.filter((one) => one.kind === "CONFLICT").map((one) => one.status),
      ...(onOther ? { marked: endGame.parts[0]!.lines.filter((one) => one.changed === true).map((one) => one.text) } : {}) };
  };

  it("leaves the list whole, neither half as not checked nor as left out; settled by nothing, both stay", async () => {
    expect(await dug("Four euros fills the boats.")).toEqual({ listed: [], status: ["ARGUED", "ARGUED"] });
    expect(await dug(null)).toEqual({ listed: [ONE, OTHER], status: ["NOT_ARGUED", "NOT_ARGUED"] });
  });

  // The join of 25 Dec 2026, case 1: the list, the notebook and the marks say the same of both halves.
  it("marks a new line that rests on the half that was not dug, since the dig settled that one too; settled by nothing, it marks none; a line resting on neither is never marked", async () => {
    expect(await dug("Four euros fills the boats.", true)).toEqual({ listed: [], status: ["ARGUED", "ARGUED"], marked: ["Boats: 5 an hour", ON_OTHER] });
    expect(await dug(null, true)).toEqual({ listed: [ONE, OTHER], status: ["NOT_ARGUED", "NOT_ARGUED"], marked: [] });
  });

  // Case 6: a page's notebook, and a private copy's, holds each half as a plain open point, with nothing that says what it is about.
  it("on a public page or a private copy the half that was dug alone is closed: the other stays open, on the list and to be dug, and no line is marked; the author's own notebook then closes both", async () => {
    const pageBook: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries, entry("N6", "GAP", "NOT_ARGUED", ONE), entry("N7", "GAP", "NOT_ARGUED", OTHER)] });
    const openOn = (ref: string, text: string): EndGame["open"][number] => ({ text, mark: "NOT_CHECKED", would_change: null, dig: { ref, path_id: null } });
    const endGame: EndGame = { ...BEFORE, open: [openOn("N6", ONE), openOn("N7", OTHER)] };
    const on = async (settled: string | null) => {
      const basis = basisOf({ endGame, notebook: pageBook });
      const point = publicPointDugOf({ card: { place: `op:${"a".repeat(32)}`, text: ONE } }, basis, { rootPath: null, onRoot: true, picks: [] }, settled)!;
      expect([point, settlesOpenPoint(point)]).toEqual([{ refs: ["N6"], settled, open: true }, settled !== null]);
      const tree = treeOf({ basis, script: says((key) => (key.includes("ANSWER_CHECK") ? undefined : written({ entries: ["N1", "N3", "N4", "N5", "N8", "N9"].map((ref) => ({ entry: ref, used: true, why: null })),
        parts: [{ heading: null, lines: [["Boats: 5 an hour", "N8"], ["Buses: 6 an hour", "N3"], ["Every boat costs four euros", "N6"]].map(([text, ref]) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] })) }] }))) });
      const { answerInputOf } = tree.settings.ports;
      await advanceTree({ ...tree.settings, ports: { ...tree.settings.ports, answerInputOf: async (...asked) => ({ ...(await answerInputOf(...asked))!, point }) } }, DIG);
      const after = tree.parts[0]!;
      expect(after.endGame.parts[0]!.lines.filter((one) => "changed" in one)).toEqual([]);
      return { after: after.notebook, listed: after.endGame.open.filter((item) => item.text.includes("Fare")).map((item) => [item.text, item.mark, item.dig?.ref]),
        status: ["N6", "N7"].map((ref) => after.notebook.entries.find((one) => one.ref === ref)!.status) };
    };
    const closed = await on("Four euros fills the boats.");
    expect(closed).toMatchObject({ listed: [[OTHER, "NOT_CHECKED", "N7"]], status: ["ARGUED", "NOT_ARGUED"] });
    // The author's own answer, written after their next dig, knows what the two are about.
    const authors = notebookWithPublicDig(three, closed.after, "b9");
    expect(authors.entries.filter((one) => one.kind === "CONFLICT").map((one) => one.status)).toEqual(["ARGUED", "ARGUED"]);
    // With nothing settled neither closes, not even the one a line rests on.
    expect(await on(null)).toMatchObject({ listed: [[ONE, "NOT_CHECKED", "N6"], [OTHER, "NOT_CHECKED", "N7"]], status: ["NOT_ARGUED", "NOT_ARGUED"] });
  });
});

/* The review of the whole, 25 Dec 2026 (A-I2): a fix the person dug from the path's map, which the path has taken since. */
describe("an objection of the path that a dig was started on", () => {
  const FIX = "Run 5 an hour, not fewer.";
  const book: Notebook = NotebookSchema.parse({ ...BOOK, entries: [...BOOK.entries,
    entry("N6", "ATTACK", "NOT_ARGUED", FIX, { path_id: "b1", path: "The timetable", attack: "UNANSWERED", leftover: "UNTAKEN_FIX", node_ids: ["a-1"] })] });
  const paths: readonly DossierPath[] = PATHS.map(({ added: _added, ...path }) => path);
  const SETTLED = "Five boats carry the morning.";
  /** `settled`: what the dig's own rewrite says it settled, as its check left it; `named`: whether the answer's writer accounts for the objection; `onIt`: a line that rests on it alone. */
  const dugFrom = async (pick: string, item: string, { settled = SETTLED, named = true, onIt }: Readonly<{ settled?: string | null; named?: boolean; onIt?: string }> = {}) => {
    const dig = readyDig({ runId: DIG, positionRef: "b1", picks: [{ text: pick, by: "AI_SUGGESTION" }], result: { result: "SETTLED", basis: "REASONING", settled, stillOpen: null } });
    const settles = PathSettlesSchema.parse({ items: [{ item, rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null });
    const finds: PathDigFinds = { runId: DIG, settles, settled, packs: [], dug: null, privateDigs: [DIG] };
    const tree = treeOf({ basis: basisOf({ notebook: book }), paths, digs: [dig],
      over: { ownAnswer: true, digOf: async () => ({ parentRunId: ROOT, positionRef: "b1", level: 1, free: false, question: treeInput().question, picks: [] }) as never, digFindsOf: async () => new Map([["b1", finds]]) },
      script: says((key) => (key.includes("ANSWER_CHECK") ? undefined : written({ parts: [{ heading: null, lines: [{ text: item, state: "settled", other: null, why: null, rests_on: ["N7"] },
        { text: "Buses: 6 an hour", state: "settled", other: null, why: null, rests_on: ["N3"] },
        ...(onIt === undefined ? [] : [{ text: onIt, state: "settled", other: null, why: null, rests_on: ["N6"] }])] }],
        entries: ["N1", "N3", "N4", "N5", ...(named ? ["N6"] : []), "N7"].map((ref) => ({ entry: ref, used: true, why: null })), ...(key === REPAIR ? { checking_changed: "Nothing." } : {}) }))) });
    expect(await climbFrom(tree.settings, { digRunId: DIG, debateRunId: ROOT, positionRef: "b1", cause: { kind: "PATH_REWRITE", id: UPDATE_ID }, step: 1 })).toBe("ANSWER_UPDATED");
    const { endGame, notebook } = tree.parts[0]!;
    return { open: endGame.open.filter((one) => one.text === FIX).map((one) => one.mark), entry: notebook.entries.find((one) => one.ref === "N6")!.status,
      changed: endGame.parts.flatMap((part) => part.lines).filter((one) => one.text === onIt).map((one) => one.changed) };
  };

  // The re-review of 25 Dec 2026 (R-I1): the dig that refused it checked it too, as one from the answer's own list does.
  it("is told as not checked no more once that dig settled something, whichever way it went, also when the answer's writer says nothing of it", async () => {
    for (const item of ["Boats: 5 an hour", "Boats: 4 an hour"]) for (const named of [true, false]) {
      expect(await dugFrom(FIX, item, { named }), item).toMatchObject({ open: [], entry: "ARGUED" });
    }
  });

  // The join of 25 Dec 2026, case 2: it keeps its number, so nothing but this says that the dig brought it.
  it("a new line that rests on it alone is marked as changed after that dig, whichever way it went; with nothing settled none is", async () => {
    const onIt = "Never fewer boats than that";
    for (const item of ["Boats: 5 an hour", "Boats: 4 an hour"]) expect((await dugFrom(FIX, item, { onIt })).changed, item).toEqual([true]);
    expect((await dugFrom(FIX, "Boats: 5 an hour", { onIt, settled: null })).changed).toEqual([undefined]);
    expect((await dugFrom("Do the boats fit?", "Guards: 5 a boat", { onIt })).changed).toEqual([undefined]);
  });

  // The look at join step 4 (J-1): each pick is a path of its own in the dig.
  it("of two a dig was started on, both are checked once it settled something; one whose own path of the dig found nothing stays not checked, also when a line rests on the other", async () => {
    const LATER = "Run until midnight, not until 23.";
    const two: Notebook = NotebookSchema.parse({ ...book, entries: [...book.entries,
      entry("N7", "ATTACK", "NOT_ARGUED", LATER, { path_id: "b1", path: "The timetable", attack: "UNANSWERED", node_ids: ["a-2"] })] });
    const settles = PathSettlesSchema.parse({ items: [{ item: "Boats: 4 an hour", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null });
    const after = async (foundOn?: readonly string[]) => {
      const dig = readyDig({ runId: DIG, positionRef: "b1", picks: [FIX, LATER].map((text) => ({ text, by: "AI_SUGGESTION" as const })), ...(foundOn === undefined ? {} : { foundOn }),
        result: { result: "SETTLED", basis: "REASONING", settled: SETTLED, stillOpen: null } });
      const tree = treeOf({ basis: basisOf({ notebook: two }), paths, digs: [dig], over: { ownAnswer: true,
        digOf: async () => ({ parentRunId: ROOT, positionRef: "b1", level: 1, free: false, question: treeInput().question, picks: [] }) as never,
        digFindsOf: async () => new Map([["b1", { runId: DIG, settles, settled: SETTLED, packs: [], dug: null, privateDigs: [DIG] }]]) },
        script: says((key) => (key.includes("ANSWER_CHECK") ? undefined : written({ ...(key === REPAIR ? { checking_changed: "Nothing." } : {}), entries: ["N1", "N3", "N4", "N5", "N8"].map((ref) => ({ entry: ref, used: true, why: null })),
          parts: [{ heading: null, lines: [["Boats: 4 an hour", "N8"], ["Buses: 6 an hour", "N3"], ["Never fewer boats", "N6"], ["A late last boat", "N7"]].map(([text, ref]) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] })) }] }))) });
      expect(await climbFrom(tree.settings, { digRunId: DIG, debateRunId: ROOT, positionRef: "b1", cause: { kind: "PATH_REWRITE", id: UPDATE_ID }, step: 1 })).toBe("ANSWER_UPDATED");
      const { endGame, notebook } = tree.parts[0]!;
      return { listed: endGame.open.filter((one) => [FIX, LATER].includes(one.text)).map((one) => [one.text, one.mark]), status: ["N6", "N7"].map((ref) => notebook.entries.find((one) => one.ref === ref)!.status),
        marked: endGame.parts[0]!.lines.filter((one) => one.changed === true).map((one) => one.text) };
    };
    expect(await after()).toEqual({ listed: [], status: ["ARGUED", "ARGUED"], marked: ["Never fewer boats", "A late last boat"] });
    expect(await after([FIX])).toEqual({ listed: [[LATER, "NOT_CHECKED"]], status: ["ARGUED", "NOT_ARGUED"], marked: ["Never fewer boats"] });
  });

  it("the picks a dig found something on: not one whose own path failed, nor one whose path settled nothing beside one that did; what no path alone settled counts for each that answered", () => {
    const [ONE, TWO, THREE, FOUR] = ["One?", "Two?", "Three?", "Four?"] as const;
    const picks = [ONE, TWO, THREE, FOUR].map((text, at) => ({ pickNo: at + 1, text }));
    /** b1 argues the first two picks together, b2 the third, b3 the fourth. */
    const set = { paths: [[1, 2], [3], [4]].map((nos, at) => ({ pathId: `b${String(at + 1)}` as "b1", pathNo: at + 1, author: "AI_SUGGESTION" as const, title: "T", question: "Q?", ownWords: [],
      viewpoints: nos.map((pickNo) => ({ viewpointId: null, pickNo, title: null, question: "Q?", own: false })) })) };
    const nothing = outcomeFixture("READY", { settled: "Nobody could say.", settles: { items: [], not_taken: [], nothing_settled: "Nobody could say." } });
    const found = outcomeFixture("READY", { settled: "Fare: 4 euros", settles: { items: [{ item: "Fare: 4 euros", rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null } });
    const inWords = outcomeFixture("READY", { settled: "Fare: 4 euros" });
    const failed = outcomeFixture("FAILED");
    const on = (...outcomes: readonly PathOutcome[]) => picksFoundOn(set, new Map(outcomes.map((outcome, at) => [`b${String(at + 1)}`, outcome])), picks);
    expect(on(found, inWords, found)).toEqual([ONE, TWO, THREE, FOUR]);
    expect(on(found, failed, nothing)).toEqual([ONE, TWO]);
    expect(on(nothing, inWords, failed)).toEqual([THREE]);
    expect(on(nothing, failed, nothing)).toEqual([ONE, TWO, FOUR]);
    expect(on(failed, failed, outcomeFixture())).toEqual([FOUR]);
  });

  it("stays not checked when the dig settled nothing, when its check refused what it settled, and when the dig was started on something else", async () => {
    for (const settled of [null, "", "  "]) expect(await dugFrom(FIX, "Boats: 4 an hour", { settled })).toMatchObject({ open: ["NOT_CHECKED"], entry: "NOT_ARGUED" });
    expect(await dugFrom("Do the boats fit?", "Guards: 5 a boat")).toMatchObject({ open: ["NOT_CHECKED"], entry: "NOT_ARGUED" });
  });
});

/* The join of 25 Dec 2026, case 5. */
describe("a disagreement settled before, which a later dig on one of its two paths says in other words", () => {
  const fare = (ref: string, no: number, text: string) => entry(ref, "SETTLED", "SETTLED", text, { path_id: `b${String(no)}`, path: `Path ${String(no)}`, node_ids: [`f-${String(no)}`] });
  const ARGUMENT = "Four euros fills the boats.";
  const book: Notebook = NotebookSchema.parse({ ...BOOK, entries: [BOOK.entries[0]!, fare("N2", 1, "Fare: 4 euros"), fare("N3", 2, "Fare: 5 euros"),
    entry("N4", "CONFLICT", "ARGUED", "Path 1 — Fare: 4 euros / Path 2 — Fare: 5 euros", { leftover: "CONFLICT", about: ["N2", "N3"], argument: ARGUMENT })] });
  const ON_IT = "One price for every boat";
  const later = async (settled: string | null) => {
    const item = "Fare: 4 euros a crossing";
    const settles = PathSettlesSchema.parse({ items: [{ item, rests_on: [], disputed: false, other: null }], not_taken: [], nothing_settled: null });
    const tree = treeOf({ basis: basisOf({ notebook: book }), paths: PATHS.map(({ added: _added, ...path }) => path),
      digs: [readyDig({ runId: DIG, positionRef: "b1", picks: [{ text: "Is it for each crossing?", by: "AI_SUGGESTION" }], result: { result: "NARROWED", basis: "REASONING", settled, stillOpen: null } })],
      over: { ownAnswer: true, digFindsOf: async () => new Map([["b1", { runId: DIG, settles, settled, packs: [], dug: null, privateDigs: [DIG] }]]),
        digOf: async () => ({ parentRunId: ROOT, positionRef: "b1", level: 1, free: false, question: treeInput().question, picks: [] }) as never },
      script: says((key) => (key.includes("ANSWER_CHECK") ? undefined : written({ ...(key === REPAIR ? { checking_changed: "Nothing." } : {}), entries: ["N1", "N3", "N4", "N5"].map((ref) => ({ entry: ref, used: true, why: null })),
        parts: [{ heading: null, lines: [[item, "N5"], ["Fare: 5 euros", "N3"], [ON_IT, "N4"]].map(([text, ref]) => ({ text, state: "settled", other: null, why: null, rests_on: [ref] })) }] }))) });
    expect(await climbFrom(tree.settings, { digRunId: DIG, debateRunId: ROOT, positionRef: "b1", cause: { kind: "PATH_REWRITE", id: UPDATE_ID }, step: 1 })).toBe("ANSWER_UPDATED");
    const { endGame, notebook } = tree.parts[0]!;
    return { conflicts: notebook.entries.filter((one) => one.kind === "CONFLICT"), open: endGame.open, marked: endGame.parts[0]!.lines.filter((one) => one.changed === true).map((one) => one.text) };
  };

  it("keeps its number and what settled it, in the words of now, and comes back on no list; a line that rests on it is marked only when that dig settled something", async () => {
    for (const [settled, marked] of [["It is the price of one crossing.", ["Fare: 4 euros a crossing", ON_IT]], [null, []]] as const) {
      const after = await later(settled);
      expect(after.conflicts).toMatchObject([{ ref: "N4", status: "ARGUED", argument: ARGUMENT, about: ["N5", "N3"] }]);
      expect(after.conflicts[0]!.text).toContain("4 euros a crossing");
      expect([after.open, after.marked]).toEqual([[], marked]);
    }
  });
});

/* The review of the whole, 25 Dec 2026 (F-2). */
describe("the mark of a line an earlier dig changed", () => {
  it("reaches no AI: every call after a dig is the same, letter for letter, whether the answer before holds the mark or not", async () => {
    const sentWith = async (over: Readonly<{ changed?: true; text?: string }>) => {
      const endGame: EndGame = { ...BEFORE, parts: [{ heading: null, lines: [{ ...line("Boats: 4 an hour"), ...over }, line("Buses: 6 an hour")] }] };
      const tree = treeOf({ over: { ownAnswer: true }, basis: basisOf({ endGame }) });
      expect(await tree.run()).toBe("ANSWER_UPDATED");
      return tree.sent.map(({ request }) => [request.callSiteKey, canonicalPromptFingerprint(request.packet.messages)]);
    };
    const [marked, plain, another] = [await sentWith({ changed: true }), await sentWith({}), await sentWith({ text: "Boats: 3 an hour" })];
    expect(marked.map(([key]) => key)).toEqual([WRITE, CHECK]);
    expect(marked).toEqual(plain);
    // The line itself is read by both calls: had the mark been, the two would differ as these do.
    for (const at of [0, 1]) expect(marked[at]![1]).not.toBe(another[at]![1]);
  });
});
