import { createHash } from "node:crypto";
import {
  ANSWER_JUDGE_SEALED_CONTRACTS, ANSWER_LEG_SEALED_CONTRACTS, ASK_CLARIFY_SEALED_CONTRACTS, DIG_BRIEF_SEALED_CONTRACTS, DIG_BRIEF_V2_SEALED_CONTRACTS, PUBLIC_CONTRIBUTION_SEALED_CONTRACTS, PUBLIC_DIG_CHECK_SEALED_CONTRACTS, PUBLIC_REPORT_CHECK_SEALED_CONTRACTS, COMPARING_JUDGE_PROMPT_CONTRACT, COMPARING_JUDGE_SOURCES_PROMPT_CONTRACT, POINT_INVESTIGATION_PROMPT_CONTRACT, WEB_STEP_PROMPT_CONTRACTS,
  WEB_DIG_METHOD_SEALED_CONTRACTS, WEB_DIG_SEALED_CONTRACTS, WEB_EXAMPLE_READER_SEALED_CONTRACTS, WEB_ON_SUBJECT_SEALED_CONTRACTS, WEB_QUOTE_TRANSLATED_SEALED_CONTRACTS, WEB_PREPICK_SEALED_CONTRACTS, WEB_R22_SEALED_CONTRACTS, WEB_WORDING_V2_SEALED_CONTRACTS, judgeAssignedRootV2PromptContract,
  judgeSourcesSealedContracts, PANEL_PATH_SEALED_CONTRACTS, PATH_ROOT_V2_SEALED_CONTRACTS, RESULT_LEG_SEALED_CONTRACTS, WEB_RESULT_SEALED_CONTRACTS
} from "@debateai/judgement";
import {
  MAP_ENGINE_CONTRACT_NAMES, PATH_GAP_END_GAME_SEALED_CONTRACTS, PATH_GAP_SEALED_CONTRACTS, START_LIST_RESULT_SEALED_CONTRACTS, START_STEP_SEALED_CONTRACTS, mapEnginePromptContracts
} from "@debateai/map";
import { promptContractFingerprintText, type PromptContract } from "@debateai/providers";
import { SYNTHESIZER_LENGTH_READER_SOURCES_PROMPT_CONTRACT, SYNTHESIZER_LENGTH_SOURCES_PROMPT_CONTRACT } from "@debateai/serve";
import {
  DIG_RESULT_REPORT_SEALED_CONTRACTS, END_GAME_SEALED_CONTRACTS, END_GAME_WRITING_SEALED_CONTRACTS, INVESTIGATION_REPORT_SEALED_CONTRACTS, LEFTOVER_SEALED_CONTRACTS, PATH_FINAL_V6_SEALED_CONTRACTS, PATH_FINAL_V7_SEALED_CONTRACTS, PATH_OUTCOME_RESULT_SEALED_CONTRACTS,
  PATH_OUTCOME_END_GAME_SEALED_CONTRACTS, PATH_OUTCOME_SEALED_CONTRACTS, PATH_OUTCOME_V2_SEALED_CONTRACTS, PATH_REWRITE_END_GAME_SEALED_CONTRACTS, PATH_REWRITE_END_GAME_V2_SEALED_CONTRACTS,
  PATH_REWRITE_SEALED_CONTRACTS, PATH_REWRITE_V2_SEALED_CONTRACTS, PATH_REWRITE_V5_SEALED_CONTRACTS,
  PATH_REWRITE_V3_SEALED_CONTRACTS, PATH_REWRITE_V4_SEALED_CONTRACTS, REPORT_DEEPER_SEALED_CONTRACTS, REPORT_GOAL_SEALED_CONTRACTS, REPORT_PLAIN_SEALED_CONTRACTS, REPORT_WRITER_V4_SEALED_CONTRACTS,
  REPORT_GRAPHIC_SEALED_CONTRACTS, REPORT_OVERALL_SEALED_CONTRACTS, REPORT_STORY_V4_SEALED_CONTRACTS
} from "@debateai/story";
import { EVALUATOR_SOURCES_SEALED_CONTRACTS } from "./answer-checker-sources.js";

/**
 * Engine redesign (spec 2026-10-15 §9; INTERFACE §2.2): the one seal over engine 2's sealed prompt contracts. The runner
 * is the one place that can import map, judgement, serve and its own evaluator contracts, so the list lives here. Engine
 * 1's fingerprints (judge, composer, conformance, map) never gain an engine-2 contract; engine-2 contracts are sealed
 * ONLY by this text's hash, the register's engineContractHash row.
 */
export const ENGINE_CONTRACT_FINGERPRINT_HEADER = "debateai.engine-contracts.v1" as const;

/**
 * Every engine-2 sealed contract, append-only in phase order, never reordered (INTERFACE §2.2, §2.5). R1d: none, so the
 * fingerprint text is the header alone (deviation 2: the story v4 contracts are test-pinned, not sealed). R2a appends
 * verdict.investigate.v1 and R2b verdict.judge.v1 (R2 plan deviation 1); R3 the map v2 contracts and the assigned-root
 * v2 pair; R4 the writer's and checker's engine pair; W1-5 (web search, 2026-10-30) the web wording; W1-5b its second
 * wording as new ids (the v1s it supersedes stay sealed, unused); W3-5 (dig-model revision) the path rewrite's writer and
 * checker; W4-2 the dig's planner (one search per pick); W4-7 the answer checker's two sources variants; W5-1 the
 * final report's five; R22's report lane decision 4's overall writer and checker; grouped panel scoring's three. A phase that
 * appends moves ENGINE_SEALED_IDS and ENGINE_CONTRACT_HASH_SEALED in tests/unit/engine-contract-hash.test.ts.
 */
export function engineSealedContracts(): readonly PromptContract[] {
  // Append-only, in phase order: R2a seals the investigation (spec §4.2b), R2b the comparing judges (spec §4.8); R3 and
  // R4 append theirs after them.
  return Object.freeze([
    POINT_INVESTIGATION_PROMPT_CONTRACT,
    COMPARING_JUDGE_PROMPT_CONTRACT,
    // R3 (engine redesign spec §9, INTERFACE §2.2): the map's eight engine-2 contracts in MAP_ENGINE_CONTRACT_NAMES order,
    // then the fixed-words position writer, unknown then resolved.
    ...MAP_ENGINE_CONTRACT_NAMES.map((name) => mapEnginePromptContracts()[name]),
    judgeAssignedRootV2PromptContract("unknown"),
    judgeAssignedRootV2PromptContract("resolved"),
    // Web search (plan 2026-10-30 task W1-5; design §7.1 items 1-7, approved 2026-10-30): the web step's four (planner,
    // reader 1, the top-3 pick, readers 2 and 3); the arguing legs' and the review's sources variants (items 5, 6); the
    // comparing judges' (item 7); the answer writer's two (item 7). None is in the judge or composer seal.
    ...WEB_STEP_PROMPT_CONTRACTS,
    ...judgeSourcesSealedContracts(),
    COMPARING_JUDGE_SOURCES_PROMPT_CONTRACT,
    SYNTHESIZER_LENGTH_SOURCES_PROMPT_CONTRACT,
    SYNTHESIZER_LENGTH_READER_SOURCES_PROMPT_CONTRACT,
    // W1-5b (owner approvals of 2026-10-30): the planner v2 (the local pair), the pick v2 and readers 2 and 3 v2 (3 or 5
    // pages, from code), and the dig-suggestion call (W0-1 drafts §2.1). web.plan.v1, web.pick.v1 and web.read-top.v1
    // above are never removed or edited: sealed, unused.
    ...WEB_WORDING_V2_SEALED_CONTRACTS,
    // W3-5 (dig-model revision 2026-10-30; drafts 5.1 and 5.2, approved as written): the path rewrite's writer, then its
    // checker (packages/story/src/path-rewrite.ts).
    ...PATH_REWRITE_SEALED_CONTRACTS,
    // W4-2 (plan 2026-10-30; owner Q9, the 31 Oct correction): the dig's planner, one search per pick (a draft wording,
    // OWNER WORDING before switch-on; a reworded one is a new id appended after it).
    ...WEB_DIG_SEALED_CONTRACTS,
    // W4-7 (plan 2026-10-30; design §7.1 item 7): the answer checker's length and length-reader variants that read the
    // cited extracts the writer read, the instruction and form unchanged (answer-checker-sources.ts). Neither is in the
    // conformance or composer seal.
    ...EVALUATOR_SOURCES_SEALED_CONTRACTS,
    // W5-1 (the final report over an investigation; W0-1 §2.6 and draft 5.6 approved, R4's two instructions shown at the
    // first checkpoint (F11), the story's two OWNER WORDING drafts): the answer, the later version's answer, the answer
    // check, the story and the story check (packages/story/src/investigation-report.ts).
    ...INVESTIGATION_REPORT_SEALED_CONTRACTS,
    // R22 decision 9 and W4-3 (both DRAFT wordings, OWNER WORDING before switch-on): a dig's planner per chosen path
    // (web.plan-dig.v1 above stays sealed, withdrawn and called by nothing), and the suggestions on a dig's own paths.
    ...WEB_DIG_METHOD_SEALED_CONTRACTS,
    // R22 report lane (plan 2026-10-31 decision 4, "Overall view, every point"; R4's wording rejected): the writer, the later
    // version's writer and the checker, v2. report.answer.v1 and friends above stay sealed, unused.
    ...REPORT_OVERALL_SEALED_CONTRACTS,
    // R22 retention lane (plan 2026-10-31 decisions 8, 10, 11): reader 1 v2 (its page note), the panel's sources variant
    // (the graders' line), then the rewrite's writer and checker v2 ("search words" out). The ones they replace stay
    // sealed, unused. None is in the judge, composer or conformance seal.
    ...WEB_R22_SEALED_CONTRACTS,
    ...PATH_REWRITE_V2_SEALED_CONTRACTS,
    // R22 clarify lane (plan 2026-10-31 decision 29, the instruction approved word for word; the answer form a draft): dynamic step 2's small
    // call, which the API makes before a debate exists. It is sealed with the engine's so no release changes it unseen. The list holds
    // version 3 (Design Document v2 16b: version 2's words and the sentence that says the question back), then version 4 (version 3's
    // words and the form of address), the one asked.
    ...ASK_CLARIFY_SEALED_CONTRACTS,
    // R22 report 2 (plan 2026-10-31 decision 26): the writer who may ask once for deeper paths, the later version's, and the
    // checker of "every path in the material". The v2 three stay sealed, unused.
    ...REPORT_DEEPER_SEALED_CONTRACTS,
    // The owner put back the v3 writer's lost first sentence: v4, its later version. The v3 two stay sealed, unused.
    ...REPORT_WRITER_V4_SEALED_CONTRACTS,
    // V4 start step, Tasks 50b and 50c (the owner approved both goal sentences as written, 17 Nov): the writer, the later version's
    // writer and the check that say how a stated goal fares across the paths. The v4 two and the v3 check stay sealed, and are asked
    // when the person stated no goal.
    ...REPORT_GOAL_SEALED_CONTRACTS,
    // R22 public lane (plan 2026-10-31 decision 13; wording approved by the owner, 1 Nov): the AI check on a contribution to a public debate.
    ...PUBLIC_CONTRIBUTION_SEALED_CONTRACTS,
    // R22 decision 35 (draft wording, the owner's): the AI check on a report of a public debate.
    ...PUBLIC_REPORT_CHECK_SEALED_CONTRACTS,
    // Pages on the question's own subject (draft wordings, the owner's before switch-on): a dig's planner whose searches name what
    // the question is about (web.plan-dig.v4), and reader 1 grading a page off that subject 0 (web.read-all.v3). The v3 planner and
    // the v2 reader stay sealed, unused.
    ...WEB_ON_SUBJECT_SEALED_CONTRACTS,
    // Quoting a source in the debate's language (draft wordings, the owner's before switch-on): every arguing sources variant v2
    // (an extract in another language is quoted in a faithful translation), the review's v2 and the graders' v2 (a faithful
    // translation counts as the extract saying it). The v1s stay sealed, unused.
    ...WEB_QUOTE_TRANSLATED_SEALED_CONTRACTS,
    // Fewer pages read whole (a draft wording): in a Quick look dig, reader 1 first chooses from titles and openings the pages of a
    // path worth reading whole, when the path found more than the cap.
    ...WEB_PREPICK_SEALED_CONTRACTS,
    // V4's path steps, as the runner asks them: the start step's five (the lists, the merge, the late merge, the combine and the fit),
    // the gap round after Start, the path root writer v2 (the person's words said as theirs, assumptions about the world, no role for
    // the reader), each path's answer so far and its check, and the first debate's story v6 and its check (its storyteller since replaced by version 7, last in this list). The v1 path root writer
    // and story v5 stay drafts, in no seal, asked by nothing.
    ...START_STEP_SEALED_CONTRACTS,
    ...PATH_GAP_SEALED_CONTRACTS,
    ...PATH_ROOT_V2_SEALED_CONTRACTS,
    ...PATH_OUTCOME_SEALED_CONTRACTS,
    ...PATH_FINAL_V6_SEALED_CONTRACTS,
    // The writers that speak about the question, never about how the answer was made, and end with what it means for its purpose: the
    // report's answer v6 (with and without the follow-up debates, first and later versions), its check v5 and its story v2 pair; then
    // the dig rewrite's writer and checker v3. The versions they replace stay sealed, unused.
    ...REPORT_PLAIN_SEALED_CONTRACTS,
    ...PATH_REWRITE_V3_SEALED_CONTRACTS,
    // Grouped panel scoring (the owner switched it on after the comparison on two path debates): one call per grading model per
    // path and round, plain, lengthed and with the cited passages (packages/judgement panel-path-prompts.ts). Not in the judge seal.
    ...PANEL_PATH_SEALED_CONTRACTS,
    // The dig brief: the small call the API makes before a dig starts, which writes what the dig will try to settle. Sealed with the
    // engine's, as the clarifying call is, so no release changes it unseen.
    ...DIG_BRIEF_SEALED_CONTRACTS,
    // What a dig gives back: a dig's own rewrite v4 and its check (what it settled, the narrower point it left open), the main-answer
    // update's own four writers (what moved in the answer, and the result of a dig that added a path) and its own check, and the report's
    // story v3 and its check ("what would change it" from what is open now). The versions they replace stay sealed; a climb still asks the rewrite's v3.
    ...PATH_REWRITE_V4_SEALED_CONTRACTS,
    ...DIG_RESULT_REPORT_SEALED_CONTRACTS,
    // The dig brief v2: version 1's words and one more line of its reply, the note for the debaters of a dig of one path for each candidate
    // (argue how likely their path's candidate is, and what would follow from it), written in the debate's language. Version 1 stays sealed, unused.
    ...DIG_BRIEF_V2_SEALED_CONTRACTS,
    // The writers whose form says the rules code holds their reply to (which refs stand where, no ref in a text a reader meets, a
    // source in another language translated): a path's answer so far v2, a dig's own rewrite v5 and the climb's writer v1, each with
    // the instruction of the version it replaces, word for word. Those versions stay sealed, unused.
    ...PATH_OUTCOME_V2_SEALED_CONTRACTS,
    ...PATH_REWRITE_V5_SEALED_CONTRACTS,
    // The one check on a dig of a public debate, which names the texts that cannot be public and proposes a version of them. It
    // replaces, for a dig, public.contribution-check.v1 and the publication check on the dig's own texts; that version stays sealed, unused.
    ...PUBLIC_DIG_CHECK_SEALED_CONTRACTS,
    // The first debate's story v7: version 6's words and the sentence that no text of the short version opens with a label for its own
    // part (the page shows each part under its own heading). Its check stays version 6's; the v6 storyteller stays sealed, unused.
    ...PATH_FINAL_V7_SEALED_CONTRACTS,
    // The report PDF's graphics (design 2026-12-17; a draft wording, the owner's): one call that picks and fills them from the finished answer.
    ...REPORT_GRAPHIC_SEALED_CONTRACTS,
    // The report's story v4: version 3's words, with a short answer that gives the conclusion alone (the report shows it right above the
    // answer, which has the reasons). Its check stays version 3's; the v3 writer stays sealed, unused.
    ...REPORT_STORY_V4_SEALED_CONTRACTS,
    // Intent first, part 2 (each path settles one thing; drafted 2026-12-21 in the approved design): in a debate whose person asked to
    // be given a thing, the start list writers that suggest what must be settled, the path opening and its round-1 attack and support
    // (20), the dig planner for a path and the two page readers, then a path's answer so far that says what it settles and its check.
    // Every other debate asks the versions above, unchanged.
    ...START_LIST_RESULT_SEALED_CONTRACTS,
    ...RESULT_LEG_SEALED_CONTRACTS,
    ...WEB_RESULT_SEALED_CONTRACTS,
    ...PATH_OUTCOME_RESULT_SEALED_CONTRACTS,
    // The end game, stage 1 (design 2026-12-22 §7, approved word for word): the answer's writer (also after a dig), its check, its attack
    // and its repair (also after a dig); then the first debate's story, the report's four answers and its check, each the words of the
    // contract asked today with one paragraph at the end; those contracts stay sealed and are still asked when a debate has no end game.
    ...END_GAME_SEALED_CONTRACTS,
    // The end game, stage 2 (49): every round on the answer itself (24) and its judges told what the person asked for (6); the gap round
    // told the same; a path's answer so far in items and its check, and the rewrite of a path in items and its check, after a dig and above
    // one; the two page readers that copy complete examples; the four that write and repair the answer and say what each open point
    // would change; the two that argue what a debate leaves open; and the rewrite of a path in items again, in the words in which an item may go
    // (4). The versions they replace stay sealed.
    ...ANSWER_LEG_SEALED_CONTRACTS,
    ...ANSWER_JUDGE_SEALED_CONTRACTS,
    ...PATH_GAP_END_GAME_SEALED_CONTRACTS,
    ...PATH_OUTCOME_END_GAME_SEALED_CONTRACTS,
    ...PATH_REWRITE_END_GAME_SEALED_CONTRACTS,
    ...WEB_EXAMPLE_READER_SEALED_CONTRACTS,
    ...END_GAME_WRITING_SEALED_CONTRACTS,
    ...LEFTOVER_SEALED_CONTRACTS,
    ...PATH_REWRITE_END_GAME_V2_SEALED_CONTRACTS
  ]);
}

/** The ids of engineSealedContracts(), in order (pinned by tests/unit/engine-contract-hash.test.ts). */
export const ENGINE_SEALED_CONTRACT_IDS: readonly string[] = Object.freeze(engineSealedContracts().map((contract) => contract.contractId));

/** The header, then each contract's own fingerprint text (frame version included), joined as the map's text is joined. */
export function engineContractFingerprintText(contracts: readonly PromptContract[] = engineSealedContracts()): string {
  return [ENGINE_CONTRACT_FINGERPRINT_HEADER, ...contracts.map((contract) => promptContractFingerprintText(contract))].join("\n---\n");
}

/** The seal: what the register's engineContractHash row must equal, and what every engine-2 call carries as `contractHash`. */
export function engineContractHash(contracts: readonly PromptContract[] = engineSealedContracts()): string {
  return createHash("sha256").update(engineContractFingerprintText(contracts)).digest("hex");
}
