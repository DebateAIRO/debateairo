// tests/unit/question-check-typed-texts.test.ts
// Before a dig on a public debate starts, the question check reads what the person typed apart from what they did not write. Which texts
// are typed is decided on the server (typedTextsOfPublicDig, questionLineTypedPart); the judge, in the same one call, names each text it
// finds details in that could identify a person, by the id the server gave it, with a proposed rewrite of each typed one; code keeps only
// what it can stand behind. The dig's question lines here are the page's own (lib/v4/publicPage.ts publicDigAsk, with the shipped
// catalogues). No real AI judges anything here: the judge is a stand-in.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { purposeAnswerSentence, QUESTION_CHECK_ALTERNATIVE_MAX_CHARS, type DigBrief, type DigPick, type DigSuggestion } from "@debateai/contract";
import {
  BRIEF_WORDS_LIFETIME_MS, briefLineHash, digBriefLineHashes, newStartStepKey, signDigBriefWords, type BriefWordsBinding
} from "../../apps/api/src/start-step/signing.js";
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import { digFramingOf, shippedDigFraming } from "../../apps/api/src/question-check/dig-framing.js";
import {
  QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID, QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID, questionCheckContract
} from "../../apps/api/src/question-check/instruction.js";
import { readQuestionSubjects, subjectsForAsk, type QuestionSubjects } from "../../apps/api/src/question-check/subjects.js";
import type { QuestionCheckPort } from "../../apps/api/src/question-check/transport.js";
import {
  digBriefLinesOf, provenTextsOf, questionLineTypedPart, stringsOf, typedTextsOfPublicDig
} from "../../apps/api/src/question-check/typed-texts.js";
import { SUPPORT_RELAY_PROVIDER_REF } from "../../apps/api/src/support/model.js";
import { publicDigAsk } from "../../apps/ui/lib/v4/publicPage.js";
import type { DigBriefChoice } from "../../apps/ui/lib/v4/types.js";

const SUBJECTS = readQuestionSubjects();
const view = (text: string): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place: "path:b1", text });
const suggestion = (text: string, id = "s1"): DigPick => ({ kind: "UNDOCUMENTED", suggestion_id: id, place: "path:b1", text });
const LINE = "Should the town build a second ferry pier? Dig: the winters.";
const catalogue = (locale: string) =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, `../../apps/ui/messages/${locale}/v4.json`), "utf8")) as Record<string, string>;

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
 * The dig's question line, as the page writes it. The public debate the person digs, as the server reads it: its question, a path's line and
 * the chips the page offers under it (any string the page holds proves a text the person did not type).
 */
const PARENT_Q = "Should the town build a second ferry pier?";
const PATH_LINE = "Winter crossings fail most years.";
const CHIP: DigSuggestion = { suggestion_id: "pub-1", kind: "UNDOCUMENTED", side: null, text: "Would a second pier keep winter crossings going?",
  places: ["path:p1"] };
const OTHER_CHIP: DigSuggestion = { ...CHIP, suggestion_id: "pub-2", text: "Do ferries run in ice at all?" };
const DEBATE = Object.freeze({ question: PARENT_Q, paths: [{ position_ref: "p1", line: PATH_LINE }],
  dig_suggestions: [{ position_ref: "p1", suggestions: [CHIP, OTHER_CHIP] }] });
const PATH = { ref: "p1", digRef: null, line: PATH_LINE, fate: "PARTLY_HELD" as const };

/** What the server decides for a dig on DEBATE, exactly as POST /v1/asks reads it (apps/api/src/index.ts askAsOwner). */
function serverReads(sent: Readonly<{ questionLine: string; parent: Readonly<{ picks?: readonly DigPick[] | undefined }> }>,
  briefLines: ReadonlySet<string> | null = null, debate: unknown = DEBATE) {
  const picks = sent.parent.picks ?? [];
  const publicTexts = provenTextsOf(stringsOf(debate));
  const proven = provenTextsOf([...stringsOf(debate), ...picks.map((pick) => pick.text)]);
  const question = questionLineTypedPart({ questionLine: sent.questionLine, briefLines, proven, framing: shippedDigFraming(), hashOf: briefLineHash });
  return typedTextsOfPublicDig({ picks, storedSuggestions: picks.map((pick) => (pick.suggestion_id !== null && publicTexts.has(pick.text) ? pick.text : null)),
    paths: null, question: question.typed, context: [PARENT_Q, ...question.known] }).forJudge.typed;
}
const ask = (locale: string, language: string, input: Partial<Parameters<typeof publicDigAsk>[0]> = {}) => publicDigAsk({ publicRef:
  "33333333-3333-4333-8333-333333333333", question: PARENT_Q, path: PATH, views: [], catalog: catalogue(locale), locale, language, ...input })!;

describe("a dig built only from the page and its chips, in the page's own words, in any shipped language: nothing is typed, no call", () => {
  it.each([["en", "en"], ["ro", "en"], ["de", "en"], ["fr", "fr"]])("two chips on a path, page %s, debate %s", (locale, language) => {
    const sent = ask(locale, language, { chips: [CHIP, OTHER_CHIP] });
    // The page's real line: framing sentences, the path's line and both chips, then the earlier question.
    expect(sent.questionLine).toContain(CHIP.text);
    expect(serverReads(sent)).toEqual([]);
  });

  it("a single chip off English: the line's first part is the chip itself", () => {
    const sent = ask("ro", "ro", { chips: [CHIP] });
    expect(sent.questionLine.split("\n\n")[0]).toContain(CHIP.text);
    expect(serverReads(sent)).toEqual([]);
  });

  it("a whole path dug with nothing picked (the brief came back empty: the point's own words, as they were)", () => {
    for (const [locale, language] of [["en", "en"], ["de", "de"]] as const) expect(serverReads(ask(locale, language, { whole: true }))).toEqual([]);
  });

  it("a chip on someone else's page that their page does not hold is the person's", () => {
    const sent = ask("en", "en", { chips: [{ ...CHIP, suggestion_id: "pub-9", text: "Is Ion Exemplu the ferry's captain?" }] });
    expect(serverReads(sent).map((one) => one.id)).toEqual(["pick:0"]);
  });
});

describe("any word the person added counts as typed, and only those words are named", () => {
  it("one view beside a chip: the view alone is typed (the line that carries it is the page's)", () => {
    const sent = ask("en", "en", { chips: [CHIP], views: ["Ask Ion Exemplu of Strada Inventată 4."] });
    expect(serverReads(sent)).toEqual([{ id: "pick:1", text: "Ask Ion Exemplu of Strada Inventată 4." }]);
  });

  it("one word added to the line itself: that line is typed", () => {
    const sent = ask("en", "en", { chips: [CHIP, OTHER_CHIP] });
    const added = { ...sent, questionLine: sent.questionLine.replace(CHIP.text, `${CHIP.text} Ion`) };
    expect(serverReads(added)).toEqual([{ id: "question", text: `2. Look into this: ${CHIP.text} Ion` }]);
  });

  it("the page's quote marks around words the page does not hold, or a cut of them with words after it: typed", () => {
    const sent = ask("ro", "ro", { chips: [CHIP] });
    for (const tail of ["“Should Ion Exemplu sell the ferry?”", "“Should the town…” Ion lives at Strada 4"]) {
      expect(serverReads({ ...sent, questionLine: `${sent.questionLine.split("\n\n")[0]}\n\n${tail}` }).map((one) => one.text)).toEqual([tail]);
    }
  });

  it("framing of a language the site does not ship is the person's (the page's word on its language is never taken)", () => {
    const framing = digFramingOf(["Look into this: {text}"]);
    const proven = provenTextsOf([CHIP.text]);
    const read = (line: string) => questionLineTypedPart({ questionLine: line, briefLines: null, proven, framing, hashOf: briefLineHash }).typed;
    expect(read(`Look into this: ${CHIP.text}`)).toBeNull();
    expect(read(`Uita-te la asta: ${CHIP.text}`)).toEqual({ text: `Uita-te la asta: ${CHIP.text}`, rewritable: true });
    // A shipped translation is read as the page writes it.
    const translated = digFramingOf(["Uita-te la asta: {text}"]);
    expect(questionLineTypedPart({ questionLine: `Uita-te la asta: ${CHIP.text}`, briefLines: null, proven, framing: translated, hashOf: briefLineHash }).typed)
      .toBeNull();
  });
});

describe("a dig started from its brief: the brief's lines the server signed, kept as they were, are not the person's", () => {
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
  /** The brief's Start as V4DigBrief sends it (the question as the person left it, the answers chosen or typed, the note for one path). */
  const choice = (question: string, answer: string, other = false): DigBriefChoice => ({ question, answers: [{ question: "Which winters?", answer }],
    note: BRIEF.note_for_debaters, ownWords: [...(question === BRIEF.goal_question ? [] : [question]), ...(other ? [answer] : [])] });

  it("the brief's question and an offered answer, untouched, on the page's real line: nothing typed", () => {
    for (const [locale, language] of [["en", "en"], ["ro", "ro"]] as const) {
      expect(serverReads(ask(locale, language, { whole: true, brief: choice(BRIEF.goal_question, "The last five") }), lines())).toEqual([]);
    }
  });

  it("the question edited by one character: the person's, and a rewrite of it can go back in its box", () => {
    const sent = ask("en", "en", { whole: true, brief: choice("Would a second pier keep crossings going in winter!", "Any") });
    expect(serverReads(sent, lines())).toEqual([{ id: "question", text: "Would a second pier keep crossings going in winter!" }]);
    const part = questionLineTypedPart({ questionLine: sent.questionLine, briefLines: lines(), proven: provenTextsOf(stringsOf(DEBATE)),
      framing: shippedDigFraming(), hashOf: briefLineHash });
    expect(part.typed?.rewritable).toBe(true);
  });

  it("an answer typed under \"Other…\": that sentence alone is the person's, and no rewrite of it has a box to go in", () => {
    const sent = ask("en", "en", { whole: true, brief: choice(BRIEF.goal_question, "Ion Exemplu's winters", true) });
    const sentence = purposeAnswerSentence({ question: "Which winters?", answer: "Ion Exemplu's winters" });
    expect(serverReads(sent, lines())).toEqual([{ id: "question", text: sentence }]);
  });

  it("a reference of another key, debate, point, person or page, signed while the debate was private, too old, or none: all the person's", () => {
    const sent = ask("en", "en", { whole: true, brief: choice(BRIEF.goal_question, "Any") });
    const later = new Date(NOW.getTime() + BRIEF_WORDS_LIFETIME_MS + 1);
    for (const briefLines of [lines(ref, { ...BINDING, place: "path:p2" }), lines(ref, { ...BINDING, ownerScope: "owner:other" }),
      lines(ref, { ...BINDING, publicationRef: null }), lines(signDigBriefWords(KEY, { ...BINDING, publicationRef: null }, digBriefLinesOf(BRIEF), NOW)),
      lines(`${ref.slice(0, -2)}xx`), lines(signDigBriefWords(newStartStepKey(), BINDING, digBriefLinesOf(BRIEF), NOW)), lines(ref, BINDING, later)]) {
      expect(briefLines).toBeNull();
      expect(serverReads(sent, briefLines).map((one) => one.id)).toEqual(["question"]);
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
