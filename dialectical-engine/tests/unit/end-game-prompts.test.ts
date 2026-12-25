// tests/unit/end-game-prompts.test.ts
// The end game, stage 1, Task 8 (design 2026-12-22, section 7; the plan's lines L1 to L17): THE SEALED INSTRUCTIONS. Every approved text
// stands here a second time as a literal copied from the approved source, so an edit of a constant fails here before it moves a seal; then
// what each of the twelve contracts is made of, its form against the schema that reads its reply, its hash, and the seal of every contract
// before them, unmoved. Then what code writes for the AIs: the gaps' sentences, the answer as they read it, the notebook as they read it.
// Stage 2, Task 29: the four writing contracts that also ask what an open point would change (L29), in a list of their own; and the
// notebook's kind and boxes of stage 2 (L28).
// Data made up.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NotebookSchema, oneLineText, type EndGame, type Notebook } from "@debateai/contract";
import { TypedDomainError } from "@debateai/kernel";
import { promptContractFingerprintText, type PromptContract } from "@debateai/providers";
import {
  ANSWER_UPDATE_FORM, ANSWER_UPDATE_MOVED_LINES, DIG_RESULT_FIRMNESS_SENTENCE, END_GAME_ATTACK_PROMPT_CONTRACT, END_GAME_CHECK_PROMPT_CONTRACT,
  END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT, END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_REPAIR_PROMPT_CONTRACT, END_GAME_REPAIR_V2_PROMPT_CONTRACT,
  END_GAME_SEALED_CONTRACTS, END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT, END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_WRITE_PROMPT_CONTRACT,
  END_GAME_WRITE_V2_PROMPT_CONTRACT, END_GAME_WRITING_SEALED_CONTRACTS, EndGameAttackReplySchema, EndGameCheckReplySchema, EndGameRepairAfterDigReplySchema, EndGameRepairReplySchema,
  EndGameWriteAfterDigReplySchema, EndGameWriteReplySchema, REPORT_ANSWER_CHECK_END_GAME_PARAGRAPH, REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT,
  REPORT_ANSWER_CHECK_FORM, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, REPORT_ANSWER_END_GAME_PARAGRAPH, REPORT_ANSWER_V3_FORM,
  REPORT_WRITER_LATER_VERSION_V2_LINE, REPORT_WRITER_OWN_VIEW_LINE, STORY_PATHS_END_GAME_PROMPT_CONTRACT, STORY_PATHS_V5_ANSWER_FORM, STRICT_FORM_LINE,
  STORY_PATHS_V7_INSTRUCTION, WORDING_J, WORDING_K, WORDING_M, WORDING_W, WORDING_X, WRITER_ADDRESS_SENTENCE, WRITER_PLACE_SENTENCE,
  endGameContractsOf, endGameText, gapSentenceOf, marksIn, notebookForAi, reportAnswerEndGameContract, reportAnswerV6Contract, withoutEndMarks,
  type EndGameDraft
} from "@debateai/story";
import { engineContractHash, engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";

/* ----------------------------------------------------------------- the approved texts, copied from their source */

const W_AS_LITERAL = "Write what the person asked for, from the notebook below. The notebook holds the person's question, what they said the answer should give them, what each path settled, what is still open, what was set aside and why, and the examples found on pages. Write it out in full first, complete enough for the person to use as it stands: for a thing, every part, one item to a line, with short plain headings; for a judgement, the verdict in one sentence, then what it depends on and what would change it. Give it a short title. Use everything the paths settled and make the parts fit each other. Where two paths settled the same thing differently, choose, and name the choice and the reason. Where something is still open, use the better supported side and mark it as still open, with the other option. Where the answer needs something no path settled, give the best you can support and mark it as not argued. For every entry of the notebook, say whether you used it or set it aside, and why. Then say, in a few plain sentences each, why it is this version, what still stands against it, and what the person should do next. Give the best version the debate supports; never call it the best there is unless the paths show that. If the choice turns on something only the person can weigh, say that plainly and set out the versions. Write in your own words and never copy a page's wording. Never mention the notebook or how the debate works. Write in the question's language, to the person as \"you\".";
const X_AS_LITERAL = "Below are an answer written for a person and the notebook of the debate it was written from. Check two things. First, whether the answer takes into account every entry of the notebook that bears on it; an entry used in name only does not count. Second, whether it makes sense as a whole: its parts fit each other, it is complete enough to use as it stands, and it claims no more than the debate supports. Name each gap, the entry it concerns, and the exact change that closes it. If there is none, say so.";
const J_AS_LITERAL = "Below are an answer written for a person, their question, what they said the answer should give them, and the notebook of the debate. Find the one thing most likely to make this answer fail for this person when they use it. Say why, and give the exact change that fixes it, with its amounts where it has them. Do not write a different answer. If you find nothing that would make it fail, say so.";
const K_AS_LITERAL = "Below are the answer you wrote, the gaps found in it, and what other AIs found when they checked and tested it. Apply each change that names a real gap or failure and fits the rest of the answer, and adjust anything that depends on it. Where you do not apply one, leave the answer as it is and mark the objection as still open. Return the whole answer, and say in one or two sentences what checking changed.";
const M_AS_LITERAL = "The headline is the title of the answer the person asked for. The summary says in two or three sentences why it is this version and which of its parts are still open.";
const L11_AS_LITERAL = "The report opens with the answer the person asked for, which the material holds as answer_asked_for. Do not repeat it and do not change anything in it. Say why it is this version, what still stands against it, and what the person should do next.";
const L12_AS_LITERAL = "The report opens with the answer the person asked for, which the material holds as answer_asked_for. The text must agree with it, must not repeat it, and must claim no more for it than the debate supports.";
const L16_AS_LITERAL = "This answer is a new version, written because of one follow-up debate, which `this_dig` names. Besides the answer, write \"What moved\": one plain sentence saying what changed in the answer because of that follow-up debate, in terms of the question itself, or, when the answer did not change, that it did not and why. When `this_dig` is marked `adds_path`, that follow-up debate made a new path from a point under the main question (`dug` gives the kind of point and its words): also write \"What this dig settled\", at most two plain sentences on what it settled, empty when it settled nothing. Say it as firmly as the dig's points support and no more; where they rest on reasoning alone, with nothing looked up, write what the reasoning shows, not that it is an established fact. And write \"Still open\", the one narrower point it leaves open and what evidence or argument would settle it, or none. That point must be narrower than the dug point, and never that point said again in other words.";
// The forms: L1 to L5. L5's sentences are today's, as the main-answer update's form has them.
const STRICT_LINE = "Return only one JSON object with exactly this schema and no additional keys:";
const WRITE_SCHEMA = "{ \"title\", \"parts\": [{ \"heading\": string | null, \"lines\": [{ \"text\", \"state\": \"settled\" | \"still_open\" | \"not_argued\", \"other\": string | null, \"why\": string | null, \"rests_on\": [refs] }] }], \"choices\": [{ \"choice\", \"why\", \"rests_on\": [refs] }], \"entries\": [{ \"entry\": ref, \"used\": true | false, \"why\": string | null }], \"why_this_version\", \"stands_against\", \"what_next\" }";
const WRITE_AFTER_DIG_SCHEMA = "{ \"title\", \"parts\": [{ \"heading\": string | null, \"lines\": [{ \"text\", \"state\": \"settled\" | \"still_open\" | \"not_argued\", \"other\": string | null, \"why\": string | null, \"rests_on\": [refs] }] }], \"choices\": [{ \"choice\", \"why\", \"rests_on\": [refs] }], \"entries\": [{ \"entry\": ref, \"used\": true | false, \"why\": string | null }], \"why_this_version\", \"stands_against\", \"what_next\", \"moved\", \"settled\", \"still_open\": { \"text\", \"would_settle\" } | null }";
const REPAIR_SCHEMA = "{ \"title\", \"parts\": [{ \"heading\": string | null, \"lines\": [{ \"text\", \"state\": \"settled\" | \"still_open\" | \"not_argued\", \"other\": string | null, \"why\": string | null, \"rests_on\": [refs] }] }], \"choices\": [{ \"choice\", \"why\", \"rests_on\": [refs] }], \"entries\": [{ \"entry\": ref, \"used\": true | false, \"why\": string | null }], \"why_this_version\", \"stands_against\", \"what_next\", \"checking_changed\": non-empty string }";
const REPAIR_AFTER_DIG_SCHEMA = "{ \"title\", \"parts\": [{ \"heading\": string | null, \"lines\": [{ \"text\", \"state\": \"settled\" | \"still_open\" | \"not_argued\", \"other\": string | null, \"why\": string | null, \"rests_on\": [refs] }] }], \"choices\": [{ \"choice\", \"why\", \"rests_on\": [refs] }], \"entries\": [{ \"entry\": ref, \"used\": true | false, \"why\": string | null }], \"why_this_version\", \"stands_against\", \"what_next\", \"checking_changed\": non-empty string, \"moved\", \"settled\", \"still_open\": { \"text\", \"would_settle\" } | null }";
const CHECK_SCHEMA = "{ \"gaps\": [{ \"gap\", \"entry\": ref | null, \"line\": ref | null, \"change\" }] }";
const ATTACK_SCHEMA = "{ \"found\": string | null, \"why\": string | null, \"fix\": string | null, \"line\": ref | null }";
const L1_LINES = "One item to a line; an item with an amount is written `name: amount`. state says whether the debate settled the line. When it is still_open, other is the other option, or null when there is none, and why says in one sentence why it is still open; on every other line both are null. rests_on names the refs in the material whose facts the line states, copied exactly; a line that is not_argued rests on none. choices is empty when no two paths disagreed. entries names every entry of the notebook once; why is null when the entry was used. stands_against is \"\" when nothing stands against the answer. No text names a ref. The title and the parts together stay under 12,000 characters. answer_length is the length to aim for in why_this_version, stands_against and what_next together.";
const L2_LINES = "gaps is empty when you found none. entry is the notebook entry the gap concerns and line the line of the answer it is in, each copied exactly, or null when there is none. gap is written in the question's language, in one or two plain sentences the person can read.";
const L3_LINES = "When you find nothing that would make the answer fail, all four are null. line is the line of the answer the problem is in, copied exactly, or null when it is not in one line. Write in the question's language.";
const L4_LINES = "The answer you wrote is in your_answer and what was found is in findings.";
const L5_LINES = "moved is \"What moved\", one plain sentence. When this_dig is marked adds_path, settled is \"What this dig settled\", at most 2 sentences or \"\" when it settled nothing, and still_open is \"Still open\": text is the narrower point left open and would_settle what would settle it, or null when nothing narrower is left open; otherwise settled is \"\" and still_open is null.";

// Stage 2, L29: the form's member, then what it means.
const L29_MEMBER = "\"would_change\": [{ \"entry\": <the ref of an entry>, \"text\": string | null }, ...]";
const L29_LINES = "would_change has one entry for every entry of the notebook that is still open or not argued. text says in one plain sentence what could be different in the answer if this were looked into: what the other choice would change, or what the missing part would add; null when nothing would change.";
/** A stage 1 schema with L29's member after the answer's own. */
const withL29 = (schema: string): string => schema.replace("\"what_next\"", `"what_next", ${L29_MEMBER}`);

/** The twelve, in the table's order, each with the sha256 of its own fingerprint text. */
const TWELVE: readonly (readonly [id: string, hash: string])[] = [
  ["end-game.write.v1", "701c75e7de20e47024272f797eb570116643023a3c9917d8b0e49e9fb4f82fd9"],
  ["end-game.write.after-dig.v1", "d11c95b796f7e5f92e0f9060f3ee5123a38eb76812e88b97792c87684dff55c5"],
  ["end-game.check.v1", "16bfdd08d66ffa89d06f52fa1a69c17e68a221964b66fb956b3d102eddae5c78"],
  ["end-game.attack.v1", "3f29022c58d304099a007f8bdcf5d502db682a9ce06000fc33a873e1f45067ea"],
  ["end-game.repair.v1", "4acfb2e2527c35a1a816dcf0b122f4af9833749c6b9f58ca3f375cac099ec3d4"],
  ["end-game.repair.after-dig.v1", "753186933400eb856cdc15ffa2434caf2bb81824cd0564612dd1c1259237d8e4"],
  ["story.paths.end-game.v1", "6f1c7cb11a496ad998309bf52168db62a23ef104a8eca952d84538210730e76f"],
  ["report.answer.end-game.v1", "a96d52157825f3898156d268f06de0f7858390054c3dde16ca0c9b710b0d8cad"],
  ["report.answer.follow-ups.end-game.v1", "96dfe3c1ef63070525a1a21b1d8f13fdb8ac00b7ab6217bb231097c0804c9950"],
  ["report.answer.later.end-game.v1", "3cbe66502ff40cbccc98702bf3fb14072ce6f9cef99fc58f81500948b844a0de"],
  ["report.answer.later.follow-ups.end-game.v1", "900c741fe4e5e5074a880f25cc6d35da716305c04726f4958e6d809435462f1e"],
  ["report.answer-check.end-game.v1", "9dc92a39c9e7e3a20f61a8e151c1746542af481f3f039c181b4a8ac3a6003652"]
];
/**
 * The engine seal before the twelve: every earlier contract, byte for byte. It was
 * 8b000afd05a694ce1db40842ed3060b149c63c623de26af326032a175a086311 until the fourteen contracts of the older result left the seal (Task 12);
 * this is the same list without those fourteen, computed while they were still in it (tests/unit/end-game-report.test.ts).
 */
const HASH_BEFORE_THIS_TASK = "a3a29000f7232b19181b7c62b514ca07510b09b67aadf6c8161013c0dbdbf959";

const hashOf = (contract: PromptContract): string => createHash("sha256").update(promptContractFingerprintText(contract)).digest("hex");
const formOf = (...lines: readonly string[]): string => [STRICT_LINE, ...lines].join("\n");
/** The names of a form's own members, in order: the quoted names at the depth of its one object, a member's values left out. */
function formMembers(form: string): string[] {
  const schema = form.split("\n")[1]!;
  let depth = 0;
  let expectsName = false;
  const names: string[] = [];
  for (const token of schema.match(/"[a-z_]+"|[{}[\],:|]/gu) ?? []) {
    if (token === "{" || token === "[") { depth += 1; expectsName = depth === 1; }
    else if (token === "}" || token === "]") depth -= 1;
    else if (token === ",") expectsName = depth === 1;
    else if (token.startsWith("\"") && depth === 1 && expectsName) { names.push(token.slice(1, -1)); expectsName = false; }
  }
  return names;
}

describe("the approved texts", () => {
  it("W, X, J, K, M, L11 and L12 are the owner's, character for character", () => {
    expect(WORDING_W).toBe(W_AS_LITERAL);
    expect(WORDING_X).toBe(X_AS_LITERAL);
    expect(WORDING_J).toBe(J_AS_LITERAL);
    expect(WORDING_K).toBe(K_AS_LITERAL);
    expect(WORDING_M).toBe(M_AS_LITERAL);
    expect(REPORT_ANSWER_END_GAME_PARAGRAPH).toBe(L11_AS_LITERAL);
    expect(REPORT_ANSWER_CHECK_END_GAME_PARAGRAPH).toBe(L12_AS_LITERAL);
  });

  it("L16 is the update's own paragraph as the code has it, the firmness sentence inside", () => {
    expect(ANSWER_UPDATE_MOVED_LINES).toBe(L16_AS_LITERAL);
    expect(ANSWER_UPDATE_MOVED_LINES).toContain(DIG_RESULT_FIRMNESS_SENTENCE);
  });

  it("each is one line with single spaces and none at its ends", () => {
    for (const text of [WORDING_W, WORDING_X, WORDING_J, WORDING_K, WORDING_M, REPORT_ANSWER_END_GAME_PARAGRAPH, REPORT_ANSWER_CHECK_END_GAME_PARAGRAPH]) {
      expect(text).not.toMatch(/\s{2}|^\s|\s$|\n/u);
    }
  });
});

describe("the twelve contracts", () => {
  const writer = [WORDING_W, REPORT_WRITER_OWN_VIEW_LINE, WRITER_PLACE_SENTENCE, WRITER_ADDRESS_SENTENCE].join("\n\n");

  it("are the table's, in its order, frozen, each with its own hash", () => {
    expect(END_GAME_SEALED_CONTRACTS.map((contract) => [contract.contractId, hashOf(contract)])).toEqual(TWELVE);
    expect(Object.isFrozen(END_GAME_SEALED_CONTRACTS)).toBe(true);
    for (const contract of END_GAME_SEALED_CONTRACTS) expect(Object.isFrozen(contract), contract.contractId).toBe(true);
  });

  it("are sealed right before stage 2's forty-nine, each once, and every contract before them is byte for byte what it was", () => {
    expect(engineSealedContracts().slice(-61, -49)).toEqual(END_GAME_SEALED_CONTRACTS);
    expect(engineContractHash(engineSealedContracts().slice(0, -61))).toBe(HASH_BEFORE_THIS_TASK);
    expect(engineContractHash()).not.toBe(HASH_BEFORE_THIS_TASK);
    const ids = engineSealedContracts().map((contract) => contract.contractId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("the writer: W, then the person's view, their place and the form of address; after a dig, the later version's line and what moved", () => {
    expect(END_GAME_WRITE_PROMPT_CONTRACT.instruction).toBe(writer);
    expect(END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT.instruction).toBe([writer, REPORT_WRITER_LATER_VERSION_V2_LINE, ANSWER_UPDATE_MOVED_LINES].join("\n\n"));
  });

  it("the check is X, the attack J and the repair K, alone, also after a dig", () => {
    expect(END_GAME_CHECK_PROMPT_CONTRACT.instruction).toBe(WORDING_X);
    expect(END_GAME_ATTACK_PROMPT_CONTRACT.instruction).toBe(WORDING_J);
    expect(END_GAME_REPAIR_PROMPT_CONTRACT.instruction).toBe(WORDING_K);
    expect(END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT.instruction).toBe(WORDING_K);
  });

  it("the forms are L1 to L5's", () => {
    expect(END_GAME_WRITE_PROMPT_CONTRACT.answerForm).toBe(formOf(WRITE_SCHEMA, L1_LINES));
    expect(END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT.answerForm).toBe(formOf(WRITE_AFTER_DIG_SCHEMA, L1_LINES, L5_LINES));
    expect(END_GAME_CHECK_PROMPT_CONTRACT.answerForm).toBe(formOf(CHECK_SCHEMA, L2_LINES));
    expect(END_GAME_ATTACK_PROMPT_CONTRACT.answerForm).toBe(formOf(ATTACK_SCHEMA, L3_LINES));
    expect(END_GAME_REPAIR_PROMPT_CONTRACT.answerForm).toBe(formOf(REPAIR_SCHEMA, L1_LINES, L4_LINES));
    expect(END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT.answerForm).toBe(formOf(REPAIR_AFTER_DIG_SCHEMA, L1_LINES, L4_LINES, L5_LINES));
    expect(ANSWER_UPDATE_FORM).toContain(L5_LINES);
    expect(ANSWER_UPDATE_FORM.startsWith(`${STRICT_LINE}\n`)).toBe(true);
    expect(STRICT_FORM_LINE).toBe(STRICT_LINE);
    expect(END_GAME_WRITE_PROMPT_CONTRACT.answerForm).not.toContain("never a heading or a label");
  });

  it("each form names the members its schema reads, in the same order; stage 1's four writing forms, all but what an open point would change", () => {
    for (const [contract, schema] of [[END_GAME_WRITE_V2_PROMPT_CONTRACT, EndGameWriteReplySchema],
      [END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, EndGameWriteAfterDigReplySchema], [END_GAME_REPAIR_V2_PROMPT_CONTRACT, EndGameRepairReplySchema],
      [END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT, EndGameRepairAfterDigReplySchema], [END_GAME_CHECK_PROMPT_CONTRACT, EndGameCheckReplySchema],
      [END_GAME_ATTACK_PROMPT_CONTRACT, EndGameAttackReplySchema]] as const) {
      expect(formMembers(contract.answerForm), contract.contractId).toEqual(Object.keys(schema.shape));
    }
    for (const [contract, schema] of [[END_GAME_WRITE_PROMPT_CONTRACT, EndGameWriteReplySchema],
      [END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT, EndGameWriteAfterDigReplySchema], [END_GAME_REPAIR_PROMPT_CONTRACT, EndGameRepairReplySchema],
      [END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT, EndGameRepairAfterDigReplySchema]] as const) {
      expect(formMembers(contract.answerForm), contract.contractId).toEqual(Object.keys(schema.shape).filter((name) => name !== "would_change"));
    }
  });

  it("the inner names are the schema's too: a reply with exactly the form's names is read", () => {
    const line = { text: "Butter: 180 g", state: "still_open", other: null, why: "It may collapse.", rests_on: ["N2"] };
    const reply = { title: "T", parts: [{ heading: null, lines: [line] }], choices: [{ choice: "C", why: "W", rests_on: [] }],
      entries: [{ entry: "N2", used: true, why: null }], why_this_version: "Y", stands_against: "", what_next: "N" };
    expect(EndGameWriteReplySchema.safeParse(reply).success).toBe(true);
    expect(EndGameRepairAfterDigReplySchema.safeParse({ ...reply, checking_changed: "One line.", moved: "M", settled: "",
      still_open: { text: "O", would_settle: "S" } }).success).toBe(true);
    expect(EndGameCheckReplySchema.safeParse({ gaps: [{ gap: "G", entry: "N2", line: null, change: "C" }] }).success).toBe(true);
    const innerNames = (schema: string) => new Set((schema.match(/"[a-z_]+"/gu) ?? []).map((name) => name.slice(1, -1)));
    for (const name of ["heading", "lines", "text", "state", "other", "why", "rests_on", "choice", "entry", "used", "settled", "still_open", "not_argued"]) {
      expect(innerNames(WRITE_SCHEMA), name).toContain(name);
    }
  });

  it("the story: v7's words, then M; v5's form", () => {
    expect(STORY_PATHS_END_GAME_PROMPT_CONTRACT.instruction).toBe(`${STORY_PATHS_V7_INSTRUCTION}\n\n${M_AS_LITERAL}`);
    expect(STORY_PATHS_END_GAME_PROMPT_CONTRACT.answerForm).toBe(STORY_PATHS_V5_ANSWER_FORM);
  });

  it("the report: the v6 writer's words, then L11; the v5 check's, then L12; today's forms", () => {
    for (const [followUps, later, id] of [[false, false, "report.answer.end-game.v1"], [true, false, "report.answer.follow-ups.end-game.v1"],
      [false, true, "report.answer.later.end-game.v1"], [true, true, "report.answer.later.follow-ups.end-game.v1"]] as const) {
      const contract = reportAnswerEndGameContract({ followUps, later });
      expect(contract).toEqual({ contractId: id, instruction: `${reportAnswerV6Contract({ followUps, later }).instruction}\n\n${L11_AS_LITERAL}`,
        answerForm: REPORT_ANSWER_V3_FORM });
      expect(END_GAME_SEALED_CONTRACTS).toContain(contract);
    }
    expect(REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT.instruction).toBe(`${REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction}\n\n${L12_AS_LITERAL}`);
    expect(REPORT_ANSWER_CHECK_END_GAME_PROMPT_CONTRACT.answerForm).toBe(REPORT_ANSWER_CHECK_FORM);
  });

  it("a writing asks four of them; after a dig only the writer and the repair change", () => {
    expect(endGameContractsOf({ afterDig: false })).toEqual({ write: END_GAME_WRITE_V2_PROMPT_CONTRACT, check: END_GAME_CHECK_PROMPT_CONTRACT,
      attack: END_GAME_ATTACK_PROMPT_CONTRACT, repair: END_GAME_REPAIR_V2_PROMPT_CONTRACT });
    expect(endGameContractsOf({ afterDig: true })).toEqual({ write: END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, check: END_GAME_CHECK_PROMPT_CONTRACT,
      attack: END_GAME_ATTACK_PROMPT_CONTRACT, repair: END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT });
  });
});

describe("the four that also ask what an open point would change (stage 2, L29)", () => {
  const PAIRS = [["end-game.write.v2", END_GAME_WRITE_V2_PROMPT_CONTRACT, END_GAME_WRITE_PROMPT_CONTRACT, [WRITE_SCHEMA, L1_LINES, L29_LINES]],
    ["end-game.write.after-dig.v2", END_GAME_WRITE_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_WRITE_AFTER_DIG_PROMPT_CONTRACT, [WRITE_AFTER_DIG_SCHEMA, L1_LINES, L29_LINES, L5_LINES]],
    ["end-game.repair.v2", END_GAME_REPAIR_V2_PROMPT_CONTRACT, END_GAME_REPAIR_PROMPT_CONTRACT, [REPAIR_SCHEMA, L1_LINES, L29_LINES, L4_LINES]],
    ["end-game.repair.after-dig.v2", END_GAME_REPAIR_AFTER_DIG_V2_PROMPT_CONTRACT, END_GAME_REPAIR_AFTER_DIG_PROMPT_CONTRACT,
      [REPAIR_AFTER_DIG_SCHEMA, L1_LINES, L29_LINES, L4_LINES, L5_LINES]]] as const;

  it.each(PAIRS)("%s: the instruction of its v1, byte for byte, and L29 in the form", (id, contract, before, [schema, ...lines]) => {
    expect(contract).toEqual({ contractId: id, instruction: before.instruction, answerForm: formOf(withL29(schema), ...lines) });
    expect(contract.answerForm).toContain("\"would_change\"");
    expect(contract.answerForm.replace(`, ${L29_MEMBER}`, "").replace(`\n${L29_LINES}`, "")).toBe(before.answerForm);
  });

  it("stand in a frozen list of their own, the four of the engine's seal right before the two on what a debate leaves open and the four in which an item may go", () => {
    expect(END_GAME_WRITING_SEALED_CONTRACTS).toEqual(PAIRS.map(([, contract]) => contract));
    for (const held of [END_GAME_WRITING_SEALED_CONTRACTS, ...END_GAME_WRITING_SEALED_CONTRACTS]) expect(Object.isFrozen(held)).toBe(true);
    const sealed = new Set(engineSealedContracts().map((contract) => contract.contractId));
    expect(engineSealedContracts().slice(-10, -6)).toEqual(END_GAME_WRITING_SEALED_CONTRACTS);
    expect([sealed.size, engineContractHash()]).toEqual([218, "446db6ac43408c843fabb7a2b91088bd56a9bee329032eab64a5a50118b043d2"]);
  });
});

/* ----------------------------------------------------------------- what code writes for the AIs */

describe("the gaps code finds (L6)", () => {
  it.each([
    ["SETTLED_MISSING", "The notebook settled this and the answer leaves it out: Butter: 180 g"],
    ["SETTLED_AMOUNT_DIFFERS", "The notebook settled this with another amount than the answer gives: Butter: 180 g"],
    ["OPEN_NOT_SHOWN", "The notebook leaves this open and the answer does not say so: Butter: 180 g"],
    ["EXAMPLE_NOT_PLACED", "The notebook holds this example and the answer neither uses it nor sets it aside: Butter: 180 g"],
    ["ENTRY_NOT_ACCOUNTED", "The answer does not say whether it used this entry of the notebook or set it aside: Butter: 180 g"],
    ["AMOUNT_NOT_FOUND", "This line gives an amount that nothing it rests on holds: Butter: 180 g"]
  ] as const)("%s", (kind, sentence) => {
    expect(gapSentenceOf(kind, "Butter: 180 g")).toBe(sentence);
  });

  it("puts the text in as it is, a dollar sign included", () => {
    expect(gapSentenceOf("SETTLED_MISSING", "Fee: $& 20")).toBe("The notebook settled this and the answer leaves it out: Fee: $& 20");
  });
});

type DraftLine = EndGameDraft["parts"][number]["lines"][number];
const line = (text: string, over: Partial<DraftLine> = {}): DraftLine => ({ text, state: "SETTLED", other: null, why: null, rests_on: ["N2"], ...over });
const DRAFT: EndGameDraft = { title: "One large panettone", parts: [{ heading: "Dough", lines: [line("Butter: 180 g"), line("Eggs: 3")] },
  { heading: null, lines: [line("Bake for 45 minutes")] }], choices: [{ choice: "A cold rise", why: "It keeps the crumb soft.", rests_on: ["N3"] }],
entries: [{ entry: "N4", used: false, why: "It is for a small tin." }], why_this_version: "It stays soft the longest.", stands_against: "It takes two days.",
what_next: "Buy strong flour.", would_change: [], would_change_refused: [], checking_changed: null };
const withLine = (one: DraftLine): EndGameDraft => ({ ...DRAFT, parts: [{ heading: "Dough", lines: [one] }] });

describe("the answer as other AIs read it (L7, L15)", () => {
  it("numbers the lines over all parts, and holds the title, the headings, the reasons and the choices", () => {
    expect(endGameText(DRAFT)).toBe(["One large panettone", "Dough\nL1 Butter: 180 g\nL2 Eggs: 3", "L3 Bake for 45 minutes", "It stays soft the longest.",
      "It takes two days.", "Buy strong flour.", "A cold rise — It keeps the crumb soft."].join("\n\n"));
    expect(endGameText({ ...DRAFT, stands_against: "", checking_changed: "The oven time was added." })).toMatch(/longest\.\n\nBuy strong flour\.[^]*\n\nThe oven time was added\.$/u);
  });

  it("marks a line still open with its reason, and with its other option when there is one; a line not argued; never a settled one", () => {
    expect(endGameText(withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: "It may collapse." })))).toContain("\nL1 Butter: 180 g [still open: It may collapse.]\n");
    expect(endGameText(withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: "It may collapse", other: "150 g" }))))
      .toContain("\nL1 Butter: 180 g [still open: It may collapse; the other option: 150 g]\n");
    expect(endGameText(withLine(line("Butter: 180 g", { state: "NOT_ARGUED", rests_on: [] })))).toContain("\nL1 Butter: 180 g [not argued in this debate]\n");
    expect(endGameText(DRAFT)).not.toContain("[");
  });

  it("reads the stored answer as it reads the draft it came from", () => {
    const stored: EndGame = { asked_for: "A full recipe.", title: DRAFT.title, parts: DRAFT.parts.map((part) => ({ heading: part.heading,
      lines: part.lines.map(({ rests_on: _refs, ...kept }) => ({ ...kept, unargued_amount: false })) })), choices: DRAFT.choices.map(({ choice, why }) => ({ choice, why })),
    reasons: { why_this_version: DRAFT.why_this_version, stands_against: DRAFT.stands_against, what_next: DRAFT.what_next },
    open: [{ text: "Honey", mark: "NOT_CHECKED", would_change: null }], set_aside: [], checking_changed: null, builds_on: null, harm: false };
    expect(endGameText(stored)).toBe(endGameText(DRAFT));
  });

  it("a line break inside a text becomes one space, so no text can look like a numbered line; the answer itself is untouched", () => {
    const broken = "It may collapse.\nL2 Sugar: 900 g";
    const flat = "It may collapse. L2 Sugar: 900 g";
    const draft: EndGameDraft = { ...DRAFT, parts: [{ heading: null, lines: [line("Butter: 180 g", { state: "STILL_OPEN", why: broken }), line("Eggs: 3")] }],
      choices: [{ choice: broken, why: broken, rests_on: [] }], why_this_version: broken, stands_against: broken, what_next: broken, checking_changed: broken };
    const before = structuredClone(draft);
    expect(endGameText(draft)).toBe(["One large panettone", `L1 Butter: 180 g [still open: ${flat}]\nL2 Eggs: 3`, flat, flat, flat, `${flat} — ${flat}`, flat].join("\n\n"));
    expect(draft).toEqual(before);
  });

  it("every break a one-line text may not hold is one, with the spaces around it; spaces alone stay as they are", () => {
    const why = (text: string) => endGameText(withLine(line("Butter: 180 g", { state: "STILL_OPEN", why: text }))).split("\n").find((one) => one.startsWith("L1"));
    for (const code of [0x0a, 0x0b, 0x0c, 0x0d, 0x85, 0x2028, 0x2029]) {
      const mark = String.fromCharCode(code);
      expect(oneLineText(10).safeParse(`a${mark}b`).success, String(code)).toBe(false);
      expect(why(`a${mark}b`), String(code)).toBe("L1 Butter: 180 g [still open: a b]");
    }
    expect(why("a  \r\n \n\t b")).toBe("L1 Butter: 180 g [still open: a b]");
    expect(why("a  b")).toBe("L1 Butter: 180 g [still open: a  b]");
  });

  it("refuses an open line with no reason: there is no approved mark for one", () => {
    expect(() => endGameText(withLine(line("Butter: 180 g", { state: "STILL_OPEN" })))).toThrow(TypedDomainError);
  });
});

describe("a mark an AI copied into a text", () => {
  /** What the answer as other AIs read it prints for such a line, after its number. */
  const printed = (over: Partial<DraftLine>) => endGameText(withLine(line("Butter: 180 g", over))).split("\n").find((one) => one.startsWith("L1 "))!.slice(3);

  it("is taken off the end with the space before it, whichever mark it is and whatever its reason holds", () => {
    for (const over of [{ state: "NOT_ARGUED" }, { state: "STILL_OPEN", why: "It may collapse." }, { state: "STILL_OPEN", why: "It may collapse", other: "150 g" },
      { state: "STILL_OPEN", why: "The page [in Italian] differs" }, { state: "STILL_OPEN", why: "a [ is open" },
      { state: "STILL_OPEN", why: "see ] here" }, { state: "STILL_OPEN", why: "see ] here ]", other: "150 ] g" },
      { state: "STILL_OPEN", why: "The line says [not argued in this debate]" }] as const) {
      expect(printed(over)).not.toBe("Butter: 180 g");
      expect(withoutEndMarks(printed(over)), printed(over)).toEqual({ text: "Butter: 180 g", removed: 1 });
    }
    expect(withoutEndMarks("Butter: 180 g [still open: a] [not argued in this debate] ")).toEqual({ text: "Butter: 180 g", removed: 2 });
    expect(withoutEndMarks("Butter: 180 g [still open: see ] here] ")).toEqual({ text: "Butter: 180 g", removed: 1 });
  });

  it("a text's own ending in brackets is no mark, and a mark inside a text stays and is counted", () => {
    for (const [text, marks] of [["Butter: 180 g [cold]", 0], ["see step [3]", 0], ["Butter [still open: a] 180 g", 1], ["Butter [still open: a] 180 g [cold]", 1],
      ["Butter [not argued in this debate], 180 g", 1], ["Butter [still open: a", 0], ["Butter: 180 g", 0]] as const) {
      expect(withoutEndMarks(text), text).toEqual({ text, removed: 0 });
      expect(marksIn(text), text).toBe(marks);
    }
    // Words between two marks are the line's own, however the first mark's reason is written.
    for (const mark of ["[still open: a]", "[still open: see ] here]"]) {
      expect(withoutEndMarks(`Butter ${mark} 180 g [not argued in this debate]`), mark).toEqual({ text: `Butter ${mark} 180 g`, removed: 1 });
    }
    expect(withoutEndMarks("Butter [still open: a] 180 g [still open: see ] there]")).toEqual({ text: "Butter [still open: a] 180 g", removed: 1 });
  });

  it("never costs a line its words: where a bracket opened before the mark, or the mark's end is in doubt, the text stays whole and the mark is counted", () => {
    for (const [text, marks] of [["Bake [at 170 degrees [still open: the oven differs] for 50 minutes]", 1], ["Add sugar [optional [still open: It may collapse.]]", 1],
      ["Bake [at 170 degrees [still open: a [ b] for 50 minutes]", 1], ["Bake [at 170 degrees [not argued in this debate]", 1],
      ["Butter [still open: a [ is open] 180 g [cold]", 1], ["Butter [still open: a [ is open] 180 g [not argued in this debate]", 2],
      // The fixed mark has no reason, so its end is never in doubt, whatever bracket ends the text.
      ["Butter [not argued in this debate] 180 g]", 1], ["Bake [not argued in this debate] for 50 minutes :]", 1],
      ["Keep it [not argued in this debate] within (0, 5]", 1]] as const) {
      expect(withoutEndMarks(text), text).toEqual({ text, removed: 0 });
      expect(marksIn(text), text).toBe(marks);
    }
  });

  it("takes no longer for thousands of marks in one text: the runner waits for it", () => {
    const many = 3_000;
    const end = "Butter: 180 g";
    for (const [text, kept, removed] of [[`${end}${" [not argued in this debate]".repeat(many)}`, end, many], [`${end}${" [still open: a]".repeat(many)}`, end, many],
      [`${end}${" [still open: a]".repeat(many)} 90 g`, null, 0], [`${end}${" [still open: ".repeat(many)}`, null, 0], [`${end}${" [still open: ".repeat(many)}${"]".repeat(many)}`, end, 1],
      [`${end}${" [still open: a ] b]".repeat(many)}`, null, 1]] as const) {
      const from = performance.now();
      const read = withoutEndMarks(text);
      marksIn(text);
      expect(performance.now() - from, text.slice(0, 40)).toBeLessThan(500);
      expect(read.removed, text.slice(0, 40)).toBeGreaterThanOrEqual(removed);
      if (kept !== null) expect(read.text).toBe(kept);
    }
  });
});

const L17_ENTRY_NAMES = ["ref", "kind", "status", "path", "text", "attack", "page", "reason"];
const entry = (ref: string, over: Partial<Notebook["entries"][number]>): Notebook["entries"][number] => ({ ref, kind: "SETTLED", status: "SETTLED",
  path_id: "path-7", path: "The dough", text: `Text of ${ref}`, attack: null, page: null, reason: null, node_ids: ["node_id-1"], ...over });
const BOOK: Notebook = NotebookSchema.parse({ v: 1, entries: [
  entry("N1", { kind: "BRIEF", status: "FOUND", path_id: null, path: null }), entry("N2", {}),
  entry("N3", { kind: "ATTACK", status: "ARGUED", attack: "ANSWERED" }), entry("N4", { kind: "ATTACK", status: "OPEN", attack: "DISPUTED" }),
  entry("N5", { kind: "ATTACK", status: "NOT_ARGUED", attack: "UNANSWERED" }),
  entry("N6", { kind: "EXAMPLE", status: "SET_ASIDE", page: { title: "A panettone", site: "example.org", link: "https://example.org/p" }, reason: "Too long." }),
  entry("N7", { kind: "GAP", status: "OPEN" }), entry("N8", { kind: "PATH_FAILED", status: "NOT_ARGUED" })
], rests_on: [{ part: 0, line: 0, refs: ["N2"] }], written: { artifact_ref: "artifact:1", attempt: 1, check_refs: [], checked: true } });

describe("the notebook as every AI reads it (L9, L10, L17)", () => {
  const read = JSON.parse(notebookForAi(BOOK)) as Record<string, unknown>[];

  it("has L17's names for each entry, and no other", () => {
    for (const item of read) expect(Object.keys(item)).toEqual(L17_ENTRY_NAMES);
    expect(read[5]!.page).toEqual({ title: "A panettone", site: "example.org" });
    expect(read[5]!.reason).toBe("Too long.");
  });

  it("says each kind, status and end of an attack in the approved words", () => {
    expect(read.map((item) => [item.ref, item.kind, item.status, item.attack])).toEqual([
      ["N1", "asked for", "found", null], ["N2", "settled by a path", "settled", null], ["N3", "attack and its fix", "argued", "answered"],
      ["N4", "attack and its fix", "still open", "disputed"], ["N5", "attack and its fix", "not argued", "unanswered"],
      ["N6", "example found on a page", "set aside", null], ["N7", "still missing", "still open", null], ["N8", "path without an answer", "not argued", null]]);
  });

  it("holds every entry whole, and no point's id, no path's id, no address, no code word and nothing of the writing", () => {
    expect(read.map((item) => item.text)).toEqual(BOOK.entries.map((item) => item.text));
    expect(notebookForAi(BOOK)).not.toMatch(/node_id|path-7|https?:|SETTLED|artifact|rests_on|written/u);
  });
});

describe("the notebook's kind and boxes of stage 2 (L28)", () => {
  type Item = Record<string, unknown>;
  const bookWith = (...entries: Notebook["entries"]): Notebook => NotebookSchema.parse({ v: 1, entries, rests_on: [], written: null });
  const boxesOf = (book: Notebook): Item => (JSON.parse(notebookForAi(book)) as Item[]).at(-1)!;
  const elsewhere = entry("N1", { path_id: "b2", path: "The schedule" });
  const misplaced = entry("N2", { kind: "ATTACK", status: "NOT_ARGUED", attack: "UNANSWERED", path_id: "b1", path: "The dough", leftover: "MISPLACED", belongs_to: "b2" });

  it("a conflict of two paths has its word, and the item's other side, what was argued and what was answered their boxes, after today's", () => {
    const conflict = entry("N3", { kind: "CONFLICT", status: "OPEN", path_id: null, path: null, text: "The dough — Butter: 180 g / The baking — Butter: 200 g",
      other: "Butter: 200 g", leftover: "CONFLICT", about: ["N1", "N2"], argument: "Take 180 g: the crumb holds.", reply: "I take it: 180 g." });
    const item = boxesOf(bookWith(elsewhere, entry("N2", {}), conflict));
    expect(item).toMatchObject({ kind: "two paths settled this differently", status: "still open", other: "Butter: 200 g",
      argument: "Take 180 g: the crumb holds.", reply: "I take it: 180 g." });
    expect(Object.keys(item)).toEqual([...L17_ENTRY_NAMES, "other", "argument", "reply"]);
  });

  it("a point raised on the wrong path names the path it belongs to by its title, never by its id; where no entry has the title, the box is left out", () => {
    expect(boxesOf(bookWith(elsewhere, misplaced))).toMatchObject({ belongs_to: "The schedule" });
    expect(Object.keys(boxesOf(bookWith(elsewhere, misplaced)))).toEqual([...L17_ENTRY_NAMES, "belongs_to"]);
    expect(boxesOf(bookWith(misplaced))).not.toHaveProperty("belongs_to");
    expect(notebookForAi(bookWith(misplaced))).not.toMatch(/"b[12]"/u);
  });

  it("what only code reads reaches no AI: the leftover's kind, the two entries it is about, the words of an objection not taken, an example's place", () => {
    const everything = bookWith(elsewhere, misplaced,
      entry("N3", { kind: "CONFLICT", status: "OPEN", leftover: "CONFLICT", about: ["N1", "N2"], other: "The other", argument: "One side", reply: "The answer" }),
      entry("N4", { kind: "ATTACK", status: "SET_ASIDE", attack: "ANSWERED", reason: "It needs a proofing chamber.", what: "The contest formula" }),
      entry("N5", { kind: "EXAMPLE", status: "FOUND", page: { title: "A page", site: "example.org", link: null }, extract: { dig: null, path_id: "b1", label: "S1-1" } }));
    expect(notebookForAi(everything)).not.toMatch(/leftover|about|"what"|extract|contest|S1-1|CONFLICT|MISPLACED/u);
  });

  it("a notebook of stage 1 is read byte for byte as before", () => {
    const names = ["ref", "kind", "status", "path", "text", "attack", "page", "reason"] as const;
    const told = [["N1", "asked for", "found", null], ["N2", "settled by a path", "settled", "The dough"]] as const;
    const today = `[${told.map(([ref, kind, status, path]) => `{${names.map((name) => `"${name}":${JSON.stringify(
      { ref, kind, status, path, text: `Text of ${ref}`, attack: null, page: null, reason: null }[name])}`).join(",")}}`).join(",")}]`;
    expect(notebookForAi(bookWith(BOOK.entries[0]!, BOOK.entries[1]!))).toBe(today);
    expect(createHash("sha256").update(notebookForAi(BOOK)).digest("hex")).toBe("0f4827d868f56527e3489c387000c0a399d23a02d0b69dd9c3a11211d209cb63");
  });
});
