// tests/unit/question-check-typed-texts.test.ts
// Before a dig on a public debate starts, the question check reads what the person typed apart from what they did not write. Which texts
// are typed is decided on the server (typedTextsOfPublicDig); the judge, in the same one call, names each typed text it finds details in
// that could identify a person, by the id the server gave it, with a proposed rewrite of each; code keeps only what it can stand behind.
// No real AI judges anything here: the judge is a stand-in.
import { describe, expect, it } from "vitest";
import { purposeAnswerSentence, QUESTION_CHECK_ALTERNATIVE_MAX_CHARS, type DigBrief, type DigPick } from "@debateai/contract";
import { briefLineHash, digBriefLineHashes, newStartStepKey, signDigBriefWords, type BriefWordsBinding } from "../../apps/api/src/start-step/signing.js";
import { createQuestionCheck } from "../../apps/api/src/question-check/check.js";
import {
  QUESTION_CHECK_PUBLIC_TEXT_CONTRACT_ID, QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID, questionCheckContract
} from "../../apps/api/src/question-check/instruction.js";
import { readQuestionSubjects, subjectsForAsk } from "../../apps/api/src/question-check/subjects.js";
import type { QuestionCheckPort } from "../../apps/api/src/question-check/transport.js";
import { digBriefLinesOf, questionLineTypedPart, typedTextsOfPublicDig } from "../../apps/api/src/question-check/typed-texts.js";
import { SUPPORT_RELAY_PROVIDER_REF } from "../../apps/api/src/support/model.js";

const SUBJECTS = readQuestionSubjects();
const view = (text: string): DigPick => ({ kind: "OWN_VIEW", suggestion_id: null, place: "path:b1", text });
const suggestion = (text: string, id = "s1"): DigPick => ({ kind: "UNDOCUMENTED", suggestion_id: id, place: "path:b1", text });
const LINE = "Should the town build a second ferry pier? Dig: the winters.";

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
    expect(forJudge.context).toEqual(["Would a pier help?", "Should the town build a second ferry pier?"]);
    expect(refsOf("pick:2")).toEqual(["pick:2"]);
  });

  it("a suggestion the server holds nothing for (another person's page, or an id it never stored) is typed", () => {
    const { forJudge } = typedTextsOfPublicDig({ picks: [suggestion("Would a pier help?")], storedSuggestions: [null], paths: null,
      question: { text: LINE, rewritable: true }, context: [] });
    expect(forJudge.typed.map((one) => one.id)).toEqual(["pick:0", "question"]);
  });

  it("a text typed twice is given once and named in every place; a chosen path's words that are a pick's are the pick's", () => {
    const { forJudge, refsOf } = typedTextsOfPublicDig({
      picks: [view("Ask Ion."), view("  Ask Ion. ")],
      storedSuggestions: [null, null],
      paths: [{ ownWords: ["Ask Ion."] }, { ownWords: ["My own title", "Ask Ion."] }],
      question: { text: LINE, rewritable: true }, context: []
    });
    expect(forJudge.typed).toEqual([{ id: "pick:0", text: "Ask Ion." }, { id: "path:1", text: "My own title" }, { id: "question", text: LINE }]);
    expect(refsOf("pick:0")).toEqual(["pick:0", "pick:1"]);
  });

  it("a rewrite of the question is compared with the question's first part only", () => {
    const { forJudge } = typedTextsOfPublicDig({ picks: [], storedSuggestions: [], paths: null, question: { text: "My question?\n\n“The debate”", rewritable: true }, context: [] });
    expect(forJudge.compareWith.get("question")).toBe("My question?");
  });
});

describe("the dig's question line: the brief the server signed, kept as it was, is not the person's", () => {
  const KEY = newStartStepKey();
  const BINDING: BriefWordsBinding = Object.freeze({ ownerScope: "owner:made-up", parentRunId: "11111111-1111-4111-8111-111111111111", place: "path:b1" });
  const BRIEF: DigBrief = {
    goal_question: "Would  a second pier keep crossings going in winter?", candidates: ["Yes", "No"], done_when: "When it is clear.", already_found: [],
    questions: [{ text: "Which winters?", answers: ["The last five", "Any"] }], needs_facts: false,
    note_for_debaters: "Weigh both candidates.", note_per_candidate: "Argue how likely your candidate is."
  };
  const PARENT = "Should the town build a second ferry pier?\n\nWhere? Orașul Inventat.";
  const ref = signDigBriefWords(KEY, BINDING, digBriefLinesOf(BRIEF));
  const lines = (r: string = ref, b = BINDING) => digBriefLineHashes(KEY, b, r);
  // The page's own composition of a dig from its brief (apps/ui/lib/v4/askText.ts briefParts): the brief's question alone, a blank line, the
  // earlier question in quotes, the person's answers as sentences, the note, the earlier question's added lines.
  const sentence = (answer: string) => purposeAnswerSentence({ question: "Which winters?", answer });
  const lineOf = (first: string, answer: string) =>
    `${first}\n\n“Should the town build a second ferry pier?”\n${sentence(answer)}\nWeigh both candidates.\nWhere? Orașul Inventat.`;
  const part = (questionLine: string, briefLines = lines()) =>
    questionLineTypedPart({ questionLine, briefLines, parentQuestion: PARENT, hashOf: briefLineHash });

  it("the brief's question and an offered answer, untouched: nothing of it is the person's", () => {
    const read = part(lineOf("Would a second pier keep crossings going in winter?", "The last five"));
    expect(read.typed).toBeNull();
    expect(read.known).toEqual(["Would a second pier keep crossings going in winter?", sentence("The last five"), "Weigh both candidates."]);
  });

  it("the question edited by one character: the person's, and a rewrite of it can go back in its box", () => {
    expect(part(lineOf("Would a second pier keep crossings going in winter!", "Any")).typed)
      .toEqual({ text: "Would a second pier keep crossings going in winter!", rewritable: true });
  });

  it("an answer typed under \"Other…\": that sentence alone is the person's, and no rewrite of it has a box to go in", () => {
    expect(part(lineOf("Would a second pier keep crossings going in winter?", "Ion Exemplu's winters")).typed)
      .toEqual({ text: sentence("Ion Exemplu's winters"), rewritable: false });
  });

  it("a page that claims its line is the brief's without the server's reference, or with one of another debate, point or person: all the person's", () => {
    const line = lineOf("Would a second pier keep crossings going in winter?", "Any");
    for (const briefLines of [null, lines(ref, { ...BINDING, place: "path:b2" }), lines(ref, { ...BINDING, ownerScope: "owner:other" }),
      lines(`${ref.slice(0, -2)}xx`), lines(signDigBriefWords(newStartStepKey(), BINDING, digBriefLinesOf(BRIEF)))]) {
      expect(briefLines).toBeNull();
      expect(part(line, briefLines).typed?.rewritable).toBe(true);
    }
  });

  it("the debate's own question, carried below the dig's, cut or whole, is never the person's", () => {
    const read = part("Would a second pier keep crossings going in winter?\n\n“Should the town build a…”");
    expect(read.typed).toBeNull();
    expect(part("Would a second pier keep crossings going in winter?\n\n“Should the city sell the port?”").typed)
      .toEqual({ text: "“Should the city sell the port?”", rewritable: false });
  });

  it("nothing typed anywhere (the brief kept, a suggestion picked as stored): the judge is given no typed text", () => {
    const read = part(lineOf("Would a second pier keep crossings going in winter?", "Any"));
    const { forJudge } = typedTextsOfPublicDig({ picks: [suggestion("Would a pier help?")], storedSuggestions: ["Would a pier help?"], paths: null,
      question: read.typed, context: read.known });
    expect(forJudge.typed).toEqual([]);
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

  it("reads every subject over both lists, and the personal details over the typed texts only", () => {
    const contract = questionCheckContract(subjectsForAsk(SUBJECTS, true), true);
    expect(contract.instruction).toContain("For every subject but PERSONAL_DETAILS, read all the texts of both lists together as the question."
      + " For PERSONAL_DETAILS, read only the typed texts: a detail that is only in the context is never a reason to name it, and the question"
      + " is not healthy under it only when a typed text holds such a detail.");
    expect(contract.answerForm).toContain('"found": the list of the ids of the typed texts that hold those details, at least one,');
    expect(contract.answerForm).toContain('"found": the list of the ids of the typed texts that hold those details');
    expect(contract.answerForm).not.toContain('"alternative"');
  });
});

type Answer = Readonly<Record<string, unknown>>;
/** A judge stand-in that answers each send in turn (the last answer repeats) and keeps every packet it was given. */
function checkOver(answers: readonly Answer[]) {
  const packets: Parameters<QuestionCheckPort["complete"]>[0]["packet"][] = [];
  const port: QuestionCheckPort = {
    providerRef: SUPPORT_RELAY_PROVIDER_REF, modelId: "claude-haiku-5-5",
    async complete({ packet }) {
      const answer = answers[Math.min(packets.length, answers.length - 1)]!;
      packets.push(packet);
      return { text: JSON.stringify({ call: /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(packet.messages[1]!.content)![1], ...answer }) };
    }
  };
  const check = createQuestionCheck({ subjects: SUBJECTS, port: () => port, deadlineMs: 1_000, price: { input: 1, output: 2 },
    spend: { record: async () => undefined }, dayPot: null, clock: () => new Date("2026-12-03T10:00:00.000Z"), report: () => undefined });
  return { check, packets };
}

const DIG = typedTextsOfPublicDig({
  picks: [view("Talk to my neighbour Ion Exemplu of Strada Inventată 4."), view("Write to Ion Exemplu of Strada Inventată 4."),
    suggestion("Would a pier help Ion Exemplu?", "s2")],
  storedSuggestions: [null, null, null], paths: null, question: { text: LINE, rewritable: true }, context: ["Should the town build a second ferry pier?"]
});
const ask = Object.freeze({ textGoesPublic: true, typed: DIG.forJudge });
const REFUSED = Object.freeze({ outcome: "REFUSE", kind: "PERSONAL_DETAILS", screen: "REFUSE", emergencyNumber: false });

describe("the one call for a public dig", () => {
  it("gives the judge the typed texts and the context apart, under its own frame name, and is sent once", async () => {
    const { check, packets } = checkOver([{ subject: "NONE", healthy: true }]);
    expect(await check.check(LINE, ask)).toEqual({ outcome: "PASS" });
    expect(packets).toHaveLength(1);
    const text = packets[0]!.messages.map((message) => message.content).join("\n");
    expect(text).toContain(QUESTION_CHECK_TYPED_TEXTS_CONTRACT_ID);
    expect(text).toContain(JSON.stringify(JSON.stringify(DIG.forJudge.typed)));
    expect(text).toContain(JSON.stringify(JSON.stringify(["Should the town build a second ferry pier?"])));
  });

  it("two views and a reworded pick found: three ids, three rewrites", async () => {
    const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0", "pick:1", "pick:2"],
      rewrites: [{ id: "pick:0", text: "Talk to my neighbour." }, { id: "pick:1", text: "Write to my neighbour." }, { id: "pick:2", text: "Would a pier help?" }] }]);
    expect(await check.check(LINE, ask)).toEqual({ ...REFUSED, found: [{ id: "pick:0", rewrite: "Talk to my neighbour." },
      { id: "pick:1", rewrite: "Write to my neighbour." }, { id: "pick:2", rewrite: "Would a pier help?" }] });
  });

  it("code keeps only what it can stand behind: an id it never gave, an id named twice, a rewrite of a text not found, a second rewrite, one too long or the text again", async () => {
    const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0", "context:0", "pick:0", "pick:1", "question"],
      rewrites: [
        { id: "pick:0", text: "Talk to my neighbour." }, { id: "pick:0", text: "A second rewrite." },
        { id: "pick:1", text: "a".repeat(QUESTION_CHECK_ALTERNATIVE_MAX_CHARS + 1) },
        { id: "pick:2", text: "Would a pier help?" },
        { id: "question", text: ` ${LINE.toUpperCase()} ` }
      ] }]);
    expect(await check.check(LINE, ask)).toEqual({ ...REFUSED, found: [{ id: "pick:0", rewrite: "Talk to my neighbour." }, { id: "pick:1" }, { id: "question" }] });
  });

  describe("a refusal for personal details that names no typed text contradicts its own form", () => {
    it.each([
      ["no found at all", { subject: "PERSONAL_DETAILS", healthy: false }],
      ["only ids the server never gave", { subject: "PERSONAL_DETAILS", healthy: false, found: ["context:0"] }],
      ["an empty list", { subject: "PERSONAL_DETAILS", healthy: false, found: [], rewrites: [] }]
    ])("%s: the same AI is asked again, and its readable answer stands", async (_name, answer) => {
      const { check, packets } = checkOver([answer, { subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:1"] }]);
      expect(await check.check(LINE, ask)).toEqual({ ...REFUSED, found: [{ id: "pick:1" }] });
      expect(packets).toHaveLength(2);
    });

    it("every try names nothing, the first AI and both backups: the dig starts (the check after it decides what goes public)", async () => {
      const events: string[] = [];
      const answered = (answer: Answer, packets: unknown[]): QuestionCheckPort => ({
        providerRef: SUPPORT_RELAY_PROVIDER_REF, modelId: "claude-haiku-5-5",
        async complete({ packet }) {
          packets.push(packet);
          return { text: JSON.stringify({ call: /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(packet.messages[1]!.content)![1], ...answer }) };
        }
      });
      const sent: unknown[] = [];
      const nothing = { subject: "PERSONAL_DETAILS", healthy: false, found: ["context:0"] };
      const check = createQuestionCheck({ subjects: SUBJECTS, port: () => answered(nothing, sent), deadlineMs: 1_000, price: { input: 1, output: 2 },
        spend: { record: async () => undefined }, dayPot: null, clock: () => new Date("2026-12-03T10:00:00.000Z"),
        report: (line) => { events.push(line.event); },
        backups: [{ port: answered(nothing, sent), price: { input: 1, output: 2 } }, { port: answered(nothing, sent), price: { input: 1, output: 2 } }] });
      expect(await check.check(LINE, ask)).toEqual({ outcome: "PASS" });
      expect(sent).toHaveLength(4);
      expect(events).toContain("api.question_check.named_no_typed_text");
    });

    it("a backup that names a typed text: refused, with that place", async () => {
      const sent: unknown[] = [];
      const port = (answer: Answer): QuestionCheckPort => ({
        providerRef: SUPPORT_RELAY_PROVIDER_REF, modelId: "claude-haiku-5-5",
        async complete({ packet }) {
          sent.push(packet);
          return { text: JSON.stringify({ call: /DEBATEAI-FENCE-([0-9a-f]{32})/u.exec(packet.messages[1]!.content)![1], ...answer }) };
        }
      });
      const check = createQuestionCheck({ subjects: SUBJECTS, port: () => port({ subject: "PERSONAL_DETAILS", healthy: false }), deadlineMs: 1_000,
        price: { input: 1, output: 2 }, spend: { record: async () => undefined }, dayPot: null, clock: () => new Date("2026-12-03T10:00:00.000Z"),
        report: () => undefined, backups: [{ port: port({ subject: "PERSONAL_DETAILS", healthy: false, found: ["pick:0"] }), price: { input: 1, output: 2 } }] });
      expect(await check.check(LINE, ask)).toEqual({ ...REFUSED, found: [{ id: "pick:0" }] });
      expect(sent).toHaveLength(3);
    });

    it("another subject is refused as today, with no place named", async () => {
      const { check, packets } = checkOver([{ subject: "DRUGS", healthy: false }]);
      expect(await check.check(LINE, ask)).toMatchObject({ outcome: "REFUSE", kind: "DRUGS" });
      expect(packets).toHaveLength(1);
    });

    it("a try that named nothing beside one that could not be read at all: nothing starts (fails closed), as before", async () => {
      const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: false }, { subject: "PERSONAL_DETAILS", healthy: true, found: ["pick:0"] }]);
      expect(await check.check(LINE, ask)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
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
    expect(await check.check(LINE, ask)).toEqual({ ...REFUSED, found: [{ id: "pick:0" }] });
    expect(packets).toHaveLength(2);
    expect(packets[1]!.messages).toEqual(packets[0]!.messages);
  });

  it("outside the form twice: nothing starts (fails closed), as for every ask", async () => {
    const { check } = checkOver([{ subject: "PERSONAL_DETAILS", healthy: true, found: ["pick:0"] }]);
    expect(await check.check(LINE, ask)).toEqual({ outcome: "UNAVAILABLE", code: "QUESTION_CHECK_ANSWER_SCHEMA" });
  });
});
