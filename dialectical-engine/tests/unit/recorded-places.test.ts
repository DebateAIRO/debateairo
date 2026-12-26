import { describe, expect, it } from "vitest";
import { Judge } from "@debateai/judgement";
import { TypedDomainError } from "@debateai/kernel";
import { ProviderCallFailedError, buildFramedPrompt, type ProviderCallRequest, type ProviderCallResult, type ProviderGateway } from "@debateai/providers";
import {
  PlacePassedOver, answerSeatsKept, awayGateway, createRecordedPlaces, gradersInPlace, passingOn, passingOver, placeAsked, placesStayIn, refusedUnsent,
  revisionStandInsOf, seatOnRecordOf, standInKeyOf, writerOnRecordOf
} from "../../apps/runner/src/recorded-places.js";
import { createReplayBook, gradedStatementsOf, recordedCalls, replayingGateway, type RecordedAttempt } from "../../apps/runner/src/run-replay.js";
import { canonicalPromptFingerprint } from "@debateai/scorecard";

// A place belongs to the AI whose answer is on record there: who keeps which place, what an AI that is away may still do, and which answers
// are about the words asked now. The runner's own use of these is tested on whole debates (tests/integration/places-stay-with-their-ai.test.ts).

const packetOf = (text: string) => ({ messages: [{ role: "user" as const, content: text }] });
let made = 0;
/** One answered call: who answered at which site, the prompt it read, the release it was asked under. */
const answer = (callSiteKey: string, actorRef: string, over: Partial<RecordedAttempt> & Readonly<{ prompt?: string }> = {}): RecordedAttempt => {
  made += 1;
  const { prompt = "asked", ...rest } = over;
  return {
    callSiteKey, actorRef, outcome: "OK", promptFingerprint: canonicalPromptFingerprint(packetOf(prompt).messages), ledgerEntryRef: `row-${String(made)}`,
    rawArtifactRef: `reply-${String(made)}`, thinkingLevel: null, contractHash: "release-1",
    artifact: {
      rawText: JSON.stringify({ id: "1", model: "m", usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
        choices: [{ message: { role: "assistant", content: `said by ${actorRef}` }, finish_reason: "stop" }] }),
      provider: "openai-compatible-http", modelId: "m", maker: "maker", modelVersion: "1", thinkingTokens: null, attempt: 1
    }, ...rest
  } as RecordedAttempt;
};
const bookOf = (attempts: readonly RecordedAttempt[]) => createReplayBook({ calls: recordedCalls(attempts), earlierNodes: [] });
const request = (callSiteKey: string, providerRef: string, prompt = "asked", contractHash = "release-1"): ProviderCallRequest => ({
  runId: "run", subjectItemId: "item", callSiteKey, providerRef, role: "JUDGE", lane: "served", contractHash, packet: packetOf(prompt),
  bound: { maxAttempts: 1, deadlineMs: 1_000, tokenCeiling: 100 }
} as unknown as ProviderCallRequest);
const nobody: ProviderGateway = { call: () => Promise.reject(new Error("test: a gate was reached")) };
const placesOf = (attempts: readonly RecordedAttempt[], away: readonly string[]) => {
  const book = bookOf(attempts);
  const lastAnswerRows = new Map(attempts.map((attempt) => [attempt.actorRef, attempt.ledgerEntryRef] as const));
  return { book, places: createRecordedPlaces({ book, lastAnswerRows, away: away.map((providerRef) => ({ providerRef, maker: providerRef })),
    overRecord: (_member, refuses) => replayingGateway(book, refuses, () => undefined),
    seated: (member, provider) => ({ ...member, provider, judge: new Judge(provider) }) }) };
};

describe("who keeps a place", () => {
  it("the AI whose answer is on record there, the newest answer first; a place nobody answered has nobody", () => {
    const { places } = placesOf([answer("JUDGE:root:secondary", "a"), answer("JUDGE:root:secondary", "b"), answer("JUDGE", "c")], []);
    expect(places.keepers("JUDGE:root:secondary")).toEqual(["b", "a"]);
    expect(places.keepers("JUDGE:root:2")).toEqual([]);
    expect(places.keepers("JUDGE")).toEqual(["c"]);
  });

  it("an AI passed over at one place keeps its others", () => {
    const { places } = placesOf([answer("JUDGE", "a"), answer("JUDGE:root:2", "a")], []);
    places.passOver("JUDGE", "a");
    expect(places.keepers("JUDGE")).toEqual([]);
    expect(places.keepers("JUDGE:root:2")).toEqual(["a"]);
  });

  it("a point's graders are those of its panel, whichever AI's name the call bears", () => {
    const { places } = placesOf([answer("PANEL:JUDGE:root:2:a", "a"), answer("PANEL:JUDGE:root:2:b", "b"), answer("PANEL:JUDGE:root:secondary:c", "c")], []);
    expect(places.keepers("PANEL:JUDGE:root:2")).toEqual(["b", "a"]);
    expect(placeAsked("PANEL:JUDGE:root:2")).toBe("PANEL:JUDGE:root:2");
  });
});

describe("an answer is about the words it was asked about", () => {
  const point = answer("JUDGE", "writer", { rawArtifactRef: "older-point" });
  const under = answer("JUDGE:root:0:support", "a");
  const pointAgain = answer("JUDGE", "writer", { rawArtifactRef: "newer-point" });
  const underAgain = answer("JUDGE:root:0:support", "b");

  it("only an answer given after the point's own reply keeps the place", () => {
    const { places } = placesOf([point, under, pointAgain, underAgain], []);
    expect(places.keepers("JUDGE:root:0:support", { reply: "newer-point" })).toEqual(["b"]);
    expect(places.keepers("JUDGE:root:0:support", { reply: "older-point" })).toEqual(["b", "a"]);
  });

  it("under a point this copy bought, no recorded answer keeps its place", () => {
    const { places } = placesOf([point, under], []);
    expect(places.keepers("JUDGE:root:0:support", { reply: "bought-now" })).toEqual([]);
  });

  it("another release's answer stands under the same point, and never under a newer one", () => {
    const asked = { callSiteKey: "JUDGE:root:0:support", providerRef: "a", fingerprint: canonicalPromptFingerprint(packetOf("other words").messages), contractHash: "release-2" };
    const same = bookOf([point, under]);
    same.asksAbout("JUDGE:root:0:support", "older-point");
    expect(same.take(asked)).not.toBeNull();
    const newer = bookOf([point, under]);
    newer.asksAbout("JUDGE:root:0:support", "bought-now");
    expect(newer.take(asked)).toBeNull();
    // The very bytes it answered are the very question: that answer is handed back whatever else changed.
    expect(newer.take({ ...asked, fingerprint: canonicalPromptFingerprint(packetOf("asked").messages) })).not.toBeNull();
  });

  it("a grouped grade keeps its place at every point its prompt showed, and at no other", () => {
    const grouped = answer("PANEL:path:b1:r1:a", "a", { gradedStatements: ["Queues follow the ferries"] });
    const { places } = placesOf([point, grouped], []);
    expect(places.keepers("PANEL:JUDGE", { reply: "older-point", statement: "Queues follow the ferries" })).toEqual(["a"]);
    expect(places.keepers("PANEL:JUDGE", { reply: "older-point", statement: "Queues follow the season" })).toEqual([]);
  });

  it("the points of a grouped prompt are read as they were worded; an unreadable prompt shows none", () => {
    const prompt = buildFramedPrompt({ contract: { contractId: "test.points.v1", instruction: "Read the points.", answerForm: "JSON" },
      material: [{ name: "nodes", content: JSON.stringify([{ id: "N1", statement: "One" }, { id: "N2", statement: "Two" }]) }] });
    expect(gradedStatementsOf(JSON.stringify(prompt.packet.messages))).toEqual(["One", "Two"]);
    expect(gradedStatementsOf("not a prompt")).toEqual([]);
    expect(gradedStatementsOf(null)).toEqual([]);
  });
});

describe("an AI that is away", () => {
  it("hands back what it answered, once, and refuses everything else before any gate, naming a row of its own", async () => {
    const recorded = answer("JUDGE", "a");
    const { places } = placesOf([recorded], ["a"]);
    const member = places.awayMembers.get("a")!;
    expect((await member.provider.call(request("JUDGE", "a"))).content).toBe("said by a");
    const refusal = await member.provider.call(request("JUDGE:root:2", "a")).then(() => null, (error: unknown) => error);
    expect(refusedUnsent(refusal)).toBe(true);
    expect(refusal).toMatchObject({ code: "PROVIDER_CALL_FAILED", attempts: 0, lastLedgerEntryRef: recorded.ledgerEntryRef });
  });

  it("is passed over where it refused, so the place is not given to it again", async () => {
    const { places } = placesOf([answer("JUDGE", "a")], ["a"]);
    await places.awayMembers.get("a")!.provider.call(request("JUDGE", "a", "other words")).catch(() => undefined);
    expect(places.keepers("JUDGE")).toEqual([]);
  });

  it("that never answered in the debate is not there at all", () => {
    const { places } = placesOf([answer("JUDGE", "a")], ["b"]);
    expect(places.awayMembers.size).toBe(0);
    expect(places.recordOnly("b")).toBe(false);
  });
});

describe("a step that asks one AI and then its backup", () => {
  it("does not ask the first where the backup's answer is on record; it does where nobody answered, or the keeper was passed over", async () => {
    const { places } = placesOf([answer("WEB:read-top:0:3:BACKUP", "backup"), answer("WEB:read-top:1:2", "first")], []);
    const first = places.leavingPlaces("first", { call: () => Promise.reject(new Error("asked")) });
    expect(refusedUnsent(await first.call(request("WEB:read-top:0:3", "first")).then(() => null, (error: unknown) => error))).toBe(true);
    await expect(first.call(request("WEB:read-top:1:2", "first"))).rejects.toThrow("asked");
    await expect(first.call(request("WEB:read-top:2:3", "first"))).rejects.toThrow("asked");
    places.passOver("WEB:read-top:0:3:BACKUP", "backup");
    await expect(first.call(request("WEB:read-top:0:3", "first"))).rejects.toThrow("asked");
  });
});

describe("a place given to an AI that cannot be asked", () => {
  const away = () => awayGateway("a", "row").call(request("JUDGE", "a"));

  it("leaves as a place passed over, never as a failure of the place; without the debate's places the refusal is itself", async () => {
    const { places } = placesOf([answer("JUDGE", "a")], ["a"]);
    await expect(passingOver(places, "JUDGE", away)).rejects.toBeInstanceOf(PlacePassedOver);
    await expect(passingOver(null, "JUDGE", away)).rejects.toBeInstanceOf(ProviderCallFailedError);
  });

  it("a call that was sent and failed is no such refusal", async () => {
    const { places } = placesOf([answer("JUDGE", "a")], ["a"]);
    const sent = new ProviderCallFailedError(new TypedDomainError("PROVIDER_REFUSED_UNBILLED", "busy"), 1, "FAILED", "row");
    expect(refusedUnsent(sent)).toBe(false);
    await expect(passingOver(places, "JUDGE", () => Promise.reject(sent))).rejects.toBe(sent);
  });

  it("an AI that can be asked keeps its place after a failure", async () => {
    const { places } = placesOf([answer("JUDGE", "a")], []);
    await expect(passingOn(places, "a", () => false, nobody).call(request("JUDGE", "a"))).rejects.toThrow();
    expect(places.keepers("JUDGE")).toEqual(["a"]);
    await expect(passingOn(places, "a", () => true, nobody).call(request("JUDGE", "a"))).rejects.toThrow();
    expect(places.keepers("JUDGE")).toEqual([]);
  });
});

describe("which seats grade a point", () => {
  const pick = (over: Partial<Parameters<typeof gradersInPlace>[0]>) =>
    gradersInPlace({ computed: [1, 2], recorded: [], anyOnRecord: false, unfinished: true, cap: 2, ...over });

  it("nobody on record: today's pick", () => { expect(pick({ unfinished: false })).toEqual([1, 2]); });
  it("a graded point: exactly the graders on record, and no new one, though fewer than the panel holds", () => {
    expect(pick({ recorded: [0, 3], anyOnRecord: true, unfinished: false })).toEqual([0, 3]);
    expect(pick({ recorded: [2], anyOnRecord: true, unfinished: false })).toEqual([2]);
  });
  it("a panel cut short is finished by today's pick, when everyone is there", () => {
    expect(pick({ recorded: [2], anyOnRecord: true })).toEqual([1, 2]);
  });
  it("others graded it while some were away: they stay its graders", () => {
    expect(pick({ recorded: [0, 3], anyOnRecord: true })).toEqual([0, 3]);
  });
  it("never more than the panel holds, the earliest first whatever today's pick is: a close call's extra grader answered after them", () => {
    expect(pick({ recorded: [0, 3, 2], anyOnRecord: true, unfinished: false })).toEqual([0, 3]);
  });
});

describe("whose places stay", () => {
  it("those of a debate argued as paths that an earlier copy got an answer for, and of no other run", () => {
    const run = { arguedAsPaths: true, seatedByScorecard: false, pending: 1 };
    expect(placesStayIn(run)).toBe(true);
    for (const other of [{ pending: 0 }, { arguedAsPaths: false }, { seatedByScorecard: true }]) expect(placesStayIn({ ...run, ...other })).toBe(false);
  });
});

describe("the seat an answer on record keeps", () => {
  const seats = [{ main: { providerRef: "a", maker: "A" } }, { main: { providerRef: "b", maker: "B" } }, { main: { providerRef: "c", maker: "C" } }];
  const keptBy = (...refs: string[]) => ({ keepers: () => refs });
  const reply = { callSiteKey: "JUDGE:attack:root0:r1:p0", seats, parentReply: "reply-1", oneCompany: false };

  it("the newest answer's, among the seats there are; nobody's without a record", () => {
    expect(seatOnRecordOf(keptBy("c", "a"), "JUDGE:root:x", seats)).toBe(seats[2]);
    expect(seatOnRecordOf(keptBy("gone", "a"), "JUDGE:root:x", seats)).toBe(seats[0]);
    expect(seatOnRecordOf(null, "JUDGE:root:x", seats)).toBeNull();
  });
  it("a reply never stays with an AI of its parent's company, whoever answered last", () => {
    expect(writerOnRecordOf(keptBy("b", "a"), { ...reply, parentMaker: "B" })).toBe(0);
    expect(writerOnRecordOf(keptBy("b"), { ...reply, parentMaker: "B" })).toBeNull();
    expect(writerOnRecordOf(keptBy("b", "a"), { ...reply, parentMaker: "C" })).toBe(1);
    expect(writerOnRecordOf(keptBy("b"), { ...reply, parentMaker: "B", oneCompany: true })).toBe(1);
  });
});

describe("an answer's seats by its record", () => {
  const seat = (providerRef: string, maker = providerRef.toUpperCase()) => ({ providerRef, maker });
  const there = [seat("w"), seat("c"), seat("c2", "C"), seat("x"), seat("y")];
  const seated = (over: Partial<Parameters<typeof answerSeatsKept<ReturnType<typeof seat>>>[0]>) => {
    const { writer, checker } = answerSeatsKept({ usual: { writer: seat("w"), checker: seat("c") }, wrote: [], checked: [], oneCompany: false,
      seatOf: (ref) => there.find((one) => one.providerRef === ref), mayCheck: [seat("c2", "C"), seat("y"), seat("w")], ...over });
    return [writer.providerRef, checker.providerRef];
  };

  it("nobody on record: the usual ones; the usual ones on record keep their seats", () => {
    expect(seated({})).toEqual(["w", "c"]);
    expect(seated({ wrote: ["w", "x"], checked: ["c", "y"] })).toEqual(["w", "c"]);
  });
  it("whoever wrote and whoever checked keep their seats", () => {
    expect(seated({ wrote: ["x"] })).toEqual(["x", "c"]);
    expect(seated({ checked: ["x", "y"] })).toEqual(["w", "y"]);
  });
  it("the checker, or another AI of its company, wrote: the text stays, and the first AI of another company checks it", () => {
    expect(seated({ wrote: ["c"] })).toEqual(["c", "y"]);
    expect(seated({ wrote: ["c2"] })).toEqual(["c2", "y"]);
    expect(seated({ wrote: ["x"], checked: ["x"] })).toEqual(["x", "c2"]);
  });
  it("nobody of another company is there: the usual seats", () => {
    expect(seated({ wrote: ["c"], mayCheck: [seat("c2", "C")] })).toEqual(["w", "c"]);
  });
  it("a debate of one company keeps its writer and takes its checker off its own list", () => {
    expect(seated({ wrote: ["c2"], checked: ["y"], oneCompany: true })).toEqual(["c2", "c"]);
  });
});

describe("who corrects an answer whose writer is away", () => {
  it("the newest correction of a round keeps its place, and one that is away stands in only where it corrected before", () => {
    const asked: (readonly string[])[] = [];
    const standIns = revisionStandInsOf({ first: ["a", "b"] }, (answered) => { asked.push(answered); return { candidates: [] }; });
    expect([2, 3, 4].map(standIns.correctedBy)).toEqual(["b", null, null]);
    expect(asked).toEqual([["a", "b"]]);
    expect(revisionStandInsOf({ first: ["a"], backups: ["c"] }, () => ({ candidates: [] })).correctedBy(4)).toBe("c");
    expect(standIns.neverAsked(new Error("asked and failed"))).toBe(false);
  });
});

describe("a step of an answer that a stand-in took", () => {
  it("the stand-in's own key: a check's, and a first draft's in every four rounds; a correction and a path's draft have none", () => {
    expect(["COMPOSER:SYNTHESIZER:INITIAL:1", "COMPOSER:SYNTHESIZER:RETRY:5", "COMPOSER:SYNTHESIZER:RETRY:2", "COMPOSER:SYNTHESIZER:RETRY:3",
      "POST_COMPOSE_R9:EVALUATOR:2", "POST_COMPOSE_R9:EVALUATOR:2:BACKUP", "PATH_OUTCOME:CHECKER:1:1", "PATH_OUTCOME:WRITER:1:1", "JUDGE"].map(standInKeyOf))
      .toEqual(["COMPOSER:SYNTHESIZER:RETRY:3", "COMPOSER:SYNTHESIZER:RETRY:7", null, null, "POST_COMPOSE_R9:EVALUATOR:2:BACKUP", null,
        "PATH_OUTCOME:CHECKER:1:1:BACKUP", null, null]);
  });
  it("the usual AI is refused unsent for the words the stand-in answered, and asked for other words or where its own answer is on record", async () => {
    const [own, backup] = ["POST_COMPOSE_R9:EVALUATOR:1", "POST_COMPOSE_R9:EVALUATOR:1:BACKUP"];
    const outcome = async (recorded: readonly RecordedAttempt[], words?: string) => {
      const { places } = placesOf(recorded, []);
      const provider = places.leavingAnswers(bookOf(recorded), { call: () => Promise.reject(new Error("asked")) });
      const error = await provider.call(request(own!, "usual", words)).then(() => null, (thrown: unknown) => thrown);
      return refusedUnsent(error) ? "left" : (error as Error).message;
    };
    expect(await outcome([answer(backup!, "backup")])).toBe("left");
    expect(await outcome([answer(backup!, "backup")], "other words")).toBe("asked");
    expect(await outcome([answer(own!, "usual"), answer(backup!, "backup")])).toBe("asked");
    expect(await outcome([])).toBe("asked");
  });
});
