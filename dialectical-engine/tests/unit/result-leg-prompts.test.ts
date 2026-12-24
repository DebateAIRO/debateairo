// tests/unit/result-leg-prompts.test.ts
// Intent first, part 2, Task 2 (spec 2026-12-21 §6 part 2, §7 wordings C, D and E; plan decisions 3 and 4): in a result debate (the
// person asked to be given a thing) a path's opening and its first-round attack and support are asked with new sealed wording. Each new
// contract is today's counterpart with only the directive swapped, in the same answer form; the reader sentence and the language line are
// added as today. A leg without `result` is framed exactly as today, byte for byte. Data is made up.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LENGTH_GUIDANCE_START, type LengthGuide, type QuestionLanguage, type ReadingLevel } from "@debateai/kernel";
import { ProviderContentUnacceptedError, readPromptFrame, type ProviderCallRequest, type ProviderGateway, type PromptContract } from "@debateai/providers";
import {
  JUDGE_LEG_DIRECTIVES, JUDGE_PATH_ROOT_RESULT_DIRECTIVE, JUDGE_PATH_ROOT_V2_DIRECTIVE, JUDGE_RESULT_LEG_DIRECTIVES, JUDGE_SOURCES_VERSION_IN_USE,
  JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT, Judge, RESULT_LEG_SEALED_CONTRACTS, framedJudgePromptForTest, judgeConsiderationPromptContract,
  judgeConsiderationSourcesPromptContract, judgeLegFrameSpec, judgePathRootSourcesV2PromptContract, judgePathRootV2PromptContract,
  judgePromptContract, judgeSourcesPromptContract, type JudgeLeg
} from "@debateai/judgement";

/** Wordings C, D and E of the spec's section 7, their quoted lines joined by single spaces. */
const WORDING_C = "Settle this path's question for what the person asked to be given. Give the concrete answer first: the choice you would make "
  + "for this person, with its amounts and steps where it has them, one item to a line. Then give the reasons, with the views and the points you "
  + "were given, where they help. Build on the pages you were given where they help, and never copy a page's wording. Where an amount or a step "
  + "is your own judgement and not from a page, say so in a few words. Say plainly in one line what about it is not proven. Never mention the "
  + "material you were given or how the debate works. Speak to the person as \"you\".";
const WORDING_D = "An answer is only worth having if it survives being tested. Find the one thing most likely to make the answer named in "
  + "position_under_debate fail for this person, say why, and give the exact change that fixes it, with its amounts.";
const WORDING_E = "State and defend the strongest evidence that the answer named in position_under_debate works as written for this person.";
/** Decision 3: the three sentences of today's opening directive that the result opening keeps (the last one ends at "reader."). */
const KEPT_ROOT = "Words the person wrote are theirs: say them as theirs or leave them out, and never present them as a finding. When the claim "
  + "needs a fact that is not known, state it as an assumption about the world (\"this assumes that…\"), never as something the question or "
  + "anything you were given does not provide.";
const KEPT_ROLE = "Do not assume where the person lives or works, or what they are, unless the question says so, and never call them by a role "
  + "such as voter or reader.";
/** Decision 4: the support directive's first sentence stays. */
const SUPPORT_FIRST = "A fair debate requires a genuine supporting case for every position, judged on its own merits.";

const CLAIMS = ["unknown", "resolved"] as const;
type Claim = typeof CLAIMS[number];
const GUIDE: LengthGuide = { words: 120, languageCode: "ro", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
const Q = "Dă-mi un plan de două săptămâni pentru al doilea debarcader din orașul Harbour.";
const RO: QuestionLanguage = { code: "ro", name: "Romanian" };
const SOURCES = "[{\"for\":\"path_question\",\"pages\":[],\"extracts\":[]}]";
/** A fixed source of bytes, so two framings of one leg are the same bytes (production draws fresh ones). */
const FIXED = (size: number): Buffer => Buffer.alloc(size, 0x5a);

const rootLeg = (readingLevel: ReadingLevel | null, sources?: string, result?: true): JudgeLeg => ({
  kind: "path-root", pathTitle: "Whole-system costs", pathQuestion: "What would the pier cost to build and run each year?",
  viewpoints: "Costs: What would it cost to build?\nThe old pier is enough if it is repaired.", pointsRaised: "What about winter storms?",
  readingLevel, ...(sources === undefined ? {} : { sources }), ...(result === undefined ? {} : { result }) });
const arguingLeg = (kind: "support" | "attack", consideration?: string, sources?: string, result?: true): JudgeLeg => ({
  kind, positionUnderDebate: "Build the pier in two phases: piles in week one, decking in week two.",
  ...(consideration === undefined ? {} : { consideration }), ...(sources === undefined ? {} : { sources }), ...(result === undefined ? {} : { result }) });

/** One of the twenty: the result contract, today's counterpart, the two directives, and a leg of the matching shape. */
interface Case {
  readonly id: string;
  readonly result: PromptContract;
  readonly today: PromptContract;
  readonly todayDirective: string;
  readonly resultDirective: string;
  readonly leg: (result?: true) => JudgeLeg;
}

const casesOf = (): readonly Case[] => {
  const sealed = new Map(RESULT_LEG_SEALED_CONTRACTS.map((contract) => [contract.contractId, contract]));
  const at = (id: string): PromptContract => sealed.get(id) ?? (() => { throw new Error(`missing ${id}`); })();
  const cases: Case[] = [];
  for (const [sourced, suffix] of [[false, "v1"], [true, "sources.v1"]] as const) {
    for (const claim of CLAIMS) {
      cases.push({ id: `judge.path-root.result.${claim}.${suffix}`, result: at(`judge.path-root.result.${claim}.${suffix}`),
        today: sourced ? judgePathRootSourcesV2PromptContract(claim) : judgePathRootV2PromptContract(claim),
        todayDirective: JUDGE_PATH_ROOT_V2_DIRECTIVE, resultDirective: JUDGE_PATH_ROOT_RESULT_DIRECTIVE,
        leg: (result) => rootLeg("plain", sourced ? SOURCES : undefined, result) });
    }
  }
  for (const polarity of ["support", "attack"] as const) {
    const shapes: readonly [string, boolean, boolean, (claim: Claim) => PromptContract][] = [
      ["length.v1", false, false, (claim) => judgePromptContract(polarity, claim, true)],
      ["length.v1", true, false, (claim) => judgeConsiderationPromptContract(polarity, claim, true)],
      ["sources.v1", false, true, (claim) => judgeSourcesPromptContract(polarity, claim, JUDGE_SOURCES_VERSION_IN_USE)],
      ["sources.v1", true, true, (claim) => judgeConsiderationSourcesPromptContract(polarity, claim, JUDGE_SOURCES_VERSION_IN_USE)]
    ];
    for (const [suffix, considered, sourced, today] of shapes) {
      for (const claim of CLAIMS) {
        const id = `judge.${polarity}.result.${considered ? "consideration." : ""}${claim}.${suffix}`;
        cases.push({ id, result: at(id), today: today(claim), todayDirective: JUDGE_LEG_DIRECTIVES[polarity],
          resultDirective: JUDGE_RESULT_LEG_DIRECTIVES[polarity],
          leg: (result) => arguingLeg(polarity, considered ? "Winter storms close the bay for a week." : undefined, sourced ? SOURCES : undefined, result) });
      }
    }
  }
  return cases;
};
const claimOf = (id: string): Claim => (id.includes(".unknown.") ? "unknown" : "resolved");

const IDS = [
  "judge.path-root.result.unknown.v1", "judge.path-root.result.resolved.v1",
  "judge.path-root.result.unknown.sources.v1", "judge.path-root.result.resolved.sources.v1",
  ...(["support", "attack"] as const).flatMap((polarity) => [
    `judge.${polarity}.result.unknown.length.v1`, `judge.${polarity}.result.resolved.length.v1`,
    `judge.${polarity}.result.consideration.unknown.length.v1`, `judge.${polarity}.result.consideration.resolved.length.v1`,
    `judge.${polarity}.result.unknown.sources.v1`, `judge.${polarity}.result.resolved.sources.v1`,
    `judge.${polarity}.result.consideration.unknown.sources.v1`, `judge.${polarity}.result.consideration.resolved.sources.v1`
  ])
];

const systemOf = (packet: { messages: readonly { role: string; content: string }[] }) => packet.messages.find((m) => m.role === "system")!.content;
const usersOf = (packet: { messages: readonly { role: string; content: string }[] }) => packet.messages.filter((m) => m.role !== "system");
const occurrences = (text: string, part: string) => text.split(part).length - 1;

describe("the three directives", () => {
  it("the opening is wording C, then the three kept sentences of today's opening; they are today's words, taken from it", () => {
    expect(JUDGE_PATH_ROOT_RESULT_DIRECTIVE).toBe(`${WORDING_C} ${KEPT_ROOT} ${KEPT_ROLE}`);
    expect(JUDGE_PATH_ROOT_V2_DIRECTIVE).toContain(` ${KEPT_ROOT} `);
    // The last kept sentence is today's up to "reader", with a full stop for its ": speak to them as …" tail.
    expect(JUDGE_PATH_ROOT_V2_DIRECTIVE).toContain(` ${KEPT_ROLE.slice(0, -1)}: speak to them as "you"`);
    expect(JUDGE_PATH_ROOT_RESULT_DIRECTIVE).not.toContain("Write one claim on what this angle shows");
  });

  it("the attack is wording D; the support is its first sentence of today, then wording E", () => {
    expect(JUDGE_RESULT_LEG_DIRECTIVES).toEqual({ support: `${SUPPORT_FIRST} ${WORDING_E}`, attack: WORDING_D });
    expect(Object.isFrozen(JUDGE_RESULT_LEG_DIRECTIVES)).toBe(true);
    expect(JUDGE_LEG_DIRECTIVES.support.startsWith(`${SUPPORT_FIRST} `)).toBe(true);
  });

  it("live in their own file, marked as the owners' drafted wording sealed as a new version; today's directives keep their bytes", () => {
    const source = readFileSync(join(process.cwd(), "packages/judgement/src/result-leg-prompts.ts"), "utf8");
    expect(occurrences(source, "// OWNER WORDING — drafted 2026-12-21 in the approved design; sealed as a new version.")).toBe(3);
    expect(source).not.toContain("OWNER WORDING — approved; sealed");
    expect(JUDGE_PATH_ROOT_V2_DIRECTIVE.startsWith("Write one claim on what this angle shows about the person's question")).toBe(true);
    expect(JUDGE_LEG_DIRECTIVES.attack.startsWith("A fair debate requires the strongest genuine counter-position")).toBe(true);
  });
});

describe("the twenty contracts", () => {
  it("are named in their fixed order, in a frozen list that the judge seal does not hold", () => {
    expect(RESULT_LEG_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(IDS);
    expect(IDS).toHaveLength(20);
    expect(Object.isFrozen(RESULT_LEG_SEALED_CONTRACTS)).toBe(true);
    for (const contract of RESULT_LEG_SEALED_CONTRACTS) {
      expect(Object.isFrozen(contract), contract.contractId).toBe(true);
      expect(JUDGEMENT_PROMPT_CONTRACT_FINGERPRINT_TEXT, contract.contractId).not.toContain(contract.contractId);
    }
  });

  it("each is its counterpart of today with only the directive swapped, in the same answer form", () => {
    expect(casesOf().map((one) => one.id)).toEqual(IDS);
    for (const one of casesOf()) {
      expect(occurrences(one.today.instruction, one.todayDirective), one.id).toBe(1);
      expect(one.result.instruction, one.id).toBe(one.today.instruction.replace(one.todayDirective, one.resultDirective));
      expect(one.result.instruction, one.id).not.toContain(one.todayDirective);
      expect(one.result.answerForm, one.id).toBe(one.today.answerForm);
    }
  });
});

describe("which contract a leg is framed under", () => {
  it("a leg marked result takes its result contract and today's material table; without the mark, today's contract", () => {
    for (const one of casesOf()) {
      const claim = claimOf(one.id);
      const result = judgeLegFrameSpec(one.leg(true), claim, true);
      const today = judgeLegFrameSpec(one.leg(), claim, true);
      expect(result.contract.contractId, one.id).toBe(one.id);
      expect(today.contract.contractId, one.id).toBe(one.today.contractId);
      expect(result.materialFields, one.id).toEqual(today.materialFields);
    }
  });

  it("the framed packet is today's with the directive and the id swapped: the reader sentence, the language line and the material as today", () => {
    for (const one of casesOf()) {
      const claim = claimOf(one.id);
      const today = framedJudgePromptForTest(one.leg(), Q, "Romanian", claim, RO, GUIDE, FIXED).packet;
      const result = framedJudgePromptForTest(one.leg(true), Q, "Romanian", claim, RO, GUIDE, FIXED).packet;
      expect(readPromptFrame(result).contractId, one.id).toBe(one.id);
      expect(systemOf(result), one.id).toBe(systemOf(today).replace(one.todayDirective, one.resultDirective)
        .replace(`${one.today.contractId})`, `${one.id})`));
      expect(usersOf(result), one.id).toEqual(usersOf(today));
    }
    // With no reading level, no reader sentence and no reader field, as today.
    const none = framedJudgePromptForTest(rootLeg(null, undefined, true), Q, "Romanian", "resolved", RO, GUIDE, FIXED).packet;
    const noneToday = framedJudgePromptForTest(rootLeg(null), Q, "Romanian", "resolved", RO, GUIDE, FIXED).packet;
    expect(systemOf(none)).toBe(systemOf(noneToday).replace(JUDGE_PATH_ROOT_V2_DIRECTIVE, JUDGE_PATH_ROOT_RESULT_DIRECTIVE)
      .replace("judge.path-root.resolved.v2)", "judge.path-root.result.resolved.v1)"));
    expect(readPromptFrame(none).fields.map((field) => field.name)).not.toContain("reader");
  });

  it("an attack or support marked result is always told its length", () => {
    for (const polarity of ["support", "attack"] as const) {
      expect(() => judgeLegFrameSpec(arguingLeg(polarity, undefined, undefined, true), "resolved", false))
        .toThrowError(expect.objectContaining({ code: "JUDGE_RESULT_LEG_UNLENGTHED" }));
      expect(() => framedJudgePromptForTest(arguingLeg(polarity, "C", undefined, true), Q, "Romanian", "resolved", RO, null))
        .toThrowError(expect.objectContaining({ code: "JUDGE_RESULT_LEG_UNLENGTHED" }));
    }
    expect(() => judgeLegFrameSpec(rootLeg(null, undefined, true), "resolved", false))
      .toThrowError(expect.objectContaining({ code: "JUDGE_PATH_ROOT_UNLENGTHED" }));
  });

  it("a leg without the mark is framed byte for byte as before this change (today's packets, pinned)", () => {
    // The packets of every leg shape the result wording touches, framed with fixed bytes; the pin was taken before the change.
    const legs: JudgeLeg[] = [rootLeg("plain"), rootLeg("plain", SOURCES), ...(["support", "attack"] as const).flatMap((polarity) => [
      arguingLeg(polarity), arguingLeg(polarity, "Winter storms close the bay for a week."), arguingLeg(polarity, undefined, SOURCES),
      arguingLeg(polarity, "Winter storms close the bay for a week.", SOURCES)])];
    const packets = legs.flatMap((leg) => CLAIMS.flatMap((claim) => [framedJudgePromptForTest(leg, Q, "Romanian", claim, RO, GUIDE, FIXED).packet,
      framedJudgePromptForTest(leg, Q, "English", claim, null, GUIDE, FIXED).packet]));
    packets.push(framedJudgePromptForTest(rootLeg(null), Q, "Romanian", "unknown", RO, GUIDE, FIXED).packet);
    packets.push(framedJudgePromptForTest(arguingLeg("attack"), Q, "Romanian", "unknown", RO, null, FIXED).packet);
    expect(createHash("sha256").update(JSON.stringify(packets)).digest("hex")).toBe("02755fe96df9312897c6d86fd7e3c7e7e989d420043891b9a39533359c7f6fa6");
  });
});

describe("the result opening's claim", () => {
  it("still runs the process-talk check: a claim that says what the question does not give is asked again", async () => {
    const seen: string[] = [];
    const judgement = (statement: string) => JSON.stringify({ statement, way_of_knowing: "REASONING", locator: null, restatement_text: statement,
      restatement_status: "PASS", value_laden: false, claim_type: "unknown", steelman: { summary: statement, fidelity: 0.7 },
      critic: { summary: "It may not hold.", counterargumentStrength: 0.3, basis: "PLAUSIBLE_COUNTER" }, evidence: { quality: 0.7, relevance: 0.7 },
      context: { fit: 0.7, ambiguityFlags: [] }, fallacy: { severity: 0.2, fatalFlags: [] } });
    const gateway: ProviderGateway = {
      call: async (request: ProviderCallRequest) => {
        seen.push(readPromptFrame({ messages: request.packet.messages.slice(0, 2) }).contractId);
        for (const statement of ["The question does not provide data on who holds power, so this is an assumption.",
          "The security services take power.\nThe army stays united in the first months."]) {
          seen.push(request.classifyContent!(judgement(statement)).parseStatus);
        }
        throw new ProviderContentUnacceptedError(1, "SCHEMA_FAILED", "probe", "artifact:probe", "ledger:probe");
      }
    } as ProviderGateway;
    await expect(new Judge(gateway).judge({ runId: "r", subjectItemId: "s", callSiteKey: "JUDGE:root:1",
      questionLine: "What happens if the war is lost?", argumentLanguageName: "English",
      leg: { kind: "path-root", pathTitle: "Power", pathQuestion: "Who would hold power?", viewpoints: "Power: who?",
        pointsRaised: "The army.", readingLevel: null, result: true },
      providerRef: "p", contractHash: "h", bound: { maxAttempts: 1, tokenCeiling: 256, deadlineMs: 5_000 },
      length: { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord } })).rejects.toBeDefined();
    expect(seen).toEqual(["judge.path-root.result.unknown.v1", "SCHEMA_FAILED", "PARSED"]);
  });
});
