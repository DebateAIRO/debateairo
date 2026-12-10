import { describe, expect, it } from "vitest";
import {
  PUBLIC_DIG_CHECK_ANSWER_FORM, PUBLIC_DIG_CHECK_CONTRACT_ID, PUBLIC_DIG_CHECK_INSTRUCTION, PublicDigCheckReplySchema, applyDigVersion, digPublicTextsOf,
  digTextEditsOf, framedPublicDigCheck, proposalOf, proposalProblem, submittedVersionOf, type PublicDigCheckReply
} from "@debateai/judgement";
import { readPromptFrame } from "@debateai/providers";
import { PUBLIC_DIG_TEXT_POINTER, PublicContributionSchema } from "@debateai/contract";
import { nothingNewCameIn } from "../../apps/runner/src/public-contribution.js";
import { editedOfRow, pathCopyOf } from "../../apps/api/src/public-tree.js";

/**
 * The one check on a dig of a public debate (packages/judgement public-dig-check-prompt.ts): its answer's form, the texts it reads, and
 * what code holds its proposal and the person's version to. Made-up texts throughout.
 */
const SOURCE = { extract_id: "S1-2", quote: "The ferry ran full on 3 June.", title: "Harbour log", site: "harbour.example", link: "https://harbour.example/log",
  read_depth: "whole", explanation: null, published_on: null, cited_by: [2] };
const OTHER = { ...SOURCE, extract_id: "S1-3", quote: "Queues reached the car park.", title: "Town notes", cited_by: [1] };
/** A dig's own rewrite as the runner seals it: the path's new text, its own path with two points and two sources, what it settled. */
const ROW = Object.freeze({
  text: { line: "Yes: a second pier cuts the queues.", summary: "The queues at rush hour fall by half.", fate: "HELD_UP" },
  what_changed: ["The dig found the queues fall by half.", "Jane Roe of 12 Mill Lane counted them."],
  view_reason: null,
  dig_paths: [{ position_ref: "d1", line: "Winter ridership fills a second pier.", fate: "HELD_UP" }],
  rests_on: [],
  public_points: [{ position_ref: "d1", points: [{ id: "p1", text: "Ridership grew in winter." }, { id: "p2", text: "Jane Roe, 12 Mill Lane, saw full ferries." }],
    sources: [SOURCE, OTHER], checked: [{ place: 2, extract_id: "S1-2" }, { place: 1, extract_id: "S1-3" }] }],
  settled: "Winter demand is real.",
  still_open: { text: "Does the summer peak matter?", would_settle: "A count in July." }
});
const reply = (value: unknown): PublicDigCheckReply => PublicDigCheckReplySchema.parse(value);

describe("the one check's answer form", () => {
  it("allows ALLOWED with nothing named, and NOT_ALLOWED with a reason and at least one pointer; nothing else", () => {
    expect(PublicDigCheckReplySchema.safeParse({ verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null }).success).toBe(true);
    expect(PublicDigCheckReplySchema.safeParse({ verdict: "NOT_ALLOWED", reason: "PERSONAL", problem_texts: ["what_changed/1"],
      proposal: { texts: [{ pointer: "what_changed/1", text: "A resident counted them." }], drop_sources: [] } }).success).toBe(true);
    expect(PublicDigCheckReplySchema.safeParse({ verdict: "NOT_ALLOWED", reason: "OFF_TOPIC", problem_texts: ["line"], proposal: null }).success).toBe(true);
    for (const bad of [
      { verdict: "ALLOWED", reason: "PERSONAL", problem_texts: [], proposal: null },
      { verdict: "ALLOWED", reason: null, problem_texts: ["line"], proposal: null },
      { verdict: "NOT_ALLOWED", reason: null, problem_texts: ["line"], proposal: null },
      { verdict: "NOT_ALLOWED", reason: "CONTENT", problem_texts: [], proposal: null },
      { verdict: "NOT_ALLOWED", reason: "CONTENT", problem_texts: ["line"] },
      { verdict: "MAYBE", reason: null, problem_texts: [], proposal: null },
      { verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null, note: "x" }
    ]) expect(PublicDigCheckReplySchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
  });

  it("is a contract of its own, with the content rules and the four reasons in its words, and sends what would go public by pointer", () => {
    expect(PUBLIC_DIG_CHECK_CONTRACT_ID).toBe("public.dig-check.v1");
    for (const word of ["CONTENT:", "PERSONAL:", "OFF_TOPIC:", "UNSURE", "drop_sources", "never rewritten", "propose nothing"]) {
      expect(`${PUBLIC_DIG_CHECK_INSTRUCTION}\n${PUBLIC_DIG_CHECK_ANSWER_FORM}`).toContain(word);
    }
    const texts = digPublicTextsOf(ROW)!;
    const framed = framedPublicDigCheck({ question: "Should the town build a second pier?", pathBefore: "Maybe.", personWrote: ["my view"], wouldBePublic: texts });
    expect(readPromptFrame(framed.packet).contractId).toBe("public.dig-check.v1");
    const sent = JSON.stringify(framed.packet.messages);
    for (const text of [...texts.texts.map((one) => one.text), SOURCE.quote, SOURCE.link, OTHER.title]) expect(sent).toContain(JSON.stringify(text).slice(1, -1));
  });
});

describe("the texts that would go public", () => {
  it("names every text the page could show by its pointer, the sources apart, and a row that is no rewrite reads as nothing", () => {
    const texts = digPublicTextsOf(ROW)!;
    expect(texts.texts.map((one) => one.pointer)).toEqual(["line", "summary", "what_changed/0", "what_changed/1", "dig_paths/0/line", "dig_paths/0/points/0",
      "dig_paths/0/points/1", "settled", "still_open/text", "still_open/would_settle"]);
    expect(texts.sources.map((one) => one.pointer)).toEqual(["dig_paths/0/sources/0", "dig_paths/0/sources/1"]);
    expect(texts.sources[0]!.source).not.toHaveProperty("cited_by");
    expect(digPublicTextsOf({ segments: ["x"] })).toBeNull();
    // Every text pointer is one the public contract can name.
    for (const one of texts.texts) expect(PUBLIC_DIG_TEXT_POINTER.test(one.pointer), one.pointer).toBe(true);
  });

  it("reads every string the page's copy of the row shows", () => {
    const copy = pathCopyOf(ROW, { ownRewrite: true, writtenAt: "2026-12-10T00:00:00.000Z", onRef: null })!;
    const read = JSON.stringify(digPublicTextsOf(ROW));
    const shown = [copy.line, copy.summary, ...copy.what_changed, ...copy.dig_paths.flatMap((path) => [path.line, ...path.points,
      ...(path.sources ?? []).flatMap((source) => [source.quote, source.title ?? "", source.site, source.link])]), copy.settled ?? "", copy.still_open?.text ?? ""];
    for (const text of shown.filter((one) => one !== "")) expect(read, text).toContain(JSON.stringify(text).slice(1, -1));
  });
});

describe("code holds the check's proposal to the texts it named", () => {
  const judged = digPublicTextsOf(ROW)!;
  const refusal = (problem: string[], texts: Array<{ pointer: string; text: string }>, drop: string[] = []) =>
    reply({ verdict: "NOT_ALLOWED", reason: "PERSONAL", problem_texts: problem, proposal: { texts, drop_sources: drop } });

  it("keeps a proposal that rewrites only the named texts, every one of them, and drops a named source whole", () => {
    const kept = proposalOf(judged, refusal(["what_changed/1", "dig_paths/0/points/1", "dig_paths/0/sources/0"],
      [{ pointer: "what_changed/1", text: "A resident counted them." }, { pointer: "dig_paths/0/points/1", text: "A resident saw full ferries." }], ["dig_paths/0/sources/0"]));
    expect(kept).toEqual({ texts: [{ pointer: "what_changed/1", text: "A resident counted them." }, { pointer: "dig_paths/0/points/1", text: "A resident saw full ferries." }],
      drop_sources: ["dig_paths/0/sources/0"] });
  });

  it("treats as no proposal one that changes a text it did not name, rewrites a source, leaves a named text, adds a claim, or answers off topic", () => {
    const cases: Array<[string, PublicDigCheckReply]> = [
      ["outside the named texts", refusal(["what_changed/1"], [{ pointer: "what_changed/1", text: "A resident counted them." }, { pointer: "line", text: "No." }])],
      ["a source rewritten (its quote changed)", refusal(["dig_paths/0/sources/0"], [{ pointer: "dig_paths/0/sources/0", text: "The ferry ran full." }])],
      ["a named text left as it was", refusal(["what_changed/1", "dig_paths/0/points/1"], [{ pointer: "what_changed/1", text: "A resident counted them." }])],
      ["a new number", refusal(["what_changed/1"], [{ pointer: "what_changed/1", text: "A resident counted 400 of them." }])],
      ["a new link", refusal(["what_changed/1"], [{ pointer: "what_changed/1", text: "See https://other.example for the count." }])],
      ["much longer", refusal(["settled"], [{ pointer: "settled", text: `Winter demand is real, and ${"the pier would also bring tourists ".repeat(3)}` }])],
      ["an empty text", refusal(["settled"], [{ pointer: "settled", text: "  " }])],
      ["an unknown pointer", refusal(["dig_paths/4/line"], [{ pointer: "dig_paths/4/line", text: "x" }])],
      ["a source dropped that was not named", refusal(["what_changed/1"], [{ pointer: "what_changed/1", text: "A resident counted them." }], ["dig_paths/0/sources/1"])]
    ];
    for (const [label, answer] of cases) expect(proposalOf(judged, answer), label).toBeNull();
    expect(proposalOf(judged, reply({ verdict: "NOT_ALLOWED", reason: "OFF_TOPIC", problem_texts: ["what_changed/1"],
      proposal: { texts: [{ pointer: "what_changed/1", text: "A resident counted them." }], drop_sources: [] } }))).toBeNull();
    expect(proposalOf(judged, reply({ verdict: "ALLOWED", reason: null, problem_texts: [], proposal: null }))).toBeNull();
    expect(proposalProblem(judged, ["what_changed/1"], { texts: [{ pointer: "what_changed/1", text: "A resident counted them." }], drop_sources: [] })).toBeNull();
  });
});

describe("the person's version and the row it makes", () => {
  const proposal = { texts: [{ pointer: "what_changed/1", text: "A resident counted them." }, { pointer: "dig_paths/0/points/1", text: "A resident saw full ferries." }],
    drop_sources: ["dig_paths/0/sources/0"] };

  it("takes the proposal as it is, or the person's own words in a text it rewrote, and nothing else", () => {
    expect(submittedVersionOf(proposal, [])).toEqual({ version: proposal, edits: [{ pointer: "what_changed/1", by: "CHECK" }, { pointer: "dig_paths/0/points/1", by: "CHECK" }] });
    const own = submittedVersionOf(proposal, [{ pointer: "dig_paths/0/points/1", text: "Neighbours saw full ferries every week." }])!;
    expect(own.version.texts[1]).toEqual({ pointer: "dig_paths/0/points/1", text: "Neighbours saw full ferries every week." });
    expect(own.edits).toEqual([{ pointer: "what_changed/1", by: "CHECK" }, { pointer: "dig_paths/0/points/1", by: "AUTHOR" }]);
    expect(submittedVersionOf(proposal, [{ pointer: "line", text: "No." }])).toBeNull();
    expect(submittedVersionOf(proposal, [{ pointer: "what_changed/1", text: "a" }, { pointer: "what_changed/1", text: "b" }])).toBeNull();
    // An empty text is the proposal's.
    expect(submittedVersionOf(proposal, [{ pointer: "what_changed/1", text: " " }])!.version.texts[0]!.text).toBe("A resident counted them.");
  });

  it("puts the version in the row: the texts replaced, the source gone whole with its mark, a rewritten point unmarked, the marks kept for the page", () => {
    const own = submittedVersionOf(proposal, [{ pointer: "dig_paths/0/points/1", text: "Neighbours saw full ferries every week." }])!;
    const applied = applyDigVersion(ROW, own.version, own.edits);
    const texts = digPublicTextsOf(applied)!;
    expect(texts.texts.find((one) => one.pointer === "what_changed/1")!.text).toBe("A resident counted them.");
    expect(texts.texts.find((one) => one.pointer === "dig_paths/0/points/1")!.text).toBe("Neighbours saw full ferries every week.");
    expect(texts.sources.map((one) => one.source.extract_id)).toEqual(["S1-3"]);
    expect(JSON.stringify(applied)).not.toContain("Mill Lane");
    expect(JSON.stringify(applied)).not.toContain(SOURCE.quote);
    // The untouched texts and the quote of the source kept are exactly as they were.
    expect(texts.texts.find((one) => one.pointer === "line")!.text).toBe(ROW.text.line);
    expect(texts.sources[0]!.source.quote).toBe(OTHER.quote);
    expect((applied.public_points as Array<{ checked?: unknown }>)[0]!.checked).toEqual([{ place: 1, extract_id: "S1-3" }]);
    expect(digTextEditsOf(applied)).toEqual(own.edits);
    // The original row is untouched.
    expect(ROW.what_changed[1]).toContain("Mill Lane");
    // On the page's copy: the marks, named where the copy places the texts, in the contract's form.
    const copy = pathCopyOf(applied, { ownRewrite: true, writtenAt: "2026-12-10T00:00:00.000Z", onRef: null })!;
    expect(copy.edited).toEqual(own.edits);
    expect(PublicContributionSchema.shape.edited.safeParse(copy.edited).success).toBe(true);
    // A mark on a path the copy leaves out is dropped; one on a later path moves to its place.
    expect(editedOfRow({ edited: [{ pointer: "dig_paths/1/line", by: "AUTHOR" }, { pointer: "dig_paths/0/line", by: "AUTHOR" }] }, new Map([[1, 0]])))
      .toEqual({ edited: [{ pointer: "dig_paths/0/line", by: "AUTHOR" }] });
  });

  it("a later round keeps an earlier round's marks on the texts it did not touch", () => {
    const first = applyDigVersion(ROW, { texts: [{ pointer: "settled", text: "Winter demand holds." }], drop_sources: [] }, [{ pointer: "settled", by: "AUTHOR" }]);
    const second = applyDigVersion(first, { texts: [{ pointer: "line", text: "Yes: a pier cuts queues." }], drop_sources: [] }, [{ pointer: "line", by: "CHECK" }]);
    expect(digTextEditsOf(second)).toEqual([{ pointer: "settled", by: "AUTHOR" }, { pointer: "line", by: "CHECK" }]);
  });
});

describe("nothing new came in: decided from what the server stored", () => {
  const quiet = { searches: [], pages: [], extracts: [] };
  it("only when no stored pick is the person's, the dig asked nothing in its own words, and its web step kept nothing", () => {
    expect(nothingNewCameIn({ picks: [{ by: "AI_SUGGESTION" }], ownQuestionWords: null, web: quiet })).toBe(true);
    expect(nothingNewCameIn({ picks: [], ownQuestionWords: null, web: quiet })).toBe(true);
  });
  it("a pick the page called the AI's but the server stored as the person's is typed; so is any own question; any page read; an unread store", () => {
    expect(nothingNewCameIn({ picks: [{ by: "PERSON_EDITED" }], ownQuestionWords: null, web: quiet })).toBe(false);
    expect(nothingNewCameIn({ picks: [{ by: "PERSON_OWN_VIEW" }], ownQuestionWords: null, web: quiet })).toBe(false);
    expect(nothingNewCameIn({ picks: [], ownQuestionWords: "Is the pier worth it?", web: quiet })).toBe(false);
    expect(nothingNewCameIn({ picks: [], ownQuestionWords: null, web: { ...quiet, searches: [{}] } })).toBe(false);
    expect(nothingNewCameIn({ picks: [], ownQuestionWords: null, web: { ...quiet, pages: [{}] } })).toBe(false);
    expect(nothingNewCameIn({ picks: [], ownQuestionWords: null, web: null })).toBe(false);
  });
});

describe("what a re-check is shown to take of the person's month", () => {
  it("is what this dig's checks took per round, as a share of the plan's month in basis points; nothing when it cannot be said", async () => {
    const { digRecheckShareOf } = await import("../../apps/api/src/billing/usage.js");
    const plans = { plans: [{ planId: "PLUS", monthlyCreditMicros: 11_000_000 }] } as never;
    const share = digRecheckShareOf({ readOwnerRunCheckCharge: async () => ({ planId: "PLUS", chargeMicros: 66_000 }) }, plans);
    // Two rounds took 66 000 between them: one more is about 33 000 of 11 000 000, 0.3%.
    expect(await share("owner", "run", 2)).toBe(30);
    expect(await digRecheckShareOf({ readOwnerRunCheckCharge: async () => null }, plans)("owner", "run", 1)).toBeNull();
    expect(await digRecheckShareOf({ readOwnerRunCheckCharge: async () => ({ planId: "GONE", chargeMicros: 66_000 }) }, plans)("owner", "run", 1)).toBeNull();
    expect(await share("owner", "run", 0)).toBeNull();
  });
});
