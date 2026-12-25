// tests/unit/leftovers-record.test.ts
// The end game, stage 2, Task 35c: WHAT THE RECORD GIVES BACK OF THE LEFTOVERS AN EARLIER COPY OF THE RUN ARGUED. The names of the two calls
// say only a number, so an answer is handed back for the very same words alone; a leftover bought again gives the older charges at its number to
// the site; and "both answered" is said only when both answers would really be handed back, to AIs still in the debate. The book of calls is the
// runner's own; the AIs are stand-ins. Data made up.
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { Notebook, NotebookEntry } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import type { ProviderCallRequest, ProviderCallResult, ProviderGateway } from "@debateai/providers";
import { canonicalPromptFingerprint } from "@debateai/scorecard";
import type { LeftoverArgued, StoryBackupCandidate } from "@debateai/story";
import { argueLeftovers, leftoverSeatsOf, leftoverSharedOf, leftoversOnRecord } from "../../apps/runner/src/leftovers.js";
import {
  RUN_HANDOVER_IMPOSSIBLE, callCreditsOf, createReplayBook, recordedCalls, replayingGateway, standsOnlyForItsBytes, type RecordedAttempt, type ReplayBook
} from "../../apps/runner/src/run-replay.js";

const [OLD, NEW] = ["contract:older-release", "contract:this-release"];
const QUESTION = "How do I bake one large panettone at home that stays soft for a week?";
const PROPOSAL = { change: "Butter: 170 g", why: "It collapses at 200 g." };
const ANSWER = { agrees: true, answer_now: "Butter: 170 g", why: "It holds." };

const gap = (no: number, text: string): NotebookEntry => ({ ref: `N${String(no)}`, kind: "GAP", status: "NOT_ARGUED", text, path_id: null, path: null, attack: null,
  page: null, reason: null, node_ids: [], leftover: "MISSING_PART" });
const example = (no: number): NotebookEntry => ({ ...gap(no, "A home panettone"), kind: "EXAMPLE", status: "FOUND", path_id: "b1", path: "The dough", leftover: "UNUSED_EXAMPLE" });
const bookOf = (...entries: NotebookEntry[]): Notebook => ({ v: 1, entries, rests_on: [], written: null });
const STORAGE = bookOf(gap(1, "How is it stored?"), gap(2, "How long does it rise?"));

/** One model call as the ledger keeps it: who was asked what, under which release, what it said, and that it was charged. */
const kept = (request: Pick<ProviderCallRequest, "callSiteKey" | "providerRef" | "packet">, contractHash: string, said: unknown): RecordedAttempt => {
  const id = `${request.callSiteKey}|${request.providerRef}|${contractHash}`;
  return Object.freeze({ callSiteKey: request.callSiteKey, actorRef: request.providerRef, outcome: "OK", promptFingerprint: canonicalPromptFingerprint(request.packet.messages),
    contractHash, ledgerEntryRef: `entry ${id}`, rawArtifactRef: `raw ${id}`, thinkingLevel: null, attemptId: `attempt ${id}`, charged: true,
    artifact: Object.freeze({ rawText: JSON.stringify({ id: "x", model: "vendor/model-1", usage: { prompt_tokens: 10, completion_tokens: 5 },
      choices: [{ message: { role: "assistant", content: JSON.stringify(said) }, finish_reason: "stop" }] }),
    provider: "openai-compatible-http", modelId: "vendor/model-1", maker: "vendor", modelVersion: "vendor/model-1", thinkingTokens: null, attempt: 1 }) });
};
const bookFrom = (record: readonly RecordedAttempt[]): ReplayBook => createReplayBook({ calls: recordedCalls(record), earlierNodes: [], credits: callCreditsOf(record) });

const MEMBERS = ["red/one", "green/one", "blue/one"] as const;
const modelOf = (ref: string): string => ref;
type Copy = Readonly<{ notebook?: Notebook; record?: readonly RecordedAttempt[]; seal?: string; members?: readonly string[]; exampleText?: string | null; onRecordOnly?: boolean;
  places?: number; oneCompany?: boolean; answers?: Readonly<Record<string, unknown>> }>;

/** One copy of the run at the step: what it sent, what it handed to the site, and what it argued. Its record is the earlier copies'. */
async function copyOf(copy: Copy = {}) {
  const sent: ProviderCallRequest[] = [];
  const waived: string[] = [];
  const logged: string[] = [];
  const record: RecordedAttempt[] = [...copy.record ?? []];
  const answerOf = (request: ProviderCallRequest): unknown => copy.answers?.[request.callSiteKey] ?? (request.callSiteKey.startsWith("LEFTOVER:ATTACK:") ? PROPOSAL : ANSWER);
  const vendor: ProviderGateway = { call: async (request): Promise<ProviderCallResult> => {
    sent.push(request);
    const said = answerOf(request);
    if (said instanceof Error) throw said;
    record.push(kept(request, request.contractHash, said));
    request.classifyContent!(JSON.stringify(said), { finishReason: "stop" });
    return { rawArtifactRef: "raw", ledgerEntryRef: "entry", content: JSON.stringify(said), provider: "openai-compatible-http", model: request.providerRef,
      maker: request.providerRef, modelVersion: "test" };
  } };
  const gateway = replayingGateway(bookFrom(copy.record ?? []), vendor, undefined, false, async (_runId, ids) => { waived.push(...ids); });
  const notebook = copy.notebook ?? STORAGE;
  const members: readonly StoryBackupCandidate[] = (copy.members ?? MEMBERS).map((ref) => ({ provider: vendor, providerRef: ref, maker: ref.split("/")[0]! }));
  const step = {
    notebook, exampleTextOf: () => (copy.exampleText === undefined ? "The baker uses 170 g." : copy.exampleText), shared: leftoverSharedOf(QUESTION, "A full recipe."),
    call: { runId: "run-1", subjectItemId: "leftovers", contractHash: copy.seal ?? OLD, closing: [], send: (_to: unknown, request: ProviderCallRequest) => gateway.call(request),
      guard: async (packet: ProviderCallRequest["packet"]) => packet, languageCheck: () => [], randomBytes, bound: { maxAttempts: 2, tokenCeiling: 4_000, deadlineMs: 120_000 },
      endsCopy: (error: unknown) => error instanceof TypedDomainError && error.code === RUN_HANDOVER_IMPOSSIBLE, log: (event: string) => { logged.push(event); } }
  } as unknown as Omit<Parameters<typeof argueLeftovers>[0], "places" | "onRecordOnly" | "recorded" | "seats">;
  const held = await leftoversOnRecord({ ...step, members, oneCompany: copy.oneCompany ?? false, modelOf, book: bookFrom(copy.record ?? []), structureReplay: false });
  const recorded = [1, 2].map((n) => held.recorded(n));
  const argued: ReadonlyMap<string, LeftoverArgued> = await argueLeftovers({ ...step, ...held, places: copy.places ?? 6, onRecordOnly: copy.onRecordOnly ?? false });
  return { recorded, argued, record, waived, logged, sent, asked: sent.map((request) => `${request.callSiteKey} ${request.providerRef}`).sort(), held };
}
const charge = (key: string, ref: string, seal = OLD): string => `attempt ${key}|${ref}|${seal}`;

describe("the names of the two calls say only where they stand", () => {
  it("so an answer there is for its own words alone; a repair's name is its call's", () => {
    for (const site of ["LEFTOVER:ATTACK:3", "LEFTOVER:REPLY:3"]) expect(standsOnlyForItsBytes(site)).toBe(true);
  });

  it("after a change of the seal, leftover 1 never gets the paid answer about another leftover: both are asked, and the site takes the older charges", async () => {
    const first = await copyOf({ places: 1 });
    expect(first.asked).toEqual(["LEFTOVER:ATTACK:1 red/one", "LEFTOVER:REPLY:1 green/one"]);
    const other = await copyOf({ notebook: bookOf(gap(1, "Which flour?")), record: first.record, seal: NEW });
    expect(other.recorded[0]).toBe("NONE");
    expect(other.asked).toEqual(first.asked);
    expect(other.waived.sort()).toEqual([charge("LEFTOVER:ATTACK:1", "red/one"), charge("LEFTOVER:REPLY:1", "green/one")]);
  });

  it("for the same words both are handed back under any seal: nothing is sent, nothing is waived", async () => {
    const first = await copyOf();
    expect(first.sent).toHaveLength(4);
    for (const seal of [OLD, NEW]) {
      const next = await copyOf({ record: first.record, seal, onRecordOnly: seal === NEW });
      expect([next.recorded, next.asked, next.waived]).toEqual([["BOTH", "BOTH"], [], []]);
      expect([...next.argued]).toEqual([...first.argued]);
    }
  });

  it("the first call bought again by another AI: the older first call and the reply to it are the site's, and the reply is asked anew", async () => {
    const first = await copyOf({ places: 1 });
    const next = await copyOf({ record: first.record, places: 1, members: ["green/one", "blue/one"] });
    expect(next.recorded[0]).toBe("NONE");
    expect(next.asked).toEqual(["LEFTOVER:ATTACK:1 green/one", "LEFTOVER:REPLY:1 blue/one"]);
    expect(next.waived.sort()).toEqual([charge("LEFTOVER:ATTACK:1", "red/one"), charge("LEFTOVER:REPLY:1", "green/one")]);
  });

  it("the reply bought again by another AI: only the older reply is the site's, and another leftover's charges never move", async () => {
    const first = await copyOf();
    const next = await copyOf({ record: first.record, members: ["red/one", "blue/one"] });
    expect(next.recorded).toEqual(["ATTACK", "NONE"]);
    expect(next.asked).toEqual(["LEFTOVER:ATTACK:2 blue/one", "LEFTOVER:REPLY:1 blue/one", "LEFTOVER:REPLY:2 red/one"]);
    expect(next.waived.sort()).toEqual([charge("LEFTOVER:ATTACK:2", "green/one"), charge("LEFTOVER:REPLY:1", "green/one"), charge("LEFTOVER:REPLY:2", "blue/one")]);
  });
});

describe("what counts as on record", () => {
  it("a first call alone is a half-made pair: only its reply is asked, by an AI that may answer it", async () => {
    const first = await copyOf({ places: 1 });
    const next = await copyOf({ record: first.record.filter((one) => one.callSiteKey === "LEFTOVER:ATTACK:1"), places: 1 });
    expect([next.recorded[0], next.asked, next.waived]).toEqual(["ATTACK", ["LEFTOVER:REPLY:1 green/one"], []]);
  });

  it("a name answered for other words is not on record: once the writing has begun nothing is read back and nothing is bought", async () => {
    const first = await copyOf();
    const next = await copyOf({ notebook: bookOf(gap(1, "Which flour?"), gap(2, "Which tin?")), record: first.record, onRecordOnly: true });
    expect([next.recorded, next.argued.size, next.asked, next.waived]).toEqual([["NONE", "NONE"], 0, [], []]);
  });

  it("a pair one of whose AIs has left the debate is not whole; with the writing begun it is read back by nobody and nothing is bought", async () => {
    const first = await copyOf({ places: 1 });
    const next = await copyOf({ record: first.record, members: ["red/one", "blue/one"], onRecordOnly: true });
    expect([next.recorded[0], next.argued.size, next.asked]).toEqual(["ATTACK", 0, []]);
  });

  it("an AI was away for one copy and is back: the pair that is whole is read back, never the older first call alone", async () => {
    const first = await copyOf({ places: 1, answers: { "LEFTOVER:ATTACK:1": { change: null, why: "The recipe stands." }, "LEFTOVER:REPLY:1": new Error("down") } });
    expect(first.record.map((one) => one.actorRef)).toEqual(["red/one"]);
    const second = await copyOf({ record: first.record, places: 1, members: ["green/one", "blue/one"] });
    expect(second.argued.size).toBe(1);
    const third = await copyOf({ record: second.record, places: 1 });
    expect([third.recorded[0], third.asked]).toEqual(["BOTH", []]);
    expect(third.held.seats.seatsOf(1)).toMatchObject({ attacker: { providerRef: "green/one" }, replier: { providerRef: "blue/one" } });
    expect([...third.argued]).toEqual([...second.argued]);
  });

  it("in a debate on one company's AIs the pair on record is two models; a record of one model alone is no pair", async () => {
    const members = ["red/one", "red/two"];
    const first = await copyOf({ places: 1, members, oneCompany: true });
    expect(first.asked).toEqual(["LEFTOVER:ATTACK:1 red/one", "LEFTOVER:REPLY:1 red/two"]);
    expect((await copyOf({ record: first.record, members, oneCompany: true, onRecordOnly: true })).recorded[0]).toBe("BOTH");
    const alone = await copyOf({ record: first.record, members: ["red/one"], oneCompany: true });
    expect([alone.recorded[0], alone.argued.size, alone.asked]).toEqual(["ATTACK", 0, []]);
  });

  it("the book it looks in is a copy of its own: the step's own book still holds every answer", async () => {
    const first = await copyOf();
    expect((await copyOf({ record: first.record })).argued.size).toBe(2);
  });
});

describe("a paid pair whose example cannot be read again", () => {
  const notebook = bookOf(example(1), gap(2, "How is it stored?"));
  it("stops this copy, before any call: never `not argued`; how many is in the log", async () => {
    // The order of importance: the missing part is leftover 1, the page's example leftover 2.
    const first = await copyOf({ notebook });
    expect(first.argued.size).toBe(2);
    await expect(copyOf({ notebook, record: first.record, exampleText: null })).rejects.toMatchObject({ code: RUN_HANDOVER_IMPOSSIBLE });
    await expect(copyOf({ notebook, record: first.record, exampleText: null, onRecordOnly: true })).rejects.toMatchObject({ code: RUN_HANDOVER_IMPOSSIBLE });
  });

  it("nothing on record, or a first call alone: that leftover is not argued and the others are", async () => {
    const first = await copyOf({ notebook });
    for (const record of [[], first.record.filter((one) => one.callSiteKey === "LEFTOVER:ATTACK:2")]) {
      const next = await copyOf({ notebook, record, exampleText: null });
      expect([...next.argued.keys()]).toEqual(["N2"]);
      expect(next.asked).toEqual(["LEFTOVER:ATTACK:1 red/one", "LEFTOVER:REPLY:1 green/one"]);
    }
  });
});

it("with nothing on record the seats are the round of the debate's AIs, as without a record", async () => {
  const { held } = await copyOf();
  const provider = {} as ProviderGateway;
  const plain = leftoverSeatsOf({ members: MEMBERS.map((ref) => ({ provider, providerRef: ref, maker: ref.split("/")[0]! })), oneCompany: false, modelOf, answeredBy: () => [] });
  for (const n of [1, 2, 3, 4]) {
    expect(held.seats.seatsOf(n)!.attacker.providerRef).toBe(plain.seatsOf(n)!.attacker.providerRef);
    expect(held.seats.seatsOf(n)!.replier.providerRef).toBe(plain.seatsOf(n)!.replier.providerRef);
  }
});
