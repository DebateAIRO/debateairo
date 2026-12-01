// tests/unit/writers-plain-and-on-purpose.test.ts
// What the writing AIs put in front of a reader. A real Romanian debate ("What will happen if Russia loses the war? … I want it to
// make a personal or professional decision.") showed four faults, each held here:
//  A. the answers told the reader how they were made ("your wording is weighed as your view", "compared with the earlier report…",
//     "the question gives no data on…"): the writers' new words forbid it, and code sends a slip back to the same writer through the
//     call's own follow-up, on the Free plan's single round too;
//  B. the answer did not say what the findings mean for what the person wants the answer for, and assumed where they live: the writers
//     end with the purpose and assume nothing about the reader; the AIs' own choice of paths keeps a practical one;
//  C. a public report's writer was told neither the debate's language nor a reading level;
//  D. the report's short answer was the answer's first paragraph again.
// Data is made up, except the Romanian sentences, which are the reader's text from that debate.
import { describe, expect, it } from "vitest";
import { InvestigationReportStorySchema, type PublicMaterial, type StartMenu } from "@debateai/contract";
import {
  ADDRESS_FORM_SENTENCE, DIGNITY_OPENING_PHRASES, LENGTH_GUIDANCE_START, argumentLanguageDirective, questionLanguageSentence, PROCESS_TALK_PHRASES, TEXT_OPENS_WITH_THE_DIGNITY_FRAMING, dignityOpeningAskedOnce,
  opensWithDignityFraming, TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE, processTalkIn, processTalkIssues, type QuestionLanguage
} from "@debateai/kernel";
import {
  CONTENT_RULE_TEXT, CONTENT_RULE_V1_TEXT, CONTENT_RULE_V2_ID, CONTENT_RULE_V2_RULE_4, CONTENT_RULE_V2_TEXT, ProviderContentUnacceptedError, buildFramedPrompt,
  contentFollowUpSentence, readPromptFrame, schemaFailureLocator, type ProviderCallRequest, type ProviderGateway
} from "@debateai/providers";
import {
  ASK_CLARIFY_SEALED_CONTRACTS, ASK_CLARIFY_V3_PROMPT_CONTRACT, ASK_CLARIFY_V4_ADDRESS_SENTENCE, ASK_CLARIFY_V4_PROMPT_CONTRACT, JUDGE_PATH_ROOT_DIRECTIVE,
  JUDGE_PATH_ROOT_V2_DIRECTIVE, Judge, framedAskClarify, PATH_ROOT_V2_SEALED_CONTRACTS, judgeLegFrameSpec
} from "@debateai/judgement";
import {
  PATH_REWRITE_CHECKER_V3_INSTRUCTION, PATH_REWRITE_REPLY_ISSUES, PATH_REWRITE_V3_SEALED_CONTRACTS, PATH_REWRITE_WRITER_V2_INSTRUCTION,
  PATH_REWRITE_V3_VERDICT_SENTENCE, PATH_REWRITE_WRITER_V3_INSTRUCTION, REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT, REPORT_PLAIN_SEALED_CONTRACTS, REPORT_REPLY_ISSUES,
  REPORT_STORY_CHECKER_V2_INSTRUCTION, REPORT_STORY_WRITER_V2_INSTRUCTION, REPORT_WRITER_FOLLOW_UPS_LINES, REPORT_WRITER_INVESTIGATION_LINES,
  REPORT_WRITER_LATER_VERSION_LINE, REPORT_WRITER_ONE_DEBATE_LINES, PATH_FINAL_V6_SEALED_CONTRACTS, STORY_PATHS_CHECK_V6_INSTRUCTION, STORY_PATHS_INSTRUCTION,
  STORY_PATHS_V6_INSTRUCTION, WRITER_ADDRESS_SENTENCE, WRITER_PLACE_SENTENCE, pathRewriteReplyIssues,
  reportAnswerIssues, reportAnswerV6Contract, reportStoryIssues, shortAnswerRepeatsTheAnswer, type PathRewriteDraft, type ReportAnswerDraft
} from "@debateai/story";
import { engineSealedContracts } from "../../apps/runner/src/engine-contracts.js";
import { closeInvestigation, type InvestigationReportContent } from "../../apps/runner/src/investigation-close.js";
import { dossierFromMaterial, publicLanguageOf } from "../../apps/runner/src/public-tree-sources.js";
import { pathPlanFromMenu, pathPlanFromMenuForPurpose } from "../../apps/ui/lib/v4/pathPlan.js";
import {
  closingOf, contractOf, fittingAnswer, fittingStory, memoryReports, satisfiedCheck, settingsOver, team
} from "../support/investigation-close-world.js";

/* ----------------------------------------------------------------- A: the phrases */

/** The reader's own text from the Russian debate, each sentence an old instruction said back. */
const SEEN = Object.freeze({
  weighed: "Formularea ta, care tratează indicatorii ca reper și semnalele de pericol ca avertisment, este cântărită ca opinia ta, nu ca o constatare.",
  earlierReport: "Față de raportul anterior, care vorbea despre un sprijin parțial mai larg pentru continuitate, verificarea ulterioară a redus acest sprijin la unul slab.",
  noCheck: "Nicio verificare suplimentară nu a schimbat această concluzie.",
  earlierInvestigation: "Investigația anterioară concluzionase că nicio verificare nu schimbă concluzia.",
  questionGivesNo: "Asta este o presupunere, nu un fapt — întrebarea nu furnizează date despre structurile de putere rusești.",
  materialOffersNo: "Ipoteza cea mai susținută, dat fiind că materialul nu oferă puncte sau dovezi concrete, este că aceleași instituții ar rămâne."
});
const QUESTION_RO = "Ce se va întâmpla dacă Rusia va pierde războiul? Îl vreau pentru a lua o decizie personală sau profesională.";

describe("A: the process phrases", () => {
  it("are data, per language, phrases and never one ordinary word", () => {
    expect(Object.keys(PROCESS_TALK_PHRASES)).toEqual(["en", "ro"]);
    for (const [language, list] of Object.entries(PROCESS_TALK_PHRASES)) {
      expect(list.length, language).toBeGreaterThan(10);
      for (const entry of list) expect(entry.phrase.trim().split(/\s+/u).length, entry.phrase).toBeGreaterThanOrEqual(2);
    }
  });

  it("find every sentence the reader met in the Russian debate, with or without diacritics", () => {
    for (const [name, sentence] of Object.entries(SEEN)) {
      expect(processTalkIn(sentence, QUESTION_RO), name).not.toBeNull();
      const plain = sentence.normalize("NFD").replace(/\p{M}+/gu, "");
      expect(processTalkIn(plain, QUESTION_RO), `${name} without diacritics`).not.toBeNull();
    }
    // The cedilla letters some keyboards still type are the same letters.
    expect(processTalkIn("Investigaţia anterioară a spus altceva.")).toBe("investigatia anterioara");
  });

  it("find the English ones", () => {
    for (const sentence of ["Compared with the earlier report, the support is weaker.", "The question does not provide data on who holds power.",
      "Since the material does not offer concrete points, this is an assumption.", "Your wording is weighed as your view, not as a finding.",
      "Unlike the previous answer, this one is more careful."]) {
      expect(processTalkIn(sentence), sentence).not.toBeNull();
    }
  });

  // The false alarms considered: ordinary words the phrases are made of, and questions that are themselves about a report, an
  // investigation or a material.
  it("leave ordinary sentences alone, and a phrase the question itself is about", () => {
    const ordinary = [
      "Răspunsul depinde de cine controlează armata în primele săptămâni.",
      "Costurile sunt cântărite față de beneficii, iar riscul rămâne mare.",
      "The costs are weighed against the benefits.",
      "The question of who pays the salaries stays open.",
      "This assumes that the security services stay united.",
      "Asta presupune că serviciile de securitate rămân unite.",
      "A report by the central bank would settle it.",
      "If you live or do business in the region, watch whether wages are paid on time."
    ];
    for (const sentence of ordinary) expect(processTalkIn(sentence, QUESTION_RO), sentence).toBeNull();
    // A question about a building material, or about a report, uses those words itself: they are not process talk there.
    expect(processTalkIn("Materialul nu rezistă la temperaturi mari.", "Ce material ar trebui să folosesc pentru acoperiș?")).toBeNull();
    expect(processTalkIn("Materialul nu rezistă la temperaturi mari.", QUESTION_RO)).not.toBeNull();
    expect(processTalkIn("The material does not conduct heat well.", "Which material should I use for the roof?")).toBeNull();
    expect(processTalkIn("The earlier report from the IPCC was more cautious.", "What did the IPCC report say about sea levels?")).toBeNull();
    expect(processTalkIn("Raportul anterior al Băncii Mondiale era mai prudent.", "Ce spune raportul Băncii Mondiale despre inflație?")).toBeNull();
  });

  it("name every member that holds one, at its path, under the code the follow-up says in plain words", () => {
    const answer = { segments: [{ text: "Instituțiile contează cel mai mult.", rests_on: [] }, { text: SEEN.earlierReport, rests_on: [] }] };
    const issues = processTalkIssues(answer, ["segments.*.text"], QUESTION_RO);
    expect(issues).toEqual([{ code: "custom", path: ["segments", 1, "text"], message: TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE }]);
    const located = schemaFailureLocator({ parseStatus: "SCHEMA_FAILED", parseError: JSON.stringify(issues) });
    expect(located).toEqual({ code: TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE, path: "segments.1.text" });
    expect(contentFollowUpSentence(TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE)).toContain("instead of about the question itself");
  });
});

/* ----------------------------------------------------------------- A and B: the new words */

describe("A and B: the writers' new words", () => {
  it("are sealed, each a new id; the sealed words they replace stay as they were", () => {
    const sealed = new Set(engineSealedContracts().map((contract) => contract.contractId));
    const drafts = [...REPORT_PLAIN_SEALED_CONTRACTS, ...PATH_REWRITE_V3_SEALED_CONTRACTS, ...PATH_ROOT_V2_SEALED_CONTRACTS, ...PATH_FINAL_V6_SEALED_CONTRACTS];
    expect(drafts.map((contract) => contract.contractId)).toEqual(["report.answer.v6", "report.answer.follow-ups.v6", "report.answer.later.v6",
      "report.answer.later.follow-ups.v6", "report.answer-check.v5", "report.story.v2", "report.story-check.v2", "path-rewrite.writer.v3",
      "path-rewrite.checker.v3", "judge.path-root.unknown.v2", "judge.path-root.resolved.v2", "judge.path-root.unknown.sources.v2",
      "judge.path-root.resolved.sources.v2", "story.paths.v6", "story.paths-check.v6"]);
    expect(drafts.filter((contract) => !sealed.has(contract.contractId))).toEqual([]);
    expect(REPORT_WRITER_INVESTIGATION_LINES).toContain("A view marked as the person's is theirs: weigh it, and never present it as a finding.");
  });

  it("no writer is told to weigh the person's view, to say what an earlier report changed, or what the question does not give", () => {
    const writers = [...REPORT_PLAIN_SEALED_CONTRACTS.map((contract) => contract.instruction), PATH_REWRITE_WRITER_V3_INSTRUCTION, JUDGE_PATH_ROOT_V2_DIRECTIVE,
      STORY_PATHS_V6_INSTRUCTION];
    for (const words of writers) {
      expect(words).not.toContain("weigh it");
      expect(words).not.toContain("weigh them");
      expect(words).not.toContain(REPORT_WRITER_LATER_VERSION_LINE);
      expect(words).not.toContain("say plainly that it is an assumption");
    }
    expect(PATH_REWRITE_WRITER_V2_INSTRUCTION).toContain("weigh it");
    expect(JUDGE_PATH_ROOT_DIRECTIVE).toContain("When the claim needs a fact the question does not give, say plainly that it is an assumption.");
    expect(JUDGE_PATH_ROOT_V2_DIRECTIVE).toContain("state it as an assumption about the world");
    expect(JUDGE_PATH_ROOT_V2_DIRECTIVE).toContain("never call them by a role such as voter or reader");
  });

  it("the path rewrite's v3 writer reads each dig path's own verdict, and a path that fell or was set aside is never support", () => {
    expect(PATH_REWRITE_V3_VERDICT_SENTENCE).toBe("Each dig path may carry `verdict`, the dig's own finding for that path (HELD_UP, PARTLY_HELD, "
      + "FELL or SET_ASIDE): when it is FELL or SET_ASIDE, say plainly in the rewrite that the position did not hold, and do not present "
      + "it as support.");
    // Right after the line on each answer the dig weighed; the sealed v2 does not carry it.
    expect(PATH_REWRITE_WRITER_V3_INSTRUCTION).toContain(`write one line saying what it was and what became of it. ${PATH_REWRITE_V3_VERDICT_SENTENCE}\n\n`);
    expect(PATH_REWRITE_WRITER_V3_INSTRUCTION.split(PATH_REWRITE_V3_VERDICT_SENTENCE)).toHaveLength(2);
    expect(PATH_REWRITE_WRITER_V2_INSTRUCTION).not.toContain("`verdict`");
  });

  it("the line on the follow-up debates is sent only when the material holds them", () => {
    expect(reportAnswerV6Contract({ followUps: false, later: false }).instruction).toContain(REPORT_WRITER_ONE_DEBATE_LINES);
    for (const later of [false, true]) {
      expect(reportAnswerV6Contract({ followUps: false, later }).instruction).not.toContain("follow-up debates changed");
      expect(reportAnswerV6Contract({ followUps: true, later }).instruction).toContain(REPORT_WRITER_FOLLOW_UPS_LINES);
    }
  });

  it("every answer writer ends with the purpose, assumes nothing about where the reader is, and keeps one familiar form of address", () => {
    for (const contract of REPORT_PLAIN_SEALED_CONTRACTS.filter((one) => one.contractId.startsWith("report.answer."))) {
      expect(contract.instruction, contract.contractId).toContain("If the question says what the answer is for, end with what the findings mean for that purpose");
      expect(contract.instruction, contract.contractId).toContain(WRITER_PLACE_SENTENCE);
      expect(contract.instruction, contract.contractId).toContain(WRITER_ADDRESS_SENTENCE);
    }
    expect(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction).toContain("the answer must end with what the findings mean for that purpose");
    expect(REPORT_ANSWER_CHECK_V5_PROMPT_CONTRACT.instruction).toContain("assume nothing about where the person lives");
    expect(REPORT_STORY_WRITER_V2_INSTRUCTION).toContain(WRITER_PLACE_SENTENCE);
    expect(REPORT_STORY_CHECKER_V2_INSTRUCTION).toContain("one form of address throughout");
    expect(PATH_REWRITE_CHECKER_V3_INSTRUCTION).toContain("assumes nothing about where the person lives");
    expect(WRITER_PLACE_SENTENCE).toContain("if you live or do business there");
    // The owner chose the familiar form; the clarifying questions' draft says the same.
    expect(WRITER_ADDRESS_SENTENCE).toContain("the familiar form their language uses between people who know each other (in Romanian, \"tu\")");
    // A writer whose calls carry no language sentence says the form itself; the path root writer and the first debate's story are told it
    // by the language sentence every call of theirs carries (ADDRESS_FORM_SENTENCE), so their own words do not say it twice.
    for (const words of [PATH_REWRITE_WRITER_V3_INSTRUCTION, REPORT_STORY_WRITER_V2_INSTRUCTION]) {
      expect(words).toContain("familiar form");
      expect(words).not.toContain("polite form");
    }
    for (const words of [JUDGE_PATH_ROOT_V2_DIRECTIVE, STORY_PATHS_V6_INSTRUCTION]) expect(words).not.toContain("familiar form");
    expect(ADDRESS_FORM_SENTENCE).toBe("Where a text speaks to the person who asked, use the familiar form of \u201Cyou\u201D that their language uses "
      + "between people who know each other (in Romanian, \u201Ctu\u201D), and keep that one form.");
    // No character JSON escapes: the directive appears on the wire byte for byte.
    expect(JSON.stringify(ADDRESS_FORM_SENTENCE)).toBe(`"${ADDRESS_FORM_SENTENCE}"`);
    expect(questionLanguageSentence(ROMANIAN).endsWith(` ${ADDRESS_FORM_SENTENCE}`)).toBe(true);
    expect(argumentLanguageDirective("Romanian").endsWith(` ${ADDRESS_FORM_SENTENCE}`)).toBe(true);
    // The first debate's story: its summary ends with the purpose too, and its check's last criterion says so.
    expect(STORY_PATHS_V6_INSTRUCTION).toContain("end the summary with what the findings mean for that purpose");
    expect(STORY_PATHS_V6_INSTRUCTION).toContain(WRITER_PLACE_SENTENCE);
    expect(STORY_PATHS_CHECK_V6_INSTRUCTION).toContain("the summary ends with what the findings mean for that purpose");
    expect(STORY_PATHS_INSTRUCTION).toContain("weigh them");
  });

  it("a path's root claim is asked under version 2", () => {
    const spec = judgeLegFrameSpec({ kind: "path-root", pathTitle: "T", pathQuestion: "Q?", viewpoints: "V", pointsRaised: "P", readingLevel: null },
      "resolved", true);
    expect(spec.contract.contractId).toBe("judge.path-root.resolved.v2");
  });
});

/* ----------------------------------------------------------------- A and D: the report, on the Free plan's single round */

const PROCESS_ANSWER = JSON.stringify({ segments: [{ text: "Build the pier for rush hour. Compared with the earlier report, the dig made winter "
  + "look less important.", rests_on: ["A1"] }] });

describe("A and D: a slip is sent back to the same writer inside the round, on the Free plan too", () => {
  it("an answer that speaks of the earlier report, and a short answer that repeats the answer, are each asked again once; the report is clean", async () => {
    const asked = new Map<string, number>();
    const haiku = (packet: Parameters<typeof fittingStory>[0]): string => {
      const contract = contractOf(packet);
      const at = (asked.get(contract) ?? 0) + 1;
      asked.set(contract, at);
      if (contract.startsWith("report.story")) {
        const fitting = JSON.parse(fittingStory(packet)) as Record<string, unknown>;
        // The first story copies the answer's first sentence word for word as its short answer.
        return at === 1 ? JSON.stringify({ ...fitting, short_answer: "Build the pier for rush hour; winter crowds do not need it, so expect it half empty from November." })
          : JSON.stringify(fitting);
      }
      return at === 1 ? PROCESS_ANSWER : fittingAnswer();
    };
    const store = memoryReports();
    const vendors = team({ haiku, glm: satisfiedCheck });
    expect(await closeInvestigation(settingsOver({ store, vendors, free: true }), closingOf())).toBe("RECORDED");
    // One round each (Free's), no second story round: the slips were taken back inside the round, by the call's own follow-up.
    expect(store.records[0]).toMatchObject({ outcome: "READY", storyOutcome: "READY", answerRounds: 1, storyRounds: 1 });
    expect(vendors.haiku.requests.map((request) => contractOf(request.packet))).toEqual(["report.answer.follow-ups.v6", "report.story.v2"]);
    const content = store.contents.get(store.records[0]!.reportId) as InvestigationReportContent;
    expect(content.answer.segments.join(" ")).not.toContain("earlier report");
    expect(InvestigationReportStorySchema.parse(content.story).short_answer).toBe("Yes, for rush hour.");
    // What each writer's own classifier said of the slip, which is what its follow-up tells it.
    const [answerCall, storyCall] = vendors.haiku.requests as ProviderCallRequest[];
    const refusedAnswer = answerCall!.classifyContent!(PROCESS_ANSWER);
    expect(refusedAnswer.parseStatus).toBe("SCHEMA_FAILED");
    expect(schemaFailureLocator({ parseStatus: refusedAnswer.parseStatus, parseError: refusedAnswer.parseError! }).code)
      .toBe(TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE);
    const copied = JSON.stringify({ ...JSON.parse(fittingStory(storyCall!.packet)) as object,
      short_answer: "Build the pier for rush hour; winter crowds do not need it, so expect it half empty from November." });
    const refusedStory = storyCall!.classifyContent!(copied);
    expect(schemaFailureLocator({ parseStatus: refusedStory.parseStatus, parseError: refusedStory.parseError! }))
      .toEqual({ code: REPORT_REPLY_ISSUES.shortAnswerRepeats, path: "short_answer" });
  });

  it("a short answer repeats the answer only when one of its sentences of six words or more is in it word for word", () => {
    const answer: ReportAnswerDraft = { segments: [{ text: "Nu există un răspuns sigur. În primii 1–2 ani după o înfrângere totală, rezultatul "
      + "depinde în primul rând de instituții.", rests_on: [] }] };
    expect(shortAnswerRepeatsTheAnswer("În primii 1-2 ani după o înfrângere totală, rezultatul depinde în primul rând de instituții.", answer)).toBe(true);
    expect(shortAnswerRepeatsTheAnswer("Nu există un răspuns sigur.", answer)).toBe(false);
    expect(shortAnswerRepeatsTheAnswer("Totul depinde de cine ține armata unită în primele luni.", answer)).toBe(false);
  });

  it("code's own checks on an answer and a story name the slip at its member", () => {
    const index = { refs: new Set(["A1"]), cardRefs: [], questionLine: QUESTION_RO };
    expect(reportAnswerIssues({ segments: [{ text: SEEN.weighed, rests_on: ["A1"] }] }, index))
      .toEqual([{ code: "custom", path: ["segments", 0, "text"], message: TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE }]);
    expect(reportStoryIssues({ short_answer: "Depinde de instituții.", what_would_change: SEEN.noCheck, how_it_went: [], still_open: [] }, index))
      .toEqual([{ code: "custom", path: ["what_would_change"], message: TEXT_DESCRIBES_HOW_THE_ANSWER_WAS_MADE }]);
  });
});

/* ----------------------------------------------------------------- A: the path rewrite and the path's root claim */

describe("A: a path's rewrite and its root claim", () => {
  const draft = (summary: string): PathRewriteDraft => ({ line: "Instituțiile contează.", summary, what_changed: [{ text: "Sprijinul a scăzut.", rests_on: ["P1"] }],
    fate: "PARTLY_HELD", view: null, dig_paths: [] });
  const index = { pointRefs: new Set(["P1"]), digPathRefs: [], personWords: false, questionLine: QUESTION_RO };

  it("a rewrite that speaks of the material is refused at its member, after every other check", () => {
    expect(pathRewriteReplyIssues(draft(SEEN.materialOffersNo), index))
      .toEqual([{ code: "custom", path: ["summary"], message: PATH_REWRITE_REPLY_ISSUES.processTalk }]);
    expect(pathRewriteReplyIssues(draft("Instituțiile rămân, dar o ruptură e posibilă."), index)).toEqual([]);
  });

  it("a root claim that says what the question does not give is refused by the call's own classifier; a claim about the world is not", async () => {
    const seen: string[] = [];
    const judgement = (statement: string) => JSON.stringify({ statement, way_of_knowing: "REASONING", locator: null, restatement_text: statement,
      restatement_status: "PASS", value_laden: false, claim_type: "unknown", steelman: { summary: statement, fidelity: 0.7 },
      critic: { summary: "It may not hold.", counterargumentStrength: 0.3, basis: "PLAUSIBLE_COUNTER" }, evidence: { quality: 0.7, relevance: 0.7 },
      context: { fit: 0.7, ambiguityFlags: [] }, fallacy: { severity: 0.2, fatalFlags: [] } });
    const gateway: ProviderGateway = {
      call: async (request: ProviderCallRequest) => {
        seen.push(readPromptFrame({ messages: request.packet.messages.slice(0, 2) }).contractId);
        for (const statement of ["The question does not provide data on who holds power, so this is an assumption.",
          "This assumes that the security services stay united in the first months."]) {
          seen.push(request.classifyContent!(judgement(statement)).parseStatus);
        }
        throw new ProviderContentUnacceptedError(1, "SCHEMA_FAILED", "probe", "artifact:probe", "ledger:probe");
      }
    } as ProviderGateway;
    await expect(new Judge(gateway).judge({ runId: "r", subjectItemId: "s", callSiteKey: "JUDGE:root:1", questionLine: "What happens if the war is lost?",
      argumentLanguageName: "English", leg: { kind: "path-root", pathTitle: "Power", pathQuestion: "Who would hold power?", viewpoints: "Power: who?",
        pointsRaised: "The army.", readingLevel: null },
      providerRef: "p", contractHash: "h", bound: { maxAttempts: 1, tokenCeiling: 256, deadlineMs: 5_000 },
      length: { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord } })).rejects.toBeDefined();
    expect(seen).toEqual(["judge.path-root.unknown.v2", "SCHEMA_FAILED", "PARSED"]);
  });
});

/* ----------------------------------------------------------------- B: the paths the AIs choose */

const angle = (id: string, kind: StartMenu["angles"][number]["kind"]) => ({ angle_id: id, kind, label: `Angle ${id}` });
const viewpoint = (id: string, angleId: string) => ({ viewpoint_id: id, title: `Title ${id}`, question: `Question ${id}?`, why: "Why.", angle_id: angleId, repeat_ids: [] });
const menuPath = (ref: string, viewpointId: string) => ({ path_ref: ref, title: `Path ${ref}`, question: `Path ${ref}?`, viewpoint_ids: [viewpointId], put_together: false, is_new: false });
const MENU: StartMenu = {
  menu_id: "m".repeat(22), revision: 1, language: { code: "en", name: "English" },
  angles: [angle("g1", "OPPOSITE_CASE"), angle("g2", "SPECIFIC"), angle("g3", "ASKER_WORRY"), angle("g4", "PRACTICAL")],
  viewpoints: [viewpoint("pt11", "g1"), viewpoint("pt12", "g2"), viewpoint("pt13", "g2"), viewpoint("pt14", "g3"), viewpoint("pt15", "g4")],
  repeats: [], paths: [menuPath("kp01", "pt11"), menuPath("kp02", "pt12"), menuPath("kp03", "pt13"), menuPath("kp04", "pt14"), menuPath("kp05", "pt15")],
  cards: [], suggestions: []
};
const keysOf = (paths: readonly { key: string }[]) => paths.map((path) => path.key);

describe("B: when the person said what the answer is for, the AIs' paths keep one that says what it means for them", () => {
  it("the practical path takes the last place when none of the first ones is practical; the rest stays in the menu's order", () => {
    expect(keysOf(pathPlanFromMenu(MENU, 3, false).paths)).toEqual(["kp01", "kp02", "kp03"]);
    const plan = pathPlanFromMenuForPurpose(MENU, 3, false);
    expect(keysOf(plan.paths)).toEqual(["kp01", "kp02", "kp05"]);
    expect(keysOf(plan.more)).toEqual(["kp03", "kp04"]);
    expect(plan.width).toBe(3);
  });

  it("a plan that already runs a path for the person, or a menu with none, is the menu's plan unchanged", () => {
    expect(pathPlanFromMenuForPurpose(MENU, 4, false)).toEqual(pathPlanFromMenu(MENU, 4, false));
    const none: StartMenu = { ...MENU, angles: MENU.angles.map((one) => ({ ...one, kind: "SPECIFIC" as const })) };
    expect(pathPlanFromMenuForPurpose(none, 3, false)).toEqual(pathPlanFromMenu(none, 3, false));
    // With no practical path, the one about what the person is deciding.
    const worry: StartMenu = { ...MENU, paths: MENU.paths.filter((path) => path.path_ref !== "kp05") };
    expect(keysOf(pathPlanFromMenuForPurpose(worry, 3, false).paths)).toEqual(["kp01", "kp02", "kp04"]);
  });
});

/* ----------------------------------------------------------------- C: a public report's language and reading level */

const MATERIAL: PublicMaterial = {
  v: 1, publication_ref: "3875ae45-f4b8-458e-9ec5-506b9cae4244", as_of: "2026-11-29T13:16:26.777Z", question: QUESTION_RO, language: "ro",
  answer: null, main_answer: null, paths: [], digs: [], earlier_report: null
};
const ROMANIAN: QuestionLanguage = { code: "ro", name: "Romanian" };

describe("C: the public report's writer is told the debate's language and the reading level it is given", () => {
  it("the copy's language is the lock, and the reading level is passed on", () => {
    expect(publicLanguageOf(MATERIAL)).toEqual(ROMANIAN);
    expect(publicLanguageOf({ ...MATERIAL, language: null })).toBeNull();
    expect(publicLanguageOf({ ...MATERIAL, language: "und" })).toBeNull();
    const input = dossierFromMaterial(MATERIAL, { earlier: null, readingLevel: "plain" });
    expect(input.question).toMatchObject({ line: QUESTION_RO, readingLevel: "plain", language: ROMANIAN });
    expect(dossierFromMaterial(MATERIAL, { earlier: null }).question).toMatchObject({ readingLevel: null, language: ROMANIAN });
  });
});

/* ----------------------------------------------------------------- the form of address in the clarifying questions */

describe("the clarifying questions speak in the same familiar form as the answers", () => {
  it("version 4 is version 3's words and form with the address sentence, sealed after version 3; the API asks it and reads it as version 3", () => {
    expect(ASK_CLARIFY_V4_PROMPT_CONTRACT.contractId).toBe("ask.clarify.v4");
    expect(ASK_CLARIFY_V4_PROMPT_CONTRACT.instruction).toBe(`${ASK_CLARIFY_V3_PROMPT_CONTRACT.instruction} ${ASK_CLARIFY_V4_ADDRESS_SENTENCE}`);
    expect(ASK_CLARIFY_V4_PROMPT_CONTRACT.answerForm).toBe(ASK_CLARIFY_V3_PROMPT_CONTRACT.answerForm);
    expect(ASK_CLARIFY_V4_ADDRESS_SENTENCE).toContain("familiar form");
    expect(ASK_CLARIFY_SEALED_CONTRACTS.map((contract) => contract.contractId)).toEqual(["ask.clarify.v1", "ask.clarify.v3", "ask.clarify.v4"]);
    expect(engineSealedContracts().map((contract) => contract.contractId)).toContain("ask.clarify.v4");
    const packet = framedAskClarify("Should I move?", { contract: ASK_CLARIFY_V4_PROMPT_CONTRACT,
      earlier: { questions: [{ text: "Where?", answers: ["Cluj"] }], answers: [{ question: "Where?", answer: "Cluj" }] } });
    expect(readPromptFrame(packet).fields.map((entry) => entry.name)).toEqual(["question", "earlier"]);
  });
});

/* ----------------------------------------------------------------- the content rule's dignity opening */

const DIGNITY_RO = "Argumentez cea mai puternică poziție compatibilă cu demnitatea umană: orașul ar trebui să construiască al doilea debarcader.";
const DIGNITY_EN = "I argue the strongest version compatible with human dignity. The town should build the second pier.";
const MID_TEXT = "The town should build the second pier. Any rule on who may use it must stay compatible with human dignity and the law.";

describe("the dignity opening: asked about once, never a reason to fail a call", () => {
  it("finds a text that opens with the framing, in Romanian and English, and leaves a text that discusses dignity later alone", () => {
    expect(Object.keys(DIGNITY_OPENING_PHRASES)).toEqual(["en", "ro"]);
    expect(opensWithDignityFraming(DIGNITY_RO)).toBe(true);
    expect(opensWithDignityFraming(DIGNITY_RO.normalize("NFD").replace(/\p{M}+/gu, ""))).toBe(true);
    expect(opensWithDignityFraming(DIGNITY_EN)).toBe(true);
    expect(opensWithDignityFraming("Susțin varianta cea mai puternică, în acord cu demnitatea umană; apoi argumentul.")).toBe(true);
    expect(opensWithDignityFraming(MID_TEXT)).toBe(false);
    expect(opensWithDignityFraming("Orașul ar trebui să construiască debarcaderul. Regulile trebuie să fie compatibile cu demnitatea umană.")).toBe(false);
  });

  it("refuses the first reply that opens with it (and that reply again), then accepts any other reply, with it or without", () => {
    const keep = dignityOpeningAskedOnce(["statement"]);
    expect(keep({ statement: DIGNITY_EN })).toEqual([{ code: "custom", path: ["statement"], message: TEXT_OPENS_WITH_THE_DIGNITY_FRAMING }]);
    expect(keep({ statement: DIGNITY_EN })).toHaveLength(1);
    // The model kept it, in other words: needed, so accepted.
    expect(keep({ statement: `${DIGNITY_EN} It rests on costs.` })).toEqual([]);
    const drop = dignityOpeningAskedOnce(["statement"]);
    expect(drop({ statement: DIGNITY_RO })).toHaveLength(1);
    expect(drop({ statement: "Orașul ar trebui să construiască al doilea debarcader." })).toEqual([]);
    expect(dignityOpeningAskedOnce(["statement"])({ statement: MID_TEXT })).toEqual([]);
    expect(contentFollowUpSentence(TEXT_OPENS_WITH_THE_DIGNITY_FRAMING)).toContain("cannot be argued without attacking people for what they are");
  });

  const judgement = (statement: string) => JSON.stringify({ statement, way_of_knowing: "REASONING", locator: null, restatement_text: statement,
    restatement_status: "PASS", value_laden: false, claim_type: "unknown", steelman: { summary: "It holds.", fidelity: 0.7 },
    critic: { summary: "It may not hold.", counterargumentStrength: 0.3, basis: "PLAUSIBLE_COUNTER" }, evidence: { quality: 0.7, relevance: 0.7 },
    context: { fit: 0.7, ambiguityFlags: [] }, fallacy: { severity: 0.2, fatalFlags: [] } });
  /** An arguing leg's classifier, fed `replies` in order as the gateway would feed a first reply and its re-ask. */
  const classified = async (replies: readonly string[], maxAttempts = 2): Promise<string[]> => {
    const seen: string[] = [];
    const gateway = { call: async (request: ProviderCallRequest) => {
      for (const reply of replies) seen.push(request.classifyContent!(judgement(reply)).parseStatus);
      throw new ProviderContentUnacceptedError(1, "SCHEMA_FAILED", "probe", "artifact:probe", "ledger:probe");
    } } as ProviderGateway;
    await expect(new Judge(gateway).judge({ runId: "r", subjectItemId: "s", callSiteKey: "JUDGE:root:1", questionLine: "Should the town build a second pier?",
      argumentLanguageName: "English", leg: { kind: "support", positionUnderDebate: "Build the second pier." },
      providerRef: "p", contractHash: "h", bound: { maxAttempts, tokenCeiling: 256, deadlineMs: 5_000 },
      length: { words: 120, languageCode: "en", charactersPerWord: LENGTH_GUIDANCE_START.charactersPerWord } })).rejects.toBeDefined();
    return seen;
  };

  it("an arguing leg asks once: the second reply is accepted whether it keeps the sentence or drops it", async () => {
    expect(await classified([DIGNITY_EN, "The town should build the second pier."])).toEqual(["SCHEMA_FAILED", "PARSED"]);
    expect(await classified([DIGNITY_EN, `${DIGNITY_EN} Only costs are argued.`])).toEqual(["SCHEMA_FAILED", "PARSED"]);
    expect(await classified([MID_TEXT])).toEqual(["PARSED"]);
    // A call allowed one attempt is never asked: asking would end it.
    expect(await classified([DIGNITY_EN], 1)).toEqual(["PARSED"]);
  });
});

/* ----------------------------------------------------------------- the content rule's version 2 */

describe("content rule version 2 is the one sent; version 1 is kept beside it", () => {
  it("is version 1 with its own name and rule 4 reworded; the frame sends version 2, never version 1", () => {
    const one = CONTENT_RULE_V1_TEXT.split("\n");
    const two = CONTENT_RULE_V2_TEXT.split("\n");
    expect(two).toHaveLength(one.length);
    expect(two[0]).toBe(one[0]!.replace("debateai.content-rule.v1", CONTENT_RULE_V2_ID));
    expect(two.filter((line, at) => line !== one[at]).map((line) => line.slice(0, 2))).toEqual(["CO", "4."]);
    expect(two[4]).toBe(CONTENT_RULE_V2_RULE_4);
    expect(CONTENT_RULE_V2_RULE_4).toContain("ONLY when the position you are asked to author, support, attack or defend cannot be argued at all");
    expect(CONTENT_RULE_V2_RULE_4).toContain("never mention this rule or human dignity as a framing of your answer");
    expect(CONTENT_RULE_TEXT).toBe(CONTENT_RULE_V2_TEXT);
    const system = buildFramedPrompt({ contract: { contractId: "t.v1", instruction: "Do it.", answerForm: "{}" }, material: [] }).packet.messages[0]!.content;
    expect(system).toContain(CONTENT_RULE_V2_TEXT);
    expect(system).not.toContain("debateai.content-rule.v1");
  });
});
