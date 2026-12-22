// tests/unit/web-quote-translated.test.ts
// A Romanian dig served points with whole English sentences of their sources inside them: readers copy extracts word for word,
// and the arguing AIs copied them as given. The owner's rule: an AI that argues from a quote in another language gives it in a
// faithful translation into the debate's language, never the foreign sentence. So every arguing sources variant has a second
// version that says so, the review and the graders a second version that counts a faithful translation as the extract saying
// it, and the reply language check refuses a quoted foreign sentence (re-asked). No new call. Made-up material only.
import { describe, expect, it } from "vitest";
import { DIG_RESULT_REPORT_SEALED_CONTRACTS, PATH_REWRITE_V4_SEALED_CONTRACTS } from "@debateai/story";
import {
  JUDGE_INSTRUCTIONS_WITH_SOURCES, JUDGE_SOURCES_VERSION_IN_USE, JUDGE_PATH_ROOT_SOURCES_MATERIAL_FIELDS, Judge, PANEL_SOURCES_PROMPT_CONTRACT,
  PANEL_SOURCES_V2_PROMPT_CONTRACT, WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE, WEB_QUOTE_TRANSLATED_SEALED_CONTRACTS, WEB_TRANSLATED_QUOTE_CHECK_SENTENCE,
  framedJudgePromptForTest, judgePathRootSourcesV2PromptContract, judgeSourcesSealedContracts, resolveWayOfKnowing, reviewSourcesPromptContract,
  type JudgeInput, type JudgeLeg
} from "@debateai/judgement";
import { LENGTH_GUIDANCE_START, replyTextHasForeignQuote, type LengthGuide } from "@debateai/kernel";
import { readPromptFrame, type ProviderGateway } from "@debateai/providers";
import { ENGINE_SEALED_CONTRACT_IDS } from "../../apps/runner/src/engine-contracts.js";
import { debateWebPacks, legWithWebSources, type WebPack } from "../../apps/runner/src/web-packs.js";

const EXTRACT = "In 44% of the 64 cases, the EWI failed.";
const PACK: WebPack = { pathRef: "a1", pages: [{ pageId: "p1", rank: 1, title: "Early warning signals", site: "pnas.org", date: null, readDepth: "whole" }],
  extracts: [{ label: "S1-22", pageId: "p1", quote: EXTRACT }] };
const DEBATE = debateWebPacks([PACK])!;
const GUIDE: LengthGuide = { words: 120, languageCode: "ro", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord };
const RO = { code: "ro", name: "Romanian" } as const;
const QUESTION = "Ce indicatori arată direcția tranziției politice din Rusia?";

describe("the wording (drafts, sealed after everything before them)", () => {
  it("the arguing sentence, and the check sentence for the review and the graders", () => {
    expect(WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE).toBe("When you quote an extract written in another language than the debate's, give the quoted "
      + "words as a faithful translation into the debate's language: exactly what the extract says, nothing added, nothing left out, numbers and "
      + "names kept. Never copy a sentence in another language into your text; the extract's id still goes in locator, and may stay in the text.");
    expect(WEB_TRANSLATED_QUOTE_CHECK_SENTENCE).toBe("A point may quote an extract in another language in a faithful translation: a translation "
      + "that says exactly what the extract says counts as the extract saying it; one that adds to it or changes its meaning does not.");
  });

  it("each of the fourteen v2s is its v1 with one sentence more, the same answer form; the v1s stay sealed, unused", () => {
    const one = [...judgeSourcesSealedContracts(1), PANEL_SOURCES_PROMPT_CONTRACT];
    const two = [...WEB_QUOTE_TRANSLATED_SEALED_CONTRACTS];
    expect(two.map((contract) => contract.contractId)).toEqual(one.map((contract) => contract.contractId.replace(/\.v1$/u, ".v2")));
    two.forEach((contract, at) => {
      const sentence = at < 12 ? WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE : WEB_TRANSLATED_QUOTE_CHECK_SENTENCE;
      expect(contract.instruction.replace(` ${sentence}`, "")).toBe(one[at]!.instruction);
      expect(contract.answerForm).toBe(one[at]!.answerForm);
    });
    expect(reviewSourcesPromptContract(0, 2)).toEqual(two[12]);
    expect(PANEL_SOURCES_V2_PROMPT_CONTRACT).toEqual(two[13]);
    // Reader 1's choice of pages, then the twenty-three V4 path steps and plain writers, the three grouped panel contracts, the dig brief,
    // the nine of what a dig gives back, the dig brief v2, the three writers whose form says the code's rules, the one check on a dig
    // of a public debate, the first debate's story v7, the report's graphics and the report's story v4 follow them; then intent first,
    // part 2's 26 (a result debate's wordings), then the result's fourteen (intent first, part 3a), then the end game's twelve (stage 1), last.
    const after = 1 + 23 + 3 + 1 + PATH_REWRITE_V4_SEALED_CONTRACTS.length + DIG_RESULT_REPORT_SEALED_CONTRACTS.length + 1 + 3 + 1 + 1 + 1 + 1 + 26 + 14 + 12;
    expect(after).toBe(97);
    expect(ENGINE_SEALED_CONTRACT_IDS.slice(-after - 14, -after)).toEqual(two.map((contract) => contract.contractId));
    for (const contract of one) expect(ENGINE_SEALED_CONTRACT_IDS).toContain(contract.contractId);
  });
});

describe("what the arguing AIs are asked", () => {
  const root: JudgeLeg = { kind: "assigned-root", assignedAnswer: "Da.", mapPoints: JSON.stringify({ for: [], against: [] }),
    engine: { pointsRaised: "[]", assumptions: "[]" } };

  it("a leg that reads sources asks its v2, which tells it to quote in a faithful translation", () => {
    expect(JUDGE_SOURCES_VERSION_IN_USE).toBe(2);
    const packet = framedJudgePromptForTest(legWithWebSources(root, DEBATE, { own: "a1" }), QUESTION, "Romanian", "resolved", RO, GUIDE).packet;
    expect(readPromptFrame(packet).contractId).toBe("judge.assigned-root.resolved.sources.v2");
    expect(packet.messages[0]!.content).toContain(WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE);
    // A leg without sources is unchanged.
    const plain = framedJudgePromptForTest(root, QUESTION, "Romanian", "resolved", RO, GUIDE).packet;
    expect(plain.messages[0]!.content).not.toContain(WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE);
  });

  it("a path debate's root with sources carries the same sentence", () => {
    expect(judgePathRootSourcesV2PromptContract("resolved").instruction).toContain(WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE);
    expect(JUDGE_PATH_ROOT_SOURCES_MATERIAL_FIELDS).toContain("sources");
    expect(JUDGE_INSTRUCTIONS_WITH_SOURCES).not.toContain(WEB_QUOTE_IN_DEBATE_LANGUAGE_SENTENCE);
  });
});

describe("a faithful translated quote is not punished by code", () => {
  const translatedPoint = "În 44% din cele 64 de cazuri, „indicatorul de avertizare a eșuat” (S1-22), deci un singur semnal nu ajunge.";

  it("the locator check reads only the extract's id: a point quoting the translation keeps 'looked up'", async () => {
    expect(resolveWayOfKnowing("LOOKED_UP", "S1-22", DEBATE.extractIds)).toEqual({ wayOfKnowing: "LOOKED_UP", locator: "S1-22" });
    const gateway: ProviderGateway = { call: async () => ({ rawArtifactRef: "a", ledgerEntryRef: "l", provider: "openai-compatible-http",
      model: "fixture/model", maker: "fixture", modelVersion: "v", content: JSON.stringify({
        statement: translatedPoint, way_of_knowing: "LOOKED_UP", locator: "S1-22", restatement_text: translatedPoint, restatement_status: "PASS",
        value_laden: false, steelman: { summary: "Semnalele greșesc des.", fidelity: 0.8 },
        critic: { summary: "Lacurile nu sunt state.", counterargumentStrength: 0.4, basis: "PLAUSIBLE_COUNTER" },
        evidence: { quality: 0.7, relevance: 0.9 }, context: { fit: 0.8, ambiguityFlags: [] }, fallacy: { severity: 0.1, fatalFlags: [] } }) }) };
    const input: JudgeInput = { runId: null, subjectItemId: "node:x", callSiteKey: "fixture:judge", questionLine: QUESTION, leg: { kind: "primary-root" },
      providerRef: "provider:test", contractHash: "contract:test", bound: { maxAttempts: 1, tokenCeiling: 64, deadlineMs: 5_000 },
      debateExtractIds: DEBATE.extractIds };
    expect(await new Judge(gateway).judge(input)).toMatchObject({ wayOfKnowing: "LOOKED_UP", locator: "S1-22", wayOfKnowingDowngrade: null });
  });

  it("the language check passes the translated quote and refuses the copied English one", () => {
    expect(replyTextHasForeignQuote({ tag: "ro", script: "Latin" }, translatedPoint)).toBe(false);
    expect(replyTextHasForeignQuote({ tag: "ro", script: "Latin" }, `Autorii scriu „${EXTRACT}” (S1-22).`)).toBe(true);
  });
});
