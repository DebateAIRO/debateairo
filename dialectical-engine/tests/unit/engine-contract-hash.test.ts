// Engine redesign R1d, Task 4 (INTERFACE §2.1, §2.2, §2.4, §2.5): the engineContractHash seal. The register side reads and
// parses the row; the code side folds engine 2's sealed contracts into one fingerprint text and its sha256. R1d seals no
// contract (deviation 2), so the hash is the sha256 of the header alone. A phase that appends a contract (R2a: verdict.investigate.v1;
// R2b: verdict.judge.v1; R3: the map's eight engine-2 contracts, then judge.assigned-root.unknown.v2 and .resolved.v2;
// W1-5: the web wording's 20; W1-5b: web.plan.v2, web.pick.v2, web.read-top.v2, web.suggest.v1; W3-5: path-rewrite.writer.v1,
// path-rewrite.checker.v1; W4-2: web.plan-dig.v1; W4-7: serve.evaluator.length.sources.v1, serve.evaluator.length.reader.sources.v1)
// moves ENGINE_SEALED_IDS and ENGINE_CONTRACT_HASH_SEALED and says why in its commit (INTERFACE §2.5); R1D_ENGINE_CONTRACT_HASH
// stays the empty list's seal.
import { createHash } from "node:crypto";
import type { Pool } from "pg";
import { describe, expect, it } from "vitest";
import { promptContractFingerprintText, type PromptContract } from "@debateai/providers";
import { COMPARING_JUDGE_PROMPT_CONTRACT, POINT_INVESTIGATION_PROMPT_CONTRACT, judgeAssignedRootV2PromptContract } from "@debateai/judgement";
import { MAP_ENGINE_CONTRACT_NAMES, mapEnginePromptContracts } from "@debateai/map";
import { ENGINE_CONTRACT_HASH_ROW_KEY, loadBootstrapRegister, parseEngineContractHash, readEngineContractHash } from "@debateai/register";
import {
  ENGINE_CONTRACT_FINGERPRINT_HEADER, ENGINE_SEALED_CONTRACT_IDS, engineContractFingerprintText, engineContractHash, engineSealedContracts
} from "../../apps/runner/src/engine-contracts.js";
import { buildDevelopmentRunnerRegisterRows, DEVELOPMENT_RUNNER_SOURCE_REF } from "../../apps/runner/src/dev-deployment-register.js";
import { buildPreviewSourceRows } from "../../deploy/preview-auth-dev/v1/publish-register.js";
import { buildPreviewSourceRowsV2, PREVIEW_SOURCE_ROW_KEYS_V2 } from "../../deploy/preview-auth-dev/v1/publish-register-v2.js";

/**
 * The sealed ids in phase order (INTERFACE §2.2, §2.5): R2a seals the investigation; R2b (B1) appends verdict.judge.v1;
 * R3 (Task 13) appends the map's eight engine-2 contracts, then judge.assigned-root.unknown.v2 and .resolved.v2.
 */
// R3 (engine redesign spec §9): the map's eight engine-2 contracts, then the fixed-words position writer's two, after R2's.
const ENGINE_SEALED_IDS: readonly string[] = ["verdict.investigate.v1", "verdict.judge.v1", "map.angles.v2", "map.list.angle.v2",
  "map.list.open.v2", "map.list.snowball.v2", "map.merge.v2", "map.gap.v2", "map.choose.v2", "map.check.v1",
  "judge.assigned-root.unknown.v2", "judge.assigned-root.resolved.v2",
  // W1-5 (web search, plan 2026-10-30; design §7.1 items 1-7, approved 2026-10-30): the web step's four, the arguing legs'
  // and the review's sources variants, the comparing judges' and the answer writer's (tests/unit/web-prompts.test.ts).
  "web.plan.v1", "web.read-all.v1", "web.pick.v1", "web.read-top.v1",
  "judge.assigned-root.unknown.sources.v1", "judge.assigned-root.resolved.sources.v1",
  "judge.support.unknown.length.sources.v1", "judge.support.resolved.length.sources.v1",
  "judge.attack.unknown.length.sources.v1", "judge.attack.resolved.length.sources.v1",
  "judge.support.consideration.unknown.length.sources.v1", "judge.support.consideration.resolved.length.sources.v1",
  "judge.attack.consideration.unknown.length.sources.v1", "judge.attack.consideration.resolved.length.sources.v1",
  "judge.cross-root.unknown.length.sources.v1", "judge.cross-root.resolved.length.sources.v1",
  "judge.review.length.sources.v1", "verdict.judge.sources.v1",
  "serve.synthesizer.length.sources.v1", "serve.synthesizer.length.reader.sources.v1",
  // W1-5b (owner approvals of 2026-10-30): the second web wording as new ids; web.plan.v1, web.pick.v1 and
  // web.read-top.v1 stay sealed above, unused (tests/unit/web-prompts.test.ts).
  "web.plan.v2", "web.pick.v2", "web.read-top.v2", "web.suggest.v1",
  // W3-5 (dig-model revision 2026-10-30; drafts 5.1 and 5.2, approved as written): the path rewrite's writer and checker.
  "path-rewrite.writer.v1", "path-rewrite.checker.v1",
  // W4-2 (plan 2026-10-30; owner Q9): the dig's planner, one search per pick (a draft wording, approve before switch-on).
  "web.plan-dig.v1",
  // W4-7 (plan 2026-10-30; design §7.1 item 7): the answer checker's two sources variants, the instruction unchanged.
  "serve.evaluator.length.sources.v1", "serve.evaluator.length.reader.sources.v1",
  // W5-1 (the final report over an investigation): the answer, the later version's answer, the answer check (R4's wording
  // with W0-1 §2.6 and draft 5.6, approved), the story and the story check (OWNER WORDING drafts).
  "report.answer.v1", "report.answer.later.v1", "report.answer-check.v1", "report.story.v1", "report.story-check.v1",
  // R22 decision 9 and W4-3 (DRAFT wordings): a dig's planner per chosen path (web.plan-dig.v1 above stays sealed, withdrawn), and
  // the suggestions on a dig's own paths.
  "web.plan-dig.v2", "web.suggest-dig.v1",
  // The owner's "always a pair" (31 Oct): v2 stays sealed, unused.
  "web.plan-dig.v3",
  // R22 report lane (plan 2026-10-31 decision 4, approved): the overall writer, the later version's and the checker.
  "report.answer.v2", "report.answer.later.v2", "report.answer-check.v2",
  // R22 retention lane (decisions 8, 10, 11): reader 1's page note, the graders' cited passage, the rewrite without "search words".
  "web.read-all.v2", "judge.panel.length.sources.v1", "path-rewrite.writer.v2", "path-rewrite.checker.v2",
  // R22 clarify lane (decision 29; the instruction approved word for word, the answer form a draft): dynamic step 2's small call.
  "ask.clarify.v1",
  // Design Document v2 (16b), sealed 17 Nov (the owner approved versions 2 and 3 as written): version 3 of the same call, which holds
  // version 2's words and the sentence that says the question back. It sits beside version 1 in ASK_CLARIFY_SEALED_CONTRACTS, the list
  // the API's version gate reads. Version 2 was never sealed by itself.
  "ask.clarify.v3",
  // The clarifying call's version 4 (the form of address), on its own sealed list after version 3.
  "ask.clarify.v4",
  // Intent first (plan 2026-12-21, Task 2): version 5 (the outcome question), last on the same list.
  "ask.clarify.v5",
  // R22 report 2 (decision 26): the writer who may ask once, the later version's, the checker of "every path in the material".
  "report.answer.v3", "report.answer.later.v3", "report.answer-check.v3",
  // The owner put back the v3 writer's lost first sentence.
  "report.answer.v4", "report.answer.later.v4",
  // V4 start step, Tasks 50b and 50c, sealed 17 Nov (the owner approved both goal sentences as written): the writer, the later version's
  // writer and the check that say how a stated goal fares across the paths. A group of their own, right after the v4 writers.
  "report.answer.v5", "report.answer.later.v5", "report.answer-check.v4",
  // R22 public lane (decision 13; a draft wording, the owner's before switch-on): the AI check on a contribution to a public debate.
  "public.contribution-check.v1",
  // R22 decision 35: the AI check on a report of a public debate.
  "public.report-check.v1",
  // Pages on the question's own subject (draft wordings): the planner whose searches name the question's subject, and reader 1
  // grading a page off that subject 0. web.plan-dig.v3 and web.read-all.v2 stay sealed above, unused.
  "web.plan-dig.v4", "web.read-all.v3",
  // Quoting a source in the debate's language (draft wordings): every arguing sources variant v2, the review's and the graders'.
  "judge.assigned-root.unknown.sources.v2", "judge.assigned-root.resolved.sources.v2",
  "judge.support.unknown.length.sources.v2", "judge.support.resolved.length.sources.v2",
  "judge.attack.unknown.length.sources.v2", "judge.attack.resolved.length.sources.v2",
  "judge.support.consideration.unknown.length.sources.v2", "judge.support.consideration.resolved.length.sources.v2",
  "judge.attack.consideration.unknown.length.sources.v2", "judge.attack.consideration.resolved.length.sources.v2",
  "judge.cross-root.unknown.length.sources.v2", "judge.cross-root.resolved.length.sources.v2",
  "judge.review.length.sources.v2", "judge.panel.length.sources.v2",
  // Fewer pages read whole (a draft wording): reader 1's choice of a Quick look dig path's pages.
  "web.prepick.v1",
  // V4's path steps, as the runner asks them: the start step's five, the gap round after Start, the path root writer v2, each path's
  // answer so far and its check, the first debate's story v6 and its check.
  "start.list.v1", "start.merge.v1", "start.merge-late.v1", "start.combine.v1", "start.fit.v1", "map.gap-paths.v1",
  "judge.path-root.unknown.v2", "judge.path-root.resolved.v2", "judge.path-root.unknown.sources.v2", "judge.path-root.resolved.sources.v2",
  "path.outcome.v1", "path.outcome-check.v1", "story.paths.v6", "story.paths-check.v6",
  // The writers that speak about the question: the report's answer v6 four, its check v5, its story v2 pair; the dig rewrite's v3 pair.
  "report.answer.v6", "report.answer.follow-ups.v6", "report.answer.later.v6", "report.answer.later.follow-ups.v6", "report.answer-check.v5",
  "report.story.v2", "report.story-check.v2", "path-rewrite.writer.v3", "path-rewrite.checker.v3",
  // Grouped panel scoring (the owner switched it on after the comparison on two path debates): one call per grading model per path
  // and round, plain, lengthed and with the cited passages. Not in the judge seal.
  "judge.panel.path.v1", "judge.panel.path.length.v1", "judge.panel.path.length.sources.v1",
  // The dig brief: the small call before a dig starts that writes what the dig will try to settle. Its own list.
  "dig.brief.v1",
  // What a dig gives back: the dig's own rewrite v4 and its check, the main-answer update's own four writers and its own check, the report's
  // story v3 and its check, last.
  "path-rewrite.writer.v4", "path-rewrite.checker.v4", "answer-update.v1", "answer-update.follow-ups.v1", "answer-update.later.v1",
  "answer-update.later.follow-ups.v1", "answer-update-check.v1", "report.story.v3", "report.story-check.v3",
  // The dig brief v2: version 1's words and the note for the debaters of a dig of one path for each candidate. Version 1 stays sealed, unused.
  "dig.brief.v2",
  // The writers whose form says the rules code holds their reply to: a path's answer so far v2, a dig's own rewrite v5, the climb's writer.
  "path.outcome.v2", "path-rewrite.writer.v5", "path-rewrite.climb-writer.v1",
  // The one check on a dig of a public debate, which names the texts that cannot be public and proposes a version of them; it replaces
  // public.contribution-check.v1 for a dig, which stays sealed, unused.
  "public.dig-check.v1",
  // The first debate's story v7: version 6's words and the sentence that no text of the short version opens with a label for its own
  // part. Its check stays version 6's; the v6 storyteller stays sealed, unused.
  "story.paths.v7",
  // The report PDF's graphics (a draft wording): one call, sent once, that picks and fills them from the finished answer.
  "report.graphic.v1",
  // The report's story v4: version 3's words, with a short answer that gives the conclusion alone. Its check stays version 3's; the v3
  // writer stays sealed, unused.
  "report.story.v4",
  // Intent first, part 2 (each path settles one thing; drafted 2026-12-21 in the approved design), one block, last: the start list
  // writers of a result debate, the path opening (plain and sources, unknown then resolved), the round-1 support and attack (plain,
  // consideration, sources, consideration with sources, each unknown then resolved), the dig planner for a path and the two page
  // readers, then the answer so far that says what the path settles and its check.
  "start.list.result.v1",
  "judge.path-root.result.unknown.v1", "judge.path-root.result.resolved.v1", "judge.path-root.result.unknown.sources.v1",
  "judge.path-root.result.resolved.sources.v1",
  "judge.support.result.unknown.length.v1", "judge.support.result.resolved.length.v1", "judge.support.result.consideration.unknown.length.v1", "judge.support.result.consideration.resolved.length.v1",
  "judge.support.result.unknown.sources.v1", "judge.support.result.resolved.sources.v1", "judge.support.result.consideration.unknown.sources.v1", "judge.support.result.consideration.resolved.sources.v1",
  "judge.attack.result.unknown.length.v1", "judge.attack.result.resolved.length.v1", "judge.attack.result.consideration.unknown.length.v1", "judge.attack.result.consideration.resolved.length.v1",
  "judge.attack.result.unknown.sources.v1", "judge.attack.result.resolved.sources.v1", "judge.attack.result.consideration.unknown.sources.v1", "judge.attack.result.consideration.resolved.sources.v1",
  "web.plan-dig.result.v1", "web.read-all.result.v1", "web.read-top.result.v1",
  "path.outcome.result.v1", "path.outcome-check.result.v1",
  // The end game, stage 1: the answer's writer (also after a dig), its check, its attack, its repair (also after a dig); then the first
  // debate's story, the report's four answers and its check, told the end game is there.
  "end-game.write.v1", "end-game.write.after-dig.v1", "end-game.check.v1", "end-game.attack.v1", "end-game.repair.v1", "end-game.repair.after-dig.v1",
  "story.paths.end-game.v1", "report.answer.end-game.v1", "report.answer.follow-ups.end-game.v1", "report.answer.later.end-game.v1",
  "report.answer.later.follow-ups.end-game.v1", "report.answer-check.end-game.v1",
  // The end game, stage 2: every round on the answer itself (24) and its judges (6), the gap round, a path's answer so far and its check,
  // the rewrite of a path after a dig and above one with their checks, the two page readers that copy examples, and the four that write
  // and repair the answer; then its two for what a debate leaves open (tests/unit/leftover.test.ts).
  "judge.support.answer.unknown.length.v1", "judge.support.answer.resolved.length.v1", "judge.support.answer.consideration.unknown.length.v1", "judge.support.answer.consideration.resolved.length.v1",
  "judge.support.answer.unknown.sources.v1", "judge.support.answer.resolved.sources.v1", "judge.support.answer.consideration.unknown.sources.v1", "judge.support.answer.consideration.resolved.sources.v1",
  "judge.attack.answer.unknown.length.v1", "judge.attack.answer.resolved.length.v1", "judge.attack.answer.consideration.unknown.length.v1", "judge.attack.answer.consideration.resolved.length.v1",
  "judge.attack.answer.unknown.sources.v1", "judge.attack.answer.resolved.sources.v1", "judge.attack.answer.consideration.unknown.sources.v1", "judge.attack.answer.consideration.resolved.sources.v1",
  "judge.reply.answer.unknown.length.v1", "judge.reply.answer.resolved.length.v1", "judge.reply.answer.unknown.sources.v1", "judge.reply.answer.resolved.sources.v1",
  "judge.attack.through.answer.unknown.length.v1", "judge.attack.through.answer.resolved.length.v1", "judge.attack.through.answer.unknown.sources.v1", "judge.attack.through.answer.resolved.sources.v1",
  "judge.review.answer.v1", "judge.review.answer.sources.v1", "judge.panel.answer.v1", "judge.panel.answer.sources.v1", "judge.panel.path.answer.v1", "judge.panel.path.answer.sources.v1",
  "map.gap-paths.end-game.v1",
  "path.outcome.end-game.v1", "path.outcome-check.end-game.v1",
  "path-rewrite.writer.end-game.v1", "path-rewrite.checker.end-game.v1", "path-rewrite.climb-writer.end-game.v1", "path-rewrite.climb-checker.end-game.v1",
  "web.read-all.result.v2", "web.read-top.result.v2",
  "end-game.write.v2", "end-game.write.after-dig.v2", "end-game.repair.v2", "end-game.repair.after-dig.v2",
  "leftover.attack.v1", "leftover.reply.v1",
  "path-rewrite.writer.end-game.v2", "path-rewrite.checker.end-game.v2", "path-rewrite.climb-writer.end-game.v2", "path-rewrite.climb-checker.end-game.v2"];

/**
 * R1d's seal: sha256 of the header text alone, no trailing newline. Printed once with
 * `printf '%s' debateai.engine-contracts.v1 | shasum -a 256` and pasted here; the test also recomputes it.
 */
const R1D_ENGINE_CONTRACT_HASH = "b98a45d5933d82205d5c6514082d4151bfb8f3f45b3677f6319794ae2a885e24";
/**
 * The code's seal now: sha256 of engineContractFingerprintText() over ENGINE_SEALED_IDS, written by command from the code's
 * own output (never typed). A phase that appends sets it aside to zeros for its red run, then writes the code's new seal.
 */
// R3 (2026-10-17): + the map's eight engine-2 contracts and judge.assigned-root.*.v2 (option-1 drafts, approve before switch-on)
// (ba2f15d5d89b2f7b4c3168e2f7908f5d3130aa55fc4929ad0825b15028500a4d, history). W1-5 (2026-10-30): + the web wording's 20
// (a5a988393472a0e5a86d01c2a194e4aacb247c4d4407b6d8ad88fe06a818af5c, history). W1-5b (2026-10-30): + the second web wording's 4
// (64ec9ef0258010b8b63f9a5e270a2c734b7311650c47281eda1fe2fc7b61057a, history). W3-5 (2026-10-31): + the path rewrite's 2
// (e87152961c68939de279dec08e8c50423e758936db4bc8e7d785a61455151123, history). W4-2 (2026-11-01): + the dig's planner
// (85278722824f1cde050e290bbb7ec507af08a8e7ae8087526aee27b45f1b66aa, history). W4-7 (2026-11-01): + the answer checker's two
// sources variants (b34eac03a16c921a6a360a4405e38eea8e1c0dbd521d8de4e53a379198f6e716, history). W5-1 (2026-11-01): + the
// final report's 5 (2c8c3139511ddf6d58aa977e418931b3185ebfe4707282367754e4ffbe6ef41b, history). R22 decision 9 and W4-3
// (2026-10-31): + a dig's planner per chosen path and the suggestions on a dig's own paths
// (5e91084b2392f6aafd4a6cd9e0ff4ed59295cdda3b9b95760c7e392916dd12eb, history). The owner's "always a pair": + web.plan-dig.v3
// (25e7845643f503581c7da98aa7015209155a90647e1283fd8d59e38c93bd009a, history). R22 report lane (2026-10-31): + the overall writer,
// the later version's and the checker. R22 retention lane: + web.read-all.v2, judge.panel.length.sources.v1 and the path rewrite's
// v2 pair (848092c2fff40b49b15dcaefd4b26a7689b2ec5e8b8e56d2ef0ff41c748d6850 without web.plan-dig.v3, history). The lanes met before
// anything shipped: this order is engineSealedContracts()'s own
// (60469207a7d5dfa9b690dbc2bffaa02b53f848f31b8db06c55e732f2e1a55e20, history). R22 clarify lane (decision 29): + dynamic step 2's small call.
// R22 report 2 (decision 26): + the writer who may ask, its later version and the checker of "every path in the material"; then the
// writer's v4 with the first sentence the owner put back. R22 public lane (decision 13): + the AI check on a contribution to a public debate
// (e1e6168de89965c88917259fab98914b372dac6a4fe16c907ad9d9797aad613c, history). R22 decision 35: + the AI check on a report of a public debate (public.report-check.v1)
// (24b33806d0e18b665bb530aa6a01e3e4c2af479b0004762cbdaefd237f70ada3, history). Design Document v2 (16b), 2026-11-17: + ask.clarify.v3, right after
// ask.clarify.v1 (the clarifying call's own sealed list); no other draft is sealed with it
// (271729917bc1ece6434f70b38e6afdd724977ed906c11de6025b2166c70d6076, history). The same day: + the report's three goal versions
// (report.answer.v5, report.answer.later.v5, report.answer-check.v4), right after the v4 writers; no other draft is sealed with them
// (ca4bfa0a4b50a8336922af952a63b2faa541df9012b17d9bf054a2652c408988, history). Pages on the question's own subject: + web.plan-dig.v4 and
// web.read-all.v3 (drafts) (f72fab5380e6905cdcce86c81142de3d354c118b39520c9b4bb087664fd33e38, history). Then + the arguing, review and graders' sources variants v2 (drafts) (cbe617ccedbc10d6d0678eca0f1117dc5463c449b08b43015ac2563ef3612c17, history).
// Then + web.prepick.v1 (a draft) (c22db360c077865f4acc938055053434442898f1d5151e0490f09faa19f55528, history). Then, in one step:
// the content rule v2 in every fingerprint, + ask.clarify.v4 on the clarifying call's list, and + V4's path steps and the writers that
// speak about the question (4790dabffc78af2c109672bc9b5fd9652e7536b05880eef5df15a6031b7eedab, history). Then grouped panel scoring:
// + judge.panel.path.v1, its lengthed and its sources variants, last; no other draft is sealed with them
// (26b31e4e3c3def487ee8ecc3f5341fa1b70dcaeb1125acfdc3d1713f977fede0, history). Then + dig.brief.v1, the dig brief's call
// (ffbc4ae204f15c86f419fca1dc9539e2334dc3af55c3c0dff0e637356f251587, history). Then what a dig gives back, last: path-rewrite.*.v4, the
// main-answer update's four writers and its check, and report.story*.v3 (2d20aa5ad44d66091c745a2ea90cfcfa903dff97439221391452c5f8c0892d21,
// history). Then + dig.brief.v2: version 1's words and the note for a dig of one path for each candidate
// (37e0b364cbd5d18b9d54a03dba66fe943bc262b512a9527943683ec4660a39f1, history). Then + path.outcome.v2, path-rewrite.writer.v5 and
// path-rewrite.climb-writer.v1, last: the writers whose form says the rules code holds their reply to
// (18292cc89b1821554c8b8b0db97428caf3391c8f5f9f7b4de8fe713470916348, history). Then + public.dig-check.v1, last: the one check on a dig of a
// public debate, with its proposed version (c5d496d5a83bbc480d4b03ef455b64c0a81bdcf0adb49c618bd3861a97447ab1, history). Then
// + story.paths.v7, last: the first debate's story, told that no text of its short version opens with a label for its own part
// (ef084912e9db12653e5fd9c0abc192f4751823d1430ed11df49ee17d8afa28ef, history). Then + report.graphic.v1, last: the report PDF's graphics
// (78f92aafe59ddc44410d829923f714572e92dc0acf700ff1a20f3eb3cd131b27, history). Then + report.story.v4, last: the report's story, whose short
// answer gives the conclusion alone (d43af2b91bd3386155ae5b413d02718c0ddfcb1a4a657024b37194f1402c8fd2, history). Intent first (plan
// 2026-12-21, Task 2): + ask.clarify.v5 (the outcome question), last on the clarifying call's own list, right after ask.clarify.v4
// (ca6e04c03146c4476e9707a724a1691f61b66ead304e4b446a72cbe1ec843278, part 1 alone, history). Then intent first, part 2,
// one block, last: a result debate's start list writer, its path opening and round-1 support and attack (20), the dig planner for a
// path and the two page readers, and the answer so far that says what the path settles with its check
// (2f8249c6a07b3019637d0eb004db45198ab02f39665426afd91f47877ab81296, part 2 alone, history). Then + the result's
// fourteen, last (intent first, part 3a): result.build.v1, result.test.v1, result.repair.v1, and the answer's, its check's, the update's,
// its check's and the story's variants told of the result (b63c545ef320d0688187cab265c96d9022f4332aeca327f96f512cfe847c76f8, parts 2 and
// 3a without part 1, history). Parts 1, 2 and 3a joined: all of the above (86fa7ae359b7d25a1628bb12126089d61b78679b1d93a624f8e4b19b33566104, history). Integration step 1, fix B:
// result.repair.v1's reply form names only what its instruction names ("Still argued"; the "Not argued in this debate" clause taken out),
// its id kept, since it is new on this branch and shipped nowhere (8b000afd05a694ce1db40842ed3060b149c63c623de26af326032a175a086311, history).
// Then + the end game's twelve, last (design 2026-12-22, stage 1): nothing before them moved (tests/unit/end-game-prompts.test.ts)
// (26fb5eaf3bd6ebb0c9d7511d029c9fd3bf8a58fc6c1ae755b2ee216139c1a02c, history). Then - the result's fourteen (stage 1, Task 12): the end game
// took their place, and no other contract moved (tests/unit/end-game-report.test.ts)
// (64c08702651a7267c9d69405b2b5c23629ac21ca1a91023d01259cfde88b553e, history). Then + stage 2's forty-three, last (2026-12-25): the 24 of every
// round on the answer, its judges' 6, the gap round, the answer so far's 2, the rewrite's 4, the two page readers that copy examples and
// the 4 that write and repair the answer; nothing before them moved (below)
// (28d0b1cbd6a83ede052ea3de874f9a9714379e97cfaa3e98167476a3031798bd, history). Then + its two for what a debate leaves open, last; nothing
// before them moved (below)
// (de91e3b3acb225780cc13ab999c7c32d19a443d93e4ddfb5f44a32c09b005699, history). Then + the rewrite's four in the words in which an item may
// go, last (Task 26d); nothing before them moved (below).
const ENGINE_CONTRACT_HASH_SEALED = "446db6ac43408c843fabb7a2b91088bd56a9bee329032eab64a5a50118b043d2";
/** The seal before those four: the 214 that stand before them still give it. */
const HASH_BEFORE_AN_ITEM_MAY_GO = "de91e3b3acb225780cc13ab999c7c32d19a443d93e4ddfb5f44a32c09b005699";
/** The seal before the two for what a debate leaves open: the 212 that stand before them still give it. */
const HASH_BEFORE_THE_LEFTOVERS = "28d0b1cbd6a83ede052ea3de874f9a9714379e97cfaa3e98167476a3031798bd";
/** The seal before stage 2's forty-three: the 169 that stand before them still give it, letter for letter and in their order. */
const HASH_BEFORE_STAGE_TWO = "64c08702651a7267c9d69405b2b5c23629ac21ca1a91023d01259cfde88b553e";
const SELECT = "SELECT value_json FROM register.register_row WHERE register_version=$1 AND row_key=$2";
const runtime = { nodeVersion: "v26.8.2", pnpmVersion: "11.20.0", sourceRevision: "a".repeat(40), sourceTree: "b".repeat(40),
  operatorSha256: "c".repeat(64), observedAt: "2026-10-16T12:00:00.000Z" };

/** A register answering by row key, recording every read as [version, key]. */
function registerPool(rows: Readonly<Record<string, unknown>>) {
  const asked: unknown[][] = [];
  const pool = {
    query: async (sql: string, values: unknown[]) => {
      expect(sql).toBe(SELECT);
      asked.push(values);
      const key = String(values[1]);
      return { rows: Object.hasOwn(rows, key) ? [{ value_json: rows[key] }] : [] };
    }
  } as unknown as Pool;
  return { pool, asked };
}

describe("the engineContractHash row, register side (INTERFACE §2.1)", () => {
  it("names its row key", () => {
    expect(ENGINE_CONTRACT_HASH_ROW_KEY).toBe("engineContractHash");
  });

  it("parses a 64-character lowercase hex string and refuses everything else with its own code", () => {
    const hex = "a".repeat(64);
    expect(parseEngineContractHash(hex)).toBe(hex);
    for (const bad of ["A".repeat(64), "a".repeat(63), "a".repeat(65), "g".repeat(64), ` ${hex}`, `${hex}\n`, "", 7, null, undefined, { hex }, [hex]]) {
      expect(() => parseEngineContractHash(bad), JSON.stringify(bad) ?? "undefined").toThrow(new TypeError("ENGINE_CONTRACT_HASH_INVALID"));
    }
  });

  it("reads the row at its version: absent is null, present is the hash, malformed is refused", async () => {
    const absent = registerPool({});
    await expect(readEngineContractHash(absent.pool, 9)).resolves.toBeNull();
    expect(absent.asked).toEqual([[9, "engineContractHash"]]);
    await expect(readEngineContractHash(registerPool({ engineContractHash: R1D_ENGINE_CONTRACT_HASH }).pool, 9)).resolves.toBe(R1D_ENGINE_CONTRACT_HASH);
    await expect(readEngineContractHash(registerPool({ engineContractHash: "not-a-hash" }).pool, 9)).rejects.toThrow("ENGINE_CONTRACT_HASH_INVALID");
    await expect(readEngineContractHash(registerPool({ engineContractHash: null }).pool, 9)).rejects.toThrow("ENGINE_CONTRACT_HASH_INVALID");
  });
});

describe("engine 2's sealed contracts, code side (INTERFACE §2.2)", () => {
  it("the list is frozen and holds the sealed ids in phase order", () => {
    expect(ENGINE_SEALED_CONTRACT_IDS).toEqual(ENGINE_SEALED_IDS);
    expect(Object.isFrozen(ENGINE_SEALED_CONTRACT_IDS)).toBe(true);
    expect(engineSealedContracts().map((contract) => contract.contractId)).toEqual(ENGINE_SEALED_IDS);
    expect(Object.isFrozen(engineSealedContracts())).toBe(true);
  });

  it("the fingerprint text of no contract is the header alone, and its seal is R1d's (header-only text)", () => {
    expect(ENGINE_CONTRACT_FINGERPRINT_HEADER).toBe("debateai.engine-contracts.v1");
    expect(engineContractFingerprintText([])).toBe("debateai.engine-contracts.v1");
    const computed = createHash("sha256").update("debateai.engine-contracts.v1").digest("hex");
    expect(engineContractHash([])).toBe(computed);
    expect(engineContractHash([])).toBe(R1D_ENGINE_CONTRACT_HASH);
    expect(parseEngineContractHash(engineContractHash([]))).toBe(R1D_ENGINE_CONTRACT_HASH);
  });

  it("seals verdict.investigate.v1, then verdict.judge.v1 first (R2a, R2b; R3 appends after them), and the code's seal is the sha256", () => {
    expect(ENGINE_SEALED_CONTRACT_IDS).toEqual(ENGINE_SEALED_IDS);
    expect(engineSealedContracts().slice(0, 2)).toEqual([POINT_INVESTIGATION_PROMPT_CONTRACT, COMPARING_JUDGE_PROMPT_CONTRACT]);
    expect(engineContractFingerprintText().startsWith([ENGINE_CONTRACT_FINGERPRINT_HEADER,
      promptContractFingerprintText(POINT_INVESTIGATION_PROMPT_CONTRACT),
      promptContractFingerprintText(COMPARING_JUDGE_PROMPT_CONTRACT)].join("\n---\n"))).toBe(true);
    expect(engineContractHash()).toBe(createHash("sha256").update(engineContractFingerprintText()).digest("hex"));
    expect(engineContractHash()).toBe(ENGINE_CONTRACT_HASH_SEALED);
    expect(engineContractHash()).not.toBe(R1D_ENGINE_CONTRACT_HASH);
    expect(engineContractHash()).not.toBe(engineContractHash([POINT_INVESTIGATION_PROMPT_CONTRACT]));
    expect(parseEngineContractHash(engineContractHash())).toBe(ENGINE_CONTRACT_HASH_SEALED);
  });

  it("R3: each of its ten contracts is in the seal's text in order after R2's, and any change to one moves the hash", () => {
    const text = engineContractFingerprintText();
    let from = text.indexOf(promptContractFingerprintText(COMPARING_JUDGE_PROMPT_CONTRACT));
    expect(from).toBeGreaterThan(0);
    for (const contract of [...MAP_ENGINE_CONTRACT_NAMES.map((name) => mapEnginePromptContracts()[name]),
      judgeAssignedRootV2PromptContract("unknown"), judgeAssignedRootV2PromptContract("resolved")]) {
      const at = text.indexOf(promptContractFingerprintText(contract), from);
      expect(at, contract.contractId).toBeGreaterThan(from);
      from = at;
    }
    const edited = engineSealedContracts().map((contract) => (contract.contractId === "map.check.v1" ? { ...contract, instruction: `${contract.instruction} ` } : contract));
    expect(engineContractHash(edited)).not.toBe(engineContractHash());
    expect(ENGINE_SEALED_CONTRACT_IDS.some((id) => id.endsWith(".wording-n"))).toBe(false);
  });

  it("stage 2's forty-three, its two for what a debate leaves open and then the four in which an item may go are appended last; the 169, the 212 and the 214 before them are byte for byte what they were", () => {
    const sealed = engineSealedContracts();
    expect(sealed).toHaveLength(218);
    expect(new Set(ENGINE_SEALED_CONTRACT_IDS).size).toBe(218);
    expect(engineContractHash(sealed.slice(0, 169))).toBe(HASH_BEFORE_STAGE_TWO);
    expect(engineContractHash(sealed.slice(0, 212))).toBe(HASH_BEFORE_THE_LEFTOVERS);
    expect(engineContractHash(sealed.slice(0, 214))).toBe(HASH_BEFORE_AN_ITEM_MAY_GO);
    expect(sealed.slice(212, 214).map((contract) => contract.contractId)).toEqual(["leftover.attack.v1", "leftover.reply.v1"]);
    expect(sealed.slice(214).map((contract) => contract.contractId)).toEqual(["path-rewrite.writer.end-game.v2", "path-rewrite.checker.end-game.v2", "path-rewrite.climb-writer.end-game.v2", "path-rewrite.climb-checker.end-game.v2"]);
    expect([sealed[168]!.contractId, sealed[169]!.contractId]).toEqual(["report.answer-check.end-game.v1", "judge.support.answer.unknown.length.v1"]);
  });

  it("a contract is folded in after the header by the providers' own fingerprint text, in list order", () => {
    const first: PromptContract = Object.freeze({ contractId: "test.engine.first.v1", instruction: "Do the first thing.", answerForm: "{}" });
    const second: PromptContract = Object.freeze({ contractId: "test.engine.second.v1", instruction: "Do the second thing.", answerForm: "[]" });
    expect(engineContractFingerprintText([first, second])).toBe(
      ["debateai.engine-contracts.v1", promptContractFingerprintText(first), promptContractFingerprintText(second)].join("\n---\n"));
    expect(engineContractHash([first, second]))
      .toBe(createHash("sha256").update(engineContractFingerprintText([first, second])).digest("hex"));
    expect(engineContractHash([first, second])).not.toBe(engineContractHash([second, first]));
    expect(engineContractHash([first])).not.toBe(engineContractHash());
  });
});

describe("where the seal row is written (INTERFACE §2.4: code-owned, as mapContractHash)", () => {
  it("the dev builder carries the row once, equal to the code's hash, under the runner's own source ref", async () => {
    const rows = await buildDevelopmentRunnerRegisterRows();
    const seal = rows.filter((row) => row.rowKey === "engineContractHash");
    expect(seal).toHaveLength(1);
    expect(seal[0]!.value).toBe(engineContractHash());
    expect(seal[0]!.sourceRef).toBe(DEVELOPMENT_RUNNER_SOURCE_REF);
    expect(rows.find((row) => row.rowKey === "mapContractHash")?.sourceRef).toBe(DEVELOPMENT_RUNNER_SOURCE_REF);
  });

  it("kit v1 filters it out (its reviewed closure is the 66 keys it was written for plus S04's questionCheckPolicy and the mail limit's outboundMailPolicy); kit v2 carries it as a required key", async () => {
    const bootstrap = await loadBootstrapRegister();
    const v1 = await buildPreviewSourceRows(bootstrap, runtime);
    expect(v1.map((row) => row.rowKey)).not.toContain("engineContractHash");
    expect(v1).toHaveLength(68);
    const v2 = await buildPreviewSourceRowsV2(bootstrap, runtime);
    expect(PREVIEW_SOURCE_ROW_KEYS_V2).toContain("engineContractHash");
    expect(JSON.parse(v2.find((row) => row.rowKey === "engineContractHash")!.valueJsonText)).toBe(engineContractHash());
  });
});
