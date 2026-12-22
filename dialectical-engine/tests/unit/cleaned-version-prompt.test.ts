import { describe, expect, it } from "vitest";
import {
  CLEANED_VERSION_POLICY, CLEAN_CHECK_INSTRUCTION, CLEAN_DETAIL_REASONS, CLEAN_PROPOSE_ANSWER_FORM, CLEAN_PROPOSE_INSTRUCTION, digCheckCallValue, framedCleanCheck,
  framedCleanProposal, readCleanCheck, readCleanProposal, type CleanCheckInput, type CleanProposeInput
} from "@debateai/judgement";
import { readPromptFrame } from "@debateai/providers";
import { PUBLICATION_CHECK_PERSONAL_DETAILS_LIMITS, PUBLICATION_CHECK_PERSONAL_DETAILS_RULE, PUBLICATION_CHECK_RULES_1_2 } from "../../apps/api/src/publication-check/policy.js";
import { materialOf } from "../../tools/clean-trial/stand-in.js";

const INPUT: CleanProposeInput = { question: "May Ana Pop stay?", refusedFor: ["PERSONAL"], known: [{ id: "d1", reason: "PRIVATE_PERSON", forms: ["Eva Lup"], standIn: "the neighbour" }],
  texts: [{ ref: "t1", text: "May Ana Pop stay?", mayGo: false }, { ref: "t2", text: "Ana Pop pays.", mayGo: true }],
  sources: [{ ref: "s1", pointer: "/answer/nodes/0/sources/0", kind: "ARGUMENTS", link: "https://a.example", texts: { quote: "Ana Pop said so." } }], refused: [{ ref: "t2", put: null, why: "WORDS_LOST" }] };
const CHECK: CleanCheckInput = { texts: [{ ref: "t2", text: "The tenant pays.", was: "Ana Pop pays." }], context: [{ ref: "t1", text: "May the tenant stay?" }, { ref: "t3", text: null }] };
const packet = framedCleanProposal(INPUT);
const call = digCheckCallValue(packet)!;
const good = { call, outcome: "CLEANED", details: [{ reason: "PRIVATE_PERSON", forms: ["Ana Pop"], stand_in: "the tenant" }], replacements: [{ ref: "t2", edits: [{ words: "Ana Pop", put: "The tenant" }] }], take_out: [], drop_sources: ["s1"] };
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

describe("a call", () => {
  it("carries the debate's texts only inside the fence, and no address of a source", () => {
    expect(readPromptFrame(packet).contractId).toBe("publication.debate-clean.v1");
    expect(packet.messages[0]!.content).not.toContain("Ana Pop");
    expect(packet.messages[1]!.content).not.toContain("a.example");
    expect(materialOf(packet)).toEqual({ question: INPUT.question, refused_for: ["PERSONAL"], known: [{ reason: "PRIVATE_PERSON", forms: ["Eva Lup"], stand_in: "the neighbour" }],
      texts: [{ ref: "t1", text: "May Ana Pop stay?" }, { ref: "t2", text: "Ana Pop pays.", may_go: true }], sources: [{ ref: "s1", quote: "Ana Pop said so." }], refused: INPUT.refused });
    expect(materialOf(framedCleanCheck(CHECK))).toEqual({ would_be_public: CHECK.texts, context: [{ ref: "t1", text: "May the tenant stay?" }, { ref: "t3", taken_out: true }] });
  });
});

describe("a proposal's answer", () => {
  it("is taken in its form and as this call's own", () => { expect(read(good)).toMatchObject({ ok: true, reply: { outcome: "CLEANED" } }); });
  it.each([
    ["no JSON", "Sorry, I cannot.", "NO_FORM"], ["a key of its own", { ...good, note: "x" }, "NO_FORM"], ["another reason", { ...good, details: [{ reason: "OTHER", forms: ["x"], stand_in: "" }] }, "NO_FORM"],
    ["a whole new text", { ...good, replacements: [{ ref: "t2", text: "New text." }] }, "NO_FORM"], ["CLEANED with nothing cleaned", { ...good, replacements: [], drop_sources: [] }, "NO_FORM"],
    ["CANNOT with a change", { ...good, outcome: "CANNOT" }, "NO_FORM"], ["NOTHING_TO_CHANGE with a detail", { ...good, outcome: "NOTHING_TO_CHANGE", replacements: [], drop_sources: [] }, "NO_FORM"],
    ["another call's value", { ...good, call: "0".repeat(32) }, "NOT_THIS_CALLS"], ["a text not shown", { ...good, take_out: ["t9"] }, "UNKNOWN_REF"], ["a text changed and taken out", { ...good, take_out: ["t2"] }, "UNKNOWN_REF"],
    ["a source as a text", { ...good, take_out: ["s1"] }, "UNKNOWN_REF"], ["a source not shown", { ...good, drop_sources: ["s2"] }, "UNKNOWN_REF"], ["a source twice", { ...good, drop_sources: ["s1", "s1"] }, "UNKNOWN_REF"]
  ])("%s is refused by code", (_what, reply, code) => { expect(read(reply)).toEqual({ ok: false, code }); });
});

describe("a check's answer", () => {
  const checkPacket = framedCleanCheck(CHECK);
  const own = digCheckCallValue(checkPacket)!;
  const readCheck = (reply: object) => readCleanCheck(JSON.stringify(reply), checkPacket, CHECK);
  it("is taken in its form", () => {
    expect(readCheck({ call: own, verdict: "ALLOWED", problems: [] })).toMatchObject({ ok: true });
    expect(readCheck({ call: own, verdict: "NOT_ALLOWED", problems: [{ ref: "t2", why: "UNSURE" }] })).toMatchObject({ ok: true });
  });
  it.each([
    ["allowed with a problem", { call: own, verdict: "ALLOWED", problems: [{ ref: "t2", why: "UNSURE" }] }, "NO_FORM"], ["refused without one", { call: own, verdict: "NOT_ALLOWED", problems: [] }, "NO_FORM"],
    ["the other call's value", { call, verdict: "ALLOWED", problems: [] }, "NOT_THIS_CALLS"], ["a text of the context", { call: own, verdict: "NOT_ALLOWED", problems: [{ ref: "t1", why: "UNSURE" }] }, "UNKNOWN_REF"],
    ["one text twice", { call: own, verdict: "NOT_ALLOWED", problems: [{ ref: "t2", why: "UNSURE" }, { ref: "t2", why: "BREAKS_A_RULE" }] }, "UNKNOWN_REF"]
  ])("%s is refused by code", (_what, reply, code) => { expect(readCheck(reply)).toEqual({ ok: false, code }); });
});
