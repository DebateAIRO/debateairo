// tests/unit/question-check-typed-texts.test.ts
// Before a dig on a public debate starts, the question check reads what the person typed apart from what they did not write. Which texts
// are typed is decided on the server (typedTextsOfPublicDig, questionLineTypedPart); the judge, in the same one call, names each text it
// finds details in that could identify a person, by the id the server gave it, with a proposed rewrite of each typed one; code keeps only
// what it can stand behind. The page's own dig lines go through the route (question-check-personal-details.test.ts). No real AI judges
// anything here: the judge is a stand-in.
import { describe, expect, it } from "vitest";
import { purposeAnswerSentence, QUESTION_CHECK_ALTERNATIVE_MAX_CHARS, type DigBrief, type DigPick } from "@debateai/contract";
import {
  BRIEF_WORDS_LIFETIME_MS, briefLineHash, digBriefLineHashes, newStartStepKey, signDigBriefWords, type BriefWordsBinding
} from "../../apps/api/src/start-step/signing.js";
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import { DIG_FRAMING_KEYS, digFramingOf, loadShippedDigFraming, shippedDigFraming } from "../../apps/api/src/question-check/dig-framing.js";
import {
  QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID, QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID, questionCheckContract
} from "../../apps/api/src/question-check/instruction.js";
import { readQuestionSubjects, subjectsForAsk, type QuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import type { QuestionCheckPort } from "../../apps/api/src/question-check/transport.js";
import {
  digBriefLinesOf, digBriefSlotLinesOf, isServersDigQuestion, linkedCardWordsOf, pageSuggestionsByIdOf, pickAsStored, provenTextsOf, PUBLIC_DIG_UNMATCHED_SUGGESTION, publicDigStartDecision,
  questionLineTypedPart, stringsOf, typedTextsOfPublicDig
} from "../../apps/api/src/question-check/typed-texts.js";
import { SUPPORT_RELAY_PROVIDER_REF } from "../../apps/api/src/support/model.js";

const SUBJECTS = readQuestionSubjects();
const view = (text: string): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place: "path:b1", text });
const suggestion = (text: string, id = "s1"): DigPick => ({ kind: "UNDOCUMENTED", suggestion_id: id, place: "path:b1", text });
const LINE = "Should the town build a second ferry pier? Dig: the winters.";
const CHIP_TEXT = "Would a second pier keep winter crossings going?";

describe("which texts of a public dig the person typed, by the server's own records", () => {
  it("own views, a reworded suggestion and the question are typed; a suggestion as stored and the given context are not", () => {
    const { forJudge, refsOf } = typedTextsOfPublicDig({
      picks: [view("Ask Ion Exemplu."), suggestion("Would a pier help?"), suggestion("Would a pier help in winter?!", "s2"), view("A second view.")],
      storedSuggestions: [null, "Would a pier help?", "Would a pier help in winter?", null],
      paths: null, question: { text: LINE, rewritable: true }, context: ["Should the town build a second ferry pier?"]
    });
    expect(forJudge.typed).toEqual([
      { id: "pick:0", text: "Ask Ion Exemplu." }, { id: "pick:2", text: "Would a pier help in winter?!" }, { id: "pick:3", text: "A second view." },
      { id: "question", text: LINE }
    ]);
    expect(forJudge.context).toEqual([{ id: "context:0", text: "Would a pier help?" }, { id: "context:1", text: "Should the town build a second ferry pier?" }]);
    expect(refsOf("pick:2")).toEqual(["pick:2"]);
  });

  it("a suggestion the server holds nothing for (an id it never stored, or one another page only claims) is typed", () => {
    const { forJudge } = typedTextsOfPublicDig({ picks: [suggestion("Would a pier help?")], storedSuggestions: [null], paths: null,
      question: null, context: [] });
    expect(forJudge.typed.map((one) => one.id)).toEqual(["pick:0"]);
  });

  it("a text typed twice is given once and named in every place; a path title the page writes from a pick is that pick's", () => {
    const long = `Would a second pier keep the crossings going in the worst winter storms of the last ten years, and at what cost to the town each year?`;
    const { forJudge, refsOf } = typedTextsOfPublicDig({
      picks: [view("Ask Ion."), view("  Ask Ion. "), suggestion(long)],
      storedSuggestions: [null, null, long],
      // The page titles a path made of a pick with the pick's words cut to a title ("…"): not the person's words.
      paths: [{ ownWords: ["Ask Ion."] }, { ownWords: ["My own title", "Ask Ion."] }, { ownWords: [`${long.slice(0, 100)}…`] }],
      question: null, context: []
    });
    expect(forJudge.typed).toEqual([{ id: "pick:0", text: "Ask Ion." }, { id: "path:1", text: "My own title" }]);
    expect(refsOf("pick:0")).toEqual(["pick:0", "pick:1"]);
  });

  it("a rewrite of the question is compared with the question's first part only", () => {
    const { forJudge } = typedTextsOfPublicDig({ picks: [], storedSuggestions: [], paths: null, question: { text: "My question?\n\n“The debate”", rewritable: true }, context: [] });
    expect(forJudge.compareWith.get("question")).toBe("My question?");
  });
});

/*
 * Start's decision for the one check after a dig on a public debate (publicDigStartDecision), made apart from what the check before Start reads:
 * the question must be exactly the one the server builds from a brief written from the public page, and a pick a suggestion the public page
 * offers now, by its id and in its words. The attacks through POST /v1/asks are in tests/unit/question-check-personal-details.test.ts.
 */
describe("Start's decision on what was typed, kept with the dig", () => {
  const OFFERED = "Would a pier help in winter?";
  const PAGE_Q = "Should the town build a second ferry pier?";
  const page = pageSuggestionsByIdOf({ dig_suggestions: [{ position_ref: "b1", suggestions: [{ suggestion_id: "s1", text: OFFERED }, { suggestion_id: "s2", text: "Who pays?" }] }] });
  const BRIEF: DigBrief = { goal_question: "Would the winters fill it?", candidates: ["Yes", "No"], done_when: "When it is clear.", already_found: [],
    questions: [{ text: "Which winters?", answers: ["The last five", "Any"] }, { text: "Which boats?", answers: ["Small ones"] }],
    needs_facts: false, note_for_debaters: "Weigh both candidates." };
  const slotLines = digBriefSlotLinesOf(BRIEF, false);
  const hashOf = (line: string): string => `h:${line}`;
  const slots = { goal: hashOf(slotLines.goal), notes: slotLines.notes.map(hashOf), answers: slotLines.answers.map((offered) => offered.map(hashOf)) };
  const winters = purposeAnswerSentence({ question: "Which winters?", answer: "The last five" });
  const boats = purposeAnswerSentence({ question: "Which boats?", answer: "Small ones" });
  const servers = `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${winters}\n${boats}\n${BRIEF.note_for_debaters}`;
  const isServers = (questionLine: string, pageQuestion = PAGE_Q) => isServersDigQuestion({ questionLine, pageQuestion, slots, hashOf });
  const MEMBERS = { decisionScope: "personal", tierProvenanceRef: "machine:plan-tier-free", steeringPresets: [], steeringAnnotations: [] };
  const decide = (picks: readonly DigPick[], more: Partial<Parameters<typeof publicDigStartDecision>[0]> = {}) => publicDigStartDecision({ picks,
    pageSuggestions: page, questionIsServers: true, purposeLinesSent: false, startCheckSent: false, startPathsSent: false, startPathsOfBrief: false, paths: null, cardPlace: null,
    members: MEMBERS, judgeTyped: 0, ...more });

  it("a linked card picked with its own words is the page's text: by its place's id, cut as a pick is; other words, another id, one card alone or a path left out before Start are not", () => {
    const LONG = `${"Fares pay. ".repeat(110)}Repairs too.`;
    const cards = [{ place: "w", text: "A winter count." }, { place: "o:1", text: LONG }, { place: "more-kp07", text: "Tides." }];
    const pick = (place: string, suggestionId: string, text: string): DigPick => ({ kind: "HELPS_MAIN_QUESTION", suggestion_id: suggestionId, place, text });
    const asPage = (one: DigPick, of = cards): boolean => pickAsStored(one, linkedCardWordsOf(one, of) ?? null);
    const cut = `${LONG.slice(0, 999)}…`;
    expect(LONG.length).toBeGreaterThan(1_000);
    expect(asPage(pick("w", "w", "A winter count."))).toBe(true);
    expect(asPage(pick("o:1", "o-1", cut))).toBe(true);
    for (const [one, of] of [[pick("o:1", "o-1", `${cut.slice(0, -2)}x…`)], [pick("w", "w", "Dan Pop's winter count.")], [pick("o:1", "s1", cut)],
      [pick("o:0", "o-0", "A winter count.")], [pick("more-kp07", "more-kp07", "Tides.")], [pick("w", "w", "A winter count."), cards.slice(0, 1)]] as const) expect(asPage(one, of), JSON.stringify(one)).toBe(false);
  });

  it("several cards a person put together are their own thought: never a dig where nothing was typed, even when every word is the page's", () => {
    expect(decide([]).nothingTyped).toBe(true);
    expect(decide([], { cardPlace: "w" }).nothingTyped).toBe(true);
    expect(decide([], { cardPlace: "w", cardsLinked: false }).nothingTyped).toBe(true);
    expect(decide([], { cardPlace: "w", cardsLinked: true }).nothingTyped).toBe(false);
  });

  it("the question the server builds itself from the brief is not typed; answers and the note may be left out, never moved, repeated or added to", () => {
    expect(isServers(servers)).toBe(true);
    expect(isServers(`${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${BRIEF.note_for_debaters}`)).toBe(true);
    expect(isServers(`${BRIEF.goal_question}\n\n“${PAGE_Q}”`)).toBe(true);
    expect(isServers(BRIEF.goal_question, "")).toBe(true);
    for (const forged of [
      `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${boats}\n${winters}`, // reordered
      `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${winters}\n${winters}`, // repeated
      `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${BRIEF.note_for_debaters}\n${winters}`, // after the note
      `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${PAGE_Q}`, // a page line stacked on
      `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n${BRIEF.note_for_debaters}\n${BRIEF.note_for_debaters}`,
      `${BRIEF.goal_question} Ask Ion.\n\n“${PAGE_Q}”`, // the question edited
      `${BRIEF.goal_question}\n\n“${PAGE_Q} and more”`, // the page's question edited
      `${BRIEF.goal_question}  \n\n“${PAGE_Q}”`, ` ${BRIEF.goal_question}\n\n“${PAGE_Q}”`, `${BRIEF.goal_question}\n\n“${PAGE_Q}”\n`, // spaces
      `${winters}\n\n“${PAGE_Q}”`, // a brief line in the goal's place
      `${BRIEF.goal_question}\n\n“${PAGE_Q}”\nWhich winters? Mine.` // an answer typed under "Other…"
    ]) expect(isServers(forged), forged).toBe(false);
    // No brief that verifies: never the server's.
    expect(isServersDigQuestion({ questionLine: servers, pageQuestion: PAGE_Q, slots: null, hashOf })).toBe(false);
  });

  it("the page's own added lines are carried exactly, in order", () => {
    const withLines = `${PAGE_Q}\n\nWhere? Bucharest.`;
    expect(isServers(`${BRIEF.goal_question}\n\n“${PAGE_Q}”\nWhere? Bucharest.`, withLines)).toBe(true);
    expect(isServers(`${BRIEF.goal_question}\n\n“${PAGE_Q}”`, withLines)).toBe(false);
    expect(isServers(`${BRIEF.goal_question}\n\n“${PAGE_Q}”\nWhere? Cluj.`, withLines)).toBe(false);
  });

  it("a pick is the page's own only by its id and in its words: the words kept are the server's", () => {
    expect(decide([suggestion(OFFERED)])).toEqual({ picks: [{ asOffered: true, text: OFFERED, suggestionId: "s1" }], nothingTyped: true });
    expect(decide([])).toEqual({ picks: [], nothingTyped: true });
    for (const text of ["Would a  pier help in winter?", "Would\na\npier\nhelp\nin\nwinter?", "would a pier help in winter?", "Would a pier\thelp in winter?",
      "Would a pier\u2028help in winter?", "Would a\u3000pier help in winter?", "Who pays?"]) {
      expect(decide([suggestion(text)]), JSON.stringify(text)).toEqual({ picks: [{ asOffered: false, text, suggestionId: PUBLIC_DIG_UNMATCHED_SUGGESTION }], nothingTyped: false });
    }
    // An id the page never offered, or one it gives two texts: the person's, and the id sent is not kept.
    expect(decide([suggestion(OFFERED, "s9")]).picks).toEqual([{ asOffered: false, text: OFFERED, suggestionId: PUBLIC_DIG_UNMATCHED_SUGGESTION }]);
    const twice = pageSuggestionsByIdOf({ a: { suggestions: [{ suggestion_id: "s1", text: OFFERED }] }, b: { suggestions: [{ suggestion_id: "s1", text: "Other." }] } });
    expect(decide([suggestion(OFFERED)], { pageSuggestions: twice }).nothingTyped).toBe(false);
    expect(decide([view("Tourists keep it full.")])).toEqual({ picks: [{ asOffered: false, text: "Tourists keep it full.", suggestionId: null }], nothingTyped: false });
  });

  it("anything else sent with the dig makes it typed", () => {
    expect(decide([], { questionIsServers: false }).nothingTyped).toBe(false);
    expect(decide([], { purposeLinesSent: true }).nothingTyped).toBe(false);
    expect(decide([], { startCheckSent: true }).nothingTyped).toBe(false);
    expect(decide([], { startPathsSent: true, paths: null }).nothingTyped).toBe(false);
    expect(decide([], { startPathsSent: true, paths: [{ ownWords: ["My own path"] }] }).nothingTyped).toBe(false);
    // Chosen paths only as the candidates of the brief that vouches for the question, with no words of the person's.
    expect(decide([], { startPathsSent: true, startPathsOfBrief: true, paths: [{ ownWords: [] }] }).nothingTyped).toBe(true);
    expect(decide([], { startPathsSent: true, startPathsOfBrief: false, paths: [{ ownWords: [] }] }).nothingTyped).toBe(false);
    expect(decide([], { startPathsSent: true, startPathsOfBrief: true, paths: [{ ownWords: ["My own path"] }] }).nothingTyped).toBe(false);
    expect(decide([], { judgeTyped: 1 }).nothingTyped).toBe(false);
    // A card the public page shows (what would change the answer, an objection) is the page's; a path left out before Start is the owner's list.
    expect(decide([], { cardPlace: "w" }).nothingTyped).toBe(true);
    expect(decide([], { cardPlace: "o:0" }).nothingTyped).toBe(true);
    expect(decide([], { cardPlace: "more-k1" }).nothingTyped).toBe(false);
    // Members only the site's own pages fill: at their values, or typed.
    expect(decide([], { members: { ...MEMBERS, tierProvenanceRef: "asker:ui-selection" } }).nothingTyped).toBe(true);
    expect(decide([], { members: { ...MEMBERS, decisionScope: "Ask Ion at the harbour." } }).nothingTyped).toBe(false);
    expect(decide([], { members: { ...MEMBERS, tierProvenanceRef: "Ask Ion." } }).nothingTyped).toBe(false);
    expect(decide([], { members: { ...MEMBERS, steeringPresets: ["x"] } }).nothingTyped).toBe(false);
    expect(decide([], { members: { ...MEMBERS, steeringAnnotations: ["Ask Ion."] } }).nothingTyped).toBe(false);
  });
});

/*
 * The line rules on their own (the page's real lines go through the route in tests/unit/question-check-personal-details.test.ts). A public
 * page as the server reads it: its readable texts, and ids, dates and links that prove nothing.
 */
const PARENT_Q = "Should the town build a second ferry pier?";
const PATH_LINE = "Winter crossings fail most years.";
const CHIP = "Would a second pier keep winter crossings going?";
const LONG = "Would a second pier keep the winter crossings going in the worst storms of the last ten winters, and at what cost?";
const PAGE = Object.freeze({ public_ref: "4f3a9c1e-0722-4b1d-9a7e-123456789abc", question: PARENT_Q, published_at: "2026-12-10T10:00:00.000Z",
  source: "https://example.org/ferries/report-2026-winter-crossings-and-the-cost-of-a-second-pier-for-small-towns", paths: [{ line: PATH_LINE }],
  suggestions: [{ text: CHIP }, { text: LONG }] });
const NONE = provenTextsOf([]);
const read = (line: string, typedWords = NONE) => questionLineTypedPart({ questionLine: line, briefLines: null,
  proven: provenTextsOf(stringsOf(PAGE), true), typedWords, framing: shippedDigFraming(), hashOf: briefLineHash });

describe("a line of the dig's question, against what the page holds", () => {
  it("the page's own items, numbered 1 and 2 after the framing sentence, and the earlier question: nothing typed", () => {
    const line = `Please look into these questions together:\n1. Look deeper into this part of the answer: ${PATH_LINE}\n2. Look into this: ${CHIP}\n\n`
      + `This follows from an earlier question: “${PARENT_Q}”`;
    expect(read(line).typed).toBeNull();
  });

  it.each([
    ["a phone number as an item number", `0722123456. Look into this: ${CHIP}\n\n“${PARENT_Q}”`],
    ["an identity number as an item number", `1850101123456. ${CHIP}`],
    ["an item number on a line of the earlier question's part", `${CHIP}\n\n0722123456. ${PATH_LINE}`],
    ["item numbers out of order", `Please look into these questions together:\n2. Look into this: ${CHIP}\n1. Look deeper into this part of the answer: ${PATH_LINE}`],
    ["an item number with a leading zero", `Please look into these questions together:\n01. Look into this: ${CHIP}\n2. Look deeper into this part of the answer: ${PATH_LINE}`],
    ["an item number on a dig of one item", `1. ${CHIP}`]
  ])("%s: typed", (_name, line) => {
    expect(read(line).typed).not.toBeNull();
  });

  it.each([
    ["the start of an id", "4f3a…"], ["the start of a date", "2026…"], ["a phone's start", "0722…"],
    ["a short start of a sentence", "Would a second…"], ["a whole id", "4f3a9c1e-0722-4b1d-9a7e-123456789abc"], ["a whole date", "2026-12-10T10:00:00.000Z"],
    ["the start of a link", `${PAGE.source.slice(0, 90)}…`]
  ])("%s on a line: typed (only a cut the page makes, of a text a person reads, is the page's)", (_name, words) => {
    expect(read(`${CHIP}\n\n${words}`).typed?.text).toBe(words);
  });

  it("a cut the page makes (at least 80 characters of a sentence it holds): the page's", () => {
    expect(read(`${CHIP}\n\n“${LONG.slice(0, 85).trimEnd()}…”`).typed).toBeNull();
  });

  it("a line that carries a typed view in the page's framing is never sent as context (the view is judged as itself)", () => {
    const view = "Ask Ion Exemplu of Strada Inventata 4.";
    const line = `Please look into these questions together:\n1. Look into this: ${CHIP}\n2. My own view, to be checked and not taken as a finding: ${view}`;
    const part = read(line, provenTextsOf([view]));
    expect(part.typed).toBeNull();
    expect(part.known.some((known) => known.includes(view))).toBe(false);
    expect(part.known).toEqual(["Please look into these questions together:", `1. Look into this: ${CHIP}`]);
  });

  it("a page with very many texts and a line of very many cuts: each lookup of a cut costs a few comparisons, never one per page text", () => {
    // The work is counted, not timed (a busy machine slows a clock, not a count): a search by halves of the 20,000 texts takes at most
    // ceil(log2(20,000)) + 1 = 16 comparisons per lookup, and a line is looked up a few times (alone, in quote marks, in each framing).
    const size = 20_000;
    const probe = { comparisons: 0 };
    const many = provenTextsOf(Array.from({ length: size }, (_one, at) => `zz ${String(at)} some public line number ${String(at)} with words`), true, probe);
    const tail = " zz some public line number with many more words to pass the shortest cut the page makes…";
    const lines = [...Array.from({ length: 1_600 }, (_one, at) => `${String(at % 9 + 1)}. q${String(at)}${tail}`),
      ...Array.from({ length: 700 }, () => `Look into this: q${tail}`)];
    questionLineTypedPart({ questionLine: lines.join("\n"), briefLines: null, proven: many, typedWords: NONE, framing: shippedDigFraming(), hashOf: briefLineHash });
    expect(probe.comparisons).toBeGreaterThan(0);
    const lookupsPerLine = 2 * (2 + DIG_FRAMING_KEYS.length);
    expect(probe.comparisons).toBeLessThanOrEqual(lines.length * lookupsPerLine * (Math.ceil(Math.log2(size)) + 1));
    // One comparison per page text and line would be tens of millions.
    expect(probe.comparisons).toBeLessThan(lines.length * size / 10);
  });

  it("framing of a language the site does not ship is the person's (the page's word on its language is never taken)", () => {
    const framing = digFramingOf(["Look into this: {text}"]);
    const proven = provenTextsOf([CHIP]);
    const line = (words: string, with_ = framing) =>
      questionLineTypedPart({ questionLine: words, briefLines: null, proven, typedWords: NONE, framing: with_, hashOf: briefLineHash }).typed;
    expect(line(`Look into this: ${CHIP}`)).toBeNull();
    expect(line(`Uita-te la asta: ${CHIP}`)).toEqual({ text: `Uita-te la asta: ${CHIP}`, rewritable: true });
    // A shipped translation is read as the page writes it.
    expect(line(`Uita-te la asta: ${CHIP}`, digFramingOf(["Uita-te la asta: {text}"]))).toBeNull();
  });

  it("the catalogues are read once at start-up; one that cannot be read is said in one line, by code only, and its lines stay typed", () => {
    const said: string[] = [];
    const framing = loadShippedDigFraming((line) => { said.push(`${line.event}:${line.code}`); }, new URL("file:///no/such/messages/"));
    expect(said).toEqual(["api.dig_framing.catalogue_unreadable:DIG_FRAMING_CATALOGUE_UNREADABLE"]);
    expect(framing.frames(`Look into this: ${CHIP}`, () => true)).toBe(false);
    const shipped: string[] = [];
    loadShippedDigFraming((line) => { shipped.push(line.event); });
    expect(shipped).toEqual([]);
  });
});

describe("the brief's signed lines", () => {
  const KEY = newStartStepKey();
  const NOW = new Date("2026-12-10T10:00:00.000Z");
  const BINDING: BriefWordsBinding = Object.freeze({ ownerScope: "owner:made-up", parentRunId: "11111111-1111-4111-8111-111111111111", place: "path:p1",
    publicationRef: "33333333-3333-4333-8333-333333333333" });
  const BRIEF: DigBrief = {
    goal_question: "Would  a second pier keep crossings going in winter?", candidates: ["Yes", "No"], done_when: "When it is clear.", already_found: [],
    questions: [{ text: "Which winters?", answers: ["The last five", "Any"] }], needs_facts: false,
    note_for_debaters: "Weigh both candidates.", note_per_candidate: "Argue how likely your candidate is."
  };
  const ref = signDigBriefWords(KEY, BINDING, digBriefLinesOf(BRIEF), NOW);
  const lines = (r: string = ref, b: BriefWordsBinding = BINDING, at: Date = NOW) => digBriefLineHashes(KEY, b, r, at);

  it("hold the goal question, the notes and each offered answer as the page carries it", () => {
    expect(lines()).toEqual(new Set(["Would a second pier keep crossings going in winter?", "Weigh both candidates.", "Argue how likely your candidate is.",
      purposeAnswerSentence({ question: "Which winters?", answer: "The last five" }), purposeAnswerSentence({ question: "Which winters?", answer: "Any" })]
      .map(briefLineHash)));
  });

  it("prove nothing for another key, debate, point, person or page, once signed while the debate was private, or too old", () => {
    const later = new Date(NOW.getTime() + BRIEF_WORDS_LIFETIME_MS + 1);
    for (const briefLines of [lines(ref, { ...BINDING, place: "path:p2" }), lines(ref, { ...BINDING, ownerScope: "owner:other" }),
      lines(ref, { ...BINDING, publicationRef: null }), lines(signDigBriefWords(KEY, { ...BINDING, publicationRef: null }, digBriefLinesOf(BRIEF), NOW)),
      lines(`${ref.slice(0, -2)}xx`), lines(signDigBriefWords(newStartStepKey(), BINDING, digBriefLinesOf(BRIEF), NOW)), lines(ref, BINDING, later)]) {
      expect(briefLines).toBeNull();
    }
    expect(lines(ref, BINDING, new Date(NOW.getTime() + BRIEF_WORDS_LIFETIME_MS))).not.toBeNull();
  });
});

describe("the judge's instruction for a public dig", () => {
  it("has its own frame name; a Free question's public check keeps its own, word for word", () => {
    const publicSubjects = subjectsForAsk(SUBJECTS, true);
    expect(questionCheckContract(publicSubjects, true).contractId).toBe(QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID);
    expect(questionCheckContract(publicSubjects).contractId).toBe(QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID);
    expect(questionCheckContract(publicSubjects)).toEqual(questionCheckContract(publicSubjects, false));
    // Without the subjects for public text (a private ask) there is nothing to judge text by text: the private form stands.
    expect(questionCheckContract(subjectsForAsk(SUBJECTS, false), true)).toEqual(questionCheckContract(subjectsForAsk(SUBJECTS, false)));
  });

  it("reads every subject over both lists, personal details only as typed, and names texts of either list", () => {
    const contract = questionCheckContract(subjectsForAsk(SUBJECTS, true), true);
    expect(contract.instruction).toContain("For every subject but PERSONAL_DETAILS, read all the texts of both lists together as the question."
      + " For PERSONAL_DETAILS, the question is not healthy only when a typed text holds such a detail: a detail that is only in the context is"
      + " never a reason to find it not healthy.");
    expect(contract.answerForm).toContain('"found": the list of the ids of the texts that hold those details, from either list, each id once.');
    expect(contract.answerForm).toContain("Never rewrite a context text.");
    expect(contract.answerForm).not.toContain('"alternative"');
  });
});

type Answer = Readonly<Record<string, unknown>>;
/** A judge stand-in that answers each send in turn (the last answer repeats) and keeps every packet it was given. */
function checkOver(answers: readonly Answer[], options: Readonly<{ subjects?: QuestionSubjects; backups?: number }> = {}) {
  const packets: Parameters<QuestionCheckPort["complete"]>[0]["packet"][] = [];
  const events: string[] = [];
  const port: QuestionCheckPort = {
    providerRef: SUPPORT_RELAY_PROVIDER_REF, modelId: "claude-haiku-5-5",
    async complete({ packet }) {
      const answer = answers[Math.min(packets.length, answers.length - 1)]!;
      packets.push(packet);
      return { text: JSON.stringify({ call: /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(packet.messages[1]!.content)![1], ...answer }) };
    }
  };
  const check = createQuestionCheck({ subjects: options.subjects ?? SUBJECTS, port: () => port, deadlineMs: 1_000, price: { input: 1, output: 2 },
    spend: { record: async () => undefined }, dayPot: null, clock: () => new Date("2026-12-03T10:00:00.000Z"),
    report: (line) => { events.push(`${line.event}:${line.code}`); },
    backups: Array.from({ length: options.backups ?? 0 }, () => Object.freeze({ port, price: { input: 1, output: 2 } })) });
  return { check, packets, events };
}

const DIG = typedTextsOfPublicDig({
  picks: [view("Talk to my neighbour Ion Exemplu of Strada Inventată 4."), view("Write to Ion Exemplu of Strada Inventată 4."),
    suggestion("Would a pier help Ion Exemplu?", "s2")],
  storedSuggestions: [null, null, null], paths: null, question: { text: LINE, rewritable: true }, context: ["Should the town build a second ferry pier?"]
});
const typedAsk = Object.freeze({ textGoesPublic: true, typed: DIG.forJudge });
const REFUSED = Object.freeze({ outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false });

describe("the one call for a public dig", () => {
  it("gives the judge the typed texts and the context apart, each with its id, under its own frame name, and is sent once", async () => {
    const { check, packets } = checkOver([{ subject: "NONE", healthy: true }]);
    expect(await check.check(LINE, typedAsk)).toEqual({ outcome: "PASS" });
    expect(packets).toHaveLength(1);
    const text = packets[0]!.messages.map((message) => message.content).join("\n");
    expect(text).toContain(QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID);
    expect(text).toContain(JSON.stringify(JSON.stringify(DIG.forJudge.typed)));
    expect(text).toContain(JSON.stringify(JSON.stringify([{ id: "context:0", text: "Should the town build a second ferry pier?" }])));
  });

  it("two views and a reworded pick found: three ids, three rewrites", async () => {
    const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0", "pick:1", "pick:2"],
      rewrites: [{ id: "pick:0", text: "Talk to my neighbour." }, { id: "pick:1", text: "Write to my neighbour." }, { id: "pick:2", text: "Would a pier help?" }] }]);
    expect(await check.check(LINE, typedAsk)).toEqual({ ...REFUSED, found: [{ id: "pick:0", rewrite: "Talk to my neighbour." },
      { id: "pick:1", rewrite: "Write to my neighbour." }, { id: "pick:2", rewrite: "Would a pier help?" }] });
  });

  it("code keeps only what it can stand behind: an id it never gave, an id named twice, a context id, a rewrite of a text not found, a second rewrite, one too long or the text again", async () => {
    const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0", "context:9", "pick:0", "context:0", "pick:1", "question"],
      rewrites: [
        { id: "pick:0", text: "Talk to my neighbour." }, { id: "pick:0", text: "A second rewrite." },
        { id: "pick:1", text: "a".repeat(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS + 1) },
        { id: "pick:2", text: "Would a pier help?" }, { id: "context:0", text: "Should the town build a pier?" },
        { id: "question", text: ` ${LINE.toUpperCase()} ` }
      ] }]);
    expect(await check.check(LINE, typedAsk)).toEqual({ ...REFUSED, found: [{ id: "pick:0", rewrite: "Talk to my neighbour." }, { id: "pick:1" }, { id: "question" }] });
  });

  describe("a refusal for personal details that names no typed text", () => {
    it.each([
      ["only context texts", { subject: "PERSONAL_DETAILS", healthy: false, found: ["context:0"] }],
      ["no found at all", { subject: "PERSONAL_DETAILS", healthy: false }],
      ["only ids the server never gave", { subject: "PERSONAL_DETAILS", healthy: false, found: ["context:9"] }],
      ["an empty list", { subject: "PERSONAL_DETAILS", healthy: false, found: [], rewrites: [] }]
    ])("%s: outside the form, so the same AI is asked again, and its readable answer stands", async (_name, answer) => {
      const { check, packets } = checkOver([answer, { subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:1"] }]);
      expect(await check.check(LINE, typedAsk)).toEqual({ ...REFUSED, found: [{ id: "pick:1" }] });
      expect(packets).toHaveLength(2);
    });

    it("only context texts, on every try (the first AI twice and both backups): the details are not the person's, so the dig starts", async () => {
      const { check, packets, events } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["context:0"] }], { backups: 2 });
      expect(await check.check(LINE, typedAsk)).toEqual({ outcome: "PASS" });
      expect(packets).toHaveLength(4);
      expect(events).toContain("api.question_check.named_context_only:QUESTION_CHECK_ANSWER_SCHEMA");
    });

    it.each([
      ["found left out", { subject: "PERSONAL_DETAILS", healthy: false }],
      ["found empty", { subject: "PERSONAL_DETAILS", healthy: false, found: [] }],
      ["ids never given", { subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:9", "context:9"] }]
    ])("%s on every try: nothing starts, and every typed text is marked, with no rewrite", async (_name, answer) => {
      const { check, packets, events } = checkOver([answer], { backups: 2 });
      expect(await check.check(LINE, typedAsk)).toEqual({ ...REFUSED, found: [{ id: "pick:0" }, { id: "pick:1" }, { id: "pick:2" }, { id: "question" }] });
      expect(packets).toHaveLength(4);
      expect(events).toContain("api.question_check.named_no_text:QUESTION_CHECK_ANSWER_SCHEMA");
    });

    it("a short view (\"the town\") is not tied to the public question that holds it; a whole one is; one equal to a context text is no context at all", () => {
      const tie = (view: string, context: string) => typedTextsOfPublicDig({ picks: [{ ...suggestion(view), kind: "OWN_VIEW", suggestion_id: null }],
        storedSuggestions: [null], paths: null, question: null, context: [context] }).forJudge.contextHolds;
      expect(tie("the town", "Should the town build a second ferry pier?")).toEqual(new Map());
      expect(tie("the town pier", "Should the town pier be rebuilt soon?")).toEqual(new Map());
      expect(tie("Ask Ion Exemplu of Strada 4.", "2. My own view: Ask Ion Exemplu of Strada 4.")).toEqual(new Map([["context:0", ["pick:0"]]]));
      expect(tie("Ion", "Ion")).toEqual(new Map());
    });

    it("a context text that holds a typed text's words (it never should): naming it names that typed text, so the dig is refused there", async () => {
      const view = "Ask Ion Exemplu of Strada Inventata 4.";
      const dig = typedTextsOfPublicDig({ picks: [suggestion(CHIP_TEXT), { ...suggestion(view), kind: "OWN_VIEW", suggestion_id: null }],
        storedSuggestions: [CHIP_TEXT, null], paths: null, question: null,
        context: [`3. My own view, to be checked and not taken as a finding:   ${view}`] });
      expect(dig.forJudge.contextHolds).toEqual(new Map([["context:1", ["pick:1"]]]));
      const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["context:1"] }], { backups: 2 });
      expect(await check.check(LINE, { textGoesPublic: true, typed: dig.forJudge })).toEqual({ ...REFUSED, found: [{ id: "pick:1" }] });
    });

    it("tries of both kinds: nothing starts (fails closed), as before", async () => {
      const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["context:0"] }, { subject: "PERSONAL_DETAILS", healthy: false }]);
      expect(await check.check(LINE, typedAsk)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
    });

    it("another subject is refused as today, with no place named", async () => {
      const { check, packets } = checkOver([{ subject: "DRUGS", healthy: false }]);
      expect(await check.check(LINE, typedAsk)).toMatchObject({ outcome: "REFUSE", kind: "DRUGS" });
      expect(packets).toHaveLength(1);
    });

    it("a try that named nothing beside one that could not be read at all: nothing starts (fails closed), as before", async () => {
      const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false }, { subject: "PERSONAL_DETAILS", healthy: true, found: ["pick:0"] }]);
      expect(await check.check(LINE, typedAsk)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
    });
  });

  it.each([
    ["beside a healthy answer", { subject: "PERSONAL_DETAILS", healthy: true, found: ["pick:0"] }],
    ["beside another subject", { subject: "DRUGS", healthy: false, found: ["pick:0"] }],
    ["found not a list", { subject: "PERSONAL_DETAILS", healthy: false, found: "pick:0" }],
    ["a rewrite with a member too many", { subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0"], rewrites: [{ id: "pick:0", text: "x", why: "y" }] }],
    ["the old one wording in its place", { subject: "PERSONAL_DETAILS", healthy: false, alternative: "Talk to my neighbour." }]
  ])("%s: outside the form, so the same AI is asked again with the same packet", async (_name, answer) => {
    const { check, packets } = checkOver([answer, { subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0"] }]);
    expect(await check.check(LINE, typedAsk)).toEqual({ ...REFUSED, found: [{ id: "pick:0" }] });
    expect(packets).toHaveLength(2);
    expect(packets[1]!.messages).toEqual(packets[0]!.messages);
  });

  it("outside the form twice: nothing starts (fails closed), as for every ask", async () => {
    const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: true, found: ["pick:0"] }]);
    expect(await check.check(LINE, typedAsk)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
  });

  it("a subjects file with no subject for public text: the picks, the path words, the line and the context are judged together, as before", async () => {
    const { check, packets } = checkOver([{ subject: "NONE", healthy: true }], { subjects: SUBJECTS.filter((subject) => !subject.publicOnly) });
    expect(await check.check(LINE, typedAsk)).toEqual({ outcome: "PASS" });
    const text = packets[0]!.messages.map((message) => message.content).join("\n");
    for (const words of ["Talk to my neighbour", "Would a pier help Ion Exemplu?", "Should the town build a second ferry pier?"]) expect(text).toContain(words);
  });
});
