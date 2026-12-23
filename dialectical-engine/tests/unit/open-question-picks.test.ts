// tests/unit/open-question-picks.test.ts
// An open question as a pick of a dig: how the page names it (openQuestionPickOf), and how the server knows it for its own words, so it is
// never taken for something the person typed, while a text one character off always is. Data is made up.
import { describe, expect, it, vi } from "vitest";
import { AskParentSchema, DigPickSchema, PublicDigParentSchema, openQuestionPickOf, type DigPick } from "@debateai/contract";
import { digPickAuthorOf, digSuggestionTextFromAnswer, digSuggestionTextOf } from "../../apps/api/src/dig-admission.js";
import { openQuestionTextsOf, openQuestionTextsOfPage, ownSuggestionAsServed } from "../../apps/api/src/open-question-picks.js";
import { PAGE_ASK_DEFAULTS, publicDigStartDecision, storedSuggestionsOfPublicDig } from "../../apps/api/src/question-check/typed-texts.js";

const NODE = "cccccccc-0000-4000-8000-000000000001";
const AGREED = "cccccccc-0000-4000-8000-000000000002";
const UNCHECKED = "cccccccc-0000-4000-8000-000000000003";
const UNSURE = "cccccccc-0000-4000-8000-000000000004";
const CHANGE = "Five winters of full ferries would change it.";
const OBJECTIONS = ["  The count leaves out people who moved away.\n", "Storms close the harbour for weeks."];
const POINT = "Queues at the pier run long at rush hour.";
const NARROWER = "Whether the summer peak lasts into September.";
const point = (node_id: string, claim: string, outcome: string | null) => ({ node_id, claim, review: outcome === null ? null : { outcome },
  staleness_state: "FRESH", way_of_knowing: "REASONING" });
const ANSWER = {
  residual_objections: OBJECTIONS,
  nodes: [point(NODE, POINT, "dispute"), point(AGREED, "An agreed point.", "agree"), point(UNCHECKED, "An unchecked point.", null),
    point(UNSURE, "A point nobody could check.", "cannot-assess")],
  open_now: [
    { kind: "STILL_OPEN" as const, text: NARROWER, would_settle: "September counts.", under: "b2", place: "open:b2" },
    { kind: "STILL_OPEN" as const, text: "An older one under the same path.", would_settle: "More counts.", under: "b2", place: "open:b2" },
    { kind: "STILL_OPEN" as const, text: "One under a path a dig added.", would_settle: "A look.", under: "added:o:1", place: "open:added:o:1" },
    { kind: "CARD" as const, place: "o:1", text: OBJECTIONS[1]! }
  ]
};
const pickOf = (place: string, text: string): DigPick => openQuestionPickOf({ place, text })!;
/** The four kinds as the page sends them. */
const PICKS = [pickOf("w", CHANGE), pickOf("o:0", OBJECTIONS[0]!), pickOf(`p:${NODE}`, POINT), pickOf("open:b2", NARROWER)];
const oneOff = (pick: DigPick): DigPick => ({ ...pick, text: `${pick.text.slice(0, -1)}!` });

describe("an open question as a pick", () => {
  it("is named by its place with every sign an id may not hold written \"-\", at its own place, in its words, and both asks take it", () => {
    expect(PICKS).toEqual([
      { kind: "HELPS_MAIN_QUESTION", suggestion_id: "w", place: "w", text: CHANGE },
      { kind: "HELPS_MAIN_QUESTION", suggestion_id: "o-0", place: "o:0", text: OBJECTIONS[0]!.trim() },
      { kind: "HELPS_MAIN_QUESTION", suggestion_id: `p-${NODE}`, place: `p:${NODE}`, text: POINT },
      { kind: "HELPS_MAIN_QUESTION", suggestion_id: "open-b2", place: "open:b2", text: NARROWER }]);
    expect(pickOf("open:added:o:1", "x").suggestion_id).toBe("open-added-o-1");
    for (const pick of PICKS) {
      expect(DigPickSchema.parse(pick)).toEqual(pick);
      expect(AskParentSchema.safeParse({ parent_run_id: NODE, places: [pick.place], mode: "quick", picks: [pick] }).success).toBe(true);
      expect(PublicDigParentSchema.safeParse({ public_ref: NODE, places: [pick.place], mode: "quick", picks: [pick] }).success).toBe(true);
      // The place itself is no id: the contract refuses it (all but "w").
      expect(DigPickSchema.safeParse({ ...pick, suggestion_id: pick.place }).success).toBe(pick.place === "w");
    }
  });

  it("is none for a place that is no open question, an id too long for a pick, or no words", () => {
    for (const place of ["path:b1", "more-kp07", "o:", "o:x", "p:", "open:", "W", "", `p:${"n".repeat(63)}`]) {
      expect(openQuestionPickOf({ place, text: "Words." }), place).toBeNull();
    }
    expect(openQuestionPickOf({ place: `p:${"n".repeat(62)}`, text: "Words." })?.suggestion_id).toHaveLength(64);
    expect(openQuestionPickOf({ place: "w", text: " \n" })).toBeNull();
  });

  it("holds at most a path's question: longer words are cut the same way on both sides", () => {
    const long = "word ".repeat(400);
    const pick = pickOf("o:0", long);
    expect(pick.text).toHaveLength(1_000);
    expect(pick.text.endsWith("…")).toBe(true);
    expect(DigPickSchema.parse(pick)).toEqual(pick);
    expect(openQuestionTextsOf({ residual_objections: [long] }, null).get("o-0")).toBe(pick.text);
  });
});

describe("the open questions a debate shows, in the server's words", () => {
  it("the story's line, each objection by its number, each point still argued, and the first narrower point of a path", () => {
    expect([...openQuestionTextsOf(ANSWER, CHANGE)]).toEqual([["w", CHANGE], ["o-0", OBJECTIONS[0]!.trim()], ["o-1", OBJECTIONS[1]],
      [`p-${NODE}`, POINT], [`p-${UNSURE}`, "A point nobody could check."], ["open-b2", NARROWER], ["open-added-o-1", "One under a path a dig added."]]);
    // With no line in the story there is no such card; an answer with none of the parts offers nothing.
    expect(openQuestionTextsOf(ANSWER, null).has("w")).toBe(false);
    expect(openQuestionTextsOf({}, null).size).toBe(0);
  });

  it("an id two different texts share names none", () => {
    const shared = openQuestionTextsOf({ open_now: [{ kind: "STILL_OPEN", text: "One.", would_settle: "x", under: "a:b" },
      { kind: "STILL_OPEN", text: "Another.", would_settle: "x", under: "a#b" }] }, null);
    expect([...shared]).toEqual([["open-a-b", null]]);
  });

  it("on a public page the same, from what the page shows; a page without the parts offers none", () => {
    const { open_now, ...answer } = ANSWER;
    expect(openQuestionTextsOfPage({ story_short: { change: { text: CHANGE } }, answer, open_now })).toEqual(openQuestionTextsOf(ANSWER, CHANGE));
    expect(openQuestionTextsOfPage({}).size).toBe(0);
    // The answer's own note on what would reverse it is no card, so it is never offered as one.
    expect(openQuestionTextsOfPage({ answer: { ...answer, reversal_point: CHANGE } as never }).has("w")).toBe(false);
  });
});

describe("on the person's own debate", () => {
  const story = vi.fn(async (): Promise<string | null> => CHANGE);
  const reader = () => digSuggestionTextFromAnswer(async () => ANSWER, story);

  it("a pick as the page shows it is the AI's; one character off it is the person's", async () => {
    const read = reader();
    for (const pick of PICKS) {
      expect(digPickAuthorOf(pick, await read("owner", "run", pick.suggestion_id!)), pick.place).toBe("AI_SUGGESTION");
      expect(digPickAuthorOf(oneOff(pick), await read("owner", "run", pick.suggestion_id!)), pick.place).toBe("PERSON_EDITED");
    }
  });

  it("the words of one open question under another's id are the person's", async () => {
    const read = reader();
    expect(digPickAuthorOf({ ...PICKS[1]!, text: OBJECTIONS[1]! }, await read("owner", "run", "o-0"))).toBe("PERSON_EDITED");
    // A point an AI agreed with, or nobody checked, is no open question.
    expect(await read("owner", "run", `p-${AGREED}`)).toBeNull();
    expect(await read("owner", "run", `p-${UNCHECKED}`)).toBeNull();
  });

  it("the story is read for that card only; a story that cannot be read offers no such card and never fails the dig", async () => {
    story.mockClear();
    const read = reader();
    await read("owner", "run", "o-0");
    expect(story).not.toHaveBeenCalled();
    await read("owner", "run", "w");
    expect(story).toHaveBeenCalledTimes(1);
    const broken = digSuggestionTextFromAnswer(async () => ANSWER, async () => { throw new Error("down"); });
    expect(await broken("owner", "run", "w")).toBeNull();
    expect(await broken("owner", "run", "o-1")).toBe(OBJECTIONS[1]);
  });

  it("a suggestion or a left-out path under the same id comes first; no answer offers nothing", () => {
    expect(digSuggestionTextOf({ ...ANSWER, web: { paths: [{ suggestions: [{ suggestion_id: "o-0", text: "A suggestion." }] }] } }, "o-0")).toBe("A suggestion.");
    expect(digSuggestionTextOf({ ...ANSWER, branches: { more: [{ more_id: "o-0", question: "Left out?" }] } }, "o-0")).toBe("Left out?");
    expect(digSuggestionTextOf(null, "o-0", CHANGE)).toBeNull();
  });
});

describe("on the person's own map of a debate that is public", () => {
  const { open_now, ...answer } = ANSWER;
  const pageWith = (texts: ReadonlyMap<string, string | null>, over: Partial<{ read: boolean; changedAfterReview: boolean }> = {}) =>
    ({ read: true, changedAfterReview: false, suggestionsById: texts, ...over });
  const shown = openQuestionTextsOfPage({ story_short: { change: { text: CHANGE } }, answer, open_now });
  const own = async () => "What her own debate holds.";

  it("every open question is what the page serves now, whatever her own debate still holds; one the page does not serve is never stored", async () => {
    for (const pick of PICKS) {
      expect(await ownSuggestionAsServed(pick.suggestion_id!, pageWith(shown), own), pick.place).toBe(pick.text);
      const corrected = new Map(shown).set(pick.suggestion_id!, "What a review left.");
      expect(await ownSuggestionAsServed(pick.suggestion_id!, pageWith(corrected, { changedAfterReview: true }), own), pick.place).toBe("What a review left.");
      expect(await ownSuggestionAsServed(pick.suggestion_id!, pageWith(new Map([[pick.suggestion_id!, null]])), own), pick.place).toBeNull();
      expect(await ownSuggestionAsServed(pick.suggestion_id!, pageWith(new Map()), own), pick.place).toBeNull();
    }
  });

  it("a chip or a path left out, which the page need not hold, is read from her own debate until a review changes the page or the page cannot be read", async () => {
    for (const id of ["sg-1", "undoc-1", "more-kp07"]) {
      expect(await ownSuggestionAsServed(id, pageWith(shown), own), id).toBe("What her own debate holds.");
      expect(await ownSuggestionAsServed(id, pageWith(shown, { changedAfterReview: true }), own), id).toBeNull();
      expect(await ownSuggestionAsServed(id, pageWith(new Map(), { read: false }), own), id).toBeNull();
    }
  });
});

describe("on somebody else's public page", () => {
  const { open_now, ...answer } = ANSWER;
  const openQuestions = openQuestionTextsOfPage({ story_short: { change: { text: CHANGE } }, answer, open_now });
  const from = { pageSuggestions: new Set(["A chip of the page."]), openQuestions };
  const decide = (picks: readonly DigPick[]) => publicDigStartDecision({ picks, pageSuggestions: openQuestions, questionIsServers: true,
    purposeLinesSent: false, startCheckSent: false, startPathsSent: false, startPathsOfBrief: false, paths: null, cardPlace: null,
    members: { decisionScope: PAGE_ASK_DEFAULTS.decisionScope, tierProvenanceRef: PAGE_ASK_DEFAULTS.tierProvenanceRefs[0]!, steeringPresets: [],
      steeringAnnotations: [] }, judgeTyped: 0 });

  it("the check before Start is told the page's words for each pick; a chip is still found by its words", async () => {
    expect(await storedSuggestionsOfPublicDig([...PICKS, { kind: "UNDOCUMENTED", suggestion_id: "pub-1", place: "path:b2", text: "A chip of the page." }], from))
      .toEqual([CHANGE, OBJECTIONS[0]!.trim(), POINT, NARROWER, "A chip of the page."]);
    // An own view never carries an id; an id the page does not show has no words.
    expect(await storedSuggestionsOfPublicDig([{ kind: "OWN_VIEW", suggestion_id: null, place: "w", text: CHANGE }, { ...PICKS[1]!, suggestion_id: "o-7" }], from))
      .toEqual([null, null]);
  });

  it("nothing typed with the picks as the page shows them; one character off, that pick is the person's and the dig is typed", () => {
    expect(decide(PICKS)).toEqual({ nothingTyped: true, picks: PICKS.map((pick) => ({ asOffered: true, text: pick.text, suggestionId: pick.suggestion_id })) });
    for (const [at, pick] of PICKS.entries()) {
      const changed = decide(PICKS.map((one, index) => (index === at ? oneOff(pick) : one)));
      expect(changed.nothingTyped, pick.place).toBe(false);
      expect(changed.picks.map((one) => one.asOffered), pick.place).toEqual(PICKS.map((_one, index) => index !== at));
    }
  });
});
