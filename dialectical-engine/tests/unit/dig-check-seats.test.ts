import { describe, expect, it } from "vitest";
import { PREVIEW_MODEL_ROWS, previewThinkingLevelFor, previewThinkingStepOf } from "@debateai/providers";
import { PublicDigCheckReplySchema, digCheckCallKindOf, framedPublicDigCheck, parseStructuredArtifact, replyIsThisCalls, digCheckCallValue } from "@debateai/judgement";
import { CONTENT_CHECK_GATE_MODEL } from "../../apps/api/src/publication-check/gate-transport.js";
import { DIG_CHECK_MODEL, DIG_CHECK_OFFER_READER_MODEL, digCheckMakerOrder, digCheckReaderFirst } from "../../apps/runner/src/public-contribution.js";
import { PATH_REWRITE_CHECKER_MODEL } from "../../apps/runner/src/path-rewrite-composition.js";

/**
 * Who the one check on a dig asks, and at what level (the owner's choices after a trial): the general public check's first AI for the
 * dig's own paths, points and web sources; an AI of another company for the rewritten path, which the first one's model wrote; the other
 * way round when a round reads an offer taken as it was; each the other's backup, then the rewrite's checker and its backups; both at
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

  it("the reader goes first for the rewritten path, the check's own AI for the dig's own texts; an offer round turns each kind round", () => {
    const first = (kind: "REWRITTEN_PATH" | "DIG_PATHS" | "WEB_SOURCES", offerRound: boolean) => digCheckReaderFirst({ kind, offerRound }) ? "reader" : "checker";
    expect([first("REWRITTEN_PATH", false), first("DIG_PATHS", false), first("WEB_SOURCES", false)]).toEqual(["reader", "checker", "checker"]);
    // The offer for a kind was written by the AI that read that kind first: the other one reads it.
    expect([first("REWRITTEN_PATH", true), first("DIG_PATHS", true), first("WEB_SOURCES", true)]).toEqual(["checker", "reader", "reader"]);
    // The kind of a call: its own part; for the small call on an offer, the kind of the texts the offer changed.
    const text = (pointer: string) => ({ pointer, text: "A line." });
    expect(digCheckCallKindOf({ part: "DIG_PATHS", texts: [text("dig_paths/0/line")], sources: [] })).toBe("DIG_PATHS");
    expect(digCheckCallKindOf({ part: "OFFER", texts: [text("summary")], sources: [] })).toBe("REWRITTEN_PATH");
    expect(digCheckCallKindOf({ part: "OFFER", texts: [text("dig_paths/1/points/0")], sources: [] })).toBe("DIG_PATHS");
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
