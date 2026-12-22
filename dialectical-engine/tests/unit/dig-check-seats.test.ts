import { describe, expect, it } from "vitest";
import { PREVIEW_MODEL_ROWS, previewThinkingLevelFor, previewThinkingStepOf } from "@debateai/providers";
import { PublicDigCheckReplySchema, digCheckCallKindOf, framedPublicDigCheck, parseStructuredArtifact, replyIsThisCalls, digCheckCallValue } from "@debateai/judgement";
import { CONTENT_CHECK_GATE_MODEL } from "../../apps/api/src/publication-check/gate-transport.js";
import { DIG_CHECK_MODEL, DIG_CHECK_OFFER_READER_EARLIER_MODEL, DIG_CHECK_OFFER_READER_MODEL, digCheckMakerOrder, digCheckMakersOfRun, digCheckOfferByOf, digCheckReaderFirst, digOfferWritersOf, keptPartAnswerOf } from "../../apps/runner/src/public-contribution.js";
import { PATH_REWRITE_CHECKER_MODEL } from "../../apps/runner/src/path-rewrite-composition.js";

/**
 * Who the one check on a dig asks, and at what level (the owner's choices after a trial): the general public check's first AI for the
 * dig's own paths, points and web sources; an AI of another company for the rewritten path, which the first one's model wrote; the other
 * one that did not write it when a round reads an offer taken as it was; each the other's backup, then the rewrite's checker and its backups; both at
 * "high". Refs are made up.
 */
const maker = (providerRef: string) => Object.freeze({ providerRef });
const [checker, reader, glm, deepseek, mimo] = ["ref-haiku", "ref-luna", "ref-glm", "ref-deepseek", "ref-mimo"].map(maker) as [
  ReturnType<typeof maker>, ReturnType<typeof maker>, ReturnType<typeof maker>, ReturnType<typeof maker>, ReturnType<typeof maker>];
const refs = (list: readonly Readonly<{ providerRef: string }>[]) => list.map((one) => one.providerRef);

describe("the one check's first AIs", () => {
  it("are the general public check's first AI and an AI of another company", () => {
    expect(DIG_CHECK_MODEL).toBe(CONTENT_CHECK_GATE_MODEL);
    const rowOf = (model: string) => PREVIEW_MODEL_ROWS.find((row) => row.model === model)!;
    expect(rowOf(DIG_CHECK_MODEL).maker).not.toBe(rowOf(DIG_CHECK_OFFER_READER_MODEL).maker);
    expect(DIG_CHECK_MODEL).not.toBe(PATH_REWRITE_CHECKER_MODEL);
  });

  it("the reader goes first for the rewritten path, the check's own AI for the dig's own texts; an offer taken as it was is read first by the one that did not write it", () => {
    type By = Parameters<typeof digCheckReaderFirst>[0]["offerBy"];
    const first = (kind: "REWRITTEN_PATH" | "DIG_PATHS" | "WEB_SOURCES", offerBy: By) => digCheckReaderFirst({ kind, offerBy }) ? "reader" : "checker";
    const kinds = ["REWRITTEN_PATH", "DIG_PATHS", "WEB_SOURCES"] as const;
    // No offer is read: the usual order.
    expect(kinds.map((kind) => first(kind, null))).toEqual(["reader", "checker", "checker"]);
    // An offer one of the two wrote: the other reads it first, whatever the kind.
    expect(kinds.map((kind) => first(kind, "CHECKER"))).toEqual(["reader", "reader", "reader"]);
    expect(kinds.map((kind) => first(kind, "READER"))).toEqual(["checker", "checker", "checker"]);
    // An offer another AI wrote (both of the two were down): the usual order. One whose writer is not kept: the usual first is taken to have written it.
    expect(kinds.map((kind) => first(kind, "OTHER"))).toEqual(["reader", "checker", "checker"]);
    expect(kinds.map((kind) => first(kind, "UNKNOWN"))).toEqual(["checker", "reader", "reader"]);
    // The kind of a call: its own part; for the small call on an offer, the kind of the texts the offer changed.
    const text = (pointer: string) => ({ pointer, text: "A line." });
    expect(digCheckCallKindOf({ part: "DIG_PATHS", texts: [text("dig_paths/0/line")], sources: [] })).toBe("DIG_PATHS");
    expect(digCheckCallKindOf({ part: "OFFER", texts: [text("summary")], sources: [] })).toBe("REWRITTEN_PATH");
    expect(digCheckCallKindOf({ part: "OFFER", texts: [text("dig_paths/1/points/0")], sources: [] })).toBe("DIG_PATHS");
  });

  it("who wrote an offer is read back by kind from beside the sealed offer; anything else is not kept", () => {
    expect(digOfferWritersOf({ texts: [], remove_texts: [], drop_sources: [], written_by: { REWRITTEN_PATH: "ref-luna", DIG_PATHS: "ref-haiku", ELSE: "x", WEB_SOURCES: 3 } }))
      .toEqual({ REWRITTEN_PATH: "ref-luna", DIG_PATHS: "ref-haiku" });
    // An offer sealed before writers were kept, or something that is no offer.
    expect(digOfferWritersOf({ texts: [], remove_texts: [], drop_sources: [] })).toEqual({});
    expect(digOfferWritersOf(null)).toEqual({});
    expect(digOfferWritersOf({ written_by: "ref-luna" })).toEqual({});
  });

  it("a part's kept answer is read back with the AI that gave it; one kept before that, with its AI unknown", () => {
    const reply = { call: "0".repeat(32), verdict: "NOT_ALLOWED", reason: "PERSONAL", problem_texts: ["line"], proposal: null, possibly_illegal: false };
    expect(keptPartAnswerOf({ reply, by: "ref-luna" })).toEqual({ reply, by: "ref-luna" });
    expect(keptPartAnswerOf(reply)).toEqual({ reply, by: null });
    expect(keptPartAnswerOf({ reply: { verdict: "ALLOW" }, by: "ref-luna" })).toBeNull();
    expect(keptPartAnswerOf(null)).toBeNull();
  });

  it("with the check's own AI first: then the reader, then the rewrite's checker and its backups, each once", () => {
    // A paid dig's backups and a Free dig's (its own plan's roster) differ; the first two stay the same.
    for (const backups of [[deepseek, mimo], [deepseek], []]) {
      expect(refs(digCheckMakerOrder({ readerFirst: false, checker, offerReader: reader, primary: glm, backups }))).toEqual(["ref-haiku", "ref-luna", "ref-glm", ...refs(backups)]);
    }
    // A backup that is one of the first two is asked once, in its first place.
    expect(refs(digCheckMakerOrder({ readerFirst: false, checker, offerReader: reader, primary: glm, backups: [reader, deepseek] }))).toEqual(["ref-haiku", "ref-luna", "ref-glm", "ref-deepseek"]);
  });

  it("with the reader first: then the check's own AI, then the rewrite's checker and its backups", () => {
    expect(refs(digCheckMakerOrder({ readerFirst: true, checker, offerReader: reader, primary: glm, backups: [deepseek] }))).toEqual(["ref-luna", "ref-haiku", "ref-glm", "ref-deepseek"]);
  });

  it("an AI the runner has no address for is left out: the first of the two that is there, then the backups; never no check", () => {
    expect(refs(digCheckMakerOrder({ readerFirst: true, checker, offerReader: null, primary: glm, backups: [deepseek] }))).toEqual(["ref-haiku", "ref-glm", "ref-deepseek"]);
    expect(refs(digCheckMakerOrder({ readerFirst: false, checker: null, offerReader: reader, primary: glm, backups: [] }))).toEqual(["ref-luna", "ref-glm"]);
    expect(refs(digCheckMakerOrder({ readerFirst: false, checker: null, offerReader: null, primary: glm, backups: [deepseek] }))).toEqual(["ref-glm", "ref-deepseek"]);
  });

  it("the reader is GPT-6 Luna at OpenAI; an offer NanoGPT's Luna wrote counts as the reader's, so Luna never reads its own model's offer first", () => {
    expect([DIG_CHECK_OFFER_READER_MODEL, DIG_CHECK_OFFER_READER_EARLIER_MODEL]).toEqual(["gpt-6-luna", "openai/gpt-6-luna"]);
    const seats = { checker: "preview:claude-haiku-5-5", offerReader: "preview:gpt-6-luna-openai" };
    expect([digCheckOfferByOf(null, seats), digCheckOfferByOf("", seats), digCheckOfferByOf(seats.checker, seats),
      digCheckOfferByOf(seats.offerReader, seats), digCheckOfferByOf("preview:gpt-6-luna-nanogpt", seats),
      digCheckOfferByOf("preview:fixture-a", seats)]).toEqual([null, "UNKNOWN", "CHECKER", "READER", "READER", "OTHER"]);
    // With no reader address (no OpenAI gate yet), NanoGPT's Luna's offer is still its model's.
    expect(digCheckOfferByOf("preview:gpt-6-luna-nanogpt", { checker: seats.checker, offerReader: null })).toBe("READER");
  });

  it("every call of the check, first AI and backups, thinks at high on both AIs", () => {
    for (const key of ["CONTRIBUTION_CHECK:CHECKER:1", "CONTRIBUTION_CHECK:CHECKER:2"]) {
      const step = previewThinkingStepOf({ callSiteKey: key, lane: "story" });
      expect(step, key).toBe("dig_check");
      for (const model of [DIG_CHECK_MODEL, DIG_CHECK_OFFER_READER_MODEL]) {
        const row = PREVIEW_MODEL_ROWS.find((candidate) => candidate.model === model)!;
        // With no line in the table (the offer reader has none), and with the AI's usual level in it.
        expect(previewThinkingLevelFor(undefined, row, step), model).toBe("high");
        expect(previewThinkingLevelFor({ [model]: { level: "medium" } }, row, step), model).toBe("high");
      }
    }
    // The owner's table may still name the step.
    const row = PREVIEW_MODEL_ROWS.find((candidate) => candidate.model === DIG_CHECK_MODEL)!;
    expect(previewThinkingLevelFor({ [DIG_CHECK_MODEL]: { steps: { dig_check: "medium" } } }, row, "dig_check")).toBe("medium");
  });

  it("an answer wrapped in a code fence is read, and still must carry this call's own value", () => {
    const framed = framedPublicDigCheck({ question: "q", pathBefore: "p", personWrote: [],
      call: { part: "REWRITTEN_PATH", texts: [{ pointer: "line", text: "A line." }], sources: [] } });
    const own = { call: digCheckCallValue(framed.packet), verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null, possibly_illegal: false };
    const fenced = "```json\n" + JSON.stringify(own) + "\n```";
    const parsed = parseStructuredArtifact(fenced, PublicDigCheckReplySchema);
    expect(parsed.kind).toBe("PARSED");
    if (parsed.kind !== "PARSED") return;
    expect(replyIsThisCalls(fenced, parsed.value, framed.packet)).toBe(true);
    // An answer that did not copy the value is not this call's: the next AI in the order is asked.
    const uncopied = { ...own, call: "0".repeat(32) };
    expect(replyIsThisCalls(JSON.stringify(uncopied), PublicDigCheckReplySchema.parse(uncopied), framed.packet)).toBe(false);
  });
});

describe("a dig run on the AIs of one company", () => {
  const gateway = { call: async () => { throw new Error("not called"); } } as never;
  const member = (providerRef: string) => Object.freeze({ provider: gateway, providerRef, maker: "DeepSeek" });
  const today = [Object.freeze({ provider: gateway, providerRef: "ref-haiku" }), Object.freeze({ provider: gateway, providerRef: "ref-luna" })];
  it("is checked within that company, its checker first, then each other member of it; never today's AIs of other companies", async () => {
    const asked: string[] = [];
    const roles = { oneCompanyOf: async (runId: string) => {
      asked.push(runId);
      return { writer: member("ref-ds-a"), checker: member("ref-ds-b"), members: [member("ref-ds-a"), member("ref-ds-b")] };
    } };
    expect(refs(await digCheckMakersOfRun(roles, "dig-1", () => today))).toEqual(["ref-ds-b", "ref-ds-a"]);
    expect(asked).toEqual(["dig-1"]);
    // One model: it checks alone.
    const one = { oneCompanyOf: async () => ({ writer: member("ref-ds-a"), checker: member("ref-ds-a"), members: [member("ref-ds-a")] }) };
    expect(refs(await digCheckMakersOfRun(one, "dig-1", () => today))).toEqual(["ref-ds-a"]);
  });
  it("every other dig keeps today's order: its receipt says several companies, or no receipt is read", async () => {
    expect(refs(await digCheckMakersOfRun({ oneCompanyOf: async () => null }, "dig-2", () => today))).toEqual(["ref-haiku", "ref-luna"]);
    expect(refs(await digCheckMakersOfRun({}, "dig-2", () => today))).toEqual(["ref-haiku", "ref-luna"]);
  });
});
