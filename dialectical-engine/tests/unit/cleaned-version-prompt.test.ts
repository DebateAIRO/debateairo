import { describe, expect, it } from "vitest";
import {
  CLEANED_VERSION_POLICY, CLEAN_CHECK_ANSWER_FORM, CLEAN_CHECK_INSTRUCTION, CLEAN_CHECK_WHYS, CLEAN_DETAIL_REASONS, CLEAN_PROPOSE_ANSWER_FORM, CLEAN_PROPOSE_INSTRUCTION, digCheckCallValue, framedCleanCheck,
  framedCleanProposal, readCleanCheck, readCleanProposal, standInsOf, type CleanCheckInput, type CleanProposeInput
} from "@debateai/judgement";
import { readPromptFrame } from "@debateai/providers";
import { PUBLICATION_CHECK_PERSONAL_DETAILS_LIMITS, PUBLICATION_CHECK_PERSONAL_DETAILS_RULE, PUBLICATION_CHECK_RULES_1_2 } from "../../apps/api/src/publication-check/policy.js";
import { materialOf } from "../../tools/clean-trial/stand-in.js";

const INPUT: CleanProposeInput = { language: "en-GB", question: "May Ana Pop stay?", refusedFor: ["PERSONAL"], known: [{ id: "d1", reason: "PRIVATE_PERSON", role: "NEIGHBOUR", forms: ["Eva Lup"] }],
  texts: [{ ref: "t1", text: "May Ana Pop stay?", mayGo: false }, { ref: "t2", text: "Ana Pop pays.", mayGo: true }],
  sources: [{ ref: "s1", pointer: "/answer/nodes/0/sources/0", kind: "ARGUMENTS", link: "https://a.example", texts: { quote: "Ana Pop said so." } }], refused: [{ ref: "t2", put: null, why: "WORDS_LOST" }] };
const CHECK: CleanCheckInput = { texts: [{ ref: "t2", text: "The tenant pays.", was: "Ana Pop pays." }], takenOut: [{ ref: "t3", words: "They are vermin.", before: "A.", after: null }], context: [{ ref: "t1", text: "May the tenant stay?" }] };
const packet = framedCleanProposal(INPUT);
const call = digCheckCallValue(packet)!;
const good = { call, outcome: "CLEANED", details: [{ id: "a", reason: "PRIVATE_PERSON", role: "TENANT", forms: ["Ana Pop"] }], replacements: [{ ref: "t2", edits: [{ words: "Ana Pop", detail: "a", form: 1 }] }], take_out: [], own_words: [], drop_sources: ["s1"] };
const read = (reply: unknown) => readCleanProposal(typeof reply === "string" ? reply : JSON.stringify(reply), packet, INPUT);

describe("the rules a debate is cleaned by", () => {
  it("are the ones it was refused by, word for word", () => {
    const rule = PUBLICATION_CHECK_PERSONAL_DETAILS_RULE.slice(PUBLICATION_CHECK_PERSONAL_DETAILS_RULE.indexOf("Never publish"));
    const limits = PUBLICATION_CHECK_PERSONAL_DETAILS_LIMITS.slice("The personal-details rule is ".length).replace(/ Answer UNSURE when .*$/u, "");
    for (const instruction of [CLEAN_PROPOSE_INSTRUCTION, CLEAN_CHECK_INSTRUCTION]) for (const text of [rule, limits, PUBLICATION_CHECK_RULES_1_2]) expect(instruction).toContain(text);
  });
  it("carry a version of their own wording, and name no company", () => {
    expect(CLEANED_VERSION_POLICY.propose).toMatch(/^publication\.debate-clean\.v1@[0-9a-f]{16}$/u);
    expect(CLEANED_VERSION_POLICY.check).toMatch(/^publication\.debate-clean-check\.v1@[0-9a-f]{16}$/u);
    expect(CLEAN_PROPOSE_INSTRUCTION + CLEAN_CHECK_INSTRUCTION).not.toMatch(/claude|anthropic|openai|gpt|deepseek/iu);
    for (const reason of CLEAN_DETAIL_REASONS) { expect(CLEAN_PROPOSE_INSTRUCTION).toContain(reason); expect(CLEAN_PROPOSE_ANSWER_FORM).toContain(`"${reason}"`); }
  });
});

describe("the check is asked in words for what code cannot tell", () => {
  it("one question for each reason it may give, and each reason is in its answer's form", () => {
    for (const why of CLEAN_CHECK_WHYS) { expect(CLEAN_CHECK_INSTRUCTION).toContain(`- ${why}: `); expect(CLEAN_CHECK_ANSWER_FORM).toContain(`"${why}"`); }
  });
  it.each([
    ["a claim gone with a name", /CLAIM_GONE: did something the debate says go together with a name: an act, an accusation, an opinion, a condition, a date or time of something that happened, an amount, a "not"\?/u],
    ["a claim that has a capital, as every noun has in German", /look like a name because they have capitals, as every noun has in German: "Lena Musterlich Betrug an der Bank ist bekannt" that became "Die Mieterin an der Bank ist bekannt" lost the accusation of fraud/u],
    ["a part of a name that is left", /a part of a name left beside the words that now stand there, such as a first name, a title or initials/u],
    ["a person lost", /how many people it is about/u],
    ["a stand-in that judges or is wrong", /WRONG_STAND_IN: does a word that now stands for somebody judge them, or give them a role or a relation the texts do not support/u],
    ["too much gone", /TOO_MUCH_GONE: did more go than the words that identify a private person\?/u],
    ["a person still recognisable", /Could a reader still recognise the private person from what remains/u],
    ["a question that asks nothing any more", /a question that no longer asks anything worth reading/u],
    ["a whole text taken out", /Judge also each entry of taken_out: a whole text that would no longer be on the page, with its words and the texts that stood around it/u]
  ])("%s", (_what, words) => { expect(CLEAN_CHECK_INSTRUCTION).toMatch(words); });
  it("the proposer is told what no detail may hold, and where nothing may stand", () => {
    for (const words of ["a date or a year (a birth date too), an amount, a count, an age, a public office", "a title, a first name or initials that stand beside it", "Never only the surname where a first name stands beside it, before or after", "nor in a list", "never the same word twice"]) expect(CLEAN_PROPOSE_INSTRUCTION).toContain(words);
  });
  it("is never told that a detail gone is no different claim", () => { expect(CLEAN_CHECK_INSTRUCTION).not.toMatch(/not a different claim/u); });
});

describe("a call", () => {
  it("carries the debate's texts only inside the fence, and no address of a source", () => {
    expect(readPromptFrame(packet).contractId).toBe("publication.debate-clean.v1");
    expect(packet.messages[0]!.content).not.toContain("Ana Pop");
    expect(packet.messages[1]!.content).not.toContain("a.example");
    expect(materialOf(packet)).toEqual({ stand_ins: standInsOf("en"), question: INPUT.question, refused_for: ["PERSONAL"], known: INPUT.known,
      texts: [{ ref: "t1", text: "May Ana Pop stay?" }, { ref: "t2", text: "Ana Pop pays.", may_go: true }], sources: [{ ref: "s1", quote: "Ana Pop said so." }], refused: INPUT.refused });
    expect(materialOf(framedCleanCheck(CHECK))).toEqual({ would_be_public: CHECK.texts, taken_out: CHECK.takenOut, context: CHECK.context });
  });
});

describe("a proposal's answer", () => {
  it("is taken in its form and as this call's own", () => { expect(read(good)).toMatchObject({ ok: true, reply: { outcome: "CLEANED" } }); });
  it.each([
    ["no JSON", "Sorry, I cannot.", "NO_FORM"], ["a key of its own", { ...good, note: "x" }, "NO_FORM"], ["another reason", { ...good, details: [{ ...good.details[0], reason: "OTHER" }] }, "NO_FORM"],
    ["a role that is not in the list", { ...good, details: [{ ...good.details[0], role: "THIEF" }] }, "NO_FORM"], ["a stand-in of its own", { ...good, replacements: [{ ref: "t2", edits: [{ words: "Ana Pop", detail: "a", form: "the thief" }] }] }, "NO_FORM"],
    ["words to put", { ...good, replacements: [{ ref: "t2", edits: [{ words: "Ana Pop", detail: "a", form: 1, put: "the thief" }] }] }, "NO_FORM"], ["one id for two details", { ...good, details: [good.details[0], good.details[0]] }, "NO_FORM"],
    ["a form longer than any name", { ...good, details: [{ ...good.details[0], forms: ["a".repeat(121)] }] }, "NO_FORM"], ["more forms than code will look for", { ...good, details: Array.from({ length: 9 }, (_, at) => ({ ...good.details[0], id: `a${String(at)}`, forms: Array.from({ length: 10 }, (_one, form) => `Ana ${String(form)}`) })) }, "NO_FORM"],
    ["more edits than code will make", { ...good, replacements: ["t1", "t2", "t3", "t4", "t5", "t6", "t7"].map((ref) => ({ ref, edits: Array.from({ length: 64 }, () => ({ words: "Ana Pop", detail: "a", form: 1 })) })) }, "NO_FORM"],
    ["an answer longer than any", { ...good, call: "a".repeat(60_001) }, "TOO_LONG"], ["a text changed and left to the person", { ...good, own_words: [{ ref: "t2", reason: "PRIVATE_PERSON" }] }, "UNKNOWN_REF"],
    ["a whole new text", { ...good, replacements: [{ ref: "t2", text: "New text." }] }, "NO_FORM"], ["CLEANED with nothing cleaned", { ...good, replacements: [], drop_sources: [] }, "NO_FORM"],
    ["CANNOT with a change", { ...good, outcome: "CANNOT" }, "NO_FORM"], ["NOTHING_TO_CHANGE with a detail", { ...good, outcome: "NOTHING_TO_CHANGE", replacements: [], drop_sources: [] }, "NO_FORM"],
    ["CANNOT with own words", { ...good, outcome: "CANNOT", details: [], replacements: [], drop_sources: [], own_words: [{ ref: "t2", reason: "CONTENT_RULES" }] }, "NO_FORM"], ["another call's value", { ...good, call: "0".repeat(32) }, "NOT_THIS_CALLS"], ["a text not shown", { ...good, take_out: ["t9"] }, "UNKNOWN_REF"], ["a text changed and taken out", { ...good, take_out: ["t2"] }, "UNKNOWN_REF"],
    ["a source as a text", { ...good, take_out: ["s1"] }, "UNKNOWN_REF"], ["a source not shown", { ...good, drop_sources: ["s2"] }, "UNKNOWN_REF"], ["a source twice", { ...good, drop_sources: ["s1", "s1"] }, "UNKNOWN_REF"]
  ])("%s is refused by code", (_what, reply, code) => { expect(read(reply)).toEqual({ ok: false, code }); });
});

describe("a check's answer", () => {
  const checkPacket = framedCleanCheck(CHECK);
  const own = digCheckCallValue(checkPacket)!;
  const readCheck = (reply: object) => readCleanCheck(JSON.stringify(reply), checkPacket, CHECK);
  it("is taken in its form", () => {
    expect(readCheck({ call: own, verdict: "ALLOWED", problems: [] })).toMatchObject({ ok: true });
    for (const why of CLEAN_CHECK_WHYS) for (const ref of ["t2", "t3"]) expect(readCheck({ call: own, verdict: "NOT_ALLOWED", problems: [{ ref, why }] })).toMatchObject({ ok: true });
  });
  it.each([
    ["an answer longer than any", { call: own, verdict: "ALLOWED", problems: [], note: "a".repeat(60_001) }, "TOO_LONG"],
    ["allowed with a problem", { call: own, verdict: "ALLOWED", problems: [{ ref: "t2", why: "UNSURE" }] }, "NO_FORM"], ["refused without one", { call: own, verdict: "NOT_ALLOWED", problems: [] }, "NO_FORM"],
    ["the other call's value", { call, verdict: "ALLOWED", problems: [] }, "NOT_THIS_CALLS"], ["a text of the context", { call: own, verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "UNSURE" }] }, "UNKNOWN_REF"],
    ["one text twice", { call: own, verdict: "NOT_ALLOWED", problems: [{ ref: "t2", why: "UNSURE" }, { ref: "t2", why: "BREAKS_A_RULE" }] }, "UNKNOWN_REF"]
  ])("%s is refused by code", (_what, reply, code) => { expect(readCheck(reply)).toEqual({ ok: false, code }); });
});
