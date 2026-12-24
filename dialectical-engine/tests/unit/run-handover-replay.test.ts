// Plan 2026-10-31 decision 12: THE HAND-OVER RULE of apps/runner/src/run-replay.ts, the pure part. A debate that crossed an upload
// keeps what it found: a recorded answer stands when a release moved the wording, one step never mixes two wordings, and a run that
// never crossed an upload behaves as before. The whole debate on real PostgreSQL: tests/integration/run-handover-debate.test.ts.
import { describe, expect, it } from "vitest";
import { buildFramedPrompt, type ContentClassification, type ProviderCallRequest, type ProviderGateway } from "@debateai/providers";
import { TypedDomainError } from "@debateai/kernel";
import {
  RUN_HANDOVER_IMPOSSIBLE, createReplayBook, recordedCalls, replayingGateway, standsOnlyForItsBytes, type RecordedAttempt, type ReplayBook
} from "../../apps/runner/src/run-replay.js";

const OLD = "contract:old-release";
const NEW = "contract:new-release";
const reply = (content: string): string => JSON.stringify({ id: "chatcmpl-1", model: "vendor/model-1",
  usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
  choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] });
const answered = (callSiteKey: string, actorRef: string, promptFingerprint: string, contractHash: string, id: string): RecordedAttempt => Object.freeze({
  callSiteKey, actorRef, outcome: "OK", ledgerEntryRef: `ledger-${id}`, rawArtifactRef: `artifact-${id}`, thinkingLevel: null, contractHash, promptFingerprint,
  artifact: Object.freeze({ rawText: reply(`{"answer":"${id}"}`), provider: "openai-chat", modelId: "vendor/model-1", maker: "vendor",
    modelVersion: null, thinkingTokens: null, attempt: 1 }) });
const book = (...attempts: readonly RecordedAttempt[]): ReplayBook => createReplayBook({ calls: recordedCalls(attempts), earlierNodes: [] });
const ask = (target: ReplayBook, callSiteKey: string, providerRef: string, fingerprint: string, contractHash = NEW) =>
  target.take({ callSiteKey, providerRef, fingerprint, contractHash });

describe("the record under a hand-over", () => {
  it("the same bytes replay whatever the hash, and do not count as standing", () => {
    const record = book(answered("JUDGE", "a", "words-1", OLD, "1"));
    const taken = ask(record, "JUDGE", "a", "words-1");
    expect(taken?.accepted.ledgerEntryRef).toBe("ledger-1");
    expect(taken?.stood).toBe(false);
    expect(record.stood).toBe(0);
  });

  it("other bytes under another contract hash: the answer stands, once; nothing is asked again", () => {
    const record = book(answered("JUDGE", "a", "old-words", OLD, "1"));
    const taken = ask(record, "JUDGE", "a", "new-words");
    expect(taken?.accepted.ledgerEntryRef).toBe("ledger-1");
    expect(taken?.stood).toBe(true);
    expect(record.stood).toBe(1);
    expect(record.pending).toBe(0);
    expect(ask(record, "JUDGE", "a", "new-words")).toBeNull();
  });

  it("other bytes under the SAME hash never stand: a debate that crossed no upload behaves as before", () => {
    const record = book(answered("JUDGE", "a", "old-inputs", NEW, "1"));
    expect(ask(record, "JUDGE", "a", "new-inputs")).toBeNull();
    expect(record.pending).toBe(1);
  });

  it("a record with no hash, a request with no hash, another member or another site never stand", () => {
    const noHash = answered("JUDGE", "a", "old-words", OLD, "1");
    const { contractHash: _dropped, ...withoutHash } = noHash;
    expect(ask(book(withoutHash as RecordedAttempt), "JUDGE", "a", "new-words")).toBeNull();
    expect(book(noHash).take({ callSiteKey: "JUDGE", providerRef: "a", fingerprint: "new-words" })).toBeNull();
    expect(ask(book(noHash), "JUDGE", "b", "new-words")).toBeNull();
    expect(ask(book(noHash), "JUDGE:other", "a", "new-words")).toBeNull();
  });
});

describe("one step never mixes two wordings", () => {
  const SITE_A = "PANEL:JUDGE:review:n1:a";
  const SITE_B = "PANEL:JUDGE:review:n1:b";
  const members = [{ callSiteKey: SITE_A, providerRef: "a" }, { callSiteKey: SITE_B, providerRef: "b" }];

  it("a finished step stands whole", () => {
    const record = book(answered(SITE_A, "a", "old-a", OLD, "a"), answered(SITE_B, "b", "old-b", OLD, "b"));
    record.openStep(members, NEW);
    expect(ask(record, SITE_A, "a", "new-a")?.stood).toBe(true);
    expect(ask(record, SITE_B, "b", "new-b")?.stood).toBe(true);
  });

  it("a half-done step under changed words: its answered member does not stand, so all are asked under the new words", () => {
    const record = book(answered(SITE_A, "a", "old-a", OLD, "a"));
    record.openStep(members, NEW);
    expect(ask(record, SITE_A, "a", "new-a")).toBeNull();
    expect(ask(record, SITE_B, "b", "new-b")).toBeNull();
    expect(record.stood).toBe(0);
  });

  it("a half-done step under the SAME words: the answered member replays free, the other is asked; the same words, so no mix", () => {
    const record = book(answered(SITE_A, "a", "same-a", OLD, "a"));
    record.openStep(members, NEW);
    const taken = ask(record, SITE_A, "a", "same-a");
    expect(taken?.accepted.ledgerEntryRef).toBe("ledger-a");
    expect(taken?.stood).toBe(false);
    expect(ask(record, SITE_B, "b", "same-b")).toBeNull();
  });

  it("a step begun under the new words stays there after a kill: its older answer never stands beside a newer one", () => {
    const record = book(answered(SITE_A, "a", "old-a", OLD, "a-old"), answered(SITE_B, "b", "old-b", OLD, "b-old"),
      answered(SITE_A, "a", "new-a", NEW, "a-new"));
    record.openStep(members, NEW);
    expect(ask(record, SITE_A, "a", "new-a")?.accepted.ledgerEntryRef).toBe("ledger-a-new");
    expect(ask(record, SITE_B, "b", "new-b")).toBeNull();
    expect(record.stood).toBe(0);
  });

  it("across two uploads the newest older answer stands", () => {
    const record = book(answered("JUDGE", "a", "first-words", "contract:first", "first"), answered("JUDGE", "a", "second-words", "contract:second", "second"));
    expect(ask(record, "JUDGE", "a", "third-words", "contract:third")?.accepted.ledgerEntryRef).toBe("ledger-second");
  });

  it("the empty book's shared object keeps nothing an opened step wrote", () => {
    const empty = book();
    empty.openStep(members, NEW);
    expect(empty.pending).toBe(0);
  });
});

describe("the gateway", () => {
  const request = (callSiteKey: string, providerRef: string, marker: string, classifyContent?: (content: string) => ContentClassification): ProviderCallRequest => ({
    runId: "00000000-0000-4000-8000-000000000001", subjectItemId: "item", callSiteKey, role: "JUDGE", lane: "served",
    bound: { maxAttempts: 2, tokenCeiling: 400, deadlineMs: 5_000 }, contractHash: NEW, providerRef,
    packet: buildFramedPrompt({ contract: { contractId: "test.handover.v1", instruction: marker, answerForm: "Return one JSON object." }, material: [] }).packet,
    ...(classifyContent === undefined ? {} : { classifyContent })
  } as ProviderCallRequest);
  const counting = () => {
    const sent: string[] = [];
    const gateway: ProviderGateway = { call: async (asked) => { sent.push(asked.callSiteKey); throw new TypedDomainError("SENT", "sent"); } };
    return { sent, gateway };
  };
  const SITE_A = "PANEL:n:a";
  const SITE_B = "PANEL:n:b";
  const refusing = (): ContentClassification => ({ parseStatus: "SCHEMA_FAILED", parseError: "the new form" });

  it("a stood answer comes back from the record and nothing is sent", async () => {
    const vendors = counting();
    const result = await replayingGateway(book(answered("JUDGE", "a", "old", OLD, "1")), vendors.gateway).call(request("JUDGE", "a", "new"));
    expect(result.ledgerEntryRef).toBe("ledger-1");
    expect(vendors.sent).toEqual([]);
  });

  it("the first answer of a step the new release cannot read bars the step: every member is asked, none mixed", async () => {
    const record = book(answered(SITE_A, "a", "old-a", OLD, "a"), answered(SITE_B, "b", "old-b", OLD, "b"));
    record.openStep([{ callSiteKey: SITE_A, providerRef: "a" }, { callSiteKey: SITE_B, providerRef: "b" }], NEW);
    const vendors = counting();
    const gateway = replayingGateway(record, vendors.gateway);
    await expect(gateway.call(request(SITE_A, "a", "new-a", refusing))).rejects.toMatchObject({ code: "SENT" });
    await expect(gateway.call(request(SITE_B, "b", "new-b"))).rejects.toMatchObject({ code: "SENT" });
    expect(vendors.sent).toEqual([SITE_A, SITE_B]);
    expect(record.stood).toBe(0);
  });

  it("an unreadable answer after another member stood: nothing is sent, the copy ends RUN_HANDOVER_IMPOSSIBLE", async () => {
    const record = book(answered(SITE_A, "a", "old-a", OLD, "a"), answered(SITE_B, "b", "old-b", OLD, "b"));
    record.openStep([{ callSiteKey: SITE_A, providerRef: "a" }, { callSiteKey: SITE_B, providerRef: "b" }], NEW);
    const vendors = counting();
    const gateway = replayingGateway(record, vendors.gateway);
    await expect(gateway.call(request(SITE_A, "a", "new-a"))).resolves.toMatchObject({ ledgerEntryRef: "ledger-a" });
    await expect(gateway.call(request(SITE_B, "b", "new-b", refusing))).rejects.toMatchObject({ code: RUN_HANDOVER_IMPOSSIBLE });
    expect(vendors.sent).toEqual([]);
  });
});

/* ----------------------------------------------------------------- the end game, stage 2, Task 23b: an old answer never stands for a new instruction */

describe("an answer named by its place stands for its very bytes alone", () => {
  it.each(["PATH_OUTCOME:WRITER:1:1", "PATH_OUTCOME:CHECKER:1:1", "PANEL:path:b1:r1:a", "VERDICT:investigate:2"])("%s: other points are asked about anew, the same ones are read back", (name) => {
    expect(standsOnlyForItsBytes(name)).toBe(true);
    expect(ask(book(answered(name, "a", "old-points", OLD, "1")), name, "a", "new-points")).toBeNull();
    const same = ask(book(answered(name, "a", "same-points", OLD, "1")), name, "a", "same-points");
    expect([same?.accepted.ledgerEntryRef, same?.stood]).toEqual(["ledger-1", false]);
  });

  it("every other name as before: a single grading's names its point", () => {
    expect(standsOnlyForItsBytes("PANEL:n1:a")).toBe(false);
    expect(ask(book(answered("PANEL:n1:a", "a", "old-words", OLD, "1")), "PANEL:n1:a", "a", "new-words")?.stood).toBe(true);
  });

  it("a path's check follows its writer: nothing recorded for a draft this copy asked anew counts for the new one", () => {
    const checked = book(answered("PATH_OUTCOME:WRITER:1:1", "a", "old-draft-asked", OLD, "1"), answered("PATH_OUTCOME:CHECKER:1:1", "b", "old-draft-checked", OLD, "2"));
    expect(ask(checked, "PATH_OUTCOME:WRITER:1:1", "a", "new-form")).toBeNull();
    checked.askedAnew!("PATH_OUTCOME:WRITER:1:1", "a");
    expect(ask(checked, "PATH_OUTCOME:CHECKER:1:1", "b", "new-draft-checked")).toBeNull();
  });
});

describe("a final answer written under another release stands beside its own notebook alone", () => {
  const [N1, N2] = ["1".repeat(64), "2".repeat(64)] as const;
  const [WRITE, CHECK, ATTACK, UPDATE] = ["COMPOSER:SYNTHESIZER:INITIAL:1", "POST_COMPOSE_R9:EVALUATOR:1", "ENDGAME:ATTACK:1", "ANSWER_UPDATE:ANSWER:1"] as const;
  /** An end game's call on record. `notebookHash` left out: it was not read. */
  const ofEndGame = (name: string, notebookHash?: string | null, contractHash = OLD, id = "1"): RecordedAttempt =>
    ({ ...answered(name, "a", "old", contractHash, id), contractId: "end-game.write.v1", ...(notebookHash === undefined ? {} : { notebookHash }) });
  const askEndGame = (target: ReplayBook, callSiteKey: string, notebookHash: string | null, fingerprint = "new") =>
    target.take({ callSiteKey, providerRef: "a", fingerprint, contractHash: NEW, notebookHash });

  it.each([WRITE, CHECK, ATTACK, UPDATE])("%s: beside the same notebook it stands, beside another or an unreadable one never", (name) => {
    expect(askEndGame(book(ofEndGame(name, N1)), name, N1)?.stood).toBe(true);
    expect(askEndGame(book(ofEndGame(name, N1)), name, N2)).toBeNull();
    // Two missing ones are not the same notebook.
    for (const [recorded, now] of [[null, N2], [undefined, N1], [null, null], [undefined, null], [N1, null]] as const) expect(askEndGame(book(ofEndGame(name, recorded)), name, now)).toBeNull();
    expect(book(ofEndGame(name)).take({ callSiteKey: name, providerRef: "a", fingerprint: "new", contractHash: NEW })).toBeNull();
    // The very same bytes are read back, whatever is known of the notebooks.
    expect(askEndGame(book(ofEndGame(name, null)), name, null, "old")?.stood).toBe(false);
  });

  it("once its writing is asked anew, no older check, attack or repair stands: \"line L4\" is another line now", () => {
    const turn = book(ofEndGame(WRITE, N1), ofEndGame(CHECK, N1, OLD, "2"), ofEndGame(ATTACK, N1, OLD, "3"));
    turn.askedAnew!(WRITE, "a");
    for (const name of [CHECK, ATTACK]) expect(askEndGame(turn, name, N1)).toBeNull();
    // So in a third copy: it reads the second copy's own writing back, and the first copy's check still speaks of another one.
    const third = book(ofEndGame(CHECK, N1), { ...ofEndGame(WRITE, N1, NEW, "2"), promptFingerprint: "second-copy" });
    expect(askEndGame(third, WRITE, N1, "second-copy")?.stood).toBe(false);
    expect(askEndGame(third, CHECK, N1)).toBeNull();
  });

  it("two older writings in one turn: a check, an attack or a repair there may be of either, so only a writing stands and only a writing steers", () => {
    const of = (name: string, contractId: string, id: string, actorRef = "a", contractHash = OLD): RecordedAttempt => ({ ...answered(name, actorRef, "old", contractHash, id), contractId, notebookHash: N1 });
    const JUDGED = [[CHECK, "end-game.check.v1"], [ATTACK, "end-game.attack.v1"], ["COMPOSER:SYNTHESIZER:RETRY:2", "end-game.repair.v1"]] as const;
    const judged = JUDGED.map(([name, contractId], at) => of(name, contractId, String(at + 1)));
    const [first, second] = [of(WRITE, "end-game.write.v1", "8"), of("COMPOSER:SYNTHESIZER:RETRY:3", "end-game.write.v1", "9", "b")] as const;
    const steers = (target: ReplayBook) => target.answeredBy((key) => JUDGED.some(([name]) => name === key), { contractHash: NEW, notebookHash: N1 });
    const two = book(first, second, ...judged);
    expect(steers(two)).toEqual([]);
    expect(askEndGame(two, WRITE, N1)?.stood).toBe(true);
    for (const [name] of JUDGED) expect(askEndGame(two, name, N1)).toBeNull();
    // One writing, or the second in another turn, or by this very release: as before.
    for (const others of [[], [of("COMPOSER:SYNTHESIZER:RETRY:5", "end-game.write.v1", "9", "b")], [of("COMPOSER:SYNTHESIZER:RETRY:3", "end-game.write.v1", "9", "b", NEW)]]) {
      const one = book(first, ...others, ...judged);
      expect(steers(one)).toEqual(["a"]);
      for (const [name] of JUDGED) expect(askEndGame(one, name, N1)?.stood).toBe(true);
    }
    // After a dig alike.
    const dig = (...writings: readonly string[]) => book(...writings.map((name, at) => of(name, "end-game.write.after-dig.v1", String(at + 1), at === 0 ? "a" : "b")), of("ANSWER_UPDATE:ANSWER_CHECK:1", "end-game.check.v1", "9"));
    expect(askEndGame(dig(UPDATE), "ANSWER_UPDATE:ANSWER_CHECK:1", N1)?.stood).toBe(true);
    expect(askEndGame(dig(UPDATE, "ANSWER_UPDATE:ANSWER:3"), "ANSWER_UPDATE:ANSWER_CHECK:1", N1)).toBeNull();
  });

  it("the ordinary answer at the same names is as before; an instruction that cannot be read is no answer to an end game's request", () => {
    const ordinary = { ...answered(WRITE, "a", "old", OLD, "1"), contractId: "report.answer.v6" };
    expect(ask(book(ordinary), WRITE, "a", "new")?.stood).toBe(true);
    const unread = { ...answered(WRITE, "a", "old", OLD, "1"), contractId: null };
    expect(ask(book(unread), WRITE, "a", "new")?.stood).toBe(true);
    expect(askEndGame(book(unread), WRITE, N1)).toBeNull();
  });

  it("what may not stand steers nothing: who answered before is told of what could be handed back alone", () => {
    const all = () => true;
    const held = () => book(ofEndGame(WRITE, N1), { ...answered(CHECK, "b", "old", OLD, "2"), contractId: "report.answer.check.v2" });
    expect(held().answeredBy(all)).toEqual(["a", "b"]);
    expect(held().answeredBy(all, { contractHash: NEW, notebookHash: N1 })).toEqual(["a", "b"]);
    expect(held().answeredBy(all, { contractHash: NEW, notebookHash: N2 })).toEqual(["b"]);
    expect(held().answeredBy(all, { contractHash: NEW, notebookHash: null })).toEqual(["b"]);
    // The same seal counts as today, whatever the notebook: its turn is this release's own.
    expect(held().answeredBy(all, { contractHash: OLD, notebookHash: N2 })).toEqual(["a", "b"]);
    const asked = held();
    asked.askedAnew!(WRITE, "a");
    expect(asked.answeredBy(all, { contractHash: NEW, notebookHash: N1 })).toEqual(["b"]);
  });
});
